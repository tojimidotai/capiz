import Foundation

/// Plays the installed program: a small shell file that starts `fake_engine.py`, as `omlx-cli` starts the real one.
final class Installed: EngineInstalling {
    let offered: SetupRelease? = nil, installed: String? = "1", partBytes = 0
    let file: URL
    var answer: SetupError?
    var asked = 0
    init(_ folder: URL, _ log: URL, _ modes: String) {
        file = folder.appendingPathComponent("omlx cli")            // a space, as in "Application Support"
        become(modes, log)
    }
    func become(_ modes: String, _ log: URL) {
        try! Data("#!/bin/sh\nexec /usr/bin/python3 -IB '\(here)/fake_engine.py' '\(kitFolder)' '\(log.path)' '\(modes)' \"$@\"\n".utf8).write(to: file)
        chmod(file.path, 0o700)
    }
    func install(_ tell: @escaping (SetupProgress) -> Void) async throws {}
    func program() async -> Result<URL, SetupError> { asked += 1; return answer.map { .failure($0) } ?? .success(file) }
    func dropPart() {}
    func remove() async -> Bool { false }
}

/// An engine in a data folder of its own, with everything that is needed to look at it. It is also the `OmlxOwn` of a client.
final class Set_: OmlxOwn {
    let data: URL, log: URL, install: Installed, engine: EngineProcess
    var news = 0
    /// Its port and key were no longer good: how often it had started by then, and whether somebody could still find it.
    var turns: [[Int]] = []
    init(_ modes: String = "", times: EngineProcess.Times = .init(), data given: URL? = nil) {
        data = given ?? newFolder("data with space")
        log = data.appendingPathComponent("engine.jsonl")
        install = Installed(data, log, modes)
        engine = EngineProcess(data: data, install: install, models: data.appendingPathComponent("models.noindex"), times: times)
        engine.onChange = { [weak self] in
            check(Thread.isMainThread, "news on the main thread")
            guard let self else { return }
            self.news += 1
            if self.engine.turn != self.turns.count { self.turns.append([self.starts.count, self.engine.seat == nil ? 0 : 1]) }
        }
    }
    var isChosen = true, isComing = false
    var seat: OmlxSeat? { engine.seat }
    func ready() async -> OmlxSeat? { try? await engine.start().get() }
    func name(of model: String) -> String? { ["mock-eyes": "Eyes 4", "mock-huge": "Huge 4"][model] }

    var folder: URL { data.appendingPathComponent("engine.noindex") }
    var note: URL { folder.appendingPathComponent("run.json") }
    var settings: URL { folder.appendingPathComponent("base/settings.json") }
    var lines: [[String: Any]] { text(log).split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] } }
    var starts: [[String: Any]] { lines.filter { $0["env"] != nil } }
    var pids: [Int32] { starts.compactMap { ($0["pid"] as? Int).map(Int32.init) } }
    /// Path and key of each request but the looks at `/health`, which never may have one.
    var asked: [String] {
        let all = lines.filter { $0["path"] != nil }.map { "\($0["path"]!) \($0["key"]!)" }
        check(!all.contains { $0.hasPrefix("/health") && $0 != "/health none" }, "no key for /health")
        return all.filter { !$0.hasPrefix("/health") }
    }
    /// Nothing of it is left: no process, also not the shell in front, no note, nothing of a chat.
    func gone(_ what: String, line: Int = #line) async {
        await until("\(what): the whole group is gone", line: line) { self.pids.allSatisfy { kill(-$0, 0) != 0 && kill($0, 0) != 0 } }
        for name in ["run.json", "base", "home", "tmp"] { check(!exists(folder.appendingPathComponent(name)), "\(what): \(name) is gone", line: line) }
    }
}

private extension EngineProcess {
    /// As everybody does who only needs it.
    @MainActor func start() async -> Result<OmlxSeat, SetupError> { await start(fresh: false) }
}

@MainActor private func start(_ set: Set_, line: Int = #line) async -> OmlxSeat? {
    switch await set.engine.start() {
    case .success(let seat): return seat
    case .failure(let error): check(false, "no start: \(error.code)", line: line); return nil
    }
}

