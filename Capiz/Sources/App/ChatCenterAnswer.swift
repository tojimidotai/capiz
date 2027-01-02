import Foundation

/// One answer that is being written. It lives from the question to the end, whatever the end is.
final class ChatRun {
    let chat: String, question: String, how: ChatHow, goesOn: Bool
    private(set) var meta: ChatMeta                     // as it was at the question: changes count from the next one
    var began: TimeInterval
    var message: ChatMessage
    var live: ChatLive
    var task: Task<Void, Never>?
    var rounds: [ChatRound] = []
    var searches = 0, held = 0, opened = 0, lost = 0
    var read = Set<Int>(), tried = Set<Int>()           // the sources whose pages it has read, and all that it has asked for
    var sites: [String: Int] = [:]                      // how many pages of each site were asked for
    var beside: Bool?                                   // files, pictures or pasted text were in the chat when it began
    var freeIsFull = false                              // the free search opens pages by itself: not asked again beside a service with a key
    var vain = 0                                        // rounds in a row that asked only for what is used up, was there before or does not exist
    var calls = false                                   // the model has the tools and may use them
    var enough = false                                  // "Answer now" was pressed
    var urged: [Int] = []                               // after which rounds it was sent back to read more
    var bytes = 0
    var phaseBegan: TimeInterval
    var lastPiece: TimeInterval
    var isListening = false                             // a request is open
    var watched = false, saving = false                 // a timer runs
    private var waiting: CheckedContinuation<Void, Never>?

    init(_ message: ChatMessage, meta: ChatMeta, question: String, goesOn: Bool, now: TimeInterval, clock: Int64) {
        (self.message, self.meta, self.question, self.goesOn) = (message, meta, question, goesOn)
        chat = meta.id
        how = message.how ?? .same
        (began, phaseBegan, lastPiece) = (now, now, now)
        bytes = message.text.utf8.count + (message.thinking ?? "").utf8.count
        live = ChatLive(chat: meta.id, phase: .starting, since: clock, message: message.id)
    }

    /// oMLX was off or not even there when the question came, and no model was chosen yet.
    func take(model: String) { meta.model = model; message.model = model }

    /// Until something about the files of this chat, the pictures of a page, oMLX or its set-up is new, or the answer has ended.
    @MainActor func change() async { await withCheckedContinuation { waiting = $0 } }
    func wake() { let waits = waiting; waiting = nil; waits?.resume() }
}

extension ChatCenter {
    // MARK: - Asking

    /// What must be true before anything new is written in this chat.
    private func ready(_ chat: String) throws -> ChatMeta {
        _ = try existing(chat)
        guard runs[chat] == nil else { throw ChatError(.not_now) }
        guard runs.count < ChatLimit.answers else { throw ChatError(.too_many) }
        if let late = unsaved[chat] {
            if let error = store.append(late, chat: chat) { throw error }
            store.running(nil, chat: chat)
            unsaved[chat] = nil
        }
        return try settleModel(chat) ?? existing(chat)
    }

    /// `pasted`: what the owner did not write himself, as the page saw it; nil: the page does not know. `mine`: what he pasted and then called his own text.
    func send(_ chat: String, _ text: String, files asked: [ChatSentFile], pasted: [String]? = nil, mine own: [String] = [], replace: String?, from outlet: ChatOutlet?) throws -> (question: String, answer: String) {
        var meta = try ready(chat)
        let known = store.files(chat), mine = asked.compactMap { ask in known.first { $0.id == ask.id } }
        guard mine.count == asked.count, !mine.contains(where: { $0.state == .failed }) else { throw ChatError(.bad_request) }
        guard asked.count <= ChatLimit.files, mine.filter({ $0.kind == .picture }).count <= ChatLimit.pictures else { throw ChatError(.file_many) }
        var parent = meta.leaf
        var before: [String] = []
        if let replace {
            guard let old = store.message(replace, chat: chat), old.role == .user else { throw ChatError(.gone) }
            (parent, before) = (old.parent, old.pasted ?? [])
        }
        func clean(_ piece: String) -> String { withoutKey(ChatText.whole(piece)).trimmingCharacters(in: .whitespacesAndNewlines) }
        let text = withoutKey(ChatText.whole(text)), pieces = pasted?.map(clean), claimed = own.map(clean).filter { !$0.isEmpty }
        var question = ChatMessage(id: store.nextMessage(chat), parent: parent, role: .user, at: clock(), text: text, day: ChatCenter.day.string(from: Date()),
                                   files: zip(asked, mine).map(ChatCenter.pages), web: meta.webEver ? meta.web : nil)
        // A piece that is not there as it was pasted: something in this text is a stranger's, and nobody knows what. Then all of it is.
        if let pieces { question.pasted = pieces.allSatisfy { $0.isEmpty || text.contains($0) } ? pieces.filter { !$0.isEmpty } : [text] }
        // The same for what he calls his own.
        if !claimed.allSatisfy({ text.contains($0) }) { question.pasted = [text] } else if !claimed.isEmpty { claim(&question, claimed, chat) }
        // A question that was changed: the page does not send short pieces, such as a PIN that Capiz had found in his own text. They stay here all the same.
        if let known = question.pasted { question.pasted = known + before.filter { one in text.contains(one) && !(known + claimed).contains { $0.contains(one) } } }
        let sources = look(&question, claimed, meta)
        if let error = store.append(question, chat: chat) { throw error }
        let run: ChatRun
        do { run = try begin(meta, question: question.id, how: .same) } catch {
            store.forget(question.id, chat: chat)               // the text is still in the field of the page
            throw error
        }
        meta = try existing(chat)
        if meta.title.isEmpty { meta.title = ChatText.line(ChatField.hasLetter(text) ? ChatPlain.own(text) : mine.first?.name ?? "", 60) }
        meta.draft = ""
        store.save(meta)
        if !sources.isEmpty { emit(.sources(chat: chat, sources)) }
        emit(.draft(chat: chat, text: ""), but: outlet)
        if replace == nil {
            emit(.message(chat: chat, shown(question, chat: chat)))
            tell(run)
            emit(.live(run.live))
        } else { emit(.path(try snapshot(chat))) }
        if !asked.isEmpty { tellFiles(chat) }
        tell(chat)
        launch(run)
        return (question.id, run.message.id)
    }

