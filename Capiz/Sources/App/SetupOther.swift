import Foundation

/// Another engine that answers in Chat and Code in the place of oMLX: Ollama, LM Studio, llama.cpp, or any other program on this Mac that speaks like OpenAI's
/// servers. This file finds it, keeps the one that the owner took (`<data>/engines.json`), lists its models and notices when it is gone. Whether it is used
/// decides `SetupCenter`.
///
/// It has no key and knows none. An engine reads every chat, and in Code it says which commands to run. So it all depends on who holds the port: one program
/// alone, the same one that the owner took, not started by Capiz or omp, and not Hermes. That is looked at before every question, and nobody else is asked anything.
/// What it says about itself never counts: its name comes from its file. State is for the main thread only.
final class SetupOther: OmlxOther {
    typealias Problem = SetupOtherEngine.Problem

    /// Where to look. A dev run and a test know only the ports of their stand-ins.
    struct Places {
        var ports: [Int]                        // where the known programs usually are
        var allowed: (Int) -> Bool              // counts for a port that somebody typed too
        static let mac = Places(ports: [1234, 11434, 9931, 8080], allowed: { _ in true })
        static func only(_ port: Int?) -> Places { Places(ports: port.map { [$0] } ?? [], allowed: { $0 == port }) }
    }

    /// Who is never taken for an engine, whatever it answers. Capiz itself and all that it started are not in here: that is known without being told.
    struct Never {
        var hermes: () -> Int32?                // its gateway. Asked away from the main thread
        var app: () -> Int32?                   // the oMLX app has its own way
        var ofProject: (Int32) -> Bool          // omp can leave a server behind in a project of Code
    }

    /// A program at a port, and what it is.
    struct Found {
        var seat: OmlxSeat                      // without a key, always
        var program: String                     // the path of its file
        var kind = CodeOther.Kind.plain
        var problem: Problem? = nil
        var context: Int? = nil                 // of the model that reads least
        var models: [String] = []
        var engine: SetupOtherEngine { SetupOtherEngine(port: seat.port, name: SetupOther.name(program), kind: kind, context: context, problem: problem) }
    }

    /// engines.json. One engine only.
    private struct Known: Codable, Equatable {
        var v = 1
        var on: Bool                            // it is in use
        var kind: CodeOther.Kind
        var port: Int
        var program: String
        var context: Int?                       // typed by the owner, because the program does not say it
        var pid: Int32?, started: UInt64?       // unless its file says who it is, see `isKnownByFile`
        var chat = "", code = ""                // its models, see `note`

        var isGood: Bool {
            v == 1 && CodeField.port.accepts(port) && program.hasPrefix("/") && program.utf8.count <= 4_096 && [chat, code].allSatisfy { $0.utf16.count <= 300 }
                && context.map(SetupLimit.otherContext.contains) != false
        }
        /// The same program as the one that was taken.
        func isIt(_ seat: OmlxSeat, _ program: String?) -> Bool {
            program == self.program && (SetupOther.isKnownByFile(self.program) || seat.pid == pid && seat.started == started)
        }
    }

    /// A model, and how much it really reads at once. nil: nobody knows, so `model.context` is a careful guess.
    private struct Model { var model: CodeModel; var size: Int? }
    private enum Said { case models([Model]), busy, needsKey, nothing }
    private struct Look { var seat: OmlxSeat? = nil; var problem: Problem? = nil; var isBusy = false; var models: [Model] = [] }

    private static let hermes: Set<Int> = [8642, 9119]      // its API server and its dashboard. The gateway is known by its process: its port can be any
    private static let seconds = 5.0, answer = 1 << 20, most = 200
    private static let loading = 600.0          // a big model from a slow disk
    /// An Ollama or LM Studio says only of a loaded model how much it reads. This is the smallest that they begin with.
    private static let rests = 4_096
    private static let unknown = 8_192          // for Chat, with a program that never says it

