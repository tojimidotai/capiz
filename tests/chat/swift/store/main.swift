import Foundation

// Without an argument: all parts. With names: only these. "writes <folder>": the program that `endedTests` ends in the middle.
let given = Array(CommandLine.arguments.dropFirst())
if given.first == "writes" { writeUntilTheEnd(URL(fileURLWithPath: given[1])) }

let parts: [(String, @MainActor () async -> Void)] = [
    ("tree", treeTests), ("settings", settingsTests), ("files", filesTests), ("crash", crashTests), ("ended", endedTests), ("full", fullTests),
    ("safe", safeTests), ("search", searchTests), ("old", oldTests), ("temporary", temporaryTests), ("kept", keptTests), ("many", manyTests)
]
Task { @MainActor in
    for (name, test) in parts where given.isEmpty || given.contains(name) {
        let start = ProcessInfo.processInfo.systemUptime, before = bad
        await test()
        print("  \(name) \(String(format: "%.1f", ProcessInfo.processInfo.systemUptime - start)) s\(bad > before ? ": failed" : "")")
    }
    finish("store")
}
RunLoop.main.run()
