import Foundation

// Stand-ins for everything around the center. They note what was asked of them in `calls` and answer at once.

var calls: [String] = []
func took() -> [String] { defer { calls = [] }; return calls }

final class FakeStore: CodeStoring {
    var folder = URL(fileURLWithPath: "/data/code", isDirectory: true)
    var prefs = CodePrefs(model: "coder")
    var projects: [CodeProject] = []
    var failing: [String: CodeErrorCode] = [:]
    var sessions: [CodeSessionInfo] = []
    var saved: [String: [CodeItem]] = [:]
    var key: String? = "secret-key-of-the-test"
    var numbers: [String: Int] = [:]
    var said: [String: CodeTrustSaid] = [:]
    var skillsOff: [String] = [] { didSet { calls.append("skills off \(skillsOff)") } }

    func trust(_ project: String) -> CodeTrustSaid? { said[project] }
    func setTrust(_ project: String, _ said: CodeTrustSaid) { calls.append("trust \(said.use)"); self.said[project] = said }
    func addProject(_ folder: URL) -> Result<CodeProject, CodeError> {
        if folder.path == "/" { return .failure(CodeError(.folder_too_wide)) }
        let project = CodeProject(id: folder.lastPathComponent, name: folder.lastPathComponent, place: "~/x", path: folder.path)
        projects.append(project)
        return .success(project)
    }
    func openProject(_ id: String) -> Result<URL, CodeError> {
        if let code = failing[id] { return .failure(CodeError(code)) }
        return projects.first { $0.id == id }.map { .success(URL(fileURLWithPath: $0.path)) } ?? .failure(CodeError(.not_now))
    }
    func removeProject(_ id: String) { calls.append("store.removeProject \(id)"); projects.removeAll { $0.id == id }; sessions.removeAll { $0.project == id } }
    func nextRequest(project: String) -> Int { numbers[project, default: 3] += 1; return numbers[project]! }
    func giveBack(request: Int, project: String) { calls.append("giveBack \(request)"); numbers[project] = request - 1 }
    func newSession(project: String, name: String?) -> Result<CodeSessionInfo, CodeError> {
        let session = info(sessions.count + 1, project, name ?? "")
        sessions.append(session)
        return .success(session)
    }
    func save(_ session: CodeSessionInfo) { if let at = sessions.firstIndex(where: { $0.id == session.id }) { sessions[at] = session } }
    func removeSession(_ id: String) { calls.append("store.removeSession"); sessions.removeAll { $0.id == id } }
    func sessionFolder(_ id: String) -> URL? { folder.appendingPathComponent("sessions/\(id)") }
    func ompSession(_ id: String) -> String? { id }
    func setOmpSession(_ id: String, to omp: String) {}
    func append(_ item: CodeItem, session: String) { saved[session, default: []].append(item) }
    func items(session: String, before: String?, limit: Int) -> CodeItemPage {
        let all = saved[session] ?? []
        return CodeItemPage(items: Array(all.suffix(limit)), older: all.count > limit)
    }
    func saveOutput(_ text: String, session: String, item: String) {}
    func output(session: String, item: String) -> CodeOutput? { item == "i-10" ? CodeOutput(text: "all of it", cut: false) : nil }
    var hasKey: Bool { key != nil }
    func setKey(_ key: String?) -> Bool { self.key = key; return true }
    func withKey<T>(_ body: (String) -> T) -> T? { key.map(body) }
}

/// Session `n`; its id is a lower-case UUID that ends with the number.
func id(_ n: Int) -> String { "00000000-0000-4000-8000-" + String(format: "%012d", n) }
func info(_ n: Int, _ project: String = "shop-1", _ name: String = "") -> CodeSessionInfo {
    CodeSessionInfo(id: id(n), project: project, name: name, mode: .askCommands, model: "coder", thinking: "medium", created: Int64(n), updated: Int64(n))
}

