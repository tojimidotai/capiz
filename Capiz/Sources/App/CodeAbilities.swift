import CryptoKit
import Foundation

/// What the agent can do and knows besides its own tools: skills, connected tools (MCP servers), the owner's rules, and the lessons it wrote
/// down for a project. All of it are omp's own files, in Capiz's folder for omp (`agent`) or in the project; Capiz reads them and changes
/// only what the owner changes. A project's files can come from anybody: they are only text here, links are not followed and sizes are capped.
/// Main thread only.
final class CodeAbilities {
    private let agent: URL
    init(agent: URL) { self.agent = agent }

    private static let most = 200, fileSize = 1 << 20

    /// One line for the page, without signs that nobody sees or that turn the direction of the writing.
    static func line(_ text: String, _ most: Int) -> String {
        var seen = String.UnicodeScalarView()
        for sign in text.unicodeScalars { seen.append([.control, .format].contains(sign.properties.generalCategory) ? " " : sign) }
        return String(String(seen).split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(most))
    }

    // MARK: - Skills

    /// omp takes the same name only once; its own folders come first. In those a skill without a description does not count for omp.
    func skills(project: URL?, off: [String]) -> [CodeSkill] {
        var found: [CodeSkill] = []
        var places: [(root: URL, path: String, from: CodeSkill.From, needsAbout: Bool)] = [(agent, "skills", .own, true), (agent, "managed-skills", .own, true)]     // the second: what the agent wrote down itself, with "Memory" on
        if let project {
            places += [".omp/skills", ".claude/skills", ".agents/skills", ".agent/skills", ".codex/skills", ".opencode/skills"].map { (project, $0, .project, $0 == ".omp/skills") }
        }
        for place in places {
            guard let root = CodeFiles.real(place.root), let names = try? CodeFolder(root).folder(place.path).names() else { continue }
            for folder in names.filter({ !$0.hasPrefix(".") }).sorted().prefix(Self.most) {        // omp passes over hidden ones
                guard let file = CodeFiles.read("\(place.path)/\(folder)/SKILL.md", in: root, limit: 16 << 10) else { continue }
                let head = Self.head(String(decoding: file.data, as: UTF8.self))
                let said = Self.line(Self.plain(head["name"] ?? ""), CodeLimit.name), name = said.isEmpty ? Self.line(folder, CodeLimit.name) : said
                let about = Self.line(Self.plain(head["description"] ?? ""), CodeLimit.about)
                guard !name.isEmpty, !name.contains("/"), !name.contains("\\"), !about.isEmpty || !place.needsAbout,
                      !found.contains(where: { $0.name == name }) else { continue }
                found.append(CodeSkill(name: name, about: about.isEmpty ? nil : about,
                                       on: Self.plain(head["enabled"] ?? "").lowercased() != "false" && !off.contains(name), from: place.from))
            }
        }
        return found
    }