    private let file: URL, places: Places, never: Never
    private var known: Known?
    private var found: [Found] = []             // by the searches of this run
    private var seat: OmlxSeat?                 // of the one in use, while nothing is wrong with who it is
    private var problem: Problem?
    private var sizes: [String: Int] = [:]      // how much its models read at once, as far as that is known
    private var loaded: [String: Bool] = [:]    // the models of the last look
    private var woken: [String: Int] = [:]      // Ollama: the size that a model had right after Capiz had asked it. 0: it does not say it
    private var fresh = Set<String>()           // asked since the last look began
    private var waking: [String: Task<Result<CodeWeb.Answer, CodeWeb.Miss>, Swift.Never>] = [:]
    private var shown: [String: Shown] = [:]
    private var ending: DispatchSourceProcess?
    private var watched = 0

    /// The port of Capiz's own oMLX.
    var own: () -> Int? = { nil }
    /// The program that was in use has ended, or somebody else listens at its port too. Whoever knows the port must not use it any more.
    var onGone: () -> Void = {}
    /// `engine` says something else now.
    var onChange: () -> Void = {}
    var after: (TimeInterval, @escaping () -> Void) -> Void = SetupCenter.later
    /// Seconds between two looks at who listens at the port. An omp, once it runs, asks without another look of Capiz.
    var beat = 5.0

    init(data: URL, places: Places, never: Never) {
        (file, self.places, self.never) = (data.appendingPathComponent("engines.json"), places, never)
        if let data = CodeDisk.read(file, limit: 64 << 10), let old = try? JSONDecoder().decode(Known.self, from: data), old.isGood { known = old }
    }
    deinit { ending?.cancel() }

    // MARK: - The one that is known

    var isOn: Bool { known?.on == true }
    func isKnown(_ port: Int) -> Bool { known?.port == port }

    /// For the page. `code`: the model of Code, whose reading size matters. One that is not in use is not asked, so nothing more is known about it.
    func engine(_ code: String) -> SetupOtherEngine? {
        guard let known else { return nil }
        var engine = SetupOtherEngine(port: known.port, name: SetupOther.name(known.program), kind: known.kind)
        guard known.on else { return engine }
        engine.problem = problem
        if problem == nil, let size = sizes[code] ?? (known.kind == .plain ? known.context : nil) {
            engine.context = size
            if size < CodeLimit.leastContext { engine.problem = .too_small }
        }
        return engine
    }

    /// The owner took this one. Gives the models that Chat and Code used with it before, or `now` if it is in use already, as far as they are there.
    func take(_ one: Found, context: Int?, _ now: SetupState.Uses) -> SetupState.Uses {
        // An update can move the program to another folder. For its models it is still the same one, and a model that is not there is dropped anyway.
        let isLike = known.map { SetupOther.name($0.program) } == one.engine.name && known?.kind == one.kind && known?.port == one.seat.port
        let isSame = isLike && known?.program == one.program
        let last = !isLike ? SetupState.Uses(chat: "", code: "") : isOn ? now : SetupState.Uses(chat: known?.chat ?? "", code: known?.code ?? "")
        func there(_ id: String) -> String { one.models.isEmpty || one.models.contains(id) ? id : "" }
        let byFile = SetupOther.isKnownByFile(one.program), uses = SetupState.Uses(chat: there(last.chat), code: there(last.code))
        known = Known(on: true, kind: one.kind, port: one.seat.port, program: one.program, context: one.kind == .plain ? context ?? (isSame ? known?.context : nil) : nil,
                      pid: byFile ? nil : one.seat.pid, started: byFile ? nil : one.seat.started, chat: uses.chat, code: uses.code)
        (problem, sizes, shown) = (nil, [:], [:])
        save()
        watch(one.seat)
        return uses
    }

    /// The models of new chats and new sessions while it is in use. They stand in its file too, because an older Capiz on the same data knows nothing of it and
    /// puts those of oMLX in their place.
    var uses: SetupState.Uses? { known.flatMap { $0.on ? SetupState.Uses(chat: $0.chat, code: $0.code) : nil } }
    func note(_ uses: SetupState.Uses) {
        guard var next = known, next.on else { return }
        (next.chat, next.code) = (uses.chat, uses.code)
        guard next != known else { return }
        known = next
        save()
    }

