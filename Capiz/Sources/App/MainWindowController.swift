import AppKit
import WebKit

/// The three sections of Capiz, as the page last described them (bridge op `window.setSections`). The page decides everything,
/// the title bar and the menus only draw it. Its words are looked up here; one that isn't known counts as empty.
struct SectionState: Equatable {
    enum Section: String, CaseIterable {
        case hermes, chat, code

        var title: String {
            switch self {
            case .hermes: return "Agents"
            case .chat: return "Chat"
            case .code: return "Code"
            }
        }
        /// What ⌘N makes here: the pencil's label and File's first entry.
        var newTitle: String { self == .code ? "New Project" : "New Chat" }
    }
    enum Mark: String { case accent, warn, danger, busy }

    var show = false
    var section = Section.hermes
    var marks: [Section: Mark] = [:]
    var tips: [Section: String] = [:]

    init() {}

    init(_ body: [String: Any]) {
        show = body["show"] as? Bool ?? false
        section = (body["section"] as? String).flatMap(Section.init) ?? .hermes
        let words = body["marks"] as? [String: Any] ?? [:], texts = body["tips"] as? [String: Any] ?? [:]
        for section in Section.allCases {
            marks[section] = (words[section.rawValue] as? String).flatMap(Mark.init)
            let tip = NotifyText.clean(String((texts[section.rawValue] as? String ?? "").prefix(1000)), max: 200)
            if !tip.isEmpty { tips[section] = tip }
        }
    }
}

/// The main window: a full-size-content window with a transparent, draggable title bar,
/// a vibrancy layer behind the (transparent) web sidebar, and the web UI filling the window.
final class MainWindowController: NSWindowController, NSWindowDelegate, NSToolbarDelegate, WKNavigationDelegate, WKUIDelegate {
    /// Stage 3 (N2): nil while the page is released (menu bar mode: the window is closed and the web view, its page,
    /// timers and sockets are gone). `installWebView` puts a new one in place.
    private(set) var webView: WKWebView?
    private let bridge: NativeBridge
    private let vibrancy = NSVisualEffectView()
    private var sidebarVisible = true
    /// Capiz: commands sent before the page (and its command bus) finished loading are
    /// queued here and flushed after navigation finishes (e.g. a notification click at launch).
    private var pageLoaded = false
    /// Stage 3 (N1): AppLifetime asks the page for unsaved changes only once it has loaded.
    var isPageLoaded: Bool { pageLoaded && webView != nil }
    /// Security round: called after every finished page load (AppDelegate's WebRTC check).
    var onPageLoaded: ((WKWebView) -> Void)?
    /// The page is being loaded again, or its process ended: what it was told is lost.
    var onPageGone: (() -> Void)?
    private var queuedCommands: [(name: String, payload: [String: Any])] = []
    /// Stage 3 (N3): native drag and drop for the web view (AppDelegate sets it; every web view this window gets uses it).
    var dropCoordinator: DropCoordinator? {
        didSet { (webView as? StudioWebView)?.dropHandler = dropCoordinator }
    }

    static let toolbarHeightHint: CGFloat = 52

