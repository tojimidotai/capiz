import Foundation

/// Up to three pictures of a page that was opened (part E of the plan).
@MainActor func pictures() async {
    let done = FakeAsker.Turn.say([.text("Look:\n\n[w2 i1]"), .end("stop")]), kitchen = "https://two.example/back?id=7"
    func world() async -> (World, String) {
        let w = World()
        w.web.pages[kitchen] = .success(FakeWeb.kitchen)
        await w.hello()
        let chat = await w.chat(web: true)
        w.asker.turns = [FakeAsker.call(search("kitchens")), done]
        await w.say(chat, "Find kitchens")
        return (w, chat)
    }
    func image(_ n: Int, _ k: Int, _ w: World, _ chat: String) -> String? { w.store.webPicture(n, k, chat: chat).map { String(decoding: Data(base64Encoded: $0.base64) ?? Data(), as: UTF8.self) } }
    let offers = FakeWeb.kitchen.pictures.map(\.url)

    // All of them are asked for at the same time. The good ones count, in the order of the page.
    let (w, chat) = await world()
    w.asker.turns = [FakeAsker.call(openPage(2)), done]
    let ids = await w.say(chat, "Open it"), source = w.store.sources(chat)[1]
    same(w.web.looked, offers, "every picture that the page offers, whatever the model says")
    same(source.pictures?.map { "\($0.k) \($0.alt)" }, ["1 The kitchen", "2 The window", "3 "], "three of them"); same((1...3).map { image(2, $0, w, chat) }, ["share", "window", "plan"], "the right ones")
    let told = (w.asker.bodies.last?["messages"] as? [[String: Any]] ?? []).last { $0["role"] as? String == "tool" }?["content"] as? String ?? ""
    check(told.contains("[w2 i1] The kitchen") && told.contains("[w2 i2] The window") && !told.contains("img.example") && !told.contains("share.jpg"), "the model hears of them, without an address: \(told)")
    same(w.answer(ids.answer, chat).steps?.map(\.state), [.done], "one step"); w.equal(chat, "with pictures")
    let small = await w.window(chat)
    for page in [w.main, small] {
        let got = await w.ask("web.picture", (page.outlet.isWindow ? [:] : ["chat": chat]).merging(["n": 2, "k": 2]) { $1 }, from: page, click: false)
        same([got["mime"] as? String, got["base64"] as? String], ["image/jpeg", Data("window".utf8).base64EncodedString()], "for the page"); same(got["w"] as? Int, 1_200, "with its size")
    }
    for (n, k) in [(1, 1), (9, 1)] { same(await w.ask("web.picture", ["chat": chat, "n": n, "k": k])["failed"] as? String, "gone", "no picture \(n) \(k)") }

    // Opened again, a mark leads to the same picture. What the page has now is not even asked for.
    w.web.pictures["https://two.example/share.jpg"] = .success(Data("another".utf8))
    w.asker.turns = [FakeAsker.call(openPage(2)), done]
    await w.say(chat, "Once more")
    same(w.web.looked.count, offers.count, "not fetched again"); same(image(2, 1, w, chat), "share", "the same picture")
    w.asker.turns = [FakeAsker.call(openPage(1)), done]
    w.web.pages["https://www.one.example/deposit"] = .failure(ChatError(.page_none))
    await w.say(chat, "The other one")
    same(w.web.looked.count, offers.count, "a page that can't be read has none")

    // They come in any order.
    do {
        let (w, chat) = await world()
        var left = offers
        w.web.beforePicture = { url in await until { left.last == url }; left.removeLast() }
        w.asker.turns = [FakeAsker.call(openPage(2)), done]
        await w.say(chat, "Open it")
        same((1...3).map { image(2, $0, w, chat) }, ["share", "window", "plan"], "the last one came first"); w.equal(chat, "in another order")
    }
    // One of them is slow. Three good ones before it: nobody waits. One that stands before others is waited for, but not longer than six seconds.
    for (slow, waits, want) in [("https://two.example/plan.png", false, ["a", "b", "c"]), ("https://two.example/share.jpg", true, ["b", "c", "plan"])] {
        let (w, chat) = await world()
        w.web.pictures["https://two.example/share.jpg"] = .success(Data("a".utf8)); w.web.pictures["https://two.example/gone.jpg"] = .success(Data("b".utf8)); w.web.pictures["https://img.example/window.jpg"] = .success(Data("c".utf8))
        var release = false
        w.web.beforePicture = { url in if url == slow { await until { release } } }
        w.asker.turns = [FakeAsker.call(openPage(2)), done]
        _ = await w.send(chat, "Open it")
        if waits {
            await until { w.web.looked.count == offers.count }
            await seconds(0.03); w.pass(ChatLimit.webPictureSeconds - 0.1); await seconds(0.03)
            same(w.phase(chat), .opening, "it waits for the first one")
            w.pass(0.2)
        }
        await w.idle(chat)
        same((1...3).map { image(2, $0, w, chat) }, want, "the first three that are there (\(waits))")
        release = true; await seconds(0.05)
        same((1...3).map { image(2, $0, w, chat) }, want, "one that comes late does not count (\(waits))"); same(w.store.sources(chat)[1].pictures?.count, 3, "nor is it added"); w.equal(chat, "one was slow")
    }
    // Stopped, deleted, or no room: nothing is kept, and nothing comes back.
    for end in ["stop", "delete", "full"] {
        let (w, chat) = await world()
        var release = false
        w.web.beforePicture = { _ in await until { release } }
        w.asker.turns = [FakeAsker.call(openPage(2)), done]
        let ids = await w.send(chat, "Open it")
        await until { w.web.looked.count == offers.count }
        same(w.web.looked.count, offers.count, "all at the same time"); _ = took()
        if end == "full" { (w.store as! FakeStore).full = .no_space } else { _ = await w.ask(end, ["chat": chat]) }
        release = true; await seconds(0.05); w.pass(10); await seconds(0.02)
        check(!took().contains { $0.hasPrefix("store.webPictures") } && w.store.webPicture(2, 1, chat: chat) == nil, "\(end): late pictures are thrown away")
        (w.store as! FakeStore).full = nil
        if end == "delete" { check(w.store.chat(chat) == nil && w.center.runs.isEmpty, "the chat stays away") } else {
            await w.idle(chat)
            same(w.store.sources(chat)[1].pictures, nil, "\(end): the source has none"); check(w.store.webText(2, chat: chat) != nil, "\(end): but its text"); w.equal(chat, end)
            if end == "stop" { same(w.answer(ids.answer, chat).end, .stopped, "stopped") }
        }
    }
}
