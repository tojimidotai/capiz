import Foundation

// s3-native2 (Stage 3, N2): unit tests of the pure Swift files HotkeySpec, QuickAskModel, StatusMenuModel and the N2
// additions to ExtrasSettings (lone F13-F19, loosening changes). Invented values only.

var passed = 0
var failed = 0
func check(_ cond: Bool, _ label: String, line: Int = #line) {
    if cond { passed += 1 } else { failed += 1; print("  ✗ \(label) (line \(line))") }
}
func eq<T: Equatable>(_ a: T, _ b: T, _ label: String, line: Int = #line) {
    if a == b { passed += 1 } else { failed += 1; print("  ✗ \(label): got \(a), want \(b) (line \(line))") }
}
typealias S = ExtrasSettings.Shortcut
func sc(_ code: Int, _ mods: [String]) -> S { S(keyCode: code, key: HotkeySpec.keyName(keyCode: code) ?? "?", modifiers: mods) }

// MARK: - HotkeySpec

print("HotkeySpec")
eq(HotkeySpec.display(HotkeySpec.defaultShortcut), "⌃⇧Space", "default display")
eq(HotkeySpec.spoken(HotkeySpec.defaultShortcut), "Control-Shift-Space", "spoken")
eq(HotkeySpec.display(sc(40, ["command", "shift"])), "⇧⌘K", "macOS modifier order")
eq(HotkeySpec.display(sc(105, [])), "F13", "F13")
eq(HotkeySpec.display(sc(36, ["control", "option"])), "⌃⌥↩", "symbol for Return")
eq(HotkeySpec.display(sc(123, ["command", "control"])), "⌃⌘←", "arrow")
eq(HotkeySpec.carbonModifiers(HotkeySpec.defaultShortcut), 0x1200, "carbon ⌃⇧")
eq(HotkeySpec.carbonModifiers(sc(0, ["command", "option"])), 0x900, "carbon ⌥⌘")
eq(HotkeySpec.modifiers(fromMask: 0x1100), ["control", "command"], "carbon mask → names")
eq(HotkeySpec.modifiers(fromMask: (1 << 20) | (1 << 17)), ["shift", "command"], "NSEvent flags → names")
// F13-F19 lone keys allowed, other lone keys refused.
for code in [105, 107, 113, 106, 64, 79, 80] { check(HotkeySpec.check(sc(code, [])).ok, "lone F-key \(code) allowed") }
for code in [122, 111, 90, 49, 0, 53] { eq(HotkeySpec.check(sc(code, [])).code, "needs-modifier", "lone key \(code) refused") }
eq(HotkeySpec.check(sc(105, ["shift"])).code, "needs-modifier", "⇧F13 refused")
eq(HotkeySpec.check(sc(0, ["option"])).code, "needs-modifier", "⌥A types a character")
eq(HotkeySpec.check(sc(0, ["option", "shift"])).code, "needs-modifier", "⌥⇧A types a character")
eq(HotkeySpec.check(sc(0, ["shift"])).code, "needs-modifier", "⇧A")
// Reserved (macOS).
let reservedCases: [(Int, [String], String)] = [
    (12, ["command"], "⌘Q"), (13, ["command"], "⌘W"), (4, ["command"], "⌘H"), (46, ["command"], "⌘M"), (48, ["command"], "⌘Tab"),
    (50, ["command"], "⌘`"), (49, ["command"], "⌘Space"), (49, ["control"], "⌃Space"), (12, ["control", "command"], "⌃⌘Q"),
    (53, ["option", "command"], "⌥⌘Esc"), (20, ["shift", "command"], "⇧⌘3"), (21, ["shift", "command"], "⇧⌘4"),
    (23, ["shift", "command"], "⇧⌘5"), (22, ["shift", "command"], "⇧⌘6"), (49, ["control", "command"], "⌃⌘Space"),
    (49, ["option", "command"], "⌥⌘Space"),
]
for (code, mods, name) in reservedCases { eq(HotkeySpec.check(sc(code, mods)).code, "reserved", "\(name) refused") }
check(HotkeySpec.check(sc(12, ["command"])).refused?.contains("⌘Q") == true, "refusal names the key")
// Capiz's own keys.
let studioCases: [(Int, [String], String)] = [
    (45, ["command"], "⌘N"), (40, ["command"], "⌘K"), (37, ["command"], "⌘L"), (43, ["command"], "⌘,"), (18, ["command"], "⌘1"),
    (25, ["command"], "⌘9"), (33, ["command"], "⌘["), (15, ["command"], "⌘R"), (1, ["control", "command"], "⌃⌘S"),
    (15, ["shift", "command"], "⇧⌘R"), (29, ["command"], "⌘0"), (24, ["command"], "⌘="), (27, ["command"], "⌘-"),
    (38, ["command"], "⌘J"), (45, ["shift", "command"], "⇧⌘N"), (47, ["command"], "⌘."),
]
for (code, mods, name) in studioCases { eq(HotkeySpec.check(sc(code, mods)).code, "studio", "\(name) is Capiz's") }
eq(HotkeySpec.check(sc(17, ["command", "option"]), appShortcuts: [sc(17, ["option", "command"])]).code, "studio", "live menu key refused")
// Warnings.
eq(HotkeySpec.check(sc(0, ["control", "option"])).warning, HotkeySpec.voiceOverWarning, "⌃⌥ warns about VoiceOver")
eq(HotkeySpec.check(sc(0, ["control", "option", "command"])).warning, HotkeySpec.voiceOverWarning, "⌃⌥⌘ warns")
check(HotkeySpec.check(sc(0, ["control", "option"])).ok, "⌃⌥A allowed")
eq(HotkeySpec.check(sc(14, ["control", "command"]), systemShortcuts: [sc(14, ["command", "control"])]).warning, HotkeySpec.systemWarning, "system shortcut warns")
eq(HotkeySpec.check(HotkeySpec.defaultShortcut).warning, nil, "default: no warning")
check(HotkeySpec.check(HotkeySpec.defaultShortcut).ok, "default allowed")
check(HotkeySpec.check(sc(105, ["command"])).ok, "⌘F13 allowed")
// Normalisation.
eq(HotkeySpec.normalized(S(keyCode: 49, key: "evil", modifiers: ["shift", "control"]))?.key, "Space", "key name re-derived")
eq(HotkeySpec.normalized(S(keyCode: 49, key: "x", modifiers: ["shift", "control"]))?.modifiers, ["control", "shift"], "modifier order")
check(HotkeySpec.normalized(S(keyCode: 127, key: "x", modifiers: ["control"])) == nil, "unknown key code")
check(HotkeySpec.normalized(S(keyCode: 0, key: "A", modifiers: ["hyper"])) == nil, "unknown modifier")
eq(HotkeySpec.check(S(keyCode: 52, key: "?", modifiers: ["command"])).code, "unknown-key", "unknown key refused")
eq(HotkeySpec.effective(sc(12, ["command"])), HotkeySpec.defaultShortcut, "a refused stored key falls back to the default")
eq(HotkeySpec.effective(sc(0, ["control", "command"])).keyCode, 0, "an allowed stored key is kept")
// Menu keys → shortcuts.
eq(HotkeySpec.shortcut(menuKey: "n", command: true, shift: false, option: false, control: false), sc(45, ["command"]), "⌘N from the menu")
eq(HotkeySpec.shortcut(menuKey: "N", command: true, shift: false, option: false, control: false)?.modifiers, ["shift", "command"], "uppercase implies ⇧")
eq(HotkeySpec.shortcut(menuKey: ",", command: true, shift: false, option: false, control: false)?.keyCode, 43, "⌘,")
eq(HotkeySpec.shortcut(menuKey: "+", command: true, shift: false, option: false, control: false), sc(24, ["shift", "command"]), "⌘+ = ⇧⌘=")
check(HotkeySpec.shortcut(menuKey: "ab", command: true, shift: false, option: false, control: false) == nil, "two characters")
eq(HotkeySpec.conflictMessage(HotkeySpec.defaultShortcut), "Another app already uses ⌃⇧Space. Choose another shortcut.", "conflict copy")
// Round trip through ExtrasSettings.
let patchedLone = ExtrasSettings().applying(patch: ["quickAsk": ["shortcut": ["keyCode": 105, "key": "F13", "modifiers": [String]()]]])
if case .success(let s) = patchedLone { eq(s.shortcut, S(keyCode: 105, key: "F13", modifiers: []), "F13 with no modifier stored") } else { check(false, "F13 lone patch") }
if case .failure = ExtrasSettings().applying(patch: ["quickAsk": ["shortcut": ["keyCode": 0, "key": "A", "modifiers": [String]()]]]) { check(true, "") } else { check(false, "A with no modifier refused by the record") }
let stored = ExtrasSettings.from(["quickAsk": ["shortcut": ["keyCode": 0, "key": "A", "modifiers": ["control", "command"]]]])
eq(HotkeySpec.display(stored.shortcut), "⌃⌘A", "round trip display")

