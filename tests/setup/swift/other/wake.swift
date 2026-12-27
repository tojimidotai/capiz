import Foundation

private func short(_ found: CodeOmlx?) -> [String]? { found?.models.map { "\($0.id) \($0.loaded ? "loaded" : "rests") \($0.context)" } }

/// What a stand-in has in its memory, and what a question to it takes there.
private final class Memory {
    let file = newFolder("about").appendingPathComponent("about.json")
    func say(_ about: [String: Any]) { try! JSONSerialization.data(withJSONObject: about).write(to: file) }
}

/// Before a question is planned, or omp starts: how much does the model really read at once? One that rests is woken with one word, and Ollama can have a model in its
/// memory with the size that another program set.
@MainActor func testWakes() async {
    let memory = Memory(), llama = "llama3.2:3b", eyes = "gemma4:12b"
    memory.say(["loads": [llama: 32_768, eyes: 8_192]])
    let ollama = Away.plays("ollama", about: memory.file), other = engine(ollama.port), choice = Choice()
    let client = OmlxClient(store: CodeStore(data: newFolder("wakes")), places: .init(app: { nil }, installed: { false }, standardPort: 9))
    @Sendable @MainActor func measure(_ model: String) async -> [String]? {
        switch await client.measure(model) { case .success(let found): return short(found); case .failure(let error): return [error.code.rawValue, error.detail ?? "-"] }
    }
    same(await measure(llama), nil, "with oMLX there is nothing to find out")
    _ = other.take(await other.search(port: ollama.port)[0], context: nil, none)
    choice.other = other
    client.own = choice
    same(await measure(llama), ["omlx_off", "-"], "never before the first look: nobody knows its models yet"); same(ollama.questions.count, 0, "nothing was asked")
    var found = await client.find(port: nil)
    same(short(found), ["llama3.2:3b rests 4096", "gemma4:12b rests 4096", "tiny:1b rests 2048"], "it rests")
    same(await measure(llama), ["llama3.2:3b loaded 32768", "gemma4:12b rests 4096", "tiny:1b rests 2048"], "one word, and it says how much it reads")
    same(client.state.models.first?.context, 32_768, "everybody hears it")
    let first = ollama.questions.first ?? [:]
    check(ollama.questions.count == 1 && first["model"] as? String == llama && first["most"] as? Int == 1 && first["stream"] as? Bool == false && first["key"] as? String == "none", "the question: \(first)")
    same(await measure(llama), nil, "now it is known"); _ = await client.find(port: nil); same(await measure(llama), nil, "after another look too"); same(ollama.questions.count, 1, "nothing more is asked")

    // It lets go of the model after a pause.
    memory.say(["loads": [llama: 32_768], "running": [:] as [String: Int]])
    same(short(await client.find(port: nil))?.first, "llama3.2:3b rests 4096", "after a pause"); same(await measure(llama)?.first, "llama3.2:3b loaded 32768", "it is woken again")
    // Another program took it into the memory with a size of its own. The next question would change that, so the number is not to be believed.
    memory.say(["loads": [llama: 8_192], "running": [llama: 65_536]])
    found = await client.find(port: nil)
    same(short(found)?.first, "llama3.2:3b loaded 65536", "the size of somebody else"); same(await measure(llama)?.first, "llama3.2:3b loaded 8192", "and the one that a question of Capiz gets")
    same(await measure(llama), nil, "that one counts")
    // Two at the same time are one question.
    memory.say(["loads": [llama: 16_384], "slow": 0.5]); _ = await client.find(port: nil)
    let count = ollama.questions.count
    async let one = measure(llama), two = measure(llama)
    let both = await (one, two)
    check(both.0?.first == "llama3.2:3b loaded 16384" && both.1?.first == "llama3.2:3b loaded 16384", "two at once: \(both)"); same(ollama.questions.count, count + 1, "one question for both")
    // Never a name that is not in its list: Ollama would run one of these on somebody's server, or load it from there.
    let last = ollama.questions.count
    for name in ["glm-5.2:cloud", "my-helper:latest", "half:latest", "nobody"] { same(await measure(name), ["no_model", "-"], "not \(name)") }
    same(ollama.questions.count, last, "nothing was asked for those")
    ollama.stop()
    for _ in 0..<100 where await other.stillThere() != nil { await pause(0.05) }
    same(await other.stillThere(), nil, "nothing is sent any more")
    same(await measure(llama)?.first, "omlx_off", "it is gone")

    // The other kinds. LM Studio and llama.cpp say the size of what runs, and it stays. The rest never says it.
    memory.say(["loads": ["google/gemma-4-e4b": 20_000], "running": ["qwen/qwen3.6-27b": 32_768]])
    let studio = Away.plays("lmstudio", about: memory.file), bare = Away.plays("bare")
    let s = engine(studio.port); _ = s.take(await s.search(port: studio.port)[0], context: nil, none); choice.other = s; _ = await client.find(port: nil)
    same(await measure("qwen/qwen3.6-27b"), nil, "LM Studio: loaded, so nothing is asked"); same(studio.questions.count, 0, "really")
    same(await measure("google/gemma-4-e4b"), ["qwen/qwen3.6-27b loaded 32768", "google/gemma-4-e4b loaded 20000"], "and one that rests is woken")
    let b = engine(bare.port); _ = b.take(await b.search(port: bare.port)[0], context: 40_000, none); choice.other = b; _ = await client.find(port: nil)
    same(await measure("other"), nil, "what the owner typed counts"); same(bare.questions.count, 0, "a program that never says it is not asked for nothing")
    for one in [studio, bare] { one.stop() }
}

/// It does not wake up: the words of the engine say why.
@MainActor func testDoesNotWake() async {
    let memory = Memory(), ollama = Away.plays("ollama", about: memory.file), other = engine(ollama.port), llama = "llama3.2:3b"
    _ = other.take(await other.search(port: ollama.port)[0], context: nil, none)
    _ = await other.look()
    func wake() async -> [String] { switch await other.wake(llama) { case .success(let isNew): return ["\(isNew)"]; case .failure(let error): return [error.code.rawValue, error.detail ?? "-"] } }
    for (status, code) in [(401, "needs_key"), (429, "busy"), (503, "busy"), (507, "no_memory"), (404, "model_error"), (500, "model_error")] {
        memory.say(["refuses": [status, "model requires more system memory"]])
        same(await wake(), [code, "model requires more system memory"], "\(status)")
    }
    // One that is told to keep nothing in its memory: asked for a word it says yes, and still it rests.
    memory.say([:]); same(await wake(), ["true"], "asked"); let found = await other.look()
    same(found.models.first.map { [$0.loaded, $0.context == 4_096] }, [false, true], "and still nobody knows how much it reads")
    // The owner goes back to oMLX while it is being loaded.
    memory.say(["loads": [llama: 32_768], "slow": 0.6])
    let late = Task { @MainActor in await wake() }
    await pause(0.2); other.rest(nil)
    same(await late.value, ["omlx_off", "-"], "another one was chosen meanwhile")
    ollama.stop()
}
