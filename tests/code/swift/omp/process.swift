import Darwin
import Foundation

let ownShell = OmpShell(base: ["HOME": work.appendingPathComponent("home").path, "LANG": "en_US.UTF-8"])

/// A shell that takes as long as the test wants, as one with a slow start file.
final class SlowShell: CodeRunning {
    private let lock = NSLock()
    private var isOpen = false
    func open() { lock.withLock { isOpen = true } }
    func run(_ job: CodeJob) async -> CodeJobResult {
        while !lock.withLock({ isOpen }) { await seconds(0.01) }
        return await CodeRunner().run(job)
    }
}

/// One `OmpProcess` with everything that it tells.
@MainActor final class Watched {
    var omp: OmpProcess?
    var plan: OmpStartPlan
    let log: URL
    var frames: [[String: Any]] = [], ready: [OmpReady] = [], exits: [OmpExit] = [], order: [String] = []

    /// `program`: a small Python program instead of the stand-in for omp.
    init(_ name: String, scene: String = "answer", _ options: String..., program: String? = nil, readySeconds: Double = 20, shell: OmpShell = ownShell) async {
        let folder = place("omp-\(name)"), bin = folder.appendingPathComponent("bin")
        log = folder.appendingPathComponent("log")
        plan = makePlan("omp-\(name)", program: bin.appendingPathComponent("omp"))
        if let program {
            try! FileManager.default.createDirectory(at: bin, withIntermediateDirectories: true)
            put("#!/usr/bin/python3 -IB\nimport json, sys, time, os\ndef say(**f): print(json.dumps(f), flush=True)\n" + program, plan.program)
            chmod(plan.program.path, 0o755)
        } else {
            let make = [mock.path, "--make", bin.path, "--scene", scene, "--log", log.path, "--speed", "0"] + options.flatMap { ["--do", $0] }
            _ = await CodeRunner().run(CodeJob(program: URL(fileURLWithPath: "/usr/bin/python3"), arguments: ["-I", "-B"] + make, folder: folder,
                                               environment: ["PATH": "/usr/bin:/bin"], byteLimit: 1_000, seconds: 20))
        }
        let omp = OmpProcess(shell: shell, readySeconds: readySeconds)
        self.omp = omp
        omp.onFrames = { [unowned self] in frames += $0; order += $0.map { $0["type"] as? String ?? "?" } }
        omp.onReady = { [unowned self] in ready.append($0); order.append("READY") }
        omp.onExit = { [unowned self] in exits.append($0); order.append("EXIT") }
    }

    func start() async -> Bool {
        omp?.start(plan)
        return await wait { !self.ready.isEmpty || !self.exits.isEmpty } && exits.isEmpty
    }

    func wait(_ limit: Double = 15, _ done: () -> Bool) async -> Bool {
        let end = Date(timeIntervalSinceNow: limit)
        while !done() {
            if Date() > end { return false }
            await seconds(0.01)
        }
        return true
    }

    func frame(_ type: String) -> [String: Any]? { frames.first { $0["type"] as? String == type } }
    func has(_ type: String) async -> Bool { await wait { self.frame(type) != nil } }

    func ask(_ command: [String: Any]) async -> Result<[String: Any], CodeError> {
        await withCheckedContinuation { done in
            omp!.send(command) { result in
                self.order.append("ANSWER")
                done.resume(returning: result)
            }
        }
    }

    /// Seconds until omp had ended.
    @discardableResult func stop(within: Double = 5) async -> Double {
        let clock = Date()
        await withCheckedContinuation { done in omp!.stop(within: within) { done.resume() } }
        return -clock.timeIntervalSinceNow
    }

