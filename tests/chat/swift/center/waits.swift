import Foundation

private let small = "sample-e4b-it-4bit"
private let coming = CodeOmlx(state: .missing, own: true)
/// Capiz's own oMLX with these models; the ones in `loaded` can be asked.
private func engine(_ models: [String] = [small], loaded: [String] = []) -> CodeOmlx {
    CodeOmlx(state: .ready, port: 51_234, models: models.map { FakeOmlx.model($0, loaded: loaded.contains($0)) }, own: true)
}

/// The first question comes before there is a model: it waits for the set-up on this Mac and goes out by itself.
@MainActor func waits() async {
    func world(_ store: ChatStoring = FakeStore()) async -> World {
        let w = World(store)
        w.store.prefs.model = ""
        (w.omlx.isOwn, w.omlx.isComing, w.omlx.state, w.omlx.next) = (true, true, coming, coming)
        await w.hello()
        _ = took()
        return w
    }
    let w = await world(), a = await w.chat()
    let one = await w.send(a, "What is a heat pump?")
    await w.reach(a, .waiting); w.equal(a, "waits for the set-up")
    check(w.store.message(one.question, chat: a)?.text == "What is a heat pump?" && w.store.message(one.answer, chat: a)?.end == nil, "the question and the line of the answer are stored")
    same(await w.ask("send", ["chat": a, "text": "And?"])["failed"] as? String, "not_now", "one question for each chat")
    let b = await w.chat(), two = await w.send(b, "And a fridge?")
    await w.reach(b, .waiting)
    let c = await w.chat()
    same(await w.ask("send", ["chat": c, "text": "Third"])["failed"] as? String, "too_many", "one that waits counts")
    for _ in 0..<3 { w.pass(300); w.center.setUpChanged(); await seconds(0.01) }
    same([w.phase(a), w.phase(b)], [.waiting, .waiting], "news of the set-up do not end it"); same(w.center.runs[a]?.live.quiet, false, "and it is not \"still waiting\" for oMLX")
    check(w.asker.bodies.isEmpty && !calls.contains { $0.hasPrefix("omlx") }, "nothing is asked meanwhile")

    // Done, with the model that the set-up has chosen. It is not loaded any more: that takes no click.
    _ = w.center.setPrefs { $0.model = small }
    (w.omlx.isComing, w.omlx.next) = (false, engine())
    w.center.setUpChanged()
    await w.idle(a); await w.idle(b)
    for (chat, ids) in [(a, one), (b, two)] {
        let got = w.answer(ids.answer, chat)
        same([got.end?.rawValue, got.text, got.model, w.store.chat(chat)?.model], ["done", "Hello.", small, small], "it goes on by itself")
        check((got.ms ?? .max) < 10_000, "a download is no part of its time: \(got.ms ?? -1)")
        await w.open(chat); w.equal(chat, "after the set-up")
    }
    same(w.asker.bodies.compactMap { $0["model"] as? String }, [small, small], "both ask the new model"); same(calls.filter { $0.hasPrefix("omlx.load") }, ["omlx.load \(small)"], "it is loaded once")
    same(w.main.phases(b), ["waiting", "idle"], "what the page was told")

    // Stopped, deleted, and given up
    let s = await world(), chat = await s.chat(), stopped = await s.send(chat, "Stop me"); await s.reach(chat, .waiting)
    s.pass(60)
    same(await s.ask("stop", ["chat": chat])["stopped"] as? Bool, true, "stop works while it waits")
    same(s.answer(stopped.answer, chat).end, .stopped, "stopped"); s.equal(chat, "stopped while it waits")
    let again = await s.ask("again", ["chat": chat, "message": stopped.answer, "how": "same"])["answer"] as? String ?? "?"
    await s.reach(chat, .waiting)
    let gone = await s.chat(); _ = await s.send(gone, "Delete me"); await s.reach(gone, .waiting)
    same(await s.ask("delete", ["chat": gone])["removed"] as? Bool, true, "deleted while it waits")
    s.omlx.isComing = false; s.center.setUpChanged()
    await s.idle(chat)
    same([s.answer(again, chat).end?.rawValue, s.answer(again, chat).error?.rawValue], ["error", "omlx_missing"], "the set-up was given up"); await s.open(chat); s.equal(chat, "given up")
    check(s.asker.bodies.isEmpty && s.store.chat(gone) == nil, "nothing was asked")

    // A chat from the time of the app names a model that is not here. While one that is here stays.
    let o = await world()
    o.store.prefs.model = "Old-35B"
    let old = await o.chat(); await o.send(old, "Hello"); await o.reach(old, .waiting)
    let kept = await o.chat(); _ = await o.ask("set", ["chat": kept, "model": FakeOmlx.other]); await o.send(kept, "Hello"); await o.reach(kept, .waiting)
    _ = o.center.setPrefs { $0.model = small }
    (o.omlx.isComing, o.omlx.next) = (false, engine([FakeOmlx.other, small], loaded: [FakeOmlx.other, small]))
    o.center.setUpChanged(); await o.idle(old); await o.idle(kept)
    same([old, kept].map { o.store.chat($0)?.model }, [small, FakeOmlx.other], "which model answers"); same(o.store.path(old, to: nil).last?.end, .done, "and it does")
    // The same while the end of the set-up looks too: what the own look found counts, and not a state that is still being searched for.
    let p = await world()
    p.store.prefs.model = "Old-35B"
    let late = await p.chat(); await p.send(late, "Hello"); await p.reach(late, .waiting)
    _ = p.center.setPrefs { $0.model = small }
    (p.omlx.isComing, p.omlx.next, p.omlx.isOvertaken) = (false, engine(), true)
    p.center.setUpChanged(); await until { p.omlx.state.state == .searching }; await seconds(0.02)
    same(p.phase(late), .starting, "it waits for the next look")
    p.omlx.isOvertaken = false; p.omlx.state = engine(); await p.idle(late)
    same(p.store.chat(late)?.model, small, "it takes the new model"); same(p.store.path(late, to: nil).last?.end, .done, "and that one answers")

    // On the disk: Capiz is closed or killed while it waits. The question is there, and "ask again" waits again.
    let root = Kit.work.appendingPathComponent("waits")
    try! FileManager.default.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    func store() -> ChatStore { ChatStore(data: root, withoutKey: { $0 }) }
    var d = await world(store())
    let last = await d.chat()
    var ids = await d.send(last, "Keep me"); await d.reach(last, .waiting)
    for way in ["killed", "closed"] {
        if way == "closed" { d.center.endAll() }
        d = await world(store()); await d.open(last)
        same([d.answer(ids.question, last).text, d.answer(ids.answer, last).end?.rawValue, d.phase(last).rawValue], ["Keep me", "closed", "idle"], "\(way) while it waits")
        ids.answer = await d.ask("again", ["chat": last, "message": ids.answer, "how": "same"])["answer"] as? String ?? "?"
        await d.reach(last, .waiting); d.equal(last, "asked again after it was \(way)")
    }
    d.center.endAll()
}

