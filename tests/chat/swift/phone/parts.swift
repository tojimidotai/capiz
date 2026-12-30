import CryptoKit
import Foundation

private func read(_ text: String) -> PhoneHTTP.Read { PhoneHTTP.read(Data(text.utf8)) }
private func body(_ text: String) -> String? { if case .whole(let request) = read(text) { return String(decoding: request.body, as: UTF8.self) }; return nil }

func reading() {
    let get = "GET /a1/x.mjs HTTP/1.1\r\nHost: a\r\n\r\n"
    if case .whole(let request) = read(get) { same(request.path, "/a1/x.mjs", "path"); same(request.headers, ["host": "a"], "headers") } else { check(false, "a plain request") }
    for cut in 1..<get.utf8.count { same(PhoneHTTP.read(Data(get.utf8.prefix(cut))), .more, "half of it (\(cut))") }
    same(body("POST /api/call HTTP/1.1\r\nContent-Length: 4\r\n\r\nabcd"), "abcd", "body")
    same(read("POST /api/call HTTP/1.1\r\nContent-Length: 4\r\n\r\nabc"), .more, "the body is on its way")
    same(body("POST /api/call HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n1\r\nd\r\n0\r\n\r\n"), "abcd", "in pieces")
    same(read("POST /a HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nab"), .more, "pieces on their way")

    // Two readers could understand these in two ways, or they ask for something that the page never asks for.
    for (what, bad) in [
        ("two requests", "GET /a HTTP/1.1\r\nHost: a\r\n\r\nGET /b HTTP/1.1\r\n\r\n"), ("more than the length", "POST /a HTTP/1.1\r\nContent-Length: 1\r\n\r\nab"),
        ("two lengths", "POST /a HTTP/1.1\r\nContent-Length: 1\r\nContent-Length: 2\r\n\r\nab"), ("two hosts", "GET /a HTTP/1.1\r\nHost: a\r\nHost: b\r\n\r\n"),
        ("length and pieces", "POST /a HTTP/1.1\r\nContent-Length: 1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n"), ("another coding", "POST /a HTTP/1.1\r\nTransfer-Encoding: gzip, chunked\r\n\r\n0\r\n\r\n"),
        ("a length with a sign", "POST /a HTTP/1.1\r\nContent-Length: +1\r\n\r\na"), ("a folded line", "GET /a HTTP/1.1\r\nHost: a\r\n b: c\r\n\r\n"),
        ("a space before the colon", "GET /a HTTP/1.1\r\nHost : a\r\n\r\n"), ("no colon", "GET /a HTTP/1.1\r\nHost\r\n\r\n"), ("a single line feed", "GET /a HTTP/1.1\r\nHost: a\nX: b\r\n\r\n"),
        ("a zero", "GET /a HTTP/1.1\r\nHost: a\0b\r\n\r\n"), ("an old version", "GET /a HTTP/1.0\r\n\r\n"), ("another method", "PUT /a HTTP/1.1\r\n\r\n"), ("a body with GET", "GET /a HTTP/1.1\r\nContent-Length: 1\r\n\r\na"),
        ("a whole address", "GET http://a/b HTTP/1.1\r\n\r\n"), ("the way up", "GET /a/../b HTTP/1.1\r\n\r\n"), ("an encoded way", "GET /a/%2e%2e/b HTTP/1.1\r\n\r\n"), ("a question mark", "GET /a?b=c HTTP/1.1\r\n\r\n"),
        ("a hidden file", "GET /.git/config HTTP/1.1\r\n\r\n"), ("two slashes", "GET //a HTTP/1.1\r\n\r\n"), ("three words", "GET /a b HTTP/1.1\r\n\r\n"), ("a wrong size", "POST /a HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\nxyz\r\n\r\n"),
        ("something behind the pieces", "POST /a HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /b HTTP/1.1\r\n\r\n"), ("a trailer", "POST /a HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n0\r\nHost: b\r\n\r\n"),
    ] { same(read(bad), .bad(400), what) }
    same(read("POST /a HTTP/1.1\r\nContent-Length: 99999999\r\n\r\n"), .bad(413), "too large")
    same(read("POST /a HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\nffffff\r\n"), .bad(413), "too large in pieces")
    same(read("GET /a HTTP/1.1\r\nX: " + String(repeating: "a", count: 17_000)), .bad(431), "an endless head")
    same(read("GET /a HTTP/1.1\r\n" + (0..<70).map { "X\($0): a\r\n" }.joined() + "\r\n"), .bad(400), "too many headers")
    // Whatever comes: it never falls over, and never waits for more than it may.
    var random = SystemRandomNumberGenerator()
    for _ in 0..<4_000 {
        var bytes = Array("POST /api/call HTTP/1.1\r\nHost: a\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n".utf8)
        for _ in 0..<Int.random(in: 1...4, using: &random) { bytes[Int.random(in: 0..<bytes.count, using: &random)] = UInt8.random(in: 0...255, using: &random) }
        _ = PhoneHTTP.read(Data(bytes))
    }
}

