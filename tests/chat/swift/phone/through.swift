import CryptoKit
import Foundation

/// The whole way over a real connection.
@MainActor func through() async {
    let port = freePort(), world = PhoneWorld(port: port), hub = world.hub
    check(Wire(port) == nil, "nothing listens before it is turned on")
    hub.begin()
    await seconds(0.05)
    check(hub.state == .off && Wire(port) == nil, "off stays off")
    check(world.tailscale.commands.isEmpty && !FileManager.default.fileExists(atPath: PhoneWorld.folder.path), "off: Tailscale is not asked, and nothing is written")
    world.tailscale.serve = [:]
    hub.turn(true)
    check(await until { hub.state == .way } && Wire(port) == nil, "no entry: nothing listens")
    await seconds(0.2)
    check(world.tailscale.serve.isEmpty && world.access.entries.isEmpty, "and nothing is added before the owner has said yes")
    world.tailscale.serve = FakeTailscale.ours
    hub.look()
    await seconds(0.3)
    check(hub.state == .way && Wire(port) == nil, "an entry that this Capiz was never asked about: \(hub.state)")
    same(await ask(port, "GET", "/")?.status, nil, "nobody is answered then")
    check(await hub.connect(to: "other.tail0abc.ts.net") && hub.state != .on, "a yes to another address is none")
    check(await hub.connect(to: NAME), "a yes to this one")
    check(await until { hub.state == .on }, "on: \(hub.state)")
    same(world.access.entries, [HOME.entry], "written down")
    same(hub.address, "https://\(HOST)/", "the address")

    // Only 127.0.0.1: not on any other address of this Mac.
    for address in addresses() where address != "127.0.0.1" { check(!reaches(address, port), "it listens on \(address)") }

    // ---------- the door ----------
    let page = world.files.start
    same(await ask(port, "GET", "/")?.headers["location"], page, "the page")
    let got = await ask(port, "GET", page)
    same(got?.status, 200, "the page itself")
    check(got?.headers["content-security-policy"]?.contains("script-src 'self'") == true && got?.headers["x-frame-options"] == "DENY" && got?.headers["cache-control"] == "no-store", "its headers")
    same(await ask(port, "GET", world.files.prefix + "studio/kit.mjs")?.headers["cache-control"], "private, max-age=31536000, immutable", "a file stays on the phone")
    same(await ask(port, "GET", "/apple-touch-icon.png")?.headers["content-type"], "image/png", "the icon")
    same(await ask(port, "GET", "/a0000000000000000/studio/pages/local-chat/phone.html")?.headers["location"], page, "an old icon on the Home Screen")
    for no in ["sidepanel.html", "studio/pages/local-chat/window.html", "background.js", "studio/pages/code/index.mjs", "nothing.mjs"] { same(await ask(port, "GET", world.files.prefix + no)?.status, 404, "not a file of it: \(no)") }
    for no in ["/studio/kit.mjs", "/api/call", "/api/hello", "/chat/index.json"] { check([404, 405, 403].contains(await ask(port, "GET", no)?.status), "not there: \(no)") }

    let refused: [(String, [String: String?])] = [
        ("the name of this Mac's own browser", ["Host": "127.0.0.1:\(port)"]), ("localhost", ["Host": "localhost:\(port)"]), ("a name that was turned around to here", ["Host": "evil.example.com:8444"]), ("without the port", ["Host": NAME]),
        ("no host", ["Host": nil]), ("nobody", ["Tailscale-User-Login": nil]), ("a guest in the network", ["Tailscale-User-Login": "guest@example.com"]), ("from the internet", ["Tailscale-Funnel-Request": "?1"]),
    ]
    for (what, change) in refused {
        same(await ask(port, "GET", page, nil, change)?.status, 403, "page, \(what)")
        same(await ask(port, "POST", "/api/challenge", [:] as [String: Any], change)?.status, 403, "command, \(what)")
    }
    for (what, change) in [("another page", ["Origin": "https://evil.example.com"]), ("another service of this Mac", ["Origin": "https://\(NAME)"]), ("no page", ["Origin": nil]), ("a page elsewhere", ["Sec-Fetch-Site": "cross-site"]),
                           ("the same site", ["Sec-Fetch-Site": "same-site"]), ("without our sign", ["X-Capiz": nil]), ("as a form", ["Content-Type": "text/plain"])] as [(String, [String: String?])] {
        same(await ask(port, "POST", "/api/challenge", [:] as [String: Any], change)?.status, 403, "command, \(what)")
    }
    same(await ask(port, "GET", world.files.prefix + "studio/kit.mjs", nil, ["Sec-Fetch-Site": "same-site", "Sec-Fetch-Mode": "no-cors"])?.status, 403, "a file for another page")
    same(await ask(port, "GET", page, nil, ["Sec-Fetch-Site": "cross-site", "Sec-Fetch-Mode": "navigate"])?.status, 200, "opened by a link")

    // ---------- without being paired ----------
    let stranger = Phone(port)
    same(await stranger.piece(Data("hi".utf8), 0, 2, name: "a.txt", chat: "c-1", id: "aaaaaaaaaaaaaaaa")?.status, 401, "a file without a pass")
    for path in ["/api/call", "/api/events"] { same(await ask(port, "POST", path, ["op": "chat.hello", "body": [:] as [String: Any]] as [String: Any])?.status, 401, "\(path) without a pass") }
    same(await stranger.pair("ABCD-EFGH")?.error, "code_gone", "there is no code")
    same(await stranger.enter()?.error, "unpaired", "not paired")
    hub.access.newCode()
    same(await stranger.pair("AAAA-AAAA")?.error, "code_wrong", "guessed")

    // ---------- paired ----------
    let phone = Phone(port)
    same(await phone.pair(hub.access.codeNow!.text)?.status, 200, "paired")
    check(hub.access.codeNow == nil, "the code is gone")
    same(await phone.enter()?.status, 200, "a pass")
    same(await phone.call("chat.hello")?.error, "page_gone", "a command without an open line")
    check(await phone.listen(), "the line is open")
    check(phone.greeting.contains("\"start\":\"\(page)\""), "a page that stayed open hears which one counts now: \(phone.greeting)")
    check(await until { hub.here == [phone.id] }, "the Mac knows")
    let hello = await phone.call("chat.hello")?.json["ok"] as? [String: Any]
    check(hello?["chats"] is [Any] && (hello?["window"] as? [String: Any])?["look"] is [String: Any], "hello")
    same((hello?["voice"] as? [String: Any])?["can"] as? String, "no", "no microphone")
    // The phone shows who searches the web. The key is entered on the Mac, and nothing of it comes here.
    check(hello?["search"] is [String: Any], "who searches")
    world.center.emit(.searchKey(ChatSearchKeys(tavily: ChatSearchKey(saved: true))))
    let told = await phone.hear { $0.contains("\"searchKey\"") }
    check(told.contains("\"saved\":true"), "and hears of a change: \(told.suffix(300))")
    // With both keys typed in on the Mac: who is asked first, too, and nothing of a key.
    check((try? world.center.setSearchKey("made-up-other-key", of: .firecrawl)) != nil, "a key typed in on the Mac"); _ = world.center.setPrefs { $0.searchFirst = .firecrawl }
    let turned = await phone.hear { $0.contains("\"searchFirst\":\"firecrawl\"") }
    check(turned.contains("\"searchFirst\":\"firecrawl\"") && turned.contains("\"firecrawl\":{"), "and of who is asked first: \(turned.suffix(300))"); check(!turned.contains("made-up"), "never the key itself")
    let chat = (await phone.call("chat.new")?.json["ok"] as? [String: Any])?["id"] as? String ?? "?"
    same(await phone.call("chat.open", ["chat": chat])?.status, 200, "open")
    check((await phone.call("chat.send", ["chat": chat, "text": "Hello from the phone"]))?.json["ok"] is [String: Any], "a question")
    let heard = await phone.hear { $0.contains("\"end\":\"done\"") || $0.contains("Hello.") }
    check(heard.contains("Hello."), "the answer comes over the line")
    check(world.store.path(chat, to: nil).contains { $0.text == "Hello from the phone" }, "it is the same chat as on the Mac")

    same(await ask(port, "POST", "/api/challenge", ["a": String(repeating: "b", count: 5000)])?.status, 413, "nothing large before the pass")

    // ---------- what a phone may not ----------
    _ = took()
    for (op, body) in [("chat.copy", ["text": "a"]), ("chat.link", ["chat": chat, "url": "https://example.com/"]), ("chat.save", ["chat": chat]), ("chat.file.pick", ["chat": chat]), ("chat.omlx.open", [:]), ("chat.key.set", ["key": "x"]), ("chat.search.key", ["key": "x"]), ("chat.search.key", ["key": NSNull()]),
                       ("chat.voice.listen", ["chat": chat]), ("chat.window.open", ["chat": chat]), ("chat.look", [:]), ("chat.prefs.set", ["textSize": 22]), ("code.hello", [:]), ("code.send", [:]), ("shell.openExternal", ["url": "https://a.b/"]), ("menu.popup", [:]),
                       ("chat.hello", ["op": "chat.save"])] as [(String, [String: Any])] {
        same(await phone.call(op, body)?.error, "bad_request", "refused: \(op)")
    }
    same(await phone.call("chat.delete", ["chat": chat])?.error, "not_now", "an ordinary chat is not deleted from the phone")
    check(world.store.chat(chat) != nil && !took().contains { $0.hasPrefix("desk.") }, "nothing happened on the Mac")
    let passing = (await phone.call("chat.new", ["temporary": true])?.json["ok"] as? [String: Any])?["id"] as? String ?? "?"
    check(((await phone.call("chat.delete", ["chat": passing]))?.json["ok"] as? [String: Any])?["removed"] as? Bool == true, "a temporary one can go")
    for bad in [["op": "chat.hello"], ["op": "chat.hello", "body": [:] as [String: Any], "more": 1], ["op": 1, "body": [:] as [String: Any]], ["body": [:] as [String: Any]]] as [[String: Any]] {
        same(await ask(port, "POST", "/api/call", bad, ["Authorization": "Bearer \(phone.pass)", "X-Capiz-Page": phone.page])?.status, 400, "not a command: \(text(bad))")
    }
    same(await phone.call("chat.hello", [:], ["Tailscale-User-Login": "guest@example.com"])?.status, 403, "the pass in other hands")
    same(await phone.call("chat.hello", [:], ["X-Capiz-Page": "other"])?.error, "page_gone", "the number of another page")

    await sending(world, phone, chat)

    // The Mac turns its page, and the phone stays where it is.
    world.center.show(chat)
    // Its look goes along.
    var look = ChatLook()
    look.theme = "nous"
    world.bridge.onLook(look)
    let after = await phone.hear { $0.contains("nous") }
    check(after.contains("nous") && !after.contains("\"t\":\"show\""), "the new theme, and nothing else")

    // ---------- gone ----------
    let second = Phone(port)
    hub.access.newCode()
    same(await second.pair(hub.access.codeNow!.text)?.status, 200, "a second phone")
    same(await second.enter()?.status, 200, "its pass")
    same(await second.call("chat.hello", [:], ["X-Capiz-Page": phone.page])?.error, "page_gone", "the page of another phone")
    hub.access.remove(phone.id)
    check(await until { hub.here.isEmpty }, "its line ends at once")
    same(await phone.call("chat.hello")?.status, 401, "removed")
    same(await phone.enter()?.status, 401, "and no way back")

    // Funnel is turned on by somebody: closed.
    world.tailscale.serve["AllowFunnel"] = [HOST: true]
    hub.look()
    check(await until { hub.state == .open }, "open to the internet")
    check(await closed(port), "then nobody comes in, and nobody else gets the port")
    world.tailscale.serve["AllowFunnel"] = nil
    hub.look()
    check(await until { hub.state == .on }, "and on again")
    same(await second.enter()?.status, 200, "the second phone is still paired")
    world.tailscale.login = "other@example.com"
    hub.look()
    check(await until { hub.net?.login == "other@example.com" && hub.state == .on }, "another owner")
    same(await second.call("chat.hello")?.status, 403, "then the phone of the first one stays out")
    world.tailscale.login = ME
    world.tailscale.state = "Stopped"
    hub.look()
    check(await until { hub.state == .tailscale(.off) }, "without Tailscale")
    check(await closed(port), "it is closed, and nobody else gets the port while the entry is still there")
    world.tailscale.state = "Running"
    hub.look()
    check(await until { hub.state == .on }, "back")

    // Another Capiz has the port.
    let other = PhoneWorld(port: port)
    var asked = 0
    other.hub.other = { _ in .init(name: "Capiz Dev Build") { asked += 1; return false } }
    other.hub.begin()
    check(await until { other.hub.state == .busy }, "taken: \(other.hub.state)")
    same(other.hub.otherName, "Capiz Dev Build", "its name")
    check(asked == 0 && !other.tailscale.serve.isEmpty, "the way of the other one stays, and it is not asked to quit by itself")
    other.hub.endAll()
    check(!world.tailscale.commands.contains { $0.contains("--bg") || $0.contains("off") || $0.contains("funnel") }, "until here nothing was changed in Tailscale")

    // The page is open, and the way goes away: this Mac may sleep again.
    check(await second.enter() != nil, "")
    check(await second.listen(), "a line")
    check(await until { hub.busyAwake }, "awake for the phone")
    world.tailscale.state = "Stopped"
    hub.look()
    check(await until { hub.state == .tailscale(.off) } && !hub.busyAwake, "it may sleep")
    world.tailscale.state = "Running"
    hub.look()
    check(await until { hub.state == .on }, "on")

    // Off: the entry goes too, and the port is free only after that.
    hub.turn(false)
    check(hub.state == .off, "off")
    same(await ask(port, "GET", page)?.status, nil, "nobody answers from the first moment on")
    check(await until { world.tailscale.serve.isEmpty && Wire(port) == nil }, "the entry is gone, and then the port is free")

    // The entry: added and taken away again, and only if it is ours.
    world.tailscale.serve = [:]
    hub.turn(true)
    check(await until { hub.state == .on && !world.tailscale.serve.isEmpty }, "he has said yes before: it is added")
    hub.turn(false)
    hub.turn(true)
    check(await until { hub.state == .on && !world.tailscale.serve.isEmpty }, "off and on at once: the entry is back without another question")
    world.tailscale.serve = [:]
    hub.look()
    check(await until { hub.state == .way } && Wire(port) == nil, "somebody took the entry away")
    hub.look()
    await seconds(0.2)
    check(world.tailscale.serve.isEmpty, "then it stays away")
    check(await hub.connect(to: NAME), "")
    check(await until { hub.state == .on }, "on")
    let before = world.tailscale.commands.count
    world.tailscale.serve["Web"] = [HOST: ["Handlers": ["/": ["Proxy": "http://127.0.0.1:1"]]]]
    hub.look()
    check(await until { hub.state == .taken } && Wire(port) == nil, "somebody else has the port of Tailscale")
    hub.endAll()
    check(!world.tailscale.commands[before...].contains { $0.contains("off") || $0.contains("--bg") } && !world.tailscale.serve.isEmpty, "somebody else's entry stays")

    // Capiz quits, or was killed and another program sits down on its port.
    world.tailscale.serve = [:]
    hub.turn(false)
    hub.turn(true)
    check(await until { hub.state == .on }, "on")
    hub.endAll()
    check(world.tailscale.serve.isEmpty && Wire(port) == nil, "after quitting nothing leads here")
    world.tailscale.serve = FakeTailscale.ours
    let stranger_ = PhoneServer(door: { _ in nil }) { _, line in line.answer(.error("not_found", 404)) }
    _ = try? stranger_.start(port: UInt16(port))
    let next = PhoneWorld(port: port)
    next.hub.begin()
    check(await until { next.hub.state == .stranger }, "a stranger: \(next.hub.state)")
    await seconds(0.2)
    check(!next.tailscale.serve.isEmpty, "the entry of another user's Capiz stays: this one has not made it")
    check(next.access.mark(HOME), "Capiz was killed")
    next.hub.look()
    check(await until { next.hub.state == .stranger && next.tailscale.serve.isEmpty }, "the phone is not led to a stranger: \(next.hub.state)")
    stranger_.stop()
    next.hub.look()
    check(await until { next.hub.state == .on && !next.tailscale.serve.isEmpty }, "and to Capiz again as soon as it can be")
    // Two Capizes: the owner clicks "Use It Here", the other one quits as with Command-Q, and this one has the phone. No code can be made before that.
    let second_ = PhoneWorld(port: port)
    second_.tailscale.serve = FakeTailscale.ours
    var quits = 0
    second_.hub.other = { _ in .init(name: "Capiz") { quits += 1; next.hub.endAll(); return true } }
    second_.hub.begin()
    check(await until { second_.hub.state == .busy } && second_.hub.address == nil && quits == 0, "the other one has the phone")
    second_.hub.takeOver()
    check(second_.hub.isWaiting, "it waits for the other one")
    // The slow way: this one has the port already when the entry of the other one goes.
    check(await until { Wire(port) != nil } && second_.hub.state == .busy, "the port is free, but the entry was seen before that")
    second_.tailscale.serve = [:]
    check(await until { second_.hub.state == .on } && quits == 1 && !second_.tailscale.serve.isEmpty, "a moment later this one has it, with its entry: \(second_.hub.state)")
    second_.hub.access.newCode()
    let third = Phone(port)
    same(await third.pair(second_.hub.access.codeNow!.text)?.status, 200, "and a phone can be paired here")
    second_.hub.takeOver()
    check(quits == 1, "who has it already asks nobody to quit")
    second_.hub.endAll()
    next.hub.turn(false)
    next.hub.turn(true)
    check(await until { next.hub.state == .on }, "back")
    // Tailscale does not take it.
    next.hub.turn(false)
    next.hub.turn(true)
    check(await until { next.hub.state == .on }, "on")
    next.tailscale.refuses = true
    next.tailscale.serve = [:]
    next.hub.look()
    check(await until { next.hub.state == .way }, "gone")
    check(!(await next.hub.connect(to: NAME)), "refused")
    check(next.hub.state == .way && Wire(port) == nil, "nothing listens then")
    next.hub.endAll()
    await left(port)
}

