import Foundation

// Every transition of the state machine (CODE-PLAN.md, section 5), one after the other, with frames made by hand.

private func code(_ body: () async throws -> Void) async -> CodeErrorCode? {
    do { try await body(); return nil } catch { return (error as? CodeError)?.code ?? .bad_request }
}
private func step(_ item: CodeItem?) -> CodeItem.Step? { if case .step(let step)? = item?.body { return step } else { return nil } }
private func answers(_ items: [CodeItem]) -> [CodeItem.Answer] { items.compactMap { if case .answer(let answer) = $0.body { return answer } else { return nil } } }

@MainActor func transitions() async {
    speed()
    await starting()
    await saving()
    await onlyWhenSettled()
    await goals()
    await questions()
    await stopping()
    await dying()
    await closing()
    await goingOn()
    await wrapping()
    await commands()
    await notLost()
    await ownersTime()
    await goingBack()
    await settings()
    planFiles()
    insides()
    names()
    pieces()
}

// MARK: - asleep, starting, broken

@MainActor private func starting() async {
    var desk = Desk()
    eq(desk.phase, .asleep, "a new session")
    check(!desk.session.busy, "a new session is not busy")
    await desk.ready()
    eq(desk.page.phases, [.asleep, .starting, .idle], "first key")
    eq(desk.link.plans.count, 1, "starts of omp")

    // A request wakes omp and waits for it. It is on the page at once.
    desk = Desk()
    desk.link.getsReady = false
    let id = try! await desk.session.send(CodeMessage(text: "Make a page\nwith a menu"))
    eq(desk.phase, .starting, "phase right after the first request")
    check(desk.session.busy, "busy as soon as something was sent")
    eq(desk.items.map(\.id), [id], "the message is there")
    eq(desk.session.info.name, "Make a page …", "named after the first words")
    eq(await code { _ = try await desk.session.send(CodeMessage(text: "more")) }, .not_now, "only one request waits for the start")
    await desk.wait(5_000)
    eq(desk.phase, .starting, "it waits")
    desk.link.greet()
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(desk.page.phases, [.asleep, .starting, .saving, .working], "from the start to the work")
    eq(desk.restore.log, ["before 1"], "the copy is made before omp gets the request")
    eq(desk.page.copies, 1, "the list of copies is told to be new")

    // Stopped while omp starts: as if it had not been sent.
    desk = Desk()
    desk.link.getsReady = false
    _ = try! await desk.session.send(CodeMessage(text: "never mind", images: [CodeImage(mime: "image/png", base64: "AAAA")]))
    await desk.rest()
    let back = await desk.session.stop()
    eq(back, [CodeWaiting(text: "never mind", images: [CodeImage(mime: "image/png", base64: "AAAA")], when: .now)], "text and picture come back")
    check(!desk.session.busy, "nothing is under way any more")
    eq(desk.items.map(\.gone), [true], "the message is marked")
    desk.link.greet()
    await desk.wait(1_000)
    eq(desk.phase, .idle, "omp is there all the same")
    check(!desk.link.sent.contains { $0["type"] as? String == "prompt" }, "nothing was sent")
    eq(desk.store.nextRequest(project: desk.session.info.project), 1, "the number is free again")
    desk.compare("stopped at the start")

    // Something is missing: the request waits for "Try again".
    desk = Desk()
    desk.host.problem = .needs_key
    _ = try! await desk.session.send(CodeMessage(text: "Hello"))
    await desk.wait(100)
    eq(desk.phase, .broken, "no key")
    eq(desk.session.info.error, .needs_key, "the reason")
    check(!desk.session.busy, "another session may work meanwhile")
    eq(await code { _ = try await desk.session.send(CodeMessage(text: "Hello?")) }, .not_now, "the first one still waits")
    desk.host.problem = nil
    desk.session.retry()
    eq(desk.phase, .starting, "Try again")
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(desk.items.count, 1, "the message is not there twice")
    eq(desk.session.info.error, nil, "the reason is gone")
    desk.compare("try again")

    // omp ends before it is ready.
    desk = Desk()
    desk.link.getsReady = false
    desk.session.warm()
    await desk.rest()
    desk.link.die(ready: false)
    await desk.rest()
    eq(desk.phase, .broken, "omp did not start")
    eq(desk.session.info.error, .start_failed, "the reason")
    desk.link.getsReady = true
    desk.session.retry()
    await desk.until("idle") { desk.phase == .idle }

    // Ended and needed again at once: the new one waits until the old one is gone. `FakeLink` complains otherwise.
    desk.link.stopsAtOnce = false
    var done = false
    desk.session.sleep(within: 5) { done = true }
    eq(desk.phase, .asleep, "asleep at once")
    desk.session.warm()
    await desk.wait(500)
    eq(desk.phase, .starting, "waits for the old one")
    desk.link.say(["type": "agent_start"])
    eq(desk.phase, .starting, "the last words of the old one do not count")
    desk.link.leave()
    await desk.until("idle") { desk.phase == .idle }
    check(done, "sleep tells when omp is gone")
    eq(desk.link.plans.count, 3, "each start once")

    // Capiz itself did not let it start. Why stands in the conversation, once, however often it is tried.
    desk = Desk()
    desk.link.getsReady = false
    _ = try! await desk.session.send(CodeMessage(text: "Hello"))
    for _ in 0..<3 {
        await desk.until("a start") { desk.link.up }
        desk.link.refuse("models.yml is your own version")
        await desk.rest()
        eq(desk.phase, .broken, "it did not start"); eq(desk.session.info.error, .start_failed, "the reason of the session")
        eq(desk.notices.map(\.text), ["models.yml is your own version"], "the reason in the conversation"); eq(desk.notices.first?.level, .warn, "as a warning")
        eq(desk.items.last?.request, 1, "at the request that waits")
        desk.compare("not started")
        desk.session.retry()
    }
    await desk.until("a start") { desk.link.up }
    desk.link.greet()
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(desk.notices.count, 1, "then the request goes on")
    // The same if there is not even a plan, for example because the model of another engine reads too little at once.
    desk = Desk()
    desk.host.problem = .start_failed; desk.host.why = "This model can read too little"
    _ = try! await desk.session.send(CodeMessage(text: "Hello"))
    for _ in 0..<2 {
        await desk.until("broken") { desk.phase == .broken }
        await desk.rest()
        eq(desk.session.info.error, .start_failed, "no plan"); eq(desk.link.plans.count, 0, "nothing was started")
        eq(desk.notices.map(\.text), ["This model can read too little"], "why stands in the conversation, once"); eq(desk.notices.first?.level, .warn, "as a warning")
        desk.compare("no plan")
        desk.session.retry()
    }
    await desk.until("broken") { desk.phase == .broken }
    desk.host.problem = nil
    desk.session.retry()
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(desk.link.take("prompt")?.command["message"] as? String, "Hello", "then the request goes on")
    // Without words of Capiz there is only the error, as ever.
    desk = Desk()
    desk.host.problem = .omlx_off
    desk.session.warm()
    await desk.until("broken") { desk.phase == .broken }
    eq(desk.notices.count, 0, "no sentence")
    // What omp says of itself stands in its output, as ever.
    desk = Desk()
    desk.link.getsReady = false
    for end in [{ desk.link.die(ready: false) }, { desk.link.refuse(nil) }] {
        desk.session.warm()
        await desk.until("a start") { desk.link.up }
        end()
        await desk.rest()
        eq(desk.phase, .broken, "it did not start"); eq(desk.notices.count, 0, "nothing to tell")
    }

    // The model that omp has does not know the conversation any more.
    desk = Desk()
    let prompt = await desk.ask("Hello")
    desk.link.say(Frame.answer("m", "Hello!"), Frame.end, Frame.done(prompt), Frame.settled)
    await desk.until("idle") { desk.phase == .idle }
    for _ in 0..<2 {
        desk.session.sleep(within: 1) {}
        await desk.wait(100)
        await desk.ready()
    }
    eq(desk.notices.map(\.code), [.session_lost], "said once, not at every start")
}

// MARK: - The copy

@MainActor private func saving() async {
    // Stopped while the copy is made.
    var desk = Desk()
    await desk.ready()
    desk.restore.holds = true
    _ = try! await desk.session.send(CodeMessage(text: "one"))
    await desk.rest()
    eq(desk.phase, .saving, "the copy takes its time")
    eq(await code { _ = try await desk.session.send(CodeMessage(text: "two")) }, .not_now, "nothing can be sent meanwhile")
    eq(await desk.session.stop().map(\.text), ["one"], "the text comes back")
    eq(desk.phase, .stopping, "until the copy is done")
    desk.restore.gate?.resume()
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.restore.log, ["before 1", "drop 1"], "the copy is not needed")
    eq(desk.page.copies, 2, "the list of copies, before and after")
    check(!desk.link.sent.contains { $0["type"] as? String == "prompt" }, "omp never got it")
    desk.restore.holds = false
    await desk.ask("three")
    eq(desk.items.last { if case .user = $0.body { return true } else { return false } }?.request, 1, "the number is used again")

    // No copy: the work goes on without a way back.
    desk = Desk()
    desk.restore.error = .copy_failed
    let id = await desk.ask("Hello")
    desk.link.say(Frame.answer("m", "Hi."), Frame.end, Frame.done(id))
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.notices.map(\.code), [.copy_failed], "the owner hears of it")
    eq(desk.results.map(\.point), [false], "no way back")
    eq(desk.restore.log, ["before 1"], "and no list of changes")

    // A disk that can't: said once.
    desk = Desk()
    desk.restore.error = .copies_none
    for text in ["one", "two"] {
        let id = await desk.ask(text)
        desk.link.say(Frame.answer("m-\(text)", "Fine."), Frame.end, Frame.done(id))
        await desk.until("idle") { desk.phase == .idle }
    }
    eq(desk.notices.map(\.code), [.copies_none], "said once")

    // omp dies while the copy is made. "Try again" goes on with the same request and the same copy.
    desk = Desk()
    await desk.ready()
    desk.restore.holds = true
    _ = try! await desk.session.send(CodeMessage(text: "one"))
    await desk.rest()
    desk.link.die()
    await desk.rest()
    eq(desk.phase, .broken, "omp is gone")
    desk.session.retry()                                    // the copy is still being made
    await desk.wait(500)
    desk.restore.gate?.resume()
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    await desk.wait(2_000)
    eq(desk.link.sent.filter { $0["type"] as? String == "prompt" }.count, 1, "sent once")
    eq(desk.restore.log, ["before 1"], "one copy")
    eq(desk.phase, .working, "and it works")
    desk.compare("omp died while the copy was made")
}

