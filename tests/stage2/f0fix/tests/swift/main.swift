import Foundation

// F0b unit tests (updated by f0fix for RG-1/3/5/6/7): ReadOnlyGuard tables (BUILD-PLAN §8.3), frame handling, GatewayAuth profile routes,
// NetworkPolicy image hosts. Built by run-tests.sh with ReadOnlyGuard.swift, GatewayAuth.swift,
// ControlSocket.swift, NetworkPolicy.swift and stubs.swift. Pure functions only: no network, no files.

var failures = 0
var passes = 0
func check(_ cond: Bool, _ label: String, file: String = #file, line: Int = #line) {
    if cond { passes += 1 } else { failures += 1; print("FAIL line \(line): \(label)") }
}

let base = "http://127.0.0.1:49999"
func url(_ s: String) -> URL { URL(string: base + s)! }
typealias T = ReadOnlyGuard.Tier
func http(_ method: String, _ path: String, tier: T = .a, body: Bool = false, headers: [String] = []) -> ReadOnlyGuard.Refusal? {
    ReadOnlyGuard.evaluateHTTP(method: method, url: url(path), hasBody: body, headerNames: headers, tier: tier)
}
func allowed(_ path: String, _ tier: T = .a, method: String = "GET") -> Bool { http(method, path, tier: tier) == nil }

// ---- switch -------------------------------------------------------------------------------------
#if HS_DEV
check(ReadOnlyGuard.enabled(in: ["CAPIZ_DEV": "1", "HS_LIVE_READONLY": "1"]), "dev+readonly → on")
#else
check(!ReadOnlyGuard.enabled(in: ["CAPIZ_DEV": "1", "HS_LIVE_READONLY": "1"]), "release build: dev+readonly stays off (switch compiled out)")
#endif
check(!ReadOnlyGuard.enabled(in: ["HS_LIVE_READONLY": "1"]), "release (no CAPIZ_DEV) ignores HS_LIVE_READONLY")
check(!ReadOnlyGuard.enabled(in: ["CAPIZ_DEV": "1"]), "dev alone → off")
check(!ReadOnlyGuard.enabled(in: ["CAPIZ_DEV": "1", "HS_LIVE_READONLY": "true"]), "only '1' turns it on")
check(ReadOnlyGuard.tier(in: [:]) == .a, "tier unset → A")
check(ReadOnlyGuard.tier(in: ["HS_LIVE_READONLY_OUTBOUND": "cache"]) == .b1, "cache → B1")
check(ReadOnlyGuard.tier(in: ["HS_LIVE_READONLY_OUTBOUND": "all"]) == .b2, "all → B2")
check(ReadOnlyGuard.tier(in: ["HS_LIVE_READONLY_OUTBOUND": "ALL"]) == .a, "unknown value → A (strictest)")

// ---- REST: methods, bodies, encodings -----------------------------------------------------------
for m in ["POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT", "post"] {
    let r = http(m, "/api/skills")
    check(r?.tier == "write" && r?.rule == "method", "\(m) refused as write")
}
check(allowed("/api/skills", method: "HEAD"), "HEAD on an allowed path passes")
check(http("GET", "/api/skills", body: true)?.rule == "body", "GET with a body refused")
check(http("GET", "/api/skills", headers: ["X-HTTP-Method-Override"])?.rule == "override", "method override header refused")
check(http("GET", "/api/skills", headers: ["x-method-override"])?.rule == "override", "method override header (lower) refused")
for p in ["/api/skills/", "/api//skills", "/api/skills/../env", "/api/./skills", "/api/sk%69lls", "/api/profiles/bumble%2Fx/soul",
          "/api/skills;x=1", "/api/sessions/a%2e%2e/messages", "/api/profiles/bu mble/soul".replacingOccurrences(of: " ", with: "%20")] {
    let r = http("GET", p)
    check(r != nil && (r?.rule == "encoding" || r?.rule == "unlisted"), "odd path refused: \(p) → \(r?.rule ?? "pass")")
}

// ---- REST Tier A (every row of §8.3) -------------------------------------------------------------
let tierA = [
    "/api/health", "/api/status?profile=bumble", "/api/system/stats", "/api/logs?file=agent&lines=100&profile=default",
    "/api/analytics/usage?days=7&profile=default", "/api/analytics/models?days=30", "/api/actions/doctor/status?lines=40",
    "/api/actions/curator-run/status", "/api/ops/checkpoints?profile=bumble", "/api/audio/voice-config", "/api/audio/voice-live/status",
    "/api/model/info", "/api/model/auxiliary", "/api/model/moa", "/api/dashboard/plugins?profile=bumble", "/api/skills",
    "/api/skills/content?name=x&profile=default", "/api/skills/hub/official?profile=bumble", "/api/tools/toolsets",
    "/api/tools/toolsets/file/config", "/api/tools/terminal/backends", "/api/memory?profile=bumble",
    "/api/memory/providers/hindsight/config?surface=declared&profile=bumble", "/api/memory/providers/hindsight/oauth/status",
    "/api/curator", "/api/learning/graph", "/api/learning/node?id=skill:x", "/api/config?profile=bumble", "/api/config/schema",
    "/api/config/defaults", "/api/config/issues", "/api/cron/jobs?profile=default", "/api/cron/jobs/abc123",
    "/api/cron/jobs/abc123/runs", "/api/cron/jobs/paused/d1", "/api/cron/delivery-targets", "/api/cron/blueprints",
    "/api/profiles", "/api/profiles/active", "/api/profiles/bumble/soul", "/api/profiles/bumble/desktop-overlay",
    "/api/profiles/bumble/setup-command", "/api/profiles/sessions?profile=bumble&limit=30", "/api/sessions/20261220_101500_ab12cd/messages",
    "/api/fs/read-data-url?path=/x.png", "/api/files/download?path=/x", "/api/media?path=/x", "/api/messaging/platforms/signature",
    "/api/local-models/status", "/api/local-models/hardware", "/api/local-models/jobs", "/api/local-models/jobs/j1",
    "/api/plugins/kanban/board", "/api/plugins/kanban/boards", "/api/plugins/kanban/workflow", "/api/plugins/kanban/stats",
    "/api/plugins/kanban/assignees", "/api/plugins/kanban/config", "/api/plugins/kanban/orchestration",
    "/api/plugins/kanban/profiles", "/api/plugins/kanban/projects", "/api/plugins/kanban/diagnostics",
    "/api/plugins/kanban/workers/active", "/api/plugins/kanban/home-channels", "/api/plugins/kanban/tasks/t1",
    "/api/plugins/kanban/tasks/t1/attachments", "/api/plugins/kanban/tasks/t1/log", "/api/plugins/kanban/attachments/a1",
    "/api/plugins/kanban/runs/r1", "/api/plugins/kanban/runs/r1/inspect",
]
for p in tierA { check(allowed(p, .a), "Tier A allows \(p)") }
for p in tierA { check(http("POST", p) != nil, "POST refused on \(p)") }

// predicates
check(http("GET", "/api/actions/hermes-update/status")?.rule == "never", "hermes-update action status never")
check(http("GET", "/api/memory/providers/hindsight/config")?.rule == "predicate", "provider config without surface refused")
check(http("GET", "/api/memory/providers/hindsight/config?surface=effective")?.rule == "predicate", "provider config surface≠declared refused")
check(http("GET", "/api/memory/providers/hindsight/config?surface=declared&surface=effective")?.rule == "predicate", "repeated surface refused")
check(allowed("/api/memory/providers/hindsight/config?surface=declared"), "surface=declared passes")