// MARK: - ExtrasSettings (N2 additions)

print("ExtrasSettings (N2)")
var base = ExtrasSettings()
var next = base
next.preview = "none"; check(!next.isLoosening(from: base), "short → none narrows")
base.preview = "none"; next = base; next.preview = "chat"; check(next.isLoosening(from: base), "none → chat loosens")
next.preview = "short"; check(next.isLoosening(from: base), "none → short loosens")
base = ExtrasSettings(); base.menuChatNames = false; next = base; next.menuChatNames = true; check(next.isLoosening(from: base), "chat names back on")
base = ExtrasSettings(); next = base; next.stripPhotoDetails = false; check(next.isLoosening(from: base), "photo details kept")
base = ExtrasSettings(); next = base; next.captureIncludeStudio = true; check(next.isLoosening(from: base), "Capiz windows in the picker")
base = ExtrasSettings(); base.quickAskEnabled = false; next = base; next.quickAskEnabled = true; check(next.isLoosening(from: base), "shortcut back on")
base = ExtrasSettings(); next = base; next.notify["replies"] = false; next.sound = false; next.onClose = "menubar"; check(!next.isLoosening(from: base), "narrowing / neutral")

// MARK: - QuickAskModel

print("QuickAskModel")
var clock: TimeInterval = 100
var m = QuickAskModel(idPrefix: "t")
m.agent = "bumble"
check(m.submit(now: clock, env: .init()) == nil, "empty draft: nothing sent")
eq(m.phase, .ready, "still ready")
m.setDraft("  What changed?  ")
guard case let .submit(id1, text1, agent1, session1)? = m.submit(now: clock, env: .init()) else { fatalError("submit") }
eq(text1, "What changed?", "trimmed text"); eq(agent1, "bumble", "agent"); check(session1 == nil, "new chat")
eq(m.phase, .sending, "sending"); eq(m.draft, "", "draft cleared"); check(m.running, "running")
check(!m.apply(.init(id: "qa-other-1", kind: "delta", text: "x"), now: clock), "unknown id ignored")
check(!m.apply(.init(id: id1, kind: "bogus"), now: clock), "unknown kind ignored")
check(m.apply(.init(id: id1, kind: "accepted", sessionId: "s-1"), now: clock + 1), "accepted")
eq(m.phase, .answering, "answering"); eq(m.sessionId, "s-1", "session")
m.apply(.init(id: id1, kind: "delta", text: "Two routines\u{202E} ran"), now: clock + 2)
eq(m.answer, "Two routines ran", "bidi removed")
m.apply(.init(id: id1, kind: "delta", text: "\nline\u{0007} two"), now: clock + 3)
eq(m.answer, "Two routines ran\nline two", "line breaks kept, controls removed")
m.apply(.init(id: id1, kind: "done", title: "Routines\u{200B} today"), now: clock + 4)
eq(m.phase, .done, "done"); eq(m.title, "Routines today", "title cleaned"); check(!m.running, "settled")
let opened = m.openInStudio()
eq(opened, [.release(id: id1), .open(sessionId: "s-1", agent: "bumble", id: id1)], "open: release then open-session")
check(!m.apply(.init(id: id1, kind: "delta", text: "late"), now: clock + 5), "after release: ignored")

