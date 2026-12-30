import Foundation

// Stand-ins for the parts of section 7.5. They note what was asked of them in `calls` and answer at once, or as the test has told them.
// The pure ones (ChatRequest, ChatPassage) are in StandPure.swift.

/// What was asked of the stand-ins, in order. Main thread only.
var calls: [String] = []
func took() -> [String] { defer { calls = [] }; return calls }
private func note(_ text: String) { if Thread.isMainThread { calls.append(text) } else { DispatchQueue.main.sync { calls.append(text) } } }

/// The whole store in memory, with a real tree of messages: P5 can run whole chats with it.
final class FakeStore: ChatStoring {
    var folder = Kit.work.appendingPathComponent("chat")
    var prefs = ChatPrefs(model: FakeOmlx.qwen) { didSet { note("store.prefs") } }
    var frame: [Double]?
    /// The next writing calls fail with this, as on a full disk.
    var full: ChatErrorCode?
    /// So many messages still fit, then the disk is full.
    var room = Int.max
    /// Search answers only after this returns.
    var beforeFind: () async -> Void = {}
    /// The real store makes `c-` and eight hexadecimal digits. The helper for files insists on them.
    var chatId: (Int) -> String = { "c-\($0)" }

    private var metas: [String: ChatMeta] = [:]
    private(set) var messages: [String: [ChatMessage]] = [:]        // by chat, in the order of their first line
    private(set) var runningNow: [String: ChatMessage] = [:]
    private var numbers: [String: Int] = [:], fileList: [String: [ChatFile]] = [:], sourceList: [String: [ChatSource]] = [:], texts: [String: String] = [:]
    private var pictures: [String: ChatImage] = [:]
    private var clock: Int64 = 1_798_156_800_000, made = 0, finds = 0
    private func now() -> Int64 { clock += 1; return clock }
    private var error: ChatError? { full.map { ChatError($0) } }

    var chats: [ChatMeta] { metas.values.sorted { $0.updated > $1.updated } }
    func chat(_ id: String) -> ChatMeta? { metas[id] }
    func create(window: Bool) -> Result<ChatMeta, ChatError> {
        let empties = window ? [] : chats.filter { $0.empty && !$0.window && $0.temporary != true }
        if let empty = empties.first(where: { !$0.draft.isEmpty || !files($0.id).isEmpty }) ?? empties.first { return .success(empty) }
        if let error { return .failure(error) }
        made += 1
        let time = now(), chat = ChatMeta(id: chatId(made), window: window, model: prefs.model, thinking: prefs.thinking, created: time, updated: time)
        metas[chat.id] = chat
        note("store.create \(chat.id)")
        return .success(chat)
    }
    /// A full disk does not matter to it.
    func createTemporary() -> ChatMeta {
        if let empty = chats.first(where: { $0.temporary == true && $0.empty && $0.draft.isEmpty && files($0.id).isEmpty }) { return empty }
        made += 1
        let time = now(), chat = ChatMeta(id: chatId(made), temporary: true, model: prefs.model, thinking: prefs.thinking, created: time, updated: time)
        metas[chat.id] = chat
        note("store.createTemporary \(chat.id)")
        return chat
    }
    private func full(_ chat: String) -> ChatError? { metas[chat]?.temporary == true ? nil : error }
    @discardableResult func save(_ chat: ChatMeta) -> ChatError? {
        guard let old = metas[chat.id] else { return ChatError(.gone) }
        if let error = full(chat.id) { return error }
        var new = chat
        (new.empty, new.window, new.temporary, new.files, new.pictures) = (old.empty, old.window && chat.window, old.temporary, old.files, old.pictures)
        metas[chat.id] = new
        return nil
    }
    func keep(_ chat: String) -> ChatError? {
        guard let old = metas[chat] else { return ChatError(.gone) }
        guard old.temporary == true else { return nil }
        if let error { return error }
        let from = place(old)
        metas[chat]!.temporary = nil
        if FileManager.default.fileExists(atPath: from.path) {
            let to = place(metas[chat]!)
            try! FileManager.default.createDirectory(at: to.deletingLastPathComponent(), withIntermediateDirectories: true)
            try! FileManager.default.moveItem(at: from, to: to)
        }
        note("store.keep \(chat)")
        return nil
    }
    func delete(_ chat: String) -> Bool {
        note("store.delete \(chat)")
        if let old = metas[chat], old.temporary == true { try? FileManager.default.removeItem(at: place(old)) }
        metas[chat] = nil; messages[chat] = nil; fileList[chat] = nil; sourceList[chat] = nil; runningNow[chat] = nil
        return true
    }
    private func place(_ chat: ChatMeta) -> URL { folder.appendingPathComponent(chat.temporary == true ? "tmp.noindex/t-\(chat.id)" : "chats/\(chat.id)") }
    func folder(_ chat: String) -> URL? {
        guard let meta = metas[chat] else { return nil }
        if meta.temporary == true { try! FileManager.default.createDirectory(at: place(meta), withIntermediateDirectories: true) }
        return place(meta)
    }