/// An entry must never stand in Tailscale while somebody else could sit down on Capiz's port, and it goes as soon as it can.
@MainActor func left(_ port: Int) async {
    let world = PhoneWorld(port: port), hub = world.hub, way = world.tailscale
    way.serve = [:]
    hub.turn(false)
    check(await until { hub.access.entries.isEmpty && Wire(port) == nil }, "clean")
    hub.turn(true)
    check(await until { hub.state == .on }, "on")
    // Turned off while Tailscale is off.
    way.state = "Stopped"
    hub.turn(false)
    check(hub.state == .off, "off")
    await seconds(0.2)
    check(!way.serve.isEmpty && hub.isLeftOver && hub.access.entries == [HOME.entry], "it could not be taken away, and Capiz knows")
    check(await closed(port), "nobody is answered, and nobody else gets the port")
    way.state = "Running"
    hub.look()
    check(await until { way.serve.isEmpty && Wire(port) == nil && !hub.isLeftOver }, "it goes later, and then the port is free")
    let asked = way.commands.count
    hub.look()
    await seconds(0.2)
    same(way.commands.count, asked, "after that Tailscale is not asked any more")

    // Capiz quits while Tailscale is off: the next start takes the entry away, although the phone is off.
    hub.turn(true)
    check(await until { hub.state == .on }, "on")
    way.state = "Stopped"
    hub.turn(false)
    hub.endAll()
    check(Wire(port) == nil && hub.access.entries == [HOME.entry], "after quitting it is still written down")
    let next = PhoneWorld(port: port)
    next.tailscale.state = "Stopped"
    next.hub.begin()
    await seconds(0.2)
    check(await closed(port), "the port is taken at once")
    next.tailscale.state = "Running"
    next.hub.look()
    check(await until { next.tailscale.serve.isEmpty && Wire(port) == nil && next.hub.access.entries.isEmpty }, "gone")
    check(!next.access.on && next.hub.state == .off, "and it is still off")

    // Another account of Tailscale: no entry there without a new question, and the one of before is not forgotten.
    next.hub.turn(true)
    check(await until { next.hub.state == .on }, "on")
    let mine = next.tailscale.serve
    (next.tailscale.name, next.tailscale.serve) = ("mac.work-net.ts.net", [:])
    next.hub.look()
    check(await until { next.hub.state == .way }, "it asks again")
    next.hub.turn(false)
    next.hub.turn(true)
    check(await until { next.hub.state == .way }, "also after off and on: \(next.hub.state)")
    check(next.tailscale.serve.isEmpty && next.access.entries == [HOME.entry], "nothing is added there")
    check(await closed(port), "the entry of the first account may come back any time: nobody else gets the port")
    next.hub.turn(false)
    await seconds(0.2)
    check(next.hub.isLeftOver, "off, and it is still known")
    (next.tailscale.name, next.tailscale.serve) = (NAME, mine)
    next.hub.look()
    check(await until { next.tailscale.serve.isEmpty && Wire(port) == nil }, "back in the first account it goes")

    // The Mac gets another name in the same network: that is asked about too, and nobody waits for the old one.
    next.hub.turn(true)
    check(await until { next.hub.state == .on }, "on")
    (next.tailscale.name, next.tailscale.serve) = ("quiet.tail0abc.ts.net", [:])
    next.hub.look()
    check(await until { next.hub.state == .way && Wire(port) == nil } && next.access.entries.isEmpty, "a new name: \(next.access.entries)")
    next.hub.turn(false)
    next.tailscale.name = NAME

    // Off, and another Capiz has the phone: its entry stays.
    check(next.access.mark(HOME), "a mark from before")
    next.tailscale.serve = FakeTailscale.ours
    let another = PhoneServer(door: { _ in nil }) { _, line in line.end() }
    _ = try? another.start(port: UInt16(port))
    next.hub.other = { _ in .init(name: "Capiz") { false } }
    next.hub.look()
    await seconds(0.2)
    check(!next.tailscale.serve.isEmpty, "the entry that another Capiz uses stays")
    another.stop()
    next.hub.other = { _ in nil }
    next.hub.look()
    check(await until { next.tailscale.serve.isEmpty && Wire(port) == nil }, "when that one is gone, it goes")

    // Something else was at the address once, and left a script on a phone.
    next.hub.turn(true)
    check(await until { next.hub.state == .on }, "on")
    for old in next.access.phones { next.access.remove(old.id) }
    next.access.newCode()
    let phone = Phone(port)
    same(await phone.pair(next.access.codeNow!.text)?.status, 200, "a phone")
    for (what, change) in [("a guest", ["Tailscale-User-Login": "guest@example.com"]), ("another address", ["Host": "evil.example.com"])] as [(String, [String: String?])] {
        same(await ask(port, "GET", "/sw.js", nil, ["Service-Worker": "script"].merging(change) { $1 })?.status, 403, "its script, \(what)")
    }
    check(next.access.phones.count == 1 && !next.access.alarm, "they change nothing")
    let bye = await ask(port, "GET", "/api/x.js?1", nil, ["Service-Worker": "script"])
    check(bye?.status == 200 && bye?.headers["content-type"]?.hasPrefix("text/javascript") == true && String(decoding: bye?.body ?? Data(), as: UTF8.self).contains("unregister"), "it gets one that goes: \(bye?.status ?? 0)")
    check(await until { next.access.phones.isEmpty && next.access.alarm }, "no phone may come in any more, and the owner hears of it")
    same(await phone.enter()?.error, "unpaired", "the phone is out")
    next.access.endAlarm()
    check(!next.access.alarm, "read")
    next.hub.endAll()
    check(next.tailscale.serve.isEmpty && next.access.entries.isEmpty, "clean")

    // One member of the network can't drown what else is noted.
    for n in 0..<200 { SecurityLog.note("phone", "number \(n)") }
    SecurityLog.note("navigation", "something else")
    let noted = SecurityLog.snapshot()["recent"] as? [[String: Any]] ?? []
    check(noted.filter { $0["kind"] as? String == "phone" }.count <= 10 && noted.contains { $0["kind"] as? String == "navigation" }, "the log keeps its place for others")
}

