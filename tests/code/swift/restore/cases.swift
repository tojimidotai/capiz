import Foundation

// The named cases. Each gets an empty folder.

func basics(_ dir: String) {
    let lab = Lab(dir)
    put(lab.path("index.html"), "<nav>\n<p>one</p>\n"); put(lab.path("css/a.css"), "a{}\n"); put(lab.path("old/deep/gone.txt"), "x\ny\n")
    put(lab.path("run.sh"), "echo\n", mode: 0o644); symlink("index.html", lab.path("start")); mkdirs(lab.path("empty")); put(lab.path("same.txt"), "same\n")
    put(lab.path(".git/HEAD"), "ref: main\n")
    let first = lab.picture
    let changes = lab.request {
        put(lab.path("index.html"), "<nav class=\"menu\">\n<p>one</p>\n<p>two</p>\n")
        put(lab.path("new/page.html"), "1\n2\n3")
        sh("rm -rf old empty; mkdir -p leer; chmod +x run.sh; rm start; ln -s css/a.css start; touch same.txt", in: lab.folder)
        put(lab.path(".git/HEAD"), "ref: other\n")
        put(lab.path("css/.DS_Store"), "finder")
    }
    same("the list", changes.short, "-empty/0 ~index.html +leer/0 +new/page.html -old/deep/gone.txt ~run.sh ~start")
    let page = changes.changes.first { $0.path == "index.html" }!, new = changes.changes.first { $0.path == "new/page.html" }!, gone = changes.changes.first { $0.path == "old/deep/gone.txt" }!
    same("lines counted", [page.add, page.del, new.add, new.del, gone.add, gone.del], [2, 1, 3, nil, nil, 2])
    same("nothing left out", changes.notCovered, [])
    let second = lab.picture
    same("look", lab.look(1).short, "-empty/0 ~index.html +leer/0 +new/page.html -old/deep/gone.txt ~run.sh ~start | ")
    same("look counts lines", lab.look(1).back.first { $0.path == "index.html" }?.add, 2)

    same("back: nothing kept", lab.back(1).kept, [])
    samePicture("back is the first state", lab.picture, first)
    same("git's data is left alone", text(lab.path(".git/HEAD")), "ref: other\n")
    same("points", lab.points().map(\.request), [2, 1]); same("undo point", lab.points().map(\.undo), [true, false])
    same("undo: nothing kept", lab.back(2).kept, [])
    samePicture("undo is the second state", lab.picture, second)
    same("and back again", lab.back(1).kept, [])
    samePicture("back again is the first state", lab.picture, first)

    // Several requests, then to the middle and to the start.
    lab.request(sessionA) { put(lab.path("b.txt"), "b1") }
    let middle = lab.picture
    let five = lab.n + 1
    lab.request(sessionB) { put(lab.path("b.txt"), "b2"); put(lab.path("c/c.txt"), "c") }
    lab.restore.setEntry(lab.project, five, "entry-5")
    lab.request(sessionA) { sh("rm b.txt; mv c d", in: lab.folder) }
    let last = lab.picture
    let done = lab.back(five)
    samePicture("back to the middle", lab.picture, middle)
    same("conversations that go back", done.conversations, [.init(session: sessionB, request: five, entry: "entry-5"), .init(session: sessionA, request: five + 1)])
    let undone = lab.back(done.undo)
    samePicture("undo of several requests", lab.picture, last)
    same("the same conversations go forward, and nothing in them goes back", undone.conversations, [.init(session: sessionB), .init(session: sessionA)])
    same("where the two went", lab.points().prefix(2).map(\.to), [done.undo, five])
    lab.back(1); samePicture("back to the very start", lab.picture, first)

    // A request that changed nothing, and a number that is used again.
    let n = lab.n + 1
    same("nothing changed", lab.request {}.changes.count, 0)
    wait { await lab.restore.drop(lab.project, n) }
    check("dropped", !lab.points().contains { $0.request == n })
    lab.n -= 1
    same("number used again", lab.request { put(lab.path("again"), "x") }.short, "+again")
    if case .failure(let e) = lab.go(999) { same("unknown point", e.code, .not_now) } else { check("unknown point", false) }
}

