import AppKit
import UniformTypeIdentifiers
import WebKit

/// The `chat.*` commands of the main page and of the small windows. What comes in is not trusted: only the commands and keys of `ChatRule`, only so
/// many bytes, and a real click where something leaves the chat or becomes possible that was not before. What goes out is an answer or exactly
/// one code of `ChatErrorCode`.
final class ChatBridge {
    typealias Body = [String: Any]
    typealias Reply = (Any?, String?) -> Void

    let center: ChatCenter
    private let desk: ChatDesk
    /// The main page. Held here, the center knows its views only weakly.
    var page: ChatOutlet? {
        didSet {
            if let oldValue { center.remove(oldValue) }
            if let page { center.add(page) }
        }
    }
    weak var windows: ChatWindowing?
    var readOnly: () -> Bool = { ReadOnlyGuard.isEnabled }
    /// One real click counts for one thing.
    var takeClick: () -> Bool = { UserIntent.takeActivation(ChatLimit.clickSeconds) }
    /// The owner clicked or typed a moment ago.
    var isHere: () -> Bool = { UserIntent.recent(ChatLimit.clickSeconds) }
    private(set) var look = ChatLook()
    /// The page on the phone looks like the main one too.
    var onLook: (ChatLook) -> Void = { _ in }
    private var deskBusy = false

    init(center: ChatCenter, desk: ChatDesk) { self.center = center; self.desk = desk }

    /// For `NativeBridge.extraHandlers`: the commands of the main page.
    var handlers: [String: (_ body: Body, _ reply: @escaping Reply) -> Void] {
        Dictionary(uniqueKeysWithValues: ChatRule.all.keys.map { name in (name, { [weak self] body, reply in
            guard let self, let page = self.page else { reply(nil, ChatErrorCode.not_now.rawValue); return }
            self.handle(name, body, from: page, reply)
        }) })
    }

    /// `outlet`: where it comes from. A small window can only speak about its own chat, which is put in here.
    func handle(_ command: String, _ body: Body, from outlet: ChatOutlet, _ reply: @escaping Reply) {
        let accepted: Body
        do {
            if readOnly() && command != "chat.hello" { throw ChatError(.not_now) }
            guard ChatBridge.isSmall(body) else { throw ChatError(.bad_request) }
            if outlet.isWindow {
                guard let chat = outlet.chat else { throw ChatError(.not_now) }         // it is being closed
                guard let own = ChatRule.fromWindow(command, body, chat: chat) else { throw ChatError(.bad_request) }
                accepted = own
            } else if outlet.isPhone {
                guard ChatRule.fromPhone(command, body) else { throw ChatError(.bad_request) }
                accepted = body
            } else {
                guard ChatRule.accepts(command, body, window: false) else { throw ChatError(.bad_request) }
                accepted = body
            }
            // Now, not in the task: a click belongs to the command that came right after it.
            // Nobody clicks on this Mac for the phone. It was paired by hand, and it has the shorter list.
            switch outlet.isPhone ? .none : ChatRule.gate(command, accepted) {
            case .none: break
            case .here: guard isHere() else { throw ChatError(.need_click) }
            case .click: guard takeClick() else { throw ChatError(.need_click) }
            }
        } catch { refuse(command, error, reply); return }
        Task { @MainActor in
            do { reply(try await run(command, ChatValues(body: accepted), outlet), nil) } catch { refuse(command, error, reply) }
        }
    }

    /// A file of the owner's phone, whole (`PhoneParcels`). It gets the answer of "chat.file.pick".
    func take(_ data: Data, name: String, chat: String, _ reply: @escaping Reply) {
        Task { @MainActor in
            do {
                if readOnly() { throw ChatError(.not_now) }
                reply(try await center.take(chat) { await center.reader.take(data, name: name, chat: chat) }.json, nil)
            } catch { refuse("chat.file.pick", error, reply) }
        }
    }

