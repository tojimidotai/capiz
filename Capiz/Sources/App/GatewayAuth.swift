import Foundation

/// Decides which gateway ticket a request needs and attaches it, mirroring Hermes Desktop:
/// REST → `X-Hermes-Gateway-Ticket` (one per request); `/api/ws` and audio streams → an
/// `interactive` ticket carried as the `hermes-gateway-ticket.<t>` WebSocket subprotocol.
enum GatewayAuth {
    // Capiz: which URLs count as the gateway listener is decided by NetworkPolicy.

    typealias GatewayRestarted = ControlSocket.GatewayRestarted

    /// Security round (sec-local-1): the URL a ticket may travel to is built from the identity the ticket was minted
    /// for: its scheme, host spelling (`127.0.0.1`, so the gateway's Host check passes even when the page wrote
    /// `localhost`) and port. A page URL whose port is not that identity's port is refused (the gateway moved), so a
    /// fresh ticket never goes to whatever process now holds an old port.
    static func boundURL(_ url: URL, to identity: ControlSocket.Identity) throws -> URL {
        let origin = identity.apiOrigin
        guard var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              let host = origin.host, let port = origin.port else { throw GatewayRestarted() }
        let requested = NetworkPolicy.effectivePort(url)
        guard requested == port else {
            SecurityLog.note("socket", "a ticketed request for port \(requested.map(String.init) ?? "?") was not sent: the gateway listens on \(port)")
            throw GatewayRestarted()
        }
        // identify only accepts an http:// loopback origin, so REST stays http and sockets stay ws.
        guard let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "ws" else { throw GatewayRestarted() }
        components.scheme = scheme
        components.host = host
        components.port = port
        components.user = nil
        components.password = nil
        guard let bound = components.url else { throw GatewayRestarted() }
        return bound
    }

    /// Capiz (Stage 2): a refusal from the read-only guard backstop (no ticket was minted).
    struct ReadOnlyRefusal: LocalizedError {
        let detail: String
        var errorDescription: String? { detail }
    }

    /// `/api/profiles/<x>` collection routes: their `<x>` is not a profile name (BUILD-PLAN §5).
    static let profileCollectionRoutes: Set<String> = [
        "active", "import", "sessions", "sessions/sidebar", "projects/tree", "sessions/pull-requests",
    ]

    /// Capiz (Stage 2): the profile a `/api/profiles/{name}/<suffix>` route acts on, or nil for any
    /// other path (collection routes included). The gateway checks `{name}` against the ticket's grant
    /// (`hermes_cli/dashboard_auth/native_http.py` 85-110), so the ticket must be minted for `{name}`.
    static func profileNameRoute(_ path: String) -> String? {
        let prefix = "/api/profiles/"
        guard path.hasPrefix(prefix) else { return nil }
        let rest = String(path.dropFirst(prefix.count))
        guard !profileCollectionRoutes.contains(rest) else { return nil }
        let parts = rest.split(separator: "/", omittingEmptySubsequences: false)
        guard parts.count >= 2, !parts[0].isEmpty, !parts[1].isEmpty else { return nil }
        return String(parts[0]).removingPercentEncoding
    }

