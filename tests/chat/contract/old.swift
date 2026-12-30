import Foundation

// `old/chat` is a data folder that a version before 0.3.0 wrote, with its own code: two chats, one with an assistant, one that ended while Capiz asked before a
// search. Such folders are on people's disks. Whatever is in them must be read into the types of today without a loss; `ChatStore` has its own test with it.

@MainActor func older() {
    let folder = Kit.contract.appendingPathComponent("old/chat")
    func file(_ name: String) -> Data { (try? Data(contentsOf: folder.appendingPathComponent(name))) ?? Data() }
    func read<T: Decodable>(_ type: T.Type, _ data: Data, _ what: String) -> T? {
        do { return try JSONDecoder().decode(type, from: data) } catch { check(false, "\(what) of a version before 0.3.0: \(error)"); return nil }
    }
    check(String(decoding: file("prefs.json"), as: UTF8.self).contains("askWeb") && String(decoding: file("chats/c-09daac6a/meta.json"), as: UTF8.self).contains("assistant"), "the old files are old ones")
    // As `ChatStore` reads it: what a later version brought has its first value.
    let prefs = (try? JSONSerialization.jsonObject(with: file("prefs.json"))) as? [String: Any] ?? [:], now = ChatPrefs().json as? [String: Any] ?? [:]
    same(read(ChatPrefs.self, (try? JSONSerialization.data(withJSONObject: now.merging(prefs) { $1 })) ?? Data(), "prefs.json"), ChatPrefs(model: FakeOmlx.qwen, thinking: "high", textSize: 17, language: "en-US", rate: 0.6), "the settings")
    let first = read(ChatMeta.self, file("chats/c-09daac6a/meta.json"), "meta.json")
    same(first.map { [$0.title, $0.model, $0.thinking, $0.leaf ?? ""] }, ["Why the sky is blue", FakeOmlx.qwen, "high", "m-3"], "a chat that had an assistant")
    same(first?.info(phase: .idle).temporary, false, "is not a temporary one")
    let second = read(ChatMeta.self, file("chats/c-efbe4bb2/meta.json"), "meta.json")
    check(second?.pinned == true && second?.web == true && second?.draft == "half a thought", "a chat with the web")
    for (chat, count) in [("c-09daac6a", 3), ("c-efbe4bb2", 4)] {
        let lines = file("chats/\(chat)/items.jsonl").split(separator: 10).compactMap { read(ChatMessage.self, Data($0), "a line of \(chat)") }
        same(lines.map(\.id), (1...count).map { "m-\($0)" }, "every line of \(chat)")
        if chat == "c-efbe4bb2" { same(lines[1].steps?.map(\.state), [.done, .done, .refused], "the steps of an answer") }
    }
    same(read(ChatMessage.self, file("chats/c-efbe4bb2/running.json"), "running.json")?.steps?.map(\.state), [.refused], "a question that nobody answered: nothing was sent")
    struct List: Decodable { var sources: [ChatSource] }
    same(read(List.self, file("chats/c-efbe4bb2/sources.json"), "sources.json")?.sources.map { "\($0.n) \($0.site) \($0.read) \($0.pictures?.count ?? 0)" }, ["1 one.example true 0"], "a source without pictures")
    check((try? decode(["id": "s-1", "kind": "search", "state": "waiting"], ChatStep.self)) == nil, "a state that nobody knows is no state")
}
