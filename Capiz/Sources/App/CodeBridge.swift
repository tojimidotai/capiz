import AppKit
import WebKit

/// The `code.*` commands of the page. What comes in is not trusted: only the commands and keys of `CodeRule`, only so many bytes, and a
/// real click where something becomes possible that was not before. What goes out is an answer or exactly one code of `CodeErrorCode`.
final class CodeBridge {
    typealias Body = [String: Any]
    typealias Reply = (Any?, String?) -> Void

    private let center: CodeCenter
    private let desk: CodeDesk
    var readOnly: () -> Bool = { ReadOnlyGuard.isEnabled }
    /// One real click counts for one thing.
    var takeClick: () -> Bool = { UserIntent.takeActivation(10) }
    /// The owner clicked or typed a moment ago.
    var isHere: () -> Bool = { UserIntent.recent(10) }
    var now: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
    /// Some clicks need two commands ("Plan first", then send), and omp may have to start in between. By session: when the first one came.
    private var chains: [String: TimeInterval] = [:]
    private var deskBusy = false

    init(center: CodeCenter, desk: CodeDesk) { self.center = center; self.desk = desk }

    /// For `NativeBridge.extraHandlers`.
    var handlers: [String: (_ body: Body, _ reply: @escaping Reply) -> Void] {
        Dictionary(uniqueKeysWithValues: CodeRule.all.keys.map { name in (name, { [weak self] body, reply in
            guard let self else { reply(nil, CodeErrorCode.not_now.rawValue); return }
            self.handle(name, body, reply)
        }) })
    }

    func handle(_ command: String, _ body: Body, _ reply: @escaping Reply) {
        do {
            if readOnly() && command != "code.hello" { throw CodeError(.not_now) }
            guard CodeBridge.isSmall(body), CodeRule.accepts(command, body) else { throw CodeError(.bad_request) }
            // Now, not in the task: a click belongs to the command that came right after it.
            switch try gate(command, body) {
            case .free: if ["code.plan.set", "code.session.retry"].contains(command), isHere(), let id = body["session"] as? String { chains[id] = now() }
            case .here:
                let goesOn = goesOn(command, body)              // used up in any case
                guard isHere() || goesOn else { throw CodeError(.need_click) }
            case .click: guard takeClick() else { throw CodeError(.need_click) }
            }
        } catch { refuse(command, error, reply); return }
        Task { @MainActor in
            do { reply(try await run(command, CodeValues(body: body)), nil) } catch { refuse(command, error, reply) }
        }
    }

    /// The details stay here: the page finds them in the session. A log line has the command and the code, never a value.
    private func refuse(_ command: String, _ error: Error, _ reply: Reply) {
        let code = (error as? CodeError)?.code ?? .not_now
        if code == .bad_request || code == .need_click { SecurityLog.note("code", "\(command) refused: \(code.rawValue)") }
        else { Log.info("code: \(command) refused, \(code.rawValue)") }
        reply(nil, code.rawValue)
    }

    // MARK: - Size

    /// Pictures have a limit of their own, so that a big one does not open the way for a big anything.
    static func isSmall(_ body: Body) -> Bool {
        guard let rest = size(body.filter { $0.key != "images" }), rest <= CodeLimit.requestWithoutImages else { return false }
        guard let images = body["images"] else { return true }
        return size(images).map { $0 + rest <= CodeLimit.request } ?? false
    }

    /// About as many bytes as it had as JSON. nil: nested deeper than any command needs.
    private static func size(_ value: Any, depth: Int = 0) -> Int? {
        guard depth < 6 else { return nil }
        var sum = 8
        switch value {
        case let text as String: sum += text.utf8.count
        case let list as [Any]: for part in list { guard let more = size(part, depth: depth + 1) else { return nil }; sum += more }
        case let set as Body: for (key, part) in set { guard let more = size(part, depth: depth + 1) else { return nil }; sum += more + key.utf8.count }
        default: break
        }
        return sum
    }

    // MARK: - Clicks