    /// The part between two lines "---" at the top of a SKILL.md. Of YAML only what is needed: a key with a text, which may go on in the
    /// next lines when they are set in.
    private static func head(_ text: String) -> [String: String] {
        let lines = text.drop { $0 == "\u{FEFF}" }.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
        guard lines.first?.trimmingCharacters(in: .whitespaces) == "---" else { return [:] }
        var out: [String: String] = [:], key = ""
        for line in lines.dropFirst() {
            let words = line.trimmingCharacters(in: .whitespaces)
            if line.first?.isWhitespace == true {
                if let old = out[key] { out[key] = old.isEmpty ? words : old + " " + words }
            } else if words == "---" {
                return out
            } else if let colon = words.firstIndex(of: ":") {
                key = String(words[..<colon])
                let value = words[words.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                out[key] = [">", ">-", ">+", "|", "|-", "|+"].contains(value) ? "" : value
            }
        }
        return [:]                      // no end: then it is not such a part
    }

    /// A value without its quotation marks or the remark behind it.
    private static func plain(_ value: String) -> String {
        let value = value.replacingOccurrences(of: #"^(["'].*["'])\s+#.*$"#, with: "$1", options: .regularExpression)
        if value.count > 1, let mark = value.first, mark == value.last, mark == "\"" || mark == "'" {
            return value.dropFirst().dropLast().replacingOccurrences(of: mark == "'" ? "''" : "\\\"", with: String(mark))
        }
        return value.range(of: " #").map { String(value[..<$0.lowerBound]).trimmingCharacters(in: .whitespaces) } ?? value
    }

    // MARK: - Connected tools

    /// The owner's own ones first, then what the project brings. Of a name that several files of the project have, omp takes the first.
    func servers(project: URL?) -> [CodeServer] {
        let file = (try? ownFile()) ?? [:], list = file["mcpServers"] as? [String: Any] ?? [:]
        let off = file["disabledServers"] as? [String] ?? [], on = file["enabledServers"] as? [String] ?? []
        func shown(_ list: [String: Any], _ from: CodeSkill.From, except: Set<String> = []) -> [CodeServer] {
            list.sorted { $0.key < $1.key }.compactMap { name, entry in
                guard !except.contains(name), var server = (entry as? [String: Any]).flatMap({ Self.server(name, $0, from) }) else { return nil }
                server.on = !off.contains(name) && (server.on || on.contains(name))
                return server
            }
        }
        let own = Array(shown(list, .own).prefix(CodeLimit.servers))
        guard let root = project.flatMap(CodeFiles.real) else { return own }
        var theirs: [CodeServer] = []
        for path in Self.projectFiles {
            guard let found = CodeFiles.read(path, in: root, limit: Self.fileSize), !found.cut,
                  let file = (try? JSONSerialization.jsonObject(with: found.data, options: .json5Allowed)) as? [String: Any] else { continue }
            let list = ["mcpServers", "servers", "mcp"].lazy.compactMap { file[$0] as? [String: Any] }.first ?? [:]
            theirs += shown(list, .project, except: Set(theirs.map(\.name)))
        }
        return own + theirs.prefix(CodeLimit.servers)
    }

    /// In omp's order. (`.codex/config.toml` is not JSON: `CodeTrust` names that file.)
    private static let projectFiles = [
        ".omp/mcp.json", ".omp/.mcp.json", ".claude/.mcp.json", ".claude/mcp.json", ".opencode/opencode.jsonc", ".opencode/opencode.json",
        "opencode.jsonc", "opencode.json", "mcp.json", ".mcp.json", ".cursor/mcp.json", ".vscode/mcp.json"
    ]

    /// Only what the page shows: keys and passwords in `env` and `headers` stay in the file.
    private static func server(_ name: String, _ entry: [String: Any], _ from: CodeSkill.From) -> CodeServer? {
        let whole = entry["command"] as? [Any] ?? []             // OpenCode has program and arguments in one list
        let program = entry["command"] as? String ?? whole.first as? String
        guard let target = program ?? entry["url"] as? String, !target.isEmpty else { return nil }
        let args = (whole.isEmpty ? entry["args"] as? [Any] ?? [] : Array(whole.dropFirst())).prefix(50).map { line($0 as? String ?? "\($0)", CodeLimit.path) }
        return CodeServer(name: line(name, CodeLimit.name), kind: program == nil ? .address : .program, target: line(target, CodeLimit.path),
                          args: args.isEmpty ? nil : args, on: CodeField.bool(entry["enabled"]) != false, from: from)
    }

    func add(_ server: CodeServer) throws {
        guard CodeField.name.accepts(server.name), let entry = Self.entry(server) else { throw CodeError(.bad_request) }
        var file = try ownFile(), list = file["mcpServers"] as? [String: Any] ?? [:]
        guard !list.keys.contains(where: { $0.caseInsensitiveCompare(server.name) == .orderedSame }) else { throw CodeError(.name_taken) }
        guard list.count < CodeLimit.servers else { throw CodeError(.not_now) }
        list[server.name] = entry
        file["mcpServers"] = list
        try keep(Self.turned(file, server.name, on: server.on))
    }

    func set(_ name: String, on: Bool) throws { try keep(Self.turned(try ownFile(), name, on: on)) }

    func remove(_ name: String) throws {
        var file = try ownFile(), list = file["mcpServers"] as? [String: Any] ?? [:]
        guard list.removeValue(forKey: name) != nil else { throw CodeError(.not_now) }
        file["mcpServers"] = list
        try keep(file)
    }

    private static func turned(_ file: [String: Any], _ name: String, on: Bool) throws -> [String: Any] {
        var file = file, list = file["mcpServers"] as? [String: Any] ?? [:]
        guard var entry = list[name] as? [String: Any] else { throw CodeError(.not_now) }
        entry["enabled"] = on
        list[name] = entry
        file["mcpServers"] = list
        // omp has two lists of names that count more than the entry. An old word in there must not turn the switch around.
        let against = on ? "disabledServers" : "enabledServers"
        if let names = file[against] as? [Any] { file[against] = names.filter { $0 as? String != name } }
        return file
    }

    /// What goes into the file. nil: Capiz does not write something like this.
    private static func entry(_ server: CodeServer) -> [String: Any]? {
        let args = server.args ?? []
        switch server.kind {
        case .address:
            // Printable signs only, and no "\": other programs read such an address in another way than the check here.
            guard args.isEmpty, CodeField.ascii(1...CodeLimit.path).accepts(server.target), !server.target.contains("\\"),
                  let url = URLComponents(string: server.target, encodingInvalidCharacters: false), ["http", "https"].contains(url.scheme?.lowercased()),
                  url.host?.isEmpty == false, url.user == nil, url.password == nil else { return nil }
            return ["type": url.path.hasSuffix("/sse") ? "sse" : "http", "url": server.target]       // "/sse" is how the older kind of server ends
        case .program:
            let program = server.target.hasPrefix("~/") ? NSHomeDirectory() + server.target.dropFirst() : server.target
            guard isProgram(program), args.count <= 50, args.allSatisfy({ $0.utf16.count <= CodeLimit.path && isOneLine($0) }) else { return nil }
            return ["type": "stdio", "command": program, "args": args]
        }
    }

    /// The name of a program or its full path. Not a path from the project's folder, or a project could bring the program along. And no shell,
    /// which would run whatever stands in the arguments.
    private static func isProgram(_ text: String) -> Bool {
        let name = (text as NSString).lastPathComponent.lowercased()
        guard isOneLine(text), !["sh", "bash", "zsh", "dash", "ksh", "csh", "tcsh", "fish", "env"].contains(name) else { return false }
        return text.hasPrefix("/") ? CodeField.isPath(String(text.dropFirst())) : text.range(of: "^[A-Za-z0-9][A-Za-z0-9._+-]*$", options: .regularExpression) != nil
    }

    private static func isOneLine(_ text: String) -> Bool { !text.unicodeScalars.contains { $0.properties.generalCategory == .control } }

    // MARK: The owner's file

    private var serversFile: URL { agent.appendingPathComponent("mcp.json") }

    /// Empty when there is none. One that is there but can't be read as omp's is somebody's work: it is never written over.
    private func ownFile() throws -> [String: Any] {
        var info = stat()
        if lstat(serversFile.path, &info) != 0, errno == ENOENT { return [:] }
        guard let data = CodeDisk.read(serversFile, limit: Self.fileSize + 1), data.count <= Self.fileSize,
              let file = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              file["mcpServers"] == nil || file["mcpServers"] is [String: Any] else { throw CodeError(.not_yours) }
        return file
    }

    /// All other keys and entries go back into it with the values they had.
    private func keep(_ file: [String: Any]) throws {
        guard let data = try? JSONSerialization.data(withJSONObject: file, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]),
              CodeDisk.write(data: data + [10], to: serversFile) else { throw CodeError(.no_space) }
    }

    // MARK: - Rules

    func rules(_ project: URL?) -> CodeRules {
        let place = project.map { (($0.path + "/" + Self.projectRules) as NSString).abbreviatingWithTildeInPath } ?? Self.ownRules
        guard let root = CodeFiles.real(project ?? agent) else { return CodeRules(text: "", exists: false, place: place) }
        switch Self.rules(project == nil ? Self.ownRules : Self.projectRules, in: root) {
        case .none: return CodeRules(text: "", exists: false, place: place)
        case .whole(let text), .other(let text): return CodeRules(text: text, exists: true, place: place)
        }
    }

    /// An empty text takes the file away.
    func setRules(_ project: URL?, _ text: String) throws -> CodeRules {
        guard text.utf16.count <= CodeLimit.rules else { throw CodeError(.bad_request) }
        guard let root = CodeFiles.real(project ?? agent) else { throw CodeError(.folder_gone) }
        let path = project == nil ? Self.ownRules : Self.projectRules, old = Self.rules(path, in: root)
        if case .other = old { throw CodeError(.not_yours) }
        do {
            if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                if project != nil { try Self.makeFolder(".omp", in: root) }
                try Self.put(Data(text.utf8), path, in: root, mode: project == nil ? 0o600 : 0o644)
            } else if case .whole = old {
                let (folder, name) = try CodeFolder(root).parent(of: path)
                guard unlinkat(folder.fd, name, 0) == 0 else { throw CodeFault() }
            }
        } catch { throw Self.error(error) }
        return rules(project)
    }