    /// It answers again, without a click: nothing came of what should have taken its place. nil: it was forgotten.
    func goOn() -> SetupState.Uses? {
        guard known != nil else { return nil }
        known?.on = true
        save()
        return uses
    }

    /// Something else answers from now on. `uses`: the models that Chat and Code had with it, for the way back. nil: they are in the file already.
    func rest(_ uses: SetupState.Uses?) {
        guard var next = known else { return }
        next.on = false
        if let uses { (next.chat, next.code) = (uses.chat, uses.code) }
        (known, problem, sizes) = (next, nil, [:])
        watch(nil)
        save()
    }

    func forget() {
        (known, problem, sizes) = (nil, nil, [:])
        watch(nil)
        unlink(file.path)
    }

    private func save() { if let known, !CodeDisk.write(known, to: file) { Log.error("setup: engines.json could not be written") } }

    // MARK: - For OmlxClient

    var who: CodeOther { CodeOther(name: known.map { SetupOther.name($0.program) } ?? "", kind: known?.kind ?? .plain) }

    func look() async -> CodeOmlx {
        while true {
            let (known, seat, fresh) = await MainActor.run { (self.known, self.seat, self.fresh) }
            let look: Look
            if let known, known.on { look = await self.look(at: known, seat) } else { look = Look(problem: .off) }
            if let state = await MainActor.run(body: { took(look, known, fresh) }) { return state }
        }
    }

    func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? {
        func now() async -> OmlxSeat? {
            await MainActor.run {
                guard let known, known.on, let seat, seat.port == known.port, seat.port == port, known.isIt(seat, SetupOther.path(seat.pid)) else { return nil }
                return seat
            }
        }
        guard let seat = await now() else { return .omlx_other }
        let proof = await OmlxClient.proof(seat, patience: seconds)
        // That can have taken a while, and the owner can have chosen another one meanwhile.
        guard proof != .no, await now() == seat else { return .omlx_other }
        return proof == .busy ? .busy : nil
    }

    /// These programs say only of a model in their memory how much it reads at once, and they load one with the first request. Ollama also takes one that is there
    /// already into its memory anew if another program had set another size for it, so there the size counts only if it is the one after a question of Capiz. One
    /// word is asked for, with nothing of the person's in it, and it changes nothing that the real question would not change a moment later.
    @MainActor func wake(_ model: String) async -> Result<Bool, CodeError> {
        guard let known, known.on, let seat else { return .failure(CodeError(.omlx_off)) }
        guard known.kind != .plain else { return .success(false) }      // it never says it: what the owner typed counts
        guard let isLoaded = loaded[model] else { return .failure(CodeError(loaded.isEmpty ? .omlx_off : .no_model)) }      // only names out of its own list
        if isLoaded, known.kind != .ollama || woken[model] == sizes[model] ?? 0 { return .success(false) }
        // Everybody who needs it waits for the same request. Whoever stops waiting does not stop it for the others.
        let hi: [String: Any] = ["model": model, "messages": [["role": "user", "content": "Hi"]], "max_tokens": 1, "stream": false]
        let task = waking[model] ?? Task { await ask(seat, "/v1/chat/completions", hi, SetupOther.loading) }
        waking[model] = task
        let answer = await task.value
        if waking[model] == task { waking[model] = nil }
        guard self.seat == seat, self.known?.on == true else { return .failure(CodeError(.omlx_off)) }
        switch answer {
        case .failure(let miss): return .failure(CodeError(miss == .silent ? .busy : .omlx_off))
        case .success(let answer) where answer.status == 200:
            fresh.insert(model)
            return .success(true)
        case .success(let answer):
            let error = answer.json as? [String: Any], words = ((error?["error"] as? [String: Any])?["message"] as? String ?? error?["error"] as? String).flatMap { SetupOther.line($0, 500) }
            let codes: [Int: CodeErrorCode] = [401: .needs_key, 429: .busy, 503: .busy, 507: .no_memory]
            return .failure(CodeError(codes[answer.status] ?? .model_error, detail: words))
        }
    }

