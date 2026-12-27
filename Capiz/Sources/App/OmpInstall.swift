import CryptoKit
import Foundation
import Security

/// Gets oh-my-pi (omp) from its GitHub release and keeps it in `<data>/code/bin.noindex`. Everything happens on a click; Capiz never
/// looks or loads by itself.
///
/// Before a file is used: exact size, SHA-256, Apple Developer ID of the author, then its own `--version`. `current.json` is written
/// last, so a stop at any moment leaves the version from before.
final class OmpInstall: OmpInstalling {
    struct Release: Codable, Equatable { var version: String; var sha256: String; var size: Int }

    /// Where a release comes from. A download touches these three places and no other.
    struct Source {
        struct Place {
            var base: URL
            func url(_ path: String) -> URL { URL(string: base.absoluteString + path)! }
            func holds(_ url: URL) -> Bool {
                url.scheme == base.scheme && url.host == base.host && url.port == base.port && url.user == nil && url.password == nil
                    && url.path.hasPrefix(base.path + "/")
            }
            init(_ base: String) { self.base = URL(string: base)! }
        }
        var tested: Release
        var api: Place, site: Place, files: Place
        var requirement: String

        static let repository = "/can1357/oh-my-pi", name = "omp-darwin-arm64"
        static let gitHub = Source(
            tested: Release(version: "19.8.14", sha256: "47c2af460568b8cab892eae098e7580044b381178ff5e7bf6176e1ae2679dc8d", size: 362_722_368),
            api: Place("https://api.github.com"), site: Place("https://github.com"), files: Place("https://release-assets.githubusercontent.com"),
            requirement: """
                anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists \
                and certificate leaf[field.1.2.840.113635.100.6.1.13] exists \
                and certificate leaf[subject.OU] = "VTLHGQC72S" and identifier "omp-darwin-arm64"
                """)

        #if HS_DEV
        /// `tests/code/kit/fake_github.py`: one local server plays all three.
        static func fake(port: Int, tested: Release, requirement: String = gitHub.requirement) -> Source {
            let here = "http://127.0.0.1:\(port)"
            return Source(tested: tested, api: Place(here + "/api.github.com"), site: Place(here + "/github.com"),
                          files: Place(here + "/release-assets.githubusercontent.com"), requirement: requirement)
        }
        #endif

        /// Made from the version alone: no address from the release data is ever used.
        func address(_ version: String) -> URL { site.url("\(Source.repository)/releases/download/v\(version)/\(Source.name)") }
    }

    private(set) var state: CodeOmp
    var onChange: ((CodeOmp) -> Void)?

    private let code: URL, bin: URL
    private let source: Source
    private let runner: CodeRunning
    private let space: (URL) -> Int
    // Main thread only, like `state`.
    private var current: Release?
    private var newest: Release?            // found by `look`, not loaded yet
    private var lost = false                // GitHub no longer has the tested version
    private var job: Task<Void, Never>?
    private var last: Task<Void, Never>?    // the same, also after a cancel
    private var round = 0                   // a job that was cancelled may not change `state` any more

    /// `code` is `CodeStoring.folder`.
    init(code: URL, runner: CodeRunning, source: Source = .gitHub, space: @escaping (URL) -> Int = OmpInstall.space) {
        self.code = code
        self.bin = code.appendingPathComponent("bin.noindex", isDirectory: true)
        self.source = source
        self.runner = runner
        self.space = space
        state = CodeOmp(state: .none, tested: source.tested.version)
        CodeDisk.folder(bin)
        if let data = CodeDisk.read(currentFile), let read = try? JSONDecoder().decode(Release.self, from: data), OmpInstall.isVersion(read.version),
           CodeDisk.size(program(read.version)) == read.size { current = read }
        state = resting()
    }

    private var currentFile: URL { bin.appendingPathComponent("current.json") }
    private var part: URL { bin.appendingPathComponent("download.part") }
    private var partOf: URL { bin.appendingPathComponent("download.json") }
    private func program(_ version: String) -> URL { bin.appendingPathComponent("\(version)/\(Source.name)") }

    // MARK: - Commands (main thread)

    func download(latest: Bool) {
        start(CodeOmp(state: latest && newest == nil ? .looking : .downloading, tested: "")) { [self] mine in
            var release = source.tested
            if latest {
                if await MainActor.run(body: { newest == nil }) { try await findNewest(mine) }
                // Nothing newer: then the tested one is the newest, if there is none yet.
                guard let next = await MainActor.run(body: { newest ?? (current == nil ? source.tested : nil) }) else { return }
                release = next
            }
            do { try await install(release, mine) } catch let error as CodeError where error.code == .gone {
                await MainActor.run { [release] in if release == source.tested { lost = true } else { newest = nil } }
                throw error
            }
        }
    }

