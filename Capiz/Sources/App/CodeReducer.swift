import Foundation

/// Turns the frames of omp into what the page shows: items, questions and the live line. Pure: no clock, no disk, no process.
/// When a request begins and when it is over is the business of `CodeSession`; this file only knows what happened inside it.
/// Written against the recorded frames in `tests/code/fixtures`, not against omp's documents. Unknown frames and fields are ignored.
struct CodeReducer: CodeReducing {
    /// A message of the owner on its way to the model.
    struct Message {
        var id: String                      // the item gets this id; while the message waits, its line in the queue has it too
        var text: String                    // as he typed it
        var sent: String                    // as omp gets it, with what he pointed at
        var images: [CodeImage] = []
        var point: CodePoint? = nil
        var when: CodeWhen = .now
        var shown = false                   // its item is there already
        var queued = false
        var taken = false                   // omp said that it has it
        var unsure = false                  // or it said nothing for a long time
    }

    let session: String
    /// The real path of the project; paths below it are shown without it.
    let project: String
    /// Reads the file of a plan (`CodeSession` checks where it lies). nil: the page shows the few lines that omp sent along.
    var readPlan: (String) -> CodeAsk.Plan? = { _ in nil }

    private(set) var live = CodeLive()
    private(set) var asks: [CodeAsk] = []
    /// The number that new items get. 0 = belongs to no request.
    private(set) var request = 0
    /// Set by `CodeSession` as soon as the owner stops the request: what breaks off now did not fail.
    var stopping = false
    /// omp waits with the loop: after "Stop" and after an error.
    private(set) var loopPaused = false
    /// "provider/model" while another model answers than one that Capiz gave omp: for the agent itself, or for a helper that works.
    var cloud: String? { answering ?? live.helpers.lazy.filter { $0.state == .working }.compactMap { theirs[$0.id] }.first }
    /// Older parts were shortened, and only omp's next state says how much is left.
    var isMeasuring: Bool { shortened != nil }

    // The end of the model's last message, for the result of the request.
    private(set) var lastEnd: String?       // omp's stopReason
    private(set) var lastError: String?
    private(set) var lastAnswer = ""
    /// The whole text of steps that ended: item and text. `CodeSession` takes and saves them.
    private(set) var outputs: [(item: String, text: String)] = []
    /// What the agent saw in steps that ended. `CodeSession` takes and saves it.
    private(set) var pictures: [(item: CodeItem, found: [Picture])] = []
    /// A picture as omp gives it: its data (base64), or the place of the file that was read.
    enum Picture { case data(String), file(String) }

    /// Capiz's own tool, see `CodeSession.called`.
    static let pageTool = "check_page"

    private struct Block { var item: CodeItem?; var text = ""; var began: Int64; var thinks: Bool; var done = false }
    private struct Step {
        var item: CodeItem
        var args: [String: Any] = [:]
        var began: Int64
        var partial = ""                    // the arguments while the model writes them
        var output = ""
        var ended = false
        var background = false              // omp said "ended", but the command goes on
        var refused = false
    }
    private struct Asked { var frame: String; var method: String; var call: String?; var early = false }
    private struct Aside { var id: String; var record: String?; var text = "" }

    private let stamp: String
    private var count = 0
    private var blocks: [String: Block] = [:]           // "<message>#<place in it>"
    private var steps: [String: Step] = [:]             // by omp's id of the call
    private var asked: [String: Asked] = [:]            // by our id of the question
    private var messages: [Message] = []                // sent, not yet seen in the conversation
    private var later: [CodeLive.Queued] = []           // waits in Capiz, not in omp, see `wait`
    private var helpers: [String: String] = [:]         // omp's name -> our id
    private var answering: String?                      // see `cloud`: the model of the agent itself
    private var theirs: [String: String] = [:]          // and those of helpers, by our id
    private var shortened: CodeItem?                    // see `isMeasuring`
    private var aside: Aside?
    private var again: [CodeItem] = []                  // texts of an answer that broke off; the next try takes their places
    private var small: [CodeItem] = []                  // messages and notices of this request, see `detach`

    /// `stamp` makes the ids different from those of earlier runs of Capiz: a-z, 0-9, at most 30 characters.
    init(session: String, project: String, stamp: String) {
        self.session = session; self.project = project; self.stamp = stamp
    }

    // MARK: - From CodeSession

    /// A request begins. `message` is nil for a goal.
    mutating func begin(_ n: Int, _ message: Message?, at: Int64) -> [CodeEvent] {
        request = n
        stopping = false
        lastEnd = nil; lastError = nil; lastAnswer = ""
        again = []; small = []; messages = []; later = []
        steps = steps.filter { $0.value.background }
        let working = Set(live.helpers.filter { $0.state == .working }.map(\.id))
        helpers = helpers.filter { working.contains($0.value) }
        theirs = theirs.filter { working.contains($0.key) }
        var events = change {
            $0.since = at; $0.steps = 0; $0.retry = nil; $0.queue = []
            $0.helpers.removeAll { !working.contains($0.id) }
            if $0.goal?.state == .done { $0.goal = nil }
            if !$0.todos.contains(where: { $0.tasks.contains { $0.state == .open || $0.state == .now } }) { $0.todos = [] }
        }
        if var message {
            message.shown = true
            messages = [message]
            events.append(add(.user(user(message)), at: at, id: message.id))
        }
        return events
    }

    /// omp works on by itself: that belongs to the last request.
    mutating func reopen(_ n: Int, at: Int64) -> [CodeEvent] {
        request = n
        stopping = false
        lastEnd = nil; lastError = nil
        return change { $0.since = at }
    }

    /// The owner sent something while omp works.
    mutating func expect(_ message: Message) { messages.append(message) }
    mutating func forget(_ id: String) { messages.removeAll { $0.id == id } }
    func message(_ id: String) -> Message? { messages.first { $0.id == id } }
    mutating func taken(_ id: String, unsure: Bool = false) {
        for i in messages.indices where messages[i].id == id { messages[i].taken = true; messages[i].unsure = unsure }
    }

    /// A message that waits for the end of the request in Capiz itself: it stays in the list, whatever omp says about its own. nil: none.
    mutating func wait(_ message: Message?) -> [CodeEvent] {
        let old = later.map(\.id), new = message.map { [CodeLive.Queued(id: $0.id, text: $0.text, when: .after)] } ?? []
        later = new
        return change { $0.queue.removeAll { old.contains($0.id) }; $0.queue += new }
    }

    /// The request is over: what omp had taken and never showed was not read by the model. After a proper end only what it said nothing about.
    mutating func takeUnread(all: Bool) -> [Message] {
        let found = messages.filter { !$0.shown && $0.taken && (all || $0.unsure) }
        messages.removeAll { message in found.contains { $0.id == message.id } }
        return found
    }

    /// Nothing of the agent changes files at this moment: no step runs and no helper works. A command that goes on in the background may
    /// still write; nobody can tell its files from the owner's, and his must never be lost.
    var rests: Bool {
        !live.helpers.contains { $0.state == .working } && !asks.contains { $0.inside == true } && !steps.values.contains { step in
            guard !step.ended, case .step(let body) = step.item.body else { return false }
            return body.state != .writing && body.state != .waiting && body.tool != "ask"
        }
    }