    /// What the stand-in noted: its start, the commands that it got, a child.
    var notes: [[String: Any]] {
        text(log).split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }
    }
    var commands: [[String: Any]] { notes.compactMap { $0["command"] as? [String: Any] } }
    var child: Int32 { (notes.compactMap { $0["child"] as? NSNumber }.first)?.int32Value ?? 0 }
    /// The notes of what runs below omp, for the case that it crashes: the name of the file and the processes in it.
    var running: [String: [Int32]] {
        let folder = plan.data.appendingPathComponent("running")
        let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
        return Dictionary(uniqueKeysWithValues: files.map { ($0.lastPathComponent, (object(text($0))["below"] as? [[String: NSNumber]] ?? []).compactMap { $0["pid"]?.int32Value }) })
    }
    /// Never set back, so that it still can be asked for after the end.
    var number: Int32 { (notes.compactMap { $0["start"] as? NSNumber }.last)?.int32Value ?? 0 }
}

func detail(_ result: Result<[String: Any], CodeError>) -> CodeError? {
    if case .failure(let error) = result { return error }
    return nil
}

func processTests() async {
    await withTaskGroup(of: Void.self) { group in
        for test in [story, order, twoAnswers, oddFrames, crashes, hangs, starts, refusals, stops, several, large, rewriting, questionAtStart, leftBehind, helper] {
            group.addTask { await test() }
        }
    }
    let lines = await MainActor.run { Log.lines.joined(separator: "\n") }
    check(!lines.isEmpty && !lines.contains(canary) && !lines.contains("/") && !lines.contains("made to crash"), "log: no key, no path, no output of omp\n\(lines)")
    check(!FileManager.default.fileExists(atPath: work.path + "/home/.omp"), "nothing in ~/.omp")
}

/// Hello, one request, the end, and the same object again.
@MainActor func story() async {
    let w = await Watched("story")
    let clock = Date()
    check(await w.start(), "hello: ready \(w.exits)")
    print(String(format: "  hello with the stand-in, own shell included: %.2f s", -clock.timeIntervalSinceNow))
    let start = w.notes.first ?? [:], names = start["names"] as? [String] ?? []
    check(start["args"] as? [String] == OmpSettings.arguments(w.plan), "hello: arguments \(start)")
    check((start["folder"] as? String)?.hasSuffix("/code/neutral") == true && start["umask"] as? String == "022" && start["has_key"] as? Bool == true, "hello: folder, umask, key")
    check((start["env"] as? [String: String])?["PI_CONFIG_DIR"] == "omp-story x/code/omp-root", "hello: environment \(start["env"] ?? "-")")
    check(names.contains("LANG") && !names.contains("TMPDIR"), "hello: the environment of the shell, not that of Capiz \(names)")
    check(w.commands.map { $0["type"] as? String } == ["negotiate_protocol", "set_event_filter", "set_subagent_subscription", "get_state", "get_available_models"]
            && w.commands[1]["events"] is NSNull && w.commands[1]["messageUpdates"] as? String == "delta", "hello: commands \(w.commands)")
    check(w.ready.first?.state["sessionId"] as? String == w.plan.ompSession, "hello: state")
    check(w.ready.first?.models.map { $0["id"] as? String } == ["mock-coder", "mock-eyes"], "hello: models \(w.ready.first?.models.count ?? -1)")
    check(w.omp?.pid == w.number && w.number > 0, "hello: process number")
    check(await w.has("available_commands_update") && w.frame("ready") == nil && w.frame("response") == nil, "hello: its own frames are not passed on")

    let answer = await w.ask(["type": "prompt", "id": "mine-1", "message": "Grüße\n\u{2028}\"x\""])
    check(detail(answer) == nil, "prompt: \(answer)")
    check(w.commands.last?["message"] as? String == "Grüße\n\u{2028}\"x\"", "prompt: the text as it was")
    check(await w.has("session_settled") && w.frame("prompt_result")?["id"] as? String == "mine-1", "prompt: an id that is given stays")
    let other = await w.ask(["type": "get_state"])
    check((try? other.get())?["sessionId"] != nil && (w.commands.last?["id"] as? String)?.hasPrefix("capiz-") == true, "send: data, and an id of its own")
    check(detail(await w.ask(["type": "x", "bad": Date()]))?.code == .bad_request, "send: something that is not JSON")

    let took = await w.stop()
    check(took < 2 && !alive(w.number), "stop: ended by itself, \(took) s")
    check(w.exits.count == 1 && w.exits[0].asked && w.exits[0].ready && w.exits[0].status == 0 && w.exits[0].signal == nil && w.exits[0].error == nil, "stop: \(w.exits)")
    let afterwards = await w.ask(["type": "get_state"])
    check(w.omp?.pid == nil && detail(afterwards)?.code == .not_now, "stop: nothing can be sent any more")
    check(w.order.last == "ANSWER" && w.order.filter { $0 == "EXIT" }.count == 1, "stop: exit comes once")

    let first = w.number
    w.ready = []; w.exits = []; w.frames = []
    check(await w.start() && w.number != first, "again: ready")
    _ = await w.ask(["type": "prompt", "message": "x"])
    check(await w.has("session_settled"), "again: a request")
    await w.stop()
    check(w.exits.count == 1, "again: exit")
    let files = (FileManager.default.enumerator(atPath: w.plan.data.path)?.allObjects as? [String] ?? []).map { w.plan.data.appendingPathComponent($0) }
    check(files.count > 5 && !files.contains { text($0).contains(canary) } && !text(w.log).contains(canary), "the key is in no file, argument or command")
}

