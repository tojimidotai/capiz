import Darwin
import Foundation

/// What the "Code" section keeps below `<data>/code`: settings, projects, sessions with everything that was said, and the key of
/// oMLX. A file is replaced as a whole (new file, then rename), so a crash leaves the old one or the new one.
/// Main thread only. Nothing here writes a log line.
final class CodeStore: CodeStoring {
    let folder: URL

    private struct Project: Codable {
        var id: String
        var name: String
        var path: String
        var added: Int64
        var requests: Int? = nil        // the last request number that was given out
        var trust: CodeTrustSaid? = nil // what the owner said about the things it brings along
    }
    private struct Meta: Codable, Equatable {
        var session: CodeSessionInfo
        var omp: String
    }

    private var saved: [Project] = []
    private var metas: [String: Meta] = [:]
    private var logs: [String: CodeItemLog] = [:]
    private var loaded = false          // before that, a value that was just read is not written again

    /// `data` is the data folder of this copy of Capiz.
    init(data: URL) {
        folder = data.appendingPathComponent("code", isDirectory: true)
        CodeDisk.folder(folder)
        for name in ["bin.noindex", "omp", "omp-root", "neutral", "sessions", "restore.noindex"] { CodeDisk.folder(folder.appendingPathComponent(name)) }
        for name in ["bin.noindex", "omp-root", "restore.noindex"] {
            var url = folder.appendingPathComponent(name)
            var values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? url.setResourceValues(values)
        }
        CodeDisk.removeLeftover(keyFile)
        loadPrefs()
        loadProjects()
        loadSessions()
        loaded = true
    }

    // MARK: - Settings

    private var prefsFile: URL { folder.appendingPathComponent("prefs.json") }

    var prefs = CodePrefs() { didSet { if loaded, prefs != oldValue { savePrefs() } } }
    /// Where oMLX was found last. Not one of the page's settings, but in the same file.
    var omlxPort: Int? { didSet { if loaded, omlxPort != oldValue { savePrefs() } } }
    /// Also only in that file: the page gets them with the skills themselves.
    var skillsOff: [String] = [] { didSet { if loaded, skillsOff != oldValue { savePrefs() } } }