// Caps: 4 KB per event, 64 KB total.
m = QuickAskModel(idPrefix: "c"); m.agent = "desk"; m.setDraft("q")
guard case let .submit(id2, _, _, _)? = m.submit(now: clock, env: .init()) else { fatalError("submit2") }
m.apply(.init(id: id2, kind: "delta", text: String(repeating: "a", count: 10_000)), now: clock)
eq(m.answerBytes, 4096, "4 KB per event")
for _ in 0..<20 { m.apply(.init(id: id2, kind: "delta", text: String(repeating: "é", count: 3000)), now: clock) }
eq(m.answerBytes <= 65_536, true, "≤ 64 KB total"); check(m.truncated, "truncated flag")
let before = m.answerBytes
m.apply(.init(id: id2, kind: "delta", text: "more"), now: clock)
eq(m.answerBytes, before, "nothing after the cap")
eq(QuickAskModel.prefixBytes("aé", 2), "a", "byte cap on a character boundary")

// Silence timeout (20 s) with an injected clock.
m = QuickAskModel(idPrefix: "s"); m.agent = "desk"; m.setDraft("q")
guard case let .submit(id3, _, _, _)? = m.submit(now: 0, env: .init()) else { fatalError("submit3") }
m.tick(now: 19.9); eq(m.phase, .sending, "19.9 s: still sending")
m.tick(now: 20); eq(m.phase, .lost, "20 s: lost")
check(!m.running, "lost run no longer counted")
eq(m.closed(), .release(id: id3), "closing releases the lost run")

