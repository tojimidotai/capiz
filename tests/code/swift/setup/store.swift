import Foundation

private func item(_ n: Int, _ text: String, id: String? = nil) -> CodeItem {
    CodeItem(id: id ?? "i-\(n)", request: 1, at: Int64(n), body: .answer(.init(text: text, done: true)))
}
private func words(_ page: CodeItemPage) -> [String] {
    page.items.map { if case .answer(let a) = $0.body { return a.text } else { return "?" } }
}
private func code<T>(_ result: Result<T, CodeError>) -> CodeErrorCode? { if case .failure(let e) = result { return e.code } else { return nil } }

func testStore() {
    testFolders(); testPrefs(); testProjects(); testRequests(); testSessions(); testItems(); testKey()
}

private func testFolders() {
    let data = newFolder("folders"), store = CodeStore(data: data)
    for name in ["", "bin.noindex", "omp", "omp-root", "neutral", "sessions", "restore.noindex"] {
        same(mode(store.folder.appendingPathComponent(name)), 0o700, "mode of \(name)")
    }
    for (name, out) in [("bin.noindex", true), ("omp-root", true), ("restore.noindex", true), ("sessions", false)] {
        let values = try? URL(fileURLWithPath: store.folder.path + "/" + name).resourceValues(forKeys: [.isExcludedFromBackupKey])
        same(values?.isExcludedFromBackup, out, "\(name) left out of backups")
    }
    // A link in place of the folder: nothing private goes through it.
    let other = newFolder("folders"), target = newFolder("target")
    symlink(target.path, other.path + "/code")
    check(!CodeStore(data: other).setKey("link-key-12345") && !exists(target.appendingPathComponent("omlx.key")), "the key does not go through a link")
}