    func nextMessage(_ chat: String) -> String { numbers[chat, default: 0] += 1; return "m-\(numbers[chat]!)" }
    @discardableResult func append(_ message: ChatMessage, chat: String) -> ChatError? {
        guard let meta = metas[chat] else { return ChatError(.gone) }
        if meta.temporary != true {
            if let error { return error }
            guard room > 0 else { return ChatError(.no_space) }
            room -= 1
        }
        if let at = messages[chat]?.firstIndex(where: { $0.id == message.id }) { messages[chat]![at] = message } else {
            messages[chat, default: []].append(message)
            metas[chat]!.leaf = message.id
        }
        metas[chat]!.empty = false; metas[chat]!.window = false; metas[chat]!.updated = now()
        note("store.append \(message.id)\(message.end.map { " \($0.rawValue)" } ?? "")")
        return nil
    }
    func message(_ id: String, chat: String) -> ChatMessage? { messages[chat]?.first { $0.id == id } }
    func path(_ chat: String, to message: String?) -> [ChatMessage] {
        var way: [ChatMessage] = [], next = message ?? metas[chat]?.leaf
        while let id = next, let found = self.message(id, chat: chat) { way.append(found); next = found.parent }
        return way.reversed()
    }
    func answers(_ chat: String) -> [ChatMessage] { (messages[chat] ?? []).filter { $0.role == .model } }
    func versions(_ message: String, chat: String) -> ChatVersions {
        let parent = self.message(message, chat: chat)?.parent, ids = (messages[chat] ?? []).filter { $0.parent == parent && $0.gone != true }.map(\.id)
        return ChatVersions(at: (ids.firstIndex(of: message) ?? 0) + 1, of: ids.count, ids: ids)
    }
    func choose(_ message: String, chat: String) -> Bool {
        guard self.message(message, chat: chat) != nil else { return false }
        if path(chat, to: nil).contains(where: { $0.id == message }) { return true }
        var leaf = message
        while let child = messages[chat]!.last(where: { $0.parent == leaf && $0.gone != true }) { leaf = child.id }
        metas[chat]!.leaf = leaf
        note("store.choose \(leaf)")
        return true
    }
    func forget(_ message: String, chat: String) {
        // As the real one: a question or an answer without a text, and nothing below it.
        guard let at = messages[chat]?.firstIndex(where: { $0.id == message }), let old = messages[chat]?[at], old.gone != true, old.role == .user || old.text.allSatisfy(\.isWhitespace),
              messages[chat]?.contains(where: { $0.parent == message && $0.gone != true }) == false else { return }
        messages[chat]![at].gone = true
        metas[chat]!.leaf = messages[chat]![at].parent
        note("store.forget \(message)")
    }
    func running(_ message: ChatMessage?, chat: String) { runningNow[chat] = message }

