import Foundation

/// Capiz (Stage 3, N1; EXTRAS §E4.4): which notices become a banner. Kind switches, the mute window, the focus
/// rule and the rate limits, with an injected clock and counters for the dev harness (`notifystats`).
///
/// - global bucket: 5 tokens, +1 every 20 s;
/// - per thread (chat or page): at least 15 s between banners; a newer one within that window silently replaces the
///   delivered one (same identifier, no sound, no token);
/// - prompts (approvals, questions) skip the per-thread gap but use the bucket; when it is empty, one prompt per 20 s
///   still gets through (a flood of replies can't hide an approval, T-NT-4);
/// - the same kind, title and body within 60 s are dropped, unless the first one was taken back in between (`forget`);
/// - bucket empty → one summary ("Several updates in Capiz", id `hs-summary`), replaced at most every 20 s;
///   anything else is dropped (counted).
///
/// Pure (Foundation only); never sees more than lengths of the text in its log.
struct NotifyGate {
    enum Decision: String {
        case post, replace, summary
        case kindOff = "kind-off", muted, focus, duplicate
        case rateLimited = "rate-limited"
    }

    struct Result: Equatable {
        let decision: Decision
        /// The identifier to post under (the delivered one for `replace`, `hs-summary` for `summary`).
        let identifier: String?
        let sound: Bool
        /// "active" or "passive" (UNNotificationInterruptionLevel; never time-sensitive or critical).
        let interruption: String
        var delivers: Bool { decision == .post || decision == .replace || decision == .summary }
    }

    static let capacity = 5.0
    static let refillSeconds = 20.0
    static let threadGap = 15.0
    static let duplicateWindow = 60.0
    static let summaryGap = 20.0
    static let promptGap = 20.0
    static let summaryId = "hs-summary"
    static let summaryTitle = "Capiz"
    static let summaryBody = "Several updates in Capiz"
    static let logSize = 20

    var now: () -> TimeInterval
    private(set) var tokens = NotifyGate.capacity
    private var lastRefill: TimeInterval
    private var lastByThread: [String: (at: TimeInterval, identifier: String)] = [:]
    private var recentKeys: [(key: Int, at: TimeInterval, identifier: String)] = []
    private var lastSummary: TimeInterval = -.infinity
    private var lastPromptBorrow: TimeInterval = -.infinity
    private(set) var counters: [String: Int] = [:]
    private(set) var log: [[String: Any]] = []

    init(now: @escaping () -> TimeInterval = { Date().timeIntervalSince1970 }) {
        self.now = now
        lastRefill = now()
    }

    /// The setting that switches a kind on or off (`notifications.*` in `hs.native.extras.v1`).
    static func settingKey(kind: String) -> String {
        switch kind {
        case "reply": return "replies"
        case "quickask": return "quickAsk"
        case "prompt", "approval": return "prompts"
        case "kanban": return "kanban"
        case "system": return "system"
        default: return "results"
        }
    }

    static func isPrompt(_ kind: String) -> Bool { kind == "prompt" || kind == "approval" }

    static func interruption(kind: String) -> String {
        switch kind {
        case "results", "kanban", "system": return "passive"
        default: return "active"
        }
    }

    /// Decides one notice. `thread` = the chat or `page-<id>`; `identifier` = the page's id (nil → a fresh one);
    /// `mutedUntil` in ms since 1970; `focused` = the app is active with the main window key (or the quick-ask panel
    /// shows that chat). Lengths and the redaction count go to the log; the text itself only into a hash for duplicates.
    mutating func decide(kind: String, thread: String?, identifier: String?, title: String, body: String,
                         kindEnabled: Bool, mutedUntil: Double, focused: Bool, soundOn: Bool, redactions: Int = 0) -> Result {
        let t = now()
        refill(at: t)
        let level = Self.interruption(kind: kind)
        let sound = soundOn && level == "active"
        func finish(_ decision: Decision, _ id: String?, sound: Bool) -> Result {
            counters[decision.rawValue, default: 0] += 1
            counters["total", default: 0] += 1
            var entry: [String: Any] = ["kind": kind, "decision": decision.rawValue, "titleLength": title.count,
                                        "bodyLength": body.count, "redactions": redactions, "at": t]
            if let thread { entry["thread"] = String(thread.prefix(200)) }
            log.append(entry)
            if log.count > Self.logSize { log.removeFirst(log.count - Self.logSize) }
            return Result(decision: decision, identifier: id, sound: sound, interruption: level)
        }
        guard kindEnabled else { return finish(.kindOff, nil, sound: false) }
        if mutedUntil / 1000 > t { return finish(.muted, nil, sound: false) }
        if focused { return finish(.focus, nil, sound: false) }
        var hasher = Hasher()
        hasher.combine(kind); hasher.combine(title); hasher.combine(body)
        let key = hasher.finalize()
        recentKeys.removeAll { t - $0.at > Self.duplicateWindow || $0.at > t }
        if recentKeys.contains(where: { $0.key == key }) { return finish(.duplicate, nil, sound: false) }

        let id = identifier ?? "hs-\(UUID().uuidString)"
        if let thread, !Self.isPrompt(kind), let last = lastByThread[thread], t - last.at < Self.threadGap, t >= last.at {
            recentKeys.append((key, t, last.identifier))
            return finish(.replace, last.identifier, sound: false)
        }
        if tokens >= 1 {
            tokens -= 1
            remember(thread: thread, identifier: id, key: key, at: t)
            return finish(.post, id, sound: sound)
        }
        if Self.isPrompt(kind), t - lastPromptBorrow >= Self.promptGap {
            lastPromptBorrow = t
            remember(thread: thread, identifier: id, key: key, at: t)
            return finish(.post, id, sound: sound)
        }
        if t - lastSummary >= Self.summaryGap {
            lastSummary = t
            return finish(.summary, Self.summaryId, sound: false)
        }
        return finish(.rateLimited, nil, sound: false)
    }

    /// These were taken back, for example because the question was answered: the same words are news again.
    mutating func forget(_ identifiers: Set<String>) { recentKeys.removeAll { identifiers.contains($0.identifier) } }

    private mutating func remember(thread: String?, identifier: String, key: Int, at t: TimeInterval) {
        recentKeys.append((key, t, identifier))
        if let thread {
            lastByThread[thread] = (t, identifier)
            if lastByThread.count > 200 {   // bounded: forget the oldest threads
                for (name, _) in lastByThread.sorted(by: { $0.value.at < $1.value.at }).prefix(lastByThread.count - 200) {
                    lastByThread.removeValue(forKey: name)
                }
            }
        }
    }

    private mutating func refill(at t: TimeInterval) {
        guard t > lastRefill else { lastRefill = min(lastRefill, t); return }
        let gained = (t - lastRefill) / Self.refillSeconds
        if gained >= 1 || tokens + gained >= Self.capacity {
            tokens = min(Self.capacity, tokens + gained.rounded(.down))
            lastRefill = tokens >= Self.capacity ? t : lastRefill + gained.rounded(.down) * Self.refillSeconds
        }
    }

    /// Counters and the last decisions for the dev harness (never text).
    func stats() -> [String: Any] {
        ["counters": counters, "tokens": tokens, "recent": log]
    }
}
