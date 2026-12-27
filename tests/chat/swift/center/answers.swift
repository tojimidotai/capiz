import Foundation

/// Section 4 of the plan: every arrow, every end, and stop at every point.
@MainActor func ways() async {
    let w = World()
    await w.hello()
    let chat = await w.chat()

    // idle -> starting -> reading -> thinking -> writing -> idle
    w.asker.turns = [.hold]
    let one = await w.send(chat, "What is the deposit?\nTell me.")
    await until { w.asker.isOpen }
    w.equal(chat, "asked, nothing came yet")
    w.asker.say(.model("served-model"), .reading(done: 100, total: 200)); await w.reach(chat, .reading)
    same(w.center.runs[chat]?.live.read, .init(done: 100, total: 200), "how far it has read")
    w.equal(chat, "while it reads")
    w.asker.say(.thinking("Let me ")); await w.reach(chat, .thinking)
    w.pass(3)
    w.asker.say(.thinking("see.")); w.asker.say(.text("One ")); await w.reach(chat, .writing)
    w.equal(chat, "while it writes")
    w.asker.say(.text("month."), .end("stop"), .usage(prompt: 50, answer: 5)); w.asker.end()
    await w.idle(chat)
    w.equal(chat, "at the end")
    await speeds()
    let first = w.answer(one.answer, chat)
    same([first.text, first.thinking ?? "", first.model ?? "", first.end?.rawValue ?? ""], ["One month.", "Let me see.", "served-model", "done"], "the answer")
    check((3_000...3_200).contains(first.thinkMs ?? 0) && (3_000...3_400).contains(first.ms ?? 0), "its times: \(first.thinkMs ?? -1), \(first.ms ?? -1)")
    same(first.memory, ChatMemory(used: 55, max: ChatLimit.context), "how full it is")
    same(w.main.phases(chat), ["starting", "reading", "thinking", "writing", "idle"], "what the page was told")
    same(w.store.chat(chat)?.title, "What is the deposit? Tell me.", "a title from the question")
    same(w.answer(one.question, chat).day?.isEmpty, false, "the date stands in the question")

    // The ends that oMLX can have
    let ends: [(FakeAsker.Turn, ChatEnd, String, String)] = [
        (.say([.text("a"), .end("stop")]), .done, "a", "stop"), (.say([.text("a"), .end("length")]), .length, "a", "length"), (.say([.text("a")]), .cut, "a", "no end line"),
        (.say([.text("a"), .end("content_filter")]), .cut, "a", "an unknown end"), (.say([]), .cut, "", "nothing at all"),
        (.fail([.text("a")], ChatError(.model_error, detail: "canary-key-of-the-test and more")), .error, "a", "an error inside"),
        (.say([.thinking("Yes."), .text("Yes."), .end("stop")]), .done, "Yes.", "the same twice"), (.say([.thinking("Ye"), .thinking("s."), .text("Y"), .text("es."), .end("stop")]), .done, "Yes.", "the same twice in pieces"),
        (.say([.calls([search("x")]), .end("length")]), .length, "", "calls with length"), (.say([.calls([search("x")])]), .cut, "", "calls without an end"),
    ]
    for (turn, end, words, what) in ends {
        w.asker.turns = [turn]
        let ids = await w.say(chat, "Again"), got = w.answer(ids.answer, chat)
        same(got.end, end, what); same(got.text, words, "\(what): the text")
        if what.contains("twice") { same(got.thinking ?? "", "", "\(what): shown once"); same(got.thinkMs, nil, "\(what): no time") }
        if end == .error { same(got.error, .model_error, what); same(got.detail, "[key] and more", "without the key") }
        w.equal(chat, what)
    }
    same(w.asker.words, [], "no call of a broken answer ran")

    // What keeps it from starting: an answer with the reason, no request
    let before = w.asker.bodies.count
    for (state, code) in [(CodeOmlx(state: .off), ChatErrorCode.omlx_off), (CodeOmlx(state: .needsKey, port: 1), .needs_key), (CodeOmlx(state: .badKey, port: 1), .bad_key), (CodeOmlx(state: .missing), .omlx_missing),
                          (CodeOmlx(state: .ready, port: 1, models: []), .no_model), (CodeOmlx(state: .ready, port: 1, models: [FakeOmlx.model(FakeOmlx.qwen, loaded: false)]), .not_loaded)] {
        (w.omlx.state, w.omlx.next) = (state, state)
        let got = w.answer((await w.say(chat, "Hello")).answer, chat)
        same([got.end?.rawValue, got.error?.rawValue], ["error", code.rawValue], "no start")
    }
    same(w.asker.bodies.count, before, "nothing was asked")
    w.omlx.next = FakeOmlx.ready
    same(w.answer((await w.say(chat, "Hello")).answer, chat).end, .done, "oMLX was started in the meantime")

    // Quiet, only while something is awaited
    w.asker.turns = [.hold]
    _ = await w.send(chat, "Slowly"); await until { w.asker.isOpen }
    w.pass(14); same(w.center.runs[chat]?.live.quiet, false, "14 s")
    w.pass(1.1); same(w.center.runs[chat]?.live.quiet, true, "15 s without a piece")
    w.asker.say(.text("x")); await w.reach(chat, .writing)
    same(w.center.runs[chat]?.live.quiet, false, "it goes on"); w.equal(chat, "after the quiet")
    w.pass(16); same(w.center.runs[chat]?.live.quiet, true, "and again")
    w.asker.say(.end("stop")); w.asker.end(); await w.idle(chat)

    // 8 MB are the end
    w.asker.turns = [.hold]
    let flood = await w.send(chat, "Endless"); await until { w.asker.isOpen }
    let piece = String(repeating: "word ", count: 200_000)
    for _ in 0..<12 { w.asker.say(.text(piece)) }
    await w.idle(chat)
    let long = w.answer(flood.answer, chat)
    check(long.end == .length && long.text.utf8.count < ChatLimit.answerBytes + piece.utf8.count + 9, "it ends at the limit: \(long.end?.rawValue ?? "-") \(long.text.utf8.count)")
    await until { w.asker.stopped > 0 }
    check(w.asker.stopped > 0, "and the connection is closed")
}