    /// Does this command belong to a click that is a little older? Once, for the same session, and never for an answer to a question.
    private func goesOn(_ command: String, _ body: Body) -> Bool {
        guard command != "code.answer", let id = body["session"] as? String, let began = chains.removeValue(forKey: id) else { return false }
        return now() - began <= CodeLimit.chainSeconds
    }

    private enum Gate { case free, here, click }

    /// `click` is for everything that lets the agent or the page do more than before.
    private func gate(_ command: String, _ body: Body) throws -> Gate {
        if CodeRule.all[command]?.click == true { return .click }
        let v = CodeValues(body: body)
        switch command {
        case "code.send", "code.aside", "code.helper.tell", "code.rules.set": return .here         // words that the agent follows
        case "code.goal.set": return ["create", "resume"].contains(v.text("action")) ? .here : .free
        case "code.preview.open": return v.has("port") ? .here : .free
        case "code.mode.set":
            guard let info = center.info(v.text("session")) else { throw CodeError(.not_now) }
            return v.mode.map { $0.rank > info.mode.rank } == true ? .click : .free
        case "code.prefs.set":
            let now = center.prefs, off = ["webSearch": now.webSearch, "checkPage": now.checkPage, "memory": now.memory].filter { !$0.value }.keys
            let isLooser = v.mode.map { $0.rank > now.mode.rank } == true || (now.onlyMac && v.flag("onlyMac") == false) || off.contains { v.flag($0) == true }
            return isLooser ? .click : .free
        case "code.project.trust": return v.flag("use") == true ? .click : .free
        case "code.skill.set", "code.server.set": return v.flag("on") == true ? .click : .free
        case "code.services.stop": return .click                // it ends a program, also one that another omp has started
        case "code.checks.run":
            guard let ids = v.texts("ids") else { return .free }
            let harmless = Set(center.lastChecks(v.text("session")).filter { !$0.onClick }.map(\.id))
            return harmless.isSuperset(of: ids) ? .free : .click
        case "code.answer":
            guard let ask = center.ask(v.text("session"), v.text("ask")) else { throw CodeError(.ask_gone) }
            guard v.has("because") else { return CodeBridge.gate(v, ask) }
            // The reason is a message to the agent, so somebody has to be there, as for `code.send`.
            guard CodeBridge.refuses(v, ask) else { throw CodeError(.bad_request) }
            return .here
        default: return .free
        }
    }

    private static func refuses(_ v: CodeValues, _ ask: CodeAsk) -> Bool {
        v.has("cancel") || v.flag("yes") == false || (v.has("value") && ask.options?.first { $0.value == v.text("value") }?.tone == .deny)
    }

    /// Refusing is always free. For an approval and a plan everything that is not a refusal counts as allowing.
    private static func gate(_ v: CodeValues, _ ask: CodeAsk) -> Gate {
        if refuses(v, ask) { return .free }
        if v.flag("yes") == true { return .click }
        guard v.has("value"), let option = ask.options?.first(where: { $0.value == v.text("value") }) else { return .here }
        switch option.tone {
        case .deny: return .free
        case .allow, .allowSession: return .click
        case .plain: return [.approve, .plan].contains(ask.kind) ? .click : .here
        }
    }

    // MARK: - The commands

