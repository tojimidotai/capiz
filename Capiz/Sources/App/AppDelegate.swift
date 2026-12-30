import AppKit
import UserNotifications
import WebKit

final class AppDelegate: NSObject, NSApplicationDelegate, UNUserNotificationCenterDelegate, NSMenuItemValidation {
    private(set) var store: DataStore!
    private(set) var bridge: NativeBridge!
    private(set) var mainWindow: MainWindowController!
    #if HS_DEV
    private var devHarness: DevHarness?
    #endif
    private var sockets: WebSocketBridge!
    /// The "Code" section.
    private var code: CodeCenter?, codeBridge: CodeBridge?, codePreview: CodePreview?
    /// What both need on this Mac: Capiz's own oMLX, its models, omp.
    private var setup: SetupCenter?, setupBridge: SetupBridge?
    /// The "Chat" section.
    private var chat: ChatCenter?, chatDocs: ChatDocs?, chatBridge: ChatBridge?, chatWindows: ChatWindows?
    /// "Chat" on the owner's phone: off until he turns it on in its window.
    private var phone: PhoneHub?, phoneWindow: PhoneWindowController?
    private let proxy = NetworkProxy()
    private let localFiles = LocalFileRegistry()
    private let gateway = GatewayService()
    let controlSocket = ControlSocket()
    /// A notification click that arrived before the window existed (app launched by the click): the command to run.
    private var pendingNotificationCommand: (name: String, payload: [String: Any])?

    func applicationWillFinishLaunching(_ notification: Notification) {
        // Capiz: set before launch completes so a notification click that launched the app is delivered.
        // Dev builds never touch the notification centre (no registration with macOS while testing).
        if !DevHarness.isEnabled { UNUserNotificationCenter.current().delegate = self }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        // Keep AppKit from writing window-restoration state. (Registering defaults is in-memory only;
        // the app never calls UserDefaults.set and uses no autosave names.)
        UserDefaults.standard.register(defaults: ["NSQuitAlwaysKeepsWindows": false, "ApplePersistenceIgnoreState": true])
        if let note = AppPaths.dataDirectoryNote {
            if note.hasPrefix("HSDataDirectory") { Log.error(note) } else { Log.info(note) }
        }
        // fix3 (L3): a launch that asks for the read-only test without getting the guard (HS_LIVE_READONLY=true, or
        // HS_LIVE_READONLY=1 without CAPIZ_DEV=1) quits here, before any window, socket or request: it would
        // otherwise browse the live gateway with writes enabled and say nothing. Security round: so does a look-alike
        // switch name (recheck3-1), a mismatched HS_EXPECT_GUARD, a release build launched with test switches
        // (sec-local-2), a dev build pointed at the real Hermes home without saying read-only or writes-ok, and a data
        // folder that is not this user's (sec-local-9).
        let environment = ProcessInfo.processInfo.environment
        let homePath = AppPaths.hermesHome.path
        let problems: [String] = [
            LaunchChecks.releaseProblem(in: environment, isDevBuild: AppPaths.isDevBuild),
            LaunchChecks.renamedSwitchProblem(in: environment, isDevBuild: AppPaths.isDevBuild),
            ReadOnlyGuard.switchProblem(in: environment),
            LaunchChecks.devRealHomeProblem(in: environment, isDevBuild: AppPaths.isDevBuild, homePath: homePath,
                                            realHomePath: AppPaths.realHermesHome.path, guardOn: ReadOnlyGuard.isEnabled),
            AppPaths.secureDataDirectory(),
        ].compactMap { $0 }
        if let problem = problems.first {
            let line = problem.contains("HS_LIVE_READONLY") || problem.contains("read-only switch") || problem.contains("HS_EXPECT_GUARD")
                ? "LIVE READ-ONLY GUARD NOT ON: \(problem). Quitting so a read-only run never goes ahead with writes enabled (use CAPIZ_DEV=1 HS_LIVE_READONLY=1 with build/dev/Capiz.app)."
                : "LAUNCH REFUSED: \(problem). Quitting before any window, socket or request."
            Log.error(line)
            SecurityLog.note("env", "launch refused")
            FileHandle.standardError.write(Data((line + "\n").utf8))
            Log.flush()
            NSApp.terminate(nil)
            return
        }
        // Before the store reads anything: only one app may use this data folder.
        let oldApp = NSRunningApplication.runningApplications(withBundleIdentifier: "app.hermesstudio.mac")
        if let problem = LaunchChecks.sharedDataProblem(oldAppRunning: oldApp.contains(where: Self.usesOurData), lockBusy: DataLock.acquire(in: AppPaths.dataDirectory) == .busy,
                                                        isDevBuild: AppPaths.isDevBuild) {
            let line = "LAUNCH REFUSED: \(problem)."
            Log.error(line)
            FileHandle.standardError.write(Data((line + "\n").utf8))
            Log.flush()
            if !AppPaths.isDevBuild {
                let alert = NSAlert()
                alert.messageText = "Capiz can’t open yet"
                alert.informativeText = "\(problem.prefix(1).uppercased())\(problem.dropFirst()). Quit it first, then open Capiz again."
                alert.runModal()
            }
            NSApp.terminate(nil)
            return
        }
        for note in ReadOnlyGuard.switchNotes(in: environment) { Log.error("LIVE READ-ONLY GUARD: \(note)") }
        for note in LaunchChecks.releaseNotes(in: environment, isDevBuild: AppPaths.isDevBuild) { SecurityLog.note("env", note) }
        // Capiz (Stage 2): the live read-only guard (dev only; read once at launch).
        if ReadOnlyGuard.isEnabled { Log.info("LIVE READ-ONLY GUARD ON tier=\(ReadOnlyGuard.tier.label)") }
        Log.info("\(AppPaths.isDevBuild ? "dev" : "release") build; web UI integrity check \(WebIntegrity.enforced ? "on" : "off (dev web root)")")
        UserIntent.install()
        // The startup opening: for the first page of a launch only. Its picture is compiled from here on, away from the
        // main thread, so that it is ready when the window is.
        let opening = openingLoader()

        store = DataStore(fileURL: AppPaths.storageFile)
        sockets = WebSocketBridge()
        // Capiz: one network policy (gateway listener + allowlist) for HTTP and WebSockets.
        let policy = NetworkPolicy(controlSocket: controlSocket)
        sockets.policy = policy
        proxy.policy = policy
        gateway.controlSocket = controlSocket
        bridge = NativeBridge(localStore: store, sockets: sockets, localFiles: localFiles, gateway: gateway)

        let configuration = makeWebConfiguration()
        mainWindow = MainWindowController(configuration: configuration, bridge: bridge)
        bridge.webView = mainWindow.webView
        bridge.windowController = mainWindow
        sockets.webView = mainWindow.webView
        // Capiz (Stage 2, f0fix RG-2/RG-7): with the read-only guard on, direct WebKit loads to http(s)/ws(s)
        // are blocked and every navigation is checked before the window's own policy runs.
        if ReadOnlyGuard.isEnabled && !installReadOnlyWebGuards() { return }
        // Security round (sec-web-7): the same direct-load block in normal use (every legitimate request goes through
        // the proxy or the WebSocket bridge; a <link rel=preconnect> or a frame realm's own load never leaves).
        if !ReadOnlyGuard.isEnabled { installDirectLoadRules() }
        mainWindow.onPageLoaded = { [weak self] webView in self?.checkWebRTCAfterLoad(webView) }
        // Stage 3 (N1): close and quit behaviour, the extras settings record (with the keepRunningInMenuBar migration),
        // the unsaved-changes check and the notification rules.
        AppLifetime.shared.setUp(store: store, windowController: mainWindow)
        Notifier.shared.windowController = mainWindow
        Notifier.shared.settings = { AppLifetime.shared.settings }
        Notifier.shared.onAuthorizationChange = { [weak self] in
            self?.mainWindow.send(command: "extras-changed", payload: ["state": AppLifetime.shared.extrasState()])
        }
        setUpCode()
        // Stage 3 (N2): menu bar mode releases and rebuilds the page; the quick-ask shortcut, panel and menu bar icon.
        AppLifetime.shared.rebuildPage = { [weak self] in self?.rebuildPage() }
        AppLifetime.shared.releasePage = { [weak self] in self?.releasePage() }
        HotkeyService.shared.appShortcuts = { MainMenu.shortcuts(in: NSApp.mainMenu) }
        HotkeyService.shared.onPress = { QuickAskController.shared.toggle(source: "hotkey") }
        let check: (@escaping ([String: Any]) -> Void) -> Void = { [weak self] done in self?.gateway.status(refresh: true, done) }
        QuickAskController.shared.gatewayCheck = check
        QuickAskController.shared.startHermes = { [weak self] done in self?.bridge.startGatewayFromNative(done) }
        StatusItemController.shared.gatewayCheck = check
        StatusItemController.shared.startHermes = { [weak self] in self?.bridge.startGatewayFromNative { _ in } }
        // Stage 3 (N3): native drag and drop (StudioWebView → DropIntake → `drop.files`), screen capture (store and
        // settings), the quick-ask panel's files and captures, and the launch sweep of old captures (no timers).
        let drops = DropCoordinator(store: bridge.attachments)
        drops.windowController = mainWindow
        // Stage 3 (N4, N3S-3): Capiz's own data folder joins the never-attach roots (its `.incoming` stays open for
        // file promises). Only the drop roots change: `hermesFolderRoots()` itself also feeds the open/reveal rules.
        drops.hermesHomes = { [weak self] in (self?.bridge.hermesFolderRoots() ?? []) + NativeBridge.studioDataDropRoots() }
        mainWindow.dropCoordinator = drops
        drops.onChatFiles = { [weak self] files, refused, done in
            Task { @MainActor in
                if let self, let page = self.chatBridge?.page { await self.chat?.drop(files, refused: refused, on: page) }
                done()
            }
        }
        CaptureService.shared.store = bridge.attachments
        CaptureService.shared.settings = { let s = AppLifetime.shared.settings; return (s.captureIncludeStudio, s.captureKeep) }
        QuickAskController.shared.attachmentStore = bridge.attachments
        QuickAskController.shared.dropEnvironment = { [weak drops] in drops?.environment() }
        bridge.attachments.launchSweep { removed in if removed > 0 { Log.info("captures: launch sweep removed \(removed)") } }

        NSApp.mainMenu = MainMenu.build(target: self)
        AppLifetime.shared.settingsChanged(from: nil, announce: false)   // registers the shortcut, shows the icon
        if let opening {
            let look = store.get(["hermesBrowserSettings", "hermesBrowserCustomThemesV1"])
            let systemIsDark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
            // What is clicked or typed on the picture is no go-ahead for anything the page asks. (A menu command, also by
            // its shortcut, still is one.)
            UserIntent.isCovered = { [weak self] in $0 === self?.mainWindow.window && self?.mainWindow.opening != nil }
            mainWindow.playOpening(opening, light: OpeningPlan.isLight(settings: look["hermesBrowserSettings"],
                                                                       customThemes: look["hermesBrowserCustomThemesV1"], systemIsDark: systemIsDark))
        }
        // What is clicked or typed in the preview of "Code" is meant for the page shown there, and no go-ahead for Capiz's own.
        let covered = UserIntent.isCovered
        UserIntent.isCovered = { covered($0) || PreviewInput.holds(NSApp.currentEvent, in: $0) }
        NotificationCenter.default.addObserver(forName: NSMenu.didSendActionNotification, object: nil, queue: .main) { note in
            if PreviewInput.chose(in: note.object as? NSMenu) { _ = UserIntent.takeActivation(10) }
        }
        mainWindow.showWindow(nil)
        mainWindow.load()
        if let pending = pendingNotificationCommand {
            pendingNotificationCommand = nil
            mainWindow.send(command: pending.name, payload: pending.payload)   // queued until the page loads
        }
        #if HS_DEV
        if DevHarness.isEnabled {
            devHarness = DevHarness(windowController: mainWindow)
            devHarness?.start()
        }
        #endif
        NSApp.activate(ignoringOtherApps: true)
        Log.info("Capiz started; data at \(AppPaths.dataDirectory.path)")
    }

