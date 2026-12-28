import Foundation

/// The "Code" section: owns the projects, the sessions and what is running, and tells the page what changed. It decides which session
/// may work (one per project, three in all), what a start of omp needs, when an idle omp ends, and what quitting has to ask.
/// `CodeBridge` checks what the page sends before it gets here. Everything runs on the main thread.

// MARK: - One session, as the center sees it

/// What the owner sends.
struct CodeMessage: Equatable {
    var text: String
    var images: [CodeImage] = []
    var point: CodePoint? = nil
    var when: CodeWhen = .now
}

/// An answer to a question of the agent.
enum CodeReply {
    case value(String), yes(Bool), form([String: Any]), cancel
}

enum CodeGoalStep: Equatable {
    case create(objective: String, budget: Int?), pause, resume, drop
}

/// The object that runs one session: `CodeSession`, or a stand-in in the tests. What throws throws a `CodeError`.
/// Calls that need omp wake it by themselves; the center has checked before whether that is possible.
protocol CodeSessioning: AnyObject {
    var info: CodeSessionInfo { get }
    /// The open questions. One that was answered is gone at once, so nothing can be answered twice.
    var asks: [CodeAsk] { get }
    var live: CodeLive { get }
    /// Items that are being written right now, so the store does not have them yet (or only an older form).
    var unsaved: [CodeItem] { get }
    /// A request waits for the start, runs or is being wrapped up: nobody else may work in the folder. True as soon as `send` was called.
    var busy: Bool { get }
    /// The number of the request that is not over yet, also while omp still starts. nil: there is none.
    var request: Int? { get }
    var pid: Int32? { get }
    var errorTail: String { get }
    var onEvents: (([CodeEvent]) -> Void)? { get set }

    /// Name, unread, and mode and model while omp sleeps. Saves and reports the session.
    func change(_ edit: (inout CodeSessionInfo) -> Void)
    /// Phase `restoring` and back.
    func hold(_ on: Bool)
    func warm()
    func retry()
    /// Ends omp quietly. The phase is `asleep` at once, `done` comes when the process is gone.
    func sleep(within: TimeInterval, done: @escaping () -> Void)
    /// Ends omp at once, also in the middle of a request, as if it had ended by itself for this reason. "Try again" starts it anew.
    func cut(_ error: CodeErrorCode)

    /// Gives back the id of the new item.
    @MainActor func send(_ message: CodeMessage) async throws -> String
    @MainActor func stop() async -> [CodeWaiting]
    @MainActor func unqueue(_ id: String) async -> CodeWaiting?
    @MainActor func answer(_ ask: String, _ reply: CodeReply) async throws
    @MainActor func set(mode: CodeMode) async throws
    @MainActor func set(model: String, thinking: String?) async throws
    @MainActor func set(plan: Bool) async throws
    @MainActor func goal(_ step: CodeGoalStep) async throws
    @MainActor func compact() async throws -> Bool
    @MainActor func aside(_ question: String) async throws -> String
    @MainActor func stopAside() async
    /// Without a text the helper is stopped.
    @MainActor func helper(_ id: String, tell text: String?) async throws -> Bool
    @MainActor func commands() async throws -> [CodeCommand]
    /// Checks of the last request; without ids those that run no code of the project.
    @MainActor func check(_ ids: [String]?) async throws -> [CodeCheck]
    /// The files of `request` and later were set back: the conversation follows, its items are `gone`, its text becomes a draft.
    /// nil: only the files came back, the conversation stays as it is.
    @MainActor func wentBack(to request: Int?, entry: String?) async

    /// Settings, skills, servers, rules or the word about the folder have changed: a new omp before the next request, never during one.
    @MainActor func renew()
    /// What the agent saw in a step; the first one has the number 0.
    func picture(_ item: String, _ n: Int) -> CodeImage?
}
extension CodeSessioning {
    @MainActor func renew() {}
    func picture(_ item: String, _ n: Int) -> CodeImage? { nil }
}

/// What a session asks the center for. A session holds it weakly.
protocol CodeSessionHost: AnyObject {
    /// To be asked before every start, with the phase already `starting`. A failure is what the session then breaks with.
    @MainActor func startPlan(for session: String) async -> Result<OmpStartPlan, CodeError>
    /// Before every request to an omp that runs, except with Capiz's own oMLX: false if the oMLX app is not at omp's port any more, or if the model of another
    /// engine reads less at once by now than omp was told. Then omp has to start again.
    @MainActor func isRight(_ plan: OmpStartPlan) async -> Bool
    /// omp wants to show a web page: the owner decides.
    func openLink(_ url: URL)
    /// Capiz's own tool for the agent. `path` as the model wrote it; without one the page of the preview, else index.html. It always answers.
    @MainActor func checkPage(_ path: String?, for session: String) async -> CodeToolAnswer
}
extension CodeSessionHost {
    @MainActor func checkPage(_ path: String?, for session: String) async -> CodeToolAnswer { CodeToolAnswer(text: "Capiz can't look at pages here.", isError: true) }
}

// MARK: - Things to say outside the page

struct CodeNotice: Equatable {
    enum Kind: String { case prompt, results }          // as in `Notifier`
    var id: String
    var kind: Kind
    var title: String
    var text: String
    var session: String
}

struct CodeQuestion: Equatable {
    var title: String
    var message: String
    var button: String
    var kind: String                                    // for the dev harness
}

enum CodeLeaving { case quit, close, reload }

/// What became of a batch.
enum CodePush { case taken, missing, failed }

// MARK: - The center

final class CodeCenter: CodeSessionHost {
    struct Parts {
        var store: CodeStoring
        var omp: OmpInstalling
        var omlx: OmlxFinding
        var restore: CodeRestoring
        var preview: CodePreviewing
        var session: (CodeSessionInfo, CodeSessionHost) -> CodeSessioning
        // Without one of these its commands say `not_now`.
        var abilities: CodeAbilities? = nil
        var services: CodeServices? = nil
        var git: CodeGit? = nil
        /// For `services`: `OmpSettings.quietEnvironment`.
        var environment: () async -> [String: String] = { [:] }
    }

    private let store: CodeStoring, omp: OmpInstalling, omlx: OmlxFinding, restore: CodeRestoring, preview: CodePreviewing
    private let abilities: CodeAbilities?, services: CodeServices?, git: CodeGit?, environment: () async -> [String: String]
    private let makeSession: (CodeSessionInfo, CodeSessionHost) -> CodeSessioning

    /// Gives a batch to the page (`CodeBridge.push`).
    var push: (([String: Any], @escaping (CodePush) -> Void) -> Void)?
    var tell: (CodeNotice) -> Void = { _ in }
    /// Takes notices away again, by id.
    var untell: ([String]) -> Void = { _ in }
    var link: (URL) -> Void = { _ in }
    /// An omp got ready while no other one runs, so older versions of it can go (`OmpInstall.started`).
    var onlyOmp: () -> Void = {}
    /// New sessions have another model.
    var onModel: () -> Void = {}
    /// The owner looks at Capiz.
    var inFront: () -> Bool = { true }
    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    var after: (TimeInterval, @escaping () -> Void) -> Void = CodeCenter.later

