import Foundation

// Usage: ticket <work folder>

setlinebuf(stdout)
let work = CommandLine.arguments[1]
var good = 0, bad = 0
func check(_ isRight: Bool, _ what: String, line: Int = #line) { if isRight { good += 1 } else { bad += 1; print("✗ \(what) (ticket/main.swift:\(line))") } }
func same<T: Equatable>(_ one: T, _ other: T, _ what: String, line: Int = #line) { check(one == other, "\(what): \(one), expected \(other)", line: line) }

/// The gateway's port, held by this very process. It takes connections or, like one whose event loop is blocked, leaves them in the queue.
final class Gateway {
    enum Address { case four, six, all }
    let port: Int
    private let server: Int32, lock = NSLock()
    private var isBusy = false, isClosed = false
    init(_ address: Address) {
        let server = socket(address == .six ? AF_INET6 : AF_INET, SOCK_STREAM, 0)
        var on: Int32 = 1, inside = if_nametoindex("lo0"), size = socklen_t(MemoryLayout<sockaddr_in6>.size), name = sockaddr_in6()
        setsockopt(server, SOL_SOCKET, SO_REUSEADDR, &on, 4)
        var four = sockaddr_in(), six = sockaddr_in6()
        (four.sin_len, four.sin_family, four.sin_addr.s_addr) = (16, sa_family_t(AF_INET), address == .all ? 0 : inet_addr("127.0.0.1"))
        (six.sin6_len, six.sin6_family, six.sin6_addr) = (28, sa_family_t(AF_INET6), in6addr_loopback)
        // "All addresses", but only from this Mac itself.
        if address == .all { check(setsockopt(server, IPPROTO_IP, IP_BOUND_IF, &inside, 4) == 0, "only from this Mac") }
        let isBound = address == .six ? withUnsafePointer(to: &six) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(server, $0, 28) } }
            : withUnsafePointer(to: &four) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(server, $0, 16) } }
        check(isBound == 0 && listen(server, 64) == 0, "the gateway listens")
        _ = withUnsafeMutablePointer(to: &name) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(server, $0, &size) } }
        (self.server, port) = (server, Int(in_port_t(bigEndian: name.sin6_port)))
        Thread.detachNewThread { [self] in
            while true {
                lock.lock()
                if isClosed { lock.unlock(); return }
                var one = pollfd(fd: server, events: Int16(POLLIN), revents: 0)
                if !isBusy, poll(&one, 1, 0) == 1 {
                    let end = accept(server, nil, nil)
                    // It keeps an empty connection until the other side ends it, as an HTTP server does.
                    if end >= 0 { Thread.detachNewThread { var byte: UInt8 = 0; _ = read(end, &byte, 1); Darwin.close(end) } }
                }
                lock.unlock()
                usleep(1_000)
            }
        }
    }
    func busy(_ isOn: Bool) { lock.lock(); isBusy = isOn; lock.unlock() }
    func stop() { lock.lock(); isClosed = true; close(server); lock.unlock() }
}

/// `gateway.sock` in a private folder. It names this process and the port that the test wants, and writes down what it was asked.
final class Control {
    let home: URL
    private let server: Int32, lock = NSLock()
    private var said: [String] = []
    init(_ name: String, _ gateway: Gateway, host: String = "127.0.0.1", pid: Int32 = getpid()) {
        home = URL(fileURLWithPath: work).appendingPathComponent(name)
        try! FileManager.default.createDirectory(at: home, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let server = socket(AF_UNIX, SOCK_STREAM, 0)
        self.server = server
        var there = sockaddr_un()
        there.sun_family = sa_family_t(AF_UNIX)
        let path = Array(home.appendingPathComponent("gateway.sock").path.utf8) + [0]
        check(path.count <= MemoryLayout.size(ofValue: there.sun_path), "the path of the socket is short enough")
        withUnsafeMutableBytes(of: &there.sun_path) { $0.copyBytes(from: path.prefix($0.count)) }
        let isBound = withUnsafePointer(to: &there) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(server, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }
        check(isBound == 0 && chmod(home.path + "/gateway.sock", 0o600) == 0 && listen(server, 16) == 0, "the control socket listens")
        let identity = ["ok": true, "result": ["api_origin": "http://\(host):\(gateway.port)", "instance_id": "one", "state": "running", "pid": Int(pid)] as [String: Any]] as [String: Any]
        Thread.detachNewThread { [self] in
            while true {
                let end = accept(server, nil, nil)
                guard end >= 0 else { return }
                var line = Data(), byte: UInt8 = 0
                while read(end, &byte, 1) == 1, byte != 10 { line.append(byte) }
                let verb = ((try? JSONSerialization.jsonObject(with: line)) as? [String: Any])?["verb"] as? String ?? "?"
                lock.lock(); said.append(verb); lock.unlock()
                let answer = verb == "identify" ? identity : ["ok": true, "result": ["ticket": "stand-in-ticket"]]
                let data = try! JSONSerialization.data(withJSONObject: answer) + [10]
                _ = data.withUnsafeBytes { write(end, $0.baseAddress, data.count) }
                close(end)
            }
        }
    }
    /// How many tickets were asked for.
    var tickets: Int { lock.lock(); defer { lock.unlock() }; return said.filter { $0 == "session-ticket" }.count }
}

/// Somebody else at the same port. It belongs to launchd, so it is no child of this process.
final class Thief {
    let pid: Int32, log: String
    init(_ host: String, _ port: Int) {
        log = work + "/thief-\(UUID().uuidString)"
        let process = Process(), pipe = Pipe()
        (process.executableURL, process.arguments, process.standardOutput) = (URL(fileURLWithPath: work + "/engine"), [log, "\(port)", host], pipe)
        try! process.run()
        var line = Data()
        while let byte = try? pipe.fileHandleForReading.read(upToCount: 1), let first = byte.first, first != 10 { line += byte }
        let info = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] ?? [:]
        pid = Int32(info["pid"] as? Int ?? 0)
        check(pid > 1 && info["port"] as? Int == port, "somebody else at \(host), port \(port)")
        let list = open(work + "/pids", O_WRONLY | O_CREAT | O_APPEND, 0o600), text = "\(pid)\n"
        _ = text.withCString { write(list, $0, strlen($0)) }
        close(list)
    }
    func stop() {
        guard pid > 1, kill(pid, SIGTERM) == 0 else { return }
        while kill(pid, 0) == 0 { usleep(2_000) }
    }
}

