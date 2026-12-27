import Foundation

/// Capiz (Stage 2, dev only): the live read-only guard (BUILD-PLAN §5 and §8.3).
///
/// On only when BOTH `CAPIZ_DEV=1` and `HS_LIVE_READONLY=1` are set at launch of a dev build (`-DHS_DEV`,
/// `build/dev/Capiz.app`). Security round (sec-local-2): release builds compile the switch out (always off)
/// and refuse to start when any of these variables is present (`LaunchChecks.releaseProblem`).
/// The switch and the tier are read once and never change while the app runs. fix3 (L3): a launch that names
/// `HS_LIVE_READONLY` (non-empty, not `0`) without getting the guard is refused at startup (`switchProblem`).
///
/// Tier (`HS_LIVE_READONLY_OUTBOUND`): unset → A (this Mac only), `cache` → B1 (reads that may make Hermes
/// fetch a public catalog and rewrite its own cache), `all` → B2 (reads that may use a stored credential or
/// refresh the Nous token). Anything else → A.
///
/// Every path by which Capiz can reach the gateway or change Hermes state goes through here:
/// - REST through the scheme proxy (`NetworkProxy`) and the `gateway.download` op → `checkHTTP`
///   (GET/HEAD only, path allowlist per tier, never-list first). Checked BEFORE a ticket is minted.
/// - WebSocket upgrades (`WebSocketBridge.open`) → `checkUpgrade` (only `/api/ws` and the Kanban events
///   socket). Checked before a ticket is minted.
/// - Outgoing frames (`WebSocketBridge.send`) → `checkOutgoing` for `/api/ws` (JSON-RPC requests,
///   notifications, batch arrays, answers to server requests); every frame on any other socket is refused.
/// - `GatewayAuth` re-checks REST and upgrades as a backstop, so no code path can mint a ticket for a
///   refused call.
/// - `gateway.start` / `gateway ensure` (`GatewayService`) and spawning the bundled Hermes CLI → refused.
/// - Capiz's own outbound fetches (public HTTPS hosts, remote images) → refused at Tier A ("stay on this Mac").
/// - Direct WebKit loads that would skip the proxy (frames, form posts into frames, sendBeacon, stylesheets, fonts,
///   images, a frame realm's own fetch/XHR/WebSocket) → blocked by `directLoadRules` (a WKContentRuleList installed
///   by AppDelegate before the page loads); http(s) subframe navigations → `checkNavigation`; link clicks,
///   window.open and `shell.openExternal` of local addresses (any spelling) or plain http → `checkExternalOpen`
///   (f0fix RG-2, RG-7).
/// - WebRTC (STUN/TURN/ICE sockets from WebKit's network process, outside every check above) → turned off for the
///   whole web view, checked after each page load (`webRTCInterfaces`, fix3 H1).
/// - `shell.openPath` / `shell.reveal` → `checkLocalOpen`: nothing inside a Hermes home; no archives, web pages or
///   unknown types handed to another app (fix3 M1).
/// - NetworkPolicy's own refusals (`notePolicyBlock`, `refusedPolicy`) and the proxy's local answers
///   (`noteLocalAnswer`, `passedLocal`) are counted too, so the counters show every attempt (fix3 L1, L2).
/// Refusals are counted and the last 50 kept for the dev harness (`readonly` action). Logs carry method,
/// path (no query), RPC method and id only: never params, bodies, tickets or keys.
enum ReadOnlyGuard {
    enum Tier: Int, Comparable {
        case a = 0, b1 = 1, b2 = 2
        var label: String { ["A", "B1", "B2"][rawValue] }
        static func < (lhs: Tier, rhs: Tier) -> Bool { lhs.rawValue < rhs.rawValue }
    }

    // MARK: - Switch (read once)

    static let isEnabled: Bool = enabled(in: ProcessInfo.processInfo.environment)
    static let tier: Tier = tier(in: ProcessInfo.processInfo.environment)
    /// `'A'`, `'B1'`, `'B2'` while the guard is on, else nil (→ `__HS_BOOT.readOnlyTier`).
    static var tierLabel: String? { isEnabled ? tier.label : nil }

    static func enabled(in env: [String: String]) -> Bool {
        #if HS_DEV
        return env["CAPIZ_DEV"] == "1" && env["HS_LIVE_READONLY"] == "1"
        #else
        return false   // release builds have no read-only guard (and refuse HS_LIVE_* at launch)
        #endif
    }

    static func tier(in env: [String: String]) -> Tier {
        switch env["HS_LIVE_READONLY_OUTBOUND"] {
        case "cache": return .b1
        case "all": return .b2
        default: return .a
        }
    }

    /// fix3 (L3): a launch that asks for the read-only test but does not get the guard. The guard turns on only for
    /// exactly `CAPIZ_DEV=1` plus `HS_LIVE_READONLY=1`; any other non-empty `HS_LIVE_READONLY` value (`true`,
    /// `yes`, `1 `…), or `HS_LIVE_READONLY=1` without the dev flag, used to run with writes enabled and say nothing.
    /// AppDelegate logs the problem and quits before any window, socket or request (fails closed). An empty value or
    /// `0` means "off" on purpose. nil = nothing wrong.
    ///
    /// Security round (recheck3-1 / sec-local-5): a variable whose name looks like the switch but is not exactly
    /// `HS_LIVE_READONLY` (`HS_LIVE_READ_ONLY`, `hs_live_readonly`, `HS_LIVEREADONLY`, …) is refused the same way, and
    /// `HS_EXPECT_GUARD` (`A`, `B1`, `B2` or `off`, set by the live scripts) must match what the app really has.
    static func switchProblem(in env: [String: String]) -> String? {
        if let lookAlike = lookAlikeSwitchNames(in: env).first {
            return "\(String(lookAlike.prefix(40)).debugDescription) looks like the read-only switch but is not HS_LIVE_READONLY"
        }
        if let expected = env["HS_EXPECT_GUARD"], !expected.isEmpty {
            let actual = enabled(in: env) ? tier(in: env).label : "off"
            if expected.uppercased() != actual.uppercased() {
                return "HS_EXPECT_GUARD=\(String(expected.prefix(8)).debugDescription) but the guard is \(actual)"
            }
        }
        guard let raw = env["HS_LIVE_READONLY"], !raw.isEmpty, raw != "0", !enabled(in: env) else { return nil }
        let shown = String(raw.prefix(24)).debugDescription
        if raw != "1" { return "HS_LIVE_READONLY=\(shown) is not \"1\"" }
        #if HS_DEV
        return "HS_LIVE_READONLY=1 without CAPIZ_DEV=1 (the guard exists only in dev launches)"
        #else
        return "HS_LIVE_READONLY=1 in a release build (the guard exists only in build/dev/Capiz.app)"
        #endif
    }