    @MainActor private func run(_ command: String, _ v: CodeValues) async throws -> Any {
        let session = v.text("session"), project = v.text("project")
        switch command {
        case "code.hello": return center.hello(active: !readOnly()).json
        case "code.watch": return try center.watch(v.has("session") ? session : nil)?.json ?? NSNull()
        case "code.items": return try center.items(session, before: v.text("before"), limit: v.int("limit") ?? CodeLimit.items).json
        case "code.output": return try center.output(session, item: v.may("item")).json

        case "code.prefs.set":
            return center.setPrefs { prefs in
                prefs.mode = v.mode ?? prefs.mode
                prefs.model = v.may("model") ?? prefs.model
                prefs.thinking = v.may("thinking") ?? prefs.thinking
                prefs.contextCap = v.int("contextCap") ?? prefs.contextCap
                prefs.checksAuto = v.flag("checksAuto") ?? prefs.checksAuto
                prefs.onlyMac = v.flag("onlyMac") ?? prefs.onlyMac
                prefs.webSearch = v.flag("webSearch") ?? prefs.webSearch
                prefs.helpers = v.int("helpers") ?? prefs.helpers
                prefs.checkPage = v.flag("checkPage") ?? prefs.checkPage
                prefs.memory = v.flag("memory") ?? prefs.memory
            }.json
        case "code.omp.download": return center.download(latest: v.text("version") == "latest").json
        case "code.omp.cancel": return center.cancelDownload().json
        case "code.omp.look": return center.lookForOmp().json
        case "code.key.set": return try center.setKey(v.text("key")).json
        case "code.key.clear": return try center.setKey(nil).json
        case "code.omlx.find": return await center.findOmlx(port: v.int("port")).json
        case "code.omlx.load": return await center.load(model: v.text("model")).json
        case "code.omlx.open": return ["opened": await desk.openOmlx()]

        case "code.project.add":
            guard let folder = try await atDesk({ await $0.chooseFolder() }) else { return NSNull() }
            return try center.addProject(folder).json
        case "code.project.remove": return ["removed": try await removeProject(project)]
        case "code.project.trust": return try await center.setTrust(project, use: v.flag("use") ?? false).json
        case "code.session.new": return try center.newSession(project: project, name: v.may("name")).json
        case "code.session.rename": return try center.rename(session, v.text("name")).json
        case "code.session.delete": return ["removed": try await removeSession(session)]
        case "code.session.warm": return try await center.warm(session).json
        case "code.session.retry": return try await center.retry(session).json

        case "code.send":
            return ["item": try await center.send(session, CodeMessage(text: v.text("text"), images: v.images, point: v.point,
                                                                       when: CodeWhen(rawValue: v.text("when")) ?? .now))]
        case "code.stop": return ["waiting": try await center.stop(session).map(\.json)]
        case "code.queue.remove":
            guard let waiting = try await center.unqueue(session, v.text("id")) else { return ["removed": false] }
            return ["removed": true, "waiting": waiting.json] as Body
        case "code.answer":
            try await center.answer(session, v.text("ask"), v.reply, because: v.may("because"))
            return ["sent": true]
        case "code.mode.set": return try await center.set(session, mode: v.mode ?? .askFirst).json
        case "code.model.set": return try await center.set(session, model: v.text("model"), thinking: v.may("thinking")).json
        case "code.plan.set": return try await center.set(session, plan: v.flag("on") ?? false).json
        case "code.goal.set": return try await center.goal(session, v.goal).json
        case "code.compact": return ["started": try await center.compact(session)]
        case "code.aside": return ["id": try await center.aside(session, v.text("question"))]
        case "code.aside.stop": try await center.stopAside(session); return Body()
        case "code.helper.stop": return ["sent": try await center.helper(session, v.text("helper"), tell: nil)]
        case "code.helper.tell": return ["sent": try await center.helper(session, v.text("helper"), tell: v.text("text"))]
        case "code.commands": return ["commands": try await center.commands(session).map(\.json)]

        case "code.changes": return try await center.changes(session, v.int("request") ?? 0).json
        case "code.diff": return try await center.diff(session, v.int("request") ?? 0, v.text("path")).json
        case "code.restore.list": return ["points": try await center.points(project).map(\.json)]
        case "code.restore.look": return try await center.lookBack(project, v.int("request") ?? 0).json
        case "code.restore.go":
            return try await center.goBack(project, to: v.int("request") ?? 0, replaceYours: v.flag("replaceYours") ?? false).json
        case "code.checks.run": return ["checks": try await center.check(session, v.texts("ids")).map(\.json)]

        case "code.preview.find":
            var found = try await center.findPages(project)
            if !found.apps.isEmpty, let root = try? center.folder(project) { found.apps = found.apps.filter { desk.opens($0, in: root) == .app } }     // no button that would only fail
            return found.json
        case "code.preview.open":
            if let port = v.int("port") { return try center.openPreview(project, port: port).json }
            return try center.openPreview(project, path: v.text("path")).json
        case "code.preview.place": center.placePreview(v.rect, radius: v.number("radius"), visible: v.flag("visible") ?? false); return Body()
        case "code.preview.set":
            return center.setPreview(size: CodePreviewState.Size(rawValue: v.text("size")), point: v.flag("point"), reload: v.has("reload")).json
        case "code.preview.close": center.closePreview(); return Body()

        case "code.show":
            let folder: URL
            if let request = v.int("copy") { folder = try await center.saved(project, request) } else { folder = v.has("project") ? try center.folder(project) : center.ompFolder }
            if let error = desk.show(v.may("path"), in: folder) { throw error }
            return Body()
        case "code.open": return ["opened": try await open(project, v.text("path"))]
        case "code.pick":
            guard let info = center.info(session) else { throw CodeError(.not_now) }
            let folder = try? center.folder(info.project)
            return ["files": CodeFiles.picked(try await atDesk { await $0.chooseFiles(in: folder) }).map(\.json)]

        case "code.abilities": return try await center.abilities(v.may("project")).json
        case "code.skill.set": center.setSkill(v.text("name"), on: v.flag("on") ?? false); return Body()
        case "code.server.add": try center.addServer(v.server); return Body()
        case "code.server.set": try center.setServer(v.text("name"), on: v.flag("on") ?? false); return Body()
        case "code.server.remove": try center.removeServer(v.text("name")); return Body()
        case "code.rules": return try center.rules(v.may("project")).json
        case "code.rules.set": return try center.setRules(v.may("project"), v.text("text")).json
        case "code.services": return ["services": try await center.runningServices().map(\.json)]
        case "code.services.stop": return ["stopped": try await center.stopService(v.text("name"), folder: v.text("folder"))]
        case "code.memory": return ["entries": try center.lessons(project).map(\.json)]
        case "code.memory.remove": return ["removed": try center.forget(project, v.text("id"))]
        case "code.find": return center.find(v.text("text")).json
        case "code.picture": return try center.picture(session, v.text("item"), v.int("n") ?? 0).json
        case "code.git": return try await center.versions(project).json
        case "code.git.begin": return try await center.beginVersions(project, text: v.may("text")).json
        case "code.git.save": return try await center.saveVersion(project, v.text("text")).json
        default: throw CodeError(.bad_request)
        }
    }

