import AppKit

/// The real runner, and what went through it.
final class Watcher: CodeRunning {
    private let runner = CodeRunner(), lock = NSLock()
    private var noted: [(job: CodeJob, result: CodeJobResult, seconds: Double)] = []
    var runs: [(job: CodeJob, result: CodeJobResult, seconds: Double)] { lock.lock(); defer { lock.unlock() }; return noted }
    func run(_ job: CodeJob) async -> CodeJobResult {
        let start = ProcessInfo.processInfo.systemUptime, result = await runner.run(job)
        lock.withLock { noted.append((job, result, ProcessInfo.processInfo.systemUptime - start)) }
        return result
    }
}

private let own = URL(fileURLWithPath: CommandLine.arguments[0])
private var now: Double { ProcessInfo.processInfo.systemUptime }

/// The most memory that this program had, looked at all the time.
private final class Peak {
    private(set) var most = ChatReader.memory()
    init() { Thread.detachNewThread { [weak self] in while let self { self.most = max(self.most, ChatReader.memory()); usleep(5_000) } } }
}
private func children() -> Int {
    var pids = [pid_t](repeating: 0, count: 256)
    return Int(proc_listchildpids(getpid(), &pids, Int32(pids.count * 4)))
}

@MainActor private func words(_ rig: Rig, _ file: ChatFile, _ page: Int, _ near: String) -> String {
    let text = rig.docs.pages(file)[page - 1]
    return ChatPassage.find(near, in: text).map { (text as NSString).substring(with: NSRange(location: $0.lowerBound, length: $0.count)) } ?? ""
}