    /// Another version of an answer. `own`: the owner says that what he pasted into the question is his own text. That is kept with this question, and with no other.
    func again(_ chat: String, _ id: String, _ how: ChatHow, own: Bool = false) throws -> String {
        let meta = try ready(chat)
        guard let old = store.message(id, chat: chat), old.role == .model, let question = old.parent else { throw ChatError(.gone) }
        if own, var mine = store.message(question, chat: chat), mine.mine != true, mine.strange.contains(where: { !ChatMessage.isQuote($0) }) {
            let pieces = mine.strange.filter { !ChatMessage.isQuote($0) }
            mine.pasted = mine.strange.filter(ChatMessage.isQuote)
            claim(&mine, pieces, chat)
            mine.web = meta.webEver ? meta.web : nil
            let sources = look(&mine, pieces, meta)
            if let error = store.append(mine, chat: chat) { throw error }
            if !sources.isEmpty { emit(.sources(chat: chat, sources)) }
        }
        let run = try begin(meta, question: question, how: how)
        if !ChatField.hasLetter(old.text) {                     // no version: it goes, and the way leads through the new one again
            store.forget(id, chat: chat)
            _ = store.choose(run.message.id, chat: chat)
        }
        emit(.path(try snapshot(chat)))
        tell(chat)
        launch(run)
        return run.message.id
    }

    /// Goes on with an answer that was cut off, in the same message.
    func more(_ chat: String, _ id: String) throws -> String {
        let meta = try ready(chat)
        guard var old = store.message(id, chat: chat), old.role == .model, let question = old.parent else { throw ChatError(.gone) }
        guard old.end != nil, old.end != .done, ChatField.hasLetter(old.text), meta.leaf == id else { throw ChatError(.not_now) }
        (old.end, old.error, old.detail) = (nil, nil, nil)
        let run = ChatRun(old, meta: meta, question: question, goesOn: true, now: now(), clock: clock())
        run.live.speed = speeds[chat]
        runs[chat] = run
        tell(run)
        emit(.live(run.live))
        tell(chat)
        launch(run)
        return id
    }

    func stop(_ chat: String) -> Bool {
        guard let run = runs[chat] else { return false }
        finish(run, .stopped)
        return true
    }

    /// "Answer now": what is under way is dropped, and the model answers with what it has. False: nothing was looked up yet, or it answers already.
    func enough(_ chat: String) -> Bool {
        guard let run = runs[chat], run.calls, !run.enough, run.message.steps?.isEmpty == false, run.rounds.last?.last != true else { return false }
        run.enough = true
        tellResearch(run)
        run.wake()
        return true
    }

    /// The line of the new answer is stored before anything is asked, so that a crash leaves a trace of it.
    private func begin(_ meta: ChatMeta, question: String, how: ChatHow) throws -> ChatRun {
        let answer = ChatMessage(id: store.nextMessage(meta.id), parent: question, role: .model, at: clock(), model: meta.model, how: how)
        if let error = store.append(answer, chat: meta.id) { throw error }
        let run = ChatRun(answer, meta: meta, question: question, goesOn: false, now: now(), clock: clock())
        run.live.speed = speeds[meta.id]
        runs[meta.id] = run
        return run
    }

    private func launch(_ run: ChatRun) { run.task = Task { @MainActor [weak self] in await self?.work(run) } }

    /// The date stands in each question and stays as it was, so that the beginning of the request stays the same.
    private static let day: DateFormatter = {
        let format = DateFormatter()
        format.locale = Locale(identifier: "en_GB")
        format.timeZone = .autoupdatingCurrent
        format.dateFormat = "EEEE, d MMMM yyyy"
        return format
    }()

    /// The pages the owner chose, inside those that the file has. While it is still being read nobody knows them.
    private static func pages(_ asked: ChatSentFile, _ file: ChatFile) -> ChatSentFile {
        guard file.state == .ready else { return asked }
        guard file.pages > 0 else { return ChatSentFile(id: file.id, from: 0, to: 0, of: 0) }
        let from = min(max(1, asked.from), file.pages)
        return ChatSentFile(id: file.id, from: from, to: max(from, asked.to == 0 ? file.pages : min(asked.to, file.pages)), of: file.pages)
    }

    /// These pieces of the question are the owner's own text, he said. What `ChatWall` finds in them stays a stranger's all the same, and
    /// so does what else is in `pasted`.
    private func claim(_ question: inout ChatMessage, _ pieces: [String], _ chat: String) {
        let rest = question.strange, places = pieces.flatMap { ChatText.places(of: $0, in: question.text) }
        // Looked for in the whole text, because a piece can be a part of what it belongs to: only "hunter2" of "password: hunter2". What reaches into a piece
        // stays as well; what he typed himself, beside it, does not.
        let kept = ChatWall.kept(in: question.text, names: store.files(chat).map(\.name), pieces: pieces)
            .map { kept in kept.filter { one in ChatText.places(of: one, in: question.text).contains { one in places.contains { $0.overlaps(one) } } } }
        question.pasted = rest + (kept ?? pieces)
        // A quote is nobody's own text: beside one there is nothing left to say.
        question.mine = rest.allSatisfy(ChatMessage.isQuote) ? true : nil
    }

    /// The web addresses of a question. Those that the owner typed, or that stand in his own text, become sources: the model may open them. What was pasted is left
    /// out of `own`: its addresses are a stranger's, and the page and the model hear that they stayed closed.
    private func look(_ question: inout ChatMessage, _ claimed: [String], _ meta: ChatMeta) -> [ChatSource] {
        (question.typed, question.unopened) = (nil, nil)
        guard meta.web else { return [] }
        let own = Set(ChatWall.links(in: question.own).map(\.url)), given = question.strange + claimed
        var open: [ChatSource] = [], closed: [String] = []
        for link in ChatWall.links(in: question.text) {
            let site = ChatText.site(link.url.absoluteString), isOpen = own.contains(link.url)
            // "build.sh" and "README.md" in a pasted text are names of files, although there are such addresses.
            guard !site.isEmpty, !link.isBare || isOpen && !claimed.contains(where: { $0.contains(link.text) }) else { continue }
            if isOpen, link.url.user == nil, link.url.password == nil, link.url.absoluteString.utf16.count <= ChatLimit.url {
                if open.count < ChatLimit.found, !open.contains(where: { $0.url == link.url.absoluteString }) { open.append(ChatSource(n: 0, url: link.url.absoluteString, site: site, title: site, snippet: "", by: .owner)) }
            } else if closed.count < ChatLimit.found, !closed.contains(site), given.contains(where: { $0.contains(link.text) }) { closed.append(site) }
        }
        let sources = open.isEmpty ? [] : store.add(open, chat: meta.id)
        question.typed = sources.isEmpty ? nil : sources.map(\.n)
        question.unopened = closed.isEmpty ? nil : closed
        return sources
    }

    // MARK: - The way of an answer

    private func isAlive(_ run: ChatRun) -> Bool { runs[run.chat] === run }

    /// After every wait: a stopped answer must not write, ask or search any more.
    private func alive(_ run: ChatRun) throws { guard isAlive(run) else { throw CancellationError() } }