    private func loadPrefs() {
        guard let data = CodeDisk.read(prefsFile), let file = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return }
        // Entry by entry: one that is missing or that this version does not understand must not cost the others.
        var good = CodePrefs().json as? [String: Any] ?? [:]
        for (name, value) in file {
            let next = good.merging([name: value]) { $1 }
            if CodeStore.decode(CodePrefs.self, next) != nil { good = next }
        }
        var read = CodeStore.decode(CodePrefs.self, good) ?? CodePrefs()
        if !codeThinkingLevels.contains(read.thinking) { read.thinking = CodePrefs().thinking }
        read.contextCap = min(max(read.contextCap, 4_096), 4_194_304)
        read.helpers = min(max(read.helpers, 1), CodeLimit.helpers)     // for omp 0 means "as many as you like"
        prefs = read
        omlxPort = CodeField.port.accepts(file["omlxPort"] ?? 0) ? CodeField.int(file["omlxPort"]) : nil
        skillsOff = (file["skillsOff"] as? [Any] ?? []).filter(CodeField.name.accepts).compactMap { $0 as? String }
    }

    private func savePrefs() {
        var file = prefs.json as? [String: Any] ?? [:]
        file["omlxPort"] = omlxPort
        if !skillsOff.isEmpty { file["skillsOff"] = skillsOff }
        CodeDisk.write(file, to: prefsFile)
    }

    // MARK: - Projects

    private var projectsFile: URL { folder.appendingPathComponent("projects.json") }

    var projects: [CodeProject] { saved.map(shape) }

    private func shape(_ p: Project) -> CodeProject {
        let own = metas.values.filter { $0.session.project == p.id }
        var info = stat()
        let there = stat(p.path, &info) == 0 && (info.st_mode & S_IFMT) == S_IFDIR
        return CodeProject(id: p.id, name: p.name, place: (p.path as NSString).abbreviatingWithTildeInPath, missing: !there,
                           sessions: own.count, updated: own.map(\.session.updated).max() ?? p.added, path: p.path)
    }

    func addProject(_ folder: URL) -> Result<CodeProject, CodeError> {
        switch CodeDisk.realFolder(folder.path) {
        case .failure(let error): return .failure(error)
        case .success(let path):
            if let known = saved.first(where: { $0.path == path }) { return .success(shape(known)) }
            guard !isTooWide(path) else { return .failure(CodeError(.folder_too_wide)) }
            var id = ""
            repeat { id = "p-" + UUID().uuidString.lowercased().prefix(8) } while saved.contains { $0.id == id }
            saved.append(Project(id: id, name: (path as NSString).lastPathComponent, path: path, added: CodeStore.now()))
            guard saveProjects() else { saved.removeLast(); return .failure(CodeError(.no_space)) }
            return .success(shape(saved[saved.count - 1]))
        }
    }

    /// The home folder or anything around it, a whole disk, or Capiz's own folder: saved copies of those make no sense.
    private func isTooWide(_ path: String) -> Bool {
        let around = path == "/" ? "/" : path + "/"
        if (CodeDisk.real(NSHomeDirectory()) + "/").hasPrefix(around) { return true }
        if (path + "/").hasPrefix(CodeDisk.real(folder.path) + "/") { return true }
        var disk = statfs()
        guard statfs(path, &disk) == 0 else { return false }
        let mounted = withUnsafeBytes(of: disk.f_mntonname) { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) }
        return mounted == path
    }

    func openProject(_ id: String) -> Result<URL, CodeError> {
        guard let project = saved.first(where: { $0.id == id }) else { return .failure(CodeError(.not_now)) }
        return CodeDisk.realFolder(project.path).flatMap { real in
            // Another path means that something else lies there now, for example a link. Only the letter case may differ.
            real.caseInsensitiveCompare(project.path) == .orderedSame
                ? .success(URL(fileURLWithPath: real, isDirectory: true)) : .failure(CodeError(.folder_gone))
        }
    }

    func removeProject(_ id: String) {
        guard CodeField.id.accepts(id), saved.contains(where: { $0.id == id }) else { return }
        for session in metas.values.map(\.session) where session.project == id { forget(session.id) }
        try? FileManager.default.removeItem(at: folder.appendingPathComponent("sessions/\(id)"))
        saved.removeAll { $0.id == id }
        saveProjects()
        if prefs.lastProject == id { prefs.lastProject = nil }
    }

    func nextRequest(project: String) -> Int {
        guard let i = saved.firstIndex(where: { $0.id == project }) else { return 0 }
        let next = (saved[i].requests ?? 0) + 1
        saved[i].requests = next
        saveProjects()
        return next
    }

    func giveBack(request: Int, project: String) {
        guard request > 0, let i = saved.firstIndex(where: { $0.id == project }), saved[i].requests == request else { return }
        saved[i].requests = request - 1
        saveProjects()
    }

    func trust(_ project: String) -> CodeTrustSaid? { saved.first { $0.id == project }?.trust }

    func setTrust(_ project: String, _ said: CodeTrustSaid) {
        guard let i = saved.firstIndex(where: { $0.id == project }), saved[i].trust != said else { return }
        saved[i].trust = said
        saveProjects()
    }

    private func loadProjects() {
        guard let data = CodeDisk.read(projectsFile), !data.isEmpty else { return }
        guard let list = (try? JSONSerialization.jsonObject(with: data)) as? [Any] else {
            // Kept, not lost: without this list the sessions could not be found again.
            try? FileManager.default.moveItem(at: projectsFile, to: folder.appendingPathComponent("projects.broken-\(CodeStore.now()).json"))
            return
        }
        // An answer about trust that this version does not understand must not cost the project: it is asked again.
        func read(_ entry: Any) -> Project? {
            CodeStore.decode(Project.self, entry) ?? (entry as? [String: Any]).flatMap { CodeStore.decode(Project.self, $0.filter { $0.key != "trust" }) }
        }
        for project in list.compactMap(read) {
            guard CodeField.id.accepts(project.id), project.path.hasPrefix("/"), !saved.contains(where: { $0.id == project.id }) else { continue }
            saved.append(project)
        }
    }

    @discardableResult
    private func saveProjects() -> Bool { CodeDisk.write(saved, to: projectsFile) }

    // MARK: - Sessions

    var sessions: [CodeSessionInfo] {
        metas.values.map(\.session).sorted { ($0.updated, $0.created, $0.id) > ($1.updated, $1.created, $1.id) }
    }

    func newSession(project: String, name: String?) -> Result<CodeSessionInfo, CodeError> {
        guard saved.contains(where: { $0.id == project }) else { return .failure(CodeError(.not_now)) }
        let id = UUID().uuidString.lowercased(), now = CodeStore.now()
        let session = CodeSessionInfo(id: id, project: project, name: name ?? "", mode: prefs.mode, model: prefs.model, thinking: prefs.thinking,
                                      created: now, updated: now)
        metas[id] = Meta(session: session, omp: id)
        guard let place = sessionFolder(id), CodeDisk.folder(place.deletingLastPathComponent()), CodeDisk.folder(place),
              CodeDisk.folder(place.appendingPathComponent("omp")), CodeDisk.folder(place.appendingPathComponent("out")), writeMeta(id) else {
            removeSession(id)
            return .failure(CodeError(.no_space))
        }
        return .success(session)
    }

    func save(_ session: CodeSessionInfo) {
        guard let old = metas[session.id], old.session != session, old.session.project == session.project else { return }
        metas[session.id]?.session = session
        writeMeta(session.id)
    }

    func removeSession(_ id: String) {
        guard let place = sessionFolder(id) else { return }
        forget(id)
        try? FileManager.default.removeItem(at: place)
    }

    private func forget(_ id: String) {
        metas[id] = nil
        logs[id] = nil
    }

    func sessionFolder(_ id: String) -> URL? {
        metas[id].map { folder.appendingPathComponent("sessions/\($0.session.project)/\(id)", isDirectory: true) }
    }

    func ompSession(_ id: String) -> String? { metas[id]?.omp }

    func setOmpSession(_ id: String, to omp: String) {
        guard let old = metas[id], old.omp != omp else { return }
        metas[id]?.omp = omp
        writeMeta(id)
    }

    @discardableResult
    private func writeMeta(_ id: String) -> Bool {
        guard let meta = metas[id], let place = sessionFolder(id) else { return false }
        return CodeDisk.write(meta, to: place.appendingPathComponent("meta.json"))
    }

    private func loadSessions() {
        for project in saved {
            let place = folder.appendingPathComponent("sessions/\(project.id)")
            for id in (try? FileManager.default.contentsOfDirectory(atPath: place.path)) ?? [] where CodeField.session.accepts(id) {
                guard let data = CodeDisk.read(place.appendingPathComponent("\(id)/meta.json")),
                      let file = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any], let session = file["session"] as? [String: Any],
                      let read = CodeStore.decode(CodeSessionInfo.self, session), read.id == id, read.project == project.id else { continue }
                metas[id] = Meta(session: asleep(read), omp: file["omp"] as? String ?? id)
            }
        }
    }

    /// No omp runs when Capiz starts. A request that was still under way was cut off by the end of Capiz.
    private func asleep(_ session: CodeSessionInfo) -> CodeSessionInfo {
        var session = session
        if [.starting, .saving, .working, .waiting, .stopping, .wrapping, .broken].contains(session.phase) { session.error = .was_closed }
        session.phase = .asleep
        session.asks = 0
        session.background = false
        session.cloud = nil             // both say how an omp runs
        session.guarded = nil
        return session
    }

    // MARK: - What was said

    private func log(_ session: String) -> CodeItemLog? {
        if let log = logs[session] { return log }
        let log = sessionFolder(session).map { CodeItemLog(file: $0.appendingPathComponent("items.jsonl")) }
        logs[session] = log
        return log
    }

    func append(_ item: CodeItem, session: String) {
        guard let log = log(session), let line = try? JSONEncoder().encode(item) else { return }
        log.append(id: item.id, line: withoutKey(line, asJSON: true))
    }

    func items(session: String, before: String?, limit: Int) -> CodeItemPage {
        log(session)?.page(before: before, limit: min(max(limit, 1), CodeLimit.items)) ?? CodeItemPage(items: [], older: false)
    }

    private func outputFile(_ session: String, _ item: String) -> URL? {
        guard CodeField.id.accepts(item) else { return nil }
        return sessionFolder(session)?.appendingPathComponent("out/\(item).txt")
    }

    /// Keeps the beginning: it holds the arguments, and the approval card sends the owner there for the whole command.
    func saveOutput(_ text: String, session: String, item: String) {
        guard let file = outputFile(session, item) else { return }
        CodeDisk.write(data: withoutKey(Data(text.utf8), asJSON: false).prefix(CodeLimit.output + 1), to: file)
    }

    func output(session: String, item: String) -> CodeOutput? {
        guard let file = outputFile(session, item), let data = CodeDisk.read(file, limit: CodeLimit.output + 1) else { return nil }
        let cut = data.count > CodeLimit.output
        return CodeOutput(text: cut ? CodeStore.text(data.prefix(CodeLimit.output)) : String(decoding: data, as: UTF8.self), cut: cut)
    }

    /// A cut can go through the middle of a letter; that rest is left out.
    private static func text(_ data: Data) -> String {
        for drop in 0..<min(4, data.count) { if let text = String(data: data.dropLast(drop), encoding: .utf8) { return text } }
        return String(decoding: data, as: UTF8.self)
    }

    // MARK: - The key

    private var keyFile: URL { folder.appendingPathComponent("omlx.key") }

    /// Read again each time, so that Capiz does not keep it.
    private var key: String? {
        guard let data = CodeDisk.read(keyFile, limit: CodeLimit.key + 2) else { return nil }
        let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        return CodeField.ascii(1...CodeLimit.key).accepts(text) ? text : nil
    }

    var hasKey: Bool { key != nil }

    func setKey(_ key: String?) -> Bool {
        guard let key else {
            CodeDisk.removeLeftover(keyFile)
            return unlink(keyFile.path) == 0 || errno == ENOENT
        }
        guard CodeField.ascii(1...CodeLimit.key).accepts(key), CodeDisk.folder(folder) else { return false }
        return CodeDisk.write(data: Data(key.utf8), to: keyFile)
    }

    func withKey<T>(_ body: (String) -> T) -> T? { key.map(body) }

    /// The keys of Capiz's own oMLX: a new one in each run of Capiz, and when somebody else took its port. A text can still have an older one.
    /// Only in memory and only for `withoutKey`, which any thread may call.
    private let hiding = NSLock()
    private var hidden: [String] = []
    func hide(_ key: String) { hiding.withLock { if !hidden.contains(key) { hidden.append(key) } } }

    /// omp's own programs can read the key, so a command like `env` can print it. It must not get into a second file, an event or
    /// an error text of Capiz. All keys: the stored one and those of Capiz's own oMLX.
    func withoutKey(_ text: String) -> String { String(decoding: withoutKey(Data(text.utf8), asJSON: false), as: UTF8.self) }

    private func withoutKey(_ data: Data, asJSON: Bool) -> Data {
        ([key] + hiding.withLock { hidden }).reduce(data) { data, key in
            // Short keys are words or numbers ("1234"): taking them out would spoil ordinary text and hide nothing.
            guard let key, key.utf8.count >= 12 else { return data }
            let find = asJSON ? (try? JSONEncoder().encode(key))?.dropFirst().dropLast() : Data(key.utf8)
            guard let find, data.range(of: Data(find)) != nil else { return data }
            return Data(String(decoding: data, as: UTF8.self).replacingOccurrences(of: String(decoding: find, as: UTF8.self), with: "[key]").utf8)
        }
    }

    // MARK: - Small helpers

    private static func now() -> Int64 { Int64(Date().timeIntervalSince1970 * 1000) }

    private static func decode<T: Decodable>(_ type: T.Type, _ value: Any) -> T? {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: .fragmentsAllowed) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }
}