@MainActor func real() async {
    let watcher = Watcher(), rig = Rig(watcher, app: own), peak = Peak(), start = peak.most
    let port = Int((try? String(contentsOf: files.appendingPathComponent(".port"), encoding: .utf8)) ?? "") ?? 0, listener = Listener(port: port)
    func file(_ name: String) -> URL { files.appendingPathComponent(name) }
    func read(_ name: String, _ limit: Double = 40) async -> ChatFile? { await rig.read([file(name)], limit).first }

    await helper(rig, listener)

    // PDF: pages, a table, columns, 300 pages.
    if let lease = await read("lease.pdf") {
        let texts = rig.docs.pages(lease)
        same([lease.pages, lease.done, lease.noText], [24, 24, 0], "lease"); same(lease.state, .ready, "lease"); same(lease.kind, .pdf, "lease")
        check(texts.indices.allSatisfy { texts[$0].contains("page \($0 + 1)\n") && texts[$0].contains("$\(5_050 + $0 * 50)") }, "each page has its own text")
        await places(rig, lease)
    } else { check(false, "lease.pdf was not read") }
    if let table = await read("table.pdf") {
        let text = rig.docs.pages(table)[0], rows = text.split(separator: "\n").map { $0.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
        check(MakeFiles.table.allSatisfy { rows.contains("\($0.0) \($0.1) \($0.2)") }, "each row of the table on its line: \(rows)")
        check(words(rig, table, 1, "The bathroom costs $960").contains("Bathroom") && !words(rig, table, 1, "The bathroom costs $960").contains("Kitchen"), "a row as passage")
    }
    if let columns = await read("columns.pdf") {
        let text = rig.docs.pages(columns)[0].split(whereSeparator: \.isWhitespace).joined(separator: " ")
        check(text.contains("In spring the gate is painted green and the first seeds are put into the ground by hand."), "the left column in one piece: \(text)")
        check(text.contains("In autumn the boats are lifted out and the ropes are hung up in the long shed to dry."), "the right column in one piece")
    }
    var before = now
    if let long = await read("long.pdf") {
        let time = now - before
        same([long.pages, long.done, long.noText], [300, 300, 0], "300 pages")
        check(rig.docs.pages(long).enumerated().allSatisfy { $1.contains("Chapter \($0 + 1), part 1") }, "each of the 300 pages is the right one")
        check(time < 6, "300 pages took \(time) s"); print("  300 pages: \(Int(time * 1000)) ms")
    }
    if let letters = await read("letters.pdf") {
        let text = rig.docs.pages(letters)[0]
        print("  letters: \(text.debugDescription)")
        check(text.contains("😀") && text.contains("$4,410") && text.contains("2,450"), "emoji and numbers: \(text)")
        check(text.precomposedStringWithCanonicalMapping.contains("Zoë"), "accents: \(text)")
        check("שלום עולם".split(separator: " ").allSatisfy { text.contains($0) }, "Hebrew letters in their order: \(text)")
    }
    same((await read("restricted.pdf")).map { rig.docs.pages($0).first?.contains("Everybody may read") }, true, "a PDF that only forbids copying")
    if let big = await read("bigpage.pdf") { check(rig.docs.pages(big)[0].utf16.count > 195_000, "a page of 200,000 letters: \(rig.docs.pages(big)[0].utf16.count)") }
    if let long = await read("toolong.pdf") {
        check(long.state == .ready && long.pages == 12 && long.done == 10, "more than two million letters: \(long.done) of \(long.pages)")
    }

    // What can't be read: the right words for it, quickly, and nothing is left running.
    let odd: [(String, ChatErrorCode?, Double)] = [("bomb.pdf", .file_heavy, 3), ("noise.pdf", .file_broken, 3), ("count.pdf", nil, 3), ("bomb.docx", .file_heavy, 3), ("circle.pdf", nil, 3), ("deep.pdf", nil, 3), ("half.pdf", nil, 3), ("half.docx", .file_broken, 3),
                                ("half.jpg", .file_broken, 3), ("half.png", .file_broken, 3), ("huge.png", nil, 6), ("locked.pdf", .file_locked, 3), ("nopages.pdf", .file_broken, 3), ("empty.txt", .file_empty, 3),
                                ("blanks.txt", .file_empty, 3), ("nothing.html", .file_empty, 3), ("deep.html", nil, 3), ("laughs.html", nil, 3), ("page.rtf", nil, 3)]
    for (name, code, limit) in odd {
        before = now
        let taken = await rig.docs.take([file(name)], chat: rig.chat), read = await rig.done(taken.files).first, time = now - before
        print("  \(name): \(read?.error?.rawValue ?? read?.state.rawValue ?? taken.refused.first?.code.rawValue ?? "?") in \(Int(time * 1000)) ms, \(read.map(rig.docs.pages)?.first?.utf16.count ?? 0) letters")
        if let code { same(read?.error, code, name) }
        check(time < limit, "\(name) took \(time) s")
    }
    await documents(rig, listener)
    await pictures(rig)
    await refused(rig)
    await web(rig, listener)
    let middle = peak.most
    await webPages(rig, files)
    await webPictures(rig, files)
    print("  Capiz itself: +\((middle - start) >> 20) MB before the web pictures, +\((peak.most - start) >> 20) MB behind them")
    await scans(rig)
    same(listener.count, 1, "connections, apart from the one of the test")
    print("  Capiz itself: +\((peak.most - start) >> 20) MB; helper: \(watcher.runs.count) runs, the shortest \(Int((watcher.runs.map(\.seconds).min() ?? 0) * 1000)) ms")
    check(peak.most - start < 100 << 20, "Capiz itself stays small: +\((peak.most - start) >> 20) MB")
    await until { children() == 0 }
    same(children(), 0, "no helper is left")
    // Nobody on this Mac can read names or words of files in the list of processes.
    let shown = watcher.runs.flatMap { $0.job.arguments.drop { $0 != ChatReader.argument } }
    check(shown.allSatisfy { Int($0) != nil || $0 == ChatReader.argument || ChatReader.Mode(rawValue: $0) != nil || $0.hasPrefix(rig.store.folder.path) }, "only a mode, a folder and numbers in the arguments")
    let names = (try? FileManager.default.contentsOfDirectory(atPath: files.path)) ?? []
    // The folder of this copy of Capiz can hold a word that is the name of a sample as well.
    let own = shown.map { $0.replacingOccurrences(of: rig.store.folder.path, with: "") }, told = names.filter { name in own.contains { $0.contains(name) } }
    check(told.isEmpty, "no name of a file in the arguments: \(told)")
    same((try? FileManager.default.contentsOfDirectory(atPath: rig.store.folder.appendingPathComponent("tmp.noindex").path)) ?? [], [], "tmp is empty again")
    rights(rig.store.folder)
}

/// Everything of the owner is private to him; what macOS compiled holds nothing of him, but its folder is closed too.
private func rights(_ folder: URL) {
    for case let url as URL in FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil) ?? .init() {
        if url.path.contains("/cache.noindex/") { continue }
        var info = stat()
        guard lstat(url.path, &info) == 0 else { continue }
        same(info.st_mode & 0o077, 0, "rights of \(url.lastPathComponent)")
    }
}

// MARK: - The helper itself (U1, threat 8)

