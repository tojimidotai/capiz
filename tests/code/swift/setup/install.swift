import CryptoKit
import Foundation

/// The stand-ins from setup.sh are signed by nobody. For them the rule is only the name; the real rule has its own test below.
private let nameOnly = "identifier \"omp-darwin-arm64\""
private func file(_ version: String) -> URL { work.appendingPathComponent("omp-\(version)") }
private func release(_ version: String, of name: String? = nil) -> OmpInstall.Release {
    let data = try! Data(contentsOf: file(name ?? version))
    return .init(version: version, sha256: SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(), size: data.count)
}

private final class Case {
    let folder: URL
    let install: OmpInstall
    var seen: [CodeOmp] = []        // main thread

    /// The tested version is the stand-in 19.8.14 unless said otherwise.
    init(_ server: Server, tested: OmpInstall.Release? = nil, requirement: String = nameOnly, folder: URL? = nil, space: Int = 5_000_000_000) {
        self.folder = folder ?? CodeStore(data: newFolder("install")).folder
        install = OmpInstall(code: self.folder, runner: Runner(), source: .fake(port: server.port, tested: tested ?? release("19.8.14"), requirement: requirement),
                             space: { _ in space })
        install.onChange = { [unowned self] in seen.append($0); note($0.json) }
    }
    static func make(_ server: Server, tested: OmpInstall.Release? = nil, requirement: String = nameOnly, folder: URL? = nil, space: Int = 5_000_000_000) async -> Case {
        await MainActor.run { Case(server, tested: tested, requirement: requirement, folder: folder, space: space) }
    }

    func bin(_ name: String) -> URL { folder.appendingPathComponent("bin.noindex/\(name)") }
    var program: URL { bin("19.8.14/omp-darwin-arm64") }
    var part: URL { bin("download.part") }

    @discardableResult
    func run(_ what: @escaping (OmpInstall) -> Void) async -> CodeOmp {
        await MainActor.run { what(install) }
        await until("the job ends") { ![.looking, .downloading, .checking].contains(self.install.state.state) }
        return await MainActor.run { install.state }
    }
}

func testInstall() async {
    testRules()
    async let a: Void = testSignature()
    async let b: Void = testDownload()
    async let c: Void = testResume()
    async let d: Void = testRefused()
    async let e: Void = testUpdate()
    async let f: Void = testStart()
    _ = await (a, b, c, d, e, f)
}

// MARK: - Rules that need no server

private func testRules() {
    let real = OmpInstall.Source.gitHub
    same(real.address("19.8.14").absoluteString, "https://github.com/can1357/oh-my-pi/releases/download/v19.8.14/omp-darwin-arm64", "the address")
    check(real.files.holds(URL(string: "https://release-assets.githubusercontent.com/github-production-release-asset/1/2?sp=r&sig=x")!), "GitHub's file server")
    for other in ["http://release-assets.githubusercontent.com/a", "https://release-assets.githubusercontent.com.evil.com/a", "https://evil.com/release-assets.githubusercontent.com/a",
                  "https://release-assets.githubusercontent.com@evil.com/a", "https://user:pw@release-assets.githubusercontent.com/a",
                  "https://release-assets.githubusercontent.com:8443/a", "https://objects.githubusercontent.com/a", "https://github.com/a", "file:///etc/hosts"] {
        check(!real.files.holds(URL(string: other)!), "not allowed: \(other)")
    }
    for version in ["19.8.14", "0.0.1"] { check(OmpInstall.isVersion(version), version) }
    for version in ["", "19.8", "19.8.14.1", "19.8.14-beta", "../../x", "19.8.14\n", "v19.8.14", "19.8.99999"] { check(!OmpInstall.isVersion(version), "not a version: \(version)") }
    check(OmpInstall.isNewer("19.10.0", than: "19.9.9") && !OmpInstall.isNewer("19.8.14", than: "19.8.14") && !OmpInstall.isNewer("9.9.9", than: "19.0.0"), "which is newer")
    let sum = String(repeating: "ab", count: 32)
    func body(_ tag: String = "v20.0.0", _ more: [String: Any] = [:], digest: Any = "sha256:" + String(repeating: "ab", count: 32), size: Any = 5) -> [String: Any] {
        ["tag_name": tag, "draft": false, "prerelease": false, "assets": [["name": "omp-darwin-arm64", "size": size, "digest": digest]]].merging(more) { $1 }
    }
    same(OmpInstall.release(body()), .init(version: "20.0.0", sha256: sum, size: 5), "release data")
    for (what, odd) in [("tag", body("v../..")), ("draft", body("v20.0.0", ["draft": true])), ("test version", body("v20.0.0", ["prerelease": true])),
                        ("no files", body("v20.0.0", ["assets": NSNull()])), ("size 0", body(size: 0)), ("size as text", body(size: "5")), ("huge", body(size: 3 << 30))] {
        check(OmpInstall.release(odd) == nil, "release data: \(what)")
    }
    for digest: Any in [NSNull(), "md5:" + sum, "sha256:", "sha256:" + sum + "00", "sha256:" + sum.uppercased()] {
        same(OmpInstall.release(body(digest: digest))?.sha256, "", "checksum \(digest)")
    }
}

