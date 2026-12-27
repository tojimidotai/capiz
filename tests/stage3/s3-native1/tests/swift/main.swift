import Foundation

// s3-native1 (Stage 3, N1) unit tests for the pure files: NotifyText (+ UnsavedAlertText), NotifyGate, ExtrasSettings
// (+ AppStatusIntake). Built by run-tests.sh with the security-round sources they rely on (DisplayText, UnicodeSafety,
// NotifyRoute). No files are written; the fixtures are read only.

var failures = 0
var passes = 0
func check(_ cond: Bool, _ label: String, line: Int = #line) {
    if cond { passes += 1 } else { failures += 1; print("FAIL line \(line): \(label)") }
}
func eq<T: Equatable>(_ a: T, _ b: T, _ label: String, line: Int = #line) {
    if a == b { passes += 1 } else { failures += 1; print("FAIL line \(line): \(label)\n   got:      \(a)\n   expected: \(b)") }
}

let env = ProcessInfo.processInfo.environment
func loadJSON(_ path: String?) -> [String: Any]? {
    guard let path, let data = FileManager.default.contents(atPath: path) else { return nil }
    return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
}

// ---- NotifyText: own fixture (exact) ---------------------------------------------------------------
guard let own = loadJSON(env["NOTIFY_FIXTURE"]) else { print("✗ NOTIFY_FIXTURE missing"); exit(2) }
for item in own["cases"] as? [[String: Any]] ?? [] {
    let name = item["name"] as? String ?? "?"
    let input = item["input"] as? [String: Any] ?? [:]
    let expect = item["expect"] as? [String: Any] ?? [:]
    let out = NotifyText.compose(kind: item["kind"] as? String ?? "reply", title: input["title"] as? String ?? "",
                                 subtitle: input["subtitle"] as? String ?? "", body: input["body"] as? String ?? "",
                                 preview: item["preview"] as? String ?? "short")
    if let t = expect["title"] as? String { eq(out.title, t, "\(name): title") }
    if let s = expect["subtitle"] as? String { eq(out.subtitle, s, "\(name): subtitle") }
    if let b = expect["body"] as? String { eq(out.body, b, "\(name): body") }
    if let r = expect["redactions"] as? Int { eq(out.redactions, r, "\(name): redactions") }
    // Fixed point: cleaning what native shows changes nothing (web output fed back in stays the same).
    let again = NotifyText.compose(kind: item["kind"] as? String ?? "reply", title: out.title, subtitle: out.subtitle, body: out.body,
                                   preview: item["preview"] as? String ?? "short")
    eq(again.title, out.title, "\(name): title is a fixed point")
    if (item["preview"] as? String) != "chat" { eq(again.body, out.body, "\(name): body is a fixed point") }
    check(out.title.count <= 64 && out.subtitle.count <= 64 && out.body.count <= 140, "\(name): caps")
}
for item in own["programs"] as? [[String: Any]] ?? [] {
    let command = item["command"] as? String ?? ""
    eq(NotifyText.program(fromCommand: command), item["program"] as? String, "program of \(command.debugDescription)")
}