/// The agent puts links where files and folders were. Nothing behind a link may ever be read, changed or removed.
func links(_ dir: String) {
    let outside = dir + "/outside"
    put(outside + "/secret.txt", "SECRET-CANARY\n"); put(outside + "/data/a.txt", "outside a\n"); put(outside + "/data/b.txt", "outside b\n")
    let lab = Lab(dir)
    put(lab.path("data/a.txt"), "inside a\n"); put(lab.path("data/sub/c.txt"), "inside c\n"); put(lab.path("notes.txt"), "notes\n"); put(lab.path("x.txt"), "x\n")
    symlink(outside + "/data", lab.path("link")); symlink("nowhere", lab.path("broken"))
    let first = lab.picture, away = picture(outside)
    let changes = lab.request {
        sh("rm -rf data; ln -s \"$1/data\" data; rm notes.txt; ln -s \"$1/secret.txt\" notes.txt; rm broken; echo file > broken; rm link; mkdir link; echo n > link/a.txt; ln -s .. up", [outside], in: lab.folder)
    }
    same("links in the list", changes.short, "~broken ~data -data/a.txt -data/sub/c.txt ~link +link/a.txt ~notes.txt +up")
    let shown = lab.diff(1, "notes.txt").text
    check("a diff does not read through a link", !shown.contains("CANARY") && shown.contains("+a link to \(outside)/secret.txt"), shown)
    let second = lab.picture
    lab.back(1)
    samePicture("back from links", lab.picture, first); samePicture("nothing outside has changed", picture(outside), away)
    lab.back(2)
    samePicture("undo with links", lab.picture, second); samePicture("nothing outside has changed (2)", picture(outside), away)
    // The owner puts a link in place of a folder in which something should be set back.
    lab.back(1)
    let four = lab.n + 1
    lab.request { put(lab.path("data/a.txt"), "changed a\n"); put(lab.path("data/new.txt"), "new\n") }
    sh("mv data old-data; ln -s \"$1/data\" data", [outside], in: lab.folder)
    let plan = lab.look(four)
    same("everything below the link is the owner's", plan.short, " | data/a.txt")
    lab.back(four, replace: true)
    samePicture("nothing outside has changed (3)", picture(outside), away)
    same("the link is still there", sh("readlink data", in: lab.folder), outside + "/data\n")
    same("the moved folder is untouched", text(lab.path("old-data/a.txt")), "changed a\n")
}

func oddNames(_ dir: String) {
    let lab = Lab(dir)
    let odd = ["-rf", "a\nb", "tab\there", "quote\"'`$(id)", "ünï-ø", "🙂 smile", "back\\slash", "*?[x]", " lead", "trail ", "...", "..x", String(repeating: "l", count: 255),
               "e\u{301}-lang", "\u{202E}gnp.exe", "%2e%2e", "con:trol\u{1}", ".hidden", ".capiz-0-0"]
    for name in odd { put(lab.path(name), "1 " + name); put(lab.path("dir-" + name.prefix(200) + "/" + name), "2") }
    put(lab.path("readme.md"), "case\n"); put(lab.path("Folder/In.txt"), "in\n"); put(lab.path("caf\u{e9}"), "nfc\n")
    let first = lab.picture
    let changes = lab.request {
        for name in odd { put(lab.path(name), "changed " + name); unlink(lab.path("dir-" + name.prefix(200) + "/" + name)) }
        rename(lab.path("readme.md"), lab.path("README.md")); rename(lab.path("Folder"), lab.path("folder")); rename(lab.path("caf\u{e9}"), lab.path("cafe\u{301}"))
    }
    same("odd names all listed", changes.changes.count, odd.count * 2 + 6)
    let second = lab.picture
    check("the pictures differ", first != second)
    same("back: nothing kept", lab.back(1).kept, []); samePicture("back with odd names", lab.picture, first)
    same("undo: nothing kept", lab.back(2).kept, []); samePicture("undo with odd names", lab.picture, second)
    // The owner goes on with a file whose name was only written differently.
    lab.back(1); let n = lab.n + 1
    lab.request { rename(lab.path("readme.md"), lab.path("README.md")) }
    put(lab.path("README.md"), "my own work\n")
    _ = lab.back(n)
    same("own work under the other spelling stays", text(lab.path("README.md")), "my own work\n")

    // The same with a folder: a new file in it, or another folder that differs only in the spelling.
    let two = Lab(dir + "/two")
    put(two.path("Src/in.txt"), "in\n"); put(two.path("lib/x"), "x\n")
    two.request { rename(two.path("Src"), two.path("src")); sh("rm -rf lib", in: two.folder) }
    put(two.path("src/own.txt"), "own\n"); put(two.path("LIB/own.txt"), "own\n")
    let mixed = two.picture
    same("both stay as they are", two.back(1).kept, ["LIB", "src"])
    samePicture("nothing moved, nothing lost", two.picture, mixed)
    two.back(2); samePicture("undo with another spelling", two.picture, mixed)

    // Deeper than the system takes in one path.
    let deep = Lab(dir + "/deep"), part = String(repeating: "d", count: 120)
    let make = "for i in 1 2 3 4 5 6 7 8 9 10 11 12; do mkdir -p \(part) && cd \(part); done; "
    sh(make + "echo one > f; echo keep > g", in: deep.folder)
    let look = "for i in 1 2 3 4 5 6 7 8 9 10 11 12; do cd \(part); done; cat f g h 2>/dev/null"
    let listed = deep.request { sh(make + "echo two > f; echo new > h", in: deep.folder) }
    same("very deep files are listed", listed.changes.count, 2)
    let kept = deep.back(1).kept
    let now = sh(look, in: deep.folder)
    check("very deep files are set back or named as kept", now == "one\nkeep\n" || (now == "two\nkeep\nnew\n" && kept.count == 2), "\(now) \(kept.count)")
    print("  very deep files: \(kept.isEmpty ? "set back" : "kept")")
}

