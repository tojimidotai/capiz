import Foundation

/// Temporary chats (part C of the plan), with the real store on a real disk: nothing of one is written down but the copies of its files, which go with it.
@MainActor private final class Quokka {
    /// Every word, address and name in the talk has this in it, so whatever leaves a trace has it too.
    static let word = "quokka"
    let root: URL, w: World, normal: String
    var chat = ""
    var before: [String: Data] = [:], logged = 0

    init(_ name: String) async {
        root = Kit.work.appendingPathComponent(name)
        try! FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        w = World(Quokka.store(root))
        await w.hello()
        normal = await w.chat()
        await w.say(normal, "An ordinary question")
        w.pass(5)
        before = state()
        logged = Log.lines.count
    }
    static func store(_ root: URL) -> ChatStore { ChatStore(data: root, withoutKey: { $0 }) }
    func state(_ folder: URL? = nil) -> [String: Data] {
        let folder = folder ?? root
        return Dictionary(uniqueKeysWithValues: (try! FileManager.default.subpathsOfDirectory(atPath: folder.path)).map { ($0, (try? Data(contentsOf: folder.appendingPathComponent($0))) ?? Data()) })
    }
    static func has(_ state: [String: Data]) -> [String] { state.filter { $0.key.lowercased().contains(word) || String(decoding: $0.value, as: UTF8.self).lowercased().contains(word) }.map(\.key) }

    /// On the disk is what was there before, letter for letter, and besides that only the place of its files.
    func untouched(_ what: String, line: Int = #line) {
        let now = state(), home = "chat/tmp.noindex/t-\(chat)"
        same(now.keys.filter { before[$0] == nil && $0 != home && !$0.hasPrefix(home + "/") }.sorted(), [], "\(what) (line \(line)): nothing new outside of its place")
        same(before.filter { now[$0.key] != $0.value }.map(\.key).sorted(), [], "\(what) (line \(line)): nothing was changed")
        same(Log.lines.dropFirst(logged).filter { $0.lowercased().contains(Quokka.word) || $0.contains(chat) }, [], "\(what) (line \(line)): nothing in the log")
    }