// ---- REST B1 / B2 -------------------------------------------------------------------------------
let b1 = ["/api/dashboard/plugins/catalog?profile=default", "/api/dashboard/plugins/hub", "/api/messaging/platforms?profile=bumble",
          "/api/skills/hub/preview?identifier=official/research/arxiv", "/api/local-models/catalog", "/api/plugins/kanban/model-options"]
let b2 = ["/api/tools/toolsets/web/config", "/api/tools/toolsets/web/models?provider=x", "/api/messaging/relay"]
for p in b1 {
    let r = http("GET", p, tier: .a)
    check(r?.tier == "B1" && r?.rule == "tier", "B1 path refused at A with tier B1: \(p)")
    check(allowed(p, .b1) && allowed(p, .b2), "B1 path allowed at B1/B2: \(p)")
}
for p in b2 {
    check(http("GET", p, tier: .a)?.tier == "B2", "B2 path refused at A: \(p)")
    check(http("GET", p, tier: .b1)?.tier == "B2", "B2 path refused at B1: \(p)")
    check(allowed(p, .b2), "B2 path allowed at B2: \(p)")
}
check(http("GET", "/api/dashboard/plugins/catalog")?.host == "hermes-assets.nousresearch.com", "catalog refusal names hermes-assets")
check(http("GET", "/api/tools/toolsets/web/models")?.host == "portal.nousresearch.com", "toolset models refusal names the portal")
check(http("GET", "/api/skills/hub/preview?identifier=github/x/y", tier: .b2)?.rule == "predicate", "preview of a non-official id refused")
check(http("GET", "/api/skills/hub/preview?identifier=official/../x", tier: .b2)?.rule == "predicate", "preview with .. refused")
check(http("GET", "/api/skills/hub/preview?identifier=official/a&identifier=github/b", tier: .b2)?.rule == "predicate", "repeated identifier refused")
check(http("GET", "/api/skills/hub/preview", tier: .b2)?.rule == "predicate", "preview without identifier refused")

// ---- REST never-list (refused at every tier) ------------------------------------------------------
let never = ["/api/skills/hub/sources", "/api/skills/hub/search?q=x", "/api/skills/hub/updates", "/api/skills/hub/scan?identifier=x",
             "/api/tools/computer-use/status", "/api/model/options", "/api/model/recommended-default", "/api/providers/oauth",
             "/api/providers", "/api/env", "/api/env/reveal", "/api/media/proxy?url=x", "/api/local-models/search?q=x",
             "/api/local-models/search/files", "/api/hermes/update/check", "/api/actions/hermes-update/status",
             "/api/dashboard/plugins/rescan", "/api/messaging/relay/link/abc", "/api/messaging/telegram/onboarding/p1",
             "/api/messaging/whatsapp/onboarding/p1", "/api/ops/backup/download?archive=/x.zip", "/api/ops/backup/chunk",
             "/api/mcp/servers", "/api/mcp/servers/x/tools", "/api/pairing", "/api/pairing?profile=bumble"]
for p in never { for t in [T.a, .b1, .b2] { check(http("GET", p, tier: t)?.rule == "never", "never-list refused at \(t.label): \(p)") } }

// unlisted
for p in ["/", "/health", "/api/sessions", "/api/sessions/x", "/api/fs/list", "/api/git/status", "/api/webhooks", "/api/portal",
          "/webapp/launch", "/api/profiles/bumble", "/api/config/raw", "/api/credentials/pool", "/api/cron/fire"] {
    for t in [T.a, .b2] { let r = http("GET", p, tier: t); check(r?.rule == "unlisted" || (p == "/" && r?.rule == "encoding"), "unlisted refused at \(t.label): \(p)") }
}
check(http("POST", "/api/browser-extension/webapp-socket-ticket")?.rule == "method", "ticket POST would be refused if it reached the guard")

// refusal body shape
if let r = http("POST", "/api/skills/toggle") {
    let body = r.httpBody
    check(body["error"] as? String == "studio_readonly", "body error string")
    check((body["detail"] as? String) == "Read-only live test: POST /api/skills/toggle was not sent to Hermes.", "body detail text")
    check(body["tier"] as? String == "write" && body["host"] as? String == "", "body tier/host")
}

// ---- RPC ---------------------------------------------------------------------------------------
func frame(_ obj: Any) -> String { String(data: try! JSONSerialization.data(withJSONObject: obj), encoding: .utf8)! }
func outcome(_ obj: Any, _ tier: T = .a) -> ReadOnlyGuard.FrameOutcome { ReadOnlyGuard.evaluateFrame(frame(obj), tier: tier) }
func passes(_ obj: Any, _ tier: T = .a) -> Bool { if case .forward = outcome(obj, tier) { return true }; return false }
func refusal(_ obj: Any, _ tier: T = .a) -> (replies: [[String: Any]], refusals: [ReadOnlyGuard.Refusal])? {
    guard case .refuse(let replies, let refusals) = outcome(obj, tier) else { return nil }
    return (replies.map { try! JSONSerialization.jsonObject(with: Data($0.utf8)) as! [String: Any] }, refusals)
}
func req(_ method: String, _ params: [String: Any]? = nil, id: Any = 7) -> [String: Any] {
    var o: [String: Any] = ["jsonrpc": "2.0", "id": id, "method": method]
    if let params { o["params"] = params }
    return o
}

let rpcA = ["gateway.ping", "ping", "runtime.describe", "commands.catalog", "config.get", "profiles.list", "session.list",
            "session.active_list", "subagent.list", "session.most_recent", "groups.capabilities", "groups.list", "groups.list_all",
            "groups.state", "groups.log", "session.history", "session.transcript", "session.info", "session.stats",
            "session.context_breakdown", "session.events.since", "prompt.receipt", "approval.pending", "process.list",
            "projects.list", "projects.tree", "projects.get", "projects.project_sessions", "projects.for_cwd", "session.detach",
            "profiles.describe", "profiles.get_asset", "mcp.servers.list", "mcp.servers.status", "inbox.list", "insights.get"]
for m in rpcA { check(passes(req(m, ["profile": "bumble"])), "Tier A RPC passes: \(m)") }
check(passes(req("client.hello", ["capabilities": ["server_requests": true]])), "Tier A RPC passes: client.hello")
check(passes(req("plugins.manage", ["action": "auto_update", "profile": "bumble"])), "plugins.manage auto_update (read) passes")
check(refusal(req("plugins.manage", ["action": "auto_update", "enable": false]))?.refusals.first?.rule == "predicate", "auto_update with enable refused")
check(refusal(req("plugins.manage", ["action": "list"]))?.refusals.first?.tier == "B1", "plugins.manage list is B1")
check(refusal(req("plugins.manage", [:]))?.refusals.first?.tier == "B1", "plugins.manage without action (= list) is B1")
check(passes(req("plugins.manage", ["action": "list"]), .b1), "plugins.manage list passes at B1")
for action in ["install", "remove", "toggle", "settings", "update", "update_all", "check", "inspect", "presence", "onboarding", "install_desktop"] {
    check(refusal(req("plugins.manage", ["action": action]), .b2)?.refusals.first?.rule == "predicate", "plugins.manage \(action) refused at B2")
}
check(refusal(req("plugins.manage", ["action": 3]), .b2) != nil, "plugins.manage non-string action refused")
check(refusal(req("plugins.catalog.lookup"))?.refusals.first?.tier == "B1", "catalog.lookup B1")
check(passes(req("plugins.catalog.lookup"), .b1), "catalog.lookup passes at B1")
for m in ["connectors.catalog", "connectors.list", "connectors.accounts", "connectors.policy.get", "connectors.operation.status", "connectors.tools"] {
    check(refusal(req(m, ["owner": ["type": "account"]]), .b1)?.refusals.first?.tier == "B2", "\(m) needs B2")
    check(passes(req(m, ["slug": "x"]), .b2), "\(m) passes at B2")
}
check(refusal(req("connectors.tools", ["slug": "x", "refresh": true]), .b2)?.refusals.first?.rule == "predicate", "connectors.tools refresh refused")

