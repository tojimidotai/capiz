import Foundation

@MainActor func searchTests() async {
    let data = newData(), store = open(data), chat = store.new()
    func hits(_ text: String, _ limit: Int = 50) async -> [ChatHit] { await store.find(text, limit: limit)?.hits ?? [] }
    let text = "The Größe of the Café\u{301}s\n\n  deposit is ONE month’s rent. Ελλάδος, straße, ﬁne, e\u{301}clair, 契約書, עִבְרִית, İstanbul, Łódź, soft\u{AD}ware 👩‍👩‍👧 end"
    let q = store.ask(chat, text, at: 10)
    for (words, match) in [("grosse", "Größe"), ("GRÖSSE", "Größe"), ("cafe", "Café\u{301}"), ("epos", "epos"), ("Month's", "month’s"), ("ελλαδοσ", "Ελλάδος"), ("STRASSE", "straße"), ("fine", "ﬁne"),
                           ("eclair", "e\u{301}clair"), ("約", "約"), ("עברית", "עִבְרִית"), ("istanbul", "İstanbul"), ("lodz", "Łódź"), ("software", "software"), ("cafés deposit", "Café\u{301}s deposit"),
                           ("  one\n", "ONE"), ("👩‍👩‍👧", "👩‍👩‍👧")] {
        let found = await hits(words)
        same(found.map(\.match), [match], "“\(words)”")
    }
    var meta = store.chat(chat)!
    meta.title = "Rental"
    store.save(meta)
    let found = await hits("deposit").first
    same(found, ChatHit(chat: chat, title: "Rental", message: q, role: .user, at: 10, before: "The Größe of the Café\u{301}s ", match: "deposit",
                        after: " is ONE month’s rent. Ελλάδος, straße, ﬁne, e\u{301}clair, 契約書, עִבְרִית, İstanbul, Łódź, software 👩‍👩‍👧 end", seen: true), "a hit")
    for words in ["", "  \n", "\u{200B}", "zzz", "user", "m-1", "\t", "Rental"] { same(await hits(words).count, 0, "nothing for “\(words)”") }
    check((await store.find(" ", limit: 5)) == ChatHits(hits: [], more: false), "only blanks")
    store.ask(chat, String(repeating: "👍🏽 ab ", count: 80) + "needle" + String(repeating: " cd\n👍🏽", count: 80), at: 20)
    let long = await hits("needle").first
    check((40...60).contains(long?.before.utf16.count ?? 0) && (100...120).contains(long?.after.utf16.count ?? 0) && long?.after.contains("\n") == false, "cut on both sides")
    check(long?.before.contains("\u{FFFD}") == false && long?.after.hasPrefix(" cd 👍🏽") == true, "never through a letter")

    // After an edit, in other versions, and only the last text of a message.
    let old = store.ask(chat, "the old wording with zebra", at: 30), answer = store.reply(chat, "an answer about zebras", at: 40)
    let new = store.ask(chat, "the new wording with zebra", below: store.message(old, chat: chat)?.parent, at: 50)
    same(await hits("zebra").map { "\($0.message) \($0.seen)" }, ["\(new) true", "\(answer) false", "\(old) false"], "newest first, with other versions")
    check(store.choose(old, chat: chat), "choose")
    same(await hits("zebra").map(\.seen), [false, true, true], "seen follows")
    var message = store.message(answer, chat: chat)!
    message.text = "now about lions"
    store.append(message, chat: chat)
    same(await hits("zebra").count, 2, "the old text of a message is not found")
    same(await hits("LION").map(\.message), [answer], "the new one is")
    message.thinking = "giraffe"
    store.append(message, chat: chat)
    same(await hits("giraffe").count, 0, "only messages, not the thinking")
    let forgotten = store.reply(chat, "", end: .stopped)
    store.forget(forgotten, chat: chat)
    // The tags of colour and size are no words. In a block of code they are.
    let colour = store.reply(chat, "The deposit is <font color=\"red\">two <mark>months</mark></font> of rent, 10<sup>2</sup> days.\n```\n<mark>code</mark>\n```", at: 45)
    same(await hits("two months of").first.map { [$0.message, $0.before, $0.match, $0.after] }, [colour, "The deposit is ", "two months of", " rent, 10² days. ``` <mark>code</mark> ```"], "words with tags between them")
    same([await hits("font").count, await hits("color=").count, await hits("<mark>").count], [0, 0, 1], "their names are not found")
    store.append(ChatMessage(id: colour, role: .model, at: 45, text: "", gone: true, end: .done), chat: chat)
    // In a question they are what the owner wrote.
    let tag = store.ask(chat, "What does <mark> do in <b>HTML</b>?", at: 46)
    same(await hits("<mark> do in").first.map { [$0.message, $0.before, $0.match, $0.after] }, [tag, "What does ", "<mark> do in", " <b>HTML</b>?"], "tags in a question")

    // Limits
    let other = store.new()
    for i in 0..<130 { store.ask(other, "tiger \(i)", at: Int64(1_000 + i)) }
    let some = await store.find("tiger", limit: 20)
    check(some?.hits.count == 20 && some?.more == true && some?.hits.first?.at == 1_129, "the newest 20")
    let all = await store.find("tiger", limit: 5_000)
    check(all?.hits.count == 100 && all?.more == true, "at most 100")
    same(await store.find("tiger 12", limit: 100)?.more, false, "no more")

    // Made again, from nothing and from something old, in the same letters.
    let file = store.place(chat, "search.txt"), whole = bytes(file)
    for (what, bad) in [("gone", nil), ("empty", Data()), ("without its end", whole.dropLast(30)), ("of another format", Data("search 0\n".utf8) + whole.dropFirst(9)),
                        ("with a hole", Data(whole.split(separator: 10, omittingEmptySubsequences: false).enumerated().filter { $0.offset != 2 }.map { Data($0.element) + [10] }.joined())),
                        ("rubbish", Data(repeating: 0, count: whole.count))] as [(String, Data?)] {
        if let bad { try! bad.write(to: file) } else { unlink(file.path) }
        same(await hits("zebra").count, 2, "search.txt \(what)")
        check(await until { bytes(file) == whole }, "search.txt \(what): made again")
    }
    check(!isThere(store.place(chat, "search.fresh")) && rights(file) == 0o600, "nothing is left over")
    unlink(file.path)
    let running = Task { await store.find("zebra", limit: 5) }
    await Task.yield()
    store.ask(chat, "zebra at the same time", at: 60)
    _ = await running.value
    await seconds(0.1)
    same(await hits("zebra").count, 3, "a message that came during the repair")

    // Only the newest search is answered, a cancelled one is not, a deleted chat is not found.
    let first = Task { await store.find("zebra", limit: 5) }, second = Task { await store.find("lion", limit: 5) }
    let results = (await first.value, await second.value)
    check(results.0 == nil && results.1?.hits.count == 1, "a newer search began")
    let cancelled = Task { await store.find("zebra", limit: 5) }
    cancelled.cancel()
    check(await cancelled.value == nil, "cancelled")
    let late = Task { await store.find("zebra", limit: 5) }
    await Task.yield()
    _ = store.delete(chat)
    check((await late.value)?.hits.isEmpty == true, "deleted while it was searched")
}