// MARK: - The real rule for the signature

private func testSignature() async {
    let rule = OmpInstall.Source.gitHub.requirement
    let own = await OmpInstall.isSigned(file("19.8.14"), rule), named = await OmpInstall.isSigned(file("19.8.14"), nameOnly)
    check(!own && named, "a file that only has the right name")
    let apple = await OmpInstall.isSigned(URL(fileURLWithPath: "/bin/ls"), rule)
    check(!apple, "a file signed by somebody else")
    guard exists(realOmp) else { return print("NOT RUN: the real omp file is not here, so its signature was not checked") }
    let begin = Date()
    let real = await OmpInstall.isSigned(realOmp, rule)
    print(String(format: "signature of the real omp file: %.2f s", Date().timeIntervalSince(begin)))
    check(real, "the real omp file")
    // One changed byte in the middle. The copy is a clone and costs no space.
    let changed = newFolder("changed").appendingPathComponent("omp")
    guard clonefile(realOmp.path, changed.path, 0) == 0, let handle = try? FileHandle(forUpdating: changed) else { return check(false, "copy of the real omp file") }
    let middle: UInt64 = 180_000_000
    try! handle.seek(toOffset: middle)
    let byte = try! handle.read(upToCount: 1)!
    try! handle.seek(toOffset: middle)
    handle.write(Data([byte[0] ^ 1]))
    try! handle.close()
    let bad = await OmpInstall.isSigned(changed, rule)
    check(!bad, "the real omp file with one changed byte")
    unlink(changed.path)
}

// MARK: - Loading

private func testDownload() async {
    let server = Server.github("--file", file("19.8.14").path)
    let c = await Case.make(server)
    let first = await MainActor.run { c.install.state }
    same(first, CodeOmp(state: .none, tested: "19.8.14"), "nothing there yet")
    let nothing = await c.install.verified()
    same(nothing, .failure(CodeError(.no_omp)), "no program yet")
    let end = await c.run { $0.download(latest: false) }
    same(end, CodeOmp(state: .ready, version: "19.8.14", tested: "19.8.14"), "loaded")
    let size = release("19.8.14").size
    let steps = await MainActor.run { c.seen }
    var order: [CodeOmp.State] = []
    for step in steps where step.state != order.last { order.append(step.state) }
    same(order, [.downloading, .checking, .ready], "the steps")
    check(steps.contains { $0.state == .checking && $0.got == size && $0.size == size } && steps[1].got == 0 && steps[1].size == size, "how far it is")
    same(mode(c.program), 0o755, "the program may run")
    same(mode(c.bin("current.json")), 0o600, "current.json")
    check(!exists(c.part) && !exists(c.bin("download.json")), "nothing is left over")
    same(text(c.folder.appendingPathComponent("neutral/ran")), "19.8.14 ", "it was tried once")
    let good = await c.install.verified()
    same(good, .success(c.program), "the check before a start")
    check(server.requests.allSatisfy { $0["cookie"] is NSNull && $0["authorization"] as? Bool == false }, "no cookie, no account")
    same(server.requests.count, 2, "one redirect, one file")

    let later = await Case.make(server, folder: c.folder)
    let state = await MainActor.run { later.install.state }
    same(state, end, "after a restart")
    // Changed behind Capiz's back, same size.
    let handle = try! FileHandle(forUpdating: c.program)
    try! handle.seek(toOffset: 1_000_000); handle.write(Data([7])); try! handle.close()
    let bad = await later.install.verified()
    same(bad, .failure(CodeError(.bad_file)), "a changed program")
    let failed = await MainActor.run { later.install.state }
    same(failed, CodeOmp(state: .failed, tested: "19.8.14", error: .bad_file), "it is not offered any more")
    check(!exists(c.program) && !exists(c.bin("current.json")), "and it is deleted")
    await later.run { $0.download(latest: false) }
    unlink(c.program.path)
    let gone = await later.install.verified()
    same(gone, .failure(CodeError(.no_omp)), "a program that somebody deleted")
    let none = await MainActor.run { later.install.state.state }
    same(none, .none, "it can be loaded again")
    server.stop()
}

