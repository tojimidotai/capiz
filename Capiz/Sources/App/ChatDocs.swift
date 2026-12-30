import Foundation

/// Files of a chat: takes them in, has them read by the helper (`ChatReader`), and keeps what came out.
///
///     chats/<chat>/files/<file>/   <name>         the copy that `DropIntake` made
///                                  .text.jsonl    {"p":1,"t":"…"} for each page, exactly as it was read. With "s":true from text recognition. The
///                                                 last line of a page counts
///                                  .send.jpg      a picture as the model gets it, and .small.jpg for the page
///     tmp.noindex/t-<chat>/files/<file>/          the same for a temporary chat. `tmp.noindex` is emptied at every start and removed at the end of Capiz
///     tmp.noindex/<job>/                          web pages, their pictures and drawn pages on their way into the helper. They can come from a temporary
///                                                 chat, so none stays longer than the chat or the answer that wanted it
///     cache.noindex/                              what macOS compiles for text recognition, about 210 MB
///
/// Capiz itself never opens a foreign file: a small PDF can take 9 GB, and a hostile one could take over whoever reads it. What the helper
/// answers is not trusted either.
final class ChatDocs: ChatReading {
    var onChange: ((ChatFile) -> Void)?
    /// What `DropIntake` may take from where. The app sets `DropCoordinator.environment(root:)`, which also knows the homes of all Hermes agents.
    var environment: (URL) -> DropIntake.Environment = { root in
        let never = DropPolicy.sensitiveRoots(home: NSHomeDirectory(), hermesHomes: [])
        return DropIntake.Environment(root: root, sensitiveRoots: DropIntake.resolvedRoots(never), folderTokens: DropIntake.FolderTokens())
    }

    /// So long the helper may work on one file. A test gives less.
    var patience = ChatLimit.fileSeconds

    private let store: ChatStoring, runner: CodeRunning, app: URL, shield: URL
    private let tmp: URL, cache: URL
    /// The version of Capiz whose compiled pieces for text recognition have found nothing yet, see `runScan`.
    private var unsure: String?
    /// Who reads which file. Without its ticket a job throws away what it has.
    private var tickets: [String: Job] = [:]
    /// Counts the stops, for files that are still being copied.
    private var stops = 0, stopped: [String: Int] = [:]
    /// The pages that were drawn for text recognition, by file. The helper can work on them for two minutes, and they must not wait for that.
    private var drawings: [String: (chat: String, folder: URL)] = [:]
    private let texts = NSCache<NSString, Texts>()
    private let reading = ChatGate(2), looking = ChatGate(3), recognising = ChatGate(1)

    /// `app`: the program of Capiz, which is its own helper. `shield`: only a test names another one.
    init(store: ChatStoring, runner: CodeRunning, app: URL, shield: URL = URL(fileURLWithPath: "/usr/bin/sandbox-exec")) {
        (self.store, self.runner, self.app, self.shield) = (store, runner, app, shield)
        tmp = store.folder.appendingPathComponent("tmp.noindex", isDirectory: true)
        cache = store.folder.appendingPathComponent("cache.noindex", isDirectory: true)
        texts.totalCostLimit = 64 << 20
    }

    // MARK: - Taking files in

    @MainActor func take(_ urls: [URL], chat: String) async -> ChatTaken {
        // Capiz's own key lies in the data folder, which the lists of Hermes do not name.
        let key = DropIntake.resolvedRoots([store.folder.deletingLastPathComponent().appendingPathComponent("code").path])
        return await take(chat) { environment in
            var environment = environment
            environment.sensitiveRoots += key
            // Refused before they are copied, but a name that sounds like a secret keeps its own reason.
            let later = urls.filter { ["xlsx", "pptx"].contains(DropPolicy.ext($0.lastPathComponent)) && !DropPolicy.isSecretName($0.lastPathComponent) }
            let result = DropIntake.intake(urls: urls.filter { !later.contains($0) }, origin: "chat", env: environment)
            let full = Self.room(environment.root) < 1 << 20
            return (result.items, result.refused.map { ChatRefusal(name: $0.name, code: full && $0.reason == .unreadable ? .no_space : Self.code($0.reason)) }
                + later.map { ChatRefusal(name: DropPolicy.shownName($0.path), code: .file_type) })
        }
    }

    @MainActor func take(_ data: Data, mime: String, chat: String) async -> ChatTaken {
        let name = "Pasted picture." + (["image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp"][mime] ?? "none")
        return await take(chat) { environment in
            switch DropIntake.stage(data: data, name: name, origin: "chat", env: environment, accepting: .init(imagesOnly: true, maxItems: 1)) {
            case .success(let item): return ([item], [])
            case .failure(let refused):
                return ([], [ChatRefusal(name: name, code: refused.reason != .unreadable ? Self.code(refused.reason) : Self.room(environment.root) < 1 << 20 ? .no_space : .file_place)])
            }
        }
    }

    /// From the owner's phone, over the network: what its name promises has to be in it, and the copy is marked like a download. A phone can't fill the disk.
    @MainActor func take(_ data: Data, name: String, chat: String) async -> ChatTaken {
        if let refused = Self.refuses(name, size: data.count) { return ChatTaken(files: [], refused: [refused]) }
        return await take(chat) { environment in
            let shown = DropPolicy.shownName(name)
            guard Self.room(environment.root) > data.count + Self.spare else { return ([], [ChatRefusal(name: shown, code: .no_space)]) }
            switch DropIntake.stage(data: data, name: name, origin: "chat", env: environment, accepting: .init(maxItems: 1), quarantine: true) {
            case .success(let item): return ([item], [])
            // There is no other place on the phone from which it could come.
            case .failure(let refused): return ([], [ChatRefusal(name: shown, code: refused.reason == .unreadable ? .no_space : [.program, .package].contains(refused.reason) ? .file_type : Self.code(refused.reason))])
            }
        }
    }
    private static let spare = 1 << 30

