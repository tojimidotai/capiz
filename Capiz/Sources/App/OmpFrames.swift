import Foundation

/// omp's output: bytes in, read frames out. One JSON object per line; a long one comes as a row of `rpc_chunk` lines, which are joined
/// here. What can't be read is left out and counted, never an error: omp may send things that Capiz does not know. Pure: no process, no disk.
struct OmpFrames {
    /// Lines and rows that were left out.
    private(set) var skipped = 0
    private let key: Data?

    /// `key`: omp's programs can print it. It is taken out here, once for the page, the disk and the errors. A short one is an ordinary
    /// word, see `CodeStore.withoutKey`.
    init(hiding key: String = "") {
        let written = try? JSONSerialization.data(withJSONObject: [key], options: .withoutEscapingSlashes)
        self.key = key.utf8.count < 12 ? nil : written?.dropFirst(2).dropLast(2)
    }

    private var line = Data()
    private var tooLong = false                 // the rest of this line is thrown away
    private var row: Row?

    private struct Row {
        var id: String, count: Int, size: Int
        var next = 0
        var data = Data()
    }

    /// Pieces of any size, in the order in which they came.
    mutating func take(_ bytes: Data) -> [[String: Any]] {
        var frames: [[String: Any]] = []
        bytes.withUnsafeBytes { (all: UnsafeRawBufferPointer) in
            var rest = all
            while let base = rest.baseAddress, let found = memchr(base, 0x0A, rest.count) {
                let length = UnsafeRawPointer(found) - base
                add(UnsafeRawBufferPointer(rebasing: rest[..<length]))
                rest = UnsafeRawBufferPointer(rebasing: rest[(length + 1)...])
                if let frame = endOfLine() { frames.append(frame) }
            }
            add(rest)
        }
        return frames
    }

    private mutating func add(_ part: UnsafeRawBufferPointer) {
        guard !tooLong else { return }
        if line.count + part.count < CodeLimit.line { line.append(contentsOf: part) } else { tooLong = true; line = Data() }
    }

    private mutating func endOfLine() -> [String: Any]? {
        defer { line.removeAll(keepingCapacity: true); tooLong = false }
        if !tooLong && line.isEmpty { return nil }
        guard !tooLong, let frame = object(line) else { skipped += 1; dropRow(); return nil }
        guard frame["type"] as? String == "rpc_chunk" else { dropRow(); return frame }
        return joined(frame)
    }

    /// Adds one piece. The whole frame when it was the last one.
    private mutating func joined(_ piece: [String: Any]) -> [String: Any]? {
        guard let id = piece["chunkId"] as? String, let index = CodeField.int(piece["index"]), let count = CodeField.int(piece["count"]),
              let size = CodeField.int(piece["byteLength"]), let data = (piece["data"] as? String).flatMap({ Data(base64Encoded: $0) })
        else { skipped += 1; row = nil; return nil }
        if index == 0 {
            dropRow()
            row = Row(id: id, count: count, size: size)
        }
        // A piece without its row belongs to one that was dropped, and counted, before.
        guard var now = row else { return nil }
        row = nil                               // so that `now.data` is not copied when it grows
        guard now.id == id, now.next == index, now.count == count, now.size == size, count > 0, size <= CodeLimit.joined,
              now.data.count + data.count <= size else { skipped += 1; return nil }
        now.data.append(data)
        now.next += 1
        if now.next < count { row = now; return nil }
        guard now.data.count == size, let frame = object(now.data), frame["type"] as? String != "rpc_chunk"
        else { skipped += 1; return nil }
        return frame
    }

    /// A row may not be interrupted.
    private mutating func dropRow() {
        if row != nil { skipped += 1; row = nil }
    }

    private func object(_ data: Data) -> [String: Any]? {
        var data = data
        if let key { while let found = data.range(of: key) { data.replaceSubrange(found, with: Data("[key]".utf8)) } }
        return ((try? JSONSerialization.jsonObject(with: data)) ?? (try? JSONSerialization.jsonObject(with: Self.mended(data)))) as? [String: Any]
    }

    /// JavaScript cuts a text in the middle of an emoji and writes the half that is left as `\ud83d`. Foundation refuses the whole line for
    /// that, and with it a question to the owner. Such a half becomes the sign for "not readable"; everything else stays.
    private static func mended(_ data: Data) -> Data {
        var bytes = [UInt8](data), at = 0
        let backslash = UInt8(ascii: "\\"), u = UInt8(ascii: "u")
        /// The four digits after a `\u` that begins here.
        func unit(_ at: Int) -> Int? {
            guard at + 5 < bytes.count, bytes[at] == backslash, bytes[at + 1] == u else { return nil }
            return Int(String(decoding: bytes[(at + 2)..<(at + 6)], as: UTF8.self), radix: 16)
        }
        while at + 1 < bytes.count {
            guard bytes[at] == backslash else { at += 1; continue }
            guard let first = unit(at) else { at += 2; continue }
            if 0xD800..<0xDC00 ~= first, let second = unit(at + 6), 0xDC00..<0xE000 ~= second { at += 12; continue }
            if 0xD800..<0xE000 ~= first { bytes.replaceSubrange((at + 2)..<(at + 6), with: "fffd".utf8) }
            at += 6
        }
        return Data(bytes)
    }
}
