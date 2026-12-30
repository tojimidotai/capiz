import Darwin
import Foundation

/// The one door to oMLX for the Chat section. Only here a request gets a key: the stored one only for the oMLX app, the other one only for Capiz's own
/// oMLX, and only right after a look at who holds the port. It uses the `OmlxClient` and the key that the Code section has already. If the owner uses
/// another engine, the door leads there, and no request gets a key.
final class ChatOmlxLink: ChatOmlx {
    private let omlx: OmlxFinding
    private let store: CodeStore
    private let saveKey: (String) -> Bool
    private let app: () -> Int32?
    private let silence: Double

    /// `places`: the same as those of the `OmlxClient`. The app takes the default, a test with a stand-in for oMLX gives its own: without them the
    /// stand-in is "another program" here and gets no key. `silence`: only a test waits less.
    init(omlx: OmlxFinding, store: CodeStore, saveKey: @escaping (String) -> Bool, places: OmlxClient.Places = .mac, silence: Double = ChatLimit.silence) {
        self.omlx = omlx
        self.store = store
        self.saveKey = saveKey
        self.silence = silence
        app = places.app
    }

    var state: CodeOmlx { omlx.state }
    var onChange: ((CodeOmlx) -> Void)?
    /// `OmlxClient` has one listener, and Code needs it too. So whoever puts the parts together passes the news on.
    func changed(_ state: CodeOmlx) { onChange?(state) }

    var isOwn: Bool { omlx.own?.isChosen == true }
    var isComing: Bool { omlx.own.map { $0.isChosen && $0.isComing } ?? false }
    var other: CodeOther? { omlx.other?.who }
    var hasKey: Bool { store.hasKey }
    func setKey(_ key: String) -> Bool { saveKey(key) }

    /// Not part of the caller's task: `OmlxClient` would take a stop in the middle of its look for "oMLX is off", and the pages would show that.
    func find() async -> CodeOmlx { await Task { await omlx.find(port: nil) }.value }
    func load(_ model: String) async -> CodeOmlx { await Task { await omlx.load(model) }.value }
    func measure(_ model: String) async -> Result<CodeOmlx?, ChatError> {
        await Task { await omlx.measure(model) }.value.mapError { ChatError(ChatErrorCode(rawValue: $0.code.rawValue) ?? .model_error, detail: $0.detail.map(withoutKey)) }
    }

    /// In the middle of its work oMLX sometimes takes no connection for a moment, and that looks like "off". An answer that has begun would be lost by it, so there
    /// is one more look before anybody says so. Whether it is the real oMLX is checked in `signed` as always.
    private func findTwice() async -> CodeOmlx {
        let found = await find()
        guard found.state == .off, found.other == nil, !Task.isCancelled else { return found }
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        return Task.isCancelled ? found : await find()
    }

