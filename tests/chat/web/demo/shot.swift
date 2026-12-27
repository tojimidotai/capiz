// Pictures of the page of "Chat" outside the app: an offscreen web view with its own scheme, so the real modules load the way they do in
// Capiz. It serves <repo>/Capiz/Web as /web/, this folder as /demo/ and the folder above as /tests/, with the policy that Capiz gives to its
// documents (AppSchemeHandler.documentPolicy). Commands of the small window go through a real message handler, as in ChatWindow.swift.
//   chat-shot <repo> <out.png or -> <width> <height> <scene,flags or -> [javascript]    the script may use await and return a value (printed)
// demoNet() → { base, asked }: an address to try, and every address that the page has asked the network for. The flag "nopolicy" leaves the policy
// out, for the control page that shows that the watching works.
import AppKit
import WebKit

enum Job {
    static let args = CommandLine.arguments
    static let repo = URL(fileURLWithPath: args[1], isDirectory: true)
    static let size = CGSize(width: Double(args[3]) ?? 992, height: Double(args[4]) ?? 768)
    static let hash = args[5] == "-" ? "" : args[5]
    static let script = args.count > 6 ? args[6] : ""
    static let origin = "capiz-demo://app"
    static let pages = repo.appendingPathComponent("Capiz/Web/studio/pages/local-chat")
    static var isWindow: Bool { hash.hasPrefix("window") }
    /// The real page of the small window, or the bare one of the demo as long as that is not there.
    static var document: String {
        guard isWindow else { return "/demo/index.html" }
        let real = !hash.contains(",bare") && FileManager.default.fileExists(atPath: pages.appendingPathComponent("window.html").path)
        return real ? "/web/studio/pages/local-chat/window.html" : "/demo/window.html"
    }
}
guard Job.args.count >= 6 else { print("chat-shot repo out.png width height scene [javascript]"); exit(2) }

/// What the page hands to the network, as WebKit reports it (like tests/chat/swift/window/root.swift). A listener that counts would prove nothing: in
/// the box nothing of WebKit reaches one, not even from the control page.
final class Watch: NSObject {
    /// An address that belongs to nobody. Not one of the ports that WebKit refuses by itself.
    static let base = "http://127.0.0.1:51999"
    private(set) var asked: [String] = []
    @objc(webView:resourceLoad:didSendRequest:) func sent(_ web: WKWebView, _ load: NSObject, _ request: URLRequest) {
        if let url = request.url, ["http", "https", "ws", "wss"].contains(url.scheme) { asked.append(url.absoluteString) }
    }
}
let watch = Watch()

final class Files: NSObject, WKURLSchemeHandler {
    let types = ["html": "text/html", "mjs": "text/javascript", "js": "text/javascript", "css": "text/css", "json": "application/json",
                 "svg": "image/svg+xml", "png": "image/png", "woff2": "font/woff2"]
    let policy = ["default-src 'none'", "script-src \(Job.origin)", "style-src 'unsafe-inline' \(Job.origin)", "img-src \(Job.origin)/web/assets/ data: blob:", "font-src \(Job.origin)/web/assets/",
                  "media-src blob:", "connect-src 'self' blob: data:", "worker-src 'none'", "child-src 'none'", "frame-src 'none'", "object-src 'none'", "manifest-src 'none'", "form-action 'none'",
                  "base-uri 'none'", "frame-ancestors 'none'"].joined(separator: "; ")
    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let url = task.request.url!
        let parts = url.path.split(separator: "/").map(String.init)
        let roots = ["web": "Capiz/Web", "demo": "tests/chat/web/demo", "tests": "tests/chat/web"]
        let file = parts.first.flatMap { roots[$0] }.map { Job.repo.appendingPathComponent($0).appendingPathComponent(parts.dropFirst().joined(separator: "/")) }
        // Which files of the page there are, so that the demo needs no request that fails.
        let names = (try? FileManager.default.contentsOfDirectory(atPath: Job.pages.path)) ?? []
        let body = url.path == "/demo/files.json" ? try? JSONSerialization.data(withJSONObject: names) : file.flatMap { try? Data(contentsOf: $0) }
        guard let body, !parts.contains("..") else {
            print("missing \(url.path)")
            task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!)
            task.didFinish()
            return
        }
        var head = ["Content-Type": (types[url.pathExtension] ?? "application/octet-stream") + "; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"]
        if url.pathExtension == "html", !Job.hash.contains(",nopolicy") { head["Content-Security-Policy"] = policy }
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: head)!)
        task.didReceive(body)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

