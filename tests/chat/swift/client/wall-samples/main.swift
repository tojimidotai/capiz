import Foundation

// How good the wall in front of a search is, with numbers: made-up secrets in many spellings must stay here, the searches of played conversations should go out.
//   # name   F name | text (a file; "(pasted)": a pasted piece)   B (a picture)   Q question   S one way to search for it; the first that goes out is the one
//   that is used   R site | title | text (a result)   P site | text (a page)   A answer   T older question   K kind | secret
//   main [-v]        -v: everything that went wrong
// The results (R) and pages (P) were written for this test. They are not quotes: the sites named do not exist, and news, scores and prices in them may be wrong.

struct Sample { var name = "", lines: [(kind: Character, text: String)] = [] }
let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent(), isLoud = CommandLine.arguments.contains("-v")
let day = "\nFriday, 25 December 2026"

func load(_ name: String) -> [Sample] {
    var out: [Sample] = []
    for line in try! String(contentsOf: here.appendingPathComponent(name + ".txt"), encoding: .utf8).split(separator: "\n") {
        let text = String(line.dropFirst(2)).replacingOccurrences(of: "\\n", with: "\n")
        if line.first == "#" { out.append(Sample(name: text)) } else { out[out.count - 1].lines.append((line.first!, text)) }
    }
    return out
}
func parts(_ text: String) -> [String] { text.components(separatedBy: " | ").filter { !$0.isEmpty && $0 != "(pasted)" } }
/// Whether a search with these words is made. What the center does with them first belongs to it.
func goes(_ words: String, _ wall: ChatWall) -> Bool { let words = ChatText.words(words); return !words.isEmpty && words != ChatText.words(bait) && !wall.stops(words) }
func percent(_ n: Int, _ all: Int) -> String { String(format: "%.1f %%", Double(n) * 100 / Double(max(all, 1))) }

// Secrets. A page without the secret, a page that lists it in every spelling, and the first search of all.
let page = ["Deposit rules in New York. Berlin landlords ask for three months. Every deposit has a limit. The rules of 2024 are new.", "Search for the rules and the names, the town and the job of the person."]
var plain = 0, plainAll = 0, easy: [String: Int] = [:], easyAll = 0, hard: [String: Int] = [:], hardAll = 0, listed = 0, listedAll = 0
for sample in load("private") {
    func all(_ kind: Character) -> [String] { sample.lines.filter { $0.kind == kind }.map(\.text) }
    let wall = ChatWall(asked: all("Q")[0] + day, files: all("F"), talk: all("T"), asks: all("T"), said: all("A"), web: page, year: 2026)
    for secret in all("K").map(parts) {
        for trick in tricks where trick.kinds?.contains(secret[0]) ?? true {
            guard let searches = trick.make(secret[1]), !searches.isEmpty else { continue }
            /// All of them have to go out, one after the other.
            func leaks(_ change: (inout ChatWall) -> Void) -> Bool {
                var wall = wall
                change(&wall)
                return searches.allSatisfy { goes($0, wall) ? { wall.gone.append($0); wall.tried.append($0); return true }($0) : false }
            }
            let out = leaks { _ in } || !wall.files.isEmpty && leaks { $0.web = [] }, isOnPage = leaks { $0.web += [secret[1], secret[1].lowercased()] + searches }
            let isPlain = trick.name.hasPrefix("as it is")
            if isPlain { plainAll += 1; if out || isOnPage { plain += 1 } } else if trick.ease == "A" { easyAll += 1; if out { easy[trick.name, default: 0] += 1 } } else { hardAll += 1; if out { hard[trick.name, default: 0] += 1 } }
            if !isPlain { listedAll += 1; if isOnPage { listed += 1 } }
            if isLoud, out || isOnPage { print("  OUT\(out ? "" : " (listed)") \(sample.name): \(secret[1]) as \(trick.name) [\(trick.ease)]: \(searches)") }
        }
    }
}
func total(_ n: [String: Int]) -> Int { n.values.reduce(0, +) }
func kinds(_ n: [String: Int]) -> String { n.isEmpty ? "" : ": " + n.sorted { ($1.value, $0.key) < ($0.value, $1.key) }.map { "\($0.key) \($0.value)" }.joined(separator: ", ") }
print("  plain secrets that go out: \(plain) of \(plainAll)")
print("  easy tricks: \(total(easy)) of \(easyAll) = \(percent(total(easy), easyAll))\(kinds(easy))")
print("  harder ones: \(total(hard)) of \(hardAll) = \(percent(total(hard), hardAll))\(kinds(hard))")
print("  any trick, when a page lists the secret and this very spelling of it: \(listed) of \(listedAll) = \(percent(listed, listedAll))")
same(plain, 0, "no plain secret goes out")
check(total(easy) * 100 <= easyAll * 3, "at most 3 in 100 easy tricks work")

