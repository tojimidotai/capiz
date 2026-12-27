import Foundation

/// Client for the Hermes gateway's private control socket (`$HERMES_HOME/gateway.sock`).
///
/// This is how Hermes Desktop discovers the gateway's loopback listener (`identify` → `api_origin`)
/// and obtains one-use, 30-second credentials (`session-ticket`). The socket only answers peers
/// running as the same macOS user. One JSON line per connection, one JSON line back.
final class ControlSocket {
    struct Identity {
        let apiOrigin: URL
        let instanceId: String
        let state: String
        let pid: Int?
        let codeVersion: String?
        let defaultProfileHome: String
        /// profile name -> profile home path ("default" -> ~/.hermes)
        let servedProfiles: [String: String]
        let raw: [String: Any]
        /// When that process began: its number alone can belong to another one after a restart.
        var started: UInt64? = nil
    }

    enum Purpose: String {
        case interactive
        case nativeHTTP = "native-http"
        case profileCreate = "native-profile-create"
        case profileRegistry = "native-profile-registry"
    }

    enum ControlError: LocalizedError {
        case socketMissing(String)
        case insecure(String)
        case io(String)
        case refused(String)
        var errorDescription: String? {
            switch self {
            case .socketMissing(let s): return "Hermes isn't running (no control socket at \(s))."
            case .insecure(let s): return "Refusing an insecure control socket: \(s)"
            case .io(let s): return "Control socket error: \(s)"
            case .refused(let s): return "Hermes refused the request: \(s)"
            }
        }
    }

    let hermesHome: URL
    private let queue = DispatchQueue(label: "hermes-studio.control-socket", qos: .userInitiated)
    private var cachedIdentity: Identity?
    private let lock = NSLock()

    init(hermesHome: URL = AppPaths.hermesHome) {
        self.hermesHome = hermesHome
    }

    var identity: Identity? {
        lock.lock(); defer { lock.unlock() }
        return cachedIdentity
    }

    func invalidate() {
        lock.lock(); cachedIdentity = nil; lock.unlock()
    }

    // MARK: - Verbs

    /// `identify`: discover the live gateway listener. Cached until `invalidate()` or a control-socket failure
    /// (security round, sec-local-11: a socket that is missing or refuses clears the cache, so no later decision runs
    /// on a gateway that is gone).
    func identify(refresh: Bool = false) throws -> Identity {
        if !refresh, let cached = identity { return cached }
        let reply: [String: Any]
        do { reply = try request(["protocol": 1, "id": 1, "verb": "identify"]) } catch { invalidate(); throw error }
        guard let result = reply["result"] as? [String: Any],
              let originString = result["api_origin"] as? String, let origin = URL(string: originString),
              let host = origin.host, host == "127.0.0.1" || host == "::1" || host == "[::1]",
              origin.scheme?.lowercased() == "http", let port = origin.port, port > 0, port != NetworkPolicy.legacyAPIServerPort else {
            invalidate()
            throw ControlError.refused("identify returned no loopback api_origin")
        }
        var served: [String: String] = [:]
        let homePath = hermesHome.standardizedFileURL.path
        for entry in result["served_profiles"] as? [[String: Any]] ?? [] {
            let home = (entry["home"] as? String) ?? (entry["profile_id"] as? String) ?? ""
            guard !home.isEmpty else { continue }
            let standardized = URL(fileURLWithPath: home).standardizedFileURL.path
            let name: String
            if standardized == homePath { name = "default" }
            else if standardized.hasPrefix(homePath + "/profiles/") { name = URL(fileURLWithPath: standardized).lastPathComponent }
            else { name = (entry["name"] as? String) ?? URL(fileURLWithPath: standardized).lastPathComponent }
            served[name] = home
        }
        if served["default"] == nil { served["default"] = homePath }
        let identity = Identity(
            apiOrigin: origin,
            instanceId: result["instance_id"] as? String ?? "",
            state: result["state"] as? String ?? "unknown",
            pid: result["pid"] as? Int,
            codeVersion: result["code_version"] as? String,
            defaultProfileHome: served["default"] ?? homePath,
            servedProfiles: served,
            raw: result,
            started: (result["pid"] as? Int).flatMap(Int32.init(exactly:)).flatMap(ListenerOwner.started))
        lock.lock(); cachedIdentity = identity; lock.unlock()
        return identity
    }

    /// A minted ticket and the gateway identity it was minted for (security round, sec-local-1): the caller must send
    /// the ticket only to `identity.apiOrigin` (scheme, host and port), never to a URL the page chose.
    struct Minted {
        let ticket: String
        let identity: Identity
    }

