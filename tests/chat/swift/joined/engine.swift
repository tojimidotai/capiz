import Foundation

/// The one thing that `SetupOther` takes from the set-up, whose other parts load and start programs and have no place here.
enum SetupCenter {
    static func later(_ seconds: TimeInterval, _ block: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + seconds, execute: block) }
}

/// The set-up while the owner uses another engine, with the real part that finds it and asks it (`SetupOther`).
private final class Own: OmlxOwn {
    let isChosen = false, isComing = false, seat: OmlxSeat? = nil
    var other: OmlxOther?
    init(_ other: OmlxOther) { self.other = other }
    func ready() async -> OmlxSeat? { nil }
    func name(of model: String) -> String? { nil }
}

/// The stand-in for Ollama of the set-up's tests. It belongs to launchd, as a program that the owner has opened: Capiz never takes one of its own children.
private final class Ollama {
    let port: Int, pid: Int32
    private let about = Kit.work.appendingPathComponent("ollama.json"), log = Kit.work.appendingPathComponent("ollama.log")
    init(_ says: [String: Any]) {
        try! Data(text(says).utf8).write(to: about)
        let process = Process(), pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
        process.arguments = ["-IB", Kit.root.appendingPathComponent("tests/setup/kit/fake_engine.py").path, "--as", "ollama", "--away", "--about", about.path, "--log", log.path]
        (process.standardOutput, process.standardError) = (pipe, FileHandle.nullDevice)
        try! process.run()
        var line = Data()
        while let byte = try? pipe.fileHandleForReading.read(upToCount: 1), let first = byte.first, first != 10 { line += byte }
        let info = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any] ?? [:]
        (port, pid) = (info["port"] as? Int ?? 0, Int32(info["pid"] as? Int ?? 0))
        check(pid > 1, "the stand-in did not start")
        // joined.sh ends it if this program can't.
        try? Data("\(pid)\n".utf8).write(to: files.appendingPathComponent("engine.pid"))
    }
    func say(_ says: [String: Any]) { try! Data(text(says).utf8).write(to: about) }
    var questions: [[String: Any]] {
        ((try? String(contentsOf: log, encoding: .utf8)) ?? "").split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] }
            .filter { $0["path"] as? String == "/v1/chat/completions" }
    }
    func stop() {
        guard pid > 1, kill(pid, SIGTERM) == 0 else { return }
        while kill(pid, 0) == 0 { usleep(2_000) }
        unlink(files.appendingPathComponent("engine.pid").path)
    }
}

/// From a question in the page down to an engine that rests: whatever is long goes out whole, before the first answer and after a pause.
@MainActor func engine(_ capiz: Capiz, _ app: StandIn) async {
    let llama = "llama3.2:3b", ollama = Ollama(["loads": [llama: 65_536]]), other = SetupOther(data: Kit.work.appendingPathComponent("engine"), places: .only(ollama.port), never: .init(hermes: { nil }, app: { nil }, ofProject: { _ in false }))
    defer { ollama.stop() }
    Mac.ports.insert(ollama.port)
    guard let found = await other.search(port: ollama.port).first, found.problem == nil else { return check(false, "the engine was not found") }
    _ = other.take(found, context: nil, SetupState.Uses(chat: "", code: ""))
    let asked = app.events("request").count, before = capiz.store.prefs.model, own = Own(other)
    capiz.omlx.own = own
    _ = capiz.center.setPrefs { $0.model = llama }
    same(await capiz.find(), "ready", "it is there"); same(capiz.omlx.state.models.first.map { [$0.loaded, $0.context == 4_096] }, [false, true], "and its model rests")
    let chat = await capiz.chat(), long = String(repeating: "word ", count: 6_000)
    func size() -> Int { ollama.questions.last?["size"] as? Int ?? 0 }
    let first = await capiz.say(chat, long)
    check(first.end == .done && first.text.hasPrefix("You said: ") && first.text.components(separatedBy: "word").count > 6_000, "a long first question: \(first.end?.rawValue ?? "") \(first.error?.rawValue ?? "")")
    same(ollama.questions.map { $0["most"] as? Int }, [1, 16_384], "one word to wake it, then the question with room for the answer"); check(size() > long.count, "the whole question")
    same(ollama.questions.map { $0["key"] as? String }, ["none", "none"], "no key"); same(first.memory?.max, 65_536, "how much it reads")
    let second = await capiz.say(chat, "And now?"), talk = size()
    check(second.end == .done && ollama.questions.count == 3, "awake it is only asked the question: \(ollama.questions.count)")

    // Five minutes later it has let go of the model.
    ollama.say(["loads": [llama: 65_536], "after": "a pause"])
    same(await capiz.find(), "ready", "after a pause"); same(capiz.omlx.state.models.first?.loaded, false, "it rests again")
    let third = await capiz.say(chat, "And after the pause?")
    check(third.end == .done && size() > talk, "all of the talk goes out again: \(size()) after \(talk), \(third.error?.rawValue ?? "")"); same(ollama.questions.last?["most"] as? Int, 16_384, "with room for the answer")
    // Another program has it with a size of its own, which does not hold for the next question.
    ollama.say(["running": [llama: 131_072], "loads": [llama: 4_096]])
    let count = ollama.questions.count, late = await capiz.say(chat, long)
    same(late.error, .too_long, "what the other program sees does not count"); same(ollama.questions.dropFirst(count).map { $0["most"] as? Int }, [1], "and nothing goes out that would be cut")
    // Not enough memory: with its own words.
    ollama.say(["refuses": [500, "model requires more system memory"]])
    let poor = await capiz.say(chat, "Hello?")
    same([poor.error?.rawValue, poor.detail], ["model_error", "model requires more system memory"], "it can't load it")

    ollama.stop()
    same(await capiz.say(chat, "Are you there?").error, .omlx_off, "it is gone"); same(app.events("request").count, asked, "oMLX heard nothing of all this")
    capiz.omlx.own = nil
    _ = capiz.center.setPrefs { $0.model = before }
    _ = await capiz.find()
}
