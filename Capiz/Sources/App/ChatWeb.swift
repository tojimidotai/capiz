import Foundation
import Network
import Security

/// Fetches one page from the internet for Chat, or one picture of such a page. The only file of Capiz with `NWConnection`.
///
/// A stranger decides what a name leads to and where a redirect goes, so neither may ever lead to this Mac or to the home network. A name is
/// looked up once, every address that comes back has to be public, and the connection goes to exactly that address: a second lookup, which could
/// answer something else, does not happen. Only https on port 443, with a certificate for the name. Each redirect goes through all of this again, and so
/// does the second try for a page whose server had a bad moment.
/// No cookies, no proxy, nothing about the owner, and no word about the page a picture belongs to. The bytes are read by the helper process
/// (`ChatReading.webText`, `webPicture`), never here.
final class ChatWeb: ChatFetching {
    /// What a test replaces, because it may not ask the real internet. The app only ever uses `.internet`.
    struct Places {
        var resolve: (String) -> [ChatAddress]      // may block; empty: there is no such name
        var own: () -> [ChatNet]                    // the networks this Mac is in
        var isPublic: (ChatAddress, [ChatNet]) -> Bool
        var port: UInt16                            // where the connection goes. An address with a port other than 443 is refused all the same
        var anchor: SecCertificate?                 // nil: the certificates that macOS trusts
        var seconds: Double                         // for everything together, redirects too
        static let internet = Places(resolve: ChatAddress.lookUp, own: ChatNet.own, isPublic: ChatAddress.isPublic, port: 443, anchor: nil,
                                     seconds: ChatLimit.fetchSeconds)
    }

    private let places: Places
    private let reader: ChatReading
    /// A server that is down must not use up the time of the next address of the same name.
    private static let addressesTried = 3, connectSeconds = 5.0, againAfter = 1.0

    init(places: Places, reader: ChatReading) {
        self.places = places
        self.reader = reader
    }

    func page(_ url: URL) async -> Result<ChatPage, ChatError> {
        do {
            guard case (let target, .page(let data, let kind)) = try await fetch(url, .page, seconds: places.seconds) else { throw ChatError(.page_none) }
            let page = try await read(data, kind, at: target), asked = try ChatWebTarget(url)
            guard kind == .text || !ChatWebDoor.isAll(of: page, asked: asked, at: target) else { throw ChatError(.page_empty) }
            return .success(page)
        } catch {
            return .failure(error as? ChatError ?? ChatError(.page_none))
        }
    }

    func picture(_ url: URL) async -> Result<Data, ChatError> {
        do {
            let seconds = min(places.seconds, ChatLimit.webPictureSeconds)
            guard case (_, .picture(let data)) = try await fetch(url, .picture, seconds: seconds) else { throw ChatError(.page_none) }
            return .success(data)
        } catch {
            return .failure(error as? ChatError ?? ChatError(.page_none))
        }
    }

    // MARK: - The one way out

    /// For pages and for pictures: an address and every redirect of it go through all the walls.
    private func fetch(_ url: URL, _ want: ChatWebAnswer.Want, seconds: Double) async throws -> (ChatWebTarget, ChatWebAnswer.Outcome) {
        let end = DispatchTime.now() + seconds
        var target = try ChatWebTarget(url), mayAgain = want == .page           // without one picture there are others
        for _ in 0...ChatLimit.redirects {
            let outcome: ChatWebAnswer.Outcome
            do { outcome = try await visit(target, want, until: end) } catch ChatWebMiss.broke where mayAgain && DispatchTime.now() + ChatWeb.againAfter < end {
                mayAgain = false
                try await Task.sleep(nanoseconds: UInt64(ChatWeb.againAfter * 1e9))
                outcome = try await visit(target, want, until: end)
            }
            guard case .moved(let place) = outcome else { return (target, outcome) }
            target = try target.next(place)
        }
        throw ChatError(.page_none)
    }

