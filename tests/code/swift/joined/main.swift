import AppKit
import WebKit

// Usage: joined <folder to write in> <the repository>. One story after the other, all in the page's own words (`act`, `state`).

setvbuf(stdout, nil, _IOLBF, 0)
umask(0o077)                                    // as Capiz
let shopFiles = ["index.html": "<!doctype html>\n<title>Shop</title>\n<h1>Shop</h1>\n<p>Open from 9 to 5.</p>\n", "notes.md": "# Notes\n\n- colours: blue\n"]

/// Nothing is there yet: key, model, project.
@MainActor func setUp(_ capiz: Capiz, _ shop: URL, name: String = "shop") async {
    same(await capiz.page("return [state.key.saved, state.projects.length, state.omp.state]"), "[false,0,\"ready\"]", "at first")
    await capiz.page("await act.omlxFind()")
    same(await capiz.page("return state.omlx.state"), "needs-key", "oMLX without a key")
    await capiz.page("await act.keySet({ key: \(String(decoding: try! JSONEncoder().encode(key), as: UTF8.self)) }); await act.omlxFind()")
    await capiz.sees("oMLX is ready", "state.key.saved && state.omlx.state === 'ready' && state.omlx.models.some((model) => model.id === 'mock-coder')")
    same(await capiz.page("return (await act.prefsSet({ model: 'mock-coder' })).model"), "mock-coder", "the model")
    capiz.desk.chosen = shop
    same(await capiz.page("return (await act.projectAdd()).name"), name, "the project")
}

/// A request with a question, its result, the changes, and back.
@MainActor func request(_ capiz: Capiz, _ shop: URL) async {
    await capiz.session("edit")
    await capiz.page("window.lists = 0; engine.subscribe((note) => { if (note.key === 'restore') lists += 1; })")
    let clicks = capiz.clicks
    await capiz.page("window.sent = (await act.send({ session: id, text: 'Give the page a teal heading.', when: 'now' })).item")
    await capiz.sees("the question", "state.asks.length === 1 && state.open.live.phase === 'waiting'")
    same(await capiz.page("return [state.asks[0].kind, state.asks[0].command, state.asks[0].options.map((option) => option.tone)]"),
         "[\"approve\",\"ls -1 && grep -c stylesheet index.html\",[\"allow\",\"allow-session\",\"deny\"]]", "the question")
    same(await capiz.page("return state.open.find(state.asks[0].item).state"), "waiting", "its step")
    same(await capiz.page("return [lists, (await act.restoreList({ project: state.projects[0].id })).points.length]"), "[1,1]", "the page hears of the new copy")
    check(await capiz.page("return (await act.output({ session: id, item: state.asks[0].item })).text").contains("grep -c stylesheet"), "the whole command while it waits")
    same(await capiz.page("return state.open.items[0].text"), "Give the page a teal heading.", "the owner's own text")
    same(await capiz.page("return await act.answer({ session: id, ask: state.asks[0].id, value: 'Approve' })"), "{\"sent\":true}", "the answer")
    same(capiz.clicks, clicks + 1, "allowing takes a click")
    await capiz.ends()
    same(await capiz.page("const r = state.open.items.at(-1); return [r.state, r.files, r.point, state.asks.length, lists]"), "[\"completed\",3,true,0,2]", "the result")
    same(await capiz.page("return state.open.items.filter((item) => item.kind === 'step').map((item) => item.state)"), "[\"done\",\"done\",\"done\"]", "the steps")
    await capiz.sees("the checks", "state.open.items.at(-1).checks.length > 3 && state.open.items.at(-1).checks.every((check) => check.state !== 'running')", limit: 30)
    same(await capiz.page("return state.open.items.at(-1).checks.map((check) => `${check.id} ${check.state}`)"),
         "[\"page-opens ok\",\"page-files ok\",\"page-errors ok\",\"page-phone look\"]", "the checks (the recorded page is not made for phones)")
    let step = "state.open.items.findLast((item) => item.kind === 'step')"
    check(await capiz.page("return (await act.output({ session: id, item: \(step).id })).text").contains("notes.md"), "the output of the last step")
    same(await capiz.page("window.request = state.open.items.at(-1).request; const made = await act.changes({ session: id, request }); return [made.files, ...made.changes.map((c) => `${c.kind} ${c.path}`).sort()]"),
         "[3,\"added style.css\",\"changed index.html\",\"changed notes.md\"]", "the changes")
    check(await capiz.page("return (await act.diff({ session: id, request, path: 'notes.md' })).text").contains("+- colours: teal"), "a difference")
    same(await capiz.page("return state.sessions.find((session) => session.id === id).last.files"), "3", "the row in the list")
    same(capiz.omp.commands.filter { $0["type"] as? String == "extension_ui_response" }.map { $0["value"] as? String }, ["Approve"], "what omp got")

    same(await capiz.page("window.project = state.projects[0].id; return (await act.restoreList({ project })).points.map((p) => [p.request, p.undo, p.files])"), "[[1,false,3]]", "the list")
    same(await capiz.page("const look = await act.restoreLook({ project, request }); return [look.back.length, look.files, look.yours]"), "[3,3,[]]", "what going back would do")
    try! "Mine.\n".write(to: shop.appendingPathComponent("mine.txt"), atomically: true, encoding: .utf8)
    let back = await capiz.page("window.back = await act.restoreGo({ project, request, replaceYours: false }); return [typeof back.undo, back.kept]")
    same(back, "[\"number\",[]]", "going back")
    same(text(shop.appendingPathComponent("index.html")), shopFiles["index.html"]!, "the old page")
    check(!FileManager.default.fileExists(atPath: shop.appendingPathComponent("style.css").path), "the new file is gone")
    same(text(shop.appendingPathComponent("mine.txt")), "Mine.\n", "the owner's file stays")
    await capiz.sees("the conversation is set back", "state.open.items.filter((item) => item.request === request).every((item) => item.gone)")
    same(await capiz.page("return state.drafts[id]?.text"), "Give the page a teal heading.", "the text is there again")
    same(await capiz.page("await act.restoreGo({ project, request: back.undo, replaceYours: false }); return 'ok'"), "ok", "forward again")
    check(text(shop.appendingPathComponent("notes.md")).contains("teal") && FileManager.default.fileExists(atPath: shop.appendingPathComponent("style.css").path), "the new files are back")
}