    // MARK: - Panels, questions and Finder

    /// One panel or question at a time: a second one would hide behind the first.
    @MainActor private func atDesk<T>(_ work: @MainActor (CodeDesk) async -> T) async throws -> T {
        guard !deskBusy else { throw CodeError(.not_now) }
        deskBusy = true
        defer { deskBusy = false }
        return await work(desk)
    }

    @MainActor private func removeProject(_ id: String) async throws -> Bool {
        let project = try center.project(id)
        guard !center.isBusy(id) else { throw CodeError(.other_running) }
        let question = CodeQuestion(title: "Remove “\(project.name)” from Capiz?",
                                    message: "Its sessions and saved copies are deleted. The files in the folder stay as they are.",
                                    button: "Remove", kind: "code-project")
        guard try await atDesk({ await $0.confirm(question) }) else { return false }
        try await center.removeProject(id)                    // looks again whether something works in it
        return true
    }

    @MainActor private func removeSession(_ id: String) async throws -> Bool {
        guard let info = center.info(id) else { throw CodeError(.not_now) }
        let question = CodeQuestion(title: "Delete “\(CodeCenter.title(info))”?",
                                    message: "The conversation is deleted, and work that still goes on in it stops. The files of the project stay as they are.",
                                    button: "Delete", kind: "code-session")
        guard try await atDesk({ await $0.confirm(question) }) else { return false }
        try await center.removeSession(id)
        return true
    }

