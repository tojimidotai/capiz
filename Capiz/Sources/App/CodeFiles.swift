import AppKit
import Foundation
import UniformTypeIdentifiers

/// Files of a project, for the preview, the checks, the restore points and the buttons "Show in Finder" and "Open".
/// Paths come from the page, from omp or from a web page, so they are only data: everything is reached from the open project folder,
/// and a link on the way or at the end is never followed.

// MARK: - Folders and names

/// What the system said. Kept at once, because the next call may overwrite `errno`.
struct CodeFault: Error {
    let number: Int32
    init(_ number: Int32 = errno) { self.number = number }
    /// There is nothing at this path, or only through a link.
    var isMissing: Bool { [ENOENT, ENOTDIR, ELOOP].contains(number) }
    var isDenied: Bool { [EACCES, EPERM].contains(number) }
    /// For the owner of a project folder.
    var code: CodeErrorCode { isMissing ? .folder_gone : isDenied ? .folder_denied : .not_now }
}

/// A name or path compared byte by byte. For Swift the two ways to write "é" are equal; on a disk they are two spellings.
struct CodeName: Hashable {
    let text: String
    init(_ text: String) { self.text = text }
    static func == (a: CodeName, b: CodeName) -> Bool { a.text.utf8.elementsEqual(b.text.utf8) }
    func hash(into hasher: inout Hasher) {
        var text = text
        text.withUTF8 { hasher.combine(bytes: UnsafeRawBufferPointer($0)) }
    }
}

/// What `lstat` says about one thing in a folder.
struct CodeThing {
    enum Kind { case file, link, folder, other }
    let kind: Kind
    let mode: mode_t                // the nine permission bits
    let size: Int64
    let changed: Int64              // content, in nanoseconds
    let touched: Int64              // anything at all, also a new name. Programs can't set this one
    let born: Int64                 // an APFS copy has the date of the original
    let disk: dev_t
    let number: ino_t
    let owner: uid_t
    let flags: UInt32

    init(_ s: stat) {
        switch s.st_mode & S_IFMT {
        case S_IFREG: kind = .file
        case S_IFLNK: kind = .link
        case S_IFDIR: kind = .folder
        default: kind = .other
        }
        mode = s.st_mode & 0o777
        size = s.st_size
        changed = Int64(s.st_mtimespec.tv_sec) * 1_000_000_000 + Int64(s.st_mtimespec.tv_nsec)
        touched = Int64(s.st_ctimespec.tv_sec) * 1_000_000_000 + Int64(s.st_ctimespec.tv_nsec)
        born = Int64(s.st_birthtimespec.tv_sec) * 1_000_000_000 + Int64(s.st_birthtimespec.tv_nsec)
        disk = s.st_dev; number = s.st_ino; owner = s.st_uid; flags = s.st_flags
    }

    /// Lies in iCloud and not on this Mac.
    var isAway: Bool { flags & UInt32(SF_DATALESS) != 0 }
    /// Still the same file with the same content. A new name is allowed.
    func isStill(_ other: CodeThing) -> Bool {
        kind == other.kind && number == other.number && disk == other.disk && size == other.size && changed == other.changed
    }
}

/// An open folder. It stays the same folder even if somebody moves it or puts a link in its place.
final class CodeFolder {
    let fd: Int32
    let thing: CodeThing

    private init(open fd: Int32) throws {
        guard fd >= 0 else { throw CodeFault() }
        var s = stat()
        guard fstat(fd, &s) == 0 else { let fault = CodeFault(); close(fd); throw fault }
        self.fd = fd
        thing = CodeThing(s)
    }
    deinit { close(fd) }

    private static let how = O_RDONLY | O_DIRECTORY | O_NOFOLLOW_ANY | O_CLOEXEC

    /// `url` must be a real path, without any link in it.
    convenience init(_ url: URL) throws { try self.init(open: Darwin.open(url.path, CodeFolder.how)) }

    /// Only for saved copies, in which nothing moves: the last folder stays open, because its files are mostly asked for one after the other.
    var isFixed = false
    private var last: (path: String, folder: CodeFolder)?

    /// A folder below this one; "" is this one.
    func folder(_ path: String) throws -> CodeFolder {
        if let last, last.path == path { return last.folder }
        // The system takes at most 1,024 bytes at once.
        let steps = path.isEmpty ? ["."] : path.utf8.count < 1_000 ? [path] : path.split(separator: "/").map(String.init)
        var at = self
        for step in steps { at = try CodeFolder(open: openat(at.fd, step, CodeFolder.how)) }
        if isFixed { last = (path, at) }
        return at
    }

