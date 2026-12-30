import AppKit
import WebKit

/// Development-only automation, enabled with CAPIZ_DEV=1.
///
/// Reads JSON commands from `<data>/.devharness/inbox/*.json` and writes results to
/// `<data>/.devharness/outbox/<id>.json`. Commands:
///   {"id":"x","action":"eval","script":"…"}          → evaluates JS (async-function body; `return` a value)
///   {"id":"x","action":"snapshot","path":"/abs.png"}  → WKWebView snapshot of the window content
///   {"id":"x","action":"resize","width":1280,"height":820}
///   {"id":"x","action":"reload"}
///   {"id":"x","action":"command","name":"new-chat"}   → runs a UI command
///   {"id":"x","action":"menuselect","item":"rename"}  → the next `menu.popup` (within 60 s) is answered with that
///                                                        item id without showing the menu ("" clears)
///   {"id":"x","action":"menulast"}                    → the last `menu.popup` seen: {ids, enabled, chosen, auto, checked, headers}
/// Capiz (Stage 2):
///   {"id":"x","action":"frame","x":0,"y":0,"width":1280,"height":820}
///                                                     → window frame; x/y = top-left corner, measured from the
///                                                        top-left of the main screen's visible area (tiling)
///   {"id":"x","action":"readonly"}                    → read-only guard: {enabled, tier, refused…/passed… counts, recent}
///   {"id":"x","action":"logtail","grep":"readonly","lines":50}
///                                                     → the last matching lines of this instance's app log
///   {"id":"x","action":"savepanel","path":"/abs/file"} → the next save panel (gateway.download, dialog.saveFile)
///                                                        within 60 s saves there without showing ("" clears)
///   {"id":"x","action":"openpanel","paths":["/abs"]}  → the next folder or file panel of "Code" (code.project.add,
///                                                        code.pick) within 60 s answers with these without showing
///                                                        ([] clears)
///   {"id":"x","action":"quit"}                        → answers, then terminates this instance only
///   {"id":"x","action":"menus"}                       → the main menu as data (titles, keys, page ids)
///   {"id":"x","action":"menuinvoke","menu":"Go","item":"Skills"} → runs that menu item's action
///   {"id":"x","action":"menushot","menu":"Go","path":"/abs.png"} → window + that menu (shown as a pop-up) in one PNG
/// Capiz (Stage 2 integration, notify contract; dev builds never post notifications):
///   {"id":"x","action":"notifylast"}                  → the routing part (userInfo) of the last recorded `notify`, and
///                                                        (sec-fix5) the shown title/body of the last approval notice
///   {"id":"x","action":"notifyclick","userInfo":{…}}  → runs the notification-click path with that userInfo
///   {"id":"x","action":"notifyclick","last":true}      (or the last recorded one): sends `open-page` / `open-session`
///                                                        exactly as a click does, without activating the app
/// Security round (dev builds only; never in release, sec-local-2):
///   {"id":"x","action":"confirmanswer","answer":true}  → the next ConfirmPrompt (external link, GPT-Live opt-in) within
///                                                        60 s is answered with that (default: No)
///   {"id":"x","action":"confirmlast"}                  → the last ConfirmPrompt: {kind, title, message, answer}
///   {"id":"x","action":"usergesture"}                  → counts as a click in the window (UserIntent), for checks of
///                                                        gesture-gated paths (microphone, browser opens)
///   {"id":"x","action":"externallast"}                 → the last browser open (dev builds never open the browser)
///   {"id":"x","action":"openlast"}                     → the last shell.openPath / shell.reveal that passed every check
///                                                        (dev builds never hand a file to another app or Finder; sec-fix3)
///   {"id":"x","action":"security"}                     → SecurityLog counters and recent events
///   {"id":"x","action":"keyevent","keyCode":49,"characters":" ","repeat":false,"modifiers":["command"]}
///                                                      → posts a synthetic key press (keyDown + keyUp) into this app's
///                                                        own event queue: it passes UserIntent's local monitor like a
///                                                        real one and then reaches the focused element (sec-fix5,
///                                                        rck4-3). Answers whether an activation is now pending.
///   {"id":"x","action":"keyprobe"}                     → {textInput, firstResponder, activation}: whether the focused
///                                                        element takes typing (UserIntent's rule) and whether an
///                                                        untaken activation is pending
/// Stage 3 (N1, s3-native1; dev builds only):
///   {"id":"x","action":"alertqueue","answer":"review|cancel|discard"} → queues the answer to the next unsaved-changes
///                                                        alert (FIFO ≤ 8, 60 s each); with nothing queued: cancel
///   {"id":"x","action":"alertlast"}                    → the last unsaved-changes alert {kind, action, title, informative,
///                                                        items:[{id, where, label}], buttons, answer}
///   {"id":"x","action":"alertshot","path":"/abs.png"}  → the window with the last alert drawn over it as a sheet (an own
///                                                        drawing; dev builds never create an NSAlert)
///   {"id":"x","action":"quitrequest"}                  → answers, then the ⌘Q path (applicationShouldTerminate)
///   {"id":"x","action":"closewindow"}                  → answers, then closes the window like its close button
///   {"id":"x","action":"lifetime"}                     → {onClose, effective, windowOpen, webViewLoaded, activationPolicy,
///                                                        statusItem, hotkey, rssMB, lastUnsavedCheck}
///   {"id":"x","action":"notifystats","reset":false,"focus":"auto|away|key"}
///                                                      → gate counters + the last 20 decisions (kind, thread, decision,
///                                                        lengths, redactions; never text); focus overrides the focus rule
///   {"id":"x","action":"notifytext","title":…,"subtitle":…,"body":…,"kind":…,"preview":…}
///                                                      → NotifyText's output for test input (approval: the strict text)
///   {"id":"x","action":"appstatus"}                    → the last validated app.status and its counters
/// Stage 3 (N2, s3-native2; dev builds only; never a real hot key, status item or focus change):
///   {"id":"x","action":"hotkey","op":"press|state"}    → press: the hot key handler path (marks a gesture); state:
///                                                        registration, conflict, display, warning, presses, real
///   {"id":"x","action":"hotkey","op":"record","answer":{keyCode,key,modifiers}|"cancel"}
///                                                      → answers the next shortcut recorder (60 s); `recordlast`
///   {"id":"x","action":"quickask","op":"open|close|state|submit|stop|type|key|press|shot", "text":…, "keys":…,
///    "button":…, "path":…}                             → drives the real panel through its own handlers; state never
///                                                        carries text (lengths, phase, agent, flags only)
///   {"id":"x","action":"statusmenu"}                   → the menu bar menu model as data (in menu bar mode after the
///                                                        one gateway check its opening runs)
///   {"id":"x","action":"statusmenushot","path":"/abs.png"} → the menu bar menu drawn (as a pop-up) with the window
///   {"id":"x","action":"statusinvoke","item":"open-session:<id>"} → runs that menu item (marks a gesture)
///   {"id":"x","action":"lifetime","idleSeconds":3}     → also: shorten the menu bar mode idle release (dev)
/// Stage 3 (N3, s3-native3; dev builds only; never ScreenCaptureKit, a picker, TCC, a Quick Look panel or a real drag):
///   {"id":"x","action":"capturefake","path":"/abs.png","kind":"window|display","app":"Safari","inactive":false}
///                                                      → the next capture.start (60 s) uses that picture (paths inside
///                                                        the data folder or HS_DEV_FIXTURES; "" clears); marks a gesture
///                                                        (the click on Screen…); inactive: Capiz counts as not active
///   {"id":"x","action":"capturesheet","op":"add|cancel|retake|undo|crop|hide|state|shot","rect":"x,y,w,h","path":…}
///                                                      → answers the open preview sheet through its own handlers (rects
///                                                        in picture pixels, top-left origin); shot: window + sheet PNG
///   {"id":"x","action":"capturelast"}                  → the last stored capture {id, w, h, bytes, origin, keepUntil, …}
///   {"id":"x","action":"dropfiles","target":{"x":…,"y":…}|{"kind":…,"agent":…,"sessionId":…},"paths":[…]}
///                                                      → the real DropIntake + drop.files path (x/y asks the page's
///                                                        dropTargetAt; kind "quickask" = the panel); marks a gesture
///   {"id":"x","action":"droptext","x":…,"y":…,"text":…|"url":…,"probeNavigation":false}
///                                                      → a synthetic page drag (dragenter/over/drop) at a point; answers
///                                                        whether the page prevented the default; probeNavigation also
///                                                        clicks a web link right after (the drop guard must cancel it)
///   {"id":"x","action":"quicklooklast"}                → the last quicklook.preview that passed (name, root; never shown)
///   {"id":"x","action":"quickask","op":"paste","path":"/abs.png"} → that picture on the dev pasteboard, then the field's ⌘V
///   {"id":"x","action":"dragregion"}                   → where the mouse moves the window: {rows: [[y, from, to, …]], band}
///   {"id":"x","action":"sections","click":"code"}      → what the page said about Agents, Chat, Code (`window.setSections`) and what
///                                                        the title bar shows of it: {show, section, marks, tips, shown, selected,
///                                                        labels, new}; "click" (optional) first presses that segment
/// The startup opening (OpeningOverlay; dev builds only):
///   {"id":"x","action":"opening","op":"state"}         → the running or last opening: {playing, ending, light, time, p0,
///                                                        firstFrameMs, readyMs, endedMs (all since the process started),
///                                                        frames, dropped, worstGpuMs, scale, pixels, toolbarHidden}, the
///                                                        first responder, and the pictures and inputs done so far
///   {"id":"x","action":"opening","op":"shot","path":"/abs.png","at":0.6,"real":false}
///                                                      → the window with the overlay's picture over the page snapshot; real:
///                                                        this window as macOS composited it instead
///   {"id":"x","action":"opening","op":"click|move|scroll","x":600,"y":400,"at":0.6}
///                                                      → synthetic mouse events for this window only (points from its top
///                                                        left corner), in this app's own event queue
///   {"id":"x","action":"opening","op":"key","keyCode":36,"characters":"\r","phase":"down|repeat|up","at":0.6}
///                                                      → without a phase: pressed and released
///   {"id":"x","action":"opening","op":"resize","width":900,"height":640,"at":0.6}
///                                                      → with "at" they run at that second of the picture and the answer
///                                                        comes at once; a request may lie in the inbox before the launch
/// Lets an automated check drive and look at the app without screen-recording permission.
///
/// The whole harness is compiled only into dev builds (`-DHS_DEV`, build/dev/Capiz.app). Release builds get
/// the stub at the end of this file: isEnabled is false and every hook answers nothing.
#if HS_DEV
final class DevHarness {
    private let inbox: URL
    private let outbox: URL
    private weak var windowController: MainWindowController?
    private var timer: Timer?
    private var busy = false
    private var currentToken: UUID?

    static var isEnabled: Bool { ProcessInfo.processInfo.environment["CAPIZ_DEV"] == "1" }

    /// The pasteboard clipboard.* uses: the user's general pasteboard, or in dev builds a private named one, so tests
    /// can assert Copy buttons (clipboard.readText) without reading or overwriting the user's clipboard.
    static var pasteboard: NSPasteboard {
        isEnabled ? NSPasteboard(name: NSPasteboard.Name("app.capiz.dev.clipboard")) : NSPasteboard.general
    }

    // Capiz: context-menu testing without a mouse (main thread only; dev mode only).
    private static var menuAutoSelect: (item: String, until: Date)?
    private static var lastMenu: [String: Any]?

