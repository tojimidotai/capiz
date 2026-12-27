import Foundation

func text(_ value: Any) -> String { String(decoding: (try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed])) ?? Data("?".utf8), as: UTF8.self) }
func read<T>(_ name: String, _ type: T.Type) -> T {
    guard let data = try? Data(contentsOf: contract.appendingPathComponent(name)), let value = (try? JSONSerialization.jsonObject(with: data)) as? T else { print("✗ \(name) can't be read"); exit(1) }
    return value
}

/// Every example is read into its type and written again: both must be the same JSON.
func testContract() {
    let states = read("states.json", [String: Any].self)
    check(states.count >= 19, "the examples are there")
    for (name, value) in states {
        do { same(text(try JSONDecoder().decode(SetupState.self, from: JSONSerialization.data(withJSONObject: value)).json), text(value), name) } catch { check(false, "\(name): \(error)") }
    }
    let commands = read("commands.json", [String: [String: [[String: Any]]]].self)
    same(commands.keys.sorted(), SetupRule.all.keys.sorted(), "every command has examples")
    for (name, bodies) in commands {
        guard let rule = SetupRule.all[name] else { continue }
        for body in bodies["good"] ?? [] { check(rule.accepts(body.merging(["op": name]) { $1 }), "\(name) must take \(text(body))") }
        for body in bodies["bad"] ?? [] { check(!rule.accepts(body), "\(name) must refuse \(text(body))") }
    }
    same(Set(SetupRule.all.filter { !$0.value.click }.keys), ["setup.get", "setup.stop"], "only these need no click")
}

/// Another engine: what the page, Chat and Code get of it. Only the shapes; what is behind them is in ../other.
func testOtherContract() {
    func again<T: CodeShape>(_ type: T.Type, _ value: Any, _ name: String) -> T? {
        do {
            let shape = try JSONDecoder().decode(type, from: JSONSerialization.data(withJSONObject: value))
            same(text(shape.json), text(value), name)
            return shape
        } catch { check(false, "\(name): \(error)"); return nil }
    }
    let examples = read("other.json", [String: [String: Any]].self)
    let found = (examples["look"] ?? [:]).compactMap { again(SetupFound.self, $1, "look, \($0)") }.flatMap(\.found)
    let engines = (examples["omlx"] ?? [:]).compactMapValues { again(CodeOmlx.self, $0, "omlx") }
    let states = read("states.json", [String: Any].self).compactMapValues { again(SetupState.self, $0, "state") }, known = states.compactMapValues(\.other)
    let kinds = Set(CodeOther.Kind.allCases), problems = Set(SetupOtherEngine.Problem.allCases)
    check(Set(found.map(\.kind)) == kinds && Set(engines.values.compactMap(\.other?.kind)) == kinds && Set(known.values.map(\.kind)) == kinds, "every kind has its examples")
    same(Set(found.compactMap(\.problem)).union(known.values.compactMap(\.problem)), problems, "every problem has an example")
    check(!found.contains { $0.problem == .too_small || $0.problem == .off }, "a program that is found is there, and no model is chosen yet")
    for (name, state) in states {
        check(state.use != .other || state.other != nil, "\(name): who answers has a name")
        check(state.use == .other || state.other?.problem == nil, "\(name): one that is not in use is not asked, so it has no problem")
        check(!state.coming || state.use != .other, "\(name): nobody waits while another engine answers")
        same(state.other?.problem == .too_small, state.use == .other && state.other?.context.map { $0 < CodeLimit.leastContext } == true, "\(name): too small for Code")
    }
    for (name, omlx) in engines {
        check(omlx.other != nil && omlx.own == nil, "\(name): the engine is named in every state, and it is never Capiz's own")
        check(omlx.models.allSatisfy { $0.thinking == ["off"] && !$0.loading }, "\(name): no levels of thinking, and Capiz loads nothing there")
    }

    // For oMLX nothing changes: the key is not there at all.
    for omlx in [CodeOmlx(state: .ready, port: 8000), CodeOmlx(state: .off, error: .omlx_off, own: true)] { check((omlx.json as? [String: Any])?.keys.contains("other") == false, "oMLX has no `other`") }
    check(states["app"].map { ($0.json as? [String: Any])?.keys.contains("other") == false } == true, "the state has none either")
    for wrong in [["name": "X", "kind": "openai"], ["name": "X"], ["kind": "ollama"]] {
        check((try? JSONDecoder().decode(CodeOther.self, from: JSONSerialization.data(withJSONObject: wrong))) == nil, "no engine: \(text(wrong))")
    }

    // Whoever knows nothing of another engine has none: neither Capiz's own oMLX nor who looks for one.
    final class Plain: OmlxOwn { var isChosen = false, isComing = false; var seat: OmlxSeat?; func ready() async -> OmlxSeat? { nil }; func name(of model: String) -> String? { nil } }
    let own: OmlxOwn = Plain(), finder: OmlxFinding = FakeOmlx(FakeProcess(FakeModels()))
    check(own.other == nil && finder.other == nil, "none by itself")
}

/// The word `other` is for the page. It is never the choice in setup.json, and `setup.use` does not take it.
@MainActor func testOtherIsNoWordHere() async {
    let rig = Rig("other-word")
    rig.app = true
    let job = "{\"goal\":\"chat\",\"parts\":[\"engine\",\"model\",\"start\"],\"at\":\"engine\",\"state\":\"running\",\"model\":\"\(first)\",\"got\":0,\"size\":0,\"allGot\":0,\"allSize\":0}"
    try! Data("{\"use\":\"other\",\"job\":\(job)}".utf8).write(to: rig.data.appendingPathComponent("setup.json"))
    rig.restart()
    check(rig.job?.state == .stopped && rig.state.use == .app, "the unfinished job is there, and the word counts as no choice")
    await fails(.bad_request, "it has a command of its own") { try await rig.center.use(.other) }
    try? await rig.center.cancel()
    same(rig.kept, "", "and it is not written again")
}