    /// `last`: this one was looked at from all sides before.
    private func look(at known: Known, _ last: OmlxSeat?) async -> Look {
        let seat: OmlxSeat
        switch SetupOther.holder(of: known.port) {
        case .nobody: return Look(problem: .off)
        case .several: return Look(problem: .shared)
        case .one(let one, let program):
            guard known.isIt(one, program) else { return Look(problem: .changed) }
            // The right file, but who started it? With other settings the same program can have other models.
            if one != last, await refusal(one) != nil { return Look(problem: .changed) }
            guard OmlxClient.holds(one) else { return Look(problem: OmlxClient.seemsToHold(one) ? .shared : .changed) }
            seat = one
        }
        let said = await models(of: seat, known.kind)
        // It ended, or somebody came, while it was asked: then nobody knows who has answered.
        guard OmlxClient.holds(seat) else { return Look(problem: OmlxClient.listeners(on: known.port).isEmpty ? .off : .changed) }
        switch said {
        case .busy: return Look(seat: seat, isBusy: true)
        case .needsKey: return Look(seat: seat, problem: .needs_key)
        case .nothing: return Look(seat: seat, problem: .not_engine)
        case .models(var list):
            // This kind never says that a model rests, so the number counts as known: what the owner typed, else the careful one.
            if known.kind == .plain { for i in list.indices where list[i].size == nil { (list[i].model.context, list[i].size) = (known.context ?? SetupOther.unknown, known.context ?? SetupOther.unknown) } }
            return Look(seat: seat, models: list)
        }
    }

    /// nil: another one was taken during the look.
    private func took(_ look: Look, _ asked: Known?, _ new: Set<String>) -> CodeOmlx? {
        guard let known, known.on else { return CodeOmlx(state: .off, error: .omlx_off, other: who) }
        guard known == asked else { return nil }
        let sizes = Dictionary(look.models.compactMap { one in one.size.map { (one.model.id, $0) } }) { first, _ in first }, isNew = (look.problem, sizes) != (problem, self.sizes)
        (problem, self.sizes) = (look.problem, sizes)
        loaded = Dictionary(look.models.map { ($0.model.id, $0.model.loaded) }) { first, _ in first }
        // Only what was asked before this look began: the sizes of an older look are from before the question.
        if look.problem == nil, !look.isBusy { for id in new where fresh.remove(id) != nil { woken[id] = sizes[id] ?? 0 } }
        // Whoever wants it again takes the program that is there now, and not the one that an old search saw.
        if look.seat == nil { found.removeAll { $0.seat.port == known.port } }
        if look.seat != seat {
            let last = seat
            watch(look.seat)
            if last != nil { onGone() }
        }
        if isNew { onChange() }
        var state = CodeOmlx(state: .ready, port: known.port, models: look.models.map(\.model), other: who)
        switch look.problem {
        case .off?: (state.state, state.error) = (.off, .omlx_off)
        case .needs_key?: (state.state, state.error) = (.needsKey, .needs_key)
        case .some: (state.state, state.error) = (.missing, .omlx_other)
        case nil: if look.isBusy { (state.state, state.error) = (.loading, .busy) }
        }
        return state
    }

    // MARK: - While it is in use

    /// The kernel tells at once when it ends. Somebody who joins it at its port is only seen by looking.
    private func watch(_ next: OmlxSeat?) {
        ending?.cancel()
        if next != seat { (loaded, woken, fresh, waking) = ([:], [:], [], [:]) }
        (ending, seat) = (nil, next)
        watched += 1
        guard let next else { return }
        let source = DispatchSource.makeProcessSource(identifier: next.pid, eventMask: .exit, queue: .main), mine = watched
        source.setEventHandler { [weak self] in self?.lost(mine) }
        source.resume()
        ending = source
        lookAgain(next, mine)
    }

    private func lookAgain(_ seat: OmlxSeat, _ mine: Int) {
        after(beat) { [weak self] in
            guard let self, self.watched == mine else { return }
            Task {
                let isThere = OmlxClient.holds(seat)
                await MainActor.run { if isThere, self.watched == mine { self.lookAgain(seat, mine) } else { self.lost(mine) } }
            }
        }
    }

    private func lost(_ mine: Int) {
        guard watched == mine, seat != nil else { return }
        Log.info("setup: the other engine is gone, or it is not alone any more")
        watch(nil)
        onGone()
    }

