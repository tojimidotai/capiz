import Darwin
import Foundation

/// The programs that the "Code" section starts: short ones (`CodeRunner`) and omp itself (`OmpProcess`). No other file of the section may
/// use `Process()`. To compile this file alone: CodeTypes, OmpFrames, OmpSettings, and `Log` (AppPaths, or the stubs of tests/stage2/f0fix).

// MARK: - What both have in common

/// Capiz runs with umask 077. Without the small shell in front, other programs of the owner could not read new files in his project.
private func childProcess(_ program: URL, _ arguments: [String], in folder: URL, _ environment: [String: String]) -> Process {
    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/sh")
    process.arguments = ["-c", "umask 022; exec \"$@\"", "sh", program.path] + arguments
    process.currentDirectoryURL = folder
    process.environment = environment
    return process
}

/// Reads until the other side has closed. Blocks, so it needs a queue of its own.
private func readAll(_ handle: FileHandle, _ each: (Data) -> Void) {
    var buffer = [UInt8](repeating: 0, count: 256 << 10)
    while true {
        let count = read(handle.fileDescriptor, &buffer, buffer.count)
        if count > 0 { each(Data(buffer[0..<count])) } else if count == 0 || errno != EINTR { return }
    }
}

// MARK: - Short programs

/// Runs a program to its end. Its whole group ends with it: nothing that it started in the background stays.
struct CodeRunner: CodeRunning {
    func run(_ job: CodeJob) async -> CodeJobResult {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: Self.runNow(job)) }
        }
    }

    private static func runNow(_ job: CodeJob) -> CodeJobResult {
        let nothing = CodeJobResult(output: Data(), status: nil, cut: false, timedOut: false)
        guard FileManager.default.isExecutableFile(atPath: job.program.path) else { return nothing }
        let process = childProcess(job.program, job.arguments, in: job.folder, job.environment)
        let pipe = Pipe(), ended = DispatchSemaphore(value: 0), drained = DispatchSemaphore(value: 0)
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = pipe
        process.standardError = pipe
        process.terminationHandler = { _ in ended.signal() }       // before run(), so that it can't be missed
        do { try process.run() } catch { return nothing }
        // `Process` gives each program a group of its own, with the program's id as its name.
        let group = process.processIdentifier
        let output = Output(limit: max(0, job.byteLimit))
        DispatchQueue.global(qos: .userInitiated).async {
            readAll(pipe.fileHandleForReading, output.add)
            drained.signal()
        }
        let timedOut = ended.wait(timeout: .now() + job.seconds) == .timedOut
        end(group)
        if timedOut { _ = ended.wait(timeout: .now() + 3) }
        // The output stays open only if something left the group on purpose. That is not waited for.
        _ = drained.wait(timeout: .now() + 1)
        let (data, cut) = output.taken
        let status = !timedOut && process.terminationReason == .exit ? process.terminationStatus : nil
        return CodeJobResult(output: data, status: status, cut: cut, timedOut: timedOut)
    }

    /// First politely, a second later for sure. Returns when the group is gone.
    private static func end(_ group: Int32) {
        guard group > 1, group != getpgrp() else { return }
        for signal in [SIGTERM, SIGKILL] where kill(-group, signal) == 0 {
            for _ in 0..<50 where kill(-group, 0) == 0 { usleep(20_000) }
        }
    }

    /// Keeps the first bytes; the rest is read and thrown away, so that the program can go on.
    private final class Output {
        private let lock = NSLock(), limit: Int
        private var data = Data(), cut = false
        init(limit: Int) { self.limit = limit }
        func add(_ more: Data) {
            lock.lock(); defer { lock.unlock() }
            let room = limit - data.count
            data.append(more.prefix(room))
            if more.count > room { cut = true }
        }
        var taken: (Data, Bool) { lock.lock(); defer { lock.unlock() }; return (data, cut) }
    }
}

// MARK: - omp

