import Foundation

/// The center and the bridge with everything around them, a clock that only the test moves, and pages that keep up with the events.
@MainActor final class World {
    let store: ChatStoring, omlx = FakeOmlx(), asker = FakeAsker(), web = FakeWeb(), voice = FakeVoice(), desk = FakeDesk(), finder = FakeFinder(), other = FakeFinder(.firecrawl)
    let search: SlowSearch, reader: FakeReader, center: ChatCenter, bridge: ChatBridge, main: Page
    var time = 1_000.0, clicks = 0, here = false
    private var timers: [(due: Double, run: () -> Void)] = []

    init(_ store: ChatStoring = FakeStore()) {
        self.store = store
        if store.prefs.model.isEmpty { store.prefs.model = FakeOmlx.qwen }
        reader = FakeReader(store: store)
        search = SlowSearch(asker)
        center = ChatCenter(.init(store: store, omlx: omlx, asker: search, reader: reader, web: web, voice: voice, request: ChatRequest.self, passage: ChatPassage.self,
                                   finders: [finder, other]))
        bridge = ChatBridge(center: center, desk: desk)
        main = Page(FakeOutlet())
        center.now = { [unowned self] in time }
        center.after = { [unowned self] wait, run in timers.append((time + wait, run)) }
        bridge.readOnly = { false }
        bridge.takeClick = { [unowned self] in if clicks > 0 { clicks -= 1; return true }; return false }
        bridge.isHere = { [unowned self] in here }
        bridge.page = main.outlet
        _ = took()
    }

    /// Time goes by. Everything that is due in it runs, in its order.
    func pass(_ seconds: Double) {
        let end = time + seconds
        while let at = timers.indices.filter({ timers[$0].due <= end + 1e-9 }).min(by: { timers[$0].due < timers[$1].due }) {
            let timer = timers.remove(at: at)
            time = max(time, timer.due)
            timer.run()
        }
        time = end
    }

    /// The answer, or the code that the page would get.
    func ask(_ command: String, _ body: [String: Any] = [:], from page: Page? = nil, click: Bool = true) async -> [String: Any] {
        if click { clicks = 1; here = true } else { clicks = 0; here = false }
        let (value, code): (Any?, String?) = await withCheckedContinuation { done in
            bridge.handle("chat.\(command)", body.merging(["op": "chat.\(command)"]) { $1 }, from: (page ?? main).outlet) { done.resume(returning: ($0, $1)) }
        }
        clicks = 0
        return code.map { ["failed": $0] } ?? value as? [String: Any] ?? [:]
    }
    func hello(_ page: Page? = nil) async { (page ?? main).hello(await ask("hello", from: page)) }

    /// A new chat that is open in the main page.
    func chat(web: Bool = false) async -> String {
        let id = await ask("new", web ? ["web": true] : [:])["id"] as? String ?? "?"
        await open(id)
        return id
    }
    func open(_ chat: String, message: String? = nil, _ page: Page? = nil) async {
        let page = page ?? main, found = await ask("open", message.map { ["chat": chat, "message": $0] } ?? ["chat": chat], from: page)
        if let code = found["failed"] { check(false, "open: \(code)") } else { page.whole(found) }
    }
    func window(_ chat: String) async -> Page {
        let page = Page(FakeOutlet(chat: chat, window: true))
        center.add(page.outlet)
        await hello(page)
        await open(chat, page)
        return page
    }

    /// Sends and waits for the end. The ids of the question and the answer.
    @discardableResult func say(_ chat: String, _ text: String, _ more: [String: Any] = [:], from page: Page? = nil) async -> (question: String, answer: String) {
        let ids = await send(chat, text, more, from: page)
        await idle(chat)
        return ids
    }
    @discardableResult func send(_ chat: String, _ text: String, _ more: [String: Any] = [:], from page: Page? = nil) async -> (question: String, answer: String) {
        let own = page?.outlet.isWindow == true ? [:] : ["chat": chat], sent = await ask("send", more.merging(own) { $1 }.merging(["text": text]) { $1 }, from: page)
        if let code = sent["failed"] { check(false, "\(text): \(code)") }
        return (sent["question"] as? String ?? "?", sent["answer"] as? String ?? "?")
    }
    func idle(_ chat: String, line: Int = #line) async {
        if !(await until { self.center.runs[chat] == nil }) { check(false, "line \(line): still \(center.runs[chat]?.live.phase.rawValue ?? "?")"); _ = center.stop(chat) }
        pass(0.05)
    }
    func phase(_ chat: String) -> ChatPhase { center.runs[chat]?.live.phase ?? .idle }
    @discardableResult func reach(_ chat: String, _ phase: ChatPhase, line: Int = #line) async -> Bool {
        let there = await until { self.phase(chat) == phase }
        check(there, "line \(line): \(self.phase(chat).rawValue) instead of \(phase.rawValue)")
        return there
    }
    func answer(_ id: String, _ chat: String) -> ChatMessage { store.message(id, chat: chat) ?? ChatMessage(id: "none", parent: nil, role: .model, at: 0) }
    func file(_ name: String, in chat: String) async -> String {
        desk.files = [URL(fileURLWithPath: "/papers/\(name)")]
        let taken = await ask("file.pick", ["chat": chat])
        let id = (taken["files"] as? [[String: Any]])?.first?["id"] as? String ?? "?"
        if !reader.slow { await until { self.store.files(chat).first { $0.id == id }?.state != .reading } }
        return id
    }

