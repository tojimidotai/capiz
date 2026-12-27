import Foundation

// Restore points and files of the "Code" section, on real folders. Arguments: a folder that may be filled, then names of cases (none: all).
// "crash …" is only used by the test itself.

setvbuf(stdout, nil, _IOLBF, 0)
umask(0o077)                                        // as in Capiz
var limit = rlimit(rlim_cur: 256, rlim_max: 4_096)  // open files, as macOS gives them to an app
setrlimit(RLIMIT_NOFILE, &limit)

let runner: CodeRunning = CodeRunner()
let arguments = Array(CommandLine.arguments.dropFirst())
if arguments.first == "crash" { crashChild(arguments[1], to: Int(arguments[2])!, n: Int(arguments[3])!, at: Int(arguments[4])!, replace: arguments[5] == "replace") }

let cases: [(String, (String) -> Void)] = [
    ("files", files), ("basics", basics), ("links", links), ("oddNames", oddNames), ("unreadable", unreadable), ("owner", owner), ("races", races), ("afterRaces", afterRaces),
    ("ownData", ownData), ("otherDisk", otherDisk), ("crashes", crashes), ("lists", lists), ("points", points), ("inBetween", inBetween), ("cutOff", cutOff), ("swapped", swapped), ("gitData", gitData),
    ("random", { randomWork($0, rounds: Int(ProcessInfo.processInfo.environment["ROUNDS"] ?? "") ?? 40, seed: UInt64(ProcessInfo.processInfo.environment["SEED"] ?? "") ?? 1) }),
    ("speed", { speed($0, Int(ProcessInfo.processInfo.environment["FILES"] ?? "") ?? 45_000) })
]
let base = arguments[0]
for (name, run) in cases where arguments.count == 1 || arguments.contains(name) {
    let before = bad, start = Date()
    run(base + "/" + name)
    print(String(format: "%@ %@ (%.1f s)", bad == before ? "ok  " : "FAIL", name, Date().timeIntervalSince(start)))
}
/// Pipes of the helper programs do not count.
let stillOpen = (Int32(3)..<256).compactMap { fd -> String? in
    var path = [CChar](repeating: 0, count: 1025)
    return fcntl(fd, F_GETPATH, &path) == 0 ? String(cString: path) : nil
}.filter { $0.hasPrefix(base) }
same("no files stay open", stillOpen, [])
print(bad == 0 ? "\(good) checks passed" : "\(bad) FAILED, \(good) passed")
exit(bad == 0 ? 0 : 1)
