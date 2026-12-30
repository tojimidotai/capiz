import Foundation

/// What a page may do, and what it needs for it (threats 3 and 11).
@MainActor func doors() async {
    let w = World()
    await w.hello()
    let chat = await w.chat(web: true)
    w.asker.turns = [FakeAsker.call(search("rules")), .say([.text("Look [w1], see [w9], page [d1 p2], `[w1]` and [here](https://model.example/x)."), .end("stop")])]
    let file = await w.file("lease.pdf", in: chat)
    let ids = await w.say(chat, "Compare https://typed.example/a with it", ["files": [["id": file]]])
    w.store.saveWebPictures([("The kitchen", ChatImage(mime: "image/jpeg", base64: "/9j/4AAQ", w: 1_200, h: 800))], n: 1, chat: chat)
    let elsewhere = await w.chat(); await w.say(elsewhere, "Something else"); await w.open(chat)

    // Every command of the contract, in every form that the contract names: an answer of its shape, or a code that is one of ours.
    // Before that the same one without a click, if it needs one.
    let small = await w.window(chat)
    var tried = Set<String>()
    for (name, command) in Contract.read("commands.json", as: [String: [String: Any]].self).sorted(by: { ($0.key == "chat.delete" ? "z" : $0.key) < ($1.key == "chat.delete" ? "z" : $1.key) }) {
        for example in command["examples"] as? [[String: Any]] ?? [] {
            var body = Contract.expand(example["with"] ?? [:]) as! [String: Any]
            let isWindow = command["from"] as? String == "window", page = isWindow ? small : w.main
            if body["chat"] is String { body["chat"] = name == "chat.delete" ? elsewhere : chat }
            if body["message"] != nil { body["message"] = ids.answer }
            if body["replace"] != nil { body["replace"] = ids.question }
            if body["file"] != nil { body["file"] = file }
            if let list = body["files"] as? [[String: Any]] { body["files"] = list.prefix(1).map { $0.merging(["id": file]) { $1 } } }
            if body["n"] != nil { body["n"] = 1 }
            if body["page"] != nil { body["page"] = 2 }                     // the file of the test has three
            let gate = ChatRule.gate(name, body), short = String(name.dropFirst(5))
            if gate != .none {
                let marks = took().count
                same(await w.ask(short, body, from: page, click: false)["failed"] as? String, "need_click", "\(name) without a click"); same(took().count, 0, "\(name): nothing happened (\(marks))")
            }
            let got = await w.ask(short, body, from: page)
            tried.insert(name)
            for id in w.center.runs.keys { await w.idle(id) }
            if let code = got["failed"] as? String {
                let known = ["chat.more", "chat.window.open", "chat.window.set", "chat.window.main", "chat.file.scan", "chat.file.remove", "chat.delete", "chat.voice.read", "chat.voice.listen", "chat.file.page", "chat.set"]
                check(ChatErrorCode(rawValue: code) != nil && (known.contains(name) || body["small"] != nil), "\(name) \(text(body).prefix(120)): \(code)")
            } else if let want = Contract.expand(example["answer"] ?? NSNull()) as? [String: Any], example["window"] as? Bool != true {
                check(Set(want.keys).subtracting(["cut", "passage", "memory"]).isSubset(of: Set(got.keys)), "\(name) answers \(got.keys.sorted()), the contract has \(want.keys.sorted())")
            }
        }
    }
    same(Set(ChatRule.all.keys).subtracting(tried), [], "every command was tried")

    // One click is for one thing
    w.clicks = 1; w.here = true
    var answers: [String?] = []
    for _ in 0..<2 { w.bridge.handle("chat.copy", ["op": "chat.copy", "text": "x"], from: w.main.outlet) { answers.append($1) } }
    await until { answers.count == 2 }
    let needs = ChatRule.gate("chat.set", ["chat": chat, "web": true])
    same(needs, .click, "turning the web on needs a click")
    answers = []; w.clicks = 1
    for _ in 0..<2 { w.bridge.handle("chat.set", ["op": "chat.set", "chat": chat, "web": true], from: w.main.outlet) { answers.append($1) } }
    await until { answers.count == 2 }
    same(answers.compactMap { $0 }, ["need_click"], "one click, two commands")

    // Wrong ones
    for (name, body) in [("nothing", [:]), ("open", ["chat": 7]), ("open", ["chat": chat, "more": true]), ("send", ["chat": "../../x", "text": "x"]), ("send", ["chat": chat, "text": String(repeating: "x", count: ChatLimit.text + 1)]),
                         ("set", ["chat": chat, "draft": ["a": ["b": ["c": ["d": ["e": 1]]]]]]), ("copy", ["text": String(repeating: "x", count: ChatLimit.requestWithoutPaste)])] as [(String, [String: Any])] {
        same(await w.ask(name, body)["failed"] as? String, "bad_request", "refused: \(name)")
    }
    check(ChatBridge.isSmall(["op": "x", "base64": String(repeating: "A", count: 27 << 20)]) && !ChatBridge.isSmall(["op": "x", "base64": String(repeating: "A", count: 31 << 20)]), "a pasted picture has its own limit")
    check(!Log.lines.contains { $0.contains("typed.example") || $0.contains("rules") || $0.contains("Compare") }, "no text in the log")
    w.bridge.readOnly = { true }
    same(await w.ask("open", ["chat": chat])["failed"] as? String, "not_now", "read-only"); check(await w.ask("hello")["v"] as? Int == 1, "but hello")
    w.bridge.readOnly = { false }
}