    /// The queued `menuselect` item for the next `menu.popup`, consumed once (nil when none or expired).
    static func takeMenuAutoSelect() -> String? {
        guard isEnabled, let pending = menuAutoSelect else { return nil }
        menuAutoSelect = nil
        return pending.until > Date() ? pending.item : nil
    }

    static func recordMenu(ids: [String], enabled: [String], chosen: String?, auto: Bool,
                           checked: [String] = [], headers: [String] = [], subtitles: [String: String] = [:]) {
        guard isEnabled else { return }
        lastMenu = ["ids": ids, "enabled": enabled, "chosen": chosen ?? NSNull(), "auto": auto,
                    "checked": checked, "headers": headers, "subtitles": subtitles, "at": ISO8601DateFormatter().string(from: Date())]
    }

    // Capiz (notify contract): the last `notify` a dev build recorded instead of posting (main thread).
    private static var lastNotify: [String: Any]?
    /// Stage 3 (N1): the gate's decision for the last notice, delivered or not (kind and decision only).
    private static var lastNotifyDecision: [String: Any]?

    /// Stage 3 (N1): `lastNotify` keeps the last notice that would have been delivered (post, replace, summary), so
    /// `notifyclick last` replays a real one; every decision is kept in `lastNotifyDecision`.
    static func recordNotify(userInfo: [String: Any], identifier: String?, kind: String = "", decision: String = "post") {
        guard isEnabled else { return }
        let at = ISO8601DateFormatter().string(from: Date())
        lastNotifyDecision = ["kind": kind, "decision": decision, "identifier": identifier ?? NSNull(), "at": at]
        guard ["post", "replace", "summary"].contains(decision) else { return }
        lastNotify = ["userInfo": userInfo, "identifier": identifier ?? NSNull(), "kind": kind, "decision": decision, "at": at]
    }

    /// Stage 3 (N1): `notifystats focus away|key` overrides the focus rule (nil = the real window state).
    static var notifyFocusOverride: Bool?

    // Stage 3 (N1): queued answers for the unsaved-changes alert, and the last alert (main thread).
    private static var alertAnswers: [(answer: String, until: Date)] = []
    private static var lastAlert: [String: Any]?

    static func takeAlertAnswer() -> String? {
        guard isEnabled else { return nil }
        alertAnswers.removeAll { $0.until < Date() }
        return alertAnswers.isEmpty ? nil : alertAnswers.removeFirst().answer
    }

    static func recordAlert(_ alert: [String: Any]) {
        guard isEnabled else { return }
        var entry = alert
        entry["at"] = ISO8601DateFormatter().string(from: Date())
        lastAlert = entry
    }

    // Stage 3 (N2): queued answer for the shortcut recorder (a shortcut object or "cancel"), main thread.
    private static var recorderAnswer: (answer: Any, until: Date)?

    static func takeRecorderAnswer() -> Any? {
        guard isEnabled, let pending = recorderAnswer else { return nil }
        recorderAnswer = nil
        return pending.until > Date() ? pending.answer : nil
    }

    // sec-fix5 (strict rule): the title and body an approval notice shows (after StrictText), kept in memory only.
    private static var lastApprovalNotice: [String: Any]?

    static func recordApprovalNotice(title: String, body: String) {
        guard isEnabled else { return }
        lastApprovalNotice = ["title": title, "body": body, "at": ISO8601DateFormatter().string(from: Date())]
    }

    // Capiz (Stage 2): save-panel answers for checks (dev mode only, main thread).
    private static var savePanelAutoPath: (url: URL, until: Date)?

    /// The queued `savepanel` path for the next save panel, consumed once (nil when none or expired).
    static func takeSavePanelAutoPath() -> URL? {
        guard isEnabled, let pending = savePanelAutoPath else { return nil }
        savePanelAutoPath = nil
        return pending.until > Date() ? pending.url : nil
    }

    // The same for the panels of "Code", which open folders and files.
    private static var openPanelPaths: (urls: [URL], until: Date)?

    static func takeOpenPanelPaths() -> [URL]? {
        guard isEnabled, let pending = openPanelPaths else { return nil }
        openPanelPaths = nil
        return pending.until > Date() ? pending.urls : nil
    }

    // Security round: queued answers for ConfirmPrompt, and the last confirm / browser open (main thread).
    private static var confirmAnswer: (answer: Bool, until: Date)?
    private static var lastConfirm: [String: Any]?
    private static var lastExternal: [String: Any]?
    private static var lastOpen: [String: Any]?

    static func takeConfirmAnswer() -> Bool? {
        guard isEnabled, let pending = confirmAnswer else { return nil }
        confirmAnswer = nil
        return pending.until > Date() ? pending.answer : nil
    }

    static func recordConfirm(kind: String, title: String, message: String, answer: Bool) {
        guard isEnabled else { return }
        lastConfirm = ["kind": kind, "title": title, "message": message, "answer": answer, "at": ISO8601DateFormatter().string(from: Date())]
    }

    static func recordExternal(url: URL, via: String, asked: Bool) {
        guard isEnabled else { return }
        lastExternal = ["url": url.absoluteString, "via": via, "asked": asked, "at": ISO8601DateFormatter().string(from: Date())]
    }

    /// sec-fix3: dev builds record a file open or reveal instead of performing it (tests must not launch other apps).
    static func recordOpen(path: String, op: String) {
        guard isEnabled else { return }
        lastOpen = ["path": path, "op": op, "at": ISO8601DateFormatter().string(from: Date())]
    }

    // Stage 3 (N3): the queued screen-capture picture, a simulated inactive app, the last Quick Look request (main thread).
    private static var captureFake: (image: CGImage, kind: String, app: String?, until: Date)?
    private static var captureInactive = false
    private static var lastQuickLook: [String: Any]?

    /// The queued `capturefake` picture for the next capture, consumed once (nil when none or expired).
    static func takeCaptureFake() -> (image: CGImage, kind: String, app: String?)? {
        guard isEnabled, let fake = captureFake else { return nil }
        captureFake = nil
        return fake.until > Date() ? (fake.image, fake.kind, fake.app) : nil
    }

    static func captureSimulatesInactive() -> Bool { isEnabled && captureInactive }

    static func recordQuickLook(_ info: [String: Any]) {
        guard isEnabled else { return }
        var entry = info
        entry["at"] = ISO8601DateFormatter().string(from: Date())
        lastQuickLook = entry
    }

    /// `keyevent` modifiers (N4, W2C-6): nil when the field isn't a list of known names (command, control, option, shift).
    static func keyEventFlags(_ raw: Any?) -> NSEvent.ModifierFlags? {
        guard let raw else { return [] }
        guard let names = raw as? [String], names.count <= 4 else { return nil }
        var flags: NSEvent.ModifierFlags = []
        for name in names {
            switch name {
            case "command": flags.insert(.command)
            case "control": flags.insert(.control)
            case "option": flags.insert(.option)
            case "shift": flags.insert(.shift)
            default: return nil
            }
        }
        return flags
    }

    /// Stage 3 (N3, T-DD-10): a path a dev verb may read: inside this instance's data folder or `HS_DEV_FIXTURES`
    /// (parents resolved; the item itself is not followed, so a symlink stays a symlink for DropIntake to refuse).
    static func allowedFixturePath(_ raw: String) -> URL? {
        guard raw.hasPrefix("/"), raw.count < 1024, let place = DropIntake.realPlace(of: URL(fileURLWithPath: raw).standardizedFileURL.path) else { return nil }
        var roots = [AppPaths.dataDirectory.standardizedFileURL.path]
        if let fixtures = AppPaths.devEnvironment("HS_DEV_FIXTURES") { roots.append(URL(fileURLWithPath: fixtures).standardizedFileURL.path) }
        let resolved = DropIntake.resolvedRoots(roots)
        return resolved.contains(where: { place.hasPrefix($0 + "/") }) ? URL(fileURLWithPath: place) : nil
    }

    /// "x,y,w,h" → a rect (picture pixels), or nil.
    private static func parseRect(_ raw: Any?) -> CGRect? {
        if let list = raw as? [NSNumber], list.count == 4 {
            return CGRect(x: list[0].doubleValue, y: list[1].doubleValue, width: list[2].doubleValue, height: list[3].doubleValue)
        }
        let parts = (raw as? String ?? "").split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
        return parts.count == 4 ? CGRect(x: parts[0], y: parts[1], width: parts[2], height: parts[3]) : nil
    }

    // Security round 2 (rck-2): fake DNS answers for the lookup in front of browser opens, so tests never query DNS.
    private static var fakeLookups: [String: [String]] = [:]
    private static let fakeLookupLock = NSLock()

    static func fakeLookup(_ host: String) -> AddressClass.Lookup? {
        guard isEnabled else { return nil }
        fakeLookupLock.lock(); defer { fakeLookupLock.unlock() }
        guard let addresses = fakeLookups[host.lowercased()] else { return nil }
        return AddressClass.classifyResolved(addresses)
    }

