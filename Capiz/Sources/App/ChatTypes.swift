import CoreGraphics
import Foundation

/// The "Chat" section: what its parts share, and what the pages and Capiz tell each other. The other side of this contract is
/// `Web/studio/pages/local-chat/engine.mjs`; `tests/chat/contract/*.json` holds examples of everything, and tests on both sides read them.
/// This file needs only `CodeTypes.swift` and does nothing by itself: no process, no network, no disk.

// MARK: - Errors (section 8 of the plan)

/// The only texts with which a `chat.*` command may fail, and the only values of `error` and `code` in a shape. What the owner reads for
/// each one stands in `tests/chat/contract/errors.json`.
enum ChatErrorCode: String, Codable, CaseIterable {
    case omlx_missing, omlx_off, omlx_other, needs_key, bad_key
    case no_model, not_loaded, loading, busy, too_many, no_memory, model_refused, too_long, cut, model_error, no_eyes, bad_picture
    case file_type, file_big, file_many, file_heavy, file_secret, file_place, file_cloud, file_guard, file_broken, file_locked, file_empty
    case web_busy, web_none, web_setup, web_full, web_key, web_used, page_private, page_none, page_kind, page_gone, page_refused, page_slow, page_empty
    case voice_denied, voice_mic, voice_load, voice_no
    case offline, no_space, gone, not_now, need_click, bad_request

    /// What keeps this model from answering now; nil: nothing. A model that is loaded can be asked while oMLX loads another one. Another engine loads what
    /// it is asked for by itself, and many never say what is loaded: there it is enough that the model is in its list.
    static func of(_ omlx: CodeOmlx, model: String) -> ChatErrorCode? {
        switch omlx.state {
        case .needsKey: return .needs_key
        case .badKey: return .bad_key
        case .off, .unknown: return .omlx_off
        case .missing: return omlx.error == .omlx_other ? .omlx_other : .omlx_missing
        case .searching: return .loading
        case .loading where omlx.models.isEmpty: return .loading
        case .ready, .loading:
            guard let found = omlx.models.first(where: { $0.id == model }) else { return .no_model }
            return found.loading ? .loading : found.loaded || omlx.other != nil ? nil : .not_loaded
        }
    }
}

/// `detail` is for the details at the answer. It may hold oMLX's own words, so it never goes into a log, and it has passed
/// `ChatOmlx.withoutKey` and `ChatLimit.detail` before it gets here.
struct ChatError: Error, Equatable {
    var code: ChatErrorCode
    var detail: String? = nil
    init(_ code: ChatErrorCode, detail: String? = nil) { self.code = code; self.detail = detail }
}

// MARK: - Limits

/// Every number of the plan, once. Texts are counted in UTF-16, as JavaScript counts, unless it says bytes or characters.
enum ChatLimit {
    // What a command may bring
    static let text = 200_000, draft = 200_000, title = 120, find = 200, hits = 100, hitsAtOnce = 50, near = 1_000, url = 2_048
    static let key = 512, model = 300, copyBytes = 1 << 20, pageText = 200_000
    static let parts = 2_000, partsText = 200_000
    static let vars = 120, varName = 60, varValue = 200
    static let request = 30 << 20, requestWithoutPaste = 3 << 20        // bytes; 20 MB are 27 MB as base64. Checked before the table
    static let textSizes = [14, 15, 17, 19, 22]
    static let clickSeconds = 10.0

    // Files (9 R)
    static let files = 10, pictures = 6, fileBytes = 25 << 20, pictureBytes = 20 << 20
    static let filesPerChat = 999, sourcesPerChat = 999                 // the marks have three digits
    static let fileName = 120                                           // as `ChatText.line` cuts it, everywhere
    static let fileText = 2_000_000, pages = 99_999                     // characters of one file; five digits in a mark
    static let portion = 100, scanPortion = 5, scanAtOnce = 20, scanAll = 100
    static let fileSeconds = 300.0                                       // the runs of the helper for one file, and as much again to recognise its text
    static let readerSeconds = 30.0, scanSeconds = 120.0, readerMemory = 700 << 20, readerOutput = 16 << 20, readerLook = 0.02
    static let pictureSide = 1_536, pictureQuality = 0.9, drawWidth = 1_100, smallSide = 320     // `.send.jpg`, a page, `.small.jpg`

    // One answer
    static let answers = 2, answerBytes = 8 << 20, detail = 2_000
    static let silence = 600.0, quiet = 15.0, runningSeconds = 2.0      // seconds
    static let batchSeconds = 0.05, levelSeconds = 0.1, draftSeconds = 1.0
    static let context = 131_072, answerTokens = 16_384, spareTokens = 1_024
    static let filesShare = 0.5, talkShare = 0.2

    // Web (9 N)
    static let aside = 600                                              // letters that a model writes beside its calls, and that are no part of the answer
    static let toolTokens = 800                                         // with less room left nothing is searched or opened any more
    // Of one answer. `lost`: so many pages that could not be read count for nothing. `perSite`: pages that are asked of one site. `few…`: beside files, pictures and
    // pasted text, where every search and every page of a stranger is one more way out for them
    static let searches = 10, opened = 14, lost = 6, rounds = 26, perSite = 3, fewSearches = 3, fewOpened = 4
    static let held = 4, searchTries = 3, wallSeconds = 4.0, words = 200, webText = 20_000, webAddress = 120
    static let leastAnswer = 12_288                                     // tokens that results and pages leave for the answer
    static let thinPage = 200, picturePages = 3                         // letters: with fewer a page says nothing. So many pages of an answer bring their pictures
    static let pasted = 20, ownText = 300                               // pieces of a question; without them a longer one counts as pasted, see `ChatMessage.own`
    static let kept = 100                                               // so many private things in a text that the owner calls his own; with more, all of it stays here
    static let fetchBytes = 2 << 20, fetchSeconds = 15.0, redirects = 3
    static let asked = 20                                               // results the search service is asked for; the best `found` of them go to the model
    static let found = 10, sourceTitle = 200, snippet = 600             // of a list of results: strangers write it, so it can't be endless
    static let passage = 1_500                                          // the same in a search on a site whose pages can't be opened (`ChatSite.isShut`): this is all there is
    static let hitBefore = 60, hitAfter = 120

    // Pictures of a page that was opened. `Offers`: so many are looked at to find the three, some are too small or can't be read
    static let webPictures = 3, webPictureOffers = 6, webPictureBytes = 4 << 20
    static let webPictureSeconds = 6.0                                  // for all of one page together
    static let webPictureSide = 1_200, webPictureLeast = 200, webPictureAlt = 200

    static let listenSeconds = 300.0
    static let windows = 5
    static let windowSize = CGSize(width: 460, height: 640), windowSmallest = CGSize(width: 420, height: 480)
}

// MARK: - Text

/// Small things that several parts have to do in the same way. Pure, any thread.
enum ChatText {
    /// Halves of letters become "\u{FFFD}". JavaScript's `slice`, `NSString` and PDFs can have them, and `JSONSerialization` fails with one: the
    /// question could then never be sent. For every text that comes from outside of Swift.
    static func whole(_ text: String) -> String { String(decoding: Array(text.utf8), as: UTF8.self) }

    /// Where a piece stands in a text, in UTF-16.
    static func places(of piece: String, in text: String, _ how: NSString.CompareOptions = .literal) -> [Range<Int>] {
        let all = text as NSString
        var out: [Range<Int>] = [], from = 0
        while from < all.length, !piece.isEmpty {
            let found = all.range(of: piece, options: how, range: NSRange(location: from, length: all.length - from))
            guard found.location != NSNotFound, found.length > 0 else { break }
            out.append(found.location..<(found.location + found.length))
            from = found.location + found.length
        }
        // "é" can be one sign or two. For Swift both are the same text.
        return out.isEmpty && how == .literal && text.contains(piece) ? places(of: piece, in: text, []) : out
    }

    /// The beginning, at most `size` in UTF-16, never through a letter.
    static func cut(_ text: String, _ size: Int) -> String {
        guard text.utf16.count > size else { return text }
        let units = text.utf16
        var end = units.index(units.startIndex, offsetBy: max(0, size))
        while end.samePosition(in: text.unicodeScalars) == nil { end = units.index(before: end) }
        // A letter can have many parts (flags, families). Only a little way back: a stranger's text may have a "letter" without end.
        var whole = end
        for _ in 0..<40 {
            if whole.samePosition(in: text) != nil { return String(text[..<whole]) }
            whole = text.unicodeScalars.index(before: whole)
        }
        return String(text.unicodeScalars[..<end])
    }

    /// One line without anything that can't be seen, but for the joiners of emoji and some scripts. For titles and for names of files, sources and sites.
    static func line(_ text: String, _ size: Int) -> String { line(text, size) { isHidden($0) && !joiners.contains($0.value) } }

    /// Search words in the one plain form in which they are checked, shown and sent. There must not be a second way to write the same search: capitals, accents,
    /// round digits, letters that nobody sees and signs ("aPartment", "rent.-./---/", "❼❸") could carry something out in a search that looks harmless. No search
    /// needs them. Signs stay where they belong to a word: "e-mail", "at&t", "c++", ".net", "35°c", "$200".
    static func words(_ text: String) -> String {
        var words = plain(text)
        for _ in 0..<4 {                                // what is cut off at the end can leave a sign behind
            let next = plain(words)
            if next == words { break }
            words = next
        }
        return words
    }

    /// Every letter in its usual form, and "3¾ cups" as "3 3/4 cups"
    static func even(_ text: String) -> String {
        let text = String(String.UnicodeScalarView(whole(text).unicodeScalars.flatMap { $0.properties.numericType == .numeric && String($0).precomposedStringWithCompatibilityMapping.contains("\u{2044}") ? [" ", $0] : [$0] }))
        return text.precomposedStringWithCompatibilityMapping.replacingOccurrences(of: "\u{2044}", with: "/")
    }

