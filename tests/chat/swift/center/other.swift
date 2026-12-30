import Foundation

private let ollama = CodeOther(name: "Ollama", kind: .ollama), llama = "llama3.2:3b"
private let known = ["max_tokens", "messages", "model", "stream", "stream_options"]
/// Another engine with this model. What it reads at once it knows only while the model is loaded; before that it is a careful guess.
private func engine(loaded: Bool = false, _ context: Int = 4_096, _ more: [CodeModel] = []) -> CodeOmlx {
    var model = FakeOmlx.model(llama, loaded: loaded, sees: false, context: context)
    model.thinking = ["off"]
    return CodeOmlx(state: .ready, port: 11_434, models: [model] + more, other: ollama)
}

/// Another engine answers instead of oMLX: a plain talk, with files and pictures, but without the web and without levels of thinking.
@MainActor func other() async {
    let w = World()
    w.store.prefs.model = llama
    // The owner has just chosen it. What Chat knows is still oMLX, which has a model of the same name.
    w.omlx.state = CodeOmlx(state: .ready, port: 8_123, models: [FakeOmlx.model(llama)])
    w.omlx.next = engine()
    await w.hello()
    let chat = await w.chat()
    func fields() -> [String] { (w.asker.bodies.last ?? [:]).keys.sorted() }
    func loads() -> Int { took().filter { $0.hasPrefix("omlx.load") }.count }
    _ = took()
    // It loads the model with the first question, and from then on it says how much that one reads.
    w.asker.turn = { _ in w.omlx.next = engine(loaded: true, 32_768); return .say(FakeAsker.hello) }
    let first = await w.say(chat, "Hi")
    same(w.answer(first.answer, chat).end, .done, "a model that is not loaded is simply asked: \(w.answer(first.answer, chat).error?.rawValue ?? "")"); same(loads(), 0, "Capiz loads nothing there")
    same(fields(), known, "the first question is made for the new engine already"); same(w.asker.bodies.last?["max_tokens"] as? Int, 1_024, "with room for the question")
    same(w.answer(first.answer, chat).memory, ChatMemory(used: 23, max: 32_768), "how full it is, with the real size"); same(w.omlx.state.models[0].context, 32_768, "which everybody knows now")
    w.equal(chat, "the first answer")
    let looks = took().filter { $0 == "omlx.find" }.count
    w.asker.turn = nil
    let long = String(repeating: "word ", count: 6_000)
    same(w.answer((await w.say(chat, long)).answer, chat).end, .done, "a long text finds its room"); same(w.asker.bodies.last?["max_tokens"] as? Int, 8_192, "and a longer answer too")
    same(took().filter { $0 == "omlx.find" }.count, looks + 1, "one look before the question, none after it")

    // It let go of the model, and even after a word it does not say how much it reads: the careful guess counts, and nothing goes out that it would cut without a word
    w.omlx.next = engine()
    let asked = w.asker.bodies.count, late = await w.chat()
    same(w.answer((await w.say(late, long)).answer, late).error, .too_long, "more than it surely reads"); same(w.asker.bodies.count, asked, "nothing is asked")
    w.equal(late, "too long")

    // It is gone right after the answer: what is known stays
    w.asker.turn = { _ in w.omlx.next = CodeOmlx(state: .off, port: 11_434, error: .omlx_off, other: ollama); return .say(FakeAsker.hello) }
    let last = await w.say(late, "Hi")
    same([w.answer(last.answer, late).end?.rawValue, "\(w.answer(last.answer, late).memory?.max ?? 0)"], ["done", "4096"], "the answer is there")
    w.asker.turn = nil
    same(w.answer((await w.say(late, "Hi")).answer, late).error, .omlx_off, "it does not answer"); same(w.asker.bodies.count, asked + 1, "nothing is asked")

    await wakes()
    await justChanged()
    await noTools()
    await missing()
    await sources()
    await deleting()
}

/// The owner has just chosen another engine, and nobody has looked at it yet: what is known are the models of the one before.
@MainActor private func justChanged() async {
    let owns = { var state = FakeOmlx.ready; state.own = true; return state }()
    for (what, before, after, isOwn) in [("away from Capiz's own oMLX", owns, engine(loaded: true), false), ("away from the app", FakeOmlx.ready, engine(loaded: true), false),
                                         ("from the app to Capiz's own one", FakeOmlx.ready, owns, true), ("back to the app", engine(loaded: true), FakeOmlx.ready, false)] {
        let w = World(); w.store.prefs.model = ""; (w.omlx.state, w.omlx.next, w.omlx.isOwn) = (before, after, isOwn)
        same(w.store.chat(await w.chat())?.model, "", "\(what): a new chat gets no model of the one before")
        w.omlx.state = after
        same(w.store.chat(await w.chat())?.model, after.models[0].id, "\(what): after the look it gets the one that is loaded")
    }
    // The set-up keeps the models of this engine in a file of its own.
    let w = World(); var told = 0; w.center.onModel = { told += 1 }
    _ = w.center.setPrefs { $0.model = llama }; same(told, 1, "another model for new chats"); _ = w.center.setPrefs { $0.model = llama; $0.textSize = 17 }; same(told, 1, "not for anything else")
}

