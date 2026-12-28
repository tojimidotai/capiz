import Foundation

// Every example is read into its type and written again: both must be the same JSON, so no key is missing, wrong or too much.
// Usage: contract <folder with the examples>

var bad = 0, good = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String) {
    if ok { good += 1 } else { bad += 1; print("✗ \(what())") }
}
let folder = URL(fileURLWithPath: CommandLine.arguments[1])
func read<T>(_ name: String, as type: T.Type) -> T {
    guard let data = try? Data(contentsOf: folder.appendingPathComponent(name)),
          let value = (try? JSONSerialization.jsonObject(with: data)) as? T else { print("✗ \(name) can't be read"); exit(1) }
    return value
}
func text(_ value: Any) -> String {
    let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys, .fragmentsAllowed])
    return data.map { String(decoding: $0, as: UTF8.self) } ?? "?"
}
func decode<T: Decodable>(_ value: Any?, _ type: T.Type) throws -> T {
    try JSONDecoder().decode(T.self, from: JSONSerialization.data(withJSONObject: value ?? NSNull(), options: .fragmentsAllowed))
}
func same<T: CodeShape>(_ value: Any, _ type: T.Type, _ what: String) {
    do { let back = text(try decode(value, type).json); check(back == text(value), "\(what)\n    example \(text(value))\n    type    \(back)") }
    catch { check(false, "\(what): \(error)") }
}

struct Empty: CodeShape {}
struct Removed: CodeShape { var removed: Bool; var waiting: CodeWaiting? }
struct Opened: CodeShape { var opened: Bool }
struct Started: CodeShape { var started: Bool }
struct Sent: CodeShape { var sent: Bool }
struct Sending: CodeShape { var item: String }
struct Stopped: CodeShape { var waiting: [CodeWaiting] }
struct Aside: CodeShape { var id: String }
struct Commands: CodeShape { var commands: [CodeCommand] }
struct Points: CodeShape { var points: [CodeRestorePoint] }
struct Checks: CodeShape { var checks: [CodeCheck] }
struct Files: CodeShape { var files: [CodePicked] }
struct Services: CodeShape { var services: [CodeService] }
struct Lessons: CodeShape { var entries: [CodeLesson] }
struct Ended: CodeShape { var stopped: Bool }
struct Gone: CodeShape { var removed: Bool }

let answers: [String: any CodeShape.Type] = [
    "hello": CodeHello.self, "watch": CodeSnapshot.self, "items": CodeItemPage.self, "output": CodeOutput.self, "prefs.set": CodePrefs.self,
    "omp.download": CodeOmp.self, "omp.cancel": CodeOmp.self, "omp.look": CodeOmp.self, "key.set": CodeKeyState.self, "key.clear": CodeKeyState.self,
    "omlx.find": CodeOmlx.self, "omlx.load": CodeOmlx.self, "omlx.open": Opened.self, "project.add": CodeProject.self, "project.remove": Removed.self,
    "session.new": CodeSessionInfo.self, "session.rename": CodeSessionInfo.self, "session.delete": Removed.self, "session.warm": CodeSessionInfo.self,
    "session.retry": CodeSessionInfo.self, "send": Sending.self, "stop": Stopped.self, "queue.remove": Removed.self, "answer": Sent.self,
    "mode.set": CodeSessionInfo.self, "model.set": CodeSessionInfo.self, "plan.set": CodeSessionInfo.self, "goal.set": CodeSessionInfo.self,
    "compact": Started.self, "aside": Aside.self, "aside.stop": Empty.self, "helper.stop": Sent.self, "helper.tell": Sent.self,
    "commands": Commands.self, "changes": CodeChanges.self, "diff": CodeDiff.self, "restore.list": Points.self, "restore.look": CodeBackPlan.self,
    "restore.go": CodeBackDone.self, "checks.run": Checks.self, "preview.find": CodeFound.self, "preview.open": CodePreviewState.self,
    "preview.place": Empty.self, "preview.set": CodePreviewState.self, "preview.close": Empty.self, "show": Empty.self, "open": Opened.self, "pick": Files.self,
    "project.trust": CodeProject.self, "abilities": CodeAbilitiesList.self, "skill.set": Empty.self, "server.add": Empty.self, "server.set": Empty.self, "server.remove": Empty.self,
    "rules": CodeRules.self, "rules.set": CodeRules.self, "services": Services.self, "services.stop": Ended.self, "find": CodeFindings.self,
    "git": CodeGitState.self, "git.begin": CodeGitState.self, "git.save": CodeGitState.self, "memory": Lessons.self, "memory.remove": Gone.self, "picture": CodeImage.self
]
let mayBeNull: Set = ["code.watch", "code.project.add"]