@MainActor private func helper(_ rig: Rig, _ listener: Listener) async {
    let runner = CodeRunner(), folder = place(), victim = files.appendingPathComponent("lease.pdf")
    try! FileManager.default.copyItem(at: files.appendingPathComponent("notes.txt"), to: folder.appendingPathComponent("notes.txt"))
    func run(_ program: String, _ arguments: [String]) async -> CodeJobResult {
        await runner.run(CodeJob(program: URL(fileURLWithPath: program), arguments: arguments, folder: folder, environment: [:], byteLimit: 1 << 20, seconds: 10))
    }
    func text(_ result: CodeJobResult) -> String { String(decoding: result.output, as: UTF8.self) }
    let reads = [ChatReader.argument, "text", folder.path, "1", "1"]
    // Capiz's own program as helper, signed as Capiz is.
    var direct = await run(own.path, reads)
    same(direct.status, 0, "U1: the helper runs"); check(text(direct).hasPrefix("{\"start\":true}\n") && text(direct).hasSuffix("{\"end\":true}\n"), "U1: its answer: \(text(direct).prefix(300))")
    // Started by any other program it ends without a word.
    direct = await run("/bin/sh", ["-c", "\"$@\"; echo \"status $?\"", "sh", own.path] + reads)
    same(text(direct), "status 1\n", "another parent")
    for wrong in [[], ["text"], ["other", folder.path], ["text", "/nowhere", "1", "1"], ["draw", folder.path], ["scan", folder.path]] { let r = await run(own.path, [ChatReader.argument] + wrong); check(r.status != 0 && !text(r).contains("\"end\""), "wrong arguments \(wrong)") }

    // What a taken-over helper could do: the same program under the same rules tries it.
    let memory = shmget(IPC_PRIVATE, 4_096, IPC_CREAT | 0o600)
    check(memory >= 0, "memory that programs can share")
    defer { shmctl(memory, IPC_RMID, nil) }
    func attack(_ rules: [String]) async -> [String: String] {
        let said = text(await run(rules.isEmpty ? own.path : "/usr/bin/sandbox-exec", rules + (rules.isEmpty ? [] : [own.path]) + ["try", victim.path, "\(listener.port)", "\(memory)"]))
        var found: [String: String] = [:]
        for line in said.split(separator: "\n") { let pair = line.split(separator: " ").map(String.init); if pair.count == 2 { found[pair[0]] = pair[1] } }
        return found
    }
    let real = own.resolvingSymlinksInPath().path, tight = await attack(["-D", "APP=\(real)", "-D", "JOB=\(folder.path)", "-p", ChatDocs.tight])
    same(tight.count, 20, "everything was tried: \(tight)")
    for (what, could) in tight { same(could, "no", "tight rules: \(what)") }
    try? FileManager.default.removeItem(at: files.appendingPathComponent("written"))
    let free = await attack([])
    print("  without rules: \(free.filter { $0.value == "YES" }.keys.sorted())")
    for what in ["read", "list", "write", "connect", "com.apple.lsd.open", "start", "shm_open", "sem_open", "shmat", "route-socket", "system-socket", "IOHIDSystem"] { same(free[what], "YES", "without rules the same try works: \(what)") }
    try? FileManager.default.removeItem(at: files.appendingPathComponent("written"))
    let cache = Kit.work.appendingPathComponent("cache")
    let scan = await attack(["-D", "APP=\(real)", "-D", "CACHE=\(cache.path)", "-p", ChatDocs.forScans])
    for what in ["write", "connect", "start"] { same(scan[what], "no", "rules for scans: \(what)") }
    same(listener.count, 1, "the listener counts")
    await strangers()
}

/// A folder as Capiz makes one for its helper: it reads nowhere else.
private func place(_ id: String = UUID().uuidString.lowercased(), make: Bool = true) -> URL {
    let folder = Kit.work.appendingPathComponent("made/chat/tmp.noindex/\(id)")
    try! FileManager.default.createDirectory(at: make ? folder : folder.deletingLastPathComponent(), withIntermediateDirectories: true)
    return folder
}

/// Another program wants Capiz to read files for it, with the rights that macOS gave to Capiz. The check of the parent can be got around: a shell starts a
/// child that waits, and then turns itself into Capiz. So the folder and the files in it have to be Capiz's own.
@MainActor private func strangers() async {
    let manager = FileManager.default, word = "PRIVATE-OF-THE-OWNER", secrets = Kit.work.appendingPathComponent("Documents"), secret = secrets.appendingPathComponent("letter.txt")
    try! manager.createDirectory(at: secrets, withIntermediateDirectories: true)
    try! Data(word.utf8).write(to: secret)
    let real = place(), link = place(), hard = place(), linked = place(make: false), deep = Kit.work.appendingPathComponent("x/chat/tmp.noindex/not-an-id"), chat = Kit.work.appendingPathComponent("made/chat/chats/c-0000001/files/\(UUID().uuidString.lowercased())")
    try! Data(word.utf8).write(to: real.appendingPathComponent("letter.txt"))
    try! manager.createSymbolicLink(at: link.appendingPathComponent("letter.txt"), withDestinationURL: secret)
    try! manager.linkItem(at: secret, to: hard.appendingPathComponent("letter.txt"))
    try! manager.createSymbolicLink(at: linked, withDestinationURL: secrets)
    let short = Kit.work.appendingPathComponent("made/chat/tmp.noindex/t-c-0000000a/files/\(UUID().uuidString.lowercased())"), named = Kit.work.appendingPathComponent("made/chat/tmp.noindex/t-other/files/\(UUID().uuidString.lowercased())")
    let loose = short.deletingLastPathComponent().appendingPathComponent("not-an-id"), above = short.deletingLastPathComponent()
    for folder in [deep, chat, short, named, loose, above] { try! manager.createDirectory(at: folder, withIntermediateDirectories: true); try! Data(word.utf8).write(to: folder.appendingPathComponent("letter.txt")) }
    let trick = "( sleep 0.3; exec \"$1\" --capiz-reader \"$3\" \"$2\" 1 100 ) & exec \"$1\" wait"
    await withTaskGroup(of: Void.self) { group in
        for (what, folder, reads) in [("a folder of Capiz", real, true), ("any folder", secrets, false), ("a link in a folder of Capiz", link, false), ("a file with a second name", hard, false), ("a link instead of the folder", linked, false),
                                      ("a folder with another name", deep, false), ("a chat with another name", chat, false),
                                      ("a file of a temporary chat", short, true), ("a temporary chat with another name", named, false), ("something else in a temporary chat", loose, false), ("all files of a temporary chat", above, false)] {
            for mode in ["text", "web"] {
                group.addTask { @MainActor in
                    let result = await CodeRunner().run(CodeJob(program: URL(fileURLWithPath: "/bin/zsh"), arguments: ["-c", trick, "foreign", own.path, folder.path, mode], folder: Kit.work, environment: [:], byteLimit: 1 << 20, seconds: 10))
                    let said = String(decoding: result.output, as: UTF8.self)
                    // The first one shows that the way around the parent works. What it can read there is what Capiz put there.
                    same(said.contains(word), reads, "a foreign program, \(what), \(mode): \(said.prefix(200))")
                    same(result.status, 0, "\(what): the shell became Capiz")
                }
            }
        }
    }
    // The same without the trick: also Capiz itself reads through no link.
    for (what, folder) in [("a link", link), ("a second name", hard)] {
        let result = await CodeRunner().run(CodeJob(program: own, arguments: [ChatReader.argument, "text", folder.path, "1", "100"], folder: folder, environment: [:], byteLimit: 1 << 20, seconds: 10))
        check(result.status != 0 && !String(decoding: result.output, as: UTF8.self).contains(word), "Capiz itself, \(what)")
    }
}

