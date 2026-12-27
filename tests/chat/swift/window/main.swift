import AppKit
import WebKit

/// Everything around the windows, with stand-ins. The page files, the policy, the block list and the switch for WebRTC are Capiz's own.
@MainActor final class Scene {
    let store = FakeStore(), omlx = FakeOmlx(), asker = FakeAsker(), voice = FakeVoice(), desk = FakeDesk(), page = FakeOutlet()
    let reader: FakeReader, center: ChatCenter, bridge: ChatBridge, windows: ChatWindows
    var shown = 0, mains = 0, promised = 0, clicks = 0, received = false
    var isSlow = false, late: [() -> Void] = []          // Photos takes its time

    init(withoutPeers: @escaping (WKPreferences) -> Bool = { Peers.disablePeerConnections($0) != nil }) {
        reader = FakeReader(store: store)
        center = ChatCenter(.init(store: store, omlx: omlx, asker: asker, reader: reader, web: FakeWeb(), voice: voice, request: ChatRequest.self, passage: ChatPassage.self))
        bridge = ChatBridge(center: center, desk: desk)
        var show: () -> Void = {}, receive: (@escaping () -> Void) -> Void = { _ in }, done: () -> Void = {}
        windows = ChatWindows(bridge: bridge, parts: .init(
            files: { AppSchemeHandler(webRoot: Root.folder, proxy: NetworkProxy(), localFiles: LocalFileRegistry()) },
            withoutPeers: withoutPeers, rules: Kit.work.appendingPathComponent("rules"), showMain: { show() },
            receive: { promises, then in
                receive { then([URL(fileURLWithPath: "/photos/promised.png")], [ChatRefusal(name: "film.mov", code: .file_type)]) { done() } }
            }))
        show = { [unowned self] in mains += 1 }
        receive = { [unowned self] give in promised += 1; if isSlow { late.append(give) } else { give() } }
        done = { [unowned self] in received = true }
        windows.present = { [unowned self] _ in shown += 1 }                        // never on the owner's screen
        windows.screens = { [NSRect(x: 0, y: 0, width: 1_600, height: 1_000)] }
        bridge.readOnly = { false }
        bridge.takeClick = { [unowned self] in clicks > 0 ? { clicks -= 1; return true }() : false }
        bridge.isHere = { [unowned self] in clicks > 0 }
        bridge.page = page
        _ = try! center.hello(page)
    }

    func chat(_ question: String? = nil) async -> String {
        let id = try! center.newChat().id
        if let question { _ = try! center.send(id, question, files: [], replace: nil, from: nil); await until { self.center.runs[id] == nil } }
        return id
    }
    func web(_ chat: String) -> ChatWebView { windows.window(chat)!.contentView!.subviews.first as! ChatWebView }
    /// Opens it and waits until the page has said hello.
    func open(_ chat: String) async -> ChatWebView {
        let error = await windows.open(chat)
        guard error == nil, windows.window(chat) != nil else { print("✗ no window: \(String(describing: error))"); exit(1) }
        let web = web(chat)
        await ready(web)
        return web
    }
    func ready(_ web: WKWebView) async {
        for _ in 0..<500 { if await js(web, "return !!window.seen?.hello") as? Bool == true { return }; await seconds(0.02) }
        check(false, "the page never said hello: \(web.url?.absoluteString ?? "no page")")
    }
}

@MainActor func js(_ web: WKWebView, _ script: String, _ arguments: [String: Any] = [:]) async -> Any? {
    try? await web.callAsyncJavaScript(script, arguments: arguments, in: nil, contentWorld: .page)
}
@MainActor func ask(_ web: WKWebView, _ body: [String: Any]) async -> [String: Any] { await js(web, "return await window.ask(body)", ["body": body]) as? [String: Any] ?? [:] }