/// Each model on each Mac, in the order of the list: y = fits, s = fits, but slow, n = too big. The formula is that of files.md, D2.
@MainActor func testFits() {
    let table: [Int: String] = [4: "nnnnnnnnnnnnnnnnnnn", 8: "snsnsnnnnnnnnnnnnnn", 16: "yyyyyyynysnnnnnnnnn", 18: "yyyyyyysysnnnnnnnnn", 24: "yyyyyyyyyyynnnnnnnn", 32: "yyyyyyyyyyyysyysnnn",
                                36: "yyyyyyyyyyyyyyyyyns", 48: "yyyyyyyyyyyyyyyyyys", 64: "yyyyyyyyyyyyyyyyyyy", 128: "yyyyyyyyyyyyyyyyyyy"]
    for (memory, letters) in table {        // 4 GB: nothing fits, so each model really has a line in the table of SetupCenter
        let models = onMac(memory)
        same(models.map { String($0.fits == .yes ? "y" : $0.fits == .slow ? "s" : "n") }.joined(), letters, "\(memory) GB")
        same(models.filter(\.start).map(\.id), [memory < 16 ? small : first], "\(memory) GB: the first one")
        same(models.map(\.needs), [8, 16, 8, 16, 8, 16, 16, 24, 16, 24, 24, 32, 36, 32, 32, 36, 36, 48, 48], "what they need")
    }
}

@MainActor func onMac(_ memory: Int) -> [SetupState.Model] {
    let rig = Rig("mac-\(memory)")
    rig.memory = memory
    rig.restart()
    return rig.state.models
}

/// What "Select model" shows first on each Mac: seven that fit, the most downloaded one first. The same rule as `popularModels` in mac-models.mjs. "~": slow.
@MainActor func testSevenForEachMac() {
    let big = "Qwen4 35B, Inkling 2 Mini, Qwen3.8 27B, Gemma 4 E4B, Muse Glimmer 1.5 30B, Qwen3.5 9B, Gemma 4 26B"
    let tightBig = big.replacingOccurrences(of: "Qwen4 35B", with: "Qwen4 35B~")
    let table: [Int: (seven: String, best: String)] = [
        16: ("Gemma 4 E4B, Qwen3.5 9B, Gemma 4 12B~, Qwen2.5 Coder 7B, Gemma 4 E2B, Qwen3-VL 4B, Qwen3 4B", "Gemma 4 E4B"),
        24: ("Gemma 4 E4B, Qwen3.5 9B, Gemma 4 12B, Qwen2.5 Coder 7B, Gemma 4 E2B, gpt-oss 20B, Qwen3-VL 8B", "Gemma 4 12B"),
        32: ("Inkling 2 Mini~, Qwen3.8 27B~, Gemma 4 E4B, Muse Glimmer 1.5 30B, Qwen3.5 9B, Gemma 4 26B, Gemma 4 12B", "Gemma 4 26B"),
        36: (tightBig, "Qwen3.6 35B"), 48: (tightBig, "Qwen3.6 35B"),
        64: (big, "Qwen3.6 35B, finer"), 96: (big, "Qwen3.6 35B, finer"), 128: (big, "Qwen3.6 35B, finer")]
    for (memory, right) in table {
        let models = onMac(memory), seven = models.filter { $0.fits != .no }.sorted { $0.popular < $1.popular }.prefix(7)
        same(seven.count, 7, "\(memory) GB: so many are offered")
        same(seven.map { $0.name + ($0.fits == .slow ? "~" : "") }.joined(separator: ", "), right.seven, "\(memory) GB: which ones")
        same(models.filter(\.best).map(\.name), [right.best], "\(memory) GB: the recommended one")
        check(models.first(where: \.best)?.fits == .yes, "\(memory) GB: and it leaves room for the rest")
        check(models.allSatisfy { $0.rules == nil || !$0.best && !$0.start }, "\(memory) GB: a model with rules of its maker is never the recommended one")
    }
    // On 8 GB only three small ones run, and none of them leaves much room.
    let tight = onMac(8)
    same(tight.filter { $0.fits != .no }.sorted { $0.popular < $1.popular }.map(\.name), ["Gemma 4 E2B", "Qwen3.5 4B", "Qwen3.5 2B"], "8 GB")
    same(tight.filter(\.best).map(\.id), [small], "8 GB: the recommended one")
}

/// Rules that Capiz's own list has to keep, whoever changes it.
@MainActor func testList() {
    let list = SetupCatalog.models
    same(list.map(\.popular).sorted(), Array(1...list.count), "every model has its own place among the most downloaded ones, and none is left out")
    same(Rig("popular").state.models.map(\.popular), list.map(\.popular), "the page gets these numbers")
    // The makers' rules: only these pages, written out here once more, so that no other address gets into the app by a slip.
    let rules = ["Inkling-2-Mini-oQ4e-mtp": "https://thinkingmachines.ai/model-acceptable-use-policy/",
                 "Muse-Glimmer-1.5-30B-MLX-4bit": "https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B/blob/main/USAGE_POLICY.md"]
    same(Dictionary(uniqueKeysWithValues: list.compactMap { one in one.rules.map { (one.id, $0) } }), rules, "whose makers have rules, and where they stand")
    same(Rig("rules").state.models.map(\.rules), list.map(\.rules), "the page gets the address from here")
    same(list.map(\.bytes), list.map(\.bytes).sorted(), "from small to big: `SetupCenter.bestHere` needs that")
    // The disk of a Mac takes "A" and "a" for the same name.
    same(Set(list.map { $0.id.lowercased() }).count, list.count, "no id is there twice; the folder of an unfinished one is named after it")
    same(Set(list.map { $0.repository.lowercased() }).count, list.count, "no two models share a folder")
    same(Set(list.map(\.name)).count, list.count, "a person can tell them apart")
    for model in list {
        let names = model.files.map(\.path)
        check(names.contains("config.json") && names.contains("tokenizer.json") && names.contains { $0.hasSuffix(".safetensors") }, "\(model.id): something is missing")
        check(names.allSatisfy { $0 == "LICENSE" || [".safetensors", ".json", ".jinja", ".txt"].contains(where: $0.hasSuffix) }, "\(model.id): only data, no program: \(names)")
        check(model.files.allSatisfy { $0.sha256.count == 64 && $0.sha256.allSatisfy("0123456789abcdef".contains) }, "\(model.id): a SHA-256 is wrong")
        check(model.context >= 32_768 && !model.about.isEmpty && !model.maker.isEmpty && model.license == "Apache-2.0", "\(model.id): what the page says about it")
    }
}

/// Which one takes over when the model in use is removed: the recommended one for this Mac, else the biggest one that fits.
@MainActor func testTakesOver() async {
    let nine = "Qwen3.5-9B-MLX-4bit", coder = "Qwen3.6-35B-A3B-oQ4e-mtp", finer = "Qwen3.6-35B-A3B-oQ6e-mtp"
    for (memory, here, next) in [(16, [small, first, nine], first), (16, [first, small, nine], nine), (16, [first, small, third], small), (48, [first, coder, finer], coder), (64, [first, coder, finer], finer)] {
        let rig = Rig("takes-over-\(memory)-\(next)")
        rig.memory = memory
        rig.restart()
        await rig.ready(here[0], here[1], here[2])
        try! await rig.center.remove(here[0])
        same(rig.uses, [next, next], "\(memory) GB, \(here)")
    }
}

