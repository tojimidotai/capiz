import AppKit
import UserNotifications

/// Capiz (Stage 3, N1; EXTRAS §E4.4-E4.5): the `notify` contract, moved out of NativeBridge.
///
/// Order for every notice: kind → settings switch, mute, focus rule and rate limits (`NotifyGate`) → text (`NotifyText`,
/// or the strict approval text of the security round) → dev builds record it, release builds post it with category
/// `hs.<kind>`, the thread id of today's contract and `NotifyRoute`'s userInfo.
///
/// - Release builds ask macOS for **provisional** authorization on the first notice (quiet delivery to Notification
///   Center, no prompt). Banners need `notify.request` (the Settings button: a real click first) or the user's choice in
///   Notification Center. Never time-sensitive or critical.
/// - Dev builds never touch `UNUserNotificationCenter` (no registration, no permission, no post): they record the
///   decision and keep a short in-memory list of "delivered" notices so `notify.clear` can be checked.
/// - No banner actions besides the default click (no Approve/Deny, no inline reply: T-NT-5).
final class Notifier {
    static let shared = Notifier()

    weak var windowController: MainWindowController?
    /// The current settings (AppLifetime owns the record).
    var settings: () -> ExtrasSettings = { ExtrasSettings() }
    /// Called on the main thread when macOS' authorization changed (→ command `extras-changed`).
    var onAuthorizationChange: (() -> Void)?

    private(set) var gate = NotifyGate()
    private(set) var authorization = DevHarness.isEnabled ? "dev" : "not-determined"
    private var provisionalAsked = false
    private var categoriesSet = false
    /// Dev builds: what would be in Notification Center now (identifier and routing only, never text; ≤ 50).
    private var devDelivered: [(identifier: String, sessionId: String?, page: String?)] = []

    static let categoryKinds = ["reply", "quickask", "prompt", "approval", "results", "kanban", "system"]

    // MARK: - notify

    /// One `notify` call from the page. `approval` = the security round's strict notice (`kind: "approval"`): its title
    /// and body keep the strict marks (NativeBridge.noticeText), then secrets out and the caps (M1); the preview modes still apply.
    func notify(body: [String: Any], title: String, text: String, identifier: String?, route: [String: Any], approval: Bool) {
        let devLog = DevHarness.isEnabled
        let kind = approval ? "approval" : NotifyText.kind(body["kind"], hasSession: route["sessionId"] != nil)
        let settings = self.settings()
        var shown: NotifyText.Output
        if approval {
            let strict = NativeBridge.noticeText(title: title, body: text, approval: true)
            // s3-native1-fix M1: the strict marks stay; secrets out and the 64/140 caps on top (EXTRAS T-NT-1).
            shown = NotifyText.approvalNotice(strictTitle: strict.title, strictBody: strict.body)
            // Dev builds keep the shown text of an approval notice in memory for the harness (`notifylast`), also when
            // the notice is suppressed (never written to a log).
            if devLog { DevHarness.recordApprovalNotice(title: shown.title, body: shown.body) }
            if settings.preview == "none" { shown = NotifyText.compose(kind: kind, title: "", body: "", preview: "none") }
            else if settings.preview == "chat" { shown.body = NotifyText.placeholder(kind: kind) }
        } else {
            shown = NotifyText.compose(kind: kind, title: title, subtitle: body["subtitle"] as? String ?? "", body: text,
                                       preview: settings.preview)
        }
        var thread = (route["sessionId"] as? String) ?? (route["page"] as? String).map { "page-\($0)" }
        // Each session of "Code" is a conversation of its own, although they share one page.
        if thread == "page-code", let session = (route["params"] as? [String: Any])?["session"] as? String { thread = "page-code-\(session)" }
        let focused = DevHarness.notifyFocusOverride ?? (NSApp.isActive && windowController?.window?.isKeyWindow == true)
        let result = gate.decide(kind: kind, thread: thread, identifier: identifier, title: shown.title, body: shown.body,
                                 kindEnabled: settings.kindEnabled(kind), mutedUntil: settings.mutedUntil, focused: focused,
                                 soundOn: settings.sound, redactions: shown.redactions)
        if result.decision == .summary {
            shown = NotifyText.Output(title: NotifyGate.summaryTitle, subtitle: "", body: NotifyGate.summaryBody, redactions: 0)
        }
        let target = NativeBridge.notifyTargetLabel(route)
        guard result.delivers, let postId = result.identifier else {
            if devLog { Log.info("notify \(kind) \(result.decision.rawValue)\(target)") }
            if devLog { DevHarness.recordNotify(userInfo: route, identifier: identifier, kind: kind, decision: result.decision.rawValue) }
            return
        }
        let userInfo = result.decision == .summary ? [:] : route
        // Dev builds record the call and never ask macOS for permission or post a banner. The routing part is kept for
        // the harness (`notifylast`, `notifyclick last`), which replays the click path with it.
        if devLog {
            DevHarness.recordNotify(userInfo: userInfo, identifier: postId, kind: kind, decision: result.decision.rawValue)
            devDelivered.removeAll { $0.identifier == postId }
            devDelivered.append((postId, userInfo["sessionId"] as? String, userInfo["page"] as? String))
            if devDelivered.count > 50 { devDelivered.removeFirst(devDelivered.count - 50) }
            Log.info("notify \(kind) \(result.decision.rawValue) recorded (dev, not posted)\(target)")
            return
        }
        post(shown: shown, kind: kind, identifier: postId, userInfo: userInfo, thread: result.decision == .summary ? NotifyGate.summaryId : thread,
             sound: result.sound, interruption: result.interruption)
    }