// MARK: - The end

@MainActor private func onlyWhenSettled() async {
    // A command that goes on after the answer.
    let desk = Desk()
    var id = await desk.ask("Build it")
    eq(desk.phase, .working, "omp works")
    desk.link.say(Frame.step("c1", "bash", ["command": "make"]), Frame.update("c1", "one\n"), Frame.end("c1", "bash", "It goes on as job 1.", async: "running"))
    desk.link.say(Frame.answer("m1", "It is being built."), Frame.end, Frame.done(id, settled: false))
    await desk.wait(500)
    eq(desk.phase, .working, "the answer is not the end")
    check(desk.session.info.background, "it goes on in the background")
    let running = desk.session.unsaved.last
    eq(step(running)?.state, .running, "the command still runs")
    eq(step(running)?.tail, "one\n", "omp's words for the model are no output")
    await desk.wait(60_000)
    eq(desk.phase, .working, "also after a minute")
    desk.compare("in the background")
    desk.link.say(Frame.update("c1", "one\ntwo\n", async: "running"), Frame.update("c1", "one\ntwo\nthree\n", async: "completed"))
    await desk.wait(1_000)
    eq(desk.phase, .working, "omp has something to say about it")
    desk.link.say(["type": "agent_start"], Frame.answer("m2", "It is built."), Frame.end)
    await desk.wait(1_000)
    eq(desk.phase, .working, "agent_end is not the end")
    eq(desk.results.count, 0, "no result yet")
    desk.link.say(Frame.settled)
    eq(desk.phase, .wrapping, "now it is")
    check(!desk.session.info.background, "nothing goes on any more")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.results.map(\.summary), ["It is built."], "the last answer counts")
    let build = desk.items.compactMap(step).first
    eq(build?.state, .done, "the command is done")
    eq(build?.tail, "one\ntwo\nthree\n", "with its whole output")
    eq(desk.session.info.last?.request, 1, "the last request")
    desk.link.say(Frame.update("c1", "late\n", async: "completed"))
    eq(desk.items.compactMap(step).first?.tail, "one\ntwo\nthree\n", "a late word opens nothing again")
    desk.compare("settled")

    // A server that the agent started keeps omp from being quiet for ever (U17).
    id = await desk.ask("Start the server")
    desk.link.say(Frame.step("c2", "bash", ["command": "serve", "name": "web"]), Frame.end("c2", "bash", "Service web runs."), Frame.answer("m3", "It runs."), Frame.end,
                  Frame.done(id, settled: false))
    desk.link.state["isSettled"] = false
    await desk.wait(4_000)
    eq(desk.phase, .working, "it could still go on")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.results.count, 2, "a running server is no reason to wait")

    // A loop is one: only "Stop" ends it.
    id = await desk.ask("/loop Again and again")
    desk.link.say(["type": "loop_updated", "loop": ["state": "running"]], Frame.answer("m4", "Once."), Frame.end, Frame.done(id, settled: false))
    await desk.wait(60_000)
    eq(desk.phase, .working, "the loop goes on")
    check(desk.session.live.loop && desk.session.info.background, "and the page can say so")
    let stop = Task { @MainActor in await desk.session.stop() }
    await desk.until("the stop") { desk.link.waiting.contains { $0.command["type"] as? String == "abort_and_restore_queue" } }
    desk.link.state["isSettled"] = true
    desk.link.say(["type": "loop_updated", "loop": ["state": "paused"]])
    desk.link.take("abort_and_restore_queue")?.reply?(.success([:]))
    _ = await stop.value
    // omp only pauses it and would take the next message for a new loop, so Capiz ends it.
    await desk.until("the end of the loop") { desk.link.waiting.contains { $0.command["message"] as? String == "/loop off" } }
    eq(desk.phase, .wrapping, "no message gets in between")
    desk.link.say(["type": "loop_updated", "loop": NSNull()], ["type": "command_output", "text": "Loop mode disabled."])
    desk.link.take("prompt")?.reply?(.success(["agentInvoked": false]))
    await desk.until("idle") { desk.phase == .idle }            // omp has no end to report, so it is asked
    eq(desk.results.last?.state, .stopped, "stopped")
    check(!desk.session.live.loop, "no loop any more")
    id = await desk.ask("Something else")
    desk.link.say(Frame.answer("m5", "Said once."), Frame.end, Frame.done(id))
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.link.sent.filter { $0["message"] as? String == "/loop off" }.count, 1, "only a loop is ended")
}

@MainActor private func goals() async {
    let desk = Desk()
    await desk.ready()
    try! await desk.session.goal(.create(objective: "Three lines", budget: 5_000))
    check(desk.session.busy, "a goal is a request")
    await desk.until("the goal") { desk.link.waiting.contains { $0.command["type"] as? String == "goal" } }
    let goal = desk.link.take("goal")!
    eq(goal.command["objective"] as? String, "Three lines", "what omp gets")
    eq(goal.command["token_budget"] as? Int, 5_000, "the budget")
    eq(desk.restore.log, ["before 1"], "with a copy")
    goal.reply?(.success([:]))
    desk.link.state["isSettled"] = false
    let active: [String: Any] = ["type": "goal_updated", "goal": ["objective": "Three lines", "status": "active", "tokensUsed": 10]]
    for n in 1...3 {
        desk.link.say(active, ["type": "agent_start"], Frame.answer("g\(n)", "Line \(n)."), Frame.end)
        await desk.wait(8_000)
        eq(desk.phase, .working, "between two turns nothing says that it goes on")
    }
    eq(await code { try await desk.session.goal(.resume) }, .not_now, "it runs already")
    desk.link.say(["type": "goal_updated", "goal": ["objective": "Three lines", "status": "complete"]], Frame.settled)
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.results.map(\.state), [.completed], "it ends without prompt_result")
    eq(desk.session.live.goal?.state, .done, "the goal is reached")
    eq(answers(desk.items).count, 3, "every turn is there")
    desk.compare("goal")

    desk.link.state["isSettled"] = true

    // omp does not want it.
    try! await desk.session.goal(.resume)
    await desk.until("the goal") { desk.link.waiting.contains { $0.command["type"] as? String == "goal" } }
    desk.link.take("goal")?.reply?(.failure(CodeError(.not_now, detail: "No goal to resume")))
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.results.last?.state, .error, "refused")
    eq(desk.notices.last?.text, "No goal to resume", "omp's own words")
    eq(desk.notices.last?.code, nil, "that is no error of the model")
}

// MARK: - Questions

@MainActor private func questions() async {
    let desk = Desk(), id = await desk.ask("Clean up")
    // Two commands at once, and a question for each.
    desk.link.say(Frame.step("c1", "bash", ["command": "rm -rf build", "cwd": "sub"]), Frame.step("c2", "bash", ["command": "ls", "env": ["A": "1"]]),
                  Frame.approve("q1", "c1", "Allow tool: bash\nCommand: rm -rf bui"), Frame.approve("q2", "c2", "Allow tool: bash\nCommand: ls"))
    eq(desk.phase, .waiting, "a question is open")
    eq(desk.session.info.asks, 2, "both count")
    let asks = desk.session.asks
    eq(asks.first?.command, "rm -rf build", "the command comes from the call, not from omp's short title")
    eq(asks.first?.folder, ".", "it runs in the project: omp has no other folder for a command")
    check(asks.first?.detail?.contains("\"cwd\" : \"sub\"") == true, "a folder that the model names is only told")
    check(asks.last?.detail?.contains("\"A\"") == true, "what else changes its meaning")
    eq(desk.session.unsaved.compactMap(step).map(\.state), [.waiting, .waiting], "the steps wait")
    eq(await code { try await desk.session.answer(asks[0].id, .value("Yes")) }, .bad_request, "only omp's own words")
    try! await desk.session.answer(asks[0].id, .value("Deny"))
    eq(desk.phase, .waiting, "one is still open")
    eq(await code { try await desk.session.answer(asks[0].id, .value("Approve")) }, .ask_gone, "answered once")
    try! await desk.session.answer(asks[1].id, .value("Approve"))
    eq(desk.phase, .working, "all answered")
    eq(desk.link.waiting.compactMap { $0.command["value"] as? String }, ["Deny", "Approve"], "what omp gets")
    desk.link.say(Frame.end("c1", "bash", "Tool call denied by user: bash", error: true), Frame.end("c2", "bash", "a\n"))
    eq(desk.items.compactMap(step).map(\.state), [.refused, .done], "one was refused")

    // Another tool can have a `command` and a `cwd` too, and there the folder counts. So nothing is said about either: the owner sees what is sent.
    let remote: [String: Any] = ["command": "rm -rf releases/old", "cwd": "/srv/shop", "host": "shop.example"]
    for (n, tool) in ["mcp__server_run", "ssh"].enumerated() {
        desk.link.say(Frame.step("r\(n)", tool, remote), Frame.approve("qr\(n)", "r\(n)", "Allow tool: \(tool)\nArguments: {}"))
        let ask = desk.session.asks.first
        eq(ask?.tool, tool, "the tool")
        check(ask?.command == nil && ask?.folder == nil, "\(tool) is no command in the project folder")
        for (key, value) in remote { check(ask?.detail?.contains("\"\(key)\" : \"\(value)\"") == true, "\(tool): \(key) is shown") }
        try! await desk.session.answer(ask!.id, .value("Deny"))
        desk.link.say(Frame.end("r\(n)", tool, "Tool call denied by user", error: true))
    }

    // A form, before its step has begun, and without its number.
    let html = "<form><input name=a></form>"
    desk.link.say(["type": "message_update", "messageId": "m1", "assistantMessageEvent": ["type": "toolcall_start", "contentIndex": 0, "block": ["type": "toolCall", "id": "c3", "name": "ask"]]],
                  ["type": "message_update", "messageId": "m1", "assistantMessageEvent": ["type": "toolcall_end", "contentIndex": 0, "toolCall": ["id": "c3", "name": "ask", "arguments": ["html": html, "i": "Asking you"]]]],
                  ["type": "extension_ui_request", "id": "q3", "method": "form", "html": html])
    let form = desk.session.asks.first
    eq(form?.kind, .form, "a form")
    let asking = desk.session.unsaved.last
    eq(form?.item, asking?.id, "it belongs to the step")
    eq(step(asking)?.state, .waiting, "that waits")
    desk.link.say(Frame.step("c3", "ask", ["html": html]))
    eq(step(desk.session.unsaved.last)?.state, .waiting, "also when it begins")
    eq(step(desk.session.unsaved.last)?.title, "Asking you", "with its title")
    try! await desk.session.answer(form!.id, .form(["a": "b"]))
    eq((desk.link.waiting.last?.command["data"] as? [String: String]), ["a": "b"], "the values")
    eq(step(desk.session.unsaved.last)?.state, .running, "it goes on")

    // omp takes a question back.
    desk.link.say(["type": "extension_ui_request", "id": "q4", "method": "confirm", "title": "Sure?", "message": "Really", "timeout": 700])
    eq(desk.session.asks.first?.until, desk.clock.ms + 700, "the time limit")
    desk.link.say(["type": "extension_ui_request", "id": "x", "method": "cancel", "targetId": "q4"])
    eq(desk.page.gone.last?.why, .gone, "taken back")
    eq(desk.phase, .working, "nothing is open")

    // The end closes what is still open, before the result.
    desk.link.say(["type": "extension_ui_request", "id": "q5", "method": "input", "title": "Name"], Frame.end("c3", "ask", "ok"), Frame.answer("m2", "Done."), Frame.end, Frame.done(id))
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.session.info.asks, 0, "no question left")
    check(desk.link.waiting.contains { $0.command["id"] as? String == "q5" && $0.command["cancelled"] as? Bool == true }, "omp hears that nobody answers")
    desk.compare("questions")

    desk.link.say(["type": "extension_ui_request", "id": "u1", "method": "open_url", "url": "https://example.com/a"],
                  ["type": "extension_ui_request", "id": "u2", "method": "open_url", "url": "file:///etc/passwd"])
    eq(desk.host.links.map(\.absoluteString), ["https://example.com/a"], "only web pages are opened")
}