    /// Adds a fresh ticket to an HTTP request bound for the gateway listener.
    static func authorize(_ request: inout URLRequest, controlSocket: ControlSocket) throws {
        guard let url = request.url else { return }
        // Capiz (Stage 2): backstop for the live read-only guard; callers check first, but no path
        // may mint a ticket for a request the guard refuses.
        if ReadOnlyGuard.isEnabled {
            let hasBody = (request.httpBody?.isEmpty == false) || request.httpBodyStream != nil
            if let refusal = ReadOnlyGuard.evaluateHTTP(method: request.httpMethod ?? "GET", url: url, hasBody: hasBody,
                                                        headerNames: Array((request.allHTTPHeaderFields ?? [:]).keys),
                                                        tier: ReadOnlyGuard.tier) {
                ReadOnlyGuard.record(refusal)
                throw ReadOnlyRefusal(detail: refusal.detail)
            }
        }
        let method = (request.httpMethod ?? "GET").uppercased()
        let path = url.path
        let profile = profileSelector(for: request)

        let purpose: ControlSocket.Purpose
        var ticketProfile = profile
        if path == "/api/profiles" && method == "POST" {
            purpose = .profileCreate
            ticketProfile = nil
        } else if path.hasPrefix("/api/profiles/"), method == "PATCH" || method == "DELETE",
                  path.split(separator: "/").count == 3 {
            purpose = .profileRegistry
            ticketProfile = String(path.split(separator: "/")[2]).removingPercentEncoding
        } else if let name = profileNameRoute(path) {
            // Capiz (Stage 2): `/api/profiles/{name}/soul` etc. act on {name}, whatever the query says.
            purpose = .nativeHTTP
            ticketProfile = name
        } else {
            purpose = .nativeHTTP
        }
        let minted = try controlSocket.ticket(purpose: purpose, profile: servedName(ticketProfile, controlSocket))
        // Page-supplied credentials and the ignored X-Hermes-Profile header never reach the gateway.
        for header in ["Origin", "Referer", "X-Hermes-Session-Token", "Authorization", "X-Hermes-Gateway-Ticket", "X-Hermes-Profile"] {
            request.setValue(nil, forHTTPHeaderField: header)
        }
        request.url = try boundURL(url, to: minted.identity)
        request.setValue(minted.ticket, forHTTPHeaderField: "X-Hermes-Gateway-Ticket")
    }

    /// For a WebSocket aimed at the gateway listener: returns the URL to dial (credential query
    /// params removed), the subprotocols, and extra headers.
    static func authorizeSocket(_ url: URL, requestedProtocols: [String], controlSocket: ControlSocket) throws
        -> (url: URL, protocols: [String], headers: [String: String]) {
        var components = URLComponents(url: url, resolvingAgainstBaseURL: false)!
        let query = components.queryItems ?? []
        let profile = query.first(where: { $0.name == "profile" })?.value
        components.queryItems = query.filter { !["ticket", "token", "native_dial", "internal"].contains($0.name) }
        if components.queryItems?.isEmpty == true { components.queryItems = nil }
        let cleanURL = components.url ?? url
        let path = url.path
        // Capiz (Stage 2): backstop for the live read-only guard (WebSocketBridge checks first).
        if ReadOnlyGuard.isEnabled {
            let raw = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? path
            guard ReadOnlyGuard.allowedSocketPaths.contains(raw) else {
                throw ReadOnlyRefusal(detail: "Read-only live test: this socket was not opened.")
            }
        }

        if path.hasPrefix("/api/plugins/") {
            // Plugin sockets take a native-http ticket as a header.
            let minted = try controlSocket.ticket(purpose: .nativeHTTP, profile: servedName(profile, controlSocket))
            return (try boundURL(cleanURL, to: minted.identity), requestedProtocols.filter { !$0.hasPrefix("hermes-gateway-ticket.") },
                    ["X-Hermes-Gateway-Ticket": minted.ticket])
        }
        let hostScope = path.hasSuffix("/api/ws")
        let minted = try controlSocket.ticket(purpose: .interactive, profile: hostScope ? nil : servedName(profile, controlSocket),
                                              hostScope: hostScope)
        var protocols = requestedProtocols.filter { !$0.hasPrefix("hermes-gateway-ticket.") && $0 != "hermes-gateway-v1" }
        protocols.insert(contentsOf: ["hermes-gateway-v1", "hermes-gateway-ticket.\(minted.ticket)"], at: 0)
        return (try boundURL(cleanURL, to: minted.identity), protocols, [:])
    }

    // MARK: - Helpers

    private static func profileSelector(for request: URLRequest) -> String? {
        if let url = request.url, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems {
            for name in ["profile", "recents_profile"] {
                if let value = items.first(where: { $0.name == name })?.value, !value.isEmpty, value != "current" { return value }
            }
        }
        if let body = request.httpBody, body.count < 4 * 1024 * 1024,
           let json = try? JSONSerialization.jsonObject(with: body) as? [String: Any],
           let value = json["profile"] as? String, !value.isEmpty, value != "current" {
            return value
        }
        return nil
    }

    /// Only pass profile names the gateway actually serves; anything else mints for the default home
    /// and the gateway answers with its own precise error.
    private static func servedName(_ name: String?, _ controlSocket: ControlSocket) -> String? {
        guard let name, let identity = try? controlSocket.identify() else { return nil }
        return identity.servedProfiles[name] != nil ? name : nil
    }
}
