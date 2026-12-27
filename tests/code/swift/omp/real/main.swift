import Darwin
import Foundation

// OmpProcess with the real omp (in the trial's box, with the mock model). Usage: real <work folder> <program> <port of the mock model>

setvbuf(stdout, nil, _IOLBF, 0)
umask(0o077)
var bad = 0
func check(_ ok: Bool, _ what: String) {
    print(ok ? "✓ \(what)" : "✗ \(what)")
    if !ok { bad += 1 }
}
let work = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true), home = work.appendingPathComponent("box/home")
let canary = "canary-5f1d7c2e"
let data = home.appendingPathComponent("Library/Application Support/Capiz Test/code"), project = work.appendingPathComponent("project")
var plan = OmpStartPlan(
    program: URL(fileURLWithPath: CommandLine.arguments[2]), data: data, project: project, folder: data.appendingPathComponent("sessions/p1/s1"),
    ompSession: "3f1c0a52-7c1e-4b7e-9d55-0c0de0000001", mode: .askCommands, model: "mock-coder", thinking: "low",
    models: [CodeModel(id: "mock-coder", name: "Mock", loaded: true, loading: false, sees: false, context: 1_048_576, thinking: ["off", "low"])],
    port: Int(CommandLine.arguments[3])!, contextCap: 131_072, key: canary)

@MainActor final class Run {
    let omp = OmpProcess(shell: OmpShell(base: ["HOME": home.path, "LANG": "en_US.UTF-8"]))
    var frames: [[String: Any]] = [], ready: OmpReady?, exit: OmpExit?
    init() {
        omp.onFrames = { [unowned self] in frames += $0 }
        omp.onReady = { [unowned self] in ready = $0 }
        omp.onExit = { [unowned self] in exit = $0 }
    }
    func wait(_ limit: Double = 25, _ done: () -> Bool) async -> Bool {
        let end = Date(timeIntervalSinceNow: limit)
        while !done() {
            if Date() > end || exit != nil { return done() }
            try? await Task.sleep(nanoseconds: 10_000_000)
        }
        return true
    }
    func count(_ type: String) -> Int { frames.filter { $0["type"] as? String == type }.count }
    func start() async {
        ready = nil; exit = nil; frames = []
        let clock = Date()
        omp.start(plan)
        check(await wait { ready != nil }, String(format: "ready after %.2f s", -clock.timeIntervalSinceNow))
        if ready == nil { print("  \(String(describing: exit))\n  \(omp.errorTail.suffix(2_000))") }
    }
    func ask(_ text: String) { omp.send(["type": "prompt", "message": text], reply: nil) }
    func stop(within seconds: Double = 5) async -> Double {
        let clock = Date()
        await withCheckedContinuation { done in omp.stop(within: seconds) { done.resume() } }
        return -clock.timeIntervalSinceNow
    }
}
/// A big process that was killed needs a moment to go.
func gone(_ pids: [Int32]) async -> Bool {
    for _ in 0..<100 where pids.contains(where: { kill($0, 0) == 0 }) { try? await Task.sleep(nanoseconds: 10_000_000) }
    return pids.count > 1 && pids.allSatisfy { kill($0, 0) != 0 }
}
func has(_ name: String) -> Bool { FileManager.default.fileExists(atPath: project.appendingPathComponent(name).path) }

