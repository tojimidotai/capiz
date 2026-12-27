import Foundation

/// A temporary chat with a file, the web, pictures and versions: once erased, once kept. Nothing of it is written down before that but the copies of its files.
@MainActor func temporary(_ capiz: Capiz, _ server: StandIn) async {
    let word = "narwhal", home = capiz.store.folder, chats = home.appendingPathComponent("chats"), manager = FileManager.default
    /// All files of Chat that name the word, and all that belong to this chat.
    func traces(_ chat: String) -> [String] {
        (manager.enumerator(at: home, includingPropertiesForKeys: nil)?.allObjects as? [URL] ?? []).filter { file in
            !file.path.contains("/cache.noindex/") && (file.path.contains(chat) || (try? Data(contentsOf: file)).map { String(decoding: $0, as: UTF8.self).lowercased().contains(word) } == true)
        }.map { String($0.path.dropFirst(home.path.count + 1)) }
    }
    func talk() async -> (chat: String, file: String, answer: ChatMessage) {
        let chat = await capiz.chat(["temporary": true, "web": true]), file = await capiz.read("lease.pdf", in: chat)
        server.play("web-pictures")
        let answer = await capiz.say(chat, "What does a narwhal need in its kitchen?", ["files": [["id": file.id]]])
        same(answer.steps?.map(\.state), [.done, .done], "it searches and reads"); same(capiz.store.sources(chat).first?.pictures?.count, 3, "with pictures")
        server.play([Turn.say("A narwhal needs [d1 p4].")])
        _ = await capiz.ask("again", ["chat": chat, "message": answer.id, "how": "shorter"])
        await capiz.ends(chat, "another version of a temporary answer")
        return (chat, file.id, answer)
    }

    let logged = Log.lines.count, first = await talk()
    check(capiz.main.info["temporary"] as? Bool == true && capiz.main.chats.contains(first.chat), "the page knows what it is")
    let own = "tmp.noindex/t-\(first.chat)"
    check(!traces(first.chat).isEmpty && traces(first.chat).allSatisfy { $0 == own || $0.hasPrefix(own + "/files") }, "on the disk are only its files: \(traces(first.chat))")
    same((await capiz.ask("find", ["text": word])["hits"] as? [Any])?.count, 0, "the search does not find it"); same(await capiz.ask("set", ["chat": first.chat, "pinned": true])["failed"] as? String, "not_now", "nor can it be pinned")
    same(await capiz.ask("link", ["chat": first.chat, "url": "https://narwhal.example/x"])["opened"] as? Bool, true, "a link of it opens"); check(calls.contains("desk.openLink quiet") && !calls.contains("desk.openLink"), "and the opener keeps its address out of the log")
    let questions = capiz.desk.questions.count
    same(await capiz.ask("delete", ["chat": first.chat], click: false)["removed"] as? Bool, true, "erased"); same(capiz.desk.questions.count, questions, "without a question")
    same(traces(first.chat), [], "and nothing is left"); await capiz.quiet(); check(!capiz.main.chats.contains(first.chat), "nor in the list")

    // "Keep this chat": from then on it is one like all others, and `restart` compares it after a new start.
    let second = await talk(), before = capiz.store.path(second.chat, to: nil)
    same(await capiz.ask("set", ["chat": second.chat, "temporary": false], click: false)["failed"] as? String, "need_click", "only the owner keeps it")
    same(await capiz.ask("set", ["chat": second.chat, "temporary": false])["temporary"] as? Bool, false, "kept"); await capiz.equal(second.chat, "kept")
    check(!manager.fileExists(atPath: home.appendingPathComponent("tmp.noindex/t-\(second.chat)").path) && manager.fileExists(atPath: chats.appendingPathComponent("\(second.chat)/web/1-1.jpg").path), "its files are where those of every chat are")
    same(capiz.store.path(second.chat, to: nil), before, "with all that was said"); same(capiz.store.versions(second.answer.id, chat: second.chat).of, 2, "and both answers")
    let page = await capiz.ask("file.page", ["chat": second.chat, "file": second.file, "page": 4, "near": "The Tenant pays a security deposit of $5,200"])
    check(page["passage"] is [Int], "its file can be read: \(page["failed"] ?? "")")
    same((await capiz.ask("find", ["text": word])["hits"] as? [[String: Any]])?.first?["chat"] as? String, second.chat, "now the search finds it")
    server.play("normal")
    same(await capiz.say(second.chat, "Thanks").end, .done, "and it goes on")
    check(!Log.lines.dropFirst(logged).contains { $0.lowercased().contains(word) || $0.contains(first.chat) }, "the log knows nothing of either")
}

/// The data folder of somebody who used a version before 0.3.0, with assistants and with a chat that ended at a question before a search.
@MainActor func older(_ server: StandIn, _ web: StandIn) async {
    let data = Kit.work.appendingPathComponent("old"), manager = FileManager.default
    try! manager.createDirectory(at: data, withIntermediateDirectories: true)
    try! manager.copyItem(at: Kit.contract.appendingPathComponent("old/chat"), to: data.appendingPathComponent("chat"))
    for path in try! manager.subpathsOfDirectory(atPath: data.path) {                                   // the rights that Capiz gives them
        let file = data.appendingPathComponent(path)
        chmod(file.path, file.hasDirectoryPath ? 0o700 : 0o600)
    }
    var capiz = Capiz(data: data, web: web)
    check(capiz.code.setKey(key), "the key")
    await capiz.hello()
    await until(5) { capiz.link.state.state == .ready }
    let hello = await capiz.ask("hello")
    same(Set((hello["chats"] as? [[String: Any]] ?? []).compactMap { $0["title"] as? String }), Set(capiz.store.chats.map(\.title)), "both chats are in the list")
    same(capiz.store.chats.count, 2, "two chats"); check(!text(hello).contains("assistant") && !text(hello).contains("askWeb"), "and nobody speaks of assistants")
    for chat in capiz.store.chats.map(\.id) { await capiz.open(chat); await capiz.equal(chat, "an old chat"); check(!text(capiz.main.info).contains("ssistant"), "nor in the chat") }
    guard let sky = capiz.store.chats.first(where: { $0.title == "Why the sky is blue" })?.id else { return check(false, "the first one is gone") }
    server.play("normal")
    await capiz.open(sky)
    same(await capiz.say(sky, "And at sunset?").end, .done, "it goes on")
    let body = server.asked.last, system = words(body, role: "system")
    check(words(body).contains("Why is the sky blue?") && !system.isEmpty && !system.contains("Explainer"), "with its old questions, and with Capiz's own rules alone")
    let before = capiz.store.chats.map { capiz.store.path($0.id, to: nil).map(\.text) }
    capiz.quit()
    capiz = Capiz(data: data, web: web)
    same(capiz.store.chats.map { capiz.store.path($0.id, to: nil).map(\.text) }, before, "and all of it is there after a new start")
    capiz.quit()
}
