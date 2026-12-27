import Foundation
import WebKit

/// Native WebSocket transport for the page. The page's `WebSocket` is replaced by a shim that
/// talks to this bridge, so sockets carry no browser `Origin` header and survive the
/// custom-scheme page origin. Events are delivered to `window.__hsWS._dispatch(id, event)`.
///
/// Security round: sockets only ever go to the gateway listener (NetworkPolicy), never through a system proxy
/// (sec-net-2), never follow an HTTP redirect (sec-local-7: the ticket header and subprotocol would travel with it),
/// and a server-chosen subprotocol that carries a ticket is never handed to page script. Refusals are always logged.
final class WebSocketBridge: NSObject, URLSessionWebSocketDelegate {
    weak var webView: WKWebView?

    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 60 * 60
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.connectionProxyDictionary = NetworkProxy.noProxyDictionary
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()

    private var sockets: [String: URLSessionWebSocketTask] = [:]
    private var idsByTask: [Int: String] = [:]
    /// Capiz (Stage 2): socket id -> URL path, so the read-only guard knows which frames are JSON-RPC.
    private var paths: [String: String] = [:]

    /// Capiz: only the gateway listener may be dialed; it gets a fresh interactive ticket.
    var policy: NetworkPolicy?
    private let ticketQueue = DispatchQueue(label: "hermes-studio.ws.tickets", qos: .userInitiated)

    func open(id: String, urlString: String, protocols: [String], headers: [String: String]) -> String? {
        guard let url = URL(string: urlString), let scheme = url.scheme?.lowercased(), scheme == "ws" || scheme == "wss" else {
            ReadOnlyGuard.notePolicyBlock(method: "WS", target: "(not a ws(s) URL)")   // fix3 (L1)
            return "Invalid WebSocket URL"
        }
        guard let policy else {
            // Capiz (Stage 2): the read-only guard never dials without the network policy.
            if ReadOnlyGuard.isEnabled { return "Read-only live test: no network policy." }
            connect(id: id, url: url, protocols: protocols, headers: headers)
            return nil
        }
        ticketQueue.async { [weak self] in
            // Any page-supplied credential (`?ticket=`, `?token=`, or a `hermes-gateway-ticket.<t>`
            // subprotocol such as the P2 placeholder `hermes-gateway-ticket.native`) is dropped and
            // replaced by a freshly minted ticket in GatewayAuth.authorizeSocket.
            if let refusal = policy.refusalForSocket(url) {
                // fix3 (L1): counted as refusedPolicy under the guard (any host, external ones included); always logged
                // (security round, sec-web-8).
                let guardLogged = ReadOnlyGuard.notePolicyBlock(method: "WS", url: url)
                SecurityLog.note("socket", "ws blocked \(url.host ?? ""):\(NetworkPolicy.effectivePort(url) ?? 0)\(url.path)", quiet: guardLogged)
                DispatchQueue.main.async {
                    self?.dispatch(id, ["type": "error", "message": refusal])
                    self?.dispatch(id, ["type": "close", "code": 4403, "reason": NetworkPolicy.blockedCode, "wasClean": false])
                }
                return
            }
            // Capiz (Stage 2): only /api/ws and the Kanban events socket open in the read-only
            // test, decided before a ticket is minted.
            if let refusal = ReadOnlyGuard.checkUpgrade(url) {
                DispatchQueue.main.async {
                    self?.dispatch(id, ["type": "error", "message": refusal.detail])
                    self?.dispatch(id, ["type": "close", "code": 4403, "reason": "studio_readonly", "wasClean": false])
                }
                return
            }
            do {
                let auth = try GatewayAuth.authorizeSocket(url, requestedProtocols: protocols, controlSocket: policy.controlSocket)
                DispatchQueue.main.async {
                    self?.connect(id: id, url: auth.url, protocols: auth.protocols, headers: headers.merging(auth.headers) { $1 })
                }
            } catch {
                DispatchQueue.main.async {
                    self?.dispatch(id, ["type": "error", "message": error.localizedDescription])
                    self?.dispatch(id, ["type": "close", "code": 4401, "reason": error.localizedDescription, "wasClean": false])
                }
            }
        }
        return nil
    }