// MARK: - Pages as pictures

@MainActor private func places(_ rig: Rig, _ lease: ChatFile) async {
    let texts = rig.docs.pages(lease)
    // 4, 5 and 6 are turned by 90, 180 and 270 degrees.
    for page in [1, 4, 5, 6] {
        let text = texts[page - 1], place = ChatPassage.find("On signing you pay a deposit of $\(5_000 + page * 50)", in: text)
        check(place.map { (text as NSString).substring(with: NSRange(location: $0.lowerBound, length: $0.count)).contains("security deposit") } ?? false, "passage on page \(page)")
        let before = now
        guard let image = try? await rig.docs.picture(lease, page: page, passage: place).get() else { check(false, "picture of page \(page)"); continue }
        if page == 1 { print("  a page as picture: \(Int((now - before) * 1000)) ms, \(image.base64.count / 1_366) KB") }
        same([image.w, image.h], page % 2 == 0 ? [1_100, 850] : [1_100, 1_424], "size of page \(page)")
        check((1...4).contains(image.marks.count), "marks on page \(page): \(image.marks.count)")
        // Under the marks there are dark letters, and beside the text there are none.
        guard let picture = Data(base64Encoded: image.base64).flatMap(NSBitmapImageRep.init(data:)) else { check(false, "JPEG"); continue }
        for mark in image.marks { check(dark(picture, mark) > 0.03, "letters under the mark on page \(page): \(dark(picture, mark)) \(mark)") }
        let covered = image.marks.reduce(0) { $0 + $1[2] * $1[3] }
        check(covered > 0.01 && covered < 0.1, "the marks cover \(covered)")
        // The rest of the page has the other lines, and no mark covers all of them.
        check(dark(picture, [0, 0, 1, 1]) < 0.05, "a page is mostly white")
    }
    var other = try? await rig.docs.picture(lease, page: 2, passage: nil).get()
    same(other?.marks, [], "no passage, no marks")
    other = try? await rig.docs.picture(lease, page: 24, passage: 0..<12).get()
    same(other?.marks.count, 1, "the last page")
    same((await rig.docs.picture(lease, page: 25, passage: nil)).failure, .not_now, "no such page"); same((await rig.docs.picture(lease, page: nil, passage: nil)).failure, .not_now, "a PDF is no picture")
}

/// How much of a place is dark, 0 to 1.
private func dark(_ picture: NSBitmapImageRep, _ mark: [Double]) -> Double {
    let x = Int(mark[0] * Double(picture.pixelsWide)), y = Int(mark[1] * Double(picture.pixelsHigh)), w = max(1, Int(mark[2] * Double(picture.pixelsWide))), h = max(1, Int(mark[3] * Double(picture.pixelsHigh)))
    guard let bytes = picture.bitmapData else { return 0 }
    var count = 0, all = 0
    for row in stride(from: y, to: min(y + h, picture.pixelsHigh), by: 2) { for column in stride(from: x, to: min(x + w, picture.pixelsWide), by: 2) {
        all += 1
        if bytes[row * picture.bytesPerRow + column * picture.bitsPerPixel / 8] < 128 { count += 1 }
    } }
    return Double(count) / Double(max(1, all))
}

