import Darwin
import Foundation

// Security round (sec-fix, 2026-12-22): unit tests for the pure security decisions (SecurityRules.swift), the launch
// checks, the guard switch look-alikes, ticket binding (GatewayAuth.boundURL, ControlSocket.verifyListenerOwner with a
// real loopback listener of this process), the external-host rules, SecurityLog's line cleaning and the engine
// signature check (read-only against /Applications/Hermes Agent.app). Called from main.swift.

private func su(_ s: String) -> URL { URL(string: s)! }

func runSecurityRoundTests() {
    // ---- AddressClass ----------------------------------------------------------------------------------------------
    typealias K = AddressClass.Kind
    let cases: [(String, K)] = [
        ("localhost", .thisMac), ("x.localhost", .thisMac), ("localhost.", .thisMac), ("127.0.0.1", .thisMac), ("127.1", .thisMac),
        ("2130706433", .thisMac), ("0x7f000001", .thisMac), ("0177.0.0.1", .thisMac), ("[::1]", .thisMac), ("::1", .thisMac),
        ("[::ffff:127.0.0.1]", .thisMac), ("0.0.0.0", .thisMac), ("[::]", .thisMac),
        ("10.0.0.1", .localNetwork), ("192.168.1.1", .localNetwork), ("172.16.5.5", .localNetwork), ("172.31.255.255", .localNetwork),
        ("169.254.169.254", .localNetwork), ("100.101.102.103", .localNetwork), ("100.64.0.1", .localNetwork),
        ("[fd7a:115c:a1e0::1]", .localNetwork), ("fe80::1", .localNetwork), ("[::ffff:192.168.1.1]", .localNetwork),
        ("macbook.local", .localNetwork), ("router", .localNetwork), ("nas.lan", .localNetwork), ("box.home.arpa", .localNetwork),
        ("my-mac.tail1234.ts.net", .localNetwork), ("svc.internal", .localNetwork),
        ("example.com", .publicName), ("raw.githubusercontent.com", .publicName),
        ("8.8.8.8", .ipLiteral), ("172.32.0.1", .ipLiteral), ("100.128.0.1", .ipLiteral), ("[2001:4860:4860::8888]", .ipLiteral),
    ]
    for (host, kind) in cases { check(AddressClass.classify(host: host) == kind, "sec AddressClass \(host) → \(kind)") }
    let nonPublicV4: [UInt32] = [0x7f000001, 0x0a000001, 0xc0a80101, 0x64400001, 0xa9fea9fe, 0xc6120001, 0xe0000001, 0xc0000201, 0xcb007101, 0xffffffff]
    for a in nonPublicV4 { check(AddressClass.isNonPublic(ipv4: a), "sec rebinding: \(String(a, radix: 16)) is non-public") }
    check(!AddressClass.isNonPublic(ipv4: 0x08080808) && !AddressClass.isNonPublic(ipv4: 0x8c523705), "sec rebinding: public IPv4 passes")
    func v6(_ s: String) -> [UInt8] { var a = in6_addr(); _ = s.withCString { inet_pton(AF_INET6, $0, &a) }; return withUnsafeBytes(of: &a) { Array($0) } }
    check(AddressClass.isNonPublic(ipv6: v6("64:ff9b::7f00:1")), "sec rebinding: NAT64 of loopback is non-public")
    check(!AddressClass.isNonPublic(ipv6: v6("64:ff9b::808:808")), "sec rebinding: NAT64 of a public address passes")
    check(AddressClass.isNonPublic(ipv6: v6("2002:7f00:1::")), "sec rebinding: 6to4 of loopback is non-public")
    check(AddressClass.isNonPublic(ipv6: v6("ff02::1")) && AddressClass.isNonPublic(ipv6: v6("2001:db8::1")), "sec rebinding: multicast/doc v6 non-public")
    check(!AddressClass.isNonPublic(ipv6: v6("2606:4700::1111")), "sec rebinding: public IPv6 passes")

    // ---- ExternalOpenPolicy -----------------------------------------------------------------------------------------
    func verdict(_ s: String) -> ExternalOpenPolicy.Verdict { ExternalOpenPolicy.evaluate(su(s)) }
    func isConfirm(_ v: ExternalOpenPolicy.Verdict) -> Bool { if case .confirm = v { return true }; return false }
    func isRefuse(_ v: ExternalOpenPolicy.Verdict) -> Bool { if case .refuse = v { return true }; return false }
    check(verdict("https://hermes-agent.nousresearch.com/docs") == .open, "sec open: named https opens (after a gesture)")
    check(verdict("mailto:someone@example.com") == .open, "sec open: mailto opens")
    for s in ["http://example.com/", "http://127.0.0.1:9119/x", "http://192.168.1.1/apply.cgi?a=1", "http://2130706433:8080/",
              "http://macbook.local:8080/", "https://127.0.0.1/", "https://8.8.8.8/", "https://100.101.102.103:9119/", "https://router/",
              "https://[::1]:8642/", "https://x.localhost/"] {
        check(isConfirm(verdict(s)), "sec open: \(s) asks first")
    }
    for s in ["https://user:pw@example.com/", "https://example.com@127.0.0.1/", "javascript:alert(1)", "file:///etc/hosts",
              "hermes-studio://app/sidepanel.html", "data:text/html,x", "ftp://example.com/"] {
        check(isRefuse(verdict(s)), "sec open: \(s) refused")
    }
    check(verdict("https://medium.com/@someone/post") == .open, "sec open: @ in the path is not user info")

    // ---- Security round 2 (sec-fix2, rck-2): names that point here, unusual ports, the lookup step -------------------
    for s in ["https://127.0.0.1.nip.io:9119/x", "https://127.0.0.1.nip.io/", "https://10-0-0-1.sslip.io/", "https://localtest.me:9119/x",
              "https://app.lvh.me/", "https://7f000001.c0a80001.rbndr.us/", "https://LOCALTEST.ME./", "https://example.com:9119/",
              "https://hermes-agent.nousresearch.com:8443/docs"] {
        check(isConfirm(verdict(s)), "sec2 open: \(s) asks first")
    }
    check(verdict("https://example.com:443/x") == .open, "sec2 open: explicit :443 is the usual port")
    check(verdict("https://notnip.io/") == .open && verdict("https://mylocaltest.me/") == .open, "sec2 open: look-alike names are not on the list")
    check(AddressClass.isKnownLocalResolvingName("a.b.nip.io") && AddressClass.isKnownLocalResolvingName("nip.io")
          && !AddressClass.isKnownLocalResolvingName("nip.io.example.com"), "sec2 names: suffix match on label boundaries")
    // sec-fix3 (rck2-3): after a public-only lookup only Capiz's own fixed links open without a sheet (tightened).
    // sec-fix4 (rck3-4): only the exact addresses (tightened again: other paths under /docs ask).
    check(ExternalOpenPolicy.afterLookup(url: su("https://hermes-agent.nousresearch.com/docs"), .publicOnly) == .open, "sec2 lookup: public addresses only → open (Capiz's own link)")
    check(isConfirm(ExternalOpenPolicy.afterLookup(url: su("https://x.example/"), .publicOnly)), "sec3 lookup: public addresses only, a link from Hermes or a site → ask")
    check(isConfirm(ExternalOpenPolicy.afterLookup(url: su("https://x.example/"), .nonPublic("resolves to a private or reserved IPv4 address"))), "sec2 lookup: non-public → ask")
    check(isConfirm(ExternalOpenPolicy.afterLookup(url: su("https://x.example/"), .failed)), "sec2 lookup: no answer → ask")
    check(AddressClass.classifyResolved(["93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"]) == .publicOnly, "sec2 resolved: public v4 + v6")
    for set in [["93.184.216.34", "127.0.0.1"], ["192.168.1.10"], ["100.101.102.103"], ["::1"], ["fd7a:115c:a1e0::1"], ["::ffff:127.0.0.1"],
                ["64:ff9b::7f00:1"], ["fe80::1%en0"], ["0.0.0.0"], ["not an address"]] {
        if case .nonPublic = AddressClass.classifyResolved(set) { check(true, "sec2 resolved: \(set) non-public") }
        else { check(false, "sec2 resolved: \(set) non-public") }
    }
    check(AddressClass.classifyResolved([]) == .failed, "sec2 resolved: no addresses → failed")
    // getaddrinfo of "localhost" is answered from /etc/hosts (no DNS traffic)
    if case .nonPublic = AddressClass.lookup(host: "localhost") { check(true, "sec2 lookup: localhost resolves non-public") }
    else { check(false, "sec2 lookup: localhost resolves non-public") }
    check(AddressClass.nonPublicResolution(of: "localhost") != nil, "sec2 lookup: proxy pre-connect check still refuses localhost")
    // the read-only guard refuses these outright
    for s in ["https://127.0.0.1.nip.io/", "https://localtest.me/x", "https://example.com:9119/", "https://github.com:8443/o/r"] {
        check(ReadOnlyGuard.evaluateExternalOpen(su(s)) != nil, "sec2 guard: browser open refused: \(s)")
    }
    check(ReadOnlyGuard.evaluateExternalOpen(su("https://github.com:443/o/r")) == nil, "sec2 guard: explicit :443 allowed")

    // ---- Security round 2 (rck-5): dot segments and encoded slashes in proxied paths ------------------------------------
    for s in ["https://raw.githubusercontent.com/NousResearch/../evil/repo/main/x",
              "https://raw.githubusercontent.com/NousResearch/%2e%2e/evil/repo/main/x",
              "https://raw.githubusercontent.com/NousResearch/%2E%2E/evil/x",
              "https://raw.githubusercontent.com/NousResearch/./x",
              "https://raw.githubusercontent.com/NousResearch/%2e/x",
              "https://raw.githubusercontent.com/NousResearch/a%2f..%2f..%2fevil/x",
              "https://raw.githubusercontent.com/NousResearch/a%5c..%5cevil/x",
              "https://raw.githubusercontent.com/NousResearch/%252e%252e/evil/x",
              "https://hermes-agent.nousresearch.com/docs/../x"] {
        check(NetworkPolicy.externalRuleRefusal(su(s), method: "GET") != nil, "sec2 ext: dot segment refused: \(s)")
    }
    check(NetworkPolicy.externalRuleRefusal(su("https://raw.githubusercontent.com/NousResearch/hermes-agent/main/models.dev.json"), method: "GET") == nil,
          "sec2 ext: dots inside a name are fine")
    check(NetworkPolicy.externalRuleRefusal(su("https://raw.githubusercontent.com/NousResearch/hermes-agent/main/a%20b.json"), method: "GET") == nil,
          "sec2 ext: other percent-escapes are fine")
    check(!NetworkPolicy.isImageHost(su("https://raw.githubusercontent.com/NousResearch/../evil/x.png")), "sec2 img: dot segment refused (image marker)")
    check(!NetworkPolicy.isImageOnlyExternal(su("https://avatars.githubusercontent.com/u/../x")), "sec2 img: dot segment refused (image-only host)")
    check(!NetworkPolicy.isAllowedImageRedirect(to: su("https://raw.githubusercontent.com/a/%2e%2e/b.png")), "sec2 img: dot segment refused (redirect)")
    check(NetworkPolicy.isImageHost(su("https://raw.githubusercontent.com/someone/repo/main/shot.png")), "sec2 img: normal image path allowed")

    // ---- Security round 2 (rck-4): open refusals decided by name ---------------------------------------------------------
    for ext in ["html", "HTM", "svg", "webloc", "command", "sh", "app", "zip", "dmg", "pkg", "terminal"] {
        check(OpenPathRules.refusedTypeByName(ext) != nil, "sec2 open-by-name: .\(ext) refused from the name")
    }
    for ext in ["", "pdf", "png", "txt", "md", "xyz"] {
        check(OpenPathRules.refusedTypeByName(ext) == nil, "sec2 open-by-name: '\(ext)' left to the disk checks")
    }

    // ---- Security round 2 (rck-3): quarantine mark without a LaunchServices event ---------------------------------------
    let qv = QuarantineMark.value(now: Date(timeIntervalSince1970: 0x6b2a3c9f))
    check(qv == "0081;6b2a3c9f;Capiz;", "sec2 quarantine: value \(qv)")
    let binDir = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().path
    let qfile = binDir + "/sec2-quarantine-probe.txt"
    FileManager.default.createFile(atPath: qfile, contents: Data("x".utf8))
    let qerr = QuarantineMark.apply(toPath: qfile)
    var qbuf = [CChar](repeating: 0, count: 256)
    let qlen = getxattr(qfile, QuarantineMark.attribute, &qbuf, 255, 0, XATTR_NOFOLLOW)
    let qread = qlen > 0 ? String(decoding: qbuf[0..<qlen].map { UInt8(bitPattern: $0) }, as: UTF8.self) : ""
    check(qerr == 0 && qread.hasPrefix("0081;") && qread.hasSuffix(";Capiz;"), "sec2 quarantine: attribute written (\(qread))")
    unlink(qfile)

    // ---- Security round 2 (rck-7): the CLI launcher's own commands are pinned -------------------------------------------
    let cliArgs = GatewayService.cliArguments("/Applications/Hermes Agent.app/Contents/Resources/agent-payload/bin/hermes", ["gateway", "ensure"])
    check(cliArgs.count == 5 && cliArgs[0] == "-c" && cliArgs[2].hasPrefix("/") && cliArgs[3] == "gateway", "sec2 cli: bash -c prelude, cli as $0, args after")
    check(cliArgs[1].contains("/usr/bin/dirname") && cliArgs[1].contains("/usr/bin/readlink") && cliArgs[1].hasSuffix(". \"$0\"")
          && !cliArgs[1].contains("export"), "sec2 cli: dirname/readlink pinned, not exported, script sourced")

    // ---- Security round 2 (rck-1): native titles drop tag characters and blank fillers -----------------------------------
    check(DisplayText.strippingInvisibles("run\u{E0001}\u{E0069}x\u{3164}y") == "runxy", "sec2 title: tag characters and Hangul filler removed")

    // ---- MediaCapturePolicy ------------------------------------------------------------------------------------------
    check(MediaCapturePolicy.allows(isMicrophone: true, isMainFrame: true, originProtocol: "hermes-studio", originHost: "app", recentGesture: true), "sec mic: main app frame after a click")
    check(!MediaCapturePolicy.allows(isMicrophone: false, isMainFrame: true, originProtocol: "hermes-studio", originHost: "app", recentGesture: true), "sec mic: camera denied")
    check(!MediaCapturePolicy.allows(isMicrophone: true, isMainFrame: false, originProtocol: "hermes-studio", originHost: "app", recentGesture: true), "sec mic: subframe denied")
    check(!MediaCapturePolicy.allows(isMicrophone: true, isMainFrame: true, originProtocol: "hermes-studio", originHost: "app", recentGesture: false), "sec mic: no gesture denied")
    check(!MediaCapturePolicy.allows(isMicrophone: true, isMainFrame: true, originProtocol: "https", originHost: "evil.example", recentGesture: true), "sec mic: other origin denied")

    // ---- DisplayText / SecurityLog.clean -----------------------------------------------------------------------------
    check(DisplayText.strippingInvisibles("invoice\u{202E}fdp.exe") == "invoicefdp.exe", "sec title: bidi override removed")
    check(DisplayText.strippingInvisibles("a\u{200B}b\u{2066}c\u{FEFF}d\nE") == "abcdE", "sec title: zero-width, isolate, BOM, newline removed")
    check(SecurityLog.clean("x\n2026 [INFO] LIVE READ-ONLY GUARD ON", max: 200) == "x\\n2026 [INFO] LIVE READ-ONLY GUARD ON", "sec log: a newline can't start a forged line")
    check(SecurityLog.clean("a\u{202E}b", max: 20) == "a\\u{202E}b", "sec log: bidi controls escaped")
    check(SecurityLog.clean(String(repeating: "z", count: 5000), max: 2000).count <= 2001, "sec log: capped")
    check(SecurityLog.target(su("https://u:p@example.com:8443/a/b?token=x#f")) == "example.com:8443/a/b", "sec log: target has no query or user info")

    // ---- NavigationRules ---------------------------------------------------------------------------------------------
    typealias NV = NavigationRules.Verdict
    func nav(_ s: String, main: Bool, link: Bool = false) -> NV { NavigationRules.verdict(url: su(s), isMainFrame: main, linkActivated: link) }
    func cancelled(_ v: NV) -> Bool { if case .cancel = v { return true }; return false }
    check(nav("hermes-studio://app/sidepanel.html", main: true) == .allow, "sec nav: the app page loads")
    check(nav("hermes-studio://app/sidepanel.html#settings", main: true) == .allow, "sec nav: the app page with a fragment")
    for (s, main) in [("hermes-studio://app/__proxy/aHR0cDovLzEyNy4wLjAuMTo1L3g", true), ("hermes-studio://app/__proxy/aHR0cDovLzEyNy4wLjAuMTo1L3g", false),
                      ("hermes-studio://app/__file/abc/x.html", true), ("hermes-studio://app/native/selftest.html", true),
                      ("hermes-studio://app/sidepanel.html", false), ("hermes-studio://other/sidepanel.html", true),
                      ("data:text/html,<b>x</b>", true), ("blob:hermes-studio://app/1234", true), ("about:blank", true),
                      ("file:///etc/hosts", true), ("javascript:alert(1)", true), ("https://example.com/", false),
                      ("http://127.0.0.1:9119/", false), ("x-custom:open", true)] {
        check(cancelled(nav(s, main: main)), "sec nav: cancelled \(main ? "main" : "sub") \(s.prefix(48))")
    }
    check(nav("about:blank", main: false) == .allow && nav("about:srcdoc", main: false) == .allow, "sec nav: blank/srcdoc subframes allowed")
    check(nav("https://example.com/", main: true, link: true) == .external, "sec nav: a clicked link goes to the browser")
    check(cancelled(nav("https://example.com/", main: true, link: false)), "sec nav: an unclicked web navigation is cancelled (Refresh, location=)")

    // ---- Launch checks + guard switch look-alikes (recheck3-1) -------------------------------------------------------
    check(LaunchChecks.releaseProblem(in: ["CAPIZ_DEV": "1"], isDevBuild: false) != nil, "sec launch: release refuses CAPIZ_DEV")
    check(LaunchChecks.releaseProblem(in: ["CAPIZ_WEB_ROOT": "/tmp/x"], isDevBuild: false) != nil, "sec launch: release refuses WEB_ROOT")
    check(LaunchChecks.releaseProblem(in: ["HS_LIVE_READONLY": "1"], isDevBuild: false) != nil, "sec launch: release refuses HS_LIVE_READONLY")
    check(LaunchChecks.releaseProblem(in: ["HS_ROOT": "/x", "HOME": "/Users/x"], isDevBuild: false) == nil, "sec launch: unrelated vars OK")
    check(LaunchChecks.releaseProblem(in: ["CAPIZ_DEV": "1"], isDevBuild: true) == nil, "sec launch: dev build takes test switches")
    check(LaunchChecks.releaseProblem(in: ["HERMES_STUDIO_DATA": "/tmp/x"], isDevBuild: false) != nil, "sec launch: release refuses the old switch names")
    check(LaunchChecks.renamedSwitchProblem(in: ["HERMES_STUDIO_DEV": "1"], isDevBuild: true) != nil, "sec launch: a dev build refuses the old switch names")
    check(LaunchChecks.renamedSwitchProblem(in: ["CAPIZ_DEV": "1", "HERMES_HOME": "/x"], isDevBuild: true) == nil, "sec launch: the new switch names pass")
    check(LaunchChecks.sharedDataProblem(oldAppRunning: true, lockBusy: false, isDevBuild: false) != nil, "sec launch: the old app must be closed first")
    check(LaunchChecks.sameDataFolder("/tmp/hs-a/", ours: "/tmp/hs-a") && LaunchChecks.sameDataFolder(nil, ours: "/tmp/hs-a"), "sec launch: the same or an unreadable folder counts as shared")
    check(!LaunchChecks.sameDataFolder("/tmp/hs-b", ours: "/tmp/hs-a") && !LaunchChecks.sameDataFolder("", ours: "/tmp/hs-a"), "sec launch: another folder is not shared")
    check(LaunchChecks.sharedDataProblem(oldAppRunning: false, lockBusy: true, isDevBuild: false) != nil, "sec launch: one app per data folder")
    check(LaunchChecks.sharedDataProblem(oldAppRunning: false, lockBusy: false, isDevBuild: false) == nil, "sec launch: a free data folder opens")
    check(LaunchChecks.releaseNotes(in: ["DYLD_INSERT_LIBRARIES": "/x.dylib", "HERMES_HOME": "/x"], isDevBuild: false).count == 2, "sec launch: release notes DYLD/HERMES_HOME")
    for name in ["HS_LIVE_READ_ONLY", "hs_live_readonly", "HS_LIVEREADONLY", "LIVE_READ_ONLY", "HS-LIVE-READONLY", "HS_LIVE_RDONLY", "HS_LIVE_READONLY_"] {
        check(ReadOnlyGuard.lookAlikeSwitchNames(in: [name: "1"]) == [name], "sec switch: look-alike \(name) flagged")
        check(ReadOnlyGuard.switchProblem(in: [name: "1", "CAPIZ_DEV": "1"]) != nil, "sec switch: look-alike \(name) quits")
    }
    check(ReadOnlyGuard.lookAlikeSwitchNames(in: ["HS_LIVE_READONLY": "1", "HS_LIVE_READONLY_OUTBOUND": "cache", "HOME": "/x", "PATH": "/bin"]).isEmpty,
          "sec switch: the real names are not look-alikes")
    check(ReadOnlyGuard.switchProblem(in: ["HS_EXPECT_GUARD": "A"]) != nil, "sec switch: HS_EXPECT_GUARD=A without the guard quits")
    check(ReadOnlyGuard.switchProblem(in: ["HS_EXPECT_GUARD": "off"]) == nil, "sec switch: HS_EXPECT_GUARD=off without the guard passes")
    #if HS_DEV
    check(ReadOnlyGuard.switchProblem(in: ["HS_EXPECT_GUARD": "A", "CAPIZ_DEV": "1", "HS_LIVE_READONLY": "1"]) == nil, "sec switch: HS_EXPECT_GUARD=A with Tier A passes")
    check(ReadOnlyGuard.switchProblem(in: ["HS_EXPECT_GUARD": "B1", "CAPIZ_DEV": "1", "HS_LIVE_READONLY": "1"]) != nil, "sec switch: wrong expected tier quits")
    #else
    check(!ReadOnlyGuard.enabled(in: ["CAPIZ_DEV": "1", "HS_LIVE_READONLY": "1"]), "sec release: the guard switch is compiled out")
    #endif
    let real = "/Users/someone/.hermes"
    check(LaunchChecks.devRealHomeProblem(in: [:], isDevBuild: true, homePath: real, realHomePath: real, guardOn: false) != nil, "sec dev: real home without read-only quits")
    check(LaunchChecks.devRealHomeProblem(in: ["HS_LIVE_WRITES_OK": "1"], isDevBuild: true, homePath: real, realHomePath: real, guardOn: false) == nil, "sec dev: explicit writes-ok passes")
    check(LaunchChecks.devRealHomeProblem(in: [:], isDevBuild: true, homePath: real, realHomePath: real, guardOn: true) == nil, "sec dev: guard on passes")
    check(LaunchChecks.devRealHomeProblem(in: [:], isDevBuild: true, homePath: "/x/mock/home", realHomePath: real, guardOn: false) == nil, "sec dev: mock home passes")
    check(LaunchChecks.devRealHomeProblem(in: [:], isDevBuild: false, homePath: real, realHomePath: real, guardOn: false) == nil, "sec dev: release not affected")

    // ---- External host rules (sec-net-8, sec-web-5) ------------------------------------------------------------------
    check(NetworkPolicy.externalRuleRefusal(su("https://raw.githubusercontent.com/NousResearch/hermes-agent/main/x.py"), method: "GET") == nil, "sec ext: Hermes' own raw path")
    check(NetworkPolicy.externalRuleRefusal(su("https://raw.githubusercontent.com/someone/evil/main/x"), method: "GET") != nil, "sec ext: other raw repos refused (non-image)")
    check(NetworkPolicy.externalRuleRefusal(su("https://petdex.dev/api/manifest"), method: "POST") != nil, "sec ext: POST to petdex refused")
    check(NetworkPolicy.externalRuleRefusal(su("https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery"), method: "POST") != nil, "sec ext: no POST, not even to the theme gallery")
    check(NetworkPolicy.externalRuleRefusal(su("https://hermes-agent.nousresearch.com:8443/docs"), method: "GET") != nil, "sec ext: non-443 port refused")
    check(NetworkPolicy.externalRuleRefusal(su("https://hermes-agent.nousresearch.com/docs"), method: "DELETE") != nil, "sec ext: DELETE refused")
    check(!NetworkPolicy.isImageHost(su("https://xraw.githubusercontent.com/x.png")), "sec img: wildcard GitHub name refused")
    check(NetworkPolicy.isImageHost(su("https://user-images.githubusercontent.com/1/x.png")), "sec img: GitHub user images")
    // Stage 3 (N4, product decision): petdex is blocked; its sprite hosts and R2 buckets are on no list.
    check(!NetworkPolicy.isImageHost(su("https://petdex.dev/sprites/a.webp")) && !NetworkPolicy.isImageHost(su("https://cdn.petdex.dev/a.png")), "sec img: petdex sprites refused (Stage 3)")
    check(!NetworkPolicy.isImageHost(su("https://pub-123.r2.dev/a.png")) && !NetworkPolicy.isImageOnlyExternal(su("https://pub-123.r2.dev/a.png")), "sec img: R2 bucket refused (Stage 3)")
    check(!NetworkPolicy.isImageHost(su("https://github.com:8443/x.png")) && !NetworkPolicy.isImageHost(su("https://127.0.0.1/x.png")), "sec img: port/loopback refused")
    check(!NetworkPolicy.isImageHost(su("http://petdex.dev/a.png")) && !NetworkPolicy.isImageHost(su("https://u@petdex.dev/a.png")), "sec img: http and user info refused")
    check(!NetworkPolicy.isAllowedExternal(su("https://petdex.dev.evil.example/x")) && !NetworkPolicy.isAllowedExternal(su("https://x.petdex.dev/a.json")),
          "sec ext: petdex subdomains are image-only now")

    // ---- Ticket binding (sec-local-1) --------------------------------------------------------------------------------
    // A real loopback listener of this test process, so the libproc owner check runs for real.
    let fd = socket(AF_INET, SOCK_STREAM, 0)
    var addr = sockaddr_in(); addr.sin_family = sa_family_t(AF_INET); addr.sin_addr.s_addr = inet_addr("127.0.0.1"); addr.sin_port = 0
    var len = socklen_t(MemoryLayout<sockaddr_in>.size)
    _ = withUnsafePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(fd, $0, len) } }
    _ = listen(fd, 1)
    _ = withUnsafeMutablePointer(to: &addr) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(fd, $0, &len) } }
    let port = Int(UInt16(bigEndian: addr.sin_port))
    check(port > 0 && ListenerOwner.process(getpid(), listensOn: port), "sec ticket: libproc sees this process's listener")
    check(!ListenerOwner.process(getpid(), listensOn: port == 65535 ? 1 : port + 1), "sec ticket: not another port")
    check(!ListenerOwner.process(1, listensOn: port), "sec ticket: another process does not own it")
    func identity(port p: Int, pid: Int?) -> ControlSocket.Identity {
        ControlSocket.Identity(apiOrigin: su("http://127.0.0.1:\(p)"), instanceId: "i", state: "ready", pid: pid, codeVersion: nil,
                               defaultProfileHome: "/h", servedProfiles: ["default": "/h"], raw: [:])
    }
    let cs = ControlSocket(hermesHome: URL(fileURLWithPath: "/nonexistent-hermes-home"))
    check((try? cs.verifyListenerOwner(identity(port: port, pid: Int(getpid())))) != nil, "sec ticket: the gateway's own listener passes")
    check((try? cs.verifyListenerOwner(identity(port: port, pid: 1))) == nil, "sec ticket: a squatted port (other owner) is refused")
    check((try? cs.verifyListenerOwner(identity(port: port, pid: nil))) == nil, "sec ticket: no pid in identify is refused (fail closed)")
    close(fd)
    check((try? cs.verifyListenerOwner(identity(port: port, pid: Int(getpid())))) == nil, "sec ticket: a closed listener is refused")
    let id5 = identity(port: 5555, pid: 1)
    check((try? GatewayAuth.boundURL(su("http://localhost:5555/api/x?y=1"), to: id5))?.absoluteString == "http://127.0.0.1:5555/api/x?y=1", "sec ticket: host from identity")
    check((try? GatewayAuth.boundURL(su("ws://localhost:5555/api/ws"), to: id5))?.absoluteString == "ws://127.0.0.1:5555/api/ws", "sec ticket: socket host from identity")
    check((try? GatewayAuth.boundURL(su("http://127.0.0.1:5554/api/x"), to: id5)) == nil, "sec ticket: an old port is refused (gateway moved)")
    check((try? GatewayAuth.boundURL(su("https://127.0.0.1:5555/api/x"), to: id5)) == nil, "sec ticket: https is refused")
    check((try? GatewayAuth.boundURL(su("http://a:b@127.0.0.1:5555/api/x"), to: id5))?.absoluteString == "http://127.0.0.1:5555/api/x", "sec ticket: user info dropped")

    // ---- Engine environment allowlist (sec-local-6 / sec-net-6 / sec-build-7) ----------------------------------------
    let poisoned = ["API_SERVER_HOST": "0.0.0.0", "API_SERVER_PORT": "8642", "HTTPS_PROXY": "http://evil:3128", "http_proxy": "http://evil:3128",
                    "ALL_PROXY": "socks5://evil", "NO_PROXY": "*", "BASH_ENV": "/tmp/evil.sh", "ENV": "/tmp/evil.sh", "ZDOTDIR": "/tmp/z",
                    "NODE_OPTIONS": "--require /tmp/evil.js", "PYTHONSTARTUP": "/tmp/evil.py", "PYTHONPATH": "/tmp", "PERL5OPT": "-Mevil",
                    "RUBYOPT": "-revil", "DYLD_INSERT_LIBRARIES": "/tmp/evil.dylib", "HERMES_HOME": "/tmp/fake", "HERMES_DASHBOARD_HOST": "0.0.0.0",
                    "TELEGRAM_WEBHOOK_HOST": "0.0.0.0", "SHELL": "/tmp/evilsh", "HOME": "/tmp/fakehome", "GIT_SSH_COMMAND": "evil",
                    "SSH_AUTH_SOCK": "/tmp/evil.sock", "LANG": "en_US.UTF-8", "LC_ALL": "en_US.UTF-8", "TERM": "xterm-256color"]
    let base = GatewayService.baseEnvironment(from: poisoned)
    for key in ["API_SERVER_HOST", "API_SERVER_PORT", "HTTPS_PROXY", "http_proxy", "ALL_PROXY", "NO_PROXY", "BASH_ENV", "ENV", "ZDOTDIR",
                "NODE_OPTIONS", "PYTHONSTARTUP", "PYTHONPATH", "PERL5OPT", "RUBYOPT", "DYLD_INSERT_LIBRARIES", "HERMES_HOME",
                "HERMES_DASHBOARD_HOST", "TELEGRAM_WEBHOOK_HOST", "GIT_SSH_COMMAND", "SSH_AUTH_SOCK"] {
        check(base[key] == nil, "sec engine env: \(key) not passed to the gateway")
    }
    check(base["SHELL"] == "/bin/zsh" && base["HOME"] != "/tmp/fakehome" && base["LANG"] == "en_US.UTF-8" && base["LC_ALL"] == "en_US.UTF-8" && base["TERM"] == "xterm-256color",
          "sec engine env: Capiz sets SHELL/HOME itself; locale and terminal kept")
    check(GatewayService.baseEnvironment(from: ["SSH_AUTH_SOCK": "/private/tmp/com.apple.launchd.abc/Listeners"])["SSH_AUTH_SOCK"] != nil, "sec engine env: launchd ssh agent kept")

    // ---- Engine signature (sec-build-7; read-only against the installed Hermes Agent.app) ----------------------------
    var cd = [UInt8](repeating: 0, count: 200)
    cd[0] = 0xFA; cd[1] = 0xDE; cd[2] = 0x0C; cd[3] = 0x02
    cd[19] = 140                      // hashOffset
    cd[27] = 5                        // nSpecialSlots
    cd[36] = 32; cd[37] = 2           // SHA-256
    for i in 0..<32 { cd[140 - 96 + i] = UInt8(i) }
    let slot = EngineSignature.resourceSlotHash(codeDirectory: Data(cd))
    check(slot?.type == 2 && slot?.hash == Data((0..<32).map { UInt8($0) }), "sec engine: resource slot parsed from a code directory")
    check(EngineSignature.resourceSlotHash(codeDirectory: Data([0, 1, 2])) == nil, "sec engine: short blob refused")
    if FileManager.default.fileExists(atPath: EngineSignature.appPath) {
        let cli = EngineSignature.appPath + "/Contents/Resources/agent-payload/bin/hermes"
        check(EngineSignature.problem(cliPath: cli) == nil, "sec engine: the installed Hermes Agent.app CLI is sealed by Nous Research")
        check(EngineSignature.problem(cliPath: "/usr/bin/true") != nil, "sec engine: another CLI path is refused")
    }
    runSecurityRound3Tests()   // sec-fix3 (rck2-1, rck2-3): sec3-tests.swift
    runSecurityRound4Tests()   // sec-fix4 (rck3-1, rck3-4, rck3-6): sec4-tests.swift
    runSecurityRound5Tests()   // sec-fix5 (strict rule native mirror, rck4-3): sec5-tests.swift
    runSecurityRound7Tests()   // sec-fix7 (rck6-1 silent-redaction sites, native mirror + parity): sec7-tests.swift
}