// MARK: - Stop

@MainActor private func stopping() async {
    // With a question and two messages that wait.
    var desk = Desk()
    let id = await desk.ask("Work")
    desk.link.say(Frame.delta("m1", "I beg"), Frame.step("c1", "bash", ["command": "ls"]), Frame.approve("q1", "c1", "Allow tool: bash"))
    let picture = CodeImage(mime: "image/png", base64: "AAAA")
    for (text, when) in [("now", CodeWhen.now), ("later", .after)] {
        let sending = Task { @MainActor in try? await desk.session.send(CodeMessage(text: text, images: [picture], when: when)) }
        await desk.until("the message") { desk.link.waiting.contains { $0.command["message"] as? String == text } }
        desk.link.say(["type": "queue_update", "steering": ["now"], "followUp": when == .after ? ["later"] : []])
        desk.link.take("prompt")?.reply?(.success([:]))
        let mine = await sending.value
        eq(desk.session.live.queue.last?.id, mine, "a message has the same id in the queue")
    }
    eq(desk.link.sent.compactMap { $0["streamingBehavior"] as? String }, ["steer", "followUp"], "now and after")
    let stop = Task { @MainActor in await desk.session.stop() }
    await desk.rest()
    eq(desk.phase, .stopping, "stopping")
    eq(desk.page.gone.map(\.why), [.stopped], "the question is closed at once")
    eq(await desk.session.stop(), [], "a second press does nothing")
    eq(await code { _ = try await desk.session.send(CodeMessage(text: "x")) }, .not_now, "nothing can be sent")
    // As in the recordings: the answer, and in the same moment the end.
    desk.link.take("abort_and_restore_queue")?.reply?(.success(["steering": [["text": "now"]], "followUp": [["text": "later"]]]))
    desk.link.say(Frame.end("c1", "bash", "Aborted: Cancelled", error: true), Frame.answer("m1", "I beg", stop: "aborted"), Frame.end, Frame.done(id, "aborted"), Frame.settled)
    eq(await stop.value, [CodeWaiting(text: "now", images: [picture], when: .now), CodeWaiting(text: "later", images: [picture], when: .after)], "with their pictures")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.results.map(\.state), [.stopped], "stopped")
    eq(desk.checks.ran, [], "nothing is checked")
    eq(answers(desk.items).map(\.end), [.aborted], "the text so far stays")
    eq(desk.items.compactMap(step).map(\.state), [.stopped], "the step did not fail")
    desk.compare("stopped")

    // omp does not react.
    desk = Desk()
    await desk.ask("Work")
    desk.link.say(Frame.delta("m1", "Half a sen"))
    desk.link.silent = ["abort_and_restore_queue", "get_state"]
    let hard = Task { @MainActor in await desk.session.stop() }
    await desk.wait(9_000)
    eq(desk.phase, .stopping, "it gets ten seconds")
    await desk.until("asleep") { desk.phase == .asleep }
    eq(await hard.value, [], "nothing to give back")
    check(!desk.link.up, "omp is ended")
    eq(desk.session.info.error, nil, "that was wanted")
    eq(desk.results.map(\.state), [.stopped], "stopped")
    eq(answers(desk.items).map(\.text), ["Half a sen"], "the text so far stays")
    eq(desk.restore.log, ["before 1", "after 1"], "the changes are listed")
    desk.compare("ended by force")
}

// MARK: - omp dies

@MainActor private func dying() async {
    let desk = Desk()
    await desk.ask("Work")
    desk.link.say(Frame.delta("m1", "Half a sen"), Frame.step("c1", "bash", ["command": "ls"]), Frame.step("c2", "bash", ["command": "x"]), Frame.approve("q1", "c2", "Allow tool: bash"))
    desk.restore.changed = [CodeChange(path: "a.txt", kind: .added)]
    desk.link.die()
    eq(desk.page.gone.map(\.why), [.gone], "the question is gone")
    await desk.until("broken") { desk.phase == .broken }
    eq(desk.session.info.error, .stopped_itself, "the reason")
    eq(desk.results.map(\.state), [.stopped], "the request has ended")
    eq(desk.results.map(\.files), [1], "with its changes")
    eq(answers(desk.items).map(\.text), ["Half a sen"], "the text so far stays")
    eq(desk.items.compactMap(step).map(\.state), [.stopped, .stopped], "nothing runs")
    check(!desk.session.busy, "not busy")
    desk.compare("omp died")
    // The next message starts it again.
    let id = await desk.ask("Go on")
    eq(desk.page.phases.suffix(4), [.broken, .starting, .saving, .working], "from broken to work")
    // While the request is being wrapped up.
    desk.checks.holds = true
    desk.link.say(Frame.answer("m2", "Yes."), Frame.end, Frame.done(id))
    await desk.until("the checks") { !desk.checks.ran.isEmpty }
    desk.link.die()
    desk.checks.holds = false
    desk.checks.gate?.resume()
    await desk.until("broken") { desk.phase == .broken }
    eq(desk.results.map(\.state), [.stopped, .completed], "it had ended properly")
    eq(desk.session.info.last?.request, 2, "and counts")
    // While nothing goes on.
    desk.session.retry()
    await desk.until("idle") { desk.phase == .idle }
    desk.link.die()
    await desk.rest()
    eq(desk.phase, .broken, "also when idle")
    eq(desk.results.count, 2, "without a new result")
    desk.compare("omp died while idle")
    await losing()
}

/// Capiz's own oMLX has another port: omp ends in the middle of its work, at once.
@MainActor private func losing() async {
    let desk = Desk()
    await desk.ask("Work")
    desk.link.say(Frame.delta("m1", "Half a sen"))
    desk.session.cut(.omlx_off)
    eq(desk.link.given, [0], "it gets no time for another request")
    await desk.until("broken") { desk.phase == .broken }
    eq(desk.session.info.error, .omlx_off, "the reason")
    eq(desk.results.map(\.state), [.stopped], "the request has ended"); eq(answers(desk.items).map(\.text), ["Half a sen"], "the text so far stays")
    desk.session.retry()
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.link.plans.count, 2, "Try again starts another one")
    desk.link.die(); await desk.rest()
    eq(desk.session.info.error, .stopped_itself, "the old reason is forgotten")
    // Before omp is ready: the request waits for "Try again", as after every start that failed.
    let early = Desk()
    early.link.getsReady = false
    _ = try! await early.session.send(CodeMessage(text: "Work"))
    await early.until("the start") { early.link.up }
    early.session.cut(.omlx_off)
    await early.until("broken") { early.phase == .broken }
    eq(early.session.info.error, .omlx_off, "the reason")
    early.link.getsReady = true
    early.session.retry()
    await early.until("the prompt") { early.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(early.link.plans.count, 2, "and goes on from there")
    // The plan with the old port was on its way: it is not used.
    let late = Desk()
    late.host.during = { late.session.cut(.omlx_off) }
    late.session.warm()
    await late.until("broken") { late.phase == .broken }
    await late.rest()
    eq(late.session.info.error, .omlx_off, "the reason"); eq(late.link.plans.count, 0, "no omp starts with it")
    // The answer is there and only the checks go on. They need no omp, so the request does not end as one that failed.
    let over = Desk(), id = await over.ask("Work")
    over.restore.changed = [CodeChange(path: "a.html", kind: .added)]; over.checks.holds = true
    over.link.say(Frame.answer("m1", "Done."), Frame.end, Frame.done(id))
    await over.until("the checks") { over.checks.gate != nil }
    over.session.cut(.omlx_off); await over.rest()
    check(!over.link.up, "omp has ended at once"); eq(over.phase, .wrapping, "the checks go on")
    over.checks.holds = false; over.checks.gate?.resume()
    await over.until("asleep") { over.phase == .asleep }
    eq(over.session.info.error, nil, "nothing went wrong"); eq(over.results.map(\.state), [.completed], "it is done"); eq(over.checks.ran, ["page", "errors"], "with its checks")
    over.compare("lost during the checks")
}

