import Foundation

// Crashes, random work, lists, texts, speed.

// MARK: - A crash in the middle

/// A project with every kind of change; the same each time.
func crashLab(_ dir: String) -> Lab {
    let lab = Lab(dir)
    guard !isThere(lab.path("a")) else { return lab }
    put(lab.path("a"), "a0\n"); put(lab.path("gone/g"), "g0\n"); put(lab.path("swap/in"), "in0\n"); put(lab.path("turn"), "t0\n"); put(lab.path("case.txt"), "c0\n"); mkdirs(lab.path("d"))
    symlink("a", lab.path("l")); put(lab.path("m/x"), "x"); chmod(lab.path("m"), 0o700)
    return lab
}
func crashWork(_ lab: Lab) {
    put(lab.path("a"), "a1\n"); put(lab.path("new"), "n1\n"); put(lab.path("fresh/deep/f"), "f1\n")
    sh("rm -rf gone; rm -rf swap; echo now-a-file > swap; rm turn; mkdir turn; echo t > turn/t; mv case.txt Case.txt; rm l; ln -s new l; chmod 755 m", in: lab.folder)
}

/// Run as a program of its own: goes back and dies without warning before change number `at`.
func crashChild(_ dir: String, to: Int, n: Int, at: Int, replace: Bool) -> Never {
    let lab = Lab(dir)
    lab.n = n
    var count = 0
    lab.restore.step = { count += 1; if count == at { kill(getpid(), SIGKILL) } }
    _ = lab.go(to, replace: replace)
    exit(count >= at ? 3 : 7)
}
/// true: it was killed; false: it came to its end.
func crash(_ lab: Lab, to: Int, at: Int, replace: Bool = false) -> Bool {
    let child = Process()
    child.executableURL = URL(fileURLWithPath: CommandLine.arguments[0])
    child.arguments = ["crash", lab.base, "\(to)", "\(lab.n)", "\(at)", replace ? "replace" : "keep"]
    try! child.run(); child.waitUntilExit()
    if child.terminationReason == .exit { same("the child came to its end", child.terminationStatus, 7) }
    return child.terminationReason != .exit
}

func crashes(_ dir: String) {
    var at = 0, ended = false
    while !ended && at < 200 {
        at += 1
        let lab = crashLab("\(dir)/\(at)"); lab.request { crashWork(lab) }
        let before = lab.picture
        if !crash(lab, to: 1, at: at) { ended = true; break }
        // In every third round the owner works on before Capiz starts again.
        let own = at % 3 == 0
        if own { put(lab.path("a"), "OWN\n"); put(lab.path("own"), "OWN\n") }
        lab.restart()
        if own {
            same("crash \(at): own work stays", [text(lab.path("a")), text(lab.path("own"))], ["OWN\n", "OWN\n"])
            lab.n = lab.points().first!.request
            check("crash \(at): it still counts as the owner's", lab.look(1).yours.contains("a")); same("crash \(at): and stays", lab.back(1).kept, ["a"])
            same("crash \(at): with its content", text(lab.path("a")), "OWN\n"); lab.back(lab.n)
            put(lab.path("a"), "a1\n"); unlink(lab.path("own"))
        }
        samePicture("crash \(at): everything as before", lab.picture, before)
        if !own { same("crash \(at): no trace of it", lab.points().map(\.request), [1]) }
        same("crash \(at): going back works now", lab.back(1, replace: own).kept, [])
        if at % 5 == 0 { let lab2 = crashLab("\(dir)/\(at)-fresh"); samePicture("crash \(at): the first state", lab.picture, lab2.picture) }
        check("crash \(at): no help files", sh("find . -name '.capiz-*'", in: lab.folder).isEmpty)
    }
    check("every single step was tried", ended && at > 15, "\(at)")
    print("  crashes: killed before each of \(at - 1) steps")

    // Killed while the copy is made, or while the request runs.
    let half = Lab(dir + "/half")
    put(half.path("a"), "a0\n"); put(half.path("b"), "b0\n"); half.request { put(half.path("a"), "a1\n") }
    sh("mkdir -p \"$1/2/before\"; echo x > \"$1/2/before/a\"; mkdir \"$1/../gone-0\"; echo x > \"$1/../gone-0/x\"", [half.store])
    half.restart(); same("half a copy does not count", half.points().map(\.request), [1])
    usleep(300_000); same("and is deleted", names(half.store).sorted() + names(half.store + "/..").sorted(), ["1", "p-1"])
    half.n = 1; same("it goes on", half.request { put(half.path("a"), "a2\n") }.short, "~a")

    let omp = half.data + "/code/sessions/p-1/\(sessionA)/omp"
    _ = wait { await half.restore.before(half.project, 3, sessionA, text: "3") }
    put(half.path("a"), "by the agent\n"); put(omp + "/s.jsonl", "{}\n"); usleep(2_300_000); put(half.path("b"), "by the owner, later\n")
    half.restart(); half.n = 3
    same("closed while it worked: the list is made at the next start", half.points().first?.files, 2)
    same("what came after omp's last sign counts as the owner's", half.look(3).short, "~a | b")
    half.back(3); same("a goes back, b stays", [text(half.path("a")), text(half.path("b"))], ["a2\n", "by the owner, later\n"])
    // Without any sign of omp nobody can tell.
    _ = wait { await half.restore.before(half.project, 5, sessionB, text: "5") }
    put(half.path("a"), "by whom?\n"); half.restart(); half.n = 5
    same("no sign of omp", half.look(5).short, " | a")
}

