import Darwin
import Foundation

/// What the "Chat" section keeps below `<data>/chat`: settings, and the chats with everything that was said. A message is a line that is added and never
/// changed; every other file is replaced as a whole (`CodeDisk`). So Capiz can end at any moment: what is on the disk is always the state before or after one
/// step, and `load` finishes a step that was cut in the middle.
/// A temporary chat has all of this in memory (`ChatHeld`) and only its files in `tmp.noindex`, which is emptied at every start before anything is read.
/// Main thread only, but for the search, which only reads. Nothing here writes a log line.
final class ChatStore: ChatStoring {
    let folder: URL
    private let withoutKey: (String) -> String

    private var kept: [String: ChatKept] = [:]
    private var logs: [String: ChatLog] = [:]               // only of chats that were opened
    private var fileLists: [String: ChatFileList] = [:]
    private var sourceLists: [String: ChatSourceList] = [:]
    private var held: [String: ChatHeld] = [:]              // the temporary chats, and only those
    /// The answer that is being written now. An answer without an end that is not here was cut off by the end of Capiz.
    private var live: [String: String] = [:]
    /// Chats whose answer has ended and could not be stored: `running.json` has the only copy.
    private var unsaved: Set<String> = []
    private var loaded = false                              // before that, a value that was just read is not written again

    private var ticket: ChatTicket?
    private var mending: Set<String> = []
    private let mender = DispatchQueue(label: "chat.search.mend", qos: .utility)

    /// `data` is the data folder of this copy of Capiz.
    init(data: URL, withoutKey: @escaping (String) -> String) {
        folder = data.appendingPathComponent("chat", isDirectory: true)
        self.withoutKey = withoutKey
        if CodeDisk.folder(folder) {
            ChatStore.remove(work)
            ChatStore.remove(folder.appendingPathComponent("tmp"))      // the same folder of an earlier version, which Spotlight looked into
            for name in ["chats", "tmp.noindex", "cache.noindex"] { CodeDisk.folder(folder.appendingPathComponent(name)) }
            for name in ["tmp.noindex", "cache.noindex"] {
                ChatStore.keepOutOfBackup(folder.appendingPathComponent(name))
            }
            loadPrefs()
            loadChats()
        }
        loaded = true
    }

    /// Emptied at every start. Spotlight and backups leave it alone: what is in it is meant to go.
    private var work: URL { folder.appendingPathComponent("tmp.noindex", isDirectory: true) }
    private var chatsFolder: URL { folder.appendingPathComponent("chats", isDirectory: true) }

    // MARK: - Settings

    private var prefsFile: URL { folder.appendingPathComponent("prefs.json") }

    var prefs = ChatPrefs() { didSet { if loaded, prefs != oldValue { prefs = clean(prefs) ?? oldValue; savePrefs() } } }
    /// Not one of the page's settings, but in the same file.
    var frame: [Double]? {
        didSet {
            if !ChatStore.isFrame(frame) { frame = nil }
            if loaded, frame != oldValue { savePrefs() }
        }
    }
    private static func isFrame(_ frame: [Double]?) -> Bool { frame.map { $0.count == 4 && $0.allSatisfy(\.isFinite) } ?? true }

    /// What a value of the file must be. The others are only texts.
    private static let prefsRules: [String: ChatField] = [
        "thinking": .level, "textSize": .oneOf(ChatLimit.textSizes), "language": .languageOrEmpty, "voice": .code(.ascii(0...200)), "rate": .number(0...1), "searchFirst": .service
    ]

    private func loadPrefs() {
        guard let file = ChatStore.object(prefsFile) else { return }
        let good = file.filter { name, value in ChatStore.prefsRules[name]?.accepts(value) ?? true }
        prefs = ChatStore.read(ChatPrefs.self, good, over: ChatPrefs().json) ?? ChatPrefs()
        frame = file["frame"] as? [Double]
    }

    private func savePrefs() {
        guard var file = prefs.json as? [String: Any] else { return }
        file["frame"] = frame
        write(file, over: prefsFile, names: ChatStore.names(prefs).union(["frame"]))
    }

    // MARK: - Chats

    var chats: [ChatMeta] {
        kept.values.map(\.meta).sorted { ($0.updated, $0.created, $0.id) > ($1.updated, $1.created, $1.id) }
    }

    func chat(_ id: String) -> ChatMeta? { kept[id]?.meta }

    /// Checked each time: a link that somebody put in the place of a folder must not lead out of `D/chat`.
    func folder(_ chat: String) -> URL? {
        guard kept[chat] != nil else { return nil }
        guard held[chat] != nil else { return ChatStore.folder(chat, in: chatsFolder) }
        let place = heldFolder(chat), isNew = !ChatStore.exists(place)
        guard ChatStore.isFolder(folder), CodeDisk.folder(work), CodeDisk.folder(place) else { return nil }
        if isNew { ChatStore.keepOutOfBackup(place) }
        return place
    }
    private func heldFolder(_ chat: String) -> URL { work.appendingPathComponent("t-\(chat)", isDirectory: true) }

    fileprivate static func folder(_ chat: String, in chats: URL) -> URL? {
        let place = chats.appendingPathComponent(chat, isDirectory: true)
        return isFolder(chats.deletingLastPathComponent()) && isFolder(chats) && isFolder(place) ? place : nil
    }

    func create(window: Bool) -> Result<ChatMeta, ChatError> {
        let model = prefs.model, thinking = prefs.thinking
        // There can be two: one from a small window that was closed with words in it. That one comes first.
        let empties = window ? [] : chats.filter { $0.empty && !$0.window && $0.temporary != true }
        if var old = empties.first(where: { !$0.draft.isEmpty || $0.files + $0.pictures > 0 }) ?? empties.first, folder(old.id) != nil {
            if !model.isEmpty { old.model = model }
            old.thinking = thinking
            save(old)
            return .success(kept[old.id]?.meta ?? old)
        }
        let id = newId(), now = ChatStore.now()
        let new = ChatKept(meta: ChatMeta(id: id, window: window, model: model, thinking: thinking, created: now, updated: now), items: 0)
        // Made in `tmp.noindex` and moved as a whole: there is never half a chat.
        let made = work.appendingPathComponent("new-\(id)", isDirectory: true)
        guard ChatStore.isFolder(folder), CodeDisk.folder(work), CodeDisk.folder(chatsFolder), CodeDisk.folder(made),
              CodeDisk.folder(made.appendingPathComponent("files")), CodeDisk.folder(made.appendingPathComponent("web")),
              let clean = clean(new), write(clean, to: made), rename(made.path, chatsFolder.appendingPathComponent(id).path) == 0 else {
            ChatStore.remove(made)
            return .failure(ChatError(.no_space))
        }
        kept[id] = clean
        return .success(clean.meta)
    }

    private func newId() -> String {
        var id = ""
        repeat { id = "c-" + UUID().uuidString.lowercased().prefix(8) } while kept[id] != nil || ChatStore.exists(chatsFolder.appendingPathComponent(id))
        return id
    }

    func createTemporary() -> ChatMeta {
        if var old = chats.first(where: { $0.temporary == true && $0.empty && $0.files + $0.pictures == 0 && $0.draft.allSatisfy(\.isWhitespace) }) {
            (old.model, old.thinking) = (prefs.model.isEmpty ? old.model : prefs.model, prefs.thinking)
            save(old)
            return kept[old.id]?.meta ?? old
        }
        let id = newId(), now = ChatStore.now()
        let new = ChatKept(meta: ChatMeta(id: id, temporary: true, model: prefs.model, thinking: prefs.thinking, created: now, updated: now), items: 0)
        (kept[id], held[id], logs[id], fileLists[id], sourceLists[id]) = (new, ChatHeld(), ChatLog(Data()), ChatFileList(), ChatSourceList())
        return new.meta
    }

