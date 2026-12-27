import Darwin
import Foundation

/// Runs Capiz's own oMLX, a child of this Capiz: only at 127.0.0.1, on a port and with two keys that are new in each run of Capiz, and when somebody
/// else took the port. The main key opens its administration and never leaves this file; Chat and omp get the other one, by the seat. oMLX reads both
/// from `settings.json` (0600) while it starts, and as soon as it has proven itself that file is gone: every program of the owner could read it, omp
/// too. They stand nowhere else: not in the arguments, not in the environment, not in the log.
///
/// Nobody gets the seat before it is proven: the process that Capiz started answers, nobody else listens on its port, and it refuses a question
/// without a key. With a broken `settings.json` oMLX would go on without one.
///
/// It ends with Capiz: by `endNow` at quit; by the small shell in front, which waits for the end of a pipe, when Capiz crashes; and what is left all
/// the same is ended at the next start, by its number and its start time (`run.json`). Main thread only, like the other parts.
final class EngineProcess: EngineRunning {
    /// Only tests wait less.
    struct Times { var health = SetupLimit.healthSeconds, stop = SetupLimit.stopSeconds, quiet = 600.0, answer = 5.0 }

    private(set) var seat: OmlxSeat?
    private(set) var isBroken = false
    private(set) var turn = 0
    var onChange: (() -> Void)?

    /// The number of a process and when it began: the same number alone can be another program by now.
    private struct Life: Codable {
        let pid: Int32, started: UInt64
        var isAlive: Bool { OmlxClient.started(pid) == started }
        /// With its group, in which the shell in front still waits when the engine itself is gone. While it does, macOS gives the number to nobody else.
        func kill() {
            guard pid > 1, pid != getpgrp() else { return }
            Darwin.kill(-pid, SIGKILL)
            if isAlive { Darwin.kill(pid, SIGKILL) }
        }
    }
    private final class Run {
        let process: Process, pipe: Pipe, life: Life
        var isAsked = false                     // Capiz ends it
        var since: TimeInterval?                // when it had proven itself
        init(_ process: Process, _ pipe: Pipe, _ life: Life) { (self.process, self.pipe, self.life) = (process, pipe, life) }
    }
    private typealias Start = Task<Result<OmlxSeat, SetupError>, Never>

    private let folder: URL, base: URL, home: URL, temp: URL, models: URL, note: URL, settingsFile: URL
    private let install: EngineInstalling, times: Times
    private var mainKey = EngineProcess.random(), key = EngineProcess.random()
    private var port = 0
    private var run: Run?
    private var starting: Start?
    private var ending: Task<Void, Never>?      // a start waits for it
    private var falls = 0                       // how often in a row it ended by itself or did not start
    private var isOver = false                  // Capiz ends: nothing is started any more

    init(data: URL, install: EngineInstalling, models: URL, times: Times = Times()) {
        folder = data.appendingPathComponent("engine.noindex", isDirectory: true)
        base = folder.appendingPathComponent("base", isDirectory: true)
        home = folder.appendingPathComponent("home", isDirectory: true)
        temp = folder.appendingPathComponent("tmp", isDirectory: true)
        note = folder.appendingPathComponent("run.json")
        settingsFile = base.appendingPathComponent("settings.json")
        (self.models, self.install, self.times) = (models, install, times)
        // Also if nobody starts the engine now: one that is left can hold many GB, and what a crash left has words of chats.
        ending = Task { @MainActor in _ = await EngineProcess.aside { self.sweep() }; ending = nil }
    }

    // MARK: - Start

    @MainActor func start(fresh: Bool) async -> Result<OmlxSeat, SetupError> {
        if fresh { await renew() }
        while let ending { await ending.value }
        if let run, seat != nil, !run.life.isAlive { ended(run.process) }           // the news of its end is still on the way
        if let seat { return .success(seat) }
        if let starting { return await starting.value }
        if isOver || isBroken { return .failure(SetupError(.start_failed)) }
        return await begin(again: false).value
    }

    /// A person wants it to run: one that hangs is ended, and what went wrong before does not count any more. `SetupCenter` lets only one at a time do this.
    @MainActor private func renew() async {
        let end = now() + times.answer
        while starting != nil, now() < end { await EngineProcess.pause(0.1) }
        var hangs = starting != nil
        if !hangs, let run, let seat {
            hangs = await health(run) == nil
            // It answers, but another program listens on the same port number too, so nobody asks it anything. The next start takes another port.
            if !hangs { hangs = await !EngineProcess.aside { OmlxClient.holds(seat) } }
        }
        if hangs { Log.info("engine: it can't be asked and is started again"); await stop() }
        falls = 0
        tell(seat, broken: false)
    }