// ---- NotifyText: the shared fixture (F2 writes tests/stage3/fixtures/notify-text.json; read only) -----------
// clean / preview / program are the same rules on both sides (exact); for notices the web builds the text from
// structured input, so native checks that what the web shows survives the native backstop unchanged.
var sharedMismatches: [String] = []
func sharedEq(_ got: String, _ want: String, _ label: String) {
    if got == want { passes += 1 } else { sharedMismatches.append("\(label): got \(got.debugDescription) want \(want.debugDescription)") }
}
if let shared = loadJSON(env["SHARED_FIXTURE"]) {
    var n = 0
    for c in shared["clean"] as? [[String: Any]] ?? [] {
        n += 1; sharedEq(NotifyText.clean(c["input"] as? String ?? ""), c["expect"] as? String ?? "", "clean \(c["id"] ?? "?")")
    }
    for c in shared["preview"] as? [[String: Any]] ?? [] {
        n += 1
        let out = NotifyText.previewBody(c["input"] as? String ?? "")
        sharedEq(out.text, c["expect"] as? String ?? "", "preview \(c["id"] ?? "?")")
        if let redacted = c["redacted"] as? Bool { sharedEq(String(out.count > 0), String(redacted), "preview \(c["id"] ?? "?") redacted") }
    }
    for c in shared["program"] as? [[String: Any]] ?? [] {
        n += 1; sharedEq(NotifyText.program(fromCommand: c["command"] as? String ?? "") ?? "", c["expect"] as? String ?? "", "program \(c["id"] ?? "?")")
    }
    for c in shared["notices"] as? [[String: Any]] ?? [] {
        n += 1
        let expect = c["expect"] as? [String: Any] ?? [:]
        let kind = NotifyText.kind(c["kind"], hasSession: true), preview = c["preview"] as? String ?? "short"
        let title = expect["title"] as? String ?? "", subtitle = expect["subtitle"] as? String ?? "", body = expect["body"] as? String ?? ""
        if (expect["kind"] as? String) == "approval" {
            // Natively an approval notice takes the strict path (NativeBridge.noticeText: StrictText + HermesSites):
            // plain ASCII text from the web passes it unchanged.
            sharedEq(StrictText.marked(DisplayText.singleLine(title)), title, "notice \(c["id"] ?? "?") strict title survives")
            sharedEq(HermesSites.marked(body), body, "notice \(c["id"] ?? "?") strict body survives")
            continue
        }
        let out = NotifyText.compose(kind: kind, title: title, subtitle: subtitle, body: body, preview: preview)
        if preview != "none" {
            sharedEq(out.title, title.isEmpty ? "Capiz" : title, "notice \(c["id"] ?? "?") title survives")
            sharedEq(out.subtitle, subtitle, "notice \(c["id"] ?? "?") subtitle survives")
            if preview != "chat", !body.isEmpty { sharedEq(out.body, body, "notice \(c["id"] ?? "?") body survives") }
        }
    }
    print("  shared fixture: \(n) cases, \(sharedMismatches.count) differences")
    for line in sharedMismatches { print("   ≠ \(line)") }
    if env["SHARED_STRICT"] == "1" { failures += sharedMismatches.count }
} else {
    print("  shared fixture not present yet (F2 writes tests/stage3/fixtures/notify-text.json): skipped")
}

// ---- NotifyText: classes, DESIGN-3 §14 minimum set as test cases (the code uses Unicode properties) ----
let hostile: [UInt32] = [0x00, 0x07, 0x1B, 0x7F, 0x80, 0x9F, 0x061C, 0x200B, 0x200C, 0x200D, 0x200E, 0x200F,
                         0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x2060, 0x2066, 0x2067, 0x2068, 0x2069, 0xFEFF,
                         0xE0000, 0xE0001, 0xE0041, 0xE007F, 0xE000, 0xF8FF, 0xF0000]
for value in hostile {
    let s = "a" + String(Character(Unicode.Scalar(value)!)) + "b"
    eq(NotifyText.clean(s), "ab", "U+\(String(format: "%04X", value)) removed")
}
eq(NotifyText.clean("a\u{00A0}\u{2003}b\u{2028}c\td\ne"), "a b c d e", "spaces and separators → one space")
eq(NotifyText.clean("e\u{0301}"), "\u{00E9}", "NFC")
eq(NotifyText.cap("abcdef", 4), "abc…", "cap keeps max-1 and adds …")
eq(NotifyText.cap("ab cdef", 4), "ab…", "cap drops trailing space")
eq(NotifyText.approvalLine(agent: "bumble\u{202E}", command: "curl -H 'Authorization: Bearer abc' https://x"),
   "bumble wants to run `curl`", "approval line: program only")
