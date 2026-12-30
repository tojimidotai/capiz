import AppKit
import WebKit

// One Capiz: the parts put together as `setUpChat` in the app does it, with the main page as a list of what it was told.

/// With the letters that JSON writes in another way.
let key = "canary/key\"with\\signs-0000"
/// Of the search service. Only the part "service" stores it.
let searchKey = "tvly-canary/key\"with\\signs-1111"
private let arguments = CommandLine.arguments
let files = URL(fileURLWithPath: arguments.count > 2 ? arguments[2] : "/nowhere", isDirectory: true)

extension AppPaths { static var webRootOverridden: Bool { false } }
enum WebManifest { static var files: [String: String] = [:] }

/// Capiz's own page files, as they are now. A copy, so that nobody changes them while the test runs.
enum Pages {
    static let folder = Kit.work.appendingPathComponent("web")
    static func take() throws {
        try FileManager.default.copyItem(at: Kit.root.appendingPathComponent("Capiz/Web"), to: folder)
        let from = folder.resolvingSymlinksInPath().path + "/"
        for case let file as URL in FileManager.default.enumerator(at: folder, includingPropertiesForKeys: [.isRegularFileKey]) ?? .init() {
            guard (try? file.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true, let data = try? Data(contentsOf: file) else { continue }
            WebManifest.files[String(file.resolvingSymlinksInPath().path.dropFirst(from.count))] = WebIntegrity.hexDigest(data)
        }
    }
}

/// What stands around Capiz on this Mac: which program is the oMLX app now.
enum Mac {
    static var app: Int32?
    static var port = 0
    /// Of everything that this test started.
    static var ports = Set<Int>()
    static var places: OmlxClient.Places { .init(app: { app }, installed: { true }, standardPort: port) }
    /// The search services: one stand-in plays both. Port 1: nobody is there.
    static var search = 1
    static var services: [ChatSearcher.Place] { ChatSearcher.Place.real.map { .init(service: $0.service, url: URL(string: "http://127.0.0.1:\(search)\($0.url.path)")!) } }
}

/// An answer that is written here instead of in `scenes`.
enum Turn {
    static let begin: [[String: Any]] = [["role": 1], ["progress": [5_210, 4_096, 4_096, 5_210]]]
    static let end: [[String: Any]] = [["usage": [5_210, 42, 4_096]], ["done": 1]]
    static func say(_ text: String, thinking: String = "Hm.") -> [String: Any] { ["say": begin + [["think": thinking], ["text": text, "in": 3], ["finish": "stop"]] + end] }
    static func call(_ name: String, _ arguments: [String: Any]) -> [String: Any] {
        ["say": begin + [["think": "I look."], ["call": [["name": name, "arguments": text(arguments)]]], ["finish": "tool_calls"]] + end]
    }
    /// A word every 0.05 s, for a minute.
    static let long: [String: Any] = ["say": begin + [["think": "One moment."], ["text": "word ", "times": 1_200, "in": 1_200, "every": 2.5], ["finish": "stop"]] + end]
}
extension StandIn {
    func play(_ turns: [[String: Any]], search: [[String: Any]] = []) {
        let file = Kit.work.appendingPathComponent("scene-\(UUID().uuidString.prefix(8)).json")
        var scene: [String: Any] = ["about": "of this test", "turns": turns]
        if !search.isEmpty { scene["search"] = [["ok": true, "provider": "ddgs", "results": search]] }
        try! Data(text(scene).utf8).write(to: file)
        play(file.path)
    }
    /// The bodies of the requests for an answer.
    var asked: [[String: Any]] { requests("/v1/chat/completions").compactMap { $0["body"] as? [String: Any] } }
    var words: [String] { requests("/v1/web/search").compactMap { ($0["body"] as? [String: Any])?["query"] as? String } }
}

@MainActor final class Capiz {
    let code: CodeStore, omlx: OmlxClient, link: ChatOmlxLink, store: ChatStore, docs: ChatDocs, center: ChatCenter, bridge: ChatBridge, windows: ChatWindows
    let voice = FakeVoice(), desk = FakeDesk(), main = Page(FakeOutlet())
    var clicks = 0, here = false, mains = 0
    /// What the section "Code" hears of oMLX, which is looked for only once.
    private(set) var codeHears = 0
    /// Every answer that a page got.
    private(set) var said = ""