    func sources(_ chat: String) -> [ChatSource] { sourceList[chat] ?? [] }
    private var earlier: [String: [String]] = [:]
    func addresses(_ n: Int, chat: String) -> [String] { sources(chat).filter { $0.n == n }.map(\.url) + (earlier["\(chat)/\(n)"] ?? []) }
    func add(_ sources: [ChatSource], chat: String) -> [ChatSource] {
        sources.compactMap { source in
            if let at = sourceList[chat]?.firstIndex(where: { $0.url == source.url }) {
                var known = sourceList[chat]![at]
                if source.snippet.utf16.count > known.snippet.utf16.count { known.snippet = source.snippet }
                if known.title.isEmpty || known.title == known.site, !source.title.isEmpty { known.title = source.title }
                sourceList[chat]![at] = known
                return known
            }
            var new = source
            new.n = (sourceList[chat]?.last?.n ?? 0) + 1
            guard new.n <= ChatLimit.sourcesPerChat else { return nil }
            sourceList[chat, default: []].append(new)
            return new
        }
    }
    @discardableResult func saveWebPage(_ page: ChatPage, n: Int, chat: String) -> ChatSource? {
        guard full(chat) == nil, let at = sourceList[chat]?.firstIndex(where: { $0.n == n }) else { return nil }
        let text = ChatText.cut(page.text, ChatLimit.webText)
        var source = sourceList[chat]![at]
        if source.url != page.url { earlier["\(chat)/\(n)", default: []].append(source.url) }
        (source.read, source.cut, source.url, source.site) = (true, text == page.text ? nil : true, page.url, ChatText.site(page.url))
        if !page.title.isEmpty { source.title = ChatText.line(page.title, ChatLimit.sourceTitle) }
        sourceList[chat]![at] = source
        texts["\(chat)/\(n)"] = text
        note("store.webPage \(n)")
        return source
    }
    func webText(_ n: Int, chat: String) -> String? { texts["\(chat)/\(n)"] }
    @discardableResult func saveWebPictures(_ pictures: [(alt: String, image: ChatImage)], n: Int, chat: String) -> ChatSource? {
        guard full(chat) == nil, let at = sourceList[chat]?.firstIndex(where: { $0.n == n }) else { return nil }
        guard sourceList[chat]![at].pictures == nil, !pictures.isEmpty else { return sourceList[chat]![at] }
        sourceList[chat]![at].pictures = pictures.prefix(ChatLimit.webPictures).enumerated().map { i, one in
            self.pictures["\(chat)/\(n)-\(i + 1)"] = one.image
            return ChatSourcePicture(k: i + 1, alt: ChatText.line(one.alt, ChatLimit.webPictureAlt), w: one.image.w, h: one.image.h)
        }
        note("store.webPictures \(n) \(sourceList[chat]![at].pictures!.count)")
        return sourceList[chat]![at]
    }
    func webPicture(_ n: Int, _ k: Int, chat: String) -> ChatImage? { pictures["\(chat)/\(n)-\(k)"] }

    func files(_ chat: String) -> [ChatFile] {
        let sent = Set((messages[chat] ?? []).flatMap { $0.files ?? [] }.map(\.id))
        return (fileList[chat] ?? []).map { var file = $0; file.sent = sent.contains(file.id); return file }
    }
    @discardableResult func save(_ file: ChatFile) -> ChatFile? {
        // As the real one: that a file failed counts also with a full disk.
        guard metas[file.chat] != nil, full(file.chat) == nil || file.state == .failed && fileList[file.chat]?.contains(where: { $0.id == file.id }) == true else { return nil }
        var new = file
        if let at = fileList[file.chat]?.firstIndex(where: { $0.id == file.id }) { new.n = fileList[file.chat]![at].n; fileList[file.chat]![at] = new } else {
            numbers["\(file.chat)/files", default: 0] += 1
            new.n = numbers["\(file.chat)/files"]!
            fileList[file.chat, default: []].append(new)
        }
        count(file.chat)
        return new
    }
    func removeFile(_ id: String, chat: String) { fileList[chat]?.removeAll { $0.id == id }; count(chat); note("store.removeFile \(id)") }
    private func count(_ chat: String) {
        metas[chat]?.pictures = fileList[chat]?.filter { $0.kind == .picture }.count ?? 0
        metas[chat]?.files = fileList[chat]?.filter { $0.kind != .picture }.count ?? 0
    }

