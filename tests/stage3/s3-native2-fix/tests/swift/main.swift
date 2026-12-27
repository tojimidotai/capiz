import Foundation

// s3-native2-fix (Stage 3, N2 fix pass): unit tests for N2S-1 (the quick-ask chat stays with the agent that answered)
// and N2S-2 (page script can't pick the global shortcut). Invented values only.
// Built with -DSHOW_BEFORE, only the cases that need no new API run (to show the old code fails them).

var passed = 0
var failed = 0
func check(_ cond: Bool, _ label: String, line: Int = #line) {
    if cond { passed += 1 } else { failed += 1; print("  ✗ \(label) (line \(line))") }
}
func eq<T: Equatable>(_ a: T, _ b: T, _ label: String, line: Int = #line) {
    if a == b { passed += 1 } else { failed += 1; print("  ✗ \(label): got \(a), want \(b) (line \(line))") }
}
typealias S = ExtrasSettings.Shortcut

/// Desk answers one quick ask: (model, run id), the chat is "s-desk".
func deskAnswered(_ prefix: String) -> (QuickAskModel, String) {
    var m = QuickAskModel(idPrefix: prefix)
    m.agent = "desk"; m.setDraft("What ran today?")
    guard case let .submit(id, _, agent, session)? = m.submit(now: 0, env: .init()) else { fatalError("submit") }
    precondition(agent == "desk" && session == nil)
    m.apply(.init(id: id, kind: "accepted", sessionId: "s-desk"), now: 1)
    m.apply(.init(id: id, kind: "done", title: "Routines"), now: 2)
    precondition(m.phase == .done && m.sessionId == "s-desk")
    return (m, id)
}

// MARK: - N2S-1 (old API only: another agent set on the model after Desk's answer, e.g. a page-chosen agent)

print("N2S-1: follow-up / open keep the answering agent")
do {
    var (m, _) = deskAnswered("a")
    m.agent = "bumble"
    m.setDraft("And tomorrow?")
    guard case let .submit(_, _, agent, session)? = m.submit(now: 3, env: .init(), followUp: true) else { fatalError("f") }
    eq(agent, "bumble", "the new question goes to the agent now picked")
    check(session == nil, "…but never with Desk's chat id (got \(session ?? "nil"))")
}
do {
    var (m, id) = deskAnswered("b")
    m.agent = "bumble"
    eq(m.openInStudio(), [.release(id: id), .open(sessionId: "s-desk", agent: "desk", id: id)],
       "⌘O after another pick opens Desk's chat as Desk's")
}
do {
    // Control: the same agent's follow-up continues the chat, and ⌘O opens it as that agent's.
    var (m, _) = deskAnswered("c")
    m.setDraft("And tomorrow?")
    guard case let .submit(f, _, agent, session)? = m.submit(now: 3, env: .init(), followUp: true) else { fatalError("f") }
    eq(agent, "desk", "same agent"); eq(session, "s-desk", "follow up keeps the chat")
    m.apply(.init(id: f, kind: "done"), now: 4)
    eq(m.openInStudio(), [.release(id: f), .open(sessionId: "s-desk", agent: "desk", id: f)], "open as Desk")
}