/// U2: the second web view with the real page files, and what the page there has.
@MainActor func page() async {
    let scene = Scene(), id = await scene.chat("What is the deposit?"), web = await scene.open(id)
    same(scene.shown, 1, "shown once")
    same(await js(web, "return window.seen.word") as? String, "imported", "a module and its import")
    same(await js(web, "return getComputedStyle(document.body).color") as? String, "rgb(1, 2, 3)", "a style sheet")
    let hello = await js(web, "return window.seen.hello.ok") as? [String: Any] ?? [:]
    same((hello["chats"] as? [[String: Any]])?.map { $0["id"] as? String }, [id], "the hello has only its own chat")
    same((hello["window"] as? [String: Any])?["chat"] as? String, id, "and says which")
    same(await js(web, "return Object.keys(window.webkit?.messageHandlers ?? {}).concat(window.webkit?.messageHandlers?.hs ? ['hs'] : [])") as? [String], [], "no other handler")
    same(await js(web, "return [typeof RTCPeerConnection, typeof webkitRTCPeerConnection, 'hermes' in window, '__hsProxyNonce' in window]") as? [AnyHashable],
         ["undefined", "undefined", false, false], "no WebRTC, no bridge, no secret")
    same(web.configuration.websiteDataStore.isPersistent, false, "nothing on disk")
    same(web.configuration.userContentController.userScripts.count, 0, "no script of Capiz in it")
    check(!web.allowsLinkPreview && !web.allowsMagnification && !web.allowsBackForwardNavigationGestures, "no preview, no zoom, no way back")

    // An answer comes in as batches
    same(await ask(web, ["op": "chat.send", "text": "And now?"])["failed"] as? String, "need_click", "a question that nobody typed")
    scene.clicks = 1
    let sent = await ask(web, ["op": "chat.send", "text": "And now?"])
    check((sent["ok"] as? [String: Any])?["answer"] is String, "a question from the window: \(sent)")
    await until { scene.center.runs[id] == nil }
    await seconds(0.3)
    let kinds = await js(web, "return window.seen.batches.flatMap((batch) => batch.events.map((event) => event.t))") as? [String] ?? []
    check(kinds.contains("message") && kinds.contains("live") && kinds.contains("room"), "events in the page: \(kinds)")
    let numbers = await js(web, "return window.seen.batches.map((batch) => batch.seq)") as? [Int] ?? []
    let first = hello["seq"] as? Int ?? -1
    same(numbers, Array(first + 1..<first + 1 + numbers.count), "batches without a gap")

    // Files of Capiz: only these, only as they were built
    for (path, what) in [("/__proxy/http/127.0.0.1:9/x", "the network"), ("/__file/x/y.png", "the owner's files"), ("/%5F%5Fproxy/http/127.0.0.1:9/x", "the network, encoded"),
                         ("/studio/pages/chat.html", "another page"), ("/index.html", "the main page"), ("/", "the main page by its folder"), ("/sidepanel.js", "a script of the main page"),
                         ("/studio/%252e%252e/index.html", "a way up, encoded twice")] {
        same(await js(web, "try { return (await fetch(path)).status } catch { return 'refused' }", ["path": path]) as? String, "refused", what)
    }
    for (name, what) in [("changed.js", "changed after the build"), ("added.js", "not of the build"), ("link.js", "a link that leads out")] {
        check(await js(web, "return (await fetch('/studio/pages/local-chat/' + name)).status", ["name": name]) as? Int ?? 0 >= 400, what)
        same(await js(web, "try { return (await import('/studio/pages/local-chat/' + name)).word } catch { return 'refused' }", ["name": name]) as? String, "refused", "\(what), as a module")
    }
    check(Log.lines.contains { $0.contains("integrity") && $0.contains("changed.js") }, "a changed file is in the log")

    // The door: only this page, only its own chat, only the short list
    let other = await scene.chat("Another chat")
    for (body, what): ([String: Any], String) in [(["op": "chat.delete", "chat": id], "delete"), (["op": "chat.new"], "new"), (["op": "chat.key.set", "key": "x"], "the key"), (["op": "chat.set", "temporary": false], "keeping"),
                                                  (["op": "chat.open", "chat": other], "another chat"), (["op": "chat.send", "text": "x", "chat": other], "a question in another chat"), (["op": "code.hello"], "Code"), (["x": 1], "nothing")] {
        same(await ask(web, body)["failed"] as? String, "bad_request", "from a window: \(what)")
    }
    same(await js(web, """
        const frame = document.createElement('iframe'); document.body.append(frame);
        try { await frame.contentWindow.webkit.messageHandlers.chatWindow.postMessage({ op: 'chat.hello' }); return 'answered' } catch { return 'refused' } finally { frame.remove() }
        """) as? String, "refused", "a frame in the page")
    same(await js(web, """
        const frame = document.createElement('iframe'); document.body.append(frame);
        frame.contentDocument.open(); frame.contentDocument.write('<p>x'); frame.contentDocument.close();
        const place = frame.contentWindow.location.href === location.href;
        try { await frame.contentWindow.webkit.messageHandlers.chatWindow.postMessage({ op: 'chat.hello' }); return 'answered' } catch { return place ? 'refused' : 'another address' } finally { frame.remove() }
        """) as? String, "refused", "a frame that has the address of the page")
    same(await js(web, "const was = location.href; history.pushState(0, '', '/studio/pages/chat.html'); const got = await window.ask({ op: 'chat.hello' }); history.replaceState(0, '', was); return got.failed") as? String,
         "bad_request", "a page that calls itself something else")
    check((await ask(web, ["op": "chat.hello"]))["ok"] != nil, "its own page again")
    scene.windows.closeAll()
}

