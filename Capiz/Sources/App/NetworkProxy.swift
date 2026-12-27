import Foundation
import Security
import WebKit

/// Forwards page requests made to `hermes-studio://app/__proxy/<base64url(target)>` to the real
/// HTTP(S) target with URLSession and streams the response back chunk by chunk (so SSE and
/// streamed chat replies arrive live).
///
/// Why: the Hermes gateway refuses requests whose `Origin` header it doesn't list. A browser
/// extension strips that header with declarativeNetRequest; a native app simply never sends it.
/// The page stays a single origin, so there is no CORS preflight either.
///
/// Capiz (security round):
/// - Only requests carrying the per-launch nonce header reach this class (AppSchemeHandler, sec-web-1).
/// - Gateway (loopback) traffic uses its own session with every proxy turned off, PAC and WPAD included, so tickets
///   and chat content never leave the Mac through a system proxy (sec-net-2 / sec-build-4). Public hosts use a
///   separate session that follows the system proxy settings like any other app.
/// - Public hosts: GET/HEAD only, port 443 only, path rules for the
///   general GitHub host, and the name must not resolve to a private or loopback address (sec-net-8, sec-web-6).
/// - Every proxied response carries `Content-Security-Policy: sandbox; default-src 'none'` (plus the upstream policy,
///   never dropped) and `X-Content-Type-Options: nosniff`, so it can never run as a document of the app (sec-web-1).
/// - Refusals are always counted and logged (SecurityLog, sec-web-8).
final class NetworkProxy: NSObject, URLSessionDataDelegate {
    /// Capiz: decides which targets are reachable (gateway listener + allowlist) and
    /// mints gateway tickets through its control socket.
    var policy: NetworkPolicy?
    private let ticketQueue = DispatchQueue(label: "hermes-studio.proxy.tickets", qos: .userInitiated)

    // MARK: - Per-launch nonce (sec-web-1)

