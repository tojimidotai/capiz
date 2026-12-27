import Foundation

// The oMLX app ends, or it only starts its server again, while an omp knows its port. Here a small shell is the app: its server is a child of it, as in the real one.

/// Starts its server at the same port again whenever that has ended, after `pause` seconds.
private final class App {
    let process = Process(), port: Int, log = newFolder("log").appendingPathComponent("log.jsonl")
    var pid: Int32 { process.processIdentifier }
    var server: Int32? { OmlxClient.listeners(on: port).first }

    init(at port: Int? = nil, pause: Double = 1) {
        let free = port == nil ? Server.omlx() : nil            // a port that nobody has
        self.port = port ?? free!.port
        free?.stop()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", """
            trap 'kill $child; exit' TERM
            while :; do /usr/bin/python3 -IB "$1" --port "$2" --key "$3" --log "$4" & child=$!; wait $child; sleep "$5" & child=$!; wait $child; done
            """, "sh", kitFolder + "/fake_omlx.py", "\(self.port)", canary, log.path, "\(pause)"]
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try! process.run()
        remember(process)
    }
    func answers(line: Int = #line) async { await until("the server of the app", line: line) { self.server != nil } }
    func endServer() { if let server, server > 1 { kill(server, SIGKILL) } }
    func quit() { if process.isRunning { process.terminate(); wait(for: process) } }
    deinit { if process.isRunning { process.terminate() } }
}

/// The owner's Mac: which app runs, and what he chose.
private final class Mac: OmlxOwn {
    var app: App?, other: OmlxOther?, isChosen = false, gone = 0, client: OmlxClient!
    let isComing = false, seat: OmlxSeat? = nil
    @MainActor init(_ app: App?, key: String? = canary) {
        self.app = app
        let store = CodeStore(data: newFolder("quits"))
        if let key { check(store.setKey(key), "key") }
        client = OmlxClient(store: store, places: .init(app: { [weak self] in self?.app.flatMap { $0.process.isRunning ? $0.pid : nil } },
                                                        installed: { true }, standardPort: app?.port ?? 1))
        client.own = self
        client.onChange = { note($0.json) }
        client.onGone = { [weak self] in self?.gone += 1 }
    }
    func ready() async -> OmlxSeat? { nil }
    func name(of model: String) -> String? { nil }
    /// "ok" or the reason, and how long it took.
    @MainActor func asks(_ port: Int, _ patience: Double = 20) async -> (String, Double) {
        let began = Date(), problem = await client.stillThere(at: port, seconds: patience)
        return (problem?.rawValue ?? "ok", Date().timeIntervalSince(began))
    }
}

/// Another engine, only so that something else is chosen.
private final class Else: OmlxOther {
    let who = CodeOther(name: "Ollama", kind: .ollama)
    func look() async -> CodeOmlx { CodeOmlx(state: .off, error: .omlx_off, other: who) }
    func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? { nil }
}

@MainActor func testQuits() async {
    async let a: Void = restarts(), b: Void = quits(), c: Void = crashes(), d: Void = switches(), e: Void = byHand(), f: Void = stops()
    _ = await (a, b, c, d, e, f)
}

/// Only the server ends and comes again, and it can be busy: the app is still there, so nothing is lost and nobody is told anything.
@MainActor private func restarts() async {
    let app = App(), mac = Mac(app); await app.answers()
    same(await mac.client.find(port: nil).state, .ready, "the app")
    same(await mac.asks(app.port).0, "ok", "its server is there"); same(await mac.asks(app.port + 1).0, "omlx_off", "but not at another port")
    let first = app.server
    app.endServer()
    let held = await holdsUp {
        let (said, took) = await mac.asks(app.port)
        same(said, "ok", "the same port again"); check(took > 0.5, "that was waited for: \(took) s")
    }
    check(app.server != nil && app.server != first, "another server"); check(held < 0.5, "the window waited \(held) s")

    // Busy, for example with loading a model.
    let halted = app.server ?? 0
    func halt(_ seconds: Double) { if halted > 1 { kill(halted, SIGSTOP); DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { kill(halted, SIGCONT) } } }
    halt(1.5)
    let (soon, short) = await mac.asks(app.port, 0.4); same(soon, "busy", "not proved in time"); check(short < 1.3, "and not waited for any longer: \(short) s")
    same(await mac.asks(app.port).0, "ok", "proved as soon as it takes connections again")
    same(mac.gone, 0, "the app was there all the time")
    app.quit()
}

/// The person quits the app. Who comes to its port next gets nothing.
@MainActor private func quits() async {
    let app = App(), mac = Mac(app); await app.answers()
    _ = await mac.client.find(port: nil); _ = await mac.client.find(port: nil)
    app.quit()
    await until("Capiz knows it") { mac.gone == 1 }
    let thief = Server(here + "/impostor.py", ["self", "127.0.0.1", "\(app.port)"], ownLog: true)
    same(thief.port, app.port, "the same port")
    let (said, took) = await mac.asks(app.port); same(said, "omlx_off", "nothing goes to the next one at its port"); check(took < 1, "that is sure at once: \(took) s")
    same(text(thief.log), "", "it was asked nothing"); thief.stop()
    // The app is opened again: it is another process at the same port.
    let new = App(at: app.port); await new.answers(); mac.app = new
    same(await mac.asks(app.port).0, "ok", "it is the app again"); same(await mac.client.find(port: nil).state, .ready, "and found"); same(mac.gone, 1, "told once")
    new.quit(); await until("the new one is gone too") { mac.gone == 2 }
}

/// The app is gone, but its server is left over and still answers: nobody can tell any more whose it is.
@MainActor private func crashes() async {
    let app = App(), mac = Mac(app); await app.answers()
    _ = await mac.client.find(port: nil)
    let left = app.server ?? 0
    kill(app.pid, SIGKILL)
    await until("Capiz knows it") { mac.gone == 1 }
    check(app.server == left && left > 1, "its server is left"); same(await mac.asks(app.port).0, "omlx_off", "it does not count")
    if left > 1 { kill(left, SIGKILL) }
    // Another app is there before anybody has noticed the end of the first one: that one is gone all the same, once.
    let one = App(), two = App(), both = Mac(one); await one.answers(); await two.answers()
    _ = await both.client.find(port: nil); both.app = two; _ = await both.client.find(port: nil)
    same(both.gone, 1, "another app"); one.quit(); await pause(0.3); same(both.gone, 1, "the end of the first one is no news"); two.quit()
    await until("the second one is gone") { both.gone == 2 }
}

/// Something else is chosen meanwhile.
@MainActor private func switches() async {
    let app = App(pause: 30), mac = Mac(app), other = Else(); await app.answers()
    _ = await mac.client.find(port: nil)
    mac.other = other; same(await mac.asks(app.port).0, "omlx_off", "another engine"); mac.other = nil
    mac.isChosen = true; same(await mac.asks(app.port).0, "omlx_off", "Capiz's own one"); mac.isChosen = false
    same(await mac.asks(app.port).0, "ok", "and back")
    app.endServer()
    let late = Task { await mac.asks(app.port) }
    await pause(0.5); mac.other = other
    let (said, took) = await late.value; same(said, "omlx_off", "while the server of the app is awaited"); check(took < 3, "nobody waits for it any more: \(took) s")
    app.quit(); await pause(0.3); same(mac.gone, 0, "and that the app ends is no news then")
}

/// A server that somebody started without the app. It has no key, and it counts as long as in every other look.
@MainActor private func byHand() async {
    let server = Server.omlx("--key", ""), mac = Mac(nil, key: nil)
    same(await mac.client.find(port: server.port).state, .ready, "a server without the app")
    same(await mac.asks(server.port).0, "ok", "it is there"); same(await mac.asks(server.port + 1).0, "omlx_off", "at its port only")
    server.stop()
    let next = Server.omlx("--key", "", "--port", "\(server.port)")
    same(await mac.asks(server.port).0, "omlx_off", "another one at the same port was not looked at yet"); same(next.requests.count, 0, "nor asked anything")
    same(await mac.client.find(port: nil).state, .ready, "a look"); same(await mac.asks(server.port).0, "ok", "and then it counts"); next.stop()
    same(mac.gone, 0, "there was no app")
}

/// The server does not come back, or somebody else takes its port in the meantime.
@MainActor private func stops() async {
    let app = App(pause: 60), mac = Mac(app); await app.answers()
    _ = await mac.client.find(port: nil)
    mac.client.restartSeconds = 1
    app.endServer(); await until("nobody is there") { app.server == nil }
    let (said, took) = await mac.asks(app.port); same(said, "omlx_off", "it stays away"); check(took > 0.9 && took < 4, "waited \(took) s")
    mac.client.restartSeconds = 20
    let thief = Server(here + "/impostor.py", ["self", "127.0.0.1", "\(app.port)"], ownLog: true)
    let (who, soon) = await mac.asks(app.port); same(who, "omlx_off", "somebody else at its port"); check(soon < 1, "that is no server that starts: \(soon) s")
    same(text(thief.log), "", "it was asked nothing"); same(mac.gone, 0, "the app still runs"); thief.stop(); app.quit()
}