/// Photos gives promises like this one.
final class Photos: NSObject, NSFilePromiseProviderDelegate {
    static let one = Photos()
    func filePromiseProvider(_ provider: NSFilePromiseProvider, fileNameForType type: String) -> String { "promised.png" }
    func filePromiseProvider(_ provider: NSFilePromiseProvider, writePromiseTo url: URL, completionHandler: @escaping (Error?) -> Void) { completionHandler(nil) }
}

/// Threat 1 and 10: nothing gets out, not to this Mac either. The controls show that the tries are real ones, and that both layers work.
@MainActor func outside() async {
    let scene = Scene(), id = await scene.chat("Hello"), web = await scene.open(id), watch = Watch(web), base = Watch.base
    same(await js(web, "return await window.tries(base)", ["base": base]) as? Bool, true, "the tries ran")
    same(watch.sent, [], "a window sends something")
    // A WebSocket is no load that WebKit reports, but the policy says what it stopped.
    same(await js(web, """
        return await new Promise((done) => {
          document.addEventListener('securitypolicyviolation', (event) => done(event.blockedURI), { once: true });
          try { new WebSocket('ws://127.0.0.1:51999/socket'); } catch { /* the event tells why */ }
          setTimeout(() => done('nothing stopped it'), 1000);
        })
        """) as? String, "ws://127.0.0.1:51999/socket", "stopped by the policy")
    _ = await js(web, "try { await fetch('/__proxy/http/127.0.0.1:51999/proxy', { headers: { 'X-HS-Proxy': 'guess' } }) } catch {}")

    // Leaving the page
    let home = web.url
    for script in ["location.href = base + '/location'", "window.open(base + '/open')", "const a = document.createElement('a'); a.href = base + '/link'; document.body.append(a); a.click()",
                   "const a = document.createElement('a'); a.href = base + '/blank'; a.target = '_blank'; document.body.append(a); a.click()",
                   "const a = document.createElement('a'); a.href = base + '/download'; a.download = 'x'; document.body.append(a); a.click()",
                   "const f = document.createElement('form'); f.action = base + '/form'; f.method = 'post'; document.body.append(f); f.submit()",
                   "document.head.insertAdjacentHTML('beforeend', `<meta http-equiv=refresh content='0;url=${base}/refresh'>`)",
                   "location.href = '/studio/pages/chat.html'", "location.href = '/index.html'", "location.href = 'mailto:a@example.com'", "location.href = 'file:///etc/hosts'",
                   "location.href = 'data:text/html,x'", "location.href = 'about:blank'"] {
        _ = await js(web, script, ["base": base])
        await seconds(0.06)
        same(web.url, home, "stays on its page after: \(script.prefix(60))")
    }
    same(await js(web, "return window.seen.word") as? String, "imported", "the page is still there")
    same(watch.sent, [], "by leaving")
    same(await js(web, "try { await navigator.mediaDevices.getUserMedia({ audio: true }); return 'open' } catch { return 'closed' }") as? String, "closed", "the microphone")

    // The same tries without policy and block list, then with the block list alone
    let free = await tried(nil)
    check(free.sent.isSuperset(of: ["/fetch", "/xhr", "/beacon", "/eventsource", "/img", "/iframe", "/srcdoc", "/script", "/stylesheet", "/cssimport", "/font", "/blobworker"]) && free.sent.count >= 20,
          "the control sends: \(free.sent.sorted())")
    guard let list = try? await WKContentRuleListStore(url: Kit.work.appendingPathComponent("rules")).contentRuleList(forIdentifier: "capiz-chat-direct-loads-v1")
    else { check(false, "no block list in the folder of Capiz"); return }
    let half = await tried(list)
    same(half.sent, [], "sent with the block list alone")
    // WebKit doesn't report these two; that they are not sent is checked above.
    same(free.sent.subtracting(half.blocked), ["/embed", "/object"], "not reported as blocked")
    print("  ways out: \(free.sent.count) without policy and block list, \(half.sent.count) with the block list alone (\(half.blocked.count) blocked), \(watch.sent.count) in the window")
    // The policy is asked first, so in the window the list has nothing to do. With a page without a policy in the window's own web view it is alone.
    web.navigationDelegate = watch
    web.loadHTMLString(Plain.html, baseURL: nil)
    await until(5) { !web.isLoading && web.url != home }
    same(await js(web, "return await window.tries(base)", ["base": base]) as? Bool, true, "the tries ran in the window without the policy")
    same(watch.sent, [], "sent from the window with the block list alone")
    check(watch.blocked.count >= 18, "the block list is in the window: \(watch.blocked.sorted())")
    scene.windows.closeAll()

    let open = Scene(withoutPeers: { _ in false }), one = await open.chat("Hello")
    same(await open.windows.open(one)?.code, .not_now, "no window when WebRTC can't be turned off")
    check(open.windows.window(one) == nil && open.shown == 0, "and nothing of it is left")
}

