import AppKit
import Darwin
import UniformTypeIdentifiers
import WebKit

/// The preview of the "Code" section: a page of the project, live, in a web view of its own above Capiz's page.
///
/// The page was written by a model and may load things from the internet, so it gets nothing of Capiz: its own configuration
/// and storage, no message handler, no scheme of Capiz, no way to another page in this view, and from the disk only files
/// inside the project (`CodePreviewFiles`). It can't draw outside its rectangle either: its alerts are answered in there.
final class CodePreview: NSObject, CodePreviewing {
    private(set) var state = CodePreviewState()
    var onChange: ((CodePreviewState) -> Void)?
    var onPoint: ((CodePoint) -> Void)?

    /// Capiz's own web view. While it loads (also after a crash) nobody knows where the preview belongs, so it is hidden.
    weak var host: WKWebView? {
        didSet {
            web?.owner = host
            hostLoads = host?.observe(\.isLoading, options: .new) { [weak self] _, change in
                if change.newValue == true { self?.place(.zero, radius: 0, visible: false) }
            }
        }
    }
    private var hostLoads: NSKeyValueObservation?

    /// Folders of Capiz itself: never shown, also when a project contains them.
    private let never: [URL]
    private let box = CodePreviewBox()
    private var web: CodePreviewWeb?
    /// What a page keeps (`localStorage`) stays while its project is shown, and no other project sees it.
    private var home: (project: String, files: CodePreviewFiles, store: WKWebsiteDataStore)?
    private var address: URL?                       // what is open, for "Reload"
    private var titles: NSKeyValueObservation?
    private var offered: [String: Set<Int>] = [:]   // the ports that `find` named, by project
    private var rect = CGRect.zero, radius = 0.0, visible = false
    private var pointing = 0

    init(never: [URL]) {
        self.never = never
        super.init()
    }

    // MARK: - What there is to see

    func find(_ p: CodeProject, omp: [Int32]) async -> CodeFound {
        let never = never
        let found = await Self.aside { () -> CodeFound in
            let found = CodePages.find(in: p.path, never: never)
            return CodeFound(pages: found.pages, ports: CodeServers.find(below: omp, in: p.path), apps: found.apps)
        }
        await MainActor.run { offered[p.id] = Set(found.ports.map(\.port)) }
        return found
    }