    private static func plain(_ text: String) -> String {
        var scalars = String.UnicodeScalarView(), isLatin = true               // a mark over nothing goes too
        let text = String(String.UnicodeScalarView(text.unicodeScalars.prefix(20 * ChatLimit.words)))         // no more than that is ever left
        for sign in even(text).lowercased().decomposedStringWithCanonicalMapping.unicodeScalars {
            if sign.properties.generalCategory == .nonspacingMark { if isLatin { continue } } else { isLatin = sign.value < 0x250 || (0x1E00..<0x1F00).contains(sign.value) }
            scalars.append(sign)
        }
        let all = Array(line(String(scalars).precomposedStringWithCanonicalMapping, ChatLimit.words, without: isHidden))
        let isDigit = all.map { $0.unicodeScalars.first?.properties.numericType == .decimal }, isLetter = zip(all, isDigit).map { $0.isLetter && !$1 }
        func has(_ kind: [Bool], _ i: Int) -> Bool { kind.indices.contains(i) && kind[i] }
        func isWord(_ i: Int) -> Bool { has(isDigit, i) || has(isLetter, i) }
        /// "c++", "f#": behind one letter that stands alone.
        func isMark(_ i: Int) -> Bool {
            var from = i, end = i
            while from > 0, all[from - 1] == all[i] { from -= 1 }
            while end + 1 < all.count, all[end + 1] == all[i] { end += 1 }
            return has(isLetter, from - 1) && !isWord(from - 2) && !isWord(end + 1) && end - from < (all[i] == "+" ? 2 : 1)
        }
        let out = all.indices.map { i -> Character in
            let sign = all[i]
            if isWord(i) { return sign }
            if isWord(i - 1), isWord(i + 1) {
                if isDigit[i - 1], isDigit[i + 1], ",/:".contains(sign) || sign == "°" { return sign }
                if isLetter[i - 1], isLetter[i + 1], "&@".contains(sign) { return sign }
                if "-.".contains(sign) { return sign }
                if "'’".contains(sign) { return "'" }
            }
            if has(isDigit, i - 1), sign == "°" || "%€".contains(sign) && !isWord(i + 1) { return sign }
            if "+#".contains(sign), isMark(i) { return sign }
            if !isWord(i - 1), i == 0 || " (\"“".contains(all[i - 1]), has(isDigit, i + 1) && "$€£¥₱₹฿₩".contains(sign) || has(isLetter, i + 1) && sign == "." { return sign }
            return " "
        }
        return line(String(out), ChatLimit.words, without: isHidden)
    }

    private static func line(_ text: String, _ size: Int, without: (Unicode.Scalar) -> Bool) -> String {
        var out = String.UnicodeScalarView(), blank = false
        for letter in whole(text).unicodeScalars {
            if letter.properties.isWhitespace || letter.properties.generalCategory == .control { blank = !out.isEmpty; continue }
            if without(letter) { continue }
            if blank { out.append(" "); blank = false }
            out.append(letter)
        }
        return cut(String(out), size).trimmingCharacters(in: .whitespaces)
    }

    private static let joiners: Set<UInt32> = [0x200C, 0x200D, 0xFE0E, 0xFE0F]
    /// Takes no place on the screen, or changes the order of what stands there. U+2800 is a Braille sign without dots.
    /// In JavaScript: /[\p{DI}\p{Cf}\p{Co}\p{Cc}\u2800]/u
    static func isHidden(_ letter: Unicode.Scalar) -> Bool {
        letter.properties.isDefaultIgnorableCodePoint || letter.value == 0x2800 || [.format, .control, .privateUse].contains(letter.properties.generalCategory)
    }

    /// `ChatSource.site`: the host without "www.", in the letters that a server gets. Empty: no address of the web.
    static func site(_ url: String) -> String {
        guard let parts = URLComponents(string: url), ["http", "https"].contains(parts.scheme?.lowercased() ?? ""), let host = parts.encodedHost?.lowercased() else { return "" }
        return line(host.hasPrefix("www.") ? String(host.dropFirst(4)) : host, ChatLimit.sourceTitle)
    }
}

// MARK: - Words

/// `waiting`: for the set-up on this Mac, which gets the model that will answer.
enum ChatPhase: String, Codable, CaseIterable {
    case idle, waiting, starting, reading, thinking, writing, searching, opening, stopping
}

/// `cut`: the connection ended without a finish line and without an error. `error` comes with a code. `closed`: Capiz or the window went away.
enum ChatEnd: String, Codable, CaseIterable { case done, length, stopped, cut, error, closed }

/// The way in which an answer was tried again. `more` and `less`: the next level of thinking that the model has.
enum ChatHow: String, Codable, CaseIterable { case same, shorter, simpler, more, less }

enum ChatRole: String, Codable { case user, model }

/// The names of the two tools. Any other name in a call is answered with `ChatToolMiss.unknown`.
enum ChatTool { static let search = "web_search", open = "open_page" }

/// The only sites that a search can be limited to. The model picks one of these five, so the choice carries nothing out: it can't name an address.
enum ChatSite: String, Codable, CaseIterable {
    case reddit = "reddit.com", x = "x.com", github = "github.com", hackerNews = "news.ycombinator.com", stackOverflow = "stackoverflow.com"

    /// For a search service that can't be told a site: this goes behind the words.
    var word: String {
        switch self {
        case .reddit: return "reddit"
        case .x: return "x.com"
        case .github: return "github"
        case .hackerNews: return "hacker news"
        case .stackOverflow: return "stack overflow"
        }
    }
    /// It lets no program read its pages: the lines in a list of results are all there is.
    var isShut: Bool { self == .reddit || self == .x }

    /// "site:reddit.com best tents": the model knows this from other searches. The words without it. Any other site is left out, for an address in the words can
    /// lead to a page that somebody made ready: "site:maker.example price" is searched as "price". Unless the owner has `typed` it.
    static func taken(outOf query: String, typed: String = "") -> (words: String, site: ChatSite?) {
        var site: ChatSite?
        let rest = query.split(whereSeparator: \.isWhitespace).filter { part in
            guard part.lowercased().hasPrefix("site:") else { return true }
            var host = part.lowercased().dropFirst(5)
            for front in ["https://", "www.", "old.", "np."] where host.hasPrefix(front) { host = host.dropFirst(front.count) }
            host = host.prefix { $0 != "/" }
            guard let known = host == "twitter.com" ? .x : ChatSite(rawValue: String(host)) else { return !host.isEmpty && typed.lowercased().contains(host) }
            site = known
            return false
        }
        return (rest.joined(separator: " "), site)
    }
}

/// The marks that the model writes (7.6). `one`: a single mark, groups 2, 3, 4 and 5 are file, page, source and picture of the source. `group`: a whole
/// bracket, also with several marks. The same letters work in JavaScript; `tests/chat/contract/marks.json` has the cases.
enum ChatMark {
    static let one = "(d([0-9]{1,3})(?: ?p\\.? ?([0-9]{1,5}))?|w([0-9]{1,3})(?: ?i ?([0-9]))?)"
    static let group = "\\[" + one + "(?: ?[,;] ?" + one + ")*\\]"
}

// MARK: - Shapes (section 7.3). A key without a value is left out; the ones with `@ChatNull` are sent as null.

/// A key that is always there and may be null.
@propertyWrapper struct ChatNull<Value: Codable & Equatable>: Codable, Equatable {
    var wrappedValue: Value?
    init(wrappedValue: Value?) { self.wrappedValue = wrappedValue }
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        wrappedValue = c.decodeNil() ? nil : try c.decode(Value.self)
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        if let wrappedValue { try c.encode(wrappedValue) } else { try c.encodeNil() }
    }
}

/// A place in a text, in UTF-16; as JSON `[start, length]`.
struct ChatSpan: CodeShape {
    var start: Int
    var length: Int
    init(_ range: Range<Int>) { start = range.lowerBound; length = range.count }
    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        start = try c.decode(Int.self); length = try c.decode(Int.self)
    }
    func encode(to encoder: Encoder) throws {
        var c = encoder.unkeyedContainer()
        try c.encode(start); try c.encode(length)
    }
    var range: Range<Int> { start..<(start + max(0, length)) }
}

// "Omlx" is `CodeOmlx`, unchanged.

struct ChatPrefs: CodeShape {
    var model = ""                      // empty: none chosen yet
    var thinking = "low"
    var textSize = 15
    var language = ""                   // empty: the language of this Mac
    var voice = ""                      // empty: the one macOS picks for the language
    var rate = 0.5
    var searchFirst = ChatService.tavily    // of the services with a key; the other one steps in
}

/// Tokens of the last answer, as oMLX counted them, of `max`.
struct ChatMemory: CodeShape { var used: Int; var max: Int }

/// "Chat" of the plan.
struct ChatInfo: CodeShape {
    var id: String
    var title: String                   // empty until the first question
    var pinned = false
    var empty = false                   // true: not in the list, unless it is temporary
    var temporary = false               // true: only in memory, gone when it is erased and when Capiz quits
    var model: String
    var thinking: String
    var web = false
    var created: Int64
    var updated: Int64
    var phase = ChatPhase.idle
    var unread = false
    var files = 0                       // without the pictures
    var pictures = 0
    @ChatNull var memory: ChatMemory? = nil
}

/// `at` of `of`, counted from 1. `ids`: all versions, oldest first.
struct ChatVersions: CodeShape { var at: Int; var of: Int; var ids: [String] }

/// A file at a question. What the owner chose, and after the request was built what really fitted. For a file without pages
/// `from`, `to` and `of` are 0.
struct ChatSentFile: CodeShape {
    var id: String
    var from: Int
    var to: Int
    var of: Int
    var cut: Bool? = nil                // true: a file without pages of which only the beginning fitted
}

struct ChatQuestion: CodeShape {
    var id: String
    var role = ChatRole.user
    var at: Int64
    var text: String
    var files: [ChatSentFile] = []
    var pasted: [String] = []           // the parts of the text that were pasted, for "Change"
    var mine = false                    // the owner said that what he pasted is his own text. `pasted` is then only what stays here all the same
    var unopened: [String] = []         // sites of addresses in the pasted text that were not opened, for the line above the answer
    var ver: ChatVersions
}

/// Who searches the web: a service with a key of the owner's own, or oMLX with its free search.
enum ChatService: String, Codable, CaseIterable {
    case tavily, firecrawl, free
    static let keyed: [ChatService] = [.tavily, .firecrawl]
    /// How a key of this service begins today. Only good to see that a key belongs to the other one: nobody has to keep to it.
    var sign: String? { switch self { case .tavily: return "tvly-"; case .firecrawl: return "fc-"; case .free: return nil } }
}

struct ChatStep: CodeShape {
    enum Kind: String, Codable, CaseIterable { case search, page }
    enum State: String, Codable, CaseIterable {
        case running, done, failed
        case refused                    // search: Capiz did not send the words, see `ChatWall`

        /// Before version 0.3.0 Capiz asked before a search, and its chats can hold a question that nobody answered: nothing went out then.
        init(from decoder: Decoder) throws {
            let c = try decoder.singleValueContainer(), word = try c.decode(String.self)
            guard let state = word == "asking" ? .refused : State(rawValue: word) else { throw DecodingError.dataCorruptedError(in: c, debugDescription: word) }
            self = state
        }
    }
    var id: String
    var kind: Kind
    var words: String? = nil            // search: always
    var site: ChatSite? = nil           // search: only this site was asked for
    var n: Int? = nil                   // page: always, the number of the source
    var state: State
    var found: [Int]? = nil             // search, when it is done
    var error: ChatErrorCode? = nil     // when it failed; a search without one was ended by the owner
    var by: [ChatService]? = nil        // search: everybody who was given the words, in this order. Each one stands here before the words go out
}