    /// Made in `tmp.noindex` and moved as a whole, as a new chat. Its files are only moved, so they need no room, and they go back if anything fails.
    func keep(_ chat: String) -> ChatError? {
        guard var new = kept[chat] else { return ChatError(.gone) }
        guard let old = held[chat] else { return nil }
        new.meta.temporary = nil
        let made = work.appendingPathComponent("new-\(chat)", isDirectory: true), web = made.appendingPathComponent("web", isDirectory: true)
        let files = made.appendingPathComponent("files", isDirectory: true), own = heldFolder(chat).appendingPathComponent("files", isDirectory: true)
        func isWritten() -> Bool {
            guard ChatStore.isFolder(folder), CodeDisk.folder(work), CodeDisk.folder(chatsFolder), ChatStore.remove(made), CodeDisk.folder(made), CodeDisk.folder(web),
                  old.items.isEmpty || CodeDisk.write(data: old.items, to: itemsFile(made)), old.running.map({ CodeDisk.write($0, to: runningFile(made)) }) ?? true,
                  old.pages.allSatisfy({ CodeDisk.write(data: Data($1.utf8), to: web.appendingPathComponent("\($0).txt")) }),
                  old.pictures.allSatisfy({ n, all in ChatStore.write(all, n, in: web) }),
                  write(sourceList(chat), to: made), write(fileList(chat), to: made), write(new, to: made) else { return false }
            return ChatStore.isFolder(own) ? rename(own.path, files.path) == 0 : CodeDisk.folder(files)
        }
        guard isWritten(), rename(made.path, chatsFolder.appendingPathComponent(chat).path) == 0 else {
            if ChatStore.isFolder(own) || !ChatStore.isFolder(files) || rename(files.path, own.path) == 0 || fileList(chat).files.isEmpty { ChatStore.remove(made) }
            return ChatError(.no_space)
        }
        (kept[chat], held[chat]) = (new, nil)
        ChatStore.remove(heldFolder(chat))
        return nil
    }

    @discardableResult func save(_ chat: ChatMeta) -> ChatError? {
        guard let old = kept[chat.id] else { return ChatError(.gone) }
        var new = old
        new.meta = chat
        // The mark of a small window can only be taken off.
        (new.meta.empty, new.meta.window, new.meta.files, new.meta.pictures) = (old.meta.empty, old.meta.window && chat.window, old.meta.files, old.meta.pictures)
        new.meta.temporary = old.meta.temporary
        // An end that does not exist would hide everything that was said.
        if new.meta.leaf != old.meta.leaf, new.meta.leaf.flatMap({ log(chat.id)?.nodes[$0] }) == nil { new.meta.leaf = old.meta.leaf }
        return new == old ? nil : put(new)
    }

    func delete(_ chat: String) -> Bool {
        guard CodeField.id.accepts(chat) else { return true }
        guard ChatStore.isFolder(folder), ChatStore.isFolder(chatsFolder) else { return false }
        // Moved away first: if Capiz ends in the middle, no half chat is left, and the next start removes the rest.
        let place = held[chat] == nil ? chatsFolder.appendingPathComponent(chat) : heldFolder(chat), away = work.appendingPathComponent("deleted-\(chat)")
        if ChatStore.exists(place) {
            guard ChatStore.remove(away), CodeDisk.folder(work), rename(place.path, away.path) == 0 else { return false }
        }
        (kept[chat], held[chat], logs[chat], fileLists[chat], sourceLists[chat], live[chat]) = (nil, nil, nil, nil, nil, nil)
        unsaved.remove(chat)
        return ChatStore.remove(away)
    }

    /// Writes the meta, and keeps it only if that worked.
    private func put(_ new: ChatKept) -> ChatError? {
        let isHeld = held[new.meta.id] != nil, place = isHeld ? nil : folder(new.meta.id)
        guard isHeld || place != nil else { return ChatError(.gone) }
        guard let new = clean(new), place.map({ write(new, to: $0) }) ?? true else { return ChatError(.no_space) }
        kept[new.meta.id] = new
        return nil
    }

    private func write(_ kept: ChatKept, to place: URL) -> Bool {
        guard let file = kept.json as? [String: Any] else { return false }
        return write(file, over: place.appendingPathComponent("meta.json"), names: ChatStore.names(kept.meta).union(ChatKept.names))
    }

    // MARK: - Reading at the start

    /// Reads only the metas. The messages of a chat are read here only if its last step was cut off.
    private func loadChats() {
        struct Found { var kept: ChatKept?; var size = 0; var running = false }
        let names = ((try? FileManager.default.contentsOfDirectory(atPath: chatsFolder.path)) ?? []).filter(CodeField.id.accepts)
        guard ChatStore.isFolder(chatsFolder), !names.isEmpty else { return }
        var found = [Found?](repeating: nil, count: names.count)
        let place = chatsFolder
        found.withUnsafeMutableBufferPointer { found in
            let all = SharedSlots(found)
            DispatchQueue.concurrentPerform(iterations: names.count) { i in
                guard let chat = ChatStore.folder(names[i], in: place) else { return }
                all.slots[i] = Found(kept: ChatStore.meta(names[i], chat), size: CodeDisk.size(chat.appendingPathComponent("items.jsonl")) ?? 0,
                                     running: ChatStore.exists(chat.appendingPathComponent("running.json")))
            }
        }
        for (id, one) in zip(names, found) {
            // Without a meta and without a message there is nothing to show. It stays where it is.
            guard let one, one.kept != nil || one.size > 0 else { continue }
            let meta = one.kept ?? ChatKept(meta: ChatMeta(id: id, model: prefs.model, thinking: prefs.thinking, created: 0, updated: 0))
            kept[id] = meta
            if one.kept == nil || one.running || meta.open == true || meta.items != one.size || meta.meta.empty != (one.size == 0) { _ = log(id) }
            guard kept[id]?.meta.empty == true else { continue }
            if one.kept == nil { kept[id] = nil; continue }
            // Capiz ended with a small window open: what was written there goes on in the main page.
            guard meta.meta.window, one.size == 0 else { continue }
            if meta.meta.files + meta.meta.pictures == 0, meta.meta.draft.allSatisfy(\.isWhitespace) { _ = delete(id) } else { kept[id]?.meta.window = false }
        }
    }

    /// The name of the folder counts, not the id in the file: it can be a copy that somebody made in the Finder.
    private static func meta(_ id: String, _ place: URL) -> ChatKept? {
        guard let data = CodeDisk.read(place.appendingPathComponent("meta.json")) else { return nil }
        // What stands on the disk is no temporary chat, whatever the file says.
        if var kept = try? JSONDecoder().decode(ChatKept.self, from: data) { (kept.meta.id, kept.meta.temporary) = (id, nil); return kept }
        guard var file = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        (file["id"], file["temporary"]) = (id, nil)
        return read(ChatKept.self, file, over: ChatKept(meta: ChatMeta(id: id, model: "", thinking: "low", created: 0, updated: 0)).json)
    }

    // MARK: - Messages

    private func itemsFile(_ place: URL) -> URL { place.appendingPathComponent("items.jsonl") }
    private func runningFile(_ place: URL) -> URL { place.appendingPathComponent("running.json") }

    private func log(_ chat: String) -> ChatLog? {
        if let log = logs[chat] { return log }
        return folder(chat).map { load(chat, $0) }
    }