// predicates (f0fix RG-5: exact keys)
check(refusal(req("client.hello", ["capabilities": ["desktop_local": true]]))?.refusals.first?.rule == "predicate", "hello desktop_local refused")
check(refusal(req("client.hello", ["capabilities": ["desktop_local": false, "server_requests": true]]))?.refusals.first?.rule == "predicate", "hello desktop_local key refused even when false")
check(passes(req("client.hello", ["capabilities": ["server_requests": false, "client": ["name": "Capiz"]], "watermarks": [String: Int](), "replay_epoch": "e1", "session_epochs": [String: String](), "session_profiles": ["s": "bumble"]])), "hello with listed keys passes")
check(passes(req("client.hello", [:])), "hello without capabilities passes")
check(refusal(req("client.hello", ["capabilities": ["device": NSNull()]]))?.refusals.first?.rule == "predicate", "hello device (withdraw) refused")
check(refusal(req("client.hello", ["capabilities": ["device": ["mode": "off", "device_id": "d"]]]))?.refusals.first?.rule == "predicate", "hello device refused")
check(refusal(req("client.hello", ["capabilities": "x"]))?.refusals.first?.rule == "predicate", "hello non-object capabilities refused")
check(refusal(req("client.hello", ["extra": 1]))?.refusals.first?.rule == "predicate", "hello unknown key refused")
// model.options (f0fix RG-1): Tier B2, refresh and picker_usage refused at every tier
check(refusal(req("model.options", ["profile": "bumble"]))?.refusals.first?.tier == "B2", "model.options needs B2 (refused at A)")
check(refusal(req("model.options", ["profile": "bumble"]), .b1)?.refusals.first?.rule == "tier", "model.options refused at B1")
check(passes(req("model.options", ["profile": "bumble", "session_id": "s", "explicit_only": false, "include_unconfigured": false, "refresh": false]), .b2), "model.options passes at B2")
check(refusal(req("model.options", ["refresh": true]), .b2)?.refusals.first?.rule == "predicate", "model.options refresh refused")
check(refusal(req("model.options", ["refresh": 1]), .b2)?.refusals.first?.rule == "predicate", "model.options refresh=1 refused (truthy)")
check(refusal(req("model.options", ["picker_usage": true]), .b2)?.refusals.first?.rule == "predicate", "model.options picker_usage refused at B2")
check(refusal(req("model.options", ["picker_usage": true]))?.refusals.first?.rule == "predicate", "model.options picker_usage refused at A")
check(passes(req("model.options", ["picker_usage": false]), .b2), "model.options picker_usage:false passes at B2")
check(refusal(req("model.options", ["foo": 1]), .b2)?.refusals.first?.rule == "predicate", "model.options unknown key refused")
check(passes(req("session.detach", ["session_id": "s", "subscription_id": "sub", "profile": "bumble"])), "detach with listed keys passes")
check(refusal(req("session.detach", ["session_id": "s", "end_reason": "user"]))?.refusals.first?.rule == "predicate", "detach end_reason refused")
check(refusal(req("session.detach", ["session_id": "s", "end_reason": NSNull()]))?.refusals.first?.rule == "predicate", "detach end_reason:null refused (key present)")
check(refusal(req("session.detach", ["session_id": "s", "reset_to_session_id": "x"]))?.refusals.first?.rule == "predicate", "detach reset refused")
check(refusal(req("session.detach", ["session_id": "s", "x": 1]))?.refusals.first?.rule == "predicate", "detach unknown key refused")
// session.resume (f0fix RG-3): refused at every tier (it can commit a policy refresh to the session store)
for params: [String: Any] in [["session_id": "s"], ["session_id": "s", "omit_messages": true], ["session_id": "s", "editor": ["x": 1]],
                              ["session_id": "s", "api_key": "k"], ["session_id": "s", "close_on_disconnect": true]] {
    for tier: T in [.a, .b1, .b2] {
        check(refusal(req("session.resume", params), tier)?.refusals.first?.rule == "unlisted", "session.resume refused at \(tier.label): \(params.keys.sorted())")
    }
}

// writes and read-looking writes
let writes = ["session.create", "prompt.submit", "session.steer", "session.interrupt", "session.mutate", "approval.respond",
              "clarify.respond", "clarify.lock", "config.set", "inbox.read", "approval.received", "session.control.read",
              "skills.reload", "skills.manage", "mcp.servers.test", "mcp.servers.add", "reload.mcp", "usage.bars", "setup.runtime_check",
              "learning.frames", "learning.edit", "tools.configure", "tools.list", "client.activity", "client.capabilities",
              "display.observe", "projects.discover_repos", "cron.manage", "profiles.create", "profiles.configure", "profiles.set_asset",
              "wake.status", "session.export", "prompt.cancel", "connectors.connect", "connection.respond", "reload.env", "Session.List", " session.list"]
for m in writes {
    let r = refusal(req(m, ["profile": "default"]), .b2)
    check(r?.refusals.first?.rule == "unlisted" && r?.replies.count == 1, "refused at every tier: \(m)")
}

// reply shape: same id and JSON type, 4001, studio_readonly
if let r = refusal(req("prompt.submit", ["text": "hi"], id: "abc-1")) {
    let reply = r.replies[0]
    let error = reply["error"] as? [String: Any]
    let data = error?["data"] as? [String: Any]
    check(reply["jsonrpc"] as? String == "2.0" && reply["id"] as? String == "abc-1", "reply keeps string id")
    check((error?["code"] as? Int) == 4001 && error?["message"] as? String == "studio_readonly", "reply 4001 studio_readonly")
    check(data?["reason"] as? String == "studio_readonly" && data?["method"] as? String == "prompt.submit", "reply data reason/method")
    check(data?["tier"] as? String == "write", "reply data tier write")
}
if let r = refusal(req("prompt.submit", nil, id: 42)) { check((r.replies[0]["id"] as? NSNumber)?.intValue == 42, "reply keeps numeric id") }
if let r = refusal(req("plugins.manage", ["action": "list"], id: 5)) {
    let data = (r.replies[0]["error"] as? [String: Any])?["data"] as? [String: Any]
    check(data?["tier"] as? String == "B1" && data?["host"] as? String == "hermes-assets.nousresearch.com", "B1 refusal names tier and host")
}