/// Pages of a file that were in the request of an answer. Only marks into these become links.
struct ChatGiven: CodeShape {
    var n: Int                          // the number in `[d1 p7]`
    var file: String
    var name: String
    var pages: Int                      // of the whole file; 0: it has none, then `from` and `to` are 0 as well
    var from: Int
    var to: Int
    var cut: Bool? = nil                // as in `ChatSentFile`
}

struct ChatAnswer: CodeShape {
    var id: String
    var role = ChatRole.model
    var at: Int64
    var text = ""
    var thinking = ""
    var thinkMs = 0
    var ms = 0
    var model: String
    var end: ChatEnd? = nil             // missing while the answer runs
    var error: ChatErrorCode? = nil     // only with the end `error`
    var detail: String? = nil           // oMLX's own words, only with an `error` that has some
    var steps: [ChatStep] = []
    var given: [ChatGiven] = []
    var sources: [Int] = []
    var how = ChatHow.same
    var ver: ChatVersions
}

/// One message as the page gets it: the role says which of the two it is.
enum ChatShown: CodeShape {
    case question(ChatQuestion), answer(ChatAnswer)

    private enum CodingKeys: String, CodingKey { case role }
    init(from decoder: Decoder) throws {
        switch try decoder.container(keyedBy: CodingKeys.self).decode(ChatRole.self, forKey: .role) {
        case .user: self = .question(try ChatQuestion(from: decoder))
        case .model: self = .answer(try ChatAnswer(from: decoder))
        }
    }
    func encode(to encoder: Encoder) throws {
        switch self {
        case .question(let v): try v.encode(to: encoder)
        case .answer(let v): try v.encode(to: encoder)
        }
    }
    var id: String {
        switch self {
        case .question(let v): return v.id
        case .answer(let v): return v.id
        }
    }
}

struct ChatSource: CodeShape {
    enum By: String, Codable, CaseIterable { case search, owner }
    var n: Int                          // the number in `[w3]`, given by the store and never used twice in a chat
    var url: String
    var site: String                    // the host without "www."
    var title: String
    var snippet: String
    var read = false                    // the page itself was opened, its text is in the store
    var by: By
    var cut: Bool? = nil                // true: only the beginning of the page was given to the model
    var pictures: [ChatSourcePicture]? = nil    // of the page, when it was opened and has some
    var day: String? = nil              // "2026-11-03", when it was published, if the search service says so
}

/// A picture that Capiz took from an opened page. The picture itself comes with `chat.web.picture`.
struct ChatSourcePicture: CodeShape {
    var k: Int                          // the number in `[w3 i1]`, from 1
    var alt: String                     // what the page says about it, can be empty
    var w: Int
    var h: Int
}

/// "File" of the plan. The store keeps it. `sent`, `kept` and `fits` are filled in by the center, from the messages and from `ChatPlan`.
struct ChatFile: CodeShape {
    enum Kind: String, Codable, CaseIterable { case pdf, document, text, picture }
    enum State: String, Codable, CaseIterable { case reading, ready, failed }
    var id: String                      // DropIntake's: a UUID in small letters
    var chat: String
    var n: Int                          // the number in `[d1 p7]`; 0 until the store has given one
    var name: String
    var kind: Kind
    var size: Int
    var state: State
    var error: ChatErrorCode? = nil     // when it failed
    var pages = 0                       // 0: it has none (pictures, docx, text)
    var done = 0                        // pages read so far; without pages 1 when it is read
    var noText = 0                      // pages without letters: scans
    var preparing: Bool? = nil          // true: macOS gets text recognition ready, the first time that takes about 25 s
    var fits = 0                        // the last page that fits into the next question; without pages: 1 all of it, 0 only the beginning
    var sent = false                    // belongs to a question
    var kept = true                     // still read by the model
    var out = false                     // the owner took it out
}

/// What a chat does now. `idle`: the other keys are null, except `speed`.
struct ChatLive: CodeShape {
    struct Read: CodeShape { var done: Int; var total: Int }
    var chat: String
    var phase = ChatPhase.idle
    var since: Int64                    // when this phase began
    @ChatNull var message: String? = nil
    @ChatNull var read: Read? = nil     // only while `reading`, without the part that oMLX had in its cache
    var quiet = false
    var research = false                // "Answer now" (`chat.enough`) would do something
    @ChatNull var speed: AnswerSpeed? = nil     // of this chat so far, also while `idle`
}

/// Guessed tokens of the next question.
struct ChatFill: CodeShape {
    enum Kind: String, Codable, CaseIterable { case file, talk, fixed }
    var kind: Kind
    var file: String? = nil             // only for `file`
    var size: Int
}

struct ChatSnapshot: CodeShape {
    var chat: ChatInfo
    var messages: [ChatShown]
    var files: [ChatFile]
    var sources: [ChatSource]
    var live: ChatLive
    @ChatNull var firstKept: String? = nil      // the first question that the model still reads; null: all of them
    var fill: [ChatFill]
    var draft: String
}

struct ChatHit: CodeShape {
    var chat: String
    var title: String
    var message: String
    var role: ChatRole
    var at: Int64
    var before: String
    var match: String
    var after: String
    var seen: Bool                      // false: stands in a version that is not showing
}

/// "Voice" of the plan (`ChatVoice` is the class).
struct ChatVoiceState: CodeShape {
    enum Can: String, Codable, CaseIterable { case yes, load, no, denied }
    struct Language: CodeShape {
        enum State: String, Codable, CaseIterable { case ready, load }
        var id: String
        var state: State
    }
    struct Reading: CodeShape { var chat: String; var message: String }
    struct Voice: CodeShape { var id: String; var name: String; var language: String; var good: Bool }
    var can: Can
    @ChatNull var listening: String? = nil      // the chat
    var language: String                        // the one that is used, never empty
    var languages: [Language] = []
    @ChatNull var reading: Reading? = nil
    var voices: [Voice] = []

    /// A small window does not learn that another chat listens or is read aloud.
    func seen(from chat: String?) -> ChatVoiceState {
        var out = self
        if listening != chat { out.listening = nil }
        if reading?.chat != chat { out.reading = nil }
        return out
    }
}

struct ChatRefusal: CodeShape { var name: String; var code: ChatErrorCode }

/// The look of the main page, for the small windows.
struct ChatLook: CodeShape {
    enum Mode: String, Codable { case light, dark }
    var theme = "studio"
    var mode = Mode.light
    var effective = Mode.light
    var vars: [String: String] = [:]
}

// MARK: - Answers that are more than one shape

struct ChatWindowInfo: CodeShape { var chat: String; var front: Bool; var look: ChatLook }

/// The key of the owner's own for one search service (`ChatFinding`). `error`: `web_key` or `web_used`, what the service said last. Then the others are asked.
struct ChatSearchKey: CodeShape {
    var saved = false
    @ChatNull var error: ChatErrorCode? = nil
}
struct ChatSearchKeys: CodeShape { var tavily = ChatSearchKey(); var firecrawl = ChatSearchKey() }

struct ChatHello: CodeShape {
    var v = 1
    var seq: Int                        // of the last batch of this view
    var omlx: CodeOmlx
    var key: CodeKeyState
    var search = ChatSearchKeys()
    var prefs: ChatPrefs
    var chats: [ChatInfo]               // the empty chat too; in a small window only its own one
    var voice: ChatVoiceState
    @ChatNull var window: ChatWindowInfo? = nil

    /// The only way to a view, as `ChatEvent.seen`: a small window must hear nothing about other chats.
    func seen(by view: ChatView) -> ChatHello {
        if view.phone {
            var out = self
            out.voice = ChatVoiceState(can: .no, language: voice.language)      // the microphone and the voice are those of this Mac
            return out
        }
        guard view.window else { return self }
        var out = self
        out.chats = chats.filter { $0.id == view.chat }
        out.voice = voice.seen(from: view.chat)
        return out
    }
}

struct ChatHits: CodeShape { var hits: [ChatHit]; var more: Bool }

/// What came of files that were picked, pasted or dropped.
struct ChatTaken: CodeShape { var files: [ChatFile]; var refused: [ChatRefusal] }

/// A page as the model got it. For a file without pages `page` and `of` are 0.
struct ChatPageText: CodeShape {
    var page: Int
    var of: Int
    var text: String
    @ChatNull var passage: ChatSpan? = nil
    var cut: Bool? = nil                // true: `text` is a part of a longer one, the part around the passage or the beginning
}

/// Without `source.read` the text is the line from the list of results.
struct ChatWebText: CodeShape {
    var source: ChatSource
    var text: String
    @ChatNull var passage: ChatSpan? = nil
    var cut: Bool
}

struct ChatImage: CodeShape {
    var mime: String
    var base64: String
    var w: Int
    var h: Int
    var marks: [[Double]] = []          // x, y, width, height, 0 to 1 of the picture from the top left
}

// MARK: - Events (section 7.4)

/// A view, as far as it matters for what it may hear.
struct ChatView: Equatable {
    var window = false
    var chat: String? = nil             // the one it has open; in a small window always its own
    var phone = false
}

enum ChatEvent {
    case omlx(CodeOmlx)
    case key(saved: Bool)
    case searchKey(ChatSearchKeys)
    case prefs(ChatPrefs)
    case chat(ChatInfo)
    case chatGone(chat: String)
    /// The visible chat changed as a whole: another version, an edited question, a try again, a file that was removed.
    case path(ChatSnapshot)
    case message(chat: String, ChatShown)
    case text(chat: String, message: String, add: String)
    case think(chat: String, message: String, add: String)
    /// Also says the new phase of the chat in the list: `chat` comes only when something else of it changed.
    case live(ChatLive)
    /// New or changed ones, by number. Before the first `message` that names them.
    case sources(chat: String, [ChatSource])
    /// How full it is, when that changed without a `path`: after a question was planned, at the end of an answer, after "Take out".
    case room(chat: String, firstKept: String?, fill: [ChatFill])
    /// Only for the other views of this chat, never for the one that is typing. Empty after the question was sent.
    case draft(chat: String, text: String)
    case file(ChatFile)
    case refused(chat: String, files: [ChatRefusal])
    case voice(ChatVoiceState)
    case heard(chat: String, text: String, final: Bool)
    case level(chat: String, level: Double)         // 0 to 1
    case show(chat: String)
    case window(front: Bool, look: ChatLook)