    /// The "Code" section: its parts, its commands for the page, and what it says outside the page. Starts no omp.
    private func setUpCode() {
        let data = AppPaths.dataDirectory, runner = CodeRunner(), store = CodeStore(data: data), restore = CodeRestore(data: data, runner: runner)
        let shell = OmpShell(base: GatewayService.baseEnvironment(from: ProcessInfo.processInfo.environment), runner: runner)
        let omp: OmpInstalling, omlx: OmlxFinding
        #if HS_DEV
        (omp, omlx) = (DevCode.omp(store, runner), DevCode.omlx(store))
        #else
        (omp, omlx) = (OmpInstall(code: store.folder, runner: runner), OmlxClient(store: store))
        #endif
        let preview = CodePreview(never: [data])
        preview.host = mainWindow.webView
        let checks = CodeChecks(runner: runner, never: [data], cache: AppPaths.codeCacheDirectory, environment: { await shell.environment() },
                                visit: { await preview.probe($0, path: $1) })
        let center = CodeCenter(CodeCenter.Parts(store: store, omp: omp, omlx: omlx, restore: restore, preview: preview, session: { info, host in
            CodeSession(info, host: host, parts: CodeSession.Parts(link: OmpProcess(shell: shell), store: store, restore: restore, checks: checks))
        }, abilities: CodeAbilities(agent: store.folder.appendingPathComponent("omp", isDirectory: true)), services: CodeServices(runner: runner), git: CodeGit(runner: runner),
           environment: { OmpSettings.quietEnvironment(data: store.folder, shell: await shell.environment()) }))
        center.push = { [weak self] batch, done in CodeBridge.push(batch, into: self?.mainWindow.webView, done) }
        center.tell = { notice in
            Notifier.shared.notify(body: ["kind": notice.kind.rawValue], title: notice.title, text: notice.text, identifier: notice.id,
                                   route: NotifyRoute.userInfo(from: ["page": "code", "params": ["session": notice.session]]), approval: false)
        }
        center.untell = { Notifier.shared.clear(ids: $0, sessionId: nil, page: nil) { _ in } }
        center.link = { [weak self] in ExternalOpener.open($0, via: "code", window: self?.mainWindow.window) { _, _ in } }
        center.inFront = { [weak self] in NSApp.isActive && self?.mainWindow.window?.isKeyWindow == true }
        center.onlyOmp = { (omp as? OmpInstall)?.started() }

        let desk = CodeMacDesk(window: { [weak self] in self?.mainWindow.window })
        desk.devChoice = DevHarness.takeOpenPanelPaths
        let commands = CodeBridge(center: center, desk: desk)
        bridge.extraHandlers.merge(commands.handlers) { _, new in new }
        // The page measures in its own pixels, the preview is placed in points of the window.
        let place = commands.handlers["code.preview.place"]
        bridge.extraHandlers["code.preview.place"] = { [weak self] body, reply in
            var body = body
            if let zoom = self?.mainWindow.webView?.pageZoom, zoom != 1 {
                for key in ["x", "y", "w", "h", "radius"] { if let pixels = CodeField.number(body[key]) { body[key] = pixels * zoom } }
            }
            place?(body, reply)
        }

        // A page that is loaded again knows of no preview, so the open one goes with it.
        mainWindow.onPageGone = { [weak center] in center?.pageReleased() }
        // One question for both, and none if nothing works. No task here, see `CodeBridge.mayLeave`.
        AppLifetime.shared.askCode = { [weak self, weak center] action, done in
            guard let question = SetupCenter.joined(center?.leaving(action == "quit" ? .quit : .close), self?.setup?.leaving()) else { done(true); return }
            desk.confirmLeaving(question, done)
        }
        (code, codeBridge, codePreview) = (center, commands, preview)
        setUpSetup(store, runner, omp, omlx, center, desk)
        setUpChat(store, omlx, saveKey: { [weak center] in (try? center?.setKey($0)) != nil })
        if !ReadOnlyGuard.isEnabled { setup?.takeModels(); center.start() }
    }