// MARK: - Capiz ends

@MainActor private func closing() async {
    for asked in [true, false] {
        let desk = Desk()
        await desk.ask("Work")
        desk.link.say(Frame.delta("m1", "Half a sen"), Frame.step("c1", "bash", ["command": "ls"]))
        if asked {
            desk.link.stopsAtOnce = false
            desk.session.sleep(within: 1) {}
            eq(desk.phase, .asleep, "quit: asleep at once")
            eq(desk.items.compactMap(step).map(\.state), [.stopped], "quit: the step has ended")
        }
        desk.restore.changed = [CodeChange(path: "a.txt", kind: .added)]
        desk.reopen()
        eq(desk.session.info.error, .was_closed, "the next start knows it")
        await desk.wait(100)
        eq(desk.notices.map(\.code), [.was_closed], "and says it")
        eq(desk.results.map(\.state), [.stopped], "the request has an end")
        eq(desk.results.map(\.files), [1], "with its changes")
        eq(desk.results.map(\.point), [true], "and a way back")
        eq(desk.items.compactMap(step).map(\.state), [.stopped], "no step runs for ever")
        if asked { eq(answers(desk.items).map(\.text), ["Half a sen"], "the text so far was saved") }
        eq(desk.session.info.last?.state, .stopped, "for the list")
        desk.compare("after the end of Capiz")
        desk.reopen()
        await desk.wait(100)
        eq(desk.results.count, 1, "only once")
        // omp still has the message, and its id was never asked for.
        desk.link.state["messageCount"] = 1
        desk.link.messages = [["entryId": "e1", "text": "Work"]]
        let id = await desk.ask("Go on")
        eq(desk.session.info.error, nil, "now it is history")
        desk.link.messages.append(["entryId": "e2", "text": "Go on"])
        desk.link.say(Frame.answer("m2", "Yes."), Frame.end, Frame.done(id))
        await desk.until("idle") { desk.phase == .idle }
        check(desk.restore.log.contains("entry 2 e2"), "the way back of the next request: \(desk.restore.log)")
    }
    // Before omp had it.
    let desk = Desk()
    desk.host.problem = .omlx_off
    _ = try! await desk.session.send(CodeMessage(text: "Hello"))
    await desk.wait(100)
    desk.session.sleep(within: 1) {}
    desk.reopen()
    await desk.wait(100)
    eq(desk.results.map(\.state), [.stopped], "a request that never began has an end too")
    eq(desk.results.map(\.point), [false], "without a copy")
}

// MARK: - omp goes on by itself

@MainActor private func goingOn() async {
    let desk = Desk()
    var id = await desk.ask("Work")
    desk.restore.changed = [CodeChange(path: "a.txt", kind: .added)]
    desk.link.say(Frame.answer("m1", "Done."), Frame.end, Frame.done(id))
    await desk.until("idle") { desk.phase == .idle }
    let card = desk.items.last { if case .result = $0.body { return true } else { return false } }
    await desk.wait(30_000)
    desk.link.say(["type": "agent_start"], Frame.answer("m2", "One more thing."), Frame.end)
    eq(desk.phase, .working, "it works again")
    check(desk.session.busy && desk.session.info.background, "in the background")
    desk.restore.changed.append(CodeChange(path: "b.txt", kind: .added))
    desk.link.say(Frame.settled)
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.restore.log, ["before 1", "after 1", "after 1"], "no new copy, but a new list")
    eq(desk.results.map(\.files), [2], "one card, with both files")
    eq(desk.results.map(\.summary), ["One more thing."], "and the last words")
    eq(desk.items.last { if case .result = $0.body { return true } else { return false } }?.id, card?.id, "the same card")
    eq(desk.items.map(\.request), [1, 1, 1, 1], "all of it belongs to the request")
    desk.compare("went on by itself")

    // It begins again while the request is still being wrapped up.
    id = await desk.ask("More")
    desk.checks.ran = []
    desk.checks.holds = true
    desk.link.say(Frame.answer("m3", "Yes."), Frame.end, Frame.done(id), Frame.settled)
    await desk.until("the checks") { !desk.checks.ran.isEmpty }
    desk.link.say(["type": "agent_start"], Frame.delta("m4", "And "))
    eq(desk.phase, .wrapping, "one after the other")
    desk.checks.holds = false
    desk.checks.gate?.resume()
    await desk.until("working") { desk.phase == .working }
    desk.link.say(Frame.answer("m4", "And this."), Frame.end, Frame.settled)
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.results.map(\.summary), ["One more thing.", "And this."], "the card is up to date")
    eq(desk.session.info.last?.request, 2, "request 2")
    desk.compare("went on while wrapping")
}

// MARK: - Wrapping up

@MainActor private func wrapping() async {
    let desk = Desk()
    var id = await desk.ask("Work")
    desk.restore.changed = [CodeChange(path: "a.html", kind: .added)]
    desk.checks.holds = true
    desk.link.say(Frame.answer("m1", "Done.\n\nMore about it."), Frame.end, Frame.done(id))
    await desk.until("the checks") { !desk.checks.ran.isEmpty }
    eq(desk.phase, .wrapping, "the checks belong to the request")
    if case .result(let card)? = desk.page.items.last?.body { eq(card.checks.map(\.state), [.running, .running, .skipped], "the card is there already") } else { check(false, "no card") }
    desk.compare("checks")

    // The next request waits for the copy, not for the checks.
    let first = try! await desk.session.send(CodeMessage(text: "Next"))
    eq(desk.session.live.queue.map(\.id), [first], "it waits")
    eq(await code { _ = try await desk.session.send(CodeMessage(text: "And next")) }, .not_now, "one can wait")
    eq(await desk.session.unqueue(first)?.text, "Next", "and be taken back")
    _ = try! await desk.session.send(CodeMessage(text: "Next"))
    eq(await desk.session.stop().map(\.text), ["Next"], "also with Stop")
    eq(desk.phase, .wrapping, "that does not stop the wrapping")
    let next = try! await desk.session.send(CodeMessage(text: "Next"))
    desk.checks.holds = false
    desk.checks.gate?.resume()
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(desk.checks.ran, ["page"], "the other check was left out")
    eq(desk.results.map { $0.checks.map(\.state) }, [[.ok, .skipped, .skipped]], "and says so")
    eq(desk.results.first?.summary, "Done.", "the first paragraph")
    eq(desk.items.last?.id, next, "the message has kept its id")
    eq(desk.items.last?.request, 2, "and is request 2")
    eq(desk.session.live.queue, [], "nothing waits any more")
    eq(desk.session.info.last, .init(request: 1, state: .completed, files: 1, ok: 1, look: 0, skipped: 1), "the last request")
    id = desk.link.waiting.last?.command["id"] as? String ?? ""
    desk.link.take("prompt")?.reply?(.success([:]))
    desk.link.say(["type": "agent_start"], Frame.user("Next"), Frame.answer("m2", "", stop: "error", error: "507 not enough memory"), Frame.end, Frame.done(id, "error", error: "507 not enough memory"))
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.results.last?.state, .error, "an error")
    eq(desk.notices.last.map { [$0.code?.rawValue, $0.text] }, ["no_memory", "507 not enough memory"], "what oMLX meant")
    eq(answers(desk.items).count, 1, "an empty answer is none")

    // oMLX wants a key only now.
    for (key, code) in [(nil, "needs_key"), ("wrong-key", "bad_key")] {
        let asks = Desk()
        check(asks.store.setKey(key), "the key")
        id = await asks.ask("Work")
        asks.link.say(Frame.answer("m1", "", stop: "error", error: "401 API key required"), Frame.end, Frame.done(id, "error", error: "401 API key required"))
        await asks.until("idle") { asks.phase == .idle }
        eq(asks.notices.last?.code?.rawValue, code, "oMLX refuses")
    }
    // Capiz's own one: nobody can type its key, whatever is stored.
    for key in [nil, "stored-key-of-the-app"] {
        let own = Desk()
        check(own.store.setKey(key), "the key")
        own.host.own = true
        id = await own.ask("Work")
        own.link.say(Frame.answer("m1", "", stop: "error", error: "401 Invalid API key"), Frame.end, Frame.done(id, "error", error: "401 Invalid API key"))
        await own.until("idle") { own.phase == .idle }
        eq(own.notices.last?.code, .omlx_off, "Capiz's own oMLX refuses: it is off, and nobody is asked for a key")
    }

    // Another engine: also with a stored key, because that one is oMLX's. "403" is no question for a key there. The rest means the same.
    for key in [nil, "stored-key-of-the-app"] {
        for (words, code) in [("401 Unauthorized", "needs_key"), ("403 Forbidden", "model_error"), ("404 model not found", "no_model"), ("503 Loading model", "busy")] {
            let other = Desk()
            check(other.store.setKey(key), "the key")
            other.host.other = CodeOther(name: "Ollama", kind: .ollama)
            id = await other.ask("Work")
            other.link.say(Frame.answer("m1", "", stop: "error", error: words), Frame.end, Frame.done(id, "error", error: words))
            await other.until("idle") { other.phase == .idle }
            eq(other.notices.last.map { [$0.code?.rawValue, $0.text] }, [code, words], "another engine: \(words)")
        }
    }

    await smaller()

    // On a click.
    desk.checks.ran = []
    let checks = try! await desk.session.check(["tests"])
    eq(desk.checks.ran, ["tests"], "only that one")
    eq(checks.map(\.state), [.ok, .look, .ok], "the others stay")
    eq(desk.results.last?.checks.map(\.state), [.ok, .look, .ok], "on the card too")
    eq(desk.session.info.last, .init(request: 2, state: .error, files: 1, ok: 2, look: 1, skipped: 0), "and in the list")
    desk.compare("checked on a click")

    // Not wanted by itself.
    let quiet = Desk(auto: false)
    id = await quiet.ask("Work")
    quiet.restore.changed = desk.restore.changed
    quiet.link.say(Frame.answer("m1", "Done."), Frame.end, Frame.done(id))
    await quiet.until("idle") { quiet.phase == .idle }
    eq(quiet.checks.ran, [], "nothing is checked")
    _ = try! await quiet.session.check(nil)
    eq(quiet.checks.ran, ["page", "errors"], "all that run no code of the project")
}