    func look() { start(CodeOmp(state: .looking, tested: "")) { [self] mine in try await findNewest(mine) } }

    /// What was loaded so far is kept.
    func cancel() {
        round += 1
        job?.cancel()
        job = nil
        show(resting())
    }

    /// Call it when an omp of the current version got ready and no other one is running: the versions before it are deleted.
    func started() {
        guard job == nil, let current else { return }
        for name in (try? FileManager.default.contentsOfDirectory(atPath: bin.path)) ?? [] where OmpInstall.isVersion(name) && name != current.version {
            try? FileManager.default.removeItem(at: bin.appendingPathComponent(name))
        }
    }

    func verified() async -> Result<URL, CodeError> {
        guard let now = await MainActor.run(body: { current }) else { return .failure(CodeError(.no_omp)) }
        let file = program(now.version)
        let size = CodeDisk.size(file)
        if size == now.size, await OmpInstall.isSigned(file, source.requirement) { return .success(file) }
        return await MainActor.run {
            guard current == now else { return .failure(CodeError(.not_now)) }      // replaced in the meantime
            current = nil
            unlink(currentFile.path)
            try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            let error: CodeErrorCode = size == nil ? .no_omp : .bad_file
            if job == nil { show(resting(size == nil ? nil : error)) }
            return .failure(CodeError(error))
        }
    }

    // MARK: - State

    /// How it looks when nothing is going on. While there is no omp and GitHub has lost the tested one, that stays the news.
    private func resting(_ error: CodeErrorCode? = nil) -> CodeOmp {
        let error = error ?? (current == nil && lost ? .gone : nil)
        return CodeOmp(state: error != nil ? .failed : current != nil ? .ready : .none, version: current?.version, tested: source.tested.version,
                       newer: newest?.version, size: newest?.size, error: error)
    }

    private func show(_ next: CodeOmp) {
        guard next != state else { return }
        state = next
        onChange?(next)
    }

    private func start(_ first: CodeOmp, _ work: @escaping (Int) async throws -> Void) {
        guard job == nil else { return }
        round += 1
        let mine = round, before = last
        var next = resting()
        next.state = first.state
        next.error = nil
        if first.state == .looking { next.size = nil }
        show(next)
        let task = Task {
            await before?.value             // a cancelled job may still be writing its last bytes
            var problem: CodeErrorCode?
            do { try await work(mine) } catch { problem = (error as? CodeError)?.code }
            await MainActor.run { [problem] in
                guard mine == round else { return }
                job = nil
                show(resting(problem))
            }
        }
        job = task
        last = task
    }

    /// Shows a step of the job, unless it was cancelled.
    private func tell(_ mine: Int, _ change: @escaping (inout CodeOmp) -> Void) async throws {
        let goesOn = await MainActor.run {
            guard mine == round else { return false }
            var next = state
            change(&next)
            show(next)
            return true
        }
        if !goesOn { throw CancellationError() }
    }

    // MARK: - Looking

    private func findNewest(_ mine: Int) async throws {
        var request = URLRequest(url: source.api.url("/repos\(Source.repository)/releases/latest"))
        request.setValue("Capiz", forHTTPHeaderField: "User-Agent")
        request.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        guard case .success(let answer) = await CodeWeb.ask(request, seconds: 20, local: false) else { throw CodeError(.offline) }
        guard answer.status == 200, let body = (try? JSONSerialization.jsonObject(with: answer.body)) as? [String: Any] else { throw CodeError(.github_busy) }
        let found = OmpInstall.release(body)
        try await tell(mine) { _ in }
        try await MainActor.run {
            newest = nil
            // Without the tested version any other one is better than none, also an older one.
            let needed = current == nil && lost
            if needed && (found == nil || found?.version == source.tested.version) { throw CodeError(.gone) }
            guard let found, needed || OmpInstall.isNewer(found.version, than: (current ?? source.tested).version) else { return }
            guard !found.sha256.isEmpty else { throw CodeError(.no_checksum) }
            newest = found
        }
    }

    /// The file for this Mac in GitHub's release data, with an empty `sha256` if there is none.
    static func release(_ body: [String: Any]) -> Release? {
        guard let tag = body["tag_name"] as? String, tag.hasPrefix("v"), isVersion(String(tag.dropFirst())),
              CodeField.bool(body["draft"]) != true, CodeField.bool(body["prerelease"]) != true,
              let file = (body["assets"] as? [[String: Any]])?.first(where: { $0["name"] as? String == Source.name }),
              let size = CodeField.int(file["size"]), (1...(2 << 30)).contains(size) else { return nil }
        let digest = file["digest"] as? String ?? ""
        let good = digest.range(of: "^sha256:[0-9a-f]{64}$", options: .regularExpression) != nil
        return Release(version: String(tag.dropFirst()), sha256: good ? String(digest.dropFirst(7)) : "", size: size)
    }

