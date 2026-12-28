import CoreGraphics
import Foundation

/// The "Code" section: what its parts share, and what the page and Capiz tell each other. The other side of this contract is
/// `Web/studio/pages/code/engine.mjs`; `tests/code/contract/*.json` holds one example of everything, and tests on both sides read it.
/// This file needs no other file and does nothing by itself: no process, no network, no disk.

// MARK: - Errors

/// The only texts with which a `code.*` command may fail. What the owner reads for each one is in the page's `strings.mjs`
/// (`tests/code/contract/errors.json` has the agreed wording).
enum CodeErrorCode: String, Codable, CaseIterable {
    case no_omp, offline, github_busy, gone, no_space, bad_file, no_checksum
    case omlx_missing, omlx_off, omlx_other, needs_key, bad_key, no_model, no_memory, busy
    case folder_gone, folder_denied, folder_too_wide, other_running, too_many
    case start_failed, stopped_itself, was_closed, model_error, too_long
    case copy_failed, copies_none, session_lost, back_failed, back_partly
    case ask_gone, not_now, need_click, bad_request
    case git_missing, name_taken, not_yours
}

/// `detail` is for "Show details" on the page. It may hold commands, paths and omp's own words, so it never goes into a log.
struct CodeError: Error, Equatable {
    var code: CodeErrorCode
    var detail: String? = nil
    init(_ code: CodeErrorCode, detail: String? = nil) { self.code = code; self.detail = detail }
}

// MARK: - Limits

enum CodeLimit {
    static let text = 200_000, name = 120, question = 8_000, key = 512, path = 1_024
    static let images = 6, imageBytes = 8 << 20, allImageBytes = 36 << 20      // 36 MB are 48 MB as base64: inside `request`
    static let request = 52 << 20, requestWithoutImages = 1 << 20
    static let items = 200, tail = 4 << 10, output = 1 << 20, readFile = 2 << 20, plan = 200 << 10
    static let line = 1 << 20, joined = 64 << 20, errorTail = 64 << 10
    static let diffLines = 2_000, diffBytes = 400 << 10
    static let rules = 20_000, about = 300, servers = 100, hits = 60, versions = 20, helpers = 8
    static let points = 20, entries = 200_000, working = 3
    static let batchSeconds = 0.05, modeSeconds = 1.5, readySeconds = 20.0, stopSeconds = 10.0, idleSeconds = 600.0
    static let chainSeconds = 30.0              // one click may take this long to get through: omp starts in between
    static let leastContext = 16_384            // tokens. Of another engine: omp begins with more than 10,000, and some cut what is too long without a word
}

// MARK: - Words

enum CodeMode: String, Codable, CaseIterable {
    case askFirst = "ask-first", askCommands = "ask-commands", fullSpeed = "full-speed"
    /// omp's `tools.approvalMode`.
    var omp: String { ["ask-first": "always-ask", "ask-commands": "write", "full-speed": "yolo"][rawValue]! }
    /// How much it allows; going up needs a real click.
    var rank: Int { CodeMode.allCases.firstIndex(of: self)! }
}

enum CodePhase: String, Codable, CaseIterable {
    case asleep, starting, idle, saving, working, waiting, stopping, wrapping, restoring, broken
}

enum CodeWhen: String, Codable { case now, after }

enum CodeEnd: String, Codable { case completed, stopped, error }

/// The levels omp knows, lowest first. Which of them a model has stands in `CodeModel.thinking`.
let codeThinkingLevels = ["off", "auto", "minimal", "low", "medium", "high", "xhigh", "max"]

// MARK: - Shapes (section 7.3 of the plan). A key without a value is left out, unless it says "null".

protocol CodeShape: Codable, Equatable {}
extension CodeShape {
    /// The value as the page gets it.
    var json: Any {
        guard let data = try? JSONEncoder().encode(self), let value = try? JSONSerialization.jsonObject(with: data) else { return NSNull() }
        return value
    }
}

struct CodeOmp: CodeShape {
    enum State: String, Codable { case none, looking, downloading, checking, ready, failed }
    var state: State
    var version: String? = nil      // the one that is used now
    var tested: String              // the one this Capiz was tested with
    var newer: String? = nil
    var size: Int? = nil
    var got: Int? = nil
    var error: CodeErrorCode? = nil
}

struct CodeModel: CodeShape {
    var id: String
    var name: String
    var loaded: Bool
    var loading: Bool
    var sees: Bool                  // takes pictures
    var context: Int
    var thinking: [String]
}

/// Another program that answers in Chat and Code instead of oMLX.
struct CodeOther: CodeShape {
    /// `plain`: any other program that speaks like OpenAI's servers.
    enum Kind: String, Codable, CaseIterable { case lmstudio, ollama, llamacpp, plain }
    var name: String                // for people; from the program's file, never from what it says about itself
    var kind: Kind
}

struct CodeOmlx: CodeShape {
    static let app = "app.omlx"             // its bundle id
    enum State: String, Codable {
        case unknown, searching, ready, loading, needsKey = "needs-key", badKey = "bad-key", off, missing
    }
    var state: State
    var port: Int? = nil
    var error: CodeErrorCode? = nil
    var models: [CodeModel] = []
    /// Capiz's own oMLX, not the app. With `missing` and no error: its set-up is not done yet.
    var own: Bool? = nil
    /// Another engine is chosen: all of this is about that one. Left out for oMLX.
    var other: CodeOther? = nil
}

struct CodePrefs: CodeShape {
    var mode: CodeMode = .askCommands
    var model = ""                  // empty: none chosen yet
    var thinking = "medium"
    var contextCap = 131_072
    var checksAuto = true
    var lastProject: String? = nil
    /// Only models on this Mac may answer. Commands and the web search can still use the internet.
    var onlyMac = false
    var webSearch = true
    var helpers = 4                 // at the same time
    /// The agent may use Capiz's own look at a page while it works.
    var checkPage = true
    /// Lessons from one conversation to the next, one list for each project.
    var memory = false
}

/// What a folder brings along that acts by itself: settings of its own, programs, servers. Texts for the agent are not among it.
struct CodeBrings: CodeShape {
    enum Kind: String, Codable, CaseIterable { case settings, programs, servers }
    var kind: Kind
    var names: [String]             // files, or the names of the servers
}

/// May what a folder brings be used? `ask`: nobody has said it yet, or it has changed since. Until `yes` a session starts without it.
enum CodeTrustWord: String, Codable, CaseIterable { case ask, yes, no }