/// Frames and answers in the order in which omp wrote them.
@MainActor func order() async {
    for scene in ["compact", "edit"] {
        let recorded = text(mock.deletingLastPathComponent().appendingPathComponent("../fixtures/frames/\(scene).jsonl")).split(separator: "\n")
            .compactMap { ((try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any]) }
        guard let first = recorded.firstIndex(where: { ($0["in"] as? [String: Any])?["type"] as? String == "prompt" }) else { check(false, "order: \(scene)"); return }
        let w = await Watched("order-\(scene)", scene: scene)
        check(await w.start(), "order: ready")
        _ = await w.has("available_commands_update")
        await seconds(0.3)
        w.order = []
        // Plays the window's side of the recording.
        var expected: [String] = [], asked: [String: Any]?
        for line in recorded[first...] {
            // The stand-in answers these at any time, not at their place in the story.
            if (line["in"] as? [String: Any])?["type"] as? String == "get_state" || (line["out"] as? [String: Any])?["command"] as? String == "get_state" { continue }
            if let out = line["out"] as? [String: Any] {
                expected.append(out["type"] as? String == "response" ? "ANSWER" : out["type"] as? String ?? "?")
                if out["type"] as? String == "extension_ui_request" && out["options"] != nil { asked = out }
            }
            guard let command = line["in"] as? [String: Any] else { continue }
            check(await w.wait { w.order.count >= expected.count }, "order: \(scene) stands still at \(w.order.suffix(3)), \(w.order.count) of \(expected.count)")
            var mine = command
            if command["type"] as? String == "extension_ui_response" { mine["id"] = asked?["id"]; w.omp?.send(mine, reply: nil); continue }
            mine["id"] = nil
            w.omp?.send(mine) { _ in w.order.append("ANSWER") }
        }
        check(await w.wait { w.order.count >= expected.count } && w.order == expected, "order: \(scene), different from \(w.order.difference(from: expected))")
        await w.stop()
    }
}

/// A prompt without `streamingBehavior` while omp works is refused, and then answered once more.
@MainActor func twoAnswers() async {
    let w = await Watched("two", scene: "ask-first")
    check(await w.start(), "two answers: ready")
    _ = await w.ask(["type": "prompt", "message": "x"])
    check(await w.has("extension_ui_request"), "two answers: at work")
    var answers: [CodeError?] = []
    w.omp?.send(["type": "prompt", "id": "second", "message": "y"]) { answers.append(detail($0)) }
    check(await w.wait { w.frames.contains { $0["type"] as? String == "prompt_result" && $0["id"] as? String == "second" } }, "two answers: result")
    check(answers.count == 1 && answers[0]?.code == .not_now && answers[0]?.detail?.contains("already processing") == true, "two answers: the first one counts \(answers)")
    await w.stop()
}