    /// omp did this one without the model, so it will not come back as a message.
    mutating func show(_ id: String, at: Int64) -> [CodeEvent] {
        guard let message = message(id), !message.shown else { return [] }
        forget(id)
        return [add(.user(user(message)), at: at, id: id)]
    }

    /// A message that was taken back by omp's stop: the owner's own version of it, once.
    mutating func takeBack(_ sent: String, _ when: CodeWhen) -> CodeWaiting {
        guard let at = messages.firstIndex(where: { $0.sent == sent && !$0.shown }) else { return CodeWaiting(text: sent, when: when) }
        let message = messages.remove(at: at)
        return CodeWaiting(text: message.text, images: message.images.isEmpty ? nil : message.images, when: when)
    }

    mutating func change(_ body: (inout CodeLive) -> Void) -> [CodeEvent] {
        let old = live
        body(&live)
        let set = live.changes(from: old)
        return set.isEmpty ? [] : [.live(session: session, set: set)]
    }

    mutating func notice(_ level: CodeItem.Notice.Level, _ text: String?, code: CodeErrorCode? = nil, at: Int64) -> CodeEvent {
        add(.notice(.init(level: level, text: text, code: code)), at: at)
    }

    /// A new id: `i` items, `q` questions, `h` helpers, `b` asides.
    mutating func newId(_ kind: String = "i") -> String {
        count += 1
        return "\(kind)-\(stamp)-\(count)"
    }

    /// The owner answered. `refused`: the step will not run.
    mutating func answered(_ id: String, refused: Bool, at: Int64) -> [CodeEvent] { closeAsk(id, .answered, refused: refused, at: at) }

    mutating func closeAsks(_ why: CodeEvent.Gone, at: Int64) -> [CodeEvent] {
        asks.map(\.id).flatMap { closeAsk($0, why, refused: false, at: at) }
    }

    /// omp's id of the question and the kind of its answer.
    func frame(of ask: String) -> (id: String, method: String)? { asked[ask].map { ($0.frame, $0.method) } }

    /// omp is quiet or gone: nothing of this request may stay half done.
    mutating func finish(stopped: Bool, at: Int64) -> [CodeEvent] {
        var events: [CodeEvent] = []
        for key in blocks.keys.sorted(by: Self.inOrder) { events += endBlock(key, text: nil, end: stopped ? .aborted : nil, at: at) }
        blocks = [:]
        for (call, step) in steps.sorted(by: { Self.inOrder($0.value.item.id, $1.value.item.id) }) where !step.ended || step.background {
            // A command that still runs although omp is quiet was started to stay, for example a server.
            events += endStep(call, step.background && !stopped ? .done : .stopped, at: at)
        }
        let later = later
        return events + change { live in
            live.retry = nil; live.queue = later; live.tidying = false
            for i in live.helpers.indices where live.helpers[i].state == .working { live.helpers[i].state = stopped ? .stopped : .done }
        }
    }

    /// omp has ended: what only it knew is gone.
    mutating func ompGone(at: Int64) -> [CodeEvent] {
        let later = later
        answering = nil; theirs = [:]; shortened = nil
        return change { $0.loop = false; $0.tidying = false; $0.retry = nil; $0.queue = later; $0.plan.on = false } + closeAside(.stopped_itself)
    }

    /// Nothing came of the request: a command that needed no model, or (`gone`) one that was stopped before omp had it. Its lines belong
    /// to no request then, and its number is free again.
    mutating func detach(gone: Bool = false) -> [CodeEvent] {
        defer { small = []; messages = []; request = 0; shortened?.request = 0 }
        return small.map { item in
            var item = item
            item.request = 0
            if gone { item.gone = true }
            return .item(session: session, item)
        }
    }

    /// What is on the page but not final, oldest first.
    var unfinished: [CodeItem] {
        let texts = blocks.keys.sorted(by: Self.inOrder).compactMap { key -> CodeItem? in
            guard let block = blocks[key], !block.done, var item = block.item else { return nil }
            item.body = block.thinks ? .thinking(.init(text: block.text, done: false)) : .answer(.init(text: block.text, done: false))
            return item
        }
        let running = steps.values.filter { !$0.ended || $0.background }.map(\.item)
        return (texts + running).sorted { ($0.at, $0.id.count, $0.id) < ($1.at, $1.id.count, $1.id) }
    }

    /// What comes now belongs to no request.
    mutating func leave() { request = 0; small = []; messages = [] }

    mutating func takeOutputs() -> [(item: String, text: String)] { defer { outputs = [] }; return outputs }
    mutating func takePictures() -> [(item: CodeItem, found: [Picture])] { defer { pictures = [] }; return pictures }

    /// The whole text of a step that still runs.
    func output(_ item: String) -> String? {
        steps.values.first { $0.item.id == item && (!$0.ended || $0.background) }.map(whole)
    }

    /// The answer of `get_state`.
    mutating func apply(state: [String: Any]) -> [CodeEvent] {
        if state.keys.contains("loop") { loopPaused = Self.pauses(state["loop"]) }
        if let model = state["model"] as? [String: Any] { hear(model["provider"], model["id"]) }
        let left = measured(int((state["contextUsage"] as? [String: Any])?["tokens"]))
        shortened = nil                     // a state without a size: then nobody knows it
        return left + change { live in
            if let usage = state["contextUsage"] as? [String: Any], let max = int(usage["contextWindow"]), max > 0 {
                live.context = Self.context(int(usage["tokens"]) ?? 0, of: max)
            }
            if let on = state["planModeEnabled"] as? Bool { live.plan.on = on }
            if let phases = state["todoPhases"] as? [[String: Any]], !phases.isEmpty { live.todos = Self.todos(phases) }
            if state.keys.contains("goal") {
                let goal = Self.goal((state["goal"] as? [String: Any])?["goal"])
                if goal != nil || live.goal?.state != .done { live.goal = goal }        // a reached goal stays until the next request
            }
            if state.keys.contains("loop") { live.loop = state["loop"] is [String: Any] }
        }
    }

    // MARK: The model and the size

    private mutating func hear(_ provider: Any?, _ model: Any?) {
        guard let provider = provider as? String, let model = model as? String else { return }
        answering = Self.foreign("\(provider)/\(model)")
    }

    /// omp also writes "provider/model", sometimes with how much it thinks behind it. nil: one that Capiz gave omp. Those of another engine are called
    /// "omlx" there too, see `OmpSettings.models`.
    private static func foreign(_ name: String) -> String? {
        guard !starts(name, "omlx/") else { return nil }
        let level = name.lastIndex(of: ":").map { String(name[name.index(after: $0)...]) } ?? ""
        return line(codeThinkingLevels.contains(level) ? String(name.dropLast(level.count + 1)) : name, 200)
    }

    /// One shortening has ended. Of the ways that omp tries one after the other only the one that worked leaves a mark.
    private mutating func shortening(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        let events = change { $0.tidying = false }, result = frame["result"] as? [String: Any]
        // omp's automatic way "shake" has no result to tell of.
        guard frame["aborted"] as? Bool != true, frame["skipped"] as? Bool != true, !(frame["errorMessage"] is String),
              result != nil || frame["type"] as? String == "auto_compaction_end" else { return events }
        let mark = CodeItem.Notice(level: .info, mark: .shortened, before: int(result?["tokensBefore"]) ?? live.context?.used)
        let event = add(.notice(mark), at: at)
        shortened = small.last
        return events + [event] + measured(int(result?["tokensAfter"]))
    }

