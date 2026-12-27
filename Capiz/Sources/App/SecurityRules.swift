import Darwin
import Foundation

// Capiz (security round): pure security decisions (no AppKit, no WebKit), unit-tested by the guard test runner
// (tests/stage2/f0fix/tests/swift). The parts that show sheets or open URLs live in SecurityPolicy.swift.

/// The app's own origin and its one page.
enum AppOrigin {
    static let scheme = "hermes-studio"
    static let host = "app"
    static let pagePath = "/sidepanel.html"
}

/// Capiz (sec-web-1, sec-local-4, sec-build-5, sec-agent-10, sec-web-3): what a navigation may do.
enum NavigationRules {
    enum Verdict: Equatable {
        case allow
        case cancel(String)
        /// Cancel here; hand the URL to the browser through ExternalOpener (it may ask first).
        case external
    }

    static func isAppPagePath(_ path: String) -> Bool { path == AppOrigin.pagePath }

    /// The main frame shows only `hermes-studio://app/sidepanel.html`; no frame shows a proxied or user file, a data: or
    /// blob: document, or any other app path; subframes may only be about:blank / about:srcdoc (they never reach the
    /// bridge); http(s)/mailto leave for the browser only from a link the user activated in the main frame (or a
    /// target=_blank link, handled by createWebViewWith).
    static func verdict(url: URL, isMainFrame: Bool, linkActivated: Bool) -> Verdict {
        let scheme = url.scheme?.lowercased() ?? ""
        switch scheme {
        case AppOrigin.scheme:
            guard url.host == AppOrigin.host else { return .cancel("another app host") }
            let path = url.path
            if path.hasPrefix("/__proxy/") || path.hasPrefix("/__file/") { return .cancel("a proxied or user file as a document") }
            if !isMainFrame { return .cancel("an app page in a frame") }
            return isAppPagePath(path) ? .allow : .cancel("an app path other than the page")
        case "about":
            if isMainFrame { return .cancel("about: in the main frame") }
            return (url.absoluteString == "about:blank" || url.absoluteString == "about:srcdoc") ? .allow : .cancel("about: page")
        case "http", "https", "mailto":
            if !isMainFrame { return .cancel("a web page in a frame") }
            return linkActivated ? .external : .cancel("a navigation to the web that the user did not click")
        default:
            return .cancel("a \(scheme.isEmpty ? "scheme-less" : scheme) navigation")
        }
    }
}

/// Capiz (sec-web-3, sec-web-6, sec-net-5): what kind of place a host names. Pure functions (unit-tested in the
/// guard test runner).
enum AddressClass {
    enum Kind: String {
        /// This Mac: localhost, *.localhost, loopback and unspecified addresses (any spelling).
        case thisMac
        /// A device on the local network or tailnet: RFC 1918, link-local, CGNAT 100.64/10 (Tailscale), ULA,
        /// single-label names and .local / .lan / .home / .internal / .home.arpa / .corp / .intranet names.
        case localNetwork
        /// Some other address written as an IP literal (public, documentation, multicast, reserved).
        case ipLiteral
        /// A normal public DNS name.
        case publicName
    }

    static let localSuffixes = [".local", ".lan", ".home", ".internal", ".home.arpa", ".corp", ".intranet", ".private", ".localdomain", ".ts.net"]

    /// Security round 2 (rck-2): public DNS services whose names resolve to whatever address they spell, to loopback, or
    /// to a rebinding answer (`127.0.0.1.nip.io`, `localtest.me`, `x.rbndr.us`). Treated like local names wherever a
    /// name alone decides (browser opens, the read-only guard); the DNS lookup in front of browser opens catches the rest.
    static let localResolvingDomains = ["nip.io", "sslip.io", "xip.io", "nip.direct", "localtest.me", "lvh.me", "vcap.me",
                                        "lacolhost.com", "localh.st", "local.gd", "traefik.me", "fuf.me",
                                        "rbndr.us", "1u.ms", "rebind.it", "rebind.network", "lock.cmpxchg8b.com"]

    static func isKnownLocalResolvingName(_ rawHost: String?) -> Bool {
        guard var host = rawHost?.lowercased().trimmingCharacters(in: .whitespaces), !host.isEmpty else { return false }
        while host.hasSuffix(".") { host.removeLast() }
        return localResolvingDomains.contains { host == $0 || host.hasSuffix("." + $0) }
    }

    /// Security round 2 (rck-2): where a name points, from a DNS lookup.
    enum Lookup: Equatable {
        /// Every address is public.
        case publicOnly
        /// At least one address is this Mac, the LAN, the tailnet or a reserved range (reason in words).
        case nonPublic(String)
        /// The name did not resolve (or the lookup timed out).
        case failed
    }

    /// Classifies already-resolved addresses written as text (IPv4 or IPv6). Unparseable entries count as non-public.
    static func classifyResolved(_ addresses: [String]) -> Lookup {
        guard !addresses.isEmpty else { return .failed }
        for raw in addresses {
            var text = raw.trimmingCharacters(in: .whitespaces)
            if let zone = text.firstIndex(of: "%") { text = String(text[..<zone]) }
            var v4 = in_addr()
            var v6 = in6_addr()
            if text.withCString({ inet_pton(AF_INET, $0, &v4) }) == 1 {
                if isNonPublic(ipv4: UInt32(bigEndian: v4.s_addr)) { return .nonPublic("resolves to a private or reserved IPv4 address") }
            } else if text.withCString({ inet_pton(AF_INET6, $0, &v6) }) == 1 {
                if isNonPublic(ipv6: withUnsafeBytes(of: &v6) { Array($0) }) { return .nonPublic("resolves to a private or reserved IPv6 address") }
            } else {
                return .nonPublic("resolves to an address Capiz can't read")
            }
        }
        return .publicOnly
    }

