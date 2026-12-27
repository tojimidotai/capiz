import Foundation

// oMLX that is only busy. Its event loop does everything itself, so for some seconds it takes no connection at all. That is neither "another program" nor "it has stopped":
// whatever was asked for is done afterwards, and the window can be used all the time. The stand-ins have threads and always take connections, so they are halted.

private let ownKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

private final class Own: OmlxOwn {
    /// Called each time that somebody wants to know who is chosen, so a test can halt the server in the middle of a look at it.
    var whenAsked: () -> Void = {}, chosen = true
    var isChosen: Bool { whenAsked(); return chosen }
    let isComing = false
    var seat: OmlxSeat?
    init(_ server: Server) {
        let pid = server.process.processIdentifier
        seat = OmlxClient.started(pid).map { OmlxSeat(pid: pid, started: $0, port: server.port, key: ownKey) }
    }
    @MainActor func ready() async -> OmlxSeat? { seat }
    func name(of model: String) -> String? { model }
}

/// The oMLX app, or Capiz's own one.
@MainActor private final class Rig {
    let server: Server, own: Own?, name: String
    var client: OmlxClient!, whenAsked: () -> Void = {}
    init(own isOwn: Bool, _ more: String...) {
        server = Server(kitFolder + "/fake_omlx.py", ["--key", isOwn ? ownKey : canary, "--slow", "0.1"] + more)
        own = isOwn ? Own(server) : nil
        name = isOwn ? "its own one" : "the app"
        let store = CodeStore(data: newFolder("busy")), pid = server.process.processIdentifier
        check(store.setKey(canary), "key")
        client = OmlxClient(store: store, places: .init(app: { [weak self] in self?.whenAsked(); return pid }, installed: { true }, standardPort: server.port))
        client.own = own
        client.onChange = { note($0.json) }
    }
    func when(_ asked: @escaping () -> Void) { if let own { own.whenAsked = asked } else { whenAsked = asked } }
    var loads: Int { server.requests.filter { ($0["path"] as? String ?? "").hasSuffix("/load") }.count }
}

@MainActor func testBusy() async {
    async let a: Void = looks(own: false), b: Void = looks(own: true)
    async let c: Void = loads(own: false), d: Void = loads(own: true)
    async let e: Void = keys(), f: Void = comes(), g: Void = full()
    _ = await (a, b, c, d, e, f, g)
}

/// It stops right after it has said that all is well, before it is asked for its models.
@MainActor private func looks(own: Bool) async {
    let rig = Rig(own: own), server = rig.server
    var isHalted = false
    rig.when { if !isHalted, server.requests.count == 1 { isHalted = true; server.halt(2) } }
    let began = Date(), found = await rig.client.find(port: nil)
    check(isHalted && Date().timeIntervalSince(began) > 1.5, "\(rig.name): halted in the middle of the look")
    check(found.state == .ready && found.models.count == 3 && found.error == nil, "\(rig.name): the look waits for it: \(found.state), \(found.models.count) models, \(found.error?.rawValue ?? "no error")")
    server.stop()
}

/// The person clicks "Load" while it is busy.
@MainActor private func loads(own: Bool) async {
    let rig = Rig(own: own), client = rig.client!
    same(await client.find(port: nil).state, .ready, rig.name)
    rig.server.halt(2.5)
    let held = await holdsUp {
        let now = await client.load("mock-huge")
        check(now.state == .loading && now.error == nil, "\(rig.name): it is on its way: \(now.state)")
        await until("\(rig.name): loaded") { client.state.models.last?.loaded == true || client.state.state == .ready }
    }
    check(client.state.models.last?.loaded == true && client.state.error == nil, "\(rig.name): loaded after that: \(client.state.state), \(client.state.error?.rawValue ?? "no error")"); same(rig.loads, 1, "asked once")
    check(held < 0.5, "\(rig.name): the window waited \(held) s")

    // It takes longer than anybody waits: it is busy, and it has not stopped. The same model can be loaded later.
    client.loadSeconds = 0.5
    rig.server.halt(2.5)
    _ = await client.load("mock-eyes")
    await until("\(rig.name): given up") { client.state.state == .ready }
    same(client.state.error, .busy, "\(rig.name): what was in the way"); same(rig.loads, 1, "nothing was sent")
    rig.server.stop()
}

