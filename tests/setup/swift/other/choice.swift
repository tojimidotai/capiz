import Foundation

/// The setup.json of commit e376547, before there were other engines. It is read as a whole: one word that it does not know, and all of it is gone.
private struct OldKept: Decodable {
    enum Use: String, Decodable { case none, own, app }
    struct Job: Decodable {
        enum Goal: String, Decodable { case chat, code, model, engine }
        enum Part: String, Decodable { case omp, engine, model, start }
        enum State: String, Decodable { case running, checking, waiting, stopped, failed }
        var goal: Goal, parts: [Part], at: Part, state: State, model: String?, got: Int, size: Int, allGot: Int, allSize: Int
    }
    struct Uses: Decodable { var chat: String; var code: String }
    var use: Use?, job: Job?, before: Uses?, picked: Bool?
}
private func old(_ rig: Rig) -> OldKept? { try? JSONDecoder().decode(OldKept.self, from: Data(rig.kept.utf8)) }

/// A Capiz beside another engine, with the oMLX app or without it.
@MainActor private func capiz(_ name: String, _ engines: Away..., app: Bool = true) async -> Rig {
    let rig = Rig(name)
    rig.otherPorts = engines.map(\.port)
    rig.restart()
    if app { await rig.withApp() }
    return rig
}
@MainActor private func take(_ rig: Rig, _ port: Int, context: Int? = nil) async throws {
    _ = await rig.center.lookForOthers(port)
    try await rig.center.useOther(port, context: context)
}
@MainActor private func answers(_ rig: Rig, line: Int = #line) async { await until("the other one answers", line: line) { rig.omlx.state.state == .ready && rig.omlx.state.other != nil } }

/// engines.json: what is in it, and what counts as none.
@MainActor func testFile() async {
    let one = Away.at("one/ollama"), rig = await capiz("file", one)
    try! await take(rig, one.port)
    let file = rig.data.appendingPathComponent("engines.json")
    same(mode(file), 0o600, "private")
    let kept = (try? JSONSerialization.jsonObject(with: Data(rig.keptOther.utf8))) as? [String: Any] ?? [:]
    same(kept.keys.sorted(), ["chat", "code", "kind", "on", "port", "program", "v"], "what is kept, and no process number for a real program")
    check(kept["program"] as? String == engines.appendingPathComponent("one/ollama").path || (kept["program"] as? String)?.hasSuffix("/engines/one/ollama") == true, "its path: \(kept)")
    rig.restart()
    check(rig.state.use == .other && rig.state.other?.name == "Ollama" && rig.center.other != nil, "Capiz was started again: still in use")
    // Own or app in setup.json wins: an older Capiz may have written it.
    for word in ["own", "app"] {
        try! Data("{\"use\":\"\(word)\"}".utf8).write(to: rig.data.appendingPathComponent("setup.json"))
        rig.restart()
        check(rig.state.use.rawValue == word && rig.center.other == nil && rig.state.other?.name == "Ollama" && rig.state.other?.problem == nil, "\(word) wins, the other one is only known")
        unlink(rig.data.appendingPathComponent("setup.json").path)
        rig.restart()
        check(rig.center.other == nil, "and that is written down")
        try! Data(JSONSerialization.data(withJSONObject: kept.merging(["on": true]) { $1 })).write(to: file)
    }
    rig.restart()
    check(rig.center.other != nil, "the file is good")
    let good = try! JSONSerialization.data(withJSONObject: kept)
    for (what, data) in [("nothing in it", Data()), ("no JSON", Data("{\"v\":1".utf8)), ("too big", Data(repeating: 32, count: 70_000) + good), ("a list", Data("[]".utf8))]
        + [["kind": "openai"], ["port": 0], ["port": 70_000], ["port": "11434"], ["program": "ollama"], ["program": 7], ["on": 2], ["v": 2], ["context": 5], ["context": "x"], ["chat": String(repeating: "x", count: 301)]].map({ change in
            ("\(change)", try! JSONSerialization.data(withJSONObject: kept.merging(change as [String: Any]) { $1 })) }) {
        try! data.write(to: file)
        rig.restart()
        check(rig.state.other == nil && rig.center.other == nil && rig.state.use == .app, "\(what) counts as none")
    }
    // Behind a link nothing is read.
    unlink(file.path)
    let elsewhere = rig.data.appendingPathComponent("elsewhere.json")
    try! good.write(to: elsewhere)
    symlink(elsewhere.path, file.path)
    rig.restart()
    check(rig.state.other == nil, "a link counts as none")
    one.stop()
}

/// An older Capiz opens the same folder: it reads its own file as ever and finds the unfinished download.
@MainActor func testOldFile() async {
    let one = Away.at("one/ollama"), rig = await capiz("old-file", one)
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat, model: small)
    await until("the model") { rig.models.gate.tell != nil }
    try! await take(rig, one.port)
    let kept = old(rig)
    check(!rig.kept.contains("other") && !rig.kept.isEmpty, "the word is not in setup.json: \(rig.kept)")
    check(kept != nil && kept?.use == nil && kept?.job?.model == small && kept?.job?.state == .stopped && kept?.before?.chat == "app-chat", "the older one reads it, with the job and the models of the app")
    rig.restart()
    check(rig.state.use == .other && rig.job?.model == small && rig.job?.state == .stopped, "and so does this one")
    rig.center.stop(); try? await rig.center.cancel(); one.stop()
}