/// Another engine can take a model back into its memory with less room than omp was told. Then omp starts again before it gets the next request.
@MainActor private func smaller() async {
    let desk = Desk()
    desk.host.other = CodeOther(name: "Ollama", kind: .ollama)
    func done(_ id: String) async { desk.link.say(Frame.answer("m-\(id)", "Done."), Frame.end, Frame.done(id)); await desk.until("idle") { desk.phase == .idle } }
    await done(await desk.ask("one"))
    let looks = desk.host.looks
    await done(await desk.ask("two"))
    eq([desk.host.looks, desk.link.plans.count], [looks + 1, 1], "looked at before the request, and all is right")
    desk.host.right = false
    let id = await desk.ask("three")
    eq(desk.link.plans.count, 2, "it reads less now: omp has started again")
    eq(desk.link.sent.filter { $0["type"] as? String == "prompt" }.compactMap { $0["message"] as? String }, ["one", "two", "three"], "and the request came once")
    desk.host.right = true
    await done(id)
    eq(desk.results.map(\.state), [.completed, .completed, .completed], "all three")
    desk.compare("a smaller model")

    // Waking the model can take a minute. Stopping does not wait for that.
    var go: CheckedContinuation<Void, Never>?
    desk.host.looking = { await withCheckedContinuation { go = $0 } }
    _ = try! await desk.session.send(CodeMessage(text: "four"))
    await desk.until("the look") { go != nil }
    eq(desk.phase, .starting, "the model starts")
    eq(await desk.session.stop().map(\.text), ["four"], "stopped: he gets his text back")
    eq(desk.phase, .idle, "at once")
    desk.host.right = false; desk.host.looking = nil
    go?.resume(); await desk.rest()
    eq([desk.link.plans.count, desk.link.sent.filter { $0["type"] as? String == "prompt" }.count], [2, 3], "and what comes after changes nothing")
    desk.host.right = true
    await done(await desk.ask("five"))
    desk.compare("stopped while the model was woken")

    // Capiz knows by itself when its own oMLX has lost its port.
    let own = Desk()
    own.host.own = true
    _ = await own.ask("Work")
    eq(own.host.looks, 0, "with Capiz's own oMLX nobody looks")
    await appGone()
}

/// The oMLX app can end while omp runs, and another program can be at its port then. So nothing goes to omp before that was looked at, and nothing is lost.
@MainActor private func appGone() async {
    let desk = Desk()
    func prompts() -> [String] { desk.link.sent.filter { $0["type"] as? String == "prompt" }.compactMap { $0["message"] as? String } }
    func done(_ id: String) async { desk.link.say(Frame.answer("m-\(id)", "Done."), Frame.end, Frame.done(id)); await desk.until("idle") { desk.phase == .idle } }
    await done(await desk.ask("one"))
    let looks = desk.host.looks; desk.page.phases = [.idle]
    await done(await desk.ask("two"))
    eq([desk.host.looks, desk.link.plans.count], [looks + 1, 1], "looked at before the request, and the app is there"); eq(desk.page.phases, [.idle, .saving, .working, .wrapping, .idle], "nobody sees that")

    // Its server is at another port, or the app was opened again: omp gets what is true now, and the person notices nothing.
    desk.host.right = false
    let three = await desk.ask("three")
    desk.host.right = true
    eq(desk.link.plans.count, 2, "omp has started again"); eq(prompts(), ["one", "two", "three"], "and the request came once")
    await done(three)

    // It is off. The request stays where it is, and "Try again" goes on with it.
    (desk.host.right, desk.host.problem) = (false, .omlx_off)
    _ = try! await desk.session.send(CodeMessage(text: "four"))
    await desk.until("broken") { desk.phase == .broken }
    eq(desk.session.info.error, .omlx_off, "it says why"); eq(prompts(), ["one", "two", "three"], "omp did not get it"); check(!desk.link.up, "nor is there an omp that knows the old port")
    eq(desk.items.compactMap { if case .user(let user) = $0.body { return user.text } else { return nil } }.last, "four", "the words are there")
    desk.session.retry()
    await desk.until("still off") { desk.phase == .broken }
    (desk.host.right, desk.host.problem) = (true, nil)
    desk.session.retry()
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(prompts(), ["one", "two", "three", "four"], "now it has it, once")
    let prompt = desk.link.take("prompt")!; prompt.reply?(.success([:])); desk.link.say(["type": "agent_start"], Frame.user("four")); await done(prompt.command["id"] as? String ?? "")
    eq(desk.results.map(\.state), [.completed, .completed, .completed, .completed], "all four"); desk.compare("the app was off")

    // It takes long: oMLX is busy, or its server starts again. That is said, and nobody has to wait for it.
    var go: CheckedContinuation<Void, Never>?
    desk.host.looking = { await withCheckedContinuation { go = $0 } }
    _ = try! await desk.session.send(CodeMessage(text: "five"))
    await desk.until("the look") { go != nil }
    await desk.wait(600); eq(desk.phase, .starting, "it takes a while")
    eq(await desk.session.stop().map(\.text), ["five"], "stopped: he gets his text back"); eq(desk.phase, .idle, "at once")
    go?.resume(); go = nil; await desk.wait(1_000); eq(desk.phase, .idle, "and what comes after changes nothing")
    // The app ends in the middle of the look.
    _ = try! await desk.session.send(CodeMessage(text: "six"))
    await desk.until("the look") { go != nil }
    desk.session.cut(.omlx_off); (desk.host.right, desk.host.problem) = (false, .omlx_off)
    await desk.until("broken") { desk.phase == .broken }
    await desk.wait(1_000); eq(desk.phase, .broken, "a look that is still going on does not hide it")
    desk.host.looking = nil; go?.resume(); await desk.rest()
    eq(desk.phase, .broken, "nor what it finds"); eq(desk.session.info.error, .omlx_off, "it says why"); eq(prompts().count, 4, "omp did not get it")
    (desk.host.right, desk.host.problem) = (true, nil)
    desk.session.retry(); await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(prompts().suffix(2), ["four", "six"], "and goes on with it")

    // A card is open when it ends. Nobody can answer it any more, and the work so far stays.
    desk.link.take("prompt")?.reply?(.success([:]))
    desk.link.say(["type": "agent_start"], Frame.user("six"), Frame.step("c1", "bash", ["command": "ls"]), Frame.approve("q1", "c1", "Allow tool: bash\nCommand: ls"))
    eq(desk.phase, .waiting, "a card is open"); let card = desk.session.asks[0].id
    desk.session.cut(.omlx_off); await desk.until("broken") { desk.phase == .broken }
    check(desk.session.asks.isEmpty && desk.page.asks.isEmpty, "the card is gone"); eq(await code { try await desk.session.answer(card, .value("Approve")) }, .ask_gone, "nothing goes out by it")
    eq([desk.session.info.error?.rawValue, desk.results.last?.state.rawValue], ["omlx_off", "stopped"], "it says why")
    desk.compare("a card was open")

    // Tidying up and a question on the side ask the model too.
    let side = Desk(); await side.ready()
    side.host.right = false
    eq(try? await side.session.compact(), true, "tidying"); eq(side.link.plans.count, 2, "by an omp that started again"); eq(side.link.take("compact") != nil, true, "which got it")
    side.host.problem = .omlx_off; let count = side.link.sent.count
    eq(await code { _ = try await side.session.aside("What?") }, .omlx_off, "a question on the side says it"); eq(side.link.sent.count, count, "and goes to nobody")
    let busy = Desk(); await busy.ask("Work"); busy.host.right = false
    eq(await code { _ = try await busy.session.aside("What?") }, .omlx_off, "also during a request"); eq([busy.phase, busy.link.up ? .working : .broken], [.working, .working], "which goes on")
}

// MARK: - "/" commands

@MainActor private func commands() async {
    let desk = Desk()
    await desk.ready()
    func local(_ text: String, words: String) async {
        _ = try! await desk.session.send(CodeMessage(text: text))
        await desk.until("the command") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
        desk.link.say(["type": "command_output", "text": words])
        desk.link.take("prompt")?.reply?(.success(["agentInvoked": false]))
    }
    await local("/usage", words: "Not much")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.items.map(\.request), [0, 0], "belongs to no request")
    eq(desk.restore.log, ["before 1", "after 1", "drop 1"], "leaves nothing behind")
    eq(desk.session.info.last, nil, "is no request")
    eq(desk.session.info.name, "", "and gives no name")
    // It changed a file, so it must be possible to go back.
    desk.restore.changed = [CodeChange(path: "a.txt", kind: .added)]
    await local("/init", words: "Written")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.results.map(\.files), [1], "kept, because a file changed")
    // What it does comes after the answer.
    desk.restore.changed = []
    await local("/compact", words: "")
    desk.link.say(["type": "manual_compaction_start"])
    await desk.wait(30_000)
    eq(desk.phase, .working, "it takes its time")
    check(desk.session.live.tidying, "and says so")
    desk.link.say(["type": "manual_compaction_end"])
    await desk.until("idle") { desk.phase == .idle }
    // Another conversation.
    desk.link.state["sessionId"] = "omp-2"
    await local("/handoff", words: "New")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.store.ompSession(desk.id), "omp-2", "the new conversation is remembered")

    // The button.
    eq(try? await desk.session.compact(), true, "it has begun")
    desk.link.say(["type": "manual_compaction_start"])
    _ = try! await desk.session.send(CodeMessage(text: "Hello"))
    await desk.wait(5_000)
    check(!desk.link.waiting.contains { $0.command["type"] as? String == "prompt" }, "omp takes nothing while it tidies up")
    desk.link.say(["type": "manual_compaction_end"])
    desk.link.take("compact")?.reply?(.failure(CodeError(.not_now, detail: "Nothing to tidy")))
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(desk.notices.last?.text, "Nothing to tidy", "omp's words")
    desk.compare("commands")
}