// Needs you, stop, error codes.
m = QuickAskModel(idPrefix: "n"); m.agent = "bumble"; m.setDraft("clean up")
guard case let .submit(id4, _, _, _)? = m.submit(now: 0, env: .init()) else { fatalError("submit4") }
m.apply(.init(id: id4, kind: "needs-you", what: "approval"), now: 1)
eq(m.phase, .needsYou, "needs you"); eq(m.what, "approval", "approval")
eq(QuickAskModel.statusLine(.needsYou, agent: "bumble", what: "approval"), "bumble needs your OK to run a command.", "approval copy")
eq(QuickAskModel.statusLine(.needsYou, agent: "bumble", what: "clarify"), "bumble has a question for you.", "clarify copy")
eq(m.stop(), .stop(id: id4), "stop the active run"); check(m.stopping, "stopping")
m.apply(.init(id: id4, kind: "error", code: "stopped"), now: 2)
eq(m.phase, .done, "stopped → done")
for (code, phase) in [("agent_unavailable", QuickAskModel.Phase.unavailable), ("readonly", .readOnly), ("not_running", .notRunning), ("boom", .error)] {
    var e = QuickAskModel(idPrefix: "e"); e.setDraft("q")
    guard case let .submit(eid, _, _, _)? = e.submit(now: 0, env: .init()) else { fatalError("e") }
    e.apply(.init(id: eid, kind: "error", code: code), now: 1)
    eq(e.phase, phase, "error \(code)")
}

// Refusals before any command.
m = QuickAskModel(idPrefix: "r"); m.setDraft("q")
check(m.submit(now: 0, env: .init(gateway: "running", readOnly: true)) == nil, "read-only: no command"); eq(m.phase, .readOnly, "read-only phase")
m = QuickAskModel(idPrefix: "r2"); m.setDraft("keep me")
check(m.submit(now: 0, env: .init(gateway: "stopped")) == nil, "not running: no command"); eq(m.phase, .notRunning, "not running")
eq(m.question, "keep me", "question kept")
m = QuickAskModel(idPrefix: "r3"); m.setDraft("q")
check(m.submit(now: 0, env: .init(agentAvailable: false)) == nil, "agent unavailable: no command"); eq(m.phase, .unavailable, "unavailable")

