import Foundation

// Capiz › Chat on the owner's phone (docs/phone.md). Six files:
//   PhoneServer     the only listener in Capiz: 127.0.0.1 and nothing else. Reads one request per connection, strictly.
//   PhoneFiles      the page: only files of Capiz that the page needs, checked against the list that was compiled in.
//   PhoneAccess     who may come in: pairing by a code that stands on this Mac, and a key that never leaves the phone.
//   PhoneTailscale  asks Tailscale what it is called here, who owns it, and whether the way to Capiz is set up.
//   PhoneParcels    photos and files of the phone, while their pieces are on the way.
//   PhoneHub        puts them together with "Chat". PhoneWindow is what the owner sees of it on this Mac.
//
// The way: phone → Tailscale (encrypted, only devices of the owner) → `tailscale serve` on this Mac → 127.0.0.1 → here.

/// One request, read as a whole. Names of headers are in small letters.
struct PhoneRequest: Equatable {
    var method: String
    var path: String
    var headers: [String: String]
    var body = Data()
}

/// Reads HTTP/1.1, and only as much of it as `tailscale serve` and a browser need. Whatever is unusual is refused, not guessed.
enum PhoneHTTP {
    enum Read: Equatable { case more, bad(Int), whole(PhoneRequest) }

    static let head = 16 << 10, body = 2 << 20, path = 300, headers = 60

    static func read(_ data: Data) -> Read {
        let end = Data("\r\n\r\n".utf8)
        guard let stop = data.prefix(head).range(of: end) else { return data.count >= head ? .bad(431) : .more }
        guard case .success(var request) = readHead(data[data.startIndex..<stop.lowerBound]) else { return .bad(400) }
        let rest = data[stop.upperBound...]

        if let coding = request.headers["transfer-encoding"] {
            guard coding.lowercased() == "chunked", request.headers["content-length"] == nil, request.method == "POST" else { return .bad(400) }
            switch chunks(rest) {
            case .success(nil): return rest.count > body + (body >> 3) ? .bad(413) : .more
            case .success(let whole?): request.body = whole
            case .failure(let error): return .bad(error.status)
            }
            return .whole(request)
        }
        var length = 0
        if let text = request.headers["content-length"] {
            guard (1...9).contains(text.utf8.count), text.utf8.allSatisfy({ (48...57).contains($0) }), let number = Int(text) else { return .bad(400) }
            length = number
        }
        guard length <= body else { return .bad(413) }
        guard request.method == "POST" || length == 0 else { return .bad(400) }
        guard rest.count >= length else { return .more }
        // One request for each connection: whatever follows it is not one of ours.
        guard rest.count == length else { return .bad(400) }
        request.body = Data(rest)
        return .whole(request)
    }

    /// The first part alone, as soon as it is there: who asks for what. nil: not all there yet, or not readable.
    /// `anyPath`: also with an address that is none of Capiz's page, only to see who asks.
    static func start(_ data: Data, anyPath: Bool = false) -> PhoneRequest? {
        data.prefix(head).range(of: Data("\r\n\r\n".utf8)).flatMap { try? readHead(data[data.startIndex..<$0.lowerBound], anyPath: anyPath).get() }
    }

    private struct Bad: Error { var status = 400 }

    private static func readHead(_ data: Data, anyPath: Bool = false) -> Result<PhoneRequest, Bad> {
        guard data.allSatisfy({ $0 == 9 || $0 == 13 || $0 == 10 || (32...126).contains($0) || $0 >= 128 }) else { return .failure(Bad()) }
        let lines = String(decoding: data, as: UTF8.self).components(separatedBy: "\r\n")
        guard lines.count <= headers + 1, !lines.contains(where: { $0.unicodeScalars.contains { $0 == "\r" || $0 == "\n" } }) else { return .failure(Bad()) }
        let first = lines[0].components(separatedBy: " ")
        guard first.count == 3, first[2] == "HTTP/1.1", ["GET", "POST"].contains(first[0]), anyPath || isPath(first[1]) else { return .failure(Bad()) }
        var found: [String: String] = [:]
        for line in lines.dropFirst() {
            // No folded lines, no space before the colon, and nothing twice: two readers could take two different ones.
            guard let colon = line.firstIndex(of: ":"), colon != line.startIndex else { return .failure(Bad()) }
            let name = line[..<colon].lowercased()
            guard name.utf8.allSatisfy({ (97...122).contains($0) || (48...57).contains($0) || $0 == 45 }) else {
                if name.utf8.allSatisfy({ (33...126).contains($0) }) { continue }       // a strange name is nothing that is looked at here
                return .failure(Bad())
            }
            guard found[name] == nil else { return .failure(Bad()) }
            found[name] = line[line.index(after: colon)...].trimmingCharacters(in: CharacterSet(charactersIn: " \t"))
        }
        return .success(PhoneRequest(method: first[0], path: first[1], headers: found))
    }

