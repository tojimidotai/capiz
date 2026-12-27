import Foundation

/// Runs the programs for real and writes down which. `fail`: this one is not run and says it failed.
private final class Runs: CodeRunning {
    private let lock = NSLock(), real = CodeRunner(), fail: String?
    private var names: [String] = []
    init(fail: String? = nil) { self.fail = fail }
    private func add(_ name: String) { lock.lock(); names.append(name); lock.unlock() }
    var all: [String] { lock.lock(); defer { lock.unlock() }; return names }
    func run(_ job: CodeJob) async -> CodeJobResult {
        let name = job.program.lastPathComponent + (job.program.lastPathComponent == "diskutil" ? " " + job.arguments.prefix(job.arguments[0] == "image" ? 2 : 1).joined(separator: " ") : "")
        add(name)
        return name == fail ? CodeJobResult(output: Data(), status: 1, cut: false, timedOut: false) : await real.run(job)
    }
}

private struct Case {
    let data: URL, install: EngineInstall, told = Told(), runs: Runs
    init(_ server: Server, data: URL? = nil, system: Int = 27, space: Int = 9_000_000_000, fail: String? = nil, change: (inout EngineInstall.Source) -> Void = { _ in }, road: FetchRoad = FetchRoad()) {
        self.data = data ?? newFolder("my data")
        runs = Runs(fail: fail)
        var source = EngineInstall.Source.fake(server.line)!
        change(&source)
        install = EngineInstall(data: self.data, runner: runs, source: source, system: system, space: { _ in space }, pace: pace(road))
    }
    func get() async -> SetupErrorCode? { await problem { try await install.install(told.tell) } }
    func file(_ name: String) -> URL { data.appendingPathComponent("engine.noindex/" + name) }
    var names: [String] { ((try? FileManager.default.contentsOfDirectory(atPath: file("").path)) ?? []).sorted() }
    var isMounted: Bool { var a = stat(), b = stat(); return lstat(file("").path, &a) == 0 && lstat(file("mount").path, &b) == 0 && a.st_dev != b.st_dev }
    var version: String? { get async { await MainActor.run { install.installed } } }
}
private func shell(_ command: String) -> String {
    let process = Process(), pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: "/bin/sh")
    process.arguments = ["-c", command]
    process.standardOutput = pipe
    try! process.run()
    return String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
}

func testEngine() async {
    async let a: Void = testInstalled()
    async let b: Void = testInterrupted()
    async let c: Void = testRefused()
    async let d: Void = testUpdate()
    async let e: Void = testLinks()
    _ = await (a, b, c, d, e)
    let left = shell("/usr/bin/hdiutil info").split(separator: "\n").filter { $0.contains(work.path) }
    check(left.isEmpty, "no image is attached any more: \(left)")
}

private func testInstalled() async {
    let server = setupServer(), c = Case(server), size = c.install.offered!.size
    let none = await c.install.program(), before = await c.version
    check(none == .failure(SetupError(.start_failed)) && before == nil && c.install.partBytes == 0, "nothing yet")
    let end = await c.get(), version = await c.version
    check(end == nil && version == "0.8.9", "installed: \(String(describing: end))")
    same(c.names, ["0.8.9", "current.json"], "nothing is left over")
    same(c.runs.all, ["diskutil image attach", "ditto", "diskutil eject", "chmod"], "which programs ran")
    same([mode(c.file("")), mode(c.file("0.8.9")), mode(c.file("current.json"))], [0o700, 0o700, 0o600], "only for this user")
    check(isExcluded(c.file("")), "not in the backup")
    same(shell("/usr/bin/find '\(c.file("0.8.9/bundle").path)' ! -type l -perm +222"), "", "nobody may write into it")
    let steps = await c.told.all
    check(steps.first == SetupProgress(got: 0, size: size) && steps.last == SetupProgress(got: size, size: size, checking: true) && steps.filter(\.checking).count == 1, "the steps")
    check(server.requests.count == 2 && server.requests.allSatisfy { $0["cookie"] is NSNull && $0["authorization"] as? Bool == false }, "one redirect, one file, no cookie, no account")
    let program = c.file("0.8.9/bundle/Contents/MacOS/omlx-cli"), good = await c.install.program()
    same(good, .success(program), "the program")
    await testStand(program, c.data)
    // The next run of Capiz looks at all of it, later runs of the engine only at the signature of the bundle.
    let later = Case(server, data: c.data), whole = await later.install.program()
    same(whole, .success(program), "after a restart of Capiz")
    let changed = c.file("0.8.9/bundle/Contents/Resources/padding.bin")
    chmod(changed.path, 0o644)
    let handle = try! FileHandle(forUpdating: changed)
    try! handle.seek(toOffset: 1_000_000); handle.write(Data([7])); try! handle.close()
    let third = Case(server, data: c.data), bad = await third.install.program(), still = await third.version
    check(bad == .failure(SetupError(.bad_file)) && still == "0.8.9" && exists(program), "a changed file: refused, nothing is deleted")
    // Installing it again repairs it.
    let again = await third.get(), repaired = await Case(server, data: c.data).install.program()
    check(again == nil && repaired == .success(program), "installed again")
    let gone = await third.install.remove(), left = await third.version
    check(gone && left == nil && third.names.isEmpty, "removed: \(third.names)")
    server.stop()
}

