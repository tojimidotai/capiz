import AppKit
import WebKit

// Usage: bridge <folder of the contract examples>

var bad = 0, good = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String) {
    if ok { good += 1 } else { bad += 1; print("✗ \(what())") }
}
func same<T: Equatable>(_ is: T, _ should: T, _ what: String) { check(`is` == should, "\(what)\n    is     \(`is`)\n    should \(should)") }

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
func read<T>(_ name: String, as type: T.Type) -> T {
    guard let data = try? Data(contentsOf: folder.appendingPathComponent(name)),
          let value = (try? JSONSerialization.jsonObject(with: data)) as? T else { print("✗ \(name) can't be read"); exit(1) }
    return value
}
let examplesSession = "0b6f3c1e-52a4-4d0e-9a53-6f1f0c9a7e11"

func approve(_ name: String = "q-1") -> CodeAsk {
    CodeAsk(id: name, session: id(1), kind: .approve, title: "Run a command?", at: 1, options: [
        CodeAsk.Option(value: "Approve", label: "Approve", tone: .allow), CodeAsk.Option(value: "Deny", label: "Deny", tone: .deny),
        CodeAsk.Option(value: "Else", label: "Else")])
}
func answerItem(_ name: String, _ text: String) -> CodeItem { CodeItem(id: name, request: 1, at: 1, body: .answer(.init(text: text, done: false))) }

/// Lets what runs beside the test come to its end.
@MainActor func settle() async { for _ in 0..<20 { await Task.yield() }; try? await Task.sleep(nanoseconds: 20_000_000) }

@MainActor func contract() async {
    let commands = read("commands.json", as: [String: [[String: Any]]].self)
    // Answers that are no shape of CodeTypes: their keys must be those of the example.
    let plain: Set = ["project.remove", "session.delete", "send", "stop", "answer", "compact", "aside", "aside.stop", "helper.stop", "helper.tell",
                      "commands", "restore.list", "checks.run", "preview.place", "preview.close", "show", "open", "pick", "queue.remove", "omlx.open",
                      "abilities", "skill.set", "server.add", "server.set", "server.remove", "services", "services.stop", "memory", "memory.remove"]
    for (name, examples) in commands {
        for (n, example) in examples.enumerated() {
            let world = World(real: true), short = String(name.dropFirst(5)), body = example["payload"] as! [String: Any]
            var mine = info(1); mine.id = body["session"] as? String ?? examplesSession
            world.store.sessions = [mine]
            world.store.prefs.mode = .fullSpeed
            world.desk.folder = example["answer"] is NSNull ? nil : URL(fileURLWithPath: "/work/new")
            world.desk.files = [folder.appendingPathComponent("commands.json")]
            world.clicks = 1
            if short == "answer" {
                _ = await world.call("stop", ["session": examplesSession])
                let kind: CodeAsk.Kind = body["yes"] != nil ? .confirm : body["data"] != nil ? .form : .choose
                world.made[examplesSession]?.asks = [CodeAsk(id: body["ask"] as! String, session: examplesSession, kind: kind, title: "?", at: 1,
                                                             options: (body["value"] as? String).map { [CodeAsk.Option(value: $0, label: $0, tone: $0 == "Deny" ? .deny : .plain)] })]
            }
            if short == "preview.open" { _ = await world.call("preview.find", ["project": "shop-1"]) }
            if short == "server.add" { world.write("data/omp/mcp.json", "{}") }
            if short == "project.trust" { _ = await world.call("abilities", ["project": "shop-1"]) }        // the page has shown what the folder brings
            world.clicks = 1
            let (answer, error) = await world.call(short, body)
            let sleeping = ["output"].contains(short)
            check(error == nil || (sleeping && error == "not_now"), "\(name) \(n): \(error ?? "")")
            check((answer is NSNull) == (error == nil && example["answer"] is NSNull), "\(name) \(n): null or not")
            guard let example = example["answer"] as? [String: Any], let answer = answer as? [String: Any] else { continue }
            if plain.contains(short) { same(Set(answer.keys), Set(example.keys), "\(name) \(n): keys of the answer") }
            check(JSONSerialization.isValidJSONObject(answer), "\(name) \(n): the answer can travel")
        }
    }
    let world = World()
    same(Set(world.bridge.handlers.keys), Set(commands.keys), "a handler for every command")
    let _ = took()
    for (n, refused) in read("refused.json", as: [[String: Any]].self).enumerated() {
        let short = String((refused["command"] as! String).dropFirst(5))
        same(await world.says(short, refused["payload"] as! [String: Any], clicks: 1), "bad_request", "refused.json \(n) \(short)")
    }
    same(took(), [], "refused payloads reach nobody")
}

@MainActor func sizes() async {
    func image(_ bytes: Int) -> [String: Any] { ["mime": "image/png", "base64": String(repeating: "A", count: bytes)] }
    check(CodeBridge.isSmall(["text": "a", "images": [image(8 << 20), image(8 << 20)]]), "pictures may be big")
    check(!CodeBridge.isSmall(["text": "a", "images": (0..<6).map { _ in image(9 << 20) }]), "52 MB are the end")
    check(!CodeBridge.isSmall(["data": ["a": String(repeating: "x", count: 1 << 20)]]), "without pictures 1 MB is the end")
    check(!CodeBridge.isSmall(["text": String(repeating: "ä", count: 600_000), "images": [image(4)]]), "a picture does not make room for text")
    var deep: Any = "x"
    for _ in 0..<5_000 { deep = [deep] }
    check(!CodeBridge.isSmall(["data": deep]), "nested too deep")
}

