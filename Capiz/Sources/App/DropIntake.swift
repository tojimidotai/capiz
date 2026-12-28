import Foundation

/// Capiz (Stage 3, N3; EXTRAS §E5.3): takes dropped, chosen or pasted files into Capiz's attachments folder.
///
/// One item at a time, one descriptor per item (T-DD-1/2): `lstat` (no symlinks, no folders unless listed, no
/// devices) → `DropPolicy` by name → `open(O_RDONLY | O_NOFOLLOW | O_CLOEXEC)` → `fstat` on that descriptor (still the
/// same regular file, not an iCloud placeholder) → its real path (`F_GETPATH`) checked against the folders that hold
/// keys → the first bytes checked by content → copied from that descriptor into `<root>/<uuid>/<clean name>` (0600,
/// folder 0700) → size and identity checked again at the end (a file that changed while it was read is refused). The
/// `com.apple.quarantine` attribute is copied to the staged copy and never removed (T-DD-8). Nothing staged is ever
/// opened or run; images are never decoded here (T-DD-4: only their first bytes are looked at).
///
/// The layout is the attachments store's (`AttachmentStore`: `<id>/<name>` + `<id>/.meta.json`), so `files.get` /
/// `files.delete` work on staged items. No AppKit, no app paths: the caller passes the root and registers tokens on the
/// main thread (`LocalFileRegistry` is main-thread only). Runs on a background queue.
enum DropIntake {
    /// A staged item (EXTRAS §E7 `StagedItem`). `token` is filled in on the main thread by the caller.
    struct Item {
        var id: String
        var name: String
        var mime: String
        var size: Int
        var kind: DropPolicy.Kind
        var fromInternet: Bool
        var origin: String
        var file: URL
        var token: String = ""

        var dictionary: [String: Any] {
            ["id": id, "name": name, "mime": mime, "size": size, "kind": kind.rawValue, "token": token,
             "fromInternet": fromInternet, "origin": origin]
        }
    }

    struct Refusal {
        var name: String
        var reason: DropPolicy.Reason
        var listToken: String?

        var dictionary: [String: Any] {
            var out: [String: Any] = ["name": name, "reason": reason.rawValue]
            if let listToken { out["listToken"] = listToken }
            return out
        }
    }

    struct Result {
        var items: [Item] = []
        var refused: [Refusal] = []
    }

    /// What one intake may accept beyond `DropPolicy` (the picture well takes one PNG/JPEG/HEIC/WebP image only).
    struct Accepting {
        var imagesOnly = false
        var maxItems = DropPolicy.maxItems
        var allowedImageMimes: Set<String>? = nil
        static let any = Accepting()
        static let picture = Accepting(imagesOnly: true, maxItems: 1, allowedImageMimes: ["image/png", "image/jpeg", "image/heic", "image/webp"])
    }

    struct Environment {
        /// The attachments (or captures) root: `<root>/<uuid>/…`.
        var root: URL
        /// Folders whose contents are never attached, already resolved with `realpath` (`resolvedRoots`).
        var sensitiveRoots: [String]
        var folderTokens: FolderTokens
        var now: () -> Date = Date.init
        /// False: `root` is there already. If it is gone, so is whoever wanted the files, and nothing is stored ("Chat").
        var makesRoot = true
    }

    static let quarantineAttribute = "com.apple.quarantine"
    static let chunkBytes = 1 << 20

    /// Test hook (unit tests only): runs after the first chunk of a file was copied, with the source path.
    static var testHookAfterFirstChunk: ((String) -> Void)?

    // MARK: - Intake

    static func intake(urls: [URL], origin: String, env: Environment, accepting: Accepting = .any) -> Result {
        var result = Result()
        var totals: (items: Int, images: Int, bytes: Int64) = (0, 0, 0)
        for url in urls.prefix(64) {
            guard url.isFileURL else { continue }
            let path = url.standardizedFileURL.path
            let shown = DropPolicy.shownName(path)
            switch stageOne(path: path, origin: origin, env: env, accepting: accepting, totals: &totals) {
            case .success(let item): result.items.append(item)
            case .failure(let refusal): result.refused.append(Refusal(name: shown, reason: refusal.reason, listToken: refusal.listToken))
            }
        }
        if urls.count > 64 {
            result.refused.append(Refusal(name: "\(urls.count - 64) more", reason: .count, listToken: nil))
        }
        return result
    }

