import Foundation

// What the tests need. `picture` looks at a folder in its own way and uses nothing of the code under test.

var bad = 0, good = 0
func check(_ name: String, _ ok: Bool, _ more: @autoclosure () -> String = "") {
    if ok { good += 1 } else { bad += 1; print("✗ \(name) \(more())") }
}
func same<T: Equatable>(_ name: String, _ got: T, _ want: T) { check(name, got == want, "\n    got  \(got)\n    want \(want)") }

func wait<T>(_ body: @escaping () async -> T) -> T {
    var out: T?
    let done = DispatchSemaphore(value: 0)
    Task.detached { out = await body(); done.signal() }
    done.wait()
    return out!
}

@discardableResult func sh(_ script: String, _ arguments: [String] = [], in folder: String? = nil) -> String {
    let p = Process(), pipe = Pipe()
    p.executableURL = URL(fileURLWithPath: "/bin/zsh")
    p.arguments = ["-fc", script, "sh"] + arguments
    if let folder { p.currentDirectoryURL = URL(fileURLWithPath: folder) }
    p.standardOutput = pipe; p.standardError = pipe
    try! p.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    return String(decoding: data, as: UTF8.self)
}

// MARK: - Files by hand

func put(_ path: String, _ text: String, mode: mode_t = 0o644) { put(path, Data(text.utf8), mode: mode) }
func put(_ path: String, _ data: Data, mode: mode_t = 0o644) {
    mkdirs((path as NSString).deletingLastPathComponent)
    let fd = open(path, O_CREAT | O_TRUNC | O_WRONLY, 0o600)
    precondition(fd >= 0, "\(path): \(String(cString: strerror(errno)))")
    data.withUnsafeBytes { _ = write(fd, $0.baseAddress, $0.count) }
    fchmod(fd, mode); close(fd)
}
func mkdirs(_ path: String) {
    if access(path, F_OK) == 0 { return }
    mkdirs((path as NSString).deletingLastPathComponent)
    mkdir(path, 0o755); chmod(path, 0o755)
}
func text(_ path: String) -> String? { FileManager.default.contents(atPath: path).map { String(decoding: $0, as: UTF8.self) } }
func isThere(_ path: String) -> Bool { var s = stat(); return lstat(path, &s) == 0 }

func names(_ folder: String) -> [String] {
    guard let stream = opendir(folder) else { return [] }
    defer { closedir(stream) }
    var out: [String] = []
    while let e = readdir(stream) {
        let name = withUnsafePointer(to: &e.pointee.d_name) { $0.withMemoryRebound(to: CChar.self, capacity: 1024) { String(cString: $0) } }
        if name != "." && name != ".." { out.append(name) }
    }
    return out
}

/// Every path (as bytes, so that two spellings of "é" differ) with kind, permissions and content. Without git's data and the Finder's files.
func picture(_ root: String, times: Bool = false) -> [String: String] {
    var out: [String: String] = [:]
    func walk(_ path: String, _ shown: String) {
        for name in names(path) where name.lowercased() != ".git" && name != ".DS_Store" {
            let at = path + "/" + name
            let key = shown + "/" + name.utf8.map { $0 < 0x80 && $0 > 0x20 ? String(UnicodeScalar($0)) : String(format: "%%%02X", $0) }.joined()
            var s = stat(); lstat(at, &s)
            let mode = String(s.st_mode & 0o777, radix: 8), time = times ? " \(s.st_mtimespec.tv_sec).\(s.st_mtimespec.tv_nsec)" : ""
            switch s.st_mode & S_IFMT {
            case S_IFDIR: out[key] = "folder \(mode)"; walk(at, key)
            case S_IFLNK:
                var b = [UInt8](repeating: 0, count: 2000); let n = readlink(at, &b, 2000)
                out[key] = "link " + String(decoding: b[0..<max(n, 0)], as: UTF8.self)
            case S_IFREG:
                let data = FileManager.default.contents(atPath: at)
                out[key] = "file \(mode) \(s.st_size) \(data.map(fnv) ?? 0)\(time)"
            default: out[key] = "other"
            }
        }
    }
    walk(root, "")
    return out
}
func fnv(_ data: Data) -> UInt64 {
    var h: UInt64 = 0xcbf29ce484222325
    data.withUnsafeBytes { for b in $0 { h = (h ^ UInt64(b)) &* 0x100000001b3 } }
    return h
}
func differs(_ a: [String: String], _ b: [String: String]) -> String {
    Set(a.keys).union(b.keys).sorted().filter { a[$0] != b[$0] }.prefix(12).map { "\n    \($0): \(a[$0] ?? "-") | \(b[$0] ?? "-")" }.joined()
}
func samePicture(_ name: String, _ got: [String: String], _ want: [String: String]) { check(name, got == want, differs(got, want)) }

