import Foundation

private let rich = """
Yes, but it costs money. **Two months of rent** is what most leases ask for.

| What | When | How much |
|---|---|--:|
| Rent | every month | $1,450 |
| Deposit | before you move in | $2,900 |
| Late fee | after the 5th | $75 |

```mermaid
flowchart LR
  A[Give notice] --> B{60 days?}
  B -->|yes| C[Deposit back]
  B -->|no| D[Pay the fee]
```

> [!TIP]
> Ask for the address of the bank account in writing.

1. Read page 7 again.
2. Write to the landlord, see [the rules](https://example.com/rules).

```python
def due(day, rent):
    return rent if day <= 5 else rent + 75
```
"""

/// The page of the phone against stand-ins, to look at. The first line that it prints is a code, and a new one comes whenever there is none.
@MainActor func serve(_ port: Int) async {
    let world = PhoneWorld(port: port)
    // Both services that search with a key, and one chat with the web on: its first search is on Reddit, its second one is done by both.
    (world.finder.key, world.other.key) = ("made-up-search-key", "made-up-other-key")
    let thread = ChatFound(url: "https://reddit.com/r/gardens/1", title: "Rules for a shared garden", snippet: "They never come on time.")
    world.other.results = [.success([thread]), .success([ChatFound(url: "https://five.example/x", title: "Five gardens", snippet: "x")])]
    world.finder.results = [.failure(ChatError(.web_busy))]
    world.asker.turn = { body in
        let all = body["messages"] as? [[String: Any]] ?? []
        if all.contains(where: { "\($0["content"] ?? "")".contains("Shared gardens") }), !all.contains(where: { $0["role"] as? String == "tool" }) {
            return .say([.calls([ChatCall(id: "1", name: "web_search", arguments: #"{"query":"garden rules","site":"reddit.com"}"#), ChatCall(id: "2", name: "web_search", arguments: #"{"query":"garden rules"}"#)]), .end("tool_calls")])
        }
        let last = ((body["messages"] as? [[String: Any]])?.last?["content"]).map { "\($0)" } ?? ""
        let words = last.contains("short") ? "Certainly. That is all." : rich
        let pieces = words.split(separator: " ", omittingEmptySubsequences: false).map { ChatPiece.text($0 + " ") }
        return .say([.reading(done: 10, total: 10), .thinking("The person asks about a lease. I look at the costs first.")] + pieces + [.end("stop"), .usage(prompt: 900, answer: 210)])
    }
    world.bridge.takeClick = { true }
    world.bridge.isHere = { true }
    let main = FakeOutlet()
    world.center.add(main)
    func ask(_ op: String, _ body: [String: Any] = [:]) async -> [String: Any] {
        await withCheckedContinuation { done in world.bridge.handle("chat.\(op)", body, from: main) { value, _ in done.resume(returning: value as? [String: Any] ?? [:]) } }
    }
    _ = await ask("hello")
    for title in ["Leaving the studio early", "A trip to Palawan", "Emails for Monday", "What the deposit covers"] {
        let chat = await ask("new")["id"] as? String ?? ""
        _ = await ask("send", ["chat": chat, "text": "\(title): what does it cost, and what do I have to do?"])
        await until(5) { world.center.runs[chat] == nil }
        _ = await ask("set", ["chat": chat, "title": title])
    }
    let web = await ask("new")["id"] as? String ?? ""
    _ = await ask("set", ["chat": web, "web": true])
    _ = await ask("send", ["chat": web, "text": "Shared gardens: which rules work? A short answer."])
    await until(5) { world.center.runs[web] == nil }
    _ = await ask("set", ["chat": web, "title": "Shared gardens"])
    // kill -USR1: the Mac turns dark, and light again.
    signal(SIGUSR1, SIG_IGN)
    let dark = DispatchSource.makeSignalSource(signal: SIGUSR1, queue: .main)
    var look = ChatLook()
    dark.setEventHandler { look.mode = look.mode == .dark ? .light : .dark; look.effective = look.mode; world.bridge.onLook(look) }
    dark.resume()
    world.access.agree(HOME)
    world.hub.turn(true)
    await until { world.hub.state == .on }
    print("phone \(world.hub.state) on \(port), name \(HOST)")
    while true {
        if world.access.codeNow == nil { world.access.newCode(); print("code \(world.access.codeNow!.text)") }
        await seconds(1)
    }
}
