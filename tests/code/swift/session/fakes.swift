import Foundation

// Stand-ins for everything around a session: time, omp, copies, checks and the center. The store is the real one, in a folder of its own.

let workFolder = URL(fileURLWithPath: CommandLine.arguments[3])
var failures = 0, passes = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String, line: Int = #line) {
    if ok { passes += 1 } else { failures += 1; print("✗ line \(line): \(what())") }
}
func eq<T: Equatable>(_ got: T, _ want: T, _ what: String, line: Int = #line) {
    if got == want { passes += 1 } else { failures += 1; print("✗ line \(line): \(what)\n    got:      \(got)\n    expected: \(want)") }
}

/// Time that only goes on when a test says so.
final class FakeClock {
    private(set) var ms: Int64 = 1_787_000_000_000
    private var timers: [(due: Int64, number: Int, block: () -> Void)] = []
    private var number = 0

    func after(_ seconds: TimeInterval, _ block: @escaping () -> Void) {
        number += 1
        timers.append((ms + Int64(seconds * 1000), number, block))
    }
    func advance(_ by: Int64) {
        let end = ms + by
        while let at = timers.indices.filter({ timers[$0].due <= end }).min(by: { (timers[$0].due, timers[$0].number) < (timers[$1].due, timers[$1].number) }) {
            let timer = timers.remove(at: at)
            ms = max(ms, timer.due)
            timer.block()
        }
        ms = max(ms, end)
    }
}

/// omp without a process. A test, or `Player`, decides what it says.
final class FakeLink: OmpLink {
    typealias Reply = (Result<[String: Any], CodeError>) -> Void
    var onFrames: (([[String: Any]]) -> Void)?
    var onReady: ((OmpReady) -> Void)?
    var onExit: ((OmpExit) -> Void)?
    var pid: Int32? { up ? 4_711 : nil }
    var errorTail = "last words"

    var state: [String: Any] = ["messageCount": 0, "isSettled": true, "sessionId": "omp-1"]
    var nextState: (() -> [String: Any])?
    var messages: [[String: Any]] = []                  // for get_branch_messages
    var plans: [OmpStartPlan] = [], rewritten: [OmpStartPlan] = []
    var sent: [[String: Any]] = []
    var waiting: [(command: [String: Any], reply: Reply?)] = []     // commands that a test answers itself
    var silent: Set<String> = []                        // types that get no answer
    var given: [TimeInterval] = []                      // how long it had to end
    var up = false, getsReady = true, stopsAtOnce = true
    private var goodbye: (() -> Void)?

    func start(_ plan: OmpStartPlan) {
        check(!up, "omp was started while the last one was still there")
        plans.append(plan)
        up = true
        if getsReady { DispatchQueue.main.async { self.greet() } }
    }
    func greet() { onReady?(OmpReady(state: state, models: [])) }
    func rewrite(_ plan: OmpStartPlan) { rewritten.append(plan) }

    func send(_ command: [String: Any], reply: Reply?) {
        check(JSONSerialization.isValidJSONObject(command), "a command that is no JSON: \(command)")
        sent.append(command)
        let type = command["type"] as? String ?? ""
        guard up else { reply.map { reply in DispatchQueue.main.async { reply(.failure(CodeError(.not_now))) } }; return }
        if silent.contains(type) { return }
        switch type {
        case "get_state": DispatchQueue.main.async { reply?(.success(self.nextState?() ?? self.state)) }
        case "get_branch_messages": DispatchQueue.main.async { reply?(.success(["messages": self.messages])) }
        default: waiting.append((command, reply))
        }
    }
    /// The oldest open command of this type.
    func take(_ type: String) -> (command: [String: Any], reply: Reply?)? {
        waiting.firstIndex { $0.command["type"] as? String == type }.map { waiting.remove(at: $0) }
    }
    func say(_ frames: [String: Any]...) { onFrames?(frames) }