    private func visit(_ target: ChatWebTarget, _ want: ChatWebAnswer.Want, until end: DispatchTime) async throws -> ChatWebAnswer.Outcome {
        let places = self.places
        let addresses = try await ChatWebOnce<[ChatAddress]>.wait(until: end) { once in
            DispatchQueue.global(qos: .userInitiated).async { once.give(.success(places.resolve(target.name))) }
        }
        let own = places.own()
        // Without a network a name has no address either.
        let isOnline = own.contains(where: \.leadsOut)
        guard !addresses.isEmpty else { throw ChatError(isOnline ? .page_none : .offline) }
        // All of them, not only the one that is used: a name that also leads home is not a page of the internet.
        guard addresses.allSatisfy({ places.isPublic($0, own) }) else { throw ChatError(.page_private) }
        var isSilent = false
        for address in addresses.prefix(ChatWeb.addressesTried) {
            do {
                let line = ChatWebLine(target, want, address, port: places.port, anchor: places.anchor)
                return try await ChatWebOnce<ChatWebAnswer.Outcome>.wait(until: end) { line.start($0, connectSeconds: ChatWeb.connectSeconds) }
            } catch ChatWebLine.Miss.noWay { continue } catch ChatWebLine.Miss.silent { isSilent = true }
        }
        guard isOnline else { throw ChatError(.offline) }
        throw isSilent ? ChatError(.page_slow) : ChatWebMiss.broke
    }

    @MainActor private func read(_ data: Data, _ kind: ChatWebKind, at target: ChatWebTarget) async throws -> ChatPage {
        try Task.checkCancellation()
        let found = await reader.webText(data, kind: kind)
        try Task.checkCancellation()
        switch found {
        case .failure(let error): throw [.page_kind, .page_empty, .file_guard].contains(error.code) ? ChatError(error.code) : ChatError(.page_none)
        case .success(let (title, text, pictures)):
            guard ChatField.hasLetter(text) else { throw ChatError(.page_none) }
            return ChatPage(url: target.url, title: ChatText.line(title, ChatLimit.sourceTitle), text: ChatText.whole(text), pictures: target.pictures(pictures))
        }
    }
}

/// The server had a bad moment, or the connection broke: the same page may be asked for once more. Everything else would only end the same way again.
enum ChatWebMiss: Error { case broke }

/// Pages that say "ok" and show nothing of what was asked for: only a frame that a program would fill, a sign-in page, or a check whether a person is there.
enum ChatWebDoor {
    /// How the title of such a check or a sign-in page begins; the name of the site stands behind it.
    private static let titles = ["just a moment", "one moment, please", "client challenge", "attention required", "access denied", "access to this page has been denied", "robot check",
                                 "are you a robot", "security check", "security verification", "human verification", "verify you are human", "verifying you are human", "checking your browser",
                                 "pardon our interruption", "ddos-guard", "log in", "login", "sign in"]
    /// A page that has one of these titles and more text than this is about it.
    private static let little = 1_000
    private static let places: Set<String> = ["login", "log-in", "signin", "sign-in", "authwall", "captcha"], hosts = places.union(["accounts", "consent"])

    static func isAll(of page: ChatPage, asked: ChatWebTarget, at target: ChatWebTarget) -> Bool {
        let letters = page.text.utf16.count, title = page.title.lowercased()
        if letters < ChatLimit.thinPage || letters < little && (titles.contains(where: title.hasPrefix) || title.contains("log in or sign up")) { return true }
        return asked != target && leads(target) && !leads(asked)
    }

    /// "https://accounts.one.example/…", "https://one.example/login.php?next=…"
    private static func leads(_ target: ChatWebTarget) -> Bool {
        target.path.prefix { $0 != "?" }.lowercased().split(separator: "/").contains { places.contains(String($0.prefix { $0 != "." })) }
            || hosts.contains(String(target.name.prefix { $0 != "." }))
    }
}

// MARK: - Which address

/// An address of the web that may be asked. Name and path are taken apart once, and the same two are looked up, connected to and sent.
struct ChatWebTarget: Equatable {
    let name: String                    // small letters, as a server gets them ("xn--…")
    let path: String                    // with what stands behind "?", never empty
    var url: String { "https://\(name)\(path)" }

    /// `http` is tried as https, but only here: a page that leads from https to http is not followed.
    init(_ url: URL) throws { try self.init(url, schemes: ["https", "http"]) }

    /// Where a redirect leads. A `Location` may be only a path.
    func next(_ place: String) throws -> ChatWebTarget { try from(place, schemes: ["https"]) }

    /// The pictures that this page names, with whole addresses, as far as `ChatFetching.picture` would take them. What a name leads to is checked there.
    func pictures(_ named: [ChatWebImage]) -> [ChatWebImage] {
        var out: [(key: String, image: ChatWebImage)] = []
        for image in named {
            guard let target = try? from(image.url, schemes: ["https", "http"]), target != self else { continue }
            if let at = out.firstIndex(where: { $0.key == target.pictureKey }) {
                if out[at].image.alt.isEmpty { out[at].image.alt = image.alt }
            } else if out.count < ChatLimit.webPictureOffers {
                out.append((target.pictureKey, ChatWebImage(url: target.url, alt: image.alt, w: image.w, h: image.h)))
            }
        }
        return out.map(\.image)
    }