    private static func aside<T>(_ work: @escaping () -> T) async -> T {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: work()) }
        }
    }

    // MARK: - Opening

    func open(_ p: CodeProject, path: String) {
        let files = prepare(p) { $0.path = path }
        guard FileManager.default.fileExists(atPath: p.path) else { return fail(.folder_gone) }
        guard files.has(path), let url = files.address(path) else { return fail(.not_now) }
        files.folder = (path as NSString).deletingLastPathComponent
        load(url)
    }

    /// Only a port that `find` offered: the page can't name any other one, such as that of oMLX or Hermes.
    func open(_ p: CodeProject, port: Int) {
        _ = prepare(p) { $0.port = port }
        guard offered[p.id]?.contains(port) == true else { return fail(.not_now) }
        load(URL(string: "http://localhost:\(port)/")!)
    }

    private func prepare(_ p: CodeProject, _ target: (inout CodePreviewState) -> Void) -> CodePreviewFiles {
        dropWeb()
        let home = home?.project == p.id ? home! : (p.id, CodePreviewFiles(root: p.path, never: never), .nonPersistent())
        self.home = home
        address = nil
        change { state in
            state = CodePreviewState(state: .opening, size: state.size)
            target(&state)
        }
        return home.files
    }

    /// Always a new web view: the old page may be caught in a loop, and then it would not even go away.
    private func load(_ url: URL) {
        guard let home else { return }
        dropWeb()
        let config = Self.configuration(home.files)
        config.websiteDataStore = home.store
        let web = CodePreviewWeb(frame: box.bounds, configuration: config)
        web.owner = host
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsLinkPreview = false
        web.appearance = NSApp.effectiveAppearance         // light or dark like the Mac, not like Capiz's window
        titles = web.observe(\.title) { [weak self] web, _ in
            guard let self, self.web === web, self.state.state == .open else { return }
            self.change { $0.title = Self.plain(web.title, max: 200) }
        }
        self.web = web
        address = url
        box.show(web)
        web.load(URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 20))
    }

    private func dropWeb() {
        endPointing()
        box.dismiss()
        titles = nil
        web?.letGo()
        web = nil
        box.show(nil)
    }

    static func configuration(_ files: CodePreviewFiles) -> WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.setURLSchemeHandler(files, forURLScheme: CodePreviewFiles.scheme)
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.preferences.isElementFullscreenEnabled = false
        config.mediaTypesRequiringUserActionForPlayback = .audio
        // The bubble at a form field that is not filled in is a window of its own and can lie over Capiz, with any text of the page. It may
        // only come after a click or a key in the page.
        config.userContentController.addUserScript(WKUserScript(source: "addEventListener('invalid', (event) => { if (!navigator.userActivation.isActive) event.preventDefault(); }, true)",
                                                                injectionTime: .atDocumentStart, forMainFrameOnly: false, in: pointWorld))
        config.applicationNameForUserAgent = "Version/27.0 Safari/605.1.15"
        return config
    }

    func reload() {
        guard state.state != .closed, let address else { return }
        guard state.state == .open, let web, !box.asks else { return again(address) }
        endPointing()
        // A page that is caught in a loop does not even load again.
        var answered = false
        web.callAsyncJavaScript("return 1", arguments: [:], in: nil, in: Self.pointWorld) { _ in answered = true }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self, weak web] in
            if let self, let web, !answered, self.web === web { self.again(address) }
        }
        web.reload()
    }

    private func again(_ url: URL) {
        change { $0.state = .opening; $0.error = nil; $0.title = nil }
        load(url)
    }

    func close() {
        dropWeb()
        box.removeFromSuperview()
        (home, address, rect, visible) = (nil, nil, .zero, false)
        change { $0 = CodePreviewState(size: $0.size) }
    }

    private func fail(_ error: CodeErrorCode?) {
        endPointing()
        box.dismiss()
        change { $0.state = .failed; $0.error = error; $0.title = nil }
    }

    private func change(_ edit: (inout CodePreviewState) -> Void) {
        let old = state
        edit(&state)
        lay()
        if state != old { onChange?(state) }
    }

    /// Text of the page as one line: no control or invisible characters.
    static func plain(_ text: String?, max: Int) -> String? {
        let kept = (text ?? "").unicodeScalars.map { scalar -> Character in
            switch scalar.properties.generalCategory {
            case .control, .format, .lineSeparator, .paragraphSeparator, .privateUse, .surrogate, .unassigned: return " "
            default: return Character(scalar)
            }
        }
        var line = String(kept).split(separator: " ").joined(separator: " ")
        while line.utf16.count > max { line.removeLast() }
        return line.isEmpty ? nil : line
    }

    // MARK: - Its place

    func place(_ r: CGRect, radius: Double, visible: Bool) {
        (rect, self.radius, self.visible) = (r, radius, visible)
        lay()
    }

    func set(size: CodePreviewState.Size?, point: Bool?) {
        if let size { change { $0.size = size } }
        if let point, point != state.point { if point { startPointing() } else { endPointing() } }
    }

    private func lay() {
        let inside = host.map { rect.intersection($0.bounds) } ?? .null
        guard visible, state.state == .open, let host, let parent = host.superview, inside.width >= 40, inside.height >= 40 else {
            giveBackKeys()
            shows(false)
            return
        }
        if box.superview !== parent { parent.addSubview(box, positioned: .above, relativeTo: host) }
        let top = host.isFlipped ? inside.minY : host.bounds.height - inside.maxY
        box.frame = parent.convert(CGRect(x: inside.minX, y: top, width: inside.width, height: inside.height), from: host)
        box.set(size: state.size, radius: radius)
        shows(true)
    }

    private func giveBackKeys() { if box.hasKeys { box.window?.makeFirstResponder(host) } }

    /// A page that nobody sees makes no sound.
    private func shows(_ on: Bool) {
        guard box.isHidden == on else { return }
        box.isHidden = !on
        web?.setAllMediaPlaybackSuspended(!on)
    }

    // MARK: - Pointing at a part

    /// The script lives in a world of its own: the page can neither see nor call it. What it answers still comes from the page.
    private static let pointWorld = WKContentWorld.world(name: "capiz-point")

    private func startPointing() {
        guard state.state == .open, let web else { return }
        pointing += 1
        let round = pointing
        change { $0.point = true }
        web.takeKeys()                                   // for Escape
        web.callAsyncJavaScript(CodePreviewScripts.point, arguments: [:], in: nil, in: Self.pointWorld) { [weak self] result in
            guard let self, self.pointing == round else { return }
            self.giveBackKeys()
            self.change { $0.point = false }
            if case .success(let value) = result, let point = Self.point(value) { self.onPoint?(point) }
        }
    }

    private func endPointing() {
        guard state.point else { return }
        pointing += 1
        web?.callAsyncJavaScript("globalThis.capizPoint?.(null)", arguments: [:], in: nil, in: Self.pointWorld) { _ in }
        giveBackKeys()
        change { $0.point = false }
    }

    static func point(_ value: Any?) -> CodePoint? {
        guard let value = value as? [String: Any], CodeField.point.accepts(value), let rect = value["rect"] as? [NSNumber],
              let tag = plain(value["tag"] as? String, max: 40) else { return nil }
        return CodePoint(tag: tag, selector: plain(value["selector"] as? String, max: 500) ?? "",
                         text: plain(value["text"] as? String, max: 200) ?? "", rect: rect.map(\.doubleValue))
    }

    // MARK: - For the checks

    func probe(_ p: CodeProject, path: String) async -> CodePageProbe {
        await withCheckedContinuation { done in
            DispatchQueue.main.async { [never] in
                CodePreviewVisit(CodePreviewFiles(root: p.path, never: never), path: path) { done.resume(returning: $0) }.begin()
            }
        }
    }
}

// MARK: - Where the page may go

/// Pure, so that a test can go through every case.
enum CodePreviewRules {
    enum Verdict { case allow, cancel, external }

    /// `home` = what was opened: this preview's own address, or the local server. `clicked`: a real click or key just before.
    static func verdict(_ url: URL, mainFrame: Bool, clicked: Bool, home: URL?) -> Verdict {
        let scheme = url.scheme?.lowercased() ?? ""
        if isHome(url, home) { return .allow }
        if !mainFrame, ["https", "http", "about", "data", "blob"].contains(scheme) { return .allow }
        return clicked && ["https", "http", "mailto"].contains(scheme) ? .external : .cancel
    }

    static func isHome(_ url: URL, _ home: URL?) -> Bool {
        guard let home, url.scheme?.lowercased() == home.scheme, url.port == home.port, let host = url.host?.lowercased() else { return false }
        let local = ["localhost", "127.0.0.1", "::1", "[::1]"]
        return host == home.host || (home.scheme == "http" && local.contains(host))
    }
}