eq(NotifyText.approvalLine(agent: "", command: "$(evil)"), "An agent wants to run a command", "approval line: no program")
eq(NotifyText.kind("clarify", hasSession: true), "prompt", "clarify → prompt")
eq(NotifyText.kind(nil, hasSession: true), "reply", "missing kind with a chat → reply")
eq(NotifyText.kind("weird", hasSession: false), "results", "unknown kind without a chat → results")
eq(NotifyText.kind("approval", hasSession: true), "approval", "approval kept")
let huge = String(repeating: "x", count: 200_000) + " sk-AbCdEfGhIjKlMnOpQrSt"
check(NotifyText.compose(kind: "reply", title: "t", body: huge, preview: "short").body.count <= 140, "huge body capped")
eq(NotifyText.redact("token: •••").count, 0, "redaction mark is not redacted again")
eq(NotifyText.redact("Used 1500 words and 30 lines").count, 0, "plain prose untouched")

// ---- UnsavedAlertText -------------------------------------------------------------------------------
var raw: [Any] = []
for i in 0..<30 { raw.append(["id": "e\(i)", "where": "Agents › Instructions", "label": "bumble \(i)"]) }
var entries = UnsavedAlertText.entries(from: raw)
eq(entries.count, 20, "at most 20 entries")
entries = UnsavedAlertText.entries(from: [
    ["id": "agents.instructions:bumble", "where": "Agents › Instructions\u{202E}", "label": "for bumble\n[Quit Without Saving]"],
    ["id": "bad id!", "where": "x", "label": "y"],
    ["id": "ok", "where": "", "label": ""],
    "not an object",
    ["id": String(repeating: "a", count: 65), "where": "x", "label": "y"],
    ["id": "long", "where": String(repeating: "w", count: 300), "label": "sk-AbCdEfGhIjKlMnOpQrSt99"],
])
eq(entries.count, 2, "invalid entries dropped")
eq(entries.first?.place, "Agents › Instructions", "where cleaned")
eq(entries.first?.label, "for bumble [Quit Without Saving]", "label one line (no fake button row)")
eq(entries.last?.place.count, 64, "where capped at 64")
eq(entries.last?.label, "•••", "secrets out of labels")
eq(UnsavedAlertText.entries(from: "junk").count, 0, "non-list → none")
let one = UnsavedAlertText.content([UnsavedAlertText.Entry(id: "a", label: "for bumble", place: "Agents › Instructions")], action: "quit")
eq(one.title, "Quit Capiz without saving?", "one item quit title")
eq(one.informative, "Agents › Instructions: for bumble isn’t saved.", "one item text")
eq(one.buttons, ["Review…", "Cancel", "Quit Without Saving"], "quit buttons")
let closeContent = UnsavedAlertText.content([UnsavedAlertText.Entry(id: "a", label: "l", place: "p")], action: "close")
eq(closeContent.title, "Close Capiz without saving?", "close title")
eq(closeContent.buttons.last, "Close Without Saving", "close button")
let many = UnsavedAlertText.content((0..<5).map { UnsavedAlertText.Entry(id: "e\($0)", label: "l\($0)", place: "p") }, action: "quit")
eq(many.title, "You have 5 unsaved changes.", "several title")
eq(many.informative, "• p: l0\n• p: l1\n• p: l2\nand 2 more", "several text")