    static func classify(host rawHost: String?) -> Kind {
        guard var host = rawHost?.lowercased().trimmingCharacters(in: .whitespaces), !host.isEmpty else { return .thisMac }
        if host.hasPrefix("[") && host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
        while host.hasSuffix(".") { host.removeLast() }
        if host.isEmpty || host == "localhost" || host.hasSuffix(".localhost") { return .thisMac }
        if let zone = host.firstIndex(of: "%") { host = String(host[..<zone]) }
        var v4 = in_addr()
        if host.withCString({ inet_aton($0, &v4) }) == 1 {
            return kind(ipv4: UInt32(bigEndian: v4.s_addr))
        }
        var v6 = in6_addr()
        if host.withCString({ inet_pton(AF_INET6, $0, &v6) }) == 1 {
            return kind(ipv6: withUnsafeBytes(of: &v6) { Array($0) })
        }
        if !host.contains(".") { return .localNetwork }   // single-label names resolve on the LAN (or not at all)
        if localSuffixes.contains(where: { host.hasSuffix($0) }) { return .localNetwork }
        return .publicName
    }

    /// IPv4 address in host byte order.
    static func kind(ipv4 a: UInt32) -> Kind {
        let b0 = a >> 24, b1 = (a >> 16) & 0xff
        if b0 == 127 || a == 0 || b0 == 0 { return .thisMac }
        if b0 == 10 || (b0 == 172 && (16...31).contains(b1)) || (b0 == 192 && b1 == 168) { return .localNetwork }
        if b0 == 169 && b1 == 254 { return .localNetwork }
        if b0 == 100 && (64...127).contains(b1) { return .localNetwork }   // CGNAT, Tailscale addresses
        return .ipLiteral
    }

    static func kind(ipv6 b: [UInt8]) -> Kind {
        guard b.count == 16 else { return .ipLiteral }
        if b.allSatisfy({ $0 == 0 }) { return .thisMac }                                   // ::
        if b[0..<15].allSatisfy({ $0 == 0 }) && b[15] == 1 { return .thisMac }            // ::1
        if b[0..<10].allSatisfy({ $0 == 0 }) && b[10] == 0xff && b[11] == 0xff {           // ::ffff:a.b.c.d
            return kind(ipv4: UInt32(b[12]) << 24 | UInt32(b[13]) << 16 | UInt32(b[14]) << 8 | UInt32(b[15]))
        }
        if b[0..<12].allSatisfy({ $0 == 0 }) {                                             // ::a.b.c.d (deprecated)
            return kind(ipv4: UInt32(b[12]) << 24 | UInt32(b[13]) << 16 | UInt32(b[14]) << 8 | UInt32(b[15]))
        }
        if (b[0] & 0xfe) == 0xfc { return .localNetwork }                                  // fc00::/7 ULA (Tailscale fd7a:…)
        if b[0] == 0xfe && (b[1] & 0xc0) == 0x80 { return .localNetwork }                  // fe80::/10 link-local
        return .ipLiteral
    }

    /// True for an address a public host name must never resolve to (DNS rebinding, sec-web-6): this Mac, the local
    /// network or tailnet, 0/8, multicast, reserved and documentation ranges, NAT64/6to4 forms of those.
    static func isNonPublic(ipv4 a: UInt32) -> Bool {
        if kind(ipv4: a) != .ipLiteral { return true }
        let b0 = a >> 24, b1 = (a >> 16) & 0xff, b2 = (a >> 8) & 0xff
        if b0 >= 224 { return true }                                                       // multicast, reserved, broadcast
        if b0 == 192 && b1 == 0 && (b2 == 0 || b2 == 2) { return true }                    // 192.0.0/24, 192.0.2/24
        if b0 == 198 && (b1 == 18 || b1 == 19) { return true }                             // 198.18/15 benchmarking
        if b0 == 198 && b1 == 51 && b2 == 100 { return true }
        if b0 == 203 && b1 == 0 && b2 == 113 { return true }
        return false
    }

    static func isNonPublic(ipv6 b: [UInt8]) -> Bool {
        guard b.count == 16 else { return true }
        let k = kind(ipv6: b)
        if k != .ipLiteral { return true }
        if b[0] == 0xff { return true }                                                    // multicast
        if b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8 { return true }    // 2001:db8::/32
        if b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b && b[4..<12].allSatisfy({ $0 == 0 }) {   // 64:ff9b::/96 NAT64
            return isNonPublic(ipv4: UInt32(b[12]) << 24 | UInt32(b[13]) << 16 | UInt32(b[14]) << 8 | UInt32(b[15]))
        }
        if b[0] == 0x20 && b[1] == 0x02 {                                                  // 2002::/16 6to4
            return isNonPublic(ipv4: UInt32(b[2]) << 24 | UInt32(b[3]) << 16 | UInt32(b[4]) << 8 | UInt32(b[5]))
        }
        if b[0] == 0x01 && b[1] == 0x00 && b[2..<8].allSatisfy({ $0 == 0 }) { return true } // 100::/64 discard
        return false
    }

    /// Resolves `host` (blocking: call off the main thread) and returns nil when every address is public, else a short
    /// reason. A name that does not resolve is left to URLSession (it fails there).
    static func nonPublicResolution(of host: String) -> String? {
        if case .nonPublic(let reason) = lookup(host: host) { return reason }
        return nil
    }

