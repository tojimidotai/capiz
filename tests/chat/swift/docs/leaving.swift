import Foundation

// "Not saved. It is gone when you erase it or quit Capiz." What lies in `chat/tmp.noindex` in the moment after both, with the real store and the real reader. Only
// the helper is played: it answers when the test lets it, because the real one can work for two minutes on a file.

@MainActor private final class Desk {
    let runner = FakeRunner(), store: ChatStore, docs: ChatDocs, chat: String
    private var held: [CheckedContinuation<Void, Never>] = []
    /// The runs that wait for `release` or `letGo`.
    var waits: Set<String> = ["web", "webpicture", "scan"]
    var told: [ChatFile] = []

    init() {
        let data = Kit.work.appendingPathComponent("leaving-\(UUID().uuidString.prefix(6))")
        try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        store = ChatStore(data: data, withoutKey: { $0 })
        docs = ChatDocs(store: store, runner: runner, app: URL(fileURLWithPath: CommandLine.arguments[0]))
        chat = store.createTemporary().id
        docs.onChange = { [unowned self] in told.append($0) }
        runner.before = { [unowned self] in if waits.contains(runner.jobs.last.map(FakeRunner.mode) ?? "") { await withCheckedContinuation { held.append($0) } } }
        // A scan of two pages.
        runner.answer = { job in
            switch FakeRunner.mode(job) {
            case "text": return FakeRunner.says(["{\"pages\":2}", "{\"p\":1,\"t\":\"\"}", "{\"p\":2,\"t\":\"\"}"])
            case "draw": return FakeRunner.says(["{\"draw\":\"/9j/wAARCAAKABQDASIAAhEBAxEB\",\"marks\":[]}"])
            case "scan": return FakeRunner.says(["{\"p\":1,\"t\":\"a payslip\"}", "{\"p\":2,\"t\":\"a payslip\"}"])
            default: return FakeRunner.says(["{\"title\":\"A page\",\"t\":\"Words of a page\"}"])
            }
        }
    }
    var tmp: URL { store.folder.appendingPathComponent("tmp.noindex") }
    /// Every file and folder in `tmp.noindex`.
    var left: [String] { ((try? FileManager.default.subpathsOfDirectory(atPath: tmp.path)) ?? []).sorted() }
    func holds(_ mode: String) async -> Bool { await until { !held.isEmpty && runner.jobs.last.map(FakeRunner.mode) == mode } }
    func release() { let all = held; held = []; all.forEach { $0.resume() } }
    func letGo() { waits = []; release() }

    /// As `ChatCenter.delete`.
    func erase(_ chat: String) { docs.stop(chat); check(store.delete(chat), "the store has removed it") }
    /// As `applicationWillTerminate`: `ChatCenter.endAll`, and `ChatDocs.endAll` at the very end.
    func quit() {
        docs.stop(nil)
        for meta in store.chats where meta.temporary == true { _ = store.delete(meta.id) }
        docs.endAll()
    }
    func scan(_ chat: String) async -> ChatFile { (await docs.take([made("payslip.pdf", Data("%PDF-1.7 made up".utf8))], chat: chat)).files[0] }
}

private func made(_ name: String, _ data: Data) -> URL {
    let url = Kit.work.appendingPathComponent(name)
    try! data.write(to: url)
    return url
}
private func standStill(_ time: Double) { Thread.sleep(forTimeInterval: time) }
/// Looked at in the file system itself, where Time Machine finds it.
private func isKeptOut(_ url: URL) -> Bool { getxattr(url.path, "com.apple.metadata:com_apple_backup_excludeItem", nil, 0, 0, XATTR_NOFOLLOW) > 0 }

@MainActor func leaving() async {
    await webLeaves()
    await scansLeave()
    await copiesLeave()
    await textsLeave()
    starts()
    intakeWithoutRoot()
}