    private func tell(_ run: ChatRun) { emit(.message(chat: run.chat, shown(run.message, chat: run.chat))) }

    private func enter(_ run: ChatRun, _ phase: ChatPhase, read: ChatLive.Read? = nil) {
        let old = run.live
        if old.phase != phase {
            let time = now() - run.phaseBegan
            run.phaseBegan = now()
            run.live.since = clock()
            if old.phase == .thinking { run.message.thinkMs = (run.message.thinkMs ?? 0) + Int(time * 1_000) }
            if old.phase == .waiting { run.began = now() }      // a download is no part of the time that the answer took
        }
        (run.live.phase, run.live.read, run.live.quiet, run.live.research) = (phase, read, false, isResearch(run, phase))
        guard run.live != old else { return }
        emit(.live(run.live))
        if old.phase == .thinking, phase != .thinking { tell(run) }     // with the time it took
    }

    /// Whether "Answer now" would do something: the answer has looked something up, could go on with that, and does not write yet.
    private func isResearch(_ run: ChatRun, _ phase: ChatPhase) -> Bool {
        run.calls && !run.enough && run.message.steps?.isEmpty == false && run.rounds.last?.last != true && phase != .writing && phase != .stopping && isWebOn(run)
    }
    /// The phase is the same, but the button was pressed, or the web was turned off.
    func tellResearch(_ run: ChatRun) {
        let old = run.live.research
        run.live.research = isResearch(run, run.live.phase)
        if run.live.research != old { emit(.live(run.live)) }
    }

    @MainActor private func work(_ run: ChatRun) async {
        do {
            _ = isPrivate(run)                                          // a file that is added from now on is for the next question
            let plan = try await prepare(run)
            run.calls = plan.calls && !plan.plain
            while true {
                let turn = try await listen(run, plan)
                if turn.isDropped {
                    close(run)                                          // the same request once more, and its last words are another's: answer now
                    enter(run, .starting)
                    continue
                }
                if turn.missing > 0, let at = run.rounds.indices.last, let end = run.rounds[at].replies.indices.last {
                    run.urged.append(run.rounds.count)
                    run.rounds[at].replies[end].text += "\n" + request.miss(.unread(run.read.count, more: turn.missing), left: left(run))
                    enter(run, .starting)
                    continue
                }
                guard turn.end == "tool_calls", !turn.calls.isEmpty else {
                    finish(run, turn.end == "stop" ? .done : turn.end == "length" ? .length : .cut)
                    return
                }
                // It was forbidden to call anything, and it did it all the same: nothing is run, and there is no other round. Another engine was given no tools at all.
                if plan.plain || run.rounds.last?.closed == true {
                    if ChatField.hasLetter(run.message.text) { finish(run, .done) } else { finish(run, .error, ChatError(.model_error)) }
                    return
                }
                try await use(turn, run, plan)
            }
        } catch let error as ChatError { finish(run, .error, error) } catch { finish(run, .cut) }       // `finish` does nothing for an answer that has ended
    }

    /// `starting`: waits for the files, looks whether the model can be asked, and plans the request. Before that `waiting`, while the set-up on
    /// this Mac is not done. If it is given up, the look says what is missing.
    @MainActor private func prepare(_ run: ChatRun) async throws -> ChatPlan {
        let chat = run.chat
        guard var question = store.message(run.question, chat: chat) else { throw ChatError(.gone) }
        let asked = question.files ?? []
        func files() -> [ChatFile] { store.files(chat).filter { file in asked.contains { $0.id == file.id } } }
        reader.goOn(chat)                                       // one that was not read because the disk was full is read now
        while files().contains(where: { $0.state == .reading }) { await run.change(); try alive(run) }
        if let failed = files().first(where: { $0.state == .failed }) { throw ChatError(failed.error ?? .file_broken) }
        let ready = files()
        question.files = asked.map { ask in ready.first { $0.id == ask.id }.map { ChatCenter.pages(ask, $0) } ?? ask }

        let waited = omlx.isComing
        while omlx.isComing { enter(run, .waiting); await run.change(); try alive(run) }
        enter(run, .starting)
        // What is known can be old: oMLX was perhaps started just now. Capiz's own one also lets go of a model that nobody asked for a while. Another engine
        // says how much a model reads at once only while it is loaded, and right after a change of the engine the state is still that of the one before.
        if omlx.isOwn || omlx.other != nil || omlx.state.other != nil || ChatErrorCode.of(omlx.state, model: run.meta.model) != nil {
            var found = await omlx.find()                       // not `state`: the next look can have begun already
            try alive(run)
            // This chat can name a model that only the oMLX app had. Then it takes the one that was just set up, like a chat without one.
            let here = Set(found.models.map(\.id))
            if waited, !here.contains(run.meta.model), here.contains(store.prefs.model), var meta = store.chat(chat) { meta.model = ""; store.save(meta); run.take(model: "") }
            if run.meta.model.isEmpty, let model = settleModel(chat)?.model { run.take(model: model) }
            if omlx.isOwn { try await load(run); found = omlx.state }
            if let code = ChatErrorCode.of(found, model: run.meta.model) { throw ChatError(code) }
            if omlx.other != nil, let real = try await measure(run) {
                found = real
                if let code = ChatErrorCode.of(found, model: run.meta.model) { throw ChatError(code) }
            }
        }

        var way = store.path(chat, to: run.goesOn ? run.message.id : run.question)
        if let at = way.firstIndex(where: { $0.id == question.id }) { way[at] = question }
        if run.goesOn, !way.isEmpty { way[way.count - 1] = run.message }
        let plan = request.plan(way, input(run.meta, how: run.how, goesOn: run.goesOn))
        if let error = plan.error { throw ChatError(error) }

        run.message.given = plan.given
        run.message.sources = run.goesOn ? (run.message.sources ?? []) + plan.sources.filter { run.message.sources?.contains($0) != true } : plan.sources
        if !plan.asked.isEmpty { question.files = plan.asked }
        if question.files ?? [] != asked {
            store.append(question, chat: chat)
            emit(.message(chat: chat, shown(question, chat: chat)))
        }
        tell(run)
        emit(.room(chat: chat, firstKept: plan.firstKept, fill: plan.fill))
        tellFiles(chat, plan)
        return plan
    }

    /// The plan needs to know how much the model reads at once: else a long text would be refused, or cut, for a size that it does not have.
    @MainActor private func measure(_ run: ChatRun) async throws -> CodeOmlx? {
        run.isListening = true                                  // it can take minutes to load, so "still waiting" counts here too
        defer { run.isListening = false }
        run.lastPiece = now()
        watch(run)
        let found = await omlx.measure(run.meta.model)
        try alive(run)
        return try found.get()
    }