@MainActor func testLife() async {
    let set = Set_("slow")
    async let one = set.engine.start(), two = set.engine.start()
    var words: [String: Any] = [:]
    await until("its settings, while it starts") {
        words = (try? JSONSerialization.jsonObject(with: Data(text(set.settings).utf8))) as? [String: Any] ?? [:]
        return !words.isEmpty && set.starts.count == 1
    }
    same(mode(set.settings), 0o600, "only for the owner")
    guard case (.success(let seat), .success(let same_)) = await (one, two) else { return check(false, "a start") }
    same(seat, same_, "two that ask at once get the same one"); same(set.pids, [seat.pid], "one process")
    same(await start(set), seat, "it runs already"); same(set.news, 1, "one piece of news")
    check(set.engine.seat == seat && !set.engine.isBroken, "the seat")
    check(seat.port > 1_023 && seat.port != 8_000 && seat.key.count == 64 && seat.key.allSatisfy(\.isHexDigit), "port and key")
    same(set.asked, ["/v1/models none", "/v1/models right"], "first proven that it wants a key, then the key")
    same(getpgid(seat.pid), seat.pid, "a group of its own")

    // What it was started with
    let first = set.starts[0], env = first["env"] as? [String: String] ?? [:], main = (words["auth"] as? [String: Any])?["api_key"] as? String ?? ""
    check(!exists(set.settings), "as soon as it runs no file has the keys any more")
    note(["main": 0]); secrets.append(main); secrets.append(seat.key)
    check(main.count == 64 && main != seat.key, "two keys")
    let given = "\(first["args"]!) \(env)"
    check(!given.contains(main) && !given.contains(seat.key), "no key in the arguments or in the environment")
    same(first["mode"] as? String, "0o600", "settings.json"); same(mode(set.folder), 0o700, "its folder"); same(first["host"] as? String, "127.0.0.1", "where it listens")
    same(first["models"] as? [String], [set.data.appendingPathComponent("models.noindex").path], "the folder of models")
    same(env["HOME"], set.folder.path + "/home", "a home of its own"); same(env["OMLX_BASE_PATH"], set.folder.path + "/base", "a base of its own")
    check(env["OMLX_PORT"] == "\(seat.port)" && env["OMLX_HOST"] == "127.0.0.1" && env["HF_HUB_OFFLINE"] == "1" && env["TRANSFORMERS_OFFLINE"] == "1", "port and offline switches")
    check(first["folder"] as? String == "/" && env["PYTHONSAFEPATH"] == "1", "no .py file that lies around can be loaded: \(first["folder"] ?? "?")")
    let cache = first["cache"] as? [String: Any] ?? [:]
    check(cache["enabled"] as? Bool == true && cache["hot_cache_only"] as? Bool == true, "what it remembers of chats stays in the memory: \(cache)")
    same(cache["hot_cache_max_size"] as? String, SetupLimit.cache(Int(ProcessInfo.processInfo.physicalMemory >> 30)), "as much as this Mac can spare")
    check(env["PYTHONPATH"] == nil && env["OMLX_API_KEY"] == nil && env["CAPIZ_TEST_CANARY"] == nil, "nothing of Capiz's own environment")

    // Chat and Code find it. A key is stored, and the app runs too.
    let app = Server.omlx("--key", canary), store = CodeStore(data: newFolder("store")); check(store.setKey(canary), "a stored key")
    let client = OmlxClient(store: store, places: .init(app: { app.process.processIdentifier }, installed: { true }, standardPort: app.port))
    var states: [CodeOmlx.State] = []
    client.onChange = { note($0.json); states.append($0.state); same($0.own, true, "always as its own") }
    client.own = set
    let found = await client.find(port: nil)
    check(found.state == .ready && found.own == true && found.port == seat.port && found.error == nil, "found: \(found.state)"); same(states, [.searching, .ready], "what the page saw")
    same(found.models.map(\.name), ["Eyes 4", "Huge 4"], "names for people, and only what Capiz loaded itself"); same(store.omlxPort, nil, "its port is not remembered")
    check(await client.ownKey == seat.key && !client.mayHaveKey, "its own key, and not the stored one")
    same(store.withoutKey("a \(seat.key) b \(canary) c"), "a [key] b [key] c", "both keys are taken out of texts")
    _ = await client.load("mock-huge")
    await until("a model is loaded") { client.state.models.last?.loaded == true }
    check(await set.engine.reload(), "looks for models again"); check(!exists(set.settings), "without the file"); same(set.asked.last, "/admin/api/reload main", "with the main key")
    same(await client.find(port: nil).models.filter(\.loaded).count, 0, "then none is loaded")

    // It crashes: again, at the same port and with the same key, because omp got both once.
    kill(seat.pid, SIGKILL)
    await until("it runs again") { set.engine.seat.map { $0.pid != seat.pid } == true }
    let next = set.engine.seat!
    check(next.port == seat.port && next.key == seat.key, "the same port and key"); same(set.starts.last?["kept"] as? [String], [], "what the first one kept of chats was deleted before")
    same(await client.ownKey, nil, "the key only after another look"); same(await client.find(port: nil).state, .ready, "found again"); same(await client.ownKey, seat.key, "then the key")
    check(kill(-seat.pid, 0) != 0, "nothing is left of the first one")

    same(app.requests.count, 0, "the app was never asked"); app.stop()
    await set.engine.stop()
    same(set.engine.seat, nil, "stopped"); same(await client.ownKey, nil, "no key for nobody")
    await set.gone("stopped")
    check(!set.asked.contains { $0.contains("wrong") }, "the stored key never came"); check(set.asked.filter { $0.contains("main") }.count == 1, "the main key only for the administration")
    check(!set.engine.isBroken && set.engine.turn == 0, "not broken, and the old port and key are still good")
    let back = await start(set)
    check(back?.port == seat.port && back?.key == seat.key, "started again: the same port and key")
    await MainActor.run { set.engine.endNow(within: 3) }
    await set.gone("Capiz quits")
    if case .success = await set.engine.start() { check(false, "a start while Capiz quits") }
}