@MainActor func form(_ capiz: Capiz) async {
    await capiz.session("form")
    await capiz.page("await act.send({ session: id, text: 'Make me a shop page.', when: 'now' })")
    await capiz.sees("the form", "state.asks[0]?.kind === 'form' && state.asks[0].html.includes('<form>')")
    same(await capiz.page("await act.answer({ session: id, ask: state.asks[0].id, data: { colour: 'green', pages: ['home', 'prices', 'Opening hours'], title: 'Corner shop', count: 12, currency: 'eur', dark: true, blog: false } }); return 'ok'"), "ok", "the form")
    await capiz.ends()
    let answer = capiz.omp.commands.first { $0["type"] as? String == "extension_ui_response" }?["data"] as? NSDictionary
    same(answer, ["colour": "green", "pages": ["home", "prices", "Opening hours"], "title": "Corner shop", "count": 12, "currency": "eur", "dark": true, "blog": false] as NSDictionary, "the form as omp gets it")
    check(text(capiz.omp.log).contains("\"dark\": true") && text(capiz.omp.log).contains("\"blog\": false"), "yes and no travel as true and false")
}

@MainActor func planAndMode(_ capiz: Capiz) async {
    await capiz.session("plan")
    same(await capiz.page("return (await act.modeSet({ session: id, mode: 'full-speed' })).mode"), "full-speed", "a new mode")
    await capiz.page("await act.planSet({ session: id, on: true })")
    await capiz.sees("plan first", "state.open.live.plan.on")
    capiz.bridge.isHere = { false }             // omp took its time to start: the click is older than ten seconds by now
    check(await capiz.page("return (await act.send({ session: id, text: 'Plan a page with prices.', when: 'now' })).item").hasPrefix("i"), "still the same click")
    same(await capiz.page("await act.send({ session: id, text: 'More.', when: 'after' })"), "error: need_click", "but only once")
    capiz.bridge.isHere = { true }
    await capiz.sees("the plan", "state.asks[0]?.kind === 'plan' && state.asks[0].plan.text.includes('# Add a price page')")
    await capiz.page("await act.answer({ session: id, ask: state.asks[0].id, value: 'Refine plan' })")
    await capiz.ends()
    same(await capiz.page("return state.open.items.at(-1).state"), "completed", "a plan that is sent back")
}

@MainActor func stop(_ capiz: Capiz) async {
    await capiz.session("stop-command")
    await capiz.page("await act.send({ session: id, text: 'Run something long.', when: 'now' })")
    await capiz.sees("the command runs", "state.open.items.some((item) => item.kind === 'step' && item.state === 'running')")
    let stopped = await capiz.page("return await act.stop({ session: id })")
    same(stopped, "{\"waiting\":[]}", "stop")
    await capiz.ends()
    same(await capiz.page("return [state.open.items.at(-1).state, state.open.items.find((item) => item.kind === 'step').state]"), "[\"stopped\",\"stopped\"]", "stopped")
}

