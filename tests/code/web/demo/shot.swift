// Pictures of the Code page outside the app: an offscreen web view with its own scheme, so the real modules load the way they
// do in Capiz (a file:// page may not import modules). Serves <repo>/Capiz/Web as /web/ and this folder as /demo/. No network.
// shot <repo> <out.png or -> <width> <height> <hash or -> [javascript]   the script may use await and return a value (printed)
import AppKit
import WebKit

enum Job {
    static let args = CommandLine.arguments
    static let repo = URL(fileURLWithPath: args[1], isDirectory: true)
    static let size = CGSize(width: Double(args[3]) ?? 992, height: Double(args[4]) ?? 768)
    static let hash = args[5] == "-" ? "" : "#" + args[5]
    static let script = args.count > 6 ? args[6] : ""
}
guard Job.args.count >= 6 else { print("shot repo out.png width height hash [javascript]"); exit(2) }

final class Files: NSObject, WKURLSchemeHandler {
    let types = ["html": "text/html", "mjs": "text/javascript", "js": "text/javascript", "css": "text/css", "json": "application/json",
                 "svg": "image/svg+xml", "png": "image/png", "woff2": "font/woff2"]
    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        let url = task.request.url!
        let parts = url.path.split(separator: "/").map(String.init)
        let roots = ["web": "Capiz/Web", "demo": "tests/code/web/demo", "tests": "tests/code/web"]
        guard let root = parts.first.flatMap({ roots[$0] }), !parts.contains(".."),
              let data = try? Data(contentsOf: Job.repo.appendingPathComponent(root).appendingPathComponent(parts.dropFirst().joined(separator: "/"))) else {
            print("missing \(url.path)")
            task.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: [:])!)
            task.didFinish()
            return
        }
        // The same policy as Capiz: scripts and styles only from files, inline style attributes allowed.
        let head = ["Content-Type": (types[url.pathExtension] ?? "application/octet-stream") + "; charset=utf-8", "Cache-Control": "no-store",
                    "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; frame-src 'none'; object-src 'none'"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: head)!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {}
}

final class Log: NSObject, WKScriptMessageHandler {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { print(m.body) }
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

final class Page: NSObject, WKNavigationDelegate {
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation!) {
        let body = Job.script.isEmpty ? "return null" : (Job.script.contains("return") ? Job.script : "return (\(Job.script))")
        let code = """
        await document.fonts.ready;
        for (let i = 0; i < 100 && !window.demoReady; i += 1) await new Promise((r) => setTimeout(r, 50));
        if (!window.demoReady) return 'The page did not get ready.';
        await new Promise((r) => setTimeout(r, 250));
        const result = await (async () => { \(body) })();
        await new Promise((r) => setTimeout(r, 450));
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
config.preferences.tabFocusesLinks = true       // Tab reaches every control, as with "Keyboard navigation" switched on in the Mac's settings
config.userContentController.addUserScript(WKUserScript(source: """
const say = (kind) => (...a) => window.webkit.messageHandlers.log.postMessage(kind + ': ' + a.map((x) => (x && x.stack) ? x.message + ' ' + x.stack : String(x)).join(' '));
console.error = say('error'); console.warn = say('warn'); console.log = say('log');
window.demoPress = async (...keys) => { for (const key of keys) await window.webkit.messageHandlers.keys.postMessage(key); };
addEventListener('error', (e) => say('error')(e.message, e.filename + ':' + e.lineno));
addEventListener('unhandledrejection', (e) => say('rejection')(e.reason));
addEventListener('securitypolicyviolation', (e) => say('csp')(e.violatedDirective, e.blockedURI, e.sourceFile + ':' + e.lineNumber));
""", injectionTime: .atDocumentStart, forMainFrameOnly: true))
let view = WKWebView(frame: CGRect(origin: .zero, size: Job.size), configuration: config)
let page = Page()
view.navigationDelegate = page
let window = NSWindow(contentRect: view.frame, styleMask: .borderless, backing: .buffered, defer: false)
window.contentView = view
// Outside every screen, so nobody sees it; without a window that counts as visible, animation frames and size observers never run.
window.setFrameOrigin(NSPoint(x: -30000, y: -30000))
window.ignoresMouseEvents = true
let occlusion = Selector(("_setWindowOcclusionDetectionEnabled:"))
if view.responds(to: occlusion) { typealias Set = @convention(c) (AnyObject, Selector, Bool) -> Void; unsafeBitCast(view.method(for: occlusion), to: Set.self)(view, occlusion, false) }
window.orderBack(nil)
window.makeFirstResponder(view)
view.load(URLRequest(url: URL(string: "capiz-demo://app/demo/index.html" + Job.hash)!))
DispatchQueue.main.asyncAfter(deadline: .now() + 25) { print("timeout"); exit(3) }
app.run()
