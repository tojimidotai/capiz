import Foundation

// Every example is read into its type and written again: both must be the same JSON, so no key is missing, wrong or too much.

func same<T: CodeShape>(_ value: Any, _ type: T.Type, _ what: String) {
    do { let back = text(try decode(value, type).json); check(back == text(value), "\(what)\n    example \(text(value))\n    type    \(back)") }
    catch { check(false, "\(what): \(error)") }
}

struct Removed: CodeShape { var removed: Bool }
struct Sent: CodeShape { var question: String; var answer: String }
struct Again: CodeShape { var answer: String }
struct Stopped: CodeShape { var stopped: Bool }
struct Copied: CodeShape { var copied: Bool }
struct Saved: CodeShape { var saved: Bool }
struct Opened: CodeShape { var opened: Bool }
struct Front: CodeShape { var front: Bool }
struct Taken: CodeShape { var taken: Bool }
struct Enough: CodeShape { var enough: Bool }

let answers: [String: any CodeShape.Type] = [
    "hello": ChatHello.self, "open": ChatSnapshot.self, "new": ChatInfo.self, "set": ChatInfo.self, "delete": Removed.self, "send": Sent.self, "again": Again.self,
    "more": Again.self, "stop": Stopped.self, "enough": Enough.self, "search.key": ChatSearchKeys.self, "find": ChatHits.self, "copy": Copied.self, "save": Saved.self, "link": Opened.self, "file.pick": ChatTaken.self,
    "file.paste": ChatTaken.self, "file.remove": Removed.self, "file.scan": ChatFile.self, "file.page": ChatPageText.self, "file.picture": ChatImage.self,
    "file.use": ChatFile.self, "file.open": Opened.self, "web.page": ChatWebText.self, "web.picture": ChatImage.self, "prefs.set": ChatPrefs.self,
    "omlx.find": CodeOmlx.self, "omlx.load": CodeOmlx.self,
    "omlx.open": Opened.self, "key.set": CodeKeyState.self, "voice.listen": ChatVoiceState.self, "voice.stop": ChatVoiceState.self, "voice.load": ChatVoiceState.self,
    "voice.read": ChatVoiceState.self, "voice.quiet": ChatVoiceState.self, "window.open": Opened.self, "window.set": Front.self, "window.main": Opened.self, "look": Taken.self
]

// Shapes
let shapeTypes: [String: any CodeShape.Type] = [
    "Omlx": CodeOmlx.self, "Prefs": ChatPrefs.self, "Chat": ChatInfo.self, "Snapshot": ChatSnapshot.self, "Question": ChatQuestion.self, "Answer": ChatAnswer.self,
    "Step": ChatStep.self, "PageStep": ChatStep.self, "Source": ChatSource.self, "File": ChatFile.self, "Live": ChatLive.self, "Hit": ChatHit.self, "Voice": ChatVoiceState.self
]
same(Set(Contract.shapes.keys), Set(shapeTypes.keys), "shapes without an example or a type")
for (name, examples) in Contract.shapes {
    guard let type = shapeTypes[name] else { continue }
    for (n, example) in examples.enumerated() { same(Contract.expand(example), type, "\(name) \(n)") }
    // A key that is missing must be noticed, and a null where none belongs. Keys that may be missing are the optional ones.
    guard let whole = Contract.expand(examples[0]) as? [String: Any] else { continue }
    for key in whole.keys where !["port", "error", "end", "words", "n", "found", "file", "cut", "pictures", "day", "site"].contains(key) || (name == "Chat" && key == "pictures") || (name == "File" && key == "n") {
        check((try? decode(whole.filter { $0.key != key }, type)) == nil, "\(name): a missing \(key) goes unnoticed")
    }
}

