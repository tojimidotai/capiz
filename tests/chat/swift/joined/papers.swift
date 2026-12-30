import Foundation

/// A PDF from the panel to a mark, its passage and its picture. And what must not get in.
@MainActor func papers(_ capiz: Capiz, _ server: StandIn) async {
    let chat = await capiz.chat(), file = await capiz.read("lease.pdf", in: chat)
    same([file.pages, file.done, file.noText, file.n], [24, 24, 0, 1], "the lease")
    await capiz.equal(chat, "a file that was read")
    // With a rotated page: the marks have to be right there too.
    server.play([Turn.say("The Tenant pays a security deposit of $5200 [d1 p4]. Later it is more [d1 p99] [d2 p1] [w1].")])
    let answer = await capiz.say(chat, "How high is the deposit on page 4?", ["files": [["id": file.id]]])
    same(answer.given?.map { [$0.n, $0.from, $0.to] }, [[1, 1, 24]], "what oMLX got")
    let body = server.asked.last, sent = words(body, role: "user")
    check(sent.contains("$5200") && sent.contains("Studio Lease, page 24") && sent.contains("lease.pdf"), "the pages are in the request")
    check(!text(body ?? [:]).contains(files.path), "no path of this Mac in it")

    let found = await capiz.ask("file.page", ["chat": chat, "file": file.id, "page": 4, "near": "The Tenant pays a security deposit of $5,200"])
    let words = found["text"] as? String ?? "", span = found["passage"] as? [Int] ?? []
    guard span.count == 2 else { return check(false, "no passage: \(found)") }
    check((words as NSString).substring(with: NSRange(location: span[0], length: span[1])).contains("$5200"), "the passage")
    let picture = await capiz.ask("file.picture", ["chat": chat, "file": file.id, "page": 4, "passage": span])
    let marks = picture["marks"] as? [Any] ?? []
    check((picture["w"] as? Int ?? 0) > 900 && !marks.isEmpty, "the page with the passage marked: \(marks)")
    _ = await capiz.ask("copy", ["chat": chat, "message": answer.id])
    same(capiz.desk.copied.last, "The Tenant pays a security deposit of $5200 (lease, p. 4). Later it is more (source not found) (source not found) (source not found).", "marks as words")

    // The next question finds the same beginning
    server.play("normal")
    await capiz.say(chat, "Thanks")
    goesOn(body, server.asked.last, "a chat with a file")

    // A picture
    let photo = await capiz.read("photo.jpg", in: chat)
    same(photo.kind, .picture, "a picture")
    await capiz.say(chat, "What is on it?", ["files": [["id": photo.id]]])
    check(text(server.asked.last ?? [:]).contains("data:image/jpeg;base64,"), "the picture is in the request")
    let small = await capiz.ask("file.picture", ["chat": chat, "file": photo.id, "small": true])
    check((small["w"] as? Int ?? 9_999) <= ChatLimit.smallSide, "a small one for the page: \(small["w"] ?? "none")")

    // Keys, also Capiz's own, and what is hostile
    try? Data("made-up".utf8).write(to: capiz.store.folder.appendingPathComponent("tavily.key"))
    defer { try? FileManager.default.removeItem(at: capiz.store.folder.appendingPathComponent("tavily.key")) }
    capiz.desk.files = [files.appendingPathComponent(".env"), files.appendingPathComponent("server.key"), capiz.code.folder.appendingPathComponent("omlx.key"), capiz.store.folder.appendingPathComponent("tavily.key"),
                        capiz.code.folder.appendingPathComponent("prefs.json")]
    let count = capiz.store.files(chat).count, secrets = await capiz.ask("file.pick", ["chat": chat])
    same((secrets["files"] as? [Any])?.count, 0, "no key is taken"); same((secrets["refused"] as? [Any])?.count, 5, "each one is named: \(secrets)")
    same(capiz.store.files(chat).count, count, "nothing is stored")
    let bomb = await capiz.pick(["bomb.pdf"], in: chat).files.first?["id"] as? String ?? "?"
    await until(10) { capiz.store.files(chat).first { $0.id == bomb }?.state != .reading }
    check([.file_heavy, .file_broken].contains(capiz.store.files(chat).first { $0.id == bomb }?.error), "a PDF that wants all the memory")
    same(await capiz.ask("send", ["chat": chat, "text": "x", "files": [["id": bomb]]])["failed"] as? String, "bad_request", "it can't be sent")
    same(await capiz.ask("file.remove", ["chat": chat, "file": bomb])["removed"] as? Bool, true, "it can be removed")
    capiz.main.without(file: bomb)
    await capiz.equal(chat, "after the files")
}