@MainActor func tried(_ list: WKContentRuleList?) async -> Watch {
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    configuration.setURLSchemeHandler(Plain(), forURLScheme: "plain")
    if let list { configuration.userContentController.add(list) }
    let web = WKWebView(frame: NSRect(origin: .zero, size: ChatLimit.windowSize), configuration: configuration), watch = Watch(web)
    web.navigationDelegate = watch
    web.load(URLRequest(url: URL(string: "plain://app/control.html")!))
    await until(5) { web.url != nil && !web.isLoading }
    same(await js(web, "return await window.tries(base)", ["base": Watch.base]) as? Bool, true, "the control ran")
    return watch
}

/// Never the owner's, and not the one of another run.
/// It must stay as it is until the page has seen the drag: else WebKit writes a report about it, outside of the project.
func ownBoard() -> NSPasteboard { NSPasteboard(name: NSPasteboard.Name("capiz-chat-window-test-\(getpid())")) }

@MainActor func drops() async {
    let scene = Scene(), id = await scene.chat("Hello"), web = await scene.open(id), window = scene.windows.window(id)
    let board = ownBoard()
    defer { board.releaseGlobally() }
    func file(_ name: String) -> NSURL {
        let file = Kit.work.appendingPathComponent("papers/\(name)")
        try! FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! Data("x".utf8).write(to: file)
        return file as NSURL
    }
    func drop(_ objects: [NSPasteboardWriting]) async -> (enters: NSDragOperation, taken: Bool) {
        board.clearContents()
        board.writeObjects(objects)
        let drag = Drag(board, window)
        let enters = web.draggingEntered(drag)
        _ = web.draggingUpdated(drag)
        let taken = web.prepareForDragOperation(drag) && web.performDragOperation(drag)
        web.concludeDragOperation(drag)
        _ = await js(web, "return true")
        await seconds(0.1)
        return (enters, taken)
    }
    scene.page.chat = id
    let files = await drop([file("lease.pdf"), file("server.key")])
    check(files.enters == .copy && files.taken, "files are taken")
    await until { !scene.store.files(id).isEmpty && !scene.page.events("refused").isEmpty }
    same(scene.store.files(id).map(\.name), ["lease.pdf"], "the file is in the chat of the window")
    await seconds(0.3)
    let told = await js(web, "return window.seen.batches.flatMap((batch) => batch.events).filter((event) => ['file', 'refused'].includes(event.t))") as? [[String: Any]] ?? []
    check(told.contains { ($0["file"] as? [String: Any])?["name"] as? String == "lease.pdf" }, "the page hears of the file")
    same(told.compactMap { ($0["files"] as? [[String: Any]])?.first?["code"] as? String }, ["file_secret"], "and of the refused one")
    let seen = await js(web, "return window.seen.drops") as? [String] ?? []
    check(!seen.contains { $0.hasPrefix("drop") }, "the page got no drop: \(seen)")
    check(seen.contains { $0.hasPrefix("dragenter") } && seen.last?.hasPrefix("dragleave") == true, "it saw that something is dragged, and that it is over: \(seen)")
    check(!text(told).contains("/papers"), "no path in what the page hears")

    let promise = NSFilePromiseProvider(fileType: "public.png", delegate: Photos.one)
    let promised = await drop([promise])
    check(promised.taken, "a promise is taken")
    await until { scene.received }
    check(scene.promised == 1 && scene.received, "promises go through the receiver of Capiz, and it hears when they are done")
    same(scene.store.files(id).map(\.name), ["lease.pdf", "promised.png"], "the promised file")

    scene.promised = 0
    _ = await drop(["Just words" as NSString])
    check(scene.promised == 0 && scene.store.files(id).count == 2, "text is not taken as a file")
    check(web.mouseDownCanMoveWindow, "the title bar can be moved")
    (scene.isSlow, scene.received) = (true, false)
    _ = await drop([NSFilePromiseProvider(fileType: "public.png", delegate: Photos.one)])
    scene.windows.closeAll()
    check(web.onFiles == nil, "a closed window takes nothing")
    await seconds(0.1)
    scene.late.forEach { $0() }
    await until { scene.received }
    check(scene.received && scene.late.count == 1 && scene.store.files(id).count == 2, "a file that comes after the window was closed: nobody takes it, and Capiz hears that it can go")
}