    /// Files as the reader copies them.
    private func file(_ name: String) async -> String {
        let id = await w.file(name, in: chat), place = w.store.folder(chat)!.appendingPathComponent("files/\(id)")
        try! FileManager.default.createDirectory(at: place, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try! Data("quokka in \(name)".utf8).write(to: place.appendingPathComponent(name))
        return id
    }

    /// A whole talk with everything in it.
    func talk() async {
        let page = "https://www.quokka.example/one"
        w.asker.results = [.success([ChatFound(url: page, title: "Quokka one", snippet: "quokka"), ChatFound(url: "https://two.quokka.example/two", title: "Quokka two", snippet: "quokka")])]
        w.web.pages[page] = .success(ChatPage(url: page, title: "Quokkas", text: "A page about quokkas.", pictures: [ChatWebImage(url: "https://quokka.example/a.jpg", alt: "A quokka"), ChatWebImage(url: "https://quokka.example/b.jpg", alt: "")]))
        for name in ["a", "b"] { w.web.pictures["https://quokka.example/\(name).jpg"] = .success(Data("quokka \(name)".utf8)) }
        chat = await w.ask("new", ["temporary": true, "web": true])["id"] as? String ?? "?"
        await w.open(chat)
        _ = await w.ask("set", ["chat": chat, "draft": "Half a quokka"]); untouched("a draft")
        let lease = await file("quokka.pdf"), photo = await file("quokka.png"); untouched("files")
        w.asker.turns = [FakeAsker.call(search("quokka habitat"), thinking: "Quokka?"), FakeAsker.call(openPage(1)), .say([.thinking("Quokkas are small."), .text("A quokka [w1]\n\n[w1 i1]"), .end("stop"), .usage(prompt: 50, answer: 9)])]
        let one = await w.say(chat, "What is a quokka?", ["files": [["id": lease], ["id": photo]]])
        same(w.answer(one.answer, chat).steps?.map(\.state), [.done, .done], "searched and read"); same(w.store.sources(chat).first?.pictures?.count, 2, "with pictures"); untouched("the web")
        w.asker.turns = [.hold]
        _ = await w.ask("again", ["chat": chat, "message": one.answer, "how": "more"]); await until { w.asker.isOpen }
        w.asker.say(.thinking("Quokka"), .text("Half a quokka")); await w.reach(chat, .writing); w.pass(2.5); untouched("while it is written")
        _ = await w.ask("stop", ["chat": chat]); await w.idle(chat); untouched("stopped")
        w.asker.turns = [.fail([.text("A quok")], ChatError(.model_error, detail: "quokka failed"))]
        let two = await w.say(chat, "And its quokka friends?"); same(w.answer(two.answer, chat).error, .model_error, "an error")
        await w.say(chat, "And its quokka enemies?", ["replace": two.question]); untouched("another version of a question")
        let small = await w.window(chat)
        await w.say(chat, "From the quokka window", from: small)
        await w.center.drop([URL(fileURLWithPath: "/papers/server.key")], on: small.outlet)
        w.equal(chat, "in the window", small); w.equal(chat, "in the main page")
        w.center.remove(small.outlet)
        _ = await w.ask("set", ["chat": chat, "title": "Quokka title"]); _ = await w.ask("copy", ["chat": chat, "message": one.answer]); _ = await w.ask("save", ["chat": chat])
        same(w.desk.saved.last?.name, "Quokka title.md", "it can be saved as a file, as every chat")
        _ = await w.ask("voice.listen", ["chat": chat]); w.voice.onHeard?(chat, "quokka", true); w.voice.stop()
        _ = await w.ask("voice.read", ["chat": chat, "message": one.answer, "parts": ["A quokka"], "language": "en-US"]); w.voice.quiet()
        // Refused commands are what the log is for: with the command and the code.
        _ = await w.ask("web.page", ["chat": chat, "n": 99]); _ = await w.ask("open", ["chat": chat, "message": "m-999"]); _ = await w.ask("send", ["chat": chat, "text": "quokka", "more": 1])
        same((await w.ask("find", ["text": Quokka.word])["hits"] as? [Any])?.count, 0, "the search does not find it")
        same((await w.ask("find", ["text": "ordinary"])["hits"] as? [Any])?.count, 1, "but the others")
        await w.open(chat, message: one.answer); w.pass(5); untouched("a whole talk")
        check(!Quokka.has(state()).isEmpty, "its files are there")
    }
}

@MainActor func temporary() async {
    let q = await Quokka("temporary"), w = q.w
    await q.talk()
    let chat = q.chat, home = q.root.appendingPathComponent("chat/tmp.noindex/t-\(chat)")

    // It is a chat like every other one, in every view, but for the search.
    check(w.main.chats.contains(chat) && w.main.info["temporary"] as? Bool == true, "in the list, with its mark")
    let hello = await w.ask("hello")["chats"] as? [[String: Any]] ?? []
    same(hello.first { $0["id"] as? String == chat }?["temporary"] as? Bool, true, "also after a new start of the page"); same(hello.first { $0["id"] as? String == q.normal }?["temporary"] as? Bool, false, "the other one has none")
    await w.hello(); await w.open(q.normal)
    check(w.store.chat(chat) != nil, "another chat does not end it")
    same(await w.ask("set", ["chat": chat, "pinned": true])["failed"] as? String, "not_now", "it can't be pinned")
    same(await w.ask("new", ["temporary": false])["failed"] as? String, "bad_request", "only one way"); same(await w.ask("set", ["chat": q.normal, "temporary": true])["failed"] as? String, "bad_request", "a normal chat can't become one")

    // A crash: the next start finds nothing.
    let copy = Kit.work.appendingPathComponent("temporary-crash")
    try! FileManager.default.copyItem(at: q.root, to: copy)
    let next = Quokka.store(copy)
    check(next.chat(chat) == nil && next.chats.map(\.id) == [q.normal], "after a crash it is gone"); same(Quokka.has(q.state(copy)), [], "with its files")

    // Capiz quits, in the middle of an answer.
    w.asker.turns = [.hold]
    await w.open(chat); _ = await w.send(chat, "One more quokka"); await until { w.asker.isOpen }
    w.asker.say(.text("quokka")); await w.reach(chat, .writing)
    w.center.endAll()
    check(!FileManager.default.fileExists(atPath: home.path) && w.center.runs.isEmpty && w.store.chat(chat) == nil, "quitting ends it")
    q.untouched("after quitting"); same(Quokka.has(q.state()), [], "no word of it is left"); same(Set(q.state().keys).subtracting(q.before.keys).subtracting(["chat/tmp.noindex"]), [], "no folder either")

    // "Erase" asks nothing, also while an answer is written, and its window goes.
    let e = await Quokka("erased")
    await e.talk()
    var gone: [String] = []
    e.w.center.onGone = { gone.append($0) }
    let asked = e.w.desk.questions.count
    e.w.asker.turns = [.hold]
    _ = await e.w.send(e.chat, "A last quokka"); await until { e.w.asker.isOpen }
    same(await e.w.ask("delete", ["chat": e.chat], click: false)["removed"] as? Bool, true, "erased"); same(e.w.desk.questions.count, asked, "without a question")
    e.w.asker.say(.text("quokka")); await seconds(0.02); e.w.pass(5)
    same(gone, [e.chat], "its window hears of it"); check(e.w.main.outlet.chat == nil, "the page has no chat open"); e.untouched("erased"); same(Quokka.has(e.state()), [], "no word of it is left")
    e.w.desk.says = false
    same(await e.w.ask("delete", ["chat": e.normal])["removed"] as? Bool, false, "a normal chat still asks")

    // One in which nothing was written goes by itself when another chat is opened, and only then.
    let v = World(); await v.hello()
    let other = await v.chat(); await v.say(other, "Hello")
    func new() async -> String { let id = await v.ask("new", ["temporary": true])["id"] as? String ?? "?"; await v.open(id); return id }
    let empty = await new()
    same(await new(), empty, "the empty one is given back")
    _ = await v.ask("open", ["chat": NSNull()]); await v.hello()
    check(v.store.chat(empty) != nil, "another page of Capiz or a new start of this one does not end it")
    await v.open(empty); await v.open(other); v.pass(1); v.main.eat()
    check(v.store.chat(empty) == nil && !v.main.chats.contains(empty), "another chat does")
    for (what, make) in [("a draft", { id in _ = await v.ask("set", ["chat": id, "draft": "Half"]) }), ("a file", { id in _ = await v.file("notes.txt", in: id) }), ("a question", { id in await v.say(id, "Hi") })] as [(String, (String) async -> Void)] {
        let id = await new()
        await make(id); await v.open(other)
        check(v.store.chat(id)?.temporary == true, "\(what) keeps it")
        _ = await v.ask("delete", ["chat": id])
    }
    // Its window shows the chat itself, and an empty one goes with the window.
    let shown = await new()
    same(try? v.center.chatForWindow(shown), shown, "the same chat in both"); _ = await v.file("notes.txt", in: shown); same(try? v.center.chatForWindow(shown), shown, "also with a file")
    let lonely = await new(), page = await v.window(lonely)
    await v.open(other); check(v.store.chat(lonely) != nil, "open in the window")
    v.center.remove(page.outlet); check(v.store.chat(lonely) == nil, "gone with the window")
    let used = await new(), own = await v.window(used)
    await v.say(used, "Hi", from: own); await v.open(other); v.center.remove(own.outlet)
    check(v.store.chat(used) != nil, "one with a talk in it stays when its window closes")
    v.asker.turns = [.hold]
    _ = await v.send(used, "Go on"); await until { v.asker.isOpen }; v.asker.say(.text("Done"), .end("stop")); v.asker.end(); await v.idle(used)
    same(v.store.chat(used)?.unread, true, "its answer goes on while another chat is open")
}

/// What a view gets, without what a new start changes.
@MainActor private func whole(_ w: World, _ chat: String) -> String {
    var now = (try? w.center.snapshot(chat))?.json as? [String: Any] ?? [:]
    now["chat"] = (now["chat"] as? [String: Any])?.filter { !["updated", "unread", "phase"].contains($0.key) }
    now["live"] = nil
    return text(now)
}

/// "Keep this chat".
@MainActor func kept() async {
    let q = await Quokka("kept"), w = q.w
    await q.talk()
    let chat = q.chat, files = w.store.files(chat)
    w.asker.turns = [.hold]
    let last = await w.send(chat, "A long quokka story"); await until { w.asker.isOpen }
    w.asker.say(.text("Once")); await w.reach(chat, .writing)
    same(await w.ask("set", ["chat": chat, "temporary": false], click: false)["failed"] as? String, "need_click", "only by a click"); q.untouched("without a click")

    // While files are being copied in, its folder can't move.
    let gate = Task { @MainActor in _ = try? await w.center.take(chat) { await seconds(0.1); return ChatTaken(files: [], refused: []) } }
    await seconds(0.02)
    same(await w.ask("set", ["chat": chat, "temporary": false])["failed"] as? String, "not_now", "a file is on its way"); await gate.value

    let kept = await w.ask("set", ["chat": chat, "temporary": false, "pinned": true])
    same([kept["temporary"] as? Bool, kept["pinned"] as? Bool], [false, true], "kept, and now it can be pinned"); w.equal(chat, "kept while it is written")
    check(!FileManager.default.fileExists(atPath: q.root.appendingPathComponent("chat/tmp.noindex/t-\(chat)").path), "its files have moved")
    w.asker.say(.text(" upon a time."), .end("stop")); w.asker.end(); await w.idle(chat); w.equal(chat, "the answer went on")
    same((await w.ask("find", ["text": "quokka enemies"])["hits"] as? [[String: Any]])?.first?["chat"] as? String, chat, "now the search finds it")

    // After a new start it is all there.
    let now = whole(w, chat), next = World(Quokka.store(q.root))
    await next.hello(); await next.open(chat)
    same(whole(next, chat), now, "after a new start"); same(next.answer(last.answer, chat).text, "Once upon a time.", "with the last answer")
    let source = next.store.sources(chat)[0]
    same([source.title, next.store.webText(1, chat: chat) ?? ""], ["Quokkas", "A page about quokkas."], "the page that was read"); same(source.pictures?.count, 2, "its pictures")
    same(await next.ask("web.picture", ["chat": chat, "n": 1, "k": 1])["base64"] as? String, Data("quokka a".utf8).base64EncodedString(), "and they can be shown")
    for file in files { same(try? String(contentsOf: next.store.folder(chat)!.appendingPathComponent("files/\(file.id)/\(file.name)"), encoding: .utf8), "quokka in \(file.name)", file.name) }
    same(next.store.versions(next.store.path(chat, to: nil)[1].id, chat: chat).of, 2, "the versions")
    next.desk.says = false; same(await next.ask("delete", ["chat": chat])["removed"] as? Bool, false, "it asks before it is deleted, as every chat")

    // The disk is full: it says so, stays what it was, and nothing else of the change counts.
    let v = World(), fake = v.store as! FakeStore; await v.hello()
    let held = await v.ask("new", ["temporary": true])["id"] as? String ?? "?"
    await v.open(held); await v.say(held, "Hello")
    let before = whole(v, held)
    fake.full = .no_space
    same(await v.ask("set", ["chat": held, "temporary": false, "pinned": true, "title": "New"])["failed"] as? String, "no_space", "it says what is wrong")
    same(whole(v, held), before, "and is as before"); await v.say(held, "It goes on"); same(v.store.path(held, to: nil).last?.end, .done, "a full disk does not matter to it")
    fake.full = nil
    same(await v.ask("set", ["chat": held, "temporary": false])["temporary"] as? Bool, false, "with room again"); v.equal(held, "kept later")
}
