import Foundation

/// The checks that Capiz runs itself after a request; what the model says about its own work never counts. A check only says "ok", "needs a
/// look" or "not checked" with the reason, and when Capiz can't be sure it is "not checked", not "needs a look".
///
/// The automatic ones run nothing of the project: pages open in the preview's own web view, other files are only read by a compiler. Tests
/// and builds are the project's own programs, so they wait for a click (`CodeBridge` looks at the click).
final class CodeChecks: CodeChecking {
    private let runner: CodeRunning, never: [URL], cache: URL
    private let environment: () async -> [String: String]
    private let visit: (CodeProject, String) async -> CodePageProbe
    private let visits = Visits()

    /// `never`: Capiz's own folders, as for `CodePreview`. `cache`: a folder for the Swift compiler alone, about 200 MB after the first use; it may
    /// be deleted at any time. `environment`: that of the owner's shell (`OmpShell`), for tests and builds.
    init(runner: CodeRunning, never: [URL], cache: URL, environment: @escaping () async -> [String: String],
         visit: @escaping (CodeProject, String) async -> CodePageProbe) {
        (self.runner, self.never, self.cache, self.environment, self.visit) = (runner, never, cache, environment, visit)
    }

    private enum Kind: String {
        case opens = "page-opens", files = "page-files", errors = "page-errors", phone = "page-phone", json, python, swift
        case npm = "tests-npm", pythonTests = "tests-python", swiftTests = "tests-swift", swiftBuild = "build-swift", script = "build-script"
        /// By the kind alone: were it "harmless" while its file is away, the project could bring the file back and have it run without a click.
        var runsProject: Bool { [.npm, .pythonTests, .swiftTests, .swiftBuild, .script].contains(self) }
        var title: String {
            switch self {
            case .opens: return "The page opens"
            case .files: return "All its files load"
            case .errors: return "No script errors"
            case .phone: return "Fits a phone"
            case .json: return "Data files are readable"
            case .python: return "Python files are readable"
            case .swift: return "Swift files are readable"
            case .npm, .pythonTests, .swiftTests: return "Run the project's tests"
            case .swiftBuild: return "Build the project"
            case .script: return "Run build.sh"
            }
        }
    }

    private typealias Verdict = (state: CodeCheck.State, note: String?)
    static let onlyOnClick = "Only after a click.", pageLimit = 3, fileLimit = 200, seconds = 120.0

    // MARK: - Which ones fit

    func plan(_ p: CodeProject, _ c: [CodeChange]) async -> [CodeCheck] {
        let work = await scan(p, c)
        var kinds: [Kind] = work.pages.isEmpty ? (work.sources.isEmpty ? [] : [.opens]) : [.opens, .files, .errors, .phone]
        if !work.json.isEmpty { kinds.append(.json) }
        if !work.python.isEmpty { kinds.append(.python) }
        if !work.swift.isEmpty { kinds.append(.swift) }
        return kinds.map { CodeCheck(id: $0.rawValue, title: $0.title, state: .running) }
            + work.programs.map { CodeCheck(id: $0.kind.rawValue, title: $0.kind.title, state: .skipped, note: Self.onlyOnClick, onClick: true) }
    }

    func run(_ id: String, _ p: CodeProject, _ c: [CodeChange]) async -> CodeCheck {
        guard let kind = Kind(rawValue: id) else { return CodeCheck(id: id, title: id, state: .skipped, note: "Capiz does not know this check.") }
        let work = await scan(p, c)
        let verdict: Verdict
        switch kind {
        case .opens, .files, .errors, .phone: verdict = await page(kind, p, work)
        case .json: verdict = await Self.aside { Self.json(work.json, work.folder) }
        case .python: verdict = await python(work.python, work.folder)
        case .swift: verdict = await swift(work)
        default: verdict = await program(kind, work)
        }
        return CodeCheck(id: id, title: kind.title, state: verdict.state, note: verdict.note, onClick: kind.runsProject)
    }

