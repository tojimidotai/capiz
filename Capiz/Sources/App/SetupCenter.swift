import Foundation

/// The set-up on this Mac: what is here, whose oMLX or which other engine answers, and the one job that gets what is missing. It decides the order of the parts, waits for
/// the connection, asks for space, starts Capiz's own oMLX for whoever needs it, and says which model new chats and sessions use afterwards.
/// `SetupBridge` checks what the page sends before it gets here. Everything runs on the main thread. What throws throws a `SetupError`.
///
/// `<data>/setup.json` holds the choice, the unfinished job, and which models Chat and Code used with the oMLX app. Without it Capiz behaves as if none of
/// this existed. A job for Chat or Code always ends with Capiz's own oMLX. While an oMLX app or another engine answers, that one stays in use until the job can
/// change over. Another engine has its own file (`SetupOther`): an older Capiz would not know the word and throw setup.json away, with the unfinished job.
final class SetupCenter: OmlxOwn {
    /// The model of new chats, or of new sessions of Code. "": none yet.
    struct Pref { var get: () -> String; var set: (String) -> Void }

    struct Parts {
        var data: URL
        var engine: EngineInstalling
        var process: EngineRunning
        var models: ModelStoring
        var omp: OmpInstalling
        var ompSize: Int
        var omlx: OmlxFinding
        var other: SetupOther
        /// The oMLX app is installed or runs. A copy inside Capiz's data folder is not it.
        var appThere: () -> Bool
        var memory: Int                                 // GB
        var system: String                              // "27.2"
        var space: () -> Int
        /// An answer is being written or an omp works. A question that waits for this set-up does not count: it would wait for itself.
        var busy: () -> Bool
        /// An omp does not work, but its plan, goal or loop would end with it. Changing to another oMLX and removing ends every omp, so there this counts too.
        var tied: () -> Bool
        var chat: Pref, code: Pref
        var ask: @MainActor (CodeQuestion) async -> Bool
        /// Another oMLX answers from now on, or the same one at another port: every omp still knows the old port and its key.
        var switched: () -> Void
        /// Something changed: waiting questions of Chat look again.
        var chatWaits: () -> Void
        var push: ([String: Any]) -> Void
    }

    private let parts: Parts
    private let engine: EngineInstalling, process: EngineRunning, models: ModelStoring, omp: OmpInstalling, omlx: OmlxFinding, another: SetupOther

    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    var after: (TimeInterval, @escaping () -> Void) -> Void = SetupCenter.later
    /// Knows when the connection is back.
    var road = FetchRoad.mac
    /// Seconds between two looks at what others do: omp, an answer, a model that is being loaded.
    var beat = 0.25

    private struct Kept: Codable, Equatable { var use: SetupUse?; var job: SetupJob?; var before: SetupState.Uses?; var picked: Bool?; var other: Bool? }
    /// What the owner chose: own, app, another engine, or nothing yet.
    private var use: SetupUse? { didSet { if use != oldValue, [use, oldValue].contains(where: { $0 == .own || $0 == .other }) { parts.switched() } } }
    private var wasOther = false                        // the other engine was in use, and Capiz's own oMLX is not complete yet
    private var before: SetupState.Uses?                // the models of Chat and Code with the app, for the way back. `another` keeps its own
    // The last part can wait for an omp for hours: that needs nobody awake.
    private var job: SetupJob? { didSet { awake = job.map { [.running, .checking].contains($0.state) && $0.at != .start } == true ? awake ?? Awake() : nil } }
    private var task: Task<Void, Never>?                // of the job, also of one that was stopped and still writes its last bytes
    private var round = 0                               // a job that was stopped may not change anything any more
    private var again = false                           // the job gets the engine although one is here
    private var picked = false                          // the page named the model of the job, so it is used even if the one before works
    private var bare = false                            // the job began without an engine or without any model
    private var checked = false                         // the folder of models was looked at in this run, see `ModelStoring.check`
    private var unseen = false                          // a new model lies in the folder, and the running engine has not looked yet
    private var renewed = false                         // another engine was unpacked than the one that runs
    private var opened = false                          // the last part: the engine may be asked although the job is not over
    private var tries = 0                               // in a row without a connection
    private var marks: [(at: TimeInterval, got: Int)] = []
    private var starting: Task<Result<OmlxSeat, SetupError>, Never>?
    private var shut = false                            // the engine is being stopped or removed: nobody may start it now
    private var seen = 0                                // how the engine was when somebody last looked, see `engineChanged`
    private var turn = 0                                // of its port and key, see `EngineRunning.turn`
    private var looked: (at: TimeInterval, app: Bool, free: Int)?
    private var waiting = false, told: SetupState?, lastPush: TimeInterval = -1

    /// While something is loaded macOS must not slow Capiz down, and the Mac stays awake.
    private var awake: Awake?
    private final class Awake {
        private let activity = ProcessInfo.processInfo.beginActivity(options: .userInitiated, reason: "Capiz gets what Chat and Code need")
        deinit { ProcessInfo.processInfo.endActivity(activity) }
    }