// MARK: - Documents, text, pictures

@MainActor private func documents(_ rig: Rig, _ listener: Listener) async {
    func text(_ name: String) async -> String { let read = await rig.read([files.appendingPathComponent(name)]).first; return read.map { rig.docs.pages($0).first ?? "(\($0.error?.rawValue ?? "?"))" } ?? "(not taken)" }
    let letter = await text("letter.docx")
    same(letter, "Dear neighbor, the offer is below.\n" + MakeFiles.table.map { "\($0.0)\t\($0.1)\t\($0.2)" }.joined(separator: "\n") + "\nGrüße 😀 שלום", "docx with a table")
    let count = listener.count
    check((await text("outside.docx")).hasPrefix("A letter with a picture from outside."), "docx with an outside picture")
    let note = await text("outside.rtf")
    check(note.hasPrefix("A note with a picture") && note.contains("Grüße"), "rtf: \(note)")
    let page = await text("outside.html")
    check(page.contains("Words that stay.") && !page.contains("fetch") && !page.contains("import"), "html: \(page)")
    same(await text("wants.pdf"), "This page wants to go out.", "PDF with actions")
    same(await text("archive.docx"), "(not taken)", "a webarchive named docx"); same(await text("page.docx"), "(not taken)", "a page named docx")
    // Even without the rules the readers themselves ask nobody: the second wall is not needed.
    for name in ["outside.docx", "outside.rtf", "outside.html", "archive.docx", "page.docx", "page.rtf", "wants.pdf"] {
        let folder = place(), home = Kit.work.appendingPathComponent("alone").path
        try! FileManager.default.copyItem(at: files.appendingPathComponent(name), to: folder.appendingPathComponent(name))
        for mode in ["text", "web"] {
            let rules = "(version 1)(allow default)(deny file-write*)(allow file-write* (literal \"/dev/null\"))(deny network-outbound)(allow network-outbound (remote ip \"localhost:\(listener.port)\"))"
            let result = await CodeRunner().run(CodeJob(program: URL(fileURLWithPath: "/usr/bin/sandbox-exec"), arguments: ["-p", rules, own.path, ChatReader.argument, mode, folder.path, "1", "100"], folder: folder,
                                                        environment: ["CFFIXED_USER_HOME": home], byteLimit: 1 << 20, seconds: 10))
            check(String(decoding: result.output, as: UTF8.self).hasPrefix("{\"start\""), "\(name) \(mode) ran")
        }
    }
    same(listener.count, count, "nobody asked for anything outside")

    same(await text("notes.txt"), "First line\nSecond line with 😀 and שלום\n\nLast line", "text")
    same(await text("old.txt"), "Die Tür zum Garten schließt nicht. Für die Prüfung kostet es fünf Mark.", "an old encoding")
    same(await text("wide.txt"), "Zwei Bytes für jeden Buchstaben", "UTF-16")
    check((await text("onebad.txt")).hasPrefix("Grüße aus München, schöne Straße"), "one bad byte")
    same(await text("script.sh"), "#!/bin/sh\necho hello", "a script is text")
    same((await text("huge.txt")).utf16.count, 2_000_000, "the beginning of a huge text")
    check((await text("latin.html")).contains("Die Küche kostet fünf Mark."), "html in an old encoding")

    // Names.
    let named = await rig.read([files.appendingPathComponent("U\u{308}bersicht cafe\u{301}.txt"), files.appendingPathComponent("one/same.txt"), files.appendingPathComponent("two/same.txt"), files.appendingPathComponent("one/same.txt")])
    same(named.count, 4, "four files"); same(Array(named.first?.name.unicodeScalars.map(\.value) ?? []), Array("Übersicht café.txt".precomposedStringWithCanonicalMapping.unicodeScalars.map(\.value)), "a name in pieces is put together")
    same(named.dropFirst().map { rig.docs.pages($0).first ?? "" }, ["This is number 1", "This is number 2", "This is number 1"], "the same name twice, the same file twice")
    same(Set(named.map(\.id)).count, 4, "each has its own place"); same(named.map(\.n), Array((named.first?.n ?? 0)..<((named.first?.n ?? 0) + 4)), "and its number")
    check(named.allSatisfy { rig.docs.original($0) != nil }, "the copies are there")

    // Files that vanish: before, while they are copied, while the copy is read.
    let going = Kit.work.appendingPathComponent("going.txt")
    same((await rig.docs.take([going], chat: rig.chat)).refused.map(\.code), [.file_place], "gone before")
    try! Data("still here".utf8).write(to: going)
    DropIntake.testHookAfterFirstChunk = { try? FileManager.default.removeItem(atPath: $0) }
    let went = await rig.read([going])
    DropIntake.testHookAfterFirstChunk = nil
    check(went.first.map { rig.docs.pages($0) == ["still here"] } ?? true, "gone while it was copied: \(went.first?.error?.rawValue ?? "taken")")
    let taken = await rig.docs.take([files.appendingPathComponent("long.pdf")], chat: rig.chat)
    try? FileManager.default.removeItem(at: rig.home(taken.files[0]))
    let vanished = await rig.done(taken.files).first
    same(vanished?.state, .failed, "gone while it was read: \(vanished?.error?.rawValue ?? "?")")
}

