import AppKit

/// Capiz (Stage 3, N2; EXTRAS §E2, DESIGN-3 §9.2): the quick-ask panel. A native, non-activating floating panel
/// (no web view: the answer is drawn as styled plain text, T-QA-3) that asks one agent one question and hands the chat
/// to the main window.
///
/// - Each question is a normal Hermes chat run by chat-core's runner (`quick-ask.submit` → `__hsApp.quickAsk`); the
///   runner reports back through the bounded `quickask.event` op, which only feeds the run this panel started
///   (`QuickAskModel`). Approvals and questions from the agent are never answered here: "Review in Capiz".
/// - Nothing is sent without ↩ (or the send button). The hot key only opens or hides the panel. Start Hermes runs only
///   on its own click. Read-only test: the submit is refused here, before any command.
/// - Release builds take keyboard focus without bringing Capiz forward. Dev builds order the panel in front without
///   taking focus from the user's other apps; the harness types and presses keys through the same handlers.
/// - Look: popover (light) / HUD (dark) material, 16 pt corners, hairline border, SF Pro 15/14 scaled by Capiz's
///   text zoom, the agent token as a native monogram (hue from `app.status`, else neutral), "+" and Screen… (wired by
///   drag and drop and screen capture, N3), and a round send button in the accent and signal colours. Reduce
///   Transparency → solid surface; Reduce Motion → no grow animation; Increase Contrast → 1 pt border.
/// - Stage 3 (N3): files dropped on the panel, chosen with "+" (release: an open panel; dev builds never show one) or
///   pasted as an image go through `DropIntake` (the same rules as the window) and show as chips; Screen… runs
///   `CaptureService` (picker in release, the harness fixture in dev, then the preview sheet over the panel). The chips
///   go with the question (`quick-ask.submit {attachments: [{id, name, mime, size, kind}]}`); nothing is sent before ↩.
final class QuickAskController: NSObject, NSWindowDelegate, NSTextViewDelegate {
    static let shared = QuickAskController()

    private(set) var model = QuickAskModel()
    private var panel: QuickAskWindow?
    private(set) var visible = false
    private var followUp = false
    private var openAfterAccept = false
    private var pickedAgent: String?
    private var tickTimer: Timer?
    private var renderTimer: Timer?
    private(set) var renders = 0
    private var lastAnnounced: QuickAskModel.Phase = .ready
    /// The native check of Hermes when the panel opens ("running" | "stopped" | nil = not checked yet).
    private var checkedGateway: String?
    /// Starts Hermes through NativeBridge's existing start path (AppDelegate sets it).
    var startHermes: ((@escaping ([String: Any]) -> Void) -> Void)?
    /// Reads Hermes' state through the control socket (AppDelegate sets it).
    var gatewayCheck: ((@escaping ([String: Any]) -> Void) -> Void)?
    private var recorder: ShortcutRecorder?
    private(set) var lastRecord: [String: Any] = [:]

    // Stage 3 (N3): files and screen captures in the panel (chips), drop and image paste.
    var attachmentStore: AttachmentStore?
    var dropEnvironment: (() -> DropIntake.Environment?)?
    /// True while the picker or the preview sheet is up: the panel stays visible (EXTRAS §E6.9).
    var captureInProgress = false
    private(set) var attachments: [DropIntake.Item] = []
    /// Capture id → the picked app's name (the chip reads "Screen · {app}").
    private var captureApps: [String: String] = [:]
    private var attachmentNote = ""
    /// Whether the panel shows the question field (render keeps it current).
    private var asking = true
    private let chipsRow = NSStackView()
    private let noteLabel = NSTextField(wrappingLabelWithString: "")
    static let maxAttachments = DropPolicy.maxItems

    // Views
    private var effect = NSVisualEffectView()
    private var solid = NSView()
    private let token = AgentTokenButton()
    private let fieldScroll = NSScrollView()
    private let field = QuickAskTextView()
    private let placeholder = NSTextField(labelWithString: "")
    private let questionLabel = NSTextField(labelWithString: "")
    private let attachButton = NSButton()
    private let screenButton = NSButton()
    private let sendButton = SendButton()
    private let stopButton = NSButton(title: "Stop", target: nil, action: nil)
    private let divider = NSBox()
    private let answerScroll = NSScrollView()
    private let answerView = AnswerTextView()
    private let footerRow = NSStackView()
    private let savedLabel = NSTextField(labelWithString: "")
    private let copyButton = NSButton(title: "Copy", target: nil, action: nil)
    private let followButton = NSButton(title: "Follow up", target: nil, action: nil)
    private let openButton = NSButton(title: "Open in Capiz", target: nil, action: nil)
    private let newButton = NSButton(title: "New", target: nil, action: nil)
    private let statusRow = NSStackView()
    private let statusDot = NSView()
    private let statusLabel = NSTextField(wrappingLabelWithString: "")
    private let statusButton = NSButton(title: "", target: nil, action: nil)
    private let hintsLabel = NSTextField(labelWithString: "")
    private var fieldHeight: NSLayoutConstraint?
    private var answerHeight: NSLayoutConstraint?
    private var accent = NSColor.controlAccentColor
    private var signal = NSColor.controlAccentColor
    private var zoom: CGFloat = 1

    static let width: CGFloat = 680
    static let maxHeight: CGFloat = 420
    static let hints = "↩ Ask · ⇧↩ New line · ⌘↩ Ask in Capiz · ⌘1–9 Choose agent · Esc Close"
    static let neutralHue = (NSColor(srgbRed: 0.50, green: 0.53, blue: 0.60, alpha: 1), NSColor(srgbRed: 0.27, green: 0.29, blue: 0.36, alpha: 1))
    /// DESIGN-3 §3.4 body stops (fixed colours; they do not follow the theme). Lime and amber carry dark initials.
    static let hues: [String: (NSColor, NSColor, Bool)] = [
        "violet": (hex("#876AF3"), hex("#5A3DD6"), false), "iris": (hex("#6474EC"), hex("#3F4FD0"), false),
        "azure": (hex("#2C7CD8"), hex("#1C63C6"), false), "teal": (hex("#14897B"), hex("#0A7367"), false),
        "jade": (hex("#208B5A"), hex("#127448"), false), "lime": (hex("#CDEA6A"), hex("#86B02A"), true),
        "amber": (hex("#FFD36B"), hex("#E09A12"), true), "tangerine": (hex("#C55F20"), hex("#AD450B"), false),
        "coral": (hex("#D44D54"), hex("#BC323D"), false), "rose": (hex("#CC4C86"), hex("#B2326C"), false),
        "orchid": (hex("#A558DD"), hex("#8A3DCC"), false), "graphite": (hex("#80869A"), hex("#454A5C"), false),
    ]
    static func hex(_ value: String) -> NSColor { NSColor(cssHex: value) ?? .gray }

    var isRunning: Bool { model.running }
    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    // MARK: - Show / hide

    /// The hot key (toggle), the menu bar's Ask Hermes…, Settings' "Try it" and `quickask.open` (with a draft).
    func toggle(source: String) { visible ? hide() : show(source: source) }

    func show(source: String, text: String? = nil, agent: String? = nil) {
        let window = panel ?? build()
        if let agent, agents().contains(where: { $0.name == agent }) { pickedAgent = agent }
        if let text, !text.isEmpty {
            model.prefill(text)
            followUp = false
        }
        model.agent = currentAgent()
        applyAppearance()
        if !visible { position(window, height: window.frame.height) }
        visible = true
        render(force: true)
        if DevHarness.isEnabled {
            // Dev builds: in front of other windows, never taking keyboard focus from the user's apps.
            window.orderFrontRegardless()
        } else {
            window.makeKeyAndOrderFront(nil)
            window.makeFirstResponder(field)
        }
        startTicking()
        checkGateway()
        AppLifetime.shared.cancelIdleRelease()
        Log.info("quick ask shown (\(source))")
    }

    func hide() {
        guard visible else { return }
        // Stage 3 (N3): a capture preview over the panel goes with it (cancelled: nothing stored), so no capture is left
        // waiting on a hidden window.
        CapturePreviewSheet.current?.cancel(ifOver: panel)
        visible = false
        panel?.orderOut(nil)
        syncDraft()
        if let command = model.closed() { send(command) }
        if !model.running { stopTicking() }
        AppLifetime.shared.quickAskSettled()
        StatusItemController.shared.refresh()
    }

    private func position(_ window: NSWindow, height: CGFloat) {
        let mouse = NSEvent.mouseLocation
        let screen = NSScreen.screens.first(where: { NSMouseInRect(mouse, $0.frame, false) }) ?? NSScreen.main ?? NSScreen.screens.first
        guard let frame = screen?.visibleFrame else { return }
        let top = frame.maxY - frame.height * 0.22
        window.setFrame(NSRect(x: frame.midX - Self.width / 2, y: top - height, width: Self.width, height: height), display: false)
    }

    // MARK: - Agents

    struct Agent { let name: String; let label: String; let hue: String? }

    func agents() -> [Agent] {
        let list = (AppLifetime.shared.status.snapshot?["agents"] as? [[String: Any]]) ?? []
        return list.compactMap { entry in
            guard let name = entry["name"] as? String else { return nil }
            return Agent(name: name, label: NotifyText.clean(entry["label"] as? String ?? name, max: 32), hue: entry["hue"] as? String)
        }
    }