    /// The same for one picture in several sizes: "photo-1024x683.jpg?w=640" is "photo.jpg".
    private var pictureKey: String {
        let file = String(path.prefix { $0 != "?" })
        guard let end = file.range(of: "([-_][0-9]{2,4}x[0-9]{2,4})?\\.(jpe?g|png|webp|gif|avif)$", options: [.regularExpression, .caseInsensitive]) else { return url }
        return name + file[..<end.lowerBound]
    }

    private func from(_ place: String, schemes: [String]) throws -> ChatWebTarget {
        guard let base = URL(string: url), let next = URL(string: place, relativeTo: base)?.absoluteURL else { throw ChatError(.page_none) }
        return try ChatWebTarget(next, schemes: schemes)
    }

    private init(_ url: URL, schemes: [String]) throws {
        guard url.absoluteString.utf16.count <= ChatLimit.url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: true),
              schemes.contains(parts.scheme?.lowercased() ?? ""), parts.percentEncodedUser == nil, parts.percentEncodedPassword == nil,
              var name = parts.encodedHost?.lowercased(), !name.isEmpty else { throw ChatError(.page_none) }
        if name.hasSuffix(".") { name.removeLast() }
        switch AddressClass.classify(host: name) {
        case .thisMac, .localNetwork: throw ChatError(.page_private)
        case .ipLiteral: throw ChatError(.page_none)
        case .publicName: break
        }
        guard parts.port == nil || parts.port == 443, ChatWebTarget.isName(name) else { throw ChatError(.page_none) }
        let path = (parts.percentEncodedPath.isEmpty ? "/" : parts.percentEncodedPath) + (parts.percentEncodedQuery.map { "?" + $0 } ?? "")
        // It goes into the request as it is: a line break would be a second request.
        guard path.hasPrefix("/"), path.utf8.allSatisfy({ (33...126).contains($0) }) else { throw ChatError(.page_none) }
        self.name = name
        self.path = path
        guard self.url.utf16.count <= ChatLimit.url else { throw ChatError(.page_none) }        // one more letter than "http"
    }

    /// Letters with at least one dot. The last part of a real name is never a number: "1.2.3.0x4" is one more way to write an address.
    private static func isName(_ name: String) -> Bool {
        let labels = name.split(separator: ".", omittingEmptySubsequences: false)
        guard name.utf8.count <= 253, labels.count > 1, let last = labels.last?.utf8.first, (97...122).contains(last) else { return false }
        return labels.allSatisfy { label in
            (1...63).contains(label.utf8.count) && label.utf8.allSatisfy { (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95 }
        }
    }
}

/// An IPv4 or IPv6 address: its 4 or 16 bytes.
struct ChatAddress: Hashable {
    let bytes: [UInt8]

    init?(_ text: String) {
        // macOS would take "fe80::1%en0" too, and hide the number of the interface among the bytes.
        guard !text.contains("%") else { return nil }
        var four = in_addr(), six = in6_addr()
        if inet_pton(AF_INET, text, &four) == 1 { bytes = withUnsafeBytes(of: &four) { Array($0) }
        } else if inet_pton(AF_INET6, text, &six) == 1 { bytes = withUnsafeBytes(of: &six) { Array($0) }
        } else { return nil }
    }

    init?(_ address: UnsafePointer<sockaddr>?) {
        guard let address else { return nil }
        switch Int32(address.pointee.sa_family) {
        case AF_INET: bytes = UnsafeRawPointer(address).withMemoryRebound(to: sockaddr_in.self, capacity: 1) { withUnsafeBytes(of: $0.pointee.sin_addr) { Array($0) } }
        case AF_INET6: bytes = UnsafeRawPointer(address).withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { withUnsafeBytes(of: $0.pointee.sin6_addr) { Array($0) } }
        default: return nil
        }
    }

    var host: NWEndpoint.Host? {
        bytes.count == 4 ? IPv4Address(Data(bytes)).map { .ipv4($0) } : IPv6Address(Data(bytes)).map { .ipv6($0) }
    }

