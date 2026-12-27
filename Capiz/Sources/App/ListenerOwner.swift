import Darwin
import Foundation

/// Capiz (security round, sec-local-1): before a gateway ticket leaves Capiz, check that the TCP socket
/// listening on the gateway's loopback port belongs to the gateway process the control socket named (`identify` →
/// `pid`). After a gateway restart the old port is free; another process (another user, a sandboxed app with
/// network.server) can bind it and would otherwise receive fresh tickets. libproc reads the listener's open sockets;
/// it works for processes of the same user without any privilege.
enum ListenerOwner {
    /// True when process `pid` holds a TCP socket in the LISTEN state on local port `port`.
    static func process(_ pid: Int32, listensOn port: Int) -> Bool {
        guard pid > 0, port > 0, port < 65536 else { return false }
        let needed = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, nil, 0)
        guard needed > 0 else { return false }
        let stride = MemoryLayout<proc_fdinfo>.stride
        var fds = [proc_fdinfo](repeating: proc_fdinfo(), count: Int(needed) / stride + 32)
        let used = fds.withUnsafeMutableBytes { raw -> Int32 in
            proc_pidinfo(pid, PROC_PIDLISTFDS, 0, raw.baseAddress, Int32(raw.count))
        }
        guard used > 0 else { return false }
        for fd in fds.prefix(Int(used) / stride) where fd.proc_fdtype == UInt32(PROX_FDTYPE_SOCKET) {
            var info = socket_fdinfo()
            let size = Int32(MemoryLayout<socket_fdinfo>.size)
            guard proc_pidfdinfo(pid, fd.proc_fd, PROC_PIDFDSOCKETINFO, &info, size) == size else { continue }
            guard info.psi.soi_kind == Int32(SOCKINFO_TCP) else { continue }
            let tcp = info.psi.soi_proto.pri_tcp
            guard tcp.tcpsi_state == Int32(TSI_S_LISTEN) else { continue }
            let localPort = Int(UInt16(bigEndian: UInt16(truncatingIfNeeded: tcp.tcpsi_ini.insi_lport)))
            if localPort == port { return true }
        }
        return false
    }

    // MARK: - Who gets a connection

    /// What a connection to a port has shown. `busy`: it still waits to be taken, so it proves nothing about anybody.
    enum Proof { case yes, no, busy }

    /// Does a connection to this Mac at `port` end up in this process or one below it? Who listens can hide from every look: a socket that a program has sent
    /// to itself and not taken out again is open in no process, and one of another user can't be seen either. macOS shows the list of all sockets only to
    /// programs of developers that it knows. So Capiz connects once, says nothing, and looks for the other end.
    ///
    /// Waits so long for a process that takes no connection just now, on the thread of the caller. Without `seconds` only for what is on its way.
    static func proof(_ port: Int, isV6: Bool = false, by pid: Int32, seconds: Double = 0) -> Proof {
        func taken(_ seconds: Double) -> Proof {
            let knock = Knock(port, isV6, pid), limit = now + seconds
            var rounds: UInt32 = 0
            while true {
                let proof = knock.look()
                if let proof, proof != .busy || now >= limit { return proof }
                rounds += 1
                usleep(min(5_000, rounds * 500))        // mostly it is there after an instant, and each request to Hermes waits for this
            }
        }
        guard isAlone(on: port, pid) else { return .no }
        let began = now, proof = taken(seconds)
        guard proof == .yes, now - began > short else { return proof }
        return taken(fresh) != .no && isAlone(on: port, pid) ? .yes : .no
    }

    /// The same without holding a thread, for the last moment before a key or somebody's words go out. `since`: when the process has to have begun. Whoever stops
    /// the task gets `busy`.
    static func proof(_ port: Int, by pid: Int32, since: UInt64? = nil, patience: Double) async -> Proof {
        func taken(_ seconds: Double) async -> Proof {
            let knock = Knock(port, false, pid), limit = now + seconds
            var rounds = 0
            while true {
                let proof = knock.look()
                if let proof, proof != .busy || now >= limit { return proof }
                rounds += 1
                do { try await Task.sleep(nanoseconds: proof == nil || rounds < 20 ? 5_000_000 : 50_000_000) } catch { return .busy }
            }
        }
        guard let began = started(pid), since == nil || since == began, isAlone(on: port, pid) else { return .no }
        let first = now, proof = await taken(patience)
        guard proof == .yes else { return proof }
        // That connection is as old as the wait was long, and what comes next needs a new one: somebody can have come meanwhile.
        if now - first > short, await taken(fresh) == .no { return .no }
        guard isAlone(on: port, pid), started(pid) == began else { return .no }
        return Task.isCancelled ? .busy : .yes
    }

    private static var now: Double { ProcessInfo.processInfo.systemUptime }
    /// Seconds. A longer wait was a real one. Then a second connection gets the other time: if it goes to somebody else, that shows at once.
    private static let short = 0.1, fresh = 0.25

    /// One empty connection, closed at the end. It stays the same one however often somebody looks: those that Capiz closes fill the queue of a busy program too.
    private final class Knock {
        private let port: Int, isV6: Bool, pid: Int32
        private var end: Int32 = -1, mine: Int?, missed = 0
        init(_ port: Int, _ isV6: Bool, _ pid: Int32) { (self.port, self.isV6, self.pid) = (port, isV6, pid) }
        deinit { if end >= 0 { close(end) } }

        /// nil: on its way. Between the queue and its new owner it is nowhere for an instant, so once is not enough.
        func look() -> Proof? {
            guard let mine = mine ?? connected() else { return isAlone(on: port, pid) ? .busy : .no }
            self.mine = mine
            let sockets = family(of: pid).flatMap(ListenerOwner.sockets).filter { number($0.soi_proto.pri_tcp.tcpsi_ini.insi_lport) == port }
            // With both addresses: somebody else could reach it from another address with the same number.
            if sockets.contains(where: { one in
                let ends = one.soi_proto.pri_tcp.tcpsi_ini
                guard number(ends.insi_fport) == mine else { return false }
                if isV6 { return [ends.insi_faddr.ina_6, ends.insi_laddr.ina_6].allSatisfy { withUnsafeBytes(of: $0) { Array($0) == Array(repeating: 0, count: 15) + [1] } } }
                return [ends.insi_faddr.ina_46.i46a_addr4, ends.insi_laddr.ina_46.i46a_addr4].allSatisfy { $0.s_addr == in_addr_t(INADDR_LOOPBACK).bigEndian }
            }) { return .yes }
            let isWaiting = sockets.contains { $0.soi_proto.pri_tcp.tcpsi_state == Int32(TSI_S_LISTEN) && $0.soi_qlen + $0.soi_incqlen > 0 }
            // One that is too many for a full queue is taken by macOS and reset at once. That says nothing about who is there, so the next look tries anew.
            if !isWaiting, isReset { drop(); return isAlone(on: port, pid) ? .busy : .no }
            missed = isWaiting ? 0 : missed + 1
            return isWaiting ? .busy : missed == 20 ? .no : nil
        }

        /// Only a reset: who takes a connection and closes it has had it.
        private var isReset: Bool {
            var byte: UInt8 = 0
            return recv(end, &byte, 1, MSG_PEEK) < 0 && errno == ECONNRESET
        }
        private func drop() { close(end); (end, mine, missed) = (-1, nil, 0) }

        /// The number of this end. nil: not yet. If the queue is full macOS may refuse it, then the next look tries anew.
        private func connected() -> Int? {
            if end < 0 {
                end = socket(isV6 ? AF_INET6 : AF_INET, SOCK_STREAM, 0)
                guard end >= 0, let number = in_port_t(exactly: port)?.bigEndian else { return nil }
                _ = fcntl(end, F_SETFL, O_NONBLOCK)         // with a full queue it would hang for a minute
                if isV6 {
                    var there = sockaddr_in6()
                    (there.sin6_len, there.sin6_family, there.sin6_port, there.sin6_addr) = (UInt8(MemoryLayout<sockaddr_in6>.size), sa_family_t(AF_INET6), number, in6addr_loopback)
                    _ = withUnsafePointer(to: &there) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(end, $0, socklen_t(MemoryLayout<sockaddr_in6>.size)) } }
                } else {
                    var there = sockaddr_in()
                    (there.sin_len, there.sin_family, there.sin_port, there.sin_addr) = (UInt8(MemoryLayout<sockaddr_in>.size), sa_family_t(AF_INET), number, in_addr(s_addr: in_addr_t(INADDR_LOOPBACK).bigEndian))
                    _ = withUnsafePointer(to: &there) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(end, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
                }
            }
            var wait = pollfd(fd: end, events: Int16(POLLOUT), revents: 0)
            guard poll(&wait, 1, 20) == 1 else { return nil }
            var me = sockaddr_in6(), size = socklen_t(MemoryLayout<sockaddr_in6>.size)      // the number stands at the same place in both kinds
            guard wait.revents & Int16(POLLERR | POLLHUP | POLLNVAL) == 0,
                  withUnsafeMutablePointer(to: &me, { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(end, $0, &size) } }) == 0 else {
                drop()
                return nil
            }
            return Int(in_port_t(bigEndian: me.sin6_port))
        }
    }

    // MARK: - By looking

    /// Only this process and what it started listen on this port. Everybody counts, at whatever address: who listens at 127.0.0.1 alone gets what is meant for a
    /// program that listens at all addresses.
    static func isAlone(on port: Int, _ pid: Int32) -> Bool {
        let listeners = listeners(on: port)
        return !listeners.isEmpty && Set(family(of: pid)).isSuperset(of: listeners)
    }

    /// The processes of this user that listen on a port.
    static func listeners(on port: Int) -> [Int32] {
        pids(PROC_UID_ONLY, getuid()).filter { process($0, listensOn: port) }
    }

    /// When a process began, in microseconds. nil: it is gone. With the number it says surely which process it is.
    static func started(_ pid: Int32) -> UInt64? {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard pid > 1, proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return nil }
        return info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec
    }

    /// The process itself, its children, their children and so on.
    static func family(of pid: Int32) -> [Int32] {
        var all = [pid], next = 0
        while next < all.count, all.count < 200 {
            all += pids(PROC_PPID_ONLY, UInt32(all[next])).filter { !all.contains($0) }
            next += 1
        }
        return all
    }

    /// The ports on which a process listens.
    static func ports(of pid: Int32) -> [Int] {
        sockets(pid).filter { $0.soi_proto.pri_tcp.tcpsi_state == Int32(TSI_S_LISTEN) }.map { number($0.soi_proto.pri_tcp.tcpsi_ini.insi_lport) }
    }

    private static func pids(_ which: Int32, _ of: UInt32) -> [Int32] {
        var list = [Int32](repeating: 0, count: 8_192)
        let bytes = proc_listpids(UInt32(which), of, &list, Int32(list.count * MemoryLayout<Int32>.stride))
        return bytes > 0 ? list.prefix(Int(bytes) / MemoryLayout<Int32>.stride).filter { $0 > 0 } : []
    }

    private static func number(_ raw: Int32) -> Int { Int(in_port_t(bigEndian: in_port_t(truncatingIfNeeded: raw))) }

    /// The TCP sockets of a process. The same reading as in `process`, which only answers for a port that is already known.
    private static func sockets(_ pid: Int32) -> [socket_info] {
        let needed = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, nil, 0)
        guard needed > 0 else { return [] }
        var files = [proc_fdinfo](repeating: proc_fdinfo(), count: Int(needed) / MemoryLayout<proc_fdinfo>.stride + 32)
        let used = files.withUnsafeMutableBytes { proc_pidinfo(pid, PROC_PIDLISTFDS, 0, $0.baseAddress, Int32($0.count)) }
        guard used > 0 else { return [] }
        return files.prefix(Int(used) / MemoryLayout<proc_fdinfo>.stride).compactMap { file in
            guard file.proc_fdtype == UInt32(PROX_FDTYPE_SOCKET) else { return nil }
            var info = socket_fdinfo()
            let size = Int32(MemoryLayout<socket_fdinfo>.size)
            guard proc_pidfdinfo(pid, file.proc_fd, PROC_PIDFDSOCKETINFO, &info, size) == size, info.psi.soi_kind == Int32(SOCKINFO_TCP) else { return nil }
            return info.psi
        }
    }
}