@MainActor func stops() async {
    let w = World(), chat: String
    await w.hello()
    chat = await w.chat(web: true)
    await w.say(chat, "First")
    w.asker.turns = [FakeAsker.call(search("rules")), .say([.text("ok"), .end("stop")])]
    await w.say(chat, "Search")
    same(w.store.sources(chat).count, 2, "two sources")
    let known = w.store.sources(chat)[0].n
    var release = false
    w.web.before = { await until { release } }
    w.search.before = { await until { release } }

    let points: [(ChatPhase, FakeAsker.Turn, [ChatPiece])] = [(.starting, .hold, []), (.reading, .hold, [.reading(done: 0, total: 9)]), (.thinking, .hold, [.thinking("Hm")]), (.writing, .hold, [.text("Half")]),
                                                              (.opening, FakeAsker.call(openPage(known)), []), (.searching, FakeAsker.call(search("more rules")), [])]
    for (phase, turn, pieces) in points {
        w.asker.turns = [turn]
        let let_go = w.asker.stopped, asked = w.asker.bodies.count, words = w.asker.words.count
        let ids = await w.send(chat, "Stop while \(phase.rawValue)")
        if case .hold = turn { await until { w.asker.isOpen }; pieces.forEach { w.asker.say($0) } }
        await w.reach(chat, phase)
        w.equal(chat, "while \(phase.rawValue)")
        same(await w.ask("stop", ["chat": chat])["stopped"] as? Bool, true, "stopped while \(phase.rawValue)")
        same(w.center.runs.count, 0, "at once")
        w.equal(chat, "stopped while \(phase.rawValue)")
        release = true; await seconds(0.03); release = false
        let got = w.answer(ids.answer, chat)
        same(got.end, .stopped, "the end"); check((got.steps ?? []).allSatisfy { $0.state != .running }, "no step is left running")
        // A search that ran has sent its words.
        let step = got.steps?.last, right: [String?]? = [.opening: ["failed", "page_none"], .searching: ["failed", "web_none"]][phase]
        if let right { same([step?.state.rawValue, step?.error?.rawValue], right, "what the step says after stop while \(phase.rawValue)") }
        if case .hold = turn { await until { w.asker.stopped > let_go }; same(w.asker.stopped, let_go + 1, "the connection is closed while \(phase.rawValue)") }
        same(w.asker.bodies.count, asked + 1, "no other request after stop while \(phase.rawValue)")
        same(w.asker.words.count, words + (phase == .searching ? 1 : 0), "no search after stop")
        same(w.store.sources(chat).count, 2, "nothing of it is stored")
        w.equal(chat, "later")
        same(await w.ask("stop", ["chat": chat])["stopped"] as? Bool, false, "nothing to stop any more")
    }

    // While a file is being read
    w.reader.slow = true
    let file = await w.file("lease.pdf", in: chat), waits = w.asker.bodies.count
    _ = await w.send(chat, "With a file", ["files": [["id": file]]])
    await seconds(0.02)
    same(w.phase(chat), .starting, "waits for the file"); same(w.asker.bodies.count, waits, "asks nothing")
    _ = await w.ask("stop", ["chat": chat])
    w.reader.done(w.store.files(chat)[0]); await seconds(0.02)
    same(w.asker.bodies.count, waits, "and does not ask when the file is there"); w.equal(chat, "stopped while a file is read")

    // Stopped in the first moment, before anything ran
    let quick = await w.send(chat, "Quick")
    _ = w.center.stop(chat)
    same(w.answer(quick.answer, chat).end, .stopped, "stopped at once")

    // Deleted while it writes
    w.asker.turns = [.hold]
    _ = await w.send(chat, "Delete me"); await until { w.asker.isOpen }
    same(await w.ask("delete", ["chat": chat])["removed"] as? Bool, true, "deleted while it runs")
    w.asker.say(.text("late")); await seconds(0.02); w.pass(5)
    check(w.store.chat(chat) == nil && w.center.runs.isEmpty && w.main.outlet.chat == nil, "nothing comes back")
}