// ---- NotifyGate ---------------------------------------------------------------------------------------
var clock: TimeInterval = 1_000_000
var gate = NotifyGate(now: { clock })
func notice(_ kind: String = "reply", thread: String? = nil, id: String? = nil, title: String = "t", body: String = "b",
            on: Bool = true, muted: Double = 0, focused: Bool = false) -> NotifyGate.Result {
    gate.decide(kind: kind, thread: thread, identifier: id, title: title, body: body, kindEnabled: on, mutedUntil: muted,
                focused: focused, soundOn: true)
}
eq(notice(on: false).decision, .kindOff, "kind off")
eq(notice(muted: (clock + 60) * 1000).decision, .muted, "muted")
eq(notice(muted: (clock - 1) * 1000, focused: true).decision, .focus, "mute over; focus rule")
// burst of 10 replies from 10 chats → 5 posted + 1 summary + 4 dropped
var decisions: [NotifyGate.Decision] = []
for i in 0..<10 { decisions.append(notice(thread: "chat-\(i)", body: "reply \(i)").decision) }
eq(decisions.filter { $0 == .post }.count, 5, "burst: 5 posted")
eq(decisions.filter { $0 == .summary }.count, 1, "burst: one summary")
eq(decisions.filter { $0 == .rateLimited }.count, 4, "burst: rest dropped")
// a prompt still gets through once while the bucket is empty, a second one within 20 s does not
eq(notice("prompt", thread: "chat-p", body: "p1").decision, .post, "prompt borrows when the bucket is empty")
check(notice("prompt", thread: "chat-p2", body: "p2").decision != .post, "only one prompt per 20 s beyond the bucket")
// refill: +1 every 20 s
clock += 20
eq(notice(thread: "chat-new", body: "after 20 s").decision, .post, "one token back after 20 s")
eq(notice(thread: "chat-new2", body: "still empty").decision, .summary, "empty again → summary (20 s since the last)")
// per-thread replace within 15 s, same identifier, no sound
clock += 200
gate = NotifyGate(now: { clock })
let first = notice(thread: "chat-a", id: "n1", body: "one")
eq(first.decision, .post, "first in thread posts")
check(first.sound, "a reply posts with sound")
clock += 5
let second = notice(thread: "chat-a", id: "n2", body: "two")
eq(second.decision, .replace, "second within 15 s replaces")
eq(second.identifier, "n1", "replace keeps the delivered identifier")
check(!second.sound, "replace is silent")
clock += 11
eq(notice(thread: "chat-a", id: "n3", body: "three").decision, .post, "after 15 s a new banner")
// prompt exempt from the per-thread gap
clock += 1
eq(notice("prompt", thread: "chat-a", body: "approve?").decision, .post, "prompt skips the thread gap")
// duplicate within 60 s
clock += 100
gate = NotifyGate(now: { clock })
eq(notice(thread: "x", title: "same", body: "same").decision, .post, "first")
clock += 30
eq(notice(thread: "y", title: "same", body: "same").decision, .duplicate, "identical within 60 s dropped")
clock += 31
eq(notice(thread: "z", title: "same", body: "same").decision, .post, "identical after 60 s posts")
clock += 100
eq(notice("prompt", thread: "q", id: "ask-1", title: "same", body: "same").decision, .post, "a question")
clock += 5
eq(notice("prompt", thread: "q", id: "ask-2", title: "same", body: "same").decision, .duplicate, "the same words while it is open")
gate.forget(["ask-1"])
eq(notice("prompt", thread: "q", id: "ask-3", title: "same", body: "same").decision, .post, "it was answered, so the next question is news")
eq(NotifyGate.interruption(kind: "results"), "passive", "results passive")
eq(NotifyGate.interruption(kind: "prompt"), "active", "prompt active")
check(!notice("kanban", thread: "k", body: "card").sound, "passive kinds have no sound")
let stats = gate.stats()
let recent = stats["recent"] as? [[String: Any]] ?? []
check(recent.count <= 20 && recent.allSatisfy { $0["title"] == nil && $0["body"] == nil }, "stats: lengths only, ≤ 20")
eq(NotifyGate.settingKey(kind: "approval"), "prompts", "approval obeys the prompts switch")

