import Foundation

/// Saved versions of a project, with Apple's git. Only to look, to begin and to save: nothing here sends, fetches, throws away or goes back.
///
/// A folder can come from a stranger, and a repository can name programs that git starts by itself. So git gets the place of the repository
/// from Capiz and does not search for it, the known switches are off, and a repository that has more of its own is `blocked`: git is not called for it.
final class CodeGit {
    private let runner: CodeRunning
    init(runner: CodeRunning) { self.runner = runner }

    /// What git says about a folder, with what the page does not get.
    private struct Look {
        var state: CodeGitState
        var nested: [String] = []       // repositories inside this one that git does not know yet
    }

    func look(_ folder: URL) async -> Result<CodeGitState, CodeError> { await read(folder).map(\.state) }

    /// The first version of everything. In a folder that has versions, or can't have any, it only looks.
    func begin(_ folder: URL, text: String? = nil) async -> Result<CodeGitState, CodeError> {
        let now = await look(folder)
        guard case .success(let state) = now, state.state != .blocked, state.versions.isEmpty else { return now }
        guard let root = CodeFiles.real(folder) else { return .failure(CodeError(.folder_gone)) }
        if state.state == .none {
            let made = await git(["init", "--quiet", "--initial-branch=main"], root, isNew: true)
            guard made.status == 0 else { return .failure(Self.failed(made)) }
        }
        do { try Self.writeIgnore(root) } catch { return .failure(CodeError((error as? CodeFault)?.code ?? .not_now)) }
        let name = text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        return await save(folder, text: name.isEmpty ? "First version" : name)
    }

    /// Everything as it is now. With nothing new to save it only looks.
    func save(_ folder: URL, text: String) async -> Result<CodeGitState, CodeError> {
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...200).contains(text.utf16.count), !text.utf8.contains(0) else { return .failure(CodeError(.bad_request)) }
        let now: Look
        switch await read(folder) {
        case .failure(let error): return .failure(error)
        case .success(let found): now = found
        }
        guard now.state.state == .ready, now.state.files > 0 else { return .success(now.state) }
        guard let root = CodeFiles.real(folder) else { return .failure(CodeError(.folder_gone)) }
        // Also in a repository that somebody else began: a password in a version stays there for ever, and goes along when the owner uploads it one day.
        do { try Self.leaveOutSecrets(root) } catch { return .failure(CodeError((error as? CodeFault)?.code ?? .not_now)) }