/// The stand-in inside behaves like oMLX: the other tests of the set-up count on it.
private func testStand(_ program: URL, _ data: URL) async {
    let base = data.appendingPathComponent("base"), main = String(repeating: "m", count: 64), sub = String(repeating: "s", count: 64), model = data.appendingPathComponent("m/Jundot/demo")
    for folder in [base, model] { try! FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true) }
    let socket = socket(AF_INET, SOCK_STREAM, 0)
    var address = sockaddr_in(), length = socklen_t(MemoryLayout<sockaddr_in>.size)
    address.sin_family = sa_family_t(AF_INET); address.sin_addr.s_addr = inet_addr("127.0.0.1")
    withUnsafeMutablePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { _ = bind(socket, $0, length); _ = getsockname(socket, $0, &length) } }
    close(socket)
    let port = Int(UInt16(bigEndian: address.sin_port))
    CodeDisk.write(["server": ["host": "127.0.0.1", "port": port], "auth": ["api_key": main, "sub_keys": [["key": sub]]], "model": ["model_dirs": [data.path + "/m"]]], to: base.appendingPathComponent("settings.json"))
    let process = Process()
    process.executableURL = program
    process.arguments = ["serve", "--headless", "--base-path", base.path]
    process.environment = ["HOME": data.path, "PATH": "/usr/bin:/bin"]
    try! process.run()
    remember(process)
    func ask(_ path: String, _ key: String?, _ body: [String: Any]? = nil) async -> (Int, String) {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)\(path)")!)
        if let key { request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
        if let body { request.httpMethod = "POST"; request.httpBody = try! JSONSerialization.data(withJSONObject: body) }
        guard case .success(let answer) = await CodeWeb.ask(request, seconds: 10, local: true) else { return (0, "") }
        return (answer.status, String(decoding: answer.body, as: UTF8.self))
    }
    var health = (0, "")
    for _ in 0..<100 where health.0 != 200 { await pause(0.1); health = await ask("/health", nil) }
    check(health.1.contains("\"pid\": \(process.processIdentifier)"), "the engine is the program that was started: \(health)")
    let (open, wrong, models) = (await ask("/v1/models", nil).0, await ask("/v1/models/status", "x").0, await ask("/v1/models", sub))
    check(open == 401 && wrong == 401 && models.0 == 200 && !models.1.contains("demo"), "keys")
    try! Data("{}".utf8).write(to: model.appendingPathComponent("config.json"))
    let (refused, reload) = (await ask("/admin/api/reload", sub, [:]).0, await ask("/admin/api/reload", main, [:]).0)
    check(refused == 401 && reload == 200, "reload only with the main key")
    let load = await ask("/v1/models/demo/load", sub, [:]).0
    let chat = await ask("/v1/chat/completions", sub, ["model": "demo", "stream": true, "messages": [["role": "user", "content": "Hello"]]])
    check(load == 200 && chat.0 == 200 && chat.1.contains("\"content\":\"Hello \"") && chat.1.hasSuffix("data: [DONE]\n\n"), "a chat")
    process.terminate(); wait(for: process)
}