// MARK: - Random work

struct Random: RandomNumberGenerator {
    var state: UInt64
    mutating func next() -> UInt64 { state = state &* 6364136223846793005 &+ 1442695040888963407; let x = state ^ (state >> 33); return x &* 0xff51afd7ed558ccd ^ (x >> 29) }
}

/// Somebody works on the project: a few random changes. Returns the paths that were written.
func work(_ root: String, _ random: inout Random, who: String, outside: String, onlyFiles: Bool = false) -> Set<String> {
    let words = ["a", "b", "A", "e\u{301}", "\u{e9}", "sub", "Sub", "x.txt", "-n", "new line\n", "🙂"]
    func some() -> String { (0..<Int.random(in: 1...3, using: &random)).map { _ in words.randomElement(using: &random)! }.joined(separator: "/") }
    /// Below the project only, never through a link.
    func isSafe(_ path: String) -> Bool {
        var at = root
        for part in path.split(separator: "/").dropLast() {
            at += "/" + part
            var s = stat(); if lstat(at, &s) == 0 && s.st_mode & S_IFMT != S_IFDIR { return false }
        }
        return true
    }
    var out = Set<String>()
    for i in 0..<Int.random(in: 1...6, using: &random) {
        let path = some(), at = root + "/" + path
        guard isSafe(path) else { continue }
        var s = stat(); let exists = lstat(at, &s) == 0, isFolder = exists && s.st_mode & S_IFMT == S_IFDIR
        switch Int.random(in: 0..<(onlyFiles ? 4 : 11), using: &random) {
        case 0...3:
            if isFolder { continue }
            if exists { unlink(at) }
            put(at, "\(who) \(i) \(random.next())\n", mode: Bool.random(using: &random) ? 0o644 : 0o755); out.insert(path)
        case 4: if exists { sh("rm -rf -- \"$1\"", [at]); out.insert(path) }
        case 5: if !exists { mkdirs(at); out.insert(path) }
        case 6: if exists { sh("rm -rf -- \"$1\"", [at]) } else { mkdirs((at as NSString).deletingLastPathComponent) }
            symlink(Bool.random(using: &random) ? outside : "a/b", at); out.insert(path)
        case 7, 8:
            let to = some()
            if exists && isSafe(to) && !isThere(root + "/" + to) { mkdirs(((root + "/" + to) as NSString).deletingLastPathComponent); rename(at, root + "/" + to) }
        case 9: if exists && !isFolder && s.st_mode & S_IFMT == S_IFREG { utimes(at, nil) }
        default: if isFolder { chmod(at, Bool.random(using: &random) ? 0o755 : 0o700) }
        }
    }
    return out
}

