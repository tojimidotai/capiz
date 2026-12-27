import AppKit
import WebKit

// The preview itself: what a page may reach, where it lies, pointing, questions, servers. Real web views, no window on screen.

private let canary = "canary-7f3a"

/// A window like Capiz's, far away from the screen, with a main web view and the preview above it.
@MainActor final class Bench {
    let window = NSWindow(contentRect: CGRect(x: -4_000, y: -4_000, width: 1_200, height: 800), styleMask: [.titled], backing: .buffered, defer: false)
    let main = WKWebView(frame: .zero, configuration: WKWebViewConfiguration.quiet)
    let preview: CodePreview
    var states: [CodePreviewState] = [], points: [CodePoint] = []
    var web: WKWebView? { box?.subviews.compactMap { $0 as? WKWebView }.first }
    var box: CodePreviewBox? { main.superview?.subviews.compactMap { $0 as? CodePreviewBox }.first }

    init(never: [URL] = []) {
        preview = CodePreview(never: never)
        window.isReleasedWhenClosed = false
        main.frame = window.contentView!.bounds
        main.autoresizingMask = [.width, .height]
        window.contentView!.addSubview(main)
        preview.host = main
        preview.onChange = { [unowned self] in states.append($0) }
        preview.onPoint = { [unowned self] in points.append($0) }
        preview.place(CGRect(x: 700, y: 100, width: 450, height: 600), radius: 8, visible: true)
    }
    func open(_ place: Place, _ path: String) async -> Bool {
        preview.open(place.project, path: path)
        guard preview.state.state == .opening else { return false }
        return await settled()
    }
    /// Open and loaded to the end, or failed.
    func settled() async -> Bool {
        _ = await wait { preview.state.state != .opening }
        guard preview.state.state == .open else { return false }
        return await wait { web?.isLoading == false }
    }
    func click(_ x: Double, _ y: Double, _ types: [NSEvent.EventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp]) {
        guard let web else { return }
        let point = web.convert(CGPoint(x: x * web.pageZoom, y: y * web.pageZoom), to: nil)
        for type in types {
            let event = NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                           windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!
            switch type {
            case .leftMouseDown: web.mouseDown(with: event)
            case .leftMouseUp: web.mouseUp(with: event)
            default: web.mouseMoved(with: event)
            }
        }
    }
}

extension WKWebViewConfiguration {
    static var quiet: WKWebViewConfiguration {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        return config
    }
}

@MainActor func webTests() async {
    await timed("reach", reach)
    await timed("leaving", leaving)
    await timed("questions", questions)
    await timed("keyboard", keyboard)
    await timed("pointing", pointing)
    await timed("lying", lying)
    await timed("media", media)
    await timed("stopping", stopping)
    await timed("servers", servers)
    rules()
}

/// Reads a JSON object that a script gives back as text.
private func object(_ value: Any?) -> [String: Any] {
    (try? JSONSerialization.jsonObject(with: Data((value as? String ?? "").utf8))) as? [String: Any] ?? ["failed": value ?? "nothing"]
}

