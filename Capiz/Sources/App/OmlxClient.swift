import AppKit
import Foundation

/// Finds oMLX on this Mac, lists its models and loads one when the owner picks it. Only 127.0.0.1. Capiz changes no setting of
/// oMLX and never unloads a model.
///
/// The key is for the running oMLX app and for nobody else. `/health` (asked without a key) has to look like oMLX, the process it names has to
/// hold the port (`ListenerOwner`), and everybody who listens on that port has to be the app or a child of it: any program can say the right
/// words and name itself. A server that was started in another way is used too, but only while no app runs and no key is stored: a stored key says
/// that the owner's oMLX asks for one, so a server that wants none is not his.
///
/// If the owner chose Capiz's own oMLX (`own`), only that one is looked at. Its own key goes there, only while it is the very process that Capiz
/// started and nobody else listens on its port. Neither key ever goes to the other one.
///
/// If the owner chose another engine (`other`), only that one is looked at, by `SetupOther`. Then neither key goes anywhere, and nothing is loaded from here.
final class OmlxClient: OmlxFinding {
    /// Where to look. Tests put in their own, so that they never touch the real oMLX.
    struct Places {
        var app: () -> Int32?           // the running app
        var installed: () -> Bool
        var standardPort: Int
        // Not the copy that Capiz gets for itself, nor its image while that is open.
        static let mac = Places(app: { NSRunningApplication.runningApplications(withBundleIdentifier: CodeOmlx.app).first { !isCopy($0.bundleURL) }?.processIdentifier },
                                installed: { NSWorkspace.shared.urlsForApplications(withBundleIdentifier: CodeOmlx.app).contains { !isCopy($0) } },
                                standardPort: 8000)
        private static func isCopy(_ url: URL?) -> Bool { url?.pathComponents.contains("engine.noindex") == true }
    }

    private(set) var state = CodeOmlx(state: .unknown)
    var onChange: ((CodeOmlx) -> Void)?
    var onGone: (() -> Void)?

    /// Capiz's own oMLX (`SetupCenter`). Without it, or while it is not chosen, everything is about the app.
    weak var own: OmlxOwn?
    /// Another engine that the owner uses instead of oMLX.
    var other: OmlxOther? { own?.other }

    private let store: CodeStore
    private let places: Places
    // Main thread only, like `state`.
    private var server: Server?
    private var round = 0               // only the newest search may show what it found
    private var stored = 0              // the last round whose result stands in `state`
    private var overtaken: [CheckedContinuation<CodeOmlx, Never>] = []      // searches that wait for the result of a newer one
    private var picked: String?         // the model that is being loaded for the owner
    private var ending: (app: Int32, source: DispatchSourceProcess)?        // tells when the app ends that was found last

    private static let healthSeconds = 5.0
    /// Loading a big model from a slow disk. Only a test waits less.
    var loadSeconds = 1_800.0
    /// The app starts its server again, for example after a change of its settings.
    var restartSeconds = 20.0

    private enum Owner: Equatable { case app, own(OmlxSeat), other }
    private struct Server {
        var port: Int, pid: Int32, owner = Owner.other
        var isApp: Bool { owner == .app }
        var isOwn: Bool { if case .own = owner { return true }; return false }
    }

    /// What `find` found belongs to the oMLX app. Else omp gets no key either.
    var mayHaveKey: Bool { isFound && server?.isApp == true }
    /// Proved again each time: this is the last moment before the key goes out.
    func ownKey(at port: Int, seconds: Double) async -> Result<String, CodeError> {
        guard case .own(let seat)? = await MainActor.run(body: { isFound ? server?.owner : nil }) else { return .failure(CodeError(.omlx_off)) }
        switch await proof(of: .own(seat), at: port, seconds) {
        case .yes: return .success(seat.key)
        case .busy: return .failure(CodeError(.busy))
        case .no: return .failure(CodeError(.omlx_off))
        }
    }
    /// omp asks at the port of the app without another look of Capiz, so this is what a request to an omp that runs has to wait for: the same proof as for everything
    /// else that gets the key. While the app starts its server again nobody listens there, which says nothing yet.
    func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? {
        var until: Double?
        while true {
            let (app, found) = await MainActor.run { (places.app(), isFound && !store.hasKey ? server : nil) }
            // A server that was started without the app: there is no key, and it counts as long as in `look`.
            guard let app else { return found.map { $0.owner == .other && $0.port == port && ListenerOwner.process($0.pid, listensOn: port) } == true ? nil : .omlx_off }
            switch await proof(of: .app, at: port, seconds) {
            case .yes: return nil
            case .busy: return .busy
            case .no: break
            }
            let now = ProcessInfo.processInfo.systemUptime, limit = until ?? now + restartSeconds
            until = limit
            guard now < limit, await MainActor.run(body: { places.app() == app && other == nil && own?.isChosen != true }),
                  ListenerOwner.listeners(on: port).isEmpty else { return .omlx_off }
            do { try await Task.sleep(nanoseconds: 200_000_000) } catch { return .busy }
        }
    }
    /// What was found still counts: the owner has not chosen the other oMLX or another engine, and Capiz's own one was not started again.
    private var isFound: Bool {
        guard let server, other == nil else { return false }
        if case .own(let seat) = server.owner { return own?.isChosen == true && own?.seat == seat }
        return own?.isChosen != true
    }