@MainActor func testAnotherModel() async {
    let rig = Rig("another")
    await rig.ready(first)
    rig.busy = true
    try! rig.center.get(small)
    same(rig.job?.parts, [.model, .start], "an engine is here")
    await until("it waits for the answer") { rig.job?.at == .start }
    await settled()
    check(rig.job?.state == .checking && !calls.contains("process.reload"), "no reload while an answer is written")
    let seat = await rig.center.ready()
    check(!rig.center.isComing && seat != nil, "Chat and Code go on meanwhile")
    rig.busy = false
    await rig.over()
    check(calls.contains("process.reload") && !calls.contains("process.start") && rig.omlx.state.models.count == 2, "then the engine knows it: \(calls)")
    // Somebody needs the engine while the next one is still being loaded: it starts without knowing that one.
    rig.models.gate.isOpen = false
    await rig.process.stop()
    calls = []
    try! rig.center.get(third)
    await until("the model is loaded") { calls.contains("model.get \(third)") }
    _ = await rig.omlx.find(port: nil)
    check(calls.contains("process.start") && rig.omlx.state.models.count == 2, "Chat goes on: \(calls)")
    rig.models.gate.isOpen = true
    await rig.over()
    check(calls.contains("process.reload") && rig.omlx.state.models.count == 3, "it knows it at the end: \(calls)")
}

@MainActor func testRemoveModel() async {
    let rig = Rig("remove")
    await rig.ready(first, small)
    rig.code = "something-else"
    rig.busy = true
    await fails(.in_use, "while an answer is written") { try await rig.center.remove(first) }
    check(rig.asked.isEmpty, "and without a question")
    rig.busy = false
    rig.yes = false
    try! await rig.center.remove(first)
    check(rig.models.isHere(first) && calls.isEmpty, "no is no")
    check(rig.asked.last.map { $0.title == "Remove Gemma 4 E4B?" && $0.message.contains("New chats use it. They will use Gemma 4 E2B then.") } == true, "the question names who uses it: \(rig.asked)")
    rig.yes = true
    rig.whileAsked = { rig.busy = true }
    await fails(.in_use, "an answer began while the question was open") { try await rig.center.remove(first) }
    (rig.busy, rig.whileAsked) = (false, {})
    calls = []
    try! await rig.center.remove(first)
    check(rig.chat == small && rig.code == "something-else" && calls.contains("process.reload"), "Chat takes the other one: \(calls)")
    (rig.chat, rig.code) = (small, small)
    try! await rig.center.remove(small)
    check(rig.chat.isEmpty && rig.code.isEmpty && rig.asked.last?.message.contains("New chats and new sessions of Code use it. They have no model then.") == true, "none is left: \(rig.asked.last!.message)")
    await fails(.bad_request, "not in the list") { try await rig.center.remove("../code") }
    rig.models.gate.isOpen = false
    try! rig.center.get(small)
    await fails(.not_now, "it is being loaded") { try await rig.center.remove(small) }
    // The app is in use, with a model of the same name.
    let app = Rig("remove-app")
    await app.withApp()
    (app.engine.installed, app.models.here, app.chat, app.code) = ("0.8.9", [first, small], first, first)
    try! await app.center.remove(first)
    check(app.uses == [first, first] && !app.models.isHere(first) && app.asked.last.map { !$0.message.contains("use") } == true, "what the app uses stays: \(app.uses) \(app.asked)")
}

@MainActor func testRemoveEngine() async {
    let rig = Rig("remove-engine")
    await rig.ready(first)
    rig.app = true
    rig.busy = true
    await fails(.in_use, "while an answer is written") { try await rig.center.removeEngine() }
    rig.busy = false
    try! await rig.center.removeEngine()
    same(calls.filter { !$0.hasPrefix("chatWaits") }, ["process.stop", "engine.remove", "switched"], "stopped, then removed, and no omp keeps its port")
    check(rig.state.use == .app && rig.models.isHere(first) && rig.kept.isEmpty && rig.asked.count == 1, "the models stay, the app is used")
    let none = await rig.center.ready()
    check(none == nil, "nothing starts any more")
}

@MainActor func testChoice() async {
    let rig = Rig("choice")
    await fails(.not_now, "nothing of Capiz's own is here") { try await rig.center.use(.own) }
    await fails(.not_now, "no app either") { try await rig.center.use(.app) }
    await rig.ready(first)
    rig.restart()
    check(rig.center.isChosen && rig.state.use == .own, "the choice survives a restart")
    let seat = await rig.center.ready()
    check(seat != nil && calls == ["models.check", "process.start"], "and it starts when somebody asks, after a look at the models")
    rig.app = true
    rig.busy = true
    await fails(.in_use, "while an answer is written") { try await rig.center.use(.app) }
    rig.busy = false
    try! await rig.center.use(.app)
    check(!rig.center.isChosen && rig.process.seat == nil && calls.filter { $0 == "switched" }.count == 1 && calls.contains("process.stop"), "the app: the own one stops, and an omp that rests too: \(calls)")
    rig.restart()
    check(rig.state.use == .app && rig.kept.contains("app"), "this choice survives too")
    rig.busy = true
    await fails(.in_use, "a set-up would take the app away from an answer") { try rig.center.start(.chat) }
    rig.busy = false
    try! await rig.center.use(.own)
    await until("it runs again") { rig.process.seat != nil }
    // Something else in the file is no choice.
    try! Data("{\"use\":\"both\"}".utf8).write(to: rig.data.appendingPathComponent("setup.json"))
    rig.restart()
    check(!rig.center.isChosen, "a broken file is no choice")
}

@MainActor func testApp() async {
    let rig = Rig("app")
    rig.app = true
    rig.models.here = [first]
    rig.engine.installed = "0.8.9"
    _ = await rig.omlx.find(port: nil)
    let seat = await rig.center.ready()
    check(!rig.center.isChosen && !rig.center.isComing && seat == nil && calls.isEmpty, "with the app and without a choice nothing starts: \(calls)")
    check(rig.state.use == .app && rig.kept.isEmpty, "as if there were no set-up")
}

