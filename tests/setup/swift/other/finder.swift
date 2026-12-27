import Foundation

/// Says who was chosen, as `SetupCenter` does. Capiz's own oMLX is one that the test names.
final class Choice: OmlxOwn {
    var isChosen = false, isComing = false, seat: OmlxSeat?, other: OmlxOther?
    /// Called each time that somebody wants to know which process the app is: so a test can change something in the middle of a look at it.
    var whenAsked: () -> Void = {}
    @MainActor func ready() async -> OmlxSeat? { seat }
    func name(of model: String) -> String? { model }
}
/// An engine whose look ends when the test says so.
private final class Slow: OmlxOther {
    var who = CodeOther(name: "Ollama", kind: .ollama), looks: [CheckedContinuation<Void, Never>] = [], port = 7
    @MainActor func look() async -> CodeOmlx {
        let who = who, port = port
        await withCheckedContinuation { looks.append($0) }
        return CodeOmlx(state: .ready, port: port, models: [CodeModel(id: "\(who.name) \(looks.count)", name: "", loaded: true, loading: false, sees: false, context: 1, thinking: [])], other: who)
    }
    func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? { port == self.port ? nil : .omlx_other }
}
private var kept: [Choice] = []                         // the client holds it only weakly

@MainActor private func client(_ choice: Choice, app: Server) -> (OmlxClient, CodeStore) {
    let store = CodeStore(data: newFolder("client"))
    check(store.setKey(canary), "a key for the oMLX app is stored")
    let client = OmlxClient(store: store, places: .init(app: { choice.whenAsked(); return app.process.processIdentifier }, installed: { true }, standardPort: app.port))
    client.own = choice
    kept.append(choice)
    return (client, store)
}

/// K2, and the second test of the plan: while another engine is chosen no key is given away and the app is asked nothing.
@MainActor func testFinder() async {
    let app = Server(kitFolder + "/../../code/kit/fake_omlx.py", ["--key", canary, "--slow", "1"]), ollama = Away.at("one/ollama"), other = engine(ollama.port), choice = Choice()
    let (one, store) = client(choice, app: app)
    var shown: [CodeOmlx] = []
    one.onChange = { shown.append($0) }
    check(await one.find(port: nil).state == .ready && one.mayHaveKey && one.other == nil, "the app, with its key")
    _ = other.take(await other.search(port: nil)[0], context: nil, none)
    var count = app.requests.count
    choice.other = other
    check(await one.ownKey == nil && !one.mayHaveKey && one.other === other, "at the click, before any look: no key for anybody")
    shown = []
    var found = await one.find(port: app.port)
    check(found.state == .ready && found.port == ollama.port && found.models.map(\.id) == ["llama3.2:3b"] && found.other == CodeOther(name: "Ollama", kind: .ollama) && found.own == nil, "only the other one, whatever port is asked for: \(found)")
    same(shown.map(\.state), [.searching, .ready], "what the pages hear"); check(shown.allSatisfy { $0.other == other.who }, "and each time who it is about")
    check(await one.ownKey == nil && !one.mayHaveKey, "no key after the look either"); same(store.omlxPort, app.port, "the port of the app is still the app's")
    // It loads its models by itself.
    let asked = ollama.asked.count
    found = await one.load("llama3.2:3b")
    check(found.state == .ready && !ollama.asked.dropFirst(asked).contains { $0.contains("load") || $0.contains("generate") }, "nothing is loaded from here: \(found.state)")
    same(app.requests.count, count, "all this time the app was asked nothing")

    // Back to the app: its key counts only after a look at it.
    choice.other = nil
    check(!one.mayHaveKey, "not before the look")
    shown = []
    found = await one.find(port: nil)
    check(found.state == .ready && found.other == nil && found.port == app.port && one.mayHaveKey, "the app as ever"); check(shown.first?.state == .searching && shown.allSatisfy { $0.other == nil }, "nothing says any more that it is the other one")
    // A model was being loaded in the app when the other one was chosen: how that ends changes nothing.
    _ = await one.load("mock-huge")
    choice.other = other
    _ = await one.find(port: nil)
    await until("the app has loaded it") { app.requests.contains { ($0["path"] as? String ?? "").hasSuffix("/load") } }
    count = app.requests.count
    await pause(1.5)
    check(one.state.other == other.who && one.state.models.map(\.id) == ["llama3.2:3b"] && !one.state.models[0].loading, "still the other one: \(one.state)")
    same(app.requests.count, count, "and the app was asked nothing more"); check(!one.mayHaveKey, "no key")
    // The same with an oMLX that somebody started by hand: there no missing key stops a request.
    let hand = Server(kitFolder + "/../../code/kit/fake_omlx.py", ["--key", "", "--slow", "0.5"]), next = Choice()
    let two = OmlxClient(store: CodeStore(data: newFolder("hand")), places: .init(app: { nil }, installed: { false }, standardPort: hand.port))
    two.own = next
    same(await two.find(port: nil).state, .ready, "one without an app and without a key")
    let load = Task { @MainActor in await two.load("mock-huge") }
    await until("it is being loaded") { two.state.state == .loading }
    next.other = other
    let looks = hand.requests.filter { !($0["path"] as? String ?? "").hasSuffix("/load") }.count
    same(await two.find(port: nil).other?.name, "Ollama", "the other one is there at once"); _ = await load.value; await pause(0.5)
    check(hand.requests.contains { ($0["path"] as? String ?? "").hasSuffix("/load") }, "the load was begun")
    same(hand.requests.filter { !($0["path"] as? String ?? "").hasSuffix("/load") }.count, looks, "and its end was not asked for")
    check(two.state.other != nil && two.state.models.map(\.id) == ["llama3.2:3b"], "nor shown: \(two.state)")
    hand.stop()

    // Capiz's own oMLX and back.
    let key = String(repeating: "ab", count: 32), engine = Server(kitFolder + "/../../code/kit/fake_omlx.py", ["--key", key])
    (choice.other, choice.isChosen) = (nil, true)
    choice.seat = OmlxSeat(pid: engine.process.processIdentifier, started: OmlxClient.started(engine.process.processIdentifier) ?? 0, port: engine.port, key: key)
    found = await one.find(port: nil)
    check(await one.ownKey == key && found.own == true && found.other == nil, "Capiz's own: \(found.state)")
    (choice.other, choice.isChosen) = (other, false)
    check(await one.ownKey == nil && !one.mayHaveKey, "and away from it: its key is out of reach at once"); let last = engine.requests.count
    same(await one.find(port: nil).other?.name, "Ollama", "the other one"); same(engine.requests.count, last, "it was asked nothing any more")
    // It goes away while it is in use.
    ollama.stop()
    found = await one.find(port: nil)
    check(found.state == .off && found.error == .omlx_off && found.other?.name == "Ollama" && !one.mayHaveKey, "nobody else is taken instead: \(found)"); same(app.requests.count, count, "also not the app")
    app.stop(); engine.stop()
}