    /// Resolves `host` (blocking: call off the main thread). Every address family is asked for (no AI_ADDRCONFIG), so an
    /// AAAA answer of ::1 behind a public A record still counts.
    static func lookup(host: String) -> Lookup {
        var hints = addrinfo(ai_flags: 0, ai_family: AF_UNSPEC, ai_socktype: SOCK_STREAM, ai_protocol: 0,
                             ai_addrlen: 0, ai_canonname: nil, ai_addr: nil, ai_next: nil)
        var result: UnsafeMutablePointer<addrinfo>?
        guard getaddrinfo(host, "443", &hints, &result) == 0, let first = result else { return .failed }
        defer { freeaddrinfo(first) }
        var cursor: UnsafeMutablePointer<addrinfo>? = first
        var any = false
        while let entry = cursor {
            if let address = entry.pointee.ai_addr {
                if entry.pointee.ai_family == AF_INET {
                    any = true
                    let a = address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
                    if isNonPublic(ipv4: a) { return .nonPublic("resolves to a private or reserved IPv4 address") }
                } else if entry.pointee.ai_family == AF_INET6 {
                    any = true
                    let bytes = address.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { pointer -> [UInt8] in
                        var a = pointer.pointee.sin6_addr
                        return withUnsafeBytes(of: &a) { Array($0) }
                    }
                    if isNonPublic(ipv6: bytes) { return .nonPublic("resolves to a private or reserved IPv6 address") }
                }
            }
            cursor = entry.pointee.ai_next
        }
        return any ? .publicOnly : .failed
    }
}

/// Capiz (sec-web-3, sec-net-5, sec-agent-3): what happens when page content asks to open a URL in the
/// default browser (a link click, target=_blank, window.open, `shell.openExternal`). Normal mode; the read-only
/// guard keeps its stricter refusal (`ReadOnlyGuard.evaluateExternalOpen`) in front of this.
enum ExternalOpenPolicy {
    enum Verdict: Equatable {
        /// Open without asking, but only when the name resolves to public addresses only (`afterLookup`), the link is
        /// exactly one of Capiz's own fixed addresses (sec-fix3/sec-fix4, `isFirstPartyLink`), and right after a user
        /// gesture (else ask).
        case open
        /// Ask with a native sheet that names the full URL; Cancel is the default.
        case confirm(String)
        /// Never open.
        case refuse(String)
    }

    static func evaluate(_ url: URL) -> Verdict {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "mailto" { return .open }
        guard scheme == "http" || scheme == "https" else { return .refuse("Only web and mail links open in the browser.") }
        if url.user != nil || url.password != nil || url.absoluteString.contains("@") && hasUserInfoSpelling(url) {
            return .refuse("Links with a user name or password in the address are not opened.")
        }
        guard let host = url.host, !host.isEmpty else { return .refuse("This link has no host.") }
        switch AddressClass.classify(host: host) {
        case .thisMac:
            return .confirm("This link points to a service on this Mac (\(host)). Opening it lets your browser talk to that service with its own saved sign-ins.")
        case .localNetwork:
            return .confirm("This link points to a device on your local network or tailnet (\(host)). Opening it lets your browser talk to that device with its own saved sign-ins.")
        case .ipLiteral:
            return .confirm("This link uses a raw IP address (\(host)) instead of a name.")
        case .publicName:
            if scheme == "http" { return .confirm("This link is not encrypted (plain http).") }
            // Security round 2 (rck-2): a public-looking name can still point here (nip.io, localtest.me, rebinding).
            if AddressClass.isKnownLocalResolvingName(host) {
                return .confirm("This link's name (\(host)) belongs to a service that points names at this Mac or your local network. Opening it lets your browser talk to that address with its own saved sign-ins.")
            }
            if let port = url.port, port != 443 {
                return .confirm("This link uses port \(port) instead of the usual one for https: it may lead to a service rather than a website.")
            }
            return .open
        }
    }

    /// Security round 2 (rck-2): the step after `.open`: Capiz resolved the name (off the main thread). A name that
    /// points at this Mac, the LAN or the tailnet, or one Capiz could not look up, asks first.
    /// Security round 3 (sec-fix3, rck2-3): a name with public addresses only opens without a sheet only for Capiz's own
    /// fixed links (`isFirstPartyLink`: exactly one of the addresses in `firstPartyURLs`, sec-fix4). Every other link came
    /// from Hermes (replies, tool output, provider, connection and plugin data) or a remote catalog, and a public https
    /// page can answer with a redirect to anywhere, including http://127.0.0.1:<port>/ or a router page, which the browser
    /// follows with its own sign-ins and Capiz never sees. Capiz does not fetch the link itself to find out (that would
    /// tell the site you looked, and a site can answer Capiz and the browser differently): it shows the full address and
    /// asks, Cancel being the default.
    static func afterLookup(url: URL, _ lookup: AddressClass.Lookup) -> Verdict {
        let host = url.host ?? ""
        switch lookup {
        case .publicOnly:
            if isFirstPartyLink(url) { return .open }
            return .confirm(untrustedLinkReason(url))
        case .nonPublic(let reason):
            return .confirm("This link's name (\(host)) \(reason): it points to this Mac, a device on your local network or tailnet. Opening it lets your browser talk to that address with its own saved sign-ins.")
        case .failed:
            return .confirm("Capiz could not check where this link's name (\(host)) points.")
        }
    }