@MainActor func clicks() async {
    let world = World()
    let session: [String: Any] = ["session": id(1)]
    let mine = await world.session(1)
    func with(_ more: [String: Any]) -> [String: Any] { session.merging(more) { $1 } }

    for (command, body) in [("omp.download", ["version": "tested"]), ("key.set", ["key": "abc"]), ("open", ["project": "shop-1", "path": "index.html"]),
                            ("restore.go", ["project": "shop-1", "request": 1, "replaceYours": false]), ("mode.set", with(["mode": "full-speed"])),
                            ("prefs.set", ["mode": "full-speed"]), ("checks.run", with(["ids": ["tests"]]))] as [(String, [String: Any])] {
        _ = took()
        same(await world.says(command, body), "need_click", "\(command) without a click")
        same(took(), [], "\(command) without a click does nothing")
        same(await world.says(command, body, clicks: 1), "ok", "\(command) with a click")
        check(world.clicks == 0, "\(command) uses the click up")
    }
    same(mine.info.mode, .fullSpeed, "the mode is set")
    same(await world.says("mode.set", with(["mode": "ask-first"])), "ok", "a stricter mode needs no click")
    same(await world.says("prefs.set", ["mode": "ask-first"]), "ok", "a stricter default needs no click")
    same(await world.says("mode.set", ["session": id(9), "mode": "full-speed"], clicks: 1), "not_now", "unknown session")
    same(world.clicks, 1, "an unknown session leaves the click")

    var result = CodeItem.Result(state: .completed, summary: "", files: 0, ms: 0, checks: [], point: true)
    result.checks = [CodeCheck(id: "page-opens", title: "", state: .ok), CodeCheck(id: "tests", title: "", state: .skipped, onClick: true)]
    world.store.append(CodeItem(id: "i-9", request: 1, at: 1, body: .result(result)), session: id(1))
    same(await world.says("checks.run", with(["ids": ["page-opens"]])), "ok", "a harmless check again")
    same(await world.says("checks.run", with(["ids": ["page-opens", "tests"]])), "need_click", "a check that runs project code")
    same(await world.says("checks.run", session), "ok", "the harmless ones without ids")

    world.here = false
    for (command, body) in [("send", with(["text": "a", "when": "now"])), ("aside", with(["question": "a"])), ("helper.tell", with(["helper": "h-1", "text": "a"])),
                            ("goal.set", with(["action": "resume"])), ("preview.open", ["project": "shop-1", "port": 5173])] as [(String, [String: Any])] {
        same(await world.says(command, body), "need_click", "\(command) with nobody there")
    }
    same(await world.says("goal.set", with(["action": "pause"])), "ok", "pausing is free")
    world.here = true

    // One click, two commands: between them omp may take its time to start.
    let send = with(["text": "a", "when": "now"])
    func chain(_ first: String, _ body: [String: Any], here: Bool = true, seconds: TimeInterval) async {
        world.here = here; _ = await world.call(first, body); world.here = false; world.time += seconds
    }
    await chain("plan.set", with(["on": true]), seconds: 30)
    same(await world.says("send", send), "ok", "plan on, then send"); same(await world.says("send", send), "need_click", "once")
    await chain("session.retry", session, seconds: 25)
    same(await world.says("send", send), "ok", "retry, then send")
    await chain("plan.set", with(["on": true]), seconds: 30.5)
    same(await world.says("send", send), "need_click", "too late"); same(await world.says("send", send), "need_click", "and used up")
    await chain("plan.set", with(["on": true]), here: false, seconds: 1)
    same(await world.says("send", send), "need_click", "a chain begins with a click")
    await chain("plan.set", with(["on": true]), seconds: 1)
    same(await world.says("send", ["session": id(2), "text": "a", "when": "now"]), "need_click", "not for another session")
    same(await world.says("send", send), "ok", "the other session did not use it up")
    await chain("plan.set", with(["on": true]), seconds: 1)
    mine.asks = [CodeAsk(id: "q-0", session: id(1), kind: .text, title: "?", at: 1)]
    same(await world.says("answer", with(["ask": "q-0", "value": "x"])), "need_click", "never for an answer")
    same(await world.says("mode.set", with(["mode": "full-speed"])), "need_click", "nor for what needs a click of its own")
    world.here = true; _ = await world.says("send", send); world.here = false
    same(await world.says("send", send), "need_click", "a command with somebody there uses it up too")
    world.here = true; mine.asks = []

    // Questions of the agent
    mine.awake()
    for (value, clicks, says) in [("Approve", 0, "need_click"), ("Approve", 1, "ok"), ("Deny", 0, "ok"), ("Else", 0, "need_click"), ("Other", 0, "bad_request")] {
        mine.asks = [approve()]
        same(await world.says("answer", with(["ask": "q-1", "value": value]), clicks: clicks), says, "approve: \(value) with \(clicks) clicks")
    }
    mine.asks = [approve()]
    same(await world.says("answer", with(["ask": "q-1", "yes": true]), clicks: 1), "bad_request", "yes is no answer to an approval")
    same(await world.says("answer", with(["ask": "q-1", "cancel": true])), "ok", "cancel is free")
    same(await world.says("answer", with(["ask": "q-1", "value": "Approve"]), clicks: 1), "ask_gone", "answered twice")
    same(world.clicks, 1, "a question that is gone leaves the click")
    mine.asks = [CodeAsk(id: "q-2", session: id(1), kind: .confirm, title: "?", at: 1)]
    same(await world.says("answer", with(["ask": "q-2", "yes": true])), "need_click", "yes needs a click")
    same(await world.says("answer", with(["ask": "q-2", "yes": false])), "ok", "no does not")
    mine.asks = [CodeAsk(id: "q-3", session: id(1), kind: .text, title: "?", at: 1)]
    same(await world.says("answer", with(["ask": "q-3", "value": "Prices"])), "ok", "a text")
    mine.asks = [approve("q-4")]
    same(await world.says("answer", ["session": id(1), "ask": "q-5", "value": "Approve"], clicks: 1), "ask_gone", "the wrong question")

    // Read-only test
    world.guarded = true
    _ = took()
    same(await world.says("send", with(["text": "a", "when": "now"])), "not_now", "read-only refuses")
    same(await world.says("hello"), "ok", "read-only: hello")
    same(took(), [], "read-only starts nothing")
}

/// What lets the agent do more needs a real click of its own. What lets it do less never does.
@MainActor func loosening() async {
    let world = World(["shop-1", "shop-1"], real: true), shop = ["project": "shop-1"]
    let strict = CodePrefs(mode: .askFirst, onlyMac: true, webSearch: false, checkPage: false), loose = CodePrefs(memory: true)
    _ = await world.call("hello"); await settle()
    func trust(_ use: Bool) -> [String: Any] { ["project": "shop-1", "use": use] }
    func turn(_ name: String, _ on: Bool) -> [String: Any] { ["name": name, "on": on] }
    for (command, body) in [("project.trust", trust(true)), ("server.add", ["name": "files", "kind": "program", "target": "npx"]), ("server.set", turn("calendar", true)),
                            ("skill.set", turn("greeting", true)), ("prefs.set", ["onlyMac": false]), ("prefs.set", ["webSearch": true]), ("prefs.set", ["checkPage": true]),
                            ("prefs.set", ["memory": true]), ("prefs.set", ["onlyMac": true, "webSearch": false, "memory": true]), ("git.begin", shop),
                            ("git.save", ["project": "shop-1", "text": "Prices"]), ("services.stop", ["name": "web", "folder": "~/shop"])] as [(String, [String: Any])] {
        world.store.prefs = strict
        _ = took()
        same(await world.says(command, body), "need_click", "\(command) \(body) without a click")
        same(took(), [], "\(command) \(body) without a click does nothing"); same(world.store.prefs, strict, "nor to the settings")
        same(await world.says(command, body, clicks: 1), "ok", "\(command) \(body) with a click")
        same(world.clicks, 0, "\(command) \(body) uses the click up")
    }
    for (command, body) in [("project.trust", trust(false)), ("server.set", turn("calendar", false)), ("server.remove", ["name": "calendar"]), ("skill.set", turn("greeting", false)),
                            ("prefs.set", ["onlyMac": true]), ("prefs.set", ["webSearch": false]), ("prefs.set", ["checkPage": false]), ("prefs.set", ["memory": false]),
                            ("prefs.set", ["webSearch": true, "memory": true, "onlyMac": false, "helpers": 8])] as [(String, [String: Any])] {
        world.store.prefs = loose
        same(await world.says(command, body), "ok", "\(command) \(body) is not looser")
    }

    // No, and why not. The words go to the agent, so somebody has to be there, as for `code.send`: Return in a text field is no click.
    let mine = await world.session(1), other = await world.session(2)
    func answer(_ more: [String: Any], _ why: String = "Use the list.") -> [String: Any] { ["session": id(1), "ask": "q-1", "because": why].merging(more) { $1 } }
    mine.awake(); mine.asks = [approve()]; await settle(); _ = took()
    for yes in [["value": "Approve"], ["value": "Else"], ["yes": true]] as [[String: Any]] { same(await world.says("answer", answer(yes), clicks: 1), "bad_request", "a reason with \(yes)") }
    world.here = false; same(await world.says("answer", answer(["value": "Deny"]), clicks: 1), "need_click", "a reason with nobody there"); world.here = true
    same(took(), [], "nothing was answered or sent")
    same(await world.says("answer", answer(["value": "Deny"])), "ok", "no, and why")
    same(took(), ["answer q-1 value(\"Deny\")", "send Use the list. now 0"], "first the refusal, then the words")
    mine.asks = [CodeAsk(id: "q-1", session: id(1), kind: .confirm, title: "?", at: 1)]
    same(await world.says("answer", answer(["yes": false], " /drop ")), "ok", "words that look like a command")
    same(took(), ["answer q-1 yes(false)", "send No: /drop now 0"], "stay words")
    mine.awake(); mine.asks = [approve()]; other.busy = true; _ = took(); _ = world.events()
    same(await world.says("answer", answer(["cancel": true])), "ok", "the words can't be sent")
    same(took(), ["answer q-1 cancel"], "the refusal counts"); same(world.events().first { $0["t"] as? String == "draft" }?["text"] as? String, "Use the list.", "and they are not lost")
}