    init(_ parts: Parts) {
        self.parts = parts
        (engine, process, models, omp, omlx, another) = (parts.engine, parts.process, parts.models, parts.omp, parts.omlx, parts.other)
        if let data = CodeDisk.read(file, limit: 64 << 10), let kept = try? JSONDecoder().decode(Kept.self, from: data) {
            // `other` is never written here: an older Capiz does not know the word and would throw the whole file away, with the unfinished job.
            (use, before) = (kept.use == .own || kept.use == .app ? kept.use : nil, kept.before)
            wasOther = isChosen && kept.other == true
            // Capiz was closed in the middle of it. Nothing goes on by itself. A model that is no longer in the list can't be got.
            if var old = kept.job, !old.parts.isEmpty, old.model.map({ model($0) != nil }) ?? (old.goal == .engine) {
                (old.state, old.error, old.left) = (.stopped, nil, nil)
                job = counted(old, got: old.at == .omp ? old.got : has(old.at, old))
                picked = kept.picked == true
            }
        }
        // A choice in setup.json wins: an older Capiz may have written it, and that one knows nothing of the other file.
        if use == nil, another.isOn { use = .other } else if another.isOn { another.rest(nil) }
        another.own = { [weak process] in process?.seat?.port }
        another.onChange = { [weak self] in self?.changed() }
        // Every omp still knows the port, and who listens there now is not the one that the owner took.
        another.onGone = { [weak self] in
            guard let self, self.use == .other else { return }
            self.parts.switched()
            self.findAgain()
        }
        // A part of a model that no job names stays: it can be the right weights of one that somebody changed (`ModelStoring.check`), and the page Models
        // shows it with its size and can remove it. A part of the engine is shown nowhere.
        if job?.parts.contains(.engine) != true, engine.partBytes > 0 { engine.dropPart() }
        (seen, turn) = (look(), process.turn)
        process.onChange = { [weak self] in self?.engineChanged() }
    }

    /// A timer that also fires while a menu is open or a window is being resized.
    static func later(_ seconds: TimeInterval, _ block: @escaping () -> Void) {
        RunLoop.main.add(Timer(timeInterval: seconds, repeats: false) { _ in block() }, forMode: .common)
    }

    // MARK: - What is kept

    private var file: URL { parts.data.appendingPathComponent("setup.json") }

    private func save() {
        let kept = Kept(use: use == .other ? nil : use, job: job, before: before, picked: job != nil && picked ? true : nil, other: wasOther ? true : nil)
        if kept == Kept() { unlink(file.path) } else if !CodeDisk.write(kept, to: file) { Log.error("setup: setup.json could not be written") }
    }

    // MARK: - For OmlxClient

    var isChosen: Bool { use == .own }
    var other: OmlxOther? { use == .other ? another : nil }
    /// Also `SetupState.coming`. Once the engine and a model are here, only the job that began without them makes anybody wait, and only while it works.
    var isComing: Bool { isChosen && !opened && job != nil && (isBare || bare && works) }
    private var isBare: Bool { engine.installed == nil || bestHere() == nil }
    var seat: OmlxSeat? { process.seat }
    func name(of model: String) -> String? { self.model(model)?.name }

    /// Everybody who asks at the same time gets the same start. If it did not start for the job, only a person tries again.
    @MainActor func ready() async -> OmlxSeat? {
        guard isChosen, !isComing, !shut, engine.installed != nil, process.seat != nil || job?.error != .start_failed else { return nil }
        return try? await engineWork(.start).get()
    }

    /// `fresh`: a person wants it to run, see `EngineRunning.start`.
    private enum EngineStep { case start, fresh, reload, restart }

    /// One after the other. Who only wants it to run joins what is going on already.
    @MainActor private func engineWork(_ step: EngineStep) async -> Result<OmlxSeat, SetupError> {
        if step == .start, let starting { return await starting.value }
        let last = starting
        let mine = Task { @MainActor [process] () -> Result<OmlxSeat, SetupError> in
            _ = await last?.value
            let isOff = process.seat == nil
            if step == .reload || (isOff || step == .restart) && (!checked || unseen), await isSpoiled(), isOff { return .failure(SetupError(.bad_file)) }
            // The owner may have gone back to the app meanwhile.
            guard isChosen || changesOver, step != .start || !shut else { return .failure(SetupError(.not_now)) }
            let isNew = step == .restart || process.seat == nil
            if isNew || step == .reload { unseen = false }      // before it looks: a model that comes from now on is new to it
            if step == .reload, await process.reload(), let seat = process.seat { return .success(seat) }
            if step == .reload || step == .restart { await process.stop() }
            let result = await process.start(fresh: step != .start)
            if isNew { renewed = false }
            return result
        }
        starting = mine
        let result = await mine.value
        if starting == mine { starting = nil; seen = look() }
        if case .failure(let error) = result { Log.info("setup: oMLX does not run, \(error.code.rawValue)") }
        changed()
        return result
    }

    /// Looks through the folder of models before oMLX does. A model that somebody changed is shown as a download that failed: "Try again" gets what is wrong
    /// with it. True: none is left.
    @MainActor private func isSpoiled() async -> Bool {
        checked = true
        let bad = await models.check()
        guard let id = [parts.chat.get(), parts.code.get()].first(where: bad.contains) ?? bad.first else { return false }
        if job == nil {
            let goal: SetupGoal = parts.chat.get() == id ? .chat : parts.code.get() == id ? .code : .model
            let next = SetupJob(goal: goal, parts: [.model, .start], at: .model, state: .failed, model: id, error: .bad_file)
            job = counted(next, got: has(.model, next))
            ended()
        }
        return isBare
    }

    private func look() -> Int { process.seat != nil ? 1 : process.isBroken ? 2 : 0 }

    /// It came or went by itself. After a crash `EngineProcess` starts it again, so only what comes out of that is told: it is back, or it has given up.
    private func engineChanged() {
        if process.turn != turn {
            turn = process.turn
            if isChosen { parts.switched() }
        }
        changed()
        let now = look()
        guard now != seen, starting == nil, !shut else { return }
        seen = now
        guard isChosen, !isComing, now != 0 else { return }
        findAgain()                                     // `EngineProcess` does not start it by this when it has just given up
    }

    /// Chat and Code hear by it that oMLX is another one now, that its set-up began, or that it was given up.
    private func findAgain() { Task { @MainActor [omlx] in _ = await omlx.find(port: nil) } }