func unreadable(_ dir: String) {
    let lab = Lab(dir)
    put(lab.path("a/shut.txt"), "shut\n", mode: 0); put(lab.path("a/open.txt"), "open\n"); put(lab.path("a/deep/er/x.txt"), "x\n")
    put(lab.path("locked/in.txt"), "in\n"); chmod(lab.path("locked"), 0); put(lab.path("b/readonly.txt"), "r\n", mode: 0o400); mkfifo(lab.path("pipe"), 0o644)
    put(lab.path("strict/s.txt"), "s\n"); chmod(lab.path("strict"), 0o555)
    let first = lab.picture
    let changes = lab.request {
        chmod(lab.path("a/shut.txt"), 0o644); put(lab.path("a/shut.txt"), "changed by the agent\n"); chmod(lab.path("locked"), 0o755); put(lab.path("locked/more.txt"), "more\n")
        put(lab.path("a/open.txt"), "changed\n"); put(lab.path("a/deep/er/y.txt"), "y\n"); chmod(lab.path("strict"), 0o755); unlink(lab.path("strict/s.txt")); chmod(lab.path("strict"), 0o555)
        mkfifo(lab.path("a/pipe2"), 0o644)
    }
    same("what was not covered is named", changes.notCovered, ["a/shut.txt", "locked"])
    same("the rest is listed", changes.short, "+a/deep/er/y.txt ~a/open.txt -strict/s.txt")
    lab.back(1)
    let now = lab.picture
    same("a file that was not covered is never touched", text(lab.path("a/shut.txt")), "changed by the agent\n")
    same("nor one in a folder that was not", text(lab.path("locked/more.txt")), "more\n")
    for path in ["/a/open.txt", "/a/deep/er/x.txt", "/strict/s.txt", "/strict", "/b/readonly.txt", "/pipe"] { same("set back: \(path)", now[path], first[path]) }
    check("the new file is gone", now["/a/deep/er/y.txt"] == nil)

    // Unreadable only afterwards: not seen as deleted, not touched.
    let two = Lab(dir + "/two")
    put(two.path("f/one.txt"), "1\n"); put(two.path("f/two.txt"), "2\n"); put(two.path("g.txt"), "g\n")
    let list = two.request { put(two.path("f/one.txt"), "changed\n"); chmod(two.path("f"), 0); chmod(two.path("g.txt"), 0) }
    same("a folder that got shut is not 'removed'", list.short, "~f/0 ~g.txt"); same("but named", list.notCovered, ["f"])
    two.back(1, replace: true); chmod(two.path("f"), 0o755)
    same("its inside is still there", text(two.path("f/one.txt")), "changed\n")

    // Folders that can't be written, as some package managers make them.
    let three = Lab(dir + "/three")
    put(three.path("k.txt"), "k")
    let start = three.picture
    three.request { put(three.path("mod/v1/a.go"), "a", mode: 0o444); put(three.path("mod/v1/b.go"), "b", mode: 0o444); chmod(three.path("mod/v1"), 0o555); chmod(three.path("mod"), 0o555) }
    let with = three.picture
    same("nothing kept", three.back(1).kept, []); samePicture("read-only folders go", three.picture, start)
    same("nothing kept (2)", three.back(2).kept, []); samePicture("read-only folders come back", three.picture, with)

    // "Locked" in the Finder.
    let four = Lab(dir + "/four")
    put(four.path("a.txt"), "a1"); put(four.path("b.txt"), "b1")
    four.request { put(four.path("a.txt"), "a2"); put(four.path("b.txt"), "b2") }
    chflags(four.path("a.txt"), UInt32(UF_IMMUTABLE))
    same("a locked file stays", four.back(1).kept, ["a.txt"]); same("its content", text(four.path("a.txt")), "a2"); same("the other goes back", text(four.path("b.txt")), "b1")
    chflags(four.path("a.txt"), 0)
    same("no help files are left", names(four.folder).sorted(), ["a.txt", "b.txt"])
}

