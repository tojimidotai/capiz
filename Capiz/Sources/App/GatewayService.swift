import Foundation

/// Finds and (only when asked) starts the local Hermes gateway. (PARITY §3.2)
///
/// Policy chosen by the user: Hermes keeps running after Capiz quits. The app never
/// stops the gateway.
/// - Liveness comes from the control socket (`identify`, state `ready`), not from :8642 `/health`.
/// - Starting uses Hermes Desktop's own mechanism: the bundled CLI, by absolute path,
///   `hermes --profile default gateway ensure --json`. It starts (or adopts) a full gateway as a
///   one-off launchd job that outlives Capiz, exactly like Desktop does.
/// - No secrets: nothing here reads `~/.hermes/.env` or any key.
final class GatewayService {
    static let bundledAgentRoot = "/Applications/Hermes Agent.app/Contents/Resources/agent-payload"
    static var bundledCLI: String { bundledAgentRoot + "/bin/hermes" }
    static let ensureTimeoutSeconds = 60

    var controlSocket: ControlSocket?

    private let workQueue = DispatchQueue(label: "hermes-studio.gateway", qos: .userInitiated)
    /// Callers waiting on the one `ensure` run in flight (main thread only).
    private var startWaiters: [([String: Any]) -> Void] = []

    // MARK: - Status / discovery (control socket only)

    /// `gateway.status` → `{ ok, state, apiOrigin, codeVersion, profiles, pid?, startTime?, activeAgents? }`
    /// (ok = state is `ready`). Capiz (Stage 2): pid, start time and running turns come from the
    /// control socket's read-only `status` document, so the System page has them even when the listener is down.
    func status(refresh: Bool = true, _ completion: @escaping ([String: Any]) -> Void) {
        workQueue.async { [weak self] in
            var out = self?.statusNow(refresh: refresh) ?? ["ok": false, "state": "unknown"]
            if let doc = try? self?.controlSocket?.status() {
                if let pid = (doc["pid"] as? NSNumber)?.intValue { out["pid"] = pid }
                if let start = doc["start_time"], start is NSNumber || start is String { out["startTime"] = start }
                if let agents = (doc["active_agents"] as? NSNumber)?.intValue { out["activeAgents"] = agents }
            }
            DispatchQueue.main.async { completion(out) }
        }
    }

    private func statusNow(refresh: Bool) -> [String: Any] {
        guard let controlSocket else { return ["ok": false, "state": "unknown", "error": "No control socket."] }
        do {
            let id = try controlSocket.identify(refresh: refresh)
            return ["ok": id.state == "ready", "state": id.state, "apiOrigin": Self.origin(id.apiOrigin),
                    "codeVersion": id.codeVersion ?? "", "profiles": id.servedProfiles.keys.sorted()]
        } catch ControlSocket.ControlError.socketMissing {
            return ["ok": false, "state": "stopped", "apiOrigin": "", "codeVersion": "", "profiles": [String](),
                    "error": "Hermes isn't running."]
        } catch {
            return ["ok": false, "state": "unreachable", "apiOrigin": "", "codeVersion": "", "profiles": [String](),
                    "error": error.localizedDescription]
        }
    }

    /// `gateway.discover` → listener, profiles, version and state. Never includes secrets.
    func discover(_ completion: @escaping ([String: Any]) -> Void) {
        workQueue.async { [weak self] in
            let status = self?.statusNow(refresh: true) ?? [:]
            var out: [String: Any] = [
                "ok": status["ok"] as? Bool ?? false,
                "state": status["state"] as? String ?? "unknown",
                "listener": status["apiOrigin"] as? String ?? "",
                "apiOrigin": status["apiOrigin"] as? String ?? "",
                "profiles": status["profiles"] as? [String] ?? [],
                "version": status["codeVersion"] as? String ?? "",
                "codeVersion": status["codeVersion"] as? String ?? "",
                "bundledEngineAvailable": FileManager.default.isExecutableFile(atPath: Self.bundledCLI),
            ]
            if let error = status["error"] as? String { out["error"] = error }
            // The sticky profile the Hermes CLI would pick (a name only, read-only).
            if let profile = try? String(contentsOf: AppPaths.hermesHome.appendingPathComponent("active_profile"), encoding: .utf8) {
                let name = profile.trimmingCharacters(in: .whitespacesAndNewlines)
                if !name.isEmpty, name.count <= 64 { out["activeProfile"] = name }
            }
            DispatchQueue.main.async { completion(out) }
        }
    }

