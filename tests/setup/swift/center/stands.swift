import Foundation

// Stand-ins for everything around the center. They write into `calls` what was asked of them.

enum Log { static func info(_ m: @autoclosure () -> String) { logged.append(m()) }; static func error(_ m: @autoclosure () -> String) { logged.append(m()) } }
enum SecurityLog { static func note(_ kind: String, _ text: String) { logged.append("\(kind) \(text)") } }
enum ReadOnlyGuard { static let isEnabled = false }
enum UserIntent { static func takeActivation(_ seconds: Double) -> Bool { false } }

var logged: [String] = []
var calls: [String] = []
func took() -> [String] { defer { calls = [] }; return calls }

let small = "gemma-4-E2B-it-oQ4e-mtp", first = "gemma-4-E4B-it-oQ4e-mtp", third = "gemma-4-12B-it-oQ4e-mtp"
let engineBytes = 405_651_272, ompBytes = 362_722_368
func bytes(_ id: String) -> Int { SetupCatalog.models.first { $0.id == id }!.bytes }

/// What a part does when it is asked: halts at a gate, fails, or is there at once.
final class Gate {
    var errors: [SetupErrorCode] = []           // the next tries end with these
    var isOpen = true
    var tell: ((SetupProgress) -> Void)?
    @MainActor func pass() async throws {
        if !errors.isEmpty { throw SetupError(errors.removeFirst()) }
        while !isOpen { try await Task.sleep(nanoseconds: 2_000_000) }
        try Task.checkCancellation()
    }
}

final class FakeEngine: EngineInstalling {
    var offered: SetupRelease? = SetupRelease(version: "0.8.9", name: "oMLX.dmg", size: engineBytes, sha256: "00")
    var installed: String?, isOlder = false
    var partBytes = 0
    let gate = Gate()
    @MainActor func install(_ tell: @escaping (SetupProgress) -> Void) async throws {
        calls.append("engine.install")
        gate.tell = { tell($0); self.partBytes = $0.got }
        gate.tell?(SetupProgress(got: 1_000, size: engineBytes))
        try await gate.pass()
        tell(SetupProgress(got: engineBytes, size: engineBytes, checking: true))
        (installed, partBytes, isOlder) = (offered?.version, 0, false)
    }
    func program() async -> Result<URL, SetupError> { .failure(SetupError(.start_failed)) }
    func dropPart() { calls.append("engine.dropPart"); partBytes = 0 }
    @MainActor func dropOlder() async { calls.append("engine.dropOlder") }
    @MainActor func remove() async -> Bool { calls.append("engine.remove"); (installed, partBytes) = (nil, 0); return true }
}

final class FakeModels: ModelStoring {
    let catalog = SetupCatalog.models
    let folder = URL(fileURLWithPath: "/nowhere")
    var here = Set<String>(), parts: [String: Int] = [:], spoiled = Set<String>()
    let gate = Gate()
    func isHere(_ id: String) -> Bool { here.contains(id) }
    func got(_ id: String) -> Int { parts[id] ?? 0 }
    @MainActor func get(_ id: String, _ tell: @escaping (SetupProgress) -> Void) async throws {
        calls.append("model.get \(id)")
        gate.tell = { tell($0); self.parts[id] = $0.got }
        gate.tell?(SetupProgress(got: max(5_000, got(id)), size: bytes(id)))
        try await gate.pass()
        here.insert(id)
        parts[id] = nil
    }
    func dropPart(_ id: String) { calls.append("model.dropPart \(id)"); parts[id] = nil }
    func remove(_ id: String) -> Bool { calls.append("model.remove \(id)"); here.remove(id); parts[id] = nil; return true }
    /// A changed one is unfinished afterwards, only its small files are gone.
    @MainActor func check() async -> [String] {
        calls.append("models.check")
        try? await Task.sleep(nanoseconds: 2_000_000)
        let bad = here.intersection(spoiled).sorted()
        for id in bad { here.remove(id); parts[id] = bytes(id) - 30_000 }
        spoiled = []
        return bad
    }
}