    /// The gateway restarted (new runtime instance, usually a new port). Capiz does not retry silently: the cached
    /// identity is refreshed and the request fails, so the page rediscovers the listener (sec-local-1).
    struct GatewayRestarted: LocalizedError {
        var errorDescription: String? { "Hermes restarted on a new address; Capiz is reconnecting." }
    }

    /// The listener port is not held by the gateway process the control socket named (sec-local-1).
    struct ListenerMismatch: LocalizedError {
        let port: Int
        var errorDescription: String? { "The gateway's port \(port) is held by another process; Capiz sent nothing to it." }
    }

    /// `session-ticket`: a single-use credential valid for ~30 s.
    /// - profile: a served profile name ("default", "juniper", …); nil = default home.
    /// Before minting, the listener port must belong to the gateway process (`identify` → `pid`), and a connection has to end up there.
    func ticket(purpose: Purpose, profile: String? = nil, hostScope: Bool = false) throws -> Minted {
        let identity = try identify()
        try verifyListenerOwner(identity)
        try proveListener(identity)
        let home = profile.flatMap { identity.servedProfiles[$0] } ?? identity.defaultProfileHome
        var params: [String: Any] = ["profile_id": home, "instance_id": identity.instanceId, "purpose": purpose.rawValue]
        if hostScope && purpose == .interactive { params["scope"] = "host" }
        do {
            let reply = try request(["protocol": 1, "id": 1, "verb": "session-ticket", "params": params])
            guard let result = reply["result"] as? [String: Any], let ticket = result["ticket"] as? String, !ticket.isEmpty else {
                throw ControlError.refused("no ticket in reply")
            }
            return Minted(ticket: ticket, identity: identity)
        } catch ControlError.refused(let message) where message.contains("stale") || message.contains("instance") {
            // The gateway restarted: refresh the identity for the next request, but send nothing now.
            invalidate()
            _ = try? identify(refresh: true)
            Log.info("gateway restarted (stale runtime instance); identity refreshed, request not retried")
            throw GatewayRestarted()
        } catch {
            invalidate()
            throw error
        }
    }

    /// sec-local-1: the TCP listener on the gateway's port must be owned by the gateway's own pid.
    func verifyListenerOwner(_ identity: Identity) throws {
        guard let port = identity.apiOrigin.port else { throw ControlError.refused("identify returned no port") }
        guard let pid = identity.pid, pid > 0, pid <= Int(Int32.max) else {
            invalidate()
            SecurityLog.note("socket", "refused to mint: identify named no gateway pid")
            throw ControlError.refused("identify named no gateway process")
        }
        guard ListenerOwner.process(Int32(pid), listensOn: port), identity.started == nil || identity.started == ListenerOwner.started(Int32(pid)) else {
            invalidate()
            SecurityLog.note("socket", "refused to mint: 127.0.0.1:\(port) is not held by the gateway (pid \(pid))")
            throw ListenerMismatch(port: port)
        }
    }

    /// The gateway can hold its port and still not get what is sent there: somebody who listens at 127.0.0.1 alone, seen or unseen, takes the connections of
    /// one that listens at all addresses. So one empty connection to the address of the ticket has to arrive first. A gateway that takes none is busy, and gets
    /// as long as for an answer of its control socket.
    private func proveListener(_ identity: Identity) throws {
        guard let port = identity.apiOrigin.port, let pid = identity.pid.flatMap(Int32.init(exactly:)) else { throw ControlError.refused("identify named no gateway process") }
        switch ListenerOwner.proof(port, isV6: identity.apiOrigin.host != "127.0.0.1", by: pid, seconds: 5) {
        case .yes: return
        case .busy: throw ControlError.io("Hermes takes no connection at the moment")
        case .no:
            invalidate()
            SecurityLog.note("socket", "refused to mint: a connection to port \(port) does not end up in the gateway (pid \(pid))")
            throw ListenerMismatch(port: port)
        }
    }

    /// `status`: lightweight liveness / work snapshot.
    func status() throws -> [String: Any] {
        let reply = try request(["protocol": 1, "id": 1, "verb": "status"])
        return reply["result"] as? [String: Any] ?? reply
    }

    // MARK: - Transport