final class FakeOmp: OmpInstalling {
    var state = CodeOmp(state: .ready, version: "19.8.14", tested: "19.8.14")
    var onChange: ((CodeOmp) -> Void)?
    var program: Result<URL, CodeError> = .success(URL(fileURLWithPath: "/omp"))
    func download(latest: Bool) { calls.append("download \(latest ? "latest" : "tested")") }
    func look() { calls.append("look") }
    func cancel() { calls.append("cancel") }
    /// Runs while omp is looked at.
    var during: (() -> Void)?
    @MainActor func verified() async -> Result<URL, CodeError> { during?(); return program }
}

final class FakeOmlx: OmlxFinding {
    var state = FakeOmlx.ready
    var mayHaveKey = true, ownKey: String?, other: OmlxOther?, own: OmlxOwn?
    /// It holds its port, but takes no connection.
    var isBusy = false
    @MainActor func ownKey(at port: Int, seconds: Double) async -> Result<String, CodeError> {
        if isBusy { return .failure(CodeError(.busy)) }
        return ownKey.map { .success($0) } ?? .failure(CodeError(.omlx_off))
    }
    /// The oMLX app: why it is not at its port any more. nil: it is. `proving` runs while that is being found out.
    var problem: CodeErrorCode?, proved: [Int] = [], proving: (() -> Void)?, onGone: (() -> Void)?
    @MainActor func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? { proved.append(port); proving?(); return problem }
    /// Another engine: what it says after a model was woken. nil: there is nothing to find out.
    var wakes: (() -> Result<CodeOmlx?, CodeError>)?
    /// What the next look finds.
    var next = FakeOmlx.ready
    var onChange: ((CodeOmlx) -> Void)?
    static let ready = CodeOmlx(state: .ready, port: 8123, models: ["coder", "mock-coder", "mock-eyes"].map {
        CodeModel(id: $0, name: $0, loaded: true, loading: false, sees: false, context: 131_072, thinking: ["off", "medium"])
    })
    @MainActor func find(port: Int?) async -> CodeOmlx { calls.append("find"); state = next; onChange?(state); return state }
    func load(_ model: String) async -> CodeOmlx { state }
    @MainActor func measure(_ model: String) async -> Result<CodeOmlx?, CodeError> {
        guard let wakes else { return .success(nil) }
        calls.append("wake \(model)")
        let said = wakes()
        if case .success(let found?) = said { state = found; onChange?(state) }
        return said
    }
}

/// The set-up of Capiz's own oMLX: only whether the owner has chosen that one.
final class FakeOwn: OmlxOwn {
    let isChosen: Bool, isComing = false, seat: OmlxSeat? = nil
    init(_ isChosen: Bool) { self.isChosen = isChosen }
    func ready() async -> OmlxSeat? { nil }
    func name(of model: String) -> String? { nil }
}

/// Another engine that the owner chose.
final class FakeOther: OmlxOther {
    var who = CodeOther(name: "Ollama", kind: .ollama)
    /// The port at which it still is, in the last moment.
    var port: Int? = 11_434, isBusy = false
    func look() async -> CodeOmlx { CodeOmlx(state: .off, other: who) }     // the center only asks its `OmlxFinding`
    @MainActor func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? {
        calls.append("still there")
        return isBusy ? .busy : port == self.port ? nil : .omlx_other
    }
}

