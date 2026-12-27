import Foundation

/// Capiz (Stage 3, N2; EXTRAS §E2.2-E2.10, DESIGN-3 §9.2): the quick-ask panel's state machine. Events in
/// (typing, submit, the page runner's `quickask.event`, the clock), state out. Native code owns it, so a buggy or
/// compromised page can only feed bounded events for the run it was asked to start:
///
/// - ids are made here (`submit`); an event for any other id, or for a released id, is ignored;
/// - at most 4 KB of text per event and 64 KB per answer are kept ("The rest is in Capiz.");
/// - text is cleaned line by line (`DisplayText.strippingInvisibles`: control, direction and invisible characters);
/// - nothing is ever sent without an explicit submit; approvals and questions are never answered here;
/// - 20 s without an event while sending or answering → "lost" (the chat is stored by Hermes);
/// - at most two runs at once; a third submit is refused.
///
/// Pure (Foundation + DisplayText): unit-tested in `tests/stage3/s3-native2/tests/swift` with an injected clock.
struct QuickAskModel {
    enum Phase: String {
        case ready, sending, answering, done
        case needsYou = "needs-you"
        case notRunning = "not-running"
        case waking, readOnly = "read-only", error, lost, busy, unavailable
    }

    enum Command: Equatable {
        case submit(id: String, text: String, agent: String, sessionId: String?)
        case stop(id: String)
        case release(id: String)
        case open(sessionId: String, agent: String, id: String?)
    }

    static let draftCap = 6000
    static let eventTextCap = 4096
    static let answerCap = 65_536
    static let silenceTimeout: TimeInterval = 20
    static let maxRuns = 2
    static let renderInterval: TimeInterval = 0.1
    static let titleCap = 80
    static let messageCap = 200

    private(set) var phase: Phase = .ready
    private(set) var draft = ""
    var agent = "default"
    private(set) var question = ""
    private(set) var answer = ""
    private(set) var answerBytes = 0
    private(set) var truncated = false
    private(set) var title = ""
    private(set) var sessionId: String?
    /// The agent the chat (`sessionId`) belongs to: the agent its run was sent to. Follow-ups and Open in Capiz
    /// pair the chat with this agent only, never with a later pick (N2 fix, N2S-1).
    private(set) var sessionAgent: String?
    private(set) var activeId: String?
    private(set) var what = ""          // needs-you: approval | clarify
    private(set) var errorCode = ""
    private(set) var stopping = false
    private(set) var runs: [String: TimeInterval] = [:]   // id → last event time (not settled yet)
    private(set) var released: [String] = []
    private(set) var lastEventAt: TimeInterval = 0
    private(set) var ignoredEvents = 0
    private(set) var lastRenderAt: TimeInterval = -1
    private var counter = 0
    private var idPrefix: String

    init(idPrefix: String = UUID().uuidString.lowercased()) { self.idPrefix = String(idPrefix.prefix(36)) }

    // MARK: - Typing

    mutating func setDraft(_ text: String) {
        draft = String(text.prefix(Self.draftCap))
        if [.error, .lost, .busy, .unavailable, .readOnly].contains(phase), activeId == nil { phase = .ready }
    }

    /// `quickask.open {text}` from the page: an unsent draft only, cleaned, at most 6000 characters.
    mutating func prefill(_ text: String) {
        setDraft(Self.cleanMultiline(text))
    }

    // MARK: - Submit

    struct Environment {
        var gateway: String = "running"     // app.status.gateway (or the native check)
        var readOnly = false
        var agentAvailable = true
    }

    /// ↩ in the panel. Returns the command to send (nil when refused: the phase says why).
    mutating func submit(now: TimeInterval, env: Environment, followUp: Bool = false) -> Command? {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if env.readOnly { phase = .readOnly; return nil }
        if env.gateway == "stopped" { phase = .notRunning; question = text; return nil }
        if !env.agentAvailable { phase = .unavailable; return nil }
        prune(now: now)
        if runs.count >= Self.maxRuns { phase = .busy; return nil }
        counter += 1
        let id = "qa-\(idPrefix)-\(counter)"
        // N2S-1: a chat is continued only with its own agent; with any other agent this is a new chat.
        let continuing = followUp && sessionAgent == agent ? sessionId : nil
        activeId = id
        runs[id] = now
        lastEventAt = now
        question = String(text.prefix(Self.draftCap))
        draft = ""
        answer = ""; answerBytes = 0; truncated = false; title = ""; what = ""; errorCode = ""; stopping = false
        if continuing == nil { sessionId = nil }
        sessionAgent = agent
        phase = .sending
        return .submit(id: id, text: question, agent: agent, sessionId: continuing)
    }

