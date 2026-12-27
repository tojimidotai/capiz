import Foundation

/// Capiz's own oMLX for `OmlxClient`, told by the test what to say. The process behind it is one of the local servers.
private final class Own: OmlxOwn {
    var isChosen = true, isComing = false, seat: OmlxSeat?, comes = true
    var asked = 0, names = ["mock-coder": "Coder 4", "mock-huge": "Huge 4"]
    /// While `holds`, everybody who asks waits here until the test opens his gate.
    var holds = false, gates: [CheckedContinuation<Void, Never>] = []
    init(_ server: Server?, port: Int? = nil, key: String = ownKey, later: UInt64 = 0) {
        guard let server, let started = OmlxClient.started(server.process.processIdentifier) else { return }
        seat = OmlxSeat(pid: server.process.processIdentifier, started: started + later, port: port ?? server.port, key: key)
    }
    @MainActor func ready() async -> OmlxSeat? {
        asked += 1
        let comes = comes
        if holds { await withCheckedContinuation { gates.append($0) } }
        return comes ? seat : nil
    }
    func name(of model: String) -> String? { names[model] }
}
private let ownKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

private var kept: [Own] = []            // the client holds its `own` only weakly
/// The owner has a key stored and his app runs, so there is something that could go to the wrong place.
@MainActor private func client(_ own: Own, app: Server? = nil) -> (OmlxClient, CodeStore) {
    let store = CodeStore(data: newFolder("own"))
    check(store.setKey(canary), "key")
    let client = OmlxClient(store: store, places: .init(app: { app?.process.processIdentifier }, installed: { true }, standardPort: app?.port ?? 1))
    client.own = own
    kept.append(own)
    client.onChange = { note($0.json) }
    return (client, store)
}
private func keys(_ server: Server) -> [String] { Set(server.requests.compactMap { $0["key"] as? String }).sorted() }
private func isOff(_ found: CodeOmlx, _ what: String, line: Int = #line) {
    check(found.state == .off && found.error == .omlx_off && found.own == true && found.models.isEmpty, "\(what): \(found.state), \(found.error?.rawValue ?? "no error")", line: line)
}