/// A hostile page: nothing outside of the project, nothing of Capiz.
@MainActor private func reach() async {
    let outside = Place("outside", ["secret.txt": canary])
    let shop = Place("shop", [
        "index.html": "<!doctype html><meta charset=utf-8><title>Shop</title><link rel=stylesheet href=style.css><h1 id=t>Hello</h1><script type=module src=js/app.mjs></script>",
        "style.css": "h1{color:rgb(1,2,3)}", "js/app.mjs": "import {word} from './word.mjs'; document.title = word;", "js/word.mjs": "export const word = 'Shop open';",
        "data.json": "{\"a\": 1}", ".env": canary, ".git/config": canary, "capiz/code/omlx.key": canary, "about/index.html": "<title>About</title><a href=../data.json>x</a>",
        "a b/ü#1.html": "<title>Odd name</title>",
    ])
    shop.link("out.txt", to: outside.url.appendingPathComponent("secret.txt").path)
    shop.link("outdir", to: outside.url.path)
    shop.link("env.txt", to: ".env")
    shop.link("key.txt", to: "capiz/code/omlx.key")
    shop.link("same.json", to: "data.json")
    mkfifo(shop.url.appendingPathComponent("pipe.txt").path, 0o600)
    let bench = Bench(never: [shop.url.appendingPathComponent("capiz")])
    check(await bench.open(shop, "index.html"), "the page opens: \(bench.preview.state)")
    check(await wait { bench.preview.state.title == "Shop open" }, "modules load and the title follows: \(bench.preview.state.title ?? "-")")
    check(bench.states.first?.state == .opening && bench.states.last?.path == "index.html", "states: \(bench.states)")
    guard let web = bench.web else { return check(false, "no web view") }
    let tries = """
    const root = location.origin, out = {};
    const get = async (name, url) => { try { const r = await fetch(url); out[name] = r.status + ' ' + (await r.text()).slice(0, 40); } catch (e) { out[name] = 'x'; } };
    await get('own', 'data.json'); await get('own link', 'same.json'); await get('own absolute', '/data.json?x=1#y');
    await get('up', '../outside/secret.txt'); await get('up coded', root + '/%2e%2e/outside/secret.txt'); await get('up slash', root + '/..%2foutside%2fsecret.txt');
    await get('whole path', root + '/\(outside.url.path)/secret.txt'); await get('nul', root + '/data.json%00.txt');
    await get('link', 'out.txt'); await get('link folder', 'outdir/secret.txt'); await get('env', '.env'); await get('env link', 'env.txt'); await get('git', '.git/config');
    await get('key', 'capiz/code/omlx.key'); await get('key case', 'CAPIZ/Code/OMLX.key'); await get('key link', 'key.txt'); await get('pipe', 'pipe.txt');
    await get('file', 'file://\(outside.url.path.replacingOccurrences(of: " ", with: "%20"))/secret.txt'); await get('app', 'hermes-studio://app/sidepanel.html');
    await get('other id', 'capiz-preview://other/data.json'); await get('none', 'nothing.txt');
    try { const r = await fetch('data.json', { method: 'POST', body: 'x' }); out.post = String(r.status); } catch (e) { out.post = 'x'; }
    out.bridge = [typeof window.webkit, typeof window.__hsCode, typeof window.HSNative, typeof window.capizPoint].join();
    localStorage.setItem('a', '1'); out.storage = localStorage.getItem('a');
    out.style = getComputedStyle(document.getElementById('t')).color;
    return JSON.stringify(out);
    """
    let got = object(await run(web, tries))
    let own = ["own", "own link", "own absolute"], simple = ["post": "405", "bridge": "undefined,undefined,undefined,undefined", "storage": "1", "style": "rgb(1, 2, 3)"]
    for (name, value) in got {
        let text = value as? String ?? ""
        if own.contains(name) { check(text == "200 {\"a\": 1}", "\(name): \(text)") }
        else if let wanted = simple[name] { check(text == wanted, "\(name): \(text)") }
        else { check(text == "x" || text == "404 This file is not in the project.", "a page got at \(name): \(text)") }
    }
    check(got.count == 25, "\(got.count) tries came back: \(got)")

    // What a page kept is still there after "Reload" and on another page of the project, and no other project sees it.
    bench.preview.reload()
    _ = await wait { web.isLoading }
    check(await wait { !web.isLoading }, "reload")
    check(await run(web, "return localStorage.getItem('a')") as? String == "1", "localStorage is kept")
    check(await bench.open(shop, "a b/ü#1.html") && bench.preview.state.path == "a b/ü#1.html", "odd names: \(bench.preview.state)")
    check(await wait { bench.preview.state.title == "Odd name" }, "its title: \(bench.preview.state)")
    if let web = bench.web { check(await run(web, "return localStorage.getItem('a')") as? String == "1", "also on another page") }
    let other = Place("other", ["index.html": "<title>Other</title>"])
    check(await bench.open(other, "index.html"), "another project")
    if let web = bench.web { check(await run(web, "return localStorage.getItem('a')") is NSNull, "another project sees nothing of it") }

    // A folder as an address goes to the page in it, and its own links are right.
    check(await bench.open(shop, "index.html"), "back again")
    _ = await run(bench.web!, "location.href = 'about'")
    check(await wait { bench.preview.state.title == "About" }, "a folder: \(bench.preview.state)")
    check(bench.preview.state.path == "about/index.html", "its path: \(bench.preview.state.path ?? "-")")
    check(await run(bench.web!, "return document.links[0].href.endsWith('/data.json') && !document.links[0].href.includes('about')") as? Bool == true, "its links")

    // A built page that asks for "/assets/…"
    let built = Place("built", ["dist/index.html": "<title>Built</title><script src=/assets/a.js></script>", "dist/assets/a.js": "document.title = 'Built and running'"])
    check(await bench.open(built, "dist/index.html"), "a built page")
    check(await wait { bench.preview.state.title == "Built and running" }, "its files: \(bench.preview.state)")

    // What can't be opened
    for path in ["nothing.html", ".env", "out.txt", "about", "capiz/code/omlx.key"] {
        bench.preview.open(shop.project, path: path)
        check(bench.preview.state.state == .failed && bench.preview.state.error == .not_now, "\(path): \(bench.preview.state)")
        check(bench.box?.isHidden != false, "nothing is shown for \(path)")
    }
    bench.preview.open(CodeProject(id: "gone", name: "gone", place: "", path: shop.url.path + "-gone"), path: "index.html")
    check(bench.preview.state.error == .folder_gone, "no folder: \(bench.preview.state)")
    bench.preview.close()
    check(bench.preview.state == CodePreviewState() && bench.box == nil, "closed: \(bench.preview.state)")
}

