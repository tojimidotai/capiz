import Foundation

/// Capiz (Stage 3, N1; EXTRAS §E4.3): what a notification banner, a native menu title or the unsaved-changes
/// alert may show. The page builds the text first (`Web/lib/notify-text.mjs`); native code applies the same rules again
/// as a backstop, so a buggy or compromised page cannot post raw content.
///
/// - Hidden, control, direction, private-use and tag characters are found by Unicode property (`DisplayText`,
///   `UnicodeSafety` in SecurityRules.swift), never by a hand-written list (THREAT-MODEL §7 rule 10).
/// - Markdown is turned off (code → "(code)", links → their text, bare URLs → "a link to <host>").
/// - Secrets are replaced by "•••" (the compact list of EXTRAS §E4.3 rule 4).
/// - Caps count grapheme clusters and end with "…".
///
/// Pure (Foundation only): compiled into `tests/stage3/s3-native1/tests/swift` with the shared fixture.
enum NotifyText {
    static let titleCap = 64
    static let subtitleCap = 64
    static let bodyCap = 140
    static let redactionMark = "•••"
    /// Only this much of a page string is looked at (a banner shows 140 characters; this bounds the regex work).
    static let inputCap = 4000
    static let ellipsis = "…"

    /// One clean line: invisible characters removed by property (tabs, line breaks and Unicode spaces become a plain
    /// space), NFC, whitespace runs collapsed, trimmed, at most `max` grapheme clusters (0 = no cap).
    static func clean(_ text: String, max: Int = 0) -> String {
        let line = DisplayText.singleLine(text).precomposedStringWithCanonicalMapping
        let collapsed = line.split(whereSeparator: { $0 == " " }).joined(separator: " ")
        return max > 0 ? cap(collapsed, max) : collapsed
    }

    /// At most `max` grapheme clusters; a longer text keeps `max - 1` and ends with "…" (trailing spaces dropped first).
    static func cap(_ text: String, _ max: Int) -> String {
        guard max > 0, text.count > max else { return text }
        var head = String(text.prefix(max - 1))
        while head.last == " " { head.removeLast() }
        return head + ellipsis
    }

    // MARK: - Markdown off (rule 3)

    private static func regex(_ pattern: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression {
        // The patterns are constants of this file; a failure is a programming error caught by the unit tests.
        try! NSRegularExpression(pattern: pattern, options: options)
    }

    private static func replace(_ text: String, _ re: NSRegularExpression, _ template: String) -> String {
        re.stringByReplacingMatches(in: text, range: NSRange(text.startIndex..., in: text), withTemplate: template)
    }

    private static let fencedCode = regex("(```|~~~)[\\s\\S]*?(\\1|$)")
    private static let image = regex("!\\[[^\\]\\n]{0,500}\\]\\([^)\\n]{0,2000}\\)")
    private static let link = regex("\\[([^\\]\\n]{0,500})\\]\\([^)\\n]{0,2000}\\)")
    private static let autolink = regex("<((?:https?|ftp|wss?)://[^<>\\s]{1,2000})>", [.caseInsensitive])
    private static let bareURL = regex("\\b(?:https?|ftp|wss?)://([^\\s/?#<>\"'`)]{1,253})[^\\s<>\"'`]*?(?=[.,;:!?)\\]]*(?:[\\s<>\"'`]|$))", [.caseInsensitive])
    private static let htmlTag = regex("</?[A-Za-z][^<>\\n]{0,300}>")
    private static let heading = regex("(?m)^[ \\t]{0,3}#{1,6}[ \\t]+")
    private static let quote = regex("(?m)^[ \\t]{0,3}>[ \\t]?")
    private static let bullet = regex("(?m)^[ \\t]*(?:[-*+]|\\d{1,9}[.)])[ \\t]+")
    private static let strongMarks = regex("(\\*\\*|__|~~)")
    private static let emphasis = regex("(?<![\\w*])[*_](?=\\S)([^*_\\n]{1,500}?)(?<=\\S)[*_](?![\\w*])")

    /// Markdown and HTML off: fenced code → "(code)", images removed, `[text](url)` → text, bare URLs → "a link to
    /// <host>", inline backticks, heading, quote, list and emphasis markers and HTML tags removed. Keeps line breaks.
    static func plain(_ text: String) -> String {
        var t = replace(text, fencedCode, " (code) ")
        t = replace(t, image, "")
        t = replace(t, link, "$1")
        t = replace(t, autolink, "$1")
        t = hostLinks(t)
        t = t.replacingOccurrences(of: "`", with: "")
        t = replace(t, htmlTag, "")
        t = replace(t, heading, "")
        t = replace(t, quote, "")
        t = replace(t, bullet, "")
        t = replace(t, strongMarks, "")
        t = replace(t, emphasis, "$1")
        return t
    }

    /// Bare URLs → "a link to <host>" (user info and port dropped, lower case; an IP literal stays as written).
    private static func hostLinks(_ text: String) -> String {
        let ns = text as NSString
        var out = ""
        var last = 0
        for match in bareURL.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            out += ns.substring(with: NSRange(location: last, length: match.range.location - last))
            var host = ns.substring(with: match.range(at: 1)).lowercased()
            if let at = host.lastIndex(of: "@") { host = String(host[host.index(after: at)...]) }
            if !host.hasPrefix("["), let colon = host.firstIndex(of: ":") { host = String(host[..<colon]) }
            host = String(host.prefix(80))
            out += host.isEmpty ? "a link" : "a link to \(host)"
            last = match.range.location + match.range.length
        }
        out += ns.substring(from: last)
        return out
    }