    func stop(within: TimeInterval, done: @escaping () -> Void) {
        goodbye = done
        given.append(within)
        if stopsAtOnce { DispatchQueue.main.async { self.leave() } }
    }
    func leave() { exit(OmpExit(asked: true, ready: true, status: 0, signal: nil, error: nil)) }
    /// Capiz itself does not let it start: there never was a process.
    func refuse(_ why: String?) { exit(OmpExit(asked: false, ready: false, status: nil, signal: nil, error: CodeError(.start_failed, detail: why))) }
    func die(ready: Bool = true) {
        exit(OmpExit(asked: false, ready: ready, status: nil, signal: 9, error: CodeError(ready ? .stopped_itself : .start_failed)))
    }
    private func exit(_ exit: OmpExit) {
        guard up else { return }
        up = false
        let open = waiting
        waiting = []
        open.forEach { $0.reply?(.failure(exit.error ?? CodeError(.not_now))) }
        onExit?(exit)
        goodbye?()
        goodbye = nil
    }
}

final class FakeRestore: CodeRestoring {
    var log: [String] = []
    var times: [[ClosedRange<Int64>]] = []              // those in which only the owner changed files, for each `after`
    var noted: [(request: Int, time: ClosedRange<Int64>)] = []      // those that were over before it
    private var told = 0
    var error: CodeErrorCode?
    var changed: [CodeChange] = []                      // what `after` finds
    var points: [CodeRestorePoint] = []
    var gate: CheckedContinuation<Void, Never>?, holds = false      // `before` takes its time

    func why(_ project: CodeProject) -> CodeErrorCode? { nil }
    func repair(_ projects: [CodeProject]) async {}
    @MainActor func before(_ p: CodeProject, _ n: Int, _ s: String, text: String) async -> CodePointInfo {
        log.append("before \(n)")
        if holds { await withCheckedContinuation { gate = $0 } }
        if error == nil { points.insert(CodeRestorePoint(request: n, session: s, at: 0, text: text, files: 0, undo: false), at: 0) }
        return CodePointInfo(request: n, made: 0, error: error)
    }
    @MainActor func after(_ p: CodeProject, _ n: Int, free: [ClosedRange<Int64>]) async -> CodeChanges { log.append("after \(n)"); times.append(noted[min(told, noted.count)...].map(\.time) + free); told = noted.count; return CodeChanges(changes: changed, files: changed.count, notCovered: [], more: false) }
    func setEntry(_ p: CodeProject, _ n: Int, _ entry: String) { log.append("entry \(n) \(entry)") }
    func addFree(_ p: CodeProject, _ n: Int, _ time: ClosedRange<Int64>) { noted.append((n, time)) }
    @MainActor func drop(_ p: CodeProject, _ n: Int) async { log.append("drop \(n)"); points.removeAll { $0.request == n } }
    func removeAll(project id: String) async {}
    @MainActor func list(_ p: CodeProject) async -> [CodeRestorePoint] { points }
    @MainActor func changes(_ p: CodeProject, _ n: Int) async -> CodeChanges { CodeChanges(changes: changed, files: changed.count, notCovered: [], more: false) }
    func diff(_ p: CodeProject, _ n: Int, _ path: String) async -> CodeDiff { CodeDiff(text: "", cut: false, binary: false) }
    func look(_ p: CodeProject, _ n: Int) async -> Result<CodeBackPlan, CodeError> { .success(CodeBackPlan(back: [], files: 0, yours: [])) }
    func saved(_ p: CodeProject, _ n: Int) async -> URL? { nil }
    func go(_ p: CodeProject, _ n: Int, undo: Int, replaceYours: Bool) async -> Result<CodeBackDone, CodeError> { .failure(CodeError(.back_failed)) }
}

final class FakeChecks: CodeChecking {
    var ran: [String] = []
    var gate: CheckedContinuation<Void, Never>?, holds = false
    func plan(_ p: CodeProject, _ c: [CodeChange]) async -> [CodeCheck] {
        c.isEmpty ? [] : [CodeCheck(id: "page", title: "The page opens", state: .skipped), CodeCheck(id: "errors", title: "No errors", state: .skipped),
                          CodeCheck(id: "tests", title: "Tests", state: .skipped, onClick: true)]
    }
    @MainActor func run(_ id: String, _ p: CodeProject, _ c: [CodeChange]) async -> CodeCheck {
        ran.append(id)
        if holds { await withCheckedContinuation { gate = $0 } }
        return CodeCheck(id: id, title: id, state: id == "errors" ? .look : .ok, onClick: id == "tests")
    }
}