    /// What the name and the size say already, before anything of the file is there.
    static func refuses(_ name: String, size: Int) -> ChatRefusal? {
        let end = DropPolicy.ext(name), kind = DropPolicy.kindByName(name)
        func no(_ code: ChatErrorCode) -> ChatRefusal { ChatRefusal(name: DropPolicy.shownName(name), code: code) }
        if DropPolicy.isSecretName(name) || DropPolicy.isSecretName(DropPolicy.shownName(name)) { return no(.file_secret) }
        guard let kind, !["xlsx", "pptx"].contains(end) else { return no(.file_type) }
        return size > DropPolicy.maxBytes(for: kind) ? no(.file_big) : nil
    }

    /// `copy` runs in the background. Everything after it is on the main thread again.
    @MainActor private func take(_ chat: String, _ copy: @escaping (DropIntake.Environment) -> ([DropIntake.Item], [ChatRefusal])) async -> ChatTaken {
        guard let home = store.folder(chat) else { return ChatTaken(files: [], refused: [ChatRefusal(name: "item", code: .gone)]) }
        let files = home.appendingPathComponent("files", isDirectory: true)
        guard CodeDisk.folder(files) else { return ChatTaken(files: [], refused: [ChatRefusal(name: "item", code: .no_space)]) }
        // The chat can be erased, or Capiz can end, while the files are copied. Then their folder is gone, and no file may bring it back.
        var environment = environment(files)
        environment.makesRoot = false
        let before = (stops, stopped[chat])
        let (items, refused) = await Task.detached { [environment] in copy(environment) }.value
        var out = ChatTaken(files: [], refused: refused)
        for item in items {
            let clean = ChatText.line(item.name.precomposedStringWithCanonicalMapping, ChatLimit.fileName), name = clean.isEmpty ? "item" : clean
            let new = ChatFile(id: item.id, chat: chat, n: 0, name: name, kind: Self.kind(item), size: item.size, state: .reading)
            let many = store.files(chat).count >= ChatLimit.filesPerChat
            if (stops, stopped[chat]) == before, !many, let kept = store.save(new) {
                out.files.append(kept)
                begin(kept)
                continue
            }
            out.refused.append(ChatRefusal(name: name, code: many ? .file_many : store.chat(chat) == nil || (stops, stopped[chat]) != before ? .gone : .no_space))
            let folder = item.file.deletingLastPathComponent()
            await Task.detached { try? FileManager.default.removeItem(at: folder) }.value
        }
        return out
    }

    private static func kind(_ item: DropIntake.Item) -> ChatFile.Kind {
        if item.kind == .image { return .picture }
        let end = DropPolicy.ext(item.name)
        return end == "pdf" ? .pdf : DropPolicy.documentExtensions[end] == nil ? .text : .document
    }

    private static func code(_ reason: DropPolicy.Reason) -> ChatErrorCode {
        switch reason {
        case .link, .package, .program, .folder, .unreadable, .room: return .file_place
        case .secret: return .file_secret
        case .icloud: return .file_cloud
        case .tooLarge: return .file_big
        case .count: return .file_many
        case .type: return .file_type
        }
    }

    /// Free bytes on the disk of this folder.
    private static func room(_ folder: URL) -> Int {
        var info = statfs()
        return statfs(folder.path, &info) == 0 ? Int(clamping: UInt64(info.f_bavail) * UInt64(info.f_bsize)) : .max
    }

    // MARK: - Where things are

    /// `files/<file>`, if that is a real folder of this chat.
    private func home(_ file: ChatFile) -> URL? {
        guard CodeField.id.accepts(file.id), let chat = store.folder(file.chat) else { return nil }
        let files = chat.appendingPathComponent("files", isDirectory: true), own = files.appendingPathComponent(file.id, isDirectory: true)
        return Self.isFolder(files) && Self.isFolder(own) ? own : nil
    }

    private static func isFolder(_ url: URL) -> Bool {
        var info = stat()
        return lstat(url.path, &info) == 0 && (info.st_mode & S_IFMT) == S_IFDIR && info.st_uid == getuid()
    }