@MainActor private func pictures(_ rig: Rig) async {
    for (name, w, h, sw, sh) in [("photo.jpg", 1_024, 1_536, 213, 320), ("photo.heic", 800, 600, 320, 240), ("clear.png", 400, 300, 320, 240), ("moving.gif", 200, 100, 200, 100), ("thin.png", 1, 1_536, 1, 320), ("tiny.webp", 1, 1, 1, 1)] {
        guard let file = await rig.read([files.appendingPathComponent(name)]).first else { check(false, "\(name) was not taken"); continue }
        same(file.state, .ready, "\(name) \(file.error?.rawValue ?? "")"); same(file.kind, .picture, name); same([file.pages, file.done], [0, 1], name)
        guard let send = rig.docs.sent(file), let small = rig.docs.small(file), let data = Data(base64Encoded: send.base64) else { check(false, "\(name): no picture"); continue }
        same([send.w, send.h, small.w, small.h], [w, h, sw, sh], "\(name): sizes"); same(rig.docs.pages(file), [], "\(name) has no text")
        same(rig.docs.sent(file), send, "\(name): always the same bytes"); same(try? await rig.docs.picture(file, page: nil, passage: nil).get(), send, "\(name): the picture itself")
        // Decoded only here, in the test.
        let source = CGImageSourceCreateWithData(data as CFData, nil)!, notes = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any] ?? [:]
        check(notes[kCGImagePropertyGPSDictionary] == nil && !data.contains(Data("made-up-comment".utf8)), "\(name): no place, no comment")
        guard let picture = NSBitmapImageRep(data: data), w > 100 else { continue }
        // The red corner: top left, in the photo that was turned by the camera top right.
        let red = picture.colorAt(x: name == "photo.jpg" ? w - 20 : 20, y: 20), rest = picture.colorAt(x: w / 2, y: h - 20)
        check((red?.redComponent ?? 0) > 0.6 && (red?.greenComponent ?? 1) < 0.3, "\(name) stands upright: \(String(describing: red))")
        if name == "clear.png" { check((rest?.greenComponent ?? 0) > 0.95, "clear places become white: \(String(describing: rest))") }
    }
    let bytes = try! Data(contentsOf: files.appendingPathComponent("clear.png"))
    let pasted = await rig.docs.take(bytes, mime: "image/png", chat: rig.chat)
    same((await rig.done(pasted.files)).first?.state, .ready, "paste"); same(pasted.files.first?.name, "Pasted picture.png", "its name")
    same((await rig.docs.take(Data("words".utf8), mime: "image/png", chat: rig.chat)).refused.map(\.code), [.file_type], "words are no picture")
    same((await rig.docs.take(bytes, mime: "image/tiff", chat: rig.chat)).refused.map(\.code), [.file_type], "tiff")
    same((await rig.docs.take(bytes + Data(count: 20 << 20), mime: "image/png", chat: rig.chat)).refused.map(\.code), [.file_big], "a picture over 20 MB")
    if let file = pasted.files.first {
        let home = rig.home(file)
        await rig.docs.remove(file); check(!FileManager.default.fileExists(atPath: home.path), "removed"); same(rig.docs.sent(file), nil, "and gone")
    }
}

/// Threat 9: nothing of it is copied.
@MainActor private func refused(_ rig: Rig) async {
    let home = URL(fileURLWithPath: NSHomeDirectory())
    check(home.path.hasPrefix(Kit.root.path), "the home of the test is made up")
    let keys = home.appendingPathComponent(".ssh"), code = rig.store.folder.deletingLastPathComponent().appendingPathComponent("code")
    for folder in [keys, code] { try! FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true); try! Data("made-up".utf8).write(to: folder.appendingPathComponent("list.txt")) }
    let files = rig.store.folder(rig.chat)!.appendingPathComponent("files"), before = try! FileManager.default.contentsOfDirectory(atPath: files.path).count, entries = rig.store.files(rig.chat).count
    func at(_ name: String) -> URL { URL(fileURLWithPath: CommandLine.arguments[2]).appendingPathComponent(name) }
    let never: [(URL, ChatErrorCode)] = [(at(".env"), .file_secret), (at("id_rsa"), .file_secret), (at("server.key"), .file_secret), (at("credentials.xlsx"), .file_secret), (keys.appendingPathComponent("list.txt"), .file_secret), (code.appendingPathComponent("list.txt"), .file_secret),
                        (at("harmless.txt"), .file_place), (at("second.txt"), .file_place), (at("program.txt"), .file_place), (at("Tool.app"), .file_place), (at("one"), .file_place), (at("notapdf.pdf"), .file_type),
                        (at("table.xlsx"), .file_type), (at("talk.pptx"), .file_type), (at("big.txt"), .file_big)]
    for (url, code) in never {
        let taken = await rig.docs.take([url], chat: rig.chat)
        same(taken.refused.map(\.code), [code], url.lastPathComponent); same(taken.refused.first?.name, url.lastPathComponent, "its name"); same(taken.files.count, 0, url.lastPathComponent)
    }
    same(try! FileManager.default.contentsOfDirectory(atPath: files.path).count, before, "nothing was copied"); same(rig.store.files(rig.chat).count, entries, "nothing was stored")
    let many = await rig.docs.take(Array(repeating: at("notes.txt"), count: 12), chat: rig.chat)
    same([many.files.count, many.refused.count], [10, 2], "ten files at once"); same(many.refused.map(\.code), [.file_many, .file_many], "ten files at once")
    _ = await rig.done(many.files)
    let seven = await rig.docs.take(Array(repeating: at("clear.png"), count: 7), chat: rig.chat)
    same([seven.files.count, seven.refused.count], [6, 1], "six pictures at once"); _ = await rig.done(seven.files)
    for folder in [keys, code] { try? FileManager.default.removeItem(at: folder) }
}

