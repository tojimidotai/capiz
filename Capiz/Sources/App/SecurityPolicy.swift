import AppKit

// Capiz (security round): the AppKit side of the security policy (user gestures, confirm sheets, browser
// opens). The pure decisions are in SecurityRules.swift. See analysis/security/THREAT-MODEL.md for the layers.

/// Capiz (sec-web-3 / sec-web-4): when the user last pressed a mouse button or a key in one of Capiz's own
/// windows. A local event monitor (no Input Monitoring permission: it sees only events AppKit delivers to this app).
/// Used where an action must follow a real user gesture: microphone capture, opening a browser link without a sheet,
/// GPT-Live peer connections. Page script cannot fake it (synthetic DOM events never reach AppKit).
///
/// Security round 4 (sec-fix4, rck3-6): `shell.openPath` and `shell.reveal` need more than a recent gesture: each
/// activation (a mouse button released, a key pressed, a native menu item chosen) allows exactly one of them, within
/// `seconds` of it (`takeActivation`). Page script holding the bridge therefore can't test paths in the background, and
/// even right after a click it gets one try, not a burst.
///
/// Security round 5 (sec-fix5, rck4-3): only real activations count: a mouse button released in a Capiz window, Return /
/// keypad Enter / Space on a focused control (`ActivationRule.keyActivates`: no auto-repeat, no Command/Control/Option, and
/// not while a text field or editable area has focus), and a chosen native menu item (`NSMenu.didSendActionNotification`,
/// which also covers keyboard shortcuts; context menus mark it too). Typing in the composer, held keys, arrows, Tab and
/// Escape are still user input for `recent` (microphone, links) but are no longer activations.
///
/// Security round 6 (sec-fix6, rck5-6), stated exactly: a key counts whenever no text field or editable area has focus,
/// not only when a button has it. Native code sees only that WebKit's view is first responder and whether it has an input
/// context (an editable element focused); it can't tell a focused button from nothing focused (the page body). So a Space
/// pressed to scroll the chat with nothing focused is one activation too. That adds nothing for page script: it can move
/// focus to a button of its own whenever it likes and wait for the same key. Like "any mouse release counts", this is an
/// accepted limit (THREAT-MODEL §5.4, §8).
enum UserIntent {
    private static var lastInput: TimeInterval = -1_000_000
    private static var lastActivation: TimeInterval = -1_000_000
    private static var lastTaken: TimeInterval = -2_000_000
    private static var monitor: Any?
    private static var menuObserver: NSObjectProtocol?
    private static let lock = NSLock()
    /// The window shows the startup opening: the page can't be seen, so clicks and keys there say nothing about it and
    /// count for nothing (AppDelegate sets it). Menu commands are chosen by name and count as always.
    static var isCovered: (NSWindow) -> Bool = { _ in false }

    static func install() {
        guard monitor == nil else { return }
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp, .rightMouseDown, .otherMouseDown, .otherMouseUp, .keyDown]) { event in
            if let window = event.window, !UserIntent.isCovered(window) {
                switch event.type {
                case .leftMouseUp, .otherMouseUp: UserIntent.markNow()
                case .keyDown:
                    let modifiers = event.modifierFlags.intersection([.command, .control, .option])
                    if ActivationRule.keyActivates(keyCode: event.keyCode, isRepeat: event.isARepeat,
                                                   commandControlOrOption: !modifiers.isEmpty,
                                                   textInputFocused: UserIntent.textInputFocused(in: window)) {
                        UserIntent.markNow()
                    } else {
                        UserIntent.markInput()
                    }
                default: UserIntent.markInput()
                }
            }
            return event
        }
        // A native menu item chosen (with the mouse or its keyboard shortcut) is an activation.
        menuObserver = NotificationCenter.default.addObserver(forName: NSMenu.didSendActionNotification, object: nil, queue: .main) { _ in
            UserIntent.markNow()
        }
    }

    /// A gesture that also counts as one activation (mouse button released, key pressed, menu item chosen; the dev
    /// harness's `usergesture`).
    static func markNow() {
        lock.lock()
        lastInput = ProcessInfo.processInfo.systemUptime
        lastActivation = lastInput
        lock.unlock()
    }

    /// A gesture that is not an activation of its own (a mouse button pressed: its release follows).
    private static func markInput() {
        lock.lock(); lastInput = ProcessInfo.processInfo.systemUptime; lock.unlock()
    }

    /// True when the user clicked or typed in a Capiz window within the last `seconds`.
    static func recent(_ seconds: TimeInterval) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return ProcessInfo.processInfo.systemUptime - lastInput <= seconds
    }

    /// sec-fix5 (rck4-3): true when the focused element takes typing (a text field, text area or editable area in the
    /// page, a native text field): WebKit's view gives an input context only while an editable element has focus.
    static func textInputFocused(in window: NSWindow?) -> Bool {
        guard let responder = window?.firstResponder as? NSView else { return false }
        return responder.inputContext != nil
    }

    /// Whether an activation within the last `seconds` is still untaken (a read for the dev harness; takes nothing).
    static func hasActivation(_ seconds: TimeInterval) -> Bool {
        lock.lock(); defer { lock.unlock() }
        let now = ProcessInfo.processInfo.systemUptime
        return now - lastActivation <= seconds && now >= lastActivation && lastActivation > lastTaken
    }

    /// sec-fix4 (rck3-6): true, once, for an activation within the last `seconds` that no earlier call took.
    static func takeActivation(_ seconds: TimeInterval) -> Bool {
        lock.lock(); defer { lock.unlock() }
        return ActivationRule.take(now: ProcessInfo.processInfo.systemUptime, lastActivation: lastActivation,
                                   lastTaken: &lastTaken, within: seconds)
    }
}