    /// Nothing encoded, no question mark, no way up, no hidden file. Every address of the page is like that.
    static func isPath(_ text: String) -> Bool {
        guard text.hasPrefix("/"), text.utf8.count <= path else { return false }
        guard text.utf8.allSatisfy({ (97...122).contains($0) || (65...90).contains($0) || (45...57).contains($0) || $0 == 95 }) else { return false }
        return !text.contains("//") && !text.contains("/.")
    }

    /// nil: not all there yet.
    private static func chunks(_ data: Data) -> Result<Data?, Bad> {
        var whole = Data(), at = data.startIndex
        while true {
            guard let line = data[at...].prefix(12).range(of: Data("\r\n".utf8)) else { return data.distance(from: at, to: data.endIndex) >= 12 ? .failure(Bad()) : .success(nil) }
            let digits = data[at..<line.lowerBound]
            guard (1...6).contains(digits.count), digits.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) || (65...70).contains($0) }),
                  let size = Int(String(decoding: digits, as: UTF8.self), radix: 16) else { return .failure(Bad()) }
            guard whole.count + size <= body else { return .failure(Bad(status: 413)) }
            guard data.distance(from: line.upperBound, to: data.endIndex) >= size + 2 else { return .success(nil) }
            let end = line.upperBound + size
            guard data[end] == 13, data[end + 1] == 10 else { return .failure(Bad()) }
            if size == 0 { return end + 2 == data.endIndex ? .success(whole) : .failure(Bad()) }
            whole.append(data[line.upperBound..<end])
            at = end + 2
        }
    }
}

/// An answer. Every one has the same protecting headers, whatever it is.
struct PhoneAnswer {
    var status = 200
    var type = "application/json; charset=utf-8"
    var body = Data()
    var more: [String: String] = [:]
    /// Only files with the number of this build in their address may stay on the phone.
    var stays = false

    static func json(_ value: [String: Any], status: Int = 200) -> PhoneAnswer {
        PhoneAnswer(status: status, body: (try? JSONSerialization.data(withJSONObject: value)) ?? Data("{\"error\":\"unknown\"}".utf8))
    }
    static func error(_ code: String, _ status: Int) -> PhoneAnswer { json(["error": code], status: status) }

    /// Capiz has no script that stays on a phone (a service worker). If one asks for its new version, somebody else has put it there: this one takes its place and goes.
    static let goodbye = PhoneAnswer(type: "text/javascript; charset=utf-8", body: Data("""
        self.addEventListener('install', () => self.skipWaiting());
        self.addEventListener('activate', (event) => event.waitUntil((async () => {
          for (const name of await caches.keys()) await caches.delete(name);
          await self.registration.unregister();
          for (const page of await self.clients.matchAll({ type: 'window' })) page.navigate(page.url);
        })()));
        """.utf8))

    /// No script but Capiz's own files, no address but this one, no frame around it or in it.
    static let policy = ["default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'", "img-src 'self' data: blob:",
                         "connect-src 'self'", "media-src 'none'", "frame-src 'none'", "worker-src 'none'", "object-src 'none'", "manifest-src 'none'",
                         "form-action 'none'", "base-uri 'none'", "frame-ancestors 'none'"].joined(separator: "; ")
    private static let words = [200: "OK", 302: "Found", 400: "Bad Request", 401: "Unauthorized", 403: "Forbidden", 404: "Not Found", 405: "Method Not Allowed",
                                409: "Conflict", 413: "Content Too Large", 429: "Too Many Requests", 431: "Request Header Fields Too Large", 503: "Service Unavailable"]

    /// `length` false: an answer that goes on until the connection ends.
    func head(length: Bool = true) -> Data {
        var fields = [
            "Content-Type": type, "Connection": "close", "Cache-Control": stays ? "private, max-age=31536000, immutable" : "no-store",
            "Content-Security-Policy": PhoneAnswer.policy, "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
            "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Resource-Policy": "same-origin", "X-Robots-Tag": "noindex",
            "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), display-capture=()",
        ]
        if length { fields["Content-Length"] = String(body.count) }
        fields.merge(more) { $1 }
        let lines = fields.sorted { $0.key < $1.key }.map { "\($0.key): \($0.value)" }
        return Data((["HTTP/1.1 \(status) \(PhoneAnswer.words[status] ?? "Error")"] + lines + ["", ""]).joined(separator: "\r\n").utf8)
    }
}

/// One connection with one request. Everything on the queue of the server.
final class PhoneLine {
    static let headSeconds = 5.0, readSeconds = 15.0, writeSeconds = 60.0

