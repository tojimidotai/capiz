import Foundation

/// The set-up on this Mac: Capiz gets its own oMLX, a model and oh-my-pi with one click, and runs that oMLX itself. What its parts share,
/// and what the page and Capiz tell each other. The other side of this contract is `Web/studio/mac-models.mjs`;
/// `tests/setup/contract/*.json` holds examples, and tests on both sides read them. This file does nothing by itself: no process, no network, no disk.

// MARK: - Errors

/// The only texts with which a `setup.*` command or a job may fail. The page has the words (`mac-models.mjs`).
enum SetupErrorCode: String, Codable, CaseIterable {
    case system             // this macOS can't run the engine
    case offline            // no connection; a running job goes on by itself, then its state is `waiting`
    case server_busy        // the server answered, but not with the file
    case gone               // the file is no longer there: a newer Capiz is needed
    case no_space, bad_file // the disk is full; size or SHA-256 or the maker's signature is wrong
    case start_failed       // the engine did not start, or ended at once
    case no_memory          // the model does not fit into the memory that is free now
    case omp_failed         // oh-my-pi could not be got; Code says why
    case in_use             // an answer is being written with it
    case not_now, need_click, bad_request
}

struct SetupError: Error, Equatable {
    var code: SetupErrorCode
    init(_ code: SetupErrorCode) { self.code = code }
}

// MARK: - Limits

enum SetupLimit {
    static let request = 4 << 10            // bytes of a command
    static let air = 2_000_000_000          // stays free beside what is loaded
    static let healthSeconds = 60.0         // from the start of the engine to its first answer
    static let stopSeconds = 10.0, quitSeconds = 3.0
    static let restarts = 3                 // in a row, then it says that it stopped
    static let retrySeconds = [2.0, 5, 10, 20, 30]      // the last one again and again, while there is no connection
    /// What oMLX remembers of the last chats, so that a follow-up starts at once: only in the memory, never on the disk. By GB of memory of this Mac.
    static func cache(_ memory: Int) -> String { memory < 24 ? "1GB" : memory < 32 ? "2GB" : "4GB" }
    static let unloadSeconds = 600          // a model that nobody asks leaves the memory
    static let otherContext = 4_096...4_194_304         // tokens that somebody may type for another engine
    static let pushSeconds = 0.25
}

// MARK: - What is offered: Capiz's own list, never an address, size or hash from the page

struct SetupFile: Equatable {
    var path: String                        // inside the folder of the model, no "..", no leading "/"
    var size: Int
    var sha256: String
}

struct SetupModel: Equatable {
    var id: String                          // last part of `repository`: how oMLX names it, and how Chat and Code store it
    var repository: String                  // "owner/name" at Hugging Face
    var revision: String                    // the commit, 40 hex
    var name: String                        // "Gemma 4 E4B"
    var about: String                       // English, one short line
    var maker: String                       // "Google"
    var license: String
    var sees: Bool
    var context: Int
    var popular = 0                         // its place among the most downloaded ones, 1 = the most; 0: not known
    var rules: String? = nil                // https address of its maker's rules of use, if there are some beside the licence
    var files: [SetupFile]
    var bytes: Int { files.reduce(0) { $0 + $1.size } }
}

struct SetupRelease: Codable, Equatable {
    var version: String
    var name: String                        // of the file
    var size: Int
    var sha256: String
}

// MARK: - Shapes. A key without a value is left out.

/// How a model goes with the memory of this Mac.
enum SetupFit: String, Codable { case yes, slow, no }
/// Whose oMLX answers in Chat and Code. `other`: another engine instead, see `SetupState.other`. `none`: nothing is here yet.
enum SetupUse: String, Codable { case none, own, app, other }
enum SetupGoal: String, Codable, CaseIterable { case chat, code, model, engine }
enum SetupPart: String, Codable, CaseIterable { case omp, engine, model, start }

struct SetupJob: Codable, Equatable {
    /// `running` loads, `checking` reads what was loaded (or unpacks, or starts), `waiting` for the connection and goes on by itself,
    /// `stopped` by the owner or because Capiz was closed, `failed` with `error`. The last two go on with `setup.resume`.
    enum State: String, Codable { case running, checking, waiting, stopped, failed }
    var goal: SetupGoal
    var parts: [SetupPart]                  // the ones this job has, in order
    var at: SetupPart
    var state: State
    var model: String? = nil                // id
    var got = 0, size = 0                   // bytes of the part it is at
    var allGot = 0, allSize = 0             // bytes of the whole job
    var left: Int? = nil                    // seconds, measured; not there before it can be known
    var error: SetupErrorCode? = nil
}