@MainActor func oddFrames() async {
    let w = await Watched("odd", "chunks@hello", "garbage@prompt", "too-long@prompt", "broken@prompt", "unknown@prompt", "noise@prompt", "huge@prompt")
    check(await w.start(), "odd: ready")
    let clock = Date()
    _ = await w.ask(["type": "prompt", "message": "x"])
    check(await w.has("session_settled"), "odd: the request comes to its end")
    check(-clock.timeIntervalSinceNow < 8, "odd: \(-clock.timeIntervalSinceNow) s")
    let huge = w.frames.first { $0["toolCallId"] as? String == "call_huge" }
    let content = (huge?["partialResult"] as? [String: Any])?["content"] as? [[String: Any]]
    check((content?.first?["text"] as? String)?.utf8.count == 60 << 20, "odd: a frame of 60 MiB is whole")
    check(w.frame("weather_changed") != nil && w.frames.contains { $0["mood"] != nil }, "odd: unknown frames are passed on")
    check(w.frame("rpc_chunk") == nil && !w.frames.contains { ($0["message"] as? String)?.hasPrefix("yyy") == true || ($0["message"] as? String)?.hasPrefix("xxx") == true },
          "odd: broken frames are not")
    let tail = w.omp?.errorTail ?? ""
    check(tail.utf8.count <= 64 << 10 && tail.utf8.count > 60 << 10 && tail.hasSuffix("noise \n"), "odd: the last 64 KB of the error output, \(tail.utf8.count)")
    await w.stop()
    check(w.exits.first?.status == 0, "odd: ends normally")
}

@MainActor func crashes() async {
    let w = await Watched("crash", "crash@prompt")
    check(await w.start(), "crash: ready")
    let answer = await w.ask(["type": "prompt", "message": "x"])
    var late: CodeError?
    w.omp?.send(["type": "extension_ui_response", "id": "late"]) { late = detail($0) }      // the stand-in never answers this one
    // Sent after the end was noticed, the answer comes one round later than the end.
    check(await w.wait { !w.exits.isEmpty && late != nil } && detail(answer) == nil, "crash: noticed")
    let exit = w.exits.first
    check(exit?.asked == false && exit?.ready == true && exit?.status == 1 && exit?.error?.code == .stopped_itself, "crash: \(w.exits)")
    check(late?.code == .stopped_itself || late?.code == .not_now, "crash: who waits for an answer gets one \(String(describing: late))")
    check(w.omp?.errorTail == "mock omp: made to crash\n", "crash: details \(w.omp?.errorTail ?? "-")")
    check(w.order.last == "EXIT" || w.order.last == "ANSWER", "crash: exit comes last")

    let killed = await Watched("killed", "kill@prompt")
    check(await killed.start(), "killed: ready")
    _ = await killed.ask(["type": "prompt", "message": "x"])
    check(await killed.wait { !killed.exits.isEmpty } && killed.exits[0].signal == SIGKILL && killed.exits[0].status == nil, "killed: \(killed.exits)")

    for when in ["start", "hello"] {
        let w = await Watched("crash-\(when)", "crash@\(when)")
        check(await !w.start() && w.exits.count == 1 && w.exits[0].error?.code == .start_failed && !w.exits[0].ready && w.exits[0].status == 1, "crash at \(when): \(w.exits)")
        check(w.omp?.errorTail.contains("made to crash") == true, "crash at \(when): details")
    }
}

