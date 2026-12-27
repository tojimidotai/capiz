import Foundation

/// Nothing is there yet: oMLX is found, the key is given, and the section Code still hears of everything.
@MainActor func setUp(_ capiz: Capiz, _ server: StandIn) async {
    await capiz.hello()
    same(capiz.main.chats, [], "no chat at first")
    same(await capiz.find(), "needs-key", "oMLX without a key")
    same(await capiz.ask("key.set", ["key": key], click: false)["failed"] as? String, "need_click", "a key that nobody typed")
    same(await capiz.ask("key.set", ["key": key])["saved"] as? Bool, true, "the key")
    check(await until(5) { capiz.link.state.state == .ready }, "oMLX takes it: \(capiz.link.state.state)")
    await capiz.quiet()
    let told = capiz.main.outlet.events("omlx").compactMap { ($0["omlx"] as? [String: Any])?["state"] as? String }
    check(told.last == "ready" && !capiz.main.outlet.events("key").isEmpty, "the page hears of both: \(told)")
    check(capiz.codeHears > 0, "and Code too"); check(capiz.code.hasKey, "the key is in the place of Code")
    same(await capiz.ask("prefs.set", ["model": FakeOmlx.qwen])["model"] as? String, FakeOmlx.qwen, "the model")
}

/// An answer with thinking, a long one that is stopped, another version, an earlier question that is changed, and the way back.
@MainActor func talk(_ capiz: Capiz, _ server: StandIn) async {
    let chat = await capiz.chat()
    server.play("normal")
    let first = await capiz.say(chat, "What is two and two? The rent is €2,450.")
    same([first.text, first.thinking ?? "", first.end?.rawValue ?? ""], ["4", "Two plus two is four.", "done"], "an answer with thinking")
    check(first.thinkMs != nil && first.memory?.used == 5_252, "how long it thought, and what it takes: \(String(describing: first.memory))")
    same(capiz.store.chat(chat)?.title, "What is two and two? The rent is €2,450.", "the title")
    var body = server.asked.last
    same(body?["tool_choice"] as? String, "none", "oMLX may add no tools of its own"); same(body?["tools"] == nil, true, "and gets none")
    check(words(body, role: "user").contains("The rent is €2,450."), "the question in the request")

    server.play([Turn.long])
    let closed = server.events("closed").count, stopped = await capiz.send(chat, "Tell me more")
    await capiz.writes(chat)
    await until(2) { capiz.main.eat(); return capiz.main.phases(chat).contains("writing") }       // the page hears it a moment after the center
    same(await capiz.ask("send", ["chat": chat, "text": "And?"])["failed"] as? String, "not_now", "a second question while it writes")
    same(await capiz.ask("stop", ["chat": chat], click: false)["stopped"] as? Bool, true, "stop needs no click")
    same(capiz.phase(chat), .idle, "at once")
    check(await until(2) { server.events("closed").count > closed }, "oMLX sees it")
    await capiz.equal(chat, "stopped")
    check(Set(capiz.main.phases(chat)).isSuperset(of: ["starting", "writing", "idle"]), "the page saw it grow: \(capiz.main.phases(chat))")
    let half = capiz.answer(stopped.answer, chat)
    check(half.end == .stopped && half.text.hasPrefix("word word"), "what was written stays: \(half.text.prefix(20))")
    goesOn(body, server.asked.last, "the second question")

    // Again, shorter
    server.play([Turn.say("Shorter.")])
    let again = await capiz.ask("again", ["chat": chat, "message": stopped.answer, "how": "shorter"])["answer"] as? String ?? "?"
    await capiz.ends(chat, "again, shorter")
    same(capiz.answer(again, chat).text, "Shorter.", "another version"); same(capiz.store.versions(again, chat: chat), ChatVersions(at: 2, of: 2, ids: [stopped.answer, again]), "2 of 2")
    check(words(server.asked.last) != words(server.asked.dropLast().last), "oMLX is asked for a shorter one")

    // The first question, changed, and back to the old one
    server.play("two-answers")
    let edit = await capiz.send(chat, "What is three and three?", ["replace": first.parent ?? "?"])
    await capiz.ends(chat, "changed")
    same(capiz.store.path(chat, to: nil).map(\.text), ["What is three and three?", "First answer."], "a new way")
    same(capiz.store.versions(edit.question, chat: chat).of, 2, "both questions are there")
    check(!words(server.asked.last).contains("two and two"), "the old question is not in the request")
    await capiz.open(chat, message: first.id)
    same(capiz.store.path(chat, to: nil).map(\.text).last, "Shorter.", "back, with all that followed"); await capiz.equal(chat, "back")

    // An answer that was cut off goes on in the same message
    server.play("length-text")
    let long = await capiz.say(chat, "And the rent?")
    same(long.end, .length, "the limit of one answer")
    same(await capiz.ask("more", ["chat": chat, "message": long.id])["answer"] as? String, long.id, "goes on")
    await capiz.ends(chat, "gone on")
    same(capiz.answer(long.id, chat).text, "The rent is $2,450 a month.", "without a gap")
    body = server.asked.last
    check(body?["tools"] == nil && !server.words.contains { !$0.isEmpty }, "without the web nothing is searched")

    // The key of oMLX in a question, and an answer that repeats it. `afterwards` looks for it in every file, answer and event.
    server.play([Turn.say("You wrote \(key) here.")])
    let told = await capiz.say(chat, "Is \(key) my key?")
    check(!text([told.text, capiz.store.message(told.parent ?? "?", chat: chat)?.text ?? key]).contains("canary"), "the key is in no message: \(told.text)")
    check(!words(server.asked.last).contains("canary"), "and the question went without it")
}
