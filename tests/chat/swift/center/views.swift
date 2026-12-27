import Foundation

/// Batches, lost ones, and two views on one chat.
@MainActor func views() async {
    let w = World(), store = w.store as! FakeStore
    await w.hello()
    let chat = await w.chat(web: true), secret = "zebra crossing"
    await w.say(chat, "First")
    let small = await w.window(chat)
    same(small.chats, [chat], "the window knows one chat")

    // One answer with everything in it, seen by both. The window is slow, then it loses a batch.
    small.outlet.slow = true
    w.asker.turns = [FakeAsker.call(search("rules")), FakeAsker.call(openPage(1)), .hold]
    let ids = await w.send(chat, "From the window", from: small)
    await until { w.asker.isOpen }
    for at in 0..<400 { w.asker.say(.thinking("t\(at) "), .text("w\(at) ")) }
    w.asker.say(.text("last"))
    await until { w.center.runs[chat]?.message.text.hasSuffix("last") == true }
    for _ in 0..<6 { w.pass(0.05); small.outlet.take() }
    same(w.center.runs[chat]?.message.text.hasPrefix("w0 w1 "), true, "text")
    w.equal(chat, "the main page"); small.outlet.take(); w.pass(0.06); small.outlet.take(); w.equal(chat, "the slow window", small)
    check(small.outlet.batches.count < 20, "a slow page gets few batches: \(small.outlet.batches.count)")
    same([w.main.gaps, small.gaps], [0, 0], "no gap")
    small.outlet.slow = false
    small.outlet.fails = 1
    w.asker.say(.text(" lost")); await until { w.center.runs[chat]?.message.text.hasSuffix("lost") == true }
    w.pass(0.06); w.pass(0.06); small.eat()
    same(small.gaps, 1, "the next batch comes, even an empty one, and shows the gap")
    await w.hello(small); await w.open(chat, small); w.equal(chat, "after a new hello", small)
    w.asker.say(.end("stop")); w.asker.end(); await w.idle(chat)
    w.equal(chat, "main at the end"); w.equal(chat, "window at the end", small)
    same(w.answer(ids.answer, chat).end, .done, "done")

    // Batches keep their distance
    w.main.forget()
    let quiet = World(); await quiet.hello(); let fast = await quiet.chat()
    quiet.asker.turns = [.hold]
    _ = await quiet.send(fast, "Fast"); await until { quiet.asker.isOpen }
    quiet.pass(1); let before = quiet.main.outlet.batches.count
    for at in 0..<100 { quiet.asker.say(.text("\(at) ")); await until { quiet.center.runs[fast]!.message.text.hasSuffix("\(at) ") }; quiet.pass(0.005) }
    check((9...12).contains(quiet.main.outlet.batches.count - before), "100 pieces in half a second: \(quiet.main.outlet.batches.count - before) batches"); quiet.equal(fast, "fast")
    _ = quiet.center.stop(fast)

    // What one view does, the other one sees
    _ = await w.ask("set", ["draft": "half a "], from: small); w.pass(0.06)
    same(w.main.outlet.events("draft").last?["text"] as? String, "half a ", "the draft goes to the other view")
    check(small.outlet.events("draft").allSatisfy { $0["text"] as? String == "" }, "not back to the one that types")
    let again = await w.ask("again", ["message": ids.answer, "how": "same"], from: small)
    check(again["answer"] is String, "another version from the window"); await w.idle(chat)
    w.equal(chat, "both after another version"); w.equal(chat, "both after another version", small)
    let file = await w.file("lease.pdf", in: chat); w.equal(chat, "a file", small)
    _ = await w.ask("file.remove", ["file": file], from: small); w.equal(chat, "a removed file")

    // Threat 10: the window hears nothing of another chat, whatever happens there
    small.forget()
    let other = await w.chat()
    _ = await w.ask("set", ["chat": other, "title": secret, "draft": secret])
    w.asker.turns = [.say([.thinking(secret), .text(secret), .end("stop")])]
    await w.say(other, secret)
    _ = await w.file("lease.pdf", in: other)
    _ = await w.ask("voice.listen", ["chat": other]); w.voice.onHeard?(other, secret, true); w.voice.onLevel?(other, 0.5); w.voice.stop()
    _ = await w.ask("delete", ["chat": other]); w.pass(1)
    check(!text(small.outlet.batches).contains(other) && !text(small.outlet.batches).contains(secret), "the window heard: \(small.outlet.events().map { $0["t"] ?? "" })")
    for (command, body) in [("open", ["chat": other]), ("stop", ["chat": other]), ("open", ["chat": NSNull()]), ("delete", [:]), ("new", [:]), ("find", ["text": "x"]), ("key.set", ["key": "x"]), ("look", [:]), ("prefs.set", ["textSize": 17])] as [(String, [String: Any])] {
        let got = await w.ask(command, body, from: small)["failed"] as? String
        same(got, "bad_request", "from a window: \(command) \(body)")
    }

    // The microphone and the voice belong to a chat that is on the screen
    await w.open(chat)
    _ = await w.ask("voice.listen", from: small); same(w.voice.state.listening, chat, "listens from the window")
    same(await w.ask("voice.listen", ["chat": chat])["failed"] as? String, "not_now", "not twice")
    w.voice.onHeard?(chat, "hello", false); w.voice.onHeard?(chat, "hello there", true); w.pass(0.06)
    same(small.outlet.events("heard").map { $0["text"] as? String }, ["hello there"], "the words")
    w.center.pageGone(small.outlet); same(w.voice.state.listening, nil, "its page is gone, so is the microphone")
    same(await w.ask("voice.listen", ["chat": store.chats.first { $0.id != chat }?.id ?? "c-9"])["failed"] != nil, true, "not for a chat that is not open")
    _ = await w.ask("voice.listen", ["chat": chat]); _ = await w.ask("open", ["chat": NSNull()])
    same(w.voice.state.listening, nil, "off when the section is left")

    // A page that is not there gets nothing until it says hello
    await w.open(chat)
    w.main.outlet.gone = true
    _ = await w.ask("set", ["chat": chat, "title": "x"]); w.pass(0.06)
    w.main.outlet.gone = false; w.main.forget()
    w.center.tell(chat); w.pass(5)
    same(w.main.outlet.batches.count, 0, "silence")
    await w.hello(); await w.open(chat); w.equal(chat, "back after hello")
    w.main.outlet.fails = 99
    w.center.tell(chat); w.pass(60)
    check(w.main.outlet.fails > 90, "a page that takes nothing is not asked for ever: \(99 - w.main.outlet.fails)")

    // Empty chats of windows are none for the main page
    let hidden = World(); await hidden.hello()
    let empty = try! hidden.center.newChat(window: true).id, page = await hidden.window(empty); hidden.pass(1)
    check(!text(hidden.main.outlet.batches).contains(empty), "the main page does not hear of it")
    await hidden.hello(); check(!hidden.main.chats.contains(empty), "not in the hello either")
    await hidden.say(empty, "Now it is one", from: page); hidden.main.eat()
    check(hidden.main.chats.contains(empty), "after the first question it is in the list")
    hidden.center.remove(page.outlet); check(hidden.store.chat(empty) != nil, "and stays when the window closes")
}