/// Starts one omp, speaks its line protocol and ends it. Can be started again after `onExit`.
/// `stop(within:)`: the time omp gets to end by itself. If it does not, it gets the same time again, but at most 2 s, to follow SIGTERM, and
/// then it is killed. `done` and all other closures come on the main thread: at quit let the run loop go on, do not block it.
final class OmpProcess: OmpLink {
    var onFrames: (([[String: Any]]) -> Void)?
    var onReady: ((OmpReady) -> Void)?
    var onExit: ((OmpExit) -> Void)?
    var pid: Int32? { run?.process?.processIdentifier }
    var errorTail: String { errors.text }

    private typealias Reply = (Result<[String: Any], CodeError>) -> Void

    /// What belongs to one start. Main thread only, except `inbox` and `input`, which have their own locks.
    private final class Run {
        var plan: OmpStartPlan                  // up to the launch the page can change the mode
        let inbox = Inbox()
        var process: Process?                   // nil: not launched yet
        var input: Input?
        var replies: [String: Reply] = [:]
        var number = 0
        var greeted = false, ready = false, asked = false, forced = false
        var question = false                    // an extension of the project asks the owner something before omp is ready
        var problem: CodeError?                 // why Capiz itself ended it
        var children: [ChildProcess] = [], tries = 0
        var note: OmpNote?                      // what it started, for the case that it crashes
        var looks = 0                           // how often Capiz still looks for that
        var done: [() -> Void] = []
        var keep: OmpProcess?                   // while somebody waits for `done`
        init(_ plan: OmpStartPlan) { self.plan = plan }
    }

    private let shell: OmpShell
    private let readySeconds: Double
    private let errors = ErrorTail()
    private let files = DispatchQueue(label: "capiz.code.omp.files")
    private var run: Run?

    init(shell: OmpShell, readySeconds: Double = CodeLimit.readySeconds) { self.shell = shell; self.readySeconds = readySeconds }

    /// Without its input omp ends by itself.
    deinit { run?.input?.close() }

    // MARK: Start

    func start(_ plan: OmpStartPlan) {
        guard run == nil else { Log.error("code: omp was started twice"); return }
        let run = Run(plan)
        self.run = run
        errors.reset(hiding: plan.key)
        Task { prepare(run, await shell.environment()) }
    }

    private func prepare(_ run: Run, _ shell: [String: String]) {
        let plan = run.plan
        files.async {
            OmpNote.endLeft(plan)
            DispatchQueue.main.async { self.launch(run, shell) }
        }
    }

    /// Ends a start before there is a process. Not at once: `start` must have returned before `onExit` comes.
    private func refuse(_ run: Run, _ problem: CodeError) {
        run.problem = problem
        DispatchQueue.main.async { self.finish(run) }
    }

    private func launch(_ run: Run, _ shell: [String: String]) {
        guard self.run === run, !run.asked else { return }              // stopped in the meantime
        // All omps share one models.yml. So it is written here, in one step with the start and on the main thread like every other start: a start that was
        // stopped writes nothing, and nobody comes in between with another port.
        do { try OmpSettings.write(run.plan) } catch {
            return refuse(run, error as? CodeError ?? CodeError(.start_failed, detail: error.localizedDescription))
        }
        let environment = OmpSettings.environment(run.plan, shell: shell)
        let process = childProcess(run.plan.program, OmpSettings.arguments(run.plan), in: OmpSettings.neutral(run.plan), environment)
        let input = Pipe(), output = Pipe(), error = Pipe(), open = DispatchGroup()
        process.standardInput = input
        process.standardOutput = output
        process.standardError = error
        process.terminationHandler = { [weak self] _ in
            // What omp wrote last still has to be read. Something that it left running may hold the output open.
            _ = open.wait(timeout: .now() + 1)
            OmpProcess.main(after: 0) { self?.finish(run) }
        }
        do { try process.run() } catch { return refuse(run, CodeError(.start_failed, detail: error.localizedDescription)) }
        run.process = process
        run.input = Input(input.fileHandleForWriting)
        run.note = OmpNote(process.processIdentifier, run.plan)
        // Always read, also while omp is ending: it gives up when too much piles up.
        DispatchQueue(label: "capiz.code.omp.out", qos: .userInitiated).async(group: open) { [weak self] in
            var frames = OmpFrames(hiding: run.plan.key), told = false
            readAll(output.fileHandleForReading) { data in
                let more = frames.take(data)
                if !more.isEmpty && run.inbox.add(more) { DispatchQueue.main.async { self?.deliver(run) } }
                if frames.skipped > 0 && !told {        // at once: what it said there may be what everybody waits for
                    told = true
                    DispatchQueue.main.async { Log.error("code: omp wrote a line that Capiz could not read") }
                }
            }
            let skipped = frames.skipped
            if skipped > 0 { DispatchQueue.main.async { Log.error("code: omp wrote \(skipped) lines that Capiz could not read") } }
        }
        DispatchQueue(label: "capiz.code.omp.err").async(group: open) { [errors] in readAll(error.fileHandleForReading, errors.add) }
        DispatchQueue.main.asyncAfter(deadline: .now() + readySeconds) { [weak self] in self?.lateCheck(run) }
    }