@MainActor func testOwn() async {
    // Each one gets its own key and never the other one's.
    let app = Server.omlx("--key", canary), engine = Server.omlx("--key", ownKey), own = Own(engine), (one, store) = client(own, app: app)
    var found = await one.find(port: app.port)
    check(found.state == .ready && found.own == true && found.port == engine.port, "only the own one, whatever port is asked for"); same(found.models.map(\.name), ["Coder 4", "Huge 4"], "its names, and no model that Capiz did not load")
    same(await one.load("mock-eyes").error, .no_model, "nor can it be loaded"); check(!engine.requests.contains { ($0["path"] as? String ?? "").contains("mock-eyes") }, "nobody asked for it")
    same(await one.ownKey, ownKey, "its key"); check(!one.mayHaveKey, "not the stored one"); same(store.omlxPort, nil, "its port is not stored")
    same(store.withoutKey("x \(ownKey)"), "x [key]", "its key is taken out of texts")
    same(app.requests.count, 0, "the app was not asked")
    // The owner goes back to the app: at once, not only after the next look.
    own.isChosen = false
    check(await one.ownKey == nil && !one.mayHaveKey, "no key before the next look")
    found = await one.find(port: nil)
    check(found.state == .ready && found.own == nil && found.port == app.port && found.models.first?.name == "mock-coder", "the app, as ever: \(found.state)")
    check(await one.ownKey == nil && one.mayHaveKey && store.omlxPort == app.port, "the stored key for it")
    let before = engine.requests.count
    same((await one.find(port: engine.port)).error, .omlx_other, "for the app's owner the engine is a stranger")
    same(engine.requests.dropFirst(before).map { $0["key"] as? String }, ["none"], "it is asked without a key")
    own.isChosen = true
    check(!one.mayHaveKey, "and back again: no stored key before the next look")
    // Loading goes to the one that was chosen, without another look before.
    _ = await one.load("mock-huge")
    await until("loaded") { one.state.models.last?.loaded == true }
    check(one.state.own == true && !app.requests.contains { ($0["path"] as? String ?? "").hasSuffix("/load") }, "loaded by the own one")
    same(keys(engine), ["none", "right"], "the stored key never came to the engine"); same(keys(app), ["none", "right"], "nor its key to the app")

    // Not done yet, or it does not start: nobody is asked, also not the app.
    let count = app.requests.count
    own.isComing = true; found = await one.find(port: nil)
    check(found.state == .missing && found.error == nil && found.own == true && own.asked == 2, "it is coming: \(found.state), \(own.asked)")
    own.isComing = false; own.comes = false; isOff(await one.find(port: nil), "it does not start"); same(await one.ownKey, nil, "no key")
    same(app.requests.count, count, "the app was not asked instead")
    own.comes = true; check(await one.find(port: nil).state == .ready, "started again")
    // It ended, and another process has its number or its port.
    own.seat?.started += 1; same(await one.ownKey, nil, "another start time")
    app.stop()

    // Everybody who listens on the port has to be the engine itself. Others are not even asked who they are.
    let asked = engine.requests.count
    isOff(await client(Own(engine, later: 1)).0.find(port: nil), "the number is the same, the start time is not"); same(engine.requests.count, asked, "it was asked nothing")
    let sibling = Server.omlx("--key", ownKey)          // another child of this process, as a server that omp started
    isOff(await client(Own(engine, port: sibling.port)).0.find(port: nil), "another child of Capiz"); same(sibling.requests.count, 0, "it was asked nothing")
    let nearer = Server(here + "/impostor.py", ["\(engine.process.processIdentifier)", "::1", "\(engine.port)"], ownLog: true)
    isOff(await client(Own(engine)).0.find(port: nil), "somebody else on the same port"); same(text(nearer.log), "", "it was asked nothing"); same(engine.requests.count, asked, "nor the engine")
    nearer.stop(); sibling.stop()
    let open = Server.omlx("--key", ownKey, "--host", "all"), (wide, _) = client(Own(open))
    same(await wide.find(port: nil).state, .ready, "one at all addresses"); same(await wide.ownKey, ownKey, "with its key"); let heard = open.requests.count
    let hidden = Server(here + "/impostor.py", ["self", "hidden", "\(open.port)"], ownLog: true)
    same(await wide.ownKey, nil, "somebody whose socket is open in no process gets the connections: no key"); isOff(await wide.find(port: nil), "nor is it asked anything"); same(open.requests.count, heard, "nobody was"); hidden.stop(); open.stop()
    let dead = Own(engine); engine.stop()
    let thief = Server(here + "/impostor.py", ["\(engine.process.processIdentifier)", "127.0.0.1", "\(engine.port)"], ownLog: true)
    isOff(await client(dead).0.find(port: nil), "an impostor that took the port"); same(text(thief.log), "", "it was asked nothing")
    thief.stop()

    // What is wrong with the engine is never the owner's key.
    for arguments in [["--key", "another-key-000"], ["--as", "other"], ["--as", "redirect"]] {
        let wrong = Server(kitFolder + "/fake_omlx.py", arguments), other = client(Own(wrong)).0
        isOff(await other.find(port: nil), "\(arguments)")
        check(!keys(wrong).contains("right"), "the key: \(keys(wrong))"); wrong.stop()
    }
    // Nothing is chosen: not a word of it.
    let lone = Server.omlx("--key", canary), quiet = Own(nil); quiet.isChosen = false
    found = await client(quiet, app: lone).0.find(port: nil)
    check(found.state == .ready && found.own == nil && quiet.asked == 0, "without the choice everything is as it was"); lone.stop()
    // The last look before a key goes out happens on the main thread.
    let seat = OmlxSeat(pid: getpid(), started: OmlxClient.started(getpid()) ?? 0, port: 1, key: ""), began = Date()
    for _ in 0..<20 { _ = OmlxClient.holds(seat) }
    print("a look at who holds a port: \(String(format: "%.1f", Date().timeIntervalSince(began) * 50)) ms")
}