    fileprivate var onEnd: () -> Void = {}
    fileprivate var isWaiting: Bool { !asked && !ended }     // nothing whole has come yet
    private var onGone: () -> Void = {}
    private let io: DispatchIO, queue: DispatchQueue
    private var data = Data(), knows = false, asked = false, answered = false, ended = false
    private var flying = 0                      // pieces that are not out yet
    private var deadline: DispatchWorkItem?

    fileprivate init(_ socket: Int32, _ queue: DispatchQueue) {
        self.queue = queue
        io = DispatchIO(type: .stream, fileDescriptor: socket, queue: queue) { _ in close(socket) }
        io.setLimit(lowWater: 1)
        io.setLimit(highWater: 64 << 10)
    }

    /// `door` is asked once, before anything else of the request is waited for: a stranger keeps no place here by sending half of it.
    fileprivate func start(_ door: @escaping (PhoneRequest) -> PhoneAnswer?, _ take: @escaping (PhoneRequest, PhoneLine) -> Void) {
        limit(PhoneLine.headSeconds)
        let refuses = { [weak self] (request: PhoneRequest) -> Bool in
            guard let self, !self.knows else { return false }
            self.knows = true
            guard let no = door(request) else { self.limit(PhoneLine.readSeconds); return false }
            (self.asked, self.data) = (true, Data())
            self.answer(no)
            return true
        }
        io.read(offset: 0, length: Int.max, queue: queue) { [weak self] done, more, error in
            guard let self, !self.ended else { return }
            if let more, !more.isEmpty, !self.asked {
                self.data.append(contentsOf: more)
                switch PhoneHTTP.read(self.data) {
                case .more: if !self.knows, let request = PhoneHTTP.start(self.data) { _ = refuses(request) }
                case .bad(let status):
                    // A script that some other page left on the phone may ask with an address that Capiz never has.
                    if let odd = PhoneHTTP.start(self.data, anyPath: true), odd.headers["service-worker"] != nil, refuses(odd) { break }
                    self.asked = true
                    SecurityLog.note("phone", "refused a request that could not be read (\(status))")
                    self.answer(.error("bad_request", status))
                case .whole(let request):
                    if refuses(request) { break }
                    (self.asked, self.data) = (true, Data())
                    self.limit(PhoneLine.writeSeconds)
                    take(request, self)
                }
            }
            if done || error != 0 { self.end() }                // the other side has closed it
        }
    }

    private func limit(_ seconds: Double?) {
        deadline?.cancel()
        deadline = seconds.map { seconds in
            let item = DispatchWorkItem { [weak self] in self?.end() }
            queue.asyncAfter(deadline: .now() + seconds, execute: item)
            return item
        }
    }

    /// The whole answer. Any thread; only the first one counts.
    func answer(_ answer: PhoneAnswer) {
        queue.async { [self] in
            guard !answered, !ended else { return }
            answered = true
            limit(PhoneLine.writeSeconds)
            write(answer.head() + answer.body) { [weak self] _ in self?.end() }
        }
    }

    /// An answer in pieces: `send` until `end`.
    func open(_ answer: PhoneAnswer) {
        queue.async { [self] in
            guard !answered, !ended else { return }
            answered = true
            limit(nil)
            write(answer.head(length: false)) { _ in }
        }
    }

    /// `done` on the queue of the server: whether it went out. A phone that takes nothing for a minute is gone.
    func send(_ piece: Data, _ done: @escaping (Bool) -> Void) {
        queue.async { [self] in
            guard answered, !ended else { done(false); return }
            if flying == 0 { limit(PhoneLine.writeSeconds) }
            flying += 1
            write(piece) { [weak self] good in
                if let self { self.flying -= 1; self.limit(self.flying == 0 ? nil : PhoneLine.writeSeconds) }
                done(good)
            }
        }
    }
    /// Only to see whether the phone is still there: nothing if something is on its way anyway.
    func touch() { queue.async { [self] in if flying == 0 { send(Data(":\n\n".utf8)) { _ in } } } }

    /// The other side is gone, or `end` was called: `gone` comes once, on the queue of the server. At once if that was before.
    func whenGone(_ gone: @escaping () -> Void) { queue.async { [self] in if ended { gone() } else { onGone = gone } } }

    private func write(_ data: Data, _ then: @escaping (Bool) -> Void) {
        io.write(offset: 0, data: data.withUnsafeBytes { DispatchData(bytes: $0) }, queue: queue) { done, _, error in
            if error != 0 { then(false) } else if done { then(true) }
        }
    }

    func end() {
        queue.async { [self] in
            guard !ended else { return }
            ended = true
            limit(nil)
            io.close(flags: .stop)
            onEnd()
            let gone = onGone
            onGone = {}
            gone()
        }
    }
}