    /// Only for Capiz's own oMLX: nobody else uses it, so the model is loaded without a question. It is asked for once, and also after another one that
    /// is being loaded right now. How it ended comes with the state (`changed`).
    @MainActor private func load(_ run: ChatRun) async throws {
        var asked = false
        while let code = ChatErrorCode.of(omlx.state, model: run.meta.model), [.not_loaded, .loading].contains(code) {
            if code == .loading || omlx.state.state != .ready { await run.change() } else if !asked {
                let now = await omlx.load(run.meta.model)
                asked = !(now.state == .loading && now.error == .busy)      // the set-up had just begun with another one: after that it is asked again
            } else { throw ChatError(omlx.state.error.flatMap { ChatErrorCode(rawValue: $0.rawValue) } ?? code) }
            try alive(run)
        }
    }

    /// `isDropped`: "Answer now" was pressed while it was still thinking. `missing`: it began to write, and so many pages should be read first.
    private struct Turn { var thinking = "", text = "", calls: [ChatCall] = [], end: String?, isDropped = false, missing = 0 }

    /// How many more pages it should read before it writes. "Read a page before you rely on it" is a rule that small models forget: they take the lines of a list
    /// for the whole truth. At most twice in one answer, and never twice in a row: then it has its reasons.
    private func missing(_ run: ChatRun, _ plan: ChatPlan) -> Int {
        guard run.calls, run.urged.count < 2, run.urged.last != run.rounds.count, run.rounds.last?.last == false, isWebOn(run), !run.enough else { return 0 }
        let steps = run.message.steps ?? [], good = steps.filter { $0.kind == .search && $0.state == .done && $0.found?.isEmpty == false }
        guard !Set(good.flatMap { $0.found ?? [] }).subtracting(steps.filter { $0.kind == .page }.compactMap(\.n)).isEmpty else { return 0 }
        // Beside something private one page is enough: each is one more stranger who can try to trick the model.
        let wanted = isPrivate(run) || good.count == 1 ? 1 : good.count == 2 ? 2 : 4
        guard run.read.count < wanted, room(run, plan, run.rounds) >= ChatLimit.toolTokens else { return 0 }
        return min(wanted - run.read.count, left(run).pages)
    }

    /// One request, from `starting` through `reading`, `thinking` and `writing`.
    @MainActor private func listen(_ run: ChatRun, _ plan: ChatPlan) async throws -> Turn {
        let request = request, rounds = run.rounds
        let body = await Task.detached { request.body(plan, rounds: rounds) }.value        // pictures make it many megabytes
        try alive(run)
        var turn = Turn(), wrote: (first: TimeInterval, last: TimeInterval)?
        let thoughtBefore = run.message.thinking ?? "", thinkMsBefore = run.message.thinkMs
        /// Letter for letter the same: the model did not think, oMLX only says it twice.
        func showOnce() { run.message.thinking = thoughtBefore; run.message.thinkMs = thinkMsBefore; turn.thinking = "" }

        run.isListening = true
        defer { run.isListening = false }
        run.lastPiece = now()
        watch(run)
        for try await piece in asker.answer(body) {
            try alive(run)
            run.lastPiece = now()
            if run.live.quiet { run.live.quiet = false; emit(.live(run.live)); watch(run) }
            // Nobody waits for what it thinks any more. A text that has begun is the answer, and calls are refused in `use`.
            if run.enough, turn.text.isEmpty, run.rounds.last?.last == false {
                switch piece {
                case .model, .reading, .thinking: turn.isDropped = true; return turn        // that closes the connection
                default: break
                }
            }
            if case .text(let part) = piece, !ChatField.hasLetter(turn.text), ChatField.hasLetter(part), case let more = missing(run, plan), more > 0 { turn.missing = more; return turn }
            switch piece {
            case .thinking, .text: wrote = (wrote?.first ?? run.lastPiece, run.lastPiece)
            default: break
            }
            switch piece {
            case .model(let name): run.message.model = ChatText.line(name, ChatLimit.model); tell(run)
            case .reading(let done, let total):
                if [.starting, .reading].contains(run.live.phase) { enter(run, .reading, read: ChatLive.Read(done: done, total: total)) }
            case .thinking(let part) where !part.isEmpty:
                enter(run, .thinking)
                let part = ChatText.whole(part), add = turn.thinking.isEmpty && !thoughtBefore.isEmpty ? "\n\n" + part : part
                turn.thinking += part
                var thinking = (run.message.thinking ?? "") + add
                let hidden = hideKey(&thinking, add)
                run.message.thinking = thinking
                run.bytes += add.utf8.count
                if hidden { tell(run) } else { emit(.think(chat: run.chat, message: run.message.id, add: add)) }
            case .text(let part) where !part.isEmpty:
                enter(run, .writing)
                // What was said before a search is a paragraph of its own. An answer that goes on does so in the middle of a word.
                let part = ChatText.whole(part), add = turn.text.isEmpty && !run.message.text.isEmpty && !run.goesOn ? "\n\n" + part : part
                let isTwice = turn.text.isEmpty && part == turn.thinking
                turn.text += part
                run.message.text += add
                run.bytes += add.utf8.count
                let hidden = hideKey(&run.message.text, add)
                if isTwice { showOnce() }
                if isTwice || hidden { tell(run) } else { emit(.text(chat: run.chat, message: run.message.id, add: add)) }
            case .thinking, .text: break
            case .calls(let calls): turn.calls = calls
            case .end(let word): turn.end = word
            case .usage(let prompt, let answer, let ms):
                run.message.memory = ChatMemory(used: prompt + answer, max: min(model(run.meta.model).context, ChatLimit.context))
                speeds[run.chat] = .adding(answer, ms: ms ?? wrote.map { ($0.last - $0.first) * 1_000 } ?? 0, to: speeds[run.chat])
                run.live.speed = speeds[run.chat]          // goes out with the next phase
            }
            keep(run)
            if run.bytes > ChatLimit.answerBytes { turn.end = "length"; break }        // leaving the loop closes the connection
        }
        try alive(run)
        if !turn.text.isEmpty, turn.text == turn.thinking { showOnce(); tell(run) }
        // Another engine has loaded the model for this answer, and only now it says how much that one reads at once. The pages and Code wait for the number too.
        if plan.plain, let memory = run.message.memory, !model(plan.model).loaded {
            let found = await omlx.find()
            try alive(run)
            if let model = found.models.first(where: { $0.id == plan.model }) { run.message.memory = ChatMemory(used: memory.used, max: min(model.context, ChatLimit.context)) }
        }
        return turn
    }

