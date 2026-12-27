import Foundation

// Usage: other <work folder> <tests/setup/kit> <tests/code> <the examples>

setlinebuf(stdout)
let contract = URL(fileURLWithPath: CommandLine.arguments[4])

extension SetupOther {
    /// The port of the one in use, if something would be sent there now.
    func stillThere() async -> Int? {
        guard let port = await MainActor.run(body: { engine("")?.port }), await stillThere(at: port, seconds: 5) == nil else { return nil }
        return port
    }
}

/// A stand-in that belongs to launchd, like a program that a person has opened. The one that starts it is gone at once.
final class Away {
    let port: Int, pid: Int32, log: URL
    private init(_ program: URL, _ arguments: [String], _ log: URL) {
        let process = Process(), pipe = Pipe()
        (process.executableURL, process.arguments, process.standardOutput, process.standardError) = (program, arguments, pipe, FileHandle.nullDevice)
        try! process.run()
        var line = Data()
        while let byte = try? pipe.fileHandleForReading.read(upToCount: 1), let first = byte.first, first != 10 { line += byte }
        let info = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] ?? [:]
        (port, pid, self.log) = (info["port"] as? Int ?? 0, Int32(info["pid"] as? Int ?? 0), log)
        check(pid > 1, "a stand-in did not start: \(arguments)")
        let list = open(work.path + "/pids", O_WRONLY | O_CREAT | O_APPEND, 0o600)
        _ = CodeDisk.writeAll(Data("\(pid)\n".utf8), to: list)
        close(list)
    }
    private static func newLog() -> URL { newFolder("log").appendingPathComponent("log") }
    /// Under Python, so for Capiz it is a script.
    static func plays(_ kind: String, port: Int = 0, folder: URL? = nil, about: URL? = nil) -> Away {
        let log = newLog()
        return Away(URL(fileURLWithPath: "/usr/bin/python3"), ["-IB", kitFolder + "/fake_engine.py", "--as", kind, "--away", "--port", "\(port)", "--log", log.path]
            + (folder.map { ["--folder", $0.path] } ?? []) + (about.map { ["--about", $0.path] } ?? []), log)
    }
    /// The small compiled Ollama at one of its places.
    static func at(_ place: String, port: Int = 0, host: String = "127.0.0.1") -> Away {
        let log = newLog()
        return Away(engines.appendingPathComponent(place), [log.path, "\(port)", host], log)
    }
    func stop() {
        guard pid > 1, kill(pid, SIGTERM) == 0 else { return }
        while kill(pid, 0) == 0 { usleep(2_000) }
    }
    /// For so long it takes no connection and answers nothing. Only for the ones under Python: the compiled one sits in accept(), and that still takes one connection.
    func halt(_ seconds: Double) {
        let pid = pid
        guard pid > 1, kill(pid, 0) == 0 else { return check(false, "nothing to halt") }
        kill(pid, SIGSTOP)
        DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { kill(pid, SIGCONT) }
    }
    /// The paths that were asked for.
    var asked: [String] { text(log).split(separator: "\n").map { line in line.hasPrefix("{") ? (json(line)["path"] as? String ?? "?") : String(line.split(separator: " ")[0]) } }
    /// The questions that a model got.
    var questions: [[String: Any]] { text(log).split(separator: "\n").map(json).filter { $0["path"] as? String == "/v1/chat/completions" } }
    var hadKey: Bool { text(log).split(separator: "\n").contains { $0.hasPrefix("{") ? json($0)["key"] as? String != "none" : !$0.hasSuffix(" none") } }
    private func json(_ line: Substring) -> [String: Any] { (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] ?? [:] }
}
let engines = work.appendingPathComponent("engines", isDirectory: true)

let nobody = SetupOther.Never(hermes: { nil }, app: { nil }, ofProject: { _ in false })
/// Looks only at the ports that the test names.
@MainActor func engine(_ ports: Int..., data: URL = newFolder("data"), never: SetupOther.Never = nobody) -> SetupOther {
    SetupOther(data: data, places: SetupOther.Places(ports: ports, allowed: { ports.contains($0) }), never: never)
}
let none = SetupState.Uses(chat: "", code: "")

Task { @MainActor in
    testCanStart()
    // Mostly waiting for the stand-ins, so side by side.
    async let kinds: Void = testKinds()
    async let strange: Void = testStrange()
    async let who: Void = testWho()
    async let project: Void = testOfProject()
    async let again: Void = testAgain()
    async let gone: Void = testGone()
    async let halted: Void = testHalted()
    async let finder: Void = testFinder()
    async let late: Void = testLate()
    async let wakes: Void = testWakes()
    async let unwell: Void = testDoesNotWake()
    _ = await (kinds, strange, who, project, again, gone, halted, finder, late, wakes, unwell)
    for part in [testFile, testOldFile, testOlderCapiz, testChoice, testOwnAndBack, testLeaving, testSetUpBeside, testGivenUp, testMoved, testQuestion, testNextOne, testForget, testRemoveOwn, testCommands] {
        await pause(0.2)                                // the last engine of the one before has ended, and its Capiz hears that
        calls = []
        await part()
    }
    testNoKey()
    let end = summary()
    print("\(end.good) checks passed, \(end.bad) failed")
    exit(end.bad == 0 ? 0 : 1)
}
RunLoop.main.run()

/// The tests are worth nothing if the stand-ins were children of this program: those are refused whatever they are.
func testCanStart() {
    let one = Away.at("one/ollama")
    same(OmlxClient.parents(of: one.pid), [one.pid], "it belongs to launchd")
    check(OmlxClient.parents(of: getpid()).count > 1, "and this program does not")
    one.stop()
}

/// Whatever was asked in all of these tests: no key ever came along.
func testNoKey() {
    var logs = 0
    for case let url as URL in FileManager.default.enumerator(at: work, includingPropertiesForKeys: nil)! where url.lastPathComponent == "log" {
        let lines = text(url).split(separator: "\n")
        if !lines.isEmpty { logs += 1 }
        for line in lines { check(line.hasSuffix(" none") || line.contains("\"key\": \"none\"") && line.contains("\"origin\": null"), "a key or an origin came: \(line)") }
    }
    check(logs > 30, "the search saw \(logs) logs")
    check(!logged.contains { $0.contains(canary) || $0.contains("/engines/") || $0.contains("llama3.2") }, "neither a key nor a path nor a model is in Capiz's own log: \(logged)")
}