    struct Refused: Error { var reason: DropPolicy.Reason; var listToken: String? = nil }

    private static func stageOne(path: String, origin: String, env: Environment, accepting: Accepting,
                                 totals: inout (items: Int, images: Int, bytes: Int64)) -> Swift.Result<Item, Refused> {
        let name = (path as NSString).lastPathComponent
        var st = stat()
        guard lstat(path, &st) == 0 else { return .failure(Refused(reason: .unreadable)) }
        let type = st.st_mode & S_IFMT
        let isDir = type == S_IFDIR
        let isPackage = isDir && ((try? URL(fileURLWithPath: path).resourceValues(forKeys: [.isPackageKey]).isPackage) ?? false)
        let place = realPlace(of: path)
        let sensitive = place.map { DropPolicy.isInside($0, roots: env.sensitiveRoots) } ?? true
        if let reason = DropPolicy.decideBeforeOpen(name: name, isSymlink: type == S_IFLNK, isDirectory: isDir, isRegular: type == S_IFREG,
                                                    isPackage: isPackage, dataless: (st.st_flags & UInt32(SF_DATALESS)) != 0,
                                                    size: Int64(st.st_size), inSensitivePlace: sensitive, linkCount: Int(st.st_nlink)) {
            if reason == .folder, let place {
                if accepting.imagesOnly { return .failure(Refused(reason: .type)) }
                let token = env.folderTokens.issue(path: place, dev: st.st_dev, ino: st.st_ino, name: name)
                return .failure(Refused(reason: .folder, listToken: token))
            }
            return .failure(Refused(reason: reason))
        }
        guard let promised = DropPolicy.kindByName(name) else { return .failure(Refused(reason: .type)) }
        if accepting.imagesOnly && promised != .image { return .failure(Refused(reason: .type)) }

        let fd = open(path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        guard fd >= 0 else { return .failure(Refused(reason: errno == ELOOP ? .link : .unreadable)) }
        defer { close(fd) }
        var fst = stat()
        guard fstat(fd, &fst) == 0, (fst.st_mode & S_IFMT) == S_IFREG, fst.st_dev == st.st_dev, fst.st_ino == st.st_ino else {
            return .failure(Refused(reason: .unreadable))   // swapped between the look and the open
        }
        if (fst.st_flags & UInt32(SF_DATALESS)) != 0 { return .failure(Refused(reason: .icloud)) }
        // N3S-2: a hard link has other names the place checks never see (also checked on the descriptor itself).
        if fst.st_nlink > 1 { return .failure(Refused(reason: .link)) }
        let size = Int64(fst.st_size)
        guard size <= Int64(DropPolicy.maxBytes(for: promised)) else { return .failure(Refused(reason: .tooLarge)) }
        // The descriptor's own path (parent symlinks resolved): never anything in a folder that holds keys.
        if let real = descriptorPath(fd), DropPolicy.isInside(real, roots: env.sensitiveRoots) { return .failure(Refused(reason: .secret)) }

        var head = [UInt8](repeating: 0, count: DropPolicy.headBytes)
        let got = pread(fd, &head, head.count, 0)
        guard got >= 0 else { return .failure(Refused(reason: .unreadable)) }
        head = Array(head.prefix(got))
        let decision = DropPolicy.decide(name: name, head: head)
        guard let accepted = decision.accepted else { return .failure(Refused(reason: decision.reason ?? .type)) }
        if accepting.imagesOnly {
            guard accepted.kind == .image, accepting.allowedImageMimes?.contains(accepted.mime) ?? true else { return .failure(Refused(reason: .type)) }
        }
        if totals.items >= accepting.maxItems { return .failure(Refused(reason: .count)) }
        guard DropPolicy.fits(kind: accepted.kind, size: size, accepted: &totals) else { return .failure(Refused(reason: .count)) }

        let quarantine = readQuarantine(fd)
        do {
            let item = try store(from: fd, expected: fst, name: DropPolicy.storedName(name), mime: accepted.mime, kind: accepted.kind,
                                 origin: origin, quarantine: quarantine, sourcePath: path, env: env)
            return .success(item)
        } catch let refused as Refused {
            totals.items -= 1; totals.bytes -= size; if accepted.kind == .image { totals.images -= 1 }
            return .failure(refused)
        } catch {
            totals.items -= 1; totals.bytes -= size; if accepted.kind == .image { totals.images -= 1 }
            return .failure(Refused(reason: .unreadable))
        }
    }

    /// Pasted bytes (the quick-ask panel's ⌘V with an image): the same content check, then the same store layout. `quarantine`: they came over the network, so
    /// macOS looks at the copy before another app opens it, as at a download.
    static func stage(data: Data, name: String, origin: String, env: Environment, accepting: Accepting = .any, quarantine: Bool = false) -> Swift.Result<Item, Refused> {
        let head = [UInt8](data.prefix(DropPolicy.headBytes))
        let decision = DropPolicy.decide(name: name, head: head)
        guard let accepted = decision.accepted else { return .failure(Refused(reason: decision.reason ?? .type)) }
        if accepting.imagesOnly, accepted.kind != .image { return .failure(Refused(reason: .type)) }
        guard data.count <= DropPolicy.maxBytes(for: accepted.kind) else { return .failure(Refused(reason: .tooLarge)) }
        do {
            let (id, folder, file) = try makeSlot(env, name: DropPolicy.storedName(name))
            do {
                let out = open(file.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
                guard out >= 0 else { throw Refused(reason: .unreadable) }
                defer { close(out) }
                try data.withUnsafeBytes { raw in
                    guard let base = raw.baseAddress else { return }
                    try writeAll(out, base, raw.count)
                }
                if quarantine {
                    let mark = Array("0081;\(String(Int(env.now().timeIntervalSince1970), radix: 16));Capiz;".utf8)
                    guard fsetxattr(out, quarantineAttribute, mark, mark.count, 0, 0) == 0 else { throw Refused(reason: .unreadable) }
                }
                try writeMeta(folder: folder, id: id, name: file.lastPathComponent, mime: accepted.mime, size: data.count,
                              origin: origin, fromInternet: quarantine, now: env.now())
                return .success(Item(id: id, name: file.lastPathComponent, mime: accepted.mime, size: data.count, kind: accepted.kind,
                                     fromInternet: quarantine, origin: origin, file: file))
            } catch {
                try? FileManager.default.removeItem(at: folder)
                throw error
            }
        } catch let refused as Refused {
            return .failure(refused)
        } catch {
            return .failure(Refused(reason: .unreadable))
        }
    }

    // MARK: - Store

    private static func store(from fd: Int32, expected: stat, name: String, mime: String, kind: DropPolicy.Kind, origin: String,
                              quarantine: [UInt8]?, sourcePath: String, env: Environment) throws -> Item {
        let (id, folder, file) = try makeSlot(env, name: name)
        do {
            let out = open(file.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
            guard out >= 0 else { throw Refused(reason: .unreadable) }
            defer { close(out) }
            let limit = Int64(expected.st_size)
            var copied: Int64 = 0
            var buffer = [UInt8](repeating: 0, count: chunkBytes)
            var first = true
            while true {
                let n = pread(fd, &buffer, buffer.count, off_t(copied))
                if n < 0 { throw Refused(reason: .unreadable) }
                if n == 0 { break }
                copied += Int64(n)
                if copied > limit { throw Refused(reason: .unreadable) }   // it grew while being read
                try buffer.withUnsafeBytes { raw in try writeAll(out, raw.baseAddress!, n) }
                if first { first = false; testHookAfterFirstChunk?(sourcePath) }
            }
            var after = stat()
            guard fstat(fd, &after) == 0, copied == limit, Int64(after.st_size) == limit, after.st_ino == expected.st_ino,
                  after.st_mtimespec.tv_sec == expected.st_mtimespec.tv_sec, after.st_mtimespec.tv_nsec == expected.st_mtimespec.tv_nsec else {
                throw Refused(reason: .unreadable)   // changed while it was read
            }
            if let quarantine, !quarantine.isEmpty {
                _ = quarantine.withUnsafeBytes { raw in fsetxattr(out, quarantineAttribute, raw.baseAddress, raw.count, 0, 0) }
            }
            fchmod(out, 0o600)
            try writeMeta(folder: folder, id: id, name: file.lastPathComponent, mime: mime, size: Int(copied), origin: origin,
                          fromInternet: quarantine != nil, now: env.now())
            return Item(id: id, name: file.lastPathComponent, mime: mime, size: Int(copied), kind: kind, fromInternet: quarantine != nil,
                        origin: origin, file: file)
        } catch {
            try? FileManager.default.removeItem(at: folder)
            throw error
        }
    }

    private static func makeSlot(_ env: Environment, name: String) throws -> (String, URL, URL) {
        if env.makesRoot { try FileManager.default.createDirectory(at: env.root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700]) }
        let id = UUID().uuidString.lowercased()
        let folder = env.root.appendingPathComponent(id, isDirectory: true)
        guard mkdir(folder.path, 0o700) == 0 else { throw Refused(reason: .unreadable) }
        return (id, folder, folder.appendingPathComponent(name))
    }

    private static func writeAll(_ fd: Int32, _ base: UnsafeRawPointer, _ count: Int) throws {
        var done = 0
        while done < count {
            let n = write(fd, base + done, count - done)
            if n < 0 { if errno == EINTR { continue }; throw Refused(reason: .unreadable) }
            done += n
        }
    }

    static func writeMeta(folder: URL, id: String, name: String, mime: String, size: Int, origin: String, fromInternet: Bool,
                          now: Date, extra: [String: Any] = [:]) throws {
        var meta: [String: Any] = ["id": id, "name": name, "mime": mime, "size": size,
                                   "createdAt": Int(now.timeIntervalSince1970 * 1000), "origin": origin, "fromInternet": fromInternet]
        for (key, value) in extra { meta[key] = value }
        let data = try JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys])
        let url = folder.appendingPathComponent(".meta.json")
        try data.write(to: url, options: [.atomic])
        chmod(url.path, 0o600)
    }

