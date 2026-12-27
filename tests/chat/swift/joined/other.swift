import Foundation

/// Another engine that the owner chose, as `SetupOther` gives it to `OmlxClient`: one process at one port, here the stand-in, and what it says of its models.
private final class Engine: OmlxOther {
    let who = CodeOther(name: "LM Studio", kind: .lmstudio)
    let seat: OmlxSeat
    var models: [CodeModel], beforeLast: () -> Void = {}
    init(_ server: StandIn, _ models: [CodeModel]) { (seat, self.models) = (OmlxSeat(pid: server.pid, started: OmlxClient.started(server.pid) ?? 0, port: server.port, key: ""), models) }
    func look() async -> CodeOmlx {
        await MainActor.run { OmlxClient.holds(seat) ? CodeOmlx(state: .ready, port: seat.port, models: models, other: who) : CodeOmlx(state: .off, port: seat.port, error: .omlx_off, other: who) }
    }
    @MainActor func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? { beforeLast(); return port == seat.port && OmlxClient.holds(seat) ? nil : .omlx_other }
}

/// The set-up while another engine is in use.
private final class Own: OmlxOwn {
    let isChosen = false, isComing = false, seat: OmlxSeat? = nil
    var other: OmlxOther?
    init(_ other: OmlxOther) { self.other = other }
    func ready() async -> OmlxSeat? { nil }
    func name(of model: String) -> String? { nil }
}

/// With the key of oMLX stored and oMLX running: another engine answers, sees no key, and oMLX is not asked anything.
@MainActor func other(_ capiz: Capiz, _ app: StandIn) async {
    let server = StandIn.omlx("normal", key: ""), model = FakeOmlx.model(FakeOmlx.qwen, context: 8_192), engine = Engine(server, [model]), own = Own(engine)
    Mac.ports.insert(server.port)
    let chat = await capiz.chat(["web": true]), asked = app.events("request").count
    capiz.omlx.own = own
    // No look in between: the first question already goes to the new one.
    let first = await capiz.say(chat, "What is two and two?")
    same([first.text, first.thinking ?? "", first.end?.rawValue ?? first.error?.rawValue ?? ""], ["4", "Two plus two is four.", "done"], "it answers: \(first.error?.rawValue ?? "")")
    same(server.asked.last?.keys.sorted(), ["max_tokens", "messages", "model", "stream", "stream_options"], "with the fields that everybody knows"); same(server.asked.last?["max_tokens"] as? Int, 2_048, "and room for the question")
    same(first.memory?.max, 8_192, "what it reads at once")
    same(await capiz.find(), "ready", "the page looks"); same((await capiz.ask("omlx.find")["other"] as? [String: Any])?["name"] as? String, "LM Studio", "and hears its name")
    check(capiz.code.hasKey, "the key of oMLX is stored all the time")
    same(Set(server.events("request").compactMap { $0["key"] as? String }), ["none"], "and never sent"); same(Set(server.events("request").compactMap { $0["path"] as? String }), ["/v1/chat/completions"], "it is asked for answers only")

    // Its model is not known there, and nobody loads or searches with it
    engine.models[0].id = "another"; let count = server.asked.count
    same(await capiz.say(chat, "Hello?").error, .no_model, "a model that is gone")
    engine.models[0].id = FakeOmlx.qwen
    // It ends between the look and the question
    engine.beforeLast = { server.stop() }
    same(await capiz.say(chat, "Are you there?").error, .omlx_other, "it went away in the last moment"); same(server.asked.count, count, "nothing went out")
    engine.beforeLast = {}
    same(await capiz.say(chat, "And now?").error, .omlx_off, "it is off")
    same(app.events("request").count, asked, "oMLX was not asked in all this time")

    // Back to the app
    capiz.omlx.own = nil
    let back = await capiz.say(chat, "What is two and two?")
    same([back.text, back.end?.rawValue ?? back.error?.rawValue ?? ""], ["4", "done"], "oMLX answers again"); check(app.asked.last?["reasoning_effort"] != nil && app.asked.last?["tools"] != nil, "with all that it knows")
    same(app.events("request").last?["key"] as? String, "right", "and with its key")
}
