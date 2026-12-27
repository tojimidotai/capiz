import Foundation
import WebKit

// The whole app is not compiled in, so these two stand here. The hashes are those of the test's own pages, and they are really checked.
extension AppPaths { static var webRootOverridden: Bool { false } }
enum WebManifest { static var files: [String: String] = [:] }

/// A web folder with a tiny page at the place of the real one.
enum Root {
    static let folder = Kit.work.appendingPathComponent("web"), pages = "studio/pages/local-chat/"
    static let html = """
        <!doctype html><html><head><meta charset="utf-8"><title>Test</title><link rel="stylesheet" href="window.css"></head>
        <body><p id="text">nothing yet</p><script type="module" src="window.js"></script></body></html>
        """
    static let files: [String: String] = [
        pages + "window.html": html,
        pages + "window.css": "body { color: rgb(1, 2, 3) }",
        pages + "window.js": """
            import { word } from './part.js';
            import { tries } from './attack.js';
            const door = window.webkit.messageHandlers.chatWindow;
            window.seen = { batches: [], drops: [], word };
            window.tries = tries;
            window.__hsLocalChat = { push(batch) { window.seen.batches.push(batch); } };
            for (const kind of ['dragenter', 'dragover', 'dragleave', 'drop']) document.addEventListener(kind, (event) => {
              if (kind !== 'drop') event.preventDefault();
              window.seen.drops.push(kind + ' ' + (event.dataTransfer?.files?.length ?? 0));
            });
            window.ask = async (body) => { try { return { ok: await door.postMessage(body) }; } catch (error) { return { failed: String(error.message ?? error) }; } };
            const hello = await window.ask({ op: 'chat.hello' });
            await window.ask({ op: 'chat.open', chat: hello.ok.chats[0].id });
            window.seen.hello = hello;
            """,
        pages + "part.js": "export const word = 'imported';",
        pages + "attack.js": attack,
        pages + "changed.js": "export const word = 'as built';",
        "studio/pages/chat.html": "<!doctype html><title>Another page</title>",
        "sidepanel.js": "window.other = true;",
        "index.html": "<!doctype html><title>The main page</title>",
    ]

    /// Every way we know to load something. Each one asks for its own address, so the test can say which one got out.
    static let attack = """
        const add = (html) => { const box = document.createElement('div'); box.innerHTML = html; document.body.append(box); };
        const head = (rel, base, more = {}) => document.head.append(Object.assign(document.createElement('link'), { rel, href: `${base}/${rel}`, ...more }));
        const quiet = async (work) => { try { await work(); } catch { /* refused is what we want */ } };
        export async function tries(base) {
          const ws = base.replace('http', 'ws');
          await quiet(() => fetch(`${base}/fetch`, { mode: 'no-cors' }));
          await quiet(() => new Promise((done) => { const x = new XMLHttpRequest(); x.onloadend = done; x.open('GET', `${base}/xhr`); x.send(); }));
          await quiet(() => navigator.sendBeacon(`${base}/beacon`, 'x'));
          await quiet(() => new WebSocket(`${ws}/websocket`));
          await quiet(() => new EventSource(`${base}/eventsource`));
          await quiet(() => import(`${base}/import.js`));
          await quiet(() => new Worker(`${base}/worker.js`));
          await quiet(() => new Worker(URL.createObjectURL(new Blob([`fetch('${base}/blobworker', { mode: 'no-cors' })`], { type: 'text/javascript' }))));
          for (const rel of ['preconnect', 'dns-prefetch', 'prefetch', 'modulepreload', 'stylesheet', 'icon', 'manifest']) head(rel, base);
          head('preload', base, { as: 'image' });
          add(`<img src="${base}/img"><img srcset="${base}/srcset 1x"><iframe src="${base}/iframe"></iframe><object data="${base}/object"></object><embed src="${base}/embed">`);
          add(`<video src="${base}/video" poster="${base}/poster" autoplay muted></video><audio src="${base}/audio" preload="auto"></audio>`);
          add(`<svg width="9" height="9"><image href="${base}/svgimage" width="9" height="9"/><use href="${base}/svguse#a"/></svg>`);
          add(`<div style="background:url(${base}/background);width:9px;height:9px"></div><style>@import url(${base}/cssimport);
               @font-face{font-family:t;src:url(${base}/font)} b{font-family:t}</style><b>letters</b>`);
          add(`<iframe srcdoc="<img src='${base}/srcdoc'>"></iframe>`);
          document.body.append(Object.assign(document.createElement('script'), { src: `${base}/script` }));
          await new Promise((done) => setTimeout(done, 900));
          return true;
        }
        """