/// Plan 7.1: somebody works with the oMLX app and lets Capiz get its own.
@MainActor func testAppWorksOn() async {
    let rig = Rig("app-works-on")
    await rig.withApp()
    rig.models.gate.isOpen = false
    try! rig.center.start(.code)
    same(rig.job?.parts, [.omp, .engine, .model, .start], "all parts, and the change at the end")
    await until("the model") { rig.models.gate.tell != nil }
    rig.models.gate.tell?(SetupProgress(got: 2_100_000_000, size: bytes(first)))
    let found = await rig.omlx.find(port: nil)
    check(found.state == .ready && found.own != true, "the app answers meanwhile")
    check(rig.state.use == .app && !rig.state.coming && !rig.center.isComing && !rig.center.isChosen && rig.job?.got == 2_100_000_000, "the page sees the app and the job")
    check(!rig.kept.contains("\"use\"") && rig.kept.contains("\"goal\":\"code\""), "the file has the job, whose goal says what it wants: \(rig.kept)")
    let none = await rig.center.ready()
    check(none == nil && rig.process.seat == nil && !calls.contains("switched"), "nothing of the own one starts, and no omp ends")
    // Stopped, Capiz opened again: still the app.
    rig.center.stop()
    rig.models.parts[first] = 2_100_000_000
    rig.restart()
    _ = await rig.omlx.find(port: nil)
    check(rig.job?.state == .stopped && rig.state.use == .app && !rig.state.coming && rig.uses == ["app-chat", "app-code"], "a stop and a restart change nothing")
    rig.busy = true
    rig.models.gate.isOpen = true
    try! rig.center.resume()
    await until("it waits for the answer") { rig.process.seat != nil }
    await settled()
    check(rig.job?.at == .start && rig.job?.state == .checking && rig.state.use == .app && rig.omlx.state.own != true && !calls.contains("switched"), "it runs, but the app is answering")
    (rig.busy, rig.tied) = (false, true)
    await settled()
    check(rig.state.use == .app && rig.uses == ["app-chat", "app-code"], "an omp with a plan would end, so it waits for that too")
    calls = []
    rig.tied = false
    await rig.over()
    await settled()
    same(calls, ["switched", "chat = \(first)", "code = \(first)", "omlx.load \(first)", "chatWaits", "engine.dropOlder"], "then the change, in this order")
    check(rig.state.use == .own && rig.omlx.state.own == true && rig.omlx.state.models.map(\.id) == [first], "Capiz's own answers")
    check(rig.keptWhenSet.contains("app-chat") && rig.keptWhenSet.contains("\"use\":\"own\""), "the old models were in the file before the new ones were set: \(rig.keptWhenSet)")
    // And back, also after a restart.
    rig.restart()
    _ = await rig.omlx.find(port: nil)
    try! await rig.center.use(.app)
    check(rig.uses == ["app-chat", "app-code"] && rig.state.use == .app && rig.process.seat == nil && !rig.kept.contains("app-chat"), "the app gets its models back: \(rig.uses) \(rig.kept)")
    try! await rig.center.use(.own)
    check(rig.uses == [first, first], "and the own one its own: \(rig.uses)")
    await until("it answers") { rig.omlx.state.own == true && rig.omlx.state.state == .ready }
    rig.yes = true
    try! await rig.center.removeEngine()
    check(rig.uses == ["app-chat", "app-code"] && rig.state.use == .app, "also when the own one is removed: \(rig.uses)")
}

/// Whatever happens to the job before the change: nothing is different for the app.
@MainActor func testAppStays() async {
    let rig = Rig("app-stays")
    await rig.withApp()
    @MainActor func isAsBefore(_ what: String) async {
        await settled()
        check(rig.state.use == .app && !rig.state.coming && rig.uses == ["app-chat", "app-code"] && rig.process.seat == nil && rig.omlx.state.own != true && !calls.contains("switched")
            && !rig.center.isChosen, "\(what): \(calls)")
    }
    rig.busy = true                                     // an answer of the app is no reason to refuse it
    rig.process.errors = [.start_failed]
    try! rig.center.start(.chat)
    await until("it failed") { rig.job?.state == .failed }
    same(rig.job?.error, .start_failed, "why")
    await isAsBefore("a failed start")
    try! rig.center.resume()
    await until("it runs") { rig.process.seat != nil }
    rig.center.stop()
    await until("it ends again") { rig.process.seat == nil }
    await isAsBefore("a stop in the last part")
    try! rig.center.resume()
    await until("it runs again") { rig.process.seat != nil }
    try! await rig.center.cancel()
    await until("and ends") { rig.process.seat == nil }
    await isAsBefore("given up")
    check(rig.kept.isEmpty && rig.job == nil, "nothing is kept: \(rig.kept)")
    // The app was quit meanwhile, and the person goes on: now nobody else can answer.
    rig.busy = false
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat, model: small)
    await until("the model") { calls.contains("model.get \(small)") }
    rig.center.stop()
    rig.omlx.app = nil
    rig.models.here = []
    await rig.center.lookForApp()
    try! rig.center.resume()
    check(rig.center.isChosen && rig.center.isComing && rig.state.use == .own, "without an app that answers questions wait")
    try! await rig.center.cancel()
    check(rig.uses == ["app-chat", "app-code"] && rig.state.use == .app, "and given up it is the app again: \(rig.uses)")
}

/// The page Models: nobody has looked for the app yet.
@MainActor func testChangeOver() async {
    let rig = Rig("change-over")
    await rig.withApp()
    rig.omlx.state = CodeOmlx(state: .unknown)
    let bridge = SetupBridge(center: rig.center)
    (bridge.takeClick, bridge.readOnly) = ({ true }, { false })
    rig.engine.gate.isOpen = false
    let error: String? = await withCheckedContinuation { done in bridge.handle("setup.start", ["op": "setup.start", "goal": "chat"]) { done.resume(returning: $1) } }
    check(error == nil && rig.state.use == .app && rig.job?.at == .engine, "the app was found before anything was decided")
    await fails(.not_now, "its own can't be chosen before it is here") { try await rig.center.use(.own) }
    rig.engine.gate.isOpen = true
    await rig.over()
    rig.tied = true
    await fails(.in_use, "back to the app would end an omp with a plan") { try await rig.center.use(.app) }
    await fails(.in_use, "and so would removing") { try await rig.center.removeEngine() }
    check(rig.asked.isEmpty && rig.state.use == .own, "nobody was asked")
    calls = []
    try! rig.center.get(small)
    await rig.over()
    check(calls.contains("process.reload"), "but a new model waits only for real work: \(calls)")
}

