import Darwin
import Foundation

let canary = "canary-5f1d7c2e"

/// A place like Capiz's data folder, below the home folder, with a project next to it. There is a space in every path.
func place(_ name: String) -> URL {
    let folder = work.appendingPathComponent("home/\(name) x", isDirectory: true)
    try! FileManager.default.createDirectory(at: folder.appendingPathComponent("project"), withIntermediateDirectories: true)
    return folder
}

func makePlan(_ name: String, program: URL = URL(fileURLWithPath: "/usr/bin/false"), mode: CodeMode = .askCommands) -> OmpStartPlan {
    let folder = place(name)
    let models = [
        CodeModel(id: "org/coder-1", name: "Coder", loaded: true, loading: false, sees: false, context: 1_048_576, thinking: ["off", "low", "high"]),
        CodeModel(id: "eyes", name: "Eyes", loaded: false, loading: false, sees: true, context: 8_000, thinking: ["off"])
    ]
    return OmpStartPlan(program: program, data: folder.appendingPathComponent("code"), project: folder.appendingPathComponent("project"),
                        folder: folder.appendingPathComponent("code/sessions/p1/s1"), ompSession: "3f1c0a52-7c1e-4b7e-9d55-0c0de0000001", mode: mode,
                        model: "org/coder-1", thinking: "low", models: models, port: 8_123, contextCap: 131_072, key: canary)
}

func text(_ url: URL) -> String { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }
func put(_ text: String, _ url: URL) { try! Data(text.utf8).write(to: url) }
func mode(_ url: URL) -> Int { ((try? FileManager.default.attributesOfItem(atPath: url.path)[.posixPermissions]) as? NSNumber)?.intValue ?? -1 }
func object(_ text: String) -> NSDictionary { ((try? JSONSerialization.jsonObject(with: Data(text.utf8))) as? NSDictionary) ?? [:] }

/// `tools.approval` in capiz.yml. null: the owner's mode decides, whatever a project says about this tool.
func approvals(_ more: [String: Any]) -> [String: Any] {
    let tools = ["bash", "eval", "write", "edit", "ast_edit", "task", "computer", "debug", "dsm", "lsp", "web_search", "github", "gitlab", "generate_image",
                 "security_scan", "tts", "learn", "manage_skill", "memory_edit", "retain"]
    return Dictionary(uniqueKeysWithValues: tools.map { ($0, NSNull() as Any) }).merging(more) { $1 }
}

