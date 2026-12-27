import AppKit
#if !HS_DEV
import QuickLookUI
#endif
import Security
import UniformTypeIdentifiers
import UserNotifications
import WebKit

/// JS -> native calls. The page calls `await window.webkit.messageHandlers.hs.postMessage({op, ...})`
/// and receives the reply value (or a rejected promise carrying the error string).
final class NativeBridge: NSObject, WKScriptMessageHandlerWithReply {
    weak var webView: WKWebView?
    weak var windowController: MainWindowController?

    let localStore: DataStore
    private var sessionStore: [String: Any] = [:]
    let sockets: WebSocketBridge
    let localFiles: LocalFileRegistry
    let gateway: GatewayService
    /// Capiz: staged attachments under `<data>/attachments` (files.* ops).
    let attachments: AttachmentStore
    /// Extra handlers registered by feature modules (quick-ask, capture, …).
    var extraHandlers: [String: (_ body: [String: Any], _ reply: @escaping (Any?, String?) -> Void) -> Void] = [:]

    init(localStore: DataStore, sockets: WebSocketBridge, localFiles: LocalFileRegistry, gateway: GatewayService) {
        self.localStore = localStore
        self.sockets = sockets
        self.localFiles = localFiles
        self.gateway = gateway
        self.attachments = AttachmentStore(localFiles: localFiles)
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard let body = message.body as? [String: Any], let op = body["op"] as? String else {
            replyHandler(nil, "Malformed bridge message")
            return
        }
        // Only our own bundled pages (hermes-studio://app), in the main frame, may use the bridge.
        // (An inline frame such as `srcdoc` can inherit our origin; it must never reach native ops.)
        let origin = message.frameInfo.securityOrigin
        // Security round (sec-local-4): the frame must also be showing the app page itself (never a proxied or user
        // file, which share the origin), and every refusal is logged.
        let framePath = message.frameInfo.request.url?.path ?? ""
        guard message.frameInfo.isMainFrame,
              origin.protocol == AppSchemeHandler.scheme, origin.host == AppSchemeHandler.host,
              MainWindowController.isAppPagePath(framePath) else {
            SecurityLog.note("bridge", "refused op \(String(op.prefix(40))) from \(message.frameInfo.isMainFrame ? "main frame" : "a subframe") \(origin.protocol)://\(origin.host)\(String(framePath.prefix(60)))")
            replyHandler(nil, "Bridge refused for this origin")
            return
        }
        handle(op: op, body: body, reply: replyHandler)
    }

    // MARK: - Dispatch