    /// The key of oMLX can stand in a file of the owner, and the model can repeat it. It comes in pieces, so the end of the text is looked at, which
    /// is longer than any key. True: it was there, and the page needs the whole message.
    private func hideKey(_ text: inout String, _ added: String) -> Bool {
        let end = String(text.suffix(added.count + 2 * ChatLimit.key)), clean = withoutKey(end)
        guard clean != end else { return false }
        text = String(text.dropLast(end.count)) + clean
        return true
    }

    /// "Still waiting", after 15 s without any piece.
    private func watch(_ run: ChatRun) {
        guard !run.watched else { return }
        run.watched = true
        after(max(0.01, run.lastPiece + ChatLimit.quiet - now())) { [weak self, weak run] in
            guard let self, let run else { return }
            run.watched = false
            guard self.isAlive(run), run.isListening, !run.live.quiet else { return }
            if self.now() - run.lastPiece < ChatLimit.quiet { self.watch(run); return }
            run.live.quiet = true
            self.emit(.live(run.live))
        }
    }

    /// Every two seconds while something new comes: this is what is left after a crash.
    private func keep(_ run: ChatRun) {
        guard !run.saving else { return }
        run.saving = true
        after(ChatLimit.runningSeconds) { [weak self, weak run] in
            guard let self, let run else { return }
            run.saving = false
            if self.isAlive(run) { self.store.running(run.message, chat: run.chat) }
        }
    }

    // MARK: - The two tools

    @MainActor private func use(_ turn: Turn, _ run: ChatRun, _ plan: ChatPlan) async throws {
        var round = ChatRound(thinking: turn.thinking, text: turn.text, calls: turn.calls, replies: []), isVain = true
        // It was told to answer and calls once more: it hears the same again, nothing is run, and from now on calls are forbidden. What it writes beside that call is
        // its answer, and often all that comes.
        let isOverdue = run.rounds.last?.last == true
        if !isOverdue { aside(turn.text, run) }
        var stopped: ChatToolMiss? = isOverdue ? (run.enough ? .enough : .limit) : nil
        for call in turn.calls {
            let reply: String, room = room(run, plan, run.rounds + [round])
            if stopped == nil {
                if !plan.calls || !isWebOn(run) { stopped = .unknown } else if run.enough { stopped = .enough }
                else if room < ChatLimit.toolTokens { stopped = .limit }        // before anything goes out for which there is no room
            }
            if let stopped { reply = request.miss(stopped, left: left(run)) } else {
                let used = try await use(call, run, room)
                switch used {
                case .said(let text): reply = text
                case .missed(let why): reply = request.miss(why, left: left(run))
                case .over(let why): stopped = why; reply = request.miss(why, left: left(run))
                }
                switch used {
                case .missed(.searches), .missed(.pages), .missed(.limit), .missed(.twice), .missed(.read), .missed(.tried), .missed(.site), .missed(.source), .missed(.unknown), .missed(.arguments): break
                default: isVain = false
                }
            }
            round.replies.append(.init(call: call.id, text: reply))
        }
        run.rounds.append(round)
        // Calls of one round were written together, before the model could know that nothing is left. So three rounds, not three calls.
        run.vain = isVain ? run.vain + 1 : 0
        let isOver = stopped != nil || left(run) == ChatLeft(searches: 0, pages: 0) || run.vain >= 3 || run.rounds.count >= ChatLimit.rounds
        if isOver || room(run, plan, run.rounds) < ChatLimit.toolTokens { close(run, isTold: stopped != nil) }
        run.rounds[run.rounds.count - 1].closed = isOverdue
        enter(run, .starting)
    }

    /// "Now I open the reviews." is no part of the answer: as soon as its calls are there it stands with the thoughts, and the answer begins with what matters.
    /// A long text stays, it may be half of the answer.
    private func aside(_ text: String, _ run: ChatRun) {
        guard ChatField.hasLetter(text), text.count <= ChatLimit.aside, run.message.text.hasSuffix(text) else { return }
        run.message.text = String(run.message.text.dropLast(text.count))
        while run.message.text.last?.isNewline == true { run.message.text.removeLast() }
        run.message.thinking = [run.message.thinking ?? "", text.trimmingCharacters(in: .whitespacesAndNewlines)].filter { !$0.isEmpty }.joined(separator: "\n\n")
        tell(run)
    }

    /// No more searches and pages. That is said where the model reads it last: behind a page or a result, not in it.
    private func close(_ run: ChatRun, isTold: Bool = false) {
        guard let at = run.rounds.indices.last else { return }
        run.rounds[at].last = true
        guard !isTold, let end = run.rounds[at].replies.indices.last else { return }
        let words = request.miss(run.enough ? .enough : .limit, left: ChatLeft(searches: 0, pages: 0))
        if run.rounds[at].replies[end].text != words { run.rounds[at].replies[end].text += "\n" + words }
    }

    /// What this answer may still do.
    private func left(_ run: ChatRun) -> ChatLeft {
        guard isWebOn(run), !run.enough else { return ChatLeft(searches: 0, pages: 0) }
        let most = isPrivate(run) ? (ChatLimit.fewSearches, ChatLimit.fewOpened) : (ChatLimit.searches, ChatLimit.opened)
        // A mark has three digits. When all numbers are used up, words would go out for results that nobody can take.
        let isFull = store.sources(run.chat).count >= ChatLimit.sourcesPerChat
        return ChatLeft(searches: isFull ? 0 : max(0, most.0 - run.searches), pages: max(0, most.1 - run.opened))
    }

    /// Files, pictures, pasted text or a page behind a secret link are in this chat: each search and each page of a stranger is one more way out for them.
    private func isPrivate(_ run: ChatRun) -> Bool {
        let beside = run.beside ?? (!store.files(run.chat).isEmpty || store.path(run.chat, to: run.question).contains { $0.role == .user && !$0.strange.isEmpty })
        run.beside = beside
        return beside || store.sources(run.chat).contains { isTheirs($0, run.chat) }
    }

    /// What the owner opens with a secret link is theirs, like a file: "https://papers.example/s/9fK2xQ7LmZ3a"
    /// Also when that link has led to a plain address.
    private func isTheirs(_ source: ChatSource, _ chat: String) -> Bool { source.by == .owner && store.addresses(source.n, chat: chat).contains(where: ChatWall.isSecret) }