    /// The same `data` again is Capiz after a new start.
    init(data: URL, web: StandIn?) {
        try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        let code = CodeStore(data: data), omlx = OmlxClient(store: code, places: Mac.places)
        let link = ChatOmlxLink(omlx: omlx, store: code, saveKey: { code.setKey($0) }, places: Mac.places), client = ChatClient(omlx: link)
        let finders = Mac.services.map { ChatSearcher(data: data, place: $0) }
        store = ChatStore(data: data, withoutKey: { finders.reduce(link.withoutKey($0)) { $1.withoutKey($0) } })
        docs = ChatDocs(store: store, runner: CodeRunner(), app: URL(fileURLWithPath: CommandLine.arguments[0]))
        let certificate = web.flatMap { SecCertificateCreateWithData(nil, (try! Data(contentsOf: URL(fileURLWithPath: $0.first["cert"] as! String))) as CFData) }
        let mac = ChatAddress("127.0.0.1")!
        let internet = ChatWeb.Places(resolve: { $0 == "home.example" ? [ChatAddress("192.168.1.5")!] : $0.hasSuffix(".example") ? [mac] : [] }, own: { [ChatNet("192.168.1.20/24")] },
                                      isPublic: { $0 == mac || ChatAddress.isPublic($0, own: $1) }, port: UInt16(web?.port ?? 1), anchor: certificate, seconds: 8)
        center = ChatCenter(.init(store: store, omlx: link, asker: client, reader: docs, web: ChatWeb(places: internet, reader: docs), voice: voice,
                                  request: ChatRequest.self, passage: ChatPassage.self, finders: finders))
        bridge = ChatBridge(center: center, desk: desk)
        bridge.page = main.outlet
        var show: () -> Void = {}
        windows = ChatWindows(bridge: bridge, parts: .init(
            files: { AppSchemeHandler(webRoot: Pages.folder, proxy: NetworkProxy(), localFiles: LocalFileRegistry()) },
            withoutPeers: { Peers.disablePeerConnections($0) != nil }, rules: data.appendingPathComponent("web-rules"), showMain: { show() }, receive: { _, then in then([], []) {} }))
        (self.code, self.omlx, self.link) = (code, omlx, link)
        windows.present = { _ in }                                                  // never on the owner's screen
        windows.screens = { [NSRect(x: 0, y: 0, width: 1_600, height: 1_000)] }
        omlx.onChange = { [unowned self] _ in codeHears += 1 }
        let first = omlx.onChange
        omlx.onChange = { first?($0); link.changed($0) }
        bridge.readOnly = { false }
        bridge.takeClick = { [unowned self] in clicks > 0 ? { clicks -= 1; return true }() : false }
        bridge.isHere = { [unowned self] in here }
        show = { [unowned self] in mains += 1 }
    }

