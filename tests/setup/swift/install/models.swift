import Foundation

private struct Case {
    let data: URL, store: ModelStore, told = Told(), id: String
    var model: SetupModel { store.catalog.first { $0.id == id }! }
    init(_ server: Server, data: URL? = nil, space: Int = 9_000_000_000, _ which: Int = 0) {
        self.data = data ?? newFolder("my data")
        let (source, catalog) = ModelStore.Source.fake(server.line)!
        store = ModelStore(data: self.data, catalog: catalog, source: source, space: { _ in space }, pace: pace())
        id = catalog[which].id
    }
    func get() async -> SetupErrorCode? { await problem { try await store.get(id, told.tell) } }
    var place: URL { data.appendingPathComponent("models.noindex/Jundot/\(id)") }
    var part: URL { data.appendingPathComponent("models.noindex/.part-\(id)") }
    var isRight: Bool { model.files.allSatisfy { (try? CheckedFetch.isOriginal(place.appendingPathComponent($0.path), size: $0.size, sha256: $0.sha256)) == true } }
}
private let big = "model-00001-of-00002.safetensors"

func testModels() async {
    async let a: Void = testWhole()
    async let b: Void = testGoOn()
    async let c: Void = testWrong()
    async let d: Void = testChecked()
    async let e: Void = testLinks()
    _ = await (a, b, c, d, e)
}

private func testWhole() async {
    let server = setupServer()
    let c = Case(server)
    check(!c.store.isHere(c.id) && c.store.got(c.id) == 0 && !c.store.isHere("unknown") && !c.store.remove("../.."), "nothing yet")
    let end = await c.get()
    same(end, nil, "loaded")
    check(c.store.isHere(c.id) && c.isRight && !exists(c.part) && c.store.got(c.id) == 0, "it is in its place")
    same(try! FileManager.default.contentsOfDirectory(atPath: c.place.path).sorted(), c.model.files.map(\.path).sorted(), "only the files of the list")
    same([mode(c.store.folder), mode(c.place.deletingLastPathComponent()), mode(c.place), mode(c.place.appendingPathComponent(big))], [0o700, 0o700, 0o700, 0o600], "only for this user")
    check(isExcluded(c.store.folder), "not in the backup")
    let steps = await c.told.all
    check(steps.allSatisfy { $0.size == c.model.bytes && !$0.waiting } && steps.map(\.got) == steps.map(\.got).sorted() && steps.first?.got == 0, "how far it is, over all files")
    same(steps.last, SetupProgress(got: c.model.bytes, size: c.model.bytes, checking: true), "the last step")
    check(server.requests.allSatisfy { $0["cookie"] is NSNull && $0["authorization"] as? Bool == false && $0["agent"] as? String == "Capiz" }, "no cookie, no account, only Capiz's name")
    let count = server.requests.count
    let other = Case(server, data: c.data, 1)           // now: in the app one store has the folder alone, and at its start it looks for leftovers
    let again = await c.get(), second = await other.get()
    check(again == nil && second == nil && server.requests.count == 2 * count, "what is here is not loaded again; the other model is loaded")
    // One that lost a file is not here any more, and can be loaded again.
    unlink(c.place.appendingPathComponent("config.json").path)
    check(!c.store.isHere(c.id), "a file is missing")
    let before = server.files.count, whole = await c.get()
    check(whole == nil && c.isRight && server.files.count == before + 1 && server.ranges("/config.json").count == 3, "only this file is loaded again")
    check(c.store.remove(c.id) && !exists(c.place) && other.store.isHere(other.id), "one is removed, the other stays")
    check(other.store.remove(other.id) && !exists(c.place.deletingLastPathComponent()), "the maker's folder goes with the last one")
    let unknown = await problem { try await c.store.get("../../x") { _ in } }
    same(unknown, .bad_request, "a model that is not in the list")
    server.stop()
}