    func original(_ file: ChatFile) -> URL? {
        guard let home = home(file) else { return nil }
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: home.path)) ?? []).filter { !$0.hasPrefix(".") }
        guard names.count == 1 else { return nil }
        let url = home.appendingPathComponent(names[0])
        return CodeDisk.size(url) == nil ? nil : url
    }

    // MARK: - Texts of the pages

    fileprivate final class Texts {
        var pages: [String] = [], scanned: Set<Int> = [], size = 0
        /// Pages without letters where recognition has not looked yet.
        var waiting: [Int] { pages.indices.filter { !scanned.contains($0 + 1) && !ChatField.hasLetter(pages[$0]) }.map { $0 + 1 } }
        /// True: it belongs where it stands.
        func put(_ page: Int, _ text: String, scanned found: Bool) -> Bool {
            guard page > 0, page <= pages.count + 1 else { return false }
            if page == pages.count + 1 { pages.append(text) } else { size -= pages[page - 1].utf16.count; pages[page - 1] = text }
            size += text.utf16.count
            if found { scanned.insert(page) }
            return true
        }
        func copy() -> Texts {
            let new = Texts()
            (new.pages, new.scanned, new.size) = (pages, scanned, size)
            return new
        }
    }

    func pages(_ file: ChatFile) -> [String] {
        guard file.kind != .picture, file.state != .failed, let home = home(file) else { return [] }
        return read(home, file.id).pages
    }

    private func read(_ home: URL, _ id: String) -> Texts {
        if let known = texts.object(forKey: id as NSString) { return known }
        let found = Texts()
        for line in (CodeDisk.read(home.appendingPathComponent(".text.jsonl")) ?? Data()).split(separator: 10) {
            guard let line = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any], let page = line["p"] as? Int, let text = line["t"] as? String else { continue }
            _ = found.put(page, text, scanned: line["s"] as? Bool == true)
        }
        keep(found, id)
        return found
    }

    private func keep(_ found: Texts, _ id: String) { texts.setObject(found, forKey: id as NSString, cost: 2 * found.size + 1_000) }

    /// Adds lines to `.text.jsonl`. False: the disk is full, or something else lies there.
    private func write(_ lines: [[String: Any]], _ home: URL) -> Bool {
        let fd = open(home.appendingPathComponent(".text.jsonl").path, O_RDWR | O_CREAT | O_APPEND | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        // After a crash the last line can be half: it must not spoil the next one.
        var last: UInt8 = 10
        let end = lseek(fd, 0, SEEK_END)
        if end > 0 { pread(fd, &last, 1, end - 1) }
        var data = last == 10 ? Data() : Data([10])
        for line in lines {
            guard let json = try? JSONSerialization.data(withJSONObject: line, options: [.sortedKeys, .withoutEscapingSlashes]) else { return false }
            data += json + Data([10])
        }
        return CodeDisk.writeAll(data, to: fd) && (fcntl(fd, F_BARRIERFSYNC) == 0 || fsync(fd) == 0)
    }

    // MARK: - Reading

    private struct Job { let id: String, chat: String, ticket = UUID(), first: URL, time = Time() }
    /// How long the helper has worked on a file, without the time it waited for others.
    @MainActor private final class Time { nonisolated init() {}; var spent = 0.0 }

    /// Where its file lies now: the folder moves when a temporary chat is kept.
    private func home(_ job: Job) -> URL { store.folder(job.chat)?.appendingPathComponent("files/\(job.id)", isDirectory: true) ?? job.first }

    /// `folder`: pages that were drawn, instead of the file itself.
    @MainActor private func work(_ job: Job, _ mode: ChatReader.Mode, _ numbers: [Int] = [], folder: URL? = nil) async -> Result<[[String: Any]], ChatError> {
        let start = ProcessInfo.processInfo.systemUptime, place = folder ?? home(job)
        defer { job.time.spent += ProcessInfo.processInfo.systemUptime - start }
        let answer = await run(mode, place, numbers)
        // It moved before the helper had opened it.
        guard case .failure = answer, folder == nil, counts(job), home(job) != place else { return answer }
        return await run(mode, home(job), numbers)
    }

    /// `click`: the pages were read before, and the owner wants the text in the pictures.
    @MainActor private func begin(_ file: ChatFile, click: Bool = false) {
        guard let home = home(file) else {
            // Somebody took its folder away. Without a word a question would wait for it for ever.
            var file = file
            (file.state, file.error, file.preparing) = (.failed, .file_broken, nil)
            onChange?(store.save(file) ?? file)
            return
        }
        let job = Job(id: file.id, chat: file.chat, first: home)
        tickets[file.id] = job
        Task { @MainActor in
            await reading.enter()
            defer { reading.leave() }
            guard counts(job) else { return }
            switch file.kind {
            case .picture: await readPicture(job)
            case .pdf: await readPages(job, click: click)
            case .document, .text: await readText(job)
            }
            if counts(job) { tickets[job.id] = nil }
        }
    }

    private func counts(_ job: Job) -> Bool { tickets[job.id]?.ticket == job.ticket }

    /// The store has the entry as it is now: the center may have changed it meanwhile.
    private func change(_ job: Job, _ set: (inout ChatFile) -> Void) {
        guard counts(job) else { return }
        guard var file = store.files(job.chat).first(where: { $0.id == job.id }) else { tickets[job.id] = nil; return }
        set(&file)
        if let kept = store.save(file) { onChange?(kept); return }
        tickets[job.id] = nil
        guard store.chat(job.chat) != nil else { return }
        (file.state, file.error, file.preparing) = (.failed, .no_space, nil)
        onChange?(store.save(file) ?? file)
    }

    /// Of a temporary chat nothing is written down, not even that it had a file.
    private func log(_ job: Job, _ what: String) {
        if store.chat(job.chat)?.temporary != true { Log.info("chat: file \(job.id) \(what)") }
    }

    private func fail(_ job: Job, _ code: ChatErrorCode) {
        log(job, code.rawValue)
        change(job) { ($0.state, $0.error, $0.preparing) = (.failed, code, nil) }
    }

    @MainActor private func readPicture(_ job: Job) async {
        let answer = await work(job, .picture)
        guard counts(job) else { return }
        guard case .success(let lines) = answer else { return fail(job, answer.code) }
        for name in ["send", "small"] {
            guard let data = lines.compactMap({ $0[name] as? String }).first.flatMap({ Data(base64Encoded: $0) }), ChatJPEG.size(data) != nil else { return fail(job, .file_broken) }
            guard CodeDisk.write(data: data, to: home(job).appendingPathComponent(".\(name).jpg")) else { return fail(job, .no_space) }
        }
        change(job) { ($0.state, $0.done) = (.ready, 1) }
    }

    @MainActor private func readText(_ job: Job) async {
        let answer = await work(job, .text, [1, 1])
        guard counts(job) else { return }
        guard case .success(let lines) = answer else { return fail(job, answer.code) }
        guard let text = lines.compactMap({ $0["t"] as? String }).first, ChatField.hasLetter(text) else { return fail(job, .file_empty) }
        let found = Texts(), whole = ChatText.cut(text, ChatLimit.fileText)
        _ = found.put(1, whole, scanned: false)
        guard write([["p": 1, "t": whole]], home(job)) else { return fail(job, .no_space) }
        keep(found, job.id)
        change(job) { ($0.state, $0.done) = (.ready, 1) }
    }

    /// In portions: each is one run of the helper, that keeps PDFKit small, shows how far it is, and lets it be stopped in between. A file that takes
    /// too long is read as far as it came, and the page of Chat says which pages are missing.
    @MainActor private func readPages(_ job: Job, click: Bool) async {
        var found = read(home(job), job.id).copy(), of = Int.max, full = false, late = false
        if let known = store.files(job.chat).first(where: { $0.id == job.id }), known.pages > 0 { (of, full) = (known.pages, found.size >= ChatLimit.fileText) }
        while found.pages.count < of, !full, !click, job.time.spent < patience {
            let first = found.pages.count + 1
            let answer = await work(job, .text, [first, first + ChatLimit.portion - 1])
            guard counts(job) else { return }
            // One portion that needs too much does not take away the pages before it.
            if answer.code == .file_heavy, !found.pages.isEmpty { late = true; break }
            guard case .success(let lines) = answer else { return fail(job, answer.code) }
            guard let count = lines.compactMap({ $0["pages"] as? Int }).first, count > 0 else { return fail(job, .file_broken) }
            of = min(count, ChatLimit.pages)
            var new: [[String: Any]] = []
            found = found.copy()
            for line in lines {
                guard let page = line["p"] as? Int, let text = line["t"] as? String else { continue }
                // Whole pages only: a mark on half a page would point to nothing.
                if page > of || !found.pages.isEmpty && found.size + text.utf16.count > ChatLimit.fileText { full = true; break }
                guard page == found.pages.count + 1, found.put(page, text, scanned: false) else { return fail(job, .file_broken) }
                new.append(["p": page, "t": text])
            }
            guard !new.isEmpty || full else { return fail(job, .file_broken) }
            guard write(new, home(job)) else { return fail(job, .no_space) }
            keep(found, job.id)
            change(job) { ($0.pages, $0.done, $0.noText) = (of, found.pages.count, found.waiting.count) }
            guard counts(job) else { return }
            // A long file lets the others go first now and then.
            if found.pages.count < of, !full { reading.leave(); await reading.enter() }
            guard counts(job) else { return }
        }
        late = late || !click && !full && found.pages.count < of
        if late { log(job, "took too long, \(found.pages.count) of \(of) pages") }
        job.time.spent = 0
        let error = await recognise(job, Array(found.waiting.prefix(click ? ChatLimit.scanAll : ChatLimit.scanAtOnce))) ?? (late ? .file_heavy : nil)
        guard counts(job) else { return }
        let end = read(home(job), job.id)
        guard end.pages.contains(where: ChatField.hasLetter) else { return fail(job, error ?? .file_empty) }
        change(job) { ($0.state, $0.error, $0.preparing) = (.ready, nil, nil) }
    }

    // MARK: - Text recognition

    @MainActor func scan(_ file: ChatFile) async -> ChatFile {
        guard var file = store.files(file.chat).first(where: { $0.id == file.id }) else { return file }
        guard file.kind == .pdf, file.noText > 0, tickets[file.id] == nil, home(file) != nil else { return file }
        (file.state, file.error) = (.reading, nil)
        guard let kept = store.save(file) else { return file }
        begin(kept, click: true)
        return kept
    }

    /// The tight helper draws the pages, a second one with wider rules sees only these pictures. nil: nothing went wrong; pages for which there was
    /// no time stay without text.
    @MainActor private func recognise(_ job: Job, _ pages: [Int]) async -> ChatErrorCode? {
        for start in stride(from: 0, to: pages.count, by: ChatLimit.scanPortion) where job.time.spent < patience {
            let part = Array(pages[start..<min(start + ChatLimit.scanPortion, pages.count)])
            guard let folder = jobFolder() else { return .no_space }
            drawings[job.id] = (job.chat, folder)
            defer {
                Self.remove(folder)
                if drawings[job.id]?.folder == folder { drawings[job.id] = nil }        // else they are of a newer run
            }
            var drawn = Set<Int>()
            for page in part where job.time.spent < patience {
                var answer = await work(job, .draw, [page, 0, 0, 0])
                guard counts(job) else { return nil }
                if case .failure(let error) = answer, error.code == .file_broken {
                    answer = await work(job, .draw, [page, 0, 0, 0])
                    guard counts(job) else { return nil }
                }
                // One damaged page does not stop the others. One that takes all the time or memory does.
                if case .failure(let error) = answer, error.code != .file_broken { return error.code }
                guard let picture = answer.lines.compactMap({ $0["draw"] as? String }).first.flatMap({ Data(base64Encoded: $0) }), ChatJPEG.size(picture) != nil else { continue }
                guard CodeDisk.write(data: picture, to: folder.appendingPathComponent("\(page).jpg")) else { return .no_space }
                drawn.insert(page)
            }
            var texts: [Int: String] = [:]
            if !drawn.isEmpty {
                await recognising.enter()
                let answer = counts(job) ? await runScan(job, folder) : .success([])
                recognising.leave()
                guard counts(job) else { return nil }
                if case .failure(let error) = answer { return error.code }
                for line in answer.lines { if let page = line["p"] as? Int, drawn.contains(page), let text = line["t"] as? String { texts[page] = text } }
            }
            let found = read(home(job), job.id).copy()
            var new: [[String: Any]] = []
            // A page that could not be drawn or looked at stays one without text, and the page of Chat says so.
            for page in part {
                guard let text = texts[page].map({ ChatText.cut($0, ChatLimit.pageText) }) else { continue }
                guard found.size + text.utf16.count <= ChatLimit.fileText else { return nil }
                _ = found.put(page, text, scanned: true)
                new.append(["p": page, "s": true, "t": text])
            }
            guard new.isEmpty || write(new, home(job)) else { return .no_space }
            keep(found, job.id)
            change(job) { ($0.noText, $0.preparing) = (found.waiting.count, nil) }
            guard counts(job) else { return nil }
        }
        return nil
    }

    /// The first time after an update of Capiz or macOS all of it is compiled again, which takes about 25 s: the page says so. The old pieces go.
    /// Now and then macOS compiles pieces that find nothing, without any error, and with them every later scan would count as white too. So they are
    /// kept only when they have found something. If not, they are made once more, and then used until Capiz ends.
    @MainActor private func runScan(_ job: Job, _ folder: URL) async -> Result<[[String: Any]], ChatError> {
        guard let version = Self.version(of: app) else { return .failure(ChatError(.file_guard)) }
        let note = cache.appendingPathComponent(".capiz"), known = unsure == version || CodeDisk.read(note, limit: 400) == Data(version.utf8)
        for again in [false, true] {
            if !known {
                change(job) { $0.preparing = true }
                let old = cache
                await Task.detached { try? FileManager.default.removeItem(at: old) }.value
            }
            guard CodeDisk.folder(cache) else { return .failure(ChatError(.no_space)) }
            let answer = await work(job, .scan, folder: folder)
            guard !known, case .success(let lines) = answer else { return answer }
            if lines.contains(where: { ($0["t"] as? String)?.isEmpty == false }) { CodeDisk.write(data: Data(version.utf8), to: note); return answer }
            if again { unsure = version }
            if again || !counts(job) { return answer }
        }
        return .success([])
    }

    private static func version(of app: URL) -> String? {
        var info = stat()
        guard stat(app.path, &info) == 0 else { return nil }
        return "\(info.st_ino) \(info.st_size) \(info.st_mtimespec.tv_sec) \(ProcessInfo.processInfo.operatingSystemVersionString)"
    }

    // MARK: - What the owner looks at

    func sent(_ file: ChatFile) -> ChatImage? { stored(file, ".send.jpg") }
    func small(_ file: ChatFile) -> ChatImage? { stored(file, ".small.jpg") }

    private func stored(_ file: ChatFile, _ name: String) -> ChatImage? {
        guard file.kind == .picture, let home = home(file), let data = CodeDisk.read(home.appendingPathComponent(name)) else { return nil }
        return Self.image(data, marks: [])
    }

    private static func image(_ data: Data, marks: [[Double]]) -> ChatImage? {
        ChatJPEG.size(data).map { ChatImage(mime: "image/jpeg", base64: data.base64EncodedString(), w: $0.w, h: $0.h, marks: marks) }
    }

    @MainActor func picture(_ file: ChatFile, page: Int?, passage: Range<Int>?) async -> Result<ChatImage, ChatError> {
        guard let page else { return sent(file).map { .success($0) } ?? .failure(ChatError(.not_now)) }
        guard file.kind == .pdf, let first = home(file) else { return .failure(ChatError(.not_now)) }
        let found = read(first, file.id)
        guard found.pages.indices.contains(page - 1) else { return .failure(ChatError(.not_now)) }
        // Recognised letters have no places in the PDF.
        let letters = found.scanned.contains(page) ? 0 : found.pages[page - 1].utf16.count
        let place = passage.flatMap { !$0.isEmpty && $0.lowerBound >= 0 && $0.upperBound <= letters ? $0 : nil } ?? 0..<0
        await looking.enter()
        defer { looking.leave() }
        let answer = await run(.draw, home(file) ?? first, [page, place.lowerBound, place.count, letters])
        guard case .success(let lines) = answer else { return .failure(ChatError(answer.code)) }
        let marks = lines.compactMap { $0["marks"] as? [[Double]] }.first ?? []
        guard let data = lines.compactMap({ $0["draw"] as? String }).first.flatMap({ Data(base64Encoded: $0) }),
              let image = Self.image(data, marks: marks.prefix(200).filter { $0.count == 4 && $0.allSatisfy { (0...1).contains($0) } }) else { return .failure(ChatError(.file_broken)) }
        return .success(image)
    }

    @MainActor func webText(_ data: Data, kind: ChatWebKind) async -> Result<(title: String, text: String, pictures: [ChatWebImage]), ChatError> {
        guard DropPolicy.looksLikeText([UInt8](data.prefix(DropPolicy.headBytes))) else { return .failure(ChatError(.page_kind)) }
        let answer = await look(.web, data, kind == .html ? "page.html" : "page.txt")
        guard case .success(let lines) = answer else { return .failure(ChatError(answer.code == .file_guard ? .file_guard : .page_none)) }
        guard let page = lines.first(where: { $0["t"] is String }), let text = page["t"] as? String else { return .failure(ChatError(.page_none)) }
        guard ChatField.hasLetter(text) else { return .failure(ChatError(kind == .html ? .page_empty : .page_none)) }
        let pictures = (page["pictures"] as? [[String: Any]] ?? []).prefix(ChatHTML.most).compactMap { one -> ChatWebImage? in
            guard let url = one["url"] as? String, !url.isEmpty, url.utf16.count <= ChatLimit.url else { return nil }
            func size(_ name: String) -> Int { min(max(0, one[name] as? Int ?? 0), 999_999) }
            return ChatWebImage(url: url, alt: ChatText.line(one["alt"] as? String ?? "", ChatLimit.webPictureAlt), w: size("w"), h: size("h"))
        }
        return .success((ChatText.line(page["title"] as? String ?? "", ChatLimit.sourceTitle), text, pictures))
    }

    @MainActor func webPicture(_ data: Data) async -> Result<ChatImage, ChatError> {
        guard data.count <= ChatLimit.webPictureBytes else { return .failure(ChatError(.page_kind)) }
        let answer = await look(.webPicture, data, "picture")
        guard let jpeg = answer.lines.compactMap({ $0["send"] as? String }).first.flatMap({ Data(base64Encoded: $0) }),
              let image = Self.image(jpeg, marks: []), max(image.w, image.h) <= ChatLimit.webPictureSide else {
            return .failure(ChatError(answer.code == .file_guard ? .file_guard : .page_kind))
        }
        return .success(image)
    }

    /// Something from the web, in a folder of its own. When nobody waits for it any more, because the answer was stopped or the chat was erased, the folder
    /// goes at once, and the helper ends by itself.
    @MainActor private func look(_ mode: ChatReader.Mode, _ data: Data, _ name: String) async -> Result<[[String: Any]], ChatError> {
        await looking.enter()
        defer { looking.leave() }
        guard !Task.isCancelled, let folder = jobFolder() else { return .failure(ChatError(.no_space)) }
        defer { Self.remove(folder) }
        guard CodeDisk.write(data: data, to: folder.appendingPathComponent(name)) else { return .failure(ChatError(.no_space)) }
        return await withTaskCancellationHandler { await run(mode, folder) } onCancel: { Self.remove(folder) }
    }

    // MARK: - Going on, stopping, removing

    func goOn(_ chat: String) {
        for var file in store.files(chat) where (file.state == .reading || file.error == .no_space) && tickets[file.id] == nil {
            // There was no room on the disk. If there still is none, it stays as it is.
            if file.state != .reading {
                (file.state, file.error) = (.reading, nil)
                guard let kept = store.save(file) else { continue }
                file = kept
                onChange?(kept)
            }
            Task { @MainActor [file] in if tickets[file.id] == nil { begin(file) } }
        }
    }

    func stop(_ chat: String?) {
        if let chat { stopped[chat, default: 0] += 1 } else { stops += 1 }
        tickets = tickets.filter { chat != nil && $0.value.chat != chat }
        for (id, drawing) in drawings where chat == nil || drawing.chat == chat { undraw(id) }
        if let chat { store.files(chat).forEach { texts.removeObject(forKey: $0.id as NSString) } } else { texts.removeAllObjects() }
    }

    private func undraw(_ file: String) { if let drawing = drawings.removeValue(forKey: file) { Self.remove(drawing.folder) } }

    /// The very last step of Chat when Capiz ends. A page that is being read belongs to no chat, and what would clean up behind the helper does not run any more.
    func endAll() {
        stop(nil)
        if Self.isFolder(store.folder) { Self.remove(tmp) }
    }

    @MainActor func remove(_ file: ChatFile) async {
        tickets[file.id] = nil
        undraw(file.id)
        texts.removeObject(forKey: file.id as NSString)
        guard let home = home(file) else { return }
        await Task.detached { try? FileManager.default.removeItem(at: home) }.value
    }

    // MARK: - The helper

    /// For everything foreign: one program, one folder to read, nothing to write, no network, no memory shared with others, no other service (heic
    /// pictures need one) and no driver of macOS (they need one too).
    static let tight = """
    (version 1)(allow default)(deny network*)(deny process-fork)(deny process-exec*)(allow process-exec (literal (param "APP")))
    (deny mach-lookup)(allow mach-lookup (global-name-regex #"^com\\.apple\\.coremedia\\."))(deny appleevent-send)(deny signal (target others))
    (deny iokit-open*)(allow iokit-open* (iokit-user-client-class "IOSurfaceRootUserClient"))(deny ipc-posix-shm*)(deny ipc-posix-sem*)(deny ipc-sysv*)(deny system-socket)
    (deny file-write*)(allow file-write-data (literal "/dev/null"))
    (deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/folders") (subpath "/private/tmp"))
    (allow file-read-metadata)(allow file-read* (literal (param "APP")) (subpath (param "JOB")))
    """
    /// Text recognition has to ask macOS and to store what it compiles. It sees only pictures that the tight helper drew.
    static let forScans = """
    (version 1)(allow default)(deny network*)(deny process-fork)(deny process-exec*)(allow process-exec (literal (param "APP")))(deny appleevent-send)(deny file-write*)(allow file-write* (subpath (param "CACHE")) (literal "/dev/null"))
    """

    /// One job of the helper. Nothing of the owner stands in the arguments, every user of this Mac can see them: no name of a file, no words.
    private func run(_ mode: ChatReader.Mode, _ folder: URL, _ numbers: [Int] = []) async -> Result<[[String: Any]], ChatError> {
        guard FileManager.default.isExecutableFile(atPath: shield.path), let app = Self.real(app), let place = Self.real(folder) else { return .failure(ChatError(.file_guard)) }
        var rules = ["-D", "APP=\(app)", "-D", "JOB=\(place)", "-p", Self.tight], environment: [String: String] = [:]
        if mode == .scan {
            guard let cache = Self.real(cache) else { return .failure(ChatError(.no_space)) }
            rules = ["-D", "APP=\(app)", "-D", "CACHE=\(cache)", "-p", Self.forScans]
            environment = ["CFFIXED_USER_HOME": cache]
        }
        let result = await runner.run(CodeJob(program: shield, arguments: rules + [app, ChatReader.argument, mode.rawValue, place] + numbers.map(String.init),
                                              folder: URL(fileURLWithPath: place), environment: environment, byteLimit: ChatLimit.readerOutput,
                                              seconds: Self.seconds(mode)))
        if result.timedOut || result.cut { return .failure(ChatError(.file_heavy)) }
        let lines = result.output.split(separator: 10).compactMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
        // Without its first word the helper did not even begin: macOS refused the rules.
        guard lines.first?["start"] != nil else { return .failure(ChatError(.file_guard)) }
        switch result.status.flatMap(ChatReader.End.init) {
        case .done where lines.last?["end"] != nil: return .success(lines)
        case .locked: return .failure(ChatError(.file_locked))
        case .heavy: return .failure(ChatError(.file_heavy))
        case .empty: return .failure(ChatError(.file_empty))
        default: return .failure(ChatError(.file_broken))
        }
    }

    private static func seconds(_ mode: ChatReader.Mode) -> Double {
        switch mode {
        case .scan: return ChatLimit.scanSeconds
        case .webPicture: return ChatLimit.webPictureSeconds            // later nobody waits for it any more
        default: return ChatLimit.readerSeconds
        }
    }

    /// The rules of macOS count for real paths only.
    private static func real(_ url: URL) -> String? {
        guard let path = realpath(url.path, nil) else { return nil }
        defer { free(path) }
        return String(cString: path)
    }

    private func jobFolder() -> URL? {
        var folder = tmp.appendingPathComponent(UUID().uuidString.lowercased(), isDirectory: true)
        guard CodeDisk.folder(tmp), CodeDisk.folder(folder) else { return nil }
        // `tmp.noindex` itself was marked by the store, but it may have been made again since.
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        return folder
    }

    /// Of a link only the link.
    private static func remove(_ folder: URL) { try? FileManager.default.removeItem(at: folder) }
}