    func signed(_ path: ChatPath, _ body: Data) async -> Result<URLRequest, ChatError> {
        let found = await findTwice()
        if let code = ChatOmlxLink.problem(found, path, body) { return .failure(ChatError(code)) }
        guard let port = found.port, let url = URL(string: "http://127.0.0.1:\(port)\(path.rawValue)") else { return .failure(ChatError(.omlx_off)) }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        // Whoever is there takes no connection while he is busy, and nobody knows until then who will get the words. So this waits as long as for an answer.
        let seconds = path == .chat ? silence : min(silence, ChatClient.searchSeconds)
        // Another engine: the program is looked at once more, in the last moment before the words go out. It never gets a key, also if one is stored, so this
        // stands before everything about keys. If the owner has chosen another one since the look above, neither of them gets anything.
        let other = await MainActor.run { omlx.other }
        if found.other != nil || other != nil {
            let problem = other?.who == found.other ? await other?.stillThere(at: port, seconds: seconds) : .omlx_off
            guard await MainActor.run(body: { omlx.other?.who == found.other }) else { return .failure(ChatError(.omlx_off)) }
            return problem.map { .failure(ChatError(ChatErrorCode(rawValue: $0.rawValue) ?? .omlx_other)) } ?? .success(request)
        }
        // Capiz's own oMLX: `ownKey` looks once more at who holds its port. The stored key never goes there.
        if found.own == true {
            switch await omlx.ownKey(at: port, seconds: seconds) {
            case .failure(let error): return .failure(ChatError(error.code == .busy ? .busy : .omlx_off))
            case .success(let key): request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
            }
            return .success(request)
        }
        // Asked once more and not taken from `found`: another look may have come between, and this is the last moment before the key goes out.
        // A server that is not the app gets no key. It gets the owner's words only if no app runs and no key is stored, as in `OmlxClient`.
        let pid = await MainActor.run { app() }
        let proof = pid == nil ? .no : await ListenerOwner.proof(port, by: pid ?? 0, patience: seconds)
        if proof == .busy { return .failure(ChatError(.busy)) }
        return await MainActor.run { [request] in
            // That can have taken a while, and the owner can have chosen another oMLX or another engine meanwhile.
            guard app() == pid, omlx.other == nil, omlx.own?.isChosen != true else { return .failure(ChatError(.omlx_off)) }
            guard proof == .yes else { return pid == nil && !store.hasKey ? .success(request) : .failure(ChatError(.omlx_other)) }
            return .success(store.withKey { key in
                var request = request
                request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
                return request
            } ?? request)
        }
    }

    /// oMLX loads every model that a request names, and may throw out another one for it. So only a loaded one may be named. For another engine only one from
    /// its own list: some of them load a name that they do not know from the internet.
    private static func problem(_ found: CodeOmlx, _ path: ChatPath, _ body: Data) -> ChatErrorCode? {
        switch path {
        case .chat:
            let asked = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any]
            return ChatErrorCode.of(found, model: asked?["model"] as? String ?? "")
        case .search:
            // Only oMLX can search. The page does not offer it with another engine; this is the net under that.
            if found.other != nil { return .web_none }
            // Needs no model: every other reason counts.
            let code = ChatErrorCode.of(found, model: "")
            return code == .no_model ? nil : code
        }
    }

    func withoutKey(_ text: String) -> String {
        let text = store.withoutKey(text)
        return store.withKey { ChatClient.without($0, in: text) } ?? text
    }
}

/// Asks oMLX, always through the door. Keeps nothing.
final class ChatClient: ChatAsking {
    private let omlx: ChatOmlx
    private let silence: Double
    fileprivate static let searchSeconds = 60.0         // oMLX asks several services one after the other, each with a limit of its own
    private static let errorBytes = 64 << 10

    /// `silence`: only a test waits less.
    init(omlx: ChatOmlx, silence: Double = ChatLimit.silence) {
        self.omlx = omlx
        self.silence = silence
    }

    // MARK: - An answer

    func answer(_ body: Data) -> AsyncThrowingStream<ChatPiece, Error> {
        AsyncThrowingStream { out in
            let asking = Task {
                do {
                    try await ask(body) { out.yield($0) }
                    out.finish()
                } catch { out.finish(throwing: error) }
            }
            out.onTermination = { _ in asking.cancel() }
        }
    }

    private func ask(_ body: Data, _ give: (ChatPiece) -> Void) async throws {
        let signed = await omlx.signed(.chat, body)
        guard !Task.isCancelled else { return }     // stopped during the look: nothing was sent, and nothing will be
        var request = try signed.get()
        let settings = CodeWeb.settings(local: true)
        settings.timeoutIntervalForRequest = silence
        request.timeoutInterval = silence
        let session = URLSession(configuration: settings, delegate: StayHere(), delegateQueue: nil)
        // A stop cancels the task, and that closes the connection by itself. The session may only end afterwards: to ask with one that has
        // ended, a moment after the look above, would end Capiz.
        defer { session.invalidateAndCancel() }
        try await read(request, session, give)
    }

