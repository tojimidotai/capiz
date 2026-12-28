import AppKit
import WebKit

/// Capiz (Stage 3, N1; EXTRAS §E3.0, DESIGN-3 §9.1 and §10.1): what closing the window and quitting do.
///
/// - `lifetime.onClose = "quit"` (default, the user's rule): closing the window quits; nothing keeps running.
/// - `"background"` (opt-in behind a native confirm): closing hides the window; the page keeps watching chats; the Dock
///   icon stays; ⌘0, the Dock icon or the Window menu bring it back.
/// - `"menubar"` (N2): closing releases the page (web view, page timers, sockets) and hides the Dock icon; only the
///   menu bar icon and the quick-ask shortcut stay. Quick ask boots the page without showing the window when it needs
///   it, and the page is released again after 60 s idle. Open Capiz (menu, reopen) rebuilds it.
/// - Quit always ends the process: no helper, login item, LaunchAgent or XPC service (static check S2).
///
/// Unsaved changes: before a quit, and before a window close that loses the page (quit and menu bar modes), the page is
/// asked `window.__hsApp.unsavedChanges()` with a 1.5 s timeout. A timeout, a script error or an empty list proceeds, so
/// a hung or hostile page can never block quit. Otherwise an alert (release: an `NSAlert` sheet; dev: the harness
/// queue, answering Cancel by default) offers Review… / Cancel / Quit (Close) Without Saving. Its text comes only from
/// validated entries (`UnsavedAlertText`); the page never picks a button title. Forced quits (the read-only guard
/// failing closed, a refused launch, the harness's `quit`) skip the check.
///
/// The "Code" section: when quitting would stop a request that is still being worked on, or a download of the set-up on
/// this Mac, a second question follows (`askCode`). Closing asks it only in quit mode; in the other two modes the work goes on.
final class AppLifetime {
    static let shared = AppLifetime()

    weak var windowController: MainWindowController?
    private(set) var store: DataStore?
    /// The page's last valid `app.status` (Chat menu enabled states now; the menu bar in N2).
    var status = AppStatusIntake()
    /// Set right before a quit that must not wait for the page (fail-closed guard paths, the harness's `quit`).
    var forceQuit = false
    private var closeApproved = false
    private var checking = false
    private(set) var lastCheck: [String: Any] = [:]
    /// Stage 3 (N2): AppDelegate's page factory (a fresh web view and configuration, loaded) and its release.
    var rebuildPage: (() -> Void)?
    var releasePage: (() -> Int32?)?
    /// Asks whether to go on while the "Code" section works or something is being loaded; `action` is "quit" or "close". Answers at once when it does not.
    var askCode: (_ action: String, _ done: @escaping (Bool) -> Void) -> Void = { $1(true) }
    /// The owner's phone may use "Chat" (PhoneHub): then Capiz does not end with its window, it goes on in the menu bar.
    var staysForPhone: () -> Bool = { false }
    private var closedAs: String?
    /// Closes the small windows of the "Chat" section: they do not outlive the main window.
    var closeChats: () -> Void = {}
    private(set) var pageBuilds = 0
    private(set) var pageReleases = 0
    private(set) var lastReleasedPid: Int32?
    private var idleGeneration = 0
    private(set) var idleReleaseScheduled = false
    /// Menu bar mode: the page booted for a quick ask is released after this long without use (the harness may
    /// shorten it in dev builds).
    var idleReleaseSeconds: TimeInterval = 60
    static let pageBootTimeout: TimeInterval = 15
    private lazy var presenter: AlertPresenter = DevHarness.isEnabled ? DevAlertPresenter() : ReleaseAlertPresenter()

    static let unsavedTimeout: TimeInterval = 1.5

    /// Runs `block` after `seconds` on the main run loop in the common modes and the modal-panel mode. While a quit
    /// waits (`.terminateLater`) AppKit runs the run loop in the modal-panel mode, where blocks queued on the main
    /// dispatch queue may not run: the 1.5 s timeout must fire there too, or a hung page could hold the quit.
    static func after(_ seconds: TimeInterval, _ block: @escaping () -> Void) {
        let timer = Timer(timeInterval: seconds, repeats: false) { _ in block() }
        RunLoop.main.add(timer, forMode: .common)
        RunLoop.main.add(timer, forMode: .modalPanel)
    }