    /// Capiz's own fixed links (its help pages), compared as whole addresses. sec-fix3 (rck2-3) matched a host and a
    /// path prefix; sec-fix4 (rck3-4) found that any link Hermes or a page supplied under that prefix then opened without
    /// a sheet, whatever its query, fragment or empty path segments said (`/docs/x?next=http://127.0.0.1:9119/`), so a
    /// redirect on that site would have reached a local service. Now only these exact strings count: the Help menu's
    /// docs link (native code, `ExternalOpener.openStudioLink`) and the page's fixed "use the desktop workspace from a
    /// browser" link (`Web/lib/hermes-webapp.mjs` WEBAPP_DOCS_URL, `sidepanel.html` #webappDocsLink). A link that comes
    /// from Hermes or a website and is not exactly one of them asks, like every other link.
    static let firstPartyURLs: Set<String> = [
        "https://hermes-agent.nousresearch.com/docs",
        "https://hermes-agent.nousresearch.com/docs/user-guide/desktop#use-the-desktop-workspace-from-a-browser",
    ]

    static func isFirstPartyLink(_ url: URL) -> Bool {
        guard url.scheme == "https", url.user == nil, url.password == nil, url.port == nil, url.query == nil,
              embeddedLocalTarget(url) == nil else { return false }
        return firstPartyURLs.contains(url.absoluteString)
    }

    static func untrustedLinkReason(_ url: URL) -> String {
        var text = "This link came from Hermes or a website, not from Capiz itself. Check the address before you open it: a website can also send your browser on to another address, including services on this Mac or your network."
        if let target = embeddedLocalTarget(url) {
            text += "\n\nThe address also names \(target), which points to this Mac or your local network: the site may forward your browser there."
        }
        return text + "\n\nSite: \(url.host ?? "?")"
    }

    /// sec-fix3 (rck2-3): a local address written inside a link's path, query or fragment (`?next=http://127.0.0.1:9119/`,
    /// `/redirect/192.168.1.1`, percent-encoded once or twice): the usual shape of an open redirect. A hint for the
    /// sheet only; the sheet is shown either way. nil when none is found.
    static func embeddedLocalTarget(_ url: URL) -> String? {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        var rest = (components.percentEncodedPath) + "?" + (components.percentEncodedQuery ?? "") + "#" + (components.percentEncodedFragment ?? "")
        for _ in 0..<2 { rest = rest.removingPercentEncoding ?? rest }
        let lower = rest.lowercased()
        func isLocal(_ rawHost: String) -> Bool {
            var host = rawHost
            if let colon = host.lastIndex(of: ":"), !host.hasPrefix("["), host.filter({ $0 == ":" }).count == 1 { host = String(host[..<colon]) }
            if host.isEmpty { return false }
            if AddressClass.isKnownLocalResolvingName(host) { return true }
            switch AddressClass.classify(host: host) {
            case .thisMac, .localNetwork: return true
            case .ipLiteral, .publicName: return false
            }
        }
        // 1. Every `//authority` after the link's own host.
        var searchStart = lower.startIndex
        while let range = lower.range(of: "//", range: searchStart..<lower.endIndex) {
            let authority = lower[range.upperBound...].prefix { !"/?#&;,'\"<> \\".contains($0) }
            let host = String(authority.split(separator: "@").last ?? "")
            if isLocal(host) { return host }
            searchStart = range.upperBound
        }
        // 2. Tokens that are unmistakably local wherever they stand: dotted-quad IPv4, [IPv6], localhost and local
        //    suffixes, names of services that point names at local addresses. (Bare words are not: "?page=2".)
        let separators = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyz0123456789.-:[]%_").inverted
        for token in lower.components(separatedBy: separators) where token.count >= 3 {
            let isDottedQuad = token.range(of: #"^\d{1,3}(\.\d{1,3}){3}(:\d{1,5})?$"#, options: .regularExpression) != nil
            let isBracketed = token.hasPrefix("[") && token.contains("]")
            let namesLocal = token == "localhost" || token.hasSuffix(".localhost")
                || (token.contains(".") && AddressClass.localSuffixes.contains { token.hasSuffix($0) })
                || AddressClass.isKnownLocalResolvingName(token)
            if isDottedQuad || namesLocal {
                if isLocal(token) { return token }
            } else if isBracketed, let close = token.firstIndex(of: "]") {
                let literal = String(token[...close])
                if isLocal(literal) { return literal }
            }
        }
        return nil
    }

    /// `http://a@b/` style user info that URL parsing may not expose as `user` (e.g. an encoded `%40` before the host).
    private static func hasUserInfoSpelling(_ url: URL) -> Bool {
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return true }
        return components.percentEncodedUser != nil || components.percentEncodedPassword != nil
    }
}

/// Capiz (sec-web-4, sec-build-11): which media-capture requests are granted. Only the microphone, only for the
/// app's own main frame, only right after a user gesture. Camera, screen and every other frame are denied.
enum MediaCapturePolicy {
    static func allows(isMicrophone: Bool, isMainFrame: Bool, originProtocol: String, originHost: String, recentGesture: Bool) -> Bool {
        isMicrophone && isMainFrame && originProtocol == AppOrigin.scheme && originHost == AppOrigin.host && recentGesture
    }
}

/// Security round 4 (sec-fix4, rck3-6): `shell.openPath` / `shell.reveal` take one activation each (a click, key press or
/// menu choice in a Capiz window, within `within` seconds); pure so the guard tests can check it.
enum ActivationRule {
    static func take(now: TimeInterval, lastActivation: TimeInterval, lastTaken: inout TimeInterval, within seconds: TimeInterval) -> Bool {
        guard now - lastActivation <= seconds, now >= lastActivation, lastActivation > lastTaken else { return false }
        lastTaken = lastActivation
        return true
    }