/// An older Capiz on the same data knows nothing of the other one and gives Chat and Code models of oMLX. The next start of this one takes the right ones back.
@MainActor func testOlderCapiz() async {
    let one = Away.at("one/ollama"), rig = await capiz("older", one)
    try! await take(rig, one.port)
    (rig.chat, rig.code) = ("llama3.2:3b", "llama3.2:3b"); rig.center.chose()
    check(rig.keptOther.contains("\"chat\":\"llama3.2:3b\"") && rig.keptOther.contains("\"code\":\"llama3.2:3b\"") && rig.keptOther.contains("\"on\":true"), "written down at once: \(rig.keptOther)")
    rig.restart(); calls = []; rig.center.takeModels()
    check(calls.isEmpty && rig.uses == ["llama3.2:3b", "llama3.2:3b"], "nothing to do after a normal start: \(calls)")
    (rig.chat, rig.code) = ("app-chat", "app-code")     // the older one, while this one was closed
    rig.restart(); rig.center.takeModels()
    check(rig.uses == ["llama3.2:3b", "llama3.2:3b"] && rig.state.use == .other, "its own models again: \(rig.uses)")
    // While something else answers, its file keeps what it had.
    try! await rig.center.use(.app)
    let file = rig.keptOther
    rig.chat = "app-other"; rig.center.chose()
    same(rig.keptOther, file, "a model of the app is none of its business")
    rig.restart(); rig.center.takeModels()
    same(rig.uses, ["app-other", "app-code"], "nor does its file say anything about the app")
    one.stop()
}