private func testResume() async {
    let path = file("19.8.14").path, size = release("19.8.14").size
    func ranges(_ server: Server) -> [String] { server.requests.filter { ($0["path"] as? String ?? "").contains("githubusercontent") }.map { $0["range"] as? String ?? "all" } }
    // The connection breaks once: it goes on by itself.
    var server = Server.github("--file", path, "--do", "cut:1000000")
    var c = await Case.make(server)
    var end = await c.run { $0.download(latest: false) }
    same(end.state, .ready, "after a cut")
    // How much of the last piece still arrives when a connection breaks is up to macOS.
    let rest = ranges(server).last?.dropFirst(6).dropLast()
    check(ranges(server).count == 2 && (1...1_000_000).contains(rest.flatMap { Int($0) } ?? 0), "only the rest was loaded: \(ranges(server))")
    server.stop()
    // No internet any more, then another start of Capiz.
    server = Server.github("--file", path, "--slow", "2000000")
    c = await Case.make(server)
    await MainActor.run { [c] in c.install.download(latest: false) }
    await until("some of it is there") { (c.install.state.got ?? 0) > 500_000 }
    server.stop()
    end = await c.run { _ in }
    same(end.state, .failed, "no internet")
    same(end.error, .offline, "no internet")
    let have = CodeDisk.size(c.part) ?? 0
    check(have > 500_000 && have < size, "what was loaded is kept: \(have)")
    server = Server.github("--file", path)
    var next = await Case.make(server, folder: c.folder)
    end = await next.run { $0.download(latest: false) }
    same(end.state, .ready, "after a restart")
    same(ranges(server), ["bytes=\(have)-"], "it goes on where it stopped")
    server.stop()
    // Cancelled, and started again at once.
    server = Server.github("--file", path, "--slow", "3000000")
    c = await Case.make(server)
    await MainActor.run { [c] in c.install.download(latest: false) }
    await until("some of it is there") { (c.install.state.got ?? 0) > 300_000 }
    let (stopped, again) = await MainActor.run { [c] in c.install.cancel(); let state = c.install.state; c.install.download(latest: false); return (state, c.install.state.state) }
    same(stopped, CodeOmp(state: .none, tested: "19.8.14"), "cancelled")
    same(again, .downloading, "and started again")
    end = await c.run { _ in }
    same(end.state, .ready, "after a cancel")
    check(ranges(server).count == 2 && ranges(server)[1].hasPrefix("bytes="), "the part was used: \(ranges(server))")
    server.stop()
    // A server that ignores the question for the rest; and a part that belongs to another file.
    for kind in ["no-range", "other-part"] {
        server = Server.github("--file", path, "--do", kind == "no-range" ? "no-range" : "slow")
        next = await Case.make(server)
        try! Data(repeating: 7, count: 5_000).write(to: next.part)
        if kind == "no-range" { CodeDisk.write(release("19.8.14"), to: next.bin("download.json")) }
        end = await next.run { $0.download(latest: false) }
        same(end.state, .ready, kind)
        same(ranges(server), [kind == "no-range" ? "bytes=5000-" : "all"], kind)
        server.stop()
    }
}