    private func post(shown: NotifyText.Output, kind: String, identifier: String, userInfo: [String: Any], thread: String?,
                      sound: Bool, interruption: String) {
        guard !DevHarness.isEnabled else { return }
        let center = UNUserNotificationCenter.current()
        registerCategories(center)
        let deliver = {
            // S7: title, subtitle and body come only from NotifyText (or the strict approval text it carries).
            let content = NativeBridge.notificationContent(shownTitle: shown.title, shownSubtitle: shown.subtitle, shownBody: shown.body)
            content.sound = sound ? .default : nil
            content.categoryIdentifier = "hs.\(kind)"
            content.interruptionLevel = interruption == "passive" ? .passive : .active
            // Clicking the notification opens its target (AppDelegate → command 'open-page' or 'open-session').
            if !userInfo.isEmpty { content.userInfo = userInfo }
            if let thread { content.threadIdentifier = thread }
            center.add(UNNotificationRequest(identifier: identifier, content: content, trigger: nil)) { error in
                if let error = error as NSError? { Log.error("notify failed: \(error.domain) \(error.code)") }
            }
        }
        // Provisional first: quiet delivery to Notification Center, no prompt (asked once per launch).
        if provisionalAsked { center.getNotificationSettings { s in if [.authorized, .provisional].contains(s.authorizationStatus) { deliver() } }; return }
        provisionalAsked = true
        center.requestAuthorization(options: [.provisional, .alert, .sound]) { [weak self] granted, _ in
            DispatchQueue.main.async { self?.refreshAuthorization() }
            if granted { deliver() }
        }
    }

    private func registerCategories(_ center: UNUserNotificationCenter) {
        guard !DevHarness.isEnabled, !categoriesSet else { return }
        categoriesSet = true
        let categories = Self.categoryKinds.map { kind in
            UNNotificationCategory(identifier: "hs.\(kind)", actions: [], intentIdentifiers: [],
                                   hiddenPreviewsBodyPlaceholder: NotifyText.placeholder(kind: kind), options: [])
        }
        center.setNotificationCategories(Set(categories))
    }

    // MARK: - notify.clear / status / request / openSystemSettings