// notifications (no id): allowed ones pass, others dropped without reply
check(passes(["jsonrpc": "2.0", "method": "gateway.ping"]), "allowed notification passes")
if let r = refusal(["jsonrpc": "2.0", "method": "client.activity", "params": ["state": "active"]]) {
    check(r.replies.isEmpty && r.refusals.first?.kind == .notification, "disallowed notification dropped, no reply")
} else { check(false, "client.activity notification should be refused") }

// answers to server requests: result dropped, error (decline) passes
if let r = refusal(["jsonrpc": "2.0", "id": "srq-1", "result": ["value": "secret"]]) {
    check(r.replies.isEmpty && r.refusals.first?.kind == .answer, "answer with result dropped, no reply")
} else { check(false, "result answer should be dropped") }
// f0fix RG-6: only the two decline codes Hermes counts as "not me" pass; any other error code would settle the request
check(passes(["jsonrpc": "2.0", "id": "srq-1", "error": ["code": 4404, "message": "not shown"]]), "decline 4404 passes")
check(passes(["jsonrpc": "2.0", "id": "srq-1", "error": ["code": -32601, "message": "Method not found"]]), "decline -32601 passes")
for code: Any in [-32000, -32603, 4001, 0, "4404", 4404.5, true] {
    let r = refusal(["jsonrpc": "2.0", "id": "srq-1", "error": ["code": code, "message": "x"]])
    check(r?.refusals.first?.kind == .answer && r?.replies.isEmpty == true, "error answer with code \(code) dropped")
}
check(refusal(["jsonrpc": "2.0", "id": 5, "error": ["code": 4404]])?.refusals.first?.kind == .answer, "decline with a numeric id dropped")
check(refusal(["jsonrpc": "2.0", "id": "srq-1", "error": "declined"])?.refusals.first?.kind == .answer, "decline with a non-object error dropped")
check(refusal(["jsonrpc": "2.0", "id": "srq-1", "result": NSNull(), "error": ["code": 4404]]) != nil, "result+error dropped")
check(refusal(["jsonrpc": "2.0", "id": "srq-1"])?.replies.isEmpty == true, "bare id frame refused without reply")

// params shapes
check(refusal(req("session.list", nil).merging(["params": ["a", "b"]]) { $1 })?.refusals.first?.rule == "params", "array params refused")
check(passes(req("session.list", nil).merging(["params": NSNull()]) { $1 }), "null params treated as none")
check(refusal(["jsonrpc": "2.0", "id": 1, "method": 5])?.refusals.first?.rule == "shape", "non-string method refused")

// unparsable / wrong top level
func rawOutcome(_ s: String) -> ReadOnlyGuard.FrameOutcome { ReadOnlyGuard.evaluateFrame(s, tier: .b2) }
for s in ["", "not json", "{\"method\":", "42", "\"session.list\"", "[]", "[1,2]", "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"session.list\",\"x\":NaN}"] {
    if case .refuse(let replies, _) = rawOutcome(s) { check(replies.isEmpty, "unparsable refused without reply: \(s)") }
    else { check(false, "should refuse: \(s)") }
}

// duplicate keys: whatever the parser keeps, the forwarded frame is the canonical re-serialization of what was judged
let dupe = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"prompt.submit\",\"method\":\"session.list\",\"params\":{}}"
switch rawOutcome(dupe) {
case .forward(let text):
    let obj = try! JSONSerialization.jsonObject(with: Data(text.utf8)) as! [String: Any]
    check(obj["method"] as? String == "session.list" && !text.contains("prompt.submit"), "duplicate key: forwarded frame holds only the judged method")
case .refuse: check(true, "duplicate key refused")
}

// batches
check(passes([req("session.list", id: 1), req("profiles.list", id: 2)]), "all-allowed batch forwarded")
if let r = refusal([req("session.list", id: 1), req("prompt.submit", id: 2), ["jsonrpc": "2.0", "method": "gateway.ping"]]) {
    let ids = r.replies.compactMap { ($0["id"] as? NSNumber)?.intValue }.sorted()
    check(ids == [1, 2], "mixed batch: nothing sent, both requests answered with refusals (\(ids))")
    check(r.refusals.contains { $0.rule == "unlisted" && $0.method == "prompt.submit" }, "mixed batch names the write")
    check(r.refusals.contains { $0.rule == "batch" && $0.method == "session.list" }, "allowed element refused as part of the batch")
} else { check(false, "mixed batch should be refused") }
check(refusal([req("session.list", id: 1), ["jsonrpc": "2.0", "id": "srq", "result": 1]])?.replies.count == 1, "batch with an answer refused")
check(refusal([req("session.list", id: 1), 7]) != nil, "batch with a non-object refused")

// ---- WS upgrade paths --------------------------------------------------------------------------
check(ReadOnlyGuard.allowedSocketPaths == ["/api/ws", "/api/plugins/kanban/events"], "socket allowlist exact")

// ---- truthiness --------------------------------------------------------------------------------
check(!ReadOnlyGuard.truthy(nil) && !ReadOnlyGuard.truthy(NSNull()) && !ReadOnlyGuard.truthy(false) && !ReadOnlyGuard.truthy(0)
      && !ReadOnlyGuard.truthy("") && !ReadOnlyGuard.truthy([Any]()) && !ReadOnlyGuard.truthy([String: Any]()), "falsy values")
check(ReadOnlyGuard.truthy(true) && ReadOnlyGuard.truthy(1) && ReadOnlyGuard.truthy("no") && ReadOnlyGuard.truthy([1]), "truthy values")

// ---- control verbs -----------------------------------------------------------------------------
check(ReadOnlyGuard.allowedControlVerbs == ["identify", "session-ticket", "status"], "control verbs allowlist exact")

// ---- GatewayAuth profile routes ------------------------------------------------------------------
check(GatewayAuth.profileNameRoute("/api/profiles/bumble/soul") == "bumble", "soul → bumble")
check(GatewayAuth.profileNameRoute("/api/profiles/bumble/desktop-overlay") == "bumble", "overlay → bumble")
check(GatewayAuth.profileNameRoute("/api/profiles/default/export/download") == "default", "nested suffix → name")
for p in ["/api/profiles/active", "/api/profiles/import", "/api/profiles/sessions", "/api/profiles/sessions/sidebar",
          "/api/profiles/projects/tree", "/api/profiles/sessions/pull-requests", "/api/profiles", "/api/profiles/bumble",
          "/api/profiles/", "/api/profilesx/bumble/soul", "/api/skills"] {
    check(GatewayAuth.profileNameRoute(p) == nil, "not a name route: \(p)")
}