    /// Environment names that look like the switch (case-insensitive, ignoring `_`, `-` and other punctuation) but are
    /// not exactly `HS_LIVE_READONLY` / `HS_LIVE_READONLY_OUTBOUND`.
    static func lookAlikeSwitchNames(in env: [String: String]) -> [String] {
        env.keys.filter { key in
            if key == "HS_LIVE_READONLY" || key == "HS_LIVE_READONLY_OUTBOUND" { return false }
            let n = String(key.uppercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) }.map(Character.init))
            return n.contains("READONLY") || n.contains("LIVEREAD") || n.contains("RDONLY")
                || (n.contains("LIVE") && n.contains("READ") && n.contains("ONLY"))
        }.sorted()
    }

    /// fix3 (L3): settings that do not stop a launch but are probably not what was meant (logged as errors).
    static func switchNotes(in env: [String: String]) -> [String] {
        var notes: [String] = []
        let outbound = env["HS_LIVE_READONLY_OUTBOUND"] ?? ""
        if !outbound.isEmpty {
            if !enabled(in: env) {
                notes.append("HS_LIVE_READONLY_OUTBOUND is set but the live read-only guard is off; it has no effect")
            } else if outbound != "cache" && outbound != "all" {
                notes.append("HS_LIVE_READONLY_OUTBOUND=\(String(outbound.prefix(24)).debugDescription) is not \"cache\" or \"all\"; using Tier A (this Mac only)")
            }
        }
        return notes
    }

    // MARK: - Refusals

    struct Refusal {
        enum Kind: String {
            case http, rpc, notification, answer, binary, upgrade, frame, outbound, native
            /// fix3 (L1): stopped by NetworkPolicy (not an allowlisted host, plain http, another loopback port…)
            /// before the guard's own rules ran; counted so the counters show every attempt, not only the guard's.
            case policy
        }
        let kind: Kind
        /// HTTP method, RPC method or native op.
        let method: String
        /// Path (no query), socket path or host.
        let target: String
        /// The tier that would allow it (`B1`, `B2`), or `write` (a write, or never allowed live).
        let tier: String
        /// Why: method, body, override, encoding, never, unlisted, predicate, tier, params, shape, parse,
        /// batch, answer, binary, upgrade, frame, outbound, start, spawn.
        let rule: String
        /// The outbound host a B-tier call would make Hermes (or Capiz) contact, or "".
        let host: String
        var id: String = "-"

        var detail: String {
            switch kind {
            case .http: return "Read-only live test: \(method) \(target) was not sent to Hermes."
            case .outbound: return "Read-only live test: \(method) \(target) was not sent (Capiz stays on this Mac)."
            case .native: return "Read-only live test: Capiz won't \(method)."
            case .policy: return "\(method) \(target) is not on Capiz's network allowlist."
            default: return "Read-only live test: \(method) was not sent to Hermes."
            }
        }

        /// The 403 body for refused HTTP (BUILD-PLAN §5); `error` is a string, so the page's
        /// `hermes_studio_blocked` rediscovery retry never fires.
        var httpBody: [String: Any] {
            ["error": "studio_readonly", "detail": detail, "tier": tier, "host": host, "rule": rule]
        }
    }

    private static let lock = NSLock()
    private static var counters: [String: Int] = [:]
    private static var recent: [[String: Any]] = []
    private static let stamp: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    /// Records and logs a refusal (any thread).
    static func record(_ refusal: Refusal) {
        let key: String
        switch refusal.kind {
        case .http: key = "refusedHTTP"
        case .rpc: key = "refusedRPC"
        case .notification: key = "droppedNotifications"
        case .answer: key = "droppedAnswers"
        case .binary: key = "refusedBinary"
        case .upgrade: key = "refusedSockets"
        case .frame: key = "refusedPluginFrames"
        case .outbound: key = "refusedOutbound"
        case .native: key = "refusedNative"
        case .policy: key = "refusedPolicy"
        }
        let entry: [String: Any] = ["at": stamp.string(from: Date()), "kind": refusal.kind.rawValue,
                                    "method": refusal.method, "target": refusal.target, "tier": refusal.tier,
                                    "rule": refusal.rule, "host": refusal.host, "id": refusal.id]
        lock.lock()
        counters[key, default: 0] += 1
        recent.append(entry)
        if recent.count > 50 { recent.removeFirst(recent.count - 50) }
        lock.unlock()
        let what = refusal.kind == .rpc || refusal.kind == .notification || refusal.kind == .answer
            ? "\(refusal.method) id=\(refusal.id)" : "\(refusal.method) \(refusal.target)"
        Log.info("readonly refused \(refusal.kind.rawValue) \(what) tier=\(refusal.tier) rule=\(refusal.rule)\(refusal.host.isEmpty ? "" : " host=\(refusal.host)")")
    }

    /// Counts a call the guard let through (`passedHTTP`, `passedRPC`, `passedSockets`).
    static func count(_ key: String) {
        lock.lock(); counters[key, default: 0] += 1; lock.unlock()
    }

    /// For the dev harness `readonly` action.
    static func snapshot() -> [String: Any] {
        lock.lock(); defer { lock.unlock() }
        var out: [String: Any] = ["enabled": isEnabled, "tier": tierLabel ?? NSNull(), "recent": recent]
        for key in ["refusedHTTP", "refusedRPC", "droppedNotifications", "droppedAnswers", "refusedBinary",
                    "refusedSockets", "refusedPluginFrames", "refusedOutbound", "refusedNative", "refusedPolicy",
                    "passedHTTP", "passedRPC", "passedSockets", "passedLocal", "webRTCChecks"] {
            out[key] = counters[key] ?? 0
        }
        // fix3 (H1): "off" once WebKit's peer-connection switch is set (or the removal script stands in); "on" with
        // the guard off; "exposed" if a post-load check still found a WebRTC interface (the app then quits).
        out["webRTC"] = webRTCStateValue
        out["refusedTotal"] = counters.filter { $0.key.hasPrefix("refused") || $0.key.hasPrefix("dropped") }.values.reduce(0, +)
        return out
    }

    /// fix3 (L2): a listener path the native proxy answers itself (the Hermes Web ticket routes); it never reaches
    /// Hermes. Counted as `passedLocal` and logged while the guard is on, so every request the page makes shows up.
    static func noteLocalAnswer(method: String, path: String) {
        guard isEnabled else { return }
        count("passedLocal")
        Log.info("readonly local \(method.uppercased()) \(path) (answered by Capiz, not sent to Hermes)")
    }

    /// fix3 (L1): NetworkPolicy refused a proxy request or a WebSocket dial. While the guard is on this is counted as
    /// `refusedPolicy` (part of `refusedTotal`) with a `readonly refused policy` line, host and path only (never the
    /// query). Returns false when the guard is off (the caller then writes its own dev-build line).
    @discardableResult
    static func notePolicyBlock(method: String, url: URL) -> Bool {
        notePolicyBlock(method: method, target: policyTarget(url))
    }

    /// Same, with a ready-made target text (e.g. an unreadable proxy target).
    @discardableResult
    static func notePolicyBlock(method: String, target: String) -> Bool {
        guard isEnabled else { return false }
        record(Refusal(kind: .policy, method: method.uppercased(), target: String(target.prefix(160)), tier: "never", rule: "policy", host: ""))
        return true
    }

    /// `host:port/path` (no query, no user info), for policy-block logs.
    static func policyTarget(_ url: URL) -> String {
        let host = url.host ?? "?"
        let port = url.port.map { ":\($0)" } ?? ""
        return String("\(host)\(port)\(url.path)".prefix(160))
    }

    // MARK: - REST (BUILD-PLAN §8.3 "REST")

    /// Checks a gateway HTTP request (call only for requests bound for the gateway listener).
    /// Returns nil (and counts it) when it may be sent; otherwise records and returns the refusal.
    static func checkHTTP(_ request: URLRequest) -> Refusal? {
        guard isEnabled else { return nil }
        guard let url = request.url else {
            let r = Refusal(kind: .http, method: request.httpMethod ?? "GET", target: "?", tier: "write", rule: "encoding", host: "")
            record(r); return r
        }
        let hasBody = (request.httpBody?.isEmpty == false) || request.httpBodyStream != nil
        let names = Array((request.allHTTPHeaderFields ?? [:]).keys)
        if let r = evaluateHTTP(method: request.httpMethod ?? "GET", url: url, hasBody: hasBody, headerNames: names, tier: tier) {
            record(r); return r
        }
        count("passedHTTP")
        return nil
    }

    /// Pure decision (no recording), for tests and for `checkHTTP`.
    static func evaluateHTTP(method rawMethod: String, url: URL, hasBody: Bool, headerNames: [String], tier: Tier) -> Refusal? {
        let method = rawMethod.uppercased()
        let shownPath = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? url.path
        func refuse(_ needed: String, _ rule: String, _ host: String = "") -> Refusal {
            Refusal(kind: .http, method: method, target: String(shownPath.prefix(300)), tier: needed, rule: rule, host: host)
        }
        guard method == "GET" || method == "HEAD" else { return refuse("write", "method") }
        if hasBody { return refuse("write", "body") }
        let overrides: Set<String> = ["x-http-method-override", "x-http-method", "x-method-override"]
        if headerNames.contains(where: { overrides.contains($0.lowercased()) }) { return refuse("write", "override") }
        guard let segments = canonicalSegments(url) else { return refuse("write", "encoding") }
        let path = "/" + segments.joined(separator: "/")
        if isNeverListed(path) { return refuse("write", "never") }
        let query = queryValues(url)
        guard let match = matchREST(segments: segments, query: query) else { return refuse("write", "unlisted") }
        if !match.predicateOK { return refuse("write", "predicate") }
        if match.tier > tier { return refuse(match.tier.label, "tier", match.host) }
        return nil
    }

    /// The decoded path segments, or nil when the path is not plainly spelled: anything percent-encoded,
    /// empty, `.`/`..` segments, backslashes, `;` parameters or characters outside the unreserved set.
    static func canonicalSegments(_ url: URL) -> [String]? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        let raw = components.percentEncodedPath
        guard raw.hasPrefix("/"), !raw.contains("%"), raw.count <= 2048 else { return nil }
        let parts = raw.dropFirst().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !parts.isEmpty else { return nil }
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~")
        for part in parts {
            guard !part.isEmpty, part != ".", part != "..", part.unicodeScalars.allSatisfy(allowed.contains) else { return nil }
        }
        return parts
    }

    /// Query values by name (decoded; `+` is not a space here, as in Starlette it is). Repeated names keep all values.
    static func queryValues(_ url: URL) -> [String: [String]] {
        var out: [String: [String]] = [:]
        for item in URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems ?? [] {
            out[item.name, default: []].append(item.value ?? "")
        }
        return out
    }

    /// Never on any list, at every tier (BUILD-PLAN §8.3 "Never on any list"). Checked first, so a later
    /// allowlist mistake can't let these through.
    static func isNeverListed(_ path: String) -> Bool {
        let exact: Set<String> = [
            "/api/skills/hub/sources", "/api/skills/hub/search", "/api/skills/hub/updates", "/api/skills/hub/scan",
            "/api/tools/computer-use/status", "/api/model/options", "/api/model/recommended-default",
            "/api/media/proxy", "/api/actions/hermes-update/status", "/api/dashboard/plugins/rescan",
            "/api/ops/backup/download", "/api/ops/backup/chunk", "/api/pairing", "/api/providers", "/api/mcp/servers",
            "/api/hermes/update",
        ]
        if exact.contains(path) { return true }
        let prefixes = [
            "/api/providers/", "/api/env", "/api/local-models/search", "/api/hermes/update/",
            "/api/messaging/relay/link/", "/api/messaging/telegram/onboarding/", "/api/messaging/whatsapp/onboarding/",
            "/api/mcp/servers", "/api/pairing/", "/api/ops/backup/download/", "/api/ops/backup/chunk/",
            "/api/skills/hub/sources/", "/api/skills/hub/search/", "/api/skills/hub/updates/", "/api/skills/hub/scan/",
        ]
        return prefixes.contains(where: { path.hasPrefix($0) })
    }

    struct RESTMatch {
        let tier: Tier
        let predicateOK: Bool
        let host: String
    }

    /// One allowlist row: a pattern (`{x}` = one segment), its tier, the outbound host for B rows and an
    /// optional predicate over the captured segments and the query.
    private struct Row {
        let pattern: [String]
        let tier: Tier
        let host: String
        let predicate: (([String], [String: [String]]) -> Bool)?
        init(_ pattern: String, _ tier: Tier, host: String = "", _ predicate: (([String], [String: [String]]) -> Bool)? = nil) {
            self.pattern = pattern.split(separator: "/").map(String.init)
            self.tier = tier
            self.host = host
            self.predicate = predicate
        }
    }

    private static let assetsHost = "hermes-assets.nousresearch.com"
    private static let portalHost = "portal.nousresearch.com"

    /// BUILD-PLAN §8.3 REST table, exactly. Rows are tried in order; Tier A first.
    private static let restRows: [Row] = {
        var rows: [Row] = []
        let a: [String] = [
            "/api/health", "/api/status", "/api/system/stats", "/api/logs", "/api/analytics/usage",
            "/api/analytics/models", "/api/ops/checkpoints", "/api/audio/voice-config", "/api/audio/voice-live/status",
            "/api/model/info", "/api/model/auxiliary", "/api/model/moa", "/api/dashboard/plugins", "/api/skills",
            "/api/skills/content", "/api/skills/hub/official", "/api/tools/toolsets", "/api/tools/toolsets/file/config",
            "/api/tools/terminal/backends", "/api/memory", "/api/memory/providers/{x}/oauth/status", "/api/curator",
            "/api/learning/graph", "/api/learning/node", "/api/config", "/api/config/schema", "/api/config/defaults",
            "/api/config/issues", "/api/cron/jobs", "/api/cron/jobs/{x}", "/api/cron/jobs/{x}/runs",
            "/api/cron/jobs/paused/{x}", "/api/cron/delivery-targets", "/api/cron/blueprints", "/api/profiles",
            "/api/profiles/active", "/api/profiles/{x}/soul", "/api/profiles/{x}/desktop-overlay",
            "/api/profiles/{x}/setup-command", "/api/profiles/sessions", "/api/sessions/{x}/messages",
            "/api/fs/read-data-url", "/api/files/download", "/api/media", "/api/messaging/platforms/signature",
            "/api/local-models/status", "/api/local-models/hardware", "/api/local-models/jobs", "/api/local-models/jobs/{x}",
            "/api/plugins/kanban/tasks/{x}", "/api/plugins/kanban/tasks/{x}/attachments", "/api/plugins/kanban/tasks/{x}/log",
            "/api/plugins/kanban/attachments/{x}", "/api/plugins/kanban/runs/{x}", "/api/plugins/kanban/runs/{x}/inspect",
        ] + ["board", "boards", "workflow", "stats", "assignees", "config", "orchestration", "profiles", "projects",
             "diagnostics", "workers/active", "home-channels"].map { "/api/plugins/kanban/\($0)" }
        rows += a.map { Row($0, .a) }
        // `/api/actions/{x}/status`, x ≠ hermes-update (also on the never-list).
        rows.append(Row("/api/actions/{x}/status", .a) { caps, _ in caps.first != "hermes-update" })
        // `/api/memory/providers/{x}/config` requires `surface=declared` (one value).
        rows.append(Row("/api/memory/providers/{x}/config", .a) { _, q in q["surface"] == ["declared"] })
        // B1: outbound; Hermes may rewrite its own caches.
        rows.append(Row("/api/dashboard/plugins/catalog", .b1, host: assetsHost))
        rows.append(Row("/api/dashboard/plugins/hub", .b1, host: assetsHost))
        rows.append(Row("/api/messaging/platforms", .b1, host: assetsHost))
        rows.append(Row("/api/skills/hub/preview", .b1, host: "github.com") { _, q in
            guard let ids = q["identifier"], ids.count == 1, let id = ids.first, id.hasPrefix("official/") else { return false }
            let rest = id.dropFirst("official/".count)
            return !rest.isEmpty && !rest.split(separator: "/", omittingEmptySubsequences: false).contains(where: { $0.isEmpty || $0 == "." || $0 == ".." })
        })
        rows.append(Row("/api/local-models/catalog", .b1, host: "raw.githubusercontent.com"))
        rows.append(Row("/api/plugins/kanban/model-options", .b1))
        // B2: outbound; may refresh the Nous token or use another stored credential.
        rows.append(Row("/api/tools/toolsets/{x}/config", .b2, host: portalHost) { caps, _ in caps.first != "file" })
        rows.append(Row("/api/tools/toolsets/{x}/models", .b2, host: portalHost))
        rows.append(Row("/api/messaging/relay", .b2))
        return rows
    }()

    static func matchREST(segments: [String], query: [String: [String]]) -> RESTMatch? {
        for row in restRows where row.pattern.count == segments.count {
            var captures: [String] = []
            var matched = true
            for (want, have) in zip(row.pattern, segments) {
                if want == "{x}" { captures.append(have) } else if want != have { matched = false; break }
            }
            guard matched else { continue }
            return RESTMatch(tier: row.tier, predicateOK: row.predicate?(captures, query) ?? true, host: row.host)
        }
        return nil
    }

    // MARK: - WebSocket upgrades

    /// Only `/api/ws` (Tier A) and the Kanban events socket (Tier A, outgoing frames refused) may open.
    static let allowedSocketPaths: Set<String> = ["/api/ws", "/api/plugins/kanban/events"]

    static func checkUpgrade(_ url: URL) -> Refusal? {
        guard isEnabled else { return nil }
        let path = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? url.path
        if allowedSocketPaths.contains(path) { count("passedSockets"); return nil }
        let r = Refusal(kind: .upgrade, method: "WS", target: String(path.prefix(300)), tier: "write", rule: "upgrade", host: "")
        record(r)
        return r
    }

    // MARK: - JSON-RPC frames on /api/ws (BUILD-PLAN §8.3 "RPC")

    enum FrameOutcome {
        /// Send this text (the guard re-serializes what it checked, so Hermes receives exactly the
        /// frame that was judged: no duplicate-key or parser-difference tricks).
        case forward(String)
        /// Send nothing; deliver these JSON-RPC error replies to the page (one per refused request id).
        case refuse(replies: [String], refusals: [Refusal])
    }

    /// Checks one outgoing text frame for `/api/ws`, records refusals and returns what to do.
    static func checkOutgoing(_ text: String) -> FrameOutcome {
        let outcome = evaluateFrame(text, tier: tier)
        switch outcome {
        case .forward: count("passedRPC")
        case .refuse(_, let refusals): refusals.forEach(record)
        }
        return outcome
    }

    /// Pure decision for a frame (no recording).
    static func evaluateFrame(_ text: String, tier: Tier) -> FrameOutcome {
        guard let data = text.data(using: .utf8),
              let parsed = try? JSONSerialization.jsonObject(with: data, options: []) else {
            return .refuse(replies: [], refusals: [Refusal(kind: .rpc, method: "?", target: "/api/ws", tier: "write", rule: "parse", host: "")])
        }
        if let object = parsed as? [String: Any] {
            if let refusal = evaluateMessage(object, tier: tier) {
                // Only a request (method + id) gets a reply; notifications, answers and malformed frames don't.
                let isRequest = object["method"] != nil && object.keys.contains("id")
                return .refuse(replies: isRequest ? [errorReply(object["id"], refusal)].compactMap { $0 } : [],
                               refusals: [refusal])
            }
            guard let out = serialize(object) else {
                return .refuse(replies: [], refusals: [Refusal(kind: .rpc, method: "?", target: "/api/ws", tier: "write", rule: "parse", host: "")])
            }
            return .forward(out)
        }
        if let batch = parsed as? [Any] {
            let objects = batch.compactMap { $0 as? [String: Any] }
            guard !batch.isEmpty, objects.count == batch.count else {
                return .refuse(replies: [], refusals: [Refusal(kind: .rpc, method: "batch", target: "/api/ws", tier: "write", rule: "shape", host: "")])
            }
            let verdicts = objects.map { evaluateMessage($0, tier: tier) }
            if verdicts.allSatisfy({ $0 == nil }), let out = serialize(batch) { return .forward(out) }
            // One refused element refuses the whole batch: nothing is sent, and every request in it gets a
            // refusal (as single frames: the page's JSON-RPC client matches single replies by id).
            var replies: [String] = []
            var refusals: [Refusal] = []
            for (object, verdict) in zip(objects, verdicts) {
                let method = object["method"] as? String ?? "?"
                let refusal = verdict ?? Refusal(kind: .rpc, method: method, target: "/api/ws", tier: "write", rule: "batch", host: "", id: idText(object["id"]))
                refusals.append(refusal)
                if object["method"] != nil, object.keys.contains("id"), let reply = errorReply(object["id"], refusal) { replies.append(reply) }
            }
            return .refuse(replies: replies, refusals: refusals)
        }
        return .refuse(replies: [], refusals: [Refusal(kind: .rpc, method: "?", target: "/api/ws", tier: "write", rule: "shape", host: "")])
    }

    /// Judges one JSON-RPC message object. nil = allowed.
    static func evaluateMessage(_ object: [String: Any], tier: Tier) -> Refusal? {
        let id = idText(object["id"])
        guard let rawMethod = object["method"] else {
            // An answer to a server→client request. An answer (`result`) is a decision (approval, clarify,
            // secret) and is dropped. Only a true decline passes: Hermes keeps a request open for an error
            // answer only when its code is 4404 (no window here shows it) or -32601 (no handler), and settles
            // it once every viewer declined; any other error code settles the live sudo/secret/approval
            // request at once for every viewer (`gateway/session_server_requests.py` 27, 91-136), so it is
            // dropped like a result (f0fix RG-6).
            if object.keys.contains("result") {
                return Refusal(kind: .answer, method: "(answer)", target: "/api/ws", tier: "write", rule: "answer", host: "", id: id)
            }
            if object.keys.contains("error") && object.keys.contains("id") {
                if isDecline(object) { return nil }
                return Refusal(kind: .answer, method: "(error answer)", target: "/api/ws", tier: "write", rule: "answer", host: "", id: id)
            }
            return Refusal(kind: .rpc, method: "?", target: "/api/ws", tier: "write", rule: "shape", host: "", id: id)
        }
        let kind: Refusal.Kind = object.keys.contains("id") ? .rpc : .notification
        guard let method = rawMethod as? String, !method.isEmpty, method.count <= 200 else {
            return Refusal(kind: kind, method: "?", target: "/api/ws", tier: "write", rule: "shape", host: "", id: id)
        }
        let shown = String(method.prefix(80))
        var params: [String: Any] = [:]
        if let raw = object["params"], !(raw is NSNull) {
            guard let dict = raw as? [String: Any] else {
                return Refusal(kind: kind, method: shown, target: "/api/ws", tier: "write", rule: "params", host: "", id: id)
            }
            params = dict
        }
        guard let rule = rpcRule(method: method, params: params) else {
            return Refusal(kind: kind, method: shown, target: "/api/ws", tier: "write", rule: "unlisted", host: "", id: id)
        }
        if !rule.predicateOK {
            return Refusal(kind: kind, method: shown, target: "/api/ws", tier: "write", rule: "predicate", host: "", id: id)
        }
        if rule.tier > tier {
            return Refusal(kind: kind, method: shown, target: "/api/ws", tier: rule.tier.label, rule: "tier", host: rule.host, id: id)
        }
        return nil
    }

    /// Decline codes Hermes counts as "not me" (`NOT_SHOWN_CODE` 4404 and JSON-RPC -32601).
    static let declineCodes: Set<Int> = [4404, -32601]

    /// A server-request answer that only declines: a string id, no `result`, and an `error` object whose
    /// integer code is a decline code.
    static func isDecline(_ object: [String: Any]) -> Bool {
        guard object["id"] is String, !object.keys.contains("result"),
              let error = object["error"] as? [String: Any], let number = error["code"] as? NSNumber,
              CFGetTypeID(number) != CFBooleanGetTypeID(), number.doubleValue == number.doubleValue.rounded() else { return false }
        return declineCodes.contains(number.intValue)
    }

    struct RPCMatch {
        let tier: Tier
        let predicateOK: Bool
        let host: String
    }

    /// True when every key of `params` is in `allowed` (the guard forwards only parameters it has judged;
    /// f0fix RG-5).
    static func onlyKeys(_ params: [String: Any], _ allowed: Set<String>) -> Bool {
        params.keys.allSatisfy(allowed.contains)
    }

    private static let rpcTierA: Set<String> = [
        // row 2
        "gateway.ping", "ping", "runtime.describe", "commands.catalog", "config.get", "profiles.list", "session.list",
        "session.active_list", "subagent.list", "session.most_recent", "groups.capabilities", "groups.list",
        "groups.list_all", "groups.state", "groups.log",
        // row 4. NOT session.resume (f0fix RG-3): on 1.0.7 every open of an idle local chat by a connection with
        // `session:control` (Capiz's interactive ticket always has it) runs refresh_resumed_policy → commit_refresh,
        // which commits a new policy generation to the session store when the profile's config moved since the chat
        // was made, and drops the session's cached terminal environment and cwd when the terminal binding moved
        // (`gateway/session_controls.py` 841-849; `gateway/session_policy_refresh.py` 206-288). Hermes has no read-only
        // ticket purpose, so the guard refuses the resume itself, like inbox.read. Capiz sends no resume at boot
        // (startup mode 'new-session'); the Library and Inbox read stored chats over REST and inbox.list.
        "session.history", "session.transcript", "session.info", "session.stats", "session.context_breakdown",
        "session.events.since", "prompt.receipt", "approval.pending", "process.list", "projects.list", "projects.tree",
        "projects.get", "projects.project_sessions", "projects.for_cwd",
        // row 6
        "profiles.describe", "profiles.get_asset", "mcp.servers.list", "mcp.servers.status", "inbox.list", "insights.get",
    ]
    private static let rpcTierB2: Set<String> = [
        // row 10
        "connectors.catalog", "connectors.list", "connectors.accounts", "connectors.policy.get", "connectors.operation.status",
    ]

    /// BUILD-PLAN §8.3 RPC table. nil = not on any list.
    static func rpcRule(method: String, params: [String: Any]) -> RPCMatch? {
        switch method {
        case "client.hello":                                           // row 1
            // Exact keys (f0fix RG-5). `capabilities` may carry only server_requests and the client label:
            // `desktop_local` unlocks Desktop-only onboarding, and `device` declares a device bridge, which can
            // withdraw or re-home routes owned by another connection with the same device id (the user's Desktop)
            // (`tui_gateway/connection_capabilities.py` 35-51, `gateway/user_device_bridge.py` 99-135).
            var ok = onlyKeys(params, ["capabilities", "replay_epoch", "watermarks", "session_epochs", "session_profiles"])
            if let raw = params["capabilities"], !(raw is NSNull) {
                if let caps = raw as? [String: Any] {
                    ok = ok && onlyKeys(caps, ["server_requests", "client"])
                } else {
                    ok = false
                }
            }
            return RPCMatch(tier: .a, predicateOK: ok, host: "")
        case "model.options":                                          // row 3, moved to B2 by f0fix (RG-1)
            // Even with refresh=false, Hermes 1.0.7 warms stale or missing provider catalogs in the background
            // (a live fetch with stored credentials, persisted), prewarms pricing caches and asks for an
            // account-usage refresh for signed-in providers (`hermes_cli/inventory.py` 246-284, 344-362, 1268-1309;
            // `hermes_cli/models.py` 1789-1819, 1977-2010; `agent/account_usage_cache.py` 310-326). `picker_usage`
            // reads on-demand provider usage (outbound): refused at every tier, as is `refresh`.
            let ok = onlyKeys(params, ["profile", "session_id", "explicit_only", "include_unconfigured", "refresh", "picker_usage"])
                && !truthy(params["refresh"]) && !truthy(params["picker_usage"])
            return RPCMatch(tier: .b2, predicateOK: ok, host: "")
        case "session.detach":                                         // row 5
            return RPCMatch(tier: .a, predicateOK: onlyKeys(params, ["session_id", "subscription_id", "profile"]), host: "")
        case "plugins.manage":                                         // rows 7 and 8 (no action = list)
            let action = params["action"] ?? "list"
            guard let name = action as? String else { return RPCMatch(tier: .a, predicateOK: false, host: "") }
            if name == "auto_update" { return RPCMatch(tier: .a, predicateOK: !params.keys.contains("enable"), host: "") }
            if name == "list" { return RPCMatch(tier: .b1, predicateOK: true, host: assetsHost) }
            return RPCMatch(tier: .a, predicateOK: false, host: "")
        case "plugins.catalog.lookup":                                 // row 9
            return RPCMatch(tier: .b1, predicateOK: true, host: assetsHost)
        case "connectors.tools":                                       // row 11
            return RPCMatch(tier: .b2, predicateOK: !truthy(params["refresh"]), host: portalHost)
        default:
            if rpcTierA.contains(method) { return RPCMatch(tier: .a, predicateOK: true, host: "") }
            if rpcTierB2.contains(method) { return RPCMatch(tier: .b2, predicateOK: true, host: portalHost) }
            return nil
        }
    }

    /// Python truthiness (how the gateway reads its flags): null/false/0/""/[]/{} are false.
    static func truthy(_ value: Any?) -> Bool {
        guard let value, !(value is NSNull) else { return false }
        if let number = value as? NSNumber { return number.doubleValue != 0 }
        if let string = value as? String { return !string.isEmpty }
        if let array = value as? [Any] { return !array.isEmpty }
        if let dict = value as? [String: Any] { return !dict.isEmpty }
        return true
    }

    private static func idText(_ id: Any?) -> String {
        guard let id else { return "-" }
        if id is NSNull { return "null" }
        return String("\(id)".prefix(40))
    }

    /// `{"jsonrpc":"2.0","id":<same>,"error":{"code":4001,"message":"studio_readonly","data":{…}}}` (4001, never
    /// -32601: that triggers the client's unknown-method fallbacks).
    static func errorReply(_ id: Any?, _ refusal: Refusal) -> String? {
        let reply: [String: Any] = [
            "jsonrpc": "2.0", "id": id ?? NSNull(),
            "error": ["code": 4001, "message": "studio_readonly",
                      "data": ["reason": "studio_readonly", "method": refusal.method, "tier": refusal.tier,
                               "host": refusal.host, "rule": refusal.rule]] as [String: Any],
        ]
        return serialize(reply)
    }

    private static func serialize(_ object: Any) -> String? {
        guard JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.withoutEscapingSlashes]) else { return nil }
        return String(data: data, encoding: .utf8)
    }

    // MARK: - Frames on other sockets, binary frames

    /// Any frame on a socket other than `/api/ws` (the Kanban events socket is subscribe-only).
    static func refuseFrame(socketPath: String, binary: Bool) {
        record(Refusal(kind: .frame, method: binary ? "binary" : "text", target: String(socketPath.prefix(300)), tier: "write", rule: "frame", host: ""))
    }

    static func refuseBinary() {
        record(Refusal(kind: .binary, method: "binary", target: "/api/ws", tier: "write", rule: "binary", host: ""))
    }

    // MARK: - Capiz's own outbound fetches ("stay on this Mac")

    /// Public HTTPS fetches the page makes itself (model catalogs, remote images) are
    /// refused at Tier A, allowed from B1 on. nil = may go.
    static func checkOutbound(method: String, url: URL) -> Refusal? {
        guard isEnabled, tier < .b1 else { return nil }
        let r = Refusal(kind: .outbound, method: method.uppercased(), target: url.host ?? "?", tier: "B1", rule: "outbound", host: url.host ?? "")
        record(r)
        return r
    }

    // MARK: - Direct WebKit loads and browser opens (f0fix RG-2, RG-7)

    /// WKContentRuleList installed on the web view while the guard is on: every http, https, ws and wss load the
    /// page or a frame makes directly (subframes, form posts into frames, `navigator.sendBeacon`, stylesheets, fonts,
    /// images, a frame realm's own fetch/XHR/WebSocket) is blocked. Every legitimate request goes through
    /// `hermes-studio://app/__proxy/…` (preload.js) or the native WebSocket bridge, so nothing Capiz needs is lost,
    /// and a load that would skip the guard and its counters never leaves the web view. (WebKit's rule regex has no
    /// alternation, hence one rule per scheme pair.)
    static let directLoadRules = """
    [{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},\
    {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}}]
    """
    static let directLoadRulesIdentifier = "hermes-studio-readonly-direct-loads-v1"

    /// A URL the window would hand to the default browser (link click, target=_blank / window.open,
    /// `shell.openExternal`). nil = may open. While the guard is on: any `http://` URL, any host that parses as an IP
    /// literal (every inet_aton spelling such as 2130706433 or 0x7f000001, IPv6 including IPv4-mapped), names ending
    /// in `localhost` with or without a trailing dot, and URLs without a host are refused: the browser would reach the
    /// gateway listener outside the guard. `mailto:` and named `https://` hosts still open.
    static func evaluateExternalOpen(_ url: URL) -> Refusal? {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "mailto" { return nil }
        func refuse(_ rule: String) -> Refusal {
            Refusal(kind: .native, method: "open a local address in the browser", target: String((url.host ?? scheme).prefix(120)),
                    tier: "write", rule: rule, host: "")
        }
        guard scheme == "https" else { return refuse(scheme == "http" ? "http" : "scheme") }
        guard let host = url.host, !host.isEmpty else { return refuse("host") }
        if NetworkPolicy.isLocalNameOrIPLiteral(host) { return refuse("local") }
        // Security round 2 (rck-2): names of services that point at loopback/LAN (nip.io, localtest.me, rebinding) and
        // any port but 443; names that resolve to a local address are refused after the lookup (`checkExternalLookup`).
        if AddressClass.isKnownLocalResolvingName(host) { return refuse("local") }
        if let port = url.port, port != 443 { return refuse("port") }
        // sec-fix4 (rck3-4): a link that names a local address in its path, query or fragment (the shape of an open
        // redirect: `?next=http://127.0.0.1:9119/`) is refused outright during the live test, Capiz's own links included.
        if ExternalOpenPolicy.embeddedLocalTarget(url) != nil { return refuse("embedded") }
        return nil
    }

    /// Security round 2 (rck-2): after ExternalOpener resolved a named https host. While the guard is on, a name that
    /// points to a non-public address (or that could not be looked up) is refused outright instead of asking.
    static func checkExternalLookup(_ url: URL, publicOnly: Bool, via: String) -> Refusal? {
        guard isEnabled, !publicOnly else { return nil }
        var refusal = Refusal(kind: .native, method: "open a local address in the browser", target: String((url.host ?? "?").prefix(120)),
                              tier: "write", rule: "lookup", host: "")
        refusal.id = via
        record(refusal)
        return refusal
    }

    /// Records and returns the refusal for a browser open (nil when the guard is off or the URL may open).
    static func checkExternalOpen(_ url: URL, via: String) -> Refusal? {
        guard isEnabled, var refusal = evaluateExternalOpen(url) else { return nil }
        refusal.id = via
        record(refusal)
        return refusal
    }

    /// A navigation the web view asks about. nil = let the window's own policy decide. While the guard is on, any
    /// http(s) navigation of a subframe is cancelled (frames may not load the gateway listener or any other page),
    /// and a main-frame or new-window navigation to http(s) is checked like a browser open.
    static func checkNavigation(_ url: URL, mainFrame: Bool, via: String) -> Refusal? {
        guard isEnabled else { return nil }
        let scheme = url.scheme?.lowercased() ?? ""
        guard scheme == "http" || scheme == "https" else { return nil }
        if !mainFrame {
            var refusal = Refusal(kind: .native, method: "load a page in a frame", target: String((url.host ?? "?").prefix(120)),
                                  tier: "write", rule: "frame", host: "")
            refusal.id = via
            record(refusal)
            return refusal
        }
        return checkExternalOpen(url, via: via)
    }

    // MARK: - Native

    /// `gateway.start` / `gateway ensure`: starting Hermes changes Hermes state.
    static func refuseStart() -> Refusal {
        let r = Refusal(kind: .native, method: "start Hermes", target: "gateway.start", tier: "write", rule: "start", host: "")
        record(r)
        return r
    }

    /// Spawning the bundled Hermes CLI (any verb) while the guard is on.
    static func refuseSpawn(_ path: String) -> Refusal {
        let r = Refusal(kind: .native, method: "run the Hermes CLI", target: (path as NSString).lastPathComponent, tier: "write", rule: "spawn", host: "")
        record(r)
        return r
    }

    /// Control-socket verbs Capiz may use while the guard is on.
    static let allowedControlVerbs: Set<String> = ["identify", "session-ticket", "status"]
    static func allowsControlVerb(_ verb: String) -> Bool { !isEnabled || allowedControlVerbs.contains(verb) }

    // MARK: - WebRTC (fix3 H1)

    /// The page-level WebRTC names. A peer connection makes WebKit's network process open UDP and TCP sockets (STUN
    /// binding requests, TURN allocations, ICE checks) to any host and port named in `iceServers` or a remote SDP,
    /// from the main frame or any frame realm. Those sockets skip the native proxy, NetworkPolicy, the CSP and the
    /// content rule list, so no other check here would see or stop them. While the guard is on, AppDelegate turns peer
    /// connections off for the whole web view before the page loads (WebKit's peer-connection preference, so no frame
    /// or realm gets the interfaces), adds `webRTCRemovalScript` to every frame as a second layer, and after every page
    /// load runs `webRTCProbeScript`; if any name is still reachable in the main frame or a fresh frame realm, the app
    /// quits (fails closed). Capiz's only WebRTC user is GPT-Live voice (lib/voice-live.mjs, opt-in per profile), which
    /// hides itself when `RTCPeerConnection` is missing. Security round (webrtc-default): with the guard off WebRTC is
    /// off too unless the user allowed GPT-Live voice (HOOKS.md S2.14, "WebRTC").
    static let webRTCInterfaces = ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel",
                                   "RTCSessionDescription", "RTCIceCandidate", "RTCRtpTransceiver", "RTCRtpSender",
                                   "RTCRtpReceiver", "RTCIceTransport", "RTCDtlsTransport", "RTCSctpTransport"]

    private static var webRTCNamesJSON: String {
        let data = (try? JSONSerialization.data(withJSONObject: webRTCInterfaces)) ?? Data("[]".utf8)
        return String(data: data, encoding: .utf8) ?? "[]"
    }

    /// Document-start script for every frame (second layer behind the preference): deletes the names from that realm.
    static var webRTCRemovalScript: String {
        "(() => { for (const n of \(webRTCNamesJSON)) { try { delete globalThis[n]; } catch (e) {} } })();"
    }

    /// Page-world probe: the WebRTC names reachable in the main frame and in a fresh about:blank frame realm (where
    /// the preload never runs). Evaluates to JSON `{"main":[…],"realm":[…]}` (+ `"realmError"` if no realm was made).
    static var webRTCProbeScript: String {
        """
        (() => {
          const names = \(webRTCNamesJSON);
          const seen = (w) => names.filter((n) => { try { return typeof w[n] !== 'undefined'; } catch (e) { return true; } });
          const out = { main: seen(window), realm: [] };
          let frame = null;
          try {
            frame = document.createElement('iframe');
            frame.setAttribute('aria-hidden', 'true');
            frame.style.cssText = 'display:none';
            (document.body || document.documentElement).appendChild(frame);
            out.realm = seen(frame.contentWindow);
          } catch (e) { out.realmError = String(e).slice(0, 120); }
          finally { if (frame) frame.remove(); }
          return JSON.stringify(out);
        })()
        """
    }

    /// "off" (WebKit's switch set), "script" (switch missing: only the removal script; the probe decides), "voice"
    /// (normal use, the user allowed GPT-Live: main frame only, behind the preload's voice guard), "exposed" (a probe
    /// found a name; under the guard the app quits), "on" (not decided yet).
    private static var webRTCStateValue = "on"
    static var webRTCState: String { lock.lock(); defer { lock.unlock() }; return webRTCStateValue }

    /// Records how peer connections were turned off (`how` = "preference" / "feature", nil = no WebKit switch).
    static func noteWebRTCSwitch(_ how: String?) {
        lock.lock(); webRTCStateValue = how == nil ? "script" : "off"; lock.unlock()
        if let how {
            Log.info("LIVE READ-ONLY GUARD: WebRTC peer connections off (WebKit \(how)); STUN/TURN/ICE sockets can't open")
        } else {
            Log.error("LIVE READ-ONLY GUARD: WebKit has no peer-connection switch; WebRTC removed by a script in every frame, checked after each page load")
        }
    }

    /// Security round (webrtc-default): normal use, WebRTC off by default (`how` = "preference" / "feature" / nil).
    static func noteWebRTCDefault(_ how: String?) {
        lock.lock(); webRTCStateValue = how == nil ? "script" : "off"; lock.unlock()
        if let how { Log.info("WebRTC peer connections off (WebKit \(how)); GPT-Live voice is not allowed") }
        else { Log.error("WebKit has no peer-connection switch; WebRTC removed by a script in every frame, checked after each page load") }
    }

    /// Security round (webrtc-default): normal use, the user allowed GPT-Live voice (native confirm).
    static func noteWebRTCVoice() {
        lock.lock(); webRTCStateValue = "voice"; lock.unlock()
        Log.info("WebRTC allowed for GPT-Live voice only: main frame, no ICE servers, public remote candidates, user-started sessions; subframes have none")
    }

    /// Records one post-load probe result (`webRTCProbeScript`'s JSON). Returns true when no WebRTC name was reachable
    /// in either realm and the realm could be checked; false means the caller must quit.
    @discardableResult
    static func noteWebRTCProbe(_ json: String?) -> Bool {
        var main: [String] = ["?"], realm: [String] = ["?"], realmError: String?
        if let json, let data = json.data(using: .utf8),
           let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
            main = object["main"] as? [String] ?? ["?"]
            realm = object["realm"] as? [String] ?? ["?"]
            realmError = object["realmError"] as? String
        }
        let clean = main.isEmpty && realm.isEmpty && realmError == nil
        lock.lock()
        counters["webRTCChecks", default: 0] += 1
        if !clean { webRTCStateValue = "exposed" }
        lock.unlock()
        let prefix = isEnabled ? "LIVE READ-ONLY GUARD: " : ""
        if clean {
            Log.info("\(prefix)WebRTC check passed (main frame and a frame realm have no peer-connection interfaces)")
        } else {
            Log.error("\(prefix)WebRTC still reachable (main: \(main.joined(separator: ",")); realm: \(realm.joined(separator: ","))\(realmError.map { "; realm error: \($0)" } ?? ""))")
        }
        return clean
    }

    // MARK: - Opening and revealing local files (fix3 M1)

    /// Files `shell.openPath` may hand to their default app while the guard is on: viewers and editors that show a
    /// document without writing next to it or going online by themselves.
    static let openDocumentExtensions: Set<String> = [
        "pdf", "png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "tif", "tiff", "bmp",
        "txt", "text", "md", "markdown", "log", "json", "jsonl", "ndjson", "csv", "tsv", "yaml", "yml", "toml", "ini",
        "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key", "odt", "ods", "odp",
        "mp3", "m4a", "aac", "wav", "aif", "aiff", "flac", "ogg", "opus", "mp4", "m4v", "mov", "webm",
    ]
    /// Archive Utility (or an installer) extracts or mounts these next to the file: a write by another app.
    static let openArchiveExtensions: Set<String> = [
        "zip", "tar", "gz", "tgz", "bz2", "tbz", "tbz2", "xz", "txz", "lz", "lzma", "lz4", "zst", "z", "7z", "rar",
        "cab", "arj", "lha", "lzh", "cpio", "cpgz", "xar", "pax", "sit", "sitx", "dmg", "iso", "img", "sparseimage",
        "sparsebundle", "jar", "war", "ear", "apk", "ipa", "aar", "whl", "egg", "crx", "xip", "pkg", "mpkg", "msi",
    ]
    /// These usually open in a web browser, which can reach the internet or the gateway listener's public paths.
    static let openWebExtensions: Set<String> = [
        "html", "htm", "xhtml", "xht", "shtml", "mht", "mhtml", "webarchive", "svg", "svgz", "xml", "xsl", "xslt",
        "url", "webloc", "inetloc",
    ]

    /// `shell.openPath` (`reveal` false) or `shell.reveal` (`reveal` true) of `path` (absolute). nil = may go ahead.
    /// Refused: anything inside one of `roots` (the Hermes home and every served agent's home: the opened app, or
    /// Finder with its .DS_Store, could write into Hermes' folders), and for opens of files outside them every archive,
    /// web page and unknown type (folders outside the homes open in Finder as before). Logs name the type, not the path.
    static func evaluateLocalOpen(path: String, isDirectory: Bool, reveal: Bool, roots: [String]) -> Refusal? {
        let ext = (path as NSString).pathExtension.lowercased()
        func refuse(_ rule: String, _ target: String) -> Refusal {
            Refusal(kind: .native, method: reveal ? "show this item in Finder" : "open this file", target: target,
                    tier: "write", rule: rule, host: "")
        }
        let normalized = normalizedLocalPath(path)
        for root in roots where !root.isEmpty {
            let base = normalizedLocalPath(root)
            if normalized == base || normalized.hasPrefix(base.hasSuffix("/") ? base : base + "/") {
                return refuse("home", "a Hermes folder")
            }
        }
        if reveal || isDirectory { return nil }
        let target = ext.isEmpty ? "(no extension)" : ".\(ext)"
        if openArchiveExtensions.contains(ext) { return refuse("archive", target) }
        if openWebExtensions.contains(ext) { return refuse("web", target) }
        if !openDocumentExtensions.contains(ext) { return refuse("unknown", target) }
        return nil
    }

    /// Records and returns the refusal for an open or reveal (nil when the guard is off or it may go ahead).
    static func checkLocalOpen(path: String, isDirectory: Bool, reveal: Bool, roots: [String]) -> Refusal? {
        guard isEnabled, var refusal = evaluateLocalOpen(path: path, isDirectory: isDirectory, reveal: reveal, roots: roots) else { return nil }
        refusal.id = reveal ? "shell.reveal" : "shell.openPath"
        record(refusal)
        return refusal
    }

    /// Standardized, symlink-resolved, lower-cased (APFS is case-insensitive by default; lower-casing can only make
    /// more paths count as inside a home, never fewer), without a trailing slash or a leading `/private` (Foundation
    /// strips that only for paths that exist, so both sides drop it).
    static func normalizedLocalPath(_ path: String) -> String {
        var out = URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath().path.lowercased()
        if out.hasPrefix("/private/") { out = String(out.dropFirst("/private".count)) }
        while out.count > 1 && out.hasSuffix("/") { out.removeLast() }
        return out
    }
}