func randomWork(_ dir: String, rounds: Int, seed: UInt64) {
    let outside = dir + "/outside"; put(outside + "/a", "outside"); put(outside + "/b/a", "outside"); put(outside + "/sub/x.txt", "outside")
    let away = picture(outside)
    var crashed = 0, refused = 0
    for round in 0..<rounds {
        var random = Random(state: seed &+ UInt64(round) &* 7919), lab = Lab("\(dir)/\(round)")
        for _ in 0..<4 { _ = work(lab.folder, &random, who: "start", outside: outside) }
        // Only requests: every state has to come back exactly, forwards and backwards.
        var states: [Int: [String: String]] = [:]
        for _ in 0..<Int.random(in: 1...4, using: &random) {
            states[lab.n + 1] = lab.picture
            lab.request { for _ in 0..<2 { _ = work(lab.folder, &random, who: "agent", outside: outside) } }
        }
        for _ in 0..<4 {
            let to = states.keys.sorted().randomElement(using: &random)!, now = lab.picture
            let done = lab.back(to)
            samePicture("round \(round): back to \(to)", lab.picture, states[to]!); same("round \(round): nothing kept", done.kept, [])
            states[lab.n] = now
        }
        // Now the owner works in between. His files stay, and with "undo" really everything comes back.
        lab = Lab("\(dir)/\(round)-own")
        for _ in 0..<4 { _ = work(lab.folder, &random, who: "start", outside: outside) }
        lab.request { _ = work(lab.folder, &random, who: "agent", outside: outside) }
        let isWild = Bool.random(using: &random)            // the owner also moves, links and locks things
        var written = Set<String>()
        for _ in 0..<Int.random(in: 1...3, using: &random) {
            _ = work(lab.folder, &random, who: "owner", outside: outside, onlyFiles: !isWild)
            lab.request { _ = work(lab.folder, &random, who: "agent", outside: outside) }
        }
        written = work(lab.folder, &random, who: "owner", outside: outside, onlyFiles: !isWild)
        let latest = lab.picture
        // What the owner has written, wherever it is now: the agent may have moved it.
        func own(_ picture: [String: String]) -> Set<String> {
            Set(picture.keys.compactMap { try? String(contentsOfFile: lab.folder + unescape($0), encoding: .utf8) }.filter { $0.hasPrefix("owner") })
        }
        let now = lab.picture, mine = own(now)
        switch lab.go(1) {
        case .failure(let e):
            same("round \(round): all or nothing", e.code, .back_failed); samePicture("round \(round): nothing", lab.picture, now); refused += 1
        case .success(let done):
            let lost = mine.subtracting(own(lab.picture))
            check("round \(round): the owner's work is still there", lost.isEmpty, "\(lost)")
            for path in written where !isWild {
                let key = "/" + path.split(separator: "/").map { $0.utf8.map { $0 < 0x80 && $0 > 0x20 ? String(UnicodeScalar($0)) : String(format: "%%%02X", $0) }.joined() }.joined(separator: "/")
                same("round \(round): his last work is at its place: \(key)", lab.picture[key], latest[key])
            }
            same("round \(round): undo keeps nothing", lab.back(done.undo).kept, []); samePicture("round \(round): undo after the owner's work", lab.picture, now)
        }
        for replace in [false, true] where crash(lab, to: 1, at: Int.random(in: 1...12, using: &random), replace: replace) {
            lab.restart(); samePicture("round \(round): after a crash everything is as before", lab.picture, now)
            check("round \(round): no help files", !lab.picture.keys.contains { $0.contains(".capiz-") }); crashed += 1
        }
        lab.n = max(lab.n, lab.points().first!.request)
        if lab.picture != now { continue }                  // the child had come to its end
        let all = lab.back(1, replace: true); lab.back(all.undo); samePicture("round \(round): undo of replacing", lab.picture, now)
    }
    samePicture("nothing outside was ever touched", picture(outside), away)
    print("  \(rounds) rounds, \(crashed) crashes, \(refused) times all or nothing")
}
func unescape(_ key: String) -> String {
    var bytes: [UInt8] = [], rest = Array(key.utf8)[...]
    while let b = rest.popFirst() {
        if b == UInt8(ascii: "%"), rest.count >= 2, let v = UInt8(String(decoding: rest.prefix(2), as: UTF8.self), radix: 16) { bytes.append(v); rest = rest.dropFirst(2) } else { bytes.append(b) }
    }
    return String(decoding: bytes, as: UTF8.self)
}