    private mutating func measured(_ after: Int?) -> [CodeEvent] {
        guard let after, var item = shortened, case .notice(var mark) = item.body else { return [] }
        shortened = nil
        guard after < mark.before ?? .max else { return [] }            // that would only confuse
        mark.after = after
        item.body = .notice(mark)
        for i in small.indices where small[i].id == item.id { small[i] = item }
        return [.item(session: session, item)]
    }

    // MARK: Aside and helpers

    var asideId: String? { aside?.id }
    var asideRecord: String? { aside?.record }
    mutating func startAside() -> String { let id = newId("b"); aside = Aside(id: id); return id }
    mutating func dropAside() { aside = nil }
    mutating func closeAside(_ error: CodeErrorCode? = nil) -> [CodeEvent] {
        guard let id = aside?.id else { return [] }
        aside = nil
        return [.aside(session: session, id: id, add: nil, done: true, error: error)]
    }
    /// omp's name of a helper that still works.
    func helper(_ id: String) -> String? {
        live.helpers.contains { $0.id == id && $0.state == .working } ? helpers.first { $0.value == id }?.key : nil
    }

    // MARK: - From omp

    mutating func take(_ frame: [String: Any], at: Int64) -> [CodeEvent] {
        switch frame["type"] as? String {
        case "message_start": return messageStart(frame, at)
        case "message_update": return messageUpdate(frame, at)
        case "message_end": return messageEnd(frame, at)
        case "tool_execution_start": return stepStart(frame, at)
        case "tool_execution_update": return stepUpdate(frame, at)
        case "tool_execution_end": return stepEnd(frame, at)
        case "agent_end":
            if frame["yielded"] as? Bool != false || lastEnd != "error" { again = [] }
            return []
        case "extension_ui_request": return question(frame, at)
        case "queue_update": return queue(frame)
        case "todo_updated": return change { $0.todos = Self.todos(frame["phases"] as? [[String: Any]] ?? []) }
        case "todo_auto_clear": return change { $0.todos = [] }
        case "goal_updated": return change { $0.goal = Self.goal(frame["goal"]) }
        case "loop_updated":
            loopPaused = Self.pauses(frame["loop"])
            return change { $0.loop = frame["loop"] is [String: Any] }
        case "auto_compaction_start", "manual_compaction_start": return change { $0.tidying = true }
        case "auto_compaction_end", "manual_compaction_end": return shortening(frame, at)
        case "auto_retry_start":
            return change { $0.retry = .init(attempt: int(frame["attempt"]) ?? 1, at: at + Int64(number(frame["delayMs"]) ?? 0)) }
        case "retry_fallback_applied":
            if let model = frame["to"] as? String { answering = Self.foreign(model) }
            return change { $0.retry = .init(attempt: ($0.retry?.attempt ?? 0) + 1, at: at) }
        case "retry_fallback_succeeded":
            if let model = frame["model"] as? String { answering = Self.foreign(model) }
            return []
        case "config_update":
            if let model = frame["model"] as? [String: Any] { hear(model["provider"], model["id"]) }
            return []
        case "auto_retry_end": return change { $0.retry = nil }
        case "subagent_lifecycle", "subagent_progress": return helperFrame(frame, at)
        case "btw_delta", "btw_record": return asideFrame(frame)
        case "notice": return omps(frame["message"], level: frame["level"], source: frame["source"], at)
        case "command_output" where isMeasuring: return []       // "/compact" says it again in omp's words
        case "command_output": return omps(frame["text"], level: "info", source: nil, at)
        case "extension_error": return omps((frame["error"] as? String).map { "An extension reported an error: \($0)" }, level: "error", source: nil, at)
        default: return []
        }
    }

    /// omp's own words.
    private mutating func omps(_ text: Any?, level: Any?, source: Any?, _ at: Int64) -> [CodeEvent] {
        guard let text = (text as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return [] }
        // Said by Capiz itself (`too_long`), and only one of several tries while omp tidies up.
        if source as? String == "compaction", live.tidying || text.hasPrefix("Response hit the ") { return [] }
        let levels: [String: CodeItem.Notice.Level] = ["warning": .warn, "error": .error]
        return [notice(levels[level as? String ?? ""] ?? .info, Self.cut(text, CodeLimit.text).text, at: at)]
    }

    // MARK: Messages

    private mutating func messageStart(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        guard let message = frame["message"] as? [String: Any] else { return [] }
        switch message["role"] as? String {
        case "assistant":
            hear(message["provider"], message["model"])
            // What the message already holds here is repeated by the updates that follow.
            return change { $0.retry = nil }
        case "user" where message["attribution"] as? String == "user":
            let (text, images) = Self.content(message["content"])
            // omp puts the text of a "/" command in the place of the command, so that one is found by its order.
            guard let place = messages.firstIndex(where: { $0.sent == text }) ?? messages.firstIndex(where: { $0.sent.hasPrefix("/") }) else {
                return [add(.user(.init(text: text, images: images > 0 ? images : nil)), at: at)]
            }
            let mine = messages.remove(at: place)
            return mine.shown ? [] : [add(.user(user(mine)), at: at, id: mine.id)]
        default:
            return []       // plan and goal rules, "go on" texts, results of tools
        }
    }

    private func user(_ message: Message) -> CodeItem.User {
        .init(text: message.text, images: message.images.isEmpty ? nil : message.images.count, point: message.point)
    }

    private mutating func messageUpdate(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        guard let event = frame["assistantMessageEvent"] as? [String: Any], let index = int(event["contentIndex"]) else { return [] }
        let key = "\(frame["messageId"] as? String ?? "")#\(index)"
        switch event["type"] as? String {
        case "text_start": blocks[key] = Block(began: at, thinks: false)
        case "thinking_start": blocks[key] = Block(began: at, thinks: true)
        case "text_delta": return grow(key, event["delta"], thinks: false, at)
        case "thinking_delta": return grow(key, event["delta"], thinks: true, at)
        case "text_end", "thinking_end": return endBlock(key, text: event["content"] as? String, end: nil, at: at)
        case "toolcall_start":
            guard let block = event["block"] as? [String: Any], let call = block["id"] as? String else { return [] }
            return writeStep(call, block["name"] as? String ?? "", at)
        case "toolcall_delta": return growStep(key, frame, index, event["delta"], at)
        case "toolcall_end":
            guard let done = event["toolCall"] as? [String: Any], let call = done["id"] as? String else { return [] }
            return describe(call, done["name"] as? String ?? "", done["arguments"] as? [String: Any] ?? [:], intent: nil, at)
        default: break
        }
        return []
    }

    private mutating func grow(_ key: String, _ delta: Any?, thinks: Bool, _ at: Int64) -> [CodeEvent] {
        guard let delta = delta as? String, !delta.isEmpty else { return [] }
        var block = blocks[key] ?? Block(began: at, thinks: thinks)
        guard !block.done else { return [] }
        block.text += delta
        defer { blocks[key] = block }
        if let item = block.item { return [.text(session: session, id: item.id, add: delta)] }
        guard !Self.blank(block.text) else { return [] }        // no empty lines on the page
        let item = place(thinks: block.thinks, text: block.text, at: at)
        block.item = item
        return [.item(session: session, item)]
    }