    /// The pick (kept until quit), else Settings' agent, else the agent new chats use, else the first served agent.
    private func currentAgent() -> String {
        let served = agents()
        let names = served.map(\.name)
        if let picked = pickedAgent, names.isEmpty || names.contains(picked) { return picked }
        pickedAgent = nil
        let configured = AppLifetime.shared.settings.quickAskAgent
        if !configured.isEmpty, names.isEmpty || names.contains(configured) { return configured }
        if let current = AppLifetime.shared.status.snapshot?["currentAgent"] as? String, names.isEmpty || names.contains(current) { return current }
        return names.first ?? "default"
    }

    private func label(for name: String) -> String { agents().first(where: { $0.name == name })?.label ?? name }

    private func choose(agentAt index: Int) {
        let list = agents()
        // N2S-1: another agent after an answer = a new question (the model drops the chat and releases the run), so a
        // follow-up or ⌘O never pairs this agent with the previous agent's chat.
        guard index >= 0, index < list.count, let commands = model.pick(agent: list[index].name) else { return }
        pickedAgent = list[index].name
        for command in commands { send(command) }
        if model.sessionId == nil { followUp = false }
        render(force: true)
    }

    private func nextAgent() {
        let list = agents()
        guard !list.isEmpty else { return }
        let index = list.firstIndex(where: { $0.name == model.agent }).map { ($0 + 1) % list.count } ?? 0
        choose(agentAt: index)
    }

