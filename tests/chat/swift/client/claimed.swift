import Foundation

// "This is my own text" (`ChatWall.kept`): what stays on this Mac all the same, and what must not be held back in an ordinary prompt. Everything here is made up.

func testClaimed() {
    func kept(_ text: String, _ names: [String] = []) -> [String] {
        let found = ChatWall.kept(in: text, names: names) ?? ["too many"]
        check(found.allSatisfy { text.contains($0) }, "each stands in the text as it is: \(found)")
        return found
    }
    // One private thing in the middle of a prompt.
    for (text, piece) in [
        ("Write to anna.zimmermann@mail.example about it.", "anna.zimmermann@mail.example"), ("(anna@mail.example)", "anna@mail.example"), ("mailto:anna@mail.example now", "mailto:anna@mail.example"),
        ("call 0917 555 01 23 today", "0917 555 01 23"), ("call +49 (30) 555-01-23 today", "+49 (30) 555-01-23"), ("call 0917\u{2013}555\u{2013}0123 or", "0917\u{2013}555\u{2013}0123"), ("call 0917\u{202F}555\u{2009}0123 or", "0917\u{202F}555\u{2009}0123"), ("card 4111 1111 1111 1111, please", "4111 1111 1111 1111"),
        ("born 12.03.1985 in", "12.03.1985"), ("born 1985-03-12 in", "1985-03-12"), ("to DE44 5001 0517 5407 3249 31 now", "DE44 5001 0517 5407 3249 31"), ("to GB29 NWBK 6016 1331 9268 19 now", "GB29 NWBK 6016 1331 9268 19"),
        ("password: hunter2 is", "hunter2"), ("Password = \"correct-horse\" and", "correct-horse"), ("the PIN is 4711.", "4711."), ("**API key:** `zorblax-nine`", "zorblax-nine"), ("my passcode is Zebra99", "Zebra99"),
        ("use sk-proj-9fK2xQ7LmZ3aTb8 here", "sk-proj-9fK2xQ7LmZ3aTb8"), ("OPENAI_KEY=9fK2xQ7LmZ3aTb8", "OPENAI_KEY=9fK2xQ7LmZ3aTb8"), ("commit 5288e18404419e74 is", "5288e18404419e74"),
        ("id 3f2a9c1e-77b0-4c1d-9e55-0c5b6f2b7d10 is", "3f2a9c1e-77b0-4c1d-9e55-0c5b6f2b7d10"), ("customer 1234567890 is", "1234567890"),
        ("see https://papers.example/s/9fK2xQ7LmZ3a for it", "https://papers.example/s/9fK2xQ7LmZ3a"), ("open https://shop.example/reset?token=abc please", "https://shop.example/reset?token=abc"),
        ("open https://anna:pw@shop.example/x please", "https://anna:pw@shop.example/x"),
        ("Look:\n> The Tenant is Anna Zimmermann\nIs that ok?", "> The Tenant is Anna Zimmermann"), ("Look:\n  > indented\nok?", "> indented")
    ] { check(kept(text).contains(piece), "\(text): \(piece) stays, not \(kept(text))") }
    same(kept("About lease Zimmermann.pdf: is it ok?", ["lease Zimmermann.pdf", "", "other.pdf"]), ["lease Zimmermann.pdf"], "the name of a file of this chat")

    // An ordinary prompt, also a long one that another model wrote.
    for text in [
        "hey, help me write a reddit post about my new app https://github.com/tojimidotai/capiz",
        "Role: You are a senior marketing writer.\n\n## Goal\nWrite a Reddit post for r/macapps about Capiz (https://github.com/tojimidotai/capiz).\n\n## Rules\n1. Max. 250 words.\n2. No hype, no emoji.\n- Mention macOS 26.2, Apple silicon and version 0.4.0.\n- Compare with LM Studio, ChatGPT and Ollama.\n\nReturn a title and a body.",
        "Refactor evaluateJavaScriptAsync and NSAttributedStringKey in README.md and build.sh, with max_tokens = 4096 and utf8_general_ci.",
        "token: string, password is required, the secret of a good pin", "https://www.youtube.com/watch?v=abc and https://x.com/someone/status/1234567890123456789", "Between 2024 and 2026 the price went from $1,200 to $950."
    ] { same(kept(text), [], "nothing private: \(text.prefix(60))") }

    // An address stays whole: without the number in it, it would be another one.
    same(kept("see https://news.example/2026/12/27/story now"), [], "a day in an address")
    // Too much of it is a list of customers, and no prompt.
    let many = (0..<150).map { "name\($0)@mail.example" }.joined(separator: "\n")
    check(ChatWall.kept(in: many, names: []) == nil, "150 addresses: all of it stays")
    check(ChatWall.kept(in: (0..<60).map { "name\($0)@mail.example" }.joined(separator: "\n"), names: [])?.count == 60, "60 are found one by one")

    // The longest question there can be must not stop the app.
    for (what, line) in [("words", "Please write a friendly post about the new app and its features. "), ("codes", "9fK2xQ7LmZ3a "), ("digits", "1 2 3 "), ("signs", "((((((((((("), ("names", "evaluateJavaScriptAsync "), ("dots", "a.b.c.d.e."), ("at", "a@a@a@"), ("addresses", "https://a.example/b ")] {
        let text = String(String(repeating: line, count: ChatLimit.text / line.count + 1).prefix(ChatLimit.text)), began = Date()
        _ = ChatWall.kept(in: text, names: ["lease.pdf"])
        let took = Date().timeIntervalSince(began)
        check(took < 2, "200,000 letters of \(what) take \(String(format: "%.2f", took)) s")
        print("  kept, \(what): \(Int(took * 1_000)) ms")
    }
}
