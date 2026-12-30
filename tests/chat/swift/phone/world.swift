import CryptoKit
import Foundation

let WEB = Kit.root.appendingPathComponent("Capiz/Web")
let NAME = "mac.tail0abc.ts.net", HOST = "\(NAME):8444", ME = "owner@example.com"
let HOME = PhoneNet(name: NAME, login: ME, way: .none, open: false)      // what the owner says yes to

/// What Tailscale would say. `serve`: its entries.
final class FakeTailscale: CodeRunning {
    static let ours: [String: Any] = ["TCP": ["443": ["HTTPS": true], "8444": ["HTTPS": true]],
                                      "Web": ["\(NAME):443": ["Handlers": ["/": ["Proxy": "http://127.0.0.1:9119"]]], HOST: ["Handlers": ["/": ["Proxy": "http://127.0.0.1:PORT"]]]]]
    var state = "Running", login = ME, name = NAME, refuses = false, serve = FakeTailscale.ours, port = 0, commands: [[String]] = []
    private let one = NSLock()          // Capiz asks two things at once
    func run(_ job: CodeJob) async -> CodeJobResult { one.withLock { answer(job) } }
    private func answer(_ job: CodeJob) -> CodeJobResult {
        commands.append(job.arguments)
        func say(_ value: Any, _ before: String = "") -> CodeJobResult {
            CodeJobResult(output: Data((before + text(value).replacingOccurrences(of: "PORT", with: String(port))).utf8), status: 0, cut: false, timedOut: false)
        }
        switch job.arguments {
        case ["status", "--json"]:
            return say(["BackendState": state, "Self": ["DNSName": "\(name).", "UserID": 7], "User": ["7": ["LoginName": login], "8": ["LoginName": "guest@example.com"]]], "Warning: client version differs\n")
        case ["serve", "status", "--json"]: return say(serve)
        case ["serve", "--bg", "--https=8444", "http://127.0.0.1:\(port)"]:
            if refuses || state != "Running" { return CodeJobResult(output: Data(), status: 1, cut: false, timedOut: false) }
            serve = FakeTailscale.ours
            return say([:])
        case ["serve", "--https=8444", "off"]:
            if state != "Running" { return CodeJobResult(output: Data(), status: 1, cut: false, timedOut: false) }     // as the real one
            serve = [:]
            return say([:])
        default: return CodeJobResult(output: Data(), status: 1, cut: false, timedOut: false)
        }
    }
}

/// Capiz with the phone turned on, on any free port.
@MainActor final class PhoneWorld {
    let store = FakeStore(), omlx = FakeOmlx(), asker = FakeAsker(), desk = FakeDesk(), tailscale = FakeTailscale(), finder = FakeFinder(), other = FakeFinder(.firecrawl)
    let reader: FakeReader, center: ChatCenter, bridge: ChatBridge, access: PhoneAccess, hub: PhoneHub, files: PhoneFiles
    let port: Int
    static let folder = Kit.work.appendingPathComponent("phone")
    var clock = 5_000.0

    init(port: Int, moves: Bool = false) {
        self.port = port
        tailscale.port = port
        reader = FakeReader(store: store)
        center = ChatCenter(.init(store: store, omlx: omlx, asker: asker, reader: reader, web: FakeWeb(), voice: FakeVoice(), request: ChatRequest.self, passage: ChatPassage.self,
                                   finders: [finder, other]))
        bridge = ChatBridge(center: center, desk: desk)
        bridge.readOnly = { false }
        bridge.takeClick = { false }
        bridge.isHere = { false }
        var sums: [String: String] = [:]
        for case let url as URL in FileManager.default.enumerator(at: WEB, includingPropertiesForKeys: nil)! {
            guard let data = try? Data(contentsOf: url) else { continue }
            sums[String(url.path.dropFirst(WEB.path.count + 1))] = SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
        }
        files = PhoneFiles(root: WEB, manifest: sums) { sums[$0] == SHA256.hash(data: $1).map { String(format: "%02x", $0) }.joined() }
        var way = PhoneTailscale(port: port)
        (way.runner, way.programs) = (tailscale, ["/usr/bin/true"])
        var time: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }
        final class Box { var value = 5_000.0 }
        let box = Box()
        if moves { time = { box.value } }
        access = PhoneAccess(folder: PhoneWorld.folder, clock: time)
        hub = PhoneHub(access: access, files: files, tailscale: way, bridge: bridge, clock: time)
        forward = { box.value += $0 }
    }
    let forward: (Double) -> Void
}