    /// As the page asks. The answer, or `failed` with the code.
    func ask(_ command: String, _ body: [String: Any] = [:], click: Bool = true) async -> [String: Any] {
        (clicks, here) = (click ? 1 : 0, click)
        let (value, code): (Any?, String?) = await withCheckedContinuation { done in
            bridge.handlers["chat.\(command)"]!(body.merging(["op": "chat.\(command)"]) { $1 }) { done.resume(returning: ($0, $1)) }
        }
        (clicks, here) = (0, false)
        said += text(value ?? code ?? "") + "\n"
        return code.map { ["failed": $0] } ?? value as? [String: Any] ?? [:]
    }
    func hello() async { main.hello(await ask("hello")) }
    func open(_ chat: String, message: String? = nil) async {
        let found = await ask("open", message.map { ["chat": chat, "message": $0] } ?? ["chat": chat])
        if let code = found["failed"] { check(false, "open: \(code)") } else { main.whole(found) }
    }
    func chat(_ more: [String: Any] = [:]) async -> String {
        let id = await ask("new", more)["id"] as? String ?? "?"
        await open(id)
        return id
    }
    func send(_ chat: String, _ words: String, _ more: [String: Any] = [:]) async -> (question: String, answer: String) {
        let sent = await ask("send", more.merging(["chat": chat, "text": words]) { $1 })
        if let code = sent["failed"] { check(false, "\(words): \(code)") }
        return (sent["question"] as? String ?? "?", sent["answer"] as? String ?? "?")
    }
    /// Sends, waits for the end, and compares the page with a page that opens the chat now.
    @discardableResult func say(_ chat: String, _ words: String, _ more: [String: Any] = [:], line: Int = #line) async -> ChatMessage {
        let ids = await send(chat, words, more)
        await ends(chat, words, line)
        return answer(ids.answer, chat)
    }
    func ends(_ chat: String, _ what: String, _ line: Int = #line) async {
        if !(await until(15) { self.center.runs[chat] == nil }) { check(false, "\(what): still \(phase(chat).rawValue) (line \(line))"); _ = center.stop(chat) }
        await equal(chat, what, line)
    }
    func phase(_ chat: String) -> ChatPhase { center.runs[chat]?.live.phase ?? .idle }
    func reach(_ chat: String, _ phase: ChatPhase, line: Int = #line) async {
        let there = await until(8) { self.phase(chat) == phase }
        check(there, "\(self.phase(chat).rawValue) instead of \(phase.rawValue) (line \(line))")
    }
    /// A few words of the answer are there.
    func writes(_ chat: String, line: Int = #line) async {
        let there = await until(8) { (self.center.runs[chat]?.message.text.count ?? 0) > 9 }
        check(there, "nothing is written (line \(line))")
    }
    func answer(_ id: String, _ chat: String) -> ChatMessage { store.message(id, chat: chat) ?? ChatMessage(id: "none", parent: nil, role: .model, at: 0) }
    func quiet() async {
        var count = -1
        while count != main.outlet.batches.count { count = main.outlet.batches.count; await seconds(0.12) }
        main.eat()
    }
    func equal(_ chat: String, _ what: String, _ line: Int = #line) async {
        guard main.outlet.chat == chat else { return }
        await quiet()
        guard let now = (try? center.snapshot(chat))?.json as? [String: Any] else { return check(false, "\(what): no snapshot (line \(line))") }
        main.same(as: now, room: true, what, line)
        same(main.gaps, 0, "\(what): no batch was lost (line \(line))")
    }
    func pick(_ names: [String], in chat: String) async -> (files: [[String: Any]], refused: [[String: Any]]) {
        desk.files = names.map(files.appendingPathComponent)
        let taken = await ask("file.pick", ["chat": chat])
        return (taken["files"] as? [[String: Any]] ?? [], taken["refused"] as? [[String: Any]] ?? [])
    }
    /// One file, taken and read.
    func read(_ name: String, in chat: String, limit: Double = 15) async -> ChatFile {
        let taken = await pick([name], in: chat), id = taken.files.first?["id"] as? String ?? "?"
        await until(limit) { self.store.files(chat).first { $0.id == id }?.state != .reading }
        guard let file = store.files(chat).first(where: { $0.id == id }) else { check(false, "\(name) was not taken: \(said.split(separator: "\n").last ?? "") \(taken)"); return ChatFile(id: "none", chat: chat, n: 0, name: name, kind: .pdf, size: 0, state: .failed) }
        same(file.state, .ready, "\(name) \(file.error?.rawValue ?? "")")
        return file
    }
    /// Finds oMLX and waits until everybody has heard of it.
    func find() async -> String { let state = await ask("omlx.find")["state"] as? String ?? "?"; await quiet(); return state }

    /// The page of a small window with this chat, when it is ready.
    func page(_ chat: String, _ title: String, line: Int = #line) async -> WKWebView? {
        same(await ask("window.open", ["chat": chat])["opened"] as? Bool, true, "a small window (line \(line))")
        guard let web = windows.window(chat)?.contentView?.subviews.first as? ChatWebView else { check(false, "no web view (line \(line))"); return nil }
        if await comes(8, { await js(web, "return typeof window.__hsLocalChat?.push === 'function' && document.title") as? String == title }) { return web }
        let shows = await js(web, "return document.title + ' ' + document.body.innerText") as? String
        check(false, "the page of the window did not get ready (line \(line)): \(shows ?? "nothing")")
        return nil
    }

    func quit() { windows.closeAll(); center.endAll() }
}

@MainActor func js(_ web: WKWebView, _ script: String, _ arguments: [String: Any] = [:]) async -> Any? {
    try? await web.callAsyncJavaScript(script, arguments: arguments, in: nil, contentWorld: .page)
}
/// Also for what has to be asked for.
@MainActor func comes(_ seconds: Double, _ ready: () async -> Bool) async -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while Date() < end { if await ready() { return true }; try? await Task.sleep(nanoseconds: 20_000_000) }
    return await ready()
}

/// What a request says, as text of all its messages.
func words(_ body: [String: Any]?, role: String? = nil) -> String {
    (body?["messages"] as? [[String: Any]] ?? []).filter { role == nil || $0["role"] as? String == role }.map { message in
        message["content"] as? String ?? (message["content"] as? [[String: Any]] ?? []).compactMap { $0["text"] as? String }.joined(separator: "\n")
    }.joined(separator: "\n")
}
/// oMLX has computed the beginning of a request only once if the next one begins in the same way.
@MainActor func goesOn(_ old: [String: Any]?, _ new: [String: Any]?, _ what: String, line: Int = #line) {
    let old = (old?["messages"] as? [[String: Any]] ?? []).map(text), new = (new?["messages"] as? [[String: Any]] ?? []).map(text)
    check(!old.isEmpty && new.count > old.count && Array(new.prefix(old.count)) == old, "\(what): the same beginning (line \(line))")
}