private func testGoOn() async {
    // Each file breaks off once; and a server that always sends the whole file. Slowly: macOS throws the last pieces away when a connection breaks.
    for trouble in [["--cut", "400000", "--slow", "4000000"], ["--cut", "400000", "--slow", "4000000", "--range-ignored"]] {
        let server = setupServer(trouble), c = Case(server)
        let end = await c.get()
        check(end == nil && c.isRight, "\(trouble)")
        let ranges = server.ranges(big)
        check(ranges.count == 2 && ranges[0] == "all" && ranges[1].hasPrefix("bytes="), "\(trouble): only the rest is asked for, \(ranges)")
        server.stop()
    }
    // Stopped in the big file, then another Capiz goes on.
    var server = setupServer("--slow", "2000000")
    let c = Case(server)
    let job = Task { try await c.store.get(c.id, c.told.tell) }
    await until("half of the big file is there") { c.store.got(c.id) > 1_500_000 }
    job.cancel()
    do { try await job.value; check(false, "stopped") } catch { check(error is CancellationError, "stopped: \(error)") }
    let got = c.store.got(c.id), have = CodeDisk.size(c.part.appendingPathComponent(big)) ?? 0
    check(got > 1_500_000 && got < c.model.bytes && have > 0 && !c.store.isHere(c.id) && !exists(c.place), "what is there is kept: \(got)")
    server.stop()
    server = setupServer()
    let next = Case(server, data: c.data)
    same(next.store.got(c.id), got, "after a restart")
    let end = await next.get()
    check(end == nil && next.isRight, "it goes on")
    same(server.ranges(big), ["bytes=\(have)-"], "where it stopped")
    check(server.ranges("/config.json").isEmpty && server.ranges("/chat_template.jinja").isEmpty, "what was checked is not loaded again")
    let first = await next.told.all.first
    same(first?.got, got, "the first step")
    server.stop()
    // Another version of the model: the part does not fit.
    server = setupServer("--slow", "2000000")
    let old = Case(server), stop = Task { try await old.store.get(old.id) { _ in } }
    await until("some of it is there") { old.store.got(old.id) > 100_000 }
    stop.cancel(); _ = try? await stop.value
    var newer = old.store.catalog
    newer[0].revision = String(repeating: "a", count: 40)
    let source = ModelStore.Source.fake(server.line)!.source, twin = ModelStore(data: old.data, catalog: old.store.catalog, source: source)
    await pause(0.3)
    check(twin.got(old.id) > 100_000, "it stays after a restart")
    let copy = newFolder("my data")
    try! FileManager.default.copyItem(at: old.store.folder, to: copy.appendingPathComponent("models.noindex"))
    let another = ModelStore(data: old.data, catalog: newer, source: source)
    same(another.got(old.id), 0, "a part of another version does not count")
    await until("it goes away") { !exists(old.part) }
    // A model that is not offered any more.
    let without = ModelStore(data: copy, catalog: [newer[1]], source: source)
    await until("its part goes away") { !exists(copy.appendingPathComponent("models.noindex/.part-\(old.id)")) }
    check(!without.isHere(old.id), "not offered")
    server.stop()
}

private func testWrong() async {
    var server = setupServer("--wrong-hash", big + ":1")
    var c = Case(server)
    var end = await c.get()
    check(end == nil && c.isRight, "wrong once")
    same(server.ranges(big), ["all", "all"], "it was fetched once more")
    server.stop()
    server = setupServer("--wrong-hash", big)
    c = Case(server)
    end = await c.get()
    same(end, .bad_file, "wrong twice")
    check(server.ranges(big).count == 2 && !exists(c.place) && !exists(c.part.appendingPathComponent(big)) && exists(c.part.appendingPathComponent("config.json")), "only the wrong file is gone")
    c.store.dropPart(c.id)
    check(!exists(c.part) && c.store.got(c.id) == 0, "given up")
    server.stop()
    server = setupServer("--redirect-elsewhere")
    c = Case(server)
    end = await c.get()
    check(end == .server_busy && server.requests.count == 1 && !exists(c.place), "sent on to another host: \(String(describing: end))")
    server.stop()
    server = setupServer()
    c = Case(server, space: SetupLimit.air + 1_000_000)
    end = await c.get()
    check(end == .no_space && server.requests.isEmpty, "the disk is too full")
    // The folder of the part leads somewhere else.
    c = Case(server)
    let outside = newFolder("outside")
    SetupDisk.folder(c.store.folder)
    symlink(outside.path, c.part.path)
    end = await c.get()
    check((try! FileManager.default.contentsOfDirectory(atPath: outside.path)).isEmpty, "nothing is written through a link")
    server.stop()
}