final class FakeHost: CodeSessionHost {
    weak var session: CodeSession?
    var problem: CodeErrorCode?, why: String?
    var links: [URL] = []
    var models = ["mock-coder", "big", "gone"], own = false, other: CodeOther?
    /// Runs while the plan is on its way to the session.
    var during: (() -> Void)?
    var edit: (inout OmpStartPlan) -> Void = { _ in }
    @MainActor func startPlan(for id: String) async -> Result<OmpStartPlan, CodeError> {
        eq(session?.info.phase, .starting, "the phase when the plan is asked for")
        if let problem { return .failure(CodeError(problem, detail: why)) }
        let place = URL(fileURLWithPath: "/")
        during?()
        var plan = OmpStartPlan(program: place, data: place, project: place, folder: place, ompSession: id, mode: .askFirst, model: "", thinking: "low",
                                     models: models.map { CodeModel(id: $0, name: $0, loaded: true, loading: false, sees: true, context: 8_192, thinking: ["low"]) }, port: 8000, contextCap: 131_072, key: "not-a-key", own: own, other: other)
        edit(&plan)
        return .success(plan)
    }
    func openLink(_ url: URL) { links.append(url) }
    /// Before a request: does the model still read as much as omp was told? `looking` runs in the middle of finding that out.
    var right = true, looks = 0, looking: (() async -> Void)?
    @MainActor func isRight(_ plan: OmpStartPlan) async -> Bool { looks += 1; await looking?(); return right }
    /// Capiz's own look at a page of the project.
    var pages: [String?] = [], page: ((String?) async -> CodeToolAnswer)?
    @MainActor func checkPage(_ path: String?, for session: String) async -> CodeToolAnswer { pages.append(path); return await page?(path) ?? CodeToolAnswer(text: "Fine.") }
}

/// What the page would show if it knew only the events. At any time it must be the same as what a new page gets in its snapshot.
final class FakePage {
    var session: CodeSessionInfo?
    var items: [CodeItem] = [], asks: [CodeAsk] = [], live: [String: NSObject]
    var phases: [CodePhase] = [], drafts: [String] = [], asides: [(id: String, add: String?, done: Bool, error: CodeErrorCode?)] = []
    var pictures: [CodeImage] = []
    var asked: [CodeAsk] = [], gone: [(id: String, why: CodeEvent.Gone)] = []
    var checks: [CodeCheck] = [], commands = 0, copies = 0
    init(_ live: CodeLive) { self.live = live.json as? [String: NSObject] ?? [:] }

    func take(_ events: [CodeEvent]) {
        for event in events {
            check(JSONSerialization.isValidJSONObject(event.json), "an event that is no JSON: \(event)")
            switch event {
            case .session(let info):
                if phases.last != info.phase { phases.append(info.phase) }
                session = info
            case .ask(let ask):
                check(CodeField.id.accepts(ask.id) && !asks.contains { $0.id == ask.id }, "the id of a question: \(ask.id)")
                asks.append(ask)
                asked.append(ask)
            case .askGone(_, let id, let why):
                check(asks.contains { $0.id == id }, "a question that was not open is gone")
                asks.removeAll { $0.id == id }
                gone.append((id, why))
            case .item(_, let item):
                check(CodeField.id.accepts(item.id), "the id of an item: \(item.id)")
                if case .result = item.body { check(!asks.contains { $0.item != nil }, "a result while a question of the request is open") }
                if let at = items.firstIndex(where: { $0.id == item.id }) { items[at] = item } else { items.append(item) }
            case .text(_, let id, let add):
                guard let at = items.firstIndex(where: { $0.id == id }) else { check(false, "text for an unknown item"); continue }
                switch items[at].body {
                case .answer(var body): body.text += add; items[at].body = .answer(body)
                case .thinking(var body): body.text += add; items[at].body = .thinking(body)
                default: check(false, "text for something that is no text")
                }
            case .out(_, let id, let tail):
                guard let at = items.firstIndex(where: { $0.id == id }), case .step(var body) = items[at].body else { check(false, "output for an unknown step"); continue }
                body.tail = tail
                items[at].body = .step(body)
            case .live(_, let set): for (key, value) in set { live[key] = value as? NSObject }
            case .check(_, _, let one): checks.append(one)
            case .commands: commands += 1
            case .aside(_, let id, let add, let done, let error): asides.append((id, add, done, error))
            case .draft(_, let text, let images): drafts.append(text); pictures += images
            case .restore: copies += 1
            default: check(false, "an event that a session does not send")
            }
        }
    }
}