// Two runs at most; New keeps a running run going; its later settle is released.
m = QuickAskModel(idPrefix: "b"); m.setDraft("one")
guard case let .submit(b1, _, _, _)? = m.submit(now: 0, env: .init()) else { fatalError("b1") }
eq(m.newQuestion(), [], "New while running: no release (it keeps going)")
m.setDraft("two")
guard case let .submit(b2, _, _, _)? = m.submit(now: 1, env: .init()) else { fatalError("b2") }
check(b1 != b2, "fresh id")
_ = m.newQuestion(); m.setDraft("three")
check(m.submit(now: 2, env: .init()) == nil, "third refused"); eq(m.phase, .busy, "busy")
eq(QuickAskModel.statusLine(.busy, agent: "x"), "Two quick asks are already running.", "busy copy")
check(m.apply(.init(id: b1, kind: "done"), now: 3), "background run event accepted")
eq(m.releaseBackground(b1), .release(id: b1), "background settle released")
check(!m.apply(.init(id: b1, kind: "delta", text: "x"), now: 4), "released background ignored")
eq(m.releaseBackground("qa-zzz-1"), nil, "foreign id never released")

// Follow up continues the session.
m = QuickAskModel(idPrefix: "f"); m.setDraft("first")
guard case let .submit(f1, _, _, _)? = m.submit(now: 0, env: .init()) else { fatalError("f1") }
m.apply(.init(id: f1, kind: "accepted", sessionId: "sess-9"), now: 1)
m.apply(.init(id: f1, kind: "done"), now: 2)
m.setDraft("second")
guard case let .submit(_, _, _, fs)? = m.submit(now: 3, env: .init(), followUp: true) else { fatalError("f2") }
eq(fs, "sess-9", "follow up keeps the session")

// Prefill (quickask.open): an unsent draft, cleaned and capped.
m = QuickAskModel(idPrefix: "p")
m.prefill("Hi\u{202E} there\u{E0041}\n" + String(repeating: "x", count: 7000))
check(m.draft.count <= 6000, "draft ≤ 6000"); check(m.draft.hasPrefix("Hi there\n"), "draft cleaned"); eq(m.phase, .ready, "nothing sent")

// Render throttle ≤ 10/s.
m = QuickAskModel(idPrefix: "z")
check(m.renderDue(now: 10), "first render"); check(!m.renderDue(now: 10.05), "throttled within 100 ms"); check(m.renderDue(now: 10.1), "after 100 ms")
// Waking (menu bar mode).
m = QuickAskModel(idPrefix: "w"); m.setDraft("q"); _ = m.submit(now: 0, env: .init()); m.waking()
eq(m.phase, .waking, "waking"); eq(QuickAskModel.statusLine(.waking, agent: "a"), "Capiz is starting…", "waking copy")
m.awake(now: 1); eq(m.phase, .sending, "awake → sending")
m.failed(code: "no_runner", now: 2); eq(m.phase, .error, "no runner → error"); check(m.activeId == nil, "failed clears the run")

// MARK: - StatusMenuModel