    // MARK: - Settings record

    func setUp(store: DataStore, windowController: MainWindowController) {
        self.store = store
        self.windowController = windowController
        let stored = store.get([ExtrasSettings.storageKey, ExtrasSettings.legacyKey])
        let result = ExtrasSettings.migrate(record: stored[ExtrasSettings.storageKey], legacy: stored[ExtrasSettings.legacyKey])
        if result.migrated || stored[ExtrasSettings.storageKey] == nil {
            store.set([ExtrasSettings.storageKey: result.settings.dictionary()])
        }
        if result.removeLegacy { store.remove([ExtrasSettings.legacyKey]) }
        if result.migrated { Log.info("extras: keepRunningInMenuBar migrated to onClose background") }
    }

    /// The record, re-validated on every read (a junk field falls back to its default).
    var settings: ExtrasSettings {
        ExtrasSettings.from(store?.get([ExtrasSettings.storageKey])[ExtrasSettings.storageKey])
    }

    /// The close mode in effect now (N2: all three modes are real).
    var effectiveOnClose: String {
        // The window was closed so: then it stays so until the window is back. Otherwise the icon in the menu bar could go while Capiz still runs for the phone.
        if let closedAs, !windowOpen { return closedAs }
        let wanted = ExtrasSettings.onCloseValues.contains(settings.onClose) ? settings.onClose : "quit"
        return wanted == "quit" && staysForPhone() ? "menubar" : wanted
    }

    var windowOpen: Bool { windowController?.window?.isVisible ?? false }
    /// The page exists (its web view is in place); false while menu bar mode has released it.
    var pageAlive: Bool { windowController?.webView != nil }

    var terminatesAfterLastWindowClosed: Bool { effectiveOnClose == "quit" }

    // MARK: - extras.get / extras.set

    func extrasState() -> [String: Any] {
        let s = settings
        let window = windowController?.window
        return [
            "settings": s.dictionary(),
            "runtime": [
                "hotkey": HotkeyService.shared.runtime(),
                "lifetime": ["onClose": s.onClose, "effective": effectiveOnClose, "windowOpen": window?.isVisible ?? false,
                             "webViewLoaded": windowController?.isPageLoaded ?? false, "menubarPending": false,
                             "estimates": Self.memoryEstimates],
                "statusItem": StatusItemController.shared.runtime(),
                "notify": ["authorization": Notifier.shared.authorization],
                "capture": ["available": false, "permission": "unknown", "stored": 0],             // N3
            ] as [String: Any],
            "dev": DevHarness.isEnabled,
        ]
    }