    /// omp said nothing for too long. If a question to the owner is open it is him who takes the time.
    private func lateCheck(_ run: Run) {
        guard self.run === run, !run.ready, !run.asked, !run.question else { return }
        end(run, CodeError(.start_failed, detail: "oh-my-pi gave no answer for \(Int(readySeconds)) seconds."))
    }

    // MARK: Hello

    private func hello(_ run: Run) {
        guard !run.greeted else { return }
        run.greeted = true
        var state: [String: Any] = [:]
        let steps: [[String: Any]] = [
            ["type": "negotiate_protocol", "protocolVersion": 2],
            ["type": "set_event_filter", "events": NSNull(), "messageUpdates": "delta"],
            ["type": "set_subagent_subscription", "level": "progress"],
            ["type": "get_state"],
            ["type": "get_available_models"]
        ]
        func next(_ at: Int) {
            write(run, steps[at]) { [weak self] result in
                guard let self, self.run === run, !run.asked else { return }
                switch result {
                case .failure(let error): self.end(run, CodeError(.start_failed, detail: error.detail))
                case .success(let data) where at == steps.count - 1:
                    run.ready = true
                    let models = (data["models"] as? [[String: Any]] ?? []).filter { $0["provider"] as? String == "omlx" }
                    self.onReady?(OmpReady(state: state, models: models))
                case .success(let data):
                    if at == steps.count - 2 { state = data }
                    next(at + 1)
                }
            }
        }
        next(0)
    }

    // MARK: Out of omp

    private func deliver(_ run: Run) {
        look(run)
        var frames: [[String: Any]] = []
        func flush() {
            if !frames.isEmpty { onFrames?(frames); frames = [] }
        }
        for frame in run.inbox.take() where self.run === run {
            switch frame["type"] as? String {
            case "ready": hello(run)
            case "response":
                // A refused command can bring a second answer with the same id. Only the first one finds somebody who waits.
                guard let id = frame["id"] as? String, let reply = run.replies.removeValue(forKey: id) else { continue }
                flush()                         // the order stays: what came before the answer is told before it
                if frame["success"] as? Bool == true { reply(.success(frame["data"] as? [String: Any] ?? [:])) }
                else { reply(.failure(CodeError(.not_now, detail: frame["error"] as? String))) }
            case let type:
                let asks = ["select", "confirm", "input", "editor", "form"].contains(frame["method"] as? String)
                if type == "extension_ui_request" && asks && !run.ready { run.question = true }
                frames.append(frame)
            }
        }
        if self.run === run { flush() }
    }

    // MARK: Into omp

    /// An `id` that the command already has stays: the answer to a question carries the id of the question, and `prompt_result` repeats
    /// the id of its `prompt`. A refusal is `not_now` with omp's words.
    func send(_ command: [String: Any], reply: ((Result<[String: Any], CodeError>) -> Void)?) {
        // Before omp is ready it reads only answers to questions.
        let answer = command["type"] as? String == "extension_ui_response"
        guard let run, run.input != nil, !run.asked, run.problem == nil, run.ready || answer else {
            if let reply { DispatchQueue.main.async { reply(.failure(CodeError(.not_now))) } }
            return
        }
        write(run, command, reply)
    }

