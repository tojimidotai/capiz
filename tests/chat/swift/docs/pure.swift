import Foundation

/// The helper played by the test: it says what it is told, when it is told.
final class FakeRunner: CodeRunning {
    var jobs: [CodeJob] = [], answer: (CodeJob) -> CodeJobResult = { _ in FakeRunner.says([]) }
    /// Answers only after this returns.
    var before: () async -> Void = {}
    @MainActor func run(_ job: CodeJob) async -> CodeJobResult { jobs.append(job); await before(); return answer(job) }

    static func says(_ lines: [String], start: Bool = true, end: Bool = true, status: Int32? = 0, cut: Bool = false, timedOut: Bool = false) -> CodeJobResult {
        CodeJobResult(output: Data(((start ? ["{\"start\":true}"] : []) + lines + (end ? ["{\"end\":true}"] : [])).joined(separator: "\n").utf8), status: status, cut: cut, timedOut: timedOut)
    }
    /// "text", "draw" …
    static func mode(_ job: CodeJob) -> String { job.arguments.firstIndex(of: ChatReader.argument).map { job.arguments[$0 + 1] } ?? "" }
}

/// A store with a chat whose folder is there, the reader, and what it told.
@MainActor final class Rig {
    let store = FakeStore(), docs: ChatDocs, chat: String
    var told: [ChatFile] = []
    init(_ runner: CodeRunning, app: URL = URL(fileURLWithPath: CommandLine.arguments[0]), shield: URL = URL(fileURLWithPath: "/usr/bin/sandbox-exec")) {
        store.chatId = { String(format: "c-%08x", $0) }          // as the real one makes them: the helper reads nowhere else
        store.folder = Kit.work.appendingPathComponent("data-\(UUID().uuidString.prefix(6))/chat")
        try! FileManager.default.createDirectory(at: store.folder, withIntermediateDirectories: true)
        chat = (try! store.create(window: false).get()).id
        try! FileManager.default.createDirectory(at: store.folder(chat)!, withIntermediateDirectories: true)
        docs = ChatDocs(store: store, runner: runner, app: app, shield: shield)
        docs.onChange = { [unowned self] in told.append($0) }
    }
    func now(_ file: ChatFile) -> ChatFile? { store.files(chat).first { $0.id == file.id } }
    /// Takes files and waits until they are read.
    func read(_ urls: [URL], _ limit: Double = 40) async -> [ChatFile] {
        let taken = await docs.take(urls, chat: chat)
        return await done(taken.files, limit)
    }
    func done(_ files: [ChatFile], _ limit: Double = 40) async -> [ChatFile] {
        await until(limit) { files.allSatisfy { self.now($0)?.state != .reading } }
        return files.compactMap(now)
    }
    func home(_ file: ChatFile) -> URL { store.folder(chat)!.appendingPathComponent("files/\(file.id)") }
}

private func made(_ name: String, _ text: String) -> URL {
    let url = Kit.work.appendingPathComponent(name)
    try! Data(text.utf8).write(to: url)
    return url
}
private let pdf = "%PDF-1.7 made up"
private func page(_ number: Int, _ text: String) -> String { "{\"p\":\(number),\"t\":\"\(text)\"}" }

