import Foundation

/// One conversation with omp, and the state machine of a request in it: starting, saving, working and waiting, stopping, wrapping, idle.
/// omp's frames become items in `CodeReducer`; this file decides when a request begins, when it is really over and what then has to
/// happen. Everything runs on the main thread. The interface is `CodeSessioning` (CodeCenter.swift).
final class CodeSession: CodeSessioning {
    struct Parts {
        var link: OmpLink
        var store: CodeStoring
        var restore: CodeRestoring
        var checks: CodeChecking
        var now: () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }
        var after: (TimeInterval, @escaping () -> Void) -> Void = CodeCenter.later
    }

    /// Everything that can make omp work: a message, a "/" command, a goal, or omp that goes on by itself.
    private final class Work {
        let n: Int, id: String, began: Int64
        let message: CodeReducer.Message?
        let command: [String: Any]
        let byItself: Bool
        var point: CodePointInfo?
        var sent = false                // omp has it
        var turned = false              // the model was asked
        var answered = false            // the answer is written; more may go on in the background
        var settled = false             // omp says that everything is quiet
        var status: String?, problem: String?
        var stopping = false, died = false
        var over = false                // it is being wrapped up, or it was called off
        var running = false             // `run` is at it
        init(_ n: Int, id: String, at: Int64, message: CodeReducer.Message? = nil, command: [String: Any] = [:], byItself: Bool = false) {
            self.n = n; self.id = id; began = at; self.message = message; self.command = command; self.byItself = byItself
        }
        var isCommand: Bool { message?.text.hasPrefix("/") == true }
    }
    private enum Omp { case none, starting, ready }
    /// omp waits for the answer. A class, because an omp that starts anew can use the same id again.
    private final class Call {
        let id: String, path: String?
        init(_ id: String, _ path: String?) { self.id = id; self.path = path }
    }

    private static let quietSeconds = 5.0
    private static let askSeconds = 10.0
    private static let filesBack = "The files were set back. The agent hears about it with your next message."
    private static let filesForward = "The newer files are back. The agent hears about it with your next message."
    private static let filesBackForOmp = "[Note from Capiz: the owner has set the files of this project to another saved state. Read them again before you change them.]"

    /// Goes with each message in plan mode. What stands in omp's system prompt (`OmpSettings.about`) is not enough there: its own rules for
    /// a plan come later. The person sees only their own words.
    static let aboutPlan = """
        [Note from Capiz, for the plan: the person who approves it does not program and reads only its beginning. Directly under the title, before every other part, write a part "## In short" with three to six short points in everyday words: what will be there afterwards, what stays as it is, and what you decided for them. No code and no names of files or styles in that part. Do not mention this note.]
        """

    private(set) var info: CodeSessionInfo
    var onEvents: (([CodeEvent]) -> Void)?
    var asks: [CodeAsk] { reducer.asks }
    var live: CodeLive { reducer.live }
    var unsaved: [CodeItem] { reducer.unfinished + [card].compactMap { $0 } }
    var busy: Bool { work != nil && info.phase != .broken }
    var request: Int? { work?.n }
    var pid: Int32? { parts.link.pid }
    var errorTail: String { parts.link.errorTail }

    private let parts: Parts
    private weak var host: CodeSessionHost?
    private var reducer: CodeReducer
    private var link: OmpLink { parts.link }
    private var store: CodeStoring { parts.store }

    private var omp = Omp.none
    private var linked = false                          // the link has a process
    private var leaving = false                         // it was told to end; what it still says does not count
    private var starts = 0                              // counts them, so that a plan that comes too late is not used
    private var plan: OmpStartPlan?
    private var fault: CodeErrorCode?                   // why there is no omp
    private var lost: CodeErrorCode?                    // why Capiz ends it, see `cut`
    private var isOwn = false                           // its oMLX is Capiz's own one
    private var isOther = false                         // another engine answers it
    private var held = false                            // the files are being set back
    private var wakers: [(CodeError?) -> Void] = [], leavers: [() -> Void] = []
    private var modeTaken: Task<Void, Never>?           // ends when omp surely has the new mode
    private var repairing: Task<Void, Never>?

    private var work: Work?
    private var more: Work?                             // omp went on by itself while its request was still being wrapped up
    private var next: CodeReducer.Message?              // waits for the wrapping to end
    private var turning = false                         // between `agent_start` and `agent_end`
    private var stale = false                           // the chosen model came to oMLX after this omp had started, so omp has to start again
    private var dated = false                           // the same because of settings, skills or servers: before the next request, see `renew`
    private var planned = false                         // plan mode was on when omp had to start again, and the new one does not know it yet
    private var calls: [Call] = []                      // of Capiz's own tool, not answered yet; the first one is looked at
    private var looking = false
    private var quietSince: Int64?                      // since then omp could not change a file
    private var frames = 0, watching = false
    private var card: CodeItem?                         // a result whose checks still run
    private var known: Set<String>?                     // omp's ids of the messages it has
    private var entryless: Int?                         // the request whose own id is still missing
    private var owesNote = false                        // the model does not know yet that the files were set back
    private var silent = false                          // a "/" command of Capiz itself: its words are not for the page

    init(_ info: CodeSessionInfo, host: CodeSessionHost, parts: Parts) {
        self.info = info; self.host = host; self.parts = parts
        let path = (try? parts.store.openProject(info.project).get().path) ?? parts.store.projects.first { $0.id == info.project }?.path
        reducer = CodeReducer(session: info.id, project: path ?? "/", stamp: String(parts.now(), radix: 36))
        if let folder = parts.store.sessionFolder(info.id) { reducer.readPlan = { Self.readPlan($0, below: folder.appendingPathComponent("omp")) } }
        _ = reducer.change { $0.phase = info.phase; $0.since = info.updated }
        // Other notices can stand behind it, for example why omp did not start.
        for item in parts.store.items(session: info.id, before: nil, limit: 10).items.reversed() {
            guard case .notice(let notice) = item.body, !owesNote else { break }
            owesNote = [Self.filesBack, Self.filesForward].contains(notice.text)
        }
        parts.link.onFrames = { [weak self] in self?.took($0) }
        parts.link.onReady = { [weak self] in self?.ready($0) }
        parts.link.onExit = { [weak self] in self?.exited($0) }
        quietSince = info.error == .was_closed ? nil : info.updated
        if info.error == .was_closed { repairing = Task { @MainActor [weak self] in await self?.repair() } }
    }

    // MARK: - What the page hears

    private func emit(_ events: [CodeEvent]) { if !events.isEmpty { onEvents?(events.merged()) } }

    /// Saves what is final and tells the page.
    private func keep(_ events: [CodeEvent]) {
        for case .item(_, let item) in events where Self.isKept(item) { store.append(item, session: info.id) }
        for (item, text) in reducer.takeOutputs() where !text.isEmpty { store.saveOutput(text, session: info.id, item: item) }
        for case .ask(let ask) in events { if let item = ask.item, let text = reducer.output(item) { store.saveOutput(text, session: info.id, item: item) } }
        for (item, found) in reducer.takePictures() { save(found, of: item) }
        emit(events)
    }

    /// Texts only when they are complete. Steps also when they begin: after a crash one can still see what was running.
    private static func isKept(_ item: CodeItem) -> Bool {
        switch item.body {
        case .thinking(let body): return body.done
        case .answer(let body): return body.done
        case .step(let body): return body.state != .writing
        default: return true
        }
    }

    func change(_ edit: (inout CodeSessionInfo) -> Void) {
        let old = info
        edit(&info)
        guard info != old else { return }
        store.save(info)
        emit([.session(info)])
    }

    private func set(_ phase: CodePhase, _ error: CodeErrorCode? = nil, _ edit: (inout CodeSessionInfo) -> Void = { _ in }) {
        let phase = held ? .restoring : phase, at = parts.now(), rests = work == nil
        emit(reducer.change { live in
            if rests && live.phase != phase { live.since = at }
            live.phase = phase
        })
        change {
            $0.phase = phase
            $0.error = error
            $0.asks = asks.count
            $0.background = isInBackground
            note(&$0)
            edit(&$0)
        }
    }

    /// How omp runs right now: who answers, and whether it goes without what the folder brings along.
    private func note(_ info: inout CodeSessionInfo) {
        info.cloud = reducer.cloud
        info.guarded = plan?.guarded == true ? true : nil
    }

    /// The answer is written, but omp is not quiet yet.
    private var isInBackground: Bool {
        guard let work, work.sent, !work.over, !work.stopping else { return false }
        return work.answered || work.byItself
    }

    /// Without a request.
    private func setResting(_ edit: (inout CodeSessionInfo) -> Void = { _ in }) {
        switch omp {
        case .ready: set(.idle, nil, edit)
        case .starting: set(.starting, nil, edit)
        case .none: set(fault == nil ? .asleep : .broken, fault, edit)
        }
    }

    // MARK: - omp comes and goes

    func warm() { if omp == .none { wake() } }

    /// "Try again". A request that never got to omp goes on from there.
    func retry() {
        guard omp == .none else { return }
        wake()
        if let work { Task { @MainActor in await run(work) } }
    }

    private func wake() {
        omp = .starting
        fault = nil
        stale = false
        starts += 1
        let start = starts
        set(.starting)
        Task { @MainActor in
            await repairing?.value
            // The last one may still be ending, and the link can only have one.
            if linked { await withCheckedContinuation { left in leavers.append { left.resume() } } }
            dated = false
            let result = await host?.startPlan(for: info.id) ?? .failure(CodeError(.start_failed))
            guard start == starts, omp == .starting else { return }
            switch result {
            case .failure(let error): failed(error)
            case .success(var plan):
                plan.mode = info.mode; plan.model = info.model; plan.thinking = info.thinking       // perhaps changed in the meantime
                self.plan = plan
                isOwn = plan.own; isOther = plan.other != nil
                linked = true
                link.start(plan)
            }
        }
    }

    /// Settings, skills, servers, rules or the word about the folder have changed, and omp reads them only when it starts. One that sleeps needs nothing.
    @MainActor func renew() { dated = omp != .none }

    /// omp only knows the models that oMLX had when it started.
    private func restart() {
        endCalls()
        omp = .none
        starts += 1
        turning = false
        plan = nil
        planned = planned || live.plan.on
        let at = parts.now()
        keep(reducer.closeAsks(.gone, at: at) + reducer.ompGone(at: at))
        if linked {
            leaving = true
            link.stop(within: 5) {}
        }
        wake()
    }

    private func failed(_ error: CodeError) {
        omp = .none
        fault = error.code
        if let why = error.detail { tellOnce(why) }
        set(.broken, fault)
        woke(error)
    }

    private func woke(_ error: CodeError?) {
        let all = wakers
        wakers = []
        all.forEach { $0(error) }
    }

    /// nil: omp is ready.
    @MainActor private func awake() async -> CodeError? {
        if omp == .ready { return nil }
        return await withCheckedContinuation { done in
            wakers.append { done.resume(returning: $0) }
            if omp == .none { wake() }
        }
    }

    private func ready(_ ready: OmpReady) {
        guard omp == .starting, !leaving else { return }
        if plan?.checkPage == true {
            link.send(["type": "set_host_tools", "tools": [Self.pageTool]]) {
                if case .failure(let error) = $0, error.detail != nil { Log.error("code: omp did not take Capiz's own tool") }
            }
        }
        learn(ready.state)
        if CodeField.int(ready.state["messageCount"]) == 0, isKnownToOmp {
            keep([reducer.notice(.warn, nil, code: .session_lost, at: parts.now())])
        }
        readEntries(for: entryless)
        guard planned else { return isThere() }
        // omp's plan mode ends with it. Until the new one has it back nobody gets to it: it would build at once.
        let start = starts
        Task { @MainActor in
            try? await turn(plan: true)
            if start == starts, omp == .starting { isThere() }
        }
    }

    private func isThere() {
        omp = .ready
        planned = false
        if work == nil { setResting() }
        woke(nil)
    }

    /// Did omp ever have something of what the page shows? Not asked again if it was said already.
    private var isKnownToOmp: Bool {
        let items = store.items(session: info.id, before: nil, limit: CodeLimit.items).items.filter { $0.gone != true }
        if case .notice(let notice)? = items.last(where: { if case .user = $0.body { return false } else { return true } })?.body, notice.code == .session_lost { return false }
        return items.contains { item in
            switch item.body {
            case .answer, .step, .thinking: return item.request > 0
            default: return false
            }
        }
    }

    /// The answer of `get_state`: plan mode, goal, context, and which conversation omp is in now ("/" commands can change it).
    private func learn(_ state: [String: Any]) {
        keep(reducer.apply(state: state))
        if let id = state["sessionId"] as? String, !id.isEmpty { store.setOmpSession(info.id, to: id) }
        change {
            if !stale, let model = state["model"] as? [String: Any], model["provider"] as? String == "omlx", let id = model["id"] as? String { $0.model = id }
            if let level = state["thinkingLevel"] as? String, codeThinkingLevels.contains(level) { $0.thinking = level }
            note(&$0)
        }
    }

    /// For what omp does not say by itself.
    private func askState() {
        Task { @MainActor in if case .success(let state) = await ask(["type": "get_state"]), omp == .ready { learn(state) } }
    }

    private func exited(_ exit: OmpExit) {
        let lost = lost
        self.lost = nil
        linked = false
        if leaving {                                        // `sleep` has seen to everything
            leaving = false
            let left = leavers
            leavers = []
            return left.forEach { $0() }
        }
        omp = .none
        turning = false
        plan = nil
        calls = []
        // `cut` after the answer, while only the checks go on: they need no omp, so nothing went wrong and it just rests.
        if lost != nil, work?.over == true, more == nil { fault = nil } else { fault = lost ?? (exit.asked ? nil : exit.error?.code ?? .stopped_itself) }
        keep(reducer.closeAsks(.gone, at: parts.now()) + reducer.ompGone(at: parts.now()))
        if let why = exit.error?.detail, !exit.ready, exit.status == nil, exit.signal == nil { tellOnce(why) }
        if let work, work.sent, !work.over {
            work.died = true
            end(work)
        } else if work?.over != true {
            set(fault == nil ? .asleep : .broken, fault)
        }
        woke(CodeError(fault ?? .not_now))
    }

    /// Capiz itself did not let omp start, so there is no output of omp that says why. Each "Try again" can end like this.
    private func tellOnce(_ why: String) {
        if case .notice(let last)? = store.items(session: info.id, before: nil, limit: 1).items.last?.body, last.text == why { return }
        keep([reducer.notice(.warn, why, at: parts.now())])
    }

    func sleep(within seconds: TimeInterval, done: @escaping () -> Void) {
        let cut = work != nil
        endCalls()
        omp = .none
        fault = nil
        starts += 1
        turning = false
        plan = nil
        let at = parts.now()
        if cut { endQuiet(at) }
        keep(reducer.closeAsks(.gone, at: at) + (cut ? reducer.finish(stopped: true, at: at) : []) + reducer.ompGone(at: at))
        work = nil; more = nil; next = nil; card = nil
        // Capiz ends in the middle of a request: the next start finds out what became of it (`repair`).
        set(.asleep, cut ? .was_closed : nil)
        woke(CodeError(.not_now))
        guard linked else { return DispatchQueue.main.async(execute: done) }
        leaving = true
        link.stop(within: seconds, done: done)
    }

    func cut(_ error: CodeErrorCode) {
        guard omp != .none, !leaving else { return }
        guard linked else { starts += 1; return failed(CodeError(error)) }      // its plan is on the way and is not used
        lost = error
        link.stop(within: 0) {}                         // it must not ask anybody anything more
    }

    func hold(_ on: Bool) {
        guard held != on else { return }
        held = on
        if on { set(.restoring) } else { setResting() }
    }

    /// Capiz was closed, or it crashed, while a request ran. Its texts so far stay, and it gets a result.
    @MainActor private func repair() async {
        let items = store.items(session: info.id, before: nil, limit: CodeLimit.items).items
        let n = items.last { $0.request > 0 && $0.gone != true }?.request ?? 0, mine = items.filter { $0.request == n }
        guard n > 0, let project, !mine.contains(where: { if case .result = $0.body { return true } else { return false } }) else {
            return change { $0.error = nil }            // omp had only been started, or everything is told already
        }
        keep(mine.compactMap { item in
            guard case .step(var step) = item.body, [.running, .waiting].contains(step.state) else { return nil }
            var item = item
            step.state = .stopped
            item.body = .step(step)
            return .item(session: info.id, item)
        })
        let at = parts.now()
        keep(reducer.reopen(n, at: at) + [reducer.notice(.warn, nil, code: .was_closed, at: at)])
        let point = await parts.restore.list(project).contains { $0.request == n }
        let files = point ? await parts.restore.changes(project, n).files : 0
        let answers = mine.compactMap { item -> String? in if case .answer(let answer) = item.body { return answer.text } else { return nil } }
        let result = CodeItem.Result(state: .stopped, summary: Self.summary(answers.last ?? ""), files: files, ms: 0, checks: [], point: point)
        keep([.item(session: info.id, CodeItem(id: reducer.newId(), request: n, at: at, body: .result(result)))])
        change { $0.last = .init(request: n, state: .stopped, files: files) }
    }

    // MARK: - A request begins

    private var project: CodeProject? {
        var project = store.projects.first { $0.id == info.project }
        if let path = try? store.openProject(info.project).get().path { project?.path = path }
        return project
    }

    @MainActor func send(_ message: CodeMessage) async throws -> String {
        guard !held else { throw CodeError(.not_now) }
        var mine = CodeReducer.Message(id: reducer.newId(), text: message.text, sent: Self.sent(message), images: message.images,
                                       point: message.point, when: message.when)
        guard let work else {
            begin(mine)
            return mine.id
        }
        guard work.over ? info.phase == .wrapping : work.sent && !work.stopping else { throw CodeError(.not_now) }
        // omp would throw a text away that comes while one of its own "/" commands works, for example tidying up.
        if work.over || work.isCommand && !work.turned {
            guard next == nil else { throw CodeError(.not_now) }
            mine.when = .after
            next = mine
            emit(reducer.wait(mine))
            return mine.id
        }
        reducer.expect(mine)
        var command = Self.prompt(mine)
        command["streamingBehavior"] = message.when == .now ? "steer" : "followUp"
        switch await ask(command) {
        case .failure(let error):
            // No answer in time is no refusal: omp has it, and shows it later or not at all (`wrap`).
            if error.detail == nil && omp == .ready && isWanted(work) { reducer.taken(mine.id, unsure: true); return mine.id }
            reducer.forget(mine.id)
            throw CodeError(.not_now, detail: error.detail)
        case .success(let answer):
            reducer.taken(mine.id)
            if answer["agentInvoked"] as? Bool == false { keep(reducer.show(mine.id, at: parts.now())) }
            return mine.id
        }
    }

    /// What omp gets: the text, and what the owner pointed at.
    private static func sent(_ message: CodeMessage) -> String {
        guard let point = message.point else { return message.text }
        let words = CodeReducer.line(point.text, 200)
        let part = "I mean this part of the page: <\(point.tag)>, selector `\(point.selector)`" + (words.isEmpty ? "" : ", text “\(words)”") + "."
        return message.text.isEmpty ? part : "\(message.text)\n\n\(part)"
    }

    private static func prompt(_ message: CodeReducer.Message) -> [String: Any] {
        var command: [String: Any] = ["type": "prompt", "message": message.sent]
        if !message.images.isEmpty { command["images"] = message.images.map { ["type": "image", "mimeType": $0.mime, "data": $0.base64] } }
        return command
    }

    private func begin(_ message: CodeReducer.Message) {
        var message = message
        if owesNote && !message.sent.hasPrefix("/") {
            message.sent = "\(Self.filesBackForOmp)\n\n\(message.sent)"
            owesNote = false
        }
        if (live.plan.on || planned) && !message.sent.hasPrefix("/") { message.sent += "\n\n" + Self.aboutPlan }
        begin(message, Self.prompt(message))
    }

    private func begin(_ message: CodeReducer.Message?, _ command: [String: Any]) {
        let at = parts.now(), work = Work(store.nextRequest(project: info.project), id: reducer.newId("r"), at: at, message: message, command: command)
        self.work = work
        quietSince = nil
        emit(reducer.wait(nil) + reducer.change { $0.queue = [] })
        keep(reducer.begin(work.n, message, at: at))
        let name = work.isCommand ? "" : Self.name(message?.text ?? "")
        if omp == .ready { set(.saving) } else if omp == .none { wake() }
        change {
            $0.updated = at
            if $0.name.isEmpty { $0.name = name }
        }
        Task { @MainActor in await run(work) }
    }

    /// Up to the moment when omp gets it. If omp does not start, the request waits for `retry`.
    @MainActor private func run(_ work: Work) async {
        guard !work.running else { return }
        work.running = true
        defer { work.running = false }
        guard await awake() == nil, await goesOn(work) else { return }
        if work.point == nil, let project {
            set(.saving)
            let info = await parts.restore.before(project, work.n, self.info.id, text: CodeReducer.line(work.message?.text ?? live.goal?.objective ?? "", 200))
            work.point = info
            copiesChanged()
            guard await goesOn(work) else { return }                    // stopped while the copy was made
            // "None on this disk" is true for every request, so it is said once.
            if let error = info.error, error != .copies_none || self.info.last == nil { keep([reducer.notice(.warn, nil, code: error, at: parts.now())]) }
        }
        // Another engine lets go of a model after a pause, and can take it back with less room. omp would go on sending as much as before.
        // The oMLX app can have ended, and omp would send the key and the text to whoever is at its port now.
        var isRight = true, isLooking = true
        if omp == .ready, isWanted(work), let plan, !plan.own {
            if plan.other != nil { set(.starting) } else {              // the model, and that can take a while. The app mostly takes only an instant
                parts.after(0.5) { [weak self] in if isLooking, let self, self.omp == .ready, self.isWanted(work) { self.set(.starting) } }
            }
            isRight = await host?.isRight(plan) ?? true
            isLooking = false
        }
        while let mode = modeTaken { await mode.value; if modeTaken == mode { modeTaken = nil } }
        // omp takes nothing while it tidies up, or while it goes on by itself just now.
        while (live.tidying || turning) && isWanted(work) { await pause(0.2) }
        // omp may have ended in the meantime. Then "Try again" has already come, or it will.
        if omp == .none { return }
        // Once more if something changes while it starts.
        while !isRight || dated, omp == .ready, isWanted(work) {
            isRight = true
            restart()
            guard await awake() == nil else { return }
        }
        guard await awake() == nil, await goesOn(work) else { return }
        work.sent = true
        set(.working)
        var command = work.command
        command["id"] = work.id
        link.send(command) { [weak self] in self?.accepted(work, $0) }
        watch()
    }

    private func isWanted(_ work: Work) -> Bool { self.work === work && !work.over }

    /// Before omp has it. If it was stopped it is called off here.
    @MainActor private func goesOn(_ work: Work) async -> Bool {
        if self.work === work && work.over { await callOff(work) }
        return isWanted(work)
    }

    private func accepted(_ work: Work, _ answer: Result<[String: Any], CodeError>) {
        guard isWanted(work) else { return }
        switch answer {
        case .failure(let error):
            // Without words it is the end of omp, and `exited` comes next.
            guard error.code == .not_now, let words = error.detail else { return }
            work.status = "error"
            work.problem = words
            work.settled = true
            follow()
        case .success(let data):
            guard data["agentInvoked"] as? Bool == false else { return }
            // No model is needed. What the command does can still follow (tidying up).
            parts.after(0.3) { [weak self] in
                guard let self, self.isWanted(work), !work.turned, self.asks.isEmpty else { return }
                work.settled = true
                self.follow()
            }
        }
    }

    /// Stopped before omp had it: as if it had not been sent. The owner gets his text back.
    @MainActor private func callOff(_ work: Work) async {
        await drop(work)
        guard self.work === work else { return }
        store.giveBack(request: work.n, project: info.project)
        if work.message?.sent.hasPrefix(Self.filesBackForOmp) == true { owesNote = true }
        keep(reducer.detach(gone: true))
        self.work = nil
        setResting()
    }

    /// Its copy is not needed.
    @MainActor private func drop(_ work: Work) async {
        guard work.point != nil, let project else { return }
        await parts.restore.drop(project, work.n)
        copiesChanged()
    }

    private func copiesChanged() { emit([.restore(project: info.project)]) }

    // MARK: - While it runs

    private func took(_ batch: [[String: Any]]) {
        guard omp != .none, !leaving else { return }
        frames += 1
        let at = parts.now()
        var events: [CodeEvent] = []
        for frame in batch {
            if frame["type"] as? String == "agent_start" { events += began(at) }
            if !(silent && frame["type"] as? String == "command_output") { events += reducer.take(frame, at: at) }
            look(at: frame)
            noteRest(at)
        }
        keep(events)
        follow()
    }

    /// While omp waits for the owner, or after the answer, only he changes files. "Go back" leaves those alone. omp's frames take a moment,
    /// so the times are cut a little; `exact`: omp will only hear of it after this.
    private func noteRest(_ at: Int64, exact: Bool = false) {
        let isIdle = !turning && (work.map { $0.over || $0.answered } ?? true)
        if (isIdle || !asks.isEmpty) && reducer.rests {
            quietSince = quietSince ?? at + 100
        } else {
            endQuiet(exact ? at : at - 1_000)
        }
    }

    /// The copy of the request learns of it at once: Capiz can end, or the session can be deleted, before there is a list of changes.
    private func endQuiet(_ end: Int64) {
        guard let since = quietSince else { return }
        quietSince = nil
        if since < end, let n = work?.n ?? info.last?.request, let project { parts.restore.addFree(project, n, since...end) }
    }

    /// The time that is not over yet, for the list that is made now. For the next list it begins here.
    private func takeQuiet() -> [ClosedRange<Int64>] {
        guard let since = quietSince else { return [] }
        let at = parts.now()
        quietSince = max(since, at)
        return since < at ? [since...at] : []
    }

    /// The model is asked. Without a request omp goes on by itself (a goal, a loop, a command that ended): that belongs to the last one.
    private func began(_ at: Int64) -> [CodeEvent] {
        turning = true
        var events: [CodeEvent] = []
        if work == nil {
            work = Work(info.last?.request ?? 0, id: reducer.newId("r"), at: at, byItself: true)
            work?.sent = true
            events = reducer.reopen(work?.n ?? 0, at: at)
        } else if let work, work.over, more == nil {
            more = Work(work.n, id: reducer.newId("r"), at: at, byItself: true)
            more?.sent = true
        }
        if let work = more ?? work, work.sent {
            work.turned = true
            work.settled = false
        }
        return events
    }

    /// What a frame means for the request.
    private func look(at frame: [String: Any]) {
        let work = more ?? self.work
        switch frame["type"] as? String {
        case "agent_end": turning = false
        case "session_settled":
            turning = false
            // Before the model was asked it can only be the end of something older.
            if work?.turned == true { work?.settled = true }
        case "prompt_result":
            guard let work, work.sent else { return }
            if frame["id"] as? String == work.id {
                work.answered = true
                work.status = frame["status"] as? String
                work.problem = (frame["error"] as? [String: Any])?["message"] as? String
            }
            if frame["sessionSettled"] as? Bool == true { work.settled = true; turning = false }
        case "session_info_update":
            if let id = frame["sessionId"] as? String, !id.isEmpty { store.setOmpSession(info.id, to: id) }
            if work?.isCommand == true, let title = frame["title"] as? String, !title.isEmpty { change { $0.name = String(title.prefix(CodeLimit.name)) } }
        case "thinking_level_changed":
            if let level = frame["thinkingLevel"] as? String, codeThinkingLevels.contains(level) { change { $0.thinking = level } }
        case "model_changed": askState()                                        // to which one it does not say
        case "auto_compaction_end", "manual_compaction_end": if reducer.isMeasuring { askState() }
        case "host_tool_call": called(frame)
        case "host_tool_cancel":
            if let call = calls.first(where: { $0.id == frame["targetId"] as? String }) { reply(call, Self.calledOff) }
        case "available_commands_update": emit([.commands(session: info.id)])
        case "extension_ui_request" where frame["method"] as? String == "open_url":
            if let url = URL(string: frame["url"] as? String ?? ""), ["http", "https"].contains(url.scheme?.lowercased()) { host?.openLink(url) }
        default: break
        }
    }

    /// Working, waiting for the owner, or over.
    private func follow() {
        guard let work, work.sent, !work.over else {
            change { $0.asks = asks.count; note(&$0) }
            return
        }
        if work.settled && !reducer.live.tidying { return end(work) }
        set(work.stopping ? .stopping : asks.isEmpty ? .working : .waiting)
        watch()
    }

    /// Is everything quiet although omp has not said so? A web server that the agent started is no reason to wait.
    private func watch() {
        guard !watching else { return }
        watching = true
        let seen = frames
        parts.after(Self.quietSeconds) { [weak self] in
            guard let self else { return }
            self.watching = false
            guard let work = self.work, work.sent, !work.over else { return }
            guard seen == self.frames, self.looksQuiet else { return self.watch() }
            Task { @MainActor in if await !self.settle(work) { self.watch() } }
        }
    }

    /// Asks omp whether it is quiet.
    @MainActor private func settle(_ work: Work) async -> Bool {
        let seen = frames
        guard case .success(let state) = await ask(["type": "get_state"]), isWanted(work), seen == frames, looksQuiet else { return false }
        let goesOn = live.loop || live.goal?.state == .active
        guard state["isSettled"] as? Bool == true || work.answered && !goesOn else { return false }
        work.settled = true
        follow()
        return true
    }

    private var looksQuiet: Bool {
        !turning && asks.isEmpty && !live.tidying && live.retry == nil && !live.helpers.contains { $0.state == .working }
            && !reducer.unfinished.contains { if case .step = $0.body { return true } else { return false } }
    }

    // MARK: - Stop

    @MainActor func stop() async -> [CodeWaiting] {
        guard let work else { return [] }
        let later = next.flatMap { withdraw($0.id) }.map { [$0] } ?? []
        guard !work.over else { return later }
        guard work.sent else {
            work.over = true
            if info.phase == .saving && work.point == nil { set(.stopping) } else { await callOff(work) }       // else `run` calls it off
            return work.message.map { [Self.waiting($0, .now)] } ?? []
        }
        guard !work.stopping else { return later }
        work.stopping = true
        reducer.stopping = true
        keep(reducer.closeAsks(.stopped, at: parts.now()))
        noteRest(parts.now(), exact: true)
        set(.stopping)
        parts.after(CodeLimit.stopSeconds) { [weak self] in
            guard let self, self.isWanted(work) else { return }
            Log.info("code: omp did not stop in time and is ended")
            self.link.stop(within: 5) {}
        }
        let answer = (try? await ask(["type": "abort_and_restore_queue"]).get()) ?? [:]
        endCalls()
        var back: [CodeWaiting] = []
        for (key, when) in [("steering", CodeWhen.now), ("followUp", .after)] {
            for entry in answer[key] as? [[String: Any]] ?? [] { back.append(reducer.takeBack(entry["text"] as? String ?? "", when)) }
        }
        // If nothing was going on just then, omp has no end to report.
        parts.after(1) { [weak self] in
            guard let self, self.isWanted(work) else { return }
            Task { @MainActor in _ = await self.settle(work) }
        }
        return back + later
    }

    private static func waiting(_ message: CodeReducer.Message, _ when: CodeWhen) -> CodeWaiting {
        CodeWaiting(text: message.text, images: message.images.isEmpty ? nil : message.images, when: when)
    }

    /// The message that waits for the end of the wrapping.
    private func withdraw(_ id: String) -> CodeWaiting? {
        guard let message = next, message.id == id else { return nil }
        next = nil
        emit(reducer.wait(nil))
        return Self.waiting(message, .after)
    }

    @MainActor func unqueue(_ id: String) async -> CodeWaiting? {
        if let mine = withdraw(id) { return mine }
        guard let queued = live.queue.first(where: { $0.id == id }), let message = reducer.message(id) else { return nil }
        let answer = await ask(["type": "remove_queued_message", "message": message.sent, "queue": queued.when == .now ? "steering" : "followUp"])
        guard (try? answer.get())?["removed"] as? Bool == true else { return nil }      // the agent has it already
        reducer.forget(id)
        return Self.waiting(message, queued.when)
    }

    // MARK: - It is over

    private func end(_ work: Work) {
        work.over = true
        // Whatever is still open: nobody would hear the answer.
        for ask in asks { if let frame = reducer.frame(of: ask.id) { link.send(["type": "extension_ui_response", "id": frame.id, "cancelled": true], reply: nil) } }
        let at = parts.now(), stopped = work.stopping || work.died
        keep(reducer.closeAsks(stopped ? .stopped : .gone, at: at) + reducer.finish(stopped: stopped, at: at))
        noteRest(at)
        set(.wrapping)
        Task { @MainActor in await wrap(work, ended: at) }
    }

    @MainActor private func wrap(_ work: Work, ended: Int64) async {
        if omp == .ready {
            // omp only pauses a loop then, and the next message would be the one that it says again and again.
            if reducer.loopPaused { _ = await ask(["type": "prompt", "message": "/loop off"]) }
            if case .success(let state) = await ask(["type": "get_state"]) { learn(state) }
            await withCheckedContinuation { done in readEntries(for: work.byItself ? entryless : work.n) { done.resume() } }
        } else if !work.byItself {
            entryless = work.n
        }
        guard self.work === work else { return }
        // omp has nothing more to say about these, and `stop` has its answer by now: they go back to the composer.
        let unread = reducer.takeUnread(all: work.stopping || work.died)
        if !unread.isEmpty { emit([.draft(session: info.id, text: unread.map(\.text).filter { !$0.isEmpty }.joined(separator: "\n\n"), images: unread.flatMap(\.images))]) }
        let copied = work.byItself ? lastResult?.result.point == true : work.point?.error == nil && work.point != nil
        var made = CodeChanges(changes: [], files: 0, notCovered: [], more: false)
        if copied, work.n > 0, let project { made = await parts.restore.after(project, work.n, free: takeQuiet()); copiesChanged() }
        guard self.work === work else { return }
        // A command that needed no model and changed nothing leaves nothing behind.
        if !work.turned && work.status != "error" && !work.died && made.changes.isEmpty {
            await drop(work)
            guard self.work === work else { return }
            store.giveBack(request: work.n, project: info.project)
            entryless = nil
            keep(reducer.detach())
            return rest()
        }
        guard work.n > 0 else { return rest() }
        let state = outcome(work)
        if state == .error {
            let words = work.problem ?? reducer.lastError
            // What omp itself refused is no error of the model; then only its words are shown.
            keep([reducer.notice(.error, words, code: work.turned || words == nil ? code(words) : nil, at: parts.now())])
        } else if state == .completed && reducer.lastEnd == "length" {
            keep([reducer.notice(.warn, nil, code: .too_long, at: parts.now())])
        }
        await showResult(work, state, made, ended: ended, point: copied)
    }

    private func outcome(_ work: Work) -> CodeEnd {
        if work.stopping || work.died { return .stopped }
        let last = work.turned ? reducer.lastEnd : nil
        if last == "error" || work.status == "error" { return .error }
        return last == "aborted" || work.status == "aborted" ? .stopped : .completed
    }

    /// Why the model gave an error, as far as oMLX says it with its number.
    private func code(_ words: String?) -> CodeErrorCode {
        let words = (words ?? "").lowercased()
        switch words.prefix(while: \.isNumber) {
        case "401" where isOther: return .needs_key         // whatever is stored: that is the key of oMLX, and nobody else gets it
        case "403" where isOther: return .model_error       // Ollama and Jan say so for other reasons than a key
        case "401", "403": return isOwn ? .omlx_off : store.hasKey ? .bad_key : .needs_key      // nobody can type the key of Capiz's own one
        case "404": return .no_model
        case "409", "503": return .busy
        case "507": return .no_memory
        default: return words.contains("econnrefused") || words.contains("unable to connect") || words.contains("connection error") ? .omlx_off : .model_error
        }
    }

    @MainActor private func showResult(_ work: Work, _ state: CodeEnd, _ made: CodeChanges, ended: Int64, point: Bool) async {
        let changes = made.changes
        let old = work.byItself ? lastResult : nil              // the same request goes on, so its card is made anew
        let ms = (old?.result.ms ?? 0) + Int(max(0, ended - work.began))
        var result = CodeItem.Result(state: state, summary: Self.summary(reducer.lastAnswer), files: made.files, ms: ms, checks: [], point: point)
        if let project { result.checks = await parts.checks.plan(project, changes) }
        guard self.work === work else { return }
        var item = CodeItem(id: old?.item.id ?? reducer.newId(), request: work.n, at: old?.item.at ?? parts.now(), body: .result(result))
        let wanted = store.prefs.checksAuto && state != .stopped
        for i in result.checks.indices { result.checks[i].state = wanted && !result.checks[i].onClick ? .running : .skipped }
        item.body = .result(result)
        card = item
        emit([.item(session: info.id, item)])
        for i in result.checks.indices where result.checks[i].state == .running {
            // Whoever sends the next request does not want to wait for these.
            guard next == nil, let project else { result.checks[i].state = .skipped; continue }
            result.checks[i] = await parts.checks.run(result.checks[i].id, project, changes)
            guard self.work === work else { return }
            item.body = .result(result)
            card = item
            emit([.check(session: info.id, request: work.n, result.checks[i])])
        }
        item.body = .result(result)
        card = nil
        keep([.item(session: info.id, item)])
        rest {
            $0.last = Self.last(work.n, result)
            if $0.name.isEmpty { $0.name = Self.name(Self.withoutCommand(work.message?.text ?? "")) }
        }
    }

    private static func last(_ n: Int, _ result: CodeItem.Result) -> CodeSessionInfo.Last {
        func count(_ state: CodeCheck.State) -> Int { result.checks.filter { $0.state == state && !($0.onClick && state == .skipped) }.count }
        return .init(request: n, state: result.state, files: result.files, ok: count(.ok), look: count(.look), skipped: count(.skipped))
    }

    /// The request is done with. What waits comes next.
    private func rest(_ edit: (inout CodeSessionInfo) -> Void = { _ in }) {
        work = nil
        let at = parts.now()
        func done(_ info: inout CodeSessionInfo) { edit(&info); info.updated = at }
        if let more, omp == .ready {
            self.more = nil
            work = more
            change(done)
            keep(reducer.reopen(more.n, at: more.began))
            return follow()
        }
        more = nil
        if stale && omp == .ready { restart() }
        if let next {
            self.next = nil
            change(done)
            return begin(next)
        }
        setResting(done)
    }

    /// The newest result that still counts.
    private var lastResult: (item: CodeItem, result: CodeItem.Result)? {
        for item in store.items(session: info.id, before: nil, limit: CodeLimit.items).items.reversed() where item.gone != true {
            if case .result(let result) = item.body { return (item, result) }
        }
        return nil
    }

    /// The first paragraph of the answer.
    private static func summary(_ answer: String) -> String {
        let text = answer.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n\n")[0]
        return text.count > 600 ? text.prefix(599) + "…" : text
    }

    /// "/goal Write a page" is called "Write a page".
    private static func withoutCommand(_ text: String) -> String {
        guard text.hasPrefix("/"), let space = text.firstIndex(where: \.isWhitespace) else { return text }
        return String(text[space...])
    }

    /// The first words of the first request.
    private static func name(_ text: String) -> String {
        let line = CodeReducer.line(text, 1_000)
        guard line.count > 50 else { return line }
        let short = line.prefix(50)
        return (short.lastIndex(of: " ").map { short[..<$0] } ?? short) + "…"
    }

    /// omp's id of the message that began request `n`: the first one that was not there before. Messages sent later come after it.
    private func readEntries(for n: Int?, done: @escaping () -> Void = {}) {
        entryless = n
        Task { @MainActor in
            defer { done() }
            guard let answer = try? await ask(["type": "get_branch_messages"]).get(), let messages = answer["messages"] as? [[String: Any]] else { return }
            let ids = messages.compactMap { $0["entryId"] as? String }
            if let n, entryless == n, let known, let entry = ids.first(where: { !known.contains($0) }), let project {
                parts.restore.setEntry(project, n, entry)
                entryless = nil
            }
            known = Set(ids).union(known ?? [])
        }
    }

    // MARK: - What the agent saw

    /// Big pictures take a moment, so this is not done on the main thread. The step says how many there are when they are there.
    private func save(_ found: [CodeReducer.Picture], of item: CodeItem) {
        guard let folder = pictures else { return }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            var n = 0
            for picture in found {
                guard let data = Self.data(of: picture), let kind = Self.kind(of: data), CodeDisk.folder(folder),
                      CodeDisk.write(data: data, to: folder.appendingPathComponent("\(item.id)-\(n).\(kind)")) else { continue }
                n += 1
            }
            if n > 0 { DispatchQueue.main.async { self?.show(n, of: item) } }
        }
    }

    private func show(_ pictures: Int, of item: CodeItem) {
        // It may have changed since then, for example because the files were set back.
        var item = store.items(session: info.id, before: nil, limit: CodeLimit.items).items.last { $0.id == item.id } ?? item
        guard case .step(var step) = item.body, store.sessionFolder(info.id) != nil else { return }
        step.pictures = pictures
        item.body = .step(step)
        keep([.item(session: info.id, item)])
    }

    /// The first one of a step has the number 0.
    func picture(_ item: String, _ n: Int) -> CodeImage? {
        guard CodeField.id.accepts(item), (0..<CodeLimit.images).contains(n), let folder = pictures else { return nil }
        for kind in Self.kinds.keys.sorted() {
            if let data = CodeDisk.read(folder.appendingPathComponent("\(item)-\(n).\(kind)"), limit: CodeLimit.imageBytes), let mime = Self.kind(of: data).flatMap({ Self.kinds[$0] }) {
                return CodeImage(mime: mime, base64: data.base64EncodedString())
            }
        }
        return nil
    }

    /// In the session's own folder, so they go with it.
    private var pictures: URL? { store.sessionFolder(info.id)?.appendingPathComponent("pictures", isDirectory: true) }
    private static let kinds = ["gif": "image/gif", "jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"]

    /// What the bytes themselves say; names and words of omp do not count. nil: no picture that the page can show.
    private static func kind(of data: Data) -> String? {
        let head = [UInt8](data.prefix(12))
        if head.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { return "png" }
        if head.starts(with: [0xFF, 0xD8, 0xFF]) { return "jpg" }
        if head.starts(with: Array("GIF87a".utf8)) || head.starts(with: Array("GIF89a".utf8)) { return "gif" }
        return head.starts(with: Array("RIFF".utf8)) && head.dropFirst(8).elementsEqual("WEBP".utf8) ? "webp" : nil
    }

    /// nil: there is nothing, or it is too big.
    private static func data(of picture: CodeReducer.Picture) -> Data? {
        switch picture {
        case .data(let text):
            guard text.utf8.count <= (CodeLimit.imageBytes + 2) / 3 * 4, let data = Data(base64Encoded: text), data.count <= CodeLimit.imageBytes else { return nil }
            return data
        case .file(let path):
            // A file of the owner: it is only read and stays as it is, `CodeDisk.read` would change who may read it.
            guard path.hasPrefix("/"), !path.utf8.contains(0) else { return nil }
            let fd = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
            guard fd >= 0 else { return nil }
            let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
            var about = stat()
            guard fstat(fd, &about) == 0, (about.st_mode & S_IFMT) == S_IFREG, about.st_size <= CodeLimit.imageBytes else { return nil }
            return try? file.read(upToCount: CodeLimit.imageBytes)
        }
    }

    // MARK: - Capiz's own tool

    /// How the agent can look at a page while it works. `OmpSettings` lets it run without a question: it only looks.
    private static let pageTool: [String: Any] = [
        "name": CodeReducer.pageTool, "label": "Look at the page", "loadMode": "essential",
        "description": "Opens a page of this project out of sight and tells what is wrong with it: files that are missing, script errors, and whether it fits a phone. "
            + "Use it after you have written or changed a page. It changes nothing and needs no server.",
        "parameters": [
            "type": "object", "additionalProperties": false,
            "properties": ["path": ["type": "string", "description": "The page, as a path inside the project, for example index.html. Without it: the page that the person has open, else index.html."]]
        ] as [String: Any]
    ]
    private static let calledOff = CodeToolAnswer(text: "The look at the page was called off.", isError: true)

    private func called(_ frame: [String: Any]) {
        guard let id = frame["id"] as? String else { return }
        let call = Call(id, (frame["arguments"] as? [String: Any])?["path"] as? String)
        calls.append(call)
        guard frame["toolName"] as? String == CodeReducer.pageTool, plan?.checkPage == true else {
            return reply(call, CodeToolAnswer(text: "Capiz has no such tool.", isError: true))
        }
        lookNext()
    }

    /// One page at a time. A look that was called off goes on to its end, and only then comes the next one.
    private func lookNext() {
        guard !looking, let call = calls.first else { return }
        looking = true
        Task { @MainActor in
            let answer = await host?.checkPage(call.path, for: info.id) ?? Self.calledOff
            looking = false
            reply(call, answer)
            lookNext()
        }
    }

    /// Exactly one answer for each call: who comes too late does not find it any more.
    private func reply(_ call: Call, _ answer: CodeToolAnswer) {
        guard let at = calls.firstIndex(where: { $0 === call }) else { return }
        calls.remove(at: at)
        var command: [String: Any] = ["type": "host_tool_result", "id": call.id,
                                      "result": ["content": [["type": "text", "text": CodeReducer.cut(answer.text, CodeLimit.text).text]]]]
        if answer.isError { command["isError"] = true }
        link.send(command, reply: nil)
    }

    private func endCalls() { for call in calls { reply(call, Self.calledOff) } }

    // MARK: - Smaller things that omp does

    /// The first answer, or a failure after some seconds, so that nothing hangs when omp does.
    @MainActor private func ask(_ command: [String: Any], within seconds: TimeInterval = CodeSession.askSeconds) async -> Result<[String: Any], CodeError> {
        await withCheckedContinuation { waiting in
            var open = true
            func close(_ answer: Result<[String: Any], CodeError>) {
                guard open else { return }
                open = false
                waiting.resume(returning: answer)
            }
            link.send(command) { close($0) }
            parts.after(seconds) { close(.failure(CodeError(.not_now))) }
        }
    }

    /// The same for something that the owner asked for.
    @MainActor private func demand(_ command: [String: Any]) async throws -> [String: Any] {
        switch await ask(command) {
        case .success(let answer): return answer
        case .failure(let error): throw CodeError(.not_now, detail: error.detail)
        }
    }

    @MainActor private func pause(_ seconds: TimeInterval) async {
        await withCheckedContinuation { done in parts.after(seconds) { done.resume() } }
    }

    @MainActor private func needOmp() async throws {
        guard !held else { throw CodeError(.not_now) }
        if let error = await awake() { throw error }
    }

    /// For what asks the model without being a request: here too the oMLX app has to be at omp's port still, see `run`.
    @MainActor private func needModel() async throws {
        try await needOmp()
        // What omp is just doing goes on with the older settings.
        if dated, work == nil, reducer.asideId == nil, !live.tidying {
            restart()
            try await needOmp()
        }
        guard let plan, !plan.own, plan.other == nil, await host?.isRight(plan) == false else { return }
        guard work == nil else { throw CodeError(.omlx_off) }           // a new start would end the request that runs
        if omp == .ready { restart() }
        try await needOmp()
    }

    @MainActor func answer(_ id: String, _ reply: CodeReply) async throws {
        guard let ask = asks.first(where: { $0.id == id }), let frame = reducer.frame(of: id) else { throw CodeError(.ask_gone) }
        var command: [String: Any] = ["type": "extension_ui_response", "id": frame.id]
        var refused = false
        switch reply {
        case .value(let value):
            // omp takes only its own words, exactly.
            let option = ask.options?.first { $0.value == value }
            guard ask.options == nil || option != nil else { throw CodeError(.bad_request) }
            command["value"] = value
            refused = option?.tone == .deny
        case .yes(let yes): command["confirmed"] = yes
        case .form(let data): command["data"] = data
        case .cancel:
            command["cancelled"] = true
            refused = true
        }
        let at = parts.now()
        keep(reducer.answered(id, refused: refused, at: at))
        noteRest(at, exact: true)
        link.send(command, reply: nil)
        follow()
    }

    @MainActor func set(mode: CodeMode) async throws {
        guard !held else { throw CodeError(.not_now) }
        change { $0.mode = mode }
        guard var plan, omp != .none else { return }
        plan.mode = mode
        self.plan = plan
        link.rewrite(plan)
        // omp does not say when it has read the file. Until then no new request is sent (`run`).
        let taken = Task { @MainActor in await pause(CodeLimit.modeSeconds) }
        modeTaken = taken
        await taken.value
    }

    @MainActor func set(model: String, thinking: String?) async throws {
        guard omp != .none else { return change { $0.model = model; $0.thinking = thinking ?? $0.thinking } }
        try await needOmp()
        // While another provider answers, `info.model` is still the owner's choice: choosing it once more is the way back.
        if model != info.model || reducer.cloud != nil {
            if plan?.models.contains(where: { $0.id == model }) == false {
                change { $0.model = model; $0.thinking = thinking ?? $0.thinking }
                stale = true
                if work == nil { restart() }                // else after the request
                return
            }
            _ = try await demand(["type": "set_model", "provider": "omlx", "modelId": model])
            stale = false
            change { $0.model = model }
        }
        if let thinking, thinking != info.thinking {
            // omp may take another level, and says so while it answers.
            let old = info.thinking
            change { $0.thinking = thinking }
            if case .failure = await ask(["type": "set_thinking_level", "level": thinking]) { change { $0.thinking = old } }
        }
        guard var plan else { return }
        plan.model = info.model; plan.thinking = info.thinking
        self.plan = plan
        link.rewrite(plan)                              // for helpers that start later
    }

    @MainActor func set(plan on: Bool) async throws {
        guard work == nil else { throw CodeError(.not_now) }
        try await needOmp()
        guard work == nil else { throw CodeError(.not_now) }
        guard live.plan.on != on else { return }
        try await turn(plan: on)
    }

    @MainActor private func turn(plan on: Bool) async throws {
        silent = true
        defer { silent = false }
        _ = try await demand(["type": "prompt", "message": on ? "/plan on" : "/plan off"])
        learn(try await demand(["type": "get_state"]))
    }

    @MainActor func goal(_ step: CodeGoalStep) async throws {
        switch step {
        case .create(let objective, let budget):
            guard work == nil, !held else { throw CodeError(.not_now) }
            var command: [String: Any] = ["type": "goal", "op": "create", "objective": objective]
            command["token_budget"] = budget
            begin(CodeReducer.Message(id: reducer.newId(), text: objective, sent: objective), command)
        case .resume:
            guard work == nil, !held else { throw CodeError(.not_now) }
            begin(nil, ["type": "goal", "op": "resume"])
        case .pause, .drop:
            try await needOmp()
            _ = try await demand(["type": "goal", "op": step == .pause ? "pause" : "drop"])
        }
    }

    /// True: it has begun. How it goes on shows in `live.tidying`; it can take a minute.
    @MainActor func compact() async throws -> Bool {
        guard work == nil else { throw CodeError(.not_now) }
        try await needModel()
        guard work == nil, !live.tidying else { throw CodeError(.not_now) }
        link.send(["type": "compact"]) { [weak self] answer in
            guard let self, self.omp == .ready else { return }
            if case .failure(let error) = answer, let words = error.detail { self.keep([self.reducer.notice(.info, words, at: self.parts.now())]) }
            self.askState()
        }
        return true
    }

    @MainActor func aside(_ question: String) async throws -> String {
        try await needModel()
        guard reducer.asideId == nil else { throw CodeError(.not_now) }
        let id = reducer.startAside()
        do { _ = try await demand(["type": "btw", "question": question, "inject": false]) } catch {
            reducer.dropAside()
            throw error
        }
        return id
    }

    @MainActor func stopAside() async {
        guard let id = reducer.asideId else { return }
        if let record = reducer.asideRecord { _ = await ask(["type": "btw_cancel", "recordId": record]) }
        if reducer.asideId == id { emit(reducer.closeAside()) }
    }

    @MainActor func helper(_ id: String, tell text: String?) async throws -> Bool {
        guard omp == .ready, let name = reducer.helper(id) else { throw CodeError(.not_now) }
        if let text {
            _ = try await demand(["type": "steer_subagent", "subagentId": name, "message": text])
            return true
        }
        return try await demand(["type": "cancel_subagent", "subagentId": name])["cancelled"] as? Bool == true
    }

    @MainActor func commands() async throws -> [CodeCommand] {
        try await needOmp()
        let list = try await demand(["type": "get_available_commands"])["commands"] as? [[String: Any]] ?? []
        return list.compactMap(Self.command)
    }

    private static func command(_ entry: [String: Any]) -> CodeCommand? {
        guard let name = entry["name"] as? String, !name.isEmpty else { return nil }
        let from: CodeCommand.From
        switch entry["source"] as? String {
        case "builtin": from = .omp
        case "skill": from = .skill
        case "file": from = .project
        case let source?: from = source.hasPrefix("mcp") ? .mcp : .other
        case nil: from = .other
        }
        let subs = (entry["subcommands"] as? [[String: Any]] ?? []).compactMap { sub in
            (sub["name"] as? String).map { CodeCommand.Sub(name: $0, about: sub["description"] as? String) }
        }
        return CodeCommand(name: name, about: entry["description"] as? String, hint: (entry["input"] as? [String: Any])?["hint"] as? String,
                           from: from, subs: subs.isEmpty ? nil : subs)
    }

    /// Checks of the last request, on a click. omp is not needed.
    @MainActor func check(_ ids: [String]?) async throws -> [CodeCheck] {
        guard work == nil, !held, let (item, result) = lastResult, let project else { throw CodeError(.not_now) }
        var now = result
        let changes = await parts.restore.changes(project, item.request).changes
        for i in now.checks.indices where ids?.contains(now.checks[i].id) ?? !now.checks[i].onClick {
            now.checks[i].state = .running
            emit([.check(session: info.id, request: item.request, now.checks[i])])
            now.checks[i] = await parts.checks.run(now.checks[i].id, project, changes)
            emit([.check(session: info.id, request: item.request, now.checks[i])])
        }
        // The next request may have begun meanwhile; then this card is not the last one any more, but still true.
        var changed = item
        changed.body = .result(now)
        keep([.item(session: info.id, changed)])
        if info.last?.request == item.request { change { $0.last = Self.last(item.request, now) } }
        return now.checks
    }

    // MARK: - The files went back

    @MainActor func wentBack(to request: Int?, entry: String?) async {
        await repairing?.value
        guard let request else { return tellFiles(Self.filesForward) }
        let gone = itemsSince(request)
        keep(gone.map { item in
            var item = item
            item.gone = true
            return .item(session: info.id, item)
        })
        // A result that no longer counts is no news either.
        change { $0.last = nil }
        let text = gone.lazy.compactMap { item -> String? in
            if item.request == request, case .user(let user) = item.body { return user.text } else { return nil }
        }.first
        if let text, !text.isEmpty { emit([.draft(session: info.id, text: text)]) }
        if let entry, await navigate(to: entry) { return }
        tellFiles(Self.filesBack)
    }

    /// A line for the owner now, and one for the model with the next message.
    @MainActor private func tellFiles(_ text: String) {
        owesNote = true
        reducer.leave()
        keep([reducer.notice(.info, text, at: parts.now())])
    }

    /// Everything from the first item of `request` on, oldest first.
    private func itemsSince(_ request: Int) -> [CodeItem] {
        var found: [CodeItem] = [], before: String?
        while true {
            let page = store.items(session: info.id, before: before, limit: CodeLimit.items)
            for item in page.items.reversed() where item.gone != true {
                if item.request > 0 && item.request < request { return found.reversed() }
                found.append(item)
            }
            guard page.older, let first = page.items.first else { return found.reversed() }
            before = first.id
        }
    }

    /// The model then really does not see the later part any more.
    @MainActor private func navigate(to entry: String) async -> Bool {
        if await awake() != nil {
            // Only the files matter to the owner right now, not why omp does not start.
            fault = nil
            setResting()
            return false
        }
        guard case .success(let answer) = await ask(["type": "navigate_tree", "entryId": entry]), answer["cancelled"] as? Bool == false else { return false }
        if case .success(let state) = await ask(["type": "get_state"]) { learn(state) }
        return true
    }

    // MARK: - The file of a plan

    /// omp says where it is; it is only read if it really lies in the session's own folder.
    static func readPlan(_ file: String, below folder: URL) -> CodeAsk.Plan? {
        guard file.hasPrefix("/"), let path = realpath(file, nil), let root = realpath(folder.path, nil) else { return nil }
        defer { free(path); free(root) }
        let real = String(cString: path)
        guard real.hasPrefix(String(cString: root) + "/"), let data = CodeDisk.read(URL(fileURLWithPath: real), limit: CodeLimit.plan + 1) else { return nil }
        let cut = data.count > CodeLimit.plan
        return .init(text: String(decoding: data.prefix(CodeLimit.plan), as: UTF8.self), cut: cut)
    }
}
