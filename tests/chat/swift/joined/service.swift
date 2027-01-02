import Foundation

/// The search services with a key of the owner's own (tests/chat/kit/fake_tavily.py plays both): from the field for the key to the sources of an answer, and what happens when
/// the key is no good, is used up or is taken away. The wall stands before it as before oMLX.
@MainActor func searchService(_ capiz: Capiz, _ server: StandIn, _ web: StandIn, _ service: StandIn) async {
    var asked: [String] { service.requests("/search").compactMap { ($0["body"] as? [String: Any])?["query"] as? String } }
    /// What the page gets: the state of the one, and of the other.
    func keys(_ tavily: String, _ firecrawl: String = "none") -> String {
        func one(_ state: String) -> String { state == "none" ? #"{"error":null,"saved":false}"# : state == "saved" ? #"{"error":null,"saved":true}"# : #"{"error":"\#(state)","saved":true}"# }
        return #"{"firecrawl":\#(one(firecrawl)),"tavily":\#(one(tavily))}"#
    }
    func told() async -> [String] { await capiz.quiet(); return capiz.main.outlet.events("searchKey").map { text($0["search"] ?? "") } }
    let free = await capiz.chat(["web": true]), hello = await capiz.ask("hello")["search"]
    same(text(hello ?? ""), keys("none"), "no key")
    server.play("web")
    await capiz.say(free, "How high may a deposit be in New York?")
    check(asked.isEmpty && server.words.last == "new york security deposit limit", "without a key only oMLX searches")

    same(await capiz.ask("search.key", ["service": "tavily", "key": searchKey], click: false)["failed"] as? String, "need_click", "nobody stores a key without a click")
    same(text(await capiz.ask("search.key", ["service": "tavily", "key": searchKey])), keys("saved"), "the key"); same(await told().last, keys("saved"), "the page hears it")
    let chat = await capiz.chat(["web": true]), before = server.words.count
    server.play("web")
    let answer = await capiz.say(chat, "How high may a deposit be in New York now?")
    same(asked, ["new york security deposit limit"], "the service is asked"); same(server.words.count, before, "and oMLX is not"); same(service.requests("/search").first?["key"] as? String, "right", "with the key")
    same(answer.steps?.map(\.state), [.done, .done], "a search and a page"); same(capiz.store.sources(chat).first { $0.url.contains("two.example") }?.day, "2026-11-03", "the day of a source")

    // What the wall holds back goes to nobody.
    let count = asked.count, held = server.words.count
    server.play([Turn.call("web_search", ["query": "write to anna@mail.example"]), Turn.say("Done.")])
    same(await capiz.say(chat, "Write to somebody").steps?.map(\.state), [.refused], "an e-mail address"); check(asked.count == count && server.words.count == held, "leaves in no search")

    // Used up, or not accepted: oMLX searches instead, and the page hears why. The service is not asked again until a key is entered.
    for (scene, code) in [("used", "web_used"), ("refused", "web_key")] {
        service.play(scene)
        let (first, second) = (asked.count, server.words.count)
        server.play([Turn.call("web_search", ["query": "deposit rules by state"]), Turn.say("Done \(searchKey).")])
        let answer = await capiz.say(chat, "Which rules are there, says \(scene)?")
        same(answer.steps?.map(\.state), [.done], "\(scene): the search works all the same"); check(asked.count == first + 1 && server.words.count == second + 1, "\(scene): one question to each")
        same(await told().last, keys(code), "\(scene): the page hears why"); same(answer.text, "Done [key].", "the key is in no answer")
        server.play([Turn.call("web_search", ["query": "deposit rules by county"]), Turn.say("Done.")])
        await capiz.say(chat, "And by county, says \(scene)?")
        check(asked.count == first + 1 && server.words.count == second + 2, "\(scene): only oMLX is asked after that")
        same(text(await capiz.ask("search.key", ["service": "tavily", "key": searchKey])), keys("saved"), "\(scene): the key is entered again")
    }
    service.play("normal")

    // A second service. It steps in when the first one is used up, and posts of people are looked for there at once.
    var second: [String] { service.requests("/v2/search").compactMap { ($0["body"] as? [String: Any])?["query"] as? String } }
    same(second, [], "without its key nobody asks Firecrawl"); same(await capiz.ask("search.key", ["service": "firecrawl", "key": searchKey])["failed"] as? String, "not_now", "a key of Tavily does not go to Firecrawl")
    same(text(await capiz.ask("search.key", ["service": "firecrawl", "key": "fc-" + searchKey.dropFirst(5)])), keys("saved", "saved"), "the second key")
    service.play("tavily:used")
    let both = (asked.count, server.words.count)
    server.play([Turn.call("web_search", ["query": "deposit rules by year"]), Turn.call("web_search", ["query": "deposit rules by month"]), Turn.call("web_search", ["query": "deposit rules", "site": "reddit.com"]), Turn.say("Done.")])
    let steps = await capiz.say(chat, "And by year?").steps ?? []
    same(steps.map(\.by), [[.tavily, .firecrawl], [.firecrawl], [.firecrawl]], "who was given the words"); same(steps.map(\.state), [.done, .done, .done], "each found something")
    same(second, ["deposit rules by year", "deposit rules by month", "deposit rules"], "the second one"); check(asked.count == both.0 + 1 && server.words.count == both.1, "the first one once, oMLX not at all")
    same(await told().last, keys("web_used", "saved"), "the page hears of the first one")
    // The other way round, and after a new start of the program the choice is still there: it stands in the file.
    service.play("normal"); _ = await capiz.ask("prefs.set", ["searchFirst": "firecrawl"])
    server.play([Turn.call("web_search", ["query": "deposit rules by week"]), Turn.say("Done.")]); same(await capiz.say(chat, "And by week?").steps?.first?.by, [.firecrawl], "the owner's choice")
    check((try? String(contentsOf: capiz.store.folder.appendingPathComponent("prefs.json"), encoding: .utf8))?.contains("firecrawl") == true, "it is stored"); _ = await capiz.ask("prefs.set", ["searchFirst": "tavily"])
    same(text(await capiz.ask("search.key", ["service": "firecrawl", "key": NSNull()])), keys("web_used"), "the second key is removed")

    // Removed: from now on nobody asks there.
    same(text(await capiz.ask("search.key", ["service": "tavily", "key": NSNull()])), keys("none"), "removed")
    let last = asked.count
    server.play([Turn.call("web_search", ["query": "deposit rules by city"]), Turn.say("Done.")])
    await capiz.say(chat, "And in a city?")
    same(asked.count, last, "the service is not asked any more"); same(server.words.last, "deposit rules by city", "but oMLX")

    check(!server.events("request").contains { text($0).contains("tvly") }, "oMLX never gets the key of the service")
    check(!service.events("request").contains { $0["leak"] as? Bool == true || text($0).contains("canary") }, "nor the service another one"); check(service.events("elsewhere").isEmpty && service.events("mistake").isEmpty, "and nobody else is asked")
}
