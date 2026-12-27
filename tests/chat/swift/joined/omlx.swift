import Foundation

/// oMLX is closed and started again, another program takes its port, and models come and go. Gives back the new oMLX.
@MainActor func omlx(_ capiz: Capiz, _ old: StandIn) async -> StandIn {
    let chat = await capiz.chat()
    // In the middle of an answer
    old.play([Turn.long])
    let ids = await capiz.send(chat, "Write for long"); await capiz.writes(chat)
    old.stop()
    await capiz.ends(chat, "oMLX was closed")
    let half = capiz.answer(ids.answer, chat)
    check([.cut, .error].contains(half.end) && half.text.hasPrefix("word"), "what was written stays: \(half.end?.rawValue ?? "-") \(half.error?.rawValue ?? "")")
    let off = await capiz.say(chat, "Are you there?")
    same(off.error, .omlx_off, "it is off")

    // Another program at the same port says all the right words. The app itself runs, and has no port yet.
    let app = Process()
    app.executableURL = URL(fileURLWithPath: "/bin/sleep"); app.arguments = ["60"]
    try! app.run()
    defer { app.terminate() }
    let thief = StandIn.omlx("normal", key: key)
    Mac.ports.insert(thief.port)
    (Mac.app, capiz.code.omlxPort) = (app.processIdentifier, thief.port)
    let state = await capiz.find()
    check(["other", "needs-key"].contains(state) || capiz.link.state.error != nil, "not the oMLX app: \(state)")
    let stolen = await capiz.say(chat, "Who are you?")
    check(stolen.end == .error && stolen.text.isEmpty, "nothing is asked there: \(stolen.error?.rawValue ?? "-")")
    check(!thief.events("request").isEmpty && Set(thief.events("request").compactMap { $0["key"] as? String }) == ["none"] && thief.asked.isEmpty, "it was looked at, and got neither the key nor a question")
    thief.stop()
    // The same without asking for a key: it would get the words, if only its answers counted.
    let open = StandIn.omlx("normal", key: ""), other = await capiz.chat()
    Mac.ports.insert(open.port)
    for app in [app.processIdentifier, nil] as [Int32?] {
        (Mac.app, capiz.code.omlxPort) = (app, open.port)
        check(await capiz.find() != "ready", "one that asks for no key is not the owner's either")
        let words = await capiz.say(other, "Do you hear me?")
        check(words.end == .error && words.text.isEmpty, "nothing is asked there either: \(words.error?.rawValue ?? "-")")
    }
    await seconds(0.1)
    check(!open.events("request").isEmpty && open.asked.isEmpty && Set(open.events("request").compactMap { $0["key"] as? String }) == ["none"], "it was only looked at")
    open.stop()
    await capiz.open(chat)

    // oMLX is back, at another port
    let new = StandIn.omlx("normal", key: key)
    (Mac.app, capiz.code.omlxPort) = (new.pid, nil)
    Mac.ports.insert(new.port)
    same(await capiz.find(), "ready", "it is back")
    let again = await capiz.ask("again", ["chat": chat, "message": stolen.id, "how": "same"])["answer"] as? String ?? "?"
    await capiz.ends(chat, "again")
    same(capiz.answer(again, chat).text, "4", "it answers"); same(capiz.store.versions(again, chat: chat).of, 1, "the empty one is gone")

    // A model that is not loaded is loaded with a click, never by a question
    new.play("unloaded")
    _ = await capiz.find()
    let count = new.asked.count, not = await capiz.say(chat, "Hello?")
    same(not.error, .not_loaded, "not loaded"); same(new.asked.count, count, "nothing is asked that would load it")
    same(await capiz.ask("omlx.load", ["model": FakeOmlx.qwen], click: false)["failed"] as? String, "need_click", "nobody loads it without a click")
    check(!new.events("request").contains { ($0["path"] as? String ?? "").hasSuffix("load") }, "nothing was loaded so far")
    _ = await capiz.ask("omlx.load", ["model": FakeOmlx.qwen])
    check(await until(8) { capiz.link.state.models.first { $0.id == FakeOmlx.qwen }?.loaded == true }, "loaded with a click")
    let good = await capiz.say(chat, "Hello again")
    same(good.end, .done, "it answers: \(good.error?.rawValue ?? "")")
    return new
}

/// What has to be true of an oMLX whatever was played.
func clean(_ server: StandIn, _ what: String) {
    let all = server.events("request")
    check(!all.contains { $0["leak"] as? Bool == true }, "\(what): the key stands only in its header")
    check(!all.contains { $0["unloaded"] as? Bool == true }, "\(what): no request names a model that is not loaded")
    let paths = Set(all.compactMap { $0["path"] as? String }.map { $0.hasSuffix("/load") ? "load" : $0 })
    check(paths.isSubset(of: ["/health", "/v1/models/status", "load", "/v1/chat/completions", "/v1/web/search"]), "\(what): only what the plan names: \(paths.sorted())")
    check(server.events("mistake").isEmpty, "\(what): the stand-in worked")
}