        // For a repository inside this one `add` starts a second git, which reads the settings of that one and not the switches below. So they are left out.
        guard let known = await links(root), known.count + now.nested.count <= 200 else {
            return .failure(CodeError(.not_now, detail: "Capiz can't tell which folders in this project are repositories of their own."))
        }
        let added = await git(["add", "--all", "--", "."] + (known + now.nested).map { ":(top,exclude,literal)" + $0 }, root, seconds: 300)
        guard added.status == 0 else { return .failure(Self.failed(added)) }
        // Without anything new `commit` would look into those repositories too.
        let same = await git(["diff", "--cached", "--quiet", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty"], root)
        if same.status == 1 {
            let saved = await git(await author(root) + ["commit", "--quiet", "--no-verify", "--no-gpg-sign", "--cleanup=whitespace", "--message=" + text], root, seconds: 60)
            guard saved.status == 0 else { return .failure(Self.failed(saved)) }
        } else if same.status != 0 {
            return .failure(Self.failed(same))
        }
        return await look(folder)
    }

    // MARK: - Looking

    private func read(_ folder: URL) async -> Result<Look, CodeError> {
        guard Self.isThere() else { return .failure(CodeError(.git_missing)) }
        guard let root = CodeFiles.real(folder) else { return .failure(CodeError(.folder_gone)) }
        let kind: CodeGitState.State
        do { kind = try Self.kind(root) } catch { return .failure(CodeError((error as? CodeFault)?.code ?? .not_now)) }
        guard kind == .ready else { return .success(Look(state: CodeGitState(state: kind))) }

        let status = await git(["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=all"], root)
        guard status.status == 0 else { return .failure(Self.failed(status)) }
        var (look, isBorn) = Self.entries(status.output)
        if isBorn {
            let log = await git(["log", "--max-count=\(CodeLimit.versions)", "--no-show-signature", "--no-color", "--encoding=UTF-8", "-z",
                                 "--format=%h%x09%ct%x09%s", "HEAD", "--"], root)
            guard log.status == 0 else { return .failure(Self.failed(log)) }
            look.state.versions = Self.versions(log.output)
        }
        return .success(look)
    }

    /// The answer of `status`: one entry for each file, each with a zero byte at its end. Read as bytes, because a name can hold anything.
    private static func entries(_ output: Data) -> (Look, isBorn: Bool) {
        var look = Look(state: CodeGitState(state: .ready)), isBorn = false
        for var entry in output.split(separator: 0) {
            // Git's warnings come through the same pipe and stand in front of the next entry.
            while entry.starts(with: "warning: ".utf8), let end = entry.firstIndex(of: 10) { entry = entry[entry.index(after: end)...] }
            if entry.isEmpty { continue }
            if entry.starts(with: "# ".utf8) {
                let words = String(decoding: entry, as: UTF8.self).split(separator: " ", maxSplits: 2).map(String.init)
                guard words.count == 3 else { continue }
                if words[1] == "branch.oid" { isBorn = words[2] != "(initial)" }
                if words[1] == "branch.head", words[2] != "(detached)" { look.state.branch = words[2] }
            } else if entry.starts(with: "? ".utf8), entry.last == UInt8(ascii: "/") {
                // Files come one by one, so a whole folder is a repository of its own.
                look.nested.append(String(decoding: entry.dropFirst(2).dropLast(), as: UTF8.self))
            } else {
                look.state.files += 1
            }
        }
        return (look, isBorn)
    }

    private static func versions(_ output: Data) -> [CodeGitState.Version] {
        output.split(separator: 0).compactMap { entry in
            let parts = String(decoding: entry, as: UTF8.self).split(separator: "\t", maxSplits: 2, omittingEmptySubsequences: false)
            guard parts.count == 3, parts[0].allSatisfy(\.isHexDigit), let at = Int64(parts[1]), (0...100_000_000_000).contains(at) else { return nil }
            return CodeGitState.Version(id: String(parts[0]), text: String(parts[2].prefix(200)), at: at * 1_000)
        }
    }

    /// Folders that git keeps as a link to another repository. nil: the list is not whole or not to be understood.
    private func links(_ root: URL) async -> [String]? {
        let list = await git(["ls-files", "--stage", "-z"], root, limit: 64 << 20)
        guard list.status == 0, !list.cut else { return nil }
        var out: [String] = []
        for entry in list.output.split(separator: 0) {
            guard let tab = entry.firstIndex(of: 9) else { return nil }
            let head = entry[..<tab].split(separator: 32)       // mode, id, stage
            guard head.count == 3, head[0].count == 6, head[0].allSatisfy({ (48...57).contains($0) }) else { return nil }
            if head[0].elementsEqual("160000".utf8) { out.append(String(decoding: entry[entry.index(after: tab)...], as: UTF8.self)) }
        }
        return out
    }

    // MARK: - What may be touched

    private static func kind(_ root: URL) throws -> CodeGitState.State {
        let folder = try CodeFolder(root)
        // Inside another repository a new one would be in the way of that one.
        guard let thing = try folder.look(".git") else { return isInside(root) ? .blocked : .none }
        guard thing.kind == .folder, thing.owner == geteuid() else { return .blocked }
        let own = try folder.folder(".git")
        guard try own.look("commondir") == nil else { return .blocked }         // the settings lie somewhere else
        for name in ["config", "config.worktree"] where try own.look(name) != nil {
            guard let handle = try? own.file(name), let data = try? handle.read(upToCount: 1 << 20 + 1) ?? Data(), data.count <= 1 << 20 else { return .blocked }
            // `hook`: newer versions of git take hooks from here too, and `core.hooksPath` does not stop those.
            let text = Data(data.map { (65...90).contains($0) ? $0 + 32 : $0 })
            if ["[filter", "[include", "[hook"].contains(where: { text.range(of: Data($0.utf8)) != nil }) { return .blocked }
        }
        var left = 50_000
        return try hasLinks(own, except: ["objects", "hooks", "modules", "lfs"], &left) ? .blocked : .ready
    }

    /// Git writes through links inside its own folder, for example to the end of a file in the owner's home folder. Repositories need none there.
    /// `except`: what the calls above never write over. Some of these are huge, and links to hooks are common. Too much to look through counts as a link.
    private static func hasLinks(_ folder: CodeFolder, except: Set<String> = [], _ left: inout Int) throws -> Bool {
        for name in try folder.names() where !except.contains(name) {
            left -= 1
            guard left > 0 else { return true }
            guard let thing = try folder.look(name) else { continue }
            if thing.kind == .link { return true }
            if thing.kind == .folder, try hasLinks(folder.folder(name), &left) { return true }
        }
        return false
    }

    private static func isInside(_ root: URL) -> Bool {
        var path = root.path as NSString, info = stat()
        while path != "/" {
            path = path.deletingLastPathComponent as NSString
            if lstat(path.appendingPathComponent(".git"), &info) == 0 { return true }
        }
        return false
    }

    // MARK: - Beginning

    private static let mark = "# Capiz: files with passwords and keys stay out of saved versions."
    private static let secrets = [mark, ".env", ".env.*", "!.env.example", "*.pem", "*.key", "id_rsa*", "id_ed25519*"]
    private static let remade = ["", "# Things that programs make again.", ".DS_Store", "node_modules/", ".venv/", "__pycache__/", ".build/"]

    /// Before the first version: without a `.gitignore` there is a small one afterwards. One that is there belongs to the owner and stays as it is.
    private static func writeIgnore(_ root: URL) throws {
        let folder = try CodeFolder(root)
        if try folder.look(".gitignore") == nil { try add(secrets + remade, to: ".gitignore", in: folder, O_EXCL) }
    }

    /// The names go into git's own list for this folder, once. What the `.gitignore` says counts more, and files that git knows already stay in.
    private static func leaveOutSecrets(_ root: URL) throws {
        let folder = try CodeFolder(root)
        if let old = CodeFiles.read(".git/info/exclude", in: root), old.data.range(of: Data(mark.utf8)) != nil { return }
        if mkdirat(folder.fd, ".git/info", 0o755) != 0, errno != EEXIST { throw CodeFault() }
        try add([""] + secrets, to: "exclude", in: folder.folder(".git/info"), O_APPEND)
    }

    private static func add(_ lines: [String], to name: String, in folder: CodeFolder, _ how: Int32) throws {
        let fd = openat(folder.fd, name, O_WRONLY | O_CREAT | O_NOFOLLOW | O_CLOEXEC | how, 0o644)
        guard fd >= 0 else { throw CodeFault() }
        defer { close(fd) }
        fchmod(fd, 0o644)       // Capiz runs with umask 077, and this file is the project's
        guard CodeDisk.writeAll(Data((lines.joined(separator: "\n") + "\n").utf8), to: fd) else { throw CodeFault() }
    }

    /// The owner's name out of his git settings. Without one, Capiz's, for this one version only.
    private func author(_ root: URL) async -> [String] {
        let found = await git(["config", "-z", "--get-regexp", "^user\\.(name|email)$"], root)
        let names = found.output.split(separator: 0).compactMap { entry -> String? in
            let parts = String(decoding: entry, as: UTF8.self).split(separator: "\n", maxSplits: 1)
            return found.status == 0 && parts.count == 2 ? String(parts[0]) : nil
        }
        return Set(names).isSuperset(of: ["user.name", "user.email"]) ? [] : ["-c", "user.name=Capiz", "-c", "user.email=capiz@localhost"]
    }

    // MARK: - Calling git

    /// `/usr/bin/git` is on every Mac, but without Apple's tools it only opens a window that wants to install them. So first a look at the
    /// places where `xcode-select -p` finds them.
    private static func isThere() -> Bool {
        let files = FileManager.default
        let chosen = try? files.destinationOfSymbolicLink(atPath: "/var/db/xcode_select_link")
        return (chosen.map { [$0] } ?? ["/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"])
            .contains { files.isExecutableFile(atPath: $0 + "/usr/bin/git") }
    }

    private static let switches = [
        "core.hooksPath=/dev/null", "core.fsmonitor=false", "commit.gpgsign=false", "log.showSignature=false",      // no programs of the repository
        "protocol.allow=never", "maintenance.auto=false", "gc.auto=0"                                               // no network, nothing in the background
    ].flatMap { ["-c", $0] }

    /// Nothing of Capiz's own environment. The last two folders are for what the owner's own git settings may need (big files).
    private static var environment: [String: String] {
        ["HOME": NSHomeDirectory(), "TMPDIR": NSTemporaryDirectory(), "LC_ALL": "en_US.UTF-8",
         "PATH": "/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin:/usr/local/bin",
         "GIT_TERMINAL_PROMPT": "0", "GIT_NO_LAZY_FETCH": "1", "GIT_ALLOW_PROTOCOL": "none", "GIT_OPTIONAL_LOCKS": "0", "GIT_PAGER": "cat", "GIT_EDITOR": "true"]
    }

    /// `isNew`: there is no repository yet that could be named.
    private func git(_ arguments: [String], _ root: URL, isNew: Bool = false, seconds: Double = 30, limit: Int = 8 << 20) async -> CodeJobResult {
        let place = isNew ? [] : ["--git-dir=" + root.path + "/.git", "--work-tree=" + root.path]
        return await runner.run(CodeJob(program: URL(fileURLWithPath: "/usr/bin/git"), arguments: Self.switches + place + arguments, folder: root,
                                        environment: Self.environment, byteLimit: limit, seconds: seconds))
    }

    private static func failed(_ result: CodeJobResult) -> CodeError {
        CodeError(.not_now, detail: result.timedOut ? "git took too long." : String(decoding: result.output.suffix(2_000), as: UTF8.self))
    }
}