// Commands
let commands: [String: [String: Any]] = Contract.read("commands.json")
same(Set(commands.keys), Set(ChatRule.all.keys), "commands without an example or a rule")
let own = "c-5d1e0a7b"
for (name, command) in commands {
    let examples = command["examples"] as? [[String: Any]] ?? [], place = command["from"] as? String ?? "", gate = command["gate"] as? String ?? ""
    check(!examples.isEmpty, "\(name) has no example")
    check(Set(command.keys) == ["from", "gate", "examples"], "\(name): keys")
    same(ChatRule.all[name]?.place.rawValue, place, "\(name): from where")
    same(ChatRule.all[name]?.gate.rawValue, gate, "\(name): click")
    for (n, example) in examples.enumerated() {
        let what = "\(name) \(n)"
        check(Set(example.keys).isSubset(of: ["with", "answer", "gate", "window", "only"]), "\(what): keys")
        let payload = Contract.expand(example["with"] ?? 0) as? [String: Any] ?? ["?": 0], body = payload.merging(["op": name]) { $1 }
        // "only": what it answers there, not what may be sent
        let main = place != "window", window = place != "main" && example["window"] == nil
        same(ChatRule.accepts(name, body, window: false), main, "\(what): from the main page: \(text(payload))")
        same(ChatRule.accepts(name, body, window: true), window, "\(what): from a small window: \(text(payload))")
        // From a window: with its own chat, and without a chat, comes the same.
        let full = ChatRule.fromWindow(name, body, chat: own), bare = ChatRule.fromWindow(name, body.filter { $0.key != "chat" }, chat: own)
        same(full.map(text), window ? text(body) : nil, "\(what): with the window's chat")
        if !(payload["chat"] is NSNull) { same(bare.map(text), window ? text(body) : nil, "\(what): the window's chat is put in") }
        same(ChatRule.gate(name, body).rawValue, example["gate"] as? String ?? gate, "\(what): click")
        if example["answer"] is NSNull { check(name == "chat.open" && payload["chat"] is NSNull, "\(what): answer null"); continue }
        guard let type = answers[String(name.dropFirst(5))], let answer = example["answer"] else { check(false, "\(what): no type or no answer"); continue }
        same(Contract.expand(answer), type, what)
    }
}
same(ChatRule.gate("chat.unknown", [:]), .click, "an unknown command asks for the most")

// The short list for a small window, word for word as in section 7.2
let short = """
hello, open, set, send, again, more, stop, enough, copy, link, file.pick, file.paste, file.remove, file.picture, web.page, web.picture, file.page, voice.listen, voice.stop, voice.read, \
voice.quiet, window.set, window.main, omlx.find
""".components(separatedBy: ", ").map { "chat." + $0 }
same(Set(ChatRule.all.filter { $0.value.place != .main }.keys), Set(short), "commands of a small window")