/// Security round: launch-time environment checks (pure; AppDelegate runs them before any window, socket or request,
/// and quits with a log line when one fails).
enum LaunchChecks {
    /// sec-local-2 / sec-build-2: a release build reads no test switches; if any is present someone expected dev
    /// behaviour from the shipped app (or is trying to steer it), so it refuses to start instead of ignoring it.
    static func releaseProblem(in env: [String: String], isDevBuild: Bool) -> String? {
        guard !isDevBuild else { return nil }
        let refused = env.keys.filter { $0.hasPrefix("CAPIZ_") || $0.hasPrefix("HS_LIVE") || $0.hasPrefix(oldSwitchPrefix) }.sorted()
        guard let first = refused.first else { return nil }
        return "\(first) is set, but this is a release build: test switches exist only in build/dev/Capiz.app"
    }

    /// Capiz was called Hermes Studio until version 0.1; its test switches began with this.
    static let oldSwitchPrefix = "HERMES_STUDIO_"

    /// A dev build started with an old switch name would run without the test harness the caller expects, so it refuses.
    static func renamedSwitchProblem(in env: [String: String], isDevBuild: Bool) -> String? {
        guard isDevBuild, let old = env.keys.filter({ $0.hasPrefix(oldSwitchPrefix) }).sorted().first else { return nil }
        return "\(old) is set, but the test switches are now named CAPIZ_*"
    }

