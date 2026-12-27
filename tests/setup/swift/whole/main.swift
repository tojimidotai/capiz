import Foundation

// Usage: whole <work folder> <tests/setup/kit> <this folder> -

setlinebuf(stdout)
let small = "gemma-4-E2B-it-oQ4e-mtp", big = "gemma-4-E4B-it-oQ4e-mtp"

/// omp is not part of this: Chat does not need it.
final class NoOmp: OmpInstalling {
    let state = CodeOmp(state: .none, tested: "1")
    var onChange: ((CodeOmp) -> Void)?
    func download(latest: Bool) {}
    func look() {}
    func cancel() {}
    func verified() async -> Result<URL, CodeError> { .failure(CodeError(.no_omp)) }
}

/// One run of Capiz on a data folder, with the parts that AppDelegate makes.
final class Capiz {
    let engine: EngineInstall, models: ModelStore, process: EngineProcess, omlx: OmlxClient, store: CodeStore
    private(set) var center: SetupCenter!
    var asked = 0
    static var chat = "", code = ""

    init(_ data: URL, _ line: Data) {
        let fake = ModelStore.Source.fake(line)!
        store = CodeStore(data: data)
        engine = EngineInstall(data: data, runner: Runner(), source: EngineInstall.Source.fake(line)!)
        models = ModelStore(data: data, catalog: fake.catalog, source: fake.source)
        process = EngineProcess(data: data, install: engine, models: models.folder)
        omlx = OmlxClient(store: store, places: OmlxClient.Places(app: { nil }, installed: { false }, standardPort: 1))
        center = SetupCenter(SetupCenter.Parts(
            data: data, engine: engine, process: process, models: models, omp: NoOmp(), ompSize: 1, omlx: omlx,
            other: SetupOther(data: data, places: .only(nil), never: SetupOther.Never(hermes: { nil }, app: { nil }, ofProject: { _ in false })), appThere: { false }, memory: 16, system: "27.2", space: { SetupDisk.free(data) }, busy: { false }, tied: { false },
            chat: SetupCenter.Pref(get: { Capiz.chat }, set: { Capiz.chat = $0 }), code: SetupCenter.Pref(get: { Capiz.code }, set: { Capiz.code = $0 }),
            ask: { [unowned self] _ in asked += 1; return true }, switched: {}, chatWaits: {}, push: { _ in }))
        omlx.own = center
    }
    var job: SetupJob? { center.state().job }
    var known: [String] { omlx.state.models.map(\.id).sorted() }
    func over(_ what: String) async {
        await until("\(what): the job is over") { self.job == nil || self.job?.state == .failed }
        let error = await MainActor.run { job?.error }
        check(error == nil, "\(what): \(String(describing: error))")
    }
}
func alive(_ pid: Int32?) -> Bool { pid.map { kill($0, 0) == 0 } ?? false }