    init(store: CodeStore, places: Places = .mac) {
        self.store = store
        self.places = places
    }
    deinit { ending?.source.cancel() }

    // MARK: - Finding

    func find(port asked: Int?) async -> CodeOmlx {
        if let other = await MainActor.run(body: { other }) { return await find(other) }
        if let own = await MainActor.run(body: { own?.isChosen == true ? own : nil }) { return await find(own) }
        let (mine, app, known) = await MainActor.run { begin() }
        let own = app.map(OmlxClient.ports(below:)) ?? []
        let ports = asked.map { [$0] } ?? (own + [known, places.standardPort].compactMap { $0 }).reduce(into: []) { if !$0.contains($1) { $0.append($1) } }
        var other: Int?, silent: Int?
        for port in ports {
            switch await look(at: port) {
            case .omlx(let server, let ready): return await finish(mine, await models(of: server, ready), server)
            case .other: other = other ?? port
            case .silent: if own.contains(port) { silent = port }
            case .nobody: break
            }
        }
        // oMLX itself holds the port but does not answer: it does that while it loads a big model.
        if let silent { return await finish(mine, CodeOmlx(state: .loading, port: silent, error: .busy), nil) }
        if let port = other, asked != nil || app != nil { return await finish(mine, CodeOmlx(state: .missing, port: port, error: .omlx_other), nil) }
        let installed = await MainActor.run { app != nil || places.installed() }
        return await finish(mine, installed || asked != nil ? CodeOmlx(state: .off, port: asked, error: .omlx_off)
                                                            : CodeOmlx(state: .missing, error: .omlx_missing), nil)
    }

    /// Capiz's own oMLX, which is started if needed. Nobody else is asked anything, and what goes wrong here is never the owner's key.
    private func find(_ own: OmlxOwn) async -> CodeOmlx {
        let (mine, isComing) = await MainActor.run { begin(own) }
        if isComing { return await finish(mine, CodeOmlx(state: .missing, own: true), nil) }
        if let seat = await own.ready() {
            await MainActor.run { store.hide(seat.key) }            // before anybody gets it
            // Somebody else on its port is not even asked for `/health`, and one that takes no connection would not answer that either.
            let proof = await OmlxClient.proof(seat, patience: OmlxClient.healthSeconds), found = proof == .yes ? await look(at: seat.port) : proof == .busy ? .silent : .nobody
            switch found {
            case .omlx(let server, let ready): return await finish(mine, await models(of: server, ready), server)
            case .silent where OmlxClient.seemsToHold(seat): return await finish(mine, CodeOmlx(state: .loading, port: seat.port, error: .busy, own: true), nil)
            default: break
            }
        }
        return await finish(mine, CodeOmlx(state: .off, error: .omlx_off, own: true), nil)
    }

    /// Another engine: neither the app nor Capiz's own oMLX is asked anything. What `finish` gets has no server, so there is nothing a key could go to.
    private func find(_ other: OmlxOther) async -> CodeOmlx {
        let mine = await MainActor.run { begin(other) }
        var found = await other.look()
        if found.other == nil { found.other = await MainActor.run { other.who } }
        return await finish(mine, found, nil)
    }

    func measure(_ model: String) async -> Result<CodeOmlx?, CodeError> {
        guard let other = await MainActor.run(body: { other }) else { return .success(nil) }
        switch await other.wake(model) {
        case .failure(let error): return .failure(error)
        case .success(let isNew): return .success(isNew ? await find(port: nil) : nil)
        }
    }

