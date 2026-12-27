import Foundation

// Usage: setup <work folder> <tests/code/kit> <this folder> <the real omp file>
let work = URL(fileURLWithPath: CommandLine.arguments[1]), kitFolder = CommandLine.arguments[2], here = CommandLine.arguments[3]
let realOmp = URL(fileURLWithPath: CommandLine.arguments[4])
let canary = "canary-\"7f3a\\/91c2-key"         // with the letters that JSON writes in another way

private let lock = NSLock()
private var good = 0, bad = 0
/// Everything that the parts told the outside. The canary key must not be in it.
private var said: [String] = []

func check(_ ok: Bool, _ what: @autoclosure () -> String, line: Int = #line, file: String = #fileID) {
    lock.lock(); defer { lock.unlock() }
    if ok { good += 1 } else { bad += 1; print("✗ \(what()) (\(file):\(line))") }
}
func same<T: Equatable>(_ a: T, _ b: T, _ what: String, line: Int = #line, file: String = #fileID) {
    check(a == b, "\(what): \(a), expected \(b)", line: line, file: file)
}
func note(_ value: Any) { lock.lock(); said.append("\(value)"); lock.unlock() }
func summary() -> (good: Int, bad: Int, said: [String]) { lock.lock(); defer { lock.unlock() }; return (good, bad, said) }

func newFolder(_ name: String) -> URL {
    let url = work.appendingPathComponent("\(name)-\(UUID().uuidString.prefix(6))", isDirectory: true)
    try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    return url
}
func mode(_ url: URL) -> Int { var info = stat(); return lstat(url.path, &info) == 0 ? Int(info.st_mode & 0o777) : -1 }
func exists(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }
func text(_ url: URL) -> String { (try? Data(contentsOf: url)).map { String(decoding: $0, as: UTF8.self) } ?? "" }
func pause(_ seconds: Double) async { try? await Task.sleep(nanoseconds: UInt64(seconds * 1e9)) }

/// Waits until it is true, a minute at most (this Mac can be busy with other work).
func until(_ what: String, line: Int = #line, file: String = #fileID, _ test: @escaping @MainActor () -> Bool) async {
    for _ in 0..<1_200 { if await test() { return }; await pause(0.05) }
    check(false, "waited in vain: \(what)", line: line, file: file)
}

/// If this test is killed, setup.sh ends the servers that are in this list.
func remember(_ process: Process) {
    lock.lock(); defer { lock.unlock() }
    let list = open(work.path + "/pids", O_WRONLY | O_CREAT | O_APPEND, 0o600)
    _ = CodeDisk.writeAll(Data("\(process.processIdentifier)\n".utf8), to: list)
    close(list)
}

/// Not `waitUntilExit`: away from the main thread it sometimes never comes back.
func wait(for process: Process) { while process.isRunning { usleep(5_000) } }

/// One of the local servers. It prints one JSON line when it is there.
final class Server {
    let process = Process()
    private(set) var info: [String: Any] = [:]
    let log = newFolder("log").appendingPathComponent("log.jsonl")
    var port: Int { info["port"] as! Int }

    init(_ script: String, _ arguments: [String], ownLog: Bool = false) {
        let pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        process.arguments = ["-IB", script] + arguments + (ownLog ? [log.path] : ["--log", log.path])
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        try! process.run()
        remember(process)
        var line = Data()
        while let byte = try? pipe.fileHandleForReading.read(upToCount: 1), byte.first != 10 { line += byte }
        info = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] ?? [:]
    }
    func stop() { if process.isRunning { process.terminate(); wait(for: process) } }
    var requests: [[String: Any]] {
        text(log).split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }
    }
    deinit { if process.isRunning { process.terminate() } }

    static func github(_ arguments: String...) -> Server { Server(kitFolder + "/fake_github.py", arguments) }
    static func omlx(_ arguments: String...) -> Server { Server(kitFolder + "/fake_omlx.py", arguments) }
}

extension Server {
    /// For so long it takes no connection and answers nothing, like an oMLX whose event loop is blocked. It is only ever this one process that stands still.
    func halt(_ seconds: Double) {
        let pid = process.processIdentifier
        guard pid > 1, process.isRunning else { return check(false, "nothing to halt") }
        kill(pid, SIGSTOP)
        DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { [process] in if process.isRunning { kill(pid, SIGCONT) } }
    }
}

extension OmlxClient {
    /// The key of Capiz's own oMLX, if it would go out now.
    var ownKey: String? {
        get async {
            guard let port = await MainActor.run(body: { state.port }) else { return nil }
            return try? await ownKey(at: port, seconds: 5).get()
        }
    }
}

/// How long the main thread was not to be had at most, while this ran.
@MainActor func holdsUp(_ work: @MainActor () async -> Void) async -> Double {
    var last = Date(), most = 0.0
    let timer = Timer(timeInterval: 0.01, repeats: true) { _ in most = max(most, Date().timeIntervalSince(last)); last = Date() }
    RunLoop.main.add(timer, forMode: .common)
    await work()
    await pause(0.05)
    timer.invalidate()
    return most
}

/// Stands in for P1's `CodeRunner`.
struct Runner: CodeRunning {
    func run(_ job: CodeJob) async -> CodeJobResult {
        await withCheckedContinuation { answer in
            DispatchQueue.global().async {
                let process = Process(), pipe = Pipe()
                process.executableURL = job.program
                process.arguments = job.arguments
                process.currentDirectoryURL = job.folder
                process.environment = job.environment
                process.standardOutput = pipe
                process.standardError = pipe
                guard (try? process.run()) != nil else { return answer.resume(returning: CodeJobResult(output: Data(), status: nil, cut: false, timedOut: false)) }
                let output = pipe.fileHandleForReading.readDataToEndOfFile()
                wait(for: process)
                answer.resume(returning: CodeJobResult(output: output, status: process.terminationStatus, cut: false, timedOut: false))
            }
        }
    }
}