/// No way to another page in this view; the browser only after a real click, once for each.
@MainActor private func leaving() async {
    let place = Place("leaving", [
        "index.html": """
        <!doctype html><title>Links</title><style>*{margin:0}a,button{display:block;height:40px;width:300px}</style>
        <a id=web href="https://example.com/a">Web</a><a id=new href="https://example.com/b" target=_blank>New</a>
        <a id=own href="two.html" target=_blank>Own</a><button id=open onclick="window.open('https://example.com/c')">Open</button>
        <a id=load href="data:text/plain,x" download="x.txt">Load</a>
        """, "two.html": "<title>Two</title>"])
    let bench = Bench()
    check(await bench.open(place, "index.html"), "links page")
    let web = bench.web!
    ExternalOpener.opened = []
    for script in ["document.getElementById('web').click()", "document.getElementById('new').click()", "open('https://example.com/x')", "location.href = 'https://example.com/y'",
                   "location.href = 'hermes-studio://app/sidepanel.html'", "location.href = 'file:///etc/hosts'", "location.href = 'http://localhost:4999/'", "location.href = 'mailto:a@example.com'",
                   "location.href = 'tel:123'", "document.getElementById('load').click()", "location.href = URL.createObjectURL(new Blob(['<title>Blob</title>'], {type: 'text/html'}))"] {
        _ = await run(web, script)
        _ = await wait(0.25) { bench.preview.state.title != "Links" }
        check(bench.preview.state.state == .open && bench.preview.state.title == "Links" && ExternalOpener.opened.isEmpty, "by script: \(script): \(bench.preview.state) \(ExternalOpener.opened)")
    }
    for (y, wanted) in [(20.0, "https://example.com/a"), (60, "https://example.com/b"), (140, "https://example.com/c")] {
        ExternalOpener.opened = []
        bench.click(20, y)
        check(await wait(3) { ExternalOpener.opened == [wanted] }, "a click at \(y): \(ExternalOpener.opened)")
        _ = await run(web, "document.getElementById('web').click()")
        check(ExternalOpener.opened.count == 1, "one click, one page: \(ExternalOpener.opened)")
    }
    check(bench.preview.state.title == "Links", "the page is still there")
    ExternalOpener.opened = []
    bench.click(20, 100)
    check(await wait(3) { bench.preview.state.path == "two.html" && bench.preview.state.title == "Two" }, "an own page that wants a new window: \(bench.preview.state)")
    check(ExternalOpener.opened.isEmpty, "stays inside")
    check(!SecurityLog.lines.contains { $0.contains("example") || $0.contains("leaving") }, "the log has no addresses: \(SecurityLog.lines)")
    bench.preview.close()
}