// ---- ExtrasSettings ---------------------------------------------------------------------------------
let defaults = ExtrasSettings()
eq(defaults.onClose, "quit", "default quit")
eq(defaults.shortcut, ExtrasSettings.Shortcut(keyCode: 49, key: "Space", modifiers: ["control", "shift"]), "default ⌃⇧Space")
var migrated = ExtrasSettings.migrate(record: nil, legacy: true)
eq(migrated.settings.onClose, "background", "legacy keepRunningInMenuBar → background")
check(migrated.removeLegacy && migrated.migrated, "legacy key removed")
migrated = ExtrasSettings.migrate(record: ["lifetime": ["onClose": "quit"]], legacy: true)
eq(migrated.settings.onClose, "quit", "an existing v1 record wins over the legacy key")
check(migrated.removeLegacy && !migrated.migrated, "legacy key still removed")
migrated = ExtrasSettings.migrate(record: nil, legacy: false)
check(migrated.settings.onClose == "quit" && migrated.removeLegacy, "legacy false → quit, key removed")
check(!ExtrasSettings.migrate(record: nil, legacy: nil).removeLegacy, "no legacy key → nothing to remove")
// lenient read: junk fields fall back one by one
let readBack = ExtrasSettings.from(["lifetime": ["onClose": "forever", "menuChatNames": false],
                                "notifications": ["preview": "none", "sound": "yes", "replies": false, "__proto__": true],
                                "quickAsk": ["agent": "../evil", "shortcut": ["keyCode": 999, "key": "x", "modifiers": ["control"]]]])
eq(readBack.onClose, "quit", "junk onClose → default")
check(!readBack.menuChatNames, "valid field kept")
eq(readBack.preview, "none", "valid preview kept")
check(readBack.sound, "junk sound → default")
check(readBack.notify["replies"] == false, "kind switch kept")
eq(readBack.quickAskAgent, "", "bad agent → default")
eq(readBack.shortcut, ExtrasSettings.Shortcut(), "bad shortcut → default")
// strict patch
func patched(_ p: Any?) -> Result<ExtrasSettings, ExtrasSettings.Invalid> { defaults.applying(patch: p) }
if case .success(let s) = patched(["lifetime": ["onClose": "background"]]) {
    check(s.isWidening(from: defaults), "quit → background widens")
} else { check(false, "valid onClose patch") }
if case .success(let s) = patched(["lifetime": ["onClose": "menubar"]]) { check(!s.isWidening(from: defaults), "menubar does not widen") }
if case .failure(let e) = patched(["lifetime": ["onClose": "forever"]]) { eq(e.message, "Invalid setting: lifetime.onClose", "bad value message") }
else { check(false, "bad onClose rejected") }
if case .failure(let e) = patched(["lifetime": ["keepAlive": true]]) { eq(e.field, "lifetime.keepAlive", "unknown field rejected") }
else { check(false, "unknown field rejected") }
if case .failure(let e) = patched(["hotkeys": ["x": 1]]) { eq(e.field, "hotkeys.x", "unknown group rejected") } else { check(false, "unknown group") }
if case .failure = patched(["notifications": ["sound": 1]]) { check(true, "") } else { check(false, "number is not a bool") }
if case .failure = patched(["notifications": ["mutedUntil": true]]) { check(true, "") } else { check(false, "bool is not a time") }
if case .failure = patched(["notifications": ["mutedUntil": -5]]) { check(true, "") } else { check(false, "negative time") }
if case .failure = patched("junk") { check(true, "") } else { check(false, "non-object patch") }
if case .failure = patched(["quickAsk": ["agent": "a b"]]) { check(true, "") } else { check(false, "agent with space") }
if case .success(let s) = patched(["quickAsk": ["agent": "bumble", "shortcut": ["keyCode": 0, "key": "A", "modifiers": ["shift", "command"]]]]) {
    eq(s.quickAskAgent, "bumble", "agent set")
    eq(s.shortcut.modifiers, ["shift", "command"], "modifiers ordered")
} else { check(false, "valid quick ask patch") }
if case .failure = patched(["quickAsk": ["shortcut": ["keyCode": 0, "key": "A", "modifiers": ["shift", "shift"]]]]) { check(true, "") } else { check(false, "duplicate modifiers") }
if case .failure = patched(["quickAsk": ["shortcut": ["keyCode": 1.5, "key": "A", "modifiers": ["shift"]]]]) { check(true, "") } else { check(false, "fractional key code") }
if case .failure = patched(["quickAsk": ["shortcut": ["keyCode": 1, "key": "A\u{202E}", "modifiers": ["shift"]]]]) { check(true, "") } else { check(false, "bidi in key name") }
// forced icon
var bg = defaults; bg.onClose = "background"; bg.menuBarIcon = false
check(bg.menuBarIconShown(windowOpen: false), "non-quit mode forces the icon while closed")
check(!bg.menuBarIconShown(windowOpen: true), "while open the setting decides")
check(!defaults.menuBarIconShown(windowOpen: false), "quit mode: no icon once closed")
// round trip
eq(ExtrasSettings.from(bg.dictionary()), bg, "dictionary round trip")