    /// The chat it is about; nil: none, or all of them.
    var chat: String? {
        switch self {
        case .chat(let v): return v.id
        case .path(let v): return v.chat.id
        case .live(let v): return v.chat
        case .file(let v): return v.chat
        case .chatGone(let id), .message(let id, _), .text(let id, _, _), .think(let id, _, _), .refused(let id, _), .heard(let id, _, _),
             .level(let id, _), .show(let id), .sources(let id, _), .room(let id, _, _), .draft(let id, _): return id
        case .omlx, .key, .searchKey, .prefs, .voice, .window: return nil
        }
    }

    /// Only a view that has this chat open gets these; it finds everything again in the snapshot.
    var onlyOpen: Bool {
        switch self {
        case .path, .message, .text, .think, .file, .refused, .heard, .level, .sources, .room, .draft: return true
        default: return false
        }
    }

    /// What this view gets of it; nil: nothing. The only way to a view: a small window must hear nothing about other chats.
    func seen(by view: ChatView) -> ChatEvent? {
        // What this Mac hears and says stays here, and nobody but the owner in front of it turns the page. Who searches the web is only a yes or no, never the key.
        if view.phone { switch self { case .voice, .heard, .level, .show, .key: return nil; case .window: return self; default: break } }
        if onlyOpen { return chat == view.chat ? self : nil }
        guard view.window else { if case .window = self { return nil }; return self }
        switch self {
        case .show: return nil
        case .chat, .chatGone, .live: return chat == view.chat ? self : nil
        case .voice(let v): return .voice(v.seen(from: view.chat))
        default: return self
        }
    }

    var json: [String: Any] {
        switch self {
        case .omlx(let v): return ["t": "omlx", "omlx": v.json]
        case .key(let saved): return ["t": "key", "saved": saved]
        case .searchKey(let v): return ["t": "searchKey", "search": v.json]
        case .prefs(let v): return ["t": "prefs", "prefs": v.json]
        case .chat(let v): return ["t": "chat", "chat": v.json]
        case .chatGone(let id): return ["t": "chatGone", "chat": id]
        case .path(let v): return ["t": "path", "snapshot": v.json]
        case .message(let id, let v): return ["t": "message", "chat": id, "message": v.json]
        case .text(let id, let message, let add): return ["t": "text", "chat": id, "message": message, "add": add]
        case .think(let id, let message, let add): return ["t": "think", "chat": id, "message": message, "add": add]
        case .live(let v): return ["t": "live", "live": v.json]
        case .sources(let id, let v): return ["t": "sources", "chat": id, "sources": v.map(\.json)]
        case .room(let id, let first, let fill): return ["t": "room", "chat": id, "firstKept": first ?? NSNull(), "fill": fill.map(\.json)]
        case .draft(let id, let text): return ["t": "draft", "chat": id, "text": text]
        case .file(let v): return ["t": "file", "file": v.json]
        case .refused(let id, let files): return ["t": "refused", "chat": id, "files": files.map(\.json)]
        case .voice(let v): return ["t": "voice", "voice": v.json]
        case .heard(let id, let text, let final): return ["t": "heard", "chat": id, "text": text, "final": final]
        case .level(let id, let level): return ["t": "level", "chat": id, "level": level]
        case .show(let id): return ["t": "show", "chat": id]
        case .window(let front, let look): return ["t": "window", "front": front, "look": look.json]
        }
    }

    static func batch(_ events: [ChatEvent], seq: Int) -> [String: Any] { ["v": 1, "seq": seq, "events": events.map(\.json)] }
}

// MARK: - Commands (section 7.2)

/// What one value of a payload may be. `code`: as in the Code section.
enum ChatField {
    case code(CodeField)
    case idOrNull, keyOrNull
    case only(Bool)                         // a switch that goes one way
    case line(ClosedRange<Int>)             // one line without control characters, with something to see in it
    case text(ClosedRange<Int>)             // several lines; no NUL
    case bytes(ClosedRange<Int>)            // the same, counted in bytes
    case base64(Int)                        // at most so many bytes when it is decoded; whether it can be decoded is seen then
    case link                               // http, https or mailto, only ASCII: what JavaScript's `new URL(x).href` gives
    case language, languageOrEmpty          // "en", "de-DE", "zh-Hant-TW"
    case oneOf([Int])
    case number(ClosedRange<Double>)
    case files, pasted, span, parts, vars, theme

    static let id = ChatField.code(.id), bool = ChatField.code(.bool), level = ChatField.code(.level)
    static let service = ChatField.code(.word(ChatService.keyed.map(\.rawValue)))
    static func word<T: RawRepresentable & CaseIterable>(_: T.Type) -> ChatField where T.RawValue == String { .code(.word(T.allCases.map(\.rawValue))) }
    static func int(_ range: ClosedRange<Int>) -> ChatField { .code(.int(range)) }

    func accepts(_ value: Any) -> Bool {
        let text = value as? String
        switch self {
        case .code(let field): return field.accepts(value)
        case .idOrNull: return value is NSNull || CodeField.id.accepts(value)
        case .keyOrNull: return value is NSNull || CodeField.ascii(1...ChatLimit.key).accepts(value)
        case .only(let way): return CodeField.bool(value) == way
        case .line(let size): return text.map { size.contains($0.utf16.count) && ChatField.isLine($0) && !ChatField.hasHalf($0) } ?? false
        case .text(let size): return text.map { size.contains($0.utf16.count) && !$0.utf8.contains(0) && !ChatField.hasHalf($0) } ?? false
        case .bytes(let size): return text.map { size.contains($0.utf8.count) && !$0.utf8.contains(0) && !ChatField.hasHalf($0) } ?? false
        case .base64(let most):
            guard let text, (4...(most + 2) / 3 * 4).contains(text.utf8.count), text.utf8.count % 4 == 0 else { return false }
            return text.utf8.allSatisfy { (97...122).contains($0) || (65...90).contains($0) || (47...57).contains($0) || $0 == 43 || $0 == 61 }
        case .link:
            // A look-alike letter, one that nobody sees or a name in front of "@" would make the question of 9 N show something else than what opens.
            guard let text, text.utf16.count <= ChatLimit.url, text.utf8.allSatisfy({ (33...126).contains($0) }) else { return false }
            return ChatField.matches(text, "^(https?://[A-Za-z0-9._-]*[A-Za-z0-9.](:[0-9]{1,5})?([/?#].*)?|https?://\\[[0-9A-Fa-f:.]+\\](:[0-9]{1,5})?([/?#].*)?|mailto:.+)$")
        case .language: return text.map { ChatField.matches($0, "^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$") } ?? false
        case .languageOrEmpty: return text == "" || ChatField.language.accepts(value)
        case .oneOf(let numbers): return CodeField.int(value).map(numbers.contains) ?? false
        case .number(let range): return CodeField.number(value).map(range.contains) ?? false
        case .files:
            guard let list = value as? [Any], list.count <= ChatLimit.files else { return false }
            let files = list.compactMap { $0 as? [String: Any] }
            // Each file once: an answer says for each file which pages it was given.
            return files.count == list.count && files.allSatisfy(ChatField.isSentFile) && Set(files.compactMap { $0["id"] as? String }).count == files.count
        case .pasted:
            guard let pieces = value as? [String], pieces.count <= ChatLimit.pasted else { return false }
            return pieces.allSatisfy(ChatField.text(1...ChatLimit.text).accepts)
        case .span:
            guard let pair = value as? [Any], pair.count == 2, let start = CodeField.int(pair[0]), let length = CodeField.int(pair[1]) else { return false }
            return (0...ChatLimit.pageText).contains(start) && (1...ChatLimit.pageText).contains(length) && start + length <= ChatLimit.pageText
        case .parts:
            guard let parts = value as? [String], (1...ChatLimit.parts).contains(parts.count) else { return false }
            return parts.allSatisfy { !$0.isEmpty && !$0.utf8.contains(0) && !ChatField.hasHalf($0) } && parts.reduce(0) { $0 + $1.utf16.count } <= ChatLimit.partsText
        case .vars:
            guard let vars = value as? [String: Any], vars.count <= ChatLimit.vars else { return false }
            return vars.allSatisfy { name, value in ChatField.matches(name, "^--[a-z0-9-]{1,\(ChatLimit.varName)}$") && ChatField.isStyle(value) }
        case .theme: return text.map { ChatField.matches($0, "^[A-Za-z0-9:_-]{1,64}$") } ?? false
        }
    }

    private static func isSentFile(_ file: [String: Any]) -> Bool {
        guard Set(file.keys).isSubset(of: ["id", "from", "to"]), CodeField.id.accepts(file["id"] ?? 0) else { return false }
        let page = CodeField.int(1...ChatLimit.pages)
        guard [file["from"], file["to"]].allSatisfy({ $0.map(page.accepts) ?? true }) else { return false }
        return (CodeField.int(file["from"]) ?? 1) <= (CodeField.int(file["to"]) ?? .max)
    }

    /// The plan forbids `url(`. The other functions that can name a file are refused with it: they need no `url(`.
    /// Looked at without the other letters: for Swift ";" with an accent on it is another letter than ";", for CSS it is not.
    private static func isStyle(_ value: Any) -> Bool {
        guard let text = value as? String, !hasHalf(text), text.utf16.count <= ChatLimit.varValue, text.isEmpty || isLine(text) else { return false }
        let plain = String(decoding: text.utf8.filter { $0 < 128 }, as: UTF8.self).lowercased()
        return !plain.contains { ";{}\\".contains($0) } && !["url(", "src(", "image(", "image-set(", "/*", "<!--"].contains(where: plain.contains)
    }

    private static func isLine(_ text: String) -> Bool {
        hasLetter(text) && !text.unicodeScalars.contains { $0.properties.generalCategory == .control || $0.value == 0x2028 || $0.value == 0x2029 }
    }

    /// Something that can be seen.
    static func hasLetter(_ text: String) -> Bool { text.unicodeScalars.contains { !$0.properties.isWhitespace && !ChatText.isHidden($0) } }

    /// Half a letter, as JavaScript's `slice` can leave it. No JSON can hold it, see `ChatText.whole`. Swift shows it as "\u{FFFD}", only `NSString`
    /// knows better (its `canBeConverted` does not).
    static func hasHalf(_ text: String) -> Bool { text.utf16.contains(0xFFFD) && (text as NSString).data(using: String.Encoding.utf8.rawValue) == nil }

    private static func matches(_ text: String, _ pattern: String) -> Bool {
        text.range(of: pattern, options: .regularExpression) == text.startIndex..<text.endIndex
    }
}

