import AppKit
import WebKit

/// Chats in their own small windows. Each one has a web view of its own that can do much less than the main page: no `preload.js`, no `hs` handler,
/// no secret of the network proxy, and a handler that knows a short list of commands for exactly one chat (9 W).
final class ChatWindows: ChatWindowing {
    struct Parts {
        /// Serves Capiz's own files, with an empty list of the owner's files. A new one for each window.
        var files: () -> WKURLSchemeHandler
        /// Turns WebRTC off; false: this WebKit has no switch for it.
        var withoutPeers: (WKPreferences) -> Bool
        /// Where WebKit keeps the compiled block list: a folder of Capiz.
        var rules: URL
        /// Brings the main window with the section Chat to the front.
        var showMain: () -> Void
        /// Photos and Mail give promises instead of files. `done` when nobody needs the received files any more.
        var receive: (_ promises: [NSFilePromiseReceiver], _ then: @escaping (_ files: [URL], _ refused: [ChatRefusal], _ done: @escaping () -> Void) -> Void) -> Void
    }

    private let bridge: ChatBridge, parts: Parts
    private var open: [String: ChatWindow] = [:]
    private var opening = Set<String>()
    private var blocked: WKContentRuleList?
    private var look = ChatLook()
    /// Not on the screen in the tests.
    var present: (NSWindow) -> Void = { $0.makeKeyAndOrderFront(nil) }
    var screens: () -> [NSRect] = { NSScreen.screens.map(\.visibleFrame) }

    init(bridge: ChatBridge, parts: Parts) {
        self.bridge = bridge; self.parts = parts
        bridge.windows = self
        bridge.center.onChat = { [weak self] in self?.open[$0.id]?.name($0.title) }
        bridge.center.onGone = { [weak self] in self?.open[$0]?.close() }
    }

    // MARK: - Opening and closing

    @MainActor func open(_ chat: String) async -> ChatError? {
        if let window = open[chat] { present(window.window); return nil }
        guard !bridge.readOnly(), !opening.contains(chat), open.count + opening.count < ChatLimit.windows else { return ChatError(.not_now) }
        opening.insert(chat)
        defer { opening.remove(chat) }
        guard let list = await blockList(), let configuration = configuration(list) else {
            SecurityLog.note("chat", "a chat window was not opened: its web view can't be closed off")
            return ChatError(.not_now)
        }
        let own: String
        do { own = try bridge.center.chatForWindow(chat) } catch { return error as? ChatError ?? ChatError(.not_now) }
        guard let meta = bridge.center.store.chat(own) else { return ChatError(.gone) }
        let frame = ChatWindows.place(bridge.center.store.frame, screens: screens(), others: open.values.map(\.window.frame))
        let window = ChatWindow(own, configuration: configuration, frame: frame, bridge: bridge, receive: parts.receive)
        window.onClose = { [weak self] window in self?.closed(window) }
        window.onFrame = { [weak self] in self?.remember($0) }
        window.name(meta.title)
        window.dress(look)
        open[own] = window
        present(window.window)
        window.load()
        return nil
    }

    /// "New Chat Window" in the File menu.
    @MainActor func openNew() async -> ChatError? {
        guard open.count + opening.count < ChatLimit.windows, !bridge.readOnly() else { return ChatError(.not_now) }
        do {
            let chat = try bridge.center.newChat(window: true).id
            guard let error = await open(chat) else { return nil }
            _ = bridge.center.delete(chat)
            return error
        } catch { return error as? ChatError ?? ChatError(.not_now) }
    }

    /// The main window closes in the modes "quit" and "menu bar": without it the small ones would keep Capiz alive, or stand there without a menu.
    func closeAll() { Array(open.values).forEach { $0.close() } }

    private func closed(_ window: ChatWindow) {
        remember(window.window.frame)
        open[window.id] = nil
        bridge.center.remove(window)
    }

    // MARK: - For the bridge and the menus