extension CodePreview: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard webView === web, let url = action.request.url, !action.shouldPerformDownload else { return decisionHandler(.cancel) }
        guard let frame = action.targetFrame else { return decisionHandler(.allow) }         // a new window: asked again below
        decisionHandler(allows(url, mainFrame: frame.isMainFrame, action) ? .allow : .cancel)
    }

    /// `target=_blank` and `window.open`: there is only this one window. Own pages open in it, the web in the browser.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if webView === web, let url = action.request.url, allows(url, mainFrame: true, action) { webView.load(URLRequest(url: url)) }
        return nil
    }

    private func allows(_ url: URL, mainFrame: Bool, _ action: WKNavigationAction) -> Bool {
        if CodePreviewRules.isHome(url, address) { return true }
        // A page can click its own links by script, so what counts is the last real click or key in this view, and it counts once.
        let get = action.request.httpMethod == nil || action.request.httpMethod == "GET"
        switch CodePreviewRules.verdict(url, mainFrame: mainFrame, clicked: mainFrame && get && web?.takeClick() == true, home: address) {
        case .allow: return true
        case .cancel: SecurityLog.note("preview", "cancelled a \(mainFrame ? "page" : "frame") (\((url.scheme ?? "?").prefix(20)))")
        case .external: ExternalOpener.open(url, via: "preview", window: host?.window) { _, _ in }
        }
        return false
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let http = response.response as? HTTPURLResponse
        let attached = http?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") == true
        guard webView === web, response.canShowMIMEType, !attached else { return decisionHandler(.cancel) }      // no downloads
        // A page of the project that is not there. (What a server says about a missing page is its own page.) WebKit leaves out the
        // status of Capiz's own answers here.
        if response.isForMainFrame, let files = home?.files, let path = files.path(of: response.response.url), files.missing.contains(path) {
            decisionHandler(.cancel)
            return fail(.not_now)
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        guard webView === web else { return }
        endPointing()
        box.dismiss()
        address = webView.url ?? address
        change {
            $0.state = .open
            $0.error = nil
            $0.title = nil
            if $0.port == nil { $0.path = home?.files.path(of: address) ?? $0.path }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === web, state.state == .open else { return }
        change { $0.title = Self.plain(webView.title, max: 200) }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        // 102 and cancelled: this file stopped it itself (a link to the web, a download), and the old page is still there.
        let code = (error as NSError).code
        guard webView === web, state.state == .opening || (code != 102 && code != NSURLErrorCancelled) else { return }
        fail(.not_now)
    }

    /// No code: the page itself stopped ("The page stopped", with "Reload").
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === web { fail(nil) }
    }

    // MARK: Questions of the page, answered inside its own rectangle

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) {
        box.ask(message) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) {
        box.ask(message, cancel: true) { completionHandler($0 != nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        box.ask(prompt, field: defaultText ?? "", cancel: true, completionHandler)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping ([URL]?) -> Void) {
        guard let window = box.window, !box.isHidden, !DevHarness.isEnabled else { return completionHandler(nil) }
        let panel = NSOpenPanel()
        panel.message = "The page in the preview asks for a file."
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(.deny)
    }
}

// MARK: - The view

/// Knows when the person last clicked or pressed a key in the page. Nothing that the page does itself gets here.
final class CodePreviewWeb: WKWebView {
    private var lastInput = -1_000.0
    private static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    override func mouseUp(with event: NSEvent) { lastInput = Self.now; super.mouseUp(with: event) }
    override func keyDown(with event: NSEvent) {
        if !event.isARepeat { lastInput = Self.now }
        super.keyDown(with: event)
    }

    // MARK: The keyboard

    /// A script of the page can ask for the keyboard at any time (`focus()`), also while the person types in Capiz. Only a click in the page,
    /// the Tab key or Capiz itself gives it. WebKit has a switch for its own part; the check below holds without it too.
    private var invited = false
    weak var owner: NSView?                             // Capiz's page: gets the keyboard back

    override init(frame: CGRect, configuration: WKWebViewConfiguration) {
        super.init(frame: frame, configuration: configuration)
        if responds(to: NSSelectorFromString("_setShouldSuppressFirstResponderChanges:")) { setValue(true, forKey: "shouldSuppressFirstResponderChanges") }
    }
    required init?(coder: NSCoder) { fatalError("not used") }

    func takeKeys() {
        invited = true
        window?.makeFirstResponder(self)
        invited = false
    }

    override func becomeFirstResponder() -> Bool {
        if invited || isAsked(NSApp.currentEvent) { return super.becomeFirstResponder() }
        // After a refusal AppKit gives the keyboard to nobody.
        DispatchQueue.main.async { [weak self] in
            if let owner = self?.owner, let window = owner.window, window.firstResponder === window { window.makeFirstResponder(owner) }
        }
        return false
    }

    private func isAsked(_ event: NSEvent?) -> Bool {
        guard let event, event.window === window else { return false }
        switch event.type {
        case .leftMouseDown, .rightMouseDown, .otherMouseDown: return bounds.contains(convert(event.locationInWindow, from: nil))
        case .keyDown: return event.keyCode == 48
        default: return false
        }
    }

    /// The end of this view. A page that is caught in a loop would go on for ever without it, so then its process is ended.
    func letGo() {
        navigationDelegate = nil
        uiDelegate = nil
        stopLoading()
        var me: CodePreviewWeb? = self
        callAsyncJavaScript("return 1", arguments: [:], in: nil, in: .defaultClient) { _ in me = nil }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) {
            guard let stuck = me else { return }
            me = nil
            guard stuck.responds(to: NSSelectorFromString("_webProcessIdentifier")),
                  let pid = (stuck.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value, pid > 1 else { return }
            kill(pid, SIGKILL)
        }
    }

    /// True once for each click or key, for a second.
    func takeClick() -> Bool {
        defer { lastInput = -1_000 }
        return Self.now - lastInput < 1
    }
}

/// The rectangle above Capiz's page: the web view in the wanted size, and the page's own questions.
final class CodePreviewBox: NSView {
    private var web: WKWebView?
    private var size = CodePreviewState.Size.mac
    private var question: (view: NSView, field: NSTextField?, answer: (String?) -> Void)?
    nonisolated static let phone = 390.0, mac = 900.0, smallest = 0.6

    init() {
        super.init(frame: .zero)
        isHidden = true
        // Capiz's page has it at its right side. Until the page has reported the new place, this follows a new window size.
        autoresizingMask = [.minXMargin, .height]
        setAccessibilityElement(true)
        setAccessibilityRole(.group)
        setAccessibilityLabel("Preview of the page")
    }
    required init?(coder: NSCoder) { fatalError("not used") }

    override var isFlipped: Bool { true }
    override func setFrameSize(_ newSize: NSSize) { super.setFrameSize(newSize); arrange() }
    /// Beside a phone there is nothing to click: that is Capiz's page.
    override func hitTest(_ point: NSPoint) -> NSView? { super.hitTest(point).flatMap { $0 === self ? nil : $0 } }

    func show(_ new: WKWebView?) {
        web?.removeFromSuperview()
        web = new
        if let new {
            new.wantsLayer = true
            new.layer?.masksToBounds = true
            addSubview(new)
        }
        arrange()
    }

    func set(size: CodePreviewState.Size, radius: Double) {
        self.size = size
        web?.layer?.cornerRadius = max(0, min(40, radius))
        arrange()
    }

    /// A phone is 390 points wide. The Mac page is drawn smaller in a narrow panel, else it would look like the phone's.
    static func fit(_ size: CodePreviewState.Size, into width: Double) -> (width: Double, zoom: Double) {
        switch size {
        case .phone: return (min(width, phone), min(1, width / phone))
        case .mac: return (width, min(1, max(smallest, width / mac)))
        }
    }

    private func arrange() {
        guard let web, bounds.width >= 1, bounds.height >= 1 else { return }
        let fit = Self.fit(size, into: bounds.width)
        web.frame = CGRect(x: ((bounds.width - fit.width) / 2).rounded(), y: 0, width: fit.width, height: bounds.height)
        if web.pageZoom != fit.zoom { web.pageZoom = fit.zoom }
        question?.view.frame = web.frame
    }

    var hasKeys: Bool { (window?.firstResponder as? NSView)?.isDescendant(of: self) == true }

    // MARK: Questions of the page

    /// `answer` gets the text (empty without a field), or nil for "Cancel". It is called exactly once, else WebKit stops the app.
    func ask(_ message: String, field: String? = nil, cancel: Bool = false, _ answer: @escaping (String?) -> Void) {
        dismiss()
        let text = NSTextField(wrappingLabelWithString: String(message.prefix(1_000)))
        text.maximumNumberOfLines = 12
        let head = NSTextField(labelWithString: "The page says")
        head.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
        head.textColor = .secondaryLabelColor
        let input = field.map { NSTextField(string: String($0.prefix(1_000))) }
        let ok = NSButton(title: "OK", target: self, action: #selector(accept))
        let no = NSButton(title: "Cancel", target: self, action: #selector(refuse))
        let buttons = NSStackView(views: cancel ? [no, ok] : [ok])
        let stack = NSStackView(views: [head, text] + (input.map { [$0] } ?? []) + [buttons])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.edgeInsets = NSEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
        let card = NSBox()
        card.boxType = .custom
        card.cornerRadius = 10
        card.fillColor = .windowBackgroundColor
        card.borderColor = .separatorColor
        card.contentView = stack
        let cover = CodePreviewCover(frame: web?.frame ?? bounds)
        cover.addSubview(card)
        card.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            card.centerXAnchor.constraint(equalTo: cover.centerXAnchor), card.centerYAnchor.constraint(equalTo: cover.centerYAnchor),
            card.widthAnchor.constraint(lessThanOrEqualTo: cover.widthAnchor, constant: -32), card.widthAnchor.constraint(lessThanOrEqualToConstant: 360),
            card.heightAnchor.constraint(lessThanOrEqualTo: cover.heightAnchor, constant: -16),
            input.map { $0.widthAnchor.constraint(equalToConstant: 260) } ?? card.widthAnchor.constraint(greaterThanOrEqualToConstant: 200),
        ])
        addSubview(cover)
        question = (cover, input, answer)
        // Only if the person is in the page anyway: it must not catch what is typed somewhere else in Capiz.
        guard hasKeys else { return }
        ok.keyEquivalent = "\r"
        no.keyEquivalent = "\u{1B}"
        if let input { window?.makeFirstResponder(input) }
    }

    var asks: Bool { question != nil }
    func dismiss() { finish(nil) }
    @objc private func accept() { finish(question?.field?.stringValue ?? "") }
    @objc private func refuse() { finish(nil) }

    private func finish(_ value: String?) {
        guard let asked = question else { return }
        question = nil
        let typing = asked.field?.currentEditor() != nil
        asked.view.removeFromSuperview()
        if typing { (web as? CodePreviewWeb)?.takeKeys() }
        asked.answer(value)
    }
}

/// Lies over the page while a question is open, and keeps clicks away from it.
private final class CodePreviewCover: NSView {
    override func draw(_ dirtyRect: NSRect) { NSColor.black.withAlphaComponent(0.35).setFill(); dirtyRect.fill(using: .sourceOver) }
    override func mouseDown(with event: NSEvent) {}
}

// MARK: - Files of the project

/// Opens files only inside one folder: links are resolved first, then each step is opened without following any, so nothing
/// that is changed in between leads out. No names with a dot in front (`.env`, `.git`), nothing of Capiz itself.
struct CodePreviewFolder {
    let root: String
    private let never: Set<Place>
    private struct Place: Hashable {
        var device: dev_t, number: ino_t
        init(_ info: stat) { (device, number) = (info.st_dev, info.st_ino) }
    }

    enum Found { case file(FileHandle, size: Int), folder }

    init(root: String, never: [URL]) {
        self.root = Self.real(root) ?? root
        self.never = Set(never.compactMap { folder in
            var info = stat()
            return stat(folder.path, &info) == 0 ? Place(info) : nil
        })
    }

    private static func real(_ path: String) -> String? {
        guard let text = realpath(path, nil) else { return nil }
        defer { free(text) }
        return String(cString: text)
    }

    func open(_ path: String) -> Found? {
        guard CodeField.isPath(path), let real = Self.real(root + "/" + path), real.hasPrefix(root + "/") else { return nil }
        let names = real.dropFirst(root.count + 1).split(separator: "/").map(String.init)
        guard !names.isEmpty, !names.contains(where: { $0.hasPrefix(".") }) else { return nil }
        var folder = Darwin.open(root, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        for (index, name) in names.enumerated() {
            guard folder >= 0, allowed(folder) != nil else { break }
            let next = openat(folder, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)       // non-blocking: a pipe must not hang it
            Darwin.close(folder)
            folder = next
            if index == names.count - 1, next >= 0, let info = allowed(next) {
                if info.st_mode & S_IFMT == S_IFREG, info.st_uid == getuid() { return .file(FileHandle(fileDescriptor: next, closeOnDealloc: true), size: Int(info.st_size)) }
                if info.st_mode & S_IFMT == S_IFDIR { Darwin.close(next); return .folder }
            }
        }
        if folder >= 0 { Darwin.close(folder) }
        return nil
    }

    func isFile(_ path: String) -> Bool {
        if case .file = open(path) { return true }
        return false
    }

    private func allowed(_ file: Int32) -> stat? {
        var info = stat()
        return fstat(file, &info) == 0 && !never.contains(Place(info)) ? info : nil
    }
}

/// `capiz-preview://<random id>/<path>`: the files of one project, for one web view.
final class CodePreviewFiles: NSObject, WKURLSchemeHandler {
    static let scheme = "capiz-preview"
    private static let part = 1 << 20

    let id = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
    /// Where the open page lies. A built page asks for "/assets/…" as if its own folder were the top one.
    var folder = ""
    private(set) var missing: [String] = []
    private let place: CodePreviewFolder
    private var live: Set<ObjectIdentifier> = []

    init(root: String, never: [URL]) { place = CodePreviewFolder(root: root, never: never) }

    func has(_ path: String) -> Bool { place.isFile(path) }

    func address(_ path: String) -> URL? {
        var parts = URLComponents()
        parts.scheme = Self.scheme
        parts.host = id
        parts.path = "/" + path
        return parts.url
    }

    func path(of url: URL?) -> String? {
        guard let url, url.scheme == Self.scheme, url.host == id else { return nil }
        let path = url.path(percentEncoded: false).dropFirst()
        return path.isEmpty || path.hasSuffix("/") ? path + "index.html" : String(path)
    }

    // All calls to a task stay on the main thread, where `stop` comes too: a stopped task must not be touched again.
    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let path = path(of: url), task.request.httpMethod ?? "GET" == "GET" else { return answer(task, 405) }
        live.insert(ObjectIdentifier(task))
        let range = task.request.value(forHTTPHeaderField: "Range"), folder = folder
        DispatchQueue.global(qos: .userInitiated).async { [place] in
            let found = place.open(path) ?? (folder.isEmpty ? nil : place.open(folder + "/" + path))
            DispatchQueue.main.async { self.serve(task, path, found, range) }
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) { live.remove(ObjectIdentifier(task)) }

    private func serve(_ task: WKURLSchemeTask, _ path: String, _ found: CodePreviewFolder.Found?, _ range: String?) {
        guard live.contains(ObjectIdentifier(task)) else { return }
        missing.removeAll { $0 == path }
        switch found {
        case .file(let file, let size):
            var headers = ["Content-Type": Self.type(of: path), "Accept-Ranges": "bytes"]
            guard let range, let wanted = Self.range(range, size: size) else {
                headers["Content-Length"] = String(size)
                answer(task, 200, headers)
                return send(task, file, left: size)
            }
            guard let wanted = wanted.first else { return finish(task, 416, ["Content-Range": "bytes */\(size)"]) }
            headers["Content-Length"] = String(wanted.count)
            headers["Content-Range"] = "bytes \(wanted.lowerBound)-\(wanted.upperBound - 1)/\(size)"
            guard (try? file.seek(toOffset: UInt64(wanted.lowerBound))) != nil else { return finish(task, 500) }
            answer(task, 206, headers)
            send(task, file, left: wanted.count)
        case .folder:
            // The page inside needs the "/" at the end, or its own links would start one folder too high.
            let name = (path as NSString).lastPathComponent.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? ""
            finish(task, 200, ["Content-Type": "text/html"], Data("<meta http-equiv=\"refresh\" content=\"0;url=./\(name)/\">".utf8))
        case nil:
            if !path.hasSuffix("favicon.ico"), !path.hasSuffix(".map"), missing.count < 1_000 { missing.append(path) }
            finish(task, 404, ["Content-Type": "text/plain"], Data("This file is not in the project.".utf8))
        }
    }

    private func answer(_ task: WKURLSchemeTask, _ status: Int, _ headers: [String: String] = [:]) {
        // Pages from the web that are shown in a frame can't read or use the project's files.
        let all = headers.merging(["Cache-Control": "no-store", "Cross-Origin-Resource-Policy": "same-origin"]) { own, _ in own }
        task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: all)!)
        if status == 405 { task.didFinish() }
    }

    private func finish(_ task: WKURLSchemeTask, _ status: Int, _ headers: [String: String] = [:], _ body: Data = Data()) {
        answer(task, status, headers)
        task.didReceive(body)
        end(task)
    }

    private func end(_ task: WKURLSchemeTask) {
        live.remove(ObjectIdentifier(task))
        task.didFinish()
    }

    /// Part by part, the next one only after the last was handed over: a large video never lies in memory as a whole.
    private func send(_ task: WKURLSchemeTask, _ file: FileHandle, left: Int) {
        guard left > 0 else { return end(task) }
        DispatchQueue.global(qos: .userInitiated).async {
            let data = (try? file.read(upToCount: min(left, Self.part))) ?? Data()
            DispatchQueue.main.async {
                guard self.live.contains(ObjectIdentifier(task)) else { return }
                if data.isEmpty {                                    // it got shorter while it was read
                    self.live.remove(ObjectIdentifier(task))
                    return task.didFailWithError(URLError(.networkConnectionLost))
                }
                task.didReceive(data)
                self.send(task, file, left: left - data.count)
            }
        }
    }

    /// nil: no range that is understood, so the whole file. Empty: it lies outside of the file.
    static func range(_ text: String, size: Int) -> [Range<Int>]? {
        guard text.hasPrefix("bytes="), !text.contains(",") else { return nil }
        let ends = text.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false).map(String.init)
        guard ends.count == 2 else { return nil }
        switch (Int(ends[0]), Int(ends[1])) {
        case (nil, let last?) where ends[0].isEmpty: return last > 0 && size > 0 ? [max(0, size - last)..<size] : []
        case (let first?, nil) where ends[1].isEmpty: return first < size ? [first..<size] : []
        case (let first?, let last?) where first <= last: return first < size ? [first..<min(size, last < Int.max ? last + 1 : last)] : []
        default: return nil
        }
    }

    static func type(of path: String) -> String {
        let ending = (path as NSString).pathExtension.lowercased()
        let text = ["html": "text/html", "htm": "text/html", "css": "text/css", "js": "text/javascript", "mjs": "text/javascript", "json": "application/json",
                    "map": "application/json", "webmanifest": "application/manifest+json", "txt": "text/plain", "md": "text/plain", "csv": "text/csv", "xml": "application/xml"]
        if let type = text[ending] { return type + "; charset=utf-8" }
        if ending == "wasm" { return "application/wasm" }
        return UTType(filenameExtension: ending)?.preferredMIMEType ?? "application/octet-stream"
    }
}

