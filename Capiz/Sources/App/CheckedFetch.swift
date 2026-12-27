import CryptoKit
import Foundation
import Network

/// How the files of the set-up get here: oMLX (`EngineInstall`) and the models (`ModelStore`). Everything is known before: Capiz's own list says
/// which file it is, how long it is and which SHA-256 it has. Capiz takes only that from named hosts, and looks at it again on the disk before it is used.

// MARK: - Where a file may come from

struct FetchHosts {
    var first: String                       // exactly this host
    var next: [String]                      // after the one redirect: exactly this host, or, with a dot in front, every host that ends so
    #if HS_DEV
    /// One local server plays all hosts; the first part of the path says which (`tests/setup/kit/fake_setup.py`).
    var stand: Int? = nil
    #endif

    func address(_ path: String) -> URL? {
        #if HS_DEV
        if let stand { return URL(string: "http://127.0.0.1:\(stand)/\(first)/\(path)") }
        #endif
        return URL(string: "https://\(first)/\(path)")
    }

    func allows(_ url: URL, redirected: Bool) -> Bool {
        guard url.user == nil, url.password == nil, let host = host(of: url) else { return false }
        if !redirected { return host == first }
        return next.contains { $0.hasPrefix(".") ? host.hasSuffix($0) && host.count > $0.count : host == $0 }
    }

    private func host(of url: URL) -> String? {
        #if HS_DEV
        if let stand { return url.scheme == "http" && url.host == "127.0.0.1" && url.port == stand ? url.path.split(separator: "/").first.map(String.init) : nil }
        #endif
        guard url.scheme?.lowercased() == "https", url.port == nil || url.port == 443, let host = url.host?.lowercased(),
              host.utf8.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 46 }) else { return nil }
        return host
    }
}

// MARK: - Is there a connection?

final class FetchRoad {
    static let mac: FetchRoad = {
        let road = FetchRoad(), monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { road.set($0.status != .unsatisfied) }
        monitor.start(queue: .global(qos: .utility))
        road.monitor = monitor
        return road
    }()

    private let lock = NSLock()
    private var there = true, returns = 0
    private var monitor: NWPathMonitor?

    var isThere: Bool { lock.lock(); defer { lock.unlock() }; return there }
    private var count: Int { lock.lock(); defer { lock.unlock() }; return returns }
    func set(_ now: Bool) {
        lock.lock(); defer { lock.unlock() }
        if now, !there { returns += 1 }
        there = now
    }

    /// Ends early when the connection comes back.
    func pause(_ seconds: Double) async throws {
        let before = count, end = CheckedFetch.now + seconds
        while count == before, CheckedFetch.now < end { try await Task.sleep(nanoseconds: UInt64(max(0.001, min(0.25, end - CheckedFetch.now)) * 1e9)) }
    }
}

struct FetchPace {
    var road = FetchRoad.mac
    var retry = SetupLimit.retrySeconds
    var patience = 120.0                    // so long tries may bring nothing although there is a connection
}

// MARK: - Loading

final class CheckedFetch {
    private let hosts: FetchHosts, pace: FetchPace
    init(_ hosts: FetchHosts, pace: FetchPace = FetchPace()) { self.hosts = hosts; self.pace = pace }

    /// Loads what is missing of `path` (at the first host) into `part` and comes back when all of it is there. It is not checked then: `isOriginal`.
    /// Without a connection it waits and goes on by itself. Throws `SetupError` or `CancellationError`; what is there stays. `tell` comes from any thread.
    func load(_ path: String, into part: URL, size: Int, _ tell: @escaping (_ got: Int, _ waiting: Bool) -> Void) async throws {
        guard let from = hosts.address(path), hosts.allows(from, redirected: false) else { throw SetupError(.bad_request) }
        var best = -1, misses = 0
        var dry: Double?                    // since when nothing came although there is a connection
        while true {
            try Task.checkCancellation()
            // A link or a folder in this place is not ours: a link goes away, what it points to stays as it is.
            if CodeDisk.size(part) == nil { unlink(part.path) }
            if let have = CodeDisk.size(part), have > size { unlink(part.path) }
            let have = CodeDisk.size(part) ?? 0
            if misses == 0 || have == size { tell(have, false) }
            if have == size { return }
            best = max(best, have)
            let begin = Self.now
            // Always from the first address: the one it is sent on to is good for an hour only.
            let problem = await FetchTry(from, hosts: hosts, part: part, have: have, size: size) { tell($0, false) }.run()
            try Task.checkCancellation()
            if let problem { throw SetupError(problem) }
            let got = CodeDisk.size(part) ?? 0
            if got == size { continue }
            let isThere = pace.road.isThere
            if got > best {
                (misses, dry) = (0, nil)
                if !isThere { tell(got, true) }
                try await pace.road.pause(min(1, pace.retry[0]))
                continue
            }
            dry = isThere ? dry ?? begin : nil
            if let dry, Self.now - dry >= pace.patience { throw SetupError(.server_busy) }
            tell(got, true)
            try await pace.road.pause(pace.retry[min(misses, pace.retry.count - 1)])
            misses += 1
        }
    }

