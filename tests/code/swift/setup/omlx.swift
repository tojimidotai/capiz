import Foundation

/// A client that can't find the real oMLX: no app, and a standard port on which nobody listens. `of`: this server is the app.
private func client(key: String? = nil, of server: Server? = nil, app: Int32? = nil, installed: Bool = true, standard: Int = 1, name: String = "omlx") async -> (OmlxClient, CodeStore) {
    let app = app ?? server?.process.processIdentifier
    return await MainActor.run {
        let store = CodeStore(data: newFolder(name))
        if let key { check(store.setKey(key), "key") }
        let client = OmlxClient(store: store, places: .init(app: { app }, installed: { installed }, standardPort: standard))
        client.onChange = { note($0.json) }
        return (client, store)
    }
}
private func expect(_ found: CodeOmlx, _ state: CodeOmlx.State, _ error: CodeErrorCode?, _ what: String, line: Int = #line) {
    note(found.json)
    check(found.state == state && found.error == error, "\(what): \(found.state), \(found.error?.rawValue ?? "no error")", line: line)
}
/// Did the key ever come, in any form?
private func keys(_ server: Server) -> Set<String> { Set(server.requests.compactMap { $0["key"] as? String }) }

func testOmlx() async {
    async let a: Void = testKeys()
    async let b: Void = testOthers()
    async let c: Void = testStates()
    async let d: Void = testLoad()
    async let e: Void = testThieves()
    _ = await (a, b, c, d, e)
    testModels()
}

private func testKeys() async {
    let server = Server.omlx("--key", canary)
    let (with, store) = await client(key: canary, of: server)
    let found = await with.find(port: server.port)
    expect(found, .ready, nil, "the right key")
    same(found.port, server.port, "its port")
    same(found.models.map(\.id), ["mock-coder", "mock-eyes", "mock-huge"], "only models that write, no hidden ones")
    same(found.models.map(\.sees), [false, true, false], "which can see")
    same(found.models.map(\.context), [1_048_576, 32_768, 262_144], "how much they can read")
    same(found.models[0].thinking, ["off", "low", "medium", "high"], "levels")
    same(found.models[1].thinking, ["off"], "no levels")
    same(server.requests.first?["key"] as? String, "none", "the first question goes without the key")
    let port = await MainActor.run { store.omlxPort }
    same(port, server.port, "the port is saved")
    check(await MainActor.run { with.mayHaveKey }, "omp may have the key too")
    expect(await with.find(port: nil), .ready, nil, "again, by the saved port")

    let (without, _) = await client(of: server)
    expect(await without.find(port: server.port), .needsKey, .needs_key, "no key")
    let (wrong, _) = await client(key: "wrong-key-123", of: server)
    expect(await wrong.find(port: server.port), .badKey, .bad_key, "a wrong key")
    server.stop()
    expect(await with.find(port: nil), .off, .omlx_off, "after it was closed")

    let free = Server.omlx("--key", "")
    let (owner, _) = await client(key: canary), (plain, _) = await client()
    expect(await plain.find(port: free.port), .ready, nil, "a server that somebody started without the app, and that asks for no key")
    check(await MainActor.run { !plain.mayHaveKey }, "omp gets no key for it")
    expect(await owner.find(port: free.port), .missing, .omlx_other, "but not if a key is stored: then the owner's oMLX asks for one")
    check(await MainActor.run { !owner.mayHaveKey }, "omp gets no key for it then either")
    let app = Server.omlx("--key", canary), (open, _) = await client(of: app)
    expect(await open.find(port: free.port), .missing, .omlx_other, "nor while the app is open, also without a key")
    app.stop()
    same(keys(free), ["none"], "it never got the key")
    free.stop()
    let foreign = Server.omlx("--key", canary)
    expect(await owner.find(port: foreign.port), .missing, .omlx_other, "one that asks for the key")
    same(keys(foreign), ["none"], "without getting it")
    foreign.stop()
}

