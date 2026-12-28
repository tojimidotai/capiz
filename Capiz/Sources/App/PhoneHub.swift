import Foundation

/// The first look at every request, before anything of Capiz is touched. Tailscale puts the names into the headers and takes away what a sender wrote there
/// himself. Pure, any thread.
struct PhoneDoor: Equatable {
    let host: String                // "mac.tail1234.ts.net:8444", as the phone writes it
    let login: String               // the owner of this Mac in Tailscale

    /// nil: it may go on.
    func refuses(_ request: PhoneRequest) -> PhoneAnswer? {
        func no(_ why: String) -> PhoneAnswer {
            SecurityLog.note("phone", "refused: \(why)")
            return .error("forbidden", 403)
        }
        let headers = request.headers
        // Not this name: a page in a browser of this Mac that found the port, or an address that was turned around to here.
        guard headers["host"]?.lowercased() == host else { return no("another address") }
        guard headers["tailscale-funnel-request"] == nil else { return no("from the internet") }
        guard headers["tailscale-user-login"]?.lowercased() == login.lowercased() else { return no("not a device of the owner") }
        let site = headers["sec-fetch-site"]
        guard request.path.hasPrefix("/api/") else {
            guard request.method == "GET" else { return .error("not_found", 405) }
            // Opened by hand or by a link, or a part of the page itself. No other page takes parts of this one.
            guard site == nil || site == "same-origin" || site == "none" || headers["sec-fetch-mode"] == "navigate" else { return no("a part of the page, for another page") }
            return nil
        }
        // `x-capiz` and this type: no page elsewhere can send them without asking first, and nobody here says yes.
        guard request.method == "POST", headers["origin"] == "https://\(host)", site == nil || site == "same-origin", headers["x-capiz"] == "1",
              headers["content-type"]?.lowercased().hasPrefix("application/json") == true else { return no("a command, but not from Capiz's page") }
        return nil
    }
}

/// So many at once, and then so many a second.
struct PhonePace {
    let burst: Double, each: Double
    private var left: Double, last: TimeInterval?
    init(burst: Double, each: Double) { (self.burst, self.each, left) = (burst, each, burst) }
    mutating func takes(_ now: TimeInterval) -> Bool {
        left = min(burst, left + (last.map { now - $0 } ?? 0) * each)
        last = now
        guard left >= 1 else { return false }
        left -= 1
        return true
    }
}

/// One open page on a phone, as "Chat" sees it: like the main page, but with the short list of commands of `ChatRule.fromPhone`.
final class PhoneOutlet: ChatOutlet {
    let id = PhoneAccess.random(16)
    let phone: String
    var chat: String?
    let isWindow = false, isPhone = true
    fileprivate let line: PhoneLine
    fileprivate init(_ phone: String, _ line: PhoneLine) { (self.phone, self.line) = (phone, line) }

    static func piece(_ value: [String: Any]) -> Data? {
        guard JSONSerialization.isValidJSONObject(value), let json = try? JSONSerialization.data(withJSONObject: value) else { return nil }
        return Data("data: ".utf8) + json + Data("\n\n".utf8)
    }
    func push(_ batch: [String: Any], _ done: @escaping (ChatPush) -> Void) {
        guard let piece = PhoneOutlet.piece(batch) else { done(.failed); return }
        line.send(piece) { good in DispatchQueue.main.async { done(good ? .taken : .missing) } }
    }
}

/// "Chat" on the phone of the owner: on and off, who may come in, and what is passed on. Main thread only.
final class PhoneHub {
    enum State: Equatable {
        case off, looking, on
        case way                            // Tailscale does not lead to Capiz yet
        case taken                          // its port leads somewhere else
        case open                           // Funnel is on: closed until it is off
        case busy                           // another Capiz has the port on this Mac
        case tailscale(PhoneNetProblem)
        case failed
    }
    enum Limit { static let views = 3, again = 20.0, look = 600.0, fresh = 60.0, touch = 20.0 }

    let access: PhoneAccess
    private let files: PhoneFiles, tailscale: PhoneTailscale, bridge: ChatBridge
    private let clock: () -> TimeInterval
    private(set) var state = State.off { didSet { if state != oldValue { onChange() } } }
    private(set) var net: PhoneNet?
    private var server: PhoneServer?, door: PhoneDoor?
    private var views: [PhoneOutlet] = []           // the oldest one first
    private var round = 0                           // counts the looks, so that a late answer changes nothing
    private var looked: TimeInterval = 0
    private var timer: Timer?, awake: NSObjectProtocol?, busyAwake = false
    private var paces: [String: PhonePace] = [:]
    var onChange: () -> Void = {}

    /// What the phone opens. nil: it can't yet.
    var address: String? { state == .on ? net.map { "https://\($0.name):\(PhoneTailscale.publicPort)/" } : nil }
    /// Phones that have the page open now.
    var here: Set<String> { Set(views.map(\.phone)) }