private func testPrefs() {
    let data = newFolder("prefs"), store = CodeStore(data: data), file = store.folder.appendingPathComponent("prefs.json")
    same(store.prefs, CodePrefs(), "first settings")
    check(!exists(file), "reading alone writes nothing")
    store.prefs.mode = .askFirst
    store.prefs.model = "mock-coder"
    store.omlxPort = 8123
    same(mode(file), 0o600, "mode of prefs.json")
    let again = CodeStore(data: data)
    same(again.prefs, store.prefs, "settings after a restart")
    same(again.omlxPort, 8123, "port after a restart")
    try! Data(#"{"mode":"nonsense","model":"m","thinking":"loud","contextCap":5,"checksAuto":false,"later":[1],"omlxPort":99999}"#.utf8).write(to: file)
    let odd = CodeStore(data: data)
    same(odd.prefs, CodePrefs(mode: .askCommands, model: "m", thinking: "medium", contextCap: 4_096, checksAuto: false), "settings with odd entries")
    same(odd.omlxPort, nil, "a port that is none")
    try! Data("{broken".utf8).write(to: file)
    same(CodeStore(data: data).prefs, CodePrefs(), "a broken file")
}

private func testProjects() {
    let data = newFolder("projects"), store = CodeStore(data: data), place = newFolder("place")
    let shop = place.appendingPathComponent("Shop"), fm = FileManager.default
    try! fm.createDirectory(at: shop, withIntermediateDirectories: true)
    try! Data("mine".utf8).write(to: shop.appendingPathComponent("index.html"))
    guard case .success(let project) = store.addProject(shop) else { return check(false, "a normal folder") }
    note(project.json)
    check(CodeField.id.accepts(project.id) && project.name == "Shop" && project.place.hasPrefix("~/") && !project.missing, "the new project: \(project)")
    symlink(shop.path, place.path + "/link")
    for way in ["link", "Shop/", "shop", "Shop/../Shop"] {
        same(try? store.addProject(place.appendingPathComponent(way)).get().id, project.id, "the same folder as \(way)")
    }
    same(store.projects.count, 1, "one project")

    for wide in ["/", "/Users", NSHomeDirectory(), "/System/Volumes/Data", store.folder.path, store.folder.path + "/omp"] {
        same(code(store.addProject(URL(fileURLWithPath: wide))), .folder_too_wide, wide)
    }
    same(code(store.addProject(shop.appendingPathComponent("index.html"))), .folder_gone, "a file")
    same(code(store.addProject(place.appendingPathComponent("nothing"))), .folder_gone, "no folder")
    let closed = place.appendingPathComponent("closed")
    try! fm.createDirectory(at: closed, withIntermediateDirectories: true)
    chmod(closed.path, 0)
    same(code(store.addProject(closed)), .folder_denied, "a folder without permission")
    chmod(closed.path, 0o700)

    let again = CodeStore(data: data)
    same(again.projects, store.projects, "projects after a restart")
    same(try? again.openProject(project.id).get().path, project.path, "open")
    same(code(again.openProject("p-unknown")), .not_now, "an unknown project")
    rename(shop.path, place.path + "/moved")
    same(code(again.openProject(project.id)), .folder_gone, "a folder that was moved")
    same(again.projects[0].missing, true, "missing")
    symlink("/private/tmp", shop.path)
    same(code(again.openProject(project.id)), .folder_gone, "a link in its place")
    unlink(shop.path)
    rename(place.path + "/moved", place.path + "/SHOP")
    same(try? again.openProject(project.id).get().lastPathComponent, "SHOP", "only the letter case changed")

    _ = again.newSession(project: project.id, name: "One")
    again.prefs.lastProject = project.id
    let sessions = again.folder.appendingPathComponent("sessions/\(project.id)")
    check(exists(sessions), "the project has sessions")
    again.removeProject(project.id)
    check(again.projects.isEmpty && again.sessions.isEmpty && again.prefs.lastProject == nil && !exists(sessions), "the project is forgotten")
    same(text(place.appendingPathComponent("SHOP/index.html")), "mine", "its own files stay")

    try! Data("[{broken".utf8).write(to: store.folder.appendingPathComponent("projects.json"))
    check(CodeStore(data: data).projects.isEmpty, "a broken list")
    check(try! fm.contentsOfDirectory(atPath: store.folder.path).contains { $0.hasPrefix("projects.broken-") }, "the broken list is kept")
}

private func testRequests() {
    let data = newFolder("requests"), store = CodeStore(data: data)
    let id = try! store.addProject(newFolder("requests-project")).get().id
    same([store.nextRequest(project: id), store.nextRequest(project: id), store.nextRequest(project: id)], [1, 2, 3], "numbers")
    store.giveBack(request: 2, project: id)
    same(store.nextRequest(project: id), 4, "2 was not the last one")
    store.giveBack(request: 4, project: id)
    same(CodeStore(data: data).nextRequest(project: id), 4, "4 was given back, also after a restart")
}

private func testSessions() {
    let data = newFolder("sessions"), store = CodeStore(data: data)
    let project = try! store.addProject(newFolder("sessions-project")).get().id
    same(code(store.newSession(project: "p-unknown", name: nil)), .not_now, "no such project")
    store.prefs.model = "mock-coder"
    var one = try! store.newSession(project: project, name: "One").get()
    var two = try! store.newSession(project: project, name: nil).get()
    note(one.json)
    check(CodeField.session.accepts(one.id) && one.model == "mock-coder" && one.phase == .asleep && two.name.isEmpty, "a new session: \(one)")
    let folder = store.sessionFolder(one.id)!
    same([folder, folder.appendingPathComponent("omp"), folder.appendingPathComponent("out")].map(mode), [0o700, 0o700, 0o700], "its folders")
    same(mode(folder.appendingPathComponent("meta.json")), 0o600, "its file")
    same(store.ompSession(one.id), one.id, "omp's id at first")

    one.updated = 5_000; one.phase = .working; one.asks = 2; one.background = true; one.unread = true; one.last = .init(request: 1, state: .completed, files: 2)
    two.updated = 9_000; two.name = "Two"
    store.save(one); store.save(two)
    store.setOmpSession(one.id, to: "omp-other")
    same(store.sessions.map(\.id), [two.id, one.id], "newest first")
    let again = CodeStore(data: data), read = again.sessions[1]
    check(read.phase == .asleep && read.error == .was_closed && read.asks == 0 && !read.background && read.unread && read.last == one.last, "cut off by a crash: \(read)")
    check(again.sessions[0].error == nil && again.sessions[0].name == "Two", "the other one is fine")
    same(again.ompSession(one.id), "omp-other", "omp's id after a restart")
    same(again.projects[0].sessions, 2, "number of sessions")
    same(again.projects[0].updated, 9_000, "last used")

    again.removeSession(one.id)
    check(!exists(folder) && again.sessions.count == 1 && again.sessionFolder(one.id) == nil, "a session is deleted")
    again.save(one)
    check(again.sessions.count == 1 && !exists(folder), "a late save does not bring it back")
    try! Data("{".utf8).write(to: again.sessionFolder(two.id)!.appendingPathComponent("meta.json"))
    check(CodeStore(data: data).sessions.isEmpty, "a broken meta.json")
}

private func testItems() {
    let data = newFolder("items"), store = CodeStore(data: data)
    let project = try! store.addProject(newFolder("items-project")).get().id
    let id = try! store.newSession(project: project, name: "One").get().id
    same(store.items(session: id, before: nil, limit: 10), CodeItemPage(items: [], older: false), "nothing yet")
    for n in 1...30 { store.append(item(n, "t\(n) ä\n"), session: id) }
    store.append(item(5, "changed", id: "i-5"), session: id)
    func look(_ store: CodeStore, _ when: String) {
        let end = store.items(session: id, before: nil, limit: 3)
        check(words(end) == ["t28 ä\n", "t29 ä\n", "t30 ä\n"] && end.older, "the end, \(when): \(words(end))")
        let start = store.items(session: id, before: "i-7", limit: 200)
        check(words(start).suffix(2) == ["changed", "t6 ä\n"] && start.items.count == 6 && !start.older, "the start, \(when): \(words(start))")
        check(store.items(session: id, before: "i-99", limit: 5).items.isEmpty, "an unknown id, \(when)")
    }
    look(store, "at once")
    look(CodeStore(data: data), "after a restart")

    // A crash in the middle of a line.
    let file = store.sessionFolder(id)!.appendingPathComponent("items.jsonl")
    same(mode(file), 0o600, "mode of items.jsonl")
    let handle = try! FileHandle(forWritingTo: file)
    handle.seekToEndOfFile()
    handle.write(Data("{\"id\":\"i-11\",\"kind\":\"other\"}\nnot json\n{\"id\":\"i-31\",\"ki".utf8))
    try! handle.close()
    let after = CodeStore(data: data)
    after.append(item(32, "t32"), session: id)
    for store in [after, CodeStore(data: data)] {
        let page = store.items(session: id, before: nil, limit: 200)
        same(words(page).suffix(2), ["t30 ä\n", "t32"], "after half a line")
        check(!page.items.contains { $0.id == "i-31" || $0.id == "i-11" }, "lines that can't be read are left out")
    }

    let many = try! store.newSession(project: project, name: "Many").get().id
    var begin = Date()
    for n in 1...10_000 { store.append(item(n, String(repeating: "word ", count: 40)), session: many) }
    let wrote = Date().timeIntervalSince(begin)
    begin = Date()
    let page = CodeStore(data: data).items(session: many, before: nil, limit: 200)
    let read = Date().timeIntervalSince(begin)
    check(page.items.count == 200 && page.older && wrote < 10 && read < 3, "10,000 items: \(wrote) s to write, \(read) s to open")
    print(String(format: "10,000 items: %.2f s to write, %.2f s to open (test build)", wrote, read))

    store.saveOutput("short ä", session: id, item: "s-1")
    same(store.output(session: id, item: "s-1"), CodeOutput(text: "short ä", cut: false), "short output")
    let long = "x" + String(repeating: "ä", count: 700_000)
    store.saveOutput(long, session: id, item: "s-2")
    let output = store.output(session: id, item: "s-2")!
    check(output.cut && long.hasPrefix(output.text) && output.text.utf8.count > (1 << 20) - 4, "long output: \(output.text.utf8.count) bytes, cut \(output.cut)")
    check(store.output(session: id, item: "s-3") == nil, "no output")
    store.saveOutput("x", session: id, item: "../../meta")
    check(store.output(session: id, item: "../../meta") == nil && store.output(session: id, item: "../meta.json") == nil, "an id that is a path")
}

private func testKey() {
    let data = newFolder("key"), store = CodeStore(data: data), file = store.folder.appendingPathComponent("omlx.key")
    check(!store.hasKey && store.withKey { $0 } == nil, "no key yet")
    for wrong in ["", "with space", "ümlaut", "line\nbreak", String(repeating: "x", count: 513)] { check(!store.setKey(wrong), "not a key: \(wrong.count) letters") }
    check(!exists(file), "nothing written")
    check(store.setKey(canary) && store.hasKey && store.withKey({ $0 == canary }) == true, "the key is saved")
    same(mode(file), 0o600, "mode of the key")
    check(!exists(URL(fileURLWithPath: file.path + ".new")), "no second file")

    // omp's programs can print it. It must not get into what Capiz keeps.
    let id = try! store.newSession(project: try! store.addProject(newFolder("key-project")).get().id, name: "One").get().id
    store.append(item(1, "CAPIZ_OMLX_KEY=\(canary)\nend"), session: id)
    store.saveOutput("CAPIZ_OMLX_KEY=\(canary)\nend", session: id, item: "s-1")
    same(words(store.items(session: id, before: nil, limit: 1)), ["CAPIZ_OMLX_KEY=[key]\nend"], "in an item")
    same(store.output(session: id, item: "s-1")?.text, "CAPIZ_OMLX_KEY=[key]\nend", "in an output")
    same(store.withoutKey("a \(canary) b"), "a [key] b", "in a text")

    // Copied there by hand, readable for all and with a line break.
    try! Data((canary + "\n").utf8).write(to: file)
    chmod(file.path, 0o644)
    check(CodeStore(data: data).withKey { $0 == canary } == true && mode(file) == 0o600, "a key that was copied there")
    check(store.setKey(nil) && !store.hasKey && !exists(file) && store.setKey(nil), "the key is deleted")
    symlink("/etc/hosts", file.path)
    check(!store.hasKey, "a link is not a key")
    check(store.setKey("1234") && text(URL(fileURLWithPath: "/etc/hosts")).contains("localhost"), "the link is replaced, not followed")
    same(store.withoutKey("Port 1234"), "Port 1234", "a short key is an ordinary word")
    try! Data(canary.utf8).write(to: URL(fileURLWithPath: file.path + ".new"))
    _ = CodeStore(data: data)
    check(!exists(URL(fileURLWithPath: file.path + ".new")), "what a crash left is removed")
}