    private func write(_ run: Run, _ command: [String: Any], _ reply: Reply?) {
        var command = command
        run.number += 1
        let id = command["id"] as? String ?? "capiz-\(run.number)"
        command["id"] = id
        guard JSONSerialization.isValidJSONObject(command) else { reply?(.failure(CodeError(.bad_request))); return }
        if let reply { run.replies[id] = reply }
        look(run)
        run.input?.write { [command] in
            var line = (try? JSONSerialization.data(withJSONObject: command, options: .withoutEscapingSlashes)) ?? Data()
            line.append(0x0A)
            return line
        }
    }

    func rewrite(_ plan: OmpStartPlan) {
        guard let run else { return }
        guard run.process != nil else { run.plan = plan; return }       // `launch` writes it
        files.async {
            do { try OmpSettings.writeSession(plan) } catch {
                // omp would go on in the old mode while the page shows the new one, perhaps a stricter one.
                Log.error("code: the settings of a session could not be written")
                DispatchQueue.main.async { self.end(run, CodeError(.stopped_itself, detail: (error as? CodeError)?.detail)) }
            }
        }
    }

    // MARK: What it started

    /// After every sign of life a few looks at what is below omp: a command begins a moment after the frame or the answer that led to it.
    private func look(_ run: Run) {
        let goesOn = run.looks > 0
        run.looks = 3
        if !goesOn { lookSoon(run) }
    }

    private func lookSoon(_ run: Run) {
        OmpProcess.main(after: 0.5) { [weak self] in
            guard let self, self.run === run, !run.asked, let note = run.note else { return }
            self.files.async { note.look() }
            run.looks -= 1
            if run.looks > 0 { self.lookSoon(run) }
        }
    }

    // MARK: End

    func stop(within seconds: TimeInterval, done: @escaping () -> Void) {
        guard let run else { DispatchQueue.main.async(execute: done); return }
        run.asked = true
        run.keep = self
        run.done.append(done)
        guard run.process != nil else { DispatchQueue.main.async { self.finish(run) }; return }
        run.input?.close()                      // omp ends itself then, with its commands
        forget(run)
        OmpProcess.main(after: seconds) { self.force(run, grace: min(2, seconds)) }
    }

    /// On the main thread by a timer, not by the main queue: when quitting began in a block of that queue, it stands still until Capiz is gone.
    private static func main(after seconds: TimeInterval, _ step: @escaping () -> Void) {
        CFRunLoopAddTimer(CFRunLoopGetMain(), CFRunLoopTimerCreateWithHandler(nil, CFAbsoluteTimeGetCurrent() + seconds, 0, 0, 0) { _ in step() }, .commonModes)
    }

    /// Capiz ends it because something went wrong.
    private func end(_ run: Run, _ problem: CodeError) {
        guard self.run === run, run.problem == nil, !run.asked else { return }
        run.problem = problem
        run.input?.close()
        force(run, grace: 2)
    }

    /// omp did not end by itself. Its commands have groups of their own, so they are noted while omp still is their parent.
    private func force(_ run: Run, grace: TimeInterval) {
        guard self.run === run, !run.forced, let process = run.process else { return }
        run.forced = true
        run.children = ChildProcess.below(process.processIdentifier)
        process.terminate()
        OmpProcess.main(after: grace) {
            guard self.run === run, process.isRunning else { return }
            run.children += ChildProcess.below(process.processIdentifier)
            kill(process.processIdentifier, SIGKILL)
        }
    }

    /// Nothing is left behind, or omp left it on purpose.
    private func forget(_ run: Run) {
        guard let note = run.note else { return }
        run.note = nil
        files.async { note.remove() }
    }