Task { @MainActor in
    let run = Run()
    await run.start()
    check(run.ready?.state["sessionId"] as? String == plan.ompSession, "omp has the session id of Capiz")
    check(run.ready?.models.compactMap { $0["id"] as? String } == ["mock-coder"] && run.ready?.models.first?["contextWindow"] as? Int == 131_072, "only the model of models.yml")

    // The mock model runs: one command (asks), one command after the change of the mode (does not ask), then two long ones.
    run.ask("one")
    check(await run.wait { run.frames.contains { $0["approval"] as? Bool == true } }, "mode ask-commands: asks before a command")
    let question = run.frames.first { $0["approval"] as? Bool == true }
    run.omp.send(["type": "extension_ui_response", "id": question?["id"] ?? "", "value": "Approve"], reply: nil)
    check(await run.wait { run.count("session_settled") == 1 }, "the request comes to its end")
    let step = run.frames.first { $0["type"] as? String == "tool_execution_start" }
    check(step?["intent"] as? String == "First command", "config.yml is read: steps have a title")
    let made = (try? FileManager.default.attributesOfItem(atPath: project.appendingPathComponent("one.txt").path)[.posixPermissions]) as? Int
    check(made == 0o644, "a new file is readable for other programs (\(String(made ?? 0, radix: 8)))")

    plan.mode = .fullSpeed
    run.omp.rewrite(plan)
    try? await Task.sleep(nanoseconds: UInt64(CodeLimit.modeSeconds * 1e9))
    run.ask("two")
    check(await run.wait { run.count("session_settled") == 2 } && has("two.txt") && run.frames.filter { $0["approval"] as? Bool == true }.count == 1,
          "mode full-speed: does not ask any more, without a restart")

    run.ask("three")
    check(await run.wait { has("three.txt") }, "a long command runs")
    try? await Task.sleep(nanoseconds: 300_000_000)
    let running = Process.children(of: run.omp.pid ?? 0)
    print("  processes below omp's place: \(running.count), groups: \(Set(running.map { getpgid($0) }).count)")
    let took = await run.stop()
    check(took < 4 && run.exit?.status == 0 && run.exit?.error == nil, String(format: "normal stop in the middle of a command: %.2f s, status %d", took, run.exit?.status ?? -1))
    check(await gone(running), "nothing below omp is left")

    await run.start()
    check((run.ready?.state["messageCount"] as? Int ?? 0) > 3, "the second start opens the same conversation (\(run.ready?.state["messageCount"] ?? "-") messages)")
    run.ask("four")
    check(await run.wait { has("four.txt") }, "a long command runs again")
    try? await Task.sleep(nanoseconds: 300_000_000)
    // A real hang: nothing of omp runs any more, so it follows neither the end of its input nor SIGTERM.
    let omp = run.omp.pid ?? 0
    let below = Process.children(of: omp)
    print("  processes below omp's place: \(below.count), groups: \(Set(below.map { getpgid($0) }).count)")
    ([omp] + below).forEach { kill($0, SIGSTOP) }
    let forced = await run.stop(within: 1)
    check(forced < 4 && run.exit?.signal == SIGKILL, String(format: "forced stop: %.2f s", forced))
    check(await gone(below), "nothing below omp is left")

    // A form with yes/no cards, answered as Capiz does it: a card without an answer is left out.
    await run.start()
    run.ask("cards")
    check(await run.wait { run.frames.contains { $0["method"] as? String == "form" } }, "a form with yes/no cards")
    let form = run.frames.first { $0["method"] as? String == "form" }
    run.omp.send(["type": "extension_ui_response", "id": form?["id"] ?? "", "data": ["slow": true, "badge": false]], reply: nil)
    check(await run.wait { run.count("session_settled") == 1 }, "omp goes on")
    let end = run.frames.first { $0["type"] as? String == "tool_execution_end" }
    print("  omp made of it: \(((end?["result"] as? [String: Any])?["details"] as? [String: Any])?["answers"] ?? end ?? [:])")
    check(end?["isError"] as? Bool == false, "true and false are taken")

    // omp itself is killed in the middle of a command; the box around it ends with an error.
    run.ask("five")
    check(await run.wait { has("five.txt") }, "a long command runs once more")
    try? await Task.sleep(nanoseconds: 2_000_000_000)
    let all = Process.children(of: run.omp.pid ?? 0), real = all.filter { Process.path($0).hasSuffix("/bin/omp") }
    check(!real.isEmpty, "omp itself, below the box")
    real.prefix(1).forEach { kill($0, SIGKILL) }
    check(await run.wait { run.exit != nil } && run.exit?.error?.code == .stopped_itself, "omp crashed: \(run.exit.map { "\($0)" } ?? "-")")
    let left = all.filter { kill($0, 0) == 0 }
    print("  left behind: \(left.map { (Process.path($0) as NSString).lastPathComponent })")
    check(left.contains { Process.path($0) == "/bin/sleep" }, "its command is still there")
    await run.start()
    check(!left.contains { kill($0, 0) == 0 }, "the next start has ended it")
    check(await run.stop() < 4, "normal stop")
    print(bad == 0 ? "all checks passed" : "\(bad) checks failed")
    exit(bad == 0 ? 0 : 1)
}
RunLoop.main.run()

extension Process {
    static func path(_ pid: Int32) -> String {
        var path = [CChar](repeating: 0, count: 4_096)
        return proc_pidpath(pid, &path, 4_096) > 0 ? String(cString: path) : ""
    }

    /// Only for this test; OmpProcess has its own way.
    static func children(of parent: Int32) -> [Int32] {
        var pids = [Int32](repeating: 0, count: 1_000)
        let size = proc_listpids(UInt32(PROC_PPID_ONLY), UInt32(parent), &pids, 4_000)
        let found = pids.prefix(Int(max(0, size)) / 4).filter { $0 > 0 }
        return found + found.flatMap { children(of: $0) }
    }
}