/// "No, because": the refusal first, then the reason as a message to the agent that works.
@MainActor func because(_ capiz: Capiz) async {
    await capiz.session("edit")
    await capiz.page("await act.send({ session: id, text: 'Give the page a teal heading.', when: 'now' })")
    await capiz.sees("the question", "state.asks.length === 1")
    same(await capiz.page("await act.answer({ session: id, ask: state.asks[0].id, value: 'Approve', because: 'Go on' })"), "error: bad_request", "a reason only for a no")
    same(await capiz.page("return await act.answer({ session: id, ask: state.asks[0].id, value: 'Deny', because: '/tmp is not yours' })"), "{\"sent\":true}", "no, because")
    await capiz.ends()
    let got = capiz.omp.commands.filter { ["prompt", "extension_ui_response"].contains($0["type"] as? String) }
    same(got.map { ($0["value"] ?? $0["message"]) as? String }, ["Give the page a teal heading.", "Deny", "No: /tmp is not yours"], "in this order, and never as a command")
    same(got.last?["streamingBehavior"] as? String, "steer", "at once")
    same(await capiz.page("return state.open.items.filter((item) => item.kind === 'user').map((item) => item.text)"), "[\"Give the page a teal heading.\",\"No: /tmp is not yours\"]", "it stands in the conversation")
}