func files() {
    for good in ["studio/pages/local-chat/phone.html", "studio/pages/local-chat/rich/flow.mjs", "studio/kit.mjs", "studio/kit.css", "lib/fonts.css", "native/studio.css", "sidepanel.css", "assets/brand/phone-icon.png"] { check(PhoneFiles.isAllowed(good), good) }
    for bad in ["sidepanel.html", "studio/pages/local-chat/window.html", "studio/pages/code/index.mjs", "studio/pages/local-chat/VIEWS.md", "native/boot.mjs", "background.js", "sidepanel.js", "studio/pages/local-chat", "__proxy/x.mjs",
                "studio/../sidepanel.css", "/studio/kit.mjs", "manifest.json", ""] { check(!PhoneFiles.isAllowed(bad), "not: \(bad)") }
}

func tailscale() {
    func look(_ change: (inout [String: Any], inout [String: Any]) -> Void) -> Result<PhoneNet, PhoneNetProblem> {
        var status: [String: Any] = ["BackendState": "Running", "Self": ["DNSName": "\(NAME).", "UserID": 7], "User": ["7": ["LoginName": ME]]]
        var serve = FakeTailscale.ours
        change(&status, &serve)
        return PhoneTailscale.read(status, serve, target: "http://127.0.0.1:PORT")
    }
    func net(_ way: PhoneNet.Way, open: Bool = false) -> Result<PhoneNet, PhoneNetProblem> { .success(PhoneNet(name: NAME, login: ME, way: way, open: open)) }
    same(look { _, _ in }, net(.ours), "ours")
    same(look { $1 = [:] }, net(.none), "no entry")
    same(look { $1["Web"] = [HOST: ["Handlers": ["/": ["Proxy": "http://127.0.0.1:9119"]]]] }, net(.other), "something else is there")
    same(look { $1["Web"] = [HOST: ["Handlers": ["/": ["Proxy": "http://127.0.0.1:PORT"], "/x": ["Path": "/"]]]] }, net(.other), "more than ours")
    same(look { $1["TCP"] = ["8444": ["TCPForward": "127.0.0.1:22"]] }, net(.other), "another kind")
    let plain = ["Handlers": ["/": ["Proxy": "http://127.0.0.1:PORT"]]]
    same(look { $1["Web"] = ["old.tail0abc.ts.net:8444": plain] }, net(.none), "ours, but the Mac had another name")
    same(look { $1["Web"] = ["old.tail0abc.ts.net:8444": ["Handlers": ["/": ["Proxy": "http://127.0.0.1:1"]]]] }, net(.other), "of another name, and not ours")
    same(look { $1["AllowFunnel"] = [HOST: true] }, net(.ours, open: true), "open to the internet")
    same(look { $1["AllowFunnel"] = ["\(NAME):443": true] }, net(.ours), "another port is open, not this one")
    same(look { status, _ in status["BackendState"] = "Stopped" }, .failure(.off), "off")
    same(look { status, _ in status["User"] = [:] }, .failure(.strange), "nobody owns it")
    same(look { status, _ in status["Self"] = ["DNSName": "evil.example.com.", "UserID": 7] }, .failure(.strange), "a strange name")
    same(look { status, _ in status["Self"] = ["DNSName": "a b.ts.net.", "UserID": 7] }, .failure(.strange), "a name with a space")
    same(look { status, _ in status["TUN"] = false }, .failure(.direct), "without a network device the names in the headers are worth nothing")
    same(look { status, _ in status["TUN"] = true }, net(.ours), "with one")
}