    // MARK: - What there is

    private struct Program { var kind: Kind; var name: String; var arguments: [String]; var needs: String? = nil }
    private struct Work {
        var folder: CodePreviewFolder
        var mark = ""                           // changes when one of the files does
        var pages: [String] = []                // to open as they are
        var sources: [String] = []              // pages that something else has to build first
        var json: [String] = [], python: [String] = [], swift: [String] = []
        var programs: [Program] = []
    }

    private static func aside<T>(_ work: @escaping () -> T) async -> T {
        await withCheckedContinuation { done in DispatchQueue.global(qos: .userInitiated).async { done.resume(returning: work()) } }
    }

    private func scan(_ p: CodeProject, _ c: [CodeChange]) async -> Work {
        await Self.aside { [never] in Self.scan(p, c, never) }
    }

    private static func scan(_ p: CodeProject, _ c: [CodeChange], _ never: [URL]) -> Work {
        var work = Work(folder: CodePreviewFolder(root: p.path, never: never))
        var marks: [String] = [], pictures: [String] = []
        for change in c where change.kind != .removed && change.folder == nil && !generated(change.path) {
            guard case .file(_, let size) = work.folder.open(change.path) else { continue }     // gone again, or not Capiz's business
            marks.append("\(change.path) \(size) \(changed(p.path + "/" + change.path))")
            switch ending(change.path) {
            case "html", "htm":
                guard let head = CodePages.head(of: change.path, in: work.folder), isWhole(head) else { break }
                if CodePages.needsServer(head) { work.sources.append(change.path) } else { work.pages.append(change.path) }
            case "json": work.json.append(change.path)
            case "py": work.python.append(change.path)
            case "swift": if isLoose(change.path, p.path) { work.swift.append(change.path) }
            case "css", "js", "mjs", "svg", "png", "jpg", "jpeg", "gif", "webp": pictures.append(change.path)
            default: break
            }
        }
        if work.pages.isEmpty, work.sources.isEmpty { work.pages = pagesNear(pictures, work.folder) }
        work.pages = Array(work.pages.sorted { CodePages.order($0) < CodePages.order($1) }.prefix(pageLimit))
        work.mark = marks.joined(separator: "\n")
        work.programs = programs(p.path)
        return work
    }

