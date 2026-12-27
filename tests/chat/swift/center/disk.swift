import Foundation

/// With the real store: whole chats, the end of Capiz, a crash at three moments, and the rights of the files (threat 17).
@MainActor func disk() async {
    let key = "canary-key-of-the-test", root = Kit.work.appendingPathComponent("data")
    func store(_ data: URL) -> ChatStore { ChatStore(data: data, withoutKey: { $0.replacingOccurrences(of: key, with: "[key]") }) }
    /// What a program would find that starts after this one was killed now.
    func killed(_ name: String) -> ChatStore {
        let copy = Kit.work.appendingPathComponent(name)
        try! FileManager.default.copyItem(at: root, to: copy)
        return store(copy)
    }
    try! FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let w = World(store(root))
    await w.hello()
    let chat = await w.chat(web: true)
    w.asker.turns = [FakeAsker.call(search("rules")), FakeAsker.call(openPage(1)), .say([.text("One month [w1]."), .end("stop"), .usage(prompt: 5, answer: 5)])]
    await w.say(chat, "What does the law say?"); w.equal(chat, "on the disk")
    let file = await w.file("lease.pdf", in: chat)
    let two = await w.say(chat, "And the lease?", ["files": [["id": file]]]); w.equal(chat, "with a file on the disk")
    _ = await w.ask("again", ["chat": chat, "message": two.answer, "how": "more"]); await w.idle(chat); w.equal(chat, "another version on the disk")

    w.asker.turns = [.hold]
    let ids = await w.send(chat, "Tell me more")
    await until { w.asker.isOpen }
    let early = killed("early").message(ids.answer, chat: chat)
    same([early?.end?.rawValue, early?.text], ["closed", ""], "killed before the first piece")
    w.asker.say(.thinking("Hm"), .text("Half with \(key)")); await w.reach(chat, .writing)
    w.pass(2.1)
    let half = killed("half"), found = half.message(ids.answer, chat: chat)
    same([found?.end?.rawValue, found?.text], ["closed", "Half with [key]"], "killed while it writes")
    w.asker.say(.end("length")); w.asker.end(); await w.idle(chat)

    // The next start goes on with it, and is killed too
    let next = World(half)
    await next.hello(); await next.open(chat); next.equal(chat, "after a crash")
    next.asker.turns = [.hold]
    _ = await next.ask("more", ["chat": chat, "message": ids.answer]); await until { next.asker.isOpen }
    next.asker.say(.text(" and more")); await next.reach(chat, .writing); next.pass(2.1)
    let copy = Kit.work.appendingPathComponent("third")
    try! FileManager.default.copyItem(at: Kit.work.appendingPathComponent("half"), to: copy)
    same(store(copy).message(ids.answer, chat: chat)?.text, "Half with [key] and more", "killed while it goes on")

    // Capiz ends
    next.voice.state.listening = chat
    next.center.endAll()
    same([next.answer(ids.answer, chat).end?.rawValue, next.answer(ids.answer, chat).text], ["closed", "Half with [key] and more"], "ended")
    check(next.center.runs.isEmpty && next.voice.state.listening == nil, "nothing runs, nobody listens")
    let after = store(Kit.work.appendingPathComponent("half"))
    same(after.message(ids.answer, chat: chat)?.text, "Half with [key] and more", "and it is on the disk")

    var wrong: [String] = [], count = 0
    for path in try! FileManager.default.subpathsOfDirectory(atPath: root.path) {
        let url = root.appendingPathComponent(path)
        var st = stat()
        guard lstat(url.path, &st) == 0 else { continue }
        count += 1
        if st.st_mode & 0o777 != (st.st_mode & S_IFMT == S_IFDIR ? 0o700 : 0o600) { wrong.append("\(String(st.st_mode & 0o777, radix: 8)) \(url.lastPathComponent)") }
        if st.st_mode & S_IFMT == S_IFREG, let data = try? Data(contentsOf: url), data.range(of: Data(key.utf8)) != nil { wrong.append("the key in \(url.lastPathComponent)") }
    }
    same(wrong, [], "rights and the key"); check(count > 8, "\(count) files looked at")
    same(await w.ask("delete", ["chat": chat])["removed"] as? Bool, true, "deleted")
    check(!FileManager.default.fileExists(atPath: root.appendingPathComponent("chat/chats/\(chat)").path), "its folder is gone")
}
