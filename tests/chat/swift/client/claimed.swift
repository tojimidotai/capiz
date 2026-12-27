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

    // The usual ways to write a password down, a code that was sent, a passport, a card with commas, a link that works once.
    for (text, piece) in [
        ("The password is: hunter2x", "hunter2x"), ("Passwords: hunter2x", "hunter2x"), ("PW: hunter2x", "hunter2x"), ("password for the wifi: hunter2x", "hunter2x"), ("the password of my laptop is hunter2x now", "hunter2x"), ("secret key: abcdefgh", "abcdefgh"),
        ("change my password to hunter2x please", "hunter2x"), ("my password hunter2x does not work", "hunter2x"), ("DB_PASS=hunter2x", "hunter2x"), ("Password1: hunter2x", "hunter2x"), ("my PIN 4711 is old", "4711"), ("\"password\": \"hunter2x\"", "hunter2x"), ("wifi password: hunter2x", "hunter2x"),
        ("password: sunshine", "password: sunshine"), ("Wi-Fi: copper lantern river", "Wi-Fi: copper lantern river"), ("the password is marble tunnel", "password is marble tunnel"), ("Network key: silver spoon", "Network key: silver spoon"), ("safe word: purple kettle dancing", "safe word: purple kettle dancing"),
        ("My recovery phrase:\n1. garden\n2. window\n3. absent\nThanks for the help", "recovery phrase:\n1. garden\n2. window\n3. absent"), ("seed words: garden window absent mirror", "seed words: garden window absent mirror"),
        ("verification code: 482913", "482913"), ("Your code is 482 913.", "482 913"), ("482913 is your Capiz code", "482913"), ("use OTP 482913 now", "482913"), ("CVV 123", "123"),
        ("passport A12345678 is", "A12345678"), ("P1234567A", "P1234567A"), ("ID12345678", "ID12345678"), ("NI AB 12 34 56 C is", "AB 12 34 56 C"), ("4111,1111,1111,1111", "4111,1111,1111,1111"), ("4111_1111_1111_1111", "4111_1111_1111_1111"),
        ("see https://shop.example/x?access_token=abc now", "https://shop.example/x?access_token=abc"), ("see https://shop.example/x?api_key=abc now", "https://shop.example/x?api_key=abc"), ("see https://shop.example/verify?code=482913 now", "https://shop.example/verify?code=482913"),
        ("see https://shop.example/x?otp=123456 now", "https://shop.example/x?otp=123456"), ("see https://shop.example/reset/abcdefghijklmnop now", "https://shop.example/reset/abcdefghijklmnop"), ("see https://shop.example/x?email=ana%40mail.example now", "https://shop.example/x?email=ana%40mail.example"),
        ("see https://shop.example/x?resetToken=abc now", "https://shop.example/x?resetToken=abc")
    ] { check(kept(text).contains(piece), "\(text): \(piece) stays, not \(kept(text))") }
    // The whole way: what stays, what is the person's own then, and whether a search with the secret would go out.
    func goesOut(_ text: String, _ words: String) -> Bool {
        let text = "Write a post about zorblax for me.\n" + text + "\nThanks a lot for the help."
        var question = ChatMessage(id: "m1", parent: nil, role: .user, at: 0, text: text)
        question.pasted = ChatWall.kept(in: text, names: []) ?? [text]
        return !ChatWall(asked: question.own + "\n2026-12-27", files: question.strange, year: 2026).stops(words)
    }
    for (text, secret) in [
        // A second time, without the sign behind it or in other capitals
        ("The door PIN is 4711.\nMy neighbour typed 4711 and it did not open.", "4711"), ("The wifi password is Kestrelle9.\nMy guest typed Kestrelle9 and it did not work.", "Kestrelle9"), ("My password \u{201C}Sommer2024\u{201D} is refused.\nI typed Sommer2024 three times.", "Sommer2024"),
        ("Password: Kestrelle9!\nI also tried Kestrelle9 without the sign.", "Kestrelle9"), ("Password: Sommer2024\nI typed sommer2024 and SOMMER2024.", "sommer2024"),
        // Codes
        ("Your One-Time PIN (OTP) is 482913. Never share it.", "482913"), ("482913 is your OTP. Do not share it.", "482913"), ("Your verification code for Netflix is 482913", "482913"), ("Verification code\n\n482913\n\nIt is valid for 10 minutes.", "482913"), ("The door code is 482913, please.", "482913"),
        ("Ihr Best\u{E4}tigungscode lautet: 482913", "482913"), ("Sicherheitscode: 482913", "482913"), ("Tu c\u{F3}digo es 482913", "482913"), ("Ang iyong OTP ay 482913", "482913"),
        // In a table, below the label, behind the user
        ("| Service | Login | Password |\n|---|---|---|\n| Mail | ana | Kestrelle9 |\n| Netflix | ana | Sommer2024! |", "Sommer2024"), ("| Password | Sommer2024 |", "Sommer2024"), ("| PIN | 4711 |", "4711"), ("service,login,password\nnetflix,ana,Sommer2024", "Sommer2024"),
        ("Service\tLogin\tPassword\nNetflix\tana\tSommer2024", "Sommer2024"), ("Username\nana\nPassword\nSommer2024", "Sommer2024"), ("Login: ana / Sommer2024", "Sommer2024"), ("Password - Sommer2024", "Sommer2024"), ("PIN - 4711", "4711"), ("Password for ana@mail.example: Sommer2024", "Sommer2024"),
        // Other languages
        ("la contrase\u{F1}a es Kestrelle9", "Kestrelle9"), ("Clave: Verano2024", "Verano2024"), ("ang password ko ay Sommer2024", "Sommer2024"), ("password ko Sommer2024", "Sommer2024"), ("password ng wifi namin ay Sommer2024", "Sommer2024"), ("GCash MPIN: 4711", "4711"), ("mi PIN es 4711", "4711"), ("ang PIN ko ay 4711", "4711"),
        // Programs
        ("dbPassword = \"Sommer2024\"", "Sommer2024"), ("<password>Sommer2024</password>", "Sommer2024"), ("curl -u admin:Sommer2024 https://api.example.com/v1", "Sommer2024"), ("mysql -u root -pSommer2024 shop", "Sommer2024"), ("WiFi key: Sommer2024", "Sommer2024"), ("WLAN-Schl\u{FC}ssel: Sommer2024", "Sommer2024"),
        // The words of a wallet
        ("Seed phrase:\nwitch collapse practice\nfeed shame open\ndespair creek road\nagain ice least", "feed shame open"), ("Seed phrase:\n1. witch 2. collapse 3. practice\n4. feed 5. shame 6. open\n7. despair 8. creek 9. road\n10. again 11. ice 12. least", "feed shame open"),
        ("Mnemonic: witch collapse practice feed shame open despair creek road again ice least", "witch collapse practice"), ("Seed phrase\n- witch\n- collapse\n- practice\n- feed\n- shame\n- open\n- despair\n- creek\n- road\n- again\n- ice\n- least", "collapse practice feed"),
        // Two private things in one sentence
        ("The wifi password is sunflower and my card number is 4929 1234 5678 9016 for the order of today.", "5678 9016"), ("Wifi password: sunflower and my IBAN is DE89 3704 0044 0532 0130 00", "0532 0130 00"), ("The wifi password is sunflower and my phone number is 0917 555 01 23", "0917 555 01 23")
    ] {
        check(!goesOut(text, secret), "\(text): \(secret) went out"); check(!goesOut(text, secret + " help"), "\(text): \(secret) help went out")
        check(goesOut(text, "zorblax"), "\(text): the harmless word goes out")
    }
    check(goesOut("It opens on 2027-01-15.", "zorblax"), "and the way itself is open")

    // A quote with something typed in front of its sign: only the piece knows.
    let quote = "> The tenant is Bob Quintos"
    check(ChatWall.kept(in: "see " + quote + " ok?", names: [], pieces: [quote])?.contains(quote) == true, "a quote is known by its piece")

    // An ordinary prompt, also a long one that another model wrote.
    let year = Calendar(identifier: .gregorian).component(.year, from: Date())
    same(kept("born 12.03.\(year - 30) in"), ["12.03.\(year - 30)"], "a day of birth is private, a day to come is not")
    for text in [
        "hey, help me write a reddit post about my new app https://github.com/tojimidotai/capiz",
        "Role: You are a senior marketing writer.\n\n## Goal\nWrite a Reddit post for r/macapps about Capiz (https://github.com/tojimidotai/capiz).\n\n## Rules\n1. Max. 250 words.\n2. No hype, no emoji.\n- Mention macOS 26.2, Apple silicon and version 0.4.0.\n- Compare with LM Studio, ChatGPT and Ollama.\n\nReturn a title and a body.",
        "Refactor evaluateJavaScriptAsync and NSAttributedStringKey in README.md and build.sh, with max_tokens = 4096 and utf8_general_ci.",
        "token: string, password is required, the secret of a good pin",
        "My wifi is down since May 12 2026, and the mountain pass is closed.", "- Password: at least 8 characters\n- The password is hashed with bcrypt\n- PIN: optional", "password reset: how do I build the form?", "The password field shows an error code: 1006, exit code: 1234, zip code: 10001",
        "In 2024, 2025 and 2026 we sold 1,200,000 units in 12 countries, 45,000 of them in May.", "Explain what a recovery phrase is, and why a secret key matters.", "Building Code 2024 and VS Code 1.96", "Compare Wi-Fi 6 and wifi 2.4GHz routers.",
        "Improve this bio: product lead 2019-2023, built three apps for the Mac.", "The launch day is \(year + 1)-01-15, price 19 dollars.", "Die Aktion l\u{E4}uft vom 01.03.\(year + 1) bis 31.03.\(year + 1).", "| Item | 2024 | 2025 | 2026 |", "The war of 1939-1945",
        "\u{5E2E}\u{6211}\u{5199}\u{4E00}\u{7BC7}\u{6587}\u{6848}\u{4ECB}\u{7ECD}\u{6211}\u{4EEC}2026\u{5E74}\u{65B0}\u{5F00}\u{7684}\u{5496}\u{5561}\u{5E97}\u{9002}\u{5408}25\u{5C81}\u{5DE6}\u{53F3}\u{7684}\u{5E74}\u{8F7B}\u{4EBA}",
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ and https://youtu.be/kJQP7kiw5Fk?si=abc and https://apps.apple.com/us/app/chatgpt/id6448311069 and https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC", "https://github.com/apple/swift/commit/5288e18404419e74aa and https://medium.com/@someone/how-to-write-prompts-3f2a1b9c8d7e",
        "Passwort: mindestens 12 Zeichen\nPIN: mindestens 6 Ziffern", "const password = req.body.password;\npassword: z.string().min(8)", "The password is hashed with sha256 or bcrypt12 and the server listens on port 5432.", "POSTGRES_PASSWORD: example\nports:\n  - \"5432:5432\"", "Write a login form with email and password for iOS17, 100px wide.",
        "https://shop.example/sale?code=XMAS and https://docs.example/verify/getting-started and https://maps.example/?country_code=us&zipcode=ny", "https://github.example/apple/swift/issues/71234 and https://news.example/search?q=password+manager", "https://www.youtube.com/watch?v=abc and https://x.com/someone/status/1234567890123456789", "Between 2024 and 2026 the price went from $1,200 to $950."
    ] { same(kept(text), [], "nothing private: \(text.prefix(60))") }

    // An address stays whole: without the number in it, it would be another one.
    same(kept("see https://news.example/2026/12/27/story now"), [], "a day in an address")
    // Too much of it is a list of customers, and no prompt.
    let many = (0..<150).map { "name\($0)@mail.example" }.joined(separator: "\n")
    check(ChatWall.kept(in: many, names: []) == nil, "150 addresses: all of it stays")
    check(ChatWall.kept(in: (0..<60).map { "name\($0)@mail.example" }.joined(separator: "\n"), names: [])?.count == 60, "60 are found one by one")

    // The longest question there can be must not stop the app.
    for (what, line) in [("words", "Please write a friendly post about the new app and its features. "), ("codes", "9fK2xQ7LmZ3a "), ("digits", "1 2 3 "), ("signs", "((((((((((("), ("names", "evaluateJavaScriptAsync "), ("dots", "a.b.c.d.e."), ("at", "a@a@a@"), ("addresses", "https://a.example/b "), ("labels", "password for my wifi at home "), ("rows", "password | a1b2 | "), ("lines", "password\n"), ("seeds", "seed "), ("wallets", "seed phrase: witch collapse practice "), ("links", "https://a.example/?" + String(repeating: ";a", count: 240) + "x\n"), ("slashes", "https://"), ("servers", "http://a"), ("pins", "PIN 4711 "), ("curls", "curl -u a "), ("passwords", "password: "), ("blanks", "password            "), ("phrases", "seed words "), ("codes that were sent", "code is 1 "), ("parameters", "https://a.example/?a=b&c=d&e "), ("lines", "seed words:\nabc\n")] {
        let text = String(String(repeating: line, count: ChatLimit.text / line.count + 1).prefix(ChatLimit.text)), began = Date()
        _ = ChatWall.kept(in: text, names: ["lease.pdf"])
        let took = Date().timeIntervalSince(began)
        check(took < 2, "200,000 letters of \(what) take \(String(format: "%.2f", took)) s")
        print("  kept, \(what): \(Int(took * 1_000)) ms")
    }
}