private func testInterrupted() async {
    // Breaks off, goes on by itself.
    var server = setupServer("--cut", "1000000", "--slow", "6000000")
    let cut = Case(server), end = await cut.get()
    check(end == nil && server.ranges(".dmg").count == 2 && server.ranges(".dmg").last?.hasPrefix("bytes=") == true, "after a cut: \(server.ranges(".dmg"))")
    server.stop()
    // Stopped, and another Capiz goes on.
    server = setupServer("--slow", "2000000")
    let c = Case(server), job = Task { try await c.install.install(c.told.tell) }
    await until("some of it is there") { c.install.partBytes > 1_000_000 }
    job.cancel()
    do { try await job.value; check(false, "stopped") } catch { check(error is CancellationError, "stopped: \(error)") }
    let have = c.install.partBytes
    check(have > 1_000_000 && c.runs.all.isEmpty, "the part stays, nothing was opened")
    server.stop()
    server = setupServer()
    let next = Case(server, data: c.data)
    same(next.install.partBytes, have, "after a restart")
    let then = await next.get()
    check(then == nil && server.ranges(".dmg") == ["bytes=\(have)-"], "it goes on where it stopped: \(server.ranges(".dmg"))")
    // Capiz crashed while it copied: the image is still mounted, half a copy lies there.
    let bundled = newFolder("image").appendingPathComponent("engine.dmg"), crash = newFolder("my data")
    let image = URL(fileURLWithPath: server.info["bundle"] as! String).deletingLastPathComponent().appendingPathComponent("engine.dmg")
    try! FileManager.default.copyItem(at: image, to: bundled)
    let root = crash.appendingPathComponent("engine.noindex")
    try! FileManager.default.createDirectory(at: root.appendingPathComponent("0.8.9.part/bundle"), withIntermediateDirectories: true)
    try! FileManager.default.createDirectory(at: root.appendingPathComponent("mount"), withIntermediateDirectories: true)
    chmod(root.appendingPathComponent("0.8.9.part/bundle").path, 0o500)
    _ = shell("/usr/sbin/diskutil image attach --readOnly --nobrowse --mountPoint '\(root.path)/mount' '\(bundled.path)'")
    check(exists(root.appendingPathComponent("mount/oMLX.app")), "mounted for the test")
    let after = Case(server, data: crash)
    await until("it is cleaned up") { after.names.isEmpty }
    check(!after.isMounted, "ejected")
    // A copy that was in its place but not noted yet, and a part of the file for another macOS: nobody would ever see them.
    let lost = newFolder("my data"), folder = lost.appendingPathComponent("engine.noindex")
    try! FileManager.default.createDirectory(at: folder.appendingPathComponent("0.8.9/bundle"), withIntermediateDirectories: true)
    try! Data(count: 1_000).write(to: folder.appendingPathComponent("download.part"))
    var foreign = after.install.offered!
    foreign.sha256 = String(repeating: "0", count: 64)
    CodeDisk.write(foreign, to: folder.appendingPathComponent("download.json"))
    let clean = Case(server, data: lost)
    same(clean.install.partBytes, 0, "a part of another file does not count")
    await until("both go") { clean.names.isEmpty }
    server.stop()
}

private func testRefused() async {
    let real = EngineInstall.Source.gitHub.requirement
    var server = setupServer("--wrong-hash", "engine")
    var c = Case(server), end = await c.get()
    check(end == .bad_file && c.runs.all.isEmpty && c.names.isEmpty, "wrong SHA-256: never opened, \(c.runs.all) \(c.names)")
    server.stop()
    server = setupServer("--redirect-elsewhere")
    c = Case(server); end = await c.get()
    check(end == .server_busy && server.requests.count == 1 && c.runs.all.isEmpty, "sent on to another host")
    server.stop()
    // The image is the right one, but what is in it is not.
    for (kind, code) in [("bad-seal", SetupErrorCode.bad_file), ("link", .bad_file)] {
        server = setupServer("--image", kind)
        c = Case(server); end = await c.get()
        check(end == code && c.names.isEmpty && c.runs.all.contains("diskutil eject") && !c.isMounted, "\(kind): \(String(describing: end)) \(c.names)")
        same(c.runs.all.contains("ditto"), kind != "link", "\(kind): copied")
        server.stop()
    }
    server = setupServer("--range-ignored")
    c = Case(server, change: { $0.requirement = real }); end = await c.get()
    check(end == .bad_file && c.names.isEmpty, "not signed by the maker of oMLX")
    c = Case(server, space: 3_900_000_000); end = await c.get()
    check(end == .no_space && c.runs.all.isEmpty && c.install.partBytes == 0, "the disk is too full")
    for system in [14, 28] {
        c = Case(server, system: system); end = await c.get()
        check(c.install.offered == nil && end == .system, "macOS \(system)")
    }
    // The copy fails: the image is ejected all the same and kept, and the next try needs no download.
    c = Case(server, fail: "ditto"); end = await c.get()
    check(end == .start_failed && c.runs.all.contains("diskutil eject") && c.names == ["download.json", "download.part"], "a copy that failed: \(String(describing: end)) \(c.names)")
    let count = server.requests.count, next = Case(server, data: c.data)
    end = await next.get()
    check(end == nil && server.requests.count == count, "without loading again")
    c = Case(server, fail: "diskutil image attach"); end = await c.get()
    check(end == .start_failed && !c.runs.all.contains("ditto"), "an image that can't be opened")
    c.install.dropPart()
    check(c.names.isEmpty && c.install.partBytes == 0, "given up")
    server.stop()
}

