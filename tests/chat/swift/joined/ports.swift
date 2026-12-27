import Foundation

/// The connections of this program, looked at about a thousand times a second: threat 13 and 4. A gateway that stood somewhere would only show that nobody
/// came to that one.
final class Ports {
    private let lock = NSLock()
    private var seen = Set<Int>(), sockets = Set<String>()
    var all: Set<Int> { lock.withLock { seen } }
    /// Sockets that are files, as the one of the gateway.
    var paths: Set<String> { lock.withLock { sockets } }

    init() {
        let watch = Thread { [weak self] in while let self { self.look(); usleep(500) } }
        watch.qualityOfService = .userInteractive       // also while other tests run beside it
        watch.start()
    }

    private func look() {
        var list = [proc_fdinfo](repeating: proc_fdinfo(), count: 1_024)
        let used = list.withUnsafeMutableBytes { proc_pidinfo(getpid(), PROC_PIDLISTFDS, 0, $0.baseAddress, Int32($0.count)) }
        for one in list.prefix(max(0, Int(used)) / MemoryLayout<proc_fdinfo>.stride) where one.proc_fdtype == UInt32(PROX_FDTYPE_SOCKET) {
            var info = socket_fdinfo()
            let size = Int32(MemoryLayout<socket_fdinfo>.size)
            guard proc_pidfdinfo(getpid(), one.proc_fd, PROC_PIDFDSOCKETINFO, &info, size) == size else { continue }
            if info.psi.soi_kind == Int32(SOCKINFO_TCP) {
                let port = Int(UInt16(bigEndian: UInt16(truncatingIfNeeded: info.psi.soi_proto.pri_tcp.tcpsi_ini.insi_fport)))
                if port > 0 { lock.withLock { _ = seen.insert(port) } }
            } else if info.psi.soi_kind == Int32(SOCKINFO_UN) {
                let path = withUnsafeBytes(of: &info.psi.soi_proto.pri_un.unsi_caddr.ua_sun.sun_path) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
                if !path.isEmpty { lock.withLock { _ = sockets.insert(path) } }
            }
        }
    }
}
