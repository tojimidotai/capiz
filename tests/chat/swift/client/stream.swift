import Foundation

// `ChatStream` alone: bytes in, pieces out.

private func delta(_ delta: String, _ more: String = "") -> String { "data: {\"choices\":[{\"index\":0,\"delta\":\(delta)\(more)}]}\n\n" }
private func read(_ text: String) -> (pieces: [ChatPiece], error: ChatError?, stream: ChatStream) { read(Data(text.utf8)) }
private func read(_ data: Data) -> (pieces: [ChatPiece], error: ChatError?, stream: ChatStream) {
    var stream = ChatStream(), pieces: [ChatPiece] = []
    do { for byte in data { pieces += try stream.take(byte) } } catch { return (pieces, error as? ChatError, stream) }
    return (pieces, nil, stream)
}

func testStream() {
    let whole = read(delta(#"{"role":"assistant","content":""}"#, #","finish_reason":null"#) + delta(#"{"reasoning_content":"Hm"}"#) + delta(#"{"content":""}"#) + delta(#"{"content":"4"}"#)
        + delta("{}", #","finish_reason":"stop""#) + "data: {\"choices\":[],\"usage\":{\"prompt_tokens\":7,\"completion_tokens\":2}}\n\ndata: [DONE]\n\n" + delta(#"{"content":"more"}"#))
    same(whole.pieces, [.thinking("Hm"), .text("4"), .end("stop"), .usage(prompt: 7, answer: 2)], "keep-alives are no pieces, nothing counts after [DONE]")
    check(whole.stream.isOver && whole.stream.hasEnded, "it is over")

    same(read(delta(#"{"reasoning_content":"a","content":"b"}"#, #","finish_reason":"stop""#)).pieces, [.thinking("a"), .text("b"), .end("stop")], "everything in one line")
    same(read(delta("{}", #","finish_reason":"stop""#) + delta(#"{"content":"x"}"#, #","finish_reason":"length""#)).pieces, [.end("stop")], "one end, and nothing after it")
    same(read("data:{\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\r\n\r\n: comment\n\nevent: x\nid: 4\nretry: 5\n\n").pieces, [.text("a")], "other forms of lines")
    same(read(delta(#"{"content":"a"}"#).replacingOccurrences(of: "\n\n", with: "")).pieces, [], "half a line counts nothing")
    for rubbish in ["data:", "data: ", "data: null", "data: 5", "data: \"x\"", "data: {", "data: {\"choices\":[]}", "data: {\"choices\":[5]}", "data: {\"choices\":[{\"delta\":{\"tool_calls\":{}}}]}", "data: {\"error\":null}",
                    "data: {\"prompt_progress\":{\"total\":\"5\"}}", "data: {\"usage\":null}", "data: {\"usage\":{\"prompt_tokens\":true,\"completion_tokens\":1}}"] {
        let got = read(rubbish + "\n\n" + delta(#"{"content":"a"}"#))
        check(got.pieces == [.text("a")] && got.error == nil, "skipped: \(rubbish)")
    }
    same(read(Data("data: {\"choices\":[{\"delta\":{\"content\":\"".utf8) + [0xC3] + Data("\"}}]}\n".utf8) + Data(delta(#"{"content":"a"}"#).utf8)).pieces, [.text("a")], "a line with half a letter in it")

    func progress(_ total: Int, _ cache: Int, _ done: Int) -> String { "data: {\"choices\":[],\"prompt_progress\":{\"total\":\(total),\"cache\":\(cache),\"processed\":\(done)}}\n" }
    same(read(progress(100, 40, 40) + progress(100, 40, 70) + progress(100, 40, 100)).pieces, [.reading(done: 0, total: 60), .reading(done: 30, total: 60), .reading(done: 60, total: 60)], "reading, without the cache")
    same(read(progress(5, 5, 5) + progress(0, 0, 0) + progress(-1, 7, 9) + progress(10, 20, 30) + progress(10, 0, 30)).pieces,
         [.reading(done: 0, total: 0), .reading(done: 0, total: 0), .reading(done: 0, total: 0), .reading(done: 0, total: 0), .reading(done: 10, total: 10)], "numbers that make no sense")
    same(read(delta(#"{"content":"a"}"#) + progress(10, 0, 5)).pieces, [.text("a")], "no reading once it writes")

    let call = #"{"tool_calls":[{"index":0,"id":"call_2","function":{"name":"web_search","arguments":"{}"}}]}"#, bare = #"{"tool_calls":[{"function":{"name":"x"}},{"id":"call_2"},7]}"#
    same(read(delta(call) + delta(bare) + delta("{}", #","finish_reason":"tool_calls""#)).pieces,
         [.calls([ChatCall(id: "call_2", name: "web_search", arguments: "{}"), ChatCall(id: "call_3", name: "x", arguments: ""), ChatCall(id: "call_4", name: "", arguments: "")]), .end("tool_calls")], "each call has its own id")
    for end in ["length", "stop", "cancelled"] { same(read(delta(call) + delta("{}", ",\"finish_reason\":\"\(end)\"")).pieces, [.end(end)], "no calls with \(end)") }
    let late = read(delta(call) + delta("{}", #","finish_reason":"tool_calls""#) + "data: {\"error\":{\"message\":\"late\"}}\n")
    same(late.error?.code, .model_error, "an error after the end is still an error")

    for (words, code) in [("Context_Length_Exceeded", ChatErrorCode.too_long), ("Prompt is TOO long: 5", .too_long), ("x prompt exceeds y", .too_long), ("{'message': 'could not PROCESS image'", .bad_picture),
                          ("frontend_overloaded", .busy), ("engine failed", .model_error), ("", .model_error)] { same(ChatStream.code(words), code, words) }
    same(read("data: {\"error\":\"plain\"}\n").error, ChatError(.model_error, detail: "plain"), "an error that is only a text")
    same(read("data: {\"error\":{\"message\":\"m\",\"code\":\"context_length_exceeded\"}}\n").error, ChatError(.too_long, detail: "m (context_length_exceeded)"), "the code counts too")

    // Other engines: the second name of the thinking, never both, and how they write an error
    for (words, gives) in [(#"{"reasoning":"a"}"#, [ChatPiece.thinking("a")]), (#"{"reasoning_content":"a","reasoning":"a"}"#, [.thinking("a")]), (#"{"reasoning_content":null,"reasoning":"a","content":null}"#, [.thinking("a")]),
                           (#"{"reasoning_content":"","reasoning":"a","content":""}"#, [.thinking("a")]), (#"{"reasoning":"a","content":"b"}"#, [.thinking("a"), .text("b")]), (#"{"reasoning":{"text":"a"},"content":"b"}"#, [.text("b")]), (#"{"reasoning":""}"#, [])] {
        same(read(delta(words)).pieces, gives, "thinking: \(words)")
    }
    for words in ["request (41000 tokens) exceeds the available context size (32768 tokens), try increasing it", "x (exceed_context_size_error)", "The number of tokens to keep from the initial prompt is greater than the context length (n_keep: 8485 >= n_ctx: 8192)",
                  "n_keep: 9 >= n_ctx: 8", "the prompt is longer than the context length currently available to the model", "input length (9000 tokens) exceeds the model's maximum context length (8192 tokens)",
                  "Input length (41000) exceeds model's maximum context length (32768).", "Request needs 9000 context tokens (8000 + 1000) but MAX_KV_SIZE is 4096."] { same(ChatStream.code(words), .too_long, words) }
    for words in ["The context length was changed.", "model 'x' not found", "Invalid API Key", "Loading model"] { same(ChatStream.code(words), .model_error, "not too long: \(words)") }
    func said(_ body: String) -> String? { ChatStream.words((try? JSONSerialization.jsonObject(with: Data(body.utf8))) as? [String: Any]) }
    for (body, words) in [(#"{"error":{"code":400,"message":"too much","type":"exceed_context_size_error"}}"#, "too much (exceed_context_size_error)"), (#"{"error":{"message":"m","type":"server_error","param":null,"code":null}}"#, "m"),
                          (#"{"error":{"code":500,"message":"m"}}"#, "m"), (#"{"error":"text"}"#, "text"), (#"{"detail":"API key required"}"#, "API key required"), (#"{"detail":[{"msg":"x"}]}"#, nil), (#"{"choices":[],"detail":"x"}"#, nil), ("[]", nil), ("Not found", nil)] {
        same(said(body), words, "the words of \(body)")
    }
    same(read(#"data: {"error":{"code":400,"message":"no room","type":"exceed_context_size_error"}}"# + "\n").error, ChatError(.too_long, detail: "no room (exceed_context_size_error)"), "llama.cpp says it in `type`")
    same(read(#"data: {"detail":"MAX_KV_SIZE is 4096"}"# + "\n").error?.code, .too_long, "an error of the Python servers inside an answer")
    same(read(#"data: {"choices":[{"delta":{"content":"a"}}],"detail":"x"}"# + "\n").pieces, [.text("a")], "the same word beside an answer is no error")

    // Limits
    let big = String(repeating: "a", count: 1 << 20), line = Data(delta("{\"content\":\"\(big)\"}").utf8)
    var stream = ChatStream(), size = 0, end: [ChatPiece] = []
    for _ in 0..<9 { for byte in line { for piece in (try? stream.take(byte)) ?? [] { if case .text(let more) = piece { size += more.utf8.count } else { end.append(piece) } } } }
    check(size <= ChatLimit.answerBytes && size > ChatLimit.answerBytes - (2 << 20), "a long answer stops at the limit: \(size)")
    check(end == [.end("length")] && stream.isOver, "and ends as with the limit of the model")
    let endless = read(Data("data: {".utf8) + Data(repeating: 97, count: ChatLimit.answerBytes + 10))
    check(endless.error?.code == .model_error && endless.stream.isOver && endless.pieces.isEmpty, "a line without end")
}