/// Capiz (security round): a native yes/no sheet whose default button is the safe one. Dev builds never show
/// a sheet: the dev harness answers it (`confirmanswer`, default No) and records it (`confirmlast`).
enum ConfirmPrompt {
    static func ask(window: NSWindow?, title: String, message: String, confirmTitle: String, kind: String,
                    completion: @escaping (Bool) -> Void) {
        if DevHarness.isEnabled {
            let answer = DevHarness.takeConfirmAnswer() ?? false
            DevHarness.recordConfirm(kind: kind, title: title, message: message, answer: answer)
            Log.info("confirm \(kind) answered \(answer ? "yes" : "no") (dev harness)")
            DispatchQueue.main.async { completion(answer) }
            return
        }
        let alert = NSAlert()
        alert.alertStyle = .warning
        alert.messageText = title
        alert.informativeText = message
        let cancel = alert.addButton(withTitle: "Cancel")
        cancel.keyEquivalent = "\r"
        let confirm = alert.addButton(withTitle: confirmTitle)
        confirm.keyEquivalent = ""
        let done: (NSApplication.ModalResponse) -> Void = { completion($0 == .alertSecondButtonReturn) }
        if let window, window.isVisible { alert.beginSheetModal(for: window, completionHandler: done) }
        else { done(alert.runModal()) }
    }
}

/// Security round 3 (sec-fix3, rck2-2): the blocked-attempt counts and the latest events, drawn by native code only.
/// Page script can't read SecurityLog any more (they told it, for example, whether a path it probed exists); Settings'
/// "Show blocked attempts…" button asks for this sheet, and the page learns only that it was shown. Dev builds record
/// the text for the harness (`confirmlast`, kind `security-log`) instead of showing a sheet.
enum SecurityLogSheet {
    static func text(_ snapshot: [String: Any] = SecurityLog.snapshot()) -> String {
        let total = snapshot["total"] as? Int ?? 0
        guard total > 0 else { return "Nothing was blocked since Capiz started." }
        var lines = ["Blocked or checked since Capiz started: \(total)"]
        let counters = (snapshot["counters"] as? [String: Int] ?? [:]).sorted { $0.value == $1.value ? $0.key < $1.key : $0.value > $1.value }
        lines.append(counters.map { "\($0.key) \($0.value)" }.joined(separator: " · "))
        lines.append("")
        lines.append("Latest:")
        let recent = (snapshot["recent"] as? [[String: Any]] ?? []).suffix(12).reversed()
        for entry in recent {
            let at = (entry["at"] as? String ?? "").dropFirst(11).prefix(8)
            lines.append("\(at)  \(entry["kind"] as? String ?? "?"): \(entry["detail"] as? String ?? "")")
        }
        lines.append("")
        lines.append("Every event is also written to Capiz's log.")
        return lines.joined(separator: "\n")
    }

    static func show(window: NSWindow?) {
        let title = "Blocked attempts"
        let message = text()
        if DevHarness.isEnabled {
            DevHarness.recordConfirm(kind: "security-log", title: title, message: message, answer: true)
            Log.info("security log sheet (dev harness, not shown)")
            return
        }
        let alert = NSAlert()
        alert.alertStyle = .informational
        alert.messageText = title
        alert.informativeText = "Requests and opens Capiz refused or asked about. Details never include page text, queries or keys."
        let scroll = NSScrollView(frame: NSRect(x: 0, y: 0, width: 520, height: 220))
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        let view = NSTextView(frame: scroll.bounds)
        view.isEditable = false
        view.isSelectable = true
        view.font = NSFont.monospacedSystemFont(ofSize: 11, weight: .regular)
        view.string = message
        view.autoresizingMask = [.width]
        scroll.documentView = view
        alert.accessoryView = scroll
        alert.addButton(withTitle: "OK")
        if let window, window.isVisible { alert.beginSheetModal(for: window, completionHandler: nil) } else { alert.runModal() }
    }
}

