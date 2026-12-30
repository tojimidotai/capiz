import Foundation

@MainActor func filesTests() async {
    let data = newData(), store = open(data), chat = store.new()
    func file(_ id: String, _ kind: ChatFile.Kind = .pdf, n: Int = 0) -> ChatFile { ChatFile(id: id, chat: chat, n: n, name: "\(id).pdf", kind: kind, size: 9, state: .reading) }
    same([store.save(file("f-1"))?.n, store.save(file("f-2", .picture))?.n, store.save(file("f-3"))?.n], [1, 2, 3], "numbers")
    check(store.chat(chat)?.files == 2 && store.chat(chat)?.pictures == 1 && store.chat(chat)?.empty == true, "counted")
    var first = store.files(chat)[0]
    (first.state, first.pages, first.done) = (.ready, 24, 24)
    same(store.save(first), first, "replaced")
    first.n = 0
    same(store.save(first)?.n, 1, "a known file keeps its number")
    store.removeFile("f-3", chat: chat)
    check(store.files(chat).map(\.id) == ["f-1", "f-2"] && store.chat(chat)?.files == 1, "removed")
    check(store.save(file("f-3", n: 3)) == nil && store.files(chat).count == 2, "a removed file does not come back when its reading ends")
    same(store.save(file("f-4"))?.n, 4, "a number is never used twice")
    check(store.save(file("../x")) == nil && store.save(ChatFile(id: "f", chat: "c-none", n: 0, name: "", kind: .pdf, size: 0, state: .ready)) == nil, "refused")
    store.ask(chat, "about it", files: [ChatSentFile(id: "f-1", from: 1, to: 24, of: 24)])
    same(store.files(chat).map(\.sent), [true, false, false], "sent")
    store.ask(chat, "edited", below: .some(nil))
    check(store.files(chat)[0].sent && open(data).files(chat) == store.files(chat), "also in another version, and after a restart")
    same(open(data).chat(chat)?.files, 2, "the counts too")
    store.append(ChatMessage(id: "m-50", parent: store.chat(chat)?.leaf, role: .model, at: 5, text: "x", end: .done, given: [ChatGiven(n: 8, file: "f-9", name: "n", pages: 0, from: 0, to: 0)],
                             sources: [12]), chat: chat)
    unlink(store.place(chat, "files.json").path)
    let lost = open(data)
    check(lost.files(chat).isEmpty && lost.chat(chat)?.files == 0, "a lost list")
    same(lost.save(file("f-1"))?.n, 9, "marks of old answers never lead to another file")
    same(lost.add([ChatSource(n: 0, url: "https://z.example/", site: "z.example", title: "", snippet: "", by: .search)], chat: chat).first?.n, 13, "nor to another source")

    // Sources
    let talk = store.new()
    func source(_ url: String, _ by: ChatSource.By = .search) -> ChatSource { ChatSource(n: 77, url: url, site: ChatText.site(url), title: "T", snippet: "S", by: by) }
    same(store.add([source("https://a.example/1"), source("https://b.example/"), source("https://a.example/1")], chat: talk).map(\.n), [1, 2, 1], "numbers in the order of the list")
    same(store.add([source("https://c.example/", .owner), source("https://b.example/")], chat: talk).map(\.n), [3, 2], "a known address keeps its number")
    let long = String(repeating: "a", count: ChatLimit.webText - 1) + "😀 and more"
    let page = store.saveWebPage(ChatPage(url: "https://www.a.example/final", title: " The  title ", text: long), n: 1, chat: talk)
    check(page?.read == true && page?.cut == true && page?.title == "The title" && page?.site == "a.example" && page?.url == "https://www.a.example/final", "a page that was opened")
    same(store.webText(1, chat: talk), String(repeating: "a", count: ChatLimit.webText - 1), "cut, never through a letter")
    same(store.add([source("https://a.example/1"), source("https://www.a.example/final")], chat: talk).map(\.n), [1, 1], "the address before the redirect too")
    same(store.addresses(1, chat: talk).sorted(), ["https://a.example/1", "https://www.a.example/final"], "both addresses of a source are known"); same(store.addresses(99, chat: talk), [], "none of a source that isn't there")
    var dated = source("https://b.example/"); dated.day = "2026-11-03"
    _ = store.add([dated], chat: talk); same(store.sources(talk)[1].day, "2026-11-03", "a day that is heard later")
    dated.day = "2025-01-01"; _ = store.add([dated], chat: talk); same(store.sources(talk)[1].day, "2026-11-03", "the first one stays")
    // The same page in a later search: the longer text and a real title are taken over, never the other way round, and it stays whose it was.
    let place = newData(), fresh = open(place), more = fresh.new()
    var known = source("https://known.example/", .owner); (known.title, known.snippet) = ("known.example", "")
    _ = fresh.add([known], chat: more)
    var fuller = source("https://known.example/"); (fuller.title, fuller.snippet) = ("Known", "One line and one more")
    let taken = fresh.add([fuller], chat: more)[0]
    same([taken.title, taken.snippet, taken.by.rawValue], ["Known", "One line and one more", "owner"], "more of a page that is known"); same(taken.n, 1, "with its number")
    (fuller.title, fuller.snippet) = ("Other", "One line"); same(fresh.add([fuller], chat: more)[0], taken, "less of it changes nothing")
    fresh.ask(more, "x"); same(open(place).sources(more), [taken], "also on the disk")
    check(store.saveWebPage(ChatPage(url: "https://b.example/", title: "", text: "short"), n: 2, chat: talk)?.cut == nil && store.sources(talk)[1].title == "T", "not cut")
    check(store.saveWebPage(ChatPage(url: "", title: "", text: ""), n: 9, chat: talk) == nil && store.webText(9, chat: talk) == nil && store.webText(3, chat: talk) == nil, "no such page")
    pagePictures(store, talk)
    store.ask(talk, "x")
    let again = open(data)
    same(again.webPicture(2, 1, chat: talk)?.base64, "/9j/AQ==", "a picture after a restart"); same(again.sources(talk)[1].pictures?.map(\.alt), ["The kitchen, seen from the door", "", "3"], "what the page says about it too")
    check(again.sources(talk) == store.sources(talk) && again.webText(2, chat: talk) == "short", "after a restart")
    same(again.add([source("https://a.example/1")], chat: talk).map(\.n), [1], "the redirect too")
    let many = again.add((0..<1_200).map { source("https://m.example/\($0)") }, chat: talk)
    check(many.count == 996 && many.last?.n == 999 && again.add([source("https://one.more/")], chat: talk).isEmpty, "at most 999")

    // An older or newer Capiz
    put(["files": [["id": "f-1", "n": 1, "kind": "sheet", "name": "a", "mood": 1], ["id": "f-2"], ["n": 4], "x"], "top": 6, "later": true], store.place(talk, "files.json"))
    let other = open(data)
    check(other.files(talk).map(\.id) == ["f-1"] && other.files(talk)[0].kind == .document && other.files(talk)[0].name == "a", "unknown keys and kinds")
    same(other.save(ChatFile(id: "f-7", chat: talk, n: 0, name: "", kind: .text, size: 0, state: .ready))?.n, 7, "goes on after the highest number")
    check(object(store.place(talk, "files.json"))["later"] as? Bool == true, "an unknown key stays")
}