/// A page and its pictures belong to no chat: they go when the answer that wanted them is cancelled, and when Capiz ends.
@MainActor private func webLeaves() async {
    for (mode, name) in [("web", "page.html"), ("webpicture", "picture")] {
        for ends in [true, false] {
            let desk = Desk(), what = "\(name), \(ends ? "quit" : "erased")"
            let answer = Task { @MainActor in
                if mode == "web" { _ = await desk.docs.webText(Data("<p>Words of a page".utf8), kind: .html) } else { _ = await desk.docs.webPicture(Data("a picture".utf8)) }
            }
            check(await desk.holds(mode), "\(what): the helper has it")
            check(desk.left.contains { $0.hasSuffix("/" + name) }, "\(what): it lies there: \(desk.left)")
            let job = desk.left.first.map(desk.tmp.appendingPathComponent)
            check(isKeptOut(desk.tmp) && job.map(isKeptOut) == true, "\(what): no backup takes it")
            if ends { desk.quit() } else { answer.cancel(); desk.erase(desk.chat) }
            same(desk.left, [], what)
            desk.letGo(); await answer.value
            same(desk.left, [], "\(what): nor later")
        }
    }
    // Three at once are looked at, the others wait. Of one that nobody wants any more nothing is written down when its turn comes.
    let desk = Desk(), answers = (0..<4).map { i in Task { @MainActor in _ = await desk.docs.webText(Data("<p>Page \(i)".utf8), kind: .html) } }
    await until { desk.runner.jobs.count == 3 }; await seconds(0.02)
    same(desk.left.filter { $0.hasSuffix("page.html") }.count, 3, "a page that waits is in no file")
    answers.forEach { $0.cancel() }; desk.letGo()
    for answer in answers { await answer.value }
    same([desk.runner.jobs.count, desk.left.count], [3, 0], "nor afterwards")
    // Somebody took the folder away meanwhile.
    try! FileManager.default.removeItem(at: desk.tmp); desk.waits = ["web"]
    let again = Task { @MainActor in await desk.docs.webText(Data("<p>Words".utf8), kind: .html) }
    check(await desk.holds("web"), "it is made again"); check(desk.left.first.map { isKeptOut(desk.tmp.appendingPathComponent($0)) } == true, "and no backup takes what is in it")
    desk.letGo(); same(try? await again.value.get().text, "Words of a page", "and the page is read")
}

/// Pictures of the owner's own pages. The recognition takes half a minute the first time.
@MainActor private func scansLeave() async {
    for how in ["quit", "erased", "removed"] {
        let desk = Desk(), file = await desk.scan(desk.chat), other = desk.store.createTemporary().id
        check(await desk.holds("scan"), "\(how): the helper looks at the pages")
        same(desk.left.filter { $0.hasSuffix(".jpg") }.count, 2, "\(how): both are drawn"); let told = desk.told.count
        desk.docs.stop(other)
        same(desk.left.filter { $0.hasSuffix(".jpg") }.count, 2, "\(how): the end of another chat does not touch them")
        switch how {
        case "quit": desk.quit()
        case "erased": desk.erase(desk.chat)
        default: await desk.docs.remove(file); desk.store.removeFile(file.id, chat: desk.chat)
        }
        let rest = how == "removed" ? ["t-\(desk.chat)", "t-\(desk.chat)/files"] : []
        same(desk.left, rest, "\(how): the pages are gone while the helper still works")
        desk.letGo(); await seconds(0.05)
        same(desk.left, rest, "\(how): nor do they come back"); same(desk.told.count, told, "\(how): and nothing is told")
    }
    // The same file is read again before the old run is over: the end of the old one leaves the new pages alone, and they still go with the chat.
    let desk = Desk(), file = await desk.scan(desk.chat)
    func pages() -> Int { desk.left.filter { $0.hasSuffix(".jpg") }.count }
    check(await desk.holds("scan"), "the first run"); desk.docs.stop(desk.chat); same(pages(), 0, "it was stopped")
    desk.docs.goOn(desk.chat)
    await until { pages() == 2 }
    desk.release()
    await until { desk.runner.jobs.filter { FakeRunner.mode($0) == "scan" }.count == 2 }
    same(pages(), 2, "the second run has its pages"); desk.docs.stop(desk.chat); same(pages(), 0, "and loses them at the end of the chat")
    desk.docs.goOn(desk.chat); desk.letGo()
    await until { desk.store.files(desk.chat).first?.state == .ready }
    same(desk.docs.pages(file), ["a payslip", "a payslip"], "the third one finds the words"); same(pages(), 0, "and leaves no picture")
}

/// Files that are still being copied. The copying goes on in the background, also when the main thread ends Capiz.
@MainActor private func copiesLeave() async {
    for ends in [true, false] {
        let desk = Desk(), what = ends ? "quit" : "erased", go = DispatchSemaphore(value: 0), begun = DispatchSemaphore(value: 0)
        let files = (0..<4).map { made("letter-\($0).txt", Data("Dear landlord".utf8)) }
        DropIntake.testHookAfterFirstChunk = { path in if path.hasSuffix("letter-0.txt") { begun.signal(); go.wait() } }
        let taking = Task { @MainActor in await desk.docs.take(files, chat: desk.chat) }
        await until { begun.wait(timeout: .now()) == .success }
        check(desk.left.contains { $0.hasSuffix("/letter-0.txt") }, "\(what): the first one is there: \(desk.left)")
        if ends { desk.quit() } else { desk.erase(desk.chat) }
        go.signal()
        // The main thread stands still, as in the last moments of Capiz: what lies there now would stay.
        standStill(0.3)
        same(desk.left, [], "\(what): no copy comes back")
        let taken = await taking.value
        DropIntake.testHookAfterFirstChunk = nil
        same(taken.files.count, 0, "\(what): nothing was taken"); same(desk.left, [], "\(what): and nothing is left")
    }
}