    private func begin(_ other: OmlxOther) -> Int {
        round += 1
        if state.other != other.who || [.unknown, .off, .missing].contains(state.state) { show(CodeOmlx(state: .searching, other: other.who)) }
        return round
    }

    private func begin(_ own: OmlxOwn) -> (Int, Bool) {
        round += 1
        guard !own.isComing else { return (round, true) }
        if own.seat == nil || state.own != true || [.unknown, .off, .missing].contains(state.state) { show(CodeOmlx(state: .searching, own: true)) }
        return (round, false)
    }

    private func begin() -> (Int, Int32?, Int?) {
        round += 1
        // Once it was found, looking again (before each start of omp, after a new key) must not throw the page back to the first step.
        if state.other != nil || [.unknown, .off, .missing].contains(state.state) { show(CodeOmlx(state: .searching)) }
        return (round, places.app(), store.omlxPort)
    }

    /// Every search ends here. One that was overtaken comes back with the result of the newer one, and not before that is stored: whoever asked reads
    /// `state` or takes a key next, and both would still be those of an old search.
    @MainActor private func finish(_ mine: Int, _ found: CodeOmlx, _ from: Server?) async -> CodeOmlx {
        guard mine == round else { return stored == round ? state : await withCheckedContinuation { overtaken.append($0) } }
        // Another engine was chosen or left during the look: this is about the wrong one, and a chat could go there.
        if found.other != other?.who { return await find(port: nil) }
        server = from
        if let from, !from.isOwn { store.omlxPort = from.port }
        if from?.isApp == true, let app = places.app() { watch(app) }
        keep(found)
        return state
    }

    /// The kernel tells at once when the app ends, however it ends. Its server is another process, so starting only that one again says nothing here.
    private func watch(_ app: Int32) {
        guard app != ending?.app else { return }
        if ending != nil { gone() }         // the one before it has ended, or is about to
        let source = DispatchSource.makeProcessSource(identifier: app, eventMask: .exit, queue: .main)
        source.setEventHandler { [weak self] in if self?.ending?.app == app { self?.gone() } }
        source.resume()
        ending = (app, source)
    }

    private func gone() {
        ending?.source.cancel()
        ending = nil
        // While something else is used nobody knows the port of the app: they all ended when that was chosen.
        if other == nil, own?.isChosen != true { onGone?() }
    }

