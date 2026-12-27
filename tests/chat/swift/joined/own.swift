import Foundation

/// The set-up on this Mac as `OmlxClient` and Chat see it. The oMLX behind it is a stand-in with a key of its own.
private final class Own: OmlxOwn {
    var isChosen = true, isComing = true, seat: OmlxSeat?
    let there: OmlxSeat?
    /// How long the next searches take: a longer one that comes later overtakes the one before.
    var waits: [Double] = [], asked = 0
    init(_ server: StandIn, key: String) { there = OmlxClient.started(server.pid).map { OmlxSeat(pid: server.pid, started: $0, port: server.port, key: key) } }
    @MainActor func ready() async -> OmlxSeat? {
        asked += 1
        if !waits.isEmpty { await seconds(waits.removeFirst()) }
        seat = isComing ? nil : there
        return seat
    }
    func name(of model: String) -> String? { "Gemma 4 E4B" }
}

/// Capiz's own oMLX: a question waits for the set-up, its model is loaded without a question, and the app hears nothing of it.
@MainActor func own(_ capiz: Capiz, _ app: StandIn) async {
    let engine = StandIn.omlx("unloaded", key: String(repeating: "0123456789abcdef", count: 4)), own = Own(engine, key: String(repeating: "0123456789abcdef", count: 4))
    let (asked, before) = (app.events("request").count, capiz.store.prefs.model)
    Mac.ports.insert(engine.port)
    capiz.omlx.own = own
    same(await capiz.find(), "missing", "its set-up is not done")
    let chat = await capiz.chat(), ids = await capiz.send(chat, "What should I check first?")
    await capiz.reach(chat, .waiting); await seconds(0.3)
    same(capiz.phase(chat), .waiting, "it waits"); check(engine.events("request").isEmpty, "nobody is asked yet")

    // As `SetupCenter` ends: the model for new chats, then the news.
    _ = capiz.center.setPrefs { $0.model = FakeOmlx.qwen }
    own.isComing = false
    capiz.center.setUpChanged()
    await capiz.ends(chat, "the set-up is done")
    let answer = capiz.answer(ids.answer, chat)
    same(answer.end, .done, "it answers: \(answer.error?.rawValue ?? "")"); same(answer.model, FakeOmlx.qwen, "with the model of the set-up")
    let loads = engine.events("request").filter { ($0["path"] as? String ?? "").hasSuffix("/load") }
    same(loads.count, 1, "loaded once, without a click"); same(engine.asked.count, 1, "and asked once")

    // omp makes it load the model just now: the question waits for that, and nobody asks for it once more
    let slow = Kit.work.appendingPathComponent("slow-load.json")
    try! Data(text(["about": "Loading takes 2 s", "models": [FakeOmlx.qwen: ["loaded": false, "pinned": false]], "load": ["wait": 100]]).utf8).write(to: slow)
    engine.play(slow.path)
    func loadsNow() -> Int { engine.events("request").filter { ($0["path"] as? String ?? "").hasSuffix("/load") }.count }
    var request = URLRequest(url: URL(string: "http://127.0.0.1:\(engine.port)/v1/models/\(FakeOmlx.qwen)/load")!)
    request.httpMethod = "POST"; request.setValue("Bearer \(own.there?.key ?? "")", forHTTPHeaderField: "Authorization")
    let omp = Task { [request] in _ = await CodeWeb.ask(request, seconds: 20, local: true) }
    await until { loadsNow() == 2 }
    let during = await capiz.say(chat, "While omp loads it")
    same(during.end, .done, "it answers when omp's model is there: \(during.error?.rawValue ?? "")"); same(loadsNow(), 2, "loaded once")
    await omp.value

    // A chat from the time of the app names a model that is not here. At the end of the set-up everybody looks at the same time.
    let old = await capiz.chat()
    _ = await capiz.ask("set", ["chat": old, "model": "Only-In-The-App-9B"])
    own.isComing = true; own.seat = nil; _ = await capiz.find()
    let first = await capiz.send(old, "Do you know me?")
    await capiz.reach(old, .waiting)
    (own.isComing, own.waits, own.asked) = (false, [0.1, 0.4], 0)
    capiz.center.setUpChanged()
    await until { own.asked == 1 }
    _ = await capiz.omlx.find(port: nil)
    await capiz.ends(old, "the set-up is done for an old chat")
    same(capiz.answer(first.answer, old).end, .done, "it answers: \(capiz.answer(first.answer, old).error?.rawValue ?? "")"); same(capiz.store.chat(old)?.model, FakeOmlx.qwen, "with the new model")
    // Its look waits for a newer one, which takes its time. Stop does not wait for that, and nothing goes out afterwards.
    let answers = engine.asked.count
    (own.waits, own.asked) = ([0.1, 1.5], 0)
    let caught = await capiz.send(old, "Never mind")
    await until { own.asked == 1 }
    let newer = Task { await capiz.omlx.find(port: nil) }
    await until { own.asked == 2 }; await seconds(0.3)
    same(capiz.phase(old), .starting, "it waits for the newer look")
    let began = Date()
    _ = await capiz.ask("stop", ["chat": old])
    same(capiz.answer(caught.answer, old).end, .stopped, "stopped"); check(Date().timeIntervalSince(began) < 0.3, "at once"); same(own.asked, 2, "before the look was done")
    _ = await newer.value; await seconds(0.1)
    same(engine.asked.count, answers, "and it never went out")
    await capiz.open(chat)

    // Another set-up, and the owner does not want to wait for it
    own.isComing = true; own.seat = nil
    let stopped = await capiz.send(chat, "And then?")
    await capiz.reach(chat, .waiting)
    _ = await capiz.ask("stop", ["chat": chat])
    await capiz.ends(chat, "stopped")
    same(capiz.answer(stopped.answer, chat).end, .stopped, "Stop works while it waits"); same(engine.asked.count, answers, "this one never went out")
    check(!app.events("request").dropFirst(asked).contains { $0["path"] as? String != "/health" }, "the app was not asked anything")
    clean(engine, "Capiz's own oMLX")
    engine.stop()

    // The owner goes back to the app
    capiz.omlx.own = nil
    _ = capiz.center.setPrefs { $0.model = before }
    same(await capiz.find(), "ready", "the app is asked again")
}