/// `items.jsonl` of one session. The last line with an id counts, at the place of the first one. In memory are only the ids and
/// where their lines are.
private final class CodeItemLog {
    private let file: URL
    private var order: [String] = []
    private var place: [String: Range<Int>] = [:]
    private var end = 0

    private struct Head: Decodable { var id: String }

    init(file: URL) {
        self.file = file
        guard let data = CodeDisk.read(file) else { return }
        let decoder = JSONDecoder()
        while let stop = data[end...].firstIndex(of: 10) {
            if let head = try? decoder.decode(Head.self, from: data[end..<stop]) { note(head.id, end..<stop) }
            end = stop + 1
        }
        // A crash can leave half a line. It goes, so that the next one does not get stuck to it.
        if end < data.count { truncate(file.path, off_t(end)) }
    }

    private func note(_ id: String, _ range: Range<Int>) {
        if place.updateValue(range, forKey: id) == nil { order.append(id) }
    }

    func append(id: String, line: Data) {
        let fd = open(file.path, O_WRONLY | O_CREAT | O_APPEND | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { return }
        defer { close(fd) }
        guard CodeDisk.writeAll(line + [10], to: fd) else { ftruncate(fd, off_t(end)); return }     // the disk is full
        note(id, end..<(end + line.count))
        end += line.count + 1
    }

    func page(before: String?, limit: Int) -> CodeItemPage {
        guard let stop = before.map({ order.firstIndex(of: $0) }) ?? order.count, let handle = try? FileHandle(forReadingFrom: file) else {
            return CodeItemPage(items: [], older: false)
        }
        defer { try? handle.close() }
        let start = max(0, stop - limit), decoder = JSONDecoder()
        let items = order[start..<stop].compactMap { id -> CodeItem? in
            guard let range = place[id], (try? handle.seek(toOffset: UInt64(range.lowerBound))) != nil,
                  let line = try? handle.read(upToCount: range.count) else { return nil }
            return try? decoder.decode(CodeItem.self, from: line)
        }
        return CodeItemPage(items: items, older: start > 0)
    }
}

/// Files that only this user may read. Links are never followed at the last step.
enum CodeDisk {
    /// Makes the folder if needed. False if something else lies there.
    @discardableResult
    static func folder(_ url: URL) -> Bool {
        if mkdir(url.path, 0o700) != 0, errno != EEXIST { return false }
        var info = stat()
        guard lstat(url.path, &info) == 0, (info.st_mode & S_IFMT) == S_IFDIR, info.st_uid == getuid() else { return false }
        return info.st_mode & 0o077 == 0 || chmod(url.path, 0o700) == 0
    }