    func isInFront(_ chat: String) -> Bool { open[chat]?.isInFront ?? false }
    func setInFront(_ chat: String, _ on: Bool) { open[chat]?.isInFront = on }
    func showMain() { parts.showMain() }
    func dress(_ look: ChatLook) {
        self.look = look
        for window in open.values {
            window.dress(look)
            bridge.center.emit(.window(front: window.isInFront, look: look), to: window)
        }
    }
    func window(_ chat: String) -> NSWindow? { open[chat]?.window }
    /// The zoom commands of the menu change the size of the letters then, not the main page.
    var hasKeyWindow: Bool { open.values.contains { $0.window.isKeyWindow } }

    // MARK: - The web view, closed off

    /// Blocks every load of http, https, ws and wss, also what the policy of the page would let through (`preconnect`). Compiled once.
    @MainActor private func blockList() async -> WKContentRuleList? {
        if let blocked { return blocked }
        try? FileManager.default.createDirectory(at: parts.rules, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard let store = WKContentRuleListStore(url: parts.rules) else { return nil }
        blocked = await withCheckedContinuation { done in
            store.compileContentRuleList(forIdentifier: "capiz-chat-direct-loads-v1", encodedContentRuleList: ReadOnlyGuard.directLoadRules) { list, _ in
                done.resume(returning: list)
            }
        }
        return blocked
    }

    private func configuration(_ list: WKContentRuleList) -> WKWebViewConfiguration? {
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.setURLSchemeHandler(ChatPageFiles(parts.files()), forURLScheme: AppOrigin.scheme)
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.preferences.isElementFullscreenEnabled = false
        configuration.preferences.inactiveSchedulingPolicy = .none      // an answer goes on while another app is in front
        configuration.preferences.tabFocusesLinks = true
        guard parts.withoutPeers(configuration.preferences) else { return nil }
        configuration.userContentController.add(list)
        return configuration
    }

    // MARK: - Place

    private func remember(_ frame: NSRect) { bridge.center.store.frame = [frame.minX, frame.minY, frame.width, frame.height].map(Double.init) }

    /// The last place, if it is still on a screen; the next window a little beside the others.
    static func place(_ saved: [Double]?, screens: [NSRect], others: [NSRect]) -> NSRect {
        let small = ChatLimit.windowSmallest, main = screens.first ?? NSRect(x: 0, y: 0, width: 1_280, height: 800)
        var frame = NSRect(origin: .zero, size: ChatLimit.windowSize), screen = main
        if let saved, saved.count == 4, saved.allSatisfy({ $0.isFinite && abs($0) < 100_000 }), saved[2] >= small.width, saved[3] >= small.height {
            frame = NSRect(x: saved[0], y: saved[1], width: saved[2], height: saved[3])
            // Its title bar must be where it can be taken hold of.
            let bar = NSRect(x: frame.minX, y: frame.maxY - 28, width: frame.width, height: 28)
            func seen(_ screen: NSRect) -> CGFloat { let part = screen.intersection(bar); return part.isNull || part.height < 14 ? 0 : part.width }
            if let best = screens.max(by: { seen($0) < seen($1) }), seen(best) >= 100 { screen = best } else {
                frame.origin = CGPoint(x: main.midX - frame.width / 2, y: main.midY - frame.height / 2)
            }
        } else { frame.origin = CGPoint(x: main.midX - frame.width / 2, y: main.midY - frame.height / 2) }
        frame.size = CGSize(width: max(small.width, min(frame.width, screen.width)), height: max(small.height, min(frame.height, screen.height)))
        for _ in 0..<ChatLimit.windows where others.contains(where: { abs($0.minX - frame.minX) < 12 && abs($0.maxY - frame.maxY) < 12 }) {
            frame = frame.offsetBy(dx: 26, dy: -26)
            if frame.maxX > screen.maxX { frame.origin.x = screen.minX }
            if frame.minY < screen.minY { frame.origin.y = screen.maxY - frame.height }
        }
        return frame
    }
}

/// Capiz's own files for a small window. The way into the network and the owner's files are closed here too, whatever stands behind it.
final class ChatPageFiles: NSObject, WKURLSchemeHandler {
    private let files: WKURLSchemeHandler
    init(_ files: WKURLSchemeHandler) { self.files = files }