/// A file that came over the network from the owner's phone: the same checks as for one that was dropped here.
@MainActor func fromThePhone() async {
    let runner = FakeRunner(), rig = Rig(runner)
    runner.answer = { _ in FakeRunner.says(["{\"pages\":1}", page(1, "a")]) }
    func take(_ name: String, _ data: Data) async -> ChatTaken { await rig.docs.take(data, name: name, chat: rig.chat) }
    let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]), words = Data("Dear landlord".utf8), program = Data([0xCF, 0xFA, 0xED, 0xFE, 7, 0, 0, 1])
    for (name, data) in [("letter.txt", words), ("lease.pdf", Data(pdf.utf8)), ("photo.png", png)] {
        let taken = await take(name, data)
        same(taken.refused.count, 0, name)
        guard let file = taken.files.first else { check(false, "\(name) is not there"); continue }
        same(file.name, name, "its name")
        let there = rig.home(file).appendingPathComponent(name)
        same(try? Data(contentsOf: there), data, "\(name): its bytes")
        check(getxattr(there.path, "com.apple.quarantine", nil, 0, 0, XATTR_NOFOLLOW) > 0, "\(name): macOS looks at it before another app opens it")
        var info = stat()
        check(lstat(there.path, &info) == 0 && info.st_mode & 0o7777 == 0o600, "\(name): for the owner alone, and nothing that runs")
        _ = await rig.done(taken.files, 5)
    }
    let count = rig.store.files(rig.chat).count
    for (name, data, code) in [("server.key", words, .file_secret), (".env", words, .file_secret), ("Credentials.txt", words, .file_secret), ("a/id_rsa.txt", words, .file_secret), ("table.xlsx", words, .file_type), ("slides.PPTX", words, .file_type),
                               ("tool", program, .file_type), ("tool.command", words, .file_type), ("tool.txt", program, .file_type), ("photo.png", words, .file_type), ("lease.pdf", words, .file_type), ("letter.txt", Data([0, 1, 2, 0]), .file_type),
                               ("large.png", png + Data(count: 20 << 20), .file_big)] as [(String, Data, ChatErrorCode)] {
        same((await take(name, data)).refused.map(\.code), [code], "refused: \(name)")
    }
    same(rig.store.files(rig.chat).count, count, "none of them is in the chat")
    let folders = try! FileManager.default.contentsOfDirectory(atPath: rig.store.folder(rig.chat)!.appendingPathComponent("files").path).count
    same(folders, count, "and nothing of them on the disk")
    same((await rig.docs.take(words, name: "a.txt", chat: "c-none")).refused.map(\.code), [.gone], "no such chat")
}