func settingsTests() {
    var p = makePlan("settings")
    let agent = p.data.appendingPathComponent("omp"), session = p.folder.appendingPathComponent("capiz.yml")
    check(OmpSettings.arguments(p) == ["--mode", "rpc-ui", "--cwd", p.project.path, "--config", session.path, "--session-dir", p.folder.path + "/omp",
                                       "--session-id", p.ompSession, "--model", "omlx/org/coder-1", "--thinking", "low",
                                       "--append-system-prompt", agent.path + "/capiz-about.md", "--no-extensions"], "settings: arguments")

    // Environment
    let home = work.appendingPathComponent("home").path
    let own = ["HOME": home, "PATH": "/a:/b", "EDITOR": "vi", "PI_EDIT_FUZZY": "1", "OPENAI_API_KEY": "k", "HERMES_HOME": "/h"]
    let left = ["CAPIZ_DATA": "x", "CAPIZ_OMLX_KEY": "old", "HS_DEV": "1", "BUN_BE_BUN": "1", "BUN_OPTIONS": "x", "OMP_PROFILE": "x", "PI_PROFILE": "x",
                "PI_CONFIG_FILES": "x", "PI_CODING_AGENT_SESSION_DIR": "x", "PI_SESSION_ORIGIN": "x", "PI_SMOL_MODEL": "x", "PI_SLOW_MODEL": "x",
                "PI_PLAN_MODEL": "x", "PI_CODING_AGENT_DIR": "x", "PI_CONFIG_DIR": "x", "PI_NATIVES_DIR": "x"]
    func environment(_ shell: [String: String]) -> [String: String] { OmpSettings.environment(p, shell: shell) }
    let ours = ["CAPIZ_OMLX_KEY": canary, "PI_CODING_AGENT_DIR": agent.path, "PI_NATIVES_DIR": p.data.path + "/omp-root/natives",
                "PI_CONFIG_DIR": "settings x/code/omp-root"]
    check(environment(own.merging(left) { $1 }) == own.merging(ours) { $1 }, "settings: environment \(environment(own.merging(left) { $1 }).keys.sorted())")
    p.key = ""
    check(environment(own)["CAPIZ_OMLX_KEY"] == "no-key-needed", "settings: never an empty key")
    p.key = canary
    symlink(home, work.appendingPathComponent("link").path)
    check(environment(["HOME": work.path + "/link"])["PI_CONFIG_DIR"] == "settings x/code/omp-root", "settings: the home folder is a link")
    check(environment(["HOME": home + "/settings"])["PI_CONFIG_DIR"] == nil && environment(["HOME": "/var/empty"])["PI_CONFIG_DIR"] == nil,
          "settings: data folder outside of the home folder")

    // Files
    check((try? OmpSettings.write(p)) != nil, "settings: written")
    check(text(agent.appendingPathComponent("config.yml")) == OmpSettings.config, "settings: config.yml")
    check(object(text(session)) == ["startup": ["checkUpdate": false, "setupWizard": false, "quiet": true], "update": ["auto": false],
                                    "providers": ["streamFirstEventTimeoutSeconds": 0, "streamIdleTimeoutSeconds": 0],
                                    "modelRoles": ["default": "omlx/org/coder-1"], "task": ["maxConcurrency": 4], "memory": ["backend": "off"],
                                    "tools": ["approvalMode": "write", "approval": approvals(["browser": "allow", "check_page": "allow"])]].merging(noStrangers) { $1 } as NSDictionary, "settings: capiz.yml \(text(session))")
    check(text(agent.appendingPathComponent("capiz-about.md")) == OmpSettings.about && OmpSettings.about.contains("not a programmer"), "settings: who it works for")
    check(["127.0.0.1", "--bind 127.0.0.1", "No 0.0.0.0"].allSatisfy(OmpSettings.about.contains), "settings: a server of the agent is for this Mac only")
    let models = agent.appendingPathComponent("models.yml"), first = text(models)
    let body = first.split(separator: "\n", maxSplits: 1).last.map(String.init) ?? ""
    let compat: [String: Any] = ["maxTokensField": "max_tokens", "supportsStore": false]
    check(first.hasPrefix(OmpSettings.marker + "\n") && object(body) == ["providers": ["omlx": [
        "baseUrl": "http://127.0.0.1:8123/v1", "apiKey": "CAPIZ_OMLX_KEY", "api": "openai-completions", "type": "mlx-lm", "models": [
            ["id": "org/coder-1", "reasoning": true, "input": ["text"], "contextWindow": 131_072, "maxTokens": 16_384, "compat": compat],
            ["id": "eyes", "reasoning": false, "input": ["text", "image"], "contextWindow": 8_000, "maxTokens": 2_000, "compat": compat]
        ]]]], "settings: models.yml \(first)")
    for folder in [agent, p.folder.appendingPathComponent("omp"), p.data.appendingPathComponent("omp-root"), OmpSettings.neutral(p)] {
        check(mode(folder) == 0o700, "settings: \(folder.lastPathComponent) is private")
    }
    for file in [agent.appendingPathComponent("config.yml"), models, session] { check(mode(file) == 0o600, "settings: \(file.lastPathComponent) is private") }
    let backup = try? p.data.appendingPathComponent("omp-root").resourceValues(forKeys: [.isExcludedFromBackupKey])
    check(backup?.isExcludedFromBackup == true, "settings: omp-root is not in the backup")

    // The second start
    func number(_ url: URL) -> UInt64 { ((try? FileManager.default.attributesOfItem(atPath: url.path)[.systemFileNumber]) as? NSNumber)?.uint64Value ?? 0 }
    let before = number(models)
    put("theme: mine\n", agent.appendingPathComponent("config.yml"))
    p.mode = .askFirst
    try? OmpSettings.write(p)
    check(text(agent.appendingPathComponent("config.yml")) == "theme: mine\n", "settings: config.yml belongs to the owner")
    check(number(models) == before, "settings: models.yml is not written again without a change")
    check(object(text(session))["tools"] as? NSDictionary == ["approvalMode": "always-ask", "approval": approvals(["browser": NSNull(), "check_page": "allow"])] as NSDictionary, "settings: the mode of the session, which asks before each step of a browser too")
    p.port = 9_000
    try? OmpSettings.write(p)
    check(text(models).contains("127.0.0.1:9000"), "settings: models.yml with the new port")
    put("providers: {}\n", models)
    try? OmpSettings.write(p)
    check(text(models) == "providers: {}\n", "settings: a models.yml without the first line belongs to the owner")
    p.mode = .fullSpeed
    try? OmpSettings.writeSession(p)
    check(text(session).contains("\"approvalMode\" : \"yolo\""), "settings: full speed")
    let names = (FileManager.default.enumerator(atPath: p.data.path)?.allObjects as? [String] ?? [])
    check(!names.contains { ($0 as NSString).lastPathComponent.hasPrefix(".") }, "settings: no temporary file stays \(names)")
    check(!names.contains { text(p.data.appendingPathComponent($0)).contains(canary) }, "settings: the key is in no file")

    // Errors
    func failure(_ p: OmpStartPlan) -> CodeError? {
        do { try OmpSettings.write(p); return nil } catch { return error as? CodeError }
    }
    // Capiz's own oMLX: its key must not go to the address that stands in the owner's file.
    p.own = true
    for mine in ["providers: {}\n", "\(OmpSettings.marker) \n", ""] {
        put(mine, models)
        let why = failure(p)
        check(why?.code == .start_failed && why?.detail?.hasSuffix("settings x/code/omp/models.yml") == true && why?.detail?.hasPrefix("""
            oh-my-pi did not start: models.yml is your own version of this file, and Capiz’s own oMLX can’t be used with it, because its address changes each time Capiz starts. \
            Rename or delete the file and try again, then Capiz writes a new one. It is here:
            """) == true,
              "settings: Capiz's own oMLX and a models.yml of the owner: \(String(describing: why))")
        check(text(models) == mine, "settings: it still belongs to the owner")
    }
    unlink(models.path)
    check(failure(p) == nil && text(models).contains("127.0.0.1:9000"), "settings: without that file Capiz writes a new one")
    p.port = 9_001
    check(failure(p) == nil && text(models).contains("127.0.0.1:9001"), "settings: and goes on doing so")
    p.own = false
    put("providers: {}\n", models)
    check(failure(p) == nil && text(models) == "providers: {}\n", "settings: with the oMLX app such a file is used as ever")
    var gone = p
    gone.project = p.project.appendingPathComponent("gone")
    check(failure(gone)?.code == .folder_gone, "settings: no project folder")
    chmod(p.folder.path, 0o500)
    check(failure(p)?.code == .start_failed && failure(p)?.detail?.contains("capiz.yml") == true, "settings: can't write \(String(describing: failure(p)))")
    chmod(p.folder.path, 0o700)
}