/// omp says nothing, reads nothing and ignores the end of its input and SIGTERM.
@MainActor func hangs() async {
    for when in ["start", "hello"] {
        let w = await Watched("hang-\(when)", "hang@\(when)", readySeconds: 1), clock = Date()
        check(await !w.start() && w.exits.first?.error?.code == .start_failed && w.exits.first?.error?.detail != nil, "hang at \(when): \(w.exits)")
        check(-clock.timeIntervalSinceNow < 9 && w.number > 0 && !alive(w.number), "hang at \(when): ended after \(-clock.timeIntervalSinceNow) s")
    }
    let w = await Watched("hang", "child@prompt", "hang@prompt")
    check(await w.start(), "hang: ready")
    _ = await w.ask(["type": "prompt", "message": "x"])
    check(await w.wait { w.child > 0 } && alive(w.child) && getpgid(w.child) != getpgid(w.number), "hang: has a command in a group of its own")
    // More than the pipe takes, and nobody reads it.
    w.omp?.send(["type": "prompt", "message": String(repeating: "x", count: 30 << 20)], reply: nil)
    await seconds(0.3)
    let took = await w.stop(within: 0.5)
    check(took > 0.9 && took < 3.5 && !alive(w.number) && !alive(w.child), "hang: stopped with its command, \(took) s, \(alive(w.number)) \(alive(w.child))")
    check(w.exits.count == 1 && w.exits[0].asked && w.exits[0].signal == SIGKILL && w.exits[0].error == nil, "hang: \(w.exits)")
}

@MainActor func starts() async {
    var w = await Watched("no-key")
    w.plan.key = ""
    check(await w.start() && w.notes.first?["has_key"] as? Bool == true, "an oMLX without a key: omp starts and gets a harmless text")
    await w.stop()
    w = await Watched("no-folder")
    w.plan.project = w.plan.project.appendingPathComponent("gone")
    check(await !w.start() && w.exits.first?.error?.code == .folder_gone && w.notes.isEmpty, "start without the project folder")
    w = await Watched("no-program")
    w.plan.program = w.plan.program.appendingPathComponent("gone")
    check(await !w.start() && w.exits.first?.error?.code == .start_failed && w.omp?.errorTail.isEmpty == false, "start without a program \(w.exits)")
    w = await Watched("no-disk")
    put("", w.plan.data)                        // a file where the data folder should be
    check(await !w.start() && w.exits.first?.error?.code == .start_failed && w.exits.first?.error?.detail != nil, "start without a data folder \(w.exits)")
    check(w.exits.first?.status == nil && w.exits.first?.signal == nil, "start: no process, no exit code")
}

/// Small programs instead of omp.
@MainActor func refusals() async {
    let old = await Watched("old", program: "say(type='ready')\nfor l in sys.stdin:\n  say(type='response', id=json.loads(l)['id'], success=False, error='Unknown command')\n")
    check(await !old.start() && old.exits.first?.error == CodeError(.start_failed, detail: "Unknown command"), "an omp that refuses the hello \(old.exits)")
    // A models.yml of the owner and Capiz's own oMLX: there is no process at all, so nobody gets the key.
    let mine = await Watched("mine")
    mine.plan.own = true
    let models = mine.plan.data.appendingPathComponent("omp/models.yml")
    try! FileManager.default.createDirectory(at: models.deletingLastPathComponent(), withIntermediateDirectories: true)
    put("providers: {}\n", models)
    check(await !mine.start() && mine.notes.isEmpty && mine.exits.first?.error?.code == .start_failed && mine.exits.first?.error?.detail?.contains("models.yml") == true
            && mine.exits.first?.status == nil && mine.exits.first?.signal == nil, "not started with a models.yml of the owner \(mine.exits)")
    unlink(models.path)
    mine.exits = []
    check(await mine.start(), "and started without it \(mine.exits)")
    await mine.stop()
    // Another engine: the same, and omp starts without anything of oMLX's key.
    let engine = await Watched("engine")
    engine.plan.other = CodeOther(name: "Ollama", kind: .ollama)
    let owners = engine.plan.data.appendingPathComponent("omp/models.yml")
    try! FileManager.default.createDirectory(at: owners.deletingLastPathComponent(), withIntermediateDirectories: true)
    put("providers: {}\n", owners)
    check(await !engine.start() && engine.notes.isEmpty && engine.exits.first?.error?.detail?.contains("Ollama can’t be used with it") == true, "another engine: not started with a models.yml of the owner \(engine.exits)")
    unlink(owners.path)
    engine.exits = []
    check(await engine.start(), "another engine: started without it \(engine.exits)")
    let names = engine.notes.first?["names"] as? [String] ?? [], file = engine.notes.first?["models"] as? String ?? ""
    check(names.contains("CAPIZ_OTHER_KEY") && !names.contains("CAPIZ_OMLX_KEY") && engine.notes.first?["has_key"] as? Bool == false, "another engine: no key of oMLX in the environment \(names)")
    check(file.contains("\"type\" : \"ollama\"") && file.contains("\"apiKey\" : \"CAPIZ_OTHER_KEY\"") && !text(engine.log).contains(canary), "another engine: what omp reads \(file)")
    await engine.stop()
    let talks = await Watched("talks", program: "sys.stderr.write('key ' + os.environ['CAPIZ_OMLX_KEY'] + ' refused'); sys.exit(4)\n")
    check(await !talks.start() && talks.exits.first?.status == 4 && talks.omp?.errorTail == "key [key] refused", "the key is not in the details \(talks.omp?.errorTail ?? "-")")
}

