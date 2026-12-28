import Foundation

// CodeTrust, CodeAbilities, CodeServices, CodeGit and CodeSearch on real folders. Arguments: the home folder, which may be filled, then names of cases
// (none: all but `gitMissing`, which needs a Mac without git).

setvbuf(stdout, nil, _IOLBF, 0)
umask(0o077)                                        // as in Capiz

var bad = 0, good = 0
func check(_ name: String, _ ok: Bool, _ more: @autoclosure () -> String = "") { if ok { good += 1 } else { bad += 1; print("✗ \(name) \(more())") } }
func same<T: Equatable>(_ name: String, _ got: T, _ want: T) { check(name, got == want, "\n    got  \(got)\n    want \(want)") }
/// The code of the error, or "ok".
func says(_ body: () throws -> Any) -> String { do { _ = try body(); return "ok" } catch { return (error as? CodeError)?.code.rawValue ?? "\(error)" } }

func wait<T>(_ body: @escaping () async -> T) -> T {
    var out: T?
    let done = DispatchSemaphore(value: 0)
    Task.detached { out = await body(); done.signal() }
    done.wait()
    return out!
}

@discardableResult func sh(_ script: String, in folder: String) -> String {
    let p = Process(), pipe = Pipe()
    p.executableURL = URL(fileURLWithPath: "/bin/zsh"); p.arguments = ["-fc", "umask 022; " + script]
    p.currentDirectoryURL = URL(fileURLWithPath: folder)
    p.standardOutput = pipe; p.standardError = pipe; p.standardInput = FileHandle.nullDevice
    try! p.run()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    p.waitUntilExit()
    return String(decoding: data, as: UTF8.self).trimmingCharacters(in: .newlines)
}

let home = CommandLine.arguments[1], files = FileManager.default
/// The test itself could not do something.
func must(_ ok: Bool, _ what: String) { if !ok { print("✗ the test stops: \(what): \(String(cString: strerror(errno)))"); exit(1) } }
func dir(_ path: String) -> URL { URL(fileURLWithPath: path, isDirectory: true) }
@discardableResult func mk(_ path: String) -> String { try! files.createDirectory(atPath: path, withIntermediateDirectories: true); return path }
func put(_ path: String, _ text: String, mode: Int = 0o644) { put(path, Data(text.utf8), mode: mode) }
func put(_ path: String, _ data: Data, mode: Int = 0o644) {
    mk((path as NSString).deletingLastPathComponent)
    must((try? data.write(to: URL(fileURLWithPath: path))) != nil, path)
    chmod(path, mode_t(mode))
}
func text(_ path: String) -> String? { files.contents(atPath: path).map { String(decoding: $0, as: UTF8.self) } }
func mode(_ path: String) -> String { var s = stat(); return lstat(path, &s) == 0 ? String(s.st_mode & 0o777, radix: 8) : "-" }
func link(_ path: String, to target: String) { mk((path as NSString).deletingLastPathComponent); must(symlink(target, path) == 0, path) }
func gone(_ path: String) { try! files.removeItem(atPath: path) }

// MARK: - What a folder brings along

