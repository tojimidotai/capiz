import Foundation

// Plays the recorded frames against the real session: what the owner did in the recording is done through the session's own functions,
// and what omp said comes at the recorded time. Then the result is compared with `expected/`.

struct Scene {
    struct Line { var at: Int64; var into: [String: Any]?; var out: [String: Any]?; var files: [String: Any]? }
    let name: String
    var lines: [Line] = []

    /// `shop` takes the place of the project folder in the recording, `omp` that of omp's folder for the session.
    init(_ file: URL, shop: String, omp: String) {
        name = file.deletingPathExtension().lastPathComponent
        let text = try! String(contentsOf: file, encoding: .utf8)
            .replacingOccurrences(of: "/Users/me/Projects/shop", with: shop)
            .replacingOccurrences(of: "/Users/me/Library/Application Support/Capiz/code/sessions/omp", with: omp)
        for line in text.split(separator: "\n").dropFirst() {
            let line = try! JSONSerialization.jsonObject(with: Data(line.utf8)) as! [String: Any]
            lines.append(Line(at: (line["at"] as? NSNumber)?.int64Value ?? 0, into: line["in"] as? [String: Any], out: line["out"] as? [String: Any],
                              files: line["files"] as? [String: Any]))
        }
    }
}

@MainActor final class Player {
    let desk = Desk(), scene: Scene
    private var ids: [String: String] = [:]             // the recording's id of a command -> ours
    private var replies: [String: FakeLink.Reply] = [:]
    private var plain: [String: String] = [:]           // commands that the session does not send: id -> type
    private var written: [String: String] = [:]         // what the model wrote into plan files
    private var questions: [String] = []                // omp's ids, in the order in which they came
    private var notes: [String] = []                    // what the answers to the owner's actions were
    private var from: Int64 = 0, place = 0

    init(_ file: URL) {
        scene = Scene(file, shop: desk.shop.path, omp: desk.folder.appendingPathComponent("omp").path)
        desk.host.models += scene.lines.compactMap { $0.into?["modelId"] as? String }
    }

    private func type(_ frame: [String: Any]?) -> String { frame?["type"] as? String ?? "" }

    func play() async {
        let link = desk.link
        // The hello is the business of the link. Its two answers are in the recording.
        let first = scene.lines.firstIndex { type($0.into) == "get_available_models" }.map { $0 + 1 } ?? 0
        let states = scene.lines.enumerated().filter { type($0.element.out) == "response" && $0.element.out?["command"] as? String == "get_state" }
        link.state = states.first.map { data($0.element.out!) } ?? [:]
        // The session asks for it after each request. The next answer in the recording tells how it was then.
        link.nextState = { [unowned self] in (states.first { $0.offset > place } ?? states.last).map { data($0.element.out!) } ?? [:] }
        let entries = scene.lines.compactMap(\.out).filter { $0["command"] as? String == "get_branch_messages" }.flatMap { data($0)["messages"] as? [[String: Any]] ?? [] }
        await desk.ready()
        from = desk.clock.ms - (scene.lines.first?.at ?? 0)
        var batch: [[String: Any]] = [], at: Int64 = 0
        place = first
        func flush() async {
            if !batch.isEmpty { link.onFrames?(batch); batch = [] }
            await desk.rest()
        }
        for line in scene.lines[first...] {
            if line.at != at { await flush() }
            at = line.at
            place += 1
            if from + at > desk.clock.ms { desk.clock.advance(from + at - desk.clock.ms); await desk.rest() }
            if let files = line.files { changed(files) }
            if let command = line.into { await flush(); await act(command) }
            guard let frame = line.out, type(frame) != "ready" else { continue }
            if type(frame) == "response" { await flush(); await answer(frame); continue }
            keepPlan(frame)
            if type(frame) == "message_start", let text = Frame.words(frame), let entry = entries.first(where: { $0["text"] as? String == text }) { link.messages.append(entry) }
            if type(frame) == "extension_ui_request", ["select", "confirm", "input", "editor", "form"].contains(frame["method"] as? String), let id = frame["id"] as? String { questions.append(id) }
            batch.append(mapped(frame))
        }
        await flush()
        await desk.until("the end of \(scene.name)") { !desk.session.busy && !desk.session.live.tidying && replies.isEmpty }
        await desk.wait(1_000)
        desk.compare(scene.name)
    }

