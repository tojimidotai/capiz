import Foundation

/// Files on their way from a phone, piece by piece (`POST /api/file`). They are only in memory, and only until the last piece is there: then "Chat" takes the file
/// like one that was dropped on this Mac, with the same checks. One at a time for each phone. Main thread only.
final class PhoneParcels {
    enum Limit { static let piece = 1 << 20, size = ChatLimit.fileBytes, seconds = 90.0 }
    enum Step: Equatable { case more(Int), whole(Data) }
    /// `restart`: Capiz knows nothing of the pieces before this one, so the phone begins again.
    enum Problem: Error { case bad, restart }
    struct Head: Equatable {
        var id: String, chat: String, name: String
        var size: Int
    }
    private struct Parcel { var head: Head; var data = Data(); var last: TimeInterval }
    private var open: [String: Parcel] = [:]                // by phone

    var isEmpty: Bool { open.isEmpty }
    func isFor(_ chat: String) -> Bool { open.values.contains { $0.head.chat == chat } }

    /// Reads one request: exactly these keys, and nothing that is not what it should be.
    static func read(_ body: [String: Any]) throws -> (head: Head, at: Int, piece: Data) {
        guard body.count == 6, let id = body["upload"] as? String, let chat = body["chat"] as? String, let name = body["name"] as? String, let words = body["base64"] as? String,
              let size = CodeField.int(body["size"]), let at = CodeField.int(body["at"]),
              (16...40).contains(id.utf8.count), id.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 }),
              ChatField.id.accepts(chat), (1...800).contains(name.utf8.count), !name.utf8.contains(where: { $0 == 0 || $0 == 47 }), (1...Limit.size).contains(size),
              let piece = Data(base64Encoded: words), (1...Limit.piece).contains(piece.count), at >= 0, at <= size - piece.count else { throw Problem.bad }
        return (Head(id: id, chat: chat, name: name, size: size), at, piece)
    }

    /// A piece can come twice, or again with a part of the next one: then the answer to the first one was lost. Only what is new counts.
    func put(_ piece: Data, at: Int, of head: Head, from phone: String, _ now: TimeInterval) throws -> Step {
        let goesOn = open[phone]?.head.id == head.id
        guard !goesOn || open[phone]?.head == head else { throw Problem.bad }
        guard goesOn || at == 0 else { throw Problem.restart }
        // Taken out, so that nothing is copied when it grows. An older one that never ended goes.
        var known = open.removeValue(forKey: phone)
        var parcel = goesOn ? known! : Parcel(head: head, last: now)
        known = nil
        guard at <= parcel.data.count else { throw Problem.restart }
        parcel.data.append(piece.dropFirst(parcel.data.count - at))
        if parcel.data.count == head.size { return .whole(parcel.data) }
        parcel.last = now
        open[phone] = parcel
        return .more(parcel.data.count)
    }

    /// What nobody goes on with.
    func forget(before now: TimeInterval) { open = open.filter { now - $0.value.last < Limit.seconds } }
    func forget(phone: String) { open[phone] = nil }
    func forgetAll() { open = [:] }
}