/// What a folder brings along runs only after a yes, and the yes is for exactly what was shown.
@MainActor func trust() async {
    let world = World(["shop-1", "shop-1", "p-2"], real: true), mine = await world.session(1), other = await world.session(2); _ = await world.session(3)
    _ = await world.call("hello"); await settle()
    func start(_ n: Int = 1) async -> String {
        switch await world.center.startPlan(for: id(n)) {
        case .success(let plan): return (plan.guarded ? "guarded" : "normal") + (plan.ownSettings ? ", own settings" : "")
        case .failure(let error): return error.code.rawValue
        }
    }
    func seen() async -> [String: Any] { await world.call("abilities", ["project": "shop-1"]).answer as? [String: Any] ?? [:] }
    func word() async -> String { await seen()["trust"] as? String ?? "-" }
    func say(_ use: Bool, _ project: String = "shop-1") async -> String {
        world.clicks = 1
        let (answer, error) = await world.call("project.trust", ["project": project, "use": use])
        return error ?? (answer as? [String: Any])?["trust"] as? String ?? "-"
    }
    same((await seen()["brings"] as? [[String: Any]])?.map { "\($0["kind"]!) \(($0["names"] as! [String]).joined(separator: " "))" },
         ["settings .omp/config.yml", "programs .omp/hooks/pre/check.ts", "servers stock"], "what it brings")
    same([await word(), await start()], ["ask", "guarded, own settings"], "nobody has said anything")
    same([await start(3), await say(true, "p-2")], ["normal", "not_now"], "a folder that brings nothing")
    same([await say(true), await start(), await word()], ["yes", "normal, own settings", "yes"], "yes")

    mine.awake(); other.awake(); await settle(); _ = took(); _ = world.events()
    world.write("shop-1/.omp/hooks/pre/check.ts", "export default 2")
    same([await start(), await word()], ["guarded, own settings", "ask"], "a changed file: asked again, and guarded until then")
    await settle()
    same(took().filter { $0.hasPrefix("renew") }, ["renew 2"], "the other omp of this folder starts again too")
    let events = world.events()
    same((events.first { $0["t"] as? String == "project" }?["project"] as? [String: Any])?["trust"] as? String, "ask", "the page hears it"); check(events.contains { $0["t"] as? String == "abilities" }, "all of it")
    world.write("shop-1/.vscode/mcp.json", "{}")
    same([await say(true), await start()], ["ask", "guarded, own settings"], "a yes does not count for what came after the look")
    same([await say(true), await start()], ["yes", "normal, own settings"], "but for this one")

    await settle(); _ = took()
    other.info.guarded = true
    same([await say(false), await start(), await word()], ["no", "guarded, own settings", "no"], "no")
    await settle(); same(took().filter { $0.hasPrefix("renew") }, ["renew 1"], "who runs without these things already can go on")

    // A yes opens no folder that is refused.
    same(await say(true), "yes", "yes once more"); await settle(); same(took().filter { $0.hasPrefix("renew") }.sorted(), ["renew 1", "renew 2"], "and now all get these things")
    for code in [CodeErrorCode.folder_denied, .folder_gone] {
        world.store.failing["shop-1"] = code; _ = took()
        same([await say(true), await start(), await world.says("abilities", ["project": "shop-1"]), await world.says("rules.set", ["project": "shop-1", "text": "a"]),
              await world.says("git.begin", ["project": "shop-1"], clicks: 1)], Array(repeating: code.rawValue, count: 5), "\(code)")
        check(!took().contains { $0.hasPrefix("trust") }, "\(code): nothing is noted")
    }
    world.store.failing = [:]
    for path in [".omp", ".mcp.json", ".vscode"] { try? FileManager.default.removeItem(atPath: world.root + "/shop-1/" + path) }
    same([await start(), await word()], ["normal", "-"], "all of it is gone")

    // The settings of the owner go along with every start.
    world.store.prefs = CodePrefs(contextCap: 32_768, onlyMac: true, webSearch: false, helpers: 2, checkPage: false, memory: true); world.store.skillsOff = ["greeting"]
    guard case .success(let plan) = await world.center.startPlan(for: id(1)) else { return check(false, "no start") }
    same([plan.onlyMac, plan.webSearch, plan.checkPage, plan.memory], [true, false, false, true], "the switches"); same([plan.contextCap, plan.helpers], [32_768, 2], "the numbers")
    same(plan.skillsOff, ["greeting"], "the skills"); same(plan.version, "19.8.14", "the version of omp")
}

@MainActor func abilities() async {
    let world = World(["shop-1", "p-2"], real: true), mine = await world.session(1); _ = await world.session(2)
    _ = await world.call("hello"); for project in ["shop-1", "p-2"] { _ = await world.call("abilities", ["project": project]) }
    _ = world.events(); _ = took()
    // omp reads all of this only at its start.
    for (command, body, renewed) in [("skill.set", ["name": "greeting", "on": false], ["renew 1", "renew 2"]), ("server.remove", ["name": "calendar"], ["renew 1", "renew 2"]),
                                     ("rules.set", ["project": "p-2", "text": "Be brief."], ["renew 2"]), ("prefs.set", ["helpers": 2], ["renew 1", "renew 2"]),
                                     ("prefs.set", ["thinking": "low", "checksAuto": false], [])] as [(String, [String: Any], [String])] {
        same(await world.says(command, body), "ok", command); await settle()
        same(took().filter { $0.hasPrefix("renew") }.sorted(), renewed, "\(command) \(body): who starts again")
        same(world.kinds(), command == "prefs.set" ? [] : ["abilities"], "\(command): the page hears it")
    }
    same(await world.says("server.remove", ["name": "calendar"]), "not_now", "a server that is not there"); await settle(); same(took() + world.kinds(), [], "changes nothing")

    func services() async -> [String] { ((await world.call("services").answer as? [String: Any])?["services"] as? [[String: Any]] ?? []).map { "\($0["name"]!) \($0["project"] ?? "-") \($0["state"]!)" } }
    same(await services(), ["web shop-1 running", "api - failed"], "running servers, and whose they are"); same(world.runner.environment, ["QUIET": "1"], "omp gets no key for that")
    same(await world.says("services.stop", ["name": "web", "folder": "~/shop"], clicks: 1), "ok", "one ends")
    same(took(), ["omp ps stop web --dir=\(NSHomeDirectory())/shop"], "that one"); same(world.kinds(), ["abilities"], "and the page asks again")
    world.omp.state.version = nil; same(await services(), [], "no omp, no servers")

    // Half a change is no version.
    world.runner.isBorn = false; mine.busy = true
    for (command, body) in [("git.begin", ["project": "shop-1"]), ("git.save", ["project": "shop-1", "text": "Prices"])] { same(await world.says(command, body, clicks: 1), "other_running", "\(command) while something works") }
    same(await world.says("git", ["project": "shop-1"]), "ok", "a look is possible"); mine.busy = false
    same(await world.says("git.begin", ["project": "shop-1"], clicks: 1), "ok", "the first version"); world.runner.isNew = true
    same(await world.says("git.begin", ["project": "shop-1", "text": "Prices"]), "need_click", "a name needs the click too")
    same(await world.says("git.save", ["project": "shop-1", "text": "Prices"], clicks: 1), "ok", "the next one"); same(took(), ["git --message=First version", "git --message=Prices"], "are saved")

    // Capiz's own tool for the agent: only pages inside the project, and only text comes back.
    let outside = world.root + "/p-2/index.html"
    for (path, page) in [(nil, "index.html"), ("./index.html", "index.html"), (world.root + "/shop-1/index.html", "index.html"), (outside, nil), ("../p-2/index.html", nil), (".mcp.json", nil), ("b.html", nil)] as [(String?, String?)] {
        let answer = await world.center.checkPage(path, for: id(1))
        same(took(), page.map { ["probe \($0)"] } ?? [], "a look at \(path ?? "-")"); same(answer.isError, page == nil, "\(path ?? "-"): \(answer.text)")
    }
    world.preview.seen = CodePageProbe(opened: true, missing: ["a\nb.css"], errors: ["x is not defined"], width: 520)
    same(await world.center.checkPage(nil, for: id(1)).text, "This file did not load: a b.css\nScript error: x is not defined\nThe page is 520 points wide on a phone that has 390.", "a line for each finding")
}