    @objc private func tokenClicked(_ sender: Any?) {
        let list = agents()
        guard !list.isEmpty, !model.running else { return }
        let menu = NSMenu(title: "Agent")
        for (index, agent) in list.prefix(32).enumerated() {
            let item = NSMenuItem(title: agent.label, action: #selector(agentMenuChosen(_:)), keyEquivalent: index < 9 ? "\(index + 1)" : "")
            item.target = self
            item.tag = index
            item.state = agent.name == model.agent ? .on : .off
            menu.addItem(item)
        }
        menu.popUp(positioning: nil, at: NSPoint(x: 0, y: token.bounds.height + 4), in: token)
    }

    @objc private func agentMenuChosen(_ sender: NSMenuItem) { choose(agentAt: sender.tag) }

    // MARK: - Submit, stop, open

    private func environment() -> QuickAskModel.Environment {
        var env = QuickAskModel.Environment()
        let status = AppLifetime.shared.status.snapshot
        let pageGateway = status?["gateway"] as? String
        env.gateway = checkedGateway == "stopped" ? "stopped" : (pageGateway ?? checkedGateway ?? "unknown")
        env.readOnly = ReadOnlyGuard.isEnabled || (status?["readOnly"] as? Bool ?? false)
        let names = agents().map(\.name)
        env.agentAvailable = names.isEmpty || names.contains(model.agent)
        if let state = (status?["agents"] as? [[String: Any]])?.first(where: { ($0["name"] as? String) == model.agent })?["state"] as? String,
           state == "unavailable" { env.agentAvailable = false }
        return env
    }

    private func submit(openInStudio: Bool) {
        syncDraft()
        model.agent = currentAgent()
        guard let command = model.submit(now: now, env: environment(), followUp: followUp) else {
            render(force: true)
            if model.phase == .readOnly { Log.info("quick ask refused: read-only test") }
            return
        }
        followUp = false
        openAfterAccept = openInStudio
        field.string = ""
        // Stage 3 (N3): the chips go with this question (the runner attaches them when it sends); captures leave the
        // panel's draft count.
        let sent = attachments
        attachments.removeAll()
        attachmentNote = ""
        for item in sent where item.origin == "capture" { CaptureService.shared.forget(item.id) }
        rebuildChips()
        render(force: true)
        startTicking()
        guard case let .submit(id, text, agent, sessionId) = command else { return }
        let lifetime = AppLifetime.shared
        lifetime.ensurePage(onWaking: { [weak self] in self?.model.waking(); self?.render(force: true) }) { [weak self] controller in
            guard let self else { return }
            guard let controller else { self.restore(sent); self.model.failed(code: "page_unavailable", now: self.now); self.render(force: true); return }
            self.model.awake(now: self.now)
            controller.hasPageHook("quickAsk") { [weak self] present in
                guard let self else { return }
                guard present else {
                    self.restore(sent)
                    self.model.failed(code: "no_runner", now: self.now)
                    self.render(force: true)
                    return
                }
                // N3S-1: pictures lose their photo details before they go (the runner sends the staged bytes).
                self.preparedAttachments(sent, controller: controller) { [weak self] prepared in
                    guard let self, self.model.activeId == id else { return }   // New (⌘N) while preparing: nothing goes
                    var payload: [String: Any] = ["id": id, "text": text, "agent": agent, "attachments": prepared]
                    if let sessionId { payload["sessionId"] = sessionId }
                    controller.send(command: "quick-ask.submit", payload: payload) { [weak self] handled in
                        guard let self, !handled, self.model.activeId == id else { return }
                        self.restore(sent)
                        self.model.failed(code: "no_runner", now: self.now)
                        self.render(force: true)
                    }
                    self.render(force: true)
                }
            }
        }
    }

    /// Stage 3 (N3S-1, T-DD-5): dropped, pasted and chosen pictures lose their photo details (location, camera, time)
    /// before they go with a question, like the composer's pictures (`drop.stripPhotoDetails`, on by default). The
    /// staged copy is re-encoded in the web content process (`MainWindowController.reencodePicture`) and rewritten in
    /// place, so the runner reads the clean bytes. Captures are Capiz's own PNG/JPEG and stay as they are. A picture
    /// that can't be re-encoded is left out, never sent as it is. → the `attachments` payload of `quick-ask.submit`.
    private func preparedAttachments(_ items: [DropIntake.Item], controller: MainWindowController,
                                     completion: @escaping ([[String: Any]]) -> Void) {
        let strip = AppLifetime.shared.settings.stripPhotoDetails
        var out: [[String: Any]] = []
        var pending = items[...]
        func next() {
            guard let item = pending.popFirst() else { completion(out); return }
            let entry: [String: Any] = ["id": item.id, "name": item.name, "mime": item.mime, "size": item.size, "kind": item.kind.rawValue]
            guard strip, item.kind == .image, item.origin != "capture", let store = attachmentStore else { out.append(entry); return next() }
            func leftOut(_ why: String) { Log.info("quick ask: a picture was left out (\(why))"); next() }
            store.get(id: item.id) { value, _ in
                guard let stored = value as? [String: Any], let base64 = stored["base64"] as? String else { return leftOut("not readable") }
                controller.reencodePicture(base64: base64, mime: stored["mime"] as? String ?? item.mime) { encoded, mime in
                    guard let encoded, let mime else { return leftOut("photo details could not be removed") }
                    store.replace(id: item.id, base64: encoded, mime: mime) { value, _ in
                        guard let replaced = value as? [String: Any] else { return leftOut("not stored") }
                        var cleaned = entry
                        cleaned["name"] = DropPolicy.encodedName(item.name, mime: mime)
                        cleaned["mime"] = mime
                        cleaned["size"] = replaced["size"] as? Int ?? item.size
                        out.append(cleaned)
                        next()
                    }
                }
            }
        }
        next()
    }

    private func send(_ command: QuickAskModel.Command) {
        let controller = AppLifetime.shared.windowController
        switch command {
        case .submit: break   // sent by submit(openInStudio:) once the page is ready
        case .stop(let id): controller?.send(command: "quick-ask.stop", payload: ["id": id])
        case .release(let id): if AppLifetime.shared.pageAlive { controller?.send(command: "quick-ask.release", payload: ["id": id]) }
        case .open(let sessionId, let agent, _):
            AppLifetime.shared.showWindow(activate: true) { controller in
                controller?.send(command: "open-session", payload: ["sessionId": sessionId, "profile": agent])
            }
        }
    }

    private func stop() { if let command = model.stop() { send(command); render(force: true) } }

    private func openInStudio() {
        let commands = model.openInStudio()
        guard !commands.isEmpty else { return }
        for command in commands { send(command) }
        hide()
    }

    private func newQuestion() {
        for command in model.newQuestion() { send(command) }
        discardAttachments()
        followUp = false
        field.string = ""
        model.setDraft("")
        render(force: true)
        if !DevHarness.isEnabled { panel?.makeFirstResponder(field) }
    }

    private func followUpQuestion() {
        guard model.sessionId != nil, !model.running else { return }
        followUp = true
        render(force: true)
        if !DevHarness.isEnabled { panel?.makeFirstResponder(field) }
    }

    private func copyAnswer() {
        guard !model.answer.isEmpty else { return }
        let board = DevHarness.pasteboard
        board.clearContents()
        board.setString(model.answer, forType: .string)
    }

    private func tryAgain() {
        if model.draft.isEmpty, !model.question.isEmpty { model.setDraft(model.question) }
        for command in model.newQuestion() { send(command) }
        field.string = model.draft
        render(force: true)
    }

    /// Start Hermes: only on its own click (never from the hot key, T-QA-8), refused under the read-only guard by the
    /// existing start path.
    private func startHermesClicked() {
        guard UserIntent.recent(10), let startHermes else { return }
        statusLabel.stringValue = "Starting Hermes…"
        startHermes { [weak self] result in
            guard let self else { return }
            let ok = result["ok"] as? Bool ?? false
            self.checkedGateway = ok ? "running" : "stopped"
            if ok {
                if self.model.draft.isEmpty { self.model.setDraft(self.model.question) }
                self.model.setGatewayRunning(true)
                self.field.string = self.model.draft
            }
            self.render(force: true)
        }
    }

    private func checkGateway() {
        guard let gatewayCheck else { return }
        gatewayCheck { [weak self] doc in
            guard let self else { return }
            let state = doc["state"] as? String ?? "unknown"
            self.checkedGateway = state == "ready" ? "running" : (state == "stopped" ? "stopped" : nil)
            if let checked = self.checkedGateway { self.model.setGatewayRunning(checked == "running") }
            self.render(force: true)
        }
    }

    // MARK: - Events from the page runner

    /// `quickask.event` (NativeBridge): validated fields only; unknown or released ids are ignored by the model.
    func receive(_ body: [String: Any]) {
        guard let id = body["id"] as? String, id.count <= 120, let kind = body["kind"] as? String, kind.count <= 20 else { return }
        func text(_ key: String, _ cap: Int) -> String? {
            guard let value = body[key] as? String else { return nil }
            return String(value.prefix(cap))
        }
        let event = QuickAskModel.Event(id: id, kind: kind, sessionId: NotifyRoute.sessionId(body["sessionId"]),
                                        agent: NotifyRoute.profileName(body["agent"]),
                                        text: (body["text"] as? String).map { QuickAskModel.prefixBytes($0, QuickAskModel.eventTextCap) },
                                        title: text("title", 400), what: text("what", 20), code: text("code", 40))
        let wasActive = id == model.activeId
        guard model.apply(event, now: now) else { return }
        if !wasActive {
            if kind == "done" || kind == "error", let command = model.releaseBackground(id) { send(command) }
            return
        }
        if kind == "accepted", openAfterAccept, model.sessionId != nil {
            openAfterAccept = false
            openInStudio()
            return
        }
        if !visible {
            if kind == "needs-you" { notifyHidden(prompt: true) }
            if kind == "done" { notifyHidden(prompt: false) }
            if kind == "done" || kind == "error", let command = model.closed() { send(command) }
        }
        scheduleRender()
        StatusItemController.shared.refresh()
        if !model.running { AppLifetime.shared.quickAskSettled() }
    }

    private func notifyHidden(prompt: Bool) {
        guard let session = model.sessionId else { return }
        let owner = model.sessionAgent ?? model.agent   // N2S-1: the chat's own agent
        let name = label(for: owner)
        let body: [String: Any] = ["kind": prompt ? "prompt" : "quickask", "sessionId": session, "profile": owner]
        let title = prompt ? (model.what == "clarify" ? "\(name) has a question" : "\(name) needs your OK") : "\(name) answered your quick ask"
        let text = prompt ? "Your quick ask is waiting in Capiz." : model.answer
        Notifier.shared.notify(body: body, title: title, text: text, identifier: "quickask-\(prompt ? "prompt" : "done")-\(model.activeId ?? session)",
                               route: NotifyRoute.userInfo(from: body), approval: false)
    }

    /// `app.status` arrived: agents, theme, gateway state.
    func statusChanged() {
        guard visible else { return }
        model.agent = currentAgent()
        applyAppearance()
        scheduleRender()
    }

    // MARK: - Keys

    /// One key press in the panel (the panel's own key handling, and the harness's `quickask key`).
    @discardableResult
    func handleKey(keyCode: UInt16, characters: String, modifiers: NSEvent.ModifierFlags) -> Bool {
        let mods = modifiers.intersection([.command, .control, .option, .shift])
        switch (keyCode, mods) {
        case (53, []): hide(); return true                                        // Esc
        case (13, [.command]): hide(); return true                                // ⌘W
        case (36, [.command]), (76, [.command]): submit(openInStudio: true); return true   // ⌘↩
        case (36, []), (76, []):
            if model.phase == .ready || followUp || [.error, .lost, .busy, .unavailable, .notRunning].contains(model.phase) && model.activeId == nil {
                submit(openInStudio: false); return true
            }
            return false
        case (36, [.shift]):
            field.insertText("\n", replacementRange: field.selectedRange()); syncDraft(); render(force: true); return true
        case (31, [.command]): openInStudio(); return true                       // ⌘O
        case (45, [.command]): newQuestion(); return true                        // ⌘N
        case (47, [.command]): stop(); return true                               // ⌘.
        case (8, [.command, .shift]): copyAnswer(); return true                  // ⇧⌘C
        case (1, [.command, .shift]): startCapture(); return true                // ⇧⌘S Screen… (Stage 3, N3)
        case (48, [.control]): nextAgent(); return true                          // ⌃Tab
        default:
            if mods == [.command], let digit = Int(characters), (1...9).contains(digit) { choose(agentAt: digit - 1); return true }
            return false
        }
    }

    private func handle(_ event: NSEvent) -> Bool {
        handleKey(keyCode: event.keyCode, characters: event.charactersIgnoringModifiers ?? "", modifiers: event.modifierFlags)
    }

    // MARK: - NSTextViewDelegate / NSWindowDelegate

    func textDidChange(_ notification: Notification) {
        syncDraft()
        render(force: false)
    }

    func textView(_ textView: NSTextView, doCommandBy selector: Selector) -> Bool {
        switch selector {
        case #selector(NSResponder.insertNewline(_:)):
            if NSApp.currentEvent?.modifierFlags.contains(.shift) == true { textView.insertNewlineIgnoringFieldEditor(nil); return true }
            submit(openInStudio: false); return true
        case #selector(NSResponder.cancelOperation(_:)):
            hide(); return true
        default: return false
        }
    }

    func windowDidResignKey(_ notification: Notification) {
        // A click elsewhere hides the panel (release builds; dev builds never make it key).
        if visible, !DevHarness.isEnabled, recorder == nil, !captureInProgress { hide() }
    }

    private func syncDraft() { model.setDraft(field.string) }

    // MARK: - Harness (dev builds; the same handlers as the panel)

    func harnessType(_ text: String) {
        field.string = String(text.prefix(QuickAskModel.draftCap))
        syncDraft()
        render(force: true)
    }

    /// Presses a panel button by name: send, stop, open, copy, follow, new, start, review, retry, close.
    func harnessPress(_ name: String) -> Bool {
        switch name {
        case "send": submit(openInStudio: false)
        case "stop": stop()
        case "open", "review": openInStudio()
        case "copy": copyAnswer()
        case "follow": followUpQuestion()
        case "new": newQuestion()
        case "start": startHermesClicked()
        case "retry": tryAgain()
        case "close": hide()
        case "screen": startCapture()          // Stage 3 (N3)
        case "attach": attachClicked(nil)      // Stage 3 (N3): dev builds log "open panel skipped"
        default: return false
        }
        return true
    }

    func state() -> [String: Any] {
        [
            "visible": visible, "key": panel?.isKeyWindow ?? false, "takesFocus": !DevHarness.isEnabled,
            "agent": model.agent, "draftChars": model.draft.count, "phase": model.phase.rawValue,
            "questionChars": model.question.count, "answerChars": model.answer.count, "answerBytes": model.answerBytes,
            "truncated": model.truncated, "titleChars": model.title.count, "hasSession": model.sessionId != nil, "sessionAgent": model.sessionAgent ?? NSNull(),
            "running": model.running, "activeRuns": model.activeRuns, "ignoredEvents": model.ignoredEvents,
            "followUp": followUp, "renders": renders, "height": Int(panel?.frame.height ?? 0),
            "status": QuickAskModel.statusLine(model.phase, agent: label(for: model.agent), code: model.errorCode, what: model.what),
            "agents": agents().count, "gatewayChecked": checkedGateway ?? NSNull(),
            "appearance": panel?.appearance?.name.rawValue ?? "", "reduceTransparency": effect.state == .inactive,
            "drawnIn": [questionLabel.effectiveAppearance.name.rawValue, copyButton.effectiveAppearance.name.rawValue, answerView.effectiveAppearance.name.rawValue],
            "attachments": attachments.count, "attachmentOrigins": attachments.map(\.origin), "attachmentKinds": attachments.map(\.kind.rawValue),
            "fromInternet": attachments.filter(\.fromInternet).count, "noteChars": attachmentNote.count, "captureInProgress": captureInProgress,
            "attachEnabled": attachButton.isEnabled, "screenEnabled": screenButton.isEnabled,
        ]
    }

    func panelWindowNumber() -> Int? { visible ? panel?.windowNumber : nil }
    var panelWindow: NSWindow? { panel }

    // MARK: - Files and screen captures (Stage 3, N3)

    /// Whether a drop is taken now (while asking, with room for more).
    var acceptsFiles: Bool { visible && asking && attachments.count < Self.maxAttachments }

    private func dropped(urls: [URL], promises: [NSFilePromiseReceiver]) {
        if !urls.isEmpty { addFiles(urls, origin: "drop"); return }
        guard !promises.isEmpty, let drops = AppLifetime.shared.windowController?.dropCoordinator else { return }
        drops.receive(promises) { [weak self] received, failed in
            self?.addFiles(received.urls, origin: "drop", extraRefused: failed) { _ in try? FileManager.default.removeItem(at: received.folder) }
        }
    }

    /// Files dropped, chosen or handed in by the harness: the same intake as the window (DropIntake), chips for what was
    /// staged, one note for what wasn't.
    func addFiles(_ urls: [URL], origin: String, extraRefused: [DropIntake.Refusal] = [], completion: ((DropIntake.Result) -> Void)? = nil) {
        guard let store = attachmentStore, let env = dropEnvironment?() else { completion?(DropIntake.Result()); return }
        var accepting = DropIntake.Accepting.any
        accepting.maxItems = max(0, Self.maxAttachments - attachments.count)
        store.onQueue({ DropIntake.intake(urls: urls, origin: origin, env: env, accepting: accepting) }) { [weak self] result in
            guard let self else { return }
            var staged = result
            for index in staged.items.indices { staged.items[index].token = store.token(for: staged.items[index].file) }
            staged.refused += extraRefused
            self.attachments.append(contentsOf: staged.items)
            self.attachmentNote = Self.refusalNote(staged.refused)
            Log.info("quick ask: \(staged.items.count) staged, \(staged.refused.count) refused")
            self.rebuildChips()
            self.render(force: true)
            completion?(staged)
        }
    }

    /// ⌘V with an image on the pasteboard (PNG, JPEG, HEIC, GIF or WebP bytes; never decoded here).
    func addPasted(_ data: Data, name: String) {
        guard let store = attachmentStore, let env = dropEnvironment?(), attachments.count < Self.maxAttachments else { return }
        store.onQueue({ DropIntake.stage(data: data, name: name, origin: "paste", env: env, accepting: DropIntake.Accepting(imagesOnly: true)) }) { [weak self] result in
            guard let self else { return }
            switch result {
            case .success(var item):
                item.token = store.token(for: item.file)
                self.attachments.append(item)
                self.attachmentNote = ""
            case .failure(let refused):
                self.attachmentNote = Self.refusalNote([DropIntake.Refusal(name: name, reason: refused.reason, listToken: nil)])
            }
            self.rebuildChips()
            self.render(force: true)
        }
    }

    @objc private func attachClicked(_ sender: Any?) {
        // The file chooser lives in NativeBridge (release builds only; dev builds never show a system panel).
        captureInProgress = true   // keep the panel up while the chooser is key
        NativeBridge.chooseFilesForPanel { [weak self] urls in
            guard let self else { return }
            self.captureInProgress = false
            if !urls.isEmpty { self.addFiles(urls, origin: "drop") }
            self.render(force: true)
        }
    }

    @objc private func screenClicked(_ sender: Any?) { startCapture() }

    /// Screen… (the button, and the harness's `quickask press screen`): the picker (release) or the dev fixture, then the
    /// preview sheet over the panel; the capture becomes a chip.
    func startCapture() {
        guard visible, !captureInProgress, attachments.count < Self.maxAttachments else { return }
        CaptureService.shared.start(for: "quickask", parent: panel, panelVisible: visible) { [weak self] answer in
            guard let self else { return }
            if let item = answer["item"] as? [String: Any], let id = item["id"] as? String {
                let staged = DropIntake.Item(id: id, name: item["name"] as? String ?? "screen.png", mime: item["mime"] as? String ?? "image/png",
                                             size: item["size"] as? Int ?? 0, kind: .image, fromInternet: false, origin: "capture",
                                             file: URL(fileURLWithPath: "/"), token: item["token"] as? String ?? "")
                if let app = (item["source"] as? [String: Any])?["app"] as? String { self.captureApps[id] = app }
                self.attachments.append(staged)
                self.attachmentNote = ""
            } else if let message = answer["message"] as? String, !message.isEmpty {
                self.attachmentNote = message
            }
            self.rebuildChips()
            self.render(force: true)
        }
    }

    private func removeAttachment(_ id: String) {
        guard let index = attachments.firstIndex(where: { $0.id == id }) else { return }
        let item = attachments.remove(at: index)
        discard(item)
        rebuildChips()
        render(force: true)
    }

    private func discard(_ item: DropIntake.Item) {
        if item.origin == "capture" {
            attachmentStore?.discardCapture(id: item.id, sent: false, keep: "until-sent") { _ in }
            CaptureService.shared.forget(item.id)
            captureApps.removeValue(forKey: item.id)
        } else {
            attachmentStore?.delete(id: item.id) { _, _ in }
        }
    }

    /// New question: the chips (and their staged files) go away.
    private func discardAttachments() {
        for item in attachments { discard(item) }
        attachments.removeAll()
        attachmentNote = ""
        rebuildChips()
    }

    /// A question that never reached the runner gives its chips back.
    private func restore(_ items: [DropIntake.Item]) {
        guard !items.isEmpty else { return }
        attachments = items + attachments
        rebuildChips()
    }

    /// The chip's text; `compact` (many chips) keeps the name only (the full line is the tooltip and the spoken label).
    private func chipLabel(_ item: DropIntake.Item, compact: Bool = false) -> String {
        if item.origin == "capture" { return "Screen · \(captureApps[item.id] ?? "screen")" }
        if compact { return NotifyText.clean(item.name, max: 32) }
        var label = "\(NotifyText.clean(item.name, max: 32)) · \(DropIntake.sizeText(item.size))"
        if item.fromInternet { label += " · From the internet" }
        return label
    }

    private func rebuildChips() {
        for view in chipsRow.arrangedSubviews { chipsRow.removeArrangedSubview(view); view.removeFromSuperview() }
        // Each chip gets an equal share of the row (no chip is squeezed to nothing); long names are cut in the middle.
        let shown = attachments.prefix(Self.maxAttachments)
        let share = shown.isEmpty ? 0 : (Self.width - 24 - CGFloat(shown.count - 1) * chipsRow.spacing) / CGFloat(shown.count)
        let labelMax = max(28, min(220, floor(share - 54)))
        let compact = labelMax < 150
        for item in shown {
            let label = NSTextField(labelWithString: chipLabel(item, compact: compact))
            label.font = NSFont.systemFont(ofSize: 12 * zoom)
            label.lineBreakMode = .byTruncatingMiddle
            label.toolTip = chipLabel(item)
            label.setContentCompressionResistancePriority(.defaultHigh, for: .horizontal)
            label.setContentHuggingPriority(.required, for: .horizontal)
            label.widthAnchor.constraint(lessThanOrEqualToConstant: labelMax).isActive = true
            let icon = NSImageView(image: NSImage(systemSymbolName: item.origin == "capture" ? "viewfinder" : (item.kind == .image ? "photo" : "doc"),
                                                  accessibilityDescription: nil) ?? NSImage())
            icon.contentTintColor = .secondaryLabelColor
            let remove = NSButton(image: NSImage(systemSymbolName: "xmark.circle.fill", accessibilityDescription: "Remove") ?? NSImage(),
                                  target: self, action: #selector(chipRemoveClicked(_:)))
            remove.isBordered = false
            remove.contentTintColor = .tertiaryLabelColor
            remove.identifier = NSUserInterfaceItemIdentifier(item.id)
            remove.setAccessibilityLabel("Remove \(chipLabel(item))")
            var views: [NSView] = [icon, label]
            if compact && item.fromInternet {
                // "From the internet" as a small globe when the chip has no room for the words (said in the tooltip and to VoiceOver).
                let globe = NSImageView(image: NSImage(systemSymbolName: "globe", accessibilityDescription: "From the internet") ?? NSImage())
                globe.contentTintColor = .secondaryLabelColor
                globe.toolTip = "From the internet"
                views.append(globe)
            }
            views.append(remove)
            let chip = NSStackView(views: views)
            chip.orientation = .horizontal
            chip.spacing = 4
            chip.edgeInsets = NSEdgeInsets(top: 2, left: 6, bottom: 2, right: 4)
            chip.wantsLayer = true
            chip.layer?.cornerRadius = 8
            chip.layer?.backgroundColor = NSColor.secondaryLabelColor.withAlphaComponent(0.12).cgColor
            chip.setAccessibilityElement(true)
            chip.setAccessibilityLabel(chipLabel(item))
            chipsRow.addArrangedSubview(chip)
        }
    }

    @objc private func chipRemoveClicked(_ sender: NSButton) {
        guard let id = sender.identifier?.rawValue else { return }
        removeAttachment(id)
    }

    /// "1 item not added: “photo.png” is a link to another file. Drag the original file instead." (+n more).
    static func refusalNote(_ refused: [DropIntake.Refusal]) -> String {
        guard let first = refused.first else { return "" }
        let head = refused.count == 1 ? "1 item not added" : "\(refused.count) items not added"
        let name = first.name
        let reason: String
        switch first.reason {
        case .link: reason = "“\(name)” is a link to another file. Drag the original file instead."
        case .package: reason = "“\(name)” is an app or package. Capiz doesn’t attach apps."
        case .program: reason = "“\(name)” is a program, not a document, so it wasn’t attached."
        case .secret: reason = "“\(name)” usually holds keys or passwords, so Capiz doesn’t attach it."
        case .icloud: reason = "“\(name)” is still in iCloud. Download it in Finder first."
        case .tooLarge: reason = "“\(name)” is too large to attach."
        case .count: reason = "That’s more than a message can take."
        case .type:
            let ext = DropPolicy.ext(name)
            reason = ext.isEmpty ? "Capiz can’t attach this kind of file." : "Capiz can’t attach this kind of file (.\(ext))."
        case .folder: reason = "“\(name)” is a folder. Drop the files inside it instead."
        case .room: reason = "Rooms take text only for now."
        case .unreadable: reason = "Capiz couldn’t read “\(name)”."
        }
        return "\(head): \(reason)" + (refused.count > 1 ? " +\(refused.count - 1) more" : "")
    }

    /// Dev harness: `dropfiles` with target `{kind:"quickask"}` (paths already limited by the harness).
    func harnessDrop(_ urls: [URL], completion: @escaping ([String: Any]) -> Void) {
        addFiles(urls, origin: "drop") { result in
            completion(["target": ["kind": "quickask"],
                        "accepted": result.items.map { ["id": $0.id, "name": $0.name, "mime": $0.mime, "size": $0.size, "kind": $0.kind.rawValue,
                                                        "fromInternet": $0.fromInternet, "origin": $0.origin] },
                        "refused": result.refused.map(\.dictionary)])
        }
    }

    /// Dev harness: `quickask paste <png>`: the picture's bytes on the dev pasteboard, then the field's own ⌘V.
    func harnessPaste(_ data: Data, type: NSPasteboard.PasteboardType) {
        let board = DevHarness.pasteboard
        board.clearContents()
        board.setData(data, forType: type)
        field.paste(nil)
    }

    // MARK: - Shortcut recorder (`extras.recordShortcut`)

    /// Release: a small native sheet that listens with a local key monitor only while it is key. Dev builds never show
    /// it: the harness answers (`hotkey record <json>|cancel`), through the same validation.
    func recordShortcut(window: NSWindow?, completion: @escaping ([String: Any]?) -> Void) {
        let apps = HotkeyService.shared.appShortcuts()
        let system = HotkeyService.shared.systemShortcuts()
        let validate: (HotkeySpec.Shortcut) -> [String: Any]? = { candidate in
            guard let s = HotkeySpec.normalized(candidate) else { return nil }
            let check = HotkeySpec.check(s, appShortcuts: apps, systemShortcuts: system)
            guard check.ok else { return nil }
            var out: [String: Any] = ["shortcut": HotkeySpec.dictionary(s), "display": HotkeySpec.display(s)]
            if let warning = check.warning { out["warning"] = warning }
            return out
        }
        if DevHarness.isEnabled {
            let answer = DevHarness.takeRecorderAnswer()
            var result: [String: Any]?
            if let object = answer as? [String: Any], let shortcut = ExtrasSettings.shortcut(object) { result = validate(shortcut) }
            lastRecord = ["answered": answer == nil ? "none" : (answer is String ? "cancel" : "shortcut"), "accepted": result != nil,
                          "display": result?["display"] ?? NSNull(), "at": ISO8601DateFormatter().string(from: Date())]
            completion(result)
            return
        }
        guard recorder == nil else { completion(nil); return }
        let sheet = ShortcutRecorder(appShortcuts: apps, systemShortcuts: system)
        recorder = sheet
        sheet.begin(over: window) { [weak self] shortcut in
            self?.recorder = nil
            completion(shortcut.flatMap(validate))
        }
    }

    // MARK: - Building the panel

    private func build() -> QuickAskWindow {
        let window = QuickAskWindow(contentRect: NSRect(x: 0, y: 0, width: Self.width, height: 84),
                                    styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
        window.isFloatingPanel = true
        window.level = .floating
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
        window.hidesOnDeactivate = false
        window.becomesKeyOnlyIfNeeded = false
        window.isMovableByWindowBackground = true
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = true
        window.isReleasedWhenClosed = false
        window.isRestorable = false
        window.tabbingMode = .disallowed
        window.animationBehavior = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? .none : .utilityWindow
        window.delegate = self
        window.keyHandler = { [weak self] event in self?.handle(event) ?? false }
        window.setAccessibilitySubrole(.dialog)
        window.setAccessibilityLabel("Quick ask")

        let root = QuickAskDropView()
        root.onDrop = { [weak self] urls, promises in self?.dropped(urls: urls, promises: promises) }
        root.accepting = { [weak self] in self?.acceptsFiles ?? false }
        root.wantsLayer = true
        root.layer?.cornerRadius = 16
        root.layer?.masksToBounds = true
        root.layer?.borderWidth = 0.5
        window.contentView = root
        root.widthAnchor.constraint(equalToConstant: Self.width).isActive = true
        effect.blendingMode = .behindWindow
        effect.state = .active
        effect.material = .popover
        effect.translatesAutoresizingMaskIntoConstraints = false
        solid.wantsLayer = true
        solid.isHidden = true
        solid.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(effect)
        root.addSubview(solid)

        let stack = NSStackView()
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 6
        stack.edgeInsets = NSEdgeInsets(top: 10, left: 12, bottom: 10, right: 12)
        stack.detachesHiddenViews = true
        stack.translatesAutoresizingMaskIntoConstraints = false
        root.addSubview(stack)
        for view in [effect, solid, stack] {
            NSLayoutConstraint.activate([
                view.leadingAnchor.constraint(equalTo: root.leadingAnchor), view.trailingAnchor.constraint(equalTo: root.trailingAnchor),
                view.topAnchor.constraint(equalTo: root.topAnchor), view.bottomAnchor.constraint(equalTo: root.bottomAnchor),
            ])
        }

        // Top row: agent token · field (or the asked question) · + · Screen… · send (or Stop).
        token.target = self
        token.action = #selector(tokenClicked(_:))
        field.delegate = self
        field.onPasteImage = { [weak self] data, name in self?.addPasted(data, name: name) }
        field.isRichText = false
        field.importsGraphics = false
        field.allowsUndo = true
        field.drawsBackground = false
        field.isAutomaticQuoteSubstitutionEnabled = false
        field.isAutomaticDashSubstitutionEnabled = false
        field.isAutomaticLinkDetectionEnabled = false
        field.isAutomaticDataDetectionEnabled = false
        field.textContainerInset = NSSize(width: 0, height: 4)
        field.textContainer?.widthTracksTextView = true
        field.isVerticallyResizable = true
        field.isHorizontallyResizable = false
        field.autoresizingMask = [.width]
        field.frame = NSRect(x: 0, y: 0, width: 420, height: 28)
        field.textContainer?.containerSize = NSSize(width: 420, height: CGFloat.greatestFiniteMagnitude)
        field.setAccessibilityLabel("Ask")
        fieldScroll.documentView = field
        fieldScroll.drawsBackground = false
        fieldScroll.hasVerticalScroller = true
        fieldScroll.autohidesScrollers = true
        fieldScroll.borderType = .noBorder
        fieldScroll.translatesAutoresizingMaskIntoConstraints = false
        fieldScroll.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        placeholder.textColor = .placeholderTextColor
        placeholder.translatesAutoresizingMaskIntoConstraints = false
        field.addSubview(placeholder)
        NSLayoutConstraint.activate([
            placeholder.leadingAnchor.constraint(equalTo: field.leadingAnchor, constant: 5),
            placeholder.topAnchor.constraint(equalTo: field.topAnchor, constant: 4),
        ])
        questionLabel.lineBreakMode = .byTruncatingTail
        questionLabel.maximumNumberOfLines = 1
        questionLabel.setContentHuggingPriority(NSLayoutConstraint.Priority(2), for: .horizontal)
        questionLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        configureIconButton(attachButton, symbol: "paperclip", label: "Add files")
        configureIconButton(screenButton, symbol: "viewfinder", label: "Capture Screen…")
        attachButton.target = self                 // Stage 3 (N3): files (DropIntake)
        attachButton.action = #selector(attachClicked(_:))
        screenButton.target = self                 // Stage 3 (N3): screen capture (picker + preview sheet)
        screenButton.action = #selector(screenClicked(_:))
        attachButton.toolTip = "Add files (or drop them here)"
        screenButton.toolTip = "Capture a window or the screen"
        chipsRow.orientation = .horizontal
        chipsRow.alignment = .centerY
        chipsRow.spacing = 6
        chipsRow.detachesHiddenViews = true
        chipsRow.setHuggingPriority(.defaultLow, for: .horizontal)
        noteLabel.textColor = .secondaryLabelColor
        noteLabel.maximumNumberOfLines = 2
        noteLabel.preferredMaxLayoutWidth = Self.width - 40
        sendButton.target = self
        sendButton.action = #selector(sendClicked(_:))
        sendButton.setAccessibilityLabel("Ask")
        stopButton.target = self
        stopButton.action = #selector(stopClicked(_:))
        stopButton.bezelStyle = .rounded
        stopButton.toolTip = "Stop ⌘."
        let top = NSStackView(views: [token, fieldScroll, questionLabel, attachButton, screenButton, sendButton, stopButton])
        top.orientation = .horizontal
        top.distribution = .fill
        top.alignment = .centerY
        top.spacing = 8
        top.detachesHiddenViews = true
        fieldHeight = fieldScroll.heightAnchor.constraint(equalToConstant: 28)
        fieldHeight?.isActive = true
        top.heightAnchor.constraint(greaterThanOrEqualToConstant: 40).isActive = true

        divider.boxType = .separator
        answerView.isEditable = false
        answerView.isSelectable = true
        answerView.drawsBackground = false
        answerView.textContainerInset = NSSize(width: 4, height: 6)
        answerView.isAutomaticLinkDetectionEnabled = false
        answerView.isVerticallyResizable = true
        answerView.isHorizontallyResizable = false
        answerView.autoresizingMask = [.width]
        answerView.frame = NSRect(x: 0, y: 0, width: Self.width - 24, height: 100)
        answerView.textContainer?.widthTracksTextView = true
        answerView.textContainer?.containerSize = NSSize(width: Self.width - 24, height: CGFloat.greatestFiniteMagnitude)
        answerView.setAccessibilityLabel("Answer")
        answerScroll.documentView = answerView
        answerScroll.drawsBackground = false
        answerScroll.hasVerticalScroller = true
        answerScroll.autohidesScrollers = true
        answerScroll.borderType = .noBorder
        answerHeight = answerScroll.heightAnchor.constraint(equalToConstant: 120)
        answerHeight?.isActive = true

        savedLabel.textColor = .secondaryLabelColor
        savedLabel.lineBreakMode = .byTruncatingTail
        savedLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        savedLabel.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        for (button, action, tip) in [(copyButton, #selector(copyClicked(_:)), "Copy ⇧⌘C"), (followButton, #selector(followClicked(_:)), "Follow up"),
                                      (openButton, #selector(openClicked(_:)), "Open in Capiz ⌘O"), (newButton, #selector(newClicked(_:)), "New ⌘N")] {
            button.target = self
            button.action = action
            button.bezelStyle = .rounded
            button.toolTip = tip
        }
        footerRow.setViews([savedLabel, copyButton, followButton, openButton, newButton], in: .leading)
        footerRow.orientation = .horizontal
        footerRow.distribution = .fill
        footerRow.alignment = .centerY
        footerRow.spacing = 8
        footerRow.detachesHiddenViews = true

        statusDot.wantsLayer = true
        statusDot.layer?.cornerRadius = 4
        statusDot.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([statusDot.widthAnchor.constraint(equalToConstant: 8), statusDot.heightAnchor.constraint(equalToConstant: 8)])
        statusLabel.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        statusLabel.maximumNumberOfLines = 2
        statusLabel.preferredMaxLayoutWidth = 460
        statusLabel.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        statusButton.target = self
        statusButton.action = #selector(statusClicked(_:))
        statusButton.bezelStyle = .rounded
        statusRow.setViews([statusDot, statusLabel, statusButton], in: .leading)
        statusRow.orientation = .horizontal
        statusRow.distribution = .fill
        statusRow.alignment = .centerY
        statusRow.spacing = 8
        statusRow.detachesHiddenViews = true

        hintsLabel.stringValue = Self.hints
        // s3-fix2 (matrix-b M2): the secondary label colour (tertiary measured 2.3-3.1:1 on the panel fallbacks; AA is 4.5).
        hintsLabel.textColor = .secondaryLabelColor
        hintsLabel.lineBreakMode = .byTruncatingTail

        for row in [top, chipsRow, noteLabel, divider, answerScroll, footerRow, statusRow, hintsLabel] as [NSView] {
            stack.addArrangedSubview(row)
            row.translatesAutoresizingMaskIntoConstraints = false
            row.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -24).isActive = true
        }
        panel = window
        applyFonts()
        return window
    }

    private func configureIconButton(_ button: NSButton, symbol: String, label: String) {
        button.bezelStyle = .regularSquare
        button.isBordered = false
        button.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
        button.imagePosition = .imageOnly
        button.contentTintColor = .secondaryLabelColor
        button.toolTip = label
        button.setAccessibilityLabel(label)
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([button.widthAnchor.constraint(equalToConstant: 24), button.heightAnchor.constraint(equalToConstant: 24)])
    }

    @objc private func sendClicked(_ sender: Any?) { submit(openInStudio: false) }
    @objc private func stopClicked(_ sender: Any?) { stop() }
    @objc private func copyClicked(_ sender: Any?) { copyAnswer() }
    @objc private func followClicked(_ sender: Any?) { followUpQuestion() }
    @objc private func openClicked(_ sender: Any?) { openInStudio() }
    @objc private func newClicked(_ sender: Any?) { newQuestion() }
    @objc private func statusClicked(_ sender: Any?) {
        switch model.phase {
        case .needsYou, .lost: openInStudio()
        case .notRunning: startHermesClicked()
        case .error, .busy, .unavailable: tryAgain()
        default: break
        }
    }

    // MARK: - Appearance

    private func applyAppearance() {
        guard let window = panel else { return }
        let look = AppLifetime.shared.status.snapshot?["appearance"] as? [String: Any]
        let dark: Bool
        if let mode = look?["mode"] as? String { dark = mode == "dark" }
        else { dark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua }
        let wanted: NSAppearance.Name = dark ? .darkAqua : .aqua
        if window.appearance?.name != wanted {
            let look = NSAppearance(named: wanted)
            window.appearance = look
            // A theme change while the panel exists: every view draws again in the new appearance (layer-backed
            // labels and buttons otherwise keep the old drawing until their text changes).
            window.contentView?.appearance = look
            func redraw(_ view: NSView) { view.needsDisplay = true; view.subviews.forEach(redraw) }
            if let content = window.contentView { redraw(content) }
            answerView.textStorage.map { storage in storage.setAttributedString(NSAttributedString(attributedString: storage)) }
        }
        effect.material = dark ? .hudWindow : .popover
        accent = (look?["accent"] as? String).flatMap { NSColor(cssHex: $0) } ?? .controlAccentColor
        signal = (look?["signalB"] as? String).flatMap { NSColor(cssHex: $0) } ?? accent
        sendButton.colors = (accent, signal)
        openButton.bezelColor = accent
        let workspace = NSWorkspace.shared
        let solidSurface = workspace.accessibilityDisplayShouldReduceTransparency
        effect.state = solidSurface ? .inactive : .active
        effect.isHidden = solidSurface
        solid.isHidden = !solidSurface
        solid.layer?.backgroundColor = (dark ? NSColor(srgbRed: 0.11, green: 0.11, blue: 0.14, alpha: 1) : NSColor(srgbRed: 0.97, green: 0.97, blue: 0.98, alpha: 1)).cgColor
        window.contentView?.layer?.borderWidth = workspace.accessibilityDisplayShouldIncreaseContrast ? 1 : 0.5
        window.contentView?.layer?.borderColor = (dark ? NSColor.white.withAlphaComponent(0.16) : NSColor.black.withAlphaComponent(0.14)).cgColor
        let newZoom = CGFloat((AppLifetime.shared.status.snapshot?["textZoom"] as? Double) ?? 1)
        if abs(newZoom - zoom) > 0.01 { zoom = min(1.6, max(0.8, newZoom)); applyFonts() }
    }

    private func applyFonts() {
        let fieldFont = NSFont.systemFont(ofSize: 15 * zoom)
        field.font = fieldFont
        placeholder.font = fieldFont
        questionLabel.font = NSFont.systemFont(ofSize: 15 * zoom, weight: .medium)
        savedLabel.font = NSFont.systemFont(ofSize: 12 * zoom)
        statusLabel.font = NSFont.systemFont(ofSize: 13 * zoom)
        hintsLabel.font = NSFont.systemFont(ofSize: 11 * zoom)
        token.zoom = zoom
    }

    // MARK: - Rendering

    private func scheduleRender() {
        if model.renderDue(now: now) { render(force: true); return }
        guard renderTimer == nil else { return }
        let timer = Timer(timeInterval: QuickAskModel.renderInterval, repeats: false) { [weak self] _ in
            self?.renderTimer = nil
            self?.render(force: true)
        }
        RunLoop.main.add(timer, forMode: .common)
        renderTimer = timer
    }

    private func render(force: Bool) {
        guard let window = panel else { return }
        renders += 1
        let phase = model.phase
        let name = label(for: model.agent)
        let list = agents()
        token.setAgent(label: name, hue: list.first(where: { $0.name == model.agent })?.hue)
        token.setAccessibilityLabel("Agent: \(name)")
        let asking = phase == .ready || followUp || (model.activeId == nil && [.error, .lost, .busy, .unavailable, .readOnly, .notRunning].contains(phase) && model.question.isEmpty)
        self.asking = asking
        fieldScroll.isHidden = !asking
        questionLabel.isHidden = asking
        questionLabel.stringValue = NotifyText.clean(model.question, max: 140)
        placeholder.stringValue = followUp ? "Follow up with \(name)…" : "Ask \(name) anything…"
        placeholder.isHidden = !field.string.isEmpty
        field.setAccessibilityLabel("Ask \(name)")
        attachButton.isHidden = !asking
        screenButton.isHidden = !asking
        attachButton.isEnabled = asking && attachments.count < Self.maxAttachments
        screenButton.isEnabled = asking && !captureInProgress && attachments.count < Self.maxAttachments
        chipsRow.isHidden = !asking || attachments.isEmpty
        noteLabel.isHidden = !asking || attachmentNote.isEmpty
        noteLabel.stringValue = attachmentNote
        sendButton.isHidden = !asking
        let readOnly = ReadOnlyGuard.isEnabled || (AppLifetime.shared.status.snapshot?["readOnly"] as? Bool ?? false)
        sendButton.isEnabled = !readOnly && !model.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        stopButton.isHidden = !(model.running && !asking)
        stopButton.isEnabled = !model.stopping

        let showsAnswer = !asking && (!model.answer.isEmpty || [.answering, .done].contains(phase))
        divider.isHidden = !showsAnswer
        answerScroll.isHidden = !showsAnswer
        if showsAnswer {
            var text = model.answer
            if model.truncated { text += "\n\n" + QuickAskModel.restNote }
            answerView.textStorage?.setAttributedString(QuickAskText.attributed(text, size: 14 * zoom))
        }
        footerRow.isHidden = !(phase == .done && !asking) && !(model.truncated && !asking)
        savedLabel.stringValue = model.title.isEmpty ? "On this Mac" : "Saved as “\(model.title)” · On this Mac"
        followButton.isEnabled = model.sessionId != nil && !model.running
        openButton.isEnabled = model.sessionId != nil
        copyButton.isEnabled = !model.answer.isEmpty

        let line = QuickAskModel.statusLine(phase, agent: name, code: model.errorCode, what: model.what)
        let statusShown = !line.isEmpty && phase != .ready && !(phase == .answering && !model.answer.isEmpty)
        statusRow.isHidden = !statusShown
        statusLabel.stringValue = line
        let (dot, action): (NSColor, String) = {
            switch phase {
            case .needsYou: return (.systemYellow, "Review in Capiz")
            case .notRunning: return (.systemGray, readOnly ? "" : "Start Hermes")
            case .error, .busy, .unavailable: return (.systemRed, "Try again")
            case .lost: return (.systemOrange, model.sessionId != nil ? "Open in Capiz" : "")
            case .readOnly: return (.systemGray, "")
            default: return (accent, "")
            }
        }()
        statusDot.layer?.backgroundColor = dot.cgColor
        statusButton.title = action
        statusButton.isHidden = action.isEmpty
        statusButton.bezelColor = phase == .needsYou ? accent : nil
        hintsLabel.isHidden = !(phase == .ready && model.question.isEmpty) && !followUp

        // Heights: the field grows to six lines, the answer to what fits under 420 pt.
        let lineHeight = ceil((field.font ?? NSFont.systemFont(ofSize: 15)).boundingRectForFont.height)
        if let layout = field.layoutManager, let container = field.textContainer {
            layout.ensureLayout(for: container)
            let used = layout.usedRect(for: container).height
            let lines = min(6, max(1, Int(ceil(used / max(lineHeight, 1)))))
            fieldHeight?.constant = CGFloat(lines) * lineHeight + 8
        }
        if showsAnswer, let layout = answerView.layoutManager, let container = answerView.textContainer {
            answerView.frame.size.width = Self.width - 24
            layout.ensureLayout(for: container)
            let used = layout.usedRect(for: container).height + 16
            answerHeight?.constant = min(max(used, 40), 300)
        }
        window.contentView?.layoutSubtreeIfNeeded()
        let fitting = min(Self.maxHeight, max(60, (window.contentView?.fittingSize.height ?? 84)))
        if abs(window.frame.height - fitting) > 0.5 {
            var frame = window.frame
            frame.origin.y += frame.height - fitting
            frame.size.height = fitting
            window.setFrame(frame, display: true, animate: !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion && visible && force)
        }
        announce(phase)
    }

    private func announce(_ phase: QuickAskModel.Phase) {
        guard phase != lastAnnounced else { return }
        lastAnnounced = phase
        let text: String
        switch phase {
        case .done: text = "Answer ready"
        case .needsYou: text = "\(label(for: model.agent)) needs your OK"
        case .notRunning: text = "Hermes isn’t running"
        default: return
        }
        guard visible, let panel else { return }
        NSAccessibility.post(element: panel, notification: .announcementRequested,
                             userInfo: [.announcement: text, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }

    // MARK: - Clock

    private func startTicking() {
        guard tickTimer == nil else { return }
        let timer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in self?.tick() }
        timer.tolerance = 0.3
        RunLoop.main.add(timer, forMode: .common)
        tickTimer = timer
    }

    private func stopTicking() {
        tickTimer?.invalidate()
        tickTimer = nil
    }

    private func tick() {
        let before = model.phase
        model.tick(now: now)
        if model.phase != before { render(force: true) }
        if !visible && !model.running { stopTicking(); AppLifetime.shared.quickAskSettled() }
    }
}

/// The panel window: borderless, non-activating, can become key (release builds), joins every Space.
final class QuickAskWindow: NSPanel {
    var keyHandler: ((NSEvent) -> Bool)?
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { false }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        if keyHandler?(event) == true { return true }
        return super.performKeyEquivalent(with: event)
    }

    override func cancelOperation(_ sender: Any?) {
        if let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: windowNumber,
                                        context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53) {
            _ = keyHandler?(event)
        }
    }
}

/// The answer: read-only, selectable, and its context menu is Copy only (no Services, Look Up, Share or search, so
/// agent text never reaches another app or a web search from here).
final class AnswerTextView: NSTextView {
    override func menu(for event: NSEvent) -> NSMenu? {
        let menu = NSMenu(title: "Answer")
        menu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "")
        return menu
    }
}

/// The question field: text is pasted as plain text; Stage 3 (N3): an image on the pasteboard (PNG, JPEG, HEIC, GIF or
/// WebP bytes) becomes a chip through DropIntake (never decoded here). Dev builds read their private pasteboard only.
final class QuickAskTextView: NSTextView {
    var onPasteImage: ((Data, String) -> Void)?
    static let imageTypes: [(NSPasteboard.PasteboardType, String)] = [
        (.png, "png"), (NSPasteboard.PasteboardType("public.jpeg"), "jpg"), (NSPasteboard.PasteboardType("public.heic"), "heic"),
        (NSPasteboard.PasteboardType("com.compuserve.gif"), "gif"), (NSPasteboard.PasteboardType("org.webmproject.webp"), "webp"),
    ]

    override func paste(_ sender: Any?) {
        let board = DevHarness.pasteboard
        if let onPasteImage {
            for (type, ext) in Self.imageTypes {
                if let data = board.data(forType: type), data.count <= DropPolicy.imageMaxBytes {
                    onPasteImage(data, "Pasted image.\(ext)")
                    return
                }
            }
        }
        if let text = board.string(forType: .string) { insertText(text, replacementRange: selectedRange()) }
    }
}

/// The panel's root view: takes file drags (file URLs, file promises) for the chips; text drags are not taken.
final class QuickAskDropView: NSView {
    var onDrop: (([URL], [NSFilePromiseReceiver]) -> Void)?
    var accepting: () -> Bool = { false }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        registerForDraggedTypes([.fileURL] + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) })
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        StudioWebView.isFileDrag(sender) && accepting() ? .copy : []
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { draggingEntered(sender) }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        guard StudioWebView.isFileDrag(sender), accepting() else { return false }
        let board = sender.draggingPasteboard
        let urls = (board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []
        let promises = urls.isEmpty ? ((board.readObjects(forClasses: [NSFilePromiseReceiver.self], options: nil) as? [NSFilePromiseReceiver]) ?? []) : []
        guard !(urls.isEmpty && promises.isEmpty) else { return false }
        onDrop?(urls, promises)
        return true
    }
}

