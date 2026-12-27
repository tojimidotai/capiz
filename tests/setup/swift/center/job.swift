import Foundation

@MainActor func testChat() async {
    let rig = Rig("chat")
    same(rig.state.use, .none, "nothing is here yet")
    check(rig.kept.isEmpty && !rig.center.isChosen, "without a set-up there is no file and no choice")
    rig.engine.gate.isOpen = false
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat)
    same(rig.job?.parts, [.engine, .model, .start], "the parts of Chat")
    same(rig.job?.model, first, "16 GB begin with this one")
    same(rig.job?.allSize, engineBytes + bytes(first), "all bytes")
    check(rig.center.isChosen && rig.center.isComing && rig.state.use == .own, "chosen and coming")
    check(rig.kept.contains("\"use\":\"own\"") && rig.kept.contains("engine"), "the file knows the job: \(rig.kept)")
    await until("the engine is loaded") { calls.contains("engine.install") }
    same(rig.omlx.state, CodeOmlx(state: .missing, own: true), "Chat hears that it is coming")
    let early = await rig.center.ready()
    check(early == nil, "nothing to start yet")
    await fails(.not_now, "a second job") { try rig.center.start(.code) }
    rig.engine.gate.tell?(SetupProgress(got: 200_000_000, size: engineBytes))
    same(rig.job?.got, 200_000_000, "bytes of the engine")
    rig.engine.gate.isOpen = true
    await until("the model") { rig.job?.at == .model }
    same(rig.state.engine.version, "0.8.9", "the engine is here")
    await until("the model is loaded") { rig.models.gate.tell != nil }
    rig.models.gate.tell?(SetupProgress(got: 2_000_000_000, size: bytes(first)))
    same(rig.job?.allGot, engineBytes + 2_000_000_000, "the engine counts")
    same(rig.shown(first).got, 2_000_000_000, "the list shows it too")
    rig.models.gate.tell?(SetupProgress(got: bytes(first), size: bytes(first), checking: true))
    same(rig.job?.state, .checking, "the file is read")
    calls = []
    rig.models.gate.isOpen = true
    await rig.over()
    await settled()
    same(calls, ["chat = \(first)", "code = \(first)", "models.check", "process.start", "omlx.load \(first)", "chatWaits", "engine.dropOlder"],
         "the end, in this order: the models are set before anybody can ask, and nothing is started before a look at the folder")
    check(rig.center.isChosen && !rig.center.isComing && rig.state.engine.running && rig.state.used == bytes(first), "it runs")
    check(!rig.kept.contains("job") && rig.kept.contains("own"), "only the choice is kept: \(rig.kept)")
    await until("the page knows") { rig.pushed.last?.job == nil && rig.pushed.last?.engine.running == true }
    check(rig.pushed.contains { $0.job?.at == .engine } && zip(rig.pushed, rig.pushed.dropFirst()).allSatisfy { $0 != $1 }, "the page saw it, and nothing twice")
    var info = stat()
    check(stat(rig.data.appendingPathComponent("setup.json").path, &info) == 0 && info.st_mode & 0o777 == 0o600, "setup.json is private")
    check(!logged.contains { $0.contains("seat-key") || $0.contains(first) }, "no key and no name in a log")
}

@MainActor func testCode() async {
    let rig = Rig("code")
    try! rig.center.start(.code, model: small)
    same(rig.job?.parts, [.omp, .engine, .model, .start], "the parts of Code")
    same(rig.job?.at, .omp, "omp first")
    same(rig.job?.allSize, ompBytes + engineBytes + bytes(small), "all bytes")
    await rig.over()
    await settled()
    same(calls.filter { !$0.hasPrefix("chatWaits") && $0 != "switched" }, ["omp.download", "engine.install", "model.get \(small)", "chat = \(small)", "code = \(small)", "models.check", "process.start", "omlx.load \(small)", "engine.dropOlder"], "one after the other")
    check(rig.state.omp && rig.shown(small).here, "all of it is here")
}