/// What comes out of the helper can be the work of a hostile file.
@MainActor func hostileAnswers() async {
    let runner = FakeRunner(), rig = Rig(runner), file = made("a.pdf", pdf)
    func result(_ answer: CodeJobResult) async -> ChatFile? { runner.answer = { _ in answer }; return await rig.read([file], 5).first }
    let bad: [(String, CodeJobResult, ChatErrorCode)] = [
        ("no last line", FakeRunner.says(["{\"pages\":1}", page(1, "a")], end: false), .file_broken),
        ("no first line", FakeRunner.says([], start: false, end: false, status: 71), .file_guard),
        ("it did not start", CodeJobResult(output: Data(), status: nil, cut: false, timedOut: false), .file_guard),
        ("too much", FakeRunner.says([], cut: true), .file_heavy), ("too long", FakeRunner.says([], status: nil, timedOut: true), .file_heavy),
        ("its memory", FakeRunner.says([], end: false, status: 42), .file_heavy), ("a password", FakeRunner.says([], end: false, status: 41), .file_locked),
        ("no pages", FakeRunner.says([], end: false, status: 43), .file_empty), ("a crash", FakeRunner.says([], end: false, status: nil), .file_broken),
        ("another status", FakeRunner.says([page(1, "a")], status: 1), .file_broken),
        ("no number of pages", FakeRunner.says([page(1, "a")]), .file_broken), ("minus pages", FakeRunner.says(["{\"pages\":-3}", page(1, "a")]), .file_broken),
        ("wrong order", FakeRunner.says(["{\"pages\":3}", page(2, "a"), page(1, "b")]), .file_broken), ("a page twice", FakeRunner.says(["{\"pages\":3}", page(1, "a"), page(1, "b")]), .file_broken),
        ("no page at all", FakeRunner.says(["{\"pages\":3}"]), .file_broken), ("page 0", FakeRunner.says(["{\"pages\":3}", page(0, "a")]), .file_broken),
    ]
    for (what, answer, code) in bad {
        let file = await result(answer)
        same(file?.state, .failed, what); same(file?.error, code, what)
        same(file.map(rig.docs.pages) ?? ["?"], [], "\(what): texts")
    }
    let odd = await result(FakeRunner.says(["rubbish", "[1]", "{\"pages\":2}", page(1, "one"), "{\"x\":1}", page(2, "two"), page(3, "three")]))
    same(odd?.state, .ready, "other lines are skipped"); same(odd.map(rig.docs.pages) ?? [], ["one", "two"], "no more pages than there are")

    // Pictures that are none, places outside of the page.
    let picture = made("b.png", ""), tiny = "/9j/wAARCAAKABQDASIAAhEBAxEB"
    try! Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).write(to: picture)
    runner.answer = { _ in FakeRunner.says(["{\"send\":\"aGVsbG8=\"}", "{\"small\":\"\(tiny)\"}"]) }
    same((await rig.read([picture], 5)).first?.error, .file_broken, "a picture that is none")
    runner.answer = { _ in FakeRunner.says(["{\"send\":\"\(tiny)\"}", "{\"small\":\"\(tiny)\"}"]) }
    let good = (await rig.read([picture], 5)).first
    same(good?.state, .ready, "a picture"); same(good.flatMap(rig.docs.sent)?.w, 20, "its width"); same(good.flatMap(rig.docs.small)?.h, 10, "its height")
    runner.answer = { _ in FakeRunner.says(["{\"draw\":\"\(tiny)\",\"marks\":[[0.1,0.2,0.3,0.4],[-1,0,1,1],[0,0,5,1],[0,0]]}"]) }
    let drawn = try? await rig.docs.picture(odd!, page: 1, passage: 0..<2).get()
    same(drawn?.marks, [[0.1, 0.2, 0.3, 0.4]], "only places on the page")
    same(runner.jobs.last?.arguments.suffix(4) ?? [], ["1", "0", "2", "3"], "page, place and letters")
    for (page, place, what) in [(1, 2..<9, "outside"), (1, 1..<1, "empty")] as [(Int, Range<Int>, String)] {
        _ = await rig.docs.picture(odd!, page: page, passage: place)
        same(runner.jobs.last?.arguments.suffix(3) ?? [], ["0", "0", "3"], "a passage that is \(what)")
    }
    for page in [0, 3, -1, Int.max] { same(await rig.docs.picture(odd!, page: page, passage: nil), .failure(ChatError(.not_now)), "page \(page)") }
    same(ChatJPEG.size(Data([0xFF, 0xD8, 0xFF, 0xE0, 0, 0])) == nil, true, "a JPEG without an end")
    same(ChatJPEG.size(Data(repeating: 0xFF, count: 40)) == nil, true, "no JPEG")

    // The other way into the folders.
    var stranger = odd!
    for id in ["../\(odd!.id)", "..", "", "a/b", "."] { stranger.id = id; same(rig.docs.pages(stranger), [], "id \(id)"); same(rig.docs.original(stranger), nil, "id \(id)"); await rig.docs.remove(stranger) }
    check(FileManager.default.fileExists(atPath: rig.home(odd!).path), "the files are still there")
    let files = rig.store.folder(rig.chat)!.appendingPathComponent("files"), aside = Kit.work.appendingPathComponent("aside")
    try! FileManager.default.moveItem(at: files, to: aside); try! FileManager.default.createSymbolicLink(at: files, withDestinationURL: aside)
    same((await rig.docs.take([file], chat: rig.chat)).refused.map(\.code), [.no_space], "a link in place of files")
    same(rig.docs.pages(odd!), [], "nothing is read through a link")
    await rig.docs.remove(odd!)
    check(FileManager.default.fileExists(atPath: aside.appendingPathComponent(odd!.id).path), "nothing is removed through a link")
    // A link in place of tmp: nothing is written through it, and at the end it goes, but not what it points to.
    let tmp = rig.store.folder.appendingPathComponent("tmp.noindex"), before = (try! FileManager.default.subpathsOfDirectory(atPath: aside.path)).count
    try? FileManager.default.removeItem(at: tmp); try! FileManager.default.createSymbolicLink(at: tmp, withDestinationURL: aside)
    runner.jobs = []
    same((await rig.docs.webText(Data("<p>a".utf8), kind: .html)).failure, .page_none, "a link in place of tmp"); same(runner.jobs.count, 0, "the helper gets nothing")
    rig.docs.endAll()
    check(!FileManager.default.fileExists(atPath: tmp.path), "the link is gone"); same((try! FileManager.default.subpathsOfDirectory(atPath: aside.path)).count, before, "and nothing behind it")
}

