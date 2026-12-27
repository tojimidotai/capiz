import Foundation

// Another engine instead of oMLX: who gets a question, that a key never goes along, and what comes back from LM Studio, Ollama, llama.cpp and the Python servers. Their
// answers here are put together from their documentation and source code. None of the real programs was asked.

private let stored = "canary-key-0000", llama = "llama3.2:3b"
private func body(_ model: String = llama) -> Data { try! JSONSerialization.data(withJSONObject: ["messages": [], "model": model, "stream": true] as [String: Any], options: [.sortedKeys]) }

/// The engine that the owner chose, as `SetupOther` shows it.
private final class Engine: OmlxOther {
    var who = CodeOther(name: "Ollama", kind: .ollama), port: Int, isThere = true, found: CodeOmlx
    /// Another port than the one that was looked at.
    var moved: Int?
    init(_ port: Int) { self.port = port; found = CodeOmlx(state: .ready, port: port, models: [FakeOmlx.model(llama, loaded: false, context: 4_096), FakeOmlx.model("a \"b\"/c:d", loaded: true)]) }
    func look() async -> CodeOmlx { await MainActor.run { var now = found; now.other = who; return now } }
    @MainActor func stillThere(at port: Int, seconds: Double) async -> CodeErrorCode? { isThere && (moved ?? self.port) == port ? nil : .omlx_other }
}

/// As `OmlxClient`, but it would give every key to everybody: only the door of Chat keeps them here.
private final class Finder: OmlxFinding {
    var state = CodeOmlx(state: .unknown), engine: Engine?, app = FakeOmlx.ready
    let mayHaveKey = true
    func ownKey(at port: Int, seconds: Double) async -> Result<String, CodeError> { .success(stored) }
    var other: OmlxOther? { engine }
    var onChange: ((CodeOmlx) -> Void)?
    /// What happens between the look and the question.
    var afterLook: () -> Void = {}
    @MainActor func find(port: Int?) async -> CodeOmlx {
        let found = await engine?.look() ?? app
        state = found
        afterLook()
        return found
    }
    func load(_ model: String) async -> CodeOmlx { state }
}

/// What the server says next. Set by the test before it asks.
private final class Reply: @unchecked Sendable {
    private let lock = NSLock()
    private var data = Data()
    var next: Data { get { lock.withLock { data } } set { lock.withLock { data = newValue } } }
    func stream(_ text: String) { next = RawServer.stream + Data(text.utf8) }
    func status(_ status: Int, _ body: String, _ head: String = "") { next = Data("HTTP/1.1 \(status) -\r\n\(head)Content-Length: \(body.utf8.count)\r\nConnection: close\r\n\r\n\(body)".utf8) }
}

/// The door and the client in front of a server of this test. The worst case for a key: one is stored, and the server is even below what counts as the oMLX app.
@MainActor private final class Set_ {
    let server: RawServer, reply = Reply(), finder = Finder(), store: CodeStore, link: ChatOmlxLink, client: ChatClient
    var engine: Engine { finder.engine! }
    init(key: String? = stored) {
        let reply = reply, data = Kit.work.appendingPathComponent("data-other-\(UUID().uuidString)")
        server = RawServer { _, send in _ = send(reply.next) }
        try! FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        let store = CodeStore(data: data)
        if let key { check(store.setKey(key), "the key of oMLX is stored") }
        self.store = store
        link = ChatOmlxLink(omlx: finder, store: store, saveKey: { store.setKey($0) }, places: .init(app: { getpid() }, installed: { true }, standardPort: server.port))
        client = ChatClient(omlx: link, silence: 10)
        finder.engine = Engine(server.port)
        reply.stream(Said.ollama)
    }
    func read(_ data: Data = body()) async -> (pieces: [ChatPiece], error: ChatError?) {
        var pieces: [ChatPiece] = []
        do { for try await piece in client.answer(data) { pieces.append(piece) } } catch { return (pieces, error as? ChatError) }
        return (pieces, nil)
    }
}