    /// The set-up on this Mac. By itself it only looks: loading, starting and removing begin with a click, or with a question for an oMLX that was chosen.
    private func setUpSetup(_ store: CodeStore, _ runner: CodeRunner, _ omp: OmpInstalling, _ omlx: OmlxFinding, _ code: CodeCenter, _ desk: CodeMacDesk) {
        let data = AppPaths.dataDirectory, system = ProcessInfo.processInfo.operatingSystemVersion
        let places: OmlxClient.Places, engine: EngineInstall, models: ModelStore, others: SetupOther.Places
        #if HS_DEV
        (places, others) = (DevCode.places, DevSetup.others)
        (engine, models) = DevSetup.parts(data, runner)
        #else
        (places, engine, models) = (.mac, EngineInstall(data: data, runner: runner), ModelStore(data: data))
        others = .mac
        #endif
        let other = SetupOther(data: data, places: others, never: SetupOther.Never(
            hermes: { [controlSocket] in (try? controlSocket.identify())?.pid.flatMap { Int32(exactly: $0) } }, app: places.app,
            ofProject: { CodeServers.isOf(store.projects.map(\.path), $0) }))
        let center = SetupCenter(SetupCenter.Parts(
            data: data, engine: engine, process: EngineProcess(data: data, install: engine, models: models.folder), models: models, omp: omp,
            ompSize: OmpInstall.Source.gitHub.tested.size, omlx: omlx, other: other, appThere: { places.app() != nil || places.installed() },
            memory: Int(ProcessInfo.processInfo.physicalMemory >> 30), system: "\(system.majorVersion).\(system.minorVersion)", space: { SetupDisk.free(data) },
            busy: { [weak self, weak code] in self?.chat?.runs.values.contains { $0.live.phase != .waiting } == true || code?.leaving(.quit) != nil },
            tied: { [weak code] in code?.isTied == true },
            // "Chat" is made after this one, so it is looked for each time.
            chat: SetupCenter.Pref(get: { [weak self] in self?.chat?.store.prefs.model ?? "" }, set: { [weak self] model in _ = self?.chat?.setPrefs { $0.model = model } }),
            code: SetupCenter.Pref(get: { [weak code] in code?.prefs.model ?? "" }, set: { [weak code] model in _ = code?.setPrefs { $0.model = model } }),
            ask: { await desk.confirm($0) }, switched: { [weak code] in code?.sleepNow() }, chatWaits: { [weak self] in self?.chat?.setUpChanged() },
            push: { [weak self] in self?.mainWindow.send(command: "setup-changed", payload: $0) }))
        #if HS_DEV
        DevSetup.join(center, omlx)
        #else
        (omlx as? OmlxClient)?.own = center
        #endif
        let first = omp.onChange
        omp.onChange = { [weak center] in first?($0); center?.changed() }
        code.onModel = { [weak center] in center?.chose() }
        let commands = SetupBridge(center: center)
        bridge.extraHandlers.merge(commands.handlers) { _, new in new }
        (setup, setupBridge) = (center, commands)
    }

    /// The "Chat" section: talks with the model in oMLX and with nobody else, and knows nothing of Hermes. oMLX and its key are those of "Code". Search words go to
    /// oMLX, or to the search service that the owner gave a key for.
    private func setUpChat(_ code: CodeStore, _ omlx: OmlxFinding, saveKey: @escaping (String) -> Bool) {
        let places: OmlxClient.Places, internet: ChatWeb.Places, services: [ChatSearcher.Place], voice: ChatVoicing
        #if HS_DEV
        (places, internet, services, voice) = (DevCode.places, DevChat.internet, DevChat.services, DevChat.voice())
        #else
        (places, internet, services, voice) = (.mac, .internet, ChatSearcher.Place.real, ChatVoice())
        #endif
        let link = ChatOmlxLink(omlx: omlx, store: code, saveKey: saveKey, places: places)
        let first = omlx.onChange
        omlx.onChange = { first?($0); link.changed($0) }

        let data = AppPaths.dataDirectory, finders = services.map { ChatSearcher(data: data, place: $0) }
        let store = ChatStore(data: data, withoutKey: { finders.reduce(link.withoutKey($0)) { $1.withoutKey($0) } })
        // The program itself is the helper that reads files, see main.swift.
        let docs = ChatDocs(store: store, runner: CodeRunner(), app: Bundle.main.executableURL ?? URL(fileURLWithPath: CommandLine.arguments[0]))
        let known = docs.environment
        docs.environment = { [weak self] in self?.mainWindow.dropCoordinator?.environment(root: $0) ?? known($0) }
        let center = ChatCenter(ChatCenter.Parts(store: store, omlx: link, asker: ChatClient(omlx: link), reader: docs, web: ChatWeb(places: internet, reader: docs),
                                                 voice: voice, request: ChatRequest.self, passage: ChatPassage.self, finders: finders))

        center.onModel = { [weak self] in self?.setup?.chose() }
        let desk = ChatMacDesk(window: { [weak self] chat in chat == nil ? self?.mainWindow.window : self?.chatWindows?.window(chat ?? "") })
        let commands = ChatBridge(center: center, desk: desk), page = ChatMainPage(web: { [weak self] in self?.mainWindow.webView })
        commands.page = page
        bridge.extraHandlers.merge(commands.handlers) { _, new in new }

        let windows = ChatWindows(bridge: commands, parts: ChatWindows.Parts(
            files: { AppSchemeHandler(webRoot: AppPaths.webRoot, proxy: NetworkProxy(), localFiles: LocalFileRegistry()) },     // both know nothing
            withoutPeers: { AppDelegate.disablePeerConnections($0) != nil },
            rules: data.appendingPathComponent("web-rules", isDirectory: true),
            showMain: { AppLifetime.shared.showWindow(activate: true) { $0?.send(command: "open-page", payload: ["page": "local-chat"]) } },
            receive: { [weak self] promises, then in
                guard let drops = self?.mainWindow.dropCoordinator else { then([], []) {}; return }
                drops.receive(promises) { received, failed in
                    then(received.urls, failed.map(ChatRefusal.init)) { try? FileManager.default.removeItem(at: received.folder) }
                }
            }))
        AppLifetime.shared.closeChats = { [weak self, weak windows] in windows?.closeAll(); self?.phoneWindow?.close() }
        let gone = mainWindow.onPageGone
        mainWindow.onPageGone = { [weak center, weak page] in gone?(); if let page { center?.pageGone(page) } }
        (chat, chatDocs, chatBridge, chatWindows) = (center, docs, commands, windows)
        setUpPhone(commands)
    }

    /// The way in for the owner's phone. It listens to nothing before the owner has turned it on, and then only to 127.0.0.1.
    private func setUpPhone(_ bridge: ChatBridge) {
        var tailscale = PhoneTailscale(port: 48_444)
        // Dev builds only: a stand-in for Tailscale.
        if let program = AppPaths.devEnvironment("CAPIZ_PHONE_TAILSCALE") { tailscale.programs = [program] }
        let hub = PhoneHub(access: PhoneAccess(folder: AppPaths.dataDirectory.appendingPathComponent("phone", isDirectory: true)),
                           files: PhoneFiles(root: AppPaths.webRoot, manifest: WebManifest.files, matches: WebIntegrity.matches), tailscale: tailscale, bridge: bridge)
        AppLifetime.shared.staysForPhone = { [weak hub] in hub?.isNeeded == true }
        (phone, phoneWindow) = (hub, PhoneWindowController(hub))
        // The row in the side panel. It opens the window and nothing more: what can be done there stays out of the page's reach.
        self.bridge.extraHandlers["phone.show"] = { [weak self] _, reply in
            // One click, one time: typing doesn't count, and a click that was used is used up.
            guard UserIntent.takeActivation(5) else { SecurityLog.note("phone", "refused phone.show without a click"); reply(false, nil); return }
            self?.showPhone(nil)
            reply(true, nil)
        }
        hub.begin()
    }

