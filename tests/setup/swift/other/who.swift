import AppKit

// `CodeServers` is in the file of the preview, and this is what the preview needs. Nothing here shows a page or opens a browser.
enum DevHarness { static let isEnabled = true }
enum ExternalOpener { static func open(_ url: URL, via: String, window: NSWindow?, _ done: @escaping (Bool, String?) -> Void) { done(false, nil) } }

/// Who may be an engine at all. Whoever may not is not asked a single thing.
@MainActor func testWho() async {
    @MainActor func refused(_ other: SetupOther, _ port: Int, _ problem: SetupOtherEngine.Problem, _ what: String, line: Int = #line) async {
        let found = await other.search(port: port)
        check(found.count == 1 && found[0].problem == problem && found[0].models.isEmpty && found[0].context == nil, "\(what): \(found)", line: line)
        check(await other.again(port) == nil, "\(what): nor can it be taken", line: line)
    }
    // Nobody.
    same(await engine(1).search(port: 1).count, 0, "nobody is there: no error, nothing found")
    // S6: a child of Capiz, as omp and all that omp starts.
    let child = Server(kitFolder + "/fake_engine.py", ["--as", "ollama"])
    await refused(engine(child.port), child.port, .project, "a child of Capiz")
    let own = engine(child.port); own.own = { child.port }
    await refused(own, child.port, .omlx, "Capiz's own oMLX")
    same(child.requests.count, 0, "it was asked nothing"); child.stop()

    let one = Away.at("one/ollama")
    // S7, S8: a server of a project, the oMLX app, Hermes. Who it is counts, not the number of the port.
    await refused(engine(one.port, never: SetupOther.Never(hermes: { nil }, app: { nil }, ofProject: { $0 == one.pid })), one.port, .project, "a server that omp left behind")
    await refused(engine(one.port, never: SetupOther.Never(hermes: { nil }, app: { one.pid }, ofProject: { _ in false })), one.port, .omlx, "the oMLX app")
    await refused(engine(one.port, never: SetupOther.Never(hermes: { one.pid }, app: { nil }, ofProject: { _ in false })), one.port, .not_engine, "the gateway of Hermes, whatever its port")
    // A dev run knows only the port that it was told, also if somebody types another one.
    same(await SetupOther(data: newFolder("dev"), places: .only(nil), never: nobody).search(port: one.port).count, 0, "no port at all")
    same(await SetupOther(data: newFolder("dev"), places: .only(1), never: nobody).search(port: one.port).count, 0, "another port")
    same(one.asked, [], "none of these asked it anything")
    same(await SetupOther(data: newFolder("dev"), places: .only(one.port), never: nobody).search(port: nil).count, 1, "that very port")

    // S9: by itself Capiz asks only programs that it knows by the name of their file.
    let helper = Away.at("four/helper"), script = Away.plays("ollama"), llama = Away.at("three/llama-server"), all = engine(one.port, helper.port, script.port, llama.port)
    let found = await all.search(port: nil)
    same(found.map(\.engine.name), ["Ollama", "llama.cpp"], "two that it knows"); same(found.map(\.seat.port), [one.port, llama.port], "in the order of the ports")
    same(helper.asked + script.asked, [], "the others were not even asked")
    check(await all.again(helper.port) == nil, "and can't be taken"); same(helper.asked, [], "without being asked")
    same(await all.search(port: helper.port).first?.engine.name, "helper", "with its port typed it is found"); check(!helper.asked.isEmpty, "and asked")
    check(await all.again(llama.port) != nil, "what was found before is still known")
    [helper, script, llama].forEach { $0.stop() }

    // S3: two at one port. The second one gets what is meant for the first, so neither is asked.
    let before = one.asked.count, second = Away.at("four/helper", port: one.port, host: "::1")
    let both = engine(one.port)
    await refused(both, one.port, .shared, "a second program at its port")
    same(await both.search(port: nil).first?.engine.name, "Ollama", "also by itself it says so, by the name that is known")
    same(one.asked.count, before, "the first was asked nothing"); same(second.asked, [], "nor the second")
    second.stop(); one.stop()
    let a = Away.at("four/helper"), b = Away.at("four/helper", port: a.port, host: "::1")
    same(await engine(a.port).search(port: nil).count, 0, "two that nobody knows"); a.stop(); b.stop()
}