/// The set-up of Capiz's own oMLX begins while the other engine is closed, and it is given up: the other one is in use again, with its models.
@MainActor func testGivenUp() async {
    for (name, restarts) in [("given-up", false), ("given-up-later", true)] {
        let one = Away.at("one/ollama"), rig = await capiz(name, one)
        try! await take(rig, one.port)
        (rig.chat, rig.code) = ("llama3.2:3b", "llama3.2:3b"); rig.center.chose()
        one.stop(); await until("it is off") { rig.omlx.state.state == .off }
        rig.models.gate.isOpen = false
        try! rig.center.start(.chat, model: small)
        await until("the model") { rig.models.gate.tell != nil }
        check(rig.state.use == .own && rig.state.coming && old(rig)?.use == .own && old(rig)?.job?.model == small, "the set-up is what counts now, also for an older Capiz")
        (rig.chat, rig.code) = (small, small)               // as the last part does it
        if restarts { rig.restart(); check(rig.state.use == .own && rig.job?.state == .stopped, "Capiz was started again in the middle of it") }
        calls = []
        try! await rig.center.cancel()
        check(rig.state.use == .other && rig.center.other != nil && rig.uses == ["llama3.2:3b", "llama3.2:3b"] && calls.contains("switched"), "\(name): it is in use again, with its models: \(rig.state.use) \(rig.uses)")
        check(rig.keptOther.contains("\"on\":true") && old(rig)?.before?.chat == "app-chat" && !rig.kept.contains("\"other\""), "and so it stands in the files: \(rig.kept)")
        let back = Away.at("one/ollama", port: one.port); _ = await rig.omlx.find(port: nil)
        same(rig.omlx.state.state, .ready, "when it is opened it answers")
        try! await rig.center.use(.app); same(rig.uses, ["app-chat", "app-code"], "and the app has not lost its models"); back.stop()
    }
    // Given up by removing the engine that was here already.
    let one = Away.at("one/ollama"), rig = await capiz("given-up-removed", one)
    try! await take(rig, one.port); rig.chat = "llama3.2:3b"; rig.center.chose(); one.stop(); await until("it is off") { rig.omlx.state.state == .off }
    rig.engine.installed = "0.8.9"; rig.models.gate.isOpen = false
    try! rig.center.start(.chat, model: small); await until("the model there") { rig.models.gate.tell != nil }; rig.center.stop()
    try! await rig.center.removeEngine()
    check(rig.state.use == .other && rig.uses == ["llama3.2:3b", ""] && rig.asked.last?.message.contains("go on with Ollama") == true, "removed: \(rig.state.use) \(rig.uses)")
    // One that was completed is not given up any more.
    let two = Away.at("one/ollama"), done = await capiz("completed", two)
    try! await take(done, two.port); two.stop(); await until("it is off there") { done.omlx.state.state == .off }
    try! done.center.start(.chat, model: small); await done.over()
    check(done.state.use == .own && !done.kept.contains("\"other\""), "complete: \(done.kept)")
    try! await done.center.removeEngine(); same(done.state.use, .app, "its removal leads to the app, as ever")
    // One that was forgotten meanwhile can't come back.
    let three = Away.at("one/ollama", port: two.port)
    try! await take(done, three.port); three.stop(); await until("off again") { done.omlx.state.state == .off }
    done.models.here = []; done.models.gate.isOpen = false
    try! done.center.start(.chat, model: small); try! done.center.forgetOther(); try! await done.center.cancel()
    check(done.state.use == .app && done.state.other == nil, "forgotten meanwhile: \(done.state.use)")
}

/// An update has moved the program: another path, so the person is asked, and it still has its models.
@MainActor func testMoved() async {
    let one = Away.at("one/ollama"), rig = await capiz("moved", one)
    try! await take(rig, one.port)
    (rig.chat, rig.code) = ("llama3.2:3b", "gone:1b"); rig.center.chose()
    one.stop()
    let newer = Away.at("two/ollama", port: one.port)
    await until("it is another file") { _ = Task { await rig.omlx.find(port: nil) }; return rig.state.other?.problem == .changed }
    let count = rig.asked.count
    try! await rig.center.useOther(one.port, context: nil)
    check(rig.asked.count == count + 1 && rig.uses == ["llama3.2:3b", ""], "asked, and with the model that is still there: \(rig.uses)")
    newer.stop()
    // Another name is another program, whatever it says.
    let helper = Away.at("four/helper", port: one.port)
    try! await take(rig, one.port); same(rig.uses, ["", ""], "one with another name has no models yet"); helper.stop()
}

/// Capiz's own oMLX takes seconds to end. In that time nobody may still see its models.
@MainActor func testLeaving() async {
    let one = Away.at("one/ollama"), rig = await capiz("leaving", one)
    _ = await rig.center.lookForOthers(one.port)
    await rig.ready(first)
    rig.process.ends = Gate(); rig.process.ends?.isOpen = false
    let change = Task { @MainActor in try? await rig.center.useOther(one.port, context: nil) }
    await until("it is ending") { rig.process.isEnding }
    await until("the other one is seen before that is over") { rig.omlx.state.other != nil && rig.omlx.state.models.map(\.id) == ["llama3.2:3b"] }
    check(rig.process.seat != nil, "the own one still runs"); rig.process.ends?.isOpen = true; await change.value
    check(rig.process.seat == nil && rig.state.use == .other, "and then it is over"); one.stop()
}