    // MARK: - Searching

    /// A person asked for it. Without a port only programs that Capiz knows by the name of their file are asked anything.
    @MainActor func search(port asked: Int?) async -> [Found] {
        let ports = (asked.map { [$0] } ?? places.ports).filter(places.allowed)
        let new = await withTaskGroup(of: Found?.self) { group in
            for port in ports { group.addTask { await self.look(at: port, isTyped: asked != nil) } }
            return await group.reduce(into: [Found]()) { if let one = $1 { $0.append(one) } }
        }.sorted { ports.firstIndex(of: $0.seat.port) ?? 0 < ports.firstIndex(of: $1.seat.port) ?? 0 }
        found = found.filter { !ports.contains($0.seat.port) } + new
        return new
    }

    /// The program at this port, looked at anew. nil: no search found one there and it is not the known one, it is gone, it is not the same any more, or
    /// something is wrong with it.
    @MainActor func again(_ port: Int) async -> Found? {
        let last = found.first { $0.seat.port == port }
        guard places.allowed(port), last != nil || isKnown(port), let now = await look(at: port, isTyped: true), now.problem == nil else { return nil }
        guard let last else { return now }
        return last.program == now.program && last.kind == now.kind && (SetupOther.isKnownByFile(now.program) || last.seat == now.seat) ? now : nil
    }

    /// The very process that was found holds its port alone. For the moment after a question that may have been open for long.
    func isStill(_ one: Found) -> Bool { OmlxClient.holds(one.seat) && SetupOther.path(one.seat.pid) == one.program }

    private func look(at port: Int, isTyped: Bool) async -> Found? {
        switch SetupOther.holder(of: port) {
        case .nobody: return nil
        case .several(let all):
            let programs = all.map { SetupOther.path($0) ?? "" }
            guard let one = programs.first(where: SetupOther.isEngine) ?? (isTyped ? programs.first : nil) else { return nil }
            return Found(seat: OmlxSeat(pid: all[0], started: 0, port: port, key: ""), program: one, problem: .shared)
        case .one(let seat, let program):
            guard let program, isTyped || SetupOther.isEngine(program) else { return nil }
            var one = Found(seat: seat, program: program)
            one.problem = await refusal(seat)
            // Somebody who can't be seen would get what is meant for this one.
            if one.problem == nil { if OmlxClient.holds(seat) { await recognise(&one) } else { one.problem = .shared } }
            return OmlxClient.seemsToHold(seat) ? one : nil
        }
    }

    /// Who it is by its answers. The first question is whether it is an oMLX, because that one has its own way.
    private func recognise(_ one: inout Found) async {
        guard case .success(let health) = await ask(one.seat, "/health") else { one.problem = .not_engine; return }
        if (health.json as? [String: Any])?.keys.contains("engine_pool") == true { one.problem = .omlx; return }
        if health.header("Server")?.lowercased().hasPrefix("llama.cpp") == true { one.kind = .llamacpp }
        else if case .success(let root) = await ask(one.seat, "/"), root.status == 200, String(decoding: root.body.prefix(100), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines) == "Ollama is running" { one.kind = .ollama }
        else if case .success(let list) = await ask(one.seat, "/api/v1/models"), SetupOther.isLMStudio(list) { one.kind = .lmstudio }
        switch await models(of: one.seat, one.kind) {
        case .busy: break
        case .needsKey: one.problem = .needs_key
        case .nothing: one.problem = .not_engine
        case .models(let list):
            let sizes = list.compactMap(\.size)
            one.models = list.map(\.model.id)
            // The page asks for the number if one model of an unknown program does not say it.
            one.context = one.kind == .plain && sizes.count < list.count ? nil : sizes.min()
        }
    }

    /// By what it says and never by the status alone: LM Studio also says 200 to what it does not know.
    private static func isLMStudio(_ answer: CodeWeb.Answer) -> Bool {
        if answer.status == 401 { return String(decoding: answer.body.prefix(2_000), as: UTF8.self).contains("LM Studio API token") }
        guard answer.status == 200, let models = (answer.json as? [String: Any])?["models"] as? [[String: Any]] else { return false }
        return models.allSatisfy { $0["key"] is String && $0["loaded_instances"] is [Any] }
    }