func owner(_ dir: String) {
    let lab = Lab(dir)
    for name in ["a", "b", "c", "d", "e", "f"] { put(lab.path(name), name + "0\n") }
    put(lab.path("dir/x"), "x0\n")
    lab.request { for name in ["a", "b", "c", "d"] { put(lab.path(name), name + "1\n") }; put(lab.path("new"), "n1\n"); put(lab.path("fresh/one"), "1\n"); unlink(lab.path("f")) }
    // Between two requests, and in part covered up by the second.
    put(lab.path("a"), "a-mine\n"); put(lab.path("mine"), "mine0\n"); put(lab.path("e"), "e-mine\n"); put(lab.path("fresh/own"), "own\n")
    lab.request { put(lab.path("a"), "a2 on top of mine\n"); put(lab.path("mine"), "changed by the agent\n"); put(lab.path("b"), "b2\n") }
    // After the last request.
    put(lab.path("c"), "c-mine\n"); unlink(lab.path("d")); put(lab.path("f"), "f-mine\n"); put(lab.path("other"), "other\n")
    let before = lab.picture
    let plan = lab.look(1)
    same("mine and theirs", plan.short, "~b +fresh/one +new | a c d f mine")
    let done = lab.back(1)
    same("kept", done.kept, ["a", "c", "d", "f", "fresh", "mine"])
    same("own work stays", ["a", "c", "f", "mine", "e", "other", "fresh/own"].map { text(lab.path($0)) },
         ["a-mine\n", "c-mine\n", "f-mine\n", "mine0\n", "e-mine\n", "other\n", "own\n"])
    check("what the owner deleted stays deleted", !isThere(lab.path("d")))
    same("the rest goes back", text(lab.path("b")), "b0\n"); check("new files go", !isThere(lab.path("new")) && !isThere(lab.path("fresh/one")))
    lab.back(done.undo); samePicture("undo", lab.picture, before)
    let all = lab.back(1, replace: true)
    same("replace: only the folder with the owner's file stays", all.kept, ["fresh"])
    same("replaced", ["a", "b", "c", "d", "f"].map { text(lab.path($0)) }, ["a0\n", "b0\n", "c0\n", "d0\n", "f0\n"])
    same("never touched by a request, so never touched", ["e", "other", "fresh/own"].map { text(lab.path($0)) }, ["e-mine\n", "other\n", "own\n"])
    check("a file that did not exist then goes", !isThere(lab.path("mine")))
    lab.back(all.undo); samePicture("undo of replace", lab.picture, before)

    // The agent moves or deletes what the owner made between two requests: it comes back to its place.
    let four = Lab(dir + "/four")
    put(four.path("a"), "a0")
    four.request { put(four.path("a"), "a1") }
    put(four.path("my/work.txt"), "mine\n"); put(four.path("my/notes.txt"), "notes\n"); chmod(four.path("my"), 0o700)
    four.request { sh("mkdir src; mv my src/theirs; rm src/theirs/notes.txt", in: four.folder) }
    let moved = four.picture
    same("listed", four.look(1).short, "~a +src/theirs/work.txt | my my/notes.txt my/work.txt")
    same("and kept", four.back(1).kept, ["my/notes.txt", "my/work.txt"])
    same("the owner's files are at their place", four.picture.filter { $0.key.hasPrefix("/my") }.count, 3)
    same("with their content", [text(four.path("my/work.txt")), text(four.path("my/notes.txt")), text(four.path("a"))], ["mine\n", "notes\n", "a0"])
    check("what the agent made is gone", !isThere(four.path("src")))
    four.back(3); samePicture("undo", four.picture, moved)

    // Its old place is taken by now: then it stays where the agent has put it.
    let five = Lab(dir + "/five")
    five.request { put(five.path("a"), "a1") }
    put(five.path("work.txt"), "mine\n")
    five.request { rename(five.path("work.txt"), five.path("theirs.txt")); put(five.path("a"), "a2") }
    put(five.path("work.txt/new"), "new\n")
    let taken = five.picture
    same("its new place counts as the owner's", five.look(1).short, "+a | theirs.txt work.txt")
    let stays = five.back(1)
    same("so it stays", [text(five.path("theirs.txt")), text(five.path("work.txt/new"))], ["mine\n", "new\n"]); check("the rest goes", !isThere(five.path("a")))
    five.back(stays.undo); samePicture("undo", five.picture, taken)
    let given = five.back(1, replace: true)
    same("given up", names(five.folder), ["work.txt"]); same("but not what no request has touched", text(five.path("work.txt/new")), "new\n")
    five.back(given.undo); samePicture("undo brings all of it back", five.picture, taken)

    // A request had deleted his file, and its folder is a file by now: it can't come back, so nothing happens.
    let six = Lab(dir + "/six")
    six.request { put(six.path("a"), "a1") }
    put(six.path("d/work.txt"), "mine\n")
    six.request { put(six.path("a"), "a2"); sh("rm -r d", in: six.folder) }
    put(six.path("d"), "a file\n")
    let whole = six.picture
    if case .failure(let error) = six.go(1) { same("refused", error.code, .back_failed) } else { check("refused", false) }
    samePicture("nothing has changed", six.picture, whole); same("and no point for it", six.points().map(\.request), [2, 1])
    let forced = six.back(1, replace: true); same("with \"replace\" it works", names(six.folder), []); six.back(forced.undo); samePicture("and back", six.picture, whole)

    // The owner deletes the folder of a file that goes back.
    let two = Lab(dir + "/two")
    put(two.path("src/in/a"), "a0"); chmod(two.path("src/in"), 0o750); let first = two.picture
    two.request { put(two.path("src/in/a"), "a1") }
    sh("rm -rf src", in: two.folder)
    same("deleted by the owner", two.look(1).short, " | src/in/a")
    same("made again with its folders", two.back(1, replace: true).kept, []); samePicture("folders with their permissions", two.picture, first)
    // The owner makes the same change himself.
    let three = Lab(dir + "/three")
    put(three.path("a"), "a0"); three.request { put(three.path("a"), "a1") }; put(three.path("a"), "a0")
    same("already as it was", three.look(1).short, " | ")
}