/// The pictures of page 2. Page 1 has none, source 3 was never opened.
@MainActor private func pagePictures(_ store: ChatStore, _ chat: String) {
    func image(_ n: UInt8) -> ChatImage { ChatImage(mime: "image/jpeg", base64: Data([0xFF, 0xD8, 0xFF, n]).base64EncodedString(), w: 1_200, h: 800) }
    let four = [("The \"kitchen\",\n seen\u{202E} from the door".replacingOccurrences(of: "\"", with: ""), image(1)), ("", image(2)), ("3", image(3)), ("4", image(4))]
    let source = store.saveWebPictures(four, n: 2, chat: chat)
    same(source?.pictures, [ChatSourcePicture(k: 1, alt: "The kitchen, seen from the door", w: 1_200, h: 800), ChatSourcePicture(k: 2, alt: "", w: 1_200, h: 800), ChatSourcePicture(k: 3, alt: "3", w: 1_200, h: 800)], "three pictures, in one line each")
    same(store.webPicture(2, 3, chat: chat), image(3), "one of them")
    check([(2, 0), (2, 4), (1, 1), (9, 1), (-1, 1)].allSatisfy { store.webPicture($0, $1, chat: chat) == nil } && store.webPicture(2, 1, chat: "c-none") == nil, "no others")
    same(store.saveWebPictures([("new", image(9))], n: 2, chat: chat)?.pictures?.count, 3, "a source that has some keeps them"); same(store.webPicture(2, 1, chat: chat), image(1), "the same ones")
    same(store.saveWebPictures([], n: 1, chat: chat)?.pictures, nil, "none"); check(store.saveWebPictures(four, n: 99, chat: chat) == nil, "no such source")
    same(store.saveWebPictures([(String(repeating: "a", count: 999), image(1))], n: 1, chat: chat)?.pictures?.first?.alt.count, ChatLimit.webPictureAlt, "a long text is cut")
    check(store.saveWebPage(ChatPage(url: "https://b.example/", title: "", text: "short"), n: 2, chat: chat)?.pictures?.count == 3, "they stay when the page is opened again")
}
