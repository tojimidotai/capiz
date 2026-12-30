import AppKit

/// The first look at every request, before anything of Capiz is touched. Tailscale puts the names into the headers and takes away what a sender wrote there
/// himself. Pure, any thread.
struct PhoneDoor: Equatable {
    let host: String                // "mac.tail1234.ts.net:8444", as the phone writes it
    let login: String               // the owner of this Mac in Tailscale

    /// Another page was at this address once and left a script on the owner's phone, which now asks for its new version. Capiz has none.
    func isLeft(_ request: PhoneRequest) -> Bool {
        let headers = request.headers
        return headers["service-worker"] != nil && headers["host"]?.lowercased() == host && headers["tailscale-funnel-request"] == nil
            && headers["tailscale-user-login"]?.lowercased() == login.lowercased()
    }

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
        guard JSONSerialization.isValidJSONObject(value), let json = try? JSONSerialization.data(withJSONObject: value, options: .sortedKeys) else { return nil }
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
        case stranger                       // something else has it
        case tailscale(PhoneNetProblem)
        case failed
    }
    enum Limit { static let views = 3, again = 20.0, hurry = 30.0, look = 600.0, fresh = 60.0, touch = 20.0 }

    let access: PhoneAccess
    private let files: PhoneFiles, tailscale: PhoneTailscale, bridge: ChatBridge
    private let clock: () -> TimeInterval
    private(set) var state = State.off { didSet { if state != oldValue { onChange() } } }
    private(set) var net: PhoneNet?
    private var server: PhoneServer?, door: PhoneDoor?
    private var held: PhoneServer?                  // answers nobody, and keeps the port as long as an entry in Tailscale may still lead there
    private var views: [PhoneOutlet] = []           // the oldest one first
    private var round = 0                           // counts the looks, so that a late answer changes nothing
    private var looked: TimeInterval = 0
    private var timer: Timer?, awake: NSObjectProtocol?
    private(set) var busyAwake = false              // this Mac does not go to sleep by itself
    private var paces: [String: PhonePace] = [:]
    private let parcels = PhoneParcels()
    var later = ChatCenter.later                    // a test turns the time itself
    private struct Taken { var id: String, chat: String; var answer: PhoneAnswer?; var waiting: [PhoneLine] = [] }
    private var taken: [String: Taken] = [:]        // by phone, the last file that was whole: if its answer is lost, the phone asks again and the file is not taken twice
    private var mayAdd = false                      // the entry in Tailscale, once for each time that this is turned on: if somebody takes it away later, it stays away
    private enum Left { case gone(PhoneNet), not, elsewhere(PhoneNet) }      // an entry: gone, not yet, or it belongs to an account that Tailscale does not use now
    private var adding: Task<Bool, Never>?, leaving: Task<Left, Never>?
    private var hurried: TimeInterval = 0           // until then it looks each second: another Capiz is about to let go
    /// Another Capiz that has the port. nil: it is something else, or nothing.
    var other: (Int) -> OtherCapiz? = PhoneHub.other
    struct OtherCapiz { var name: String; var quit: () -> Bool }
    var onChange: () -> Void = {}

    /// A phone can come in, or will again by itself: then Capiz goes on when its window is closed.
    var isNeeded: Bool { access.on && !access.phones.isEmpty && [.on, .looking, .tailscale(.off)].contains(state) }
    /// What the phone opens. nil: it can't yet.
    var address: String? { state == .on ? net.map { "https://\($0.name):\(PhoneTailscale.publicPort)/" } : nil }
    var port: Int { tailscale.port }
    /// Phones that have the page open now.
    var here: Set<String> { Set(views.map(\.phone)) }

    init(access: PhoneAccess, files: PhoneFiles, tailscale: PhoneTailscale, bridge: ChatBridge, clock: @escaping () -> TimeInterval = PhoneAccess.now) {
        (self.access, self.files, self.tailscale, self.bridge, self.clock) = (access, files, tailscale, bridge, clock)
        access.onChange = { [weak self] in self?.onChange() }
        access.onRemoved = { [weak self] phone in
            self?.views.filter { $0.phone == phone }.forEach { $0.line.end() }
            self?.parcels.forget(phone: phone)
            self?.taken[phone] = nil
        }
        // An empty temporary chat does not go while a photo is on its way to it.
        bridge.center.isComing = { [weak self] chat in self.map { $0.parcels.isFor(chat) || $0.taken.values.contains { $0.chat == chat && $0.answer == nil } } ?? false }
        bridge.onLook = { [weak self] look in
            guard let self else { return }
            for view in self.views { self.bridge.center.emit(.window(front: false, look: look), to: view) }
        }
    }

    // MARK: - On and off

    /// Capiz has started: on again if it was on. If it is off and an entry was left behind, that goes.
    func begin() { if access.on { mayAdd = true }; look() }
    /// It is off, and an entry still stands in Tailscale, which can't be asked now.
    var isLeftOver: Bool { !access.on && !access.entries.isEmpty }

    func turn(_ on: Bool) {
        guard access.turn(on) else { return }
        if on { mayAdd = true; look() } else { leave() }
    }

    /// Capiz quits: the entry in Tailscale goes with it, for which this waits a moment.
    func endAll() {
        leave()
        round += 1
        defer { held?.stop(); held = nil }
        guard let leaving, !access.entries.isEmpty else { return }
        final class Box: @unchecked Sendable { var left = Left.not }
        let done = DispatchSemaphore(value: 0), box = Box()
        Task.detached { box.left = await leaving.value; done.signal() }
        if done.wait(timeout: .now() + 4) == .success, case .gone(let net) = box.left { access.unmark(net) }
        if !access.entries.isEmpty { Log.error("phone: an entry in Tailscale could not be taken away now. Capiz does it after its next start") }
    }

    /// First nobody comes in any more, then the entry goes, and only then the port is free. Otherwise another program could sit down where the phone looks for Capiz.
    private func leave() {
        close()
        clean()
    }

    /// Takes away the entries that Capiz has made, and keeps the port until they are gone. If Tailscale can't be asked now, again later: also when the phone is off.
    private func clean() {
        let names = access.entries, adding = self.adding, before = leaving, tailscale = self.tailscale, mine = round
        guard !names.isEmpty else { held?.stop(); held = nil; return }
        // Another Capiz has the phone now: the entry is in use, and that one takes it away.
        if !hold(), other(tailscale.port) != nil { again(Limit.look); return }
        let task = Task.detached { () -> Left in
            _ = await before?.value
            _ = await adding?.value
            guard case .success(let seen) = await tailscale.look() else { return .not }
            guard names.contains(where: seen.isHere) else { return .elsewhere(seen) }
            if seen.way == .ours { guard await tailscale.disconnect() else { return .not } }
            return .gone(seen)
        }
        leaving = task
        Task { @MainActor in
            let left = await task.value
            guard mine == round, !access.on else { return }
            switch left {
            case .gone(let net): access.unmark(net)
            case .elsewhere(let net): access.forgetOldNames(net)
            case .not: break
            }
            if access.entries.isEmpty { held?.stop(); held = nil } else if case .not = left { again(Limit.again) } else { again(Limit.look) }
            onChange()
        }
    }

    /// Keeps the port and answers nobody. False: something else has it.
    @discardableResult private func hold() -> Bool {
        guard server == nil, held == nil else { return true }
        let empty = PhoneServer(door: { _ in .error("forbidden", 403) }) { _, line in line.end() }
        guard (try? empty.start(port: UInt16(tailscale.port))) != nil else { return false }
        empty.mute()
        held = empty
        return true
    }

    private func close() {
        round += 1
        timer?.invalidate()
        timer = nil
        shut(holding: true)
        if let awake { ProcessInfo.processInfo.endActivity(awake) }
        (awake, busyAwake) = (nil, false)
        state = .off
    }

    /// Nobody can come in from here on, and whoever was in is out.
    private func shut(holding: Bool = false) {
        if let server { server.mute(); held = server }
        if !holding { held?.stop(); held = nil }
        (server, door) = (nil, nil)
        for view in views { bridge.center.remove(view) }
        views = []
        parcels.forgetAll()
        taken = [:]
        stayAwake()
        access.dropCode()
    }

    /// Asks Tailscale, and opens or closes the door as it fits. Again by itself: soon while something is missing, else every ten minutes.
    func look() {
        guard !ReadOnlyGuard.isEnabled else { return }
        guard access.on else { if !access.entries.isEmpty { round += 1; clean() }; return }
        round += 1
        looked = clock()
        let mine = round
        if state == .off { state = .looking }
        Task { @MainActor in
            _ = await leaving?.value
            _ = await adding?.value
            let found = await tailscale.look()
            guard mine == round, access.on else { return }
            decide(found)
        }
    }

    @MainActor private func decide(_ found: Result<PhoneNet, PhoneNetProblem>) {
        guard case .success(let seen) = found else {
            if case .failure(let problem) = found { (net, state) = (nil, .tailscale(problem)) }
            shut(holding: true)
            if !access.entries.isEmpty { hold() }
            again(Limit.again)
            return
        }
        net = seen
        if seen.way == .ours { access.forgetOldNames(seen) } else { access.unmark(seen) }
        let agreed = access.agreed(seen), adds = seen.way == .none && !seen.open && mayAdd && agreed
        guard !seen.open, agreed, seen.way == .ours || adds else {
            // One of another account of Tailscale leads here again as soon as somebody changes back.
            let elsewhere = access.entries.contains { !seen.isHere($0) }
            shut(holding: seen.way == .ours || elsewhere)
            if elsewhere { hold() }
            state = seen.open ? .open : seen.way == .other ? .taken : .way
            again(Limit.again)
            return
        }
        let took = state == .busy, first = server == nil
        guard opens(seen) else {
            if hurried > 0, clock() >= hurried { hurried = 0; onChange() }          // the other Capiz did not quit
            // The phone would find a stranger where it looks for Capiz. If this Capiz has not made the entry, it is that of another user of this Mac.
            if state == .stranger, seen.way == .ours, access.hasEntry(seen) {
                mayAdd = true
                Log.error("phone: another program has the port, so the entry in Tailscale was taken away")
                Task { @MainActor in if await tailscale.disconnect() { access.unmark(seen) } }
            }
            again(Limit.again)
            return
        }
        access.agree(seen)
        if adds { Task { @MainActor in _ = await add(seen) }; return }
        _ = access.mark(seen)
        if took {
            // Another Capiz had the port, and takes its entry away while it goes. What was seen before the port was free may be over: once more, now that nobody
            // else can have it. And again a little later, if the other one was slow: until then the entry may be added once more.
            if first { again(1); return }
            hurried = 0
            state = .on
            again(Limit.again)
            return
        }
        (mayAdd, hurried) = (false, 0)
        state = .on
        again(Limit.look)
    }

    /// Listens for this name and this owner. False: `state` says why not.
    private func opens(_ net: PhoneNet) -> Bool {
        let wanted = PhoneDoor(host: "\(net.name):\(PhoneTailscale.publicPort)", login: net.login)
        if server != nil, door == wanted { return true }
        shut()
        let files = self.files, server = PhoneServer(door: { [weak self] request in
            guard wanted.isLeft(request) else { return wanted.refuses(request) }
            SecurityLog.note("phone", "a script that is not from Capiz is on a phone of the owner")
            DispatchQueue.main.async { self?.access.raiseAlarm() }
            return .goodbye
        }) { [weak self] request, line in
            if request.method == "GET" { line.answer(files.answer(request.path)); return }
            // Read here and not on the main thread, which all of Capiz shares.
            guard request.body.count <= (["/api/call", "/api/file"].contains(request.path) ? PhoneHTTP.body : 4096) else { line.answer(.error("bad_request", 413)); return }
            guard let body = (try? JSONSerialization.jsonObject(with: request.body)) as? [String: Any] else { line.answer(.error("bad_request", 400)); return }
            DispatchQueue.main.async { if let self { self.take(request, body, line, wanted) } else { line.end() } }
        }
        do { _ = try server.start(port: UInt16(tailscale.port)) } catch {
            Log.error("phone: could not listen (\(error))")
            state = error as? PhoneServer.Problem != .busy ? .failed : other(tailscale.port) != nil ? .busy : .stranger
            return false
        }
        (self.server, door) = (server, wanted)
        // Without a window macOS would slow Capiz down, and the phone would wait.
        if awake == nil { awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Chat on the owner's phone") }
        Log.info("phone: on")
        return true
    }

    /// The entry in Tailscale, when Capiz listens already. False: Tailscale did not take it.
    @MainActor private func add(_ seen: PhoneNet) async -> Bool {
        mayAdd = false
        round += 1
        guard access.mark(seen) else { shut(); state = .failed; again(Limit.again); return true }
        let mine = round, tailscale = self.tailscale, task = Task.detached { await tailscale.connect() }
        adding = task
        let done = await task.value
        adding = nil
        guard mine == round, access.on else { return done }
        if done { look() } else { shut(); state = .way; again(Limit.again) }
        return done
    }

    /// The port belongs to Capiz itself, which can be open twice (the Dev Build beside the everyday one). What other users of this Mac run is not seen, and so it is none.
    private static func other(_ port: Int) -> OtherCapiz? {
        let owners = ListenerOwner.listeners(on: port), apps = owners.compactMap { NSRunningApplication(processIdentifier: $0) }
        guard let first = apps.first, apps.count == owners.count, apps.allSatisfy({ $0.bundleIdentifier?.hasPrefix("app.capiz.mac") == true && $0 != .current }) else { return nil }
        return OtherCapiz(name: first.localizedName ?? "Capiz") {
            // In front, because it may have a question before it goes.
            NSApp.yieldActivation(to: first)
            first.activate()
            return apps.allSatisfy { $0.terminate() }
        }
    }

    /// The name of the other Capiz that has the phone, for the window.
    var otherName: String? { state == .busy ? other(tailscale.port)?.name : nil }

    /// After the owner's click and his yes: the other Capiz quits as with Command-Q, so it takes its entry away and gives the port back, and this one goes on.
    func takeOver() {
        guard state == .busy, let other = other(tailscale.port) else { look(); return }
        Log.info("phone: the other Capiz was asked to quit")
        guard other.quit() else { return }
        (hurried, mayAdd) = (clock() + Limit.hurry, true)
        onChange()
        again(1)
    }
    /// The other Capiz was asked to quit a moment ago.
    var isWaiting: Bool { state == .busy && clock() < hurried }

    private func again(_ seconds: TimeInterval) {
        timer?.invalidate()
        let timer = Timer(timeInterval: clock() < hurried ? min(seconds, 1) : seconds, repeats: false) { [weak self] _ in self?.look() }
        RunLoop.main.add(timer, forMode: .common)
        self.timer = timer
    }

    /// After the owner's click and his yes to this name. False: Tailscale did not take the entry. What else can be wrong stands in the window.
    @MainActor func connect(to name: String) async -> Bool {
        guard access.on else { return true }
        _ = await leaving?.value
        guard case .success(let seen) = await tailscale.look(), access.on, seen.name == name, !seen.open, seen.way != .other else { look(); return true }
        access.agree(seen)
        net = seen
        guard opens(seen) else { again(Limit.again); return true }
        if seen.way == .ours { look(); return true }
        return await add(seen)
    }

    // MARK: - What comes in

    private func paced(_ name: String, _ burst: Double, _ each: Double) -> Bool {
        var pace = paces[name] ?? PhonePace(burst: burst, each: each)
        defer { paces[name] = pace }
        return pace.takes(clock())
    }

    private func take(_ request: PhoneRequest, _ body: [String: Any], _ line: PhoneLine, _ door: PhoneDoor) {
        guard self.door == door else { line.end(); return }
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
            case "/api/events", "/api/call", "/api/file":
                guard let phone = access.phone(request.headers["authorization"], login: door.login) else { throw PhoneAccess.Refusal.unpaired }
                guard paced(phone.id, 200, 40) else { throw PhoneAccess.Refusal.too_many }
                let page = request.headers["x-capiz-page"] ?? ""
                if request.path == "/api/events" { listen(phone, line) } else if request.path == "/api/file" { try receive(body, phone, page, line) } else { try call(body, phone, page, line) }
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
        // The page that counts now: one that stayed open on the phone may be of an older Capiz.
        if let hello = PhoneOutlet.piece(["page": view.id, "start": files.start]) { line.send(hello) { _ in } }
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
        if ["chat.send", "chat.again", "chat.more", "chat.omlx.load", "chat.file.scan"].contains(op), !paced("work " + phone.id, 20, 0.5) { throw PhoneAccess.Refusal.too_many }
        bridge.handle(op, rest, from: view) { value, code in
            let whole: [String: Any] = ["ok": value ?? NSNull()]
            if let code { line.answer(.error(code, 200)) } else if JSONSerialization.isValidJSONObject(whole) { line.answer(.json(whole)) } else { line.answer(.error("unknown", 200)) }
        }
    }

    /// A piece of a file that the owner chose on the phone. After the last one it is taken into the chat like a file that was dropped here.
    private func receive(_ body: [String: Any], _ phone: PhoneDevice, _ page: String, _ line: PhoneLine) throws {
        guard let (head, at, piece) = try? PhoneParcels.read(body) else { throw PhoneAccess.Refusal.bad_request }
        guard views.contains(where: { $0.id == page && $0.phone == phone.id }) else { line.answer(.error("page_gone", 409)); return }
        if let last = taken[phone.id], last.id == head.id {
            if let answer = last.answer { line.answer(answer) } else { taken[phone.id]?.waiting.append(line) }
            return
        }
        if at == 0 {
            guard paced("file " + phone.id, 30, 0.2) else { throw PhoneAccess.Refusal.too_many }
            guard bridge.center.store.chat(head.chat) != nil else { line.answer(.error(ChatErrorCode.gone.rawValue, 200)); return }
            // Nobody has to wait for 25 MB to hear that.
            if let refused = ChatDocs.refuses(head.name, size: head.size) { line.answer(.json(["ok": ChatTaken(files: [], refused: [refused]).json])); return }
        }
        do {
            switch try parcels.put(piece, at: at, of: head, from: phone.id, clock()) {
            case .more(let count):
                line.answer(.json(["ok": ["at": count]]))
                forgetLater()
            case .whole(let data):
                taken[phone.id] = Taken(id: head.id, chat: head.chat, waiting: [line])
                bridge.take(data, name: head.name, chat: head.chat) { [weak self] value, code in
                    let answer = code.map { PhoneAnswer.error($0, 200) } ?? .json(["ok": value ?? NSNull()])
                    guard let self, let mine = self.taken[phone.id], mine.id == head.id else { line.answer(answer); return }
                    self.taken[phone.id] = Taken(id: head.id, chat: head.chat, answer: answer)
                    for line in mine.waiting { line.answer(answer) }
                }
            }
        } catch PhoneParcels.Problem.restart { line.answer(.error("restart", 200)) } catch { throw PhoneAccess.Refusal.bad_request }
    }

    /// Half a file does not stay in memory. Called for each piece, so the one after the last piece finds it.
    private func forgetLater() {
        later(PhoneParcels.Limit.seconds + 1) { [weak self] in
            guard let self else { return }
            self.parcels.forget(before: self.clock())
        }
    }
}