#if !SHOW_BEFORE
print("N2S-1: picking another agent after an answer starts a new question")
do {
    var (m, id) = deskAnswered("d")
    eq(m.sessionAgent, "desk", "the chat's agent is stored with it")
    m.setDraft("typed before the switch")
    let out = m.pick(agent: "bumble")
    eq(out, [.release(id: id)], "the settled run is released")
    eq(m.agent, "bumble", "Bumble picked"); eq(m.phase, .ready, "a new question")
    check(m.sessionId == nil && m.sessionAgent == nil, "Desk's chat is no longer continued")
    eq(m.draft, "typed before the switch", "the typed text is kept")
    eq(m.openInStudio(), [], "⌘O has nothing to open (no mismatched pair)")
    guard case let .submit(_, _, agent, session)? = m.submit(now: 3, env: .init(), followUp: true) else { fatalError("f") }
    eq(agent, "bumble", "asks Bumble"); check(session == nil, "as a new chat")
    eq(m.sessionAgent, "bumble", "the new run's chat belongs to Bumble")
}
do {
    var (m, _) = deskAnswered("e")
    eq(m.pick(agent: "desk"), [], "picking the same agent changes nothing")
    eq(m.sessionId, "s-desk", "chat kept"); eq(m.phase, .done, "answer kept")
}
do {
    var m = QuickAskModel(idPrefix: "g")
    m.agent = "desk"; m.setDraft("q")
    _ = m.submit(now: 0, env: .init())
    check(m.pick(agent: "bumble") == nil, "no switch while a run is answering")
    eq(m.agent, "desk", "agent unchanged while running")
}
do {
    var m = QuickAskModel(idPrefix: "h")
    m.agent = "desk"
    eq(m.pick(agent: "bumble"), [], "ready, no chat: just the pick")
    eq(m.agent, "bumble", "picked")
}
do {
    var (m, _) = deskAnswered("i")
    _ = m.newQuestion()
    check(m.sessionAgent == nil, "New clears the chat's agent")
}
do {
    // An error run (no chat id yet) still releases nothing and the next question goes to the new agent.
    var m = QuickAskModel(idPrefix: "j")
    m.agent = "desk"; m.setDraft("q")
    guard case let .submit(id, _, _, _)? = m.submit(now: 0, env: .init()) else { fatalError("s") }
    m.apply(.init(id: id, kind: "error", code: "boom"), now: 1)
    let out = m.pick(agent: "bumble")
    eq(out, [.release(id: id)], "settled error run released on switch")
    eq(m.phase, .ready, "ready for Bumble")
}
#endif

// MARK: - N2S-2

print("N2S-2: the quick-ask shortcut from page script")
let defaultSC = S()
let ctrlC = S(keyCode: 8, key: "C", modifiers: ["control"])
let cmdT = S(keyCode: 17, key: "T", modifiers: ["command"])
let cmdE = S(keyCode: 14, key: "E", modifiers: ["command"])
let f15 = S(keyCode: 113, key: "F15", modifiers: [])
do {
    // What the old extras.set checked: only HotkeySpec (and the loosening rule). ⌃C, ⌘T, ⌘E pass both.
    let old = ExtrasSettings()
    for (name, s) in [("⌃C", ctrlC), ("⌘T", cmdT), ("⌘E", cmdE)] {
        guard case let .success(next) = old.applying(patch: ["quickAsk": ["shortcut": ["keyCode": s.keyCode, "key": s.key, "modifiers": s.modifiers]]]) else {
            check(false, "\(name) parses"); continue
        }
        let normal = HotkeySpec.normalized(next.shortcut)
        let hotkeyOK = normal.map { HotkeySpec.check($0).ok } ?? false
        #if SHOW_BEFORE
        check(!hotkeyOK || next.isLoosening(from: old), "\(name) from page script with no click is stopped by the old gates")
        #else
        check(hotkeyOK && !next.isLoosening(from: old), "\(name) passes HotkeySpec (so the new rule is what stops it)")
        eq(ExtrasSettings.pageShortcutChange(from: old.shortcut, to: next.shortcut, clicked: false), .refused, "\(name) without a click refused")
        eq(ExtrasSettings.pageShortcutChange(from: old.shortcut, to: next.shortcut, clicked: true), .refused, "\(name) even after a click: only the recorder picks a key")
        #endif
    }
}
#if !SHOW_BEFORE
eq(ExtrasSettings.pageShortcutChange(from: defaultSC, to: f15, clicked: true), .refused, "lone F15 from the page refused")
eq(ExtrasSettings.pageShortcutChange(from: f15, to: f15, clicked: false), .unchanged, "the recorded key echoed back: no change")
eq(ExtrasSettings.pageShortcutChange(from: defaultSC, to: S(keyCode: 49, key: "space", modifiers: ["shift", "control"]), clicked: false), .unchanged,
   "same key, other spelling/order: no change")
eq(ExtrasSettings.pageShortcutChange(from: f15, to: defaultSC, clicked: true), .allowed, "Reset (default) after a click")
eq(ExtrasSettings.pageShortcutChange(from: f15, to: defaultSC, clicked: false), .needsClick, "Reset without a click: declined")
eq(ExtrasSettings.pageShortcutChange(from: cmdT, to: S(keyCode: 49, key: "Space", modifiers: ["control", "shift", "command"]), clicked: true), .refused,
   "default key with an extra modifier is not Reset")
#endif

print(failed == 0 ? "✓ s3-native2-fix swift unit tests: \(passed) passed" : "✗ s3-native2-fix swift unit tests: \(failed) failed, \(passed) passed")
exit(failed == 0 ? 0 : 1)
