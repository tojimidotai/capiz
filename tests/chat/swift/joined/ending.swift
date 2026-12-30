import Foundation

/// Everything that the pages of all chats show, without what belongs to the moment.
@MainActor private func whole(_ capiz: Capiz) -> [String: String] {
    Dictionary(uniqueKeysWithValues: capiz.store.chats.map { chat in
        var now = (try? capiz.center.snapshot(chat.id))?.json as? [String: Any] ?? [:]
        now["live"] = nil
        return (chat.id, text(now))
    })
}

/// Capiz is quit and started again: every chat is as it was, and oMLX gets the same beginning.
@MainActor func restart(_ old: Capiz, _ data: URL, _ server: StandIn, _ web: StandIn) async -> Capiz {
    server.play("normal")
    let chat = await old.chat()
    await old.say(chat, "Remember this")
    let body = server.asked.last
    let temporary = await old.chat(["temporary": true])
    await old.say(temporary, "Not for long")
    let running = await { () -> (String, String) in
        server.play([Turn.long])
        let id = await old.chat(); let ids = await old.send(id, "Is cut off by the end"); await old.writes(id)
        return (id, ids.answer)
    }()
    old.quit()
    check(old.store.chat(temporary) == nil, "a temporary chat ends with Capiz")
    same(old.answer(running.1, running.0).end, .closed, "an answer that ran is stored at the end")
    let before = whole(old), chats = old.store.chats.map(\.id), prefs = old.store.prefs
    let new = Capiz(data: data, web: web)
    same(new.store.chats.map(\.id), chats, "the list"); same(new.store.prefs, prefs, "the settings")
    // What oMLX can do is not known yet right after the start; the room of a chat depends on it.
    await new.hello()
    same(await until(5) { new.link.state.state == .ready }, true, "oMLX is found by itself, with the key that was kept")
    let after = whole(new)
    for id in chats { same(after[id], before[id], "the chat “\(old.store.chat(id)?.title ?? "")”") }
    server.play("normal")
    await new.open(chat); await new.say(chat, "Do you remember?")
    goesOn(body, server.asked.last, "after a new start")
    await new.open(running.0)
    same(await new.ask("more", ["chat": running.0, "message": running.1])["answer"] as? String, running.1, "the answer that was cut off can go on")
    await new.ends(running.0, "gone on after the start")
    return new
}

/// Another Capiz, in a process of its own, is killed while it writes. `main.swift` starts it with `victim`.
@MainActor func crash(_ server: StandIn, _ web: StandIn) async {
    let data = Kit.work.appendingPathComponent("crash"), process = Process()
    server.play([Turn.long])
    process.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
    process.arguments = ["victim", files.path, data.path, "\(server.pid)", "\(server.port)"]
    try! process.run()
    defer { if process.isRunning { kill(process.processIdentifier, SIGKILL) } }
    let chats = data.appendingPathComponent("chat/chats")
    var text = ""
    await until(15) {
        let chat = (try? FileManager.default.contentsOfDirectory(atPath: chats.path))?.first ?? "none"
        text = (try? String(contentsOf: chats.appendingPathComponent("\(chat)/running.json"), encoding: .utf8)) ?? ""
        return text.contains("word word")
    }
    check(text.contains("word word"), "it wrote something down")
    let work = data.appendingPathComponent("chat/tmp.noindex")
    check((try? FileManager.default.contentsOfDirectory(atPath: work.path))?.contains { $0.hasPrefix("t-") } == true, "the file of a temporary chat lies there")
    let closed = server.events("closed").count
    kill(process.processIdentifier, SIGKILL)
    process.waitUntilExit()
    check(await until(2) { server.events("closed").count > closed }, "oMLX notices")
    let capiz = Capiz(data: data, web: web)
    await capiz.hello()
    guard let chat = capiz.store.chats.first else { return check(false, "the chat is gone") }
    same(capiz.store.chats.count, 1, "the temporary one is gone"); same((try? FileManager.default.contentsOfDirectory(atPath: work.path)) ?? [], [], "with its file")
    let last = capiz.store.path(chat.id, to: nil).last
    check(last?.end == .closed && last?.text.hasPrefix("word word") == true && capiz.store.path(chat.id, to: nil).first?.text == "Write until you are killed", "the question and what was written are there: \(last?.end?.rawValue ?? "-")")
    check(!FileManager.default.fileExists(atPath: chats.appendingPathComponent("\(chat.id)/running.json").path), "it is put in its place")
    await until(5) { capiz.link.state.state == .ready }
    server.play("normal")
    await capiz.open(chat.id); same(await capiz.say(chat.id, "Go on").end, .done, "and it goes on")
    capiz.quit()
}
@MainActor func victim() async {
    let arguments = CommandLine.arguments
    (Mac.app, Mac.port) = (Int32(arguments[4]), Int(arguments[5]) ?? 0)
    let capiz = Capiz(data: URL(fileURLWithPath: arguments[3], isDirectory: true), web: nil)
    check(capiz.code.setKey(key), "the key")
    await capiz.hello()
    await until(5) { capiz.link.state.state == .ready }
    _ = await capiz.read("notes.txt", in: await capiz.chat(["temporary": true]))
    let chat = await capiz.chat()
    _ = await capiz.send(chat, "Write until you are killed")
}

/// What is on the disk and in the log after all of it.
@MainActor func afterwards(_ said: String, _ data: [URL]) {
    let secrets = [key, searchKey, "canary"], own = getuid()
    check(!secrets.contains { said.contains($0) }, "the keys are in no answer and no event")
    var count = 0
    for folder in data {
        for case let file as URL in FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil) ?? .init() where !file.path.contains("/cache.noindex/") {
            var info = stat()
            guard lstat(file.path, &info) == 0 else { continue }
            count += 1
            let name = String(file.path.dropFirst(folder.path.count))
            if name.hasPrefix("/web-rules/") { continue }                       // WebKit makes these itself, in a folder that is closed
            check(info.st_mode & 0o077 == 0 && info.st_uid == own, "rights of \(name): \(String(info.st_mode & 0o777, radix: 8))")
            check(info.st_mode & S_IFMT != S_IFLNK, "a link: \(name)")
            if info.st_mode & S_IFMT == S_IFREG, !["/code/omlx.key", "/chat/tavily.key", "/chat/firecrawl.key"].contains(name), let bytes = try? Data(contentsOf: file) {
                check(!secrets.contains { bytes.range(of: Data($0.utf8)) != nil }, "the key is in \(name)")
            }
        }
        same((try? FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("chat/tmp.noindex").path)) ?? [], [], "tmp is empty")
    }
    check(count > 100, "looked at \(count) files")
    let log = Log.lines.joined(separator: "\n"), private_ = ["canary", "deposit", "lease", "receipt", ".example", "heron", "private title", "three and three", files.lastPathComponent + "/"]
    check(!Log.lines.isEmpty && !private_.contains { log.lowercased().contains($0) }, "the log has no words, names or addresses: \(Log.lines.filter { line in private_.contains { line.lowercased().contains($0) } })")
    print("  \(count) files, \(Log.lines.count) lines in the log")
}