    /// The tokens that results and pages may still add. The plan left room for a whole answer: three quarters of it stay, for a model that has read much also
    /// thinks before it writes.
    private func room(_ run: ChatRun, _ plan: ChatPlan, _ rounds: [ChatRound]) -> Int {
        let all = min(model(run.meta.model).context, ChatLimit.context), wrapping = 12
        let texts = rounds.flatMap { [$0.thinking, $0.text] + $0.calls.map { $0.name + $0.arguments } + $0.replies.map(\.text) }
        return all - min(ChatLimit.leastAnswer, all / 2 * 3 / 4) - ChatLimit.spareTokens - plan.fill.reduce(0) { $0 + $1.size }
            - texts.reduce(0) { $0 + request.tokens($1) + wrapping }
    }

    /// The beginning of a page that has at most so many tokens.
    private func cut(_ text: String, _ most: Int) -> String {
        guard request.tokens(text) > most else { return text }
        var (fits, over) = (0, text.utf16.count)
        while over - fits > 1 {
            let half = (fits + over) / 2
            if request.tokens(ChatText.cut(text, half)) <= most { fits = half } else { over = half }
        }
        return ChatText.cut(text, fits)
    }

    /// Turning the web off counts at once, turning it on from the next question.
    private func isWebOn(_ run: ChatRun) -> Bool { run.meta.web && store.chat(run.chat)?.web == true }

    /// `over`: no more calls in this answer.
    private enum Used { case said(String), missed(ChatToolMiss), over(ChatToolMiss) }

    @MainActor private func use(_ call: ChatCall, _ run: ChatRun, _ room: Int) async throws -> Used {
        let arguments = (try? JSONSerialization.jsonObject(with: Data(call.arguments.utf8))) as? [String: Any] ?? [:]
        switch call.name {
        case ChatTool.search:
            let typed = store.message(run.question, chat: run.chat)?.own ?? ""
            guard let query = arguments["query"] as? String, case let asked = ChatSite.taken(outOf: query, typed: typed), case let words = ChatText.words(withoutKey(asked.words)), !words.isEmpty
            else { return .missed(.arguments) }
            let site = asked.site ?? (arguments["site"] as? String).flatMap { ChatSite(rawValue: $0.lowercased()) }
            let left = left(run)
            guard left.searches > 0 else { return .missed(left.pages > 0 ? .searches : .limit) }
            // Also when it failed: the same words would tell somebody the same once more, and find no more.
            guard run.message.steps?.contains(where: { $0.kind == .search && $0.state != .refused && $0.words == words && $0.site == site }) != true else { return .missed(.twice) }
            run.searches += 1
            return try await search(words, site, run, room)
        case ChatTool.open:
            guard let number = CodeField.int(arguments["source"]) else { return .missed(.arguments) }
            guard let source = store.sources(run.chat).first(where: { $0.n == number }), let url = URL(string: source.url) else { return .missed(.source) }
            let left = left(run)
            guard left.pages > 0 else { return .missed(left.searches > 0 ? .pages : .limit) }
            guard !run.tried.contains(number) else { return .missed(run.read.contains(number) ? .read : .tried) }
            // The owner's own links are all read: he has chosen them. Else a site counts when it is asked, also if it fails: each visit tells it something, and it
            // could fail on purpose to be asked more often.
            let site = ChatCenter.site(source.url)
            guard source.by == .owner || run.sites[site, default: 0] < ChatLimit.perSite else { return .missed(.site) }
            run.tried.insert(number)
            run.sites[site, default: 0] += 1
            return try await open(source, url, run, room)
        default: return .missed(.unknown)
        }
    }

    /// What counts as one site. Where everybody can have a place of their own it is that place: a project, a forum.
    private static func site(_ url: String) -> String {
        var site = ChatText.site(url)
        if site.hasSuffix(".reddit.com") { site = "reddit.com" }
        guard ["github.com", "gitlab.com", "reddit.com"].contains(site), let path = URLComponents(string: url)?.path else { return site }
        return ([site] + path.lowercased().split(separator: "/").prefix(2).map(String.init)).joined(separator: "/")
    }

    private func show(_ step: ChatStep, _ run: ChatRun) {
        var steps = run.message.steps ?? []
        if let at = steps.firstIndex(where: { $0.id == step.id }) { steps[at] = step } else { steps.append(step) }
        run.message.steps = steps
        tell(run)
        keep(run)
    }

    private func newStep(_ kind: ChatStep.Kind, _ run: ChatRun) -> ChatStep { ChatStep(id: "s-\((run.message.steps ?? []).count + 1)", kind: kind, state: .running) }

    /// For what goes on in the internet: it is cancelled in the moment in which the owner turns the web off or wants the answer now. Nil: he did.
    @MainActor private func onWeb<T>(_ run: ChatRun, _ work: @escaping @MainActor () async -> T) async throws -> T? {
        var out: T?
        let task = Task { @MainActor [weak run] in
            out = await work()
            run?.wake()
        }
        defer { task.cancel() }
        while out == nil, isWebOn(run), !run.enough { await run.change(); try alive(run) }
        return out
    }

    /// Nobody looks at the words before they go out. So this does: the model picks them, and a file, a page or a result can have told it which ones.
    /// Everything about this chat that must not leave the Mac goes into the wall, and what stands in `asked` is the only thing that surely may.
    func wall(_ run: ChatRun) -> ChatWall {
        let chat = run.chat, files = store.files(chat), path = store.path(chat, to: run.question), answers = path.filter { $0.role == .model } + [run.message]
        var wall = ChatWall()
        for message in path where message.role == .user {
            wall.files += message.strange
            if message.id == run.question { wall.asked = message.own + "\n" + (message.day ?? ""); continue }
            wall.talk.append(message.own)
        }
        wall.said = answers.dropLast().map(\.text)
        wall.files += files.map(\.name) + files.map { reader.pages($0).joined(separator: "\n") }.filter { !$0.isEmpty }
        wall.blind = files.contains { $0.kind == .picture }
        for source in store.sources(chat) where source.by == .search || source.read || !source.snippet.isEmpty {
            let texts = [source.title, source.snippet, store.webText(source.n, chat: chat) ?? ""].filter { !$0.isEmpty }
            if isTheirs(source, chat) { wall.files += texts } else { wall.web += texts }
        }
        func searches(_ message: ChatMessage, _ states: [ChatStep.State]) -> [String] { (message.steps ?? []).filter { $0.kind == .search && states.contains($0.state) }.compactMap(\.words) }
        // A search that failed counts only if it reached somebody, as far as Capiz can know that. Without a connection nobody heard the words.
        let heard: Set<ChatErrorCode?> = [.web_none, .web_busy, .web_key, .web_used, .web_full]
        wall.gone = answers.flatMap { ($0.steps ?? []).filter { $0.kind == .search && ($0.state == .done || $0.state == .failed && $0.by?.isEmpty == false && heard.contains($0.error)) }.compactMap(\.words) }
        // All of this chat, also under a question that was changed and in an answer that is gone, and those of which nobody knows how far they came: what was sent
        // was sent. The newest ones last.
        wall.tried = (store.answers(chat).filter { $0.id != run.message.id } + [run.message]).flatMap { searches($0, [.done, .failed]) }
        return wall
    }