    func isAt(_ host: NWEndpoint.Host) -> Bool {
        switch host {
        case .ipv4(let found): return found.rawValue == Data(bytes)
        case .ipv6(let found): return found.rawValue == Data(bytes)
        default: return false
        }
    }

    /// All addresses of a name, of both kinds, also the ones that this Mac has no way to. Blocks.
    static func lookUp(_ name: String) -> [ChatAddress] {
        var hints = addrinfo(), list: UnsafeMutablePointer<addrinfo>?
        hints.ai_socktype = SOCK_STREAM
        guard getaddrinfo(name, nil, &hints, &list) == 0, let list else { return [] }
        defer { freeaddrinfo(list) }
        return sequence(first: list, next: \.pointee.ai_next).compactMap { ChatAddress($0.pointee.ai_addr) }
    }

    /// An address out in the internet that can belong to a web server. For IPv6 only what is handed out at all (2000::/3), so everything that has a
    /// special meaning is out by itself; the exceptions inside it are the ways to write an IPv4 address in IPv6, and ranges for tests.
    /// `AddressClass` is the check that the rest of Capiz uses. It has to agree.
    static func isPublic(_ address: ChatAddress, own: [ChatNet]) -> Bool {
        let b = address.bytes
        guard !own.contains(where: { $0.holds(address) }) else { return false }
        if b.count == 4 {
            return !ChatNet.special4.contains { $0.holds(address) } && !AddressClass.isNonPublic(ipv4: b.reduce(0) { $0 << 8 | UInt32($1) })
        }
        // Two more ways to put an IPv4 address inside: ISATAP, and a home router that translates with a range of its own.
        if [0, 2].contains(b[8]), b[9...11] == [0, 0x5E, 0xFE] { return false }
        if b[8...11].allSatisfy({ $0 == 0 }), ChatNet.home4.contains(where: { $0.holds(ChatAddress(bytes: Array(b[12...]))) }) { return false }
        return ChatNet.global6.holds(address) && !ChatNet.special6.contains { $0.holds(address) } && !AddressClass.isNonPublic(ipv6: b)
    }

    private init(bytes: [UInt8]) { self.bytes = bytes }
}

/// A range of addresses, "10.0.0.0/8".
struct ChatNet {
    let first: ChatAddress
    let bits: Int

    init(_ first: ChatAddress, _ bits: Int) { self.first = first; self.bits = bits }
    /// For the tables below and for tests: ends the program if the text is wrong.
    init(_ text: String) {
        let parts = text.split(separator: "/")
        self.init(ChatAddress(String(parts[0]))!, Int(parts[1])!)
    }

    func holds(_ address: ChatAddress) -> Bool {
        guard address.bytes.count == first.bytes.count else { return false }
        return zip(address.bytes, first.bytes).enumerated().allSatisfy { at, pair in
            let left = min(8, max(0, bits - at * 8))
            return (pair.0 ^ pair.1) >> (8 - left) == 0
        }
    }

    /// Home networks and this Mac.
    static let home4 = ["10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16"].map { ChatNet($0) }
    /// The list of special ranges of IANA, also the few that are reachable: no page is there.
    static let special4 = home4 + ["0.0.0.0/8", "192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24", "192.52.193.0/24", "192.88.99.0/24", "192.175.48.0/24",
                                   "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4"].map { ChatNet($0) }
    static let global6 = ChatNet("2000::/3")
    /// Teredo and other protocols (2001::/23), examples, 6to4, an old test network, name servers for nothing.
    static let special6 = ["2001::/23", "2001:db8::/32", "2002::/16", "2620:4f:8000::/48", "3ffe::/16", "3fff::/20"].map { ChatNet($0) }

    /// Every network this Mac is in now, for each of its addresses. With IPv6 all devices at home have public addresses, so these tell them apart.
    /// 56 bits and not 64: that is what a home usually gets, and a guest network or a second router has another 64.
    /// For IPv4 what the interface says, but at most the size of a big company: a tunnel can claim half of the internet.
    static func own() -> [ChatNet] {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0, let list else { return [] }
        defer { freeifaddrs(list) }
        return sequence(first: list, next: \.pointee.ifa_next).compactMap { entry in
            guard let address = ChatAddress(entry.pointee.ifa_addr) else { return nil }
            return ChatNet(address, mask: address.bytes.count == 4 ? ChatAddress(entry.pointee.ifa_netmask) : nil)
        }
    }