    @MainActor func find(_ text: String, limit: Int) async -> ChatHits? {
        finds += 1
        let mine = finds
        await beforeFind()
        guard mine == finds, !Task.isCancelled else { return nil }
        let all = chats.filter { $0.temporary != true }.flatMap { chat in
            (messages[chat.id] ?? []).reversed().compactMap { message -> ChatHit? in
                guard message.gone != true, let range = message.text.range(of: text, options: [.caseInsensitive, .diacriticInsensitive]) else { return nil }
                return ChatHit(chat: chat.id, title: chat.title, message: message.id, role: message.role, at: message.at, before: String(message.text[..<range.lowerBound].suffix(ChatLimit.hitBefore)),
                               match: String(message.text[range]), after: String(message.text[range.upperBound...].prefix(ChatLimit.hitAfter)),
                               seen: path(chat.id, to: nil).contains { $0.id == message.id })
            }
        }
        return ChatHits(hits: Array(all.prefix(limit)), more: all.count > limit)
    }
}

final class FakeOmlx: ChatOmlx {
    static let qwen = "Sample-35B-A3B-Quality-oQ4-mtp", other = "Demo-24B-4bit"
    static func model(_ id: String, loaded: Bool = true, sees: Bool = true, context: Int = 1_048_576) -> CodeModel {
        CodeModel(id: id, name: id, loaded: loaded, loading: false, sees: sees, context: context, thinking: ["off", "low", "high", "xhigh"])
    }
    static let ready = CodeOmlx(state: .ready, port: 8123, models: [model(qwen), model(other, loaded: false)])
    var state = FakeOmlx.ready { didSet { if state != oldValue { onChange?(state) } } }
    var onChange: ((CodeOmlx) -> Void)?
    /// What the next look finds.
    var next = FakeOmlx.ready
    /// Capiz's own oMLX instead of the app, and whether its set-up is still going on.
    var isOwn = false, isComing = false
    /// Another engine instead of oMLX: say it in `next`. As in Capiz it counts at once, `state` only after a look.
    var other: CodeOther? { next.other }
    /// The next look has begun when this one comes back: only its answer says what it found.
    var isOvertaken = false
    /// A model takes its time to load: how it ends the test says with `state`.
    var slow = false
    /// The next load is refused, because somebody has just begun with another model.
    var isTaken = false
    /// Loading ends with this.
    var refuses: CodeErrorCode?
    /// Another engine: the next look after a model was woken. nil: there is nothing to find out.
    var wakes: (() async -> Result<CodeOmlx, ChatError>)?
    var key: String? = "canary-key-of-the-test"
    var stores = true
    var hasKey: Bool { key != nil }
    func setKey(_ key: String) -> Bool { note("omlx.setKey"); if stores { self.key = key }; return stores }
    @MainActor func find() async -> CodeOmlx { note("omlx.find"); state = isOvertaken ? CodeOmlx(state: .searching, own: true) : next; return next }
    @MainActor func load(_ model: String) async -> CodeOmlx {
        note("omlx.load \(model)")
        let at = next.models.firstIndex { $0.id == model }
        if isTaken { isTaken = false; var now = next; (now.state, now.error) = (.loading, .busy); state = now; return now }
        if slow, let at { var now = next; now.state = .loading; now.models[at].loading = true; state = now; return state }
        if let at, refuses == nil { next.models[at].loaded = true }
        next.error = refuses
        state = next
        return state
    }
    @MainActor func measure(_ model: String) async -> Result<CodeOmlx?, ChatError> {
        guard let wakes, next.models.contains(where: { $0.id == model && !$0.loaded }) else { return .success(nil) }
        note("omlx.wake \(model)")
        switch await wakes() {
        case .failure(let error): return .failure(error)
        case .success(let found): (next, state) = (found, found); return .success(found)
        }
    }
    @MainActor func signed(_ path: ChatPath, _ body: Data) async -> Result<URLRequest, ChatError> {
        let named = ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["model"] as? String ?? ""
        if path == .chat, let code = ChatErrorCode.of(state, model: named) { return .failure(ChatError(code)) }
        return .success(URLRequest(url: URL(string: "http://127.0.0.1:9\(path.rawValue)")!))
    }
    func withoutKey(_ text: String) -> String { key.map { text.replacingOccurrences(of: $0, with: "[key]") } ?? text }
}