    /// A page goes to the browser. An app that was built here is a program, so there is a question first.
    @MainActor private func open(_ project: String, _ path: String) async throws -> Bool {
        guard let kind = desk.opens(path, in: try center.folder(project)) else { throw CodeError(.not_now) }
        if kind == .app {
            let question = CodeQuestion(title: "Open “\((path as NSString).lastPathComponent)”?",
                                        message: "This app was built in your project. It runs like any other app and can do what you can do on this Mac.",
                                        button: "Open", kind: "code-app")
            guard try await atDesk({ await $0.confirm(question) }) else { return false }
        }
        return await desk.start(path, in: try center.folder(project))       // both looked up again: the question may have been open for long
    }

    /// Before quitting, closing the window or loading the page again. The answer comes at once when nothing works. No task here:
    /// while a quit waits for its answer the main queue can stand still.
    func mayLeave(_ how: CodeLeaving, _ done: @escaping (Bool) -> Void) {
        guard let question = center.leaving(how) else { done(true); return }
        desk.confirmLeaving(question, done)
    }

    // MARK: - To the page

    /// The batch travels as a value, never as program text. The page's own answer is not waited for.
    static func push(_ batch: Body, into web: WKWebView?, _ done: @escaping (CodePush) -> Void) {
        guard let web else { done(.missing); return }
        let script = "const code = window.__hsCode; if (typeof code?.push !== 'function') return false; code.push(batch); return true;"
        web.callAsyncJavaScript(script, arguments: ["batch": batch], in: nil, in: .page) { result in
            switch result {
            case .success(let taken): done(taken as? Bool == true ? .taken : .missing)
            case .failure: done(.failed)
            }
        }
    }
}

/// The values of a payload that `CodeRule` has accepted.
private struct CodeValues {
    let body: [String: Any]

    func has(_ key: String) -> Bool { body[key].map { !($0 is NSNull) } ?? false }
    func may(_ key: String) -> String? { body[key] as? String }
    func text(_ key: String) -> String { may(key) ?? "" }
    func texts(_ key: String) -> [String]? { body[key] as? [String] }
    func flag(_ key: String) -> Bool? { CodeField.bool(body[key]) }
    func int(_ key: String) -> Int? { CodeField.int(body[key]) }
    func number(_ key: String) -> Double { CodeField.number(body[key]) ?? 0 }

    var mode: CodeMode? { may("mode").flatMap(CodeMode.init(rawValue:)) }
    var rect: CGRect { CGRect(x: number("x"), y: number("y"), width: max(0, number("w")), height: max(0, number("h"))) }
    var images: [CodeImage] {
        (body["images"] as? [[String: Any]] ?? []).compactMap { image in
            guard let mime = image["mime"] as? String, let base64 = image["base64"] as? String else { return nil }
            return CodeImage(mime: mime, base64: base64)
        }
    }
    var point: CodePoint? {
        guard let point = body["point"] as? [String: Any] else { return nil }
        let v = CodeValues(body: point)
        return CodePoint(tag: v.text("tag"), selector: v.text("selector"), text: v.text("text"),
                         rect: (point["rect"] as? [Any] ?? []).compactMap(CodeField.number))
    }
    var reply: CodeReply {
        if let yes = flag("yes") { return .yes(yes) }
        if let value = may("value") { return .value(value) }
        if let data = body["data"] as? [String: Any] { return .form(data) }
        return .cancel
    }
    /// One that the owner adds, so it is his and on.
    var server: CodeServer {
        CodeServer(name: text("name"), kind: may("kind").flatMap(CodeServer.Kind.init(rawValue:)) ?? .program, target: text("target"), args: texts("args"),
                   on: true, from: .own)
    }
    var goal: CodeGoalStep {
        switch text("action") {
        case "create": return .create(objective: text("objective"), budget: int("budget"))
        case "resume": return .resume
        case "drop": return .drop
        default: return .pause
        }
    }
}

// MARK: - The Mac around the page