    /// Live gateway identity from the control socket (api_origin, profiles, version). Never includes secrets.
    func identify(refresh: Bool, _ completion: @escaping ([String: Any]) -> Void) {
        guard let controlSocket else { completion(["ok": false, "error": "no control socket"]); return }
        workQueue.async {
            var out: [String: Any]
            do {
                let id = try controlSocket.identify(refresh: refresh)
                out = ["ok": true, "apiOrigin": Self.origin(id.apiOrigin), "instanceId": id.instanceId, "state": id.state,
                       "codeVersion": id.codeVersion ?? "", "pid": id.pid ?? 0,
                       "profiles": id.servedProfiles.keys.sorted(), "profileHomes": id.servedProfiles,
                       "capabilities": id.raw["capabilities"] ?? [], "supervisor": id.raw["supervisor"] ?? ""]
            } catch {
                out = ["ok": false, "error": error.localizedDescription]
            }
            DispatchQueue.main.async { completion(out) }
        }
    }

    // MARK: - Start (never stop)

    /// `gateway.start` → `{ ok, state, code, message, apiOrigin? }`. Runs at most one `ensure` at a time.
    func startIfNeeded(_ completion: @escaping ([String: Any]) -> Void) {
        // Capiz (Stage 2): the live read-only test never starts (or restarts) Hermes. The check is
        // here so every caller is covered; the reply carries the current state from a read-only identify.
        if ReadOnlyGuard.isEnabled {
            let refusal = ReadOnlyGuard.refuseStart()
            workQueue.async { [weak self] in
                let state = self?.statusNow(refresh: true)["state"] as? String ?? "unknown"
                DispatchQueue.main.async {
                    completion(["ok": false, "state": state, "code": "studio_readonly", "message": refusal.detail])
                }
            }
            return
        }
        startWaiters.append(completion)
        guard startWaiters.count == 1 else { return }
        workQueue.async { [weak self] in
            guard let self else { return }
            let result = self.ensureNow()
            DispatchQueue.main.async {
                let waiters = self.startWaiters
                self.startWaiters.removeAll()
                waiters.forEach { $0(result) }
            }
        }
    }

    private func ensureNow() -> [String: Any] {
        // Capiz (Stage 2): second line of defence (startIfNeeded already refused).
        if ReadOnlyGuard.isEnabled {
            return ["ok": false, "state": "unknown", "code": "studio_readonly", "message": ReadOnlyGuard.refuseStart().detail]
        }
        let before = statusNow(refresh: true)
        let state = before["state"] as? String ?? ""
        if state == "ready" {
            return ["ok": true, "state": "ready", "code": 0, "message": "Hermes is already running.",
                    "apiOrigin": before["apiOrigin"] ?? ""]
        }
        if state == "draining" {
            // Never start while the gateway is draining: it is restarting or shutting down by itself.
            return ["ok": false, "state": "draining", "code": 6,
                    "message": "Hermes is restarting. Capiz will reconnect when it's back."]
        }
        // Capiz: never start a real gateway in an overridden home (the mock gateway's home,
        // or any HERMES_HOME test override): the bundled engine would keep running there.
        let homeOverridden = AppPaths.hermesHomeOverridden
        let mockMarker = AppPaths.hermesHome.appendingPathComponent("MOCK_HERMES_HOME.txt").path
        if homeOverridden || FileManager.default.fileExists(atPath: mockMarker) {
            Log.info("gateway.start refused: HERMES_HOME is overridden (mock or test home)")
            return ["ok": false, "state": "stopped", "code": -2,
                    "message": "Hermes isn't running in this test home. Start the mock gateway first."]
        }
        let cli = Self.bundledCLI
        guard FileManager.default.isExecutableFile(atPath: cli) else {
            return ["ok": false, "state": "missing", "code": -1,
                    "message": "Couldn't find Hermes Agent.app in /Applications. Install Hermes Agent or start Hermes yourself."]
        }
        // Security round (sec-build-7): run only the CLI that Hermes Agent.app's Developer ID signature seals.
        if let problem = EngineSignature.problem(cliPath: cli) {
            SecurityLog.note("env", "gateway.start refused: \(problem)")
            return ["ok": false, "state": "stopped", "code": -4,
                    "message": "Capiz didn't start Hermes: Hermes Agent.app failed its signature check (\(problem)). Reinstall Hermes Agent or start Hermes from Hermes Desktop."]
        }
        Log.info("starting Hermes with the bundled CLI (gateway ensure)")
        let run = Self.runCLI(cli, ["--profile", "default", "gateway", "ensure", "--json",
                                    "--timeout", String(Self.ensureTimeoutSeconds)],
                              env: Self.launchEnvironment(), timeout: TimeInterval(Self.ensureTimeoutSeconds + 30))
        let verdict = Self.lastJSONObject(in: run.stdout) ?? [:]
        let reason = verdict["reason_code"] as? String
        Log.info("gateway ensure exit=\(run.status) state=\(verdict["state"] as? String ?? "-") reason=\(reason ?? "-")")
        controlSocket?.invalidate()
        let after = statusNow(refresh: true)
        if run.status == 0 || after["ok"] as? Bool == true {
            return ["ok": after["ok"] as? Bool ?? true, "state": after["state"] as? String ?? "ready", "code": Int(run.status),
                    "message": "Hermes is running.", "apiOrigin": after["apiOrigin"] ?? ""]
        }
        var out: [String: Any] = ["ok": false, "state": after["state"] as? String ?? "stopped", "code": Int(run.status),
                                  "message": Self.message(forExitCode: run.status, timedOut: run.timedOut)]
        if let reason { out["reason"] = reason }
        return out
    }

