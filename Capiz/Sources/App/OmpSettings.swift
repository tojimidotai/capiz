import Foundation

/// What omp gets from Capiz at its start: arguments, environment and settings files. omp keeps everything in Capiz's data folder, so that
/// it does not disturb an omp that the owner uses in the terminal. Making the texts is pure; only `write` touches the disk.
enum OmpSettings {
    static func arguments(_ plan: OmpStartPlan) -> [String] {
        ["--mode", "rpc-ui", "--cwd", plan.project.path, "--config", sessionFile(plan).path, "--session-dir", conversations(plan).path,
         "--session-id", plan.ompSession, "--model", "omlx/" + plan.model, "--thinking", plan.thinking, "--append-system-prompt", aboutFile(plan).path]
            + (plan.trusted ? [] : ["--no-extensions"] + owners(plan))
            + (plan.guarded ? ["--no-lsp"] + (knowsUntrusted(plan.version) ? ["--untrusted-project"] : []) : [])
    }

    /// `--no-extensions` is for every folder without the owner's yes, also one that brings nothing: omp loads what comes into the project while it runs, and the
    /// agent may write files there without asking. It also leaves out the owner's own extensions in Capiz's folder for omp, so these are named.
    private static func owners(_ plan: OmpStartPlan) -> [String] {
        let folder = agent(plan.data).appendingPathComponent("extensions", isDirectory: true).path
        return (try? FileManager.default.contentsOfDirectory(atPath: folder))?.contains { !$0.hasPrefix(".") } == true ? ["--extension", folder] : []
    }

    /// An older omp would not start with an argument that it does not know.
    private static func knowsUntrusted(_ version: String) -> Bool {
        !version.split(separator: ".").map { Int($0) ?? 0 }.lexicographicallyPrecedes([19, 8, 15])
    }

    /// The folder in which omp is launched. It stays empty: omp would read a `.env` in it.
    static func neutral(_ plan: OmpStartPlan) -> URL { plan.data.appendingPathComponent("neutral", isDirectory: true) }
    static func sessionFile(_ plan: OmpStartPlan) -> URL { plan.folder.appendingPathComponent("capiz.yml") }
    static func aboutFile(_ plan: OmpStartPlan) -> URL { agent(plan.data).appendingPathComponent("capiz-about.md") }
    private static func conversations(_ plan: OmpStartPlan) -> URL { plan.folder.appendingPathComponent("omp", isDirectory: true) }
    private static func agent(_ data: URL) -> URL { data.appendingPathComponent("omp", isDirectory: true) }
    private static func root(_ data: URL) -> URL { data.appendingPathComponent("omp-root", isDirectory: true) }

    // MARK: - Environment

    /// These would send this omp to other settings or models, or (BUN_…) turn it into a plain JavaScript runner.
    private static let left: Set<String> = [
        "BUN_BE_BUN", "BUN_OPTIONS", "OMP_PROFILE", "PI_PROFILE", "PI_CONFIG_FILES", "PI_CONFIG_DIR", "PI_CODING_AGENT_SESSION_DIR",
        "PI_SESSION_ORIGIN", "PI_SMOL_MODEL", "PI_SLOW_MODEL", "PI_PLAN_MODEL"
    ]

    /// What omp gets as the key when oMLX needs none. Never empty: omp would send the name of the variable then.
    static let noKey = "no-key-needed"
    private static let otherKey = "CAPIZ_OTHER_KEY"

    /// `shell` = the environment of the owner's own shell (`OmpShell`).
    static func environment(_ plan: OmpStartPlan, shell: [String: String]) -> [String: String] {
        var env = places(plan.data, shell: plan.onlyMac ? withoutKeys(shell) : shell)
        // Another engine gets a variable of its own and never a key. All omps share one models.yml: one that still has oMLX's key and reads the file for the
        // other engine finds a name there that it does not know, and sends that name instead of the key.
        if plan.other != nil { env[otherKey] = noKey } else { env["CAPIZ_OMLX_KEY"] = plan.key.isEmpty ? noKey : plan.key }
        return env
    }

    /// For `omp ps`: it finds the servers of the sessions, because its folders are theirs. It asks no model, so it gets no key at all.
    static func quietEnvironment(data: URL, shell: [String: String]) -> [String: String] { places(data, shell: withoutKeys(shell)) }

    /// With the key of a company in its environment, omp would offer the models of that company too.
    private static func withoutKeys(_ shell: [String: String]) -> [String: String] {
        shell.filter { name, _ in !["_API_KEY", "_OAUTH_TOKEN", "_ACCESS_TOKEN"].contains(where: name.hasSuffix) }
    }