    func webView(_ web: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == AppOrigin.host, task.request.httpMethod ?? "GET" == "GET", ChatPageFiles.isAllowed(url.path) else {
            SecurityLog.note("chat", "a chat window asked for something that is not a file of Capiz")
            task.didFailWithError(URLError(.noPermissionsToReadFile))
            return
        }
        files.webView(web, start: task)
    }
    /// One that was refused above has ended already, so WebKit never stops it.
    func webView(_ web: WKWebView, stop task: WKURLSchemeTask) { files.webView(web, stop: task) }

    /// `__proxy` and `__file` are no files. A page is only the window's own one.
    static func isAllowed(_ path: String) -> Bool {
        let parts = path.split(separator: "/")
        // What stands behind it decodes once more, so nothing that is still encoded gets there.
        guard let first = parts.first, !path.contains("%"), !parts.contains(where: { $0 == ".." || $0 == "." || $0.hasPrefix("__") }) else { return false }
        if ["html", "htm"].contains((path as NSString).pathExtension.lowercased()) { return path == ChatWindow.page.path }
        return ["studio", "lib", "native", "assets"].contains(first) || parts.count == 1 && path.hasSuffix(".css")
    }
}

/// One small window with one chat.
final class ChatWindow: NSObject, ChatOutlet, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    static let page = URL(string: "\(AppOrigin.scheme)://\(AppOrigin.host)/studio/pages/local-chat/window.html")!
    static let handler = "chatWindow"

    let id: String
    let window: NSWindow, web: ChatWebView
    var chat: String?
    let isWindow = true
    fileprivate var onClose: (ChatWindow) -> Void = { _ in }
    fileprivate var onFrame: (NSRect) -> Void = { _ in }
    private let bridge: ChatBridge
    private var crashed: TimeInterval = -1_000

    fileprivate init(_ chat: String, configuration: WKWebViewConfiguration, frame: NSRect, bridge: ChatBridge,
                     receive: @escaping ([NSFilePromiseReceiver], @escaping ([URL], [ChatRefusal], @escaping () -> Void) -> Void) -> Void) {
        (id, self.chat, self.bridge) = (chat, chat, bridge)
        web = ChatWebView(frame: NSRect(origin: .zero, size: frame.size), configuration: configuration)
        window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: true)
        super.init()
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = false
        window.isRestorable = false                 // no Saved Application State on disk
        window.isReleasedWhenClosed = false
        window.tabbingMode = .disallowed
        window.setFrameAutosaveName("")
        window.minSize = ChatLimit.windowSmallest
        window.setFrame(frame, display: false)
        window.delegate = self

