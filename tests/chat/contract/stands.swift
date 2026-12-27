import Foundation
import Security

// Are the stand-ins for the protocols good enough to run a chat with, and do the real OmlxClient and a real URLSession get along with the Python ones?

/// Compiles only if each stand-in keeps to its protocol.
@MainActor func parts() -> (ChatStoring, ChatOmlx, ChatAsking, ChatReading, ChatFetching, ChatVoicing, ChatDesk, ChatOutlet, ChatRequesting.Type, ChatPassaging.Type) {
    let store = FakeStore()
    return (store, FakeOmlx(), FakeAsker(), FakeReader(store: store), FakeWeb(), FakeVoice(), FakeDesk(), FakeOutlet(), ChatRequest.self, ChatPassage.self)
}

@MainActor func stands() async {
    let (store, omlx, asker, reader, web, voice, desk, outlet, request, passage) = parts()
    // One whole answer, as the center will do it
    guard case .success(var chat) = store.create(window: false), case .success(let same_) = store.create(window: false) else { return check(false, "no chat") }
    same(chat.id, same_.id, "there is one empty chat")
    let taken = await reader.take([URL(fileURLWithPath: "/x/lease.pdf"), URL(fileURLWithPath: "/x/server.key")], chat: chat.id)
    same(taken.refused, [ChatRefusal(name: "server.key", code: .file_secret)], "a refused file")
    await until { store.files(chat.id).first?.state == .ready }
    let file = store.files(chat.id)[0]
    same([file.n, file.pages, file.done], [1, 3, 3], "a file that was read")
    chat = store.chat(chat.id)!
    same([chat.files, chat.pictures], [1, 0], "the store counts files")
    let ask = store.nextMessage(chat.id), answer = store.nextMessage(chat.id)
    store.append(ChatMessage(id: ask, role: .user, at: 1, text: "What is the deposit?", files: [ChatSentFile(id: file.id, from: 1, to: 3, of: 3)]), chat: chat.id)
    let plan = request.plan(store.path(chat.id, to: ask), ChatInput(model: omlx.state.models[0], thinking: "low", files: store.files(chat.id), pages: reader.pages, picture: reader.sent))
    same(plan.given.map(\.file), [file.id], "the pages are given")
    var said = ""
    do { for try await piece in asker.answer(request.body(plan, rounds: [])) { if case .text(let more) = piece { said += more } } } catch { check(false, "\(error)") }
    same(said, "Hello.", "the stand-in answers")
    store.append(ChatMessage(id: answer, parent: ask, role: .model, at: 2, text: said, end: .done), chat: chat.id)
    let other = store.nextMessage(chat.id)
    store.append(ChatMessage(id: other, parent: ask, role: .model, at: 3, text: "Good day.", end: .done), chat: chat.id)
    same(store.versions(answer, chat: chat.id), ChatVersions(at: 1, of: 2, ids: [answer, other]), "two versions")
    same(store.path(chat.id, to: nil).map(\.id), [ask, other], "the newer one shows")
    check(store.choose(answer, chat: chat.id) && store.path(chat.id, to: nil).map(\.id) == [ask, answer], "the older one was chosen")
    let hits = await store.find("GOOD", limit: 5)
    same(hits?.hits.map(\.seen), [false], "found in a version that is not showing")
    store.forget(answer, chat: chat.id)
    same(store.versions(other, chat: chat.id).of, 2, "a version with a text stays")
    let none = store.nextMessage(chat.id)
    store.append(ChatMessage(id: none, parent: ask, role: .model, at: 4, end: .error), chat: chat.id)
    same(store.versions(other, chat: chat.id).of, 3, "one without a text")
    store.forget(none, chat: chat.id)
    same(store.versions(other, chat: chat.id).of, 2, "a version that was none")
    let text = reader.pages(file)[2], place = passage.find("The deposit is $7,350, three months' rent", in: text)
    same(place.map { (text as NSString).substring(with: NSRange($0)) }, "The Tenant pays a security deposit of $7,350.", "a passage")
    // Stop reaches the asker
    let held = asker as! FakeAsker
    held.turns = [.hold]
    let task = Task { for try await _ in held.answer(Data("{}".utf8)) {} }
    await until { held.isOpen }
    task.cancel()
    check(await until { held.stopped == 1 }, "a stopped answer is noticed")
    guard case .failure(let error) = await omlx.signed(.chat, Data(#"{"model":"Demo-24B-4bit"}"#.utf8)) else { return check(false, "a model that is not loaded was signed") }
    same(error.code, .not_loaded, "a model that is not loaded")
    guard case .failure(let none) = await web.page(URL(string: "https://two.example/")!) else { return check(false, "a page that is not there") }
    same(none.code, .page_none, "a page that is not there")
    await temporary(store as! FakeStore, reader, web as! FakeWeb)
    same(await voice.listen(chat.id), nil, "listening"); same(voice.read(["a"], language: "en", as: .init(chat: chat.id, message: answer))?.code, .not_now, "no reading aloud while it listens")
    check(await desk.confirm(ChatConfirm(title: "a", message: "b", button: "c", kind: "test"), over: nil), "the desk says yes")
    outlet.push(ChatEvent.batch([.key(saved: true)], seq: 1)) { same($0, .taken, "the view takes it") }
    same((outlet as! FakeOutlet).events("key").count, 1, "an event at the view")
    check(!took().isEmpty && took().isEmpty, "calls are noted")
    await withTaskGroup(of: Void.self) { group in
        group.addTask { await fakeOmlx() }
        group.addTask { await fakeWeb() }
    }
}

/// A chat that nobody keeps, with a page and its pictures, and then somebody does.
@MainActor func temporary(_ store: FakeStore, _ reader: ChatReading, _ web: FakeWeb) async {
    let chat = store.createTemporary()
    same(store.createTemporary().id, chat.id, "there is one empty temporary chat")
    check(chat.temporary == true && (try? store.create(window: false).get().id) != chat.id, "the empty chat of the main page is another one")
    var wish = chat; wish.temporary = nil; wish.draft = "x"
    check(store.save(wish) == nil && store.chat(chat.id)?.temporary == true, "saving does not keep it")
    let place = store.folder(chat.id)!
    check(place.path.hasSuffix("/chat/tmp.noindex/t-\(chat.id)") && FileManager.default.fileExists(atPath: place.path), "its files lie apart")
    let question = store.nextMessage(chat.id)
    store.append(ChatMessage(id: question, role: .user, at: 1, text: "Show me a zebra kitchen"), chat: chat.id)
    same(await store.find("zebra", limit: 5)?.hits.count, 0, "the search does not find it")
    // The five pictures of a page: one is not there, one is private, three are good.
    web.pages[FakeWeb.kitchen.url] = .success(FakeWeb.kitchen)
    let source = store.add([ChatSource(n: 0, url: FakeWeb.kitchen.url, site: "two.example", title: "", snippet: "", by: .search)], chat: chat.id)[0]
    guard case .success(let page) = await web.page(URL(string: source.url)!) else { return check(false, "a page with pictures") }
    var good: [(alt: String, image: ChatImage)] = []
    for one in page.pictures {
        if case .success(let data) = await web.picture(URL(string: one.url)!), case .success(let image) = await reader.webPicture(data) { good.append((one.alt, image)) }
    }
    store.saveWebPage(page, n: source.n, chat: chat.id)
    same(store.saveWebPictures(good, n: source.n, chat: chat.id)?.pictures?.map { "\($0.k) \($0.alt)" }, ["1 The kitchen", "2 The window", "3 "], "the pictures of a page")
    same(store.saveWebPictures([], n: source.n, chat: chat.id)?.pictures?.count, 3, "a source keeps its pictures")
    same(store.webPicture(source.n, 2, chat: chat.id)?.base64, Data("window".utf8).base64EncodedString(), "a picture of a page"); check(store.webPicture(source.n, 4, chat: chat.id) == nil, "a fourth one")
    store.full = .no_space
    same(store.keep(chat.id)?.code, .no_space, "a full disk"); same(store.chat(chat.id)?.temporary, true, "then it stays what it was")
    check(store.append(ChatMessage(id: store.nextMessage(chat.id), role: .user, at: 2, text: "Go on"), chat: chat.id) == nil, "and goes on, it needs no disk")
    store.full = nil
    check(store.keep(chat.id) == nil && store.chat(chat.id)?.temporary == nil && store.keep(chat.id) == nil, "kept")
    check(store.folder(chat.id)!.path.hasSuffix("/chat/chats/\(chat.id)") && !FileManager.default.fileExists(atPath: place.path), "with its files")
    same(await store.find("zebra", limit: 5)?.hits.map(\.chat), [chat.id], "now the search finds it")
    check(store.delete(chat.id) && store.chat(chat.id) == nil, "and it can be deleted")
}

/// The real `OmlxClient` finds the stand-in, gives it the key, and sees the models as in the contract.
@MainActor func fakeOmlx() async {
    let server = StandIn.omlx("normal"), data = Kit.work.appendingPathComponent("data")
    try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
    let store = CodeStore(data: data)
    check(store.setKey("made-up-key-0000"), "the made-up key is stored")
    let client = OmlxClient(store: store, places: .init(app: { server.pid }, installed: { true }, standardPort: server.port))
    let found = await client.find(port: nil)
    same(found.state, .ready, "oMLX is found"); check(client.mayHaveKey, "it may have the key")
    same(found.models.map(\.id), [FakeOmlx.qwen, FakeOmlx.other, "small-text-model", "loading-model"], "models: no hidden one, no search")
    same(found.models.first.map { [$0.thinking.joined(separator: " "), "\($0.context)", "\($0.sees)", "\($0.loaded)"] }, ["off low high xhigh", "1048576", "true", "true"], "the Qwen")
    var request = URLRequest(url: URL(string: "http://127.0.0.1:\(server.port)\(ChatPath.chat.rawValue)")!)
    request.httpMethod = "POST"
    request.setValue("Bearer made-up-key-0000", forHTTPHeaderField: "Authorization")
    request.httpBody = Data(#"{"model":"\#(FakeOmlx.qwen)","messages":[],"stream":true}"#.utf8)
    // The whole answer, and one that breaks. URLSession ends both without an error: only the missing end tells them apart (7.5, `ChatAsking.answer`).
    for (scene, whole) in [("letters", true), ("cut", false)] {
        server.play(scene)
        let session = URLSession(configuration: CodeWeb.settings(local: true))
        defer { session.invalidateAndCancel() }
        var lines: [String] = []
        do { for try await line in try await session.bytes(for: request).0.lines { lines.append(line) } } catch { check(!whole, "\(scene): \(error)") }
        same(lines.contains("data: [DONE]"), whole, "\(scene): has an end"); check(lines.count > 5 && lines.allSatisfy { $0.hasPrefix("data: ") }, "\(scene): \(lines.count) lines")
    }
    let asked = server.requests(ChatPath.chat.rawValue)
    same(asked.map { $0["key"] as? String }, ["right", "right"], "the log knows that the key came"); same(asked.map { $0["unloaded"] as? Bool }, [false, false], "and that the model was loaded")
    server.stop()
}

/// The certificates do for macOS what the head of fake_web.py says. Nothing is connected here.
@MainActor func fakeWeb() async {
    let server = StandIn.web()
    let paths = ["cert", "stranger"].reduce(into: [String: String]()) { $0[$1] = server.first[$1] as? String }
    @Sendable func certificate(_ name: String) -> SecCertificate { SecCertificateCreateWithData(nil, try! Data(contentsOf: URL(fileURLWithPath: paths[name]!)) as CFData)! }
    func trusted(_ shown: String, _ name: String, anchor: String?) async -> Bool {
        await Task.detached {
            var trust: SecTrust?
            SecTrustCreateWithCertificates(certificate(shown), SecPolicyCreateSSL(true, name as CFString), &trust)
            SecTrustSetNetworkFetchAllowed(trust!, false)
            if let anchor { SecTrustSetAnchorCertificates(trust!, [certificate(anchor)] as CFArray); SecTrustSetAnchorCertificatesOnly(trust!, true) }
            return SecTrustEvaluateWithError(trust!, nil)
        }.value
    }
    check(await trusted("cert", "one.example", anchor: "cert"), "the certificate is good for its name"); check(await trusted("cert", "www.two.example", anchor: "cert"), "and for www")
    check(await !trusted("cert", "four.example", anchor: "cert"), "not for another name"); check(await !trusted("stranger", "wrong.example", anchor: "cert"), "a stranger's is not trusted")
    check(await !trusted("cert", "one.example", anchor: nil), "nor is it without the test")
    check(server.events("counted").isEmpty, "nobody was at the counter")
    server.stop()
}
