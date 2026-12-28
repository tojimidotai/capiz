import Foundation

// What came with the abilities: Capiz's own tool for the agent, a new omp because something was changed, who really answers, marks and pictures.

@MainActor func abilities() async {
    await ownTool()
    await renewing()
    await planStays()
    await whoAnswers()
    await shortened()
    await pictures()
}

private func step(_ item: CodeItem) -> CodeItem.Step? { if case .step(let step) = item.body { return step } else { return nil } }

@MainActor private extension Desk {
    var prompts: [String] { link.sent.filter { $0["type"] as? String == "prompt" }.compactMap { $0["message"] as? String } }
    func waits(_ type: String, _ text: String? = nil) -> Bool {
        link.waiting.contains { $0.command["type"] as? String == type && (text == nil || $0.command["message"] as? String == text) }
    }
    func done(_ id: String) async { link.say(Frame.answer("m-\(id)", "Done."), Frame.end, Frame.done(id), Frame.settled); await until("idle") { phase == .idle } }

    /// What omp got for this call of Capiz's tool, each answer; "! " before an error.
    func told(_ id: String) -> [String] {
        link.sent.filter { $0["type"] as? String == "host_tool_result" && $0["id"] as? String == id }.map { answer in
            let content = (answer["result"] as? [String: Any])?["content"] as? [[String: Any]] ?? []
            return (answer["isError"] as? Bool == true ? "! " : "") + content.compactMap { $0["text"] as? String }.joined(separator: "|")
        }
    }
}

// MARK: - The look at a page

@MainActor private func ownTool() async {
    func call(_ id: String, _ path: String?, _ tool: String = "check_page") -> [String: Any] {
        ["type": "host_tool_call", "id": id, "toolCallId": "c-\(id)", "toolName": tool, "arguments": path.map { ["path": $0] } ?? [:]]
    }
    let off = "! The look at the page was called off."
    let desk = Desk()
    var open: [CheckedContinuation<CodeToolAnswer, Never>] = []
    desk.host.page = { _ in await withCheckedContinuation { open.append($0) } }
    func answer(_ text: String) async { open.removeFirst().resume(returning: CodeToolAnswer(text: text)); await desk.rest() }

    let id = await desk.ask("Make a page"), types = desk.link.sent.map { $0["type"] as? String }
    let tools = desk.link.sent.first { $0["type"] as? String == "set_host_tools" }?["tools"] as? [[String: Any]] ?? []
    eq(tools.map { $0["name"] as? String }, ["check_page"], "omp hears of the tool")
    check(types.firstIndex(of: "set_host_tools") ?? .max < types.firstIndex(of: "prompt") ?? 0, "before the first request")

    desk.link.say(call("h1", "a.html"), call("h2", nil), call("h3", "b.html"), call("h4", "x", "format_disk"))
    await desk.rest()
    eq(desk.host.pages, ["a.html"], "one page at a time")
    eq(desk.told("h4"), ["! Capiz has no such tool."], "another tool")
    for _ in 0..<2 { desk.link.say(["type": "host_tool_cancel", "id": "x", "targetId": "h2"]) }
    eq(desk.told("h2"), [off], "omp calls one off")
    await answer("It opens.")
    eq(desk.told("h1"), ["It opens."], "what was seen")
    eq(desk.host.pages, ["a.html", "b.html"], "the one that was called off is left out")

    // Stopped during the look. omp gets its answer at once, and what comes too late is not told.
    let stop = Task { @MainActor in await desk.session.stop() }
    await desk.until("the stop") { desk.waits("abort_and_restore_queue") }
    desk.link.take("abort_and_restore_queue")?.reply?(.success([:]))
    _ = await stop.value
    eq(desk.told("h3"), [off], "stopped")
    desk.link.say(Frame.answer("m1", "", stop: "aborted"), Frame.end, Frame.done(id, "aborted"), Frame.settled)
    await answer("Too late.")
    await desk.until("idle") { desk.phase == .idle }
    eq(["h1", "h2", "h3", "h4"].map { desk.told($0).count }, [1, 1, 1, 1], "each call has exactly one answer")

    // omp dies during the look, and the next one uses the same id again.
    _ = await desk.ask("Again")
    desk.link.say(call("h5", "c.html"))
    await desk.rest()
    desk.link.die()
    await desk.until("broken") { desk.phase == .broken }
    _ = await desk.ask("Go on")
    desk.link.say(call("h5", nil))
    await desk.rest()
    eq(desk.host.pages.count, 3, "the old look still goes on")
    await answer("The old page.")
    eq(desk.told("h5"), [], "its answer is not for the new omp")
    eq(desk.host.pages.last, .some(nil), "now its own page, without a name")
    await answer("The new page.")
    eq(desk.told("h5"), ["The new page."], "and its own answer")

    // Capiz ends during the look.
    desk.link.say(call("h6", "d.html"))
    await desk.rest()
    desk.session.sleep(within: 1) {}
    await answer("Too late.")
    await desk.wait(100)
    eq(desk.told("h6"), [off], "one answer, before omp ends")

    // Switched off.
    let without = Desk()
    without.host.edit = { $0.checkPage = false }
    _ = await without.ask("Work")
    check(!without.link.sent.contains { $0["type"] as? String == "set_host_tools" }, "omp does not hear of the tool")
    without.link.say(call("h1", "a.html"))
    await without.rest()
    eq(without.told("h1"), ["! Capiz has no such tool."], "but nobody waits for ever"); eq(without.host.pages, [], "and nothing is looked at")
}