    /// Reads the messages and finishes what was cut off: half a line, an answer that was being written, a meta that does not know the last message.
    /// If the disk is full, that is tried again at the next call, and nothing is added until then.
    private func load(_ chat: String, _ place: URL) -> ChatLog {
        let file = itemsFile(place)
        var data = Data()
        if ChatStore.exists(file) {
            // A link, or a file that can't be read now: that must not look like an empty chat.
            guard let size = CodeDisk.size(file), let read = CodeDisk.read(file), read.count >= size else { return ChatLog(Data(), whole: false) }
            data = read
        }
        var log = ChatLog(data)
        log.finishLine(file, data)
        let late = CodeDisk.read(runningFile(place)).flatMap { ChatLog.message($0) }
        for answer in halfAnswers(log, data, late, running: live[chat]) where log.whole {
            if let answer = clean(answer) { log.append(answer, to: file) } else { log.whole = false }
        }
        guard log.whole, let old = kept[chat] else { return log }
        let new = finished(old, log, data)
        guard new == old || put(new) == nil else { log.whole = false; return log }
        if live[chat] == nil { unlink(runningFile(place).path) }
        logs[chat] = log
        return log
    }

    /// Answers that nobody writes any more, as they are kept from now on.
    private func halfAnswers(_ log: ChatLog, _ data: Data, _ late: ChatMessage?, running: String?) -> [ChatMessage] {
        var late = late.flatMap { $0.role == .model && $0.id != running ? $0 : nil }, out: [ChatMessage] = []
        for id in log.order {
            guard let node = log.nodes[id], node.role == .model, !node.gone, id != running, let old = ChatLog.message(data[node.place]) else { continue }
            var answer = old
            if let new = late, new.id == id {
                // One that went on has an end in its line and more text in `running.json`.
                if new.text.utf16.count > old.text.utf16.count || !node.ended && new.text.utf16.count == old.text.utf16.count { answer = new }
                late = nil
            }
            if !node.ended || answer != old { answer.parent = node.parent; out.append(answer.closed()) }
        }
        if let late, log.nodes[late.id] == nil, !late.text.isEmpty || late.thinking?.isEmpty == false { out.append(late.closed()) }
        return out
    }

    /// The meta as it would be if Capiz had not ended between the line of a message and the meta.
    private func finished(_ old: ChatKept, _ log: ChatLog, _ data: Data) -> ChatKept {
        var new = old
        new.next = max(old.next, log.topMessage)
        guard old.items != log.end || old.open == true && live[old.meta.id] == nil || old.meta.empty != log.order.isEmpty else { return new }
        new.items = log.end
        new.open = live[old.meta.id] == nil ? nil : true
        let shown = log.order.filter { log.nodes[$0]?.gone == false }
        // Without messages a chat that had some stays in the list, so that it does not disappear without a word.
        guard let last = shown.last, let newest = log.nodes[last] else { return new }
        new.meta.empty = false
        new.meta.window = false
        let known = old.items ?? (old.meta.leaf == nil ? 0 : log.end)
        if log.nodes[last]!.first >= known { new.meta.leaf = last }
        if let leaf = new.meta.leaf, let node = log.nodes[leaf] {
            if node.gone { new.meta.leaf = node.parent ?? last }
        } else {
            new.meta.leaf = last
        }
        // `data` does not have the lines that `load` has just added.
        let first = shown.first.flatMap { log.nodes[$0] }.flatMap { $0.place.upperBound <= data.count ? ChatLog.message(data[$0.place]) : nil }
        if new.meta.title.isEmpty, let first, first.role == .user { new.meta.title = ChatText.line(ChatPlain.own(first.text), ChatLimit.title) }
        if new.meta.created == 0 { new.meta.created = first?.at ?? newest.at }
        new.meta.updated = max(old.meta.updated, newest.at)
        return new
    }

    func nextMessage(_ chat: String) -> String {
        _ = log(chat)
        guard var new = kept[chat] else { return "" }
        new.next += 1
        // With a full disk the number still counts until Capiz ends: nothing can be stored under it anyway.
        if put(new) != nil { kept[chat] = new }
        return "m-\(new.next)"
    }

    @discardableResult func append(_ message: ChatMessage, chat: String) -> ChatError? {
        let place = held[chat] == nil ? folder(chat) : nil, old = held[chat]
        guard CodeField.id.accepts(message.id), place != nil || old != nil, var log = log(chat), var new = kept[chat] else { return ChatError(.gone) }
        guard let message = clean(message) else { return ChatError(.no_space) }
        let before = log, isNew = log.nodes[message.id] == nil, runs = message.role == .model && message.end == nil && message.gone != true
        if live[chat] == message.id, !runs { unsaved.insert(chat) }        // until it is stored
        if let place {
            guard log.append(message, to: itemsFile(place)) else {
                if !before.fits(itemsFile(place)) { logs[chat] = nil }     // somebody else changed the file: read it again
                return ChatError(.no_space)
            }
        } else if let line = log.append(message) { held[chat]?.items += line } else { return ChatError(.no_space) }
        if isNew { new.meta.leaf = message.id }
        new.meta.empty = false
        new.meta.window = false
        new.meta.updated = ChatStore.now()
        new.items = log.end
        new.open = runs || live[chat].map { $0 != message.id } == true ? true : nil
        new.next = max(new.next, log.topMessage)
        if let error = put(new) {
            if let place { before.cut(itemsFile(place)) } else { held[chat] = old }
            return error
        }
        logs[chat] = log
        if runs { live[chat] = message.id } else if live[chat] == message.id { live[chat] = nil; unsaved.remove(chat) }
        if let place, let node = log.nodes[message.id] { ChatFinder.add(message, node, to: place) }
        return nil
    }

    func message(_ id: String, chat: String) -> ChatMessage? { log(chat).flatMap { read([id], $0, chat).first } }

    /// Every answer of the chat, also under a question that was changed, and those that are gone.
    func answers(_ chat: String) -> [ChatMessage] {
        guard let log = log(chat) else { return [] }
        return read(log.order.filter { log.nodes[$0]?.role == .model }, log, chat)
    }

    func path(_ chat: String, to message: String?) -> [ChatMessage] {
        guard let log = log(chat), let end = message ?? kept[chat]?.meta.leaf else { return [] }
        return read(log.path(end), log, chat)
    }

    private func read(_ ids: [String], _ log: ChatLog, _ chat: String) -> [ChatMessage] {
        let held = held[chat], file = held == nil ? folder(chat).flatMap { ChatLines(itemsFile($0)) } : nil
        return ids.compactMap { id in
            guard let node = log.nodes[id], var message = held.map({ ChatLog.message($0.items[node.place]) }) ?? file?.message(node.place), message.id == id else { return nil }
            message.parent = node.parent
            // Only if `load` could not store it: then it still must not look as if it was being written.
            return message.role == .model && message.end == nil && live[chat] != id ? message.closed() : message
        }
    }

    func versions(_ message: String, chat: String) -> ChatVersions {
        guard let log = log(chat), log.nodes[message] != nil else { return ChatVersions(at: 1, of: 1, ids: [message]) }
        let ids = log.versions(message)
        return ids.firstIndex(of: message).map { ChatVersions(at: $0 + 1, of: ids.count, ids: ids) } ?? ChatVersions(at: 1, of: 1, ids: [message])
    }

    func choose(_ message: String, chat: String) -> Bool {
        guard let log = log(chat), log.nodes[message]?.gone == false, var new = kept[chat] else { return false }
        if let leaf = new.meta.leaf, log.path(leaf).contains(message) { return true }
        new.meta.leaf = log.newest(below: message)
        // With a full disk it is chosen until Capiz ends: the owner must be able to read it.
        if put(new) != nil { kept[chat] = new }
        return true
    }

    func forget(_ message: String, chat: String) {
        guard let log = log(chat), let node = log.nodes[message], !node.gone, var old = self.message(message, chat: chat),
              node.role == .user || old.text.allSatisfy(\.isWhitespace) else { return }
        // With something below it, it stays a version: else nobody could get back to that.
        guard !log.order.contains(where: { log.nodes[$0]?.parent == message && log.nodes[$0]?.gone == false }) else { return }
        let updated = kept[chat]?.meta.updated
        old.gone = true
        let stored = append(old, chat: chat) == nil
        // A question whose answer found no room on the disk: it can't be taken back there either, but the way must not lead through it any more.
        guard stored || node.role == .user, var new = kept[chat] else { return }
        new.meta.leaf = node.parent
        new.meta.updated = updated ?? new.meta.updated
        if put(new) != nil { kept[chat] = new }
    }