/// Events that are merged must give the same as events that are not: random ones, taken in random portions.
func boxes() {
    var seed: UInt64 = 7
    func random(_ below: Int) -> Int { seed = seed &* 6_364_136_223_846_793_005 &+ 1_442_695_040_888_963_407; return Int(seed >> 33) % below }
    func play(_ events: [ChatEvent], _ state: inout [String: String]) {
        for event in events {
            switch event {
            case .message(_, .answer(let a)): state[a.id] = a.text; state[a.id + "think"] = a.thinking
            case .text(_, let id, let add): state[id, default: "?"] += add
            case .think(_, let id, let add): state[id + "think", default: "?"] += add
            case .live(let live): state["live " + live.chat] = live.phase.rawValue
            case .draft(let chat, let text): state["draft " + chat] = text
            case .sources(_, let all): all.forEach { state["w\($0.n)"] = $0.title }
            case .refused(_, let files): state["refused", default: ""] += files.map(\.name).joined()
            case .heard(_, let text, let final): if final { state["heard", default: ""] += text; state["soon"] = "" } else { state["soon"] = text }
            default: break
            }
        }
    }
    for _ in 0..<200 {
        var box = ChatOutbox(), whole: [String: String] = [:], merged: [String: String] = [:], texts: [String: ChatMessage] = [:]
        for step in 0..<120 {
            let id = "m-\(random(3))", event: ChatEvent
            switch random(9) {
            case 0, 1:
                var message = texts[id] ?? ChatMessage(id: id, parent: nil, role: .model, at: 1); message.thinkMs = step; texts[id] = message
                event = .message(chat: "a", message.shown(ChatVersions(at: 1, of: 1, ids: [id])))
            case 2, 3, 4: guard texts[id] != nil else { continue }; texts[id]!.text += "\(step) "; event = .text(chat: "a", message: id, add: "\(step) ")
            case 5: guard texts[id] != nil else { continue }; texts[id]!.thinking = (texts[id]!.thinking ?? "") + "t\(step) "; event = .think(chat: "a", message: id, add: "t\(step) ")
            case 6: event = .live(ChatLive(chat: "a", phase: ChatPhase.allCases[random(5)], since: 1))
            case 7: event = .sources(chat: "a", [ChatSource(n: 1 + random(4), url: "https://one.example/", site: "one.example", title: "\(step)", snippet: "", by: .search)])
            default: event = random(2) == 0 ? .refused(chat: "a", files: [ChatRefusal(name: "\(step)", code: .file_type)]) : .heard(chat: "a", text: "\(step)", final: random(2) == 0)
            }
            play([event], &whole); box.add(event)
            if random(15) == 0 { play(box.take(), &merged) }
        }
        play(box.take(), &merged)
        guard whole == merged else { check(false, "merged events differ: \(merged), expected \(whole)"); return }
    }
    good += 1
    // A big answer must not get slow: the text is appended, not copied for each piece.
    var box = ChatOutbox()
    box.add(.message(chat: "a", ChatMessage(id: "m-1", parent: nil, role: .model, at: 1).shown(ChatVersions(at: 1, of: 1, ids: ["m-1"]))))
    let began = Date()
    for _ in 0..<200_000 { box.add(.text(chat: "a", message: "m-1", add: "some words of an answer ")) }
    check(box.count == 1 && Date().timeIntervalSince(began) < 3, "200,000 pieces took \(Date().timeIntervalSince(began)) s")
}