    /// Whether these words may go to the search service.
    @MainActor private func isSafe(_ words: String, _ run: ChatRun) async -> Bool {
        let wall = wall(run)
        return await withCheckedContinuation { done in
            var isDone = false
            func end(_ safe: Bool) { if !isDone { isDone = true; done.resume(returning: safe) } }
            Task.detached { let safe = !wall.stops(words); await MainActor.run { end(safe) } }          // long files take a moment
            // A text that was made for it could keep the wall busy for minutes. What was not looked at does not go out.
            DispatchQueue.main.asyncAfter(deadline: .now() + ChatLimit.wallSeconds) { end(false) }
        }
    }

    /// The words have passed the wall. The services with a key are asked one after the other until one finds something, the one that the owner chose first. If none
    /// of them could search, the free search of oMLX is asked. That one can't be told a site: it gets its name behind the words. Everybody stands in `step.by` before
    /// the words go to them, so the answer names them also if it is stopped in the middle. Nil: the owner ended it, and nobody else was asked.
    @MainActor private func find(_ step: ChatStep, _ run: ChatRun) async -> Result<[ChatFound], ChatError>? {
        var step = step
        let words = step.words ?? "", site = step.site, named = site.map { ChatText.words(words + " " + $0.word) } ?? words
        /// Between two requests: nothing more goes out for an answer that has ended, or after a click on "Web" or "Answer now".
        func isWanted() -> Bool { !Task.isCancelled && isAlive(run) && isWebOn(run) && !run.enough }
        func tell(_ services: ChatService...) { step.by = (step.by ?? []) + services; show(step, run) }
        // `refused`: why a key does not work. That helps the owner most, but not if there is another key that does: then `trouble` counts, what went wrong there.
        var hasNone = false, works = false, refused: ChatError?, trouble: ChatError?
        func failed(_ error: ChatError) {
            guard error.code != .web_key, error.code != .web_used else { return refused = refused ?? error }
            works = true
            if error.code != .web_none { trouble = trouble ?? error }
        }
        /// What the last ones say. But `web_full` turns the web off.
        func end(_ result: Result<[ChatFound], ChatError>) -> Result<[ChatFound], ChatError> {
            guard case .failure(let error) = result, error.code != .web_full else { return result }
            return hasNone ? .success([]) : .failure((works ? trouble : refused) ?? error)
        }
        // Posts can't be opened from here, so what the list says is all there is, and Firecrawl says the most. Tavily has none of Reddit at all.
        let first = site?.isShut == true ? .firecrawl : store.prefs.searchFirst, saved = finders.filter(\.state.saved)
        for finder in saved.filter({ $0.service == first }) + saved.filter({ $0.service != first }) {
            if finder.rests { finder.state.error.map { failed(ChatError($0)) }; continue }
            guard isWanted() else { return nil }
            // The free search has some pages of Reddit, now and then. So both are asked at once, Tavily for pages that speak of it.
            if site == .reddit, finder.service == .tavily {
                guard !run.freeIsFull else {
                    tell(.tavily)
                    let more = await finder.search(named, site: nil)
                    if case .failure(let error) = more { failed(error) }
                    return end(more)
                }
                tell(.tavily, .free)
                async let free = asker.search(named)
                async let paid = finder.search(named, site: nil)
                let (some, more) = await (free, paid)
                if case .failure(let error) = some, error.code == .web_full { run.freeIsFull = true }
                if case .failure(let error) = more { failed(error) }
                return end(ChatCenter.both(some, more))
            }
            tell(finder.service)
            switch await finder.search(words, site: site) {
            case .success(let found) where !found.isEmpty: return .success(found)
            case .success: hasNone = true
            case .failure(let error): failed(error)
            }
        }
        if hasNone { return .success([]) }
        guard isWanted() else { return nil }
        // oMLX picks another search service each time, and some of them find nothing where others do. The same words again tell nobody more.
        tell(.free)
        var result = await asker.search(named)
        for _ in 1..<ChatLimit.searchTries {
            guard case .success(let found) = result, found.isEmpty, isWanted() else { break }
            result = await asker.search(named)
        }
        return end(result)
    }

    /// First what is from Reddit itself, then the others. If one of the two failed, the other one is enough. `web_full` turns the web off, but only if it is all
    /// there is: nothing of a free search that opens pages by itself is used, and a service with a key goes on without it.
    private static func both(_ free: Result<[ChatFound], ChatError>, _ paid: Result<[ChatFound], ChatError>) -> Result<[ChatFound], ChatError> {
        if case .failure(let error) = free, error.code == .web_full, case .failure = paid { return free }
        guard case .success(let some) = free else { return paid }
        guard case .success(let more) = paid else { return free }
        var seen = Set<String>()
        let all = (some + more).filter { seen.insert($0.url).inserted }
        func isReddit(_ one: ChatFound) -> Bool { let site = ChatText.site(one.url); return site == "reddit.com" || site.hasSuffix(".reddit.com") }
        return .success(all.filter(isReddit) + all.filter { !isReddit($0) })
    }

    @MainActor private func search(_ words: String, _ site: ChatSite?, _ run: ChatRun, _ room: Int) async throws -> Used {
        var step = newStep(.search, run)
        (step.words, step.site) = (words, site)
        // Looking takes its time beside long files: nobody waits for it after a click on "Web" or "Answer now", and then nothing goes out.
        guard let safe = try await onWeb(run, { [weak self] in await self?.isSafe(words, run) ?? false }), isWebOn(run), !run.enough else { return .over(run.enough ? .enough : .unknown) }
        guard safe else {
            // The model may try with other words. Not for ever: a page can want just that.
            if run.held < ChatLimit.held { run.held += 1; run.searches -= 1 }
            step.state = .refused
            show(step, run)
            return .missed(.refused)
        }
        show(step, run)
        enter(run, .searching)
        let shown = step, asked = try await onWeb(run, { [weak self] in await self?.find(shown, run) })
        step.by = run.message.steps?.first { $0.id == shown.id }?.by
        guard let asked, let result = asked else {
            step.state = .failed                                // no error: the owner ended it
            show(step, run)
            return .over(run.enough ? .enough : .unknown)
        }
        switch result {
        case .failure(let error):
            (step.state, step.error) = (.failed, error.code)
            show(step, run)
            guard error.code == .web_full else { return .missed(.failed(error.code)) }
            // oMLX opened pages by itself, unchecked: no more searches in this chat until the owner turns the web on again.
            if var meta = store.chat(run.chat) { meta.web = false; store.save(meta); tell(run.chat) }
            return .over(.failed(error.code))
        case .success(let found):
            let list = ChatSites.ordered(found.filter { !ChatText.site($0.url).isEmpty }, most: ChatLimit.found)
                .map { ChatSource(n: 0, url: $0.url, site: ChatText.site($0.url), title: $0.title, snippet: $0.snippet, by: .search, day: $0.day) }
            let sources = store.add(list, chat: run.chat)
            use(sources, run)
            (step.state, step.found) = (.done, sources.map(\.n))
            show(step, run)
            guard !sources.isEmpty else { return .missed(.nothing) }
            var told = sources                                  // the best ones come first
            let note = ChatSites.missing(site, in: sources)
            func size() -> Int { request.tokens(request.results(told, left: left(run)) + note) }
            // Long texts are good, but other searches and the pages need their room too.
            if size() > room / 3 { told = told.map { var one = $0; one.snippet = ChatText.cut(one.snippet, ChatLimit.snippet); return one } }
            while told.count > 1, size() > room { told.removeLast() }
            return .said(request.results(told, left: left(run)) + note)
        }
    }