    /// The process is gone and its output is read, or there never was a process.
    private func finish(_ run: Run) {
        guard self.run === run else { return }
        // The end is told when they are really gone: they could still write into the project.
        run.children.removeAll { !$0.kill() }
        if !run.children.isEmpty && run.tries < 50 {
            run.tries += 1
            OmpProcess.main(after: 0.02) { self.finish(run) }
            return
        }
        deliver(run)
        self.run = nil
        run.input?.close()
        let process = run.process, byItself = process?.terminationReason == .exit
        let status = process?.terminationStatus
        if run.problem != nil || (byItself && status == 0) { forget(run) }      // else it crashed: the note stays for the next start
        Log.info("code: omp ended, \(run.asked ? "asked" : "not asked"), \(byItself ? "status" : "signal") \(status.map(String.init) ?? "-")")
        let error = run.asked ? nil : run.problem ?? CodeError(run.ready ? .stopped_itself : .start_failed)
        run.replies.values.forEach { $0(.failure(error ?? CodeError(.not_now))) }
        onExit?(OmpExit(asked: run.asked, ready: run.ready, status: byItself ? status : nil, signal: byItself ? nil : status, error: error))
        run.done.forEach { $0() }
        run.keep = nil
    }
}

// MARK: - Helpers of OmpProcess

/// Frames on their way to the main thread, several at once: omp can write hundreds in a second.
private final class Inbox {
    private let lock = NSLock()
    private var frames: [[String: Any]] = []

    /// True if nobody is on the way to fetch them.
    func add(_ more: [[String: Any]]) -> Bool {
        lock.lock(); defer { lock.unlock() }
        defer { frames += more }
        return frames.isEmpty
    }

    func take() -> [[String: Any]] {
        lock.lock(); defer { lock.unlock() }
        defer { frames = [] }
        return frames
    }
}

/// The way into omp. Writing never holds up the main thread, and closing works also when omp has stopped reading.
private final class Input {
    private let handle: FileHandle
    private let queue = DispatchQueue(label: "capiz.code.omp.in", qos: .userInitiated)
    private let lock = NSLock()
    private var closing = false

    init(_ handle: FileHandle) {
        self.handle = handle
        _ = fcntl(handle.fileDescriptor, F_SETNOSIGPIPE, 1)             // a broken pipe means "omp has ended", not the end of Capiz
        _ = fcntl(handle.fileDescriptor, F_SETFL, O_NONBLOCK)
    }

    /// `line` is made on the queue: pictures can make it 50 MB long.
    func write(_ line: @escaping () -> Data) {
        queue.async { [self] in
            guard !isClosing else { return }
            line().withUnsafeBytes { bytes in
                var at = 0
                while at < bytes.count {
                    let count = Darwin.write(handle.fileDescriptor, bytes.baseAddress! + at, bytes.count - at)
                    if count > 0 { at += count; continue }
                    if errno == EINTR { continue }
                    guard errno == EAGAIN, !isClosing else { return }
                    var wait = pollfd(fd: handle.fileDescriptor, events: Int16(POLLOUT), revents: 0)
                    poll(&wait, 1, 100)
                }
            }
        }
    }

    func close() {
        lock.lock(); defer { lock.unlock() }
        guard !closing else { return }
        closing = true
        queue.async { [handle] in try? handle.close() }
    }

    private var isClosing: Bool { lock.lock(); defer { lock.unlock() }; return closing }
}

/// The last part of omp's error output, without the key.
private final class ErrorTail {
    private let lock = NSLock()
    private var data = Data(), key = ""

    func reset(hiding key: String) { lock.lock(); defer { lock.unlock() }; data = Data(); self.key = key }

    func add(_ more: Data) {
        lock.lock(); defer { lock.unlock() }
        data.append(more)
        if data.count > 4 * CodeLimit.errorTail { data = Data(data.suffix(2 * CodeLimit.errorTail)) }
    }

    var text: String {
        lock.lock(); defer { lock.unlock() }
        // The key first: the cut could leave half of it.
        let all = String(decoding: data, as: UTF8.self)
        let clean = Data((key.isEmpty ? all : all.replacingOccurrences(of: key, with: "[key]")).utf8)
        return String(decoding: clean.suffix(CodeLimit.errorTail), as: UTF8.self)
    }
}