    private func data(_ frame: [String: Any]) -> [String: Any] { frame["data"] as? [String: Any] ?? [:] }

    private func changed(_ files: [String: Any]) {
        for name in files.keys.sorted() where !desk.restore.changed.contains(where: { $0.path == name }) { desk.restore.changed.append(CodeChange(path: name, kind: .added)) }
    }

    /// omp would have written the plan.
    private func keepPlan(_ frame: [String: Any]) {
        if type(frame) == "tool_execution_start", let args = frame["args"] as? [String: Any], let path = args["path"] as? String, path.hasPrefix("local://") {
            written[String(path.dropFirst(8))] = args["content"] as? String
        }
        guard let file = frame["planFilePath"] as? String, file.hasPrefix("/"), let text = written[(file as NSString).lastPathComponent] else { return }
        try! FileManager.default.createDirectory(atPath: (file as NSString).deletingLastPathComponent, withIntermediateDirectories: true)
        try! text.write(toFile: file, atomically: true, encoding: .utf8)
    }

    private func mapped(_ frame: [String: Any]) -> [String: Any] {
        guard type(frame) == "prompt_result", let id = frame["id"] as? String else { return frame }
        var frame = frame
        frame["id"] = ids[id] ?? id
        return frame
    }

    private func answer(_ frame: [String: Any]) async {
        let id = frame["id"] as? String ?? "", data = data(frame), good = frame["success"] as? Bool == true
        guard let reply = replies.removeValue(forKey: id) else { return }
        reply(good ? .success(data) : .failure(CodeError(.not_now, detail: frame["error"] as? String)))
        await desk.rest()
    }

    // MARK: What the owner did

    private func act(_ command: [String: Any]) async {
        let session = desk.session, id = command["id"] as? String ?? "", kind = type(command)
        let text = command["message"] as? String ?? ""
        switch kind {
        case "extension_ui_response":
            guard let place = questions.firstIndex(of: id), place < desk.page.asked.count, case let ask = desk.page.asked[place] else { return check(false, "\(scene.name): an answer without a question") }
            let reply: CodeReply = command["cancelled"] != nil ? .cancel : (command["value"] as? String).map { .value($0) }
                ?? (command["confirmed"] as? Bool).map { .yes($0) } ?? .form(command["data"] as? [String: Any] ?? [:])
            do { try await session.answer(ask.id, reply) } catch { check(false, "\(scene.name): the answer was refused: \(error)") }
            let sent = desk.link.take(kind)?.command
            eq(NSDictionary(dictionary: sent ?? [:]), NSDictionary(dictionary: command), "\(scene.name): the answer as omp gets it")
            return
        case "prompt" where command["streamingBehavior"] == nil:
            if session.live.phase == .working { plain[id] = kind; return }          // the recording tries what a session never does
            await desk.until("\(scene.name): idle before “\(text)”") { !session.busy && !session.live.tidying }
            desk.restore.changed = []
            let images = (command["images"] as? [[String: Any]] ?? []).map { CodeImage(mime: $0["mimeType"] as! String, base64: $0["data"] as! String) }
            run("send") { _ = try await session.send(CodeMessage(text: text, images: images)) }
        case "prompt":
            let when: CodeWhen = command["streamingBehavior"] as? String == "steer" ? .now : .after
            run("send \(when)") { _ = try await session.send(CodeMessage(text: text, when: when)) }
        case "abort_and_restore_queue": run("stop") { self.note("back: \(await session.stop().map(\.text))") }
        case "remove_queued_message":
            let queued = session.live.queue.first { $0.text == text }?.id ?? ""
            run("unqueue") { self.note("unqueued: \(await session.unqueue(queued)?.text ?? "-")") }
        case "goal":
            let op = command["op"] as? String
            if op == "get" { plain[id] = kind; return }
            if op == "resume" || op == "create" { await desk.until("idle before the goal") { !session.busy } }
            let step: CodeGoalStep = op == "create" ? .create(objective: command["objective"] as! String, budget: command["token_budget"] as? Int)
                : op == "pause" ? .pause : op == "resume" ? .resume : .drop
            run("goal") { try await session.goal(step) }
        case "btw": run("aside") { _ = try await session.aside(command["question"] as! String) }
        case "btw_cancel": run("stop aside") { await session.stopAside() }
        case "compact":
            await desk.until("idle before tidying up") { !session.busy }
            run("compact") { _ = try await session.compact() }
        case "set_model": run("model") { try await session.set(model: command["modelId"] as! String, thinking: nil) }
        case "set_thinking_level": run("thinking") { try await session.set(model: session.info.model, thinking: command["level"] as? String) }
        case "steer_subagent", "cancel_subagent":
            let helper = session.live.helpers.first { $0.name == command["subagentId"] as? String }?.id ?? ""
            run(kind) { self.note("\(kind): \(try await session.helper(helper, tell: command["message"] as? String))") }
        case "navigate_tree":
            await desk.until("idle before going back") { !session.busy }
            let request = desk.items.last { if case .user = $0.body { return true } else { return false } }!.request
            run("back") { await session.wentBack(to: request, entry: command["entryId"] as? String) }
        case "get_available_commands": run("commands") { self.note("\(try await session.commands().count) commands") }
        default: plain[id] = kind; return
        }
        // The aside that omp refuses is refused by the session itself.
        if kind == "btw", session.asks.isEmpty { await desk.rest(); if !desk.link.waiting.contains(where: { type($0.command) == kind }) { plain[id] = kind; return } }
        await desk.until("\(scene.name): \(kind) \(text)") { desk.link.waiting.contains { type($0.command) == kind } }
        guard let mine = desk.link.take(kind) else { return }
        var same = mine.command
        same["id"] = id
        eq(NSDictionary(dictionary: same), NSDictionary(dictionary: command), "\(scene.name): the command as omp gets it")
        ids[id] = mine.command["id"] as? String
        replies[id] = mine.reply
    }