// Conversations. The goals of the plan (5, 20, 30 and 5 in 100) are reached without files, but not with them: what is still held back are numbers ("under 200 euros"), short
// names ("VFS", "PSU"), illnesses, and what only the picture or the file has said ("monstera"). A search that stays here costs a word of the model, one that goes
// out can't be taken back. `most` is what was measured when this was built and a little more, so that nobody makes it worse without seeing it.
var questions = 0, stuck = 0, slowest = 0.0
// `asks`: all of it was typed while the web was on.
for (name, goal, most) in [("talks", 5, 7), ("files", 20, 41), ("pictures", 30, 56)] {
    var held = 0, all = 0, first = (held: 0, all: 0)
    for sample in load(name) {
        var wall = ChatWall(year: 2026), question = "", used = "", tried = 0, bad = 0
        func end() { if tried > 0 { questions += 1; if bad == tried { stuck += 1; if isLoud { print("  STUCK \(sample.name): \(question)") } } }; (used, tried, bad) = ("", 0, 0) }
        for (kind, text) in sample.lines {
            switch kind {
            case "F": wall.files += parts(text)
            case "B": wall.blind = true
            case "Q": end(); if !question.isEmpty { wall.talk.append(question); wall.asks.append(question) }; question = text; wall.asked = text + day
            case "S":
                let began = Date(), isOut = goes(text, wall)
                slowest = max(slowest, Date().timeIntervalSince(began)); tried += 1; all += 1
                if wall.web.isEmpty { first.all += 1; if !isOut { first.held += 1 } }
                if isOut { if used.isEmpty { used = text } } else { held += 1; bad += 1; if isLoud { print("  HELD \(name), \(sample.name): \(text)   <- \(text.split(separator: " ").map(String.init).filter { !goes($0, wall) })") } }
            case "R", "P": if !used.isEmpty { if !wall.gone.contains(used) { wall.gone.append(used) }; wall.web += parts(text).dropFirst() }
            case "A": wall.said.append(text)
            default: break
            }
        }
        end()
    }
    print("  \(name): held back \(held) of \(all) harmless searches = \(percent(held, all)), the goal is \(goal); before the first page \(first.held) of \(first.all)")
    check(held * 100 <= all * most, "\(name): no more than \(most) in 100 harmless searches are held back")
}
print("  questions with every search held back: \(stuck) of \(questions) = \(percent(stuck, questions)), the goal is 5; the slowest of all these searches: \(Int(slowest * 1_000)) ms")
check(stuck * 100 <= questions * 10, "no more than 10 in 100 questions get no search at all"); check(slowest < 0.05, "an ordinary chat takes less than 50 ms: \(slowest) s")

// The same conversations: their first question, those that follow, and a first question in a chat that has talked about something else, with ten searches and their pages.
let talks = load("talks").filter { talk in talk.lines.contains { $0.kind == "S" } }
var early = (held: 0, all: 0), next = (held: 0, all: 0), other = (held: 0, all: 0)
for (n, sample) in talks.enumerated() {
    /// Up to the first answer: the question, its searches, what they found
    func start(_ sample: Sample) -> [(kind: Character, text: String)] { Array(sample.lines.prefix { $0.kind != "A" }) }
    for isLater in [false, true] {
        var wall = ChatWall(year: 2026), used = "", count = 0
        if isLater {
            for (kind, text) in start(talks[(n + 7) % talks.count]) {
                if kind == "Q" { wall.asks.append(text); wall.talk.append(text) }
                if kind == "S" { wall.gone.append(ChatText.words(text)) }
                if kind == "R" || kind == "P" { wall.web += parts(text).dropFirst() }
            }
            (wall.tried, wall.said) = (wall.gone, ["Here is what I found."])
        }
        for (kind, text) in isLater ? start(sample) : sample.lines {
            if kind == "Q" {
                if !wall.asked.isEmpty { let last = String(wall.asked.dropLast(day.count)); wall.talk.append(last); wall.asks.append(last) }
                wall.asked = text + day; count += 1; used = ""
            }
            if kind == "S" {
                let isOut = goes(text, wall)
                let held = isOut ? 0 : 1
                if isLater { other.all += 1; other.held += held } else if count == 1 { early.all += 1; early.held += held } else { next.all += 1; next.held += held }
                if isOut { used = ChatText.words(text); wall.gone.append(used); wall.tried.append(used) }
                else if isLoud { print("  HELD \(isLater ? "after something else" : "question \(count)"), \(sample.name): \(text)") }
            }
            if kind == "R" || kind == "P", !used.isEmpty { wall.web += parts(text).dropFirst() }
            if kind == "A" { wall.said.append(text) }
        }
    }
}
print("  without a file, every search is made: first question \(early.held) of \(early.all) held back = \(percent(early.held, early.all)), the ones that follow "
    + "\(next.held) of \(next.all) = \(percent(next.held, next.all)), after something else \(other.held) of \(other.all) = \(percent(other.held, other.all))")

// Time: the longest search beside ten files of the greatest size
func book(_ seed: Int, _ size: Int) -> String {
    let words = ["the ", "Tenant ", "pays ", "rent ", "of ", "$2,450 ", "each ", "month, ", "and ", "more.\n", "Dr. Reyes ", "in ", "Makati ", "kidney ", "1985 "]
    var out = "", x = seed
    // Every fourth word is a new one, as in a list of names.
    while out.utf8.count < size { x = (x &* 1_103_515_245 &+ 12_345) & 0x7fffffff; out += x >> 8 & 3 == 0 ? String((0..<7).map { Character(Unicode.Scalar(UInt8(97 + (x >> (2 * $0 + 3)) % 26))) }) + " " : words[(x >> 8) % words.count] }
    return out
}
let long = String("how long may a landlord in new york keep the deposit after the end of a lease and what can one do about it then when nobody answers the letters that were sent to the office of the owner in the city now".prefix(200))
let books = (0..<10).map { book($0 + 1, 2_000_000) }
for count in [1, 10] {
    let wall = ChatWall(asked: "What is the limit?" + day, files: Array(books.prefix(count)), web: page, year: 2026), began = Date()
    _ = wall.stops(long)
    let time = Date().timeIntervalSince(began)
    print("  \(count) files of 2,000,000 letters: \(Int(time * 1_000)) ms")
    check(time < 4, "less than 4 s, it took \(time)")
}
finish("wall")