    /// The header the preload adds to every proxied fetch/XHR. Never forwarded upstream.
    static let nonceHeader = "X-HS-Proxy"
    /// 32 random bytes, base64url, made once per launch. Handed to the preload inside its own closure (never on window).
    static let nonce: String = {
        var bytes = [UInt8](repeating: 0, count: 32)
        if SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) != errSecSuccess {
            bytes = (0..<32).map { _ in UInt8.random(in: 0...255) }
        }
        return Data(bytes).base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }()

    /// Constant-time comparison of the request's nonce header with this launch's nonce.
    static func hasValidNonce(_ request: URLRequest) -> Bool {
        guard let value = request.value(forHTTPHeaderField: nonceHeader) else { return false }
        let a = Array(value.utf8), b = Array(nonce.utf8)
        guard a.count == b.count else { return false }
        var diff: UInt8 = 0
        for i in 0..<a.count { diff |= a[i] ^ b[i] }
        return diff == 0
    }

    // MARK: - Sessions

    /// The connection proxy dictionary for loopback traffic: no HTTP, HTTPS or SOCKS proxy, no PAC, no WPAD.
    static let noProxyDictionary: [AnyHashable: Any] = [
        "HTTPEnable": 0, "HTTPSEnable": 0, "SOCKSEnable": 0,
        "ProxyAutoConfigEnable": 0, "ProxyAutoDiscoveryEnable": 0,
    ]

    /// Gateway listener requests (tickets): never through a proxy.
    private lazy var gatewaySession: URLSession = {
        let config = Self.baseConfiguration()
        config.connectionProxyDictionary = Self.noProxyDictionary
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()

    /// Allowlisted public hosts and image hosts: the system proxy settings apply, like any app.
    private lazy var externalSession: URLSession = URLSession(configuration: Self.baseConfiguration(), delegate: self, delegateQueue: .main)

    private static func baseConfiguration() -> URLSessionConfiguration {
        let config = URLSessionConfiguration.ephemeral   // no disk cache, no persistent cookies
        config.timeoutIntervalForRequest = 60 * 60       // idle gap allowed between chunks (long tool runs)
        config.timeoutIntervalForResource = 7 * 24 * 3600
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.requestCachePolicy = .reloadIgnoringLocalCacheData
        return config
    }

    private struct Pending {
        let schemeTask: WKURLSchemeTask
        /// Ticketed gateway request: never follows redirects (the ticket header must not travel).
        var gateway = false
        var originalURL: URL?
        var stopped = false
        var respondedHeaders = false
        /// Capiz (Stage 2): an image-only host request (raster type and size checked on the response).
        var imageOnly = false
        var received = 0
    }

    /// URLSession task id -> scheme task
    private var pending: [Int: Pending] = [:]
    /// scheme task -> URLSession task
    private var byScheme: [ObjectIdentifier: URLSessionDataTask] = [:]

    private static let droppedRequestHeaders: Set<String> = [
        "origin", "referer", "host", "connection", "content-length", "accept-encoding",
        "sec-fetch-site", "sec-fetch-mode", "sec-fetch-dest", "sec-fetch-user", "x-hs-proxy",
    ]
    private static let droppedResponseHeaders: Set<String> = [
        "content-encoding", "content-length", "transfer-encoding", "connection", "set-cookie",
        "access-control-allow-origin", "access-control-allow-credentials", "content-security-policy",
        "content-security-policy-report-only", "x-content-type-options", "refresh", "link",
    ]

    static func targetURL(fromProxyPath path: String) -> URL? {
        let encoded = String(path.dropFirst("/__proxy/".count)).split(separator: "/").first.map(String.init) ?? ""
        var b64 = encoded.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        while b64.count % 4 != 0 { b64.append("=") }
        guard let data = Data(base64Encoded: b64), let string = String(data: data, encoding: .utf8),
              let url = URL(string: string), let scheme = url.scheme?.lowercased(),
              scheme == "http" || scheme == "https" else { return nil }
        return url
    }

    func start(_ schemeTask: WKURLSchemeTask) {
        let incoming = schemeTask.request
        guard let path = incoming.url?.path, let target = Self.targetURL(fromProxyPath: path) else {
            // fix3 (L1): counted while the guard is on (the target is unreadable or not http(s); never logged raw).
            Self.notePolicyBlock(method: incoming.httpMethod ?? "GET", target: "(not an http(s) proxy target)")
            schemeTask.didFailWithError(URLError(.badURL))
            return
        }
        var request = URLRequest(url: target)
        request.httpMethod = incoming.httpMethod ?? "GET"
        request.timeoutInterval = 60 * 60
        for (name, value) in incoming.allHTTPHeaderFields ?? [:] where !Self.droppedRequestHeaders.contains(name.lowercased()) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if let body = incoming.httpBody {
            request.httpBody = body
        } else if let stream = incoming.httpBodyStream {
            request.httpBody = Self.readAll(stream)
        }
        let key = ObjectIdentifier(schemeTask)
        byScheme[key] = nil
        pendingStarts.insert(key)
        let method = request.httpMethod ?? "GET"

        // Capiz (Stage 2): the live read-only guard never runs without the network policy.
        if ReadOnlyGuard.isEnabled && policy == nil {
            pendingStarts.remove(key)
            Self.respondJSON(schemeTask, status: 403, body: NetworkPolicy.blockedBody("Read-only live test: no network policy."))
            return
        }
        // Capiz (Stage 2, f0fix RG-8): a request the page marked as an image fetch (catalog images, connector
        // logos, pet sprites; studio/api.mjs remoteImageURL) always gets the image-only rules, on raw.githubusercontent.com
        // too (a general host for model catalogs otherwise): GET, image hosts only, port 443, raster types, size cap, no
        // page headers (the marker itself is not forwarded), redirects only to image hosts.
        if incoming.value(forHTTPHeaderField: NetworkPolicy.imageRequestHeader) != nil {
            guard method.uppercased() == "GET", NetworkPolicy.isImageHost(target) else {
                pendingStarts.remove(key)
                Self.notePolicyBlock(method: method, url: target)   // fix3 (L1)
                Self.respondJSON(schemeTask, status: 403,
                                 body: NetworkPolicy.blockedBody("\(target.host ?? "This address") is not a catalog image host."))
                return
            }
            if let refusal = ReadOnlyGuard.checkOutbound(method: method, url: target) {
                pendingStarts.remove(key)
                Self.respondJSON(schemeTask, status: 403, body: refusal.httpBody)
                return
            }
            launchExternal(Self.imageRequest(from: request), for: schemeTask, imageOnly: true)
            return
        }
        // Capiz: public hosts are decided synchronously; loopback targets need the
        // gateway identity (control socket I/O), so they are decided off the main thread.
        guard let policy, NetworkPolicy.isLoopbackHost(target.host) else {
            if policy == nil || NetworkPolicy.isAllowedExternal(target) {
                // Security round (sec-net-8): methods, port and path rules for the general public hosts.
                if policy != nil, let reason = NetworkPolicy.externalRuleRefusal(target, method: method) {
                    pendingStarts.remove(key)
                    Self.notePolicyBlock(method: method, url: target)
                    Self.respondJSON(schemeTask, status: 403, body: NetworkPolicy.blockedBody(reason))
                    return
                }
                // Capiz (Stage 2): the read-only test stays on this Mac at Tier A.
                if let refusal = ReadOnlyGuard.checkOutbound(method: method, url: target) {
                    pendingStarts.remove(key)
                    Self.respondJSON(schemeTask, status: 403, body: refusal.httpBody)
                    return
                }
                launchExternal(request, for: schemeTask, imageOnly: false)
            } else if NetworkPolicy.isImageOnlyExternal(target), method.uppercased() == "GET" {
                // Capiz (Stage 2): remote images (catalog images, connector logos).
                if let refusal = ReadOnlyGuard.checkOutbound(method: method, url: target) {
                    pendingStarts.remove(key)
                    Self.respondJSON(schemeTask, status: 403, body: refusal.httpBody)
                    return
                }
                launchExternal(Self.imageRequest(from: request), for: schemeTask, imageOnly: true)
            } else {
                pendingStarts.remove(key)
                Self.notePolicyBlock(method: method, url: target)   // fix3 (L1): external hosts too
                let host = target.host ?? "This address"
                Self.respondJSON(schemeTask, status: 403,
                                 body: NetworkPolicy.blockedBody(NetworkPolicy.isImageOnlyExternal(target)
                                    ? "\(host) is only reachable for images (GET)."
                                    : "\(host) is not on Capiz's network allowlist."))
            }
            return
        }
        ticketQueue.async { [weak self] in
            let decision = policy.decide(url: target, method: method)
            var authorized = request
            var failure: String?
            var restarted = false
            var refusal: ReadOnlyGuard.Refusal?
            if case .gateway = decision {
                // Capiz (Stage 2): the read-only guard decides BEFORE a ticket is minted.
                refusal = ReadOnlyGuard.checkHTTP(request)
                if refusal == nil {
                    do {
                        try GatewayAuth.authorize(&authorized, controlSocket: policy.controlSocket)
                    } catch let error as GatewayAuth.GatewayRestarted {
                        // sec-local-1: the gateway moved; the page rediscovers it (403 hermes_studio_blocked) instead of
                        // Capiz sending a fresh ticket to whatever now holds the old port.
                        restarted = true
                        failure = error.localizedDescription
                    } catch {
                        failure = error.localizedDescription
                    }
                }
            }
            DispatchQueue.main.async {
                guard let self, self.pendingStarts.contains(key) else { return }
                if let refusal {
                    self.pendingStarts.remove(key)
                    Self.respondJSON(schemeTask, status: 403, body: refusal.httpBody)
                    return
                }
                if let failure {
                    self.pendingStarts.remove(key)
                    if restarted { Self.respondJSON(schemeTask, status: 403, body: NetworkPolicy.rediscoverBody(failure)) }
                    else { Self.respondError(schemeTask, status: 503, message: failure) }
                    return
                }
                switch decision {
                case .gateway:
                    self.launch(authorized, for: schemeTask, gateway: true)
                case .external:
                    self.launchExternal(request, for: schemeTask, imageOnly: false)
                case .externalImage:
                    // Only public hosts are image hosts; a loopback target never gets here.
                    self.pendingStarts.remove(key)
                    Self.notePolicyBlock(method: method, url: target)   // fix3 (L1)
                    Self.respondJSON(schemeTask, status: 403, body: NetworkPolicy.blockedBody("Not an image host."))
                case .socketTicket(let listenerPort):
                    self.pendingStarts.remove(key)
                    Self.noteLocalAnswer(method: method, url: target)   // fix3 (L2): never reaches Hermes
                    if let listenerPort {
                        // P2: the WebSocket bridge swaps "native" for a fresh interactive, host-scope ticket.
                        Self.respondJSON(schemeTask, status: 200, body: [
                            "ticket": "native",
                            "ws_url": "ws://127.0.0.1:\(listenerPort)/api/ws",
                            "ttl_seconds": 30,
                        ])
                    } else {
                        Self.respondJSON(schemeTask, status: 503, body: [
                            "error": ["code": "webapp_starting", "message": "Hermes isn't running yet."],
                            "detail": "Hermes isn't running yet.",
                        ])
                    }
                case .webappOff:
                    self.pendingStarts.remove(key)
                    Self.noteLocalAnswer(method: method, url: target)   // fix3 (L2)
                    Self.respondJSON(schemeTask, status: 404, body: [
                        "error": ["code": "webapp_off", "message": "Hermes Web is not used inside Capiz."],
                    ])
                case .blocked(let message):
                    self.pendingStarts.remove(key)
                    Self.notePolicyBlock(method: method, url: target)   // fix3 (L1): counted under the guard, logged in dev
                    Self.respondJSON(schemeTask, status: 403, body: NetworkPolicy.blockedBody(message))
                }
            }
        }
    }

    /// Security round (sec-web-6): a public host is dialled only after its name was resolved and every address is
    /// public (never this Mac, the LAN, the tailnet, link-local or reserved ranges). Resolution runs off the main thread.
    private func launchExternal(_ request: URLRequest, for schemeTask: WKURLSchemeTask, imageOnly: Bool) {
        let key = ObjectIdentifier(schemeTask)
        let method = request.httpMethod ?? "GET"
        guard let target = request.url, let host = target.host else {
            pendingStarts.remove(key)
            Self.notePolicyBlock(method: method, target: "(no host)")
            Self.respondJSON(schemeTask, status: 403, body: NetworkPolicy.blockedBody("This address has no host."))
            return
        }
        ticketQueue.async { [weak self] in
            let problem = AddressClass.nonPublicResolution(of: host)
            DispatchQueue.main.async {
                guard let self, self.pendingStarts.contains(key) else { return }
                if let problem {
                    self.pendingStarts.remove(key)
                    SecurityLog.note("address", "refused \(method) \(SecurityLog.target(target)): \(problem)")
                    Self.notePolicyBlock(method: method, url: target)
                    Self.respondJSON(schemeTask, status: 403, body: NetworkPolicy.blockedBody("\(host) \(problem)."))
                    return
                }
                self.launch(request, for: schemeTask, gateway: false, imageOnly: imageOnly)
            }
        }
    }

    /// Scheme tasks waiting for a decision or a ticket (removed when stopped).
    private var pendingStarts = Set<ObjectIdentifier>()

    /// fix3 (L1): a NetworkPolicy refusal (host not allowlisted, plain http, another loopback port, an image host
    /// asked for something other than a GET image, a refused redirect…). Under the read-only guard it is counted as
    /// `refusedPolicy` with a `readonly refused policy` line; otherwise dev builds log `proxy blocked`. Host, port and
    /// path only (never the query).
    /// Security round (sec-web-8): always counted in SecurityLog, with a rate-limited line in every build.
    static func notePolicyBlock(method: String, url: URL) {
        let guardLogged = ReadOnlyGuard.notePolicyBlock(method: method, url: url)
        SecurityLog.note("policy", "proxy blocked \(method.uppercased()) \(url.host ?? ""):\(NetworkPolicy.effectivePort(url) ?? 0)\(url.path)", quiet: guardLogged)
    }

    static func notePolicyBlock(method: String, target: String) {
        let guardLogged = ReadOnlyGuard.notePolicyBlock(method: method, target: target)
        SecurityLog.note("policy", "proxy blocked \(method.uppercased()) \(target)", quiet: guardLogged)
    }

    /// fix3 (L2): a listener path the proxy answers itself (Hermes Web ticket routes); counted as `passedLocal` under
    /// the guard, logged in dev builds.
    static func noteLocalAnswer(method: String, url: URL) {
        if ReadOnlyGuard.isEnabled { ReadOnlyGuard.noteLocalAnswer(method: method, path: url.path); return }
        if DevHarness.isEnabled { Log.info("proxy answered locally \(method.uppercased()) \(url.path)") }
    }

    /// Capiz (Stage 2): an image-host request carries no page headers (no credentials or tokens
    /// travel to GitHub or the portal), only Accept / Accept-Language.
    private static func imageRequest(from source: URLRequest) -> URLRequest {
        var request = URLRequest(url: source.url!)
        request.httpMethod = "GET"
        request.timeoutInterval = 60
        for name in ["Accept", "Accept-Language"] {
            if let value = source.value(forHTTPHeaderField: name) { request.setValue(value, forHTTPHeaderField: name) }
        }
        return request
    }

    private func launch(_ request: URLRequest, for schemeTask: WKURLSchemeTask, gateway: Bool, imageOnly: Bool = false) {
        if DevHarness.isEnabled, let url = request.url {
            let auth = request.value(forHTTPHeaderField: "X-Hermes-Gateway-Ticket") != nil ? " [ticket]" : (request.value(forHTTPHeaderField: "Authorization") != nil ? " [bearer]" : "")
            Log.info("proxy \(request.httpMethod ?? "GET") \(url.host ?? ""):\(NetworkPolicy.effectivePort(url) ?? 0)\(url.path)\(auth)")
        }
        let key = ObjectIdentifier(schemeTask)
        pendingStarts.remove(key)
        // sec-net-2: ticketed gateway requests never go through a system proxy (PAC/WPAD included).
        let dataTask = (gateway ? gatewaySession : externalSession).dataTask(with: request)
        pending[dataTask.taskIdentifier] = Pending(schemeTask: schemeTask, gateway: gateway, originalURL: request.url, imageOnly: imageOnly)
        byScheme[key] = dataTask
        dataTask.resume()
    }

    /// Security round (sec-web-1): headers every proxied (or locally answered) response carries. A proxied body can
    /// never become a document, worker or script of the app: sandboxed, no sources, no framing, nosniff.
    static let proxiedResponsePolicy = "sandbox; default-src 'none'; frame-ancestors 'none'"

    static func respondJSON(_ task: WKURLSchemeTask, status: Int, body object: [String: Any]) {
        let body = (try? JSONSerialization.data(withJSONObject: object)) ?? Data("{}".utf8)
        let response = HTTPURLResponse(url: task.request.url!, statusCode: status, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": "application/json", "Content-Length": String(body.count),
                                                      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                                                      "Content-Security-Policy": proxiedResponsePolicy])!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    private static func respondError(_ task: WKURLSchemeTask, status: Int, message: String) {
        let body = (try? JSONSerialization.data(withJSONObject: ["detail": message, "error": ["message": message, "code": "hermes_studio_gateway"]])) ?? Data()
        let response = HTTPURLResponse(url: task.request.url!, statusCode: status, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": "application/json", "Content-Length": String(body.count),
                                                      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": proxiedResponsePolicy])!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    func stop(_ schemeTask: WKURLSchemeTask) {
        pendingStarts.remove(ObjectIdentifier(schemeTask))
        guard let dataTask = byScheme.removeValue(forKey: ObjectIdentifier(schemeTask)) else { return }
        pending[dataTask.taskIdentifier]?.stopped = true
        dataTask.cancel()
    }

    // MARK: - URLSessionDataDelegate (main queue)

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard var entry = pending[dataTask.taskIdentifier], !entry.stopped else {
            completionHandler(.cancel)
            return
        }
        let http = response as? HTTPURLResponse
        // Capiz (Stage 2): image hosts hand over raster images only, within the size cap.
        if entry.imageOnly, !NetworkPolicy.isAllowedImageResponse(status: http?.statusCode ?? 0,
                                                                   contentType: http?.value(forHTTPHeaderField: "Content-Type"),
                                                                   expectedLength: response.expectedContentLength) {
            completionHandler(.cancel)
            refuseImage(dataTask, entry, status: http?.statusCode ?? 0, tooLarge: response.expectedContentLength > Int64(NetworkPolicy.imageMaxBytes))
            return
        }
        var headers: [String: String] = [:]
        for (key, value) in http?.allHeaderFields ?? [:] {
            guard let name = key as? String, let value = value as? String,
                  !Self.droppedResponseHeaders.contains(name.lowercased()) else { continue }
            headers[name] = value
        }
        headers["Cache-Control"] = headers["Cache-Control"] ?? "no-store"
        // sec-web-1: sandboxed, never a document of the app; the upstream policy is kept as a second policy.
        let upstreamPolicy = http?.value(forHTTPHeaderField: "Content-Security-Policy")?.trimmingCharacters(in: .whitespaces) ?? ""
        headers["Content-Security-Policy"] = upstreamPolicy.isEmpty ? Self.proxiedResponsePolicy : "\(Self.proxiedResponsePolicy), \(upstreamPolicy)"
        headers["X-Content-Type-Options"] = "nosniff"
        let proxied = HTTPURLResponse(url: entry.schemeTask.request.url!, statusCode: http?.statusCode ?? 200,
                                      httpVersion: "HTTP/1.1", headerFields: headers)!
        entry.schemeTask.didReceive(proxied)
        entry.respondedHeaders = true
        pending[dataTask.taskIdentifier] = entry
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        guard var entry = pending[dataTask.taskIdentifier], !entry.stopped, entry.respondedHeaders else { return }
        if entry.imageOnly {
            // Capiz (Stage 2): a body that outgrows the cap (no or wrong Content-Length) is cut off.
            entry.received += data.count
            if entry.received > NetworkPolicy.imageMaxBytes {
                pending.removeValue(forKey: dataTask.taskIdentifier)
                byScheme.removeValue(forKey: ObjectIdentifier(entry.schemeTask))
                dataTask.cancel()
                entry.schemeTask.didFailWithError(URLError(.dataLengthExceedsMaximum))
                return
            }
            pending[dataTask.taskIdentifier] = entry
        }
        entry.schemeTask.didReceive(data)
    }

    /// Capiz (Stage 2): answers a refused image response with a small JSON refusal instead of its body.
    private func refuseImage(_ dataTask: URLSessionDataTask, _ entry: Pending, status: Int, tooLarge: Bool) {
        pending.removeValue(forKey: dataTask.taskIdentifier)
        byScheme.removeValue(forKey: ObjectIdentifier(entry.schemeTask))
        let ok = (200...299).contains(status)
        let message = !ok ? "The image host answered \(status)." : (tooLarge ? "The image is larger than 8 MB." : "Not a PNG, JPEG, GIF, WebP, AVIF, BMP or ICO image.")
        if DevHarness.isEnabled { Log.info("proxy image refused \(entry.originalURL?.host ?? ""): \(ok ? (tooLarge ? "size" : "type") : "status \(status)")") }
        Self.respondJSON(entry.schemeTask, status: ok ? (tooLarge ? 413 : 415) : (status >= 400 ? status : 502),
                         body: ["error": ["code": NetworkPolicy.imageRefusedCode, "message": message], "detail": message])
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let entry = pending.removeValue(forKey: task.taskIdentifier) else { return }
        byScheme.removeValue(forKey: ObjectIdentifier(entry.schemeTask))
        guard !entry.stopped else { return }
        if let error {
            entry.schemeTask.didFailWithError(error)
        } else {
            entry.schemeTask.didFinish()
        }
    }

    // Capiz: gateway requests never follow redirects; public requests only to allowlisted hosts.
    // Refusing hands the 3xx response itself to the page.
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let entry = pending[task.taskIdentifier], !entry.gateway, let next = request.url else {
            // fix3 (L1): a ticketed gateway request that answered with a redirect (not followed) is counted too.
            if let next = request.url, pending[task.taskIdentifier]?.gateway == true { Self.notePolicyBlock(method: "REDIRECT", url: next) }
            completionHandler(nil)
            return
        }
        if entry.imageOnly {
            // Capiz (Stage 2): GitHub image links redirect to raw/user-content hosts; nowhere else.
            let allowed = NetworkPolicy.isAllowedImageRedirect(to: next)
            if !allowed { Self.notePolicyBlock(method: "REDIRECT", url: next) }   // fix3 (L1)
            completionHandler(allowed ? request : nil)
            return
        }
        let allowed = policy == nil || (NetworkPolicy.isAllowedRedirect(from: entry.originalURL, to: next)
            && NetworkPolicy.externalRuleRefusal(next, method: request.httpMethod ?? "GET", redirectFrom: entry.originalURL) == nil)
        if !allowed { Self.notePolicyBlock(method: "REDIRECT", url: next) }   // fix3 (L1)
        completionHandler(allowed ? request : nil)
    }

    /// Security round (sec-web-6, sec-net-2): after the fact, where each request really connected. A gateway request
    /// that did not reach a loopback address (a proxy got in the way), or a public host that reached a private
    /// address, is recorded (the response was already refused before any ticket left if the policy saw it first).
    func urlSession(_ session: URLSession, task: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
        guard let transaction = metrics.transactionMetrics.last(where: { $0.remoteAddress != nil }),
              let remote = transaction.remoteAddress else { return }
        let gateway = session === gatewaySession
        if !gateway && transaction.isProxyConnection { return }   // a system proxy the user configured for public hosts
        let kind = AddressClass.classify(host: remote)
        if gateway && kind != .thisMac {
            SecurityLog.note("address", "a gateway request connected to \(remote), not this Mac (proxy?)")
        } else if !gateway && kind != .ipLiteral {
            SecurityLog.note("address", "a public request to \(SecurityLog.target(task.originalRequest?.url)) connected to a non-public address")
        }
    }

    private static func readAll(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        let size = 64 * 1024
        let buffer = UnsafeMutablePointer<UInt8>.allocate(capacity: size)
        defer { buffer.deallocate() }
        while stream.hasBytesAvailable {
            let read = stream.read(buffer, maxLength: size)
            if read <= 0 { break }
            data.append(buffer, count: read)
        }
        return data
    }
}