// ---- NetworkPolicy image hosts -------------------------------------------------------------------
func u(_ s: String) -> URL { URL(string: s)! }
check(NetworkPolicy.isImageOnlyExternal(u("https://github.com/o/r/raw/abc/i.png")), "github.com image-only")
check(NetworkPolicy.isImageOnlyExternal(u("https://user-images.githubusercontent.com/1/x.png")), "*.githubusercontent.com image-only")
check(NetworkPolicy.isImageOnlyExternal(u("https://portal.nousresearch.com/logos/x.png")), "portal image-only")
check(!NetworkPolicy.isImageOnlyExternal(u("https://raw.githubusercontent.com/o/r/sha/i.png")), "raw.githubusercontent.com stays a general host")
check(!NetworkPolicy.isImageOnlyExternal(u("http://github.com/x.png")), "plain http refused")
check(!NetworkPolicy.isImageOnlyExternal(u("https://user:pw@github.com/x.png")), "credentials in URL refused")
check(!NetworkPolicy.isImageOnlyExternal(u("https://evilgithub.com/x.png")), "lookalike host refused")
check(!NetworkPolicy.isImageOnlyExternal(u("https://githubusercontent.com/x.png")), "bare suffix host refused")
check(!NetworkPolicy.isImageOnlyExternal(u("https://api.github.com/repos")), "api.github.com not an image host")
check(!NetworkPolicy.isImageOnlyExternal(u("https://nousresearch.com/x.png")), "other Nous hosts not added")
check(NetworkPolicy.isAllowedImageRedirect(to: u("https://raw.githubusercontent.com/o/r/s/i.png")), "redirect to raw allowed")
check(NetworkPolicy.isAllowedImageRedirect(to: u("https://private-user-images.githubusercontent.com/x")), "redirect to user content allowed")
check(!NetworkPolicy.isAllowedImageRedirect(to: u("https://example.com/x.png")), "redirect elsewhere refused")
check(!NetworkPolicy.isAllowedImageRedirect(to: u("http://raw.githubusercontent.com/x.png")), "redirect to http refused")
check(NetworkPolicy.isAllowedImageResponse(status: 200, contentType: "image/png", expectedLength: 1000), "png ok")
check(NetworkPolicy.isAllowedImageResponse(status: 200, contentType: "image/jpeg; charset=binary", expectedLength: -1), "jpeg, unknown length ok")
check(!NetworkPolicy.isAllowedImageResponse(status: 200, contentType: "image/svg+xml", expectedLength: 100), "svg refused")
check(!NetworkPolicy.isAllowedImageResponse(status: 200, contentType: "text/html", expectedLength: 100), "html refused")
check(!NetworkPolicy.isAllowedImageResponse(status: 200, contentType: nil, expectedLength: 100), "no type refused")
// f0fix RG-8: marked image fetches use the image-only rules on every catalog image host, raw.githubusercontent.com too
check(NetworkPolicy.isImageHost(u("https://raw.githubusercontent.com/o/r/sha/i.png")), "raw.githubusercontent.com is an image host for marked fetches")
check(NetworkPolicy.isImageHost(u("https://github.com/o/r/raw/abc/i.png")), "github.com image host")
check(NetworkPolicy.isImageHost(u("https://avatars.githubusercontent.com/u/1")), "*.githubusercontent.com image host")
check(NetworkPolicy.isImageHost(u("https://portal.nousresearch.com/logos/x.png")), "portal logo host")
check(!NetworkPolicy.isImageHost(u("https://hermes-assets.nousresearch.com/x.png")), "general host is not an image host")
// Stage 3 (N4, product decision): the pets feature is gone and petdex.dev is blocked. The security round's petdex
// image rules (sec-web-5) are replaced by: petdex, its CDN and its R2 buckets are on no list at all.
check(!NetworkPolicy.isImageHost(u("https://petdex.dev/x.png")), "petdex is not an image host (Stage 3: blocked)")
check(!NetworkPolicy.isAllowedExternal(u("https://petdex.dev/api/manifest")), "petdex is not a general host (Stage 3: blocked)")
check(!NetworkPolicy.isAllowedExternal(u("https://cdn.petdex.dev/x.json")), "petdex subdomains are not general hosts")
check(!NetworkPolicy.isImageHost(u("https://cdn.petdex.dev/x.png")) && !NetworkPolicy.isImageOnlyExternal(u("https://cdn.petdex.dev/x.png")), "petdex CDN is not an image host (Stage 3)")
check(!NetworkPolicy.isImageHost(u("https://pub-1.r2.dev/a.png")) && !NetworkPolicy.isImageHost(u("https://b.r2.cloudflarestorage.com/a.png")), "R2 buckets are not image hosts (Stage 3)")
check(!NetworkPolicy.isAllowedRedirect(from: u("https://petdex.dev/api/manifest"), to: u("https://pub-1.r2.dev/a.png")), "no petdex → R2 redirect (Stage 3)")
check(!NetworkPolicy.isAllowedImageRedirect(to: u("https://petdex.dev/a.png")) && !NetworkPolicy.isAllowedImageRedirect(to: u("https://x.r2.dev/a.png")), "no image redirect to petdex or R2 (Stage 3)")
check(NetworkPolicy.isAllowedRedirect(from: u("https://hermes-agent.nousresearch.com/a"), to: u("https://hermes-assets.nousresearch.com/b")), "redirects between allowlisted hosts still pass")
check(!NetworkPolicy.isImageHost(u("http://raw.githubusercontent.com/x.png")), "image host over http refused")
check(!NetworkPolicy.isImageHost(u("https://127.0.0.1/x.png")), "loopback is not an image host")
check(NetworkPolicy.imageRequestHeader == "X-Hermes-Studio-Image", "image marker header name")
// f0fix RG-7: local names and every IP literal spelling
for host in ["127.0.0.1", "2130706433", "0x7f000001", "127.1", "0177.0.0.1", "[::1]", "::1", "[::ffff:127.0.0.1]", "::ffff:7f00:1",
             "[::ffff:7f00:1]", "localhost", "localhost.", "LOCALHOST", "foo.localhost", "foo.localhost.", "0.0.0.0", "10.0.0.5",
             "192.168.1.2", "[fe80::1%25en0]", "8.8.8.8", "", "127.0.0.1."] {
    check(NetworkPolicy.isLocalNameOrIPLiteral(host), "local or IP literal: '\(host)'")
}
for host in ["github.com", "example.com", "localhost.example.com", "mylocalhost", "hermes-agent.nousresearch.com", "1password.com"] {
    check(!NetworkPolicy.isLocalNameOrIPLiteral(host), "named host: \(host)")
}
// browser opens (pure decision)
for s in ["http://example.com/", "http://127.0.0.1:52000/api/env", "https://2130706433:52000/", "https://0x7f000001/", "https://[::ffff:127.0.0.1]/",
          "https://localhost./x", "https://foo.localhost/", "https://8.8.8.8/", "file:///etc/hosts", "javascript:alert(1)", "https:///x"] {
    if let target = URL(string: s) { check(ReadOnlyGuard.evaluateExternalOpen(target) != nil, "browser open refused: \(s)") }
}
for s in ["https://hermes-agent.nousresearch.com/docs", "https://github.com/o/r", "mailto:someone@example.com"] {
    check(ReadOnlyGuard.evaluateExternalOpen(URL(string: s)!) == nil, "browser open allowed: \(s)")
}
check(ReadOnlyGuard.directLoadRules.contains("^https?://") && ReadOnlyGuard.directLoadRules.contains("^wss?://"), "direct-load rules cover http(s) and ws(s)")
if let data = ReadOnlyGuard.directLoadRules.data(using: .utf8), let rules = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
    check(rules.count == 2 && rules.allSatisfy { (($0["action"] as? [String: Any])?["type"] as? String) == "block" }, "direct-load rules are two block rules (valid JSON)")
} else { check(false, "direct-load rules parse as JSON") }
check(!NetworkPolicy.isAllowedImageResponse(status: 404, contentType: "image/png", expectedLength: 100), "404 refused")
check(!NetworkPolicy.isAllowedImageResponse(status: 200, contentType: "image/png", expectedLength: Int64(NetworkPolicy.imageMaxBytes) + 1), "over cap refused")
let policy = NetworkPolicy(controlSocket: ControlSocket())
if case .externalImage = policy.decide(url: u("https://github.com/o/r/raw/s/i.png"), method: "GET") { check(true, "decide → externalImage") } else { check(false, "decide → externalImage") }
if case .blocked = policy.decide(url: u("https://github.com/o/r"), method: "POST") { check(true, "decide POST image host → blocked") } else { check(false, "decide POST image host → blocked") }
if case .external = policy.decide(url: u("https://raw.githubusercontent.com/x"), method: "GET") { check(true, "raw stays external") } else { check(false, "raw stays external") }