// MARK: - Nothing that was typed is lost

@MainActor private func notLost() async {
    let picture = CodeImage(mime: "image/png", base64: "AAAA")
    /// Sends something while omp works. omp puts it in its list and says yes.
    func queue(_ desk: Desk, _ text: String) async {
        let sending = Task { @MainActor in try? await desk.session.send(CodeMessage(text: text, images: [picture], when: .now)) }
        await desk.until("the message") { desk.link.waiting.contains { $0.command["message"] as? String == text } }
        desk.link.say(["type": "queue_update", "steering": [text], "followUp": []])
        desk.link.take("prompt")?.reply?(.success([:]))
        _ = await sending.value
    }
    // omp ends in the middle.
    var desk = Desk()
    await desk.ask("Work")
    await queue(desk, "one")
    await queue(desk, "two")
    desk.link.say(["type": "queue_update", "steering": ["two"], "followUp": []])            // "one" is about to be read
    let open = Task { @MainActor in await code { _ = try await desk.session.send(CodeMessage(text: "three")) } }
    await desk.rest()
    desk.link.die()
    eq(await open.value, .not_now, "what omp has not taken stays in the composer")
    await desk.until("broken") { desk.phase == .broken }
    eq(desk.page.drafts, ["one\n\ntwo"], "what waited goes back to the composer")
    eq(desk.page.pictures, [picture, picture], "with the pictures")
    eq(desk.items.filter { if case .user = $0.body { return true } else { return false } }.count, 1, "and is not in the conversation")

    // Stopped in the moment in which omp hands the message to the model.
    desk = Desk()
    let id = await desk.ask("Work")
    await queue(desk, "one")
    desk.link.say(["type": "queue_update", "steering": [], "followUp": []])
    let stop = Task { @MainActor in await desk.session.stop() }
    await desk.until("the stop") { desk.link.waiting.contains { $0.command["type"] as? String == "abort_and_restore_queue" } }
    desk.link.take("abort_and_restore_queue")?.reply?(.success(["steering": [], "followUp": []]))
    desk.link.say(Frame.answer("m1", "I beg", stop: "aborted"), Frame.end, Frame.done(id, "aborted"), Frame.settled)
    eq(await stop.value, [], "omp does not have it any more")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.page.drafts, ["one"], "so Capiz gives it back")

    // omp answers late: that is no refusal.
    desk = Desk()
    let slow = await desk.ask("Work")
    for text in ["seen", "lost"] {
        let sending = Task { @MainActor in try? await desk.session.send(CodeMessage(text: text)) }
        await desk.wait(11_000)
        let sent = await sending.value
        check(sent != nil, "it counts as sent")
    }
    desk.link.say(Frame.user("seen"), Frame.answer("m1", "Yes."), Frame.end, Frame.done(slow), Frame.settled)
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.items.compactMap { if case .user(let user) = $0.body { return user.text } else { return nil } }, ["Work", "seen"], "shown when omp has it")
    eq(desk.page.drafts, ["lost"], "and given back if it never comes")

    // While one of omp's own commands works, a message waits in Capiz.
    desk = Desk()
    await desk.ready()
    _ = try! await desk.session.send(CodeMessage(text: "/compact keep the names"))
    await desk.until("the command") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    desk.link.say(["type": "manual_compaction_start"])
    var next = try! await desk.session.send(CodeMessage(text: "Next"))
    desk.link.say(["type": "queue_update", "steering": [], "followUp": []])
    eq(desk.session.live.queue.map(\.id), [next], "it is in the list, whatever omp says")
    eq(await code { _ = try await desk.session.send(CodeMessage(text: "And next")) }, .not_now, "one can wait")
    eq(await desk.session.unqueue(next)?.text, "Next", "it can be taken back")
    next = try! await desk.session.send(CodeMessage(text: "Next"))
    desk.compare("a message waits for a command")
    desk.link.take("prompt")?.reply?(.success(["agentInvoked": false]))
    desk.link.say(["type": "manual_compaction_end"])
    await desk.until("the message") { desk.link.waiting.contains { $0.command["message"] as? String == "Next" } }
    check(desk.link.waiting.last?.command["streamingBehavior"] == nil, "sent as a request of its own")
    eq(desk.items.last?.id, next, "it has kept its id")

    // A model that came to oMLX after omp had started.
    desk = Desk()
    let first = await desk.ask("Work")
    eq(await code { try await desk.session.set(model: "new", thinking: "high") }, nil, "it can be chosen")
    eq(desk.link.plans.count, 1, "omp works on with the old one")
    desk.link.nextState = { ["isSettled": true, "sessionId": "omp-1", "model": ["id": "mock-coder", "provider": "omlx"]] }
    desk.link.state["model"] = ["id": "new", "provider": "omlx"]
    desk.host.models.append("new")
    desk.link.say(Frame.answer("m1", "Done."), Frame.end, Frame.done(first), Frame.settled)
    await desk.until("the next start") { desk.link.plans.count == 2 }
    eq([desk.link.plans.last?.model, desk.link.plans.last?.thinking], ["new", "high"], "after the request it starts again")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.session.info.model, "new", "the choice stays")
    eq(desk.results.map(\.state), [.completed], "the request had ended properly")
    desk.host.models.append("newer")
    desk.link.state["model"] = ["id": "newer", "provider": "omlx"]
    eq(await code { try await desk.session.set(model: "newer", thinking: nil) }, nil, "without a request")
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.link.plans.last?.model, "newer", "it starts again at once")
    desk.compare("another model")

    // One of another engine that reads too little: omp does not know it (`CodeCenter.usable`), so it is never told to use it.
    desk.host.problem = .start_failed; desk.host.why = "This model can read too little"
    eq(await code { try await desk.session.set(model: "small", thinking: nil) }, nil, "it can be chosen")
    await desk.until("broken") { desk.phase == .broken }
    check(!desk.link.sent.contains { $0["type"] as? String == "set_model" }, "omp has not heard of it")
    eq([desk.session.info.model, desk.notices.last?.text], ["small", "This model can read too little"], "and the conversation says why")
    desk.host.problem = nil
    desk.link.state["model"] = ["id": "big", "provider": "omlx"]
    eq(await code { try await desk.session.set(model: "big", thinking: nil) }, nil, "another one")
    desk.session.retry()
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.link.plans.last?.model, "big", "and it goes on")
}

// MARK: - Times in which only the owner changes files

@MainActor private func ownersTime() async {
    let desk = Desk(), id = await desk.ask("Work"), start = desk.clock.ms
    func at(_ ms: Int64) -> Int64 { start + ms }
    await desk.wait(1_000)
    desk.link.say(Frame.step("c1", "bash", ["command": "a"]), Frame.step("c2", "bash", ["command": "b"]), Frame.approve("q1", "c1", "Allow tool: bash"))
    await desk.wait(5_000)                                                                  // c2 runs meanwhile
    desk.link.say(Frame.end("c2", "bash", "ok"))                                            // from 6.0 s on omp only waits
    await desk.wait(4_000)
    try! await desk.session.answer(desk.session.asks[0].id, .value("Approve"))              // 10.0 s
    await desk.wait(1_000)
    desk.link.say(Frame.end("c1", "bash", "ok"), Frame.step("c3", "ask", ["q": "?"]), ["type": "extension_ui_request", "id": "q2", "method": "input", "title": "Name"])
    await desk.wait(3_000)                                                                  // 14.0 s
    desk.link.say(Frame.step("c4", "bash", ["command": "c"]))                               // something else goes on, the question is still open
    await desk.wait(1_000)
    desk.link.say(Frame.end("c4", "bash", "ok"), Frame.end("c3", "ask", "ok"), ["type": "extension_ui_request", "id": "x", "method": "cancel", "targetId": "q2"],
                  Frame.answer("m1", "Done."), Frame.end, Frame.done(id), Frame.settled)    // 15.0 s
    await desk.until("idle") { desk.phase == .idle }
    var times = desk.restore.times.last ?? []
    eq(Array(times.prefix(2)), [at(6_100)...at(10_000), at(11_100)...at(13_000)], "while a question is open and no step runs")
    check(times.count == 3 && times[2].lowerBound == at(15_100) || times.count == 2, "and after the end: \(times)")
    eq(desk.restore.noted.map(\.request), [1, 1], "each is written down as soon as it is over")

    // It goes on by itself. All the time in between was the owner's.
    let rest = desk.clock.ms
    await desk.wait(60_000)
    let again = desk.clock.ms
    desk.link.say(["type": "agent_start"], Frame.step("c5", "bash", ["command": "d"]))
    await desk.wait(5_000)
    desk.link.say(Frame.end("c5", "bash", "ok"), Frame.answer("m2", "More."), Frame.end, Frame.settled)
    await desk.until("idle") { desk.phase == .idle }
    times = desk.restore.times.last ?? []
    check(times.first.map { $0.lowerBound <= rest + 100 && $0.upperBound == again - 1_000 } == true, "from the last list to the new beginning: \(times)")
    // A new request begins with a new copy.
    let next = await desk.ask("More")
    desk.link.say(Frame.answer("m3", "Yes."), Frame.end, Frame.done(next), Frame.settled)
    await desk.until("idle") { desk.phase == .idle }
    check(desk.restore.times.last?.allSatisfy { $0.lowerBound > again } == true, "older times do not count for it")

    // Capiz ends, or the conversation is deleted, while a question is open.
    let cut = Desk(); _ = await cut.ask("Work")
    eq(cut.session.request, 1, "the request that it works on")
    let begun = cut.clock.ms
    cut.link.say(Frame.step("c1", "bash", ["command": "a"]), Frame.approve("q1", "c1", "Allow tool: bash"))
    await cut.wait(4_000)
    cut.session.sleep(within: 1) {}
    eq(cut.restore.noted.map(\.time), [(begun + 100)...(begun + 4_000)], "the time until then was the owner's")
    eq(cut.session.request, nil, "nothing is left to do")
    // With nothing to do omp only takes a nap, and the time of the owner goes on.
    desk.restore.noted = []
    desk.session.sleep(within: 1) {}
    eq(desk.restore.noted.count, 0, "a nap ends nothing")
}

