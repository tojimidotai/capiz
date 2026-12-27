import Foundation

@MainActor func fullTests() async {
    let data = newData(), store = open(data), chat = store.new()
    store.ask(chat, "first"); store.reply(chat, "one")
    store.save(ChatFile(id: "f-1", chat: chat, n: 0, name: "a", kind: .pdf, size: 1, state: .ready))
    _ = store.add([ChatSource(n: 0, url: "https://a.example/", site: "a.example", title: "", snippet: "", by: .search)], chat: chat)
    let items = store.place(chat, "items.jsonl"), size = bytes(items).count, before = store.chat(chat)!, state = everything(store.folder).map { $0.path }.sorted()
    func message(_ text: String) -> ChatMessage { ChatMessage(id: "m-9", parent: before.leaf, role: .user, at: 3, text: text) }

    // Nothing fits, half a line fits, the line fits but the meta does not. macOS counts the bytes of one write here, not the end of the file.
    let long = String(repeating: "x", count: 5_000)
    for room in [0, 1_000] {
        same(withFull(room) { store.append(message(long), chat: chat) }, noSpace, "no room (\(room))")
        check(bytes(items).count == size && store.chat(chat) == before && store.texts(chat) == ["first", "one"], "nothing changed (\(room))")
    }
    var big = before
    big.draft = String(repeating: "d", count: 60_000)
    same(store.save(big), nil, "a long draft")
    same(withFull(size + 4_000) { store.append(message("second"), chat: chat) }, noSpace, "no room for the meta")
    check(bytes(items).count == size && store.chat(chat) == big && store.message("m-9", chat: chat) == nil, "the line is taken back")
    var other = big
    other.title = "other"
    same(withFull(100) { store.save(other) }, noSpace, "save")
    same(store.chat(chat), big, "the old one stays")
    store.save(before)
    same(withFull(0) { store.create(window: true) }, .failure(ChatError(.no_space)), "create")
    check(withFull(0) { store.save(ChatFile(id: "f-2", chat: chat, n: 0, name: "", kind: .pdf, size: 1, state: .ready)) } == nil && store.files(chat).count == 1, "a file")
    let two = ["https://b.example/", "https://a.example/"].map { ChatSource(n: 0, url: $0, site: "", title: "", snippet: "", by: .search) }
    same(withFull(0) { store.add(two, chat: chat) }.map(\.n), [1], "only the known source")
    check(withFull(0) { store.saveWebPage(ChatPage(url: "https://a.example/", title: "", text: "text"), n: 1, chat: chat) } == nil && store.sources(chat)[0].read == false, "a page")
    let image = ChatImage(mime: "image/jpeg", base64: Data(repeating: 7, count: 500).base64EncodedString(), w: 3, h: 2), webFiles = everything(store.place(chat, "web"))
    for room in [0, 400] {
        check(withFull(room) { store.saveWebPictures([("a", image), ("b", image)], n: 1, chat: chat) } == nil && store.sources(chat)[0].pictures == nil && everything(store.place(chat, "web")) == webFiles, "pictures of a page (\(room))")
    }
    var broken = store.files(chat)[0]
    (broken.state, broken.done) = (.reading, 3)
    check(store.save(broken) != nil && withFull(0) { store.save(broken) } == nil, "a file that is being read")
    (broken.state, broken.error) = (.failed, .no_space)
    same(withFull(0) { store.save(broken) }?.state, .failed, "that it failed counts without room too"); same(store.files(chat)[0].error, .no_space, "a question waits for it no longer")
    same(open(data).files(chat)[0].state, .reading, "after a new start it is read on")
    let number = withFull(0) { store.nextMessage(chat) }
    check(store.nextMessage(chat) != number, "numbers go on")
    same(everything(store.folder).map { $0.path }.sorted(), state, "no half files")
    same(store.append(message("second"), chat: chat), nil, "with room again")
    check(open(data).texts(chat) == ["first", "one", "second"] && open(data).add(two, chat: chat).map(\.n) == [2, 1], "all is well after a restart")

    // The question fits, its answer does not: the question is taken back, with room for that and without.
    for room in [nil, 0] as [Int?] {
        let way = store.texts(chat), id = store.ask(chat, "taken back")
        if let room { withFull(room) { store.forget(id, chat: chat) } } else { store.forget(id, chat: chat) }
        same(store.texts(chat), way, "a question without an answer goes (\(room.map(String.init) ?? "enough") room)")
        let next = store.ask(chat, "once more")
        same(store.texts(chat), way + ["once more"], "and does not stand there twice")
        store.forget(next, chat: chat)
    }
    let asked = store.ask(chat, "with an answer")
    store.reply(chat, "", end: .stopped)
    store.forget(asked, chat: chat)
    check(store.message(asked, chat: chat)?.gone != true, "one with something below it stays")

    // The disk is full at the start after a crash: the half answer waits in running.json until there is room.
    let id = store.reply(chat, "", end: nil)
    var half = store.message(id, chat: chat)!
    half.text = "half an answer"
    store.running(half, chat: chat)
    let next = withFull(0) { () -> ChatStore in
        let next = open(data)
        check(next.path(chat, to: nil).last?.end == .closed && isThere(next.place(chat, "running.json")), "it does not look as if it was being written")
        same(next.append(ChatMessage(id: "m-99", parent: id, role: .user, at: 4, text: "next"), chat: chat), ChatError(.no_space), "nothing is added until then")
        next.running(ChatMessage(id: "m-98", role: .model, at: 1, text: "other"), chat: chat)
        return next
    }
    same(next.texts(chat).last, "half an answer", "then it is stored")

    // The disk is full when an answer ends, a new one and one that went on: the text of running.json is not thrown away.
    for end in [nil, ChatEnd.length] {
        let id = next.reply(chat, "", end: end)
        var answer = next.message(id, chat: chat)!
        (answer.text, answer.end) = ("written so far", nil)
        next.running(answer, chat: chat)
        answer.end = .done
        same(withFull(0) { next.append(answer, chat: chat) }, noSpace, "the end can't be stored")
        withFull(0) { next.running(nil, chat: chat) }
        check(isThere(next.place(chat, "running.json")), "its text stays")
        check(next.message(id, chat: chat)?.text == "written so far" && next.message(id, chat: chat)?.end == .closed, "and is stored when there is room")
        check(!isThere(next.place(chat, "running.json")) && open(data).message(id, chat: chat)?.text == "written so far", "for good")
    }

    // Only the search is behind: it sees that by itself.
    let short = newData(), third = open(short), talk = third.new()
    third.ask(talk, "short")
    let search = third.place(talk, "search.txt")
    unlink(search.path)
    for _ in 0..<3 { third.ask(talk, "needle …") }
    try! bytes(search).dropLast(4).write(to: search)
    third.ask(talk, "after the gap")
    let found = await third.find("needle", limit: 50), last = await third.find("after the gap", limit: 5), early = await third.find("short", limit: 5)
    check(found?.hits.count == 3 && last?.hits.count == 1 && early?.hits.count == 1, "gaps in search.txt")
}