/// Nothing of a project starts by itself without the owner's yes. Each of these was tried with the real omp 19.8.14.
private let noStrangers: [String: Any] = [
    "mcp": ["enableProjectConfig": false], "lsp": ["projectConfig": false, "localBinaries": false, "workspaceDiagnostics": false], "eval": ["py": true, "js": true],
    "python": ["interpreter": ""], "shellPath": NSNull()
]

/// What the owner switched, and what a strange folder may not do: each changes only its own keys.
func abilitySettingsTests() {
    let plain = makePlan("abilities"), shell = ["HOME": work.appendingPathComponent("home").path, "PATH": "/a"], usual = object(OmpSettings.session(plain))
    /// The keys that are not as usual.
    func file(_ edit: (inout OmpStartPlan) -> Void) -> NSDictionary {
        var plan = plain
        edit(&plan)
        let now = object(OmpSettings.session(plan)), names = Set((now.allKeys + usual.allKeys) as! [String])
        return names.reduce(into: [String: Any]()) { if !(now[$1] as AnyObject).isEqual(usual[$1] as AnyObject) { $0[$1] = now[$1] ?? "gone" } } as NSDictionary
    }
    func more(_ version: String, guarded: Bool = true) -> [String] {
        var plan = plain
        (plan.guarded, plan.version) = (guarded, version)
        return Array(OmpSettings.arguments(plan).dropFirst(OmpSettings.arguments(plain).count))
    }
    let ask: [String: Any] = ["patterns": [["match": "*", "approval": "prompt"]]], careful = approvals(["browser": "allow", "check_page": "allow", "debug": "prompt"])
    let guarded: [String: Any] = ["tools": ["approvalMode": "write", "approval": careful]]
    check(file { _ in } == [:], "abilities: nothing changed")
    check(file { $0.guarded = true } == guarded as NSDictionary, "abilities: guarded \(file { $0.guarded = true })")
    check(file { $0.guarded = true; $0.ownSettings = true } == guarded.merging(["bash": ask]) { $1 } as NSDictionary, "abilities: guarded, and the folder has settings of its own")
    check(file { $0.trusted = true; $0.ownSettings = true } == noStrangers.filter { $0.key != "shellPath" }.mapValues { _ in "gone" } as NSDictionary, "abilities: the settings of a trusted folder count")
    for mode in CodeMode.allCases {
        let tools = file { $0.mode = mode; $0.checkPage = false }["tools"] as? NSDictionary
        check(tools == ["approvalMode": mode.omp, "approval": approvals(["browser": mode == .askFirst ? NSNull() : "allow"])] as NSDictionary, "abilities: no look at pages, \(mode)")
    }
    for old in ["", "19.8.14", "19.8", "18.9.20", "19.8.15-beta"] { check(more(old) == ["--no-lsp"], "abilities: guarded with omp \(old)") }
    for new in ["19.8.15", "19.8.20", "19.10.0", "20.0"] { check(more(new) == ["--no-lsp", "--untrusted-project"], "abilities: guarded with omp \(new)") }
    check(more("19.8.15", guarded: false) == [], "abilities: a folder that brings nothing needs no more arguments")
    var trusted = plain
    trusted.trusted = true
    check(!OmpSettings.arguments(trusted).contains("--no-extensions"), "abilities: with a yes the folder's programs run")
    let extensions = plain.data.appendingPathComponent("omp/extensions")
    try! FileManager.default.createDirectory(at: extensions, withIntermediateDirectories: true)
    check(!OmpSettings.arguments(plain).contains("--extension"), "abilities: no extensions of the owner")
    try! Data().write(to: extensions.appendingPathComponent("mine.ts"))
    check(OmpSettings.arguments(plain).suffix(3) == ["--no-extensions", "--extension", extensions.path] && !OmpSettings.arguments(trusted).contains("--extension"), "abilities: the owner's own extensions stay")
    try! FileManager.default.removeItem(at: extensions)

    check(file { $0.onlyMac = true } == ["enabledModels": ["omlx/*"], "images": ["questionRouting": "active"]], "abilities: only this Mac")
    let keys = ["OPENAI_API_KEY": "k", "CLAUDE_CODE_OAUTH_TOKEN": "k", "SOME_ACCESS_TOKEN": "k"], others = ["API_KEY_FILE": "/f", "EDITOR": "vi"]
    var plan = plain
    let before = OmpSettings.environment(plan, shell: shell.merging(others) { $1 })
    check(OmpSettings.environment(plan, shell: shell.merging(others) { $1 }.merging(keys) { $1 }) == before.merging(keys) { $1 }, "abilities: else the owner's keys are his business")
    plan.onlyMac = true
    check(OmpSettings.environment(plan, shell: shell.merging(others) { $1 }.merging(keys) { $1 }) == before && before["CAPIZ_OMLX_KEY"] == canary, "abilities: only this Mac: no key but Capiz's own")
    // `omp ps` finds the servers of the sessions by the same folders, and needs no key at all.
    let ps = OmpSettings.quietEnvironment(data: plain.data, shell: shell.merging(others) { $1 }.merging(keys) { $1 }.merging(["CAPIZ_OMLX_KEY": "old"]) { $1 })
    check(ps == before.filter { $0.key != "CAPIZ_OMLX_KEY" }, "abilities: for omp ps \(ps.keys.sorted())")

    check(file { $0.memory = true } == ["memory": ["backend": "local"], "autolearn": ["enabled": true], "memories": ["maxRolloutsPerStartup": 0]], "abilities: memory")
    check(file { $0.webSearch = false } == ["web_search": ["enabled": false]], "abilities: no web search")
    check(file { $0.helpers = 1 } == ["task": ["maxConcurrency": 1]], "abilities: one helper at a time")
    check(file { $0.skillsOff = ["pdf", "docs"] } == ["disabledExtensions": ["skill:pdf", "skill:docs"], "enabledExtensions": [String]()], "abilities: two skills off")
}