    /// A new item for a text, or the place of a text that broke off before.
    private mutating func place(thinks: Bool, text: String, at: Int64) -> CodeItem {
        let body: CodeItem.Body = thinks ? .thinking(.init(text: text, done: false)) : .answer(.init(text: text, done: false))
        if let old = again.firstIndex(where: { if case .thinking = $0.body { return thinks } else { return !thinks } }) {
            var item = again.remove(at: old)
            item.body = body
            return item
        }
        return CodeItem(id: newId(), request: request, at: at, body: body)
    }

    /// `text` nil: what came so far.
    private mutating func endBlock(_ key: String, text: String?, end: CodeItem.Answer.End?, at: Int64) -> [CodeEvent] {
        guard var block = blocks[key] else { return [] }
        if block.done && end == nil { return [] }
        block.text = text ?? block.text
        block.done = true
        defer { blocks[key] = block }
        guard !Self.blank(block.text) else { return [] }
        var item = block.item ?? place(thinks: block.thinks, text: block.text, at: at)
        if block.thinks {
            if case .thinking(let old) = item.body, old.done { return [] }
            item.body = .thinking(.init(text: block.text, done: true, ms: Int(at - block.began)))
        } else {
            item.body = .answer(.init(text: block.text, done: true, end: end))
        }
        block.item = item
        return [.item(session: session, item)]
    }

    private mutating func messageEnd(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        guard let message = frame["message"] as? [String: Any], message["role"] as? String == "assistant" else { return [] }
        let id = frame["messageId"] as? String ?? "", content = message["content"] as? [[String: Any]] ?? []
        let reason = message["stopReason"] as? String
        lastEnd = reason
        lastError = message["errorMessage"] as? String
        var events: [CodeEvent] = []
        let ends: [String: CodeItem.Answer.End] = ["stop": .stop, "length": .length, "aborted": .aborted, "error": .error]
        let end = ends[reason ?? ""], last = content.lastIndex { $0["type"] as? String == "text" && !Self.blank($0["text"] as? String ?? "") }
        for (index, part) in content.enumerated() {
            let key = "\(id)#\(index)", type = part["type"] as? String
            guard type == "text" || type == "thinking", let text = part[type!] as? String else { continue }
            if blocks[key] == nil { blocks[key] = Block(began: at, thinks: type == "thinking") }
            events += endBlock(key, text: text, end: index == last ? end : nil, at: at)
            if index == last { lastAnswer = text }
        }
        let mine = blocks.filter { $0.key.hasPrefix("\(id)#") }
        // Kept in case omp tries the same answer again.
        again = reason == "error" ? mine.sorted { Self.inOrder($0.key, $1.key) }.compactMap(\.value.item) : []
        for key in mine.keys { blocks[key] = nil }
        if reason == "aborted" || reason == "error" {
            for (call, step) in steps where !step.ended && isWriting(step) { events += endStep(call, .stopped, at: at) }
        }
        if let usage = message["usage"] as? [String: Any], let used = int(usage["totalTokens"]), used > 0, let max = live.context?.max {
            events += change { $0.context = Self.context(used, of: max) }
        }
        if let speed = Self.speed(message, content, after: live.speed), speed != live.speed { events += change { $0.speed = speed } }
        return events
    }

    /// omp measures in milliseconds: `ttft` until the first piece, `duration` until the end. An engine sends the call of a tool as one piece at its end,
    /// so an answer that begins with one was not measured.
    private static func speed(_ message: [String: Any], _ content: [[String: Any]], after old: AnswerSpeed?) -> AnswerSpeed? {
        guard ["stop", "length", "toolUse"].contains(message["stopReason"] as? String), ["text", "thinking"].contains(content.first?["type"] as? String),
              let tokens = int((message["usage"] as? [String: Any])?["output"]), let all = (message["duration"] as? NSNumber)?.doubleValue,
              let first = (message["ttft"] as? NSNumber)?.doubleValue else { return old }
        return .adding(tokens, ms: all - first, to: old)
    }

    // MARK: Steps

    private func isWriting(_ step: Step) -> Bool { state(step) == .writing }
    private func state(_ step: Step) -> CodeItem.Step.State? { if case .step(let s) = step.item.body { return s.state } else { return nil } }

    private mutating func writeStep(_ call: String, _ tool: String, _ at: Int64) -> [CodeEvent] {
        let body = CodeItem.Step(tool: tool, title: Self.title(of: tool), state: .writing)
        let item = CodeItem(id: newId(), request: request, at: at, body: .step(body))
        steps[call] = Step(item: item, began: at)
        return [.item(session: session, item)] + change { $0.steps += 1 }
    }

    /// Name and place of a file come first and its text can take minutes, so they are shown while the model still writes.
    private mutating func growStep(_ key: String, _ frame: [String: Any], _ index: Int, _ delta: Any?, _ at: Int64) -> [CodeEvent] {
        // The delta does not name its call: it belongs to the one that is being written.
        guard let delta = delta as? String, let call = steps.filter({ !$0.value.ended && isWriting($0.value) && $0.value.args.isEmpty })
            .max(by: { Self.inOrder($0.value.item.id, $1.value.item.id) })?.key,
              var step = steps[call], case .step(var body) = step.item.body, step.partial.utf8.count < 4_096 else { return [] }
        step.partial += delta.prefix(4_096)
        let old = body
        if body.tool != Self.pageTool, let title = Self.peek("i", in: step.partial), !Self.blank(title) { body.title = Self.line(title) }
        if let path = Self.peek("path", in: step.partial) { body.target = relative(path) }
        step.item.body = .step(body)
        steps[call] = step
        return body == old ? [] : [.item(session: session, step.item)]
    }

    /// The call is complete: its arguments, its title.
    private mutating func describe(_ call: String, _ tool: String, _ args: [String: Any], intent: String?, _ at: Int64) -> [CodeEvent] {
        guard var step = steps[call], case .step(var body) = step.item.body else { return [] }
        let old = step.item
        step.args = args.filter { $0.key != "i" }
        if !tool.isEmpty { body.tool = tool }
        if body.tool != Self.pageTool {         // the one of Capiz always has the same words
            body.title = [intent, args["i"] as? String].compactMap { $0 }.map { Self.line($0) }.first { !$0.isEmpty } ?? body.title
        }
        body.target = target(body.tool, step.args) ?? body.target
        step.item.body = .step(body)
        steps[call] = step
        return step.item == old ? [] : [.item(session: session, step.item)]
    }

    private mutating func stepStart(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        guard let call = frame["toolCallId"] as? String else { return [] }
        let tool = frame["toolName"] as? String ?? ""
        var events: [CodeEvent] = []
        if steps[call].map({ $0.ended }) ?? true { events = writeStep(call, tool, at) }
        _ = describe(call, tool, frame["args"] as? [String: Any] ?? [:], intent: frame["intent"] as? String, at)
        steps[call]?.began = at
        return events + setState(call, asked.values.contains { $0.call == call } ? .waiting : .running)
    }

