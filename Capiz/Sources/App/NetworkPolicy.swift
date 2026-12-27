import Foundation

/// Capiz: which network targets the page may reach through the native proxy and the
/// WebSocket bridge (PARITY §2.5).
///
/// - The live gateway listener (`api_origin` from the control socket): any path, with a fresh ticket.
/// - A short allowlist of public HTTPS hosts (Hermes docs/assets, model catalogs).
///   Stage 3 (N4, product decision): the old pets feature is gone and petdex.dev is blocked: its host, its CDN
///   (`*.petdex.dev`) and the R2 buckets it redirected to (`*.r2.dev`, `*.r2.cloudflarestorage.com`) are off every list.
/// - Image-only hosts (plugin catalog images on GitHub, Nous portal connector logos): GET, raster images,
///   size-capped (see "Remote images").
/// - `POST …/api/browser-extension/webapp-socket-ticket` and `…/webapp-ticket` on the listener or on
///   the legacy API-server port are answered natively (patch P2) and never reach the network.
/// - Everything else is refused, in particular the :8642 API server, the :9119 dashboard and any
///   other loopback port, with `403 {"error":{"code":"hermes_studio_blocked"}}`.
final class NetworkPolicy {
    static let blockedCode = "hermes_studio_blocked"
    static let legacyAPIServerPort = 8642
    static let socketTicketPath = "/api/browser-extension/webapp-socket-ticket"
    static let webappTicketPath = "/api/browser-extension/webapp-ticket"

    enum Decision {
        /// The gateway listener: authorize with a ticket, strip Origin.
        case gateway
        /// An allowlisted public host: forward as is.
        case external
        /// An image-only host: GET only, raster image responses only, size-capped (Capiz, Stage 2).
        case externalImage
        /// Answer `webapp-socket-ticket` natively. `listenerPort` is nil when Hermes isn't running.
        case socketTicket(listenerPort: Int?)
        /// Answer `webapp-ticket` natively with 404 `webapp_off` (no Hermes Web in the app).
        case webappOff
        /// Refuse with 403 `hermes_studio_blocked`.
        case blocked(String)
    }

    let controlSocket: ControlSocket
    private let lock = NSLock()
    private var lastRefresh = Date.distantPast

    init(controlSocket: ControlSocket) {
        self.controlSocket = controlSocket
    }

    // MARK: - Host lists

    /// Exact public hosts the page may fetch (HTTPS only).
    private static let allowedHosts: Set<String> = [
        "hermes-agent.nousresearch.com",    // Market plugins.json fallback, docs
        "hermes-assets.nousresearch.com",   // plugin catalog / assets
        "raw.githubusercontent.com",        // model catalogs, context metadata
        "inference-api.nousresearch.com",   // Nous live model catalog
    ]

    // MARK: - Security round (sec-net-8): methods, port and paths for the general public hosts

    /// raw.githubusercontent.com as a general (non-image) host: only Hermes' own repository (model catalogs,
    /// context metadata). Images from any repository go through the image-only rules instead.
    static let rawGitHubGeneralPrefix = "/NousResearch/"

