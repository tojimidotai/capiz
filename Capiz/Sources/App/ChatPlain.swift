import Foundation

/// The words of a message where nothing is drawn: in the search, titles, what is copied and what is saved. They are the words that the page shows. So the tags of
/// colour and size that an answer may hold (section D2 of the plan) are taken out of it, and out of a question nothing. Everything else of the Markdown stays,
/// and inside of code nothing is touched. Pure, any thread.
enum ChatPlain {
    private static let tags: Set<String> = ["font", "span", "mark", "small", "sub", "sup", "u", "kbd", "br"]
    /// "10<sup>2</sup>" must not become 102.
    private static let raised: [UInt8: String] = [48: "⁰", 49: "¹", 50: "²", 51: "³", 52: "⁴", 53: "⁵", 54: "⁶", 55: "⁷", 56: "⁸", 57: "⁹", 43: "⁺", 45: "⁻"]
    /// Alone, without a colour, these two do nothing: the page shows them as words about a tag (`plain` in inline.mjs).
    private static let words: Set<String> = ["font", "span"]
    private static let tick = UInt8(ascii: "`"), wave = UInt8(ascii: "~"), open = UInt8(ascii: "<"), close = UInt8(ascii: ">")

    /// Of a question. The page shows it as it was typed, and in "What does <span> do?" the tag is the word that matters.
    static func own(_ text: String) -> String { text }

    /// Of an answer.
    static func text(_ text: String) -> String {
        guard text.utf8.contains(open) else { return text }
        let all = Array(text.utf8)
        var out: [UInt8] = [], at = 0, fence: (mark: UInt8, size: Int)?, code: Int?, high = false
        var opened: [String: [Bool]] = [:]          // by name, the last one at the end. True: it was shown, so its end is too
        out.reserveCapacity(all.count)
        while at < all.count {
            // One line after the other: a fence begins with one, and a tag ends in its own.
            let end = all[at...].firstIndex(of: 10) ?? all.count, line = all[at..<end], row = line.first { !blank($0) } == UInt8(ascii: "|")
            defer { if end < all.count { out.append(10) }; at = end + 1 }
            if line.allSatisfy(blank) { code = nil; high = false; opened = [:] }
            let bare = line.drop { blank($0) || $0 == close }, mark = bare.first ?? 0, size = run(bare, bare.startIndex)
            if let open = fence {
                if mark == open.mark, size >= open.size, bare.dropFirst(size).allSatisfy(blank) { fence = nil }
                out += line
                continue
            }
            if code == nil, [tick, wave].contains(mark), size >= 3, mark == wave || !bare.dropFirst(size).contains(tick) {
                fence = (mark, size)
                out += line
                continue
            }
            var i = line.startIndex
            while i < end {
                let byte = all[i]
                if byte == tick {
                    let size = run(line, i)
                    if code == size { code = nil } else if code == nil, closes(all, i + size, size) { code = size }
                    out += line[i..<(i + size)]
                    i += size
                } else if code == nil, byte == open, i == line.startIndex || all[i - 1] != UInt8(ascii: "\\"), let tag = tag(line[i...]) {
                    if tag.name == "br" { out.append(row ? 32 : 10) } else if tag.name == "sup" { high = !tag.closing }
                    if words.contains(tag.name) {
                        let shown = tag.closing ? opened[tag.name]?.popLast() ?? false : tag.bare
                        if !tag.closing { opened[tag.name, default: []].append(shown) }
                        if shown { out += line[i..<tag.end] }
                    }
                    i = tag.end
                } else {
                    if high, code == nil, let up = raised[byte] { out += Array(up.utf8) } else { out.append(byte) }
                    i += 1
                }
            }
        }
        return String(decoding: out, as: UTF8.self)
    }

    private static func blank(_ byte: UInt8) -> Bool { byte == 32 || byte == 9 || byte == 13 }

    /// How often the sign at `start` stands there in a row.
    private static func run(_ line: ArraySlice<UInt8>, _ start: Int) -> Int { start < line.endIndex ? line[start...].prefix { $0 == line[start] }.count : 0 }

    /// Backticks without an end in the same paragraph are only backticks.
    private static func closes(_ all: [UInt8], _ start: Int, _ size: Int) -> Bool {
        var at = start, empty = false
        while at < all.count {
            if all[at] == tick {
                let found = run(all[...], at)
                if found == size { return true }
                at += found
                empty = false
                continue
            }
            if all[at] == 10 { if empty { return false }; empty = true } else if !blank(all[at]) { empty = false }
            at += 1
        }
        return false
    }

    /// `bare`: nothing but its name.
    private static func tag(_ rest: ArraySlice<UInt8>) -> (name: String, closing: Bool, bare: Bool, end: Int)? {
        var at = rest.startIndex + 1
        let closing = at < rest.endIndex && rest[at] == UInt8(ascii: "/")
        if closing { at += 1 }
        let letters = rest[at...].prefix { (65...90).contains($0) || (97...122).contains($0) }, name = String(decoding: letters, as: UTF8.self).lowercased()
        guard tags.contains(name) else { return nil }
        // Behind the name a blank, a slash or the end. Another "<" before the end, or what cuts a table or begins code: it was no tag.
        let more = rest[letters.endIndex...].prefix(300)
        guard let stop = more.firstIndex(where: { [close, open, tick, UInt8(ascii: "|")].contains($0) }), more[stop] == close,
              stop == letters.endIndex || blank(more[letters.endIndex]) || more[letters.endIndex] == UInt8(ascii: "/") else { return nil }
        return (name, closing, more[..<stop].allSatisfy(blank), stop + 1)
    }
}