/// A look that ends after the choice was changed is about the wrong one. Its result is never shown and nobody gets it.
@MainActor func testLate() async {
    let app = Server(kitFolder + "/../../code/kit/fake_omlx.py", ["--key", canary]), choice = Choice(), slow = Slow(), (one, _) = client(choice, app: app)
    @MainActor func look() async -> Task<CodeOmlx, Never> {
        let count = slow.looks.count, task = Task { @MainActor in await one.find(port: nil) }
        await until("a look has begun") { slow.looks.count > count }
        return task
    }
    var shown: [CodeOmlx] = []
    one.onChange = { shown.append($0) }
    // Away from the other one, while it is looked at.
    choice.other = slow
    let a = await look()
    choice.other = nil
    slow.looks[0].resume()
    var found = await a.value
    check(found.other == nil && found.port == app.port && one.mayHaveKey, "who asked gets the app: \(found)"); check(!shown.contains { $0.state == .ready && $0.other != nil }, "the other one's models were never shown")
    // To it, while the app is looked at: the answer of the app comes late.
    var times = 0
    choice.whenAsked = { times += 1; if times == 3 { choice.other = slow; shown = [] } }       // the look has begun and has asked who holds the port
    let b = Task { @MainActor in await one.find(port: nil) }
    await until("it is looked at") { slow.looks.count > 1 }
    choice.whenAsked = {}
    check(times >= 3 && app.requests.count > 2, "the app was looked at in earnest")
    slow.looks[1].resume(); found = await b.value
    check(found.other == slow.who && !one.mayHaveKey, "who asked gets the other one: \(found)"); check(!shown.contains { $0.other == nil }, "and nobody hears of the app")
    // Two looks, the newer one is done first; then another engine at the same place.
    let c = await look(), d = await look()
    slow.looks[3].resume(); _ = await d.value; slow.looks[2].resume()
    same(await c.value.models.map(\.id), await d.value.models.map(\.id), "both have the newest")
    let e = await look()
    (slow.who, slow.port) = (CodeOther(name: "Jan", kind: .plain), 8)
    let count = slow.looks.count
    slow.looks[4].resume()
    await until("it is looked at again") { slow.looks.count > count }
    slow.looks[count].resume()
    same(await e.value.other?.name, "Jan", "the one that was chosen last")
    app.stop()
}