// MARK: - The files went back

@MainActor private func goingBack() async {
    let desk = Desk()
    for text in ["one", "two", "three"] {
        let id = await desk.ask(text)
        desk.link.say(Frame.answer("m-\(text)", "Did \(text)."), Frame.end, Frame.done(id))
        await desk.until("idle") { desk.phase == .idle }
    }
    desk.session.hold(true)
    eq(desk.phase, .restoring, "the files go back")
    eq(await code { _ = try await desk.session.send(CodeMessage(text: "x")) }, .not_now, "nothing else meanwhile")
    desk.session.hold(false)
    eq(desk.phase, .idle, "and back")
    await desk.session.wentBack(to: 2, entry: nil)
    eq(desk.items.map { $0.gone == true ? -$0.request : $0.request }, [1, 1, 1, -2, -2, -2, -3, -3, -3, 0], "what is gone, and a note")
    eq(desk.page.drafts, ["two"], "the text for the composer")
    eq(desk.session.info.last, nil, "the last result is gone")
    desk.compare("went back")
    // Bringing the newer files back sets nothing aside.
    await desk.session.wentBack(to: nil, entry: nil)
    eq(desk.items.count, 11, "one more note")
    eq(desk.items.last?.gone, nil, "it counts")
    eq(desk.items[9].gone, nil, "and so does the one before")
    eq(desk.page.drafts, ["two"], "no text twice")
    // The model has to hear about it, also after a new start of Capiz, and also if omp did not start in between. A command is no place for that.
    desk.session.sleep(within: 1) {}
    await desk.wait(100)
    desk.link.getsReady = false
    desk.session.warm()
    await desk.until("a start") { desk.link.up }
    desk.link.refuse("models.yml is your own version")
    await desk.rest()
    eq(desk.notices.last?.text, "models.yml is your own version", "why it did not start")
    desk.reopen()
    desk.link.state["messageCount"] = 6
    await desk.ready()
    _ = try! await desk.session.send(CodeMessage(text: "/usage"))
    await desk.until("the command") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    eq(desk.link.waiting.last?.command["message"] as? String, "/usage", "a command stays as it is")
    desk.link.take("prompt")?.reply?(.success(["agentInvoked": false]))
    await desk.until("idle") { desk.phase == .idle }
    let id = await desk.ask("four")
    let sent = desk.link.sent.compactMap { $0["message"] as? String }.last ?? ""
    check(sent.hasPrefix("[Note from Capiz") && sent.hasSuffix("\n\nfour"), "the note: \(sent)")
    if case .user(let user)? = desk.items.last(where: { if case .user = $0.body { return true } else { return false } })?.body { eq(user.text, "four", "the page shows his own words") }
    desk.link.say(Frame.answer("m-four", "Yes."), Frame.end, Frame.done(id))
    await desk.until("idle") { desk.phase == .idle }
    await desk.ask("five")
    eq(desk.link.sent.compactMap { $0["message"] as? String }.last, "five", "said once")

    // omp is asleep and can't be started: the files are back all the same.
    let other = Desk()
    let one = await other.ask("one")
    other.link.say(Frame.answer("m1", "Did it."), Frame.end, Frame.done(one))
    await other.until("idle") { other.phase == .idle }
    other.session.sleep(within: 1) {}
    await other.wait(100)
    other.host.problem = .omlx_off
    await other.session.wentBack(to: 1, entry: "e1")
    eq(other.phase, .asleep, "that is not what the owner cares about now")
    eq(other.session.info.error, nil, "no error")
    eq(other.notices.count, 1, "but a note")
    // With omp the conversation really goes back.
    other.host.problem = nil
    let two = await other.ask("two")
    other.link.say(Frame.answer("m2", "Did it."), Frame.end, Frame.done(two))
    await other.until("idle") { other.phase == .idle }
    let request = other.session.info.last!.request
    let back = Task { @MainActor in await other.session.wentBack(to: request, entry: "e2") }
    await other.until("the way back") { other.link.waiting.contains { $0.command["type"] as? String == "navigate_tree" } }
    let way = other.link.take("navigate_tree")
    eq(way?.command["entryId"] as? String, "e2", "to there")
    way?.reply?(.success(["cancelled": false, "editorText": "two"]))
    await back.value
    eq(other.notices.count, 1, "no new note")
    await other.ask("three")
    eq(other.link.sent.compactMap { $0["message"] as? String }.last, "three", "nothing to explain")
}

// MARK: - Mode, model, plan

@MainActor private func settings() async {
    let desk = Desk()
    try! await desk.session.set(mode: .fullSpeed)
    eq(desk.link.rewritten.count, 0, "asleep: only noted")
    await desk.ready()
    eq(desk.link.plans.last?.mode, .fullSpeed, "and used at the start")
    var taken = false
    let mode = Task { @MainActor in try? await desk.session.set(mode: .askFirst); taken = true }
    await desk.rest()
    eq(desk.link.rewritten.map(\.mode), [.askFirst], "written at once")
    _ = try! await desk.session.send(CodeMessage(text: "Hello"))
    await desk.wait(1_400)
    check(!taken, "omp needs a moment")
    check(!desk.link.waiting.contains { $0.command["type"] as? String == "prompt" }, "no request in the old mode")
    await desk.wait(200)
    await mode.value
    check(taken, "after 1.5 seconds")
    await desk.until("the prompt") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    let prompt = desk.link.take("prompt")!
    prompt.reply?(.success([:]))
    desk.link.say(["type": "agent_start"], Frame.user("Hello"))
    // In the middle of a request, with an open question.
    desk.link.say(Frame.step("c1", "bash", ["command": "ls"]), Frame.approve("q1", "c1", "Allow tool: bash"))
    let middle = Task { @MainActor in try? await desk.session.set(mode: .askCommands) }
    await desk.wait(1_600)
    await middle.value
    eq(desk.session.asks.count, 1, "the question stays open")
    eq(await code { try await desk.session.set(plan: true) }, .not_now, "plan mode only between two requests")
    try! await desk.session.answer(desk.session.asks[0].id, .cancel)
    desk.link.say(Frame.end("c1", "bash", "Tool call denied by user: bash", error: true), Frame.answer("m1", "Fine."), Frame.end, Frame.done(prompt.command["id"] as! String))
    await desk.until("idle") { desk.phase == .idle }

    desk.link.state["model"] = ["id": "big", "provider": "omlx"]
    let model = Task { @MainActor in await code { try await desk.session.set(model: "big", thinking: "max") } }
    await desk.until("the model") { desk.link.waiting.contains { $0.command["type"] as? String == "set_model" } }
    desk.link.take("set_model")?.reply?(.success([:]))
    await desk.until("the level") { desk.link.waiting.contains { $0.command["type"] as? String == "set_thinking_level" } }
    desk.link.say(["type": "thinking_level_changed", "thinkingLevel": "xhigh"])
    desk.link.take("set_thinking_level")?.reply?(.success([:]))
    eq(await model.value, nil, "taken")
    eq([desk.session.info.model, desk.session.info.thinking], ["big", "xhigh"], "the level that omp really has")
    eq(desk.link.rewritten.last?.model, "big", "for helpers that start later")
    let missing = Task { @MainActor in await code { try await desk.session.set(model: "gone", thinking: nil) } }
    await desk.until("the model") { desk.link.waiting.contains { $0.command["type"] as? String == "set_model" } }
    desk.link.take("set_model")?.reply?(.failure(CodeError(.not_now, detail: "Model not found")))
    eq(await missing.value, .not_now, "omp does not want it")
    eq(desk.session.info.model, "big", "the old one stays")

    let before = desk.items.count
    let plan = Task { @MainActor in await code { try await desk.session.set(plan: true) } }
    await desk.until("plan mode") { desk.link.waiting.contains { $0.command["type"] as? String == "prompt" } }
    desk.link.say(["type": "command_output", "text": "Plan mode on."])
    desk.link.state["planModeEnabled"] = true
    eq(desk.link.waiting.last?.command["message"] as? String, "/plan on", "as a command")
    desk.link.take("prompt")?.reply?(.success(["agentInvoked": false]))
    eq(await plan.value, nil, "taken")
    check(desk.session.live.plan.on, "plan mode is on")
    eq(desk.items.count, before, "the button says enough")

    // The model is told whom the plan is for; the person's own message stays as it was. After the yes it builds: plan mode is off at once.
    let quiz = await desk.ask("A quiz")
    eq(desk.link.sent.last { $0["type"] as? String == "prompt" }?["message"] as? String, "A quiz\n\n" + CodeSession.aboutPlan, "with the note for the plan")
    check(!desk.items.contains { if case .user(let user) = $0.body { return user.text.contains("Note from Capiz") } else { return false } }, "the note is not shown")
    desk.link.say(Frame.answer("m9", "Here is the plan."), Frame.end, Frame.done(quiz))
    await desk.until("the end of the request") { desk.phase == .idle }

    // An aside that omp loses.
    let aside = Task { @MainActor in try? await desk.session.aside("What?") }
    await desk.until("the aside") { desk.link.waiting.contains { $0.command["type"] as? String == "btw" } }
    desk.link.say(["type": "btw_record", "record": ["id": "r1", "status": "running", "answer": ""]])
    desk.link.take("btw")?.reply?(.success([:]))
    let id = await aside.value
    eq(await code { _ = try await desk.session.aside("And?") }, .not_now, "one at a time")
    desk.link.say(["type": "btw_delta", "recordId": "r1", "delta": "That"])
    desk.link.die()
    eq(desk.page.asides.map { "\($0.id == id) \($0.add ?? "-") \($0.done) \($0.error?.rawValue ?? "-")" }, ["true That false -", "true - true stopped_itself"], "it ends with omp")
    desk.compare("settings")
}