// MARK: - Pages and servers of a project

enum CodePages {
    static let skipped: Set<String> = ["node_modules", "bower_components", "vendor", "venv", "env", "site-packages", "__pycache__", "Pods", "DerivedData",
                                       "target", "coverage", "htmlcov", "playwright-report"]
    static let deepest = 5, most = 100, entries = 20_000

    /// Pages that can be shown as they are, the start page first, then by depth; and Mac apps that lie in the project.
    static func find(in root: String, never: [URL]) -> (pages: [String], apps: [String]) {
        let place = CodePreviewFolder(root: root, never: never)
        let top = URL(fileURLWithPath: place.root, isDirectory: true)
        guard let all = FileManager.default.enumerator(at: top, includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { return ([], []) }
        var pages: [String] = [], apps: [String] = [], seen = 0
        for case let url as URL in all {
            seen += 1
            if seen > entries || pages.count >= most * 3 { break }
            if (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true {
                if url.pathExtension.lowercased() == "app" {
                    if apps.count < 5, url.path.hasPrefix(place.root + "/") { apps.append(String(url.path.dropFirst(place.root.count + 1))) }
                    all.skipDescendants()
                } else if skipped.contains(url.lastPathComponent) || all.level >= deepest { all.skipDescendants() }
            } else if ["html", "htm"].contains(url.pathExtension.lowercased()) {
                if url.path.hasPrefix(place.root + "/") { pages.append(String(url.path.dropFirst(place.root.count + 1))) }
            }
        }
        return (pages.sorted { order($0) < order($1) }.filter { head(of: $0, in: place).map { !needsServer($0) } ?? false }.prefix(most).map { $0 }, apps.sorted { order($0) < order($1) })
    }

    static func order(_ path: String) -> (Int, Int, String) {
        (path.split(separator: "/").count, path.hasSuffix("index.html") ? 0 : 1, path.lowercased())
    }

    /// The first 64 KB of a page; nil if it can't be opened.
    static func head(of path: String, in place: CodePreviewFolder) -> String? {
        guard case .file(let file, _) = place.open(path) else { return nil }
        return String(decoding: (try? file.read(upToCount: 64 << 10)) ?? Data(), as: UTF8.self)
    }

    /// A source that something else has to turn into a page first: `src="/src/main.tsx"`, `{% extends … %}`, `<%= … %>`, `%PUBLIC_URL%`.
    static func needsServer(_ html: String) -> Bool {
        [#"<script[^>]+src\s*=\s*["'][^"']+\.(ts|tsx|jsx|vue|svelte)["'?]"#, #"\{%-?\s*(extends|block|if|for|include|load|import|set)\b"#, #"<%[=\-]?\s"#, #"%(PUBLIC_URL|sveltekit\.[a-z]+)%"#]
            .contains { html.range(of: $0, options: [.regularExpression, .caseInsensitive]) != nil }
    }
}

enum CodeServers {
    /// Ports on which something below these omps listens. A program that was started in the background and left behind (`server &`)
    /// belongs to nobody any more; it counts if its first parent works in this project. A named service hangs on omp's helper program, which
    /// serves all projects and outlives omp; there the one below it has to work in this project.
    static func find(below omps: [Int32], in root: String) -> [CodeFound.Port] {
        let parents = processes()
        var found: [Int: String] = [:]
        for (pid, entry) in parents where belongs(pid, parents, omps, root) {
            for port in listening(pid) where found[port] == nil { found[port] = entry.name }
        }
        return found.sorted { $0.key < $1.key }.prefix(20).map { CodeFound.Port(port: $0.key, name: $0.value) }
    }

    /// This program has to do with one of these projects: it, or one that is above it, works there, its file lies there, or omp's helper program started it. For the
    /// choice of another engine: omp may have left it behind.
    static func isOf(_ roots: [String], _ pid: Int32) -> Bool {
        func inside(_ path: String?) -> Bool { path.map { path in roots.contains { path == $0 || path.hasPrefix($0 + "/") } } ?? false }
        var file = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        if proc_pidpath(pid, &file, UInt32(file.count)) > 0, inside(String(cString: file)) { return true }
        let all = processes()
        var now = pid
        for _ in 0..<64 {
            if inside(folder(of: now)) || all[now]?.name.hasPrefix("omp-darwin") == true { return true }
            guard let parent = all[now]?.parent, parent > 1 else { break }
            now = parent
        }
        return false
    }

    private static func belongs(_ pid: Int32, _ all: [Int32: (parent: Int32, name: String)], _ omps: [Int32], _ root: String) -> Bool {
        var now = pid, below = pid
        for _ in 0..<64 {
            if omps.contains(now) { return now != pid }                  // omp's own port, if it had one, is not a page
            guard let parent = all[now]?.parent, parent > 1 else { break }
            below = now
            now = parent
        }
        guard now != getpid(), all[now]?.parent == 1, let folder = folder(of: all[now]?.name.hasPrefix("omp-darwin") == true ? below : now) else { return false }
        return folder == root || folder.hasPrefix(root + "/")
    }

    /// All programs of this user.
    private static func processes() -> [Int32: (parent: Int32, name: String)] {
        var pids = [Int32](repeating: 0, count: 8_192)
        let used = proc_listpids(UInt32(PROC_UID_ONLY), getuid(), &pids, Int32(pids.count * MemoryLayout<Int32>.stride))
        var out: [Int32: (parent: Int32, name: String)] = [:]
        for pid in pids.prefix(max(0, Int(used)) / MemoryLayout<Int32>.stride) where pid > 0 {
            var info = proc_bsdinfo()
            let size = Int32(MemoryLayout<proc_bsdinfo>.size)
            guard proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size else { continue }
            out[pid] = (Int32(bitPattern: info.pbi_ppid), text(&info.pbi_name))
        }
        return out
    }

    private static func folder(of pid: Int32) -> String? {
        var info = proc_vnodepathinfo()
        let size = Int32(MemoryLayout<proc_vnodepathinfo>.size)
        guard proc_pidinfo(pid, PROC_PIDVNODEPATHINFO, 0, &info, size) == size else { return nil }
        return text(&info.pvi_cdir.vip_path)
    }

    private static func text<T>(_ tuple: inout T) -> String {
        withUnsafeBytes(of: &tuple) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
    }

    /// Like `ListenerOwner`, but all ports: TCP, waiting for connections, on this Mac's own address or on all.
    private static func listening(_ pid: Int32) -> [Int] {
        let stride = MemoryLayout<proc_fdinfo>.stride
        var files = [proc_fdinfo](repeating: proc_fdinfo(), count: 4_096)
        let used = proc_pidinfo(pid, PROC_PIDLISTFDS, 0, &files, Int32(files.count * stride))
        return files.prefix(max(0, Int(used)) / stride).compactMap { file in
            var info = socket_fdinfo()
            let size = Int32(MemoryLayout<socket_fdinfo>.size)
            guard file.proc_fdtype == UInt32(PROX_FDTYPE_SOCKET), proc_pidfdinfo(pid, file.proc_fd, PROC_PIDFDSOCKETINFO, &info, size) == size,
                  info.psi.soi_kind == Int32(SOCKINFO_TCP), info.psi.soi_proto.pri_tcp.tcpsi_state == Int32(TSI_S_LISTEN) else { return nil }
            return Int(UInt16(bigEndian: UInt16(truncatingIfNeeded: info.psi.soi_proto.pri_tcp.tcpsi_ini.insi_lport)))
        }
    }
}

// MARK: - A visit for the checks

/// Opens a page once, out of sight and as wide as a phone, and writes down what went wrong.
final class CodePreviewVisit: NSObject, WKNavigationDelegate, WKUIDelegate {
    private let files: CodePreviewFiles, path: String
    private var done: ((CodePageProbe) -> Void)?
    private var web: CodePreviewWeb?
    private var opened = false, looking = false
    private var me: CodePreviewVisit?                 // stays until the answer is given
    static let limit = 12.0, settle = 0.6, patience = 3.0
    private static let world = WKContentWorld.world(name: "capiz-visit")

    init(_ files: CodePreviewFiles, path: String, done: @escaping (CodePageProbe) -> Void) {
        (self.files, self.path, self.done) = (files, path, done)
    }

    func begin() {
        guard files.has(path), let url = files.address(path) else { done?(CodePageProbe(opened: false, missing: [path])); done = nil; return }
        me = self
        files.folder = (path as NSString).deletingLastPathComponent
        let config = CodePreview.configuration(files)
        config.preferences.inactiveSchedulingPolicy = .none             // it is in no window, and must run all the same
        config.userContentController.addUserScript(WKUserScript(source: CodePreviewScripts.watch, injectionTime: .atDocumentStart, forMainFrameOnly: true, in: Self.world))
        let web = CodePreviewWeb(frame: CGRect(x: 0, y: 0, width: CodePreviewBox.phone, height: 844), configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        self.web = web
        web.load(URLRequest(url: url))
        // A page that waits for something slow is looked at as far as it is.
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.limit) { [weak self] in self?.look() }
    }

    private func look() {
        guard !looking, let web else { return }
        looking = true
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.patience) { [weak self] in
            self?.finish(CodePageProbe(opened: false, errors: ["The page does not answer. It may be caught in a loop."]))
        }
        web.callAsyncJavaScript(CodePreviewScripts.look, arguments: [:], in: nil, in: Self.world) { [weak self] result in
            guard let self else { return }
            guard case .success(let value) = result, let seen = value as? [String: Any] else { return self.finish(CodePageProbe(opened: false)) }
            let lost = (seen["lost"] as? [String] ?? []).compactMap { CodePreview.plain($0, max: 200) }
            let errors = (seen["errors"] as? [String] ?? []).compactMap { CodePreview.plain($0.replacingOccurrences(of: "\(CodePreviewFiles.scheme)://\(self.files.id)/", with: ""), max: 300) }
            self.finish(CodePageProbe(opened: self.opened, missing: self.files.missing + lost, errors: errors, width: CodeField.int(seen["width"]) ?? 0))
        }
    }

    private func finish(_ probe: CodePageProbe) {
        guard let done else { return }
        self.done = nil
        web?.letGo()
        web = nil
        done(probe)
        me = nil
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url, main = action.targetFrame?.isMainFrame ?? true
        let ok = url.map { CodePreviewRules.verdict($0, mainFrame: main, clicked: false, home: files.address("")) == .allow } ?? false
        decisionHandler(ok && !action.shouldPerformDownload ? .allow : .cancel)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) { opened = true }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.settle) { [weak self] in
            if self?.web?.isLoading == false { self?.look() }           // else it went on to another page: that one counts
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !opened { finish(CodePageProbe(opened: false, missing: files.missing)) }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        finish(CodePageProbe(opened: false, errors: ["The page crashed."]))
    }

    // Without these three methods a page that asks something would wait for ever.
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping () -> Void) { completionHandler() }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (Bool) -> Void) { completionHandler(false) }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) { completionHandler(nil) }
}