    /// Does the page show what a page that opens the chat now would show?
    func equal(_ chat: String, _ what: String, _ page: Page? = nil, line: Int = #line) {
        pass(0.06)
        let page = page ?? main
        guard let now = (try? center.snapshot(chat))?.json as? [String: Any] else { check(false, "\(what): no snapshot"); return }
        page.same(as: now, room: center.runs[chat] == nil, what, line)
    }
}

/// The stand-in of the kit answers a search at once.
final class SlowSearch: ChatAsking {
    private let asker: FakeAsker
    /// A search answers only after this returns.
    var before: () async -> Void = {}
    init(_ asker: FakeAsker) { self.asker = asker }
    func answer(_ body: Data) -> AsyncThrowingStream<ChatPiece, Error> { asker.answer(body) }
    @MainActor func search(_ words: String) async -> Result<[ChatFound], ChatError> { let found = await asker.search(words); await before(); return found }
}

/// What engine.mjs does with a snapshot and the events after it.
@MainActor final class Page {
    let outlet: FakeOutlet
    private(set) var messages: [String: [String: Any]] = [:], order: [String] = [], sources: [String: String] = [:], files: [String: String] = [:]
    private(set) var live: [String: Any] = [:], room = "", info: [String: Any] = [:], chats = Set<String>()
    private(set) var seq = 0, gaps = 0
    private var taken = 0
    init(_ outlet: FakeOutlet) { self.outlet = outlet }