/// Photos and files of the phone.
@MainActor private func sending(_ world: PhoneWorld, _ phone: Phone, _ chat: String) async {
    var random = SystemRandomNumberGenerator()
    let big = Data((0..<2_500_000).map { _ in UInt8.random(in: 0...255, using: &random) }), small = Data("Hello".utf8), most = PhoneParcels.Limit.piece
    let id = { (letter: String) in String(repeating: letter, count: 24) }
    func names(_ reply: Reply?, _ key: String) -> [String] { ((reply?.json["ok"] as? [String: Any])?[key] as? [[String: Any]] ?? []).map { $0["name"] as? String ?? "?" } }
    func codes(_ reply: Reply?) -> [String] { ((reply?.json["ok"] as? [String: Any])?["refused"] as? [[String: Any]] ?? []).map { $0["code"] as? String ?? "?" } }
    same(names(await phone.piece(small, 0, 5, name: "a.txt", chat: chat, id: id("a")), "files"), ["a.txt"], "a small file in one piece")
    same(world.reader.fromPhone["a.txt"], small, "its bytes")
    check(world.store.files(chat).contains { $0.name == "a.txt" }, "it is in the chat")

    for (from, to) in [(0, most), (0, most), (most, 2 * most)] { same(await phone.piece(big, from, to, name: "photo.jpg", chat: chat, id: id("b"))?.json["ok"] as? [String: Int], ["at": to], "a piece, \(from)") }
    same(names(await phone.piece(big, 2 * most, big.count, name: "photo.jpg", chat: chat, id: id("b")), "files"), ["photo.jpg"], "the last one")
    same(world.reader.fromPhone["photo.jpg"], big, "whole, and nothing twice")
    let count = world.store.files(chat).count
    same(names(await phone.piece(big, 2 * most, big.count, name: "photo.jpg", chat: chat, id: id("b")), "files"), ["photo.jpg"], "the answer was lost: the same again")
    same(world.store.files(chat).count, count, "but not a second file")
    // While Capiz still looks at it, the phone asks again.
    var free = false
    world.reader.beforeTake = { while !free { await seconds(0.005) } }
    async let first = phone.piece(small, 0, 5, name: "slow.txt", chat: chat, id: id("c"))
    await seconds(0.1)
    async let second = phone.piece(small, 0, 5, name: "slow.txt", chat: chat, id: id("c"))
    await seconds(0.1)
    free = true
    same(names(await first, "files") + names(await second, "files"), ["slow.txt", "slow.txt"], "both hear the same")
    same(world.store.files(chat).count, count + 1, "and it is one file")
    world.reader.beforeTake = {}

    // An empty temporary chat stays while a photo is on its way to it.
    let passing = (await phone.call("chat.new", ["temporary": true])?.json["ok"] as? [String: Any])?["id"] as? String ?? "?"
    same(await phone.call("chat.open", ["chat": passing])?.status, 200, "open")
    same(await phone.piece(big, 0, most, name: "photo.jpg", chat: passing, id: id("p"))?.json["ok"] as? [String: Int], ["at": most], "the first piece")
    same(await phone.call("chat.open", ["chat": chat])?.status, 200, "another chat is opened")
    check(world.store.chat(passing) != nil, "it is still there")
    same(await phone.piece(big, most, 2 * most, name: "photo.jpg", chat: passing, id: id("p"))?.json["ok"] as? [String: Int], ["at": 2 * most], "the next one")
    same(names(await phone.piece(big, 2 * most, big.count, name: "photo.jpg", chat: passing, id: id("p")), "files"), ["photo.jpg"], "and the file")
    check(((await phone.call("chat.delete", ["chat": passing]))?.json["ok"] as? [String: Any])?["removed"] as? Bool == true, "erased")

    same(await phone.piece(big, most, 2 * most, name: "photo.jpg", chat: chat, id: id("d"))?.error, "restart", "the beginning is missing")
    same(await phone.piece(small, 0, 5, name: "a.txt", chat: "c-none", id: id("e"))?.error, "gone", "no such chat")
    for (name, code) in [("server.key", "file_secret"), (".env", "file_secret"), ("id_rsa.txt", "file_secret"), ("table.xlsx", "file_type"), ("slides.pptx", "file_type"), ("run.command", "file_type"), ("Capiz.app", "file_type"), ("a", "file_type")] {
        let no = await phone.piece(big, 0, 10, name: name, chat: chat, id: id("f") + name.filter(\.isLetter))
        same(codes(no), [code], "refused with the first piece: \(name)"); same(world.reader.fromPhone[name], nil, "and it never gets further: \(name)")
    }
    same(codes(await phone.piece(small, 0, 5, name: "a.jpg", chat: chat, id: id("g"), more: ["size": ChatLimit.pictureBytes + 1])), ["file_big"], "a picture that is too large")
    for (what, more) in [("too large", ["size": ChatLimit.fileBytes + 1]), ("a way up", ["name": "../../a.txt"]), ("a key more", ["path": "/etc/passwd"]), ("behind the end", ["at": 1])] as [(String, [String: Any])] {
        same(await phone.piece(small, 0, 5, name: "a.txt", chat: chat, id: id("h"), more: more)?.status, 400, "not a piece: \(what)")
    }
    same(await phone.piece(small, 0, 5, name: "a.txt", chat: chat, id: id("i"), ["X-Capiz-Page": "other"])?.error, "page_gone", "without an open line")
    for (what, change) in [("another page", ["Origin": "https://evil.example.com"]), ("a guest", ["Tailscale-User-Login": "guest@example.com"]), ("from the internet", ["Tailscale-Funnel-Request": "?1"]), ("without our sign", ["X-Capiz": nil])] as [(String, [String: String?])] {
        same(await phone.piece(small, 0, 5, name: "a.txt", chat: chat, id: id("j"), change)?.status, 403, "a file, \(what)")
    }
    same(world.store.files(chat).count, count + 1, "nothing more is in the chat")
    var many = 0
    for n in 0..<34 where await phone.piece(small, 0, 1, name: "a.txt", chat: chat, id: id("k") + String(n))?.error == "too_many" { many += 1 }
    check(many > 0, "not without end: \(many)")
}