    /// Plain messages for `hermes gateway ensure` exit codes.
    static func message(forExitCode code: Int32, timedOut: Bool) -> String {
        if timedOut { return "Hermes took too long to start. Check ~/.hermes/logs/gateway-stdio.log, then try again." }
        switch code {
        case 0: return "Hermes is running."
        case 3: return "The running Hermes is a different version than Hermes Agent.app. Update Hermes Agent, or restart Hermes from Hermes Desktop."
        case 4: return "Hermes couldn't start because of a profile or permission problem. Open Hermes Desktop to repair it."
        case 5: return "Hermes didn't become ready in time. Check ~/.hermes/logs/gateway-stdio.log, then try again."
        case 6: return "Hermes is restarting. Capiz will reconnect when it's back."
        case 7: return "Hermes is running but this app can't reach it (its control socket is inaccessible)."
        default: return "Couldn't start Hermes (exit code \(code)). Try starting it from Hermes Desktop."
        }
    }

    // MARK: - Launch environment (mirrors Hermes Desktop, no secrets)

    /// Desktop launches `ensure` with its login-shell PATH, the bundled tools first, `HERMES_RUNTIME_DIR`
    /// and `GATEWAY_ON_ALL_ADAPTERS_DOWN=stay_alive`. The gateway's own secrets come from its profile.
    ///
    /// Security round (sec-local-6 / sec-net-6 / sec-build-7): the environment is built from an allowlist, never copied
    /// from Capiz's own. Hermes stores it in the long-lived launchd job, so a planted `API_SERVER_HOST=0.0.0.0`,
    /// `HTTPS_PROXY`, `BASH_ENV`, `NODE_OPTIONS`, `PYTHON*` or `DYLD_*` would otherwise outlive Capiz inside every agent
    /// shell (or open the API server on the LAN).
    static func launchEnvironment() -> [String: String] {
        var env = baseEnvironment(from: ProcessInfo.processInfo.environment)
        let fm = FileManager.default
        let tools = bundledAgentRoot + "/tools"
        // Bundled tools (node, npm, pnpm, gh, ffmpeg, …) first, as Desktop does; its private Python stays off PATH.
        let toolNames = ((try? fm.contentsOfDirectory(atPath: tools)) ?? []).filter { !$0.hasPrefix("python-") }.sorted()
        let toolBins = toolNames.flatMap { name -> [String] in
            let base = "\(tools)/\(name)"
            return [base + "/bin", base].filter { path in
                var isDir: ObjCBool = false
                return fm.fileExists(atPath: path, isDirectory: &isDir) && isDir.boolValue
            }
        }
        let fallback = ["/opt/homebrew/bin", "/opt/homebrew/sbin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        let shellPath = loginShellPath().map { $0.split(separator: ":").map(String.init) } ?? []
        var seen = Set<String>()
        let path = (toolBins + [bundledAgentRoot + "/bin"] + shellPath + fallback).filter { $0.hasPrefix("/") && seen.insert($0).inserted }
        env["PATH"] = path.joined(separator: ":")
        env["HERMES_RUNTIME_DIR"] = tools
        env["GATEWAY_ON_ALL_ADAPTERS_DOWN"] = "stay_alive"
        return env
    }

    /// The allowlisted part of the gateway's environment (everything but PATH and the Hermes runtime keys): plain locale
    /// and terminal settings from `source`, the launchd ssh agent socket, and HOME/USER/LOGNAME/SHELL/TMPDIR set by
    /// Capiz itself. Pure apart from reading the user record and the per-user temp folder (unit-tested).
    static func baseEnvironment(from source: [String: String]) -> [String: String] {
        let fm = FileManager.default
        var env: [String: String] = [:]
        for key in allowedEnvironmentKeys { if let value = source[key], !value.isEmpty { env[key] = value } }
        for (key, value) in source where key.hasPrefix("LC_") && key.count <= 24 { env[key] = value }
        // The launchd-provided ssh agent socket only (git over ssh in agent tools), never one a variable points elsewhere.
        if let agent = source["SSH_AUTH_SOCK"], agent.hasPrefix("/private/tmp/com.apple.launchd.") { env["SSH_AUTH_SOCK"] = agent }
        env["HOME"] = fm.homeDirectoryForCurrentUser.path
        env["USER"] = NSUserName()
        env["LOGNAME"] = NSUserName()
        env["SHELL"] = "/bin/zsh"
        // The gateway outlives the app: give it the normal per-user temp dir, not a dev override.
        if let userTemp = darwinUserTempDirectory() { env["TMPDIR"] = userTemp }
        return env
    }

    /// Plain locale and terminal settings the gateway may inherit. Nothing that changes how a program runs or where it
    /// connects (no *_PROXY, API_SERVER_*, HERMES_*, DYLD_*, BASH_ENV, ENV, ZDOTDIR, NODE_OPTIONS, PYTHON*, PERL5*, RUBY*).
    static let allowedEnvironmentKeys = ["LANG", "LANGUAGE", "TERM", "COLORTERM", "__CF_USER_TEXT_ENCODING"]

    private static func darwinUserTempDirectory() -> String? {
        let length = confstr(_CS_DARWIN_USER_TEMP_DIR, nil, 0)
        guard length > 0 else { return nil }
        var buffer = [CChar](repeating: 0, count: length)
        guard confstr(_CS_DARWIN_USER_TEMP_DIR, &buffer, length) > 0 else { return nil }
        let path = String(cString: buffer)
        return path.isEmpty ? nil : path
    }

    /// The user's login-shell PATH (like Desktop's backend spawn), or nil if it can't be read in 5 s. Security round
    /// (sec-build-7): always `/bin/zsh -l` (never `$SHELL` from the environment) with a minimal environment (no
    /// `ZDOTDIR`, `BASH_ENV` or `ENV` choosing which startup files run).
    private static func loginShellPath() -> String? {
        let shell = "/bin/zsh"
        guard FileManager.default.isExecutableFile(atPath: shell) else { return nil }
        let marker = "__CAPIZ_PATH__"
        let fm = FileManager.default
        var env: [String: String] = ["HOME": fm.homeDirectoryForCurrentUser.path, "USER": NSUserName(), "LOGNAME": NSUserName(),
                                     "SHELL": shell, "PATH": "/usr/bin:/bin:/usr/sbin:/sbin"]
        if let lang = ProcessInfo.processInfo.environment["LANG"] { env["LANG"] = lang }
        if let userTemp = darwinUserTempDirectory() { env["TMPDIR"] = userTemp }
        let run = runCapturing(shell, ["-l", "-c", "printf '\(marker)%s\(marker)' \"$PATH\""], env: env, timeout: 5)
        guard !run.timedOut, let start = run.stdout.range(of: marker),
              let end = run.stdout.range(of: marker, range: start.upperBound..<run.stdout.endIndex) else { return nil }
        let value = String(run.stdout[start.upperBound..<end.lowerBound])
        return value.isEmpty ? nil : value
    }

    /// Security round (sec-build-7): the Hermes CLI is a `#!/usr/bin/env bash` script; it runs under `/bin/bash`, so
    /// no `bash` planted earlier on PATH (e.g. in the user-writable /opt/homebrew/bin) takes over the start. The guard
    /// refuses it exactly as before (the CLI path is checked, not the interpreter's).
    ///
    /// Security round 2 (rck-7): the launcher script itself calls `dirname` and `readlink` through PATH before it hands
    /// over to the bundled Python. Those two are pinned to /usr/bin by shell functions (not exported, so nothing else
    /// sees them) and the script is sourced with its own path as `$0` and the same arguments. PATH itself is left as
    /// Hermes Desktop passes it: Hermes copies it into the gateway's launchd job, so putting system folders first would
    /// change which `python3`/`git` every agent command runs. Commands Hermes' Python runs by name (launchctl, ps)
    /// still resolve through that PATH (THREAT-MODEL §8).
    static let cliLauncherPrelude = "dirname() { /usr/bin/dirname \"$@\"; }; readlink() { /usr/bin/readlink \"$@\"; }; . \"$0\""

    static func cliArguments(_ cli: String, _ args: [String]) -> [String] {
        ["-c", cliLauncherPrelude, cli] + args
    }

    static func runCLI(_ cli: String, _ args: [String], env: [String: String], timeout: TimeInterval) -> RunResult {
        if ReadOnlyGuard.isEnabled {
            _ = ReadOnlyGuard.refuseSpawn(cli)
            return RunResult(status: -3, stdout: "", timedOut: false)
        }
        guard cli.hasPrefix("/") else { return RunResult(status: -1, stdout: "", timedOut: false) }   // `.` must not search PATH
        return runCapturing("/bin/bash", cliArguments(cli, args), env: env, timeout: timeout)
    }

    // MARK: - Process helpers

    struct RunResult {
        let status: Int32
        let stdout: String
        let timedOut: Bool
    }

    /// Runs a tool to completion (call off the main thread), capturing stdout. stderr is discarded
    /// (it can carry log tails). The child is terminated if it outlives `timeout`.
    static func runCapturing(_ path: String, _ args: [String], env: [String: String], timeout: TimeInterval) -> RunResult {
        // Capiz (Stage 2): no Hermes CLI (any verb, `gateway ensure` included) while the read-only guard is on;
        // the CLI path may be the executable or (security round: `/bin/bash <cli>`) an argument.
        if ReadOnlyGuard.isEnabled, ([path] + args).contains(where: { $0.hasPrefix(bundledAgentRoot) || ($0 as NSString).lastPathComponent == "hermes" }) {
            _ = ReadOnlyGuard.refuseSpawn(path)
            return RunResult(status: -3, stdout: "", timedOut: false)
        }
        let process = Process()
        let pipe = Pipe()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = args
        process.environment = env
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        let finished = DispatchSemaphore(value: 0)
        process.terminationHandler = { _ in finished.signal() }   // set before run() so it can't be missed
        do { try process.run() } catch {
            return RunResult(status: -1, stdout: "", timedOut: false)
        }
        // Drain stdout concurrently so a chatty child never blocks on a full pipe.
        var output = Data()
        let outputLock = NSLock()
        let reader = DispatchGroup()
        reader.enter()
        DispatchQueue.global(qos: .utility).async {
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            outputLock.lock(); output = data; outputLock.unlock()
            reader.leave()
        }
        var timedOut = false
        if finished.wait(timeout: .now() + timeout) == .timedOut {
            timedOut = true
            process.terminate()                      // only the CLI client; the gateway job belongs to launchd
            if finished.wait(timeout: .now() + 3) == .timedOut { kill(process.processIdentifier, SIGKILL) }
        }
        process.waitUntilExit()
        _ = reader.wait(timeout: .now() + 3)
        outputLock.lock(); let data = output; outputLock.unlock()
        return RunResult(status: process.terminationStatus, stdout: String(data: data, encoding: .utf8) ?? "", timedOut: timedOut)
    }

    /// `ensure --json` prints one JSON verdict; take the last line that parses as an object.
    static func lastJSONObject(in text: String) -> [String: Any]? {
        for line in text.split(whereSeparator: \.isNewline).reversed() {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            guard trimmed.hasPrefix("{"), let data = trimmed.data(using: .utf8),
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { continue }
            return object
        }
        if let data = text.data(using: .utf8), let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            return object
        }
        return nil
    }

    /// `http://127.0.0.1:<port>` (no trailing slash).
    static func origin(_ url: URL) -> String {
        url.absoluteString.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)
    }
}