/// alert, confirm and prompt stay inside the rectangle, and an unanswered one never stops anything.
@MainActor private func questions() async {
    let place = Place("asks", ["index.html": "<title>Asks</title>", "bubble.html": "<title>Bubble</title><input id=i required><script>i.addEventListener('invalid', (e) => { document.title = `kept back: ${e.defaultPrevented}`; }); setTimeout(() => { i.setCustomValidity('Call 555-0100'); i.reportValidity(); }, 100)</script>"])
    let bench = Bench()
    check(await bench.open(place, "index.html"), "asks")
    let web = bench.web!
    func buttons(_ view: NSView) -> [NSButton] { view.subviews.flatMap { ($0 as? NSButton).map { [$0] } ?? buttons($0) } }
    func press(_ title: String) async { _ = await wait { buttons(bench.box!).contains { $0.title == title } }; buttons(bench.box!).first { $0.title == title }?.performClick(nil) }
    func answer(_ script: String, _ title: String) async -> Any? {
        async let value = run(web, script)
        await press(title)
        return await value
    }
    check(await answer("alert('Hello'); return 1", "OK") as? Int == 1, "alert")
    check(await answer("return confirm('Delete?')", "OK") as? Bool == true, "confirm, yes")
    check(await answer("return confirm('Delete?')", "Cancel") as? Bool == false, "confirm, no")
    check(await answer("return prompt('Name?', 'Ana')", "OK") as? String == "Ana", "prompt")
    check(await answer("return prompt('Name?', 'Ana')", "Cancel") is NSNull, "prompt, no")
    check(buttons(bench.box!).isEmpty && bench.window.sheets.isEmpty, "nothing is left")
    // A bubble of the Mac's own can lie outside of the rectangle
    check(await bench.open(place, "bubble.html"), "a page with a bubble")
    check(await wait { bench.preview.state.title == "kept back: true" }, "nobody has clicked, so it does not come: \(bench.preview.state.title ?? "-")")
    check(await bench.open(place, "index.html"), "asks again")
    // Reload and close while a question is open
    _ = await run(bench.web!, "setTimeout(() => { for (;;) alert('again and again') }, 200)")
    check(await wait { !buttons(bench.box!).isEmpty }, "a page that keeps asking")
    bench.preview.open(place.project, path: "index.html")
    check(await bench.settled(), "opens again out of it: \(bench.preview.state)")
    _ = await run(bench.web!, "setTimeout(() => { for (;;) {} }, 200)")
    let stuck = (bench.web!.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value ?? 0
    try? await Task.sleep(nanoseconds: 400_000_000)
    bench.preview.reload()
    check(await wait(5) { bench.preview.state.state == .opening }, "a page in a loop is noticed")
    check(await bench.settled(), "and loads again: \(bench.preview.state)")
    check(await wait(8) { kill(stuck, 0) != 0 }, "the page in the loop does not go on")
    _ = await run(bench.web!, "setTimeout(() => confirm('x'), 200)")
    _ = await wait { !buttons(bench.box!).isEmpty }
    bench.preview.close()
    check(bench.preview.state.state == .closed, "closes out of it")
}

/// The person types in Capiz: the page can't take the keyboard. Nothing here may depend on a window that is in front.
@MainActor private func keyboard() async {
    let place = Place("keys", ["index.html": "<title>Keys</title><style>*{margin:0}input{display:block;width:300px;height:50px}</style><input id=i autofocus><script>keys='';addEventListener('keydown',e=>keys+=e.key);setInterval(()=>{window.focus();i.blur();i.focus()},20)</script>"])
    let bench = Bench()
    bench.main.loadHTMLString("<textarea style='width:300px;height:80px'></textarea><script>onload=()=>document.querySelector('textarea').focus()</script>", baseURL: nil)
    _ = await wait { bench.main.isLoading }
    _ = await wait { !bench.main.isLoading }
    bench.preview.place(CGRect(x: 700, y: 100, width: 450, height: 600), radius: 8, visible: true)       // Capiz's page says it again
    bench.window.makeFirstResponder(bench.main)
    check(await bench.open(place, "index.html"), "keys")
    let web = bench.web!
    func holder() -> String { bench.window.firstResponder === bench.main ? "Capiz" : bench.box!.hasKeys ? "page" : "\(String(describing: bench.window.firstResponder))" }
    func pause() async { try? await Task.sleep(nanoseconds: 200_000_000) }
    // AppKit gives clicks only to a window in front, and this one never is. So here is what it does there: the view gets the keyboard, then the click.
    let front = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseUp]) { event in
        guard event.window === bench.window, let hit = bench.window.contentView?.superview?.hitTest(event.locationInWindow) else { return event }
        if event.type == .leftMouseUp { hit.mouseUp(with: event); return nil }
        if hit.acceptsFirstResponder { bench.window.makeFirstResponder(hit) }
        hit.mouseDown(with: event)
        return nil
    }
    defer { front.map(NSEvent.removeMonitor) }
    func post(_ event: NSEvent) async { NSApp.postEvent(event, atStart: false); await pause() }
    /// Not through the app: that has no window in front, so it would drop them.
    func type(_ text: String, _ code: UInt16) async { bench.window.sendEvent(key(text, code)); await pause() }
    func mouse(_ view: NSView, _ type: NSEvent.EventType) -> NSEvent {
        NSEvent.mouseEvent(with: type, location: view.convert(CGPoint(x: 100, y: 30), to: nil), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                           windowNumber: bench.window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!
    }
    func key(_ text: String, _ code: UInt16) -> NSEvent {
        NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: bench.window.windowNumber,
                         context: nil, characters: text, charactersIgnoringModifiers: text, isARepeat: false, keyCode: code)!
    }
    await pause()
    check(holder() == "Capiz", "a page that asks for the keyboard all the time: \(holder())")
    bench.window.makeFirstResponder(web)                    // as WebKit does it where it has no switch for this
    await pause()
    check(holder() == "Capiz", "refused, and Capiz still has it: \(holder())")
    await post(mouse(bench.main, .leftMouseDown))
    bench.window.makeFirstResponder(web)
    await pause()
    check(holder() == "Capiz", "while the mouse is down in Capiz: \(holder())")
    await post(mouse(bench.main, .leftMouseUp))
    _ = await run(web, "setTimeout(() => prompt('Key?'), 50)")
    check(await wait { bench.box!.asks }, "a question")
    check(holder() == "Capiz", "a question does not take it: \(holder())")
    await type("\r", 36)
    await type("\u{1B}", 53)
    check(bench.box!.asks, "Return and Escape in Capiz do not answer the page")
    let typed = await run(bench.main, "return document.querySelector('textarea').value") as? String
    check(typed == "\n", "Return went to Capiz: \(typed ?? "nil")")
    bench.box!.dismiss()
    check(holder() == "Capiz", "after the question: \(holder())")
    // With a click the page gets it, and only then
    await post(mouse(web, .leftMouseDown))
    await post(mouse(web, .leftMouseUp))
    check(holder() == "page", "after a click in the page: \(holder())")
    await type("x", 7)
    let keys = await run(web, "return keys") as? String
    check(keys == "x", "the page gets this key, and got none before: \(keys ?? "nil")")
    _ = await run(web, "setTimeout(() => prompt('Key?'), 50)")
    check(await wait { bench.box!.asks }, "a question to a person in the page")
    check((bench.window.firstResponder as? NSTextView)?.isDescendant(of: bench.box!) == true, "its field is ready to type")
    bench.box!.dismiss()
    check(bench.window.firstResponder === web, "back in the page: \(holder())")
    await post(mouse(bench.main, .leftMouseDown))
    await post(mouse(bench.main, .leftMouseUp))
    check(holder() == "Capiz", "a click in Capiz takes it back: \(holder())")
    // Pointing borrows it, for Escape
    bench.preview.set(size: nil, point: true)
    check(holder() == "page", "pointing: \(holder())")
    bench.preview.set(size: nil, point: false)
    check(holder() == "Capiz", "after pointing: \(holder())")
    bench.preview.close()
}