/// The last look before the key goes out, to Chat or to omp.
@MainActor private func keys() async {
    let rig = Rig(own: true), client = rig.client!, own = rig.own!, server = rig.server, port = server.port
    func key(_ seconds: Double = 20) async -> String { switch await client.ownKey(at: port, seconds: seconds) { case .success(let key): return key; case .failure(let error): return error.code.rawValue } }
    _ = await client.find(port: nil)
    same(await key(), ownKey, "the key"); if case .success = await client.ownKey(at: port + 1, seconds: 1) { check(false, "a key for another port") }
    server.halt(2)
    let held = await holdsUp {
        let began = Date()
        same(await key(0.4), "busy", "not proved in time"); check(Date().timeIntervalSince(began) < 1.5, "and it does not wait any longer")
        same(await key(), ownKey, "the same key as soon as it is there again"); check(Date().timeIntervalSince(began) > 1.5, "not before that")
    }
    check(held < 0.5, "the window waited \(held) s")

    // Whoever stops does not wait.
    server.halt(2)
    var began = Date()
    let stopped = Task { await key() }
    await pause(0.3); stopped.cancel()
    same(await stopped.value, "busy", "stopped"); check(Date().timeIntervalSince(began) < 1, "at once")
    same(await key(), ownKey, "all is well again")
    // The owner changes to the app while it waits.
    server.halt(1.5)
    let late = Task { await key() }
    await pause(0.3); own.chosen = false
    same(await late.value, "omlx_off", "another one was chosen meanwhile"); own.chosen = true
    // It ends while it waits.
    server.halt(8); began = Date()
    let dead = Task { await key() }
    await pause(0.3)
    if server.process.processIdentifier > 1 { kill(server.process.processIdentifier, SIGKILL) }
    same(await dead.value, "omlx_off", "it has ended"); check(Date().timeIntervalSince(began) < 5, "that is not waited for")
}

/// Somebody comes while the connection waits: one that everybody can see, and one whose socket is open in no process.
@MainActor private func comes() async {
    for address in ["::1", "hidden"] {
        let rig = Rig(own: true, "--host", "all"), client = rig.client!, server = rig.server
        same(await client.find(port: nil).state, .ready, "one at all addresses"); let asked = server.requests.count
        server.halt(1.5)
        let key = Task { await client.ownKey(at: server.port, seconds: 20) }
        await pause(0.4)
        let thief = Server(here + "/impostor.py", ["self", address, "\(server.port)"], ownLog: true)
        same(thief.port, server.port, "at the same port")
        if case .success = await key.value { check(false, "the key goes out although somebody came (\(address))") }
        same(server.requests.count, asked, "nobody was asked"); same(text(thief.log), "", "nor the other one")
        thief.stop(); server.stop()
    }
}

/// So many wait that macOS lets nobody else in. It is still busy, and not off.
@MainActor private func full() async {
    let rig = Rig(own: true), server = rig.server
    same(await rig.client.find(port: nil).state, .ready, "before")
    server.halt(9)
    var ends: [Int32] = [], isFull = false
    while !isFull, ends.count < 400 {
        let end = socket(AF_INET, SOCK_STREAM, 0)
        _ = fcntl(end, F_SETFL, O_NONBLOCK)
        var there = sockaddr_in(sin_len: 16, sin_family: sa_family_t(AF_INET), sin_port: in_port_t(server.port).bigEndian, sin_addr: in_addr(s_addr: inet_addr("127.0.0.1")), sin_zero: (0, 0, 0, 0, 0, 0, 0, 0))
        _ = withUnsafePointer(to: &there) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(end, $0, 16) } }
        var wait = pollfd(fd: end, events: Int16(POLLOUT), revents: 0)
        isFull = poll(&wait, 1, 200) != 1 || wait.revents & Int16(POLLERR | POLLHUP) != 0
        ends.append(end)
    }
    check(isFull, "the queue is full"); print("a full queue: \(ends.count) connections")
    let found = await rig.client.find(port: nil)
    check(found.state == .loading && found.error == .busy, "a full queue: \(found.state), \(found.error?.rawValue ?? "no error")")
    ends.forEach { close($0) }
    server.stop()

    // macOS takes a connection that is too many and hangs up at once. That says nothing about who is there: when there is room again it is proved.
    let many = Rig(own: true), port = many.server.port, pid = many.server.process.processIdentifier
    for _ in 0..<5 {
        many.server.halt(0.3)
        let proofs = await withTaskGroup(of: ListenerOwner.Proof.self) { group in
            for _ in 0..<40 { group.addTask { await ListenerOwner.proof(port, by: pid, patience: 20) } }
            return await group.reduce(into: []) { $0.append($1) }
        }
        same(proofs.filter { $0 != .yes }.count, 0, "of 40 at once, those that were turned away: how many say something else than yes")
        await pause(0.4)
    }
    many.server.stop()
}