    /// `again`: it ended by itself, so it is tried as often as the limit allows.
    @discardableResult private func begin(again: Bool) -> Start {
        let task = Start { @MainActor in
            while true {
                let result = await launch()
                var isBad = false
                if case .failure(let error) = result, !Task.isCancelled, !isOver {
                    if error.code == .start_failed { falls += 1 }
                    if error.code == .start_failed, again, falls <= SetupLimit.restarts { continue }
                    isBad = falls > SetupLimit.restarts || error.code == .bad_file
                }
                starting = nil                  // first: who hears the news may ask for a start
                if case .success(let seat) = result { tell(seat, broken: false) } else if isBad { tell(nil, broken: true) }
                return result
            }
        }
        starting = task
        return task
    }

    @MainActor private func launch() async -> Result<OmlxSeat, SetupError> {
        let program: URL
        switch await install.program() {
        case .failure(let error): return .failure(error)
        case .success(let url): program = url
        }
        for _ in 0..<3 {
            if isOver || Task.isCancelled { return .failure(SetupError(.not_now)) }
            let wanted = port
            guard let free = await EngineProcess.aside({ self.prepare(wanted) }) else { break }
            port = free
            if wanted != 0, free != wanted {
                // Somebody else has the port. He may get what is meant for the engine, so whoever knows the old key has to hear it now and not when the
                // new one runs, and to the engine that key is worth nothing any more.
                Log.info("engine: another program took its port")
                (mainKey, key) = (EngineProcess.random(), EngineProcess.random())
                turn += 1
                onChange?()
            }
            if isOver || Task.isCancelled { return .failure(SetupError(.not_now)) }
            guard let run = spawn(program) else { break }
            let began = now()
            if await prove(run), run.life.isAlive, !Task.isCancelled, !isOver {
                run.since = now()
                Log.info("engine: runs, after \(String(format: "%.1f", now() - began)) s")
                return .success(OmlxSeat(pid: run.life.pid, started: run.life.started, port: port, key: key))
            }
            await end(run)
            // Somebody else has the port by now: then again with another one. Else it is the engine's own fault.
            if Task.isCancelled || isOver { return .failure(SetupError(.not_now)) }
            if EngineProcess.freePort(port) == port { break }
        }
        Log.error("engine: it did not start")
        return .failure(SetupError(.start_failed))
    }

    /// Before each start. Gives the port; nil: it can't be started.
    private func prepare(_ wanted: Int) -> Int? {
        sweep() && [folder, base, home, temp, models].allSatisfy(CodeDisk.folder) ? EngineProcess.freePort(wanted) : nil
    }

    /// Nothing of an older one is left, neither a process nor a file: it would be trusted, and a program could have put something there.
    private func sweep() -> Bool {
        guard isOurs else { return false }
        if let left = left() {
            Log.info("engine: ends the one that a crashed Capiz left")
            left.kill()
            for _ in 0..<250 where left.isAlive { usleep(20_000) }
            if left.isAlive { return false }
        }
        unlink(note.path)
        clean()
        return true
    }

    /// A link in the place of the folder leads to something of somebody else: nothing in it is ended or deleted.
    private var isOurs: Bool { var info = stat(); return lstat(folder.path, &info) != 0 || (info.st_mode & S_IFMT) == S_IFDIR }

    /// The one that a crashed Capiz left, if it still runs. It is never used again.
    private func left() -> Life? {
        CodeDisk.read(note, limit: 4_096).flatMap { try? JSONDecoder().decode(Life.self, from: $0) }.flatMap { $0.isAlive ? $0 : nil }
    }

    /// The shell becomes the engine (`exec`), so the number stays the same. Before that it leaves a small part of itself behind, which reads the pipe to
    /// Capiz until it is closed, by a crash of Capiz at the latest, and then ends the engine.
    private static let watch = #"exec 3<&0 </dev/null; ( cat <&3 >/dev/null 2>&1; exec 3<&-; kill -TERM $$; n=0; while [ $n -lt 10 ] && kill -0 $$; do sleep 1; n=$((n+1)); done; kill -0 $$ && kill -KILL $$ ) >/dev/null 2>&1 & exec "$0" "$@" 3<&-"#

    private func spawn(_ program: URL) -> Run? {
        let process = Process(), pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", EngineProcess.watch, program.path, "serve", "--headless", "--base-path", base.path]
        process.environment = environment
        process.currentDirectoryURL = URL(fileURLWithPath: "/")     // Python would load any .py file that lies in its working folder
        process.standardInput = pipe
        process.standardOutput = FileHandle.nullDevice      // all of it stands in its own log, until it ends
        process.standardError = FileHandle.nullDevice
        process.terminationHandler = { [weak self] process in DispatchQueue.main.async { self?.ended(process) } }     // before `run`, so that it can't be missed
        guard CodeDisk.write(settings, to: settingsFile), (try? process.run()) != nil else { unlink(settingsFile.path); return nil }
        let pid = process.processIdentifier
        let run = Run(process, pipe, Life(pid: pid, started: OmlxClient.started(pid) ?? 0))
        self.run = run
        if !CodeDisk.write(run.life, to: note) { Log.error("engine: its number could not be noted") }
        return run
    }