    private static let ownRules = "RULES.md", projectRules = ".omp/RULES.md"

    /// `other`: there, but too long, not a text, a link or not readable. Saving would lose what the page can't show.
    private enum Rules { case none, whole(String), other(String) }

    private static func rules(_ path: String, in root: URL) -> Rules {
        if let file = CodeFiles.read(path, in: root, limit: CodeLimit.rules * 3) {       // no letter needs more for each sign that is counted
            if !file.cut, let text = String(data: file.data, encoding: .utf8), text.utf16.count <= CodeLimit.rules { return .whole(text) }
            return .other(String(decoding: String(decoding: file.data, as: UTF8.self).utf16.prefix(CodeLimit.rules), as: UTF16.self))
        }
        do {
            let (folder, name) = try CodeFolder(root).parent(of: path)
            return try folder.look(name) == nil ? .none : .other("")
        } catch { return (error as? CodeFault)?.number == ENOENT ? .none : .other("") }
    }

    // MARK: - Lessons

    func lessons(_ project: URL) -> [CodeLesson] {
        guard let root = CodeFiles.real(agent) else { return [] }
        var out: [CodeLesson] = []
        for path in Self.lessonFiles(project, in: root) {
            guard let file = CodeFiles.read(path, in: root, limit: Self.fileSize) else { continue }
            for entry in Self.entries(Self.lines(file.data)) where !out.contains(where: { $0.id == entry.id }) {
                out.append(CodeLesson(id: entry.id, text: Self.line(entry.text, 2_500)))         // omp writes at most 2,400
            }
        }
        return out
    }

