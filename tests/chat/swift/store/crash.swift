import Foundation

/// The state on the disk after every single step, made by hand: Capiz ended between two of them.
@MainActor func crashTests() async {
    // At every byte of the last line.
    let data = newData(), store = open(data), chat = store.new()
    store.ask(chat, "first"); store.reply(chat, "one")
    let items = store.place(chat, "items.jsonl"), meta = store.place(chat, "meta.json"), search = store.place(chat, "search.txt")
    let early = (bytes(items), bytes(meta), bytes(search))
    store.ask(chat, "second, with an ö and \"quotes\"")
    let late = bytes(items)
    var wrong = 0
    for size in early.0.count...late.count {
        try! late.prefix(size).write(to: items); try! early.1.write(to: meta); try! early.2.write(to: search)
        let next = open(data), whole = size >= late.count - 1       // only the line break is missing
        let texts = whole ? ["first", "one", "second, with an ö and \"quotes\""] : ["first", "one"]
        if next.texts(chat) != texts { wrong += 1 }
        next.reply(chat, "after")
        if next.texts(chat) != texts + ["after"] || open(data).texts(chat) != texts + ["after"] { wrong += 1 }
        if await next.find("after", limit: 5)?.hits.count != 1 { wrong += 1 }
        if await next.find("second", limit: 5)?.hits.count != (whole ? 1 : 0) { wrong += 1 }
    }
    same(wrong, 0, "a line that was cut at any byte")

    // The first question was stored, the meta still says that the chat is empty.
    for window in [false, true] {
        let data = newData(), store = open(data), chat = store.new(window: window), meta = store.place(chat, "meta.json"), old = bytes(meta)
        store.ask(chat, "the  first\nquestion", at: 77)
        try! old.write(to: meta)
        let next = open(data)
        check(next.texts(chat) == ["the  first\nquestion"] && next.chat(chat)?.empty == false && next.chat(chat)?.window == false, "a first question is not lost (window \(window))")
        check(next.new() != chat && next.chat(chat)?.title == "the first question", "it is an ordinary chat")
    }

    // An answer was being written.
    func answer(_ what: String, line: ChatMessage, running: ChatMessage?, expect: (text: String, end: ChatEnd?), metaKnows: Bool = true) async {
        let data = newData(), store = open(data), chat = store.new()
        store.ask(chat, "question")
        let old = bytes(store.place(chat, "meta.json"))
        var line = line
        line.id = store.nextMessage(chat); line.parent = store.chat(chat)?.leaf
        store.append(line, chat: chat)
        if var running { running.id = line.id; running.parent = line.parent; store.running(running, chat: chat) }
        if !metaKnows { try! old.write(to: store.place(chat, "meta.json")) }
        let next = open(data), got = next.path(chat, to: nil).last
        check(got?.id == line.id && got?.text == expect.text && got?.end == expect.end, "\(what): \(String(describing: got))")
        check(!isThere(next.place(chat, "running.json")), "\(what): running.json is gone")
        same(open(data).path(chat, to: nil), next.path(chat, to: nil), "\(what): the same after another start")
        check(expect.end != .closed || got?.steps?.contains { $0.state == .running } == false, "\(what): no step runs")
        if !expect.text.isEmpty { same(await next.find(expect.text, limit: 5)?.hits.count, 1, "\(what): found") }
        check(next.nextMessage(chat) != line.id, "\(what): a new number")
    }
    func model(_ text: String, _ end: ChatEnd? = nil) -> ChatMessage {
        ChatMessage(id: "", role: .model, at: 9, text: text, model: "qwen", end: end,
                    steps: [ChatStep(id: "s-1", kind: .search, words: "w", state: .running), ChatStep(id: "s-2", kind: .page, n: 1, state: .done)])
    }
    await answer("no running.json yet", line: model(""), running: nil, expect: ("", .closed))
    await answer("nor a meta", line: model(""), running: nil, expect: ("", .closed), metaKnows: false)
    await answer("half an answer", line: model(""), running: model("half a sen"), expect: ("half a sen", .closed))
    await answer("half an answer, old meta", line: model(""), running: model("half a sen"), expect: ("half a sen", .closed), metaKnows: false)
    await answer("it had ended", line: model("the whole answer", .done), running: model("the whole ans"), expect: ("the whole answer", .done))
    await answer("it went on", line: model("the beginning", .length), running: model("the beginning and more", .length), expect: ("the beginning and more", .closed))

    // While it is being written it has no end, and is not found.
    let runs = store.new()
    store.ask(runs, "q")
    let id = store.reply(runs, "", end: nil)
    var half = store.message(id, chat: runs)!
    half.text = "zebra"
    store.running(half, chat: runs)
    check(store.message(id, chat: runs)?.end == nil && isThere(store.place(runs, "running.json")), "it runs")
    same(await store.find("zebra", limit: 5)?.hits.count, 0, "not found while it runs")
    half.end = .done
    store.append(half, chat: runs)
    store.running(nil, chat: runs)
    check(!isThere(store.place(runs, "running.json")) && store.message(id, chat: runs)?.end == .done, "ended")
    same(await store.find("zebra", limit: 5)?.hits.count, 1, "found when it ended")

    // A meta that is damaged, missing, from another version, or a copy made in the Finder.
    let good = store.chat(runs)!, file = store.place(runs, "meta.json")
    var named = good
    named.title = "Name"; named.memory = ChatMemory(used: 5, max: 9)
    store.save(named)
    for (what, bad) in [("cut", Data(bytes(file).prefix(40))), ("empty", Data()), ("missing", nil)] as [(String, Data?)] {
        let before = bytes(file)
        if let bad { try! bad.write(to: file) } else { unlink(file.path) }
        let next = open(data)
        check(next.texts(runs) == ["q", "zebra"] && next.chat(runs)?.title == "q" && next.chat(runs)?.empty == false && next.chat(runs)?.created == 1_000, "meta \(what)")
        same(open(data).texts(runs), ["q", "zebra"], "meta \(what), once more")
        try! before.write(to: file)
    }
    check(everything(store.place(runs, "")).contains { $0.lastPathComponent.hasPrefix("meta.broken-") }, "a damaged meta is put aside")
    var json = object(file)
    for name in ["pinned", "webEver", "files", "items", "next", "unread", "window"] { json[name] = nil }
    json["thinking"] = 5; json["colour"] = "red"
    json["temporary"] = true
    put(json, file)
    let other = open(data)
    check(other.chat(runs)?.title == "Name" && other.chat(runs)?.leaf == id && other.chat(runs)?.memory?.used == 5, "an older or newer meta")
    check(other.chat(runs)?.temporary == nil, "nothing that stands on the disk is temporary")
    check(other.nextMessage(runs) == "m-3" && other.texts(runs) == ["q", "zebra"], "its messages")
    named = other.chat(runs)!; named.pinned = true
    other.save(named)
    check(object(file)["colour"] as? String == "red" && open(data).chat(runs)?.pinned == true, "an unknown key stays")
    named.memory = nil
    other.save(named)
    check(open(data).chat(runs)?.memory == nil, "a known key can go")
    try! FileManager.default.copyItem(at: store.place(runs, ""), to: store.place("c-copy", ""))
    let copied = open(data)
    check(copied.texts("c-copy") == ["q", "zebra"] && copied.chat("c-copy")?.id == "c-copy" && copied.chat(runs) != nil, "a copy is a chat of its own")

    // Messages of a newer Capiz, and a damaged line in the middle.
    let lines = store.place(runs, "items.jsonl")
    try! (bytes(lines) + Data("""
        {"id":"m-7","parent":"\(id)","role":"user","at":5,"text":"from later","sound":[1],"files":"many"}
        {"id":"m-8","parent":"m-7","ro#######
        {"id":"m-9","parent":"m-8","role":"model","at":6,"text":"still here","end":"paused"}

        """.utf8)).write(to: lines)
    let later = open(data)
    same(later.texts(runs), ["q", "zebra", "from later", "still here"], "what stands above a damaged line stays in reach")
    same(await later.find("still here", limit: 5)?.hits.map(\.seen), [true], "and is found")
    // Only the answer that was being written is left, and a number that can't be counted on from.
    let only = store.new()
    store.ask(only, "q")
    var rest = store.message(store.reply(only, "", end: nil), chat: only)!
    rest.text = "the rest"
    store.running(rest, chat: only)
    unlink(store.place(only, "items.jsonl").path)
    var numbers = object(store.place(only, "meta.json"))
    numbers["next"] = Int.max
    put(numbers, store.place(only, "meta.json"))
    let left = open(data)
    check(left.texts(only) == ["the rest"] && CodeField.id.accepts(left.nextMessage(only)), "items.jsonl is gone, running.json is there")

    unlink(lines.path)
    let empty = open(data)
    check(empty.chat(runs)?.title == "Name" && empty.chat(runs)?.empty == false && empty.new() != runs, "a chat without its messages does not disappear")

    // Deleting or making was cut off.
    let tmp = store.folder.appendingPathComponent("tmp.noindex")
    try! FileManager.default.copyItem(at: store.place(chat, ""), to: tmp.appendingPathComponent("deleted-c-x"))
    try! FileManager.default.createDirectory(at: store.place("c-half", ""), withIntermediateDirectories: false)
    // The folder of an earlier version, whose name Spotlight did not leave alone.
    let old = store.folder.appendingPathComponent("tmp")
    try! FileManager.default.createDirectory(at: old.appendingPathComponent("t-c-0000000a/files"), withIntermediateDirectories: true)
    let after = open(data)
    check(!isThere(old), "tmp of an earlier version is removed")
    check(try! FileManager.default.contentsOfDirectory(atPath: tmp.path).isEmpty && after.chat("c-half") == nil && after.chat(chat) != nil, "tmp is emptied at the start")
}