struct CodeProject: CodeShape {
    enum Copies: String, Codable { case ok, none }
    var id: String
    var name: String
    var place: String               // "~/…", only to look at
    var missing = false
    var copies: Copies = .ok
    var copiesWhy: CodeErrorCode? = nil
    var sessions = 0
    var updated: Int64 = 0
    /// Both are missing when the folder brings nothing that acts by itself.
    var trust: CodeTrustWord? = nil
    var brings: [CodeBrings]? = nil
    /// The real folder. Stays in Capiz: it is not one of the keys below.
    var path = ""
    private enum CodingKeys: String, CodingKey { case id, name, place, missing, copies, copiesWhy, sessions, updated, trust, brings }
}

/// "Session" of the plan (`CodeSession` is the class that runs one).
struct CodeSessionInfo: CodeShape {
    struct Last: CodeShape {
        var request: Int
        var state: CodeEnd
        var files = 0, ok = 0, look = 0, skipped = 0
    }
    var id: String
    var project: String
    var name: String
    var phase: CodePhase = .asleep
    var error: CodeErrorCode? = nil
    var mode: CodeMode
    var model: String
    var thinking: String
    var created: Int64
    var updated: Int64
    var asks = 0
    var unread = false
    var background = false
    var last: Last? = nil
    /// "provider/model" of a model on the internet that answers instead of the chosen one.
    var cloud: String? = nil
    /// true: runs without what the folder brings along.
    var guarded: Bool? = nil
}

struct CodeImage: CodeShape { var mime: String; var base64: String }

struct CodeWaiting: CodeShape {
    var text: String
    var images: [CodeImage]? = nil
    var when: CodeWhen
}

/// Something the owner pointed at in the preview.
struct CodePoint: CodeShape {
    var tag: String
    var selector: String
    var text: String
    var rect: [Double]              // x, y, width, height
}

/// How fast the model wrote in one chat or session since Capiz was opened. What a page shows is the average, `tokens / ms`. Only kept in memory.
struct AnswerSpeed: CodeShape {
    var tokens = 0
    var ms = 0.0
    var last = 0.0                  // of the last answer that counted, in tokens per second

    /// `ms`: from the first word to the last one, without the wait before it. A few words say nothing, and what came in one piece was not measured.
    static func adding(_ tokens: Int, ms: Double, to old: AnswerSpeed?) -> AnswerSpeed? {
        guard (5...10_000_000).contains(tokens), ms.isFinite, ms >= 1, ms < 86_400_000, Double(tokens) / ms <= 5 else { return old }
        let old = old ?? AnswerSpeed()
        return AnswerSpeed(tokens: old.tokens + tokens, ms: old.ms + ms, last: Double(tokens) / ms * 1_000)
    }
}

struct CodeLive: CodeShape {
    struct Queued: CodeShape { var id: String; var text: String; var when: CodeWhen }
    struct Task: CodeShape {
        enum State: String, Codable { case open, now, done, dropped }
        var text: String
        var state: State
    }
    struct Todos: CodeShape { var name: String; var tasks: [Task] }
    struct Helper: CodeShape {
        enum State: String, Codable { case working, done, failed, stopped }
        var id: String
        var name: String
        var state: State
        var note: String? = nil
        var task: String? = nil         // what it was asked to do, one line
        var steps: Int? = nil
        var since: Int64? = nil
    }
    struct Context: CodeShape { var used: Int; var max: Int; var percent: Double }
    struct Plan: CodeShape { var on: Bool }
    struct Goal: CodeShape {
        enum State: String, Codable { case active, paused, done }
        var objective: String
        var state: State
        var used: Int? = nil
        var budget: Int? = nil
    }
    struct Retry: CodeShape { var attempt: Int; var at: Int64 }

    var phase: CodePhase = .asleep
    var since: Int64 = 0
    var steps = 0
    var queue: [Queued] = []
    var todos: [Todos] = []
    var helpers: [Helper] = []
    var context: Context? = nil
    var speed: AnswerSpeed? = nil
    var plan = Plan(on: false)
    var goal: Goal? = nil
    var loop = false
    var tidying = false
    var retry: Retry? = nil

    /// `context`, `speed`, `goal` and `retry` are sent as null: an event with only the changed keys must be able to say "gone".
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(phase, forKey: .phase); try c.encode(since, forKey: .since); try c.encode(steps, forKey: .steps)
        try c.encode(queue, forKey: .queue); try c.encode(todos, forKey: .todos); try c.encode(helpers, forKey: .helpers)
        try c.encode(context, forKey: .context); try c.encode(speed, forKey: .speed); try c.encode(plan, forKey: .plan); try c.encode(goal, forKey: .goal)
        try c.encode(loop, forKey: .loop); try c.encode(tidying, forKey: .tidying); try c.encode(retry, forKey: .retry)
    }

    /// The keys that differ, for the event `live`.
    func changes(from old: CodeLive) -> [String: Any] {
        guard self != old, let now = json as? [String: NSObject], let before = old.json as? [String: NSObject] else { return [:] }
        return now.filter { before[$0.key] != $0.value }
    }
}

struct CodeCheck: CodeShape {
    enum State: String, Codable { case running, ok, look, skipped }
    var id: String
    var title: String
    var state: State
    var note: String? = nil
    var onClick = false             // runs project code, so only after a click
}

struct CodeItem: CodeShape {
    struct User: CodeShape { var text: String; var images: Int? = nil; var point: CodePoint? = nil }
    struct Thinking: CodeShape { var text: String; var done: Bool; var ms: Int? = nil }
    struct Answer: CodeShape {
        enum End: String, Codable { case stop, length, aborted, error }
        var text: String
        var done: Bool
        var end: End? = nil
    }
    struct Step: CodeShape {
        enum State: String, Codable { case writing, waiting, running, done, failed, refused, stopped }
        var tool: String
        var title: String
        var target: String? = nil
        var state: State
        var tail: String? = nil
        var long = false            // there is more than `tail`: `code.output`
        var add: Int? = nil
        var del: Int? = nil
        var ms: Int? = nil
        var helper: String? = nil
        var real: String? = nil     // the tool that ran inside this command
        var pictures: Int? = nil    // what the agent saw: `code.picture`
    }
    /// Without `code` the text is omp's; with `code` it is omp's own words for the details, if there are any.
    struct Notice: CodeShape {
        enum Level: String, Codable { case info, warn, error }
        var level: Level
        var text: String? = nil
        var code: CodeErrorCode? = nil
        /// A place in the conversation that stays marked: older parts were shortened for the model. Tokens before and after.
        enum Mark: String, Codable { case shortened }
        var mark: Mark? = nil
        var before: Int? = nil
        var after: Int? = nil
    }
    struct Result: CodeShape {
        var state: CodeEnd
        var summary: String         // the model's own words, not a check
        var files: Int              // `CodeChanges.files`
        var ms: Int
        var checks: [CodeCheck]
        var point: Bool             // "Go back" is possible
    }
    enum Body: Equatable {
        case user(User), thinking(Thinking), answer(Answer), step(Step), notice(Notice), result(Result)
    }