/// Plan 7.5. `isComing` and the state always say the same.
@MainActor func testComing() async {
    @MainActor func coming(_ rig: Rig) -> Bool { same(rig.state.coming, rig.center.isComing, "one answer"); return rig.center.isComing }
    // oh-my-pi fails, and Chat goes on.
    let rig = Rig("coming")
    await rig.ready(first)
    rig.omp.errors = [.no_checksum]
    try! rig.center.start(.code)
    check(!coming(rig), "only oh-my-pi is missing")
    await until("it failed") { rig.job?.state == .failed }
    let seat = await rig.center.ready()
    check(!coming(rig) && seat != nil, "nor does its failure stop anybody")
    rig.restart()
    let again = await rig.center.ready()
    check(rig.job?.at == .omp && !coming(rig) && again != nil, "also not after a restart")
    // A second model.
    rig.models.gate.isOpen = false
    try! await rig.center.cancel()
    try! rig.center.get(small)
    check(!coming(rig), "a second model")
    // From nothing: until it can answer, without a gap.
    let new = Rig("coming-new")
    var gaps = 0
    try! new.center.start(.chat)
    while new.job != nil {
        if !new.center.isComing, new.process.seat == nil || new.chat.isEmpty { gaps += 1 }
        await Task.yield()
    }
    await new.over()
    check(gaps == 0 && !coming(new), "\(gaps) times nobody would have waited")
    // The only model goes while its job rests.
    let last = Rig("coming-stopped")
    last.models.gate.isOpen = false
    try! last.center.start(.chat)
    await until("the model") { last.models.gate.tell != nil }
    last.center.stop()
    check(coming(last), "stopped before there is a model")
    last.models.here = [small]
    check(!coming(last), "another model can answer")
}

@MainActor func testReady() async {
    let rig = Rig("ready")
    await rig.ready(first)
    await rig.process.stop()
    calls = []
    async let a = rig.center.ready(), b = rig.center.ready(), c = rig.center.ready()
    let seats = await [a, b, c]
    check(seats.allSatisfy { $0?.pid == 42 } && calls == ["process.start"], "one start for all: \(calls)")
}

@MainActor func testBroken() async {
    let rig = Rig("broken")
    await rig.ready(first)
    rig.process.breakDown()
    await until("Chat hears it") { rig.omlx.state.state == .off }
    await settled()
    check(calls.isEmpty && rig.state.engine.broken && !rig.state.engine.running, "it is not started again and again: \(calls)")
    _ = await rig.omlx.find(port: nil)
    check(rig.process.seat == nil && rig.state.engine.broken, "looking is no click")
    try! await rig.center.startEngine()
    check(rig.process.seat != nil && !rig.state.engine.broken && rig.omlx.state.state == .ready, "but on a click")
    await rig.process.stop()
    rig.process.errors = [.bad_file]
    _ = await rig.center.ready()
    await settled()
    check(rig.state.engine.broken, "a changed file is shown as broken")
    try! rig.center.updateEngine()
    await rig.over()
    check(!rig.state.engine.broken && calls.contains("engine.remove"), "and it can be installed again")
    // The same while the app answers: nobody starts the new one yet, but it is no longer called broken.
    rig.app = true
    rig.process.breakDown()
    try! await rig.center.use(.app)
    check(rig.state.engine.broken, "still broken")
    try! rig.center.updateEngine()
    same(rig.job?.parts, [.engine], "nothing to start")
    await rig.over()
    check(!rig.state.engine.broken && rig.process.seat == nil && rig.state.use == .app, "repaired, and the app stays")
}

/// Plan 7.8.
@MainActor func testStartAgain() async {
    let rig = Rig("start-again")
    await fails(.not_now, "nothing is here") { try await rig.center.startEngine() }
    await rig.ready(first)
    rig.process.hangs = true
    try! await rig.center.startEngine()
    same(calls, ["process.stop", "process.start"], "one that hangs is ended first")
    calls = []
    try! await rig.center.startEngine()
    same(calls, [], "one that answers is left alone")
    rig.process.breakDown()
    rig.process.errors = [.bad_file]
    await fails(.bad_file, "it says why") { try await rig.center.startEngine() }
    check(rig.omlx.state.state == .off && rig.omlx.state.own == true, "Chat hears it")
    // A set-up that could not start it goes on by it.
    let job = Rig("start-again-job")
    job.process.errors = [.start_failed]
    try! job.center.start(.chat)
    await until("it failed") { job.job?.state == .failed }
    job.process.breakDown()
    try! job.center.resume()
    await job.over()
    check(job.process.seat != nil, "\"Try again\" also starts one that is broken")
    job.process.errors = [.start_failed, .start_failed]      // Chat looks too, because it hears that a job began
    await job.process.stop()
    try! job.center.start(.chat)
    await until("it failed again") { job.job?.state == .failed }
    try! await job.center.startEngine()
    await job.over()
    same(calls.filter { $0.hasPrefix("omlx.load") }.count, 2, "\"Start again\" ends the job too")
}

/// Plan 7.4: another port and key.
@MainActor func testMoved() async {
    let rig = Rig("moved")
    await rig.ready(first)
    rig.process.seat = nil
    rig.process.move()
    same(calls, ["switched"], "every omp that knows the old ones ends, at once and once")
    rig.app = true
    try! await rig.center.use(.app)
    calls = []
    rig.process.move()
    check(!calls.contains("switched"), "nobody knows them while the app is used")
}