    /// sec-fix5 (rck4-3): the keys that activate a focused control: Return, keypad Enter, Space.
    static let activationKeyCodes: Set<UInt16> = [36, 76, 49]

    /// sec-fix5 (rck4-3): whether a key press is an activation (pressing a focused button with the keyboard): Return,
    /// keypad Enter or Space, not an auto-repeat, without Command, Control or Option (a shortcut counts through the menu
    /// item it chooses instead), and not while a text field, text area or editable area has focus (that is typing).
    /// Every other key press (typing in the composer, held keys, arrows, Tab, Escape) is not. sec-fix6 (rck5-6): "a
    /// focused control" includes nothing focused at all (the page body): native code can't tell them apart, and page
    /// script could focus a button of its own anyway.
    static func keyActivates(keyCode: UInt16, isRepeat: Bool, commandControlOrOption: Bool, textInputFocused: Bool) -> Bool {
        !isRepeat && !commandControlOrOption && !textInputFocused && activationKeyCodes.contains(keyCode)
    }
}

/// Security round 5 (sec-fix5, the strict rule): approval text that Capiz shows natively (the body of the "Waiting for
/// your approval" notification: the request's description or its command) keeps only printable ASCII. Every other
/// character (letters of other alphabets, look-alike quotes, right-to-left letters, hidden characters, tabs and line
/// breaks) is written as a visible marker naming its code points (`⟦U+0430 U+0440⟧`, `⟦U+202E⟧`, `⟦U+00A0 ×3⟧`): a banner
/// can't draw chips, and no list of look-alikes is needed. The marker brackets are themselves outside ASCII, so a
/// literal "⟦…⟧" in the text is marked too (`⟦U+27E6⟧`) and can't pass for one of Capiz's markers. Mirrors the
/// approval card's rule (Web/lib/text-safety.mjs, prompt-card.mjs).
enum StrictText {
    static let open: Unicode.Scalar = "\u{27E6}"
    static let close: Unicode.Scalar = "\u{27E7}"

    static func isPlainASCII(_ scalar: Unicode.Scalar) -> Bool { scalar.value >= 0x20 && scalar.value <= 0x7E }

    /// The text with every scalar outside printable ASCII replaced by a marker (a run of one scalar as `⟦U+X ×N⟧`, a
    /// mixed run naming up to `maxNames` code points, then `… +N`).
    static func marked(_ text: String, maxNames: Int = 6) -> String {
        var out = String.UnicodeScalarView()
        var run: [UInt32] = []
        func name(_ value: UInt32) -> String { String(format: "U+%04X", value) }
        func flush() {
            guard !run.isEmpty else { return }
            var label: String
            if Set(run).count == 1, run.count >= 3 {
                label = "\(name(run[0])) ×\(run.count)"
            } else {
                label = run.prefix(maxNames).map(name).joined(separator: " ")
                if run.count > maxNames { label += " … +\(run.count - maxNames)" }
            }
            out.append(open)
            out.append(contentsOf: label.unicodeScalars)
            out.append(close)
            run.removeAll()
        }
        for scalar in text.unicodeScalars {
            if isPlainASCII(scalar) { flush(); out.append(scalar) } else { run.append(scalar.value) }
        }
        flush()
        return String(out)
    }
}

/// Security round 7 (sec-fix7, rck6-1): the native mirror of `findHermesSites` (Web/lib/text-safety.mjs). Hermes can
/// delete a secret value WITH its quotes and line breaks before it shows an approval command, leaving no marker (its
/// mask_secret returns "" for a value made only of control characters), so the command shown can differ in structure
/// from the one that runs (https://github.com/NousResearch/hermes-agent/issues/176912). Every place where that may have
/// happened is a site: a secret-flag name exactly as Hermes matches it, a `-p` after `docker|podman|nerdctl login`, an
/// Azure key, a secret-named key with an empty value, a cookie assignment whose bare value is gone, an Authorization
/// header without a visible reference. The approval card draws a chip at each one; the "Waiting for your approval"
/// notice (whose body is the request's description or command) shows `⟦Hermes may have hidden text here⟧` there. The
/// patterns are the page's own sources, character for character (checked by the guard tests against
/// `HERMES_SITE_PATTERNS`, and on Hermes' real output: the same sites at the same UTF-16 offsets), run on the same folded
/// copy (ASCII A-Z lowercased; U+0130, U+0131 -> i, U+017F -> s, U+212A -> k).
enum HermesSites {
    struct Site: Equatable { let at: Int; let kind: String }

    static let marker = "\u{27E6}Hermes may have hidden text here\u{27E7}"

    private static let ws = #"\t\n\x0b\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff"#
    private static let end = #"(?![\s\S])"#
    private static let names = #"(?:password|passwd|passphrase|pass|token|api[-_]?key|apikey|client[-_]?secret|access[-_]?key|account[-_]?key|auth[-_]?token|session[-_]?token|secret|bearer|credential)s?"#
    private static let key = #"[a-z0-9_.\-]"#
    private static let token = #"[\x21\x23-\x26\x28-\x5f\x61-\x7e]"#
    private static var term: String { "[\(ws);&|)\\]},<>`]" }