    /// Seconds for an engine that takes no connection, before a start of omp gives up.
    private static let patience = 60.0
    private var running: [String: CodeSessioning] = [:]
    private var watched: String?
    private var repairing: Task<Void, Never>?
    private var goingBack = Set<String>()               // projects
    private var goingAway = Set<String>()               // projects and sessions that are being deleted: for the page they are gone
    private var told: [String: Int] = [:]               // the last request of a session that was reported as finished
    private var starting = Set<String>()
    private var seated = Set<String>()                  // sessions whose omp got the port and the key of an oMLX
    private var used: [String: TimeInterval] = [:]      // when a session was last used
    private var timed = Set<String>()                   // sessions with a running idle timer
    private var ports: [String: Set<Int>] = [:]         // the servers that were offered, by project
    private var previewed: String?
    /// What the folders of the projects bring along, as it was at the last look. The inner nil: nothing that acts by itself.
    private var looks: [String: CodeTrust.Look?] = [:]

    private var outbox = CodeOutbox()
    private(set) var seq = 0
    private var connected = false, sending = false, waiting = false
    private var page = 0                                // counts the pages, so an answer of an old one is not taken for the new one
    private var lastBatch: TimeInterval = -1

    init(_ parts: Parts) {
        store = parts.store; omp = parts.omp; omlx = parts.omlx; restore = parts.restore; preview = parts.preview
        abilities = parts.abilities; services = parts.services; git = parts.git; environment = parts.environment
        makeSession = parts.session
        omp.onChange = { [weak self] in self?.emit(.omp($0)) }
        omlx.onChange = { [weak self] in self?.emit(.omlx($0)) }
        omlx.onGone = { [weak self] in self?.sleepNow() }
        preview.onChange = { [weak self] in self?.emit(.preview($0)) }
        preview.onPoint = { [weak self] in self?.emit(.point($0)) }
    }

    /// A timer that also fires while a menu is open or a window is being resized.
    static func later(_ seconds: TimeInterval, _ block: @escaping () -> Void) {
        RunLoop.main.add(Timer(timeInterval: seconds, repeats: false) { _ in block() }, forMode: .common)
    }

    /// At the start of Capiz: finishes what a crash left half done. Starts no omp and asks no server.
    func start() {
        guard repairing == nil else { return }
        let projects = store.projects.map(dressed).filter { !$0.missing }
        repairing = Task { @MainActor [restore] in if !projects.isEmpty { await restore.repair(projects) } }
    }

    // MARK: - The page comes, looks and goes

    /// `active` is false in the read-only test: then nothing is started or looked for.
    func hello(active: Bool = true) -> CodeHello {
        if active { start() }
        if active, ![.ready, .loading, .searching].contains(omlx.state.state) { Task { @MainActor [omlx] in _ = await omlx.find(port: nil) } }
        if active { lookSoon(store.projects.map(\.id)) }
        connected = true
        watched = nil
        outbox.keep { if case .draft = $0 { return true } else { return false } }       // all the rest is in this answer
        soon()
        return CodeHello(seq: seq, omp: omp.state, omlx: omlx.state, key: CodeKeyState(saved: store.hasKey), prefs: store.prefs,
                         projects: store.projects.filter { !goingAway.contains($0.id) }.map(dressed),
                         sessions: store.sessions.compactMap { info($0.id) },
                         asks: running.values.flatMap(\.asks).sorted { $0.at < $1.at })
    }

    func watch(_ id: String?) throws -> CodeSnapshot? {
        guard let id else { look(at: nil); return nil }
        guard let found = info(id) else { throw CodeError(.not_now) }
        look(at: id)
        lookSoon([found.project])
        // Capiz ended in the middle of its last request: the object finds out what became of it, and says so after this answer.
        if found.error == .was_closed { _ = try session(id) }
        if found.unread { change(id) { $0.unread = false } }
        if store.prefs.lastProject != found.project { store.prefs.lastProject = found.project }
        untell(["code-done-\(id)"])
        let session = running[id], now = session?.info ?? info(id) ?? found
        var saved = store.items(session: id, before: nil, limit: CodeLimit.items)
        for item in session?.unsaved ?? [] {
            if let at = saved.items.lastIndex(where: { $0.id == item.id }) { saved.items[at] = item } else { saved.items.append(item) }
        }
        return CodeSnapshot(session: now, items: saved.items, older: saved.older, asks: session?.asks ?? [],
                            live: session?.live ?? CodeLive(phase: now.phase, since: now.updated))
    }

    private func look(at id: String?) {
        watched = id
        outbox.keep { !$0.onlyWatched }                 // the snapshot has it already; a text would be added twice
    }

    /// The page is being loaded again, or it crashed. It says hello when it is back.
    func pageGone() {
        page += 1
        connected = false; sending = false; watched = nil
        outbox.keep { if case .draft = $0 { return true } else { return false } }
        preview.place(.zero, radius: 0, visible: false)
    }

    /// The window's web view is released (menu bar mode). The work goes on.
    func pageReleased() {
        pageGone()
        closePreview()
    }

    /// The owner is back at Capiz, so what the page shows has been seen.
    func cameToFront() {
        if let watched, info(watched)?.unread == true { change(watched) { $0.unread = false } }
    }

    // MARK: - Batches of events

    private func emit(_ event: CodeEvent) {
        if event.onlyWatched && event.session != watched { return }
        if !connected { guard case .draft = event else { return } }
        outbox.add(event)
        // A page that takes nothing for a long time: it finds a gap in the numbers and starts over.
        if outbox.count > 5_000 { outbox.keep { _ in false }; seq += 1 }
        soon()
    }

    private func soon() {
        guard connected, !sending, !waiting, outbox.count > 0 else { return }
        waiting = true
        after(max(0, lastBatch + CodeLimit.batchSeconds - now())) { [weak self] in self?.waiting = false; self?.flush() }
    }

    private func flush() {
        guard connected, !sending, outbox.count > 0, let push else { return }
        seq += 1; sending = true; lastBatch = now()
        let page = page
        push(CodeEvent.batch(outbox.take(), seq: seq)) { [weak self] result in
            guard let self, self.page == page else { return }
            self.sending = false
            // Not there: silence until it says hello. A failure is only a gap, and the page notices that by itself.
            if result == .missing { self.connected = false; self.watched = nil } else { self.soon() }
        }
    }

    // MARK: - Set-up