    // MARK: - The state

    private func model(_ id: String) -> SetupModel? { models.catalog.first { $0.id == id } }

    /// GB of memory: from where a model fits, from where it only fits when little else is open, and what is named as needed. Calculated with oMLX's
    /// own formulas for 32,000 tokens; "fits" leaves 8 GB or more for the rest of the Mac. Three are "slow" where the formula is kinder: Qwen3.8 27B at 32 GB
    /// has nothing to spare; Inkling 2 Mini has little there, and others ran out of memory with it; Qwen4 has nothing to spare at 48 GB, and at 36 GB oMLX
    /// leaves a part of it on the disk.
    private static let memory: [String: (yes: Int, slow: Int, needs: Int)] = [
        "Qwen3.5-2B-4bit": (16, 8, 8), "Qwen3-4B-Instruct-2507-4bit": (16, 16, 16), "Qwen3.5-4B-MLX-4bit": (16, 8, 8), "Qwen3-VL-4B-Instruct-MLX-4bit": (16, 16, 16),
        "gemma-4-E2B-it-oQ4e-mtp": (16, 8, 8), "Qwen2.5-Coder-7B-Instruct-4bit": (16, 16, 16), "gemma-4-E4B-it-oQ4e-mtp": (16, 16, 16),
        "Qwen3-VL-8B-Instruct-4bit": (24, 18, 24), "Qwen3.5-9B-MLX-4bit": (16, 16, 16), "gemma-4-12B-it-oQ4e-mtp": (24, 16, 24), "gpt-oss-20b-MXFP4-Q8": (24, 24, 24),
        "Qwen3.6-27B-MLX-4bit": (32, 32, 32), "Inkling-2-Mini-oQ4e-mtp": (36, 32, 36), "gemma-4-26B-A4B-it-oQ4e-mtp": (32, 32, 32),
        "Muse-Glimmer-1.5-30B-MLX-4bit": (32, 32, 32), "Qwen3.8-27B-oQ4e-mtp": (36, 32, 36),
        "Qwen3.6-35B-A3B-oQ4e-mtp": (36, 36, 36), "Qwen3.6-35B-A3B-oQ6e-mtp": (48, 48, 48), "Qwen4-35B-A3B-4bit": (64, 36, 48)
    ]
    private static func memory(_ id: String) -> (yes: Int, slow: Int, needs: Int) { memory[id] ?? (0, 0, 8) }        // only a stand-in is not in the table

    func fit(_ id: String) -> SetupFit {
        let gb = SetupCenter.memory(id)
        return parts.memory >= gb.yes ? .yes : parts.memory >= gb.slow ? .slow : .no
    }

    /// What Capiz recommends, for Chat and Code alike, from so many GB of memory on: quick for its size, and it leaves room for other programs. So it is
    /// neither the biggest one that fits nor the most downloaded one, and never one with rules of its maker (`SetupModel.rules`): that a person picks. A
    /// judgement from their size and from what others report, not measured.
    private static let advice: [(from: Int, id: String)] = [
        (0, "gemma-4-E2B-it-oQ4e-mtp"), (16, "gemma-4-E4B-it-oQ4e-mtp"), (24, "gemma-4-12B-it-oQ4e-mtp"), (32, "gemma-4-26B-A4B-it-oQ4e-mtp"),
        (36, "Qwen3.6-35B-A3B-oQ4e-mtp"), (64, "Qwen3.6-35B-A3B-oQ6e-mtp")
    ]
    private func advised(_ memory: Int) -> SetupModel? { SetupCenter.advice.last { $0.from <= memory && model($0.id) != nil }.flatMap { model($0.id) } }

    /// The one that is offered first. A first answer after a quarter of an hour counts more than the best model, so never more than the one for 16 GB.
    private var first: SetupModel? { advised(min(parts.memory, 16)) ?? models.catalog.first }
    private var best: SetupModel? { advised(parts.memory) ?? first }
    /// The recommended one, else the biggest one that fits: the list goes from small to big.
    private func bestHere(but id: String? = nil) -> SetupModel? {
        let here = models.catalog.filter { $0.id != id && models.isHere($0.id) }
        return here.first { $0.id == best?.id } ?? here.last { fit($0.id) == .yes } ?? here.last
    }

    /// `fresh`: the page asks. While something is loaded the disk and the list of apps are not looked at four times a second.
    func state(fresh: Bool = true) -> SetupState {
        let seen: (at: TimeInterval, app: Bool, free: Int)
        if let looked, !fresh, now() - looked.at < 3 { seen = looked } else { seen = (now(), parts.appThere(), parts.space()); looked = seen }
        let (offered, installed, first, best) = (engine.offered, engine.installed, first?.id, best?.id)
        let list = models.catalog.map { one -> SetupState.Model in
            let here = models.isHere(one.id), loads = job?.at == .model && job?.model == one.id
            return SetupState.Model(id: one.id, name: one.name, about: one.about, maker: one.maker, license: one.license, bytes: one.bytes, sees: one.sees,
                                    fits: fit(one.id), needs: SetupCenter.memory(one.id).needs, here: here, got: here ? 0 : loads ? job?.got ?? 0 : models.got(one.id),
                                    start: one.id == first, best: one.id == best, popular: one.popular, rules: one.rules)
        }
        return SetupState(
            mac: SetupState.Mac(memory: parts.memory, system: parts.system, problem: offered == nil ? .system : nil, free: seen.free),
            use: isChosen ? .own : use == .other ? .other : seen.app ? .app : .none, app: seen.app, omp: omp.state.version != nil, ompSize: parts.ompSize,
            engine: SetupState.Engine(version: installed, offered: offered?.version ?? installed ?? "", newer: engine.isOlder,
                                      download: offered?.size ?? 0, running: process.seat != nil, broken: installed != nil && process.isBroken && !renewed),
            models: list, used: list.reduce(0) { $0 + ($1.here ? $1.bytes : $1.got) }, uses: uses, coming: isComing, job: job,
            other: another.engine(parts.code.get()))
    }