    // MARK: - Helpers

    /// The real path of where `path` sits: its parent resolved with `realpath`, plus its own name (the item itself is
    /// never followed). nil when the parent can't be resolved.
    static func realPlace(of path: String) -> String? {
        let parent = (path as NSString).deletingLastPathComponent
        guard let resolved = realpath(parent, nil) else { return nil }
        defer { free(resolved) }
        let base = String(cString: resolved)
        return (base == "/" ? "" : base) + "/" + (path as NSString).lastPathComponent
    }

    static func descriptorPath(_ fd: Int32) -> String? {
        var buffer = [CChar](repeating: 0, count: Int(MAXPATHLEN))
        guard fcntl(fd, F_GETPATH, &buffer) != -1 else { return nil }
        return String(cString: buffer)
    }

    static func readQuarantine(_ fd: Int32) -> [UInt8]? {
        var buffer = [UInt8](repeating: 0, count: 1024)
        let n = fgetxattr(fd, quarantineAttribute, &buffer, buffer.count, 0, 0)
        return n > 0 ? Array(buffer.prefix(n)) : nil
    }

    /// `realpath` for each root that exists (the folder may itself be a symlink), the root as given otherwise.
    static func resolvedRoots(_ roots: [String]) -> [String] {
        var out: [String] = []
        for root in roots {
            out.append(root)
            if let resolved = realpath(root, nil) {
                let r = String(cString: resolved)
                free(resolved)
                if r != root { out.append(r) }
            }
        }
        return out
    }

