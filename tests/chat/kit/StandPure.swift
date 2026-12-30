import Foundation

// Stand-ins for the pure parts of P2 and P3, only until ChatRequest.swift and ChatDocs.swift are there: the names are the same, so a program can't have both.
// They keep to the signatures, not to the texts and the arithmetic of the plan.

enum ChatRequest: ChatRequesting {
    static func plan(_ path: [ChatMessage], _ input: ChatInput) -> ChatPlan {
        let named = Dictionary(uniqueKeysWithValues: input.files.map { ($0.id, $0) })
        var plan = ChatPlan(model: input.model.id, effort: level(input.thinking, input.how, input.model).replacingOccurrences(of: "off", with: "none"), messages: [["role": "system", "content": "Capiz"]])
        plan.tools = input.webEver
        plan.calls = input.web && !input.goesOn
        for message in path {
            plan.messages.append(["role": message.role == .user ? "user" : "assistant", "content": message.text])
            for asked in message.files ?? [] {
                guard let file = named[asked.id], !file.out else { continue }
                let given = ChatGiven(n: file.n, file: file.id, name: file.name, pages: file.pages, from: asked.from, to: asked.to)
                plan.given.append(given)
                plan.kept.insert(file.id)
                plan.fill.append(ChatFill(kind: .file, file: file.id, size: tokens(input.pages(file).joined())))
                if file.kind == .picture, !input.model.sees { plan.error = .no_eyes }
            }
        }
        plan.asked = path.last(where: { $0.role == .user })?.files ?? []
        plan.sources = path.last(where: { $0.role == .model })?.sources ?? []
        plan.fits = Dictionary(uniqueKeysWithValues: input.files.filter { !$0.sent }.map { ($0.id, max(1, $0.pages)) })
        plan.fill += [ChatFill(kind: .talk, size: tokens(path.map(\.text).joined())), ChatFill(kind: .fixed, size: 100)]
        if path.last.map({ tokens($0.text) > min(input.model.context, ChatLimit.context) - ChatLimit.answerTokens }) == true { plan.error = .too_long }
        return plan
    }
    static func body(_ plan: ChatPlan, rounds: [ChatRound]) -> Data {
        var messages = plan.messages, body: [String: Any] = ["model": plan.model, "stream": true, "reasoning_effort": plan.effort]
        for round in rounds {
            messages.append(["role": "assistant", "content": round.text, "tool_calls": round.calls.map { ["id": $0.id, "type": "function", "function": ["name": $0.name, "arguments": $0.arguments]] }])
            messages += round.replies.map { ["role": "tool", "tool_call_id": $0.call, "content": $0.text] }
        }
        body["messages"] = messages
        if plan.tools { body["tools"] = [ChatTool.search, ChatTool.open].map { ["type": "function", "function": ["name": $0]] } }
        if !plan.calls || rounds.last?.closed == true { body["tool_choice"] = "none" }
        return try! JSONSerialization.data(withJSONObject: body, options: [.sortedKeys, .withoutEscapingSlashes])
    }
    static func level(_ wish: String, _ how: ChatHow, _ model: CodeModel) -> String {
        let has = codeThinkingLevels.filter(model.thinking.contains), rank = codeThinkingLevels.firstIndex(of: wish) ?? 0
        let at = has.lastIndex { codeThinkingLevels.firstIndex(of: $0)! <= rank } ?? 0
        return has.isEmpty ? "off" : has[min(max(at + (how == .more ? 1 : how == .less ? -1 : 0), 0), has.count - 1)]
    }
    static func results(_ sources: [ChatSource], left: ChatLeft) -> String { "results " + sources.map { "\($0.n) \($0.site)" }.joined(separator: ", ") }
    static func page(_ source: ChatSource, _ text: String) -> String {
        "page \(source.n) \(text.prefix(ChatLimit.webText))" + (source.pictures ?? []).map { " [w\(source.n) i\($0.k)] \($0.alt)" }.joined()
    }
    static func miss(_ why: ChatToolMiss, left: ChatLeft) -> String { "miss \(why)" }
    static func tokens(_ text: String) -> Int { text.utf8.count / 4 }
}

enum ChatPassage: ChatPassaging {
    /// The line with the most words and numbers of `near`.
    static func find(_ near: String, in text: String) -> Range<Int>? {
        let words = Set(near.lowercased().split { !$0.isLetter && !$0.isNumber }.filter { $0.count > 2 })
        var best: (Int, Range<Int>)?, at = 0
        for line in text.components(separatedBy: "\n") {
            let found = words.filter(line.lowercased().contains).count
            if found > best?.0 ?? 0 { best = (found, at..<(at + line.utf16.count)) }
            at += line.utf16.count + 1
        }
        return best?.1
    }
}