@MainActor func life() async {
    let scene = Scene(), windows = scene.windows, id = await scene.chat("What is the deposit?"), web = await scene.open(id), window = windows.window(id)!
    same(window.title, "What is the deposit?", "the title")
    check(!window.isRestorable && window.tabbingMode == .disallowed && !window.isReleasedWhenClosed, "no saved state, no tabs")
    same(window.frame.size, ChatLimit.windowSize, "its size")
    same(window.minSize, ChatLimit.windowSmallest, "its smallest size")
    _ = await windows.open(id)
    same(scene.shown, 2, "a second time: the same window comes to the front")

    // In front of other windows: only with a click
    same(await ask(web, ["op": "chat.window.set", "front": true])["failed"] as? String, "need_click", "without a click")
    same(window.level, .normal, "stays where it is")
    scene.clicks = 1
    same((await ask(web, ["op": "chat.window.set", "front": true])["ok"] as? [String: Any])?["front"] as? Bool, true, "with a click")
    check(window.level == .floating && windows.isInFront(id), "in front")
    scene.clicks = 1
    _ = await ask(web, ["op": "chat.window.set", "front": false])
    same(window.level, .normal, "and back")

    // Look
    windows.dress(ChatLook(theme: "ink", mode: .dark, effective: .dark, vars: ["--bg": "#101010"]))
    same(window.appearance?.name, .darkAqua, "dark")
    await seconds(0.2)
    let look = await js(web, "return window.seen.batches.flatMap((batch) => batch.events).filter((event) => event.t === 'window').at(-1)") as? [String: Any]
    check(text(look ?? [:]).contains("#101010"), "the page hears the look: \(text(look ?? [:]))")

    // Back to the main window
    _ = await ask(web, ["op": "chat.window.main"])
    await until { !scene.page.events("show").isEmpty }
    same(scene.mains, 1, "the main window comes")
    same(scene.page.events("show").last?["chat"] as? String, id, "with this chat")

    // Closing does not stop an answer, but the microphone
    scene.asker.turns = [.hold]
    scene.clicks = 1
    _ = await ask(web, ["op": "chat.send", "text": "Take your time"])
    await until { scene.asker.isOpen }
    scene.clicks = 1
    _ = await ask(web, ["op": "chat.voice.listen"])
    same(scene.voice.state.listening, id, "it listens")
    window.setFrame(NSRect(x: 300, y: 200, width: 500, height: 700), display: false)
    window.close()
    same(scene.voice.state.listening, nil, "the microphone is off")
    check(scene.center.runs[id] != nil && windows.window(id) == nil, "the answer goes on")
    same(scene.store.frame, [300, 200, 500, 700], "the place is kept")
    scene.asker.say(.text("Done"), .end("stop")); scene.asker.end()
    await until { scene.center.runs[id] == nil }
    same(scene.store.path(id, to: nil).last?.text, "Done", "to its end")

    // The same place again, then beside it
    _ = await scene.open(id)
    same(windows.window(id)?.frame, NSRect(x: 300, y: 200, width: 500, height: 700), "it comes back where it was")
    let second = await scene.chat("Another"); _ = await windows.open(second)
    same(windows.window(second)?.frame.origin, NSPoint(x: 326, y: 174), "the next one beside it")

    // Deleting closes it
    check(scene.center.delete(second), "deleted")
    check(windows.window(second) == nil, "its window is gone")
    windows.closeAll()

    // New windows: an empty chat lives as long as its window, and only five of them
    for _ in 0..<ChatLimit.windows { same(await windows.openNew()?.code, nil, "a new window") }
    let before = scene.store.chats.count
    same(await windows.openNew()?.code, .not_now, "one too many")
    same(scene.store.chats.count, before, "without a chat that is left over")
    same(scene.store.chats.filter { $0.window && $0.empty }.count, ChatLimit.windows, "empty chats")
    windows.closeAll()
    same(scene.store.chats.filter { $0.window && $0.empty }.count, 0, "they go with their windows")

    // An empty chat of the main page: the window gets its own one with the same settings
    let empty = try! scene.center.newChat(web: true).id
    _ = try! scene.center.set(empty, .init(draft: "half a thought"), from: FakeOutlet())
    same(await windows.open(empty)?.code, nil, "an empty chat in a window")
    let own = scene.store.chats.first { $0.window }
    check(own != nil && own?.id != empty && own?.web == true && own?.draft == "half a thought", "its own chat: \(String(describing: own))")
    same(scene.store.chat(empty)?.draft, "", "the draft moved")
    windows.closeAll()

    // A temporary chat is shown itself, in both places, also an empty one. It goes on without its window, and its window goes with it.
    let passing = try! scene.center.newChat(temporary: true).id
    _ = try! scene.center.open(scene.page, passing)
    let mine = await scene.open(passing), told = (await ask(mine, ["op": "chat.hello"]))["ok"] as? [String: Any]
    same((told?["chats"] as? [[String: Any]])?.map { "\($0["id"] ?? "") \($0["temporary"] ?? "")" }, ["\(passing) 1"], "the page there knows what it is")
    scene.clicks = 1
    _ = await ask(mine, ["op": "chat.send", "text": "What is <mark>this</mark>?"]); await until { scene.center.runs[passing] == nil }
    same(windows.window(passing)?.title, "What is <mark>this</mark>?", "the title as it was typed")
    windows.window(passing)?.close(); check(scene.store.chat(passing)?.temporary == true, "closing the window does not end it")
    _ = await scene.open(passing)
    check(scene.center.delete(passing) && windows.window(passing) == nil, "erased, and its window with it")
    let blank = try! scene.center.newChat(temporary: true).id
    _ = await scene.open(blank); windows.window(blank)?.close()
    check(scene.store.chat(blank) == nil, "one in which nothing was written goes with its window")

    // The page ends by itself
    let last = await scene.open(id)
    _ = await js(last, "window.seen.batches.push('old')")
    let process = last.value(forKey: "_webProcessIdentifier") as? pid_t ?? 0
    if process > 0 { kill(process, SIGKILL) } else { check(false, "no process of the page") }
    await until(5) { Log.lines.contains { $0.contains("the page of a chat window ended") } }
    await scene.ready(last)
    same(await js(last, "return window.seen.batches.includes('old')") as? Bool, false, "a crashed page comes back as a new one")
    windows.closeAll()
    let readOnly = Scene(), shut = await readOnly.chat("x")
    readOnly.bridge.readOnly = { true }
    same(await readOnly.windows.open(shut)?.code, .not_now, "read-only: no window")
}