private extension Result where Success == [[String: Any]], Failure == ChatError {
    var lines: [[String: Any]] { (try? get()) ?? [] }
    var code: ChatErrorCode { if case .failure(let error) = self { return error.code }; return .file_broken }
}

/// Lets only so many in at once; the others wait in line.
@MainActor private final class ChatGate {
    private var free: Int, waiting: [CheckedContinuation<Void, Never>] = []
    nonisolated init(_ size: Int) { free = size }
    func enter() async {
        if free > 0 { free -= 1; return }
        await withCheckedContinuation { waiting.append($0) }
    }
    func leave() { if waiting.isEmpty { free += 1 } else { waiting.removeFirst().resume() } }
}

/// How large a JPEG is, from its head. Capiz itself decodes nothing that came out of the helper.
enum ChatJPEG {
    static func size(_ data: Data) -> (w: Int, h: Int)? {
        let bytes = [UInt8](data.prefix(256 << 10))
        guard bytes.count > 4, bytes[0] == 0xFF, bytes[1] == 0xD8 else { return nil }
        var at = 2
        while at + 9 < bytes.count, bytes[at] == 0xFF {
            let mark = bytes[at + 1], length = Int(bytes[at + 2]) << 8 | Int(bytes[at + 3])
            if (0xC0...0xCF).contains(mark), ![0xC4, 0xC8, 0xCC].contains(mark) {
                let h = Int(bytes[at + 5]) << 8 | Int(bytes[at + 6]), w = Int(bytes[at + 7]) << 8 | Int(bytes[at + 8])
                return w > 0 && h > 0 ? (w, h) : nil
            }
            guard length >= 2 else { return nil }
            at += 2 + length
        }
        return nil
    }
}