/// From the app to the other one and back: each has its own models.
@MainActor func testChoice() async {
    let one = Away.at("one/ollama"), rig = await capiz("choice", one)
    let found = await rig.center.lookForOthers(nil)
    same(found, SetupFound(found: [SetupOtherEngine(port: one.port, name: "Ollama", kind: .ollama, context: 32_768)]), "what the page gets")
    check(calls.isEmpty && rig.keptOther.isEmpty && rig.state.use == .app && rig.state.other == nil, "looking changes nothing: \(calls)")
    await refuses(.not_now, "a port that no search has seen") { try await rig.center.useOther(1, context: nil) }
    (rig.busy) = true
    await refuses(.in_use, "while an answer is written") { try await rig.center.useOther(one.port, context: nil) }
    (rig.busy, rig.tied) = (false, true)
    await refuses(.in_use, "while an omp has a plan") { try await rig.center.useOther(one.port, context: nil) }
    rig.tied = false
    check(rig.asked.isEmpty && calls.isEmpty, "nobody was asked")
    // "No" in the question.
    rig.yes = false
    try! await rig.center.useOther(one.port, context: nil)
    check(rig.asked.count == 1 && calls.isEmpty && rig.keptOther.isEmpty && rig.center.other == nil, "no: nothing has changed, and it is no error")
    rig.yes = true
    try! await rig.center.useOther(one.port, context: nil)
    check(rig.state.use == .other && rig.center.other != nil && !rig.center.isChosen && !rig.state.coming && rig.state.app, "in use")
    same(calls.filter { !$0.hasPrefix("chatWaits") }, ["switched", "chat = ", "code = "], "every omp ends, and no model of the app is left")
    await answers(rig)
    check(rig.state.other == SetupOtherEngine(port: one.port, name: "Ollama", kind: .ollama) && rig.omlx.state.models.map(\.id) == ["llama3.2:3b"], "it answers: \(String(describing: rig.state.other))")
    (rig.chat, rig.code) = ("llama3.2:3b", "llama3.2:3b")
    same(rig.state.other?.context, 32_768, "how much the model of Code reads")
    await refuses(.bad_request, "it has a command of its own") { try await rig.center.use(.other) }

    // Back.
    (rig.busy, calls) = (true, [])
    await refuses(.in_use, "an answer of the other one") { try await rig.center.use(.app) }
    rig.busy = false
    try! await rig.center.use(.app)
    check(rig.uses == ["app-chat", "app-code"] && rig.state.use == .app && rig.center.other == nil && calls.contains("switched"), "the app has its models back: \(rig.uses)")
    check(rig.state.other == SetupOtherEngine(port: one.port, name: "Ollama", kind: .ollama) && rig.keptOther.contains("llama3.2:3b") && !rig.kept.contains("app-chat"), "the other one is known, with its models")
    await until("the app answers") { rig.omlx.state.port == 8000 && rig.omlx.state.other == nil }
    let count = one.asked.count
    _ = await rig.omlx.find(port: nil); await pause(0.05)
    same(one.asked.count, count, "one that is not in use is not asked")
    // And once more, without a search: the menu has only its name. After a restart of Capiz too.
    rig.restart()
    calls = []
    try! await rig.center.useOther(one.port, context: nil)
    check(rig.asked.count == 3 && rig.uses == ["llama3.2:3b", "llama3.2:3b"] && rig.state.use == .other, "asked again, and it has its models: \(rig.uses)")
    // A model that is gone meanwhile is not chosen any more.
    try! await rig.center.use(.app)
    try! Data(rig.keptOther.replacingOccurrences(of: "\"code\":\"llama3.2:3b\"", with: "\"code\":\"gone:1b\"").utf8).write(to: rig.data.appendingPathComponent("engines.json"))
    rig.restart()
    try! await rig.center.useOther(one.port, context: nil)
    same(rig.uses, ["llama3.2:3b", ""], "one that is not there is none")

    // It ends while it is in use: every omp ends, and everybody hears it.
    calls = []
    one.stop()
    await until("it is off") { rig.omlx.state.state == .off }
    check(calls.contains("switched") && rig.state.other?.problem == .off && rig.state.other?.context == nil && rig.state.use == .other, "nobody else takes its place: \(calls)")
    await until("the page has heard") { rig.pushed.last?.other?.problem == .off }
}