/// A free port of this Mac.
func freePort() -> Int {
    let server = PhoneServer(door: { _ in nil }) { _, _ in }
    let port = try! server.start(port: 0)
    server.stop()
    return Int(port)
}

/// What came back: the number, the headers in small letters, the body. nil: the connection was closed without a word.
struct Reply { var status: Int; var headers: [String: String]; var body: Data
    var json: [String: Any] { (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:] }
    var error: String { json["error"] as? String ?? "" }
}

/// Somebody at the other end, who writes whatever he wants.
final class Wire: @unchecked Sendable {
    let socket: Int32
    init?(_ port: Int) {
        socket = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        var yes: Int32 = 1, wait = timeval(tv_sec: 4, tv_usec: 0), to = sockaddr_in()
        setsockopt(socket, SOL_SOCKET, SO_NOSIGPIPE, &yes, 4)
        setsockopt(socket, SOL_SOCKET, SO_RCVTIMEO, &wait, socklen_t(MemoryLayout<timeval>.size))
        (to.sin_family, to.sin_port, to.sin_addr.s_addr) = (sa_family_t(AF_INET), UInt16(port).bigEndian, INADDR_LOOPBACK.bigEndian)
        let done = withUnsafePointer(to: &to) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(socket, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        if done != 0 { close(socket); return nil }
    }
    deinit { close(socket) }
    func write(_ data: Data) { data.withUnsafeBytes { var at = 0; while at < $0.count { let n = send(socket, $0.baseAddress! + at, $0.count - at, 0); if n <= 0 { return }; at += n } } }
    /// nil: nothing came for a while, or the end.
    func more() -> Data? { var buffer = [UInt8](repeating: 0, count: 65_536); let n = recv(socket, &buffer, buffer.count, 0); return n > 0 ? Data(buffer[0..<n]) : nil }
    func all() -> Data { var out = Data(); while let next = more() { out += next }; return out }
    static func reply(_ data: Data) -> Reply? {
        guard let end = data.range(of: Data("\r\n\r\n".utf8)) else { return nil }
        let lines = String(decoding: data[..<end.lowerBound], as: UTF8.self).components(separatedBy: "\r\n")
        var headers: [String: String] = [:]
        for line in lines.dropFirst() { let at = line.firstIndex(of: ":")!; headers[line[..<at].lowercased()] = line[line.index(after: at)...].trimmingCharacters(in: .whitespaces) }
        return Reply(status: Int(lines[0].split(separator: " ")[1])!, headers: headers, body: Data(data[end.upperBound...]))
    }
}

let good_ = ["Host": HOST, "Tailscale-User-Login": ME, "Origin": "https://\(HOST)", "X-Capiz": "1", "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin"]
/// Off the main thread, because Capiz answers on it.
func raw(_ port: Int, _ text: String) async -> Reply? {
    await withCheckedContinuation { done in DispatchQueue.global().async { guard let wire = Wire(port) else { done.resume(returning: nil); return }; wire.write(Data(text.utf8)); done.resume(returning: Wire.reply(wire.all())) } }
}
func ask(_ port: Int, _ method: String, _ path: String, _ body: Any? = nil, _ change: [String: String?] = [:]) async -> Reply? {
    var headers = good_ as [String: String?]
    for (name, value) in change { headers.updateValue(value, forKey: name) }
    let words = body.map(text) ?? ""
    let lines = headers.compactMap { name, value in value.map { "\(name): \($0)" } }
    return await raw(port, (["\(method) \(path) HTTP/1.1"] + lines + (method == "POST" ? ["Content-Length: \(words.utf8.count)"] : []) + ["", words]).joined(separator: "\r\n"))
}

/// A phone: its key, and what it signs.
final class Phone: @unchecked Sendable {
    let key = P256.Signing.PrivateKey()
    var id = "", pass = "", page = "", greeting = "", stream: Wire?, heard: [[String: Any]] = []
    let port: Int
    init(_ port: Int) { self.port = port }
    func sign(_ words: String) -> String { PhoneAccess.text(try! key.signature(for: Data(words.utf8)).rawRepresentation) }
    var publicKey: String { PhoneAccess.text(key.publicKey.x963Representation) }
    func pair(_ code: String, _ change: [String: String?] = [:]) async -> Reply? {
        let plain = code.replacingOccurrences(of: "-", with: "")
        let got = await ask(port, "POST", "/api/pair", ["code": code, "key": publicKey, "proof": sign("capiz-phone-pair|\(plain)"), "name": "iPhone"], change)
        if let id = got?.json["ok"] as? String { self.id = id }
        return got
    }
    func enter(host: String = HOST, challenge: String? = nil) async -> Reply? {
        var number = challenge
        if number == nil { number = await ask(port, "POST", "/api/challenge", [:] as [String: Any])?.json["ok"] as? String }
        let got = await ask(port, "POST", "/api/pass", ["phone": id, "challenge": number ?? "", "proof": sign("capiz-phone-pass|\(host)|\(id)|\(number ?? "")")])
        if let pass = got?.json["ok"] as? String { self.pass = pass }
        return got
    }
    /// Opens the line and waits for its number.
    func listen() async -> Bool {
        await withCheckedContinuation { done in
            DispatchQueue.global().async { [self] in
                guard let wire = Wire(port) else { done.resume(returning: false); return }
                stream = wire
                wire.write(Data((["POST /api/events HTTP/1.1"] + good_.map { "\($0): \($1)" } + ["Authorization: Bearer \(pass)", "Content-Length: 2", "", "{}"]).joined(separator: "\r\n").utf8))
                var got = Data()
                while let more = wire.more() {
                    got += more
                    if let from = got.range(of: Data("data: {\"page\":\"".utf8)), let to = got[from.upperBound...].firstIndex(of: 34) { page = String(decoding: got[from.upperBound..<to], as: UTF8.self); greeting = String(decoding: got, as: UTF8.self).replacingOccurrences(of: "\\/", with: "/"); break }
                }
                done.resume(returning: !page.isEmpty)
            }
        }
    }
    /// The next events, for a moment.
    func hear(_ enough: @escaping (String) -> Bool) async -> String {
        await withCheckedContinuation { done in
            DispatchQueue.global().async { [self] in
                var got = Data()
                while !enough(String(decoding: got, as: UTF8.self)), let more = stream?.more() { got += more }
                done.resume(returning: String(decoding: got, as: UTF8.self))
            }
        }
    }
    func call(_ op: String, _ body: [String: Any] = [:], _ change: [String: String?] = [:]) async -> Reply? {
        await ask(port, "POST", "/api/call", ["op": op, "body": body] as [String: Any], ["Authorization": "Bearer \(pass)", "X-Capiz-Page": page].merging(change) { $1 })
    }
}

extension Phone {
    /// A piece of a file.
    func piece(_ data: Data, _ at: Int, _ to: Int, name: String, chat: String, id: String, _ change: [String: String?] = [:], more: [String: Any] = [:]) async -> Reply? {
        let body: [String: Any] = ["upload": id, "chat": chat, "name": name, "size": data.count, "at": at, "base64": data[at..<to].base64EncodedString()].merging(more) { $1 }
        return await ask(port, "POST", "/api/file", body, ["Authorization": "Bearer \(pass)", "X-Capiz-Page": page].merging(change) { $1 })
    }
}

/// Nobody is answered, and no other program can listen there.
func closed(_ port: Int) async -> Bool {
    guard await ask(port, "GET", "/")?.status == nil else { return false }
    let other = PhoneServer(door: { _ in nil }) { _, line in line.end() }
    guard (try? other.start(port: UInt16(port))) == nil else { other.stop(); return false }
    return true
}