final class FakeProcess: EngineRunning {
    var seat: OmlxSeat?
    var isBroken = false, turn = 0, hangs = false
    var onChange: (() -> Void)?
    var errors: [SetupErrorCode] = []
    var knows = Set<String>(), models: FakeModels
    init(_ models: FakeModels) { self.models = models }
    @MainActor func start(fresh: Bool) async -> Result<OmlxSeat, SetupError> {
        if fresh { if hangs { hangs = false; await stop() }; isBroken = false }
        if let seat { return .success(seat) }
        if isBroken { return .failure(SetupError(.start_failed)) }                  // who only looks does not start it
        calls.append("process.start")
        try? await Task.sleep(nanoseconds: 5_000_000)
        if !errors.isEmpty {
            let error = errors.removeFirst()
            if error == .bad_file { breakDown() }
            return .failure(SetupError(error))
        }
        (seat, isBroken, knows) = (OmlxSeat(pid: 42, started: 7, port: 51_000, key: "seat-key-of-the-test"), false, models.here)
        onChange?()
        return .success(seat!)
    }
    /// It ended by itself too often.
    func breakDown() { (seat, isBroken) = (nil, true); onChange?() }
    /// Somebody else took its port while it was away.
    func move() { turn += 1; onChange?() }
    @MainActor func reload() async -> Bool { calls.append("process.reload"); knows = models.here; return true }
    /// While this gate is closed it is still ending.
    var ends: Gate?, isEnding = false
    @MainActor func stop() async {
        guard seat != nil else { return }
        calls.append("process.stop")
        isEnding = true
        try? await ends?.pass()
        (seat, isEnding) = (nil, false)
        onChange?()
    }
    func endNow(within seconds: TimeInterval) { calls.append("process.endNow \(Int(seconds))"); seat = nil }
}

final class FakeOmp: OmpInstalling {
    var state = CodeOmp(state: .none, tested: "19.8.14")
    var onChange: ((CodeOmp) -> Void)?
    var errors: [CodeErrorCode] = []
    func download(latest: Bool) {
        calls.append("omp.download\(latest ? " latest" : "")")
        show(CodeOmp(state: .downloading, tested: "19.8.14", size: ompBytes, got: 10))
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { [self] in
            guard state.state == .downloading else { return }
            if errors.isEmpty { show(CodeOmp(state: .ready, version: "19.8.14", tested: "19.8.14")) }
            else { show(CodeOmp(state: .failed, tested: "19.8.14", error: errors.removeFirst())) }
        }
    }
    private func show(_ next: CodeOmp) { state = next; onChange?(next) }
    func look() { calls.append("omp.look") }
    func cancel() { calls.append("omp.cancel"); show(CodeOmp(state: .none, tested: "19.8.14")) }
    func verified() async -> Result<URL, CodeError> { .failure(CodeError(.no_omp)) }
}

/// Behaves like `OmlxClient` towards Capiz's own oMLX and towards another engine: asks whether it is chosen and coming, lets it start, and knows only the models that the engine has seen.
final class FakeOmlx: OmlxFinding {
    weak var own: OmlxOwn?
    var process: FakeProcess
    var state = CodeOmlx(state: .unknown)
    var mayHaveKey = false
    var onChange: ((CodeOmlx) -> Void)?
    /// What the oMLX app says; nil: it does not run.
    var app: CodeOmlx?
    var loadError: CodeErrorCode?
    /// The next loads are not even begun, because of what Chat asks for at the same moment: `busy`, `no_model`, or nil when its model is there.
    var misses: [CodeErrorCode?] = []
    private var loads = false
    init(_ process: FakeProcess) { self.process = process }
    @MainActor func find(port: Int?) async -> CodeOmlx {
        if let other = own?.other { state = await other.look(); return state }
        guard let own, own.isChosen else { state = app ?? CodeOmlx(state: .off); return state }
        if own.isComing { state = CodeOmlx(state: .missing, own: true); return state }
        guard let seat = await own.ready() else { state = CodeOmlx(state: .off, error: .omlx_off, own: true); return state }
        if loads { return state }                       // a look that ends while a model is loaded changes nothing, as in `OmlxClient`
        let known = process.knows.sorted().map { CodeModel(id: $0, name: $0, loaded: false, loading: false, sees: true, context: 1, thinking: []) }
        state = CodeOmlx(state: .ready, port: seat.port, models: known, own: true)
        return state
    }
    @MainActor func load(_ model: String) async -> CodeOmlx {
        calls.append("omlx.load \(model)")
        if !misses.isEmpty { state.error = misses.removeFirst(); return state }
        guard state.models.contains(where: { $0.id == model }) else { state.error = .no_model; return state }
        (state.state, loads) = (.loading, true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.02) { [self] in
            loads = false
            // Another engine was chosen meanwhile: then how this ends changes nothing, as in `OmlxClient`.
            guard own?.other == nil, let at = state.models.firstIndex(where: { $0.id == model }) else { return }
            (state.state, state.error, state.models[at].loaded) = (.ready, loadError, loadError == nil)
        }
        return state
    }
}