    var id: String
    var request: Int
    var at: Int64
    var gone: Bool? = nil           // true: belongs to a part that was set back
    var body: Body

    private enum CodingKeys: String, CodingKey { case id, kind, request, at, gone }

    init(id: String, request: Int, at: Int64, gone: Bool? = nil, body: Body) {
        self.id = id; self.request = request; self.at = at; self.gone = gone; self.body = body
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        request = try c.decode(Int.self, forKey: .request)
        at = try c.decode(Int64.self, forKey: .at)
        gone = try c.decodeIfPresent(Bool.self, forKey: .gone)
        switch try c.decode(String.self, forKey: .kind) {
        case "user": body = .user(try User(from: decoder))
        case "thinking": body = .thinking(try Thinking(from: decoder))
        case "answer": body = .answer(try Answer(from: decoder))
        case "step": body = .step(try Step(from: decoder))
        case "notice": body = .notice(try Notice(from: decoder))
        case "result": body = .result(try Result(from: decoder))
        case let other: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown kind \(other.prefix(20))")
        }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id); try c.encode(request, forKey: .request); try c.encode(at, forKey: .at)
        try c.encodeIfPresent(gone, forKey: .gone)
        switch body {
        case .user(let v): try c.encode("user", forKey: .kind); try v.encode(to: encoder)
        case .thinking(let v): try c.encode("thinking", forKey: .kind); try v.encode(to: encoder)
        case .answer(let v): try c.encode("answer", forKey: .kind); try v.encode(to: encoder)
        case .step(let v): try c.encode("step", forKey: .kind); try v.encode(to: encoder)
        case .notice(let v): try c.encode("notice", forKey: .kind); try v.encode(to: encoder)
        case .result(let v): try c.encode("result", forKey: .kind); try v.encode(to: encoder)
        }
    }
}

struct CodeAsk: CodeShape {
    enum Kind: String, Codable { case approve, form, choose, confirm, text, plan }
    struct Option: CodeShape {
        enum Tone: String, Codable { case allow, allowSession = "allow-session", deny, plain }
        var value: String           // exactly omp's label: this goes back as the answer
        var label: String
        var about: String? = nil
        var tone: Tone = .plain
        var on: Bool? = nil
    }
    struct Diff: CodeShape { var path: String; var text: String }
    struct Plan: CodeShape { var text: String; var cut: Bool }

    var id: String
    var session: String
    var kind: Kind
    var title: String
    var item: String? = nil         // the step it belongs to; with `inside` the step around it
    var at: Int64
    var until: Int64? = nil         // omp decides by itself then
    var helper: String? = nil
    // approve
    var tool: String? = nil
    var command: String? = nil
    var folder: String? = nil
    var diffs: [Diff]? = nil
    var detail: String? = nil
    var cut: Bool? = nil            // always there for `approve`: a part of what it is about is not in here
    var inside: Bool? = nil         // true: something that runs inside `item` asks, so there is only omp's own text about it
    // plan
    var plan: Plan? = nil
    // choose, approve, plan
    var options: [Option]? = nil
    var start: Int? = nil
    var many: Bool? = nil
    // confirm
    var message: String? = nil
    // text
    var hint: String? = nil
    var preset: String? = nil
    var long: Bool? = nil
    var secret: Bool? = nil
    // form
    var html: String? = nil
}

struct CodeChange: CodeShape {
    enum Kind: String, Codable { case added, changed, removed }
    var path: String
    var kind: Kind
    var add: Int? = nil
    var del: Int? = nil
    var binary = false
    var folder: Int? = nil          // a whole generated folder: number of files in it
}

struct CodeCommand: CodeShape {
    enum From: String, Codable { case omp, skill, project, mcp, other }
    struct Sub: CodeShape { var name: String; var about: String? = nil }
    var name: String
    var about: String? = nil
    var hint: String? = nil
    var from: From
    var subs: [Sub]? = nil
}

/// "Point0" of the plan: a saved copy that one can go back to.
struct CodeRestorePoint: CodeShape {
    var request: Int
    var session: String
    var at: Int64
    var text: String
    var files: Int
    var undo: Bool                  // made by "Go back" itself
    var to: Int? = nil              // then: the copy that was gone back to
}

struct CodePreviewState: CodeShape {
    enum State: String, Codable { case closed, opening, open, failed }
    enum Size: String, Codable { case mac, phone }
    var state: State = .closed
    var path: String? = nil
    var port: Int? = nil
    var size: Size = .mac
    var point = false
    var title: String? = nil
    var error: CodeErrorCode? = nil
}

// MARK: - Answers that are more than one shape

struct CodeKeyState: CodeShape { var saved: Bool }

struct CodeSnapshot: CodeShape {
    var session: CodeSessionInfo
    var items: [CodeItem]
    var older: Bool
    var asks: [CodeAsk]
    var live: CodeLive
}

struct CodeHello: CodeShape {
    var v = 1
    var seq: Int
    var omp: CodeOmp
    var omlx: CodeOmlx
    var key: CodeKeyState
    var prefs: CodePrefs
    var projects: [CodeProject]
    var sessions: [CodeSessionInfo]
    var asks: [CodeAsk]
}

struct CodeItemPage: CodeShape { var items: [CodeItem]; var older: Bool }
struct CodeOutput: CodeShape { var text: String; var cut: Bool }
/// `files`: how many files these changes are, everywhere the same number. A new folder counts with the files in it, and those that did
/// not fit into the list count too.
struct CodeChanges: CodeShape { var changes: [CodeChange]; var files: Int; var notCovered: [String]; var more: Bool }
struct CodeDiff: CodeShape { var text: String; var cut: Bool; var binary: Bool }
/// `files`: how many files `back` is. `yours`: files the owner changed since then.
struct CodeBackPlan: CodeShape { var back: [CodeChange]; var files: Int; var yours: [String] }

struct CodeBackDone: CodeShape {
    /// A conversation whose files changed. `request`: its earliest one that was set back, it has to go back too (nil: none was, only
    /// the files came back). `entry` is where that one began (nil: not known, or the files are not as they were then).
    struct Conversation: CodeShape { var session: String; var request: Int? = nil; var entry: String? = nil }
    var undo: Int
    var kept: [String]
    /// For `CodeCenter`, not for the page.
    var conversations: [Conversation] = []
    private enum CodingKeys: String, CodingKey { case undo, kept }
}