    private func read(_ request: URLRequest, _ session: URLSession, _ give: (ChatPiece) -> Void) async throws {
        var began = false, stream = ChatStream()
        do {
            let (bytes, response) = try await session.bytes(for: request)
            guard let http = response as? HTTPURLResponse else { throw ChatError(.omlx_off) }
            began = true
            guard http.statusCode == 200 else {
                var words = Data()
                for try await byte in bytes { words.append(byte); if words.count >= ChatClient.errorBytes { break } }
                throw await refusal(http.statusCode, words, hadKey: request.value(forHTTPHeaderField: "Authorization") != nil)
            }
            if let other = http.value(forHTTPHeaderField: "x-omlx-serving-model") {
                let name = ChatText.line(omlx.withoutKey(other), ChatLimit.model)
                if !name.isEmpty { give(.model(name)) }
            }
            for try await byte in bytes {
                for piece in try stream.take(byte) { give(piece) }
                if stream.isOver { return }
            }
        } catch let error as ChatError {
            throw clean(error)
        } catch {
            if Task.isCancelled || stream.hasEnded { return }
            if (error as? URLError)?.code == .timedOut { throw ChatError(.busy) }
            if !began { throw ChatError(.omlx_off) }
            // It broke in the middle: no error, the missing `.end` says it.
        }
    }