/// What omp has always got for oMLX, written out: not a letter of it changes because Capiz knows other engines too.
let modelsForOmlx = """
        # Written by Capiz. Remove this line to keep your own version of this file.
        {
          "providers" : {
            "omlx" : {
              "api" : "openai-completions",
              "apiKey" : "CAPIZ_OMLX_KEY",
              "baseUrl" : "http://127.0.0.1:8123/v1",
              "models" : [
                {
                  "compat" : {
                    "maxTokensField" : "max_tokens",
                    "supportsStore" : false
                  },
                  "contextWindow" : 131072,
                  "id" : "org/coder-1",
                  "input" : [
                    "text"
                  ],
                  "maxTokens" : 16384,
                  "reasoning" : true
                },
                {
                  "compat" : {
                    "maxTokensField" : "max_tokens",
                    "supportsStore" : false
                  },
                  "contextWindow" : 8000,
                  "id" : "eyes",
                  "input" : [
                    "text",
                    "image"
                  ],
                  "maxTokens" : 2000,
                  "reasoning" : false
                }
              ],
              "type" : "mlx-lm"
            }
          }
        }

        """

/// Another engine instead of oMLX: its own kind of server, no key of oMLX anywhere, and never a file that names somebody else's address.
func otherEngineTests() {
    var p = makePlan("other")
    let shell = ["HOME": work.appendingPathComponent("home").path, "PATH": "/a:/b", "CAPIZ_OMLX_KEY": "old", "CAPIZ_OTHER_KEY": "old"]
    check(OmpSettings.models(p) == modelsForOmlx, "other: models.yml of oMLX is as ever \(OmpSettings.models(p))")
    p.own = true
    check(OmpSettings.models(p) == modelsForOmlx, "other: and for Capiz's own oMLX")
    p.own = false
    let before = OmpSettings.environment(p, shell: shell), arguments = OmpSettings.arguments(p), session = OmpSettings.session(p)
    check(before["CAPIZ_OMLX_KEY"] == canary && before["CAPIZ_OTHER_KEY"] == nil, "other: oMLX has its own variable alone")

    // Ids as these programs give them, and some that a bad one could think of. All of them are one word in the file and one argument.
    let odd = ["llama3.2:3b", "x:high", "/models/my model.gguf", "a\"b", "a: b # c", "- x", "\\n", "${PATH}", "!whoami", "qwen/qwen3.6-27b"]
    p.models = odd.enumerated().map { n, id in
        CodeModel(id: id, name: id, loaded: true, loading: false, sees: n == 1, context: n == 0 ? 32_768 : 1_048_576, thinking: ["off", "high"])
    }
    p.model = "x:high"
    let plain: [String: Any] = ["maxTokensField": "max_tokens", "supportsStore": false, "supportsDeveloperRole": false, "supportsStrictMode": false]
    let types: [CodeOther.Kind: String] = [.lmstudio: "lm-studio", .ollama: "ollama", .llamacpp: "llama.cpp"]
    for kind in CodeOther.Kind.allCases {
        p.other = CodeOther(name: "Some engine", kind: kind)
        let compat = kind == .ollama ? plain.merging(["supportsToolChoice": false]) { $1 } : plain
        var provider: [String: Any] = ["baseUrl": "http://127.0.0.1:8123/v1", "apiKey": "CAPIZ_OTHER_KEY", "api": "openai-completions", "models": odd.enumerated().map { n, id in
            ["id": id, "reasoning": false, "input": n == 1 ? ["text", "image"] : ["text"], "contextWindow": n == 0 ? 32_768 : 131_072, "maxTokens": n == 0 ? 8_192 : 16_384, "supportsTools": true, "compat": compat] as [String: Any]
        }]
        provider["type"] = types[kind]
        let text = OmpSettings.models(p), body = text.split(separator: "\n", maxSplits: 1).last.map(String.init) ?? ""
        check(text.hasPrefix(OmpSettings.marker + "\n") && object(body) == ["providers": ["omlx": provider]] as NSDictionary, "other: models.yml for \(kind) \(text)")
        check(!text.contains("CAPIZ_OMLX_KEY") && !text.contains(canary) && !text.contains("mlx-lm"), "other: nothing of oMLX in it, \(kind)")
        // Also if a plan came with a key by mistake: it is not handed on.
        let env = OmpSettings.environment(p, shell: shell)
        check(env["CAPIZ_OTHER_KEY"] == "no-key-needed" && env["CAPIZ_OMLX_KEY"] == nil && !env.values.contains(canary), "other: no key for \(kind)")
        check(env.filter { $0.key != "CAPIZ_OTHER_KEY" } == before.filter { $0.key != "CAPIZ_OMLX_KEY" }, "other: the rest of the environment is the same")
    }
    // omp is told to use a model of "omlx" as ever, so its old conversations and what Capiz reads of its answers still fit.
    check(OmpSettings.arguments(p) == arguments.map { $0 == "omlx/org/coder-1" ? "omlx/x:high" : $0 }, "other: the same arguments but the model")
    check(OmpSettings.session(p) == session.replacingOccurrences(of: "omlx/org/coder-1", with: "omlx/x:high"), "other: the same settings of the session but the model")

    // The owner's own models.yml names some other address: omp would work there, and Capiz would say it is this engine.
    let models = p.data.appendingPathComponent("omp/models.yml")
    func failure() -> CodeError? { do { try OmpSettings.write(p); return nil } catch { return error as? CodeError } }
    p.other = CodeOther(name: "Ollama", kind: .ollama)
    check(failure() == nil && text(models) == OmpSettings.models(p), "other: written")
    put("providers: {}\n", models)
    let why = failure()
    check(why?.code == .start_failed && why?.detail?.contains("models.yml is your own version of this file, and Ollama can’t be used with it") == true
            && why?.detail?.contains("oMLX") == false && why?.detail?.hasSuffix("other x/code/omp/models.yml") == true, "other: refused with a models.yml of the owner: \(String(describing: why))")
    check(text(models) == "providers: {}\n", "other: which still belongs to him")
    unlink(models.path)
    check(failure() == nil && text(models).contains("CAPIZ_OTHER_KEY"), "other: without that file Capiz writes a new one")
    // Back to oMLX: the same file as before.
    p = makePlan("other")
    check(failure() == nil && text(models) == modelsForOmlx, "other: back to oMLX")
}