/// Panels, questions, Finder and other apps: everything that has no place in a test.
protocol CodeDesk: AnyObject {
    @MainActor func chooseFolder() async -> URL?
    @MainActor func chooseFiles(in folder: URL?) async -> [URL]
    @MainActor func confirm(_ question: CodeQuestion) async -> Bool
    func confirmLeaving(_ question: CodeQuestion, _ done: @escaping (Bool) -> Void)
    /// Without a path the folder itself.
    func show(_ path: String?, in folder: URL) -> CodeError?
    func opens(_ path: String, in folder: URL) -> CodeFiles.Opens?
    @MainActor func start(_ path: String, in folder: URL) async -> Bool
    /// The oMLX app itself, for example to look up its key.
    @MainActor func openOmlx() async -> Bool
}

/// With the dev harness nothing leaves Capiz: panels are answered by it, and what would be opened is only noted.
final class CodeMacDesk: CodeDesk {
    private let window: () -> NSWindow?
    /// The harness's answer for the next panel.
    var devChoice: () -> [URL]? = { nil }

    init(window: @escaping () -> NSWindow?) {
        self.window = window
        guard DevHarness.isEnabled else { return }
        CodeFiles.reveal = { DevHarness.recordOpen(path: $0.path, op: "code.show") }
        CodeFiles.launch = { url, _ in DevHarness.recordOpen(path: url.path, op: "code.open"); return true }
    }

    @MainActor func chooseFolder() async -> URL? {
        await choose { panel in
            panel.canChooseFiles = false
            panel.canChooseDirectories = true
            panel.canCreateDirectories = true
            panel.allowsMultipleSelection = false
            panel.message = "Choose the folder of your project."
            panel.prompt = "Add Project"
        }.first
    }

    @MainActor func chooseFiles(in folder: URL?) async -> [URL] {
        await choose { panel in
            panel.canChooseFiles = true
            panel.canChooseDirectories = false
            panel.allowsMultipleSelection = true
            panel.directoryURL = folder
        }
    }

    @MainActor private func choose(_ setUp: (NSOpenPanel) -> Void) async -> [URL] {
        if DevHarness.isEnabled { return devChoice() ?? [] }
        let panel = NSOpenPanel()
        setUp(panel)
        let window = window()
        return await withCheckedContinuation { done in
            let end: (NSApplication.ModalResponse) -> Void = { done.resume(returning: $0 == .OK ? panel.urls : []) }
            if let window, window.isVisible { panel.beginSheetModal(for: window, completionHandler: end) } else { panel.begin(completionHandler: end) }
        }
    }

    @MainActor func confirm(_ question: CodeQuestion) async -> Bool {
        await withCheckedContinuation { done in ask(question) { done.resume(returning: $0) } }
    }

    func confirmLeaving(_ question: CodeQuestion, _ done: @escaping (Bool) -> Void) {
        guard DevHarness.isEnabled else { ask(question, done); return }
        let answer = DevHarness.takeConfirmAnswer() ?? false        // `ConfirmPrompt` would answer over the main queue
        DevHarness.recordConfirm(kind: question.kind, title: question.title, message: question.message, answer: answer)
        done(answer)
    }

    private func ask(_ question: CodeQuestion, _ done: @escaping (Bool) -> Void) {
        ConfirmPrompt.ask(window: window(), title: question.title, message: question.message, confirmTitle: question.button, kind: question.kind,
                          completion: done)
    }

    func show(_ path: String?, in folder: URL) -> CodeError? { CodeFiles.show(path, in: CodeFiles.real(folder) ?? folder) }
    func opens(_ path: String, in folder: URL) -> CodeFiles.Opens? { CodeFiles.opens(path, in: folder) }
    @MainActor func start(_ path: String, in folder: URL) async -> Bool { await CodeFiles.start(path, in: folder) }

    @MainActor func openOmlx() async -> Bool {
        if DevHarness.isEnabled { DevHarness.recordOpen(path: CodeOmlx.app, op: "code.omlx.open"); return true }
        guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: CodeOmlx.app) else { return false }
        return await CodeFiles.launch(app, .app)
    }
}