/// To Capiz's own oMLX and back.
@MainActor func testOwnAndBack() async {
    let one = Away.at("one/ollama"), rig = await capiz("own-and-back", one)
    rig.engine.installed = "0.8.9"
    rig.models.here = [first]
    try! await take(rig, one.port)
    (rig.chat, rig.code) = ("llama3.2:3b", "")
    calls = []
    try! await rig.center.use(.own)
    check(rig.state.use == .own && rig.center.isChosen && rig.center.other == nil && rig.uses == [first, first], "Capiz's own, with its models: \(rig.uses)")
    check(old(rig)?.use == .own && old(rig)?.before?.chat == "app-chat", "the models of the app are still kept, and not those of the other one: \(rig.kept)")
    same(calls.filter { $0 == "switched" }.count, 1, "every omp ends once")
    await until("it runs") { rig.process.seat != nil }
    try! await rig.center.useOther(one.port, context: nil)
    check(rig.process.seat == nil && calls.contains("process.stop") && rig.state.use == .other && rig.uses == ["llama3.2:3b", ""], "and back: the own one stops, \(rig.uses)")
    // Its port is not its own way in: Capiz's own oMLX is no other engine.
    try! await rig.center.use(.app)
    same(rig.uses, ["app-chat", "app-code"], "over all of it the app has kept its models")
    one.stop()
}

/// A set-up that begins while the other one answers.
@MainActor func testSetUpBeside() async {
    let one = Away.at("one/ollama"), rig = await capiz("beside", one, app: false)
    try! await take(rig, one.port)
    await answers(rig)
    (rig.chat, calls) = ("llama3.2:3b", [])
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat)
    await until("the model") { rig.models.gate.tell != nil }
    check(rig.state.use == .other && !rig.state.coming && !rig.center.isComing && rig.job?.state == .running && !calls.contains("switched"), "it goes on answering, and nobody waits")
    rig.busy = true
    rig.models.gate.isOpen = true
    await until("the own one runs") { rig.process.seat != nil }
    await pause(0.05)
    check(rig.state.use == .other && rig.job?.at == .start, "it waits for the answer that is being written")
    rig.busy = false
    await rig.over()
    check(rig.state.use == .own && rig.uses == [first, first] && calls.contains("switched") && rig.omlx.state.own == true, "then it changes over: \(rig.uses)")
    check(rig.state.other?.name == "Ollama" && rig.keptOther.contains("llama3.2:3b") && rig.keptOther.contains("\"on\":false"), "the other one is known, with its model: \(rig.keptOther)")
    // Without an app there is nothing behind it.
    try! await rig.center.useOther(one.port, context: nil)
    check(rig.state.use == .other && rig.state.uses.chat == "llama3.2:3b", "back to it")
    // One that does not answer is no reason to wait with the change.
    one.stop()
    await until("it is off") { rig.omlx.state.state == .off }
    rig.models.here = []; rig.models.gate.isOpen = false
    try! rig.center.start(.chat, model: small)
    check(rig.state.use == .own && rig.state.coming, "questions wait for the set-up")
    try! await rig.center.cancel()
}

/// Capiz's own window, and what happens while it is open.
@MainActor func testQuestion() async {
    let one = Away.at("one/ollama"), script = Away.plays("lmstudio"), rig = await capiz("question", one, script)
    _ = await rig.center.lookForOthers(one.port)
    _ = await rig.center.lookForOthers(script.port)
    rig.yes = false
    try! await rig.center.useOther(one.port, context: nil); try! await rig.center.useOther(script.port, context: nil)
    let (a, b) = (rig.asked[0], rig.asked[1])
    check(a.title == "Use Ollama for Chat and Code?" && a.message.contains("/engines/one/ollama. It reads what you write") && a.message.contains("up to that program") && a.button == "Use It", "who, where and what it sees: \(a)")
    check(!a.message.contains("LM Link") && !a.message.contains("started again") && b.message.contains("LM Link") && b.message.contains("Python.app") && b.message.contains("started again"), "and what is special about one: \(b)")
    rig.yes = true
    // Something begins, or something is exchanged, while the question is open.
    calls = []
    rig.whileAsked = { rig.busy = true }
    await refuses(.in_use, "an answer has begun") { try await rig.center.useOther(one.port, context: nil) }
    rig.busy = false
    var thief: Away?
    rig.whileAsked = { one.stop(); thief = Away.at("two/ollama", port: one.port) }
    await refuses(.not_now, "another program has its port now") { try await rig.center.useOther(one.port, context: nil) }
    check(calls.isEmpty && rig.state.use == .app && rig.keptOther.isEmpty && thief?.asked == [], "nothing was taken, and the new one was asked nothing: \(calls)")
    rig.whileAsked = {}
    await refuses(.not_now, "nor is it what the search saw") { try await rig.center.useOther(one.port, context: nil) }
    same(rig.asked.count, 4, "so nobody is asked")
    thief?.stop(); script.stop()
}

