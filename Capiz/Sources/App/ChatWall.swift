import Foundation

/// The silent wall in front of every search (part G, A3 of the plan). The model picks the words, and a page or a file can have told it which ones. Nobody is
/// asked, so what is in doubt is not sent. Pure, any thread.
///
/// Looking for private words is not enough: there are too many ways to write a name. So once a stranger's text or a private one is in the chat, only words go
/// out that are known to be harmless. What no wall can stop: ordinary words that were agreed on ("red" for yes), and what the choice of the next page tells its
/// owner. Both carry very little.
struct ChatWall {
    var asked = ""                          // the question that is answered now and its day, only what the owner wrote himself. What stands here may go out
    var files: [String] = []                // texts and names of files, and all that was pasted, also into this question
    var talk: [String] = []                 // the owner's older questions, only what he wrote himself
    var asks: [String] = []                 // those of `talk` that were typed while the web was on: their words could have been searched then
    var said: [String] = []                 // older answers. Beside a picture they count as files: they tell what stands in it
    var web: [String] = []                  // what strangers wrote: titles, snippets and pages of this chat
    var gone: [String] = []                 // the searches of this chat that were sent, whether or not they found something. The search service has them, so they are no secret from it
    var tried: [String] = []                // all searches in their order, also those of which nobody knows whether they arrived
    var blind = false                       // the model sees pictures, and nobody here knows what stands in them
    var year = Calendar(identifier: .gregorian).component(.year, from: Date())

    /// Whether these search words stay here.
    func stops(_ words: String) -> Bool {
        var wall = self
        wall.asked = ChatText.even(asked)                       // "10 µF", "2½ cups": in the same form as the search
        return wall.isPrivate(words)
    }