/// Somebody changed the folder after the download.
private func testChecked() async {
    let server = setupServer(), c = Case(server), config = c.place.appendingPathComponent("config.json"), weight = c.place.appendingPathComponent(big)
    let configSize = c.model.files.first { $0.path == "config.json" }!.size, weightSize = c.model.files.first { $0.path == big }!.size
    var bad = await c.store.check()
    check(bad.isEmpty && !exists(c.store.folder), "nothing is here, nothing is made")
    _ = await c.get()
    /// Another first letter, and nothing else is different.
    func change(_ file: URL) { let handle = try! FileHandle(forUpdating: file); handle.write(Data([0])); try! handle.close() }
    // What does not belong there goes: also what the Finder leaves, and what a stop between two steps left.
    for name in [".DS_Store", "modeling_evil.py", ".checked.json"] { try! Data("x".utf8).write(to: c.place.appendingPathComponent(name)) }
    let outside = newFolder("outside")
    try! Data("mine".utf8).write(to: outside.appendingPathComponent("mine"))
    symlink(outside.path, c.place.appendingPathComponent("more").path)
    let count = server.requests.count
    bad = await c.store.check()
    check(bad.isEmpty && c.isRight && c.store.isHere(c.id), "the model itself is right: \(bad)")
    same(try! FileManager.default.contentsOfDirectory(atPath: c.place.path).sorted(), c.model.files.map(\.path).sorted(), "only the files of the list")
    same(text(outside.appendingPathComponent("mine")), "mine", "a link goes, what it leads to stays")

    // The same size, but other words in it: only the SHA-256 tells.
    change(config)
    check(c.store.isHere(c.id), "it still looks right")
    bad = await c.store.check()
    check(bad == [c.id] && !c.store.isHere(c.id) && !exists(c.place), "not offered any more, and oMLX does not see it")
    same(c.store.got(c.id), c.model.bytes - configSize, "what is right is kept")
    same(server.requests.count, count, "nothing is loaded by itself")
    var end = await c.get()
    check(end == nil && c.isRight && server.ranges("/config.json").count == 2 && server.ranges(big).count == 1, "only this file is loaded again")

    // Of the weights only the size counts, but they are read when anything else is wrong.
    change(weight)
    bad = await c.store.check()
    check(bad.isEmpty, "that would take a minute each time")
    unlink(config.path)
    bad = await c.store.check()
    end = await c.get()
    check(bad == [c.id] && end == nil && c.isRight && server.ranges(big).count == 2, "the wrong weights are found then")
    unlink(weight.path)
    let other = outside.appendingPathComponent("weight")
    try! Data(count: weightSize).write(to: other)
    symlink(other.path, weight.path)
    bad = await c.store.check()
    same(c.store.got(c.id), c.model.bytes - weightSize, "a link is not the file")
    check(bad == [c.id] && CodeDisk.size(other) == weightSize, "and is not followed")
    check(c.store.remove(c.id) && !exists(c.part) && c.store.got(c.id) == 0, "an unfinished one can be removed too")

    // The whole folder leads somewhere else.
    try! FileManager.default.createDirectory(at: c.place.deletingLastPathComponent(), withIntermediateDirectories: true)
    symlink(outside.path, c.place.path)
    bad = await c.store.check()
    check(bad == [c.id] && !exists(c.place) && c.store.got(c.id) == 0 && exists(other), "the link goes")

    // Foreign models, also one with the name of ours: oMLX would take only one of the two.
    _ = await c.get()
    for path in ["zzz/\(c.id)", "alone", "Jundot/foreign"] {
        let place = c.store.folder.appendingPathComponent(path)
        try! FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        try! Data("{}".utf8).write(to: place.appendingPathComponent("config.json"))
    }
    bad = await c.store.check()
    func seen(_ folder: URL) -> [String] { try! FileManager.default.contentsOfDirectory(atPath: folder.path).filter { !$0.hasPrefix(".") }.sorted() }
    check(bad.isEmpty && c.isRight && seen(c.store.folder) == ["Jundot"] && seen(c.store.folder.appendingPathComponent("Jundot")) == [c.id], "oMLX sees ours alone")
    let hidden = FileManager.default.enumerator(atPath: c.store.folder.path)!.compactMap { $0 as? String }.filter { $0.contains(".other-") && $0.hasSuffix("config.json") }
    same(hidden.count, 3, "but nothing of somebody else is deleted")
    server.stop()
}