/// The agent token: a native circle monogram (the agent's hue when `app.status` names one of the twelve, else a
/// neutral gradient; agent pictures are never decoded natively, T-DD-4), the shown name and a chevron.
final class AgentTokenButton: NSButton {
    private var name = ""
    private var top = QuickAskController.neutralHue.0
    private var bottom = QuickAskController.neutralHue.1
    private var darkInk = false
    var zoom: CGFloat = 1 { didSet { invalidateIntrinsicContentSize(); needsDisplay = true } }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        isBordered = false
        title = ""
        setButtonType(.momentaryChange)
        setAccessibilityRole(.popUpButton)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    func setAgent(label: String, hue: String?) {
        name = label
        if let hue, let colors = QuickAskController.hues[hue] { (top, bottom, darkInk) = colors }
        else { (top, bottom) = QuickAskController.neutralHue; darkInk = false }
        invalidateIntrinsicContentSize()
        needsDisplay = true
    }

    private var nameAttributes: [NSAttributedString.Key: Any] {
        [.font: NSFont.systemFont(ofSize: 14 * zoom, weight: .medium), .foregroundColor: NSColor.labelColor]
    }

    override var intrinsicContentSize: NSSize {
        let text = (name as NSString).size(withAttributes: nameAttributes).width
        return NSSize(width: min(220, 8 + 24 + 8 + ceil(text) + 6 + 10 + 10), height: 32)
    }