private func testRefused() async {
    let path = file("19.8.14").path
    for (what, error) in [("wrong-hash", CodeErrorCode.bad_file), ("short", .bad_file), ("long", .bad_file), ("away", .bad_file), ("plain", .bad_file), ("loop", .bad_file),
                          ("gone", .gone)] {
        let server = Server.github("--file", path, "--do", what)
        let c = await Case.make(server)
        let end = await c.run { $0.download(latest: false) }
        same(end, CodeOmp(state: .failed, tested: "19.8.14", error: error), what)
        check(!exists(c.program) && !exists(c.bin("current.json")) && !exists(c.folder.appendingPathComponent("neutral/ran")), "\(what): nothing was kept or started")
        check(!exists(c.part), "\(what): the part is gone")
        if ["away", "plain", "loop"].contains(what) { check(!server.requests.contains { ($0["path"] as? String ?? "").contains("githubusercontent") }, "\(what): nothing was loaded") }
        server.stop()
    }
    // Another file at the second try: the parts do not fit together.
    var server = Server.github("--file", path, "--do", "changed", "--do", "cut:1000000")
    var c = await Case.make(server)
    var end = await c.run { $0.download(latest: false) }
    same(end.error, .bad_file, "changed in between")
    server.stop()
    // A good signature, but not the file that this version of Capiz was tested with.
    server = Server.github("--file", path)
    var tested = release("19.8.14")
    tested.sha256 = String(repeating: "0", count: 64)
    c = await Case.make(server, tested: tested)
    end = await c.run { $0.download(latest: false) }
    same(end.error, .bad_file, "another checksum")
    check(!exists(c.program) && !exists(c.folder.appendingPathComponent("neutral/ran")), "another checksum: nothing was kept or started")
    server.stop()
    // Right size and checksum, but not signed by the author.
    server = Server.github("--file", path)
    c = await Case.make(server, requirement: OmpInstall.Source.gitHub.requirement)
    end = await c.run { $0.download(latest: false) }
    same(end.error, .bad_file, "the wrong signature")
    check(!exists(c.program) && !exists(c.part) && !exists(c.folder.appendingPathComponent("neutral/ran")), "the wrong signature: nothing was kept or started")
    c = await Case.make(server, space: 900_000_000)
    end = await c.run { $0.download(latest: false) }
    same(end.error, .no_space, "too little space")
    server.stop()
    c = await Case.make(server)
    end = await c.run { $0.download(latest: false) }
    same(end.error, .offline, "nobody answers")
    let after = await c.run { $0.cancel() }
    same(after.state, .none, "the error goes away")
}

// MARK: - A newer version