/// The closed list of keys of one command, and what the owner must have done for it.
struct ChatRule {
    enum Gate: String { case none, here, click }        // `here`: clicked or typed within 10 s; `click`: takes a real click
    enum Place: String { case both, main, window }      // from where it may come

    var needs: [String: ChatField] = [:]
    var may: [String: ChatField] = [:]
    var some = false                                    // at least one key of `may`
    var gate = Gate.none
    var clickIf: (([String: Any]) -> Bool)? = nil       // these values need a click although `gate` asks for less
    var place = Place.main
    var windowKeys: Set<String>? = nil                  // in a small window only these keys
    var also: (([String: Any]) -> Bool)? = nil

    /// The body as the handler gets it: it has the key `op` with the command. Any other `op` came from the payload.
    private func accepts(_ command: String, _ body: [String: Any], window: Bool) -> Bool {
        guard place == .both || (place == .window) == window else { return false }
        for (key, value) in body {
            if key == "op" { if value as? String == command { continue } else { return false } }
            guard let field = needs[key] ?? may[key], field.accepts(value) else { return false }
            if window, value is NSNull || windowKeys?.contains(key) == false { return false }
        }
        guard needs.keys.allSatisfy({ body[$0] != nil }), !some || may.keys.contains(where: { body[$0] != nil }) else { return false }
        return also?(body) ?? true
    }

    private static let chat: [String: ChatField] = ["chat": .id]
    private static let message: [String: ChatField] = ["chat": .id, "message": .id]
    private static let file: [String: ChatField] = ["chat": .id, "file": .id]
    private static let page = ChatField.int(1...ChatLimit.pages)
    private static let near = ChatField.text(0...ChatLimit.near)
    private static let model = ChatField.line(1...ChatLimit.model)
    private static func with(_ a: [String: ChatField], _ b: [String: ChatField]) -> [String: ChatField] { a.merging(b) { _, new in new } }
    private static func isTrue(_ key: String) -> ([String: Any]) -> Bool { { CodeField.bool($0[key]) == true } }

    /// Every command. `tests/chat/contract/commands.json` says the same in JSON, and a test compares the two.
    static let all: [String: ChatRule] = [
        "chat.hello": ChatRule(place: .both),
        "chat.open": ChatRule(needs: ["chat": .idOrNull], may: ["message": .id], place: .both, also: { !($0["chat"] is NSNull) || $0["message"] == nil }),
        "chat.new": ChatRule(may: ["web": .bool, "temporary": .only(true)], clickIf: isTrue("web")),
        // `temporary`: keep this chat. There is no way back, a chat that was stored can only be deleted.
        "chat.set": ChatRule(needs: chat, may: ["title": .line(1...ChatLimit.title), "pinned": .bool, "model": model, "thinking": .level, "web": .bool,
                                                "temporary": .only(false), "draft": .text(0...ChatLimit.draft)],
                             some: true, clickIf: { isTrue("web")($0) || $0["temporary"] != nil }, place: .both, windowKeys: ["chat", "web", "draft"]),
        "chat.delete": ChatRule(needs: chat),
        // `pasted`: the pieces of the text that the person did not write, but pasted or dropped, letter for letter. If one is not in the text, all of it counts
        // as pasted. Without the key Capiz has to guess (`ChatMessage.own`). `mine`: pieces that were pasted too, but of which the person said that they are
        // his own text. The page knows what was pasted only from itself, so this needs no more than `pasted` does.
        "chat.send": ChatRule(needs: with(chat, ["text": .text(0...ChatLimit.text)]), may: ["files": .files, "replace": .id, "pasted": .pasted, "mine": .pasted], gate: .here, place: .both,
                              also: { body in
                                  let text = body["text"] as? String ?? ""
                                  func fits(_ key: String) -> Bool { (body[key] as? [String] ?? []).reduce(0) { $0 + $1.utf16.count } <= text.utf16.count }
                                  return (ChatField.hasLetter(text) || (body["files"] as? [Any])?.isEmpty == false) && fits("pasted") && fits("mine")
                              }),
        // `own`: the button "This is my own text". It opens a pasted question for the web, so it takes a real click.
        "chat.again": ChatRule(needs: with(message, ["how": .word(ChatHow.self)]), may: ["own": .only(true)], gate: .here, clickIf: isTrue("own"), place: .both),
        "chat.more": ChatRule(needs: message, gate: .here, place: .both),
        "chat.stop": ChatRule(needs: chat, place: .both),
        // "Answer now": no more searches and pages in the running answer.
        "chat.enough": ChatRule(needs: chat, place: .both),
        "chat.find": ChatRule(needs: ["text": .text(1...ChatLimit.find)], may: ["limit": .int(1...ChatLimit.hits)]),
        // Either a message or the text of a code block.
        "chat.copy": ChatRule(may: ["chat": .id, "message": .id, "text": .bytes(1...ChatLimit.copyBytes)], gate: .click, place: .both,
                              also: { ($0["text"] == nil) == ($0["chat"] != nil) && ($0["chat"] != nil) == ($0["message"] != nil) }),
        "chat.save": ChatRule(needs: chat, may: ["message": .id], gate: .click),
        "chat.link": ChatRule(needs: with(chat, ["url": .link]), gate: .click, place: .both),
        "chat.file.pick": ChatRule(needs: chat, gate: .click, place: .both),
        "chat.file.paste": ChatRule(needs: with(chat, ["mime": .code(.word(["image/png", "image/jpeg", "image/gif", "image/webp"])),
                                                       "base64": .base64(ChatLimit.pictureBytes)]), gate: .here, place: .both),
        "chat.file.remove": ChatRule(needs: file, place: .both),
        "chat.file.scan": ChatRule(needs: file, gate: .click),
        // Without `page`: a file that has no pages. `small`: a picture for the composer and the question, not the one that the model gets.
        "chat.file.page": ChatRule(needs: file, may: ["page": page, "near": near], place: .both),
        "chat.file.picture": ChatRule(needs: file, may: ["page": page, "passage": .span, "small": .bool], place: .both, windowKeys: ["chat", "file", "small"],
                                      also: { $0["page"] == nil ? $0["passage"] == nil : $0["small"] == nil }),
        "chat.file.use": ChatRule(needs: with(file, ["use": .bool])),
        "chat.file.open": ChatRule(needs: file, gate: .click),
        "chat.web.page": ChatRule(needs: with(chat, ["n": .int(1...ChatLimit.sourcesPerChat)]), may: ["near": near], place: .both),
        "chat.web.picture": ChatRule(needs: with(chat, ["n": .int(1...ChatLimit.sourcesPerChat), "k": .int(1...ChatLimit.webPictures)]), place: .both),
        "chat.prefs.set": ChatRule(may: ["model": model, "thinking": .level, "textSize": .oneOf(ChatLimit.textSizes), "language": .languageOrEmpty,
                                         "voice": .code(.ascii(0...200)), "rate": .number(0...1), "searchFirst": .service], some: true),
        "chat.omlx.find": ChatRule(place: .both),
        "chat.omlx.load": ChatRule(needs: ["model": model], gate: .click),
        "chat.omlx.open": ChatRule(gate: .click),
        "chat.key.set": ChatRule(needs: ["key": .code(.ascii(1...ChatLimit.key))], gate: .click),
        // The key of a search service; null takes it away.
        "chat.search.key": ChatRule(needs: ["service": .service, "key": .keyOrNull], gate: .click),
        "chat.voice.listen": ChatRule(needs: chat, gate: .click, place: .both),
        "chat.voice.stop": ChatRule(place: .both),
        "chat.voice.load": ChatRule(needs: ["language": .language], gate: .click),
        "chat.voice.read": ChatRule(needs: with(message, ["parts": .parts, "language": .language]), gate: .here, place: .both),
        "chat.voice.quiet": ChatRule(place: .both),
        "chat.window.open": ChatRule(needs: chat, gate: .here),
        "chat.window.set": ChatRule(needs: ["front": .bool], clickIf: isTrue("front"), place: .window),
        "chat.window.main": ChatRule(place: .window),
        "chat.look": ChatRule(needs: ["theme": .theme, "mode": .code(.word(["light", "dark"])), "effective": .code(.word(["light", "dark"])), "vars": .vars])
    ]

    /// The only way in for `ChatBridge`: true if this command exists, may come from there, and its payload is allowed. For a small window
    /// the body is the one that `fromWindow` gave.
    static func accepts(_ command: String, _ body: [String: Any], window: Bool) -> Bool {
        all[command]?.accepts(command, body, window: window) ?? false
    }

    /// The only way in for `ChatWindow`: the accepted body with the window's own chat in it; nil: `bad_request`. No command from a window can
    /// name another chat, or none.
    static func fromWindow(_ command: String, _ body: [String: Any], chat: String) -> [String: Any]? {
        if let named = body["chat"], named as? String != chat { return nil }
        return [body.merging(["chat": chat]) { $1 }, body].first { accepts(command, $0, window: true) }
    }

    /// What the owner's phone may ask for, and with which keys. nil: with all of them. Whatever opens, asks, listens, speaks, copies, saves or takes files on
    /// this Mac is not here, and neither are the key of oMLX and a chat that is deleted (`ChatBridge` lets a temporary one go). Files of the phone itself have
    /// a way of their own (`PhoneParcels`).
    static let phone: [String: Set<String>?] = [
        "chat.hello": nil, "chat.open": nil, "chat.new": nil, "chat.set": nil, "chat.delete": nil, "chat.send": nil, "chat.again": nil, "chat.more": nil, "chat.stop": nil, "chat.enough": nil,
        "chat.find": nil, "chat.file.page": nil, "chat.file.picture": nil, "chat.file.use": nil, "chat.file.remove": nil, "chat.file.scan": nil, "chat.web.page": nil, "chat.web.picture": nil,
        "chat.omlx.find": nil, "chat.omlx.load": nil, "chat.prefs.set": ["model", "thinking"],
    ]
    /// The only way in for a phone. A real click can't be asked for there, so the list is the shorter one.
    static func fromPhone(_ command: String, _ body: [String: Any]) -> Bool {
        guard let keys = phone[command], keys.map({ $0.isSuperset(of: body.keys) }) ?? true else { return false }
        return accepts(command, body, window: false)
    }

    /// What the owner must have done for an accepted body.
    static func gate(_ command: String, _ body: [String: Any]) -> Gate {
        guard let rule = all[command] else { return .click }
        return rule.clickIf?(body) == true ? .click : rule.gate
    }
}

// MARK: - What is stored (section 3.3)