// MARK: - Web pages

@MainActor private func web(_ rig: Rig, _ listener: Listener) async {
    func page(_ name: String, _ kind: ChatWebKind = .html) async -> Result<(title: String, text: String, pictures: [ChatWebImage]), ChatError> { await rig.docs.webText(try! Data(contentsOf: files.appendingPathComponent(name)), kind: kind) }
    let article = try? await page("article.html").get()
    same(article?.title, "Security deposits", "title")
    same(article?.text, "Security deposits\n\nA landlord may ask for one month’s rent\u{A0}at most.\nIt is paid back within 14\u{A0}days.\n\n- Keep the receipt.\n- Take pictures.\n\nInside a section.\n\nCity\tMonths\nExample Town\t1\n\na  b\n  c", "text of a page")
    same((try? await page("latin.html").get())?.title, "Grüße", "title in an old encoding")
    same((try? await rig.docs.webText(Data("<title>Rent\u{202E} law \u{2066}2026\u{2069}</title><p>Words \u{202E}stay.".utf8), kind: .html).get())?.title, "Rent law 2026", "a title that turns its letters around")
    let count = listener.count, outside = try? await page("outside.html").get()
    same(outside?.title, "A page that loads", "outside"); same(listener.count, count, "a page loads nothing")
    same((try? await page("notes.txt", .text).get())?.text, "First line\nSecond line with 😀 and שלום\n\nLast line", "plain text")
    same((await page("nothing.html")).failure, .page_empty, "a page without words"); same((await page("lease.pdf", .text)).failure, .page_kind, "a PDF is no page"); same((await page("empty.txt", .text)).failure, .page_none, "nothing")
    same((await page("photo.jpg")).failure, .page_kind, "a picture is no page")
    // The signs of a comment and of a program inside of a program, and a menu that alone would fill all that is kept of a page.
    let pages = try! JSONSerialization.jsonObject(with: Data(contentsOf: Kit.folder.appendingPathComponent("pages.json"))) as! [String: [String: Any]]
    let menus = (try? await rig.docs.webText(Data((pages["/menus"]!["body"] as! String).utf8), kind: .html).get())?.text ?? ""
    check(menus.hasPrefix("Security deposits\n\nSecurity deposits are limited to one month's rent.\n") && menus.contains("One more entry of the menu") && !menus.contains("<!--"), "it begins with its main: \(menus.prefix(120))")
    let thin = (try? await rig.docs.webText(Data((pages["/thin"]!["body"] as! String).utf8), kind: .html).get())?.text
    same(thin, "Loading the page...", "what a program would fill")
    // 2 MB that want to take for ever. The helper is done with them soon, whatever it finds.
    for piece in ["<script", "<!--", "<script></script", "<a b=\"<!--"] {
        let start = now, end = await rig.docs.webText(Data(("<p>Words.</p>" + String(repeating: piece, count: ChatLimit.fetchBytes / piece.utf8.count - 10)).utf8), kind: .html)
        same((try? end.get())?.text, "Words.", "2 MB of \(piece)"); check(now - start < 10, "2 MB of \(piece): \(now - start) s")
    }
}

// MARK: - Scans