@MainActor func stops() async {
    let home = ["HOME": work.appendingPathComponent("home").path, "LANG": "en_US.UTF-8"], slow = SlowShell(), early = await Watched("early", shell: OmpShell(base: home, runner: slow))
    check(detail(await early.ask(["type": "get_state"]))?.code == .not_now, "send before the start")
    early.omp?.start(early.plan)
    check(detail(await early.ask(["type": "get_state"]))?.code == .not_now, "send before omp is ready")
    let took = await early.stop()
    await seconds(0.5)
    check(took < 0.5 && early.exits.count == 1 && early.exits[0].asked && early.exits[0].error == nil && early.notes.isEmpty, "stop before there is a process, \(took) s")
    check(await early.stop() < 0.5, "stop when nothing runs")

    // All omps share one models.yml. Another one has started with the port of today when the shell of the stopped one is there at last.
    let shared = early.plan.data.appendingPathComponent("omp/models.yml"), next = await Watched("early-next")
    check(!FileManager.default.fileExists(atPath: shared.path), "stopped: it has written nothing")
    (next.plan.data, next.plan.port) = (early.plan.data, 8_200)
    check(await next.start(), "the next one: ready \(next.exits)")
    slow.open(); await seconds(0.5)
    check(text(shared).contains("127.0.0.1:8200/") && !text(shared).contains(":8123/") && early.notes.isEmpty, "the stopped start wrote its old port over the one of the next: \(text(shared))")
    await next.stop()

    // The mode is changed before there is a process.
    let later = SlowShell(), mode = await Watched("early-mode", shell: OmpShell(base: home, runner: later))
    mode.omp?.start(mode.plan)
    var strict = mode.plan; strict.mode = .askFirst
    mode.omp?.rewrite(strict)
    later.open()
    check(await mode.wait { !mode.ready.isEmpty || !mode.exits.isEmpty } && mode.exits.isEmpty, "mode while it starts: ready \(mode.exits)")
    check(text(mode.plan.folder.appendingPathComponent("capiz.yml")).contains("always-ask"), "mode while it starts: omp has the new one")
    await mode.stop()

    let twice = await Watched("twice")
    check(await twice.start(), "twice: ready")
    async let one = twice.stop(within: 5), two = twice.stop(within: 1)
    _ = await (one, two)
    check(twice.exits.count == 1, "stop twice: both are told")

    // Only named services live on when omp ends normally: a command that omp itself left is not ended by Capiz.
    let service = await Watched("service", "child@prompt")
    check(await service.start(), "service: ready")
    _ = await service.ask(["type": "prompt", "message": "x"])
    check(await service.wait { service.child > 0 }, "service: started")
    await service.stop()
    check(alive(service.child), "service: lives on after a normal stop")
    await seconds(0.7)
    check(service.running.isEmpty, "service: and is not noted any more")
    kill(service.child, SIGKILL)

    // Nobody holds the object any more: omp must not stay.
    let dropped = await Watched("dropped")
    check(await dropped.start(), "dropped: ready")
    let number = dropped.number
    dropped.omp = nil
    check(await dropped.wait(3) { !alive(number) }, "dropped: omp ends")
}