    /// The owner's environment, with Capiz's own folders for omp.
    private static func places(_ data: URL, shell: [String: String]) -> [String: String] {
        var env = shell.filter { name, _ in !left.contains(name) && !name.hasPrefix("CAPIZ_") && !name.hasPrefix("HS_") }
        let home = env["HOME"] ?? NSHomeDirectory()
        env["HOME"] = home
        env["PI_CODING_AGENT_DIR"] = agent(data).path
        env["PI_NATIVES_DIR"] = root(data).appendingPathComponent("natives").path
        // omp takes this one only as a path below the home folder. The other two do not cover its logs and its helper program.
        let base = real(home) + "/", place = real(root(data).path)
        if place.hasPrefix(base) { env["PI_CONFIG_DIR"] = String(place.dropFirst(base.count)) }
        return env
    }

    /// The path as the disk has it, also if the last parts of it do not exist yet.
    private static func real(_ path: String) -> String {
        guard path != "/", !path.isEmpty else { return "" }
        if let found = realpath(path, nil) { defer { free(found) }; return String(cString: found) }
        return real((path as NSString).deletingLastPathComponent) + "/" + (path as NSString).lastPathComponent
    }

    // MARK: - Texts

    /// Written once; afterwards it belongs to the owner. `write` is only a net: without it omp would not ask at all.
    static let config = """
        # Settings of oh-my-pi inside Capiz. Capiz wrote this file once and does not change it again: it is yours.
        tools:
          intentTracing: true
          approvalMode: write
        goal:
          continuationModes: [interactive, rpc]

        """

    /// Who the agent works for. omp puts it behind its own instructions; nothing is taken away from it.
    static let about = """
        You work inside Capiz, a Mac app. The person you work for is not a programmer and does not use a terminal.

        How to talk to them:
        - Everything they read (answers, plans, questions, the short sentence before a step) is in plain everyday words, short, in their language. Say what they will see or can do with it, not how the code works. Leave out code and names of functions and styles, unless they ask for them.
        - Finish with what is ready and how to use it. Say plainly what you could not check.

        Steps that need their yes:
        - They may have to say yes to commands and programs one by one. Put checks that belong together into one step, and say in one plain sentence before it what it is for.
        - Capiz shows web pages next to the conversation and after each request checks by itself that the page opens, that its files load, that there are no script errors and that it fits a phone. Check yourself what goes beyond that.
        - If you start a server, let it listen on this Mac only (127.0.0.1), and not at port 8000, where oMLX can be: for example `python3 -m http.server 5500 --bind 127.0.0.1`. No 0.0.0.0 and no bare `--host`, unless they ask to open it from another device. Stop it when it is no longer needed.

        """

    /// Every tool of omp that does more than read the project (see `docs/tools` of omp).
    private static let actingTools = [
        "bash", "eval", "write", "edit", "ast_edit", "task", "computer", "debug", "dsm", "lsp", "web_search", "github", "gitlab", "generate_image",
        "security_scan", "tts", "learn", "manage_skill", "memory_edit", "retain"
    ]

    /// One file for each session, because a running omp takes over what changes in it. No time limits: local models can be slow.
    static func session(_ plan: OmpStartPlan) -> String {
        // The owner's mode decides, not a word that the project has in its own settings. null takes that word away; "prompt" would also take away the
        // button "for this session".
        var approval: [String: Any] = Dictionary(uniqueKeysWithValues: actingTools.map { ($0, NSNull()) })
        // A browser is only used from inside a program, and that program was shown and allowed. Without this line each of its steps asks
        // again: nine questions for one look at a page. "Ask me first" keeps them.
        approval["browser"] = plan.mode == .askFirst ? NSNull() : "allow"
        // Capiz's own look at a page of the project. It only gives back text.
        if plan.checkPage { approval["check_page"] = "allow" }
        // It starts what the project's `dap.json` names, so it asks there also at full speed.
        if plan.guarded { approval["debug"] = "prompt" }
        var file: [String: Any] = [
            "startup": ["checkUpdate": false, "setupWizard": false, "quiet": true], "update": ["auto": false],
            "providers": ["streamFirstEventTimeoutSeconds": 0, "streamIdleTimeoutSeconds": 0],
            "modelRoles": ["default": "omlx/" + plan.model], "tools": ["approvalMode": plan.mode.omp, "approval": approval],
            "task": ["maxConcurrency": plan.helpers], "memory": ["backend": plan.memory ? "local" : "off"]
        ]
        if plan.memory {
            file["autolearn"] = ["enabled": true]
            file["memories"] = ["maxRolloutsPerStartup": 0]     // else omp reads through old conversations in the background, with the same model
        }
        if !plan.trusted {
            // Each of these lets omp start a program out of the project by itself: its servers, its language tools (also when only `node_modules` has them), and
            // its Python and shell. They also count before what the owner has in omp's own `config.yml`, which can't be told apart here.
            file["mcp"] = ["enableProjectConfig": false]
            file["lsp"] = ["projectConfig": false, "localBinaries": false, "workspaceDiagnostics": false]
            file["eval"] = ["py": true, "js": true]
            file["python"] = ["interpreter": ""]
            file["shellPath"] = NSNull()
        }
        if plan.guarded {
            // The project's settings can allow single commands. This one comes before them, and the first that fits counts.
            if plan.ownSettings { file["bash"] = ["patterns": [["match": "*", "approval": "prompt"]]] }
        }
        if plan.onlyMac {
            file["enabledModels"] = ["omlx/*"]                  // also another engine is called so, see `models`
            file["images"] = ["questionRouting": "active"]      // else a question about a picture may go to another model
        }
        if !plan.webSearch { file["web_search"] = ["enabled": false] }
        if !plan.skillsOff.isEmpty {
            file["disabledExtensions"] = plan.skillsOff.map { "skill:" + $0 }
            file["enabledExtensions"] = [String]()              // a project could switch them on again with this
        }
        return json(file)
    }