/// A session with its surroundings, in a data folder of its own.
@MainActor final class Desk {
    static var count = 0
    let clock = FakeClock(), restore = FakeRestore(), checks = FakeChecks(), host = FakeHost()
    private(set) var link = FakeLink()
    let data: URL, shop: URL
    private(set) var store: CodeStore
    private(set) var session: CodeSession
    private(set) var page: FakePage
    let id: String

    init(auto: Bool = true) {
        Desk.count += 1
        data = workFolder.appendingPathComponent("data-\(Desk.count)")
        shop = workFolder.appendingPathComponent("shop-\(Desk.count)")
        for folder in [data, shop] { try! FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
        store = CodeStore(data: data)
        store.prefs.checksAuto = auto
        store.prefs.model = "mock-coder"
        let project = try! store.addProject(shop).get()
        let info = try! store.newSession(project: project.id, name: nil).get()
        id = info.id
        (session, page) = Desk.open(info, link, store, restore, checks, host, clock)
    }

    private static func open(_ info: CodeSessionInfo, _ link: FakeLink, _ store: CodeStore, _ restore: FakeRestore, _ checks: FakeChecks, _ host: FakeHost,
                             _ clock: FakeClock) -> (CodeSession, FakePage) {
        let session = CodeSession(info, host: host, parts: .init(link: link, store: store, restore: restore, checks: checks, now: { clock.ms }, after: clock.after))
        let page = FakePage(session.live)
        page.items = store.items(session: info.id, before: nil, limit: 200).items
        page.phases = [info.phase]
        session.onEvents = { page.take($0) }
        host.session = session
        return (session, page)
    }

    /// Capiz ends (or crashes) and is started again.
    func reopen(link: FakeLink = FakeLink()) {
        clock.advance(60_000)
        session.onEvents = nil
        store = CodeStore(data: data)
        self.link = link
        (session, page) = Desk.open(store.sessions.first { $0.id == id }!, link, store, restore, checks, host, clock)
    }

    var folder: URL { store.sessionFolder(id)! }
    var phase: CodePhase { session.info.phase }
    var items: [CodeItem] { store.items(session: id, before: nil, limit: 200).items }
    var results: [CodeItem.Result] { items.compactMap { if case .result(let result) = $0.body { return result } else { return nil } } }
    var notices: [CodeItem.Notice] { items.compactMap { if case .notice(let notice) = $0.body { return notice } else { return nil } } }

    /// Lets everything run that can run without time going on.
    func rest() async { for _ in 0..<40 { await Task.yield() } }
    func wait(_ ms: Int64) async { await rest(); clock.advance(ms); await rest() }

    /// Lets time go on until it is so, at most a minute.
    func until(_ what: String, line: Int = #line, _ done: () -> Bool) async {
        for _ in 0..<1_200 {
            await rest()
            if done() { return }
            clock.advance(50)
        }
        check(false, "never came: \(what) (phase \(phase))", line: line)
    }

    func ready() async { session.warm(); await until("idle") { phase == .idle } }

    /// Sends a request and answers its prompt. Gives the id that omp repeats in `prompt_result`.
    @discardableResult
    func ask(_ text: String, line: Int = #line) async -> String {
        do { _ = try await session.send(CodeMessage(text: text)) } catch { check(false, "not sent: \(error)", line: line) }
        await until("the prompt", line: line) { link.waiting.contains { $0.command["type"] as? String == "prompt" } }
        let prompt = link.take("prompt")!
        prompt.reply?(.success([:]))
        link.say(["type": "agent_start"], Frame.user(prompt.command["message"] as? String ?? ""))
        await rest()
        return prompt.command["id"] as? String ?? ""
    }

    /// The page and a new page show the same.
    func compare(_ what: String) {
        var snapshot = items
        for item in session.unsaved { if let at = snapshot.firstIndex(where: { $0.id == item.id }) { snapshot[at] = item } else { snapshot.append(item) } }
        eq(page.items.map(text).sorted(), snapshot.map(text).sorted(), "\(what): the items of the events and of the snapshot")
        eq(page.asks, session.asks, "\(what): the questions")
        eq(NSDictionary(dictionary: page.live), NSDictionary(dictionary: session.live.json as? [String: Any] ?? [:]), "\(what): live")
        if let last = page.session { eq(last, session.info, "\(what): the session") }
        eq(store.sessions.first { $0.id == id }.map { $0.asks }, session.info.asks, "\(what): the saved session")
    }
    private func text(_ item: CodeItem) -> String {
        String(decoding: try! JSONSerialization.data(withJSONObject: item.json, options: [.sortedKeys, .fragmentsAllowed]), as: UTF8.self)
    }
}

/// Frames in the shape of the recorded ones, for what no recording has.
enum Frame {
    /// The text of a message of the owner.
    static func words(_ frame: [String: Any]) -> String? {
        guard frame["type"] as? String == "message_start", let message = frame["message"] as? [String: Any], message["role"] as? String == "user" else { return nil }
        return (message["content"] as? [[String: Any]])?.first?["text"] as? String
    }
    static func user(_ text: String) -> [String: Any] {
        ["type": "message_start", "messageId": "u", "message": ["role": "user", "attribution": "user", "content": [["type": "text", "text": text]]]]
    }
    static func answer(_ id: String, _ text: String, stop: String = "stop", error: String? = nil) -> [String: Any] {
        var message: [String: Any] = ["role": "assistant", "stopReason": stop, "content": text.isEmpty ? [] : [["type": "text", "text": text]]]
        message["errorMessage"] = error
        return ["type": "message_end", "messageId": id, "message": message]
    }
    static func delta(_ id: String, _ text: String) -> [String: Any] {
        ["type": "message_update", "messageId": id, "assistantMessageEvent": ["type": "text_delta", "contentIndex": 0, "delta": text]]
    }
    static func step(_ call: String, _ tool: String, _ args: [String: Any]) -> [String: Any] {
        ["type": "tool_execution_start", "toolCallId": call, "toolName": tool, "args": args]
    }
    static func update(_ call: String, _ text: String, async: String? = nil) -> [String: Any] {
        ["type": "tool_execution_update", "toolCallId": call, "partialResult": result(text, async)]
    }
    static func end(_ call: String, _ tool: String, _ text: String, async: String? = nil, error: Bool = false) -> [String: Any] {
        ["type": "tool_execution_end", "toolCallId": call, "toolName": tool, "result": result(text, async), "isError": error]
    }
    private static func result(_ text: String, _ async: String?) -> [String: Any] {
        ["content": [["type": "text", "text": text]], "details": async.map { ["async": ["state": $0, "jobId": "job"]] } ?? [:]]
    }
    static let end: [String: Any] = ["type": "agent_end", "messages": [], "yielded": true]
    static let settled: [String: Any] = ["type": "session_settled"]
    static func done(_ id: String, _ status: String = "completed", settled: Bool = true, error: String? = nil) -> [String: Any] {
        var frame: [String: Any] = ["type": "prompt_result", "id": id, "agentInvoked": true, "status": status, "sessionSettled": settled]
        if let error { frame["error"] = ["message": error] }
        return frame
    }
    static func approve(_ id: String, _ call: String, _ title: String) -> [String: Any] {
        ["type": "extension_ui_request", "id": id, "method": "select", "approval": true, "toolCallId": call, "title": title,
         "options": ["Approve", "Approve bash for this session", "Deny"]]
    }
}