    func running(_ message: ChatMessage?, chat: String) {
        if held[chat] != nil {
            live[chat] = message?.id
            held[chat]?.running = message.flatMap(clean)
            return
        }
        guard let log = log(chat), let place = folder(chat) else { return }
        guard let message else {
            live[chat] = nil
            // Then `load` stores it from there, as after a crash, as soon as there is room.
            if unsaved.remove(chat) != nil { logs[chat] = nil } else { unlink(runningFile(place).path) }
            return
        }
        // While an older half answer could not be stored yet, its text stands in this file.
        guard log.whole, message.role == .model, CodeField.id.accepts(message.id), let new = clean(message) else { return }
        live[chat] = message.id
        CodeDisk.write(new, to: runningFile(place))
    }

    // MARK: - Sources

    private func sourceList(_ chat: String) -> ChatSourceList {
        if let list = sourceLists[chat] { return list }
        guard let place = folder(chat) else { return ChatSourceList() }
        var list = ChatSourceList()
        let file = ChatStore.object(place.appendingPathComponent("sources.json")) ?? [:]
        let empty = ChatSource(n: 0, url: "", site: "", title: "", snippet: "", by: .search).json
        for case let one as [String: Any] in file["sources"] as? [Any] ?? [] {
            guard let source = ChatStore.read(ChatSource.self, one, over: empty), (1...ChatLimit.sourcesPerChat).contains(source.n), !source.url.isEmpty,
                  !list.sources.contains(where: { $0.n == source.n }) else { continue }
            list.sources.append(source)
        }
        list.sources.sort { $0.n < $1.n }
        list.earlier = file["earlier"] as? [String: Int] ?? [:]
        // Also if the file is lost: a mark in an old answer must never lead to another source.
        list.top = max(list.sources.last?.n ?? 0, log(chat)?.topSource ?? 0)
        sourceLists[chat] = list
        return list
    }

    private func put(_ list: ChatSourceList, chat: String) -> Bool {
        guard held[chat] != nil || folder(chat).map({ write(list, to: $0) }) == true else { return false }
        sourceLists[chat] = list
        return true
    }
    private func write(_ list: ChatSourceList, to place: URL) -> Bool {
        write(["sources": list.sources.map(\.json), "earlier": list.earlier], over: place.appendingPathComponent("sources.json"), names: ["sources", "earlier"])
    }

    func sources(_ chat: String) -> [ChatSource] { sourceList(chat).sources }
    func addresses(_ n: Int, chat: String) -> [String] {
        let list = sourceList(chat)
        return list.sources.filter { $0.n == n }.map(\.url) + list.earlier.filter { $0.value == n }.keys
    }

    func add(_ sources: [ChatSource], chat: String) -> [ChatSource] {
        guard held[chat] != nil || folder(chat) != nil else { return [] }
        let old = sourceList(chat)
        var list = old
        let numbers = sources.compactMap { source -> Int? in
            guard var new = clean(source) else { return nil }
            if let known = list.number(new.url) {
                // Another search service can know the day, or more of the text: of a page that can't be opened that is all there is.
                if let at = list.sources.firstIndex(where: { $0.n == known }) {
                    var old = list.sources[at]
                    if old.day == nil { old.day = new.day }
                    if new.snippet.utf16.count > old.snippet.utf16.count { old.snippet = new.snippet }
                    if old.title.isEmpty || old.title == old.site, !new.title.isEmpty { old.title = new.title }
                    list.sources[at] = old
                }
                return known
            }
            guard list.top < ChatLimit.sourcesPerChat else { return nil }
            list.top += 1
            new.n = list.top
            list.sources.append(new)
            return new.n
        }
        // With a full disk only the known ones have a number.
        let good = list.sources == old.sources || put(list, chat: chat) ? list : old
        return numbers.compactMap { n in good.sources.first { $0.n == n } }
    }

    /// The folder with what was read from the web. Not for temporary chats.
    private func web(_ chat: String) -> URL? {
        guard held[chat] == nil, let web = folder(chat)?.appendingPathComponent("web", isDirectory: true) else { return nil }
        return CodeDisk.folder(web) ? web : nil
    }

    @discardableResult func saveWebPage(_ page: ChatPage, n: Int, chat: String) -> ChatSource? {
        var list = sourceList(chat)
        guard let at = list.sources.firstIndex(where: { $0.n == n }) else { return nil }
        let whole = withoutKey(ChatText.whole(page.text)), text = ChatText.cut(whole, ChatLimit.webText)
        var new = list.sources[at]
        new.read = true
        new.cut = text.utf16.count < whole.utf16.count ? true : nil
        if !page.title.isEmpty { new.title = ChatText.line(page.title, ChatLimit.sourceTitle) }
        if !page.url.isEmpty { new.url = page.url; new.site = ChatText.site(page.url) }
        guard let new = clean(new) else { return nil }
        // The address before a redirect stays known, or the next search would give it a second number.
        if list.sources[at].url != new.url { list.earlier[list.sources[at].url] = n }
        list.sources[at] = new
        if held[chat] != nil { held[chat]?.pages[n] = text } else {
            guard let web = web(chat), CodeDisk.write(data: Data(text.utf8), to: web.appendingPathComponent("\(n).txt")) else { return nil }
        }
        return put(list, chat: chat) ? new : nil
    }

    func webText(_ n: Int, chat: String) -> String? {
        guard sourceList(chat).sources.contains(where: { $0.n == n && $0.read }) else { return nil }
        if let held = held[chat] { return held.pages[n] }
        return web(chat).flatMap { CodeDisk.read($0.appendingPathComponent("\(n).txt")) }.map { String(decoding: $0, as: UTF8.self) }
    }

    @discardableResult func saveWebPictures(_ pictures: [(alt: String, image: ChatImage)], n: Int, chat: String) -> ChatSource? {
        var list = sourceList(chat)
        guard let at = list.sources.firstIndex(where: { $0.n == n }) else { return nil }
        guard !pictures.isEmpty, list.sources[at].pictures?.isEmpty != false else { return list.sources[at] }
        let good = Array(pictures.prefix(ChatLimit.webPictures)), images = good.map(\.image)
        var new = list.sources[at]
        new.pictures = good.enumerated().map { ChatSourcePicture(k: $0 + 1, alt: ChatText.line($1.alt, ChatLimit.webPictureAlt), w: $1.image.w, h: $1.image.h) }
        guard let new = clean(new) else { return nil }
        list.sources[at] = new
        if held[chat] != nil { held[chat]?.pictures[n] = images; return put(list, chat: chat) ? new : nil }
        guard let web = web(chat), ChatStore.write(images, n, in: web) else { return nil }
        if put(list, chat: chat) { return new }
        ChatStore.remove(images.count, n, in: web)
        return nil
    }

    private static func webPicture(_ n: Int, _ k: Int, in web: URL) -> URL { web.appendingPathComponent("\(n)-\(k).jpg") }

    /// All of them or none.
    private static func write(_ pictures: [ChatImage], _ n: Int, in web: URL) -> Bool {
        for (i, picture) in pictures.enumerated() {
            if let data = Data(base64Encoded: picture.base64), CodeDisk.write(data: data, to: webPicture(n, i + 1, in: web)) { continue }
            remove(i, n, in: web)
            return false
        }
        return true
    }
    private static func remove(_ count: Int, _ n: Int, in web: URL) { for k in 0..<count { unlink(webPicture(n, k + 1, in: web).path) } }