/// The owner works on while the agent can't: it waits for him, or it goes on by itself some time after the end.
func inBetween(_ dir: String) {
    func now() -> Int64 { Int64(clock_gettime_nsec_np(CLOCK_REALTIME) / 1_000_000) }
    /// Runs `body` in a time that is told to Capiz.
    func alone(_ body: () -> Void) -> ClosedRange<Int64> { usleep(150_000); let from = now(); usleep(20_000); body(); usleep(20_000); let to = now(); usleep(150_000); return from...to }

    let lab = Lab(dir)
    for name in ["a", "b", "both", "gone"] { put(lab.path(name), name + "0") }
    var free: ClosedRange<Int64>!
    lab.n = 1; _ = wait { await lab.restore.before(lab.project, 1, sessionA, text: "x") }
    put(lab.path("a"), "a1"); put(lab.path("both"), "both1"); unlink(lab.path("gone")); put(lab.path("new"), "n1")
    free = alone { put(lab.path("b"), "mine"); put(lab.path("both"), "mine too"); put(lab.path("own"), "mine") }
    put(lab.path("late"), "l1")
    _ = wait { await lab.restore.after(lab.project, 1, free: [free]) }
    let before = lab.picture
    same("while it waited", lab.look(1).short, "~a -gone +late +new | b both own")
    let done = lab.back(1); same("kept", done.kept, ["b", "both", "own"])
    same("the owner's work is untouched", ["a", "b", "both", "own", "gone"].map { text(lab.path($0)) }, ["a0", "mine", "mine too", "mine", "gone0"])
    lab.back(done.undo); samePicture("undo", lab.picture, before)

    // It goes on by itself, twice: what was told before still counts.
    let two = Lab(dir + "/two"); put(two.path("a"), "a0"); put(two.path("b"), "b0"); put(two.path("c"), "c0")
    two.request { put(two.path("a"), "a1") }
    let first = alone { put(two.path("b"), "mine") }
    put(two.path("again"), "1")
    _ = wait { await two.restore.after(two.project, 1, free: [first]) }
    let second = alone { put(two.path("c"), "mine") }
    put(two.path("again"), "2")
    same("all of it is listed", wait { await two.restore.after(two.project, 1, free: [second]) }.short, "~a +again ~b ~c")
    same("only its own work goes back", two.look(1).short, "~a +again | b c")
    two.restart(); two.back(1); same("also after a new start", ["a", "b", "c", "again"].map { text(two.path($0)) }, ["a0", "mine", "mine", nil])
}

/// Capiz ends in the middle of a request: the times that were over by then are known at the next start.
func cutOff(_ dir: String) {
    func now() -> Int64 { Int64(clock_gettime_nsec_np(CLOCK_REALTIME) / 1_000_000) }
    let lab = Lab(dir)
    put(lab.path("a"), "a0"); put(lab.path("own"), "own0"); put(lab.path("last"), "last0")
    lab.n = 1; _ = wait { await lab.restore.before(lab.project, 1, sessionA, text: "x") }
    put(lab.path("a"), "a1"); usleep(150_000)
    let from = now(); usleep(20_000); put(lab.path("own"), "mine"); usleep(20_000)
    lab.restore.addFree(lab.project, 1, from...now())
    usleep(150_000); put(lab.path("new"), "n1")
    put(lab.data + "/code/sessions/p-1/\(sessionA)/omp/talk.jsonl", "{}")                    // omp worked on until here
    usleep(50_000)
    lab.restart()
    same("after a new start", lab.look(1).short, "~a +new | own")
    lab.back(1)
    same("only the work of the agent goes back", ["a", "own", "new"].map { text(lab.path($0)) }, ["a0", "mine", nil])
}