    func setPrefs(_ edit: (inout CodePrefs) -> Void) -> CodePrefs {
        var prefs = store.prefs
        let old = prefs
        edit(&prefs)
        store.prefs = prefs
        if prefs.model != old.model { onModel() }
        func start(_ prefs: CodePrefs) -> [AnyHashable] { [prefs.contextCap, prefs.onlyMac, prefs.webSearch, prefs.helpers, prefs.checkPage, prefs.memory] }
        if start(prefs) != start(old) { renew() }       // the others are for new sessions, or for Capiz alone
        return prefs
    }

    var prefs: CodePrefs { store.prefs }
    func download(latest: Bool) -> CodeOmp { omp.download(latest: latest); return omp.state }
    func cancelDownload() -> CodeOmp { omp.cancel(); return omp.state }
    func lookForOmp() -> CodeOmp { omp.look(); return omp.state }

    /// nil deletes the key. oMLX is asked again with the new one; the page hears about it by an event.
    func setKey(_ key: String?) throws -> CodeKeyState {
        guard store.setKey(key) else { throw CodeError(.not_now) }
        emit(.key(saved: store.hasKey))
        Task { @MainActor [omlx] in _ = await omlx.find(port: nil) }
        return CodeKeyState(saved: store.hasKey)
    }

    @MainActor func findOmlx(port: Int?) async -> CodeOmlx { await omlx.find(port: port) }
    @MainActor func load(model: String) async -> CodeOmlx { await omlx.load(model) }

    // MARK: - Projects

    /// With what can change behind Capiz' back.
    private func dressed(_ saved: CodeProject) -> CodeProject {
        var project = saved
        switch store.openProject(saved.id) {
        case .success(let folder): project.path = folder.path; project.missing = false
        case .failure(let error): project.missing = error.code == .folder_gone
        }
        guard !project.missing else { return project }
        project.copiesWhy = restore.why(project)
        project.copies = project.copiesWhy == nil ? .ok : .none
        if let look = looks[project.id] ?? nil { (project.trust, project.brings) = (word(on: look, project.id), look.brings) }
        return project
    }

    func project(_ id: String) throws -> CodeProject {
        guard !goingAway.contains(id), let project = store.projects.first(where: { $0.id == id }) else { throw CodeError(.not_now) }
        return dressed(project)
    }

    /// Its real folder, looked at right now.
    func folder(_ id: String) throws -> URL {
        _ = try project(id)
        return try store.openProject(id).get()
    }

    /// A project whose folder is there.
    private func present(_ id: String) throws -> CodeProject {
        let folder = try folder(id)
        var project = try project(id)
        project.path = folder.path
        return project
    }

    func addProject(_ folder: URL) throws -> CodeProject {
        let project = dressed(try store.addProject(folder).get())
        store.prefs.lastProject = project.id
        emit(.project(project))
        lookSoon([project.id])
        return project
    }

    @MainActor func removeProject(_ id: String) async throws {
        _ = try project(id)
        guard !isBusy(id) else { throw CodeError(.other_running) }
        let sessions = store.sessions.filter { $0.project == id }.map(\.id)
        goingAway.insert(id)
        await end(sessions)
        if previewed == id { closePreview() }
        ports[id] = nil
        looks.removeValue(forKey: id)
        store.removeProject(id)
        if store.prefs.lastProject == id { store.prefs.lastProject = nil }
        Task { @MainActor [restore] in await restore.removeAll(project: id) }
        sessions.forEach { gone($0) }
        goingAway.remove(id)
        emit(.projectGone(id: id))
    }

    /// A request runs in it, or it is being set back.
    func isBusy(_ project: String) -> Bool { goingBack.contains { shares($0, project) } || running.values.contains { $0.busy && shares($0.info.project, project) } }

    /// The same folder, or one lies in the other: then only one may work or go back at a time.
    private func shares(_ a: String, _ b: String) -> Bool {
        if a == b { return true }
        guard let one = try? folder(a).path, let two = try? folder(b).path else { return false }
        return one == two || one.hasPrefix(two + "/") || two.hasPrefix(one + "/")
    }

    private func reportProject(_ id: String) {
        if let project = try? project(id) { emit(.project(project)) }
    }

    // MARK: - What a folder brings along

    /// The owner's answer counts only for exactly what was there when he gave it.
    private func word(on look: CodeTrust.Look, _ project: String) -> CodeTrustWord {
        guard let said = store.trust(project), said.print == look.print else { return .ask }
        return said.use ? .yes : .no
    }