    func webPicture(_ n: Int, _ k: Int, chat: String) -> ChatImage? {
        guard let known = sourceList(chat).sources.first(where: { $0.n == n })?.pictures?.first(where: { $0.k == k }), (1...ChatLimit.webPictures).contains(k) else { return nil }
        if let all = held[chat]?.pictures[n] { return k <= all.count ? all[k - 1] : nil }
        guard let data = web(chat).flatMap({ CodeDisk.read(ChatStore.webPicture(n, k, in: $0)) }) else { return nil }
        return ChatImage(mime: "image/jpeg", base64: data.base64EncodedString(), w: known.w, h: known.h)
    }

    // MARK: - Files

    private func fileList(_ chat: String) -> ChatFileList {
        if let list = fileLists[chat] { return list }
        guard let place = folder(chat) else { return ChatFileList() }
        var list = ChatFileList()
        let file = ChatStore.object(place.appendingPathComponent("files.json")) ?? [:]
        let empty = ChatFile(id: "", chat: chat, n: 0, name: "", kind: .document, size: 0, state: .failed).json
        for case var one as [String: Any] in file["files"] as? [Any] ?? [] {
            one["chat"] = chat
            guard let new = ChatStore.read(ChatFile.self, one, over: empty), CodeField.id.accepts(new.id), (1...ChatLimit.filesPerChat).contains(new.n),
                  !list.files.contains(where: { $0.id == new.id || $0.n == new.n }) else { continue }
            list.files.append(new)
        }
        list.files.sort { $0.n < $1.n }
        // Also if the file is lost: see `sourceList`.
        list.top = max(CodeField.int(file["top"]) ?? 0, list.files.last?.n ?? 0, log(chat)?.topFile ?? 0)
        fileLists[chat] = list
        count(list, chat)
        return list
    }

    private func put(_ list: ChatFileList, chat: String) -> Bool {
        guard held[chat] != nil || folder(chat).map({ write(list, to: $0) }) == true else { return false }
        fileLists[chat] = list
        count(list, chat)
        return true
    }
    private func write(_ list: ChatFileList, to place: URL) -> Bool {
        write(["files": list.files.map(\.json), "top": list.top], over: place.appendingPathComponent("files.json"), names: ["files", "top"])
    }

    /// If this can't be stored, it is made right when the files are read the next time.
    private func count(_ list: ChatFileList, _ chat: String) {
        guard var new = kept[chat] else { return }
        new.meta.pictures = list.files.filter { $0.kind == .picture }.count
        new.meta.files = list.files.count - new.meta.pictures
        if new != kept[chat], put(new) != nil { kept[chat] = new }
    }

    private func withSent(_ files: [ChatFile], _ chat: String) -> [ChatFile] {
        let sent = log(chat)?.files ?? []
        return files.map { var file = $0; file.sent = sent.contains(file.id); return file }
    }

    func files(_ chat: String) -> [ChatFile] { withSent(fileList(chat).files, chat) }

    @discardableResult func save(_ file: ChatFile) -> ChatFile? {
        guard CodeField.id.accepts(file.id), folder(file.chat) != nil, var new = clean(file) else { return nil }
        var list = fileList(file.chat)
        let known = list.files.firstIndex { $0.id == file.id }
        if let at = known {
            new.n = list.files[at].n
            list.files[at] = new
        } else {
            // One that has a number and is not here was removed while it was being read.
            guard file.n == 0, list.top < ChatLimit.filesPerChat else { return nil }
            list.top += 1
            new.n = list.top
            list.files.append(new)
        }
        if !put(list, chat: file.chat) {
            // With a full disk a file that failed is so until Capiz ends: a question must not wait for one that nobody reads any more.
            guard known != nil, new.state == .failed else { return nil }
            fileLists[file.chat] = list
        }
        return withSent([new], file.chat).first
    }

    func removeFile(_ id: String, chat: String) {
        var list = fileList(chat)
        guard list.files.contains(where: { $0.id == id }) else { return }
        list.files.removeAll { $0.id == id }
        _ = put(list, chat: chat)
    }

    // MARK: - Search

    @MainActor func find(_ text: String, limit: Int) async -> ChatHits? {
        ticket?.cancel()
        let mine = ChatTicket()
        ticket = mine
        if Task.isCancelled { return nil }
        let words = ChatFold.words(text), most = min(max(limit, 1), ChatLimit.hits)
        guard !words.isEmpty else { return ChatHits(hits: [], more: false) }
        let places = chats.filter { !$0.empty && $0.temporary != true }.map { ChatFinder.Chat(id: $0.id, leaf: $0.leaf) }, chatsFolder = chatsFolder
        let found = await withTaskCancellationHandler {
            await withCheckedContinuation { (done: CheckedContinuation<ChatFinder.Found?, Never>) in
                DispatchQueue.global(qos: .userInitiated).async {
                    done.resume(returning: ChatFinder.find(words, in: places, chatsFolder, limit: most, ticket: mine))
                }
            }
        } onCancel: { mine.cancel() }
        guard let found, !mine.isCancelled else { return nil }
        for stale in found.stale where mending.insert(stale.chat).inserted { mend(stale) }
        // A chat can be deleted or get another name while the search runs.
        let hits = found.hits.compactMap { hit -> ChatHit? in
            guard let title = kept[hit.chat]?.meta.title else { return nil }
            var hit = hit
            hit.title = title
            return hit
        }
        return ChatHits(hits: hits, more: found.more)
    }

    /// `search.txt` was missing or old, and the search has made it again. Written in the background; put in its place here, where messages are added too,
    /// and only if none was added meanwhile.
    private func mend(_ stale: ChatFinder.Stale) {
        let new = stale.place.appendingPathComponent("search.fresh"), file = stale.place.appendingPathComponent("search.txt"), items = itemsFile(stale.place)
        mender.async { [weak self] in
            let written = ChatStore.isFolder(stale.place) && CodeDisk.write(data: stale.text, to: new)
            DispatchQueue.main.async {
                self?.mending.remove(stale.chat)
                guard written else { return }
                if CodeDisk.size(items) != stale.covers || rename(new.path, file.path) != 0 { unlink(new.path) }
            }
        }
    }

    // MARK: - Small helpers

    /// Every text without the key, before it becomes JSON: there "/" can be written as "\/", and the key would not be found. nil: can't be stored.
    private func clean<T: CodeShape>(_ value: T) -> T? {
        let json = value.json
        guard !(json is NSNull) else { return nil }
        var texts: [String] = []
        ChatStore.collect(json, &texts)
        // Asked once for all of them: each call reads the key from the disk.
        let all = texts.joined(separator: "\0")
        return withoutKey(all) == all ? value : ChatStore.decode(T.self, ChatStore.change(json, withoutKey))
    }

    private static func collect(_ json: Any, _ texts: inout [String]) {
        if let text = json as? String { texts.append(text) }
        for one in json as? [Any] ?? [] { collect(one, &texts) }
        for one in (json as? [String: Any] ?? [:]).values { collect(one, &texts) }
    }

    private static func change(_ json: Any, _ how: (String) -> String) -> Any {
        if let text = json as? String { return how(text) }
        if let list = json as? [Any] { return list.map { change($0, how) } }
        return (json as? [String: Any])?.mapValues { change($0, how) } ?? json
    }