private func testUpdate() async {
    let old = setupServer(), new = setupServer("--version", "0.9.0")
    var c = Case(old)
    _ = await c.get()
    // The same version, but this macOS needs another file.
    let moved = Case(old, data: c.data, change: { $0.releases[27]!.sha256 = String(repeating: "0", count: 64) }), unknown = Case(old, data: c.data, system: 28)
    let states = await MainActor.run { [install = c.install] in [install.isOlder, moved.install.isOlder, unknown.install.isOlder] }
    same(states, [false, true, false], "is there a better one?")
    let runs = await unknown.install.program(), stays = await unknown.version
    check(runs == .success(c.file("0.8.9/bundle/Contents/MacOS/omlx-cli")) && stays == "0.8.9", "on a macOS that this Capiz does not know the one that is here still runs")
    c = Case(new, data: c.data)
    let older = await MainActor.run { [install = c.install] in install.isOlder }
    check(older, "0.9.0 is newer")
    let end = await c.get(), version = await c.version
    check(end == nil && version == "0.9.0" && c.names == ["0.8.9", "0.9.0", "current.json"], "the one before is still there: \(c.names)")
    await c.install.dropOlder()
    same(c.names, ["0.9.0", "current.json"], "now it is gone")
    let program = await c.install.program()
    same(program, .success(c.file("0.9.0/bundle/Contents/MacOS/omlx-cli")), "the new one")
    old.stop(); new.stop()
}

/// A link in the place of a folder of Capiz: what it leads to belongs to somebody else.
private func testLinks() async {
    let server = setupServer(), c = Case(server)
    _ = await c.get()
    let theirs = newFolder("outside").appendingPathComponent("engine")
    try! FileManager.default.copyItem(at: c.file(""), to: theirs)
    for path in ["0.8.8/bundle/file", "0.8.9.part/file", "download.part", "mount/file"] {
        let file = theirs.appendingPathComponent(path)
        try! FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! Data("x".utf8).write(to: file)
    }
    CodeDisk.write(c.install.offered!, to: theirs.appendingPathComponent("download.json"))
    func all() -> [String] { FileManager.default.enumerator(atPath: theirs.path)!.compactMap { $0 as? String }.sorted() }
    let before = all(), count = server.requests.count, data = newFolder("my data")
    symlink(theirs.path, data.appendingPathComponent("engine.noindex").path)
    var linked = Case(server, data: data)
    await pause(0.5)                                    // at its start it looks for leftovers
    var version = await linked.version
    check(version == nil && linked.install.partBytes == 0 && all() == before, "nothing counts, nothing is deleted at the start")
    await linked.install.dropOlder()
    linked.install.dropPart()
    let gone = await linked.install.remove(), end = await linked.get()
    check(!gone && end == .no_space && all() == before && linked.runs.all.isEmpty && server.requests.count == count, "nor later: \(String(describing: end)) \(linked.runs.all)")
    // Only the folder of the version.
    linked = Case(server, data: newFolder("my data"))
    SetupDisk.folder(linked.file(""))
    try! FileManager.default.copyItem(at: theirs.appendingPathComponent("current.json"), to: linked.file("current.json"))
    symlink(theirs.appendingPathComponent("0.8.9").path, linked.file("0.8.9").path)
    linked = Case(server, data: linked.data)
    version = await linked.version
    let again = await linked.get(), now = await linked.version
    check(version == nil && again == nil && now == "0.8.9" && (try? FileManager.default.destinationOfSymbolicLink(atPath: linked.file("0.8.9").path)) == nil && all() == before, "it is installed in the place of the link: \(String(describing: again))")
    server.stop()
}