    init(_ address: ChatAddress, mask: ChatAddress?) {
        let bits = mask.map { $0.bytes.reduce(0) { $0 + $1.nonzeroBitCount } } ?? 32
        self.init(address, address.bytes.count == 16 ? 56 : bits < 16 ? 32 : bits)
    }

    /// An address with which this Mac can reach others: not itself, and not one that it gave itself because there is no network.
    var leadsOut: Bool {
        first.bytes.count == 4 ? !["0.0.0.0/8", "127.0.0.0/8", "169.254.0.0/16"].contains { ChatNet($0).holds(first) } : ChatNet.global6.holds(first)
    }
}

// MARK: - Waiting

/// A result that comes once: from the work, from the clock, or because the task was cancelled. What comes later is thrown away.
/// Any thread; `lock` guards everything in it.
final class ChatWebOnce<Value>: @unchecked Sendable {
    private let lock = NSLock()
    private var waiting: CheckedContinuation<Value, Error>?
    private var result: Result<Value, Error>?
    private var cleanUp: (() -> Void)?

    static func wait(until end: DispatchTime, _ start: @escaping (ChatWebOnce) -> Void) async throws -> Value {
        let once = ChatWebOnce()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                guard once.begin(continuation) else { return }
                DispatchQueue.global().asyncAfter(deadline: end) { [weak once] in once?.give(.failure(ChatError(.page_slow))) }
                start(once)
            }
        } onCancel: { once.give(.failure(CancellationError())) }
    }

    func give(_ new: Result<Value, Error>) {
        lock.lock()
        guard result == nil else { return lock.unlock() }
        result = new
        let (waiting, cleanUp) = (self.waiting, self.cleanUp)
        (self.waiting, self.cleanUp) = (nil, nil)
        lock.unlock()
        cleanUp?()
        waiting?.resume(with: new)
    }

    /// Runs as soon as there is a result, at once if there is one already.
    func atEnd(_ work: @escaping () -> Void) {
        lock.lock()
        let late = result != nil
        if !late { cleanUp = work }
        lock.unlock()
        if late { work() }
    }

    private func begin(_ continuation: CheckedContinuation<Value, Error>) -> Bool {
        lock.lock()
        let early = result
        if early == nil { waiting = continuation }
        lock.unlock()
        if let early { continuation.resume(with: early) }
        return early == nil
    }
}

// MARK: - The connection

/// One request on one connection to one address that was checked.
private final class ChatWebLine {
    /// Nobody was reached at this address, so the next one of the same name may be tried. `silent`: nobody even said no.
    enum Miss: Error { case noWay, silent }

    private let target: ChatWebTarget
    private let want: ChatWebAnswer.Want
    private let address: ChatAddress
    private let port: UInt16
    private let anchor: SecCertificate?
    private let queue = DispatchQueue(label: "capiz.chat.web")
    private var answer: ChatWebAnswer
    private var isReady = false

    init(_ target: ChatWebTarget, _ want: ChatWebAnswer.Want, _ address: ChatAddress, port: UInt16, anchor: SecCertificate?) {
        self.target = target
        self.want = want
        answer = ChatWebAnswer(want)
        self.address = address
        self.port = port
        self.anchor = anchor
    }

    func start(_ once: ChatWebOnce<ChatWebAnswer.Outcome>, connectSeconds: Double) {
        guard let host = address.host, let port = NWEndpoint.Port(rawValue: port) else { return once.give(.failure(Miss.noWay)) }
        let connection = NWConnection(host: host, port: port, using: parameters())
        connection.stateUpdateHandler = { state in
            switch state {
            case .ready: self.ask(connection, once)
            case .waiting(let error), .failed(let error):
                // A certificate that is not good is an answer too: no other address is tried, and nothing is asked again.
                guard case .posix = error else { return once.give(.failure(ChatError(.page_none))) }
                once.give(.failure(self.isReady ? ChatWebMiss.broke : Miss.noWay))
            case .cancelled: connection.stateUpdateHandler = nil
            default: break
            }
        }
        queue.asyncAfter(deadline: .now() + connectSeconds) { if !self.isReady { once.give(.failure(Miss.silent)) } }
        connection.start(queue: queue)
        // The handlers hold this object and the connection until then, and every result brings it.
        once.atEnd { connection.cancel() }
    }