    /// Capiz is starting the page first (menu bar mode): "Capiz is starting…".
    mutating func waking() { if phase == .sending { phase = .waking } }
    mutating func awake(now: TimeInterval) { if phase == .waking { phase = .sending; lastEventAt = now } }

    /// The page could not take the question (no runner, page failed to start): an error with that code.
    mutating func failed(code: String, now: TimeInterval) {
        guard let id = activeId else { return }
        runs[id] = nil
        activeId = nil
        errorCode = String(code.prefix(40))
        phase = code == "not_running" ? .notRunning : .error
        lastEventAt = now
    }

    // MARK: - Events from the page runner (`quickask.event`)

    struct Event {
        var id: String
        var kind: String
        var sessionId: String?
        var agent: String?
        var text: String?
        var title: String?
        var what: String?
        var code: String?
    }

    static let eventKinds: Set<String> = ["accepted", "delta", "done", "needs-you", "error"]

    /// Applies one event. false = ignored (unknown or released id, unknown kind).
    @discardableResult
    mutating func apply(_ event: Event, now: TimeInterval) -> Bool {
        guard Self.eventKinds.contains(event.kind), !released.contains(event.id), runs[event.id] != nil || event.id == activeId else {
            ignoredEvents += 1
            return false
        }
        let settles = event.kind == "done" || event.kind == "error"
        guard event.id == activeId else {
            // A run the panel moved on from (New while it was answering): it keeps running as a normal chat.
            if settles { runs[event.id] = nil } else { runs[event.id] = now }
            return true
        }
        runs[event.id] = settles ? nil : now
        lastEventAt = now
        switch event.kind {
        case "accepted":
            if let session = event.sessionId, !session.isEmpty { sessionId = String(session.prefix(200)) }
            if [.sending, .waking].contains(phase) { phase = .answering }
        case "delta":
            if let session = event.sessionId, sessionId == nil, !session.isEmpty { sessionId = String(session.prefix(200)) }
            appendAnswer(event.text ?? "")
            if phase != .needsYou { phase = .answering }
        case "needs-you":
            what = event.what == "clarify" ? "clarify" : "approval"
            phase = .needsYou
        case "done":
            if let text = event.text, answer.isEmpty { appendAnswer(text) }
            if let t = event.title { title = NotifyText.clean(t, max: Self.titleCap) }
            if let session = event.sessionId, !session.isEmpty { sessionId = String(session.prefix(200)) }
            phase = .done
            activeIdSettled()
        case "error":
            let code = String((event.code ?? "error").prefix(40))
            errorCode = code
            switch code {
            case "agent_unavailable": phase = .unavailable
            case "readonly": phase = .readOnly
            case "not_running", "gateway_down": phase = .notRunning
            case "stopped": phase = .done
            default: phase = .error
            }
            activeIdSettled()
        default: break
        }
        return true
    }

    private mutating func activeIdSettled() { stopping = false }

    private mutating func appendAnswer(_ raw: String) {
        guard !truncated else { return }
        var piece = Self.cleanMultiline(Self.prefixBytes(raw, Self.eventTextCap))
        let room = Self.answerCap - answerBytes
        if piece.utf8.count > room {
            piece = Self.prefixBytes(piece, room)
            truncated = true
        }
        answer += piece
        answerBytes += piece.utf8.count
    }

    // MARK: - Actions

    /// ⌘1-9 / ⌃Tab / the token menu. nil = refused (a run is answering). Picking another agent after an answer (or an
    /// error) starts a new question: that agent can't continue this chat (N2S-1). The settled run is released; the
    /// typed draft is kept.
    mutating func pick(agent name: String) -> [Command]? {
        guard !running else { return nil }
        guard name != agent else { return [] }
        agent = name
        guard sessionId != nil || activeId != nil else { return [] }
        let kept = draft
        let out = newQuestion()
        draft = kept
        return out
    }

    /// ⌘. / Stop: asks the runner to interrupt the active run (the run settles with done or error).
    mutating func stop() -> Command? {
        guard let id = activeId, runs[id] != nil else { return nil }
        stopping = true
        return .stop(id: id)
    }