/// A folder that was there before takes the place of another one: its files are as untouched as ever, and may have the same size and date.
func swapped(_ dir: String) {
    let lab = Lab(dir)
    for (folder, words) in [("app", "one"), ("next", "two")] { for file in ["x", "deep/er/y"] { put(lab.path("\(folder)/\(file)"), words) } }
    put(lab.path("app/more"), "m"); put(lab.path("next/more"), "m")
    sh("find . -type f -exec touch -t 202001010000 {} +", in: lab.folder)
    let before = lab.picture
    let list = lab.request { sh("mv app old; mv next app; rm -r old; echo new > app/new", in: lab.folder) }
    same("found", list.short, "~app/deep/er/y +app/new ~app/x -next/deep/er/y -next/more -next/x")
    same("goes back", lab.back(1).kept, []); samePicture("all of it", lab.picture, before)
}

/// The owner saves in the very moment in which "Go back" works. `step` is called before each single change.
func races(_ dir: String) {
    for at in 1...14 {
        for way in 0..<4 {
            let lab = Lab("\(dir)/\(at)-\(way)")
            put(lab.path("a"), "a0\n"); put(lab.path("gone"), "g0\n"); mkdirs(lab.path("d"))
            lab.request { put(lab.path("a"), "a1\n"); put(lab.path("new"), "n1\n"); unlink(lab.path("gone")); put(lab.path("d/x"), "x1\n") }
            var count = 0
            lab.restore.step = {
                count += 1
                guard count == at else { return }
                switch way {
                case 0: for name in ["a", "new", "gone", "d/x"] { put(lab.path(name), "MINE \(name)\n") }                                   // in place
                case 1: for name in ["a", "new", "gone", "d/x"] { put(lab.path(".tmp"), "MINE \(name)\n"); rename(lab.path(".tmp"), lab.path(name)) }  // as editors do
                case 2: sh("rm -rf d; ln -s / d", in: lab.folder)
                default: sh("mkdir -p gone; echo own > gone/own; echo own > d/own", in: lab.folder)
                }
            }
            let done = lab.back(1)
            lab.restore.step = nil
            guard count >= at else { continue }
            if way < 2 {
                for name in ["a", "new", "gone", "d/x"] { same("race \(at)/\(way): \(name) stays", text(lab.path(name)), "MINE \(name)\n") }
                // What was changed before the owner's save may or may not be in the list; what was refused must be.
            } else if way == 3 {
                same("race \(at): own files stay", [text(lab.path("gone/own")), text(lab.path("d/own"))], [isThere(lab.path("gone/own")) ? "own\n" : nil, "own\n"])
            }
            check("race \(at)/\(way): no help files", !names(lab.folder).contains { $0.hasPrefix(".capiz-") }, names(lab.folder).joined(separator: " "))
            _ = done
        }
    }
}