// MARK: - Lists and texts

func lists(_ dir: String) {
    let lab = Lab(dir)
    put(lab.path("package.json"), "{}\n"); put(lab.path("dist/a.js"), "1\n"); mkdirs(lab.path("node_modules/old")); for i in 0..<30 { put(lab.path("node_modules/old/\(i).js"), "\(i)") }
    let changes = lab.request {
        put(lab.path("package.json"), "{\"a\":1}\n"); put(lab.path("dist/a.js"), "2\n")
        for i in 0..<30 { put(lab.path("app/.venv/lib/\(i).py"), "x"); put(lab.path("node_modules/old/\(i).js"), "new") }
        for i in 0..<25 { put(lab.path("src/build/\(i).o"), "x") }
    }
    same("generated folders are one line", changes.short, "+app/.venv/30 ~dist/a.js ~node_modules/30 ~package.json +src/build/25")
    // One way to count, in the card, in the panel and in the history: a new folder is the files in it.
    same("files counted", [changes.files, lab.points().first?.files, lab.look(1).files], [87, 87, 87])
    same("folded in look too", lab.look(1).short, "+app/.venv/30 ~dist/a.js ~node_modules/30 ~package.json +src/build/25 | ")
    for i in 0..<30 { put(lab.path("node_modules/old/\(i).js"), "mine") }
    same("the owner's too", lab.look(1).yours, ["node_modules"]); same("and in the answer", lab.back(1).kept, ["node_modules"])
    lab.request { for i in 0..<600 { put(lab.path("many/f\(i)"), "x") }; put(lab.path("one"), "x") }
    same("very many files", lab.points().first?.files, 601)
    let many = wait { await lab.restore.changes(lab.project, lab.n) }
    same("are one line for each folder", many.short, "+many/600 +one"); same("and count all the same", many.files, 601)
    let none = lab.request { mkdirs(lab.path("empty/inner")) }
    same("an empty folder is a line, but no file", [none.files, none.changes.count, lab.points().first?.files, lab.look(lab.n).files], [0, 1, 0, 0])
    lab.request { for i in 0..<510 { put(lab.path("g\(i)"), "x") } }
    let more = wait { await lab.restore.changes(lab.project, lab.n) }
    check("a list that is too long says so", more.changes.count == 500 && more.more && more.files == 510, "\(more.files)")

    // Texts.
    let two = Lab(dir + "/two"), odd = "-L name\n+++ fake"
    put(two.path("a.txt"), (1...10).map { "line \($0)\n" }.joined()); put(two.path("latin.txt"), Data("gr\u{fc}n\n".unicodeScalars.map { UInt8($0.value) })); put(two.path("pic"), Data([1, 0, 2]))
    put(two.path("big.txt"), String(repeating: "abc\n", count: 5_000)); put(two.path("run"), "same\n"); put(two.path(odd), "1\n"); put(two.path("secret"), "SECRET\n"); put(two.path("quiet"), "q\n")
    let list = two.request {
        put(two.path("a.txt"), (1...10).map { $0 == 5 ? "five\n" : "line \($0)\n" }.joined()); put(two.path("latin.txt"), Data("gr\u{fc}ner\n".unicodeScalars.map { UInt8($0.value) }))
        put(two.path("pic"), Data([1, 0, 3])); put(two.path("big.txt"), String(repeating: "abd\n", count: 5_000)); chmod(two.path("run"), 0o755); put(two.path(odd), "2\n"); put(two.path("n.sql"), "-- a\n++ b\n")
    }
    same("diff", two.diff(1, "a.txt").text, "--- a.txt\n+++ a.txt\n@@ -2,7 +2,7 @@\n line 2\n line 3\n line 4\n-line 5\n+five\n line 6\n line 7\n line 8\n")
    check("not UTF-8", two.diff(1, "latin.txt").text.hasSuffix("-gr\u{fffd}n\n+gr\u{fffd}ner\n"), two.diff(1, "latin.txt").text)
    same("a picture is only named", two.diff(1, "pic"), CodeDiff(text: "", cut: false, binary: true)); check("also in the list", list.changes.first { $0.path == "pic" }?.binary == true)
    let big = two.diff(1, "big.txt"); check("a long diff is cut", big.cut && big.text.split(separator: "\n").count == 2_000)
    same("no count for a cut one", list.changes.first { $0.path == "big.txt" }?.add, nil)
    same("only the permissions", two.diff(1, "run").text, "-permissions 644\n+permissions 755\n")
    check("an odd name is only a name", two.diff(1, odd).text.hasPrefix("--- -L name?+++ fake\n+++ -L name?+++ fake\n@@"), two.diff(1, odd).text)
    let sql = list.changes.first { $0.path == "n.sql" }; same("lines that look like a header are counted", [sql?.add, sql?.del], [2, nil])
    for path in ["secret", "../data/code/restore.noindex", "nothing", "../../outside", "/etc/passwd", ""] { same("only what is in the list: \(path)", two.diff(1, path), CodeDiff(text: "", cut: false, binary: false)) }

    // The agent deletes git's data: it is said, and it comes back. What it made itself is never removed.
    let git = Lab(dir + "/git")
    put(git.path(".git/HEAD"), "ref"); put(git.path("a"), "a0"); put(git.path("lib/.git"), "gitdir: x")
    let gone = git.request { sh("rm -rf .git lib/.git; mkdir -p sub/.git; echo x > sub/.git/HEAD; echo y > sub/f", in: git.folder); put(git.path("a"), "a1") }
    same("deleted git data is in the list", gone.short, "-.git ~a -lib/.git +sub/f")
    same("and comes back", git.look(1).short, "-.git ~a -lib/.git +sub/f | ")
    let returned = git.back(1)
    same("nothing else stays", returned.kept, ["sub"]); same("git's data", [".git/HEAD", "lib/.git"].map { text(git.path($0)) }, ["ref", "gitdir: x"])
    same("new git data is never removed", text(git.path("sub/.git/HEAD")), "x\n"); same("the rest goes back", text(git.path("a")), "a0")
    same("undo does not take it away", git.back(returned.undo).kept, []); same("still there", text(git.path(".git/HEAD")), "ref"); same("the rest", text(git.path("a")), "a1")
}