    /// Tells the page, at most every `pushSeconds` and only what is new. Also called by AppDelegate when omp changed.
    func changed() {
        guard !waiting else { return }
        waiting = true
        after(max(0, lastPush + SetupLimit.pushSeconds - now())) { [weak self] in
            guard let self else { return }
            (self.waiting, self.lastPush) = (false, self.now())
            let state = self.state(fresh: false)
            guard state != self.told else { return }
            self.told = state
            self.parts.push(["state": state.json])
        }
    }

    // MARK: - The job, from outside

    private static func isSetUp(_ goal: SetupGoal) -> Bool { goal == .chat || goal == .code }
    private var works: Bool { job.map { [.running, .checking, .waiting].contains($0.state) } ?? false }
    /// At its end Capiz's own oMLX takes the place of the app or of the other engine.
    private var changesOver: Bool { works && !isChosen && job.map { SetupCenter.isSetUp($0.goal) } == true }

    /// `setup.start`. A set-up that was stopped or has failed is replaced, for example by one with a smaller model.
    func start(_ goal: SetupGoal, model asked: String? = nil) throws {
        guard !works, !shut else { throw SetupError(.not_now) }
        guard engine.offered != nil || engine.installed != nil else { throw SetupError(.system) }
        guard let model = model(asked ?? usual(goal)) else { throw SetupError(.bad_request) }
        guard models.isHere(model.id) || fit(model.id) != .no else { throw SetupError(.no_memory) }
        try chooseOwn()
        (again, bare, picked) = (false, false, asked != nil)
        go(SetupJob(goal: goal, parts: needed(goal, model.id), at: .start, state: .running, model: model.id))
    }

    /// Without a word about it: the model that is used already, else the best one that is here, else the one that is offered first.
    private func usual(_ goal: SetupGoal) -> String {
        let used = (goal == .code ? parts.code : parts.chat).get()
        return models.isHere(used) ? used : bestHere()?.id ?? first?.id ?? ""
    }

    /// Chat or Code has another model for new ones.
    func chose() { if use == .other { another.note(uses) } }

    /// Once, when Chat and Code are there. Only an older Capiz can have changed their models since the other engine noted them.
    func takeModels() {
        guard use == .other, let last = another.uses, last != uses else { return }
        parts.chat.set(last.chat)
        parts.code.set(last.code)
    }

    private var uses: SetupState.Uses { SetupState.Uses(chat: parts.chat.get(), code: parts.code.get()) }
    /// The app, or another engine: somebody whom nothing may interrupt.
    private var appAnswers: Bool { omlx.state.own != true && [.ready, .loading].contains(omlx.state.state) }

    /// Before a set-up begins: perhaps nobody has looked for the app yet, or not since it was opened or quit.
    @MainActor func lookForApp() async { if !isChosen { _ = await omlx.find(port: nil) } }

    /// At the click. An app or another engine that answers goes on until the job changes over (`begin`), and nothing that happens to the job before that changes anything
    /// for it. Else nobody can answer now, and questions wait for the set-up.
    private func chooseOwn() throws {
        guard !isChosen, !appAnswers else { return }
        guard !parts.busy(), !parts.tied() else { throw SetupError(.in_use) }
        takeOwn()
    }

    private func takeOwn() {
        let others = use == .other ? uses : nil         // those are not the app's: what the app had is in `before` already
        if others == nil { before = parts.appThere() ? uses : nil }
        (use, wasOther) = (.own, others != nil && isBare)
        save()                                          // now: the models change next, and Capiz could crash
        if let others { another.rest(others) }
    }

    /// Back to the app and to its models, or to nothing.
    private func leaveOwn(to next: SetupUse?) {
        let others = use == .other ? uses : nil
        let old = isChosen || others != nil, back = old && parts.appThere() ? before : nil
        (use, before, wasOther) = (next, nil, false)
        if let others { another.rest(others) }
        // What only the other engine has can't answer any more.
        if let back = back ?? others.map({ _ in SetupState.Uses(chat: "", code: "") }) { parts.chat.set(back.chat); parts.code.set(back.code) }
    }

    /// The set-up of Capiz's own oMLX was given up: whoever answered before it answers again.
    private func goBack() {
        guard isChosen, wasOther, let last = another.goOn() else { leaveOwn(to: nil); return }
        (use, wasOther) = (.other, false)
        parts.chat.set(last.chat)
        parts.code.set(last.code)
    }

    /// `setup.stop`: what is here is kept.
    func stop() {
        guard works, var now = job else { return }
        round += 1
        task?.cancel()
        if now.at == .omp { omp.cancel() }
        (now.state, now.error, now.left, opened) = (.stopped, nil, nil, false)
        job = now
        ended()
    }

    /// `setup.resume`: goes on after a stop or a failure. While it waits for the connection: tries now.
    func resume() throws {
        guard var next = job, !shut else { throw SetupError(.not_now) }
        if works, next.state != .waiting { return }
        // The engine that is here would have to go first, see `work`. An omp can keep its plan for hours: better to say so than to wait without a word.
        if going(next).contains(.engine), !isDone(.engine, next), let here = engine.installed, here == engine.offered?.version, isChosen, parts.busy() || parts.tied() {
            throw SetupError(.in_use)
        }
        if SetupCenter.isSetUp(next.goal) { try chooseOwn() }       // first: if that is refused the job goes on waiting
        if works {
            round += 1
            task?.cancel()                              // what waits in it, `CheckedFetch` or this job, starts over
        }
        next.state = .running
        next.parts = going(next)
        go(next)
    }

