import Foundation

// The door to Capiz's own oMLX: its own key, never the stored one, and never a question for a key.

private let stored = "canary-key-0000", ownKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
private func body() -> Data { Data(#"{"messages":[],"model":"\#(FakeOmlx.qwen)","stream":true}"#.utf8) }

private final class Own: OmlxOwn {
    var isChosen = true, isComing = false, seat: OmlxSeat?
    init(_ server: StandIn) { seat = OmlxClient.started(server.pid).map { OmlxSeat(pid: server.pid, started: $0, port: server.port, key: ownKey) } }
    func ready() async -> OmlxSeat? { await MainActor.run { seat } }
    func name(of model: String) -> String? { model == FakeOmlx.qwen ? "Qwen" : nil }
}

/// Finds Capiz's own oMLX, but in the last moment its key is not given out: somebody else holds the port by now.
private final class LateFinder: OmlxFinding {
    var state: CodeOmlx
    let mayHaveKey = false
    var onChange: ((CodeOmlx) -> Void)?
    init(_ port: Int) { state = FakeOmlx.ready; state.port = port; state.own = true }
    func find(port: Int?) async -> CodeOmlx { state }
    func load(_ model: String) async -> CodeOmlx { state }
}

@MainActor func testOwn() async {
    func read(_ client: ChatClient) async -> (end: String?, error: ChatError?) {
        var end: String?
        do { for try await piece in client.answer(body()) { if case .end(let word) = piece { end = word } } } catch { return (end, error as? ChatError) }
        return (end, nil)
    }
    func keys(_ server: StandIn) -> Set<String> { Set(server.events("request").compactMap { $0["key"] as? String }) }
    let app = StandIn.omlx("normal", key: stored), engine = StandIn.omlx("normal", key: ownKey), own = Own(engine)
    let data = Kit.work.appendingPathComponent("data-own")
    try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
    let store = CodeStore(data: data), places = OmlxClient.Places(app: { app.pid }, installed: { true }, standardPort: app.port)
    check(store.setKey(stored), "the key is stored")
    let omlx = OmlxClient(store: store, places: places), link = ChatOmlxLink(omlx: omlx, store: store, saveKey: { store.setKey($0) }, places: places), client = ChatClient(omlx: link)
    omlx.onChange = { link.changed($0) }

    check(!link.isOwn && !link.isComing, "no set-up: only the app")
    omlx.own = own
    check(link.isOwn && !link.isComing, "at once, before a look")
    same(await read(client).end, "stop", "an answer"); same(keys(engine), ["none", "right"], "its own key"); same(app.events("request").count, 0, "the app was not asked")
    if case .failure(let error) = await client.search("tide table") { check(false, "a search: \(error)") }
    same(engine.requests(ChatPath.search.rawValue).first?["key"] as? String, "right", "the same for a search")
    check(!link.withoutKey("a \(ownKey) b \(stored)").contains { $0.isNumber }, "both keys are taken out of texts")
    engine.play("http-401"); same(await read(client).error?.code, .omlx_off, "it refuses its key: nobody is asked to type one")
    engine.play("normal")

    own.isComing = true
    check(link.isComing, "the set-up is not done"); same(await link.find().state, .missing, "nothing to ask yet")
    same(await read(client).error?.code, .omlx_missing, "no answer yet")
    own.isChosen = false
    check(!link.isOwn && !link.isComing, "the app was chosen"); same(await read(client).end, "stop", "an answer by the app"); same(keys(app), ["none", "right"], "with the stored key")

    let late = LateFinder(engine.port), asked = engine.events("request").count, door = ChatOmlxLink(omlx: late, store: store, saveKey: { _ in false }, places: places)
    same(await read(ChatClient(omlx: door)).error?.code, .omlx_off, "taken in the last moment")
    await seconds(0.1)
    same(engine.events("request").count, asked, "it got nothing at all"); check(!keys(engine).contains("wrong") && !keys(app).contains("wrong"), "no key ever went to the wrong one")
    app.stop(); engine.stop()
}
