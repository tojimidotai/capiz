import Darwin
import Foundation

// Usage: omp-tests <mock_omp.py> <folder to write in>. Each part is a function; the parts that need no order run at the same time.

setvbuf(stdout, nil, _IOLBF, 0)
umask(0o077)                                    // as Capiz
signal(SIGPIPE, SIG_DFL)                        // a broken pipe that is not handled ends this test at once

/// This program as omp, for the test `helper`: at the first request it starts a command, and a helper of the same program with a service below it.
if CommandLine.arguments.dropFirst().first?.hasPrefix("--") == true {
    func run(_ program: String, _ argument: String) -> Process {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: program); process.arguments = [argument]
        process.standardInput = FileHandle.nullDevice; process.standardError = FileHandle.nullDevice
        return process
    }
    func say(_ frame: [String: Any]) { print(String(decoding: try! JSONSerialization.data(withJSONObject: frame), as: UTF8.self)) }
    if CommandLine.arguments[1] == "--helper" {
        let service = run("/bin/sleep", "600")
        service.standardOutput = FileHandle.nullDevice
        try! service.run()
        print(service.processIdentifier)
        fclose(stdout)
        while true { sleep(60) }
    }
    say(["type": "ready", "supportedProtocolVersions": [1, 2]])
    while let line = readLine(), let command = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any] {
        say(["type": "response", "id": command["id"] ?? "", "success": true, "data": ["models": [["id": "a", "provider": "omlx"]]]])
        guard command["type"] as? String == "prompt" else { continue }
        let command = run("/bin/sleep", "600"), helper = run(CommandLine.arguments[0], "--helper"), words = Pipe()
        command.standardOutput = FileHandle.nullDevice; helper.standardOutput = words
        try! command.run(); try! helper.run()
        let service = Int32(String(decoding: words.fileHandleForReading.availableData, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
        say(["type": "notice", "ids": ["omp": getpid(), "helper": helper.processIdentifier, "service": service, "command": command.processIdentifier]])
    }
    exit(0)
}

let mock = URL(fileURLWithPath: CommandLine.arguments[1]), work = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let lock = NSLock()
var bad = 0, good = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String) {
    lock.lock(); defer { lock.unlock() }
    if ok { good += 1 } else { bad += 1; print("✗ \(what())") }
}

Task {
    let clock = Date()
    framesTests()
    settingsTests()
    abilitySettingsTests()
    otherEngineTests()
    async let runner: Void = runnerTests()
    async let shell: Void = shellTests()
    async let process: Void = processTests()
    _ = await (runner, shell, process)
    print(String(format: "%d checks passed, %d failed, %.1f s", good, bad, -clock.timeIntervalSinceNow))
    exit(bad == 0 ? 0 : 1)
}
RunLoop.main.run()