    /// Exact size and SHA-256, read again from the disk: that is what will be used.
    static func isOriginal(_ file: URL, size: Int, sha256: String) throws -> Bool {
        let fd = open(file.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG, info.st_uid == getuid(), Int(info.st_size) == size else { return false }
        // One buffer for all of it: `FileHandle` would keep gigabytes until this task ends.
        var hash = SHA256(), buffer = [UInt8](repeating: 0, count: 4 << 20)
        while true {
            try Task.checkCancellation()
            let count = read(fd, &buffer, buffer.count)
            if count < 0, errno == EINTR { continue }
            guard count >= 0 else { return false }
            if count == 0 { break }
            buffer.withUnsafeBytes { hash.update(bufferPointer: UnsafeRawBufferPointer(rebasing: $0[..<count])) }
        }
        return hash.finalize().map { String(format: "%02x", $0) }.joined() == sha256
    }

    /// Seconds. Stands still while the Mac sleeps.
    static var now: Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e9 }
}

/// One try to load the rest of the file. nil: it is over, all right or not; how much came is on the disk. Else: trying again makes no sense.
private final class FetchTry: NSObject, URLSessionDataDelegate {
    private let from: URL, hosts: FetchHosts, part: URL, size: Int
    private let progress: (Int) -> Void
    private var got: Int
    private var told = 0.0
    private var hops = 0
    private var fd: Int32 = -1
    private var isOver = false
    private var problem: SetupErrorCode?
    private var answer: CheckedContinuation<SetupErrorCode?, Never>?

    init(_ from: URL, hosts: FetchHosts, part: URL, have: Int, size: Int, progress: @escaping (Int) -> Void) {
        self.from = from; self.hosts = hosts; self.part = part; self.got = have; self.size = size; self.progress = progress
    }

    func run() async -> SetupErrorCode? {
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        var local = false
        #if HS_DEV
        local = hosts.stand != nil
        #endif
        let settings = CodeWeb.settings(local: local)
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
        guard hops == 1, let url = next.url, hosts.allows(url, redirected: true) else {
            problem = .server_busy          // it answered, but not with the file
            return completionHandler(nil)
        }
        completionHandler(request(url))
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        if problem == nil { open(response as? HTTPURLResponse) }
        completionHandler(problem == nil && !isOver ? .allow : .cancel)
    }

    /// Looks at the head of the answer and opens the file at the right place.
    private func open(_ response: HTTPURLResponse?) {
        switch response?.statusCode {
        case 200:                           // the whole file, also when only the rest was asked for
            guard let length = response?.expectedContentLength, [Int64(size), -1].contains(length) else { problem = .bad_file; return }
            got = 0
        case 206:
            guard response?.value(forHTTPHeaderField: "Content-Range") == "bytes \(got)-\(size - 1)/\(size)" else { problem = .bad_file; return }
        case 401, 404, 410, 451: problem = .gone; return        // 401: Hugging Face says this for a repository that is not there
        case 416: problem = .bad_file; return
        default: isOver = true; return      // too many requests, out of order, an address that is too old: the next try may be better
        }
        var info = stat()
        fd = Darwin.open(part.path, O_WRONLY | O_CREAT | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC, 0o600)
        guard fd >= 0, fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG, info.st_uid == getuid(), info.st_nlink == 1, fchmod(fd, 0o600) == 0,
              ftruncate(fd, off_t(got)) == 0, lseek(fd, 0, SEEK_END) == off_t(got) else { problem = .no_space; return }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard problem == nil, fd >= 0 else { return }
        if got + data.count > size { problem = .bad_file } else if !CodeDisk.writeAll(data, to: fd) { problem = .no_space }
        guard problem == nil else { return dataTask.cancel() }
        got += data.count
        if CheckedFetch.now - told > 0.2 { told = CheckedFetch.now; progress(got) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        if fd >= 0 { fsync(fd); close(fd); fd = -1 }
        answer?.resume(returning: problem)
        answer = nil
    }
}

// MARK: - What both stores need

/// One after the other: a job that was cancelled may still be writing its last bytes when the next one begins.
final class SetupTurn {
    private let lock = NSLock()
    private var isTaken = false
    private func isMine() -> Bool { lock.lock(); defer { lock.unlock() }; if isTaken { return false }; isTaken = true; return true }
    func take() async throws { while !isMine() { try await Task.sleep(nanoseconds: 50_000_000) } }
    func give() { lock.lock(); isTaken = false; lock.unlock() }
}

enum SetupDisk {
    /// A folder for this user alone (0700) that is not in the backup: everything in it can be loaded again.
    @discardableResult
    static func folder(_ url: URL) -> Bool {
        guard CodeDisk.folder(url) else { return false }
        var values = URLResourceValues(), target = URL(fileURLWithPath: url.path, isDirectory: true)
        values.isExcludedFromBackup = true
        try? target.setResourceValues(values)
        return true
    }

    /// What can be written, as the Finder counts it. Not every disk knows that number.
    static func free(_ folder: URL) -> Int {
        // A new URL each time: an old one remembers the answer.
        let values = try? URL(fileURLWithPath: folder.path).resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey, .volumeAvailableCapacityKey])
        return max(Int(values?.volumeAvailableCapacityForImportantUsage ?? 0), values?.volumeAvailableCapacity ?? 0)
    }
}
