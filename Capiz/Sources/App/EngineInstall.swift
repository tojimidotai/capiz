import Foundation
import Security

/// Gets Capiz's own copy of oMLX from its GitHub release and keeps it in `<data>/engine.noindex/<version>/bundle`.
///
/// The image is opened only after its size and SHA-256 were found right, and the copy is used only if its maker's signature holds, with everything in it.
/// `current.json` is written last, so a stop at any moment leaves what was there before. The copy is never called "*.app": macOS would protect
/// it after its first run, and Capiz could not change or delete it any more. It has no write permission: Python would leave files in it, and the seal would break.
final class EngineInstall: EngineInstalling {
    struct Source {
        var releases: [Int: SetupRelease]   // by the first number of macOS; every other macOS: none
        var hosts: FetchHosts
        var requirement: String

        static let gitHub: Source = {
            let new = SetupRelease(version: "0.8.9", name: "oMLX-0.8.9-macos26-27.dmg", size: 405_651_272, sha256: "a8d48a76ebf0253cea0bbca61ebe8d3c39af0c19877b63ffca7676080a6264f9")
            return Source(
                releases: [15: SetupRelease(version: "0.8.9", name: "oMLX-0.8.9-macos15-sequoia.dmg", size: 393_522_131, sha256: "9ba54443d82b6180d3396eb689c098b026a9b15b1eb599d884a0698dd8b8f412"),
                           26: new, 27: new],
                hosts: FetchHosts(first: "github.com", next: ["release-assets.githubusercontent.com"]),
                requirement: """
                    anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists \
                    and certificate leaf[field.1.2.840.113635.100.6.1.13] exists \
                    and certificate leaf[subject.OU] = "PSK5Q5T46L" and identifier "app.omlx"
                    """)
        }()

        #if HS_DEV
        /// The line that `tests/setup/kit/fake_setup.py` prints. Its image is signed by nobody, so its rule is only the name.
        static func fake(_ line: Data) -> Source? {
            struct Engine: Decodable { var version: String, name: String, size: Int, sha256: String, requirement: String }
            struct Line: Decodable { var port: Int, engine: Engine }
            guard let line = try? JSONDecoder().decode(Line.self, from: line) else { return nil }
            let release = SetupRelease(version: line.engine.version, name: line.engine.name, size: line.engine.size, sha256: line.engine.sha256)
            var hosts = gitHub.hosts
            hosts.stand = line.port
            return Source(releases: [15: release, 26: release, 27: release], hosts: hosts, requirement: line.engine.requirement)
        }
        #endif

        /// Made from Capiz's own list alone: no address from a server is ever used.
        func path(_ release: SetupRelease) -> String { "jundot/omlx/releases/download/v\(release.version)/\(release.name)" }
    }

    static let unpacked = 1_900_000_000     // bytes on the disk, beside the image

    let offered: SetupRelease?
    var installed: String? { current.flatMap { isOurs && Self.isFolder(folder($0.version)) && Self.isProgram(program($0.version)) ? $0.version : nil } }
    var isOlder: Bool {
        guard installed != nil, let current, let offered else { return false }
        return current.version == offered.version ? current.sha256 != offered.sha256 : current.version.compare(offered.version, options: .numeric) == .orderedAscending
    }

    private let root: URL, source: Source, runner: CodeRunning, space: (URL) -> Int, fetch: CheckedFetch
    private let turn = SetupTurn()
    // Main thread only.
    private var current: SetupRelease?
    private var whole: String?              // the version whose whole seal was good in this run of Capiz

    /// `data` is Capiz's data folder; `system` the first number of this macOS.
    init(data: URL, runner: CodeRunning, source: Source = .gitHub, system: Int = ProcessInfo.processInfo.operatingSystemVersion.majorVersion,
         space: @escaping (URL) -> Int = SetupDisk.free, pace: FetchPace = FetchPace()) {
        root = data.appendingPathComponent("engine.noindex", isDirectory: true)
        self.source = source
        self.runner = runner
        self.space = space
        offered = source.releases[system]
        fetch = CheckedFetch(source.hosts, pace: pace)
        if let read = read(currentFile), OmpInstall.isVersion(read.version) { current = read }
        // What a crash can leave: an image that is still mounted, half a copy, the version before, a copy that was not noted yet. And a part of another file.
        if !names().isEmpty { Task { await tidy() } }
    }