    override func draw(_ dirtyRect: NSRect) {
        let bounds = self.bounds
        let pill = NSBezierPath(roundedRect: bounds.insetBy(dx: 0.5, dy: 0.5), xRadius: bounds.height / 2, yRadius: bounds.height / 2)
        NSColor.labelColor.withAlphaComponent(0.07).setFill()
        pill.fill()
        NSColor.separatorColor.setStroke()
        pill.lineWidth = 0.5
        pill.stroke()
        let disc = NSRect(x: 4, y: (bounds.height - 24) / 2, width: 24, height: 24)
        NSGradient(starting: top, ending: bottom)?.draw(in: NSBezierPath(ovalIn: disc), angle: -45)
        let initials = String((name.first.map { String($0) } ?? "?").uppercased().prefix(2))
        let ink: NSColor = darkInk ? NSColor(srgbRed: 0.11, green: 0.09, blue: 0.19, alpha: 1) : .white
        let mark = NSAttributedString(string: initials, attributes: [.font: NSFont.systemFont(ofSize: 11, weight: .bold), .foregroundColor: ink])
        let size = mark.size()
        mark.draw(at: NSPoint(x: disc.midX - size.width / 2, y: disc.midY - size.height / 2))
        let label = NSAttributedString(string: name, attributes: nameAttributes)
        let labelSize = label.size()
        let maxWidth = bounds.width - 36 - 18
        label.draw(with: NSRect(x: 34, y: (bounds.height - labelSize.height) / 2, width: maxWidth, height: labelSize.height),
                   options: [.usesLineFragmentOrigin, .truncatesLastVisibleLine])
        if let chevron = NSImage(systemSymbolName: "chevron.down", accessibilityDescription: nil) {
            let tinted = chevron.withSymbolConfiguration(.init(pointSize: 9, weight: .semibold)) ?? chevron
            tinted.isTemplate = true
            let rect = NSRect(x: bounds.width - 16, y: (bounds.height - 9) / 2, width: 9, height: 9)
            let chevronTinted = NSImage(size: tinted.size, flipped: false) { box in
                tinted.draw(in: box)
                NSColor.secondaryLabelColor.set()
                box.fill(using: .sourceAtop)
                return true
            }
            chevronTinted.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
        }
    }
}