/// 5,000 made-up chats. The goals of the plan: the list in less than 300 ms, a search in less than 300 ms.
@MainActor func manyTests() async {
    let data = newData(), words = ["lease", "deposit", "garden", "window", "coffee", "Größe", "station", "answer", "monthly", "people", "table", "through", "nothing", "summer"]
    let first = open(data), one = first.new()
    for i in 0..<20 {
        let text = (0..<60).map { words[($0 * 7 + i * 5) % words.count] }.joined(separator: " ") + (i == 7 ? " rarely" : "")
        if i % 2 == 0 { first.ask(one, text, at: Int64(i)) } else { first.reply(one, text, at: Int64(i)) }
    }
    var meta = first.chat(one)!
    meta.title = "A chat"
    first.save(meta)
    _ = await first.find("x", limit: 1)
    let from = first.place(one, ""), names = ["meta.json", "items.jsonl", "search.txt"], files = names.map { bytes(from.appendingPathComponent($0)) }
    let chats = first.folder.appendingPathComponent("chats")
    DispatchQueue.concurrentPerform(iterations: 4_999) { i in
        let place = chats.appendingPathComponent("c-many\(i)")
        mkdir(place.path, 0o700)
        for (name, data) in zip(names, files) { FileManager.default.createFile(atPath: place.appendingPathComponent(name).path, contents: data, attributes: [.posixPermissions: 0o600]) }
    }
    func ms(_ start: Double) -> Int { Int((ProcessInfo.processInfo.systemUptime - start) * 1_000) }
    func now() -> Double { ProcessInfo.processInfo.systemUptime }

    // The messages can't be read while the store starts: it must not need them.
    for i in stride(from: 0, to: 4_999, by: 100) { chmod(first.place("c-many\(i)", "items.jsonl").path, 0) }
    var start = now()
    let store = open(data), started = ms(start)
    start = now()
    same(store.chats.count, 5_000, "all chats")
    let listed = ms(start)
    for i in stride(from: 0, to: 4_999, by: 100) { chmod(first.place("c-many\(i)", "items.jsonl").path, 0o600) }
    check(started < 300, "start: \(started) ms")
    var slowest = 0, times: [String] = []
    for (text, count) in [("rarely", 100), ("e", 100), ("grosse", 100), ("lease deposit nowhere", 0)] {
        start = now()
        let found = await store.find(text, limit: 100), time = ms(start)
        same(found?.hits.count, count, "“\(text)”")
        slowest = max(slowest, time)
        times.append("“\(text)” \(time)")
    }
    check(slowest < 300, "search: \(times.joined(separator: ", ")) ms")
    start = now()
    let opened = store.path("c-many7", to: nil).count, open = ms(start)
    same(opened, 20, "a chat")
    print("  5,000 chats with 100,000 messages: start \(started) ms, list \(listed) ms, search \(times.joined(separator: ", ")) ms, open one \(open) ms")

    // The worst case: every search.txt has to be made again. The search waits for the texts, the main thread for nothing.
    for i in 0..<4_999 { unlink(store.place("c-many\(i)", "search.txt").path) }
    start = now()
    let again = Task { await store.find("rarely", limit: 100) }
    var stalled = 0.0, done = false
    Task { @MainActor in _ = await again.value; done = true }
    while !done { let before = now(); await seconds(0.002); stalled = max(stalled, now() - before) }
    let worst = ms(start)
    same(await again.value?.hits.count, 100, "without any search.txt")
    check(worst < 5_000 && stalled < 0.25, "all made again: \(worst) ms, the main thread stood still for \(Int(stalled * 1_000)) ms")
    print("  search with every search.txt gone: \(worst) ms, longest stop of the main thread \(Int(stalled * 1_000)) ms")

    // One very long chat: a question must not take longer the more there is.
    let long = store.new()
    for i in 0..<500 { store.ask(long, "short \(i)") }
    start = now()
    for i in 0..<20 { store.ask(long, "more \(i)") }
    let each = Double(ms(start)) / 20
    start = now()
    let path = store.path(long, to: nil), versions = path.map { store.versions($0.id, chat: long) }, shown = ms(start)
    same(versions.count, 520, "a long chat")
    check(each < 50 && shown < 200, "a long chat: \(each) ms for a question, \(shown) ms for 520 messages")
    print("  a chat with 520 messages: \(each) ms to store one, \(shown) ms to read all")
}