/// Plan 7.6: somebody changed a model since it was loaded.
@MainActor func testSpoiled() async {
    let rig = Rig("spoiled")
    await rig.ready(first)
    rig.restart()                                       // the first start of this run looks again
    rig.models.spoiled = [first]
    let seat = await rig.center.ready()
    check(seat == nil && !calls.contains("process.start"), "with no model left nothing is started: \(calls)")
    check(rig.job?.state == .failed && rig.job?.error == .bad_file && rig.job?.at == .model && rig.job?.goal == .chat && rig.job?.got == bytes(first) - 30_000, "shown as a download that failed")
    check(rig.center.isComing && !rig.shown(first).here && rig.state.used == bytes(first) - 30_000, "it is not offered")
    rig.restart()
    same(rig.job?.got, bytes(first) - 30_000, "what is right stays, because the job names it")
    try! rig.center.resume()
    await rig.over()
    check(rig.models.isHere(first) && rig.process.seat != nil && rig.chat == first, "loaded again")
    // Two were changed, but there is only one job.
    let two = Rig("spoiled-two")
    await two.ready(first, small)
    two.restart()
    two.models.spoiled = [first, small]
    _ = await two.center.ready()
    two.restart()
    check(two.job?.model == first && two.models.got(small) == bytes(small) - 30_000 && !calls.contains("model.dropPart \(small)"), "the right weights of the other one stay too: \(calls)")
    // With another one that is right.
    rig.models.here = [first, small]
    rig.models.spoiled = [small]
    rig.restart()
    let other = await rig.center.ready()
    check(other != nil && rig.job?.goal == .model && rig.job?.model == small && !rig.center.isComing, "nobody waits for it")
    calls = []
    try! await rig.center.cancel()
    rig.models.spoiled = [first]
    try! rig.center.get(third)
    await rig.over()
    same(calls.filter { ["models.check", "process.reload"].contains($0) }, ["models.check", "process.reload"], "also before each new look into the folder")
    check(!rig.models.isHere(first) && rig.process.knows == [third], "and the engine never sees it: \(rig.process.knows)")
    _ = await rig.center.ready()
    calls = []
    await rig.process.stop()
    _ = await rig.center.ready()
    same(calls, ["process.stop", "process.start"], "not before each start")
}

/// Something for Capiz's own oMLX goes on after the owner went back to the app: it ends without the last part.
@MainActor func testAfterApp() async {
    let rig = Rig("after-app")
    await rig.ready(first)
    rig.app = true
    rig.models.gate.isOpen = false
    try! rig.center.get(small)
    same(rig.job?.parts, [.model, .start], "the engine that runs has to look at it")
    await until("the model") { rig.models.gate.tell != nil }
    try! await rig.center.use(.app)
    same(rig.job?.state, .stopped, "stopped by it")
    rig.restart()
    rig.models.gate.isOpen = true
    try! rig.center.resume()
    await until("it ends") { rig.job == nil || rig.job?.state == .failed }
    check(rig.job == nil && rig.models.isHere(small) && rig.state.use == .app && rig.process.seat == nil, "the model is here, and that was all: \(String(describing: rig.job))")
    // The same with a newer engine, also behind a job that has the last part from before.
    for behind in [false, true] {
        try! await rig.center.use(.own)
        await until("it runs") { rig.process.seat != nil }
        (rig.engine.isOlder, rig.engine.gate.isOpen, rig.models.gate.isOpen, calls) = (true, behind, false, [])
        rig.engine.offered!.version = behind ? "0.11.0" : "0.10.0"
        if behind { try! rig.center.get(third) } else { try! rig.center.updateEngine() }
        await until("it loads") { calls.contains(behind ? "model.get \(third)" : "engine.install") }
        try! await rig.center.use(.app)
        (rig.engine.gate.isOpen, rig.models.gate.isOpen) = (true, true)
        if behind { try! rig.center.updateEngine() } else { try! rig.center.resume() }
        same(rig.job?.parts, behind ? [.engine, .model] : [.engine], "without the last part")
        await until("it ends") { rig.job == nil || rig.job?.state == .failed }
        check(rig.job == nil && rig.engine.installed == rig.engine.offered?.version && rig.state.use == .app, "the engine is here: \(String(describing: rig.job))")
    }
}

/// While the last part begins somebody asks something in Chat, with another model.
@MainActor func testChatAsksToo() async {
    let rig = Rig("chat-asks-too")
    rig.omlx.misses = [nil, .busy, .no_model, nil, .no_model]
    try! rig.center.start(.chat)
    await until("it ends") { rig.job == nil || rig.job?.state == .failed }
    check(rig.job == nil && calls.filter { $0 == "omlx.load \(first)" }.count == 6, "it tries again: \(String(describing: rig.job))")
    rig.omlx.misses = Array(repeating: nil, count: 1_000)
    calls = []
    try! rig.center.start(.chat)
    await until("it ends") { rig.job == nil || rig.job?.state == .failed }
    check(rig.job?.error == .start_failed && (5...50).contains(calls.filter { $0 == "omlx.load \(first)" }.count), "but not for ever: \(String(describing: rig.job))")
}

/// "Try now" while the connection is gone, but the change is refused: the job goes on waiting, as its card says.
@MainActor func testRefusedTry() async {
    let rig = Rig("refused-try")
    await rig.withApp()
    rig.models.gate.isOpen = false
    try! rig.center.start(.chat)
    await until("the model") { rig.models.gate.tell != nil }
    rig.models.gate.tell?(SetupProgress(got: 9_000, size: bytes(first), waiting: true))
    (rig.app, rig.omlx.app, rig.tied) = (false, nil, true)
    await rig.center.lookForApp()
    await fails(.in_use, "an omp has a plan") { try rig.center.resume() }
    same(rig.job?.state, .waiting, "it waits as before")
    rig.models.gate.isOpen = true                       // the connection is back
    await until("it goes on by itself") { rig.models.isHere(first) && rig.job?.at == .start }
    rig.tied = false
    await rig.over()
    check(rig.center.isChosen && rig.chat == first, "and to its end")
}

/// The own oMLX gives up while the job waits for an omp of the app.
@MainActor func testGivenUp() async {
    let rig = Rig("given-up")
    await rig.withApp()
    rig.tied = true
    try! rig.center.start(.chat)
    await until("it runs") { rig.process.seat != nil }
    await settled()
    rig.process.breakDown()
    rig.process.errors = [.start_failed]
    calls = []
    rig.tied = false
    await until("it ends") { rig.job == nil || rig.job?.state == .failed }
    await settled()
    check(rig.job?.error == .start_failed && rig.state.use == .app && rig.uses == ["app-chat", "app-code"] && rig.omlx.state.own != true && !calls.contains("switched"),
          "a failure changes nothing for the app: \(calls)")
    rig.tied = true
    try! rig.center.resume()
    await until("it runs again") { rig.process.seat != nil }
    await settled()
    rig.process.breakDown()
    calls = []
    rig.tied = false
    await rig.over()
    let order = calls.filter { ["process.start", "switched"].contains($0) }
    check(order == ["process.start", "switched"] && rig.state.use == .own && rig.omlx.state.state == .ready, "first it runs, then the change: \(order)")
}

