import AppKit
import WebKit

// One Capiz without its windows: the parts put together as in the app, and a web view with the page's engine.

let work = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true), root = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
let kit = root.appendingPathComponent("tests/code/kit")
let key = "canary-\"7f3a\\/91c2-key"            // with the letters that JSON writes in another way

var good = 0, bad = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String, line: Int = #line) {
    if ok { good += 1 } else { bad += 1; print("✗ \(what()) (line \(line))") }
}
func same<T: Equatable>(_ a: T, _ b: T, _ what: String, line: Int = #line) { check(a == b, "\(what): \(a), expected \(b)", line: line) }
func text(_ url: URL) -> String { (try? Data(contentsOf: url)).map { String(decoding: $0, as: UTF8.self) } ?? "" }
func alive(_ pid: Int32) -> Bool { pid > 0 && kill(pid, 0) == 0 }
func seconds(_ time: Double) async { try? await Task.sleep(nanoseconds: UInt64(time * 1e9)) }

func folder(_ name: String, _ files: [String: String] = [:]) -> URL {
    let url = work.appendingPathComponent(name, isDirectory: true)
    try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
    for (name, text) in files { try! text.write(to: url.appendingPathComponent(name), atomically: true, encoding: .utf8) }
    return url
}

func python(_ arguments: [String]) -> (Process, Pipe) {
    let process = Process(), pipe = Pipe()
    process.executableURL = URL(fileURLWithPath: "/usr/bin/python3")
    process.arguments = ["-IB"] + arguments
    process.standardOutput = pipe
    try! process.run()
    return (process, pipe)
}

/// The installed omp. What it plays is chosen before each start.
final class StandInOmp: OmpInstalling {
    var state = CodeOmp(state: .ready, version: "19.8.14", tested: "19.8.14")
    var onChange: ((CodeOmp) -> Void)?
    private var program = work
    private(set) var log = work
    private var made = 0

    func play(_ scene: String, _ options: [String] = []) {
        made += 1
        let place = folder("omp-\(made)")
        log = place.appendingPathComponent("log.jsonl")
        let (process, _) = python([kit.appendingPathComponent("mock_omp.py").path, "--make", place.path, "--scene", scene, "--log", log.path] + options)
        while process.isRunning { usleep(2_000) }
        program = place.appendingPathComponent("omp")
    }
    /// What Capiz sent.
    var commands: [[String: Any]] {
        text(log).split(separator: "\n").compactMap { ((try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any])?["command"] as? [String: Any] }
    }
    private var notes: [[String: Any]] { text(log).split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [String: Any] } }
    var child: Int32 { (notes.compactMap { $0["child"] as? NSNumber }.first)?.int32Value ?? 0 }
    /// What each start got: arguments, names of its environment, models.yml.
    var starts: [(arguments: [String], names: [String], models: String)] {
        notes.filter { $0["start"] != nil }.map { ($0["args"] as? [String] ?? [], $0["names"] as? [String] ?? [], $0["models"] as? String ?? "") }
    }
    func download(latest: Bool) {}
    func look() {}
    func cancel() {}
    func verified() async -> Result<URL, CodeError> { .success(program) }
}

/// Another engine that the owner chose. Nobody ever asks at its port.
final class StandInEngine: OmlxOther {
    let who = CodeOther(name: "Ollama", kind: .ollama)
    func look() async -> CodeOmlx {
        CodeOmlx(state: .ready, port: 9, models: [("llama3.2:3b", 32_768), ("small:1b", 4_096)].map { CodeModel(id: $0, name: $0, loaded: true, loading: false, sees: false, context: $1, thinking: ["off"]) }, other: who)
    }
    func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? { port == 9 ? nil : .omlx_other }
}

/// The set-up, as far as `OmlxClient` sees it: Capiz has no oMLX of its own, and the owner may have chosen another engine.
final class StandInSetup: OmlxOwn {
    var other: OmlxOther?
    var app: Int32 = 0                  // the oMLX app that the owner has open
    let isChosen = false, isComing = false, seat: OmlxSeat? = nil
    func ready() async -> OmlxSeat? { nil }
    func name(of model: String) -> String? { nil }
}

final class StandInDesk: CodeDesk {
    var chosen: URL?
    var questions: [CodeQuestion] = []
    var says = true
    func chooseFolder() async -> URL? { chosen }
    func chooseFiles(in folder: URL?) async -> [URL] { [] }
    func confirm(_ question: CodeQuestion) async -> Bool { questions.append(question); return says }
    func confirmLeaving(_ question: CodeQuestion, _ done: @escaping (Bool) -> Void) { questions.append(question); done(says) }
    func show(_ path: String?, in folder: URL) -> CodeError? { nil }
    func opens(_ path: String, in folder: URL) -> CodeFiles.Opens? { nil }
    func start(_ path: String, in folder: URL) async -> Bool { true }
    func openOmlx() async -> Bool { true }
}

/// The files of the page.
final class PageFiles: NSObject, WKURLSchemeHandler {
    func webView(_ web: WKWebView, start task: WKURLSchemeTask) {
        let url = task.request.url!, isPage = url.path == "/"
        let data = isPage ? Data("<!doctype html><title>Code</title>".utf8) : (try? Data(contentsOf: root.appendingPathComponent("Capiz/Web" + url.path))) ?? Data()
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: ["Content-Type": isPage ? "text/html" : "text/javascript"])!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ web: WKWebView, stop task: WKURLSchemeTask) {}
}