    /// A log line has the command and the code, never a value.
    private func refuse(_ command: String, _ error: Error, _ reply: Reply) {
        let code = (error as? ChatError)?.code ?? .not_now, name = ChatRule.all[command] == nil ? "an unknown command" : command
        if code == .bad_request || code == .need_click { SecurityLog.note("chat", "\(name) refused: \(code.rawValue)") }
        else { Log.info("chat: \(name) refused, \(code.rawValue)") }
        reply(nil, code.rawValue)
    }

    // MARK: - Size

    /// A pasted picture has a limit of its own, so that it does not open the way for a big anything.
    static func isSmall(_ body: Body) -> Bool {
        guard let rest = size(body.filter { $0.key != "base64" }), rest <= ChatLimit.requestWithoutPaste else { return false }
        guard let paste = body["base64"] else { return true }
        return size(paste).map { $0 + rest <= ChatLimit.request } ?? false
    }

    /// About as many bytes as it had as JSON. nil: nested deeper than any command needs.
    private static func size(_ value: Any, depth: Int = 0) -> Int? {
        guard depth < 5 else { return nil }
        var sum = 8
        switch value {
        case let text as String: sum += text.utf8.count
        case let list as [Any]: for part in list { guard let more = size(part, depth: depth + 1) else { return nil }; sum += more }
        case let set as Body: for (key, part) in set { guard let more = size(part, depth: depth + 1) else { return nil }; sum += more + key.utf8.count }
        default: break
        }
        return sum
    }

    // MARK: - The commands