    private var launchVoiceWebRTC: Bool?

    /// nil when this launch has no opening (one log line says why). `CAPIZ_OPENING=reduce-motion|voiceover|off`
    /// (dev builds only; OpeningOverlay knows `broken` and `stuck` too) checks a launch without it.
    private func openingLoader() -> OpeningLoader? {
        let dev = AppPaths.devEnvironment("CAPIZ_OPENING"), workspace = NSWorkspace.shared
        let reason = dev == "off" ? "switched off" : OpeningPlan.reasonToSkip(
            windowShown: !NSApp.isHidden,
            reduceMotion: workspace.accessibilityDisplayShouldReduceMotion || dev == "reduce-motion",
            voiceOver: workspace.isVoiceOverEnabled || dev == "voiceover", switchControl: workspace.isSwitchControlEnabled)
        guard let reason else { return OpeningLoader() }
        Log.info("opening: not played, \(reason)")
        return nil
    }

    /// The data folder a running Hermes Studio was built with. One that can't be read counts as ours.
    private static func usesOurData(_ app: NSRunningApplication) -> Bool {
        let folder = app.bundleURL.flatMap { Bundle(url: $0) }?.object(forInfoDictionaryKey: "HSDataDirectory") as? String
        return LaunchChecks.sameDataFolder(folder, ours: AppPaths.dataDirectory.path)
    }

