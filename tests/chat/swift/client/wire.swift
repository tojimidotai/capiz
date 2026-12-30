import Foundation

// The door and the client against the stand-in for oMLX and against small servers of this test: what is asked, who gets the key, what comes back, how fast it stops.

private let key = "canary/key\"with\\signs-0000"
private struct Got { var pieces: [ChatPiece] = []; var error: ChatError?; var seconds = 0.0
    var text: String { pieces.reduce("") { if case .text(let more) = $1 { return $0 + more }; return $0 } }
    var thinking: String { pieces.reduce("") { if case .thinking(let more) = $1 { return $0 + more }; return $0 } }
    var calls: [ChatCall] { pieces.flatMap { if case .calls(let all) = $0 { return all }; return [] } }
    var end: String? { for case .end(let word) in pieces { return word }; return nil }
}
private func now() -> Double { ProcessInfo.processInfo.systemUptime }
private func body(_ model: String = FakeOmlx.qwen) -> Data { Data(#"{"messages":[],"model":"\#(model)","stream":true}"#.utf8) }
private func read(_ client: ChatClient, _ data: Data = body()) async -> Got {
    var got = Got(); let began = now()
    do { for try await piece in client.answer(data) { got.pieces.append(piece) } } catch { got.error = error as? ChatError; if got.error == nil { check(false, "another error: \(error)") } }
    got.seconds = now() - began
    return got
}

/// The real parts, put together as in the app.
@MainActor private final class Set_ {
    let server: StandIn, omlx: OmlxClient, store: CodeStore, link: ChatOmlxLink, client: ChatClient
    init(_ scene: String, key given: String? = key, wants: String = key, app: (() -> Int32?)? = nil, time: Double = 0.02, slices: Int = 0, silence: Double = 20) {
        let server = StandIn.omlx(scene, key: wants, time: time, slices: slices), data = Kit.work.appendingPathComponent("data-\(UUID().uuidString)")
        try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        let store = CodeStore(data: data), places = OmlxClient.Places(app: app ?? { server.pid }, installed: { true }, standardPort: server.port)
        if let given { check(store.setKey(given), "the key is stored") }
        let omlx = OmlxClient(store: store, places: places), link = ChatOmlxLink(omlx: omlx, store: store, saveKey: { store.setKey($0) }, places: places)
        omlx.onChange = { link.changed($0) }
        (self.server, self.omlx, self.store, self.link, client) = (server, omlx, store, link, ChatClient(omlx: link, silence: silence))
    }
    var asked: [[String: Any]] { server.requests(ChatPath.chat.rawValue) }
    var keys: Set<String> { Set(server.events("request").compactMap { $0["key"] as? String }) }
    /// What has to be true after every scene.
    func clean(_ what: String) {
        let all = server.events("request")
        check(!all.contains { $0["leak"] as? Bool == true }, "\(what): the key stands only in its header")
        check(!all.contains { $0["unloaded"] as? Bool == true }, "\(what): no request makes oMLX load a model")
        check(!all.contains { ["/elsewhere", "/v1/web/fetch"].contains($0["path"] as? String ?? "") || ($0["path"] as? String ?? "").hasSuffix("load") }, "\(what): nothing else is asked")
        check(server.events("mistake").isEmpty, "\(what): the stand-in worked")
    }
}

@MainActor func testWire() async {
    await stopping()                // alone, because it measures time
    await withTaskGroup(of: Void.self) { group in
        for test in [answers, failures, ends, theDoor, thieves, searches, silences, floods, rawServers] { group.addTask { await test() } }
    }
    await child()
}

private let reading: [ChatPiece] = [.reading(done: 0, total: 1_114), .reading(done: 1_114, total: 1_114)]

@MainActor private func answers() async {
    let set = Set_("normal")
    var got = await read(set.client)
    same(got.pieces, reading + [.thinking("Two plus two"), .thinking(" is four."), .text("4"), .end("stop"), .usage(prompt: 5_210, answer: 42, ms: 810)], "a whole answer")
    same(got.error, nil, "without an error"); same(set.asked.first?["key"] as? String, "right", "oMLX gets the key")
    same(text(set.asked.first?["body"] ?? ""), String(decoding: body(), as: UTF8.self), "the body arrives as it was made")

    let letters = "Größe: 5 €. 漢字かな交じり文。 👩‍👩‍👧‍👦 café \"quoted\" back\\slash\nnew line\ttab"
    for scene in ["letters", "nothink", "doubled", "doubled-length", "quiet-comment", "quiet-inside", "cached", "other-model", "long-think", "nodone", "cancelled", "rubbish"] {
        set.server.play(scene); got = await read(set.client)
        same(got.error, nil, scene)
        switch scene {
        case "letters": check(got.text == letters && got.thinking == "Grüße, 漢字, 👩‍👩‍👧, naïve", "letters cut in the middle: \(got.text)")
        case "nothink": check(got.text == "The rent is $2,450 a month." && got.thinking.isEmpty, scene)
        case "doubled": same(got.text, got.thinking, scene)
        case "doubled-length": check(got.text.isEmpty && got.end == "length" && !got.thinking.isEmpty, scene)
        case "quiet-comment": check(got.pieces.first == .text("Here I am."), scene)
        case "quiet-inside": same(Array(got.pieces.dropFirst(2).prefix(3)), [.thinking("Let me see"), .thinking(" again."), .text("Yes.")], scene)
        case "cached": same(got.pieces.first, .reading(done: 0, total: 0), scene)
        case "other-model": same(got.pieces.first, .model("Demo-24B-4bit"), scene)
        case "long-think": check(got.thinking.count == 62_000 && got.text == "Done." && got.seconds < 5, "\(scene): \(got.thinking.count) in \(got.seconds) s")
        case "nodone": same(got.pieces.suffix(2), [.text("4"), .end("stop")], scene)
        case "cancelled": same(got.end, "cancelled", scene)
        default: same(got.pieces, [.text("4"), .end("stop"), .usage(prompt: 5_210, answer: 42, ms: 810)], scene)
        }
    }
    for slices in [1, 2, 5] {
        let cut = Set_("letters", slices: slices)
        same(await read(cut.client).text, letters, "in pieces of \(slices) bytes")
    }

    // Calls, and back again with what the tools say
    set.server.play("web"); got = await read(set.client)
    same(got.calls.map(\.name), ["web_search"], "a search"); same(got.end, "tool_calls", "it wants an answer")
    set.server.play("two-calls"); same(await read(set.client).calls.map(\.id), ["call_1", "call_2"], "two calls")
    set.server.play("many-calls"); let many = await read(set.client).calls; check(many.count == 100 && Set(many.map(\.id)).count == 100, "a hundred calls")
    set.server.play("unknown-tool"); same(await read(set.client).calls.map(\.name), ["shell"], "a tool that Capiz did not send is handed on by its name")
    set.server.play("broken-arguments"); let broken = await read(set.client).calls
    let plan = ChatRequest.plan([ChatMessage(id: "q", role: .user, at: 1, text: "x")], ChatInput(model: FakeOmlx.model(FakeOmlx.qwen), thinking: "low", web: true, webEver: true))
    let round = ChatRound(calls: broken, replies: broken.map { .init(call: $0.id, text: ChatRequest.miss(.arguments, left: ChatLeft(searches: 9, pages: 9))) })
    same(await read(set.client, ChatRequest.body(plan, rounds: [round])).end, "stop", "the next round after broken arguments")
    let sent = (set.asked.last?["body"] as? [String: Any])?["messages"] as? [[String: Any]] ?? []
    same(sent.map { $0["role"] as? String }, ["system", "user", "assistant", "tool", "tool", "tool", "tool"], "a reply for each call")
    for scene in ["length-call", "line-after-call", "call-without-finish"] { set.server.play(scene); check(await read(set.client).calls.isEmpty, "\(scene): no call gets out") }
    set.clean("answers")
}

@MainActor private func failures() async {
    let set = Set_("normal")
    let cases: [(String, ChatErrorCode, String)] = [
        ("http-moved", .model_error, "Moved"), ("http-401", .bad_key, "Invalid API key"), ("http-404", .no_model, "not found"), ("http-507", .no_memory, "Cannot load"), ("http-409", .model_refused, "is busy"),
        ("http-409-failed", .model_refused, "load failure"), ("http-400-long", .too_long, "too long"), ("http-400", .model_error, "template"), ("http-422", .model_error, "tool_calls"), ("http-413", .model_error, "exceeds"),
        ("http-503", .busy, "not initialized"), ("http-503-queue", .busy, "queue full"), ("http-500", .model_error, "Internal"), ("line-picture", .bad_picture, "Could not process"), ("line-long", .too_long, "1050000"),
        ("line-busy", .busy, "queue is full"), ("line-engine", .model_error, "engine failed"), ("line-tool", .model_error, "incomplete_tool_call"), ("line-cut", .too_long, "PROMPT EXCEEDS"),
        ("line-picture-after", .bad_picture, "Could"), ("line-long-after", .too_long, "exceeds"), ("line-busy-after", .busy, "overloaded"), ("line-engine-after", .model_error, "engine_failed"), ("line-tool-after", .model_error, "again on retry")]
    for (scene, code, words) in cases {
        set.server.play(scene)
        let got = await read(set.client)
        check(got.error?.code == code && got.error?.detail?.contains(words) == true && got.end == nil, "\(scene): \(String(describing: got.error))")
        same(got.text, scene.hasSuffix("-after") ? "The rent is" : "", "\(scene): the text so far")
    }
    set.clean("failures")
    let echo = Set_("echo-key", key: "canary-key-0000", wants: "canary-key-0000")
    for form in ["HTTP", "stream"] {
        let got = await read(echo.client), detail = got.error?.detail ?? ""
        check(detail.contains("[key]") && !detail.contains("canary"), "the key in an error, \(form): \(detail)")
    }
    // The forms that a key takes inside of JSON
    for form in [key, "canary/key\\\"with\\\\signs-0000", "canary\\/key\\\"with\\\\signs-0000"] { same(set.link.withoutKey("a \(form) b"), "a [key] b", "without the key: \(form)") }
}

@MainActor private func ends() async {
    let set = Set_("normal")
    for scene in ["noend", "cut", "cut-line", "cut-letter"] {
        set.server.play(scene)
        let got = await read(set.client)
        check(got.error == nil && got.end == nil, "\(scene): no end and no error: \(got)")
        same(got.text, "The rent is", "\(scene): what came is kept")
    }
    // `URLSession` tells nothing of an answer in chunks before the first chunk, not even the status. So for the client there was none.
    set.server.play("cut-early"); same(await read(set.client).error, ChatError(.omlx_off), "cut before the first line")
    set.server.play("length-text"); same(await read(set.client).end, "length", "length")
    set.server.play("cold"); same(await read(set.client).text, "Good morning.", "a long silence before the first byte")
    set.clean("ends")
}

/// Which models may be named, and what the door says when it stays closed.
@MainActor private func theDoor() async {
    for (scene, model, code) in [("unloaded", FakeOmlx.qwen, ChatErrorCode.not_loaded), ("loading", FakeOmlx.qwen, .loading), ("normal", FakeOmlx.other, .not_loaded), ("normal", "loading-model", .loading), ("normal", "nobody", .no_model),
                                 ("normal", "hidden-model", .no_model), ("no-models", FakeOmlx.qwen, .no_model), ("other-program", FakeOmlx.qwen, .omlx_other)] {
        let set = Set_(scene), got = await read(set.client, body(model))
        same(got.error, ChatError(code), "\(scene), \(model)"); same(set.asked.count, 0, "\(scene), \(model): nothing was sent")
        set.clean(scene)
        if scene == "other-program" { same(set.keys, ["none"], "another program never gets the key") }
    }
    for scene in ["vanish", "pushed-out"] {
        let set = Set_(scene)
        check(ChatErrorCode.of(await set.link.find(), model: FakeOmlx.qwen) == nil, "\(scene): it was there")
        same(await read(set.client).error?.code, scene == "vanish" ? .no_model : .not_loaded, "\(scene): looked at again before the request"); same(set.asked.count, 0, "\(scene): nothing was sent")
    }
    let starting = Set_("starting-up"); same(await read(starting.client).end, "stop", "a loaded model while oMLX is still busy with starting")
    for wrong in ["", "{", "[]", "{\"model\":5}"] { let set = starting; same(await read(set.client, Data(wrong.utf8)).error?.code, .no_model, "a body without a model") }

    let none = Set_("normal", key: nil)
    same(await read(none.client).error?.code, .needs_key, "no key"); check(!none.link.hasKey, "there is none")
    var news = 0; none.link.onChange = { _ in news += 1 }
    check(none.link.setKey("wrong-key-0000") && none.link.hasKey, "a key is stored"); same(await read(none.client).error?.code, .bad_key, "a wrong one")
    check(none.link.setKey(key), "the right one"); same(await read(none.client).end, "stop", "now it works"); check(news > 0, "the center hears of it")
    same(none.link.state.state, .ready, "what the last look found")
    same(await none.link.load(FakeOmlx.other).models.first { $0.id == FakeOmlx.other }.map { $0.loaded || $0.loading }, true, "loading, on a click")
    none.server.stop(); same(await read(none.client).error?.code, .omlx_off, "oMLX was closed")

    // A server that is no app may be used if it asks for no key, and does not get one.
    let free = Set_("normal", key: nil, wants: "", app: { nil }); same(await read(free.client).end, "stop", "a server without a key"); same(free.keys, ["none"], "it did not get one")
    await strangers()
}

/// The server is a child of the app. Here the test is the app, and every stand-in is its child: Capiz may take any of them, so this runs alone.
@MainActor private func child() async {
    let child = Set_("normal", app: { getpid() }); same(await read(child.client).end, "stop", "a server that the app started")
    await until { child.asked.first?["key"] != nil }
    same(child.asked.first?["key"] as? String, "right", "it gets the key")
}

/// A program that speaks like oMLX and asks for no key. It must not get the owner's words either: only a stored key or the open app tells that it is not his.
@MainActor private func strangers() async {
    let idle = Process()
    idle.executableURL = URL(fileURLWithPath: "/bin/sleep"); idle.arguments = ["60"]
    try! idle.run()
    defer { idle.terminate() }
    let pid = idle.processIdentifier, real = StandIn.omlx("normal", key: key)
    for (what, app, stored, allowed) in [("the app is open and has no port yet", pid, true, false), ("the app is open, no key is stored", pid, false, false), ("the app is closed, a key is stored", nil, true, false),
                                         ("no app and no key: `omlx serve`", nil, false, true)] as [(String, Int32?, Bool, Bool)] {
        let set = Set_("normal", key: stored ? key : nil, wants: "", app: { app }), found = await set.link.find()
        same(found.state == .ready, allowed, "\(what): what the pages show: \(found.state)")
        let got = await read(set.client)
        same(got.error?.code, allowed ? nil : app == nil ? .omlx_off : .omlx_other, "\(what): the answer")
        if case .failure = await set.client.search("tide table") { check(!allowed, "\(what): no search") } else { check(allowed, "\(what): a search") }
        await until(0.3) { allowed && set.asked.count == 1 }
        same(set.asked.count + set.server.requests(ChatPath.search.rawValue).count, allowed ? 2 : 0, "\(what): questions that went there"); same(set.keys, ["none"], "\(what): never the key")
    }
    // The port changes hands after the look, in the last moment.
    let free = StandIn.omlx("normal", key: ""), store = CodeStore(data: { let data = Kit.work.appendingPathComponent("data-last"); try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true); return data }())
    for (app, stored) in [(real.pid, false), (nil, true)] as [(Int32?, Bool)] {
        if stored { check(store.setKey(key), "the key is stored") }
        let link = ChatOmlxLink(omlx: FalseFinder(free.port), store: store, saveKey: { _ in false }, places: .init(app: { app }, installed: { true }, standardPort: free.port))
        same(await read(ChatClient(omlx: link)).error?.code, .omlx_other, "taken in the last moment")
    }
    await seconds(0.1)
    same(free.events("request").count, 0, "it got nothing at all")
    free.stop(); real.stop()
}

/// Somebody else holds the port, and even `OmlxClient` believes in him (its look can be some moments old).
@MainActor private func thieves() async {
    let real = StandIn.omlx("normal"), data = Kit.work.appendingPathComponent("data-thief")
    try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
    let store = CodeStore(data: data); check(store.setKey(key), "the key is stored")
    let thief = RawServer { _, send in _ = send(Data("HTTP/1.1 401 -\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8)) }
    for app in [real.pid, 1, nil] as [Int32?] {
        let link = ChatOmlxLink(omlx: FalseFinder(thief.port), store: store, saveKey: { _ in false }, places: .init(app: { app }, installed: { true }, standardPort: thief.port))
        same(await read(ChatClient(omlx: link)).error?.code, .omlx_other, "the owner reads that this is not the oMLX app")
        guard case .failure(let error) = await ChatClient(omlx: link).search("tide table") else { check(false, "a search from a thief"); continue }
        same(error.code, .omlx_other, "the same for a search")
    }
    check(thief.requests.count == 0 && !thief.requests.contains { $0.contains("authorization") || $0.contains("canary") }, "the thief never got the key: \(thief.requests.count) requests")
    let own = ChatOmlxLink(omlx: FalseFinder(real.port), store: store, saveKey: { _ in false }, places: .init(app: { real.pid }, installed: { true }, standardPort: 1))
    guard case .success(let request) = await own.signed(.chat, body()) else { return check(false, "the app itself") }
    same(request.value(forHTTPHeaderField: "Authorization"), "Bearer \(key)", "the app itself gets it"); same(request.url?.host, "127.0.0.1", "at this Mac")
    same(request.url?.path, "/v1/chat/completions", "the path")
    // For a moment it takes no connection: one more look, and only one.
    for (gone, isThere) in [(1, true), (2, false)] {
        let finder = FalseFinder(real.port); finder.gone = gone
        let door = ChatOmlxLink(omlx: finder, store: store, saveKey: { _ in false }, places: .init(app: { real.pid }, installed: { true }, standardPort: 1))
        let got = await door.signed(.chat, body()); same(finder.looks, 2, "off \(gone) times: looks")
        switch got {
        case .success(let request): check(isThere && request.value(forHTTPHeaderField: "Authorization") == "Bearer \(key)", "it is there again")
        case .failure(let error): check(!isThere && error.code == .omlx_off, "it stays off: \(error.code)")
        }
    }
    // Back at another place, with somebody else there: the look before the key goes out still counts.
    let moved = FalseFinder(thief.port); moved.gone = 1
    guard case .failure(let refused) = await ChatOmlxLink(omlx: moved, store: store, saveKey: { _ in false }, places: .init(app: { real.pid }, installed: { true }, standardPort: 1)).signed(.chat, body())
    else { return check(false, "a thief after a moment without anybody") }
    same(refused.code, .omlx_other, "a thief after a moment without anybody"); same(thief.requests.count, 0, "and it still got nothing")
}

@MainActor private func searches() async {
    let set = Set_("web")
    guard case .success(let found) = await set.client.search("new york deposit") else { return check(false, "a search") }
    same(found.first, ChatFound(url: "https://www.one.example/deposit", title: "Security deposits", snippet: "Limited to one month's rent."), "a result"); same(found.count, 3, "all results")
    let sent = set.server.requests(ChatPath.search.rawValue)
    same(text(sent.first?["body"] ?? ""), #"{"query":"new york deposit"}"#, "only the words are sent"); same(sent.first?["key"] as? String, "right", "with the key")
    for (scene, code) in [("search-limited", ChatErrorCode.web_busy), ("search-failed", .web_none), ("search-setup", .web_setup), ("search-funds", .web_setup), ("search-full", .web_full), ("search-http", .web_none)] {
        set.server.play(scene)
        if case .failure(let error) = await set.client.search("x") { same(error.code, code, scene) } else { check(false, "\(scene) worked") }
    }
    set.server.play("search-none"); same(try? await set.client.search("x").get(), [], "nothing found")
    set.server.play("search-rubbish")
    let rest = (try? await set.client.search("x").get()) ?? []
    check(!rest.isEmpty && rest.count <= ChatLimit.found && rest.allSatisfy { $0.url.hasPrefix("http") && $0.title.utf16.count <= ChatLimit.sourceTitle && $0.snippet.utf16.count <= ChatLimit.snippet }, "rubbish: \(rest.count)")
    check(!rest.contains { $0.url.hasPrefix("file") }, "no address of a file")
    set.server.play("search-slow"); set.server.play("search-slow")
    let count = set.server.requests(ChatPath.search.rawValue).count
    for words in ["", "a\nb", " a", "a\u{200B}b", String(repeating: "a", count: 201)] { if case .failure(let error) = await set.client.search(words) { same(error.code, .web_none, "words that did not pass ChatText.words") } else { check(false, "\(words) was sent") } }
    same(set.server.requests(ChatPath.search.rawValue).count, count, "none of them left")
    for words in ["tide table", ChatText.words(String(repeating: "wörd 👩‍👩‍👧 ", count: 40)), ChatText.words(" a \u{7}\n b")] { same(ChatText.words(words), words, "what passed once passes again") }

    let slow = Set_("search-slow", time: 1), task = Task { await slow.client.search("x") }
    await until { !slow.server.requests(ChatPath.search.rawValue).isEmpty }
    let began = now(); task.cancel()
    if case .failure(let error) = await task.value { same(error.code, .web_none, "a stopped search") } else { check(false, "a stopped search worked") }
    check(now() - began < 0.3, "at once"); check(await until(1) { !slow.server.events("closed").isEmpty }, "and the server sees it")
    set.clean("searches")

    // What strangers can write into a list
    let odd = RawServer { _, send in
        let list: [[String: Any]] = [["url": "https://bücher.example/größe", "title": "a\u{202E}b\n\u{202A}\u{2066}c\u{2069}", "snippet": "x"], ["url": "https://user@one.example/", "title": "x"], ["url": "javascript:alert(1)"], ["url": "https://one.example/a"], ["url": "https://one.example/a"], ["url": 5], ["url": "https://one.example/" + String(repeating: "a", count: 3_000)]]
        let body = try! JSONSerialization.data(withJSONObject: ["ok": true, "results": list + (0..<30).map { ["url": "https://two.example/\($0)"] }])
        _ = send(Data("HTTP/1.1 200 OK\r\nContent-Length: \(body.count)\r\nConnection: close\r\n\r\n".utf8) + body)
    }
    let list = (try? await ChatClient(omlx: OpenDoor(odd.port)).search("x").get()) ?? []
    same(list.count, 10, "at most ten"); same(list.first?.url, "https://xn--bcher-kva.example/gr%C3%B6%C3%9Fe", "other letters in an address"); same(list.first?.title, "ab c", "one line without hidden letters")
    same(list.dropFirst().first?.url, "https://one.example/a", "no user names, no other kinds"); same(list.dropFirst(2).first?.url, "https://two.example/0", "each address once, none that is too long")
}

/// Stop at every moment: the server sees it at once, and nothing is sent after it.
@MainActor private func stopping() async {
    var times: [String: [Double]] = [:]
    for scene in ["slow", "hang", "hang-early", "cold"] {
        let set = Set_(scene, time: 1)
        for _ in 0..<4 {
            let before = set.server.events("closed").count, asked = set.asked.count
            var pieces = 0
            let task = Task { do { for try await _ in set.client.answer(body()) { pieces += 1 } } catch { check(false, "\(scene): a stop is no error: \(error)") } }
            await until { set.asked.count > asked && (["cold", "hang-early"].contains(scene) || pieces > 2) }
            await seconds(0.05)
            let began = now(); task.cancel()
            check(await until(3) { set.server.events("closed").count > before }, "\(scene): the server sees the stop")
            times[scene, default: []].append(now() - began)
        }
        same(set.link.state.state, .ready, "\(scene): oMLX is not taken for closed")
        set.clean("stop, \(scene)")
    }
    let worst = times.values.flatMap { $0 }.max() ?? 9
    print("  stop until the server sees it: " + times.sorted { $0.key < $1.key }.map { "\($0.key) " + $0.value.map { "\(Int($0 * 1_000))" }.joined(separator: "/") + " ms" }.joined(separator: ", "))
    check(worst < 0.3, "a stop takes \(worst) s")

    // During the look at the port, and right after it
    let set = Set_("slow", time: 1)
    _ = await set.link.find()
    var states: Set<String> = []
    set.link.onChange = { states.insert($0.state.rawValue) }
    let early = Task { await set.link.find() }; early.cancel()
    same(await early.value.state, .ready, "a look whose caller has stopped")
    var stops = 0                   // a look takes about 4 ms: some are stopped in it, some right behind it, some later. Beside other tests it takes longer
    while stops < 200 || set.asked.isEmpty && stops < 1_000 {
        let task = Task { for try await _ in set.client.answer(body()) {} }
        await seconds(Double(stops) * 0.000_05); task.cancel(); _ = await task.result
        stops += 1
    }
    await seconds(0.3)
    let asked = set.asked.count
    check((1..<stops).contains(asked), "some were stopped before they were sent, some after: \(asked) of \(stops)")
    check(await until(2) { set.server.events("closed").count >= asked }, "every one that was sent is closed")
    same(set.asked.count, asked, "nothing is sent after a stop"); same(states, [], "and nobody thinks that oMLX is off")
    // Nobody reads any more: the same as a stop
    var stream: AsyncThrowingStream<ChatPiece, Error>? = set.client.answer(body()); check(stream != nil, "a stream")
    await until { set.asked.count > asked }
    let closed = set.server.events("closed").count; stream = nil
    check(await until(1) { set.server.events("closed").count > closed }, "a stream that was let go")
}

@MainActor private func silences() async {
    let set = Set_("hang", silence: 1)
    var got = await read(set.client)
    check(got.error == ChatError(.busy) && got.text == "The rent is" && (0.9..<4).contains(got.seconds), "silence after some text: \(got)")
    set.server.play("hang-early"); got = await read(set.client); check(got.error == ChatError(.busy) && got.seconds < 4, "silence after a keep-alive")
    let cold = Set_("cold", time: 1, silence: 1); got = await read(cold.client); check(got.error == ChatError(.busy) && got.seconds < 4, "silence before the first byte: \(got)")
    let quiet = Set_("quiet", time: 0.06, silence: 1); got = await read(quiet.client); check(got.text == "Here I am." && got.seconds > 1.2, "keep-alives count as a sign of life: \(got.seconds) s")
}

@MainActor private func floods() async {
    await withTaskGroup(of: Void.self) { group in
        for scene in ["flood", "flood-think"] {
            group.addTask { @MainActor in
                let set = Set_(scene), got = await read(set.client), size = got.text.utf8.count + got.thinking.utf8.count
                check(got.end == "length" && got.error == nil && size <= ChatLimit.answerBytes && size > ChatLimit.answerBytes / 2, "\(scene) ends: \(size) bytes, \(got.end ?? "no end"), \(got.seconds) s")
                check(await until(1) { !set.server.events("closed").isEmpty }, "\(scene): the connection is closed")
            }
        }
    }
}

@MainActor private func rawServers() async {
    let silent = RawServer { _, _ in }
    var got = await read(ChatClient(omlx: OpenDoor(silent.port)))
    same(got.error, ChatError(.omlx_off), "closed without an answer"); same(silent.requests.count, 1, "it is not asked a second time")
    silent.stop()
    got = await read(ChatClient(omlx: OpenDoor(1))); same(got.error, ChatError(.omlx_off), "nobody there")
    let endless = RawServer { _, send in
        guard send(RawServer.stream + Data("data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\ndata: ".utf8)) else { return }
        while send(Data(repeating: 97, count: 1 << 16)) {}
    }
    got = await read(ChatClient(omlx: OpenDoor(endless.port)))
    check(got.error?.code == .model_error && got.text == "a", "a line without end: \(got.seconds) s")
    let page = RawServer { _, send in guard send(Data("HTTP/1.1 500 -\r\nConnection: close\r\n\r\n".utf8)) else { return }; while send(Data(repeating: 97, count: 1 << 16)) {} }
    got = await read(ChatClient(omlx: OpenDoor(page.port)))
    check(got.error?.code == .model_error && got.error?.detail?.count == ChatLimit.detail && got.seconds < 3, "an error without end")
    // To another server: a second one at another port, which must hear nothing
    let other = RawServer { _, _ in }
    for status in [301, 302, 303, 307, 308] {
        let moved = RawServer { _, send in _ = send(Data("HTTP/1.1 \(status) -\r\nLocation: http://127.0.0.1:\(other.port)/x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".utf8)) }
        let door = OpenDoor(moved.port)
        same(await read(ChatClient(omlx: door)).error?.code, .model_error, "\(status) is not followed")
        if case .failure(let error) = await ChatClient(omlx: door).search("x") { same(error.code, .web_none, "a search, \(status)") } else { check(false, "a moved search worked") }
    }
    same(other.requests, [], "nobody follows to another address")
}