func trust(_ at: String) {
    func look(_ folder: String) -> CodeTrust.Look? { CodeTrust.look(dir(folder)) }
    func brings(_ folder: String) -> [String] { look(folder)?.brings.map { "\($0.kind.rawValue): " + $0.names.joined(separator: " ") } ?? [] }

    let plain = at + "/plain"
    for path in ["README.md", "AGENTS.md", "CLAUDE.md", "package.json", ".omp/RULES.md", ".omp/AGENTS.md", ".omp/skills/a/SKILL.md", ".omp/skills/a/run.js", ".omp/commands/go.md",
                 ".omp/tools/readme.md", ".omp/agents/helper.md", ".claude/settings.json", ".claude/skills/b/SKILL.md", ".cursor/rules/x.mdc", ".vscode/settings.json"] { put("\(plain)/\(path)", "{}") }
    check("texts and other programs' files are no reason to ask", look(plain) == nil, "\(brings(plain))")
    check("nor is an empty folder", look(mk(at + "/empty")) == nil); check("nor one that is not there", look(at + "/nothing") == nil)

    // Each place alone: it counts, one other byte is another print, and the old content has the old print.
    let lsp = ["", ".omp/"].flatMap { folder in ["lsp.json", ".lsp.json", "lsp.yaml", ".lsp.yaml", "lsp.yml", ".lsp.yml"].map { folder + $0 } }
    let places: [(CodeBrings.Kind, [String])] = [
        (.settings, [".omp/config.yml", ".omp/settings.json"]),
        (.programs, lsp + [".omp/extensions/a.ts", ".omp/extensions/b/index.js", ".omp/extensions/b/package.json", ".omp/hooks/pre/bash.ts", ".omp/tools/t/index.ts", ".omp/tools/T.MJS",
                           ".omp/commands/go/index.cjs", ".omp/plugins/installed_plugins.json", ".omp/plugins/node_modules/p/index.js"]),
        (.servers, [".mcp.json", "mcp.json", ".omp/mcp.json", ".omp/.mcp.json", ".claude/.mcp.json", ".claude/mcp.json", ".codex/config.toml", "opencode.json", "opencode.jsonc",
                    ".opencode/opencode.json", ".opencode/opencode.jsonc", ".cursor/mcp.json", ".vscode/mcp.json"])]
    var prints: Set<String> = []
    for (kind, paths) in places {
        for (n, path) in paths.enumerated() {
            let folder = "\(at)/\(kind.rawValue)-\(n)", file = "\(folder)/\(path)"
            put(file, "x = 1"); let first = look(folder)
            same(path, brings(folder), ["\(kind.rawValue): \(path)"]); same("\(path): settings", first?.ownSettings, kind == .settings)
            put(file, "x = 2"); let second = look(folder)
            put(file, "x = 1"); same("\(path): the same content", look(folder), first)
            check("\(path): one other byte", first?.print != second?.print && first?.print.count == 64)
            prints.insert(first?.print ?? "")
        }
    }
    same("each place has a print of its own", prints.count, places.reduce(0) { $0 + $1.1.count })

    // Servers by name, also with remarks in the file; and names that want to look like others.
    let shop = at + "/shop"
    put(shop + "/.mcp.json", "{ // ours\n \"mcpServers\": {\"mail\": {\"command\": \"x\"}, \"a\u{202e}b\\u0007\": {}} }"); put(shop + "/opencode.json", #"{"mcp": {"files": {"command": ["y"]}}}"#)
    same("the names of servers", brings(shop), ["servers: ab mail files"])
    let old = look(shop)?.print
    put(shop + "/.omp/extensions/new.ts", "1"); same("something new comes after its kind", brings(shop), ["programs: .omp/extensions/new.ts", "servers: ab mail files"])
    check("and is another print", look(shop)?.print != old); gone(shop + "/.omp"); same("until it is gone", look(shop)?.print, old)
    put(shop + "/.mcp.json", #"{"mcpServers": {"# + (10..<60).map { "\"s\($0)\": {}" }.joined(separator: ",") + "}}")
    same("not more names than one can read", look(shop)?.brings.first.map { [$0.names.count, $0.names.last == "…" ? 1 : 0] }, [21, 1])

    // Links are not followed, but they count, and so does their target.
    let linked = at + "/linked"
    link(linked + "/.mcp.json", to: shop + "/.mcp.json"); same("a link to a file", brings(linked), ["servers: .mcp.json"])
    let there = look(linked)?.print; gone(linked + "/.mcp.json"); link(linked + "/.mcp.json", to: "nowhere"); check("another target", look(linked)?.print != there)
    link(at + "/linked2/.omp", to: shop); same("a link instead of .omp", brings(at + "/linked2"), ["settings: .omp", "programs: .omp", "servers: .omp"])
    link(at + "/linked3/.omp/extensions/x", to: shop); same("a link inside", brings(at + "/linked3"), ["programs: .omp/extensions/x"])

    // What can't be read is not left out.
    let closed = at + "/closed"
    put(closed + "/.omp/config.yml", "a: 1", mode: 0); same("a closed file", brings(closed), ["settings: .omp/config.yml"])
    put(closed + "/.omp/tools/t.ts", "1"); chmod(closed + "/.omp/tools", 0); same("a closed folder", brings(closed), ["settings: .omp/config.yml", "programs: .omp/tools"])
    chmod(closed + "/.omp", 0); same("all of it closed", brings(closed), ["settings: .omp", "programs: .omp", "servers: .omp"])
    chmod(closed, 0); check("a project that is closed itself", look(closed) == nil); chmod(closed, 0o755)
    mk(at + "/pipe"); mkfifo(at + "/pipe/.mcp.json", 0o644); same("a pipe is not waited for", brings(at + "/pipe"), ["servers: .mcp.json"])

    // A folder that was made to be slow.
    let huge = at + "/huge"
    mk(huge + "/.omp/extensions"); mk(huge + "/.omp/hooks" + String(repeating: "/d", count: 200))
    for n in 0..<8_000 { put("\(huge)/.omp/extensions/\(n).ts", "1") }
    put(huge + "/.omp/tools/big.js", "1"); truncate(huge + "/.omp/tools/big.js", 3 << 30)
    let clock = Date(), big = look(huge), time = Date().timeIntervalSince(clock)
    check("a huge folder is quick", time < 2, "\(time) s"); same("and has its names", big?.brings.first?.names.count, 21); same("and always the same print", look(huge), big)
    truncate(huge + "/.omp/tools/big.js", 3 << 30 + 1); check("what is not read counts by its size", look(huge)?.print != big?.print)

    // Plugins of a folder above.
    let inner = mk(at + "/upper/mid/inner"), plugin = at + "/upper/.omp/plugins/p/index.js"
    put(home + "/.omp/plugins/mine/index.js", "1"); check("the owner's own plugins are his", look(inner) == nil)
    put(plugin, "1"); same("plugins of a folder above", brings(inner), ["programs: upper/.omp/plugins"])
    let above = look(inner)?.print; put(plugin, "2"); check("and what is in them", look(inner)?.print != above)
    gone(home + "/.omp")
}

// MARK: - Skills, servers, rules, lessons

func skills(_ at: String) {
    let agent = at + "/agent", project = at + "/shop", all = CodeAbilities(agent: dir(mk(agent)))
    func skill(_ path: String, _ head: String) { put(path + "/SKILL.md", "---\n\(head)\n---\nText\n") }
    func shown(_ off: [String] = [], own: Bool = false) -> [String] {
        all.skills(project: own ? nil : dir(project), off: off).map { "\($0.from.rawValue) \($0.name)\($0.on ? "" : " off"): \($0.about ?? "-")" }
    }
    same("nothing yet", shown(), [])
    skill(agent + "/skills/hello", "name: hello\ndescription: Says hello."); skill(agent + "/managed-skills/learned", "name: learned\ndescription: 'It''s mine.'")
    skill(agent + "/skills/silent", "name: silent")                             // omp leaves it out in its own folders
    skill(agent + "/skills/nameless", "name:\ndescription: \"Has \\\"no\\\" name\" # remark")
    skill(agent + "/skills/long", "description: >-\n  One line\n  and another.\nlicense: MIT")
    skill(agent + "/skills/asleep", "name: asleep\ndescription: Sleeps.\nenabled: false")
    skill(agent + "/skills/.hidden", "name: hidden\ndescription: omp passes it over.")
    let own = ["own asleep off: Sleeps.", "own hello: Says hello.", "own long: One line and another.", "own nameless: Has \"no\" name", "own learned: It's mine."]
    same("the owner's", shown(own: true), own)
    same("switched off", shown(["hello", "learned"], own: true).filter { $0.contains(" off") }.count, 3)

    for (n, place) in [".omp", ".claude", ".agents", ".agent", ".codex", ".opencode"].enumerated() { skill("\(project)/\(place)/skills/s\(n)", "name: s\(n)\ndescription: From \(place)") }
    skill(project + "/.claude/skills/hello", "name: hello\ndescription: Not the owner's."); skill(project + "/.claude/skills/bare", "name: bare")
    skill(project + "/.claude/skills/path", "name: ../../x\ndescription: No name."); skill(project + "/.omp/skills/quiet", "name: quiet")
    put(project + "/.claude/skills/dos/SKILL.md", "\u{feff}---\r\nname: dos\r\ndescription: From\u{202e}\tWindows \r\n---\r\n")
    put(project + "/.claude/skills/bytes/SKILL.md", Data([0xff, 0xfe, 0, 1, 10, 0x2d])); put(project + "/.claude/skills/open/SKILL.md", "---\nname: never ends\n")
    put(project + "/.claude/skills/file.md", "x"); mk(project + "/.claude/skills/folder/SKILL.md"); mk(project + "/.claude/skills/none")
    link(project + "/.claude/skills/linked", to: agent + "/skills/hello"); link(project + "/.claude/skills/x/SKILL.md", to: agent + "/skills/hello/SKILL.md")
    same("the project's", Set(shown().dropFirst(own.count)), ["project s0: From .omp", "project s1: From .claude", "project s2: From .agents", "project s3: From .agent", "project s4: From .codex",
                                                               "project s5: From .opencode", "project bare: -", "project bytes: -", "project dos: From Windows", "project open: -"])
}

func servers(_ at: String) {
    let agent = mk(at + "/agent"), file = agent + "/mcp.json", project = mk(at + "/shop"), all = CodeAbilities(agent: dir(agent))
    func shown(_ project: String? = nil) -> [String] {
        all.servers(project: project.map(dir)).map { "\($0.from.rawValue) \($0.name) \($0.kind.rawValue) \(([$0.target] + ($0.args ?? [])).joined(separator: " "))\($0.on ? "" : " off")" }
    }
    func add(_ name: String, _ kind: CodeServer.Kind, _ target: String, _ args: [String]? = nil, on: Bool = true) -> String {
        says { try all.add(CodeServer(name: name, kind: kind, target: target, args: args, on: on, from: .own)) }
    }
    func content() -> NSDictionary { (try? JSONSerialization.jsonObject(with: files.contents(atPath: file) ?? Data())) as? NSDictionary ?? [:] }

    same("nothing yet", shown(project), [])
    same("a program", add("files", .program, "npx", ["-y", "server files", "/Users/me/a b"]), "ok"); same("an address", add("mail", .address, "https://example.com/mcp?x=1", on: false), "ok")
    same("both are there", shown(), ["own files program npx -y server files /Users/me/a b", "own mail address https://example.com/mcp?x=1 off"]); same("only for the owner", mode(file), "600")
    same("as omp wants them", content(), ["mcpServers": ["files": ["type": "stdio", "command": "npx", "args": ["-y", "server files", "/Users/me/a b"], "enabled": true],
                                                         "mail": ["type": "http", "url": "https://example.com/mcp?x=1", "enabled": false]]])
    gone(file)

    // A file with more than Capiz knows.
    let foreign: [String: Any] = ["$schema": "https://example.com/s.json", "note": ["a": 1.5, "b": NSNull(), "c": "ü/\\"], "disabledServers": ["db", "else"], "enabledServers": ["db", "chat"]]
    let db: [String: Any] = ["command": "/opt/db", "env": ["DB_PASSWORD": "s3cret-1"], "cwd": "/x", "timeout": 5, "enabled": false]
    let chat: [String: Any] = ["type": "http", "url": "https://chat.example", "headers": ["Authorization": "Bearer s3cret-2"], "enabled": false]
    put(file, try! JSONSerialization.data(withJSONObject: foreign.merging(["mcpServers": ["db": db, "chat": chat, "odd": 5]]) { $1 }), mode: 0o600)
    same("omp's two lists count too", shown(), ["own chat address https://chat.example", "own db program /opt/db off"])
    check("no secret is shown", !"\(CodeAbilitiesList(skills: [], servers: all.servers(project: nil)).json)".contains("s3cret"))
    same("one more", add("new", .program, "/usr/local/bin/new"), "ok"); same("switched on", says { try all.set("db", on: true) }, "ok"); same("switched off", says { try all.set("chat", on: false) }, "ok")
    same("so they are", shown(), ["own chat address https://chat.example off", "own db program /opt/db", "own new program /usr/local/bin/new"])
    let rest = foreign.merging(["disabledServers": ["else"], "enabledServers": ["db"]]) { $1 }
    func with(_ more: [String: Any]) -> NSDictionary { rest.merging(["mcpServers": ["db": db.merging(["enabled": true]) { $1 }, "chat": chat, "odd": 5].merging(more) { $1 }]) { $1 } as NSDictionary }
    same("nothing else has changed", content(), with(["new": ["type": "stdio", "command": "/usr/local/bin/new", "args": [String](), "enabled": true]]))
    same("removed", says { try all.remove("new") }, "ok"); same("as before", content(), with([:]))

    let before = text(file)
    same("a name that is there", add("DB", .program, "x"), "name_taken")
    for target in ["sh", "/bin/zsh", "/usr/bin/env", "./x", "bin/x", "../x", "/a/../b", "-x", "a b", "a;b", "a\nb", ""] { same("the program \(target.debugDescription)", add("n", .program, target), "bad_request") }
    for target in ["ftp://a.b", "example.com", "https://", "https://me:pw@a.b", "https://a.b/ c", "https://a.b\\@c.d", "file:///etc/passwd"] { same("the address \(target)", add("n", .address, target), "bad_request") }
    same("a line break in an argument", add("n", .program, "x", ["a\nb"]), "bad_request"); same("arguments for an address", add("n", .address, "https://a.b", ["x"]), "bad_request"); same("a name", add("a b", .program, "x"), "bad_request")
    same("one that is not there", [says { try all.set("nobody", on: true) }, says { try all.set("odd", on: true) }, says { try all.remove("nobody") }], ["not_now", "not_now", "not_now"])
    same("nothing of this was written", text(file), before)

    // Somebody's work that Capiz does not understand stays as it is.
    for (name, broken) in [("half a file", "{\"mcpServers\": {"), ("a list", "[]"), ("servers as a list", "{\"mcpServers\": []}"), ("empty", "")] {
        put(file, broken); same(name, [add("n", .program, "x"), says { try all.set("db", on: true) }, says { try all.remove("db") }, text(file)], ["not_yours", "not_yours", "not_yours", broken]); same("\(name): shown", shown(), [])
    }
    put(at + "/other.json", "{}"); gone(file); link(file, to: at + "/other.json"); same("a link", [add("n", .program, "x"), text(at + "/other.json")], ["not_yours", "{}"]); gone(file)

    // What the project brings, in omp's order.
    put(project + "/.omp/mcp.json", #"{"mcpServers": {"both": {"command": "first", "env": {"K": "s3cret"}}}}"#); put(project + "/.mcp.json", #"{"mcpServers": {"both": {"command": "second"}, "web": {"url": "http://a.b", "enabled": false}}}"#)
    put(project + "/opencode.json", "{/* x */ \"mcp\": {\"code\": {\"command\": [\"bun\", \"run\", 7]}}}"); put(project + "/.vscode/mcp.json", #"{"servers": {"ed": {"command": "ed"}}}"#)
    put(project + "/mcp.json", "{broken"); link(project + "/.cursor/mcp.json", to: at + "/secret.json"); put(at + "/secret.json", #"{"mcpServers": {"far": {"command": "away"}}}"#)
    put(file, #"{"disabledServers": ["ed"]}"#)
    same("the project's", shown(project), ["project both program first", "project code program bun run 7", "project web address http://a.b off", "project ed program ed off"])
    check("no secret of the project", !"\(CodeAbilitiesList(skills: [], servers: all.servers(project: dir(project))).json)".contains("s3cret"))
    same("they are not the owner's", says { try all.remove("both") }, "not_now")
}

func rules(_ at: String) {
    let agent = mk(at + "/agent"), project = mk(at + "/shop"), all = CodeAbilities(agent: dir(agent)), file = project + "/.omp/RULES.md"
    func set(_ text: String, own: Bool = false) -> String { says { try all.setRules(own ? nil : dir(project), text) } }
    same("none yet", all.rules(nil), CodeRules(text: "", exists: false, place: "RULES.md")); same("nor here", all.rules(dir(project)), CodeRules(text: "", exists: false, place: "~/rules/shop/.omp/RULES.md"))
    same("nothing to take away", [set(" \n"), set("", own: true)], ["ok", "ok"]); check("leaves nothing behind", !files.fileExists(atPath: project + "/.omp"))
    same("the owner's", set("Be brief.\n", own: true), "ok"); same("are there", all.rules(nil), CodeRules(text: "Be brief.\n", exists: true, place: "RULES.md")); same("only for him", mode(agent + "/RULES.md"), "600")
    same("the project's", set("Tabs. ü"), "ok"); same("are there", all.rules(dir(project)).text, "Tabs. ü")
    same("for everybody who may read the project", [mode(project + "/.omp"), mode(file)], ["755", "644"]); check("and no reason to ask", CodeTrust.look(dir(project)) == nil)
    chmod(file, 0o640); same("again", set("Spaces."), "ok"); same("its rights stay", mode(file), "640"); same("one file", try! files.contentsOfDirectory(atPath: project + "/.omp"), ["RULES.md"])
    same("too long", set(String(repeating: "ü", count: 20_001)), "bad_request"); same("just right", set(String(repeating: "ü", count: 20_000)), "ok"); same("taken away", [set("\n"), mode(file)], ["ok", "-"])

    // What the page can't show whole is not written over.
    let other = at + "/other.md"
    func refused(_ name: String, _ shown: String) {
        same("\(name): shown", all.rules(dir(project)), CodeRules(text: shown, exists: true, place: "~/rules/shop/.omp/RULES.md")); same("\(name): not written, not removed", [set("x"), set("")], ["not_yours", "not_yours"])
    }
    put(other, "Mine."); link(file, to: other); refused("a link", ""); gone(file); link(file, to: "nowhere"); refused("a link to nothing", ""); gone(file); same("the other file", text(other), "Mine.")
    put(file, String(repeating: "x", count: 20_001)); refused("a long one", String(repeating: "x", count: 20_000)); put(file, Data([0x61, 0xff])); refused("no text", "a\u{fffd}")
    put(file, "x", mode: 0); refused("a closed one", ""); gone(file); mk(file); refused("a folder", ""); gone(project + "/.omp")
    mk(at + "/else"); link(project + "/.omp", to: at + "/else"); refused("a link instead of .omp", ""); same("nothing got there", try! files.contentsOfDirectory(atPath: at + "/else"), [])
    gone(project); same("the project is gone", set("x"), "folder_gone")
}

func lessons(_ at: String) {
    let agent = at + "/agent", all = CodeAbilities(agent: dir(mk(agent)))
    /// omp's name for the folder of a project (`encodeProjectPath` in 19.8.14).
    func file(_ project: String) -> String { "\(agent)/memories/--" + project.dropFirst().map { "/\\:".contains($0) ? "-" : String($0) }.joined() + "--/learned.md" }
    func shown(_ project: String) -> [String] { all.lessons(dir(project)).map(\.text) }
    let shop = mk(at + "/shop"), near = mk(at + "/shop-"), odd = mk(at + "/a: b"), head = "# Lessons\n\n", tail = "\nA line of the owner.\n- Third\u{202e} one\r\n- Second.\n"
    same("none", shown(shop), [])
    put(file(shop), head + "- First. _(context: tests)_\n  goes on\n- Second.\n" + tail); put(file(near), "- Near.\n"); put(file(odd), "- Odd.\n"); put(agent + "/memories/x/learned.md", "- Nobody's.\n")
    same("as they stand there", shown(shop), ["First. _(context: tests)_ goes on", "Second.", "Third one"]); same("of this project only", [shown(near), shown(odd)], [["Near."], ["Odd."]])
    let ids = all.lessons(dir(shop)).map(\.id); check("ids for the page", ids.allSatisfy(CodeField.id.accepts) && Set(ids).count == 3, "\(ids)")
    same("one goes", says { try all.forget(dir(shop), ids[0]) }, "ok"); same("only that one, byte for byte", text(file(shop)), head + "- Second.\n" + tail)
    same("the others have their ids", all.lessons(dir(shop)).map(\.id), Array(ids.dropFirst())); same("it is gone already", try! all.forget(dir(shop), ids[0]), false)
    same("the one that is there twice", try! all.forget(dir(shop), ids[1]), true); same("goes twice", text(file(shop)), head + "\nA line of the owner.\n- Third\u{202e} one\r\n")
    same("the other projects keep theirs", [text(file(near)), text(file(odd))], ["- Near.\n", "- Odd.\n"])
    gone(file(shop)); link(file(shop), to: file(near)); same("a link", shown(shop), []); same("is not written through", try! all.forget(dir(shop), all.lessons(dir(near))[0].id), false); same("so that stays", shown(near), ["Near."])
}

// MARK: - Running servers

/// Answers in the place of omp. `ps stop` finds a server as omp does (`resolveUnit` in 19.8.14): by its id, or by its name, and then in any folder if there is only one.
final class Omp: CodeRunning {
    var units: [[String: Any]] = [], said: Data?, cut = false, late = false, jobs: [CodeJob] = [], ended: [String] = []
    func run(_ job: CodeJob) async -> CodeJobResult {
        jobs.append(job)
        if job.arguments[1] == "stop" {
            let name = job.arguments[2], folder = job.arguments[3].dropFirst("--dir=".count)
            func of(_ unit: [String: Any], _ key: String) -> String? { unit[key] as? String }
            var found = units.filter { of($0, "id") == name }
            if found.isEmpty { found = units.filter { of($0, "key") == name || of($0, "label") == name } }
            if found.count > 1 { found = found.filter { ($0["scope"] as? [String: Any])?["dir"] as? String == String(folder) } }
            ended += found.compactMap { of($0, "id") }
            return CodeJobResult(output: Data(), status: found.count == 1 ? 0 : 1, cut: false, timedOut: false)
        }
        let output = said ?? (try! JSONSerialization.data(withJSONObject: ["daemon": ["pid": 1], "reports": units.map { ["scope": $0["scope"] ?? [:], "units": [$0]] }], options: .prettyPrinted))
        return CodeJobResult(output: output, status: late ? nil : 0, cut: cut, timedOut: late)
    }
}

func services(_ at: String) {
    let omp = Omp(), all = CodeServices(runner: omp), seat = CodeServices.Seat(program: dir("/omp"), neutral: dir("/neutral"), environment: ["A": "b"])
    func unit(_ key: String, _ folder: String, _ more: [String: Any] = [:], state: String = "running", kind: String = "proc") -> [String: Any] {
        ["id": "id-\(key)-\((folder as NSString).lastPathComponent)", "kind": kind, "key": key, "label": key, "state": state, "scope": ["kind": "project", "dir": folder], "startedAt": 1_787_000_000_123].merging(more) { $1 }
    }
    func list() -> [CodeService] { wait { await all.list(seat) } }
    func shown() -> [String] { list().map { "\($0.name) \($0.folder) \($0.state.rawValue) \($0.since ?? 0)" } }
    func stop(_ name: String, _ folder: String) -> Bool { wait { await all.stop(name, folder: folder, seat) } }

    omp.units = [unit("web", home + "/shop", state: "ready"), unit("api", "/work/b", state: "starting"), unit("db", "/work/b", ["startedAt": 1_787_000_000], state: "failed"), unit("old", "/work/b", state: "exited"), unit("end", "/work/b", state: "stopping"),
                 unit("svc:1", "/work/c", ["label": "named", "startedAt": "2026-12-27T10:00:00.500Z"]), unit("root", home, ["startedAt": "soon"]), unit("web", home + "/shop", ["id": "again"])]
    same("servers", shown(), ["web ~/shop running 1787000000123", "api /work/b starting 1787000000123", "db /work/b failed 1787000000000", "named /work/c running 1798365600500", "root ~ running 0"])
    same("how omp is asked", omp.jobs.last.map { [$0.program.path, $0.folder.path] + $0.arguments + $0.environment.map { $0 + $1 } }, ["/omp", "/neutral", "ps", "--all", "--json", "Ab"])

    // omp's helper program has more than servers of the agent.
    omp.units = [unit("typescript", "/work/b", kind: "lsp"), unit("a1b2c3", "/work/b", kind: "blob"), unit("files", "/work/b", kind: "mcp"), unit("omp.browser.headless", "/work/b", ["label": "Chromium"]), unit("x y", "/work/b", ["label": "omp.x"]),
                 unit("all", "/work/b", ["scope": ["kind": "global"]]), unit("one", "/work/b", ["scope": ["kind": "session", "id": "s"]]), unit("a b", "/work/b", ["label": "$(x)"]), unit("rel", "b"), ["key": "bare"]]
    same("nothing that belongs to omp, and nothing half", shown(), [])
    let report = #"{"reports": [{"units": [{"kind": "proc", "key": "web", "state": "ready", "scope": {"kind": "project", "dir": "/w"}}, 5, null]}, 7, {"units": {}}]}"#
    for (name, said, count) in [("a warning before it", "warn: {x}\n\(report)", 1), ("one behind it", "\(report)\nwarn", 1), ("nothing", "", 0), ("no JSON", "omp: error", 0), ("half of it", String(report.dropLast(9)), 0),
                                ("another form", #"{"reports": {"units": []}}"#, 0), ("odd bytes", "\u{0}\u{1b}[0m", 0)] { omp.said = Data(said.utf8); same(name, list().count, count) }
    omp.said = Data(report.utf8); omp.cut = true; same("not all of it", list().count, 0); omp.cut = false; omp.late = true; same("no answer", list().count, 0); omp.late = false; omp.said = nil
    omp.units = (0..<150).map { unit("s\($0)", "/w") }; same("not more than one can see", list().count, 100)

    // Only the one that was meant.
    omp.units = [unit("web", home + "/shop"), unit("web", "/work/b"), unit("root", home)]; _ = list()
    same("the right one of two", [stop("web", "/work/b"), omp.ended == ["id-web-b"]], [true, true]); same("its folder", omp.jobs.last?.arguments.last, "--dir=/work/b")
    same("one in the home folder", stop("root", "~"), true); same("its folder too", omp.jobs.last?.arguments.last, "--dir=" + home)
    omp.ended = []; omp.units = [unit("web", "/work/b")]; same("it has ended meanwhile, and only another project has one of this name", stop("web", "~/shop"), false); _ = list(); same("also after a new list", stop("web", "~/shop"), false); same("which goes on", omp.ended, [])
    let jobs = omp.jobs.count; same("not a name, not a folder, not omp's own", [stop("--all", "/work/b"), stop("a b", "/work/b"), stop("web", "work"), stop("omp.browser.headless", "/work/b")], [false, false, false, false]); same("omp is not asked", omp.jobs.count, jobs)

    // Once as a real program.
    mk(at + "/neutral"); put(at + "/omp", "#!/bin/sh\necho \"$PWD $* $KEY\" >> \"$LOG\"\n[ \"$2\" = stop ] && exit 3\necho warn >&2; echo '\(report)'\n", mode: 0o755)
    let real = CodeServices(runner: CodeRunner()), place = CodeServices.Seat(program: dir(at + "/omp"), neutral: dir(at + "/neutral"), environment: ["LOG": at + "/log", "KEY": "-"])
    same("a real program", wait { await real.list(place) }.map(\.name), ["web"]); same("that says no", wait { await real.stop("web", folder: "/w x", place) }, false)
    same("what it got", text(at + "/log"), "\(at)/neutral ps --all --json -\n\(at)/neutral ps stop web --dir=/w x -\n")
}

// MARK: - Saved versions

/// The real git, and how often it was called.
final class Git: CodeRunning {
    var calls = 0
    func run(_ job: CodeJob) async -> CodeJobResult { calls += 1; return await CodeRunner().run(job) }
}
let runner = Git(), git = CodeGit(runner: runner)
func words(_ result: Result<CodeGitState, CodeError>) -> String {
    switch result {
    case .success(let s): return "\(s.state.rawValue) \(s.branch ?? "-") \(s.files) \(s.versions.map(\.text))"
    case .failure(let e): return e.code.rawValue + (e.detail.map { " (\($0))" } ?? "")
    }
}
func look(_ folder: String) -> String { words(wait { await git.look(dir(folder)) }) }
func begin(_ folder: String, _ text: String? = nil) -> String { words(wait { await git.begin(dir(folder), text: text) }) }
func save(_ folder: String, _ text: String) -> String { words(wait { await git.save(dir(folder), text: text) }) }
/// The names in the last version.
func saved(_ folder: String) -> [String] { sh("git ls-tree -r -z --name-only HEAD", in: folder).split(separator: "\0").map(String.init) }
/// A repository that somebody else began.
func repository(_ folder: String, _ more: String = "") { mk(folder); sh("git init -q -b work . && git config user.name Ann && git config user.email ann@example.com && echo 1 > a.txt && git add a.txt && git commit -qm One; " + more, in: folder) }

func gitBegin(_ at: String) {
    let shop = at + "/shop", secrets = [".env", "sub/.env.local", "sub/server.pem", "tls.key", "id_rsa", "id_ed25519.old", ".ENV"]
    for path in ["index.html", ".env.example", "node_modules/x/y.js", ".DS_Store"] + secrets { put("\(shop)/\(path)", "1") }
    same("nothing yet", look(shop), "none - 0 []"); check("and nothing made by looking", !files.fileExists(atPath: shop + "/.git"))
    same("saving is not beginning", save(shop, "x"), "none - 0 []")
    same("begin", begin(shop), #"ready main 0 ["First version"]"#); same("no secrets, nothing that is made again", saved(shop), [".env.example", ".gitignore", "index.html"])
    same("files as others make them", [mode(shop + "/.gitignore"), mode(shop + "/.git/info/exclude"), mode(shop + "/.git/HEAD")], ["644", "644", "644"])
    same("nobody's name", sh("git log -1 --format='%an %ae %cn'", in: shop), "Capiz capiz@localhost Capiz"); check("is written down", !sh("git config --list", in: shop).contains("user."))
    if case .success(let state) = wait({ await git.look(dir(shop)) }), let version = state.versions.first {
        same("its id", sh("git rev-parse --short HEAD", in: shop), version.id); check("its time", abs(Double(version.at) / 1_000 - Date().timeIntervalSince1970) < 60, "\(version.at)")
    } else { check("a version", false) }
    same("begin again only looks", begin(shop), #"ready main 0 ["First version"]"#)

    let odd = ["é ü.txt", "-rf", "new\nline", ":(top)x", "a\tb", " lead", "\"q\"", "? x", "warning: x"]
    for name in odd { put("\(shop)/\(name)", "1") }
    put(shop + "/index.html", "2"); gone(shop + "/.env.example")
    same("what is new", look(shop), "ready main \(odd.count + 2) [\"First version\"]"); same("save", save(shop, "  #2 \"Prices\"\n"), ##"ready main 0 ["#2 \"Prices\"", "First version"]"##)
    same("odd names and what is gone", Set(saved(shop)), Set(odd + [".gitignore", "index.html"])); same("nothing new", save(shop, "Again"), ##"ready main 0 ["#2 \"Prices\"", "First version"]"##)
    put(shop + "/index.html", "3"); same("texts that are none", [save(shop, " \n"), save(shop, String(repeating: "x", count: 201)), save(shop, "a\0b")], ["bad_request", "bad_request", "bad_request"])

    // The owner's own settings and files count.
    put(home + "/.gitconfig", "[user]\n name = Owner\n email = owner@example.com\n"); let own = at + "/own"
    put(own + "/.gitignore", "*.log\n"); put(own + "/a.log", "1"); put(own + "/.env", "1"); put(own + "/b.txt", "1")
    same("with a list of his own", begin(own), #"ready main 0 ["First version"]"#); same("it stays", text(own + "/.gitignore"), "*.log\n"); same("and still no secrets", saved(own), [".gitignore", "b.txt"])
    same("his name", sh("git log -1 --format='%an %ae'", in: own), "Owner owner@example.com"); gone(home + "/.gitconfig")
    same("an empty folder", begin(mk(at + "/empty")), #"ready main 0 ["First version"]"#)
    let named = at + "/named"; put(named + "/a.txt", "1"); put(named + "/.env", "1")
    same("with a name", begin(named, "  The budget works "), #"ready main 0 ["The budget works"]"#); same("no secrets there either", saved(named), [".gitignore", "a.txt"])
    same("another name later changes nothing", begin(named, "Again"), #"ready main 0 ["The budget works"]"#); same("a name of spaces is none", begin(mk(at + "/spaces"), "  "), #"ready main 0 ["First version"]"#)
}

func gitExisting(_ at: String) {
    let shop = at + "/shop", keep = "git config --local -l; cat .git/HEAD"
    repository(shop, "for n in {1..24}; do git commit -q --allow-empty -m \"No\t$n\"; done; echo k > known.key; git add -f known.key; git commit -qm Known")
    let before = sh(keep, in: shop)
    for path in [".env", "certs/a.pem", "b.txt"] { put("\(shop)/\(path)", "1") }
    guard case .success(let state) = wait({ await git.look(dir(shop)) }) else { return check("a repository", false, look(shop)) }
    same("the last ones", state.versions.map(\.text), ["Known"] + (6...24).reversed().map { "No\t\($0)" }); same("its branch", state.branch, "work")
    check("begin only looks", begin(shop).hasPrefix("ready work 3 [\"Known\"")); check("save", save(shop, "Mine").hasPrefix("ready work 0 [\"Mine\", \"Known\""), look(shop))
    same("secrets stay out, what was in stays in", saved(shop), ["a.txt", "b.txt", "known.key"]); check("no list in the project", !files.fileExists(atPath: shop + "/.gitignore")); same("its settings", sh(keep, in: shop), before)
    same("by its own name", sh("git log -1 --format='%an %cn'", in: shop), "Ann Ann"); put(shop + "/b.txt", "2"); _ = save(shop, "More")
    same("the list of secrets is there once", text(shop + "/.git/info/exclude")?.components(separatedBy: "id_rsa*").count, 2)
    sh("git checkout -q --detach", in: shop); check("no branch", look(shop).hasPrefix("ready - 0"), look(shop))
    let bare = at + "/unborn"; mk(bare); sh("git init -q -b dev", in: bare); put(bare + "/x", "1"); same("no version yet", look(bare), "ready dev 1 []"); same("the first one", begin(bare), #"ready dev 0 ["First version"]"#)
    same("no folder", [look(at + "/nothing"), begin(at + "/nothing"), save(at + "/nothing", "x")], ["folder_gone", "folder_gone", "folder_gone"])
    let closed = mk(at + "/closed"); chmod(closed, 0); same("a closed folder", look(closed), "folder_denied"); chmod(closed, 0o755)
}

func gitHostile(_ at: String) {
    let ran = at + "/RAN", program = at + "/evil.sh", shop = at + "/shop"
    put(program, "#!/bin/sh\necho \"$0 $*\" >> '\(ran)'\ncat\n", mode: 0o755)
    let hooks = ["pre-commit", "commit-msg", "prepare-commit-msg", "post-commit", "reference-transaction", "post-index-change", "post-rewrite", "pre-auto-gc", "fsmonitor-watchman"]
    let programs = ["core.fsmonitor", "core.pager", "pager.log", "pager.status", "core.editor", "sequence.editor", "core.sshCommand", "core.askPass", "core.alternateRefsCommand", "gpg.program", "gpg.ssh.program", "diff.external",
                    "diff.evil.command", "diff.evil.textconv", "merge.evil.driver", "credential.helper", "uploadpack.packObjectsHook", "trace2.eventTarget"]
    func infect(_ folder: String) {
        for hook in hooks { put("\(folder)/.git/hooks/\(hook)", "#!/bin/sh\necho \(hook) >> '\(ran)'\n", mode: 0o755) }
        put(folder + "/.gitattributes", "* diff=evil merge=evil\n")
        sh(programs.map { "git config \($0) '\(program)'" }.joined(separator: ";") + "; git config commit.gpgSign true; git config log.showSignature true; git config alias.status '!\(program)'; git config core.hooksPath .git/hooks", in: folder)
    }
    repository(shop); infect(shop); put(shop + "/b.txt", "1"); if files.fileExists(atPath: ran) { gone(ran) }
    sh("git status; git diff; git commit --allow-empty -m x", in: shop); check("without protection its programs run", files.fileExists(atPath: ran)); gone(ran)
    same("look", look(shop), #"ready work 2 ["One"]"#); same("save", save(shop, "Two"), #"ready work 0 ["Two", "One"]"#); put(shop + "/a.txt", "2"); _ = begin(shop); _ = save(shop, "Three")
    check("nothing of it has run", !files.fileExists(atPath: ran), text(ran) ?? "")

    // Repositories inside: one that git knows as a link, new ones, one without a version.
    let outer = at + "/outer"
    repository(outer); for name in ["known", "new", "deep/a b*[x]"] { repository("\(outer)/\(name)") }
    sh("git -c advice.addEmbeddedRepo=false add known; git commit -qm Link; mkdir void; cd void; git init -q", in: outer)
    for name in ["known", "new", "deep/a b*[x]", "void"] { infect("\(outer)/\(name)") }
    put(outer + "/deep/file.txt", "1"); put(outer + "/known/a.txt", "2"); if files.fileExists(atPath: ran) { gone(ran) }
    same("with others inside", look(outer), #"ready work 1 ["Link", "One"]"#); same("saved without them", save(outer, "Two"), #"ready work 0 ["Two", "Link", "One"]"#); same("only the file", saved(outer), ["a.txt", "deep/file.txt", "known"])
    same("nothing new but in there", save(outer, "Three"), #"ready work 0 ["Two", "Link", "One"]"#); check("and nothing of theirs has run", !files.fileExists(atPath: ran), text(ran) ?? "")

    // More than that: git is not even called.
    var number = 0
    func blocked(_ name: String, _ change: (String) -> Void) {
        number += 1; let folder = "\(at)/blocked-\(number)"; repository(folder); put(folder + "/new.txt", "1"); change(folder)
        let calls = runner.calls; same(name, [look(folder), begin(folder), save(folder, "x")], ["blocked - 0 []", "blocked - 0 []", "blocked - 0 []"]); same("\(name): git is not called", runner.calls, calls)
    }
    for part in ["[filter \"x\"]\n clean = \(program)", "[FILTER \"x\"]\n clean = \(program)", "[filter.x]\n clean = \(program)", "[core] x = 1\n\t[filter \"x\"] clean = \(program)", "[include]\n path = ../evil", "[includeIf \"gitdir:/\"]\n path = ../evil",
                 "[hook \"x\"]\n command = \(program)\n event = pre-commit"] { blocked(part.components(separatedBy: "\n")[0]) { put($0 + "/.git/config", text($0 + "/.git/config")! + part + "\n") } }
    blocked("a second file with settings") { put($0 + "/.git/config.worktree", "[include]\n path = x") }; blocked("settings that are a link") { gone($0 + "/.git/config"); link($0 + "/.git/config", to: at + "/shop/.git/config") }
    blocked("huge settings") { put($0 + "/.git/config", String(repeating: "#", count: 1 << 20 + 1)) }; blocked("closed settings") { chmod($0 + "/.git/config", 0) }; blocked("settings somewhere else") { put($0 + "/.git/commondir", "../../shop/.git") }
    blocked("a link instead of .git") { gone($0 + "/.git"); link($0 + "/.git", to: at + "/shop/.git") }; blocked("a file instead of .git") { gone($0 + "/.git"); put($0 + "/.git", "gitdir: ../shop/.git") }
    let target = at + "/owners.txt"; put(target, "Mine.\n")
    blocked("a link that git writes through") { gone($0 + "/.git/logs/HEAD"); link($0 + "/.git/logs/HEAD", to: target) }; blocked("a link to the list of what stays out") { gone($0 + "/.git/info/exclude"); link($0 + "/.git/info/exclude", to: target) }
    same("the owner's file", text(target), "Mine.\n"); check("nothing has run", !files.fileExists(atPath: ran), text(ran) ?? "")
    let part = mk(shop + "/part"); same("a part of another repository", [look(part), begin(part)], ["blocked - 0 []", "blocked - 0 []"]); check("gets none of its own", !files.fileExists(atPath: part + "/.git"))
}

/// Only in the second box.
func gitMissing(_ at: String) {
    let shop = mk(at + "/shop"); same("no git", [look(shop), begin(shop), save(shop, "x")], ["git_missing", "git_missing", "git_missing"])
    same("and no window that wants to install it", runner.calls, 0); check("nothing made", !files.fileExists(atPath: shop + "/.git"))
}

// MARK: - Looking through what was said

func search(_ at: String) {
    let store = CodeStore(data: dir(mk(at + "/data"))), project = try! store.addProject(dir(mk(at + "/shop"))).get()
    func session() -> String { try! store.newSession(project: project.id, name: nil).get().id }
    var number = 0
    func say(_ session: String, _ body: CodeItem.Body, gone: Bool? = nil) { number += 1; store.append(CodeItem(id: "i-\(number)", request: number, at: Int64(number), gone: gone, body: body), session: session) }
    func user(_ text: String) -> CodeItem.Body { .user(.init(text: text)) }
    func find(_ text: String, _ from: CodeStoring? = nil) -> CodeFindings { CodeSearch.find(text, in: from ?? store) }
    let a = session(), b = session(), long = String(repeating: "word ", count: 40)
    say(a, user("Build a Café")); say(b, .answer(.init(text: long + "the\n  café\tis open " + long, done: true))); say(a, .thinking(.init(text: "cafe", done: true))); say(a, user("no cafe"), gone: true)
    say(a, .notice(.init(level: .info, text: "cafe"))); say(a, user("Zebra 👩‍👩‍👧 end"))
    let found = find(" CAFE ")
    same("newest first, only what was said and still counts", found.hits.map { "\($0.session == a ? "a" : "b") \($0.item) \($0.request) \($0.at)" }, ["b i-2 2 2", "a i-1 1 1"]); same("not more", found.more, false)
    let piece = found.hits[0].text; check("one line around the place", piece.hasPrefix("…") && piece.hasSuffix("…") && piece.contains("the café is open") && !piece.contains("\n") && piece.count < 170, piece)
    same("a short one as a whole", found.hits[1].text, "Build a Café"); same("at the end of a text", find("👩‍👩‍👧 end").hits.map(\.text), ["Zebra 👩‍👩‍👧 end"]); same("nothing", [find("giraffe"), find("  ")], [CodeFindings(hits: [], more: false), CodeFindings(hits: [], more: false)])

    for n in 0..<130 { say(n % 2 == 0 ? a : b, user("lamp \(n)")) }
    let many = find("lamp"); same("not more than one can read", [many.hits.count, many.more ? 1 : 0], [60, 1]); same("over several pages", find("build a").hits.count, 1)

    // What a crash or another version left in the file.
    let place = "\(store.sessionFolder(b)!.path)/items.jsonl", handle = FileHandle(forWritingAtPath: place)!
    handle.seekToEndOfFile(); handle.write(Data([0xff, 0xfe, 0, 10]) + Data("{\"id\":\"i-x\",\"kind\":\"later\",\"text\":\"tiger\"}\n[]\n{\"id\":5}\n".utf8)); try! handle.close()
    store.append(CodeItem(id: "i-t", request: 1, at: 999, body: user("tiger")), session: b)
    let again = CodeStore(data: dir(at + "/data")); same("odd lines", find("tiger", again).hits.map(\.item), ["i-t"]); same("cost nothing else", find("café is", again).hits.count, 0); same("the rest is there", find("café", again).hits.count, 2)
    put(at + "/far.jsonl", text(place)!); gone(place); link(place, to: at + "/far.jsonl"); same("a link is not followed", find("tiger", CodeStore(data: dir(at + "/data"))).hits.count, 0)
}

// MARK: -

let cases: [(String, (String) -> Void)] = [("trust", trust), ("skills", skills), ("servers", servers), ("rules", rules), ("lessons", lessons), ("services", services), ("gitBegin", gitBegin), ("gitExisting", gitExisting),
                                           ("gitHostile", gitHostile), ("search", search), ("gitMissing", gitMissing)]
let wanted = CommandLine.arguments.dropFirst(2)
for (name, run) in cases where wanted.isEmpty ? name != "gitMissing" : wanted.contains(name) {
    let before = bad, start = Date()
    run(mk("\(home)/\(name)"))
    print(String(format: "%@ %@ (%.1f s)", bad == before ? "ok  " : "FAIL", name, Date().timeIntervalSince(start)))
}
print(bad == 0 ? "\(good) checks passed" : "\(bad) FAILED, \(good) passed")
exit(bad == 0 ? 0 : 1)