@MainActor func testCrashes() async {
    let set = Set_()
    guard var seat = await start(set) else { return }
    for round in 1...SetupLimit.restarts {
        kill(seat.pid, SIGKILL)
        await until("again, \(round)") { set.engine.seat.map { $0.pid != seat.pid } == true }
        seat = set.engine.seat ?? seat
    }
    check(!set.engine.isBroken, "still tried")
    kill(seat.pid, SIGKILL)
    await until("then it gives up") { set.engine.isBroken }
    same(set.engine.seat, nil, "no seat"); same(set.starts.count, SetupLimit.restarts + 1, "started so often"); same(set.turns.count, 1, "nobody holds its port now")
    await set.gone("given up")
    await pause(2.1)                        // however long ago it was
    if case .success = await set.engine.start() { check(false, "who only looks does not start it") }
    same(set.starts.count, SetupLimit.restarts + 1, "it was not even tried"); check(set.engine.isBroken, "and it stays broken")
    guard case .success(let again) = await set.engine.start(fresh: true) else { return check(false, "a person can start it again") }
    check(!set.engine.isBroken, "then it is well"); same(set.turns.count, 1, "nothing new to hear")
    // The count began anew: it is tried as often as the first time.
    kill(again.pid, SIGKILL)
    await until("again by itself") { set.engine.seat.map { $0.pid != again.pid } == true }
    // After a long quiet time the count begins anew (here: at once).
    let quiet = Set_(times: .init(quiet: 0))
    guard var last = await start(quiet) else { return }
    for _ in 0...SetupLimit.restarts + 1 {
        kill(last.pid, SIGKILL)
        await until("again and again") { quiet.engine.seat.map { $0.pid != last.pid } == true }
        last = quiet.engine.seat ?? last
    }
    check(!quiet.engine.isBroken, "crashes far apart do not add up")
    await set.engine.stop(); await quiet.engine.stop()
    await set.gone("stopped"); await quiet.gone("stopped")
}

@MainActor private func fails(_ set: Set_, _ code: SetupErrorCode, _ what: String, line: Int = #line) async {
    guard case .failure(let error) = await set.engine.start() else { return check(false, "\(what): it started", line: line) }
    same(error.code, code, what, line: line); same(set.engine.seat, nil, "\(what): no seat", line: line)
    await set.gone(what, line: line)
}

