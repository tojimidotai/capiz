import Foundation

/// What was pasted into a question is a stranger's text for as long as the chat is there. A message of an older Capiz does not say what was.
@MainActor private func pastedTests() {
    let data = newData(), store = open(data), chat = store.new(), mail = "Dear Mr Quintos,\nthe rent is late.", long = String(repeating: "word ", count: 70)
    func add(_ text: String, _ pasted: [String]?) -> String {
        let id = store.nextMessage(chat)
        store.append(ChatMessage(id: id, parent: store.chat(chat)?.leaf, role: .user, at: 1, text: text, pasted: pasted), chat: chat)
        return id
    }
    let ids = [add("Is this right?\n\n" + mail, [mail]), add("And a long one of my own: " + long, []), add("short", nil), add("two\nlines", nil), add(long, nil)]
    let again = open(data), all = ids.map { again.message($0, chat: chat)! }
    same(all.map(\.pasted), [[mail], [], nil, nil, nil], "after a new start")
    same(all.map(\.strange), [[mail], [], [], ["two\nlines"], [long]], "without the field a text of more than 300 letters or one line is a stranger's")
    same(all.map { ChatText.line($0.own, 20) }, ["Is this right?", ChatText.line("And a long one of my own: " + long, 20), "short", "", ""], "what the owner wrote himself")
}

