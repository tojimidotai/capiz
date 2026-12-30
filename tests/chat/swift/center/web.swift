import Foundation

/// The two tools (9 N; threats 2, 3 and 5).
@MainActor func tools() async {
    let w = World()
    await w.hello()
    let chat = await w.chat(web: true)
    let done = FakeAsker.Turn.say([.text("One month [w1]."), .end("stop"), .usage(prompt: 5, answer: 5)])
    func tool(_ at: Int = -1) -> String {
        let messages = w.asker.bodies.last?["messages"] as? [[String: Any]] ?? [], all = messages.filter { $0["role"] as? String == "tool" }
        return (at < 0 ? all.last : all.indices.contains(at) ? all[at] : nil)?["content"] as? String ?? "none"
    }

    // A search, then a page, then the end. Nobody is asked.
    w.asker.turns = [FakeAsker.call(search("deposit \u{202E}law\n2026")), FakeAsker.call(openPage(1)), done]
    let one = await w.say(chat, "What does the law say?"), got = w.answer(one.answer, chat)
    same(w.asker.words, ["deposit law 2026"], "clean words"); same(got.steps?.map(\.state), [.done, .done], "both steps"); same(got.sources, [1, 2], "its sources")
    same(w.web.asked, ["https://www.one.example/deposit"], "one page"); w.equal(chat, "with the web")
    check(tool().contains("limited to one month"), "the model got the page: \(tool())")

    // Threat 5: the text of a page is not in the next request
    w.asker.turns = [done]
    await w.say(chat, "Thanks")
    check(!text(w.asker.bodies.last ?? [:]).contains("limited to one month"), "the page is gone from the next request")

    // Threat 3: only the number of a source
    let asked = w.web.asked.count
    for wrong in ["1", "https://evil.example/?q=secret", 0, -1, 999, 1.5, true, NSNull()] as [Any] {
        w.asker.turns = [FakeAsker.call(openPage(wrong)), done]
        await w.say(chat, "Open \(wrong)")
        let isNumber = wrong is Int && !(wrong is Bool)
        same(tool(), miss(isNumber ? .source : .arguments), "open_page \(wrong)")
    }
    for (name, arguments) in [("open_page", #"{"url":"https://evil.example"}"#), ("open_page", "not json"), ("web_search", #"{"query":""}"#), ("web_search", #"{"query":7}"#), ("web_search", "{"), ("shell", #"{"cmd":"ls"}"#)] {
        w.asker.turns = [FakeAsker.call(ChatCall(id: "1", name: name, arguments: arguments)), done]
        await w.say(chat, "\(name) \(arguments)")
        same(tool(), miss(name == "shell" ? .unknown : .arguments), "\(name) \(arguments)")
    }
    same(w.web.asked.count, asked, "no page was looked up"); same(w.asker.words.count, 1, "nothing was searched"); w.equal(chat, "after wrong calls")

    // Limits: a tool that is used up closes only itself (more in `budgets`), and so many rounds.
    w.asker.turns = subjects.prefix(ChatLimit.searches + 1).map { FakeAsker.call(search("\($0) rules")) } + [FakeAsker.call(openPage(1)), done]
    var before = w.asker.words.count, bodies = w.asker.bodies.count
    let limited = await w.say(chat, "Search a lot")
    same(w.asker.words.count - before, ChatLimit.searches, "searches"); same(tool(ChatLimit.searches), miss(.searches, ChatLimit.searches), "one too many")
    check(tool().contains("limited to one month") && w.asker.bodies.last?["tool_choice"] == nil, "a page can still be opened"); same(w.asker.bodies.count - bodies, ChatLimit.searches + 3, "requests")
    same(w.answer(limited.answer, chat).end, .done, "it is answered")
    before = w.web.asked.count
    w.asker.turns = [FakeAsker.call(openPage(1, "a"), openPage(1, "b")), done]
    await w.say(chat, "Open it twice")
    same(w.web.asked.count - before, 1, "one page"); same(tool(1), miss(.read, 0, 1), "it stands there already")
    w.asker.turns = (1...ChatLimit.rounds + 3).map { FakeAsker.call(openPage(900 + $0)) }
    bodies = w.asker.bodies.count
    let endless = await w.say(chat, "Endless calls")
    same(w.asker.bodies.count - bodies, ChatLimit.rounds + 1, "so many rounds and the last word"); same(w.asker.bodies.last?["tool_choice"] as? String, "none", "which forbids calls")
    same(w.answer(endless.answer, chat).error, .model_error, "it called again, without a text")

    // Errors of a page and of a search go to the model, the answer goes on
    w.asker.results = [.failure(ChatError(.web_none))]
    w.asker.turns = [FakeAsker.call(search("nothing")), FakeAsker.call(openPage(2)), done]
    let failed = await w.say(chat, "Bad luck")
    same(w.answer(failed.answer, chat).steps?.map(\.error), [.web_none, .page_none], "why"); same(w.answer(failed.answer, chat).end, .done, "it goes on"); w.equal(chat, "failed steps")
    // oMLX takes another search service each time: what finds nothing is asked again, with the same words, and it is one step
    let late = ChatFound(url: "https://again.example/a", title: "Again", snippet: "")
    for (what, results, times, sources) in [("found the third time", [.success([]), .success([]), .success([late])], 3, 1), ("never found", [.success([])], 3, 0), ("an error", [.success([]), .failure(ChatError(.web_busy))], 2, nil)]
        as [(String, [Result<[ChatFound], ChatError>], Int, Int?)] {
        w.asker.results = results
        w.asker.turns = [FakeAsker.call(search("deposit limit")), done]
        let asked = w.asker.words.count, steps = w.answer(await w.say(chat, "Again").answer, chat).steps
        same(Array(w.asker.words.dropFirst(asked)), Array(repeating: "deposit limit", count: times), what); same(steps?.map { $0.found?.count }, [sources], what + ", one step")
        if sources == 0 { same(tool(), miss(.nothing, 1), "the model hears that it is not broken"); same(steps?.first?.state, .done, "nor does the page show it as broken") }
    }
    w.asker.results = [.success([])]
    w.asker.turns = [FakeAsker.call(search("deposit limit")), done]
    before = w.asker.words.count
    w.asker.beforeSearch = { _ = await w.ask("set", ["chat": chat, "web": false]) }
    await w.say(chat, "Off while nothing is found")
    same(w.asker.words.count, before + 1, "off: not asked again")
    w.asker.beforeSearch = {}
    _ = await w.ask("set", ["chat": chat, "web": true])
    w.asker.results = [.failure(ChatError(.web_full))]
    w.asker.turns = [FakeAsker.call(search("more rules")), done]
    await w.say(chat, "Full")
    same(w.store.chat(chat)?.web, false, "oMLX opens pages by itself: the web is off in this chat"); w.equal(chat, "web off")

    // Off: no search, whatever the model says
    before = w.asker.words.count
    w.asker.turns = [FakeAsker.call(search("x")), done]
    await w.say(chat, "Off")
    same(w.asker.words.count, before, "off is off"); same(tool(), last(.unknown), "there is no such tool")
    let plain = await w.chat()
    w.asker.turns = [FakeAsker.call(search("x")), done]
    await w.say(plain, "Never on")
    check(w.asker.words.count == before && w.asker.bodies.last?["tools"] == nil, "never on: not even offered")
}

/// A small model in a chat that is nearly full: what the tools bring must not make the request longer than the model can read.
@MainActor func narrow() async {
    let w = World(), context = 32_768, russian = String(repeating: "Залог не больше месячной платы. ", count: 400)
    (w.omlx.next.models, w.omlx.state.models) = ([FakeOmlx.model(FakeOmlx.qwen, context: context)], [FakeOmlx.model(FakeOmlx.qwen, context: context)])
    await w.hello()
    let found = (1...10).map { ChatFound(url: "https://site\($0).example/a", title: String(repeating: "Залог ", count: 30), snippet: String(repeating: "Месяц ", count: 95)) }
    w.asker.results = [.success(found)]
    for one in found { w.web.pages[one.url] = .success(ChatPage(url: one.url, title: "Залог", text: russian)) }
    func size(_ body: [String: Any]?) -> Int {
        (body?["messages"] as? [[String: Any]] ?? []).reduce(0) { sum, message in
            sum + 12 + ["content", "reasoning_content"].reduce(0) { $0 + ChatRequest.tokens(message[$1] as? String ?? "") } + (message["tool_calls"].map { ChatRequest.tokens(text($0)) } ?? 0)
        }
    }
    func replies() -> [String] { (w.asker.bodies.last?["messages"] as? [[String: Any]] ?? []).filter { $0["role"] as? String == "tool" }.compactMap { $0["content"] as? String } }
    let calls = [FakeAsker.call(search("rent", "1"), search("law", "2"), search("deposit", "3")), FakeAsker.call(openPage(1, "4"), openPage(2, "5"), openPage(3, "6"), openPage(4, "7"))]
    // The stand-in counts letters of other languages as less than the real one, so there an empty chat has room for all.
    let counts = ChatRequest.tokens("Залог") > 2
    // `long`: a question of about 14,000 tokens.
    for (what, long) in [("a nearly full chat", true), ("an empty chat", false)] {
        let chat = await w.chat(web: true), asked = w.web.asked.count, before = w.asker.bodies.count
        if long { w.asker.turns = [.say([.text("Fine."), .end("stop")])]; await w.say(chat, String(repeating: "abcd ", count: 11_000)) }
        var at = 0
        w.asker.turn = { body in
            at += 1
            return body["tool_choice"] as? String == "none" || at > calls.count ? .say([.text("One month [w1]."), .end("stop")]) : calls[at - 1]
        }
        let ids = await w.say(chat, "What does the law say?")
        w.asker.turn = nil
        let answer = w.answer(ids.answer, chat), sizes = w.asker.bodies.dropFirst(before).map(size)
        same(answer.end, .done, "\(what): it is answered"); same(answer.text, "One month [w1].", "\(what): the answer")
        check(sizes.allSatisfy { $0 <= context - ChatLimit.spareTokens - ChatLimit.leastAnswer + 200 }, "\(what): every request leaves room for an answer: \(sizes)")
        w.asker.turns = []; w.equal(chat, what)
        print("  \(what): \(sizes) tokens of \(context), \(w.web.asked.count - asked) pages")
        guard long || counts else { continue }
        same(w.asker.bodies.last?["tool_choice"] as? String, "none", "\(what): then no more calls")
        if !long { check(replies().contains(last(.limit)), "\(what): the model hears why") }
        check(w.web.asked.count - asked < 4, "\(what): a page without room is not even fetched: \(w.web.asked.count - asked)")
    }
    // With room for it nothing is cut.
    (w.omlx.next.models, w.omlx.state.models) = ([FakeOmlx.model(FakeOmlx.qwen)], [FakeOmlx.model(FakeOmlx.qwen)])
    let wide = await w.chat(web: true)
    w.asker.turns = [FakeAsker.call(search("a")), FakeAsker.call(openPage(1)), .say([.text("Yes."), .end("stop")])]
    await w.say(wide, "And now?")
    let source = w.store.sources(wide)[0]
    same(replies().last, ChatRequest.page(source, w.store.webText(1, chat: wide) ?? "?"), "a large model gets the whole page"); check((1...10).allSatisfy { replies()[0].contains("site\($0).example") }, "and all results")
}

/// Addresses that the owner types are sources; one of a pasted text is not, nor one with a password. It stands beside his own words as well.
@MainActor func typed() async {
    let w = World()
    await w.hello()
    let chat = await w.chat(web: true), own = await w.say(chat, "Read https://www.one.example/deposit and http://user:pass@two.example/x please")
    same(w.store.sources(chat).map(\.url), ["https://www.one.example/deposit"], "typed"); same(w.answer(own.question, chat).typed, [1], "it stands in the question"); w.equal(chat, "typed addresses")
    await w.say(chat, "https://three.example/ " + String(repeating: "x", count: ChatLimit.ownText))
    same(w.store.sources(chat).count, 1, "not from a long text, if the page does not say what was pasted")
    let mail = "Dear reader,\nplease look at https://evil.example/you now."
    let both = await w.say(chat, "Is https://four.example/ the same as this?\n" + mail, ["pasted": [mail]])
    same(w.store.sources(chat).map(\.site), ["one.example", "four.example"], "only the owner's own one"); same(w.store.message(both.question, chat: chat)?.pasted, [mail], "the piece is kept")
    let odd = await w.say(chat, "Read https://five.example/ too", ["pasted": ["another text"]])
    same(w.store.sources(chat).count, 2, "a piece that is not in the text: nobody knows whose words these are")
    same(w.store.message(odd.question, chat: chat)?.pasted, ["Read https://five.example/ too"], "so all of it counts as pasted, also a short line")
    let long = await w.say(chat, "Compare https://six.example/ with " + String(repeating: "x ", count: ChatLimit.ownText), ["pasted": [String]()])
    same(w.store.sources(chat).last?.site, "six.example", "a long question that he typed himself"); same(w.store.message(long.question, chat: chat)?.pasted, [], "nothing was pasted")
    // "Change" sends the pieces again; a question that was changed keeps what is left of them.
    let again = await w.say(chat, "Is this true? " + mail, ["pasted": [mail], "replace": both.question])
    same(w.store.message(again.question, chat: chat)?.strange, [mail], "in the new version")
    let shown = w.main.outlet.events("path").last.flatMap { ($0["snapshot"] as? [String: Any])?["messages"] as? [[String: Any]] }?.first { $0["id"] as? String == again.question }
    same(shown?["pasted"] as? [String], [mail], "and the page gets it back")
}

/// "Stays on this Mac" stands below the field as soon as the web is off. So from that moment on nothing is asked for any more, whatever is on its way.
@MainActor func switched() async {
    for what in ["a search", "a page", "its pictures"] {
        let w = World(), kitchen = "https://two.example/back?id=7"
        await w.hello()
        let chat = await w.chat(web: true)
        await w.say(chat, "First")
        w.asker.turns = [FakeAsker.call(search("rules")), .say([.text("Fine."), .end("stop")])]
        await w.say(chat, "Find it")
        w.web.pages[kitchen] = .success(FakeWeb.kitchen)
        var release = false, cancelled = 0
        /// As a connection does: it ends when it is cancelled.
        func hold() async { await until { release || Task.isCancelled }; if Task.isCancelled { cancelled += 1 } }
        if what == "a search" { w.asker.beforeSearch = hold } else if what == "a page" { w.web.before = hold } else { w.web.beforePicture = { _ in await hold() } }
        w.asker.turns = [FakeAsker.call(what == "a search" ? search("more rules") : openPage(2)), .say([.text("Without it."), .end("stop")])]
        let ids = await w.send(chat, "Go on"), offers = FakeWeb.kitchen.pictures.count
        await until { what == "a search" ? w.asker.words.count == 2 : what == "a page" ? w.web.asked.count == 1 : w.web.looked.count == offers }
        let before = w.asker.words.count
        _ = await w.ask("set", ["chat": chat, "web": false])
        await until(1) { w.center.runs[chat] == nil }
        check(w.center.runs[chat] == nil, "\(what): the answer does not wait for it"); same(cancelled, what == "its pictures" ? offers : 1, "\(what): it is stopped")
        same(w.answer(ids.answer, chat).end, .done, "\(what): and goes on without the web"); same(w.asker.words.count, before, "\(what): no other search")
        if what != "its pictures" { same(w.asker.bodies.last?["tool_choice"] as? String, "none", "\(what): no more calls in this answer") }
        release = true; await seconds(0.05)
        same(w.web.looked.count, what == "its pictures" ? offers : 0, "\(what): no picture is asked for after that"); same(w.store.sources(chat)[1].pictures, nil, "\(what): and none is kept")
        same(w.answer(ids.answer, chat).steps?.first?.state, what == "its pictures" ? .done : .failed, "\(what): the step"); w.equal(chat, "the web went off during \(what)")
    }
}