@MainActor func many() async {
    let w = World()
    await w.hello()
    let a = await w.chat()
    w.asker.turns = [.hold, .hold, .hold]
    _ = await w.send(a, "One")
    same(await w.ask("send", ["chat": a, "text": "Again"])["failed"] as? String, "not_now", "a second question while it writes")
    let b = await w.chat(); _ = await w.send(b, "Two")
    let c = await w.chat()
    same(await w.ask("send", ["chat": c, "text": "Three"])["failed"] as? String, "too_many", "a third answer")
    same(w.store.path(c, to: nil).count, 0, "and nothing of it is stored")
    _ = await w.ask("stop", ["chat": a])
    w.asker.turns = []
    same(w.answer((await w.say(c, "Three")).answer, c).end, .done, "then it works")
    _ = await w.ask("stop", ["chat": b])
    same(w.store.chat(a)?.unread, true, "unread: nobody had it open"); same(w.store.chat(c)?.unread, false, "seen")
    await w.open(a)
    same(w.store.chat(a)?.unread, false, "read now"); w.equal(a, "opened again")
}

/// Again, edit, go on, versions.
@MainActor func versions() async {
    let w = World()
    await w.hello()
    let chat = await w.chat()
    let one = await w.say(chat, "One"), two = await w.say(chat, "Two")
    let other = await w.ask("again", ["chat": chat, "message": one.answer, "how": "shorter"])["answer"] as? String ?? "?"
    await w.idle(chat); w.equal(chat, "another version")
    same(w.store.versions(other, chat: chat), ChatVersions(at: 2, of: 2, ids: [one.answer, other]), "2 of 2"); same(w.answer(other, chat).how, .shorter, "how")
    same(w.store.path(chat, to: nil).count, 2, "the way ends there")
    await w.open(chat, message: one.answer)
    same(w.store.path(chat, to: nil).map(\.id), [one.question, one.answer, two.question, two.answer], "back to the first one with all that followed")
    w.equal(chat, "back")

    let edit = await w.say(chat, "Two, but better", ["replace": two.question])
    w.equal(chat, "edited"); same(w.store.versions(edit.question, chat: chat).of, 2, "both questions are there")
    same(await w.ask("send", ["chat": chat, "text": "x", "replace": one.answer])["failed"] as? String, "gone", "an answer can't be edited")
    same(await w.ask("again", ["chat": chat, "message": one.question, "how": "same"])["failed"] as? String, "gone", "a question has no other version")

    // Goes on in the same message, in the middle of a word
    w.asker.turns = [.say([.thinking("Hm."), .text("The re"), .end("length")]), .say([.text("nt is high."), .end("stop")])]
    let long = await w.say(chat, "And the rent?")
    same(await w.ask("more", ["chat": chat, "message": long.answer])["answer"] as? String, long.answer, "goes on")
    await w.idle(chat)
    same(w.answer(long.answer, chat).text, "The rent is high.", "without a gap"); same(w.answer(long.answer, chat).end, .done, "done"); w.equal(chat, "gone on")
    same(await w.ask("more", ["chat": chat, "message": long.answer])["failed"] as? String, "not_now", "a whole answer can't go on")

    // Without a text it is no version
    w.asker.turns = [.fail([], ChatError(.busy))]
    let failed = await w.say(chat, "Later?")
    let again = await w.ask("again", ["chat": chat, "message": failed.answer, "how": "same"])["answer"] as? String ?? "?"
    await w.idle(chat)
    same(w.store.versions(again, chat: chat).of, 1, "the empty one is gone"); w.equal(chat, "tried again")
    same(w.store.path(chat, to: nil).last?.id, again, "and the way leads through the new one")

    // While one runs the visible version stays
    w.asker.turns = [.hold]
    _ = await w.ask("again", ["chat": chat, "message": again, "how": "more"]); await until { w.asker.isOpen }
    await w.open(chat, message: one.answer)
    check(w.store.path(chat, to: nil).last?.id != again, "still the running one"); w.equal(chat, "while another version runs")
    _ = await w.ask("stop", ["chat": chat])

    // A full disk
    let store = w.store as! FakeStore
    store.full = .no_space
    let count = store.messages[chat]?.count
    same(await w.ask("send", ["chat": chat, "text": "No room"])["failed"] as? String, "no_space", "a question on a full disk")
    same(store.messages[chat]?.count, count, "nothing half is stored")
    store.full = nil
    // The question still fits, the line of its answer does not: the question goes again, its text is still in the field.
    let way = store.path(chat, to: nil).map(\.id)
    store.room = 1
    same(await w.ask("send", ["chat": chat, "text": "Half room"])["failed"] as? String, "no_space", "room for the question only")
    same(store.path(chat, to: nil).map(\.id), way, "the question is taken back")
    store.room = Int.max
    await w.say(chat, "Half room")
    same(store.path(chat, to: nil).map(\.text).filter { $0 == "Half room" }.count, 1, "sent again it stands there once"); w.equal(chat, "sent again")
    w.asker.turns = [.hold]
    let late = await w.send(chat, "Write"); await until { w.asker.isOpen }
    w.asker.say(.text("Something")); await w.reach(chat, .writing)
    store.full = .no_space
    w.asker.say(.end("stop")); w.asker.end(); await w.idle(chat)
    let kept = w.center.message(late.answer, chat: chat)
    same([kept?.text, kept?.end?.rawValue, kept?.error?.rawValue], ["Something", "error", "no_space"], "the text is still on the screen"); w.equal(chat, "on a full disk")
    store.full = nil
    await w.say(chat, "Now there is room")
    same(w.answer(late.answer, chat).text, "Something", "stored with the next question"); w.equal(chat, "room again")
}