/// git's data is not compared, but Capiz notices when something from before is gone for good. Written by hand, as git does it.
func gitData(_ dir: String) {
    let a = String(repeating: "a", count: 40), b = String(repeating: "b", count: 40), c = String(repeating: "c", count: 40), zero = String(repeating: "0", count: 40)
    func project(_ name: String) -> Lab {
        let lab = Lab(dir + "/" + name)
        put(lab.path(".git/HEAD"), "ref: refs/heads/main\n"); put(lab.path(".git/refs/heads/main"), a + "\n"); put(lab.path(".git/objects/aa/a"), "object")
        put(lab.path(".git/packed-refs"), "# pack-refs\n\(b) refs/heads/old\n\(c) refs/remotes/origin/main\n")
        put(lab.path(".git/logs/HEAD"), "\(zero) \(a) Me <m> 1 +0000\tcommit: one\n"); put(lab.path("f"), "0")
        return lab
    }
    let fine = project("fine")
    same("a commit", fine.request { put(fine.path(".git/refs/heads/main"), c); put(fine.path(".git/logs/HEAD"), "\(zero) \(a) x\n\(a) \(c) x\n"); put(fine.path("f"), "1") }.short, "~f")
    same("other places for the same names", fine.request { put(fine.path(".git/packed-refs"), "\(b) refs/heads/old\n\(c) refs/heads/main\n"); unlink(fine.path(".git/refs/heads/main")) }.short, "")
    for (name, act) in [("new", "rm -rf .git; mkdir -p .git/refs/heads; echo 'ref: refs/heads/main' > .git/HEAD"), ("cleaned", ": > .git/logs/HEAD; echo \(c) > .git/refs/heads/main"),
                        ("branch", "echo '# pack-refs' > .git/packed-refs")] {
        let lab = project(name)
        same("\(name): it is said", lab.request { sh(act, in: lab.folder); put(lab.path("f"), "1") }.short, "~.git ~f")
        let now = names(lab.path(".git"))
        same("\(name): it stays as it is", lab.back(1).kept, []); same("\(name): all of it", [text(lab.path("f"))] + names(lab.path(".git")), ["0"] + now)
        for i in 1...25 { lab.request { put(lab.path("f"), "\(i)") } }
        check("\(name): the copy with the old data outlives the others", lab.points().last?.request == 1 && lab.points().count == 20)
        same("\(name): and has it", text(lab.store + "/1/before/.git/refs/heads/main"), a + "\n")
        same("\(name): it can be shown", wait { await lab.restore.saved(lab.project, 1) }?.path, lab.store + "/1/before")
        same("\(name): but not one that is gone", wait { await lab.restore.saved(lab.project, 2) }, nil)
    }
    let shut = project("shut"); put(shut.path(".git/secret"), "x"); chmod(shut.path(".git/secret"), 0)
    let info = wait { await shut.restore.before(shut.project, 1, sessionA, text: "x") }
    same("git's data that can't be copied is named", info.notCovered, [".git"])
    shut.n = 1; sh("chmod 600 .git/secret; rm -rf .git", in: shut.folder); _ = wait { await shut.restore.after(shut.project, 1, free: []) }
    same("then it can't come back, and that is said too", shut.back(1).kept, [])
}