    /// A link in the place of the folder leads to something of somebody else: nothing behind it is read, counted, ejected or deleted.
    private var isOurs: Bool { Self.isFolder(root) }
    private var currentFile: URL { root.appendingPathComponent("current.json") }
    private var part: URL { root.appendingPathComponent("download.part") }
    private var partOf: URL { root.appendingPathComponent("download.json") }
    private var mount: URL { root.appendingPathComponent("mount", isDirectory: true) }
    private func folder(_ name: String) -> URL { root.appendingPathComponent(name, isDirectory: true) }
    private func bundle(_ version: String) -> URL { folder(version).appendingPathComponent("bundle", isDirectory: true) }
    private func program(_ version: String) -> URL { bundle(version).appendingPathComponent("Contents/MacOS/omlx-cli") }
    private func read(_ file: URL) -> SetupRelease? { !isOurs ? nil : CodeDisk.read(file, limit: 4_096).flatMap { try? JSONDecoder().decode(SetupRelease.self, from: $0) } }
    private func names() -> [String] { !isOurs ? [] : (try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? [] }

    // MARK: - Installing

    /// Also installs the same version again; then nothing may run from it. A cancel while it copies counts when the copy is done.
    func install(_ tell: @escaping (SetupProgress) -> Void) async throws {
        guard let release = offered else { throw SetupError(.system) }
        try await turn.take()
        defer { turn.give() }
        @Sendable func say(_ got: Int, checking: Bool = false, waiting: Bool = false) {
            DispatchQueue.main.async { tell(SetupProgress(got: got, size: release.size, checking: checking, waiting: waiting)) }
        }
        guard SetupDisk.folder(root) else { throw SetupError(.no_space) }
        await eject()
        if read(partOf) != release {        // a part of another file
            dropImage()
            guard CodeDisk.write(release, to: partOf) else { throw SetupError(.no_space) }
        }
        guard space(root) >= release.size - partBytes + Self.unpacked + SetupLimit.air else { throw SetupError(.no_space) }
        try await fetch.load(source.path(release), into: part, size: release.size) { say($0, waiting: $1) }
        say(release.size, checking: true)
        guard try CheckedFetch.isOriginal(part, size: release.size, sha256: release.sha256) else { dropImage(); throw SetupError(.bad_file) }
        let new = folder(release.version + ".part")
        do {
            try await unpack(into: new)
            try Task.checkCancellation()
        } catch {
            _ = await wipe(new)
            if (error as? SetupError)?.code == .bad_file { dropImage() }
            throw error
        }
        let final = folder(release.version)
        if Self.exists(final) {
            await MainActor.run { current = nil; whole = nil }
            unlink(currentFile.path)
            guard await wipe(final) else { throw SetupError(.in_use) }
        }
        guard rename(new.path, final.path) == 0, CodeDisk.write(release, to: currentFile) else { throw SetupError(.no_space) }
        await MainActor.run { current = release; whole = release.version }
        dropImage()
    }

    /// Copies the program out of the image, whose SHA-256 was right, and checks the copy.
    private func unpack(into new: URL) async throws {
        guard await wipe(new), await wipe(mount), CodeDisk.folder(new), CodeDisk.folder(mount) else { throw SetupError(.no_space) }
        let copy = new.appendingPathComponent("bundle", isDirectory: true), app = mount.appendingPathComponent("oMLX.app", isDirectory: true)
        var problem: SetupErrorCode?
        if await run("/usr/sbin/diskutil", ["image", "attach", "--readOnly", "--nobrowse", "--mountPoint", mount.path, part.path], seconds: 120), isMounted {
            if !Self.isFolder(app) { problem = .bad_file } else if !Task.isCancelled, !(await run("/usr/bin/ditto", [app.path, copy.path], seconds: 1_800)) {
                problem = space(root) < SetupLimit.air / 2 ? .no_space : .start_failed
            }
        } else { problem = .start_failed }
        await eject()                       // always, also after an error or a cancel
        try Task.checkCancellation()
        if let problem { throw SetupError(problem) }
        guard Self.isProgram(copy.appendingPathComponent("Contents/MacOS/omlx-cli")), await Self.isSealed(copy, source.requirement, whole: true) else { throw SetupError(.bad_file) }
        guard await run("/bin/chmod", ["-R", "a-w", copy.path], seconds: 300) else { throw SetupError(.start_failed) }
    }

    // MARK: - Before a start

    /// A seal that does not hold deletes nothing: 1.9 GB go only on a click.
    func program() async -> Result<URL, SetupError> {
        guard let (version, first) = await MainActor.run(body: { installed.map { ($0, whole != $0) } }) else { return .failure(SetupError(.start_failed)) }
        let good = await Self.isSealed(bundle(version), source.requirement, whole: first)
        await MainActor.run { if good { whole = version } else if whole == version { whole = nil } }
        return good ? .success(program(version)) : .failure(SetupError(.bad_file))
    }

    /// `whole`: every file in it, about 2 s on a fast Mac. Else only the maker's signature of the bundle and its main program.
    static func isSealed(_ bundle: URL, _ requirement: String, whole: Bool) async -> Bool {
        await withCheckedContinuation { answer in
            DispatchQueue.global(qos: .userInitiated).async {
                var code: SecStaticCode?, rule: SecRequirement?
                guard isFolder(bundle), SecStaticCodeCreateWithPath(bundle as CFURL, [], &code) == errSecSuccess, let code,
                      SecRequirementCreateWithString(requirement as CFString, [], &rule) == errSecSuccess, let rule else { return answer.resume(returning: false) }
                let strict = kSecCSStrictValidate | kSecCSCheckAllArchitectures
                let flags = SecCSFlags(rawValue: strict | (whole ? kSecCSCheckNestedCode | kSecCSRestrictSymlinks : kSecCSDoNotValidateResources))
                answer.resume(returning: SecStaticCodeCheckValidity(code, flags, rule) == errSecSuccess)
            }
        }
    }

    // MARK: - Leaving nothing behind

    var partBytes: Int { offered != nil && read(partOf) == offered ? CodeDisk.size(part) ?? 0 : 0 }

    func dropPart() { dropImage() }
    private func dropImage() { if isOurs { unlink(part.path); unlink(partOf.path) } }

    func dropOlder() async { await tidy() }

    private func tidy() async {
        guard (try? await turn.take()) != nil else { return }
        defer { turn.give() }
        await eject()
        if offered == nil || read(partOf) != offered { dropImage() }
        let now = await MainActor.run { current?.version }
        for name in names() where Self.isPart(name) || (name != now && OmpInstall.isVersion(name)) { _ = await wipe(folder(name)) }
    }

    /// The engine must have ended. Its own folders (settings, cache) belong to `EngineProcess`.
    func remove() async -> Bool {
        guard (try? await turn.take()) != nil else { return false }
        defer { turn.give() }
        guard isOurs || !Self.exists(root) else { return false }
        await MainActor.run { current = nil; whole = nil }
        unlink(currentFile.path)
        dropImage()
        await eject()
        var gone = true
        for name in names() where Self.isPart(name) || OmpInstall.isVersion(name) { gone = await wipe(folder(name)) && gone }
        return gone && !Self.exists(mount)
    }

    private func eject() async {
        guard isOurs else { return }
        if isMounted, !(await run("/usr/sbin/diskutil", ["eject", mount.path], seconds: 60)) || isMounted {
            _ = await run("/usr/sbin/diskutil", ["eject", "force", mount.path], seconds: 60)
        }
        rmdir(mount.path)
    }

    /// Something else than Capiz's own disk lies there.
    private var isMounted: Bool {
        var here = stat(), there = stat()
        return lstat(root.path, &here) == 0 && lstat(mount.path, &there) == 0 && here.st_dev != there.st_dev
    }

    /// Away with a folder, also with one that nobody may write to.
    private func wipe(_ folder: URL) async -> Bool {
        guard isOurs else { return false }
        guard Self.exists(folder) else { return true }
        if folder == mount, isMounted { return false }
        if Self.isFolder(folder) { _ = await run("/bin/chmod", ["-R", "u+w", folder.path], seconds: 300) }
        return await withCheckedContinuation { answer in
            DispatchQueue.global(qos: .userInitiated).async {
                try? FileManager.default.removeItem(at: folder)
                answer.resume(returning: !Self.exists(folder))
            }
        }
    }

    // MARK: - Small things

    private func run(_ program: String, _ arguments: [String], seconds: Double) async -> Bool {
        let result = await runner.run(CodeJob(program: URL(fileURLWithPath: program), arguments: arguments, folder: root, environment: ["PATH": "/usr/bin:/bin:/usr/sbin:/sbin"],
                                              byteLimit: 4_096, seconds: seconds))
        if result.status != 0 { Log.error("Set-up: \(program) \(result.timedOut ? "took too long" : "ended with \(result.status.map(String.init) ?? "nothing")")") }
        return result.status == 0
    }

    private static func exists(_ url: URL) -> Bool { var info = stat(); return lstat(url.path, &info) == 0 }
    private static func isPart(_ name: String) -> Bool { name.hasSuffix(".part") && OmpInstall.isVersion(String(name.dropLast(5))) }
    private static func isFolder(_ url: URL) -> Bool { var info = stat(); return lstat(url.path, &info) == 0 && (info.st_mode & S_IFMT) == S_IFDIR }
    private static func isProgram(_ url: URL) -> Bool {
        var info = stat()
        return lstat(url.path, &info) == 0 && (info.st_mode & S_IFMT) == S_IFREG && info.st_mode & 0o100 != 0
    }
}
