import Foundation

// Small helpers for the Swift tests of Chat. `build.sh` always compiles this file in.

var good = 0, bad = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String, file: String = #fileID, line: Int = #line) {
    if ok { good += 1 } else { bad += 1; print("✗ \(what()) (\(file.split(separator: "/").last ?? "") \(line))"); fflush(stdout) }
}
func same<T: Equatable>(_ a: T, _ b: T, _ what: @autoclosure () -> String, file: String = #fileID, line: Int = #line) {
    check(a == b, "\(what()): \(String(describing: a).prefix(600)), expected \(String(describing: b).prefix(600))", file: file, line: line)
}
/// The last line of a test. Ends the program.
func finish(_ name: String) -> Never {
    print(bad == 0 ? "✓ \(name): \(good) checks" : "✗ \(name): \(bad) of \(good + bad) checks failed")
    exit(bad == 0 ? 0 : 1)
}

func seconds(_ time: Double) async { try? await Task.sleep(nanoseconds: UInt64(time * 1e9)) }
/// Waits until it is true, at most so long.
@discardableResult @MainActor func until(_ limit: Double = 3, _ ok: () -> Bool) async -> Bool {
    let end = ProcessInfo.processInfo.systemUptime + limit
    while !ok() { if ProcessInfo.processInfo.systemUptime > end { return false }; await seconds(0.01) }
    return true
}

/// JSON with sorted keys, for comparing.
func text(_ value: Any) -> String {
    let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed, .withoutEscapingSlashes])
    return data.map { String(decoding: $0, as: UTF8.self) } ?? "?"
}
func decode<T: Decodable>(_ value: Any?, _ type: T.Type = T.self) throws -> T {
    try JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: value ?? NSNull(), options: .fragmentsAllowed))
}

enum Kit {
    /// tests/chat/kit
    static let folder = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    static let root = folder.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    static let contract = folder.deletingLastPathComponent().appendingPathComponent("contract")
    /// An empty folder for this run, inside `TMPDIR` (which `run.sh` sets).
    static let work: URL = {
        let url = URL(fileURLWithPath: ProcessInfo.processInfo.environment["TMPDIR"] ?? "/nowhere").appendingPathComponent("run-\(getpid())")
        try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }()
}

/// The examples of `tests/chat/contract`. "=Chat" stands for the first example of that shape, "=Chat/1" for the next one.
enum Contract {
    static func read<T>(_ name: String, as: T.Type = T.self) -> T {
        guard let data = try? Data(contentsOf: Kit.contract.appendingPathComponent(name)), let value = (try? JSONSerialization.jsonObject(with: data)) as? T
        else { print("✗ \(name) can't be read"); exit(1) }
        return value
    }
    static let shapes: [String: [Any]] = read("shapes.json")

    /// Puts in the shapes, and writes out {"=repeat": [text, times]}, {"=list": [value, times]} and {"=units": [numbers]}: a text from its UTF-16, for
    /// halves of letters, which no JSON can hold.
    static func expand(_ value: Any) -> Any {
        switch value {
        case let name as String where name.hasPrefix("="):
            let parts = name.dropFirst().split(separator: "/"), at = parts.count > 1 ? Int(parts[1]) ?? 0 : 0
            guard let found = shapes[String(parts[0])], at < found.count else { print("✗ no shape \(name)"); exit(1) }
            return expand(found[at])
        case let list as [Any]: return list.map(expand)
        case let set as [String: Any]:
            if let of = set["=repeat"] as? [Any] { return String(repeating: of[0] as! String, count: of[1] as! Int) }
            if let of = set["=list"] as? [Any] { return Array(repeating: expand(of[0]), count: of[1] as! Int) }
            if let of = set["=units"] as? [Int] { return NSString(characters: of.map { unichar($0) }, length: of.count) as String }
            return set.mapValues(expand)
        default: return value
        }
    }
    static func shape<T: Decodable>(_ name: String, _ at: Int = 0, as: T.Type = T.self) -> T { try! decode(expand("=\(name)/\(at)"), T.self) }
}

/// One of the Python stand-ins, for as long as this object is held or until `stop`.
final class StandIn {
    private let process = Process(), pipe = Pipe(), orders = Pipe()
    let log: URL
    private(set) var first: [String: Any] = [:]
    private var known: [[String: Any]] = [], read: UInt64 = 0, lock = NSLock()       // of the log
    var port: Int { first["port"] as? Int ?? 0 }
    var pid: Int32 { process.processIdentifier }

    /// oMLX. Give `OmlxClient` the places `.init(app: { omlx.pid }, installed: { true }, standardPort: omlx.port)`, then it may have the key.
    static func omlx(_ scenes: String..., key: String = "made-up-key-0000", time: Double = 0.02, slices: Int = 0) -> StandIn {
        StandIn("fake_chat.py", scenes.flatMap { ["--scene", $0] } + ["--key", key, "--time", "\(time)", "--slices", "\(slices)", "--stdin"])
    }
    /// The internet. `first` has the numbers and the certificates.
    static func web(time: Double = 0.02) -> StandIn { StandIn("fake_web.py", ["--work", Kit.work.path, "--time", "\(time)"]) }

    init(_ program: String, _ arguments: [String]) {
        log = Kit.work.appendingPathComponent("\(program)-\(UUID().uuidString.prefix(8)).jsonl")
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        process.arguments = ["-I", "-B", Kit.folder.appendingPathComponent(program).path, "--log", log.path] + arguments
        process.standardOutput = pipe
        process.standardInput = orders
        do { try process.run() } catch { print("✗ \(program) did not start: \(error)"); exit(1) }
        var line = Data()
        while let byte = try? pipe.fileHandleForReading.read(upToCount: 1), byte.first != 10, !byte.isEmpty { line += byte }
        first = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] ?? [:]
        if port == 0 { print("✗ \(program): \(String(decoding: line, as: UTF8.self))"); exit(1) }
    }
    deinit { stop() }
    func stop() { if process.isRunning { process.terminate(); process.waitUntilExit() } }

    /// oMLX plays something else from now on. Comes back when it does.
    func play(_ scenes: String...) {
        let before = events("scene").count
        orders.fileHandleForWriting.write(Data((text(["scene": scenes]) + "\n").utf8))
        for _ in 0..<500 where events("scene").count == before { usleep(4_000) }
    }
    /// For so long it takes no connection and answers nothing, like an oMLX whose event loop is blocked. It is only ever this one process that stands still.
    func halt(_ time: Double) {
        let pid = pid
        guard pid > 1, process.isRunning else { return check(false, "nothing to halt") }
        kill(pid, SIGSTOP)
        DispatchQueue.global().asyncAfter(deadline: .now() + time) { [process] in if process.isRunning { kill(pid, SIGCONT) } }
    }
    /// The log so far; see the head of the program for what is in it. Only what is new is read: a long test looks thousands of times.
    func events(_ kind: String? = nil) -> [[String: Any]] {
        lock.lock()
        defer { lock.unlock() }
        if let file = try? FileHandle(forReadingFrom: log) {
            try? file.seek(toOffset: read)
            let new = (try? file.readToEnd()) ?? Data()
            try? file.close()
            if let end = new.lastIndex(of: 10) {
                known += new[..<end].split(separator: 10).compactMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
                read += UInt64(end - new.startIndex + 1)
            }
        }
        return kind == nil ? known : known.filter { $0["event"] as? String == kind }
    }
    /// The requests to one path.
    func requests(_ path: String) -> [[String: Any]] { events("request").filter { $0["path"] as? String == path } }
}