Task { @MainActor in
    let server = Server(kitFolder + "/fake_setup.py", ["--folder", work.path + "/images"])
    let line = try! JSONSerialization.data(withJSONObject: server.info), data = work.appendingPathComponent("data", isDirectory: true)
    try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let capiz = Capiz(data, line)

    // From nothing to a model that is ready to answer.
    let before = await capiz.omlx.find(port: nil)
    check(before.state == .missing && before.own != true && capiz.center.state().use == .none, "nothing is here")
    try! capiz.center.start(.chat, model: small)
    await capiz.over("set-up")
    let state = capiz.omlx.state, seat = capiz.process.seat
    check(state.state == .ready && state.own == true && state.port == seat?.port && state.port != 8000, "it answers: \(state.state) \(String(describing: state.error))")
    check(state.models.map(\.id) == [small] && state.models[0].name == "Gemma 4 E2B" && state.models[0].loaded, "the model is loaded: \(state.models)")
    check(await capiz.omlx.ownKey == seat?.key && Capiz.chat == small && Capiz.code == small && !capiz.omlx.mayHaveKey, "chosen, and with its own key")
    same(mode(data.appendingPathComponent("setup.json")), 0o600, "setup.json is private")

    // One more model: the engine learns it and goes on.
    try! capiz.center.get(big)
    await capiz.over("one more")
    check(capiz.known == [small, big] && capiz.process.seat == seat, "it knows both: \(capiz.known)")
    try! await capiz.center.remove(small)
    check(capiz.asked == 1 && Capiz.chat == big && Capiz.code == big && !capiz.models.isHere(small), "removed, and the other one is used")
    await until("the engine has forgotten it") { capiz.known == [big] }

    // The same oMLX once more, in the place of a broken one.
    try! capiz.center.updateEngine()
    await capiz.over("repair")
    check(!alive(seat?.pid) && alive(capiz.process.seat?.pid) && capiz.engine.installed == "0.8.9", "another process")

    // Capiz ends and is opened again.
    let second = capiz.process.seat
    capiz.center.endAll()
    check(!alive(second?.pid), "the engine ends with Capiz")
    let next = Capiz(data, line)
    await pause(0.5)
    check(next.center.isChosen && next.process.seat == nil && next.job == nil, "nothing starts by itself")
    let found = await next.omlx.find(port: nil)
    check(found.state == .ready && found.models.map(\.id) == [big] && next.process.seat?.key != second?.key, "it starts when Chat looks, with a new key")

    // Without the engine the models stay.
    let third = next.process.seat
    try! await next.center.removeEngine()
    check(!alive(third?.pid) && next.engine.installed == nil && next.models.isHere(big) && !exists(data.appendingPathComponent("setup.json")), "removed")
    await until("Chat knows it") { next.omlx.state.state == .missing && next.omlx.state.own != true }
    // A chat before the next start of Capiz: only what is missing is loaded.
    try! next.center.start(.chat)
    same(next.job?.parts, [.engine, .start], "the model is still here")
    await next.over("again")
    check(next.known == [big], "it answers again")
    let last = next.process.seat
    next.center.endAll()
    check(!alive(last?.pid), "and ends")
    // Its settings hold its keys, so they go as soon as it has proved itself.
    check(!FileManager.default.fileExists(atPath: data.appendingPathComponent("engine.noindex/base/settings.json").path), "nothing of its keys is left")

    // Somebody moved the models away and left a link, for example to those of his own oMLX. Everything behind it stays as it is, and nothing starts with it.
    let theirs = work.appendingPathComponent("their own"), models = data.appendingPathComponent("models.noindex"), engine = theirs.appendingPathComponent("engine")
    func all() -> [String] { FileManager.default.enumerator(atPath: theirs.path)!.compactMap { $0 as? String }.sorted() }
    func put(_ path: String) {
        let file = theirs.appendingPathComponent(path)
        try! FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! Data("{}".utf8).write(to: file)
    }
    for path in ["engine/base/a", "engine/home/b", "engine/tmp/c", "engine/run.json", "engine/0.8.8/bundle/d"] { put(path) }
    try! FileManager.default.moveItem(at: models, to: theirs.appendingPathComponent("models"))
    for path in ["models/Jundot/other/config.json", "models/mine/config.json", "models/Jundot/\(big)/notes.txt"] { put(path) }
    symlink(theirs.path + "/models", models.path)
    let listed = all(), linked = Capiz(data, line)
    let off = await linked.omlx.find(port: nil)
    check(linked.center.isChosen && off.state == .off && linked.process.seat == nil && !linked.models.isHere(big) && linked.center.state().used == 0, "nothing of it is used: \(off.state)")
    linked.center.endAll()
    same(all(), listed, "and nothing is renamed or deleted")
    // The same with the folder of the engine: its working folders are emptied at each start and end of Capiz.
    let other = work.appendingPathComponent("second data", isDirectory: true)
    try! FileManager.default.createDirectory(at: other, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    symlink(engine.path, other.appendingPathComponent("engine.noindex").path)
    let odd = Capiz(other, line)
    await pause(0.5)
    let refused = await odd.process.start(fresh: true)
    check(refused == .failure(SetupError(.start_failed)) && odd.engine.installed == nil, "nothing starts there")
    odd.center.endAll()
    same(all(), listed, "nothing is deleted there either")
    server.stop()
    let end = summary()
    print("\(end.good) checks passed, \(end.bad) failed")
    exit(end.bad == 0 ? 0 : 1)
}
RunLoop.main.run()
