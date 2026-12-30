import Foundation

/// A search service with a key of the owner's own: Tavily or Firecrawl. Without a key nothing here is asked, and oMLX searches (`ChatClient.search`).
/// The words have passed `ChatWall` before they get here. The service learns them, its key and the address of this internet connection, nothing else about the
/// owner or this Mac. The key stands in one file and in the header of this one request: it is read again each time and not kept, and no log, error or event gets it.
/// Each service has its own object and never hears of the other one.
final class ChatSearcher: ChatFinding {
    /// Which service, and where it is. The app only ever uses `real`. A test, and a dev run that a driver started, give a stand-in on this Mac.
    struct Place {
        var service: ChatService
        var url: URL
        static let real = [Place(service: .tavily, url: URL(string: "https://api.tavily.com/search")!),
                           Place(service: .firecrawl, url: URL(string: "https://api.firecrawl.dev/v2/search")!)]
    }

    private let folder: URL, place: Place
    var service: ChatService { place.service }
    private static let seconds = 20.0, answerBytes = 4 << 20
    var onChange: ((ChatSearchKey) -> Void)?
    /// What the service said last about the key. Main thread only.
    private var error: ChatErrorCode?
    /// Until then nobody asks it: the answer would be the same, and the words would be told for nothing. Main thread only.
    private var until = Date.distantPast
    var rests: Bool { error != nil && until > Date() }
    private static let restSeconds = 6.0 * 3_600

    /// `data` is the data folder of this copy of Capiz.
    init(data: URL, place: Place) {
        folder = data.appendingPathComponent("chat", isDirectory: true)
        self.place = place
    }

    // MARK: - The key

    private var keyFile: URL { folder.appendingPathComponent("\(service.rawValue).key") }

    /// One line without blanks, anything else is no key. Any thread.
    private var key: String? {
        guard let data = CodeDisk.read(keyFile, limit: ChatLimit.key + 2) else { return nil }
        let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        return CodeField.ascii(1...ChatLimit.key).accepts(text) ? text : nil
    }

    var state: ChatSearchKey {
        let saved = key != nil
        return ChatSearchKey(saved: saved, error: saved ? error : nil)
    }

    func setKey(_ key: String?) -> Bool {
        let before = state
        if let key {
            guard CodeField.ascii(1...ChatLimit.key).accepts(key), CodeDisk.folder(folder), CodeDisk.write(data: Data(key.utf8), to: keyFile) else { return false }
        } else {
            CodeDisk.removeLeftover(keyFile)
            guard unlink(keyFile.path) == 0 || errno == ENOENT else { return false }
        }
        (error, until) = (nil, .distantPast)
        if state != before { onChange?(state) }
        return true
    }

    /// The answer to a question with this key. If the owner has given another one since, it says nothing about that.
    @MainActor private func note(_ new: ChatErrorCode?, about used: String) {
        guard key == used else { return }
        // Most likely it is the same in an hour. But a new month begins sometime, and a refusal can come from something on the way.
        until = new == .web_key || new == .web_used ? Date().addingTimeInterval(ChatSearcher.restSeconds) : .distantPast
        guard error != new else { return }
        error = new
        onChange?(state)
    }

    func withoutKey(_ text: String) -> String { key.map { ChatClient.without($0, in: text) } ?? text }

    // MARK: - Searching

    /// No failure has a detail. What the service writes can hold the key, and the owner needs only the code.
    func search(_ words: String, site: ChatSite?) async -> Result<[ChatFound], ChatError> {
        if let error = await resting() { return .failure(ChatError(error)) }
        // As in `ChatClient.search`: the caller has done this, and here is the last place before the words leave this Mac.
        guard !words.isEmpty, words == ChatText.words(words), let key, !Task.isCancelled, let request = request(words, site, key) else { return .failure(ChatError(.web_none)) }
        // `local`: never through a proxy, which would learn that this Mac searches there, and with a certificate of its own also the words and the key.
        let answer = await CodeWeb.ask(request, seconds: ChatSearcher.seconds, local: true, limit: ChatSearcher.answerBytes)
        guard !Task.isCancelled else { return .failure(ChatError(.web_none)) }
        switch answer {
        case .failure(let miss): return .failure(ChatError(miss == .silent ? .web_none : .offline))
        case .success(let answer):
            switch answer.status {
            case 200:
                guard let found = (try? JSONSerialization.jsonObject(with: answer.body)) as? [String: Any], let list = list(found) else { return .failure(ChatError(.web_none)) }
                await note(nil, about: key)
                return .success(ChatClient.list(list.compactMap { $0 as? [String: Any] }, lines: service == .tavily ? "content" : "description",
                                                size: site?.isShut == true ? ChatLimit.passage : ChatLimit.snippet, most: ChatLimit.asked) { ChatClient.without(key, in: $0) })
            case 401, 403: return await refused(.web_key, key)
            case 402, 432, 433: return await refused(.web_used, key)     // the plan of the owner, and what they allowed beyond it
            case 429: return .failure(ChatError(.web_busy))
            default: return .failure(ChatError(.web_none))               // also a redirect: nobody follows it with the key
            }
        }
    }

    private func list(_ answer: [String: Any]) -> [Any]? {
        if service == .tavily { return answer["results"] as? [Any] }
        guard CodeField.bool(answer["success"] ?? false) == true, let data = answer["data"] as? [String: Any] else { return nil }
        return (data["web"] ?? [Any]()) as? [Any]                       // no "web" at all: it found nothing
    }

    @MainActor private func resting() -> ChatErrorCode? { rests ? error : nil }

    private func refused(_ code: ChatErrorCode, _ key: String) async -> Result<[ChatFound], ChatError> {
        await note(code, about: key)
        return .failure(ChatError(code))
    }

    private func request(_ words: String, _ site: ChatSite?, _ key: String) -> URLRequest? {
        var body: [String: Any]
        if service == .tavily {
            body = ["query": words, "search_depth": "basic", "max_results": ChatLimit.asked, "topic": "general", "include_published_date": true,
                    "include_answer": false, "include_raw_content": false, "include_images": false, "auto_parameters": false, "safe_search": true]
            // `prefer`: the service looks at these sites as well as at the rest of the web. Without it nothing else would be found.
            if let site { body["include_domains"] = [site.rawValue] } else { (body["include_domains"], body["include_domains_mode"]) = (ChatSites.known, "prefer") }
        } else {
            // Ten results cost the owner the same as one, eleven twice as much. It knows no "prefer", so the known sites come first only in the list.
            body = ["query": words, "limit": ChatLimit.found, "sources": ["web"], "safe": true]
            if let site { body["includeDomains"] = [site.rawValue] }
        }
        guard let data = try? JSONSerialization.data(withJSONObject: body, options: .sortedKeys) else { return nil }
        var request = URLRequest(url: place.url)
        request.httpMethod = "POST"
        request.httpBody = data
        request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        // Without these two macOS tells its version and the languages of the owner.
        request.setValue("Capiz", forHTTPHeaderField: "User-Agent")
        request.setValue("en", forHTTPHeaderField: "Accept-Language")
        return request
    }
}