    /// Follows nobody to another address: the whole chat and the key would go along.
    private final class StayHere: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) { completionHandler(nil) }
    }

    // MARK: - Errors

    /// An answer with an HTTP status that is not 200 (section 8, "Mapping").
    private func refusal(_ status: Int, _ body: Data, hadKey: Bool) async -> ChatError {
        let words = ChatStream.words((try? JSONSerialization.jsonObject(with: body)) as? [String: Any]) ?? String(decoding: body, as: UTF8.self)
        let isOther = await MainActor.run { omlx.other != nil }
        switch status {
        // Another engine wants a key of its own, whatever is stored for oMLX. 403 is there about who asks, and not about a key.
        case 401 where isOther: return ChatError(.needs_key, detail: words)
        case 403 where isOther: return ChatError(.model_error, detail: words)
        case 401, 403: return ChatError(await noEntry(hadKey: hadKey), detail: words)
        // Some Python servers also say 404 for a model that they have and could not load.
        case 404 where isOther && !words.isEmpty && words.range(of: "not found|not exist|no such|unknown", options: [.regularExpression, .caseInsensitive]) == nil:
            return ChatError(.model_error, detail: words)
        case 404: return ChatError(.no_model, detail: words)
        case 409: return ChatError(.model_refused, detail: words)
        case 429 where isOther: return ChatError(.busy, detail: words)
        case 503: return ChatError(.busy, detail: words)
        case 507: return ChatError(.no_memory, detail: words)
        default: return ChatError(ChatStream.code(words), detail: words)
        }
    }

    /// There is a key, but the door did not give it away: this is not the oMLX app. The key of Capiz's own oMLX is nothing that the owner could type.
    private func noEntry(hadKey: Bool) async -> ChatErrorCode {
        if await MainActor.run(body: { omlx.isOwn }) { return .omlx_off }
        if hadKey { return .bad_key }
        return await MainActor.run { omlx.hasKey } ? .omlx_other : .needs_key
    }

    /// The key goes first: a cut could leave half of it, which nobody would find any more.
    private func clean(_ error: ChatError) -> ChatError {
        let words = error.detail.map { ChatText.cut(omlx.withoutKey(ChatText.whole($0)), ChatLimit.detail) } ?? ""
        return ChatError(error.code, detail: words.isEmpty ? nil : words)
    }

    // MARK: - Searching

    func search(_ words: String) async -> Result<[ChatFound], ChatError> {
        // The caller has done this. Here is the last place before the words leave this Mac, so nothing unseen gets through by mistake.
        guard !words.isEmpty, words == ChatText.words(words), let body = try? JSONSerialization.data(withJSONObject: ["query": words]) else { return .failure(ChatError(.web_none)) }
        let request: URLRequest
        switch await omlx.signed(.search, body) {
        case .failure(let error): return .failure(Task.isCancelled ? ChatError(.web_none) : error)
        case .success(let signed): request = signed
        }
        guard !Task.isCancelled, case .success(let answer) = await CodeWeb.ask(request, seconds: ChatClient.searchSeconds, local: true) else { return .failure(ChatError(.web_none)) }
        if [401, 403].contains(answer.status) { return .failure(ChatError(await noEntry(hadKey: request.value(forHTTPHeaderField: "Authorization") != nil))) }
        guard answer.status == 200, let found = (try? JSONSerialization.jsonObject(with: answer.body)) as? [String: Any] else { return .failure(ChatError(.web_none)) }
        return ChatClient.found(found, omlx.withoutKey).mapError(clean)
    }

    private static func found(_ answer: [String: Any], _ withoutKey: (String) -> String) -> Result<[ChatFound], ChatError> {
        guard CodeField.bool(answer["ok"]) == true else {
            let why = (answer["error"] as? [String: Any])?["code"] as? String ?? ""
            let code: ChatErrorCode
            switch why {
            case "rate_limited": code = .web_busy
            case "missing_api_key", "invalid_authentication", "insufficient_funds", "plan_access": code = .web_setup
            default: code = .web_none
            }
            return .failure(ChatError(code, detail: ChatStream.words(answer)))
        }
        guard let list = answer["results"] as? [Any] else { return .failure(ChatError(.web_none)) }
        let results = list.compactMap { $0 as? [String: Any] }
        // Then oMLX has opened the pages itself, with a check that can be fooled.
        if results.contains(where: { $0["content"] != nil && !($0["content"] is NSNull) }) { return .failure(ChatError(.web_full)) }
        return .success(ChatClient.list(results, lines: "snippet", withoutKey))
    }

    // MARK: - What `ChatSearcher` needs too

    /// Strangers wrote the list, so every line of it is looked at. `lines`: the name under which the service gives the lines of a page.
    static func list(_ results: [[String: Any]], lines: String, size: Int = ChatLimit.snippet, most: Int = ChatLimit.found, _ withoutKey: (String) -> String) -> [ChatFound] {
        var seen = Set<String>(), good: [ChatFound] = []
        for result in results where good.count < most {
            // As `URL` writes it: a look-alike letter in the name of the site becomes "xn--". Then only what the page may send back to open it.
            guard let url = (result["url"] as? String).flatMap({ URL(string: $0)?.absoluteString }), !ChatText.site(url).isEmpty, ChatField.link.accepts(url),
                  url == withoutKey(url), !isAdvertisement(url), seen.insert(url).inserted else { continue }
            func line(_ key: String, _ size: Int) -> String { ChatText.line(withoutKey(result[key] as? String ?? ""), size) }
            good.append(ChatFound(url: url, title: line("title", ChatLimit.sourceTitle), snippet: line(lines, size), day: day(result["published_date"])))
        }
        return good
    }

    /// Somebody paid for this place in the list. Such an address counts the click and leads on to a shop: it is no source, and it would take the place of one.
    static func isAdvertisement(_ url: String) -> Bool {
        let places = ["bing\\.com/aclick", "google(\\.[a-z]{2,3}){1,2}/aclk", "(googleadservices\\.com|doubleclick\\.net)([/?#]|$)", "duckduckgo\\.com/y\\.js",
                      "r\\.search\\.yahoo\\.com/cbclk", "amazon(\\.[a-z]{2,3}){1,2}/sspa/"]
        return url.range(of: "^https?://([a-z0-9-]+\\.)*(\(places.joined(separator: "|")))", options: [.regularExpression, .caseInsensitive]) != nil
    }

    /// "2026-11-03", from "2026-11-03T08:00:00Z" or "Tue, 03 Nov 2026 08:00:00 GMT". Nil: anything else, and a day that is in no calendar.
    static func day(_ value: Any?) -> String? {
        guard let text = value as? String else { return nil }
        let short = ISO8601DateFormatter(), long = DateFormatter(), day = String(text.prefix(10))
        short.formatOptions = .withFullDate
        (long.locale, long.timeZone, long.dateFormat) = (Locale(identifier: "en_US_POSIX"), short.timeZone, "EEE, dd MMM yyyy")
        let found = short.date(from: day).map(short.string) == day ? day : long.date(from: text.prefix(16).trimmingCharacters(in: .whitespaces)).map(short.string)
        return found.flatMap { $0 > "1990" ? $0 : nil }            // a page of the web is not older
    }

    /// The key in a text becomes "[key]", also as JSON writes it: errors often hold a second JSON as text, and there a key with one of these letters looks
    /// different. Short keys are words or numbers: taking them out would spoil ordinary text and hide nothing.
    static func without(_ key: String, in text: String) -> String {
        guard key.utf8.count >= 12 else { return text }
        let quoted = key.replacingOccurrences(of: "\\", with: "\\\\").replacingOccurrences(of: "\"", with: "\\\"")
        return [key, quoted, quoted.replacingOccurrences(of: "/", with: "\\/")].reduce(text) { $0.replacingOccurrences(of: $1, with: "[key]") }
    }
}