@MainActor func batches() async {
    let world = World(["shop-1", "shop-1"]), first = id(1)
    world.omlx.onChange?(world.omlx.state)
    same(world.kinds(), [], "nothing before hello")
    _ = await world.call("hello")
    let mine = await world.session(1), other = await world.session(2)
    _ = await world.call("watch", ["session": first])
    _ = world.events()

    mine.onEvents?([.item(session: first, answerItem("i-1", "a")), .text(session: first, id: "i-1", add: "b"), .text(session: first, id: "i-1", add: "c"),
                    .out(session: first, id: "i-2", tail: "1"), .out(session: first, id: "i-2", tail: "2"),
                    .live(session: first, set: ["steps": 1]), .live(session: first, set: ["loop": true])])
    other.onEvents?([.text(session: id(2), id: "i-1", add: "x"), .ask(CodeAsk(id: "q-9", session: id(2), kind: .confirm, title: "?", at: 1))])
    let events = world.events()
    same(events.map { $0["t"] as! String }, ["item", "out", "live", "ask"], "joined, and of another session only the question")
    same((events[0]["item"] as? [String: Any])?["text"] as? String, "abc", "text goes into the item before it")
    same(events[1]["tail"] as? String, "2", "the last output")
    same(Set((events[2]["set"] as? [String: Any] ?? [:]).keys), ["steps", "loop"], "live keys together")

    // Pace and numbers
    world.takesAtOnce = false
    let start = world.center.seq
    mine.onEvents?([.text(session: first, id: "i-1", add: "d")])
    world.pass(0.06)
    same(world.batches.count, 1, "one batch")
    same(world.batches[0]["seq"] as? Int, start + 1, "the next number")
    for _ in 0..<5 { mine.onEvents?([.text(session: first, id: "i-1", add: "e")]); world.pass(0.06) }
    same(world.batches.count, 1, "the next waits until the first was taken")
    world.takesAtOnce = true
    world.answers.removeFirst()(.taken)
    same(world.events().compactMap { $0["add"] as? String }, ["d", "eeeee"], "and then has everything")
    let before = world.time
    mine.onEvents?([.text(session: first, id: "i-1", add: "f")]); world.pass(0)
    mine.onEvents?([.text(session: first, id: "i-1", add: "g")]); world.pass(0.04)
    check(world.batches.count <= 1, "at most one in 50 ms (\(world.time - before))")
    _ = world.events()

    // Opening a session again: nothing that is already in the answer comes a second time
    mine.unsaved = [answerItem("i-1", "abcd")]
    world.store.append(answerItem("i-1", "ab"), session: first)
    mine.onEvents?([.text(session: first, id: "i-1", add: "d")])
    let snapshot = await world.call("watch", ["session": first]).answer as? [String: Any]
    same((snapshot?["items"] as? [[String: Any]])?.map { $0["text"] as? String ?? "" }, ["abcd"], "the newest form of an item")
    same(world.kinds().filter { $0 == "text" }, [], "no text twice")
    same(await world.says("watch", ["session": id(7)]), "not_now", "unknown session")

    let late = World(["shop-1", "shop-1"])
    late.store.sessions[1].error = .was_closed
    _ = await late.call("watch", ["session": first]); check(late.made[first] == nil, "looking makes no session object")
    _ = await late.call("watch", ["session": id(2)]); check(late.made[id(2)] != nil, "except to clean up after a crash")
    check(!took().contains { $0.hasPrefix("warm") }, "and starts nothing")

    // The page goes away: silence, except for a draft that would be lost
    world.takesAtOnce = false
    mine.onEvents?([.text(session: first, id: "i-1", add: "h")]); world.pass(0.06)
    world.center.pageGone()
    world.answers.removeFirst()(.missing)
    world.takesAtOnce = true
    world.batches = []
    mine.onEvents?([.text(session: first, id: "i-1", add: "i"), .draft(session: first, text: "keep me")])
    same(world.kinds(), [], "nothing while the page is away")
    _ = await world.call("hello")
    same(world.kinds(), ["draft"], "the draft comes when it is back")

    // No page at all: silence until hello
    world.center.push = { batch, done in world.batches.append(batch); done(.missing) }
    mine.phase(.idle); world.pass(0.06)
    mine.phase(.working); world.pass(1)
    same(world.batches.count, 1, "missing means silence")

    // Too much for a page that takes nothing: it finds a gap
    let slow = World()
    _ = await slow.call("hello")
    let busy = await slow.session(1)
    _ = await slow.call("watch", ["session": first]); _ = slow.events()
    slow.takesAtOnce = false
    busy.onEvents?([.text(session: first, id: "i-0", add: "x")]); slow.pass(0.06)
    let last = slow.center.seq
    busy.onEvents?((1...5_100).map { .item(session: first, answerItem("i-\($0)", "x")) })
    slow.takesAtOnce = true
    slow.batches = []
    slow.answers.removeFirst()(.taken)
    slow.pass(0.06)
    check((slow.batches.first?["seq"] as? Int ?? 0) > last + 1, "a gap in the numbers")
    check((slow.batches.first?["events"] as? [Any] ?? []).count < 200, "and not everything")
}

