import AppKit

// The checks on good and broken samples, and the visit of a page that they use.

private let env = ["PATH": "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin", "HOME": NSHomeDirectory(), "CAPIZ_OMLX_KEY": "canary-key"]
private func added(_ paths: String...) -> [CodeChange] { paths.map { CodeChange(path: $0, kind: .added) } }

/// Stands in for programs: writes down what was asked for, and answers what the test wants.
private final class Fake: CodeRunning {
    var jobs: [CodeJob] = []
    var answer: (CodeJob) -> CodeJobResult
    init(_ status: Int32?, _ output: String = "", timedOut: Bool = false) { answer = { _ in CodeJobResult(output: Data(output.utf8), status: status, cut: false, timedOut: timedOut) } }
    func run(_ job: CodeJob) async -> CodeJobResult { jobs.append(job); return answer(job) }
}

private let compilerCache = URL(fileURLWithPath: CommandLine.arguments[1]).appendingPathComponent("compiler-cache", isDirectory: true)
@MainActor private let bench = CodePreview(never: [])
@MainActor private func checks(_ runner: CodeRunning = CodeRunner(), _ visit: ((CodeProject, String) async -> CodePageProbe)? = nil) -> CodeChecks {
    CodeChecks(runner: runner, never: [], cache: compilerCache, environment: { env }, visit: visit ?? { await bench.probe($0, path: $1) })
}

/// All at once, because each one mostly waits.
@MainActor private func together<T: Sendable>(_ names: [String], _ work: @escaping @MainActor (String) async -> T) async -> [String: T] {
    await withTaskGroup(of: (String, T).self) { group in
        for name in names { group.addTask { (name, await work(name)) } }
        return await group.reduce(into: [:]) { $0[$1.0] = $1.1 }
    }
}

@MainActor func checkTests() async {
    await timed("visits", visits)
    await timed("pages", pages)
    await timed("files", dataFiles)
    await timed("python", python)
    await timed("swift", swift)
    await timed("programs", programs)
}

@MainActor private func visits() async {
    let phone = "<meta name=viewport content='width=device-width'>"
    let place = Place("visits", [
        "good.html": "<!doctype html>\(phone)<title>Good</title><link rel=stylesheet href=good.css><p>Hello<script type=module src=good.mjs></script>", "good.css": "p{color:red}", "good.mjs": "document.title='x'",
        "lost.html": "<!doctype html>\(phone)<link rel=stylesheet href=no.css><img src=img/no.png><script type=module>import './no.mjs'</script><script>fetch('no.json?x=1').catch(()=>{})</script>",
        "errors.html": "<!doctype html>\(phone)<script>nothing.here()</script><script src=broken.js></script><script>setTimeout(()=>{throw new Error('later')},100);Promise.reject(new Error('nobody cares'))</script>",
        "broken.js": "\n\nlet a = ;",
        "hides.html": "<!doctype html>\(phone)<script>window.onerror=()=>true;addEventListener('error',e=>{e.stopImmediatePropagation();e.preventDefault()},true);nothing.here()</script>",
        "wide.html": "<!doctype html>\(phone)<body style='margin:0'><div style='width:520px;height:9px'></div>", "old.html": "<!doctype html><p>no viewport line", "fixed.html": "<meta name=viewport content='width=1024'><p>x",
        "cut.html": "<!doctype html>\(phone)<body style='overflow-x:hidden'><nav style='position:absolute;left:100%;width:300px'>Menu</nav>",
        "asks.html": "<!doctype html>\(phone)<script>alert(1); if (!confirm('x') && prompt('y') === null) nothing.answered()</script>",
        "loop.html": "<!doctype html>\(phone)<p>x<script>setTimeout(()=>{for(;;){}},50)</script>", "goes.html": "<meta http-equiv=refresh content='0;url=wide.html'>",
        "away.html": "<!doctype html>\(phone)<p>x<script>location.href='https://example.com/'; open('https://example.com/')</script>", ".hidden.html": "x",
    ])
    func visit(_ path: String) async -> CodePageProbe { await bench.probe(place.project, path: path) }
    ExternalOpener.opened = []
    let names = ["good", "lost", "errors", "hides", "wide", "old", "fixed", "cut", "asks", "loop", "goes", "away"]
    let seen = await together(names) { await bench.probe(place.project, path: $0 + ".html") }
    let good = seen["good"]!, lost = seen["lost"]!, errors = seen["errors"]!.errors, hides = seen["hides"]!, asks = seen["asks"]!, loop = seen["loop"]!, goes = seen["goes"]!
    check(good == CodePageProbe(opened: true, width: 390), "a good page: \(good)")
    check(lost.opened && lost.missing.sorted() == ["img/no.png", "no.css", "no.json", "no.mjs"], "missing files: \(lost)")
    check(errors.contains { $0.contains("nothing") && $0.hasSuffix("(errors.html, line 1)") } && errors.contains { $0.hasPrefix("SyntaxError") && $0.contains("(broken.js, line 3)") }, "script errors: \(errors)")
    check(errors.contains { $0.contains("later") } && errors.contains { $0.contains("nobody cares") || $0.contains("nothing handled it") } && errors.count == 4, "late errors and promises: \(errors)")
    check(hides.errors.count == 1, "a page can't hide its errors: \(hides)")
    let widths = ["wide", "old", "fixed", "cut"].map { seen[$0]!.width }
    check(widths == [520, 980, 1_024, 390], "widths: \(widths)")
    check(asks.opened && asks.errors.count == 1, "a page that asks gets an answer: \(asks)")
    check(!loop.opened && loop.errors.first?.contains("loop") == true, "a page in a loop: \(loop)")
    check(goes.opened && goes.width == 520, "a page that goes on to another: \(goes)")
    check(seen["away"]!.opened && ExternalOpener.opened.isEmpty, "a page that wants to leave: \(seen["away"]!) \(ExternalOpener.opened)")
    check(!(await visit("none.html")).opened, "no page")
    check(!(await visit(".hidden.html")).opened, "a hidden file")
    check(!(await visit("../outside/secret.txt")).opened, "a file outside")
}