struct CodeFound: CodeShape {
    struct Port: CodeShape { var port: Int; var name: String }
    var pages: [String]
    var ports: [Port]
    var apps: [String]              // built Mac apps (`code.open` asks natively before it starts one)
}

struct CodeSkill: CodeShape {
    enum From: String, Codable { case own, project }
    var name: String
    var about: String? = nil
    var on: Bool
    var from: From
}

/// A connected tool (MCP). `target`: the program or the address, as the owner typed it.
struct CodeServer: CodeShape {
    enum Kind: String, Codable, CaseIterable { case program, address }
    var name: String
    var kind: Kind
    var target: String
    var args: [String]? = nil
    var on: Bool
    var from: CodeSkill.From
}

struct CodeAbilitiesList: CodeShape {
    var skills: [CodeSkill]
    var servers: [CodeServer]
    var trust: CodeTrustWord? = nil
    var brings: [CodeBrings]? = nil
}

/// The owner's own rules for the agent. `place`: the file, only to look at.
struct CodeRules: CodeShape { var text: String; var exists: Bool; var place: String }

/// A server that the agent started and that goes on by itself.
struct CodeService: CodeShape {
    enum State: String, Codable { case starting, running, failed }
    var name: String
    var folder: String              // "~/…"; also the way to name it when it is stopped
    var project: String? = nil      // when the folder is one of Capiz's projects
    var state: State
    var since: Int64? = nil
}

struct CodeHit: CodeShape { var session: String; var item: String; var request: Int; var at: Int64; var text: String }
struct CodeFindings: CodeShape { var hits: [CodeHit]; var more: Bool }

struct CodeGitState: CodeShape {
    /// `blocked`: this repository starts programs of its own when git looks at it, so Capiz leaves it alone.
    enum State: String, Codable { case none, ready, blocked }
    struct Version: CodeShape { var id: String; var text: String; var at: Int64 }
    var state: State
    var branch: String? = nil
    var files = 0                   // changed since the last version
    var versions: [Version] = []    // newest first
}

struct CodeLesson: CodeShape { var id: String; var text: String }

struct CodePicked: CodeShape { var path: String; var name: String; var size: Int; var image: Bool }

// MARK: - Events (section 7.4)

enum CodeEvent {
    case omp(CodeOmp)
    case omlx(CodeOmlx)
    case key(saved: Bool)
    case project(CodeProject)
    case projectGone(id: String)
    case session(CodeSessionInfo)
    case sessionGone(id: String)
    case ask(CodeAsk)
    case askGone(session: String, id: String, why: Gone)
    case item(session: String, CodeItem)
    case text(session: String, id: String, add: String)
    case out(session: String, id: String, tail: String)
    case live(session: String, set: [String: Any])          // from `CodeLive.changes`
    case check(session: String, request: Int, CodeCheck)
    case commands(session: String)
    case aside(session: String, id: String, add: String?, done: Bool, error: CodeErrorCode?)
    case draft(session: String, text: String, images: [CodeImage] = [])     // back to the composer
    case preview(CodePreviewState)
    case point(CodePoint)
    case restore(project: String)
    /// Skills, connected tools, rules or running servers are not what they were.
    case abilities

    enum Gone: String { case answered, gone, stopped }

    /// Only the session that the page watches gets these; it finds everything again in the snapshot.
    var onlyWatched: Bool {
        switch self {
        case .item, .text, .out, .live, .aside, .check, .commands: return true
        default: return false
        }
    }

    var session: String? {
        switch self {
        case .session(let s): return s.id
        case .sessionGone(let id): return id
        case .ask(let a): return a.session
        case .askGone(let s, _, _), .item(let s, _), .text(let s, _, _), .out(let s, _, _), .live(let s, _), .check(let s, _, _),
             .commands(let s), .aside(let s, _, _, _, _), .draft(let s, _, _): return s
        default: return nil
        }
    }

    var json: [String: Any] {
        switch self {
        case .omp(let v): return ["t": "omp", "omp": v.json]
        case .omlx(let v): return ["t": "omlx", "omlx": v.json]
        case .key(let saved): return ["t": "key", "saved": saved]
        case .project(let v): return ["t": "project", "project": v.json]
        case .projectGone(let id): return ["t": "projectGone", "id": id]
        case .session(let v): return ["t": "session", "session": v.json]
        case .sessionGone(let id): return ["t": "sessionGone", "id": id]
        case .ask(let v): return ["t": "ask", "ask": v.json]
        case .askGone(let s, let id, let why): return ["t": "askGone", "session": s, "id": id, "why": why.rawValue]
        case .item(let s, let v): return ["t": "item", "session": s, "item": v.json]
        case .text(let s, let id, let add): return ["t": "text", "session": s, "id": id, "add": add]
        case .out(let s, let id, let tail): return ["t": "out", "session": s, "id": id, "tail": tail]
        case .live(let s, let set): return ["t": "live", "session": s, "set": set]
        case .check(let s, let n, let v): return ["t": "check", "session": s, "request": n, "check": v.json]
        case .commands(let s): return ["t": "commands", "session": s]
        case .aside(let s, let id, let add, let done, let error):
            var out: [String: Any] = ["t": "aside", "session": s, "id": id]
            if let add { out["add"] = add }
            if done { out["done"] = true }
            if let error { out["error"] = error.rawValue }
            return out
        case .draft(let s, let text, let images):
            var out: [String: Any] = ["t": "draft", "session": s, "text": text]
            if !images.isEmpty { out["images"] = images.map(\.json) }
            return out
        case .preview(let v): return ["t": "preview", "preview": v.json]
        case .point(let v): return ["t": "point", "point": v.json]
        case .restore(let id): return ["t": "restore", "project": id]
        case .abilities: return ["t": "abilities"]
        }
    }

    static func batch(_ events: [CodeEvent], seq: Int) -> [String: Any] { ["v": 1, "seq": seq, "events": events.map(\.json)] }
}

// MARK: - Commands (section 7.2)

/// What one value of a payload may be.
enum CodeField {
    case id, session, bool, yes, path, port, level, image, point, form, name
    case text(ClosedRange<Int>)             // UTF-16 length, as JavaScript counts
    case ascii(ClosedRange<Int>)
    case word([String])
    case int(ClosedRange<Int>)
    case number
    indirect case list(CodeField, ClosedRange<Int>)

