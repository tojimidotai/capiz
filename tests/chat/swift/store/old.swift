import Foundation

/// A data folder that a version before 0.3.0 wrote (tests/chat/contract/old): with assistants, and with a chat that ended while Capiz asked before a search.
/// It must open unchanged, and nothing in it may be lost.
@MainActor func oldTests() async {
    let data = newData(), chat = data.appendingPathComponent("chat")
    try! FileManager.default.copyItem(at: Kit.contract.appendingPathComponent("old/chat"), to: chat)
    func file(_ name: String) -> URL { chat.appendingPathComponent(name) }
    let quiet = ["prefs.json", "assistants.json", "chats/c-09daac6a/meta.json", "chats/c-09daac6a/items.jsonl", "chats/c-09daac6a/search.txt", "chats/c-efbe4bb2/sources.json", "chats/c-efbe4bb2/web/1.txt"]
    let before = quiet.map { bytes(file($0)) }, lines = bytes(file("chats/c-efbe4bb2/items.jsonl"))
    check(String(decoding: before[2], as: UTF8.self).contains("\"assistant\":{") && String(decoding: before[0], as: UTF8.self).contains("askWeb"), "it is an old one")

    let store = open(data)
    same(store.prefs, ChatPrefs(model: FakeName.qwen, thinking: "high", textSize: 17, language: "en-US", rate: 0.6), "settings"); same(store.frame, [100, 80, 460, 640], "the place of the small window")
    same(Set(store.chats.map(\.id)), ["c-09daac6a", "c-efbe4bb2"], "both chats"); check(store.chats.allSatisfy { $0.temporary == nil && !$0.empty }, "as they were")
    let first = store.chat("c-09daac6a")!, second = store.chat("c-efbe4bb2")!
    same([first.title, first.thinking, first.leaf ?? ""], ["Why the sky is blue", "high", "m-3"], "one that had an assistant"); check(second.pinned && second.web && second.draft == "half a thought", "the other one")
    same(store.texts(first.id), ["Why is the sky blue?", "Blue light bounces around more."], "its messages")
    same(store.versions("m-3", chat: first.id).ids, ["m-2", "m-3"], "its versions")
    let last = store.path(second.id, to: nil).last
    check(last?.end == .closed && last?.thinking == "I look it up." && last?.steps?.map(\.state) == [.refused], "nobody said yes to that search: it was not sent")
    check(store.sources(second.id).map(\.site) == ["one.example"] && store.webText(1, chat: second.id)?.isEmpty == false, "its source with the text of the page")
    for (name, was) in zip(quiet, before) { check(bytes(file(name)) == was, "\(name) was changed by opening it") }
    check(bytes(file("chats/c-efbe4bb2/items.jsonl")).starts(with: lines), "every old line is still there")

    // The search file is of the old form, with the tags in it: it is made again.
    same(await store.find("sky blue", limit: 5)?.hits.map(\.message), ["m-1"], "found")
    check(await until { String(decoding: bytes(file("chats/c-09daac6a/search.txt")), as: UTF8.self).hasPrefix("search 3\n") }, "in the new form")

    // Used, it goes on as before. What nobody knows any more stays in the file, for a Capiz that does.
    var new = first
    new.title = "The sky"
    store.save(new)
    store.ask(first.id, "And at sunset?")
    store.prefs.textSize = 15
    let again = open(data), meta = object(file("chats/c-09daac6a/meta.json"))
    check(again.texts(first.id).last == "And at sunset?" && again.chat(first.id)?.title == "The sky" && again.prefs.textSize == 15 && again.prefs.rate == 0.6, "after a restart")
    check((meta["assistant"] as? [String: Any])?["name"] as? String == "Explainer" && object(file("prefs.json"))["askWeb"] as? String == "always", "the old keys")
    same(bytes(file("assistants.json")), before[1], "nobody touches the assistants")
}

private enum FakeName { static let qwen = "Sample-35B-A3B-Quality-oQ4-mtp" }