    func hello(_ answer: [String: Any]) {
        seq = answer["seq"] as? Int ?? -1
        chats = Set((answer["chats"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String })
        taken = outlet.batches.count
    }
    func whole(_ snapshot: [String: Any]) {
        eat()
        put(snapshot)
    }
    private func put(_ snapshot: [String: Any]) {
        let list = snapshot["messages"] as? [[String: Any]] ?? []
        order = list.compactMap { $0["id"] as? String }
        messages = Dictionary(uniqueKeysWithValues: list.map { ($0["id"] as! String, $0) })
        sources = Dictionary(uniqueKeysWithValues: (snapshot["sources"] as? [[String: Any]] ?? []).map { ("\($0["n"]!)", text($0)) })
        files = Dictionary(uniqueKeysWithValues: (snapshot["files"] as? [[String: Any]] ?? []).map { ($0["id"] as! String, text($0)) })
        live = snapshot["live"] as? [String: Any] ?? [:]
        room = text(["firstKept": snapshot["firstKept"], "fill": snapshot["fill"]])
        info = snapshot["chat"] as? [String: Any] ?? [:]
    }

    /// `now`: a snapshot of the moment. `room`: while an answer runs a snapshot already counts it, the page hears of it at the end.
    func same(as now: [String: Any], room isTold: Bool, _ what: String, _ line: Int) {
        eat()
        func byId(_ list: Any?) -> [String: String] { Dictionary(uniqueKeysWithValues: (list as? [[String: Any]] ?? []).map { ("\($0["id"] ?? $0["n"] ?? "?")", text($0)) }) }
        let phase = (now["live"] as? [String: Any])?["phase"] as? String
        Test.same(order.map { text(messages[$0] ?? [:]) }, (now["messages"] as? [[String: Any]] ?? []).map(text), "\(what): messages (line \(line))")
        Test.same(sources, byId(now["sources"]), "\(what): sources (line \(line))")
        Test.same(files, byId(now["files"]), "\(what): files (line \(line))")
        Test.same(text(info), text(now["chat"] ?? ""), "\(what): the chat (line \(line))")
        Test.same(live["phase"] as? String, phase, "\(what): phase (line \(line))")
        if isTold { Test.same(room, text(["firstKept": now["firstKept"], "fill": now["fill"]]), "\(what): room (line \(line))") }
    }

    /// The page does this itself when it reads the answer to `chat.file.remove`.
    func without(file id: String) { eat(); files[id] = nil }
    func forget() { eat(); outlet.forget(); taken = 0 }
    func eat() {
        let new = outlet.batches.dropFirst(taken)
        taken = outlet.batches.count
        for batch in new {
            let number = batch["seq"] as! Int
            if number <= seq { continue }                       // was in the hello already
            if number != seq + 1 { gaps += 1 }
            seq = number
            for event in batch["events"] as? [[String: Any]] ?? [] { take(event) }
        }
    }
    private func take(_ event: [String: Any]) {
        // A late word about the chat that was open before. The page passes over it too: `inOpen` in engine.mjs.
        if ["message", "text", "think", "sources", "file", "room"].contains(event["t"] as! String), let chat = event["chat"] as? String, chat != outlet.chat { return }
        func add(_ key: String) {
            let id = event["message"] as! String
            guard var message = messages[id] else { check(false, "\(key) for a message that the page does not have"); return }
            message[key] = (message[key] as? String ?? "") + (event["add"] as! String)
            messages[id] = message
        }
        switch event["t"] as! String {
        case "path":
            let snapshot = event["snapshot"] as! [String: Any]
            if (snapshot["chat"] as? [String: Any])?["id"] as? String == outlet.chat { put(snapshot) }
        case "message":
            let message = event["message"] as! [String: Any], id = message["id"] as! String
            // It names only sources that the page has.
            let named = (message["sources"] as? [Int] ?? []) + (message["steps"] as? [[String: Any]] ?? []).flatMap { $0["found"] as? [Int] ?? [] }
            check(named.allSatisfy { sources["\($0)"] != nil }, "a message before its sources")
            if messages[id] == nil { order.append(id) }
            messages[id] = message
        case "text": add("text")
        case "think": add("thinking")
        case "sources": for source in event["sources"] as! [[String: Any]] { sources["\(source["n"]!)"] = text(source) }
        case "file": let file = event["file"] as! [String: Any]; files[file["id"] as! String] = text(file)
        case "room": room = text(["firstKept": event["firstKept"], "fill": event["fill"]])
        case "live": let now = event["live"] as! [String: Any]; if now["chat"] as? String == outlet.chat { live = now; info["phase"] = now["phase"] }
        case "chat":
            let chat = event["chat"] as! [String: Any], id = chat["id"] as! String
            chats.insert(id)
            if id == outlet.chat { info = chat }
        case "chatGone": chats.remove(event["chat"] as! String)
        default: break
        }
    }
    /// The phases that the page was told, without repeats.
    func phases(_ chat: String) -> [String] {
        outlet.events("live").compactMap { $0["live"] as? [String: Any] }.filter { $0["chat"] as? String == chat }.compactMap { $0["phase"] as? String }
            .reduce(into: []) { if $0.last != $1 { $0.append($1) } }
    }
}

func search(_ words: String, _ id: String = "1") -> ChatCall { ChatCall(id: id, name: "web_search", arguments: text(["query": words])) }
func openPage(_ source: Any, _ id: String = "2") -> ChatCall { ChatCall(id: id, name: "open_page", arguments: text(["source": source])) }
/// What the model is told in a chat without anything private, after so many searches and pages of this answer.
func miss(_ why: ChatToolMiss, _ searches: Int = 0, _ pages: Int = 0) -> String {
    ChatRequest.miss(why, left: ChatLeft(searches: ChatLimit.searches - searches, pages: ChatLimit.opened - pages))
}
/// After it no more calls.
func last(_ why: ChatToolMiss) -> String { ChatRequest.miss(why, left: ChatLeft(searches: 0, pages: 0)) }
extension World {
    /// The newest request is one of the last two of its answer: what the model reads last says that it must answer, or calls are forbidden.
    var isOver: Bool {
        guard let body = asker.bodies.last else { return false }
        let told = (body["messages"] as? [[String: Any]])?.last { $0["role"] as? String == "tool" }?["content"] as? String ?? ""
        return body["tool_choice"] as? String == "none" || [ChatToolMiss.limit, .enough, .unknown].contains { told.hasSuffix(last($0)) }
    }
    var isForbidden: Bool { asker.bodies.last?["tool_choice"] as? String == "none" }
}
/// Beside a file, a picture or a pasted text there is less of everything.
func few(_ why: ChatToolMiss, _ searches: Int = 0, _ pages: Int = 0) -> String {
    ChatRequest.miss(why, left: ChatLeft(searches: ChatLimit.fewSearches - searches, pages: ChatLimit.fewOpened - pages))
}
/// Words that no wall minds, for many searches.
let subjects = ["garden", "kitchen", "window", "door", "roof", "floor", "paint", "lamp", "table", "chair", "carpet", "mirror", "fence", "cellar", "stairs"]