// MARK: - Without a session

@MainActor private func planFiles() {
    let folder = workFolder.appendingPathComponent("plans/omp"), files = FileManager.default
    try! files.createDirectory(at: folder.appendingPathComponent("local"), withIntermediateDirectories: true)
    let outside = folder.deletingLastPathComponent().appendingPathComponent("secret.md"), plan = folder.appendingPathComponent("local/plan.md")
    try! "# Secret".write(to: outside, atomically: true, encoding: .utf8)
    try! "# Plan".write(to: plan, atomically: true, encoding: .utf8)
    try! files.createSymbolicLink(at: folder.appendingPathComponent("link.md"), withDestinationURL: outside)
    func read(_ path: String) -> String? { CodeSession.readPlan(path, below: folder)?.text }
    eq(read(plan.path), "# Plan", "a plan in the folder of the session")
    eq(read(outside.path), nil, "not outside of it")
    eq(read(folder.path + "/../secret.md"), nil, "not on a detour")
    eq(read(folder.path + "/link.md"), nil, "not through a link")
    eq(read("local://plan.md"), nil, "not without a full path")
    eq(read(folder.path + "/none.md"), nil, "not if there is none")
    try! String(repeating: "x", count: CodeLimit.plan + 5).write(to: plan, atomically: true, encoding: .utf8)
    let long = CodeSession.readPlan(plan.path, below: folder)
    eq(long?.text.count, CodeLimit.plan, "as much as allowed")
    eq(long?.cut, true, "and says that it is cut")
}

/// Something that runs inside a step asks. There is only omp's own text about it, and it is called cut only if something is missing in it.
@MainActor private func insides() {
    func ask(_ title: String, parent: Bool = true) -> CodeAsk {
        var reducer = CodeReducer(session: "s", project: "/p", stamp: "t"), frame = Frame.approve("q", parent ? "inner" : "none", title)
        if parent { frame["parentToolCallId"] = "c1" }
        _ = reducer.take(Frame.step("c1", "bash", ["command": "x"]), at: 1)
        _ = reducer.take(frame, at: 2)
        return reducer.asks[0]
    }
    let mark = "[…1234ch elided…]"
    for (title, cut) in [("mcp__shop\nArguments:\n{\n  \"what\": \"tea\"\n}", false), ("mcp__shop\nOrigin: MCP server tool\nReason: new\nArguments:\n{}", false),
                         ("bash\nCommand: ls", false), ("bash\nCommand:\n  ? rm x (deletes)", false), ("web_search\nQuery: tea", false), ("write\nPath: a.txt\nContent:\nTea", false),
                         ("mcp__shop\nArguments:\n{\"what\": \"te\(mark)a\"}", true), ("bash\nCommand: ls \(mark)", true), ("bash\nCommand: ls [...12ch elided...]", true),
                         ("write\nPath: a.txt", true), ("edit\nFile: a.txt", true), ("task\nAgent: x", true), ("new_tool", true)] {
        let ask = ask("Allow tool: " + title)
        eq(ask.inside, true, "inside: \(title)")
        eq(ask.cut, cut, "cut or not: \(title)")
        check(ask.item != nil && ask.command == nil && ask.detail != nil, "its step, and omp's text: \(title)")
    }
    eq(ask("Allow tool: bash\nCommand: ls", parent: false).inside, nil, "a call that Capiz does not know is not called an inner one")
}

/// Which files a yes is about: every one that omp would write to, by its whole name.
@MainActor private func names() {
    func ask(_ tool: String, _ args: [String: Any]) -> CodeAsk {
        var reducer = CodeReducer(session: "s", project: "/p/shop", stamp: "t")
        _ = reducer.take(Frame.step("c1", tool, args), at: 1)
        _ = reducer.take(Frame.approve("q", "c1", "Allow tool: \(tool)"), at: 2)
        return reducer.asks[0]
    }
    func edit(_ script: String) -> CodeAsk { ask("edit", ["input": script]) }
    let change = "\n@@:find\na\n@@:rep\nb\n"
    eq(edit("@@:open a.js\(change)@@:open sub/../../../etc/x\(change)").diffs?.map(\.path), ["a.js", "/etc/x"], "a name that leads out of the project")
    eq(edit("@@:open a.js\(change)@@:open \u{301}b.js\(change)").diffs?.count, 2, "a name that begins with a sign for the letter before it")
    eq(edit("@@:open a.js\r\n@@:find\r\na\r\n@@:open \"\\u002e\\u002e/x\"\r\n").diffs?.map(\.path), ["a.js", "/p/x"], "Windows line ends, a name in quotes")
    for script in ["@@:open a.js\(change)@@:open\nb.js\n", "@@:open a.js\(change)*** Update File: b.js\n", "@@:open a.js\(change)@@:open \"b\n", "x\n@@:open a.js\(change)"] {
        let ask = edit(script)
        check(ask.diffs == nil && ask.detail == script, "not sure what omp makes of it: the whole script \(ask)")
    }
    eq(ask("edit", ["path": "/p/shop/a.js", "old_string": "a\n\u{301}b", "new_string": "c"]).diffs, [.init(path: "a.js", text: "-a\n-\u{301}b\n+c")], "each line has its sign")

    func write(_ path: String) -> String? { ask("write", ["path": path, "content": "Tea"]).detail }
    eq(write("./notes/tea.md"), "File: notes/tea.md\n\nTea", "in the project")
    eq(write("/p/shop/../shop-2/tea.md"), "File: /p/shop-2/tea.md\n\nTea", "a folder with a similar name")
    eq(write("~/.zshrc"), "File: ~/.zshrc\n\nTea", "in the home folder")
    let long = String(repeating: "deep/", count: 400) + "x.txt"
    eq(write(long), "File: \(long)\n\nTea", "a long name is not shortened")
    check(write("tea.txt\n\nNothing else")?.hasPrefix("{") == true, "a name with a line end can't pass for the name and the text")
}

@MainActor private func pieces() {
    let few = [CodeEvent.text(session: "s", id: "a", add: "1"), .text(session: "s", id: "a", add: "2"), .text(session: "s", id: "b", add: "3"),
               .out(session: "s", id: "c", tail: "x"), .out(session: "s", id: "c", tail: "xy"), .live(session: "s", set: ["steps": 1]), .live(session: "s", set: ["steps": 2, "loop": true])].merged()
    eq(few.count, 4, "fewer pieces")
    if case .text(_, _, let add) = few[0] { eq(add, "12", "joined") } else { check(false, "a text first") }
    if case .out(_, _, let tail) = few[2] { eq(tail, "xy", "the last output") } else { check(false, "then an output") }
    // The end of a long output, whole lines and whole letters.
    let tail = CodeReducer.tail(String(repeating: "ä line of text\n", count: 1_000))
    check(tail.utf8.count <= CodeLimit.tail && tail.hasPrefix("ä line"), "the tail begins with a line: \(tail.prefix(20))")
    check(CodeReducer.tail(String(repeating: "ä", count: 5_000)).allSatisfy { $0 == "ä" }, "no half letters")
    // While the model still writes a file, its name can be shown.
    var reducer = CodeReducer(session: "s", project: "/p", stamp: "t")
    func update(_ event: [String: Any]) -> [CodeEvent] { reducer.take(["type": "message_update", "messageId": "m", "assistantMessageEvent": event], at: 0) }
    _ = update(["type": "toolcall_start", "contentIndex": 0, "block": ["type": "toolCall", "id": "c", "name": "write"]])
    _ = update(["type": "toolcall_delta", "contentIndex": 0, "delta": #"{"i":"Writing \"it\"","pa"#])
    let events = update(["type": "toolcall_delta", "contentIndex": 0, "delta": #"th":"/p/a/b.txt","content":"aaaa"#])
    if case .item(_, let item)? = events.first { eq([step(item)?.title, step(item)?.target], ["Writing \"it\"", "a/b.txt"], "title and file") } else { check(false, "no event for the name of the file") }
}

/// omp's times are milliseconds. Only what was written counts, and the call of a tool comes as one piece when it is done.
@MainActor private func speed() {
    var reducer = CodeReducer(session: "s", project: "/p", stamp: "t")
    func end(_ first: String, _ tokens: Int, _ ttft: Double, _ duration: Double, _ reason: String = "stop") -> [CodeEvent] {
        reducer.take(["type": "message_end", "messageId": "m", "message": ["role": "assistant", "content": [["type": first, "text": "Hm", "thinking": "Hm"]],
                                                                             "stopReason": reason, "usage": ["output": tokens], "ttft": ttft, "duration": duration]], at: 1)
    }
    _ = end("toolCall", 49, 2_000, 2_001, "toolUse"); eq(reducer.live.speed, nil, "only a call")
    _ = end("text", 80, 2_000, 4_000, "aborted"); eq(reducer.live.speed, nil, "stopped")
    _ = end("text", 80, 2.4, 2.5); eq(reducer.live.speed, nil, "all at once")
    let events = end("thinking", 80, 2_000, 4_000, "toolUse")
    eq(reducer.live.speed, AnswerSpeed(tokens: 80, ms: 2_000, last: 40), "without the wait")
    check(events.contains { if case .live(_, let set) = $0 { return set["speed"] != nil } else { return false } }, "the page is told")
    _ = end("text", 40, 500, 2_500); eq(reducer.live.speed, AnswerSpeed(tokens: 120, ms: 4_000, last: 20), "the average of both")
}