// MARK: - Something was changed

/// A new omp before the next request, and never in the middle of one.
@MainActor private func renewing() async {
    let desk = Desk()
    desk.session.renew()
    let one = await desk.ask("one")
    eq(desk.link.plans.count, 1, "one that sleeps needs nothing")
    desk.session.renew()
    await desk.wait(20_000)
    eq(desk.phase, .working, "the request goes on")
    await desk.done(one)
    await desk.wait(20_000)
    eq([desk.link.plans.count, desk.results.count], [1, 1], "not in the middle of a request, nor while it only rests")
    let two = await desk.ask("two")
    eq(desk.link.plans.count, 2, "before the next request"); eq(desk.prompts, ["one", "two"], "which came once")
    check(desk.link.sent.lastIndex { $0["type"] as? String == "set_host_tools" } ?? .max < desk.link.sent.lastIndex { $0["message"] as? String == "two" } ?? 0, "to the new omp")
    await desk.done(two)

    // Something changes again while the new one starts.
    var again = true
    desk.host.during = { if again { again = false; desk.session.renew() } }
    desk.session.renew()
    await desk.done(await desk.ask("three"))
    eq(desk.link.plans.count, 4, "nothing old is used"); eq(desk.prompts, ["one", "two", "three"], "and the request came once")

    // Stopped while it starts again.
    desk.session.renew()
    desk.link.getsReady = false
    _ = try! await desk.session.send(CodeMessage(text: "four"))
    await desk.until("the start") { desk.link.plans.count == 5 }
    eq(await desk.session.stop().map(\.text), ["four"], "he gets his text back")
    desk.link.getsReady = true
    desk.link.greet()
    await desk.until("idle") { desk.phase == .idle }
    eq(desk.prompts.count, 3, "omp did not get it")
    // Tidying up asks the model too.
    desk.session.renew()
    eq(try? await desk.session.compact(), true, "tidying"); eq(desk.link.plans.count, 6, "by a new omp"); check(desk.link.take("compact") != nil, "which got it")
    desk.compare("renewed")
}

/// omp's plan mode belongs to one run: a new omp would build at once, and the person has asked for a plan first.
@MainActor private func planStays() async {
    let desk = Desk()
    await desk.ready()
    func planOn() async {
        await desk.until("plan mode") { desk.waits("prompt", "/plan on") }
        desk.link.state["planModeEnabled"] = true
        desk.link.take("prompt")?.reply?(.success(["agentInvoked": false]))
    }
    let plan = Task { @MainActor in try? await desk.session.set(plan: true) }
    await planOn()
    await plan.value
    check(desk.session.live.plan.on, "plan mode is on")
    desk.host.during = { desk.link.state["planModeEnabled"] = false }
    desk.session.renew()
    _ = try! await desk.session.send(CodeMessage(text: "A quiz"))
    await desk.until("the new omp") { desk.link.plans.count == 2 && desk.link.up }
    await planOn()
    await desk.until("the request") { desk.prompts.last?.hasPrefix("A quiz") == true }
    eq(desk.prompts, ["/plan on", "/plan on", "A quiz\n\n" + CodeSession.aboutPlan], "the new omp plans before it gets the request")
    check(desk.session.live.plan.on, "and the page says so")
    eq(desk.notices.count, 0, "without a word about it")
    desk.compare("plan mode stays")
}

// MARK: - Who answers