    // MARK: - Its models

    private enum Entries { case list([[String: Any]]), none(Said) }

    private func entries(_ seat: OmlxSeat, _ path: String, _ field: String) async -> Entries {
        switch await ask(seat, path) {
        case .failure(let miss): return .none(miss == .silent ? .busy : .nothing)
        case .success(let answer):
            switch answer.status {
            case 200: return ((answer.json as? [String: Any])?[field] as? [Any]).map { .list($0.compactMap { $0 as? [String: Any] }) } ?? .none(.nothing)
            case 401: return .none(.needsKey)           // not 403: Ollama and Jan say that to a caller that they do not want
            case 429, 503: return .none(.busy)
            default: return .none(.nothing)
            }
        }
    }

    private func models(of seat: OmlxSeat, _ kind: CodeOther.Kind) async -> Said {
        let lists: [CodeOther.Kind: (String, String)] = [.ollama: ("/api/tags", "models"), .lmstudio: ("/api/v1/models", "models")], (path, field) = lists[kind] ?? ("/v1/models", "data")
        let all: [[String: Any]]
        switch await entries(seat, path, field) {
        case .none(let why): return why
        case .list(let list): all = list
        }
        var models: [Model] = [], ids = Set<String>()
        func add(_ one: Model?) { if let one, models.count < SetupOther.most, ids.insert(one.model.id).inserted { models.append(one) } }
        switch kind {
        case .lmstudio: all.forEach { add(SetupOther.lmstudio($0)) }
        case .llamacpp: all.forEach { add(SetupOther.llamacpp($0, isAlone: all.count == 1)) }
        case .plain:
            guard all.isEmpty || all.contains(where: { $0["id"] is String }) else { return .nothing }
            all.forEach { add(SetupOther.plain($0)) }
        case .ollama:
            var running: [String: Int] = [:]
            if case .list(let list) = await entries(seat, "/api/ps", "models") {
                for one in list { if let name = one["name"] as? String { running[name] = SetupOther.size(one["context_length"]) ?? 0 } }
            }
            let end = ProcessInfo.processInfo.systemUptime + 2 * SetupOther.seconds
            for one in all where models.count < SetupOther.most && !SetupOther.isElsewhere(one) {
                var about = SetupOther.about(one)
                if about == nil, ProcessInfo.processInfo.systemUptime < end { about = await show(seat, one) }
                // One that does not say what it is could run on somebody's server, so it is left out until it does.
                if let about, !about.isElsewhere, about.talks { add(SetupOther.ollama(one, sees: about.sees, running)) }
            }
        }
        return .models(models)
    }

    private static func lmstudio(_ one: [String: Any]) -> Model? {
        guard one["type"] as? String == "llm" else { return nil }
        let copies = one["loaded_instances"] as? [[String: Any]] ?? []
        // Nobody can say which copy answers, so the one that reads least counts.
        let size = copies.compactMap { SetupOther.size(($0["config"] as? [String: Any])?["context_length"]) }.min()
        return model(one["key"], one["display_name"], loaded: !copies.isEmpty, sees: CodeField.bool((one["capabilities"] as? [String: Any])?["vision"]) == true, size, most: one["max_context_length"])
    }

    /// With one model it was started with it. With several each says how it is, and what one that rests says is only the most that it could read.
    private static func llamacpp(_ one: [String: Any], isAlone: Bool) -> Model? {
        let form = one["architecture"] as? [String: Any]
        if let out = form?["output_modalities"] as? [Any], !out.contains(where: { $0 as? String == "text" }) { return nil }
        let isLoaded = (one["status"] as? [String: Any]).map { $0["value"] as? String == "loaded" } ?? isAlone
        let sees = (form?["input_modalities"] as? [Any])?.contains { $0 as? String == "image" } == true
        var name = (one["id"] as? String)?.split(separator: "/").last.map(String.init)
        if let file = name, file.lowercased().hasSuffix(".gguf") { name = String(file.dropLast(5)) }
        return model(one["id"], name, loaded: isLoaded, sees: sees, size((one["meta"] as? [String: Any])?["n_ctx"]) ?? size(one["context_length"]), most: one["context_length"])
    }