/// One Capiz with its data folder. `restart` ends it and starts the next one on the same folder.
final class Rig {
    let data: URL
    let engine = FakeEngine(), models = FakeModels(), omp = FakeOmp()
    let process: FakeProcess, omlx: FakeOmlx
    private(set) var center: SetupCenter!
    var app = false, memory = 16, free = 200_000_000_000, busy = false, tied = false, yes = true
    var chat = "", code = "", keptWhenSet = ""
    /// Where another engine may be, and what the search is told about others on this Mac. Empty: nobody is ever asked, as in all tests of `center.sh`.
    var otherPorts: [Int] = [], never = SetupOther.Never(hermes: { nil }, app: { nil }, ofProject: { _ in false })
    private(set) var other: SetupOther!
    var asked: [CodeQuestion] = [], pushed: [SetupState] = [], whileAsked: () -> Void = {}

    private static var all: [Rig] = []                  // a timer may still ask an old one

    init(_ name: String) {
        defer { Rig.all.append(self) }
        data = work.appendingPathComponent(name, isDirectory: true)
        try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        process = FakeProcess(models)
        omlx = FakeOmlx(process)
        restart()
    }

    func restart() {
        process.seat = nil
        process.onChange = nil
        other = SetupOther(data: data, places: SetupOther.Places(ports: otherPorts, allowed: { [unowned self] in otherPorts.contains($0) }), never: never)
        other.beat = 0.2
        center = SetupCenter(SetupCenter.Parts(
            data: data, engine: engine, process: process, models: models, omp: omp, ompSize: ompBytes, omlx: omlx, other: other, appThere: { [unowned self] in app }, memory: memory,
            system: "27.2", space: { [unowned self] in free }, busy: { [unowned self] in busy }, tied: { [unowned self] in tied },
            chat: SetupCenter.Pref(get: { [unowned self] in chat }, set: { [unowned self] in calls.append("chat = \($0)"); chat = $0; keptWhenSet = kept }),
            code: SetupCenter.Pref(get: { [unowned self] in code }, set: { [unowned self] in calls.append("code = \($0)"); code = $0 }),
            ask: { [unowned self] in asked.append($0); whileAsked(); return yes },
            switched: { calls.append("switched") },
            chatWaits: { [unowned self] in calls.append("chatWaits\(center.isComing ? " (coming)" : "")") },
            push: { [unowned self] in pushed.append(try! JSONDecoder().decode(SetupState.self, from: JSONSerialization.data(withJSONObject: $0["state"]!))) }))
        center.beat = 0.005
        center.road = FetchRoad()
        omlx.own = center
        omp.onChange = { [unowned self] _ in center.changed() }
    }

    var state: SetupState { center.state() }
    var job: SetupJob? { state.job }
    func shown(_ id: String) -> SetupState.Model { state.models.first { $0.id == id }! }
    var kept: String { (try? String(contentsOf: data.appendingPathComponent("setup.json"), encoding: .utf8)) ?? "" }
    var keptOther: String { (try? String(contentsOf: data.appendingPathComponent("engines.json"), encoding: .utf8)) ?? "" }

    /// The engine and a model are here and chosen, as after a set-up.
    @MainActor func ready(_ here: String...) async {
        engine.installed = "0.8.9"
        models.here = Set(here)
        (chat, code) = (here[0], here[0])
        try? await center.use(.own)
        await until("the engine runs") { self.process.seat != nil && self.omlx.state.state == .ready }
        calls = []
    }
    @MainActor func over(line: Int = #line) async { await until("the job is over", line: line) { self.job == nil } }
    /// The oMLX app answers with a model that Capiz does not have.
    @MainActor func withApp() async {
        (app, chat, code) = (true, "app-chat", "app-code")
        omlx.app = CodeOmlx(state: .ready, port: 8000, models: [CodeModel(id: "app-chat", name: "App", loaded: true, loading: false, sees: true, context: 1, thinking: [])])
        _ = await omlx.find(port: nil)
        calls = []
    }
    var uses: [String] { [chat, code] }
}