@MainActor func rules() async {
    func send(_ n: Int) -> [String: Any] { ["session": id(n), "text": "go", "when": "now"] }
    let world = World(["shop-1", "shop-1", "p-2", "p-3", "p-4"])
    same(await world.says("send", send(1)), "ok", "a request")
    same(await world.says("send", send(2)), "other_running", "a second one in the same project")
    same(await world.says("send", send(1)), "ok", "more for the first")
    same(await world.says("send", send(3)), "ok", "another project")
    same(await world.says("send", send(4)), "ok", "a third project")
    same(await world.says("send", send(5)), "too_many", "a fourth project")
    same(await world.says("project.remove", ["project": "shop-1"]), "other_running", "a project that works can't be removed")
    let one = await world.session(1), three = await world.session(3)
    one.awake(); three.awake()
    three.live.plan.on = true
    _ = took()
    same(await world.says("send", send(5)), "ok", "an idle one makes room")
    same(took(), ["sleep 1", "send go now 0"], "but not one with a plan")

    // One project in another
    let nest = World(["shop-1", "shop-1/web", "shop-10"]), inner = await nest.session(2)
    inner.busy = true
    same(await nest.says("send", send(1)), "other_running", "a request in a folder of the project")
    same(await nest.says("restore.go", ["project": "shop-1", "request": 1, "replaceYours": false], clicks: 1), "other_running", "nor can the files be set back")
    same(await nest.says("send", send(3)), "ok", "a similar name is another project")
    inner.busy = false
    same(await nest.says("send", send(1)), "ok", "one after the other")
    same(await nest.says("send", send(2)), "other_running", "the other way round too")
    _ = took()

    // What is missing
    let poor = World(), mine = await poor.session(1)
    poor.store.key = "k"
    _ = took()
    func says() async -> String { await poor.says("send", send(1)) }
    poor.omp.state = CodeOmp(state: .none, tested: "19.8.14"); same(await says(), "no_omp", "no omp")
    poor.omp.state = CodeOmp(state: .ready, version: "19.8.14", tested: "19.8.14")
    for (state, code) in [(CodeOmlx.State.off, "omlx_off"), (.needsKey, "needs_key"), (.badKey, "bad_key"), (.missing, "omlx_missing")] {
        poor.omlx.state = CodeOmlx(state: .unknown); poor.omlx.next = CodeOmlx(state: state)
        same(await says(), code, "oMLX: \(state)")
    }
    poor.omlx.next = CodeOmlx(state: .missing, port: 1, error: .omlx_other); same(await says(), "omlx_other", "oMLX: its own code")
    poor.omlx.next = FakeOmlx.ready
    mine.info.model = "gone"; same(await says(), "no_model", "the model is gone")
    mine.info.model = "coder"
    // It is only busy: it has said nothing about its models, so nobody has to choose another one. Not before a request, and not at the start of omp.
    let ready = poor.omlx.state, silent = CodeOmlx(state: .loading, port: 8_123, error: .busy)
    (poor.omlx.state, poor.omlx.next) = (silent, silent); same(await says(), "busy", "oMLX says nothing at the moment")
    if case .failure(let error) = await poor.center.startPlan(for: id(1)) { same(error.code, .busy, "nor does it at a start") } else { check(false, "a start without a list") }
    var others = FakeOmlx.ready; (others.state, others.models) = (.loading, others.models.filter { $0.id != "coder" })
    (poor.omlx.state, poor.omlx.next) = (others, others); same(await says(), "no_model", "it loads something, and its list is there: the model is gone")
    (poor.omlx.state, poor.omlx.next) = (ready, FakeOmlx.ready)
    poor.store.failing["shop-1"] = .folder_gone; same(await says(), "folder_gone", "the folder is gone")
    same(await poor.says("session.new", ["project": "shop-1"]), "folder_gone", "no new session there")
    let hello = await poor.call("hello").answer as? [String: Any]
    same((hello?["projects"] as? [[String: Any]])?.first?["missing"] as? Bool, true, "hello says it")
    poor.store.failing = [:]
    check(!took().contains { $0.hasPrefix("send") || $0 == "warm 1" }, "the session was not asked")
    same(await says(), "ok", "and now it works")

    // The plan of a start
    func plan() async -> String {
        switch await poor.center.startPlan(for: id(1)) {
        case .success(let plan): return "\(plan.program.path) \(plan.project.path) \(plan.port) \(plan.model) \(plan.ompSession == id(1)) \(plan.key)\(plan.own ? " own" : "")"
        case .failure(let error): return error.code.rawValue
        }
    }
    same(await plan(), "/omp /work/shop-1 8123 coder true k", "a start"); same(poor.omlx.proved, [8_123], "the oMLX app has proved that it is there")
    // While omp is looked at the app ends, or it takes no connection.
    for (problem, words) in [(CodeErrorCode.omlx_off, "omlx_off"), (.busy, "busy")] {
        poor.omp.during = { poor.omlx.problem = problem }; same(await plan(), words, "no start without that proof: \(words)"); (poor.omp.during, poor.omlx.problem) = (nil, nil)
    }
    poor.omlx.proved = []
    poor.omlx.mayHaveKey = false; same(await plan(), "/omp /work/shop-1 8123 coder true ", "an oMLX that is not the app: omp gets no key"); poor.omlx.mayHaveKey = true
    poor.omlx.ownKey = "own-key"; poor.omlx.next.own = true
    same(await plan(), "/omp /work/shop-1 8123 coder true own-key own", "Capiz's own oMLX: omp gets its key and not the stored one"); same(poor.omlx.proved.count, 1, "that one proves it with its key")
    // While omp is looked at, that oMLX loses its port, or its key is not given out any more.
    poor.omp.during = { poor.omlx.state.port = 8_124 }; same(await plan(), "omlx_off", "a new key never goes to the old port")
    poor.omp.during = { poor.omlx.ownKey = nil }; same(await plan(), "omlx_off", "no start without its key")
    poor.omp.during = { poor.omlx.isBusy = true }; same(await plan(), "busy", "no start without a proof, and it has not stopped"); (poor.omp.during, poor.omlx.isBusy) = (nil, false)
    // The owner changes between the app and Capiz's own one in that moment: omp would get the port of the one before.
    let theirs = FakeOmlx.ready, capiz = { var state = FakeOmlx.ready; (state.own, state.port) = (true, 8_200); return state }()
    for (what, first, change) in [("the app, and the own one was chosen", theirs, { poor.omlx.own = FakeOwn(true) }), ("and found already", theirs, { poor.omlx.own = FakeOwn(true); poor.omlx.state = capiz }),
                                  ("the own one, and the app was chosen", capiz, { poor.omlx.own = FakeOwn(false) }), ("the app has another port", theirs, { poor.omlx.state.port = 8_124 }),
                                  ("the app is gone", theirs, { poor.omlx.state = CodeOmlx(state: .off) })] as [(String, CodeOmlx, () -> Void)] {
        (poor.omlx.next, poor.omlx.own, poor.omlx.ownKey) = (first, FakeOwn(first.own == true), "own-key")
        poor.omp.during = nil; check(await plan().hasPrefix("/omp "), "a start before: \(what)")
        poor.omp.during = change; same(await plan(), "omlx_off", "no start: \(what)")
    }
    (poor.omp.during, poor.omlx.own, poor.omlx.next) = (nil, nil, theirs)
    poor.omlx.next.own = nil; poor.omlx.ownKey = "own-key"; same(await plan(), "/omp /work/shop-1 8123 coder true k", "its key never goes to the app"); poor.omlx.ownKey = nil
    poor.store.key = nil; same(await says(), "ok", "an oMLX without a key"); same(await plan(), "/omp /work/shop-1 8123 coder true ", "a start without a key")
    poor.store.key = "k"
    poor.omp.program = .failure(CodeError(.bad_file)); same(await plan(), "bad_file", "a changed omp")
    poor.omp.program = .success(URL(fileURLWithPath: "/omp"))
    poor.omlx.next = CodeOmlx(state: .off); same(await plan(), "omlx_off", "oMLX is looked at again")

    // warm, retry, sleeping sessions
    let calm = World(), session = await calm.session(1)
    _ = took()
    same(await calm.says("session.warm", ["session": id(1)]), "ok", "warm")
    same(await calm.says("session.warm", ["session": id(1)]), "ok", "warm again")
    same(took().filter { $0 == "warm 1" }.count, 1, "starts once")
    session.phase(.broken)
    same(await calm.says("session.warm", ["session": id(1)]), "ok", "warm when broken")
    same(took().filter { $0 == "warm 1" }.count, 0, "starts nothing")
    same(await calm.says("session.retry", ["session": id(1)]), "ok", "retry")
    same(took(), ["retry"], "starts it")
    var alone = 0
    calm.center.onlyOmp = { alone += 1 }
    session.awake(); session.phase(.working); session.phase(.idle)
    same(alone, 1, "the only omp got ready, said once")
    session.pid = nil
    session.phase(.asleep)
    same(await calm.says("model.set", ["session": id(1), "model": "mock-eyes", "thinking": "low"]), "ok", "a model while asleep")
    same(took(), [], "wakes nobody")
    same([session.info.model, session.info.thinking], ["mock-eyes", "low"], "and is noted")
    same(await calm.says("model.set", ["session": id(1), "model": "nobody"]), "no_model", "an unknown model")
    await otherEngine()
}