/// What `endedTests` ends. Says each step after it was stored.
func writeUntilTheEnd(_ data: URL) -> Never {
    setvbuf(stdout, nil, _IONBF, 0)
    let store = open(data), chat = store.chats.first { !$0.empty }?.id ?? store.new()
    for i in 0... {
        let question = "question \(i) \(getpid()) " + String(repeating: "x", count: i % 7 * 900)
        store.ask(chat, question)
        print("said \(question)")
        let id = store.reply(chat, "", end: nil)
        var answer = store.message(id, chat: chat)!
        for part in 1...3 { answer.text = "answer \(i) \(getpid()) part \(part)"; store.running(answer, chat: chat) }
        print("said \(answer.text)")
        answer.end = .done
        store.append(answer, chat: chat)
        store.running(nil, chat: chat)
        var meta = store.chat(chat)!
        meta.draft = "draft \(i)"
        store.save(meta)
    }
    exit(0)
}

/// A real program is ended (kill -9) again and again, at any moment. Everything that it had said is there.
@MainActor func endedTests() async {
    let data = newData()
    var said: [String] = [], lost = 0, wrong = 0
    for round in 0..<40 {
        let child = Process(), pipe = Pipe()
        child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
        child.arguments = ["writes", data.path]
        child.standardOutput = pipe
        try! child.run()
        let first = pipe.fileHandleForReading.availableData
        usleep(UInt32(round * 1_117 % 40_000))
        kill(child.processIdentifier, SIGKILL)
        let rest = pipe.fileHandleForReading.readDataToEndOfFile()
        child.waitUntilExit()
        // The last line can be cut.
        said += String(decoding: first + rest, as: UTF8.self).components(separatedBy: "\n").dropLast().map { String($0.dropFirst(5)) }
        let store = open(data)
        let chats = store.chats.filter { !$0.empty }
        guard chats.count == 1 else { wrong += 1; continue }
        let path = store.path(chats[0].id, to: nil), texts = Set(path.map(\.text))
        lost += said.filter { !texts.contains($0) }.count
        if path.contains(where: { $0.role == .model && $0.end == nil }) || Set(path.map(\.id)).count != path.count { wrong += 1 }
        if await store.find(said.last ?? "", limit: 1)?.hits.count != 1 { wrong += 1 }
    }
    check(said.count > 40, "enough was written: \(said.count)")
    same(lost, 0, "nothing is lost of \(said.count) messages after 40 ends")
    same(wrong, 0, "one whole chat after each end")
}