// MARK: - The scripts

/// Fixed texts, run in worlds of their own: a page can't see their variables or change the functions that they use.
private enum CodePreviewScripts {
    /// Draws a frame around the part under the pointer, and answers with the one that was clicked, or null (Escape).
    static let point = #"""
    globalThis.capizPoint?.(null);
    return await new Promise((done) => {
      const css = (el, rules) => { for (const [name, value] of Object.entries(rules)) el.style.setProperty(name, value, 'important'); };
      const cover = document.createElement('div'), frame = document.createElement('div');
      css(cover, { all: 'initial', position: 'fixed', inset: '0', width: '100vw', height: '100vh', 'max-width': 'none', 'max-height': 'none', margin: '0', padding: '0', border: '0', background: 'transparent', cursor: 'crosshair', 'z-index': '2147483647' });
      css(frame, { position: 'fixed', display: 'none', 'box-sizing': 'border-box', border: '2px solid #8b5cf6', 'border-radius': '4px', background: 'rgba(139, 92, 246, .14)', 'box-shadow': '0 0 0 1px rgba(255, 255, 255, .7)', 'pointer-events': 'none' });
      cover.attachShadow({ mode: 'closed' }).append(frame);
      // Everything outside of an open dialog is dead, so the cover goes into it. As a popover it lies above all else.
      ([...document.querySelectorAll('dialog:modal')].pop() || document.documentElement).append(cover);
      try { cover.popover = 'manual'; cover.showPopover(); } catch {}

      let part = null;
      const under = (event) => document.elementsFromPoint(event.clientX, event.clientY).find((el) => el !== cover) || null;
      const show = (event) => {
        part = under(event);
        const r = part?.getBoundingClientRect();
        css(frame, r ? { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` } : { display: 'none' });
      };
      const attribute = (el, name) => String(Element.prototype.getAttribute.call(el, name) || '');
      const alone = (selector) => { try { return document.querySelectorAll(selector).length === 1; } catch { return false; } };
      const step = (el) => {
        const id = attribute(el, 'id');
        if (id && alone(`#${CSS.escape(id)}`)) return `#${CSS.escape(id)}`;
        const names = attribute(el, 'class').split(/\s+/).filter(Boolean).slice(0, 2).map((name) => `.${CSS.escape(name)}`).join('');
        const twins = [...(el.parentElement?.children || [])].filter((other) => other.localName === el.localName);
        return CSS.escape(el.localName) + names + (twins.length > 1 ? `:nth-of-type(${twins.indexOf(el) + 1})` : '');
      };
      const selector = (el) => {
        const steps = [];
        for (let now = el; now && steps.length < 6; now = now.parentElement) {
          steps.unshift(step(now));
          if (alone(steps.join(' > '))) break;
        }
        while (steps.length > 1 && steps.join(' > ').length > 500) steps.shift();
        return steps.join(' > ').slice(0, 500);
      };
      const words = (el) => {
        const text = typeof el.innerText === 'string' ? el.innerText : el.textContent;
        return (String(text || '').trim() || ['aria-label', 'alt', 'placeholder', 'title'].map((name) => attribute(el, name)).find(Boolean) || '').replace(/\s+/g, ' ').slice(0, 200);
      };
      const tell = (el) => {
        const r = el.getBoundingClientRect(), round = (n) => Math.round(n * 10) / 10;
        return { tag: String(el.localName).slice(0, 40), selector: selector(el), text: words(el), rect: [r.left, r.top, r.width, r.height].map(round) };
      };

      const end = (answer) => { removeEventListener('keydown', key, true); cover.remove(); globalThis.capizPoint = undefined; done(answer); };
      const key = (event) => { if (event.isTrusted && event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); end(null); } };
      globalThis.capizPoint = end;
      addEventListener('keydown', key, true);
      for (const type of ['mousedown', 'mouseup', 'pointerdown', 'pointerup', 'dblclick', 'contextmenu']) cover.addEventListener(type, (event) => { event.stopPropagation(); if (type !== 'contextmenu') event.preventDefault(); });
      cover.addEventListener('mousemove', show);
      cover.addEventListener('mouseleave', () => css(frame, { display: 'none' }));
      cover.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!event.isTrusted) return;
        show(event);
        end(part ? tell(part) : null);
      });
    });
    """#

    /// Before anything else of the page: what goes wrong while it loads.
    static let watch = #"""
    globalThis.capizSeen = { errors: [], lost: [] };
    addEventListener('error', (event) => {
      const seen = globalThis.capizSeen, el = event.target;
      if (el instanceof Element) {
        const address = String(el.currentSrc || el.src || el.href || '');
        // Files of the project are counted where they are read. What is left comes from the web.
        if (/^https?:/.test(address) && seen.lost.length < 50) seen.lost.push(address.split(/[?#]/)[0]);
      } else if (event.message && seen.errors.length < 50) {
        seen.errors.push(event.filename ? `${event.message} (${event.filename}, line ${event.lineno})` : event.message);
      }
    }, true);
    addEventListener('unhandledrejection', (event) => {
      let why = '';
      try { why = String(event.reason?.message || event.reason || ''); } catch {}
      if (globalThis.capizSeen.errors.length < 50) globalThis.capizSeen.errors.push(why ? `Unhandled: ${why}` : 'A promise failed and nothing handled it.');
    }, true);
    """#

    /// A phone without the usual "viewport" line shows a page 980 points wide and makes it small. This Mac's web view does not do that,
    /// so it is worked out here. What a page cuts off on purpose (a menu that waits outside) does not make it wider.
    static let look = #"""
    const root = document.documentElement, body = document.body, main = document.scrollingElement || root;
    const says = [...document.querySelectorAll('meta[name="viewport" i]')].map((el) => String(el.getAttribute('content'))).join(',');
    const fixed = Number(/(?:^|[\s,;])width\s*=\s*(\d+)/.exec(says)?.[1] || 0);
    const cuts = [root, body].some((el) => el && ['hidden', 'clip'].includes(getComputedStyle(el).overflowX));
    const wider = cuts ? 0 : Math.max(0, main.scrollWidth - main.clientWidth);
    const width = !says ? Math.max(980, innerWidth + wider) : Math.max(fixed, innerWidth + wider);
    return { errors: globalThis.capizSeen?.errors || [], lost: globalThis.capizSeen?.lost || [], width: Math.round(width) };
    """#
}