    /// `extras.set {patch}`: validated as a whole ("Invalid setting: <field>"); a widening change (keep running in the
    /// background) needs a real click in the window and then the native confirm, which page script can't answer.
    func setExtras(patch: Any?, reply: @escaping (Any?, String?) -> Void) {
        guard let store else { reply(nil, "Not ready"); return }
        let old = settings
        var next: ExtrasSettings
        switch old.applying(patch: patch) {
        case .failure(let invalid):
            SecurityLog.note("extras", "refused extras.set (\(String(invalid.field.prefix(60))))", quiet: true)
            reply(nil, invalid.message); return
        case .success(let value): next = value
        }
        // Stage 3 (N2 fix, N2S-2): page script can't pick a global shortcut (⌃C, ⌘T…). Change… stores the recorded one
        // natively (`storeRecordedShortcut`); here only Reset to the default is taken, right after a click.
        switch ExtrasSettings.pageShortcutChange(from: old.shortcut, to: next.shortcut, clicked: UserIntent.recent(10)) {
        case .unchanged: next.shortcut = old.shortcut
        case .refused:
            SecurityLog.note("extras", "refused extras.set (quickAsk.shortcut: only the shortcut recorder picks a new key)")
            reply(nil, "Invalid setting: quickAsk.shortcut"); return
        case .needsClick:
            SecurityLog.note("extras", "refused a shortcut change without a click")
            var state = extrasState(); state["declined"] = true
            reply(state, nil); return
        case .allowed: break
        }
        // Stage 3 (N2): a new shortcut must pass HotkeySpec (macOS' own keys and Capiz's menu keys are refused).
        if next.shortcut != old.shortcut {
            guard let normal = HotkeySpec.normalized(next.shortcut),
                  HotkeySpec.check(normal, appShortcuts: HotkeyService.shared.appShortcuts()).ok else {
                SecurityLog.note("extras", "refused extras.set (quickAsk.shortcut not allowed)", quiet: true)
                reply(nil, "Invalid setting: quickAsk.shortcut"); return
            }
            next.shortcut = normal
        }
        let save = { [weak self] in
            guard let self else { return }
            store.set([ExtrasSettings.storageKey: next.dictionary()])
            self.settingsChanged(from: old, announce: false)
            let state = self.extrasState()
            reply(state, nil)
            self.windowController?.send(command: "extras-changed", payload: ["state": state])
        }
        // Stage 3 (N2, n1-L3): showing more than before (previews, chat names, photo details, the shortcut back on)
        // needs a real click in the window; no sheet.
        if next.isLoosening(from: old), !UserIntent.recent(10) {
            SecurityLog.note("extras", "refused a change that shows more without a click")
            var state = extrasState(); state["declined"] = true
            reply(state, nil); return
        }
        guard next.isWidening(from: old) else { save(); return }
        guard UserIntent.recent(10) else {
            SecurityLog.note("extras", "refused to keep running in the background without a click")
            var state = extrasState(); state["declined"] = true
            reply(state, nil); return
        }
        ConfirmPrompt.ask(window: windowController?.window, title: "Keep Capiz running after you close the window?",
                          message: "It keeps watching chats and routines, and keeps using memory, until you quit it with ⌘Q or the Capiz menu.",
                          confirmTitle: "Keep Running", kind: "extras-background") { [weak self] yes in
            guard let self else { return }
            if yes { save() } else { var state = self.extrasState(); state["declined"] = true; reply(state, nil) }
        }
    }

    /// Stage 3 (N2 fix, N2S-2): Settings › Desktop › Change…: the shortcut the native recorder accepted (the recorder
    /// runs only right after a click) is stored here, natively. `extras.set` refuses a new key from page script.
    func storeRecordedShortcut(_ shortcut: ExtrasSettings.Shortcut) {
        guard let store, let normal = HotkeySpec.normalized(shortcut),
              HotkeySpec.check(normal, appShortcuts: HotkeyService.shared.appShortcuts()).ok else { return }
        let old = settings
        guard normal != old.shortcut else { return }
        var next = old
        next.shortcut = normal
        store.set([ExtrasSettings.storageKey: next.dictionary()])
        settingsChanged(from: old, announce: true)
        Log.info("quick-ask shortcut recorded: \(HotkeySpec.display(normal))")
    }

    // MARK: - Quit and close

    /// `applicationShouldTerminate`.
    func shouldTerminate() -> NSApplication.TerminateReply {
        if forceQuit || closeApproved || windowController == nil || store == nil { return .terminateNow }
        if checking { return .terminateCancel }
        checkLeaving(action: "quit") { proceed in NSApp.reply(toApplicationShouldTerminate: proceed) }
        return .terminateLater
    }

    /// `windowShouldClose` of the main window.
    func windowShouldClose(_ window: NSWindow) -> Bool {
        if forceQuit || closeApproved { return true }
        if effectiveOnClose == "background" {
            // Nothing is lost: the page stays loaded and keeps watching; the window only hides.
            window.orderOut(nil)
            Log.info("window closed: still running in the background")
            StatusItemController.shared.refresh()
            return false
        }
        if checking { return false }
        let menubar = effectiveOnClose == "menubar"
        // In menu bar mode the "Code" section works on, so only the page is asked.
        let check = menubar ? checkUnsaved : checkLeaving
        check("close") { [weak self] proceed in
            guard proceed, let self else { return }
            if menubar {
                self.enterMenuBarMode(window)
                return
            }
            self.closeChats()
            self.closeApproved = true
            window.close()   // the last window: quit mode terminates (applicationShouldTerminateAfterLastWindowClosed)
        }
        return false
    }

    // MARK: - Menu bar mode (Stage 3, N2; EXTRAS §E3.0, §E3.3)

