import Foundation

/// The events that wait for the next batch of one view. What replaces something older in the page replaces it here already, so a page that is
/// slow for a moment gets one message instead of a thousand pieces. The order that the page relies on stays: new messages in their order, `path`
/// before everything that came after it, and sources before the message that names them.
struct ChatOutbox {
    private struct Entry {
        var place: Double
        var event: ChatEvent?                           // nil: only text for a message that the page has already
        var chat: String?
        var message = "", text = "", think = ""         // joined here and not in the event: that would copy the whole text for each piece
    }
    private var entries: [String: Entry] = [:]
    private var next = 0.0, front = 0.0
    var count: Int { entries.count }

    mutating func add(_ event: ChatEvent) {
        next += 1
        let chat = event.chat, name = chat ?? ""
        func last(_ key: String) { entries[key] = Entry(place: next, event: event, chat: chat) }       // the newest state counts, at its time
        switch event {
        case .omlx: last("omlx")
        case .key: last("key")
        case .searchKey: last("searchKey")
        case .prefs: last("prefs")
        case .voice: last("voice")
        case .show: last("show")
        case .window: last("window")
        case .chat: last("chat \(name)")
        case .live: last("live \(name)")
        case .room: last("room \(name)")
        case .draft: last("draft \(name)")
        case .level: last("level \(name)")
        case .file(let file): last("file \(name) \(file.id)")
        case .chatGone:
            entries = entries.filter { $0.value.chat != name }
            last("chat \(name)")
        case .path:
            forgetSnapshot(of: name)
            last("path \(name)")
        case .message(_, let message):
            let key = "message \(name) \(message.id)"
            entries[key] = Entry(place: entries[key]?.place ?? next, event: event, chat: chat, message: message.id)
        case .text(_, let message, let add): piece(name, message) { $0.text += add }
        case .think(_, let message, let add): piece(name, message) { $0.think += add }
        case .sources(_, let new):
            let key = "sources \(name)"
            var all: [Int: ChatSource] = [:]
            if case .sources(_, let old)? = entries[key]?.event { old.forEach { all[$0.n] = $0 } }
            new.forEach { all[$0.n] = $0 }
            front -= 1
            let place = entries[key]?.place ?? entries["path \(name)"].map { $0.place + 0.5 } ?? front
            entries[key] = Entry(place: place, event: .sources(chat: name, all.values.sorted { $0.n < $1.n }), chat: chat)
        case .refused(_, let files):
            var all = files
            if case .refused(_, let old)? = entries["refused \(name)"]?.event { all = old + files }
            entries["refused \(name)"] = Entry(place: next, event: .refused(chat: name, files: all), chat: chat)
        case .heard(_, _, let final):
            // The words so far replace each other; a finished sentence stays, the next one begins after it.
            entries["heard \(name)"] = nil
            last(final ? "heard \(name) \(next)" : "heard \(name)")
        }
    }

    private mutating func piece(_ chat: String, _ message: String, _ add: (inout Entry) -> Void) {
        let key = "message \(chat) \(message)"
        add(&entries[key, default: Entry(place: next, event: nil, chat: chat, message: message)])
    }

    /// In their order, and empty afterwards.
    mutating func take() -> [ChatEvent] {
        defer { self = ChatOutbox() }
        return entries.values.sorted { $0.place < $1.place }.flatMap { entry -> [ChatEvent] in
            guard let event = entry.event else {
                let chat = entry.chat ?? ""
                return (entry.think.isEmpty ? [] : [.think(chat: chat, message: entry.message, add: entry.think)])
                    + (entry.text.isEmpty ? [] : [.text(chat: chat, message: entry.message, add: entry.text)])
            }
            guard case .message(let chat, .answer(var answer)) = event else { return [event] }
            answer.text += entry.text
            answer.thinking += entry.think
            return [.message(chat: chat, .answer(answer))]
        }
    }

    /// The view has just got the snapshot of this chat, and has no other one open.
    mutating func opened(_ chat: String) {
        forgetSnapshot(of: chat)
        entries = entries.filter { $0.value.chat == chat || $0.value.chat == nil || $0.value.event.map { !$0.onlyOpen } == true }
    }

    /// It was removed: what still waits must not bring it back.
    mutating func forget(file: String, of chat: String) {
        entries["file \(chat) \(file)"] = nil
        guard case .path(var snapshot)? = entries["path \(chat)"]?.event else { return }
        snapshot.files.removeAll { $0.id == file }
        entries["path \(chat)"]?.event = .path(snapshot)
    }

    /// Everything that a snapshot has in it. Spoken words and refused files are not.
    private mutating func forgetSnapshot(of chat: String) {
        entries = entries.filter { _, entry in
            guard entry.chat == chat else { return true }
            switch entry.event {
            case nil, .path, .message, .text, .think, .sources, .room, .file, .draft, .live: return false
            default: return true
            }
        }
    }
}