/// Shells with noisy, slow and broken start files. They are read from HOME, so each sample has a home of its own.
func shellTests() async {
    @Sendable func read(_ name: String, _ files: [String: String]) async -> ([String: String], Double) {
        let home = place("shell-\(name)")
        for (file, content) in files { put(content, home.appendingPathComponent(file)) }
        let clock = Date()
        return (await OmpShell(base: ["HOME": home.path, "LANG": "en_US.UTF-8", "BASE": "1"]).environment(), -clock.timeIntervalSinceNow)
    }
    async let quiet = read("quiet", [:])
    async let noisy = read("noisy", [
        ".zprofile": "echo hello; export PROFILE=1\n",
        ".zshrc": """
            echo "Welcome PATH=/wrong"; echo error >&2; print -n "$(printf 'capiz-\\0A=B\\0')"
            alias printf='echo no' env='echo no' exec='echo no' command='echo no'
            export PATH="/my tools/bin:$PATH" LINES_IN='one
            two=2' EMPTY= UMLAUT='Grüße' BROKEN=$'\\xff'
            read -q "answer?Update now? [y/n] "; read name; vared x
            precmd() { echo prompt }; (sleep 0.05; echo late) &
            trap 'echo bye' EXIT

            """,
        ".zlogin": "echo login\n", ".zlogout": "echo bye; sleep 30\n"
    ])
    // The end of the time limit ends the `sleep`; the shell itself goes on for a moment, and that is enough.
    async let slow = read("slow", [".zshrc": "sleep 30; export RC=1\n"])
    async let stuck = read("stuck", [".zprofile": "export PATH=\"/profile:$PATH\"\n", ".zshrc": "export RC=1; while :; do :; done\n"])
    async let ended = read("ended", [".zprofile": "export PROFILE=1\n", ".zshrc": "exit 3\n"])
    async let dead = read("dead", [".zshenv": "exit 1\n"])
    async let other = read("other", [".zshrc": "exec /bin/sh\n"])

    let plain = await quiet.0, env = await noisy.0, late = await slow.0, (without, took) = await stuck, short = await ended.0, none = await dead.0, replaced = await other.0
    check(plain["PATH"]?.contains("/usr/bin") == true && plain["BASE"] == "1" && plain["LANG"] == "en_US.UTF-8", "shell: quiet")
    check(plain.keys.allSatisfy { !["_", "PWD", "OLDPWD", "SHLVL"].contains($0) }, "shell: nothing of the shell itself")
    check(env["PATH"]?.hasPrefix("/my tools/bin:") == true && env["PROFILE"] == "1" && env["LINES_IN"] == "one\ntwo=2" && env["EMPTY"] == ""
            && env["UMLAUT"] == "Grüße" && env["BROKEN"] == nil && env["A"] == nil, "shell: noisy \(env)")
    check(late["RC"] == "1", "shell: slow \(late)")
    check(without["PATH"]?.hasPrefix("/profile:") == true && without["RC"] == nil && took < 8, "shell: stuck, then without -i, \(took) s \(without)")
    check(short["PROFILE"] == "1", "shell: a start file that ends the shell \(short)")
    check(none["PATH"]?.hasPrefix("/opt/homebrew/bin:") == true && none["BASE"] == "1", "shell: nothing works, \(none)")
    check(replaced["PATH"]?.contains("/usr/bin") == true, "shell: a start file that starts another shell \(replaced)")

    // Once per start of Capiz, also when several ask at the same time.
    final class Counting: CodeRunning {
        var runs = 0
        func run(_ job: CodeJob) async -> CodeJobResult { runs += 1; return CodeJobResult(output: Data(), status: 0, cut: false, timedOut: false) }
    }
    let counting = Counting(), shell = OmpShell(base: ["X": "1"], runner: counting)
    async let a = shell.environment(), b = shell.environment()
    _ = await (a, b, shell.environment())
    check(counting.runs == 2, "shell: read once (with and without -i), \(counting.runs) runs")
}