@MainActor final class Capiz: NSObject, WKScriptMessageHandlerWithReply {
    let data: URL, omp: StandInOmp, desk = StandInDesk(), store: CodeStore, center: CodeCenter, bridge: CodeBridge, preview: CodePreview
    let web: WKWebView, setup = StandInSetup()
    var told: [CodeNotice] = []
    /// Everything that went to the page: answers and events.
    private(set) var said = ""
    var clicks = 0

    /// `port`: oMLX. The same `data` again is Capiz after a new start.
    init(data: URL, omp: StandInOmp, port: Int, server: Int32) {
        self.data = data; self.omp = omp
        let runner = CodeRunner(), store = CodeStore(data: data), restore = CodeRestore(data: data, runner: runner), preview = CodePreview(never: [data])
        let shell = OmpShell(base: ["HOME": work.appendingPathComponent("home").path, "LANG": "en_US.UTF-8"])
        let checks = CodeChecks(runner: runner, never: [data], cache: work.appendingPathComponent("swift-cache"), environment: { await shell.environment() },
                                visit: { await preview.probe($0, path: $1) })
        setup.app = server
        let omlx = OmlxClient(store: store, places: .init(app: { [setup] in alive(setup.app) ? setup.app : nil }, installed: { true }, standardPort: port))
        omlx.own = setup
        center = CodeCenter(.init(store: store, omp: omp, omlx: omlx, restore: restore, preview: preview) { info, host in
            CodeSession(info, host: host, parts: .init(link: OmpProcess(shell: shell), store: store, restore: restore, checks: checks))
        })
        bridge = CodeBridge(center: center, desk: desk)
        self.store = store; self.preview = preview
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.setURLSchemeHandler(PageFiles(), forURLScheme: "joined")
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 600), configuration: configuration)
        super.init()
        configuration.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "native")
        preview.host = web
        center.push = { [unowned self] batch, done in
            said += String(decoding: try! JSONSerialization.data(withJSONObject: batch), as: UTF8.self) + "\n"
            CodeBridge.push(batch, into: web, done)
        }
        center.tell = { [unowned self] in told.append($0) }
        bridge.readOnly = { false }
        bridge.isHere = { true }
        bridge.takeClick = { [unowned self] in clicks += 1; return true }
        center.start()
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage, replyHandler: @escaping (Any?, String?) -> Void) {
        let body = message.body as? [String: Any] ?? [:]
        guard let handler = bridge.handlers[body["op"] as? String ?? ""] else { return replyHandler(nil, "Unknown bridge op") }
        handler(body) { [unowned self] answer, error in
            said += "\(answer ?? "-") \(error ?? "")\n"
            replyHandler(answer, error)
        }
    }

    /// As `native/preload.js` and `index.mjs` do it.
    func open() async {
        web.load(URLRequest(url: URL(string: "joined://web/")!))
        await until("the page") { !web.isLoading && web.url != nil }
        await page("""
            const call = (op, args) => webkit.messageHandlers.native.postMessage({ op, ...args });
            const { createEngine } = await import('/studio/pages/code/engine.mjs');
            const engine = createEngine({ call });
            window.engine = engine; window.act = engine.act; window.state = engine.state;
            await engine.start();
            """)
        same(await page("return state.phase"), "ready", "hello \(await page("return String(state.error)"))")
    }

    /// Runs it in the page; the answer as text (JSON unless it is text already). An error is "error: …".
    @discardableResult func page(_ script: String) async -> String {
        let whole = "try { const value = await (async () => { \(script)\n })(); return typeof value === 'string' ? value : JSON.stringify(value) ?? 'nothing'; } "
            + "catch (error) { return `error: ${error.message}`; }"
        do { return try await web.callAsyncJavaScript(whole, arguments: [:], in: nil, contentWorld: .page) as? String ?? "nothing" } catch { return "failed: \(error)" }
    }

    /// Until this is true in the page.
    func sees(_ what: String, _ test: String, limit: Double = 15, line: Int = #line) async {
        let end = Date(timeIntervalSinceNow: limit)
        while await page("return Boolean(\(test))") != "true" {
            if Date() > end {
                let now = await page("return { phase: state.open?.live.phase, error: state.open?.session?.error, asks: state.asks.length, items: state.open?.items.slice(-4) }")
                return check(false, "waited in vain: \(what); \(now.prefix(1_500))", line: line)
            }
            await seconds(0.03)
        }
        good += 1
    }
    func until(_ what: String, limit: Double = 15, line: Int = #line, _ test: () -> Bool) async {
        let end = Date(timeIntervalSinceNow: limit)
        while !test() {
            if Date() > end { return check(false, "waited in vain: \(what)", line: line) }
            await seconds(0.02)
        }
    }

    /// A new session that is open in the page. Its id is `window.id`.
    func session(_ scene: String, _ options: [String] = []) async {
        omp.play(scene, options)
        await page("window.id = (await act.sessionNew({ project: state.projects[0].id })).id; await act.watch({ session: id })")
    }
    func ends(_ line: Int = #line) async { await sees("the request ends", "state.open.live.phase === 'idle' && state.open.items.at(-1)?.kind === 'result'", line: line) }
}