/// Plays answers. Each request takes the next one; without one it says "Hello." An answer can also be written by hand: `hold`, then `say` and `end`.
final class FakeAsker: ChatAsking {
    enum Turn { case say([ChatPiece]), fail([ChatPiece], ChatError), hold }
    static let hello: [ChatPiece] = [.reading(done: 0, total: 10), .reading(done: 10, total: 10), .text("Hello."), .end("stop"), .usage(prompt: 20, answer: 3)]
    static func call(_ calls: ChatCall..., thinking: String = "I look it up.") -> Turn {
        .say([.thinking(thinking), .calls(calls), .end("tool_calls"), .usage(prompt: 30, answer: 5)])
    }
    var turns: [Turn] = []
    /// Instead of `turns`: what it says to this request.
    var turn: (([String: Any]) -> Turn)?
    var results: [Result<[ChatFound], ChatError>] = [.success([ChatFound(url: "https://www.one.example/deposit", title: "Security deposits", snippet: "One month."),
                                                               ChatFound(url: "https://two.example/back?id=7", title: "Back", snippet: "14 days.")])]
    private(set) var bodies: [[String: Any]] = []
    private(set) var words: [String] = []
    /// How many streams the center has let go before their end.
    private(set) var stopped = 0
    private var open: AsyncThrowingStream<ChatPiece, Error>.Continuation?, opened = 0

    func answer(_ body: Data) -> AsyncThrowingStream<ChatPiece, Error> {
        AsyncThrowingStream { stream in
            let begin = { [self] in
                bodies.append((try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:])
                note("ask")
                opened += 1
                let gone = DispatchWorkItem { [self, mine = opened] in stopped += 1; if mine == opened { open = nil } }
                stream.onTermination = { why in if case .cancelled = why { DispatchQueue.main.async(execute: gone) } }
                switch turn?(bodies.last ?? [:]) ?? (turns.isEmpty ? .say(FakeAsker.hello) : turns.removeFirst()) {
                case .say(let pieces): pieces.forEach { stream.yield($0) }; stream.finish()
                case .fail(let pieces, let error): pieces.forEach { stream.yield($0) }; stream.finish(throwing: error)
                case .hold: open = stream
                }
            }
            if Thread.isMainThread { begin() } else { DispatchQueue.main.sync(execute: begin) }
        }
    }
    /// A `.hold` is running now. False again soon after it was let go.
    var isOpen: Bool { open != nil }
    func say(_ pieces: ChatPiece...) { pieces.forEach { open?.yield($0) } }
    func end(_ error: ChatError? = nil) { if let error { open?.finish(throwing: error) } else { open?.finish() }; open = nil }

    var beforeSearch: () async -> Void = {}
    /// The last result stays.
    @MainActor func search(_ words: String) async -> Result<[ChatFound], ChatError> {
        self.words.append(words)
        note("search")
        await beforeSearch()
        return results.count > 1 ? results.removeFirst() : results[0]
    }
}