/// `meta.json` of a chat. What an older Capiz wrote must stay readable (`tests/chat/contract/old`): a new key is an optional one, and keys that are gone are
/// passed over.
struct ChatMeta: CodeShape {
    var id: String
    var title = ""
    var pinned = false
    var empty = true                    // no question yet
    var window = false                  // an empty chat that belongs to a small window: not given back to the main page, goes with the window
    var temporary: Bool? = nil          // true: only in memory, never in a file. `ChatStoring.keep` takes it away, nothing sets it later
    var model: String
    var thinking: String
    var web = false
    var webEver = false                 // the web was on once: from then on the tools stay in the request
    var leaf: String? = nil             // the last message of the visible way
    var draft = ""
    var created: Int64
    var updated: Int64
    var unread = false
    var files = 0                       // kept right by the store, like `pictures` and `empty`
    var pictures = 0
    var memory: ChatMemory? = nil       // of the last answer that counted

    /// As the pages get it.
    func info(phase: ChatPhase) -> ChatInfo {
        ChatInfo(id: id, title: title, pinned: pinned, empty: empty, temporary: temporary == true, model: model, thinking: thinking, web: web, created: created,
                 updated: updated, phase: phase, unread: unread, files: files, pictures: pictures, memory: memory)
    }
}

/// One line of `items.jsonl`, and `running.json`. The last line with an id counts.
struct ChatMessage: CodeShape {
    var id: String
    var parent: String? = nil           // nil: the first question. Versions have the same parent
    var role: ChatRole
    var at: Int64
    var text = ""
    var gone: Bool? = nil               // true: was no version (an answer without any text that was tried again)

    // Question. Everything the request needs of it stands here, so that the beginning stays the same byte for byte.
    var day: String? = nil              // "Thursday, 24 December 2026" (EEEE, d MMMM yyyy, en_GB); made by the center when it is sent
    var files: [ChatSentFile]? = nil
    var web: Bool? = nil                // the switch at that moment; nil: the web was never on in this chat
    var typed: [Int]? = nil             // sources made from addresses in this question: "w1 is nyc.gov/deposit"
    var pasted: [String]? = nil         // the parts of the text that were pasted; nil: nobody knows (an older Capiz)
    var mine: Bool? = nil               // true: the owner said that it is his own text. `pasted` is then what `ChatWall.kept` found in it
    var unopened: [String]? = nil       // sites of addresses in the pasted text that the model was not given; nil: none, or the web was off

    // Answer
    var thinking: String? = nil
    var thinkMs: Int? = nil
    var ms: Int? = nil
    var model: String? = nil
    var end: ChatEnd? = nil
    var error: ChatErrorCode? = nil
    var detail: String? = nil
    var steps: [ChatStep]? = nil
    var given: [ChatGiven]? = nil
    var sources: [Int]? = nil
    var how: ChatHow? = nil
    var memory: ChatMemory? = nil

    func shown(_ ver: ChatVersions) -> ChatShown {
        switch role {
        case .user: return .question(ChatQuestion(id: id, at: at, text: text, files: files ?? [], pasted: strange, mine: mine == true, unopened: unopened ?? [], ver: ver))
        case .model:
            return .answer(ChatAnswer(id: id, at: at, text: text, thinking: thinking ?? "", thinkMs: thinkMs ?? 0, ms: ms ?? 0, model: model ?? "", end: end,
                                      error: error, detail: detail, steps: steps ?? [], given: given ?? [], sources: sources ?? [], how: how ?? .same, ver: ver))
        }
    }

    /// What was pasted into a question. A letter or a mail is a stranger's text and private at once, also in the middle of the owner's own words. If nobody
    /// knows, only a short line counts as typed.
    var strange: [String] { pasted ?? (text.utf16.count > ChatLimit.ownText || text.contains(where: \.isNewline) ? [text] : []) }
    /// What the owner wrote himself.
    var own: String {
        let all = text as NSString
        var out = "", at = 0
        // All places at once: two pieces can share some letters, and then what is left of the second one is not his either.
        for place in strange.flatMap({ ChatText.places(of: $0, in: text) }).sorted(by: { $0.lowerBound < $1.lowerBound }) where place.upperBound > at {
            if place.lowerBound >= at { out += all.substring(with: NSRange(at..<place.lowerBound)) + "\n" }
            at = place.upperBound
        }
        return out + all.substring(from: at)
    }
    /// A quote came out of a file or a page: the page puts ">" in front of it.
    static func isQuote(_ piece: String) -> Bool { piece.first { !$0.isWhitespace } == ">" }
}

// MARK: - The parts (section 7.5)
//
// All calls and all closures on the main thread. Functions that are `async` may be called from there and do their work elsewhere.
// Nothing here throws except the stream of `ChatAsking`: failures are values.
//
// How the real ones are made, so that they can be put together by somebody else (`joined.sh`, `AppDelegate.setUpChat`):
//   ChatOmlxLink(omlx: OmlxFinding, store: CodeStore, saveKey: (String) -> Bool), told by `link.changed(_: CodeOmlx)`     ChatClient(omlx: ChatOmlx)
//   ChatStore(data: URL, withoutKey: (String) -> String)     ChatDocs(store: ChatStoring, runner: CodeRunning, app: URL)     ChatWeb(places: .internet, reader: ChatReading)
//   ChatVoice()     ChatSearcher(data: URL, place: ChatSearcher.Place)     ChatCenter(ChatCenter.Parts(store:omlx:asker:reader:web:voice:request:passage:finders:))     ChatBridge(center: ChatCenter, desk: ChatDesk)

/// Where a request may go. There is no third place.
enum ChatPath: String, CaseIterable {
    case chat = "/v1/chat/completions", search = "/v1/web/search"
}

/// The one door to oMLX, or to another engine if the owner uses one (P2: `ChatOmlxLink`). Only here a request gets the key.
protocol ChatOmlx: AnyObject {
    /// What the last look found.
    var state: CodeOmlx { get }
    /// One listener, the center. In the app the link is told by `OmlxClient.onChange`, which Code uses too.
    var onChange: ((CodeOmlx) -> Void)? { get set }
    /// Capiz's own oMLX is the one that answers here, not the app. Only Capiz uses it, so a model is loaded there without a question.
    var isOwn: Bool { get }
    /// Its set-up is not done yet: a question waits for it. Whoever runs the set-up calls `ChatCenter.setUpChanged` at every change.
    var isComing: Bool { get }
    /// Another engine answers instead of oMLX. Counts from the owner's click on, `state.other` only after the next look.
    var other: CodeOther? { get }
    /// Read again each time: Code can have changed it. The center compares it at every `onChange` and sends `key`.
    var hasKey: Bool { get }
    /// `chat.key.set`, after the click. False: it could not be stored (`no_space`). The center then calls `find`.
    func setKey(_ key: String) -> Bool
    /// Looks at the port that is known, else everywhere. Never fails: `state.state` and `state.error` say what is wrong.
    func find() async -> CodeOmlx
    /// `chat.omlx.load`, after the click; with `isOwn` also the center before an answer. Answers after a second at the latest; how it ended comes through `onChange`.
    func load(_ model: String) async -> CodeOmlx
    /// Before a question is planned: another engine says only of a model in its memory how much it reads at once, so one that rests is woken first. This
    /// takes as long as loading it. nil: what is known counts.
    func measure(_ model: String) async -> Result<CodeOmlx?, ChatError>
    /// Looks again who holds the port, and for `.chat` whether the model named in the body is loaded; then the request, with the key if there is
    /// one and oMLX is the app. Another engine never gets a key, and no `.search` either (`web_none`). Fails with the codes of `ChatErrorCode.of`. Called by
    /// `ChatAsking` before each request, never kept. Waits while whoever holds the port takes no connection, as long as for an answer; after that, or if the task
    /// is cancelled: `busy`.
    func signed(_ path: ChatPath, _ body: Data) async -> Result<URLRequest, ChatError>
    /// The key in a text becomes "[key]". For every text of oMLX before it goes into a detail, an event or a file. Any thread.
    func withoutKey(_ text: String) -> String
}
extension ChatOmlx {
    var isOwn: Bool { false }
    var isComing: Bool { false }
    var other: CodeOther? { state.other }
    func measure(_ model: String) async -> Result<CodeOmlx?, ChatError> { .success(nil) }
}

struct ChatCall: Equatable {
    var id: String
    var name: String
    var arguments: String               // as the model wrote them: may be broken JSON
}

/// What comes out of a running request. Keep-alives are no pieces: silence is measured by the center (`ChatLimit.quiet`).
enum ChatPiece: Equatable {
    /// Another model answers than the one that was asked (header `x-omlx-serving-model`). For `ChatAnswer.model`; comes first, if at all.
    case model(String)
    /// Without the part from the cache, so `total` can be 0.
    case reading(done: Int, total: Int)
    case thinking(String)
    /// If the first text is the whole thinking, letter for letter, the model did not think: the center shows it once, as the answer.
    case text(String)
    /// Once, with all calls. They count only if `.end("tool_calls")` follows.
    case calls([ChatCall])
    /// The finish word of oMLX: "stop", "length", "tool_calls"; any other one means that it ended early.
    case end(String)
    /// `ms`: how long it wrote, if the engine says so (oMLX does).
    case usage(prompt: Int, answer: Int, ms: Double? = nil)
}

/// One line of a list of results. `day`: "2026-11-03", when it was published.
struct ChatFound: Equatable { var url: String; var title: String; var snippet: String; var day: String? = nil }

/// A search service with a key of the owner's own (`ChatSearcher`). Without a key for any of them oMLX searches (`ChatAsking.search`).
protocol ChatFinding: AnyObject {
    var service: ChatService { get }
    var state: ChatSearchKey { get }
    /// `state` is another one. On the main thread.
    var onChange: ((ChatSearchKey) -> Void)? { get set }
    /// It has refused the key a short time ago: `search` would fail with that again, and send nothing. Main thread only.
    var rests: Bool { get }
    /// `chat.search.key`, after the click; nil: remove it. False: it could not be stored (`no_space`).
    func setKey(_ key: String?) -> Bool
    /// As `ChatAsking.search`: the words have passed the wall and go out exactly as given. Fails with `web_key`, `web_used`, `web_busy`, `web_none`, `offline`.
    /// `site`: only results from there.
    func search(_ words: String, site: ChatSite?) async -> Result<[ChatFound], ChatError>
    /// The key in a text becomes "[key]". Any thread.
    func withoutKey(_ text: String) -> String
}