/// The lines of a running answer: bytes in, pieces out. Pure. It works on bytes until a line is whole, so it does not matter where the network
/// cuts, also inside a letter. What is no line of an answer is skipped.
struct ChatStream {
    /// "[DONE]", or it was too much: nobody needs to read on.
    private(set) var isOver = false
    /// oMLX has said how it ended. Only the usage may follow.
    private(set) var hasEnded = false
    private var line: [UInt8] = []
    private var size = 0, all = 0
    private var begun = false
    private var calls: [ChatCall] = []

    /// Throws what oMLX says in an error line, with its own words, and a line that does not end.
    mutating func take(_ byte: UInt8) throws -> [ChatPiece] {
        guard !isOver else { return [] }
        all += 1
        // The wrapping of a piece is many times bigger than the piece. This only stops what never says anything.
        if all > 16 * ChatLimit.answerBytes { return tooMuch() }
        guard byte == 10 else {
            guard line.count < ChatLimit.answerBytes else { isOver = true; throw ChatError(.model_error) }
            line.append(byte)
            return []
        }
        defer { line.removeAll(keepingCapacity: true) }
        return try read()
    }

    /// The same end as when the model reaches its own limit: what is there stays, and the owner can go on.
    private mutating func tooMuch() -> [ChatPiece] {
        isOver = true
        return hasEnded ? [] : [.end("length")]
    }

    private mutating func read() throws -> [ChatPiece] {
        if line.last == 13 { line.removeLast() }
        guard line.starts(with: Array("data:".utf8)) else { return [] }        // keep-alives as comments, blank lines, other fields
        let data = Data(line.dropFirst(5))
        if String(decoding: data.prefix(16), as: UTF8.self).trimmingCharacters(in: .whitespaces) == "[DONE]" { isOver = true; return [] }
        guard let event = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return [] }
        if let words = ChatStream.words(event) { isOver = true; throw ChatError(ChatStream.code(words), detail: words) }