@MainActor func testBadOnes() async {
    let open = Set_("open")
    await fails(open, .start_failed, "one that wants no key")
    same(open.asked, ["/v1/models none"], "it never got a key"); same(open.pids.count, 1, "and is not tried again")
    let ends = Set_("ends")
    for _ in 0..<SetupLimit.restarts { await fails(ends, .start_failed, "one that ends at once") }
    check(!ends.engine.isBroken && ends.news == 0, "no news: nothing has changed")
    await fails(ends, .start_failed, "once more"); check(ends.engine.isBroken && ends.news == 1, "then it is broken")
    let silent = Set_("slow", times: .init(health: 0.4))
    await fails(silent, .start_failed, "one that does not answer in time")
    let changed = Set_(); changed.install.answer = SetupError(.bad_file)
    await fails(changed, .bad_file, "a program that was changed"); check(changed.engine.isBroken && changed.pids.isEmpty, "it is not started")
}

/// "Start again", by a person.
@MainActor func testFresh() async {
    let set = Set_(times: .init(stop: 0.5, answer: 1))
    guard let seat = await start(set) else { return }
    guard case .success(let same_) = await set.engine.start(fresh: true) else { return check(false, "a start") }
    same(same_, seat, "one that answers is left alone"); same(set.starts.count, 1, "no second one")
    kill(seat.pid, SIGSTOP)                 // it hangs
    same(await start(set), seat, "who only looks waits for it")
    async let one = set.engine.start(fresh: true)
    await pause(0.7)                        // the second click comes while the first one still ends it, and may not end the new one
    async let two = set.engine.start(fresh: true)
    guard case (.success(let next), .success(let other)) = await (one, two) else { return check(false, "a new one") }
    check(next.pid != seat.pid && next.port == seat.port && next.key == seat.key, "a new one, at the same port"); same(other, next, "two clicks are one"); same(set.starts.count, 2, "one start")
    check(kill(seat.pid, 0) != 0, "the one that hung is gone"); same(set.engine.turn, 0, "its port was never free for others")
    await set.engine.stop(); await set.gone("stopped")
    // One that never gets ready.
    let slow = Set_("never", times: .init(stop: 0.5, answer: 0.5))
    async let first = slow.engine.start()
    await until("it begins") { slow.starts.count == 1 }
    slow.install.become("", slow.log)
    guard case .success(let good) = await slow.engine.start(fresh: true) else { return check(false, "after one that never got ready") }
    if case .success = await first { check(false, "the first one never got ready") }
    same(slow.pids.last, good.pid, "a new one"); same(slow.starts.count, 2, "one start")
    await slow.engine.stop(); await slow.gone("stopped")
}

/// The keys are gone from the disk after the proof, also when it failed and the engine takes its time to end.
@MainActor func testNoFile() async {
    let set = Set_("open+deaf", times: .init(stop: 3))
    async let started = set.engine.start()
    await until("it was asked without a key") { set.asked == ["/v1/models none"] }
    await until("no file") { !exists(set.settings) }
    check(set.pids.allSatisfy { kill($0, 0) == 0 }, "while it still ends")
    if case .success = await started { check(false, "one that wants no key") }
    await set.gone("one that wants no key")
}

@MainActor func testDeaf() async {
    let set = Set_("deaf", times: .init(stop: 0.5))
    guard await start(set) != nil else { return }
    var began = Date()
    await set.engine.stop(); await set.gone("one that does not listen to SIGTERM"); check(Date().timeIntervalSince(began) < 5, "in time")
    guard await start(set) != nil else { return }
    began = Date()
    set.engine.endNow(within: 1.5)
    let took = Date().timeIntervalSince(began)
    check(took > 0.5 && took < 2, "Capiz quits, \(took) s"); await set.gone("one that does not listen, at quit")
}

/// Stopped in the middle of a start.
@MainActor func testStops() async {
    let set = Set_("slow")
    async let started = set.engine.start()
    await until("it begins") { set.starts.count == 1 }
    await set.engine.stop()
    if case .success = await started { check(false, "a start that was stopped") }
    await set.gone("stopped in the middle"); check(set.news == 0 && set.asked.isEmpty, "nobody heard of it")
    async let again = set.engine.start()
    await until("it begins again") { set.starts.count == 2 }
    set.engine.endNow(within: 2)
    if case .success = await again { check(false, "a start while Capiz quits") }
    await set.gone("Capiz quits in the middle")
}

