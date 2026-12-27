import Foundation

/// `CodeFiles`: paths that come from a page, from omp or from a web page.
func files(_ dir: String) {
    let root = URL(fileURLWithPath: dir + "/p"), out = dir + "/out"
    put(dir + "/p/index.html", "<p>"); put(dir + "/p/sub/a.txt", "hello"); put(out + "/secret.txt", "SECRET"); put(dir + "/p/shut", "x", mode: 0)
    symlink(out, dir + "/p/link"); symlink(out + "/secret.txt", dir + "/p/file"); symlink("sub/a.txt", dir + "/p/inner"); mkfifo(dir + "/p/pipe", 0o644)
    put(dir + "/p/Tool.app/Contents/MacOS/Tool", "x"); put(dir + "/p/Empty.app/x", "x"); symlink(dir + "/p/Tool.app", dir + "/p/Link.app"); put(dir + "/p/run.command", "x")
    func code(_ path: String, _ root: URL = root) -> CodeErrorCode? { if case .failure(let e) = CodeFiles.open(path, in: root) { return e.code }; return nil }

    same("a file", CodeFiles.read("sub/a.txt", in: root).map { String(decoding: $0.data, as: UTF8.self) }, "hello")
    let part = CodeFiles.read("sub/a.txt", in: root, limit: 3); same("the beginning", part.map { String(decoding: $0.data, as: UTF8.self) }, "hel"); same("cut", part?.cut, true)
    same("exactly as long", CodeFiles.read("sub/a.txt", in: root, limit: 5)?.cut, false)
    if case .success(let file) = CodeFiles.open("sub/a.txt", in: root) { same("size", file.size, 5); same("reads", try? file.handle.readToEnd(), Data("hello".utf8)) } else { check("opens", false) }
    for path in ["../out/secret.txt", "sub/../../out/secret.txt", "/etc/passwd", "", ".", "sub//a.txt", "sub/", "a\0b", String(repeating: "a/", count: 600) + "a"] { same("refused: \(path.prefix(30))", code(path), .bad_request) }
    for path in ["link/secret.txt", "file", "inner", "nothing"] { same("not through a link: \(path)", code(path), .folder_gone) }
    same("not a pipe, and without waiting", code("pipe"), .not_now); same("not a folder", code("sub"), .not_now); same("denied", code("shut"), .folder_denied)
    symlink(dir + "/p", dir + "/p2"); same("the project itself is a link", code("index.html", URL(fileURLWithPath: dir + "/p2")), .folder_gone)

    same("from omp", CodeFiles.relative(dir + "/p/sub/a.txt", to: root), "sub/a.txt")
    same("through a link to the project", CodeFiles.relative(dir + "/p2/sub/a.txt", to: root), "sub/a.txt")
    same("dots in it", CodeFiles.relative(dir + "/p/sub/../index.html", to: root), "index.html")
    for path in [out + "/secret.txt", dir + "/p/link/secret.txt", dir + "/p/../out/secret.txt", "sub/a.txt", dir + "/p", dir + "/pp/x", "", dir + "/p/sub/.."] { same("elsewhere: \(path.suffix(20))", CodeFiles.relative(path, to: root), nil) }

    var shown: [String] = [], opened: [String] = []
    CodeFiles.reveal = { shown.append($0.path) }
    CodeFiles.launch = { url, kind in opened.append("\(kind) \(url.lastPathComponent)"); return true }
    same("show", [CodeFiles.show("sub/a.txt", in: root)?.code, CodeFiles.show(nil, in: root)?.code, CodeFiles.show("file", in: root)?.code], [nil, nil, nil])
    same("shown", shown, [dir + "/p/sub/a.txt", dir + "/p", dir + "/p/file"])
    same("not shown", ["../out/secret.txt", "link/secret.txt", "nothing"].map { CodeFiles.show($0, in: root)?.code }, [.bad_request, .folder_gone, .not_now]); same("really not", shown.count, 3)
    same("what opens", ["index.html", "Tool.app"].map { path in wait { await CodeFiles.start(path, in: root) } }, [true, true])
    same("what does not", ["run.command", "Empty.app", "Link.app", "sub/a.txt", "link/x.html", "nothing.html", "../p/index.html", "sub"].filter { path in wait { await CodeFiles.start(path, in: root) } }, [])
    same("opened", opened, ["page index.html", "app Tool.app"])

    put(dir + "/pick/a.PNG", "12345"); put(dir + "/pick/b.txt", "1")
    same("picked", CodeFiles.picked(["a.PNG", "b.txt", "", "nothing"].map { URL(fileURLWithPath: dir + "/pick/" + $0) }),
         [CodePicked(path: dir + "/pick/a.PNG", name: "a.PNG", size: 5, image: true), CodePicked(path: dir + "/pick/b.txt", name: "b.txt", size: 1, image: false)])
}