@MainActor private func pointing() async {
    let place = Place("point", ["index.html": """
        <!doctype html><title>Point</title><style>*{margin:0}div,button{display:block;height:50px;width:300px}</style>
        <div class="row one">First</div><div class="row two">Second   part\n of it</div><button id=menu disabled>Open menu</button><div><img alt="A cat" width=100 height=50></div>
        <form style="height:50px;display:block"><input name=id style="width:0;height:0;border:0;padding:0"><input name=getAttribute type=hidden>In a form</form>
        <div id="d">\(String(repeating: "long ", count: 100))</div>
        <script>window.clicks = 0; addEventListener('click', () => { window.clicks += 1; }); document.querySelector('#menu').onclick = () => { document.title = 'clicked'; };</script>
        """])
    let bench = Bench()
    check(await bench.open(place, "index.html"), "point page")
    func point(_ y: Double) async -> CodePoint? {
        bench.points = []
        bench.preview.set(size: nil, point: true)
        check(bench.preview.state.point, "pointing is on")
        try? await Task.sleep(nanoseconds: 120_000_000)
        bench.click(20, y)
        return await wait(3, { !bench.points.isEmpty }) ? bench.points[0] : nil
    }
    let second = await point(75)
    check(second?.tag == "div" && second?.text == "Second part of it" && second?.rect == [0, 50, 300, 50], "a part: \(String(describing: second))")
    check(second?.selector == "div.row.two:nth-of-type(2)", "its selector: \(second?.selector ?? "-")")
    check(!bench.preview.state.point, "one part, then it is over")
    let menu = await point(125)
    check(menu?.selector == "#menu" && menu?.text == "Open menu", "a button that is off: \(String(describing: menu))")
    check(await point(175)?.text == "A cat", "a picture")
    check(await point(225)?.tag == "form", "a form with misleading names")
    check(await point(275).map { (190...200).contains($0.text.count) } == true, "long text is cut")
    check(await run(bench.web!, "return [window.clicks, document.title, document.documentElement.children.length].join()") as? String == "0,Point,2", "the page noticed nothing and is as before")
    // A page can't click for the person, and Escape ends it.
    bench.points = []
    bench.preview.set(size: nil, point: true)
    try? await Task.sleep(nanoseconds: 120_000_000)
    _ = await run(bench.web!, "for (const el of document.elementsFromPoint(20, 20)) el.click()")
    check(bench.points.isEmpty && bench.preview.state.point, "clicks by script don't count")
    bench.preview.set(size: nil, point: false)
    check(!bench.preview.state.point, "off again")
    check(await wait(2) { bench.points.isEmpty }, "without an answer")
    check(await run(bench.web!, "return document.documentElement.children.length") as? Int == 2, "the cover is gone")
    // An open dialog
    _ = await run(bench.web!, "const d = document.createElement('dialog'); d.style.cssText = 'margin:0;width:300px;height:100px;padding:0;border:0'; d.innerHTML = '<p style=\"height:100px\">In the dialog</p>'; document.body.append(d); d.showModal()")
    check(await point(50)?.text == "In the dialog", "a part of an open dialog")
    // What a page could answer instead is looked at again.
    check(CodePreview.point(["tag": "b", "selector": "b", "text": "a\u{202E}b\nc", "rect": [0, 0, 1, 1]])?.text == "a b c", "invisible characters")
    check(CodePreview.point(["tag": "b", "selector": "b", "text": 5, "rect": [0, 0, 1, 1]]) == nil && CodePreview.point(NSNull()) == nil, "wrong answers")
    bench.preview.close()
}