    private static func ending(_ path: String) -> String { (path as NSString).pathExtension.lowercased() }
    private static func above(_ path: String) -> String { (path as NSString).deletingLastPathComponent }
    private static func generated(_ path: String) -> Bool { path.split(separator: "/").contains { CodePages.skipped.contains(String($0)) } }
    private static func changed(_ path: String) -> Double {
        ((try? FileManager.default.attributesOfItem(atPath: path))?[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0
    }

    /// A page, not a piece that is put into others.
    private static func isWhole(_ html: String) -> Bool { html.range(of: #"<(!doctype|html|head|body|title)\b"#, options: [.regularExpression, .caseInsensitive]) != nil }

    /// Only a style, a script or a picture changed: the start page in its folder, or in the nearest one above.
    private static func pagesNear(_ files: [String], _ folder: CodePreviewFolder) -> [String] {
        var found: Set<String> = []
        for file in files.prefix(20) {
            var place = above(file)
            while true {
                let page = place.isEmpty ? "index.html" : place + "/index.html"
                if let head = CodePages.head(of: page, in: folder) {
                    if isWhole(head), !CodePages.needsServer(head) { found.insert(page) }
                    break
                }
                if place.isEmpty { break }
                place = above(place)
            }
        }
        return Array(found)
    }

    // MARK: - Pages

    private func page(_ kind: Kind, _ p: CodeProject, _ work: Work) async -> Verdict {
        guard !work.pages.isEmpty else {
            return (.skipped, work.sources.isEmpty ? "There is no page to open any more." : "This page has to be built or served first, so Capiz can't open it by itself.")
        }
        var bad: [String] = [], closed = 0
        for path in work.pages {
            let seen = await visits.page("\(p.id)\n\(path)\n\(work.mark)", for: kind.rawValue) { [visit] in await visit(p, path) }
            let name = work.pages.count > 1 ? Self.shown(path) + ": " : ""
            if !seen.opened { closed += 1 }
            switch kind {
            case .opens: if !seen.opened { bad.append("\(Self.shown(path)) did not open." + (seen.errors.first.map { " " + $0 } ?? "")) }
            case .files: if seen.opened, !seen.missing.isEmpty { bad.append(name + (seen.missing.count == 1 ? "This file did not load: " : "These files did not load: ") + Self.list(seen.missing.map(Self.shown))) }
            case .errors: if seen.opened, !seen.errors.isEmpty { bad.append(name + Self.list(seen.errors, by: "\n", most: 3)) }
            default: if seen.opened, seen.width > Int(CodePreviewBox.phone) + 1 { bad.append("\(name)The page is \(seen.width) points wide on a phone.") }
            }
        }
        if !bad.isEmpty { return (.look, bad.joined(separator: "\n")) }
        if kind != .opens, closed == work.pages.count { return (.skipped, "The page did not open.") }
        return (.ok, nil)
    }

    /// Four checks look at one visit. Each check gets a visit only once, so that "Check again" really looks again.
    private actor Visits {
        private var kept: [String: (visit: Task<CodePageProbe, Never>, at: Date, used: Set<String>)] = [:]
        func page(_ key: String, for check: String, _ load: @escaping () async -> CodePageProbe) async -> CodePageProbe {
            kept = kept.filter { Date().timeIntervalSince($0.value.at) < 60 }
            if let entry = kept[key], !entry.used.contains(check) {
                kept[key]?.used.insert(check)
                return await entry.visit.value
            }
            let visit = Task { await load() }
            kept[key] = (visit, Date(), [check])
            return await visit.value
        }
    }

    // MARK: - Files that are only read

    private static func json(_ files: [String], _ folder: CodePreviewFolder) -> Verdict {
        var bad: [String] = [], read = 0
        for path in files.prefix(fileLimit) {
            guard case .file(let file, let size) = folder.open(path), size <= CodeLimit.readFile, let data = try? file.readToEnd() ?? Data() else { continue }
            read += 1
            // Settings of some tools may have comments in them.
            let loose = (path as NSString).lastPathComponent.range(of: #"^(ts|js)config\b.*|^(angular|nx|turbo|deno|biome|wrangler)\.json$"#, options: .regularExpression) != nil
            do { _ = try JSONSerialization.jsonObject(with: data, options: loose ? [.fragmentsAllowed, .json5Allowed] : .fragmentsAllowed) } catch {
                let why = (error as NSError).userInfo[NSDebugDescriptionErrorKey] as? String ?? ""
                let line = why.range(of: #"line \d+"#, options: .regularExpression).map { ", " + why[$0] } ?? ""
                bad.append(shown(path) + (data.isEmpty ? " is empty" : line))
            }
        }
        if !bad.isEmpty { return (.look, "Not readable: \(list(bad, by: "; ")).") }
        return read > 0 ? (.ok, nil) : (.skipped, "These files are too large to check.")
    }

    /// Reads and compiles, runs nothing. Older Pythons don't know today's language and would call good files wrong.
    private static let readPython = """
    import sys
    if sys.version_info < (3, 10): sys.exit(3)
    import json, warnings
    warnings.simplefilter('ignore')
    for path in sys.argv[1:]:
        try:
            with open(path, 'rb') as file: compile(file.read(), path, 'exec', dont_inherit=True)
        except SyntaxError as error: print(json.dumps([path, error.lineno or 0, str(error.msg)]))
        except ValueError as error: print(json.dumps([path, 0, str(error)]))
    print('["read"]')
    """

    private func python(_ files: [String], _ folder: CodePreviewFolder) async -> Verdict {
        let paths = files.prefix(Self.fileLimit).map { folder.root + "/" + $0 }
        for program in Self.pythons(await environment()["PATH"] ?? "", outside: folder.root).prefix(4) {
            // -I: nothing of the project is loaded, also not from its folder.
            let result = await runner.run(CodeJob(program: program, arguments: ["-I", "-S", "-B", "-c", Self.readPython] + paths, folder: URL(fileURLWithPath: "/"),
                                                  environment: ["PATH": "/usr/bin:/bin"], byteLimit: 1 << 20, seconds: 30))
            let lines = String(decoding: result.output, as: UTF8.self).split(separator: "\n").compactMap { (try? JSONSerialization.jsonObject(with: Data($0.utf8))) as? [Any] }
            guard result.status == 0, lines.last?.first as? String == "read" else { continue }      // too old, or only a stand-in for a version that is not there
            let bad = lines.dropLast().compactMap { line -> String? in
                guard line.count == 3, let path = line[0] as? String, let number = line[1] as? Int, let why = line[2] as? String else { return nil }
                return Self.shown(String(path.dropFirst(folder.root.count + 1))) + (number > 0 ? ", line \(number)" : "") + ": " + (CodePreview.plain(why, max: 200) ?? "not readable")
            }
            return bad.isEmpty ? (.ok, nil) : (.look, Self.list(bad, by: "\n"))
        }
        return (.skipped, "No Python 3.10 or newer was found that works.")
    }

    /// The newest first. Never one from the project itself, and not Apple's: that one is 3.9, or only a question to install it.
    static func pythons(_ path: String, outside root: String) -> [URL] {
        let places = (path.split(separator: ":").map(String.init) + ["/opt/homebrew/bin", "/usr/local/bin", "/Library/Frameworks/Python.framework/Versions/Current/bin"])
            .filter { $0.hasPrefix("/") && $0 != "/usr/bin" && !isInside($0, root) }
        let names = (10...30).reversed().map { "python3.\($0)" } + ["python3"]
        var seen: Set<String> = []
        return names.flatMap { name in places.map { $0 + "/" + name } }
            .filter { FileManager.default.isExecutableFile(atPath: $0) && !isInside($0, root) && seen.insert($0).inserted }.map { URL(fileURLWithPath: $0) }
    }

    private static func isInside(_ path: String, _ root: String) -> Bool {
        (URL(fileURLWithPath: path).resolvingSymlinksInPath().path + "/").lowercased().hasPrefix(root.lowercased() + "/")
    }

    // MARK: - Swift

    /// Apple's programs in /usr/bin only ask to install something when the developer tools are missing. So look first.
    static var hasDeveloperTools: Bool {
        let chosen = try? FileManager.default.destinationOfSymbolicLink(atPath: "/var/db/xcode_select_link")
        return [chosen, "/Applications/Xcode.app/Contents/Developer", "/Library/Developer/CommandLineTools"].compactMap { $0 }
            .contains { FileManager.default.isExecutableFile(atPath: $0 + "/usr/bin/swiftc") || FileManager.default.isExecutableFile(atPath: $0 + "/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc") }
    }

    /// Not part of a package or an Xcode project: those say themselves how they are built, and a package's own file is a program.
    private static func isLoose(_ path: String, _ root: String) -> Bool {
        var place = above(path)
        while true {
            let names = (try? FileManager.default.contentsOfDirectory(atPath: place.isEmpty ? root : root + "/" + place)) ?? []
            if names.contains(where: { $0 == "Package.swift" || $0.hasSuffix(".xcodeproj") || $0.hasSuffix(".xcworkspace") }) { return false }
            if place.isEmpty { return true }
            place = above(place)
        }
    }

    private func swift(_ work: Work) async -> Verdict {
        guard Self.hasDeveloperTools else { return (.skipped, "Apple's developer tools are not on this Mac.") }
        let all = await Self.aside { Self.files(in: work.folder.root, like: { $0.hasSuffix(".swift") }).filter { Self.isLoose($0, work.folder.root) && work.folder.isFile($0) } }
        guard !all.isEmpty, all.count <= Self.fileLimit else { return (.skipped, all.isEmpty ? "These files are gone." : "These are too many files to check.") }
        let start = Date()
        var best: (foreign: Bool, errors: [String])?
        for way in Self.ways(work.swift, all) {
            var errors: [String] = []
            for group in way {
                if Date().timeIntervalSince(start) > 90 { return (.skipped, "This took too long, so Capiz stopped it.") }
                switch await typecheck(group, work.folder.root) {
                case .success(let found): errors += found
                case .failure(let why): return (.skipped, why.text)
                }
            }
            if errors.isEmpty { return (.ok, nil) }
            // Worth telling: what is wrong in the files that changed, and as little as possible of it.
            let own = errors.filter { error in work.swift.contains { error.hasPrefix(Self.shown($0) + ", ") } }
            let now = (foreign: own.isEmpty, errors: own.isEmpty ? errors : own)
            if best.map({ (now.foreign ? 1 : 0, now.errors.count) < ($0.foreign ? 1 : 0, $0.errors.count) }) ?? true { best = now }
        }
        return (.look, Self.list(best?.errors ?? [], by: "\n", most: 3))
    }

    /// Nobody says which files belong together: all of the project, those below one folder on the way to the changed files, or each one
    /// alone. One way without errors is enough.
    static func ways(_ changed: [String], _ all: [String]) -> [[[String]]] {
        let folders = changed.map { above($0).split(separator: "/").map(String.init) }
        var out: [[[String]]] = []
        for depth in 0...min(4, folders.map(\.count).max() ?? 0) {
            let tops = Set(folders.map { $0.prefix(depth).map { $0 + "/" }.joined() }).sorted()
            let way = tops.map { top in all.filter { $0.hasPrefix(top) } }.filter { !$0.isEmpty }
            if !out.contains(way) { out.append(way) }
        }
        let alone = changed.prefix(5).map { [$0] }
        return out.contains(alone) ? out : out + [alone]
    }

    private struct Unsure: Error { var text: String }

    private func typecheck(_ files: [String], _ root: String) async -> Result<[String], Unsure> {
        let texts = files.map { (try? String(contentsOfFile: root + "/" + $0, encoding: .utf8)) ?? "" }
        let hasMain = texts.contains { $0.range(of: #"(?m)^\s*@main\b"#, options: .regularExpression) != nil }
        try? FileManager.default.createDirectory(at: cache, withIntermediateDirectories: true)
        let result = await runner.run(CodeJob(program: URL(fileURLWithPath: "/usr/bin/swiftc"),
                                              arguments: ["-typecheck", "-suppress-warnings", "-diagnostic-style", "llvm", "-module-cache-path", cache.path + "/modules"] + (hasMain ? ["-parse-as-library"] : [])
                                                  + files.map { root + "/" + $0 },
                                              folder: URL(fileURLWithPath: "/"), environment: ["PATH": "/usr/bin:/bin", "TMPDIR": cache.path], byteLimit: 1 << 20, seconds: 60))
        if result.timedOut { return .failure(Unsure(text: "This took longer than a minute, so Capiz stopped it.")) }
        if result.status == 0 { return .success([]) }
        let text = String(decoding: result.output, as: UTF8.self)
        if let missing = text.range(of: #"no such module '[^']{1,80}'"#, options: .regularExpression) {
            let name = text[missing].split(separator: "'").last.map(String.init) ?? ""
            return .failure(Unsure(text: "The files need “\(name)”, which Capiz does not have for this check."))
        }
        let errors = text.split(separator: "\n").compactMap { line -> String? in
            guard line.hasPrefix(root + "/"), let mark = line.range(of: ": error: ") else { return nil }
            let place = line[..<mark.lowerBound].dropFirst(root.count + 1).split(separator: ":")
            guard place.count == 3, let why = CodePreview.plain(String(line[mark.upperBound...]), max: 200) else { return nil }
            return "\(Self.shown(String(place[0]))), line \(place[1]): \(why)"
        }
        return errors.isEmpty ? .failure(Unsure(text: "Swift could not check these files.")) : .success(errors)
    }

    // MARK: - Tests and builds, on a click

    private static func programs(_ root: String) -> [Program] {
        func has(_ name: String) -> Bool { FileManager.default.fileExists(atPath: root + "/" + name) }
        func text(_ name: String) -> String { FileManager.default.contents(atPath: root + "/" + name).map { String(decoding: $0.prefix(CodeLimit.readFile), as: UTF8.self) } ?? "" }
        var out: [Program] = []

        let package = (try? JSONSerialization.jsonObject(with: Data(text("package.json").utf8))) as? [String: Any]
        if let test = (package?["scripts"] as? [String: Any])?["test"] as? String, !test.contains("no test specified") {
            let manager = [("pnpm-lock.yaml", "pnpm"), ("yarn.lock", "yarn"), ("bun.lock", "bun"), ("bun.lockb", "bun")].first { has($0.0) }?.1 ?? "npm"
            let packages = [package?["dependencies"], package?["devDependencies"]].contains { ($0 as? [String: Any])?.isEmpty == false }
            out.append(Program(kind: .npm, name: manager, arguments: ["run", "test"],
                               needs: packages && !has("node_modules") && !has(".pnp.cjs") ? "The packages of this project are not installed yet." : nil))
        }

        let tests = files(in: root, like: { $0.range(of: #"(^|/)test[^/]*\.py$"#, options: .regularExpression) != nil })
        if let first = tests.min(by: { CodePages.order($0) < CodePages.order($1) }) {
            let python = [".venv/bin/python3", "venv/bin/python3"].first(where: has).map { root + "/" + $0 } ?? "python3", folder = above(first)
            let pytest = has("pytest.ini") || has("conftest.py") || text("pyproject.toml").contains("[tool.pytest")
                || tests.prefix(50).contains { text($0).range(of: #"(?m)^\s*(import|from)\s+pytest\b"#, options: .regularExpression) != nil }
            // `unittest` finds by itself only what lies at the top or in packages.
            let unittest = folder.isEmpty || has(folder + "/__init__.py") ? ["-m", "unittest"] : ["-m", "unittest", "discover", "-s", folder]
            out.append(Program(kind: .pythonTests, name: python, arguments: pytest ? ["-m", "pytest", "-q"] : unittest))
        }
        if has("Package.swift") { out.append(has("Tests") ? Program(kind: .swiftTests, name: "swift", arguments: ["test"]) : Program(kind: .swiftBuild, name: "swift", arguments: ["build"])) }
        if has("build.sh") {
            // With its own first line if it can be started, else like `sh build.sh`.
            let own = FileManager.default.isExecutableFile(atPath: root + "/build.sh") && text("build.sh").hasPrefix("#!")
            out.append(own ? Program(kind: .script, name: root + "/build.sh", arguments: []) : Program(kind: .script, name: "/bin/sh", arguments: ["build.sh"]))
        }
        return out
    }

    private func program(_ kind: Kind, _ work: Work) async -> Verdict {
        guard let program = work.programs.first(where: { $0.kind == kind }) else { return (.skipped, "The project no longer has this.") }
        if let needs = program.needs { return (.skipped, needs) }
        var env = await environment().filter { !$0.key.hasPrefix("CAPIZ_") && !$0.key.hasPrefix("HS_") }
        // Nobody can answer a question here, and some test programs would wait for changes for ever.
        env.merge(["CI": "1", "NO_COLOR": "1", "TERM": "dumb", "PYTHONDONTWRITEBYTECODE": "1"]) { _, new in new }
        guard let file = Self.find(program.name, env["PATH"] ?? "") else { return (.skipped, "“\((program.name as NSString).lastPathComponent)” was not found on this Mac.") }
        let result = await runner.run(CodeJob(program: file, arguments: program.arguments, folder: URL(fileURLWithPath: work.folder.root, isDirectory: true),
                                              environment: env, byteLimit: 8 << 20, seconds: Self.seconds))
        let output = Self.tail(result.output), more = output.isEmpty ? "" : "\n" + output
        if result.timedOut { return (.skipped, "Capiz stopped it after 2 minutes, so this is not checked." + more) }
        guard let status = result.status else { return (.skipped, "It did not start, or something else ended it." + more) }
        if [.pythonTests, .npm, .swiftTests].contains(kind), output.range(of: #"(?m)^(Ran 0 tests|no tests ran|NO TESTS RAN)|No module named pytest"#, options: .regularExpression) != nil {
            return (.skipped, output.contains("No module named pytest") ? "The project's tests need pytest, which is not installed." : "No tests were found." + more)
        }
        if status == 0 { return (.ok, output.isEmpty ? nil : "It ended without errors." + more) }
        return (.look, (kind == .script || kind == .swiftBuild ? "The build did not work." : "The tests did not pass.") + more)
    }

    private static func find(_ name: String, _ path: String) -> URL? {
        let places = name.hasPrefix("/") ? [""] : path.split(separator: ":").map(String.init).filter { $0.hasPrefix("/") }.map { $0 + "/" }
        guard let file = places.map({ $0 + name }).first(where: FileManager.default.isExecutableFile(atPath:)) else { return nil }
        return file.hasPrefix("/usr/bin/") && ["python3", "swift"].contains(name) && !hasDeveloperTools ? nil : URL(fileURLWithPath: file)
    }

    // MARK: - Texts

    /// The last lines of what a program wrote, without colours.
    static func tail(_ output: Data) -> String {
        let plain = String(decoding: output.suffix(64 << 10), as: UTF8.self)
            .replacingOccurrences(of: "\u{1B}(\\[[0-9;?]*[ -/]*[@-~]|\\][^\u{07}\u{1B}]*(\u{07}|\u{1B}\\\\)|[@-Z\\\\-_])", with: "", options: .regularExpression)
            .replacingOccurrences(of: "\r\n", with: "\n")
        // A progress line is written over itself again and again: only its last state counts.
        let lines = plain.split(separator: "\n", omittingEmptySubsequences: false).map { $0.split(separator: "\r").last.map(String.init) ?? "" }
            .map { String($0.unicodeScalars.filter { $0 == "\t" || !($0.value < 32 || (127..<160).contains($0.value)) }.map(Character.init)) }
        return String(lines.suffix(40).joined(separator: "\n").suffix(2_000)).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func shown(_ path: String) -> String { CodePreview.plain(path, max: 120) ?? "?" }
    private static func list(_ all: [String], by between: String = ", ", most: Int = 5) -> String {
        all.prefix(most).joined(separator: between) + (all.count > most ? "\(between == "\n" ? "\n" : " ")and \(all.count - most) more" : "")
    }

    /// Paths below `root` that fit, without generated folders.
    private static func files(in root: String, like: (String) -> Bool) -> [String] {
        guard let all = FileManager.default.enumerator(at: URL(fileURLWithPath: root, isDirectory: true), includingPropertiesForKeys: [.isDirectoryKey], options: [.skipsHiddenFiles, .skipsPackageDescendants]) else { return [] }
        var out: [String] = [], seen = 0
        for case let url as URL in all {
            seen += 1
            if seen > CodePages.entries || out.count > fileLimit { break }
            if (try? url.resourceValues(forKeys: [.isDirectoryKey]))?.isDirectory == true {
                if CodePages.skipped.contains(url.lastPathComponent) || ["dist", "build"].contains(url.lastPathComponent) || all.level >= 8 { all.skipDescendants() }
            } else if url.path.hasPrefix(root + "/"), case let path = String(url.path.dropFirst(root.count + 1)), like(path) { out.append(path) }
        }
        return out
    }
}