    func parent(of path: String) throws -> (folder: CodeFolder, name: String) {
        let (folder, name) = CodeFolder.split(path)
        return (folder.isEmpty ? self : try self.folder(folder), name)
    }

    func above() throws -> CodeFolder { try CodeFolder(open: openat(fd, "..", CodeFolder.how)) }

    /// All names, or an error: half a list would look like deleted files.
    func names() throws -> [String] {
        let copy = openat(fd, ".", CodeFolder.how)
        guard copy >= 0 else { throw CodeFault() }
        guard let stream = fdopendir(copy) else { let fault = CodeFault(); close(copy); throw fault }
        defer { closedir(stream) }
        var out: [String] = []
        while true {
            errno = 0
            guard let entry = readdir(stream) else {
                if errno != 0 { throw CodeFault() }
                return out
            }
            let name = withUnsafePointer(to: &entry.pointee.d_name) {
                $0.withMemoryRebound(to: CChar.self, capacity: Int(entry.pointee.d_namlen) + 1) { String(validatingUTF8: $0) }
            }
            guard let name else { throw CodeFault(EILSEQ) }
            if name != "." && name != ".." { out.append(name) }
        }
    }

    /// nil: there is nothing with this name.
    func look(_ name: String) throws -> CodeThing? {
        var s = stat()
        if fstatat(fd, name, &s, AT_SYMLINK_NOFOLLOW) == 0 { return CodeThing(s) }
        let fault = CodeFault()
        if fault.number == ENOENT { return nil }
        throw fault
    }

    /// The thing at a path with exactly these letters. Most Macs also find "readme" as "README", which is a different entry in a list.
    func find(_ path: String) throws -> CodeThing? {
        let folder: CodeFolder, name: String
        do { (folder, name) = try parent(of: path) } catch let fault as CodeFault where fault.isMissing { return nil }
        guard let thing = try folder.look(name) else { return nil }
        guard CodeName(try folder.realName(name)) == CodeName(name), try isExact(CodeFolder.split(path).folder, folder) else { return nil }
        return thing
    }

    /// `folder` was opened with `path`: is that really how it is spelled?
    func isExact(_ path: String, _ folder: CodeFolder) throws -> Bool {
        if path.isEmpty { return true }
        let real = try folder.realPath(), start = try realPath()
        return CodeName(real) == CodeName(start + "/" + path)
    }

    func linkTarget(_ name: String) throws -> [UInt8] {
        var buffer = [UInt8](repeating: 0, count: Int(PATH_MAX) + 1)
        let count = readlinkat(fd, name, &buffer, buffer.count)
        guard count >= 0 else { throw CodeFault() }
        return Array(buffer[0..<count])
    }

    /// A regular file, open for reading. Never waits, as a pipe with this name would make it.
    func file(_ name: String) throws -> FileHandle {
        let fd = openat(fd, name, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw CodeFault() }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        var s = stat()
        guard fstat(fd, &s) == 0 else { throw CodeFault() }
        guard s.st_mode & S_IFMT == S_IFREG else { throw CodeFault(EINVAL) }
        return handle
    }

    func realPath() throws -> String {
        var buffer = [CChar](repeating: 0, count: Int(PATH_MAX) + 1)
        guard fcntl(fd, F_GETPATH, &buffer) == 0 else { throw CodeFault() }
        return String(cString: buffer)
    }

    /// The name as the disk has it.
    func realName(_ name: String) throws -> String {
        var want = attrlist()
        want.bitmapcount = UInt16(ATTR_BIT_MAP_COUNT)
        want.commonattr = attrgroup_t(ATTR_CMN_NAME)
        var buffer = [UInt8](repeating: 0, count: 1_200)            // length, place of the name, its length, the name (≤ 765 bytes)
        guard getattrlistat(fd, name, &want, &buffer, buffer.count, UInt(FSOPT_NOFOLLOW)) == 0 else { throw CodeFault() }
        return buffer.withUnsafeBytes {
            let place = 4 + Int($0.loadUnaligned(fromByteOffset: 4, as: Int32.self))
            return String(decoding: $0[place...].prefix { $0 != 0 }, as: UTF8.self)
        }
    }

    static func split(_ path: String) -> (folder: String, name: String) {
        guard let slash = path.utf8.lastIndex(of: UInt8(ascii: "/")) else { return ("", path) }
        return (String(path[..<slash]), String(path[path.utf8.index(after: slash)...]))
    }
}

// MARK: - Files

/// An open file of a project, for the preview and the checks.
struct CodeOpenFile {
    let handle: FileHandle
    let size: Int
}