/// The rectangle: over the page's empty element, never outside of the window, away when it should be.
@MainActor private func lying() async {
    let place = Place("lying", ["index.html": "<!doctype html><title>Lying</title><p>x"])
    let bench = Bench()
    check(await bench.open(place, "index.html"), "lying")
    let content = bench.window.contentView!
    check(bench.box?.frame == CGRect(x: 700, y: content.bounds.height - 700, width: 450, height: 600) && bench.box?.isHidden == false, "its place: \(bench.box?.frame ?? .zero)")
    check(await run(bench.web!, "return innerWidth") as? Int == 750, "a Mac page in a narrow panel")
    check(abs((bench.web?.pageZoom ?? 0) - 0.6) < 0.001 && bench.web?.layer?.cornerRadius == 8, "smaller, with round corners")
    bench.preview.set(size: .phone, point: nil)
    check(bench.web?.frame == CGRect(x: 30, y: 0, width: 390, height: 600) && bench.preview.state.size == .phone, "a phone: \(bench.web?.frame ?? .zero)")
    check(await wait { bench.web?.pageZoom == 1 }, "in its real size")
    check(await run(bench.web!, "return innerWidth") as? Int == 390, "390 points wide")
    check(bench.box?.hitTest(CGPoint(x: 710, y: content.bounds.height - 200)) == nil, "beside the phone a click goes to Capiz's page")
    bench.preview.place(CGRect(x: 700, y: 100, width: 300, height: 600), radius: 0, visible: true)
    check(await run(bench.web!, "return innerWidth") as? Int == 390, "still 390 in a narrow place")
    // The window gets larger: the right and the lower side stay where they are until the page reports again.
    bench.preview.place(CGRect(x: 700, y: 100, width: 450, height: 600), radius: 0, visible: true)
    bench.window.setContentSize(CGSize(width: 1_300, height: 900))
    check(bench.box?.frame.maxX == 1_250 && bench.box?.frame.minY == 100 && bench.box?.frame.height == 700, "a larger window: \(bench.box?.frame ?? .zero)")
    bench.preview.place(CGRect(x: 1_000, y: -50, width: 5_000, height: 5_000), radius: 0, visible: true)
    check(bench.box?.frame == bench.main.frame.intersection(CGRect(x: 1_000, y: -9_000, width: 9_000, height: 99_000)), "never outside: \(bench.box?.frame ?? .zero)")
    bench.preview.place(.zero, radius: 0, visible: false)
    check(bench.box?.isHidden == true, "hidden")
    bench.preview.place(CGRect(x: 700, y: 100, width: 450, height: 600), radius: 0, visible: true)
    (bench.web as? CodePreviewWeb)?.takeKeys()
    check(bench.box?.hasKeys == true, "the page has the keyboard")
    // Capiz's own page loads again, or crashed: nobody has said where the preview belongs.
    bench.main.loadHTMLString("<p>again", baseURL: nil)
    check(await wait { bench.box?.isHidden == true }, "hidden while Capiz's page loads")
    check(bench.window.firstResponder === bench.main, "and keys go to Capiz")
    bench.preview.close()
}