/// Many, slow and endless ones.
@MainActor func limits() async {
    let port = freePort(), world = PhoneWorld(port: port, moves: true), hub = world.hub
    for phone in world.access.phones { world.access.remove(phone.id) }
    world.access.agree(HOME)
    hub.turn(true)
    hub.look()
    check(await until { hub.state == .on }, "on")
    let phone = Phone(port)
    hub.access.newCode()
    same(await phone.pair(hub.access.codeNow!.text)?.status, 200, "paired")
    same(await phone.enter()?.status, 200, "a pass")
    var lines: [Phone] = []
    for _ in 0..<5 { let next = Phone(port); (next.id, next.pass) = (phone.id, phone.pass); if await next.listen() { lines.append(next) } }
    same(lines.count, 5, "five lines")
    await seconds(0.1)
    same(await lines[0].call("chat.hello")?.error, "page_gone", "the first one is over")
    for kept in lines[2...] { same(await kept.call("chat.hello")?.status, 200, "the last three stay") }
    let line = lines[4]
    let chat = (await line.call("chat.new")?.json["ok"] as? [String: Any])?["id"] as? String ?? "?"
    var codes: [String: Int] = [:]
    for _ in 0..<24 { codes[await line.call("chat.stop", ["chat": chat])?.error ?? "", default: 0] += 1 }
    same(codes["too_many"], nil, "a few commands")
    codes = [:]
    for _ in 0..<24 { codes[await line.call("chat.again", ["chat": chat, "message": "m-1", "how": "same"])?.error ?? "", default: 0] += 1 }
    same(codes["too_many"], 4, "answers, too many at once: \(codes)")
    world.forward(10)
    check(await line.call("chat.again", ["chat": chat, "message": "m-1", "how": "same"])?.error != "too_many", "after a while again")
    // A file that stops in the middle, long after its first piece: what is there of it goes.
    var waiting: [() -> Void] = []
    hub.later = { _, block in waiting.append(block) }
    let data = Data(count: 300), name = String(repeating: "q", count: 24)
    same(await line.piece(data, 0, 100, name: "a.txt", chat: chat, id: name)?.json["ok"] as? [String: Int], ["at": 100], "the first piece")
    world.forward(60)
    same(await line.piece(data, 100, 200, name: "a.txt", chat: chat, id: name)?.json["ok"] as? [String: Int], ["at": 200], "the second one a minute later")
    world.forward(PhoneParcels.Limit.seconds + 1)
    same(waiting.count, 2, "Capiz looks after each of them")
    waiting.last?()
    same(await line.piece(data, 200, 300, name: "a.txt", chat: chat, id: name)?.error, "restart", "nothing is left of it")
    // Guessing a code: slowed down for everybody, and the code is gone after five.
    var tries: [String: Int] = [:]
    for _ in 0..<14 { tries[await Phone(port).pair("AAAA-AAAA")?.error ?? "", default: 0] += 1 }
    check(tries["too_many", default: 0] >= 4, "guessing is slow: \(tries)")

    // Connections that say nothing: the oldest ones make way, and the owner always gets through.
    let still = { (wires: [Wire]) in wires.filter { wire in var byte = UInt8(0); return recv(wire.socket, &byte, 1, MSG_DONTWAIT | MSG_PEEK) == -1 && errno == EAGAIN }.count }
    var silent = (0..<140).compactMap { _ in Wire(port) }
    same(await ask(port, "GET", "/")?.status, 302, "it answers beside 140 silent ones")
    let alive = still(silent)
    check(alive <= PhoneServer.waiting && alive > 10, "so many at once: \(alive)")
    // Somebody else of the network sends half a request, over and over: he hears no at once and keeps no place.
    let half = { (who: String) in Data((["POST /api/call HTTP/1.1"] + good_.merging(["Tailscale-User-Login": who, "Content-Length": "100"]) { $1 }.map { "\($0): \($1)" } + ["", "{"]).joined(separator: "\r\n").utf8) }
    let guests = (0..<110).compactMap { _ in Wire(port) }
    for guest in guests { guest.write(half("guest@example.com")) }
    same(await ask(port, "GET", "/")?.status, 302, "it answers beside 110 halves of a guest")
    check(await until { still(guests) == 0 }, "and none of them is kept")
    let no = await withCheckedContinuation { done in DispatchQueue.global().async { let one = Wire(port); one?.write(half("guest@example.com")); done.resume(returning: one.flatMap { Wire.reply($0.all()) }) } }
    same(no?.status, 403, "no, before the rest was there")
    // Nobody keeps a place for long: 5 seconds without a word, 15 with half a request of the owner.
    silent = [Wire(port)!, Wire(port)!]
    silent[1].write(half(ME))
    let since = Date()
    await seconds(4)
    same(still(silent), 2, "both are still there")
    check(await until(3) { still(Array(silent.prefix(1))) == 0 }, "the silent one goes: \(Date().timeIntervalSince(since))")
    same(still(Array(silent.suffix(1))), 1, "half a request has a little longer")
    await seconds(max(0, 14 + since.timeIntervalSinceNow))
    check(await until(3) { still(silent) == 0 }, "and goes too: \(Date().timeIntervalSince(since))")
    hub.endAll()
}