/// Another engine on this Mac: the one that Capiz knows (`SetupState.other`), or one that `setup.other.look` found.
struct SetupOtherEngine: CodeShape {
    /// The page has the words. With all but `too_small` it can't be used now.
    enum Problem: String, Codable, CaseIterable {
        case off            // nobody answers at its port
        case changed        // something else is at its port now, or it was started again and its file does not say who it is: the owner has to choose it once more
        case shared         // a second program listens at the same port, so nobody knows who would get what is sent
        case needs_key      // it asks for a key, and Capiz gives none to it
        case not_engine     // it does not answer like an engine
        case omlx           // it is an oMLX: that one has its own way
        case project        // it was started from a project of Code, perhaps by omp
        case too_small      // good for Chat, but its model for Code reads less at once than `CodeLimit.leastContext`
    }
    var port: Int
    var name: String                        // for people; from the program's file, never from what it says about itself
    var kind: CodeOther.Kind
    /// Tokens that are read at once: by its model for Code, or in an answer of `setup.other.look` by the one of its models that reads least. Left out: the
    /// program does not say it. Then the page asks for it, if the kind is `plain`.
    var context: Int? = nil
    var problem: Problem? = nil
}

/// The answer of `setup.other.look`. All other commands answer with the state.
struct SetupFound: CodeShape { var found: [SetupOtherEngine] }

struct SetupState: Codable, Equatable {
    struct Mac: Codable, Equatable {
        var memory: Int                     // GB, as Apple says it
        var system: String                  // "27.2"
        var problem: SetupErrorCode? = nil  // `system`: the engine can't run here
        var free: Int                       // bytes on the disk of Capiz's data
    }
    struct Engine: Codable, Equatable {
        var version: String? = nil          // the one that is here
        var offered: String                 // the one this Capiz was tested with
        var newer = false                   // `offered` is newer than `version`
        var download: Int                   // bytes
        var running = false
        var broken = false                  // changed or stopped several times: install it again
    }
    struct Model: Codable, Equatable {
        var id: String, name: String, about: String, maker: String, license: String
        var bytes: Int
        var sees: Bool
        var fits: SetupFit
        var needs: Int                      // GB of memory a Mac should have
        var here = false
        var got = 0                         // of an unfinished download
        var start = false                   // the one that is offered first
        var best = false                    // the best one that fits this Mac
        var popular = 0                     // 1 = the most downloaded one of the list; 0: not known
        var rules: String? = nil            // of its maker: the page says so and links there before the download
    }
    struct Uses: Codable, Equatable { var chat: String; var code: String }      // model ids of new chats and new sessions, or ""
    var mac: Mac
    var use: SetupUse
    var app: Bool                           // the oMLX app is on this Mac
    var omp: Bool                           // oh-my-pi is here
    var ompSize: Int
    var engine: Engine
    var models: [Model]
    var used: Int                           // bytes of Capiz's own models, with the unfinished parts
    var uses: Uses
    /// Capiz's own oMLX is chosen, but it can't answer before the job is done: the engine or every model is missing, or
    /// both came with this job and it is starting them. Questions of Chat wait then.
    /// A job that gets something else (oh-my-pi, a second model) makes nobody wait.
    var coming = false
    var job: SetupJob? = nil
    /// Another engine that Capiz knows. It answers if `use` is `other`. Else it is only offered, and has no `problem`, because nobody asks it.
    var other: SetupOtherEngine? = nil
}

// MARK: - The parts. All calls and closures on the main thread, unless a function is `async`.

/// What a part of a job tells while it works. `checking`: nothing is loaded any more, it takes a moment.
struct SetupProgress: Equatable { var got: Int; var size: Int; var checking = false; var waiting = false }