    // MARK: - Folder lists (`drop.folderList`)

    /// One-time tokens for "Attach a list of the files in “Project”": the folder checked at drop time (device and inode),
    /// valid for two minutes, used once.
    final class FolderTokens {
        struct Entry { let path: String; let dev: dev_t; let ino: ino_t; let name: String; let expires: TimeInterval }
        private var entries: [String: Entry] = [:]
        private let lock = NSLock()
        static let lifetime: TimeInterval = 120
        var clock: () -> TimeInterval = { ProcessInfo.processInfo.systemUptime }

        func issue(path: String, dev: dev_t, ino: ino_t, name: String) -> String {
            lock.lock(); defer { lock.unlock() }
            let now = clock()
            entries = entries.filter { $0.value.expires > now }
            if entries.count >= 32, let oldest = entries.min(by: { $0.value.expires < $1.value.expires })?.key { entries.removeValue(forKey: oldest) }
            let token = UUID().uuidString.lowercased()
            entries[token] = Entry(path: path, dev: dev, ino: ino, name: name, expires: now + Self.lifetime)
            return token
        }

        func take(_ token: String) -> Entry? {
            lock.lock(); defer { lock.unlock() }
            guard let entry = entries.removeValue(forKey: token.lowercased()), entry.expires > clock() else { return nil }
            return entry
        }
    }