/// Somebody put a link in the place of a folder of Capiz, for example to the models of the owner's own oMLX, so that they are not there twice.
private func testLinks() async {
    let server = setupServer(), c = Case(server)
    _ = await c.get()
    let theirs = newFolder("outside").appendingPathComponent("models"), maker = theirs.appendingPathComponent("Jundot"), part = theirs.appendingPathComponent(".part-\(c.id)")
    try! FileManager.default.copyItem(at: c.store.folder, to: theirs)
    for path in ["Jundot/\(c.id)/notes.txt", "Jundot/other/config.json", "mine/flat/config.json", ".part-gone/model.safetensors", ".part-\(c.id)/config.json"] {
        let file = theirs.appendingPathComponent(path)
        try! FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! Data("{}".utf8).write(to: file)
    }
    CodeDisk.write(["revision": c.model.revision, "checked": [String: Int]()], to: part.appendingPathComponent(".checked.json"))
    func all() -> [String] { FileManager.default.enumerator(atPath: theirs.path)!.compactMap { $0 as? String }.sorted() }
    let before = all(), count = server.requests.count

    // The whole folder.
    let data = newFolder("my data")
    symlink(theirs.path, data.appendingPathComponent("models.noindex").path)
    var linked = Case(server, data: data)
    await pause(0.3)                                    // at its start it looks for leftovers
    same(all(), before, "nothing is deleted at the start")
    check(!linked.store.isHere(c.id) && linked.store.got(c.id) == 0, "what is there does not count")
    var bad = await linked.store.check()
    check(bad.isEmpty && all() == before, "nothing is renamed: \(all())")
    linked.store.dropPart(c.id)
    check(!linked.store.remove(c.id) && all() == before, "nothing is removed: \(all())")
    var end = await linked.get()
    check(end == .no_space && all() == before && server.requests.count == count, "and nothing is loaded into it")

    // The folder of the maker.
    func besideLink() -> Case {
        let data = newFolder("my data"), folder = data.appendingPathComponent("models.noindex")
        SetupDisk.folder(folder)
        symlink(maker.path, folder.appendingPathComponent("Jundot").path)
        return Case(server, data: data)
    }
    linked = besideLink()
    check(!linked.store.isHere(c.id) && linked.store.got(c.id) == 0, "nor does it here")
    _ = linked.store.remove(c.id)
    check(all() == before, "nothing is removed: \(all())")
    bad = await linked.store.check()
    check(bad.isEmpty && all() == before && !exists(linked.place), "only the link itself is put aside, so that oMLX does not follow it: \(bad)")
    linked = besideLink()
    end = await linked.get()
    check(end == nil && linked.isRight && linked.store.isHere(c.id) && all() == before, "the model is loaded into a folder of Capiz: \(String(describing: end))")
    server.stop()
}