    /// ⌘N / New: a fresh question. A settled run is released; a running one keeps going as a normal chat.
    mutating func newQuestion() -> [Command] {
        var out: [Command] = []
        if let id = activeId {
            if runs[id] == nil { out.append(release(id)) }
        }
        activeId = nil
        phase = .ready
        question = ""; answer = ""; answerBytes = 0; truncated = false; title = ""; what = ""; errorCode = ""; stopping = false
        sessionId = nil
        sessionAgent = nil
        return out
    }

    /// ⌘O / Open in Capiz / Review in Capiz: the runner detaches, then the window opens the chat.
    mutating func openInStudio() -> [Command] {
        guard let session = sessionId, let owner = sessionAgent else { return [] }
        var out: [Command] = []
        let id = activeId
        if let id { out.append(release(id)) }
        out.append(.open(sessionId: session, agent: owner, id: id))   // N2S-1: the chat's own agent
        return out
    }

    /// Panel closed with a settled run: release it (the runner detaches and forgets).
    mutating func closed() -> Command? {
        guard let id = activeId, runs[id] == nil, !released.contains(id) else { return nil }
        return release(id)
    }

    /// A run the panel moved on from has settled: release it too.
    mutating func releaseBackground(_ id: String) -> Command? {
        guard id != activeId, runs[id] == nil, !released.contains(id), id.hasPrefix("qa-\(idPrefix)-") else { return nil }
        return release(id)
    }

    private mutating func release(_ id: String) -> Command {
        if !released.contains(id) {
            released.append(id)
            if released.count > 64 { released.removeFirst(released.count - 64) }
        }
        runs[id] = nil
        if activeId == id { activeId = nil }
        return .release(id: id)
    }

    /// Clock tick: silence → lost; old background runs are forgotten after the same timeout.
    mutating func tick(now: TimeInterval) {
        if let id = activeId, [.sending, .answering].contains(phase), now - lastEventAt >= Self.silenceTimeout {
            phase = .lost
            runs[id] = nil
        }
        prune(now: now)
    }

    private mutating func prune(now: TimeInterval) {
        for (id, at) in runs where id != activeId && now - at >= Self.silenceTimeout * 3 { runs[id] = nil }
    }

    mutating func setGatewayRunning(_ running: Bool) {
        if !running, [.ready, .error, .lost].contains(phase), activeId == nil { phase = .notRunning }
        if running, phase == .notRunning { phase = .ready }
    }

    /// Render throttle (≤ 10 per second): true when the panel may redraw now.
    mutating func renderDue(now: TimeInterval) -> Bool {
        guard now - lastRenderAt >= Self.renderInterval - 0.001 || now < lastRenderAt else { return false }
        lastRenderAt = now
        return true
    }

    var running: Bool { activeId.map { runs[$0] != nil } ?? false }
    var activeRuns: Int { runs.count }

    // MARK: - Text helpers

    /// At most `max` UTF-8 bytes, cut on a character boundary.
    static func prefixBytes(_ text: String, _ max: Int) -> String {
        guard max > 0 else { return "" }
        guard text.utf8.count > max else { return text }
        var out = ""
        var bytes = 0
        for character in text {
            let size = String(character).utf8.count
            if bytes + size > max { break }
            out.append(character)
            bytes += size
        }
        return out
    }

    /// Line breaks kept; every line cleaned of control, direction and invisible characters (by Unicode property).
    static func cleanMultiline(_ text: String) -> String {
        text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map { DisplayText.strippingInvisibles(String($0).replacingOccurrences(of: "\t", with: "    ")) }
            .joined(separator: "\n")
    }

    // MARK: - Copy (native, English; EXTRAS §E2.7)

    static func statusLine(_ phase: Phase, agent: String, code: String = "", what: String = "") -> String {
        switch phase {
        case .ready: return ""
        case .sending: return "Starting a chat with \(agent)…"
        case .answering: return "\(agent) is answering…"
        case .done: return ""
        case .needsYou: return what == "clarify" ? "\(agent) has a question for you." : "\(agent) needs your OK to run a command."
        case .notRunning: return "Hermes isn’t running. Your question is kept."
        case .waking: return "Capiz is starting…"
        case .readOnly: return "Read-only test: chats can’t be sent."
        case .error: return code == "no_runner" ? "Quick ask isn’t ready in this version of Capiz yet." : "Hermes didn’t answer. Try again."
        case .lost: return "Capiz lost track of this answer."
        case .busy: return "Two quick asks are already running."
        case .unavailable: return "\(agent) isn’t available right now. Pick another agent."
        }
    }

    static let restNote = "The rest is in Capiz."
}