// Commands
let commands = read("commands.json", as: [String: [[String: Any]]].self)
check(Set(commands.keys) == Set(CodeRule.all.keys), "commands without an example or a rule: \(Set(commands.keys).symmetricDifference(CodeRule.all.keys).sorted())")
for (name, examples) in commands {
    check(!examples.isEmpty, "\(name) has no example")
    for (n, example) in examples.enumerated() {
        let payload = example["payload"] as? [String: Any] ?? ["?": 0]
        check(CodeRule.accepts(name, payload.merging(["op": name]) { $1 }), "\(name) \(n): payload refused: \(text(payload))")
        if example["answer"] is NSNull { check(mayBeNull.contains(name), "\(name) \(n): answer null"); continue }
        guard let type = answers[String(name.dropFirst(5))], let answer = example["answer"] else { check(false, "\(name) \(n): no type or no answer"); continue }
        same(answer, type, "\(name) \(n)")
    }
}
for example in read("refused.json", as: [[String: Any]].self) {
    let name = example["command"] as? String ?? "", payload = example["payload"] as? [String: Any] ?? [:]
    check(!CodeRule.accepts(name, payload), "\(name) must refuse \(text(payload).prefix(200))")
}
let pixels = String(repeating: "A", count: (CodeLimit.imageBytes / 3) * 4), big: [String: Any] = ["mime": "image/png", "base64": pixels]
let send: [String: Any] = ["session": "0b6f3c1e-52a4-4d0e-9a53-6f1f0c9a7e11", "text": "", "when": "now"]
check(CodeRule.accepts("code.send", send.merging(["images": [big, big, big, big]]) { $1 }), "four pictures of 8 MB are allowed")
check(!CodeRule.accepts("code.send", send.merging(["images": [big, big, big, big, big]]) { $1 }), "five pictures of 8 MB are too much")
check(!CodeRule.accepts("code.send", send.merging(["images": [["mime": "image/png", "base64": pixels + "AAAAAAAA"]]]) { $1 }), "a picture over 8 MB is refused")

// Events
func event(_ e: [String: Any]) throws -> CodeEvent {
    let session = e["session"] as? String ?? "", id = e["id"] as? String ?? ""
    let code = (e["error"] as? String).flatMap(CodeErrorCode.init)
    switch e["t"] as? String ?? "" {
    case "omp": return .omp(try decode(e["omp"], CodeOmp.self))
    case "omlx": return .omlx(try decode(e["omlx"], CodeOmlx.self))
    case "key": return .key(saved: e["saved"] as! Bool)
    case "project": return .project(try decode(e["project"], CodeProject.self))
    case "projectGone": return .projectGone(id: id)
    case "session": return .session(try decode(e["session"], CodeSessionInfo.self))
    case "sessionGone": return .sessionGone(id: id)
    case "ask": return .ask(try decode(e["ask"], CodeAsk.self))
    case "askGone": return .askGone(session: session, id: id, why: CodeEvent.Gone(rawValue: e["why"] as? String ?? "")!)
    case "item": return .item(session: session, try decode(e["item"], CodeItem.self))
    case "text": return .text(session: session, id: id, add: e["add"] as! String)
    case "out": return .out(session: session, id: id, tail: e["tail"] as! String)
    case "live": return .live(session: session, set: e["set"] as! [String: Any])
    case "check": return .check(session: session, request: e["request"] as! Int, try decode(e["check"], CodeCheck.self))
    case "commands": return .commands(session: session)
    case "aside": return .aside(session: session, id: id, add: e["add"] as? String, done: e["done"] as? Bool ?? false, error: code)
    case "draft":
        let images = (e["images"] as? [[String: String]] ?? []).map { CodeImage(mime: $0["mime"]!, base64: $0["base64"]!) }
        return .draft(session: session, text: e["text"] as! String, images: images)
    case "preview": return .preview(try decode(e["preview"], CodePreviewState.self))
    case "point": return .point(try decode(e["point"], CodePoint.self))
    case "restore": return .restore(project: e["project"] as! String)
    case "abilities": return .abilities
    case let other: throw CodeError(.bad_request, detail: "unknown event \(other)")
    }
}
let known: Set = ["omp", "omlx", "key", "project", "projectGone", "session", "sessionGone", "ask", "askGone", "item", "text", "out", "live", "check",
                  "commands", "aside", "draft", "preview", "point", "restore", "abilities"]
let events = read("events.json", as: [String: [[String: Any]]].self)
check(Set(events.keys) == known, "events without an example: \(Set(events.keys).symmetricDifference(known).sorted())")
for (name, examples) in events {
    for (n, example) in examples.enumerated() {
        do { let back = text(try event(example).json); check(back == text(example), "event \(name) \(n)\n    example \(text(example))\n    type    \(back)") }
        catch { check(false, "event \(name) \(n): \(error)") }
    }
}

// The live line: only what changed, and null for what is gone
var live = CodeLive(phase: .working, since: 5, goal: .init(objective: "x", state: .active))
let before = live
live.steps = 1; live.goal = nil
check(text(live.changes(from: before)) == #"{"goal":null,"steps":1}"#, "changes of the live line: \(text(live.changes(from: before)))")
check(live.changes(from: live).isEmpty, "nothing changed")
// The real folder never gets to the page
let project = CodeProject(id: "a", name: "a", place: "~/a", path: "/Users/me/a")
check(!text(project.json).contains("Users"), "the real folder is in the JSON")

// Errors
let errors = read("errors.json", as: [[String: Any]].self)
check(errors.compactMap { $0["code"] as? String }.sorted() == CodeErrorCode.allCases.map(\.rawValue).sorted(), "error codes and examples differ")

print(bad == 0 ? "✓ contract: \(good) checks" : "✗ contract: \(bad) of \(good + bad) checks failed")
exit(bad == 0 ? 0 : 1)