/// The round send button: filled from the accent to the signal colour (`app.status.appearance`), white arrow.
final class SendButton: NSButton {
    var colors: (NSColor, NSColor) = (.controlAccentColor, .controlAccentColor) { didSet { needsDisplay = true } }

    override init(frame frameRect: NSRect) {
        super.init(frame: frameRect)
        isBordered = false
        title = ""
        translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([widthAnchor.constraint(equalToConstant: 30), heightAnchor.constraint(equalToConstant: 30)])
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override func draw(_ dirtyRect: NSRect) {
        let circle = NSBezierPath(ovalIn: bounds.insetBy(dx: 1, dy: 1))
        if isEnabled { NSGradient(starting: colors.0, ending: colors.1)?.draw(in: circle, angle: -45) }
        else { NSColor.labelColor.withAlphaComponent(0.15).setFill(); circle.fill() }
        if let arrow = NSImage(systemSymbolName: "arrow.up", accessibilityDescription: "Ask")?
            .withSymbolConfiguration(.init(pointSize: 13, weight: .bold)) {
            let tinted = NSImage(size: arrow.size, flipped: false) { rect in
                arrow.draw(in: rect)
                NSColor.white.set()
                rect.fill(using: .sourceAtop)
                return true
            }
            let rect = NSRect(x: bounds.midX - arrow.size.width / 2, y: bounds.midY - arrow.size.height / 2, width: arrow.size.width, height: arrow.size.height)
            tinted.draw(in: rect, from: .zero, operation: .sourceOver, fraction: isEnabled ? 1 : 0.5, respectFlipped: true, hints: nil)
        }
    }
}

/// The answer as styled plain text (EXTRAS §E2.2): paragraphs, lists, headings in bold, inline code and code blocks in
/// a monospaced font; images become "[image]"; links show their text and address and are not clickable (T-QA-3).
enum QuickAskText {
    static func attributed(_ text: String, size: CGFloat) -> NSAttributedString {
        let out = NSMutableAttributedString()
        let body = NSFont.systemFont(ofSize: size)
        let bold = NSFont.systemFont(ofSize: size, weight: .semibold)
        let mono = NSFont.monospacedSystemFont(ofSize: size * 0.92, weight: .regular)
        var inFence = false
        let lines = text.components(separatedBy: "\n")
        for (index, raw) in lines.enumerated() {
            let newline = index < lines.count - 1 ? "\n" : ""
            let trimmed = raw.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("```") { inFence.toggle(); continue }
            let style = NSMutableParagraphStyle()
            style.paragraphSpacing = 3
            if inFence {
                style.headIndent = 10; style.firstLineHeadIndent = 10
                out.append(NSAttributedString(string: raw + newline, attributes: [.font: mono, .foregroundColor: NSColor.labelColor,
                                                                                  .backgroundColor: NSColor.labelColor.withAlphaComponent(0.06),
                                                                                  .paragraphStyle: style]))
                continue
            }
            var line = raw
            var font = body
            var prefix = ""
            var indent: CGFloat = 18
            if let range = line.range(of: #"^\s*[-*•+]\s+"#, options: .regularExpression) {
                line = String(line[range.upperBound...]); prefix = "•\t"
            } else if let range = line.range(of: #"^\s*\d{1,3}[.)]\s+"#, options: .regularExpression) {
                let number = line[range].trimmingCharacters(in: .whitespaces).dropLast()
                line = String(line[range.upperBound...]); prefix = "\(number).\t"
                indent = number.count >= 3 ? 36 : (number.count == 2 ? 28 : 20)
            } else if let range = line.range(of: #"^#{1,6}\s+"#, options: .regularExpression) {
                line = String(line[range.upperBound...]); font = bold
            }
            if !prefix.isEmpty {
                style.headIndent = indent * size / 14
                style.tabStops = [NSTextTab(textAlignment: .left, location: indent * size / 14)]
                style.defaultTabInterval = 28
                style.firstLineHeadIndent = 0
            }
            let piece = NSMutableAttributedString(string: prefix, attributes: [.font: font, .foregroundColor: NSColor.secondaryLabelColor])
            piece.append(inline(line, font: font, bold: bold, mono: mono))
            piece.append(NSAttributedString(string: newline, attributes: [.font: font]))
            piece.addAttribute(.paragraphStyle, value: style, range: NSRange(location: 0, length: piece.length))
            out.append(piece)
        }
        return out
    }