    /// The parts of a job that goes on: those it had, and what is missing by now. The last one only if it is needed now: the owner may have gone back to
    /// the app, and then there is no engine that could look at what is new.
    private func going(_ job: SetupJob, with more: [SetupPart] = []) -> [SetupPart] {
        let needed = needed(job.goal, job.model)
        return SetupPart.allCases.filter { needed.contains($0) || $0 != .start && (job.parts + more).contains($0) }
    }

    /// `setup.cancel`: gives it up. What it had finished stays, what is unfinished goes.
    @MainActor func cancel() async throws {
        guard !shut else { throw SetupError(.not_now) }
        guard job != nil else { return }
        stop()
        (shut, again) = (true, false)
        defer { shut = false }
        await task?.value                               // it may still be writing
        if let id = job?.model { models.dropPart(id) }
        engine.dropPart()
        (job, bare) = (nil, false)
        if isChosen, isBare {
            goBack()
            await process.stop()
        } else if isChosen, unseen, process.seat != nil, !parts.busy() {
            _ = await engineWork(.reload)               // the model was here already, only nobody had told the engine
        }
        ended()
    }

    /// `setup.model.get`: one more model. Without an engine, and in the place of an unfinished set-up, it is a set-up with this model.
    func get(_ id: String) throws {
        guard !works, !shut else { throw SetupError(.not_now) }
        guard let model = model(id) else { throw SetupError(.bad_request) }
        guard !models.isHere(id) else { return }
        guard fit(model.id) != .no else { throw SetupError(.no_memory) }
        if let goal = job?.goal, SetupCenter.isSetUp(goal) { try start(goal, model: id); return }
        if !isChosen, engine.installed == nil {
            guard !parts.appThere() else { throw SetupError(.not_now) }
            try start(.chat, model: id)
            return
        }
        bare = false
        go(SetupJob(goal: .model, parts: needed(.model, id), at: .start, state: .running, model: id))
    }

    /// `setup.engine.start`, "Start again": also one that is broken or hangs. If the job could not start it, the job goes on then.
    @MainActor func startEngine() async throws {
        guard isChosen, !isComing, !shut, engine.installed != nil else { throw SetupError(.not_now) }
        let result = await engineWork(.fresh)
        _ = await omlx.find(port: nil)
        _ = try result.get()
        if job?.at == .start, !works { try resume() }
    }

    /// `setup.engine.update`: the newer one, or the same one again if the one that is here is no good. An unfinished job goes on behind it.
    func updateEngine() throws {
        guard !works, !shut else { throw SetupError(.not_now) }
        guard let offered = engine.offered else { throw SetupError(.system) }
        // The same version has the same folder, so the one that is here goes first.
        if engine.installed == offered.version, isChosen, parts.busy() || parts.tied() { throw SetupError(.in_use) }
        again = true
        var next = job ?? SetupJob(goal: .engine, parts: [], at: .engine, state: .running)
        if SetupCenter.isSetUp(next.goal) { try chooseOwn() }
        next.parts = going(next, with: [.engine])
        go(next)
    }

    // MARK: - The job, from inside

    /// The last part is always there when Capiz's own oMLX is the one that answers, because it has to look at what is new, or when it will be.
    private func needed(_ goal: SetupGoal, _ model: String?) -> [SetupPart] {
        SetupPart.allCases.filter {
            switch $0 {
            case .omp: return goal == .code && omp.state.version == nil
            case .engine: return goal == .engine || engine.installed == nil
            case .model: return model.map { !models.isHere($0) } ?? false
            case .start: return isChosen || SetupCenter.isSetUp(goal)
            }
        }
    }

    private func isDone(_ part: SetupPart, _ job: SetupJob) -> Bool {
        switch part {
        case .omp: return omp.state.version != nil
        case .engine: return !again && engine.installed != nil && (job.goal != .engine || engine.installed == engine.offered?.version && !engine.isOlder)
        case .model: return job.model.map(models.isHere) ?? true
        case .start: return false
        }
    }

    private func size(_ part: SetupPart, _ job: SetupJob) -> Int {
        switch part {
        case .omp: return parts.ompSize
        case .engine: return engine.offered?.size ?? 0
        case .model: return job.model.flatMap(model)?.bytes ?? 0
        case .start: return 0
        }
    }

    /// Bytes of an unfinished part that are here already.
    private func has(_ part: SetupPart, _ job: SetupJob) -> Int {
        switch part {
        case .omp: return omp.state.got ?? 0
        case .engine: return engine.partBytes
        case .model: return job.model.map(models.got) ?? 0
        case .start: return 0
        }
    }

    private func counted(_ job: SetupJob, got: Int) -> SetupJob {
        var job = job
        job.size = size(job.at, job)
        job.got = min(max(got, 0), job.size)
        job.allSize = job.parts.reduce(0) { $0 + size($1, job) }
        job.allGot = job.parts.prefix { $0 != job.at }.reduce(0) { $0 + size($1, job) } + job.got
        return job
    }

    private func go(_ next: SetupJob) {
        round += 1
        let mine = round, before = task, old = job
        (opened, tries, marks, bare) = (false, 0, [], bare || isBare)
        enter(next.parts.first { !isDone($0, next) } ?? .start, of: next)
        if SetupCenter.isSetUp(next.goal) { findAgain() }
        task = Task { @MainActor in
            await before?.value
            // In the place of another one: nobody would ever ask for its unfinished files again.
            if let model = old?.model, model != next.model { models.dropPart(model) }
            if old?.parts.contains(.engine) == true, !next.parts.contains(.engine) { engine.dropPart() }
            await work(mine)
        }
    }

