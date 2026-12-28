import Foundation

/// What Tailscale says about this Mac, as far as the phone needs it.
struct PhoneNet: Equatable {
    /// Where https://<this Mac>:8444 leads. `other`: something else has this port already.
    enum Way: Equatable { case none, ours, other }
    var name: String                // "mac.tail1234.ts.net"
    var login: String               // the owner of this Mac in Tailscale
    var way: Way
    var open: Bool                  // Funnel: the whole internet could come to this port

    /// How Capiz writes down where it has made an entry.
    var entry: String { "\(name) \(login)" }
    func isHere(_ entry: String) -> Bool { entry.hasPrefix(name + " ") }
    /// The same account in the same network, but this Mac had another name then.
    func isOldName(_ entry: String) -> Bool {
        let parts = entry.split(separator: " ", maxSplits: 1).map(String.init)
        return parts.count == 2 && parts[1] == login && parts[0] != name && parts[0].drop { $0 != "." } == name.drop { $0 != "." }
    }
}

enum PhoneNetProblem: String, Error { case missing, off, strange, direct }

/// Asks and tells Tailscale by its own program. It only ever touches the one entry for the phone, and never turns on Funnel.
struct PhoneTailscale {
    static let publicPort = 8444
    let port: Int                   // where Capiz listens on this Mac
    var runner: CodeRunning = CodeRunner()
    var programs = ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale"]

    private var target: String { "http://127.0.0.1:\(port)" }

    func look() async -> Result<PhoneNet, PhoneNetProblem> {
        guard program != nil else { return .failure(.missing) }
        async let first = ask(["status", "--json"]), second = ask(["serve", "status", "--json"])
        guard let status = await first else { return .failure(.off) }
        guard let serve = await second else { return .failure(.strange) }
        return PhoneTailscale.read(status, serve, target: target)
    }

    /// Pure. Whatever is not as expected is a refusal.
    static func read(_ status: [String: Any], _ serve: [String: Any], target: String) -> Result<PhoneNet, PhoneNetProblem> {
        guard status["BackendState"] as? String == "Running" else { return .failure(.off) }
        // Without a network device of its own Tailscale passes every port on to 127.0.0.1 as it comes: then the names in the headers would be worth nothing.
        guard status["TUN"] as? Bool != false else { return .failure(.direct) }
        guard let me = status["Self"] as? [String: Any], let dns = me["DNSName"] as? String, let user = me["UserID"] as? NSNumber,
              let users = status["User"] as? [String: Any], let owner = users[user.stringValue] as? [String: Any], let login = owner["LoginName"] as? String else { return .failure(.strange) }
        let name = (dns.hasSuffix(".") ? String(dns.dropLast()) : dns).lowercased()
        guard isName(name), !login.isEmpty, login.utf8.allSatisfy({ (33...126).contains($0) }) else { return .failure(.strange) }

        let host = "\(name):\(publicPort)", tcp = (serve["TCP"] as? [String: Any])?[String(publicPort)] as? [String: Any]
        let web = (serve["Web"] as? [String: Any])?[host], ours = isPlain(tcp) && isOurs(web, target)
        // The Mac had another name when Capiz made the entry: it is Capiz's all the same, and leads nowhere now.
        let old = (serve["Web"] as? [String: Any] ?? [:]).filter { $0.key.hasSuffix(":\(publicPort)") }.values
        let left = web == nil && !old.isEmpty && isPlain(tcp) && old.allSatisfy { isOurs($0, target) }
        let funnel = (serve["AllowFunnel"] as? [String: Any])?.contains { $0.key.hasSuffix(":\(publicPort)") && ($0.value as? Bool) != false } ?? false
        return .success(PhoneNet(name: name, login: login, way: ours ? .ours : (tcp == nil && web == nil) || left ? .none : .other, open: funnel))
    }
    private static func isPlain(_ tcp: [String: Any]?) -> Bool { tcp?.count == 1 && tcp?["HTTPS"] as? Bool == true }
    /// Everything at this address leads to Capiz, and nothing else is there.
    private static func isOurs(_ web: Any?, _ target: String) -> Bool {
        guard let handlers = (web as? [String: Any])?["Handlers"] as? [String: Any], handlers.count == 1, let only = handlers["/"] as? [String: Any] else { return false }
        return only.count == 1 && only["Proxy"] as? String == target
    }

    static func isName(_ name: String) -> Bool {
        name.hasSuffix(".ts.net") && name.utf8.count <= 200 && !name.contains("..") && !name.hasPrefix(".")
            && name.utf8.allSatisfy { (97...122).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 46 }
    }

    /// The one entry: this port of the Mac's own Tailscale name leads to Capiz. The first time after a click and a question in Capiz's window.
    func connect() async -> Bool { await run(["serve", "--bg", "--https=\(PhoneTailscale.publicPort)", target], seconds: 30)?.status == 0 }
    func disconnect() async -> Bool { await run(["serve", "--https=\(PhoneTailscale.publicPort)", "off"], seconds: 15)?.status == 0 }

    private var program: String? { programs.first { FileManager.default.isExecutableFile(atPath: $0) } }

    private func run(_ arguments: [String], seconds: Double) async -> CodeJobResult? {
        guard let program else { return nil }
        // TAILSCALE_BE_CLI: the program of the app is the app itself and the command line in one.
        return await runner.run(CodeJob(program: URL(fileURLWithPath: program), arguments: arguments, folder: URL(fileURLWithPath: "/"),
                                        environment: ["PATH": "/usr/bin:/bin", "HOME": NSHomeDirectory(), "TAILSCALE_BE_CLI": "1"], byteLimit: 4 << 20, seconds: seconds))
    }

    private func ask(_ arguments: [String]) async -> [String: Any]? {
        guard let result = await run(arguments, seconds: 10), result.status == 0, !result.cut else { return nil }
        // Both outputs come together, and a line about versions can stand in front.
        guard let from = result.output.firstIndex(of: UInt8(ascii: "{")) else { return nil }
        return (try? JSONSerialization.jsonObject(with: Data(result.output[from...]))) as? [String: Any]
    }
}