// MARK: - The closest passage

/// Finds the place in a page that a sentence of the model most likely rests on: one to three sentences that share the most numbers and words with
/// it. It compares letters and knows nothing about meaning, so it proves nothing; the page calls it "closest passage".
enum ChatPassage: ChatPassaging {
    private static let numberWeight = 3.0, digitWeight = 1.0, wordWeight = 1.0
    private static let least = 3.0                  // what a passage must reach
    private static let share = 0.25                 // and without a common number, so much of the words of the sentence
    private static let perSentence = 1.0            // each further sentence must bring more than this
    private static let longest = 400                // a "sentence" without an end is cut there

    static func find(_ near: String, in text: String) -> Range<Int>? {
        var wanted: [String: Double] = [:]
        let plain = near.replacingOccurrences(of: ChatMark.group, with: " ", options: .regularExpression)
        for word in words(Array(plain.utf16)) { wanted[word.key] = word.weight }
        let total = wanted.values.reduce(0, +)
        guard total > 0 else { return nil }
        let units = Array(text.utf16), found = words(units).filter { wanted[$0.key] != nil }
        guard !found.isEmpty else { return nil }
        let sentences = self.sentences(units)

        // The words that count, by sentence. Both lists are in the order of the text.
        var inside: [[(key: String, weight: Double)]] = Array(repeating: [], count: sentences.count), next = 0
        for word in found {
            while next < sentences.count, sentences[next].upperBound <= word.at { next += 1 }
            guard next < sentences.count else { break }
            if sentences[next].contains(word.at) { inside[next].append((word.key, word.weight)) }
        }
        var best: (value: Double, length: Int, place: Range<Int>)?
        for first in sentences.indices where !inside[first].isEmpty {
            var seen = Set<String>(), score = 0.0, number = false
            for last in first..<min(first + 3, sentences.count) {
                for word in inside[last] where seen.insert(word.key).inserted { score += word.weight; if word.weight == numberWeight { number = true } }
                guard !inside[last].isEmpty, score >= least && (number || score >= share * total) || score == total && score >= 2 else { continue }
                let value = score - perSentence * Double(last - first), place = sentences[first].lowerBound..<sentences[last].upperBound
                if best.map({ value > $0.value || value == $0.value && place.count < $0.length }) ?? true { best = (value, place.count, place) }
            }
        }
        return best?.place
    }