/// Sound and film ask for parts of a file.
@MainActor private func media() async {
    var sound = Data("RIFF".utf8)
    func number(_ n: UInt32, _ bytes: Int) { withUnsafeBytes(of: n.littleEndian) { sound.append(contentsOf: $0.prefix(bytes)) } }
    let samples = 8_000 * 300
    number(UInt32(36 + samples), 4); sound.append(Data("WAVEfmt ".utf8)); number(16, 4); number(1, 2); number(1, 2); number(8_000, 4); number(8_000, 4); number(1, 2); number(8, 2)
    sound.append(Data("data".utf8)); number(UInt32(samples), 4); sound.append(Data(repeating: 128, count: samples))
    let place = Place("media", ["index.html": "<title>Media</title><audio id=a src=five.wav preload=metadata>"])
    place.write("five.wav", sound)
    let bench = Bench()
    check(await bench.open(place, "index.html"), "media")
    let script = """
    const a = document.getElementById('a');
    if (!(a.duration > 0)) await new Promise((r) => { a.onloadedmetadata = r; a.onerror = r; setTimeout(r, 5000); });
    a.currentTime = 200;
    await new Promise((r) => { a.onseeked = r; setTimeout(r, 5000); });
    const part = async (range) => { const r = await fetch('five.wav', { headers: { Range: range } }); return [r.status, (await r.arrayBuffer()).byteLength, r.headers.get('content-range')].join(' '); };
    return JSON.stringify({ duration: a.duration, at: a.currentTime, first: await part('bytes=0-3'), last: await part('bytes=-10'), rest: await part('bytes=2400000-'), over: await part('bytes=9999999-'), all: (await (await fetch('five.wav')).arrayBuffer()).byteLength });
    """
    let got = object(await run(bench.web!, script)), size = sound.count
    check(got["duration"] as? Double == 300 && got["at"] as? Double == 200, "a sound of five minutes, set to 200 seconds: \(got)")
    check(got["first"] as? String == "206 4 bytes 0-3/\(size)" && got["last"] as? String == "206 10 bytes \(size - 10)-\(size - 1)/\(size)", "parts: \(got)")
    check(got["rest"] as? String == "206 44 bytes 2400000-\(size - 1)/\(size)" && got["over"] as? String == "416 0 bytes */\(size)" && got["all"] as? Int == size, "rest, too far, whole: \(got)")
    bench.preview.close()
    check(CodePreviewFiles.range("bytes=5-2", size: 10) == nil && CodePreviewFiles.range("bytes=0-1,3-4", size: 10) == nil && CodePreviewFiles.range("bytes=0-0", size: 0) == [], "odd ranges")
}

/// The page crashes; a page that is gone after a reload.
@MainActor private func stopping() async {
    let place = Place("stopping", ["index.html": "<title>Stopping</title>"])
    let bench = Bench()
    check(await bench.open(place, "index.html"), "stopping")
    let pid = (bench.web!.value(forKey: "_webProcessIdentifier") as? NSNumber)?.int32Value ?? 0
    check(pid > 0 && kill(pid, SIGKILL) == 0, "the page's process ends")
    check(await wait { bench.preview.state.state == .failed }, "the page stopped: \(bench.preview.state)")
    check(bench.preview.state.error == nil && bench.box?.isHidden == true, "no code, nothing shown")
    bench.preview.reload()
    check(await bench.settled(), "loads again")
    check(await wait { bench.preview.state.title == "Stopping" } && bench.box?.isHidden == false, "reload brings it back: \(bench.preview.state)")
    try? FileManager.default.removeItem(at: place.url.appendingPathComponent("index.html"))
    bench.preview.reload()
    check(await wait { bench.preview.state.state == .failed }, "the file is gone: \(bench.preview.state)")
    check(bench.preview.state.error == .not_now, "with a code")
    place.write("index.html", "<title>Back</title>")
    bench.preview.reload()
    check(await wait { bench.preview.state.title == "Back" }, "and back: \(bench.preview.state)")
    bench.preview.close()
}