    init(configuration: WKWebViewConfiguration, bridge: NativeBridge) {
        self.bridge = bridge
        // Stage 3 (N3): StudioWebView takes file drops natively (DropIntake) before WebKit could hand them to the page.
        let initialWebView = StudioWebView(frame: .zero, configuration: configuration)
        webView = initialWebView

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1240, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = "Capiz"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.minSize = NSSize(width: 720, height: 520)
        window.isRestorable = false                 // no Saved Application State on disk
        window.tabbingMode = .disallowed
        window.setFrameAutosaveName("")             // frame is persisted via our own store instead
        window.backgroundColor = NSColor(calibratedRed: 0.07, green: 0.07, blue: 0.09, alpha: 1)

        super.init(window: window)
        window.delegate = self

        let toolbar = NSToolbar(identifier: "CapizToolbar")
        toolbar.delegate = self
        toolbar.displayMode = .iconOnly
        toolbar.showsBaselineSeparator = false
        toolbar.autosavesConfiguration = false      // no toolbar state in NSUserDefaults
        toolbar.allowsUserCustomization = false
        window.toolbar = toolbar
        window.toolbarStyle = .unified

        buildContent()
        attach(initialWebView)
        #if HS_DEV
        if DevCode.isTryCopy { DevTag.hang(in: window) }
        #endif
        restoreFrame()
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    private func buildContent() {
        guard let window, let content = window.contentView else { return }
        vibrancy.material = .sidebar
        vibrancy.blendingMode = .behindWindow
        vibrancy.state = .followsWindowActiveState
        vibrancy.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(vibrancy)
        NSLayoutConstraint.activate([
            vibrancy.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            vibrancy.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            vibrancy.topAnchor.constraint(equalTo: content.topAnchor),
            vibrancy.bottomAnchor.constraint(equalTo: content.bottomAnchor),
        ])
    }

    /// The web view's own setup and place in the window (at launch, and again after menu bar mode released the page).
    private func attach(_ webView: WKWebView) {
        guard let window, let content = window.contentView else { return }
        webView.translatesAutoresizingMaskIntoConstraints = false
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")   // let vibrancy show through transparent regions
        webView.underPageBackgroundColor = .clear
        webView.allowsMagnification = false
        webView.allowsBackForwardNavigationGestures = false
        // Security round (sec-net-4): no force-click / Look Up link previews (they load a URL outside every policy).
        webView.allowsLinkPreview = false
        (webView as? StudioWebView)?.dropHandler = dropCoordinator
        #if DEBUG && HS_DEV
        webView.isInspectable = true
        #endif
        // sec-local-2: the inspector switch exists only in dev builds.
        if AppPaths.devEnvironment("CAPIZ_INSPECT") == "1" { webView.isInspectable = true }
        content.addSubview(webView, positioned: .above, relativeTo: vibrancy)

        NSLayoutConstraint.activate([
            webView.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            webView.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            webView.topAnchor.constraint(equalTo: content.topAnchor),
            webView.bottomAnchor.constraint(equalTo: content.bottomAnchor),
        ])
    }

    func load() {
        pageLoaded = false
        let url = URL(string: "\(AppSchemeHandler.origin)/sidepanel.html")!
        webView?.load(URLRequest(url: url))
    }

    // MARK: - The startup opening

    /// The opening while it covers the page, else nil.
    private(set) var opening: OpeningOverlay?

    /// Covers the whole window content with the opening's picture. Called before the window is first shown.
    func playOpening(_ loader: OpeningLoader, light: Bool) {
        guard opening == nil, let content = window?.contentView, let page = webView as? StudioWebView else { return }
        let overlay = OpeningOverlay(page: page, light: light, loader: loader,
                                     hideToolbar: { [weak self] in self?.setToolbarHidden($0) },
                                     onGone: { [weak self] in self?.opening = nil })
        overlay.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(overlay, positioned: .above, relativeTo: page)
        NSLayoutConstraint.activate([
            overlay.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            overlay.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            overlay.topAnchor.constraint(equalTo: content.topAnchor),
            overlay.bottomAnchor.constraint(equalTo: content.bottomAnchor),
        ])
        opening = overlay
        overlay.begin()
    }

    /// The toolbar's buttons and title would float over the picture. The window buttons stay.
    private var toolbarHidden = false
    private func setToolbarHidden(_ hidden: Bool) {
        toolbarHidden = hidden      // for the sections, which may come while the picture is there
        if #available(macOS 15.0, *) {
            for item in window?.toolbar?.items ?? [] { item.isHidden = hidden }
        } else {
            // macOS 14 can't hide single items: the view that holds them, beside the window buttons.
            window?.standardWindowButton(.closeButton)?.superview?.subviews
                .filter { NSStringFromClass(type(of: $0)).contains("Toolbar") }
                .forEach { $0.isHidden = hidden }
        }
    }

    // MARK: - Releasing and rebuilding the page (Stage 3, N2: menu bar mode)

    /// Menu bar mode: the page and everything it holds go away. The web view stops, loses its delegates, script
    /// handlers, user scripts and rule lists, leaves the window and is released (with its configuration, so WebKit can
    /// end its helper processes). Queued commands are dropped. Returns the WebContent process id (dev builds only, for
    /// the harness's `lifetime` check that it ended), or nil.
    @discardableResult
    func releaseWebView() -> Int32? {
        guard let view = webView else { return nil }
        opening?.end(.closed)
        let pid = DevHarness.isEnabled ? Self.webContentProcessId(view) : nil
        view.stopLoading()
        view.navigationDelegate = nil
        view.uiDelegate = nil
        view.configuration.userContentController.removeAllScriptMessageHandlers()
        view.configuration.userContentController.removeAllUserScripts()
        view.configuration.userContentController.removeAllContentRuleLists()
        view.removeFromSuperview()
        webView = nil
        pageLoaded = false
        queuedCommands.removeAll()
        setSections(SectionState())
        return pid
    }

