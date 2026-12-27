import Foundation

// Security round 3 (sec-fix3, 2026-12-22): unit tests for rck2-1 (UnicodeSafety: suspicious characters by Unicode
// property, exhaustive over every scalar; DisplayText and SecurityLog.clean built on it; a cross-check against the table
// node generates from its own Unicode data, tools/unicode-suspicious-table.mjs, written next to the test binary by
// run-tests.sh) and rck2-3 (only Capiz's own fixed links open without a sheet; local targets inside a link are named).
// Called from runSecurityRoundTests() in sec-tests.swift.

private func su3(_ s: String) -> URL { URL(string: s)! }

func runSecurityRound3Tests() {
    // ---- rck2-1: the rule, exhaustively (every Unicode scalar) -------------------------------------------------------
    var suspicious = 0, mismatches = 0
    var firstMismatch = ""
    for value in UInt32(0)...0x10FFFF {
        guard let scalar = Unicode.Scalar(value) else { continue }   // surrogates are not scalars
        let p = scalar.properties
        var expected: Bool
        switch p.generalCategory {
        case .control: expected = value != 0x09 && value != 0x0A
        case .format, .privateUse, .unassigned, .surrogate, .lineSeparator, .paragraphSeparator: expected = true
        case .spaceSeparator: expected = value != 0x20
        default: expected = false
        }
        // sec-fix4 (rck3-1): U+FFFC and U+16910 draw nothing in the card's font, like U+2800 and U+1D159.
        if p.isDefaultIgnorableCodePoint || p.isBidiControl || [0x2800, 0x1D159, 0xFFFC, 0x16910].contains(value) { expected = true }
        let got = UnicodeSafety.isSuspicious(scalar)
        if got { suspicious += 1 }
        if got != expected { mismatches += 1; if firstMismatch.isEmpty { firstMismatch = String(format: "U+%04X", value) } }
    }
    check(mismatches == 0, "sec3 unicode: UnicodeSafety follows the property rule for all \(0x110000 - 2048) scalars (\(suspicious) suspicious) \(firstMismatch)")
    // The leftovers rck2-1 listed, all suspicious now.
    let listed: [ClosedRange<UInt32>] = [0x206A...0x206F, 0xFE00...0xFE0F, 0x180B...0x180D, 0x2065...0x2065, 0x1D173...0x1D17A,
                                         0x1BCA0...0x1BCA3, 0xE0080...0xE00FF, 0xE01F0...0xE0FFF]
    var listedMissed = 0
    for range in listed { for v in range where !UnicodeSafety.isSuspicious(Unicode.Scalar(v)!) { listedMissed += 1 } }
    check(listedMissed == 0, "sec3 unicode: every range rck2-1 named is suspicious")
    for v: UInt32 in [0x41, 0x7A, 0x20, 0x09, 0x0A, 0xE9, 0x4E2D, 0x1F389, 0x05D0, 0x0627, 0x0301] {
        check(!UnicodeSafety.isSuspicious(Unicode.Scalar(v)!), String(format: "sec3 unicode: U+%04X is ordinary", v))
    }

    // ---- rck2-1: the same answer as node's Unicode data wherever both versions assign the code point ----------------
    let binDir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().path
    let tablePath = binDir + "/unicode-node-table.txt"
    if let table = try? String(contentsOfFile: tablePath, encoding: .utf8) {
        var nodeKind = [UInt8](repeating: 0, count: 0x110000)   // 0 ordinary, 1 suspicious (assigned), 2 unassigned in node
        var header = ""
        for line in table.split(separator: "\n") {
            if line.hasPrefix("#") { if header.isEmpty { header = String(line) }; continue }
            let parts = line.split(separator: " ")
            guard parts.count == 3, let a = Int(parts[1], radix: 16), let b = Int(parts[2], radix: 16) else { continue }
            let kind: UInt8 = parts[0] == "N" ? 2 : 1
            for v in a...b { nodeKind[v] = kind }
        }
        var agree = 0, versionOnly = 0, disagree = 0
        var firstDisagree = ""
        for value in UInt32(0)...0x10FFFF {
            guard let scalar = Unicode.Scalar(value) else { continue }
            let swiftSuspicious = UnicodeSafety.isSuspicious(scalar)
            let node = nodeKind[Int(value)]
            if swiftSuspicious == (node != 0) { agree += 1; continue }
            // Allowed only where one Unicode version has not assigned the code point yet.
            if node == 2 || scalar.properties.generalCategory == .unassigned { versionOnly += 1; continue }
            disagree += 1
            if firstDisagree.isEmpty { firstDisagree = String(format: "U+%04X", value) }
        }
        print("  sec3 unicode cross-check: \(agree) agree, \(versionOnly) differ only by Unicode version, \(disagree) disagree (\(header))")
        check(disagree == 0, "sec3 unicode: Swift and node agree on every code point both assign (\(agree) agree, \(versionOnly) differ only by Unicode version; \(header)) \(firstDisagree)")
    } else {
        check(false, "sec3 unicode: node table missing at \(tablePath) (run-tests.sh writes it with tools/unicode-suspicious-table.mjs)")
    }

    // ---- rck2-1: native text built on it ------------------------------------------------------------------------------
    check(DisplayText.strippingInvisibles("a\u{206A}b\u{FE0F}c\u{180B}d\u{2065}e") == "abcde", "sec3 title: rck2-1's default-ignorable characters removed")
    check(DisplayText.strippingInvisibles("x\u{E0080}\u{E01F0}y\u{1D173}\u{1BCA0}z") == "xyz", "sec3 title: tag-block, musical and shorthand format characters removed")
    let nonchar = String(Character(Unicode.Scalar(UInt32(0xFDD0))!))   // a literal noncharacter is refused by the compiler
    check(DisplayText.strippingInvisibles("p\u{F87F}q\u{10FFFD}r\u{181A}s" + nonchar + "t") == "pqrst", "sec3 title: private-use, unassigned and noncharacters removed")
    check(DisplayText.strippingInvisibles("u\u{3000}v\u{2028}w\u{00A0}x") == "u v w x", "sec3 title: Unicode spaces and separators become one plain space")
    check(DisplayText.strippingInvisibles("e" + String(repeating: "\u{301}", count: 6) + "f\u{301}\u{302}g") == "ef\u{301}\u{302}g", "sec3 title: stacked marks removed, ordinary accents kept")
    check(DisplayText.strippingInvisibles("Café 中文 🎉 שלום") == "Café 中文 🎉 שלום", "sec3 title: ordinary text untouched")
    check(DisplayText.singleLine("one\ntwo\tthree\u{202E}") == "one two three", "sec3 single line: breaks and tabs become spaces, bidi removed")
    check(SecurityLog.clean("a\u{FE0F}b\u{E0080}c\u{3000}d", max: 100) == "a\\u{FE0F}b\\u{E0080}c\\u{3000}d", "sec3 log: suspicious characters escaped")
    check(SecurityLog.clean("Café 中文", max: 100) == "Café 中文", "sec3 log: ordinary text kept")

    // ---- rck2-3: only Capiz's own fixed links skip the sheet -----------------------------------------------------------
    // sec-fix4 (rck3-4): exactly the fixed addresses; other paths, queries, fragments, ports or spellings under /docs ask.
    for s in ["https://hermes-agent.nousresearch.com/docs",
              "https://hermes-agent.nousresearch.com/docs/user-guide/desktop#use-the-desktop-workspace-from-a-browser"] {
        check(ExternalOpenPolicy.isFirstPartyLink(su3(s)), "sec3 first-party: \(s)")
    }
    for s in ["https://hermes-agent.nousresearch.com/docs/user-guide/desktop#x", "https://HERMES-AGENT.nousresearch.com:443/docs/a?b=c",
              "https://hermes-agent.nousresearch.com/docs/user-guide"] {
        check(!ExternalOpenPolicy.isFirstPartyLink(su3(s)), "sec4 not first-party any more: \(s)")
    }
    for s in ["http://hermes-agent.nousresearch.com/docs", "https://hermes-agent.nousresearch.com:8443/docs",
              "https://u@hermes-agent.nousresearch.com/docs", "https://hermes-agent.nousresearch.com/docsx",
              "https://hermes-agent.nousresearch.com/", "https://hermes-agent.nousresearch.com/docs/../redirect",
              "https://hermes-agent.nousresearch.com/docs/%2e%2e/x", "https://hermes-agent.nousresearch.com.evil.example/docs",
              "https://evil.hermes-agent.nousresearch.com/docs", "https://github.com/NousResearch/hermes-agent",
              "https://example.com/docs"] {
        check(!ExternalOpenPolicy.isFirstPartyLink(su3(s)), "sec3 not first-party: \(s)")
    }
    let docs = ExternalOpenPolicy.afterLookup(url: su3("https://hermes-agent.nousresearch.com/docs"), .publicOnly)
    check(docs == .open, "sec3 lookup: Capiz's docs link opens after a click")
    if case .confirm(let reason) = ExternalOpenPolicy.afterLookup(url: su3("https://short.example/abc"), .publicOnly) {
        check(reason.contains("came from Hermes or a website") && reason.contains("Site: short.example"), "sec3 lookup: other links ask, naming the site")
    } else { check(false, "sec3 lookup: other links ask") }

    // ---- rck2-3: local targets written inside a link are named in the sheet ---------------------------------------------
    let embedded: [(String, String?)] = [
        ("https://r.example/go?next=http://127.0.0.1:9119/", "127.0.0.1:9119"),
        ("https://r.example/go?next=http%3A%2F%2F127.0.0.1%3A9119%2F", "127.0.0.1:9119"),
        ("https://r.example/go?u=http%253A%252F%252Flocalhost%253A8080%252Fx", "localhost:8080"),
        ("https://r.example/redirect/192.168.1.1/admin", "192.168.1.1"),
        ("https://r.example/#//[::1]:8642/", "[::1]:8642"),
        ("https://r.example/x?h=nas.local", "nas.local"),
        ("https://r.example/x?to=//router/", "router"),
        ("https://r.example/x?to=https://127.0.0.1.nip.io/", "127.0.0.1.nip.io"),
        ("https://r.example/x?to=https://100.101.102.103:9119/", "100.101.102.103:9119"),
        ("https://r.example/x?page=2&id=10", nil),
        ("https://r.example/x?to=https://example.org/path", nil),
        ("https://r.example/v1.2.3/download?ver=1.2.3.4", nil),
        ("https://r.example/a/b", nil),
    ]
    for (s, want) in embedded {
        let got = ExternalOpenPolicy.embeddedLocalTarget(su3(s))
        check(got == want, "sec3 embedded: \(s) → \(want ?? "none") (got \(got ?? "none"))")
    }
    if case .confirm(let reason) = ExternalOpenPolicy.afterLookup(url: su3("https://r.example/go?next=http://127.0.0.1:9119/"), .publicOnly) {
        check(reason.contains("127.0.0.1:9119") && reason.contains("forward your browser there"), "sec3 lookup: the sheet names an embedded local target")
    } else { check(false, "sec3 lookup: an embedded local target asks") }
}