    private func parameters() -> NWParameters {
        let tls = NWProtocolTLS.Options(), options = tls.securityProtocolOptions, name = target.name, anchor = self.anchor
        sec_protocol_options_set_tls_server_name(options, name)
        sec_protocol_options_add_tls_application_protocol(options, "http/1.1")
        sec_protocol_options_set_min_tls_protocol_version(options, .TLSv12)
        // A resumed connection could skip the check below, and it would tell the server that the same person is back.
        sec_protocol_options_set_tls_resumption_enabled(options, false)
        sec_protocol_options_set_tls_tickets_enabled(options, false)
        sec_protocol_options_set_verify_block(options, { _, trust, done in
            done(ChatWebTrust.accepts(sec_trust_copy_ref(trust).takeRetainedValue(), name: name, anchor: anchor))
        }, DispatchQueue.global(qos: .userInitiated))
        let parameters = NWParameters(tls: tls)
        parameters.preferNoProxies = true
        return parameters
    }

    private func ask(_ connection: NWConnection, _ once: ChatWebOnce<ChatWebAnswer.Outcome>) {
        guard !isReady else { return }
        isReady = true
        // A proxy or a translation of macOS on the way would mean that somebody else chose the address.
        guard case .hostPort(let host, let port)? = connection.currentPath?.remoteEndpoint, port.rawValue == self.port, address.isAt(host) else {
            return once.give(.failure(ChatError(.page_none)))
        }
        connection.send(content: Data(ChatWebLine.request(target, want).utf8), completion: .contentProcessed { error in
            if error != nil { once.give(.failure(ChatWebMiss.broke)) }
        })
        receive(connection, once)
    }

    private func receive(_ connection: NWConnection, _ once: ChatWebOnce<ChatWebAnswer.Outcome>) {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 1 << 16) { data, _, isComplete, error in
            do {
                if let data { try self.answer.take(data) }
                if isComplete, error == nil { try self.answer.end() }
                if let outcome = self.answer.outcome { return once.give(.success(outcome)) }
                guard error == nil, !isComplete else { throw ChatWebMiss.broke }
                self.receive(connection, once)
            } catch { once.give(.failure(error)) }
        }
    }

    /// The same for everybody: what a server learns is the address of this internet connection and the page or picture.
    static func request(_ target: ChatWebTarget, _ want: ChatWebAnswer.Want) -> String {
        ["GET \(target.path) HTTP/1.1", "Host: \(target.name)",
         "User-Agent: Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
         "Accept: \(want.rawValue)", "Accept-Encoding: identity", "Connection: close"]
            .joined(separator: "\r\n") + "\r\n\r\n"
    }
}

enum ChatWebTrust {
    /// A certificate for this name, from somebody macOS trusts (in tests: this one certificate).
    static func accepts(_ trust: SecTrust, name: String, anchor: SecCertificate?) -> Bool {
        guard prepare(trust, name: name) else { return false }
        if let anchor {
            guard SecTrustSetAnchorCertificates(trust, [anchor] as CFArray) == errSecSuccess, SecTrustSetAnchorCertificatesOnly(trust, true) == errSecSuccess else { return false }
        }
        return SecTrustEvaluateWithError(trust, nil)
    }

    /// Nothing may be loaded for the check: a certificate can name an address for its missing half, and macOS would ask there, also on this Mac.
    static func prepare(_ trust: SecTrust, name: String) -> Bool {
        SecTrustSetPolicies(trust, SecPolicyCreateSSL(true, name as CFString)) == errSecSuccess && SecTrustSetNetworkFetchAllowed(trust, false) == errSecSuccess
    }
}

// MARK: - The answer

/// An answer in HTTP/1.1, put together piece by piece. Pure. Anything unusual is an error: a page less is no harm.
struct ChatWebAnswer {
    /// What is asked for, as the request says it. AVIF is taken if it comes, but not asked for: many servers would then send nothing else, and it is the
    /// format with the largest and youngest reader.
    enum Want: String {
        case page = "text/html, application/xhtml+xml, text/plain, text/markdown, application/json"
        case picture = "image/jpeg, image/png, image/webp, image/gif"
        var bytes: Int { self == .page ? ChatLimit.fetchBytes : ChatLimit.webPictureBytes }
    }
    enum Outcome: Equatable { case moved(String), page(Data, ChatWebKind), picture(Data) }
    /// nil: there is more to come.
    private(set) var outcome: Outcome?

    private enum Part { case status, headers, size, chunk(Int), chunkEnd, length(Int), rest }
    private static let headBytes = 64 << 10, sizeLine = 256