/// Servers of the project: found below omp, also when they were left behind or hang on omp's helper program; no other port can be opened.
@MainActor private func servers() async {
    let place = Place("server", ["index.html": "<title>Served</title><a href=b.html>b</a>", "b.html": "<title>B</title>"]), else_ = Place("elsewhere", ["index.html": "x"])
    func shell(_ script: String, in folder: Place) -> Process {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = ["-c", script]
        process.currentDirectoryURL = folder.url
        process.standardOutput = FileHandle.nullDevice
        process.standardError = FileHandle.nullDevice
        try? process.run()
        return process
    }
    let serve = "/usr/bin/python3 -u -m http.server 0 --bind 127.0.0.1"
    let omp = shell("\(serve) & \(serve) & wait", in: place)                                   // "omp" with two servers
    let left = shell("\(serve) & echo $! > left.pid", in: place)                               // one that was left behind
    let foreign = shell("\(serve) & echo $! > left.pid", in: else_)                            // the same in another folder
    // omp's helper program (its name counts) with a named service for each of the two folders.
    let aside = Place("helper", ["run": "for folder in \"$@\"; do (cd \"$folder\" && exec \(serve)) & echo $! >> left.pid; done; wait"])
    let helper = shell("cp /bin/zsh omp-darwin-arm64; codesign -f -s - omp-darwin-arm64; ./omp-darwin-arm64 -f run '\(place.url.path)' '\(else_.url.path)' &", in: aside)
    left.waitUntilExit(); foreign.waitUntilExit(); helper.waitUntilExit()
    let bench = Bench()
    var found = CodeFound(pages: [], ports: [], apps: [])
    for _ in 0..<60 where found.ports.count < 4 {
        found = await bench.preview.find(place.project, omp: [omp.processIdentifier])
        try? await Task.sleep(nanoseconds: 50_000_000)
    }
    check(found.ports.count == 4 && found.pages == ["index.html", "b.html"], "servers and pages: \(found)")
    check(found.ports.allSatisfy { !$0.name.isEmpty }, "their names")
    if let port = found.ports.first?.port {
        bench.preview.open(place.project, port: port)
        check(bench.preview.state.state == .opening && bench.preview.state.port == port, "a server opens")
        check(await bench.settled() && bench.preview.state.title == "Served", "and shows its page: \(bench.preview.state)")
        if let web = bench.web {
            _ = await run(web, "document.links[0].click()")
            check(await wait { bench.preview.state.title == "B" } && bench.preview.state.port == port && bench.preview.state.path == nil, "its own links: \(bench.preview.state)")
            _ = await run(web, "location.href = 'http://localhost:\(found.ports.last!.port)/'")
            check(!(await wait(0.4) { bench.preview.state.title != "B" }), "but not to another port")
        }
        bench.preview.open(else_.project, port: port)
        check(bench.preview.state.state == .failed, "not from another project")
        for port in [4_999, 22] {
            bench.preview.open(place.project, port: port)
            check(bench.preview.state.state == .failed && bench.preview.state.error == .not_now && bench.web?.url == nil, "a port that was not offered: \(bench.preview.state)")
        }
        kill(omp.processIdentifier, SIGTERM)
        for folder in [place, else_, aside] {
            for pid in (try? String(contentsOf: folder.url.appendingPathComponent("left.pid"), encoding: .utf8))?.split(separator: "\n").compactMap({ Int32($0) }) ?? [] { kill(pid, SIGTERM) }
        }
    }
    kill(-omp.processIdentifier, SIGTERM)
    bench.preview.close()
}

private func rules() {
    let own = URL(string: "capiz-preview://abc/index.html"), local = URL(string: "http://localhost:5173/")
    typealias R = CodePreviewRules
    func verdict(_ text: String, main: Bool = true, clicked: Bool = false, _ home: URL?) -> R.Verdict { R.verdict(URL(string: text)!, mainFrame: main, clicked: clicked, home: home) }
    check(verdict("capiz-preview://abc/x", own) == .allow && verdict("capiz-preview://abd/x", own) == .cancel && verdict("capiz-preview://abc/x", local) == .cancel, "own pages")
    check(verdict("http://127.0.0.1:5173/x", local) == .allow && verdict("http://localhost:5174/", local) == .cancel && verdict("https://localhost:5173/", local) == .cancel, "the server's pages")
    check(verdict("http://localhost:5173/", own) == .cancel && verdict("http://localhost/", local) == .cancel, "no server from a file")
    check(verdict("https://example.com", clicked: true, own) == .external && verdict("https://example.com", own) == .cancel, "the web")
    check(verdict("https://example.com", main: false, own) == .allow && verdict("about:srcdoc", main: false, own) == .allow, "frames")
    for text in ["hermes-studio://app/sidepanel.html", "file:///etc/hosts", "javascript:1", "x-apple.systempreferences:x", "tel:1"] {
        check(verdict(text, own) == .cancel && verdict(text, main: false, clicked: true, own) == .cancel && verdict(text, clicked: true, own) == .cancel, text)
    }
    check(verdict("about:blank", own) == .cancel && verdict("data:text/html,x", own) == .cancel, "empty and made-up pages")
}
