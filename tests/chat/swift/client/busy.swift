import Foundation

// The door to an oMLX that is only busy: its event loop does everything itself, so for some seconds it takes no connection. A question waits for that as it waits for an answer.
// It is never "another program" or "oMLX has stopped", the window can be used meanwhile, and Stop does not wait. The stand-in has threads, so it is halted instead.

private let stored = "canary-key-0000", ownKey = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
private func body() -> Data { Data(#"{"messages":[],"model":"\#(FakeOmlx.qwen)","stream":true}"#.utf8) }

private final class Own: OmlxOwn {
    let isChosen = true, isComing = false, seat: OmlxSeat?
    init(_ server: StandIn) { seat = OmlxClient.started(server.pid).map { OmlxSeat(pid: server.pid, started: $0, port: server.port, key: ownKey) } }
    func ready() async -> OmlxSeat? { seat }
    func name(of model: String) -> String? { model }
}

/// The real `OmlxClient`, and the test hears when its look is done: right after the list of models was answered, before the question goes out.
private final class Finder: OmlxFinding {
    let client: OmlxClient
    var afterLook: () -> Void = {}
    init(_ client: OmlxClient) { self.client = client }
    var state: CodeOmlx { client.state }
    var mayHaveKey: Bool { client.mayHaveKey }
    var own: OmlxOwn? { client.own }
    var onChange: ((CodeOmlx) -> Void)?
    func ownKey(at port: Int, seconds: Double) async -> Result<String, CodeError> { await client.ownKey(at: port, seconds: seconds) }
    @MainActor func find(port: Int?) async -> CodeOmlx {
        let found = await client.find(port: port)
        afterLook()
        return found
    }
    func load(_ model: String) async -> CodeOmlx { await client.load(model) }
}

@MainActor private final class Rig {
    let server: StandIn, finder: Finder, own: Own?, name: String, link: ChatOmlxLink, client: ChatClient
    init(own isOwn: Bool, silence: Double = 30) {
        let server = StandIn.omlx("normal", key: isOwn ? ownKey : stored), data = Kit.work.appendingPathComponent("data-busy-\(UUID().uuidString)")
        try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        let store = CodeStore(data: data), places = OmlxClient.Places(app: { server.pid }, installed: { true }, standardPort: server.port), omlx = OmlxClient(store: store, places: places)
        check(store.setKey(stored), "a stored key")
        own = isOwn ? Own(server) : nil
        omlx.own = own
        (self.server, name, finder) = (server, isOwn ? "its own one" : "the app", Finder(omlx))
        link = ChatOmlxLink(omlx: finder, store: store, saveKey: { _ in false }, places: places, silence: silence)
        client = ChatClient(omlx: link)
    }
    /// Halted once, after the next look.
    func haltsAfterLook(_ time: Double) { finder.afterLook = { [weak self] in self?.finder.afterLook = {}; self?.server.halt(time) } }
    func says() async -> String {
        var end = "nothing"
        do { for try await piece in client.answer(body()) { if case .end(let word) = piece { end = word } } } catch { return (error as? ChatError)?.code.rawValue ?? "?" }
        return end
    }
}

/// How long the main thread was not to be had at most.
@MainActor private func holdsUp(_ work: @MainActor () async -> Void) async -> Double {
    var last = Date(), most = 0.0
    let timer = Timer(timeInterval: 0.01, repeats: true) { _ in most = max(most, Date().timeIntervalSince(last)); last = Date() }
    RunLoop.main.add(timer, forMode: .common)
    await work()
    await seconds(0.05)
    timer.invalidate()
    return most
}

@MainActor func testBusy() async {
    async let a: Void = waits(own: false), b: Void = waits(own: true)
    async let c: Void = again(own: false), d: Void = again(own: true)
    async let e: Void = gone()
    _ = await (a, b, c, d, e)
}

@MainActor private func waits(own: Bool) async {
    let rig = Rig(own: own), server = rig.server
    var began = Date(), said = ""
    rig.haltsAfterLook(2)
    let held = await holdsUp { said = await rig.says() }
    same(said, "stop", "\(rig.name): an answer when it is there again"); check(Date().timeIntervalSince(began) > 1.5, "\(rig.name): it was halted")
    check(held < 0.5, "\(rig.name): the window waited \(held) s")
    same(server.requests(ChatPath.chat.rawValue).map { $0["key"] as? String }, ["right"], "\(rig.name): asked once, with its key")

    // Stop while it waits: at once, and the question never goes out.
    rig.haltsAfterLook(2); began = Date()
    let stopped = Task { await rig.says() }
    await seconds(0.6)
    let pressed = Date(); stopped.cancel()
    same(await stopped.value, "nothing", "\(rig.name): stopped without an error"); check(Date().timeIntervalSince(pressed) < 0.5, "\(rig.name): at once")
    await seconds(2)
    same(server.requests(ChatPath.chat.rawValue).count, 1, "\(rig.name): it never went out")

    // Longer than anybody waits
    let short = Rig(own: own, silence: 0.4)
    short.haltsAfterLook(2)
    same(await short.says(), "busy", "\(rig.name): it is busy, and nothing worse")
    if case .failure(let error) = await { short.haltsAfterLook(2); return await short.client.search("tide table") }() { same(error.code, .busy, "\(rig.name): a search too") } else { check(false, "\(rig.name): a search went out") }
    same(short.server.requests(ChatPath.chat.rawValue).count + short.server.requests(ChatPath.search.rawValue).count, 0, "\(rig.name): nothing was sent")
    server.stop(); short.server.stop()
}

/// Busy again and again, as while it answers Code. With some time in between there is an answer. With only an instant the look before the question can run out of time
/// (`/health` gets 5 seconds): then Chat says that oMLX is loading. It never says that somebody else is there or that it has stopped. An answer can take half a
/// minute then, so after 10 seconds the question is stopped ("nothing").
@MainActor private func again(own: Bool) async {
    for (free, ends) in [(0.2, ["stop"]), (0.03, ["stop", "loading", "busy", "nothing"])] {
        let rig = Rig(own: own), server = rig.server
        let beat = Task { while !Task.isCancelled { server.halt(1.3); await seconds(1.3 + free) } }
        for n in 1...(free < 0.1 ? 1 : 3) {
            let question = Task { await rig.says() }, end = Task { await seconds(10); if !Task.isCancelled { question.cancel() } }
            let said = await question.value
            end.cancel()
            check(ends.contains(said), "\(rig.name), busy again and again with \(free) s in between: \(said), question \(n)")
        }
        beat.cancel(); await beat.value
        server.stop()
    }
}

/// The owner uses another one by the time that it is there again: this one gets nothing.
@MainActor private func gone() async {
    let rig = Rig(own: false)
    rig.haltsAfterLook(1.5)
    let late = Task { await rig.says() }
    await seconds(0.8)
    let next = Own(rig.server); rig.finder.client.own = next
    same(await late.value, "omlx_off", "Capiz's own one was chosen meanwhile"); same(rig.server.requests(ChatPath.chat.rawValue).count, 0, "the app got no question")
    rig.server.stop()
}
