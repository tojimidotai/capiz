import Foundation

setlinebuf(stdout)          // what failed is seen even if the test is killed
Task {
    testRules()
    async let fetch: Void = testFetch()
    async let engine: Void = testEngine()
    async let models: Void = testModels()
    _ = await (fetch, engine, models)
    let end = summary()
    print("\(end.good) checks passed, \(end.bad) failed")
    exit(end.bad == 0 ? 0 : 1)
}
RunLoop.main.run()

/// One local server for all hosts. `line` is what a dev build reads.
func setupServer(_ arguments: String...) -> Server { setupServer(arguments) }
func setupServer(_ arguments: [String]) -> Server { Server(kitFolder + "/fake_setup.py", ["--folder", work.path + "/images"] + arguments) }
extension Server {
    var line: Data { try! JSONSerialization.data(withJSONObject: info) }
    /// Requests for a file itself, not the first address that sends on.
    var files: [[String: Any]] { requests.filter { let path = $0["path"] as! String; return !path.hasPrefix("/github.com") && (!path.hasPrefix("/huggingface.co") || path.contains("/api/")) } }
    func ranges(_ name: String) -> [String] { files.filter { ($0["path"] as! String).split(separator: "?")[0].hasSuffix(name) }.map { $0["range"] as? String ?? "all" } }
}
/// Short waits, and a connection that the test switches on and off.
func pace(_ road: FetchRoad = FetchRoad(), patience: Double = 0.6) -> FetchPace { FetchPace(road: road, retry: [0.1, 0.2], patience: patience) }

/// What a job told, main thread only.
final class Told {
    var steps: [SetupProgress] = []
    lazy var tell: (SetupProgress) -> Void = { [unowned self] in dispatchPrecondition(condition: .onQueue(.main)); steps.append($0) }
    var all: [SetupProgress] { get async { await MainActor.run { steps } } }
}