/// Only Capiz uses its own oMLX, so an answer loads its model without a question. The oMLX app is never made to load one.
@MainActor func own() async {
    let w = World()
    w.store.prefs.model = small
    (w.omlx.isOwn, w.omlx.state, w.omlx.next) = (true, engine(), engine())
    await w.hello()
    let chat = await w.chat()
    func loads() -> [String] { took().filter { $0.hasPrefix("omlx.load") } }
    _ = took()
    let first = await w.say(chat, "Hello")
    same(w.answer(first.answer, chat).end, .done, "loaded, then asked"); same(loads(), ["omlx.load \(small)"], "once")
    await w.say(chat, "More"); same(loads(), [], "it is there")

    // It let go of the model after ten quiet minutes, and nobody has told Chat
    w.omlx.next = engine()
    same(w.omlx.state.models[0].loaded, true, "what Chat knows is old")
    w.asker.turns = [.say([.text("Half"), .end("length")])]
    let half = await w.say(chat, "Later"); same(w.answer(half.answer, chat).end, .length, "asked all the same"); same(loads().count, 1, "loaded again")
    for (command, more) in [("more", [:]), ("again", ["how": "same"])] {
        w.omlx.next = engine()
        _ = await w.ask(command, ["chat": chat, "message": half.answer].merging(more) { $1 }); await w.idle(chat)
        same(w.store.path(chat, to: nil).last?.end, .done, command); same(loads().count, 1, "\(command) loads it too")
    }

    // It takes a minute: the answer waits, and says how it ended
    w.omlx.slow = true
    for (end, error) in [(engine(loaded: [small]), nil), (CodeOmlx(state: .ready, port: 51_234, error: .no_memory, models: engine().models, own: true), .no_memory), (CodeOmlx(state: .off, error: .omlx_off, own: true), .omlx_off)] as [(CodeOmlx, ChatErrorCode?)] {
        w.omlx.next = engine()
        let ids = await w.send(chat, "Slowly")
        await until { w.omlx.state.state == .loading }; await seconds(0.02)
        same(w.phase(chat), .starting, "while it loads"); w.equal(chat, "while it loads")
        let asked = w.asker.bodies.count
        w.omlx.next = end; w.omlx.state = end; await w.idle(chat)
        same(w.answer(ids.answer, chat).error, error, "how loading ended"); same(w.asker.bodies.count, asked + (error == nil ? 1 : 0), "asked only when it is there"); same(loads().count, 1, "one try")
    }
    w.omlx.next = engine(); _ = await w.send(chat, "Stop"); await until { w.omlx.state.state == .loading }
    _ = await w.ask("stop", ["chat": chat]); let before = w.asker.bodies.count
    w.omlx.state = engine(loaded: [small]); await seconds(0.02)
    same(w.asker.bodies.count, before, "stopped while it loads"); _ = took()

    // Another chat loads its model right now: this one comes after it
    let both = [small, FakeOmlx.other], second = await w.chat()
    _ = await w.ask("set", ["chat": second, "model": FakeOmlx.other])
    w.omlx.next = engine(both)
    let mine = await w.send(chat, "First"); await until { w.omlx.state.state == .loading }
    w.omlx.next = w.omlx.state
    let other = await w.send(second, "Second"); await seconds(0.02)
    same(loads(), ["omlx.load \(small)"], "only one at a time")
    (w.omlx.slow, w.omlx.next) = (false, engine(both, loaded: [small])); w.omlx.state = w.omlx.next
    await w.idle(chat); await w.idle(second)
    same([w.answer(mine.answer, chat).end, w.answer(other.answer, second).end], [.done, .done], "both are answered"); same(loads(), ["omlx.load \(FakeOmlx.other)"], "the second one after the first")
    // The set-up begins to load its own model in the same moment.
    (w.omlx.isTaken, w.omlx.next) = (true, engine(both)); w.omlx.state = w.omlx.next; _ = loads()
    let late = await w.send(chat, "Third"); await until { w.omlx.state.state == .loading }; await seconds(0.02)
    w.omlx.next = engine(both, loaded: [FakeOmlx.other]); w.omlx.state = w.omlx.next; await w.idle(chat)
    same(w.answer(late.answer, chat).end, .done, "answered after that one: \(w.answer(late.answer, chat).error?.rawValue ?? "")"); same(loads(), ["omlx.load \(small)", "omlx.load \(small)"], "asked for again")
    w.omlx.refuses = .no_memory; w.omlx.next = engine()
    same(w.answer((await w.say(chat, "No room")).answer, chat).error, .no_memory, "refused at once"); same(loads().count, 1, "and not tried again")

    // The app of the owner
    (w.omlx.isOwn, w.omlx.refuses) = (false, nil)
    w.omlx.next = CodeOmlx(state: .ready, port: 8_123, models: [FakeOmlx.model(small, loaded: false)]); w.omlx.state = w.omlx.next
    same(w.answer((await w.say(chat, "Hello")).answer, chat).error, .not_loaded, "a click decides there"); same(loads(), [], "nothing is loaded")
}