/// Gets, checks, unpacks and removes Capiz's own copy of oMLX, `<data>/engine.noindex`.
protocol EngineInstalling: AnyObject {
    var offered: SetupRelease? { get }      // nil: none for this macOS
    var installed: String? { get }          // version
    /// `offered` is newer than the one that is here, or the same version in another file: macOS was changed.
    var isOlder: Bool { get }
    /// Goes on where it stopped. Throws `SetupError`, or `CancellationError` when its task is cancelled; what was loaded stays.
    func install(_ tell: @escaping (SetupProgress) -> Void) async throws
    /// The program to start, after a look at its seal: the whole one before the first start of this run of Capiz, a quick one later.
    func program() async -> Result<URL, SetupError>
    var partBytes: Int { get }
    func dropPart()
    /// Deletes versions before the current one. Nothing may run from them any more.
    func dropOlder() async
    func remove() async -> Bool
}
extension EngineInstalling { var isOlder: Bool { false }; func dropOlder() async {} }      // a stand-in has only one

/// The models that Capiz loaded, `<data>/models.noindex/<owner>/<name>`.
protocol ModelStoring: AnyObject {
    var catalog: [SetupModel] { get }
    var folder: URL { get }
    func isHere(_ id: String) -> Bool
    func got(_ id: String) -> Int           // bytes of an unfinished download
    func get(_ id: String, _ tell: @escaping (SetupProgress) -> Void) async throws
    func dropPart(_ id: String)
    /// Before oMLX looks into the folder: a model there is exactly what Capiz loaded. Gives the ids of those that were not. They are unfinished then:
    /// what is right of them stays, and `get` loads the rest.
    func check() async -> [String]
    func remove(_ id: String) -> Bool       // also what is unfinished
}

/// Runs Capiz's own oMLX as a child of this Capiz: only 127.0.0.1, a port and keys of its own for one run of Capiz.
protocol EngineRunning: AnyObject {
    /// Where it answers; nil while it does not run.
    var seat: OmlxSeat? { get }
    var isBroken: Bool { get }
    /// Counts up when its port and key are no longer good for anybody: somebody else took the port, so both are new, or it has given up. `onChange` comes
    /// then too, also while `seat` is nil. An omp got both once, at its start: it has to end (`CodeCenter.sleepNow`).
    var turn: Int { get }
    var onChange: (() -> Void)? { get set }
    /// Starts it if needed and comes back when it answers, and when it is proven that it wants the key. One that is broken stays off: many look by
    /// themselves, and only a person may try again (`fresh`; that also ends one that hangs).
    func start(fresh: Bool) async -> Result<OmlxSeat, SetupError>
    /// Looks into the folder of models again. oMLX throws all models out of the memory for that, so never while an answer is written.
    func reload() async -> Bool
    func stop() async
    /// Capiz ends: blocks until it is gone, at most `seconds`.
    func endNow(within seconds: TimeInterval)
}
extension EngineRunning { var turn: Int { 0 } }     // a stand-in keeps its port

// MARK: - Commands

struct SetupRule {
    var needs: [String: CodeField] = [:]
    var may: [String: CodeField] = [:]
    var click = false

    private static let id = CodeField.text(1...200)
    static let all: [String: SetupRule] = [
        "setup.get": SetupRule(),
        "setup.start": SetupRule(needs: ["goal": .word(["chat", "code"])], may: ["model": id], click: true),
        "setup.stop": SetupRule(),
        "setup.resume": SetupRule(click: true),
        "setup.cancel": SetupRule(click: true),                                     // gives the job up and removes what it had loaded
        "setup.model.get": SetupRule(needs: ["model": id], click: true),
        "setup.model.remove": SetupRule(needs: ["model": id], click: true),         // Capiz asks first
        "setup.engine.start": SetupRule(click: true),                               // "Start again": also one that is broken or does not answer
        "setup.engine.update": SetupRule(click: true),                              // also: install it again
        "setup.engine.remove": SetupRule(click: true),                              // Capiz asks first
        "setup.use": SetupRule(needs: ["engine": .word(["own", "app"])], click: true),
        // Another engine: only ever a port of this Mac, never an address, a name or a path.
        "setup.other.look": SetupRule(may: ["port": .port], click: true),
        "setup.other.use": SetupRule(needs: ["port": .port], may: ["context": .int(SetupLimit.otherContext)], click: true),     // Capiz asks first
        "setup.other.forget": SetupRule(click: true)
    ]

    func accepts(_ body: [String: Any]) -> Bool {
        for (key, value) in body where key != "op" {
            guard let field = needs[key] ?? may[key], field.accepts(value) else { return false }
        }
        return needs.keys.allSatisfy { body[$0] != nil }
    }
}