    private static func plain(_ one: [String: Any]) -> Model? {
        // Jan shows services on the internet like this.
        if (one["owned_by"] as? String)?.lowercased() == "remote" { return nil }
        let said = size(one["max_model_len"]) ?? size((one["meta"] as? [String: Any])?["n_ctx"]) ?? size(one["context_length"])
        guard var made = model(one["id"], nil, loaded: CodeField.bool(one["loaded"]) == true, sees: false, said, most: nil) else { return nil }
        (made.size, made.model.context) = (said, said ?? unknown)
        return made
    }

    private static func ollama(_ one: [String: Any], sees: Bool, _ running: [String: Int]) -> Model? {
        let name = one["name"] as? String ?? "", now = running[name]
        return model(name, nil, loaded: now != nil, sees: sees, now.flatMap { $0 > 0 ? $0 : nil }, most: (one["details"] as? [String: Any])?["context_length"])
    }

    /// Only ids that come back unchanged from the page, from a file and from an argument. `real` counts only for a model that is loaded.
    private static func model(_ id: Any?, _ name: Any?, loaded: Bool, sees: Bool, _ real: Int?, most: Any?) -> Model? {
        guard let id = id as? String, CodeField.text(1...300).accepts(id), !id.unicodeScalars.contains(where: isHidden), id == id.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        let real = loaded ? real : nil
        return Model(model: CodeModel(id: id, name: (name as? String).flatMap { line($0, 120) } ?? line(id, 120) ?? id, loaded: loaded, loading: false, sees: sees,
                                      context: real ?? min(rests, size(most) ?? rests), thinking: ["off"]), size: real)
    }

    private static func size(_ value: Any?) -> Int? { CodeField.int(value).flatMap { $0 > 0 ? min($0, SetupLimit.otherContext.upperBound) : nil } }

    // MARK: - Ollama's own: models that run on somebody's servers, and what older versions do not say in the list

    private struct Shown { var talks = true, sees = false, isElsewhere = false }

    /// Ollama passes the words for such a model on to the internet, although it answers at this Mac's own address. The two fields say so, the name is a second net.
    private static func isElsewhere(_ one: [String: Any]) -> Bool {
        let name = (one["name"] as? String ?? "").lowercased()
        return hasHost(one) || name.hasSuffix(":cloud") || name.hasSuffix("-cloud")
    }
    private static func hasHost(_ one: [String: Any]) -> Bool {
        ["remote_host", "remote_model"].contains { key in one[key].map { !($0 is NSNull) && $0 as? String != "" } ?? false }
    }

    private static func about(_ one: [String: Any]) -> Shown? {
        (one["capabilities"] as? [Any]).map { $0.compactMap { $0 as? String } }.map { Shown(talks: $0.contains("completion"), sees: $0.contains("vision"), isElsewhere: hasHost(one)) }
    }

    /// Asked once for each model, by the sum of its content.
    @MainActor private func show(_ seat: OmlxSeat, _ one: [String: Any]) async -> Shown? {
        let sum = one["digest"] as? String ?? ""
        if let known = shown[sum] { return known }
        guard let name = one["name"] as? String, case .success(let answer) = await ask(seat, "/api/show", ["model": name]), answer.status == 200, let said = answer.json as? [String: Any] else { return nil }
        let about = SetupOther.about(said) ?? Shown(isElsewhere: SetupOther.hasHost(said))
        if !sum.isEmpty { shown[sum] = about }
        return about
    }

    // MARK: - Asking