    static let folderListMaxEntries = 300
    static let folderListMaxDepth = 4

    /// `{name, count, text}`: names and sizes only (no contents), hidden files skipped, packages and symlinked folders
    /// not entered, at most 300 entries and 4 levels. nil when the token is unknown, used or expired, or the folder is
    /// no longer the one that was dropped.
    static func folderList(token: String, tokens: FolderTokens) -> [String: Any]? {
        guard let entry = tokens.take(token) else { return nil }
        let fd = open(entry.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
        guard fd >= 0 else { return nil }
        var st = stat()
        let same = fstat(fd, &st) == 0 && st.st_dev == entry.dev && st.st_ino == entry.ino
        close(fd)
        guard same else { return nil }
        let root = URL(fileURLWithPath: entry.path, isDirectory: true)
        let keys: [URLResourceKey] = [.isDirectoryKey, .isSymbolicLinkKey, .fileSizeKey, .isPackageKey]
        guard let walker = FileManager.default.enumerator(at: root, includingPropertiesForKeys: keys,
                                                          options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { return nil }
        var lines: [String] = []
        var count = 0
        var more = false
        let rootDepth = root.standardizedFileURL.pathComponents.count
        while let next = walker.nextObject() as? URL {
            let values = try? next.resourceValues(forKeys: Set(keys))
            let parts = next.standardizedFileURL.pathComponents.dropFirst(rootDepth).map { cleanComponent($0) }
            if parts.count > folderListMaxDepth { walker.skipDescendants(); continue }
            if values?.isSymbolicLink == true { continue }
            if count >= folderListMaxEntries { more = true; break }
            let rel = parts.joined(separator: "/")
            if values?.isDirectory == true {
                if values?.isPackage == true { lines.append("- \(rel) (app or package, not listed)") } else { lines.append("- \(rel)/") }
                if parts.count >= folderListMaxDepth { walker.skipDescendants() }
            } else {
                lines.append("- \(rel) · \(sizeText(values?.fileSize ?? 0))")
            }
            count += 1
        }
        let shown = cleanComponent(entry.name)
        var text = "Files in “\(shown)” (names and sizes only, no contents):\n" + lines.joined(separator: "\n")
        if more { text += "\n- … more files not listed (the first \(folderListMaxEntries) are shown)" }
        if lines.isEmpty { text += "\n(no files)" }
        return ["name": shown, "count": count, "text": String(text.prefix(48_000))]
    }

    static func cleanComponent(_ raw: String) -> String {
        let cleaned = DisplayText.singleLine(raw)
        return cleaned.count > 120 ? String(cleaned.prefix(119)) + "…" : cleaned
    }

    static func sizeText(_ bytes: Int) -> String {
        if bytes < 1024 { return "\(bytes) bytes" }
        if bytes < 1024 * 1024 { return "\(Int((Double(bytes) / 1024).rounded())) KB" }
        return String(format: "%.1f MB", Double(bytes) / 1_048_576)
    }
}