/// Another engine answers: it never gets a key, only while it is the one that was chosen, and only for a model that reads enough at once.
@MainActor func otherEngine() async {
    let world = World(), mine = await world.session(1), engine = FakeOther()
    func model(_ id: String, _ context: Int, loaded: Bool = true) -> CodeModel { CodeModel(id: id, name: id, loaded: loaded, loading: false, sees: false, context: context, thinking: ["off"]) }
    func ready(_ models: [CodeModel], port: Int = 11_434) -> CodeOmlx { CodeOmlx(state: .ready, port: port, models: models, other: engine.who) }
    let enough = model("llama3.2:3b", 32_768)
    func says() async -> String { await world.says("send", ["session": id(1), "text": "Hi", "when": "now"]) }
    func choose() { world.omlx.other = engine; world.omlx.next = ready([enough]); world.omlx.state = world.omlx.next }
    func plan() async -> Result<OmpStartPlan, CodeError> { await world.center.startPlan(for: id(1)) }
    func code() async -> String { switch await plan() { case .success: return "ok"; case .failure(let error): return error.code.rawValue } }
    world.store.key = "k"
    choose()

    // The conversation was with a model of oMLX: nothing starts, nothing is lost, and the owner chooses.
    _ = took()
    same(await says(), "no_model", "its model is not in the new engine")
    check(!took().contains { $0.hasPrefix("send") }, "the text stays in the composer")
    same(await world.says("model.set", ["session": id(1), "model": "llama3.2:3b"]), "ok", "another one is chosen")
    same(mine.info.model, "llama3.2:3b", "and noted")
    same(await says(), "ok", "then it goes on")
    mine.busy = false; mine.phase(.asleep)

    // `mayHaveKey` says yes here, as it would if the owner went back to oMLX at the wrong moment: nobody listens to it.
    _ = took()
    if case .success(let plan) = await plan() {
        same([plan.key, plan.model, "\(plan.port)", "\(plan.own)"], ["", "llama3.2:3b", "11434", "false"], "a start with another engine: no key")
        same(plan.other, engine.who, "omp hears whose server it is")
        same(took(), ["find", "still there"], "it is looked at again, last of all right before omp gets its port")
    } else { check(false, "no start") }

    // While omp is looked at …
    for (what, change) in [("the owner went back to oMLX", { world.omlx.other = nil }),
                           ("and oMLX was found already", { world.omlx.other = nil; world.omlx.state = FakeOmlx.ready }),
                           ("he chose another one at the same port", { let next = FakeOther(); next.who = CodeOther(name: "LM Studio", kind: .lmstudio); world.omlx.other = next }),
                           ("it has another port", { engine.port = 11_435 }), ("somebody else holds its port", { engine.port = nil })] as [(String, () -> Void)] {
        world.omp.during = change
        same(await code(), "omlx_off", "no start: \(what)")
        engine.port = 11_434; choose()
    }
    world.omp.during = { engine.isBusy = true }
    same(await code(), "busy", "it takes no connection: nobody knows who holds its port, but it is not off"); engine.isBusy = false
    mine.info.model = "coder"
    world.omlx.other = nil; world.omlx.next = FakeOmlx.ready
    world.omp.during = { world.omlx.other = engine }
    same(await code(), "omlx_off", "no start: from oMLX to another engine")
    world.omp.during = nil; world.omlx.other = nil
    if case .success(let plan) = await plan() { same([plan.key, plan.other?.name], ["k", nil], "back with oMLX and its key") } else { check(false, "no start with oMLX") }
    mine.info.model = "llama3.2:3b"
    choose()

    // How much is read at once.
    func why(_ model: CodeModel) async -> String {
        world.omlx.next = ready([model, enough]); mine.info.model = model.id
        switch await plan() { case .success: return "ok"; case .failure(let error): return "\(error.code.rawValue): \(error.detail ?? "-")" }
    }
    same(await why(model("small", 4_096)), "start_failed: This model can read too little at once for Code (4,096 tokens). Give it more in Ollama, for example 32,768.", "too little")
    same(await why(model("small", 16_383)), "start_failed: This model can read too little at once for Code (16,383 tokens). Give it more in Ollama, for example 32,768.", "one too few")
    same(await why(model("small", 16_384)), "ok", "just enough")
    check(await why(model("small", 0)).hasPrefix("start_failed"), "no number is no leave to begin")
    // It rests, as after every pause: Capiz wakes it and looks again before it decides.
    func wakes(_ model: CodeModel?) { world.omlx.wakes = { .success(model.map { ready([$0, enough]) }) } }
    let rests = model("rests", 4_096, loaded: false)
    wakes(model("rests", 32_768)); _ = took(); same(await why(rests), "ok", "it rests: woken, it reads enough"); same(took().filter { $0.hasPrefix("wake") }, ["wake rests"], "asked once")
    if case .success(let plan) = await plan() { same(plan.models.first { $0.id == "rests" }?.context, 32_768, "omp gets the real number") } else { check(false, "no start with a model that rested") }
    wakes(model("rests", 8_192)); same(await why(rests), "start_failed: This model can read too little at once for Code (8,192 tokens). Give it more in Ollama, for example 32,768.", "woken, and it is too little")
    wakes(rests); same(await why(rests), "start_failed: Capiz can’t see how much this model can read at once. Load it in Ollama, then try again.", "it does not stay awake")
    wakes(model("other", 32_768)); same(await why(rests), "no_model: -", "it is gone after that")
    wakes(nil); same(await why(model("fine", 32_768)), "ok", "there was nothing to find out")
    world.omlx.wakes = { .failure(CodeError(.no_memory, detail: "It needs more memory")) }; same(await why(rests), "no_memory: It needs more memory", "it could not be loaded")
    // omp runs, and before each request it is looked at again: another program can have taken the model with less.
    world.omlx.wakes = nil; world.omlx.next = ready([enough]); mine.info.model = enough.id
    if case .success(let plan) = await plan() {
        for (what, now, isRight) in [("as before", ready([enough]), true), ("more", ready([model(enough.id, 65_536)]), true), ("less", ready([model(enough.id, 32_767)]), false),
                                     ("it is not there", ready([]), true), ("it does not answer", CodeOmlx(state: .off, error: .omlx_off, other: engine.who), true)] as [(String, CodeOmlx, Bool)] {
            world.omlx.next = now; same(await world.center.isRight(plan), isRight, "omp runs: \(what)")
        }
        world.omlx.next = ready([model(enough.id, 4_096, loaded: false)])
        wakes(model(enough.id, 32_768)); same(await world.center.isRight(plan), true, "after a pause, with the same room"); wakes(model(enough.id, 8_192)); same(await world.center.isRight(plan), false, "after a pause, with less")
        wakes(nil); same(await world.center.isRight(plan), true, "nobody knows: omp's own request will say it"); world.omlx.wakes = { .failure(CodeError(.busy)) }; same(await world.center.isRight(plan), true, "nor now")
        var small = plan; small.contextCap = 20_000; world.omlx.wakes = nil; world.omlx.next = ready([model(enough.id, 20_000)]); same(await world.center.isRight(small), true, "omp was told no more than the owner allows")
        var plain = plan; plain.other = CodeOther(name: "Jan", kind: .plain); var app = plan; app.other = nil
        _ = took(); same([await world.center.isRight(plain), await world.center.isRight(app)], [true, true], "one that never says it, and oMLX"); same(took(), [], "are not even looked at")
        // The oMLX app only has to be there still, at the port that omp knows. Capiz's own one is no matter of this look.
        app.port = 8_123; world.omlx.proved = []
        for problem in [CodeErrorCode.omlx_off, .busy] { world.omlx.problem = problem; same(await world.center.isRight(app), false, "the oMLX app: \(problem)") }
        world.omlx.problem = nil; same(await world.center.isRight(app), true, "it is there"); same(world.omlx.proved, [8_123, 8_123, 8_123], "asked for omp's port")
        app.own = true; same(await world.center.isRight(app), true, "Capiz's own one"); same(world.omlx.proved.count, 3, "is not asked for")
    } else { check(false, "no start") }
    world.omlx.wakes = nil
    engine.who = CodeOther(name: "Jan", kind: .plain)
    same(await why(model("typed", 32_768, loaded: false)), "ok", "a program that does not say it: the owner did")
    same(await why(model("typed", 8_192, loaded: false)), "start_failed: This model can read too little at once for Code (8,192 tokens). If it can read more, change the number on the page Models.", "and typed too little")
    engine.who = CodeOther(name: "Ollama", kind: .ollama)
    // omp gets to know only those that it can work with. A comma would be "or else this one" for omp, and that one could be on the internet.
    world.omlx.next = ready([enough, model("small", 4_096), model("rests", 4_096, loaded: false), model("a,openai/gpt-5", 32_768), model("x:high", 65_536)])
    mine.info.model = enough.id
    if case .success(let plan) = await plan() { same(plan.models.map(\.id), ["llama3.2:3b", "x:high"], "what omp may use") } else { check(false, "no start with enough") }
    mine.info.model = "a,openai/gpt-5"; same(await code(), "no_model", "a name that omp would read as two")
    // With oMLX nothing of this counts.
    world.omlx.other = nil; world.omlx.next = CodeOmlx(state: .ready, port: 8_123, models: [model("tiny", 4_096), model("a,b", 131_072)])
    mine.info.model = "tiny"
    if case .success(let plan) = await plan() { same(plan.models.map(\.id), ["tiny", "a,b"], "oMLX: all of its models, as ever") } else { check(false, "no start with a small model of oMLX") }
    mine.info.model = enough.id
    choose()

    var told = 0; world.center.onModel = { told += 1 }
    _ = world.center.setPrefs { $0.model = enough.id }; _ = world.center.setPrefs { $0.model = enough.id; $0.checksAuto.toggle() }
    same(told, 1, "the set-up hears of another model for new sessions, and of nothing else")

    // It does not answer, or something else is there.
    for (state, code) in [(CodeOmlx(state: .off, port: 11_434, error: .omlx_off, other: engine.who), "omlx_off"), (CodeOmlx(state: .missing, port: 11_434, error: .omlx_other, other: engine.who), "omlx_other"),
                          (CodeOmlx(state: .needsKey, port: 11_434, error: .needs_key, other: engine.who), "needs_key"), (CodeOmlx(state: .loading, port: 11_434, error: .busy, other: engine.who), "busy"),
                          (ready([]), "no_model")] {
        world.omlx.state = CodeOmlx(state: .unknown); world.omlx.next = state
        same(await says(), code, "another engine: \(code)")
    }
}

@MainActor func rest() async {
    let world = World(["shop-1", "p-2"]), mine = await world.session(1), other = await world.session(2)
    mine.awake(); other.awake()
    _ = took()
    world.pass(300)
    _ = await world.call("stop", ["session": id(1)])
    world.pass(301)
    same(took(), ["sleep 2"], "ten minutes after the last use")
    world.pass(300)
    same(took(), ["sleep 1"], "the other one later")
    for (what, set) in [("background work", { mine.info.background = $0 }), ("a plan", { mine.live.plan.on = $0 }), ("a loop", { mine.live.loop = $0 }),
                        ("a goal", { mine.live.goal = $0 ? CodeLive.Goal(objective: "a", state: .active) : nil }),
                        ("a question", { mine.asks = $0 ? [approve()] : [] })] as [(String, (Bool) -> Void)] {
        mine.awake(); set(true)
        _ = took()
        world.pass(3_000)
        same(took(), [], "\(what) keeps it awake")
        set(false)
        world.pass(700)
        same(took(), ["sleep 1"], "until \(what) is over")
    }
    mine.awake(); mine.busy = true; mine.phase(.working)
    _ = took()
    world.pass(5_000)
    same(took(), [], "work is never ended")
    await otherOmlx()
}