    private func makeWebConfiguration() -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        // In-memory website data: nothing under ~/Library/WebKit. Persistent state goes through the bridge.
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(AppSchemeHandler(webRoot: AppPaths.webRoot, proxy: proxy, localFiles: localFiles),
                                   forURLScheme: AppSchemeHandler.scheme)
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        // Keep the page running while the window is covered or minimized, so streamed replies,
        // approvals and finish notifications arrive even when you're working in another app.
        config.preferences.inactiveSchedulingPolicy = .none
        // Security round (sec-web-10): no element fullscreen (a full-window spoofing surface; no feature uses it).
        config.preferences.isElementFullscreenEnabled = false
        // The Tab key reaches buttons and links too, not only text fields: everything in Capiz works without a mouse.
        config.preferences.tabFocusesLinks = true
        config.defaultWebpagePreferences.allowsContentJavaScript = true
        // Voice replies play when they arrive (by design; a trade-off).
        config.mediaTypesRequiringUserActionForPlayback = []
        // fix3 (H1): while the live read-only guard is on, WebRTC peer connections are off for the whole web view
        // (every frame and realm): their STUN/TURN/ICE sockets would reach any host and port outside the proxy, the
        // guard, NetworkPolicy, the CSP and the content rule list. Checked again after every page load (ReadOnlyWebGate).
        // Security round (sec-web-2 / sec-net-1 / webrtc-default): off in normal use too, unless the user allowed
        // GPT-Live voice (a native confirm, `hs.native.voiceWebRTC`); then only the main frame keeps it, behind the
        // preload's voice guard (no ICE servers, public remote candidates only, one user-started session at a time).
        // Stage 3 (N2): decided once per launch ("next launch" rule), also for a page rebuilt in menu bar mode.
        let voiceWebRTC = launchVoiceWebRTC ?? (!ReadOnlyGuard.isEnabled && (store.get([NativeBridge.voiceWebRTCKey])[NativeBridge.voiceWebRTCKey] as? Bool) == true)
        launchVoiceWebRTC = voiceWebRTC
        if ReadOnlyGuard.isEnabled { ReadOnlyGuard.noteWebRTCSwitch(Self.disablePeerConnections(config.preferences)) }
        else if voiceWebRTC { ReadOnlyGuard.noteWebRTCVoice() }
        else { ReadOnlyGuard.noteWebRTCDefault(Self.disablePeerConnections(config.preferences)) }
        // "Version/… Safari/…" lets the UI's browser detection pick its WebKit code paths.
        config.applicationNameForUserAgent = "Version/27.0 Safari/605.1.15 Capiz/\(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0")"

        let controller = WKUserContentController()
        controller.addScriptMessageHandler(bridge, contentWorld: .page, name: "hs")
        let boot: [String: Any] = [
            "platform": "macos",
            "titlebarHeight": MainWindowController.toolbarHeightHint,
            "trafficLightInset": 78,
            "version": Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0",
            // Capiz (Stage 2): → Capiz.boot.readOnly / readOnlyTier ('A' | 'B1' | 'B2' | null).
            "readOnly": ReadOnlyGuard.isEnabled,
            "readOnlyTier": ReadOnlyGuard.tierLabel ?? NSNull(),
            // Capiz (Stage 2): menu.popup understands `checked` and `header` items (studio/kit.mjs reads this
            // instead of inferring the capability from the readOnly key).
            "menuChecks": true,
            // Capiz (Stage 2 integration): dev build (CAPIZ_DEV=1) → preload.js keeps __hsCspViolations.
            "dev": DevHarness.isEnabled,
            // Security round: GPT-Live peer connections allowed (main frame only, behind the preload's voice guard).
            "voiceWebRTC": voiceWebRTC,
        ]
        let bootJSON = String(data: try! JSONSerialization.data(withJSONObject: boot), encoding: .utf8)!
        controller.addUserScript(WKUserScript(source: "window.__HS_BOOT = \(bootJSON);",
                                              injectionTime: .atDocumentStart, forMainFrameOnly: true))
        // Security round: preload.js must be the signed bundle's file (sec-local-8); it receives the per-launch proxy
        // nonce as a parameter of its own wrapper, so the nonce never sits on window or in a global (sec-web-1).
        let preloadURL = AppPaths.webRoot.appendingPathComponent("native/preload.js")
        if let data = try? Data(contentsOf: preloadURL), WebIntegrity.matches(relativePath: "native/preload.js", data: data),
           let preload = String(data: data, encoding: .utf8) {
            let nonceJSON = String(data: try! JSONSerialization.data(withJSONObject: NetworkProxy.nonce, options: [.fragmentsAllowed]), encoding: .utf8)!
            let wrapped = "((__hsProxyNonce) => {\n\(preload)\n})(\(nonceJSON));"
            controller.addUserScript(WKUserScript(source: wrapped, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        } else {
            SecurityLog.note("integrity", "preload.js missing or not the signed file; not injected")
            Log.error("preload.js missing or modified at \(preloadURL.path); the page gets no native bridge or network")
        }
        // fix3 (H1): second layer: every frame deletes the WebRTC names at document start (all frames when WebRTC is
        // off; only subframes when the user allowed GPT-Live voice, whose main-frame use the preload guards).
        if voiceWebRTC {
            controller.addUserScript(WKUserScript(source: "if (window.top !== window) { \(ReadOnlyGuard.webRTCRemovalScript) }", injectionTime: .atDocumentStart, forMainFrameOnly: false))
        } else {
            controller.addUserScript(WKUserScript(source: ReadOnlyGuard.webRTCRemovalScript, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        }
        config.userContentController = controller
        return config
    }

    /// fix3 (H1): turns WebRTC peer connections off through WebKit's own preference (private SPI: `-[WKPreferences
    /// _setPeerConnectionEnabled:]`, reached by key-value coding, or the `PeerConnectionEnabled` WKFeature). With it off
    /// WebKit exposes no RTCPeerConnection in any frame or realm. Returns how it was done, nil if this WebKit has
    /// neither switch (the guard then relies on the removal script and the post-load check, which quits on failure).
    static func disablePeerConnections(_ preferences: WKPreferences) -> String? {
        if preferences.responds(to: Selector(("_setPeerConnectionEnabled:"))),
           preferences.responds(to: Selector(("_peerConnectionEnabled"))) {
            preferences.setValue(false, forKey: "peerConnectionEnabled")   // KVC finds -_setPeerConnectionEnabled:
            if (preferences.value(forKey: "peerConnectionEnabled") as? Bool) == false { return "preference" }
        }
        let featuresSelector = Selector(("_features")), setSelector = Selector(("_setEnabled:forFeature:"))
        let preferencesClass: AnyObject = WKPreferences.self
        if preferencesClass.responds(to: featuresSelector), preferences.responds(to: setSelector),
           let features = preferencesClass.perform(featuresSelector)?.takeUnretainedValue() as? [NSObject],
           let feature = features.first(where: { ($0.value(forKey: "key") as? String) == "PeerConnectionEnabled" }) {
            typealias SetEnabled = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
            unsafeBitCast(preferences.method(for: setSelector), to: SetEnabled.self)(preferences, setSelector, false, feature)
            return "feature"
        }
        return nil
    }

    // MARK: - Read-only guard: direct loads and navigations (Capiz, Stage 2, dev only)

    /// Keeps the navigation gate alive (WKWebView holds its delegates weakly).
    private var readOnlyGate: ReadOnlyWebGate?

    /// Installs, before the page loads, (1) a content rule list that blocks every http, https, ws and wss load the
    /// web view makes itself, and (2) a navigation/UI delegate in front of the window controller that cancels http(s)
    /// subframe navigations and refuses browser opens of local addresses. The proxy and the WebSocket bridge (which
    /// carry the guard's own checks) are not WebKit loads, so they are unaffected. Fails closed: if the rule list
    /// can't be compiled, the app quits instead of running the read-only test without it.
    private func installReadOnlyWebGuards() -> Bool {
        let gate = ReadOnlyWebGate(inner: mainWindow)
        readOnlyGate = gate
        mainWindow.webView?.navigationDelegate = gate
        mainWindow.webView?.uiDelegate = gate

        // A store in Capiz's own data folder (the default store would write under ~/Library/WebKit).
        let storeURL = AppPaths.dataDirectory.appendingPathComponent("readonly-guard-rules", isDirectory: true)
        try? FileManager.default.createDirectory(at: storeURL, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        var compiled: WKContentRuleList?
        var failure: String?
        var finished = false
        if let store = WKContentRuleListStore(url: storeURL) {
            store.compileContentRuleList(forIdentifier: ReadOnlyGuard.directLoadRulesIdentifier,
                                         encodedContentRuleList: ReadOnlyGuard.directLoadRules) { list, error in
                compiled = list
                failure = error?.localizedDescription
                finished = true
            }
            let deadline = Date().addingTimeInterval(5)
            while !finished && Date() < deadline {
                RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.02))
            }
        } else {
            failure = "no rule store"
        }
        guard let compiled else {
            Log.error("LIVE READ-ONLY GUARD: the direct-load block could not be installed (\(failure ?? "timed out")); quitting")
            NSApp.terminate(nil)
            return false
        }
        mainWindow.webView?.configuration.userContentController.add(compiled)
        compiledRuleLists.append(compiled)   // Stage 3 (N2): added again to a rebuilt page
        Log.info("LIVE READ-ONLY GUARD: direct http(s)/ws(s) loads blocked; navigations gated")
        return true
    }

    /// Security round (sec-web-7): the direct-load block outside the guard. Same rules, own identifier and folder in
    /// the data directory. A failure is logged (the CSP still blocks those loads); the guard keeps its fail-closed copy.
    private func installDirectLoadRules() {
        let storeURL = AppPaths.dataDirectory.appendingPathComponent("web-rules", isDirectory: true)
        try? FileManager.default.createDirectory(at: storeURL, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard let store = WKContentRuleListStore(url: storeURL) else { SecurityLog.note("integrity", "no content rule store; direct-load block missing"); return }
        var compiled: WKContentRuleList?
        var finished = false
        store.compileContentRuleList(forIdentifier: "hermes-studio-direct-loads-v1", encodedContentRuleList: ReadOnlyGuard.directLoadRules) { list, _ in
            compiled = list
            finished = true
        }
        let deadline = Date().addingTimeInterval(5)
        while !finished && Date() < deadline { RunLoop.main.run(mode: .default, before: Date().addingTimeInterval(0.02)) }
        if let compiled {
            mainWindow.webView?.configuration.userContentController.add(compiled)
            compiledRuleLists.append(compiled)   // Stage 3 (N2): added again to a rebuilt page
            Log.info("direct http(s)/ws(s) loads blocked (content rule list)")
        } else {
            SecurityLog.note("integrity", "the direct-load content rule list could not be compiled; relying on the CSP")
        }
    }

    // MARK: - Stage 3 (N2): releasing and rebuilding the page (menu bar mode)

    /// The compiled direct-load rule lists (guard and normal use), kept so a rebuilt page gets them too.
    private var compiledRuleLists: [WKContentRuleList] = []

    /// Menu bar mode: the page's sockets close and the web view (with its configuration) is released.
    private func releasePage() -> Int32? {
        sockets.closeAll()
        code?.pageReleased()                // its work goes on
        if let page = chatBridge?.page { chat?.pageGone(page) }
        let pid = mainWindow.releaseWebView()
        bridge.webView = nil
        sockets.webView = nil
        return pid
    }

    /// A new page for the window: a fresh configuration (the launch-time WebRTC decision, the same scheme handler
    /// setup, preload, boot values and bridge), the same compiled rule lists and the same read-only gate, then loaded.
    private func rebuildPage() {
        guard mainWindow.webView == nil else { return }
        let configuration = makeWebConfiguration()
        for list in compiledRuleLists { configuration.userContentController.add(list) }
        let view = mainWindow.installWebView(configuration: configuration)
        if let gate = readOnlyGate {
            view.navigationDelegate = gate
            view.uiDelegate = gate
        }
        bridge.webView = view
        sockets.webView = view
        codePreview?.host = view
        mainWindow.load()
        Log.info("page rebuilt")
    }

    /// Security round (webrtc-default): with WebRTC off, every page load checks that no frame realm has a peer
    /// connection (the guard quits on failure in ReadOnlyWebGate; normal use logs a security line).
    private func checkWebRTCAfterLoad(_ webView: WKWebView) {
        guard !ReadOnlyGuard.isEnabled, ReadOnlyGuard.webRTCState != "voice" else { return }
        webView.evaluateJavaScript(ReadOnlyGuard.webRTCProbeScript, in: nil, in: .page) { result in
            let json: String?
            if case .success(let value) = result { json = value as? String } else { json = nil }
            if !ReadOnlyGuard.noteWebRTCProbe(json) { SecurityLog.note("webrtc", "a peer-connection interface is still reachable after load") }
        }
    }

    // MARK: - Lifecycle

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        // Default: closing the window quits the app, so nothing stays in memory. Stage 3 (N1): `lifetime.onClose` in
        // `hs.native.extras.v1` (the old hs.settings.keepRunningInMenuBar is migrated by AppLifetime).
        AppLifetime.shared.terminatesAfterLastWindowClosed
    }

    /// Stage 3 (N1): ⌘Q, the Quit menu item and logout ask the page for unsaved changes first (1.5 s at most).
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        AppLifetime.shared.shouldTerminate()
    }

    /// Stage 3 (N1): macOS' notification authorization may have changed in System Settings meanwhile.
    func applicationDidBecomeActive(_ notification: Notification) {
        Notifier.shared.refreshAuthorization()
        code?.cameToFront()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        // N2: rebuilds a released page. A main window that only hides comes back too, although a small window of "Chat" is visible; one that the
        // owner has put into the Dock stays there then.
        let hidden = mainWindow?.window.map { !$0.isVisible && !$0.isMiniaturized } ?? false
        if !flag || hidden { AppLifetime.shared.showWindow(activate: true, completion: nil) }
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        HotkeyService.shared.unregister()   // Stage 3 (N2): nothing outlives the process
        mainWindow?.opening?.end(.closed)
        // fix3: optional, since a launch refused at startup (L3) quits before these exist.
        sockets?.closeAll()
        phone?.endAll()                     // nobody comes in any more
        chatWindows?.closeAll()             // an empty chat goes with its window
        chat?.endAll()                      // what was written so far is stored
        code?.endAll()                      // omp with its commands, at most 3 s
        setup?.endAll()                     // Capiz's own oMLX, which both have used until now, at most 3 s
        endTemporary()                      // behind `code`, which lets the main thread go on
        store?.flush()
        Log.info("Capiz quit")
    }

    /// "Gone when you quit Capiz": what the temporary chats of "Chat" still have on the disk.
    private func endTemporary() {
        guard let chatDocs else { return }      // refused at startup: the folders belong to the Capiz that runs
        chatDocs.endAll()
        // Files that Photos or Mail were handing over, perhaps to a temporary chat. Nobody takes them any more, and the next start would remove them too.
        let incoming = AppPaths.incomingDirectory
        for name in (try? FileManager.default.contentsOfDirectory(atPath: incoming.path)) ?? [] where AttachmentStore.validId(name) != nil {
            try? FileManager.default.removeItem(at: incoming.appendingPathComponent(name, isDirectory: true))
        }
    }

    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    // MARK: - Menu actions

    @objc func newInSection(_ sender: Any?) { AppLifetime.shared.showWindow(activate: false) { $0?.send(command: "new-in-section") } }
    @objc func openSettings(_ sender: Any?) { AppLifetime.shared.showWindow(activate: false) { $0?.send(command: "open-settings") } }
    @objc func toggleSidebar(_ sender: Any?) { mainWindow.send(command: "toggle-sidebar") }
    @objc func searchChats(_ sender: Any?) { mainWindow.send(command: "search-chats") }
    @objc func focusComposer(_ sender: Any?) { mainWindow.send(command: "focus-composer") }
    @objc func zoomIn(_ sender: Any?) { zoom(1, ["delta": 1]) }
    @objc func zoomOut(_ sender: Any?) { zoom(-1, ["delta": -1]) }
    @objc func zoomReset(_ sender: Any?) { zoom(0, ["reset": true]) }
    /// In a small chat window: the size of its letters. 0 is the usual one.
    private func zoom(_ step: Int, _ page: [String: Any]) {
        if chatWindows?.hasKeyWindow == true { chat?.stepTextSize(step) } else { mainWindow.send(command: "zoom", payload: page) }
    }
    @objc func showPhone(_ sender: Any?) { phoneWindow?.show() }
    @objc func newChatWindow(_ sender: Any?) {
        Task { @MainActor [weak self] in if await self?.chatWindows?.openNew() != nil { NSSound.beep() } }       // five are open already
    }
    @objc func reloadUI(_ sender: Any?) {
        guard let codeBridge else { mainWindow.load(); return }
        codeBridge.mayLeave(.reload) { [weak self] go in if go { self?.mainWindow.load() } }
    }
    @objc func showMainWindow(_ sender: Any?) { AppLifetime.shared.showWindow(activate: true, completion: nil) }
    @objc func openDataFolder(_ sender: Any?) {
        // Stage 3 (N1, P0-1): dev builds record it instead of opening Finder (tests never open real apps).
        if DevHarness.isEnabled { DevHarness.recordOpen(path: AppPaths.dataDirectory.path, op: "menu.openDataFolder"); return }
        NSWorkspace.shared.open(AppPaths.dataDirectory)
    }
    @objc func showAbout(_ sender: Any?) { mainWindow.showWindow(nil); mainWindow.send(command: "open-about") }
    // Capiz (Stage 2): Go menu and View > Refresh Page (handled by Web/studio/shell.mjs).
    @objc func goToPage(_ sender: NSMenuItem) {
        guard let page = sender.representedObject as? String else { return }
        mainWindow.showWindow(nil)
        mainWindow.send(command: "open-page", payload: ["page": page])
    }
    @objc func pageBack(_ sender: Any?) { mainWindow.send(command: "page-back") }

    /// Stage 3 (N1, DESIGN-3 §7.11 and §11.2): the Chat menu, the File additions and Go › Agents and Rooms… send a page
    /// command named by the item (`representedObject = ["command": name, "payload": {…}]`).
    @objc func sendPageCommand(_ sender: NSMenuItem) {
        guard let spec = sender.representedObject as? [String: Any], let name = spec["command"] as? String else { return }
        mainWindow.showWindow(nil)
        mainWindow.send(command: name, payload: spec["payload"] as? [String: Any] ?? [:])
    }

    /// Enabled states of the page-command items from the page's last `app.status.chat` (and `readOnly`). Before any
    /// status arrives, everything is enabled except Stop Reply, Capture Screen, Room Details and Customise Agent.
    /// File's first entry gets its title here: it says what ⌘N makes in the open section.
    func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
        if menuItem.action == #selector(newInSection(_:)) {
            menuItem.title = mainWindow.sections.section.newTitle
            return mainWindow.window?.attachedSheet == nil      // not while the folder of a new project is being chosen
        }
        guard menuItem.action == #selector(sendPageCommand(_:)),
              let name = (menuItem.representedObject as? [String: Any])?["command"] as? String else { return true }
        // N2 (n1-L6): the native guard wins over the page's readOnly flag.
        return MainMenu.commandEnabled(name, chat: AppLifetime.shared.status.chat,
                                       readOnly: ReadOnlyGuard.isEnabled || (AppLifetime.shared.status.snapshot?["readOnly"] as? Bool ?? false))
    }
    @objc func refreshPage(_ sender: Any?) { mainWindow.send(command: "page-refresh") }

    /// Capiz Help (placeholder): the page may handle `open-help`; otherwise a short native panel.
    @objc func showHelp(_ sender: Any?) {
        mainWindow.showWindow(nil)
        NSApp.activate(ignoringOtherApps: true)
        mainWindow.send(command: "open-help") { [weak self] handled in
            if !handled { self?.showHelpPanel() }
        }
    }

    private func showHelpPanel() {
        // Stage 3 (N1, S16): dev builds never show a real alert; the harness sees it as a recorded confirm.
        if DevHarness.isEnabled {
            DevHarness.recordConfirm(kind: "help", title: "Capiz Help", message: "(native help panel; dev builds don't show it)", answer: false)
            return
        }
        let alert = NSAlert()
        alert.messageText = "Capiz Help"
        alert.informativeText = """
        Capiz is an unofficial community client for your local Hermes Agent. \
        It talks to the Hermes gateway that Hermes Desktop uses, and leaves it running when you quit.

        ⌘1 Agents · ⌘2 Chat · ⌘3 Code · ⌘N new chat or project · ⌘K search · ⌘L focus the composer · ⌘, settings · ⌃⌘S toggle the sidebar.
        """
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Hermes Agent Docs")
        let open: (NSApplication.ModalResponse) -> Void = { response in
            // sec-fix4 (rck3-4): through ExternalOpener (one of Capiz's own fixed links; dev builds record it).
            if response == .alertSecondButtonReturn, let url = URL(string: "https://hermes-agent.nousresearch.com/docs") {
                ExternalOpener.openStudioLink(url, via: "help")
            }
        }
        if let window = mainWindow.window, window.isVisible { alert.beginSheetModal(for: window, completionHandler: open) }
        else { open(alert.runModal()) }
    }

    // MARK: - Notifications (UNUserNotificationCenterDelegate)

    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        // Posted only while the window wasn't focused; if the user came back meanwhile, stay quiet.
        let focused = NSApp.isActive && mainWindow?.window?.isKeyWindow == true
        completionHandler(focused ? [] : [.banner, .sound, .list])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let userInfo = response.notification.request.content.userInfo
        DispatchQueue.main.async { [weak self] in
            defer { completionHandler() }
            _ = self?.openNotificationTarget(userInfo: userInfo, activate: true)
        }
    }

    /// Capiz (notify contract): a click on a notification brings the window forward and runs the UI command
    /// its userInfo names (`open-page {page, params, profile}` or `open-session {sessionId, profile}`, NotifyRoute).
    /// Before the window exists (the click launched the app) the command waits for it. The dev harness's
    /// `notifyclick` calls this with `activate: false`, so a test never takes focus from the user's other apps.
    /// Main thread only. Returns the command sent (or held), nil when the notification names nothing to open.
    @discardableResult
    func openNotificationTarget(userInfo: [AnyHashable: Any], activate: Bool) -> (name: String, payload: [String: Any])? {
        let command = NotifyRoute.command(for: userInfo)
        guard let mainWindow else {
            if let command { pendingNotificationCommand = command }
            return command
        }
        // In menu bar mode "Code" works on without the page and can ask something: then the page is built again first.
        if activate || !AppLifetime.shared.pageAlive { AppLifetime.shared.showWindow(activate: activate, completion: nil) }
        if activate {
            mainWindow.window?.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        if let command {
            if DevHarness.isEnabled { Log.info("notification click → \(command.name)\(command.name == "open-page" ? " \(command.payload["page"] ?? "")" : "")") }
            mainWindow.send(command: command.name, payload: command.payload)
        }
        return command
    }
}