/// "Change" on the card, and the model is here already.
@MainActor func testPicked() async {
    let rig = Rig("picked")
    await rig.ready(first, small)
    rig.omp.errors = [.no_checksum]
    try! rig.center.start(.code, model: small)
    same(rig.job?.parts, [.omp, .start], "nothing else is missing")
    await until("it failed") { rig.job?.state == .failed }
    same(rig.uses, [first, first], "not before it is done")
    rig.restart()
    try! rig.center.resume()
    await rig.over()
    same(rig.uses, [first, small], "Code uses it, and Chat its own")
    check(!rig.kept.contains("picked"), "nothing of it is kept: \(rig.kept)")
    try! rig.center.start(.chat)
    await rig.over()
    same(rig.uses, [first, small], "without a model nothing changes")
}

/// A file of the oMLX that is here was changed. The set-up could try again for ever, and only "Install it again" helps: its card comes with `start_failed`.
@MainActor func testSeal() async {
    let rig = Rig("seal")
    (rig.engine.installed, rig.models.here, rig.process.errors) = ("0.8.9", [first], Array(repeating: .bad_file, count: 9))        // Chat looks too
    try! rig.center.start(.chat)
    await until("it failed") { rig.job?.state == .failed }
    check(rig.job?.at == .start && rig.job?.error == .start_failed && rig.state.engine.broken, "not a damaged download: \(String(describing: rig.job))")
    rig.process.errors = []
    try! rig.center.updateEngine()
    await rig.over()
    check(calls.contains("engine.remove") && calls.contains("engine.install") && rig.process.seat != nil, "installed again: \(calls)")
    // A model that somebody changed is one.
    await rig.process.stop()
    rig.restart()
    rig.models.spoiled = [first]
    try! rig.center.start(.code)
    await until("it failed") { rig.job?.state == .failed }
    check(rig.job?.at == .start && rig.job?.error == .bad_file && !rig.process.isBroken, "that one is loaded again: \(String(describing: rig.job))")
}

/// Plan 7.9: a macOS that this Capiz does not know.
@MainActor func testSystem() async {
    let rig = Rig("system")
    await rig.ready(first)
    rig.engine.offered = nil
    rig.restart()
    let seat = await rig.center.ready()
    check(rig.state.mac.problem == .system && seat != nil && rig.state.engine.version == "0.8.9", "the engine that is here is started")
    try! rig.center.get(small)
    await rig.over()
    try! rig.center.start(.code)
    await rig.over()
    check(rig.models.isHere(small) && rig.omp.state.version != nil, "models and oh-my-pi do not need it")
    await fails(.system, "a new engine does") { try rig.center.updateEngine() }
    try! await rig.center.removeEngine()
    check(rig.engine.installed == nil, "it can be removed")
}

/// Plan 7.10: nothing big stays where nobody sees it.
@MainActor func testLeftovers() async {
    let rig = Rig("leftovers")
    await rig.ready(first)
    rig.models.gate.isOpen = false
    try! rig.center.get(small)
    await until("the model") { rig.models.gate.tell != nil }
    rig.models.gate.tell?(SetupProgress(got: 3_000_000_000, size: bytes(small)))
    same(rig.state.used, bytes(first) + 3_000_000_000, "an unfinished part counts")
    await fails(.not_now, "it is being loaded") { try await rig.center.remove(small) }
    rig.center.stop()
    check(rig.shown(small).got == 3_000_000_000 && rig.state.used == bytes(first) + 3_000_000_000, "also when nothing is loaded")
    try! await rig.center.remove(small)
    check(rig.models.got(small) == 0 && rig.job == nil && rig.asked.last?.message == "This frees 3 GB." && !calls.contains("process.reload"), "it can be removed, and its job goes: \(rig.asked)")
    // What no job names, at the next launch.
    rig.models.gate.tell = nil
    try! rig.center.get(small)
    await until("the model") { rig.models.gate.tell != nil }
    rig.center.stop()
    (rig.models.parts[third], rig.engine.partBytes, calls) = (7_000, 9_000, [])
    rig.restart()
    same(calls, ["engine.dropPart"], "a part of the engine, which no page shows")
    check(rig.models.got(small) > 0 && rig.job?.model == small, "that of the job stays")
    check(rig.state.models.contains { $0.id == third && $0.got == 7_000 } && rig.state.used == bytes(first) + rig.models.got(small) + 7_000, "and one of a model too: the page Models shows it")
    try! await rig.center.remove(third)
    check(rig.models.got(third) == 0 && rig.job?.model == small, "and can remove it")
    try! await rig.center.removeEngine()
    check(rig.job == nil && rig.models.got(small) == 0 && rig.models.isHere(first), "without the engine the job goes, with its part")
}

@MainActor func testUpdate() async {
    let rig = Rig("update")
    await rig.ready(first)
    (rig.engine.offered, rig.engine.isOlder) = (SetupRelease(version: "0.10.0", name: "oMLX.dmg", size: engineBytes, sha256: "00"), true)
    check(rig.state.engine.newer, "there is a newer one")
    rig.busy = true
    try! rig.center.updateEngine()
    same(rig.job?.parts, [.engine, .start], "only the engine")
    await until("it waits for the answer") { rig.job?.at == .start }
    check(!rig.center.isComing && rig.process.seat != nil && !calls.contains("engine.remove"), "the old one goes on meanwhile")
    rig.busy = false
    await rig.over()
    check(calls.contains("process.stop") && calls.contains("process.start") && rig.state.engine.version == "0.10.0" && !rig.state.engine.newer, "then the new one: \(calls)")
    await until("the one before goes") { calls.last == "engine.dropOlder" }
    // The same version in another file, for another macOS. It lies in the same folder, so the one that is here goes first.
    (rig.engine.isOlder, calls) = (true, [])
    rig.tied = true
    await fails(.in_use, "removing it would end an omp with a plan") { try rig.center.updateEngine() }
    rig.tied = false
    try! rig.center.updateEngine()
    rig.busy = true
    await settled()
    check(!calls.contains("process.stop") && !calls.contains("engine.remove"), "an answer that began after the click is not cut: \(calls)")
    rig.busy = false
    await rig.over()
    same(calls.filter { ["process.stop", "switched", "engine.remove", "engine.install", "process.start"].contains($0) }, ["process.stop", "switched", "engine.remove", "engine.install", "process.start"], "not at once done, and no omp keeps the port meanwhile")
    // The disk was too full for it, and Capiz was opened again. The one that is here runs by now.
    let late = Rig("update-late")
    await late.ready(first)
    (late.engine.isOlder, late.free) = (true, 0)
    try! late.center.updateEngine()
    await until("it failed") { late.job?.error == .no_space }
    late.free = 200_000_000_000
    late.restart()
    let seat = await late.center.ready()
    check(seat != nil && late.job?.state == .stopped, "Chat goes on with it")
    (late.tied, calls) = (true, [])
    await fails(.in_use, "an omp has a plan, and that can take hours") { try late.center.resume() }
    late.tied = false
    try! late.center.resume()
    late.busy = true                                    // right after the click
    await settled()
    check(late.process.seat != nil && !calls.contains("engine.install"), "nothing is unpacked over it while an answer is written: \(calls)")
    (late.busy, late.tied) = (false, true)
    await settled()
    check(late.process.seat != nil && !calls.contains("engine.install"), "nor while an omp has a plan: \(calls)")
    late.tied = false
    await late.over()
    same(calls.filter { ["process.stop", "switched", "engine.remove", "engine.install", "process.start"].contains($0) }, ["process.stop", "switched", "engine.remove", "engine.install", "process.start"], "it ends first")
    // An unfinished set-up goes on behind a newer engine.
    rig.models.gate.errors = [.gone]
    try! rig.center.start(.chat, model: small)
    await until("it failed") { rig.job?.state == .failed }
    (rig.engine.isOlder, rig.engine.offered!.version, calls) = (true, "0.11.0", [])
    try! rig.center.updateEngine()
    await rig.over()
    check(rig.state.engine.version == "0.11.0" && calls.contains("engine.install") && !calls.contains("engine.remove") && rig.models.isHere(small), "the engine too: \(calls)")
}