final class Log: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { print(m.body) }
}

final class Net: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        replyHandler(["base": Watch.base, "asked": watch.asked], nil)
    }
}

/// `webkit.messageHandlers.chatWindow` of the small window. The stand-in for Capiz lives in the page (demo/window-bridge.mjs), so the message goes there and back.
final class WindowCommands: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        m.webView?.callAsyncJavaScript("return await demoAsk(body)", arguments: ["body": m.body], in: nil, in: .page) { result in
            switch result {
            case .success(let value):
                let answer = value as? [String: Any]
                if let code = answer?["error"] as? String { replyHandler(nil, code) } else { replyHandler(answer?["answer"], nil) }
            case .failure(let error): replyHandler(nil, (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String ?? "bad_request")
            }
        }
    }
}

/// `await demoPress('Tab')`, `'shift+Tab'`, `'cmd+Enter'`, `'a'`: a real key press, given to this web view only (never to the system).
final class Keys: NSObject, WKScriptMessageHandlerWithReply {
    let codes: [String: (UInt16, String)] = ["Tab": (48, "\t"), "Enter": (36, "\r"), "Escape": (53, "\u{1b}"), "Space": (49, " "), "Backspace": (51, "\u{7f}"),
        "ArrowLeft": (123, "\u{f702}"), "ArrowRight": (124, "\u{f703}"), "ArrowDown": (125, "\u{f701}"), "ArrowUp": (126, "\u{f700}"), "Home": (115, "\u{f729}"), "End": (119, "\u{f72b}")]
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        var parts = (m.body as? String ?? "").components(separatedBy: "+")
        guard let view = m.webView, let window = view.window, let name = parts.popLast() else { return replyHandler(nil, "no key") }
        var flags: NSEvent.ModifierFlags = []
        for part in parts { flags.insert(part == "shift" ? .shift : part == "cmd" ? .command : part == "alt" ? .option : .control) }
        if name.hasPrefix("Arrow") { flags.formUnion([.function, .numericPad]) }
        let (code, text) = codes[name] ?? (0, name)
        for type in [NSEvent.EventType.keyDown, .keyUp] {
            guard let event = NSEvent.keyEvent(with: type, location: .zero, modifierFlags: flags, timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                                               context: nil, characters: name == "Tab" && flags.contains(.shift) ? "\u{19}" : text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code) else { continue }
            if type == .keyDown { view.keyDown(with: event) } else { view.keyUp(with: event) }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.06) { replyHandler("", nil) }
    }
}

/// `await demoClick(element)`: a real click in the middle of it, given to this web view only. No dragging: that would be the drag of the whole Mac.
final class Mouse: NSObject, WKScriptMessageHandlerWithReply {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard let place = m.body as? [Double], place.count == 2, let view = m.webView, let window = view.window else { return replyHandler(nil, "no place") }
        let at = NSPoint(x: place[0], y: Double(view.bounds.height) - place[1])
        func event(_ type: NSEvent.EventType) -> NSEvent? {
            NSEvent.mouseEvent(with: type, location: at, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
        }
        guard let move = event(.mouseMoved), let down = event(.leftMouseDown), let up = event(.leftMouseUp) else { return replyHandler(nil, "no click") }
        view.mouseMoved(with: move)
        view.mouseDown(with: down)
        view.mouseUp(with: up)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.12) { replyHandler("", nil) }
    }
}

final class Page: NSObject, WKNavigationDelegate, WKUIDelegate {
    var loaded = false
    /// The demo's own document and nothing else. A page that tries to go somewhere is told on the output, and the test fails.
    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        let own = action.request.url?.scheme == "capiz-demo" && action.targetFrame?.isMainFrame == true
        if !own { print("navigation refused: \(action.request.url?.scheme ?? "?")") }
        decisionHandler(own ? .allow : .cancel)
    }
    func webView(_ view: WKWebView, createWebViewWith c: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { print("new window refused"); return nil }
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        guard !loaded else { return }
        loaded = true
        let body = Job.script.isEmpty ? "return null" : (Job.script.contains("return") ? Job.script : "return (\(Job.script))")
        let code = """
        await document.fonts.ready;
        for (let i = 0; i < 100 && !window.demoReady; i += 1) await new Promise((r) => setTimeout(r, 50));
        if (!window.demoReady) return 'The page did not get ready.';
        await new Promise((r) => setTimeout(r, 250));
        const result = await (async () => { \(body) })();
        await new Promise((r) => setTimeout(r, 300));
        return result === undefined || result === null ? '' : (typeof result === 'string' ? result : JSON.stringify(result, null, 1));
        """
        view.callAsyncJavaScript(code, arguments: [:], in: nil, in: .page) { result in
            switch result {
            case .success(let value): if let text = value as? String, !text.isEmpty { print(text) }
            case .failure(let error): print("script error: \((error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error)")
            }
            if Job.args[2] == "-" { exit(0) }
            view.takeSnapshot(with: nil) { image, error in
                guard let tiff = image?.tiffRepresentation, let map = NSBitmapImageRep(data: tiff), let png = map.representation(using: .png, properties: [:]) else {
                    print("no picture \(String(describing: error))"); exit(1)
                }
                do { try png.write(to: URL(fileURLWithPath: Job.args[2])) } catch { print("not saved: \(error)"); exit(1) }
                print("saved \(Job.args[2]) \(map.pixelsWide)x\(map.pixelsHigh)")
                exit(0)
            }
        }
    }
}

