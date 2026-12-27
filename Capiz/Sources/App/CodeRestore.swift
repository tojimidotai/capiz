import Foundation

/// Restore points: a copy of the project before each request, the list of what the request changed, and the way back.
///
///     restore.noindex/<project>/<n>/  before/       the whole project, as APFS copies: they take no space until something changes
///                                     after/        what the request changed or added
///                                     changes.json  the list of it
///                                     info.json     written last: without it the point does not count
///
/// Three rules protect the owner's work:
/// 1. "Go back" first makes a new point. Nothing in the project is replaced or removed unless a saved copy holds exactly the same (`change`).
/// 2. What can't be told (unreadable, on another disk, not loaded from iCloud) counts as the owner's and is left alone.
/// 3. Every step is one single system call, and the whole list is written down before the first one. After a crash everything is
///    put back as it was, because the conversation has not gone back either.
final class CodeRestore: CodeRestoring {
    private let data: URL
    private let runner: CodeRunning
    private let lock = NSLock()
    private var queues: [String: DispatchQueue] = [:]
    private var running = Set<String>()             // points of requests that are not over
    private let started = CodeRestore.now()
    private static let bin = DispatchQueue(label: "capiz.code.restore.bin", qos: .utility)

    /// For tests: called before each single change of the project, and when a copy was just made.
    var step: (() -> Void)?, copied: (() -> Void)?

    /// `data`: the data folder of Capiz (D). It may lie inside a project and is then left out everywhere.
    init(data: URL, runner: CodeRunning) {
        self.data = data
        self.runner = runner
    }

    // MARK: - What is written down

    private struct Point: Codable {
        /// `open`: the list of changes is still missing. `going`: "Go back" is at work.
        enum State: String, Codable { case open, going, closed }
        var n: Int
        var session: String
        var text: String
        var made: Int64
        var since: Int64                            // shortly before the copy, in nanoseconds
        var state = State.open
        var undo = false
        var notCovered: [String] = []
        var unknown: [String] = []                  // could not be compared after the request
        var taken: Int64 = 0                        // shortly before `after` was filled
        var files = 0
        var entryId: String? = nil
        var conversations: [CodeBackDone.Conversation] = []
        var to: Int? = nil                          // made by "Go back": the point that was gone back to
        var free: [ClosedRange<Int64>]? = nil       // times in which the request could not change anything (milliseconds)
        var git: Bool? = nil                        // git's data from before is only in this copy: it outlives the other copies
        // While going back: what is changed, and the request whose copy "before" has the wanted state of it.
        var paths: [String] = []
        var sources: [Int] = []
        var mark = ""
    }

    private enum Kind: String, Codable { case none, file, link, folder, repository, unknown }

    private struct Touched: Codable {
        var path: String
        var was: Kind
        var now: Kind
        var mode: Int? = nil                        // of a folder, now
        var late: Bool? = nil                       // changed by the owner, not by the request: see `finish`, and during "Go back"
        var add: Int? = nil
        var del: Int? = nil
        var binary: Bool? = nil
        var isFile: Bool { [.file, .link, .unknown].contains(was) || [.file, .link, .unknown].contains(now) }
    }

    // MARK: - Folders

    /// What one piece of work needs: the project (if it is there) and its folder in the store.
    private struct Place {
        let live: CodeFolder
        let store: CodeFolder
        let own: CodeThing                          // Capiz's data folder
    }

    /// Below the real data folder without following any link: whatever is in here may be deleted.
    private func root() throws -> CodeFolder {
        guard let real = CodeFiles.real(data) else { throw CodeFault(ENOENT) }
        let own = try CodeFolder(real)
        mkdirat(own.fd, "code", 0o700)
        let isNew = mkdirat(own.fd, "code/restore.noindex", 0o700) == 0
        let root = try own.folder("code/restore.noindex")
        if isNew {
            var url = real.appendingPathComponent("code/restore.noindex", isDirectory: true), values = URLResourceValues()
            values.isExcludedFromBackup = true
            try? url.setResourceValues(values)
        }
        return root
    }

    private func store(_ id: String) throws -> CodeFolder {
        guard CodeField.id.accepts(id) else { throw CodeFault(EINVAL) }     // it becomes the name of a folder
        let root = try root()
        mkdirat(root.fd, id, 0o700)
        return try root.folder(id)
    }

    private func place(_ p: CodeProject) throws -> Place {
        let live = try CodeFolder(URL(fileURLWithPath: p.path, isDirectory: true))
        guard let real = CodeFiles.real(data) else { throw CodeFault(ENOENT) }
        return Place(live: live, store: try store(p.id), own: try CodeFolder(real).thing)
    }

    func why(_ project: CodeProject) -> CodeErrorCode? {
        do { return try fits(CodeFolder(URL(fileURLWithPath: project.path, isDirectory: true))) ? nil : .copies_none } catch {
            let code = (error as? CodeFault)?.code
            return code == .not_now ? .copies_none : code
        }
    }

    /// Copies need the same APFS disk. Capiz's own data can't be a project.
    private func fits(_ live: CodeFolder) -> Bool {
        guard let root = try? root(), let real = CodeFiles.real(data), let own = try? CodeFolder(real).thing, root.thing.disk == live.thing.disk,
              (try? real.resourceValues(forKeys: [.volumeSupportsFileCloningKey]))?.volumeSupportsFileCloning == true else { return false }
        var at = live
        while !Self.isSame(at.thing, own) {
            guard let above = try? at.above() else { return false }
            if Self.isSame(above.thing, at.thing) { return true }
            at = above
        }
        return false
    }

    private static func isSame(_ a: CodeThing, _ b: CodeThing) -> Bool { a.disk == b.disk && a.number == b.number }
    private static func join(_ folder: String, _ name: String) -> String { folder.isEmpty ? name : folder + "/" + name }
    private static func isBelow(_ path: String, _ folder: String) -> Bool { path.utf8.starts(with: (folder + "/").utf8) }
    private static func sorted(_ paths: [String]) -> [String] { paths.sorted { $0.utf8.lexicographicallyPrecedes($1.utf8) } }
    private static func now() -> Int64 { Int64(clock_gettime_nsec_np(CLOCK_REALTIME)) }

    /// The path itself and everything above it, without "".
    private static func line(_ path: String) -> [String] {
        var out = [path], at = path
        while true {
            at = CodeFolder.split(at).folder
            if at.isEmpty { return out }
            out.append(at)
        }
    }

    /// git's own data is never compared, replaced or removed.
    private static func isRepository(_ name: String) -> Bool { name.lowercased() == ".git" }
    /// Written by the Finder whenever somebody looks into a folder.
    private static let noise: Set<String> = [".DS_Store"]

    // MARK: - Work in the background, one after the other for each project

    private func work<T>(_ project: String, _ body: @escaping () -> T) async -> T {
        await withCheckedContinuation { done in queue(project).async { done.resume(returning: Self.withoutLoading(body)) } }
    }

    private func queue(_ project: String) -> DispatchQueue {
        lock.lock(); defer { lock.unlock() }
        if let queue = queues[project] { return queue }
        let queue = DispatchQueue(label: "capiz.code.restore", qos: .userInitiated)
        queues[project] = queue
        return queue
    }