    private mutating func setState(_ call: String, _ state: CodeItem.Step.State) -> [CodeEvent] {
        guard var step = steps[call], case .step(var body) = step.item.body else { return [] }
        body.state = state
        step.item.body = .step(body)
        steps[call] = step
        return [.item(session: session, step.item)]
    }

    private mutating func stepUpdate(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        // A last word can come after the end; it opens nothing again.
        guard let call = frame["toolCallId"] as? String, var step = steps[call], !step.ended || step.background, case .step(var body) = step.item.body,
              let result = frame["partialResult"] as? [String: Any] else { return [] }
        var events: [CodeEvent] = []
        let text = Self.content(result["content"]).text
        // The output so far, not an addition. omp also sends empty ones in between.
        if !Self.blank(text), text != step.output {
            step.output = text
            let tail = Self.showsOutput(body.tool) ? Self.tail(text) : nil
            if let tail, tail != body.tail {
                body.tail = tail
                body.long = body.long || tail.utf8.count < text.utf8.count
                events.append(.out(session: session, id: step.item.id, tail: tail))
            }
            step.item.body = .step(body)
            steps[call] = step
        }
        guard step.background, let state = Self.async(result) else { return events }
        switch state {
        case "completed": return events + endStep(call, .done, at: at, result: result)
        case "cancelled": return events + endStep(call, .stopped, at: at)
        case "failed": return events + endStep(call, taskEnd(step), at: at)
        default: return events
        }
    }

    /// omp calls a group of helpers failed when one of them was stopped. That was the owner's wish, not a failure.
    private func taskEnd(_ step: Step) -> CodeItem.Step.State {
        guard case .step(let body) = step.item.body, body.tool == "task" else { return stopping ? .stopped : .failed }
        return live.helpers.contains { $0.state == .failed } || !live.helpers.contains { $0.state == .stopped } ? .failed : .done
    }

    private mutating func stepEnd(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        guard let call = frame["toolCallId"] as? String, let result = frame["result"] as? [String: Any], var step = steps[call] else { return [] }
        var events: [CodeEvent] = []
        if step.item.request == request, let phases = (result["details"] as? [String: Any])?["phases"] as? [[String: Any]], frame["toolName"] as? String == "todo" {
            events = change { $0.todos = Self.todos(phases) }
        }
        if Self.async(result) == "running" {
            // Not the end: the command goes on, and the real output comes as updates. The text here is only for the model.
            step.ended = true; step.background = true
            steps[call] = step
            return events
        }
        step.output = Self.content(result["content"]).text
        steps[call] = step
        let failed = frame["isError"] as? Bool == true
        let refused = step.refused || step.output.hasPrefix("Tool call denied by user")
        let state: CodeItem.Step.State = !failed ? .done : refused ? .refused : stopping ? .stopped : .failed
        return events + endStep(call, state, at: at, result: result)
    }

    private mutating func endStep(_ call: String, _ state: CodeItem.Step.State, at: Int64, result: [String: Any] = [:]) -> [CodeEvent] {
        guard var step = steps[call], case .step(var body) = step.item.body else { return [] }
        let details = result["details"] as? [String: Any] ?? [:]
        let wrote = body.state == .writing
        body.state = state
        if !wrote { body.ms = int(details["wallTimeMs"]) ?? Int(max(0, at - step.began)) }
        if let diff = details["diff"] as? String, !diff.isEmpty {
            let lines = diff.split(separator: "\n", omittingEmptySubsequences: true)
            body.add = lines.filter { Self.starts($0, "+") }.count
            body.del = lines.filter { Self.starts($0, "-") }.count
            step.output = diff
        }
        if body.tool == "bash" { body.real = Self.real(details["toolCommands"]) }
        // Words of omp that say only what the state says already.
        let quiet = state == .refused || state == .stopped && step.output.hasPrefix("Aborted") || step.output == "(no output, exit code 0)"
        if quiet { step.output = "" }
        body.tail = !Self.blank(step.output) && (Self.showsOutput(body.tool) || state == .failed) ? Self.tail(step.output) : nil
        let whole = whole(step)
        body.long = whole.utf8.count > (body.tail?.utf8.count ?? 0) + (body.target?.utf8.count ?? 0) + 2
        step.item.body = .step(body)
        step.ended = true; step.background = false
        outputs.append((step.item.id, whole))
        let found = Self.pictures(in: result, file: state == .done && body.tool == "read" ? details["mediaPath"] as? String : nil)
        if !found.isEmpty { pictures.append((step.item, found)) }
        step.args = [:]; step.partial = ""; step.output = ""        // saved now; a file can be large
        steps[call] = step
        return [.item(session: session, step.item)]
    }

    /// omp offers most of its tools as commands. The last one that really ran inside this command says best what the step was.
    private static func real(_ commands: Any?) -> String? {
        (commands as? [[String: Any]] ?? []).compactMap { $0["mode"] as? String == "execute" ? $0["tool"] as? String : nil }
            .last { $0 != "bash" && !blank($0) }.map { line($0, 60) }
    }

    /// Only a model with eyes gets the data of a picture. For the others the file that was read is known.
    private static func pictures(in result: [String: Any], file: String?) -> [Picture] {
        let data = (result["content"] as? [[String: Any]] ?? []).compactMap { $0["type"] as? String == "image" ? $0["data"] as? String : nil }
        return data.isEmpty ? [file].compactMap { $0 }.map(Picture.file) : data.prefix(CodeLimit.images).map(Picture.data)
    }

    /// Everything about a step, for "show all": the full arguments, then the output.
    private func whole(_ step: Step) -> String {
        guard case .step(let body) = step.item.body else { return "" }
        let asked: String
        switch body.tool {
        case "read", "ask", "todo", Self.pageTool: asked = ""
        case "edit" where step.output.isEmpty == false && body.add != nil: asked = ""       // the diff says it all
        default: asked = arguments(body.tool, step.args)
        }
        return [asked, step.output].filter { !Self.blank($0) }.joined(separator: "\n\n")
    }

    // MARK: Questions

    private mutating func question(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        guard let id = frame["id"] as? String, let method = frame["method"] as? String else { return [] }
        let title = frame["title"] as? String ?? ""
        var ask = CodeAsk(id: "", session: session, kind: .choose, title: Self.line(title, 300), at: at)
        var call: String?
        switch method {
        case "cancel":
            guard let target = asked.first(where: { $0.value.frame == frame["targetId"] as? String })?.key else { return [] }
            return closeAsk(target, stopping ? .stopped : .gone, refused: false, at: at)
        case "notify": return omps(frame["message"], level: frame["notifyType"], source: nil, at)
        case "set_editor_text": return (frame["text"] as? String).map { [.draft(session: session, text: $0)] } ?? []
        case "select":
            options(frame, &ask)
            guard frame["approval"] as? Bool == true else { break }
            if let file = frame["planFilePath"] as? String { call = plan(file, title, &ask) } else { call = approval(frame, title, &ask) }
        case "confirm":
            ask.kind = .confirm
            ask.message = frame["message"] as? String
        case "input":
            ask.kind = .text
            ask.hint = frame["placeholder"] as? String
            if frame["secret"] as? Bool == true { ask.secret = true }
        case "editor":
            ask.kind = .text
            ask.long = true
            ask.preset = frame["prefill"] as? String
        case "form":
            ask.kind = .form
            ask.title = "The agent has questions"
            let html = frame["html"] as? String ?? ""
            ask.html = html.utf8.count <= CodeLimit.output ? html : ""      // the page then offers only "Cancel"
            // It names no step and can come before the step has started.
            call = steps.first { !$0.value.ended && $0.value.args["html"] as? String == html }?.key
        default: return []
        }
        if let ms = number(frame["timeout"]), ms > 0 { ask.until = at + Int64(ms) }
        ask.id = newId("q")
        ask.item = call.flatMap { steps[$0]?.item.id }
        asks.append(ask)
        asked[ask.id] = Asked(frame: id, method: method, call: call)
        return (call.map { setState($0, .waiting) } ?? []) + [.ask(ask)]
    }