enum MainMenu {
    static func build(target: AppDelegate) -> NSMenu {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(item("About Capiz", #selector(AppDelegate.showAbout(_:)), "", target))
        appMenu.addItem(.separator())
        appMenu.addItem(item("Settings…", #selector(AppDelegate.openSettings(_:)), ",", target))
        appMenu.addItem(item("Chat on Your Phone…", #selector(AppDelegate.showPhone(_:)), "", target))
        appMenu.addItem(item("Open Data Folder", #selector(AppDelegate.openDataFolder(_:)), "", target))
        appMenu.addItem(.separator())
        appMenu.addItem(NSMenuItem(title: "Hide Capiz", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h"))
        let hideOthers = NSMenuItem(title: "Hide Others", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(hideOthers)
        appMenu.addItem(NSMenuItem(title: "Show All", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: ""))
        appMenu.addItem(.separator())
        appMenu.addItem(NSMenuItem(title: "Quit Capiz", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"))
        appItem.submenu = appMenu
        main.addItem(appItem)

        let fileItem = NSMenuItem()
        let fileMenu = NSMenu(title: "File")
        fileMenu.addItem(item("New Chat", #selector(AppDelegate.newInSection(_:)), "n", target))     // "New Project" in Code
        // Stage 3 (N1, DESIGN-3 §7.11): New Chat with Agent… ⇧⌘N · New Room… ⌥⌘N.
        fileMenu.addItem(command("New Chat with Agent…", "open-switcher", ["mode": "new-chat"], "n", [.command, .shift], target))
        fileMenu.addItem(command("New Room…", "new-room", [:], "n", [.command, .option], target))
        fileMenu.addItem(item("New Chat Window", #selector(AppDelegate.newChatWindow(_:)), "", target))
        fileMenu.addItem(item("Search…", #selector(AppDelegate.searchChats(_:)), "k", target))
        fileMenu.addItem(.separator())
        fileMenu.addItem(NSMenuItem(title: "Close Window", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w"))
        fileItem.submenu = fileMenu
        main.addItem(fileItem)

        // Standard Edit menu: required for ⌘C/⌘V/⌘A/undo to work inside the web view.
        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(NSMenuItem(title: "Undo", action: Selector(("undo:")), keyEquivalent: "z"))
        let redo = NSMenuItem(title: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(redo)
        editMenu.addItem(.separator())
        editMenu.addItem(NSMenuItem(title: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x"))
        editMenu.addItem(NSMenuItem(title: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c"))
        editMenu.addItem(NSMenuItem(title: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v"))
        let pasteMatch = NSMenuItem(title: "Paste and Match Style", action: #selector(NSTextView.pasteAsPlainText(_:)), keyEquivalent: "v")
        pasteMatch.keyEquivalentModifierMask = [.command, .option, .shift]
        editMenu.addItem(pasteMatch)
        editMenu.addItem(NSMenuItem(title: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a"))
        // No own "Emoji & Symbols" item: AppKit appends its standard one (⌃⌘Space, plus the fn/globe alternate) to a menu
        // titled "Edit", so an explicit item showed twice (integ-runtime).
        editItem.submenu = editMenu
        main.addItem(editItem)

        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "View")
        let sidebar = item("Toggle Sidebar", #selector(AppDelegate.toggleSidebar(_:)), "s", target)
        sidebar.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(sidebar)
        let focus = item("Focus Composer", #selector(AppDelegate.focusComposer(_:)), "l", target)
        viewMenu.addItem(focus)
        viewMenu.addItem(.separator())
        viewMenu.addItem(item("Bigger Text", #selector(AppDelegate.zoomIn(_:)), "+", target))
        viewMenu.addItem(item("Smaller Text", #selector(AppDelegate.zoomOut(_:)), "-", target))
        viewMenu.addItem(item("Actual Size", #selector(AppDelegate.zoomReset(_:)), "0", target))
        viewMenu.addItem(.separator())
        viewMenu.addItem(item("Refresh Page", #selector(AppDelegate.refreshPage(_:)), "r", target))
        let reload = item("Reload Interface", #selector(AppDelegate.reloadUI(_:)), "r", target)
        reload.keyEquivalentModifierMask = [.command, .shift]
        viewMenu.addItem(reload)
        let fullscreen = NSMenuItem(title: "Enter Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fullscreen.keyEquivalentModifierMask = [.command, .control]
        viewMenu.addItem(fullscreen)
        viewItem.submenu = viewMenu
        main.addItem(viewItem)

        // Capiz (Stage 2): Go menu: the three sections, then the pages in sidebar order (Web/studio/registry.mjs NAV_ITEMS).
        let goItem = NSMenuItem()
        let goMenu = NSMenu(title: "Go")
        // Stage 3 (N1, DESIGN-3 §7.11): Agents and Rooms… ⌘J (the switcher).
        goMenu.addItem(command("Agents and Rooms…", "open-switcher", ["mode": "go"], "j", [.command], target))
        goMenu.addItem(.separator())
        let sections = SectionState.Section.allCases
        for (index, section) in sections.enumerated() {
            goMenu.addItem(command(section.title, "open-section", ["section": section.rawValue], String(index + 1), [.command], target))
        }
        goMenu.addItem(.separator())
        for (index, entry) in goPages.enumerated() {
            let number = sections.count + index + 1
            if number == 10 { goMenu.addItem(.separator()) }
            let pageItem = item(entry.title, #selector(AppDelegate.goToPage(_:)), number < 10 ? String(number) : "", target)
            pageItem.representedObject = entry.id
            goMenu.addItem(pageItem)
        }
        goMenu.addItem(.separator())
        goMenu.addItem(item("Back", #selector(AppDelegate.pageBack(_:)), "[", target))
        goItem.submenu = goMenu
        main.addItem(goItem)

        // Stage 3 (N1, DESIGN-3 §7.11): the Agents menu (the chats with Hermes), after Go and before Window. The items send page commands
        // (DESIGN-3 §11.2); Return-based actions are never key equivalents (they would break typing).
        let chatItem = NSMenuItem()
        let chatMenu = NSMenu(title: "Agents")
        chatMenu.addItem(command("Attach Files…", "attach-files", [:], "a", [.command, .shift], target))
        chatMenu.addItem(command("Add a Link…", "add-link", [:], "", [], target))
        chatMenu.addItem(command("Capture Screen…", "capture-screen", [:], "s", [.command, .shift], target))
        chatMenu.addItem(.separator())
        chatMenu.addItem(command("Choose Model…", "open-model-menu", [:], "m", [.command, .shift], target))
        chatMenu.addItem(command("Commands…", "open-palette", [:], "/", [.command], target))
        chatMenu.addItem(command("Dictate", "dictate", [:], "d", [.command, .shift], target))
        chatMenu.addItem(.separator())
        chatMenu.addItem(command("Stop Reply", "stop", [:], ".", [.command], target))
        chatMenu.addItem(.separator())
        chatMenu.addItem(command("Room Details", "toggle-room-details", [:], "i", [.command, .control], target))
        chatMenu.addItem(command("Customise Agent…", "customise-agent", [:], "", [], target))
        chatItem.submenu = chatMenu
        main.addItem(chatItem)

        let windowItem = NSMenuItem()
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(NSMenuItem(title: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m"))
        windowMenu.addItem(NSMenuItem(title: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: ""))
        windowMenu.addItem(.separator())
        windowMenu.addItem(item("Capiz", #selector(AppDelegate.showMainWindow(_:)), "0", target))
        windowItem.submenu = windowMenu
        main.addItem(windowItem)
        NSApp.windowsMenu = windowMenu

        let helpItem = NSMenuItem()
        let helpMenu = NSMenu(title: "Help")
        helpMenu.addItem(item("Capiz Help", #selector(AppDelegate.showHelp(_:)), "?", target))
        helpItem.submenu = helpMenu
        main.addItem(helpItem)
        NSApp.helpMenu = helpMenu
        return main
    }

    /// Capiz (Stage 2): page ids and titles for the Go menu, below the three sections (⌘1…⌘3); the first six get ⌘4…⌘9.
    static let goPages: [(id: String, title: String)] = [
        ("inbox", "Inbox"), ("routines", "Routines"), ("agents", "Team"), ("kanban", "Kanban"), ("library", "Library"), ("pages", "All pages"),
        ("connections", "Connections"), ("skills", "Skills"), ("tools", "Tools"), ("memory", "Memory"), ("market", "Hermes Market"),
        ("local-models", "Models for Hermes"), ("system", "System"), ("models", "Models"),
    ]

    /// Stage 3 (N1): a menu item that sends one page command (AppDelegate.sendPageCommand).
    private static func command(_ title: String, _ name: String, _ payload: [String: Any], _ key: String,
                                _ modifiers: NSEvent.ModifierFlags, _ target: AnyObject) -> NSMenuItem {
        let entry = item(title, #selector(AppDelegate.sendPageCommand(_:)), key, target)
        if !key.isEmpty { entry.keyEquivalentModifierMask = modifiers }
        entry.representedObject = ["command": name, "payload": payload] as [String: Any]
        return entry
    }

    /// Stage 3 (N1): whether a page-command item is enabled, from the page's last `app.status.chat` flags (nil = no
    /// status yet). Pure, so the rule is readable in one place.
    static func commandEnabled(_ name: String, chat: AppStatusIntake.ChatFlags?, readOnly: Bool) -> Bool {
        switch name {
        case "stop": return chat?.running ?? false
        case "capture-screen": return chat?.canCapture ?? false
        case "toggle-room-details": return chat?.inRoom ?? false
        case "customise-agent": return chat?.hasAgent ?? false
        case "attach-files", "add-link": return chat?.canAttach ?? true
        case "open-model-menu": return chat.map { $0.hasAgent && !$0.inRoom } ?? true
        case "new-room": return !readOnly
        default: return true
        }
    }

    /// Stage 3 (N2): every key equivalent in the main menu, refused as a quick-ask shortcut (HotkeySpec).
    static func shortcuts(in menu: NSMenu?) -> [HotkeySpec.Shortcut] {
        guard let menu else { return [] }
        var out: [HotkeySpec.Shortcut] = []
        for entry in menu.items {
            if !entry.keyEquivalent.isEmpty {
                let mask = entry.keyEquivalentModifierMask
                if let shortcut = HotkeySpec.shortcut(menuKey: entry.keyEquivalent, command: mask.contains(.command), shift: mask.contains(.shift),
                                                      option: mask.contains(.option), control: mask.contains(.control)) {
                    out.append(shortcut)
                }
            }
            out += shortcuts(in: entry.submenu)
        }
        return out
    }

    private static func item(_ title: String, _ action: Selector, _ key: String, _ target: AnyObject) -> NSMenuItem {
        let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
        i.target = target
        return i
    }
}

/// Capiz (Stage 2, dev read-only guard; f0fix RG-2/RG-7): sits in front of the window controller as the web
/// view's navigation and UI delegate while the guard is on. It answers only the two navigation decisions (subframe
/// http(s) loads are cancelled; main-frame and new-window opens of local addresses are refused) and forwards every
/// other delegate method, and every allowed decision, to the window controller unchanged.
final class ReadOnlyWebGate: NSObject, WKNavigationDelegate, WKUIDelegate {
    private weak var inner: (NSObject & WKNavigationDelegate & WKUIDelegate)?

    init(inner: NSObject & WKNavigationDelegate & WKUIDelegate) {
        self.inner = inner
        super.init()
    }

    override func responds(to aSelector: Selector!) -> Bool {
        super.responds(to: aSelector) || (inner?.responds(to: aSelector) ?? false)
    }

    override func forwardingTarget(for aSelector: Selector!) -> Any? {
        if let inner, inner.responds(to: aSelector) { return inner }
        return super.forwardingTarget(for: aSelector)
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let url = navigationAction.request.url {
            let mainFrame = navigationAction.targetFrame?.isMainFrame ?? true
            if ReadOnlyGuard.checkNavigation(url, mainFrame: mainFrame, via: mainFrame ? "navigation" : "subframe") != nil {
                decisionHandler(.cancel)
                return
            }
        }
        guard let inner else { decisionHandler(.cancel); return }
        let delegate: WKNavigationDelegate = inner
        if delegate.webView?(webView, decidePolicyFor: navigationAction, decisionHandler: decisionHandler) == nil {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url, ReadOnlyGuard.checkNavigation(url, mainFrame: true, via: "new-window") != nil {
            return nil
        }
        return inner?.webView?(webView, createWebViewWith: configuration, for: navigationAction, windowFeatures: windowFeatures)
    }

    /// fix3 (H1): after every page load, check in the page's own world that no WebRTC interface is reachable in the
    /// main frame or in a fresh frame realm; if one is, quit (fail closed, like a rule list that won't compile).
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let delegate: WKNavigationDelegate? = inner
        delegate?.webView?(webView, didFinish: navigation)
        guard ReadOnlyGuard.isEnabled else { return }
        webView.evaluateJavaScript(ReadOnlyGuard.webRTCProbeScript, in: nil, in: .page) { result in
            let json: String?
            if case .success(let value) = result { json = value as? String } else { json = nil }
            if !ReadOnlyGuard.noteWebRTCProbe(json) {
                Log.error("LIVE READ-ONLY GUARD: quitting (WebRTC could reach the network outside the guard)")
                Log.flush()
                AppLifetime.shared.forceQuit = true   // Stage 3 (N1): fail closed, never waits for the page's unsaved changes
                NSApp.terminate(nil)
            }
        }
    }
}

/// The preview of "Code" shows a page that Capiz did not make, in Capiz's own window. A click or a key there says nothing about
/// what Capiz's own page asks for, so `UserIntent` must not count it (a command of the main menu, also by its shortcut, still counts).
private enum PreviewInput {
    /// The last button or key went down in the preview. Where a button is let go does not matter.
    private static var pressed = false

    static func holds(_ event: NSEvent?, in window: NSWindow) -> Bool {
        guard let event, event.window === window else { return false }
        switch event.type {
        case .leftMouseDown, .rightMouseDown, .otherMouseDown:
            let content = window.contentView
            pressed = isPreview(content?.hitTest(content?.superview?.convert(event.locationInWindow, from: nil) ?? event.locationInWindow))
        case .keyDown: pressed = isPreview(window.firstResponder as? NSView)
        default: break
        }
        return pressed
    }

    /// Whether something was chosen in a menu of that page: one of its lists, or the menu of the right mouse button.
    static func chose(in menu: NSMenu?) -> Bool {
        guard pressed, var top = menu else { return false }
        while let above = top.supermenu { top = above }
        return top !== NSApp.mainMenu
    }

    private static func isPreview(_ view: NSView?) -> Bool {
        sequence(first: view, next: { $0?.superview }).contains { $0 is CodePreviewBox }
    }
}