/// S7: which programs have to do with a project of Code. omp has started them, and some are left when it ends.
@MainActor func testOfProject() async {
    let project = newFolder("project").resolvingSymlinksInPath(), deep = project.appendingPathComponent("a/b"), beside = URL(fileURLWithPath: project.path + "-2")
    for folder in [deep, beside] { try! FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    func isOf(_ pid: Int32) -> Bool { CodeServers.isOf(["/nowhere", project.path], pid) }
    for (folder, isOne) in [(project, true), (deep, true), (beside, false), (project.deletingLastPathComponent(), false)] {
        let one = Away.plays("ollama", folder: folder)
        same(isOf(one.pid), isOne, "a server that works in \(folder.lastPathComponent)")
        let found = await engine(one.port, never: SetupOther.Never(hermes: { nil }, app: { nil }, ofProject: isOf)).search(port: one.port)
        same(found.first?.problem, isOne ? .project : nil, "and what the search makes of it"); same(one.asked.isEmpty, isOne, "asked only if it is none")
        one.stop()
    }
    // Its file lies in a project; or omp's helper has started it.
    let one = Away.at("one/ollama"), helper = Away.at("five/omp-darwin-arm64"), root = engines.appendingPathComponent("one").resolvingSymlinksInPath().path
    check(CodeServers.isOf([root], one.pid) && !CodeServers.isOf([root + "x", String(root.dropLast())], one.pid) && !CodeServers.isOf([], one.pid), "a program that was built in a project")
    check(CodeServers.isOf([], helper.pid), "the helper itself"); one.stop(); helper.stop()
    // The shell works in the project, what it has started does not.
    let shell = Process(), pipe = Pipe()
    (shell.executableURL, shell.arguments, shell.standardOutput, shell.currentDirectoryURL) = (URL(fileURLWithPath: "/bin/sh"), ["-c", "(cd / && exec /bin/sleep 60) & echo $!; wait"], pipe, project)
    try! shell.run()
    let pid = Int32(String(decoding: pipe.fileHandleForReading.availableData, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
    await pause(0.2)
    check(pid > 1 && isOf(pid) && !CodeServers.isOf([beside.path], pid), "one that was started from a project"); kill(pid, SIGTERM); shell.waitUntilExit()
}

/// S4, S5, S10: the same program as the one that was taken, and nobody else, also after a restart of either side.
@MainActor func testAgain() async {
    let data = newFolder("again"), first = Away.at("one/ollama"), port = first.port, other = engine(port, data: data)
    let found = await other.search(port: nil)
    same(await other.stillThere(), nil, "nothing is taken yet"); same(other.isOn, false, "nor in use")
    _ = other.take(found[0], context: nil, none)
    same(await other.stillThere(), port, "from the click on"); same(await other.look().models.map(\.id), ["llama3.2:3b"], "its model")

    // Another file at its port, between the look and the question.
    first.stop()
    same(await other.stillThere(), nil, "it has ended: nothing is sent")
    let thief = Away.at("two/ollama", port: port)
    same(await other.stillThere(), nil, "nor to who came after it")
    var state = await other.look()
    check(state.state == .missing && state.error == .omlx_other && state.port == port && state.other?.name == "Ollama", "something else is there: \(state)")
    same(other.engine("")?.problem, .changed, "the page can say it"); same(thief.asked, [], "it was asked nothing at all")
    check(!other.isStill(found[0]), "a question that was open meanwhile is about nobody any more")
    // The person chooses once more: what is there now, and not what an old search saw.
    same(await other.again(port)?.program.hasSuffix("/two/ollama"), true, "the known port can be taken again")
    thief.stop()
    state = await other.look()
    check(state.state == .off && state.error == .omlx_off && other.engine("")?.problem == .off, "nobody is there")
    // A compiled program is the same one after its restart, and after one of Capiz.
    let back = Away.at("one/ollama", port: port)
    same(await other.look().state, .ready, "it goes on by itself"); same(await other.stillThere(), port, "and can be asked")
    let next = engine(port, data: data)
    check(await next.stillThere() == nil && next.isOn, "Capiz was started again: known, but not looked at yet"); same(await next.look().state, .ready, "the same program")
    // The right file, but omp has started it, perhaps with other models.
    let guarded = engine(port, data: data, never: SetupOther.Never(hermes: { nil }, app: { nil }, ofProject: { $0 == back.pid })), asked = back.asked.count
    same(await guarded.look().error, .omlx_other, "who started it counts at each new start"); same(back.asked.count, asked, "it was asked nothing")
    // Nobody joins it unseen.
    let joins = Away.at("four/helper", port: port, host: "::1")
    same(await next.stillThere(), nil, "a second one at its port")
    state = await next.look()
    check(state.error == .omlx_other && next.engine("")?.problem == .shared, "the look says it: \(state)"); same(joins.asked, [], "the second one was asked nothing"); same(back.asked.count, asked, "nor the first")
    joins.stop(); back.stop()

    // The same, but its socket is open in no process: only a connection shows who gets it.
    let wide = Away.at("one/ollama", host: "all"), open = engine(wide.port)
    _ = open.take(await open.search(port: nil)[0], context: nil, none)
    same(await open.look().state, .ready, "an Ollama at all addresses"); same(await open.stillThere(), wide.port, "it is alone")
    // "?" is a connection without a word: the look at where one ends up.
    func words() -> Int { wide.asked.filter { $0 != "?" }.count }
    let known = words()
    let hidden = Away.at("four/helper", port: wide.port, host: "hidden")
    same(OmlxClient.listeners(on: wide.port), [wide.pid], "nobody else is seen at its port")
    same(await open.stillThere(), nil, "and still nothing is sent"); same(await open.look().error, .omlx_other, "the look says it"); same(open.engine("")?.problem, .shared, "so does the page")
    same(await open.search(port: wide.port).first?.problem, .shared, "a search too"); same(words(), known, "nobody was asked anything"); hidden.stop()
    same(await open.look().state, .ready, "alone again"); same(await open.stillThere(), wide.port, "and it goes on"); wide.stop()

    // A script: the path is only that of Python, so it counts as this very process.
    let place = newFolder("script"), script = Away.plays("bare"), one = engine(script.port, data: place)
    _ = one.take(await one.search(port: script.port)[0], context: 32_768, none)
    same(await one.look().state, .ready, "a script"); same(await engine(script.port, data: place).look().state, .ready, "Capiz was started again, the script was not")
    let old = await one.search(port: script.port)
    script.stop()
    let restarted = Away.plays("bare", port: script.port)
    check(!one.isStill(old[0]), "a question about the one before")
    check(await one.again(script.port) == nil, "nor is it the one that the search saw"); let heard = restarted.asked.count
    state = await one.look()
    check(state.state == .missing && one.engine("")?.problem == .changed, "the same path, but another start: \(state)"); same(restarted.asked.count, heard, "it was asked nothing")
    let anew = await one.again(script.port)
    check(anew != nil, "after that it can be taken again")
    if let anew { _ = one.take(anew, context: nil, none) }
    same(await one.look().models.map(\.context), [32_768, 32_768], "with the number that was typed for it"); restarted.stop()

    // A compiled program that nobody knows can be a proxy: another start, perhaps with another engine behind it.
    let folder = newFolder("proxy"), proxy = Away.at("four/helper"), two = engine(proxy.port, data: folder)
    _ = two.take(await two.search(port: proxy.port)[0], context: nil, none)
    same(await two.look().state, .ready, "the one that was taken"); same(await engine(proxy.port, data: folder).look().state, .ready, "also after a new start of Capiz")
    proxy.stop()
    let next2 = Away.at("four/helper", port: proxy.port)
    state = await two.look()
    check(await two.stillThere() == nil && state.error == .omlx_other && two.engine("")?.problem == .changed, "the same file, started again: \(state)"); same(next2.asked, [], "it was asked nothing"); next2.stop()
}

/// S11: it ends, or somebody joins it, while an omp works and asks without another look of Capiz.
@MainActor func testGone() async {
    let one = Away.at("one/ollama"), other = engine(one.port)
    var gone = 0
    other.onGone = { gone += 1 }
    other.beat = 0.3
    _ = other.take(await other.search(port: nil)[0], context: nil, none)
    _ = await other.look()
    await pause(1)
    same(gone, 0, "all is well, also after several looks"); check(await other.stillThere() != nil, "it is still the same")
    let joins = Away.at("four/helper", port: one.port, host: "::1")
    await until("somebody who joins is seen") { gone == 1 }
    same(await other.stillThere(), nil, "nothing is sent any more"); joins.stop()
    same(await other.look().state, .ready, "alone again"); same(gone, 1, "that is no loss")
    other.beat = 60
    _ = await other.look()
    await pause(0.6)                                    // the last short beat is over: from now on only the kernel can tell it
    one.stop(); let began = Date()
    await until("its end is heard") { gone == 2 }
    check(Date().timeIntervalSince(began) < 5, "at once: \(Date().timeIntervalSince(began)) s")
    same(await other.look().state, .off, "it is off"); same(gone, 2, "told once")

    // The look itself finds it out: whoever knows the port has to hear that too.
    let two = Away.at("one/ollama", port: one.port); _ = await other.look(); let last = gone
    let joinsTwo = Away.at("four/helper", port: one.port, host: "::1")
    same(await other.look().error, .omlx_other, "two at one port"); same(gone, last + 1, "told, although nobody has waited for the next beat")
    joinsTwo.stop()
    let wide = Away.at("one/ollama", host: "all"), open = engine(wide.port); var lost = 0; open.beat = 0.3; open.onGone = { lost += 1 }
    _ = open.take(await open.search(port: nil)[0], context: nil, none); _ = await open.look(); await pause(1); same(lost, 0, "nobody hides there")
    let hidden = Away.at("four/helper", port: wide.port, host: "hidden"); await until("somebody who hides is noticed") { lost == 1 }; hidden.stop(); wide.stop()
    // One that is not in use any more is left alone.
    _ = await other.look(); let count = two.asked.count, before = gone
    other.rest(nil); same(await other.look().state, .off, "not in use"); two.stop(); await pause(0.3)
    same(gone, before, "nobody waits for its end"); same(two.asked.count, count, "and nobody asks it")
}

/// It is only busy: that is no other program, and the window can be used meanwhile. But nothing goes out before a connection has ended up in it.
@MainActor func testHalted() async {
    let one = Away.plays("ollama"), other = engine(one.port), port = one.port
    _ = other.take(await other.search(port: port)[0], context: nil, none)
    same(await other.look().state, .ready, "it is there"); same(await other.stillThere(at: port + 1, seconds: 1), .omlx_other, "not at another port")
    one.halt(2)
    let held = await holdsUp {
        let began = Date()
        same(await other.stillThere(at: port, seconds: 0.4), .busy, "it takes no connection"); check(Date().timeIntervalSince(began) < 1.5, "nobody waits longer than he wants")
        same(await other.stillThere(at: port, seconds: 20), nil, "proved as soon as it does"); check(Date().timeIntervalSince(began) > 1.5, "not before that")
    }
    check(held < 0.5, "the window waited \(held) s")
    one.halt(1.5)
    let late = Task { await other.stillThere(at: port, seconds: 20) }
    await pause(0.3); other.rest(none)
    same(await late.value, .omlx_other, "the owner went back to oMLX meanwhile"); one.stop()
}