    /// Inline rules: `code`, **bold**, ![alt](url) → [image], [text](url) → "text (host)".
    static func inline(_ raw: String, font: NSFont, bold: NSFont, mono: NSFont) -> NSAttributedString {
        var text = raw.replacingOccurrences(of: #"!\[[^\]]{0,200}\]\([^)]{0,2000}\)"#, with: "[image]", options: .regularExpression)
        if let re = try? NSRegularExpression(pattern: #"\[([^\]]{1,200})\]\(([^)\s]{1,2000})\)"#) {
            var result = ""
            var cursor = text.startIndex
            for match in re.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
                guard let whole = Range(match.range, in: text), let label = Range(match.range(at: 1), in: text),
                      let target = Range(match.range(at: 2), in: text) else { continue }
                result += text[cursor..<whole.lowerBound]
                let address = String(text[target])
                let host = URL(string: address)?.host ?? String(address.prefix(60))
                result += "\(text[label]) (\(host))"
                cursor = whole.upperBound
            }
            result += text[cursor...]
            text = result
        }
        let out = NSMutableAttributedString()
        let parts = text.components(separatedBy: "`")
        for (index, part) in parts.enumerated() {
            if index % 2 == 1, index < parts.count - 1 || parts.count % 2 == 1 {
                out.append(NSAttributedString(string: part, attributes: [.font: mono, .foregroundColor: NSColor.labelColor,
                                                                         .backgroundColor: NSColor.labelColor.withAlphaComponent(0.07)]))
                continue
            }
            let bolds = part.components(separatedBy: "**")
            for (b, chunk) in bolds.enumerated() {
                let useBold = b % 2 == 1 && b < bolds.count - 1
                out.append(NSAttributedString(string: chunk, attributes: [.font: useBold ? bold : font, .foregroundColor: NSColor.labelColor]))
            }
        }
        return out
    }
}

/// Release builds: "Press the new shortcut… Esc to cancel", a small sheet that reads keys with a local monitor only
/// while it is key (menu key equivalents never reach the web view, so the page can't record ⌘ combinations itself).
/// No global monitor, no event tap (static S1).
final class ShortcutRecorder: NSObject {
    private var window: NSPanel?
    private var monitor: Any?
    private var completion: ((HotkeySpec.Shortcut?) -> Void)?
    private let appShortcuts: [HotkeySpec.Shortcut]
    private let systemShortcuts: [HotkeySpec.Shortcut]
    private let keys = NSTextField(labelWithString: "")
    private let note = NSTextField(wrappingLabelWithString: "")