    /// nil when a request to an allowlisted public host may go out, else the reason it may not: GET/HEAD only,
    /// port 443 only, Hermes' own path on raw.githubusercontent.com. `redirectFrom` relaxes nothing
    /// (kept for the proxy's call; Stage 3 N4 removed the petdex → R2 redirect it used to name).
    static func externalRuleRefusal(_ url: URL, method rawMethod: String, redirectFrom: URL? = nil) -> String? {
        let method = rawMethod.uppercased()
        let host = url.host?.lowercased() ?? ""
        if let port = url.port, port != 443 { return "\(host) is only reachable on the standard HTTPS port." }
        // Security round 2 (rck-5): the path rules below compare the path as written; a server may collapse
        // `/NousResearch/../other/`, so dot segments (plain or percent-encoded) and encoded slashes are refused first.
        if hasUnsafePath(url) { return "\(host): addresses with '.', '..' or encoded slashes in the path are not proxied." }
        if method != "GET" && method != "HEAD" {
            return "\(host) is only reachable for reading (GET)."
        }
        if host == "raw.githubusercontent.com" && !url.path.hasPrefix(rawGitHubGeneralPrefix) {
            return "raw.githubusercontent.com is only reachable for Hermes' own catalogs (or as an image)."
        }
        return nil
    }
    /// Security round 2 (rck-5): true when the path, as sent, has a `.` or `..` segment (also percent-encoded, `%2e%2e`),
    /// an encoded slash or backslash inside a segment, or a raw backslash: forms a server may resolve to another path
    /// than the one the path rules compared.
    static func hasUnsafePath(_ url: URL) -> Bool {
        let encoded = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? url.path
        if encoded.contains("\\") { return true }
        for segment in encoded.split(separator: "/", omittingEmptySubsequences: false) {
            let decoded = String(segment).removingPercentEncoding ?? String(segment)
            if decoded == "." || decoded == ".." { return true }
            if decoded.contains("/") || decoded.contains("\\") { return true }
            if decoded != String(segment), decoded.contains("%") {
                // double encoding (%252e%252e): judge the second decoding too
                let twice = decoded.removingPercentEncoding ?? decoded
                if twice == "." || twice == ".." || twice.contains("/") || twice.contains("\\") { return true }
            }
        }
        return false
    }

    // MARK: - Remote images (Capiz, Stage 2: product decision)

    /// Image-only hosts: GET only, raster image responses only, at most `imageMaxBytes`, page headers not
    /// forwarded, redirects only to other image hosts.
    /// - Plugin catalog `image` / `screenshots`: Hermes only accepts GitHub-hosted URLs there
    ///   (`IMAGE_HOSTS = ("raw.githubusercontent.com", "github.com")` + suffix `.githubusercontent.com`,
    ///   `hermes_cli/plugin_catalog.py` 72-82). `raw.githubusercontent.com` is already a general host above.
    /// - Nous portal connector logos (`connectors.catalog` → `logo_url`, `tools/connectors/portal/wire.py` 47):
    ///   the portal origin Hermes uses (`https://portal.nousresearch.com`, `hermes_cli/auth_constants.py` 54).
    ///   A logo served from any other host stays refused (the page keeps its monogram tile).
    ///
    /// Security round (sec-net-8): the GitHub content hosts are named one by one (a `.githubusercontent.com` suffix also
    /// matched names like `xraw.githubusercontent.com` through wildcard DNS). Stage 3 (N4): the pet spritesheet hosts
    /// (petdex.dev, its CDN and R2 buckets, sec-web-5) are removed with the pets feature.
    private static let imageOnlyHosts: Set<String> = [
        "github.com", "portal.nousresearch.com",
        "user-images.githubusercontent.com", "private-user-images.githubusercontent.com", "avatars.githubusercontent.com",
        "camo.githubusercontent.com", "objects.githubusercontent.com", "media.githubusercontent.com",
        "repository-images.githubusercontent.com",
    ]
    private static let imageOnlySuffixes: [String] = []
    /// Image-marked requests may also go to this general host (an image from Hermes' catalog).
    private static let imageMarkedGeneralHosts: Set<String> = ["raw.githubusercontent.com"]
    static let imageMaxBytes = 8 * 1024 * 1024
    /// Raster types only: an SVG can carry script, and a blob: URL made from it would share the page's origin.
    static let imageContentTypes: Set<String> = [
        "image/png", "image/jpeg", "image/jpg", "image/gif", "image/webp", "image/avif", "image/bmp",
        "image/x-icon", "image/vnd.microsoft.icon",
    ]
    static let imageRefusedCode = "hermes_studio_image_refused"

    /// True for an HTTPS URL on an image-only host (and not a general allowlisted host).
    static func isImageOnlyExternal(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil, url.port == nil || url.port == 443,
              let host = url.host?.lowercased(), !isLoopbackHost(host), !isLocalNameOrIPLiteral(host), !isAllowedExternal(url),
              !hasUnsafePath(url) else { return false }
        return hostMatches(host, exact: imageOnlyHosts, suffixes: imageOnlySuffixes)
    }