/// Closed windows must not stay in memory: each one has a process of its own. And closing right after a drop of text must not end Capiz (WebKit did that).
@MainActor func memory() async {
    let board = ownBoard()
    for hangs in [false, true] {
        await textAndClose(hangs, board)
        await seconds(0.8)
    }
    board.releaseGlobally()
    let scene = Scene(), id = await scene.chat("Hello")
    weak var window: NSWindow?, web: WKWebView?
    _ = await windowsOpen(scene, id)
    (window, web) = (scene.windows.window(id), scene.web(id))
    check(window != nil && web != nil, "there")
    scene.windows.closeAll()
    await until(5) { web == nil && window == nil }
    check(web == nil, "the web view is gone")
    check(window == nil, "the window is gone")
}
@MainActor func textAndClose(_ hangs: Bool, _ board: NSPasteboard) async {
    let scene = Scene(), id = await scene.chat("Hello"), web = await scene.open(id)
    board.clearContents()
    board.writeObjects(["words" as NSString])
    let drag = Drag(board, scene.windows.window(id))
    if hangs { web.callAsyncJavaScript("const end = Date.now() + 400; while (Date.now() < end) {}", arguments: [:], in: nil, in: .page) { _ in }; await seconds(0.05) }
    _ = web.draggingEntered(drag)
    check(web.prepareForDragOperation(drag) && web.performDragOperation(drag), "text goes to the page")
    web.concludeDragOperation(drag)
    scene.windows.closeAll()
}
@MainActor func windowsOpen(_ scene: Scene, _ id: String) async -> Bool { _ = await scene.open(id); return true }