@MainActor func safeTests() async {
    let data = newData(), store = open(data), chat = store.new()
    // The key in every text, also in letters that JSON writes in another way.
    let secret = "my \(canary) key"
    store.ask(chat, secret, files: [ChatSentFile(id: "f-1", from: 0, to: 0, of: 0)])
    let id = store.reply(chat, secret, end: nil)
    var answer = store.message(id, chat: chat)!
    (answer.thinking, answer.detail, answer.error, answer.end) = (secret, secret, .model_error, nil)
    answer.steps = [ChatStep(id: "s-1", kind: .search, words: secret, state: .done)]
    answer.given = [ChatGiven(n: 1, file: "f-1", name: secret, pages: 0, from: 0, to: 0)]
    store.running(answer, chat: chat)
    let running = bytes(store.place(chat, "running.json"))
    answer.end = .error
    store.append(answer, chat: chat)
    var meta = store.chat(chat)!
    (meta.title, meta.draft) = (secret, secret)
    store.save(meta)
    store.prefs.model = secret
    store.save(ChatFile(id: "f-1", chat: chat, n: 0, name: secret, kind: .text, size: 1, state: .ready))
    _ = store.add([ChatSource(n: 0, url: "https://a.example/?\(canary)", site: "a.example", title: secret, snippet: secret, by: .owner)], chat: chat)
    store.saveWebPage(ChatPage(url: "https://b.example/?\(canary)", title: secret, text: secret), n: 1, chat: chat)
    store.saveWebPictures([(secret, ChatImage(mime: "image/jpeg", base64: "/9j/", w: 1, h: 1))], n: 1, chat: chat)
    let all = everything(store.folder).filter { !$0.hasDirectoryPath }
    check(all.count > 7, "files: \(all.count)")
    for text in [canary, canary.replacingOccurrences(of: "/", with: "\\/"), "key+0000"] {
        check(!all.contains { bytes($0).range(of: Data(text.utf8)) != nil } && running.range(of: Data(text.utf8)) == nil, "the key is in no file")
    }
    check(store.message(id, chat: chat)?.thinking == "my [key] key" && store.webText(1, chat: chat) == "my [key] key" && store.chat(chat)?.draft == "my [key] key", "[key]")

    // Half letters, as JavaScript's slice leaves them.
    let half = NSString(characters: [97, 0xD83D], length: 2) as String
    same(store.append(ChatMessage(id: "m-70", parent: id, role: .user, at: 1, text: half), chat: chat), nil, "half a letter")
    check(store.message("m-70", chat: chat)?.text.hasPrefix("a") == true && open(data).message("m-70", chat: chat) != nil, "can be stored and read")

    // Rights, whatever the umask is.
    for url in everything(store.folder) + [store.folder] { same(rights(url), url.hasDirectoryPath ? 0o700 : 0o600, "rights of \(url.lastPathComponent)") }
    chmod(store.place(chat, "items.jsonl").path, 0o644); chmod(store.folder.path, 0o755)
    _ = open(data).texts(chat)
    check(rights(store.place(chat, "items.jsonl")) == 0o600 && rights(store.folder) == 0o700, "rights are put right")

    // Links in the place of files and folders. Outside lies a file and a folder that must stay as they are.
    let outside = newData(), secretFile = outside.appendingPathComponent("private.txt"), inside = outside.appendingPathComponent("folder")
    let line = Data("{\"id\":\"m-1\",\"role\":\"user\",\"at\":1,\"text\":\"private\"}\n".utf8)
    try! line.write(to: secretFile)
    try! FileManager.default.createDirectory(at: inside, withIntermediateDirectories: false)
    try! line.write(to: inside.appendingPathComponent("items.jsonl"))
    func untouched(_ what: String) {
        check(bytes(secretFile) == line && everything(outside).count == 3 && bytes(inside.appendingPathComponent("items.jsonl")) == line, "outside nothing changed: \(what)")
    }
    func link(_ url: URL, to: URL) { try? FileManager.default.removeItem(at: url); symlink(to.path, url.path) }
    do {
        let data = newData(), store = open(data), chat = store.new()
        store.ask(chat, "mine")
        link(store.place(chat, "items.jsonl"), to: secretFile)
        let next = open(data)
        check(next.texts(chat).isEmpty && next.chat(chat)?.empty == false, "items.jsonl is a link: not read, not taken for an empty chat")
        same(next.append(ChatMessage(id: "m-5", role: .user, at: 1, text: "x"), chat: chat), ChatError(.no_space), "nor written")
        same(store.append(ChatMessage(id: "m-5", role: .user, at: 1, text: "x"), chat: chat), ChatError(.no_space), "nor by one that knew the file")
        same(await next.find("private", limit: 5)?.hits.count, 0, "nor searched")
        untouched("items.jsonl")
        // To a file that looks exactly like the real one.
        let used = store.new(), twin = newData().appendingPathComponent("twin")
        store.ask(used, "mine")
        let same = bytes(store.place(used, "items.jsonl"))
        try! same.write(to: twin)
        link(store.place(used, "items.jsonl"), to: twin)
        check(store.append(ChatMessage(id: "m-5", role: .user, at: 1, text: "x"), chat: used) != nil && bytes(twin) == same, "nor if it looks like the real one")
        check(store.texts(used).isEmpty && open(data).texts(used).isEmpty, "nor read")
    }
    do {
        let data = newData(), store = open(data), chat = store.new()
        store.ask(chat, "mine")
        for name in ["meta.json", "search.txt", "running.json", "files.json", "sources.json"] { link(store.place(chat, name), to: secretFile) }
        for name in ["web", "files"] { link(store.place(chat, name), to: inside) }
        for name in ["prefs.json"] { link(store.folder.appendingPathComponent(name), to: secretFile) }
        for name in ["tmp.noindex", "cache.noindex"] { link(store.folder.appendingPathComponent(name), to: inside) }
        let next = open(data)
        same(next.texts(chat), ["mine"], "the chat is still there")
        _ = next.add([ChatSource(n: 0, url: "https://a.example/", site: "a", title: "", snippet: "", by: .search)], chat: chat)
        check(next.saveWebPage(ChatPage(url: "https://a.example/", title: "", text: "t"), n: 1, chat: chat) == nil && next.webText(1, chat: chat) == nil, "web is a link: refused")
        next.save(ChatFile(id: "f", chat: chat, n: 0, name: "", kind: .pdf, size: 1, state: .ready))
        next.prefs.textSize = 22
        next.running(ChatMessage(id: next.reply(chat, "", end: nil), role: .model, at: 1, text: "r"), chat: chat)
        same(await next.find("private", limit: 5)?.hits.count, 0, "not searched")
        same(await next.find("mine", limit: 5)?.hits.count, 1, "search.txt was a link")
        await seconds(0.2)
        untouched("files and folders of a chat")
        check(next.delete(chat), "deleted")
        untouched("deleting removes only the links")
    }
    do {
        let data = newData(), store = open(data), chat = store.new()
        store.ask(chat, "mine")
        let place = store.place(chat, "")
        try! FileManager.default.moveItem(at: place, to: store.place("c-away", ""))
        symlink(inside.path, store.folder.appendingPathComponent("chats/\(chat)").path)
        check(store.folder(chat) == nil && store.append(ChatMessage(id: "m-5", role: .user, at: 1), chat: chat) == ChatError(.gone), "a chat is a link: refused")
        check(open(data).chat(chat) == nil && open(data).chat("c-away") != nil, "nor read at the start")
        check(store.delete(chat) && !isThere(store.folder.appendingPathComponent("chats/\(chat)")), "only the link goes")
        untouched("a chat")
        link(store.folder.appendingPathComponent("chats"), to: inside)
        let next = open(data)
        check(next.chats.isEmpty && next.create(window: false) == .failure(ChatError(.no_space)), "chats is a link: refused")
        untouched("chats")
        link(store.folder, to: inside)
        let last = open(data)
        last.prefs.textSize = 22
        check(last.create(window: false) == .failure(ChatError(.no_space)) && last.chats.isEmpty, "the whole folder is a link: refused")
        untouched("the whole folder")
    }
}