/// A search service of the owner. Without a key (`key`) nobody asks it, as in Capiz.
final class FakeFinder: ChatFinding {
    let service: ChatService
    init(_ service: ChatService = .tavily) { self.service = service }
    /// True: it refused the key a short time ago, and Capiz has to leave it alone.
    var rests = false
    var key: String?
    /// What it said last: `web_key`, `web_used`.
    var error: ChatErrorCode? { didSet { if error != oldValue { onChange?(state) } } }
    var stores = true
    var state: ChatSearchKey { ChatSearchKey(saved: key != nil, error: error) }
    var onChange: ((ChatSearchKey) -> Void)?
    func setKey(_ key: String?) -> Bool {
        note(key == nil ? "finder.removeKey" : "finder.setKey")
        guard stores else { return false }
        (self.key, error, rests) = (key, nil, false)
        return true
    }
    /// The last result stays.
    var results: [Result<[ChatFound], ChatError>] = [.success([ChatFound(url: "https://three.example/tavern", title: "The tavern", snippet: "Open until ten.", day: "2026-11-03")])]
    private(set) var words: [String] = []
    private(set) var sites: [ChatSite?] = []
    /// A search answers only after this returns.
    var before: () async -> Void = {}
    @MainActor func search(_ words: String, site: ChatSite?) async -> Result<[ChatFound], ChatError> {
        self.words.append(words)
        sites.append(site)
        note("finder.search")
        await before()
        let result = results.count > 1 ? results.removeFirst() : results[0]
        if case .failure(let why) = result { if [.web_key, .web_used].contains(why.code) { error = why.code } } else { error = nil }
        return result
    }
    func withoutKey(_ text: String) -> String { key.map { text.replacingOccurrences(of: $0, with: "[key]") } ?? text }
}

/// Files that exist only here. `take(_:chat:)` goes by the ending; `lease.pdf` has the pages in `texts`.
final class FakeReader: ChatReading {
    let store: ChatStoring
    init(store: ChatStoring) { self.store = store }
    var onChange: ((ChatFile) -> Void)?
    /// By file name; other files have one page "Text of <name>".
    var texts: [String: [String]] = ["lease.pdf": ["LEASE AGREEMENT", "The rent is $2,450 a month.", "4. Security deposit\nThe Tenant pays a security deposit of $7,350."]]
    var refuse: [String: ChatErrorCode] = ["server.key": .file_secret, "table.xlsx": .file_type]
    /// True: files stay `reading` until `done(_:)`.
    var slow = false
    /// Removing a file takes this long.
    var beforeRemove: () async -> Void = {}
    var web: Result<(title: String, text: String, pictures: [ChatWebImage]), ChatError> = .success(("A page", "Security deposits are limited to one month's rent.", []))
    /// What the helper makes of a picture of a page. The bytes come back as they are, so that a test can see which one it was.
    var webImage: (Data) -> Result<ChatImage, ChatError> = { .success(ChatImage(mime: "image/jpeg", base64: $0.base64EncodedString(), w: 1_200, h: 800)) }
    var image: Result<ChatImage, ChatError> = .success(ChatImage(mime: "image/jpeg", base64: "/9j/4AAQ", w: 1_100, h: 1_424, marks: [[0.1, 0.4, 0.7, 0.02]]))
    private var made = 0