/// The list for the phone against the examples of the contract: which commands are there, and that nothing with more keys gets through.
func commands() {
    let all: [String: [String: Any]] = Contract.read("commands.json")
    let may = Set(all.keys.filter { ChatRule.phone[$0] != nil })
    same(may.count, ChatRule.phone.count, "every command of the list is one of Chat")
    for no in ["chat.copy", "chat.save", "chat.link", "chat.file.pick", "chat.file.paste", "chat.file.open", "chat.omlx.open", "chat.key.set", "chat.search.key", "chat.look", "chat.voice.listen", "chat.voice.stop",
               "chat.voice.load", "chat.voice.read", "chat.voice.quiet", "chat.window.open", "chat.window.set", "chat.window.main"] { check(all[no] != nil && ChatRule.phone[no] == nil, "not for the phone: \(no)") }
    for (name, command) in all {
        for example in (command["examples"] as? [[String: Any]] ?? []) {
            guard let with = Contract.expand(example["with"] ?? [:]) as? [String: Any] else { continue }
            let main = ChatRule.accepts(name, with, window: false), phone = ChatRule.fromPhone(name, with)
            check(!phone || main, "\(name): more than the main page")
            check(!phone || may.contains(name), "\(name): not on the list")
            check(!ChatRule.fromPhone(name, with.merging(["window": "c-1"]) { $1 }) || with["window"] != nil, "\(name): a key that it does not have")
        }
    }
    check(ChatRule.fromPhone("chat.prefs.set", ["model": "a"]), "the model"); check(!ChatRule.fromPhone("chat.prefs.set", ["searchFirst": "tavily"]), "but not who searches")
    check(!ChatRule.fromPhone("chat.search.key", ["service": "firecrawl", "key": NSNull()]), "nor a key")
    for key in ["textSize", "voice", "language", "rate"] { check(!ChatRule.fromPhone("chat.prefs.set", [key: 15]), "a setting of the Mac: \(key)") }
}

/// The pieces of a file.
func parcels() {
    let store = PhoneParcels(), whole = Data((0..<10).map { UInt8($0) })
    func body(_ change: [String: Any] = [:]) -> [String: Any] {
        ["upload": "abcdefghijklmnop", "chat": "c-1", "name": "a.txt", "size": 10, "at": 0, "base64": whole.prefix(4).base64EncodedString()].merging(change) { $1 }
    }
    func good(_ change: [String: Any]) -> Bool { (try? PhoneParcels.read(body(change))) != nil }
    check(good([:]) && good(["at": 6]) && good(["name": "Ein Brief – März.pdf"]), "a piece")
    let most = PhoneParcels.Limit.piece
    check(good(["size": ChatLimit.fileBytes, "base64": Data(count: most).base64EncodedString()]), "the largest one")
    for (what, change) in [("one key more", ["more": 1]), ("a short number", ["upload": "abc"]), ("another number", ["upload": "abcdefgh/../ijklmnop"]), ("no chat", ["chat": "../c-1"]), ("no name", ["name": ""]), ("a way", ["name": "a/b.txt"]),
                           ("a zero", ["name": "a\0.txt"]), ("a long name", ["name": String(repeating: "a", count: 801)]), ("nothing", ["size": 0]), ("minus", ["size": -1]), ("too much", ["size": ChatLimit.fileBytes + 1]), ("half", ["size": 1.5]),
                           ("yes", ["size": true]), ("before it", ["at": -1]), ("behind it", ["at": 7]), ("far behind it", ["at": Int.max]), ("no piece", ["base64": ""]), ("no letters of it", ["base64": "a b"]), ("too large a piece", ["size": ChatLimit.fileBytes, "base64": Data(count: most + 1).base64EncodedString()]),
                           ("a list", ["name": ["a"]])] as [(String, [String: Any])] { check(!good(change), "refused: \(what)") }
    var without = body(); without["at"] = nil
    check((try? PhoneParcels.read(without)) == nil, "a key is missing")

    func head(_ id: String, _ name: String = "a.txt") -> PhoneParcels.Head { .init(id: id, chat: "c-1", name: name, size: 10) }
    func put(_ from: Int, _ to: Int, _ head: PhoneParcels.Head, _ phone: String = "f-1", _ now: Double = 0) -> Result<PhoneParcels.Step, Error> { Result { try store.put(whole[from..<to], at: from, of: head, from: phone, now) } }
    func step(_ result: Result<PhoneParcels.Step, Error>) -> PhoneParcels.Step? { try? result.get() }
    func problem(_ result: Result<PhoneParcels.Step, Error>) -> PhoneParcels.Problem? { if case .failure(let error) = result { return error as? PhoneParcels.Problem }; return nil }
    same(problem(put(4, 6, head("one"))), .restart, "the beginning is missing")
    same(step(put(0, 4, head("one"))), .more(4), "the first"); same(step(put(0, 4, head("one"))), .more(4), "twice"); same(step(put(4, 8, head("one"))), .more(8), "the next")
    same(step(put(6, 9, head("one"))), .more(9), "again with a part of the next one")
    same(problem(put(10, 10, head("one"))), .restart, "a hole")
    same(step(put(4, 10, head("one"))), nil, "after that only a new beginning counts"); same(step(put(0, 4, head("one"))), .more(4), "and that one does")
    same(problem(put(4, 6, head("one", "b.txt"))), .bad, "another name on the way")
    same(problem(put(4, 6, head("one"), "f-2")), .restart, "another phone knows nothing of it")
    same(step(put(0, 2, head("two"), "f-2")), .more(2), "each phone has its own")
    same(step(put(4, 10, head("one"))), .whole(whole), "whole"); same(problem(put(4, 10, head("one"))), .restart, "and gone from here")
    _ = put(0, 4, head("old")); _ = put(0, 4, head("new"))
    same(problem(put(4, 10, head("old"))), .restart, "a new one takes the place of the old one")
    _ = put(0, 4, head("old"), "f-1", 100)
    store.forget(before: 100 + PhoneParcels.Limit.seconds - 1)
    same(problem(put(4, 5, head("two"), "f-2")), .restart, "nobody went on with it")
    same(step(put(4, 5, head("old"), "f-1", 100)), .more(5), "this one is younger")
    store.forget(phone: "f-1"); check(store.isEmpty, "the phone is gone")
    _ = put(0, 4, head("one")); store.forgetAll(); check(store.isEmpty, "all of them")
}