    private func handle(op: String, body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        switch op {
        // Storage (chrome.storage.* shim)
        case "storage.get":
            let keys = body["keys"] as? [String]
            reply(store(for: body)?.get(keys) ?? sessionGet(keys), nil)
        case "storage.set":
            // Security round: `hs.native.*` keys are set only by native code (e.g. the GPT-Live WebRTC opt-in, which
            // needs a native confirm), never by page script.
            let items = (body["items"] as? [String: Any] ?? [:]).filter { !Self.isNativeOnlyKey($0.key) }
            if let store = store(for: body) {
                broadcast(area: area(body), changes: store.set(items))
            } else {
                broadcast(area: "session", changes: sessionSet(items))
            }
            reply(true, nil)
        case "storage.remove":
            let keys = (body["keys"] as? [String] ?? []).filter { !Self.isNativeOnlyKey($0) }
            if let store = store(for: body) {
                broadcast(area: area(body), changes: store.remove(keys))
            } else {
                broadcast(area: "session", changes: sessionRemove(keys))
            }
            reply(true, nil)
        case "storage.clear":
            if let store = store(for: body) {
                let keys = Array(store.get(nil).keys).filter { !Self.isNativeOnlyKey($0) }
                broadcast(area: area(body), changes: store.remove(keys))
            } else {
                broadcast(area: "session", changes: sessionRemove(Array(sessionStore.keys)))
            }
            reply(true, nil)
        case "storage.bytesInUse":
            reply(store(for: body)?.bytesInUse(body["keys"] as? [String]) ?? 0, nil)

        // WebSockets
        case "ws.open":
            let error = sockets.open(id: body["id"] as? String ?? "",
                                     urlString: body["url"] as? String ?? "",
                                     protocols: body["protocols"] as? [String] ?? [],
                                     headers: body["headers"] as? [String: String] ?? [:])
            reply(error == nil, error)
        case "ws.send":
            sockets.send(id: body["id"] as? String ?? "", text: body["text"] as? String, base64: body["base64"] as? String)
            reply(true, nil)
        case "ws.close":
            sockets.close(id: body["id"] as? String ?? "", code: body["code"] as? Int, reason: body["reason"] as? String)
            reply(true, nil)

        // App / shell
        case "log":
            // Security round (sec-local-10): one line per message, control characters escaped, at most ~2 KB, tagged
            // as page text, so page script can't forge a native log line (e.g. the guard's "GUARD ON").
            let level = body["level"] as? String ?? "info"
            let text = "[page] " + SecurityLog.clean(body["message"] as? String ?? "", max: 2000)
            if level == "error" { Log.error(text) } else { Log.info(text) }
            reply(true, nil)
        case "app.info":
            reply(appInfo(), nil)
        case "shell.openExternal":
            if let s = body["url"] as? String, let url = URL(string: s),
               let scheme = url.scheme?.lowercased(), ["http", "https", "mailto"].contains(scheme) {
                // Capiz (Stage 2): in the read-only test a local page (the gateway listener, under any
                // spelling: http://, IP literals, *.localhost) is not handed to the browser, where it would reach
                // Hermes outside the guard (f0fix RG-7).
                if ReadOnlyGuard.checkExternalOpen(url, via: "shell.openExternal") != nil {
                    reply(false, "Read-only live test: this address isn't opened in the browser (local addresses and plain http stay closed).")
                    return
                }
                // Security round (sec-web-3): local, LAN, tailnet, IP-literal and plain-http links ask first (Cancel is
                // the default); user info is refused; other links open only right after a click, else they ask.
                ExternalOpener.open(url, via: "shell.openExternal", window: windowController?.window) { opened, message in
                    reply(opened, opened ? nil : message)
                }
            } else {
                reply(false, "Only http(s) and mailto links can be opened")
            }
        case "shell.reveal":
            if let path = body["path"] as? String {
                let started = DispatchTime.now()
                // sec-fix4 (rck3-6): Capiz reveals only right after a click (Reveal in Finder buttons, menu items), one
                // reveal per click, decided before anything looks at the disk: page script can't test paths in the
                // background. The answer doesn't depend on the path.
                guard UserIntent.takeActivation(Self.openActivationWindow) else {
                    SecurityLog.note("open", "refused to reveal without a click")
                    Self.refuseOpen(Self.noClickOpenFailure, startedAt: started, reply: reply)
                    return
                }
                let url = URL(fileURLWithPath: (path as NSString).expandingTildeInPath)
                // fix3 (M1): in the read-only test nothing inside a Hermes home is shown in Finder (Finder may write
                // .DS_Store into Hermes' folders). Counted as refusedNative. sec-fix4 (rck3-5): answered like every other
                // refusal (the generic answer, after the same delay), so the guard's answer can't tell a present item from
                // a missing one; the reason is in SecurityLog and the guard's counters.
                var isDir: ObjCBool = false
                let exists = FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir)
                if ReadOnlyGuard.checkLocalOpen(path: url.standardizedFileURL.resolvingSymlinksInPath().path, isDirectory: isDir.boolValue,
                                                reveal: true, roots: hermesFolderRoots()) != nil {
                    SecurityLog.note("open", "read-only test: refused to reveal an item in a Hermes folder")
                    Self.refuseOpen(Self.genericOpenFailure, startedAt: started, reply: reply)
                    return
                }
                // Security round (sec-local-12): the same answer whether the path is missing or refused, so page script
                // learns nothing about which paths exist; symlinks are shown as themselves. sec-fix3 (rck2-2): every
                // refusal is noted once and answered after the same delay; SecurityLog is not readable by page script.
                if exists, Self.safeLocalItem(url) != nil {
                    if DevHarness.isEnabled {
                        DevHarness.recordOpen(path: url.path, op: "shell.reveal")
                        Log.info("reveal (dev, not shown in Finder)")
                    } else {
                        NSWorkspace.shared.activateFileViewerSelecting([url])
                    }
                    reply(true, nil)
                } else {
                    SecurityLog.note("open", exists ? "refused to reveal an item that is not a plain file or folder of this user" : "refused to reveal a missing item")
                    Self.refuseOpen(Self.genericOpenFailure, startedAt: started, reply: reply)
                }
            } else { reply(false, "Missing path") }
        case "clipboard.writeText":
            // Dev builds use a private pasteboard so tests never touch the user's clipboard.
            let board = DevHarness.pasteboard
            board.clearContents()
            board.setString(body["text"] as? String ?? "", forType: .string)
            reply(true, nil)
        case "clipboard.readText":
            // rev-guard-1: no page code reads the clipboard; only dev builds answer (their private pasteboard, for the
            // harness's Copy-button checks). Release builds never hand the user's clipboard to page script.
            guard DevHarness.isEnabled else { reply(nil, "Not available"); return }
            reply(DevHarness.pasteboard.string(forType: .string) ?? "", nil)
        case "notify":
            // Capiz (notify contract): sessionId / profile / page / params say what a click opens (NotifyRoute).
            // sec-fix5 (strict rule): `kind: "approval"` marks the "Waiting for your approval" notice, whose body is the
            // request's description or command: shown with every non-ASCII character as a visible ⟦U+…⟧ marker.
            // Stage 3 (N1): Notifier decides (kind switch, mute, focus, rate limits; NotifyText) and posts or records.
            Notifier.shared.notify(body: body, title: body["title"] as? String ?? "Capiz", text: body["body"] as? String ?? "",
                                   identifier: NotifyRoute.identifier(body["id"]), route: NotifyRoute.userInfo(from: body),
                                   approval: (body["kind"] as? String) == "approval")
            reply(true, nil)
        case "notify.clear":
            // Stage 3 (N1): `{ids?: [≤ 200 chars] (≤ 50), sessionId?, page?}` → `{removed}`.
            let ids = ((body["ids"] as? [Any]) ?? []).prefix(50).compactMap { NotifyRoute.identifier($0) }
            Notifier.shared.clear(ids: ids, sessionId: NotifyRoute.sessionId(body["sessionId"]), page: NotifyRoute.pageId(body["page"])) {
                reply(["removed": $0], nil)
            }
        case "notify.status":
            Notifier.shared.status { reply($0, nil) }
        case "notify.request":
            // Only Settings' "Show banners…" button asks: a real click first, so page script can't raise the macOS prompt.
            guard UserIntent.recent(10) else {
                SecurityLog.note("notify", "refused notify.request without a click")
                Notifier.shared.status { reply($0, nil) }
                return
            }
            Notifier.shared.request { reply($0, nil) }
        case "notify.openSystemSettings":
            guard UserIntent.recent(10) else {
                SecurityLog.note("notify", "refused notify.openSystemSettings without a click")
                reply(false, nil)
                return
            }
            reply(Notifier.shared.openSystemSettings(), nil)
        case "extras.get":
            // Stage 3 (N3): runtime.capture comes from CaptureService (AppLifetime keeps a placeholder).
            reply(Self.withCaptureRuntime(AppLifetime.shared.extrasState()), nil)
        case "extras.set":
            AppLifetime.shared.setExtras(patch: body["patch"]) { value, error in reply(Self.withCaptureRuntime(value), error) }
        case "extras.recordShortcut":
            // Stage 3 (N2): Settings › Desktop › Change…: the native recorder sheet, only right after that click.
            guard UserIntent.recent(10) else {
                SecurityLog.note("extras", "refused extras.recordShortcut without a click")
                reply(NSNull(), nil)
                return
            }
            QuickAskController.shared.recordShortcut(window: windowController?.window) { result in
                // N2 fix (N2S-2): the recorded shortcut is stored natively; extras.set refuses a new key from page script.
                if let object = result?["shortcut"], let shortcut = ExtrasSettings.shortcut(object) {
                    AppLifetime.shared.storeRecordedShortcut(shortcut)
                }
                reply(result ?? NSNull(), nil)
            }
        case "app.status":
            // Stage 3 (N1): what the Chat menu (and N2's menu bar icon) show; validated, bounded, ≤ 4 per second.
            if !AppLifetime.shared.status.accept(body, now: ProcessInfo.processInfo.systemUptime) {
                if DevHarness.isEnabled { Log.info("app.status ignored (more than \(AppStatusIntake.maxPerSecond) per second or malformed)") }
            } else {
                // Stage 3 (N2): the menu bar icon and an open quick-ask panel follow the new snapshot (no timers).
                StatusItemController.shared.refresh()
                QuickAskController.shared.statusChanged()
            }
            reply(true, nil)
        case "quickask.open":
            // Stage 3 (N2): Settings' "Try it" (and page links to quick ask): only right after a click in the window; the
            // text becomes an unsent draft (≤ 6000 characters, cleaned), the agent a served profile name.
            guard UserIntent.recent(10) else {
                SecurityLog.note("quickask", "refused quickask.open without a click")
                reply(false, nil)
                return
            }
            let text = (body["text"] as? String).map { String($0.prefix(QuickAskModel.draftCap * 2)) }
            QuickAskController.shared.show(source: "page", text: text, agent: NotifyRoute.profileName(body["agent"]))
            reply(true, nil)
        case "quickask.event":
            // Stage 3 (N2): the quick-ask runner's events, closed key set, ≤ 4 KB of text; only the run the panel started.
            let allowed: Set<String> = ["op", "id", "kind", "sessionId", "agent", "text", "title", "what", "code", "message"]
            if body.keys.contains(where: { !allowed.contains($0) }) {
                SecurityLog.note("quickask", "quickask.event with unknown fields ignored", quiet: true)
                reply(true, nil)
                return
            }
            QuickAskController.shared.receive(body)
            reply(true, nil)
        // Stage 3 (N3): drag and drop, screen capture, Quick Look (EXTRAS §E5-§E7, DESIGN-3 §9.5-§9.6, §11.3).
        case "drop.folderList":
            // `{listToken}` → `{name, count, text}`: names and sizes of a dropped folder (one-time token, 2 minutes).
            guard let drops = windowController?.dropCoordinator else { reply(nil, "This list is no longer available."); return }
            // Stage 3 (N4, N3S-4): DropIntake checks only the dropped folder itself; a folder that holds a never-attach
            // root (keys, Keychains, a Hermes home, Capiz's data) where the list would show its contents is not listed.
            guard let raw = body["listToken"] as? String, raw.count <= 64, let entry = drops.folderTokens.take(raw) else {
                reply(nil, "This list is no longer available.")
                return
            }
            if Self.folderHoldsListedRoot(entry.path, roots: drops.environment().sensitiveRoots) {
                SecurityLog.note("drop", "folder list refused: private folder inside", quiet: true)
                reply(nil, Self.privateFolderListRefusal)
                return
            }
            let again = drops.folderTokens.issue(path: entry.path, dev: entry.dev, ino: entry.ino, name: entry.name)
            drops.folderList(token: again, completion: reply)
        case "capture.status":
            reply(CaptureService.shared.status(), nil)
        case "capture.start":
            // `{for: 'composer'|'quickask'}`: only right after a real click in Capiz (UserIntent; DESIGN-3 §14), then the
            // system picker (release) or the dev fixture, then the native preview sheet. No target, no repeat.
            let target = body["for"] as? String ?? ""
            guard CaptureService.targets.contains(target) else { reply(CaptureService.refusal("failed"), nil); return }
            guard UserIntent.recent(10) else {
                SecurityLog.note("capture", "refused capture.start without a click")
                reply(CaptureService.refusal("not_active"), nil)
                return
            }
            let panel = QuickAskController.shared
            CaptureService.shared.start(for: target, parent: target == "quickask" ? panel.panelWindow : windowController?.window,
                                        panelVisible: panel.visible) { reply($0, nil) }
        case "capture.discard":
            // `{id, sent?}`: only captures (meta origin "capture"); kept 7 days when sent and Settings says so.
            let id = body["id"] as? String
            attachments.discardCapture(id: id, sent: body["sent"] as? Bool ?? false, keep: AppLifetime.shared.settings.captureKeep) { ok in
                if ok, let id = AttachmentStore.validId(id) { CaptureService.shared.forget(id) }
                reply(ok, nil)
            }
        case "capture.clearAll":
            // Settings' "Delete screen captures (n)…": only right after that click, and only after the native confirm.
            guard UserIntent.recent(10) else {
                SecurityLog.note("capture", "refused capture.clearAll without a click")
                reply(["removed": 0, "declined": true], nil)
                return
            }
            let count = attachments.capturesCount()
            guard count > 0 else { reply(["removed": 0], nil); return }
            ConfirmPrompt.ask(window: windowController?.window, title: "Delete \(count) screen capture\(count == 1 ? "" : "s") from Capiz?",
                              message: "Copies Hermes already has stay with their chats.", confirmTitle: "Delete", kind: "capture-clear") { [weak self] yes in
                guard yes, let self else { reply(["removed": 0, "declined": true], nil); return }
                self.attachments.clearCaptures { removed in reply(["removed": removed], nil) }
            }
        case "quicklook.preview":
            quickLook(body["token"], reply: reply)
        case "badge":
            // Capiz: Dock badge ('' or null clears). Stage 3 (N1): Settings' Dock badge "Off" keeps it clear.
            let text = (body["text"] as? String ?? (body["text"] as? NSNumber)?.stringValue ?? "")
                .trimmingCharacters(in: .whitespacesAndNewlines)
            let badgeOff = AppLifetime.shared.settings.dockBadge == "off"
            let label: String? = text.isEmpty || badgeOff ? nil : String(DisplayText.singleLine(text).prefix(8))
            if label != NSApp.dockTile.badgeLabel {
                NSApp.dockTile.badgeLabel = label
                // Capiz: dev builds log each badge change (the label is a count, not message content).
                if DevHarness.isEnabled { Log.info(label.map { "badge set \($0)" } ?? "badge cleared") }
            }
            reply(true, nil)
        case "menu.popup":
            // Capiz: a real NSMenu (e.g. a chat row's context menu); resolves with the chosen id or null.
            popUpMenu(body, reply: reply)
        case "shell.openPath":
            openPath(body["path"] as? String, reply: reply)

        // Capiz: staged attachment files
        case "files.put":
            attachments.put(name: body["name"] as? String, base64: body["base64"] as? String, mime: body["mime"] as? String,
                            completion: reply)
        case "files.replace":
            attachments.replace(id: body["id"] as? String, base64: body["base64"] as? String, mime: body["mime"] as? String,
                                completion: reply)
        case "files.get":
            attachments.get(id: body["id"] as? String, completion: reply)
        case "files.delete":
            attachments.delete(id: body["id"] as? String, completion: reply)
        case "files.list":
            attachments.list(completion: reply)
        case "dialog.saveFile":
            saveFile(body, reply: reply)
        case "dialog.openFiles":
            openFiles(body, reply: reply)
        case "secrets.wrappingKey":
            reply(Self.wrappingKeyBase64(), nil)
        // rev-guard-1: `file.token {path}` is gone. It registered any path the page named, so page script could read
        // any local file through hermes-studio://app/__file/<token>. Tokens now come only from files the user chose
        // (dialog.openFiles) and from Capiz's own attachments folder (files.put / files.replace).

        // Window
        case "window.setTitle":
            // sec-agent-8: no bidi overrides or zero-width characters in the native window title.
            // Stage 3 (N1, DESIGN-3 §10.2/§11.3): an optional `subtitle` (one line, NotifyText.clean, ≤ 80).
            let subtitle = NotifyText.clean(String((body["subtitle"] as? String ?? "").prefix(1000)), max: 80)
            windowController?.setSessionTitle(String(DisplayText.strippingInvisibles(body["title"] as? String ?? "").prefix(300)), subtitle: subtitle)
            reply(true, nil)
        case "window.setAppearance":
            // Accepts `dark: bool` or the hs:appearance shape `mode: 'dark'|'light'|'system'`.
            var dark = body["dark"] as? Bool
            var followSystem = false
            if dark == nil, let mode = (body["mode"] as? String)?.lowercased() {
                if mode == "dark" { dark = true } else if mode == "light" { dark = false } else if mode == "system" { followSystem = true }
            }
            windowController?.applyAppearance(background: body["background"] as? String, dark: dark, followSystem: followSystem)
            if DevHarness.isEnabled {
                Log.info("window.setAppearance background=\(body["background"] as? String ?? "-") dark=\(dark.map { String($0) } ?? "-") system=\(followSystem)")
            }
            reply(true, nil)
        case "startup.ready":
            // The page: what the startup opening covers may be seen (HOOKS.md, "The startup opening"). No arguments; saying
            // it again, or without an opening, does nothing.
            windowController?.opening?.pageIsReady()
            reply(true, nil)
        case "window.setSidebarVisible":
            windowController?.sidebarVisibilityChanged(body["visible"] as? Bool ?? true)
            reply(true, nil)
        case "window.setSections":
            // Fixed words and flags, and tooltips that are cleaned like a notice (SectionState).
            windowController?.setSections(SectionState(body))
            reply(true, nil)

        // Gateway
        case "gateway.identify":
            gateway.identify(refresh: body["refresh"] as? Bool ?? false) { reply($0, nil) }
        case "gateway.discover":
            gateway.discover { reply($0, nil) }
        case "gateway.status":
            gateway.status(refresh: body["refresh"] as? Bool ?? true) { reply($0, nil) }
        case "gateway.start":
            gateway.startIfNeeded { reply($0, nil) }
        // Capiz (Stage 2)
        case "gateway.download":
            gatewayDownload(body, reply: reply)
        case "backups.list":
            backupsList(body, reply: reply)

        // Security round
        case "security.report":
            // The page reports what it saw (CSP violations, refused peer connections): counted and logged, capped.
            let kind = ["csp", "webrtc"].contains(body["kind"] as? String ?? "") ? (body["kind"] as! String) : "page"
            let detail = [body["directive"], body["blocked"], body["detail"]].compactMap { $0 as? String }.joined(separator: " ")
            SecurityLog.note(kind, String(detail.prefix(240)))
            reply(true, nil)
        case "security.status":
            // sec-fix3 (rck2-2): no counters and no events for page script (they would tell it which refusals happened,
            // e.g. whether a path exists). The user sees them in a native sheet (`security.showLog`); the dev harness
            // reads SecurityLog directly (`security`).
            var status: [String: Any] = ["blockedLog": "native"]
            status["webRTC"] = ReadOnlyGuard.webRTCState
            status["voiceWebRTCAllowed"] = localStore.get([Self.voiceWebRTCKey])[Self.voiceWebRTCKey] as? Bool ?? false
            status["devBuild"] = AppPaths.isDevBuild
            status["readOnly"] = ReadOnlyGuard.isEnabled
            // sec-fix7 (rck6-1): whether approval cards may offer "This chat" / "Always" for requests Hermes marks risky.
            status["offerAlwaysRisky"] = localStore.get([Self.offerAlwaysRiskyKey])[Self.offerAlwaysRiskyKey] as? Bool ?? false
            reply(status, nil)
        case "security.showLog":
            // sec-fix3 (rck2-2): Settings' "Show blocked attempts…" button. Only right after a click in the window; the
            // counts and events are drawn by native code and never returned to the page (the answer is shown or not).
            guard UserIntent.recent(10) else { reply(false, "Click Show blocked attempts to see them."); return }
            SecurityLogSheet.show(window: windowController?.window)
            reply(true, nil)
        case "voice.webrtc.set":
            setVoiceWebRTC(enabled: body["enabled"] as? Bool ?? false, reply: reply)
        case "approvals.policy.set":
            // sec-fix7 (rck6-1): Settings' "Offer “Always” for commands Hermes marks as risky" (native confirm to turn on).
            setOfferAlwaysRisky(enabled: body["offerAlwaysRisky"] as? Bool ?? false, reply: reply)
        case "voice.begin":
            // A GPT-Live session may create one peer connection only right after the user clicked (the preload's guard
            // takes a 20 s lease from this answer), and only when the user allowed GPT-Live at launch.
            let allowed = ReadOnlyGuard.webRTCState == "voice"
            let gesture = UserIntent.recent(10)
            if !(allowed && gesture) { SecurityLog.note("webrtc", "voice.begin refused (allowed: \(allowed), recent click: \(gesture))") }
            reply(["ok": allowed && gesture, "allowed": allowed, "gesture": gesture], nil)

        default:
            if let handler = extraHandlers[op] {
                handler(body, reply)
            } else {
                reply(nil, "Unknown bridge op: \(op)")
            }
        }
    }

    /// Stage 3 (N2): Start Hermes from a native surface (the quick-ask panel's button, the menu bar's item), always on
    /// a click; the same start path as `gateway.start` (refused under the read-only guard and with a mock home).
    func startGatewayFromNative(_ completion: @escaping ([String: Any]) -> Void) {
        gateway.startIfNeeded(completion)
    }

    /// 32 random bytes kept in `<data>/secrets.key` (owner read/write only), created on first use.
    static func wrappingKeyBase64() -> String? {
        let url = AppPaths.dataDirectory.appendingPathComponent("secrets.key")
        if let data = try? Data(contentsOf: url), data.count == 32 { return data.base64EncodedString() }
        var bytes = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else { return nil }
        let data = Data(bytes)
        FileManager.default.createFile(atPath: url.path, contents: data, attributes: [.posixPermissions: 0o600])
        return data.base64EncodedString()
    }

    // MARK: - Storage helpers

    private func area(_ body: [String: Any]) -> String { (body["area"] as? String) ?? "local" }

    private func store(for body: [String: Any]) -> DataStore? {
        area(body) == "session" ? nil : localStore   // "sync" and "managed" map to local
    }

    private func sessionGet(_ keys: [String]?) -> [String: Any] {
        guard let keys else { return sessionStore }
        return sessionStore.filter { keys.contains($0.key) }
    }

    private func sessionSet(_ items: [String: Any]) -> [DataStore.Change] {
        items.map { key, value in
            let old = sessionStore[key]
            sessionStore[key] = value
            return DataStore.Change(key: key, oldValue: old, newValue: value)
        }
    }

    private func sessionRemove(_ keys: [String]) -> [DataStore.Change] {
        keys.compactMap { key in
            sessionStore.removeValue(forKey: key).map { DataStore.Change(key: key, oldValue: $0, newValue: nil) }
        }
    }

    private func broadcast(area: String, changes: [DataStore.Change]) {
        guard !changes.isEmpty, let webView else { return }
        var payload: [String: Any] = [:]
        for change in changes {
            var entry: [String: Any] = [:]
            if let old = change.oldValue { entry["oldValue"] = old }
            if let new = change.newValue { entry["newValue"] = new }
            payload[change.key] = entry
        }
        guard let data = try? JSONSerialization.data(withJSONObject: payload),
              let json = String(data: data, encoding: .utf8) else { return }
        let areaName = area == "sync" ? "local" : area
        webView.evaluateJavaScript("window.__hsStorage && window.__hsStorage._changed(\(json), '\(areaName)');", completionHandler: nil)
    }

    // MARK: - Shell helpers

    private func appInfo() -> [String: Any] {
        let info = Bundle.main.infoDictionary ?? [:]
        return [
            "name": "Capiz",
            "version": info["CFBundleShortVersionString"] as? String ?? "0.0.0",
            "build": info["CFBundleVersion"] as? String ?? "0",
            "platform": "macos",
            "arch": "arm64",
            "osVersion": ProcessInfo.processInfo.operatingSystemVersionString,
            "dataDirectory": AppPaths.dataDirectory.path,
            "hermesHome": AppPaths.hermesHome.path,
        ]
    }

    /// The shown title and body of a notice as the security round set them (sec-fix3 rck2-1, sec-fix5, sec-fix7): no
    /// hidden or reordering characters (DisplayText, by Unicode property); an approval notice keeps only printable ASCII
    /// (every other character a visible ⟦U+…⟧ marker, StrictText) and marks every place where Hermes may have deleted text
    /// without a marker (⟦Hermes may have hidden text here⟧, HermesSites). Stage 3's Notifier uses it for `kind:
    /// "approval"` unchanged; every other kind goes through NotifyText.
    static func noticeText(title: String, body: String, approval: Bool) -> (title: String, body: String) {
        let shownTitle = String((approval ? StrictText.marked(DisplayText.singleLine(title)) : DisplayText.singleLine(title)).prefix(200))
        let shownBody = approval
            ? String(HermesSites.marked(body).prefix(1000))
            : String(body.split(separator: "\n", omittingEmptySubsequences: false)
                .map { DisplayText.strippingInvisibles(String($0)) }.joined(separator: "\n").prefix(1000))
        return (shownTitle, shownBody)
    }

    /// The content of a notification Notifier posts (release builds). Its texts are already cleaned: `NotifyText.Output`
    /// for every kind, which for `kind: "approval"` carries `noticeText`'s strict form (S7, sec-fix5).
    static func notificationContent(shownTitle: String, shownSubtitle: String, shownBody: String) -> UNMutableNotificationContent {
        let content = UNMutableNotificationContent()
        content.title = shownTitle
        content.subtitle = shownSubtitle
        content.body = shownBody
        return content
    }

    /// " (opens a chat)" / " (opens page kanban)" / "" for the dev log line (the page id is not user content).
    static func notifyTargetLabel(_ route: [String: Any]) -> String {
        if let page = route["page"] as? String { return " (opens page \(page))" }
        if route["sessionId"] != nil { return " (opens a chat)" }
        return ""
    }

    // MARK: - Context menu (Capiz)

    /// Target for the items of a `menu.popup` menu; remembers which id was picked.
    private final class MenuPick: NSObject {
        var chosen: String?
        @objc func pick(_ sender: NSMenuItem) { chosen = sender.representedObject as? String }
    }

    /// `menu.popup {items: [{id, title, enabled?, separator?}], x?, y?}` → the chosen id, or null when dismissed.
    /// x/y are page (CSS) coordinates in the web view; without them the menu opens at the mouse pointer.
    /// True while a context menu is tracking; a second menu.popup meanwhile answers null instead of nesting.
    private var menuInFlight = false

    private func popUpMenu(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        guard !menuInFlight else { reply(NSNull(), nil); return }
        let menu = NSMenu()
        menu.autoenablesItems = false
        let picker = MenuPick()
        var enabledIds = Set<String>()
        var ids: [String] = []
        var checkedIds: [String] = []
        var headers: [String] = []
        var subtitles: [String: String] = [:]
        for raw in ((body["items"] as? [Any]) ?? []).prefix(64) {
            guard let item = raw as? [String: Any] else { continue }
            if item["separator"] as? Bool == true {
                if let last = menu.items.last, !last.isSeparatorItem { menu.addItem(.separator()) }
                continue
            }
            // Capiz (Stage 2): `header: true` is a disabled section title (no id needed).
            if item["header"] as? Bool == true {
                if let title = (item["title"] as? String).map(DisplayText.singleLine)?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty {
                    menu.addItem(NSMenuItem.sectionHeader(title: String(title.prefix(120))))
                    headers.append(String(title.prefix(120)))
                }
                continue
            }
            guard let id = item["id"] as? String, !id.isEmpty,
                  let title = (item["title"] as? String).map(DisplayText.singleLine)?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty else { continue }
            let entry = NSMenuItem(title: String(title.prefix(120)), action: #selector(MenuPick.pick(_:)), keyEquivalent: "")
            entry.target = picker
            entry.representedObject = id
            entry.isEnabled = item["enabled"] as? Bool ?? true
            // Capiz (Stage 2): `checked: true` shows the standard check mark.
            if item["checked"] as? Bool == true { entry.state = .on; checkedIds.append(id) }
            // A disabled item's reason (kit menus send it as toolTip; the title also carries it after " — ").
            if let tip = (item["toolTip"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !tip.isEmpty {
                entry.toolTip = String(tip.prefix(200))
            }
            // Stage 3 (N1, DESIGN-3 §10.2): an optional second line (one line, NotifyText.clean, ≤ 120), drawn as the
            // item's subtitle on macOS 14.4+; earlier it becomes the tooltip, but never replaces a disabled reason.
            if let raw = item["subtitle"] as? String {
                let subtitle = NotifyText.clean(String(raw.prefix(1000)), max: 120)
                if !subtitle.isEmpty {
                    if #available(macOS 14.4, *) { entry.subtitle = subtitle }
                    else if entry.toolTip == nil { entry.toolTip = subtitle }
                    subtitles[id] = subtitle
                }
            }
            if entry.isEnabled { enabledIds.insert(id) }
            ids.append(id)
            menu.addItem(entry)
        }
        while let last = menu.items.last, last.isSeparatorItem { menu.removeItem(last) }
        guard !menu.items.isEmpty else { reply(NSNull(), nil); return }

        // Dev harness: a queued `menuselect` answers the next menu without showing it (lets checks run without a mouse).
        if DevHarness.isEnabled, let auto = DevHarness.takeMenuAutoSelect() {
            let chosen = enabledIds.contains(auto) ? auto : nil
            // sec-fix4 (rck3-6): choosing a menu item is a click (it may lead to Reveal in Finder or Open).
            if chosen != nil { UserIntent.markNow() }
            DevHarness.recordMenu(ids: ids, enabled: Array(enabledIds), chosen: chosen, auto: true, checked: checkedIds, headers: headers, subtitles: subtitles)
            Log.info("menu.popup \(ids.count) items -> \(chosen ?? "nothing") (dev auto-select)")
            reply(chosen.map { $0 as Any } ?? NSNull(), nil)
            return
        }
        guard let webView, let window = webView.window else { reply(NSNull(), nil); return }
        let point: NSPoint
        if let x = (body["x"] as? NSNumber)?.doubleValue, let y = (body["y"] as? NSNumber)?.doubleValue,
           x.isFinite, y.isFinite {
            let bounds = webView.bounds
            let cx = min(max(0, x), Double(bounds.width)), cy = min(max(0, y), Double(bounds.height))
            point = NSPoint(x: cx, y: webView.isFlipped ? cy : Double(bounds.height) - cy)
        } else {
            point = webView.convert(window.convertPoint(fromScreen: NSEvent.mouseLocation), from: nil)
        }
        // Out of the script-message callback first: popUp runs a modal tracking loop until the menu closes.
        menuInFlight = true
        DispatchQueue.main.async { [weak self] in
            _ = menu.popUp(positioning: nil, at: point, in: webView)
            // The item action has been sent by now; reply on the next turn to be safe.
            DispatchQueue.main.async {
                self?.menuInFlight = false
                let chosen = picker.chosen
                // sec-fix4 (rck3-6): choosing a menu item is a click (menu tracking may not pass through the monitor).
                if chosen != nil { UserIntent.markNow() }
                if DevHarness.isEnabled {
                    DevHarness.recordMenu(ids: ids, enabled: Array(enabledIds), chosen: chosen, auto: false, checked: checkedIds, headers: headers, subtitles: subtitles)
                    Log.info("menu.popup \(ids.count) items -> \(chosen ?? "nothing")")
                }
                reply(chosen.map { $0 as Any } ?? NSNull(), nil)
            }
        }
    }

    /// Capiz: opens an existing local file with its default app. Applications, installers,
    /// scripts and other executables are refused (they would run code rather than show a document).
    /// fix3 (M1): Hermes' own folders for the read-only open/reveal check: the Hermes home in use, the usual
    /// `~/.hermes`, and every served agent's home from the last identify (cached; no control-socket call here).
    func hermesFolderRoots() -> [String] {
        var roots = [AppPaths.hermesHome.path,
                     FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".hermes", isDirectory: true).path]
        if let served = gateway.controlSocket?.identity?.servedProfiles { roots.append(contentsOf: served.values) }
        return roots
    }

    /// sec-fix3 (rck2-2): every refusal of `shell.openPath` / `shell.reveal` is answered no sooner than this after the
    /// request, so a missing path and one refused after the disk was looked at take the same time for page script.
    static let openRefusalDelay: TimeInterval = 0.15

    static func refuseOpen(_ message: String, startedAt: DispatchTime, reply: @escaping (Any?, String?) -> Void) {
        DispatchQueue.main.asyncAfter(deadline: startedAt + openRefusalDelay) { reply(false, message) }
    }

    /// sec-fix4 (rck3-6): how long after a click `shell.openPath` / `shell.reveal` may use it (one call per click).
    static let openActivationWindow: TimeInterval = 10

    /// sec-fix4 (rck3-6): the answer to an open or reveal that did not follow a click (the same for every path).
    static let noClickOpenFailure = "Capiz opens and shows files only right after you click."

    private func openPath(_ rawPath: String?, reply: @escaping (Any?, String?) -> Void) {
        let started = DispatchTime.now()
        guard let rawPath, !rawPath.isEmpty else { reply(false, "Missing path"); return }
        var path = (rawPath as NSString).expandingTildeInPath
        if path.hasPrefix("file://"), let url = URL(string: path), url.isFileURL { path = url.path }
        guard path.hasPrefix("/") else { reply(false, "Only absolute local paths can be opened"); return }
        // sec-fix4 (rck3-6): Capiz opens files only right after a click (Open buttons on artifact cards and in the
        // Library), one open per click, decided before anything looks at the disk. The answer doesn't depend on the path.
        guard UserIntent.takeActivation(Self.openActivationWindow) else {
            SecurityLog.note("open", "refused to open without a click")
            Self.refuseOpen(Self.noClickOpenFailure, startedAt: started, reply: reply)
            return
        }
        // Security round 2 (rck-4): types refused by their name alone are answered from the path string as given, before
        // anything looks at the disk, so a missing and a present file (or symlink) get the same answer. Every later
        // refusal, which depends on the disk, gets the one generic answer; the reason goes to SecurityLog only.
        // sec-fix3 (rck2-2): every refusal (a missing path included) is noted exactly once and answered after the same
        // delay (`refuseOpen`); page script can't read SecurityLog (security.status has no counters or events).
        let byName = Self.refusedTypeByName(URL(fileURLWithPath: path).pathExtension.lowercased())
        let url = URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath()
        var isDir: ObjCBool = false
        let exists = FileManager.default.fileExists(atPath: url.path, isDirectory: &isDir)
        // fix3 (M1): in the read-only test no file inside a Hermes home is handed to another app, and no archive
        // (Archive Utility extracts next to it), web page (the browser can go online or reach the listener) or unknown
        // type anywhere. Counted as refusedNative with a `readonly refused` line. sec-fix4 (rck3-5): its answer is the
        // one a normal launch would give (the by-name answer for a type refused by name, else the generic one), because
        // it is decided on the resolved path and what is on disk (a present package is a folder, a missing one is not).
        let guardRefusal = ReadOnlyGuard.checkLocalOpen(path: url.path, isDirectory: isDir.boolValue, reveal: false, roots: hermesFolderRoots())
        if let byName {
            SecurityLog.note("open", "refused to open \(byName) (by name)")
            Self.refuseOpen("Capiz doesn't open \(byName) directly. Use Reveal in Finder, then open it yourself if you trust it.",
                            startedAt: started, reply: reply)
            return
        }
        if let guardRefusal {
            SecurityLog.note("open", "read-only test: refused to open (\(guardRefusal.rule))")
            Self.refuseOpen(Self.genericOpenFailure, startedAt: started, reply: reply)
            return
        }
        guard exists, let checked = Self.safeLocalItem(url) else {
            SecurityLog.note("open", exists ? "refused an item that is not a plain file or folder of this user" : "refused a missing item")
            Self.refuseOpen(Self.genericOpenFailure, startedAt: started, reply: reply); return
        }
        // Security round (sec-web-9): the same allowlist as the read-only guard in every mode: documents, pictures and
        // media open in their app; web pages, archives, installers, scripts, aliases and unknown types are offered only
        // through Reveal in Finder (the browser would run an HTML file with script that can reach local services).
        let ext = url.pathExtension.lowercased()
        let refusedType: String? = {
            if NSWorkspace.shared.isFilePackage(atPath: url.path) { return "an app or package" }
            if isDir.boolValue { return nil }
            if Self.isAliasFile(url) { return "a Finder alias" }
            if let byName = Self.refusedTypeByName(ext) { return "\(byName) (after resolving links)" }
            if !ReadOnlyGuard.openDocumentExtensions.contains(ext) { return ext.isEmpty ? "a file without a type" : "a .\(ext) file" }
            if FileManager.default.isExecutableFile(atPath: url.path) && !Self.documentExtensions.contains(ext) { return "an executable file" }
            return nil
        }()
        if let refusedType {
            SecurityLog.note("open", "refused to open \(refusedType)")
            Self.refuseOpen(Self.genericOpenFailure, startedAt: started, reply: reply)
            return
        }
        // sec-local-12: just before handing it over, the item must still be the one checked (same device and inode, not
        // swapped for a symlink to an app).
        guard let again = Self.safeLocalItem(url), again.dev == checked.dev, again.ino == checked.ino else {
            SecurityLog.note("open", "refused: the item changed between the check and the open")
            Self.refuseOpen(Self.genericOpenFailure, startedAt: started, reply: reply); return
        }
        // sec-fix3: dev builds record the open instead of handing the file to another app (tests must not launch apps).
        if DevHarness.isEnabled {
            DevHarness.recordOpen(path: url.path, op: "shell.openPath")
            Log.info("open (dev, not handed to another app)")
            reply(true, nil)
            return
        }
        reply(NSWorkspace.shared.open(url), nil)
    }

    /// One answer for "missing" and "refused", so page script can't probe which paths exist (sec-local-12, rck-4).
    static let genericOpenFailure = "Capiz can't open this item. It may have moved, or it isn't a document Capiz opens directly. If it's there, use Reveal in Finder and open it yourself."

    /// `lstat` of an already symlink-resolved path: a regular file or folder (never a symlink), owned by this user, in
    /// a folder that is not writable by other users unless it is this user's own. nil = refuse.
    /// sec-fix4 (rck3-6): the owner rule is now enforced (the comment promised it; root-owned items such as /etc/hosts,
    /// /private/var/root or /System apps were revealed and opened). Everything Capiz opens or reveals is the user's own:
    /// files Hermes wrote, downloads, the Hermes home and its logs, model folders.
    static func safeLocalItem(_ url: URL) -> (dev: dev_t, ino: ino_t)? {
        var st = stat()
        guard lstat(url.path, &st) == 0 else { return nil }
        let type = st.st_mode & S_IFMT
        guard type == S_IFREG || type == S_IFDIR else { return nil }
        guard st.st_uid == getuid() else { return nil }
        var parent = stat()
        let parentPath = url.deletingLastPathComponent().path
        if lstat(parentPath, &parent) == 0, parent.st_uid != getuid(), (parent.st_mode & 0o022) != 0, (parent.st_mode & S_ISVTX) == 0 {
            return nil   // a shared folder others can write into: the item could be swapped under us
        }
        if parent.st_uid != getuid(), (parent.st_mode & 0o002) != 0, st.st_uid != getuid() { return nil }   // /tmp-style, someone else's file
        return (st.st_dev, st.st_ino)
    }

    static func isAliasFile(_ url: URL) -> Bool {
        (try? url.resourceValues(forKeys: [.isAliasFileKey]).isAliasFile) == true
    }

    static func isNativeOnlyKey(_ key: String) -> Bool { key.hasPrefix("hs.native.") }

    /// Types `shell.openPath` refuses by their extension alone (`OpenPathRules` in SecurityRules.swift, unit-tested).
    static func refusedTypeByName(_ ext: String) -> String? { OpenPathRules.refusedTypeByName(ext) }

    /// Common document types that are sometimes marked executable (e.g. files written by tools).
    private static let documentExtensions: Set<String> = [
        "txt", "md", "markdown", "json", "csv", "tsv", "pdf", "png", "jpg", "jpeg", "gif", "webp",
        "mp3", "mp4", "mov", "wav", "m4a", "log", "yaml", "yml", "docx", "xlsx", "pptx", "rtf",
    ]

    // MARK: - Stage 3 (N3): capture runtime, Quick Look, the quick-ask panel's file chooser

    /// The quick-ask panel's "+": a file chooser (release builds; dev builds never show a system panel, which would make
    /// AppKit write panel state to ~/Library/Preferences). The chosen files then go through DropIntake like a drop.
    static func chooseFilesForPanel(completion: @escaping ([URL]) -> Void) {
        if DevHarness.isEnabled { Log.info("open panel skipped (dev)"); completion([]); return }
        let open = NSOpenPanel()
        open.allowsMultipleSelection = true
        open.canChooseDirectories = false
        open.canChooseFiles = true
        open.resolvesAliases = false
        open.level = .floating
        open.begin { response in completion(response == .OK ? open.urls : []) }
    }

    /// `extras.get` / `extras.set` answers with `runtime.capture` filled in by CaptureService.
    static func withCaptureRuntime(_ state: Any?) -> Any? {
        guard var doc = state as? [String: Any], var runtime = doc["runtime"] as? [String: Any] else { return state }
        runtime["capture"] = CaptureService.shared.runtime()
        doc["runtime"] = runtime
        return doc
    }

    /// Attachment-store tokens only: `<uuid>/<name>` (DESIGN-3 §9.6, S17).
    static let quickLookTokenPattern = try! NSRegularExpression(pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]{1,600}$")

    /// The staged file a Quick Look token names, or nil: the token must match the pattern, be one this launch handed out,
    /// and point at a regular file (not a symlink) inside the attachments or captures folder. Tokens for files the user
    /// chose with an open panel (`dialog.openFiles`) are refused: Quick Look shows staged attachments only.
    func quickLookFile(_ raw: Any?) -> URL? {
        guard let token = raw as? String, token.count <= 700,
              Self.quickLookTokenPattern.firstMatch(in: token, range: NSRange(token.startIndex..., in: token)) != nil,
              let url = localFiles.resolve(token: token) else { return nil }
        let path = url.standardizedFileURL.path
        guard attachments.storeRoots.contains(where: { path.hasPrefix($0.standardizedFileURL.path + "/") }) else { return nil }
        var st = stat()
        guard lstat(path, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG else { return nil }
        // Stage 3 (N4, N3S-5): only items Capiz staged natively (a drop, a paste or a screen capture: the meta's
        // `origin`, which page script can't set through `files.put`), and never a type Quick Look renders as a page.
        guard let origin = Self.stagedOrigin(of: url), Self.quickLookOrigins.contains(origin), !Self.isActiveContentType(url) else {
            return nil
        }
        return url
    }

    // MARK: - Stage 3 (N4): drop roots, folder lists and Quick Look leftovers (N3S-3, N3S-4, N3S-5)

    /// N3S-5: the meta origins Quick Look accepts (DropIntake and AttachmentStore.storeCapture write them).
    static let quickLookOrigins: Set<String> = ["drop", "paste", "capture"]

    /// N3S-5: the `origin` in the staged item's `.meta.json` (next to the file), or nil (no meta, not a regular file,
    /// over 64 KB, or no origin: a page-written `files.put` item).
    static func stagedOrigin(of file: URL) -> String? {
        let meta = file.deletingLastPathComponent().appendingPathComponent(".meta.json").path
        var st = stat()
        guard lstat(meta, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, st.st_size <= 65_536,
              let data = FileManager.default.contents(atPath: meta),
              let doc = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let origin = doc["origin"] as? String else { return nil }
        return origin
    }

    /// N3S-5: types Quick Look would draw with a web engine (HTML, XML incl. SVG, web archives): never previewed.
    static func isActiveContentType(_ file: URL) -> Bool {
        guard let type = UTType(filenameExtension: file.pathExtension.lowercased()) else { return false }
        return [UTType.html, .xml, .svg, .webArchive].contains(where: { type.conforms(to: $0) })
    }

    /// N3S-3: Capiz's own data folder is never a drop source (page storage, the wrapping key, logs, captures, staged
    /// copies): every entry of the data folder except `attachments`, and every entry of `attachments` except `.incoming`
    /// (file promises are received there, then taken in like a drop). Paths as given; release builds resolve them with
    /// the other roots (DropCoordinator.environment).
    static func studioDataDropRoots(dataDirectory: URL = AppPaths.dataDirectory) -> [String] {
        let fm = FileManager.default
        let data = dataDirectory.standardizedFileURL.path
        guard data.count > 1 else { return [] }
        var roots: [String] = []
        for name in (try? fm.contentsOfDirectory(atPath: data)) ?? [] where name != "attachments" { roots.append(data + "/" + name) }
        let staged = data + "/attachments"
        for name in (try? fm.contentsOfDirectory(atPath: staged)) ?? [] where name != ".incoming" { roots.append(staged + "/" + name) }
        return roots
    }

    /// N3S-4: true when a never-attach root lies inside `folder` where a folder list would show what it holds: fewer
    /// than `DropIntake.folderListMaxDepth` levels down and no hidden (dot) folder on the way (the list skips those).
    static func folderHoldsListedRoot(_ folder: String, roots: [String]) -> Bool {
        var base = URL(fileURLWithPath: folder).standardizedFileURL.path
        while base.count > 1, base.hasSuffix("/") { base.removeLast() }
        let prefix = base == "/" ? "/" : base + "/"
        return roots.contains { root in
            guard root.hasPrefix(prefix), root.count > prefix.count else { return false }
            let rel = root.dropFirst(prefix.count).split(separator: "/")
            return !rel.isEmpty && rel.count < DropIntake.folderListMaxDepth && !rel.contains(where: { $0.hasPrefix(".") })
        }
    }

    /// N3S-4: the answer when a dropped folder's list is refused.
    static let privateFolderListRefusal = "This folder holds a private folder (keys or Hermes data), so its files aren't listed."

    /// `quicklook.preview {token}`: one click each (it shows a file of the user's), attachment-store tokens only. Dev builds
    /// record the request (`quicklooklast`) and never open a panel.
    private func quickLook(_ token: Any?, reply: @escaping (Any?, String?) -> Void) {
        guard UserIntent.takeActivation(Self.openActivationWindow) else {
            SecurityLog.note("quicklook", "refused without a click")
            reply(["ok": false, "code": "no_click"], nil)
            return
        }
        guard let url = quickLookFile(token) else {
            SecurityLog.note("quicklook", "refused an unknown token")
            reply(["ok": false, "code": "unknown"], nil)
            return
        }
        if DevHarness.isEnabled {
            let root = url.standardizedFileURL.path.hasPrefix(AppPaths.capturesDirectory.standardizedFileURL.path + "/") ? "captures" : "attachments"
            DevHarness.recordQuickLook(["name": url.lastPathComponent, "root": root])
            Log.info("quick look (dev, not shown)")
            reply(true, nil)
            return
        }
        #if !HS_DEV
        QuickLookPresenter.shared.show(url)
        #endif
        reply(true, nil)
    }

    // MARK: - Quarantine (security round, sec-net-3 / sec-agent-6)

    /// Marks a file Capiz saved for the user as downloaded, so Gatekeeper checks it the first time it is opened
    /// (the same mark a browser download gets).
    /// Security round 2 (rck-3): the `com.apple.quarantine` attribute is written directly on the file (flags 0081 =
    /// downloaded, as a browser download gets it, the time, the agent name, no event id). Setting it through
    /// the URL resource values (quarantine properties) made LaunchServices add a row to the system's QuarantineEventsV2
    /// database in ~/Library for every save, outside the project folder; this way nothing but the file changes. The
    /// origin URL (page-supplied) is not recorded. `origin` is kept for the callers.
    static func quarantine(_ url: URL, origin: String?) {
        _ = origin
        let error = QuarantineMark.apply(toPath: url.path)
        if error != 0 { Log.error("quarantine mark failed: \(String(cString: strerror(error)))") }
    }

    // MARK: - GPT-Live WebRTC opt-in (security round, webrtc-default)

    static let voiceWebRTCKey = "hs.native.voiceWebRTC"

    /// `voice.webrtc.set {enabled}`: GPT-Live voice needs WebRTC, which Capiz keeps off by default (peer connections
    /// open UDP/TCP sockets outside the proxy, the network policy and the CSP). Turning it on needs a native confirm
    /// (page script can't answer it) and applies at the next launch. Turning it off needs no confirm.
    private func setVoiceWebRTC(enabled: Bool, reply: @escaping (Any?, String?) -> Void) {
        if !enabled {
            _ = localStore.set([Self.voiceWebRTCKey: false])
            Log.info("GPT-Live WebRTC turned off (applies at the next launch)")
            reply(["allowed": false, "relaunchRequired": ReadOnlyGuard.webRTCState == "voice"], nil)
            return
        }
        if ReadOnlyGuard.isEnabled { reply(["allowed": false, "error": "Not available in the read-only test."], nil); return }
        ConfirmPrompt.ask(window: windowController?.window, title: "Allow GPT-Live voice connections?",
                          message: "GPT-Live talks to the voice service over a direct WebRTC connection. While a live voice chat runs, macOS opens a network port for it on all of this Mac's network interfaces, and the connection goes around Capiz's network allowlist (only to public internet addresses; local and network addresses stay blocked).\n\nCapiz keeps this off unless you allow it. It takes effect the next time you open Capiz.",
                          confirmTitle: "Allow", kind: "voice-webrtc") { [weak self] yes in
            guard let self else { return }
            if yes {
                _ = self.localStore.set([Self.voiceWebRTCKey: true])
                Log.info("GPT-Live WebRTC allowed by the user (applies at the next launch)")
            }
            reply(["allowed": yes, "relaunchRequired": yes && ReadOnlyGuard.webRTCState != "voice"], nil)
        }
    }

    // MARK: - Approvals: "Always" for risky requests (security round 7, sec-fix7, rck6-1)

    static let offerAlwaysRiskyKey = "hs.native.approvalsOfferAlwaysRisky"

    /// `approvals.policy.set {offerAlwaysRisky}`: Hermes 1.0.7 asks a person only about actions its checks flagged, and it
    /// rewrites the command it shows (secret redaction can change what the command does without a
    /// mark), so approval cards offer neither "This chat" nor "Always" for a request Hermes marks risky unless the person
    /// allows it here. Turning it on needs a native confirm (page script can't answer it, and `hs.native.*` keys can't be
    /// written by page storage calls); turning it off needs none. Not available in the read-only test.
    private func setOfferAlwaysRisky(enabled: Bool, reply: @escaping (Any?, String?) -> Void) {
        if !enabled {
            _ = localStore.set([Self.offerAlwaysRiskyKey: false])
            Log.info("approvals: Always for risky requests turned off")
            reply(["offerAlwaysRisky": false], nil)
            return
        }
        if ReadOnlyGuard.isEnabled { reply(["offerAlwaysRisky": false, "error": "Not available in the read-only test."], nil); return }
        // rck7-3: turning it on is only possible right after a real click in the window (page script alone can't raise
        // the confirm), like security.showLog.
        guard UserIntent.recent(10) else { reply(["offerAlwaysRisky": false, "error": "Click the switch to turn this on."], nil); return }
        ConfirmPrompt.ask(window: windowController?.window, title: "Offer “Always” for commands Hermes marks as risky?",
                          message: "Hermes asks before it runs a command its checks flag as risky, for example one that runs a downloaded script or deletes files. With this on, Capiz also offers “This chat” and “Always” for such commands, as Hermes offers them. “Always” lets every later command of the same kind run without asking you again.\n\nHermes removes secrets from a command before it shows it, and that can change how the command reads without any sign on the card. Capiz therefore keeps this off unless you allow it. A command with a warning on the card can still only be approved once.",
                          confirmTitle: "Offer “Always”", kind: "approvals-always") { [weak self] yes in
            guard let self else { return }
            if yes {
                _ = self.localStore.set([Self.offerAlwaysRiskyKey: true])
                Log.info("approvals: Always for risky requests allowed by the user")
            }
            reply(["offerAlwaysRisky": yes], nil)
        }
    }

    private func saveFile(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        let data: Data?
        if let b64 = body["base64"] as? String { data = Data(base64Encoded: b64) }
        else if let text = body["text"] as? String { data = Data(text.utf8) }
        else { data = nil }
        guard let data else { reply(false, "Nothing to save"); return }
        // Dev harness: a queued `savepanel` path answers the panel without showing it. Dev builds never create
        // an NSSavePanel at all (even unshown, AppKit writes panel state to ~/Library/Preferences): with nothing
        // queued, the save is cancelled.
        if DevHarness.isEnabled {
            guard let auto = DevHarness.takeSavePanelAutoPath() else {
                Log.info("save panel skipped (dev: nothing queued)"); reply(false, nil); return
            }
            do { try data.write(to: auto, options: .atomic); Self.quarantine(auto, origin: body["originURL"] as? String); reply(auto.path, nil) }
            catch { reply(false, error.localizedDescription) }
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = body["suggestedName"] as? String ?? "download"
        panel.canCreateDirectories = true
        let complete: (NSApplication.ModalResponse) -> Void = { response in
            guard response == .OK, let url = panel.url else { reply(false, nil); return }
            do { try data.write(to: url, options: .atomic); Self.quarantine(url, origin: body["originURL"] as? String); reply(url.path, nil) }
            catch { reply(false, error.localizedDescription) }
        }
        if let window = windowController?.window { panel.beginSheetModal(for: window, completionHandler: complete) }
        else { complete(panel.runModal()) }
    }

    private func openFiles(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        // Dev builds never show system panels (AppKit would write panel state to ~/Library/Preferences).
        if DevHarness.isEnabled { Log.info("open panel skipped (dev)"); reply([String](), nil); return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = body["multiple"] as? Bool ?? true
        panel.canChooseDirectories = body["directories"] as? Bool ?? false
        panel.canChooseFiles = !(body["directoriesOnly"] as? Bool ?? false)
        if let exts = body["extensions"] as? [String], !exts.isEmpty {
            panel.allowedContentTypes = exts.compactMap { UTType(filenameExtension: $0) }
        }
        let complete: (NSApplication.ModalResponse) -> Void = { [weak self] response in
            guard let self, response == .OK else { reply([], nil); return }
            reply(panel.urls.map { self.describeFile($0, includeData: body["includeData"] as? Bool ?? true) }, nil)
        }
        if let window = windowController?.window { panel.beginSheetModal(for: window, completionHandler: complete) }
        else { complete(panel.runModal()) }
    }

    // MARK: - gateway.download / backups.list (Capiz, Stage 2)

    /// `gateway.download {path, query?, profile?, suggestedName?}` → `{saved, path?, size?}`: a GET on the gateway
    /// listener under the proxy's rules (listener only, read-only guard before any ticket, a fresh `native-http`
    /// ticket for `profile`, no Origin, no redirects), streamed straight into the file the user picks (mode 0600).
    /// Nothing is buffered in memory or staged in a temp folder: the bytes go to `.<name>.<id>.part` next to the
    /// destination, renamed when complete, removed on failure.
    private func gatewayDownload(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        guard let rawPath = body["path"] as? String, rawPath.hasPrefix("/api/"), rawPath.count <= 1024,
              !rawPath.contains("?"), !rawPath.contains("#") else {
            reply(["saved": false, "error": "gateway.download needs a gateway path such as /api/…"], nil); return
        }
        guard let policy = sockets.policy else { reply(["saved": false, "error": "Capiz has no network policy."], nil); return }
        let query = body["query"] as? [String: Any] ?? [:]
        let profile = ((body["profile"] as? String) ?? (query["profile"] as? String)).flatMap { $0.isEmpty ? nil : $0 }
        var items: [URLQueryItem] = []
        for (name, value) in query.sorted(by: { $0.key < $1.key }) where name != "profile" {
            if let text = value as? String { items.append(URLQueryItem(name: name, value: text)) }
            else if let number = value as? NSNumber { items.append(URLQueryItem(name: name, value: number.stringValue)) }
        }
        if let profile { items.append(URLQueryItem(name: "profile", value: profile)) }
        let suggested = AttachmentStore.safeName((body["suggestedName"] as? String) ?? (rawPath as NSString).lastPathComponent)
        let finish: ([String: Any]) -> Void = { result in DispatchQueue.main.async { reply(result, nil) } }

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let identity = try? policy.controlSocket.identify(),
                  var components = URLComponents(url: identity.apiOrigin, resolvingAgainstBaseURL: false) else {
                return finish(["saved": false, "error": "Hermes isn't running."])
            }
            components.path = rawPath
            components.queryItems = items.isEmpty ? nil : items
            guard let url = components.url else { return finish(["saved": false, "error": "Invalid gateway path."]) }
            var request = URLRequest(url: url)
            request.httpMethod = "GET"
            request.timeoutInterval = 600
            guard case .gateway = policy.decide(url: url, method: "GET") else {
                return finish(["saved": false, "error": "That address is not the Hermes gateway listener."])
            }
            // The read-only guard decides before the save panel and before any ticket.
            if let refusal = ReadOnlyGuard.checkHTTP(request) {
                return finish(["saved": false, "code": "studio_readonly", "tier": refusal.tier, "host": refusal.host,
                               "error": refusal.detail])
            }
            DispatchQueue.main.async {
                guard let self else { return }
                self.chooseDestination(suggestedName: suggested) { destination in
                    guard let destination else { return reply(["saved": false], nil) }   // cancelled
                    DispatchQueue.global(qos: .userInitiated).async {
                        var authorized = request
                        do { try GatewayAuth.authorize(&authorized, controlSocket: policy.controlSocket) } catch {
                            return finish(["saved": false, "error": error.localizedDescription])
                        }
                        if DevHarness.isEnabled { Log.info("gateway.download GET \(url.path)") }
                        GatewayDownload.start(request: authorized, destination: destination, completion: finish)
                    }
                }
            }
        }
    }

    /// A save destination: the dev harness's queued `savepanel` path, else an NSSavePanel sheet.
    private func chooseDestination(suggestedName: String, _ completion: @escaping (URL?) -> Void) {
        // Dev builds never create an NSSavePanel (see saveFile): a queued path or a cancel.
        if DevHarness.isEnabled {
            if let auto = DevHarness.takeSavePanelAutoPath() { completion(auto) }
            else { Log.info("save panel skipped (dev: nothing queued)"); completion(nil) }
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedName
        panel.canCreateDirectories = true
        let done: (NSApplication.ModalResponse) -> Void = { completion($0 == .OK ? panel.url : nil) }
        if let window = windowController?.window { panel.beginSheetModal(for: window, completionHandler: done) }
        else { done(panel.runModal()) }
    }

    /// `backups.list {profile}` → `{ok, profile, directory, items:[{name, path, size, modified}]}`: a read-only
    /// listing of `<agent home>/backups/hermes-backup-*.zip` (newest first; `modified` in ms). The home comes from
    /// the control socket's `served_profiles`; when Hermes is down, from the usual layout under HERMES_HOME.
    private func backupsList(_ body: [String: Any], reply: @escaping (Any?, String?) -> Void) {
        let name = (body["profile"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? "default"
        let socket = gateway.controlSocket
        DispatchQueue.global(qos: .userInitiated).async {
            var home = (try? socket?.identify())?.servedProfiles[name]
            var source = "identify"
            if home == nil {
                source = "layout"
                if name == "default" { home = AppPaths.hermesHome.path }
                else if name.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil {
                    home = AppPaths.hermesHome.appendingPathComponent("profiles").appendingPathComponent(name).path
                }
            }
            guard let home else {
                DispatchQueue.main.async { reply(["ok": false, "profile": name, "error": "Unknown agent."], nil) }
                return
            }
            let directory = URL(fileURLWithPath: home, isDirectory: true).appendingPathComponent("backups", isDirectory: true)
            var items: [[String: Any]] = []
            for file in (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
            where file.hasPrefix("hermes-backup-") && file.hasSuffix(".zip") {
                let path = directory.appendingPathComponent(file).path
                var st = stat()
                guard lstat(path, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG else { continue }   // no symlinks
                let modified = Int64(st.st_mtimespec.tv_sec) * 1000 + Int64(st.st_mtimespec.tv_nsec / 1_000_000)
                items.append(["name": file, "path": path, "size": Int64(st.st_size), "modified": modified])
            }
            items.sort { ($0["modified"] as? Int64 ?? 0) > ($1["modified"] as? Int64 ?? 0) }
            let out: [String: Any] = ["ok": true, "profile": name, "directory": directory.path, "items": items, "source": source]
            DispatchQueue.main.async { reply(out, nil) }
        }
    }

    /// Describes a user-chosen file for the page (and optionally inlines its bytes, up to 64 MB).
    func describeFile(_ url: URL, includeData: Bool) -> [String: Any] {
        let attrs = try? FileManager.default.attributesOfItem(atPath: url.path)
        let size = (attrs?[.size] as? NSNumber)?.intValue ?? 0
        var result: [String: Any] = [
            "name": url.lastPathComponent,
            "path": url.path,
            "size": size,
            "mime": AppSchemeHandler.mimeType(for: url).components(separatedBy: ";").first ?? "application/octet-stream",
            "token": localFiles.register(url),
            "isDirectory": (attrs?[.type] as? FileAttributeType) == .typeDirectory,
        ]
        if includeData, size > 0, size <= 64 * 1024 * 1024, let data = try? Data(contentsOf: url) {
            result["base64"] = data.base64EncodedString()
        }
        return result
    }
}

/// Capiz (Stage 2): streams one gateway GET into a file (see `gateway.download`). The session keeps
/// this delegate alive until the transfer ends; it is invalidated afterwards.
private final class GatewayDownload: NSObject, URLSessionDataDelegate {
    private let destination: URL
    private let partial: URL
    private var handle: FileHandle?
    private var status = 0
    private var written: Int64 = 0
    private var failure: String?
    private var completion: (([String: Any]) -> Void)?
    private var session: URLSession?

    static func start(request: URLRequest, destination: URL, completion: @escaping ([String: Any]) -> Void) {
        let download = GatewayDownload(destination: destination, completion: completion)
        let config = URLSessionConfiguration.ephemeral
        config.urlCache = nil
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.timeoutIntervalForRequest = 600
        config.connectionProxyDictionary = NetworkProxy.noProxyDictionary   // sec-net-2: tickets never via a proxy
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        let session = URLSession(configuration: config, delegate: download, delegateQueue: queue)
        download.session = session
        session.dataTask(with: request).resume()
    }

    private init(destination: URL, completion: @escaping ([String: Any]) -> Void) {
        self.destination = destination
        self.partial = destination.deletingLastPathComponent()
            .appendingPathComponent(".\(destination.lastPathComponent).\(UUID().uuidString.prefix(8).lowercased()).part")
        self.completion = completion
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard (200...299).contains(status) else {
            failure = "Hermes answered \(status)."
            completionHandler(.cancel)
            return
        }
        guard FileManager.default.createFile(atPath: partial.path, contents: nil, attributes: [.posixPermissions: 0o600]),
              let handle = try? FileHandle(forWritingTo: partial) else {
            failure = "Couldn't write next to \(destination.lastPathComponent)."
            completionHandler(.cancel)
            return
        }
        self.handle = handle
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard let handle, failure == nil else { return }
        do { try handle.write(contentsOf: data); written += Int64(data.count) } catch {
            failure = "Couldn't write the file: \(error.localizedDescription)"
            dataTask.cancel()
        }
    }

    /// Gateway requests never follow redirects (the ticket must not travel).
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        try? handle?.close()
        handle = nil
        let fm = FileManager.default
        var result: [String: Any]
        if let message = failure ?? error.map({ $0.localizedDescription }) ?? ((200...299).contains(status) ? nil : "Hermes answered \(status).") {
            try? fm.removeItem(at: partial)
            result = ["saved": false, "error": message]
            if status != 0 { result["status"] = status }
        } else {
            do {
                try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: partial.path)
                NativeBridge.quarantine(partial, origin: nil)   // sec-net-3: marked before it gets its real name
                if fm.fileExists(atPath: destination.path) { try fm.removeItem(at: destination) }   // the save panel confirmed replacing it
                try fm.moveItem(at: partial, to: destination)
                result = ["saved": true, "path": destination.path, "size": written]
            } catch {
                try? fm.removeItem(at: partial)
                result = ["saved": false, "error": "Couldn't save the file: \(error.localizedDescription)"]
            }
        }
        if DevHarness.isEnabled { Log.info("gateway.download \(result["saved"] as? Bool == true ? "saved \(written) bytes" : "failed (status \(status))")") }
        completion?(result)
        completion = nil
        session.finishTasksAndInvalidate()
        self.session = nil
    }
}

#if !HS_DEV
/// Stage 3 (N3): the system Quick Look panel for one staged attachment (release builds; previews are drawn by macOS'
/// own out-of-process Quick Look service, not in Capiz).
final class QuickLookPresenter: NSObject, QLPreviewPanelDataSource {
    static let shared = QuickLookPresenter()
    private var item: URL?

    func show(_ url: URL) {
        item = url
        guard let panel = QLPreviewPanel.shared() else { return }
        panel.dataSource = self
        panel.reloadData()
        panel.makeKeyAndOrderFront(nil)
    }

    func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int { item == nil ? 0 : 1 }
    func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! { item as NSURL? }
}
#endif