/// How they write the same answer.
private enum Said {
    static func line(_ choice: String, _ more: String = "") -> String { "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\",\"created\":1,\"model\":\"m\",\"choices\":[\(choice)]\(more)}\n\n" }
    static func delta(_ delta: String, _ finish: String = "null") -> String { line("{\"index\":0,\"delta\":\(delta),\"finish_reason\":\(finish)}") }
    static let usage = line("", #","usage":{"prompt_tokens":812,"completion_tokens":40,"total_tokens":852}"#), done = "data: [DONE]\n\n"
    static let ollama = delta(#"{"role":"assistant","content":"","reasoning":"The user"}"#) + delta(#"{"role":"assistant","content":"","reasoning":" asks."}"#) + delta(#"{"role":"assistant","content":"Hello."}"#)
        + delta(#"{"role":"assistant","content":""}"#, #""stop""#) + usage + done
    static let lmstudio = delta(#"{"role":"assistant","reasoning_content":"The user"}"#) + delta(#"{"reasoning_content":" asks."}"#) + delta(#"{"content":"Hello."}"#) + delta("{}", #""stop""#) + usage + done
    static let llamacpp = delta(#"{"role":"assistant","content":null}"#) + delta(#"{"reasoning_content":"The user"}"#) + delta(#"{"reasoning_content":" asks."}"#) + delta(#"{"content":"Hello."}"#) + delta("{}", #""stop""#)
        + line("", #","usage":{"completion_tokens":40,"prompt_tokens":812,"total_tokens":852,"prompt_tokens_details":{"cached_tokens":0}},"timings":{"cache_n":0,"prompt_n":812,"predicted_per_second":51.2}"#) + done
    static let mlxlm = ": keepalive 0/812\n\n: keepalive 812/812\n\n" + delta(#"{"role":"assistant","reasoning":"The user"}"#) + delta(#"{"role":"assistant","reasoning":" asks."}"#) + delta(#"{"role":"assistant","content":"Hello."}"#)
        + delta(#"{"role":"assistant","content":""}"#, #""stop""#) + usage + done
    static let mlxvlm = delta(#"{"role":"assistant","content":null,"reasoning_content":"The user","reasoning":"The user"}"#) + delta(#"{"content":null,"reasoning_content":" asks.","reasoning":" asks."}"#) + delta(#"{"content":"Hello."}"#)
        + delta("{}", #""stop""#) + usage + done
}

@MainActor func testOther() async {
    await streams()
    await noKey()
    await lastMoment()
    await models()
    await errors()
    await hostile()
}

@MainActor private func streams() async {
    let set = Set_(), whole: [ChatPiece] = [.thinking("The user"), .thinking(" asks."), .text("Hello."), .end("stop"), .usage(prompt: 812, answer: 40)]
    for (name, stream) in [("Ollama", Said.ollama), ("LM Studio", Said.lmstudio), ("llama.cpp", Said.llamacpp), ("mlx_lm", Said.mlxlm), ("mlx-vlm", Said.mlxvlm)] {
        set.reply.stream(stream)
        let got = await set.read()
        same(got.pieces, whole, "an answer of \(name)"); same(got.error, nil, "\(name): without an error")
    }
    // It broke off in the middle, and an error inside the answer
    set.reply.stream(Said.delta(#"{"content":"Hel"}"#))
    var got = await set.read(); check(got.pieces == [.text("Hel")] && got.error == nil, "cut off: no end and no error")
    set.reply.stream(Said.delta(#"{"content":"Hel"}"#) + #"data: {"error":{"code":500,"message":"the engine died","type":"server_error"}}"# + "\n\n")
    got = await set.read(); same(got.pieces, [.text("Hel")], "what came stays"); same(got.error, ChatError(.model_error, detail: "the engine died (server_error)"), "with the words of the engine")
}

/// K3: whatever is stored and whoever the server is, there is no key in a question to another engine.
@MainActor private func noKey() async {
    for key in [stored, nil] {
        let set = Set_(key: key)
        same(set.link.other?.name, "Ollama", "the door says who answers"); same(set.link.hasKey, key != nil, "a key for oMLX")
        for _ in 0..<2 { same(await set.read().error, nil, "an answer") }
        guard case .success(let request) = await set.link.signed(.chat, body()) else { check(false, "the door is closed"); continue }
        same(request.allHTTPHeaderFields, ["Content-Type": "application/json"], "nothing else is said"); same(request.url?.absoluteString, "http://127.0.0.1:\(set.server.port)/v1/chat/completions", "only this Mac")
        same(set.server.bodies, [body(), body()].map { String(decoding: $0, as: UTF8.self) }, "the body arrives as it was made")
        check(set.server.requests.count == 2 && set.server.requests.allSatisfy { $0.hasPrefix("post /v1/chat/completions ") && !$0.contains("authorization") && !$0.contains("canary") && !$0.contains("\norigin:") && !$0.contains("cookie") },
              "no key and no trace of one: \(set.server.requests)")
        // The net under the page: only oMLX searches
        if case .failure(let error) = await set.client.search("tide table") { same(error, ChatError(.web_none), "no search") } else { check(false, "another engine was asked to search") }
        same(set.server.requests.count, 2, "the words did not go out")
    }
    // The same server, but now it is taken for the oMLX app: this one would get the key. So the test above can fail.
    let set = Set_(); set.finder.engine = nil; set.finder.app = CodeOmlx(state: .ready, port: set.server.port, models: [FakeOmlx.model(llama)])
    _ = await set.read()
    check(set.server.requests.first?.contains("authorization: bearer canary") == true, "oMLX still gets its key")
}

/// S10: the program is looked at right before the question. Whoever took its place sees no byte, and neither does the one that the owner has just left.
@MainActor private func lastMoment() async {
    let set = Set_()
    func nothing(_ code: ChatErrorCode, _ what: String) async {
        let got = await set.read()
        same(got.error, ChatError(code), what); check(got.pieces.isEmpty && set.server.requests.isEmpty, "\(what): it sees nothing")
        set.finder.afterLook = {}; set.finder.engine = set.finder.engine ?? Engine(set.server.port); set.engine.isThere = true; set.engine.moved = nil
    }
    set.finder.afterLook = { set.engine.isThere = false }; await nothing(.omlx_other, "another program came after the look")
    set.finder.afterLook = { set.engine.moved = set.server.port + 1 }; await nothing(.omlx_other, "it is at another port now")
    set.finder.afterLook = { set.finder.engine = nil }; await nothing(.omlx_off, "the owner went back to oMLX: no question and no key to the old one")
    set.finder.afterLook = { set.engine.who = CodeOther(name: "LM Studio", kind: .lmstudio) }; await nothing(.omlx_off, "the owner took a third one")
    let engine = set.engine
    set.finder.app = CodeOmlx(state: .ready, port: set.server.port, models: [FakeOmlx.model(llama)])
    set.finder.engine = nil; set.finder.afterLook = { set.finder.engine = engine }; await nothing(.omlx_off, "the owner has just left oMLX")
    same(await set.read().error, nil, "and then it works")
}

/// Only a model from its own list is ever named: some engines load an unknown name from the internet.
@MainActor private func models() async {
    let set = Set_()
    for name in ["mlx-community/Qwen3-8B-4bit", FakeOmlx.qwen, "", "llama3.2", "LLAMA3.2:3b", "llama3.2:3b "] { same(await set.read(body(name)).error, ChatError(.no_model), "a model that is not there: \(name)") }
    same(set.server.requests.count, 0, "nothing was sent")
    same(await set.read().error, nil, "one that is not loaded: the engine does that by itself"); same(await set.read(body("a \"b\"/c:d")).error, nil, "any letters in a name")
    // What is wrong with it, before anything is sent
    let asked = set.server.requests.count
    for (state, error, code) in [(CodeOmlx.State.off, CodeErrorCode.omlx_off, ChatErrorCode.omlx_off), (.missing, .omlx_other, .omlx_other), (.needsKey, .needs_key, .needs_key), (.loading, .busy, .loading)] {
        set.engine.found = CodeOmlx(state: state, port: set.server.port, error: error)
        same(await set.read().error, ChatError(code), "it is \(state)")
    }
    same(set.server.requests.count, asked, "nothing was sent then either")
}

@MainActor private func errors() async {
    let set = Set_()
    let cases: [(Int, String, ChatErrorCode, String)] = [
        // A key of its own, also if one for oMLX is stored. 403 is about who asks.
        (401, #"{"error":{"message":"An LM Studio API token is required","type":"invalid_request_error","param":null,"code":"invalid_api_key"}}"#, .needs_key, "An LM Studio API token is required (invalid_api_key)"),
        (401, "Invalid or missing authorization token", .needs_key, "Invalid or missing authorization token"), (401, #"{"detail":"API key required"}"#, .needs_key, "API key required"), (401, #"{"error":"Unauthorized"}"#, .needs_key, "Unauthorized"),
        (403, "Invalid host header", .model_error, "Invalid host header"),
        // More than it reads at once
        (400, #"{"error":{"code":400,"message":"request (41000 tokens) exceeds the available context size (32768 tokens), try increasing it","type":"exceed_context_size_error","n_prompt_tokens":41000,"n_ctx":32768}}"#, .too_long, "request (41000 tokens)"),
        (400, #"{"error":"The number of tokens to keep from the initial prompt is greater than the context length (n_keep: 8485 >= n_ctx: 8192)."}"#, .too_long, "n_keep"),
        (400, #"{"error":{"message":"the prompt is longer than the context length currently available to the model","type":"invalid_request_error","param":null,"code":null}}"#, .too_long, "the prompt is longer"),
        (400, #"{"detail":"Request needs 9000 context tokens (8000 prompt) but MAX_KV_SIZE is 4096."}"#, .too_long, "Request needs 9000"),
        (400, #"{"error":{"message":"Input length (41000) exceeds model's maximum context length (32768).","type":"BadRequestError","param":null,"code":400}}"#, .too_long, "Input length"),
        // The rest
        (404, #"{"error":{"message":"model 'x' not found","type":"not_found_error","param":null,"code":null}}"#, .no_model, "model 'x' not found"), (404, "Model not found", .no_model, "Model not found"),
        (404, #"{"error":"[metal::malloc] Attempting to allocate 40 GB"}"#, .model_error, "[metal::malloc] Attempting to allocate 40 GB"), (404, "", .no_model, ""),
        (503, #"{"error":{"message":"server busy, please try again. maximum pending requests exceeded","type":"api_error","param":null,"code":null}}"#, .busy, "server busy"),
        (503, #"{"error":{"code":503,"message":"Loading model","type":"unavailable_error"}}"#, .busy, "Loading model"), (429, #"{"error":"slow down"}"#, .busy, "slow down"),
        (500, #"{"error":{"message":"model requires more system memory (12.1 GiB) than is available (8.0 GiB)","type":"api_error","param":null,"code":null}}"#, .model_error, "more system memory"),
        (400, #"{"detail":[{"loc":["body","x"],"msg":"extra fields not permitted"}]}"#, .model_error, "extra fields not permitted"), (500, "", .model_error, "")]
    for key in [stored, nil] {
        let set = Set_(key: key)
        for (status, body, code, words) in cases {
            set.reply.status(status, body)
            let got = await set.read()
            same(got.error?.code, code, "\(status) \(body.prefix(60))"); check(words.isEmpty ? got.error?.detail == nil : got.error?.detail?.contains(words) == true, "\(status), its words: \(got.error?.detail ?? "none")")
        }
    }
    // K8: the key of oMLX can stand in a question, and the engine can repeat it
    set.reply.status(400, #"{"error":"can't read: \#(stored)"}"#)
    same(await set.read().error, ChatError(.model_error, detail: "can't read: [key]"), "no key in the details")
    set.server.stop()
    same(await set.read().error, ChatError(.omlx_off), "it was closed after the look")
}

/// 4.4: what a bad engine can do with its answers.
@MainActor private func hostile() async {
    let set = Set_(), elsewhere = RawServer { _, _ in }
    for status in [301, 302, 303, 307, 308] {
        set.reply.status(status, "", "Location: http://127.0.0.1:\(elsewhere.port)/v1/chat/completions\r\n")
        same(await set.read().error?.code, .model_error, "\(status) is not followed")
    }
    same(elsewhere.requests, [], "the chat went nowhere else")
    let numbers = [(-5, -7, ChatPiece.usage(prompt: 0, answer: 0)), (9_007_199_254_740_991, 9_007_199_254_740_991, .usage(prompt: 9_007_199_254_740_991, answer: 9_007_199_254_740_991))]
    for (prompt, answer, gives) in numbers {
        set.reply.stream(Said.delta(#"{"content":"a"}"#, #""stop""#) + Said.line("", ",\"usage\":{\"prompt_tokens\":\(prompt),\"completion_tokens\":\(answer)}") + Said.done)
        same(await set.read().pieces.last, gives, "numbers that make no sense")
    }
    set.reply.stream(Said.delta(#"{"content":"a"}"#, #""stop""#) + Said.line("", #","usage":{"prompt_tokens":1e300,"completion_tokens":1}"#) + Said.done)
    same(await set.read().pieces, [.text("a"), .end("stop")], "a number beyond everything")
    // No word of an answer: a whole page, or one JSON as if nobody had asked for a stream
    for body in ["<html><body>Welcome</body></html>", #"{"choices":[{"message":{"content":"Hello."}}]}"#] {
        set.reply.status(200, body)
        let got = await set.read(); check(got.pieces.isEmpty && got.error == nil, "no stream: \(got)")
    }
    set.reply.next = RawServer.stream + Data("data: {".utf8) + Data(repeating: 97, count: ChatLimit.answerBytes + 100)
    same(await set.read().error?.code, .model_error, "a line without end")
}