    /// `notify.clear {ids?, sessionId?, page?}` → number removed from Notification Center (delivered notices whose
    /// identifier is listed or whose userInfo names that chat or page).
    func clear(ids: [String], sessionId: String?, page: String?, completion: @escaping (Int) -> Void) {
        let idSet = Set(ids)
        gate.forget(idSet)
        func matches(_ id: String, _ session: String?, _ pageId: String?) -> Bool {
            idSet.contains(id) || (sessionId != nil && session == sessionId) || (page != nil && pageId == page)
        }
        if DevHarness.isEnabled {
            let before = devDelivered.count
            devDelivered.removeAll { matches($0.identifier, $0.sessionId, $0.page) }
            let removed = before - devDelivered.count
            Log.info("notify.clear removed \(removed) (dev)")
            completion(removed)
            return
        }
        let center = UNUserNotificationCenter.current()
        center.getDeliveredNotifications { delivered in
            let hits = delivered.filter { note in
                let info = note.request.content.userInfo
                return matches(note.request.identifier, info["sessionId"] as? String, info["page"] as? String)
            }.map { $0.request.identifier }
            if !hits.isEmpty { center.removeDeliveredNotifications(withIdentifiers: hits) }
            DispatchQueue.main.async { completion(hits.count) }
        }
    }

    func statusShape(_ settings: UNNotificationSettings?) -> [String: Any] {
        guard let settings else { return ["authorization": authorization, "banners": false, "sound": false, "previews": "unknown"] }
        let auth: String
        switch settings.authorizationStatus {
        case .authorized: auth = "authorized"
        case .provisional: auth = "provisional"
        case .denied: auth = "denied"
        default: auth = "not-determined"
        }
        let previews: String
        switch settings.showPreviewsSetting {
        case .always: previews = "always"
        case .whenAuthenticated: previews = "when-unlocked"
        case .never: previews = "never"
        @unknown default: previews = "unknown"
        }
        return ["authorization": auth, "banners": settings.alertSetting == .enabled && auth == "authorized",
                "sound": settings.soundSetting == .enabled, "previews": previews]
    }

    /// `notify.status` → `{authorization, banners, sound, previews}` (`dev` in dev builds).
    func status(_ completion: @escaping ([String: Any]) -> Void) {
        if DevHarness.isEnabled { completion(statusShape(nil)); return }
        UNUserNotificationCenter.current().getNotificationSettings { [weak self] settings in
            DispatchQueue.main.async {
                guard let self else { return }
                let shape = self.statusShape(settings)
                self.authorization = shape["authorization"] as? String ?? self.authorization
                completion(shape)
            }
        }
    }

    /// `notify.request`: the macOS prompt for banners and sounds (Settings' "Show banners…" button only; the bridge
    /// checks for a real click first). Answers like `notify.status`.
    func request(_ completion: @escaping ([String: Any]) -> Void) {
        if DevHarness.isEnabled {
            DevHarness.recordConfirm(kind: "notify-request", title: "Allow notifications from Capiz?", message: "(macOS prompt; dev builds never ask)", answer: false)
            completion(statusShape(nil))
            return
        }
        provisionalAsked = true
        UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.refreshAuthorization(); self?.status(completion) }
        }
    }

    /// `notify.openSystemSettings`: System Settings › Notifications › Capiz (dev builds record it).
    func openSystemSettings() -> Bool {
        let bundle = Bundle.main.bundleIdentifier ?? "app.capiz.mac"
        guard let url = URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=\(bundle)") else { return false }
        if DevHarness.isEnabled {
            DevHarness.recordExternal(url: url, via: "notify.openSystemSettings", asked: false)
            Log.info("notify.openSystemSettings (dev, not opened)")
            return true
        }
        return NSWorkspace.shared.open(url)
    }

    /// Re-reads macOS' authorization (on `applicationDidBecomeActive` and after a request); calls
    /// `onAuthorizationChange` when it changed. Dev builds: nothing to read.
    func refreshAuthorization() {
        guard !DevHarness.isEnabled else { return }
        let before = authorization
        status { [weak self] shape in
            guard let self, let now = shape["authorization"] as? String, now != before else { return }
            Log.info("notification authorization: \(now)")
            self.onAuthorizationChange?()
        }
    }

    /// Dev harness: gate counters and the last 20 decisions (never text); `reset` starts a fresh gate.
    func stats(reset: Bool = false) -> [String: Any] {
        if reset { gate = NotifyGate() }
        var out = gate.stats()
        out["authorization"] = authorization
        out["delivered"] = devDelivered.count
        out["focusOverride"] = DevHarness.notifyFocusOverride.map { $0 ? "key" : "away" } ?? "auto"
        return out
    }
}