    private func enter(_ part: SetupPart, of now: SetupJob) {
        var now = now
        if now.at != part || now.state != .waiting { (now.state, now.error) = (part == .start ? .checking : .running, nil) }
        (now.at, now.left) = (part, nil)
        job = counted(now, got: has(part, now))
        marks = []
        save()
        changed()
    }

    private func alive(_ mine: Int) throws { if mine != round || Task.isCancelled { throw CancellationError() } }

    @MainActor private func work(_ mine: Int) async {
        while mine == round, let now = job {
            let part = now.parts.first { !isDone($0, now) }
            do {
                guard let part else { finish(); return }
                enter(part, of: now)
                if part != .start { try room(now) }
                switch part {
                case .omp: try await getOmp(mine)
                case .engine:
                    if let here = engine.installed, here == engine.offered?.version {
                        // Its folder goes, so nobody may use it: somebody may have asked or begun a plan since the click, or since the job stopped.
                        while isChosen, parts.busy() || parts.tied() { awake = nil; try await pause(mine) }
                        await clear()
                    }
                    try alive(mine)
                    try await engine.install { [weak self] in self?.tell(mine, $0) }
                    (again, renewed) = (false, true)
                case .model:
                    let id = now.model ?? ""
                    defer { if models.isHere(id) { unseen = true } }
                    try await models.get(id) { [weak self] in self?.tell(mine, $0) }
                case .start:
                    try await begin(now, mine)
                    try alive(mine)
                    finish()
                    return
                }
                try alive(mine)
                guard isDone(part, now) else { throw SetupError(part == .omp ? .omp_failed : .bad_file) }
                Log.info("setup: \(part.rawValue) is here")
            } catch {
                guard mine == round else { return }
                if error is CancellationError { stop(); return }        // omp was stopped in Code
                let code = (error as? SetupError)?.code ?? .server_busy
                if code == .offline { await waitForNet() } else { fail(code); return }
            }
        }
    }

    private func finish() {
        Log.info("setup: \(job?.goal.rawValue ?? "") done")
        let isNewEngine = job?.parts.contains(.engine) == true && (!renewed || process.seat == nil)
        (job, opened, bare, wasOther) = (nil, false, false, false)
        ended()
        if isNewEngine { Task { [engine] in await engine.dropOlder() } }       // nothing runs from the one before any more
    }

    private func fail(_ code: SetupErrorCode) {
        guard var now = job else { return }
        Log.info("setup: \(now.at.rawValue) failed, \(code.rawValue)")
        (now.state, now.error, now.left, opened) = (.failed, code, nil, false)
        // A file that was thrown away does not count any more.
        job = counted(now, got: now.at == .omp ? now.got : has(now.at, now))
        ended()
    }

    /// The job is over or rests.
    private func ended() {
        save()
        changed()
        findAgain()
        parts.chatWaits()
        // The job had started it already, but the app stays.
        if !isChosen { Task { @MainActor in if !isChosen, !works, process.seat != nil || starting != nil { await process.stop() } } }
    }

    /// Before each part: all that is still missing, the engine once more as it is unpacked, and some air.
    private func room(_ job: SetupJob) throws {
        let missing = job.parts.filter { !isDone($0, job) }
        let need = missing.reduce(SetupLimit.air + (missing.contains(.engine) ? EngineInstall.unpacked : 0)) { $0 + max(0, size($1, job) - has($1, job)) }
        looked = (now(), parts.appThere(), parts.space())
        if looked?.free ?? 0 < need { throw SetupError(.no_space) }
    }

    private func tell(_ mine: Int, _ step: SetupProgress) {
        guard mine == round, works, var now = job else { return }
        // A new try begins with what was there. The connection is back when there is more.
        if now.state == .waiting, !step.checking, step.waiting || step.got <= now.got { return }
        if step.got > now.got { tries = 0 }
        now = counted(now, got: step.got)
        (now.state, now.error) = step.waiting ? (.waiting, .offline) : (step.checking ? .checking : .running, nil)
        now.left = now.state == .running ? left(now) : nil
        job = now
        changed()
    }

    /// Seconds for all that is missing, from the speed of the last 20 seconds. nil: it can't be known yet.
    private func left(_ job: SetupJob) -> Int? {
        let time = now()
        if let last = marks.last, job.got < last.got { marks = [] }
        if marks.last.map({ time - $0.at >= 0.5 }) ?? true { marks.append((time, job.got)) }
        while marks.count > 2, time - marks[1].at >= 20 { marks.removeFirst() }
        guard let from = marks.first, time - from.at >= 5, job.got > from.got else { return nil }
        return Int((Double(job.allSize - job.allGot) * (time - from.at) / Double(job.got - from.got)).rounded(.up))
    }

    // MARK: - Pauses

    /// The engine and the models wait by themselves (`CheckedFetch`) and only tell so. omp does not.
    @MainActor private func waitForNet() async {
        guard var now = job else { return }
        (now.state, now.error, now.left) = (.waiting, .offline, nil)
        job = now
        save()
        changed()
        tries += 1
        try? await road.pause(SetupLimit.retrySeconds[min(tries, SetupLimit.retrySeconds.count) - 1])
    }

    @MainActor private func pause(_ mine: Int) async throws {
        try await Task.sleep(nanoseconds: UInt64(beat * 1e9))
        try alive(mine)
    }

    // MARK: - The parts