// ---- integ-native: NotifyRoute (notify → userInfo → click command), control-socket verbs ----------------------
do {
    let kanban = NotifyRoute.userInfo(from: ["title": "Card done", "body": "text", "id": "k1", "page": "kanban",
                                              "params": ["select": "t_abc"], "profile": "bumble"])
    check(kanban["page"] as? String == "kanban" && kanban["profile"] as? String == "bumble"
          && (kanban["params"] as? [String: Any])?["select"] as? String == "t_abc", "notify: page, params, profile kept")
    check(kanban["title"] == nil && kanban["body"] == nil && kanban["id"] == nil, "notify: title/body/id never in userInfo")
    check((try? PropertyListSerialization.data(fromPropertyList: kanban, format: .binary, options: 0)) != nil, "notify: userInfo is a property list")
    let k = NotifyRoute.command(for: kanban)
    check(k?.name == "open-page" && k?.payload["page"] as? String == "kanban" && k?.payload["profile"] as? String == "bumble", "click: page → open-page {page, profile}")
    let kp = k?.payload["params"] as? [String: Any]
    check(kp?["select"] as? String == "t_abc" && kp?["profile"] as? String == "bumble" && kp?.count == 2, "click: params carry select + profile")
    // As macOS hands it back (an NSDictionary bridged to [AnyHashable: Any]).
    let bridged = NSDictionary(dictionary: kanban) as! [AnyHashable: Any]
    check(NotifyRoute.command(for: bridged)?.name == "open-page", "click: bridged userInfo works")
    let inbox = NotifyRoute.userInfo(from: ["page": "inbox", "params": ["select": "bumble/20261220_101500_ab12cd"], "profile": "bumble",
                                             "sessionId": "20261220_101500_ab12cd"])
    let i = NotifyRoute.command(for: inbox)
    check(i?.name == "open-page" && (i?.payload["params"] as? [String: Any])?["select"] as? String == "bumble/20261220_101500_ab12cd", "click: inbox page wins over the chat id")
    let chat = NotifyRoute.command(for: NotifyRoute.userInfo(from: ["sessionId": "s1", "profile": "bumble"]))
    check(chat?.name == "open-session" && chat?.payload["sessionId"] as? String == "s1" && chat?.payload["profile"] as? String == "bumble", "click: chat → open-session {sessionId, profile}")
    let plain = NotifyRoute.command(for: NotifyRoute.userInfo(from: ["sessionId": "s2"]))
    check(plain?.name == "open-session" && plain?.payload["profile"] == nil && plain?.payload.count == 1, "click: chat without an agent → open-session {sessionId}")
    check(NotifyRoute.command(for: NotifyRoute.userInfo(from: ["title": "t", "body": "b"])) == nil, "click: nothing to open → nil (window only)")
    check(NotifyRoute.command(for: [:]) == nil, "click: empty userInfo → nil")
    for bad in ["_kit", "Kanban", "kan ban", "../x", "kanban/1", "", String(repeating: "a", count: 41), "1abc"] {
        let info = NotifyRoute.userInfo(from: ["page": bad, "sessionId": "s3"])
        check(info["page"] == nil && NotifyRoute.command(for: info)?.name == "open-session", "page id refused: '\(bad.prefix(12))'")
    }
    check(NotifyRoute.pageId("local-models") == "local-models" && NotifyRoute.pageId("inbox") == "inbox", "page ids with '-' ok")
    for bad in ["../x", ".hidden", "a b", "a/b", String(repeating: "p", count: 65), "", "日本"] {
        check(NotifyRoute.userInfo(from: ["profile": bad, "sessionId": "s4"])["profile"] == nil, "profile refused: '\(bad.prefix(12))'")
    }
    check(NotifyRoute.profileName("bumble-2.test_x") == "bumble-2.test_x", "profile with . _ - ok")
    check(NotifyRoute.userInfo(from: ["sessionId": "a\nb"])["sessionId"] == nil, "session id with a newline refused")
    check(NotifyRoute.userInfo(from: ["sessionId": String(repeating: "s", count: 201)])["sessionId"] == nil, "session id over 200 refused")
    check(NotifyRoute.userInfo(from: ["sessionId": 42])["sessionId"] == nil, "non-string session id refused")
    let mixed = NotifyRoute.params(["select": "t1", "n": 3, "flag": true, "nested": ["a": 1], "list": [1, 2], "nil": NSNull(),
                                    "long": String(repeating: "x", count: 401), "bad key": "v", "_x": "v", "ctl": "a\u{7}b"])
    check(mixed?["select"] as? String == "t1" && mixed?["n"] as? Int == 3 && mixed?["flag"] as? Bool == true && mixed?.count == 3, "params: plain values only")
    check(mixed.map { (try? PropertyListSerialization.data(fromPropertyList: $0, format: .binary, options: 0)) != nil } == true, "params: a property list")
    var many: [String: Any] = [:]; for n in 0..<17 { many["k\(n)"] = "v" }
    check(NotifyRoute.params(many) == nil, "params: 17 keys → dropped")
    var big: [String: Any] = [:]; for n in 0..<8 { big["k\(n)"] = String(repeating: "y", count: 300) }
    check(NotifyRoute.params(big) == nil, "params: over 2048 bytes → dropped")
    check(NotifyRoute.params("select=x") == nil && NotifyRoute.params(["a", "b"]) == nil, "params: not an object → nil")
    check(NotifyRoute.userInfo(from: ["params": ["select": "x"], "sessionId": "s5"])["params"] == nil, "params without a page are not stored")
    let own = NotifyRoute.command(for: ["page": "inbox", "params": ["profile": "default"], "profile": "bumble"])
    check((own?.payload["params"] as? [String: Any])?["profile"] as? String == "default", "params naming a profile keep it")
    check(NotifyRoute.identifier("run-s1") == "run-s1" && NotifyRoute.identifier(String(repeating: "i", count: 201)) == nil
          && NotifyRoute.identifier("a\tb") == nil && NotifyRoute.identifier(7) == nil, "request identifier bounded")
    check(ControlSocket.knownVerbs == ReadOnlyGuard.allowedControlVerbs, "control socket: run-time verb list = guard list")
}