private func testOthers() async {
    for kind in ["other", "other-json", "redirect"] {
        let server = Server.omlx("--as", kind, "--key", canary)
        let (client, _) = await client(key: canary)
        let found = await client.find(port: server.port)
        expect(found, .missing, .omlx_other, kind)
        same(found.port, server.port, "port of \(kind)")
        same(keys(server), ["none"], "\(kind) never got the key")
        server.stop()
    }
    // It speaks like oMLX, but the process it names does not hold the port.
    for pid in ["1", "\(getpid())", "-5"] {
        let server = Server(here + "/impostor.py", [pid, "127.0.0.1", "0"], ownLog: true)
        let (client, _) = await client(key: canary)
        expect(await client.find(port: server.port), .missing, .omlx_other, "an impostor with id \(pid)")
        same(text(server.log), "/health none\n", "the impostor never got the key")
        server.stop()
    }
    // oMLX was found, then it ends and another program takes its port.
    let real = Server.omlx()
    let (late, _) = await client(key: "test-key", of: real)
    expect(await late.find(port: real.port), .ready, nil, "oMLX itself")
    real.stop()
    let taker = Server.omlx("--as", "other", "--port", "\(real.port)")
    same(taker.port, real.port, "the same port")
    expect(await late.load("mock-huge"), .off, .omlx_off, "loading from another program")
    same(taker.requests.count, 0, "the program that took the port was not asked, so it has no key")
    taker.stop()
    // On the standard port, while oMLX is not running: the owner should open oMLX.
    let server = Server.omlx("--as", "other")
    let (closed, _) = await client(standard: server.port)
    expect(await closed.find(port: nil), .off, .omlx_off, "another program on the standard port, oMLX closed")
    let (none, _) = await client(installed: false, standard: server.port)
    expect(await none.find(port: nil), .missing, .omlx_missing, "another program on the standard port, no oMLX")
    server.stop()
}

/// Programs that do everything right: they speak like oMLX and name a process that holds the port.
private func testThieves() async {
    let app = Server.omlx("--key", canary)              // the oMLX app is open, but it listens somewhere else
    let thief = Server(here + "/impostor.py", ["self", "127.0.0.1", "0"], ownLog: true)
    let (one, _) = await client(key: canary, of: app)
    expect(await one.find(port: thief.port), .missing, .omlx_other, "an impostor that names itself")
    same(text(thief.log), "/health none\n", "it never got the key, and is asked nothing more")
    thief.stop(); app.stop()

    // oMLX listens at one address and somebody else at 127.0.0.1, on the same port. What Capiz sends goes to the other one.
    let real = Server(here + "/impostor.py", ["self", "::1", "0"], ownLog: true)
    let nearer = Server(here + "/impostor.py", ["\(real.process.processIdentifier)", "127.0.0.1", "\(real.port)"], ownLog: true)
    same(nearer.port, real.port, "the same port")
    let (two, _) = await client(key: canary, of: real)
    expect(await two.find(port: nil), .missing, .omlx_other, "somebody nearer than oMLX")
    same(text(nearer.log), "/health none\n", "the nearer one never got the key")
    nearer.stop(); real.stop()

    // The same, and no look at the open files of any process can find the nearer one.
    let open = Server.omlx("--key", canary, "--host", "all"), (three, _) = await client(key: canary, of: open)
    expect(await three.find(port: nil), .ready, nil, "oMLX at all addresses"); check(three.mayHaveKey, "it gets the key"); let asked = open.requests.count
    let hidden = Server(here + "/impostor.py", ["self", "hidden", "\(open.port)"], ownLog: true)
    same(hidden.port, open.port, "the same port"); same(OmlxClient.listeners(on: open.port), [open.process.processIdentifier], "only oMLX is seen there")
    check(!OmlxClient.isHeld(open.port, by: open.process.processIdentifier), "but a connection does not end up in it")
    same(await ListenerOwner.proof(open.port, by: open.process.processIdentifier, patience: 5), .no, "that is sure at once, also for somebody who would wait")
    check(await three.load("mock-huge").state != .ready && open.requests.count == asked, "so the key does not go out"); hidden.stop()
    expect(await three.find(port: nil), .ready, nil, "the hidden one is gone"); same(await ListenerOwner.proof(open.port, by: open.process.processIdentifier, patience: 5), .yes, "and oMLX has its port alone"); open.stop()
}