    /// The result of this round. While oMLX loads something it is looked at again, because nobody else tells how that ends. With Capiz's own one also
    /// while it answers and loads a model for somebody else, for example for omp; `loaded` tells the end of what Capiz asked for.
    private func keep(_ found: CodeOmlx) {
        let mine = round
        stored = mine
        show(found)
        let waiting = overtaken
        overtaken = []
        waiting.forEach { $0.resume(returning: state) }
        guard found.state == .loading || found.own == true && picked == nil && found.models.contains(where: \.loading) else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in
            guard let self, self.round == mine else { return }
            Task { await self.find(port: found.own == true || found.other != nil ? nil : found.port) }
        }
    }

    private func show(_ next: CodeOmlx) {
        let next = marked(next)
        guard next != state else { return }
        state = next
        onChange?(next)
    }

    /// While a model is being loaded for the owner, every other look at oMLX says so too.
    private func marked(_ found: CodeOmlx) -> CodeOmlx {
        guard let picked, found.state == .ready, found.other == nil, let i = found.models.firstIndex(where: { $0.id == picked }) else { return found }
        var found = found
        found.state = .loading
        found.models[i].loading = true
        return found
    }

    private enum Found { case omlx(Server, ready: Bool), other, silent, nobody }

    private func look(at port: Int) async -> Found {
        switch await ask(port, "/health", seconds: OmlxClient.healthSeconds) {
        case .failure(let miss): return miss == .silent ? .silent : .nobody
        case .success(let answer):
            guard [200, 503].contains(answer.status), let body = answer.json as? [String: Any], body.keys.contains("engine_pool"),
                  let status = body["status"] as? String, ["healthy", "loading"].contains(status),
                  let pid = CodeField.int(body["pid"]).flatMap({ Int32(exactly: $0) }), ListenerOwner.process(pid, listensOn: port) else { return .other }
            let owner = await owner(of: port)
            if owner == .other, await MainActor.run(body: { own?.isChosen == true || places.app() != nil || store.hasKey }) { return .other }
            return .omlx(Server(port: port, pid: pid, owner: owner), ready: status == "healthy")
        }
    }

    // MARK: - Models

    private func models(of server: Server, _ ready: Bool = true) async -> CodeOmlx {
        var found = await list(of: server)
        if !ready, found.state == .ready { found.state = .loading; found.error = .busy }
        guard server.isOwn else { return found }
        // It refused its key, or it does not speak like oMLX: the owner can do nothing about it but start it again.
        if found.state == .missing { found.state = .off; found.error = .omlx_off }
        found.own = true
        // Only what Capiz loaded itself: whatever else lies in the folder of models is not offered, and so never loaded.
        return await MainActor.run { [found] in
            var found = found
            found.models = found.models.compactMap { model in own?.name(of: model.id).map { var model = model; model.name = $0; return model } }
            return found
        }
    }

    private func list(of server: Server) async -> CodeOmlx {
        func state(_ state: CodeOmlx.State, _ error: CodeErrorCode?) -> CodeOmlx { CodeOmlx(state: state, port: server.port, error: error) }
        switch await ask(server.port, "/v1/models/status", keyFor: server, seconds: 15) {
        case .failure(let miss): return miss == .silent ? state(.loading, .busy) : state(.off, .omlx_off)
        case .success(let answer):
            switch answer.status {
            case 200:
                guard let list = (answer.json as? [String: Any])?["models"] as? [[String: Any]] else { return state(.missing, .omlx_other) }
                return CodeOmlx(state: .ready, port: server.port, models: list.compactMap(OmlxClient.model))
            case 401, 403: return !server.isApp ? state(.missing, .omlx_other) : answer.hadKey ? state(.badKey, .bad_key) : state(.needsKey, .needs_key)
            case 503: return state(.loading, .busy)
            default: return state(.off, .omlx_off)
            }
        }
    }

    /// One line of `/v1/models/status`; nil for those that can't write (search, speech), and for hidden ones and helpers of oMLX.
    static func model(_ m: [String: Any]) -> CodeModel? {
        guard let id = m["id"] as? String, CodeField.text(1...300).accepts(id), let kind = m["model_type"] as? String, ["llm", "vlm"].contains(kind),
              CodeField.bool(m["is_hidden"]) != true, CodeField.bool(m["is_helper"]) != true else { return nil }
        let context = [m["max_context_window"], m["model_context_length"]].compactMap { CodeField.int($0) }.first { $0 > 0 } ?? 32_768
        // "on" is the switch of models that have no levels; omp needs a level, and those models take any as "on".
        let words = (m["reasoning_levels"] as? [Any] ?? []).compactMap { $0 as? String }.map { $0 == "on" ? "medium" : $0 }
        let levels = codeThinkingLevels.filter(words.contains)
        let alias = m["model_alias"] as? String ?? ""
        return CodeModel(id: id, name: alias.isEmpty ? id : alias, loaded: CodeField.bool(m["loaded"]) == true, loading: CodeField.bool(m["is_loading"]) == true,
                         sees: kind == "vlm", context: context, thinking: levels.isEmpty ? ["off"] : levels)
    }

    /// Loading takes seconds to minutes. This answers after a second at the latest; how it ended comes through `onChange`.
    func load(_ model: String) async -> CodeOmlx {
        if await MainActor.run(body: { !isFound }) { _ = await find(port: nil) }
        guard let server = await MainActor.run(body: { startLoading(model) }) else { return await MainActor.run { state } }
        return await withCheckedContinuation { answer in
            let once = CodeOnce { answer.resume(returning: self.state) }
            Task { [self] in
                let error = await finishLoading(model, server)
                // The owner took another engine meanwhile: how this ended does not matter to anybody any more.
                if await MainActor.run(body: { other != nil }) { await MainActor.run { picked = nil; once.run() }; return }
                let after = await models(of: server)
                await MainActor.run { loaded(after, error); once.run() }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 1) { once.run() }
        }
    }

    /// nil: there is nothing to do, or it can't be done; `state` says why.
    private func startLoading(_ model: String) -> Server? {
        guard let server, [.ready, .loading].contains(state.state) else { return nil }
        var next = state
        next.error = nil
        if picked != nil { next.error = picked == model ? nil : .busy; show(next); return nil }
        guard let entry = state.models.first(where: { $0.id == model }) else { next.error = .no_model; show(next); return nil }
        if entry.loaded { show(next); return nil }
        picked = model
        show(next)
        return server
    }

    private func finishLoading(_ model: String, _ server: Server) async -> CodeErrorCode? {
        let letters = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        let name = model.addingPercentEncoding(withAllowedCharacters: letters) ?? ""
        switch await ask(server.port, "/v1/models/\(name)/load", post: true, keyFor: server, seconds: loadSeconds) {
        case .failure(let miss): return miss == .silent ? .busy : .omlx_off
        case .success(let answer):
            switch answer.status {
            case 200: return nil
            case 401, 403: return server.isOwn ? .omlx_off : !server.isApp ? .omlx_other : answer.hadKey ? .bad_key : .needs_key
            case 404: return .no_model
            case 409, 503: return .busy
            case 507: return .no_memory
            default: return .model_error
            }
        }
    }

    private func loaded(_ after: CodeOmlx, _ error: CodeErrorCode?) {
        picked = nil
        guard other == nil else { return }
        var after = after
        after.error = after.error ?? error
        round += 1                      // a search that began before this is out of date
        keep(after)
    }

    // MARK: - Asking

    private struct Answer {
        var status: Int
        var body: Data
        var hadKey: Bool
        var json: Any? { try? JSONSerialization.jsonObject(with: body) }
    }

    /// `keyFor`: ask only if that process still holds the port. The stored key, if there is one, goes only to the app, the other one only to
    /// Capiz's own oMLX, and neither of them is asked at all if it is not the same any more. While it takes no connection this waits as long as for an answer.
    private func ask(_ port: Int, _ path: String, post: Bool = false, keyFor server: Server? = nil, seconds: Double) async -> Result<Answer, CodeWeb.Miss> {
        guard let url = URL(string: "http://127.0.0.1:\(port)\(path)") else { return .failure(.unreachable) }
        var request = URLRequest(url: url)
        request.httpMethod = post ? "POST" : "GET"
        var hadKey = false
        if let server {
            guard ListenerOwner.process(server.pid, listensOn: port) else { return .failure(.unreachable) }
            // A key goes only where a connection surely ends up now.
            if server.owner != .other {
                let proof = await proof(of: server.owner, at: port, seconds)
                guard proof == .yes else { return .failure(proof == .busy ? .silent : .unreachable) }
            }
            let withKey: URLRequest? = await MainActor.run { [request] in
                func signed(_ key: String) -> URLRequest { var request = request; request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization"); return request }
                switch server.owner {
                case .app: return store.withKey(signed)
                case .own(let seat): return signed(seat.key)
                case .other: return nil
                }
            }
            if let withKey { request = withKey; hadKey = true }
        }
        return await CodeWeb.ask(request, seconds: seconds, local: true).map { Answer(status: $0.status, body: $0.body, hadKey: hadKey) }
    }

    // MARK: - Ports

    /// Whose port this is now. While Capiz's own oMLX is chosen the app is a stranger, and the other way round.
    private func owner(of port: Int) async -> Owner {
        let (isOwn, seat, app) = await MainActor.run { own?.isChosen == true ? (true, own?.seat, nil) : (false, nil, places.app()) }
        if isOwn {
            guard let seat, seat.port == port, OmlxClient.holds(seat) else { return .other }
            return .own(seat)
        }
        guard let app, OmlxClient.isHeld(port, by: app) else { return .other }
        return .app
    }

    /// A connection ends up in the one that was found there. That can take a while, so afterwards it has to be the same process still, and the one that the
    /// owner uses.
    private func proof(of owner: Owner, at port: Int, _ seconds: Double) async -> ListenerOwner.Proof {
        func pid() async -> Int32? {
            await MainActor.run {
                guard other == nil else { return nil }
                switch owner {
                case .own(let seat): return own?.isChosen == true && own?.seat == seat && seat.port == port ? seat.pid : nil
                case .app: return own?.isChosen != true ? places.app() : nil
                case .other: return nil
                }
            }
        }
        guard let first = await pid() else { return .no }
        var since: UInt64?
        if case .own(let seat) = owner { since = seat.started }
        let proof = await ListenerOwner.proof(port, by: first, since: since, patience: seconds)
        return await pid() == first ? proof : .no
    }

    /// Only this process and what it started listen on this port, and a connection ends up there (`ListenerOwner.proof`). A server that takes no connection just
    /// now, because it loads something big, still counts: before a key or somebody's words go out, only `proof` does.
    static func isHeld(_ port: Int, by pid: Int32) -> Bool { ListenerOwner.proof(port, by: pid) != .no }

    /// Capiz's own oMLX is still the process that Capiz started, and nobody but it listens on its port. The root is the engine and never Capiz:
    /// omp and every program that omp starts are below Capiz too.
    static func holds(_ seat: OmlxSeat) -> Bool { started(seat.pid) == seat.started && isHeld(seat.port, by: seat.pid) }

    /// The same, only by looking: for a program of which it is not known yet whether Capiz may connect to it at all.
    static func seemsToHold(_ seat: OmlxSeat) -> Bool { started(seat.pid) == seat.started && ListenerOwner.isAlone(on: seat.port, seat.pid) }

    /// The same for the last moment before something goes out, as long as that may wait.
    static func proof(_ seat: OmlxSeat, patience: Double) async -> ListenerOwner.Proof {
        await ListenerOwner.proof(seat.port, by: seat.pid, since: seat.started, patience: patience)
    }

    static func started(_ pid: Int32) -> UInt64? { ListenerOwner.started(pid) }
    static func listeners(on port: Int) -> [Int32] { ListenerOwner.listeners(on: port) }

    /// The process itself, the one that started it, and so on. Also those of other users, so nobody hides behind a program that runs as root.
    static func parents(of pid: Int32) -> [Int32] {
        var line = [pid]
        while line.count < 64 {
            var info = proc_bsdshortinfo()
            let size = Int32(MemoryLayout<proc_bsdshortinfo>.size)
            guard proc_pidinfo(line[line.count - 1], PROC_PIDT_SHORTBSDINFO, 0, &info, size) == size, info.pbsi_ppid > 1 else { break }
            line.append(Int32(bitPattern: info.pbsi_ppid))
        }
        return line
    }

    /// Where a process or one of its children listens (the server of oMLX is a child of the app).
    static func ports(below pid: Int32) -> [Int] {
        ListenerOwner.family(of: pid).flatMap(ListenerOwner.ports).reduce(into: []) { if !$0.contains($1), $0.count < 8 { $0.append($1) } }
    }
}