    private func connect(id: String, url: URL, protocols: [String], headers: [String: String]) {
        if DevHarness.isEnabled {
            Log.info("ws open \(url.host ?? ""):\(NetworkPolicy.effectivePort(url) ?? 0)\(url.path) protocols=\(protocols.map { $0.hasPrefix("hermes-gateway-ticket.") ? "hermes-gateway-ticket.<redacted>" : $0 })")
        }
        var request = URLRequest(url: url)
        request.timeoutInterval = 30
        for (name, value) in headers where !["origin", "x-hermes-session-token", "authorization"].contains(name.lowercased()) {
            request.setValue(value, forHTTPHeaderField: name)
        }
        if !protocols.isEmpty {
            request.setValue(protocols.joined(separator: ", "), forHTTPHeaderField: "Sec-WebSocket-Protocol")
        }
        let task = session.webSocketTask(with: request)
        task.maximumMessageSize = 64 * 1024 * 1024
        sockets[id] = task
        idsByTask[task.taskIdentifier] = id
        paths[id] = URLComponents(url: url, resolvingAgainstBaseURL: false)?.percentEncodedPath ?? url.path
        task.resume()
        receive(on: task, id: id)
    }

    func send(id: String, text: String?, base64: String?) {
        guard let task = sockets[id] else { return }
        var outgoing = text
        if ReadOnlyGuard.isEnabled {
            // Capiz (Stage 2): every outgoing frame passes the read-only guard. JSON-RPC on /api/ws is
            // judged frame by frame; binary frames there, and every frame on any other socket (the Kanban
            // events socket is subscribe-only), are refused.
            let path = paths[id] ?? ""
            guard path == "/api/ws" else { ReadOnlyGuard.refuseFrame(socketPath: path, binary: text == nil); return }
            guard let text else { ReadOnlyGuard.refuseBinary(); return }
            switch ReadOnlyGuard.checkOutgoing(text) {
            case .forward(let checked):
                outgoing = checked
            case .refuse(let replies, _):
                // The page registered the request id before sending, so a local error settles the call.
                DispatchQueue.main.async { [weak self] in
                    for reply in replies { self?.dispatch(id, ["type": "message", "data": reply, "binary": false]) }
                }
                return
            }
        }
        let message: URLSessionWebSocketTask.Message
        if let text = outgoing { if DevHarness.isEnabled { Self.traceRPC(outgoing: true, text) }; message = .string(text) }
        else if let base64, let data = Data(base64Encoded: base64) { message = .data(data) }
        else { return }
        task.send(message) { [weak self] error in
            if let error { self?.dispatch(id, ["type": "error", "message": error.localizedDescription]) }
        }
    }

    func close(id: String, code: Int?, reason: String?) {
        guard let task = sockets[id] else { return }
        let closeCode = URLSessionWebSocketTask.CloseCode(rawValue: code ?? 1000) ?? .normalClosure
        task.cancel(with: closeCode, reason: reason?.data(using: .utf8))
    }

    func closeAll() {
        for task in sockets.values { task.cancel(with: .goingAway, reason: nil) }
        sockets.removeAll()
        idsByTask.removeAll()
        paths.removeAll()
    }

    private func receive(on task: URLSessionWebSocketTask, id: String) {
        task.receive { [weak self, weak task] result in
            guard let self, let task else { return }
            switch result {
            case .success(.string(let text)):
                if DevHarness.isEnabled { Self.traceRPC(outgoing: false, text) }
                self.dispatch(id, ["type": "message", "data": text, "binary": false])
                self.receive(on: task, id: id)
            case .success(.data(let data)):
                self.dispatch(id, ["type": "message", "data": data.base64EncodedString(), "binary": true])
                self.receive(on: task, id: id)
            case .success:
                self.receive(on: task, id: id)
            case .failure:
                // Close/cancel is reported by the delegate; nothing to do here.
                break
            }
        }
    }