/// This program once more, as a Capiz that is killed.
func playCapiz() -> Never {
    let arguments = CommandLine.arguments, set = Set_(arguments[7], data: URL(fileURLWithPath: arguments[6]))
    Task { @MainActor in
        guard let seat = await start(set) else { exit(1) }
        print("{\"pid\": \(seat.pid)}")
    }
    RunLoop.main.run()
    exit(1)
}

func testCapizCrashes() async {
    await withTaskGroup(of: Void.self) { group in
        for modes in ["", "deaf"] {
            group.addTask {
                let data = newFolder("crash"), capiz = Process(), pipe = Pipe()
                capiz.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
                capiz.arguments = Array(CommandLine.arguments[1...4]) + ["child", data.path, modes]
                capiz.standardOutput = pipe
                try! capiz.run()
                remember(capiz)
                let line = pipe.fileHandleForReading.availableData
                guard let pid = (((try? JSONSerialization.jsonObject(with: line)) as? [String: Any])?["pid"] as? Int).map(Int32.init) else { return check(false, "a second Capiz") }
                check(kill(pid, 0) == 0, "its engine runs")
                kill(capiz.processIdentifier, SIGKILL)
                let began = Date()
                await until("Capiz was killed, its engine is gone") { kill(pid, 0) != 0 && kill(-pid, 0) != 0 }
                let took = Date().timeIntervalSince(began)
                check(modes == "deaf" ? took > 9 && took < 14 : took < 3, "\(modes) after \(took) s")
                check(exists(data.appendingPathComponent("engine.noindex/run.json")), "the note stays for the next start")
            }
        }
    }
}

/// Also the shell in front was killed, so the engine of a crashed Capiz still runs.
@MainActor func testLeft() async {
    func write(_ server: Server, _ started: UInt64, _ data: URL) {
        CodeDisk.folder(data.appendingPathComponent("engine.noindex"))
        check(CodeDisk.write(["pid": Int(server.process.processIdentifier), "started": started], to: data.appendingPathComponent("engine.noindex/run.json")), "a note")
    }
    let old = Server.omlx(), stranger = Server.omlx(), one = newFolder("left"), two = newFolder("stranger")
    guard let began = OmlxClient.started(old.process.processIdentifier), let other = OmlxClient.started(stranger.process.processIdentifier) else { return check(false, "start times") }
    write(old, began, one); write(stranger, other - 1, two)
    // What a crash left, and what a program put there: gone as soon as Capiz runs, also if nobody starts the engine.
    let three = newFolder("crashed").appendingPathComponent("engine.noindex"), planted = ["base/model_settings.json", "base/cache/block", "base/uvicorn.py", "home/.omlx/x.py", "tmp/picture"]
    for folder in [one.appendingPathComponent("engine.noindex"), three] {
        for name in planted {
            try! FileManager.default.createDirectory(at: folder.appendingPathComponent(name).deletingLastPathComponent(), withIntermediateDirectories: true)
            try! Data("of a chat".utf8).write(to: folder.appendingPathComponent(name))
        }
    }
    let idle = Set_(data: three.deletingLastPathComponent())
    await until("all of it is gone") { ["base", "home", "tmp"].allSatisfy { !exists(three.appendingPathComponent($0)) } }
    check(idle.starts.isEmpty, "without a start")
    let first = Set_(data: one), second = Set_(data: two)
    await until("the one that was left is ended") { !old.process.isRunning }
    check(await start(first) != nil, "then a new one"); same(first.starts.last?["kept"] as? [String], [], "and it finds nothing that is not from this start"); same(old.requests.count, 0, "nobody asked the old one")
    check(await start(second) != nil, "a start"); check(stranger.process.isRunning, "another program with the same number stays")
    check(!text(second.note).contains("\(stranger.process.processIdentifier)"), "the note is about the new one")
    await first.engine.stop(); await second.engine.stop(); stranger.stop()
    await first.gone("stopped"); await second.gone("stopped")
}