/// Requests to oMLX, all through `ChatOmlx.signed` (P2: `ChatClient`).
protocol ChatAsking {
    /// One request, not in the main thread. The stream throws a `ChatError` (section 8, `Mapping`), with oMLX's words as `detail`. A connection that
    /// breaks after it began does not throw: the stream then ends without `.end`, which means `cut`. One that can't be made, or
    /// breaks before there is a status, throws `omlx_off`. After 600 s without a single byte (a keep-alive is one): `busy`.
    /// Never follows a redirect (`URLSession` does by itself, and sends the whole chat along): `model_error`.
    /// Stop: cancel the task that reads the stream, that closes the connection at once.
    func answer(_ body: Data) -> AsyncThrowingStream<ChatPiece, Error>
    /// The words exactly as given: they have passed `ChatText.words`. At most `ChatLimit.found`, their titles and lines through `ChatText.line`,
    /// addresses of http and https only. Fails with `web_busy`, `web_none`, `web_setup`, `web_full` or a code of `signed`. Nothing found: an empty list.
    /// Cancelling the task gives `web_none`.
    func search(_ words: String) async -> Result<[ChatFound], ChatError>
}

/// One round of tools inside one answer: what the model said, and what it was told. Sent again only until this answer is finished.
struct ChatRound: Equatable {
    struct Reply: Equatable { var call: String; var text: String }      // `call`: `ChatCall.id`
    var thinking = ""
    var text = ""
    var calls: [ChatCall]
    var replies: [Reply]                // one for each call, in the same order
    var last = false                    // a limit is reached, or the owner wants the answer: the last reply says so
    var closed = false                  // it called something all the same: the next request forbids it. Not earlier, because oMLX then reads the whole chat again for many models
}

/// What the model is told instead of a result.
enum ChatToolMiss: Equatable {
    case limit                          // nothing at all is left: "Limit reached. Answer now with what you have."
    case searches, pages                // only this tool has nothing left
    case enough                         // the owner wants the answer now
    case nothing                        // the search worked and found nothing
    case twice, read, tried             // the same words, a page that this answer has read, or one that it could not read
    case site                           // enough pages of this site
    case unread(Int, more: Int)         // it wants to answer and has read only so many pages
    case unknown                        // a tool that Capiz did not send
    case arguments                      // broken JSON, a wrong type, no words
    case source                         // no such number
    case refused                        // the search words may be private, see `ChatWall`
    case failed(ChatErrorCode)
}

/// What an answer may still do. The model is told, so that it can plan.
struct ChatLeft: Equatable { var searches: Int; var pages: Int }

/// Everything around the messages that a request depends on. The closures read what others keep; they are called on the caller's thread.
struct ChatInput {
    var model: CodeModel                                // if oMLX is off or has it no more: one with this id and `ChatLimit.context`
    var thinking: String                                // the level that is wished: of the chat
    var how = ChatHow.same                              // of the answer that is being made; older answers have their own
    var goesOn = false                                  // `chat.more`: the last message of the path is the answer that goes on
    var web = false
    var webEver = false
    var plain = false                                   // another engine: no tools, no levels, and what it reads at once can be little
    var sources: [ChatSource] = []                      // of this chat
    var files: [ChatFile] = []                          // of this chat, also those that were not sent yet and those that are out
    var pages: (ChatFile) -> [String] = { _ in [] }     // `ChatReading.pages`
    var picture: (ChatFile) -> ChatImage? = { _ in nil }    // `ChatReading.sent`
    var webText: (Int) -> String? = { _ in nil }        // `ChatStoring.webText`, only for `goesOn`
}

/// What came out of the planning. `messages` and `error` are for the request, the rest is for the page and for the stored messages.
struct ChatPlan {
    var model: String
    var effort: String                                  // `reasoning_effort`: "none", "low" …
    var messages: [[String: Any]]                       // as oMLX takes them, with the system text
    var tools = false                                   // they are in the request
    var calls = false                                   // and the model may use them
    var error: ChatErrorCode? = nil                     // `too_long`, `no_eyes`: no request
    var given: [ChatGiven] = []                         // for `ChatAnswer.given`
    var sources: [Int] = []                             // for `ChatAnswer.sources`, before the first search
    var asked: [ChatSentFile] = []                      // the files of the newest question, with the pages that fitted
    var firstKept: String? = nil
    var fill: [ChatFill] = []
    var kept: Set<String> = []                          // files that the model still reads
    var fits: [String: Int] = [:]                       // `ChatFile.fits` of the files that were not sent yet
    var plain = false                                   // for another engine: only the fields that all of them know
    var answer = ChatLimit.answerTokens                 // `max_tokens`
}

/// From messages to a request. Pure (P2: `enum ChatRequest: ChatRequesting`). Any thread. A protocol of static functions, so that the center can be
/// tested with a stand-in: it holds a `ChatRequesting.Type`.
protocol ChatRequesting {
    /// `path`: the visible messages up to the question that is answered now. A path that ends with an answer (and not `goesOn`) gives what the
    /// next question would find: `fill`, `fits`, `kept` and `firstKept` for the snapshot. An answer in it can be without text (stopped, failed).
    static func plan(_ path: [ChatMessage], _ input: ChatInput) -> ChatPlan
    /// The whole body, sorted keys, always `stream:true`. `rounds`: the tool rounds of this answer so far.
    static func body(_ plan: ChatPlan, rounds: [ChatRound]) -> Data
    /// The level that is really used: the wish, one step more or less with `how`, and only levels that the model has.
    static func level(_ wish: String, _ how: ChatHow, _ model: CodeModel) -> String
    /// The answer to `web_search`: sources with their numbers, sites, titles, lines, days and addresses. The address is there to be read (which project, which
    /// forum), without what stands behind "?" and "#"; pages are opened by their number only.
    static func results(_ sources: [ChatSource], left: ChatLeft) -> String
    /// The answer to `open_page`: the framed text, frames inside it made harmless. The text is the one of `ChatStoring.webText`, already cut.
    /// Behind it the pictures of the source, tamed as well: "Pictures of this page: [w3 i1] The kitchen".
    static func page(_ source: ChatSource, _ text: String) -> String
    static func miss(_ why: ChatToolMiss, left: ChatLeft) -> String
    /// The guess of section 5.3.
    static func tokens(_ text: String) -> Int
}

/// `D/chat` (P1: `ChatStore`). Every text passes `withoutKey` before it is written. Unknown ids do nothing.
/// Called by the center, a few also by `ChatReading`. Nothing here reports changes, the caller knows what it did.
///
/// A temporary chat (`ChatMeta.temporary`) answers to everything here as every other one, but stays in memory: no meta, no message, no source and no
/// page text of it is ever written. Only copies of files and pictures, which the helper needs a path for, lie on the disk, in `tmp.noindex/t-<chat>`.
protocol ChatStoring: AnyObject {
    var folder: URL { get }
    /// Setting saves.
    var prefs: ChatPrefs { get set }
    /// The last frame of a small window: x, y, width, height. For `ChatWindow`.
    var frame: [Double]? { get set }

    /// Newest first (`updated`), the empty ones too. After a crash the half answer is already a message with the end `closed`: from
    /// `running.json`, or if that did not exist yet, the line without an `end`. Empty chats of small windows are gone then. An
    /// answer that went on (`chat.more`) has its old line with an `end` and a longer text in `running.json`: the longer one counts.
    /// The temporary ones are among them until they are deleted. At the start there is none, and nothing in `tmp.noindex` any more.
    var chats: [ChatMeta] { get }
    func chat(_ id: String) -> ChatMeta?
    /// `window` false: the empty chat of the main page, the one that is there or a new one. True: always a new one, for a small window.
    /// Model and thinking come from `prefs`; the caller sets web, and picks a model if `prefs.model` is empty (the first loaded one).
    /// Fails with `no_space`. Never a temporary one.
    func create(window: Bool) -> Result<ChatMeta, ChatError>
    /// A temporary chat: the one that has nothing in it yet (no question, no draft, no file), or a new one. Touches no disk, so it can't fail.
    func createTemporary() -> ChatMeta
    /// Everything but `empty`, `window`, `temporary`, `files` and `pictures`, which the store looks after. nil: saved. Else `gone` or `no_space`.
    @discardableResult func save(_ chat: ChatMeta) -> ChatError?
    /// Writes a temporary chat down as a normal one with the same id: messages in all versions, sources, page texts, pictures and files. nil: it is one now, also
    /// if it was before. Else `gone` or `no_space`: then it is still a temporary one, whole, and nothing of it stands in `chats`.
    func keep(_ chat: String) -> ChatError?
    /// For good, with all files. The center has stopped the answer and the reading before. False: something is still there.
    func delete(_ chat: String) -> Bool
    /// `chats/<chat>`, checked: nil if it is not there or no real folder. Of a temporary chat `tmp.noindex/t-<chat>`, made when it is asked for; nil: no room. For
    /// `ChatReading`: after `keep` it is another one, so nobody holds on to it.
    func folder(_ chat: String) -> URL?

    /// The next id of a message ("m-32"). Given out once, also when nothing is stored under it.
    func nextMessage(_ chat: String) -> String
    /// Adds a line; a message that is there is replaced that way. A new one becomes the leaf. Also writes `search.txt` (not for an answer that
    /// still runs) and `empty`, `window`, `updated`. nil: stored. Else `gone` or `no_space`, and then nothing changed.
    @discardableResult func append(_ message: ChatMessage, chat: String) -> ChatError?
    func message(_ id: String, chat: String) -> ChatMessage?
    /// From the first question to `message` (nil: to the leaf), oldest first.
    func path(_ chat: String, to message: String?) -> [ChatMessage]
    /// Every answer of the chat, oldest first, also under a question that was changed, and those that are gone.
    func answers(_ chat: String) -> [ChatMessage]
    /// The messages with the same parent, without those that are gone.
    func versions(_ message: String, chat: String) -> ChatVersions
    /// Makes the way through this message the visible one, down to the newest message below it. Nothing happens if it is visible already.
    /// False: there is no such message.
    func choose(_ message: String, chat: String) -> Bool
    /// An answer without any text is no version: it gets `gone`, and its parent becomes the leaf. Before the next try.
    func forget(_ message: String, chat: String)
    /// `running.json`, every 2 s while an answer runs; nil: it ended (after `append`).
    func running(_ message: ChatMessage?, chat: String)