/// From one other engine to the next: only one is known.
@MainActor func testNextOne() async {
    let one = Away.at("one/ollama"), bare = Away.plays("bare"), rig = await capiz("next", one, bare)
    try! await take(rig, one.port)
    await answers(rig)
    (rig.chat, rig.code, calls) = ("llama3.2:3b", "llama3.2:3b", [])
    try! await take(rig, bare.port, context: 40_000)
    check(rig.uses == ["", ""] && rig.state.other?.port == bare.port && rig.state.other?.kind == .plain && calls.filter { $0 == "switched" }.count == 1, "its models are others, and every omp ends: \(calls)")
    await until("it answers") { rig.omlx.state.port == bare.port && rig.omlx.state.state == .ready }
    check(rig.state.other?.context == 40_000 && rig.state.other?.problem == nil && !rig.keptOther.contains("llama"), "with the number that was typed")
    // The same one again keeps what is chosen.
    rig.chat = "other"
    try! await take(rig, bare.port)
    check(rig.uses == ["other", ""] && rig.state.other?.context == 40_000, "again: \(rig.uses)")
    // A script that was started again: the page says so, and one click takes it.
    let old = bare.pid
    bare.stop()
    let again = Away.plays("bare", port: bare.port)
    await until("the page hears that it is another one") { _ = Task { await rig.omlx.find(port: nil) }; return rig.state.other?.problem == .changed }
    same(again.asked, [], "it was asked nothing")
    try! await rig.center.useOther(bare.port, context: nil)
    check(old != again.pid && rig.state.other?.problem == nil && rig.uses == ["other", ""], "taken anew, with its model and its number: \(rig.uses)")
    try! await rig.center.use(.app)
    same(rig.uses, ["app-chat", "app-code"], "the app never lost its models")
    one.stop(); again.stop()
}

@MainActor func testForget() async {
    let one = Away.at("one/ollama"), rig = await capiz("forget", one)
    try! await take(rig, one.port)
    rig.chat = "llama3.2:3b"
    rig.busy = true
    await refuses(.in_use, "while it writes an answer") { try rig.center.forgetOther() }
    (rig.busy, calls) = (false, [])
    try! rig.center.forgetOther()
    check(rig.uses == ["app-chat", "app-code"] && rig.state.use == .app && rig.state.other == nil && rig.center.other == nil && rig.keptOther.isEmpty && rig.kept.isEmpty, "as before it came: \(rig.uses) \(rig.kept)")
    check(calls.contains("switched"), "and no omp keeps its port")
    await refuses(.not_now, "it is not known any more, but the search has seen it") { try await rig.center.useOther(1, context: nil) }
    // One that is only known goes without a word, also while the app writes.
    try! await take(rig, one.port); try! await rig.center.use(.app)
    (rig.busy, calls) = (true, [])
    try! rig.center.forgetOther()
    check(rig.state.other == nil && rig.keptOther.isEmpty && rig.state.use == .app && calls.isEmpty, "only forgotten: \(calls)")
    // Nothing else is there: then nobody answers, and its models are not named any more.
    let alone = await capiz("forget-alone", one, app: false)
    try! await take(alone, one.port)
    alone.chat = "llama3.2:3b"
    try! alone.center.forgetOther()
    check(alone.uses == ["", ""] && alone.state.use == SetupUse.none && alone.kept.isEmpty, "nothing: \(alone.uses)")
    one.stop()
}