    @MainActor private func run(_ command: String, _ v: ChatValues, _ outlet: ChatOutlet) async throws -> Any {
        let chat = v.text("chat"), message = v.text("message"), file = v.text("file"), over = outlet.isWindow ? outlet.chat : nil
        switch command {
        case "chat.hello":
            let window = outlet.isPhone ? ChatWindowInfo(chat: "", front: false, look: look) : over.map { ChatWindowInfo(chat: $0, front: windows?.isInFront($0) ?? false, look: look) }
            return try center.hello(outlet, window: window, active: !readOnly()).json
        case "chat.open": return try center.open(outlet, v.may("chat"), message: v.may("message"))?.json ?? NSNull()
        case "chat.new": return try center.newChat(web: v.flag("web") ?? false, temporary: v.flag("temporary") ?? false).json
        case "chat.set":
            return try center.set(chat, .init(title: v.may("title"), pinned: v.flag("pinned"), model: v.may("model"), thinking: v.may("thinking"), web: v.flag("web"),
                                              temporary: v.flag("temporary"), draft: v.may("draft")), from: outlet).json
        case "chat.delete":
            // The question before it stands on this Mac. A temporary chat goes without one.
            if outlet.isPhone, try center.existing(chat).temporary != true { throw ChatError(.not_now) }
            return ["removed": try await delete(chat)]
        case "chat.send":
            let ids = try center.send(chat, v.text("text"), files: v.files, pasted: v.pasted, mine: v.mine, replace: v.may("replace"), from: outlet)
            return ["question": ids.question, "answer": ids.answer]
        case "chat.again": return ["answer": try center.again(chat, message, ChatHow(rawValue: v.text("how")) ?? .same, own: v.flag("own") == true)]
        case "chat.more": return ["answer": try center.more(chat, message)]
        case "chat.stop": return ["stopped": center.stop(chat)]
        case "chat.enough": return ["enough": center.enough(chat)]
        case "chat.find":
            guard let hits = await center.store.find(v.text("text"), limit: v.int("limit") ?? ChatLimit.hitsAtOnce) else { throw ChatError(.not_now) }
            return hits.json

        case "chat.copy":
            if let text = v.may("text") { desk.copy(text) } else { desk.copy(try words(chat).of(try stored(message, chat))) }
            return ["copied": true]
        case "chat.save": return ["saved": try await save(chat, v.may("message"), over)]
        case "chat.link": return ["opened": try await open(v.text("url"), chat, over)]

        case "chat.file.pick":
            _ = try center.existing(chat)
            let files = try await atDesk { await $0.chooseFiles(over: over) }
            guard !files.isEmpty else { return ChatTaken(files: [], refused: []).json }
            return try await center.take(chat) { await center.reader.take(files, chat: chat) }.json
        case "chat.file.paste":
            guard let data = Data(base64Encoded: v.text("base64")), data.count <= ChatLimit.pictureBytes else { throw ChatError(.bad_request) }
            return try await center.take(chat) { await center.reader.take(data, mime: v.text("mime"), chat: chat) }.json
        case "chat.file.remove": try await center.removeFile(file, chat: chat, from: outlet); return ["removed": true]
        case "chat.file.scan": return try await center.scan(file, chat: chat).json
        case "chat.file.page": return try page(v, try center.file(file, chat: chat)).json
        case "chat.file.picture": return try await picture(v, try center.file(file, chat: chat)).json
        case "chat.file.use": return try center.use(file, v.flag("use") ?? true, chat: chat).json
        case "chat.file.open": return ["opened": try await open(try center.file(file, chat: chat))]

        case "chat.web.page":
            _ = try center.existing(chat)
            guard let source = center.store.sources(chat).first(where: { $0.n == v.int("n") }) else { throw ChatError(.gone) }
            let part = part(center.store.webText(source.n, chat: chat) ?? source.snippet, near: v.text("near"))
            return ChatWebText(source: source, text: part.text, passage: part.passage, cut: source.cut == true || part.cut).json

        case "chat.web.picture":
            _ = try center.existing(chat)
            guard let picture = center.store.webPicture(v.int("n") ?? 0, v.int("k") ?? 0, chat: chat) else { throw ChatError(.gone) }
            return picture.json

        case "chat.prefs.set":
            return center.setPrefs { prefs in
                prefs.model = v.may("model") ?? prefs.model
                prefs.thinking = v.may("thinking") ?? prefs.thinking
                prefs.textSize = v.int("textSize") ?? prefs.textSize
                prefs.language = v.may("language") ?? prefs.language
                prefs.voice = v.may("voice") ?? prefs.voice
                prefs.rate = v.number("rate") ?? prefs.rate
                prefs.searchFirst = v.may("searchFirst").flatMap(ChatService.init) ?? prefs.searchFirst
            }.json
        case "chat.omlx.find": return await center.omlx.find().json
        case "chat.omlx.load": return await center.omlx.load(v.text("model")).json
        case "chat.omlx.open": return ["opened": await desk.openOmlx()]
        case "chat.key.set": return ["saved": try center.setKey(v.text("key"))]
        case "chat.search.key": return try center.setSearchKey(v.may("key"), of: v.may("service").flatMap(ChatService.init)).json

        case "chat.voice.listen":
            _ = try center.existing(chat)
            try await center.listen(chat, from: outlet)
            return center.voiceState(for: outlet).json
        case "chat.voice.stop": center.stopListening(from: outlet); return center.voiceState(for: outlet).json
        case "chat.voice.load":
            if let error = await center.voice.load(v.text("language")) { throw error }
            return center.voiceState(for: outlet).json
        case "chat.voice.read":
            try center.read(v.texts("parts"), language: v.text("language"), as: .init(chat: chat, message: message), from: outlet)
            return center.voiceState(for: outlet).json
        case "chat.voice.quiet": center.stopReading(from: outlet); return center.voiceState(for: outlet).json

        case "chat.window.open":
            _ = try center.existing(chat)
            guard let windows else { throw ChatError(.not_now) }
            if let error = await windows.open(chat) { throw error }
            return ["opened": true]
        case "chat.window.set":
            guard let over, let windows else { throw ChatError(.not_now) }
            windows.setInFront(over, v.flag("front") ?? false)
            center.emit(.window(front: windows.isInFront(over), look: look), to: outlet)
            return ["front": windows.isInFront(over)]
        case "chat.window.main":
            guard let over, let windows else { throw ChatError(.not_now) }
            windows.showMain()
            center.show(over)
            return ["opened": true]
        case "chat.look":
            look = v.look
            windows?.dress(look)
            onLook(look)
            return ["taken": true]
        default: throw ChatError(.bad_request)
        }
    }

    // MARK: - Panels and questions