    /// The window closes and the page goes: web view, page timers and sockets released, Dock icon hidden. Only the
    /// menu bar icon and the quick-ask shortcut stay; nothing is watched and nothing polls.
    private func enterMenuBarMode(_ window: NSWindow) {
        closedAs = "menubar"
        closeChats()
        window.orderOut(nil)
        releasePageNow(reason: "window closed in menu bar mode")
        NSApp.setActivationPolicy(.accessory)
        StatusItemController.shared.refresh()
    }

    private func releasePageNow(reason: String) {
        guard pageAlive else { return }
        cancelIdleRelease()
        lastReleasedPid = releasePage?()
        pageReleases += 1
        Log.info("page released (\(reason)); \(Self.residentMB()) MB resident")
    }

    /// Brings the window back (menu bar items, reopen, Window menu): rebuilds the page if menu bar mode released it,
    /// shows the Dock icon again. `completion` may send commands at once: they wait until the page has loaded.
    func showWindow(activate: Bool, completion: ((MainWindowController?) -> Void)?) {
        guard let controller = windowController else { completion?(nil); return }
        closedAs = nil
        cancelIdleRelease()
        if NSApp.activationPolicy() != .regular { NSApp.setActivationPolicy(.regular) }
        if !pageAlive { rebuildPage?(); pageBuilds += 1 }
        if controller.window?.isMiniaturized == true { controller.window?.deminiaturize(nil) }
        controller.showWindow(nil)
        if activate && !DevHarness.isEnabled { NSApp.activate(ignoringOtherApps: true) }
        StatusItemController.shared.refresh()
        completion?(controller)
    }

    /// The page for quick ask: at once when it is up; in menu bar mode it is built and loaded without showing the
    /// window (`onWaking` first: "Capiz is starting…"), and handed over once chat-core is ready (≤ 15 s).
    func ensurePage(onWaking: (() -> Void)? = nil, completion: @escaping (MainWindowController?) -> Void) {
        guard let controller = windowController else { completion(nil); return }
        cancelIdleRelease()
        if controller.isPageLoaded { completion(controller); return }
        onWaking?()
        if !pageAlive { rebuildPage?(); pageBuilds += 1 }
        let started = ProcessInfo.processInfo.systemUptime
        func poll() {
            if controller.isPageLoaded {
                controller.appReady { ready in
                    if ready { completion(controller); return }
                    if ProcessInfo.processInfo.systemUptime - started > Self.pageBootTimeout { completion(nil); return }
                    Self.after(0.25) { poll() }
                }
                return
            }
            if ProcessInfo.processInfo.systemUptime - started > Self.pageBootTimeout { completion(nil); return }
            Self.after(0.25) { poll() }
        }
        poll()
    }

    /// The quick-ask panel closed or its run settled: in menu bar mode with the window closed, the page booted for it
    /// is released after `idleReleaseSeconds` unless something uses it meanwhile.
    func quickAskSettled() {
        guard effectiveOnClose == "menubar", !windowOpen, pageAlive, !QuickAskController.shared.visible,
              !QuickAskController.shared.isRunning else { return }
        idleGeneration += 1
        let generation = idleGeneration
        idleReleaseScheduled = true
        Self.after(idleReleaseSeconds) { [weak self] in
            guard let self, generation == self.idleGeneration else { return }
            self.idleReleaseScheduled = false
            guard self.effectiveOnClose == "menubar", !self.windowOpen, !QuickAskController.shared.visible,
                  !QuickAskController.shared.isRunning else { return }
            self.releasePageNow(reason: "quick ask idle")
            StatusItemController.shared.refresh()
        }
    }

    func cancelIdleRelease() {
        idleGeneration += 1
        idleReleaseScheduled = false
    }

    /// Native-originated changes (the menu bar's Pause notifications): stored, then applied like a page change.
    func updateSettings(_ mutate: (inout ExtrasSettings) -> Void) {
        guard let store else { return }
        let old = settings
        var next = old
        mutate(&next)
        store.set([ExtrasSettings.storageKey: next.dictionary()])
        settingsChanged(from: old, announce: true)
    }

    /// After any settings write: the shortcut, the menu bar icon, and (`announce`) the page's `extras-changed`.
    func settingsChanged(from old: ExtrasSettings?, announce: Bool) {
        let now = settings
        if old == nil || old?.quickAskEnabled != now.quickAskEnabled || old?.shortcut != now.shortcut { HotkeyService.shared.apply(now) }
        StatusItemController.shared.refresh()
        if announce, pageAlive { windowController?.send(command: "extras-changed", payload: ["state": extrasState()]) }
    }