    /// `OmpInstall` does the work and tells Code. Here it is only watched.
    @MainActor private func getOmp(_ mine: Int) async throws {
        if ![.looking, .downloading, .checking].contains(omp.state.state) { omp.download(latest: false) }
        while omp.state.version == nil {
            let now = omp.state
            switch now.state {
            case .failed: throw SetupError(now.error == .offline ? .offline : now.error == .no_space ? .no_space : .omp_failed)
            case .none: throw CancellationError()
            default: tell(mine, SetupProgress(got: now.got ?? job?.got ?? 0, size: parts.ompSize, checking: now.state == .checking))
            }
            try await pause(mine)
        }
    }

    /// The engine that is here is no good. It goes before the new one comes.
    @MainActor private func clear() async {
        shut = true
        await process.stop()
        if isChosen { parts.switched() }                // the download takes minutes, and its port is free for anybody until then
        _ = await engine.remove()
        (shut, bare) = (false, true)
    }

    /// The last part: the engine runs and knows the model, new chats and sessions use it, and it lies in the memory.
    @MainActor private func begin(_ job: SetupJob, _ mine: Int) async throws {
        if isChosen, process.seat == nil { settle(job) }    // whoever asks for it from now on starts it and gets this model
        _ = await starting?.value                       // somebody needed it before the model was here
        try alive(mine)
        // One that hangs is only ended if it does not run for anybody: oMLX is also silent while it loads a big model.
        var step = process.seat == nil ? EngineStep.fresh : .start
        if process.seat != nil, unseen || renewed {
            // Both throw everything out of the memory, also what an answer is being written with.
            while parts.busy() { try await pause(mine) }
            step = renewed ? .restart : .reload
        }
        try await run(step, mine)
        guard job.model.map(models.isHere) ?? true else { throw SetupError(.bad_file) }
        if !isChosen {
            // The app has answered until now. Changing over ends every omp.
            while true {
                while parts.busy() || parts.tied() { try await pause(mine) }
                if process.seat != nil { break }
                try await run(.fresh, mine)             // it has given up meanwhile: nothing changes for the app before it runs again
            }
            takeOwn()
        }
        settle(job)
        opened = true                                   // from here on `OmlxClient` finds it
        _ = await omlx.find(port: nil)
        try alive(mine)
        if let id = job.model, [parts.chat.get(), parts.code.get()].contains(id) { try await load(id, mine) }
    }

    /// For the last part. A broken seal is no damaged download, and trying again does not help: the card for `start_failed` has "Install it again".
    @MainActor private func run(_ step: EngineStep, _ mine: Int) async throws {
        if case .failure(let error) = await engineWork(step) { throw error.code == .bad_file && process.isBroken ? SetupError(.start_failed) : error }
        try alive(mine)
    }

    /// Which model new chats and new sessions use. A choice that works is left alone, unless the owner asked for another model with this very set-up.
    private func settle(_ job: SetupJob) {
        guard let id = job.model else { return }
        for (goal, pref) in [(SetupGoal.chat, parts.chat), (.code, parts.code)] {
            let used = pref.get()
            if used != id, !models.isHere(used) || goal == job.goal && (picked || job.parts.contains(.model)) { pref.set(id) }
        }
    }

    /// `OmlxClient.load` answers after a second; how it ends stands in its state.
    @MainActor private func load(_ id: String, _ mine: Int) async throws {
        // A question in Chat may be loading another one: then this one was not even asked for (`busy`, or no error when the other one is there), or a look
        // of Chat is still on its way and the list is the one from before (`no_model`).
        for _ in 0..<10 {
            var now = await omlx.load(id)
            while now.state == .loading { try await pause(mine); now = omlx.state }
            if now.models.contains(where: { $0.id == id && $0.loaded }) { return }
            guard [nil, .busy, .no_model].contains(now.error) else { throw SetupError(now.error == .no_memory ? .no_memory : .start_failed) }
            try await pause(mine)
        }
        throw SetupError(.start_failed)
    }

    // MARK: - Choosing and removing

    /// `setup.use`. A set-up that is going on stops, and can go on later.
    @MainActor func use(_ next: SetupUse) async throws {
        guard next != .other else { throw SetupError(.bad_request) }    // that one has its own command
        guard !shut else { throw SetupError(.not_now) }
        if next == .app { guard parts.appThere() else { throw SetupError(.not_now) } }
        else { guard engine.installed != nil || !appAnswers && job.map({ SetupCenter.isSetUp($0.goal) }) == true else { throw SetupError(.not_now) } }
        guard next != use else { return }
        guard !parts.busy(), !parts.tied() else { throw SetupError(.in_use) }
        stop()
        if next == .own {
            takeOwn()
            // What only the app has can't answer any more.
            if let here = bestHere() { for pref in [parts.chat, parts.code] where !models.isHere(pref.get()) { pref.set(here.id) } }
        } else {
            leaveOwn(to: .app)
            save()
            shut = true
            findAgain()                                 // at once: until then everybody still sees the models of the one that ends
            await process.stop()
            shut = false
        }
        ended()
    }

    /// `setup.model.remove`. Nothing happens if the owner says no.
    @MainActor func remove(_ id: String) async throws {
        guard let model = model(id) else { throw SetupError(.bad_request) }
        try mayRemove(id)
        let isHere = models.isHere(id), size = isHere ? model.bytes : models.got(id)
        guard size > 0 else { return }
        // The oMLX app has models of its own, also some with the same names: what it uses does not change by this.
        let users = !isHere || !isChosen ? [] : [("new chats", parts.chat), ("new sessions of Code", parts.code)].filter { $0.1.get() == id }
        let other = bestHere(but: id)
        var text = "This frees \(ByteCountFormatter.string(fromByteCount: Int64(size), countStyle: .file))."
        if !users.isEmpty {
            let who = users.map(\.0).joined(separator: " and ")
            text += " \(who.prefix(1).uppercased())\(who.dropFirst()) use it. " + (other.map { "They will use \($0.name) then." } ?? "They have no model then.")
        }
        guard await parts.ask(CodeQuestion(title: "Remove \(model.name)?", message: text, button: "Remove", kind: "setup-model")) else { return }
        if job?.model == id, !works { await task?.value }   // it was stopped, but it may still be writing
        try mayRemove(id)                               // the question may have been open for long
        guard models.remove(id) else { throw SetupError(.not_now) }
        for (_, pref) in users where pref.get() == id { pref.set(other?.id ?? "") }
        Log.info("setup: a model was removed")
        if isHere, process.seat != nil { _ = await engineWork(.reload) }
        // An unfinished job for this very model has nothing to go on with.
        if job?.model == id, !works { try await cancel() } else { ended() }
    }

