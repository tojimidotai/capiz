import Foundation

/// Capiz (security round, sec-web-8 / sec-net-7): an always-on record of refused or suspicious attempts, in
/// release builds too. Kinds: `policy` (NetworkPolicy refused a proxy request or a socket), `proxy-nonce` (a load of
/// the proxy route without the preload's per-launch header: an element load, a frame, a worker, a navigation),
/// `socket` (a refused WebSocket or a WebSocket redirect), `navigation` (a cancelled navigation or document),
/// `bridge` (a message from a frame or origin that may not use the bridge), `external` (a browser open refused or
/// confirmed), `open` (a refused shell.openPath / reveal), `csp` (a Content-Security-Policy violation reported by the
/// page), `webrtc` (a peer connection the voice guard refused), `media` (a refused capture request), `address` (a
/// public host that resolved to a private address), `integrity` (a bundled web file whose hash is wrong), `env`
/// (launch environment problems).
///
/// Each line carries the kind and a short detail (method, host:port and path): never a query string, a body, a
/// ticket, a key or page text. At most `maxLinesPerMinute` lines a minute are written (the rest are counted and
/// summarised once the minute is over); the counters always count. `snapshot()` feeds Settings and the dev harness.
enum SecurityLog {
    static let maxLinesPerMinute = 60
    /// Anybody in the owner's Tailscale network can cause events of this kind, so it has little room of its own and takes none from the others.
    static let small = ["phone": 5]

    private static let lock = NSLock()
    private static var counters: [String: Int] = [:]
    private static var windowStart = Date()
    private static var linesInWindow = 0
    private static var suppressed = 0
    private static var few: [String: Int] = [:]
    private static var recent: [[String: Any]] = []
    private static let stamp: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    /// Counts one event of `kind` and writes a rate-limited log line (any thread). `quiet` counts without a line
    /// (the read-only guard already wrote one for the same event).
    static func note(_ kind: String, _ detail: String, quiet: Bool = false) {
        let cleanKind = String(clean(kind, max: 24))
        let cleanDetail = clean(detail, max: 240)
        var line: String?
        var summary: String?
        lock.lock()
        counters[cleanKind, default: 0] += 1
        let now = Date()
        if now.timeIntervalSince(windowStart) >= 60 {
            if suppressed > 0 { summary = "security: \(suppressed) more event(s) in the last minute were counted but not logged" }
            windowStart = now
            linesInWindow = 0
            suppressed = 0
            few = [:]
        }
        few[cleanKind, default: 0] += 1
        let most = small[cleanKind], fits = most.map { few[cleanKind, default: 0] <= $0 } ?? true
        if fits { recent.append(["at": stamp.string(from: now), "kind": cleanKind, "detail": cleanDetail]) }
        if recent.count > 50 { recent.removeFirst(recent.count - 50) }
        if !quiet {
            if !fits {
                suppressed += 1
            } else if most != nil {
                line = "security \(cleanKind): \(cleanDetail)"
            } else if linesInWindow < maxLinesPerMinute {
                linesInWindow += 1
                line = "security \(cleanKind): \(cleanDetail)"
            } else {
                suppressed += 1
            }
        }
        lock.unlock()
        if let summary { Log.info(summary) }
        if let line { Log.info(line) }
    }

    /// Counters, total and the last 50 events (kind + detail), for Settings and the dev harness.
    static func snapshot() -> [String: Any] {
        lock.lock(); defer { lock.unlock() }
        return ["counters": counters, "total": counters.values.reduce(0, +), "recent": recent]
    }

    /// `host:port/path` of a URL: no scheme credentials, no query, no fragment, at most 160 characters.
    static func target(_ url: URL?) -> String {
        guard let url else { return "?" }
        let host = url.host ?? (url.scheme ?? "?")
        let port = url.port.map { ":\($0)" } ?? ""
        return String("\(host)\(port)\(url.path)".prefix(160))
    }

    /// Control characters (newlines included) become visible escapes, so one event is always one log line and no
    /// page-supplied text can forge another line (sec-local-10). sec-fix3 (rck2-1): every other suspicious character
    /// (`UnicodeSafety`: bidi controls, default-ignorable, format, private-use, unassigned, Unicode spaces and line
    /// separators, stacked marks) is escaped too, so a log line shows exactly what was there.
    static func clean(_ text: String, max: Int) -> String {
        var out = ""
        out.reserveCapacity(min(text.utf8.count, max))
        let scalars = Array(text.unicodeScalars)
        let flags = UnicodeSafety.flags(scalars)
        for (index, scalar) in scalars.enumerated() {
            if out.unicodeScalars.count >= max { out += "…"; break }
            switch scalar.value {
            case 0x0A: out += "\\n"
            case 0x0D: out += "\\r"
            case 0x09: out += "\\t"
            case 0x00..<0x20, 0x7F, 0x80..<0xA0:
                out += String(format: "\\u{%X}", scalar.value)
            default:
                if flags[index] { out += String(format: "\\u{%X}", scalar.value) } else { out.unicodeScalars.append(scalar) }
            }
        }
        return out
    }
}