    /// One panel or question at a time: a second one would hide behind the first.
    @MainActor private func atDesk<T>(_ work: @MainActor (ChatDesk) async -> T) async throws -> T {
        guard !deskBusy else { throw ChatError(.not_now) }
        deskBusy = true
        defer { deskBusy = false }
        return await work(desk)
    }

    @MainActor private func delete(_ chat: String) async throws -> Bool {
        let meta = try center.existing(chat), title = meta.title, engine = center.omlx.other.map { ChatText.line($0.name, ChatLimit.fileName) } ?? "oMLX"
        if meta.temporary == true { return center.delete(chat) }    // whoever wanted it to go wrote it there
        let question = ChatConfirm(title: title.isEmpty ? "Delete this chat?" : "Delete “\(title)”?",
                                   message: "The chat and its files are deleted from Capiz for good. \(engine) may keep parts of this chat in its own cache on this Mac.",
                                   button: "Delete", kind: "chat-delete")
        guard try await atDesk({ await $0.confirm(question, over: nil) }) else { return false }
        _ = try center.existing(chat)                           // the question may have been open for long
        return center.delete(chat)
    }

    /// `ExternalOpener` asks before every address that is not Capiz's own and shows it, but only 600 letters of it, and it does not ask before a mail. An
    /// address can carry text of the chat out, so what the owner did not write himself, and what is no source, is shown to him as a whole first.
    @MainActor private func open(_ link: String, _ chat: String, _ over: String?) async throws -> Bool {
        let meta = try center.existing(chat)
        guard let url = URL(string: link) else { throw ChatError(.bad_request) }
        if !isKnown(link, chat), url.scheme?.lowercased() == "mailto" || link.utf16.count > 600 {
            let question = ChatConfirm(title: "Open this link?", message: "It was written by the model. The whole address:\n\n\(link)", button: "Open", kind: "chat-link")
            guard try await atDesk({ await $0.confirm(question, over: over) }) else { return false }
        }
        return try await atDesk { await $0.openLink(url, over: over, quiet: meta.temporary == true) }
    }

    private func isKnown(_ link: String, _ chat: String) -> Bool {
        if center.store.sources(chat).contains(where: { $0.url == link }) { return true }
        // The page adds the "/" after a bare name. The links of a pasted text are a stranger's.
        let plain = link.hasSuffix("/") ? String(link.dropLast()) : link
        return center.path(chat).contains { message in
            guard message.role == .user else { return false }
            return message.own.components(separatedBy: .whitespacesAndNewlines).map { $0.trimmingCharacters(in: CharacterSet(charactersIn: "<>()[]\"'.,;!?")) }
                .contains { $0 == link || $0 == plain }
        }
    }

    // MARK: - Files

    /// Capiz's copy. Only kinds that nothing can run in go to their app; scripts and web pages are shown in the Finder.
    private static let harmless: Set<String> = ["pdf", "docx", "rtf", "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp"]

    @MainActor private func open(_ file: ChatFile) async throws -> Bool {
        guard let copy = center.reader.original(file) else { throw ChatError(.gone) }
        guard file.kind != .text, ChatBridge.harmless.contains(copy.pathExtension.lowercased()) else { desk.showFile(copy); return true }
        return await desk.openFile(copy)
    }

    private func page(_ v: ChatValues, _ file: ChatFile) throws -> ChatPageText {
        let pages = center.reader.pages(file), text: String
        if let page = v.int("page") {
            guard file.pages > 0, page <= pages.count else { throw ChatError(.not_now) }
            text = pages[page - 1]
        } else {
            guard file.pages == 0, let only = pages.first else { throw ChatError(.not_now) }
            text = only
        }
        let part = part(text, near: v.text("near"))
        return ChatPageText(page: v.int("page") ?? 0, of: file.pages, text: part.text, passage: part.passage, cut: part.cut ? true : nil)
    }