func points(_ dir: String) {
    let lab = Lab(dir)
    put(lab.path("a"), "0"); put(lab.path("ro/x"), "x", mode: 0o444); chflags(lab.path("ro/x"), UInt32(UF_IMMUTABLE)); chmod(lab.path("ro"), 0o555)
    for i in 1...24 { lab.request { put(lab.path("a"), "\(i)") } }
    same("only the last 20 stay", lab.points().map(\.request), Array((5...24).reversed()))
    lab.back(5); same("back to the oldest, which a new point would push out", text(lab.path("a")), "4")
    same("still 20", lab.points().count, 20)
    lab.back(25); same("and undo", text(lab.path("a")), "24")
    for _ in 0..<50 where names(lab.data + "/code/restore.noindex") != ["p-1"] { usleep(100_000) }
    same("old copies are really deleted, locked ones too", names(lab.data + "/code/restore.noindex"), ["p-1"])
    same("private", sh("stat -f %Lp \"$1/code/restore.noindex\" \"$1/code/restore.noindex/p-1\" \"$1/code/restore.noindex/p-1/26\" \"$1/code/restore.noindex/p-1/26/info.json\"", [lab.data]), "700\n700\n700\n600\n")
    check("left out of backups", sh("xattr \"$1/code/restore.noindex\"", [lab.data]).contains("com_apple_backup_excludeItem"))

    // Requests in which nothing was changed do not push out the others.
    let talk = Lab(dir + "/talk")
    talk.request { put(talk.path("a"), "1") }
    talk.back(1); talk.request { put(talk.path("b"), "1") }
    for _ in 1...40 { talk.request {} }
    same("the ones with changes stay", talk.points().map(\.request).suffix(3), [3, 2, 1]); same("not more than 20", talk.points().count, 20)
    talk.back(2); same("also the way back from \"Go back\"", names(talk.folder), ["a"])

    // omp works on after the end.
    let two = Lab(dir + "/two"); put(two.path("a"), "0")
    two.request { put(two.path("a"), "1") }
    put(two.path("late"), "from a background job"); chmod(two.path("late"), 0o600)
    same("the list is made again", wait { await two.restore.after(two.project, 1, free: []) }.short, "~a +late")
    two.back(1); same("all of it goes back", names(two.folder), ["a"])
    // An old request is not compared with today's files.
    two.request { put(two.path("b"), "b") }
    same("later calls change nothing", wait { await two.restore.after(two.project, 1, free: []) }.short, "~a +late")
    // A new request although the last one was never finished.
    let n = two.n + 1; _ = wait { await two.restore.before(two.project, n, sessionA, text: "x") }; put(two.path("c"), "c")
    if case .failure(let e) = two.go(3) { same("not while a request runs", e.code, .not_now) } else { check("not while a request runs", false) }
    two.n = n; two.request { put(two.path("d"), "d") }
    same("the list was made before the next one began", wait { await two.restore.changes(two.project, n) }.short, "+c")
    two.back(3); same("all go back", names(two.folder), ["a"])
    if case .failure(let e) = two.tryLook(77) { same("no such copy: an error, not an empty plan", e.code, .not_now) } else { check("no such copy", false) }
    // The folder disappears.
    rename(two.folder, two.folder + "-moved")
    if case .failure(let e) = two.go(3) { same("folder gone", e.code, .folder_gone) } else { check("folder gone", false) }
    same("a copy can't be made", wait { await two.restore.before(two.project, 90, sessionA, text: "x") }.error, .copy_failed)
    if case .failure(let e) = two.tryLook(3) { same("look says why", e.code, .folder_gone) } else { check("look says why", false) }
    two.restart(); rename(two.folder + "-moved", two.folder)
    check("the points are still there", two.points().count > 3)
    wait { await two.restore.removeAll(project: "p-1") }; same("all removed", two.points().count, 0); same("the project is not", names(two.folder), ["a"])
    wait { await two.restore.removeAll(project: "../../..") }; check("an id is never a path", isThere(two.data) && isThere(two.folder))
}