/// Another oMLX answers, or Capiz's own one has a new port and key: no omp may ask at the old address again.
@MainActor func otherOmlx() async {
    let world = World(["shop-1", "p-2", "p-3", "p-4"])
    func seated(_ n: Int) async -> FakeSession {
        let session = await world.session(n)
        if case .failure(let error) = await world.center.startPlan(for: id(n)) { check(false, "a start: \(error.code)") }
        session.awake()
        return session
    }
    let rests = await seated(1), works = await seated(2), waits = await world.session(3), sleeps = await world.session(4)
    check(!world.center.isTied, "nothing is tied")
    works.busy = true; works.phase(.working)
    waits.busy = true; waits.phase(.starting)               // asks for its port only after this
    check(!world.center.isTied, "a request is no tie: `leaving` knows it")
    for (what, set) in [("a plan", { rests.live.plan.on = $0 }), ("a loop", { rests.live.loop = $0 }), ("tidying", { rests.live.tidying = $0 }),
                        ("a goal", { rests.live.goal = $0 ? CodeLive.Goal(objective: "a", state: .active) : nil }),
                        ("a question", { rests.asks = $0 ? [approve()] : [] })] as [(String, (Bool) -> Void)] {
        set(true); check(world.center.isTied, "\(what) ties it")
        set(false); check(!world.center.isTied, "until \(what) is over")
    }
    rests.live.plan.on = true                               // the port was lost: also this one ends
    _ = took()
    world.center.sleepNow()
    same(took().sorted(), ["cut 2 omlx_off", "sleep 1"], "all that know the old address end, and the one that works says why")
    same([works.info.phase, waits.info.phase, sleeps.info.phase], [.broken, .starting, .asleep], "nobody else")
    check(!world.center.isTied, "nothing is tied any more")
    world.center.sleepNow(); same(took(), [], "once")
    // Started for the first key that was typed, and its port is out of date before a request came.
    waits.busy = false; _ = await world.center.startPlan(for: id(3)); _ = took()
    world.center.sleepNow(); same(took(), ["sleep 3"], "also one that only starts")

    // The oMLX app has ended: the same for all projects, whatever they are doing.
    let gone = World(["shop-1", "p-2", "p-3", "p-4"])
    func start(_ n: Int) async -> FakeSession {
        let session = await gone.session(n)
        if case .failure(let error) = await gone.center.startPlan(for: id(n)) { check(false, "a start: \(error.code)") }
        session.awake()
        return session
    }
    let calm = await start(1), asks = await start(2); _ = await gone.session(4)
    asks.busy = true; asks.phase(.waiting); asks.ask(approve())
    let begins = await gone.session(3); begins.busy = true; begins.phase(.starting)
    gone.omlx.proving = { gone.omlx.onGone?() }             // at the last moment of a start
    _ = took(); _ = await gone.center.startPlan(for: id(3))
    same(took().filter { $0 != "find" }.sorted(), ["cut 2 omlx_off", "cut 3 omlx_off", "sleep 1"], "one rests, one waits for a yes, one is about to start")
    same([calm.info.phase, asks.info.phase, begins.info.phase], [.asleep, .broken, .broken], "none of them goes on")
    gone.omlx.onGone?(); same(took(), [], "once")
}

@MainActor func notices() async {
    let world = World(), mine = await world.session(1)
    _ = await world.call("hello")
    mine.awake()
    mine.busy = true; mine.phase(.working)
    mine.ask(approve())
    same(world.notices, [CodeNotice(id: "code-ask-\(id(1))-q-1", kind: .prompt, title: "Session 1", text: "Waiting for your answer.", session: id(1))], "a question")
    _ = await world.says("answer", ["session": id(1), "ask": "q-1", "value": "Approve"], clicks: 1)
    same(world.cleared, ["code-ask-\(id(1))-q-1"], "and gone")
    world.notices = []
    mine.finish(1, .completed)
    mine.phase(.idle)
    same(world.notices.map(\.text), ["Finished. You can look at the result."], "finished, once")
    check(mine.info.unread, "nobody saw it")
    _ = await world.call("watch", ["session": id(1)])
    check(!mine.info.unread, "seen now")
    mine.finish(2, .stopped)
    same(world.notices.count, 1, "who stopped it knows it")
    check(!mine.info.unread, "and sees it")
    mine.finish(3, .error)
    same(world.notices.last?.text, "It could not finish. Please take a look.", "an error")
    world.center.inFront = { false }
    mine.finish(4, .completed)
    check(mine.info.unread, "Capiz was not in front")
    world.center.cameToFront()
    check(!mine.info.unread, "and is again")
}

@MainActor func removing() async {
    let world = World(["shop-1", "shop-1", "p-2"]), mine = await world.session(1)
    _ = await world.call("hello"); await settle()
    mine.awake()
    _ = world.events(); _ = took()
    world.desk.yes = false
    same((await world.call("session.delete", ["session": id(1)]).answer as? [String: Any])?["removed"] as? Bool, false, "no")
    same(took(), [], "nothing happens")
    world.desk.yes = true
    mine.sleepsAtOnce = false
    async let deleting = world.call("session.delete", ["session": id(1)])
    await settle()
    same(took(), ["sleep 1"], "nothing is deleted while omp still writes")
    same(await world.says("session.rename", ["session": id(1), "name": "x"]), "not_now", "but it is gone already")
    same(((await world.call("hello").answer as? [String: Any])?["sessions"] as? [Any])?.count, 2, "for the whole page")
    mine.ended?()
    same((await deleting.answer as? [String: Any])?["removed"] as? Bool, true, "yes")
    same(took(), ["store.removeSession"], "then the session goes")
    same(world.kinds(), ["sessionGone", "project"], "the page hears it")
    same(await world.says("session.rename", ["session": id(1), "name": "x"]), "not_now", "it is gone")

    _ = await world.call("preview.open", ["project": "shop-1", "path": "index.html"])
    _ = took()
    world.desk.during = { let busy = await world.session(2); busy.busy = true }
    same(await world.says("project.remove", ["project": "shop-1"]), "other_running", "it began to work while the question was open")
    world.desk.during = { same(await world.says("project.add"), "not_now", "one panel at a time") }
    world.made[id(2)]?.busy = false
    _ = took(); _ = world.events()
    same(await world.says("project.remove", ["project": "shop-1"]), "ok", "and is idle again")
    await settle()
    same(took(), ["sleep 2", "close", "store.removeProject shop-1", "copies gone shop-1"], "everything of it goes")
    same(world.kinds(), ["sessionGone", "projectGone"], "in this order")
    check(world.desk.questions.last?.message.contains("files in the folder stay") == true, "the question says what stays")

    world.desk.during = nil
    _ = took()
    let game: [String: Any] = ["project": "p-2", "path": "a/Game.app"]
    same(await world.says("open", game, clicks: 1), "ok", "an app")
    same(world.desk.questions.last?.title, "Open “Game.app”?", "asks")
    same(took(), ["start /work/p-2 a/Game.app"], "and is opened")
    world.desk.yes = false
    same((await { world.clicks = 1; return await world.call("open", game) }()).answer as? [String: Bool], ["opened": false], "or not")
    let asked = world.desk.questions.count
    same(await world.says("open", ["project": "p-2", "path": "index.html"], clicks: 1), "ok", "a page")
    same(world.desk.questions.count, asked, "opens without a question")
    same(await world.says("open", ["project": "p-2", "path": "run.sh"], clicks: 1), "not_now", "nothing else is opened")
    same(await world.says("show", ["project": "p-2", "path": "missing"]), "not_now", "a path that is not safe or not there")
    _ = took()
    _ = await world.call("show", ["project": "p-2"]); _ = await world.call("show", ["place": "omp"])
    same(took(), ["show /work/p-2 -", "show /data/code/omp -"], "Finder")
    same(await world.says("show", ["project": "p-2", "path": ".git", "copy": 3]), "ok", "something in the copy from before a request")
    same(took(), ["show /copies/p-2/3 .git"], "in the folder of the copy")
    same(await world.says("show", ["project": "p-2", "path": ".git", "copy": 2]), "not_now", "a copy that is gone")

    // In the middle of a request: its copy gets an end, so that one can go back in this project later.
    let cut = World(["shop-1", "p-2"]), working = await cut.session(1)
    working.busy = true; working.request = 7
    _ = took()
    same(await cut.says("session.delete", ["session": id(1)]), "ok", "a session that works")
    same(took(), ["sleep 1", "after 7", "store.removeSession"], "the end of omp, of the copy of this very request and of the session")
    world.desk.folder = URL(fileURLWithPath: "/")
    same(await world.says("project.add"), "folder_too_wide", "the whole disk is no project")
}