    /// The first line of `models.yml`. Without it the file belongs to the owner, and Capiz leaves it alone.
    static let marker = "# Written by Capiz. Remove this line to keep your own version of this file."

    static func models(_ plan: OmpStartPlan) -> String {
        let models = plan.models.map { model -> [String: Any] in
            let window = model.context > 0 ? min(model.context, plan.contextCap) : plan.contextCap
            var compat: [String: Any] = ["maxTokensField": "max_tokens", "supportsStore": false]
            if let other = plan.other { compat.merge(limits(other)) { $1 } }
            // For a model of another engine that thinks, omp would try out with requests of its own how to turn that off.
            var entry: [String: Any] = ["id": model.id, "reasoning": plan.other == nil && model.thinking.contains { $0 != "off" }, "input": model.sees ? ["text", "image"] : ["text"],
                                        "contextWindow": window, "maxTokens": min(16_384, window / 4), "compat": compat]
            // By their names alone omp takes some (llama3.2:3b) for models without tools, and asks the owner to "dangerously" run steps out of plain text.
            if plan.other != nil { entry["supportsTools"] = true }
            return entry
        }
        var provider: [String: Any] = [
            "baseUrl": "http://127.0.0.1:\(plan.port)/v1", "apiKey": plan.other == nil ? "CAPIZ_OMLX_KEY" : otherKey,       // the name of the variable, not the key
            "api": "openai-completions", "models": models
        ]
        provider["type"] = word(plan.other)
        // Also another engine is called "omlx" here: so the conversations, the choice of a model and what Capiz reads of omp go on when the engine changes.
        return marker + "\n" + json(["providers": ["omlx": provider]])
    }

    /// omp's word for the program behind the address. nil: omp knows none, and looks by itself with a few harmless questions to the same address.
    private static func word(_ other: CodeOther?) -> String? {
        switch other?.kind {
        case nil: return "mlx-lm"
        case .lmstudio: return "lm-studio"
        case .ollama: return "ollama"
        case .llamacpp: return "llama.cpp"
        case .plain: return nil
        }
    }

    /// What other programs may not know, so omp leaves it out.
    private static func limits(_ other: CodeOther) -> [String: Any] {
        var limits = ["supportsDeveloperRole": false, "supportsStrictMode": false]
        if other.kind == .ollama { limits["supportsToolChoice"] = false }
        return limits
    }

    /// For the person, see `CodeSession.exited`.
    private static func notOurs(_ file: URL, _ other: CodeOther?) -> String {
        let why = other.map { "\($0.name) can’t be used with it, because oh-my-pi would go on asking the program that stands in the file. " }
            ?? "Capiz’s own oMLX can’t be used with it, because its address changes each time Capiz starts. "
        return "oh-my-pi did not start: \(file.lastPathComponent) is your own version of this file, and \(why)Rename or delete the file and try again, "
            + "then Capiz writes a new one. It is here: \((file.path as NSString).abbreviatingWithTildeInPath)"
    }