    /// An ordinary file of this user, or nil. With `limit` only the beginning.
    static func read(_ url: URL, limit: Int = .max) -> Data? {
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var info = stat()
        guard fstat(fd, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG, info.st_uid == getuid() else { return nil }
        if info.st_mode & 0o077 != 0 { fchmod(fd, 0o600) }
        if limit == .max { return (try? handle.readToEnd()) ?? Data() }
        return (try? handle.read(upToCount: limit)) ?? Data()
    }

    /// nil: no ordinary file of this user.
    static func size(_ url: URL) -> Int? {
        var info = stat()
        guard lstat(url.path, &info) == 0, (info.st_mode & S_IFMT) == S_IFREG, info.st_uid == getuid() else { return nil }
        return Int(info.st_size)
    }

    @discardableResult
    static func write<T: Encodable>(_ value: T, to url: URL) -> Bool {
        guard let data = try? JSONEncoder().encode(value) else { return false }
        return write(data: data, to: url)
    }

    @discardableResult
    static func write(_ value: [String: Any], to url: URL) -> Bool {
        guard let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]) else { return false }
        return write(data: data, to: url)
    }

    @discardableResult
    static func write(data: Data, to url: URL) -> Bool {
        let new = url.path + ".new"
        unlink(new)
        let fd = open(new, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { return false }
        // The new name must not reach the disk before the content, or a power failure leaves an empty file.
        let written = writeAll(data, to: fd) && (fcntl(fd, F_BARRIERFSYNC) == 0 || fsync(fd) == 0)
        close(fd)
        guard written, rename(new, url.path) == 0 else { unlink(new); return false }
        return true
    }

    static func writeAll(_ data: Data, to fd: Int32) -> Bool {
        data.withUnsafeBytes { bytes in
            var done = 0
            while done < bytes.count {
                let n = Darwin.write(fd, bytes.baseAddress! + done, bytes.count - done)
                if n < 0 { if errno == EINTR { continue }; return false }
                done += n
            }
            return true
        }
    }

    /// The half-written new file that a crash can leave next to `url`.
    static func removeLeftover(_ url: URL) { unlink(url.path + ".new") }

    /// The folder as the disk spells it (links and letter case resolved), if Capiz may look into it.
    static func realFolder(_ path: String) -> Result<String, CodeError> {
        let fd = open(path, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard fd >= 0 else { return .failure(CodeError([EPERM, EACCES].contains(errno) ? .folder_denied : .folder_gone)) }
        defer { close(fd) }
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        guard fcntl(fd, F_GETPATH, &buffer) == 0 else { return .failure(CodeError(.folder_gone)) }
        return .success(String(cString: buffer))
    }

    /// The same, or the path as it is if the folder can't be opened.
    static func real(_ path: String) -> String { (try? realFolder(path).get()) ?? path }
}