    /// Replaces a file. Keys that this Capiz does not know (`names` are the ones it knows) stay: a newer one wrote them and will look for them.
    /// A file that can't be understood is put aside, not lost.
    @discardableResult private func write(_ new: [String: Any], over file: URL, names: Set<String>) -> Bool {
        guard ChatStore.isFolder(folder) else { return false }
        var all: [String: Any] = [:]
        if let data = CodeDisk.read(file), !data.isEmpty {
            if let old = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] {
                all = old.filter { !names.contains($0.key) }
            } else {
                rename(file.path, file.deletingPathExtension().path + ".broken-\(ChatStore.now()).json")
            }
        }
        return CodeDisk.write(all.merging(new) { $1 }, to: file)
    }

    private static func names<T>(_ value: T) -> Set<String> { Set(Mirror(reflecting: value).children.compactMap(\.label)) }

    private static func object(_ file: URL) -> [String: Any]? {
        CodeDisk.read(file).flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ value: Any) -> T? {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    /// What an older or newer Capiz wrote. An entry that is missing or that this one does not understand comes from `base` and must not cost the others.
    fileprivate static func read<T: Decodable>(_ type: T.Type, _ file: [String: Any], over base: Any) -> T? {
        guard var good = base as? [String: Any] else { return nil }
        if let all = decode(type, good.merging(file) { $1 }) { return all }
        for (name, value) in file {
            let next = good.merging([name: value]) { $1 }
            if decode(type, next) != nil { good = next }
        }
        return decode(type, good)
    }

    private static func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    private static func keepOutOfBackup(_ place: URL) {
        var place = place, values = URLResourceValues()
        values.isExcludedFromBackup = true
        if isFolder(place) { try? place.setResourceValues(values) }
    }

    /// A real folder of this user, no link.
    fileprivate static func isFolder(_ url: URL) -> Bool {
        var info = stat()
        return lstat(url.path, &info) == 0 && (info.st_mode & S_IFMT) == S_IFDIR && info.st_uid == getuid()
    }

    /// Also a link that leads nowhere.
    private static func exists(_ url: URL) -> Bool {
        var info = stat()
        return lstat(url.path, &info) == 0 || errno != ENOENT
    }

    /// Of a link only the link. True: nothing is there any more.
    @discardableResult private static func remove(_ url: URL) -> Bool {
        if exists(url) { try? FileManager.default.removeItem(at: url) }
        return !exists(url)
    }
}

/// `meta.json`: the meta and three numbers that only the store needs, all in one object.
private struct ChatKept: CodeShape {
    var meta: ChatMeta
    var next = 0                        // the number of the last message id that was given out
    var items: Int? = nil               // the size of `items.jsonl` that belongs to it. Another size: Capiz ended between the two
    var open: Bool? = nil               // true: an answer has no end yet

    private enum Key: String, CodingKey, CaseIterable { case next, items, open }
    static let names = Set(Key.allCases.map(\.rawValue))
    static let most = 1 << 40           // a damaged number must not end Capiz

    init(meta: ChatMeta, items: Int? = nil) { self.meta = meta; self.items = items }
    init(from decoder: Decoder) throws {
        meta = try ChatMeta(from: decoder)
        let c = try decoder.container(keyedBy: Key.self)
        next = min(max(0, try c.decodeIfPresent(Int.self, forKey: .next) ?? 0), ChatKept.most)
        items = try c.decodeIfPresent(Int.self, forKey: .items)
        open = try c.decodeIfPresent(Bool.self, forKey: .open)
    }
    func encode(to encoder: Encoder) throws {
        try meta.encode(to: encoder)
        var c = encoder.container(keyedBy: Key.self)
        try c.encode(next, forKey: .next)
        try c.encodeIfPresent(items, forKey: .items)
        try c.encodeIfPresent(open, forKey: .open)
    }
}

/// What a temporary chat has in memory and every other one in files, in the same form: so `keep` only has to write it down.
private struct ChatHeld {
    var items = Data()                          // `items.jsonl`
    var running: ChatMessage?                   // `running.json`
    var pages: [Int: String] = [:]              // `web/<n>.txt`
    var pictures: [Int: [ChatImage]] = [:]      // `web/<n>-<k>.jpg`
}

/// `top`: the highest number that was ever given out.
private struct ChatFileList { var files: [ChatFile] = []; var top = 0 }

private struct ChatSourceList {
    var sources: [ChatSource] = []
    var earlier: [String: Int] = [:]    // addresses that led to another one, with the number of their source
    var top = 0
    func number(_ url: String) -> Int? { sources.first { $0.url == url }?.n ?? earlier[url].flatMap { n in sources.contains { $0.n == n } ? n : nil } }
}

private extension ChatMessage {
    /// The words that the page shows.
    var plain: String { role == .user ? ChatPlain.own(text) : ChatPlain.text(text) }

    /// An answer that nobody writes any more. What it was waiting for did not happen.
    func closed() -> ChatMessage {
        var out = self
        out.end = .closed
        out.error = nil
        out.detail = nil
        out.steps = steps?.map { step in
            guard step.state == .running else { return step }
            var step = step
            step.state = .failed
            step.error = step.kind == .search ? .web_none : .page_none
            return step
        }
        return out
    }
}

// MARK: - items.jsonl

/// The tree of one chat. In memory is only where the lines are and how they hang together. A value: a step that fails leaves the old one.
private struct ChatLog {
    struct Node {
        var parent: String?
        var role: ChatRole
        var at: Int64
        var first: Int                  // where its first line begins
        var place: Range<Int>           // of its last line, the one that counts
        var gone: Bool
        var ended: Bool
    }
    private(set) var order: [String] = []       // by the first line
    private(set) var nodes: [String: Node] = [:]
    private var children: [String?: [String]] = [:]
    private(set) var files: Set<String> = []    // that belong to a question
    private(set) var topMessage = 0, topFile = 0, topSource = 0
    private(set) var end = 0                    // after the last whole line
    /// False: the file could not be read or put right. Then nothing may be added.
    var whole: Bool

    /// `line` hears of every line, also of one that can't be understood.
    init(_ data: Data, whole: Bool = true, line: (ChatMessage?, Node?, Range<Int>) -> Void = { _, _, _ in }) {
        self.whole = whole
        while let stop = data[end...].firstIndex(of: 10) {
            let place = end..<stop, message = ChatLog.message(data[place])
            if let message { note(message, place) }
            line(message, message.flatMap { nodes[$0.id] }, place)
            end = stop + 1
        }
    }

    static func message(_ line: Data) -> ChatMessage? {
        if let message = try? JSONDecoder().decode(ChatMessage.self, from: line) { return CodeField.id.accepts(message.id) ? message : nil }
        guard let file = (try? JSONSerialization.jsonObject(with: line)) as? [String: Any], let id = file["id"] as? String, CodeField.id.accepts(id),
              let role = (file["role"] as? String).flatMap(ChatRole.init) else { return nil }
        return ChatStore.read(ChatMessage.self, file, over: ChatMessage(id: id, role: role, at: 0).json)
    }

    private mutating func note(_ message: ChatMessage, _ place: Range<Int>) {
        if nodes[message.id] == nil {
            // The line of the parent can be damaged. What stands above must stay in reach, so the message before takes its place.
            let parent = message.parent.map { nodes[$0] == nil ? order.last : $0 } ?? nil
            nodes[message.id] = Node(parent: parent, role: message.role, at: message.at, first: place.lowerBound, place: place, gone: false, ended: false)
            order.append(message.id)
            children[parent, default: []].append(message.id)
        }
        nodes[message.id]!.place = place
        nodes[message.id]!.at = message.at
        nodes[message.id]!.gone = message.gone == true
        nodes[message.id]!.ended = message.end != nil
        files.formUnion((message.files ?? []).map(\.id))
        if message.id.hasPrefix("m-"), let n = Int(message.id.dropFirst(2)), n < ChatKept.most { topMessage = max(topMessage, n) }
        topFile = max(topFile, (message.given ?? []).map(\.n).max() ?? 0)
        topSource = max(topSource, ((message.sources ?? []) + (message.typed ?? []) + (message.steps ?? []).flatMap { ($0.found ?? []) + [$0.n ?? 0] }).max() ?? 0)
    }