/// While it was away somebody else took its port.
@MainActor func testPorts() async {
    let set = Set_(), store = CodeStore(data: newFolder("store"))
    let client = OmlxClient(store: store, places: .init(app: { nil }, installed: { false }, standardPort: 1))
    client.own = set
    guard let seat = await start(set) else { return }
    _ = await client.find(port: nil); same(await client.ownKey, seat.key, "found")
    await set.engine.stop()
    let taker = Server.omlx("--port", "\(seat.port)")
    same(taker.port, seat.port, "its port is taken"); same(set.turns, [], "nobody has to hear anything yet")
    guard let next = await start(set) else { return }
    check(next.port != seat.port && next.key != seat.key && next.key.count == 64, "another port and another key"); same(taker.requests.count, 0, "the other program was not asked")
    same(set.turns, [[1, 0]], "who had the old ones heard it before the new one was started")
    check(!set.asked.contains { $0.contains("wrong") }, "the new one takes the new key")
    same(await client.ownKey, nil, "the key only after another look"); same(await client.find(port: nil).port, next.port, "found at the new port"); same(await client.ownKey, next.key, "with the new key")
    same(store.withoutKey("a \(seat.key) b \(next.key) c"), "a [key] b [key] c", "both are taken out of texts")
    check(await set.engine.reload(), "the administration has a key too")
    // The same number and port, but somebody else holds the port: no administration there.
    await set.engine.stop(); taker.stop()
    check(await !set.engine.reload(), "nothing to look for while it does not run")
}

/// Another program listens on the same number, at other addresses: macOS allows that beside 127.0.0.1. Nobody asks the engine anything then, though it
/// answers and is well. "Start again" has to help.
@MainActor func testBeside() async {
    for address in ["::", "0.0.0.0"] {
        let set = Set_(), store = CodeStore(data: newFolder("store"))
        let client = OmlxClient(store: store, places: .init(app: { nil }, installed: { false }, standardPort: 1))
        client.own = set
        guard let seat = await start(set) else { return }
        same(await client.find(port: nil).state, .ready, "found")
        let other = Server(kitFolder + "/../swift/setup/impostor.py", ["\(seat.pid)", address, "\(seat.port)"], ownLog: true)
        same(other.port, seat.port, "the same number at \(address)")
        same(await client.find(port: nil).state, .off, "it is not asked any more"); same(await start(set), seat, "and who only looks changes nothing")
        guard case .success(let next) = await set.engine.start(fresh: true) else { return check(false, "a start beside \(address)") }
        check(next.pid != seat.pid && next.port != seat.port && next.key != seat.key, "a new one, with another port and another key"); same(set.turns.count, 1, "who had the old ones heard it")
        same(await client.find(port: nil).state, .ready, "found again"); same(await client.ownKey, next.key, "with the new key")
        guard case .success(let left) = await set.engine.start(fresh: true) else { return check(false, "a start") }
        same(left, next, "the new one is alone at its port and is left alone")
        check(other.process.isRunning, "the other program goes on"); same(text(other.log), "", "and was asked nothing")
        await set.engine.stop(); other.stop()
        await set.gone("stopped")
    }
}

/// Every key of this run: in no file at all. And the home folder of the test, which stands for that of the owner, is empty.
private var secrets: [String] = []
@MainActor func testSecrets() {
    same(secrets.count, 2, "the keys are known")
    let mark = "91c2-key"                   // the end of the stored key; with letters that are not in the random ones
    var files = 0
    for case let url as URL in FileManager.default.enumerator(at: work, includingPropertiesForKeys: nil)! {
        guard let data = try? Data(contentsOf: url, options: .mappedIfSafe) else { continue }
        files += 1
        check(!secrets.contains { data.range(of: Data($0.utf8)) != nil }, "a key is in \(url.path)")
        if !["omlx.key", "engine"].contains(url.lastPathComponent) { check(data.range(of: Data(mark.utf8)) == nil, "the stored key is in \(url.path)") }
    }
    let said = summary().said
    check(files > 20 && said.count > 20 && !said.contains { line in line.contains(mark) || secrets.contains { line.contains($0) } }, "no key in the log or in a state (\(files) files, \(said.count) lines)")
    let home = URL(fileURLWithPath: CommandLine.arguments[4])
    same((try? FileManager.default.subpathsOfDirectory(atPath: home.path)) ?? ["?"], [], "nothing was written into the home folder")
}