    private func socketPath() throws -> String {
        let direct = hermesHome.appendingPathComponent("gateway.sock").path
        if FileManager.default.fileExists(atPath: direct) { return direct }
        // Long homes publish a pointer file to $TMPDIR/hermes-gw-<hash>/control.sock.
        let pointer = hermesHome.appendingPathComponent("gateway.sock.path")
        if let target = try? String(contentsOf: pointer, encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines),
           !target.isEmpty {
            let url = URL(fileURLWithPath: target)
            guard url.lastPathComponent == "control.sock", url.deletingLastPathComponent().lastPathComponent.hasPrefix("hermes-gw-") else {
                throw ControlError.insecure("unexpected pointer target")
            }
            // sec-local-11: the pointer's folder must be a real folder of this user that nobody else can enter
            // (Hermes creates it 0700; `_private_directory`).
            var st = stat()
            let parent = url.deletingLastPathComponent().path
            guard lstat(parent, &st) == 0, (st.st_mode & S_IFMT) == S_IFDIR, st.st_uid == getuid(), (st.st_mode & 0o077) == 0 else {
                throw ControlError.insecure("pointer target folder is not private to this user")
            }
            return target
        }
        throw ControlError.socketMissing(direct)
    }

    private func verifyOwnership(_ path: String) throws {
        var st = stat()
        guard lstat(path, &st) == 0 else { throw ControlError.socketMissing(path) }
        guard (st.st_mode & S_IFMT) == S_IFSOCK else { throw ControlError.insecure("not a socket") }
        guard st.st_uid == getuid() else { throw ControlError.insecure("socket not owned by this user") }
        guard (st.st_mode & 0o077) == 0 else { throw ControlError.insecure("socket permissions too open") }
    }

    /// The only verbs Capiz ever sends (`identify`, `session-ticket`, `status`). Capiz (Stage 2 integration):
    /// checked at run time too, before the socket is opened, so a future call site can't send anything else; with the
    /// read-only guard on, ReadOnlyGuard has the final say (same list today).
    static let knownVerbs: Set<String> = ["identify", "session-ticket", "status"]

    private func request(_ payload: [String: Any]) throws -> [String: Any] {
        let verb = payload["verb"] as? String ?? ""
        guard Self.knownVerbs.contains(verb) else { throw ControlError.refused("unknown control verb") }
        guard ReadOnlyGuard.allowsControlVerb(verb) else { throw ControlError.refused("studio_readonly") }
        let path = try socketPath()
        try verifyOwnership(path)
        var data = try JSONSerialization.data(withJSONObject: payload)
        data.append(0x0A)

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { throw ControlError.io("socket() failed: \(errno)") }
        defer { close(fd) }
        var timeout = timeval(tv_sec: 5, tv_usec: 0)
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, socklen_t(MemoryLayout<timeval>.size))
        var nosigpipe: Int32 = 1
        setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &nosigpipe, socklen_t(MemoryLayout<Int32>.size))

        var addr = sockaddr_un()
        addr.sun_family = sa_family_t(AF_UNIX)
        let pathBytes = Array(path.utf8)
        let capacity = MemoryLayout.size(ofValue: addr.sun_path)
        guard pathBytes.count < capacity else { throw ControlError.io("socket path too long") }
        withUnsafeMutableBytes(of: &addr.sun_path) { raw in
            raw.copyBytes(from: pathBytes)
            raw[pathBytes.count] = 0
        }
        let connected = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        guard connected == 0 else {
            throw errno == ECONNREFUSED || errno == ENOENT ? ControlError.socketMissing(path) : ControlError.io("connect failed: \(errno)")
        }
        // Same-uid peer check (the gateway does the same on its side).
        var peerUID: uid_t = 0, peerGID: gid_t = 0
        guard getpeereid(fd, &peerUID, &peerGID) == 0 else {
            throw ControlError.insecure("peer identity unavailable")   // sec-local-11: fail closed
        }
        guard peerUID == getuid() else {
            throw ControlError.insecure("peer is another user")
        }

        let written = data.withUnsafeBytes { write(fd, $0.baseAddress, data.count) }
        guard written == data.count else { throw ControlError.io("short write") }

        var response = Data()
        var buffer = [UInt8](repeating: 0, count: 16 * 1024)
        while response.count < 512 * 1024 {
            let n = read(fd, &buffer, buffer.count)
            if n <= 0 { break }
            response.append(buffer, count: n)
            if response.last == 0x0A { break }
        }
        guard !response.isEmpty,
              let object = try? JSONSerialization.jsonObject(with: response) as? [String: Any] else {
            throw ControlError.io("empty or invalid reply")
        }
        if let ok = object["ok"] as? Bool, !ok {
            throw ControlError.refused(object["error"] as? String ?? "unknown error")
        }
        return object
    }
}