    /// A new web view in the window (after `releaseWebView`); the caller sets the delegates it needs and loads it.
    @discardableResult
    func installWebView(configuration: WKWebViewConfiguration) -> WKWebView {
        if webView != nil { releaseWebView() }
        let view = StudioWebView(frame: .zero, configuration: configuration)
        webView = view
        attach(view)
        return view
    }

    /// Dev builds only: WebKit's own process id for the page (WebKit SPI, guarded with responds(to:)).
    static func webContentProcessId(_ view: WKWebView) -> Int32? {
        let selector = NSSelectorFromString("_webProcessIdentifier")
        guard view.responds(to: selector), let value = view.value(forKey: "_webProcessIdentifier") as? NSNumber else { return nil }
        let pid = value.int32Value
        return pid > 0 ? pid : nil
    }

    /// Page hooks native code may call directly (the frozen `window.__hsApp` contract), arguments passed as values.
    static let pageHooks: Set<String> = ["openDirectChat", "openRoom", "quickAsk"]

    /// Whether `window.__hsApp[name]` is a function (false while the page is released or still loading).
    func hasPageHook(_ name: String, completion: @escaping (Bool) -> Void) {
        guard Self.pageHooks.contains(name), pageLoaded, let webView else { completion(false); return }
        webView.callAsyncJavaScript("const app = window.__hsApp; return !!(app && typeof app[name] === 'function');",
                                    arguments: ["name": name], in: nil, in: .page) { result in
            if case .success(let value) = result { completion((value as? Bool) ?? ((value as? NSNumber)?.boolValue ?? false)) }
            else { completion(false) }
        }
    }

    /// Whether chat-core is up in the page (`window.__hsApp` exists): quick ask waits for it after a page boot.
    func appReady(completion: @escaping (Bool) -> Void) {
        guard pageLoaded, let webView else { completion(false); return }
        webView.callAsyncJavaScript("return !!window.__hsApp;", arguments: [:], in: nil, in: .page) { result in
            if case .success(let value) = result { completion((value as? Bool) ?? ((value as? NSNumber)?.boolValue ?? false)) }
            else { completion(false) }
        }
    }

    /// Calls `window.__hsApp[name](...args)`; completion gets true when the hook answered `true`.
    func callPageHook(_ name: String, arguments: [Any], completion: ((Bool) -> Void)? = nil) {
        guard Self.pageHooks.contains(name), pageLoaded, let webView else { completion?(false); return }
        let script = """
        const app = window.__hsApp;
        const f = app && app[name];
        if (typeof f !== 'function') return false;
        const r = await f.apply(app, args);
        return r === true;
        """
        webView.callAsyncJavaScript(script, arguments: ["name": name, "args": arguments], in: nil, in: .page) { result in
            if case .success(let value) = result { completion?((value as? Bool) ?? ((value as? NSNumber)?.boolValue ?? false)) }
            else { completion?(false) }
        }
    }

    // MARK: - Photo details (Stage 3, N3S-1)

    /// A script world of its own for re-encoding pictures: page script can neither see nor change it.
    private static let photoWorld = WKContentWorld.world(name: "hs-photo-details")

    /// Same steps as chat-core's `studioImageForDraft` (the composer path, T-DD-5): decode in the sandboxed web content
    /// process, draw on a canvas, encode again (PNG for PNG/GIF, JPEG 0.9 otherwise; long edge ≤ 4096 px, ≤ 40 MP).
    /// The new bytes carry no photo details (location, camera, time). The app process never decodes them (T-DD-4).
    private static let reencodeScript = """
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const bitmap = await createImageBitmap(new Blob([bytes], { type: mime }));
    try {
      if (!bitmap.width || !bitmap.height || bitmap.width * bitmap.height > 40000000) return null;
      const scale = Math.min(1, 4096 / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const type = /png|gif/.test(mime) ? 'image/png' : 'image/jpeg';
      let out;
      if (typeof OffscreenCanvas === 'function') {
        const canvas = new OffscreenCanvas(width, height);
        canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
        out = await canvas.convertToBlob({ type, quality: 0.9 });
      } else {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0, width, height);
        out = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.9));
      }
      if (!out) return null;
      const data = new Uint8Array(await out.arrayBuffer());
      let text = '';
      for (let i = 0; i < data.length; i += 0x8000) text += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000));
      return { base64: btoa(text), mime: out.type };
    } finally {
      bitmap.close();
    }
    """