    @MainActor func take(_ urls: [URL], chat: String) async -> ChatTaken {
        var out = ChatTaken(files: [], refused: [])
        for url in urls {
            let name = url.lastPathComponent, end = url.pathExtension.lowercased()
            if let code = refuse[name] { out.refused.append(ChatRefusal(name: name, code: code)); continue }
            let kind: ChatFile.Kind = end == "pdf" ? .pdf : ["jpg", "png"].contains(end) ? .picture : ["docx", "rtf"].contains(end) ? .document : .text
            made += 1
            let file = ChatFile(id: "00000000-0000-4000-8000-" + String(format: "%012d", made), chat: chat, n: 0, name: name, kind: kind, size: 1_000, state: .reading)
            guard let kept = store.save(file) else { out.refused.append(ChatRefusal(name: name, code: .no_space)); continue }
            out.files.append(kept)
            if !slow { DispatchQueue.main.async { self.done(kept) } }
        }
        note("reader.take \(out.files.count)+\(out.refused.count)")
        return out
    }
    @MainActor func take(_ data: Data, mime: String, chat: String) async -> ChatTaken { await take([URL(fileURLWithPath: "/Pasted.png")], chat: chat) }
    /// The bytes that came from the phone, by name.
    var fromPhone: [String: Data] = [:]
    var beforeTake: () async -> Void = {}
    @MainActor func take(_ data: Data, name: String, chat: String) async -> ChatTaken { await beforeTake(); fromPhone[name] = data; return await take([URL(fileURLWithPath: "/" + name)], chat: chat) }
    /// The reading ends: well, or with an error.
    func done(_ file: ChatFile, _ error: ChatErrorCode? = nil) {
        var file = file
        file.state = error == nil ? .ready : .failed
        file.error = error
        file.pages = file.kind == .pdf && error == nil ? pages(file).count : 0
        file.done = max(1, file.pages)
        if let kept = store.save(file) { onChange?(kept) }
    }
    func goOn(_ chat: String) {}
    func pages(_ file: ChatFile) -> [String] { file.kind == .picture ? [] : texts[file.name] ?? ["Text of \(file.name)"] }
    func sent(_ file: ChatFile) -> ChatImage? { file.kind == .picture ? ChatImage(mime: "image/jpeg", base64: "/9j/4AAQ", w: 1_536, h: 1_024) : nil }
    func small(_ file: ChatFile) -> ChatImage? { file.kind == .picture ? ChatImage(mime: "image/jpeg", base64: "/9j/4AAQ", w: 320, h: 213) : nil }
    @MainActor func picture(_ file: ChatFile, page: Int?, passage: Range<Int>?) async -> Result<ChatImage, ChatError> { note("reader.picture \(page ?? 0)"); return image }
    @MainActor func scan(_ file: ChatFile) async -> ChatFile { note("reader.scan"); var file = file; file.state = .reading; return store.save(file) ?? file }
    func webText(_ data: Data, kind: ChatWebKind) async -> Result<(title: String, text: String, pictures: [ChatWebImage]), ChatError> { web }
    @MainActor func webPicture(_ data: Data) async -> Result<ChatImage, ChatError> { note("reader.webPicture"); return webImage(data) }
    func original(_ file: ChatFile) -> URL? { URL(fileURLWithPath: "/files/\(file.id)/\(file.name)") }
    @MainActor func remove(_ file: ChatFile) async { await beforeRemove(); note("reader.remove \(file.name)") }
    func stop(_ chat: String?) { note("reader.stop \(chat ?? "all")") }
}

/// Pages and pictures by address; everything else is `page_none`.
final class FakeWeb: ChatFetching {
    /// For `pages`: one that names five pictures. `pictures` has three of them, the second is not there and the fourth is no picture that anybody takes.
    static let kitchen = ChatPage(url: "https://two.example/back?id=7", title: "Kitchens", text: "A small kitchen needs light.", pictures: [
        ChatWebImage(url: "https://two.example/share.jpg", alt: "The kitchen", w: 1_200, h: 630), ChatWebImage(url: "https://two.example/gone.jpg", alt: "Gone"),
        ChatWebImage(url: "https://img.example/window.jpg", alt: "The window"), ChatWebImage(url: "https://img.example/private.jpg", alt: ""), ChatWebImage(url: "https://two.example/plan.png", alt: "")])
    var pages: [String: Result<ChatPage, ChatError>] = ["https://www.one.example/deposit":
        .success(ChatPage(url: "https://www.one.example/deposit", title: "Security deposits", text: "Security deposits are limited to one month's rent."))]
    /// A fetch answers only after this returns.
    var before: () async -> Void = {}
    var pictures: [String: Result<Data, ChatError>] = ["https://two.example/share.jpg": .success(Data("share".utf8)), "https://img.example/window.jpg": .success(Data("window".utf8)),
                                                      "https://img.example/private.jpg": .failure(ChatError(.page_private)), "https://two.example/plan.png": .success(Data("plan".utf8))]
    /// The same for one picture. Without an order that a test makes, they come in the order in which they were asked for.
    var beforePicture: (String) async -> Void = { _ in }
    private(set) var asked: [String] = [], looked: [String] = []
    @MainActor func page(_ url: URL) async -> Result<ChatPage, ChatError> {
        asked.append(url.absoluteString)
        note("web.page")
        await before()
        return pages[url.absoluteString] ?? .failure(ChatError(.page_none))
    }
    @MainActor func picture(_ url: URL) async -> Result<Data, ChatError> {
        looked.append(url.absoluteString)
        note("web.picture")
        await beforePicture(url.absoluteString)
        return pictures[url.absoluteString] ?? .failure(ChatError(.page_none))
    }
}