    // MARK: - Secrets (rule 4)

    /// The compact native list of EXTRAS §E4.3 rule 4. Each entry: pattern, and how many leading groups are kept.
    private static let secretPatterns: [(NSRegularExpression, String)] = [
        (regex("-----BEGIN[A-Z0-9 ]{0,40}-----[\\s\\S]*?(?:-----END[A-Z0-9 ]{0,40}-----|$)"), redactionMark),
        (regex("\\bsk-(?:ant-|proj-)?[A-Za-z0-9_\\-]{16,}"), redactionMark),
        (regex("\\bgithub_pat_[A-Za-z0-9_]{20,}"), redactionMark),
        (regex("\\bgh[pousr]_[A-Za-z0-9]{20,}"), redactionMark),
        (regex("\\bxox[abprs]-[A-Za-z0-9-]{10,}"), redactionMark),
        (regex("\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b"), redactionMark),
        (regex("\\bAIza[0-9A-Za-z_\\-]{30,}"), redactionMark),
        (regex("\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}"), redactionMark),
        (regex("\\b(Bearer|Basic|Token)([ \\t]+)[A-Za-z0-9._~+/=-]{12,}", [.caseInsensitive]), "$1$2" + redactionMark),
        // key = value, key: value, "key": "value", KEY=value (any key whose name contains one of the words).
        (regex("([A-Za-z0-9_.-]{0,40}(?:password|passwd|passphrase|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)[A-Za-z0-9_.-]{0,40}[\"']?[ \\t]*[:=][ \\t]*[\"']?)([^\\s\"',;•]{1,400})",
               [.caseInsensitive]), "$1" + redactionMark),
    ]

    /// A run of base64-like characters at least 40 long that mixes letters with digits or symbols (an English word
    /// is not a secret; "SGVsbG8gd29ybGQ…" is treated as one).
    private static let base64Run = regex("[A-Za-z0-9+/_-]{40,}={0,2}")
    /// 32 or more hex digits.
    private static let hexRun = regex("\\b[0-9a-fA-F]{32,}\\b")

    /// Every secret the list recognises replaced by "•••"; `count` = replacements made.
    static func redact(_ text: String) -> (text: String, count: Int) {
        var t = text
        var count = 0
        for (re, template) in secretPatterns {
            let n = re.numberOfMatches(in: t, range: NSRange(t.startIndex..., in: t))
            if n > 0 {
                count += n
                t = replace(t, re, template)
            }
        }
        // Long runs: hex with a digit, base64 mixing letters with digits or symbols.
        let runs: [(NSRegularExpression, (String) -> Bool)] = [
            (hexRun, { _ in true }),
            (base64Run, { run in run.contains { $0.isLetter } && run.contains { $0.isNumber || "+/_-=".contains($0) } }),
        ]
        for (re, isSecret) in runs {
            let ns = t as NSString
            var out = ""
            var last = 0
            for match in re.matches(in: t, range: NSRange(location: 0, length: ns.length)) where isSecret(ns.substring(with: match.range)) {
                out += ns.substring(with: NSRange(location: last, length: match.range.location - last)) + redactionMark
                last = match.range.location + match.range.length
                count += 1
            }
            if last > 0 { out += ns.substring(from: last); t = out }
        }
        return (t, count)
    }

    // MARK: - Approvals (rule 5)