    init(access: PhoneAccess, files: PhoneFiles, tailscale: PhoneTailscale, bridge: ChatBridge, clock: @escaping () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }) {
        (self.access, self.files, self.tailscale, self.bridge, self.clock) = (access, files, tailscale, bridge, clock)
        access.onChange = { [weak self] in self?.onChange() }
        access.onRemoved = { [weak self] phone in self?.views.filter { $0.phone == phone }.forEach { $0.line.end() } }
        bridge.onLook = { [weak self] look in
            guard let self else { return }
            for view in self.views { self.bridge.center.emit(.window(front: false, look: look), to: view) }
        }
    }

    // MARK: - On and off

    /// Capiz has started: on again if it was on.
    func begin() { if access.on { look() } }

    func turn(_ on: Bool) {
        guard access.turn(on) else { return }
        if on { look() } else { close(.off) }
    }

    func endAll() { close(.off) }

    private func close(_ state: State) {
        round += 1
        timer?.invalidate()
        timer = nil
        shut()
        if let awake { ProcessInfo.processInfo.endActivity(awake) }
        (awake, busyAwake) = (nil, false)
        self.state = state
    }

    /// Nobody can come in from here on, and whoever was in is out.
    private func shut() {
        server?.stop()
        (server, door) = (nil, nil)
        for view in views { bridge.center.remove(view) }
        views = []
        access.dropCode()
    }

    /// Asks Tailscale, and opens or closes the door as it fits. Again by itself: soon while something is missing, else every ten minutes.
    func look() {
        guard access.on, !ReadOnlyGuard.isEnabled else { return }
        round += 1
        looked = clock()
        let mine = round
        if server == nil { state = .looking }
        Task { @MainActor in
            let found = await tailscale.look()
            guard mine == round, access.on else { return }
            decide(found)
        }
    }

    private func decide(_ found: Result<PhoneNet, PhoneNetProblem>) {
        let next: State
        switch found {
        case .failure(let problem): (net, next) = (nil, .tailscale(problem))
        case .success(let seen):
            net = seen
            next = seen.open ? .open : seen.way == .ours ? .on : seen.way == .none ? .way : .taken
        }
        guard next == .on, let net else { shut(); state = next; again(Limit.again); return }
        let wanted = PhoneDoor(host: "\(net.name):\(PhoneTailscale.publicPort)", login: net.login)
        if door != wanted {
            shut()
            let files = self.files, server = PhoneServer { [weak self] request, line in
                if let no = wanted.refuses(request) { line.answer(no) }
                else if request.method == "GET" { line.answer(files.answer(request.path)) }
                else { DispatchQueue.main.async { if let self { self.take(request, line, wanted) } else { line.end() } } }
            }
            do { _ = try server.start(port: UInt16(tailscale.port)) } catch {
                Log.error("phone: could not listen (\(error))")
                state = error as? PhoneServer.Problem == .busy ? .busy : .failed
                again(Limit.again)
                return
            }
            (self.server, door) = (server, wanted)
            // Without a window macOS would slow Capiz down, and the phone would wait.
            if awake == nil { awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Chat on the owner's phone") }
            Log.info("phone: on")
        }
        state = .on
        again(Limit.look)
    }

    private func again(_ seconds: TimeInterval) {
        timer?.invalidate()
        let timer = Timer(timeInterval: seconds, repeats: false) { [weak self] _ in self?.look() }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    /// After the owner's click and his yes.
    @MainActor func connect() async -> Bool {
        guard access.on, state == .way else { return false }
        let done = await tailscale.connect()
        look()
        return done
    }
    /// Takes the entry out of Tailscale again, only if it is Capiz's own.
    @MainActor func disconnect() async -> Bool {
        guard case .success(let seen) = await tailscale.look(), seen.way == .ours else { return false }
        return await tailscale.disconnect()
    }

    // MARK: - What comes in

    private func paced(_ name: String, _ burst: Double, _ each: Double) -> Bool {
        var pace = paces[name] ?? PhonePace(burst: burst, each: each)
        defer { paces[name] = pace }
        return pace.takes(clock())
    }

    private func take(_ request: PhoneRequest, _ line: PhoneLine, _ door: PhoneDoor) {
        guard self.door == door else { line.end(); return }
        guard let body = (try? JSONSerialization.jsonObject(with: request.body)) as? [String: Any] else { line.answer(.error("bad_request", 400)); return }
        do {
            switch request.path {
            case "/api/pair":
                guard paced("pair", 10, 0.2) else { throw PhoneAccess.Refusal.too_many }
                let words = try texts(body, ["code", "key", "proof", "name"])
                let phone = try access.pair(code: words[0], key: words[1], proof: words[2], name: words[3], login: door.login)
                Log.info("phone: one was paired")
                line.answer(.json(["ok": phone.id]))
            case "/api/challenge":
                guard body.isEmpty, paced("challenge", 60, 2) else { throw PhoneAccess.Refusal.too_many }
                line.answer(.json(["ok": access.challenge()]))
            case "/api/pass":
                guard paced("pass", 60, 2) else { throw PhoneAccess.Refusal.too_many }
                let words = try texts(body, ["phone", "challenge", "proof"])
                // Whoever comes in anew: is the way to here still as it should be?
                if clock() - looked > Limit.fresh { look() }
                line.answer(.json(["ok": try access.pass(phone: words[0], challenge: words[1], proof: words[2], login: door.login, host: door.host)]))
            case "/api/events", "/api/call":
                guard let phone = access.phone(request.headers["authorization"], login: door.login) else { throw PhoneAccess.Refusal.unpaired }
                guard paced(phone.id, 200, 40) else { throw PhoneAccess.Refusal.too_many }
                if request.path == "/api/events" { listen(phone, line) } else { try call(body, phone, request.headers["x-capiz-page"] ?? "", line) }
            default: line.answer(.error("not_found", 404))
            }
        } catch {
            let code = error as? PhoneAccess.Refusal ?? .bad_request
            if code != .unpaired { SecurityLog.note("phone", "\(request.path) refused: \(code.rawValue)") }
            line.answer(.error(code.rawValue, code == .unpaired ? 401 : code == .too_many ? 429 : code == .bad_request ? 400 : 403))
        }
    }

    /// Exactly these, and only texts.
    private func texts(_ body: [String: Any], _ names: [String]) throws -> [String] {
        let found = names.compactMap { body[$0] as? String }
        guard found.count == names.count, body.count == names.count, found.allSatisfy({ $0.utf8.count <= 400 }) else { throw PhoneAccess.Refusal.bad_request }
        return found
    }

    /// The page opens this once and keeps it: here it hears what happens. Its number goes with every command.
    private func listen(_ phone: PhoneDevice, _ line: PhoneLine) {
        let view = PhoneOutlet(phone.id, line), mine = views.filter { $0.phone == phone.id }
        // Pages that the phone put to sleep do not say goodbye.
        for old in mine.prefix(max(0, mine.count + 1 - Limit.views)) { drop(old) }
        views.append(view)
        bridge.center.add(view)
        line.open(PhoneAnswer(type: "text/event-stream; charset=utf-8"))
        if let hello = PhoneOutlet.piece(["page": view.id]) { line.send(hello) { _ in } }
        line.whenGone { [weak self, weak view] in DispatchQueue.main.async { if let self, let view { self.drop(view) } } }
        touch(view)
        stayAwake()
        onChange()
    }

    private func touch(_ view: PhoneOutlet) {
        ChatCenter.later(Limit.touch) { [weak self, weak view] in
            guard let self, let view, self.views.contains(where: { $0 === view }) else { return }
            view.line.touch()
            self.touch(view)
        }
    }

    private func drop(_ view: PhoneOutlet) {
        guard views.contains(where: { $0 === view }) else { return }
        views.removeAll { $0 === view }
        bridge.center.remove(view)
        view.line.end()
        stayAwake()
        onChange()
    }

    /// While the page is open on a phone this Mac does not go to sleep by itself.
    private func stayAwake() {
        guard let old = awake, busyAwake == views.isEmpty else { return }
        busyAwake = !views.isEmpty
        awake = ProcessInfo.processInfo.beginActivity(options: busyAwake ? [.userInitiatedAllowingIdleSystemSleep, .idleSystemSleepDisabled] : .userInitiatedAllowingIdleSystemSleep,
                                                      reason: "Chat on the owner's phone")
        ProcessInfo.processInfo.endActivity(old)
    }

    /// { op, body }: a command of "Chat". What a phone may ask for stands in `ChatRule.fromPhone`.
    private func call(_ body: [String: Any], _ phone: PhoneDevice, _ page: String, _ line: PhoneLine) throws {
        guard let op = body["op"] as? String, let rest = body["body"] as? [String: Any], body.count == 2, rest["op"] == nil else { throw PhoneAccess.Refusal.bad_request }
        guard let view = views.first(where: { $0.id == page && $0.phone == phone.id }) else { line.answer(.error("page_gone", 409)); return }
        if ["chat.send", "chat.again", "chat.more", "chat.omlx.load"].contains(op), !paced("work " + phone.id, 20, 0.5) { throw PhoneAccess.Refusal.too_many }
        bridge.handle(op, rest, from: view) { value, code in
            let whole: [String: Any] = ["ok": value ?? NSNull()]
            if let code { line.answer(.error(code, 200)) } else if JSONSerialization.isValidJSONObject(whole) { line.answer(.json(whole)) } else { line.answer(.error("unknown", 200)) }
        }
    }
}