    private func mayRemove(_ id: String) throws {
        if parts.busy() { throw SetupError(.in_use) }
        if shut || works && job?.model == id { throw SetupError(.not_now) }
    }

    /// `setup.engine.remove`: the models stay, and Chat and Code go back to the app, if there is one.
    @MainActor func removeEngine() async throws {
        func may() throws {
            if isChosen, parts.busy() || parts.tied() { throw SetupError(.in_use) }
            if shut || works { throw SetupError(.not_now) }
        }
        try may()
        guard engine.installed != nil else { return }
        let then = use == .other || isChosen && wasOther ? "Chat and Code go on with \(another.who.name)." : parts.appThere() ? "Chat and Code use your oMLX app then." : "Chat and Code can’t answer then until you set it up again."
        guard await parts.ask(CodeQuestion(title: "Remove oMLX from Capiz?", message: "\(then) The models that Capiz downloaded are kept.",
                                           button: "Remove", kind: "setup-engine")) else { return }
        try may()
        shut = true
        defer { shut = false }
        await process.stop()
        guard await engine.remove() else { throw SetupError(.not_now) }
        Log.info("setup: oMLX was removed")
        if let id = job?.model { models.dropPart(id) }  // the job goes, and nobody else knows of it
        (job, bare, again) = (nil, false, false)
        if use != .other { goBack() }
        ended()
    }

    // MARK: - Another engine

    /// `setup.other.look`. The one that is in use is looked at again too; what is new about it comes with the state.
    @MainActor func lookForOthers(_ port: Int?) async -> SetupFound {
        let found = await another.search(port: port)
        if use == .other { _ = await omlx.find(port: nil) }
        return SetupFound(found: found.map(\.engine))
    }

    /// `setup.other.use`: the program that a search found at this port, or the one that is known already. Nothing happens if the owner says no.
    @MainActor func useOther(_ port: Int, context: Int?) async throws {
        func may() throws {
            if shut { throw SetupError(.not_now) }
            if parts.busy() || parts.tied() { throw SetupError(.in_use) }
        }
        try may()
        guard let one = await another.again(port) else { throw SetupError(.not_now) }
        guard await parts.ask(SetupCenter.question(one)) else { return }
        // The question may have been open for long.
        try may()
        guard another.isStill(one) else { throw SetupError(.not_now) }
        stop()
        let (hadOwn, hadOther) = (isChosen, use == .other)
        if !hadOwn, !hadOther { before = parts.appThere() ? uses : nil }
        let next = another.take(one, context: context, uses)
        if hadOther { parts.switched() } else { (use, wasOther) = (.other, false) }
        save()
        parts.chat.set(next.chat)
        parts.code.set(next.code)
        Log.info("setup: another engine is in use, \(one.kind.rawValue)")
        if hadOwn {
            shut = true
            findAgain()                                 // at once: until then everybody still sees the models of the one that ends
            await process.stop()
            shut = false
        }
        ended()
    }

    /// Capiz's own window, so the page can't say something else about it. The path is what a person can check.
    private static func question(_ one: SetupOther.Found) -> CodeQuestion {
        let name = one.engine.name
        var text = "It is here: \(SetupOther.line(one.program, 400) ?? name). It reads what you write, your files in Chat and your projects in Code. Whether it sends something to the internet is up to that program."
        if one.kind == .lmstudio { text += " With LM Link it can also use models on other computers." }
        if !SetupOther.isKnownByFile(one.program) { text += " When it was started again, Capiz asks you once more." }
        return CodeQuestion(title: "Use \(name) for Chat and Code?", message: text, button: "Use It", kind: "setup-other")
    }

    /// `setup.other.forget`: back to the app, if there is one.
    @MainActor func forgetOther() throws {
        guard use == .other else { another.forget(); changed(); return }
        if shut { throw SetupError(.not_now) }
        if parts.busy() || parts.tied() { throw SetupError(.in_use) }
        leaveOwn(to: nil)
        save()
        another.forget()
        ended()
    }

    // MARK: - Quit

    /// nil: nothing is being loaded, so nobody has to be asked.
    func leaving() -> CodeQuestion? {
        guard works, job?.at != .start else { return nil }
        return CodeQuestion(title: "Capiz is still downloading. Quit anyway?", message: "What is here is kept. You can continue next time.", button: "Quit Anyway", kind: "setup-quit")
    }

    /// One question for both, when Code works too.
    static func joined(_ code: CodeQuestion?, _ setup: CodeQuestion?) -> CodeQuestion? {
        guard var both = code, setup != nil else { return code ?? setup }
        both.message += " Capiz is also still downloading. What is here is kept, and you can continue next time."
        return both
    }

    /// Capiz ends, and omp has ended already. The next start finds the job in the file and shows it as stopped.
    func endAll() {
        round += 1
        task?.cancel()
        shut = true
        if job != nil { save() }
        process.endNow(within: SetupLimit.quitSeconds)
    }
}

extension SetupState: CodeShape {}