@MainActor private func pages() async {
    let phone = "<meta name=viewport content='width=device-width'>"
    let place = Place("pages", [
        "index.html": "<!doctype html>\(phone)<title>Fine</title><link rel=stylesheet href=css/a.css><p>Hi", "css/a.css": "p{}", "bad.html": "<!doctype html>\(phone)<img src=no.png><script>oops()</script><body style='margin:0'><div style='width:500px;height:1px'>",
        "app/index.html": "<!doctype html><div id=root></div><script type=\"module\" src=\"/src/main.tsx\"></script>", "part.html": "<li>One</li>", "templates/base.html": "<!doctype html>{% block body %}{% endblock %}",
        "vue.html": "<!doctype html>\(phone)<p>{{ name }}", "node_modules/x/index.html": "<!doctype html>x",
    ])
    let check_ = checks()
    let all = await check_.plan(place.project, added("index.html", "bad.html", "css/a.css", "part.html"))
    check(all.map(\.id) == ["page-opens", "page-files", "page-errors", "page-phone"] && all.allSatisfy { $0.state == .running && !$0.onClick }, "plan for pages: \(all)")
    func run(_ id: String, _ c: [CodeChange]) async -> CodeCheck { await check_.run(id, place.project, c) }
    let fine = added("index.html")
    for id in all.map(\.id) { let one = await run(id, fine); check(one.state == .ok && one.note == nil && one.title == all.first { $0.id == id }?.title, "\(id) on a good page: \(one)") }
    let bad = added("bad.html")
    check(await run("page-opens", bad).state == .ok, "a page with mistakes still opens")
    let lost = await run("page-files", bad)
    check(lost.note == "This file did not load: no.png", "missing: \(lost)")
    let wrong = await run("page-errors", bad)
    check(wrong.state == .look && wrong.note?.contains("oops") == true && wrong.note?.contains("bad.html, line 1") == true, "errors: \(wrong)")
    check(await run("page-phone", bad).note == "The page is 500 points wide on a phone.", "phone")
    let both = await run("page-files", added("index.html", "bad.html"))
    check(both.note == "bad.html: This file did not load: no.png", "with several pages the name is there: \(both)")
    // Only a style changed: the page that uses it
    let style = await check_.plan(place.project, added("css/a.css"))
    check(style.count == 4, "a style alone: \(style)")
    check(await check_.plan(place.project, [CodeChange(path: "css/a.css", kind: .removed), CodeChange(path: "node_modules", kind: .added, folder: 9)] + added("part.html", "node_modules/x/index.html")).isEmpty, "nothing to check")
    for path in ["app/index.html", "templates/base.html"] {
        check(await check_.plan(place.project, added(path)).map(\.id) == ["page-opens"], "a source, not a page: \(path)")
        check(await run("page-opens", added(path)).state == .skipped, "not checked: \(path)")
    }
    check(await run("page-opens", added("vue.html")).state == .ok, "{{ }} alone is no source")
    let program = place.url.appendingPathComponent("out/Timer.app/Contents/MacOS")
    try! FileManager.default.createDirectory(at: program, withIntermediateDirectories: true)
    try! Data("<title>help</title>".utf8).write(to: place.url.appendingPathComponent("out/Timer.app/Contents/help.html"))
    let found = CodePages.find(in: place.url.path, never: [])
    check(found.pages == ["index.html", "bad.html", "part.html", "vue.html"] && found.apps == ["out/Timer.app"], "pages and apps: \(found)")
    try! FileManager.default.removeItem(at: place.url.appendingPathComponent("out"))

    // One visit for all four, and a new one for each "Check again"
    var count = 0
    let counted = checks(Fake(0)) { _, _ in count += 1; return CodePageProbe(opened: false) }
    for id in all.map(\.id) { let one = await counted.run(id, place.project, fine); check(one.state == (id == "page-opens" ? .look : .skipped), "not opened: \(one)") }
    check(count == 1, "\(count) visits for four checks")
    for id in all.map(\.id) { _ = await counted.run(id, place.project, fine) }
    check(count == 2, "\(count) visits after checking again")
    place.write("index.html", "<!doctype html>changed")
    _ = await counted.run("page-opens", place.project, fine)
    check(count == 3, "\(count) visits after a change")
}