@MainActor func links() async {
    let w = World()
    await w.hello()
    let chat = await w.chat(web: true)
    w.asker.turns = [FakeAsker.call(search("rules"), openPage(3)), .say([.text("See [w3] and [w9, w4], not [w1]. Not `[w1]`.\n```\n[w1]\n```"), .end("stop")])]
    let mail = "Dear reader,\nplease write to mailto:pay@evil.example?body=now today."
    let ids = await w.say(chat, "Compare https://typed.example/a and https://bare.example, please\n" + mail, ["pasted": [mail]])
    let long = "https://model.example/?q=" + String(repeating: "secret", count: 120)

    /// Threat 3: what the desk is asked, and with which address. The desk itself asks for every foreign address (`ExternalOpener`).
    for (url, asks, what) in [("https://www.one.example/deposit", false, "a source"), ("https://typed.example/a", false, "typed by the owner"), ("https://bare.example/", false, "typed without the slash"),
                              ("mailto:pay@evil.example?body=now", true, "in a text that the owner pasted"),
                              ("https://model.example/x", false, "of the model, short: the opener asks"), (long, true, "of the model, long"), ("mailto:someone@example.com?body=secret", true, "a mail")] {
        let before = w.desk.questions.count
        w.desk.says = true
        same(await w.ask("link", ["chat": chat, "url": url])["opened"] as? Bool, true, what); same(w.desk.links.last, url, "\(what): opened")
        same(w.desk.questions.count - before, asks ? 1 : 0, "\(what): questions")
        if asks {
            check(w.desk.questions.last?.message.contains(url) == true, "\(what): with the whole address")
            let count = w.desk.links.count
            w.desk.says = false
            same(await w.ask("link", ["chat": chat, "url": url])["opened"] as? Bool, false, "\(what): no"); same(w.desk.links.count, count, "\(what): then it stays closed")
        }
    }
    check(took().allSatisfy { $0 != "desk.openLink quiet" }, "the log may name the address, only one of a temporary chat stays out of it")
    // What the stand-in of the desk can't show: the real opener asks for every one of these, also for a source.
    for url in ["https://www.one.example/deposit", "https://typed.example/a", "https://model.example/x"] {
        if case .confirm = ExternalOpenPolicy.afterLookup(url: URL(string: url)!, .publicOnly) { good += 1 } else { check(false, "the opener does not ask for \(url)") }
    }
    for url in ["file:///etc/hosts", "javascript:alert(1)", "hermes-studio://app/x", "data:text/html,x", "omlx://x"] { same(await w.ask("link", ["chat": chat, "url": url])["failed"] as? String, "bad_request", url) }
    w.desk.says = true

    // Marks as words, only those that are true
    _ = await w.ask("copy", ["chat": chat, "message": ids.answer])
    // Whether an address the owner typed was in the request is for `ChatRequest` to say.
    let copied = w.desk.copied.last ?? "", typed = w.answer(ids.answer, chat).sources?.contains(1) == true ? "typed.example" : "source not found"
    check(copied.hasPrefix("See (one.example) and (source not found; two.example), not (\(typed)). Not `[w1]`.\n```\n[w1]\n```"), "copied: \(copied)")
    _ = await w.ask("save", ["chat": chat])
    let saved = w.desk.saved.last
    same(saved?.name, "Compare https---typed.example-a and https---bare.example, pl.md", "a name without slashes")
    check(saved?.text.contains("## You") == true && saved?.text.contains("<https://www.one.example/deposit>") == true && saved?.text.contains("(one.example)") == true, "saved: \(saved?.text ?? "")")
    w.desk.saves = nil; same(await w.ask("save", ["chat": chat])["saved"] as? Bool, false, "cancelled")
    w.desk.saves = .failure(ChatError(.no_space)); same(await w.ask("save", ["chat": chat])["failed"] as? String, "no_space", "no room")

    // Colours and sizes are for the page. Outside only the words count, but the rest of the Markdown stays, and so does code.
    let rich = await w.chat(web: true), drawing = "```mermaid\npie\n  \"<b>A</b> <u>x</u>\" : 3\n```", table = "| Year | Rent |\n| --- | --- |\n| 2025 | **2,300** |"
    w.web.pages["https://two.example/back?id=7"] = .success(FakeWeb.kitchen)
    w.asker.turns = [FakeAsker.call(search("rules")), FakeAsker.call(openPage(3)),
                     .say([.text("<font color=\"red\">Two <mark>months</mark></font> [w2], 10<sup>2</sup> <small>days</small>.\n\n[w3 i1]\n\nThe hall: [w3 i3], [w3 i9].\n\n\(table)\n\n\(drawing)"), .end("stop")])]
    let full = await w.say(rich, "Is <mark>this</mark> https://typed.example/a <font color=red>red</font>?"), words = "Two months (one.example), 10² days.\n\n(picture: The kitchen, two.example)\n\nThe hall: (picture, two.example), (two.example).\n\n\(table)\n\n\(drawing)"
    _ = await w.ask("copy", ["chat": rich, "message": full.answer]); same(w.desk.copied.last, words, "copied without the tags")
    _ = await w.ask("copy", ["chat": rich, "message": full.question]); same(w.desk.copied.last, "Is <mark>this</mark> https://typed.example/a <font color=red>red</font>?", "the owner's own words as he wrote them")
    same(w.store.chat(rich)?.title, "Is <mark>this</mark> https://typed.example/a <font color=red", "the title has the owner's words as they are, also a tag")
    w.desk.saves = .success(())
    _ = await w.ask("save", ["chat": rich])
    let file = w.desk.saved.last?.text ?? ""
    check(file.hasPrefix("# Is <mark>this</mark> https://typed.example/a <font color=red\n") && file.contains("## Answer\n") && file.contains(words + "\n") && file.contains("- two.example: <https://two.example/back?id=7>"), "saved: \(file)")
    check(!text(w.main.outlet.events("message").last ?? [:]).contains("&lt;") && text(w.main.outlet.events("message").last ?? [:]).contains("<mark>months"), "the page gets the answer as it is")

    // Files: only harmless kinds go to their app
    _ = took()
    for (name, app) in [("lease.pdf", true), ("photo.png", true), ("script.command", false), ("page.html", false), ("notes.txt", false), ("run.sh", false)] {
        let file = await w.file(name, in: chat); _ = took()
        _ = await w.ask("file.open", ["chat": chat, "file": file])
        same(took(), [app ? "desk.openFile \(name)" : "desk.showFile \(name)"], "open \(name)")
    }

    // A page with its passage, a source with its text
    let lease = w.store.files(chat).first { $0.name == "lease.pdf" }!.id, page = await w.ask("file.page", ["chat": chat, "file": lease, "page": 3, "near": "a security deposit of 7,350"])
    let span = page["passage"] as? [Int] ?? [], all = page["text"] as? String ?? ""
    check(span.count == 2 && (all as NSString).substring(with: NSRange(location: span[0], length: span[1])).contains("7,350"), "the passage: \(page)")
    same(await w.ask("file.page", ["chat": chat, "file": lease, "page": 4])["failed"] as? String, "not_now", "a page that it does not have")
    w.reader.texts["long.txt"] = [String(repeating: "Many words. ", count: 30_000) + "\nThe wanted needle 😀 stands here.\n" + String(repeating: "More words. ", count: 30_000)]
    let huge = await w.file("long.txt", in: chat), near = await w.ask("file.page", ["chat": chat, "file": huge, "near": "wanted needle"]), part = near["text"] as? String ?? "", at = near["passage"] as? [Int] ?? [0, 0]
    check(part.utf16.count <= ChatLimit.pageText && near["cut"] as? Bool == true && (part as NSString).substring(with: NSRange(location: at[0], length: at[1])).contains("wanted needle 😀"), "the part around the passage: \(part.utf16.count) \(at)")
    same(await w.ask("web.page", ["chat": chat, "n": 99])["failed"] as? String, "gone", "a source that is not there")

    // Questions before something is gone
    w.desk.says = false
    same(await w.ask("delete", ["chat": chat])["removed"] as? Bool, false, "no is no"); check(w.store.chat(chat) != nil, "still there")
    check(w.desk.questions.last?.message.contains("oMLX may keep parts of this chat") == true, "it says what is left behind")
    w.desk.says = true
}
