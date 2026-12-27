import AppKit

// By hand: these take minutes, or most of the Mac for a while.

let byHand: [Story] = [silence, load]

/// More than six minutes, and more than the five that omp and its fetch know as a limit.
private let silent = 375

/// A model on this Mac can be silent for minutes, while it reads a long conversation. Three sessions at once: silence before the first word, silence
/// in the middle of an answer, a command that says nothing.
let silence = Story(name: "silence", model: [
    says("The first words came late.", more: ["delay": silent]),
    says("These words come at once, then silence.", more: ["if": "#pause", "pace": silent]),
    says("", bash("/bin/sleep \(silent); echo awake", "Waiting", ["timeout": 900]), more: ["if": "#wait"]), says("I wait for it.", more: ["if": "#wait"]),
    says("The command is over.", more: ["if": "#wait"])]) { talk in
    let pause = try talk.capiz.talk("pause", ["a.txt": "a\n"]), wait = try talk.capiz.talk("wait", ["a.txt": "a\n"], mode: .fullSpeed), clock = Date()
    for one in [talk, pause, wait] { try await one.send("\(one.tag) Take your time.") }
    for one in [talk, wait, pause] {
        await one.ends(1, limit: Double(silent) * 2 + 60)
        note(String(format: "%@ ended after %.0f s", one.tag, since(clock)))
        same(one.results.first?.state, .completed, "\(one.tag): the result")
        check(one.notices.isEmpty && !one.tap.frames.contains { ($0["type"] as? String)?.hasPrefix("auto_retry") == true }, "\(one.tag): no error and no second try")
    }
    same(talk.answers, ["The first words came late."], "the late answer")
    same(pause.answers, ["These words come at once, then silence."], "the answer with a pause")
    check(wait.steps.first?.state == .done && wait.steps.first?.tail?.contains("awake") == true && wait.answers.last == "The command is over.", "the silent command: \(wait.steps)")
}

/// The change of the mode while three programs for each core only count.
let load = Story(name: "load", model: (1...3_000).map { says("", bash("echo \($0)", "Number \($0)"), more: ["delay": 0.05]) }) { talk in
    let burners = (1...ProcessInfo.processInfo.activeProcessorCount * 3).map { _ -> Process in
        let one = Process()
        one.executableURL = URL(fileURLWithPath: "/usr/bin/yes")
        one.standardOutput = FileHandle.nullDevice
        try! one.run()
        return one
    }
    defer { burners.forEach { $0.terminate() } }
    await pause(2)
    try await measure(talk, 15, "\(burners.count) programs that only count")
}