/// Three at once; the end of one is not held up by the others.
@MainActor func several() async {
    var all: [Watched] = []
    for n in 1...3 { all.append(await Watched("several-\(n)")) }
    for w in all { check(await w.start(), "several: ready") }
    let took = await all[0].stop()
    check(took < 2 && all[0].exits[0].status == 0 && all[1].exits.isEmpty && all[2].exits.isEmpty, "several: one ends alone, \(took) s")
    for w in all[1...] {
        _ = await w.ask(["type": "prompt", "message": "x"])
        check(await w.has("session_settled"), "several: the others work on")
        await w.stop()
    }
}

/// A message with pictures. The main thread must stay free meanwhile.
@MainActor func large() async {
    let w = await Watched("large")
    check(await w.start(), "large: ready")
    let ticks = Task { @MainActor in
        var slowest = 0.0, last = Date()
        while !Task.isCancelled {
            await seconds(0.005)
            slowest = max(slowest, -last.timeIntervalSinceNow)
            last = Date()
        }
        return slowest
    }
    let picture = String(repeating: "QUJD", count: 12 << 20)            // 48 MB, the most that a message may have
    let answer = await w.ask(["type": "prompt", "message": "look", "images": [["type": "image", "mimeType": "image/png", "data": picture]]])
    ticks.cancel()
    let slowest = await ticks.value
    check(detail(answer) == nil, "large: sent")
    check(((w.commands.last { $0["type"] as? String == "prompt" }?["images"] as? [[String: Any]])?.first?["data"] as? String)?.utf8.count == picture.utf8.count, "large: whole")
    print(String(format: "  48 MB of pictures: the main thread was busy for at most %.2f s", slowest))
    await w.stop()
}

@MainActor func rewriting() async {
    let w = await Watched("mode")
    check(await w.start(), "mode: ready")
    w.plan.mode = .askFirst
    w.omp?.rewrite(w.plan)
    let file = w.plan.folder.appendingPathComponent("capiz.yml")
    check(await w.wait(2) { text(file).contains("always-ask") } && w.exits.isEmpty, "mode: written while omp runs")
    // If it can't be written omp would go on in the old mode.
    chmod(w.plan.folder.path, 0o500)
    w.omp?.rewrite(w.plan)
    check(await w.wait { !w.exits.isEmpty } && w.exits[0].error?.code == .stopped_itself && w.exits[0].error?.detail?.contains("capiz.yml") == true, "mode: not written \(w.exits)")
    chmod(w.plan.folder.path, 0o700)
}

/// An extension of the project may ask something before omp answers the hello. The owner may take his time.
@MainActor func questionAtStart() async {
    let w = await Watched("question", program: """
        say(type='ready', supportedProtocolVersions=[1, 2])
        say(type='extension_ui_request', id='q1', method='confirm', title='Trust it?')
        waiting = []
        for l in sys.stdin:
            c = json.loads(l)
            if c['type'] == 'extension_ui_response':
                say(type='notice', message='answered ' + c['id'] + str(c['confirmed']))
                [say(type='response', id=i, success=True) for i in waiting]
                waiting = None
            elif waiting is None: say(type='response', id=c['id'], success=True, data={'models': [{'id': 'a', 'provider': 'omlx'}, {'id': 'b', 'provider': 'cloud'}]})
            else: waiting.append(c['id'])

        """, readySeconds: 0.5)
    w.omp?.start(w.plan)
    check(await w.has("extension_ui_request"), "question at the start: shown")
    await seconds(1)
    check(w.ready.isEmpty && w.exits.isEmpty, "question at the start: Capiz waits")
    w.omp?.send(["type": "extension_ui_response", "id": "q1", "confirmed": true], reply: nil)
    check(await w.wait { !w.ready.isEmpty } && w.frame("notice")?["message"] as? String == "answered q1True", "question at the start: then ready")
    check(w.ready.first?.models.count == 1 && w.ready.first?.models.first?["id"] as? String == "a", "question at the start: only models of oMLX")
    await w.stop()
}