    /// Not on the main thread: it can be a lot to read.
    private static func look(into folder: URL) async -> CodeTrust.Look? {
        await withCheckedContinuation { done in DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: CodeTrust.look(folder)) } }
    }

    private func lookSoon(_ projects: [String]) {
        Task { @MainActor [weak self] in for project in projects { await self?.lookAgain(project) } }
    }

    @MainActor private func lookAgain(_ project: String) async {
        if let folder = try? folder(project) { learn(await CodeCenter.look(into: folder), of: project) }
    }

    /// Something is new: the page hears it, and an omp that runs starts again before its next request. The one of `asker` is just being started with it.
    private func learn(_ look: CodeTrust.Look?, of project: String, for asker: String? = nil) {
        let isFirst = !looks.keys.contains(project), old: CodeTrust.Look? = looks[project] ?? nil
        looks.updateValue(look, forKey: project)
        guard old != look else { return }
        reportProject(project)
        guard !isFirst else { return }
        renew { $0.project == project && $0.id != asker }
        emit(.abilities)
    }

    /// The answer is about the last look, which is what the page has shown, and not about something that has come since then.
    @MainActor func setTrust(_ id: String, use: Bool) async throws -> CodeProject {
        _ = try folder(id)
        guard let look = looks[id] ?? nil else { throw CodeError(.not_now) }
        store.setTrust(id, CodeTrustSaid(use: use, print: look.print))
        renew { $0.project == id && (use || $0.guarded != true) }
        reportProject(id)
        emit(.abilities)
        await lookAgain(id)
        return try project(id)
    }

    // MARK: - Sessions

    func info(_ id: String) -> CodeSessionInfo? {
        goingAway.contains(id) ? nil : running[id]?.info ?? store.sessions.first { $0.id == id }
    }

    /// The object of a session, made when it is needed for the first time. That starts nothing.
    private func session(_ id: String) throws -> CodeSessioning {
        if let session = running[id] { rested(session); return session }
        guard let info = info(id) else { throw CodeError(.not_now) }
        let session = makeSession(info, self)
        told[id] = info.last?.request
        session.onEvents = { [weak self, weak session] events in if let session { self?.took(events, from: session) } }
        running[id] = session
        return session
    }

    private func change(_ id: String, _ edit: (inout CodeSessionInfo) -> Void) {
        if let session = running[id] { session.change(edit); return }
        guard var info = info(id) else { return }
        edit(&info)
        store.save(info)
        emit(.session(info))
    }

    func newSession(project id: String, name: String?) throws -> CodeSessionInfo {
        _ = try folder(id)
        let session = try store.newSession(project: id, name: name).get()
        emit(.session(session))
        reportProject(id)
        return session
    }

    func rename(_ id: String, _ name: String) throws -> CodeSessionInfo {
        change(id) { $0.name = name }
        return try existing(id)
    }

    private func existing(_ id: String) throws -> CodeSessionInfo {
        guard let info = info(id) else { throw CodeError(.not_now) }
        return info
    }

    @MainActor func removeSession(_ id: String) async throws {
        let project = try existing(id).project, request = running[id]?.request
        await end([id])
        // A request that was cut off here: its copy has to be finished, or nobody could go back in this project any more. If it has none yet,
        // nothing happens: an older copy keeps the list that it has.
        if let request, let place = try? present(project) {
            _ = await restore.after(place, request, free: [])
            emit(.restore(project: project))
        }
        store.removeSession(id)
        gone(id)
        reportProject(project)
    }

    /// Ends their omps and waits until they are gone: what omp still writes must not come after the deletion.
    @MainActor private func end(_ ids: [String]) async {
        goingAway.formUnion(ids)
        let sessions = ids.compactMap { running.removeValue(forKey: $0) }
        guard !sessions.isEmpty else { return }
        await withCheckedContinuation { done in
            var left = sessions.count
            for session in sessions {
                session.onEvents = nil
                untell(notices(of: session))
                session.sleep(within: 1) { left -= 1; if left == 0 { done.resume() } }
            }
        }
    }

    private func gone(_ id: String) {
        goingAway.remove(id); starting.remove(id); seated.remove(id); used[id] = nil; told[id] = nil
        if watched == id { look(at: nil) }
        emit(.sessionGone(id: id))
    }

    private static func notice(of ask: String, in session: String) -> String { "code-ask-\(session)-\(ask)" }
    private func notices(of session: CodeSessioning) -> [String] {
        session.asks.map { CodeCenter.notice(of: $0.id, in: $0.session) } + ["code-done-\(session.info.id)"]
    }

    func items(_ id: String, before: String, limit: Int) throws -> CodeItemPage {
        _ = try existing(id)
        return store.items(session: id, before: before, limit: limit)
    }

    /// Everything a step said, or the last error output of omp.
    func output(_ id: String, item: String?) throws -> CodeOutput {
        _ = try existing(id)
        guard let item else { return CodeOutput(text: running[id]?.errorTail ?? "", cut: false) }
        guard let output = store.output(session: id, item: item) else { throw CodeError(.not_now) }
        return output
    }

    // MARK: - What a request needs

    /// Before omp gets work, so that the text can stay in the composer when something is missing.
    @MainActor private func ready(_ session: CodeSessioning) async throws {
        await repairing?.value
        _ = try folder(session.info.project)
        guard session.pid == nil, session.info.phase != .starting else { return }
        guard omp.state.version != nil else { throw CodeError(.no_omp) }
        _ = try await server(for: session.info, again: false)
        try room(for: session)                          // last: nobody goes to sleep for a request that can't start
    }

    /// Only one request at a time works in a project.
    private func alone(_ session: CodeSessioning) throws {
        let info = session.info
        if goingBack.contains(where: { shares($0, info.project) }) { throw CodeError(.not_now) }
        if running.values.contains(where: { $0 !== session && $0.busy && shares($0.info.project, info.project) }) { throw CodeError(.other_running) }
    }

    /// No omp runs for it.
    private static func off(_ session: CodeSessioning) -> Bool { [.asleep, .broken].contains(session.info.phase) }

    /// At most three omps. One that only waits for the owner makes room.
    private func room(for session: CodeSessioning) throws {
        let others = running.values.filter { $0 !== session && !CodeCenter.off($0) }
        guard others.count >= CodeLimit.working else { return }
        guard let oldest = others.filter(maySleep).min(by: { $0.info.updated < $1.info.updated }) else { throw CodeError(.too_many) }
        putToSleep(oldest)
    }

    /// The port and the models of oMLX (or of another engine), if it answers and has this session's model. Without a key too: only oMLX knows if it needs one.
    @MainActor private func server(for info: CodeSessionInfo, again: Bool) async throws -> (port: Int, models: [CodeModel], own: Bool, other: CodeOther?) {
        var state = omlx.state
        if again || ![.ready, .loading].contains(state.state) { state = await omlx.find(port: nil) }
        guard [.ready, .loading].contains(state.state), let port = state.port else {
            let codes: [CodeOmlx.State: CodeErrorCode] = [.needsKey: .needs_key, .badKey: .bad_key, .missing: .omlx_missing]
            throw CodeError(state.error ?? codes[state.state] ?? .omlx_off)
        }
        // One that is busy gives an empty list: that is no reason to choose another model.
        guard state.models.contains(where: { $0.id == info.model }) else {
            let isSilent = state.state == .loading && state.models.isEmpty
            throw CodeError(isSilent || state.other != nil ? state.error ?? .no_model : .no_model)
        }
        return (port, state.models, state.own == true, state.other)
    }

    /// What omp may use of another engine, if the session's model is one of them. Many engines cut off what is too long, some without a word, and omp, which
    /// begins with more than 10,000 tokens, would lose the beginning of its work. So a model that reads too little is not even known to omp: whoever chooses
    /// it while omp runs starts omp anew, and that ends here too.
    private static func usable(_ models: [CodeModel], for wanted: String, _ other: CodeOther) throws -> [CodeModel] {
        // omp takes a comma in the name of a model for "or else this one", and that one could be a model on the internet.
        let models = models.filter { !$0.id.contains(",") }
        guard let model = models.first(where: { $0.id == wanted }) else { throw CodeError(.no_model) }
        guard model.context >= CodeLimit.leastContext else { throw CodeError(.start_failed, detail: tooLittle(model, other)) }
        return models.filter { $0.context >= CodeLimit.leastContext }
    }

    /// For the person, see `CodeSession.failed`.
    private static func tooLittle(_ model: CodeModel, _ other: CodeOther) -> String {
        // It was asked for a word, and still it rests: some are told to let go of a model at once. Then `context` is only a careful guess.
        if !model.loaded, other.kind != .plain {
            return "Capiz can’t see how much this model can read at once. Load it in \(other.name), then try again."
        }
        let size = model.context.formatted(.number.locale(Locale(identifier: "en_US")))
        return "This model can read too little at once for Code (\(size) tokens). "
            + (other.kind == .plain ? "If it can read more, change the number on the page Models." : "Give it more in \(other.name), for example 32,768.")
    }

    /// Everything for a start of omp, looked at again each time.
    @MainActor func startPlan(for id: String) async -> Result<OmpStartPlan, CodeError> {
        seated.remove(id)
        do {
            await repairing?.value
            guard let session = running[id] else { throw CodeError(.not_now) }
            try room(for: session)
            let info = session.info, project = try folder(info.project)
            var server = try await server(for: info, again: true)
            if server.other != nil, try await omlx.measure(info.model).get() != nil { server = try await self.server(for: info, again: false) }
            let models = try server.other.map { try CodeCenter.usable(server.models, for: info.model, $0) } ?? server.models
            let program = try await omp.verified().get()
            guard let folder = store.sessionFolder(id), let conversation = store.ompSession(id) else { throw CodeError(.not_now) }
            // The look at omp took a moment. If Capiz's own oMLX has got another port meanwhile, its new key must not go out with the old one.
            // For another engine there is none, and nobody is asked for one: the owner may have gone back to oMLX in that moment.
            // Whoever it is has to prove once more that it holds the port. One that is only busy gets some time for that. If the port is lost from here on,
            // `sleepNow` ends this start too.
            seated.insert(id)
            var key = server.other != nil ? "" : nil
            if server.own { key = try await omlx.ownKey(at: server.port, seconds: CodeCenter.patience).get() }
            if server.other != nil, let problem = await omlx.other?.stillThere(at: server.port, seconds: CodeCenter.patience) { throw CodeError(problem == .busy ? .busy : .omlx_off) }
            if !server.own, server.other == nil, let problem = await omlx.stillThere(at: server.port, seconds: CodeCenter.patience) { throw CodeError(problem) }
            // The engine was changed meanwhile. Both the choice and what was found have to be those of the look above: else omp would ask at the port of the one before.
            func isSame() -> Bool {
                let now = omlx.state
                return now.port == server.port && (now.own == true) == server.own && now.other == server.other && omlx.own.map { $0.isChosen == server.own } != false
                    && omlx.other?.who == server.other
            }
            guard isSame() else { throw CodeError(.omlx_off) }
            // Before every start, and as late as possible: what was in the folder a moment ago says nothing.
            let brought = await CodeCenter.look(into: project)
            guard isSame() else { throw CodeError(.omlx_off) }
            learn(brought, of: info.project, for: id)
            let trusted = brought.map { word(on: $0, info.project) == .yes } ?? false
            let prefs = store.prefs
            return .success(OmpStartPlan(program: program, data: store.folder, project: project, folder: folder, ompSession: conversation, mode: info.mode,
                                         model: info.model, thinking: info.thinking, models: models, port: server.port,
                                         contextCap: prefs.contextCap, key: key ?? (omlx.mayHaveKey ? store.withKey { $0 } ?? "" : ""), own: server.own,
                                         other: server.other, version: omp.state.version ?? "", guarded: brought != nil && !trusted, trusted: trusted,
                                         ownSettings: brought?.ownSettings == true,
                                         onlyMac: prefs.onlyMac, webSearch: prefs.webSearch, helpers: prefs.helpers, checkPage: prefs.checkPage,
                                         memory: prefs.memory, skillsOff: store.skillsOff))
        } catch {
            let error = error as? CodeError ?? CodeError(.start_failed)
            Log.info("code: no start, \(error.code.rawValue)")
            return .failure(error)
        }
    }

    @MainActor func isRight(_ plan: OmpStartPlan) async -> Bool {
        // The oMLX app may have ended since omp got its port and key, or its server may have stopped. A new start finds out what is there now, and says it.
        if plan.other == nil, !plan.own { return await omlx.stillThere(at: plan.port, seconds: CodeCenter.patience) == nil }
        guard let other = plan.other, other.kind != .plain, let told = plan.models.first(where: { $0.id == plan.model })?.context else { return true }
        var found = await omlx.find(port: nil)
        // If it does not answer, or not with this model, omp's own request says so better than anything that could be said here.
        guard case .success(let real) = await omlx.measure(plan.model) else { return true }
        if let real { found = real }
        guard found.other == other, let now = found.models.first(where: { $0.id == plan.model }), now.loaded else { return true }
        return now.context >= min(told, plan.contextCap)
    }

    func openLink(_ url: URL) { link(url) }

    // MARK: - Talking to a session

    /// The first key was typed: omp starts already. A broken session waits for "Try again".
    @MainActor func warm(_ id: String) async throws -> CodeSessionInfo {
        let session = try session(id)
        if session.info.phase == .asleep {
            try await ready(session)
            if session.info.phase == .asleep { session.warm() }
        }
        return session.info
    }

    @MainActor func retry(_ id: String) async throws -> CodeSessionInfo {
        let session = try session(id)
        guard session.info.phase == .broken else { return session.info }
        try await ready(session)
        try alone(session)
        if session.info.phase == .broken { session.retry() }
        return session.info
    }

    @MainActor func send(_ id: String, _ message: CodeMessage) async throws -> String {
        let session = try session(id)
        if !session.busy { try await ready(session) }
        try alone(session)                              // right before it starts: `ready` took a moment
        return try await session.send(message)
    }

    @MainActor func stop(_ id: String) async throws -> [CodeWaiting] { try await session(id).stop() }
    @MainActor func unqueue(_ id: String, _ waiting: String) async throws -> CodeWaiting? { try await session(id).unqueue(waiting) }

    /// The open question, for the check whether an answer allows something.
    func ask(_ id: String, _ ask: String) -> CodeAsk? { running[id]?.asks.first { $0.id == ask } }

    /// `because`: why not, in the owner's words. They go to the agent as a message, right after the refusal.
    @MainActor func answer(_ id: String, _ ask: String, _ reply: CodeReply, because: String? = nil) async throws {
        let session = try session(id)
        guard let open = session.asks.first(where: { $0.id == ask }) else { throw CodeError(.ask_gone) }
        guard CodeCenter.fits(reply, open) else { throw CodeError(.bad_request) }
        try await session.answer(ask, reply)
        guard let because = because?.trimmingCharacters(in: .whitespacesAndNewlines), !because.isEmpty else { return }
        // Only words: with "/" in front omp would take them for a command. The refusal counts in any case; if they can't be sent, they go to the composer.
        let words = because.hasPrefix("/") ? "No: " + because : because
        do { _ = try await send(id, CodeMessage(text: words)) } catch { emit(.draft(session: id, text: because)) }
    }

    private static func fits(_ reply: CodeReply, _ ask: CodeAsk) -> Bool {
        switch (reply, ask.kind) {
        case (.cancel, _), (.yes, .confirm), (.form, .form), (.value, .text): return true
        case (.value(let value), .approve), (.value(let value), .choose), (.value(let value), .plan):
            return ask.options?.contains { $0.value == value } ?? false
        default: return false
        }
    }

    /// While omp sleeps the choice is only noted; the next start uses it.
    @MainActor func set(_ id: String, mode: CodeMode) async throws -> CodeSessionInfo {
        let session = try session(id)
        if CodeCenter.off(session) { session.change { $0.mode = mode } } else { try await session.set(mode: mode) }
        return session.info
    }

    @MainActor func set(_ id: String, model: String, thinking: String?) async throws -> CodeSessionInfo {
        let session = try session(id)
        guard omlx.state.models.contains(where: { $0.id == model }) else { throw CodeError(.no_model) }
        if CodeCenter.off(session) {
            session.change { $0.model = model; $0.thinking = thinking ?? $0.thinking }
        } else {
            try await session.set(model: model, thinking: thinking)
        }
        return session.info
    }

    @MainActor func set(_ id: String, plan: Bool) async throws -> CodeSessionInfo {
        let session = try session(id)
        try await ready(session)
        try await session.set(plan: plan)
        return session.info
    }

    @MainActor func goal(_ id: String, _ step: CodeGoalStep) async throws -> CodeSessionInfo {
        let session = try session(id)
        try await ready(session)
        if step != .pause && step != .drop { try alone(session) }       // these two make omp work
        try await session.goal(step)
        return session.info
    }

    @MainActor func compact(_ id: String) async throws -> Bool {
        let session = try session(id)
        try await ready(session)
        return try await session.compact()
    }

    @MainActor func aside(_ id: String, _ question: String) async throws -> String {
        let session = try session(id)
        try await ready(session)
        return try await session.aside(question)
    }

    @MainActor func stopAside(_ id: String) async throws { try await session(id).stopAside() }
    @MainActor func helper(_ id: String, _ helper: String, tell text: String?) async throws -> Bool { try await session(id).helper(helper, tell: text) }

    @MainActor func commands(_ id: String) async throws -> [CodeCommand] {
        let session = try session(id)
        try await ready(session)
        return try await session.commands()
    }

    // MARK: - What sessions report

    private func took(_ events: [CodeEvent], from session: CodeSessioning) {
        for event in events {
            emit(event)
            switch event {
            case .session(let info): follow(info, session)
            case .ask(let ask):
                tell(CodeNotice(id: CodeCenter.notice(of: ask.id, in: ask.session), kind: .prompt, title: CodeCenter.title(session.info),
                                text: "Waiting for your answer.", session: ask.session))
            case .askGone(let session, let id, _): untell([CodeCenter.notice(of: id, in: session)])
            default: break
            }
        }
    }

    /// A session gets its name with its first request.
    static func title(_ info: CodeSessionInfo) -> String { info.name.isEmpty ? "New session" : info.name }

    private func follow(_ info: CodeSessionInfo, _ session: CodeSessioning) {
        rested(session)
        if CodeCenter.off(session) { seated.remove(info.id) }
        if info.phase == .starting { starting.insert(info.id) }
        else if starting.remove(info.id) != nil, !CodeCenter.off(session), running.values.filter({ $0.pid != nil }).count == 1 { onlyOmp() }
        guard [.idle, .asleep, .broken].contains(info.phase), let last = info.last, told[info.id] != last.request else { return }
        told[info.id] = last.request
        reportProject(info.project)
        lookSoon([info.project])                        // the agent may have written settings, programs or servers into it
        // Who pressed "Stop" knows it.
        guard last.state != .stopped || info.phase == .broken else { return }
        let good = last.state == .completed && info.phase != .broken
        tell(CodeNotice(id: "code-done-\(info.id)", kind: .results, title: CodeCenter.title(info),
                        text: good ? "Finished. You can look at the result." : "It could not finish. Please take a look.", session: info.id))
        if watched != info.id || !inFront() { session.change { $0.unread = true } }
    }

    // MARK: - Rest

    /// Nothing may be lost: what omp has going on without an open request would end with it.
    private func maySleep(_ session: CodeSessioning) -> Bool {
        let info = session.info, live = session.live
        return info.phase == .idle && !session.busy && !info.background && session.asks.isEmpty
            && !live.plan.on && live.goal?.state != .active && !live.loop && !live.tidying
    }

    /// An omp does not work, but its plan, goal, loop, question or tidying would end with it. Who wants to change to another engine has to wait for that,
    /// as for a request (`leaving`).
    var isTied: Bool { running.values.contains { !CodeCenter.off($0) && $0.info.phase != .starting && !$0.busy && !maySleep($0) } }

    /// Another engine answers from now on, Capiz's own oMLX has a new port and key, or the oMLX app has ended. Every omp got the old ones, at its start, and
    /// nobody may use them any more: another program can listen there by now. So all of them end. One that rests starts again with the next request. One that
    /// works (only if the port was lost, see `isTied`) says that oMLX is off. An omp that still waits for its port gets the new one.
    func sleepNow() {
        for session in running.values where !CodeCenter.off(session) && seated.contains(session.info.id) {
            if session.busy { Log.info("code: an omp ends, its oMLX is gone"); session.cut(.omlx_off) } else { putToSleep(session) }
        }
    }

    /// Something was done with the session, so its ten minutes start again.
    private func rested(_ session: CodeSessioning) {
        let id = session.info.id
        used[id] = now()
        guard session.info.phase == .idle, timed.insert(id).inserted else { return }
        after(CodeLimit.idleSeconds) { [weak self] in self?.idleOver(id) }
    }

    private func idleOver(_ id: String) {
        guard let session = running[id], session.info.phase == .idle else { timed.remove(id); return }
        let left = (used[id] ?? 0) + CodeLimit.idleSeconds - now()
        if left <= 0, maySleep(session) { timed.remove(id); putToSleep(session); return }
        after(left > 0 ? left : CodeLimit.idleSeconds) { [weak self] in self?.idleOver(id) }
    }

    private func putToSleep(_ session: CodeSessioning) {
        Log.info("code: an idle omp ends")
        session.sleep(within: 5) {}
    }

    // MARK: - Changes, copies and checks

    @MainActor func points(_ project: String) async throws -> [CodeRestorePoint] { await restore.list(try self.project(project)) }

    @MainActor func changes(_ id: String, _ request: Int) async throws -> CodeChanges { await restore.changes(try project(existing(id).project), request) }

    @MainActor func diff(_ id: String, _ request: Int, _ path: String) async throws -> CodeDiff {
        await restore.diff(try project(existing(id).project), request, path)
    }

    @MainActor func lookBack(_ project: String, _ request: Int) async throws -> CodeBackPlan { try await restore.look(try present(project), request).get() }

    /// The folder with the copy from before a request, to show something in it in the Finder.
    @MainActor func saved(_ project: String, _ request: Int) async throws -> URL {
        guard let folder = await restore.saved(try self.project(project), request) else { throw CodeError(.not_now) }
        return folder
    }

    @MainActor func goBack(_ id: String, to request: Int, replaceYours: Bool) async throws -> CodeBackDone {
        await repairing?.value
        let project = try present(id)
        guard !goingBack.contains(where: { shares($0, id) }) else { throw CodeError(.not_now) }
        guard !isBusy(id) else { throw CodeError(.other_running) }
        goingBack.insert(id)
        if let watched, info(watched)?.project == id { _ = try? session(watched) }
        let held = running.values.filter { shares($0.info.project, id) }
        held.forEach { $0.hold(true) }
        let undo = store.nextRequest(project: id)
        let result = await restore.go(project, request, undo: undo, replaceYours: replaceYours)
        held.forEach { $0.hold(false) }
        if case .success(let done) = result {
            for part in done.conversations { await (try? session(part.session))?.wentBack(to: part.request, entry: part.entry) }
        }
        goingBack.remove(id)
        if case .failure(let error) = result, error.code != .back_partly { store.giveBack(request: undo, project: id) }
        emit(.restore(project: id))
        reportProject(id)
        if previewed == id { preview.reload() }
        return try result.get()
    }

    /// The checks of the last request, as the result card has them.
    func lastChecks(_ id: String) -> [CodeCheck] {
        let items = store.items(session: id, before: nil, limit: CodeLimit.items).items + (running[id]?.unsaved ?? [])
        for item in items.reversed() where item.gone != true { if case .result(let result) = item.body { return result.checks } }
        return []
    }

    @MainActor func check(_ id: String, _ ids: [String]?) async throws -> [CodeCheck] {
        let session = try session(id)
        _ = try folder(session.info.project)
        guard !session.busy else { throw CodeError(.not_now) }
        return try await session.check(ids)
    }

    // MARK: - Preview

    @MainActor func findPages(_ id: String) async throws -> CodeFound {
        let project = try present(id)
        let found = await preview.find(project, omp: running.values.filter { $0.info.project == id }.compactMap(\.pid))
        ports[id] = Set(found.ports.map(\.port))
        return found
    }

    func openPreview(_ id: String, path: String) throws -> CodePreviewState {
        preview.open(try present(id), path: path)
        previewed = id
        return preview.state
    }

    /// Only a server that `findPages` has offered for this project.
    func openPreview(_ id: String, port: Int) throws -> CodePreviewState {
        let project = try present(id)
        guard ports[id]?.contains(port) == true else { throw CodeError(.not_now) }
        preview.open(project, port: port)
        previewed = id
        return preview.state
    }

    func placePreview(_ rect: CGRect, radius: Double, visible: Bool) {
        preview.place(rect, radius: max(0, radius), visible: visible && rect.width >= 1 && rect.height >= 1)
    }

    func setPreview(size: CodePreviewState.Size?, point: Bool?, reload: Bool) -> CodePreviewState {
        if size != nil || point != nil { preview.set(size: size, point: point) }
        if reload { preview.reload() }
        return preview.state
    }

    func closePreview() { preview.close(); previewed = nil }

    /// For skills, connected tools and omp's own settings.
    var ompFolder: URL { store.folder.appendingPathComponent("omp", isDirectory: true) }

    /// `CodeSession` calls it one at a time. The path comes from the model, and what the page says from the page: both are only text.
    @MainActor func checkPage(_ path: String?, for session: String) async -> CodeToolAnswer {
        guard let info = info(session), let project = try? present(info.project) else {
            return CodeToolAnswer(text: "The folder of this project is not there any more.", isError: true)
        }
        let root = URL(fileURLWithPath: project.path, isDirectory: true)
        var page = path?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if page.isEmpty { page = (previewed == project.id ? preview.state.path : nil) ?? "index.html" }
        // Two ways to write it that models like.
        if page.hasPrefix("./") { page = String(page.dropFirst(2)) } else if page.hasPrefix("/") { page = CodeFiles.relative(page, to: root) ?? page }
        guard CodeFiles.opens(page, in: root) == .page else {
            return CodeToolAnswer(text: "There is no page \(CodeAbilities.line(page, 200)) in this project. The path has to be that of an .html file inside it.", isError: true)
        }
        return CodeToolAnswer(text: CodeCenter.words(on: await preview.probe(project, path: page), CodeAbilities.line(page, 200)))
    }

    /// Each finding is a line of its own, that is how the page shows them.
    private static func words(on seen: CodePageProbe, _ page: String) -> String {
        let most = 10, phone = 390                      // as wide as the web view of `probe`
        var lines = seen.opened ? [] : ["\(page) did not open."]
        if !seen.missing.isEmpty {
            let files = seen.missing.prefix(most).map { CodeAbilities.line($0, 200) } + (seen.missing.count > most ? ["and \(seen.missing.count - most) more"] : [])
            lines.append((seen.missing.count == 1 ? "This file did not load: " : "These files did not load: ") + files.joined(separator: ", "))
        }
        lines += seen.errors.prefix(most).map { (seen.opened ? "Script error: " : "") + CodeAbilities.line($0, 300) }
        if seen.opened, seen.width > phone + 1 { lines.append("The page is \(seen.width) points wide on a phone that has \(phone).") }
        return lines.isEmpty ? "\(page) opens, all its files load, there are no script errors, and it fits a phone." : lines.joined(separator: "\n")
    }

    // MARK: - Abilities

    /// omp reads all of it only when it starts, so whoever runs starts again before the next request.
    private func renew(_ isConcerned: @escaping (CodeSessionInfo) -> Bool = { _ in true }) {
        Task { @MainActor [weak self] in self?.running.values.filter { isConcerned($0.info) }.forEach { $0.renew() } }
    }

    /// Without a project it counts for all of them.
    private func changed(in project: String? = nil) {
        renew { project == nil || $0.project == project }
        emit(.abilities)
    }

    private func need<T>(_ part: T?) throws -> T {
        guard let part else { throw CodeError(.not_now) }
        return part
    }

    @MainActor func abilities(_ id: String?) async throws -> CodeAbilitiesList {
        let abilities = try need(abilities)
        if let id, !looks.keys.contains(id) { await lookAgain(id) }
        let project = try id.map(project), folder = try id.map(folder)
        return CodeAbilitiesList(skills: abilities.skills(project: folder, off: store.skillsOff), servers: abilities.servers(project: folder),
                                 trust: project?.trust, brings: project?.brings)
    }

    func setSkill(_ name: String, on: Bool) {
        store.skillsOff = store.skillsOff.filter { $0 != name } + (on ? [] : [name])
        changed()
    }

    func addServer(_ server: CodeServer) throws { try need(abilities).add(server); changed() }
    func setServer(_ name: String, on: Bool) throws { try need(abilities).set(name, on: on); changed() }
    func removeServer(_ name: String) throws { try need(abilities).remove(name); changed() }

    /// Without a project the owner's own, for all of them.
    func rules(_ id: String?) throws -> CodeRules { try need(abilities).rules(id.map(folder)) }
    func setRules(_ id: String?, _ text: String) throws -> CodeRules {
        let rules = try need(abilities).setRules(id.map(folder), text)
        changed(in: id)
        return rules
    }

    func lessons(_ id: String) throws -> [CodeLesson] { try need(abilities).lessons(folder(id)) }
    func forget(_ id: String, _ lesson: String) throws -> Bool {
        let isGone = try need(abilities).forget(folder(id), lesson)
        if isGone { changed(in: id) }
        return isGone
    }

    /// Without omp there is nobody to ask.
    @MainActor func runningServices() async throws -> [CodeService] {
        let services = try need(services)
        guard omp.state.version != nil else { return [] }
        let places = store.projects.compactMap { project in (try? folder(project.id)).map { (id: project.id, path: $0.path) } }
        return try await services.list(seat()).map { service in
            var service = service
            let path = (service.folder as NSString).expandingTildeInPath
            service.project = places.first { $0.path == path }?.id
            return service
        }
    }

    @MainActor func stopService(_ name: String, folder: String) async throws -> Bool {
        let stopped = try await need(services).stop(name, folder: folder, seat())
        if stopped { emit(.abilities) }
        return stopped
    }

    @MainActor private func seat() async throws -> CodeServices.Seat {
        CodeServices.Seat(program: try await omp.verified().get(), neutral: store.folder.appendingPathComponent("neutral", isDirectory: true), environment: await environment())
    }

    // MARK: - Looking things up, and versions

    func find(_ text: String) -> CodeFindings { CodeSearch.find(text, in: store) }

    func picture(_ id: String, _ item: String, _ n: Int) throws -> CodeImage { try need(session(id).picture(item, n)) }

    @MainActor func versions(_ id: String) async throws -> CodeGitState { try await need(git).look(folder(id)).get() }

    /// Both only while nothing works in the folder: half a change is no version.
    @MainActor func beginVersions(_ id: String, text: String? = nil) async throws -> CodeGitState {
        guard !isBusy(id) else { throw CodeError(.other_running) }
        return try await need(git).begin(folder(id), text: text).get()
    }

    @MainActor func saveVersion(_ id: String, _ text: String) async throws -> CodeGitState {
        guard !isBusy(id) else { throw CodeError(.other_running) }
        return try await need(git).save(folder(id), text: text).get()
    }

    // MARK: - Quit

    /// nil: nothing works, so nobody has to be asked.
    func leaving(_ how: CodeLeaving) -> CodeQuestion? {
        let names = running.values.filter(\.busy).map { CodeCenter.title($0.info) }
        guard let first = names.first else { return nil }
        let what = names.count == 1 ? "“\(first)”" : "\(names.count) sessions"
        let verb: String, message: String
        switch how {
        case .quit: verb = "Quit"; message = "The work stops. What was written so far stays."
        case .close: verb = "Close"; message = "Capiz quits then, and the work stops. What was written so far stays."
        case .reload: verb = "Reload"; message = "The work goes on. Only the window is drawn again."
        }
        return CodeQuestion(title: "Code is still working on \(what). \(verb) anyway?", message: message, button: "\(verb) Anyway",
                            kind: "code-\(verb.lowercased())")
    }

    /// Ends every omp and waits for that here, because Capiz is about to be gone. A link takes up to twice the time it is given, so it gets
    /// a bit less than half. What is left ends by itself when the pipes close.
    func endAll(within seconds: TimeInterval = 3) {
        let left = running.values.filter { $0.pid != nil }
        guard !left.isEmpty else { return }
        var open = Dictionary(uniqueKeysWithValues: left.map { ($0.info.id, $0.pid ?? 0) })
        for session in left { let id = session.info.id; session.sleep(within: seconds * 0.45) { open[id] = nil } }
        let end = Date().addingTimeInterval(seconds)
        while !open.isEmpty, Date() < end {
            RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.02))
            open = open.filter { kill($0.value, 0) == 0 }
        }
        Log.info("code: ended \(left.count - open.count) of \(left.count) omp")
    }
}