    /// The program a command runs: its first word that is not an environment assignment, the last path component,
    /// at most 24 characters of `[A-Za-z0-9._-]`. nil when there is none (the caller says "a command").
    static func program(fromCommand command: String) -> String? {
        // The raw words: a program name with a hidden or direction character in it is no name at all (nil).
        let words = String(command.prefix(1000)).split(whereSeparator: { $0.isWhitespace })
        guard let first = words.first(where: { !$0.contains("=") }) else { return nil }
        var word = String(first).trimmingCharacters(in: CharacterSet(charactersIn: "\"'`()"))
        if let slash = word.lastIndex(of: "/") { word = String(word[word.index(after: slash)...]) }
        let allowed = word.unicodeScalars.allSatisfy { scalar in
            (scalar.value < 0x80) && (CharacterSet.alphanumerics.contains(scalar) || "._-".unicodeScalars.contains(scalar))
        }
        guard !word.isEmpty, word.count <= 24, allowed else { return nil }
        return word
    }

    /// The native backstop for the strict approval notice (s3-native1-fix M1): the security round's strict text
    /// (`NativeBridge.noticeText`: StrictText / HermesSites marks, kept as they are) with secrets replaced by "•••" and
    /// the title/body caps (64/140). Secrets are ASCII, so they pass the strict marking unchanged and still match.
    /// HermesSites puts its marker right before a value Hermes may have hidden (`--password=⟦…⟧"x"`, `Bearer ⟦…⟧x`), so the
    /// text is redacted piece by piece between markers (no pattern can swallow a marker), and the value that starts a
    /// piece after a marker is replaced too (the marker itself says a secret may sit there).
    static func approvalNotice(strictTitle: String, strictBody: String) -> Output {
        let t = redactAroundSites(strictTitle), b = redactAroundSites(strictBody)
        return Output(title: cap(t.text, titleCap), subtitle: "", body: cap(b.text, bodyCap), redactions: t.count + b.count)
    }

    /// `HermesSites.marker` (SecurityRules.swift), spelled here so this file stays Foundation-only.
    static let hermesSiteMarker = "\u{27E6}Hermes may have hidden text here\u{27E7}"
    /// The value at the start of a piece that follows a site marker (optionally quoted), up to a shell separator.
    private static let siteValue = regex("^([\"']?)[^\\s\"'`;&|)\\]},<>]{1,400}")

    private static func redactAroundSites(_ text: String) -> (text: String, count: Int) {
        var count = 0
        let pieces = text.components(separatedBy: hermesSiteMarker).enumerated().map { index, piece -> String in
            var p = piece
            if index > 0, siteValue.firstMatch(in: p, range: NSRange(p.startIndex..., in: p)) != nil {
                p = replace(p, siteValue, "$1" + redactionMark)
                count += 1
            }
            let r = redact(p)
            count += r.count
            return r.text
        }
        return (pieces.joined(separator: hermesSiteMarker), count)
    }

    /// "<agent> wants to run `<program>`" (or "… wants to run a command"); never arguments, paths or environment.
    static func approvalLine(agent: String, command: String) -> String {
        let name = clean(agent, max: 32)
        let who = name.isEmpty ? "An agent" : name
        if let program = program(fromCommand: command) { return "\(who) wants to run `\(program)`" }
        return "\(who) wants to run a command"
    }

    // MARK: - A whole notice

    struct Output: Equatable {
        var title: String
        var subtitle: String
        var body: String
        var redactions: Int
    }

    /// Kinds of the notify contract (EXTRAS §E4.5), plus the strict `approval` notice of the security round and the
    /// page's existing `clarify` (a prompt).
    static let kinds: Set<String> = ["reply", "quickask", "prompt", "results", "kanban", "system", "approval"]

    /// The kind a `notify` body names: a known kind, `clarify` → `prompt`, otherwise `reply` for a chat, else `results`.
    static func kind(_ raw: Any?, hasSession: Bool) -> String {
        if let text = raw as? String {
            if kinds.contains(text) { return text }
            if text == "clarify" { return "prompt" }
        }
        return hasSession ? "reply" : "results"
    }

    /// The body shown instead of text in the "only the chat name" preview mode (and for hidden previews).
    static func placeholder(kind: String) -> String {
        switch kind {
        case "reply", "quickask": return "New reply"
        case "prompt", "approval": return "Needs your OK"
        case "system": return "You have an update"
        default: return "New result"
        }
    }