/// Runs its body the first time only. Main thread only, hence "unchecked".
private final class CodeOnce: @unchecked Sendable {
    private var body: (() -> Void)?
    init(_ body: @escaping () -> Void) { self.body = body }
    func run() { let now = body; body = nil; now?() }
}

/// One small question over HTTP: no cookies, no cache, no redirects, a limit for the answer. Also used by `OmpInstall`.
enum CodeWeb {
    enum Miss: Error { case unreachable, silent }
    struct Answer { var status: Int; var body: Data; var header: (String) -> String? }

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    }

    /// `local`: never through a proxy, which would see the key.
    static func settings(local: Bool) -> URLSessionConfiguration {
        let settings = URLSessionConfiguration.ephemeral
        settings.urlCache = nil
        settings.httpCookieStorage = nil
        settings.httpCookieAcceptPolicy = .never
        settings.httpShouldSetCookies = false
        settings.urlCredentialStorage = nil
        if local {
            settings.connectionProxyDictionary = ["HTTPEnable": 0, "HTTPSEnable": 0, "SOCKSEnable": 0, "ProxyAutoConfigEnable": 0, "ProxyAutoDiscoveryEnable": 0]
        }
        return settings
    }

    static func ask(_ request: URLRequest, seconds: Double, local: Bool, limit: Int = 4 << 20) async -> Result<Answer, Miss> {
        let settings = settings(local: local)
        settings.timeoutIntervalForRequest = seconds
        settings.timeoutIntervalForResource = seconds
        var request = request
        request.timeoutInterval = seconds
        // Every body that Capiz sends is JSON. Without a word about it macOS says that it is a web form, and some programs do not read that.
        if request.httpBody != nil, request.value(forHTTPHeaderField: "Content-Type") == nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        let session = URLSession(configuration: settings, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        do {
            let (bytes, response) = try await session.bytes(for: request)
            guard let http = response as? HTTPURLResponse else { return .failure(.unreachable) }
            var body = Data()
            for try await byte in bytes {
                body.append(byte)
                if body.count > limit { return .failure(.unreachable) }
            }
            return .success(Answer(status: http.statusCode, body: body, header: { http.value(forHTTPHeaderField: $0) }))
        } catch {
            return .failure((error as? URLError)?.code == .timedOut ? .silent : .unreachable)
        }
    }
}