    /// Takes out the lines of this one entry; everything else stays byte for byte.
    func forget(_ project: URL, _ id: String) throws -> Bool {
        guard let root = CodeFiles.real(agent) else { return false }
        var isGone = false
        for path in Self.lessonFiles(project, in: root) {
            guard let file = CodeFiles.read(path, in: root, limit: Self.fileSize) else { continue }
            var lines = Self.lines(file.data)
            let entries = Self.entries(lines).filter { $0.id == id }
            guard !entries.isEmpty else { continue }
            guard !file.cut else { throw CodeError(.not_yours) }
            for entry in entries.reversed() { lines.removeSubrange(entry.lines) }
            do { try Self.put(Data(lines.joined(separator: [10])), path, in: root, mode: 0o600) } catch { throw Self.error(error) }
            isGone = true
        }
        return isGone
    }

    /// The file with the lessons of a project. omp 19.8.14 names its folder after the whole path, without the first "/", and with "-" for each "/",
    /// "\" and ":". Only exactly this one: "shop" and "shop-" are two projects.
    private static func lessonFiles(_ project: URL, in root: URL) -> [String] {
        guard let path = CodeFiles.real(project)?.path else { return [] }
        return ["memories/--" + String(path.dropFirst().map { "/\\:".contains($0) ? "-" : $0 }) + "--/learned.md"]
    }

    private static func lines(_ data: Data) -> [Data] { data.split(separator: 10, omittingEmptySubsequences: false).map { Data($0) } }

    /// omp writes each lesson as one line "- …"; lines that somebody added below it and set in belong to it. Its id comes from its content, so
    /// a list that changed meanwhile never loses the wrong one.
    private static func entries(_ lines: [Data]) -> [(id: String, text: String, lines: Range<Int>)] {
        var places: [Range<Int>] = []
        for (i, line) in lines.enumerated() {
            if line.starts(with: "- ".utf8) || line.starts(with: "* ".utf8) {
                guard places.count < most else { break }
                places.append(i..<i + 1)
            } else if let last = places.last, last.upperBound == i, line.first == 32 || line.first == 9, line.contains(where: { ![32, 9, 13].contains($0) }) {
                places[places.count - 1] = last.lowerBound..<i + 1
            }
        }
        return places.map { place in
            let content = Data(lines[place].joined(separator: [10]))
            let id = "l-" + SHA256.hash(data: content).prefix(8).map { String(format: "%02x", $0) }.joined()
            return (id, String(decoding: content.dropFirst(2), as: UTF8.self), place)
        }
    }

    // MARK: - Writing

    private static func makeFolder(_ name: String, in root: URL) throws {
        let above = try CodeFolder(root)
        if mkdirat(above.fd, name, 0o755) != 0 {
            guard errno == EEXIST else { throw CodeFault() }
        } else {
            let made = try above.folder(name)       // held by a name: without one it can be closed before its rights are set
            fchmod(made.fd, 0o755)                  // Capiz runs with umask 077, and this folder is the project's
        }
    }

    /// The old file stays until the new one is complete, and keeps its rights. Everything is reached from the open folder, so no link is followed.
    private static func put(_ data: Data, _ path: String, in root: URL, mode: mode_t) throws {
        let (folder, name) = try CodeFolder(root).parent(of: path), fresh = ".\(name).capiz"
        let mode = try folder.look(name)?.mode ?? mode
        unlinkat(folder.fd, fresh, 0)
        let fd = openat(folder.fd, fresh, O_CREAT | O_EXCL | O_WRONLY | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw CodeFault() }
        defer { close(fd) }
        // The new name must not reach the disk before the content.
        guard CodeDisk.writeAll(data, to: fd), fchmod(fd, mode) == 0, fcntl(fd, F_BARRIERFSYNC) == 0 || fsync(fd) == 0,
              renameat(folder.fd, fresh, folder.fd, name) == 0 else {
            let fault = CodeFault()
            unlinkat(folder.fd, fresh, 0)
            throw fault
        }
    }

    private static func error(_ error: Error) -> CodeError {
        guard let fault = error as? CodeFault else { return CodeError(.not_now) }
        return CodeError(fault.number == ENOSPC ? .no_space : fault.code)
    }
}
