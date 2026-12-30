import Darwin
import Foundation

/// A server inside this test that sends exactly these bytes. For what the stand-in for oMLX can't play: no answer at all, a line without end, somebody
/// else on a port. Only at 127.0.0.1.
final class RawServer: @unchecked Sendable {
    private let socket: Int32
    let port: Int
    private let lock = NSLock()
    private var heads: [String] = [], texts: [String] = []
    /// The heads of the requests so far, in small letters.
    var requests: [String] { lock.withLock { heads } }
    /// And what stood below them.
    var bodies: [String] { lock.withLock { texts } }

    /// `answer`: gets the head of a request and writes with the closure, which says false when the other side is gone. Then the connection is closed.
    init(port: Int = 0, _ answer: @escaping (String, (Data) -> Bool) -> Void) {
        socket = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        var on: Int32 = 1
        setsockopt(socket, SOL_SOCKET, SO_REUSEADDR, &on, 4)
        var address = sockaddr_in(sin_len: 16, sin_family: sa_family_t(AF_INET), sin_port: in_port_t(port).bigEndian, sin_addr: in_addr(s_addr: inet_addr("127.0.0.1")), sin_zero: (0, 0, 0, 0, 0, 0, 0, 0))
        var size = socklen_t(16)
        let socket = socket
        let bound = withUnsafeMutablePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(socket, $0, 16) == 0 && listen(socket, 16) == 0 && getsockname(socket, $0, &size) == 0 } }
        guard bound else { print("✗ no port for the raw server"); exit(1) }
        self.port = Int(in_port_t(bigEndian: address.sin_port))
        Thread.detachNewThread { [weak self] in
            while true {
                let one = accept(socket, nil, nil)
                guard one >= 0 else { return }
                setsockopt(one, SOL_SOCKET, SO_NOSIGPIPE, &on, 4)
                var data = Data(), buffer = [UInt8](repeating: 0, count: 65_536), left = Int.max
                while left > 0 {
                    let n = read(one, &buffer, buffer.count)
                    guard n > 0 else { break }
                    data.append(contentsOf: buffer[0..<n])
                    if let end = data.range(of: Data("\r\n\r\n".utf8)) {
                        let head = String(decoding: data[..<end.lowerBound], as: UTF8.self).lowercased()
                        let length = head.components(separatedBy: "content-length: ").dropFirst().first.flatMap { Int($0.prefix { $0.isNumber }) } ?? 0
                        left = length - (data.count - end.upperBound)
                    }
                }
                let parts = String(decoding: data, as: UTF8.self).components(separatedBy: "\r\n\r\n"), head = parts[0].lowercased()
                if !head.isEmpty { self?.lock.withLock { self?.heads.append(head); self?.texts.append(parts.dropFirst().joined(separator: "\r\n\r\n")) } }
                answer(head) { part in part.withUnsafeBytes { write(one, $0.baseAddress, $0.count) == $0.count } }
                close(one)
            }
        }
    }
    func stop() { close(socket) }
    deinit { stop() }

    static let stream = Data("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n".utf8)
}

/// A door that leads to any port, for tests of the client alone.
final class OpenDoor: ChatOmlx {
    let port: Int
    init(_ port: Int) { self.port = port }
    var state = FakeOmlx.ready
    var onChange: ((CodeOmlx) -> Void)?
    var hasKey = false
    func setKey(_ key: String) -> Bool { false }
    func find() async -> CodeOmlx { state }
    func load(_ model: String) async -> CodeOmlx { state }
    func signed(_ path: ChatPath, _ body: Data) async -> Result<URLRequest, ChatError> {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)\(path.rawValue)")!)
        request.httpMethod = "POST"
        request.httpBody = body
        return .success(request)
    }
    func withoutKey(_ text: String) -> String { text }
}

/// Says that oMLX is at this port and may have the key, whatever is true.
final class FalseFinder: OmlxFinding {
    var state: CodeOmlx
    init(_ port: Int) { state = FakeOmlx.ready; state.port = port }
    var mayHaveKey = true
    var onChange: ((CodeOmlx) -> Void)?
    /// So many looks find nobody.
    var gone = 0
    private(set) var looks = 0
    func find(port: Int?) async -> CodeOmlx {
        looks += 1
        guard gone > 0 else { return state }
        gone -= 1
        return CodeOmlx(state: .off, error: .omlx_off)
    }
    func load(_ model: String) async -> CodeOmlx { state }
}