print("StatusMenuModel")
let snapshot: [String: Any] = [
    "gateway": "running",
    "agents": [["name": "default", "label": "Desk", "hue": "teal", "state": "idle"], ["name": "bumble", "label": "Bumble", "state": "waiting"],
               ["name": "juniper", "label": "Juniper", "state": "working"], ["name": "atlas", "label": "Atlas", "state": "unavailable"]],
    "currentAgent": "default",
    "running": [["sessionId": "r1", "title": "Compare three note-taking methods", "agent": "bumble"]],
    "runningCount": 1, "routinesRunning": 1,
    "prompts": [["sessionId": "p1", "title": "Clean up my Downloads folder", "agent": "bumble", "kind": "approval"]], "promptCount": 1,
    "inbox": 3, "readOnly": false,
    "rooms": [["id": "room-1", "name": "Launch room", "answering": true], ["id": "room-2", "name": "Weekend trip", "answering": false]],
]
var opts = StatusMenuModel.Options()
opts.hotkeyDisplay = "⌃⇧Space"; opts.nowMs = 1_000_000
var menu = StatusMenuModel.build(snapshot: snapshot, options: opts)
let ids = menu.items.map(\.id)
check(menu.items[0].title.hasPrefix("● Hermes is running · Desk, Bumble, Juniper +1"), "header with agents: \(menu.items[0].title)")
check(!menu.items[0].enabled, "header disabled")
check(ids.contains("ask") && ids.contains("new-chat"), "ask + new chat")
eq(menu.item("ask")?.key, "⌃⇧Space", "ask shows the shortcut")
check(ids.contains("section-needs-you") && ids.contains("open-session:p1"), "needs you section")
check(menu.item("open-session:p1")?.title == "● Bumble · Clean up my Downloads folder", "prompt line")
check(ids.contains("section-running") && ids.contains("open-session:r1"), "running section")
eq(menu.item("open-session:r1")?.title, "Compare three note-taking methods · Bumble", "running line")
eq(menu.item("open-page:routines")?.title, "1 routine running", "routines line")
eq(menu.item("open-page:inbox")?.title, "Inbox · 3 new", "inbox line")
eq(menu.item("direct-chats")?.children.count, 4, "direct chats submenu")
eq(menu.item("open-direct:bumble")?.title, "Bumble · waiting for you", "state word")
eq(menu.item("open-direct:juniper")?.title, "Juniper · working", "working word")
eq(menu.item("open-direct:atlas")?.enabled, false, "unavailable agent disabled")
eq(menu.item("open-room:room-1")?.title, "Launch room · answering", "room answering")
eq(menu.item("pause:resume")?.enabled, false, "resume disabled when not muted")
check(ids.suffix(4) == ["open-window", "settings", "quit", "quit-note"], "tail items")
eq(menu.icon, .needsYou, "needs-you icon"); eq(menu.tooltip, "Capiz, 1 needs you, 1 reply running, 1 routine running", "tooltip")
check(!ids.contains("readonly-note") && !ids.contains("resting-note"), "no read-only or resting lines")
// Chat names off: counts only.
opts.chatNames = false
menu = StatusMenuModel.build(snapshot: snapshot, options: opts)
check(menu.item("open-session:p1") == nil && menu.item("open-session:r1") == nil, "no chat names")
eq(menu.item("count-prompts")?.title, "1 chat needs you", "prompt count"); eq(menu.item("count-running")?.title, "1 reply running", "running count")
eq(menu.item("count-agents")?.title, "4 agents", "agent count"); eq(menu.item("count-rooms")?.title, "2 rooms", "room count")
check(menu.item("direct-chats") == nil && menu.item("rooms") == nil, "no submenus")
check(!menu.items.contains(where: { $0.title.contains("Downloads") || $0.title.contains("Launch") }), "no names anywhere")
opts.chatNames = true
// Caps: 5 chats, 8 submenu entries, titles cleaned.
var big = snapshot
big["prompts"] = (1...9).map { ["sessionId": "p\($0)", "title": "Title \($0)\u{202E}", "agent": "bumble"] }
big["promptCount"] = 9
big["agents"] = (1...12).map { ["name": "a\($0)", "label": "Agent \($0)", "state": "idle"] }
big["rooms"] = (1...12).map { ["id": "room\($0)", "name": "Room \($0)"] }
menu = StatusMenuModel.build(snapshot: big, options: opts)
eq(menu.items.filter { $0.id.hasPrefix("open-session:p") }.count, 5, "≤ 5 prompts")
eq(menu.item("more-prompts")?.title, "4 more", "more line")
eq(menu.item("direct-chats")?.children.count, 8, "≤ 8 direct chats"); eq(menu.item("rooms")?.children.count, 8, "≤ 8 rooms")
check(!menu.items.contains(where: { $0.title.unicodeScalars.contains { $0.value == 0x202E } }), "bidi cleaned in titles")
var long = snapshot
long["prompts"] = [["sessionId": "p1", "title": String(repeating: "W", count: 300), "agent": "bumble"]]
menu = StatusMenuModel.build(snapshot: long, options: opts)
check((menu.item("open-session:p1")?.title.count ?? 999) <= 70, "long title capped")
// Shelf off (no agent states): no Direct chats submenu.
var noShelf = snapshot
noShelf["agents"] = [["name": "default", "label": "Desk"]]
menu = StatusMenuModel.build(snapshot: noShelf, options: opts)
check(menu.item("direct-chats") == nil, "no shelf → no Direct chats")
// Read-only line; Start Hermes when stopped (not under read-only).
opts.readOnly = true
menu = StatusMenuModel.build(snapshot: snapshot, options: opts)
eq(menu.items[1].id, "readonly-note", "read-only line under the header"); eq(menu.items[1].title, "Read-only test", "read-only copy")
var stopped = snapshot; stopped["gateway"] = "stopped"
menu = StatusMenuModel.build(snapshot: stopped, options: opts)
check(menu.item("start-hermes") == nil, "no Start Hermes under read-only")
opts.readOnly = false
menu = StatusMenuModel.build(snapshot: stopped, options: opts)
check(menu.item("start-hermes") != nil, "Start Hermes when stopped"); eq(menu.icon, .notRunning, "not-running icon")
eq(menu.tooltip, "Capiz, Hermes isn’t running", "not running tooltip")
// Resting variant (menu bar mode).
opts.studioOpen = false; opts.restingGateway = nil
menu = StatusMenuModel.build(snapshot: snapshot, options: opts)
eq(menu.items[0].title, "◌ Checking Hermes…", "checking header")
opts.restingGateway = "running"
menu = StatusMenuModel.build(snapshot: snapshot, options: opts)
eq(menu.items.map(\.id), ["header", "checked-note", "sep-1", "ask", "new-chat", "sep-2", "resting-note", "sep-4", "open-window", "settings", "quit", "quit-note"], "resting items")
eq(menu.items[0].title, "● Hermes is running", "resting header without agent names")
check(menu.item("open-session:p1") == nil && menu.item("direct-chats") == nil, "resting: no sections or submenus")
eq(menu.tooltip, "Capiz, resting", "resting tooltip")
opts.restingGateway = "stopped"
menu = StatusMenuModel.build(snapshot: nil, options: opts)
check(menu.item("start-hermes") != nil, "resting + stopped: Start Hermes"); eq(menu.icon, .notRunning, "resting not running icon")
opts.studioOpen = true
// Muted: Resume enabled, title says paused.
opts.mutedUntil = 2_000_000
menu = StatusMenuModel.build(snapshot: snapshot, options: opts)
eq(menu.item("pause")?.title, "Notifications paused", "paused title"); eq(menu.item("pause:resume")?.enabled, true, "resume enabled")
opts.mutedUntil = 0
// Working icon from a quick ask; empty snapshot.
opts.quickAskRunning = true
menu = StatusMenuModel.build(snapshot: ["gateway": "running"], options: opts)
eq(menu.icon, .working, "quick ask running → working")
opts.quickAskRunning = false
menu = StatusMenuModel.build(snapshot: nil, options: opts)
check(menu.items[0].title.hasPrefix("◌"), "no snapshot: unknown header"); eq(menu.icon, .ready, "ready icon")
// Lookup and ids.
var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "UTC")!
let t0 = 1_766_400_000_000.0   // 2025-12-22 10:40 UTC
eq(StatusMenuModel.tomorrowMorning(nowMs: t0, calendar: cal), 1_766_476_800_000, "until tomorrow 08:00")

print(failed == 0 ? "✓ s3-native2 swift unit tests: \(passed) passed" : "✗ s3-native2 swift unit tests: \(failed) failed, \(passed) passed")
exit(failed == 0 ? 0 : 1)
