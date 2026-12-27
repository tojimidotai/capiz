import Foundation

private let image = ChatImage(mime: "image/jpeg", base64: Data([0xFF, 0xD8] + [UInt8](repeating: 7, count: 3_000)).base64EncodedString(), w: 1_200, h: 800)

extension ChatStore {
    /// A whole talk: files, pictures, the web, versions, a message that was taken back, and an answer that still runs.
    @discardableResult fileprivate func wholeTalk(_ chat: String, runs: Bool = true) -> String {
        for (id, kind) in [("f-1", ChatFile.Kind.text), ("f-2", .picture)] {
            let place = folder(chat)!.appendingPathComponent("files/\(id)")
            try! FileManager.default.createDirectory(at: place, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try! Data("quokka file \(id)".utf8).write(to: place.appendingPathComponent("quokka \(id).txt"))
            save(ChatFile(id: id, chat: chat, n: 0, name: "quokka \(id).txt", kind: kind, size: 9, state: .ready, done: 1))
        }
        let q = ask(chat, "quokka question", files: [ChatSentFile(id: "f-1", from: 0, to: 0, of: 0)]), a = reply(chat, "quokka answer"), b = reply(chat, "quokka answer, shorter", below: q)
        _ = add([ChatSource(n: 0, url: "https://quokka.example/a", site: "quokka.example", title: "Quokka", snippet: "s", by: .search), ChatSource(n: 0, url: "https://quokka.example/b", site: "quokka.example", title: "", snippet: "", by: .search)], chat: chat)
        saveWebPage(ChatPage(url: "https://quokka.example/moved", title: "Quokka page", text: "quokka page text"), n: 1, chat: chat)
        saveWebPictures([("quokka one", image), ("quokka two", image)], n: 1, chat: chat)
        check(choose(a, chat: chat), "choose")
        ask(chat, "quokka second"); reply(chat, "quokka second answer")
        let back = ask(chat, "quokka taken back"); forget(back, chat: chat)
        var meta = self.chat(chat)!
        (meta.title, meta.draft, meta.web, meta.memory) = ("Quokka title", "quokka draft \(canary)", true, ChatMemory(used: 1, max: 2))
        save(meta)
        guard runs else { return b }
        let question = ask(chat, "quokka third"), id = reply(chat, "", below: question, end: nil)
        var half = message(id, chat: chat)!
        half.text = "quokka half"
        running(half, chat: chat)
        return id
    }
    /// All that anybody can ask about a chat.
    fileprivate func all(_ chat: String) -> [String] {
        var meta = self.chat(chat)!
        (meta.id, meta.temporary, meta.created, meta.updated) = ("", nil, 0, 0)
        let ids = path(chat, to: nil).map(\.id), files = files(chat).map { var file = $0; file.chat = ""; return file }
        return [text(meta.json), text(path(chat, to: nil).map(\.json)), text(ids.map { versions($0, chat: chat).json }), text(files.map(\.json)), text(sources(chat).map(\.json)),
                webText(1, chat: chat) ?? "none", webText(2, chat: chat) ?? "none", webPicture(1, 2, chat: chat)?.base64 ?? "none", "\(webPicture(1, 3, chat: chat) == nil)",
                String(decoding: bytes(folder(chat)!.appendingPathComponent("files/f-1/quokka f-1.txt")), as: UTF8.self)]
    }
}

/// Names and contents below a folder, for "nothing changed".
private func state(_ folder: URL) -> [String: Data] { Dictionary(uniqueKeysWithValues: everything(folder).map { ($0.path, $0.hasDirectoryPath ? Data() : bytes($0)) }) }

@MainActor func temporaryTests() async {
    let data = newData(), store = open(data)
    store.prefs.model = "qwen"
    let normal = store.new(), before = state(data), chat = store.createTemporary()
    check(chat.temporary == true && chat.empty && chat.model == "qwen" && CodeField.id.accepts(chat.id) && chat.id != normal, "a new one")
    same(store.createTemporary().id, chat.id, "the empty one is given back"); same(store.new(), normal, "the main page has its own empty chat")
    store.prefs.thinking = "high"
    same(store.createTemporary().thinking, "high", "it follows the settings")
    store.prefs.thinking = "low"
    var meta = chat
    (meta.draft, meta.temporary, meta.title) = ("quokka", nil, "x")
    same(store.save(meta), nil, "save"); check(store.chat(chat.id)?.temporary == true && store.chat(chat.id)?.title == "x", "but it stays temporary")
    let other = store.createTemporary().id
    check(other != chat.id && Set(store.chats.map(\.id)) == [chat.id, other, normal], "one with a draft is not given to somebody else")
    same(state(data), before, "nothing of all this touches the disk")

    // Everything that a normal chat can do, with the same answers.
    let twin = store.new(window: true)
    let running = store.wholeTalk(chat.id), same_ = store.wholeTalk(twin)
    same(running, same_, "the same numbers")
    let (mine, others) = (store.all(chat.id), store.all(twin))
    for (a, b) in zip(mine, others) { same(a, b, "as in a normal chat") }
    check(mine[1].contains("quokka second answer") && !mine[0].contains(canary) && mine[7].count > 3_000, "it is a whole talk")
    check(store.delete(twin), "the normal one goes")

    // On the disk are only the copies of its files, in one place, and no backup takes them.
    let home = store.folder.appendingPathComponent("tmp.noindex/t-\(chat.id)")
    same(store.folder(chat.id), home, "where its files are")
    let after = state(data), new = after.keys.filter { before[$0] == nil }
    check(!new.isEmpty && new.allSatisfy { $0.hasPrefix(home.path) }, "outside of it nothing is new: \(new)")
    check(before.allSatisfy { after[$0] == $1 || $0.hasSuffix("prefs.json") }, "and nothing was changed")
    same(Set(new.map { String($0.dropFirst(home.path.count)) }), ["", "/files", "/files/f-1", "/files/f-2", "/files/f-1/quokka f-1.txt", "/files/f-2/quokka f-2.txt"], "only the files themselves")
    check((try? home.resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup == true && rights(home) == 0o700, "no backup")
    same(await store.find("quokka", limit: 50)?.hits.count, 0, "the search does not find it")

    // Capiz ends without a word: at the next start nothing of it is there.
    let next = open(data)
    check(next.chat(chat.id) == nil && next.chats.map(\.id) == [normal] && !isThere(home), "gone after a crash")
    check(!everything(data).contains { $0.path.contains("quokka") || bytes($0).range(of: Data("quokka".utf8)) != nil }, "and no word of it")

    // Erased.
    let erased = store.createTemporary().id
    same(erased, other, "the empty one")
    store.wholeTalk(erased)
    check(store.delete(erased) && store.chat(erased) == nil && !isThere(store.folder.appendingPathComponent("tmp.noindex/t-\(erased)")) && store.folder(erased) == nil && store.path(erased, to: nil).isEmpty, "erased")
    same(store.append(ChatMessage(id: "m-9", role: .user, at: 1, text: "late"), chat: erased), ChatError(.gone), "nothing late comes back"); store.running(ChatMessage(id: "m-9", role: .model, at: 1, text: "late"), chat: erased)
    check(store.saveWebPictures([("late", image)], n: 1, chat: erased) == nil && store.saveWebPage(ChatPage(url: "", title: "", text: "late"), n: 1, chat: erased) == nil && store.webPicture(1, 1, chat: erased) == nil, "no late page and no late picture")
    same(everything(store.folder.appendingPathComponent("tmp.noindex")).count, 0, "nothing is left of any of them")

    // A link in the place of its folder leads nowhere.
    let linked = store.createTemporary().id, outside = newData()
    symlink(outside.path, store.folder.appendingPathComponent("tmp.noindex/t-\(linked)").path)
    check(store.folder(linked) == nil && store.delete(linked) && isThere(outside), "a link in the place of its folder")
}

/// "Keep this chat": all or nothing.
@MainActor func keptTests() async {
    let data = newData(), store = open(data), normal = store.new()
    same(store.keep("c-none"), ChatError(.gone), "no such chat"); same(store.keep(normal), nil, "a normal one is kept already")
    let chat = store.createTemporary().id
    store.wholeTalk(chat, runs: false)
    let whole = store.all(chat), before = state(data), home = store.folder(chat)!

    // The disk is full, sooner or later. No file can become longer than this, so each time another one fails; the pictures are the longest, 3,002 bytes.
    for room in [0, 10, 60, 200, 400, 700, 1_000, 2_000, 3_000] {
        same(withFull(room) { store.keep(chat) }, noSpace, "no room (\(room))")
        check(store.chat(chat)?.temporary == true && state(data) == before && store.all(chat) == whole, "it is still temporary, whole, and nothing of it stands on the disk (\(room))")
    }
    // Everything is written, and the last step fails. As root a folder without rights would not stop anybody.
    let chats = store.folder.appendingPathComponent("chats"), place = chats.appendingPathComponent(chat)
    if getuid() != 0 {
        try! FileManager.default.createDirectory(at: place.appendingPathComponent("in the way"), withIntermediateDirectories: true)
        same(store.keep(chat), noSpace, "something is in its place")
        try! FileManager.default.removeItem(at: place)
        check(state(data) == before && store.all(chat) == whole, "its files are back")
    }
    // It goes on as if nothing had happened, and then there is room.
    store.ask(chat, "quokka once more"); store.reply(chat, "quokka yes")
    let now = store.all(chat)
    same(store.keep(chat), nil, "kept")
    check(store.chat(chat)?.temporary == nil && store.folder(chat)?.path == place.path && !isThere(home) && everything(store.folder.appendingPathComponent("tmp.noindex")).isEmpty, "a normal chat, with its files, and nothing is left in tmp")
    same(store.all(chat), now, "with everything"); same(store.keep(chat), nil, "once more: nothing to do")
    let next = open(data)
    for (a, b) in zip(next.all(chat), now) { same(a, b, "after a new start") }
    check(next.message("m-3", chat: chat)?.text == "quokka answer, shorter" && next.message("m-6", chat: chat)?.gone == true, "all versions")
    same(next.add([ChatSource(n: 0, url: "https://quokka.example/a", site: "", title: "", snippet: "", by: .search)], chat: chat).map(\.n), [1], "the address before the redirect too")
    for url in everything(place) where !url.path.contains("/files/") { same(rights(url), url.hasDirectoryPath ? 0o700 : 0o600, "rights of \(url.lastPathComponent)") }
    same(await next.find("quokka yes", limit: 5)?.hits.map(\.chat), [chat], "the search finds it")
    check(await until { isThere(place.appendingPathComponent("search.txt")) && !everything(place).contains { $0.lastPathComponent.hasPrefix("search.fresh") } }, "its search file is made in the background")
    check(!everything(data).contains { bytes($0).range(of: Data(canary.utf8)) != nil }, "without the key")
    store.ask(chat, "quokka after")
    check(open(data).texts(chat).last == "quokka after" && store.delete(chat) && !isThere(place), "it goes on, and it can be deleted")

    // While an answer is written.
    let second = store.createTemporary().id, id = store.wholeTalk(second)
    same(store.keep(second), nil, "kept in the middle of an answer")
    check(store.message(id, chat: second)?.end == nil, "it still runs")
    let crash = open(data).message(id, chat: second)
    check(crash?.text == "quokka half" && crash?.end == .closed, "after a crash the half answer is there")
    var done = store.message(id, chat: second)!
    (done.text, done.end) = ("quokka whole", .done)
    // The other store has closed the answer in the same file, as only a new start does. This one goes on with a chat of its own.
    let third = store.createTemporary().id, runs = store.wholeTalk(third)
    same(store.keep(third), nil, "another one")
    done.id = runs
    check(store.append(done, chat: third) == nil && { store.running(nil, chat: third); return true }() && open(data).message(runs, chat: third)?.text == "quokka whole", "the end of the answer")

    // Nothing in it but a draft.
    var empty = store.createTemporary()
    empty.draft = "half a thought"
    store.save(empty)
    check(store.keep(empty.id) == nil && open(data).chat(empty.id)?.draft == "half a thought" && open(data).chat(empty.id)?.empty == true, "a draft")
}