@MainActor func testSkips() async {
    let rig = Rig("skips")
    await rig.ready(first)
    try! rig.center.start(.code)
    same(rig.job?.parts, [.omp, .start], "only omp was missing")
    await rig.over()
    same(calls.filter { !$0.hasPrefix("chatWaits") && $0 != "switched" }, ["omp.download", "omlx.load \(first)"], "nothing twice, and the engine that runs is left alone")
    let bare = Rig("skips-more")
    (bare.engine.installed, bare.models.here, calls) = ("0.8.9", [first], [])
    try! bare.center.start(.chat)
    same(bare.job?.parts, [.start], "nothing to load")
    await bare.over()
    check(!calls.contains { $0.contains("install") || $0.contains("get") }, "nothing was loaded: \(calls)")
}

@MainActor func testSpace() async {
    let rig = Rig("space")
    let need = engineBytes + bytes(first) + EngineInstall.unpacked + SetupLimit.air
    rig.free = need - 1
    try! rig.center.start(.chat)
    await until("it failed") { rig.job?.state == .failed }
    same(rig.job?.error, .no_space, "why")
    same(rig.job?.at, .engine, "before the first part")
    check(!calls.contains("engine.install") && rig.center.isComing, "nothing was loaded, and Chat still waits")
    rig.free = need
    try! rig.center.resume()
    await rig.over()
    check(rig.models.here == [first], "with space it goes on")
}

@MainActor func testOffline() async {
    let rig = Rig("offline")
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat)
    await until("the model") { rig.models.gate.tell != nil }
    rig.models.gate.tell?(SetupProgress(got: 9_000, size: bytes(first), waiting: true))
    same(rig.job?.state, .waiting, "no connection")
    same(rig.job?.error, .offline, "and why")
    rig.models.gate.tell?(SetupProgress(got: 9_000, size: bytes(first)))
    same(rig.job?.state, .waiting, "a new try is no news yet")
    rig.models.gate.tell?(SetupProgress(got: 9_001, size: bytes(first)))
    check(rig.job?.state == .running && rig.job?.error == nil, "it is back")
    rig.models.gate.tell?(SetupProgress(got: 9_001, size: bytes(first), waiting: true))
    calls = []
    try! rig.center.resume()
    same(rig.job?.state, .running, "\"Try now\" is seen at once")
    await until("a new try") { calls.contains("model.get \(first)") }
    rig.models.gate.isOpen = true
    await rig.over()

    // omp does not wait by itself, so the job does.
    let code = Rig("offline-omp")
    code.omp.errors = [.offline]
    calls = []
    try! code.center.start(.code)
    await until("it waits") { code.job?.state == .waiting }
    same(code.job?.at, .omp, "for omp")
    let began = Date()
    code.center.road.set(false)
    code.center.road.set(true)
    await code.over()
    check(Date().timeIntervalSince(began) < 1.5 && calls.filter { $0 == "omp.download" }.count == 2, "at once when the connection is back")
    let broken = Rig("omp-failed")
    broken.omp.errors = [.no_checksum]
    try! broken.center.start(.code)
    await until("it failed") { broken.job?.state == .failed }
    same(broken.job?.error, .omp_failed, "every other reason stands in Code")
}

@MainActor func testStop() async {
    let rig = Rig("stop")
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat)
    await until("the model") { rig.models.gate.tell != nil }
    rig.models.gate.tell?(SetupProgress(got: 3_000_000, size: bytes(first)))
    rig.center.stop()
    check(rig.job?.state == .stopped && rig.job?.got == 3_000_000 && rig.job?.left == nil, "stopped at once, and it is kept")
    rig.models.gate.tell?(SetupProgress(got: 4_000_000, size: bytes(first)))
    same(rig.job?.got, 3_000_000, "what comes late changes nothing")
    rig.models.parts[first] = 3_500_000
    calls = []
    rig.restart()
    await settled()
    check(calls.isEmpty, "after a restart nothing goes on by itself: \(calls)")
    check(rig.job?.state == .stopped && rig.job?.at == .model && rig.job?.got == 3_500_000 && rig.job?.parts == [.engine, .model, .start], "the job is there: \(String(describing: rig.job))")
    same(rig.job?.allGot, engineBytes + 3_500_000, "with the engine that is here")
    let none = await rig.center.ready()
    check(rig.center.isComing && none == nil && calls.isEmpty, "Chat waits, and nothing starts")
    rig.models.gate.isOpen = true
    try! rig.center.resume()
    await rig.over()
    check(!calls.contains("engine.install") && calls.contains("model.get \(first)"), "only what was missing: \(calls)")

    // Capiz is closed in the middle of it.
    let cut = Rig("cut")
    cut.engine.gate.isOpen = false
    try! cut.center.start(.chat)
    await until("the engine is loaded") { calls.contains("engine.install") }
    cut.center.endAll()
    check(calls.last == "process.endNow 3", "the engine ends with Capiz")
    cut.restart()
    same(cut.job?.state, .stopped, "a job that ran is stopped")
}