func speed(_ dir: String, _ count: Int) {
    let lab = Lab(dir)
    print("  \(count) files:", terminator: "")
    let blob = Data(repeating: 65, count: 700)
    for folder in 0..<(count / 30) { mkdirs(lab.path("m/d\(folder / 40)/e\(folder)")); for i in 0..<30 { put(lab.path("m/d\(folder / 40)/e\(folder)/f\(i).js"), blob) } }
    func time<T>(_ name: String, _ body: () -> T) -> T { let t = Date(); let out = body(); print(String(format: " %@ %.2f s,", name, Date().timeIntervalSince(t)), terminator: ""); return out }
    let info = time("copy") { wait { await lab.restore.before(lab.project, 1, sessionA, text: "x") } }; same("copied", info.error, nil); lab.n = 1
    for i in 0..<20 { put(lab.path("m/d0/e\(i)/f1.js"), "changed \(i)") }; put(lab.path("new"), "x")
    same("changed", time("list of 21") { wait { await lab.restore.after(lab.project, 1, free: []) } }.changes.count, 21)
    let before = lab.picture
    same("kept", time("back") { lab.back(1) }.kept, []); lab.back(2); samePicture("undo", lab.picture, before)
    // One file that can't be read, deep inside: the slow way.
    chmod(lab.path("m/d1/e41/f3.js"), 0)
    lab.n += 1; let n = lab.n
    let slow = time("copy with one shut file") { wait { await lab.restore.before(lab.project, n, sessionA, text: "x") } }
    same("only this one is missing", slow.notCovered, ["m/d1/e41/f3.js"])
    // The whole folder is replaced, as by installing packages again.
    sh("umask 022; mv m old; cp -R old m 2>/dev/null; rm -rf old", in: lab.folder); put(lab.path("m/d0/e0/f0.js"), "x")
    let again = time("list after a new installation") { wait { await lab.restore.after(lab.project, n, free: []) } }
    same("same content is no change", again.short, "~m/d0/e0/f0.js")
    lab.request { sh("mv m n", in: lab.folder) }
    let moved = lab.picture, last = lab.n
    same("everything moved, back", time("back with all files") { lab.back(last) }.kept, ["m/d1/e41"].filter { _ in false })
    check("moved back", isThere(lab.path("m/d0/e0/f0.js")) && !isThere(lab.path("n/d0/e0/f0.js")))
    lab.back(lab.n); check("undo", differs(lab.picture, moved).isEmpty, differs(lab.picture, moved))
    print("")
}