        configuration.userContentController.addScriptMessageHandler(ChatWindowDoor(self), contentWorld: .page, name: ChatWindow.handler)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        web.underPageBackgroundColor = .clear
        web.allowsMagnification = false
        web.allowsBackForwardNavigationGestures = false
        web.allowsLinkPreview = false               // it would load the address
        web.autoresizingMask = [.width, .height]
        web.onFiles = { [weak self] files, promises in
            guard promises.isEmpty else {
                receive(promises) { files, refused, done in
                    guard let self else { done(); return }      // the window was closed meanwhile: nobody takes them, and `done` removes them
                    self.take(files, refused, done)
                }
                return
            }
            self?.take(files, [], {})
        }
        window.contentView?.addSubview(web)
        web.frame = window.contentView?.bounds ?? .zero
        bridge.center.add(self)
    }

    func load() { web.load(URLRequest(url: ChatWindow.page)) }

    private func take(_ files: [URL], _ refused: [ChatRefusal], _ done: @escaping () -> Void) {
        Task { @MainActor in
            await bridge.center.drop(files, refused: refused, on: self)
            done()
        }
    }

    // MARK: - Look

    var isInFront: Bool {
        get { window.level == .floating }
        set { window.level = newValue ? .floating : .normal }
    }

    func name(_ title: String) { window.title = title.isEmpty ? "New chat" : title }

    func dress(_ look: ChatLook) {
        window.appearance = NSAppearance(named: look.effective == .dark ? .darkAqua : .aqua)
        window.backgroundColor = .windowBackgroundColor
    }

    // MARK: - The end

    /// A running answer goes on.
    func close() { window.close() }

    func windowWillClose(_ notification: Notification) {
        guard chat != nil else { return }
        onClose(self)
        chat = nil
        web.stopLoading()
        web.onFiles = nil
        web.navigationDelegate = nil
        web.uiDelegate = nil
        let content = web.configuration.userContentController
        content.removeAllScriptMessageHandlers()
        web.removeFromSuperview()
        // WebKit ends the whole app when a web view goes while its page still answers a drop of text. So it stays until everything is answered.
        web.callAsyncJavaScript("", arguments: [:], in: nil, in: .page) { [web] _ in DispatchQueue.main.async { _ = web } }
    }

    func windowDidEndLiveResize(_ notification: Notification) { onFrame(window.frame) }
    func windowDidMove(_ notification: Notification) { if chat != nil, window.isVisible { onFrame(window.frame) } }

    // MARK: - What goes in and out

    func push(_ batch: [String: Any], _ done: @escaping (ChatPush) -> Void) { ChatBridge.push(batch, into: chat == nil ? nil : web, done) }

    /// Only from this web view, its main frame, and Capiz's own page in it.
    fileprivate func received(_ message: WKScriptMessage, _ reply: @escaping (Any?, String?) -> Void) {
        let frame = message.frameInfo, origin = frame.securityOrigin
        guard message.name == ChatWindow.handler, message.webView === web, frame.isMainFrame, origin.protocol == AppOrigin.scheme, origin.host == AppOrigin.host,
              ChatWindow.isPage(frame.request.url), ChatWindow.isPage(web.url), let body = message.body as? [String: Any], let command = body["op"] as? String else {
            SecurityLog.note("chat", "refused a message to a chat window: not from its page")
            reply(nil, ChatErrorCode.bad_request.rawValue)
            return
        }
        bridge.handle(command, body, from: self, reply)
    }

    private static func isPage(_ url: URL?) -> Bool {
        guard let url, var parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        parts.fragment = nil
        return parts.string == page.absoluteString
    }

    // MARK: - Only this page

    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let isOwn = action.targetFrame?.isMainFrame == true && !action.shouldPerformDownload && ChatWindow.isPage(action.request.url)
        if !isOwn { SecurityLog.note("navigation", "a chat window cancelled a \(action.request.url?.scheme ?? "?") navigation") }
        decisionHandler(isOwn ? .allow : .cancel)
    }

    func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.isForMainFrame && response.canShowMIMEType && ChatWindow.isPage(response.response.url) ? .allow : .cancel)
    }

    /// Links go through `chat.link`, nothing else opens anything.
    func webView(_ web: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        SecurityLog.note("navigation", "a chat window refused a new window")
        return nil
    }

    func webView(_ web: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) { decisionHandler(.deny) }

    /// No file from the page itself: files come through `chat.file.pick` and drops.
    func webView(_ web: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        completionHandler(nil)
    }

    func webView(_ web: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { bridge.center.pageGone(self) }

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) {
        bridge.center.pageGone(self)
        let now = ProcessInfo.processInfo.systemUptime
        Log.error("the page of a chat window ended")
        if now - crashed > 10 { crashed = now; load() }         // one that crashes again and again stays empty; the main window still has the chat
    }
}