    private func options(_ frame: [String: Any], _ ask: inout CodeAsk) {
        let labels = frame["options"] as? [String] ?? [], details = frame["optionDetails"] as? [[String: Any]] ?? []
        let marks = frame["selectionMarker"] as? String == "checkbox"
        let checked = Set((frame["checkedIndices"] as? [Any] ?? []).compactMap(int)), markable = int(frame["markableCount"]) ?? labels.count
        ask.options = labels.enumerated().map { at, label in
            var option = CodeAsk.Option(value: label, label: label)
            if at < details.count { option.about = details[at]["description"] as? String }
            if marks && at < markable { option.on = checked.contains(at) }
            if frame["approval"] as? Bool == true { option.tone = Self.tone(label) }
            return option
        }
        ask.start = int(frame["initialIndex"]) ?? 0
        if marks { ask.many = true }
    }

    private static func tone(_ label: String) -> CodeAsk.Option.Tone {
        switch label {
        case "Approve", "Approve and execute": return .allow
        case "Deny", "Refine plan": return .deny        // a plan that is sent back allows nothing
        default: return label.hasPrefix("Approve ") && label.hasSuffix(" for this session") ? .allowSession : .plain
        }
    }

    /// The title is cut by omp and for a change it names only the file. So what the owner decides about comes from the call itself.
    private func approval(_ frame: [String: Any], _ title: String, _ ask: inout CodeAsk) -> String? {
        let lines = title.split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
        let named = lines[0].hasPrefix("Allow tool: ") ? String(lines[0].dropFirst(12)) : ""
        ask.kind = .approve
        ask.cut = false
        guard frame["parentToolCallId"] == nil, let call = frame["toolCallId"] as? String, let step = steps[call], case .step(let body) = step.item.body else {
            // A call inside another call has no step of its own: there is only omp's text.
            let parent = (frame["parentToolCallId"] ?? frame["toolCallId"]) as? String
            ask.tool = named.isEmpty ? "?" : named
            ask.title = Self.title(of: named)
            ask.detail = lines.count > 1 ? lines[1] : title
            ask.inside = frame["parentToolCallId"] != nil ? true : nil
            ask.cut = !Self.isWhole(title)
            return parent.flatMap { steps[$0] == nil ? nil : $0 }
        }
        ask.tool = body.tool
        ask.title = Self.title(of: body.tool)
        func whole(_ text: String) -> String {
            let (short, cut) = Self.cut(text, CodeLimit.text)
            if cut { ask.cut = true }
            return short
        }
        // Only omp's own `bash`: a connected tool with a `command` may run it on another computer, and there a `cwd` counts.
        if body.tool == "bash", let command = step.args["command"] as? String {
            ask.command = whole(command)
            // `bash` knows no folder: a `cwd` that the model names is ignored. So it stands with the rest, and the page says so.
            ask.folder = relative(project)
            // What else changes the meaning of the command, for example `env`; and omp's own reason to ask.
            let more = step.args.filter { !["command", "timeout"].contains($0.key) }
            let reason = lines.count > 1 && lines[1].hasPrefix("Reason: ") ? lines[1].prefix { $0 != "\n" }.description : nil
            let detail = [reason, more.isEmpty ? nil : Self.pretty(more)].compactMap { $0 }.joined(separator: "\n")
            ask.detail = detail.isEmpty ? nil : whole(detail)
        } else if body.tool == "edit", let parts = diffs(step.args) {
            ask.diffs = parts.map { .init(path: $0.path, text: whole($0.text)) }
        } else {
            ask.detail = whole(arguments(body.tool, step.args))
        }
        return call
    }

    /// Does omp's own text of an approval hold everything? A long one is cut with a mark. The arguments of most tools stand in it as they
    /// are, and so do a file to be written, a command and the words of a search; for the others, like a change, it is only a summary.
    private static func isWhole(_ title: String) -> Bool {
        guard title.range(of: "\\[(…|\\.{3})\\d+ch elided(…|\\.{3})\\]", options: .regularExpression) == nil else { return false }
        let first = title.split(separator: "\n", omittingEmptySubsequences: false).dropFirst().first { !$0.hasPrefix("Origin: ") && !$0.hasPrefix("Reason: ") }
        return ["Arguments:", "Command:", "Query: "].contains { first?.hasPrefix($0) == true } || (first?.hasPrefix("Path: ") == true && title.contains("\nContent:\n"))
    }

    private func plan(_ file: String, _ title: String, _ ask: inout CodeAsk) -> String? {
        let parts = title.components(separatedBy: "\n\n")
        let plan = readPlan(file) ?? .init(text: parts.count > 1 ? parts.dropFirst().joined(separator: "\n\n") : title, cut: true)
        ask.kind = .plan
        ask.plan = plan
        let heading = plan.text.split(separator: "\n").first { $0.hasPrefix("# ") }.map { Self.line(String($0.dropFirst(2))) }
        ask.title = heading ?? "Plan"
        // It names no step either.
        return steps.first { !$0.value.ended && ($0.value.args["command"] as? String)?.hasPrefix("propose") == true }?.key
    }

    private mutating func closeAsk(_ id: String, _ why: CodeEvent.Gone, refused: Bool, at: Int64) -> [CodeEvent] {
        guard let ask = asked.removeValue(forKey: id) else { return [] }
        let isPlan = asks.contains { $0.id == id && $0.kind == .plan }
        asks.removeAll { $0.id == id }
        var events: [CodeEvent] = [.askGone(session: session, id: id, why: why)]
        if isPlan && why == .answered && !refused { events += change { $0.plan.on = false } }       // from here on it builds
        if let call = ask.call, let step = steps[call], state(step) == .waiting, !asked.values.contains(where: { $0.call == call }) {
            steps[call]?.began = at                 // the time to think is not the time of the step
            steps[call]?.refused = refused
            events += setState(call, refused ? .refused : .running)
        }
        return events
    }

    // MARK: Queue, helpers, aside

    /// omp's list is the only truth about waiting texts, but it has no ids.
    private mutating func queue(_ frame: [String: Any]) -> [CodeEvent] {
        var found: [Message] = []
        for (key, when) in [("steering", CodeWhen.now), ("followUp", .after)] {
            for text in frame[key] as? [String] ?? [] {
                if let at = messages.firstIndex(where: { $0.sent == text && !$0.shown }) { found.append(messages.remove(at: at)) }
                else { found.append(Message(id: newId(), text: text, sent: text)) }
                found[found.count - 1].when = when
                found[found.count - 1].queued = true
            }
        }
        // What left the list is about to be read by the model; its item comes with the message.
        for i in messages.indices { messages[i].queued = false }
        messages += found
        let later = later
        return change { $0.queue = found.map { .init(id: $0.id, text: $0.text, when: $0.when) } + later }
    }