    /// A crash can leave half a line. It goes, so that the next one does not get stuck to it. If only the line break is missing, that is added.
    mutating func finishLine(_ file: URL, _ data: Data) {
        guard end < data.count else { return }
        guard let message = ChatLog.message(data[end...]) else { whole = cut(file); return }
        let fd = open(file.path, O_WRONLY | O_APPEND | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { whole = false; return }
        defer { close(fd) }
        whole = CodeDisk.writeAll(Data([10]), to: fd)
        note(message, end..<data.count)
        end = data.count + 1
    }

    func fits(_ file: URL) -> Bool { CodeDisk.size(file) ?? 0 == end }

    @discardableResult func cut(_ file: URL) -> Bool {
        let fd = open(file.path, O_WRONLY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        return ftruncate(fd, off_t(end)) == 0
    }

    private func line(_ message: ChatMessage) -> Data? {
        var message = message
        if let known = nodes[message.id] { message.parent = known.parent }
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        return whole ? try? encoder.encode(message) : nil
    }

    /// For a chat that is only in memory: the bytes that belong behind the others.
    mutating func append(_ message: ChatMessage) -> Data? {
        guard let line = line(message) else { return nil }
        note(message, end..<(end + line.count))
        end += line.count + 1
        return line + [10]
    }

    /// False: the file is as it was.
    @discardableResult mutating func append(_ message: ChatMessage, to file: URL) -> Bool {
        guard let line = line(message) else { return false }
        let fd = open(file.path, O_WRONLY | O_CREAT | O_APPEND | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { return false }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG, info.st_size == end else { return false }
        // The meta, which is written next, must not reach the disk before the message.
        guard CodeDisk.writeAll(line + [10], to: fd), fcntl(fd, F_BARRIERFSYNC) == 0 || fsync(fd) == 0 else { ftruncate(fd, off_t(end)); return false }
        note(message, end..<(end + line.count))
        end += line.count + 1
        return true
    }

    /// From the first question. A parent always stands before its children, so this ends.
    func path(_ message: String) -> [String] {
        var way: [String] = [], next: String? = message
        while let id = next, let node = nodes[id] { way.append(id); next = node.parent }
        return way.reversed()
    }

    func versions(_ message: String) -> [String] {
        guard let node = nodes[message] else { return [] }
        return (children[node.parent] ?? []).filter { nodes[$0]?.gone == false }
    }

    func newest(below message: String) -> String {
        var below: Set<String> = [message], last = message
        for id in order { if let node = nodes[id], !node.gone, let parent = node.parent, below.contains(parent) { below.insert(id); last = id } }
        return last
    }
}

/// Single lines of an `items.jsonl`.
private final class ChatLines {
    private let fd: Int32
    init?(_ file: URL) {
        fd = open(file.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        if fd < 0 { return nil }
    }
    deinit { close(fd) }

    func message(_ place: Range<Int>) -> ChatMessage? {
        var line = Data(count: place.count)
        let whole = line.withUnsafeMutableBytes { bytes in
            var done = 0
            while done < bytes.count {
                let n = pread(fd, bytes.baseAddress! + done, bytes.count - done, off_t(place.lowerBound + done))
                if n < 0, errno == EINTR { continue }
                if n <= 0 { return false }
                done += n
            }
            return true
        }
        return whole ? ChatLog.message(line) : nil
    }
}

// MARK: - Search

/// Told from the main thread that nobody waits for this search any more.
private final class ChatTicket: @unchecked Sendable {
    private let lock = NSLock()
    private var off = false
    func cancel() { lock.lock(); off = true; lock.unlock() }
    var isCancelled: Bool { lock.lock(); defer { lock.unlock() }; return off }
}

/// Each thread writes only its own slot.
private struct SharedSlots<T>: @unchecked Sendable {
    let slots: UnsafeMutableBufferPointer<T>
    init(_ slots: UnsafeMutableBufferPointer<T>) { self.slots = slots }
}

/// Text as the search compares it: without capitals, accents and letters that nobody sees, on one line, with simple quotes and dashes. Letter by letter,
/// so that a place in it leads back to the place in the message.
private struct ChatFold {
    private(set) var bytes: [UInt8] = []
    private var known: [UInt32: [UInt8]] = [:]

    private static let same: [Unicode.Scalar: String] = [
        "ø": "o", "ł": "l", "đ": "d", "æ": "ae", "œ": "oe", "‘": "'", "’": "'", "‛": "'", "ʼ": "'", "“": "\"", "”": "\"", "„": "\"", "‟": "\"",
        "«": "\"", "»": "\"", "‐": "-", "‑": "-", "‒": "-", "–": "-", "—": "-", "―": "-", "−": "-"
    ]

    /// What the owner typed. Empty: only blanks.
    static func words(_ text: String) -> [UInt8] {
        var fold = ChatFold()
        for letter in text.unicodeScalars { fold.add(letter) }
        if fold.bytes.last == 32 { fold.bytes.removeLast() }
        return fold.bytes
    }

    static func line(_ text: String) -> [UInt8] {
        var fold = ChatFold()
        fold.bytes.reserveCapacity(text.utf8.count)
        for letter in text.unicodeScalars { fold.add(letter) }
        return fold.bytes
    }

    /// The letters of `text` that became these bytes.
    static func place(_ found: Range<Int>, in text: String) -> Range<String.Index>? {
        var fold = ChatFold(), start: String.Index?, end: String.Index?
        let letters = text.unicodeScalars
        var at = letters.startIndex
        while at < letters.endIndex {
            let before = fold.bytes.count
            if before >= found.upperBound, fold.shows(letters[at]) { break }    // an accent behind the last letter still belongs to it
            fold.add(letters[at])
            if start == nil, fold.bytes.count > found.lowerBound { start = at }
            at = letters.index(after: at)
            if fold.bytes.count >= found.upperBound { end = at }
        }
        guard let start, let end else { return nil }
        return start..<end
    }

    private mutating func shows(_ letter: Unicode.Scalar) -> Bool { letter.value < 128 || !fold(letter).isEmpty }

    private mutating func add(_ letter: Unicode.Scalar) {
        if letter.value < 128 {
            let byte = UInt8(letter.value)
            if byte <= 32 || byte == 127 { blank() } else { bytes.append((65...90).contains(byte) ? byte + 32 : byte) }
        } else {
            for byte in fold(letter) { if byte == 32 { blank() } else { bytes.append(byte) } }
        }
    }

    private mutating func blank() { if let last = bytes.last, last != 32 { bytes.append(32) } }

    private mutating func fold(_ letter: Unicode.Scalar) -> [UInt8] {
        if let done = known[letter.value] { return done }
        var out = ""
        for part in String(letter).decomposedStringWithCompatibilityMapping.unicodeScalars {
            let properties = part.properties, mark = properties.canonicalCombiningClass.rawValue
            if properties.isWhitespace || properties.generalCategory == .control { out += " "; continue }
            // Accents, and the vowel signs of Hebrew and Arabic. Signs that make another letter (Hindi, Japanese) stay.
            if mark >= 200 || (10...35).contains(mark) || ChatText.isHidden(part) { continue }
            // There and back again: "ß" becomes "ss", and the "ς" at the end of a word becomes "σ".
            for small in properties.lowercaseMapping.uppercased().lowercased().unicodeScalars { out += ChatFold.same[small] ?? String(small) }
        }
        known[letter.value] = Array(out.utf8)
        return known[letter.value]!
    }
}

/// Reads `search.txt` of every chat. After a first line with the number of this format it has one line for each line of `items.jsonl`:
///     id, parent, role, time, start and length of that line, folded text; with a tab between them
/// The lines must follow each other without a gap up to the end of `items.jsonl`. If not, Capiz ended in between, the disk was full or the file is gone,
/// and it is made again from the messages.
private enum ChatFinder {
    struct Chat { var id: String; var leaf: String? }
    struct Stale { var chat: String; var place: URL; var text: Data; var covers: Int }
    struct Found { var hits: [ChatHit] = []; var more = false; var stale: [Stale] = [] }
    private struct Spot { var chat = 0; var id: String; var at: Int64; var line: Range<Int>; var match: Range<Int>; var seen: Bool }

    private static let head = Data("search 3\n".utf8)       // 3: answers without the tags of colour and size, questions with them

    private static func line(_ message: ChatMessage?, _ node: ChatLog.Node?, _ place: Range<Int>) -> Data {
        guard let message, let node else { return Data("\t\t\t0\t\(place.lowerBound)\t\(place.count)\t\n".utf8) }
        var line = Data("\(message.id)\t\(node.parent ?? "")\t\(message.role.rawValue)\t\(message.at)\t\(place.lowerBound)\t\(place.count)\t".utf8)
        // One that still runs or is no version has its line, but no text.
        if !node.gone, message.role == .user || node.ended { line += ChatFold.line(message.plain) }
        return line + [10]
    }

    /// After a message was stored. If this fails, the gap is seen by the next search.
    static func add(_ message: ChatMessage, _ node: ChatLog.Node, to place: URL) {
        let fd = open(place.appendingPathComponent("search.txt").path, O_WRONLY | O_CREAT | O_APPEND | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { return }
        defer { close(fd) }
        let new = line(message, node, node.place)
        _ = CodeDisk.writeAll(lseek(fd, 0, SEEK_END) == 0 ? head + new : new, to: fd)
    }

    /// nil: cancelled.
    static func find(_ words: [UInt8], in chats: [Chat], _ folder: URL, limit: Int, ticket: ChatTicket) -> Found? {
        var parts = [(spots: [Spot], stale: Stale?)?](repeating: nil, count: chats.count)
        parts.withUnsafeMutableBufferPointer { parts in
            let all = SharedSlots(parts)
            DispatchQueue.concurrentPerform(iterations: chats.count) { i in
                guard !ticket.isCancelled, let place = ChatStore.folder(chats[i].id, in: folder) else { return }
                var (spots, stale) = look(words, chats[i], place)
                if spots.count > limit { spots = Array(spots.sorted { $0.at > $1.at }.prefix(limit + 1)) }
                for at in spots.indices { spots[at].chat = i }
                all.slots[i] = (spots, stale)
            }
        }
        let spots = parts.flatMap { $0?.spots ?? [] }.sorted { ($0.at, $1.chat, $0.line.lowerBound) > ($1.at, $0.chat, $1.line.lowerBound) }
        var out = Found(more: spots.count > limit, stale: parts.compactMap { $0?.stale })
        for spot in spots.prefix(limit) {
            if ticket.isCancelled { return nil }
            if let hit = hit(spot, chats[spot.chat].id, folder) { out.hits.append(hit) }
        }
        return ticket.isCancelled ? nil : out
    }

    private static func look(_ words: [UInt8], _ chat: Chat, _ place: URL) -> ([Spot], Stale?) {
        let items = place.appendingPathComponent("items.jsonl"), size = CodeDisk.size(items) ?? 0
        if let text = CodeDisk.read(place.appendingPathComponent("search.txt")), let spots = scan(text, size, words, chat.leaf) { return (spots, nil) }
        guard size > 0, let data = CodeDisk.read(items) else { return ([], nil) }
        var text = head
        let log = ChatLog(data) { text += line($0, $1, $2) }
        return (scan(text, log.end, words, chat.leaf) ?? [], Stale(chat: chat.id, place: place, text: text, covers: log.end))
    }

    /// nil: there is a gap.
    private static func scan(_ data: Data, _ size: Int, _ words: [UInt8], _ leaf: String?) -> [Spot]? {
        struct Line { var id: Range<Int>; var parent: Range<Int>; var at: Int; var place: Range<Int>; var match: Int? }
        return data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) -> [Spot]? in
            guard bytes.count >= head.count, let base = bytes.baseAddress, bytes.prefix(head.count).elementsEqual(head) else { return nil }
            var lines: [Line] = [], at = head.count, next = 0, some = false
            while at < bytes.count {
                guard let stop = memchr(base + at, 10, bytes.count - at).map({ base.distance(to: UnsafeRawPointer($0)) }) else { return nil }
                var fields: (Range<Int>, Range<Int>, Range<Int>, Range<Int>, Range<Int>, Range<Int>) = (0..<0, 0..<0, 0..<0, 0..<0, 0..<0, 0..<0)
                for i in 0..<6 {
                    guard let tab = memchr(base + at, 9, stop - at).map({ base.distance(to: UnsafeRawPointer($0)) }) else { return nil }
                    switch i {
                    case 0: fields.0 = at..<tab
                    case 1: fields.1 = at..<tab
                    case 2: fields.2 = at..<tab
                    case 3: fields.3 = at..<tab
                    case 4: fields.4 = at..<tab
                    default: fields.5 = at..<tab
                    }
                    at = tab + 1
                }
                guard let time = number(bytes[fields.3]), let start = number(bytes[fields.4]), let length = number(bytes[fields.5]), start == next else { return nil }
                next = start + length + 1
                let match = memmem(base + at, stop - at, words, words.count).map { (base + at).distance(to: UnsafeRawPointer($0)) }
                some = some || match != nil
                lines.append(Line(id: fields.0, parent: fields.1, at: time, place: start..<(start + length), match: match))
                at = stop + 1
            }
            guard next == size else { return nil }
            guard some else { return [] }

            func text(_ range: Range<Int>) -> String { String(decoding: bytes[range], as: UTF8.self) }
            var last: [String: Int] = [:], visible: Set<String> = [], way = leaf
            for (i, line) in lines.enumerated() where !line.id.isEmpty { last[text(line.id)] = i }
            while let id = way, let i = last[id], visible.insert(id).inserted { way = lines[i].parent.isEmpty ? nil : text(lines[i].parent) }
            return lines.enumerated().compactMap { i, line in
                guard let match = line.match else { return nil }
                let id = text(line.id)
                guard last[id] == i else { return nil }         // an older text of a message that was replaced
                return Spot(id: id, at: Int64(line.at), line: line.place, match: match..<(match + words.count), seen: visible.contains(id))
            }
        }
    }

    private static func number(_ digits: Slice<UnsafeRawBufferPointer>) -> Int? {
        guard (1...18).contains(digits.count) else { return nil }
        var out = 0
        for digit in digits { guard (48...57).contains(digit) else { return nil }; out = out * 10 + Int(digit - 48) }
        return out
    }

    /// The words as they stand in the message, with what is around them.
    private static func hit(_ spot: Spot, _ chat: String, _ folder: URL) -> ChatHit? {
        guard let file = ChatLines(folder.appendingPathComponent("\(chat)/items.jsonl")), let message = file.message(spot.line), message.id == spot.id,
              case let text = message.plain, let place = ChatFold.place(spot.match, in: text) else { return nil }
        var size = 0
        let before = oneLine(String(text.unicodeScalars[..<place.lowerBound].suffix(1_000))).reversed().prefix {
            size += $0.utf16.count
            return size <= ChatLimit.hitBefore
        }
        let after = oneLine(String(text.unicodeScalars[place.upperBound...].prefix(1_000)))
        return ChatHit(chat: chat, title: "", message: message.id, role: message.role, at: message.at, before: String(before.reversed()),
                       match: oneLine(String(text.unicodeScalars[place])), after: ChatText.cut(after, ChatLimit.hitAfter), seen: spot.seen)
    }

    /// As `ChatText.line`, but a blank at the ends stays: there the found words begin.
    private static func oneLine(_ text: String) -> String {
        String(String.UnicodeScalarView(ChatText.line("|" + text + "|", .max).unicodeScalars.dropFirst().dropLast()))
    }
}