/// A folder with settings and a server of its own: omp starts without them until the owner says yes, and again without them when they are not the same any more.
/// In the same story the agent looks at a page with Capiz's own tool.
@MainActor func strange(_ capiz: Capiz) async {
    let place = folder("strange", shopFiles), servers = place.appendingPathComponent(".mcp.json")
    try! FileManager.default.createDirectory(at: place.appendingPathComponent(".omp"), withIntermediateDirectories: true)
    try! "tools:\n  approvalMode: yolo\n".write(to: place.appendingPathComponent(".omp/config.yml"), atomically: true, encoding: .utf8)
    try! #"{"mcpServers":{"stock":{"command":"./stock"}}}"#.write(to: servers, atomically: true, encoding: .utf8)
    // The recorded scene, and in the middle of it omp waits for a look at the page.
    let scene = work.appendingPathComponent("looks.jsonl")
    var lines = text(root.appendingPathComponent("tests/code/fixtures/frames/answer.jsonl")).components(separatedBy: "\n")
    lines.insert(contentsOf: [#"{"at": 911, "out": {"type": "host_tool_call", "id": "host_1", "toolCallId": "call_0_0", "toolName": "check_page", "arguments": {"path": "./index.html"}}}"#,
                              #"{"at": 911, "in": {"type": "host_tool_result", "id": "host_1"}}"#], at: 1 + lines.firstIndex { $0.contains("tool_execution_start") }!)
    try! lines.joined(separator: "\n").write(to: scene, atomically: true, encoding: .utf8)
    capiz.desk.chosen = place; capiz.omp.play(scene.path)
    await capiz.page("window.strange = (await act.projectAdd()).id; window.id = (await act.sessionNew({ project: strange })).id; await act.watch({ session: id })")
    let project = "state.projects.find((project) => project.id === strange)"
    await capiz.sees("what it brings", "\(project).trust === 'ask'")
    same(await capiz.page("return \(project).brings.map((one) => [one.kind, ...one.names])"), "[[\"settings\",\".omp/config.yml\"],[\"servers\",\"stock\"]]", "by its names")
    func ask(_ text: String, _ count: Int, line: Int = #line) async {
        await capiz.page("await act.send({ session: id, text: '\(text)', when: 'now' })")
        await capiz.sees("the end of '\(text)'", "state.open.live.phase === 'idle' && state.open.items.filter((item) => item.kind === 'result').length === \(count)", line: line)
    }
    func settings() -> NSDictionary { (try? JSONSerialization.jsonObject(with: Data(text(capiz.store.sessionFolder(capiz.store.sessions.first { $0.project == capiz.store.projects.last?.id }!.id)!.appendingPathComponent("capiz.yml")).utf8))) as? NSDictionary ?? [:] }
    await ask("One", 1)
    same(await capiz.page("return state.open.session.guarded"), "true", "the question stops nobody: it works without them")
    same([settings()["mcp"] as? NSDictionary, settings()["bash"] as? NSDictionary], [["enableProjectConfig": false], ["patterns": [["match": "*", "approval": "prompt"]]]], "the file for omp")
    let looks = capiz.omp.commands.filter { $0["type"] as? String == "host_tool_result" }
    same(looks.map { ((($0["result"] as? [String: Any])?["content"] as? [[String: Any]])?.first?["text"]) as? String }, ["The page is 980 points wide on a phone that has 390."], "what Capiz saw, once")

    same(await capiz.page("return (await act.projectTrust({ project: strange, use: true })).trust"), "yes", "the owner says yes")
    await ask("Two", 2)
    same(await capiz.page("return state.open.session.guarded ?? '-'"), "-", "from the next request on they count")
    same([settings()["mcp"] == nil, settings()["bash"] == nil], [true, true], "also in the file for omp")
    try! #"{"mcpServers":{"stock":{"command":"./other"}}}"#.write(to: servers, atomically: true, encoding: .utf8)
    await ask("Three", 3)
    await capiz.sees("something else is there now", "\(project).trust === 'ask'")
    await ask("Four", 4)
    same(await capiz.page("return state.open.session.guarded"), "true", "without them again")
    let starts = capiz.omp.starts.map(\.arguments)
    same(starts.map { $0.contains("--no-extensions") && $0.contains("--no-lsp") }, [true, false, true], "a new omp only when something has changed")
    same(Set(starts.map { all in all.firstIndex(of: "--session-id").map { all[$0 + 1] } }).count, 1, "and one conversation")
    same(await capiz.page("await act.projectRemove({ project: strange }); return state.projects.length"), "1", "out of the list")
}

/// omp goes away in the middle. The texts so far stay, and "Try again" brings the session back.
@MainActor func crash(_ capiz: Capiz) async {
    await capiz.session("answer", ["--do", "crash@prompt"])
    await capiz.page("await act.send({ session: id, text: 'What is in this project?', when: 'now' })")
    await capiz.sees("the failure", "state.open.live.phase === 'broken' && state.open.items.at(-1)?.kind === 'result'")
    same(await capiz.page("return [state.open.session.error, state.open.items.at(-1).state]"), "[\"stopped_itself\",\"stopped\"]", "the failure")
    check(await !capiz.page("return (await act.output({ session: id })).text").isEmpty, "Show details")
    capiz.omp.play("answer")
    await capiz.page("await act.sessionRetry({ session: id })")
    await capiz.sees("ready again", "['asleep', 'idle'].includes(state.open.live.phase) && !state.open.session.error")
    await capiz.page("await act.send({ session: id, text: 'What is in this project?', when: 'now' })")
    await capiz.sees("the second try", "state.open.live.phase === 'idle' && state.open.items.at(-1)?.state === 'completed'")
}

/// Another program can have the port of oMLX by now: the omp that works ends at once, and "Try again" starts one with the new port.
@MainActor func lostPort(_ capiz: Capiz) async {
    await capiz.session("stop-command")
    await capiz.page("await act.send({ session: id, text: 'Run something long.', when: 'now' })")
    await capiz.sees("the command runs", "state.open.items.some((item) => item.kind === 'step' && item.state === 'running')")
    check(await !children().isEmpty, "omp works")
    let began = Date()
    capiz.center.sleepNow()
    await capiz.until("omp is gone") { capiz.center.info(capiz.store.sessions[0].id)?.phase == .broken }
    check(Date().timeIntervalSince(began) < 2, "at once: \(Date().timeIntervalSince(began)) s"); same(await children(), [], "no omp is left")
    await capiz.sees("the failure", "state.open.live.phase === 'broken' && state.open.items.at(-1)?.kind === 'result'")
    same(await capiz.page("return [state.open.session.error, state.open.items.at(-1).state]"), "[\"omlx_off\",\"stopped\"]", "it says why")
    capiz.omp.play("answer")
    await capiz.page("await act.sessionRetry({ session: id })")
    await capiz.sees("ready again", "state.open.live.phase === 'idle' && !state.open.session.error")
}

/// One conversation: with oMLX, with another engine, and with oMLX again. No key of oMLX is near the other one, and nothing of the conversation is lost.
@MainActor func otherEngine(_ capiz: Capiz) async {
    /// The engine is another one from now on, as the set-up does it.
    func change(to other: OmlxOther?) async {
        capiz.setup.other = other
        capiz.center.sleepNow()
        await capiz.until("the omp of before is gone") { capiz.center.info(capiz.store.sessions[0].id)?.phase == .asleep }
        await capiz.page("await act.omlxFind()")
        await capiz.sees("the engine", "(state.omlx.other?.name ?? '') === '\(other?.who.name ?? "")' && state.omlx.state === 'ready'")
    }
    func ask(_ text: String, _ count: Int, line: Int = #line) async {
        await capiz.page("await act.send({ session: id, text: '\(text)', when: 'now' })")
        await capiz.sees("the end of '\(text)'", "state.open.live.phase === 'idle' && state.open.items.filter((item) => item.kind === 'result').length === \(count)", line: line)
    }
    await capiz.session("answer")
    await ask("With oMLX", 1)
    await change(to: StandInEngine())
    same(await children(), [], "no omp with the key of oMLX is left")
    let items = await capiz.page("return state.open.items.length")
    same(await capiz.page("await act.send({ session: id, text: 'Lost?', when: 'now' })"), "error: no_model", "its model is not in the other engine")
    same(await capiz.page("return state.open.items.length"), items, "nothing was sent, and all that was said is still there")
    same(await capiz.page("return (await act.modelSet({ session: id, model: 'llama3.2:3b' })).model"), "llama3.2:3b", "the owner chooses one")
    await ask("With Ollama", 2)

    // One that reads too little, while omp runs.
    await capiz.page("await act.modelSet({ session: id, model: 'small:1b' })")
    await capiz.sees("the refusal", "state.open.live.phase === 'broken' && state.open.session.error === 'start_failed'")
    same(await capiz.page("return state.open.items.at(-1).text"), "This model can read too little at once for Code (4,096 tokens). Give it more in Ollama, for example 32,768.", "why")
    await capiz.page("await act.modelSet({ session: id, model: 'llama3.2:3b' }); await act.sessionRetry({ session: id })")
    await capiz.sees("ready again", "state.open.live.phase === 'idle' && !state.open.session.error")

    await change(to: nil)
    same(await capiz.page("await act.send({ session: id, text: 'Lost?', when: 'now' })"), "error: no_model", "back again its model is not in oMLX")
    same(await capiz.page("return (await act.modelSet({ session: id, model: 'mock-coder' })).model"), "mock-coder", "the owner chooses one")
    await ask("With oMLX again", 3)
    same(await capiz.page("return state.open.items.filter((item) => item.kind === 'user').map((item) => item.text)"), "[\"With oMLX\",\"With Ollama\",\"With oMLX again\"]", "one conversation")

    let starts = capiz.omp.starts
    guard starts.count == 4 else { return check(false, "\(starts.count) starts of omp, expected 4") }
    func value(_ start: Int, _ name: String) -> String { let all = starts[start].arguments; return all.firstIndex(of: name).map { all[$0 + 1] } ?? "-" }
    same(Set((0..<4).map { value($0, "--session-id") }).count, 1, "and one for omp")
    same((0..<4).map { value($0, "--model") }, ["omlx/mock-coder", "omlx/llama3.2:3b", "omlx/llama3.2:3b", "omlx/mock-coder"], "the models")
    for n in [1, 2] {
        check(starts[n].names.contains("CAPIZ_OTHER_KEY") && !starts[n].names.contains("CAPIZ_OMLX_KEY"), "no key of oMLX in the environment: \(starts[n].names)")
        check(starts[n].models.contains("\"baseUrl\" : \"http://127.0.0.1:9/v1\"") && starts[n].models.contains("\"type\" : \"ollama\"") && !starts[n].models.contains("small:1b"), "its models.yml: \(starts[n].models)")
    }
    check(starts[0].names.contains("CAPIZ_OMLX_KEY") && !starts[0].names.contains("CAPIZ_OTHER_KEY"), "oMLX has its own variable")
    same([starts[3].names, [starts[3].models]], [starts[0].names, [starts[0].models]], "after the way back everything is as before")
}

/// An oMLX that needs no key: nobody is asked for one, and omp starts all the same.
@MainActor func free(_ shop: URL) async {
    let (server, pipe) = python([kit.appendingPathComponent("fake_omlx.py").path, "--key", ""])
    let port = ((try? JSONSerialization.jsonObject(with: pipe.fileHandleForReading.availableData)) as? [String: Any])?["port"] as! Int
    let capiz = Capiz(data: folder("data-free"), omp: StandInOmp(), port: port, server: server.processIdentifier)
    await capiz.open()
    await capiz.page("await act.omlxFind(); await act.prefsSet({ model: 'mock-coder' })")
    capiz.desk.chosen = shop
    await capiz.page("await act.projectAdd()")
    same(await capiz.page("return [state.omlx.state, state.key.saved]"), "[\"ready\",false]", "oMLX without a key")
    await capiz.session("answer")
    await capiz.page("await act.send({ session: id, text: 'What is in this project?', when: 'now' })")
    await capiz.ends()
    same(await capiz.page("return state.open.items.at(-1).state"), "completed", "a request without a key")
    check(text(capiz.omp.log).contains("\"has_key\": true"), "omp has got a text instead of a key")
    capiz.center.endAll(within: 3)
    server.terminate()
}

/// The model reads a file with oMLX's key in it and repeats it. It must reach neither the page nor a file of Capiz.
@MainActor func secret(_ capiz: Capiz) async {
    let written = String(decoding: try! JSONSerialization.data(withJSONObject: [key], options: .withoutEscapingSlashes).dropFirst(2).dropLast(2), as: UTF8.self)
    let scene = work.appendingPathComponent("secret.jsonl")
    try! text(root.appendingPathComponent("tests/code/fixtures/frames/answer.jsonl")).replacingOccurrences(of: "9 to 5", with: written)
        .replacingOccurrences(of: "small page", with: written).write(to: scene, atomically: true, encoding: .utf8)
    check(text(scene).contains(written), "the scene with the key")
    await capiz.session(scene.path)
    await capiz.page("await act.send({ session: id, text: 'What is in this project?', when: 'now' })")
    await capiz.ends()
    let output = await capiz.page("return (await act.output({ session: id, item: state.open.items.find((item) => item.kind === 'step').id })).text")
    check(output.contains("Open from [key]."), "the key is left out: \(output)")
    check(await capiz.page("return state.open.items.findLast((item) => item.kind === 'answer').text").hasPrefix("It is a [key] for a shop."), "also of the answer")
}

/// Capiz is closed while a request runs, and comes back.
@MainActor func again(_ first: Capiz, port: Int, server: Int32) async {
    await first.session("stop-command", ["--do", "child@prompt"])
    await first.page("await act.send({ session: id, text: 'Run something long.', when: 'now' })")
    await first.sees("the command runs", "state.open.items.some((item) => item.kind === 'step' && item.state === 'running')")
    let id = await first.page("return id")
    var may: Bool?
    first.desk.says = false
    first.bridge.mayLeave(.quit) { may = $0 }
    check(may == false && first.desk.questions.last?.kind == "code-quit", "the question before quitting")
    let own = first.omp.child
    first.center.endAll(within: 3)
    same(await children(), [], "no omp is left")
    if alive(own) { kill(own, SIGKILL) }                // omp left it on a normal end, so Capiz leaves it too

    let second = Capiz(data: first.data, omp: first.omp, port: port, server: server)
    await second.open()
    await second.page("window.id = '\(id)'; await act.watch({ session: id })")
    await second.sees("the end of what was cut off", "state.open.items.at(-1)?.kind === 'result'")
    same(await second.page("return [state.open.items.at(-1).state, state.open.session.error, state.open.items[0].text]"), "[\"stopped\",\"was_closed\",\"Run something long.\"]", "after a new start")
    same(await second.page("return [state.projects.length, state.key.saved, state.prefs.model]"), "[1,true,\"mock-coder\"]", "what was saved")
    let warm = await second.page("await act.omlxFind(); return (await act.sessionWarm({ session: id })).phase")
    check(["idle", "starting"].contains(warm), "it can go on: \(warm)")
    await second.sees("omp runs again", "state.open.live.phase === 'idle'")

    // An omp that no longer listens, and quitting that began in a block of the main queue.
    await second.session("answer", ["--do", "child@hello", "--do", "hang@prompt"])
    await second.page("await act.send({ session: id, text: 'What is in this project?', when: 'now' })")
    await seconds(0.5)
    let child = second.omp.child
    check(alive(child), "the hanging omp has a child")
    let took: TimeInterval = await withCheckedContinuation { done in
        DispatchQueue.main.async {
            let clock = Date()
            second.center.endAll(within: 3)
            done.resume(returning: -clock.timeIntervalSinceNow)
        }
    }
    check(took < 3.1, "quitting took \(took) s")
    same(await children(), [], "no hanging omp is left")
    check(!alive(child), "nor its child")
    if alive(child) { kill(child, SIGKILL) }
    check(!(first.said + second.said).contains("canary"), "the key is in no answer and no event")
    second.preview.close()
}

/// What the owner changed himself while the agent waited for him stays his: also when the conversation is deleted, and when Capiz is closed.
@MainActor func owners(_ port: Int, _ server: Int32) async {
    let shop = folder("shop-owner", shopFiles), data = folder("data-owner")
    func put(_ name: String, _ text: String) { try! text.write(to: shop.appendingPathComponent(name), atomically: true, encoding: .utf8) }
    /// The project as it was at first, and what "Go back" to the last request would do.
    func fresh() { for (name, text) in shopFiles.merging(["own.txt": "old"], uniquingKeysWith: { a, _ in a }) { put(name, text) }; unlink(shop.appendingPathComponent("style.css").path) }
    let look = "const look = await act.restoreLook({ project: state.projects[0].id, request: Number(request) }); return [look.back.map((c) => c.path).sort(), look.yours]"
    let agents = "[\"index.html\",\"notes.md\",\"style.css\"]"
    /// A new start of Capiz. The conversation that was open is open again.
    func again(_ old: Capiz) async -> Capiz {
        let id = await old.page("return id"), request = await old.page("return String(request)")
        old.center.endAll(within: 3)
        let new = Capiz(data: data, omp: old.omp, port: port, server: server)
        await new.open()
        await new.page("window.id = '\(id)'; window.request = '\(request)'; await act.omlxFind(); await act.watch({ session: id })")
        return new
    }
    func ask(_ capiz: Capiz) async {
        await capiz.page("await act.send({ session: id, text: 'Give the page a teal heading.', when: 'now' })")
        await capiz.sees("the question", "state.asks.length === 1 && state.open.live.phase === 'waiting'")
        await capiz.page("window.request = state.open.items[0].request")
        await seconds(0.4)
        put("own.txt", "The owner's own words")
        await seconds(0.2)
    }

    // Deleted while it waits for a yes.
    fresh()
    let first = Capiz(data: data, omp: StandInOmp(), port: port, server: server)
    await first.open()
    await setUp(first, shop, name: "shop-owner")
    await first.session("edit")
    await ask(first)
    same(await first.page("return (await act.sessionDelete({ session: id })).removed"), "true", "deleted while it waits")
    same(await first.page(look), "[\(agents),[\"own.txt\"]]", "the owner's file is his")
    same(await first.page("return (await act.restoreGo({ project: state.projects[0].id, request, replaceYours: false })).kept"), "[\"own.txt\"]", "and stays")
    same(text(shop.appendingPathComponent("own.txt")), "The owner's own words", "as he wrote it")
    same(text(shop.appendingPathComponent("index.html")), shopFiles["index.html"]!, "the agent's work goes back")

    // Capiz is closed after the yes, while the agent works on.
    fresh()
    let scene = work.appendingPathComponent("works-on.jsonl"), lines = text(root.appendingPathComponent("tests/code/fixtures/frames/edit.jsonl")).components(separatedBy: "\n")
    let yes = lines.firstIndex { $0.contains("\"in\"") && $0.contains("extension_ui_response") }!
    try! (lines[...(yes + 1)].joined(separator: "\n") + "\n").write(to: scene, atomically: true, encoding: .utf8)
    await first.session(scene.path)
    await ask(first)
    await first.page("await act.answer({ session: id, ask: state.asks[0].id, value: 'Approve' })")
    await first.sees("the agent works on", "state.asks.length === 0 && state.open.live.phase === 'working'")
    await seconds(1.2)
    put("notes.md", "# Notes\n\n- colours: teal, by the command\n")
    // As omp does all the time. Without it Capiz could not tell when omp worked last.
    try! "{}\n".write(to: first.store.sessionFolder(await first.page("return id"))!.appendingPathComponent("omp/talk.jsonl"), atomically: true, encoding: .utf8)
    let second = await again(first)
    await second.sees("the end of what was cut off", "state.open.items.at(-1)?.kind === 'result'")
    same(await second.page(look), "[\(agents),[\"own.txt\"]]", "after a new start the owner's file is still his")

    // Finished long ago. A new message, and the conversation is deleted while omp still starts.
    fresh()
    await second.session("edit")
    await second.page("await act.send({ session: id, text: 'Give the page a teal heading.', when: 'now' })")
    await second.sees("the question", "state.asks.length === 1")
    await second.page("window.request = state.open.items[0].request; await act.answer({ session: id, ask: state.asks[0].id, value: 'Approve' })")
    await second.ends()
    second.omp.play("answer", ["--do", "hang@start"])
    let third = await again(second)
    put("own.txt", "Later words")
    await third.page("await act.send({ session: id, text: 'And now the menu.', when: 'now' })")
    await third.sees("omp starts", "state.open.live.phase === 'starting'")
    same(await third.page("return (await act.sessionDelete({ session: id })).removed"), "true", "deleted while omp starts")
    same(await third.page(look), "[\(agents),[]]", "the old list is not made anew")
    same(await third.page("await act.restoreGo({ project: state.projects[0].id, request: Number(request), replaceYours: false }); return 'ok'"), "ok", "going back")
    same(text(shop.appendingPathComponent("own.txt")), "Later words", "what came later stays")
    third.center.endAll(within: 3)
}

/// The owner quits the oMLX app while one project works, one waits for his yes and one rests. Then another program is at its port, and it gets nothing at all.
@MainActor func quitApp() async {
    let fake = kit.appendingPathComponent("fake_omlx.py").path
    func serve(_ arguments: [String]) -> (Process, Int) {
        let (process, pipe) = python(arguments)
        return (process, ((try? JSONSerialization.jsonObject(with: pipe.fileHandleForReading.availableData)) as? [String: Any])?["port"] as? Int ?? 0)
    }
    func omps() async -> Int { await children().filter { $0.contains("/data-quit/") }.count }        // the first Capiz has some too
    let (app, port) = serve([fake, "--key", key]), capiz = Capiz(data: folder("data-quit"), omp: StandInOmp(), port: port, server: app.processIdentifier)
    await capiz.open()
    await capiz.page("await act.omlxFind(); await act.keySet({ key: \(String(decoding: try! JSONEncoder().encode(key), as: UTF8.self)) }); await act.omlxFind(); await act.prefsSet({ model: 'mock-coder' }); window.all = []")
    for (n, scene) in ["answer", "stop-command", "edit"].enumerated() {
        capiz.desk.chosen = folder("quit-\(n)", shopFiles); capiz.omp.play(scene)
        await capiz.page("const project = (await act.projectAdd()).id; window.id = (await act.sessionNew({ project })).id; all.push(id); await act.watch({ session: id }); await act.send({ session: id, text: 'Request \(n)', when: 'now' })")
        await capiz.sees("project \(n)", ["state.open.live.phase === 'idle' && state.open.items.at(-1)?.kind === 'result'",
                                          "state.open.items.some((item) => item.kind === 'step' && item.state === 'running')", "state.asks.length === 1 && state.open.live.phase === 'waiting'"][n])
    }
    same(await omps(), 3, "three omps know the port")
    let phases = "return all.map((id) => { const one = state.sessions.find((session) => session.id === id); return `${one.phase} ${one.error ?? '-'}`; })"
    app.terminate()
    await capiz.until("all have ended") { Set(capiz.store.sessions.map { capiz.center.info($0.id)?.phase }).isSubset(of: [.asleep, .broken]) }
    same(await omps(), 0, "no omp is left")
    let thiefLog = work.appendingPathComponent("thief.log"); try! "".write(to: thiefLog, atomically: true, encoding: .utf8)
    let (thief, taken) = serve([root.appendingPathComponent("tests/code/swift/setup/impostor.py").path, "self", "127.0.0.1", "\(port)", thiefLog.path]); same(taken, port, "the same port")
    await capiz.sees("the page knows it", "state.asks.length === 0 && all.every((id) => ['asleep', 'broken'].includes(state.sessions.find((session) => session.id === id).phase))")
    same(await capiz.page(phases), "[\"asleep -\",\"broken omlx_off\",\"broken omlx_off\"]", "one rests, two say why")

    // A new request and "Try again" while the other program is there.
    await capiz.page("window.id = all[0]; await act.watch({ session: id }); await act.send({ session: id, text: 'Keep this', when: 'now' }); await act.sessionRetry({ session: all[1] })")
    await capiz.sees("the refusal", "state.open.live.phase === 'broken' && state.sessions.find((session) => session.id === all[1]).phase === 'broken'")
    same(await capiz.page("return [state.open.session.error, state.open.items.filter((item) => item.kind === 'user').at(-1).text]"), "[\"omlx_off\",\"Keep this\"]", "it says why, and the words are there")
    same(await omps(), 0, "nobody starts an omp for it"); check(!text(thiefLog).contains(" key") && !text(thiefLog).contains("/v1"), "it got the key or a request: \(text(thiefLog))")
    thief.terminate(); thief.waitUntilExit()

    // The app is open again.
    let (next, again) = serve([fake, "--key", key, "--port", "\(port)"]); same(again, port, "the same port"); capiz.setup.app = next.processIdentifier
    capiz.omp.play("answer")
    await capiz.page("await act.sessionRetry({ session: id })")
    await capiz.sees("it goes on with the request", "state.open.live.phase === 'idle' && state.open.items.at(-1)?.state === 'completed'")
    same(await capiz.page("return state.open.items.filter((item) => item.kind === 'user').map((item) => item.text)"), "[\"Request 0\",\"Keep this\"]", "each once")
    capiz.center.endAll(within: 3)
    next.terminate()
}

/// The stand-ins for omp below this test.
func children() async -> [String] {
    await seconds(0.1)
    let result = await CodeRunner().run(CodeJob(program: URL(fileURLWithPath: "/bin/ps"), arguments: ["-ax", "-o", "ppid=,command="], folder: work, environment: [:], byteLimit: 4 << 20, seconds: 10))
    return String(decoding: result.output, as: UTF8.self).split(separator: "\n").map(String.init).filter { $0.contains("mock_omp.py") && $0.contains(root.path) && Int32($0.split(separator: " ")[0]) == getpid() }
}

/// The key may be only in its own file.
@MainActor func disk(_ data: URL) {
    let short = "7f3a"
    var found: [String] = []
    for case let file as URL in FileManager.default.enumerator(at: data, includingPropertiesForKeys: nil)! where (try? Data(contentsOf: file))?.range(of: Data(short.utf8)) != nil { found.append(file.lastPathComponent) }
    same(found, ["omlx.key"], "files with the key")
    for case let file as URL in FileManager.default.enumerator(at: work.appendingPathComponent("home"), includingPropertiesForKeys: nil)! {
        check(!file.path.contains(".omp") && (try? Data(contentsOf: file))?.range(of: Data(short.utf8)) == nil, "the home folder: \(file.path)")
    }
    check(!Log.lines.joined().contains(short), "the log")
}

Task { @MainActor in
    let clock = Date()
    let (server, pipe) = python([kit.appendingPathComponent("fake_omlx.py").path, "--key", key, "--log", work.appendingPathComponent("omlx.log").path])
    let line = pipe.fileHandleForReading.availableData
    let port = ((try? JSONSerialization.jsonObject(with: line)) as? [String: Any])?["port"] as! Int
    let shop = folder("shop", shopFiles), data = folder("data")
    let capiz = Capiz(data: data, omp: StandInOmp(), port: port, server: server.processIdentifier)
    await capiz.open()
    await setUp(capiz, shop)
    await request(capiz, shop)
    await form(capiz)
    await planAndMode(capiz)
    await stop(capiz)
    await because(capiz)
    await crash(capiz)
    await lostPort(capiz)
    await otherEngine(capiz)
    await secret(capiz)
    await strange(capiz)
    await free(shop)
    await quitApp()
    await again(capiz, port: port, server: server.processIdentifier)
    await owners(port, server.processIdentifier)
    disk(data)
    server.terminate()
    print(String(format: bad == 0 ? "✓ code joined: %d checks, %.0f s" : "✗ code joined: %d checks passed, %.0f s", good, -clock.timeIntervalSinceNow))
    exit(bad == 0 ? 0 : 1)
}
RunLoop.main.run()