final class FakeRestore: CodeRestoring {
    var result: Result<CodeBackDone, CodeError> = .success(CodeBackDone(undo: 4, kept: []))
    /// Runs in the middle of going back.
    var during: (() async -> Void)?
    func why(_ project: CodeProject) -> CodeErrorCode? { nil }
    func repair(_ projects: [CodeProject]) async { await MainActor.run { calls.append("repair \(projects.count)") } }
    func before(_ p: CodeProject, _ n: Int, _ s: String, text: String) async -> CodePointInfo { CodePointInfo(request: n, made: 0) }
    func after(_ p: CodeProject, _ n: Int, free: [ClosedRange<Int64>]) async -> CodeChanges { await MainActor.run { calls.append("after \(n)") }; return CodeChanges(changes: [], files: 0, notCovered: [], more: false) }
    func setEntry(_ p: CodeProject, _ n: Int, _ entry: String) {}
    func addFree(_ p: CodeProject, _ n: Int, _ time: ClosedRange<Int64>) {}
    func drop(_ p: CodeProject, _ n: Int) async {}
    func removeAll(project id: String) async { await MainActor.run { calls.append("copies gone \(id)") } }
    func list(_ p: CodeProject) async -> [CodeRestorePoint] { [CodeRestorePoint(request: 1, session: id(1), at: 1, text: "a", files: 1, undo: false)] }
    func changes(_ p: CodeProject, _ n: Int) async -> CodeChanges { CodeChanges(changes: [CodeChange(path: "a", kind: .added)], files: 1, notCovered: [], more: false) }
    func diff(_ p: CodeProject, _ n: Int, _ path: String) async -> CodeDiff { CodeDiff(text: path, cut: false, binary: false) }
    func look(_ p: CodeProject, _ n: Int) async -> Result<CodeBackPlan, CodeError> { .success(CodeBackPlan(back: [], files: 0, yours: [])) }
    func saved(_ p: CodeProject, _ n: Int) async -> URL? { n == 3 ? URL(fileURLWithPath: "/copies/\(p.id)/\(n)") : nil }
    @MainActor func go(_ p: CodeProject, _ n: Int, undo: Int, replaceYours: Bool) async -> Result<CodeBackDone, CodeError> {
        calls.append("go \(n) undo \(undo)\(replaceYours ? " replace" : "")")
        await during?()
        return result
    }
}

final class FakePreview: CodePreviewing {
    var state = CodePreviewState()
    var onChange: ((CodePreviewState) -> Void)?
    var onPoint: ((CodePoint) -> Void)?
    var found = CodeFound(pages: ["index.html"], ports: [CodeFound.Port(port: 5173, name: "node")], apps: [])
    @MainActor func find(_ p: CodeProject, omp: [Int32]) async -> CodeFound { calls.append("pages \(omp)"); return found }
    func open(_ p: CodeProject, path: String) { calls.append("open \(path)"); state = CodePreviewState(state: .opening, path: path) }
    func open(_ p: CodeProject, port: Int) { calls.append("open \(port)"); state = CodePreviewState(state: .opening, port: port) }
    func place(_ r: CGRect, radius: Double, visible: Bool) { calls.append("place \(Int(r.width)) \(visible)") }
    func set(size: CodePreviewState.Size?, point: Bool?) { calls.append("set") }
    func reload() { calls.append("reload") }
    func close() { calls.append("close"); state = CodePreviewState() }
    var seen = CodePageProbe(opened: true, width: 390)
    @MainActor func probe(_ p: CodeProject, path: String) async -> CodePageProbe { calls.append("probe \(path)"); return seen }
}