final class FakeVoice: ChatVoicing {
    var state = ChatVoiceState(can: .yes, language: "en-US", languages: [.init(id: "en-US", state: .ready), .init(id: "de-DE", state: .load)]) { didSet { if state != oldValue { onChange?(state) } } }
    var onChange: ((ChatVoiceState) -> Void)?
    var onHeard: ((String, String, Bool) -> Void)?
    var onLevel: ((String, Double) -> Void)?
    var error: ChatErrorCode?
    func use(language: String, voice: String, rate: Double) { note("voice.use \(language) \(voice) \(rate)") }
    @MainActor func listen(_ chat: String) async -> ChatError? {
        note("voice.listen \(chat)")
        if let error { return ChatError(error) }
        quiet()
        state.listening = chat
        return nil
    }
    func stop() { if state.listening != nil { note("voice.stop"); state.listening = nil } }
    @MainActor func load(_ language: String) async -> ChatError? { note("voice.load \(language)"); return error.map { ChatError($0) } }
    func read(_ parts: [String], language: String, as reading: ChatVoiceState.Reading) -> ChatError? {
        note("voice.read \(parts.count) \(language)")
        if state.listening != nil { return ChatError(.not_now) }
        state.reading = reading
        return nil
    }
    func quiet() { if state.reading != nil { note("voice.quiet"); state.reading = nil } }
}

final class FakeDesk: ChatDesk {
    var files: [URL] = []
    var says = true                                     // to every question
    var saves: Result<Void, ChatError>? = .success(())
    private(set) var questions: [ChatConfirm] = []
    private(set) var saved: [(name: String, text: String)] = []
    private(set) var copied: [String] = []
    private(set) var links: [String] = []
    @MainActor func chooseFiles(over: String?) async -> [URL] { note("desk.chooseFiles"); return files }
    @MainActor func saveText(_ text: String, name: String, over: String?) async -> Result<Void, ChatError>? { note("desk.saveText"); saved.append((name, text)); return saves }
    @MainActor func confirm(_ question: ChatConfirm, over: String?) async -> Bool { note("desk.confirm \(question.kind)"); questions.append(question); return says }
    @MainActor func openFile(_ file: URL) async -> Bool { note("desk.openFile \(file.lastPathComponent)"); return true }
    func showFile(_ file: URL) { note("desk.showFile \(file.lastPathComponent)") }
    @MainActor func openLink(_ url: URL, over: String?, quiet: Bool) async -> Bool { note(quiet ? "desk.openLink quiet" : "desk.openLink"); links.append(url.absoluteString); return true }
    @MainActor func openOmlx() async -> Bool { note("desk.openOmlx"); return true }
    func copy(_ text: String) { note("desk.copy"); copied.append(text) }
}

/// A view that takes everything. `gone`: its page is not there. `fails`: so many of the next batches get lost. `slow`: it takes a batch only when `take()` is called.
final class FakeOutlet: ChatOutlet {
    var chat: String?
    let isWindow: Bool
    var gone = false, slow = false, fails = 0
    private(set) var batches: [[String: Any]] = []
    private var waiting: [(ChatPush) -> Void] = []
    init(chat: String? = nil, window: Bool = false) { self.chat = chat; isWindow = window }
    func push(_ batch: [String: Any], _ done: @escaping (ChatPush) -> Void) {
        if gone { done(.missing); return }
        if fails > 0 { fails -= 1; done(.failed); return }
        batches.append(batch)
        if slow { waiting.append(done) } else { done(.taken) }
    }
    func take() { let all = waiting; waiting = []; all.forEach { $0(.taken) } }
    /// Everything that came, or only one kind.
    func events(_ kind: String? = nil) -> [[String: Any]] {
        batches.flatMap { $0["events"] as? [[String: Any]] ?? [] }.filter { kind == nil || $0["t"] as? String == kind }
    }
    func forget() { batches = [] }
}