/// What the reader keeps in memory of the files of a chat.
@MainActor private func textsLeave() async {
    for how in ["stop", "stop all"] {
        let desk = Desk()
        desk.runner.answer = { _ in FakeRunner.says(["{\"p\":1,\"t\":\"a private letter\"}"]) }
        desk.letGo()
        let mine = (await desk.docs.take([made("letter.txt", Data("Dear landlord".utf8))], chat: desk.chat)).files[0], chat = desk.store.createTemporary().id
        let theirs = (await desk.docs.take([made("letter.txt", Data("Dear landlord".utf8))], chat: chat)).files[0]
        await until { desk.store.files(desk.chat)[0].state == .ready && desk.store.files(chat).first?.state == .ready }
        // Without its file the text can only come out of the memory.
        for (file, chat) in [(mine, desk.chat), (theirs, chat)] { try! FileManager.default.removeItem(at: desk.store.folder(chat)!.appendingPathComponent("files/\(file.id)/.text.jsonl")) }
        same([desk.docs.pages(mine), desk.docs.pages(theirs)], [["a private letter"], ["a private letter"]], "\(how): the memory has both")
        desk.docs.stop(how == "stop" ? desk.chat : nil)
        same([desk.docs.pages(mine), desk.docs.pages(theirs)], [[], how == "stop" ? ["a private letter"] : []], "\(how): what it still has")
    }
}

/// What a crash left there goes at the next start. And whoever puts a link in the place of a folder of Capiz must not have something else removed by it.
@MainActor private func starts() {
    let manager = FileManager.default, desk = Desk(), data = desk.store.folder.deletingLastPathComponent()
    for path in ["t-\(desk.chat)/files/one/letter.txt", "two/page.html"] {
        let file = desk.tmp.appendingPathComponent(path)
        try! manager.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true); try! Data("Dear landlord".utf8).write(to: file)
    }
    func start() -> ChatDocs { ChatDocs(store: ChatStore(data: data, withoutKey: { $0 }), runner: desk.runner, app: data) }
    _ = start()
    same(desk.left, [], "a crash leaves nothing"); check(isKeptOut(desk.tmp), "and no backup takes what comes then")

    let other = Kit.work.appendingPathComponent("somebody"), theirs = other.appendingPathComponent("tmp/letter.txt")
    try! manager.createDirectory(at: theirs.deletingLastPathComponent(), withIntermediateDirectories: true); try! Data("Dear landlord".utf8).write(to: theirs)
    try! manager.removeItem(at: desk.tmp); try! manager.createSymbolicLink(at: desk.tmp, withDestinationURL: theirs.deletingLastPathComponent())
    let docs = start()
    check(isKeptOut(desk.tmp) && desk.left.isEmpty && manager.fileExists(atPath: theirs.path), "a start with a link in place of tmp")
    try! manager.removeItem(at: desk.store.folder); try! manager.createSymbolicLink(at: desk.store.folder, withDestinationURL: other)
    docs.endAll()
    check(manager.fileExists(atPath: theirs.path), "an end with a link in place of the whole folder")
}

/// `DropIntake` itself: the attachments of Hermes make their folder when the first file comes, a chat has made its own before.
@MainActor private func intakeWithoutRoot() {
    let root = Kit.work.appendingPathComponent("intake/files"), letter = made("letter.txt", Data("Dear landlord".utf8)), picture = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
    var environment = DropIntake.Environment(root: root, sensitiveRoots: [], folderTokens: DropIntake.FolderTokens())
    environment.makesRoot = false
    same(DropIntake.intake(urls: [letter], origin: "chat", env: environment).refused.map(\.reason), [.unreadable], "a file, and the folder is gone")
    if case .success = DropIntake.stage(data: picture, name: "a.png", origin: "chat", env: environment) { check(false, "a picture, and the folder is gone") }
    check(!FileManager.default.fileExists(atPath: root.deletingLastPathComponent().path), "it is not made again")
    environment.makesRoot = true
    same(DropIntake.intake(urls: [letter], origin: "drop", env: environment).items.count, 1, "Hermes: the folder is made")
    environment.makesRoot = false
    same(DropIntake.intake(urls: [letter], origin: "chat", env: environment).items.count, 1, "a folder that is there is used")
}