    init(appShortcuts: [HotkeySpec.Shortcut], systemShortcuts: [HotkeySpec.Shortcut]) {
        self.appShortcuts = appShortcuts
        self.systemShortcuts = systemShortcuts
    }

    func begin(over parent: NSWindow?, completion: @escaping (HotkeySpec.Shortcut?) -> Void) {
        guard !DevHarness.isEnabled else { completion(nil); return }   // dev builds: answered by the harness instead
        self.completion = completion
        let sheet = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 380, height: 150), styleMask: [.titled, .docModalWindow],
                            backing: .buffered, defer: true)
        sheet.isRestorable = false
        let title = NSTextField(labelWithString: "Press the new shortcut…")
        title.font = NSFont.systemFont(ofSize: 14, weight: .semibold)
        keys.font = NSFont.systemFont(ofSize: 22, weight: .medium)
        keys.alignment = .center
        note.stringValue = "Esc to cancel. Use Command or Control with another key."
        note.textColor = .secondaryLabelColor
        note.font = NSFont.systemFont(ofSize: 12)
        let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancelClicked(_:)))
        let stack = NSStackView(views: [title, keys, note, cancel])
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 8
        stack.edgeInsets = NSEdgeInsets(top: 16, left: 20, bottom: 16, right: 20)
        sheet.contentView = stack
        window = sheet
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .flagsChanged]) { [weak self] event in
            guard let self, let sheet = self.window, event.window === sheet else { return event }
            return self.handle(event) ? nil : event
        }
        if let parent, parent.isVisible { parent.beginSheet(sheet) }
        else { sheet.center(); sheet.makeKeyAndOrderFront(nil) }
    }

    private func handle(_ event: NSEvent) -> Bool {
        let flags = event.modifierFlags.intersection([.command, .control, .option, .shift])
        var mods: [String] = []
        if flags.contains(.control) { mods.append("control") }
        if flags.contains(.option) { mods.append("option") }
        if flags.contains(.shift) { mods.append("shift") }
        if flags.contains(.command) { mods.append("command") }
        if event.type == .flagsChanged {
            keys.stringValue = mods.compactMap { HotkeySpec.modifierSymbols[$0] }.joined()
            return true
        }
        if event.keyCode == 53 && flags.isEmpty { finish(nil); return true }
        guard let name = HotkeySpec.keyName(keyCode: Int(event.keyCode)) else { return true }
        let candidate = HotkeySpec.Shortcut(keyCode: Int(event.keyCode), key: name, modifiers: mods)
        keys.stringValue = HotkeySpec.display(candidate)
        let check = HotkeySpec.check(candidate, appShortcuts: appShortcuts, systemShortcuts: systemShortcuts)
        if let refused = check.refused { note.stringValue = refused; return true }
        finish(candidate)
        return true
    }

    @objc private func cancelClicked(_ sender: Any?) { finish(nil) }

    private func finish(_ result: HotkeySpec.Shortcut?) {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        if let sheet = window {
            if let parent = sheet.sheetParent { parent.endSheet(sheet) } else { sheet.orderOut(nil) }
        }
        window = nil
        let done = completion
        completion = nil
        done?(result)
    }
}