@MainActor private func whoAnswers() async {
    let desk = Desk()
    desk.host.edit = { $0.guarded = true }
    _ = await desk.ask("Work")
    func answers(_ provider: String, _ model: String) { desk.link.say(["type": "message_start", "messageId": "m", "message": ["role": "assistant", "content": [], "provider": provider, "model": model]]) }
    func helper(_ status: String) { desk.link.say(["type": "subagent_progress", "payload": ["progress": ["id": "Reader", "status": status, "resolvedModel": "openai/gpt-x:high"]]]) }
    answers("omlx", "mock-coder")
    eq(desk.session.info.cloud, nil, "the chosen model"); eq(desk.session.info.guarded, true, "without what the folder brings along")
    answers("anthropic", "claude-x")
    eq(desk.page.session?.cloud, "anthropic/claude-x", "a foreign one is shown at once")
    answers("omlx", "mock-coder")
    eq(desk.session.info.cloud, nil, "back again")
    helper("running")
    eq(desk.session.info.cloud, "openai/gpt-x", "a helper has a foreign one")
    helper("completed")
    eq(desk.session.info.cloud, nil, "until it is done")
    // omp only says that it is another one, so it is asked.
    desk.link.state["model"] = ["provider": "openrouter", "id": "some/model"]
    desk.link.say(["type": "model_changed"])
    await desk.rest()
    eq(desk.session.info.cloud, "openrouter/some/model", "changed by a command"); eq(desk.session.info.model, "mock-coder", "that is not the owner's choice")
    desk.compare("a foreign model")
    desk.session.sleep(within: 1) {}
    eq([desk.session.info.cloud == nil, desk.session.info.guarded == nil], [true, true], "without omp nobody answers")
}

// MARK: - Shortened

@MainActor private func shortened() async {
    let desk = Desk(), id = await desk.ask("Work")
    func marks() -> [[Int?]] { desk.notices.filter { $0.mark == .shortened }.map { [$0.before, $0.after] } }
    desk.link.state["contextUsage"] = ["tokens": 900, "contextWindow": 8_192]
    desk.link.say(["type": "auto_compaction_start"], ["type": "auto_compaction_end", "errorMessage": "Trying the next way"], ["type": "auto_compaction_start"],
                  ["type": "auto_compaction_end", "result": ["tokensBefore": 7_000]])
    eq(marks(), [[7_000, nil]], "only what worked leaves a mark")
    await desk.rest()
    eq(marks(), [[7_000, 900]], "how much is left comes with omp's next state")
    await desk.done(id)
    eq(marks(), [[7_000, 900]], "and stays"); eq(desk.results.count, 1, "the request goes on")

    // Typed: the mark says it all, so omp's own words are not repeated, and it belongs to no request.
    _ = try! await desk.session.send(CodeMessage(text: "/compact"))
    await desk.until("the command") { desk.waits("prompt", "/compact") }
    desk.link.say(["type": "manual_compaction_start"], ["type": "manual_compaction_end", "result": ["tokensBefore": 5_000]], ["type": "command_output", "text": "Compacted"])
    desk.link.take("prompt")?.reply?(.success(["agentInvoked": false]))
    await desk.until("idle") { desk.phase == .idle }
    eq(marks(), [[7_000, 900], [5_000, 900]], "a second one"); eq(desk.notices.count, 2, "and no words of omp")
    eq([desk.items.last?.request, desk.results.count], [0, 1], "it is no request")
    desk.compare("shortened")
}

// MARK: - What the agent saw

@MainActor private func pictures() async {
    let desk = Desk(), id = await desk.ask("Look")
    let png = Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")!
    let file = desk.shop.appendingPathComponent("a.png"), link = desk.shop.appendingPathComponent("link.png"), text = desk.shop.appendingPathComponent("text.png")
    try! png.write(to: file); try! Data("no picture".utf8).write(to: text); try! FileManager.default.createSymbolicLink(at: link, withDestinationURL: file)
    func read(_ call: String, _ path: URL, seen: Int = 0) {
        let images = Array(repeating: ["type": "image", "mimeType": "text/html", "data": png.base64EncodedString()], count: seen)
        desk.link.say(Frame.step(call, "read", ["path": path.path]), ["type": "tool_execution_end", "toolCallId": call, "toolName": "read", "isError": false,
                                                                        "result": ["content": images, "details": ["mediaPath": path.path]] as [String: Any]])
    }
    read("c1", link); read("c2", text); read("c3", file); read("c4", file, seen: 2)
    // They are saved beside the main thread.
    for _ in 0..<400 where desk.items.compactMap(step).compactMap(\.pictures).count < 2 { try? await Task.sleep(nanoseconds: 5_000_000) }
    eq(desk.items.compactMap(step).map(\.pictures), [nil, nil, 1, 2], "the file that was read, or what a model with eyes got; no link and no text")
    let items = desk.items.filter { step($0) != nil }.map(\.id)
    eq(desk.session.picture(items[2], 0), CodeImage(mime: "image/png", base64: png.base64EncodedString()), "what it is, say the bytes themselves")
    eq([desk.session.picture(items[2], 1), desk.session.picture(items[0], 0), desk.session.picture("../\(items[2])", 0)], [nil, nil, nil], "nothing else")
    await desk.done(id)
    desk.compare("pictures")
}