    /// Where an image request may be redirected: another image-only host, or raw.githubusercontent.com.
    static func isAllowedImageRedirect(to target: URL) -> Bool {
        guard target.scheme?.lowercased() == "https", target.user == nil, target.password == nil, target.port == nil || target.port == 443,
              let host = target.host?.lowercased(), !isLocalNameOrIPLiteral(host), !hasUnsafePath(target) else { return false }
        return imageMarkedGeneralHosts.contains(host) || hostMatches(host, exact: imageOnlyHosts, suffixes: imageOnlySuffixes)
    }

    /// True when a response may be handed to the page as an image.
    static func isAllowedImageResponse(status: Int, contentType: String?, expectedLength: Int64) -> Bool {
        guard (200...299).contains(status) else { return false }
        let type = (contentType ?? "").split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
        guard imageContentTypes.contains(type) else { return false }
        return expectedLength < 0 || expectedLength <= Int64(imageMaxBytes)
    }

    /// Capiz (Stage 2, f0fix RG-8): a catalog image URL the page marked as an image fetch
    /// (`X-Hermes-Studio-Image: 1`, studio/api.mjs remoteImageURL): HTTPS on one of Hermes' catalog image hosts
    /// (raw.githubusercontent.com, github.com, *.githubusercontent.com) or the portal logo host. Such requests get
    /// the image-only rules (GET, raster types, size cap, no page headers, image-host redirects only) even on
    /// raw.githubusercontent.com, which is otherwise a general host (model catalogs).
    static let imageRequestHeader = "X-Hermes-Studio-Image"
    static func isImageHost(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil, url.port == nil || url.port == 443,
              let host = url.host?.lowercased(), !isLoopbackHost(host), !isLocalNameOrIPLiteral(host), !hasUnsafePath(url) else { return false }
        return imageMarkedGeneralHosts.contains(host) || hostMatches(host, exact: imageOnlyHosts, suffixes: imageOnlySuffixes)
    }

    /// Capiz (Stage 2, f0fix RG-7): true for a host that names this Mac or any address directly:
    /// `localhost` / `*.localhost` (with or without a trailing dot), an empty host, and every IP literal: all
    /// `inet_aton` IPv4 spellings (2130706433, 0x7f000001, 127.1, 0177.0.0.1, …) and IPv6 (bracketed or not,
    /// IPv4-mapped included). Used by the read-only guard before a URL is handed to the default browser.
    static func isLocalNameOrIPLiteral(_ rawHost: String?) -> Bool {
        guard var host = rawHost?.lowercased().trimmingCharacters(in: .whitespaces), !host.isEmpty else { return true }
        if host.hasPrefix("[") && host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
        while host.hasSuffix(".") { host.removeLast() }
        if host.isEmpty { return true }
        if host == "localhost" || host.hasSuffix(".localhost") { return true }
        if let zone = host.firstIndex(of: "%") { host = String(host[..<zone]) }
        var v4 = in_addr()
        if host.withCString({ inet_aton($0, &v4) }) == 1 { return true }
        var v6 = in6_addr()
        if host.withCString({ inet_pton(AF_INET6, $0, &v6) }) == 1 { return true }
        return false
    }

    static func isLoopbackHost(_ rawHost: String?) -> Bool {
        guard var host = rawHost?.lowercased(), !host.isEmpty else { return false }
        if host.hasPrefix("[") && host.hasSuffix("]") { host = String(host.dropFirst().dropLast()) }
        return host == "localhost" || host.hasSuffix(".localhost") || host == "::1" || host == "0.0.0.0"
            || host == "0:0:0:0:0:0:0:1" || host.hasPrefix("127.")
    }

    static func effectivePort(_ url: URL) -> Int? {
        if let port = url.port { return port }
        switch url.scheme?.lowercased() {
        case "http", "ws": return 80
        case "https", "wss": return 443
        default: return nil
        }
    }

    private static func hostMatches(_ host: String, exact: Set<String>, suffixes: [String]) -> Bool {
        exact.contains(host) || suffixes.contains(where: { host.hasSuffix($0) && host.count > $0.count })
    }

    /// True for an allowlisted public HTTPS URL (no credentials in the URL).
    static func isAllowedExternal(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
              let host = url.host?.lowercased(), !isLoopbackHost(host), !isLocalNameOrIPLiteral(host) else { return false }
        return hostMatches(host, exact: allowedHosts, suffixes: [])
    }