    /// (kind, source, key group, tail) in the page's order.
    static let ruleSources: [(kind: String, source: String, key: Int, tail: String)] = [
        ("flag", #"(?:(?<![a-z0-9_-])--|(?<![a-z0-9_)}\]-])-)"# + names + #"(?![a-z0-9_"'-])"#, 0, "flag"),
        ("argv", #"(["'])--?"# + names + #"\1"#, 0, "comma"),
        ("azure", #"(?<![a-z0-9_])(?:accountkey|sharedaccesskey|sharedaccesssignature)(?=[ \t]*=)"#, 0, "equals"),
        ("empty", "(?<!\(key))(?=(\(key)+))\\1[ \\t]*=(?=\(end)|\(term)|([\"'])\\2|(?=(\\\\+))\\3([\"'])\\3\\4|[\"'](?:\(end)|\(term)))", 1, "quote"),
        ("empty", "([\"'])(?=(\(key)+))\\2\\1[ \\t]*:(?=([ \\t]*))\\3(?=\(end)|[\\r\\n;&|)\\]},]|([\"'])\\4|(?=(\\\\+))\\5([\"'])\\5\\6|[\"'](?:\(end)|[\(ws);&|)\\]},]))", 2, "quote"),
        ("empty", "(?<!\\\\)(?=(\\\\+))\\1([\"'])(?=(\(key)+))\\3\\1\\2[ \\t]*:(?=([ \\t]*))\\4(?=\(end)|[\\r\\n;&|)\\]},]|\\1\\2\\1\\2|\\1\\2(?:\(end)|[\(ws);&|)\\]},]))", 3, "quote"),
        ("empty", "(?<!\(key))(?=(\(key)+))\\1[ \\t]*:(?=([ \\t]*))\\2(?=\(end)|[\\r\\n;&|)\\]},]|([\"'])\\3|(?=(\\\\+))\\4([\"'])\\4\\5|[\"'](?:\(end)|[\(ws);&|)\\]},]))", 1, "quote"),
        ("auth", "(?:proxy-)?authorization[ \\t]*:(?![ \\t]*(?:`?[a-z][a-z0-9_.+-]{0,63}[ \\t]+)?(?:\\$[a-z_{(]|\\*{3}|\\u00ab|\\[redacted|<[a-z]|\\{\\{|%[a-z_(]|(?:process|import\\.meta)\\.env\\.|\(token){0,64}\\.\\.\\.))", 0, "auth"),
        ("empty", "(?<![a-z0-9_?&])(?:[a-z0-9]+_)*cookie[\(ws)]*=(?!=)[\(ws)]*(?=\(end)|[\(ws)\"'`\\\\;,&|<>()])", 0, "none"),
    ]
    static let loginSpanSource = "(?<![a-z0-9_])(?:docker|podman|nerdctl)[\(ws)]+login(?![a-z0-9_])[^\\n;|&]*"
    static let loginPSource = "(?<=[\(ws)])-p"
    static let argvLoginSpanSource = "([\"'])(?:docker|podman|nerdctl)\\1[\(ws)]*,[\(ws)]*\\1login\\1[^\\n\\])]*"
    static let beforeMarkerSource = "^(?:\\\\*[\"'])?(?:\\*{3}|\\[redacted|\\u00abredacted|\(token){0,64}\\.\\.\\.)"
    static let keyWordsSource = "key|pass|pw|token|secret|cred|auth|bearer|cookie|session|sig"

    // The sources are constants (the guard tests check that each compiles); should one fail anyway, it falls back to a
    // pattern that keeps the notice on the safe side: site rules then match everywhere, the marker exception nowhere.
    private static let everywhere = try! NSRegularExpression(pattern: "(?=[\\s\\S])|(?![\\s\\S])", options: [])
    private static let nowhere = try! NSRegularExpression(pattern: "(?!)", options: [])
    private static var failures = 0
    private static func compile(_ source: String, fallback: NSRegularExpression = everywhere) -> NSRegularExpression {
        if let re = try? NSRegularExpression(pattern: icuSource(source), options: []) { return re }
        failures += 1
        return fallback
    }

    /// The page's sources take a key atomically with `(?=(X))\N` (JavaScript has no atomic groups). ICU's start-of-match
    /// optimisation mishandles a backreference to a group captured inside a lookahead (`(?=(ap))\1i` finds nothing in
    /// "api"), so each such pair is compiled as the equivalent atomic group `(?>(X))`: the same group number, the same
    /// text, no backtracking into it. The parity test runs the result against the page on the whole fixture.
    static func icuSource(_ source: String) -> String {
        guard let pair = try? NSRegularExpression(pattern: #"\(\?=\(((?:\[[^\]]*\]|\\\\)[+*])\)\)\\[1-9]"#, options: []) else { return source }
        return pair.stringByReplacingMatches(in: source, options: [], range: NSRange(location: 0, length: (source as NSString).length),
                                             withTemplate: "(?>($1))")
    }
    private static let rules: [(kind: String, re: NSRegularExpression, key: Int, tail: String)] =
        ruleSources.map { ($0.kind, compile($0.source), $0.key, $0.tail) }
    private static let loginSpan = compile(loginSpanSource)
    private static let loginP = compile(loginPSource)
    private static let argvLoginSpan = compile(argvLoginSpanSource)
    private static let beforeMarker = compile(beforeMarkerSource, fallback: nowhere)
    private static let keyWords = compile(keyWordsSource)
    /// True when every pattern compiled (the guard tests check it).
    static var compiled: Bool {
        _ = (rules.count, loginSpan, loginP, argvLoginSpan, beforeMarker, keyWords)
        return failures == 0
    }

    /// The folded copy, UTF-16 unit for UTF-16 unit.
    static func fold(_ text: String) -> [unichar] {
        text.utf16.map { unit -> unichar in
            switch unit {
            case 0x41...0x5A: return unit + 0x20
            case 0x130, 0x131: return 0x69
            case 0x17F: return 0x73
            case 0x212A: return 0x6B
            default: return unit
            }
        }
    }

    private static func skipBlanks(_ f: [unichar], _ at: Int) -> Int {
        var i = at
        while i < f.count, f[i] == 0x20 || f[i] == 0x09 { i += 1 }
        return i
    }

    private static func valueAt(_ f: [unichar], _ end: Int, _ tail: String) -> Int {
        var at = end
        switch tail {
        case "flag", "equals", "comma":
            // A flag's value starts right after its '='; an Azure key's and an argv item's may follow blanks.
            at = skipBlanks(f, at)
            let sep: unichar = tail == "comma" ? 0x2C : 0x3D
            if at < f.count, f[at] == sep { at = tail == "flag" ? at + 1 : skipBlanks(f, at + 1) }
        case "auth":
            at = skipBlanks(f, at)
            var j = at
            if j < f.count, f[j] == 0x60 { j += 1 }
            if j < f.count, f[j] >= 0x61, f[j] <= 0x7A {
                var k = j + 1
                func wordUnit(_ u: unichar) -> Bool { (u >= 0x61 && u <= 0x7A) || (u >= 0x30 && u <= 0x39) || u == 0x5F || u == 0x2E || u == 0x2B || u == 0x2D }
                while k - j < 64, k < f.count, wordUnit(f[k]) { k += 1 }
                if k < f.count, f[k] == 0x20 || f[k] == 0x09 { at = skipBlanks(f, k) }
            }
        case "quote":
            var j = skipBlanks(f, at)
            while j < f.count, f[j] == 0x5C { j += 1 }
            if j < f.count, f[j] == 0x22 || f[j] == 0x27 { at = j + 1 }
        default:
            break
        }
        return at
    }

    /// Every site in `text` (UTF-16 offsets, sorted, at most one within two units), as `findHermesSites` finds them.
    static func find(_ text: String) -> [Site] {
        let f = fold(text)
        let folded = NSString(characters: f, length: f.count)
        let whole = NSRange(location: 0, length: folded.length)
        var sites: [Int: String] = [:]
        func add(_ at: Int, _ kind: String) {
            for d in -2...2 where sites[at + d] != nil { return }
            let rest = NSRange(location: min(at, folded.length), length: max(0, min(80, folded.length - at)))
            if beforeMarker.firstMatch(in: folded as String, options: [.anchored], range: rest) != nil { return }
            sites[at] = kind
        }
        for rule in rules {
            for m in rule.re.matches(in: folded as String, options: [], range: whole) {
                if rule.key > 0 {
                    let group = m.range(at: rule.key)
                    guard group.location != NSNotFound,
                          keyWords.firstMatch(in: folded as String, options: [], range: group) != nil else { continue }
                }
                add(valueAt(f, m.range.location + m.range.length, rule.tail), rule.kind)
            }
        }
        for span in loginSpan.matches(in: folded as String, options: [], range: whole) {
            for p in loginP.matches(in: folded as String, options: [], range: span.range) {
                add(skipBlanks(f, p.range.location + 2), "login")
            }
        }
        for span in argvLoginSpan.matches(in: folded as String, options: [], range: whole) {
            let quote = folded.substring(with: span.range(at: 1))
            let quoted = quote + "-p" + quote
            var search = span.range
            while true {
                let hit = folded.range(of: quoted, options: [.literal], range: search)
                if hit.location == NSNotFound { break }
                add(valueAt(f, hit.location + hit.length, "comma"), "argv")
                let next = hit.location + hit.length
                search = NSRange(location: next, length: span.range.location + span.range.length - next)
            }
        }
        return sites.keys.sorted().map { Site(at: $0, kind: sites[$0]!) }
    }

    /// The notice text with `marker` at every site; each piece between goes through `StrictText.marked` (so a literal
    /// "⟦" in the text is marked and can't pass for Capiz's marker).
    static func marked(_ text: String) -> String {
        let sites = find(text)
        guard !sites.isEmpty else { return StrictText.marked(text) }
        let ns = text as NSString
        var out = ""
        var last = 0
        for site in sites where site.at >= last && site.at <= ns.length {
            out += StrictText.marked(ns.substring(with: NSRange(location: last, length: site.at - last))) + marker
            last = site.at
        }
        out += StrictText.marked(ns.substring(from: last))
        return out
    }
}

/// Security round 3 (sec-fix3, rck2-1): the native mirror of `Web/lib/text-safety.mjs`. A character is suspicious by its
/// Unicode properties, not because it is on a list: every control but tab and line feed (Cc), format character (Cf),
/// private-use (Co) or unassigned code point (Cn, noncharacters included), line or paragraph separator (Zl, Zp), space
/// separator but U+0020 (Zs), default-ignorable code point and bidi control, plus the assigned characters that draw
/// nothing in the approval card's font (U+2800, U+1D159; sec-fix4, rck3-1: U+FFFC OBJECT REPLACEMENT CHARACTER and
/// U+16910, found by rendering every unmarked code point in the app's WebKit) and combining marks stacked five or more deep
/// on one character. (Swift strings never hold a lone surrogate.) Keep `extraBlanks` equal to `GLYPHLESS_CODE_POINTS` in
/// text-safety.mjs.
enum UnicodeSafety {
    static let extraBlanks: Set<UInt32> = [0x2800, 0x1D159, 0xFFFC, 0x16910]
    static let markStackMin = 5

    static func isSuspicious(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.value {
        case 0x09, 0x0A, 0x20: return false
        default: break
        }
        let properties = scalar.properties
        if properties.isDefaultIgnorableCodePoint || properties.isBidiControl { return true }
        switch properties.generalCategory {
        case .control, .format, .privateUse, .unassigned, .surrogate, .lineSeparator, .paragraphSeparator, .spaceSeparator:
            return true
        default:
            return extraBlanks.contains(scalar.value)
        }
    }

    /// A suspicious character that stands for a space or a line break (titles show one plain space instead).
    static func looksLikeSpace(_ scalar: Unicode.Scalar) -> Bool {
        guard scalar.value != 0x20 else { return false }
        switch scalar.properties.generalCategory {
        case .spaceSeparator, .lineSeparator, .paragraphSeparator: return true
        default: return false
        }
    }

    static func isMark(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .nonspacingMark, .spacingMark, .enclosingMark: return true
        default: return false
        }
    }

    /// Per scalar: suspicious, counting a run of `markStackMin` or more combining marks as suspicious too.
    static func flags(_ scalars: [Unicode.Scalar]) -> [Bool] {
        var flags = scalars.map(isSuspicious)
        var i = 0
        while i < scalars.count {
            guard !flags[i], isMark(scalars[i]) else { i += 1; continue }
            var j = i
            while j < scalars.count, !flags[j], isMark(scalars[j]) { j += 1 }
            if j - i >= markStackMin { for k in i..<j { flags[k] = true } }
            i = j
        }
        return flags
    }
}

/// Capiz (sec-agent-8): bidi overrides, isolates and zero-width characters can disguise a title or file name
/// (`invoice\u{202E}fdp.exe`). Removed from text Capiz shows natively (window title, notifications, menus). sec-fix3
/// (rck2-1): decided by `UnicodeSafety` (Unicode properties) instead of a list; Unicode spaces and line separators become
/// a plain space; tab and line feed are removed too (one-line native text).
enum DisplayText {
    static func strippingInvisibles(_ text: String) -> String {
        let scalars = Array(text.unicodeScalars)
        let flags = UnicodeSafety.flags(scalars)
        var out = String.UnicodeScalarView()
        for (index, scalar) in scalars.enumerated() {
            if scalar.value < 0x20 { continue }
            if flags[index] {
                if UnicodeSafety.looksLikeSpace(scalar) { out.append(" ") }
                continue
            }
            out.append(scalar)
        }
        return String(out)
    }

    /// One line for a notification or menu: like `strippingInvisibles`, but tabs and line breaks become spaces.
    static func singleLine(_ text: String) -> String {
        strippingInvisibles(text.replacingOccurrences(of: "\r\n", with: " ")
            .replacingOccurrences(of: "\n", with: " ").replacingOccurrences(of: "\t", with: " "))
    }

    static func isInvisibleControl(_ scalar: Unicode.Scalar) -> Bool {
        scalar.value < 0x20 || (UnicodeSafety.isSuspicious(scalar) && !UnicodeSafety.looksLikeSpace(scalar))
    }
}

/// Security round 2 (rck-4): `shell.openPath` types refused by their extension alone, decided from the path string as the
/// page gave it (before anything looks at the disk), so a missing and a present file get the same answer.
enum OpenPathRules {
    static let refusedOpenExtensions: Set<String> = [
        "app", "command", "tool", "terminal", "sh", "zsh", "bash", "csh", "ksh", "fish", "py", "pl", "rb",
        "workflow", "action", "scpt", "scptd", "applescript", "jar", "pkg", "mpkg", "prefpane", "saver", "kext",
        "plugin", "bundle", "framework", "dylib", "webloc", "inetloc", "fileloc", "url", "shortcut", "mobileconfig",
        "osax", "service", "qlgenerator", "mdimporter", "xpc", "systemextension", "appex", "configprofile",
    ]

    static func refusedTypeByName(_ ext: String) -> String? {
        let ext = ext.lowercased()
        if ext.isEmpty { return nil }
        if ReadOnlyGuard.openWebExtensions.contains(ext) { return "a web page (.\(ext))" }
        if ReadOnlyGuard.openArchiveExtensions.contains(ext) { return "an archive or installer (.\(ext))" }
        if refusedOpenExtensions.contains(ext) { return "an app, installer or script (.\(ext))" }
        return nil
    }
}

/// Security round 2 (rck-3): the Gatekeeper mark on files Capiz saves, written as the `com.apple.quarantine` extended
/// attribute itself: flags 0081 (downloaded, the value a browser download gets), the time in hex, the agent name, and no
/// event id. Going through the URL resource values (quarantine properties) made LaunchServices add a row to
/// ~/Library/Preferences/com.apple.LaunchServices.QuarantineEventsV2 for every save (outside the project folder).
enum QuarantineMark {
    static let attribute = "com.apple.quarantine"

    static func value(now: Date = Date()) -> String {
        String(format: "0081;%08x;Capiz;", UInt32(truncatingIfNeeded: Int64(now.timeIntervalSince1970)))
    }

    /// Sets the attribute on `path` (not following a symlink). Returns 0, or the errno.
    @discardableResult
    static func apply(toPath path: String, now: Date = Date()) -> Int32 {
        let rc = value(now: now).withCString { pointer in
            setxattr(path, attribute, pointer, strlen(pointer), 0, XATTR_NOFOLLOW)
        }
        return rc == 0 ? 0 : errno
    }
}