/// What the owner saved during "Go back" stays his: a later undo asks before it replaces it.
func afterRaces(_ dir: String) {
    let lab = Lab(dir)
    put(lab.path("a"), "a0\n"); put(lab.path("b"), "b0\n")
    lab.request { put(lab.path("a"), "a1\n"); put(lab.path("b"), "b1\n") }
    var isSaved = false
    lab.restore.step = { if !isSaved { isSaved = true; put(lab.path("a"), "MINE\n"); put(lab.path("b"), "MINE\n") } }
    let done = lab.back(1)
    lab.restore.step = nil
    same("both are kept", done.kept, ["a", "b"])
    same("undo asks", lab.look(done.undo).short, " | a b")
    lab.back(done.undo); same("undo leaves them", [text(lab.path("a")), text(lab.path("b"))], ["MINE\n", "MINE\n"])

    // Probably changed by the owner (after a crash), then by another request.
    let two = Lab(dir + "/two"); put(two.path("a"), "a0\n")
    _ = wait { await two.restore.before(two.project, 1, sessionA, text: "1") }
    put(two.path("a"), "mine, after the crash\n"); two.restart(); two.n = 1
    two.request { put(two.path("a"), "a2\n") }
    same("still named as the owner's", two.look(1).yours, ["a"])
    two.back(1); same("his version comes back", text(two.path("a")), "mine, after the crash\n")

    // The owner makes and changes files while the copy is being made: they are not the request's.
    let copying = Lab(dir + "/copying"); put(copying.path("a"), "a0\n"); put(copying.path("d/b"), "b0\n")
    copying.restore.copied = { put(copying.path("new"), "MINE\n"); put(copying.path("d/new"), "MINE\n"); put(copying.path("folder/new"), "MINE\n") }
    let list = copying.request { put(copying.path("a"), "a1\n") }
    copying.restore.copied = nil
    same("only the request's own work is listed", list.changes.map(\.path), ["a"]); same("the rest is named", list.notCovered, ["d/new", "folder", "new"])
    copying.back(1)
    same("the file is back", text(copying.path("a")), "a0\n")
    same("the new files stay", ["new", "d/new", "folder/new"].map { text(copying.path($0)) }, ["MINE\n", "MINE\n", "MINE\n"])

    // Changed, but with the old size and the old date.
    let dated = Lab(dir + "/dated"); put(dated.path("a"), "a0\n"); put(dated.path("b"), "b0\n")
    func sameDate(_ name: String, _ words: String) { sh("cp -p \(name) .keep; printf '\(words)\\n' > \(name); touch -r .keep \(name); rm .keep", in: dated.folder) }
    same("found all the same", dated.request { sameDate("a", "a1") }.changes.map(\.path), ["a"])
    dated.request { put(dated.path("b"), "b1\n") }
    sameDate("b", "MY")
    same("the owner's too", dated.look(1).yours, ["b"])
    dated.back(1); same("only the request's file goes back", [text(dated.path("a")), text(dated.path("b"))], ["a0\n", "MY\n"])

    // The agent deletes everything.
    let three = Lab(dir + "/three")
    for i in 0..<30 { put(three.path("d\(i % 3)/e/\(i)"), "\(i)") }; symlink("d1", three.path("l"))
    let all = three.picture
    three.request { sh("rm -rf ./* ", in: three.folder) }
    same("everything is gone", names(three.folder), []); same("and comes back", three.back(1).kept, []); samePicture("all of it", three.picture, all)

    // A link in place of Capiz's own folder of copies: refused.
    let four = Lab(dir + "/four"); put(four.path("a"), "a"); put(dir + "/elsewhere/p-1/1/precious", "x"); mkdirs(four.data + "/code")
    symlink(dir + "/elsewhere", four.data + "/code/restore.noindex")
    same("no copies through a link", wait { await four.restore.before(four.project, 1, sessionA, text: "x") }.error, .copy_failed)
    four.restart(); wait { await four.restore.removeAll(project: "p-1") }
    same("nothing there was touched", text(dir + "/elsewhere/p-1/1/precious"), "x")
}

/// Capiz's own data lies in the project, as when somebody works on Capiz itself.
func ownData(_ dir: String) {
    let lab = Lab(dir, data: dir + "/project/data/try")
    put(lab.data + "/code/omlx.key", "KEY-CANARY"); put(lab.path("data/other.txt"), "o0\n"); put(lab.path("src/a.txt"), "a0\n"); put(lab.data + "/storage.json", "1")
    let changes = lab.request { put(lab.path("src/a.txt"), "a1\n"); put(lab.path("data/other.txt"), "o1\n"); put(lab.data + "/storage.json", "2"); put(lab.data + "/fresh.json", "3") }
    same("own data is not in the list", changes.short, "~data/other.txt ~src/a.txt")
    check("and not in the copy", !isThere(lab.store + "/1/before/data/try") && sh("grep -rl KEY-CANARY \"$1\"", [lab.store]).isEmpty)
    check("but its neighbour is", isThere(lab.store + "/1/before/data/other.txt"))
    lab.request { put(lab.path("src/a.txt"), "a2\n") }
    lab.back(1)
    same("set back", [text(lab.path("src/a.txt")), text(lab.path("data/other.txt"))], ["a0\n", "o0\n"])
    same("own data untouched", [text(lab.data + "/storage.json"), text(lab.data + "/fresh.json"), text(lab.data + "/code/omlx.key")], ["2", "3", "KEY-CANARY"])
    lab.restart(); same("still untouched", text(lab.data + "/storage.json"), "2")
    // A project inside Capiz's data makes no sense.
    let inside = CodeProject(id: "p-2", name: "x", place: "x", path: lab.data + "/code")
    same("not inside the own data", lab.restore.why(inside), .copies_none)
    same("nor the data itself", lab.restore.why(CodeProject(id: "p-3", name: "x", place: "x", path: lab.data)), .copies_none)
    same("gone", lab.restore.why(CodeProject(id: "p-3", name: "x", place: "x", path: dir + "/nothing")), .folder_gone)
    symlink(lab.folder, dir + "/alias")
    same("a link instead of the folder", lab.restore.why(CodeProject(id: "p-3", name: "x", place: "x", path: dir + "/alias")), .folder_gone)
    same("fits", lab.restore.why(lab.project), nil)
}