@MainActor func goingBack() async {
    let world = World(["shop-1", "shop-1", "p-2"]), mine = await world.session(1), other = await world.session(2)
    _ = await world.call("hello"); await settle()
    let go: [String: Any] = ["project": "shop-1", "request": 2, "replaceYours": true]
    other.busy = true
    same(await world.says("restore.go", go, clicks: 1), "other_running", "not while something works")
    other.busy = false
    mine.awake()
    _ = await world.call("preview.open", ["project": "shop-1", "path": "index.html"])
    _ = world.events(); _ = took()
    world.restore.result = .success(CodeBackDone(undo: 4, kept: ["a"], conversations: [.init(session: id(2), request: 2, entry: "e-1")]))
    world.restore.during = {
        same(await world.says("send", ["session": id(2), "text": "x", "when": "now"]), "not_now", "nothing starts meanwhile")
        same(await world.says("restore.go", go, clicks: 1), "not_now", "nor a second way back")
        same(await world.says("send", ["session": id(3), "text": "x", "when": "now"]), "ok", "another project does")
    }
    let answer = await world.call("restore.go", go)
    same(answer.error, "need_click", "a click")
    world.clicks = 1
    let done = await world.call("restore.go", go)
    same((done.answer as? [String: Any])?["kept"] as? [String], ["a"], "the answer")
    same(took().filter { !$0.hasPrefix("send") }, ["hold true", "hold true", "go 2 undo 4 replace", "hold false", "hold false", "back 2 2 e-1", "reload"], "the way back")
    check(Set(world.kinds()).isSuperset(of: ["draft", "restore", "project"]), "the page hears it")
    world.restore.during = nil
    for (code, back) in [(CodeErrorCode.back_failed, true), (.back_partly, false)] {
        world.restore.result = .failure(CodeError(code))
        same(await world.says("restore.go", go, clicks: 1), code.rawValue, "\(code)")
        same(took().contains { $0.hasPrefix("giveBack") }, back, "\(code): the number")
    }
    same(await world.says("send", ["session": id(2), "text": "x", "when": "now"]), "ok", "and work goes on")
}

@MainActor func previews() async {
    let world = World(), mine = await world.session(1)
    mine.awake(pid: 77)
    let open: [String: Any] = ["project": "shop-1", "port": 5173]
    same(await world.says("preview.open", open), "not_now", "a port that was not offered")
    _ = took()
    _ = await world.call("preview.find", ["project": "shop-1"])
    same(await world.says("preview.open", open), "ok", "one that was")
    same(await world.says("preview.open", ["project": "shop-1", "port": 22]), "not_now", "another one")
    world.preview.found.apps = ["out/Timer.app", "broken"]
    same(((await world.call("preview.find", ["project": "shop-1"])).answer as? [String: Any])?["apps"] as? [String], ["out/Timer.app"], "only apps that can be opened")
    _ = await world.call("preview.place", ["x": 1, "y": 2, "w": 300, "h": 200, "radius": 8, "visible": true])
    _ = await world.call("preview.place", ["x": 1, "y": 2, "w": 0, "h": 200, "radius": 8, "visible": true])
    world.center.pageGone()
    world.center.pageReleased()
    same(took(), ["pages [77]", "open 5173", "pages [77]", "place 300 true", "place 0 false", "place 0 false", "place 0 false", "close"], "the preview")
}

@MainActor func quitting() async {
    let world = World(["shop-1", "p-2"])
    func may(_ how: CodeLeaving) -> Bool? { var out: Bool?; world.bridge.mayLeave(how) { out = $0 }; return out }
    same(may(.quit), true, "nothing works, so nobody is asked")
    same(world.desk.questions.count, 0, "nobody was")
    let mine = await world.session(1), other = await world.session(2)
    mine.awake(); check(world.center.leaving(.quit) == nil, "an idle omp needs no question")
    mine.busy = true
    same(may(.quit), true, "yes, at once")
    world.desk.yes = false
    same(may(.quit), false, "no")
    same(world.desk.questions.map(\.button), ["Quit Anyway", "Quit Anyway"], "asked each time")
    same(world.center.leaving(.quit)?.title, "Code is still working on “Session 1”. Quit anyway?", "one session")
    other.busy = true
    same(world.center.leaving(.close)?.title, "Code is still working on 2 sessions. Close anyway?", "two")
    check(world.center.leaving(.reload)?.message.contains("goes on") == true, "a reload stops nothing")

    // Two real programs instead of omp: one ends when it is told to, one never.
    func program() -> pid_t {
        var pid: pid_t = 0
        var words: [UnsafeMutablePointer<CChar>?] = [strdup("sleep"), strdup("30"), nil]
        posix_spawn(&pid, "/bin/sleep", nil, nil, &words, nil)
        words.forEach { free($0) }
        return pid
    }
    let quick = program(), stubborn = program()
    mine.pid = quick; other.pid = stubborn
    mine.sleepsAtOnce = false; other.sleepsAtOnce = false
    mine.onEvents = { _ in kill(quick, SIGTERM); var status: Int32 = 0; waitpid(quick, &status, 0) }
    let start = Date()
    world.center.endAll(within: 0.5)
    let took = Date().timeIntervalSince(start)
    check(took >= 0.4 && took < 1.5, "quitting waits, but not forever (\(took))")
    other.pid = nil
    let again = Date()
    mine.pid = nil
    world.center.endAll(within: 3)
    check(Date().timeIntervalSince(again) < 0.2, "with no omp it does not wait")
    kill(stubborn, SIGKILL)
}

/// With a real web view: what the page gets is what was sent.
@MainActor func page() async {
    func push(_ batch: [String: Any], _ web: WKWebView?) async -> CodePush {
        await withCheckedContinuation { done in CodeBridge.push(batch, into: web) { done.resume(returning: $0) } }
    }
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    let web = WKWebView(frame: .zero, configuration: configuration)
    func run(_ script: String) async -> Any? { try? await web.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page) }
    let hostile = "\"'`${1+1}</script>\u{2028}\\ü\u{0}"
    let batch = CodeEvent.batch([.text(session: id(1), id: "i-1", add: hostile), .live(session: id(1), set: ["goal": NSNull(), "loop": true])], seq: 7)
    same(await push(batch, nil), .missing, "no web view")
    same(await push(batch, web), .missing, "a page without the section")
    _ = await run("window.__hsCode = { push(batch) { window.got = batch; return new Promise(() => {}); } }; return 1;")
    same(await push(batch, web), .taken, "a page with it, and its promise is not waited for")
    let got = await run("const [text, live] = got.events; return [got.seq, text.add, live.set.goal === null, live.set.loop === true].map(String);")
    same(got as? [String] ?? [], ["7", hostile, "true", "true"], "values, not program text")
    _ = await run("window.__hsCode = { push() { throw new Error('no'); } }; return 1;")
    same(await push(batch, web), .failed, "a page that fails")
}

Task { @MainActor in
    await contract()
    await sizes()
    await clicks()
    await loosening()
    await trust()
    await abilities()
    await batches()
    await rules()
    await rest()
    await notices()
    await removing()
    await goingBack()
    await previews()
    await quitting()
    await page()
    print(bad == 0 ? "✓ code bridge: \(good) checks" : "✗ code bridge: \(bad) of \(good + bad) checks failed")
    exit(bad == 0 ? 0 : 1)
}
_ = NSApplication.shared
RunLoop.main.run()