@MainActor func keys() {
    var time = 100.0, wall: Int64 = 1_800_000_000_000
    let folder = Kit.work.appendingPathComponent("keys")
    let access = PhoneAccess(folder: folder, clock: { time }, wall: { wall })
    let key = P256.Signing.PrivateKey(), other = P256.Signing.PrivateKey()
    func sign(_ words: String, _ with: P256.Signing.PrivateKey? = nil) -> String { PhoneAccess.text(try! (with ?? key).signature(for: Data(words.utf8)).rawRepresentation) }
    let open = PhoneAccess.text(key.publicKey.x963Representation)
    func pair(_ code: String, _ proof: String? = nil, key: String? = nil) -> Result<PhoneDevice, Error> {
        let plain = code.replacingOccurrences(of: "-", with: "")
        return Result { try access.pair(code: code, key: key ?? open, proof: proof ?? sign("capiz-phone-pair|\(plain)"), name: "My\u{0}\n iPhone", login: ME) }
    }
    func fails(_ result: Result<some Any, Error>, _ why: PhoneAccess.Refusal, _ what: String) { if case .failure(let error) = result { same(error as? PhoneAccess.Refusal, why, what) } else { check(false, "\(what): it worked") } }

    fails(pair("ABCD-EFGH"), .code_gone, "it is off")
    check(access.turn(true), "on")
    fails(pair("ABCD-EFGH"), .code_gone, "no code was made")
    access.newCode()
    let first = access.codeNow!.text
    check(first.range(of: "^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$", options: .regularExpression) != nil, "a code: \(first)")
    fails(pair(first == "AAAA-AAAA" ? "BBBB-BBBB" : "AAAA-AAAA"), .code_wrong, "a wrong one")
    fails(pair(first, sign("capiz-phone-pair|\(first.replacingOccurrences(of: "-", with: ""))", other)), .bad_request, "the key of somebody else")
    fails(pair(first, key: PhoneAccess.text(Data(repeating: 4, count: 65))), .bad_request, "no point of the curve")
    access.newCode()
    fails(pair(first), .code_wrong, "the code before")
    let second = access.codeNow!.text
    time += 601
    fails(pair(second), .code_gone, "too late")
    access.newCode()
    let third = access.codeNow!.text
    for _ in 0..<4 { fails(pair("AAAAAAAA"), .code_wrong, "guessing") }
    fails(pair("AAAAAAAA"), .code_gone, "the fifth time")
    fails(pair(third), .code_gone, "then also the right one")
    access.newCode()
    let code = access.codeNow!.text
    guard case .success(let phone) = pair(code.lowercased().replacingOccurrences(of: "-", with: " "), sign("capiz-phone-pair|\(code.replacingOccurrences(of: "-", with: ""))")) else { check(false, "pairing"); return }
    same(phone.name, "My iPhone", "its name is one line")
    fails(pair(code), .code_gone, "a code is for one phone")

    func enter(_ challenge: String, _ proof: String? = nil, login: String = ME, host: String = HOST, id: String? = nil) -> Result<String, Error> {
        Result { try access.pass(phone: id ?? phone.id, challenge: challenge, proof: proof ?? sign("capiz-phone-pass|\(HOST)|\(phone.id)|\(challenge)"), login: login, host: host) }
    }
    var number = access.challenge()
    fails(enter(number, sign("capiz-phone-pass|\(HOST)|\(phone.id)|\(number)", other)), .unpaired, "another key")
    fails(enter(number, login: "guest@example.com"), .unpaired, "another person")
    fails(enter(number, host: "other.tail0abc.ts.net:8444"), .unpaired, "signed for another address")
    fails(enter(number, id: "nobody"), .unpaired, "a phone that nobody knows")
    fails(enter("AAAA.99999999.AAAA"), .unpaired, "a number that is not from here")
    let parts = number.split(separator: ".")
    fails(enter("\(parts[0]).99999999.\(parts[2])"), .unpaired, "a number with a longer life")
    guard case .success(let pass) = enter(number) else { check(false, "a pass"); return }
    fails(enter(number), .unpaired, "the same number again")
    number = access.challenge()
    time += 61
    fails(enter(number), .unpaired, "an old number")
    same(access.phone("Bearer \(pass)", login: ME)?.id, phone.id, "the pass")
    for wrong in [nil, "", "Bearer ", pass, "Bearer \(pass)x", "Bearer \(String(pass.dropLast()))"] { check(access.phone(wrong, login: ME) == nil, "no pass: \(wrong ?? "none")") }
    check(access.phone("Bearer \(pass)", login: "guest@example.com") == nil, "the pass of somebody else")
    time += 12 * 3600
    check(access.phone("Bearer \(pass)", login: ME) == nil, "the pass is over")
    guard case .success(let next) = enter(access.challenge()) else { check(false, "again"); return }

    // On the disk: only the public key, and only for the owner.
    let file = folder.appendingPathComponent("access.json"), stored = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
    check(stored.contains(open) && !stored.contains(next) && !stored.contains(code.prefix(4)), "nothing secret on the disk")
    same((try? FileManager.default.attributesOfItem(atPath: file.path))?[.posixPermissions] as? Int, 0o600, "only the owner reads it")
    let again = PhoneAccess(folder: folder, clock: { time }, wall: { wall })
    check(again.on && again.phones.map(\.id) == [phone.id], "it is still paired after a new start")
    check(again.phone("Bearer \(next)", login: ME) == nil, "a pass does not outlive Capiz")
    wall += 91 * 86_400_000
    same(PhoneAccess(folder: folder, clock: { time }, wall: { wall }).phones.count, 0, "a phone that was not used for long is forgotten")

    var gone: [String] = []
    access.onRemoved = { gone.append($0) }
    access.remove(phone.id)
    same(gone, [phone.id], "what is open for it ends")
    check(access.phone("Bearer \(next)", login: ME) == nil, "removed: its pass is worth nothing")
    fails(enter(access.challenge()), .unpaired, "removed: no new one")
    // Nothing can be stored any more: off is off, and out is out.
    let full = Kit.work.appendingPathComponent("full"), tight = PhoneAccess(folder: full, clock: { time }, wall: { wall })
    tight.turn(true)
    tight.newCode()
    let word = tight.codeNow!.text
    let kept = try? tight.pair(code: word, key: open, proof: sign("capiz-phone-pair|\(word.replacingOccurrences(of: "-", with: ""))"), name: "iPhone", login: ME)
    let ask = tight.challenge()
    let ticket = try? tight.pass(phone: kept?.id ?? "", challenge: ask, proof: sign("capiz-phone-pass|\(HOST)|\(kept?.id ?? "")|\(ask)"), login: ME, host: HOST)
    check(tight.phone("Bearer \(ticket ?? "")", login: ME) != nil, "in")
    chmod(full.path, 0o500)
    check(tight.turn(false) && !tight.on && tight.phone("Bearer \(ticket ?? "")", login: ME) == nil, "off although it can't be stored")
    check(!tight.turn(true) && !tight.on, "but not on")
    tight.remove(kept?.id ?? "")
    same(tight.phones.count, 0, "out although it can't be stored")
    chmod(full.path, 0o700)
    try? Data("{broken".utf8).write(to: file)
    let broken = PhoneAccess(folder: folder)
    check(!broken.on && broken.phones.isEmpty, "a broken file: off, and nobody")
}