    func accepts(_ value: Any) -> Bool {
        switch self {
        case .id: return CodeField.matches(value, "^[a-z0-9-]{1,64}$")
        case .session: return CodeField.matches(value, "^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")
        case .name: return CodeField.matches(value, "^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$")
        case .bool: return CodeField.bool(value) != nil
        case .yes: return CodeField.bool(value) == true
        case .path: return (value as? String).map(CodeField.isPath) ?? false
        case .port: return CodeField.int(value).map { (1...65_535).contains($0) } ?? false
        case .level: return codeThinkingLevels.contains(value as? String ?? "")
        case .text(let size): return (value as? String).map { size.contains($0.utf16.count) } ?? false
        case .ascii(let size): return (value as? String).map { size.contains($0.utf8.count) && $0.utf8.allSatisfy { (33...126).contains($0) } } ?? false
        case .word(let words): return words.contains(value as? String ?? "")
        case .int(let range): return CodeField.int(value).map(range.contains) ?? false
        case .number: return CodeField.number(value) != nil
        case .list(let of, let size): return (value as? [Any]).map { size.contains($0.count) && $0.allSatisfy(of.accepts) } ?? false
        case .image:
            guard let image = value as? [String: Any], Set(image.keys) == ["mime", "base64"] else { return false }
            guard let text = image["base64"] as? String, !text.isEmpty, text.utf8.count <= (CodeLimit.imageBytes + 2) / 3 * 4 else { return false }
            return CodeField.word(["image/png", "image/jpeg", "image/gif", "image/webp"]).accepts(image["mime"] ?? "")
        case .point:
            guard let point = value as? [String: Any], Set(point.keys) == ["tag", "selector", "text", "rect"], let rect = point["rect"] as? [Any] else { return false }
            return CodeField.text(1...40).accepts(point["tag"] ?? 0) && CodeField.text(0...500).accepts(point["selector"] ?? 0)
                && CodeField.text(0...200).accepts(point["text"] ?? 0) && rect.count == 4 && rect.allSatisfy(CodeField.number.accepts)
        case .form:
            guard let data = value as? [String: Any], data.count <= 200 else { return false }
            let text = CodeField.text(0...CodeLimit.text)
            return data.allSatisfy { name, entry in
                CodeField.text(1...200).accepts(name)
                    && (text.accepts(entry) || CodeField.number(entry) != nil || CodeField.bool(entry) != nil || CodeField.list(text, 0...200).accepts(entry))
            }
        }
    }

    // `1 as? Bool` works in Swift, so true and 1 are told apart by their real type.
    static func bool(_ value: Any?) -> Bool? {
        guard let n = value as? NSNumber, CFGetTypeID(n) == CFBooleanGetTypeID() else { return nil }
        return n.boolValue
    }
    static func number(_ value: Any?) -> Double? {
        guard let n = value as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), n.doubleValue.isFinite else { return nil }
        return n.doubleValue
    }
    static func int(_ value: Any?) -> Int? {
        guard let d = number(value), d == d.rounded(), abs(d) <= 9_007_199_254_740_991 else { return nil }
        return Int(d)
    }
    /// Only the form of the path. That it stays inside the project is checked when it is opened (`CodeFiles`).
    static func isPath(_ path: String) -> Bool {
        !path.isEmpty && path.utf8.count <= CodeLimit.path && !path.utf8.contains(0)
            && path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { !["", ".", ".."].contains($0) }
    }
    private static func matches(_ value: Any, _ pattern: String) -> Bool {
        guard let text = value as? String else { return false }
        return text.range(of: pattern, options: .regularExpression) == text.startIndex..<text.endIndex
    }
}

/// The closed list of keys of one command.
struct CodeRule {
    var needs: [String: CodeField] = [:]
    var may: [String: CodeField] = [:]
    var oneOf: [String] = []                    // exactly one of these keys of `may`
    var click = false                           // always needs a real click (others: see `CodeRule.all`)
    var also: (([String: Any]) -> Bool)? = nil

    /// The body as the handler gets it: it always has the key `op`.
    func accepts(_ body: [String: Any]) -> Bool {
        for (key, value) in body where key != "op" {
            guard let field = needs[key] ?? may[key], field.accepts(value) else { return false }
        }
        guard needs.keys.allSatisfy({ body[$0] != nil }) else { return false }
        if !oneOf.isEmpty && oneOf.filter({ body[$0] != nil }).count != 1 { return false }
        return also?(body) ?? true
    }

    private static let session: [String: CodeField] = ["session": .session]
    private static let project: [String: CodeField] = ["project": .id]
    private static let request = CodeField.int(1...1_000_000_000)
    private static let model = CodeField.text(1...300)
    /// Names of skills, connected tools and servers: they end up in settings files and arguments, so nothing but plain signs.
    private static let word = CodeField.name
    private static let mode = CodeField.word(CodeMode.allCases.map(\.rawValue))
    private static func with(_ a: [String: CodeField], _ b: [String: CodeField]) -> [String: CodeField] { a.merging(b) { _, new in new } }