/// Another disk: one as the place of the project, one mounted inside a project. Disk images, made and removed here.
func otherDisk(_ dir: String) {
    mkdirs(dir)
    func attach(_ name: String, _ kind: String, at place: String) -> Bool {
        mkdirs(place)
        sh("hdiutil create -quiet -size 24m -fs \"$1\" -volname capiz-test -o \"$2/$3\" && hdiutil attach -quiet -nobrowse -mountpoint \"$4\" \"$2/$3.dmg\"", [kind, dir, name, place])
        var a = stat(), b = stat(); stat(place, &a); stat(dir, &b)
        return a.st_dev != b.st_dev
    }
    defer { for place in ["apfs", "exfat", "in/project/vol", "full"] { sh("hdiutil detach -quiet -force \"$1\"", [dir + "/" + place]) } }

    guard attach("one", "APFS", at: dir + "/apfs") else { print("  NOT TESTED: no disk image could be mounted"); return }
    let far = Lab(dir + "/far", folder: dir + "/apfs/project")
    put(far.path("a"), "a0")
    same("another APFS disk", far.restore.why(far.project), .copies_none)
    let info = wait { await far.restore.before(far.project, 1, sessionA, text: "x") }
    same("no copy, and it says so", info.error, .copies_none); check("nothing was copied", !isThere(far.store + "/1"))
    if case .failure(let e) = far.go(1) { same("no way back", e.code, .not_now) } else { check("no way back", false) }

    if attach("two", "ExFAT", at: dir + "/exfat") {
        let old = Lab(dir + "/exfat/all")
        same("the same disk, but not APFS", old.restore.why(old.project), .copies_none)
    } else { print("  NOT TESTED: ExFAT") }

    let lab = Lab(dir + "/in")
    put(lab.path("a"), "a0")
    if attach("three", "APFS", at: dir + "/in/project/vol") {
        put(lab.path("vol/precious.txt"), "precious\n")
        let changes = lab.request { put(lab.path("a"), "a1"); put(lab.path("vol/new.txt"), "new\n") }
        same("a disk in the project is named", changes.notCovered, ["vol"]); same("and not in the list", changes.short, "~a")
        lab.back(1, replace: true)
        same("a disk in the project is never touched", [text(lab.path("vol/precious.txt")), text(lab.path("vol/new.txt")), text(lab.path("a"))], ["precious\n", "new\n", "a0"])
        sh("hdiutil detach -quiet -force \"$1\"", [lab.path("vol")])
        // Mounted while the request runs.
        let n = lab.n + 1
        let during = lab.request { sh("hdiutil attach -quiet -nobrowse -mountpoint \"$1\" \"$2/three.dmg\"", [lab.path("vol"), dir]); put(lab.path("a"), "a2") }
        check("the disk is there again", isThere(lab.path("vol/precious.txt")))
        same("mounted during the request", during.short, "~a"); same("named", during.notCovered, ["vol"])
        lab.back(n, replace: true); same("not touched either", text(lab.path("vol/precious.txt")), "precious\n")
    }

    // The disk gets full in the middle of "Go back": all or nothing.
    if attach("four", "APFS", at: dir + "/full") {
        let full = Lab(dir + "/full")
        for i in 0..<60 { put(full.path("f\(i)"), "old \(i)\n") }
        full.request { for i in 0..<60 { put(full.path("f\(i)"), "new \(i)\n"); put(full.path("n\(i)"), "n") } }
        let before = full.picture
        var steps = 0, isFull = false
        full.restore.step = {
            steps += 1
            if steps == 40 { sh("dd if=/dev/zero of=\"$1/fill\" bs=64k; for i in {1..400}; do echo x > \"$1/fill$i\" || break; done", [dir + "/full"]); isFull = true }
        }
        let result = full.go(1)
        full.restore.step = nil
        sh("rm -f \"$1\"/fill*", [dir + "/full"])
        let now = full.picture
        switch result {
        case .success(let done): print("  full disk: going back worked all the same (kept \(done.kept.count))"); check("complete", (0..<60).allSatisfy { text(full.path("f\($0)")) == "old \($0)\n" })
        case .failure(let e):
            print("  full disk: \(e.code.rawValue)")
            if e.code == .back_failed { samePicture("nothing was changed", now, before) } else { same("partly", e.code, .back_partly) }
        }
        check("the disk was full", isFull)
        full.restart()
        check("every file has one of its two contents", (0..<60).allSatisfy { ["old \($0)\n", "new \($0)\n"].contains(text(full.path("f\($0)"))) })
    }
}
