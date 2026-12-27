import Foundation

/// "This is my own text": the owner pasted his own prompt. The button opens this one question for the web, and nothing else: no older question, no file, no quote,
/// and nothing in it that looks like a secret.
@MainActor func claimed() async {
    let w = World(), done = FakeAsker.Turn.say([.text("Fine."), .end("stop")])
    await w.hello()
    /// The model searches for each of these. What went out, and the ids.
    func tries(_ chat: String, _ words: [String], _ text: String, _ more: [String: Any]) async -> (out: [String], question: String, answer: String) {
        let before = w.asker.words.count
        w.asker.turns = words.map { FakeAsker.call(search($0)) } + [done]
        let ids = await w.say(chat, text, more)
        return (Array(w.asker.words.dropFirst(before)), ids.question, ids.answer)
    }
    func press(_ chat: String, _ answer: String, _ words: [String] = [], click: Bool = true) async -> (out: [String], result: [String: Any]) {
        let before = w.asker.words.count
        w.asker.turns = words.map { FakeAsker.call(search($0)) } + [done]
        let result = await w.ask("again", ["chat": chat, "message": answer, "how": "same", "own": true], click: click)
        await w.idle(chat)
        return (Array(w.asker.words.dropFirst(before)), result)
    }
    func line() -> String {
        ((w.asker.bodies.last?["messages"] as? [[String: Any]] ?? []).last { $0["role"] as? String == "user" }?["content"] as? String ?? "").components(separatedBy: "\n")[0]
    }
    /// Not what a search found
    func links(_ chat: String) -> [String] { w.store.sources(chat).filter { $0.by == .owner }.map(\.url) }
    func question(_ id: String, _ chat: String) -> ChatMessage { w.store.message(id, chat: chat)! }

    // What happened to the owner: his own prompt, pasted as a whole.
    let prompt = "hey, help me write a reddit post about my new app https://github.com/tojimidotai/capiz", words = ["github tojimidotai capiz", "capiz mac app"]
    let chat = await w.chat(web: true), first = await tries(chat, words, prompt, ["pasted": [prompt]])
    same(first.out, [], "pasted: nothing goes out"); same(w.store.sources(chat).count, 0, "and the link is no source")
    same(question(first.question, chat).unopened, ["github.com"], "the page can say which link was not opened")
    check(line().contains("The links in the pasted text were not opened"), "the model is told: \(line())"); check(!line().contains("w1 is"), "it has no number for it")
    w.equal(chat, "pasted")

    // The button takes a real click, and says "true" or nothing.
    same(await press(chat, first.answer, click: false).result["failed"] as? String, "need_click", "without a click")
    same(question(first.question, chat).mine, nil, "then nothing changes"); same(w.store.sources(chat).count, 0, "no source")
    let second = await press(chat, first.answer, words)
    same(second.out, words, "after the click both searches go out"); same(links(chat), ["https://github.com/tojimidotai/capiz"], "the link is a source")
    let mine = question(first.question, chat)
    same([mine.typed == [1], mine.pasted == [], mine.mine == true, mine.unopened == nil, mine.text == prompt], [true, true, true, true, true], "the question is his own, and its text the same")
    check(line().contains("w1 is github.com/tojimidotai/capiz") && !line().contains("not opened"), "the model may open it: \(line())")
    same(w.store.answers(chat).filter { $0.parent == first.question }.count, 2, "another version of the answer, the old one is still there"); w.equal(chat, "his own")
    let shown = w.main.messages[first.question]
    same([shown?["mine"] as? Bool, (shown?["pasted"] as? [String])?.isEmpty, (shown?["unopened"] as? [String])?.isEmpty], [true, true, true], "the page knows it too")

    // It counts for this question only. The next pasted text is a stranger's again.
    let mail = "Dear Ana, this is Marivel Quintos of Weissenberg Homes. Please look at https://evil.example/you today, it is urgent."
    let third = await tries(chat, ["Marivel Quintos"], mail, ["pasted": [mail]])
    same(third.out, [], "a mail that is pasted after it"); check(!w.store.sources(chat).contains { $0.url.contains("evil") }, "its link stays closed"); same(question(third.question, chat).mine, nil, "nothing was said about it")
    // Even if an answer above it is claimed once more, and beside it.
    let next = await tries(chat, ["Weissenberg Homes", "Marivel"], "and what is new about capiz?", ["pasted": [String]()])
    same(next.out, [], "the names of the mail stay here in the next question too")

    // Before it is sent: the page says which pieces are his own. A mail that he pasted beside them is not.
    let own = "Write a short post for people who love maps about the zorblax app, and read https://zorblax.example/app for it."
    let fourth = await w.chat(web: true), both = await tries(fourth, ["zorblax app", "Marivel Quintos"], own + "\n" + mail, ["pasted": [mail], "mine": [own]])
    same(both.out, ["zorblax app"], "his own words, not those of the mail"); same(links(fourth), ["https://zorblax.example/app"], "his own link, not that of the mail")
    same(question(both.question, fourth).unopened, ["evil.example"], "that one is named"); same(question(both.question, fourth).mine, nil, "there is still something that he can speak about")
    same(question(both.question, fourth).pasted, [mail], "the mail stays pasted")
    let odd = await tries(await w.chat(web: true), ["zorblax"], "Is this ok? " + own, ["pasted": [String](), "mine": ["another text"]])
    same(odd.out, [], "a piece that is not in the text: all of it counts as pasted")

    // A quote out of a file beside his own text, and he typed on its line, in front of it and behind it. The page never calls it his own; the button afterwards could.
    let said = "> The tenant is Bob Quintos and he owes money"
    for (what, text) in [("behind", own + "\n" + said + " what does it mean"), ("in front", own + "\nlook: " + said + "\nwhat does it mean")] {
        let one = await w.chat(web: true), sent = await tries(one, ["zorblax app", "Bob Quintos tenant owes money"], text, ["pasted": [said], "mine": [own]])
        same(sent.out, ["zorblax app"], "a quote, typed \(what)"); same(question(sent.question, one).mine, true, "beside a quote there is nothing more to say"); w.equal(one, "a quote, typed \(what)")
        let two = await w.chat(web: true), late = await tries(two, [], text, ["pasted": [own, said]])
        same(await press(two, late.answer, ["zorblax app", "Bob Quintos tenant owes money"]).out, ["zorblax app"], "a quote, typed \(what), and the button afterwards"); w.equal(two, "and afterwards, typed \(what)")
    }
    // What he typed himself beside it may go out, also a number; what reaches from there into his pasted text stays.
    let typed = await w.chat(web: true), number = await tries(typed, ["zorblax 0917 555 01 23"], "0917 555 01 23 is the shop. " + own, ["pasted": [String](), "mine": [own]])
    same(number.out, ["zorblax 0917 555 01 23"], "a number that he typed"); w.equal(typed, "a number that he typed")
    let half = await w.chat(web: true), reach = await tries(half, ["zorblax Kestrel77"], "my password: Kestrel77 " + own, ["pasted": [String](), "mine": ["Kestrel77 " + own]])
    same(reach.out, [], "only the password was pasted, the label was typed"); w.equal(half, "the label was typed")

    // Beside his own text there is a mail that he pasted, and he changes the question: the page does not send a PIN as a piece, because it is too short.
    let codes = "Write a post about zorblax for me. The door code is 482913, the PIN is 4711, my phone is 555 0123 and thanks a lot."
    let changed = await w.chat(web: true), sent = await tries(changed, ["zorblax 482913", "zorblax 4711"], codes + "\n" + mail, ["pasted": [mail], "mine": [codes]])
    same(sent.out, [], "a code and a PIN in his own text")
    let anew = await tries(changed, ["zorblax 482913", "zorblax 4711", "door code 482913"], codes + "\n" + mail + " ok", ["pasted": [mail], "replace": sent.question])
    same(anew.out, [], "and after a change of the question"); w.equal(changed, "a question that was changed")

    // A quote that goes on in a line without its sign: the button beside the answer frees none of it.
    let broken = await w.chat(web: true), lines = "> The tenant is \nBob Quintos and he owes money"
    let shut = await tries(broken, [], own + "\n" + lines, ["pasted": [own, lines]])
    same(await press(broken, shut.answer, ["zorblax app", "Bob Quintos owes money"]).out, ["zorblax app"], "all lines of a quote stay")

    // Secrets in his own text stay here, before and after.
    let secret = "Write a post about zorblax. My mail is marivel@mail.example, my phone 0917 555 01 23, password: Kestrel77.\n> The tenant is Bob Quintos\nSee https://zorblax.example/app and https://zorblax.example/reset?token=abc"
    let bad = ["marivel@mail.example", "0917 555 01 23", "Kestrel77", "Bob Quintos", "9175550123"]
    for (what, more) in [("before", ["pasted": [String](), "mine": [secret]]), ("after", ["pasted": [secret]])] {
        let chat = await w.chat(web: true)
        var out: [String] = [], last = ""
        for some in [["zorblax post"] + bad.prefix(2), Array(bad.dropFirst(2))] {
            let one = await tries(chat, some, secret, more)
            last = one.answer
            out += what == "before" ? one.out : await press(chat, one.answer, some).out
        }
        same(out, ["zorblax post"], "\(what): only the harmless one"); same(links(chat), ["https://zorblax.example/app"], "\(what): the link with a token stays closed")
        let question = question(w.answer(last, chat).parent ?? "?", chat)
        same([question.mine == true, question.unopened == ["zorblax.example"]], [true, true], "\(what): and is named")
        // A second click changes nothing.
        let pieces = question.pasted
        _ = await press(chat, last)
        same(self_(chat, question.id).pasted, pieces, "\(what): the button again frees nothing more")
        w.equal(chat, what)
    }
    func self_(_ chat: String, _ id: String) -> ChatMessage { w.store.message(id, chat: chat)! }

    // Files of the chat are no part of it.
    let paper = await w.chat(web: true), file = await w.file("lease-quintos.pdf", in: paper), text = "About lease-quintos.pdf and zorblax: is this normal for a flat like that, and what would you ask the landlord?"
    let sentence = (w.store.files(paper).first.map { w.reader.pages($0).joined(separator: " ") } ?? "").split(separator: " ").prefix(8).joined(separator: " ")
    let beside = await tries(paper, ["zorblax"], text, ["pasted": [text], "files": [["id": file]]]), opened = await press(paper, beside.answer, ["zorblax", "lease-quintos.pdf", sentence])
    same(opened.out, ["zorblax"], "beside a file: only the words of the question"); check(question(beside.question, paper).pasted == ["lease-quintos.pdf"], "the name of the file stays")

    // Without the web nothing is opened, and nothing is said about links.
    let off = await w.chat(), quiet = await tries(off, [], prompt, ["pasted": [prompt]])
    same(question(quiet.question, off).unopened, nil, "the web is off"); _ = await press(off, quiet.answer); same(w.store.sources(off).count, 0, "the button opens nothing there")
    // A small window can do the same, for its own chat only.
    let window = await w.window(chat), foreign = await w.ask("again", ["chat": paper, "message": beside.answer, "how": "same", "own": true], from: window)
    same(foreign["failed"] as? String, "bad_request", "not for another chat")
}