@MainActor private func dataFiles() async {
    let place = Place("data", ["good.json": "{\"a\":[1,2]}", "one.json": "\"x\"", "bad.json": "{\n \"a\": 1,\n \"b\": }", "empty.json": "", "tsconfig.json": "{ // yes\n \"a\": 1, }", "package.json": "{ // no\n \"a\": 1 }"])
    place.link("out.json", to: "/etc/hosts")
    let c = checks(Fake(0))
    check(await c.run("json", place.project, added("good.json", "one.json", "tsconfig.json")).state == .ok, "good data")
    let bad = await c.run("json", place.project, added("good.json", "bad.json", "empty.json", "package.json", "out.json"))
    check(bad.state == .look && bad.note == "Not readable: bad.json, line 3; empty.json is empty; package.json, line 1.", "bad data: \(bad)")
    check(await c.plan(place.project, added("out.json", "gone.json")).isEmpty, "a link to elsewhere is not opened")
    check(await c.run("nonsense", place.project, []).state == .skipped, "an unknown check")
}

@MainActor private func python() async {
    let place = Place("py", ["good.py": "import os\nmatch 1:\n    case 1: open('ran.txt', 'w').write('x')\n", "bad.py": "def a():\n    return 1\nprint 'x'\n", "outside.py": "return 5\n",
                             "json.py": "open('ran.txt', 'w').write('x')\n", "bin/python3.30": "#!/bin/sh\ntouch ran.txt\n"])
    chmod(place.url.appendingPathComponent("bin/python3.30").path, 0o755)
    let c = checks()
    let good = await c.run("python", place.project, added("good.py", "json.py"))
    check(good.state == .ok, "good Python: \(good)")
    let bad = await c.run("python", place.project, added("good.py", "bad.py", "outside.py"))
    check(bad.state == .look && bad.note?.contains("bad.py, line 3: ") == true && bad.note?.contains("outside.py, line 1: ") == true && bad.note?.contains("good.py") == false, "bad Python: \(bad)")
    check(!FileManager.default.fileExists(atPath: place.url.appendingPathComponent("ran.txt").path), "nothing of the project ran")
    check(!FileManager.default.fileExists(atPath: place.url.appendingPathComponent("__pycache__").path), "nothing was written")
    let old = Fake(3)
    check(await checks(old).run("python", place.project, added("bad.py")).state == .skipped && !old.jobs.isEmpty, "an old Python: not checked")
    check(old.jobs.allSatisfy { $0.environment["CAPIZ_OMLX_KEY"] == nil && $0.arguments[0] == "-I" }, "without the key")
    let found = CodeChecks.pythons("\(place.url.path)/bin:bin:.:/usr/bin", outside: place.url.path).map(\.path)
    check(!found.contains { $0.contains("/py/") || $0.hasPrefix("/usr/bin/") || !$0.hasPrefix("/") }, "never a program of the project: \(found)")
}