/// Portions, going on, stopping, removing, a full disk.
@MainActor func order() async {
    let runner = FakeRunner(), rig = Rig(runner), file = made("c.pdf", pdf)
    func book(_ pages: Int, letters: Int = 10) -> (CodeJob) -> CodeJobResult {
        { job in
            let from = Int(job.arguments[job.arguments.count - 2])!, to = min(pages, Int(job.arguments.last!)!)
            return FakeRunner.says(["{\"pages\":\(pages)}"] + (from...max(from, to)).filter { $0 <= pages }.map { page($0, String(repeating: "a", count: letters)) })
        }
    }
    runner.answer = book(250)
    var read = (await rig.read([file], 5)).first!
    same([read.pages, read.done, read.noText], [250, 250, 0], "250 pages"); same(read.state, .ready, "250 pages"); same(rig.docs.pages(read).count, 250, "texts")
    same(runner.jobs.map { Array($0.arguments.suffix(2)) }, [["1", "100"], ["101", "200"], ["201", "300"]], "portions")
    same(rig.told.map(\.done), [100, 200, 250, 250], "how far it is"); same(rig.told.map(\.state), [.reading, .reading, .reading, .ready], "and the state")
    // What everybody on this Mac can see.
    let shown = runner.jobs.flatMap(\.arguments).joined(separator: " ")
    check(!shown.contains("c.pdf"), "no name of a file in the arguments"); same(runner.jobs.map(\.environment), [[:], [:], [:]], "empty environment")
    check(runner.jobs.allSatisfy { $0.program.path == "/usr/bin/sandbox-exec" && $0.seconds == 30 && $0.byteLimit == 16 << 20 }, "limits")
    // The same in another object: from the disk.
    let again = ChatDocs(store: rig.store, runner: runner, app: file)
    same(again.pages(read).count, 250, "after a restart"); same(rig.store.files(rig.chat).first?.n, 1, "its number")

    // More than two million letters: whole pages only.
    runner.answer = book(12, letters: 190_000)
    read = (await rig.read([file], 10)).first!
    same([read.pages, read.done], [12, 10], "pages 1 to 10 of 12"); same(read.state, .ready, "too long is no error")

    // The disk gets full while it is read: once the text has no room, once only the list of files. Then there is room again.
    for way in ["text", "list", "both"] {
        runner.answer = book(250); runner.jobs = []; rig.told = []
        var open = false
        runner.before = { while !open { await seconds(0.005) } }
        let file = (await rig.docs.take([file], chat: rig.chat)).files[0]
        await until { runner.jobs.count == 1 }
        if way != "list" { chmod(rig.home(file).path, 0o500) }
        if way != "text" { rig.store.full = .no_space }
        open = true
        same((await rig.done([file], 5)).first?.error, .no_space, "\(way): it failed, and a question that waits for it hears so")
        same(rig.told.last?.state, .failed, "\(way): told"); same(runner.jobs.count, 1, "\(way): no more runs")
        if way == "both" { rig.docs.goOn(rig.chat); await seconds(0.05); same([rig.now(file)?.state.rawValue, "\(runner.jobs.count)"], ["failed", "1"], "still no room") }
        chmod(rig.home(file).path, 0o700); rig.store.full = nil; runner.before = {}
        rig.docs.goOn(rig.chat)
        same(rig.now(file)?.state, .reading, "\(way): with room it is read again")
        let after = (await rig.done([file], 5)).first
        same([after?.done, after.map { rig.docs.pages($0).count }], [250, 250], "\(way): all of it"); same(after?.state, .ready, "\(way): \(after?.error?.rawValue ?? "no error")")
    }
    // Somebody takes the folder of a file away that waits to be read.
    var lost = (await rig.read([file], 5)).first!
    try! FileManager.default.removeItem(at: rig.home(lost))
    (lost.state, lost.done) = (.reading, 0); rig.store.save(lost); rig.told = []
    rig.docs.goOn(rig.chat)
    same((await rig.done([lost], 2)).first?.error, .file_broken, "without its folder it can't be read"); same(rig.told.last?.state, .failed, "and that is told")

    // A file that takes too long: what was read so far is kept, and it is cut there. The time counts only while the helper works.
    let slow = Rig(runner)
    slow.docs.patience = 0.25
    runner.answer = book(1_000); runner.jobs = []; runner.before = { await seconds(0.1) }
    var late = (await slow.read([file], 5)).first!
    same(late.state, .ready, "too slow: \(late.error?.rawValue ?? "no error")"); same(late.error, nil, "no error"); same(late.pages, 1_000, "of all pages")
    check((100...400).contains(late.done) && late.done % 100 == 0 && slow.docs.pages(late).count == late.done && runner.jobs.count * 100 == late.done, "the first ones were read: \(late.done)")
    slow.docs.goOn(slow.chat); await seconds(0.05)
    same(slow.now(late)?.done, late.done, "it is ready, so nothing goes on by itself")
    // Without any letter so far there is nothing to keep.
    let nothing: (CodeJob) -> CodeJobResult = { job in FakeRunner.mode(job) == "text" ? book(1_000, letters: 0)(job) : FakeRunner.says([], end: false, status: 9) }
    runner.answer = nothing
    late = (await slow.read([file], 5)).first!
    same(late.error, .file_heavy, "too slow, and no letters")
    // One portion alone takes all of its time or memory: the pages before it stay.
    for (what, end) in [("time", FakeRunner.says([], status: nil, timedOut: true)), ("memory", FakeRunner.says([], end: false, status: 42))] {
        runner.answer = { job in job.arguments.last == "300" ? end : book(1_000)(job) }; runner.before = {}; runner.jobs = []
        let kept = (await rig.read([file], 5)).first
        same([kept?.pages, kept?.done, kept.map { rig.docs.pages($0).count }, runner.jobs.count], [1_000, 200, 200, 3], "\(what): the first 200 pages")
        same(kept?.state, .ready, "\(what): are read"); same(kept?.error, nil, "\(what): no error")
    }
    runner.before = { await seconds(0.1) }
    // Pages without letters in a file that was cut: a click looks at them, and does not read on.
    let picture = "/9j/wAARCAAKABQDASIAAhEBAxEB"
    runner.answer = { job in
        switch FakeRunner.mode(job) {
        case "text": return book(1_000)(job).output.isEmpty ? FakeRunner.says([]) : FakeRunner.says(["{\"pages\":1000}"] + (0..<100).map { page(Int(job.arguments[job.arguments.count - 2])! + $0, $0 < 30 ? "" : "words") })
        case "draw": return FakeRunner.says(["{\"draw\":\"\(picture)\",\"marks\":[]}"])
        default: return FakeRunner.says([])
        }
    }
    late = (await slow.read([file], 5)).first!
    same(late.state, .ready, "cut, with pages without letters"); check(late.done < 1_000 && late.noText > 0, "\(late.done) pages, \(late.noText) without letters")
    runner.jobs = []; runner.before = {}
    slow.docs.patience = 5
    late = (await slow.done([slow.docs.scan(late)], 5)).first!
    check(!runner.jobs.isEmpty && !runner.jobs.contains { FakeRunner.mode($0) == "text" }, "a click only recognises")
    // Two long files and a short one: the short one does not wait for their ends.
    runner.answer = { job in Int(job.arguments.last!)! == 1 ? FakeRunner.says([page(1, "short")]) : book(5_000)(job) }
    runner.before = { await seconds(0.02) }
    let small = made("small.txt", "short"), long = (await slow.docs.take([file, file], chat: slow.chat)).files
    let short = (await slow.read([small], 5)).first
    same(short?.state, .ready, "the short one"); check(long.allSatisfy { slow.now($0)?.state == .reading }, "is read while the two long ones go on")
    slow.docs.stop(nil); runner.before = {}

    // Names with signs that turn the direction: "invoice\u{202E}fdp.txt" would look like "invoicetxt.pdf".
    runner.answer = { _ in FakeRunner.says([page(1, "a \\u202e b")]) }
    let turned = (await rig.read([made("invoice\u{202E}fdp\u{2066}\u{2069}.txt", "x")], 5)).first
    same(turned?.name, "invoicefdp.txt", "the name of a file"); same(turned.map(rig.docs.pages), ["a \u{202E} b"], "its text stays as it is")
    for name in ["\u{202E}\u{2066}", "\u{202A}\u{202B}\u{202C}\u{202D}\u{2067}\u{2068}"] {
        let taken = await rig.docs.take([made(name, "x")], chat: rig.chat)
        same(taken.files.map(\.name) + taken.refused.map(\.name), ["item"], "a name of nothing else")
        _ = await rig.done(taken.files)
    }

    // Capiz ended in the middle, and the last line is half.
    runner.answer = book(12)
    runner.answer = book(150)
    var half = (await rig.read([file], 5)).first!
    let text = rig.home(half).appendingPathComponent(".text.jsonl"), lines = try! Data(contentsOf: text).split(separator: 10)
    try! (Data(lines[0..<100].joined(separator: [10])) + Data([10]) + lines[100].prefix(12)).write(to: text)
    (half.state, half.done) = (.reading, 100); rig.store.save(half)
    let restarted = ChatDocs(store: rig.store, runner: runner, app: file)
    runner.jobs = []; restarted.goOn(rig.chat); restarted.goOn(rig.chat)
    await until(5) { rig.now(half)?.state == .ready }
    same(runner.jobs.map { Array($0.arguments.suffix(2)) }, [["101", "200"]], "it goes on where it was, once"); same(rig.now(half)?.done, 150, "all pages")
    same(ChatDocs(store: rig.store, runner: runner, app: file).pages(rig.now(half)!).count, 150, "a half line spoils nothing")

    // Three pages without letters. What could not be drawn or looked at is not called read: a click tries it again.
    let tiny = "/9j/wAARCAAKABQDASIAAhEBAxEB"
    var failing: [String: Int] = ["1": 1, "2": 9], silent = false
    runner.answer = { job in
        switch FakeRunner.mode(job) {
        case "text": return FakeRunner.says(["{\"pages\":4}", page(1, ""), page(2, ""), page(3, ""), page(4, "words")])
        case "draw":
            let number = job.arguments[job.arguments.count - 4], left = failing[number] ?? 0
            failing[number] = left - 1
            return left > 0 ? FakeRunner.says([], end: false, status: 9) : FakeRunner.says(["{\"draw\":\"\(tiny)\",\"marks\":[]}"])
        default: return FakeRunner.says(silent ? [page(1, "receipt")] : [page(1, "receipt"), page(2, "bill"), page(3, "")])
        }
    }
    var scan = (await rig.read([file], 5)).first!
    same([scan.pages, scan.noText], [4, 1], "page 2 was not drawn, page 1 at the second try, page 3 is white"); same(scan.state, .ready, "a scan")
    same(rig.docs.pages(scan), ["receipt", "", "", "words"], "what was found")
    failing = [:]
    scan = (await rig.done([rig.docs.scan(scan)], 5)).first!
    same([scan.noText, rig.docs.pages(scan)[1] == "bill" ? 1 : 0], [0, 1], "after the click")
    silent = true
    scan = (await rig.read([file], 5)).first!
    same([scan.noText, rig.docs.pages(scan)[0] == "receipt" ? 1 : 0], [2, 1], "no word about pages 2 and 3")

    // What macOS compiled for the recognition finds nothing: made once more, and only kept for good when it has found something.
    let white = [page(1, ""), page(2, ""), page(3, "")], words = [page(1, "receipt"), page(2, "bill"), page(3, "")]
    for (what, answers, scans, kept, texts) in [("bad once", [white, words, white], 2, true, ["receipt", "bill", "", "words"]), ("white pages", [white, white, words], 2, false, ["", "", "", "words"]),
                                                ("good", [words, white], 1, true, ["receipt", "bill", "", "words"])] {
        let rig = Rig(runner), cache = rig.store.folder.appendingPathComponent("cache.noindex"), others = runner.answer
        var left = answers, old: [Bool] = []
        runner.answer = { job in
            guard FakeRunner.mode(job) == "scan" else { return others(job) }
            // Each time from nothing: a piece that stays from the time before is the bad one.
            old.append(FileManager.default.fileExists(atPath: cache.appendingPathComponent("piece").path))
            try? Data("x".utf8).write(to: cache.appendingPathComponent("piece"))
            return FakeRunner.says(left.removeFirst())
        }
        let first = (await rig.read([file], 5)).first!
        same(rig.docs.pages(first), texts, "\(what): the texts"); same(old, Array(repeating: false, count: scans), "\(what): compiled from nothing")
        same(FileManager.default.fileExists(atPath: cache.appendingPathComponent(".capiz").path), kept, "\(what): kept for the next start")
        _ = await rig.read([file], 5)
        same(old, Array(repeating: false, count: scans) + [true], "\(what): the next file uses it as it is")
        runner.answer = others
    }

    // Stop and remove while the helper runs: nothing of it is kept or told.
    for how in ["remove", "stop", "stop all", "gone"] {
        var open = false
        runner.answer = book(150); runner.jobs = []
        runner.before = { while !open { await seconds(0.005) } }
        let file = (await rig.docs.take([file], chat: rig.chat)).files[0]
        await until { runner.jobs.count == 1 }
        rig.told = []
        switch how {
        case "remove": await rig.docs.remove(file); rig.store.removeFile(file.id, chat: rig.chat)
        case "stop": rig.docs.stop(rig.chat)
        case "stop all": rig.docs.stop(nil)
        default: rig.store.removeFile(file.id, chat: rig.chat)
        }
        open = true
        await seconds(0.1)
        same(runner.jobs.count, 1, "\(how): no more runs"); same(rig.told.count, 0, "\(how): nothing told")
        if how != "gone" { check(!FileManager.default.fileExists(atPath: rig.home(file).appendingPathComponent(".text.jsonl").path), "\(how): nothing written") }
        same(FileManager.default.fileExists(atPath: rig.home(file).path), how != "remove", "\(how): the folder")
        runner.before = {}
    }
    // Only this chat.
    let other = try! rig.store.create(window: true).get().id
    try! FileManager.default.createDirectory(at: rig.store.folder(other)!, withIntermediateDirectories: true)
    var open = false
    runner.before = { while !open { await seconds(0.005) } }
    let kept = (await rig.docs.take([file], chat: rig.chat)).files[0]
    rig.docs.stop(other); open = true
    same((await rig.done([kept], 5)).first?.state, .ready, "stopping another chat"); runner.before = {}

    // The center changes the entry while it is read.
    open = false; runner.before = { while !open { await seconds(0.005) } }
    var changed = (await rig.docs.take([file], chat: rig.chat)).files[0]
    changed.out = true; rig.store.save(changed); open = true
    let after = (await rig.done([changed], 5)).first
    same(after?.out, true, "what the center wrote stays"); runner.before = {}

    // A full disk, a chat that is gone while files are copied.
    rig.store.full = .no_space
    let full = await rig.docs.take([file], chat: rig.chat)
    same(full.refused.map(\.code), [.no_space], "full disk"); same(full.files.count, 0, "full disk")
    rig.store.full = nil
    let before = try! FileManager.default.contentsOfDirectory(atPath: rig.store.folder(rig.chat)!.appendingPathComponent("files").path).count
    same(before, rig.store.files(rig.chat).count, "no folder is left of it (one more is of the entry that the test took away, and one is missing that it took away)")
    let leaving = rig.store.folder(other)!
    DropIntake.testHookAfterFirstChunk = { _ in DispatchQueue.main.sync { rig.docs.stop(other); _ = rig.store.delete(other); try? FileManager.default.removeItem(at: leaving) } }
    let gone = await rig.docs.take([file], chat: other)
    DropIntake.testHookAfterFirstChunk = nil
    same(gone.files.count, 0, "a deleted chat takes nothing"); check(!FileManager.default.fileExists(atPath: leaving.path), "and its folder does not come back")
    same((await rig.docs.take([file], chat: "c-none")).refused.map(\.code), [.gone], "no such chat")
    for index in 0..<999 { rig.store.save(ChatFile(id: "f-\(index)", chat: rig.chat, n: 0, name: "x", kind: .text, size: 1, state: .ready)) }
    same((await rig.docs.take([file], chat: rig.chat)).refused.map(\.code), [.file_many], "the marks have three digits")

    // Without the protection of macOS nothing is read at all.
    let bare = Rig(runner, shield: URL(fileURLWithPath: "/usr/bin/no-such-program"))
    runner.jobs = []
    same((await bare.read([file], 5)).first?.error, .file_guard, "no sandbox-exec")
    same((await bare.docs.webText(Data("<p>a".utf8), kind: .html)).failure, .file_guard, "nor web pages"); same(runner.jobs.count, 0, "nothing was started")

    // Both sets of rules, word for word as they were tried.
    same(ChatDocs.tight, """
    (version 1)(allow default)(deny network*)(deny process-fork)(deny process-exec*)(allow process-exec (literal (param "APP")))
    (deny mach-lookup)(allow mach-lookup (global-name-regex #"^com\\.apple\\.coremedia\\."))(deny appleevent-send)(deny signal (target others))
    (deny iokit-open*)(allow iokit-open* (iokit-user-client-class "IOSurfaceRootUserClient"))(deny ipc-posix-shm*)(deny ipc-posix-sem*)(deny ipc-sysv*)(deny system-socket)
    (deny file-write*)(allow file-write-data (literal "/dev/null"))
    (deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))
    (allow file-read-metadata)(allow file-read* (literal (param "APP")) (subpath (param "JOB")))
    """, "the tight rules")
    same(ChatDocs.forScans, "(version 1)(allow default)(deny network*)(deny process-fork)(deny process-exec*)(allow process-exec (literal (param \"APP\")))(deny appleevent-send)(deny file-write*)(allow file-write* (subpath (param \"CACHE\")) (literal \"/dev/null\"))", "the rules for scans")
}

extension Result where Failure == ChatError { var failure: ChatErrorCode? { if case .failure(let error) = self { return error.code }; return nil } }