/// omp for its servers, and git. Nothing is started: it says what they would print, and notes what changes something.
final class FakeRunner: CodeRunning {
    var folder = "", environment: [String: String] = [:]
    var isBorn = true, isNew = true                         // the repository has versions, and a file that is in none of them
    @MainActor func run(_ job: CodeJob) async -> CodeJobResult {
        func said(_ text: String, _ status: Int32 = 0) -> CodeJobResult { CodeJobResult(output: Data(text.utf8), status: status, cut: false, timedOut: false) }
        if job.program.path == "/omp" {
            environment = job.environment
            if job.arguments.contains("stop") { calls.append("omp " + job.arguments.joined(separator: " ")); return said("") }
            func unit(_ name: String, _ folder: String, _ state: String) -> String { #"{"kind":"proc","key":"\#(name)","state":"\#(state)","startedAt":1787000000000,"scope":{"kind":"project","dir":"\#(folder)"}}"# }
            return said(#"{"reports":[{"units":[\#(unit("web", folder, "ready")),\#(unit("api", "/work/other", "failed"))]}]}"#)
        }
        var words = job.arguments[...]
        while let first = words.first, first.hasPrefix("-") { words = words.dropFirst(first == "-c" ? 2 : 1) }
        switch words.first {
        case "status": return said("# branch.oid \(isBorn ? "a1b2c3d" : "(initial)")\0# branch.head main\0" + (isNew ? "? new.txt\0" : ""))
        case "log": return said("a1b2c3d\t1787000000\tFirst version\0")
        case "diff", "config": return said("", 1)               // there is something new; the owner has no name in his settings
        case "commit": calls.append("git \(words.last ?? "")"); (isBorn, isNew) = (true, false); return said("")
        default: return said("")
        }
    }
}

final class FakeSession: CodeSessioning {
    var info: CodeSessionInfo
    var asks: [CodeAsk] = []
    var live = CodeLive()
    var unsaved: [CodeItem] = []
    var busy = false
    var request: Int?
    var pid: Int32?
    var errorTail = "the last words"
    var onEvents: (([CodeEvent]) -> Void)?
    var sleepsAtOnce = true
    /// Set when `sleep` waits: omp is gone now.
    var ended: (() -> Void)?

    init(_ info: CodeSessionInfo) { self.info = info }

    func change(_ edit: (inout CodeSessionInfo) -> Void) { edit(&info); onEvents?([.session(info)]) }
    func phase(_ phase: CodePhase) { change { $0.phase = phase } }
    /// omp is there and has nothing to do.
    func awake(pid: Int32 = 900_000) { self.pid = pid; busy = false; phase(.idle) }
    func finish(_ request: Int, _ state: CodeEnd) { busy = false; change { $0.phase = .idle; $0.last = CodeSessionInfo.Last(request: request, state: state) } }
    func ask(_ ask: CodeAsk) { asks.append(ask); onEvents?([.ask(ask)]) }

    func hold(_ on: Bool) { calls.append("hold \(on)") }
    func renew() { calls.append("renew \(info.id.suffix(1))") }
    func picture(_ item: String, _ n: Int) -> CodeImage? { item == "i-8" && n == 0 ? CodeImage(mime: "image/png", base64: "iVBORw0KGgo=") : nil }
    func warm() { calls.append("warm \(info.id.suffix(1))"); phase(.starting) }
    func retry() { calls.append("retry"); phase(.starting) }
    func sleep(within: TimeInterval, done: @escaping () -> Void) {
        calls.append("sleep \(info.id.suffix(1))")
        busy = false
        phase(.asleep)
        ended = { [weak self] in self?.pid = nil; done() }
        if sleepsAtOnce { ended?() }
    }
    func cut(_ error: CodeErrorCode) { calls.append("cut \(info.id.suffix(1)) \(error.rawValue)"); busy = false; pid = nil; change { $0.phase = .broken; $0.error = error } }
    func send(_ message: CodeMessage) async throws -> String {
        calls.append("send \(message.text) \(message.when.rawValue) \(message.images.count)\(message.point == nil ? "" : " point")")
        busy = true
        phase(pid == nil ? .starting : .working)
        return "i-1"
    }
    func stop() async -> [CodeWaiting] { [CodeWaiting(text: "later", when: .after)] }
    func unqueue(_ id: String) async -> CodeWaiting? { id == "w-1" ? CodeWaiting(text: "later", when: .after) : nil }
    func answer(_ ask: String, _ reply: CodeReply) async throws {
        calls.append("answer \(ask) \(reply)")
        asks.removeAll { $0.id == ask }
        onEvents?([.askGone(session: info.id, id: ask, why: .answered)])
    }
    func set(mode: CodeMode) async throws { calls.append("mode \(mode.rawValue)"); change { $0.mode = mode } }
    func set(model: String, thinking: String?) async throws { calls.append("model \(model)"); change { $0.model = model } }
    func set(plan: Bool) async throws { calls.append("plan \(plan)") }
    func goal(_ step: CodeGoalStep) async throws { calls.append("goal \(step)") }
    func compact() async throws -> Bool { true }
    func aside(_ question: String) async throws -> String { "b-1" }
    func stopAside() async {}
    func helper(_ id: String, tell text: String?) async throws -> Bool { calls.append("helper \(id) \(text ?? "stop")"); return true }
    func commands() async throws -> [CodeCommand] { [CodeCommand(name: "compact", from: .omp)] }
    func check(_ ids: [String]?) async throws -> [CodeCheck] { calls.append("check \(ids ?? [])"); return [] }
    func wentBack(to request: Int?, entry: String?) async {
        calls.append("back \(info.id.suffix(1)) \(request.map(String.init) ?? "-") \(entry ?? "-")")
        onEvents?([.draft(session: info.id, text: "again")])
    }
}

final class FakeDesk: CodeDesk {
    var folder: URL?
    var files: [URL] = []
    var yes = true
    var questions: [CodeQuestion] = []
    /// Runs while a question is open.
    var during: (() async -> Void)?
    func chooseFolder() async -> URL? { await during?(); return folder }
    func chooseFiles(in folder: URL?) async -> [URL] { files }
    func confirm(_ question: CodeQuestion) async -> Bool { questions.append(question); await during?(); return yes }
    func confirmLeaving(_ question: CodeQuestion, _ done: @escaping (Bool) -> Void) { questions.append(question); done(yes) }
    func show(_ path: String?, in folder: URL) -> CodeError? {
        if path == "missing" { return CodeError(.not_now) }
        calls.append("show \(folder.path) \(path ?? "-")")
        return nil
    }
    func opens(_ path: String, in folder: URL) -> CodeFiles.Opens? { path.hasSuffix(".app") ? .app : path.hasSuffix(".html") ? .page : nil }
    func start(_ path: String, in folder: URL) async -> Bool { calls.append("start \(folder.path) \(path)"); return true }
    func openOmlx() async -> Bool { calls.append("open oMLX"); return true }
}

/// A center with its surroundings, a clock that only moves when told, and a page that takes batches when told.
@MainActor final class World {
    let store = FakeStore(), omp = FakeOmp(), omlx = FakeOmlx(), restore = FakeRestore(), preview = FakePreview(), desk = FakeDesk(), runner = FakeRunner()
    let center: CodeCenter, bridge: CodeBridge
    var made: [String: FakeSession] = [:]
    var time: TimeInterval = 1_000
    var timers: [(at: TimeInterval, run: () -> Void)] = []
    var batches: [[String: Any]] = []
    var answers: [(CodePush) -> Void] = []
    var takesAtOnce = true
    var notices: [CodeNotice] = []
    var cleared: [String] = []
    var clicks = 0
    var here = true
    var guarded = false
    let root: String
    private static var all: [World] = []                    // kept: a look into a folder may come back after its test

    /// `sessions` by project: 1, 2, … in this order. `real`: the folders are on the disk, below the home folder of the test. omp's folder has a skill and a
    /// server, and the first project brings along settings, a program and a server.
    init(_ sessions: [String] = ["shop-1"], real: Bool = false) {
        root = real ? NSHomeDirectory() + "/world-\(World.all.count)" : "/work"
        if real { store.folder = URL(fileURLWithPath: root + "/data", isDirectory: true) }
        for (n, project) in sessions.enumerated() {
            if !store.projects.contains(where: { $0.id == project }) { store.projects.append(CodeProject(id: project, name: project, place: "~/\(project)", path: "\(root)/\(project)")) }
            store.sessions.append(info(n + 1, project, "Session \(n + 1)"))
        }
        runner.folder = "\(root)/\(sessions[0])"
        var make: ((CodeSessionInfo) -> FakeSession)!
        center = CodeCenter(CodeCenter.Parts(store: store, omp: omp, omlx: omlx, restore: restore, preview: preview, session: { info, _ in make(info) },
                                             abilities: CodeAbilities(agent: store.folder.appendingPathComponent("omp")), services: CodeServices(runner: runner),
                                             git: CodeGit(runner: runner), environment: { ["QUIET": "1"] }))
        bridge = CodeBridge(center: center, desk: desk)
        make = { [unowned self] info in let session = FakeSession(info); self.made[info.id] = session; return session }
        center.now = { [unowned self] in self.time }
        center.after = { [unowned self] seconds, block in self.timers.append((self.time + seconds, block)) }
        center.push = { [unowned self] batch, done in
            self.batches.append(batch)
            if self.takesAtOnce { done(.taken) } else { self.answers.append(done) }
        }
        center.tell = { [unowned self] in self.notices.append($0) }
        center.untell = { [unowned self] in self.cleared += $0 }
        bridge.readOnly = { [unowned self] in self.guarded }
        bridge.takeClick = { [unowned self] in self.clicks -= 1; return self.clicks >= 0 }
        bridge.isHere = { [unowned self] in self.here }
        bridge.now = { [unowned self] in self.time }
        World.all.append(self)
        guard real else { return }
        for project in store.projects { write("\(project.id)/index.html", "<p>Hi") }
        write("data/omp/skills/greeting/SKILL.md", "---\ndescription: Writes a greeting\n---\nSay hello.")
        write("data/omp/mcp.json", #"{"mcpServers": {"calendar": {"type": "http", "url": "https://calendar.example.com/mcp"}}}"#)
        write("\(sessions[0])/.omp/config.yml", "tools: {}")
        write("\(sessions[0])/.omp/hooks/pre/check.ts", "export default 1")
        write("\(sessions[0])/.mcp.json", #"{"mcpServers": {"stock": {"command": "node", "args": ["stock.mjs"]}}}"#)
        write("\(sessions[0])/.git/HEAD", "ref: refs/heads/main")
    }

    func write(_ path: String, _ text: String) {
        let file = URL(fileURLWithPath: root + "/" + path)
        try! FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! Data(text.utf8).write(to: file)
    }

    /// Lets the clock run; timers fire in their order.
    func pass(_ seconds: TimeInterval) {
        let end = time + seconds
        while let next = timers.indices.filter({ timers[$0].at <= end }).min(by: { timers[$0].at < timers[$1].at }) {
            let timer = timers.remove(at: next)
            time = max(time, timer.at)
            timer.run()
        }
        time = end
    }

    func call(_ command: String, _ body: [String: Any] = [:]) async -> (answer: Any?, error: String?) {
        await withCheckedContinuation { done in
            bridge.handle("code." + command, body.merging(["op": "code." + command]) { $1 }) { done.resume(returning: ($0, $1)) }
        }
    }
    /// The error, or "ok".
    func says(_ command: String, _ body: [String: Any] = [:], clicks: Int = 0) async -> String {
        self.clicks = clicks
        return await call(command, body).error ?? "ok"
    }
    /// The object of a session, made as the page would: by a harmless call.
    func session(_ n: Int) async -> FakeSession {
        if made[id(n)] == nil { _ = await call("stop", ["session": id(n)]) }
        return made[id(n)]!
    }
    /// All events that arrived since the last look, as "type" or "type:id".
    func events() -> [[String: Any]] {
        pass(0.06)
        defer { batches = [] }
        return batches.flatMap { $0["events"] as? [[String: Any]] ?? [] }
    }
    func kinds() -> [String] { events().map { $0["t"] as? String ?? "?" } }
}