/// Capiz (sec-web-3): hands a URL to the default browser after the policy above. Dev builds never open the
/// user's browser (they record the decision for the harness, `externallast`, and answer as if opened).
enum ExternalOpener {
    /// How long the DNS lookup in front of an open may take before Capiz asks instead (rck-2).
    static let lookupTimeout: TimeInterval = 3

    /// `quiet`: from a temporary chat, of which nothing may be written down. The log says what happened, and not to which address.
    static func open(_ url: URL, via: String, window: NSWindow?, quiet: Bool = false, completion: @escaping (Bool, String?) -> Void) {
        let target = quiet ? "an address" : SecurityLog.target(url), verdict = ExternalOpenPolicy.evaluate(url)
        guard verdict == .open, url.scheme?.lowercased() != "mailto", let host = url.host, !host.isEmpty else {
            decide(verdict, url: url, target: target, via: via, window: window, gesture: UserIntent.recent(10), completion: completion)
            return
        }
        // Security round 2 (rck-2): a public-looking name may resolve to this Mac, the LAN or the tailnet. Resolve it off
        // the main thread first; the gesture counts from the click, not from when the lookup returns.
        let gesture = UserIntent.recent(10)
        resolve(host) { lookup in
            let next = ExternalOpenPolicy.afterLookup(url: url, lookup)
            if lookup != .publicOnly {
                SecurityLog.note("external", "lookup \(via) \(target): \(lookup == .failed ? "no answer" : "not public")")
                if ReadOnlyGuard.checkExternalLookup(url, publicOnly: false, via: via) != nil {
                    completion(false, "Read-only live test: this link's name points to a local address or could not be checked, so it isn't opened.")
                    return
                }
            }
            decide(next, url: url, target: target, via: via, window: window, gesture: gesture, completion: completion)
        }
    }

    /// sec-fix4 (rck3-4): a link native Capiz code opens itself (the Help menu's docs link). Only Capiz's own fixed
    /// addresses (`ExternalOpenPolicy.firstPartyURLs`); dev builds record it like every other open.
    static func openStudioLink(_ url: URL, via: String) {
        guard ExternalOpenPolicy.isFirstPartyLink(url) else {
            SecurityLog.note("external", "refused \(via) \(SecurityLog.target(url)): not one of Capiz's own links")
            return
        }
        launch(url, target: SecurityLog.target(url), via: via, asked: false)
    }

    /// The lookup with a time limit; the answer comes on the main thread, once.
    private static func resolve(_ host: String, completion: @escaping (AddressClass.Lookup) -> Void) {
        if let fake = DevHarness.fakeLookup(host) {
            DispatchQueue.main.async { completion(fake) }
            return
        }
        let lock = NSLock()
        var answered = false
        let finish: (AddressClass.Lookup) -> Void = { result in
            lock.lock()
            let first = !answered
            answered = true
            lock.unlock()
            if first { DispatchQueue.main.async { completion(result) } }
        }
        DispatchQueue.global(qos: .userInitiated).async { finish(AddressClass.lookup(host: host)) }
        DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + lookupTimeout) { finish(.failed) }
    }

    private static func decide(_ verdict: ExternalOpenPolicy.Verdict, url: URL, target: String, via: String, window: NSWindow?, gesture: Bool,
                               completion: @escaping (Bool, String?) -> Void) {
        let shown = String(url.absoluteString.prefix(600))
        switch verdict {
        case .refuse(let reason):
            SecurityLog.note("external", "refused \(via) \(target): \(reason)")
            completion(false, reason)
        case .confirm(let reason):
            SecurityLog.note("external", "asking \(via) \(target)")
            ConfirmPrompt.ask(window: window, title: "Open this link in your browser?",
                              message: "\(reason)\n\n\(shown)", confirmTitle: "Open in Browser", kind: "external") { yes in
                if yes { launch(url, target: target, via: via, asked: true) } else { SecurityLog.note("external", "declined \(via) \(target)") }
                completion(yes, yes ? nil : "Not opened.")
            }
        case .open:
            if gesture {
                launch(url, target: target, via: via, asked: false)
                completion(true, nil)
                return
            }
            // No click or key press just before: something other than the user asked. Ask instead.
            SecurityLog.note("external", "asking (no recent user gesture) \(via) \(target)")
            ConfirmPrompt.ask(window: window, title: "Open this link in your browser?",
                              message: "Capiz was asked to open a link without a click.\n\n\(shown)",
                              confirmTitle: "Open in Browser", kind: "external") { yes in
                if yes { launch(url, target: target, via: via, asked: true) }
                completion(yes, yes ? nil : "Not opened.")
            }
        }
    }

    private static func launch(_ url: URL, target: String, via: String, asked: Bool) {
        if DevHarness.isEnabled {
            DevHarness.recordExternal(url: url, via: via, asked: asked)
            Log.info("external open (dev, not opened) \(via) \(target)")
            return
        }
        NSWorkspace.shared.open(url)
    }
}