// MARK: - What waits for the next batch

/// Of what is replaced anyway only the newest is kept, in the place of the first, so a slow page never gets more than it can draw.
struct CodeOutbox {
    private var events: [CodeEvent] = []
    private var places: [String: Int] = [:]
    var count: Int { events.count }

    mutating func add(_ event: CodeEvent) {
        let key = CodeOutbox.key(event)
        if let at = places[key] { events[at] = CodeOutbox.joined(events[at], event); return }
        places[key] = events.count
        events.append(event)
    }

    mutating func take() -> [CodeEvent] {
        defer { events = []; places = [:] }
        return events
    }

    mutating func keep(_ wanted: (CodeEvent) -> Bool) { take().filter(wanted).forEach { add($0) } }

    /// The thing an event is about.
    private static func key(_ event: CodeEvent) -> String {
        switch event {
        case .omp: return "omp"
        case .omlx: return "omlx"
        case .key: return "key"
        case .preview: return "preview"
        case .point: return "point"
        case .project(let project): return "project \(project.id)"
        case .projectGone(let id): return "project \(id)"
        case .session(let session): return "session \(session.id)"
        case .sessionGone(let id): return "session \(id)"
        case .ask(let ask): return "ask \(ask.session) \(ask.id)"
        case .askGone(let session, let id, _): return "ask \(session) \(id)"
        case .item(let session, let item): return "item \(session) \(item.id)"
        case .text(let session, let id, _), .out(let session, let id, _): return "item \(session) \(id)"
        case .live(let session, _): return "live \(session)"
        case .check(let session, let request, let check): return "check \(session) \(request) \(check.id)"
        case .commands(let session): return "commands \(session)"
        case .aside(let session, let id, _, _, _): return "aside \(session) \(id)"
        case .draft(let session, _, _): return "draft \(session)"
        case .restore(let project): return "restore \(project)"
        case .abilities: return "abilities"
        }
    }

    private static func joined(_ old: CodeEvent, _ new: CodeEvent) -> CodeEvent {
        switch (old, new) {
        case (.text(let session, let id, let one), .text(_, _, let two)): return .text(session: session, id: id, add: one + two)
        case (.item(let session, var item), .text(_, _, let add)):
            if case .answer(var answer) = item.body { answer.text += add; item.body = .answer(answer) }
            if case .thinking(var thinking) = item.body { thinking.text += add; item.body = .thinking(thinking) }
            return .item(session: session, item)
        case (.item(let session, var item), .out(_, _, let tail)):
            if case .step(var step) = item.body { step.tail = tail; item.body = .step(step) }
            return .item(session: session, item)
        case (.live(let session, let one), .live(_, let two)): return .live(session: session, set: one.merging(two) { $1 })
        case (.aside(let session, let id, let one, let ended, let error), .aside(_, _, let two, let ends, let later)):
            let add = one == nil && two == nil ? nil : (one ?? "") + (two ?? "")
            return .aside(session: session, id: id, add: add, done: ended || ends, error: later ?? error)
        default: return new
        }
    }
}