enum CodeFiles {
    /// The real path of a folder, with all links in it followed.
    static func real(_ url: URL) -> URL? {
        guard let path = realpath(url.path, nil) else { return nil }
        defer { free(path) }
        return URL(fileURLWithPath: String(cString: path), isDirectory: true)
    }

    /// A regular file of this user inside `root`. The errors are `folder_gone` (nothing there), `folder_denied` or `not_now`.
    static func open(_ path: String, in root: URL) -> Result<CodeOpenFile, CodeError> {
        guard CodeField.isPath(path) else { return .failure(CodeError(.bad_request)) }
        do {
            let (folder, name) = try CodeFolder(root).parent(of: path)
            let handle = try folder.file(name)
            var s = stat()
            guard fstat(handle.fileDescriptor, &s) == 0, s.st_uid == geteuid() else { return .failure(CodeError(.folder_denied)) }
            return .success(CodeOpenFile(handle: handle, size: Int(s.st_size)))
        } catch {
            return .failure(CodeError((error as? CodeFault)?.code ?? .not_now))
        }
    }

    /// The beginning of a file. `cut`: there is more than `limit`.
    static func read(_ path: String, in root: URL, limit: Int = CodeLimit.readFile) -> (data: Data, cut: Bool)? {
        guard case .success(let file) = open(path, in: root) else { return nil }
        guard let data = try? file.handle.read(upToCount: limit + 1) ?? Data() else { return nil }
        return (data.prefix(limit), data.count > limit)
    }

    /// Turns a full path that omp named into one below `root`, or nil if it lies elsewhere.
    static func relative(_ path: String, to root: URL) -> String? {
        let (folder, name) = CodeFolder.split(path)
        guard path.hasPrefix("/"), let real = real(URL(fileURLWithPath: folder.isEmpty ? "/" : folder)), let root = self.real(root) else { return nil }
        let full = Array((real.path == "/" ? "/" + name : real.path + "/" + name).utf8), start = Array((root.path + "/").utf8)
        guard full.starts(with: start) else { return nil }
        let rest = String(decoding: full[start.count...], as: UTF8.self)
        return CodeField.isPath(rest) ? rest : nil
    }

    // MARK: Finder and other apps. The closures are there for tests, which must not open anything.

    static var reveal: (URL) -> Void = { NSWorkspace.shared.activateFileViewerSelecting([$0]) }
    static var launch: (URL, Opens) async -> Bool = { url, kind in
        let workspace = NSWorkspace.shared, how = NSWorkspace.OpenConfiguration()
        switch kind {
        case .app: return (try? await workspace.openApplication(at: url, configuration: how)) != nil
        case .page:
            // The file itself may belong to an editor, so the app for web addresses is asked.
            guard let browser = workspace.urlForApplication(toOpen: URL(string: "https://example.com")!) else { return false }
            return (try? await workspace.open([url], withApplicationAt: browser, configuration: how)) != nil
        }
    }

    /// Shows a file, or the project folder itself, in the Finder. It is only selected there, so nothing can start.
    static func show(_ path: String?, in root: URL) -> CodeError? {
        do {
            let folder = try CodeFolder(root)
            guard let path else { reveal(root); return nil }
            guard CodeField.isPath(path) else { return CodeError(.bad_request) }
            let (above, name) = try folder.parent(of: path)
            guard try above.look(name) != nil else { return CodeError(.not_now) }
            reveal(root.appendingPathComponent(path))
            return nil
        } catch {
            return CodeError((error as? CodeFault)?.code ?? .not_now)
        }
    }

    enum Opens { case page, app }

    /// What `code.open` may open. An app only after the native question of the caller.
    static func opens(_ path: String, in root: URL) -> Opens? {
        guard CodeField.isPath(path), let folder = try? CodeFolder(root) else { return nil }
        switch (path as NSString).pathExtension.lowercased() {
        case "html", "htm":
            guard case .success = open(path, in: root) else { return nil }
            return .page
        case "app":
            guard let programs = try? folder.folder(path + "/Contents/MacOS").names(), !programs.isEmpty else { return nil }
            return .app
        default: return nil
        }
    }

    static func start(_ path: String, in root: URL) async -> Bool {
        guard let kind = opens(path, in: root) else { return false }
        return await launch(root.appendingPathComponent(path), kind)
    }

    /// Files from the native panel, as the page gets them.
    static func picked(_ urls: [URL]) -> [CodePicked] {
        urls.compactMap { url in
            guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]), values.isRegularFile == true else { return nil }
            let image = UTType(filenameExtension: url.pathExtension)?.conforms(to: .image) ?? false
            return CodePicked(path: url.path, name: url.lastPathComponent, size: values.fileSize ?? 0, image: image)
        }
    }
}