/// omp crashes and leaves a command: the next start ends it, and nothing else.
@MainActor func leftBehind() async {
    let w = await Watched("left", "child@prompt")
    check(await w.start(), "left: ready")
    _ = await w.ask(["type": "prompt", "message": "x"])
    check(await w.wait { w.child > 0 && w.running["\(w.number).json"] == [w.child] }, "left: noted \(w.running)")
    let first = w.number, child = w.child, folder = w.plan.data.appendingPathComponent("running"), note = folder.appendingPathComponent("\(first).json")
    check(mode(folder) == 0o700 && mode(note) == 0o600, "left: the note is private")

    // Another session starts while this omp runs.
    let other = await Watched("left-other")
    other.plan.data = w.plan.data
    check(await other.start() && alive(child) && w.running.count == 1, "left: the commands of a running omp stay")

    kill(first, SIGKILL)
    check(await w.wait { !w.exits.isEmpty } && w.exits[0].error?.code == .stopped_itself && alive(child), "left: a crash leaves the command")
    check(w.running == ["\(first).json": [child]], "left: the note stays")

    // The same number with another start time is another program by now. And a file that is no note.
    let foreign = Process()
    foreign.executableURL = URL(fileURLWithPath: "/bin/sleep"); foreign.arguments = ["600"]
    try! foreign.run()
    var content = object(text(note)) as! [String: Any], below = content["below"] as! [[String: Any]]
    below.append(["pid": foreign.processIdentifier, "started": below[0]["started"]!])
    content["below"] = below
    try! JSONSerialization.data(withJSONObject: content).write(to: note)
    put("{", folder.appendingPathComponent("1.json"))

    w.ready = []; w.exits = []
    check(await w.start(), "left: starts again \(w.exits)")
    check(!alive(child) && foreign.isRunning, "left: the command is ended, a foreign program is not")
    check(w.running.isEmpty, "left: no note is left \(w.running)")
    foreign.terminate()
    await w.stop(); await other.stop()
}

/// omp's own helper program holds the named services: it and they live on, also after a crash. Here this test program plays omp (see main.swift),
/// because the stand-in is a script, and its program is Python.
@MainActor func helper() async {
    let w = await Watched("helper")
    w.plan.program = URL(fileURLWithPath: CommandLine.arguments[0])
    check(await w.start(), "helper: ready \(w.exits)")
    _ = await w.ask(["type": "prompt"])
    check(await w.has("notice"), "helper: started")
    let ids = w.frame("notice")?["ids"] as? [String: NSNumber] ?? [:], omp = ids["omp"]?.int32Value ?? 0
    let helper = ids["helper"]?.int32Value ?? 0, service = ids["service"]?.int32Value ?? 0, command = ids["command"]?.int32Value ?? 0
    check(await w.wait { w.running["\(omp).json"] == [command] }, "helper: only the command is noted \(w.running) \(ids)")
    kill(omp, SIGKILL)
    check(await w.wait { !w.exits.isEmpty }, "helper: crashed")
    w.ready = []; w.exits = []
    check(await w.start() && !alive(command) && alive(helper) && alive(service), "helper: only the command is ended \(alive(command)) \(alive(helper)) \(alive(service))")
    for one in [helper, service] where one > 0 { kill(one, SIGKILL) }
    await w.stop()
}