    /// Three plain numbers, because it becomes the name of a folder and part of an address.
    static func isVersion(_ text: String) -> Bool { text.range(of: "^[0-9]{1,4}(\\.[0-9]{1,4}){2}$", options: .regularExpression) == text.startIndex..<text.endIndex }

    static func isNewer(_ a: String, than b: String) -> Bool {
        let (a, b) = (a.split(separator: ".").compactMap { Int($0) }, b.split(separator: ".").compactMap { Int($0) })
        return b.lexicographicallyPrecedes(a)
    }

    // MARK: - Installing

    private func install(_ release: Release, _ mine: Int) async throws {
        let program = program(release.version), folder = program.deletingLastPathComponent()
        // It can be there already: the version from before, or one whose first start did not work.
        var good = false
        if CodeDisk.size(program) != nil {
            try await tell(mine) { $0.state = .checking; $0.size = release.size; $0.got = release.size }
            good = try await isOriginal(program, release)
        }
        if !good {
            try await fetch(release, mine)
            try await tell(mine) { $0.state = .checking; $0.got = release.size }
            guard try await isOriginal(part, release) else { dropPart(); throw CodeError(.bad_file) }
            guard CodeDisk.folder(folder), chmod(part.path, 0o755) == 0, rename(part.path, program.path) == 0 else { throw CodeError(.no_space) }
            unlink(partOf.path)
        }
        try await tryOut(program, release)
        try await tell(mine) { _ in }
        try await MainActor.run {
            guard CodeDisk.write(release, to: currentFile) else { throw CodeError(.no_space) }
            current = release
            if let newer = newest, !OmpInstall.isNewer(newer.version, than: release.version) { newest = nil }
        }
    }

    private func dropPart() {
        unlink(part.path)
        unlink(partOf.path)
    }

    /// Loads into `download.part` and goes on where the last try stopped, as long as each try brings something.
    private func fetch(_ release: Release, _ mine: Int) async throws {
        let known = CodeDisk.read(partOf).flatMap { try? JSONDecoder().decode(Release.self, from: $0) }
        if known != release {
            dropPart()
            guard CodeDisk.write(release, to: partOf) else { throw CodeError(.no_space) }
        }
        var before = -1
        while true {
            var have = CodeDisk.size(part) ?? 0
            if have > release.size { unlink(part.path); have = 0 }
            try await tell(mine) { $0.state = .downloading; $0.size = release.size; $0.got = have }
            if have == release.size { return }
            if have <= before { throw CodeError(.offline) }
            if before >= 0 { try await Task.sleep(nanoseconds: 1_000_000_000) }
            // 363 MB for the file, 145 MB that omp unpacks at its first start, and some air.
            if space(bin) < 1_000_000_000 - have { throw CodeError(.no_space) }
            before = have
            let fetch = OmpFetch(source.address(release.version), files: source.files, part: part, have: have, size: release.size) { [weak self] got in
                Task { try? await self?.tell(mine) { if $0.state == .downloading { $0.got = max(got, $0.got ?? 0) } } }
            }
            guard let problem = await fetch.run() else { continue }
            if problem == .bad_file { dropPart() }
            if problem != .offline { throw CodeError(problem) }
        }
    }

    /// Exact size, SHA-256, then the signature. Reads the file again from the disk: that is what will run.
    private func isOriginal(_ file: URL, _ release: Release) async throws -> Bool {
        guard CodeDisk.size(file) == release.size, let handle = try? FileHandle(forReadingFrom: file) else { return false }
        defer { try? handle.close() }
        var hash = SHA256()
        while let data = try handle.read(upToCount: 4 << 20), !data.isEmpty {
            try Task.checkCancellation()
            hash.update(data: data)
        }
        guard hash.finalize().map({ String(format: "%02x", $0) }).joined() == release.sha256 else { return false }
        return await OmpInstall.isSigned(file, source.requirement)
    }

    static func isSigned(_ file: URL, _ requirement: String) async -> Bool {
        await withCheckedContinuation { answer in
            DispatchQueue.global(qos: .userInitiated).async {
                var code: SecStaticCode?, rule: SecRequirement?
                guard SecStaticCodeCreateWithPath(file as CFURL, [], &code) == errSecSuccess, let code,
                      SecRequirementCreateWithString(requirement as CFString, [], &rule) == errSecSuccess, let rule else { return answer.resume(returning: false) }
                let strict = SecCSFlags(rawValue: kSecCSStrictValidate | kSecCSCheckAllArchitectures)
                answer.resume(returning: SecStaticCodeCheckValidity(code, strict, rule) == errSecSuccess)
            }
        }
    }