setvbuf(stdout, nil, _IONBF, 0)
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.setURLSchemeHandler(Files(), forURLScheme: "capiz-demo")
config.userContentController.add(Log(), name: "log")
config.userContentController.addScriptMessageHandler(Keys(), contentWorld: .page, name: "keys")
config.userContentController.addScriptMessageHandler(Mouse(), contentWorld: .page, name: "mouse")
config.userContentController.addScriptMessageHandler(Net(), contentWorld: .page, name: "net")
if Job.isWindow { config.userContentController.addScriptMessageHandler(WindowCommands(), contentWorld: .page, name: "chatWindow") }
config.preferences.tabFocusesLinks = true       // Tab reaches every control, as with "Keyboard navigation" switched on in the Mac's settings
config.preferences.javaScriptCanOpenWindowsAutomatically = false
config.userContentController.addUserScript(WKUserScript(source: """
const say = (kind) => (...a) => window.webkit.messageHandlers.log.postMessage(kind + ': ' + a.map((x) => (x && x.stack) ? x.message + ' ' + x.stack : String(x)).join(' '));
console.error = say('error'); console.warn = say('warn'); console.log = say('log');
window.demoPress = async (...keys) => { for (const key of keys) await window.webkit.messageHandlers.keys.postMessage(key); };
window.demoClick = async (el) => {
  el.scrollIntoView({ block: 'nearest' });
  const { left, top, width, height } = el.getBoundingClientRect();
  const place = [left + width / 2, top + height / 2];
  if (!el.contains(document.elementFromPoint(...place))) throw new Error('something lies over ' + el.outerHTML.slice(0, 80));
  await window.webkit.messageHandlers.mouse.postMessage(place);
};
window.demoNet = () => window.webkit.messageHandlers.net.postMessage('');
addEventListener('error', (e) => say('error')(e.message, e.filename + ':' + e.lineno));
addEventListener('unhandledrejection', (e) => say('rejection')(e.reason));
addEventListener('securitypolicyviolation', (e) => say('csp')(e.violatedDirective, e.blockedURI, e.sourceFile + ':' + e.lineNumber));
if (\(Job.isWindow)) { const bridge = import('\(Job.origin)/demo/window-bridge.mjs'); window.demoAsk = async (body) => (await bridge).ask(body); }
""", injectionTime: .atDocumentStart, forMainFrameOnly: true))
let view = WKWebView(frame: CGRect(origin: .zero, size: Job.size), configuration: config)
let page = Page()
view.navigationDelegate = page
view.uiDelegate = page
view.allowsLinkPreview = false
let watching = Selector(("_setResourceLoadDelegate:"))
guard view.responds(to: watching) else { print("this WebKit doesn't report its loads"); exit(1) }
view.perform(watching, with: watch)
let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
window.contentView = view
// Outside every screen, so nobody sees it; without a window that counts as visible, animation frames and size observers never run.
window.setFrameOrigin(NSPoint(x: -30000, y: -30000))
window.ignoresMouseEvents = true
let occlusion = Selector(("_setWindowOcclusionDetectionEnabled:"))
if view.responds(to: occlusion) { typealias Set = @convention(c) (AnyObject, Selector, Bool) -> Void; unsafeBitCast(view.method(for: occlusion), to: Set.self)(view, occlusion, false) }
window.orderBack(nil)
window.makeFirstResponder(view)
view.load(URLRequest(url: URL(string: Job.origin + Job.document + (Job.hash.isEmpty ? "" : "#" + Job.hash))!))
app.run()