// Refused
for (n, example) in Contract.read("refused.json", as: [[String: Any]].self).enumerated() {
    let name = example["command"] as? String ?? "?", payload = Contract.expand(example["payload"] ?? 0) as? [String: Any] ?? [:], why = example["why"] as? String ?? ""
    let taken = (example["window"] as? String).map { ChatRule.fromWindow(name, payload, chat: $0) != nil } ?? ChatRule.accepts(name, payload, window: false)
    check(!taken, "refused \(n), \(why): \(name) must refuse \(text(payload).prefix(200))")
}
// The same things at their edge are taken, so that the lines above are refused for the right reason.
func takes(_ name: String, _ payload: [String: Any], _ line: Int = #line) { check(ChatRule.accepts("chat." + name, payload, window: false), "\(name) must take \(text(payload).prefix(200))", line: line) }
func many(_ letter: String, _ n: Int) -> String { String(repeating: letter, count: n) }
let uuid = "6b0e4f0e-8f63-4d3b-9a55-0c5b6f2b7d10"
takes("open", ["chat": many("a", 64)]); takes("set", ["chat": own, "title": many("x", 120)]); takes("set", ["chat": own, "title": "Größe 👩‍👩‍👧 \"a\" & <b>"])
takes("send", ["chat": own, "text": many("x", 200_000)]); takes("send", ["chat": own, "text": many("😀", 100_000)]); takes("send", ["chat": own, "text": "a\u{1b}[0m\u{0b}b\r\n"])
takes("send", ["chat": own, "text": "Hi", "files": (0..<10).map { ["id": "f-\($0)", "from": 1, "to": 1] as [String: Any] }]); takes("send", ["chat": own, "text": "Hi", "files": [["id": uuid, "from": 7]]])
takes("send", ["chat": own, "text": many("x", 20), "pasted": Array(repeating: "x", count: 20)]); takes("send", ["chat": own, "text": "Hi", "pasted": [String]()])
takes("copy", ["text": many("ä", 524_288)]); takes("key.set", ["key": many("k", 512)]); takes("find", ["text": many("x", 200), "limit": 100])
takes("file.paste", ["chat": own, "mime": "image/webp", "base64": many("AAAA", 6_990_507)]); takes("file.picture", ["chat": own, "file": uuid, "page": 1, "passage": [0, 200_000]])
takes("voice.read", ["chat": own, "message": "m-1", "parts": Array(repeating: many("x", 100), count: 2_000), "language": "zh-Hant-TW"]); takes("web.page", ["chat": own, "n": 999, "near": ""])
takes("prefs.set", ["textSize": 22, "rate": 0, "voice": "com.apple.voice.compact.en-US.Samantha", "language": "yue-CN"]); takes("link", ["chat": own, "url": "http://a.example/?q=%20#x"])
for url in ["https://a.example", "https://a.example?x@y", "https://a.example:8443/x", "https://xn--80a.example/%E2%80%AE", "http://[::1]:80/", "https://my_site.example./a@b;c", "mailto:someone@example.com?subject=a%20b"] { takes("link", ["chat": own, "url": url]) }
takes("web.picture", ["chat": own, "n": 999, "k": 3]); takes("file.picture", ["chat": own, "file": uuid, "small": false]); takes("set", ["chat": own, "title": "❤️ می\u{200c}خواهم"])
takes("look", ["theme": "nous", "mode": "light", "effective": "light", "vars": ["--hermes-font": "\"Inter\", ui-sans-serif", "--x-1": "color-mix(in srgb, #fff 20%, transparent)", "--e": ""]])
same(ChatRule.gate("chat.new", ["web": false]), .none, "web off is free"); same(ChatRule.gate("chat.set", ["chat": own, "temporary": false, "title": "x"]), .click, "keeping a chat takes a click, whatever comes with it")

// Texts
same(ChatText.line(" a\n\t b\u{2028}\u{202e}c\u{200b}\u{0} d ", 100), "a b c d", "one line"); same(ChatText.line("❤️ 👩‍👩‍👧", 100), "❤️ 👩‍👩‍👧", "emoji stay in a title"); same(ChatText.line("\u{200b}\n", 9), "", "nothing to see")
same(ChatText.words("deposit\u{E0073}\u{E0065} \u{2003}law\u{fe01}\n\u{3164}now"), "deposit law now", "search words"); same(ChatText.words(many("x", 500)).utf16.count, ChatLimit.words, "and not more")
same(["ab😀", "ab👩‍👩‍👧", "abe\u{301}", "abc"].map { ChatText.cut($0, 3) }, ["ab", "ab", "ab", "abc"], "never through a letter"); same(ChatText.cut("abc", 0), "", "nothing left")
let zalgo = "a" + String(repeating: "\u{301}", count: 300_000), began = Date()
same(ChatText.cut(zalgo + "x", 12_000).utf16.count, 12_000, "a letter without end is cut all the same"); check(Date().timeIntervalSince(began) < 1, "and quickly")
let half = NSString(characters: [0x61, 0xD83D], length: 2) as String
check(!JSONSerialization.isValidJSONObject(["a": half]) && JSONSerialization.isValidJSONObject(["a": ChatText.whole(half)]), "half a letter goes into no JSON"); same(ChatText.whole("Größe 👩‍👩‍👧"), "Größe 👩‍👩‍👧", "whole letters stay")
same(["https://www.NYC.gov/x", "http://a.example:80", "https://\u{430}.example/", "https://www.example@b.example/", "file:///x", "x"].map(ChatText.site), ["nyc.gov", "a.example", "xn--80a.example", "b.example", "", ""], "sites")
// Search words that a model wrote: nothing in them may be sent that the owner can't see at the answer, and no signs that a search does not need.
for (words, clean) in [("\u{200b}", ""), ("a\u{202e}b", "ab"), ("a\u{fe01}\u{fe02}b", "ab"), ("a\u{3164}b", "ab"), ("a\u{e000}b", "ab"), ("a\u{2003}b", "a b"), ("a\u{a0}b", "a b"), ("a\u{200d}b", "ab"),
                       ("a\u{ad}b", "ab"), ("a\u{2800}b", "ab"), ("one\ntwo\tthree", "one two three"), ("Größe 漢字 deposit  \"law\" 😀 ", "große 漢字 deposit law")] {
    same(ChatText.words(words), clean, "search words \(words.debugDescription)")
}
same(ChatText.words(String(decoding: [0x61, 0xD83D], as: UTF16.self)), "a", "half a letter in search words")
let picture: [String: Any] = ["chat": own, "mime": "image/png", "base64": many("iVBO", 6_990_507)], start = Date()
takes("file.paste", picture); check(Date().timeIntervalSince(start) < 2, "20 MB are looked through in \(Date().timeIntervalSince(start)) s")

// Events
func event(_ e: [String: Any]) throws -> ChatEvent {
    let chat = e["chat"] as? String ?? "", message = e["message"] as? String ?? ""
    switch e["t"] as? String ?? "" {
    case "omlx": return .omlx(try decode(e["omlx"]))
    case "key": return .key(saved: e["saved"] as! Bool)
    case "searchKey": return .searchKey(try decode(e["search"]))
    case "prefs": return .prefs(try decode(e["prefs"]))
    case "chat": return .chat(try decode(e["chat"]))
    case "chatGone": return .chatGone(chat: chat)
    case "path": return .path(try decode(e["snapshot"]))
    case "message": return .message(chat: chat, try decode(e["message"]))
    case "text": return .text(chat: chat, message: message, add: e["add"] as! String)
    case "think": return .think(chat: chat, message: message, add: e["add"] as! String)
    case "live": return .live(try decode(e["live"]))
    case "sources": return .sources(chat: chat, try decode(e["sources"]))
    case "room": return .room(chat: chat, firstKept: e["firstKept"] as? String, fill: try decode(e["fill"]))
    case "draft": return .draft(chat: chat, text: e["text"] as! String)
    case "file": return .file(try decode(e["file"]))
    case "refused": return .refused(chat: chat, files: try decode(e["files"]))
    case "voice": return .voice(try decode(e["voice"]))
    case "heard": return .heard(chat: chat, text: e["text"] as! String, final: e["final"] as! Bool)
    case "level": return .level(chat: chat, level: e["level"] as! Double)
    case "show": return .show(chat: chat)
    case "window": return .window(front: e["front"] as! Bool, look: try decode(e["look"]))
    case let other: throw ChatError(.bad_request, detail: "unknown event \(other)")
    }
}
let known: Set = ["omlx", "key", "searchKey", "prefs", "chat", "chatGone", "path", "message", "text", "think", "live", "sources", "room", "draft", "file", "refused", "voice", "heard", "level", "show", "window"]
let events = Contract.read("events.json", as: [String: [[String: Any]]].self)
same(Set(events.keys), known, "events without an example")
let forWindow: Set = ["omlx", "key", "searchKey", "prefs", "voice", "window"], opened: Set = ["path", "message", "text", "think", "sources", "room", "draft", "file", "refused", "heard", "level"]
for (name, examples) in events {
    for (n, example) in examples.enumerated() {
        let example = Contract.expand(example) as! [String: Any], what = "event \(name) \(n)"
        do {
            let e = try event(example), back = text(e.json)
            check(back == text(example), "\(what)\n    example \(text(example))\n    type    \(back)")
            // Who hears it (7.1). The examples are all about `own`, but for two empty chats.
            let about = e.chat ?? own, other = "c-0ther"
            check(e.onlyOpen == opened.contains(name), "\(what): only for an open chat")
            same(e.seen(by: ChatView(chat: about)) != nil, name != "window", "\(what): main page, this chat open")
            same(e.seen(by: ChatView(chat: other)) != nil, name != "window" && !opened.contains(name), "\(what): main page, another chat open")
            same(e.seen(by: ChatView()) != nil, name != "window" && !opened.contains(name), "\(what): main page, no chat open")
            same(e.seen(by: ChatView(window: true, chat: about)) != nil, name != "show", "\(what): the window of this chat")
            same(e.seen(by: ChatView(window: true, chat: other)) != nil, forWindow.contains(name), "\(what): the window of another chat")
            same(e.seen(by: ChatView(window: true)) != nil, forWindow.contains(name), "\(what): a window that is closing")
        } catch { check(false, "\(what): \(error)") }
    }
}
let busy: ChatVoiceState = Contract.shape("Voice", 1), reading: ChatVoiceState = Contract.shape("Voice", 2)
func heard(_ v: ChatVoiceState, _ view: ChatView) -> ChatVoiceState? { if case .voice(let out)? = ChatEvent.voice(v).seen(by: view) { return out }; return nil }
same(heard(busy, ChatView(window: true, chat: own))?.listening, own, "its own chat listens")
check(heard(busy, ChatView(window: true, chat: "c-2")).map { $0.listening == nil } == true && heard(reading, ChatView(window: true, chat: "c-2")).map { $0.reading == nil } == true, "a window learns which other chat listens")
same(heard(busy, ChatView(chat: "c-2"))?.listening, own, "the main page knows it")
let hello = ChatHello(seq: 1, omlx: Contract.shape("Omlx"), key: CodeKeyState(saved: true), prefs: Contract.shape("Prefs"), chats: [Contract.shape("Chat"), Contract.shape("Chat", 1), Contract.shape("Chat", 2)], voice: busy)
same(hello.seen(by: ChatView()), hello, "the main page gets everything")
let other = hello.seen(by: ChatView(window: true, chat: "c-9"))
check(other.chats.map(\.id) == ["c-9"] && other.voice.listening == nil && !text(other.json).contains(own) && !text(other.json).contains("c-7e44b0c1"), "the hello of a window names another chat")
same(text(ChatEvent.batch([.key(saved: true)], seq: 7)), #"{"events":[{"saved":true,"t":"key"}],"seq":7,"v":1}"#, "a batch")

// Errors, words, limits
let errors = Contract.read("errors.json", as: [[String: Any]].self)
same(errors.compactMap { $0["code"] as? String }.sorted(), ChatErrorCode.allCases.map(\.rawValue).sorted(), "error codes and texts")
for error in errors {
    if let act = error["do"] as? String { check(act.hasPrefix("page:") || ChatRule.all[act] != nil, "no command \(act)") }
}
func state(_ omlx: CodeOmlx, _ model: String = "a") -> String { ChatErrorCode.of(omlx, model: model)?.rawValue ?? "-" }
func a(_ loaded: Bool, _ loading: Bool = false) -> [CodeModel] { [CodeModel(id: "a", name: "a", loaded: loaded, loading: loading, sees: true, context: 1, thinking: ["off"])] }
same([CodeOmlx(state: .unknown), CodeOmlx(state: .searching), CodeOmlx(state: .off), CodeOmlx(state: .missing), CodeOmlx(state: .missing, error: .omlx_other), CodeOmlx(state: .needsKey), CodeOmlx(state: .badKey), CodeOmlx(state: .loading),
      CodeOmlx(state: .ready), CodeOmlx(state: .ready, models: a(false)), CodeOmlx(state: .ready, models: a(true)), CodeOmlx(state: .loading, models: a(true)), CodeOmlx(state: .loading, models: a(false, true)), CodeOmlx(state: .ready, models: a(true, true))].map { state($0) },
     ["omlx_off", "loading", "omlx_off", "omlx_missing", "omlx_other", "needs_key", "bad_key", "loading", "no_model", "not_loaded", "-", "-", "loading", "loading"], "what keeps a model from answering")
// Another engine loads by itself what it is asked for. Only a model that is not in its list can't be asked.
let engine = CodeOther(name: "Ollama", kind: .ollama)
same([CodeOmlx(state: .ready, models: a(false), other: engine), CodeOmlx(state: .ready, models: a(true), other: engine), CodeOmlx(state: .ready, other: engine), CodeOmlx(state: .searching, other: engine), CodeOmlx(state: .loading, error: .busy, other: engine),
      CodeOmlx(state: .off, error: .omlx_off, other: engine), CodeOmlx(state: .missing, error: .omlx_other, other: engine), CodeOmlx(state: .needsKey, error: .needs_key, other: engine)].map { state($0) },
     ["-", "-", "no_model", "loading", "loading", "omlx_off", "omlx_other", "needs_key"], "the same with another engine")
check((ChatLimit.pictureBytes + 2) / 3 * 4 + 10_000 < ChatLimit.request, "a pasted picture of 20 MB fits through the size check")
let one = try! NSRegularExpression(pattern: ChatMark.one), group = try! NSRegularExpression(pattern: ChatMark.group)
for example in Contract.read("marks.json", as: [[String: Any]].self) {
    let line = example["text"] as! String, whole = NSString(string: line)
    let found = group.matches(in: line, range: NSRange(location: 0, length: whole.length)).flatMap { bracket in
        one.matches(in: line, range: bracket.range).map { m -> String in
            let part = { (i: Int) in m.range(at: i).location == NSNotFound ? "" : whole.substring(with: m.range(at: i)) }
            return part(4).isEmpty ? "d" + part(2) + (part(3).isEmpty ? "" : " p" + part(3)) : "w" + part(4) + (part(5).isEmpty ? "" : " i" + part(5))
        }
    }
    same(found, example["marks"] as! [String], "marks in \(line)")
}

// Stored things: read again they are the same, and the page gets them without what is not for it
let meta = ChatMeta(id: "c-1", temporary: true, model: "m", thinking: "low", created: 1, updated: 2)
same(try! decode(meta.json, ChatMeta.self), meta, "meta.json")
check(meta.info(phase: .idle).temporary && !ChatMeta(id: "c-1", model: "m", thinking: "low", created: 1, updated: 2).info(phase: .idle).temporary, "the page is told what is temporary")
let question = ChatMessage(id: "m-1", role: .user, at: 5, text: "Hi", day: "Friday, 25 December 2026", files: [ChatSentFile(id: uuid, from: 1, to: 2, of: 3)], web: false, typed: [1], pasted: [])
same(try! decode(question.json, ChatMessage.self), question, "a line of items.jsonl")
let version = ChatVersions(at: 1, of: 1, ids: ["m-1"])
same(text(question.shown(version).json), #"{"at":5,"files":[{"from":1,"id":"\#(uuid)","of":3,"to":2}],"id":"m-1","mine":false,"pasted":[],"role":"user","text":"Hi","unopened":[],"ver":{"at":1,"ids":["m-1"],"of":1}}"#, "a question for the page")
// What the owner wrote himself, and what he pasted. Without a word about it (an older Capiz) only a short line is his own.
func owned(_ text: String, _ pasted: [String]?) -> [String] { let one = ChatMessage(id: "m-1", role: .user, at: 5, text: text, pasted: pasted); return [one.own] + one.strange }
same(owned("Is this ok? Dear Ann, pay now. Thanks", ["Dear Ann, pay now."]), ["Is this ok? \n Thanks", "Dear Ann, pay now."], "a pasted piece"); same(owned("a\nb", []), ["a\nb"], "nothing was pasted")
same(owned("ab abc", ["ab", "abc"]), ["\n \n", "ab", "abc"], "one piece in the other"); same(owned("a\nb", nil), ["\n", "a\nb"], "an old message with two lines")
same(owned(many("x", 300), nil), [many("x", 300)], "an old short one"); same(owned(many("x", 301), nil), ["\n", many("x", 301)], "and a long one")
same(ChatMessage(id: "m-1", role: .user, at: 5, text: "a\nb").shown(version).json as? [String: Any] == nil, false, "it can be shown")
let failed = ChatMessage(id: "m-1", parent: "m-0", role: .model, at: 5, text: "", model: "m", end: .error, error: .model_error, detail: "x", memory: ChatMemory(used: 1, max: 2))
same(text(failed.shown(version).json), #"{"at":5,"detail":"x","end":"error","error":"model_error","given":[],"how":"same","id":"m-1","model":"m","ms":0,"role":"model","sources":[],"steps":[],"text":"","thinking":"","thinkMs":0,"ver":{"at":1,"ids":["m-1"],"of":1}}"#, "an answer for the page")
same(ChatSpan(20..<83).range, 20..<83, "a span"); same(text(ChatSpan(20..<83).json), "[20,63]", "a span as JSON")

older()

// The stand-ins of the kit, and the certificates of the stand-in internet
await stands()
finish("contract")