private func testStates() async {
    let (none, _) = await client(installed: false)
    expect(await none.find(port: nil), .missing, .omlx_missing, "no oMLX on this Mac")
    let (closed, _) = await client()
    expect(await closed.find(port: nil), .off, .omlx_off, "oMLX is closed")
    expect(await closed.find(port: 1), .off, .omlx_off, "nobody at the port that was typed")

    // The server as a child of the app (here: of this test), on a port that nobody knows. Other tests have children too, so a
    // small helper of its own plays the app.
    let app = Process(), pipe = Pipe()
    app.executableURL = URL(fileURLWithPath: "/bin/sh")
    app.arguments = ["-c", "/usr/bin/python3 -IB \"$1\" --key app-key-12345 & child=$!; trap 'kill $child' TERM; wait", "sh", kitFolder + "/fake_omlx.py"]
    app.standardOutput = pipe
    app.standardError = FileHandle.nullDevice
    try! app.run()
    remember(app)
    let line = pipe.fileHandleForReading.availableData
    let port = ((try? JSONSerialization.jsonObject(with: line)) as? [String: Any])?["port"] as? Int
    same(OmlxClient.ports(below: app.processIdentifier), [port].compactMap { $0 }, "the port of the app's child")
    let (running, _) = await client(key: "app-key-12345", app: app.processIdentifier)
    let found = await running.find(port: nil)
    expect(found, .ready, nil, "found through the app")
    same(found.port, port, "port found through the app")
    app.terminate()

    for (kind, state) in [("loading", CodeOmlx.State.loading), ("starting", .loading)] {
        let server = Server.omlx("--as", kind)
        let (client, _) = await client(key: "test-key", of: server)
        expect(await client.find(port: server.port), state, .busy, kind)
        await until("it asks again by itself") { server.requests.count > 3 }
        server.stop()
        await until("it sees that oMLX was closed") { client.state.state == .off }
    }
    let silent = Server.omlx("--as", "hang")
    let (typed, _) = await client(key: canary), (own, _) = await client(key: canary, app: silent.process.processIdentifier)
    async let one = typed.find(port: silent.port)
    async let two = own.find(port: nil)
    expect(await one, .off, .omlx_off, "no answer at the port that was typed")
    expect(await two, .loading, .busy, "no answer from oMLX itself")
    same(keys(silent), ["none"], "the silent one never got the key")
    silent.stop()
}

private func testLoad() async {
    for (outcome, error) in [("memory", CodeErrorCode.no_memory), ("busy", .busy), ("gone", .no_model), ("error", .model_error)] {
        let server = Server.omlx("--load", outcome, "--slow", "0.1")
        let (client, _) = await client(key: "test-key", of: server)
        _ = await client.find(port: server.port)
        let after = await client.load("mock-huge")
        expect(after, .ready, error, "loading: \(outcome)")
        same(after.models.filter(\.loading).count, 0, "nothing is loading after \(outcome)")
        server.stop()
    }
    let server = Server.omlx("--slow", "2.5")
    let (client, _) = await client(key: "test-key", of: server)
    _ = await client.find(port: server.port)
    expect(await client.load("mock-coder"), .ready, nil, "already loaded")
    expect(await client.load("mock-nothing"), .ready, .no_model, "no such model")
    let begin = Date()
    let first = await client.load("mock-eyes")
    expect(first, .loading, nil, "loading")
    check(Date().timeIntervalSince(begin) < 2 && first.models[1].loading, "it answers before the model is there")
    expect(await client.find(port: nil), .loading, nil, "a look in between")
    expect(await client.load("mock-huge"), .loading, .busy, "a second model at the same time")
    await until("the model is loaded") { client.state.state == .ready && client.state.models[1].loaded }
    same(server.requests.filter { ($0["path"] as? String ?? "").hasSuffix("/load") }.count, 1, "one request to load")
    server.stop()
    let gone = await client.load("mock-huge")
    expect(gone, .off, .omlx_off, "loading after oMLX was closed")
}

private func testModels() {
    func model(_ more: [String: Any]) -> CodeModel? { OmlxClient.model(["id": "org--a:b", "model_type": "llm", "loaded": true].merging(more) { $1 }) }
    same(model(["reasoning_levels": ["off", "on"]])?.thinking, ["off", "medium"], "only a switch")
    same(model(["reasoning_levels": ["low", "ultra", "max", "high"]])?.thinking, ["low", "high", "max"], "levels omp does not know")
    same(model(["max_context_window": NSNull(), "model_context_length": 8_192])?.context, 8_192, "the model's own length")
    same(model([:])?.context, 32_768, "no length at all")
    same(model(["model_alias": "Coder"])?.name, "Coder", "the name given in oMLX")
    for wrong: [String: Any] in [["id": ""], ["id": 5], ["model_type": "embedding"], ["model_type": NSNull()], ["is_hidden": true], ["is_helper": true]] {
        check(model(wrong) == nil, "not for the list: \(wrong)")
    }
}
