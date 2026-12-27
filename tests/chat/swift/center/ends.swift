import Foundation

/// What must not be lost at an end: an answer that a full disk held back, words and files of a small window, and a file that is removed while a question goes out.
@MainActor func ends() async {
    let w = World(), fake = w.store as! FakeStore
    await w.hello()
    let chat = await w.chat()
    w.asker.turns = [.hold]
    let ids = await w.send(chat, "Tell me everything")
    await until { w.asker.isOpen }
    w.asker.say(.text("All of it")); await w.reach(chat, .writing)
    fake.full = .no_space
    w.asker.say(.end("stop")); w.asker.end(); await w.idle(chat)
    check(w.center.unsaved[chat]?.text == "All of it", "a full disk: the answer is kept in memory")
    fake.full = nil
    w.center.endAll()
    same([w.answer(ids.answer, chat).text, w.answer(ids.answer, chat).end?.rawValue], ["All of it", "error"], "there is room again when Capiz ends: it is stored, with its note about the disk")
    check(w.center.unsaved.isEmpty && fake.runningNow[chat] == nil, "and nothing waits any more")

    // Small windows: an empty one leaves nothing, words and files go on in the main page
    let v = World(); await v.hello()
    func open() async -> (String, Page) { let id = try! v.center.newChat(window: true).id; return (id, await v.window(id)) }
    let (first, own) = await open()
    v.center.remove(own.outlet)
    check(v.store.chat(first) == nil, "an empty window leaves nothing")
    let blank = await v.ask("new")["id"] as? String
    let (second, two) = await open()
    _ = await v.ask("set", ["draft": "Half a question"], from: two)
    check(second != blank, "a window has its own chat")
    v.center.remove(two.outlet); v.pass(1)
    check(text(v.main.outlet.batches).contains(second), "the main page hears of it")
    same(await v.ask("new")["id"] as? String, second, "\"New chat\" shows it, although there is an empty one")
    same((await v.ask("open", ["chat": second]))["draft"] as? String, "Half a question", "with its words")
    await v.say(second, "Now it is a whole one")
    same(await v.ask("new")["id"] as? String, blank, "then the empty one is next")
    let (third, three) = await open()
    _ = await v.ask("set", ["draft": "  \n"], from: three)
    await v.center.drop([URL(fileURLWithPath: "/papers/lease.pdf")], on: three.outlet)
    v.center.remove(three.outlet)
    same(await v.ask("new")["id"] as? String, third, "a file alone counts too")
    same(v.store.files(third).count, 1, "and is still there")

    // The same after a new start, on the disk
    let root = Kit.work.appendingPathComponent("ends")
    try! FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    func store() -> ChatStore { ChatStore(data: root, withoutKey: { $0 }) }
    let before = store()
    var words = try! before.create(window: true).get(), spaces = try! before.create(window: true).get(), filed = try! before.create(window: true).get()
    words.draft = "Half a question"; spaces.draft = " \n"
    same([before.save(words)?.code, before.save(spaces)?.code], [nil, nil], "stored")
    let file = ChatFile(id: "00000000-0000-4000-8000-00000000000a", chat: filed.id, n: 0, name: "lease.pdf", kind: .pdf, size: 1_000, state: .ready)
    check(before.save(file) != nil, "a file in it"); filed = before.chat(filed.id)!
    let after = store()
    same([after.chat(words.id)?.draft, after.chat(words.id)?.window.description, after.chat(filed.id)?.window.description], ["Half a question", "false", "false"], "Capiz ended: what was not sent goes on in the main page")
    check(after.chat(spaces.id) == nil, "and an empty one is gone")
    let one = try! after.create(window: false).get().id
    check([words.id, filed.id].contains(one), "\"New chat\" gives one of them")

    // A file is removed and the question goes out in the same moment
    let r = World(); await r.hello()
    let race = await r.chat(), lease = await r.file("lease.pdf", in: race)
    var sent: [String: Any] = [:]
    r.reader.beforeRemove = { sent = await r.ask("send", ["chat": race, "text": "What about it?", "files": [["id": lease]]]) }
    let removed = await r.ask("file.remove", ["chat": race, "file": lease])
    check(removed["failed"] == nil, "it is removed")
    check(sent["failed"] != nil && r.store.path(race, to: nil).isEmpty, "and the question is refused, not sent without its file: \(sent)")
    check(r.store.files(race).isEmpty, "nothing is left of it")

    // The last news of a file that is removed while it is read must not come after the answer: the page would show it again
    let q = World(); await q.hello()
    let busy = await q.chat(), long = await q.file("lease.pdf", in: busy)
    q.pass(1); q.main.eat()
    for at in 1...2 {
        guard var file = q.store.files(busy).first(where: { $0.id == long }) else { return check(false, "no file") }
        (file.state, file.pages, file.done) = (.reading, 300, at * 100)
        if let kept = q.store.save(file) { q.reader.onChange?(kept) }
    }
    same((await q.ask("file.remove", ["chat": busy, "file": long]))["removed"] as? Bool, true, "removed while it is read")
    q.main.without(file: long)
    q.equal(busy, "a file removed while it is read")
}