@MainActor func testFailedStart() async {
    let rig = Rig("failed")
    rig.process.errors = [.start_failed]
    try! rig.center.start(.chat)
    await until("it failed") { rig.job?.state == .failed }
    check(rig.job?.error == .start_failed && rig.job?.at == .start && !rig.center.isComing && !rig.state.coming, "at the start, and nobody waits any more")
    await settled()
    same(calls.filter { $0 == "process.start" }.count, 1, "who only looks does not start it again")
    rig.omlx.loadError = .no_memory
    try! rig.center.resume()
    await until("it failed again") { rig.job?.state == .failed }
    same(rig.job?.error, .no_memory, "the model does not fit now")
    check(!rig.center.isComing && rig.process.seat != nil, "it runs, so nobody waits for it")
    rig.omlx.loadError = nil
    calls = []
    try! rig.center.updateEngine()                      // "Install it again"
    same(rig.job?.goal, .chat, "it stays the set-up of Chat")
    await rig.over()
    let order = calls.filter { ["process.stop", "engine.remove", "engine.install", "process.start"].contains($0) }
    same(order, ["process.stop", "engine.remove", "engine.install", "process.start"], "the bad one goes first")
}

@MainActor func testCancel() async {
    let rig = Rig("cancel")
    rig.app = true
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat)
    await until("the model") { rig.models.gate.tell != nil }
    calls = []
    try! await rig.center.cancel()
    check(rig.job == nil && calls.contains("model.dropPart \(first)") && calls.contains("engine.dropPart"), "what is unfinished goes: \(calls)")
    check(rig.engine.installed != nil && rig.state.use == .app && !rig.center.isChosen, "the engine stays, and the choice goes back to the app")
    check(rig.kept.isEmpty, "nothing is left to keep: \(rig.kept)")
    check(calls.last == "chatWaits", "the questions look again: \(calls)")
    let good = Rig("cancel-good")
    await good.ready(first)
    good.models.gate.isOpen = false
    try! good.center.get(small)
    try! await good.center.cancel()
    check(good.center.isChosen && good.job == nil && good.process.seat != nil, "with an engine and a model Capiz's own stays")
}

@MainActor func testPrefs() async {
    let rig = Rig("prefs")
    (rig.chat, rig.code) = ("only-in-the-app", "also-only-in-the-app")
    try! rig.center.start(.chat)
    await rig.over()
    same(rig.chat, first, "the model of this goal is not here, so it changes")
    same(rig.code, first, "the other one can't answer any more either")
    // Another model for Code, asked for by name.
    rig.code = first
    try! rig.center.start(.code, model: small)
    await rig.over()
    check(rig.chat == first && rig.code == small, "Code takes the model that was got for it, Chat keeps its own")
    calls = []
    rig.models.here.insert(small)
    try! rig.center.get(third)
    await rig.over()
    check(!calls.contains { $0.contains(" = ") || $0.contains("omlx.load") }, "one more model changes no choice: \(calls)")
}

@MainActor func testReplace() async {
    let rig = Rig("replace")
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat)
    await until("the model") { rig.models.gate.tell != nil }
    rig.center.stop()
    rig.models.gate.isOpen = true
    calls = []
    try! rig.center.get(small)
    same(rig.job?.goal, .chat, "it is still the set-up of Chat")
    await rig.over()
    check(calls.contains("model.dropPart \(first)") && rig.chat == small, "the smaller one, and the rest of the big one goes: \(calls)")
    await fails(.no_memory, "too big for this Mac") { try rig.center.get("Qwen3.6-35B-A3B-oQ4e-mtp") }
    await fails(.bad_request, "not in the list") { try rig.center.start(.chat, model: "somebody/else") }
    rig.engine.offered = nil
    rig.engine.installed = nil
    await fails(.system, "this macOS can't") { try rig.center.start(.chat) }
    same(rig.state.mac.problem, .system, "and the state says so")
}