    /// A staged picture (base64) re-encoded without its photo details → (base64, "image/png" | "image/jpeg"), or
    /// (nil, nil) when the page isn't loaded, the picture doesn't decode, or the result is not a PNG/JPEG within the
    /// picture cap. Used for quick-ask pictures (the composer does the same in the page).
    func reencodePicture(base64: String, mime: String, completion: @escaping (String?, String?) -> Void) {
        guard pageLoaded, let webView, !base64.isEmpty, base64.utf8.count <= (DropPolicy.imageMaxBytes / 3 + 1) * 4 else {
            completion(nil, nil); return
        }
        webView.callAsyncJavaScript(Self.reencodeScript, arguments: ["b64": base64, "mime": mime], in: nil, in: Self.photoWorld) { result in
            guard case .success(let value) = result, let answer = value as? [String: Any],
                  let out = answer["base64"] as? String, let type = answer["mime"] as? String,
                  let data = Data(base64Encoded: out), data.count <= DropPolicy.imageMaxBytes else { completion(nil, nil); return }
            let png = type == "image/png" && data.starts(with: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
            let jpeg = type == "image/jpeg" && data.starts(with: [0xFF, 0xD8, 0xFF])
            guard png || jpeg else { completion(nil, nil); return }
            completion(out, type)
        }
    }

    // MARK: - Page commands

    /// Runs a named UI command in the page (menu items, toolbar buttons, hotkeys, notifications).
    /// `completion` receives true when a page handler took it. Before the page has loaded the
    /// command is queued (latest payload per name) and delivered once navigation finishes.
    func send(command: String, payload: [String: Any] = [:], completion: ((Bool) -> Void)? = nil) {
        guard pageLoaded, let webView else {
            queuedCommands.removeAll { $0.name == command }
            if queuedCommands.count < 16 { queuedCommands.append((command, payload)) }
            completion?(false)
            return
        }
        // Arguments are passed as values (never pasted into the script source).
        webView.callAsyncJavaScript(
            "return !!(window.Capiz && window.Capiz.command(name, payload));",
            arguments: ["name": command, "payload": payload], in: nil, in: .page) { result in
            if case .success(let value) = result { completion?((value as? Bool) ?? ((value as? NSNumber)?.boolValue ?? false)) }
            else { completion?(false) }
        }
    }

    private func flushQueuedCommands() {
        let queued = queuedCommands
        queuedCommands.removeAll()
        for entry in queued { send(command: entry.name, payload: entry.payload) }
    }

    /// Security round (sec-web-1 / sec-local-4): the only document the window shows is the app page.
    static func isAppPagePath(_ path: String) -> Bool { NavigationRules.isAppPagePath(path) }

    /// The chat's name, for the Window menu, Mission Control and VoiceOver. The title bar itself shows no text.
    func setSessionTitle(_ title: String, subtitle: String = "") {
        window?.title = title.isEmpty ? "Capiz" : title
        window?.subtitle = subtitle
    }

    /// Capiz: follows the UI theme (hs:appearance) so the title bar, vibrancy, scrollers and
    /// the window background behind the page match it.
    func applyAppearance(background: String?, dark: Bool?, followSystem: Bool = false) {
        guard let window else { return }
        if followSystem {
            window.appearance = nil
        } else if let dark {
            window.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
        }
        if let background, let color = NSColor(cssHex: background) {
            window.backgroundColor = color
            let rgb = color.usingColorSpace(.sRGB) ?? color
            let luminance = 0.2126 * rgb.redComponent + 0.7152 * rgb.greenComponent + 0.0722 * rgb.blueComponent
            let backdrop = NSAppearance(named: luminance < 0.5 ? .darkAqua : .aqua)
            if dark == nil, !followSystem {
                // Infer light/dark from the background when the page didn't say.
                window.appearance = backdrop
            }
            // The sidebar material shows through the page's app background (52 %). A custom light theme has a dark shell
            // (primaryDeep), so the material follows the background's own lightness, not the mode: otherwise the sidebar
            // is a mid-tone under white labels. The window (and so the web view's prefers-color-scheme) keeps the mode,
            // so a "system" mode never loops.
            vibrancy.appearance = backdrop
        } else if followSystem {
            vibrancy.appearance = nil
        }
    }

    func sidebarVisibilityChanged(_ visible: Bool) { sidebarVisible = visible }

    /// Dev harness (windowshot): the appearance the sidebar material is drawn in.
    var backdropEffectiveAppearance: NSAppearance { vibrancy.effectiveAppearance }

    // MARK: - Frame persistence (in our own data store, not NSUserDefaults)

    private func restoreFrame() {
        guard let window else { return }
        if let frame = bridge.localStore.get(["hs.window.frame"])["hs.window.frame"] as? String {
            let rect = NSRectFromString(frame)
            if rect.width >= window.minSize.width, rect.height >= window.minSize.height,
               NSScreen.screens.contains(where: { $0.visibleFrame.intersects(rect) }) {
                window.setFrame(rect, display: false)
                return
            }
        }
        window.center()
    }

    private func saveFrame() {
        guard let window, !window.styleMask.contains(.fullScreen) else { return }
        bridge.localStore.set(["hs.window.frame": NSStringFromRect(window.frame)])
    }

    func windowDidEndLiveResize(_ notification: Notification) { saveFrame() }
    func windowDidMove(_ notification: Notification) { saveFrame() }
    func windowWillClose(_ notification: Notification) { opening?.end(.closed); saveFrame() }

    /// Stage 3 (N1): closing the window follows `lifetime.onClose` and runs the unsaved-changes check (AppLifetime).
    func windowShouldClose(_ sender: NSWindow) -> Bool { AppLifetime.shared.windowShouldClose(sender) }

    // MARK: - Toolbar

    private enum Item {
        static let sidebar = NSToolbarItem.Identifier("hs.sidebar")
        static let newChat = NSToolbarItem.Identifier("hs.newChat")
        static let sections = NSToolbarItem.Identifier("hs.sections")
        static let search = NSToolbarItem.Identifier("hs.search")
        static let settings = NSToolbarItem.Identifier("hs.settings")
    }

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [Item.sidebar, Item.newChat, .flexibleSpace, Item.search, Item.settings]
    }

    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        toolbarDefaultItemIdentifiers(toolbar) + [Item.sections]
    }

    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier,
                 willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        switch id {
        case Item.sidebar:
            return button(id, symbol: "sidebar.left", label: "Toggle Sidebar", action: #selector(toggleSidebar(_:)))
        case Item.newChat:
            return button(id, symbol: "square.and.pencil", label: sections.section.newTitle, action: #selector(newInSection(_:)))
        case Item.sections:
            return sectionsItem
        case Item.search:
            return button(id, symbol: "magnifyingglass", label: "Search", action: #selector(searchChats(_:)))
        case Item.settings:
            return button(id, symbol: "gearshape", label: "Settings", action: #selector(openSettings(_:)))
        default:
            return nil
        }
    }

    private func button(_ id: NSToolbarItem.Identifier, symbol: String, label: String, action: Selector) -> NSToolbarItem {
        let item = NSToolbarItem(itemIdentifier: id)
        name(item, label, symbol: symbol)
        item.isBordered = true
        item.target = self
        item.action = action
        return item
    }

    private func name(_ item: NSToolbarItem, _ label: String, symbol: String) {
        item.label = label
        item.toolTip = label
        item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: label)
    }

    @objc func toggleSidebar(_ sender: Any?) { send(command: "toggle-sidebar") }
    @objc func newInSection(_ sender: Any?) { send(command: "new-in-section") }
    @objc func searchChats(_ sender: Any?) { send(command: "search-chats") }
    @objc func openSettings(_ sender: Any?) { send(command: "open-settings") }

    // MARK: - The sections in the title bar

    /// What the page said last. A new page has said nothing yet.
    private(set) var sections = SectionState()

    /// Agents, Chat, Code beside the pencil, only while the side panel with its own switch is hidden.
    private(set) lazy var sectionControl: NSSegmentedControl = {
        let control = NSSegmentedControl(labels: SectionState.Section.allCases.map(\.title), trackingMode: .selectOne,
                                         target: self, action: #selector(sectionClicked(_:)))
        control.cell?.setAccessibilityLabel("Section")
        // Tabs (macOS 27, by name because of older SDKs). By itself the control is tabs only without a dot, and with one it draws lines
        // between the labels.
        if control.responds(to: NSSelectorFromString("setRole:")) { control.setValue(1, forKey: "role") }
        // One width for all, with room for a dot: nothing moves when one comes or goes.
        for index in 0..<control.segmentCount { control.setWidth(84, forSegment: index) }
        return control
    }()

    private lazy var sectionsItem: NSToolbarItem = {
        let item = NSToolbarItem(itemIdentifier: Item.sections)
        item.label = "Section"
        item.view = sectionControl
        // In a window too narrow for everything it goes first, into the toolbar's own menu.
        item.visibilityPriority = .low
        let menu = NSMenuItem(title: item.label, action: nil, keyEquivalent: "")
        menu.submenu = NSMenu(title: item.label)
        for section in SectionState.Section.allCases {
            let entry = NSMenuItem(title: section.title, action: #selector(sectionChosen(_:)), keyEquivalent: "")
            entry.target = self
            entry.representedObject = section.rawValue
            menu.submenu?.addItem(entry)
        }
        item.menuFormRepresentation = menu
        return item
    }()

    func setSections(_ next: SectionState) {
        sections = next
        drawSections()
        guard let toolbar = window?.toolbar else { return }
        if let pencil = toolbar.items.first(where: { $0.itemIdentifier == Item.newChat }), pencil.label != next.section.newTitle {
            name(pencil, next.section.newTitle, symbol: "square.and.pencil")
        }
        let place = toolbar.items.firstIndex { $0.itemIdentifier == Item.sections }
        if next.show, place == nil, let pencil = toolbar.items.firstIndex(where: { $0.itemIdentifier == Item.newChat }) {
            toolbar.insertItem(withItemIdentifier: Item.sections, at: pencil + 1)
            if #available(macOS 15.0, *) { sectionsItem.isHidden = toolbarHidden }
        } else if !next.show, let place {
            toolbar.removeItem(at: place)
        }
    }

    private func drawSections() {
        let spoken = sectionControl.cell?.accessibilityChildren() as? [NSAccessibilityProtocol] ?? []
        for (index, section) in SectionState.Section.allCases.enumerated() {
            let dot = sections.marks[section].map(Self.dot), tip = sections.tips[section]
            sectionControl.setImage(dot, forSegment: index)
            sectionControl.setToolTip(tip, forSegment: index)
            if spoken.indices.contains(index) { spoken[index].setAccessibilityLabel([section.title, tip].compactMap { $0 }.joined(separator: ", ")) }
            if section == sections.section { sectionControl.selectedSegment = index }
            guard let entry = sectionsItem.menuFormRepresentation?.submenu?.item(at: index) else { continue }
            entry.image = dot
            entry.toolTip = tip
            entry.state = section == sections.section ? .on : .off
        }
    }

    /// Something waits (a dot) or works (a ring). In its own color, so never a template.
    private static func dot(_ mark: SectionState.Mark) -> NSImage {
        let color: NSColor = mark == .warn ? .systemOrange : mark == .danger ? .systemRed : .controlAccentColor
        return NSImage(size: NSSize(width: 11, height: 7), flipped: false) { _ in       // with a little room before the label
            let place = NSRect(x: 0, y: 0, width: 7, height: 7)
            color.set()
            if mark == .busy {
                let ring = NSBezierPath(ovalIn: place.insetBy(dx: 0.75, dy: 0.75))
                ring.lineWidth = 1.5
                ring.stroke()
            } else {
                NSBezierPath(ovalIn: place).fill()
            }
            return true
        }
    }

    @objc private func sectionClicked(_ sender: NSSegmentedControl) { open(SectionState.Section.allCases[sender.selectedSegment]) }
    @objc private func sectionChosen(_ sender: NSMenuItem) { (sender.representedObject as? String).flatMap(SectionState.Section.init).map(open) }

    /// The page goes there and says what is marked, before it answers here. Where it can't go, the mark goes back to where the page is.
    private func open(_ section: SectionState.Section) {
        send(command: "open-section", payload: ["section": section.rawValue]) { [weak self] _ in self?.drawSections() }
    }

    // MARK: - Navigation policy: the window only ever shows our own page

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        let isMainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        // Stage 3 (N3, T-DD-7): a drop never navigates. Whatever the page did with a dropped link or text, a main-frame
        // navigation that starts right after a drop on this view is cancelled (before the usual rules, which already
        // refuse web navigations the user didn't click).
        if isMainFrame, (webView as? StudioWebView)?.recentlyDropped == true,
           !(url.scheme?.lowercased() == AppSchemeHandler.scheme && url.host == AppSchemeHandler.host && Self.isAppPagePath(url.path)) {
            SecurityLog.note("drop", "cancelled a navigation right after a drop \(url.scheme ?? "?"):\(SecurityLog.target(url))")
            decisionHandler(.cancel)
            return
        }
        // Capiz (Stage 2 integration): no embedded web pages, loopback ones included. Everything Capiz shows
        // comes from its own scheme or through the native proxy (fetch/XHR) and the WebSocket bridge.
        switch NavigationRules.verdict(url: url, isMainFrame: isMainFrame, linkActivated: navigationAction.navigationType == .linkActivated) {
        case .allow:
            decisionHandler(.allow)
        case .cancel(let why):
            SecurityLog.note("navigation", "cancelled \(isMainFrame ? "main frame" : "subframe") \(url.scheme ?? "?"):\(SecurityLog.target(url)) (\(why))")
            decisionHandler(.cancel)
        case .external:
            decisionHandler(.cancel)
            ExternalOpener.open(url, via: "link", window: window) { _, _ in }
        }
    }

    /// Second layer (sec-web-1): a response that would become a document is checked again (a redirect or a frame the
    /// action check missed can never show a proxied or user file, or any app path but the page).
    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        guard let url = navigationResponse.response.url else { decisionHandler(.cancel); return }
        if url.scheme?.lowercased() == AppSchemeHandler.scheme {
            let ok = navigationResponse.isForMainFrame && url.host == AppSchemeHandler.host && Self.isAppPagePath(url.path)
            if !ok {
                SecurityLog.note("navigation", "cancelled a \(navigationResponse.isForMainFrame ? "main-frame" : "frame") document \(SecurityLog.target(url))")
                decisionHandler(.cancel); return
            }
        } else if navigationResponse.isForMainFrame {
            SecurityLog.note("navigation", "cancelled a main-frame document \(url.scheme ?? "?"):\(SecurityLog.target(url))")
            decisionHandler(.cancel); return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // target=_blank / window.open: real links go to the default browser through the external-open policy.
        if let url = navigationAction.request.url, ["http", "https", "mailto"].contains(url.scheme?.lowercased() ?? "") {
            let fromApp = navigationAction.sourceFrame.isMainFrame && navigationAction.sourceFrame.securityOrigin.protocol == AppSchemeHandler.scheme
            if fromApp { ExternalOpener.open(url, via: "new-window", window: window) { _, _ in } }
            else { SecurityLog.note("navigation", "refused a new window from a subframe \(SecurityLog.target(url))") }
        } else if let url = navigationAction.request.url {
            SecurityLog.note("navigation", "refused a new window \(url.scheme ?? "?"):\(SecurityLog.target(url))")
        }
        return nil
    }

    /// sec-web-10: native sheets only for the app page in the main frame.
    private func isAppFrame(_ frame: WKFrameInfo) -> Bool {
        frame.isMainFrame && frame.securityOrigin.protocol == AppSchemeHandler.scheme && frame.securityOrigin.host == AppSchemeHandler.host
            && Self.isAppPagePath(frame.request.url?.path ?? "")
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        guard isAppFrame(frame) else { SecurityLog.note("bridge", "refused an alert from a frame"); completionHandler(); return }
        Log.info("js alert: \(SecurityLog.clean(String(message.prefix(300)), max: 300))")
        // Stage 3 (N4, n1-L5): the page's text is cleaned and capped like a notice, and dev builds record it for the
        // harness (`confirmlast`, kind js-alert) instead of showing a real sheet.
        let shown = NotifyText.clean(message, max: 300)
        if DevHarness.isEnabled {
            DevHarness.recordConfirm(kind: "js-alert", title: shown, message: "", answer: true)
            completionHandler()
            return
        }
        guard let window else { completionHandler(); return }
        let alert = NSAlert()
        alert.messageText = shown
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard isAppFrame(frame) else { SecurityLog.note("bridge", "refused a confirm from a frame"); completionHandler(false); return }
        Log.info("js confirm: \(SecurityLog.clean(String(message.prefix(300)), max: 300))")
        // Stage 3 (N4, n1-L5): cleaned and capped; dev builds answer from the harness (`confirmanswer`, default No) and
        // record it (`confirmlast`, kind js-confirm), never a real sheet.
        let shown = NotifyText.clean(message, max: 300)
        if DevHarness.isEnabled {
            let answer = DevHarness.takeConfirmAnswer() ?? false
            DevHarness.recordConfirm(kind: "js-confirm", title: shown, message: "", answer: answer)
            completionHandler(answer)
            return
        }
        guard let window else { completionHandler(false); return }
        let alert = NSAlert()
        alert.messageText = shown
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { completionHandler($0 == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard isAppFrame(frame) else { SecurityLog.note("bridge", "refused a file panel from a frame"); completionHandler(nil); return }
        // Dev builds never show system panels (AppKit would write panel state to ~/Library/Preferences).
        if DevHarness.isEnabled { Log.info("open panel skipped (dev)"); completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window!) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        // Security round (sec-web-4, sec-build-11): the microphone only (voice input, GPT-Live), only for the app page
        // in the main frame, only right after the user clicked or typed. Camera and every frame are denied. macOS still
        // shows its own prompt the first time.
        let allowed = MediaCapturePolicy.allows(isMicrophone: type == .microphone, isMainFrame: frame.isMainFrame && isAppFrame(frame),
                                                originProtocol: origin.protocol, originHost: origin.host,
                                                recentGesture: UserIntent.recent(10))
        if !allowed { SecurityLog.note("media", "denied \(type == .microphone ? "microphone" : (type == .camera ? "camera" : "camera+microphone")) for \(frame.isMainFrame ? "the main frame" : "a frame") (gesture: \(UserIntent.recent(10)))") }
        decisionHandler(allowed ? .grant : .deny)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        guard webView === self.webView else { return }
        pageLoaded = false   // a reload (⌘⇧R or chrome.runtime.reload) queues commands again
        setSections(SectionState())
        onPageGone?()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === self.webView else { return }   // Stage 3 (N2): never a released page
        Log.info("page loaded: \(webView.url?.absoluteString ?? "")")
        pageLoaded = true
        flushQueuedCommands()
        onPageLoaded?(webView)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        Log.error("page navigation failed: \(error)")
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        Log.error("page provisional navigation failed: \(error)")
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard webView === self.webView else { return }
        Log.error("web content process terminated; reloading")
        pageLoaded = false
        onPageGone?()
        load()
    }
}

extension NSColor {
    convenience init?(cssHex: String) {
        var hex = cssHex.trimmingCharacters(in: .whitespaces)
        if hex.hasPrefix("#") { hex.removeFirst() }
        if hex.count == 3 { hex = hex.map { "\($0)\($0)" }.joined() }
        guard hex.count == 6 || hex.count == 8, let value = UInt64(hex, radix: 16) else { return nil }
        let hasAlpha = hex.count == 8
        let r = CGFloat((value >> (hasAlpha ? 24 : 16)) & 0xff) / 255
        let g = CGFloat((value >> (hasAlpha ? 16 : 8)) & 0xff) / 255
        let b = CGFloat((value >> (hasAlpha ? 8 : 0)) & 0xff) / 255
        let a = hasAlpha ? CGFloat(value & 0xff) / 255 : 1
        self.init(srgbRed: r, green: g, blue: b, alpha: a)
    }
}

#if HS_DEV
/// The copy to try things in looks like the everyday app, so its window says what it is: a small tab at the top edge, over everything
/// else. Clicks go through it.
private final class DevTag: NSView {
    static func hang(in window: NSWindow) {
        guard let content = window.contentView else { return }
        let tag = DevTag(), label = NSTextField(labelWithString: "DEV BUILD")
        tag.wantsLayer = true
        tag.layer?.backgroundColor = NSColor(srgbRed: 1, green: 0.62, blue: 0.04, alpha: 1).cgColor
        tag.layer?.cornerRadius = 6
        tag.layer?.maskedCorners = [.layerMinXMinYCorner, .layerMaxXMinYCorner]
        label.font = .systemFont(ofSize: 10, weight: .heavy)
        label.textColor = NSColor(srgbRed: 0.13, green: 0.07, blue: 0.25, alpha: 1)
        for view in [tag, label] { view.translatesAutoresizingMaskIntoConstraints = false }
        tag.addSubview(label)
        content.addSubview(tag)
        NSLayoutConstraint.activate([
            tag.topAnchor.constraint(equalTo: content.topAnchor),
            tag.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            label.leadingAnchor.constraint(equalTo: tag.leadingAnchor, constant: 10),
            label.trailingAnchor.constraint(equalTo: tag.trailingAnchor, constant: -10),
            label.topAnchor.constraint(equalTo: tag.topAnchor, constant: 1),
            label.bottomAnchor.constraint(equalTo: tag.bottomAnchor, constant: -2),
        ])
    }

    override func hitTest(_ point: NSPoint) -> NSView? { nil }
}
#endif