/// The disk gets full while a question waits for its file, and has room again later. Nobody may wait for ever, and "Try again" has to work.
@MainActor func full(_ capiz: Capiz, _ server: StandIn) async {
    signal(SIGXFSZ, SIG_IGN)
    var old = rlimit()
    getrlimit(RLIMIT_FSIZE, &old)
    // A write may have so many bytes: nothing at all, or the short text of a file but not the list of files after it.
    for (what, room, name, words) in [("the text has no room", 0, "long.pdf", "Chapter 1, part 1"), ("the list of files has no room", 500, "notes.txt", "Second line with")] {
        let other = await capiz.chat()
        // Two long ones first: the one of the question waits behind them, so the disk is surely full when its turn comes.
        _ = await capiz.pick(["long.pdf", "long.pdf"], in: other)
        let chat = await capiz.chat(), taken = await capiz.pick(Array(repeating: "blanks.txt", count: 4) + [name], in: chat), file = taken.files.last?["id"] as? String ?? "?"
        server.play("normal")
        let ids = await capiz.send(chat, "What is in it?", ["files": [["id": file]]]), asked = server.asked.count
        var small = old
        small.rlim_cur = rlim_t(room)
        setrlimit(RLIMIT_FSIZE, &small)
        let ended = await until(12) { capiz.center.runs[chat] == nil }, state = capiz.store.files(chat).first { $0.id == file }
        await until(5) { !capiz.store.files(other).contains { $0.state == .reading } }
        setrlimit(RLIMIT_FSIZE, &old)
        check(ended, "\(what): the question does not wait for ever: \(capiz.phase(chat).rawValue)")
        same([state?.state.rawValue, state?.error?.rawValue], ["failed", "no_space"], "\(what): the file")
        same(server.asked.count, asked, "\(what): nothing was asked without it")
        // Room again: the same question once more.
        let again = await capiz.ask("again", ["chat": chat, "message": ids.answer, "how": "same"])["answer"] as? String ?? "?"
        await capiz.ends(chat, "\(what): again")
        let answer = capiz.answer(again, chat)
        same(answer.end, .done, "\(what): then it is answered: \(answer.error?.rawValue ?? "no error")")
        check(text(server.asked.last ?? [:]).contains(words), "\(what): with the text of the file")
        same(capiz.store.files(chat).first { $0.id == file }?.state, .ready, "\(what): and the file is read"); await capiz.equal(chat, what)
        for chat in [chat, other] { _ = await capiz.ask("delete", ["chat": chat]) }
    }
}

/// The two other ways in: the pasteboard, and a drop of files that another app wrote for us only for this moment, as `setUpChat` hands them over.
@MainActor func arriving(_ capiz: Capiz, _ server: StandIn) async {
    let chat = await capiz.chat(), photo = try! Data(contentsOf: files.appendingPathComponent("photo.jpg"))
    let pasted = await capiz.ask("file.paste", ["chat": chat, "mime": "image/jpeg", "base64": photo.base64EncodedString()])
    let picture = (pasted["files"] as? [[String: Any]])?.first?["id"] as? String ?? "?"
    same(await capiz.ask("file.paste", ["chat": chat, "mime": "image/jpeg", "base64": photo.base64EncodedString()], click: false)["failed"] as? String, "need_click", "nobody is there to paste")

    let received = Kit.work.appendingPathComponent("received"), manager = FileManager.default
    try! manager.createDirectory(at: received, withIntermediateDirectories: true)
    for name in ["lease.pdf", ".env"] { try! manager.copyItem(at: files.appendingPathComponent(name), to: received.appendingPathComponent(name)) }
    await capiz.center.drop(["lease.pdf", ".env"].map(received.appendingPathComponent), refused: [ChatRefusal(name: "promised.pdf", code: .file_place)], on: capiz.main.outlet)
    try! manager.removeItem(at: received)
    await until(15) { capiz.store.files(chat).count == 2 && capiz.store.files(chat).allSatisfy { $0.state != .reading } }
    let there = capiz.store.files(chat)
    same(there.map(\.kind), [.picture, .pdf], "both were taken"); same(there.map(\.state), [.ready, .ready], "and read, though the received ones are gone")
    await capiz.quiet()
    let told = capiz.main.outlet.batches.flatMap { $0["events"] as? [[String: Any]] ?? [] }.last { $0["t"] as? String == "refused" && $0["chat"] as? String == chat }
    same((told?["files"] as? [[String: Any]])?.compactMap { $0["code"] as? String }, ["file_place", "file_secret"], "the page hears what was not taken")
    server.play([Turn.say("A lease and a picture.")])
    await capiz.say(chat, "What are these?", ["files": there.map { ["id": $0.id] }])
    let body = server.asked.last ?? [:]
    check(there.first?.id == picture && text(body).contains("data:image/jpeg;base64,") && text(body).contains("Studio Lease, page 24"), "both are in the request")
}

/// Pages without letters. Begins early and is looked at late: the first time after a change macOS needs half a minute for it.
@MainActor func scan(_ capiz: Capiz) async -> (chat: String, file: String) {
    let kept = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().appendingPathComponent("cache.noindex"), cache = capiz.store.folder.appendingPathComponent("cache.noindex")
    if FileManager.default.fileExists(atPath: kept.path) { try? FileManager.default.removeItem(at: cache); try? FileManager.default.moveItem(at: kept, to: cache) }
    let chat = await capiz.chat()
    return (chat, await capiz.pick(["scan.pdf"], in: chat).files.first?["id"] as? String ?? "?")
}
@MainActor func scanned(_ capiz: Capiz, _ server: StandIn, _ scan: (chat: String, file: String)) async {
    // Asked while it is still being read, or after: the question waits for the file.
    await capiz.open(scan.chat)
    server.play([Turn.say("It is receipt 4101 [d1 p1].")])
    let ids = await capiz.send(scan.chat, "Which number does the receipt have?", ["files": [["id": scan.file]]])
    await until(45) { capiz.center.runs[scan.chat] == nil }
    await capiz.ends(scan.chat, "a scan")
    let file = capiz.store.files(scan.chat).first
    same([file?.pages, file?.noText], [3, 0], "a scan: \(file?.error?.rawValue ?? "read")"); same(capiz.answer(ids.answer, scan.chat).end, .done, "answered")
    check(words(server.asked.last).contains("4101"), "what stood in the picture is in the request")
}
/// For the next run, see `scan`.
@MainActor func keepCache(_ capiz: Capiz) {
    let kept = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().appendingPathComponent("cache.noindex")
    try? FileManager.default.removeItem(at: kept)
    try? FileManager.default.moveItem(at: capiz.store.folder.appendingPathComponent("cache.noindex"), to: kept)
}