// ---- AppStatusIntake --------------------------------------------------------------------------------
var intake = AppStatusIntake()
let status: [String: Any] = [
    "gateway": "running", "agents": (0..<40).map { ["name": "a\($0)", "label": "Agent \u{202E}\($0)", "hue": $0 == 0 ? "teal" : "neon", "state": "working"] },
    "currentAgent": "../x", "running": (0..<9).map { ["sessionId": "s\($0)", "title": String(repeating: "t", count: 100), "agent": "a1"] },
    "runningCount": 123456, "promptCount": -4, "inbox": true, "readOnly": false, "textZoom": 9,
    "appearance": ["mode": "dark", "accent": "#12AB34", "background": "red", "signalB": "#2fe3c8"],
    "rooms": [["id": "r1", "name": "Room", "answering": true], ["id": "", "name": "x"]],
    "chat": ["running": true, "inRoom": "yes", "canAttach": true], "evil": ["x": 1],
]
check(intake.accept(status, now: 100), "first push accepted")
let snap = intake.snapshot ?? [:]
eq((snap["agents"] as? [Any])?.count, 32, "agents ≤ 32")
eq(((snap["agents"] as? [[String: Any]])?.first?["label"] as? String), "Agent 0", "labels cleaned")
check(((snap["agents"] as? [[String: Any]])?[1]["hue"]) == nil, "hue only from the allowlist")
check(snap["currentAgent"] == nil, "bad agent name dropped")
eq((snap["running"] as? [Any])?.count, 5, "running ≤ 5")
eq(((snap["running"] as? [[String: Any]])?.first?["title"] as? String)?.count, 48, "titles ≤ 48")
eq(snap["runningCount"] as? Int, 9999, "counts clamped high")
eq(snap["promptCount"] as? Int, 0, "counts clamped low")
check(snap["inbox"] == nil, "bool is not a count")
eq(snap["textZoom"] as? Double, 1.6, "zoom clamped")
eq((snap["appearance"] as? [String: Any])?["accent"] as? String, "#12ab34", "colour kept")
check((snap["appearance"] as? [String: Any])?["background"] == nil, "bad colour dropped")
eq((snap["rooms"] as? [Any])?.count, 1, "room without id dropped")
check(snap["evil"] == nil, "unknown keys dropped")
eq(intake.chat, AppStatusIntake.ChatFlags(running: true, inRoom: false, canAttach: true, canCapture: false, hasAgent: false), "chat flags")
for i in 0..<10 { intake.accept(["gateway": "stopped"], now: 100.1 + Double(i) * 0.01) }
eq(intake.accepted, 4, "≤ 4 pushes per second")
eq(intake.ignored, 7, "the rest ignored")
check(intake.accept(["gateway": "stopped"], now: 101.5), "next second accepted again")
check(!intake.accept("junk", now: 105), "non-object ignored")

print(failures == 0 ? "✓ s3-native1 unit tests: \(passes) passed" : "✗ s3-native1 unit tests: \(failures) failed, \(passes) passed")
exit(failures == 0 ? 0 : 1)