// ---- fix3: switch problems (L3), local opens (M1), WebRTC scripts and probe parsing (H1) ---------------------------
do {
    let dev = ["CAPIZ_DEV": "1"]
    #if HS_DEV
    check(ReadOnlyGuard.switchProblem(in: dev.merging(["HS_LIVE_READONLY": "1"]) { $1 }) == nil, "L3: guard on → no problem")
    #else
    check(ReadOnlyGuard.switchProblem(in: dev.merging(["HS_LIVE_READONLY": "1"]) { $1 })?.contains("release build") == true, "release build: HS_LIVE_READONLY=1 refused")
    #endif
    check(ReadOnlyGuard.switchProblem(in: [:]) == nil && ReadOnlyGuard.switchProblem(in: dev) == nil, "L3: no HS_LIVE_READONLY → no problem")
    check(ReadOnlyGuard.switchProblem(in: dev.merging(["HS_LIVE_READONLY": "0"]) { $1 }) == nil
          && ReadOnlyGuard.switchProblem(in: ["HS_LIVE_READONLY": ""]) == nil, "L3: 0 / empty = off on purpose")
    for value in ["true", "yes", "on", "TRUE", "1 ", " 1", "2"] {
        check(ReadOnlyGuard.switchProblem(in: dev.merging(["HS_LIVE_READONLY": value]) { $1 }) != nil, "L3: HS_LIVE_READONLY=\(value.debugDescription) with dev → refused launch")
    }
    #if HS_DEV
    check(ReadOnlyGuard.switchProblem(in: ["HS_LIVE_READONLY": "1"])?.contains("CAPIZ_DEV") == true, "L3: release launch with HS_LIVE_READONLY=1 → refused launch")
    #else
    check(ReadOnlyGuard.switchProblem(in: ["HS_LIVE_READONLY": "1"])?.contains("release build") == true, "release build: HS_LIVE_READONLY=1 → refused launch")
    #endif
    check(ReadOnlyGuard.switchProblem(in: ["HS_LIVE_READONLY": "1", "CAPIZ_DEV": "true"]) != nil, "L3: dev flag must be exactly 1")
    check(ReadOnlyGuard.switchNotes(in: ["HS_LIVE_READONLY_OUTBOUND": "all"]).count == 1, "L3: OUTBOUND without the guard noted")
    check(ReadOnlyGuard.switchNotes(in: dev.merging(["HS_LIVE_READONLY": "1", "HS_LIVE_READONLY_OUTBOUND": "ALL"]) { $1 }).count == 1, "L3: unknown OUTBOUND noted (Tier A)")
    #if HS_DEV
    check(ReadOnlyGuard.switchNotes(in: dev.merging(["HS_LIVE_READONLY": "1", "HS_LIVE_READONLY_OUTBOUND": "cache"]) { $1 }).isEmpty, "L3: cache OUTBOUND fine")
    #endif

    let home = "/Users/someone/.hermes", agent = "/Users/someone/.hermes/profiles/bumble", other = "/Volumes/X/agents/coder"
    let roots = [home, agent, other]
    func lo(_ p: String, dir: Bool = false, reveal: Bool = false) -> String? {
        ReadOnlyGuard.evaluateLocalOpen(path: p, isDirectory: dir, reveal: reveal, roots: roots)?.rule
    }
    check(lo(home + "/profiles/bumble/backups/hermes-backup-1.zip") == "home", "M1: archive in an agent home → home")
    check(lo(home + "/SOUL.md") == "home" && lo(home, dir: true) == "home" && lo(home + "/") == "home", "M1: Hermes home itself and its files")
    check(lo("/Users/someone/.HERMES/memories/MEMORY.md") == "home", "M1: case-insensitive home match")
    check(lo(other + "/notes.pdf") == "home", "M1: a served agent home outside ~/.hermes")
    check(lo("/Users/someone/.hermesx/a.pdf") == nil, "M1: sibling name is not inside the home")
    check(lo("/Users/someone/Downloads/a.zip") == "archive" && lo("/Users/someone/Downloads/a.tar.gz") == "archive"
          && lo("/Users/someone/Downloads/x.dmg") == "archive", "M1: archives refused anywhere")
    check(lo("/Users/someone/Downloads/page.html") == "web" && lo("/Users/someone/d/pic.svg") == "web"
          && lo("/Users/someone/d/a.webloc") == "web", "M1: web pages refused")
    check(lo("/Users/someone/d/thing.xyz") == "unknown" && lo("/Users/someone/d/README") == "unknown"
          && lo("/Users/someone/d/run.command") == "unknown", "M1: unknown types refused")
    check(lo("/Users/someone/d/report.pdf") == nil && lo("/Users/someone/d/Photo.JPG") == nil && lo("/Users/someone/d/a.md") == nil,
          "M1: documents and pictures outside the homes open")
    check(lo("/Users/someone/Downloads", dir: true) == nil, "M1: a folder outside the homes opens in Finder")
    check(lo(home + "/logs", dir: true, reveal: true) == "home" && lo(agent + "/logs/agent.log", reveal: true) == "home", "M1: reveal inside a home refused")
    check(lo("/Users/someone/Downloads/a.zip", reveal: true) == nil, "M1: reveal outside the homes allowed (any type)")
    check(ReadOnlyGuard.normalizedLocalPath("/private/tmp/x/") == ReadOnlyGuard.normalizedLocalPath("/tmp/x"), "M1: /private and trailing slash normalised")
    let refusal = ReadOnlyGuard.evaluateLocalOpen(path: "/Users/someone/.hermes/auth.json", isDirectory: false, reveal: false, roots: roots)
    check(refusal?.kind == .native && refusal?.target.contains("auth") == false, "M1: refusal names no path")

    for name in ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCSessionDescription", "RTCIceCandidate"] {
        check(ReadOnlyGuard.webRTCInterfaces.contains(name) && ReadOnlyGuard.webRTCRemovalScript.contains("\"\(name)\"")
              && ReadOnlyGuard.webRTCProbeScript.contains("\"\(name)\""), "H1: \(name) covered by the removal script and the probe")
    }
    check(ReadOnlyGuard.webRTCProbeScript.contains("createElement('iframe')") && ReadOnlyGuard.webRTCProbeScript.contains("contentWindow"),
          "H1: the probe checks a fresh frame realm")
    check(ReadOnlyGuard.policyTarget(URL(string: "https://user:pw@example.com:8443/a/b?token=x#f")!) == "example.com:8443/a/b", "L1: policy target has no query or user info")
}