// MARK: - One project with its restore points

let sessionA = "0b6f3c1e-52a4-4d0e-9a53-6f1f0c9a7e11", sessionB = "1b6f3c1e-52a4-4d0e-9a53-6f1f0c9a7e22"

final class Lab {
    let base: String, folder: String, data: String
    var restore: CodeRestore
    let project: CodeProject
    var n = 0

    init(_ base: String, folder: String? = nil, data: String? = nil) {
        self.base = base
        self.folder = folder ?? base + "/project"
        self.data = data ?? base + "/data"
        mkdirs(self.folder); mkdirs(self.data)
        restore = CodeRestore(data: URL(fileURLWithPath: self.data), runner: runner)
        project = CodeProject(id: "p-1", name: "Project", place: "~/project", path: self.folder)
    }
    var store: String { data + "/code/restore.noindex/p-1" }
    func path(_ p: String) -> String { folder + "/" + p }

    /// One request: what the agent does stands in `work`.
    @discardableResult func request(_ session: String = sessionA, free: [ClosedRange<Int64>] = [], _ work: () -> Void) -> CodeChanges {
        n += 1
        let n = n, info = wait { [restore, project] in await restore.before(project, n, session, text: "Request \(n)") }
        check("point \(n) is made", info.error == nil, "\(String(describing: info.error))")
        work()
        return wait { [restore, project] in await restore.after(project, n, free: free) }
    }
    func look(_ n: Int) -> CodeBackPlan { (try? tryLook(n).get()) ?? CodeBackPlan(back: [], files: -1, yours: []) }
    func tryLook(_ n: Int) -> Result<CodeBackPlan, CodeError> { wait { [restore, project] in await restore.look(project, n) } }
    func go(_ to: Int, replace: Bool = false) -> Result<CodeBackDone, CodeError> {
        n += 1
        let n = n
        return wait { [restore, project] in await restore.go(project, to, undo: n, replaceYours: replace) }
    }
    @discardableResult func back(_ to: Int, replace: Bool = false) -> CodeBackDone {
        switch go(to, replace: replace) {
        case .success(let done): return done
        case .failure(let e): check("going back to \(to)", false, "\(e)"); return CodeBackDone(undo: -1, kept: [])
        }
    }
    var picture: [String: String] { main.picture(folder) }
    /// A new start of Capiz.
    func restart() {
        restore = CodeRestore(data: URL(fileURLWithPath: data), runner: runner)
        wait { [restore, project] in await restore.repair([project]) }
    }
    func diff(_ n: Int, _ path: String) -> CodeDiff { wait { [restore, project] in await restore.diff(project, n, path) } }
    func points() -> [CodeRestorePoint] { wait { [restore, project] in await restore.list(project) } }
}

extension CodeChanges {
    /// "+new.txt ~changed.txt -old.txt"
    var short: String { changes.map(\.short).joined(separator: " ") }
}
extension CodeChange {
    var short: String { ["added": "+", "changed": "~", "removed": "-"][kind.rawValue]! + path + (folder.map { "/\($0)" } ?? "") }
}
extension CodeBackPlan { var short: String { back.map(\.short).joined(separator: " ") + " | " + yours.joined(separator: " ") } }