@MainActor func treeTests() async {
    pastedTests()
    let data = newData(), store = open(data), chat = store.new()
    same(store.new(), chat, "the empty chat is given back")
    check(store.chat(chat)?.empty == true && store.chat(chat)?.window == false, "a new chat is empty")
    check(CodeField.id.accepts(chat) && chat.hasPrefix("c-"), "id of a chat")
    let own = store.new(window: true)
    check(own != chat && store.chat(own)?.window == true, "a small window gets its own one")
    check(store.new(window: true) != own, "each window")
    same(store.new(), chat, "the one of a window is not given back")

    // The settings can change while the empty chat waits.
    store.prefs.model = "qwen"; store.prefs.thinking = "high"
    guard case .success(let again) = store.create(window: false) else { return check(false, "create") }
    same([again.id, again.model, again.thinking], [chat, "qwen", "high"], "the empty chat follows the settings")

    let q1 = store.ask(chat, "first")
    check(store.chat(chat)?.empty == false, "not empty after a question")
    check(store.new() != chat, "then there is a new empty one")
    let a1 = store.reply(chat, "one"), q2 = store.ask(chat, "second"), a2 = store.reply(chat, "two")
    same(store.texts(chat), ["first", "one", "second", "two"], "path")
    same(store.path(chat, to: a1).map(\.id), [q1, a1], "path to a message")
    same(store.path(chat, to: "m-999").count, 0, "path to nothing")
    same(store.versions(a2, chat: chat), ChatVersions(at: 1, of: 1, ids: [a2]), "one version")

    // Trying again and editing.
    let a1b = store.reply(chat, "one, shorter", below: q1)
    same(store.texts(chat), ["first", "one, shorter"], "a new version is the visible end")
    same(store.versions(a1b, chat: chat), ChatVersions(at: 2, of: 2, ids: [a1, a1b]), "two versions")
    check(store.choose(a1, chat: chat), "choose")
    same(store.texts(chat), ["first", "one", "second", "two"], "down to the newest below it")
    let leaf = store.chat(chat)
    check(store.choose(q2, chat: chat) && store.chat(chat) == leaf, "nothing happens if it is visible")
    check(!store.choose("m-999", chat: chat) && !store.choose(a1, chat: "c-none"), "nothing to choose")
    let q1b = store.ask(chat, "first, edited", below: .some(nil))
    same(store.versions(q1b, chat: chat).ids, [q1, q1b], "versions of the first question")
    same(store.texts(chat), ["first, edited"], "edited")
    let a3 = store.reply(chat, "three")
    // Newest below: the branch that was continued last, not the version that was made last.
    check(store.choose(a1, chat: chat), "back")
    let q4 = store.ask(chat, "fourth", below: a2)
    check(store.choose(a1b, chat: chat) && store.choose(q1b, chat: chat) && store.choose(q1, chat: chat), "around")
    same(store.path(chat, to: nil).last?.id, q4, "the newest message below the first question")

    // Replaced, and an answer without text.
    var message = store.message(a3, chat: chat)!
    message.text = "three, longer"
    same(store.append(message, chat: chat), nil, "replace")
    same(store.path(chat, to: nil).last?.id, q4, "replacing does not move the end")
    same(store.message(a3, chat: chat)?.text, "three, longer", "the last line counts")
    let none = store.reply(chat, "", end: .stopped)
    store.forget(none, chat: chat)
    check(store.chat(chat)?.leaf == q4 && store.message(none, chat: chat)?.gone == true, "forgotten")
    let next = store.reply(chat, "four")
    same(store.versions(next, chat: chat), ChatVersions(at: 1, of: 1, ids: [next]), "no version")
    check(!store.choose(none, chat: chat), "can't be chosen")
    store.forget(next, chat: chat)
    check(store.message(next, chat: chat)?.gone == nil, "an answer with text is never forgotten")
    let bare = store.reply(chat, "", below: q4, end: .stopped), below = store.ask(chat, "below an empty answer")
    store.forget(bare, chat: chat)
    same(store.path(chat, to: nil).map(\.id).suffix(2), [bare, below], "an answer with a question below it stays in reach")

    // Ids, order, unknown ones.
    let number = store.nextMessage(chat)
    check(store.nextMessage(chat) != number, "ids are given out once")
    same(store.append(ChatMessage(id: "m-1", role: .user, at: 1), chat: "c-none"), ChatError(.gone), "no such chat")
    same(store.append(ChatMessage(id: "../x", role: .user, at: 1), chat: chat), ChatError(.gone), "no such id")
    same(store.save(ChatMeta(id: "c-none", model: "", thinking: "", created: 0, updated: 0)), ChatError(.gone), "nothing to save")
    check(store.folder("c-none") == nil && store.folder("../chats") == nil && store.message("m-1", chat: "c-none") == nil, "unknown chat")

    // What the store looks after is not changed by a save.
    var meta = store.chat(chat)!
    (meta.title, meta.pinned, meta.unread, meta.draft, meta.webEver) = ("A title", true, true, "half a sentence", true)
    (meta.empty, meta.window, meta.files, meta.pictures, meta.memory, meta.temporary) = (true, true, 7, 7, ChatMemory(used: 5, max: 9), true)
    same(store.save(meta), nil, "save")
    (meta.empty, meta.window, meta.files, meta.pictures, meta.temporary) = (false, false, 0, 0, nil)
    same(store.chat(chat), meta, "saved")

    for leaf in [nil, "m-999"] as [String?] {
        var lost = meta
        lost.leaf = leaf
        same(store.save(lost), nil, "save without a real end")
        same(store.chat(chat), meta, "the visible end is not lost")
    }

    // Everything is the same after a restart.
    let waiting = store.new(), second = open(data)
    same(second.chat(chat), meta, "meta after a restart")
    same(second.chats.map(\.id), store.chats.filter { !$0.window }.map(\.id), "the list, without the empty chats of windows")
    check(!isThere(store.place(own, "")), "their folders are gone")
    same(second.path(chat, to: nil), store.path(chat, to: nil), "path after a restart")
    same(second.path(chat, to: a3), store.path(chat, to: a3), "the other version too")
    same(second.versions(a1b, chat: chat), store.versions(a1b, chat: chat), "versions after a restart")
    same(second.new(), waiting, "the empty chat after a restart")
    same(second.nextMessage(chat), "m-\(Int(store.nextMessage(chat).dropFirst(2))!)", "numbers go on")
    check(second.folder(chat) != nil && second.path(chat, to: nil).first?.day == "Friday, 25 December 2026", "all of a message is kept")

    // A window whose chat was used is an ordinary chat.
    let used = second.new(window: true)
    second.ask(used, "from a window")
    check(second.chat(used)?.window == false && open(data).texts(used) == ["from a window"], "a used one stays")

    check(second.delete(chat) && second.chat(chat) == nil && !isThere(second.place(chat, "")), "deleted")
    same(try! FileManager.default.contentsOfDirectory(atPath: second.folder.appendingPathComponent("tmp.noindex").path).count, 0, "nothing of it is left")
    check(second.delete(chat) && second.delete("../chats") && isThere(second.folder.appendingPathComponent("chats")), "nothing to delete")
    check(open(data).chat(chat) == nil, "gone for good")
}