@MainActor func files() async {
    let w = World()
    await w.hello()
    let chat = await w.chat()
    w.reader.slow = true
    let file = await w.file("lease.pdf", in: chat)
    w.equal(chat, "a new file")
    let ids = await w.send(chat, "What is in it?", ["files": [["id": file]]])
    w.equal(chat, "asked while it is read")
    w.reader.done(w.store.files(chat)[0]); await w.idle(chat)
    same(w.answer(ids.question, chat).files, [ChatSentFile(id: file, from: 1, to: 3, of: 3)], "its pages"); same(w.answer(ids.answer, chat).end, .done, "answered"); w.equal(chat, "with a file")
    same(w.answer(ids.answer, chat).given?.map(\.file), [file], "what the model got")

    // Marks become words only for pages that the model really got.
    w.reader.slow = false
    w.asker.turns = [.say([.text("Two [d1 p2], nine [d1 p9], another file [d7 p1]."), .end("stop")])]
    let marked = await w.say(chat, "Page?")
    _ = await w.ask("copy", ["chat": chat, "message": marked.answer])
    same(w.desk.copied.last, "Two (lease, p. 2), nine (source not found), another file (source not found).", "marks of a file")
    w.reader.slow = true

    let broken = await w.file("lease.pdf", in: chat), waiting = await w.send(chat, "And this?", ["files": [["id": broken, "from": 2, "to": 9]]])
    w.reader.done(w.store.files(chat)[1], .file_locked); await w.idle(chat)
    same(w.answer(waiting.answer, chat).error, .file_locked, "it ends with what is wrong with the file"); w.equal(chat, "a file that failed")
    same(await w.ask("send", ["chat": chat, "text": "x", "files": [["id": broken]]])["failed"] as? String, "bad_request", "it can't be sent")
    same(await w.ask("send", ["chat": chat, "text": "x", "files": [["id": "00000000-0000-4000-8000-999999999999"]]])["failed"] as? String, "bad_request", "one that is not there")
    w.reader.slow = false
    let some = await w.file("lease.pdf", in: chat), pages = await w.say(chat, "Page 2 on", ["files": [["id": some, "from": 2, "to": 9]]])
    same(w.answer(pages.question, chat).files, [ChatSentFile(id: some, from: 2, to: 3, of: 3)], "only pages that it has")
    same(await w.ask("file.remove", ["chat": chat, "file": some])["failed"] as? String, "not_now", "a sent one can't be removed")
    let out = await w.ask("file.use", ["chat": chat, "file": some, "use": false])
    check(out["out"] as? Bool == true && out["kept"] as? Bool == false, "taken out"); w.equal(chat, "taken out")
    let extra = await w.file("notes.txt", in: chat)
    same(await w.ask("file.remove", ["chat": chat, "file": extra])["removed"] as? Bool, true, "removed"); same(w.store.files(chat).contains { $0.id == extra }, false, "gone")
    var many: [[String: Any]] = []
    for at in 0..<7 { many.append(["id": await w.file("\(at).png", in: chat)]) }
    same(await w.ask("send", ["chat": chat, "text": "x", "files": many])["failed"] as? String, "file_many", "seven pictures")
    w.desk.files = [URL(fileURLWithPath: "/keys/server.key")]
    same(text(await w.ask("file.pick", ["chat": chat])["refused"] ?? ""), #"[{"code":"file_secret","name":"server.key"}]"#, "a key file is refused")
    check(!text(w.main.outlet.events()).contains("/papers") && !text(w.main.outlet.events()).contains("/keys"), "no path in any event")
}

/// How fast it wrote: from the first word to the last one, or what oMLX measured itself; one average for each chat.
@MainActor private func speeds() async {
    let w = World()
    await w.hello()
    let quick = await w.chat()
    same(w.center.speeds[quick], nil, "nothing was written yet")
    w.asker.turns = [.hold]
    _ = await w.send(quick, "Write a lot")
    await until { w.asker.isOpen }
    w.pass(20); w.asker.say(.text("One ")); await w.reach(quick, .writing)
    w.pass(2); w.asker.say(.text("month.")); await until { w.center.runs[quick]?.message.text == "One month." }
    w.pass(9); w.asker.say(.end("stop"), .usage(prompt: 50, answer: 100)); w.asker.end()
    await w.idle(quick)
    let own = w.center.speeds[quick]
    check(own?.tokens == 100 && (1_990...2_400).contains(own?.ms ?? 0), "without the wait and the end: \(own as Any)")
    w.equal(quick, "with its speed")
    w.asker.turns = [.say([.text("a"), .end("stop"), .usage(prompt: 5, answer: 300, ms: 4_000)])]
    await w.say(quick, "Again")
    same(w.center.speeds[quick]?.tokens, 400, "both answers"); same(w.center.speeds[quick]?.last, 75, "the last one, as oMLX says")
    same(((w.main.outlet.events("live").last?["live"] as? [String: Any])?["speed"] as? [String: Any])?["tokens"] as? Int, 400, "the page is told at the end")
    for (tokens, ms, what) in [(3, 100.0, "a few words"), (900, 0, "no time"), (900, 1, "all at once"), (900, .nan, "no number"), (900, -5, "less than nothing"), (-900, 5_000, "no tokens")] {
        same(AnswerSpeed.adding(tokens, ms: ms, to: own), own, what)
    }
    w.equal(quick, "at the end, with its speed")
}