/// `WKUserContentController` holds its handlers for good, the window must not be held.
private final class ChatWindowDoor: NSObject, WKScriptMessageHandlerWithReply {
    private weak var window: ChatWindow?
    init(_ window: ChatWindow) { self.window = window }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        guard let window else { replyHandler(nil, ChatErrorCode.not_now.rawValue); return }
        window.received(message, replyHandler)
    }
}

/// Takes dropped files before WebKit could hand them to the page. The page sees that files are being dragged, never the files. Text goes to the page.
final class ChatWebView: WKWebView {
    var onFiles: (([URL], [NSFilePromiseReceiver]) -> Void)?

    /// As in `StudioWebView`: the free part of the title bar moves the window although the page lies under it.
    override var mouseDownCanMoveWindow: Bool { true }

    /// The menu of the right mouse button. WebKit adds entries of its own that open or download a link without asking anybody, past the policy of the
    /// window. So only what is known to stay on this Mac: the clipboard, the dictionary and spelling. New entries of a later macOS stay out too.
    override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
        super.willOpenMenu(menu, with: event)
        ChatWebView.tidy(menu)
    }
    private static let kept = Set(["Copy", "CopyLink", "CopyImage", "Paste", "LookUp", "SpellingMenu"].map { "WKMenuItemIdentifier" + $0 })
    /// These have no name, only the number of WebKit's `WebMenuItemTag`: cut, a better spelling, none found, ignore and learn a word.
    private static let numbers: Set<Int> = [13, 15, 16, 17, 18]
    static func tidy(_ menu: NSMenu) {
        for item in menu.items where !item.isSeparatorItem {
            let name = item.identifier?.rawValue ?? ""          // AppKit gives the others the name of what they do
            if !kept.contains(name), name.hasPrefix("WKMenuItemIdentifier") || !numbers.contains(item.tag) { menu.removeItem(item) }
        }
        // No line at an end, and never two.
        var line = true
        for item in menu.items { if item.isSeparatorItem && line { menu.removeItem(item) } else { line = item.isSeparatorItem } }
        if let last = menu.items.last, last.isSeparatorItem { menu.removeItem(last) }
    }

    private static func isFiles(_ drag: NSDraggingInfo) -> Bool {
        drag.draggingPasteboard.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
            || drag.draggingPasteboard.canReadObject(forClasses: [NSFilePromiseReceiver.self], options: nil)
    }

    override func draggingEntered(_ drag: NSDraggingInfo) -> NSDragOperation {
        let operation = super.draggingEntered(drag)
        return ChatWebView.isFiles(drag) ? .copy : operation
    }
    override func draggingUpdated(_ drag: NSDraggingInfo) -> NSDragOperation {
        let operation = super.draggingUpdated(drag)
        return ChatWebView.isFiles(drag) ? .copy : operation
    }
    override func prepareForDragOperation(_ drag: NSDraggingInfo) -> Bool {
        ChatWebView.isFiles(drag) ? onFiles != nil : super.prepareForDragOperation(drag)
    }
    override func performDragOperation(_ drag: NSDraggingInfo) -> Bool {
        guard ChatWebView.isFiles(drag) else { return super.performDragOperation(drag) }
        let board = drag.draggingPasteboard
        let files = board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
        let promises = files.isEmpty ? board.readObjects(forClasses: [NSFilePromiseReceiver.self], options: nil) as? [NSFilePromiseReceiver] ?? [] : []
        super.draggingExited(drag)                  // the page forgets the drag
        guard let onFiles, !(files.isEmpty && promises.isEmpty) else { return false }
        onFiles(files, promises)
        return true
    }
    override func concludeDragOperation(_ drag: NSDraggingInfo?) {
        if let drag, ChatWebView.isFiles(drag) { return }
        super.concludeDragOperation(drag)
    }
}