/// nil: it worked.
func problem(_ work: () async throws -> Void) async -> SetupErrorCode? {
    do { try await work(); return nil } catch { if let known = error as? SetupError { return known.code }; check(false, "another error: \(error)"); return .not_now }
}
func isExcluded(_ url: URL) -> Bool { (try? URL(fileURLWithPath: url.path).resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup == true }

// MARK: - Rules that need no server

func testRules() {
    let gitHub = EngineInstall.Source.gitHub, face = ModelStore.Source.huggingFace
    same(gitHub.releases.keys.sorted(), [15, 26, 27], "which macOS")
    same(gitHub.releases[15]?.name, "oMLX-0.8.9-macos15-sequoia.dmg", "macOS 15")
    check(gitHub.releases[26] == gitHub.releases[27] && gitHub.releases[27]?.name == "oMLX-0.8.9-macos26-27.dmg", "macOS 26 and 27")
    same(gitHub.hosts.address(gitHub.path(gitHub.releases[27]!))?.absoluteString, "https://github.com/jundot/omlx/releases/download/v0.8.9/oMLX-0.8.9-macos26-27.dmg", "address of oMLX")
    let model = SetupCatalog.models.first { $0.id == "gemma-4-E4B-it-oQ4e-mtp" }!
    same(face.hosts.address(face.path(model, model.files[1]))?.absoluteString,
         "https://huggingface.co/Jundot/gemma-4-E4B-it-oQ4e-mtp/resolve/76b86a0d9b229d46e97c42f13f4f6319fb3aafb0/config.json", "address of a model")
    func allowed(_ hosts: FetchHosts, _ text: String) -> Bool { hosts.allows(URL(string: text)!, redirected: true) }
    check(allowed(gitHub.hosts, "https://release-assets.githubusercontent.com/github-production-release-asset/1?sp=r"), "GitHub's file server")
    for good in ["https://us.aws.cdn.hf.co/a?Signature=x", "https://huggingface.co/api/resolve-cache/a", "https://cdn-lfs-eu-1.hf.co:443/a", "https://US.gcp.cdn.HF.co/a"] { check(allowed(face.hosts, good), good) }
    for bad in ["https://huggingface.co.evil.example/a", "https://evilhf.co/a", "https://hf.co.evil.example/a", "https://hf.co/a", "https://.hf.co/a", "https://evilhuggingface.co/a", "https://x.huggingface.co/a",
                "http://us.aws.cdn.hf.co/a", "http://huggingface.co/a", "https://us.aws.cdn.hf.co:8443/a", "https://user@us.aws.cdn.hf.co/a", "https://user:pw@huggingface.co/a",
                "https://us.aws.cdn.hf.co@evil.example/a", "https://evil.example/us.aws.cdn.hf.co/a", "https://evil.example%2f.hf.co/a", "https://evil.example/?.hf.co", "ftp://us.aws.cdn.hf.co/a", "file:///etc/hosts",
                "http://127.0.0.1/huggingface.co/a"] {
        guard let url = URL(string: bad) else { continue }
        check(!face.hosts.allows(url, redirected: true), "not allowed: \(bad)")
    }
    for bad in ["https://github.com/a", "https://objects.githubusercontent.com/a", "https://release-assets.githubusercontent.com.evil.example/a", "https://x.release-assets.githubusercontent.com/a"] {
        check(!allowed(gitHub.hosts, bad), "not allowed for oMLX: \(bad)")
    }
    check(!face.hosts.allows(URL(string: "https://us.aws.cdn.hf.co/a")!, redirected: false) && face.hosts.allows(URL(string: "https://huggingface.co/a")!, redirected: false), "the first address")

    check(SetupCatalog.models.allSatisfy(ModelStore.isClean), "Capiz's own list is clean")
    for path in ["../config.json", "a/../../b", "/etc/hosts", "", "a//b", ".hidden", "a/.b", "a\\b", "a b", "a%2fb", "a?b", "a\nb", "ü", "a/b/c/d/e"] {
        var odd = model
        odd.files[0].path = path
        check(!ModelStore.isClean(odd), "path \(path)")
    }
    for change: (inout SetupModel) -> Void in [{ $0.repository = "../gemma" }, { $0.repository = "gemma" }, { $0.repository = "a/b/c" }, { $0.id = "other" }, { $0.id = ".."; $0.repository = "a/.." }, { $0.revision = "main" },
                                               { $0.files = [] }, { $0.files[0].size = 0 }, { $0.files[1].path = "CHAT_template.jinja" }] {
        var odd = model
        change(&odd)
        check(!ModelStore.isClean(odd), "a model that is not clean: \(odd.repository) \(odd.id)")
    }
}

// MARK: - One file

func testFetch() async {
    // Nobody answers. Without a connection it waits; then the server is there again, and so is the connection.
    let server = setupServer("--offline-after", "0:1.5", "--slow", "3000000")
    let (source, catalog) = ModelStore.Source.fake(server.line)!, big = catalog[0].files[2], path = source.path(catalog[0], big)
    let road = FetchRoad(), part = newFolder("fetch").appendingPathComponent("part")
    road.set(false)
    var seen: [(Int, Bool)] = []
    let lock = NSLock()
    func note(_ got: Int, _ waiting: Bool) { lock.lock(); seen.append((got, waiting)); lock.unlock() }
    func steps() -> [(Int, Bool)] { lock.lock(); defer { lock.unlock() }; return seen }
    // The next look by itself would come after 30 seconds.
    let slow = CheckedFetch(source.hosts, pace: FetchPace(road: road, retry: [30], patience: 0.1))
    let job = Task { await problem { try await slow.load(path, into: part, size: big.size, note) } }
    await until("it waits") { steps().last?.1 == true }
    let asked = server.requests.count       // macOS itself may ask a second time when a connection breaks
    await pause(2)
    same(server.requests.count, asked, "it does not ask again and again")
    let back = Date()
    road.set(true)
    let end = await job.value
    same(end, nil, "after the connection came back")
    check(Date().timeIntervalSince(back) < 10, "it went on at once")
    let told = steps().map { $0.1 }
    check(told.first == false && told.last == false && told.filter { $0 }.count == 1, "waiting was told once")
    same(CodeDisk.size(part), big.size, "all of it")
    same(mode(part), 0o600, "only for this user")
    same((try? CheckedFetch.isOriginal(part, size: big.size, sha256: big.sha256)), true, "the right file")
    same((try? CheckedFetch.isOriginal(part, size: big.size, sha256: String(repeating: "0", count: 64))), false, "another SHA-256")
    // A link in the place of the part: what it points to stays as it is.
    let other = part.deletingLastPathComponent().appendingPathComponent("other"), link = part.deletingLastPathComponent().appendingPathComponent("link")
    try! Data("mine".utf8).write(to: other)
    symlink(other.path, link.path)
    let linked = await problem { try await CheckedFetch(source.hosts, pace: pace()).load(path, into: link, size: big.size) { _, _ in } }
    check(linked == nil && text(other) == "mine" && CodeDisk.size(link) == big.size, "a link is not followed")
    symlink(part.path, link.path + "2")
    same((try? CheckedFetch.isOriginal(URL(fileURLWithPath: link.path + "2"), size: big.size, sha256: big.sha256)), false, "a link is not the file")
    server.stop()
    // The connection is there, but nobody answers: it gives up after a while.
    let begin = Date()
    unlink(part.path)
    let nobody = await problem { try await CheckedFetch(source.hosts, pace: pace()).load(path, into: part, size: big.size, note) }
    same(nobody, .server_busy, "nobody answers")
    check((0.5...10).contains(Date().timeIntervalSince(begin)), "after its patience")
    // Stopped while it waits for the connection.
    road.set(false)
    let waits = Task { try await slow.load(path, into: part, size: big.size, note) }
    await until("it waits again") { steps().last?.1 == true }
    let stop = Date()
    waits.cancel()
    do { try await waits.value; check(false, "stopped while it waits") } catch { check(error is CancellationError && Date().timeIntervalSince(stop) < 5, "stopped while it waits: \(error)") }
    for (status, code) in [("404", SetupErrorCode.gone), ("401", .gone), ("503", .server_busy), ("429", .server_busy)] {
        let server = setupServer("--answer", status), hosts = ModelStore.Source.fake(server.line)!.source.hosts
        let end = await problem { try await CheckedFetch(hosts, pace: pace()).load(path, into: part, size: big.size) { _, _ in } }
        same(end, code, "answer \(status)")
        check(code == .gone ? server.requests.count == 1 : server.requests.count > 2, "answer \(status): tried \(server.requests.count) times")
        server.stop()
    }
}