    /// Settings' "About {n} MB" lines (measured on this Mac during the Stage 3 build; s3-runtime re-measures).
    static let memoryEstimates: [String: Int] = ["menubar": 40, "background": 350]

    /// Everything that ends with Capiz: unsaved text of the page, then a request of "Code" that is still being worked on.
    private func checkLeaving(action: String, completion: @escaping (Bool) -> Void) {
        checkUnsaved(action: action) { [weak self] proceed in
            guard proceed, let self else { completion(proceed); return }
            self.checking = true            // the question can stay open for long
            self.askCode(action) { go in
                self.checking = false
                completion(go)
            }
        }
    }

    private func checkUnsaved(action: String, completion: @escaping (Bool) -> Void) {
        checking = true
        let started = Date()
        unsavedEntries { [weak self] entries, outcome in
            guard let self else { completion(true); return }
            let ms = Int(Date().timeIntervalSince(started) * 1000)
            guard let entries, !entries.isEmpty else {
                self.lastCheck = ["action": action, "result": outcome, "entries": 0, "ms": ms]
                if outcome != "empty" { Log.info("unsaved-changes check: \(outcome) after \(ms) ms; proceeding") }
                self.checking = false
                completion(true)
                return
            }
            let content = UnsavedAlertText.content(entries, action: action)
            self.lastCheck = ["action": action, "result": "alert", "entries": entries.count, "ms": ms]
            let window = self.windowController?.window
            if let window, !window.isVisible || window.isMiniaturized {
                if window.isMiniaturized { window.deminiaturize(nil) }
                self.windowController?.showWindow(nil)
            }
            self.presenter.present(content, entries: entries, action: action, window: window) { [weak self] answer in
                guard let self else { completion(false); return }
                self.checking = false
                self.lastCheck["answer"] = answer.rawValue
                switch answer {
                case .review:
                    self.review(firstId: entries[0].id)
                    completion(false)
                case .cancel: completion(false)
                case .discard: completion(true)
                }
            }
        }
    }

    /// The page's unsaved entries, or nil after a timeout or error (`outcome`: empty | entries | timeout | error | no-page).
    private func unsavedEntries(_ completion: @escaping ([UnsavedAlertText.Entry]?, String) -> Void) {
        guard let controller = windowController, controller.isPageLoaded, let webView = controller.webView else { completion(nil, "no-page"); return }
        var done = false
        Self.after(Self.unsavedTimeout) {
            guard !done else { return }
            done = true
            completion(nil, "timeout")
        }
        let script = """
        const app = window.__hsApp;
        const f = app && app.unsavedChanges;
        if (typeof f !== 'function') return [];
        const list = await f.call(app);
        return Array.isArray(list) ? list.slice(0, 200) : [];
        """
        webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
            guard !done else { return }
            done = true
            switch result {
            case .success(let value):
                let entries = UnsavedAlertText.entries(from: value)
                completion(entries, entries.isEmpty ? "empty" : "entries")
            case .failure: completion(nil, "error")
            }
        }
    }

    /// Review…: the window comes forward and the first unsaved editor is focused (`__hsStudio.dirty.focus(id)`).
    private func review(firstId: String) {
        guard let controller = windowController else { return }
        controller.showWindow(nil)
        controller.window?.makeKeyAndOrderFront(nil)
        if !DevHarness.isEnabled { NSApp.activate(ignoringOtherApps: true) }
        controller.webView?.callAsyncJavaScript(
            "const d = window.__hsStudio && window.__hsStudio.dirty; return !!(d && typeof d.focus === 'function' && d.focus(id));",
            arguments: ["id": firstId], in: nil, in: .page) { _ in }
    }

    // MARK: - Dev harness

    func lifetimeSnapshot() -> [String: Any] {
        let s = settings
        var pidAlive: Any = NSNull()
        if let pid = lastReleasedPid { pidAlive = kill(pid, 0) == 0 }
        return [
            "onClose": s.onClose, "effective": effectiveOnClose, "menubarPending": false,
            "windowOpen": windowOpen, "webViewLoaded": windowController?.isPageLoaded ?? false, "pageAlive": pageAlive,
            "activationPolicy": NSApp.activationPolicy() == .regular ? "regular" : (NSApp.activationPolicy() == .accessory ? "accessory" : "prohibited"),
            "statusItem": StatusItemController.shared.isReal ? "real" : "model", "statusItemShown": StatusItemController.shared.shown,
            "hotkey": HotkeyService.shared.isReal ? "real" : "simulated", "rssMB": Self.residentMB(), "footprintMB": Self.footprintMB(),
            "pageBuilds": pageBuilds, "pageReleases": pageReleases, "releasedWebContentAlive": pidAlive,
            "idleReleaseScheduled": idleReleaseScheduled, "idleReleaseSeconds": idleReleaseSeconds,
            "quickAskVisible": QuickAskController.shared.visible,
            "terminatesAfterLastWindowClosed": terminatesAfterLastWindowClosed, "lastUnsavedCheck": lastCheck,
        ]
    }

    /// Physical footprint (dirty memory, what Activity Monitor calls Memory), in MB; -1 when unknown.
    static func footprintMB() -> Int {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
        }
        return kr == KERN_SUCCESS ? Int(info.phys_footprint / 1_048_576) : -1
    }

    static func residentMB() -> Int {
        var info = mach_task_basic_info()
        var count = mach_msg_type_number_t(MemoryLayout<mach_task_basic_info>.size / MemoryLayout<natural_t>.size)
        let kr = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(MACH_TASK_BASIC_INFO), $0, &count) }
        }
        return kr == KERN_SUCCESS ? Int(info.resident_size / 1_048_576) : -1
    }
}