/// The only listener of Capiz. It takes connections of this Mac alone, and it is there only while the owner has turned the phone on.
final class PhoneServer {
    enum Problem: Error, Equatable { case busy, failed(Int32) }
    static let connections = 96, waiting = 32

    private let queue = DispatchQueue(label: "app.capiz.phone")
    private var source: DispatchSourceRead?
    private var lines: [ObjectIdentifier: PhoneLine] = [:]
    private struct Fresh { weak var line: PhoneLine? }
    private var fresh: [Fresh] = []                 // the oldest one first
    private var isDeaf = false
    /// Both on the queue of the server. `door` sees only the first part of a request; `take` gets the whole one, and only what the door has let through.
    private let door: (PhoneRequest) -> PhoneAnswer?, take: (PhoneRequest, PhoneLine) -> Void

    init(door: @escaping (PhoneRequest) -> PhoneAnswer?, _ take: @escaping (PhoneRequest, PhoneLine) -> Void) { (self.door, self.take) = (door, take) }

    /// 0: any free port. Gives the port.
    func start(port: UInt16) throws -> UInt16 {
        let listener = socket(AF_INET, SOCK_STREAM, 0)
        guard listener >= 0 else { throw Problem.failed(errno) }
        var yes: Int32 = 1
        // Only for the seconds after Capiz was closed. Two programs can't have the same address and port with it.
        setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &yes, socklen_t(MemoryLayout<Int32>.size))
        _ = fcntl(listener, F_SETFD, FD_CLOEXEC)
        _ = fcntl(listener, F_SETFL, O_NONBLOCK)
        var address = sockaddr_in()
        address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        address.sin_family = sa_family_t(AF_INET)
        address.sin_port = port.bigEndian
        address.sin_addr.s_addr = INADDR_LOOPBACK.bigEndian         // 127.0.0.1. Never INADDR_ANY.
        let bound = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(listener, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
        guard bound == 0, listen(listener, 64) == 0 else {
            let code = errno
            close(listener)
            throw code == EADDRINUSE ? Problem.busy : Problem.failed(code)
        }
        guard let real = PhoneServer.local(listener), real.isLoopback else { close(listener); throw Problem.failed(EADDRNOTAVAIL) }
        let source = DispatchSource.makeReadSource(fileDescriptor: listener, queue: queue)
        source.setEventHandler { [weak self] in self?.accept(listener) }
        source.setCancelHandler { close(listener) }
        self.source = source
        source.resume()
        return real.port
    }

    /// Every connection ends, and new ones are closed at once. The port stays taken, so that nobody else sits down there.
    func mute() { queue.sync { isDeaf = true; for line in Array(lines.values) { line.end() } } }

    /// Every connection ends with it. Afterwards the port is free.
    func stop() {
        source?.cancel()
        source = nil
        queue.sync { for line in Array(lines.values) { line.end() } }
        queue.sync {}
    }

    private func accept(_ listener: Int32) {
        while true {
            var peer = sockaddr_in(), size = socklen_t(MemoryLayout<sockaddr_in>.size)
            let socket = withUnsafeMutablePointer(to: &peer) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.accept(listener, $0, &size) } }
            guard socket >= 0 else { return }
            guard !isDeaf, peer.sin_addr.s_addr == INADDR_LOOPBACK.bigEndian, lines.count < PhoneServer.connections else { close(socket); continue }
            var yes: Int32 = 1
            setsockopt(socket, SOL_SOCKET, SO_NOSIGPIPE, &yes, socklen_t(MemoryLayout<Int32>.size))
            setsockopt(socket, IPPROTO_TCP, TCP_NODELAY, &yes, socklen_t(MemoryLayout<Int32>.size))
            _ = fcntl(socket, F_SETFD, FD_CLOEXEC)
            // Whoever connects and then says nothing makes way for the next one, so that the owner's phone always gets through.
            fresh.removeAll { $0.line?.isWaiting != true }
            if fresh.count >= PhoneServer.waiting { fresh.removeFirst().line?.end() }
            let line = PhoneLine(socket, queue), id = ObjectIdentifier(line)
            lines[id] = line
            fresh.append(Fresh(line: line))
            line.onEnd = { [weak self] in self?.lines[id] = nil }
            line.start(door, take)
        }
    }

    private static func local(_ socket: Int32) -> (port: UInt16, isLoopback: Bool)? {
        var address = sockaddr_in(), size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let good = withUnsafeMutablePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { getsockname(socket, $0, &size) } }
        return good == 0 ? (UInt16(bigEndian: address.sin_port), address.sin_addr.s_addr == INADDR_LOOPBACK.bigEndian) : nil
    }
}