    /// One small question. Only to the process that was looked at, while it holds the port alone; the address is made of the port and nothing else.
    private func ask(_ seat: OmlxSeat, _ path: String, _ body: [String: Any]? = nil, _ seconds: Double = SetupOther.seconds) async -> Result<CodeWeb.Answer, CodeWeb.Miss> {
        guard OmlxClient.holds(seat), let url = URL(string: "http://127.0.0.1:\(seat.port)\(path)") else { return .failure(.unreachable) }
        var request = URLRequest(url: url)
        if let body {
            request.httpMethod = "POST"
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        return await CodeWeb.ask(request, seconds: seconds, local: true, limit: SetupOther.answer)
    }

    // MARK: - Who it is

    private enum Holder { case nobody, one(OmlxSeat, String?), several([Int32]) }

    /// Everybody who listens at a port counts, at whatever address: who listens at 127.0.0.1 alone gets what is meant for one that listens at all addresses.
    /// Nobody notices this look. The ones that Capiz must not ask are not even connected to.
    private static func holder(of port: Int) -> Holder {
        let all = OmlxClient.listeners(on: port)
        for pid in all {
            guard let started = OmlxClient.started(pid) else { continue }
            let seat = OmlxSeat(pid: pid, started: started, port: port, key: "")
            if OmlxClient.seemsToHold(seat) { return .one(seat, path(pid)) }
        }
        return all.isEmpty ? .nobody : .several(all)
    }

    /// Why this program is never asked anything.
    private func refusal(_ seat: OmlxSeat) async -> Problem? {
        let line = OmlxClient.parents(of: seat.pid), gateway = never.hermes()
        return await MainActor.run {
            if seat.port == own() || never.app().map(line.contains) == true { return .omlx }
            // omp and every program that omp starts are below Capiz.
            if line.contains(getpid()) || never.ofProject(seat.pid) { return .project }
            return SetupOther.hermes.contains(seat.port) || gateway.map(line.contains) == true ? .not_engine : nil
        }
    }

    private static func path(_ pid: Int32) -> String? {
        var path = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        return proc_pidpath(pid, &path, UInt32(path.count)) > 0 ? String(cString: path) : nil
    }

    private static func parts(_ program: String) -> [String] { program.split(separator: "/").map(String.init) }

    private static let engines: Set<String> = ["ollama", "llama-server", "llama"]
    private static func isLMStudio(_ parts: [String]) -> Bool { parts.contains("LM Studio.app") || parts.contains(".lmstudio") }

    /// Ollama, llama.cpp, LM Studio and the helpers of LM Studio.
    private static func isEngine(_ program: String) -> Bool {
        let parts = parts(program)
        return engines.contains(parts.last?.lowercased() ?? "") || isLMStudio(parts)
    }

    /// Only the file of an engine says who answers. Any other program can run what it is given, as Python does, or pass on what it gets, as Docker, ssh or a proxy
    /// does. One of those counts only as the very process that the owner took: after its next start he has to take it again.
    static func isKnownByFile(_ program: String) -> Bool {
        let parts = parts(program), file = parts.last?.lowercased() ?? ""
        return engines.contains(file) || isLMStudio(parts) && (file.hasPrefix("lm studio") || ["llmster", "lms"].contains(file))
    }

    /// For people. A program inside an app has the name of the app.
    static func name(_ program: String) -> String {
        let parts = parts(program), file = parts.last ?? ""
        let app = parts.first { $0.lowercased().hasSuffix(".app") }.map { String($0.dropLast(4)) } ?? (parts.contains(".lmstudio") ? "LM Studio" : nil)
        return line(app ?? ["ollama": "Ollama", "llama-server": "llama.cpp", "llama": "llama.cpp"][file.lowercased()] ?? file, 60) ?? "Another program"
    }

    /// One line without anything that can't be seen. nil: nothing is left.
    static func line(_ text: String, _ most: Int) -> String? {
        let words = String(String.UnicodeScalarView(text.unicodeScalars.map { isHidden($0) ? " " : $0 })).split(whereSeparator: \.isWhitespace)
        let line = words.joined(separator: " ")
        return line.isEmpty ? nil : line.count > most ? "\(line.prefix(most - 1))…" : line
    }

    private static func isHidden(_ letter: Unicode.Scalar) -> Bool {
        letter.properties.isDefaultIgnorableCodePoint
            || [.control, .format, .lineSeparator, .paragraphSeparator, .privateUse, .surrogate, .unassigned].contains(letter.properties.generalCategory)
    }
}

private extension CodeWeb.Answer {
    var json: Any? { try? JSONSerialization.jsonObject(with: body) }
}