    // MARK: Words and numbers

    /// `key`: how it is compared. Numbers without the marks between their digits ("7,350.00" is 7350), words without capitals and accents and only
    /// their first six letters, so that "deposit" finds "deposits". Scripts without blanks: pairs of letters.
    private static func words(_ text: [UInt16]) -> [(key: String, weight: Double, at: Int)] {
        var out: [(String, Double, Int)] = [], at = 0
        while at < text.count {
            let kind = Kind(text, at)
            switch kind {
            case .digit:
                let start = at
                var end = at, letters = false
                while end < text.count {
                    let now = Kind(text, end)
                    if now == .digit { end += 1; continue }
                    if now == .letter { letters = true; end += 1; continue }
                    guard isBetween(text[end]), end + 1 < text.count, Kind(text, end + 1) == .digit, !letters else { break }
                    end += 1
                }
                let key = letters ? word(text[start..<end]) : number(text[start..<end])
                out.append((key, key.utf16.count > 1 ? numberWeight : digitWeight, start))
                at = end
            case .letter:
                let start = at
                var letters: [UInt16] = []
                while at < text.count {
                    let now = Kind(text, at)
                    if now == .letter || now == .digit { letters.append(text[at]); at += 1; continue }
                    // A word that was divided at the end of a line.
                    guard text[at] == 0x2D || text[at] == 0xAD, at + 2 < text.count, text[at + 1] == 10, Kind(text, at + 2) == .letter, isSmall(text[at + 2]) else { break }
                    at += 2
                }
                let key = word(letters[...])
                if letters.contains(where: { Kind.isDigit($0) }) { out.append((key, numberWeight, start)) }
                else if key.count > 3 { out.append((String(key.prefix(6)), wordWeight, start)) }
            case .sign:
                if at + 1 < text.count, Kind(text, at + 1) == .sign { out.append((String(decoding: text[at...(at + 1)], as: UTF16.self), wordWeight / 2, at)) }
                at += 1
            case .other: at += 1
            }
        }
        return out
    }