func places() {
    let big = NSRect(x: 0, y: 0, width: 1_600, height: 1_000), left = NSRect(x: -1_200, y: 100, width: 1_200, height: 800)
    func at(_ saved: [Double]?, _ screens: [NSRect] = [big], _ others: [NSRect] = []) -> NSRect { ChatWindows.place(saved, screens: screens, others: others) }
    let middle = NSRect(x: 570, y: 180, width: 460, height: 640)
    same(at(nil), middle, "the first time")
    same(at([-1_000, 200, 500, 600], [big, left]), NSRect(x: -1_000, y: 200, width: 500, height: 600), "on the second screen")
    check(big.contains(at([-1_000, 200, 500, 600])), "that screen is not there any more")
    for wrong in [[], [1, 2, 3], [0, 0, 10, 10], [.nan, 0, 500, 600], [.infinity, 0, 500, 600], [0, 0, 1e9, 1e9]] as [[Double]] { same(at(wrong), middle, "not a place: \(wrong)") }
    check(big.contains(at([100, 900, 460, 640])), "a title bar above the screen can't be reached")
    let huge = at([0, 0, 5_000, 5_000])
    check(huge.width <= big.width && huge.height <= big.height, "not larger than the screen: \(huge)")
    var all: [NSRect] = []
    for _ in 0..<ChatLimit.windows { all.append(at([1_100, 20, 460, 640], [big], all)) }
    same(Set(all.map { "\($0.origin)" }).count, ChatLimit.windows, "each at its own place")
    check(all.allSatisfy { big.contains($0) }, "all on the screen: \(all)")
    for (path, ok) in [("/studio/pages/local-chat/window.html", true), ("/studio/style.css", true), ("/lib/x.js", true), ("/assets/a.woff2", true), ("/tokens.css", true), ("/__proxy/x", false),
                       ("//__file/x", false), ("/studio/__file/x", false), ("/studio/../index.html", false), ("/studio/x%2ehtml", false), ("/index.html", false), ("/a.js", false), ("", false), ("/other/x.js", false)] {
        same(ChatPageFiles.isAllowed(path), ok, "file \(path)")
    }
}

setvbuf(stdout, nil, _IOLBF, 0)
NSApplication.shared.setActivationPolicy(.prohibited)
Task { @MainActor in
    try! Root.make()
    places()
    let only = CommandLine.arguments.dropFirst()                // names of parts; without them all
    for (name, part) in [("page", page), ("outside", outside), ("drops", drops), ("life", life), ("menu", menu), ("memory", memory)] as [(String, @MainActor () async -> Void)] where only.isEmpty || only.contains(name) {
        let began = Date()
        await part()
        print("  \(name): \(String(format: "%.1f", Date().timeIntervalSince(began))) s")
    }
    finish("window")
}
RunLoop.main.run()
