import Foundation

/// The "Chat" section: owns the running answers and tells every open view what changed. It decides how many answers may run, what a chat may
/// do now, and what is stored when. `ChatBridge` checks what a page sends before it gets here. How an answer is made stands in
/// `ChatCenterAnswer.swift`. Everything runs on the main thread. What throws throws a `ChatError`.
final class ChatCenter {
    struct Parts {
        var store: ChatStoring
        var omlx: ChatOmlx
        var asker: ChatAsking
        var reader: ChatReading
        var web: ChatFetching
        var voice: ChatVoicing
        var request: ChatRequesting.Type
        var passage: ChatPassaging.Type
        var finders: [ChatFinding] = []                         // none: only oMLX searches
    }

    let store: ChatStoring, omlx: ChatOmlx, asker: ChatAsking, reader: ChatReading, web: ChatFetching, voice: ChatVoicing
    let request: ChatRequesting.Type, passage: ChatPassaging.Type, finders: [ChatFinding]

    /// Uptime for lengths of time, `clock` for the times that are stored.
    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    var clock: () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1_000) }
    var after: (TimeInterval, @escaping () -> Void) -> Void = ChatCenter.later
    /// For the small windows: the title of a chat may be another one now, and a chat that was deleted.
    var onChat: (ChatInfo) -> Void = { _ in }
    var onGone: (String) -> Void = { _ in }
    /// New chats have another model.
    var onModel: () -> Void = {}

    /// By chat. Not in it: nothing runs there.
    var runs: [String: ChatRun] = [:] { didSet { if runs.isEmpty != oldValue.isEmpty { awake = runs.isEmpty ? nil : Awake() } } }
    /// While an answer is written macOS must not slow Capiz down, also behind other windows. The Mac may still go to sleep.
    private var awake: Awake?
    private final class Awake {
        private let activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "An answer is being written")
        deinit { ProcessInfo.processInfo.endActivity(activity) }
    }
    /// Answers whose end could not be stored because the disk is full. They count until they can be.
    var unsaved: [String: ChatMessage] = [:]
    /// How fast the answers of a chat came, as long as Capiz runs.
    var speeds: [String: AnswerSpeed] = [:]

    private var views: [View] = []
    private var told: [String: [String: ChatFile]] = [:]        // by chat, as the views that have it open know its files
    private var taking: [String: Int] = [:]                     // by chat, how many times files are being copied in
    var isComing: (String) -> Bool = { _ in false }             // whether a file for this chat is on its way from the phone (PhoneHub)
    private var hadKey: Bool
    private var showNext: String?                               // the main page is not there yet
    private weak var listener: ChatOutlet?                      // where the microphone was turned on
    private weak var speaker: ChatOutlet?                       // where reading aloud was started
    private var asksForVoice = false                            // macOS asks the owner for its permissions

    /// What is kept about one view.
    private final class View {
        weak var outlet: ChatOutlet?
        var box = ChatOutbox()
        var seq = 0
        var connected = false, sending = false, waiting = false
        var page = 0                                            // counts the pages, so an answer of an old one is not taken for the new one
        var lastBatch: TimeInterval = -1
        var lost = 0                                            // batches in a row that failed
        var gap = false                                         // a batch must follow, even an empty one: only then the page notices
        init(_ outlet: ChatOutlet) { self.outlet = outlet }
    }

    init(_ parts: Parts) {
        (store, omlx, asker, reader) = (parts.store, parts.omlx, parts.asker, parts.reader)
        (web, voice, request, passage, finders) = (parts.web, parts.voice, parts.request, parts.passage, parts.finders)
        hadKey = parts.omlx.hasKey
        omlx.onChange = { [weak self] in self?.changed($0) }
        reader.onChange = { [weak self] in self?.changed($0) }
        for finder in finders { finder.onChange = { [weak self] _ in if let self { emit(.searchKey(searchKeys)) } } }
        voice.onChange = { [weak self] in self?.emit(.voice($0)) }
        voice.onHeard = { [weak self] in self?.emit(.heard(chat: $0, text: $1, final: $2)) }
        voice.onLevel = { [weak self] in self?.emit(.level(chat: $0, level: $1)) }
        useVoice()
    }

    /// A timer that also fires while a menu is open or a window is being resized.
    static func later(_ seconds: TimeInterval, _ block: @escaping () -> Void) {
        RunLoop.main.add(Timer(timeInterval: seconds, repeats: false) { _ in block() }, forMode: .common)
    }

    /// Capiz ends. What was written so far is stored now, there is no later. The temporary chats go.
    func endAll() {
        for run in Array(runs.values) { finish(run, .closed) }
        // The disk was full when these ended. There can be room now.
        for (chat, late) in unsaved where store.append(late, chat: chat) == nil {
            store.running(nil, chat: chat)
            unsaved[chat] = nil
        }
        voice.stop()
        voice.quiet()
        reader.stop(nil)
        views.forEach { $0.connected = false }
        for meta in store.chats where meta.temporary == true { _ = store.delete(meta.id) }
    }

    // MARK: - Views come, look and go

    func add(_ outlet: ChatOutlet) {
        guard view(outlet) == nil else { return }
        views.removeAll { $0.outlet == nil }
        views.append(View(outlet))
    }

    /// The window was closed. An empty chat that belonged to it goes with it. If something was written or dropped there it becomes
    /// an empty chat of the main page, where "New chat" shows it.
    func remove(_ outlet: ChatOutlet) {
        let chat = outlet.chat
        leave(outlet)
        views.removeAll { $0.outlet === outlet || $0.outlet == nil }
        guard outlet.isWindow, let chat, var meta = store.chat(chat), meta.window && meta.empty || meta.temporary == true, !isOpen(chat) else { return }
        if isBlank(meta) { erase(chat); return }
        guard meta.window else { return }
        meta.window = false
        store.save(meta)
        tell(chat)
    }

    /// The page is being loaded again, or it crashed. It says hello when it is back.
    func pageGone(_ outlet: ChatOutlet) {
        guard let view = view(outlet) else { return }
        view.page += 1
        disconnect(view)
    }

    /// The view shows no chat any more, or another one: nobody sees the microphone there, and nobody expects a voice.
    private func leave(_ outlet: ChatOutlet) {
        if listener === outlet { listener = nil; voice.stop() }
        if speaker === outlet { speaker = nil; voice.quiet() }
        guard let chat = outlet.chat else { return }
        outlet.chat = nil
        if !isOpen(chat) { told[chat] = nil }
    }

    private func disconnect(_ view: View) {
        (view.connected, view.sending, view.gap, view.lost) = (false, false, false, 0)
        view.box = ChatOutbox()
        guard let outlet = view.outlet else { return }
        let chat = outlet.chat
        leave(outlet)
        if outlet.isWindow { outlet.chat = chat }               // a small window never has another one
    }

    private func view(_ outlet: ChatOutlet) -> View? { views.first { $0.outlet === outlet } }
    func isOpen(_ chat: String) -> Bool { views.contains { $0.outlet?.chat == chat } }

    /// `active` is false in the read-only test: then nothing is looked for.
    func hello(_ outlet: ChatOutlet, window: ChatWindowInfo? = nil, active: Bool = true) throws -> ChatHello {
        guard let view = view(outlet) else { throw ChatError(.not_now) }
        if active, ![.ready, .loading, .searching].contains(omlx.state.state) { Task { @MainActor [omlx] in _ = await omlx.find() } }
        view.connected = true
        (view.gap, view.lost) = (false, 0)
        view.box = ChatOutbox()                                 // all of it is in this answer
        if !outlet.isWindow {
            leave(outlet)                                       // it opens one right after this
            if !outlet.isPhone, let chat = showNext { showNext = nil; emit(.show(chat: chat)) }
        }
        let chats = store.chats.filter { !($0.window && $0.empty) || $0.id == outlet.chat }.map(info)
        return ChatHello(seq: view.seq, omlx: omlx.state, key: CodeKeyState(saved: omlx.hasKey), search: searchKeys, prefs: store.prefs,
                         chats: chats, voice: voice.state, window: window).seen(by: place(outlet))
    }

    /// nil closes. With a message the version that holds it becomes the visible one; not while an answer runs, that one is always visible.
    func open(_ outlet: ChatOutlet, _ chat: String?, message: String? = nil) throws -> ChatSnapshot? {
        guard let view = view(outlet) else { throw ChatError(.not_now) }
        guard let chat else { leave(outlet); return nil }
        var meta = try existing(chat)
        if let message, runs[chat] == nil {
            guard store.choose(message, chat: chat) else { throw ChatError(.gone) }
            if store.chat(chat)?.leaf != meta.leaf { emit(.path(try snapshot(chat)), but: outlet); tellFiles(chat) }
            meta = try existing(chat)
        }
        if outlet.chat != chat { leave(outlet); outlet.chat = chat }
        sweep()
        view.box.opened(chat)
        if meta.unread { meta.unread = false; store.save(meta); tell(chat) }
        settleModel(chat)
        reader.goOn(chat)
        let found = try snapshot(chat)
        if told[chat] == nil { told[chat] = ChatCenter.byId(found.files) }
        return found
    }

    /// The main page opens this chat, now or when it is there.
    func show(_ chat: String) {
        if views.contains(where: { $0.connected && $0.outlet?.isWindow == false && $0.outlet?.isPhone == false }) { emit(.show(chat: chat)) } else { showNext = chat }
    }

    // MARK: - Batches of events

    private func place(_ outlet: ChatOutlet) -> ChatView { ChatView(window: outlet.isWindow, chat: outlet.chat, phone: outlet.isPhone) }

    /// `to`: only this view.
    func emit(_ event: ChatEvent, but: ChatOutlet? = nil, to only: ChatOutlet? = nil) {
        for view in views {
            guard view.connected, let outlet = view.outlet, outlet !== but, only == nil || outlet === only, let seen = event.seen(by: place(outlet)), !isForeign(event, outlet) else { continue }
            view.box.add(seen)
            // A page that takes nothing for a long time: it finds a gap in the numbers and starts over.
            if view.box.count > 6_000 { view.box = ChatOutbox(); view.seq += 1; view.gap = true }
            soon(view)
        }
    }

    /// The empty chat of a small window is no chat for the main page.
    private func isForeign(_ event: ChatEvent, _ outlet: ChatOutlet) -> Bool {
        guard !outlet.isWindow, let chat = event.chat, chat != outlet.chat, let meta = store.chat(chat), meta.window, meta.empty else { return false }
        if case .show = event { return false }
        return true
    }

    private func soon(_ view: View) {
        guard view.connected, !view.sending, !view.waiting, view.box.count > 0 || view.gap else { return }
        view.waiting = true
        after(max(0, view.lastBatch + (view.lost > 1 ? 1 : ChatLimit.batchSeconds) - now())) { [weak self, weak view] in
            guard let self, let view else { return }
            view.waiting = false
            self.flush(view)
        }
    }

    private func flush(_ view: View) {
        guard view.connected, !view.sending, view.box.count > 0 || view.gap, let outlet = view.outlet else { return }
        view.seq += 1
        (view.sending, view.gap, view.lastBatch) = (true, false, now())
        let page = view.page
        outlet.push(ChatEvent.batch(view.box.take(), seq: view.seq)) { [weak self, weak view] result in
            guard let self, let view, view.page == page else { return }
            view.sending = false
            switch result {
            case .taken: view.lost = 0
            case .missing: self.disconnect(view)                // silence until it says hello
            case .failed:
                view.lost += 1
                view.gap = view.lost < 4                        // a page that can't take anything is not asked for ever
            }
            self.soon(view)
        }
    }

    // MARK: - What a chat looks like

    func existing(_ chat: String) throws -> ChatMeta {
        guard let meta = store.chat(chat) else { throw ChatError(.gone) }
        return meta
    }

    func info(_ meta: ChatMeta) -> ChatInfo { meta.info(phase: runs[meta.id]?.live.phase ?? .idle) }

    func tell(_ chat: String) {
        guard let meta = store.chat(chat) else { return }
        let info = info(meta)
        emit(.chat(info))
        onChat(info)
    }

    /// As the store has it, but with what is being written now.
    func message(_ id: String, chat: String) -> ChatMessage? {
        if let run = runs[chat], run.message.id == id { return run.message }
        if let late = unsaved[chat], late.id == id { return late }
        return store.message(id, chat: chat)
    }

    func path(_ chat: String, to message: String? = nil) -> [ChatMessage] {
        store.path(chat, to: message).map { self.message($0.id, chat: chat) ?? $0 }
    }

    func shown(_ message: ChatMessage, chat: String) -> ChatShown { message.shown(store.versions(message.id, chat: chat)) }

    func model(_ id: String) -> CodeModel {
        omlx.state.models.first { $0.id == id } ?? CodeModel(id: id, name: id, loaded: false, loading: false, sees: true, context: ChatLimit.context, thinking: [])
    }

    func input(_ meta: ChatMeta, how: ChatHow = .same, goesOn: Bool = false) -> ChatInput {
        ChatInput(model: model(meta.model), thinking: meta.thinking, how: how, goesOn: goesOn, web: meta.web, webEver: meta.webEver, plain: omlx.other != nil,
                  sources: store.sources(meta.id), files: store.files(meta.id), pages: reader.pages, picture: reader.sent,
                  webText: { [store] in store.webText($0, chat: meta.id) })
    }

    /// What the next question would find. While a model of another engine rests nobody knows how much it will read. Then nothing is called too much here:
    /// `prepare` finds it out.
    func outlook(_ meta: ChatMeta) -> ChatPlan {
        var input = input(meta)
        if let other = omlx.other, other.kind != .plain, !input.model.loaded { input.model.context = ChatLimit.context }
        return request.plan(path(meta.id), input)
    }

    func snapshot(_ chat: String) throws -> ChatSnapshot {
        let meta = try existing(chat), plan = outlook(meta)
        return ChatSnapshot(chat: info(meta), messages: path(chat).map { shown($0, chat: chat) }, files: files(chat, plan), sources: store.sources(chat),
                            live: runs[chat]?.live ?? ChatLive(chat: chat, since: clock(), speed: speeds[chat]), firstKept: plan.firstKept, fill: plan.fill, draft: meta.draft)
    }

    // MARK: - Set-up

    private func changed(_ state: CodeOmlx) {
        emit(.omlx(state))
        tellKey()
        for chat in Set(views.compactMap { $0.outlet?.chat }) { settleModel(chat) }
        setUpChanged()
    }

    /// Something about the set-up on this Mac or about oMLX is new: whoever waits for it looks again.
    func setUpChanged() { for run in runs.values { run.wake() } }

    /// Code can have changed it too.
    private func tellKey() {
        guard omlx.hasKey != hadKey else { return }
        hadKey = omlx.hasKey
        emit(.key(saved: hadKey))
    }

    func setKey(_ key: String) throws -> Bool {
        guard omlx.setKey(key) else { throw ChatError(.no_space) }
        tellKey()
        Task { @MainActor [omlx] in _ = await omlx.find() }     // the page hears by an event whether oMLX takes it
        return omlx.hasKey
    }

    var searchKeys: ChatSearchKeys {
        func state(_ service: ChatService) -> ChatSearchKey { finders.first { $0.service == service }?.state ?? ChatSearchKey() }
        return ChatSearchKeys(tavily: state(.tavily), firecrawl: state(.firecrawl))
    }

    /// nil takes the key of this search service away.
    func setSearchKey(_ key: String?, of service: ChatService?) throws -> ChatSearchKeys {
        guard let finder = finders.first(where: { $0.service == service }) else { throw ChatError(.not_now) }
        // Pasted into the wrong field. The page says so before (`keyOf`), and here is the last place before this service would get the key of the other one.
        if let key, ChatService.keyed.contains(where: { $0 != service && $0.sign.map(key.lowercased().hasPrefix) == true }) { throw ChatError(.not_now) }
        guard finder.setKey(key) else { throw ChatError(.no_space) }
        emit(.searchKey(searchKeys))
        return searchKeys
    }

    /// Neither the key of oMLX nor one of a search service: no text with one of them is stored, shown or searched for.
    func withoutKey(_ text: String) -> String { finders.reduce(omlx.withoutKey(text)) { $1.withoutKey($0) } }

    func setPrefs(_ edit: (inout ChatPrefs) -> Void) -> ChatPrefs {
        let old = store.prefs
        var prefs = old
        edit(&prefs)
        guard prefs != old else { return old }
        store.prefs = prefs
        if (prefs.language, prefs.voice) != (old.language, old.voice) || prefs.rate != old.rate { useVoice() }
        // A chat without a question yet follows them.
        for var meta in store.chats where meta.empty && (prefs.model != old.model || prefs.thinking != old.thinking) {
            if prefs.model != old.model { meta.model = prefs.model }
            if prefs.thinking != old.thinking { meta.thinking = prefs.thinking }
            store.save(meta)
            tell(meta.id)
        }
        emit(.prefs(prefs))
        if prefs.model != old.model { onModel() }
        return prefs
    }

    /// ⌥⌘+ and ⌥⌘−, and the zoom commands of the menu while a small window is in front. 0: back to the middle.
    func stepTextSize(_ step: Int) {
        let sizes = ChatLimit.textSizes, at = sizes.firstIndex(of: store.prefs.textSize) ?? 1
        _ = setPrefs { $0.textSize = step == 0 ? ChatPrefs().textSize : sizes[min(max(at + step, 0), sizes.count - 1)] }
    }

    private func useVoice() { voice.use(language: store.prefs.language, voice: store.prefs.voice, rate: store.prefs.rate) }

    /// Right after a change of the engine the state is still that of the one before, and its models are not there any more.
    private var firstLoaded: String? { omlx.state.other == omlx.other && (omlx.state.own == true) == omlx.isOwn ? omlx.state.models.first { $0.loaded }?.id : nil }

    /// Nobody has chosen a model yet: the first loaded one.
    @discardableResult func settleModel(_ chat: String) -> ChatMeta? {
        guard var meta = store.chat(chat) else { return nil }
        guard meta.model.isEmpty, let model = store.prefs.model.isEmpty ? firstLoaded : store.prefs.model else { return meta }
        meta.model = model
        store.save(meta)
        tell(chat)
        return meta
    }

    // MARK: - Chats

    /// The empty chat, with the web set anew. `window`: a new one, for a small window. `temporary`: one that lives in memory only.
    func newChat(web: Bool = false, window: Bool = false, temporary: Bool = false) throws -> ChatInfo {
        var meta = temporary ? store.createTemporary() : try store.create(window: window).get()
        (meta.web, meta.webEver) = (web, web)
        if let error = store.save(meta) { throw error }
        settleModel(meta.id)
        tell(meta.id)
        return info(try existing(meta.id))
    }

    /// What `chat.set` may change; nil: stays. `temporary` can only be taken away.
    struct Change {
        var title: String?, pinned: Bool?, model: String?, thinking: String?, web: Bool?, temporary: Bool?, draft: String?
        var isDraft: Bool { draft != nil && title == nil && pinned == nil && model == nil && thinking == nil && web == nil && temporary == nil }
    }

    func set(_ chat: String, _ change: Change, from outlet: ChatOutlet) throws -> ChatInfo {
        if change.temporary == false { try keep(chat) }         // first: if that fails, nothing has changed
        var meta = try existing(chat)
        if change.pinned == true, meta.temporary == true { throw ChatError(.not_now) }
        let draft = change.draft.map(withoutKey)
        if let title = change.title { meta.title = ChatText.line(withoutKey(title), ChatLimit.title) }
        meta.pinned = change.pinned ?? meta.pinned
        meta.model = change.model ?? meta.model
        meta.thinking = change.thinking ?? meta.thinking
        if let web = change.web { meta.web = web; meta.webEver = meta.webEver || web }
        meta.draft = draft ?? meta.draft
        if let error = store.save(meta) { throw error }
        if let draft { emit(.draft(chat: chat, text: draft), but: outlet) }
        if !change.isDraft {
            if change.web == false { runs[chat]?.wake() }       // whatever is on its way in the internet is stopped
            if change.web != nil { runs[chat].map(tellResearch) }
            tell(chat)
            if isOpen(chat), change.model != nil { tellRoom(chat) }
        }
        return info(meta)
    }

    /// "Keep this chat": from here on it is one like every other. Its folder moves, so not while files are being copied into it.
    private func keep(_ chat: String) throws {
        guard taking[chat] == nil else { throw ChatError(.not_now) }
        if let error = store.keep(chat) { throw error }
        tell(chat)
    }

    /// A temporary chat in which nothing was written yet goes when another one is opened.
    private func sweep() {
        for meta in store.chats where meta.temporary == true && isBlank(meta) && !isOpen(meta.id) { erase(meta.id) }
    }

    /// No question, no half sentence, no file, and none on its way.
    private func isBlank(_ meta: ChatMeta) -> Bool {
        meta.empty && meta.draft.allSatisfy(\.isWhitespace) && taking[meta.id] == nil && !isComing(meta.id) && store.files(meta.id).isEmpty
    }

    /// For good. False: something of it is still there.
    func delete(_ chat: String) -> Bool {
        if let run = runs[chat] { drop(run) }
        if voice.state.listening == chat { voice.stop() }
        if voice.state.reading?.chat == chat { voice.quiet() }
        reader.stop(chat)
        let clean = store.delete(chat)
        guard store.chat(chat) == nil else { tell(chat); return false }
        (unsaved[chat], speeds[chat]) = (nil, nil)
        for view in views where view.outlet?.chat == chat && view.outlet?.isWindow == false { view.outlet.map(leave) }
        emit(.chatGone(chat: chat))
        onGone(chat)
        return clean
    }

    private func erase(_ chat: String) { reader.stop(chat); _ = store.delete(chat); emit(.chatGone(chat: chat)) }

    /// An empty chat of the main page that moves into a small window: the window gets its own one with the same settings, because the main page
    /// is given back the empty chat it has. One with files can't move. A temporary chat is shown in both.
    func chatForWindow(_ chat: String) throws -> String {
        var old = try existing(chat)
        guard old.empty, !old.window, old.temporary != true else { return chat }
        guard store.files(chat).isEmpty else { throw ChatError(.not_now) }
        var new = try store.create(window: true).get()
        (new.model, new.thinking, new.web, new.webEver, new.draft) = (old.model, old.thinking, old.web, old.webEver, old.draft)
        if let error = store.save(new) { throw error }
        if !old.draft.isEmpty { old.draft = ""; store.save(old); emit(.draft(chat: chat, text: "")) }
        return new.id
    }

    // MARK: - Files

    func file(_ id: String, chat: String) throws -> ChatFile {
        let meta = try existing(chat)
        guard let file = files(chat, outlook(meta)).first(where: { $0.id == id }) else { throw ChatError(.gone) }
        return file
    }

    /// With what depends on the talk: whether the model still reads them, and how much of a new one fits.
    func files(_ chat: String, _ plan: ChatPlan) -> [ChatFile] {
        store.files(chat).map { file in
            var file = file
            file.kept = !file.out && (!file.sent || plan.kept.contains(file.id))
            file.fits = plan.fits[file.id] ?? file.fits
            return file
        }
    }

    private static func byId(_ files: [ChatFile]) -> [String: ChatFile] { Dictionary(files.map { ($0.id, $0) }) { $1 } }

    /// What is new about the files, for the views that have the chat open. A new file can change how much of the others fits.
    func tellFiles(_ chat: String, _ plan: ChatPlan? = nil) {
        guard let known = told[chat], let meta = store.chat(chat) else { return }
        let all = files(chat, plan ?? outlook(meta))
        told[chat] = ChatCenter.byId(all)
        for file in all where known[file.id] != file { emit(.file(file)) }
    }

    func tellRoom(_ chat: String) {
        guard let meta = store.chat(chat) else { return }
        let plan = outlook(meta)
        tellFiles(chat, plan)
        emit(.room(chat: chat, firstKept: plan.firstKept, fill: plan.fill))
    }

    /// A file that waits for the next question fills it too. While an answer is written, the view shows how full that one is.
    private func tellAttached(_ chat: String) { if runs[chat] == nil { tellRoom(chat) } else { tellFiles(chat) } }

    private func changed(_ file: ChatFile) {
        guard store.chat(file.chat) != nil else { return }
        tellAttached(file.chat)
        runs[file.chat]?.wake()
    }

    /// Files of a panel, the pasteboard or a drop.
    @MainActor func take(_ chat: String, _ take: () async -> ChatTaken) async throws -> ChatTaken {
        _ = try existing(chat)
        taking[chat, default: 0] += 1
        var taken = await take()
        taking[chat] = taking[chat].flatMap { $0 > 1 ? $0 - 1 : nil }
        guard let meta = store.chat(chat) else { throw ChatError(.gone) }
        let all = ChatCenter.byId(files(chat, outlook(meta)))
        taken.files = taken.files.compactMap { all[$0.id] }     // reading goes on, so they can be newer by now
        if !taken.files.isEmpty { tellAttached(chat); tell(chat) }
        return taken
    }

    /// Files that were dropped on a view. There is no command that could bring back what was refused, so every view of the chat hears it.
    @MainActor func drop(_ urls: [URL], refused: [ChatRefusal] = [], on outlet: ChatOutlet) async {
        guard let chat = outlet.chat else { return }
        let taken = urls.isEmpty ? nil : try? await take(chat) { await reader.take(urls, chat: chat) }
        let all = refused + (taken?.refused ?? [])
        if !all.isEmpty { emit(.refused(chat: chat, files: all)) }
    }

    @MainActor func removeFile(_ id: String, chat: String, from outlet: ChatOutlet) async throws {
        let file = try file(id, chat: chat)
        guard !file.sent else { throw ChatError(.not_now) }
        // First out of the list, in the same step as the check: a question that is sent now can't take it along any more.
        store.removeFile(id, chat: chat)
        for view in views { view.box.forget(file: id, of: chat) }
        await reader.remove(file)
        told[chat]?[id] = nil
        tellRoom(chat)
        if store.chat(chat) != nil { emit(.path(try snapshot(chat)), but: outlet) }
        tell(chat)
    }

    @MainActor func scan(_ id: String, chat: String) async throws -> ChatFile {
        let found = try file(id, chat: chat)
        guard found.noText > 0, found.state != .reading else { throw ChatError(.not_now) }
        _ = await reader.scan(found)
        tellAttached(chat)
        return try file(id, chat: chat)
    }

    func use(_ id: String, _ use: Bool, chat: String) throws -> ChatFile {
        var found = try file(id, chat: chat)
        guard found.sent else { throw ChatError(.not_now) }
        found.out = !use
        guard store.save(found) != nil else { throw ChatError(.no_space) }
        tellRoom(chat)
        return try file(id, chat: chat)
    }

    // MARK: - Voice

    /// Only for a chat that this view shows: the owner must see that the microphone is on.
    @MainActor func listen(_ chat: String, from outlet: ChatOutlet) async throws {
        guard outlet.chat == chat, !asksForVoice, voice.state.listening == nil || listener === outlet else { throw ChatError(.not_now) }
        listener = outlet
        asksForVoice = true
        defer { asksForVoice = false }
        if let error = await voice.listen(chat) { listener = nil; throw error }
        // macOS can ask for its permissions as long as it likes. Is the chat still there?
        guard outlet.chat == chat, listener === outlet else { voice.stop(); throw ChatError(.not_now) }
    }

    func read(_ parts: [String], language: String, as reading: ChatVoiceState.Reading, from outlet: ChatOutlet) throws {
        guard outlet.chat == reading.chat, message(reading.message, chat: reading.chat) != nil else { throw ChatError(.not_now) }
        if let error = voice.read(parts, language: language, as: reading) { throw error }
        speaker = outlet
    }

    /// From a small window only what belongs to its own chat.
    func stopListening(from outlet: ChatOutlet) { if !outlet.isWindow || voice.state.listening == outlet.chat { voice.stop() } }
    func stopReading(from outlet: ChatOutlet) { if !outlet.isWindow || voice.state.reading?.chat == outlet.chat { voice.quiet() } }
    func voiceState(for outlet: ChatOutlet) -> ChatVoiceState { outlet.isWindow ? voice.state.seen(from: outlet.chat) : voice.state }
}