private func addresses() -> [String] {
    var first: UnsafeMutablePointer<ifaddrs>?, out: [String] = []
    guard getifaddrs(&first) == 0 else { return [] }
    defer { freeifaddrs(first) }
    for entry in sequence(first: first!, next: { $0.pointee.ifa_next }) where entry.pointee.ifa_addr?.pointee.sa_family == sa_family_t(AF_INET) {
        var name = [CChar](repeating: 0, count: 64)
        if getnameinfo(entry.pointee.ifa_addr, socklen_t(MemoryLayout<sockaddr_in>.size), &name, 64, nil, 0, NI_NUMERICHOST) == 0 { out.append(String(cString: name)) }
    }
    return out
}
private func reaches(_ address: String, _ port: Int) -> Bool {
    let socket = Darwin.socket(AF_INET, SOCK_STREAM, 0)
    defer { close(socket) }
    var to = sockaddr_in()
    (to.sin_family, to.sin_port, to.sin_addr.s_addr) = (sa_family_t(AF_INET), UInt16(port).bigEndian, inet_addr(address))
    // Some addresses of this Mac never answer: half a second is enough for one that does.
    _ = fcntl(socket, F_SETFL, O_NONBLOCK)
    let at_once = withUnsafePointer(to: &to) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(socket, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } } == 0
    var look = pollfd(fd: socket, events: Int16(POLLOUT), revents: 0), code: Int32 = 0, size = socklen_t(4)
    return at_once || (poll(&look, 1, 500) == 1 && getsockopt(socket, SOL_SOCKET, SO_ERROR, &code, &size) == 0 && code == 0)
}