/// The model rests, as before the first question and after every pause. How much it reads is found out before the question is planned.
@MainActor private func wakes() async {
    let w = World(); w.store.prefs.model = llama; (w.omlx.next, w.omlx.state) = (engine(), engine())
    w.omlx.wakes = { .success(engine(loaded: true, 32_768)) }
    await w.hello()
    let chat = await w.chat(), long = String(repeating: "word ", count: 6_000)
    func messages() -> [String] { (w.asker.bodies.last?["messages"] as? [[String: Any]] ?? []).compactMap { $0["content"] as? String } }
    _ = took()
    let first = await w.say(chat, long)
    same(w.answer(first.answer, chat).end, .done, "a long first question to a model that rests: \(w.answer(first.answer, chat).error?.rawValue ?? "")")
    same(took().filter { $0.hasPrefix("omlx.") }, ["omlx.find", "omlx.wake \(llama)"], "a look, one word, and then the question"); same(w.asker.bodies.last?["max_tokens"] as? Int, 8_192, "with the room that it really has")
    check(messages().contains { $0.contains(long) }, "whole"); w.equal(chat, "a long first question")
    // After a pause: the same as without one.
    _ = await w.say(chat, "And now?"); let without = messages(); same(took().filter { $0.hasPrefix("omlx.wake") }, [], "awake: nothing to find out")
    w.omlx.next = engine(); _ = await w.ask("omlx.find")
    same((w.center.outlook(w.store.chat(chat)!)).firstKept, nil, "while it rests the page does not say that anything is left out")
    _ = await w.say(chat, "And after the pause?")
    same(Array(messages().prefix(without.count)), without, "all of the talk goes out again"); same(w.asker.bodies.last?["max_tokens"] as? Int, 8_192, "and the answer has its room")
    // It is woken, and it really reads little.
    w.omlx.next = engine(); w.omlx.wakes = { .success(engine(loaded: true, 4_096)) }
    let count = w.asker.bodies.count, small = await w.chat()
    same(w.answer((await w.say(small, long)).answer, small).error, .too_long, "too long for what it really reads"); same(w.asker.bodies.count, count, "nothing is asked")
    // It can't be loaded, or it is gone after that.
    for (what, said, code) in [("no memory", .failure(ChatError(.no_memory, detail: "It needs more")), .no_memory), ("gone", .success(CodeOmlx(state: .ready, port: 11_434, models: [FakeOmlx.model("tiny")], other: ollama)), .no_model)] as [(String, Result<CodeOmlx, ChatError>, ChatErrorCode)] {
        w.omlx.next = engine(); w.omlx.wakes = { said }
        same(w.answer((await w.say(small, "Hi")).answer, small).error, code, "woken: \(what)")
    }
    same(w.asker.bodies.count, count, "nothing is asked"); w.equal(small, "not woken")
    // It takes a while: "still waiting", and stopping does not wait for it.
    var go: CheckedContinuation<Void, Never>?
    w.omlx.next = engine(); w.omlx.wakes = { await withCheckedContinuation { go = $0 }; return .success(engine(loaded: true, 32_768)) }
    let slow = await w.ask("send", ["chat": small, "text": "Hi"])["answer"] as? String ?? "?"
    await until { go != nil }
    w.pass(ChatLimit.quiet + 1); same(w.center.runs[small]?.live.quiet, true, "after 15 s: still waiting"); same(w.center.runs[small]?.live.phase, .starting, "it starts")
    _ = await w.ask("stop", ["chat": small]); same(w.answer(slow, small).end, .stopped, "stopped at once")
    go?.resume(); await w.idle(small); same(w.asker.bodies.count, count, "and nothing goes out after that"); w.equal(small, "stopped while it was woken")
}