/// A process below omp. The start time makes sure that the same number still means the same program.
private struct ChildProcess: Codable, Equatable {
    let pid: Int32, started: UInt64

    init?(_ pid: Int32) {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        guard pid > 1, proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { return nil }
        self.pid = pid
        started = info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec
    }

    /// Children, their children and so on. `without`: a program that is left out, with everything below it.
    static func below(_ parent: Int32, without program: String? = nil) -> [ChildProcess] {
        var found: [ChildProcess] = [], parents = [parent], seen: Set<Int32> = [parent]
        while let next = parents.popLast() {
            var pids = [Int32](repeating: 0, count: 4_096)
            let size = proc_listpids(UInt32(PROC_PPID_ONLY), UInt32(next), &pids, Int32(pids.count * MemoryLayout<Int32>.size))
            for pid in pids.prefix(max(0, Int(size)) / MemoryLayout<Int32>.size) where seen.insert(pid).inserted {
                guard let child = ChildProcess(pid), program == nil || path(pid) != program else { continue }
                found.append(child)
                parents.append(pid)
            }
        }
        return found
    }

    private static func path(_ pid: Int32) -> String? {
        var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        return proc_pidpath(pid, &path, UInt32(path.count)) > 0 ? String(cString: path) : nil
    }

    var isAlive: Bool { ChildProcess(pid) == self }

    /// With its whole group, if it leads one. False if it is gone already.
    func kill() -> Bool {
        guard isAlive else { return false }
        if getpgid(pid) == pid { Darwin.kill(-pid, SIGKILL) }
        Darwin.kill(pid, SIGKILL)
        return true
    }
}

/// omp ends its commands itself, but not when it crashes. So Capiz notes what is below a running omp, each with its number and its start time,
/// in `code/running/<number of omp>.json`. The next start ends what a dead omp left there: only a process that has the number and the start time
/// of the note, so it is surely the one that omp started. Everything else stays. After a normal end the note is gone.
/// omp's helper program is left out with the named services that it holds: they live on by omp's design.
/// Used only on the `files` queue of its `OmpProcess`.
private final class OmpNote {
    private struct Content: Codable { var omp: ChildProcess; var below: [ChildProcess] }
    private let omp: ChildProcess, program: String?, file: URL
    private var below: [ChildProcess] = []

    private static func folder(_ plan: OmpStartPlan) -> URL { plan.data.appendingPathComponent("running", isDirectory: true) }

    init?(_ pid: Int32, _ plan: OmpStartPlan) {
        guard let omp = ChildProcess(pid) else { return nil }
        self.omp = omp
        file = Self.folder(plan).appendingPathComponent("\(pid).json")
        let real = realpath(plan.program.path, nil)
        defer { free(real) }
        program = real.map { String(cString: $0) }
    }

    func look() {
        // Those seen before stay in the note: what a shell put into the background is no longer below omp when the shell is gone.
        let known = below.filter(\.isAlive), now = known + ChildProcess.below(omp.pid, without: program).filter { !known.contains($0) }
        guard now != below else { return }
        below = now
        guard !now.isEmpty else { return remove() }
        do {
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            try JSONEncoder().encode(Content(omp: omp, below: now)).write(to: file, options: .atomic)
        } catch { Log.error("code: what omp started could not be noted") }
    }

    func remove() { unlink(file.path) }

    /// Before a start. A note whose omp still runs belongs to another session.
    static func endLeft(_ plan: OmpStartPlan) {
        for file in (try? FileManager.default.contentsOfDirectory(at: folder(plan), includingPropertiesForKeys: nil)) ?? [] {
            let note = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Content.self, from: $0) }
            if note?.omp.isAlive == true { continue }
            var left = note?.below.filter(\.isAlive) ?? []
            if !left.isEmpty { Log.info("code: ends \(left.count) processes that a crashed omp left") }
            for _ in 0..<50 where !left.isEmpty {
                left.removeAll { !$0.kill() }
                if !left.isEmpty { usleep(20_000) }         // they could still write into the project
            }
            unlink(file.path)
        }
    }
}