    /// Title, subtitle and body cleaned for one preview mode (`short` | `chat` | `none`; anything else counts as
    /// `short`). Titles are Capiz's words plus names; bodies are agent text: markdown off, secrets out, capped.
    static func compose(kind: String, title: String, subtitle: String = "", body: String, preview: String) -> Output {
        if preview == "none" { return Output(title: "Capiz", subtitle: "", body: "You have an update", redactions: 0) }
        let shownTitle = redact(clean(String(title.prefix(1000))))
        let shownSubtitle = redact(clean(String(subtitle.prefix(1000))))
        var out = Output(title: cap(shownTitle.text, titleCap), subtitle: cap(shownSubtitle.text, subtitleCap),
                         body: "", redactions: shownTitle.count + shownSubtitle.count)
        if out.title.isEmpty { out.title = "Capiz" }
        if preview == "chat" {
            out.body = placeholder(kind: kind)
            return out
        }
        let shown = previewBody(body)
        out.body = shown.text
        out.redactions += shown.count
        if out.body.isEmpty { out.body = placeholder(kind: kind) }
        return out
    }

    /// The short preview of agent text (rules 2-4 and the 140 cap). Invisible characters go first (a secret split by
    /// zero-width or tag characters becomes whole again), then markdown off on the lines, secrets out (PEM blocks span
    /// lines), one line, secrets out again, capped.
    static func previewBody(_ body: String) -> (text: String, count: Int) {
        let lines = String(body.prefix(inputCap)).replacingOccurrences(of: "\r\n", with: "\n").split(separator: "\n", omittingEmptySubsequences: false)
            .map { DisplayText.strippingInvisibles(String($0).replacingOccurrences(of: "\t", with: " ")) }
            .joined(separator: "\n").precomposedStringWithCanonicalMapping
        let first = redact(plain(lines))
        let second = redact(clean(first.text))
        return (cap(second.text, bodyCap), first.count + second.count)
    }
}

/// Capiz (Stage 3, N1; DESIGN-3 §10.1): the unsaved-changes alert. Entries come from the page
/// (`__hsApp.unsavedChanges()`) and are untrusted: at most 20, ids `[A-Za-z0-9._:-]` ≤ 64, `where` and `label` cleaned
/// by `NotifyText.clean` to 64 characters each. The page never picks a button title; the alert text is built only
/// from the validated entries. Pure: unit-tested with NotifyText.
enum UnsavedAlertText {
    struct Entry: Equatable {
        let id: String
        let label: String
        let place: String   // `where` (a Swift keyword)
    }

    struct Content: Equatable {
        let title: String
        let informative: String
        let buttons: [String]
    }

    static let maxEntries = 20
    static let maxRawEntries = 200
    static let fieldCap = 64

    static func isValidId(_ id: String) -> Bool {
        !id.isEmpty && id.count <= 64 && id.unicodeScalars.allSatisfy { scalar in
            scalar.value < 0x80 && (CharacterSet.alphanumerics.contains(scalar) || "._:-".unicodeScalars.contains(scalar))
        }
    }

    /// The valid entries of a page answer (anything that is not a list of objects gives none).
    static func entries(from raw: Any?) -> [Entry] {
        guard let list = raw as? [Any] else { return [] }
        var out: [Entry] = []
        for item in list.prefix(maxRawEntries) {
            guard out.count < maxEntries, let object = item as? [String: Any],
                  let id = object["id"] as? String, isValidId(id) else { continue }
            let label = NotifyText.redact(NotifyText.clean(String((object["label"] as? String ?? "").prefix(1000)))).text
            let place = NotifyText.redact(NotifyText.clean(String((object["where"] as? String ?? "").prefix(1000)))).text
            let shownLabel = NotifyText.cap(label, fieldCap), shownPlace = NotifyText.cap(place, fieldCap)
            guard !(shownLabel.isEmpty && shownPlace.isEmpty) else { continue }
            out.append(Entry(id: id, label: shownLabel, place: shownPlace))
        }
        return out
    }

    static func line(_ entry: Entry) -> String {
        if entry.place.isEmpty { return entry.label }
        if entry.label.isEmpty { return entry.place }
        return "\(entry.place): \(entry.label)"
    }

    /// `action`: "quit" (⌘Q, Quit menu) or "close" (closing the window quits or releases the page).
    static func content(_ entries: [Entry], action: String) -> Content {
        let quitting = action != "close"
        let buttons = ["Review…", "Cancel", quitting ? "Quit Without Saving" : "Close Without Saving"]
        guard entries.count > 1 else {
            let title = quitting ? "Quit Capiz without saving?" : "Close Capiz without saving?"
            let informative = entries.first.map { "\(line($0)) isn’t saved." } ?? ""
            return Content(title: title, informative: informative, buttons: buttons)
        }
        var lines = entries.prefix(3).map { "• \(line($0))" }
        if entries.count > 3 { lines.append("and \(entries.count - 3) more") }
        return Content(title: "You have \(entries.count) unsaved changes.", informative: lines.joined(separator: "\n"), buttons: buttons)
    }
}
