import Foundation

/// The search service with a key of the owner's own (tests/chat/kit/fake_tavily.py): from the field for the key to the sources of an answer, and what happens when
/// the key is no good, is used up or is taken away. The wall stands before it as before oMLX.
@MainActor func searchService(_ capiz: Capiz, _ server: StandIn, _ web: StandIn, _ service: StandIn) async {
    var asked: [String] { service.requests("/search").compactMap { ($0["body"] as? [String: Any])?["query"] as? String } }
    func told() async -> [String] { await capiz.quiet(); return capiz.main.outlet.events("searchKey").map { text($0["search"] ?? "") } }
    let free = await capiz.chat(["web": true]), hello = await capiz.ask("hello")["search"]
    same(text(hello ?? ""), #"{"error":null,"saved":false}"#, "no key")
    server.play("web")
    await capiz.say(free, "How high may a deposit be in New York?")
    check(asked.isEmpty && server.words.last == "new york security deposit limit", "without a key only oMLX searches")

    same(await capiz.ask("search.key", ["key": searchKey], click: false)["failed"] as? String, "need_click", "nobody stores a key without a click")
    same(text(await capiz.ask("search.key", ["key": searchKey])), #"{"error":null,"saved":true}"#, "the key"); same(await told().last, #"{"error":null,"saved":true}"#, "the page hears it")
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
        same(await told().last, #"{"error":"\#(code)","saved":true}"#, "\(scene): the page hears why"); same(answer.text, "Done [key].", "the key is in no answer")
        server.play([Turn.call("web_search", ["query": "deposit rules by county"]), Turn.say("Done.")])
        await capiz.say(chat, "And by county, says \(scene)?")
        check(asked.count == first + 1 && server.words.count == second + 2, "\(scene): only oMLX is asked after that")
        same(text(await capiz.ask("search.key", ["key": searchKey])), #"{"error":null,"saved":true}"#, "\(scene): the key is entered again")
    }
    service.play("normal")

    // Removed: from now on nobody asks there.
    same(text(await capiz.ask("search.key", ["key": NSNull()])), #"{"error":null,"saved":false}"#, "removed")
    let last = asked.count
    server.play([Turn.call("web_search", ["query": "deposit rules by city"]), Turn.say("Done.")])
    await capiz.say(chat, "And in a city?")
    same(asked.count, last, "the service is not asked any more"); same(server.words.last, "deposit rules by city", "but oMLX")

    check(!server.events("request").contains { text($0).contains("tvly") }, "oMLX never gets the key of the service")
    check(!service.events("request").contains { $0["leak"] as? Bool == true || text($0).contains("canary") }, "nor the service another one"); check(service.events("elsewhere").isEmpty && service.events("mistake").isEmpty, "and nobody else is asked")
}