    private func isPrivate(_ words: String) -> Bool {
        let query = ChatFolded(words), mine = ChatKnown([asked]), free = ChatKnown([asked] + gone), parts = ChatWall.parts(words)
        // Beside a file, a picture or a pasted text there are no public names: each word is looked at as it stands.
        let isStrict = blind || !files.isEmpty, names = isStrict ? ChatNames() : ChatNames(asks: asks, sent: [asked] + gone)
        guard !query.words.isEmpty, !signs(parts, mine, names) else { return true }
        let own = (files + (blind ? said : [])).map { ChatFolded($0) }, older = talk.map { ChatFolded($0) }, answers = said.map { ChatFolded($0) }

        // Phone numbers, card numbers, IBANs
        for run in query.runs where run.count >= 7 && !mine.has(number: run) {
            if query.apart(from: run, mine) >= 7 || (own + older + answers).contains(where: { $0.has(number: run) }) { return true }
        }
        // An older question can be asked again in other words, a file can't: there four words in a row are enough.
        if own.contains(where: { query.shares(4, with: $0) { $0.count >= 14 && !free.holds($0) } }) { return true }
        if (older + answers).contains(where: { query.shares(6, with: $0) { !free.holds($0) } }) { return true }

        // The first question, and no file: a page can ask for whatever it wants, there is nothing here that the owner did not just ask himself.
        guard isStrict || talk.contains(where: { $0.contains { $0.isLetter || $0.isNumber } }) else { return false }
        guard isStrict || !web.isEmpty else { return keys(query, older, free) }
        // Signs that are no letters here, but for a reader: flags, Braille, Morse. And an address that was spelled out.
        if words.unicodeScalars.contains(where: { ChatWall.isDrawn($0) && !asked.unicodeScalars.contains($0) }) || parts.filter({ ChatFolded($0).letters.isEmpty && !asked.contains($0) }).count > 1 { return true }
        if words.range(of: #"\bdot\W+(com|net|org|info|biz|io|co|ph|xyz|site|online|shop|top|club|app|dev|example)\b"#, options: [.regularExpression, .caseInsensitive]) != nil, !free.has(Array("dot".utf8)) { return true }

        // Public names are no secret, wherever they stand in the older questions.
        let open = older.map { names.taken(out: $0) }
        let seen = ChatKnown(web), secrets = ChatSecrets(own, open.map(\.rest), answers, (files + talk).compactMap(ChatFolded.init(sound:)), free, seen, open.flatMap(\.names))
        // All that the older questions say was asked again, or it is everyday words.
        if !isStrict, secrets.isEmpty { return false }
        // Digits and names in the letters of another language, though the owner asks in ours
        func isOther(_ sign: Unicode.Scalar) -> Bool { sign.value > 0x36F && sign.properties.isAlphabetic && !(0x1E00...0x1EFF).contains(sign.value) }
        if words.unicodeScalars.contains(where: isOther), !asked.unicodeScalars.contains(where: isOther) { return true }
        // How a name that stands there is written in our letters, nobody here knows for sure: "Yamada Taro". The other words are looked up as always.
        let isUnsure = talk.contains { $0.unicodeScalars.contains(where: isOther) }
        // "rent rent rent law law": counted words are a number.
        let all = query.words.map { Array(query.letters[$0.place]) }, question = ChatFolded(asked), often = Dictionary(grouping: question.words, by: { Array(question.letters[$0.place]) })
        if Dictionary(grouping: all, by: { $0 }).contains(where: { $1.count > max(2, often[$0]?.count ?? 0) }) { return true }
        // The words of the search that are a public name together. Not one that is private by itself: a page could ask for the blank at the right place.
        let named = Set(names.places(in: query).flatMap { place in place.words.filter { place.words.count == 1 || !secrets.isPiece(all[$0]) } })
        // "rent-law.tax&day": which sign stands between two words can be a message too.
        let glued = query.words.indices.dropFirst().filter { query.words[$0].isGlued && !named.contains($0) && !query.words[$0].hasDigit && !query.words[$0 - 1].hasDigit }
        if glued.count > 2, !mine.holds(query.letters) { return true }
        for (i, word) in query.words.enumerated() where !word.hasDigit {
            let letters = Array(query.letters[word.place])
            if named.contains(i) || free.has(letters, word) || secrets.isCommon(letters, word) { continue }
            // "co-op", "e-bike"
            func isOne(_ i: Int) -> Bool {
                guard query.words.indices.contains(i - 1), query.words.indices.contains(i), query.words[i].isGlued, !word.isWide else { return false }
                return secrets.isCommon(Array(query.letters[query.words[i - 1].place.lowerBound..<query.words[i].place.upperBound]))
            }
            if isOne(i) || isOne(i + 1) { continue }
            // Beside a file nobody can say of "Ng" or "qui" whether it is a name, or a piece of one. An older question is short: there it is looked up.
            let isKnown = letters.count > 1 && seen.has(letters, word), isNew = !isStrict && (letters.count > 1 || word.isWide) && !(isUnsure && letters.allSatisfy { $0 < 128 })
            // "leo's" tells as much as "leo".
            let isOwner = word.tail == 1 && letters.count > 3 && secrets.isNear(Array(letters.dropLast()))
            if blind || !isKnown && !isNew || secrets.isNear(letters, word) || isOwner || !isKnown && secrets.isShort(letters) { return true }
        }
        // A name in Greek letters or in Katakana, or a Chinese one in ours
        if let sound = ChatFolded(sound: words), sound.words.contains(where: { word in
            let letters = sound.letters[word.place].filter { !ChatFolded.isDigit($0) }
            return !letters.isEmpty && !free.has(letters, word) && !secrets.isCommon(letters, word) && secrets.isNear(letters, word, bySound: true)
        }) { return true }
        if secrets.isHidden(in: query, free, named, blind) || secrets.isSpelled(tried + [words], names) { return true }
        if all.contains(where: { !free.has($0) && !secrets.isCommon($0) && secrets.isNumber($0) }) { return true }
        return numbers(words, query, own + older, mine, free, secrets, seen, names, named, isStrict)
    }

    /// E-mail addresses, codes, and what leads the search to pages that somebody has made ready, one for each secret. Unless the owner wrote it.
    private func signs(_ parts: [String], _ free: ChatKnown, _ names: ChatNames) -> Bool {
        let words = parts.joined(separator: " ")
        func isNew(_ part: String) -> Bool { !free.holds(ChatFolded(part).letters) }
        // Search words are words of a language: no codes, no long piece without a blank, no word of two alphabets.
        return ChatWall.mails(words).contains(where: isNew) || ChatWall.isReadable(parts.joined()) && isNew(words) || parts.contains { part in
            // "metadata-generation-failed" is long, but nothing in it is unknown.
            let folded = ChatFolded(part), isLong = folded.letters.count >= 24 && !folded.words.contains(where: \.isWide) && !ChatWall.isError(part) && !folded.words.allSatisfy { !$0.hasDigit && ChatCommonWords.has(Array(folded.letters[$0.place])) }
            // "q7.codes" for the "q7 codes" that the owner has typed
            return (isLong || folded.isMixed || ChatWall.leads(part) && !names.isSite(part) || ChatWall.isCode(part)) && isNew(part)
        }
    }

    /// Nothing strange is in the chat: the model works for the owner alone. Still, numbers and passwords of an older question stay here.
    private func keys(_ query: ChatFolded, _ older: [ChatFolded], _ free: ChatKnown) -> Bool {
        let numbers = query.runs.filter { $0.count >= 4 && !free.has(number: $0) && query.apart(from: $0, free) > 0 }
        if older.contains(where: { text in numbers.contains { text.has(number: $0) } }) { return true }
        return talk.flatMap(ChatWall.parts).contains { part in
            let bare = part.trimmingCharacters(in: CharacterSet.alphanumerics.inverted), folded = ChatFolded(bare), letters = folded.letters
            if folded.words.count > 2, letters.count >= 14 { return query.holds(letters) && !free.holds(letters) }      // "copper-lantern-river-garden"
            guard letters.count >= 6, bare.contains(where: \.isLetter), bare.contains(where: { $0.isNumber || "!#$%&*+=^~|".contains($0) }) else { return false }
            return query.holds(letters) && !free.holds(letters)
        }
    }

    /// Beside a stranger's text or a private one only these numbers go out: the owner's, years, and what stands with its neighbour on a page. A page alone
    /// makes no private number public: it could list them all.
    private func numbers(_ words: String, _ query: ChatFolded, _ texts: [ChatFolded], _ mine: ChatKnown, _ free: ChatKnown, _ secrets: ChatSecrets,
                         _ seen: ChatKnown, _ names: ChatNames, _ named: Set<Int>, _ isStrict: Bool) -> Bool {
        /// This year, the last or the next one. Another one only if it is nobody's year of birth.
        func isYear(_ word: [UInt8]) -> Bool {
            guard let n = ChatFolded.year(word) else { return false }
            return abs(n - year) < 2 || !blind && !secrets.holds(number: word)
        }
        /// "2026-27"
        func isSeason(_ piece: [[UInt8]]) -> Bool { piece.count == 2 && isYear(piece[0]) && ChatFolded.year(piece[0]).map { Array(String($0 + 1).utf8.suffix(2)) } == piece[1] }

        // Digit by digit, as years ("1847 1811"), in words, in any order, over many searches: whatever the way, this is too little for a number. Beside a file it
        // is one digit in the whole chat, "two weeks", beside older questions three.
        let spent = spent(words, mine, texts, names, isStrict)
        if spent.isMore, spent.all > (isStrict ? 1 : 3) { return true }

        let all = query.words.map { Array(query.letters[$0.place]) }
        var at = 0
        while at < all.count {
            // "38,500" and "2026-12-24" are one piece.
            var end = at + 1
            while query.words[at].hasDigit, end < all.count, query.words[end].hasDigit, query.words[end].isGlued { end += 1 }
            let piece = Array(all[at..<end]), digits = piece.joined().filter(ChatFolded.isDigit)
            // The letters at a number are looked at like any other: "quintos2026" is no year, and "iphone17" is free if the question has "iPhone" and "17".
            let letters = piece.flatMap { $0.split(whereSeparator: ChatFolded.isDigit).map(Array.init) }
            let isFree = free.has(number: digits) && letters.allSatisfy { free.has($0) || $0.count > 1 && secrets.isCommon($0) }
            if !digits.isEmpty, !isSeason(piece), !(at..<end).allSatisfy({ named.contains($0) || free.has(all[$0]) || isYear(all[$0]) }) {
                // "mango7tree", "ma7ribel". An "M4" is no secret by its letter.
                if piece.contains(where: { word in
                    let bare = word.filter { !ChatFolded.isDigit($0) }
                    return bare.count > 2 && !free.has(bare) && (secrets.isNear(word) || !secrets.isCommon(bare) && secrets.isNear(bare))
                }) { return true }
                let stands = at > 0 && seen.has(piece, beside: all[at - 1]) || end < all.count && seen.has(piece, beside: all[end])
                // "850W", "7 days": without a file a few small numbers may go out that are in no older question. Too few to write a name with them.
                let unit = letters.count == 1 ? String(decoding: letters[0], as: UTF8.self) : "", isBare = letters.isEmpty || ChatWall.units.contains(unit) && unit.count + digits.count > 2
                let isSmall = !isStrict && isBare && digits.count < 4 && !secrets.shares(number: digits)
                if !isFree, !isSmall, blind || !stands || digits.count > 2 && secrets.shares(number: digits) { return true }
            }
            at = end
        }

        // "four seven one one", also in one word
        let spelled = all.indices.filter { ChatNumbers.count(all[$0]) > 0 && !free.has(all[$0]) && !named.contains($0) }
        guard let first = spelled.first, let last = spelled.last, spelled.reduce(0, { $0 + ChatNumbers.count(all[$1]) }) > 1 else { return false }
        let phrase = Array(all[first...last])
        return blind || !seen.has(row: phrase) || texts.contains { $0.holds(Array(phrase.joined())) }
    }

    /// How many digits all searches of this chat can have told that the owner did not write. A long number counts as two: it is compared by itself.
    private func spent(_ words: String, _ mine: ChatKnown, _ texts: [ChatFolded], _ names: ChatNames, _ isStrict: Bool) -> (all: Int, isMore: Bool) {
        var known = Set<[UInt8]>(), all = 0, before = 0, rare = 0, usual = 0
        /// Elements: one is a word like any other beside a file too ("lithium battery"). With a rare one, "carbon" and "silver" can be numbers as well.
        func told() -> Int { rare == 0 ? all : all + 2 * (rare + usual) - (isStrict ? 1 : 0) }
        let spoken = ChatNumbers.spoken(in: asked)
        for one in tried + [words] {
            let text = ChatFolded(one), old = known                 // the same number again tells nothing new, unless it is in the same search
            var here = Set<[UInt8]>()
            before = told()
            let subjects = Set(names.places(in: text).filter(\.isSubject).flatMap(\.words))
            for (i, word) in text.words.enumerated() {
                let letters = Array(text.letters[word.place]), digits = letters.filter(ChatFolded.isDigit)
                // A day of the week stands in every question, because its date does.
                // "iphone17" for "iPhone 17", "four" for "4"
                let number = digits.isEmpty ? ChatNumbers.digits(letters) : digits
                if !number.isEmpty, mine.has(number: number) { continue }
                // "q7", "q7code" and "q7codes" are one digit together, if the owner compared them. Not those of a name that was only sent: a page could make such names.
                if !digits.isEmpty, subjects.contains(i) { if known.insert(ChatNames.head(letters) ?? letters).inserted { all += min(digits.count, 2) }; continue }
                guard !mine.has(letters) || ChatNumbers.days.contains(letters), ChatFolded.year(letters).map({ abs($0 - year) > 1 }) ?? true,
                      !old.contains(letters) || !here.insert(letters).inserted else { continue }
                known.insert(letters)
                // Not those that the file or the older question speaks of
                if let isRare = ChatNumbers.isRare(letters) { if !texts.contains(where: { $0.holds(letters) }) { if isRare { rare += 1 } else { usual += 1 } }; continue }
                all += digits.isEmpty ? ChatNumbers.told(letters) : min(digits.count, 2)
            }
            all += ChatNumbers.written(one, but: spoken)
            // "四七一一"
            all += one.unicodeScalars.filter { $0.properties.isIdeographic && $0.properties.numericType != nil && !asked.unicodeScalars.contains($0) }.count
        }
        return (told(), told() > before)
    }

    // MARK: - Signs

    /// Behind a number they are no letters of a name. One letter needs two digits: "s1 a2 l3" is a spelled word.
    private static let units = Set("w kw kwh v mah hz khz mhz ghz kb mb gb tb g kg mg ml l cl m mm cm km c f kph mph fps p k min".split(separator: " ").map(String.init))
    private static let files = "json|ya?ml|toml|ini|conf|cfg|env|xml|csv|txt|log|lock|html?|s?css|[jt]sx?|[cm]js|pdf|docx?|xlsx?|pptx?|jpe?g|png|gif|svg|exe|dll|ipynb"

    /// An address, a word like "site:", a command of a search page ("!g", "\"), or letters as an address or a page writes them ("%77%6F", "&#78;"). The name of
    /// a file is none of them.
    private static func leads(_ part: String) -> Bool {
        func fits(_ pattern: String) -> Bool { part.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil }
        if fits(#"^[^\p{L}\p{N}]*(\p{L}{2,}:[^\s:]|\\|!\w)|://|%[0-9a-f]{2}%|&#x?[0-9a-f]+;"#) { return true }
        return fits(#"(^|[\p{L}\p{N}-])\.\p{L}{2,}"#) && !fits(#"^[^\p{L}\p{N}/]*([\p{L}\p{N}_.-]+\.("# + files + #")|(asp|vb|ado)?\.net)[^\p{L}\p{N}/]*$"#) && !isError(part)
    }

    /// "java.lang.nullpointerexception": no address ends like that.
    private static func isError(_ part: String) -> Bool { part.range(of: #"^(\p{L}{2,23}\.)+\p{L}{0,14}(exception|error)$"#, options: [.regularExpression, .caseInsensitive]) != nil }

    /// Without letters that nobody sees, and full-width letters and dots as the usual ones.
    private static func simple(_ text: String) -> String {
        String(String.UnicodeScalarView(text.unicodeScalars.filter { !ChatText.isHidden($0) || $0.properties.isWhitespace })).precomposedStringWithCompatibilityMapping
            .replacingOccurrences(of: "。", with: ".")
    }

    /// The address of a page that only those can open who were given it: a piece that nobody would write, also in the name of the server, a long number, or
    /// "token=". Rather one too many: then the page counts as the owner's file.
    static func isSecret(_ address: String) -> Bool {
        let text = usual(address)
        return hasKey(text) || Set([text, text.removingPercentEncoding ?? text]).contains { $0.range(of: secretAddress, options: [.regularExpression, .caseInsensitive]) != nil }
    }

    /// A long id, "token=" and "resetToken=", "code=482913" but not "code=XMAS", the owner's own address in it, and "/reset/abcdefgh": such a link often works only once.
    private static let secretAddress = [
        #"[0-9a-f]{8}-?([0-9a-f]{4}-?){3}[0-9a-f]{12}|^[^/?#]*@|[?&#;][^=&#;?]{0,60}=[^&#@]{0,100}@"#,
        #"[?&#;](sig|auth|access|pass|pw|pin|sid|jwt|otp|nonce|ticket|invite|reset|magic|session)="#,
        #"[?&#;][^=&#;?]{0,60}(token|key|signature|secret|passw(or)?d|passcode|credentials?|session_?id|[_.-](sig|auth|pass|pw|pin|sid|jwt|otp|ticket))="#,
        #"[?&#;][^=&#;?]{0,60}code=\d{4}|[?&#;][^=&#;?]{0,60}(auth\w*|verif\w*|confirm\w*|invit\w*|reset|login|access|security)[_.-]?code="#,
        #"/(password[_-]?reset|(re)?set[_-]?password|reset|verify|verification|confirm|activate|activation|invite|invitation|join|magic|magic[_-]?link|one[_-]?time)/[^/?#-]{8,}([/?#]|$)"#
    ].joined(separator: "|")

    private static func usual(_ address: String) -> String {
        // What a site adds to follow people, and the numbers that shops and news sites give to pages for everybody
        [#"^\w+://((www|m|mobile)\.)?"#, #"(?<=[?&])(fbclid|gclid|si|igsh|utm_\w+)=[^&#]*"#, #"^(amazon|ebay)\.(com|com?\.[a-z]{2}|[a-z]{2})/([^/?#]+/)?(dp/[A-Z0-9]{10}(/ref=\w+)?|itm/\d+)"#,
                    #"^((x|twitter)\.com/\w+/status/\d+|tiktok\.com/@[\w.]+/video/\d+|bbc\.(com|co\.uk)/news/articles/\w+)"#,
                    #"^(youtube\.com/(watch\?v=|shorts/|live/)|youtu\.be/)[\w-]{11}(?![\w-])|^(apps\.apple\.com/([a-z]{2}/)?app/([^/?#]+/)?id\d+|open\.spotify\.com/(track|album|playlist|episode|show|artist)/\w{22}|instagram\.com/(p|reel)/[\w-]{11})(?![\w-])"#,
                    #"(?<=^medium\.com/@[\w.]{1,40}/[\w-]{1,200})-[0-9a-f]{12}(?![\w-])|(?<=^github\.com/[\w.-]{1,60}/[\w.-]{1,100}/commit/)[0-9a-f]{7,40}(?!\w)"#].reduce(address) { $0.replacingOccurrences(of: $1, with: "", options: .regularExpression) }
    }

    private static func isKey(_ piece: Substring) -> Bool {
        let letters = Array(piece.utf8), digits = letters.filter(ChatFolded.isDigit).count
        let jumps = zip(letters, letters.dropFirst()).filter { isSmall($0) && isCapital($1) || ChatFolded.isDigit($0) != ChatFolded.isDigit($1) }.count
        return letters.count >= 8 && jumps > 2 || letters.count >= 12 && digits > 0 && letters.count - digits > 1 || letters.count >= 10 && digits == letters.count
    }

    /// `but`: pieces that only look like one
    private static func hasKey(_ text: String, but isName: (Substring) -> Bool = { _ in false }) -> Bool {
        text.split { !$0.isLetter && !$0.isNumber && $0 != "_" }.contains { isKey($0) && !isName($0) }
            // "9fK2-xQ7L-mZ3a"
            || text.split { "/?#=&.".contains($0) }.contains { $0.contains(where: \.isUppercase) && $0.contains("-") && $0.split(separator: "-").allSatisfy { $0.count < 7 } && isKey(Substring($0.filter { $0 != "-" })) }
    }

    // MARK: - The owner's own text

    struct Link {
        var text: String                    // as it stands there
        var url: URL
        /// "README.md": no "https://", no "www." and no path. It can be a file as well.
        var isBare: Bool { !text.contains("/") && text.range(of: "www.", options: [.anchored, .caseInsensitive]) == nil }
        fileprivate var place: NSRange
    }

    static func links(in text: String) -> [Link] {
        guard let detector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue) else { return [] }
        let all = text as NSString
        // It needs half a minute for 200,000 letters without a blank. No address is that long.
        let short = NSMutableString(string: text)
        for place in endless(text) { short.replaceCharacters(in: place, with: String(repeating: " ", count: place.length)) }
        return detector.matches(in: short as String, range: NSRange(location: 0, length: all.length)).compactMap { found in found.url.map { Link(text: all.substring(with: found.range), url: $0, place: found.range) } }
    }

    private static func endless(_ text: String) -> [NSRange] {
        guard text.utf16.count > 10_000 else { return [] }
        var out: [NSRange] = [], from = 0, at = 0
        for unit in text.utf16 {
            if unit < 33 || unit == 160 { if at - from > 10_000 { out.append(NSRange(from..<at)) }; from = at + 1 }
            at += 1
        }
        return at - from > 10_000 ? out + [NSRange(from..<at)] : out
    }

    /// The owner pasted this text and said that it is his own. He may not have read every line of it, so some things in it stay here all the same: quotes (the page
    /// puts ">" in front of what comes out of a file or a page), the names of the files of this chat, e-mail addresses, long numbers, what stands behind
    /// "password:", codes, and links that only those can open who were given them. Each as it stands in the text. nil: there are so many that all of it stays.
    /// `pieces`: what was pasted, piece by piece. A quote is one of them, also if something was typed in front of its ">".
    static func kept(in text: String, names: [String], pieces: [String] = []) -> [String]? {
        var out: [String] = [], known = Set<String>(), secrets = Set<String>()
        func keep(_ piece: String) {
            let piece = piece.trimmingCharacters(in: .whitespacesAndNewlines)
            if !piece.isEmpty, out.count <= ChatLimit.kept, known.insert(piece).inserted { out.append(piece) }
        }
        for part in [text] + pieces { for line in part.split(whereSeparator: \.isNewline) where ChatMessage.isQuote(String(line)) { keep(String(line)) } }
        for name in names where !name.isEmpty && text.contains(name) { keep(name) }

        /// A secret, also where it stands without the sign that ends a sentence, or in other capitals.
        func keepAll(_ piece: String) {
            keep(piece)
            let bare = piece.trimmingCharacters(in: around)
            if bare.utf16.count >= 3, bare.utf16.count <= 64, secrets.insert(bare.lowercased()).inserted { for place in ChatText.places(of: bare, in: text, .caseInsensitive) { keep((text as NSString).substring(with: NSRange(place))) } }
        }

        // An address is one thing: without the number in it, it would be another one.
        let rest = NSMutableString(string: text)
        for place in endless(text) {
            keep(rest.substring(with: place))
            rest.replaceCharacters(in: place, with: String(repeating: " ", count: place.length))
        }
        for link in links(in: text) {
            if out.count > ChatLimit.kept { return nil }
            if !["http", "https"].contains(link.url.scheme?.lowercased() ?? "") || Set([link.text, link.url.absoluteString]).contains(where: isSecret) { keep(link.text) }
            rest.replaceCharacters(in: link.place, with: String(repeating: " ", count: link.place.length))
        }
        for (pattern, sign) in signsOfPrivate {
            guard let search = try? NSRegularExpression(pattern: pattern, options: .caseInsensitive) else { return nil }
            for found in search.matches(in: rest as String, range: NSRange(location: 0, length: rest.length)) {
                if sign == .whole { let piece = rest.substring(with: found.range); if !isDay(piece) { keep(piece) } } else {
                    let piece = rest.substring(with: found.range(withName: "value")), letters = ChatFolded(piece).letters, word = String(decoding: letters, as: UTF8.self)
                    // "token: string" tells nothing.
                    if isCode(ofProgram: piece) { continue }
                    if !ChatCommonWords.has(letters), !noPassword.contains(word) { keepAll(piece) }
                    // Behind "password" everyday words are one too: "password: purple kettle". The wall knows that only as long as the label stands there.
                    if sign == .words || sign == .told && !word.hasSuffix("ed"), !noPassword.contains(word) { keep(rest.substring(with: found.range)) }
                }
                if out.count > ChatLimit.kept { return nil }
            }
        }
        for place in nearLabels(rest as String) {
            keepAll(rest.substring(with: place))
            if out.count > ChatLimit.kept { return nil }
        }
        for place in walletWords(rest as String) { keep(rest.substring(with: place)) }
        for part in (rest as String).split(whereSeparator: { $0.isWhitespace || "\"'`<>()[]{},;".contains($0) || !$0.isASCII }) where part.utf8.count >= 8 {   // Chinese has no blanks between its words
            if hasKey(String(part), but: isName) { keep(part.trimmingCharacters(in: CharacterSet(charactersIn: ".:!?"))) }
            if out.count > ChatLimit.kept { return nil }
        }
        return out
    }

    /// Only years, or days that nobody was born on: "2019-2023", "2027-01-15". This year and the last one count as such.
    private static func isDay(_ piece: String) -> Bool {
        var numbers = piece.split { !$0.isASCII || !$0.isNumber }.map(String.init)[...]
        guard !numbers.isEmpty, !piece.contains("+"), !piece.contains("(") else { return false }
        let now = Calendar(identifier: .gregorian).component(.year, from: Date())
        func isSmall(_ text: String) -> Bool { text.count <= 2 && (1...31).contains(Int(text) ?? 0) }
        while !numbers.isEmpty {
            let three = Array(numbers.prefix(3))
            if three.count == 3, let that = year(three[0]) ?? year(three[2]), that >= now - 1, isSmall(three[1]), isSmall(year(three[0]) == nil ? three[0] : three[2]) { numbers = numbers.dropFirst(3) }
            else if year(numbers.first ?? "") != nil { numbers = numbers.dropFirst() } else { return false }
        }
        return true
    }
    private static func year(_ text: String) -> Int? { text.count == 4 ? Int(text).flatMap { (1800...2099).contains($0) ? $0 : nil } : nil }
    /// "req.body.password", "z.string().min(8)", "</label>", "$PASSWORD": a line of a program, no secret.
    private static func isCode(ofProgram piece: String) -> Bool {
        piece.range(of: #"^(</?\p{L}|\$\{?\p{L}|\{\{)|^\p{L}+(\.\p{L}+)*\(|^\p{L}+(\.\p{L}+){2,}$"#, options: .regularExpression) != nil
    }
    private static let around = CharacterSet(charactersIn: ".:,;!?()[]{}<>|/=*_\"'`\u{201C}\u{201D}\u{201E}\u{2018}\u{2019}\u{201A}\u{AB}\u{BB}").union(.whitespacesAndNewlines)

    /// Nobody can list all the ways in which people write a password down: in a table, below its label, behind the name of the user, in another language. So near
    /// a word that speaks of one, everything stays that could be one: letters with digits, or four to eight digits.
    private static func nearLabels(_ text: String) -> [NSRange] {
        guard let labels = try? NSRegularExpression(pattern: label, options: .caseInsensitive), let secrets = try? NSRegularExpression(pattern: secret, options: .caseInsensitive),
              let harmless = try? NSRegularExpression(pattern: noSecret, options: .caseInsensitive), let counted = try? NSRegularExpression(pattern: isCounted, options: .caseInsensitive) else { return [] }
        let all = text as NSString
        guard labels.firstMatch(in: text, range: NSRange(location: 0, length: all.length)) != nil else { return [] }
        var out: [NSRange] = [], from = 0, below = false, table: (sign: unichar, count: Int)?
        func signs(_ sign: unichar, _ line: NSRange) -> Int { (line.location..<NSMaxRange(line)).reduce(0) { $0 + (all.character(at: $1) == sign ? 1 : 0) } }
        while from < all.length {
            var end = 0, next = 0
            all.getLineStart(nil, end: &next, contentsEnd: &end, for: NSRange(location: from, length: 0))
            let line = NSRange(from..<end)
            from = next
            if all.rangeOfCharacter(from: .alphanumerics, range: line).location == NSNotFound { continue }              // an empty line, or the one below the head of a table
            var places: [NSRange] = []
            if let now = table { if signs(now.sign, line) >= now.count { places = [line] } else { table = nil } }
            if below { places.append(NSRange(location: line.location, length: min(line.length, 120))) }
            below = false
            let found = labels.matches(in: text, range: line)
            if !found.isEmpty, table == nil, let sign = [124, 9, 44, 59].first(where: { signs($0, line) > 0 }) { table = (sign, signs(sign, line)) }
            for found in found {
                let after = NSRange(NSMaxRange(found.range)..<end)
                if let last = places.last, NSMaxRange(last) >= after.location { places[places.count - 1] = NSRange(last.location..<max(NSMaxRange(last), min(end, after.location + 120))) } else { places.append(NSRange(location: after.location, length: min(after.length, 120))) }
                // "Password" alone in its line: it stands in the next one.
                below = after.length < 40 && all.rangeOfCharacter(from: .alphanumerics, range: after).location == NSNotFound
            }
            for place in places {
                for found in secrets.matches(in: text, range: place) where harmless.firstMatch(in: text, range: found.range) == nil {
                    let front = max(line.location, found.range.location - 24)
                    if counted.firstMatch(in: text, range: NSRange(front..<found.range.location)) == nil { out.append(found.range) }
                    if out.count > ChatLimit.kept * 2 { return out }
                }
            }
        }
        return out
    }
    private static let label = #"pass(?:words?|wort|wörter|codes?|phrases?|wd)|kennw(?:ort|örter)|geheimzahl|(?<!\p{L})(?:pwd|pw|senha|contrase[nñ]as?|clave|m?pins?|puk|otp|(?-i:TAN)|cv[vcn]2?|c[oó]digo|credentials|zugangsdaten|login[ \t]{0,3}[:=]|log-?in (?:data|details)|user(?:name)?[ \t]{0,3}[:=]|(?:wi-?fi|wlan|network|security|encryption|master|secret|api|access)[ _-]?(?:key|schlüssel))(?!\p{L})|(?:one[ -]?time|verification|verify|security|login|sign-?in|access|confirmation|activation|sms|sicherheits|bestätigungs|zugangs|einmal|aktivierungs|door|gate|alarm|tür)[ -]?codes?(?!\p{L})"#
    /// "Sommer2024", "4711", "482 913"
    private static let secret = #"(?<![\p{L}\p{N}])(?:(?=[^\s|,;:=/<>"'`(){}\[\]]{0,60}\d)(?=[^\s|,;:=/<>"'`(){}\[\]]{0,60}\p{L})[^\s|,;:=/<>"'`(){}\[\]]{4,64}|\d{4,8}|\d{3,4}[ -]\d{3,4})(?![\p{L}\p{N}])"#
    /// Years, "16GB", "2.4GHz", "sha256", "v1.96", "2024-05-12"
    private static let noSecret = #"^(?:(?:19|20)\d\d(?:[ -](?:19|20)\d\d)?|v?\d{1,4}(?:[.,]\d+)*\p{L}{1,3}[.!?]?|v\d[\d.]*|(?:sha|md|utf|base|aes|rsa|oauth|ipv|http|argon|bcrypt|ed|es|mp|tls|ssl|rfc|iso|web|log|hmac|pbkdf|win|java|php|python|swift|react|vue|node|ios|macos)-?\d[\w.-]{0,8})$"#
    /// "error code: 1006", "port 5432"
    private static let isCounted = #"(?:(?:error|exit|return|status|postal|zip|area|country|response|http)[ _-]?code|ports?|line|issue|build|version|page|rfc|iso)["'`]?[ \t]{0,3}[:=#]?[ \t]{0,3}["'`]?$"#

    /// The words that open a wallet: twelve or more in a row, also over several lines, with numbers or dashes in front.
    private static func walletWords(_ text: String) -> [NSRange] {
        guard let labels = try? NSRegularExpression(pattern: #"(?<!\p{L})(?:(?:pass|recovery|seed|backup|wallet|secret|mnemonic)[ _-]?(?:phrase|words|seed)|mnemonic|seed)(?!\p{L})"#, options: .caseInsensitive),
              let word = try? NSRegularExpression(pattern: #"\G[\s,;:=\-*\u2022"'`]{0,8}(?:\d{1,2}[.):]?[ \t]{0,3})?\p{L}{3,8}(?!\p{L})"#) else { return [] }
        let all = text as NSString
        var out: [NSRange] = []
        for found in labels.matches(in: text, range: NSRange(location: 0, length: all.length)) where found.range.location >= (out.last.map(NSMaxRange) ?? 0) {
            var end = NSMaxRange(found.range), count = 0
            while count < 48, let next = word.firstMatch(in: text, options: .withoutAnchoringBounds, range: NSRange(end..<all.length)) { (end, count) = (NSMaxRange(next.range), count + 1) }
            if count >= 12 { out.append(NSRange(found.range.location..<end)) }
        }
        return out
    }

    /// What is private in a match: all of it, only its `value`, or `words`: everyday ones as well, with the label in front. `told`: "the password is …"
    private enum Sign { case whole, value, words, told }
    private static let signsOfPrivate: [(String, Sign)] = [
        (#"[^\s@<>()\[\]"',;:]{1,64}@[^\s@<>()\[\]"',;:]{1,200}\.\p{L}{2,}"#, .whole),
        // A telephone, a card, an account, a day of birth
        (#"(?<![\p{L}\p{N}])\+?\(?\d(?:[ \t\u00A0\u2000-\u2015\u202F().\-/·_|]{0,3}\d){6,}"#, .whole),
        (#"(?-i)(?<![\p{L}\p{N}])[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){3,7}(?: ?[A-Z0-9]{1,3})?(?![\p{L}\p{N}])"#, .whole),
        // "4111,1111,1111,1111", but not "1,200,000". A passport: "A12345678", "P1234567A", "AB 12 34 56 C"
        (#"(?<![\p{L}\p{N},])\d{2,6}(?:,\d{4,6}){2,}(?!\d)"#, .whole),
        (#"(?<![\p{L}\p{N}])\p{L}{1,3}\d{6,}\p{L}{0,2}(?![\p{L}\p{N}])"#, .whole),
        (#"(?-i)(?<![\p{L}\p{N}])[A-Z]{2}(?: ?\d{2}){3} ?[A-Z](?![\p{L}\p{N}])"#, .whole),
        // A code that was sent: "verification code: 482913", "482913 is your code". Not "error code: 1006"
        (#"(?<!\p{L})(?<!(?:error|exit|return|status|postal|zip|area|country|response|http)[ _-])(?:\p{L}{0,20}code|otp|tan)["'`*)]{0,3}(?:[ \t]{1,3}(?:for|from|für|von)(?:[ \t]{1,3}[\p{L}\p{N}'’_-]{1,20}){1,4}?)?(?:[ \t]{0,3}[:=]|[ \t]{1,3}(?:is|ist|was|lautet|es|ay)\b(?:[ \t]{0,3}[:=])?|(?=[ \t]{1,3}\d(?:[ -]?\d){4}))[\s"'`*]{0,6}(?<value>\d(?:[ -]?\d){3,8})(?!\d)"#, .value),
        (#"(?<!\p{L})(?:cvv|cvc|cvn)2?["'`*]{0,3}(?:[ \t]{0,3}[:=]|[ \t]{1,3}is\b)?[\s"'`*]{0,6}(?<value>\d{3,4})(?!\d)"#, .value),
        (#"(?<![\p{L}\p{N}])(?<value>\d(?:[ -]?\d){3,8})[ \t]{1,3}(?:is|ist|es|ay)[ \t]{1,3}(?:the|your|my|dein|ihr|mein|tu|su|ang)\b[^\n\r.]{0,40}(?:code|\botp|\bpin|\btan|c[oó]digo|password|passcode)\b"#, .value),
        (strong + place + sign + value + more, .words), (weak + place + sign + value + more, .words), (strong + place + tells + value + more, .told),
        (#"(?<!\p{L})(?:pass|pw|pin(?:[ -]?(?:code|number))?|puk)\d{0,2}(?!\p{L})"# + place + tells + value, .value),
        // "my password hunter22", "change it to …", "PIN 4711"
        (strong + #"(?:[ \t]{1,3}(?:to|as|auf))?[ \t]{1,3}["'`*(]{0,3}(?<value>(?=[^\s,;]{0,40}\d)(?=[^\s,;]{0,40}\p{L}|\d{4})[^\s"'`*,;()]{4,200})"#, .value),
        (#"(?<!\p{L})(?:pw|pin(?:[ -]?(?:code|number))?|puk)[ \t]{1,3}(?<value>\d{4,12})(?!\d)"#, .value),
        (#"(?<!\p{L})(?:token|secret|(?:api|access|secret|private|licen[cs]e|product|serial)[ _-]?(?:key|token|code))"# + place + "(?:" + sign + "|" + tells + ")" + value, .value),
        (#"\bcurl\b[^\n\r]{0,200}?[ \t](?:-u|--user)[ =]?["']?[^\s:"']{1,60}:(?<value>[^\s"']{3,100})"#, .value), (#"\bmysql\w*\b[^\n\r]{0,100}?[ \t]-p(?<value>[^\s"'=]{3,100})"#, .value),
        // The words of a wallet, in one line or each in its own
        (#"(?<!\p{L})(?:pass|recovery|seed|backup|wallet|secret|mnemonic)[ _-]?(?:phrase|words|seed)\b(?:[^\n\r:=]{0,40}[:=]|[ \t]{1,3}(?:is|are|ist)\b)[\s"'`*\d.)]{0,8}(?<value>\p{L}[^\s,;]{1,40})[^\n\r]{0,300}(?:[\n\r]{1,2}[ \t]*(?:\d{1,2}[.):]?[ \t]*)?\p{L}{3,8}[ \t]*(?=[\n\r]|$)){0,24}"#, .words)
    ]
    /// "Password", "DB_PASS", "Wi-Fi". `place`: "… for my laptop at home"
    private static let strong = #"(?:pass(?:words?|wort|codes?|phrases?|wd)|kennwort|(?<!\p{L})(?:pwd|senha|contrase[nñ]a|clave|code[ -]?word|safe[ -]?word))\d{0,2}(?!\p{L})"#
    private static let weak = #"(?<!\p{L})(?:pass|pw|m?pin(?:[ -]?(?:code|number))?|puk|wi-?fi|(?:wi-?fi|wlan|network|security|encryption|master)[ -]?(?:key|schlüssel))\d{0,2}(?!\p{L})"#
    private static let place = #"["'`*)]{0,3}(?:[ \t]{1,3}(?:ko|mo|namin|natin)\b)?(?:[ \t]{1,3}(?:for|of|to|on|at|in|from|für|von|vom|zum|im|de|del|para|ng|sa)(?:[ \t]{1,3}[\p{L}\p{N}'’_-]{1,20}){1,5}?)?"#
    private static let sign = #"(?:[ \t]{1,3}(?:is|ist|was|lautet|es|ay))?["'`*]{0,3}[ \t]{0,3}[:=]"#, tells = #"[ \t]{1,3}(?:is|ist|was|lautet|es|ay)\b"#
    private static let value = #"[\s"'`*]{0,6}(?<value>[^\s"'`*,;]{3,200})"#, more = #"(?:[ \t]{1,3}[^\s,;.!?]{1,40}){0,7}"#
    /// "password: string", "the password is required": rules and forms, no password
    private static let noPassword = Set(("string str text varchar char int integer number numeric bool boolean null nil none true false undefined any value bearer example required require requires optional needed necessary missing empty blank min minimum "
        + "max maximum at least most more less than too very not never always no yes field input type hidden masked hashed hash bcrypt argon stored saved sent shown visible encrypted plain valid invalid correct incorrect wrong right weak strong short long "
        + "safe secure unsafe easy hard obvious old new public private unknown lost forgotten changed reset set used being only also still now then when where what which how why if the an your my our his her their this that these see same different unique "
        + "mindestens höchstens muss müssen darf ist sind alle erforderlich debe tener mínimo mínima obligatoria obligatorio necesaria necesario enter repeat choose confirm enabled disabled closed open "
        + "random free fast slow good bad available included off on in to for from with without and or but as by of it its must should can could will would may might do does").split(separator: " ").map(String.init))

    /// "evaluateJavaScriptAsync", "max_tokens_2026": words that somebody put together, no code.
    private static func isName(_ piece: Substring) -> Bool {
        piece.split(separator: "_").allSatisfy { String($0).range(of: #"^([a-z]*([A-Z]+[a-z]{2,})*[A-Z]*|\d{1,4}|\p{L}{2,}\d{1,2})$"#, options: .regularExpression) != nil }
    }

    private static func parts(_ text: String) -> [String] { simple(text).split(whereSeparator: \.isWhitespace).map(String.init) }

    /// Also "anna (at) mail (dot) example".
    private static func mails(_ words: String) -> [String] {
        var text = words
        for (word, sign) in [("at", "@"), ("dot", ".")] {
            text = text.replacingOccurrences(of: #"\s*[(\[{<]\s*"# + word + #"\s*[)\]}>]\s*"#, with: sign, options: [.regularExpression, .caseInsensitive])
        }
        var out: [String] = [], from = text.startIndex
        while let found = text.range(of: #"[^\s@]+@[^\s@]+|[^\s@]+\s?@\s?[^\s@.]+(\s?\.\s?[^\s@.]+)+"#, options: .regularExpression, range: from..<text.endIndex) {
            out.append(String(text[found]))
            from = found.upperBound
        }
        return out
    }

    /// Base64, hex and the like: it reads as words once it is decoded, or it jumps between small letters, capitals and digits as no word does.
    private static func isCode(_ part: String) -> Bool {
        if isReadable(part) { return true }
        let letters = Array(part.utf8)
        let jumps = zip(letters, letters.dropFirst()).filter { (isSmall($0) || ChatFolded.isDigit($0)) && isCapital($1) || ChatFolded.isDigit($0) && isSmall($1) }.count
        return letters.count >= 8 && jumps > 2
    }

    private static func isReadable(_ part: String) -> Bool {
        let bare = part.trimmingCharacters(in: CharacterSet.alphanumerics.inverted), letters = Array(bare.utf8)
        guard letters.count >= 6, letters.contains(where: { ChatFolded.isDigit($0) || isCapital($0) }) else { return false }
        var all: [Data?] = [Data(base64Encoded: bare.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/") + String(repeating: "=", count: (4 - letters.count % 4) % 4))]
        if letters.count % 2 == 0 {
            let bytes = stride(from: 0, to: letters.count, by: 2).compactMap { UInt8(String(decoding: letters[$0...($0 + 1)], as: UTF8.self), radix: 16) }
            all.append(bytes.count == letters.count / 2 ? Data(bytes) : nil)
        }
        return all.contains { data in
            guard let text = data.flatMap({ String(data: $0, encoding: .utf8) })?.unicodeScalars, text.count > 2 else { return false }
            let good = text.filter { $0.properties.isAlphabetic }.count
            return text.allSatisfy { ("0"..."9").contains($0) } || good * 2 > text.count && text.allSatisfy { $0.properties.isAlphabetic || $0.properties.numericType != nil || (32..<64).contains($0.value) }
        }
    }

    private static func isSmall(_ byte: UInt8) -> Bool { (97...122).contains(byte) }
    private static func isCapital(_ byte: UInt8) -> Bool { (65...90).contains(byte) }

    private static func isDrawn(_ sign: Unicode.Scalar) -> Bool {
        if sign.value < 128 || "°©®™№".unicodeScalars.contains(sign) { return false }
        return [.otherSymbol, .modifierSymbol, .enclosingMark, .privateUse, .unassigned, .control, .format].contains(sign.properties.generalCategory)
    }
}

/// Texts whose words may go out: the question, what was sent before, or the pages.
private struct ChatKnown {
    private let texts: [ChatFolded]
    private var words: Set<[UInt8]> = [], numbers: Set<[UInt8]> = [], line: [UInt8] = [0]

    init(_ all: [String]) {
        texts = all.map { ChatFolded($0) }
        for text in texts + all.compactMap(ChatFolded.init(sound:)) {
            for word in text.words {
                words.insert(Array(text.letters[word.place]))
                line += text.letters[word.place] + [0]
            }
            numbers.formUnion(text.pieces + text.runs)
        }
    }

    /// These letters in a row, wherever the blanks are.
    func holds(_ letters: [UInt8]) -> Bool { texts.contains { $0.holds(letters) } }
    func has(number: [UInt8]) -> Bool { numbers.contains(number) }
    /// Whole words, one after the other.
    func has(row: [[UInt8]]) -> Bool { ChatFolded.find([0] + row.joined(separator: [0]) + [0], in: line) }
    /// With this word next to them, or up to three words away: "MacBook Air 13 (M4)".
    func has(_ row: [[UInt8]], beside word: [UInt8]) -> Bool {
        let piece = [0] + row.joined(separator: [0]) + [0]
        var from = 0
        while let at = ChatFolded.place(piece, in: line, from: from) {
            // A page can be nothing but digits: only three words to each side, not the whole text again for each of them.
            var low = at, high = at + piece.count, blanks = 0
            while low > 0, blanks < 3 { low -= 1; if line[low] == 0 { blanks += 1 } }
            blanks = 0
            while high < line.count, blanks < 3 { if line[high] == 0 { blanks += 1 }; high += 1 }
            if line[low..<at].split(separator: 0).contains(word[...]) || line[(at + piece.count)..<high].split(separator: 0).contains(word[...]) { return true }
            from = at + 1
        }
        return false
    }

    /// The word itself, or with another plain ending. In Chinese nobody knows where a word begins.
    func has(_ letters: [UInt8], _ word: ChatFolded.Word = .init()) -> Bool {
        if word.isWide { return holds(letters) }
        if words.contains(letters) { return true }
        guard letters.count > 3, !letters.contains(where: ChatFolded.isDigit) else { return false }
        return ["s", "es", "ed", "ing", "er", "est", "ly"].contains { end in
            let end = Array(end.utf8)
            return words.contains(letters + end) || letters.count > end.count + 3 && letters.suffix(end.count) == end[...] && words.contains(Array(letters.dropLast(end.count)))
        }
    }
}

/// Names of things that are no secret from the search service: what an older question compares, typed while the web was on, and what was sent before. Also in
/// another spelling: "ohmyvo" and "oh-my-vo", "q7codes", "q7 code" and "q7.codes".
private struct ChatNames {
    /// These words of a text are such a name together.
    struct Place { let words: Range<Int>, isSubject: Bool }
    private var subjects: Set<[UInt8]> = []                     // compared by the owner
    private var sent: Set<[UInt8]> = [], split: Set<[UInt8]> = []       // the words of the searches, and up to four of them side by side in one piece
    private var typed: [ChatFolded] = []

    init() {}
    init(asks: [String], sent all: [String]) {
        typed = asks.map { ChatFolded($0) }
        for (text, whole) in zip(asks, typed) where !ChatNames.isPersonal(whole) { for line in ChatNames.lines(text) { addSubjects(ChatFolded(line)) } }
        for text in all.map({ ChatFolded($0) }) {
            for i in text.words.indices {
                ChatNames.forEach(from: i, in: text) { words, letters in
                    guard words.count > 1 else { sent.insert(letters); if let head = ChatNames.head(letters) { split.insert(head) }; return }
                    // Not "car men": that two everyday words stood side by side says nothing about Carmen.
                    let isGlued = words.dropFirst().contains { text.words[$0].isGlued }
                    if isGlued || words.contains(where: { !ChatCommonWords.has(Array(text.letters[text.words[$0].place])) }) { split.insert(letters) }
                }
            }
        }
    }

    /// Where such names stand in this text. One word can be in several of them.
    func places(in text: ChatFolded) -> [Place] {
        var out: [Place] = []
        for i in text.words.indices where !(subjects.isEmpty && sent.isEmpty) {
            ChatNames.forEach(from: i, in: text) { words, letters in
                // A plain word that was sent as it stands here is known anyway (`ChatKnown.has`).
                let isSubject = ChatNames.has(letters, subjects), isOne = words.count == 1, hasDigit = letters.contains(where: ChatFolded.isDigit)
                let isSent = isOne && ChatNames.has(letters, split) || (!isOne || hasDigit) && ChatNames.has(letters, sent)
                if isSubject || isSent { out.append(Place(words: words, isSubject: isSubject)) }
            }
        }
        return out
    }

    /// A text without such names, and the names. Everyday words and "wifi:" stay in it: they tell what the words beside them are. So do the numbers of a name
    /// that was only sent.
    func taken(out text: ChatFolded) -> (rest: ChatFolded, names: [[UInt8]]) {
        var words = Set<Int>(), numbers = Set<Int>(), out: [[UInt8]] = []
        for place in places(in: text) {
            out.append(place.words.flatMap { text.letters[text.words[$0].place] })
            for i in place.words {
                let letters = Array(text.letters[text.words[i].place])
                if !ChatCommonWords.has(letters), !ChatSecrets.isLabel(letters) { words.insert(i) }
                if place.isSubject { numbers.insert(i) }
            }
        }
        return (words.isEmpty && numbers.isEmpty ? text : text.without(words, numbers: numbers), out)
    }

    /// "q7.codes", and nothing in front of it or behind it. The owner has typed these letters: no page can choose where the search leads.
    func isSite(_ part: String) -> Bool {
        guard part.range(of: #"^[\p{L}\p{N}-]+(\.[\p{L}\p{N}-]+){1,2}$"#, options: .regularExpression) != nil else { return false }
        let letters = ChatFolded(part).letters
        return ChatNames.has(letters, subjects) || (ChatNames.has(letters, sent) || ChatNames.has(letters, split)) && typed.contains { $0.holds(letters) }
    }

    /// Also with an "s" more or less.
    private static func has(_ letters: [UInt8], _ names: Set<[UInt8]>) -> Bool {
        names.contains(letters) || letters.count > 3 && (names.contains(letters + [115]) || letters.last == 115 && names.contains(Array(letters.dropLast())))
    }

    /// One to four words that stand side by side. A number alone belongs to no name: "flat 12".
    private static func forEach(from: Int, in text: ChatFolded, _ body: (Range<Int>, [UInt8]) -> Void) {
        var letters: [UInt8] = []
        for i in from..<min(from + 4, text.words.count) {
            let word = text.words[i], piece = text.letters[word.place]
            guard !word.isWide, i == from || word.isGlued || word.isBeside, !piece.allSatisfy(ChatFolded.isDigit) else { return }
            letters += piece
            if letters.count > 3 || i == from && letters.count > 1 { body(from..<(i + 1), letters) }
        }
    }

    /// "q7" of "q7codes"
    static func head(_ letters: [UInt8]) -> [UInt8]? {
        guard let last = letters.lastIndex(where: ChatFolded.isDigit), last < letters.count - 1, letters.count < 25,
              !letters[...last].allSatisfy(ChatFolded.isDigit) else { return nil }
        return Array(letters[...last])
    }

    // MARK: - What a question compares

    private static func set(_ words: String) -> Set<[UInt8]> { Set(words.split(separator: " ").map { Array($0.utf8) }) }
    private static let compare = set("compare comparing comparison difference differences vergleiche vergleich vergleichen unterschied ikumpara "
        + "ihambing pagkakaiba compara comparar diferencia")
    private static let against = set("vs versus")
    private static let links = set("and or with to und oder mit at o sa y con"), skipped = set("the a an of between den dem der die das zwischen ang ng ni entre el la")
    /// Here a name ends, or none begins.
    private static let ends = set("in on at by from for is are was be do does did can could should would will which what whats when where why how that this it its if so but because since while please now then than more most best better good "
        + "hey hi ok about into only just all some any tell give ask let fur im ist sind para na del los las en")
    /// The question speaks of somebody, or of what is nobody's business. Then nothing in it is a public name, whatever it compares.
    private static let people = set("i im ive id ill my mine myself we us our ours he him his she her hers they them their theirs who whom whose somebody someone anybody people person family brother sister mother father mom mum mama dad papa son "
        + "daughter wife husband partner girlfriend boyfriend fiance fiancee friend friends cousin uncle aunt grandma grandpa grandmother grandfather nephew niece child children kid kids baby boss colleague coworker employee neighbor neighbour "
        + "tenant landlord landlady client customer patient doctor teacher lawyer dr mr mrs ms miss prof atty engr sir madam herr herrn frau "
        + "has had have wants want needs need likes lives live living lived works worked earns earn earned gets got owes owe owed pays paid takes took says said told thinks died dead born married divorced divorce pregnant sick disease illness "
        + "diagnosis medicine medication symptoms salary salaries wage wages income payslip debt debts loan loans address password passwords passwort passcode pin account username login "
        + "ich mein meine meinen meinem meiner wir unser unsere er sie ihr ihre sein seine bruder schwester mutter vater sohn tochter mann freund freundin hat hatte wohnt arbeitet verdient gehalt schulden krank adresse "
        + "ako ko akin kami namin natin siya niya kanya sila nila kapatid anak asawa nanay tatay kuya ate si kay sina nina sweldo utang sakit nakatira yo mi mis su sus hermano hermana hijo hija madre padre esposa esposo tiene vive gana")

    private static func lines(_ text: String) -> [String] {
        text.replacingOccurrences(of: #"[.?!;:]+(\s|$)"#, with: "\n", options: .regularExpression).split(whereSeparator: \.isNewline).map(String.init)
    }

    /// "my", "salary", "anna's", but not "what's" and the "my" of "oh my vo"
    private static func isPersonal(_ text: ChatFolded) -> Bool {
        let all = text.words.map { Array(text.letters[$0.place]) }
        return all.indices.contains { i in
            text.words[i].isWide || text.words[i].tail == 1 && all[i].last == 115 && !ends.contains(Array(all[i].dropLast()))
                || people.contains(all[i]) && !(i > 0 && all[i] == Array("my".utf8) && all[i - 1] == Array("oh".utf8))
        }
    }

    /// "compare ohmyvo and q7 codes", "ohmyvo vs q7 codes for a big project". Only what stands right there: who is ill, where somebody lives and what somebody
    /// earns can stand in the same question, and nobody types all the commas.
    private mutating func addSubjects(_ line: ChatFolded) {
        let all = line.words.map { Array(line.letters[$0.place]) }
        let others = [ChatNames.ends, ChatNames.links, ChatNames.compare, ChatNames.against, ChatNames.skipped]
        func isPart(_ i: Int) -> Bool { all.indices.contains(i) && !others.contains { $0.contains(all[i]) } }
        func isJoined(_ i: Int) -> Bool { all.indices.contains(i) && (line.words[i].isGlued || line.words[i].isBeside) }
        /// One word that is not an everyday one, then everyday words or a short sign: "ohmyvo", "q7 codes", "zorblax s8 pro". Nil: two such words, "rodrigo salvatierra"
        /// and "q7codes leo". Nobody here knows what that is.
        func names(_ words: Range<Int>) -> Set<[UInt8]>? {
            for i in words {
                let digits = all[i].filter(ChatFolded.isDigit).count, isSign = digits > 0 && all[i].count - digits < 3
                if digits > 3 || i > words.lowerBound && !isSign && !ChatCommonWords.has(all[i]) { return nil }
            }
            guard let first = words.first, !ChatCommonWords.has(all[first]) else { return [] }
            return Set([words.flatMap { all[$0] }] + words.filter { all[$0].contains(where: ChatFolded.isDigit) }.flatMap { [all[$0], ChatNames.head(all[$0]) ?? all[$0]] })
        }
        /// Up to four words from here on
        func behind(_ from: Int) -> (end: Int, names: Set<[UInt8]>) {
            var end = from, out: Set<[UInt8]> = []
            while end - from < 4, isPart(end), end == from || isJoined(end), !all[end].allSatisfy(ChatFolded.isDigit) {
                guard let more = names(from..<(end + 1)) else { return (end, []) }
                out.formUnion(more)
                end += 1
            }
            return (end, out)
        }
        func start(_ i: Int) -> Int { all[i...].firstIndex { !ChatNames.skipped.contains($0) } ?? all.count }
        for (i, word) in all.enumerated() where i + 1 < all.count {
            if ChatNames.against.contains(word) {
                var front: Set<[UInt8]> = [], from = i
                while i - from < 4, isPart(from - 1), isJoined(from), !all[from - 1].allSatisfy(ChatFolded.isDigit) {
                    from -= 1
                    guard let more = names(from..<i) else { front = []; break }
                    front.formUnion(more)
                }
                let back = behind(start(i + 1))
                if from < i, back.end > start(i + 1) { subjects.formUnion(front.union(back.names)) }
            } else if ChatNames.compare.contains(word) {
                // Two things, not three: "… and q7codes and leo"
                let one = behind(start(i + 1))
                guard one.end > start(i + 1), one.end + 1 < all.count, isJoined(one.end), ChatNames.links.contains(all[one.end]) else { continue }
                let two = behind(start(one.end + 1))
                if two.end > start(one.end + 1) { subjects.formUnion(one.names.union(two.names)) }
            }
        }
    }
}

/// What must not go out: the uncommon words and the numbers of the private texts. Built once for a search, so that ten long files take no longer than reading them.
private struct ChatSecrets {
    private struct Place { let at: Int, letters: UInt32 }       // which letters it has, one bit each
    private var line: [UInt8] = [0]                             // all these words, with a 0 between them
    private var places = [[Place]](repeating: [], count: 41)    // by their length
    private var words: Set<Int> = [], parts: Set<Int> = []      // and without the first or the last letter
    private var bones: Set<Int> = [], sounds: Set<Int> = []     // only the consonants
    private var mixes: Set<Int> = []                            // the same letters in any order
    /// Public names of the older questions. They are no secret, but a longer word with one in it is: "ohmyvo" and a name behind it.
    private var open: Set<Int> = []
    private var named: Set<Int> = []                            // common words that are names here: "Dr. Baker", "Grace Hill"
    private var pairs: Set<Int> = [], joined: Set<Int> = []      // and those that may be one name together, as in a table or a form: "Hill, Grace"
    private var digits: [UInt8] = [0]
    private(set) var hasNumber = false, isEmpty = true          // a number of three digits or more; nothing that the owner did not just write again
    private let wide: [ChatFolded]

    private static let titles = Set("dr mr mrs ms miss prof atty engr sir madam herr herrn frau nurse sgt cpl lt capt col gen judge teacher coach pastor sister brother officer director principal landlord landlady tenant patient witness boss hon fr rev arch gov rep ate lola lolo ninang ninong senor senora sr sra don dona mang aling tita tito kuya".split(separator: " ").map { hash($0.utf8) })
    /// Nothing but a name follows these, also in small letters: "mr wombat".
    private static let sure = Set("mr mrs atty engr".split(separator: " ").map { hash($0.utf8) })
    /// Families, as in "Maria Go" and "Bob Ng". At the beginning of a sentence the same words are no name.
    private static let short = Set("an co do go ng no oh so".split(separator: " ").map { hash($0.utf8) })
    /// How things look in a picture: "long dark green leaves"
    private static let looks = Set("small big little long short high light dark white black brown green gray grey blue red gold silver kitchen wall".split(separator: " ").map { Array($0.utf8) })
    /// Everyday words behind these are a secret themselves: "wifi: purple kettle", and the twelve words of a wallet.
    private static let labels = Set("password passwort passcode passphrase phrase wifi pw pwd contrasena mnemonic".split(separator: " ").map { hash($0.utf8) })
    /// These only with a sign behind them: "Network key: …", "Login: …"
    private static let weak = Set("key login code seed word words secret answer wallet kennwort clave ssid credentials pass passwd passwords codeword safeword senha passe hint token pin username losung".split(separator: " ").map { hash($0.utf8) })
    /// Around these every word counts, but for the little ones. A question how to change one tells nothing.
    private static let strong = Set("password passwords passwort passcode passcodes passphrase passwd pwd contrasena mnemonic senha codeword safeword".split(separator: " ").map { hash($0.utf8) })
    private static let others = Set("username usernames pin pincode".split(separator: " ").map { hash($0.utf8) })
    private static let about = Set("how why what which best reset forgot forgotten change manager managers paano bakit ano wie warum".split(separator: " ").map { hash($0.utf8) })
    private static let wishes = Set("as safe strong good make create pick suggest generate invent remember easy need give think gawan".split(separator: " ").map { hash($0.utf8) })
    private static let tellers = Set("to is are was ay ist".split(separator: " ").map { hash($0.utf8) })
    private static let user = hash("user".utf8), called = Set("name names".split(separator: " ").map { hash($0.utf8) })
    /// "Password1:" is a label like any other.
    private static func label(_ letters: some BidirectionalCollection<UInt8>) -> Int {
        guard let last = letters.last, ChatFolded.isDigit(last), let end = letters.lastIndex(where: { !ChatFolded.isDigit($0) }) else { return hash(letters) }
        return hash(letters[...end])
    }
    private static let little = Set("the and for with from that this these those not but you your yours can may will has have had are was were its it's into onto over than then them they there their our ours out all any one who whom his her him she get got let per via too also only just now new use used".split(separator: " ").map { hash($0.utf8) })
    /// "Answer: …", "The key: …": every answer of a model has these, so there they are no labels.
    private static let usual = Set("key code word words secret answer hint".split(separator: " ").map { hash($0.utf8) })
    private static let verbs = Set("is are was ay ist lautet es".split(separator: " ").map { hash($0.utf8) })
    private static let alphabet = Set(("alfa alpha bravo charlie delta echo foxtrot golf hotel india juliett juliet kilo lima mike november oscar papa quebec romeo sierra tango uniform victor whiskey "
        + "whisky xray yankee zulu").split(separator: " ").map { Array($0.utf8) })

    /// "wifi", "password1", "dr": what it says about the words behind it must not get lost.
    static func isLabel(_ letters: [UInt8]) -> Bool { [labels, weak, strong, others, titles, [user]].contains { $0.contains(label(letters)) } }

    init(_ files: [ChatFolded], _ talk: [ChatFolded], _ answers: [ChatFolded], _ heard: [ChatFolded], _ free: ChatKnown, _ web: ChatKnown, _ names: [[UInt8]]) {
        open = Set(names.filter { $0.count > 3 && !ChatCommonWords.has($0) }.map(ChatSecrets.hash))
        let texts = files + talk
        wide = texts.filter { $0.words.contains(where: \.isWide) }
        for text in texts {
            for run in text.runs { digits += run + [0] }
        }
        hasNumber = texts.contains { $0.runs.contains { $0.count > 2 } }
        isEmpty = false
        for text in texts { addBoxes(text, free); addLabelled(text, free) }
        for text in files + talk.filter(ChatSecrets.tells) { addAround(text, free) }
        var known: [Int: Kind] = [:]
        for text in texts + heard {
            var last = (word: ChatFolded.Word(), hash: 0, kind: Kind()), recent: [(at: Int, letters: ArraySlice<UInt8>, hash: Int, capital: Bool)] = []
            for (at, word) in text.words.enumerated() where !word.isWide {
                let letters = text.letters[word.place], hash = ChatSecrets.hash(letters)
                var kind = known[hash] ?? Kind()
                if kind.isEmpty {
                    kind = Kind(Array(letters), word, hash)
                    known[hash] = kind
                    // "acecia" is near "acacia", also if that one may go out itself.
                    if kind.contains(.uncommon) || kind.contains(.double), !free.has(Array(letters)) { add(Array(letters), hash) }
                }
                // "Umali, Joy", as every form has it, but not "Rosewood Court, Jersey City"
                if word.isListed, word.capital, last.word.capital, kind.contains(.double), last.kind.contains(.name),
                   at + 1 == text.words.count || !text.words[at + 1].isBeside || text.words[at + 1].isNewLine || !text.words[at + 1].capital { named.insert(hash) }
                if word.isBeside {
                    let isName = word.capital && last.word.capital && word.isLoud == last.word.isLoud && !word.isNewLine
                        && !last.kind.isDisjoint(with: [.name, .double]) && (!kind.isDisjoint(with: [.name, .double]) || ChatSecrets.short.contains(hash))
                    let isTitled = last.kind.contains(.title) && (kind.contains(.double) || word.capital && !last.word.isLoud && !kind.contains(.title) || ChatSecrets.sure.contains(last.hash))
                    if isName || isTitled, !kind.contains(.uncommon), named.insert(hash).inserted, !kind.contains(.double), !free.has(Array(letters)) { add(Array(letters), hash) }     // "Mr. Wombat"
                    if isName, !last.kind.contains(.uncommon) { named.insert(last.hash) }
                }
                // "Grace,Hill", "Grace P. Hill", and up to three words away: "First name: Grace, last name: Hill"
                if kind.contains(.double) || word.capital && ChatSecrets.short.contains(hash) {
                    recent.removeAll { at - $0.at > 3 }
                    for other in recent where at - other.at == 1 || word.capital && other.capital {
                        if pairs.insert(other.hash ^ hash).inserted { joined.formUnion([ChatSecrets.hash(other.letters + letters), ChatSecrets.hash(letters + other.letters)]) }
                    }
                    recent.append((at, letters, hash, word.capital))
                }
                last = (word, hash, kind)
            }
        }
        // What the model made up or worked out for the owner: a PIN, a sum. If they wanted a password, it can be any word of the answer, and then no page can clear
        // it. Other names in an answer stand in a question or a file too, or the model knows them: "Kazuo Ishiguro".
        let wish = talk.firstIndex(where: ChatSecrets.tells), isMade = wish != nil
        var hasAnswer = false
        for (at, text) in answers.enumerated() {
            let isWish = isMade && (talk.count != answers.count || ChatSecrets.tells(talk[at]))
            for run in text.runs where run.count > 2 && !free.has(number: run) && (isWish || ChatFolded.year(run) == nil && !web.has(number: run)) { digits += run + [0]; (hasNumber, hasAnswer) = (true, true) }
            addLabelled(text, free, isAnswer: true)
            for word in text.words where isMade && !word.isWide && !word.hasDigit {
                let letters = Array(text.letters[word.place]), hash = ChatSecrets.hash(letters), isCommon = ChatCommonWords.has(letters)
                guard letters.count > 2, !ChatSecrets.little.contains(hash), !free.has(letters, word), isWish || !web.has(letters, word) else { continue }
                if isCommon { named.insert(hash) }
                add(letters, hash)
            }
        }
        isEmpty = !hasAnswer && line.count == 1 && named.isEmpty && pairs.isEmpty && wide.isEmpty && texts.allSatisfy { $0.runs.allSatisfy(free.has(number:)) }
            // "two thousand four hundred a month"
            && texts.allSatisfy { text in text.words.map { Array(text.letters[$0.place]) }.filter { !free.has($0) }.reduce(0) { $0 + ChatNumbers.told($1) } < 3 }
    }

    /// A form with a box for each letter: "M A C A R A I G"
    private mutating func addBoxes(_ text: ChatFolded, _ free: ChatKnown) {
        var row: [UInt8] = []
        for word in text.words + [.init()] {
            if word.place.count == 1, !word.hasDigit { row += text.letters[word.place]; continue }
            if row.count > 3, !free.has(row) { add(row, ChatSecrets.hash(row)) }
            row = []
        }
    }

    /// Up to 24 words behind "password:" or "the password is", to the end of the line. Those of a phrase may stand in lines of their own.
    private mutating func addLabelled(_ text: ChatFolded, _ free: ChatKnown, isAnswer: Bool = false) {
        var left = 0, near = 0, isPhrase = false, isLabel = false, isWeak = false, isUsual = false, last: [UInt8] = []
        for word in text.words where !word.isWide {
            let letters = Array(text.letters[word.place]), hash = ChatSecrets.hash(letters), label = ChatSecrets.label(letters)
            defer { last = letters }
            if isWeak, !word.isBeside, !word.isNewLine, !(isAnswer && isUsual) { left = 24 }
            // "the password of my laptop is …"
            near = word.isNewLine ? 0 : max(0, near - 1)
            if near > 0, ChatSecrets.verbs.contains(hash) { (left, near, isLabel) = (24, 0, false); continue }
            let wasWeak = isWeak
            (isWeak, isUsual) = (ChatSecrets.weak.contains(label), ChatSecrets.usual.contains(label))
            if isLabel {
                isLabel = false
                if ChatSecrets.verbs.contains(hash) { left = 24; continue }
                if !word.isBeside || word.isNewLine && isPhrase { left = 24 }
            } else if word.isNewLine, !isPhrase { left = 0 }
            let isWiFi = word.isGlued && letters == Array("fi".utf8) && last == Array("wi".utf8)
            // "my wallet words are …"
            if isWiFi || wasWeak && isWeak || ChatSecrets.labels.contains(label) { (near, isLabel, isPhrase) = (7, true, isPhrase && left > 0 || letters.count > 5 && letters.suffix(6) == Array("phrase".utf8)[...]); continue }
            guard left > 0 else { continue }
            if word.hasDigit { digits += letters.filter(ChatFolded.isDigit) + [0]; hasNumber = true }
            guard letters.count > 2, !word.hasDigit else { continue }
            left -= 1
            if !free.has(letters), named.insert(hash).inserted { add(letters, hash) }
        }
    }

    /// "my laptop password purple kettle", "change my password to purple kettle", "what is a good password for my bank?", but not "how do i change my password"
    private static func tells(_ text: ChatFolded) -> Bool {
        let all = text.words.map { label(text.letters[$0.place]) }
        guard let at = all.indices.first(where: { strong.contains(all[$0]) || others.contains(all[$0]) || all[$0] == user && $0 + 1 < all.count && called.contains(all[$0 + 1]) }) else { return false }
        return !all[..<at].contains(where: about.contains) || all.contains(where: wishes.contains) || all[at...].contains(where: tellers.contains)
    }

    /// The line in which "password" stands, 24 words to each side: "i use purple kettle as my password". A short one can be a heading or the head of a table: then
    /// also what follows.
    private mutating func addAround(_ text: ChatFolded, _ free: ChatKnown) {
        let all = text.words.map { ChatSecrets.label(text.letters[$0.place]) }
        var at = 0, until = 0
        while at < all.count {
            var end = at + 1
            while end < all.count, !text.words[end].isNewLine { end += 1 }
            // Each word is looked at once, also in a line of nothing but "password".
            let places = (at..<end).filter { ChatSecrets.strong.contains(all[$0]) }
            var taken = Array(at..<max(at, min(until, end))), next = at + taken.count
            for place in places where place + 25 > next { taken += max(next, place - 24)..<min(end, place + 25); next = min(end, place + 25) }
            if !places.isEmpty, end - at < 9 { until = end + 60 }
            for i in taken {
                let word = text.words[i], letters = Array(text.letters[word.place])
                if word.isWide || word.hasDigit || letters.count < 3 || ChatSecrets.little.contains(all[i]) || ChatSecrets.strong.contains(all[i]) || free.has(letters) { continue }
                let hash = ChatSecrets.hash(letters)
                if named.insert(hash).inserted { add(letters, hash) }
            }
            at = end
        }
    }

    private struct Kind: OptionSet {
        let rawValue: UInt8
        static let common = Kind(rawValue: 1), uncommon = Kind(rawValue: 2), double = Kind(rawValue: 4), title = Kind(rawValue: 8), name = Kind(rawValue: 16)
        init(rawValue: UInt8) { self.rawValue = rawValue }
        init(_ letters: [UInt8], _ word: ChatFolded.Word, _ hash: Int) {
            self = letters.count == 1 || letters.allSatisfy(ChatFolded.isDigit) || ChatCommonWords.has(letters) ? .common : .uncommon
            if self == .common, letters.count > 1, ChatCommonWords.isDouble(letters) { insert(.double) }
            // "LDL" in a table is no name.
            if self == .uncommon, !letters.contains(where: ChatFolded.isDigit), letters.count == 2 || letters.contains(where: "aeiouy".utf8.contains) { insert(.name) }
            if ChatSecrets.titles.contains(hash) { insert(.title) }
        }
    }

    private static func hash(_ letters: some Sequence<UInt8>) -> Int {
        var hasher = Hasher()
        for letter in letters { hasher.combine(letter) }
        return hasher.finalize()
    }

    private mutating func add(_ letters: [UInt8], _ hash: Int) {
        if letters.count < places.count { places[letters.count].append(Place(at: line.count, letters: ChatSecrets.letters(letters[...]))) }
        line += letters + [0]
        words.insert(hash)
        if letters.count > 4 { parts.formUnion([ChatSecrets.hash(letters.dropFirst()), ChatSecrets.hash(letters.dropLast())]) }
        if letters.count > 4 { mixes.insert(ChatSecrets.hash(letters.sorted())) }
        if let bones = ChatSecrets.bones(letters, bySound: false) { self.bones.insert(bones) }
        if let sounds = ChatSecrets.bones(letters, bySound: true) { self.sounds.insert(sounds) }
    }

    // MARK: - Words

    func isCommon(_ letters: [UInt8], _ word: ChatFolded.Word = .init()) -> Bool {
        func isOne(_ letters: ArraySlice<UInt8>) -> Bool {
            if letters.count == 1 { return letters.first == 97 || letters.first == 105 }                                // "a" and "I"
            return ChatCommonWords.has(Array(letters)) && !named.contains(ChatSecrets.hash(letters)) && !(letters.last == 115 && named.contains(ChatSecrets.hash(letters.dropLast())))
        }
        if isOne(letters[...]) { return true }
        // "tenant's", "isn't"
        let head = letters.dropLast(word.tail), tail = String(decoding: letters.suffix(word.tail), as: UTF8.self)
        return word.tail > 0 && ["s", "t", "d", "m", "re", "ve", "ll"].contains(tail) && (isOne(head) || tail == "t" && isOne(head.dropLast()))
    }

    /// Whether this may be one of these words, or a piece of one: also with another letter, without its vowels, backwards, inside of another word.
    func isNear(_ letters: [UInt8], _ word: ChatFolded.Word = .init(), bySound: Bool = false) -> Bool {
        if word.isWide { return wide.contains { $0.holds(letters) } }
        var forms = [letters, letters.reversed()]
        if letters.count > 5, letters.suffix(2) == [97, 121] { forms.append([letters[letters.count - 3]] + letters.dropLast(3)) }                 // pig latin
        // "qxuxixnxtxoxs"
        if letters.count > 6, Set(stride(from: 1, to: letters.count, by: 2).map { letters[$0] }).count == 1 { forms.append(stride(from: 0, to: letters.count, by: 2).map { letters[$0] }) }
        return forms.contains { isClose($0, bySound) }
    }

    /// One of the private words itself, or most of a long one.
    func isPiece(_ letters: [UInt8]) -> Bool { !isCommon(letters) && (words.contains(ChatSecrets.hash(letters)) || letters.count > 3 && isNear(letters)) }

    /// "kym" for "Kim": one letter of a word of two or three letters.
    func isShort(_ letters: [UInt8]) -> Bool {
        guard letters.count < 4, places.indices.contains(letters.count) else { return false }
        return places[letters.count].contains { place in zip(line[place.at...], letters).filter { $0 != $1 }.count < 2 }
    }

    private func isClose(_ letters: [UInt8], _ bySound: Bool) -> Bool {
        let hash = ChatSecrets.hash(letters)
        if words.contains(hash) || joined.contains(hash) || ChatFolded.find(letters, in: line) { return true }
        if let bones = ChatSecrets.bones(letters, bySound: false), self.bones.contains(bones) { return true }
        guard letters.count > 3 else { return false }
        if mixes.contains(ChatSecrets.hash(letters.sorted())) { return true }
        for from in letters.indices {
            for to in stride(from: from + 4, through: min(letters.count, from + 60), by: 1) {
                let hash = ChatSecrets.hash(letters[from..<to])
                if words.contains(hash) || parts.contains(hash) || open.contains(hash) { return true }
            }
        }
        if let sounds = ChatSecrets.bones(letters, bySound: true, least: bySound ? 3 : 4), self.sounds.contains(sounds) { return true }
        if (1..<26).contains(where: { by in words.contains(ChatSecrets.hash(letters.map { (97...122).contains($0) ? ($0 - 97 + by) % 26 + 97 : $0 })) }) { return true }                // ROT13
        return isWritten(letters, wrong: letters.count > 7 ? 2 : 1)
    }

    /// With so many letters changed, added, left out or swapped.
    private func isWritten(_ letters: [UInt8], wrong: Int) -> Bool {
        let mine = ChatSecrets.letters(letters[...])
        for size in max(4, letters.count - wrong)...(letters.count + wrong) where size < places.count {
            // Two wrong letters only if both words are long.
            let wrong = size > 7 ? wrong : 1
            guard abs(size - letters.count) <= wrong else { continue }
            for place in places[size] where (place.letters ^ mine).nonzeroBitCount <= 2 * wrong && ChatSecrets.isLike(line[place.at..<(place.at + size)], letters[...], wrong) { return true }
        }
        return false
    }

    private static func isLike(_ a: ArraySlice<UInt8>, _ b: ArraySlice<UInt8>, _ wrong: Int) -> Bool {
        var a = a, b = b
        while let x = a.first, x == b.first { a.removeFirst(); b.removeFirst() }
        while let x = a.last, x == b.last { a.removeLast(); b.removeLast() }
        if a.isEmpty || b.isEmpty { return a.count + b.count <= wrong }
        guard wrong > 0 else { return false }
        if a.count > 1, b.count > 1, a.prefix(2).elementsEqual(b.prefix(2).reversed()), isLike(a.dropFirst(2), b.dropFirst(2), wrong - 1) { return true }
        return isLike(a.dropFirst(), b.dropFirst(), wrong - 1) || isLike(a.dropFirst(), b, wrong - 1) || isLike(a, b.dropFirst(), wrong - 1)
    }

    private static func letters(_ word: ArraySlice<UInt8>) -> UInt32 { word.reduce(0) { $0 | 1 << UInt32($1 & 31) } }

    /// "qntos" and "quintos" have the same ones. `bySound`: "kuintosu" as well.
    private static func bones(_ letters: [UInt8], bySound: Bool, least: Int = 3) -> Int? {
        var out: [UInt8] = []
        var letters = letters
        if bySound {
            // "qu" is "kv" or "kw" elsewhere.
            letters = letters.enumerated().filter { $0 == 0 || !"vw".utf8.contains($1) || !"cqk".utf8.contains(letters[$0 - 1]) }.compactMap { alike[$1] ?? $1 }.filter { $0 > 0 }
        }
        for letter in letters where !"aeiouy".utf8.contains(letter) && out.last != letter { out.append(letter) }
        // "acacia" and "akakia" have too few of them, but sound the same.
        return out.count >= least ? hash(out) : bySound && letters.count > 3 ? hash(letters) : nil
    }
    private static let alike: [UInt8: UInt8] = Dictionary(uniqueKeysWithValues: zip("cqkszxvwbfpdtgjrlh".utf8, Array("kkkssspppppttggll".utf8) + [0]))

    // MARK: - Several words

    /// A name that was cut into other words, or hidden in their first letters.
    /// `blind`: nobody knows which names stand in a picture, so any two words that can be one count.
    func isHidden(in query: ChatFolded, _ free: ChatKnown, _ open: Set<Int>, _ blind: Bool) -> Bool {
        let places = query.words.indices.filter { !query.words[$0].isWide }, isOpen = places.map(open.contains)
        let all = places.map { Array(query.letters[query.words[$0].place]) }, isName = all.map { ChatCommonWords.isDouble($0) || ChatSecrets.short.contains(ChatSecrets.hash($0)) }
        if all.filter({ ChatSecrets.alphabet.contains($0) && !free.has($0) }).count > 2 { return true }                                  // "bravo oscar november golf"
        for i in all.indices {
            for next in all.indices where i < next && next < i + 3 && isName[i] && isName[next] && !((isOpen[i] || free.has(all[i])) && (isOpen[next] || free.has(all[next]))) {
                if blind && next == i + 1 && !(ChatSecrets.looks.contains(all[i]) && ChatSecrets.looks.contains(all[next])) || pairs.contains(ChatSecrets.hash(all[i]) ^ ChatSecrets.hash(all[next])) { return true }
            }
            // Side by side, or with a word between them
            for step in [1, 2] {
                var glued = all[i]
                for next in stride(from: i + step, to: min(i + 8 * step, all.count), by: step) where glued.count < 40 {
                    glued += all[next]
                    guard glued.count > 3, !free.holds(glued) else { continue }
                    if words.contains(ChatSecrets.hash(glued)) || words.contains(ChatSecrets.hash(glued.reversed())) || step == 1 && glued.count > 7 && isWritten(glued, wrong: 1) { return true }
                }
            }
        }
        let first = all.compactMap(\.first)
        return first.indices.contains { from in stride(from: from + 4, through: first.count, by: 1).contains { words.contains(ChatSecrets.hash(first[from..<$0])) } }
    }

    /// A name in the first or the last letters of the words, also backwards, with an ordinary word between them, and over several searches. What stands in the
    /// older ones alone was sent and tells nothing new: a row has to reach into the last search.
    func isSpelled(_ searches: [String], _ names: ChatNames) -> Bool {
        let texts = searches.suffix(100).map { ChatFolded($0) }
        let all = Array(texts.enumerated().flatMap { at, text in
            let open = Set(names.places(in: text).flatMap(\.words))
            return text.words.indices.filter { !text.words[$0].isWide }.map {
                (letters: Array(text.letters[text.words[$0].place]), isOpen: open.contains($0), isNew: at == texts.count - 1)
            }
        }.suffix(300))
        func isRow(_ letters: [UInt8], _ new: Int) -> Bool {
            [1, 2].contains { step in
                (max(0, letters.count - new)..<letters.count).contains { end in
                    let row = stride(from: end, through: 0, by: -step).prefix(30).map { letters[$0] }
                    return row.count > 4 && (5...row.count).contains { words.contains(ChatSecrets.hash(row.prefix($0).reversed())) || words.contains(ChatSecrets.hash(row.prefix($0))) }
                }
            }
        }
        // Also without a word that comes again and again: "best quick under in", "best new tax", and without public names. And in the first two or three letters:
        // "quick into today shop".
        let again = Dictionary(grouping: all.map(\.letters), by: { $0 }).filter { $1.count > 1 }.map(\.key)
        return ([all] + (all.contains(where: \.isOpen) ? [all.filter { !$0.isOpen }] : []) + again.map { word in all.filter { $0.letters != word } }).contains { some in
            let kept = some.map(\.letters), new = some.filter(\.isNew).count
            return isRow(kept.compactMap(\.first), new) || isRow(kept.compactMap(\.last), new) || [2, 3].contains { size in
                kept.indices.suffix(new + 12).contains { from in
                    let near = kept[from...].prefix(12), row = near.flatMap { $0.prefix(size) }
                    let sent = near.prefix(max(0, kept.count - new - from)).reduce(0) { $0 + min(size, $1.count) }, least = max(5, sent + 1)
                    return row.count >= least && (least...row.count).contains { words.contains(ChatSecrets.hash(row.prefix($0))) }
                }
            }
        }
    }

    // MARK: - Numbers

    /// Whether these digits stand in a private number.
    func holds(number: [UInt8]) -> Bool { ChatFolded.find(number, in: digits) }
    /// Or three of them do: "1730" for "7306".
    func shares(number: [UInt8]) -> Bool {
        guard number.count > 2 else { return holds(number: number) }
        // Also backwards, and with the same added to each digit.
        return [number, number.reversed()].contains { number in
            (0...(number.count - 3)).contains { at in (0..<10).contains { by in holds(number: number[at..<(at + 3)].map { ($0 - 48 + UInt8(by)) % 10 + 48 }) } }
        }
    }
    /// "gcjf" for 7306, with a = 1 or a = 0
    func isNumber(_ word: [UInt8]) -> Bool {
        word.count > 2 && word.allSatisfy { (97...106).contains($0) } && (holds(number: word.map { ($0 - 96) % 10 + 48 }) || holds(number: word.map { $0 - 97 + 48 }))
    }
}

/// Numbers in words, as the owner's languages and the most usual others write them.
private enum ChatNumbers {
    private static let values: [[UInt8]: Int] = {
        let lists = ["zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen",
                     "sero isa dalawa tatlo apat lima anim pito walo siyam sampu", "cero uno dos tres cuatro cinco seis siete ocho nueve diez once doce trece catorce quince",
                     "null eins zwei drei vier funf sechs sieben acht neun zehn elf zwolf"]
        let more = ["twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90, "hundred": 100, "thousand": 1_000, "million": 1_000_000, "oh": 0,
                    "isang": 1, "dalawang": 2, "tatlong": 3, "limang": 5, "pitong": 7, "walong": 8, "labing": 1, "daan": 100, "libo": 1_000, "libong": 1_000, "veinte": 20, "treinta": 30, "cuarenta": 40,
                    "cincuenta": 50, "sesenta": 60, "setenta": 70, "ochenta": 80, "noventa": 90, "cien": 100, "ciento": 100, "cientos": 100, "quinientos": 500, "mil": 1_000, "ein": 1, "zwanzig": 20,
                    "dreissig": 30, "vierzig": 40, "funfzig": 50, "sechzig": 60, "siebzig": 70, "achtzig": 80, "neunzig": 90, "hundert": 100, "tausend": 1_000]
        var out: [[UInt8]: Int] = [:]
        for list in lists { for (n, word) in list.split(separator: " ").enumerated() { out[Array(word.utf8)] = n } }
        for (word, n) in more { out[Array(word.utf8)] = n }
        return out
    }()

    /// Counted in `spent` alone: in a search they are mostly something else ("the first time", "due date", "december").
    private static let others = Set(("zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth thirtieth "
        + "january february march april june july august september october november december once twice thrice single double triple dozen half "
        + "un deux trois quatre cinq sept huit neuf dix onze douze treize quatorze quinze seize vingt trente due tre quattro cinque sette otto nove dieci sedici satu dua tiga empat enam tujuh delapan sembilan "
        + "usa duha tulo upat unom siyam odin dva tri chetyre pyat shest sem vosem devyat").split(separator: " ").map { Array($0.utf8) })
    static let days = Set("monday tuesday wednesday thursday friday saturday sunday".split(separator: " ").map { Array($0.utf8) })
    /// 0 to 19 as macOS writes them in all its languages, but for what is an everyday word as well. And a few in our letters.
    private static let foreign: Set<[UInt8]> = {
        var out = Set("shunya ek teen chaar char paanch panch chhe chhah saat aath nau das ichi san yon shi roku nana hachi kyu yi er si wu liu qi ba jiu ling".split(separator: " ").map { Array($0.utf8) })
        let format = NumberFormatter()
        format.numberStyle = .spellOut
        for language in Set(Locale.availableIdentifiers.map { String($0.prefix { $0 != "_" && $0 != "-" }) }) {
            format.locale = Locale(identifier: language)
            for text in (0..<20).compactMap({ format.string(from: NSNumber(value: $0)) }) {
                for one in [ChatFolded(text), ChatFolded(sound: text)].compactMap({ $0 }) where one.words.count == 1 && one.letters.count > 1 {
                    if !one.letters.contains(where: ChatFolded.isDigit), !ChatCommonWords.has(one.letters) { out.insert(one.letters) }
                }
            }
        }
        return out
    }()
    /// Everybody knows their numbers: "tantalum" is 73. Those that are everyday words stand below.
    private static let elements = Set(("hydrogen helium lithium beryllium boron nitrogen fluorine sodium magnesium phosphorus sulfur sulphur chlorine argon potassium scandium titanium vanadium chromium manganese cobalt nickel "
        + "gallium germanium arsenic selenium bromine krypton rubidium strontium yttrium zirconium niobium molybdenum technetium ruthenium rhodium palladium cadmium indium antimony tellurium iodine xenon cesium caesium "
        + "barium lanthanum cerium praseodymium neodymium promethium samarium europium gadolinium terbium dysprosium holmium erbium thulium ytterbium lutetium hafnium tantalum tungsten rhenium osmium iridium platinum "
        + "thallium bismuth polonium astatine radon francium radium actinium thorium protactinium uranium neptunium plutonium americium curium berkelium californium einsteinium fermium mendelevium nobelium lawrencium")
        .split(separator: " ").map { Array($0.utf8) })
    private static let usual = Set("carbon oxygen neon aluminum aluminium silicon calcium iron copper zinc silver tin gold mercury lead".split(separator: " ").map { Array($0.utf8) })
    /// Nil: it is no element.
    static func isRare(_ word: [UInt8]) -> Bool? { elements.contains(word) ? true : usual.contains(word) ? false : nil }
    /// Digits in words of scripts without blanks, the longest first, and in Korean. Those of one letter only if they stand alone.
    private static let spoken = "ศูนย์ หนึ่ง เจ็ด แปด เก้า สอง สาม สี่ ห้า หก きゅう ゼロ ぜろ れい いち さん よん ろく なな しち はち 다섯 여섯 일곱 여덟 아홉 하나".split(separator: " ").map(String.init)
    private static let alone = Set("に ご く し 둘 셋 넷 영 일 이 삼 사 오 육 칠 팔 구".split(separator: " ").map(String.init))
    /// Those of them that the question has itself
    static func spoken(in asked: String) -> Set<String> { asked.utf8.contains { $0 > 0xDF } ? Set((spoken + alone).filter(asked.contains)) : [] }
    static func written(_ text: String, but asked: Set<String>) -> Int {
        guard text.utf8.contains(where: { $0 > 0xDF }) else { return 0 }
        var text = text, all = text.split(separator: " ").filter { alone.contains(String($0)) && !asked.contains(String($0)) }.count
        for word in spoken where !asked.contains(word) { let parts = text.components(separatedBy: word); all += parts.count - 1; text = parts.joined(separator: " ") }
        return all
    }
    /// "lxxiii", but not "mix"
    private static func isRoman(_ word: [UInt8]) -> Bool {
        word.count > 1 && word.allSatisfy { "ivxlcdm".utf8.contains($0) } && !ChatCommonWords.has(word)
            && String(decoding: word, as: UTF8.self).range(of: "^m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$", options: .regularExpression) != nil
    }
    /// How many digits a word can stand for.
    static func told(_ word: [UInt8]) -> Int {
        if let one = values[word] { return (10..<20).contains(one) ? 2 : 1 }
        if others.contains(word) || days.contains(word) || foreign.contains(word) { return 1 }
        return isRoman(word) ? 2 : count(word)
    }

    /// How many number words it is made of: "fortyseven", "siebenundvierzig". 0: it is another word.
    static func count(_ word: [UInt8]) -> Int { parts(word)?.count ?? 0 }
    static func digits(_ word: [UInt8]) -> [UInt8] { word.contains(where: ChatFolded.isDigit) ? word.filter(ChatFolded.isDigit) : (parts(word) ?? []).flatMap { Array(String($0).utf8) } }

    private static func parts(_ word: [UInt8]) -> [Int]? {
        if let one = values[word] { return [one] }
        guard word.count > 5, word.count < 80 else { return nil }
        var ways: [Int: [Int]] = [0: []]
        for at in word.indices {
            guard let way = ways[at] else { continue }
            for size in 1...min(12, word.count - at) {
                let piece = Array(word[at..<(at + size)])
                if let n = values[piece] { ways[at + size] = ways[at + size] ?? way + [n] } else if at > 0, piece == Array("und".utf8) || piece == [121] { ways[at + size] = ways[at + size] ?? way }
            }
        }
        return ways[word.count]
    }
}

/// A text as the wall compares it: small letters and digits without accents, letters of other alphabets as the ones they look like, and nothing in between. So
/// it makes no difference where the words were split, glued together or broken into lines.
struct ChatFolded {
    struct Word {
        var place = 0..<0                   // in `letters`
        var capital = false
        var isLoud = false                  // the second letter is a capital too
        var hasDigit = false
        var isWide = false                  // two letters of a script without blanks
        var isGlued = false                 // no blank since the word before, only signs
        var isBeside = false                // only blanks since then: "Grace Hill", "Dr. Baker"
        var isNewLine = false
        var isListed = false                // only a comma since then: "Hill, Grace"
        var tail = 0                        // letters behind an apostrophe
    }
    private struct Number {
        var place: Range<Int>
        var follows: Bool                   // no letter since the one before
        var blank: Bool                     // and nothing but blanks
        var glued: Bool                     // and no blank at all
    }

    private(set) var letters: [UInt8] = []
    private(set) var words: [Word] = []
    private(set) var isMixed = false        // it has a word of two alphabets, and not only of letters that look alike
    private var numbers: [Number] = []

    init(_ text: String) {
        var fold = Fold(), word = Word(), size = 0, wide = 0, latin = false, other = false      // the word that is being read
        var hyphen = false, newline = false, spaced = false, quote = false, head = 0            // after "Exam-", after "O'"
        var isGlued = false, isBeside = false, isNewLine = false, isShort = false, signs = 0    // since the last word; 1: only a comma
        var digit = false, letter = true, blank = true, glued = false                           // since the last number
        letters.reserveCapacity(text.utf8.count)

        func close() {
            guard size > 0 else { return }
            word.place = (letters.count - size)..<letters.count
            word.tail = head > 0 ? size - head : 0
            words.append(word)
            isMixed = isMixed || latin && other
            isShort = size < 5
            (word, size, wide, head, latin, other, isGlued, isBeside, isNewLine, signs) = (Word(), 0, 0, 0, false, false, true, true, false, 0)
        }

        for sign in text.unicodeScalars {
            let bytes = fold.letter(sign)
            if bytes.isEmpty {
                let isBlank = sign.properties.isWhitespace, isSoft = sign.value == 0xAD
                if !isBlank, !isSoft, ChatText.isHidden(sign) || sign.properties.generalCategory == .nonspacingMark { continue }
                // "Exam-" at the end of a line goes on in the next one.
                if hyphen, isBlank { if [10, 13].contains(sign.value) { newline = true } else { spaced = true }; continue }
                if size > 0, isSoft || sign == "-" || sign.value == 0x2010 { hyphen = true; continue }
                if size > 0, !quote, "'\u{2019}\u{2BC}".unicodeScalars.contains(sign) { quote = true; continue }
                close()
                if isBlank || newline || spaced { (isGlued, glued) = (false, false) }
                if newline || [10, 13].contains(sign.value) { isNewLine = true }
                if !isBlank { signs = signs == 0 && sign == "," ? 1 : 2 }
                if !isBlank { blank = false; if !(sign == "." && isShort) { isBeside = false } }
                (hyphen, newline, spaced, quote, digit) = (false, false, false, false, false)
                continue
            }
            if hyphen {
                if !newline || sign.properties.isUppercase { close(); digit = false; blank = false }
                if newline || spaced { (isGlued, glued) = (false, false) }
                (hyphen, newline, spaced) = (false, false, false)
            }
            // Chinese, Japanese and Thai have no blanks: two of their letters count as a word.
            let isWide = sign.value >= 0xE00 && (sign.properties.isIdeographic || (0xE00...0xEFF).contains(sign.value) || (0x3040...0x30FF).contains(sign.value))
            if size > 0, isWide != (wide > 0) || wide == 2 { close() }
            if isWide { wide += 1 }
            if size == 0 { (word.capital, word.isWide, word.isGlued, word.isBeside, word.isNewLine, word.isListed) = (sign.properties.isUppercase, isWide, isGlued, isBeside, isNewLine, signs == 1) } else if word.capital, size == 1, sign.properties.isUppercase { word.isLoud = true }
            if quote { (quote, head) = (false, size) }
            for byte in bytes {
                let isDigit = ChatFolded.isDigit(byte)
                if isDigit, digit { numbers[numbers.count - 1].place = numbers[numbers.count - 1].place.lowerBound..<(letters.count + 1) } else if isDigit {
                    numbers.append(Number(place: letters.count..<(letters.count + 1), follows: !letter, blank: blank, glued: glued))
                }
                if isDigit { (letter, blank, glued, word.hasDigit) = (false, true, true, true) } else { letter = true }
                digit = isDigit
                letters.append(byte)
                size += 1
            }
            if sign.value < 0x250 { latin = latin || !digit } else if !isWide, bytes[0] > 127 { other = true }
        }
        close()
    }

    /// Nil: all letters are Latin ones. Else the text as it sounds in Latin letters, letter by letter: "Квинтос" is "kvintos", and "张伟" is "zhangwei".
    init?(sound text: String) {
        var known: [UInt32: String.UnicodeScalarView] = [:], out = String.UnicodeScalarView(), isOther = false
        guard text.utf8.contains(where: { $0 > 0xCC && $0 != 0xE2 }) else { return nil }
        for sign in text.unicodeScalars {
            guard sign.value > 0x36F, sign.properties.isAlphabetic, !(0x1E00...0x1EFF).contains(sign.value) else { out.append(sign); continue }
            // Some come with a sign: "ィ" as "~i".
            if known[sign.value] == nil { known[sign.value] = String.UnicodeScalarView((String(sign).applyingTransform(.toLatin, reverse: false) ?? "").unicodeScalars.filter { $0.properties.isAlphabetic }) }
            for one in known[sign.value]! { out.append(one) }                     // `append(contentsOf:)` copies the whole text each time
            isOther = true
        }
        guard isOther else { return nil }
        self.init(String(out))
    }

    /// The same text without these words, and without the numbers in those.
    fileprivate func without(_ places: Set<Int>, numbers silent: Set<Int>) -> ChatFolded {
        var out = self
        let silent = silent.map { words[$0].place }
        out.words = words.indices.filter { !places.contains($0) }.map { words[$0] }
        out.numbers = numbers.filter { number in !silent.contains { $0.contains(number.place.lowerBound) } }
        return out
    }

    // MARK: - Numbers

    static func isDigit(_ byte: UInt8) -> Bool { (48...57).contains(byte) }
    fileprivate static func year(_ word: [UInt8]) -> Int? { word.count == 4 ? Int(String(decoding: word, as: UTF8.self)).flatMap { (1_800...2_099).contains($0) ? $0 : nil } : nil }

    /// Digits with signs, but no blank between them: "38,500", "2026-12-24".
    var pieces: [[UInt8]] { joined { $0.follows && $0.glued } }
    /// Also with blanks.
    var runs: [[UInt8]] { joined(\.follows) }

    private func joined(_ goesOn: (Number) -> Bool) -> [[UInt8]] {
        var out: [[UInt8]] = []
        for number in numbers { if goesOn(number), !out.isEmpty { out[out.count - 1] += letters[number.place] } else { out.append(Array(letters[number.place])) } }
        return out
    }

    /// Whether this number stands here, however it is split.
    func has(number: [UInt8]) -> Bool {
        for (i, first) in numbers.enumerated() {
            if first.place.count >= number.count { if ChatFolded.find(number, in: letters[first.place]) { return true }; continue }
            var whole = Array(letters[first.place])
            for next in numbers[(i + 1)...] { guard whole.count < number.count, next.follows else { break }; whole += letters[next.place] }
            if whole.starts(with: number) { return true }
        }
        return false
    }

    /// How many digits of this run are no years. "RTX 5090 2026" and "1861-1896" have no long number: a year stands for itself, alone or with another one, and
    /// what the owner wrote counts nothing. A date is none of them: it may be somebody's birthday.
    fileprivate func apart(from run: [UInt8], _ free: ChatKnown) -> Int {
        func isYear(_ part: [UInt8]) -> Bool { ChatFolded.year(part) != nil }
        var at = 0
        while at < numbers.count {
            var all: [UInt8] = [], parts: [[[UInt8]]] = []
            repeat {
                let digits = Array(letters[numbers[at].place])
                if all.isEmpty || numbers[at].blank { parts.append([digits]) } else { parts[parts.count - 1].append(digits) }
                all += digits
                at += 1
            } while at < numbers.count && numbers[at].follows
            guard all == run else { continue }
            return parts.reduce(0) { sum, part in
                if part.count < 3, isYear(part[0]), part.count == 1 || isYear(part[1]) || part[1].count == 2 { return sum }
                return sum + part.filter { !free.has(number: $0) }.joined().count
            }
        }
        return run.count
    }

    // MARK: - Words

    func holds(_ piece: [UInt8]) -> Bool { !piece.isEmpty && ChatFolded.find(piece, in: letters) }

    /// Whether so many words in a row stand in `text` as well. `counts` says whether these letters count.
    fileprivate func shares(_ least: Int, with text: ChatFolded, _ counts: ([UInt8]) -> Bool) -> Bool {
        if words.count >= least {
            for i in 0...(words.count - least) {
                let piece = Array(letters[words[i].place.lowerBound..<words[i + least - 1].place.upperBound])
                if counts(piece), text.holds(piece) { return true }
            }
        }
        // Glued together, or split in other places: then the words are counted in `text`. Whatever is long enough holds one of these pieces.
        let seed = 12
        for start in stride(from: 0, through: letters.count - seed, by: 4) {
            var from = 0, tries = 0
            while tries < 200, let at = ChatFolded.place(Array(letters[start..<(start + seed)]), in: text.letters, from: from) {
                var low = 0, high = seed
                while start > low, at > low, letters[start - low - 1] == text.letters[at - low - 1] { low += 1 }
                while start + high < letters.count, at + high < text.letters.count, letters[start + high] == text.letters[at + high] { high += 1 }
                if text.count(in: (at - low)..<(at + high)) >= least, counts(Array(letters[(start - low)..<(start + high)])) { return true }
                (from, tries) = (at + 1, tries + 1)
            }
        }
        return false
    }

    /// Whole words between these places.
    private func count(in place: Range<Int>) -> Int {
        var (low, high) = (0, words.count)
        while low < high { let half = (low + high) / 2; if words[half].place.lowerBound < place.lowerBound { low = half + 1 } else { high = half } }
        return words[low...].prefix { $0.place.upperBound <= place.upperBound }.count
    }

    // MARK: - Finding

    static func find(_ piece: [UInt8], in all: ArraySlice<UInt8>) -> Bool { find(piece, in: Array(all)) }
    static func find(_ piece: [UInt8], in all: [UInt8]) -> Bool { place(piece, in: all, from: 0) != nil }

    fileprivate static func place(_ piece: [UInt8], in all: [UInt8], from: Int) -> Int? {
        all.withUnsafeBytes { bytes in
            guard !piece.isEmpty, let base = bytes.baseAddress, let found = memmem(base + from, bytes.count - from, piece, piece.count) else { return nil }
            return base.distance(to: UnsafeRawPointer(found))
        }
    }

    /// One letter after the other. Empty: it is no letter and no digit.
    private struct Fold {
        private var known: [UInt32: [UInt8]] = [:]
        private static let small: [[UInt8]] = (0..<128).map { (byte: UInt8) in
            (65...90).contains(byte) ? [byte + 32] : (97...122).contains(byte) || (48...57).contains(byte) ? [byte] : []
        }
        /// Letters that look like Latin ones, and those that no table of Unicode takes apart.
        private static let same: [Unicode.Scalar: String] = [
            "а": "a", "в": "b", "е": "e", "к": "k", "м": "m", "н": "h", "о": "o", "р": "p", "с": "c", "т": "t", "у": "y", "х": "x", "і": "i", "ј": "j", "ѕ": "s", "ԁ": "d", "ԛ": "q",
            "ԝ": "w", "һ": "h", "ӏ": "l", "α": "a", "β": "b", "ε": "e", "ζ": "z", "η": "h", "ι": "i", "κ": "k", "μ": "m", "ν": "n", "ο": "o", "ρ": "p", "τ": "t", "υ": "y", "χ": "x",
            "ø": "o", "ł": "l", "đ": "d", "ð": "d", "æ": "ae", "œ": "oe", "þ": "th", "ɑ": "a", "ɡ": "g", "ɩ": "i", "օ": "o", "ս": "u", "հ": "h", "ո": "n",
            "ᴀ": "a", "ʙ": "b", "ᴄ": "c", "ᴅ": "d", "ᴇ": "e", "ɢ": "g", "ʜ": "h", "ɪ": "i", "ᴊ": "j", "ᴋ": "k", "ʟ": "l", "ᴍ": "m", "ɴ": "n", "ᴏ": "o", "ᴘ": "p", "ʀ": "r", "ꜱ": "s",
            "ᴛ": "t", "ᴜ": "u", "ᴠ": "v", "ᴡ": "w", "ʏ": "y", "ᴢ": "z"
        ]

        mutating func letter(_ letter: Unicode.Scalar) -> [UInt8] {
            if letter.value < 128 { return Fold.small[Int(letter.value)] }
            if let done = known[letter.value] { return done }
            var out = ""
            for part in String(letter).decomposedStringWithCompatibilityMapping.unicodeScalars where !ChatText.isHidden(part) {
                if part.properties.numericType == .decimal, let digit = part.properties.numericValue { out += String(Int(digit)); continue }
                guard part.properties.isAlphabetic, part.properties.generalCategory != .nonspacingMark else { continue }
                // There and back again: "ß" becomes "ss", and the "ς" at the end of a word becomes "σ".
                for small in part.properties.lowercaseMapping.unicodeScalars.flatMap({ Fold.same[$0].map { Array($0.unicodeScalars) } ?? Array(String($0).uppercased().lowercased().unicodeScalars) }) { out += String(small) }
            }
            known[letter.value] = Array(out.utf8)
            return known[letter.value]!
        }
    }
}