/// What comes of a wish for a ticket: "ticket", "mismatch", "busy" or something else.
func wish(_ socket: ControlSocket) -> String {
    do { return try socket.ticket(purpose: .nativeHTTP).ticket == "stand-in-ticket" ? "ticket" : "?" }
    catch is ControlSocket.ListenerMismatch { return "mismatch" }
    catch ControlSocket.ControlError.io(let why) where why.contains("takes no connection") { return "busy" }
    catch { return "\(error)" }
}

// The right one, at each address that Hermes can name.
for (name, address, host) in [("4", Gateway.Address.four, "127.0.0.1"), ("6", .six, "[::1]"), ("a", .all, "127.0.0.1")] {
    let gateway = Gateway(address), control = Control(name, gateway, host: host), socket = ControlSocket(hermesHome: control.home)
    same(wish(socket), "ticket", "Hermes itself (\(host), \(address))"); same(control.tickets, 1, "asked once")
    if name == "4" {
        let began = Date()
        for _ in 0..<20 { _ = wish(socket) }
        print("a ticket with its proof: \(String(format: "%.1f", Date().timeIntervalSince(began) * 50)) ms")
    }
    gateway.stop()
}

// Hermes listens at all addresses, and somebody else takes 127.0.0.1: one that everybody can see, and one whose socket is open in no process. A look at Hermes alone
// says that all is well: it does hold its port. For ::1 the same with the other kind of address.
for (name, host) in [("s", "127.0.0.1"), ("h", "hidden")] {
    let gateway = Gateway(.all), control = Control(name, gateway), socket = ControlSocket(hermesHome: control.home)
    same(wish(socket), "ticket", "alone at first"); let before = control.tickets
    let thief = Thief(host, gateway.port)
    check(ListenerOwner.process(getpid(), listensOn: gateway.port), "Hermes still holds its port")
    same(wish(socket), "mismatch", "somebody else gets the connections (\(host))"); same(control.tickets, before, "so no ticket is made"); check(socket.identity == nil, "and Hermes is looked for anew")
    check(!FileManager.default.fileExists(atPath: thief.log) || (try? String(contentsOfFile: thief.log, encoding: .utf8))?.contains("key") != true, "the other one got no word")
    thief.stop()
    same(wish(socket), "ticket", "alone again (\(host))")
    gateway.stop()
}
do {
    let gateway = Gateway(.four), control = Control("n", gateway, host: "[::1]"), socket = ControlSocket(hermesHome: control.home)
    check(wish(socket) != "ticket", "nobody is at ::1, although Hermes holds that number at 127.0.0.1"); same(control.tickets, 0, "no ticket is made")
    let thief = Thief("::1", gateway.port)
    same(wish(socket), "mismatch", "somebody else is at ::1"); same(control.tickets, 0, "no ticket is made")
    thief.stop(); gateway.stop()
}

// The number of the process belongs to another one by now.
do {
    let gateway = Gateway(.four), control = Control("p", gateway), socket = ControlSocket(hermesHome: control.home), now = try! socket.identify()
    check(now.started != nil && now.started == ListenerOwner.started(getpid()), "Capiz knows when it began")
    func with(_ started: UInt64?) -> ControlSocket.Identity {
        ControlSocket.Identity(apiOrigin: now.apiOrigin, instanceId: now.instanceId, state: now.state, pid: now.pid, codeVersion: nil, defaultProfileHome: now.defaultProfileHome,
                               servedProfiles: now.servedProfiles, raw: [:], started: started)
    }
    check((try? socket.verifyListenerOwner(with(now.started))) != nil, "the same process")
    do { try socket.verifyListenerOwner(with(now.started! - 1)); check(false, "a process that began at another time passes") } catch { check(error is ControlSocket.ListenerMismatch, "another process: \(error)") }
    gateway.stop()
}

// It is busy: the ticket waits, and after a while that is said as it is.
do {
    let gateway = Gateway(.four), control = Control("b", gateway), socket = ControlSocket(hermesHome: control.home)
    gateway.busy(true)
    DispatchQueue.global().asyncAfter(deadline: .now() + 1.5) { gateway.busy(false) }
    var began = Date()
    same(wish(socket), "ticket", "after the wait"); check(Date().timeIntervalSince(began) > 1.2, "it did wait"); same(control.tickets, 1, "one ticket")
    gateway.busy(true); began = Date()
    let end = wish(socket), took = Date().timeIntervalSince(began)
    same(end, "busy", "too long"); check(took > 4 && took < 8, "after \(took) s"); same(control.tickets, 1, "no ticket is made")
    check(socket.identity != nil, "it is still the same Hermes")
    gateway.stop()
}
print("\(good) checks passed, \(bad) failed")
exit(bad == 0 ? 0 : 1)