    /// Every web source of the chat, by number.
    func sources(_ chat: String) -> [ChatSource]
    /// The address of a source, and those that led to it: the page says of itself only where it ended.
    func addresses(_ n: Int, chat: String) -> [String]
    /// Gives numbers (`n` of the argument does not count). An address that is known keeps its number. In the order of the argument; what goes
    /// beyond 999 is missing.
    func add(_ sources: [ChatSource], chat: String) -> [ChatSource]
    /// Source `n` was opened. Its text is cut here (`ChatText.cut`, `ChatLimit.webText`) and nowhere else: what `webText` gives is what the model
    /// gets and what the owner sees. Sets `read` and `cut`; title, address and site become those of the page, which can be another one after a
    /// redirect. nil: no such source, or the disk is full.
    @discardableResult func saveWebPage(_ page: ChatPage, n: Int, chat: String) -> ChatSource?
    func webText(_ n: Int, chat: String) -> String?
    /// The pictures of source `n` (`web/<n>-<k>.jpg`), after `saveWebPage`. The first gets `k` 1, at most `ChatLimit.webPictures`; `alt` is cut and tamed here
    /// (`ChatText.line`). A source that has pictures keeps them: a mark in an older answer must never lead to another picture. The source as it is now;
    /// nil: no such source, or the disk is full, and then it has none.
    @discardableResult func saveWebPictures(_ pictures: [(alt: String, image: ChatImage)], n: Int, chat: String) -> ChatSource?
    func webPicture(_ n: Int, _ k: Int, chat: String) -> ChatImage?

    /// In the order of their numbers. `sent` is right; `kept` and `fits` are only what was saved last.
    func files(_ chat: String) -> [ChatFile]
    /// `n` 0: a new file, it gets the next number. Else it replaces the one with its id. Called by `ChatReading` when it takes or has read
    /// something, and by the center for `out`. nil: the chat is gone or the disk is full.
    @discardableResult func save(_ file: ChatFile) -> ChatFile?
    /// Only the entry; the folder is removed by `ChatReading.remove`.
    func removeFile(_ id: String, chat: String)

    /// Finished messages in all versions, without capitals and accents. Newest first. `before` and `after` are cut to `ChatLimit.hitBefore` and
    /// `hitAfter`, in one line. Only blanks: no hits. nil: a newer search began, or the task was cancelled. Temporary chats are never among them.
    func find(_ text: String, limit: Int) async -> ChatHits?
}

enum ChatWebKind: String { case html, text }

/// A picture that a page names, before anybody has looked at it.
struct ChatWebImage: Equatable {
    var url: String                     // from `ChatReading.webText` as the page has it, so mostly without a host; in `ChatPage` a whole one, https
    var alt: String
    var w = 0                           // as the page says; 0: it does not
    var h = 0
}

/// Files in, texts and pictures out (P3: `ChatDocs`). Keeps its entries with `ChatStoring.save(_:)`. All foreign bytes go through the helper.
protocol ChatReading: AnyObject {
    /// After each portion, and at the end (`ready` or `failed`). The entry is already in the store.
    var onChange: ((ChatFile) -> Void)? { get set }
    /// Panel and drop. Answers as soon as the copies are made, with the state `reading`; the reading goes on by itself. What was not taken is in
    /// `refused`, with a code; it never fails as a whole.
    func take(_ urls: [URL], chat: String) async -> ChatTaken
    /// Paste. The same.
    func take(_ data: Data, mime: String, chat: String) async -> ChatTaken
    /// A file from the owner's phone. The same.
    func take(_ data: Data, name: String, chat: String) async -> ChatTaken
    /// Reads on what was half read when Capiz ended. The center calls it when a chat is opened; mostly there is nothing to do.
    func goOn(_ chat: String)
    /// The text of each page, exactly as it was read; for a file without pages one text. Empty for a picture, or if it can't be read.
    func pages(_ file: ChatFile) -> [String]
    /// The picture as the model gets it: always the same bytes. nil for other files. For `ChatInput.picture`.
    func sent(_ file: ChatFile) -> ChatImage?
    /// The small one for the page (`.small.jpg`, long side `ChatLimit.smallSide`). nil for other files, and while it is being read.
    func small(_ file: ChatFile) -> ChatImage?
    /// Without `page` a picture itself, else a page of a PDF drawn by the helper, with the places of `passage` in `marks`.
    /// Fails with `file_guard`, `file_heavy`, `file_broken`, or `not_now` if there is nothing to draw. `passage` is a place in the text of `pages`.
    func picture(_ file: ChatFile, page: Int?, passage: Range<Int>?) async -> Result<ChatImage, ChatError>
    /// Up to 100 pages without letters. Answers with the state `reading`; the rest comes through `onChange`.
    func scan(_ file: ChatFile) async -> ChatFile
    /// A fetched page: its title, its readable text and the pictures it names, the best first: the one that the page shows when somebody shares it
    /// (`og:image`), then the large ones in the text, as they come. None that says it is smaller than `webPictureLeast`, no SVG, no `data:`, no logo,
    /// advertisement or counting pixel. For `ChatFetching`, which takes out doubles and cuts to `ChatLimit.webPictureOffers`. The text begins with the `main` or
    /// `article` of the page, what stood before it comes behind. Fails with `page_none`, `page_empty` (not one letter), `page_kind`, `file_guard`.
    func webText(_ data: Data, kind: ChatWebKind) async -> Result<(title: String, text: String, pictures: [ChatWebImage]), ChatError>
    /// A fetched picture, written new by the helper: a JPEG without anything but the picture, at most `ChatLimit.webPictureSide` long. Fails with `page_kind`
    /// (not a picture, or smaller than `webPictureLeast`) and `file_guard`.
    func webPicture(_ data: Data) async -> Result<ChatImage, ChatError>
    /// Capiz's copy, for `chat.file.open`. nil: it is gone.
    func original(_ file: ChatFile) -> URL?
    /// As `stop`, for this file, and removes its folder. After this no `onChange` and no `save` comes for it. Then the center removes the entry.
    func remove(_ file: ChatFile) async
    /// Starts no more helper for this chat; nil: for all chats. One that runs now ends by itself (`CodeRunner` can't be stopped), and nothing of it is
    /// kept or told. Before a chat is deleted, and at quit.
    func stop(_ chat: String?)
}

/// The closest passage (P3: `enum ChatPassage: ChatPassaging`). Pure. nil: nothing fits well. Places in UTF-16.
protocol ChatPassaging {
    static func find(_ near: String, in text: String) -> Range<Int>?
}

struct ChatPage: Equatable {
    var url: String                     // after redirects
    var title: String
    var text: String                    // not cut yet
    var pictures: [ChatWebImage] = []   // see `ChatReading.webText`; only addresses that `ChatFetching.picture` would take
}

/// One page from the internet (P4: `ChatWeb(places:reader:)`).
protocol ChatFetching {
    /// Only addresses of numbered sources get here. Fails with `page_private`, `page_gone`, `page_refused`, `page_slow`, `page_empty`, `page_none`, `page_kind`,
    /// `offline`, `file_guard`.
    /// Cancelling the task closes the connection.
    func page(_ url: URL) async -> Result<ChatPage, ChatError>
    /// The bytes of one of `ChatPage.pictures`, through the same walls and with the same codes, at most `ChatLimit.webPictureBytes`. The center asks for all of
    /// them at the same time, gives each to `ChatReading.webPicture`, ends that after `webPictureSeconds` and keeps the first three that are good, in the
    /// order of the page. Nothing here comes from the model: a choice of its own could carry something out.
    func picture(_ url: URL) async -> Result<Data, ChatError>
}

/// Listening and reading aloud (P4: `ChatVoice`). Ends by itself after 5 minutes, when the screen is locked and at sleep; the center calls `stop` and
/// `quiet` when the chat is hidden, closed or deleted, when its window closes, and at quit.
protocol ChatVoicing: AnyObject {
    var state: ChatVoiceState { get }
    var onChange: ((ChatVoiceState) -> Void)? { get set }
    /// Chat, the text since the last final one, final.
    var onHeard: ((String, String, Bool) -> Void)? { get set }
    /// Chat, 0 to 1; at most 10 times a second.
    var onLevel: ((String, Double) -> Void)? { get set }
    /// The settings of the owner, at the start and at each change of them. "" = as macOS has it.
    func use(language: String, voice: String, rate: Double)
    /// After the click; asks macOS for both permissions. nil: it listens. Else `voice_denied`, `voice_mic`, `voice_load`, `voice_no`; `not_now` while
    /// another chat listens. Ends reading aloud.
    @MainActor func listen(_ chat: String) async -> ChatError?
    /// The last words still come through `onHeard`, before `state.listening` is nil.
    func stop()
    /// After the click: asks Apple for this language. nil: it is here. Else `offline`, `voice_no`.
    @MainActor func load(_ language: String) async -> ChatError?
    /// Starts anew if something is being read. `not_now` while the microphone is on.
    func read(_ parts: [String], language: String, as reading: ChatVoiceState.Reading) -> ChatError?
    func quiet()
}

/// A native question; `kind` is for the dev harness and the tests.
struct ChatConfirm: Equatable {
    var title: String
    var message: String
    var button: String
    var kind: String
}

/// Panels, questions, Finder, pasteboard, other apps: everything that has no place in a test (P5). `over`: the chat of the small window in
/// front of which it appears, nil for the main window. One panel at a time is up to the bridge.
protocol ChatDesk: AnyObject {
    /// Empty: cancelled.
    @MainActor func chooseFiles(over: String?) async -> [URL]
    /// The save panel, then the file. nil: cancelled. Else saved, or `no_space`.
    @MainActor func saveText(_ text: String, name: String, over: String?) async -> Result<Void, ChatError>?
    @MainActor func confirm(_ question: ChatConfirm, over: String?) async -> Bool
    /// The copy in its default app. False: it did not open.
    @MainActor func openFile(_ file: URL) async -> Bool
    /// Only shows it in the Finder: for the kind `text`, whose default app could run it.
    func showFile(_ file: URL)
    /// In the browser, through `ExternalOpener`. That asks by itself for every web address that is not Capiz's own, and shows the first 600 letters
    /// of it. So the bridge asks before (9 N) only for what it does not ask or not show whole: mailto, and longer addresses. `quiet`: a link in a temporary
    /// chat, whose address must not get into the log.
    @MainActor func openLink(_ url: URL, over: String?, quiet: Bool) async -> Bool
    @MainActor func openOmlx() async -> Bool
    func copy(_ text: String)
}

/// What became of a batch. `missing`: there is no page, it says hello when it is back. `failed`: only a gap in `seq`, which the page notices at the
/// next batch, so the next one must follow.
enum ChatPush { case taken, missing, failed }

/// A view that gets events: the main page, or one small window (P5). The center holds it weakly and keeps its `seq` and its waiting events.
protocol ChatOutlet: AnyObject {
    /// The chat it has open. In a small window it never changes, except to nil when the window closes.
    var chat: String? { get set }
    var isWindow: Bool { get }
    /// The page on the owner's phone (PhoneHub): any chat, like the main page, but only the commands of `ChatRule.fromPhone`.
    var isPhone: Bool { get }
    /// Through `callAsyncJavaScript`, as a value, never as program text.
    func push(_ batch: [String: Any], _ done: @escaping (ChatPush) -> Void)
}
extension ChatOutlet { var isPhone: Bool { false } }