    private mutating func helperFrame(_ frame: [String: Any], _ at: Int64) -> [CodeEvent] {
        guard let payload = frame["payload"] as? [String: Any] else { return [] }
        let progress = payload["progress"] as? [String: Any]
        guard let name = (progress?["id"] ?? payload["id"]) as? String else { return [] }
        let id = helpers[name] ?? newId("h")
        helpers[name] = id
        let states: [String: CodeLive.Helper.State] = ["completed": .done, "failed": .failed, "error": .failed, "aborted": .stopped, "cancelled": .stopped]
        let state = states[(progress?["status"] ?? payload["status"]) as? String ?? ""] ?? .working
        let said = (progress?["recentOutput"] as? [String])?.last { !Self.blank($0) }
        let note = progress.flatMap { ($0["currentToolIntent"] ?? $0["lastIntent"]) as? String }
        let task = Self.task(progress?["assignment"] ?? payload["assignment"])
        if let model = progress?["resolvedModel"] as? String { theirs[id] = Self.foreign(model) }
        return change { live in
            var helper = live.helpers.first { $0.id == id } ?? .init(id: id, name: name, state: state, since: at)
            helper.state = state
            helper.note = (said ?? note).map { Self.line($0) } ?? helper.note
            helper.task = task ?? helper.task
            helper.steps = int(progress?["toolCount"]) ?? helper.steps
            if let at = live.helpers.firstIndex(where: { $0.id == id }) { live.helpers[at] = helper } else { live.helpers.append(helper) }
        }
    }

    /// What a helper was asked to do. The agent writes it in parts ("# Target", "# Change"), and the target alone, mostly only a file, says little.
    private static func task(_ text: Any?) -> String? {
        guard let text = text as? String else { return nil }
        var target: String?, isTarget = false
        for line in text.prefix(4_000).split(whereSeparator: \.isNewline) {
            let words = line.trimmingCharacters(in: CharacterSet(charactersIn: "-*").union(.whitespaces))
            if words.range(of: "^#{1,6} ", options: .regularExpression) != nil { isTarget = words.lowercased().contains("target"); continue }
            guard !words.isEmpty else { continue }
            if !isTarget { return Self.line(words, 120) }
            target = target ?? words
        }
        return target.map { Self.line($0, 120) }
    }

    private mutating func asideFrame(_ frame: [String: Any]) -> [CodeEvent] {
        guard var aside else { return [] }
        let record = frame["record"] as? [String: Any]
        guard let id = (frame["recordId"] ?? record?["id"]) as? String, aside.record == nil || aside.record == id else { return [] }
        aside.record = id
        var add = frame["delta"] as? String
        if let answer = record?["answer"] as? String, answer.hasPrefix(aside.text) { add = String(answer.dropFirst(aside.text.count)) }
        if add?.isEmpty == true { add = nil }
        aside.text += add ?? ""
        let status = record?["status"] as? String ?? "running"
        self.aside = status == "running" ? aside : nil
        guard add != nil || status != "running" else { return [] }
        return [.aside(session: session, id: aside.id, add: add, done: status != "running", error: status == "error" ? .model_error : nil)]
    }

    // MARK: - Items and texts

    private mutating func add(_ body: CodeItem.Body, at: Int64, id: String? = nil) -> CodeEvent {
        let item = CodeItem(id: id ?? newId(), request: request, at: at, body: body)
        small.append(item)
        return .item(session: session, item)
    }

    private static func inOrder(_ a: String, _ b: String) -> Bool { (a.count, a) < (b.count, b) }

    private static func context(_ used: Int, of max: Int) -> CodeLive.Context {
        .init(used: used, max: max, percent: (Double(used) / Double(max) * 1_000).rounded() / 10)
    }

    private static func todos(_ phases: [[String: Any]]) -> [CodeLive.Todos] {
        let states: [String: CodeLive.Task.State] = ["in_progress": .now, "completed": .done, "abandoned": .dropped]
        return phases.map { phase in
            .init(name: phase["name"] as? String ?? "", tasks: (phase["tasks"] as? [[String: Any]] ?? []).map {
                .init(text: $0["content"] as? String ?? "", state: states[$0["status"] as? String ?? ""] ?? .open)
            })
        }
    }

    private static func pauses(_ loop: Any?) -> Bool { (loop as? [String: Any])?["state"] as? String == "paused" }

    private static func goal(_ value: Any?) -> CodeLive.Goal? {
        guard let goal = value as? [String: Any], let objective = goal["objective"] as? String, goal["status"] as? String != "dropped" else { return nil }
        let state: CodeLive.Goal.State = goal["status"] as? String == "active" ? .active : goal["status"] as? String == "complete" ? .done : .paused
        return .init(objective: objective, state: state, used: int(goal["tokensUsed"]), budget: int(goal["tokenBudget"]))
    }

    private static func async(_ result: [String: Any]) -> String? {
        ((result["details"] as? [String: Any])?["async"] as? [String: Any])?["state"] as? String
    }

    /// The text of a message or a result, and the number of pictures in it.
    private static func content(_ value: Any?) -> (text: String, images: Int) {
        if let text = value as? String { return (text, 0) }
        let parts = value as? [[String: Any]] ?? []
        return (parts.compactMap { $0["type"] as? String == "text" ? $0["text"] as? String : nil }.joined(separator: "\n"),
                parts.filter { $0["type"] as? String == "image" }.count)
    }

    /// These say only "written" or repeat what the page shows elsewhere.
    private static func showsOutput(_ tool: String) -> Bool { !["read", "write", "edit", "ask", "todo", "task", "goal"].contains(tool) }

    private static func title(of tool: String) -> String {
        switch tool {
        case "bash": return "Run a command"
        case "read": return "Read a file"
        case "write": return "Write a file"
        case "edit": return "Change a file"
        case "glob", "grep", "search", "find": return "Search the project"
        case "eval": return "Run some code"
        case "task": return "Start helpers"
        case "todo": return "Update the to-dos"
        case "ask": return "Ask a question"
        case "goal": return "Update the goal"
        case pageTool: return "Looks at the page"
        case "web_search": return "Search the web"
        case "browser": return "Use the browser"
        case "": return "Use a tool"
        default: return tool.hasPrefix("mcp__") ? "Use a connected tool" : "Use the tool \(line(tool, 60))"
        }
    }

    private func target(_ tool: String, _ args: [String: Any]) -> String? {
        if let command = args["command"] as? String { return Self.line(command) }
        if tool == "edit", let parts = diffs(args) { return Self.line(parts.map { Self.line($0.path, CodeLimit.path) }.joined(separator: ", ")) }
        if let path = args["path"] as? String { return relative(path) }
        if let tasks = args["tasks"] as? [[String: Any]] { return Self.line(tasks.compactMap { $0["name"] as? String }.joined(separator: ", ")) }
        return ["query", "pattern", "url"].lazy.compactMap { args[$0] as? String }.first.map { Self.line($0) }
    }

