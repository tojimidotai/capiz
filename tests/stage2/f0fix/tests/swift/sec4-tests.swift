import Foundation

// Security round 4 (sec-fix4, 2026-12-22): unit tests for rck3-1 (U+FFFC and U+16910 are suspicious natively too),
// rck3-4 (only Capiz's exact fixed addresses skip the link sheet; the read-only guard refuses links that name a local
// address inside them) and rck3-6 (one file open or reveal per activation). Called from runSecurityRoundTests() in
// sec-tests.swift.

private func su4(_ s: String) -> URL? { URL(string: s) }

func runSecurityRound4Tests() {
    // ---- rck3-1: characters that draw nothing in the card's font --------------------------------------------------------
    for v: UInt32 in [0xFFFC, 0x16910, 0x2800, 0x1D159] {
        check(UnicodeSafety.isSuspicious(Unicode.Scalar(v)!), String(format: "sec4 unicode: U+%04X is suspicious (draws nothing)", v))
    }
    for v: UInt32 in [0xFFFD, 0x1690F, 0x16911, 0x2801] {
        check(!UnicodeSafety.isSuspicious(Unicode.Scalar(v)!), String(format: "sec4 unicode: neighbour U+%04X stays ordinary", v))
    }
    check(DisplayText.strippingInvisibles("ls\u{FFFC}\u{FFFC}x\u{16910}y") == "lsxy", "sec4 title: U+FFFC and U+16910 removed from native titles")
    check(SecurityLog.clean("a\u{FFFC}b", max: 50) == "a\\u{FFFC}b", "sec4 log: U+FFFC escaped in log lines")

    // ---- rck3-4: exact first-party addresses only ---------------------------------------------------------------------
    let F = "hermes-agent.nousresearch.com"
    let notFirstParty = [
        "https://\(F)/docs/x", "https://\(F)/docs/x?next=http://127.0.0.1:9119/",
        "https://\(F)/docs/x?next=http%253A%252F%252F192.168.1.1%252F", "https://\(F)/docs/x#http://127.0.0.1:9119/",
        "https://\(F)/docs//public-test.example/x", "https://HERMES-AGENT.nousresearch.com/docs", "https://\(F)./docs",
        "https://\(F):443/docs", "https://\(F)/docs?next=http://127.0.0.1:9119/", "https://\(F)/docs#http://127.0.0.1:9119/",
        "https://\(F)/docs/", "https://\(F)/docs/user-guide/desktop", "https://\(F)/docs/user-guide/desktop#use-the-desktop-workspace-from-a-browser?x",
        "https://\(F)/docs/user-guide/desktop?next=//127.0.0.1#use-the-desktop-workspace-from-a-browser",
        "http://\(F)/docs", "https://u@\(F)/docs", "https://\(F)/docs%2F..%2F..%2Fx", "https://\(F)/Docs",
    ]
    for s in notFirstParty {
        guard let url = su4(s) else { check(true, "sec4 first-party: \(s) does not parse"); continue }
        check(!ExternalOpenPolicy.isFirstPartyLink(url), "sec4 not first-party: \(s)")
        if url.scheme == "https", url.user == nil {
            if case .confirm = ExternalOpenPolicy.afterLookup(url: url, .publicOnly) { check(true, "sec4 lookup asks: \(s)") }
            else { check(false, "sec4 lookup asks: \(s)") }
        }
    }
    for s in ExternalOpenPolicy.firstPartyURLs.sorted() {
        check(ExternalOpenPolicy.isFirstPartyLink(su4(s)!), "sec4 first-party (exact): \(s)")
        check(ExternalOpenPolicy.afterLookup(url: su4(s)!, .publicOnly) == .open, "sec4 lookup opens: \(s)")
    }
    check(ExternalOpenPolicy.firstPartyURLs.count == 2, "sec4 first-party: two fixed addresses (Help menu, web workspace docs)")
    // The page's fixed link is one of them (lib/hermes-webapp.mjs WEBAPP_DOCS_URL, sidepanel.html #webappDocsLink).
    let webRoot = URL(fileURLWithPath: #filePath).deletingLastPathComponent().path + "/../../../../../Capiz/Web"
    if let js = try? String(contentsOfFile: webRoot + "/lib/hermes-webapp.mjs", encoding: .utf8),
       let html = try? String(contentsOfFile: webRoot + "/sidepanel.html", encoding: .utf8) {
        let page = "https://hermes-agent.nousresearch.com/docs/user-guide/desktop#use-the-desktop-workspace-from-a-browser"
        check(js.contains("WEBAPP_DOCS_URL = '\(page)'") && html.contains("href=\"\(page)\""), "sec4 first-party: the page's docs link is the listed address")
    } else { check(false, "sec4 first-party: page sources not found at \(webRoot)") }

    // Guard: a link naming a local address inside it is refused outright during the live test.
    for s in ["https://\(F)/docs/x?next=http://127.0.0.1:9119/", "https://public-test.example/r?next=http%3A%2F%2F127.0.0.1%3A9119%2F",
              "https://r.example/redirect/192.168.1.1/admin"] {
        check(ReadOnlyGuard.evaluateExternalOpen(su4(s)!)?.rule == "embedded", "sec4 guard: refuses \(s) (embedded local target)")
    }
    for s in ["https://\(F)/docs", "https://example.com/a?page=2"] {
        check(ReadOnlyGuard.evaluateExternalOpen(su4(s)!) == nil, "sec4 guard: \(s) not refused by the embedded rule")
    }

    // ---- rck3-6: one open or reveal per activation -------------------------------------------------------------------
    var taken: TimeInterval = -2_000_000
    check(!ActivationRule.take(now: 100, lastActivation: -1_000_000, lastTaken: &taken, within: 10), "sec4 activation: none yet → refused")
    check(ActivationRule.take(now: 100, lastActivation: 95, lastTaken: &taken, within: 10), "sec4 activation: a click 5 s ago → one use")
    check(!ActivationRule.take(now: 100.1, lastActivation: 95, lastTaken: &taken, within: 10), "sec4 activation: the same click again → refused")
    check(!ActivationRule.take(now: 100.2, lastActivation: 95, lastTaken: &taken, within: 10), "sec4 activation: still refused (no burst)")
    check(ActivationRule.take(now: 101, lastActivation: 100.5, lastTaken: &taken, within: 10), "sec4 activation: a new click → one more use")
    check(!ActivationRule.take(now: 120, lastActivation: 109, lastTaken: &taken, within: 10), "sec4 activation: a click 11 s ago → refused")
    var fresh: TimeInterval = -2_000_000
    check(!ActivationRule.take(now: 50, lastActivation: 60, lastTaken: &fresh, within: 10), "sec4 activation: a time in the future → refused")
}