// ---- isEnabled from the real environment (run-tests.sh runs this binary with several env sets) -----
let expect = ProcessInfo.processInfo.environment["EXPECT_GUARD"] ?? ""
if !expect.isEmpty {
    check(ReadOnlyGuard.isEnabled == (expect == "on"), "isEnabled from env (expected \(expect))")
    check((ReadOnlyGuard.tierLabel ?? "nil") == (ProcessInfo.processInfo.environment["EXPECT_TIER"] ?? "nil"), "tierLabel from env")
    check(ReadOnlyGuard.allowsControlVerb("mock-admin") == (expect != "on"), "control verb outside the list only allowed when off")
    // With the guard off nothing is ever recorded or refused.
    if expect == "off" {
        var request = URLRequest(url: url("/api/skills/toggle")); request.httpMethod = "POST"
        check(ReadOnlyGuard.checkHTTP(request) == nil && ReadOnlyGuard.checkUpgrade(url("/api/audio/x")) == nil, "guard off: no refusals")
        check(ReadOnlyGuard.checkOutbound(method: "GET", url: u("https://petdex.dev/x")) == nil, "guard off: outbound allowed")
        check(ReadOnlyGuard.checkExternalOpen(u("http://127.0.0.1:1/"), via: "t") == nil, "guard off: browser opens unchecked")
        check(ReadOnlyGuard.checkNavigation(u("http://127.0.0.1:1/"), mainFrame: false, via: "t") == nil, "guard off: subframes unchecked")
        // fix3: nothing counted or refused with the guard off; WebRTC left as it is.
        check(!ReadOnlyGuard.notePolicyBlock(method: "GET", url: u("https://example.com/x")), "guard off: policy blocks not counted (caller logs)")
        check(ReadOnlyGuard.checkLocalOpen(path: "/Users/someone/.hermes/a.zip", isDirectory: false, reveal: false, roots: ["/Users/someone/.hermes"]) == nil,
              "guard off: local opens unchecked")
        ReadOnlyGuard.noteLocalAnswer(method: "POST", path: "/api/browser-extension/webapp-socket-ticket")
        let off = ReadOnlyGuard.snapshot()
        check((off["refusedTotal"] as? Int) == 0 && (off["passedLocal"] as? Int) == 0 && off["webRTC"] as? String == "on", "guard off: counters stay 0, WebRTC on")
    } else {
        check(ReadOnlyGuard.checkUpgrade(url("/api/audio/voice-live/stream")) != nil, "guard on: audio socket refused")
        check(ReadOnlyGuard.checkUpgrade(url("/api/ws")) == nil, "guard on: /api/ws allowed")
        check(ReadOnlyGuard.checkUpgrade(url("/api/ws/")) != nil, "guard on: /api/ws/ refused")
        let outbound = ReadOnlyGuard.checkOutbound(method: "GET", url: u("https://inference-api.nousresearch.com/v1/models"))
        check((outbound != nil) == (ProcessInfo.processInfo.environment["EXPECT_TIER"] == "A"), "outbound refused only at Tier A")
        check(ReadOnlyGuard.checkNavigation(u("http://127.0.0.1:1/api/env"), mainFrame: false, via: "subframe")?.rule == "frame", "guard on: loopback subframe refused")
        check(ReadOnlyGuard.checkNavigation(u("https://example.com/"), mainFrame: false, via: "subframe")?.rule == "frame", "guard on: any http(s) subframe refused")
        check(ReadOnlyGuard.checkNavigation(u("https://hermes-agent.nousresearch.com/docs"), mainFrame: true, via: "navigation") == nil, "guard on: named https link opens")
        check(ReadOnlyGuard.checkNavigation(u("http://2130706433:5/"), mainFrame: true, via: "navigation")?.rule == "http", "guard on: http link refused")
        check(ReadOnlyGuard.checkNavigation(URL(string: "hermes-studio://app/sidepanel.html")!, mainFrame: true, via: "navigation") == nil, "guard on: app scheme untouched")
        check(ReadOnlyGuard.checkExternalOpen(u("https://0x7f000001:5/"), via: "shell.openExternal")?.rule == "local", "guard on: hex loopback refused")
        let snap = ReadOnlyGuard.snapshot()
        check((snap["refusedSockets"] as? Int ?? 0) >= 2 && snap["enabled"] as? Bool == true, "snapshot counts refusals")
        check(Log.lines.contains { $0.hasPrefix("readonly refused upgrade WS /api/audio/voice-live/stream") }, "refusal logged")
        // fix3 (L1, L2): NetworkPolicy refusals count (refusedPolicy, in refusedTotal) and are logged without the query;
        // local answers count as passedLocal (not a refusal).
        let before = ReadOnlyGuard.snapshot()["refusedTotal"] as? Int ?? 0
        check(ReadOnlyGuard.notePolicyBlock(method: "get", url: u("https://example.com/x?secret=1")), "guard on: policy block recorded")
        check(ReadOnlyGuard.notePolicyBlock(method: "WS", url: u("wss://127.0.0.1:61189/api/ws")), "guard on: ws policy block recorded")
        ReadOnlyGuard.noteLocalAnswer(method: "POST", path: "/api/browser-extension/webapp-socket-ticket")
        let after = ReadOnlyGuard.snapshot()
        check((after["refusedPolicy"] as? Int) == 2 && (after["refusedTotal"] as? Int) == before + 2, "guard on: refusedPolicy in refusedTotal")
        check((after["passedLocal"] as? Int) == 1 && (after["refusedTotal"] as? Int) == before + 2, "guard on: passedLocal is not a refusal")
        check(Log.lines.contains { $0 == "readonly refused policy GET example.com/x tier=never rule=policy" }, "policy block logged (host + path, no query)")
        check(!Log.lines.contains { $0.contains("secret=1") }, "no query in any log line")
        check(Log.lines.contains { $0.hasPrefix("readonly local POST /api/browser-extension/webapp-socket-ticket") }, "local answer logged")
        // fix3 (M1): opens and reveals inside a Hermes home are refused and counted.
        let nativeBefore = ReadOnlyGuard.snapshot()["refusedNative"] as? Int ?? 0
        check(ReadOnlyGuard.checkLocalOpen(path: "/Users/someone/.hermes/backups/b.zip", isDirectory: false, reveal: false, roots: ["/Users/someone/.hermes"])?.rule == "home", "guard on: open in home refused")
        check(ReadOnlyGuard.checkLocalOpen(path: "/Users/someone/.hermes/logs", isDirectory: true, reveal: true, roots: ["/Users/someone/.hermes"])?.rule == "home", "guard on: reveal in home refused")
        check(ReadOnlyGuard.checkLocalOpen(path: "/Users/someone/d/a.pdf", isDirectory: false, reveal: false, roots: ["/Users/someone/.hermes"]) == nil, "guard on: a PDF elsewhere opens")
        check((ReadOnlyGuard.snapshot()["refusedNative"] as? Int ?? 0) == nativeBefore + 2, "guard on: local refusals counted as refusedNative")
        check(Log.lines.contains { $0.hasPrefix("readonly refused native open this file a Hermes folder") }, "local refusal logged (no path)")
        // fix3 (H1): the switch and the post-load probe.
        ReadOnlyGuard.noteWebRTCSwitch("preference")
        check(ReadOnlyGuard.webRTCState == "off", "H1: switch set → webRTC off")
        check(ReadOnlyGuard.noteWebRTCProbe("{\"main\":[],\"realm\":[]}"), "H1: clean probe passes")
        check(!ReadOnlyGuard.noteWebRTCProbe("{\"main\":[],\"realm\":[],\"realmError\":\"x\"}"), "H1: realm not checked → fail")
        check(!ReadOnlyGuard.noteWebRTCProbe(nil) && !ReadOnlyGuard.noteWebRTCProbe("not json"), "H1: no answer → fail (closed)")
        check(!ReadOnlyGuard.noteWebRTCProbe("{\"main\":[],\"realm\":[\"RTCPeerConnection\"]}"), "H1: realm exposure → fail")
        let w = ReadOnlyGuard.snapshot()
        check(w["webRTC"] as? String == "exposed" && (w["webRTCChecks"] as? Int) == 5, "H1: exposure recorded, checks counted")
    }
}

// Security round (sec-fix): pure security decisions, launch checks, ticket binding (sec-tests.swift).
runSecurityRoundTests()

print("F0b+f0fix guard tests: \(passes) passed, \(failures) failed")
exit(failures == 0 ? 0 : 1)