    /// A path as the owner knows it.
    private func relative(_ path: String) -> String {
        if path == project { return "." }
        if path.hasPrefix(project + "/") { return Self.line(String(path.dropFirst(project.count + 1)), CodeLimit.path) }
        return Self.line(path, CodeLimit.path)
    }

    /// The file that a yes is about, whole and with everything that stands in it: below the project as the owner knows it, any other one from
    /// `/` or `~` on. Without a look at the disk, so a link inside the project is not followed.
    private func place(_ path: String) -> String {
        if Self.starts(path, "~") || path.range(of: "^[A-Za-z][A-Za-z0-9+.-]+:", options: .regularExpression) != nil { return path }  // `local://` is omp's own
        var parts: [Substring] = []
        for part in (Self.starts(path, "/") ? path : project + "/" + path).utf8.split(separator: UInt8(ascii: "/")).map(Substring.init) where part != "." {
            if part == ".." { _ = parts.popLast() } else { parts.append(part) }
        }
        let whole = "/" + parts.joined(separator: "/")
        if whole == project { return "." }
        return Self.starts(whole, project + "/") ? String(Substring(whole.utf8.dropFirst(project.utf8.count + 1))) : whole
    }

    /// The same by bytes, as omp looks at its texts. For Swift a sign that joins the letter before it makes another letter, and what comes
    /// after it would not be seen.
    private static func starts<T: StringProtocol>(_ text: T, _ word: String) -> Bool { text.utf8.starts(with: word.utf8) }
    private static func lines(_ text: String) -> [Substring] { text.utf8.split(separator: 0x0A, omittingEmptySubsequences: false).map(Substring.init) }

    /// The file named in a line `@@:open <path>`; it may stand there as a JSON text. nil: omp would read it in another way.
    private static func opened(_ line: Substring) -> String? {
        guard starts(line, "@@:open ") else { return nil }
        let name = String(Substring(line.utf8.dropFirst(8))).trimmingCharacters(in: .whitespacesAndNewlines)
        guard starts(name, "\"") else { return name.isEmpty ? nil : name }
        return (try? JSONSerialization.jsonObject(with: Data(name.utf8), options: .fragmentsAllowed)) as? String
    }

    /// A change, one part per file, as the model wrote it. nil: in a form that is not known for sure; then the page shows it as it is.
    private func diffs(_ args: [String: Any]) -> [CodeAsk.Diff]? {
        if let script = args["input"] as? String {
            // Lines with which omp's other kinds of scripts name a file.
            guard script.range(of: "(?im)^[ \\t]*\\*{3}[ \\t]+((edit|add|update|delete)[ \\t]+file|move[ \\t]+to):", options: .regularExpression) == nil else { return nil }
            var parts: [CodeAsk.Diff] = []
            for line in Self.lines(script) {
                if Self.starts(line, "@@:open") {
                    guard let path = Self.opened(line) else { return nil }
                    parts.append(.init(path: place(path), text: ""))
                } else if parts.isEmpty { if Self.blank(String(line)) { continue } else { return nil } }
                else { parts[parts.count - 1].text += line + "\n" }
            }
            return parts.isEmpty ? nil : parts.map { .init(path: $0.path, text: $0.text.trimmingCharacters(in: .newlines)) }
        }
        guard let path = args["path"] as? String, let old = args["old_string"] as? String, let new = args["new_string"] as? String,
              args.count == 3 else { return nil }
        func marked(_ text: String, _ sign: String) -> [String] { text.isEmpty ? [] : Self.lines(text).map { sign + $0 } }
        return [.init(path: place(path), text: (marked(old, "-") + marked(new, "+")).joined(separator: "\n"))]
    }

    /// The arguments of a call to read: all of them, nothing left out.
    private func arguments(_ tool: String, _ args: [String: Any]) -> String {
        if args.isEmpty { return "" }
        if args.count == 1, let only = (args["command"] ?? args["input"]) as? String { return only }
        // The page takes the file from the first line. A name that would end the line itself is shown like any other argument.
        if tool == "write", args.count == 2, let path = args["path"] as? String, let text = args["content"] as? String,
           path.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil {
            return "File: \(place(path))\n\n\(text)"
        }
        return Self.pretty(args)
    }

    private static func pretty(_ value: [String: Any]) -> String {
        let data = try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
        return data.map { String(decoding: $0, as: UTF8.self) } ?? ""
    }

    private static func blank(_ text: String) -> Bool { !text.contains { !$0.isWhitespace } }

    /// One line, short enough for a list.
    static func line(_ text: String, _ max: Int = 300) -> String {
        let lines = text.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: "\n", maxSplits: 1, omittingEmptySubsequences: true)
        let first = (lines.first ?? "").trimmingCharacters(in: .whitespaces)
        return first.count > max ? first.prefix(max - 1) + "…" : lines.count > 1 ? first + " …" : first
    }

    static func cut(_ text: String, _ max: Int) -> (text: String, cut: Bool) {
        text.utf8.count <= max || text.count <= max ? (text, false) : (String(text.prefix(max)), true)
    }

    /// The last 4 KB, from the start of a line if there is one.
    static func tail(_ text: String) -> String {
        guard text.utf8.count > CodeLimit.tail else { return text }
        let bytes = text.utf8.suffix(CodeLimit.tail)
        let end = String(decoding: bytes.drop { $0 & 0xC0 == 0x80 }, as: UTF8.self)
        guard let line = end.firstIndex(of: "\n"), end.index(after: line) < end.endIndex else { return end }
        return String(end[end.index(after: line)...])
    }

    /// The text of `key` in JSON that is still being written, if it is complete.
    private static func peek(_ key: String, in json: String) -> String? {
        guard let name = json.range(of: "\"\(key)\"\\s*:\\s*\"", options: .regularExpression) else { return nil }
        var end = name.upperBound, escaped = false
        while end < json.endIndex, escaped || json[end] != "\"" {
            escaped = !escaped && json[end] == "\\"
            end = json.index(after: end)
        }
        guard end < json.endIndex else { return nil }
        let text = "\"" + json[name.upperBound..<end] + "\""
        return (try? JSONSerialization.jsonObject(with: Data(text.utf8), options: .fragmentsAllowed)) as? String
    }
}

private func int(_ value: Any?) -> Int? { number(value).map { Int(max(-1e15, min(1e15, $0))) } }
private func number(_ value: Any?) -> Double? { CodeField.number(value) }

extension Array where Element == CodeEvent {
    /// The same events in fewer pieces: texts that follow each other are joined, of two outputs of a step the last one counts.
    func merged() -> [CodeEvent] {
        var out: [CodeEvent] = []
        out.reserveCapacity(count)
        for event in self {
            switch (out.last, event) {
            case (.text(let s, let id, let before)?, .text(let s2, let id2, let add)) where s == s2 && id == id2:
                out[out.count - 1] = .text(session: s, id: id, add: before + add)
            case (.out(let s, let id, _)?, .out(let s2, let id2, let tail)) where s == s2 && id == id2:
                out[out.count - 1] = .out(session: s, id: id, tail: tail)
            case (.live(let s, let before)?, .live(let s2, let set)) where s == s2:
                out[out.count - 1] = .live(session: s, set: before.merging(set) { _, new in new })
            default: out.append(event)
            }
        }
        return out
    }
}