        var out: [ChatPiece] = []
        if let progress = event["prompt_progress"] as? [String: Any], !begun, !hasEnded, let total = CodeField.int(progress["total"]), let done = CodeField.int(progress["processed"]) {
            let cached = min(max(CodeField.int(progress["cache"]) ?? 0, 0), max(total, 0)), left = max(total, 0) - cached
            out.append(.reading(done: min(max(done, cached) - cached, left), total: left))
        }
        if let choice = (event["choices"] as? [Any])?.first as? [String: Any], !hasEnded {
            let delta = choice["delta"] as? [String: Any]
            // An empty text is a keep-alive: it starts no answer and ends no thinking. Thinking has two names, and some engines send both with the same text.
            for (keys, piece) in [(["reasoning_content", "reasoning"], ChatPiece.thinking), (["content"], ChatPiece.text)] {
                guard let text = keys.lazy.compactMap({ delta?[$0] as? String }).first(where: { !$0.isEmpty }) else { continue }
                size += text.utf8.count
                begun = true
                out.append(piece(text))
            }
            if let more = delta?["tool_calls"] as? [Any] { size += line.count; note(more) }
            if size > ChatLimit.answerBytes { return tooMuch() }
            if let word = choice["finish_reason"] as? String, !word.isEmpty {
                hasEnded = true
                // With any other end the calls may be half written. They stay here, so nobody can run them.
                if word == "tool_calls", !calls.isEmpty { out.append(.calls(calls)) }
                out.append(.end(word))
            }
        }
        if let usage = event["usage"] as? [String: Any], let prompt = CodeField.int(usage["prompt_tokens"]), let answer = CodeField.int(usage["completion_tokens"]) {
            // Seconds, and only in the numbers of oMLX.
            let wrote = (usage["generation_duration"] as? NSNumber).map { $0.doubleValue * 1_000 }
            out.append(.usage(prompt: max(0, prompt), answer: max(0, answer), ms: wrote))
        }
        return out
    }

    /// Each call comes whole in one line. Its id goes back with the reply, so it has to be there and there only once. LM Studio and llama.cpp send a call in
    /// pieces that belong together by `index`: they are given no tools, and whoever changes that has to join them here first.
    private mutating func note(_ more: [Any]) {
        for call in more.compactMap({ $0 as? [String: Any] }) {
            let function = call["function"] as? [String: Any]
            var id = call["id"] as? String ?? "", next = calls.count + 1
            while id.isEmpty || calls.contains(where: { $0.id == id }) { id = "call_\(next)"; next += 1 }
            calls.append(ChatCall(id: id, name: function?["name"] as? String ?? "", arguments: function?["arguments"] as? String ?? ""))
        }
    }

    // MARK: - Errors

    /// The words of oMLX or of another engine, if this is an error.
    static func words(_ answer: [String: Any]?) -> String? {
        switch answer?["error"] {
        case let text as String: return text
        case let error as [String: Any]:
            // The word in `code` is often the only thing that says what it is. llama.cpp has a number there and its word in `type`.
            let code = error["code"] as? String ?? (error["code"] is NSNumber ? error["type"] as? String : nil) ?? "", message = error["message"] as? String ?? ""
            return code.isEmpty || message.contains(code) ? message : message.isEmpty ? code : "\(message) (\(code))"
        // The Python servers have only this one. In a line of an answer it could be anything.
        default: return answer?["choices"] == nil ? answer?["detail"] as? String : nil
        }
    }

    /// The words can be cut, JSON inside JSON, or Python: only searched, never taken apart.
    static func code(_ words: String) -> ChatErrorCode {
        func has(_ known: String...) -> Bool { known.contains { words.range(of: $0, options: .caseInsensitive) != nil } }
        if has("context_length_exceeded", "prompt exceeds", "prompt is too long",
               // llama.cpp, LM Studio, Ollama, vLLM, mlx-vlm
               "exceeds the available context size", "exceed_context_size_error", "greater than the context length", "n_keep", "longer than the context length",
               "maximum context length", "MAX_KV_SIZE") { return .too_long }
        if has("could not process image") { return .bad_picture }
        if has("frontend_overloaded") { return .busy }
        return .model_error
    }
}