    private enum Kind {
        case letter, digit, sign, other
        static func isDigit(_ unit: UInt16) -> Bool { (48...57).contains(unit) }
        init(_ text: [UInt16], _ at: Int) {
            let unit = text[at]
            if unit < 128 { self = Kind.isDigit(unit) ? .digit : (65...90).contains(unit) || (97...122).contains(unit) ? .letter : .other; return }
            // Chinese, Japanese, Korean, Thai: words are not divided by blanks, or shorter than four letters.
            if (0x3040...0x30FF).contains(unit) || (0x3400...0x9FFF).contains(unit) || (0xAC00...0xD7A3).contains(unit) || (0x0E01...0x0E4E).contains(unit) { self = .sign; return }
            guard let letter = Unicode.Scalar(unit) else { self = .other; return }
            self = letter.properties.isAlphabetic || letter.properties.generalCategory == .nonspacingMark ? .letter : .other
        }
    }

    private static func isBetween(_ unit: UInt16) -> Bool { [0x2C, 0x2E, 0x27, 0x2019, 0xA0, 0x202F, 0x2009].contains(unit) }      // , . ' ’ and narrow blanks
    private static func isSmall(_ unit: UInt16) -> Bool { Unicode.Scalar(unit)?.properties.isLowercase ?? false }

