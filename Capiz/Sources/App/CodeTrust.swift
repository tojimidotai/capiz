import CryptoKit
import Darwin
import Foundation

/// What a project folder brings along that acts by itself as soon as omp opens it: settings, programs and servers. Texts for the agent
/// (AGENTS.md, rules, skills, commands in markdown) are not among it. It is only looked at: no program is started and no link is followed. But omp does
/// follow links, so a link at one of these places counts as something that the folder brings. The same for all that can't be read or is too much to read.
/// The look is capped, so it is quick also for a folder that was made to be slow. Any thread may call it.
enum CodeTrust {
    struct Look: Equatable {
        var brings: [CodeBrings]
        /// SHA-256 over the paths and the contents: another one as soon as something is new, gone or changed.
        var print: String
        var ownSettings: Bool
    }

    private struct Place { var kind: CodeBrings.Kind; var paths: [String]; var isFolder = false }

    private static let places = [
        Place(kind: .settings, paths: [".omp/config.yml", ".omp/settings.json"]),
        Place(kind: .programs, paths: ["", ".omp/"].flatMap { folder in
            ["lsp.json", ".lsp.json", "lsp.yaml", ".lsp.yaml", "lsp.yml", ".lsp.yml"].map { folder + $0 }
        }),
        Place(kind: .programs, paths: [".omp/extensions", ".omp/hooks", ".omp/tools", ".omp/commands", ".omp/plugins"], isFolder: true),
        Place(kind: .servers, paths: [
            ".mcp.json", "mcp.json", ".omp/mcp.json", ".omp/.mcp.json", ".claude/.mcp.json", ".claude/mcp.json", ".codex/config.toml",
            "opencode.json", "opencode.jsonc", ".opencode/opencode.json", ".opencode/opencode.jsonc", ".cursor/mcp.json", ".vscode/mcp.json"
        ])
    ]

    /// For each place. What lies beyond is not read, only its size and its date count.
    private static let deepest = 8, most = 3_000, bytes = 8 << 20, oneFile = 1 << 20
    /// Of each kind the owner sees so many names.
    private static let shown = 20

    /// nil: nothing that acts by itself.
    static func look(_ folder: URL) -> Look? {
        let root: Folder
        do { root = try Folder(AT_FDCWD, folder.path, follows: true) } catch {
            // No folder, or a closed one: omp can't read it either. Anything else is a passing trouble of this Mac: then nobody knows what is there, and no
            // earlier answer may fit.
            if let fault = error as? Fault, [ENOENT, ENOTDIR, EACCES, EPERM].contains(fault.number) { return nil }
            return Look(brings: [CodeBrings(kind: .programs, names: [clean(folder.lastPathComponent)])], print: UUID().uuidString, ownSettings: true)
        }
        var walk = Walk(), found: [CodeBrings.Kind: [String]] = [:]
        for place in places {
            for path in place.paths {
                let names = walk.look(path, in: root, isFolder: place.isFolder, isServers: place.kind == .servers)
                for name in names.map(clean) where found[place.kind]?.contains(name) != true { found[place.kind, default: []].append(name) }
            }
        }
        // Plugins of a folder above count for omp too, like those of the whole repository when only a part of it is the project. The owner's home folder is his own.
        for above in above(folder) {
            guard let upper = try? Folder(AT_FDCWD, above, follows: true) else { continue }
            if !walk.look(".omp/plugins", in: upper, isFolder: true, isServers: false).isEmpty {
                let name = clean((above as NSString).lastPathComponent) + "/.omp/plugins"
                if found[.programs]?.contains(name) != true { found[.programs, default: []].append(name) }
            }
        }
        guard !found.isEmpty else { return nil }
        let brings = CodeBrings.Kind.allCases.compactMap { kind in
            found[kind].map { CodeBrings(kind: kind, names: $0.count > shown ? $0.prefix(shown) + ["…"] : $0) }
        }
        return Look(brings: brings, print: walk.hash.finalize().map { String(format: "%02x", $0) }.joined(), ownSettings: found[.settings] != nil)
    }

    /// The folders around this one, up to the home folder or the disk, without those.
    private static func above(_ folder: URL) -> [String] {
        var out: [String] = [], path = folder.standardizedFileURL.path as NSString
        let home = (NSHomeDirectory() as NSString).standardizingPath
        while out.count < 32 {
            path = path.deletingLastPathComponent as NSString
            if path == "/" || path == "" || path as String == home { break }
            out.append(path as String)
        }
        return out
    }

    /// Names come from the folder: no signs that can't be seen or that turn the direction of a line.
    private static func clean(_ name: String) -> String {
        let hidden: Set<Unicode.GeneralCategory> = [.control, .format, .lineSeparator, .paragraphSeparator, .privateUse, .unassigned]
        return String(String.UnicodeScalarView(name.unicodeScalars.lazy.filter { !hidden.contains($0.properties.generalCategory) }.prefix(200)))
    }

    /// The names of the servers in a file, sorted, and no more than are needed. Empty if it is no JSON (comments are fine) or has none at the known places.
    private static func servers(_ data: Data) -> [String] {
        guard let file = (try? JSONSerialization.jsonObject(with: data, options: .json5Allowed)) as? [String: Any] else { return [] }
        var mcp = file["mcp"] as? [String: Any] ?? [:]
        let inner = mcp.removeValue(forKey: "servers")
        let names = Set([file["mcpServers"], file["servers"], inner, mcp].flatMap { ($0 as? [String: Any])?.keys.map { $0 } ?? [] })
        return Array(names.sorted().prefix(shown + 1))
    }