    @MainActor private func picture(_ v: ChatValues, _ file: ChatFile) async throws -> ChatImage {
        if v.flag("small") == true {
            guard let small = center.reader.small(file) else { throw ChatError(.not_now) }
            return small
        }
        if let page = v.int("page"), page > file.pages { throw ChatError(.not_now) }
        return try await center.reader.picture(file, page: v.int("page"), passage: v.span).get()
    }

    /// The closest passage, and of a very long text the part around it.
    private func part(_ text: String, near: String) -> (text: String, passage: ChatSpan?, cut: Bool) {
        let text = ChatText.whole(text), found = near.isEmpty ? nil : center.passage.find(near, in: text), most = ChatLimit.pageText
        guard text.utf16.count > most else { return (text, found.map(ChatSpan.init), false) }
        let whole = text as NSString, middle = found.map { ($0.lowerBound + $0.upperBound) / 2 } ?? 0
        var from = min(max(0, middle - most / 2), whole.length - most), end = from + most
        // Never through a letter.
        if from > 0 { from = NSMaxRange(whole.rangeOfComposedCharacterSequence(at: from - 1)) }
        if end < whole.length { end = max(from, whole.rangeOfComposedCharacterSequence(at: end).location) }
        let passage = found.flatMap { $0.lowerBound >= from && $0.upperBound <= end ? ChatSpan(($0.lowerBound - from)..<($0.upperBound - from)) : nil }
        return (whole.substring(with: NSRange(location: from, length: end - from)), passage, true)
    }

    // MARK: - Out of the chat

    private func stored(_ message: String, _ chat: String) throws -> ChatMessage {
        _ = try center.existing(chat)
        guard let found = center.message(message, chat: chat) else { throw ChatError(.gone) }
        return found
    }

    private func words(_ chat: String) throws -> ChatExport {
        _ = try center.existing(chat)
        return ChatExport(sources: center.store.sources(chat))
    }

    @MainActor private func save(_ chat: String, _ message: String?, _ over: String?) async throws -> Bool {
        let meta = try center.existing(chat), words = try words(chat)
        let messages = try message.map { [try stored($0, chat)] } ?? center.path(chat)
        let text = message == nil ? words.whole(meta, messages, files: center.store.files(chat)) : messages.map(words.withSources).joined()
        let title = meta.title.isEmpty ? "Chat" : meta.title
        let name = title.components(separatedBy: CharacterSet(charactersIn: "/:\\")).joined(separator: "-").trimmingCharacters(in: CharacterSet(charactersIn: ". "))
        guard let done = try await atDesk({ await $0.saveText(text, name: (name.isEmpty ? "Chat" : name) + ".md", over: over) }) else { return false }
        try done.get()
        return true
    }

    // MARK: - To the page

    /// The batch travels as a value, never as program text. The page's own answer is not waited for.
    static func push(_ batch: Body, into web: WKWebView?, _ done: @escaping (ChatPush) -> Void) {
        guard let web else { done(.missing); return }
        let script = "const chat = window.__hsLocalChat; if (typeof chat?.push !== 'function') return false; chat.push(batch); return true;"
        web.callAsyncJavaScript(script, arguments: ["batch": batch], in: nil, in: .page) { result in
            switch result {
            case .success(let taken): done(taken as? Bool == true ? .taken : .missing)
            case .failure: done(.failed)
            }
        }
    }
}

/// The main page as a view of the center. Its web view can be another one after menu bar mode.
final class ChatMainPage: ChatOutlet {
    var chat: String?
    let isWindow = false
    private let web: () -> WKWebView?
    init(web: @escaping () -> WKWebView?) { self.web = web }
    func push(_ batch: [String: Any], _ done: @escaping (ChatPush) -> Void) { ChatBridge.push(batch, into: web(), done) }
}

/// The small windows, as the bridge needs them (`ChatWindows`).
protocol ChatWindowing: AnyObject {
    /// nil: it is there, in front of the others. Else `not_now`: too many, or it can't be made safe.
    @MainActor func open(_ chat: String) async -> ChatError?
    func isInFront(_ chat: String) -> Bool
    func setInFront(_ chat: String, _ on: Bool)
    func showMain()
    func dress(_ look: ChatLook)
}