    private let want: Want
    private var part = Part.status
    private var status = 0
    private var headers: [String: String] = [:]
    private var kind = ChatWebKind.html
    private var body = Data()
    private var waiting: [UInt8] = []
    private var looked = 0              // so many bytes of `waiting` have no line end
    private var head = 0, all = 0

    init(_ want: Want) { self.want = want }

    mutating func take(_ data: Data) throws {
        guard outcome == nil else { return }
        all += data.count
        // Sizes and line ends of the chunks come on top of the page. Pieces of one byte each would otherwise be endless work.
        guard all <= 2 * want.bytes else { throw ChatError(.page_none) }
        waiting += data
        var at = 0
        while outcome == nil, let next = try step(at) { at = next }
        waiting.removeFirst(at)
    }

    /// The other side has closed. Only an answer that never said how long it is may end like this.
    mutating func end() throws {
        guard outcome == nil else { return }
        guard case .rest = part else { throw ChatWebMiss.broke }
        try finish()
    }

    /// Reads one line or one piece from `at`, and says where the next one starts; nil: not enough bytes yet.
    private mutating func step(_ at: Int) throws -> Int? {
        switch part {
        case .status:
            guard let (line, next) = try line(at, most: ChatWebAnswer.headBytes) else { return nil }
            let words = line.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: false)
            guard words.count >= 2, ["HTTP/1.1", "HTTP/1.0"].contains(words[0]), words[1].utf8.count == 3, let code = Int(words[1]), code >= 100 else { throw ChatError(.page_none) }
            status = code
            try count(next - at)
            part = .headers
            return next
        case .headers:
            guard let (line, next) = try line(at, most: ChatWebAnswer.headBytes) else { return nil }
            try count(next - at)
            if !line.isEmpty { try add(line) } else if status < 200 { (part, headers) = (.status, [:]) } else { try begin() }
            return next
        case .size:
            guard let (line, next) = try line(at, most: ChatWebAnswer.sizeLine) else { return nil }
            let digits = line.prefix { $0 != ";" }.trimmingCharacters(in: .whitespaces)
            guard (1...8).contains(digits.utf8.count), digits.utf8.allSatisfy({ isxdigit(Int32($0)) != 0 }), let size = Int(digits, radix: 16) else { throw ChatError(.page_none) }
            if size == 0 { try finish() } else { try room(size); part = .chunk(size) }
            return next
        case .chunk(let left): return keep(at, left).map { part = $1 == 0 ? .chunkEnd : .chunk($1); return $0 }
        case .chunkEnd:
            guard let (line, next) = try line(at, most: 2) else { return nil }
            guard line.isEmpty else { throw ChatError(.page_none) }
            part = .size
            return next
        case .length(let left):
            guard let (next, more) = keep(at, left) else { return nil }
            part = .length(more)
            if more == 0 { try finish() }
            return next
        case .rest:
            try room(waiting.count - at)
            return keep(at, .max)?.0
        }
    }

    /// A line without its end, and where the next one starts.
    private mutating func line(_ at: Int, most: Int) throws -> (String, Int)? {
        guard let end = waiting[(at + looked)...].firstIndex(of: 10) else {
            looked = waiting.count - at
            if looked > most { throw ChatError(.page_none) }
            return nil
        }
        looked = 0
        guard end - at <= most else { throw ChatError(.page_none) }
        let line = waiting[at..<end]
        return (String(decoding: line.last == 13 ? line.dropLast() : line, as: UTF8.self), end + 1)
    }

    /// Takes what is there, at most `left`. Gives the next place and how much is missing.
    private mutating func keep(_ at: Int, _ left: Int) -> (Int, Int)? {
        let size = min(left, waiting.count - at)
        guard size > 0 else { return nil }
        body.append(contentsOf: waiting[at..<at + size])
        return (at + size, left - size)
    }

    private func room(_ size: Int) throws { guard size <= want.bytes - body.count else { throw ChatError(.page_none) } }

    private mutating func count(_ size: Int) throws {
        head += size
        guard head <= ChatWebAnswer.headBytes else { throw ChatError(.page_none) }
    }

    private mutating func add(_ line: String) throws {
        guard let colon = line.firstIndex(of: ":"), colon > line.startIndex, !line[..<colon].contains(where: \.isWhitespace) else { throw ChatError(.page_none) }
        let name = line[..<colon].lowercased(), value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        // Two different lengths, or two places to go: there is no right one.
        if ["content-length", "transfer-encoding", "content-encoding", "content-type", "location"].contains(name), let old = headers[name], old != value { throw ChatError(.page_none) }
        headers[name] = value
    }

    /// All headers are there: what is this, and how does it end?
    private mutating func begin() throws {
        if [301, 302, 303, 307, 308].contains(status) {
            guard let place = headers["location"], !place.isEmpty else { throw ChatError(.page_none) }
            outcome = .moved(place)
            return
        }
        switch status {
        case 200: break
        case 404, 410: throw ChatError(.page_gone)
        case 401, 402, 403, 407, 429, 451, 999: throw ChatError(.page_refused)      // 999: how a large site says that it wants no programs
        case 500...599: throw ChatWebMiss.broke
        default: throw ChatError(.page_none)
        }
        guard ["", "identity"].contains(headers["content-encoding"]?.lowercased() ?? "") else { throw ChatError(.page_none) }
        if want == .page {
            switch type {
            case "text/html", "application/xhtml+xml": kind = .html
            case "text/plain", "text/markdown", "text/x-markdown", "application/json": kind = .text
            default: throw ChatError(.page_kind)
            }
        }
        if let coding = headers["transfer-encoding"] {
            guard coding.lowercased() == "chunked" else { throw ChatError(.page_none) }
            part = .size
        } else if let length = headers["content-length"] {
            guard (1...10).contains(length.utf8.count), length.utf8.allSatisfy({ (48...57).contains($0) }), let size = Int(length) else { throw ChatError(.page_none) }
            try room(size)
            part = .length(size)
            if size == 0 { try finish() }
        } else { part = .rest }
    }

    private var type: String { (headers["content-type"] ?? "").prefix { $0 != ";" }.trimmingCharacters(in: .whitespaces).lowercased() }

    private mutating func finish() throws {
        guard !body.isEmpty else { throw ChatError(want == .page ? .page_empty : .page_none) }
        guard want == .picture else { outcome = .page(type == "application/xhtml+xml" ? ChatWebAnswer.asXML(readable()) : readable(), kind); return }
        guard ChatWebAnswer.isPicture([UInt8](body.prefix(64))) else { throw ChatError(.page_kind) }
        outcome = .picture(body)
    }

    /// In such a page "<script/>" is a whole tag. Only the headers may have said what it is, and the reader does not see them.
    private static func asXML(_ page: Data) -> Data {
        let head = page.starts(with: [0xEF, 0xBB, 0xBF]) ? 3 : 0, rest = page.dropFirst(head)
        guard rest.first == UInt8(ascii: "<"), !rest.starts(with: Data("<?xml".utf8)) else { return page }
        return page.prefix(head) + Data("<?xml version=\"1.0\"?>".utf8) + rest
    }

    /// By its first bytes. What the server says about a picture counts for nothing. An SVG is none: it is a page that can have a program in it.
    private static func isPicture(_ head: [UInt8]) -> Bool {
        if [.jpeg, .png, .webp, .gif].contains(DropPolicy.content(head)) { return true }
        // AVIF: a box "ftyp" with a list of names, the second place in it is a number.
        guard head.count >= 16, head[..<3] == [0, 0, 0], Array(head[4..<8]) == Array("ftyp".utf8) else { return false }
        return stride(from: 8, to: min(Int(head[3]), head.count) - 3, by: 4).contains { $0 != 12 && Array(head[$0..<$0 + 4]) == Array("avif".utf8) }
    }

    /// In UTF-8 if the server named another encoding: whoever reads the bytes later does not see the headers. In a page of HTML the three bytes in
    /// front say that this counts, and not what the page says about itself.
    private func readable() -> Data {
        let named = (headers["content-type"] ?? "").lowercased().components(separatedBy: "charset=").dropFirst().first ?? ""
        let word = named.trimmingCharacters(in: CharacterSet(charactersIn: " \"'")).prefix { !" ;\"',".contains($0) }
        guard !word.isEmpty, !["utf-8", "utf8"].contains(word) else { return body }
        // Browsers read the old Latin names as the Windows one, which has more signs.
        let name = ["iso-8859-1", "latin1", "us-ascii", "ascii"].contains(word) ? "windows-1252" : String(word)
        let encoding = CFStringConvertIANACharSetNameToEncoding(name as CFString)
        guard encoding != kCFStringEncodingInvalidId,
              let text = String(data: body, encoding: String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(encoding))) else { return body }
        return (kind == .html ? Data([0xEF, 0xBB, 0xBF]) : Data()) + Data(text.utf8)
    }
}