    // MARK: - The walk

    /// What the system said. Kept at once, because the next call may overwrite `errno`.
    private struct Fault: Error { let number = errno }

    /// An open folder. It stays the same one, also if somebody puts a link in its place meanwhile.
    private final class Folder {
        let fd: Int32
        init(_ at: Int32, _ path: String, follows: Bool = false) throws {
            fd = openat(at, path, O_RDONLY | O_DIRECTORY | O_CLOEXEC | (follows ? 0 : O_NOFOLLOW))
            if fd < 0 { throw Fault() }
        }
        deinit { if fd >= 0 { close(fd) } }

        /// At most `limit` names, in a fixed order. `all` is false if there are more, or one that can't be read.
        func names(_ limit: Int) -> (names: [String], all: Bool) {
            let copy = openat(fd, ".", O_RDONLY | O_DIRECTORY | O_CLOEXEC)
            guard copy >= 0 else { return ([], false) }
            guard let stream = fdopendir(copy) else { close(copy); return ([], false) }
            defer { closedir(stream) }
            var names: [String] = []
            while let entry = readdir(stream) {
                let name = withUnsafePointer(to: &entry.pointee.d_name) {
                    $0.withMemoryRebound(to: CChar.self, capacity: Int(entry.pointee.d_namlen) + 1) { String(validatingUTF8: $0) }
                }
                if name == "." || name == ".." { continue }
                guard names.count < limit, let name else { return (names.sorted(), false) }
                names.append(name)
            }
            return (names.sorted(), true)
        }
    }

    private struct Walk {
        var hash = SHA256()
        private var names: [String] = [], left = 0, room = 0
        /// What stands in the file at the place itself.
        private var content: Data?

        /// What to call the things at this place. Empty: there is nothing.
        mutating func look(_ path: String, in root: Folder, isFolder: Bool, isServers: Bool) -> [String] {
            (names, left, room, content) = ([], most, bytes, nil)
            let steps = path.split(separator: "/").map(String.init)
            if steps.count == 1 {
                take(path, path, in: root, isFolder: isFolder)
            } else if let info = thing(steps[0], steps[0], in: root), info.st_mode & S_IFMT == S_IFDIR {
                if let folder = try? Folder(root.fd, steps[0]) { take(steps[1], path, in: folder, isFolder: isFolder) } else { note(steps[0], "closed", info) }
            }
            guard isServers, let content else { return names }
            let servers = CodeTrust.servers(content)
            return servers.isEmpty ? names : servers
        }

        /// What `lstat` says. nil: there is nothing, or it is a link or something unknown, and then it is noted already.
        private mutating func thing(_ name: String, _ path: String, in folder: Folder) -> stat? {
            var info = stat()
            guard fstatat(folder.fd, name, &info, AT_SYMLINK_NOFOLLOW) == 0 else {
                if errno != ENOENT && errno != ENOTDIR { note(path, "closed") }
                return nil
            }
            // In iCloud and not on this Mac: a look inside would wait for the download.
            if info.st_flags & UInt32(SF_DATALESS) != 0 { note(path, "away", info); return nil }
            switch info.st_mode & S_IFMT {
            case S_IFREG, S_IFDIR: return info
            case S_IFLNK:
                var target = [CChar](repeating: 0, count: Int(MAXPATHLEN) + 1)
                let count = readlinkat(folder.fd, name, &target, Int(MAXPATHLEN))
                note(path, "link", content: Data(target.prefix(max(0, count)).map { UInt8(bitPattern: $0) }))
            default: note(path, "other")
            }
            return nil
        }

        /// `isFolder`: programs in a folder and below it count, by their endings. Else only a file does.
        private mutating func take(_ name: String, _ path: String, in folder: Folder, isFolder: Bool, depth: Int = 0) {
            guard let info = thing(name, path, in: folder) else { return }
            guard info.st_mode & S_IFMT == S_IFDIR else {
                let ending = (name as NSString).pathExtension.lowercased()
                if !isFolder || (depth > 0 && ["ts", "js", "mjs", "cjs", "json"].contains(ending)) { read(name, path, in: folder, info) }
                return
            }
            guard isFolder else { return }
            guard depth < deepest, left > 0, let inner = try? Folder(folder.fd, name) else { return note(path, "closed", info) }
            let (list, all) = inner.names(left)
            left -= list.count
            for name in list { take(name, path + "/" + name, in: inner, isFolder: true, depth: depth + 1) }
            if !all { note(path, "more", info) }
        }

        private mutating func read(_ name: String, _ path: String, in folder: Folder, _ info: stat) {
            let fd = openat(folder.fd, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
            guard fd >= 0 else { return note(path, "closed", info) }
            let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true), limit = min(room, oneFile)
            let data = limit > 0 ? (try? handle.read(upToCount: limit)) ?? Data() : Data()
            room -= data.count
            content = data
            // Only the beginning was read: the rest counts by its size and its date.
            if info.st_size > data.count { note(path, "cut", info, content: data) } else { note(path, "file", content: data) }
        }

        /// Each part with its length in front, so that nothing can look like something else. The date is the one that no program can set.
        private mutating func note(_ path: String, _ what: String, _ info: stat? = nil, content: Data = Data()) {
            if names.count <= shown { names.append(path) }
            let state = info.map { "\($0.st_size) \($0.st_ctimespec.tv_sec) \($0.st_ctimespec.tv_nsec)" } ?? ""
            for part in [Data(path.utf8), Data(what.utf8), Data(state.utf8), content] {
                hash.update(data: Data("\(part.count):".utf8))
                hash.update(data: part)
            }
        }
    }
}