/// It got no tools. If the model wants one all the same, nothing is run and nobody asks a second time.
@MainActor private func noTools() async {
    let w = World(); w.store.prefs.model = llama; (w.omlx.next, w.omlx.state) = (engine(loaded: true, 32_768), engine(loaded: true, 32_768))
    await w.hello()
    let chat = await w.chat(web: true)
    w.asker.turns = [FakeAsker.call(search("rules"))]
    let empty = await w.say(chat, "Look it up")
    same([w.answer(empty.answer, chat).end?.rawValue, w.answer(empty.answer, chat).error?.rawValue], ["error", "model_error"], "only a call")
    w.asker.turns = [.say([.text("I can't look that up."), .calls([openPage(1)]), .end("tool_calls")])]
    same(w.answer((await w.say(chat, "Try")).answer, chat).end, .done, "words and a call: the words count")
    same(w.asker.bodies.count, 2, "one request for each question"); check(w.asker.words.isEmpty && w.web.asked.isEmpty, "nothing is searched and nothing opened")
    same(w.asker.bodies.map { $0.keys.sorted() }, [known, known], "no tools, though the web is on in this chat")
    // Another level of thinking does not exist there. "Try again" works all the same.
    _ = await w.ask("again", ["chat": chat, "message": empty.answer, "how": "more"]); await w.idle(chat)
    same(w.store.path(chat, to: nil).last?.end, .done, "again"); same(w.asker.bodies.last?.keys.sorted(), known, "without a level")
    w.equal(chat, "tools")
}

/// Never another model than the one that was chosen, and none that nobody chose.
@MainActor private func missing() async {
    let w = World(); w.omlx.next = engine(loaded: true)
    await w.hello()
    let old = await w.chat()                                    // names a model of oMLX
    same(w.answer((await w.say(old, "Hello")).answer, old).error, .no_model, "a chat from the time of oMLX"); same(w.store.chat(old)?.model, FakeOmlx.qwen, "its model stays, the owner chooses")
    _ = w.center.setPrefs { $0.model = "" }
    w.omlx.next = engine(loaded: false, 4_096, [FakeOmlx.model("nomic-embed-text", loaded: false)]); w.omlx.state = w.omlx.next
    let new = await w.chat()
    same(w.answer((await w.say(new, "Hello")).answer, new).error, .no_model, "none is loaded: Capiz does not guess one"); same(w.store.chat(new)?.model, "", "none is chosen")
    check(w.asker.bodies.isEmpty, "nothing was asked")
    w.omlx.next = engine(loaded: true)
    let again = await w.say(new, "Hello"); same(w.answer(again.answer, new).model, llama, "the one that is loaded, as with oMLX")
}

/// A chat that has searched with oMLX goes on with another engine, and back.
@MainActor private func sources() async {
    let w = World(); await w.hello()
    let chat = await w.chat(web: true)
    w.asker.turns = [FakeAsker.call(search("rules"), openPage(1)), .say([.text("One month [w1]."), .end("stop")])]
    let found = await w.say(chat, "Look it up")
    same(w.answer(found.answer, chat).sources, [1, 2], "two sources"); check(w.asker.bodies.last?["tools"] != nil, "with tools")
    let before = w.asker.words.count
    w.omlx.next = engine(loaded: true, 32_768); _ = await w.ask("omlx.find"); _ = await w.ask("set", ["chat": chat, "model": llama])
    let ids = await w.say(chat, "And in short?")
    same(w.answer(ids.answer, chat).end, .done, "it goes on"); same(w.asker.bodies.last?.keys.sorted(), known, "without tools")
    let sent = (w.asker.bodies.last?["messages"] as? [[String: Any]] ?? []).compactMap { $0["content"] as? String }
    check(sent.last?.contains("Sources so far: w1 one.example. Web search is off.") == true, "what it is told: \(sent.last ?? "")"); check(sent.contains("One month [w1]."), "the old answer is there")
    same(w.answer(ids.answer, chat).sources, [1], "the mark in the old answer is still true"); same(w.store.sources(chat).count, 2, "the sources stay"); same(w.asker.words.count, before, "nothing is searched")
    w.equal(chat, "old sources")
    // The owner goes back to oMLX. The last look was at the other one, and it has a model of the same name.
    w.omlx.next = CodeOmlx(state: .ready, port: 8_123, models: [FakeOmlx.model(llama)])
    let back = await w.say(chat, "Search again")
    same(w.answer(back.answer, chat).end, .done, "back to oMLX"); same(w.answer(back.answer, chat).memory?.max, 131_072, "with its own size, not that of the other one"); check(w.asker.bodies.last?["tools"] != nil && w.asker.bodies.last?["reasoning_effort"] != nil, "with everything it knows")
}

/// What is said before a chat is deleted names who could still have something of it.
@MainActor private func deleting() async {
    let w = World(); w.desk.says = false
    for (name, says) in [("Ollama", "for good. Ollama may keep parts of this chat"), ("a\nb\u{202E}c", "for good. a bc may keep parts")] {
        w.omlx.next = engine(); w.omlx.next.other?.name = name
        _ = await w.ask("delete", ["chat": await w.chat()])
        check(w.desk.questions.last?.message.contains(says) == true, "the question: \(w.desk.questions.last?.message ?? "none")")
    }
    w.omlx.next = FakeOmlx.ready; _ = await w.ask("delete", ["chat": await w.chat()])
    check(w.desk.questions.last?.message.contains("oMLX may keep parts of this chat") == true, "and with oMLX as before")
}