    /// Every command. A real click is also needed for: an answer that allows something, a looser mode, checks with `onClick`.
    static let all: [String: CodeRule] = [
        "code.hello": CodeRule(),
        "code.watch": CodeRule(needs: session),                 // or null, see `accepts` below
        "code.items": CodeRule(needs: with(session, ["before": .id, "limit": .int(1...CodeLimit.items)])),
        "code.output": CodeRule(needs: session, may: ["item": .id]),
        "code.prefs.set": CodeRule(may: ["mode": mode, "model": model, "thinking": .level, "contextCap": .int(4_096...4_194_304), "checksAuto": .bool,
                                         "onlyMac": .bool, "webSearch": .bool, "helpers": .int(1...CodeLimit.helpers), "checkPage": .bool, "memory": .bool],
                                   also: { $0.keys.contains { $0 != "op" } }),
        "code.omp.download": CodeRule(needs: ["version": .word(["tested", "latest"])], click: true),
        "code.omp.cancel": CodeRule(),
        "code.omp.look": CodeRule(),
        "code.key.set": CodeRule(needs: ["key": .ascii(1...CodeLimit.key)], click: true),
        "code.key.clear": CodeRule(),
        "code.omlx.find": CodeRule(may: ["port": .port]),
        "code.omlx.load": CodeRule(needs: ["model": model]),
        "code.omlx.open": CodeRule(click: true),
        "code.project.add": CodeRule(),
        "code.project.remove": CodeRule(needs: project),
        "code.session.new": CodeRule(needs: project, may: ["name": .text(1...CodeLimit.name)]),
        "code.session.rename": CodeRule(needs: with(session, ["name": .text(1...CodeLimit.name)])),
        "code.session.delete": CodeRule(needs: session),
        "code.session.warm": CodeRule(needs: session),
        "code.session.retry": CodeRule(needs: session),
        "code.send": CodeRule(needs: with(session, ["text": .text(0...CodeLimit.text), "when": .word(["now", "after"])]),
                              may: ["images": .list(.image, 1...CodeLimit.images), "point": .point],
                              also: { body in
                                  let images = (body["images"] as? [[String: Any]] ?? []).compactMap { $0["base64"] as? String }
                                  let text = (body["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                                  return (!text.isEmpty || !images.isEmpty) && images.reduce(0) { $0 + $1.utf8.count } <= CodeLimit.allImageBytes / 3 * 4
                              }),
        "code.stop": CodeRule(needs: session),
        "code.queue.remove": CodeRule(needs: with(session, ["id": .id])),
        "code.answer": CodeRule(needs: with(session, ["ask": .id]),
                                may: ["value": .text(0...CodeLimit.text), "yes": .bool, "data": .form, "cancel": .yes, "because": .text(1...CodeLimit.question)],
                                oneOf: ["value", "yes", "data", "cancel"]),         // `because` only with a refusal, see `CodeBridge.gate`
        "code.mode.set": CodeRule(needs: with(session, ["mode": mode])),
        "code.model.set": CodeRule(needs: with(session, ["model": model]), may: ["thinking": .level]),
        "code.plan.set": CodeRule(needs: with(session, ["on": .bool])),
        "code.goal.set": CodeRule(needs: with(session, ["action": .word(["create", "pause", "resume", "drop"])]),
                                  may: ["objective": .text(1...CodeLimit.question), "budget": .int(1...1_000_000_000)],
                                  also: { ($0["action"] as? String == "create") == ($0["objective"] != nil) && ($0["budget"] == nil || $0["objective"] != nil) }),
        "code.compact": CodeRule(needs: session),
        "code.aside": CodeRule(needs: with(session, ["question": .text(1...CodeLimit.question)])),
        "code.aside.stop": CodeRule(needs: session),
        "code.helper.stop": CodeRule(needs: with(session, ["helper": .id])),
        "code.helper.tell": CodeRule(needs: with(session, ["helper": .id, "text": .text(1...CodeLimit.question)])),
        "code.commands": CodeRule(needs: session),
        "code.changes": CodeRule(needs: with(session, ["request": request])),
        "code.diff": CodeRule(needs: with(session, ["request": request, "path": .path])),
        "code.restore.list": CodeRule(needs: project),
        "code.restore.look": CodeRule(needs: with(project, ["request": request])),
        "code.restore.go": CodeRule(needs: with(project, ["request": request, "replaceYours": .bool]), click: true),
        "code.checks.run": CodeRule(needs: session, may: ["ids": .list(.id, 1...50)]),
        "code.preview.find": CodeRule(needs: project),
        "code.preview.open": CodeRule(needs: project, may: ["path": .path, "port": .port], oneOf: ["path", "port"]),
        "code.preview.place": CodeRule(needs: ["x": .number, "y": .number, "w": .number, "h": .number, "radius": .number, "visible": .bool]),
        "code.preview.set": CodeRule(may: ["size": .word(["mac", "phone"]), "point": .bool, "reload": .yes], also: { $0.keys.contains { $0 != "op" } }),
        "code.preview.close": CodeRule(),
        // `copy`: the copy from before this request instead of the folder of today.
        "code.show": CodeRule(may: ["project": .id, "path": .path, "copy": request, "place": .word(["omp"])], oneOf: ["project", "place"],
                              also: { ($0["path"] == nil || $0["project"] != nil) && ($0["copy"] == nil || $0["path"] != nil) }),
        "code.open": CodeRule(needs: with(project, ["path": .path]), click: true),
        "code.pick": CodeRule(needs: session),
        "code.project.trust": CodeRule(needs: with(project, ["use": .bool])),       // a click when `use` is true
        "code.abilities": CodeRule(may: project),
        "code.skill.set": CodeRule(needs: ["name": word, "on": .bool]),              // a click when `on` is true
        "code.server.add": CodeRule(needs: ["name": word, "kind": .word(CodeServer.Kind.allCases.map(\.rawValue)), "target": .text(1...CodeLimit.path)],
                                    may: ["args": .list(.text(0...CodeLimit.path), 0...50)], click: true),
        "code.server.set": CodeRule(needs: ["name": word, "on": .bool]),            // a click when `on` is true
        "code.server.remove": CodeRule(needs: ["name": word]),
        "code.rules": CodeRule(may: project),
        "code.rules.set": CodeRule(needs: ["text": .text(0...CodeLimit.rules)], may: project),
        "code.services": CodeRule(),
        "code.services.stop": CodeRule(needs: ["name": word, "folder": .text(1...CodeLimit.path)]),     // always a click, see the bridge
        "code.find": CodeRule(needs: ["text": .text(2...200)]),
        "code.git": CodeRule(needs: project),
        "code.git.begin": CodeRule(needs: project, may: ["text": .text(1...200)], click: true),
        "code.git.save": CodeRule(needs: with(project, ["text": .text(1...200)]), click: true),
        "code.memory": CodeRule(needs: project),
        "code.memory.remove": CodeRule(needs: with(project, ["id": .id])),
        "code.picture": CodeRule(needs: with(session, ["item": .id, "n": .int(0...50)]))
    ]

    /// The only way in for `CodeBridge`: true if this command exists and its payload is allowed.
    static func accepts(_ command: String, _ body: [String: Any]) -> Bool {
        guard let rule = all[command] else { return false }
        if command == "code.watch", body["session"] is NSNull { return Set(body.keys).subtracting(["op"]) == ["session"] }
        return rule.accepts(body)
    }
}

// MARK: - The parts (section 7.6). All calls and all closures on the main thread, unless a function is `async`.

/// Everything `OmpProcess` needs for a start. It makes the arguments, the environment and the settings files from it.
struct OmpStartPlan {
    var program: URL                // from `OmpInstalling.verified`
    var data: URL                   // D/code
    var project: URL
    var folder: URL                 // the session's own folder: capiz.yml, omp/
    var ompSession: String          // omp's id of the conversation
    var mode: CodeMode
    var model: String
    var thinking: String
    var models: [CodeModel]
    var port: Int
    var contextCap: Int
    var key: String                 // never into a log, an argument or a file of omp; empty: oMLX needs none
    var own = false                 // the key is that of Capiz's own oMLX: nobody can type another one
    var other: CodeOther? = nil     // another engine answers: `key` is empty then
    var version = ""                // of omp, for what only newer ones can do
    /// The folder brings something that acts by itself, and the owner has not said yes: start without it.
    var guarded = false
    /// The owner said yes to exactly what the folder brings. Without that nothing of a project acts by itself, also not what comes later.
    var trusted = false
    /// It brings settings of its own (then a guarded start asks for every command).
    var ownSettings = false
    var onlyMac = false
    var webSearch = true
    var helpers = 4
    var checkPage = true
    var memory = false
    var skillsOff: [String] = []
}

/// omp is ready: the answers of the hello.
struct OmpReady {
    var state: [String: Any]        // get_state
    var models: [[String: Any]]     // get_available_models, only provider "omlx"
}

struct OmpExit {
    var asked: Bool                 // `stop` was called
    var ready: Bool                 // it had been ready
    var status: Int32?              // exit code, or nil if it was ended by `signal`
    var signal: Int32?
    var error: CodeError?           // nil if asked; else start_failed or stopped_itself
}

/// One running omp (`OmpProcess`).
protocol OmpLink: AnyObject {
    /// Joined, read frames in their order, several at once. Answers to `send` and the hello are not among them.
    var onFrames: (([[String: Any]]) -> Void)? { get set }
    var onReady: ((OmpReady) -> Void)? { get set }
    /// Comes exactly once for each start, also when it never got ready.
    var onExit: ((OmpExit) -> Void)? { get set }
    var pid: Int32? { get }
    /// The last 64 KB of its error output, for "Show details" only.
    var errorTail: String { get }
    /// Writes the settings, starts omp and does the whole hello.
    func start(_ plan: OmpStartPlan)
    /// Writes the session's settings again while omp runs (mode, model). omp takes them over by itself, surely after 1.5 s.
    func rewrite(_ plan: OmpStartPlan)
    /// Adds an `id` and gives back the first answer with it: `data` (or empty), or a failure with omp's words as `detail`.
    func send(_ command: [String: Any], reply: ((Result<[String: Any], CodeError>) -> Void)?)
    func stop(within: TimeInterval, done: @escaping () -> Void)
}

struct CodeJob {
    var program: URL
    var arguments: [String]
    var folder: URL
    var environment: [String: String]
    var byteLimit: Int
    var seconds: Double
}

struct CodeJobResult {
    var output: Data                // both outputs, in the order in which they came
    var status: Int32?              // nil: it did not start or was ended
    var cut: Bool
    var timedOut: Bool
}

protocol CodeRunning {
    func run(_ job: CodeJob) async -> CodeJobResult
}

protocol OmpInstalling: AnyObject {
    var state: CodeOmp { get }
    var onChange: ((CodeOmp) -> Void)? { get set }
    func download(latest: Bool)
    func look()
    func cancel()
    /// Checks the file again (signature) and gives the program. Before every start.
    func verified() async -> Result<URL, CodeError>
}

/// Where Capiz's own oMLX answers. The process is known by its number and its start time; `key` opens chat and models, not the administration.
struct OmlxSeat: Equatable { var pid: Int32; var started: UInt64; var port: Int; var key: String }

/// Capiz's own oMLX, as `OmlxClient` sees it (the set-up, `SetupCenter`).
protocol OmlxOwn: AnyObject {
    /// The owner chose it: then `OmlxClient` looks at it alone, never at the app or at port 8000.
    var isChosen: Bool { get }
    /// Its set-up is not done yet (it runs, waits, was stopped or failed). Then there is nothing to start.
    var isComing: Bool { get }
    var seat: OmlxSeat? { get }
    /// Starts it if needed. nil: it does not start.
    func ready() async -> OmlxSeat?
    /// The name for people of one of its models. nil: Capiz did not load it, so it is not shown.
    func name(of model: String) -> String?
    /// Another engine, while the owner uses that one. Then `isChosen` is false.
    var other: OmlxOther? { get }
}
extension OmlxOwn { var other: OmlxOther? { nil } }

/// Another engine that the owner chose, as `OmlxClient` sees it. It never gets a key.
protocol OmlxOther: AnyObject {
    /// Known at once, without a look: so every state names it, also `searching`.
    var who: CodeOther { get }
    /// Who answers and with which models. Asks only while the program that was chosen holds the port alone. `other` is always set in the result.
    func look() async -> CodeOmlx
    /// In the last moment before something is sent: a connection to this port surely ends up in it. nil: yes. `omlx_other`: it is not the same program any more, or
    /// not alone. `busy`: it took no connection in so many seconds. Then nothing may be sent.
    func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode?
    /// Before a request that counts: makes sure that the engine can say how much this model will read at once. If it can't yet, the model is asked for one word.
    /// True: that was needed, and the next look knows it.
    func wake(_ model: String) async -> Result<Bool, CodeError>
}
extension OmlxOther { func wake(_ model: String) async -> Result<Bool, CodeError> { .success(false) } }

protocol OmlxFinding: AnyObject {
    var state: CodeOmlx { get }
    /// The key is only for the oMLX app: false after `find` found a server that somebody else started.
    var mayHaveKey: Bool { get }
    /// The key of Capiz's own oMLX, for the last moment before it goes to this port. Never the stored one. `omlx_off`: that one is not there any more. `busy`: it took
    /// no connection in so many seconds, so nobody knows who would get the key.
    func ownKey(at port: Int, seconds: Double) async -> Result<String, CodeError>
    /// For the last moment before an omp gets the port of the oMLX app, or a request while it knows that port: a connection to it surely ends up in the app. nil: yes.
    /// `omlx_off`: the app has ended, its server is not at this port any more, or something else was chosen. `busy`: it took no connection in so many seconds.
    func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode?
    /// The oMLX app has ended. Whoever knows its port must not use it any more: another program can listen there next.
    var onGone: (() -> Void)? { get set }
    /// Capiz's own oMLX, if there is a set-up. What it says counts at once, `state` only after the next `find`.
    var own: OmlxOwn? { get }
    /// Another engine, while the owner uses that one. It counts at once too, and there is no key for it.
    var other: OmlxOther? { get }
    var onChange: ((CodeOmlx) -> Void)? { get set }
    func find(port: Int?) async -> CodeOmlx
    func load(_ model: String) async -> CodeOmlx
    /// `OmlxOther.wake`, and the look after it. nil: with oMLX, and if there was nothing to find out.
    func measure(_ model: String) async -> Result<CodeOmlx?, CodeError>
}
extension OmlxFinding {
    func measure(_ model: String) async -> Result<CodeOmlx?, CodeError> { .success(nil) }
    func ownKey(at port: Int, seconds: Double) async -> Result<String, CodeError> { .failure(CodeError(.omlx_off)) }
    func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? { .omlx_off }
    var onGone: (() -> Void)? { get { nil } set {} }
    var own: OmlxOwn? { nil }
    var other: OmlxOther? { nil }
}

protocol CodeStoring: AnyObject {
    var folder: URL { get }                                             // D/code
    var prefs: CodePrefs { get set }                                    // setting saves

    var projects: [CodeProject] { get }
    /// `folder` comes from the native panel. The same folder twice gives the project that is already there.
    func addProject(_ folder: URL) -> Result<CodeProject, CodeError>
    /// The real folder, checked again: `folder_gone`, `folder_denied`.
    func openProject(_ id: String) -> Result<URL, CodeError>
    /// Forgets the project with its sessions. The project's own files stay.
    func removeProject(_ id: String)
    /// Counts up. A number that was not needed after all can be given back while it is the last one.
    func nextRequest(project: String) -> Int
    func giveBack(request: Int, project: String)

    var sessions: [CodeSessionInfo] { get }                             // newest first, all `asleep`
    func newSession(project: String, name: String?) -> Result<CodeSessionInfo, CodeError>
    func save(_ session: CodeSessionInfo)
    func removeSession(_ id: String)
    func sessionFolder(_ id: String) -> URL?
    /// omp's own id of the conversation; it can change after a "/" command.
    func ompSession(_ id: String) -> String?
    func setOmpSession(_ id: String, to omp: String)

    /// The last entry with an id counts, so an item that changed is just added again.
    func append(_ item: CodeItem, session: String)
    /// The last `limit` items before this one (nil: from the end), oldest first.
    func items(session: String, before: String?, limit: Int) -> CodeItemPage
    func saveOutput(_ text: String, session: String, item: String)
    func output(session: String, item: String) -> CodeOutput?

    var hasKey: Bool { get }
    func setKey(_ key: String?) -> Bool                                 // nil deletes it
    /// The key stays inside `body`. nil: there is none.
    func withKey<T>(_ body: (String) -> T) -> T?

    /// What the owner said about the things this project brings along. nil: nothing yet.
    func trust(_ project: String) -> CodeTrustSaid?
    func setTrust(_ project: String, _ said: CodeTrustSaid)
    /// Names of skills that no session gets.
    var skillsOff: [String] { get set }
}
extension CodeStoring {
    func trust(_ project: String) -> CodeTrustSaid? { nil }
    func setTrust(_ project: String, _ said: CodeTrustSaid) {}
    var skillsOff: [String] { get { [] } set {} }
}

/// `print`: the fingerprint of what was there when the owner answered (`CodeTrust.Look`). Something else there: ask again.
struct CodeTrustSaid: Codable, Equatable { var use: Bool; var print: String }

/// What a tool of Capiz tells the agent.
struct CodeToolAnswer: Equatable { var text: String; var isError = false }

struct CodePointInfo: Equatable {
    var request: Int
    var made: Int64
    var notCovered: [String] = []
    var error: CodeErrorCode? = nil                                     // copy_failed, copies_none: no way back to here
}

protocol CodeRestoring: AnyObject {
    /// Can this folder have saved copies? nil: yes.
    func why(_ project: CodeProject) -> CodeErrorCode?
    /// Finishes or undoes what a crash left half done. Once, at the start of Capiz.
    func repair(_ projects: [CodeProject]) async

    /// Before request `n` of session `s`; `text` = the first words of the request.
    func before(_ p: CodeProject, _ n: Int, _ s: String, text: String) async -> CodePointInfo
    /// Can be called again when omp worked on by itself. `free`: times (milliseconds) in which the request could not change anything, so what
    /// was changed then is the owner's.
    func after(_ p: CodeProject, _ n: Int, free: [ClosedRange<Int64>]) async -> CodeChanges
    /// Such a time is over while the request goes on. It is written down at once, in case Capiz ends before `after`.
    func addFree(_ p: CodeProject, _ n: Int, _ time: ClosedRange<Int64>)
    /// omp's id of the message that began the request, for the way back.
    func setEntry(_ p: CodeProject, _ n: Int, _ entry: String)
    func drop(_ p: CodeProject, _ n: Int) async
    func removeAll(project id: String) async

    func list(_ p: CodeProject) async -> [CodeRestorePoint]             // newest first
    func changes(_ p: CodeProject, _ n: Int) async -> CodeChanges
    func diff(_ p: CodeProject, _ n: Int, _ path: String) async -> CodeDiff
    /// The folder with the copy from before request `n`. nil: there is none.
    func saved(_ p: CodeProject, _ n: Int) async -> URL?
    func look(_ p: CodeProject, _ n: Int) async -> Result<CodeBackPlan, CodeError>
    /// `undo` = the number of the new point that is made first (`CodeStoring.nextRequest`).
    func go(_ p: CodeProject, _ n: Int, undo: Int, replaceYours: Bool) async -> Result<CodeBackDone, CodeError>
}

protocol CodeChecking: AnyObject {
    /// Which checks fit these changes; nothing runs yet. Those with `onClick` run only when the owner asks.
    func plan(_ p: CodeProject, _ c: [CodeChange]) async -> [CodeCheck]
    func run(_ id: String, _ p: CodeProject, _ c: [CodeChange]) async -> CodeCheck
}

/// What the preview saw while a page loaded, for the checks. Nothing here comes from the model.
struct CodePageProbe: Equatable {
    var opened: Bool
    var missing: [String] = []                                          // files the page asked for that are not there
    var errors: [String] = []                                           // script errors
    var width = 0                                                       // of the content, on a phone 390 points wide
}

protocol CodePreviewing: AnyObject {
    var state: CodePreviewState { get }
    var onChange: ((CodePreviewState) -> Void)? { get set }
    var onPoint: ((CodePoint) -> Void)? { get set }
    /// `omp`: the running omps of this project; only servers below them are offered.
    func find(_ p: CodeProject, omp: [Int32]) async -> CodeFound
    func open(_ p: CodeProject, path: String)
    func open(_ p: CodeProject, port: Int)
    /// `r` in points of the main web view, from its top left corner.
    func place(_ r: CGRect, radius: Double, visible: Bool)
    func set(size: CodePreviewState.Size?, point: Bool?)
    func reload()
    func close()
    /// Opens the page out of sight, with its own web view.
    func probe(_ p: CodeProject, path: String) async -> CodePageProbe
}

/// Frames in, events out. Pure: no clock, no disk, no process.
protocol CodeReducing {
    mutating func take(_ frame: [String: Any], at: Int64) -> [CodeEvent]
}