    // MARK: - URLSessionWebSocketDelegate

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask, didOpenWithProtocol protocol: String?) {
        guard let id = idsByTask[webSocketTask.taskIdentifier] else { return }
        var chosen = `protocol` ?? ""
        if chosen.lowercased().hasPrefix("hermes-gateway-ticket.") {
            // sec-local-7: a server that echoes the ticket subprotocol never hands the ticket to page script.
            SecurityLog.note("socket", "a server chose a ticket subprotocol; not shown to the page")
            chosen = ""
        }
        dispatch(id, ["type": "open", "protocol": chosen])
    }

    /// sec-local-7: a WebSocket upgrade never follows a redirect (the ticket would travel to the new target).
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        let guardLogged = request.url.map { ReadOnlyGuard.notePolicyBlock(method: "REDIRECT", url: $0) } ?? false
        SecurityLog.note("socket", "ws redirect refused to \(SecurityLog.target(request.url))", quiet: guardLogged)
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                    didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        guard let id = idsByTask.removeValue(forKey: webSocketTask.taskIdentifier) else { return }
        sockets.removeValue(forKey: id)
        paths.removeValue(forKey: id)
        let reasonText = reason.flatMap { String(data: $0, encoding: .utf8) } ?? ""
        dispatch(id, ["type": "close", "code": closeCode.rawValue, "reason": reasonText, "wasClean": true])
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let id = idsByTask.removeValue(forKey: task.taskIdentifier) else { return }
        sockets.removeValue(forKey: id)
        paths.removeValue(forKey: id)
        if let error {
            dispatch(id, ["type": "error", "message": error.localizedDescription])
        }
        dispatch(id, ["type": "close", "code": 1006, "reason": error?.localizedDescription ?? "", "wasClean": false])
    }

    // MARK: - Dev-only RPC trace

    /// Capiz (dev harness only, CAPIZ_DEV=1): one log line per JSON-RPC frame so
    /// tests can see which methods were sent, whether they named a `profile`, and how the gateway
    /// answered. Only the method, request id, profile name and error codes are written: the numeric
    /// code and `data.reason` when it is a machine code (snake_case, e.g. `studio_readonly`). Never
    /// params, error message text (MCP errors can name servers and paths), tickets or keys.
    /// Streaming deltas are skipped.
    private static func traceRPC(outgoing: Bool, _ text: String) {
        guard text.count < 4_000_000, let data = text.data(using: .utf8),
              let frame = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
        let rid = frame["id"].map { "\($0)" } ?? "-"
        if let method = frame["method"] as? String {
            let params = frame["params"] as? [String: Any]
            if method == "event" {
                guard !outgoing, let type = params?["type"] as? String else { return }
                if type.hasSuffix(".delta") || type.hasSuffix(".chunk") || type.contains("progress") { return }
                Log.info("rpc< event \(type)")
                return
            }
            let profile = (params?["profile"] as? String).map { $0.isEmpty ? "''" : $0 } ?? "-"
            Log.info("rpc\(outgoing ? ">" : "< request") id=\(rid) \(method) profile=\(profile)")
            return
        }
        guard frame["id"] != nil else { return }
        if let error = frame["error"] as? [String: Any] {
            let code = (error["code"] as? NSNumber).map { "\($0.intValue)" } ?? "?"
            let detail = error["data"] as? [String: Any]
            let reason = Self.machineCode(detail?["reason"]).map { " reason=\($0)" } ?? ""
            Log.info("rpc\(outgoing ? ">" : "<") id=\(rid) error code=\(code)\(reason)")
        } else {
            Log.info("rpc\(outgoing ? ">" : "<") id=\(rid) ok")
        }
    }

    /// A short snake_case machine code (`studio_readonly`, `not_found`), else nil: free text never reaches the log.
    static func machineCode(_ value: Any?) -> String? {
        guard let text = value as? String, (1...48).contains(text.count),
              let first = text.unicodeScalars.first, ("a"..."z").contains(first),
              text.unicodeScalars.allSatisfy({ ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "_" }) else { return nil }
        return text
    }

    // MARK: - Delivery

    private func dispatch(_ id: String, _ event: [String: Any]) {
        guard let webView,
              let idJSON = try? JSONSerialization.data(withJSONObject: id, options: [.fragmentsAllowed]),
              let eventJSON = try? JSONSerialization.data(withJSONObject: event),
              let idString = String(data: idJSON, encoding: .utf8),
              let eventString = String(data: eventJSON, encoding: .utf8) else { return }
        webView.evaluateJavaScript("window.__hsWS && window.__hsWS._dispatch(\(idString), \(eventString));", completionHandler: nil)
    }
}
