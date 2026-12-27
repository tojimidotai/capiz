import Foundation

/// The key of oMLX, typed by the owner or read by the model in one of his files: it stands in no message, no event and no search.
/// (oMLX itself gets back what its model said: it is its own key.)
@MainActor func secret() async {
    let w = World(), key = w.omlx.key ?? "?"
    await w.hello()
    let chat = await w.chat(web: true)
    func pieces(_ text: String, _ kind: (String) -> ChatPiece) -> [ChatPiece] { text.map { kind(String($0)) } }
    let all = "It is \(key), and \(key)."
    let ways: [([ChatPiece], String)] = [([.text(all)], "in one piece"), (pieces(all, ChatPiece.text), "letter by letter"), ([.text("It is \(key.prefix(9))"), .text("\(key.dropFirst(9)), and \(key.prefix(1))"), .text("\(key.dropFirst()).")], "cut in the middle"),
                                         (pieces("I read \(key).", ChatPiece.thinking) + pieces(all, ChatPiece.text), "thought and said")]
    for (way, what) in ways {
        w.asker.turns = [.say(way + [.end("stop")])]
        let ids = await w.say(chat, "Is it \(key)?"), got = w.answer(ids.answer, chat)
        same(got.text, "It is [key], and [key].", what); same(w.answer(ids.question, chat).text, "Is it [key]?", "\(what): the question")
        same(got.thinking, what.hasPrefix("thought") ? "I read [key]." : nil, "\(what): the thinking")
        w.equal(chat, what)
    }
    // A text that only begins like the key, and one that ends in the middle of it, stay as they are.
    w.asker.turns = [.say([.text("It is \(key.dropLast())"), .end("stop")])]
    same(w.answer(await w.say(chat, "And now?").answer, chat).text, "It is \(key.dropLast())", "not the key")

    // What is searched
    w.asker.turns = [FakeAsker.call(search("what is \(key)")), .say([.text("Ok."), .end("stop")])]
    let ids = await w.say(chat, "Search")
    same(w.asker.words, ["what is key"], "what leaves this Mac"); same(w.answer(ids.answer, chat).steps?.last?.words, "what is key", "and what is shown")

    let info = await w.ask("set", ["chat": chat, "title": "My \(key)", "draft": "Draft \(key)"])
    same(info["title"] as? String, "My [key]", "a title"); same(w.store.chat(chat)?.draft, "Draft [key]", "a draft")
    check(!text(w.main.outlet.batches).contains(key), "in no event")
}