@MainActor func testLeft() async {
    let rig = Rig("left")
    var time = 1_000.0
    rig.center.now = { time }
    (rig.engine.installed, rig.models.gate.isOpen) = ("0.8.9", false)
    try! rig.center.start(.chat)
    await until("the model") { rig.models.gate.tell != nil }
    func got(_ bytes: Int, at: Double) -> Int? { time = 1_000 + at; rig.models.gate.tell?(SetupProgress(got: bytes, size: 0)); return rig.job?.left }
    same(got(10_005_000, at: 1), nil, "not after a second")
    same(got(40_005_000, at: 4), nil, "nor after four")
    let left = got(60_005_000, at: 6) ?? 0
    check(abs(left - (bytes(first) - 60_005_000) / 10_000_000) <= 2, "10 MB in a second: \(left)")
    for second in 7...40 { _ = got(60_005_000 + (second - 6) * 1_000_000, at: Double(second)) }
    let slow = rig.job?.left ?? 0
    check(abs(slow - (bytes(first) - rig.job!.got) / 1_000_000) <= 10, "only the last 20 seconds count: \(slow)")
    rig.center.stop()
}

@MainActor func testQuit() async {
    let rig = Rig("quit")
    check(rig.center.leaving() == nil, "nothing to ask")
    rig.engine.gate.isOpen = false
    try! rig.center.start(.chat)
    let own = rig.center.leaving(), code = CodeQuestion(title: "Code is still working on “A”. Quit anyway?", message: "The work stops.", button: "Quit Anyway", kind: "code-quit")
    same(own?.title, "Capiz is still downloading. Quit anyway?", "the question")
    check(SetupCenter.joined(nil, nil) == nil && SetupCenter.joined(code, nil) == code && SetupCenter.joined(nil, own) == own, "one of them")
    let both = SetupCenter.joined(code, own)
    check(both?.title == code.title && both?.message.contains("downloading") == true, "one question for both")
    rig.center.stop()
    check(rig.center.leaving() == nil, "a stopped one needs no question")
}

@MainActor func testBridge() async {
    let rig = Rig("bridge")
    let bridge = SetupBridge(center: rig.center)
    var clicks = 0, readOnly = false
    bridge.takeClick = { clicks > 0 ? { clicks -= 1; return true }() : false }
    bridge.readOnly = { readOnly }
    @MainActor func ask(_ command: String, _ body: [String: Any] = [:]) async -> (state: SetupState?, error: String?) {
        await withCheckedContinuation { done in
            bridge.handlers[command]!(body.merging(["op": command]) { $1 }) { value, error in
                done.resume(returning: (value.flatMap { try? JSONDecoder().decode(SetupState.self, from: JSONSerialization.data(withJSONObject: $0)) }, error))
            }
        }
    }
    same(bridge.handlers.keys.sorted(), SetupRule.all.keys.sorted(), "all commands and no other")
    var answer = await ask("setup.get")
    check(answer.state?.use == SetupUse.none && answer.error == nil, "the state")
    for (command, rule) in SetupRule.all where rule.click {
        let body: [String: Any] = command == "setup.start" ? ["goal": "chat"] : command == "setup.use" ? ["engine": "app"] : command == "setup.other.use" ? ["port": 1234] : command.hasPrefix("setup.model") ? ["model": small] : [:]
        answer = await ask(command, body)
        same(answer.error, "need_click", "\(command) without a click")
    }
    check(calls.isEmpty && rig.kept.isEmpty, "and nothing happened: \(calls)")
    clicks = 9
    for body in [["goal": "engine"], ["goal": "chat", "model": String(repeating: "x", count: 201)], ["goal": "chat", "url": "https://example.com"], ["goal": "chat", "when": Date()]] as [[String: Any]] {
        answer = await ask("setup.start", body)
        same(answer.error, "bad_request", "refused")
    }
    answer = await ask("setup.stop", ["x": String(repeating: "x", count: SetupLimit.request)])
    same(answer.error, "bad_request", "too long")
    same(clicks, 9, "what is refused takes no click")
    answer = await ask("setup.use", ["engine": "app"])
    same(answer.error, "not_now", "a code of the center")
    answer = await ask("setup.other.use", ["port": 1234, "context": 32_768])
    same(answer.error, "not_now", "a port where no search has found anything")
    answer = await ask("setup.other.forget")
    check(answer.error == nil && answer.state?.other == nil && answer.state?.use == SetupUse.none, "nothing to forget is no error")
    check(calls.isEmpty && rig.asked.isEmpty && rig.kept.isEmpty && rig.keptOther.isEmpty, "and nothing happened: \(calls)")
    readOnly = true
    for command in SetupRule.all.keys where command != "setup.get" { answer = await ask(command, ["goal": "chat"]); same(answer.error, "not_now", "\(command) in the read-only test") }
    answer = await ask("setup.get")
    check(answer.state != nil && calls.isEmpty, "only looking is allowed there")
    readOnly = false
    answer = await ask("setup.start", ["goal": "chat"])
    same(answer.state?.job?.at, .engine, "the answer has the job already")
    await rig.over()
}