private func testUpdate() async {
    let tested = Server.github("--file", file("19.8.14").path), newer = Server.github("--file", file("19.9.0").path)
    var c = await Case.make(tested)
    await c.run { $0.download(latest: false) }
    c = await Case.make(newer, folder: c.folder)
    var end = await c.run { $0.look() }
    same(end, CodeOmp(state: .ready, version: "19.8.14", tested: "19.8.14", newer: "19.9.0", size: release("19.9.0").size), "there is a newer one")
    same(newer.requests.count, 1, "looking loads nothing")
    end = await c.run { $0.download(latest: true) }
    same(end, CodeOmp(state: .ready, version: "19.9.0", tested: "19.8.14"), "the newer one is used")
    check(exists(c.program), "the one before is still there")
    let good = await c.install.verified()
    same(good, .success(c.bin("19.9.0/omp-darwin-arm64")), "the newer one starts")
    // Back to the tested one: it is still there, so nothing is loaded.
    let before = newer.requests.count
    end = await c.run { $0.download(latest: false) }
    same(end.version, "19.8.14", "back to the tested one")
    same(newer.requests.count, before, "without the internet")
    end = await c.run { $0.download(latest: true) }
    same(end.version, "19.9.0", "and forward again, without a look before")
    await MainActor.run { [c] in c.install.started() }
    check(!exists(c.bin("19.8.14")) && exists(c.bin("19.9.0/omp-darwin-arm64")), "after its first start the one before is deleted")
    end = await c.run { $0.look() }
    same(end.newer, nil, "nothing newer")
    end = await c.run { $0.download(latest: true) }
    same(end.state, .ready, "nothing newer to load")
    newer.stop(); tested.stop()

    for (what, error) in [("no-digest", CodeErrorCode?.some(.no_checksum)), ("bad-digest", .no_checksum), ("busy", .github_busy), ("busy-429", .github_busy),
                          ("not-json", .github_busy), ("old", nil), ("no-asset", nil)] {
        let server = Server.github("--file", file("19.9.0").path, "--do", what)
        let c = await Case.make(server)
        let end = await c.run { $0.look() }
        same(end, CodeOmp(state: error == nil ? .none : .failed, tested: "19.8.14", error: error), "looking: \(what)")
        let load = await c.run { $0.download(latest: true) }
        if error != nil { same(load.error, error, "loading the newest: \(what)"); same(server.requests.count, 2, "\(what): no file was asked for") }
        server.stop()
        let off = await c.run { $0.look() }
        same(off.error, .offline, "looking without the internet")
    }
    // GitHub no longer has the tested version, but a newer one.
    var gone = Server.github("--file", file("19.9.0").path, "--do", "gone:19.8.14")
    c = await Case.make(gone)
    end = await c.run { $0.download(latest: false) }
    same(end, CodeOmp(state: .failed, tested: "19.8.14", error: .gone), "the tested one is gone")
    end = await c.run { $0.look() }
    same(end, CodeOmp(state: .failed, tested: "19.8.14", newer: "19.9.0", size: release("19.9.0").size, error: .gone), "the newest one is offered")
    end = await c.run { $0.download(latest: true) }
    same(end, CodeOmp(state: .ready, version: "19.9.0", tested: "19.8.14"), "and loaded")
    gone.stop()
    // At once, without a look before; also when the newest one is older than the tested one.
    gone = Server.github("--file", file("19.9.0").path, "--version", "19.7.0", "--do", "gone:19.8.14")
    c = await Case.make(gone)
    await c.run { $0.download(latest: false) }
    end = await c.run { $0.download(latest: true) }
    same(end.error, .bad_file, "an older one is loaded too (this one says another version, so it is refused)")
    gone.stop()
    // The newest one is the one that is gone, or gone too. And with an omp on this Mac nothing is lost.
    for (what, version) in [("gone:19.8.14", "19.8.14"), ("gone", "19.9.0")] {
        gone = Server.github("--file", file("19.9.0").path, "--version", version, "--do", what)
        c = await Case.make(gone)
        await c.run { $0.download(latest: false) }
        end = await c.run { $0.download(latest: true) }
        same(end, CodeOmp(state: .failed, tested: "19.8.14", error: .gone), "nothing to load: \(what) \(version)")
        gone.stop()
    }
    gone = Server.github("--file", file("19.9.0").path, "--do", "gone")
    let has = Server.github("--file", file("19.8.14").path), old = await Case.make(has)
    await old.run { $0.download(latest: false) }
    has.stop()
    c = await Case.make(gone, folder: old.folder)
    await c.run { $0.look() }
    end = await c.run { $0.download(latest: true) }
    same(end, CodeOmp(state: .failed, version: "19.8.14", tested: "19.8.14", error: .gone), "the newer one is gone, omp stays")
    end = await c.run { $0.cancel() }
    same(end.state, .ready, "and works")
    gone.stop()

    // The first download may be the newest one: then with a look before.
    let server = Server.github("--file", file("19.9.0").path)
    c = await Case.make(server)
    end = await c.run { $0.download(latest: true) }
    same(end.version, "19.9.0", "the newest one at once")
    server.stop()
}

private func testStart() async {
    // The file is right, but another version than the release says; and one that does not start.
    let other = Server.github("--file", file("19.9.0").path)
    var c = await Case.make(other, tested: release("19.8.14", of: "19.9.0"))
    var end = await c.run { $0.download(latest: false) }
    same(end, CodeOmp(state: .failed, tested: "19.8.14", error: .bad_file), "it is another version")
    check(!exists(c.program), "it is deleted")
    other.stop()
    let broken = Server.github("--file", file("broken").path)
    c = await Case.make(broken, tested: release("19.8.14", of: "broken"))
    end = await c.run { $0.download(latest: false) }
    same(end, CodeOmp(state: .failed, tested: "19.8.14", error: .start_failed), "it does not start")
    check(exists(c.program) && !exists(c.bin("current.json")), "it is kept, but not used")
    let before = broken.requests.count
    end = await c.run { $0.download(latest: false) }
    check(end.error == .start_failed && broken.requests.count == before, "trying again does not load it again")
    let none = await c.install.verified()
    same(none, .failure(CodeError(.no_omp)), "and it is never given out")
    broken.stop()
}