/// The values of a payload that `ChatRule` has accepted.
private struct ChatValues {
    let body: [String: Any]

    func may(_ key: String) -> String? { body[key] as? String }
    func text(_ key: String) -> String { may(key) ?? "" }
    func texts(_ key: String) -> [String] { body[key] as? [String] ?? [] }
    func flag(_ key: String) -> Bool? { CodeField.bool(body[key]) }
    func int(_ key: String) -> Int? { CodeField.int(body[key]) }
    func number(_ key: String) -> Double? { CodeField.number(body[key]) }

    /// Without pages chosen `from` and `to` are 0.
    var files: [ChatSentFile] {
        (body["files"] as? [[String: Any]] ?? []).map { file in
            ChatSentFile(id: file["id"] as? String ?? "", from: CodeField.int(file["from"]) ?? 0, to: CodeField.int(file["to"]) ?? 0, of: 0)
        }
    }
    var pasted: [String]? { body["pasted"] as? [String] }
    var mine: [String] { body["mine"] as? [String] ?? [] }
    var span: Range<Int>? {
        let pair = (body["passage"] as? [Any] ?? []).compactMap(CodeField.int)
        return pair.count == 2 ? pair[0]..<(pair[0] + pair[1]) : nil
    }
    var look: ChatLook {
        ChatLook(theme: text("theme"), mode: .init(rawValue: text("mode")) ?? .light, effective: .init(rawValue: text("effective")) ?? .light,
                 vars: body["vars"] as? [String: String] ?? [:])
    }
}

// MARK: - A chat as text

/// Answers as they are read outside of Capiz: the marks become words, by the same rule as on the page (7.6), and the tags of colour and size go. The rest of
/// the Markdown stays. Only what was in the request is named.
struct ChatExport {
    let sources: [ChatSource]
    /// Code stays as it is, so it is matched first.
    private static let pattern = try! NSRegularExpression(pattern: "```[\\s\\S]*?(?:```|$)|`[^`\\n]*`|" + ChatMark.group)
    private static let one = try! NSRegularExpression(pattern: ChatMark.one)

    func of(_ message: ChatMessage) -> String {
        guard message.role == .model else { return message.text }
        let text = ChatPlain.text(message.text), whole = text as NSString
        var out = text
        for found in ChatExport.pattern.matches(in: text, range: NSRange(location: 0, length: whole.length)).reversed() where whole.character(at: found.range.location) == 0x5B {
            let words = ChatExport.one.matches(in: text, range: found.range).map { mark in
                name(mark, in: whole, message) ?? "source not found"
            }
            guard let range = Range(found.range, in: out) else { continue }
            out.replaceSubrange(range, with: "(" + words.joined(separator: "; ") + ")")
        }
        return out
    }

    private func name(_ mark: NSTextCheckingResult, in text: NSString, _ message: ChatMessage) -> String? {
        func number(_ at: Int) -> Int? { mark.range(at: at).location == NSNotFound ? nil : Int(text.substring(with: mark.range(at: at))) }
        if let n = number(4) {
            guard message.sources?.contains(n) == true, let source = sources.first(where: { $0.n == n }) else { return nil }
            guard let picture = source.pictures?.first(where: { $0.k == number(5) }) else { return source.site }
            return (picture.alt.isEmpty ? "picture" : "picture: \(picture.alt)") + ", \(source.site)"
        }
        guard let file = message.given?.first(where: { $0.n == number(2) }) else { return nil }
        let name = (file.name as NSString).deletingPathExtension
        guard let page = number(3) else { return name }
        return (file.from...max(file.from, file.to)).contains(page) && file.pages > 0 ? "\(name), p. \(page)" : nil
    }

    /// With the addresses of the sources that the text names.
    func withSources(_ message: ChatMessage) -> String {
        let named = (message.sources ?? []).filter { n in message.text.range(of: "\\bw\(n)\\b", options: .regularExpression) != nil }
        let lines = sources.filter { named.contains($0.n) }.map { "- \($0.site): <\($0.url)>" }
        return of(message) + "\n" + (lines.isEmpty ? "" : "\nSources:\n" + lines.joined(separator: "\n") + "\n")
    }

