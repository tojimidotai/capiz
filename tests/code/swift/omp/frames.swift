import Foundation

func data(_ frame: [String: Any]) -> Data { try! JSONSerialization.data(withJSONObject: frame) }
func line(_ frame: [String: Any]) -> Data { data(frame) + Data([0x0A]) }
func same(_ a: [[String: Any]], _ b: [[String: Any]]) -> Bool { (a as NSArray).isEqual(b) }

/// The same rows of `rpc_chunk` that omp makes.
func pieces(_ whole: Data, size: Int, id: String = "rpc-1", change: ((Int, inout [String: Any]) -> Void)? = nil) -> [Data] {
    let count = (whole.count + size - 1) / size
    return (0..<count).map { n in
        var piece: [String: Any] = ["type": "rpc_chunk", "chunkId": id, "index": n, "count": count, "byteLength": whole.count,
                                    "data": whole[(n * size)..<min(whole.count, (n + 1) * size)].base64EncodedString()]
        change?(n, &piece)
        return line(piece)
    }
}

func framesTests() {
    func all(_ bytes: Data) -> ([[String: Any]], Int) {
        var frames = OmpFrames()
        let out = frames.take(bytes)
        return (out, frames.skipped)
    }
    let one: [String: Any] = ["type": "notice", "message": "Grüße 👋 \u{2028} a\nb"], two: [String: Any] = ["type": "x", "n": 1, "list": [1, 2]]
    let bytes = line(one) + line(two) + Data("\n".utf8) + line(one)

    check(same(all(bytes).0, [one, two, one]) && all(bytes).1 == 0, "frames: several lines at once")
    var slow = OmpFrames(), got: [[String: Any]] = []
    for byte in bytes { got += slow.take(Data([byte])) }
    check(same(got, [one, two, one]) && slow.skipped == 0, "frames: byte by byte")
    check(same(all(line(one) + data(two)).0, [one]), "frames: a line without its end is not a frame yet")

    let rubbish = Data("this is not JSON\n[1,2]\n\"text\"\n".utf8) + Data([0x7B, 0x22, 0x61, 0x22, 0x3A, 0x22, 0xFF, 0xFE, 0x22, 0x7D, 0x0A])
    let (kept, skipped) = all(line(one) + rubbish + line(two))
    check(same(kept, [one, two]) && skipped == 4, "frames: rubbish between good lines, \(kept.count) kept, \(skipped) skipped")
    let deep = Data((String(repeating: "[", count: 100_000) + "\n").utf8)
    check(same(all(deep + line(two)).0, [two]), "frames: a line that is nested without end")

    // Half an emoji: omp cuts the title of a question by length, and JavaScript writes the half that is left as an escape.
    func raw(_ text: String) -> Data { Data((text + "\n").utf8) }
    let half = raw(#"{"type":"extension_ui_request","id":"q1","method":"select","approval":true,"title":"Allow tool: bash\nCommand: echo \ud83d…","options":["Approve","Deny"]}"#)
    let (cutTitle, lost) = all(half + line(two))
    check(cutTitle.count == 2 && lost == 0 && cutTitle.first?["title"] as? String == "Allow tool: bash\nCommand: echo \u{FFFD}…", "frames: a question with half an emoji in its title \(cutTitle.first ?? [:])")
    check(all(raw(#"{"a":"\ud83d\ude00 \ude00\ud83d \\ud83d \ud83dx \u00fc"}"#)).0.first?["a"] as? String == "\u{1F600} \u{FFFD}\u{FFFD} \\ud83d \u{FFFD}x ü", "frames: whole ones stay, halves are replaced")
    check(all(raw(#"{"a":"\ud83"#)).1 == 1 && all(raw(#"{"a":"\ud83d"#)).1 == 1, "frames: a broken line stays broken")
    let halfInPieces = pieces(Data(half.dropLast()), size: 40).reduce(Data(), +)
    check(all(halfInPieces).0.count == 1 && all(halfInPieces).1 == 0, "chunks: half an emoji")

    // The key: as it is, with the letters that JSON writes in another way, and in a frame that comes in pieces.
    let key = "sk-\"7f3a\\/91c2\"", printed: [String: Any] = ["type": "x", "text": "KEY=\(key)\nand \(key)", "n": 1]
    let hidden: [String: Any] = ["type": "x", "text": "KEY=[key]\nand [key]", "n": 1]
    let plain = try! JSONSerialization.data(withJSONObject: printed, options: .withoutEscapingSlashes)      // as omp writes it
    var clean = OmpFrames(hiding: key), short = OmpFrames(hiding: "port")
    check(same(clean.take(plain + Data([0x0A]) + pieces(plain, size: 20).reduce(Data(), +)), [hidden, hidden]), "frames: without the key")
    check(same(short.take(line(["type": "port"])), [["type": "port"]]), "frames: a short key is an ordinary word")

    // 1 MiB with its end is the longest line that omp may send.
    func sized(_ size: Int) -> Data {
        let empty = line(["type": "y", "text": ""]).count
        return line(["type": "y", "text": String(repeating: "x", count: size - empty)])
    }
    check(all(sized(1 << 20)).0.count == 1, "frames: a line of 1 MiB")
    let long = all(sized(1 << 20 + 1) + line(two))
    check(same(long.0, [two]) && long.1 == 1, "frames: a longer line is left out, the next one counts")

    let big: [String: Any] = ["type": "big", "text": String(repeating: "Grüße ", count: 5_000)], whole = data(big)
    let row = pieces(whole, size: 1_000)
    check(same(all(line(one) + row.reduce(Data(), +) + line(two)).0, [one, big, two]), "chunks: joined, at their place")
    check(same(all(pieces(whole, size: whole.count).reduce(Data(), +)).0, [big]), "chunks: a row of one")
    func broken(_ what: String, _ lines: [Data], skipped: Int = 1, _ expected: [[String: Any]] = []) {
        let (out, count) = all(lines.reduce(Data(), +) + row.reduce(Data(), +) + line(two))
        check(same(out, expected + [big, two]) && count == skipped, "chunks: \(what): \(out.count) frames, \(count) skipped")
    }
    broken("a piece is missing", Array(row[..<3] + row[4...]))
    broken("a piece comes twice", Array(row[..<3] + row[2...]))
    broken("interrupted", Array(row[..<3]) + [line(one)] + Array(row[3...]), [one])
    broken("interrupted by rubbish", Array(row[..<3]) + [Data("?\n".utf8)] + Array(row[3...]), skipped: 2)
    broken("cut off by the next row", Array(row[..<3]))
    broken("two rows mixed", [row[0]] + [pieces(whole, size: 1_000, id: "rpc-2")[1]] + Array(row[1...]))
    broken("wrong length", pieces(whole, size: 1_000) { _, p in p["byteLength"] = whole.count - 1 })
    broken("too short", pieces(whole, size: 1_000) { _, p in p["byteLength"] = whole.count + 1 })
    broken("no base64", pieces(whole, size: 1_000) { n, p in if n == 2 { p["data"] = "%%%" } })
    broken("count 0", pieces(whole, size: whole.count) { _, p in p["count"] = 0 })
    broken("negative length", pieces(whole, size: whole.count) { _, p in p["byteLength"] = -1 })
    broken("wrong types", pieces(whole, size: whole.count) { _, p in p["index"] = "0" })
    broken("larger than 64 MiB", pieces(whole, size: whole.count) { _, p in p["byteLength"] = 64 << 20 + 1; p["count"] = 90 })
    broken("a row in a row", pieces(Data(row[0].dropLast()), size: 400))

    // The largest frame that omp may send, in pieces of 256 KB as the reader gets them.
    let shell = data(["type": "huge", "text": ""]).count
    let huge = data(["type": "huge", "text": String(repeating: "h", count: 64 << 20 - shell)])
    let stream = pieces(huge, size: 700_000).reduce(Data(), +), clock = Date()
    var frames = OmpFrames(), found: [[String: Any]] = []
    for at in stride(from: 0, to: stream.count, by: 256 << 10) { found += frames.take(stream[at..<min(stream.count, at + 256 << 10)]) }
    check(huge.count == 64 << 20 && (found.first?["text"] as? String)?.utf8.count == 64 << 20 - shell, "chunks: a frame of 64 MiB")
    check(-clock.timeIntervalSinceNow < 5, "chunks: 64 MiB took \(-clock.timeIntervalSinceNow) s")
    print(String(format: "  64 MiB joined in %.2f s", -clock.timeIntervalSinceNow))
}