/// Capiz's own oMLX goes while the other one answers: that is none of its business.
@MainActor func testRemoveOwn() async {
    let one = Away.at("one/ollama"), rig = await capiz("remove-own", one)
    rig.engine.installed = "0.8.9"
    rig.models.here = [first]
    try! await take(rig, one.port)
    (rig.chat, calls) = ("llama3.2:3b", [])
    try! await rig.center.removeEngine()
    check(rig.engine.installed == nil && rig.state.use == .other && rig.uses == ["llama3.2:3b", ""] && !calls.contains("switched"), "it goes on: \(rig.uses) \(calls)")
    check(rig.asked.last?.message.contains("Chat and Code go on with Ollama.") == true, "and the question says so")
    try! await rig.center.use(.app)
    same(rig.uses, ["app-chat", "app-code"], "the models of the app were not lost")
    one.stop()
}

/// The three commands as the page sends them, and what comes back.
@MainActor func testCommands() async {
    let one = Away.at("one/ollama"), rig = await capiz("commands", one), bridge = SetupBridge(center: rig.center)
    var clicks = 0, readOnly = false
    bridge.takeClick = { clicks > 0 ? { clicks -= 1; return true }() : false }
    bridge.readOnly = { readOnly }
    @MainActor func ask(_ command: String, _ body: [String: Any] = [:]) async -> (Any?, String?) {
        await withCheckedContinuation { done in bridge.handlers[command]!(body.merging(["op": command]) { $1 }) { done.resume(returning: ($0, $1)) } }
    }
    func state(_ value: Any?) -> SetupState? { value.flatMap { try? JSONDecoder().decode(SetupState.self, from: JSONSerialization.data(withJSONObject: $0)) } }
    let all: [(String, [String: Any])] = [("setup.other.look", [:]), ("setup.other.use", ["port": one.port]), ("setup.other.forget", [:])]
    for (command, body) in all { same(await ask(command, body).1, "need_click", "\(command) without a click") }
    clicks = 9; readOnly = true
    for (command, body) in all { same(await ask(command, body).1, "not_now", "\(command) in the read-only test") }
    readOnly = false
    for (command, body) in all { for more in ["host": "127.0.0.1", "url": "http://127.0.0.1:1", "path": "/x", "name": "Ollama", "kind": "ollama", "key": "x"] { same(await ask(command, body.merging([more.key: more.value]) { $1 }).1, "bad_request", "\(command) with \(more.key)") } }
    check(clicks == 9 && one.asked.isEmpty && rig.asked.isEmpty && rig.keptOther.isEmpty, "none of that did anything")
    var answer = await ask("setup.other.look")
    same((answer.0 as? NSDictionary), ["found": [["port": one.port, "name": "Ollama", "kind": "ollama", "context": 32_768]]] as NSDictionary, "what was found, and no state")
    answer = await ask("setup.other.use", ["port": one.port, "context": 40_000])
    check(answer.1 == nil && state(answer.0)?.use == .other && state(answer.0)?.other?.name == "Ollama", "the state: \(answer.1 ?? "")")
    await answers(rig)
    (rig.code) = "llama3.2:3b"
    same(state(await ask("setup.get").0)?.other?.context, 32_768, "for one that says it the typed number does not count")
    answer = await ask("setup.other.look", ["port": 1])
    same((answer.0 as? NSDictionary), ["found": [Any]()] as NSDictionary, "nobody there is no error")
    answer = await ask("setup.other.forget")
    check(answer.1 == nil && state(answer.0)?.use == .app && state(answer.0)?.other == nil, "forgotten")
    same(clicks, 5, "one click for each")
    check(!logged.contains { $0.contains(String(one.port)) }, "no value is in the log")
    one.stop()
}

func refuses(_ code: SetupErrorCode, _ what: String, line: Int = #line, _ work: () async throws -> Void) async {
    do { try await work(); check(false, "\(what): no error", line: line) } catch { check((error as? SetupError)?.code == code, "\(what): \(error)", line: line) }
}