    private func note(_ text: String) { notes.append(text) }
    private func run(_ what: String, _ body: @escaping () async throws -> Void) {
        Task { @MainActor in do { try await body() } catch { note("\(what): \((error as? CodeError)?.code.rawValue ?? "?") \((error as? CodeError)?.detail ?? "")") } }
    }

    // MARK: What came of it

    func summary() -> String {
        Show.places = [(desk.shop.path, "SHOP"), (desk.folder.appendingPathComponent("omp").path, "OMP")]
        var out = Show.items(desk.items)
        if let model = desk.link.sent.last(where: { type($0) == "prompt" })?["images"] { out.append("# pictures for omp: \((model as? [Any])?.count ?? 0)") }
        out += desk.page.asked.enumerated().map { at, ask in "? \(Show.ask(ask)) -> \(desk.page.gone.first { $0.id == ask.id }?.why.rawValue ?? "open")" }
        out += notes.map { "# \($0)" }
        out += desk.page.drafts.map { "# draft: \($0)" }
        for aside in Dictionary(grouping: desk.page.asides, by: \.id).sorted(by: { ($0.key.count, $0.key) < ($1.key.count, $1.key) }) {
            out.append("# aside: \(aside.value.compactMap(\.add).joined()) \(aside.value.contains { $0.done } ? "done" : "open")\(aside.value.compactMap(\.error).map { " \($0)" }.joined())")
        }
        out.append("# phases: \(desk.page.phases.map(\.rawValue).joined(separator: " "))")
        out.append("# copies: \(desk.restore.log.joined(separator: ", "))")
        let live = desk.session.live
        out += live.todos.map { "# to-do \($0.name): \($0.tasks.map { "\($0.text) (\($0.state))" }.joined(separator: ", "))" }
        out += live.helpers.map { "# helper \($0.name): \($0.state) \($0.note ?? "") | \($0.task ?? "-") | steps \($0.steps ?? -1)" }
        if let goal = live.goal { out.append("# goal: \(goal.objective) (\(goal.state))") }
        let info = desk.session.info
        out.append("# session: \(info.name), \(info.model), \(info.thinking), plan \(live.plan.on), steps \(live.steps), last \(info.last.map { "\($0.request) \($0.state) files \($0.files)" } ?? "-")\(info.cloud.map { ", cloud \($0)" } ?? "")")
        return out.joined(separator: "\n") + "\n"
    }
}

