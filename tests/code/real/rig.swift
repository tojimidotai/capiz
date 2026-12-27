import AppKit

// Capiz without its window, but with the real omp and the owner's real home folder. Everything between the page and omp is put together as in
// `AppDelegate.setUpCode`. Not here: the window, the panels, the clicks. The model is kit/mock_model.py, which also plays oMLX.

let work = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true), root = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let ompCopy = URL(fileURLWithPath: CommandLine.arguments[3])
let home = String(cString: getpwuid(getuid()).pointee.pw_dir)
let key = "canary-real-5f1d7c2e"

var good = 0, bad = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String, line: Int = #line) {
    if ok { good += 1 } else { bad += 1; print("✗ \(what()) (line \(line))") }
}
func same<T: Equatable>(_ a: T, _ b: T, _ what: String, line: Int = #line) { check(a == b, "\(what): \(a), expected \(b)", line: line) }
/// Something that was measured, for the reader.
func note(_ text: String) { print("  \(text)") }
func text(_ url: URL) -> String? { (try? Data(contentsOf: url)).map { String(decoding: $0, as: UTF8.self) } }
func pause(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }
func since(_ start: Date) -> Double { -start.timeIntervalSinceNow }

// MARK: - Processes

func alive(_ pid: Int32) -> Bool { pid > 0 && kill(pid, 0) == 0 }
func program(_ pid: Int32) -> String {
    var path = [CChar](repeating: 0, count: 4_096)
    return proc_pidpath(pid, &path, 4_096) > 0 ? String(cString: path) : ""
}
/// Everything below a process.
func below(_ parent: Int32) -> [Int32] {
    var pids = [Int32](repeating: 0, count: 1_000)
    let size = proc_listpids(UInt32(PROC_PPID_ONLY), UInt32(parent), &pids, 4_000)
    let found = pids.prefix(Int(max(0, size)) / 4).filter { $0 > 0 }
    return found + found.flatMap { below($0) }
}
/// Processes of this user with these words in their command line. Every test uses numbers of its own there.
func running(_ words: String) async -> [Int32] {
    let job = CodeJob(program: URL(fileURLWithPath: "/bin/ps"), arguments: ["-axww", "-o", "pid=,command="], folder: work, environment: [:], byteLimit: 8 << 20, seconds: 10)
    return String(decoding: await CodeRunner().run(job).output, as: UTF8.self).split(separator: "\n").filter { $0.contains(words) }.compactMap { Int32($0.split(separator: " ")[0]) }
}

// MARK: - The model's words

typealias Words = [String: Any]
func says(_ text: String = "", _ calls: Words..., more: Words = [:]) -> Words { ["text": text, "tool_calls": calls].merging(more) { $1 } }
func call(_ name: String, _ args: Words) -> Words { ["name": name, "args": args] }
func bash(_ command: String, _ title: String, _ more: Words = [:]) -> Words { call("bash", ["command": command, "i": title].merging(more) { $1 }) }
func write(_ path: String, _ content: String) -> Words { call("write", ["path": path, "content": content, "i": "Writing \(path)"]) }

/// One test: a project, a session in it, and what the model says there. The model finds its words by "#name" in the conversation, so the first
/// message has to hold that.
struct Story {
    var name: String
    var files: [String: String] = ["index.html": "<!doctype html>\n<title>Shop</title>\n<h1>Shop</h1>\n"]
    var model: [Words]
    var play: @MainActor (Talk) async throws -> Void
}

/// kit/mock_model.py, with the words of all stories.
struct Server {
    let process = Process(), port: Int, log = work.appendingPathComponent("model.log")
    init(_ stories: [Story]) {
        let script = work.appendingPathComponent("script.json"), pipe = Pipe()
        try! JSONSerialization.data(withJSONObject: stories.flatMap { story in story.model.map { ["if": "#" + story.name].merging($0) { $1 } } }).write(to: script)
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        process.arguments = ["-IB", root.appendingPathComponent("tests/code/kit/mock_model.py").path, "--omlx", "--script", script.path, "--log", log.path]
        process.standardOutput = pipe
        try! process.run()
        port = ((try? JSONSerialization.jsonObject(with: pipe.fileHandleForReading.availableData)) as? [String: Any])?["port"] as! Int
    }
    /// What the model was asked, newest last: the texts of each request that hold these words.
    func asked(_ words: String) -> [String] {
        (text(log) ?? "").split(separator: "\n").map(String.init).filter { $0.contains("\"body\"") && $0.contains(words) }
    }
}
var server: Server!

// MARK: - omp

/// The real link, with everything that goes through it kept for the test and written to a file.
final class Tap: OmpLink {
    var onFrames: (([[String: Any]]) -> Void)?
    var onReady: ((OmpReady) -> Void)?
    var onExit: ((OmpExit) -> Void)?
    var pid: Int32? { link.pid }
    var errorTail: String { link.errorTail }
    private let link: OmpProcess, file: FileHandle?, began = Date()
    private(set) var frames: [[String: Any]] = [], exits: [OmpExit] = [], models: [[String: Any]] = [], state: [String: Any] = [:]
    private(set) var readyAfter = 0.0
    private(set) var plan: OmpStartPlan?
    private var started = Date()

    init(shell: OmpShell, log: URL) {
        link = OmpProcess(shell: shell)
        FileManager.default.createFile(atPath: log.path, contents: nil)
        file = try? FileHandle(forWritingTo: log)
        link.onFrames = { [weak self] in guard let self else { return }; frames += $0; $0.forEach { self.put("out", $0) }; onFrames?($0) }
        link.onReady = { [weak self] in guard let self else { return }; readyAfter = since(started); models = $0.models; state = $0.state; onReady?($0) }
        link.onExit = { [weak self] in guard let self else { return }; exits.append($0); put("exit", ["asked": $0.asked, "status": Int($0.status ?? -1), "signal": Int($0.signal ?? -1)]); onExit?($0) }
    }
    private func put(_ way: String, _ frame: [String: Any]) {
        guard var line = try? JSONSerialization.data(withJSONObject: ["at": Int(since(began) * 1_000), way: frame], options: .withoutEscapingSlashes) else { return }
        line.append(0x0A)
        file?.write(line)
    }
    func start(_ plan: OmpStartPlan) { self.plan = plan; started = Date(); link.start(plan) }
    func rewrite(_ plan: OmpStartPlan) { put("in", ["type": "(new settings file)", "mode": plan.mode.rawValue]); link.rewrite(plan) }
    func send(_ command: [String: Any], reply: ((Result<[String: Any], CodeError>) -> Void)?) {
        put("in", command)
        link.send(command) { [weak self] answer in
            if case .success(let data) = answer { self?.put("answer", data) } else if case .failure(let error) = answer { self?.put("answer", ["refused": error.detail ?? error.code.rawValue]) }
            reply?(answer)
        }
    }
    func stop(within seconds: TimeInterval, done: @escaping () -> Void) { link.stop(within: seconds, done: done) }
    func ask(_ command: [String: Any]) async -> [String: Any] {
        await withCheckedContinuation { done in send(command) { done.resume(returning: (try? $0.get()) ?? [:]) } }
    }
}

// MARK: - Capiz

@MainActor final class Capiz {
    let data: URL, store: CodeStore, omp: OmpInstall, center: CodeCenter
    private(set) var taps: [String: Tap] = [:]
    private(set) var drafts: [String] = []
    private var ahead = 0.0, naps: [() -> Void] = []

    /// The same `data` again is Capiz after a new start.
    init(data: URL) {
        self.data = data
        // As in the app, but without the owner's own start files of the shell: they can hold real keys, and a test needs none.
        var base = GatewayService.baseEnvironment(from: ProcessInfo.processInfo.environment)
        base["HOME"] = home
        base["ZDOTDIR"] = folder("shell").path
        base["TMPDIR"] = folder("t").path + "/"
        let runner = CodeRunner(), store = CodeStore(data: data), restore = CodeRestore(data: data, runner: runner), preview = CodePreview(never: [data])
        let shell = OmpShell(base: base, runner: runner)
        let checks = CodeChecks(runner: runner, never: [data], cache: folder("swift-cache"), environment: { await shell.environment() }, visit: { _, _ in CodePageProbe(opened: true) })
        omp = OmpInstall(code: store.folder, runner: runner)
        let omlx = OmlxClient(store: store, places: .init(app: { server.process.processIdentifier }, installed: { true }, standardPort: server.port))
        weak var me: Capiz?
        center = CodeCenter(.init(store: store, omp: omp, omlx: omlx, restore: restore, preview: preview) { info, host in
            let tap = Tap(shell: shell, log: work.appendingPathComponent("frames-\(info.name)-\(info.id.prefix(8)).jsonl"))
            me?.taps[info.id] = tap
            return CodeSession(info, host: host, parts: .init(link: tap, store: store, restore: restore, checks: checks))
        })
        self.store = store
        me = self
        center.push = { [unowned self] batch, done in
            for event in batch["events"] as? [[String: Any]] ?? [] where event["t"] as? String == "draft" { drafts.append(event["text"] as? String ?? "") }
            done(.taken)
        }
        // The ten minutes after which an omp that rests is ended do not have to pass here, see `nap`.
        center.now = { [unowned self] in ProcessInfo.processInfo.systemUptime + ahead }
        center.after = { [unowned self] seconds, block in if seconds > 60 { naps.append(block) } else { CodeCenter.later(seconds, block) } }
        center.start()
        _ = center.hello()
    }

    /// The copy of the trial goes through the whole installation as if it had just been loaded: size, SHA-256, signature, first start.
    /// `spoiled`: one byte in the middle is another one.
    func install(spoiled: Bool = false) async {
        let bin = store.folder.appendingPathComponent("bin.noindex"), part = bin.appendingPathComponent("download.part"), release = OmpInstall.Source.gitHub.tested
        guard clonefile(ompCopy.path, part.path, 0) == 0, CodeDisk.write(release, to: bin.appendingPathComponent("download.json"))
        else { return check(false, "no copy of omp: \(String(cString: strerror(errno)))") }
        if spoiled, let file = try? FileHandle(forUpdating: part) {
            let middle = UInt64(release.size / 2)
            try! file.seek(toOffset: middle)
            let byte = try! file.read(upToCount: 1)![0]
            try! file.seek(toOffset: middle)
            try! file.write(contentsOf: Data([byte ^ 1]))
            try! file.close()
        }
        omp.download(latest: false)
        await until("the end of the installation", limit: 60) { [.ready, .failed].contains(omp.state.state) }
        if spoiled { check(omp.state.state == .failed && omp.state.error == .bad_file, "a changed file is refused: \(omp.state)") } else { same(omp.state.state, .ready, "the installation (\(String(describing: omp.state.error)))") }
    }

    func until(_ what: String, limit: Double = 20, line: Int = #line, _ test: () -> Bool) async {
        let end = Date(timeIntervalSinceNow: limit)
        while !test() {
            if Date() > end { return check(false, "waited in vain: \(what)", line: line) }
            await pause(0.01)
        }
    }

    /// As if nothing had happened for ten minutes.
    func nap() {
        ahead += CodeLimit.idleSeconds + 1
        let all = naps
        naps = []
        all.forEach { $0() }
    }

    /// With a data folder of its own, so that a test can also quit it.
    static func fresh(_ name: String) async -> Capiz {
        let one = Capiz(data: folder(name))
        _ = try! one.center.setKey(key)
        one.store.prefs.checksAuto = false
        await one.install()
        return one
    }
    /// Quit and open again.
    func again() -> Capiz { center.endAll(within: 3); return Capiz(data: data) }

    func talk(_ story: String, _ files: [String: String], mode: CodeMode = .askCommands) throws -> Talk {
        let place = folder("projects/\(story)", files)
        return try talk(center.addProject(place).id, place, story, mode: mode)
    }
    func talk(_ project: String, _ place: URL, _ story: String, mode: CodeMode = .askCommands) throws -> Talk {
        var info = try center.newSession(project: project, name: story)
        info.mode = mode; info.model = "mock-coder"; info.thinking = "low"
        store.save(info)
        return Talk(self, info.id, project, place, "#" + story)
    }
}

func folder(_ name: String, _ files: [String: String] = [:]) -> URL {
    let url = work.appendingPathComponent(name, isDirectory: true)
    for path in [""] + files.keys { try! FileManager.default.createDirectory(at: path.isEmpty ? url : url.appendingPathComponent(path).deletingLastPathComponent(), withIntermediateDirectories: true) }
    for (name, text) in files { try! text.write(to: url.appendingPathComponent(name), atomically: true, encoding: .utf8) }
    return url
}

/// One session and its project, as the page sees them.
@MainActor final class Talk {
    let capiz: Capiz, id: String, project: String, place: URL, tag: String
    init(_ capiz: Capiz, _ id: String, _ project: String, _ place: URL, _ tag: String) { self.capiz = capiz; self.id = id; self.project = project; self.place = place; self.tag = tag }

    var center: CodeCenter { capiz.center }
    var tap: Tap { capiz.taps[id]! }
    var pid: Int32 { capiz.taps[id]?.pid ?? 0 }
    var now: CodeSnapshot { try! center.watch(id)! }
    var phase: CodePhase { center.info(id)!.phase }
    var ask: CodeAsk? { now.asks.first }
    var steps: [CodeItem.Step] { now.items.compactMap { if case .step(let step) = $0.body { return step } else { return nil } } }
    var results: [CodeItem.Result] { now.items.compactMap { if case .result(let result) = $0.body { return result } else { return nil } } }
    var answers: [String] { now.items.compactMap { if case .answer(let answer) = $0.body { return answer.text } else { return nil } } }
    var notices: [CodeItem.Notice] { now.items.compactMap { if case .notice(let notice) = $0.body { return notice } else { return nil } } }

    func send(_ text: String, when: CodeWhen = .now) async throws { _ = try await center.send(id, CodeMessage(text: text, when: when)) }
    func until(_ what: String, limit: Double = 20, line: Int = #line, _ test: () -> Bool) async {
        await capiz.until("\(tag): \(what)", limit: limit, line: line, test)
        if !test() { note("phase \(now.live.phase), error \(String(describing: now.session.error)), asks \(now.asks.map(\.title)), last frames \(tap.frames.suffix(6).map { $0["type"] as? String ?? "?" }), notices \(notices.suffix(3))") }
    }
    /// The request is over and its result is there.
    func ends(_ count: Int, limit: Double = 30, line: Int = #line) async { await until("the end of request \(count)", limit: limit, line: line) { phase == .idle && results.count == count } }
    func asked(_ kind: CodeAsk.Kind, limit: Double = 20, line: Int = #line) async { await until("a question (\(kind))", limit: limit, line: line) { ask?.kind == kind } }
    func choose(_ label: String) async throws { try await center.answer(id, ask!.id, .value(ask!.options!.first { $0.label.contains(label) }!.value)) }
    func has(_ file: String) -> Bool { FileManager.default.fileExists(atPath: place.appendingPathComponent(file).path) }
    func file(_ name: String) -> String? { text(place.appendingPathComponent(name)) }
}

extension Talk {
    /// Ends the named services of this project with omp's own command.
    func endServices() {
        guard let plan = tap.plan else { return }
        let omp = Process()
        omp.executableURL = plan.program
        omp.arguments = ["ps", "stop", "web", "--dir=" + place.path]
        omp.currentDirectoryURL = OmpSettings.neutral(plan)
        omp.environment = OmpSettings.environment(plan, shell: ["HOME": home, "PATH": "/usr/bin:/bin", "TMPDIR": folder("t").path + "/"])
        omp.standardOutput = FileHandle.nullDevice; omp.standardError = FileHandle.nullDevice
        try? omp.run()
        omp.waitUntilExit()
    }
}