    /// Redirects of external requests may only land on allowlisted hosts. (Stage 3 N4: the petdex → R2 exception is
    /// gone; `original` stays in the signature for the proxy's call.)
    static func isAllowedRedirect(from original: URL?, to target: URL) -> Bool {
        isAllowedExternal(target)
    }

    // MARK: - Decisions (may touch the control socket: call off the main thread)

    /// The current listener port, refreshing the identity at most every 3 s when `candidate`
    /// doesn't match (the gateway may have restarted on a new ephemeral port).
    func listenerPort(matching candidate: Int?) -> Int? {
        let cached = try? controlSocket.identify()
        let cachedPort = cached.flatMap { Self.effectivePort($0.apiOrigin) }
        if let cachedPort, cachedPort == candidate { return cachedPort }
        // Known non-gateway ports never trigger a refresh.
        if let candidate, candidate == Self.legacyAPIServerPort || candidate == 9119, cachedPort != nil { return cachedPort }
        lock.lock()
        let mayRefresh = Date().timeIntervalSince(lastRefresh) > 3
        if mayRefresh { lastRefresh = Date() }
        lock.unlock()
        guard mayRefresh, let refreshed = try? controlSocket.identify(refresh: true) else { return cachedPort }
        return Self.effectivePort(refreshed.apiOrigin)
    }

    /// Decides what to do with an HTTP(S) request the page made.
    func decide(url: URL, method: String) -> Decision {
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https" else {
            return .blocked("Only http(s) requests can be proxied.")
        }
        let host = url.host?.lowercased() ?? ""
        guard Self.isLoopbackHost(host) else {
            if Self.isAllowedExternal(url) { return .external }
            if Self.isImageOnlyExternal(url) {
                return method.uppercased() == "GET" ? .externalImage : .blocked("\(host) is only reachable for images (GET).")
            }
            return .blocked("\(host.isEmpty ? "This address" : host) is not on Capiz's network allowlist.")
        }
        let port = Self.effectivePort(url)
        let listener = listenerPort(matching: port)
        let path = url.path
        let isPost = method.uppercased() == "POST"
        let ticketPort = port != nil && (port == listener || port == Self.legacyAPIServerPort)
        if isPost && ticketPort && path == Self.socketTicketPath { return .socketTicket(listenerPort: listener) }
        if isPost && ticketPort && path == Self.webappTicketPath { return .webappOff }
        if scheme == "http", let listener, port == listener, !(url.user != nil || url.password != nil) { return .gateway }
        if port == Self.legacyAPIServerPort {
            return .blocked("Capiz talks to the gateway listener, not the API server on :8642.")
        }
        if port == 9119 { return .blocked("Capiz never contacts the dashboard on :9119.") }
        return .blocked("Loopback port \(port.map(String.init) ?? "?") is not the Hermes gateway listener.")
    }

    /// Decides whether a WebSocket the page opens may connect. Returns nil for the gateway listener
    /// (authorize with a ticket), or a refusal message.
    func refusalForSocket(_ url: URL) -> String? {
        guard let scheme = url.scheme?.lowercased(), scheme == "ws" || scheme == "wss" else { return "Invalid WebSocket URL" }
        guard Self.isLoopbackHost(url.host) else {
            return "\(url.host ?? "This address") is not on Capiz's network allowlist."
        }
        let port = Self.effectivePort(url)
        if scheme == "ws", let listener = listenerPort(matching: port), port == listener { return nil }
        return "Loopback port \(port.map(String.init) ?? "?") is not the Hermes gateway listener."
    }

    // MARK: - Synthetic bodies

    static func blockedBody(_ message: String) -> [String: Any] {
        ["error": ["code": blockedCode, "message": message], "detail": message]
    }

    /// Security round (sec-local-1): not a refusal by policy: the gateway restarted on a new address. Same shape and
    /// code as a block, so the page asks for the listener again (its `hermes_studio_blocked` rediscovery).
    static func rediscoverBody(_ message: String) -> [String: Any] {
        ["error": ["code": blockedCode, "message": message], "detail": message, "rediscover": true]
    }
}