    /// Its first run: does it start on this Mac, and is it the version it should be? Its home is Capiz's folder, not the owner's.
    private func tryOut(_ program: URL, _ release: Release) async throws {
        let home = code.appendingPathComponent("omp-root"), folder = code.appendingPathComponent("neutral")
        CodeDisk.folder(home)
        CodeDisk.folder(folder)
        let result = await runner.run(CodeJob(program: program, arguments: ["--version"], folder: folder,
                                              environment: ["HOME": home.path, "PATH": "/usr/bin:/bin", "TMPDIR": NSTemporaryDirectory()], byteLimit: 4_096, seconds: 60))
        try Task.checkCancellation()
        guard result.status == 0, !result.timedOut else { throw CodeError(.start_failed) }
        let words = String(decoding: result.output, as: UTF8.self).split { !($0.isNumber || $0 == ".") }
        guard words.contains(Substring(release.version)) else {
            try? FileManager.default.removeItem(at: program.deletingLastPathComponent())
            throw CodeError(.bad_file)
        }
    }

    static func space(_ folder: URL) -> Int {
        let values = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
        return Int(values?.volumeAvailableCapacityForImportantUsage ?? 0)
    }
}

/// One try to load the rest of the file. nil: the connection ended normally; else why not (`offline` can be tried again).
private final class OmpFetch: NSObject, URLSessionDataDelegate {
    private let from: URL, files: OmpInstall.Source.Place, part: URL, size: Int
    private let progress: (Int) -> Void
    private var got: Int
    private var told = Date.distantPast
    private var hops = 0
    private var file: FileHandle?
    private var problem: CodeErrorCode?
    private var answer: CheckedContinuation<CodeErrorCode?, Never>?

    init(_ from: URL, files: OmpInstall.Source.Place, part: URL, have: Int, size: Int, progress: @escaping (Int) -> Void) {
        self.from = from; self.files = files; self.part = part; self.got = have; self.size = size; self.progress = progress
    }

    func run() async -> CodeErrorCode? {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        let settings = CodeWeb.settings(local: false)
        settings.timeoutIntervalForRequest = 30
        let session = URLSession(configuration: settings, delegate: self, delegateQueue: queue)
        defer { session.finishTasksAndInvalidate() }
        let task = session.dataTask(with: request(from))
        return await withTaskCancellationHandler {
            await withCheckedContinuation { answer = $0; task.resume() }
        } onCancel: { task.cancel() }
    }

    private func request(_ url: URL) -> URLRequest {
        var request = URLRequest(url: url)
        request.setValue("Capiz", forHTTPHeaderField: "User-Agent")
        request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        if got > 0 { request.setValue("bytes=\(got)-", forHTTPHeaderField: "Range") }
        return request
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest next: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        hops += 1
        guard hops == 1, let url = next.url, files.holds(url) else {
            problem = .bad_file
            return completionHandler(nil)
        }
        completionHandler(request(url))
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        problem = problem ?? open(response as? HTTPURLResponse)
        completionHandler(problem == nil ? .allow : .cancel)
    }

    /// Looks at the head of the answer and opens the file at the right place.
    private func open(_ response: HTTPURLResponse?) -> CodeErrorCode? {
        guard let response else { return .offline }
        switch response.statusCode {
        case 200:                           // the whole file, also when only the rest was asked for
            guard [Int64(size), -1].contains(response.expectedContentLength) else { return .bad_file }
            got = 0
        case 206:
            guard response.value(forHTTPHeaderField: "Content-Range") == "bytes \(got)-\(size - 1)/\(size)" else { return .bad_file }
        case 404, 410: return .gone
        case 416: return .bad_file
        default: return .github_busy
        }
        let fd = Darwin.open(part.path, O_WRONLY | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { return .no_space }
        file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        return ftruncate(fd, off_t(got)) == 0 && lseek(fd, 0, SEEK_END) == off_t(got) ? nil : .no_space
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard problem == nil, let file else { return }
        if got + data.count > size { problem = .bad_file } else if (try? file.write(contentsOf: data)) == nil { problem = .no_space }
        guard problem == nil else { return dataTask.cancel() }
        got += data.count
        if Date().timeIntervalSince(told) > 0.2 { told = Date(); progress(got) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        try? file?.close()
        file = nil
        answer?.resume(returning: problem ?? (error == nil && got == size ? nil : .offline))
        answer = nil
    }
}