    func whole(_ chat: ChatMeta, _ messages: [ChatMessage], files: [ChatFile]) -> String {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_US_POSIX")
        format.dateFormat = "d MMMM yyyy, HH:mm"
        let parts = messages.map { message -> String in
            let who = message.role == .user ? "You" : "Answer"
            let when = format.string(from: Date(timeIntervalSince1970: Double(message.at) / 1_000))
            let names = (message.files ?? []).compactMap { sent in files.first { $0.id == sent.id }?.name }
            return "## \(who)\n\(when)\n\n" + (names.isEmpty ? "" : "Files: \(names.joined(separator: ", "))\n\n") + withSources(message)
        }
        return "# \(chat.title.isEmpty ? "Chat" : chat.title)\n\n" + parts.joined(separator: "\n")
    }
}

// MARK: - The Mac around the page

/// With the dev harness nothing leaves Capiz: panels are answered by it, and what would be opened is only noted.
final class ChatMacDesk: ChatDesk {
    /// The small window of a chat, for nil the main window.
    private let window: (String?) -> NSWindow?

    init(window: @escaping (String?) -> NSWindow?) { self.window = window }

    @MainActor func chooseFiles(over: String?) async -> [URL] {
        if DevHarness.isEnabled { return DevHarness.takeOpenPanelPaths() ?? [] }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        return await run(panel, over) == .OK ? panel.urls : []
    }

    @MainActor func saveText(_ text: String, name: String, over: String?) async -> Result<Void, ChatError>? {
        let place: URL
        if DevHarness.isEnabled {
            guard let path = DevHarness.takeSavePanelAutoPath() else { return nil }
            place = path
        } else {
            let panel = NSSavePanel()
            panel.nameFieldStringValue = name
            panel.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
            panel.canCreateDirectories = true
            guard await run(panel, over) == .OK, let url = panel.url else { return nil }
            place = url
        }
        do { try Data(text.utf8).write(to: place, options: .atomic); return .success(()) } catch { return .failure(ChatError(.no_space)) }
    }

    @MainActor private func run(_ panel: NSSavePanel, _ over: String?) async -> NSApplication.ModalResponse {
        let window = window(over)
        return await withCheckedContinuation { done in
            if let window, window.isVisible { panel.beginSheetModal(for: window) { done.resume(returning: $0) } } else { panel.begin { done.resume(returning: $0) } }
        }
    }

    @MainActor func confirm(_ question: ChatConfirm, over: String?) async -> Bool {
        await withCheckedContinuation { done in
            ConfirmPrompt.ask(window: window(over), title: question.title, message: question.message, confirmTitle: question.button, kind: question.kind) {
                done.resume(returning: $0)
            }
        }
    }

    @MainActor func openFile(_ file: URL) async -> Bool {
        if DevHarness.isEnabled { DevHarness.recordOpen(path: file.path, op: "chat.file.open"); return true }
        return (try? await NSWorkspace.shared.open(file, configuration: NSWorkspace.OpenConfiguration())) != nil
    }

    func showFile(_ file: URL) {
        if DevHarness.isEnabled { DevHarness.recordOpen(path: file.path, op: "chat.file.show"); return }
        NSWorkspace.shared.activateFileViewerSelecting([file])
    }

    @MainActor func openLink(_ url: URL, over: String?, quiet: Bool) async -> Bool {
        await withCheckedContinuation { done in ExternalOpener.open(url, via: "chat", window: window(over), quiet: quiet) { opened, _ in done.resume(returning: opened) } }
    }

    @MainActor func openOmlx() async -> Bool {
        if DevHarness.isEnabled { DevHarness.recordOpen(path: CodeOmlx.app, op: "chat.omlx.open"); return true }
        guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: CodeOmlx.app) else { return false }
        return (try? await NSWorkspace.shared.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration())) != nil
    }

    func copy(_ text: String) {
        let board = DevHarness.pasteboard
        board.clearContents()
        board.setString(text, forType: .string)
    }
}