    /// Everything that it gets, nothing of Capiz's own environment. HOME: else it writes into the `~/.omlx` of the owner's own oMLX.
    private var environment: [String: String] {
        ["HOME": home.path, "TMPDIR": temp.path, "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "LANG": "en_US.UTF-8", "PYTHONSAFEPATH": "1",
         "OMLX_BASE_PATH": base.path, "OMLX_HOST": "127.0.0.1", "OMLX_PORT": "\(port)", "OMLX_HEADLESS": "1",
         "HF_HOME": home.appendingPathComponent("hf").path, "MODELSCOPE_CACHE": home.appendingPathComponent("ms").path,
         "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "HF_HUB_DISABLE_TELEMETRY": "1", "MallocSpaceEfficient": "1"]
    }

    /// Complete, or oMLX fills in the rest by itself and asks the network for the name of this Mac.
    private var settings: [String: Any] {
        ["version": "1.0",
         "server": ["host": "127.0.0.1", "port": port, "cors_origins": [String](), "server_aliases": ["127.0.0.1"], "gpu_keep_warm_interval": 0] as [String: Any],
         "model": ["model_dirs": [models.path]],
         "huggingface": ["hf_cache_enabled": false],
         "auth": ["api_key": mainKey, "secret_key": EngineProcess.random(), "skip_api_key_verification": false, "allow_unauthenticated_inference": false,
                  "sub_keys": [["key": key, "name": "capiz", "created_at": ""]]] as [String: Any],
         "memory": ["memory_guard_tier": "balanced"],
         "scheduler": ["max_concurrent_requests": 2],
         "cache": ["enabled": true, "hot_cache_only": true,         // on the disk it would outlive a temporary chat
                   "hot_cache_max_size": SetupLimit.cache(Int(ProcessInfo.processInfo.physicalMemory >> 30))] as [String: Any],
         "idle_timeout": ["idle_timeout_seconds": SetupLimit.unloadSeconds],
         "usage": ["usage_history": false],
         "mcp": ["expose_tools": false]]
    }

    /// It answers, it alone holds the port, and it wants a key. In this order: the key goes out only after all the rest. However it ends, oMLX has read
    /// its settings by then (a reload does not read them again), and the file with the keys goes.
    @MainActor private func prove(_ run: Run) async -> Bool {
        defer { unlink(settingsFile.path) }
        let end = now() + times.health, port = port
        while true {
            guard run.life.isAlive, !Task.isCancelled, !isOver, now() < end else { return false }
            if await health(run) == 200 { break }
            await EngineProcess.pause(0.1)
        }
        let seat = OmlxSeat(pid: run.life.pid, started: run.life.started, port: port, key: key)
        func holds() async -> Bool { await EngineProcess.aside { OmlxClient.holds(seat) } }
        guard await holds() else { Log.error("engine: another program listens on its port"); return false }
        guard await ask("/v1/models")?.status == 401 else { Log.error("engine: it does not ask for a key"); return false }
        guard await holds(), await ask("/v1/models", key: key)?.status == 200 else { Log.error("engine: it does not take its key"); return false }
        return true
    }

    /// What it says without a key. nil: nothing, or another process answers.
    private func health(_ run: Run) async -> Int? {
        guard let answer = await ask("/health", seconds: times.answer), let body = (try? JSONSerialization.jsonObject(with: answer.body)) as? [String: Any],
              CodeField.int(body["pid"]) == Int(run.life.pid) else { return nil }
        return answer.status
    }

    // MARK: - While it runs

    @MainActor func reload() async -> Bool {
        guard let seat, await EngineProcess.aside({ OmlxClient.holds(seat) }) else { return false }
        return await ask("/admin/api/reload", key: mainKey, post: true, seconds: 60)?.status == 200
    }

    /// It ended, and Capiz did not want that. While it starts `prove` sees it by itself.
    private func ended(_ process: Process) {
        guard let run, run.process === process, !run.isAsked, !isOver, let since = run.since else { return }
        run.life.kill()
        self.run = nil
        if now() - since >= times.quiet { falls = 0 }
        falls += 1
        Log.error("engine: it ended by itself, \(falls) in a row")
        if falls <= SetupLimit.restarts { begin(again: true); return tell(nil) }
        ending = Task { @MainActor in await EngineProcess.aside { self.clean(); unlink(self.note.path) }; ending = nil }
        tell(nil, broken: true)
    }

    private func tell(_ next: OmlxSeat?, broken: Bool? = nil) {
        let old = (seat, isBroken)
        (seat, isBroken) = (next, broken ?? isBroken)
        if isBroken, !old.1 { turn += 1 }       // nobody holds its port now, and it does not come back by itself
        if old != (seat, isBroken) { onChange?() }
    }

    // MARK: - End

    @MainActor func stop() async {
        if ending == nil, starting != nil || run != nil {
            let start = starting
            start?.cancel()
            ending = Task { @MainActor in
                _ = await start?.value              // it ends its process itself
                if let run { await end(run) }
                ending = nil
            }
            tell(nil)
        }
        await ending?.value
    }

    /// Politely, and after a while for sure. Not with `Task.sleep`: that does not wait in a task that was cancelled.
    @MainActor private func end(_ run: Run) async {
        run.isAsked = true
        kill(run.life.pid, SIGTERM)
        var end = now() + times.stop
        while run.life.isAlive, now() < end { await EngineProcess.pause(0.05) }
        run.life.kill()
        end = now() + 5
        while run.life.isAlive, now() < end { await EngineProcess.pause(0.02) }
        let isGone = !run.life.isAlive
        await EngineProcess.aside { self.clean(); if isGone { unlink(self.note.path) } }
        if self.run === run { self.run = nil }
    }

    /// Without the main queue, which can stand still while Capiz quits (see `OmpProcess`).
    func endNow(within seconds: TimeInterval) {
        isOver = true
        starting?.cancel()
        guard let run else { return clean() }
        run.isAsked = true
        seat = nil
        let end = now() + seconds
        func wait(_ until: TimeInterval) {
            while run.life.isAlive, now() < until { if !RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.02)) { usleep(10_000) } }
        }
        kill(run.life.pid, SIGTERM)
        wait(end - min(1, seconds / 3))
        run.life.kill()
        wait(end)
        clean()
        if !run.life.isAlive { unlink(note.path); self.run = nil }
        Log.info("engine: \(run.life.isAlive ? "did not end with Capiz" : "ended with Capiz")")
    }

    /// All that it ever writes: its log, pictures on their way, what it noted about models.
    private func clean() {
        for url in [base, home, temp] where isOurs {
            do { try FileManager.default.removeItem(at: url) } catch CocoaError.fileNoSuchFile {} catch { Log.error("engine: \(url.lastPathComponent) could not be deleted") }
        }
    }

    // MARK: - Small helpers

    private func now() -> TimeInterval { ProcessInfo.processInfo.systemUptime }

    private func ask(_ path: String, key: String? = nil, post: Bool = false, seconds: Double = 5) async -> CodeWeb.Answer? {
        guard let url = URL(string: "http://127.0.0.1:\(port)\(path)") else { return nil }
        var request = URLRequest(url: url)
        if post { request.httpMethod = "POST"; request.httpBody = Data("{}".utf8); request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        if let key { request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization") }
        return try? await CodeWeb.ask(request, seconds: seconds, local: true).get()
    }

    private static func aside<T>(_ work: @escaping () -> T) async -> T {
        await withCheckedContinuation { done in DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: work()) } }
    }
    private static func pause(_ seconds: Double) async {
        await withCheckedContinuation { done in DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { done.resume() } }
    }

    /// 32 bytes as 64 letters, from the system's generator (`arc4random_buf`), which is made for secrets.
    private static func random() -> String { (0..<32).map { _ in String(format: "%02x", UInt8.random(in: .min ... .max)) }.joined() }

    /// A free port of this Mac, found by holding it for a moment; nobody listens on it here. `wanted`: this one, if it is still free. Never 8000: that
    /// is the place of the owner's own oMLX.
    private static func freePort(_ wanted: Int) -> Int? {
        for ask in [wanted] + Array(repeating: 0, count: 20) {
            let fd = socket(AF_INET, SOCK_STREAM, 0)
            guard fd >= 0 else { return nil }
            defer { close(fd) }
            var on: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &on, 4)            // as the engine does: old connections of the last one do not count
            var address = sockaddr_in(), size = socklen_t(MemoryLayout<sockaddr_in>.size)
            (address.sin_len, address.sin_family) = (UInt8(size), sa_family_t(AF_INET))
            (address.sin_port, address.sin_addr.s_addr) = (in_port_t(ask).bigEndian, inet_addr("127.0.0.1"))
            let isBound = withUnsafeMutablePointer(to: &address) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, size) == 0 && getsockname(fd, $0, &size) == 0 }
            }
            let port = Int(in_port_t(bigEndian: address.sin_port))
            if isBound, port != 8000, OmlxClient.listeners(on: port).isEmpty { return port }
        }
        return nil
    }
}