@MainActor private func swift() async {
    let place = Place("sw", [
        "tool.swift": "print(\"hello\")\n", "bad.swift": "let a: Int = \"x\"\n", "needs.swift": "import NoSuchThing\nprint(1)\n",
        "App/App.swift": "@main struct A { static func main() { print(Main.text) } }\n", "App/Main.swift": "enum Main { static let text = \"x\" }\n",
        "Kit/Package.swift": "// swift-tools-version:6.0\n", "Kit/Sources/a.swift": "let a = 1\n",
    ])
    let c = checks()
    check(await c.plan(place.project, added("Kit/Sources/a.swift")).isEmpty, "a package says itself how it is built")
    check(await c.plan(place.project, added("tool.swift")).map(\.id) == ["swift"], "a loose file")
    if !CodeChecks.hasDeveloperTools { return print("  (no developer tools: Swift files not tried)") }
    let clean = Place("swift-clean")
    for path in ["tool.swift", "bad.swift", "App/App.swift", "App/Main.swift"] { clean.write(path, try! Data(contentsOf: place.url.appendingPathComponent(path))) }
    let seen = await together(["tool.swift", "App/Main.swift", "bad.swift"]) { await c.run("swift", clean.project, added($0)) }
    check(seen["tool.swift"]!.state == .ok, "a script beside other files: \(seen["tool.swift"]!)")
    check(seen["App/Main.swift"]!.state == .ok, "an app of two files beside others: \(seen["App/Main.swift"]!)")
    let bad = seen["bad.swift"]!
    check(bad.state == .look && bad.note?.hasPrefix("bad.swift, line 1: ") == true, "a wrong file: \(bad)")
    let needs = await c.run("swift", place.project, added("needs.swift"))
    check(CodeChecks.ways(["a/b/x.swift"], ["a/b/x.swift", "a/y.swift", "z.swift"]) == [[["a/b/x.swift", "a/y.swift", "z.swift"]], [["a/b/x.swift", "a/y.swift"]], [["a/b/x.swift"]]], "which files belong together")
    check(FileManager.default.fileExists(atPath: compilerCache.path + "/modules"), "the compiler keeps its files where it was told")
    check(needs.state == .skipped && needs.note?.contains("NoSuchThing") == true, "a missing library: \(needs)")
}