    /// The page has to know them before the message that names them.
    private func use(_ sources: [ChatSource], _ run: ChatRun) {
        if !sources.isEmpty { emit(.sources(chat: run.chat, sources)) }
        let known = run.message.sources ?? []
        run.message.sources = known + sources.map(\.n).filter { !known.contains($0) }
    }

    @MainActor private func open(_ source: ChatSource, _ url: URL, _ run: ChatRun, _ room: Int) async throws -> Used {
        var step = newStep(.page, run)
        step.n = source.n
        show(step, run)
        enter(run, .opening)
        guard let result = try await onWeb(run, { [web] in await web.page(url) }) else {
            (step.state, step.error) = (.failed, .page_none)
            show(step, run)
            return .over(run.enough ? .enough : .unknown)
        }
        let failed: ChatErrorCode
        switch result {
        case .failure(let error): failed = error.code
        case .success(let page):
            if let read = store.saveWebPage(page, n: source.n, chat: run.chat), let text = store.webText(source.n, chat: run.chat) {
                run.opened += 1
                run.read.insert(source.n)
                let site = ChatCenter.site(read.url)
                if site != ChatCenter.site(source.url) { run.sites[site, default: 0] += 1 }     // it was led on to another one
                use([read], run)
                var seen = isWebOn(run) && !run.enough && run.read.count <= ChatLimit.picturePages ? try await pictures(page, read, run) : read
                if seen != read { use([seen], run) }
                step.state = .done
                show(step, run)
                let part = cut(text, room - request.tokens(request.page(seen, "")) - 10)        // for "only the beginning"
                if part != text { seen.cut = true }
                return .said(request.page(seen, part))
            }
            failed = .no_space
        }
        // Many sites let no program in, so some failures are free. Not beside something private: a site that wants it could fail on purpose and still see who asks.
        if run.lost < ChatLimit.lost, !isPrivate(run) { run.lost += 1 } else { run.opened += 1 }
        (step.state, step.error) = (.failed, failed)
        show(step, run)
        return .missed(.failed(failed))
    }

    /// The pictures of a page as they come in, by their place in its list.
    private final class Pictures { var ended = Set<Int>(), good: [Int: ChatImage] = [:], isOver = false }

    /// Up to three pictures of a page that was just opened. All that the page offers are asked for at the same time, and the first good ones count, in the order
    /// of the page. The model has no say in it: a choice of its own could carry something out.
    @MainActor private func pictures(_ page: ChatPage, _ source: ChatSource, _ run: ChatRun) async throws -> ChatSource {
        let offers = Array(page.pictures.prefix(ChatLimit.webPictureOffers)), all = Pictures()
        guard source.pictures == nil, !offers.isEmpty else { return source }    // it was opened before: a mark must never lead to another picture
        let tasks = offers.enumerated().map { i, offer in
            Task { @MainActor [web, reader, weak run] in
                var image: ChatImage?
                if let url = URL(string: offer.url), case .success(let data) = await web.picture(url), !Task.isCancelled { image = try? await reader.webPicture(data).get() }
                all.ended.insert(i)
                all.good[i] = image
                run?.wake()
            }
        }
        defer { tasks.forEach { $0.cancel() } }
        after(ChatLimit.webPictureSeconds) { [weak run] in all.isOver = true; run?.wake() }
        /// Three good ones, and none before them that could still come.
        func isEnough() -> Bool { offers.indices.prefix { all.ended.contains($0) }.filter { all.good[$0] != nil }.count >= ChatLimit.webPictures }
        while !all.isOver, isWebOn(run), !run.enough, all.ended.count < offers.count, !isEnough() { await run.change(); try alive(run) }
        let best = offers.indices.compactMap { i in all.good[i].map { (alt: offers[i].alt, image: $0) } }.prefix(ChatLimit.webPictures)
        return best.isEmpty ? source : store.saveWebPictures(Array(best), n: source.n, chat: run.chat) ?? source
    }

    // MARK: - The end

    /// Every end goes through here, once: stored first, then told.
    func finish(_ run: ChatRun, _ end: ChatEnd, _ error: ChatError? = nil) {
        guard isAlive(run) else { return }
        enter(run, .stopping)
        drop(run)
        let chat = run.chat
        run.message.steps = run.message.steps.map { $0.map { step in
            var step = step
            if step.state == .running { (step.state, step.error) = (.failed, step.kind == .page ? .page_none : end == .stopped ? nil : .web_none) }
            return step
        } }
        run.message.end = end
        run.message.error = error?.code
        run.message.detail = error?.detail.map { ChatText.cut(withoutKey(ChatText.whole($0)), ChatLimit.detail) }
        run.message.ms = (run.message.ms ?? 0) + Int(max(0, now() - run.began) * 1_000)
        if store.append(run.message, chat: chat) == nil { store.running(nil, chat: chat) } else {
            // `running.json` stays: after a new start its text is still there.
            (run.message.end, run.message.error, run.message.detail) = (.error, .no_space, nil)
            unsaved[chat] = run.message
        }
        if var meta = store.chat(chat) {
            meta.memory = run.message.memory ?? meta.memory
            meta.unread = !isOpen(chat)
            store.save(meta)
        }
        tell(run)
        tellRoom(chat)
        emit(.live(ChatLive(chat: chat, since: clock(), speed: speeds[chat])))
        tell(chat)
    }

    /// Ends the work without a word. The connection is closed at once, and whatever waits finds out that it is over.
    func drop(_ run: ChatRun) {
        runs[run.chat] = nil
        run.task?.cancel()
        run.wake()
    }
}