    /// JSON is also valid YAML.
    private static func json(_ value: [String: Any]) -> String {
        let data = (try? JSONSerialization.data(withJSONObject: value, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])) ?? Data()
        return String(decoding: data, as: UTF8.self) + "\n"
    }

    // MARK: - Files

    /// Makes the folders and writes the files, before every start.
    static func write(_ plan: OmpStartPlan) throws {
        var isFolder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: plan.project.path, isDirectory: &isFolder), isFolder.boolValue
        else { throw CodeError(.folder_gone) }
        for folder in [agent(plan.data), root(plan.data), neutral(plan), conversations(plan)] {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        }
        var folder = root(plan.data), values = URLResourceValues()
        values.isExcludedFromBackup = true      // logs and a big library that omp can make again
        try? folder.setResourceValues(values)
        let config = agent(plan.data).appendingPathComponent("config.yml"), models = agent(plan.data).appendingPathComponent("models.yml")
        if !FileManager.default.fileExists(atPath: config.path) { try replace(config, self.config) }
        let old = try? String(contentsOf: models, encoding: .utf8), new = self.models(plan)
        let ours = old?.hasPrefix(marker + "\n") ?? !FileManager.default.fileExists(atPath: models.path)
        // The key of Capiz's own oMLX would go to the address in the owner's file, and that is somebody else's: the port is another one in each run of Capiz.
        // With another engine omp would silently work with the program in that file, and Capiz would name the wrong one.
        if plan.own || plan.other != nil, !ours { throw CodeError(.start_failed, detail: notOurs(models, plan.other)) }
        if ours && old != new { try replace(models, new) }
        try replace(aboutFile(plan), about)
        try writeSession(plan)
    }

    /// Also while omp runs: it takes the mode over by itself.
    static func writeSession(_ plan: OmpStartPlan) throws { try replace(sessionFile(plan), session(plan)) }

    /// Always a new file and then a rename, so that omp never reads half a file.
    private static func replace(_ file: URL, _ text: String) throws {
        let new = file.deletingLastPathComponent().appendingPathComponent(".\(file.lastPathComponent).\(UUID().uuidString)")
        do {
            try Data(text.utf8).write(to: new, options: .withoutOverwriting)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: new.path)
            guard rename(new.path, file.path) == 0 else { throw POSIXError(POSIXErrorCode(rawValue: errno) ?? .EIO) }
        } catch {
            unlink(new.path)
            throw CodeError(.start_failed, detail: "Capiz could not write \(file.lastPathComponent): \(error.localizedDescription)")
        }
    }
}

// MARK: - The owner's shell

/// The environment of the owner's own shell, so that omp finds the same programs as he does in the terminal. An app gets nearly nothing of
/// it from macOS. Read once per start of Capiz.
actor OmpShell {
    private let runner: CodeRunning, base: [String: String]
    private var reading: Task<[String: String], Never>?

    /// `base` = `GatewayService.baseEnvironment`: what the shell itself starts with, and all there is if the shell gives nothing.
    init(base: [String: String], runner: CodeRunning = CodeRunner()) { self.base = base; self.runner = runner }

    func environment() async -> [String: String] {
        let task = reading ?? Task { [base, runner] in await Self.read(base, runner) }
        reading = task
        return await task.value
    }

    /// With `-i` first: `~/.zshrc` is read only then, and most people set their PATH there.
    static func read(_ base: [String: String], _ runner: CodeRunning) async -> [String: String] {
        var env = base
        env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        env["TERM"] = env["TERM"] ?? "dumb"     // keeps prompt themes quiet
        let folder = URL(fileURLWithPath: base["HOME"] ?? NSHomeDirectory(), isDirectory: true)
        // Start files may print anything. Full paths, because they may also define an alias for a command.
        let mark = "capiz-" + UUID().uuidString
        let script = "exec 2>/dev/null; /usr/bin/printf %s \(mark); /usr/bin/env -0; /usr/bin/printf %s \(mark)"
        for flags in [["-l", "-i"], ["-l"]] {
            let job = CodeJob(program: URL(fileURLWithPath: "/bin/zsh"), arguments: flags + ["-c", script], folder: folder, environment: env,
                              byteLimit: 4 << 20, seconds: 5)
            if let found = parse(await runner.run(job).output, mark: mark) { return found }
        }
        env["PATH"] = "/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
        return env
    }

    /// The variables between the two marks. nil if a mark or the PATH is missing.
    static func parse(_ output: Data, mark: String) -> [String: String]? {
        let mark = Data(mark.utf8)
        guard let start = output.range(of: mark), let end = output.range(of: mark, in: start.upperBound..<output.endIndex) else { return nil }
        var env: [String: String] = [:]
        for entry in output[start.upperBound..<end.lowerBound].split(separator: 0) {
            guard let text = String(data: entry, encoding: .utf8), let equals = text.firstIndex(of: "=") else { continue }
            let name = String(text[..<equals])
            guard name.range(of: "^[A-Za-z_][A-Za-z0-9_]*$", options: .regularExpression) != nil else { continue }
            env[name] = String(text[text.index(after: equals)...])
        }
        for name in ["_", "PWD", "OLDPWD", "SHLVL"] { env[name] = nil }     // these belong to that shell alone
        return env["PATH"]?.isEmpty == false ? env : nil
    }
}