@MainActor private func programs() async {
    let good = Place("tests", ["tests/test_a.py": "import unittest\nclass A(unittest.TestCase):\n    def test_a(self): self.assertEqual(1, 1)\n", "app.py": "x = 1\n",
                               "package.json": "{\"scripts\":{\"test\":\"node t.js\"}}", "build.sh": "#!/bin/sh\necho \"key:$CAPIZ_OMLX_KEY ci:$CI in:$(basename \"$PWD\")\"\nprintf '\\033[31mred\\033[0m\\n1%%\\r100%%\\n'\nexit 3\n"])
    chmod(good.url.appendingPathComponent("build.sh").path, 0o755)
    let c = checks()
    let plan = await c.plan(good.project, added("app.py"))
    check(plan.map(\.id) == ["python", "tests-npm", "tests-python", "build-script"] && plan.dropFirst().allSatisfy { $0.onClick && $0.state == .skipped && $0.note == CodeChecks.onlyOnClick }, "plan: \(plan)")
    let build = await c.run("build-script", good.project, [])
    check(build.state == .look && build.onClick && build.note == "The build did not work.\nkey: ci:1 in:tests\nred\n100%", "a build that fails: \(build)")
    let tests = await c.run("tests-python", good.project, [])
    check(tests.state == .ok && tests.note?.contains("Ran 1 test") == true, "tests that pass: \(tests)")
    good.write("tests/test_a.py", "import unittest\nclass A(unittest.TestCase):\n    def test_a(self): self.assertEqual(1, 2)\n")
    let fails = await c.run("tests-python", good.project, [])
    check(fails.state == .look && fails.note?.hasPrefix("The tests did not pass.\n") == true && fails.note?.contains("AssertionError") == true, "tests that fail: \(fails)")
    good.write("tests/test_a.py", "x = 1\n")
    let none = await c.run("tests-python", good.project, [])
    check(none.state == .skipped && none.note?.hasPrefix("No tests were found.") == true, "no tests: \(none)")

    for id in ["tests-npm", "tests-python", "tests-swift", "build-swift", "build-script"] {
        let gone = await c.run(id, Place("empty-\(id)", ["a.txt": ""]).project, [])
        check(gone.state == .skipped && gone.onClick, "still only on a click when its file is gone: \(gone)")
    }

    // What is started, without starting it
    let fake = Fake(0)
    func asked(_ files: [String: String], _ id: String) async -> String {
        let place = Place("asked-\(UUID().uuidString)", files.merging(["bin/npm": "", "bin/yarn": "", "bin/swift": "", "bin/python3": ""]) { a, _ in a })
        for name in ["npm", "yarn", "swift", "python3"] { chmod(place.url.appendingPathComponent("bin/\(name)").path, 0o755) }
        fake.jobs = []
        let c = CodeChecks(runner: fake, never: [], cache: compilerCache, environment: { ["PATH": place.url.path + "/bin"] }, visit: { _, _ in CodePageProbe(opened: true) })
        let one = await c.run(id, place.project, [])
        return fake.jobs.first.map { ([$0.program.lastPathComponent] + $0.arguments).joined(separator: " ") + ($0.seconds == 120 && $0.folder.path == place.url.path ? "" : " ?") } ?? one.note ?? "-"
    }
    let script = "{\"scripts\":{\"test\":\"x\"}}"
    check(await asked(["package.json": script], "tests-npm") == "npm run test", "npm")
    check(await asked(["package.json": script, "yarn.lock": ""], "tests-npm") == "yarn run test", "yarn")
    check(await asked(["package.json": script, "pnpm-lock.yaml": ""], "tests-npm") == "“pnpm” was not found on this Mac.", "a program that is not there")
    check(await asked(["package.json": "{\"scripts\":{\"test\":\"x\"},\"devDependencies\":{\"a\":\"1\"}}"], "tests-npm") == "The packages of this project are not installed yet.", "nothing installed")
    check(await asked(["package.json": "{\"scripts\":{\"test\":\"echo \\\"Error: no test specified\\\" && exit 1\"}}"], "tests-npm") == "The project no longer has this.", "npm's empty test")
    check(await asked(["test_a.py": "", "tests/test_b.py": ""], "tests-python") == "python3 -m unittest", "tests at the top")
    check(await asked(["tests/__init__.py": "", "tests/test_b.py": ""], "tests-python") == "python3 -m unittest", "tests in a package")
    check(await asked(["tests/test_b.py": ""], "tests-python") == "python3 -m unittest discover -s tests", "tests in a folder")
    check(await asked(["tests/test_b.py": "import pytest\n"], "tests-python") == "python3 -m pytest -q", "pytest")
    check(await asked(["Package.swift": "", "Tests/a.swift": ""], "tests-swift") == "swift test", "a package with tests")
    check(await asked(["Package.swift": ""], "build-swift") == "swift build", "a package without")
    check(await asked(["build.sh": "echo"], "build-script") == "sh build.sh", "a script that can't be started itself")
    check(await checks(Fake(nil, "half", timedOut: true)).run("build-script", good.project, []).note == "Capiz stopped it after 2 minutes, so this is not checked.\nhalf", "too long")
    check(await checks(Fake(nil)).run("build-script", good.project, []).state == .skipped, "did not start")
    check(CodeChecks.tail(Data("a\u{1B}[1;32mb\u{1B}[0m\u{1B}]0;title\u{07}c\r\nd\u{08}\u{00}e".utf8)) == "abc\nde", "colours and other signs")
    check(CodeChecks.tail(Data([0x61, 0xFF, 0x62])) == "a\u{FFFD}b" && CodeChecks.tail(Data(repeating: 0x61, count: 100_000)).count == 2_000, "odd bytes, long output")
}