/// omp asks for a model that is not in the memory, and oMLX loads it by itself. Nobody tells Capiz how that ends, so it looks again.
@MainActor func testOmpLoads() async {
    func ask(_ server: Server, _ model: String, key: String) -> Task<Void, Never> {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(server.port)/v1/models/\(model)/load")!)
        request.httpMethod = "POST"
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        return Task { [request] in _ = await CodeWeb.ask(request, seconds: 30, local: true) }
    }
    func loads(_ server: Server) -> Int { server.requests.filter { ($0["path"] as? String ?? "").hasSuffix("/load") }.count }
    let engine = Server.omlx("--key", ownKey, "--slow", "1.5"), own = Own(engine), (one, _) = client(own)
    let first = ask(engine, "mock-huge", key: ownKey)
    await until("omp's model is on its way") { loads(engine) == 1 }
    let found = await one.find(port: nil)
    check(found.state == .ready && found.models.last?.loading == true, "somebody else loads it")
    await until("Capiz sees by itself that it is there") { one.state.models.last?.loaded == true && one.state.models.last?.loading == false }
    await first.value

    // Capiz loads one itself. When that ends, the one of omp is still on its way.
    let other = Server.omlx("--key", ownKey, "--slow", "1.5"), both = Own(other), (two, _) = client(both)
    both.names["mock-eyes"] = "Eyes 4"
    _ = await two.find(port: nil)
    _ = await two.load("mock-eyes")                     // comes back after a second
    let second = ask(other, "mock-huge", key: ownKey)
    await until("omp's model is on its way there") { loads(other) == 2 }
    _ = await two.find(port: nil)
    await until("both are there") { two.state.models.count == 3 && two.state.models.allSatisfy { $0.loaded && !$0.loading } }
    await second.value

    // The app is not asked more often than ever, and Capiz's own one only as long as something is loaded.
    let app = Server.omlx("--key", canary, "--slow", "1.5"), nobody = Own(nil); nobody.isChosen = false
    let (three, _) = client(nobody, app: app), third = ask(app, "mock-huge", key: canary)
    await until("a model is on its way in the app") { loads(app) == 1 }
    same(await three.find(port: nil).models.last?.loading, true, "it is seen there too")
    let counts = [engine, other, app].map(\.requests.count)
    await pause(4)
    same([engine, other, app].map(\.requests.count), counts, "nobody looks again")
    await third.value
    [engine, other, app].forEach { $0.stop() }
}

/// A search that was overtaken by a newer one: whoever asked reads the state and takes the key next, so both have to be there when it comes back.
@MainActor func testOvertaken() async {
    let engine = Server.omlx("--key", ownKey), own = Own(engine), (one, _) = client(own)
    var back: [String] = []
    func look(_ name: String) async -> Task<CodeOmlx, Never> {
        let count = own.gates.count, task = Task { @MainActor in
            let found = await one.find(port: nil)
            back.append(name)
            check(await (one.ownKey != nil) == (found.state == .ready) && found == one.state, "\(name): what it says is what everybody reads now, \(found.state) and \(one.state.state)")
            return found
        }
        await until("\(name) has begun") { own.gates.count > count }
        return task
    }
    func lists() -> Int { engine.requests.filter { $0["path"] as? String == "/v1/models/status" }.count }
    own.holds = true
    let a = await look("a"), b = await look("b"), c = await look("c")
    own.gates[0].resume(); await until("a has its list") { lists() == 1 }
    own.gates[1].resume(); await until("b has its list") { lists() == 2 }
    await pause(0.3)
    same(back, [], "both wait for the newest"); same(one.state.state, .searching, "which has nothing yet")
    own.gates[2].resume()
    for task in [a, b, c] { same(await task.value.state, .ready, "all of them know it") }

    // The newest one is done first: nobody has to wait any more.
    let d = await look("d"), e = await look("e")
    own.gates[4].resume(); _ = await e.value
    own.gates[3].resume(); same(await d.value.state, .ready, "the older one comes back at once"); same(back.suffix(2), ["e", "d"], "one after the other")
    // Loading ended in between, which counts as newer too.
    let f = await look("f")
    let loaded = await one.load("mock-huge")
    await until("loaded") { one.state.models.last?.loaded == true }
    check([.ready, .loading].contains(loaded.state), "it is loaded meanwhile")
    own.gates[5].resume(); same(await f.value.models.last?.loaded, true, "and the look from before does not say otherwise")
    // The newest one finds nothing: that is what counts.
    let g = await look("g"); own.comes = false
    let h = await look("h")
    own.gates[6].resume(); await pause(0.3); own.gates[7].resume()
    same([await g.value.state, await h.value.state], [.off, .off], "it is off for both")

    // Many at once, and nobody is forgotten.
    (own.holds, own.comes) = (false, true)
    let states = await withTaskGroup(of: CodeOmlx.State.self) { group in
        for i in 0..<40 { group.addTask { await pause(Double(i) * 0.004); return await one.find(port: nil).state } }
        return await group.reduce(into: []) { $0.append($1) }
    }
    same(states, Array(repeating: .ready, count: 40), "all of them come back")
    engine.stop()
}