@MainActor private func scans(_ rig: Rig) async {
    let cache = rig.store.folder.appendingPathComponent("cache.noindex")
    // What macOS compiled the last time, or the whole test would take half a minute longer.
    let kept = own.deletingLastPathComponent().appendingPathComponent("cache.noindex")
    if FileManager.default.fileExists(atPath: kept.path) { try? FileManager.default.moveItem(at: kept, to: cache) }
    var before = now
    guard let scan = await rig.read([files.appendingPathComponent("scan.pdf")], 120).first else { check(false, "scan.pdf"); return }
    print("  3 pages with 2 scans: \(Int((now - before) * 1000)) ms\(rig.told.contains { $0.preparing == true } ? ", with an empty cache" : "")")
    let texts = rig.docs.pages(scan)
    same([scan.pages, scan.done, scan.noText], [3, 3, 0], "scan"); same(scan.state, .ready, "scan \(scan.error?.rawValue ?? "")"); same(scan.preparing, nil, "scan")
    if texts.count == 3 {
        check(texts[0].contains("Receipt number 4101") && texts[2].contains("paid 303 dollars"), "recognised: \(texts)"); check(texts[1].hasPrefix("A page with letters"), "the page with letters")
        check(texts[0].contains("paragraph 1 of the house rules says that the cellar stays locked at night"), "small print: \(texts[0])")
        let drawn = try? await rig.docs.picture(scan, page: 1, passage: 0..<10).get()
        same(drawn?.marks, [], "a scan has no marks"); same(drawn?.w, 1_100, "but a picture")
    }
    before = now
    guard var many = await rig.read([files.appendingPathComponent("scans.pdf")], 60).first else { check(false, "scans.pdf"); return }
    print("  20 of 23 scans: \(Int((now - before) * 1000)) ms")
    same([many.pages, many.done, many.noText], [23, 23, 3], "20 pages at once"); same(many.state, .ready, "the others wait for a click")
    let answer = await rig.docs.scan(many)
    same(answer.state, .reading, "scan answers at once"); same((await rig.docs.scan(many)).state, .reading, "a second click")
    many = (await rig.done([many])).first ?? many
    same(many.noText, 0, "all pages"); same(many.state, .ready, "all pages")
    check(rig.docs.pages(many).enumerated().allSatisfy { $1.contains("\(4_101 + $0)") }, "each page has its own text: \(rig.docs.pages(many).map { $0.prefix(24) })")
    same((await rig.docs.scan(many)).state, .ready, "nothing more to do")
    if let white = await rig.read([files.appendingPathComponent("white.pdf")]).first { same(white.error, .file_empty, "white pages"); same(white.noText, 0, "looked at") }
    // A temporary chat is erased while the real helper looks at its pages: they go at once, and the helper ends without them.
    let short = rig.store.createTemporary().id, tmp = rig.store.folder.appendingPathComponent("tmp.noindex")
    func left() -> [String] { (try? FileManager.default.subpathsOfDirectory(atPath: tmp.path)) ?? [] }
    same((await rig.docs.take([files.appendingPathComponent("scans.pdf")], chat: short)).files.count, 1, "a temporary chat takes it")
    check(await until(20) { left().filter { $0.hasSuffix(".jpg") }.count > 2 }, "its pages are drawn")
    rig.docs.stop(short); _ = rig.store.delete(short)
    same(left(), [], "erased while it is read")
    await until(30) { children() == 0 }
    same([children(), left().count], [0, 0], "and nothing comes back when the helper is done")
    var info = stat()
    check(lstat(cache.path, &info) == 0 && info.st_mode & 0o077 == 0, "the cache is closed to others")
    let gone = rig.store.folder.appendingPathComponent("tmp.noindex")
    same(((try? FileManager.default.contentsOfDirectory(atPath: gone.path)) ?? []).count, 0, "the drawn pages are gone")
    rights(rig.store.folder)
    try? FileManager.default.removeItem(at: kept)
    try? FileManager.default.moveItem(at: cache, to: kept)
}

/// On a Mac where text recognition never ran the cache is empty, and the helper has to make everything in it.
/// Beside it a file that takes only time: its run is ended after 30 s.
@MainActor func firstScan() async {
    let rig = Rig(Watcher(), app: own), before = now
    let slow = await rig.docs.take([files.appendingPathComponent("slow.pdf")], chat: rig.chat)
    let scan = await rig.read([files.appendingPathComponent("scan.pdf")], 150).first, first = now - before
    same(scan?.state, .ready, "first recognition \(scan?.error?.rawValue ?? "")"); check(scan.map { rig.docs.pages($0).first?.contains("4101") ?? false } ?? false, "its text")
    check(rig.told.contains { $0.preparing == true && $0.state == .reading }, "the page can say that it takes longer"); same(scan?.preparing, nil, "and that it is over")
    let cache = rig.store.folder.appendingPathComponent("cache.noindex"), all = FileManager.default.enumerator(at: cache, includingPropertiesForKeys: [.fileSizeKey])
    var size = 0
    while let url = all?.nextObject() as? URL { size += (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0 }
    rig.told = []
    let start = now, again = await rig.read([files.appendingPathComponent("scan.pdf")], 60).first
    same(again?.state, .ready, "second recognition"); check(!rig.told.contains { $0.preparing == true }, "nothing to prepare")
    print("  first \(Int(first * 1000)) ms, then \(Int((now - start) * 1000)) ms, cache \(size >> 20) MB")
    same((await rig.done(slow.files, 45)).first?.error, .file_heavy, "a file that takes too long"); check(now - before < 45, "it is ended")
    await until { children() == 0 }
    same(children(), 0, "no helper is left")
}