// MARK: - Alert presenters

enum UnsavedAnswer: String { case review, cancel, discard }

protocol AlertPresenter {
    func present(_ content: UnsavedAlertText.Content, entries: [UnsavedAlertText.Entry], action: String, window: NSWindow?,
                 completion: @escaping (UnsavedAnswer) -> Void)
}

/// Dev builds: no real alert ever blocks an automated run. The alert is recorded (`alertlast`, `alertshot`) and answered
/// from the harness queue (`alertqueue review|cancel|discard`); with nothing queued the answer is Cancel.
final class DevAlertPresenter: AlertPresenter {
    func present(_ content: UnsavedAlertText.Content, entries: [UnsavedAlertText.Entry], action: String, window: NSWindow?,
                 completion: @escaping (UnsavedAnswer) -> Void) {
        let answer = DevHarness.takeAlertAnswer().flatMap(UnsavedAnswer.init(rawValue:)) ?? .cancel
        DevHarness.recordAlert([
            "kind": "unsaved", "action": action, "title": content.title, "informative": content.informative,
            "items": entries.map { ["id": $0.id, "where": $0.place, "label": $0.label] }, "buttons": content.buttons,
            "answer": answer.rawValue,
        ])
        Log.info("unsaved-changes alert (\(entries.count) items) answered \(answer.rawValue) (dev harness)")
        completion(answer)   // at once: no main-queue hop while a quit waits in the modal-panel run-loop mode
    }
}

/// Release builds: a window-modal `NSAlert` sheet. Review… is the default (Return), Cancel answers Esc, and the
/// destructive button is marked so. Never used in dev builds (static check S16).
final class ReleaseAlertPresenter: AlertPresenter {
    func present(_ content: UnsavedAlertText.Content, entries: [UnsavedAlertText.Entry], action: String, window: NSWindow?,
                 completion: @escaping (UnsavedAnswer) -> Void) {
        guard !DevHarness.isEnabled else { completion(.cancel); return }
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = content.title
        alert.informativeText = content.informative
        for title in content.buttons { alert.addButton(withTitle: title) }
        alert.buttons[1].keyEquivalent = "\u{1b}"
        alert.buttons[2].keyEquivalent = ""
        alert.buttons[2].hasDestructiveAction = true
        let done: (NSApplication.ModalResponse) -> Void = { response in
            switch response {
            case .alertFirstButtonReturn: completion(.review)
            case .alertThirdButtonReturn: completion(.discard)
            default: completion(.cancel)
            }
        }
        if let window, window.isVisible { alert.beginSheetModal(for: window, completionHandler: done) }
        else { done(alert.runModal()) }
    }
}