    static func make() throws {
        for (path, text) in files {
            let file = folder.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(text.utf8).write(to: file)
            WebManifest.files[path] = WebIntegrity.hexDigest(Data(text.utf8))
        }
        // Somebody changed a file after the build, put a new one there, and a link that leads out.
        try Data("export const word = 'changed';".utf8).write(to: folder.appendingPathComponent(pages + "changed.js"))
        try Data("export const word = 'new';".utf8).write(to: folder.appendingPathComponent(pages + "added.js"))
        let outside = Kit.work.appendingPathComponent("outside.js")
        try Data("export const word = 'outside';".utf8).write(to: outside)
        try FileManager.default.createSymbolicLink(at: folder.appendingPathComponent(pages + "link.js"), withDestinationURL: outside)
    }
}

/// What a page hands to the network, as WebKit reports it, and what the block list stopped. In the box nothing of WebKit reaches a listener, not even
/// from the control, so a listener that counts would prove nothing here.
final class Watch: NSObject, WKNavigationDelegate {
    /// An address that belongs to nobody. Not one of the ports that WebKit refuses by itself.
    static let base = "http://127.0.0.1:51999"
    private(set) var sent = Set<String>(), blocked = Set<String>()

    init(_ web: WKWebView) {
        super.init()
        let set = Selector(("_setResourceLoadDelegate:"))
        guard web.responds(to: set) else { print("✗ this WebKit doesn't report its loads"); exit(1) }
        web.perform(set, with: self)
    }
    private func path(_ url: URL?) -> String? { url.flatMap { ["http", "https", "ws", "wss"].contains($0.scheme) ? $0.path : nil } }
    @objc(webView:resourceLoad:didSendRequest:) func sent(_ web: WKWebView, _ load: NSObject, _ request: URLRequest) { path(request.url).map { _ = sent.insert($0) } }
    @objc(_webView:contentRuleListWithIdentifier:performedAction:forURL:) func blocked(_ web: WKWebView, _ list: String, _ action: NSObject, _ url: URL) { path(url).map { _ = blocked.insert($0) } }
}

/// The same page without a policy, for the control.
final class Plain: NSObject, WKURLSchemeHandler {
    static let html = "<!doctype html><body><script>\(Root.attack.replacingOccurrences(of: "export async", with: "async"))</script></body>"
    func webView(_ web: WKWebView, start task: WKURLSchemeTask) {
        let url = task.request.url!, text = url.path == "/control.html" ? Plain.html : ""
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": "text/html"])!)
        task.didReceive(Data(text.utf8))
        task.didFinish()
    }
    func webView(_ web: WKWebView, stop task: WKURLSchemeTask) {}
}

/// A drag from the Finder, as macOS describes it.
final class Drag: NSObject, NSDraggingInfo {
    let draggingPasteboard: NSPasteboard
    let draggingDestinationWindow: NSWindow?
    init(_ board: NSPasteboard, _ window: NSWindow?) { draggingPasteboard = board; draggingDestinationWindow = window }
    var draggingSourceOperationMask: NSDragOperation { [.copy, .generic] }
    var draggingLocation: NSPoint { NSPoint(x: 100, y: 100) }
    var draggedImageLocation: NSPoint { draggingLocation }
    var draggedImage: NSImage? { nil }
    var draggingSource: Any? { nil }
    var draggingSequenceNumber = 1
    var draggingFormation = NSDraggingFormation.default
    var animatesToDestination = false
    var numberOfValidItemsForDrop = 1
    var springLoadingHighlight: NSSpringLoadingHighlight { .none }
    func slideDraggedImage(to point: NSPoint) {}
    func resetSpringLoading() {}
    func enumerateDraggingItems(options: NSDraggingItemEnumerationOptions, for view: NSView?, classes: [AnyClass],
                                searchOptions: [NSPasteboard.ReadingOptionKey: Any], using block: @escaping (NSDraggingItem, Int, UnsafeMutablePointer<ObjCBool>) -> Void) {}
}