    /// `other` is the folder the earlier app was built with; an empty one means its own standard place, never ours.
    static func sameDataFolder(_ other: String?, ours: String) -> Bool {
        guard let other else { return true }
        guard !other.isEmpty else { return false }
        return ReadOnlyGuard.normalizedLocalPath((other as NSString).expandingTildeInPath) == ReadOnlyGuard.normalizedLocalPath(ours)
    }

    /// Two running copies on one data folder would overwrite each other's settings.
    static func sharedDataProblem(oldAppRunning: Bool, lockBusy: Bool, isDevBuild: Bool) -> String? {
        if oldAppRunning && !isDevBuild { return "Hermes Studio, the earlier version of this app, is still open and uses the same data" }
        return lockBusy ? "another copy of Capiz is already open and uses the same data" : nil
    }

    /// Names a release build ignores but notes in the log (HERMES_HOME, DYLD_*; Hardened Runtime drops DYLD_*).
    static func releaseNotes(in env: [String: String], isDevBuild: Bool) -> [String] {
        guard !isDevBuild else { return [] }
        var notes: [String] = []
        if env["HERMES_HOME"] != nil { notes.append("HERMES_HOME is set; a release build always uses ~/.hermes") }
        if env.keys.contains(where: { $0.hasPrefix("DYLD_") }) { notes.append("DYLD_* variables are set; Hardened Runtime ignores them") }
        return notes
    }

    /// Security round (sec-local-5): a dev build pointed at the real Hermes home (no `HERMES_HOME`, or one that is
    /// ~/.hermes) must say what it means: the read-only guard (`HS_LIVE_READONLY=1`) or `HS_LIVE_WRITES_OK=1`.
    static func devRealHomeProblem(in env: [String: String], isDevBuild: Bool, homePath: String, realHomePath: String, guardOn: Bool) -> String? {
        guard isDevBuild, !guardOn else { return nil }
        func norm(_ p: String) -> String {
            var out = URL(fileURLWithPath: p).standardizedFileURL.resolvingSymlinksInPath().path
            while out.count > 1 && out.hasSuffix("/") { out.removeLast() }
            return out
        }
        guard norm(homePath) == norm(realHomePath) else { return nil }
        if env["HS_LIVE_WRITES_OK"] == "1" { return nil }
        return "a dev build is pointed at the real Hermes home without HS_LIVE_READONLY=1 or HS_LIVE_WRITES_OK=1"
    }
}