    private static func word(_ units: ArraySlice<UInt16>) -> String {
        if units.allSatisfy({ $0 < 128 }) { return String(decoding: units.map { (65...90).contains($0) ? $0 + 32 : $0 }, as: UTF16.self) }
        return String(decoding: units, as: UTF16.self).precomposedStringWithCompatibilityMapping
            .folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    }

    /// One or two digits after the last mark are a fraction, everything else are thousands. A fraction of zeros is none.
    private static func number(_ units: ArraySlice<UInt16>) -> String {
        let parts = units.split { !Kind.isDigit($0) }.map { String(decoding: $0, as: UTF16.self) }
        guard parts.count > 1, let last = parts.last, last.count < 3 else { return parts.joined() }
        let whole = parts.dropLast().joined()
        return last.allSatisfy { $0 == "0" } ? whole : whole + "." + last
    }

    // MARK: Sentences

    private static let short: Set<String> = ["mrs", "abs", "bzw", "etc", "inc", "ltd", "art", "nos", "fig", "sec", "vgl", "ggf", "max", "min", "est", "approx", "dept", "sect"]

    /// Places of the sentences, without the blanks around them. A new line ends one unless the text visibly goes on: in a PDF every line of a
    /// paragraph ends with one, but so does a heading and a row of a table.
    private static func sentences(_ text: [UInt16]) -> [Range<Int>] {
        var lengths: [Int] = [], from = 0
        for (at, unit) in text.enumerated() where unit == 10 { if at > from { lengths.append(at - from) }; from = at + 1 }
        if text.count > from { lengths.append(text.count - from) }
        lengths.sort()
        let full = max(40, (lengths.isEmpty ? 0 : lengths[lengths.count * 9 / 10]) * 7 / 10)      // from here on a line counts as full

        var out: [Range<Int>] = [], start = 0, line = 0
        func close(_ end: Int) {
            var a = start, b = end
            while a < b, isBlank(text[a]) { a += 1 }
            while b > a, isBlank(text[b - 1]) { b -= 1 }
            if a < b { out.append(a..<b) }
            start = end
        }
        for at in text.indices {
            let unit = text[at]
            if unit == 10 {
                if !goesOn(text, line: line, end: at, full: full) { close(at + 1) }
                line = at + 1
            } else if [0x3002, 0xFF01, 0xFF1F].contains(unit) || isEnd(text, at) {
                close(at + 1)
            } else if at - start >= longest, isBlank(unit) || at - start >= 2 * longest, unit & 0xFC00 != 0xDC00 {
                close(at)
            }
        }
        close(text.count)
        return out
    }

    private static func isBlank(_ unit: UInt16) -> Bool { unit == 32 || unit == 10 || unit == 9 || unit == 13 || unit == 0xA0 }

    /// A full stop with a blank after it, but not behind a number of a list, one or two letters or a usual short form.
    private static func isEnd(_ text: [UInt16], _ at: Int) -> Bool {
        guard [0x2E, 0x21, 0x3F].contains(text[at]) else { return false }
        var next = at + 1
        while next < text.count, [0x22, 0x27, 0x29, 0x5D, 0x201C, 0x201D, 0x2019, 0xBB].contains(text[next]) { next += 1 }
        guard next == text.count || isBlank(text[next]) else { return false }
        if text[at] != 0x2E { return true }
        var from = at
        while from > 0, Kind(text, from - 1) == .letter || Kind(text, from - 1) == .digit { from -= 1 }
        let word = self.word(text[from..<at])
        return word.isEmpty || word.count > 2 && !short.contains(word)
    }

    /// Does the text go on behind the line that ends here?
    private static func goesOn(_ text: [UInt16], line: Int, end: Int, full: Int) -> Bool {
        guard end + 1 < text.count, end > line, !isBlank(text[end + 1]) else { return false }
        if isSmall(text[end + 1]) { return true }
        var last = end - 1
        while last > line, isBlank(text[last]) { last -= 1 }
        // A row that ends with a number, and the next one begins with a capital: a table.
        if Kind.isDigit(text[last]) || [0x2E, 0x21, 0x3F, 0x3A, 0x3B].contains(text[last]) { return false }
        return end - line >= full
    }
}