/// Items as short lines, for `expected/`.
enum Show {
    /// Paths of this Mac, and what stands for them.
    static var places: [(String, String)] = []
    static func items(_ items: [CodeItem]) -> [String] { items.map(line) }

    static func short(_ text: String, _ max: Int = 90) -> String {
        let one = places.reduce(text) { $0.replacingOccurrences(of: $1.0, with: $1.1) }.replacingOccurrences(of: "\n", with: "⏎")
        return one.count > max ? "\(one.prefix(max))…(\(one.count))" : one
    }
    private static func line(_ item: CodeItem) -> String {
        let head = "\(item.request)\(item.gone == true ? " gone" : "") "
        switch item.body {
        case .user(let v): return head + "user      \(short(v.text))\(v.images.map { " +\($0) images" } ?? "")"
        case .thinking(let v): return head + "thinking  \(short(v.text))\(v.done ? "" : " …")"
        case .answer(let v): return head + "answer    \(short(v.text)) [\(v.end?.rawValue ?? "")]\(v.done ? "" : " …")"
        case .step(let v):
            let numbers = v.add.map { " +\($0) -\(v.del ?? 0)" } ?? ""
            return head + "step      \(v.tool)\(v.real.map { " (\($0))" } ?? "") \(v.state.rawValue) | \(short(v.title)) | \(short(v.target ?? "-"))\(numbers)\(v.long ? " long" : "")\(v.pictures.map { " +\($0) pictures" } ?? "")\(v.tail.map { " | \(short($0, 60))" } ?? "")"
        case .notice(let v) where v.mark != nil: return head + "\(v.mark!.rawValue) from \(v.before ?? -1) to \(v.after ?? -1) tokens"
        case .notice(let v): return head + "notice    \(v.level.rawValue) \(v.code?.rawValue ?? "")\(v.text.map { " \(short($0))" } ?? "")"
        case .result(let v): return head + "result    \(v.state.rawValue) files \(v.files) point \(v.point) checks \(v.checks.map { "\($0.id):\($0.state.rawValue)" }.joined(separator: ",")) | \(short(v.summary))"
        }
    }
    static func ask(_ ask: CodeAsk) -> String {
        var parts = ["\(ask.kind.rawValue) “\(short(ask.title))”"]
        if ask.item != nil { parts.append(ask.inside == true ? "inside a step" : "at a step") }
        if let tool = ask.tool { parts.append("tool \(tool)") }
        if let command = ask.command { parts.append("command \(short(command)) in \(ask.folder ?? "?")") }
        if let diffs = ask.diffs { parts.append(diffs.map { "diff \($0.path): \(short($0.text))" }.joined(separator: "; ")) }
        if let detail = ask.detail { parts.append("detail \(short(detail))") }
        if ask.cut == true { parts.append("cut") }
        if let plan = ask.plan { parts.append("plan \(short(plan.text))\(plan.cut ? " cut" : "")") }
        if let options = ask.options { parts.append(options.map { "\($0.label)=\($0.tone.rawValue)\($0.on.map { $0 ? "+" : "-" } ?? "")\($0.about.map { " (\($0))" } ?? "")" }.joined(separator: "/")) }
        if ask.many == true { parts.append("many") }
        for (name, value) in [("message", ask.message), ("hint", ask.hint), ("preset", ask.preset), ("html", ask.html)] { if let value { parts.append("\(name) \(short(value))") } }
        if ask.long == true { parts.append("long") }
        if ask.secret == true { parts.append("secret") }
        if ask.until != nil { parts.append("ends by itself") }
        return parts.joined(separator: ", ")
    }
}