    /// A file that is only in iCloud gives an error in here instead of being loaded.
    private static func withoutLoading<T>(_ body: () -> T) -> T {
        let before = getiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_THREAD)
        setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_THREAD, IOPOL_MATERIALIZE_DATALESS_FILES_OFF)
        defer { setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_THREAD, max(before, 0)) }
        return body()
    }

    private func isRunning(_ project: String, _ n: Int) -> Bool { lock.lock(); defer { lock.unlock() }; return running.contains("\(project)/\(n)") }
    private func setRunning(_ project: String, _ n: Int, _ on: Bool) {
        lock.lock(); defer { lock.unlock() }
        if on { running.insert("\(project)/\(n)") } else { running.remove("\(project)/\(n)") }
    }

    // MARK: - Reading and writing points

    private func points(_ store: CodeFolder) -> [Point] {
        let names = (try? store.names()) ?? []
        return names.compactMap { Int($0) }.sorted().compactMap { point(store, $0) }
    }

    private func point(_ store: CodeFolder, _ n: Int) -> Point? {
        guard let point: Point = read("info.json", store, n), point.n == n else { return nil }
        return point
    }

    private func changes(_ store: CodeFolder, _ n: Int) -> [Touched]? { read("changes.json", store, n) }

    private func read<T: Decodable>(_ name: String, _ store: CodeFolder, _ n: Int) -> T? {
        guard let handle = try? store.folder("\(n)").file(name), let data = try? handle.readToEnd() else { return nil }
        return try? JSONDecoder().decode(T.self, from: data)
    }

    /// The old file stays until the new one is complete.
    private func write<T: Encodable>(_ value: T, _ name: String, _ store: CodeFolder, _ n: Int) throws {
        let data = try JSONEncoder().encode(value), folder = try store.folder("\(n)"), fresh = name + ".new"
        unlinkat(folder.fd, fresh, 0)
        let fd = openat(folder.fd, fresh, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw CodeFault() }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        try handle.write(contentsOf: data)
        // In this order on the disk too: first the list, then the changes in the project.
        guard fcntl(fd, F_BARRIERFSYNC) == 0 || fsync(fd) == 0 else { throw CodeFault() }
        guard renameat(folder.fd, fresh, folder.fd, name) == 0 else { throw CodeFault() }
    }

    /// Out of sight at once, deleted in the background.
    private func discard(_ store: CodeFolder, _ name: String) {
        guard let root = try? root(), let path = try? root.realPath() else { return }
        let gone = "gone-" + UUID().uuidString.lowercased()
        guard renameat(store.fd, name, root.fd, gone) == 0 else { return }
        Self.bin.async { Self.wipe(URL(fileURLWithPath: path).appendingPathComponent(gone)) }
    }

    /// `removefile` of macOS, with the types that removefile.h gives it. It is looked up by its name, because only the SDKs since macOS 27 show it to Swift.
    private typealias Remove = @convention(c) (_ path: UnsafePointer<CChar>, _ state: OpaquePointer?, _ flags: UInt32) -> Int32
    private static let remove = unsafeBitCast(dlsym(UnsafeMutableRawPointer(bitPattern: -2), "removefile"), to: Remove?.self)       // -2 is RTLD_DEFAULT

    /// Only for folders that `discard` has moved away.
    private static func wipe(_ gone: URL) {
        guard gone.lastPathComponent.hasPrefix("gone-"), gone.deletingLastPathComponent().lastPathComponent == "restore.noindex", let remove else { return }
        let all: UInt32 = 1 << 0                        // REMOVEFILE_RECURSIVE
        if remove(gone.path, nil, all) == 0 || errno == ENOENT { return }
        // Copies of locked files and of folders without permission to write are locked as well.
        guard let root = try? CodeFolder(gone.deletingLastPathComponent()) else { return }
        var waiting = [gone.lastPathComponent]
        while let path = waiting.popLast() {
            guard let (above, name) = try? root.parent(of: path) else { continue }
            unlock(above, name)
            fchmodat(above.fd, name, 0o700, AT_SYMLINK_NOFOLLOW)
            guard let folder = try? above.folder(name), let names = try? folder.names() else { continue }
            for child in names {
                guard let thing = try? folder.look(child) else { continue }
                if thing.kind == .folder { waiting.append(join(path, child)) } else if thing.flags != 0 { unlock(folder, child) }
            }
        }
        _ = remove(gone.path, nil, all)
    }

    /// Takes "Locked" off a copy.
    private static func unlock(_ folder: CodeFolder, _ name: String) {
        guard let thing = try? folder.look(name), thing.flags & UInt32(UF_IMMUTABLE | UF_APPEND) != 0 else { return }
        var want = attrlist(), flags: UInt32 = 0
        want.bitmapcount = UInt16(ATTR_BIT_MAP_COUNT)
        want.commonattr = attrgroup_t(ATTR_CMN_FLAGS)
        setattrlistat(folder.fd, name, &want, &flags, 4, UInt32(FSOPT_NOFOLLOW))
    }

    /// The last 20 stay. One in which nothing was changed is worth less than any other, so those go first. Copies that are the only place
    /// that still has git's data from before stay longer.
    private func dropOldest(_ store: CodeFolder) {
        var all = points(store)
        let git = Set(all.filter { $0.git == true }.suffix(3).map(\.n))
        while all.count > CodeLimit.points {
            // The newest one belongs to the request that begins, or is the way back from "Go back".
            let old = all.dropLast().filter { !git.contains($0.n) }
            guard let next = old.first(where: { $0.state == .closed && !$0.undo && $0.files == 0 }) ?? old.first else { return }
            discard(store, "\(next.n)")
            all.removeAll { $0.n == next.n }
        }
    }

    // MARK: - Comparing

    /// What is at a path. `unknown` is never the same as anything, so it is never touched.
    private enum State {
        case none
        case repository(CodeFolder, String)         // git's data: only ever added as a whole, where it is missing
        case folder(mode: mode_t)
        case thing(CodeFolder, String, CodeThing)   // a file or a link: below which folder, its path there
        case unknown

        var isNone: Bool { if case .none = self { return true }; return false }
        var isFolder: Bool { if case .folder = self { return true }; return false }
        var isUnknown: Bool { if case .unknown = self { return true }; return false }
        var kind: Kind {
            switch self {
            case .none: return .none
            case .repository: return .repository
            case .folder: return .folder
            case .thing(_, _, let thing): return thing.kind == .link ? .link : .file
            case .unknown: return .unknown
            }
        }
    }

    private static func state(_ root: CodeFolder, _ path: String) -> State {
        let found: CodeThing
        do {
            guard let thing = try root.find(path) else { return .none }
            found = thing
        } catch { return .unknown }
        guard found.disk == root.thing.disk, !found.isAway else { return .unknown }
        switch found.kind {
        case .folder: return isRepository(CodeFolder.split(path).name) ? .repository(root, path) : .folder(mode: found.mode)
        case .file, .link: return .thing(root, path, found)
        case .other: return .unknown
        }
    }

    /// A saved project folder, with what is missing in it.
    private struct Saved {
        let root: CodeFolder
        let missing: Set<CodeName>
        func state(_ path: String) -> State {
            if !missing.isEmpty && CodeRestore.line(path).contains(where: { missing.contains(CodeName($0)) }) { return .unknown }
            return CodeRestore.state(root, path)
        }
    }

    private func before(_ store: CodeFolder, _ point: Point) throws -> Saved {
        let root = try store.folder("\(point.n)/before")
        root.isFixed = true
        return Saved(root: root, missing: Set(point.notCovered.map(CodeName.init)))
    }

    /// `b` is in the project and `a` a copy of it that was made after `since`: then an untouched file needs no reading. `inPlace`: its folders
    /// are known to be the ones that were copied. If a whole folder has taken the place of another one its files are untouched as well.
    private static func isSame(_ a: State, _ b: State, since: Int64? = nil, inPlace: Bool? = nil) -> Bool {
        switch (a, b) {
        case (.none, .none), (.repository, .repository): return true
        case (.folder(let x), .folder(let y)): return x == y
        case (.thing(let rootA, let pathA, let x), .thing(let rootB, let pathB, let y)):
            guard x.kind == y.kind, x.size == y.size, x.kind == .link || x.mode == y.mode else { return false }
            if let since, x.changed == y.changed, y.touched < since, inPlace ?? isInPlace(rootA, rootB, pathB, since) { return true }
            guard let (folderA, nameA) = try? rootA.parent(of: pathA), let (folderB, nameB) = try? rootB.parent(of: pathB) else { return false }
            return hasSameContent(folderA, nameA, folderB, nameB, link: x.kind == .link)
        default: return false
        }
    }

    /// Nobody has touched the folder since, or it is the one that was copied: a new file in it changes its other dates, but not that of its birth.
    private static func isInPlace(_ saved: CodeThing, _ live: CodeThing, _ since: Int64) -> Bool { live.touched < since || saved.born == live.born }
    private static func isInPlace(_ saved: CodeFolder, _ live: CodeFolder, _ path: String, _ since: Int64) -> Bool {
        line(path).dropFirst().allSatisfy { folder in
            guard let there = try? live.find(folder) else { return false }
            return there.touched < since || (try? saved.find(folder)).map { $0.born == there.born } == true
        }
    }

    private static func hasSameContent(_ folderA: CodeFolder, _ nameA: String, _ folderB: CodeFolder, _ nameB: String, link: Bool) -> Bool {
        if link { return (try? folderA.linkTarget(nameA)).map { a in (try? folderB.linkTarget(nameB)) == a } ?? false }
        guard let a = try? folderA.file(nameA), let b = try? folderB.file(nameB) else { return false }
        return withExtendedLifetime((a, b)) {
            // Not `withUnsafeTemporaryAllocation`: built with the SDK of macOS 26 that takes it from the stack, and the stack of a queue is hardly larger.
            let size = 256 << 10, one = UnsafeMutableRawPointer.allocate(byteCount: 2 * size, alignment: 16), two = one + size
            defer { one.deallocate() }
            while true {
                let count = fill(a.fileDescriptor, one, size), other = fill(b.fileDescriptor, two, size)
                guard count >= 0, count == other, memcmp(one, two, count) == 0 else { return false }
                if count < size { return true }
            }
        }
    }

    /// Reads until the buffer is full or the file ends. -1: it can't be read.
    private static func fill(_ fd: Int32, _ buffer: UnsafeMutableRawPointer, _ size: Int) -> Int {
        var got = 0
        while got < size {
            let count = Darwin.read(fd, buffer + got, size - got)
            if count == 0 { break }
            if count > 0 { got += count } else if errno != EINTR { return -1 }
        }
        return got
    }

    private static func listing(_ root: CodeFolder, _ path: String) throws -> [CodeName: CodeThing] {
        let folder = try root.folder(path)
        var out: [CodeName: CodeThing] = [:]
        for name in try folder.names() where !noise.contains(name) {
            if let thing = try folder.look(name) { out[CodeName(name)] = thing }
        }
        return out
    }

    /// Walks through both folders at the same time. `unknown`: places that can't be compared; nothing below them is in the list.
    private static func compare(_ saved: CodeFolder, _ live: CodeFolder, without missing: Set<CodeName>, own: CodeThing,
                                since: Int64) throws -> (list: [Touched], unknown: [String]) {
        var list: [Touched] = [], unknown: [String] = []
        var waiting = [(path: "", inSaved: true, inLive: true, inPlace: true)]
        while let (path, inSaved, inLive, inPlace) = waiting.popLast() {
            let old: [CodeName: CodeThing], new: [CodeName: CodeThing]
            do {
                old = inSaved ? try listing(saved, path) : [:]
                new = inLive ? try listing(live, path) : [:]
            } catch {
                if path.isEmpty { throw error }
                unknown.append(path)
                continue
            }
            for name in Set(old.keys).union(new.keys) {
                let at = join(path, name.text), was = old[name].flatMap { $0.kind == .other ? nil : $0 }, now = new[name]
                if missing.contains(CodeName(at)) { continue }
                if isRepository(name.text) {
                    guard let was else { continue }
                    if now == nil { list.append(Touched(path: at, was: .repository, now: .none)) }
                    else if was.kind == .folder, now?.kind == .folder, hasLost(saved, live, at) { list.append(Touched(path: at, was: .repository, now: .repository)) }
                    continue
                }
                if let now {
                    if isSame(now, own) { continue }
                    if now.isAway || now.disk != live.thing.disk { unknown.append(at); continue }
                    if now.kind == .other {
                        if was != nil { list.append(Touched(path: at, was: kind(was), now: .unknown)) }
                        continue
                    }
                }
                let wasFolder = was?.kind == .folder, isFolder = now?.kind == .folder
                if wasFolder || isFolder { waiting.append((at, wasFolder, isFolder, inPlace && was != nil && now != nil && isInPlace(was!, now!, since))) }
                if let was, let now, wasFolder == isFolder {
                    if isFolder ? was.mode == now.mode
                        : isSame(.thing(saved, at, was), .thing(live, at, now), since: since, inPlace: inPlace) { continue }
                }
                if was != nil || now != nil {
                    list.append(Touched(path: at, was: kind(was), now: kind(now), mode: isFolder ? now.map { Int($0.mode) } : nil))
                }
            }
        }
        list.sort { $0.path.utf8.lexicographicallyPrecedes($1.path.utf8) }
        return (list, sorted(unknown))
    }

    /// Is something that git knew by a name (a branch, a tag, what was put aside, where one is) not to be found any more, not even in its
    /// diary? After every ordinary step, also after going back in git, it still is. After a new `git init` or a big clean-up it is not.
    private static func hasLost(_ saved: CodeFolder, _ live: CodeFolder, _ path: String) -> Bool {
        let old = gitNames(saved, path), now = gitNames(live, path)
        let gone = Set(old.values).subtracting(now.values)
        if gone.isEmpty { return false }
        var diary = Data()
        for file in gitFiles(live, join(path, "logs")) { diary.append(small(live, file)) }
        return gone.contains { diary.range(of: Data($0.utf8)) == nil }
    }

    /// Names in git's data with the number each one stands for.
    private static func gitNames(_ root: CodeFolder, _ path: String) -> [String: String] {
        func number(_ text: Substring) -> String? { text.count >= 40 && text.allSatisfy(\.isHexDigit) ? String(text) : nil }
        var names: [String: String] = [:]
        for line in String(decoding: small(root, join(path, "packed-refs")), as: UTF8.self).split(separator: "\n") {
            let parts = line.split(separator: " ", maxSplits: 1)
            if parts.count == 2, ["refs/heads/", "refs/tags/", "refs/stash"].contains(where: parts[1].hasPrefix), let number = number(parts[0]) { names[String(parts[1])] = number }
        }
        for file in [join(path, "HEAD"), join(path, "refs/stash")] + gitFiles(root, join(path, "refs/heads")) + gitFiles(root, join(path, "refs/tags")) {
            let text = String(decoding: small(root, file), as: UTF8.self)
            if let number = number(text.prefix { !$0.isWhitespace }) { names[String(file.dropFirst(path.count + 1))] = number }
        }
        return names
    }

    private static func gitFiles(_ root: CodeFolder, _ path: String) -> [String] {
        var files: [String] = [], waiting = [path]
        while let path = waiting.popLast(), files.count < 5_000 {
            for (name, thing) in (try? listing(root, path)) ?? [:] {
                if thing.kind == .folder { waiting.append(join(path, name.text)) } else if thing.kind == .file { files.append(join(path, name.text)) }
            }
        }
        return files
    }

    private static func small(_ root: CodeFolder, _ path: String) -> Data {
        guard let (folder, name) = try? root.parent(of: path), let handle = try? folder.file(name) else { return Data() }
        return (try? handle.read(upToCount: 16 << 20)) ?? Data()
    }

    private static func kind(_ thing: CodeThing?) -> Kind {
        switch thing?.kind {
        case nil: return .none
        case .file: return .file
        case .link: return .link
        case .folder: return .folder
        case .other: return .unknown
        }
    }

    // MARK: - Copying

    /// Looked through before copying, because a copy of a whole folder says nothing about what it left out (a disk that is mounted in it).
    private struct Survey {
        var out = Set<CodeName>()                   // can't be copied
        var split = Set<CodeName>()                 // folders with something in them that must be left out: never copied as a whole
        mutating func leave(_ path: String) { out.insert(CodeName(path)); part(path) }
        mutating func part(_ path: String) {
            for above in CodeRestore.line(path).dropFirst() { split.insert(CodeName(above)) }
            split.insert(CodeName(""))
        }
    }

    private static func survey(_ live: CodeFolder, own: CodeThing) throws -> Survey {
        var survey = Survey(), count = 0, waiting = [""]
        while let path = waiting.popLast() {
            let things: [CodeName: CodeThing]
            do { things = try listing(live, path) } catch {
                if path.isEmpty { throw error }
                survey.leave(path)
                continue
            }
            count += things.count
            guard count <= CodeLimit.entries else { throw CodeFault(E2BIG) }
            for (name, thing) in things where !isRepository(name.text) {
                let at = join(path, name.text)
                if isSame(thing, own) { survey.part(at); continue }
                let isShut = thing.kind == .file && thing.owner == geteuid() && thing.mode & 0o400 == 0
                if thing.isAway || isShut || thing.disk != live.thing.disk { survey.leave(at); continue }
                if thing.kind == .folder { waiting.append(at) }
            }
        }
        return survey
    }

    /// Fills the saved folder `path`, which is there and empty. What can't be copied is added to `survey.out`.
    private static func copy(_ live: CodeFolder, _ path: String, to saved: CodeFolder, own: CodeThing, _ survey: inout Survey) throws {
        for name in try live.folder(path).names() {
            let at = join(path, name)
            if survey.out.contains(CodeName(at)) { continue }
            guard let thing = try copyWhole(live, at, to: saved, own: own, &survey) else { continue }
            // Only folders come to this point. Half of git's data is worth nothing, so it is named as missing.
            if isRepository(name) { survey.leave(at); continue }
            do {
                let (above, name) = try saved.parent(of: at)
                guard mkdirat(above.fd, name, 0o700) == 0 else { throw CodeFault() }
                try copy(live, at, to: saved, own: own, &survey)
                guard fchmodat(above.fd, name, thing.mode, AT_SYMLINK_NOFOLLOW) == 0 else { throw CodeFault() }
            } catch let fault as CodeFault where fault.isDenied || fault.isMissing {
                survey.leave(at)
            }
        }
    }

    /// nil: done, or nothing more can be done. Else a folder that has to be copied piece by piece.
    private static func copyWhole(_ live: CodeFolder, _ path: String, to saved: CodeFolder, own: CodeThing, _ survey: inout Survey) throws -> CodeThing? {
        let (from, name) = try live.parent(of: path), (to, _) = try saved.parent(of: path)
        guard let thing = try from.look(name), !isSame(thing, own), thing.kind != .other else { return nil }
        if survey.split.contains(CodeName(path)) { return thing }
        if clonefileat(from.fd, name, to.fd, name, UInt32(CLONE_NOFOLLOW)) == 0 { return nil }
        let fault = CodeFault()
        if [ENOSPC, EDQUOT, EIO, ENOTSUP, EXDEV, EROFS].contains(fault.number) { throw fault }
        if fault.number == ENOENT { return nil }
        if thing.kind != .folder { survey.leave(path); return nil }
        return thing
    }

    /// Makes the point `n`. When this comes back, everything that is in the project now is either in the copy or named in `notCovered`.
    private func save(_ place: Place, _ n: Int, session: String, text: String, undo: Bool) throws -> Point {
        let name = "\(n)"
        if try place.store.look(name) != nil { discard(place.store, name) }
        guard mkdirat(place.store.fd, name, 0o700) == 0 else { throw CodeFault() }
        do {
            let clock = Self.now()
            var survey = try Self.survey(place.live, own: place.own)
            let folder = try place.store.folder(name)
            if !survey.split.isEmpty || fclonefileat(place.live.fd, folder.fd, "before", UInt32(CLONE_NOFOLLOW)) != 0 {
                guard mkdirat(folder.fd, "before", 0o700) == 0 else { throw CodeFault() }
                try Self.copy(place.live, "", to: folder.folder("before"), own: place.own, &survey)
            }
            copied?()
            // omp has not started yet: whatever is missing in the copy now was not added by the request, so it must never be removed.
            let since = clock - 100_000_000
            let check = try Self.compare(folder.folder("before"), place.live, without: survey.out, own: place.own, since: since)
            for new in check.list where new.was == .none { survey.out.insert(CodeName(new.path)) }
            for path in check.unknown { survey.out.insert(CodeName(path)) }
            let missing = survey.out.filter { path in !Self.line(path.text).dropFirst().contains { survey.out.contains(CodeName($0)) } }
            let point = Point(n: n, session: session, text: text, made: clock / 1_000_000, since: since, undo: undo,
                              notCovered: Self.sorted(missing.map(\.text)))
            try write(point, "info.json", place.store, n)
            return point
        } catch {
            discard(place.store, name)
            throw error
        }
    }

    /// Copies what a request changed and writes the list. Only then the point is `closed`.
    private func close(_ place: Place, _ old: Point, _ list: [Touched], unknown: [String], taken: Int64) throws {
        var point = old, list = list
        let folder = try place.store.folder("\(point.n)")
        if point.state == .closed {                 // omp worked on by itself: a crash from here on must bring us back here
            point.state = .open
            try write(point, "info.json", place.store, point.n)
        }
        if try folder.look("after") != nil { discard(folder, "after") }
        guard mkdirat(folder.fd, "after", 0o700) == 0 else { throw CodeFault() }
        let after = try folder.folder("after")
        var whole: String?                          // a new folder that was copied at once
        for i in list.indices {
            let entry = list[i]
            if let whole, Self.isBelow(entry.path, whole) { continue }
            let isNewFolder = entry.now == .folder && entry.was != .folder
            guard isNewFolder || [.file, .link].contains(entry.now) else { continue }
            if isNewFolder && unknown.contains(where: { Self.isBelow($0, entry.path) }) { continue }
            for above in Self.line(entry.path).dropFirst().reversed() { mkdirat(after.fd, above, 0o700) }
            var done = false
            do {
                let (from, name) = try place.live.parent(of: entry.path), (to, _) = try after.parent(of: entry.path)
                done = clonefileat(from.fd, name, to.fd, name, UInt32(CLONE_NOFOLLOW)) == 0
                if !done, [ENOSPC, EDQUOT, EIO].contains(errno) { throw CodeFault() }
            } catch let fault as CodeFault where fault.isMissing || fault.isDenied {}
            if isNewFolder { if done { whole = entry.path } } else if !done { list[i].now = .unknown }
        }
        point.state = .closed
        point.taken = taken
        point.unknown = unknown
        point.files = Self.files(list)
        if !point.undo { point.git = list.contains { $0.was == .repository } ? true : nil }
        point.paths = []; point.sources = []; point.mark = ""
        try write(list, "changes.json", place.store, point.n)
        try write(point, "info.json", place.store, point.n)
    }

    // MARK: - Around a request

    func before(_ p: CodeProject, _ n: Int, _ s: String, text: String) async -> CodePointInfo {
        await work(p.id) { [self] in
            var info = CodePointInfo(request: n, made: Self.now() / 1_000_000)
            do {
                let place = try place(p)
                guard fits(place.live) else { info.error = .copies_none; return info }
                settle(p.id, place, all: true)
                let point = try save(place, n, session: s, text: text, undo: false)
                setRunning(p.id, n, true)
                dropOldest(place.store)
                info.made = point.made
                info.notCovered = Self.short(point.notCovered)
            } catch {
                Log.error("code: no copy before request \(n), error \((error as? CodeFault)?.number ?? -1)")
                info.error = .copy_failed
            }
            return info
        }
    }

    func after(_ p: CodeProject, _ n: Int, free: [ClosedRange<Int64>]) async -> CodeChanges {
        await work(p.id) { [self] in
            defer { setRunning(p.id, n, false) }
            // A later point would hold the owner's changes too.
            guard let place = try? place(p), var point = points(place.store).last, point.n == n, !point.undo else { return }
            if !free.isEmpty { point.free = (point.free ?? []) + free }
            do { try finish(place, point, late: false) } catch {
                Log.error("code: no list of changes after request \(n), error \((error as? CodeFault)?.number ?? -1)")
            }
        }
        await count(p, n)
        return await changes(p, n)
    }

    private func finish(_ place: Place, _ point: Point, late: Bool) throws {
        let taken = Self.now() - 100_000_000
        let saved = try before(place.store, point)
        var (list, unknown) = try Self.compare(saved.root, place.live, without: saved.missing, own: place.own, since: point.since)
        let last = late ? lastSign(point.session, place) : nil, free = point.free ?? []
        for i in list.indices where late || !free.isEmpty {
            let time = Self.time(place.live, list[i].path)
            if late && (last == nil || time > last!) { list[i].late = true }
            // What is gone has only the date of its folder, which can be that of something else. It comes back, and that destroys nothing.
            if list[i].now != .none, free.contains(where: { $0.contains(time / 1_000_000) }) { list[i].late = true }
        }
        try close(place, point, list, unknown: unknown, taken: taken)
    }

    /// When omp last wrote into its own session. Capiz was closed while it worked, so what changed after that was not omp.
    private func lastSign(_ session: String, _ place: Place) -> Int64? {
        guard CodeField.session.accepts(session), let project = (try? place.store.realPath()).map({ ($0 as NSString).lastPathComponent }),
              let real = CodeFiles.real(data), let folder = try? CodeFolder(real).folder("code/sessions/\(project)/\(session)/omp") else { return nil }
        var last: Int64 = 0, waiting = [""], seen = 0
        while let path = waiting.popLast(), seen < 5_000 {
            for (name, thing) in (try? Self.listing(folder, path)) ?? [:] {
                seen += 1
                if thing.kind == .folder { waiting.append(Self.join(path, name.text)) } else { last = max(last, thing.changed) }
            }
        }
        // A newer omp has already written there.
        return last == 0 || last > started ? nil : last + 2_000_000_000
    }

    /// When something happened at this path; for something that is gone, when its folder changed.
    private static func time(_ live: CodeFolder, _ path: String) -> Int64 {
        for at in line(path) {
            if let thing = try? live.find(at) { return max(thing.touched, thing.changed) }
        }
        return live.thing.touched
    }

    func addFree(_ p: CodeProject, _ n: Int, _ time: ClosedRange<Int64>) { note(p, n) { $0.free = ($0.free ?? []) + [time] } }
    func setEntry(_ p: CodeProject, _ n: Int, _ entry: String) { note(p, n) { $0.entryId = entry } }

    private func note(_ p: CodeProject, _ n: Int, _ edit: @escaping (inout Point) -> Void) {
        queue(p.id).async { [self] in
            guard let store = try? store(p.id), var point = point(store, n) else { return }
            edit(&point)
            try? write(point, "info.json", store, n)
        }
    }

    func drop(_ p: CodeProject, _ n: Int) async {
        await work(p.id) { [self] in
            setRunning(p.id, n, false)
            if let store = try? store(p.id) { discard(store, "\(n)") }
        }
    }

    func removeAll(project id: String) async {
        await work(id) { [self] in
            if CodeField.id.accepts(id), let root = try? root() { discard(root, id) }
        }
    }

    // MARK: - After a crash

    func repair(_ projects: [CodeProject]) async {
        if let root = try? root(), let path = try? root.realPath() {
            for name in (try? root.names()) ?? [] where name.hasPrefix("gone-") {
                Self.bin.async { Self.wipe(URL(fileURLWithPath: path).appendingPathComponent(name)) }
            }
        }
        for p in projects {
            await work(p.id) { [self] in
                // Without the project folder everything waits: `settle` runs again before the next request and before "Go back".
                guard let place = try? place(p) else { return }
                for name in (try? place.store.names()) ?? [] {
                    if Int(name) != nil, isUnfinished(place.store, name) { discard(place.store, name) }
                }
                settle(p.id, place, all: false)
            }
        }
    }

    private func isUnfinished(_ store: CodeFolder, _ name: String) -> Bool {
        do { return try store.folder(name).look("info.json") == nil } catch { return false }
    }

    /// Ends what was left half done. `all`: also the request that runs now, because a new one begins.
    private func settle(_ project: String, _ place: Place, all: Bool) {
        for point in points(place.store) where point.state != .closed {
            let wasRunning = isRunning(project, point.n)
            if wasRunning && !all { continue }
            setRunning(project, point.n, false)
            do {
                if point.state == .going { _ = try putBack(place, point) }
                else if point.undo { discard(place.store, "\(point.n)") }       // nothing had been changed yet
                else { try finish(place, point, late: !wasRunning) }
            } catch {
                Log.error("code: request \(point.n) could not be finished, error \((error as? CodeFault)?.number ?? -1)")
            }
        }
    }

    // MARK: - Going back

    /// What is known about one path after some of the requests.
    private struct Trail {
        var state: State                            // as the last request left it
        var taken: Int64
        var touched: Touched
        var times: Int
        var own: Int?                               // the owner changed it before this request: his version is in the copy before it
        var isLate: Bool
    }

    /// What "Go back" will do. `look` shows it, `go` does it.
    private struct Way {
        var back: [Touched] = []                    // from what was before the request to what is now
        var yours: [String] = []                    // changed by the owner
        var closed: [String] = []                   // can't be told, or is git's: stays in any case
        var wanted = Wanted()
    }

    /// The wanted state of each path that is changed: the copy before which request has it.
    private struct Wanted {
        var copies: [Int: Saved] = [:]
        var sources: [CodeName: Int] = [:]
        var paths: [String] { CodeRestore.sorted(sources.keys.map(\.text)) }
        func state(_ path: String) -> State { sources[CodeName(path)].flatMap { copies[$0] }?.state(path) ?? .unknown }
        mutating func leave(_ folder: String) { sources = sources.filter { $0.key != CodeName(folder) && !CodeRestore.isBelow($0.key.text, folder) } }
    }

    /// The points from `n` on, oldest first. nil: there is no way back to `n`.
    private func chain(_ project: String, _ store: CodeFolder, _ n: Int) -> [Point]? {
        let all = points(store)
        guard let first = all.first(where: { $0.n == n }) else { return nil }
        let chain = all.filter { $0.n >= n && $0.made >= first.made }
        return chain.allSatisfy { $0.state == .closed || isRunning(project, $0.n) } ? chain : nil
    }

    /// Follows every path through all requests since the first one. If it is somewhere not as the last request had left it, the owner
    /// changed it: then it stays, or comes back as he had left it, unless `replaceYours`.
    private func way(_ place: Place, _ chain: [Point], replaceYours: Bool) throws -> Way {
        let to = chain[0], first = try before(place.store, to)
        var trails: [CodeName: Trail] = [:], works: [(path: String, n: Int)] = [], way = Way()
        for point in chain where point.state == .closed {       // else it is still running
            guard let list = changes(place.store, point.n) else { throw CodeFault(ENOENT) }
            let start = try before(place.store, point), after = try place.store.folder("\(point.n)/after")
            after.isFixed = true
            way.wanted.copies[point.n] = start
            for entry in list {
                let name = CodeName(entry.path), old = trails[name]
                if entry.was == .repository {
                    // Deleted: it comes back as it was just before that, with everything that was done in it until then.
                    if entry.now == .none { way.wanted.sources[name] = point.n }
                    continue
                }
                let isOwn = point.n != to.n && (old?.isLate == true || !Self.isSame(old?.state ?? first.state(entry.path), start.state(entry.path)))
                if isOwn { works.append((entry.path, point.n)) }
                let state: State
                switch entry.now {
                case .none, .repository: state = .none
                case .folder: state = .folder(mode: mode_t(entry.mode ?? 0o755))
                case .file, .link: state = Self.state(after, entry.path)
                case .unknown: state = .unknown
                }
                trails[name] = Trail(state: state, taken: point.taken, touched: entry, times: (old?.times ?? 0) + 1,
                                     own: isOwn ? point.n : old?.own, isLate: entry.late ?? false)
            }
        }
        for path in Self.sorted(trails.keys.map(\.text)) {
            let name = CodeName(path), trail = trails[name]!, target = first.state(path), now = Self.state(place.live, path)
            let own = trail.own.flatMap { way.wanted.copies[$0]?.state(path) }
            if target.isUnknown || now.isUnknown || own?.isUnknown == true { way.closed.append(path); continue }
            let isBack = Self.isSame(target, now, since: to.since)
            if trail.isLate || !Self.isSame(trail.state, now, since: trail.taken) {
                if isBack { continue }
                way.yours.append(path)
                if replaceYours { way.wanted.sources[name] = to.n }
            } else if let own, !Self.isSame(own, target) {
                way.yours.append(path)
                way.wanted.sources[name] = replaceYours ? to.n : trail.own
            } else if !isBack {
                var entry = Touched(path: path, was: target.kind, now: now.kind)
                if trail.times == 1 { entry.add = trail.touched.add; entry.del = trail.touched.del; entry.binary = trail.touched.binary }
                way.back.append(entry)
                way.wanted.sources[name] = to.n
            }
        }
        for (name, n) in way.wanted.sources where trails[name] == nil {        // git's data
            let was = way.wanted.copies[n]!.state(name.text)
            if Self.state(place.live, name.text).isNone && !was.isUnknown { way.back.append(Touched(path: name.text, was: .repository, now: .none)); continue }
            if was.isUnknown { way.closed.append(name.text) }
            way.wanted.sources[name] = nil
        }
        addFolders(place, &way.wanted)
        while true {
            let stuck = respelled(place, way.wanted)
            for folder in stuck { way.closed.append(folder.there); way.wanted.leave(folder.there); way.wanted.leave(folder.wanted) }
            let moved = replaceYours ? [] : moved(place, works, way.wanted)
            for path in moved { way.yours.append(path); way.wanted.sources[CodeName(path)] = nil }
            if stuck.isEmpty && moved.isEmpty { break }
        }
        way.back = way.back.filter { way.wanted.sources[CodeName($0.path)] != nil }.sorted { $0.path.utf8.lexicographicallyPrecedes($1.path.utf8) }
        way.yours = Self.sorted(way.yours)
        way.closed = Self.sorted(way.closed)
        return way
    }

    /// Folders that somebody has deleted since, but that are needed for something below them.
    private func addFolders(_ place: Place, _ wanted: inout Wanted) {
        for (path, n) in wanted.sources where !wanted.state(path.text).isNone {
            for above in Self.line(path.text).dropFirst() where wanted.sources[CodeName(above)] == nil {
                if Self.state(place.live, above).isNone, wanted.copies[n]?.state(above).isFolder == true { wanted.sources[CodeName(above)] = n }
            }
        }
    }

    /// "Src" is wanted, but there is "src", which most Macs take for the same. If the request made it and all of it goes, that is no problem.
    /// If somebody has put something into it, or it is his own, both stay out of "Go back".
    private func respelled(_ place: Place, _ wanted: Wanted) -> [(wanted: String, there: String)] {
        var stuck: [(wanted: String, there: String)] = []
        for path in wanted.sources.keys.map(\.text) where wanted.state(path).isFolder && Self.state(place.live, path).isNone {
            let above = CodeFolder.split(path).folder
            guard let (folder, name) = try? place.live.parent(of: path), (try? place.live.isExact(above, folder)) == true,
                  let there = try? folder.look(name), there.kind == .folder, let real = try? folder.realName(name) else { continue }
            if !goesCompletely(place, Self.join(above, real), wanted) { stuck.append((path, Self.join(above, real))) }
        }
        return stuck
    }

    private func goesCompletely(_ place: Place, _ folder: String, _ wanted: Wanted) -> Bool {
        var waiting = [folder]
        while let path = waiting.popLast() {
            guard wanted.state(path).isNone, let inside = try? Self.listing(place.live, path) else { return false }
            for (name, thing) in inside {
                let at = Self.join(path, name.text)
                if thing.kind == .folder { waiting.append(at) } else if !wanted.state(at).isNone { return false }
            }
        }
        return true
    }

    /// Files that would go, but that are work of the owner: a request had moved them there, and they will not be at their old place again.
    private func moved(_ place: Place, _ works: [(path: String, n: Int)], _ wanted: Wanted) -> [String] {
        var homeless: [Int64: [State]] = [:]
        for (path, n) in works {
            guard let own = wanted.copies[n]?.state(path), case .thing(_, _, let thing) = own, thing.kind == .file, thing.size > 0 else { continue }
            let then = wanted.sources[CodeName(path)] == nil ? Self.state(place.live, path) : wanted.state(path)
            if !Self.hasSameContent(own, then) { homeless[thing.size, default: []].append(own) }
        }
        if homeless.isEmpty { return [] }
        return wanted.sources.keys.map(\.text).filter { path in
            let now = Self.state(place.live, path)
            guard case .thing(_, _, let thing) = now, let works = homeless[thing.size], !Self.hasSameContent(now, wanted.state(path)) else { return false }
            return works.contains { Self.hasSameContent($0, now) }
        }
    }

    func look(_ p: CodeProject, _ n: Int) async -> Result<CodeBackPlan, CodeError> {
        await work(p.id) { [self] in
            do {
                let place = try place(p)
                settle(p.id, place, all: false)
                // Never an empty plan instead: that would say "nothing has changed since then".
                guard let chain = chain(p.id, place.store, n) else { return .failure(CodeError(.not_now)) }
                let way = try way(place, chain, replaceYours: false)
                return .success(CodeBackPlan(back: Self.rows(way.back).rows, files: Self.files(way.back), yours: Self.short(Self.sorted(way.yours + way.closed))))
            } catch { return .failure(CodeError((error as? CodeFault)?.code ?? .back_failed)) }
        }
    }

    func saved(_ p: CodeProject, _ n: Int) async -> URL? {
        await work(p.id) { [self] in
            guard let folder = try? store(p.id).folder("\(n)/before"), let path = try? folder.realPath() else { return nil }
            return URL(fileURLWithPath: path, isDirectory: true)
        }
    }

    func go(_ p: CodeProject, _ n: Int, undo: Int, replaceYours: Bool) async -> Result<CodeBackDone, CodeError> {
        await work(p.id) { [self] in
            let place: Place
            do { place = try self.place(p) } catch { return .failure(CodeError((error as? CodeFault)?.code ?? .back_failed)) }
            settle(p.id, place, all: false)
            guard let chain = chain(p.id, place.store, n), chain.allSatisfy({ $0.state == .closed }), undo > chain.last!.n else { return .failure(CodeError(.not_now)) }
            do {
                return .success(try go(place, chain, undo: undo, replaceYours: replaceYours))
            } catch {
                let code = (error as? CodeError)?.code ?? .back_failed
                Log.error("code: \(code.rawValue) before request \(n), error \((error as? CodeFault)?.number ?? -1)")
                return .failure(CodeError(code, detail: (error as? CodeFault).map { String(cString: strerror($0.number)) }))
            }
        }
    }

    private func go(_ place: Place, _ chain: [Point], undo: Int, replaceYours: Bool) throws -> CodeBackDone {
        let to = chain[0]
        var point = try save(place, undo, session: to.session, text: "Before going back", undo: true), hasBegun = false
        do {
            let way = try way(place, chain, replaceYours: replaceYours)
            point.conversations = Self.conversations(chain)
            point.to = to.n
            point.paths = way.wanted.paths
            point.sources = point.paths.map { way.wanted.sources[CodeName($0)]! }
            point.mark = ".capiz-" + UUID().uuidString.lowercased().prefix(8)
            point.state = .going
            try write(point, "info.json", place.store, undo)

            hasBegun = true
            var kept: [String]
            do {
                kept = try change(place.live, point.paths, from: before(place.store, point).state, to: way.wanted.state, since: point.since, mark: point.mark)
                // A file of the owner that a later request had changed or moved did not get its place back: better nothing at all than a
                // project without it.
                for (path, n) in zip(point.paths, point.sources) where n != to.n {
                    if case .thing = way.wanted.state(path), !Self.isSame(way.wanted.state(path), Self.state(place.live, path)) { throw CodeFault(EEXIST) }
                }
                try close(place, point, difference(place, point, way.wanted), unknown: [], taken: Self.now() - 100_000_000)
            } catch {
                throw (try? putBack(place, point)) == true ? error : CodeError(.back_partly)
            }
            dropOldest(place.store)
            kept += way.closed + (replaceYours ? [] : way.yours)
            // A folder that stays only because something in it stays needs no line of its own.
            let names = Set(kept.map(CodeName.init)), inner = Set(kept.flatMap { Self.line($0).dropFirst().map(CodeName.init) })
            return CodeBackDone(undo: undo, kept: Self.short(Self.sorted(names.subtracting(inner).map(\.text))), conversations: point.conversations)
        } catch {
            if !hasBegun { discard(place.store, "\(undo)") }
            throw error
        }
    }

    private func wanted(_ place: Place, _ point: Point) throws -> Wanted {
        var wanted = Wanted()
        for (path, n) in zip(point.paths, point.sources) {
            wanted.sources[CodeName(path)] = n
            if wanted.copies[n] == nil, let from = self.point(place.store, n) { wanted.copies[n] = try before(place.store, from) }
        }
        return wanted
    }

    /// The conversations that went on after the point, each from its earliest request, and those that only get other files.
    private static func conversations(_ chain: [Point]) -> [CodeBackDone.Conversation] {
        var out: [CodeBackDone.Conversation] = []
        for point in chain where !point.undo && !out.contains(where: { $0.session == point.session }) {
            // Before its first request after an undo point the files were not as they are at that point.
            out.append(.init(session: point.session, request: point.n, entry: chain[0].undo ? nil : point.entryId))
        }
        for session in chain.filter(\.undo).flatMap(\.conversations).map(\.session) where !out.contains(where: { $0.session == session }) {
            out.append(.init(session: session))
        }
        return out
    }

    /// What is different now from the point before "Go back". What is not as wanted either was changed by the owner in the meantime.
    private func difference(_ place: Place, _ point: Point, _ wanted: Wanted) throws -> [Touched] {
        let saved = try before(place.store, point)
        return point.paths.compactMap { path in
            let was = saved.state(path), now = Self.state(place.live, path)
            if case .repository = now { return nil }        // what came back is never removed again
            if Self.isSame(was, now, since: point.since) { return nil }
            var entry = Touched(path: path, was: was.kind, now: now.kind)
            if case .folder(let mode) = now { entry.mode = Int(mode) }
            if !Self.isSame(wanted.state(path), now) { entry.late = true }
            return entry
        }
    }

    /// Undoes a "Go back" that did not come to its end. true: the project is again exactly as it was, and the point is gone.
    /// Else the point stays, with all that is different.
    private func putBack(_ place: Place, _ point: Point) throws -> Bool {
        let saved = try before(place.store, point), wanted = try wanted(place, point)
        tidy(place.live, point, saved, wanted)
        _ = try? change(place.live, point.paths, from: wanted.state, to: saved.state, since: nil, mark: point.mark)
        tidy(place.live, point, saved, wanted)
        let rest = try difference(place, point, wanted)
        if rest.isEmpty { discard(place.store, "\(point.n)"); return true }
        try close(place, point, rest, unknown: [], taken: Self.now() - 100_000_000)
        return false
    }

    /// Removes the help files that a crash left behind.
    private func tidy(_ live: CodeFolder, _ point: Point, _ saved: Saved, _ wanted: Wanted) {
        for (i, path) in point.paths.enumerated() {
            guard let (folder, name) = try? live.parent(of: path), let thing = try? folder.look("\(point.mark)-\(i)") else { continue }
            let help = "\(point.mark)-\(i)", state = State.thing(folder, help, thing)
            if [saved.state(path), wanted.state(path)].contains(where: { Self.isSame($0, state) }) { unlinkat(folder.fd, help, 0); continue }
            // Neither of the two: the owner saved this file in the very moment before the crash, and it had just been moved aside.
            if renameatx_np(folder.fd, help, folder.fd, name, UInt32(RENAME_EXCL)) == 0 { continue }
            if Self.isSame(wanted.state(path), Self.state(live, path)), renameatx_np(folder.fd, help, folder.fd, name, UInt32(RENAME_SWAP)) == 0 {
                unlinkat(folder.fd, help, 0)
            }
        }
    }

    // MARK: - The only place that changes the project

    /// Makes `paths` as they are in `to`, but only where the project still has what is in `from`: anything else is somebody's newer work
    /// and stays. Gives back what stayed. An error means that the disk has a problem; then the caller undoes everything.
    private func change(_ live: CodeFolder, _ paths: [String], from: (String) -> State, to: (String) -> State, since: Int64?, mark: String) throws -> [String] {
        var kept = Set<CodeName>(), made = Set<CodeName>()
        let all = Array(paths.enumerated())

        // 1. What is not in `to`, or is a folder in one and a file in the other. The inside of a folder comes before the folder.
        for (i, path) in all.reversed() {
            let source = from(path), target = to(path), now = Self.state(live, path)
            guard target.isNone || target.isFolder != source.isFolder, !target.isUnknown, !Self.isSame(target, now) else { continue }
            switch now {
            case .none: break
            case .folder:
                if target.isFolder { break }
                if try !source.isFolder || !removeFolder(live, path) { kept.insert(CodeName(path)) }
            case .thing(_, _, let thing):
                if try !Self.isSame(source, now, since: since) || !remove(live, path, thing, "\(mark)-\(i)") { kept.insert(CodeName(path)) }
            case .repository: break
            case .unknown: kept.insert(CodeName(path))
            }
        }
        // 2. What is in `to`. A folder comes before its inside.
        for (i, path) in all where !kept.contains(CodeName(path)) {
            let source = from(path), target = to(path), now = Self.state(live, path)
            if target.isNone || Self.isSame(target, now) { continue }
            var done = false
            switch (target, now) {
            case (.folder, .none):
                done = try makeFolder(live, path)
                if done { made.insert(CodeName(path)) }
            case (.folder, .folder): done = true
            case (.repository(let root, _), .none): done = try add(live, path, root)
            case (.thing(let root, _, _), .none): if source.isNone || source.isFolder { done = try add(live, path, root) }
            case (.thing(let root, _, _), .thing(_, _, let thing)):
                if Self.isSame(source, now, since: since) { done = try replace(live, path, thing, root, "\(mark)-\(i)") }
            default: break
            }
            if !done { kept.insert(CodeName(path)) }
        }
        // 3. Permissions of folders, last: a folder that can't be written could not have been filled.
        for (_, path) in all.reversed() where !kept.contains(CodeName(path)) {
            guard case .folder(let mode) = to(path), case .folder(let now) = Self.state(live, path), mode != now else { continue }
            if case .folder(let old) = from(path), old != now, !made.contains(CodeName(path)) { kept.insert(CodeName(path)); continue }
            step?()
            let (folder, name) = try live.parent(of: path)
            if fchmodat(folder.fd, name, mode, AT_SYMLINK_NOFOLLOW) != 0 { kept.insert(CodeName(path)) }
        }
        return kept.map(\.text)
    }

    /// Runs one system call in the folder above `path`. true: done. false: not possible here, because it is locked or somebody was faster.
    private func act(_ live: CodeFolder, _ path: String, _ call: (CodeFolder, String) -> Int32) throws -> Bool {
        let folder: CodeFolder, name: String
        do { (folder, name) = try live.parent(of: path) } catch let fault as CodeFault where fault.isMissing || fault.isDenied { return false }
        guard folder.thing.disk == live.thing.disk, (try? live.isExact(CodeFolder.split(path).folder, folder)) == true else { return false }
        step?()
        if call(folder, name) == 0 { return true }
        var fault = CodeFault()
        if fault.number == EACCES, folder.thing.owner == geteuid(), folder.thing.mode & 0o200 == 0, fchmod(folder.fd, folder.thing.mode | 0o700) == 0 {
            // The request may have made folders that can't be written, as some package managers do.
            defer { fchmod(folder.fd, folder.thing.mode) }
            if call(folder, name) == 0 { return true }
            fault = CodeFault()
        }
        if fault.isMissing || fault.isDenied || [EEXIST, ENOTEMPTY, EISDIR, EBUSY].contains(fault.number) { return false }
        throw fault
    }

    /// Only an empty folder can go. A file of the Finder does not count as content.
    private func removeFolder(_ live: CodeFolder, _ path: String) throws -> Bool {
        if try act(live, path, { unlinkat($0.fd, $1, AT_REMOVEDIR) }) { return true }
        guard let folder = try? live.folder(path), let names = try? folder.names(), !names.isEmpty, names.allSatisfy(Self.noise.contains) else { return false }
        for name in names { unlinkat(folder.fd, name, 0) }
        return try act(live, path) { unlinkat($0.fd, $1, AT_REMOVEDIR) }
    }

    private func makeFolder(_ live: CodeFolder, _ path: String) throws -> Bool { try act(live, path) { mkdirat($0.fd, $1, 0o700) } }

    /// The copy appears complete or not at all, and never over something else.
    private func add(_ live: CodeFolder, _ path: String, _ saved: CodeFolder) throws -> Bool {
        let (from, source) = try saved.parent(of: path)
        return try act(live, path) { clonefileat(from.fd, source, $0.fd, $1, UInt32(CLONE_NOFOLLOW)) }
    }

    /// First moved aside, then looked at once more: a file that was saved in this very moment comes back.
    private func remove(_ live: CodeFolder, _ path: String, _ thing: CodeThing, _ help: String) throws -> Bool {
        guard try act(live, path, { renameatx_np($0.fd, $1, $0.fd, help, UInt32(RENAME_EXCL)) }) else { return false }
        let beside = Self.join(CodeFolder.split(path).folder, help), (folder, name) = try live.parent(of: path)
        guard let moved = try folder.look(help), moved.isStill(thing) else {
            _ = try act(live, path) { folder, _ in renameatx_np(folder.fd, help, folder.fd, name, UInt32(RENAME_EXCL)) }
            return false
        }
        return try act(live, beside) { unlinkat($0.fd, $1, 0) }
    }

    /// Puts the copy next to the file, lets the two change places at once, and looks at the old one again before it goes.
    private func replace(_ live: CodeFolder, _ path: String, _ thing: CodeThing, _ saved: CodeFolder, _ help: String) throws -> Bool {
        let beside = Self.join(CodeFolder.split(path).folder, help), (from, source) = try saved.parent(of: path)
        guard try act(live, beside, { clonefileat(from.fd, source, $0.fd, $1, UInt32(CLONE_NOFOLLOW)) }) else { return false }
        let (folder, name) = try live.parent(of: path)
        Self.unlock(folder, help)
        guard let copy = try folder.look(help) else { return false }
        let swap = { (folder: CodeFolder, _: String) in renameatx_np(folder.fd, help, folder.fd, name, UInt32(RENAME_SWAP)) }
        var isDone = try act(live, path, swap)
        if isDone, let old = try folder.look(help), !old.isStill(thing) {
            isDone = false
            guard try act(live, path, swap) else { return false }
        }
        // Whatever is beside the file now has a saved copy, or is one.
        if let rest = try folder.look(help), rest.isStill(isDone ? thing : copy) { _ = try act(live, beside) { unlinkat($0.fd, $1, 0) } }
        return isDone
    }

    // MARK: - For the page

    func list(_ p: CodeProject) async -> [CodeRestorePoint] {
        await work(p.id) { [self] in
            guard let store = try? store(p.id) else { return [] }
            return points(store).reversed().filter { $0.state != .going }.map {
                CodeRestorePoint(request: $0.n, session: $0.session, at: $0.made, text: $0.text, files: $0.files, undo: $0.undo, to: $0.to)
            }
        }
    }

    func changes(_ p: CodeProject, _ n: Int) async -> CodeChanges {
        await work(p.id) { [self] in
            guard let store = try? store(p.id), let point = point(store, n) else { return CodeChanges(changes: [], files: 0, notCovered: [], more: false) }
            let list = changes(store, n) ?? [], (rows, more) = Self.rows(list)
            let missing = Self.sorted(Array(Set((point.notCovered + point.unknown).map(CodeName.init))).map(\.text))
            return CodeChanges(changes: rows, files: Self.files(list), notCovered: Self.short(missing), more: more)
        }
    }

    /// The one way to count: a new folder is the files in it, never a file itself. git's data is one thing, whatever happened to it.
    private static func files(_ list: [Touched]) -> Int { list.filter { $0.isFile || $0.was == .repository }.count }

    /// Folders that programs fill by themselves. With more than a few changes in it, such a folder is one line.
    private static let generated: Set<String> = ["node_modules", ".venv", "venv", ".build", "dist", "build", "__pycache__", ".next", "target", "DerivedData", "Pods"]
    private static let fewFiles = 20, maxRows = 500, maxNames = 200

    private static func rows(_ list: [Touched]) -> (rows: [CodeChange], more: Bool) {
        var rows = rows(list) { path in
            let parts = path.split(separator: "/"), last = parts.firstIndex { generated.contains(String($0)) }
            return last.map { parts[...$0].joined(separator: "/") }
        }
        if rows.count > maxRows { rows = Self.rows(list) { path in path.utf8.firstIndex(of: UInt8(ascii: "/")).map { String(path[..<$0]) } } }
        return (Array(rows.prefix(maxRows)), rows.count > maxRows)
    }

    /// One row for each file; for a folder only if `group` names it and it has many, or if nothing else shows it.
    private static func rows(_ list: [Touched], group: (String) -> String?) -> [CodeChange] {
        var files: [CodeName: Int] = [:]
        let groups = list.map { group($0.path).map(CodeName.init) }
        for (entry, name) in zip(list, groups) where entry.isFile { if let name { files[name, default: 0] += 1 } }
        let big = Set(files.filter { $0.value > fewFiles }.keys)
        let kinds = Dictionary(list.filter { big.contains(CodeName($0.path)) }.map { (CodeName($0.path), kind($0)) }, uniquingKeysWith: { a, _ in a })
        let withInside = Set(list.map { CodeName(CodeFolder.split($0.path).folder) })
        var shown = Set<CodeName>()
        return zip(list, groups).compactMap { entry, name in
            if let name, big.contains(name) {
                guard shown.insert(name).inserted else { return nil }
                return CodeChange(path: name.text, kind: kinds[name] ?? .changed, folder: files[name])
            }
            if entry.isFile { return CodeChange(path: entry.path, kind: kind(entry), add: entry.add, del: entry.del, binary: entry.binary ?? false) }
            if entry.was == .repository { return CodeChange(path: entry.path, kind: kind(entry)) }
            return withInside.contains(CodeName(entry.path)) ? nil : CodeChange(path: entry.path, kind: kind(entry), folder: 0)
        }
    }

    private static func kind(_ entry: Touched) -> CodeChange.Kind { entry.was == .none ? .added : entry.now == .none ? .removed : .changed }

    /// Paths for a list on the page: many in one generated folder are one line.
    private static func short(_ paths: [String]) -> [String] {
        Array(rows(paths.map { Touched(path: $0, was: .file, now: .file) }) { path in
            let parts = path.split(separator: "/")
            return parts.firstIndex { generated.contains(String($0)) }.map { parts[...$0].joined(separator: "/") }
        }.map(\.path).prefix(maxNames))
    }

    // MARK: - Differences between two texts

    private enum Sides {
        case text(CodeJob)                          // `diff`, to be run
        case ready(CodeDiff)
    }
    private static let maxDiffed: Int64 = 20 << 20
    private static let nothing = CodeDiff(text: "", cut: false, binary: false), tooMuch = CodeDiff(text: "", cut: true, binary: false)

    func diff(_ p: CodeProject, _ n: Int, _ path: String) async -> CodeDiff {
        let sides: Sides = await work(p.id) { [self] in
            guard let store = try? store(p.id), let entry = changes(store, n)?.first(where: { CodeName($0.path) == CodeName(path) }) else { return .ready(Self.nothing) }
            return self.sides(store, n, [entry])[0]
        }
        return await Self.diff(sides, runner)
    }

    private static func diff(_ sides: Sides, _ runner: CodeRunning) async -> CodeDiff {
        switch sides {
        case .ready(let diff): return diff
        case .text(let job): return read(await runner.run(job))
        }
    }

    private static func read(_ result: CodeJobResult) -> CodeDiff {
        guard let status = result.status, status < 2 || result.cut else { return tooMuch }
        // Not every file is UTF-8; what does not fit becomes a replacement character.
        var lines = String(decoding: result.output, as: UTF8.self).split(separator: "\n", omittingEmptySubsequences: false)
        let cut = result.cut || lines.count > CodeLimit.diffLines + 1
        if cut { lines = Array(lines.dropLast().prefix(CodeLimit.diffLines)) + [""] }
        return CodeDiff(text: lines.joined(separator: "\n"), cut: cut, binary: false)
    }

    private func sides(_ store: CodeFolder, _ n: Int, _ list: [Touched]) -> [Sides] {
        guard let point = point(store, n), let base = try? store.realPath(), let saved = try? before(store, point),
              let after = try? store.folder("\(n)/after") else { return list.map { _ in .ready(Self.nothing) } }
        return list.map { Self.sides($0, saved, after, "\(base)/\(n)") }
    }

    /// Only for a path that is in the list of this request. Links are described by hand: `diff` would follow them.
    private static func sides(_ entry: Touched, _ saved: Saved, _ after: CodeFolder, _ base: String) -> Sides {
        guard entry.isFile else { return .ready(nothing) }
        let path = entry.path, old = saved.state(path), new = [.none, .folder].contains(entry.now) ? .none : state(after, path)
        if new.isUnknown || old.isUnknown { return .ready(tooMuch) }
        if [old.kind, new.kind].contains(.link) {
            return .ready(CodeDiff(text: describe(old, "-") + describe(new, "+"), cut: false, binary: false))
        }
        var files: [String] = []
        for (state, folder) in [(old, "before"), (new, "after")] {
            guard case .thing(let root, _, let thing) = state else { files.append("/dev/null"); continue }
            if thing.size > maxDiffed { return .ready(tooMuch) }
            if isBinary(root, path) { return .ready(CodeDiff(text: "", cut: false, binary: true)) }
            files.append("\(base)/\(folder)/\(path)")
        }
        if case .thing(_, _, let a) = old, case .thing(_, _, let b) = new, a.mode != b.mode, hasSameContent(old, new) {
            return .ready(CodeDiff(text: "-permissions \(String(a.mode, radix: 8))\n+permissions \(String(b.mode, radix: 8))\n", cut: false, binary: false))
        }
        let label = String(String.UnicodeScalarView(path.unicodeScalars.map { $0.properties.generalCategory == .control ? "?" : $0 }))
        return .text(CodeJob(program: URL(fileURLWithPath: "/usr/bin/diff"), arguments: ["-a", "-u", "-L", label, "-L", label] + files,
                             folder: URL(fileURLWithPath: base), environment: ["LC_ALL": "C", "PATH": "/usr/bin:/bin"],
                             byteLimit: CodeLimit.diffBytes, seconds: 10))
    }

    /// The bytes of two files, whatever their permissions are.
    private static func hasSameContent(_ a: State, _ b: State) -> Bool {
        guard case .thing(let rootA, let pathA, let x) = a, case .thing(let rootB, let pathB, let y) = b, x.kind == .file, y.kind == .file, x.size == y.size,
              let (folderA, nameA) = try? rootA.parent(of: pathA), let (folderB, nameB) = try? rootB.parent(of: pathB) else { return false }
        return hasSameContent(folderA, nameA, folderB, nameB, link: false)
    }

    private static func describe(_ state: State, _ sign: String) -> String {
        guard case .thing(let root, let path, let thing) = state else { return "" }
        guard thing.kind == .link else { return "\(sign)a file with \(thing.size) bytes\n" }
        let target = (try? root.parent(of: path)).flatMap { try? $0.folder.linkTarget($0.name) } ?? []
        return "\(sign)a link to \(String(decoding: target, as: UTF8.self))\n"
    }

    /// As git does it: a zero byte near the beginning.
    private static func isBinary(_ root: CodeFolder, _ path: String) -> Bool {
        guard let (folder, name) = try? root.parent(of: path), let handle = try? folder.file(name) else { return false }
        return (try? handle.read(upToCount: 8_000))??.contains(0) ?? false
    }

    /// Lines added and removed, for the list. Only for files that get a row of their own, and not for hundreds.
    private func count(_ p: CodeProject, _ n: Int) async {
        let jobs: [(path: String, sides: Sides)] = await work(p.id) { [self] in
            guard let store = try? store(p.id), let list = changes(store, n) else { return [] }
            let rows = Set(Self.rows(list).rows.filter { $0.folder == nil }.map { CodeName($0.path) })
            let few = Array(list.filter { $0.isFile && rows.contains(CodeName($0.path)) }.prefix(100))
            return Array(zip(few.map(\.path), sides(store, n, few)))
        }
        if jobs.isEmpty { return }
        var found: [CodeName: CodeDiff] = [:]
        let runner = runner
        for start in stride(from: 0, to: jobs.count, by: 8) {
            await withTaskGroup(of: (String, CodeDiff).self) { group in
                for (path, sides) in jobs[start..<min(start + 8, jobs.count)] {
                    group.addTask { (path, await Self.diff(sides, runner)) }
                }
                for await (path, diff) in group { found[CodeName(path)] = diff }
            }
        }
        let counted = found
        await work(p.id) { [self] in
            guard let store = try? store(p.id), var list = changes(store, n) else { return }
            for i in list.indices {
                guard let diff = counted[CodeName(list[i].path)] else { continue }
                list[i].binary = diff.binary
                if diff.cut || diff.binary { continue }
                let lines = diff.text.split(separator: "\n").drop { $0.hasPrefix("---") || $0.hasPrefix("+++") }
                if list[i].now != .none { list[i].add = lines.filter { $0.hasPrefix("+") }.count }
                if list[i].was != .none { list[i].del = lines.filter { $0.hasPrefix("-") }.count }
            }
            try? write(list, "changes.json", store, n)
        }
    }
}