    init(windowController: MainWindowController) {
        self.windowController = windowController
        let root = AppPaths.dataDirectory.appendingPathComponent(".devharness", isDirectory: true)
        inbox = root.appendingPathComponent("inbox", isDirectory: true)
        outbox = root.appendingPathComponent("outbox", isDirectory: true)
        // sec-local-9: private folders (the outbox holds page data and log lines).
        try? FileManager.default.createDirectory(at: inbox, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        try? FileManager.default.createDirectory(at: outbox, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        for dir in [root, inbox, outbox] { chmod(dir.path, 0o700) }
    }

    /// fix3 (recheck2-2): held for the life of a dev instance so App Nap / timer throttling of a hidden or covered
    /// window can't leave harness requests unanswered for minutes (dev builds only; idle system sleep still allowed).
    private var activity: NSObjectProtocol?
    /// fix3: wakes `poll()` as soon as a request lands in the inbox, besides the timer.
    private var inboxWatch: DispatchSourceFileSystemObject?

    func start() {
        Log.info("dev harness enabled at \(inbox.path)")
        activity = ProcessInfo.processInfo.beginActivity(options: [.userInitiatedAllowingIdleSystemSleep, .latencyCritical],
                                                         reason: "Capiz dev harness (CAPIZ_DEV=1)")
        // Common modes: the poll also runs while a menu is tracking or a modal panel's run loop is up.
        let poller = Timer(timeInterval: 0.25, repeats: true) { [weak self] _ in self?.poll() }
        poller.tolerance = 0.05
        RunLoop.main.add(poller, forMode: .common)
        timer = poller
        let fd = open(inbox.path, O_EVTONLY)
        if fd >= 0 {
            let source = DispatchSource.makeFileSystemObjectSource(fileDescriptor: fd, eventMask: [.write, .extend, .rename], queue: .main)
            source.setEventHandler { [weak self] in self?.poll() }
            source.setCancelHandler { close(fd) }
            source.resume()
            inboxWatch = source
        }
        Log.info("dev harness: App Nap off for this instance (activity held), inbox watched")
        // Requests that lay there before the launch, for the startup opening's first frames.
        for _ in 0..<32 where !busy { poll() }
    }

    private func poll() {
        guard !busy else { return }
        let files = ((try? FileManager.default.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil)) ?? [])
            .filter { $0.pathExtension == "json" }
            .sorted { $0.lastPathComponent < $1.lastPathComponent }
        guard let file = files.first else { return }
        defer { try? FileManager.default.removeItem(at: file) }
        guard let data = try? Data(contentsOf: file),
              let command = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let id = command["id"] as? String ?? file.deletingPathExtension().lastPathComponent
        busy = true
        var finished = false
        let token = UUID()
        currentToken = token
        DispatchQueue.main.asyncAfter(deadline: .now() + 20) { [weak self] in
            guard let self, !finished, self.currentToken == token else { return }
            finished = true
            self.busy = false
            let out: [String: Any] = ["id": id, "ok": false, "error": "harness timeout (page not responding)"]
            if let json = try? JSONSerialization.data(withJSONObject: out) {
                try? json.write(to: self.outbox.appendingPathComponent("\(id).json"), options: .atomic)
            }
        }
        run(command) { [weak self] result in
            guard let self, !finished else { return }
            finished = true
            self.busy = false
            var out = result
            out["id"] = id
            if let json = try? JSONSerialization.data(withJSONObject: out, options: [.prettyPrinted, .fragmentsAllowed]) {
                let target = self.outbox.appendingPathComponent("\(id).json")
                try? json.write(to: target, options: .atomic)
                chmod(target.path, 0o600)
            }
        }
    }

    private func run(_ command: [String: Any], completion: @escaping ([String: Any]) -> Void) {
        guard let wc = windowController else { completion(["ok": false, "error": "no window"]); return }
        switch command["action"] as? String ?? "" {
        case "eval":
            let script = command["script"] as? String ?? ""
            guard let webView = wc.webView else { completion(["ok": false, "error": "no page (released in menu bar mode)"]); return }
            webView.callAsyncJavaScript(script, arguments: [:], in: nil, in: .page) { result in
                switch result {
                case .success(let value): completion(["ok": true, "value": Self.jsonSafe(value)])
                case .failure(let error): completion(["ok": false, "error": "\(error)"])
                }
            }
        case "snapshot":
            let path = command["path"] as? String ?? AppPaths.dataDirectory.appendingPathComponent("snapshot.png").path
            let config = WKSnapshotConfiguration()
            config.afterScreenUpdates = true
            guard let webView = wc.webView else { completion(["ok": false, "error": "no page (released in menu bar mode)"]); return }
            webView.takeSnapshot(with: config) { image, error in
                guard let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                      let png = rep.representation(using: .png, properties: [:]) else {
                    completion(["ok": false, "error": error.map { "\($0)" } ?? "snapshot failed"]); return
                }
                do { try png.write(to: URL(fileURLWithPath: path)); completion(["ok": true, "path": path]) }
                catch { completion(["ok": false, "error": "\(error)"]) }
            }
        case "chatwindow":                      // {"chat":"title of the window","path":"/abs.png"}
            let title = command["chat"] as? String ?? "", path = command["path"] as? String ?? AppPaths.dataDirectory.appendingPathComponent("chatwindow.png").path
            guard let web = NSApp.windows.filter({ $0.title == title }).compactMap({ $0.contentView?.subviews.first as? ChatWebView }).first else {
                completion(["ok": false, "error": "no chat window with this title"]); return
            }
            web.window.map(Self.wake)                   // a covered window draws nothing new
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
                web.takeSnapshot(with: nil) { image, error in
                    guard let image else { completion(["ok": false, "error": error.map { "\($0)" } ?? "snapshot failed"]); return }
                    if let error = Self.writePNG(image, to: path) { completion(["ok": false, "error": error]) } else { completion(["ok": true, "path": path]) }
                }
            }
        case "windowshot":
            // Dev only: the page snapshot with the real title bar (traffic lights, toolbar items) drawn
            // over it, on the window's own background colour. Vibrancy and glass are approximated.
            let path = command["path"] as? String ?? AppPaths.dataDirectory.appendingPathComponent("windowshot.png").path
            Self.composeWindow(wc) { composed, info, error in
                guard let composed else { completion(["ok": false, "error": error ?? "snapshot failed"]); return }
                if let error = Self.writePNG(composed, to: path) { completion(["ok": false, "error": error]); return }
                completion(["ok": true, "path": path].merging(info) { $1 })
            }
        case "resize":
            if let window = wc.window {
                let w = command["width"] as? Double ?? 1240, h = command["height"] as? Double ?? 820
                var frame = window.frame
                frame.origin.y += frame.height - h
                frame.size = NSSize(width: w, height: h)
                window.setFrame(frame, display: true, animate: false)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { completion(["ok": true]) }
        case "reload":
            wc.load()
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { completion(["ok": true]) }
        case "command":
            wc.send(command: command["name"] as? String ?? "", payload: command["payload"] as? [String: Any] ?? [:])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { completion(["ok": true]) }
        case "menuselect":
            let item = (command["item"] as? String ?? command["menuId"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            Self.menuAutoSelect = item.isEmpty ? nil : (item, Date().addingTimeInterval(60))
            completion(["ok": true, "queued": item.isEmpty ? NSNull() : item])
        case "menulast":
            completion(["ok": true, "menu": Self.lastMenu ?? NSNull()])
        case "frame":
            // Capiz (Stage 2): place the window (top-left origin) so parallel instances can be tiled.
            guard let window = wc.window, let screen = window.screen ?? NSScreen.main else {
                completion(["ok": false, "error": "no window"]); return
            }
            let area = screen.visibleFrame
            let w = max(window.minSize.width, command["width"] as? Double ?? window.frame.width)
            let h = max(window.minSize.height, command["height"] as? Double ?? window.frame.height)
            let x = area.minX + (command["x"] as? Double ?? 0)
            let y = area.maxY - (command["y"] as? Double ?? 0) - h
            window.setFrame(NSRect(x: x, y: y, width: w, height: h), display: true, animate: false)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                completion(["ok": true, "frame": NSStringFromRect(window.frame)])
            }
        case "readonly":
            completion(["ok": true, "readonly": ReadOnlyGuard.snapshot()])
        case "menus":
            completion(["ok": true, "menus": Self.describeMainMenu()])
        case "menuinvoke":
            // Runs a main-menu item's action, exactly as choosing it does (e.g. Go > Skills sends open-page).
            let menuTitle = command["menu"] as? String ?? "", itemTitle = command["item"] as? String ?? ""
            let menu = NSApp.mainMenu?.items.first(where: { $0.submenu?.title == menuTitle })?.submenu
            menu?.update()      // File's first entry gets its title when the menu opens
            guard let menu, let index = menu.items.firstIndex(where: { $0.title == itemTitle && !$0.isSeparatorItem }) else {
                completion(["ok": false, "error": "no menu item \(menuTitle) > \(itemTitle)"]); return
            }
            menu.performActionForItem(at: index)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { completion(["ok": true]) }
        case "menushot":
            // Dev only: a copy of a main-menu submenu shown over the window, saved with the window as one PNG
            // (the menu window is this process's own, so no screen-recording permission is needed).
            let path = command["path"] as? String ?? AppPaths.dataDirectory.appendingPathComponent("menushot.png").path
            let title = command["menu"] as? String ?? "Go"
            guard let window = wc.window, let source = NSApp.mainMenu?.items.first(where: { $0.submenu?.title == title })?.submenu,
                  let copy = source.copy() as? NSMenu else { completion(["ok": false, "error": "no menu \(title)"]); return }
            let x = command["x"] as? Double ?? 300
            Self.composeWindow(wc) { base, _, error in
                guard let base else { completion(["ok": false, "error": error ?? "snapshot failed"]); return }
                let before = Set(NSApp.windows.map { ObjectIdentifier($0) })
                var result: [String: Any] = ["ok": false, "error": "menu window not found"]
                let timer = Timer(timeInterval: 0.7, repeats: false) { _ in
                    let menus = NSApp.windows.filter { !before.contains(ObjectIdentifier($0)) && $0.isVisible }
                    let composed = NSImage(size: base.size, flipped: false) { rect in
                        base.draw(in: rect)
                        for menuWindow in menus {
                            let origin = NSPoint(x: menuWindow.frame.minX - window.frame.minX, y: menuWindow.frame.minY - window.frame.minY)
                            let target = NSRect(origin: origin, size: menuWindow.frame.size)
                            // The window server's picture of this process's own menu window (no permission
                            // needed for own windows); AppKit's cacheDisplay leaves menu items blank.
                            if let image = Self.windowImage(menuWindow.windowNumber) {
                                NSImage(cgImage: image, size: menuWindow.frame.size).draw(in: target)
                                continue
                            }
                            guard let view = menuWindow.contentView?.superview ?? menuWindow.contentView,
                                  let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
                            view.cacheDisplay(in: view.bounds, to: rep)
                            rep.draw(in: target, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: false, hints: nil)
                        }
                        return true
                    }
                    if !menus.isEmpty {
                        result = Self.writePNG(composed, to: path).map { ["ok": false, "error": $0] } ?? ["ok": true, "path": path, "menuWindows": menus.count]
                    }
                    copy.cancelTracking()
                }
                RunLoop.main.add(timer, forMode: .common)
                guard let webView = wc.webView else { copy.cancelTracking(); completion(["ok": false, "error": "no page"]); return }
                let point = NSPoint(x: x, y: webView.isFlipped ? 10 : webView.bounds.height - 10)
                _ = copy.popUp(positioning: nil, at: point, in: webView)
                completion(result)
            }
        case "logtail":
            let grep = command["grep"] as? String ?? ""
            let count = min(500, max(1, command["lines"] as? Int ?? 50))
            completion(["ok": true, "lines": Self.logTail(grep: grep, count: count)])
        case "savepanel":
            let path = (command["path"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            if path.isEmpty { Self.savePanelAutoPath = nil; completion(["ok": true, "queued": NSNull()]); return }
            let url = URL(fileURLWithPath: path).standardizedFileURL
            var isDir: ObjCBool = false
            let home = AppPaths.hermesHome.standardizedFileURL.path
            guard path.hasPrefix("/"), FileManager.default.fileExists(atPath: url.deletingLastPathComponent().path, isDirectory: &isDir),
                  isDir.boolValue, !(url.path == home || url.path.hasPrefix(home + "/")) else {
                completion(["ok": false, "error": "savepanel needs an absolute path in an existing folder outside the Hermes home"]); return
            }
            Self.savePanelAutoPath = (url, Date().addingTimeInterval(60))
            completion(["ok": true, "queued": url.path])
        case "openpanel":
            let urls = (command["paths"] as? [String] ?? []).map { URL(fileURLWithPath: $0).standardizedFileURL }
            let home = AppPaths.hermesHome.standardizedFileURL.path
            guard urls.allSatisfy({ FileManager.default.fileExists(atPath: $0.path) && !($0.path == home || $0.path.hasPrefix(home + "/")) }) else {
                completion(["ok": false, "error": "openpanel needs absolute paths that exist outside the Hermes home"]); return
            }
            Self.openPanelPaths = urls.isEmpty ? nil : (urls, Date().addingTimeInterval(60))
            completion(["ok": true, "queued": urls.count])
        case "confirmanswer":
            let answer = command["answer"] as? Bool ?? false
            Self.confirmAnswer = (answer, Date().addingTimeInterval(60))
            completion(["ok": true, "queued": answer])
        case "confirmlast":
            completion(["ok": true, "confirm": Self.lastConfirm ?? NSNull()])
        case "usergesture":
            UserIntent.markNow()
            completion(["ok": true])
        case "keyevent":
            // sec-fix5 (rck4-3): only this app's own queue (NSApp.postEvent); nothing system-wide.
            guard let window = wc.window else { completion(["ok": false, "error": "no window"]); return }
            let keyCode = UInt16(clamping: (command["keyCode"] as? NSNumber)?.intValue ?? 49)
            let characters = command["characters"] as? String ?? " "
            let isRepeat = command["repeat"] as? Bool ?? false
            // Stage 3 (N4, W2C-6): an unknown modifier name (e.g. "cmd") is refused instead of being dropped, which used
            // to deliver the key unmodified (⌘N typed "n" into the composer). Nothing is posted on a refusal.
            guard let flags = Self.keyEventFlags(command["modifiers"]) else {
                completion(["ok": false, "error": "unknown modifier: use command, control, option or shift"])
                return
            }
            for type in [NSEvent.EventType.keyDown, .keyUp] {
                if let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags,
                                                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                                context: nil, characters: characters, charactersIgnoringModifiers: characters,
                                                isARepeat: isRepeat && type == .keyDown, keyCode: keyCode) {
                    NSApp.postEvent(event, atStart: false)
                }
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                completion(["ok": true, "activation": UserIntent.hasActivation(10), "textInput": UserIntent.textInputFocused(in: window)])
            }
        case "click":
            // A click at x, y from the window's top left. macOS gives clicks only to a window in front, and dev runs stay behind:
            // this does what it does there. The view gets the keyboard, then the click.
            guard let window = wc.window, let frame = window.contentView?.superview else { completion(["ok": false, "error": "no window"]); return }
            let place = NSPoint(x: (command["x"] as? NSNumber)?.doubleValue ?? 0, y: window.frame.height - ((command["y"] as? NSNumber)?.doubleValue ?? 0))
            guard let view = frame.hitTest(place) else { completion(["ok": false, "error": "nothing there"]); return }
            if view.acceptsFirstResponder { window.makeFirstResponder(view) }
            for (type, deliver) in [(NSEvent.EventType.mouseMoved, view.mouseMoved), (.leftMouseDown, view.mouseDown), (.leftMouseUp, view.mouseUp)] {
                NSEvent.mouseEvent(with: type, location: place, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                   windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1).map(deliver)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { completion(["ok": true, "view": String(describing: type(of: view))]) }
        case "sections":
            let control = wc.sectionControl
            // Not with the mouse: the control would wait for the button to be let go, and nothing else could run.
            if let name = command["click"] as? String {
                guard let index = SectionState.Section.allCases.firstIndex(where: { $0.rawValue == name }), control.window != nil else {
                    completion(["ok": false, "error": "no segment \(name) in the title bar"]); return
                }
                control.selectedSegment = index
                control.sendAction(control.action, to: control.target)
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                let state = wc.sections, all = SectionState.Section.allCases, selected = control.selectedSegment
                func each(_ value: (SectionState.Section) -> String?) -> [String: String] {
                    Dictionary(uniqueKeysWithValues: all.map { ($0.rawValue, value($0) ?? "") })
                }
                completion(["ok": true, "show": state.show, "section": state.section.rawValue, "marks": each { state.marks[$0]?.rawValue },
                            "tips": each { state.tips[$0] }, "shown": control.window != nil, "selected": all.indices.contains(selected) ? all[selected].rawValue : "",
                            "labels": all.indices.map { control.label(forSegment: $0) ?? "" }, "new": state.section.newTitle])
            }
        case "opening":
            openingCommand(command, wc, completion)
        case "dragregion":
            // Where macOS moves the window by the mouse (AppKit's own region, read only; dev builds only), as rows from
            // the window's bottom: [y, x from, x to, x from, x to …].
            let selector = NSSelectorFromString("_lastDragRegionData")
            guard let window = wc.window, window.responds(to: selector),
                  let data = window.perform(selector)?.takeUnretainedValue() as? Data else {
                completion(["ok": false, "error": "not available"]); return
            }
            let values = data.withUnsafeBytes { raw in (0..<raw.count / 4).map { Int(raw.loadUnaligned(fromByteOffset: $0 * 4, as: Int32.self)) } }
            var rows: [[Int]] = [], index = 0
            while index + 1 < values.count, values[index + 1] >= 2 {   // y, how many numbers this row has, its x pairs
                let end = min(values.count, index + values[index + 1])
                if end > index + 2 { rows.append([values[index]] + values[(index + 2)..<end]) }
                index = end
            }
            completion(["ok": true, "rows": rows, "movable": window.isMovable, "band": Int(window.contentLayoutRect.maxY)])
        case "keyprobe":
            guard let window = wc.window else { completion(["ok": false, "error": "no window"]); return }
            completion(["ok": true, "textInput": UserIntent.textInputFocused(in: window), "activation": UserIntent.hasActivation(10),
                        "firstResponder": window.firstResponder.map { String(describing: type(of: $0)) } ?? NSNull()])
        case "externallast":
            completion(["ok": true, "external": Self.lastExternal ?? NSNull()])
        case "openlast":
            completion(["ok": true, "open": Self.lastOpen ?? NSNull()])
        case "dnsfake":
            // {"host": "name", "addresses": ["127.0.0.1"]}; empty addresses = the name does not resolve; no host = clear all.
            let host = (command["host"] as? String ?? "").lowercased()
            Self.fakeLookupLock.lock()
            if host.isEmpty { Self.fakeLookups = [:] } else { Self.fakeLookups[host] = command["addresses"] as? [String] ?? [] }
            let count = Self.fakeLookups.count
            Self.fakeLookupLock.unlock()
            completion(["ok": true, "fakes": count])
        case "security":
            completion(["ok": true, "security": Self.jsonSafe(SecurityLog.snapshot()), "webRTC": ReadOnlyGuard.webRTCState])
        case "notifylast":
            completion(["ok": true, "notify": Self.lastNotify ?? NSNull(), "decision": Self.lastNotifyDecision ?? NSNull(),
                        "approvalNotice": Self.lastApprovalNotice ?? NSNull()])
        // Stage 3 (N1)
        case "notifystats":
            switch command["focus"] as? String {
            case "away": Self.notifyFocusOverride = false
            case "key": Self.notifyFocusOverride = true
            case "auto": Self.notifyFocusOverride = nil
            default: break
            }
            completion(["ok": true, "stats": Self.jsonSafe(Notifier.shared.stats(reset: command["reset"] as? Bool ?? false))])
        case "notifytext":
            let kind = NotifyText.kind(command["kind"], hasSession: true)
            let title = command["title"] as? String ?? "", body = command["body"] as? String ?? ""
            if kind == "approval" {
                let strict = NativeBridge.noticeText(title: title, body: body, approval: true)
                let out = NotifyText.approvalNotice(strictTitle: strict.title, strictBody: strict.body)   // same as Notifier (M1)
                completion(["ok": true, "kind": kind, "title": out.title, "subtitle": "", "body": out.body, "redactions": out.redactions])
            } else {
                let out = NotifyText.compose(kind: kind, title: title, subtitle: command["subtitle"] as? String ?? "", body: body,
                                             preview: command["preview"] as? String ?? "short")
                completion(["ok": true, "kind": kind, "title": out.title, "subtitle": out.subtitle, "body": out.body, "redactions": out.redactions])
            }
        case "appstatus":
            completion(["ok": true, "status": Self.jsonSafe(AppLifetime.shared.status.stats())])
        case "alertqueue":
            let answer = command["answer"] as? String ?? ""
            guard ["review", "cancel", "discard"].contains(answer) else {
                completion(["ok": false, "error": "alertqueue needs review, cancel or discard"]); return
            }
            Self.alertAnswers.removeAll { $0.until < Date() }
            if Self.alertAnswers.count < 8 { Self.alertAnswers.append((answer, Date().addingTimeInterval(60))) }
            completion(["ok": true, "queued": Self.alertAnswers.map { $0.answer }])
        case "alertlast":
            completion(["ok": true, "alert": Self.lastAlert ?? NSNull()])
        case "alertshot":
            let path = command["path"] as? String ?? AppPaths.dataDirectory.appendingPathComponent("alertshot.png").path
            guard let alert = Self.lastAlert else { completion(["ok": false, "error": "no alert recorded yet"]); return }
            Self.composeWindow(wc) { base, _, error in
                guard let base else { completion(["ok": false, "error": error ?? "snapshot failed"]); return }
                let image = Self.drawAlertSheet(alert, over: base, appearance: wc.window?.effectiveAppearance)
                if let error = Self.writePNG(image, to: path) { completion(["ok": false, "error": error]); return }
                completion(["ok": true, "path": path])
            }
        case "quitrequest":
            completion(["ok": true, "requested": true])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { NSApp.terminate(nil) }
        case "closewindow":
            completion(["ok": true, "requested": true, "onClose": AppLifetime.shared.effectiveOnClose])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { wc.window?.performClose(nil) }
        case "lifetime":
            if let seconds = command["idleSeconds"] as? Double, seconds >= 1, seconds <= 600 { AppLifetime.shared.idleReleaseSeconds = seconds }
            completion(["ok": true, "lifetime": Self.jsonSafe(AppLifetime.shared.lifetimeSnapshot())])
        case "hotkey":
            switch command["op"] as? String ?? "state" {
            case "press":
                UserIntent.markNow()   // dev stand-in for the real key press (MERGE.md §0.7)
                HotkeyService.shared.firePressed()
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                    completion(["ok": true, "hotkey": Self.jsonSafe(HotkeyService.shared.runtime()), "presses": HotkeyService.shared.presses,
                                "quickask": Self.jsonSafe(QuickAskController.shared.state())])
                }
            case "record":
                let answer = command["answer"]
                if let text = answer as? String, text == "cancel" { Self.recorderAnswer = ("cancel", Date().addingTimeInterval(60)) }
                else if let object = answer as? [String: Any] { Self.recorderAnswer = (object, Date().addingTimeInterval(60)) }
                else { Self.recorderAnswer = nil }
                completion(["ok": true, "queued": Self.recorderAnswer != nil])
            case "recordlast":
                completion(["ok": true, "record": Self.jsonSafe(QuickAskController.shared.lastRecord)])
            default:
                completion(["ok": true, "hotkey": Self.jsonSafe(HotkeyService.shared.runtime()), "presses": HotkeyService.shared.presses])
            }
        case "quickask":
            let panel = QuickAskController.shared
            let op = command["op"] as? String ?? "state"
            switch op {
            case "paste":
                // Stage 3 (N3): a fixture picture on the dev pasteboard, then the field's own paste (image → chip).
                guard let url = Self.allowedFixturePath(command["path"] as? String ?? ""), let data = try? Data(contentsOf: url) else {
                    completion(["ok": false, "error": "paste needs a picture inside the data folder or HS_DEV_FIXTURES"]); return
                }
                UserIntent.markNow()
                panel.harnessPaste(data, type: .png)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { completion(["ok": true, "state": Self.jsonSafe(panel.state())]) }
                return
            case "open":
                UserIntent.markNow()
                panel.show(source: "harness")
            case "close": panel.hide()
            case "type": panel.harnessType(command["text"] as? String ?? "")
            case "submit":
                UserIntent.markNow()
                _ = panel.harnessPress("send")
            case "stop": _ = panel.harnessPress("stop")
            case "press":
                UserIntent.markNow()
                guard panel.harnessPress(command["button"] as? String ?? "") else {
                    completion(["ok": false, "error": "unknown button"]); return
                }
            case "key":
                guard let key = Self.parseKeys(command["keys"] as? String ?? "") else {
                    completion(["ok": false, "error": "unknown keys"]); return
                }
                UserIntent.markNow()
                let handled = panel.handleKey(keyCode: key.code, characters: key.characters, modifiers: key.flags)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    completion(["ok": true, "handled": handled, "state": Self.jsonSafe(panel.state())])
                }
                return
            case "shot":
                let path = command["path"] as? String ?? AppPaths.dataDirectory.appendingPathComponent("quickask.png").path
                let viewDrawing = command["view"] as? Bool ?? false
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                    guard let number = panel.panelWindowNumber(), let window = panel.panelWindow else {
                        completion(["ok": false, "error": "panel not visible"]); return
                    }
                    var picture: NSImage
                    if viewDrawing, let content = window.contentView, let rep = content.bitmapImageRepForCachingDisplay(in: content.bounds) {
                        // The panel's own views drawn off screen in its appearance (the material is drawn as a solid fill).
                        content.cacheDisplay(in: content.bounds, to: rep)
                        let dark = window.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
                        picture = NSImage(size: window.frame.size, flipped: false) { rect in
                            let path = NSBezierPath(roundedRect: rect, xRadius: 16, yRadius: 16)
                            (dark ? NSColor(srgbRed: 0.16, green: 0.16, blue: 0.19, alpha: 1) : NSColor(srgbRed: 0.95, green: 0.95, blue: 0.96, alpha: 1)).setFill()
                            path.fill()
                            rep.draw(in: rect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: false, hints: nil)
                            return true
                        }
                    } else if let image = Self.windowImage(number) {
                        picture = NSImage(cgImage: image, size: window.frame.size)
                    } else { completion(["ok": false, "error": "no window image"]); return }
                    let framed = NSImage(size: NSSize(width: window.frame.width + 80, height: window.frame.height + 80), flipped: false) { rect in
                        NSColor(srgbRed: 0.42, green: 0.45, blue: 0.52, alpha: 1).setFill()
                        rect.fill()
                        picture.draw(in: NSRect(x: 40, y: 40, width: window.frame.width, height: window.frame.height))
                        return true
                    }
                    if let error = Self.writePNG(framed, to: path) { completion(["ok": false, "error": error]); return }
                    completion(["ok": true, "path": path, "state": Self.jsonSafe(panel.state())])
                }
                return
            case "state": break
            default:
                completion(["ok": false, "error": "unknown quickask op"]); return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { completion(["ok": true, "state": Self.jsonSafe(panel.state())]) }
        case "statusmenu":
            StatusItemController.shared.willOpen {
                completion(["ok": true, "menu": Self.jsonSafe(StatusItemController.shared.model.dictionary()),
                            "runtime": Self.jsonSafe(StatusItemController.shared.runtime())])
            }
        case "statusinvoke":
            let item = command["item"] as? String ?? ""
            UserIntent.markNow()   // dev stand-in for choosing the item
            let done = StatusItemController.shared.perform(item)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                completion(["ok": done, "invoked": Self.jsonSafe(StatusItemController.shared.lastInvoked)])
            }
        case "statusmenushot":
            let path = command["path"] as? String ?? AppPaths.dataDirectory.appendingPathComponent("statusmenu.png").path
            StatusItemController.shared.willOpen {
                let menu = StatusItemController.shared.buildMenu()
                let windowVisible = wc.window?.isVisible ?? false
                let finish: (NSImage?) -> Void = { base in
                    let before = Set(NSApp.windows.map { ObjectIdentifier($0) })
                    var result: [String: Any] = ["ok": false, "error": "menu window not found"]
                    let timer = Timer(timeInterval: 0.7, repeats: false) { _ in
                        let menus = NSApp.windows.filter { !before.contains(ObjectIdentifier($0)) && $0.isVisible && $0.frame.width > 20 }
                        if !menus.isEmpty {
                            let union = menus.reduce(NSRect.null) { $0.union($1.frame) }
                            let window = wc.window
                            let canvas = base?.size ?? NSSize(width: union.width + 120, height: union.height + 80)
                            let composed = NSImage(size: canvas, flipped: false) { rect in
                                if let base { base.draw(in: rect) } else { NSColor(srgbRed: 0.42, green: 0.45, blue: 0.52, alpha: 1).setFill(); rect.fill() }
                                for menuWindow in menus {
                                    let origin: NSPoint
                                    if let window, base != nil {
                                        origin = NSPoint(x: menuWindow.frame.minX - window.frame.minX, y: menuWindow.frame.minY - window.frame.minY)
                                    } else {
                                        origin = NSPoint(x: 60 + menuWindow.frame.minX - union.minX, y: 40 + menuWindow.frame.minY - union.minY)
                                    }
                                    let target = NSRect(origin: origin, size: menuWindow.frame.size)
                                    if let image = Self.windowImage(menuWindow.windowNumber) {
                                        NSImage(cgImage: image, size: menuWindow.frame.size).draw(in: target)
                                        continue
                                    }
                                    guard let view = menuWindow.contentView?.superview ?? menuWindow.contentView,
                                          let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { continue }
                                    view.cacheDisplay(in: view.bounds, to: rep)
                                    rep.draw(in: target, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: false, hints: nil)
                                }
                                return true
                            }
                            result = Self.writePNG(composed, to: path).map { ["ok": false, "error": $0] }
                                ?? ["ok": true, "path": path, "items": StatusItemController.shared.model.items.count, "menuWindows": menus.count]
                        }
                        menu.cancelTracking()
                    }
                    RunLoop.main.add(timer, forMode: .common)
                    if windowVisible, let webView = wc.webView {
                        let point = NSPoint(x: webView.bounds.width - 330, y: webView.isFlipped ? 10 : webView.bounds.height - 10)
                        _ = menu.popUp(positioning: nil, at: point, in: webView)
                    } else {
                        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1200, height: 800)
                        _ = menu.popUp(positioning: nil, at: NSPoint(x: screen.maxX - 360, y: screen.maxY - 8), in: nil)
                    }
                    completion(result)
                }
                if windowVisible { Self.composeWindow(wc) { base, _, _ in finish(base) } } else { finish(nil) }
            }
        // Stage 3 (N3): screen capture, drag and drop, Quick Look.
        case "capturefake":
            let raw = (command["path"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            Self.captureInactive = command["inactive"] as? Bool ?? false
            if raw.isEmpty { Self.captureFake = nil; completion(["ok": true, "queued": NSNull(), "inactive": Self.captureInactive]); return }
            guard let url = Self.allowedFixturePath(raw), let source = CGImageSourceCreateWithURL(url as CFURL, nil),
                  let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
                completion(["ok": false, "error": "capturefake needs a picture inside the data folder or HS_DEV_FIXTURES"]); return
            }
            let kind = (command["kind"] as? String) == "display" ? "display" : "window"
            Self.captureFake = (image, kind, command["app"] as? String, Date().addingTimeInterval(60))
            UserIntent.markNow()   // dev stand-in for the click on Screen… (MERGE.md §0.7)
            completion(["ok": true, "queued": ["w": image.width, "h": image.height, "kind": kind], "inactive": Self.captureInactive])
        case "capturesheet":
            let op = command["op"] as? String ?? "state"
            guard let sheet = CapturePreviewSheet.current else { completion(["ok": false, "error": "no capture preview open"]); return }
            if op == "state" { completion(["ok": true, "sheet": sheet.state]); return }
            if op == "shot" {
                let path = command["path"] as? String ?? AppPaths.dataDirectory.appendingPathComponent("capturesheet.png").path
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    guard let sheetWindow = sheet.window, let sheetImage = Self.windowImage(sheetWindow.windowNumber) else {
                        completion(["ok": false, "error": "no sheet picture"]); return
                    }
                    let draw: (NSImage?, NSWindow?) -> Void = { base, under in
                        let size = base?.size ?? NSSize(width: sheetWindow.frame.width + 80, height: sheetWindow.frame.height + 80)
                        let composed = NSImage(size: size, flipped: false) { rect in
                            if let base { base.draw(in: rect); NSColor.black.withAlphaComponent(0.12).setFill(); rect.fill(using: .sourceAtop) }
                            else { NSColor(srgbRed: 0.42, green: 0.45, blue: 0.52, alpha: 1).setFill(); rect.fill() }
                            let origin: NSPoint = under.map { NSPoint(x: sheetWindow.frame.minX - $0.frame.minX, y: sheetWindow.frame.minY - $0.frame.minY) }
                                ?? NSPoint(x: 40, y: 40)
                            NSImage(cgImage: sheetImage, size: sheetWindow.frame.size).draw(in: NSRect(origin: origin, size: sheetWindow.frame.size))
                            return true
                        }
                        if let error = Self.writePNG(composed, to: path) { completion(["ok": false, "error": error]); return }
                        completion(["ok": true, "path": path, "sheet": sheet.state])
                    }
                    if let window = wc.window, window.isVisible, sheetWindow.sheetParent === window {
                        Self.composeWindow(wc) { base, _, _ in draw(base, window) }
                    } else { draw(nil, nil) }
                }
                return
            }
            UserIntent.markNow()
            guard sheet.harness(op, rect: Self.parseRect(command["rect"])) else {
                completion(["ok": false, "error": "capturesheet needs add, cancel, retake, undo, crop x,y,w,h or hide x,y,w,h"]); return
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                completion(["ok": true, "sheet": CapturePreviewSheet.current.map { $0.state } ?? ["open": false]])
            }
        case "capturelast":
            let service = CaptureService.shared
            guard let item = service.lastItem, let id = item["id"] as? String else {
                completion(["ok": true, "capture": NSNull(), "outcome": service.lastOutcome]); return
            }
            let meta = service.store?.captureMeta(id)
            var out: [String: Any] = ["id": id, "w": item["width"] ?? 0, "h": item["height"] ?? 0, "bytes": item["size"] ?? 0,
                                      "mime": item["mime"] ?? "", "origin": meta?["origin"] ?? NSNull(), "keepUntil": meta?["keepUntil"] ?? NSNull(),
                                      "sent": meta?["sent"] ?? false, "source": item["source"] ?? NSNull(), "exists": meta != nil]
            let folder = AppPaths.capturesDirectory.appendingPathComponent(id, isDirectory: true)
            var st = stat()
            if let name = item["name"] as? String, lstat(folder.appendingPathComponent(name).path, &st) == 0 { out["fileMode"] = String(st.st_mode & 0o777, radix: 8) }
            if lstat(folder.path, &st) == 0 { out["folderMode"] = String(st.st_mode & 0o777, radix: 8) }
            if lstat(AppPaths.capturesDirectory.path, &st) == 0 { out["rootMode"] = String(st.st_mode & 0o777, radix: 8) }
            out["excludedFromBackup"] = (try? AppPaths.capturesDirectory.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup) ?? NSNull()
            completion(["ok": true, "capture": out, "outcome": service.lastOutcome, "stored": service.store?.capturesCount() ?? 0])
        case "quicklooklast":
            completion(["ok": true, "quicklook": Self.lastQuickLook ?? NSNull()])
        case "dropfiles":
            let rawPaths = (command["paths"] as? [String] ?? []).prefix(64)
            let urls = rawPaths.compactMap(Self.allowedFixturePath)
            guard urls.count == rawPaths.count, !urls.isEmpty else {
                completion(["ok": false, "error": "dropfiles needs paths inside the data folder or HS_DEV_FIXTURES"]); return
            }
            guard let drops = wc.dropCoordinator else { completion(["ok": false, "error": "no drop coordinator"]); return }
            UserIntent.markNow()   // dev stand-in for the real drop (a native drag is a real event)
            let target = command["target"] as? [String: Any] ?? [:]
            let finish: ([String: Any]) -> Void = { summary in completion(["ok": true].merging(summary) { $1 }) }
            if let x = (target["x"] as? NSNumber)?.doubleValue, let y = (target["y"] as? NSNumber)?.doubleValue {
                drops.pageTarget(at: CGPoint(x: x, y: y)) { found in
                    guard let found else { finish(["target": NSNull(), "accepted": [Any](), "refused": [Any](), "note": "no drop target under the point"]); return }
                    drops.deliver(target: found, urls: urls, origin: "drop", extraRefused: [], completion: finish)
                }
            } else if target["kind"] as? String == "quickask" {
                QuickAskController.shared.harnessDrop(urls, completion: finish)
            } else if let valid = DropCoordinator.validTarget(target) {
                drops.deliver(target: valid, urls: urls, origin: "drop", extraRefused: [], completion: finish)
            } else {
                completion(["ok": false, "error": "dropfiles needs target {x, y} or {kind, agent?, sessionId?}"])
            }
        case "droptext":
            guard let webView = wc.webView else { completion(["ok": false, "error": "no page"]); return }
            UserIntent.markNow()
            (webView as? StudioWebView)?.markDrop()
            let script = """
            const el = document.elementFromPoint(x, y);
            if (!el) return { target: null };
            const before = location.href;
            const dt = new DataTransfer();
            if (url) { dt.setData('text/uri-list', url); dt.setData('text/plain', url); } else { dt.setData('text/plain', text || ''); }
            const opts = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, dataTransfer: dt };
            const drop0 = el.closest('[data-hs-drop]');
            el.dispatchEvent(new DragEvent('dragenter', opts));
            const over = new DragEvent('dragover', opts); el.dispatchEvent(over);
            const drop = new DragEvent('drop', opts); el.dispatchEvent(drop);
            if (probe) {
              const a = document.createElement('a'); a.href = probe; a.textContent = 'probe'; a.style.position = 'fixed'; a.style.left = '-50px';
              document.body.appendChild(a); a.click(); a.remove();
            }
            await new Promise((f) => setTimeout(f, 500));
            return { target: drop0 ? drop0.dataset.hsDrop : el.tagName.toLowerCase(), overPrevented: over.defaultPrevented,
                     dropPrevented: drop.defaultPrevented, locationUnchanged: location.href === before };
            """
            let args: [String: Any] = ["x": (command["x"] as? NSNumber)?.doubleValue ?? 0, "y": (command["y"] as? NSNumber)?.doubleValue ?? 0,
                                       "text": command["text"] as? String ?? "", "url": command["url"] as? String ?? "",
                                       "probe": (command["probeNavigation"] as? Bool ?? false) ? "https://drop-probe.invalid/after-drop" : ""]
            let externalBefore = Self.lastExternal?["at"] as? String
            webView.callAsyncJavaScript(script, arguments: args, in: nil, in: .page) { result in
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                    let external = Self.lastExternal?["at"] as? String
                    let drops = (SecurityLog.snapshot()["counters"] as? [String: Int])?["drop"] ?? 0
                    switch result {
                    case .success(let value):
                        completion(["ok": true, "page": Self.jsonSafe(value), "externalOpened": external != nil && external != externalBefore,
                                    "dropGuardCancels": drops])
                    case .failure(let error): completion(["ok": false, "error": "\(error)"])
                    }
                }
            }
        case "notifyclick":
            // The click path of a notification (AppDelegate.openNotificationTarget), fed a userInfo instead of macOS.
            let info: [String: Any]
            if command["last"] as? Bool == true {
                guard let recorded = Self.lastNotify?["userInfo"] as? [String: Any] else {
                    completion(["ok": false, "error": "no notify recorded yet"]); return
                }
                info = recorded
            } else {
                info = command["userInfo"] as? [String: Any] ?? [:]
            }
            guard let delegate = NSApp.delegate as? AppDelegate else { completion(["ok": false, "error": "no app delegate"]); return }
            let sent = delegate.openNotificationTarget(userInfo: info, activate: false)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
                completion(["ok": true, "command": sent.map { ["name": $0.name, "payload": $0.payload] as [String: Any] } ?? NSNull()])
            }
        case "quit":
            // Only this instance: reply first (the outbox is written by the completion), then quit. Stage 3 (N1): a forced
            // quit (the test scripts' stop), never held by the unsaved-changes check; `quitrequest` is the ⌘Q path.
            completion(["ok": true, "quitting": true])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { AppLifetime.shared.forceQuit = true; NSApp.terminate(nil) }
        case "front":
            // Dev only: put the window above other apps' windows without activating the app, so an
            // occluded window (document hidden, animations paused) renders again for screenshots.
            if let window = wc.window {
                window.orderFrontRegardless()
                // Dev only: when the screen is asleep or the window is covered, WebKit hides the page
                // and pauses animations and timers. Turn off its occlusion detection so screenshots
                // show the live page (WebKit's own test hook; responds(to:) guards older systems).
                Self.wake(window)
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                    completion(["ok": true, "visible": window.occlusionState.contains(.visible)])
                }
            } else { completion(["ok": false, "error": "no window"]) }
        default:
            completion(["ok": false, "error": "unknown action"])
        }
    }

    // MARK: - The startup opening

    /// When this process started, on the clock of `CACurrentMediaTime()`.
    static let processStart: CFTimeInterval = {
        var info = kinfo_proc(), size = MemoryLayout<kinfo_proc>.stride
        var name: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&name, 4, &info, &size, nil, 0) == 0 else { return CACurrentMediaTime() }
        let started = info.kp_proc.p_starttime
        return CACurrentMediaTime() - (Date().timeIntervalSince1970 - Double(started.tv_sec) - Double(started.tv_usec) / 1_000_000)
    }()

    /// `opening` requests that wait for a moment of the picture, and what was done.
    private static var openingWaiting: [(at: Double, run: () -> Void)] = []
    private static var openingDone: [[String: Any]] = []

    private func openingCommand(_ command: [String: Any], _ wc: MainWindowController, _ completion: @escaping ([String: Any]) -> Void) {
        let op = command["op"] as? String ?? "state"
        if op == "state" {
            completion(["ok": true, "opening": wc.opening?.state() ?? OpeningOverlay.last ?? NSNull(), "done": Self.openingDone,
                        "waiting": Self.openingWaiting.count, "inMemory": OpeningOverlay.isInMemory, "pageForAssistive": wc.window.map { OpeningOverlay.pageForAssistiveTechnology(in: $0) } ?? NSNull(), "firstResponder": wc.window?.firstResponder.map { String(describing: type(of: $0)) } ?? NSNull(),
                        "key": wc.window?.isKeyWindow ?? false, "visible": wc.window?.occlusionState.contains(.visible) ?? false])
            return
        }
        guard let at = (command["at"] as? NSNumber)?.doubleValue else { Self.openingStep(op, command, wc, completion); return }
        Self.openingWaiting.append((at, { [weak wc] in
            guard let wc else { return }
            Self.openingStep(op, command, wc) { result in
                Self.openingDone.append(["op": op, "at": at].merging(result) { $1 })
            }
        }))
        OpeningOverlay.onFrame = { _, time in
            let due = Self.openingWaiting.filter { $0.at <= time }
            Self.openingWaiting.removeAll { $0.at <= time }
            due.forEach { $0.run() }
        }
        completion(["ok": true, "waiting": Self.openingWaiting.count])
    }

    private static func openingStep(_ op: String, _ command: [String: Any], _ wc: MainWindowController, _ completion: @escaping ([String: Any]) -> Void) {
        guard let window = wc.window else { completion(["ok": false, "error": "no window"]); return }
        let time = (wc.opening?.state()["time"]) ?? NSNull()
        let number = { (key: String, fallback: Double) in (command[key] as? NSNumber)?.doubleValue ?? fallback }
        let point = NSPoint(x: number("x", 600), y: window.frame.height - number("y", 400))
        let mouse = { (type: NSEvent.EventType) in
            let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
            if let event { NSApp.postEvent(event, atStart: false) }
        }
        switch op {
        case "shot":
            guard let path = command["path"] as? String, path.hasPrefix("/") else { completion(["ok": false, "error": "no path"]); return }
            if command["real"] as? Bool == true {
                guard let image = windowImage(window.windowNumber) else { completion(["ok": false, "error": "no picture of the window"]); return }
                let error = writePNG(NSImage(cgImage: image, size: window.frame.size), to: path)
                completion(error.map { ["ok": false, "error": $0] } ?? ["ok": true, "path": path, "time": time])
                return
            }
            composeWindow(wc) { composed, _, error in
                guard let composed else { completion(["ok": false, "error": error ?? "snapshot failed"]); return }
                let error = writePNG(composed, to: path)
                completion(error.map { ["ok": false, "error": $0] } ?? ["ok": true, "path": path, "time": time])
            }
        case "click":
            mouse(.leftMouseDown)
            mouse(.leftMouseUp)
            completion(["ok": true, "time": time])
        case "move":
            mouse(.mouseMoved)
            completion(["ok": true, "time": time])
        case "scroll":
            // A wheel event has no public NSEvent maker: a CGEvent, never posted to the system, only to this app's queue.
            let wheel = CGEvent(scrollWheelEvent2Source: nil, units: .pixel, wheelCount: 1, wheel1: -120, wheel2: 0, wheel3: 0)
            // It names no window, so its place on the screen is read as the place in the window it is handed to.
            wheel?.location = CGPoint(x: point.x, y: (NSScreen.screens.first?.frame.height ?? 0) - point.y)
            guard let wheel, let event = NSEvent(cgEvent: wheel) else { completion(["ok": false, "error": "no wheel event"]); return }
            window.sendEvent(event)
            let view = window.contentView?.superview?.hitTest(event.locationInWindow)
            completion(["ok": true, "time": time, "view": view.map { String(describing: type(of: $0)) } ?? NSNull()])
        case "key":
            let characters = command["characters"] as? String ?? "\r"
            let phase = command["phase"] as? String ?? ""     // "" = pressed and released
            for type in [NSEvent.EventType.keyDown, .keyUp] where phase.isEmpty || (phase == "up") == (type == .keyUp) {
                if let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                windowNumber: window.windowNumber, context: nil, characters: characters,
                                                charactersIgnoringModifiers: characters, isARepeat: phase == "repeat", keyCode: UInt16(clamping: Int(number("keyCode", 36)))) {
                    NSApp.postEvent(event, atStart: false)
                }
            }
            completion(["ok": true, "time": time])
        case "resize":
            var frame = window.frame
            let size = NSSize(width: number("width", 900), height: number("height", 640))
            frame.origin.y += frame.height - size.height
            frame.size = size
            window.setFrame(frame, display: true, animate: false)
            completion(["ok": true, "time": time])
        default: completion(["ok": false, "error": "unknown op"])
        }
    }

    /// Window composite: the page snapshot, the startup opening while it plays, and the real title bar views over them.
    private static func composeWindow(_ wc: MainWindowController, _ completion: @escaping (NSImage?, [String: Any], String?) -> Void) {
        let opening = wc.opening?.currentLook()   // now: the page snapshot takes a moment
        guard let window = wc.window, let frameView = window.contentView?.superview else {
            completion(nil, [:], "no window frame"); return
        }
        let config = WKSnapshotConfiguration()
        config.afterScreenUpdates = true
        guard let webView = wc.webView else { completion(nil, [:], "no page (released in menu bar mode)"); return }
        // The preview of the "Code" section is a web view of its own that lies over the page.
        let above = (webView.superview?.subviews ?? []).filter { $0 !== webView && !$0.isHidden }.flatMap { $0.subviews }
            .compactMap { $0 as? WKWebView }.first { !$0.isHiddenOrHasHiddenAncestor && !$0.bounds.isEmpty }
        var preview: NSImage?
        if let above {
            above.takeSnapshot(with: config) { image, _ in preview = image; page() }
        } else { page() }
        func page() { webView.takeSnapshot(with: config) { image, error in
            guard let page = image else { completion(nil, [:], error.map { "\($0)" } ?? "snapshot failed"); return }
            let bounds = frameView.bounds
            let webRect = webView.convert(webView.bounds, to: frameView)
            let bars: [(NSBitmapImageRep, NSRect)] = frameView.subviews
                .filter { NSStringFromClass(type(of: $0)).contains("Titlebar") && !$0.isHidden }
                .compactMap { bar in
                    guard let rep = bar.bitmapImageRepForCachingDisplay(in: bar.bounds) else { return nil }
                    bar.cacheDisplay(in: bar.bounds, to: rep)
                    return (rep, bar.convert(bar.bounds, to: frameView))
                }
            var background = NSColor.windowBackgroundColor
            // The material behind the page follows the page's own background lightness (MainWindowController.applyAppearance).
            wc.backdropEffectiveAppearance.performAsCurrentDrawingAppearance {
                background = NSColor.windowBackgroundColor.usingColorSpace(.sRGB) ?? .black
            }
            let composed = NSImage(size: bounds.size, flipped: frameView.isFlipped) { rect in
                background.setFill()
                rect.fill()
                page.draw(in: webRect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
                if let above, let preview {
                    preview.draw(in: above.convert(above.bounds, to: frameView), from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
                }
                if let opening {
                    if let wood = opening.wood {
                        wood.withAlphaComponent(opening.opacity).setFill()
                        webRect.fill(using: .sourceOver)
                    }
                    if let picture = opening.picture {
                        NSImage(cgImage: picture, size: webRect.size)
                            .draw(in: webRect, from: .zero, operation: .sourceOver, fraction: opening.opacity, respectFlipped: true, hints: nil)
                    }
                }
                for (rep, barRect) in bars {
                    rep.draw(in: barRect, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: true, hints: nil)
                }
                return true
            }
            completion(composed, ["bars": bars.count, "web": NSStringFromRect(webRect), "preview": preview != nil], nil)
        } }
    }

    /// Stage 3 (N1): the recorded unsaved-changes alert drawn as a sheet over the window picture (own AppKit views
    /// rendered off screen; no NSAlert, no window is shown).
    private static func drawAlertSheet(_ alert: [String: Any], over base: NSImage, appearance: NSAppearance?) -> NSImage {
        let width: CGFloat = 340
        let panel = NSView(frame: NSRect(x: 0, y: 0, width: width, height: 10))
        panel.appearance = appearance
        let icon = NSImageView(image: NSApp.applicationIconImage ?? NSImage())
        icon.imageScaling = .scaleProportionallyUpOrDown
        let title = NSTextField(wrappingLabelWithString: alert["title"] as? String ?? "")
        title.font = .boldSystemFont(ofSize: 13)
        title.alignment = .center
        let text = NSTextField(wrappingLabelWithString: alert["informative"] as? String ?? "")
        text.font = .systemFont(ofSize: 11)
        text.alignment = .center
        let buttons = (alert["buttons"] as? [String] ?? []).enumerated().map { index, name -> NSButton in
            let button = NSButton(title: name, target: nil, action: nil)
            button.bezelStyle = .push
            button.controlSize = .large
            if index == 0 { button.keyEquivalent = "\r" }
            if index == 2 { button.hasDestructiveAction = true }
            return button
        }
        let stack = NSStackView(views: [icon, title, text] + buttons)
        stack.orientation = .vertical
        stack.alignment = .centerX
        stack.spacing = 8
        stack.edgeInsets = NSEdgeInsets(top: 20, left: 18, bottom: 16, right: 18)
        stack.setCustomSpacing(14, after: text)
        icon.widthAnchor.constraint(equalToConstant: 56).isActive = true
        icon.heightAnchor.constraint(equalToConstant: 56).isActive = true
        for view in [title, text] as [NSView] { view.widthAnchor.constraint(equalToConstant: width - 36).isActive = true }
        for button in buttons { button.widthAnchor.constraint(equalToConstant: width - 36).isActive = true }
        stack.translatesAutoresizingMaskIntoConstraints = false
        panel.addSubview(stack)
        NSLayoutConstraint.activate([stack.leadingAnchor.constraint(equalTo: panel.leadingAnchor), stack.trailingAnchor.constraint(equalTo: panel.trailingAnchor),
                                     stack.topAnchor.constraint(equalTo: panel.topAnchor), stack.bottomAnchor.constraint(equalTo: panel.bottomAnchor)])
        panel.layoutSubtreeIfNeeded()
        let size = NSSize(width: width, height: stack.fittingSize.height)
        panel.setFrameSize(size)
        panel.layoutSubtreeIfNeeded()
        var sheet: NSBitmapImageRep?
        (appearance ?? NSAppearance.currentDrawing()).performAsCurrentDrawingAppearance {
            sheet = panel.bitmapImageRepForCachingDisplay(in: panel.bounds)
            if let sheet { panel.cacheDisplay(in: panel.bounds, to: sheet) }
        }
        var background = NSColor.windowBackgroundColor
        (appearance ?? NSAppearance.currentDrawing()).performAsCurrentDrawingAppearance {
            background = NSColor.windowBackgroundColor.usingColorSpace(.sRGB) ?? .gray
        }
        return NSImage(size: base.size, flipped: false) { rect in
            base.draw(in: rect)
            NSColor.black.withAlphaComponent(0.18).setFill()
            rect.fill(using: .sourceAtop)
            let frame = NSRect(x: (rect.width - size.width) / 2, y: rect.height - 52 - size.height, width: size.width, height: size.height)
            NSGraphicsContext.saveGraphicsState()
            let shadow = NSShadow()
            shadow.shadowBlurRadius = 24
            shadow.shadowOffset = NSSize(width: 0, height: -6)
            shadow.shadowColor = NSColor.black.withAlphaComponent(0.35)
            shadow.set()
            let shape = NSBezierPath(roundedRect: frame, xRadius: 12, yRadius: 12)
            background.setFill()
            shape.fill()
            NSGraphicsContext.restoreGraphicsState()
            NSGraphicsContext.saveGraphicsState()
            shape.addClip()
            sheet?.draw(in: frame, from: .zero, operation: .sourceOver, fraction: 1, respectFlipped: false, hints: nil)
            NSGraphicsContext.restoreGraphicsState()
            return true
        }
    }

    /// Dev only: `CGWindowListCreateImage` for one of this process's windows, looked up at run time (the API is
    /// deprecated; a missing symbol just means no picture).
    private static func windowImage(_ number: Int) -> CGImage? {
        typealias Capture = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage") else { return nil }
        let capture = unsafeBitCast(symbol, to: Capture.self)
        // CGRectNull, kCGWindowListOptionIncludingWindow (8), kCGWindowImageBoundsIgnoreFraming|BestResolution (1|8)
        return capture(.null, 8, UInt32(number), 1 | 8)?.takeRetainedValue()
    }

    /// Web views draw nothing while their window is covered or the screen sleeps. WebKit's own test hook ends that; it asks again only when
    /// something changes, and behind the lock screen nothing does.
    private static func wake(_ window: NSWindow) {
        let occlusion = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
        var views = [window.contentView].compactMap { $0 }       // the preview of "Code" is a second web view
        let typing = window.firstResponder                       // a view that hides loses the keyboard
        while let view = views.popLast() {
            views += view.subviews
            guard let webView = view as? WKWebView, webView.responds(to: occlusion), let imp = webView.method(for: occlusion) else { continue }
            typealias SetBool = @convention(c) (AnyObject, Selector, Bool) -> Void
            unsafeBitCast(imp, to: SetBool.self)(webView, occlusion, false)
            webView.isHidden.toggle()
            webView.isHidden.toggle()
        }
        window.makeFirstResponder(typing)
    }

    private static func writePNG(_ image: NSImage, to path: String) -> String? {
        guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
              let png = rep.representation(using: .png, properties: [:]) else { return "compose failed" }
        do { try png.write(to: URL(fileURLWithPath: path)); return nil } catch { return "\(error)" }
    }

    /// Capiz (Stage 2): the main menu as data (titles, key equivalents, page ids) for checks.
    private static func describeMainMenu() -> [[String: Any]] {
        (NSApp.mainMenu?.items ?? []).compactMap { top in
            guard let menu = top.submenu else { return nil }
            menu.update()   // Stage 3 (N1): validates the items, so `enabled` below is what the menu shows now
            let items: [[String: Any]] = menu.items.map { item in
                if item.isSeparatorItem { return ["separator": true] }
                var mods: [String] = []
                if item.keyEquivalentModifierMask.contains(.command) { mods.append("cmd") }
                if item.keyEquivalentModifierMask.contains(.shift) { mods.append("shift") }
                if item.keyEquivalentModifierMask.contains(.option) { mods.append("option") }
                if item.keyEquivalentModifierMask.contains(.control) { mods.append("control") }
                var out: [String: Any] = ["title": item.title, "key": item.keyEquivalent]
                if !item.keyEquivalent.isEmpty { out["modifiers"] = mods }
                if let page = item.representedObject as? String { out["page"] = page }
                // Option/fn alternates and hidden items are listed too; flag them so checks can tell what shows.
                if item.isAlternate { out["alternate"] = true }
                if item.isHidden { out["hidden"] = true }
                if !item.isEnabled { out["enabled"] = false }
                return out
            }
            return ["title": menu.title, "items": items]
        }
    }

    /// The last `count` lines of this instance's log that contain `grep` (all lines when empty).
    /// "cmd+o", "shift+return", "esc", "cmd+1", "ctrl+tab", "cmd+period", "return" → key code, characters, flags.
    private static func parseKeys(_ spec: String) -> (code: UInt16, characters: String, flags: NSEvent.ModifierFlags)? {
        var flags: NSEvent.ModifierFlags = []
        var key = ""
        for part in spec.lowercased().split(separator: "+").map(String.init) {
            switch part {
            case "cmd", "command": flags.insert(.command)
            case "shift": flags.insert(.shift)
            case "ctrl", "control": flags.insert(.control)
            case "alt", "opt", "option": flags.insert(.option)
            default: key = part
            }
        }
        let named: [String: (UInt16, String)] = ["return": (36, "\r"), "enter": (36, "\r"), "esc": (53, "\u{1b}"), "escape": (53, "\u{1b}"),
                                                  "tab": (48, "\t"), "period": (47, "."), ".": (47, "."), "space": (49, " ")]
        if let hit = named[key] { return (hit.0, hit.1, flags) }
        guard key.count == 1, let code = HotkeySpec.keyNames.first(where: { $0.value == key.uppercased() })?.key else { return nil }
        return (UInt16(code), key, flags)
    }

    private static func logTail(grep: String, count: Int) -> [String] {
        let url = AppPaths.logsDirectory.appendingPathComponent("capiz.log")
        guard let handle = try? FileHandle(forReadingFrom: url) else { return [] }
        defer { try? handle.close() }
        let size = (try? handle.seekToEnd()) ?? 0
        let window: UInt64 = 2 * 1024 * 1024
        try? handle.seek(toOffset: size > window ? size - window : 0)
        let data = (try? handle.readToEnd()) ?? Data()
        let lines = String(decoding: data, as: UTF8.self).split(separator: "\n", omittingEmptySubsequences: true)
        let matching = grep.isEmpty ? lines[...] : lines.filter { $0.contains(grep) }[...]
        return matching.suffix(count).map(String.init)
    }

    private static func jsonSafe(_ value: Any?) -> Any {
        guard let value else { return NSNull() }
        if JSONSerialization.isValidJSONObject(["v": value]) { return value }
        return String(describing: value)
    }
}

/// The "Code" section in dev builds: what stands in for omp, for its download and for oMLX. Only the copy that the owner opens by
/// hand to try things (`build.sh` try) works like the everyday app. Every other dev run knows nothing but what these name, so it
/// can't ask the real oMLX on port 8000 or load omp by accident:
///   CAPIZ_CODE_OMP=/abs/omp      used as omp, without a download or a check (tests/code/kit/mock_omp.py --make)
///   CAPIZ_CODE_GITHUB={…}        the line that tests/code/kit/fake_github.py prints: the download asks that server
///   CAPIZ_CODE_OMLX_PORT=8123    where oMLX is (tests/code/kit/fake_omlx.py)
///   CAPIZ_NO_OMLX_APP=1          as on a Mac without the oMLX app, also in a copy to try things (HS_TRY_FRESH=1 of build.sh)
/// Without them there is no omp, a download finds no internet and oMLX is off.
enum DevCode {
    static var isTryCopy: Bool { !DevHarness.isEnabled && ["app.capiz.mac.try", "app.capiz.mac.chat-try"].contains(AppPaths.bundleIdentifier) }
    /// Nobody listens there.
    fileprivate static let nowhere = 1
    private static var omlxPort: Int? {
        AppPaths.devEnvironment("CAPIZ_CODE_OMLX_PORT").flatMap(Int.init) ?? (AppPaths.devEnvironment("CAPIZ_NO_OMLX_APP") != nil ? nowhere : nil)
    }
    /// Where `omlx` looks. What listens at a named port stands in for the app, so it gets the (made-up) key.
    static var places: OmlxClient.Places { omlxPort == nil && isTryCopy ? .mac : only(omlxPort ?? nowhere) }
    private static func only(_ port: Int) -> OmlxClient.Places {
        OmlxClient.Places(app: { OmlxClient.listeners(on: port).first }, installed: { false }, standardPort: port)
    }

    static func omp(_ store: CodeStore, _ runner: CodeRunner) -> OmpInstalling {
        if let program = AppPaths.devEnvironment("CAPIZ_CODE_OMP") { return ReadyOmp(program: URL(fileURLWithPath: program)) }
        var source = OmpInstall.Source.gitHub
        if let line = AppPaths.devEnvironment("CAPIZ_CODE_GITHUB").flatMap({ try? JSONSerialization.jsonObject(with: Data($0.utf8)) as? [String: Any] }),
           let port = line["port"] as? Int, let sum = line["sha256"] as? String, let size = line["size"] as? Int {
            source = .fake(port: port, tested: OmpInstall.Release(version: source.tested.version, sha256: sum, size: size))
        } else if !isTryCopy {
            source = .fake(port: nowhere, tested: source.tested)
        }
        return OmpInstall(code: store.folder, runner: runner, source: source)
    }

    static func omlx(_ store: CodeStore) -> OmlxFinding {
        if omlxPort == nil, isTryCopy { return OmlxClient(store: store) }
        return OnePort(store, omlxPort ?? nowhere)
    }

    /// An omp that is there from the start.
    private final class ReadyOmp: OmpInstalling {
        let program: URL
        let state = CodeOmp(state: .ready, version: OmpInstall.Source.gitHub.tested.version, tested: OmpInstall.Source.gitHub.tested.version)
        var onChange: ((CodeOmp) -> Void)?
        init(program: URL) { self.program = program }
        func download(latest: Bool) {}
        func look() {}
        func cancel() {}
        func verified() async -> Result<URL, CodeError> { .success(program) }
    }

    /// Looks for oMLX at one port only, also when an earlier run remembered another one or the page asks for one.
    fileprivate final class OnePort: OmlxFinding {
        let client: OmlxClient
        private let port: Int
        init(_ store: CodeStore, _ port: Int) {
            store.omlxPort = port
            self.port = port
            client = OmlxClient(store: store, places: DevCode.only(port))
        }
        var state: CodeOmlx { client.state }
        var mayHaveKey: Bool { client.mayHaveKey }
        func ownKey(at port: Int, seconds: Double) async -> Result<String, CodeError> { await client.ownKey(at: port, seconds: seconds) }
        func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? { await client.stillThere(at: port, seconds: seconds) }
        var onGone: (() -> Void)? { get { client.onGone } set { client.onGone = newValue } }
        var own: OmlxOwn? { client.own }
        var other: OmlxOther? { client.other }
        var onChange: ((CodeOmlx) -> Void)? { get { client.onChange } set { client.onChange = newValue } }
        func find(port asked: Int?) async -> CodeOmlx { await client.find(port: asked == nil ? nil : port) }
        func load(_ model: String) async -> CodeOmlx { await client.load(model) }
    }
}

/// The set-up on this Mac in dev builds. Only the copies that the owner opens by hand load from GitHub and Hugging Face. Every other dev run finds nobody
/// there and can install nothing, or it has what this names:
///   CAPIZ_SETUP_FAKE={…}         the line that tests/setup/kit/fake_setup.py prints: one server on this Mac with a small oMLX and two small models
///   CAPIZ_SETUP_REAL=1           GitHub and Hugging Face as in the everyday app, to try the whole way with the harness: loads about 6 GB
///   CAPIZ_OTHER_PORT=8124        the only port where another engine may be (tests/setup/kit/fake_engine.py --away), also when a port is typed
/// Without the last one no dev run asks a program of this Mac whether it is an engine.
enum DevSetup {
    static var others: SetupOther.Places {
        let port = AppPaths.devEnvironment("CAPIZ_OTHER_PORT")
        return port == nil && DevCode.isTryCopy ? .mac : .only(port.flatMap(Int.init))
    }

    static func parts(_ data: URL, _ runner: CodeRunner) -> (EngineInstall, ModelStore) {
        var engine = EngineInstall.Source.gitHub, models = ModelStore.Source.huggingFace, catalog = SetupCatalog.models
        if let line = AppPaths.devEnvironment("CAPIZ_SETUP_FAKE") {
            guard let one = EngineInstall.Source.fake(Data(line.utf8)), let more = ModelStore.Source.fake(Data(line.utf8)) else { fatalError("CAPIZ_SETUP_FAKE can't be read") }
            (engine, models, catalog) = (one, more.source, more.catalog)
        } else if !DevCode.isTryCopy, AppPaths.devEnvironment("CAPIZ_SETUP_REAL") != "1" {
            (engine.hosts.stand, models.hosts.stand) = (DevCode.nowhere, DevCode.nowhere)
        }
        return (EngineInstall(data: data, runner: runner, source: engine), ModelStore(data: data, catalog: catalog, source: models))
    }

    static func join(_ own: OmlxOwn, _ omlx: OmlxFinding) { ((omlx as? DevCode.OnePort)?.client ?? omlx as? OmlxClient)?.own = own }
}

/// The "Chat" section in dev builds. Only the copies that the owner opens by hand have the internet and the microphone. Every other dev run has none,
/// or the internet that this names:
///   CAPIZ_CHAT_WEB={…}           the line that tests/chat/kit/fake_web.py prints: every name ending in .example is there
///   CAPIZ_CHAT_SEARCH=8125       the port of tests/chat/kit/fake_tavily.py, the stand-in for the search services of the owner
enum DevChat {
    /// Without the port a dev run asks where nobody listens, also with a real key in its data folder.
    static var services: [ChatSearcher.Place] {
        guard let port = AppPaths.devEnvironment("CAPIZ_CHAT_SEARCH") else { return DevCode.isTryCopy ? ChatSearcher.Place.real : onMac(DevCode.nowhere) }
        return onMac(UInt16(port).map(Int.init) ?? DevCode.nowhere)
    }
    private static func onMac(_ port: Int) -> [ChatSearcher.Place] {
        ChatSearcher.Place.real.map { ChatSearcher.Place(service: $0.service, url: URL(string: "http://127.0.0.1:\(port)\($0.url.path)")!) }
    }

    static var internet: ChatWeb.Places {
        let none = ChatWeb.Places(resolve: { _ in [] }, own: { [] }, isPublic: { _, _ in false }, port: 1, anchor: nil, seconds: 1)
        guard let line = AppPaths.devEnvironment("CAPIZ_CHAT_WEB") else { return DevCode.isTryCopy ? .internet : none }
        guard let web = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any], let port = (web["port"] as? Int).flatMap(UInt16.init(exactly:)),
              let file = web["cert"] as? String, let data = try? Data(contentsOf: URL(fileURLWithPath: file)), let anchor = SecCertificateCreateWithData(nil, data as CFData),
              let mac = ChatAddress("127.0.0.1") else { return none }
        return ChatWeb.Places(resolve: { $0.hasSuffix(".example") ? [mac] : [] }, own: ChatNet.own, isPublic: { $0 == mac || ChatAddress.isPublic($0, own: $1) },
                              port: port, anchor: anchor, seconds: ChatLimit.fetchSeconds)
    }

    static func voice() -> ChatVoicing { DevCode.isTryCopy ? ChatVoice() : NoVoice() }

    /// A Mac that can't listen and has no voices.
    private final class NoVoice: ChatVoicing {
        let state = ChatVoiceState(can: .no, language: "en-US")
        var onChange: ((ChatVoiceState) -> Void)?
        var onHeard: ((String, String, Bool) -> Void)?
        var onLevel: ((String, Double) -> Void)?
        func use(language: String, voice: String, rate: Double) {}
        @MainActor func listen(_ chat: String) async -> ChatError? { ChatError(.voice_no) }
        func stop() {}
        @MainActor func load(_ language: String) async -> ChatError? { ChatError(.voice_no) }
        func read(_ parts: [String], language: String, as reading: ChatVoiceState.Reading) -> ChatError? { ChatError(.voice_no) }
        func quiet() {}
    }
}
#else
/// Release builds (security round, sec-local-2): no harness, no private pasteboard, no queued answers; nothing here
/// reads the environment.
enum DevHarness {
    static let isEnabled = false
    static var pasteboard: NSPasteboard { NSPasteboard.general }
    static func takeMenuAutoSelect() -> String? { nil }
    static func recordMenu(ids: [String], enabled: [String], chosen: String?, auto: Bool, checked: [String] = [], headers: [String] = [],
                           subtitles: [String: String] = [:]) {}
    static func recordNotify(userInfo: [String: Any], identifier: String?, kind: String = "", decision: String = "post") {}
    static var notifyFocusOverride: Bool? { nil }
    static func takeAlertAnswer() -> String? { nil }
    static func recordAlert(_ alert: [String: Any]) {}
    static func recordApprovalNotice(title: String, body: String) {}
    static func takeRecorderAnswer() -> Any? { nil }
    static func takeSavePanelAutoPath() -> URL? { nil }
    static func takeOpenPanelPaths() -> [URL]? { nil }
    static func takeConfirmAnswer() -> Bool? { nil }
    static func recordConfirm(kind: String, title: String, message: String, answer: Bool) {}
    static func recordExternal(url: URL, via: String, asked: Bool) {}
    static func recordOpen(path: String, op: String) {}
    static func fakeLookup(_ host: String) -> AddressClass.Lookup? { nil }
    // Stage 3 (N3): no capture fixture, never "inactive" by harness, nothing recorded.
    static func takeCaptureFake() -> (image: CGImage, kind: String, app: String?)? { nil }
    static func captureSimulatesInactive() -> Bool { false }
    static func recordQuickLook(_ info: [String: Any]) {}
}
#endif
