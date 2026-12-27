import Foundation

private func isReady(_ found: CodeOmlx, _ what: String, line: Int = #line) { check(found.state == .ready && found.error == nil, "\(what): \(found.state), \(found.error?.rawValue ?? "")", line: line) }
private func says(_ found: CodeOmlx, _ state: CodeOmlx.State, _ error: CodeErrorCode, _ what: String, line: Int = #line) {
    check(found.state == state && found.error == error && found.models.isEmpty && found.other != nil && found.own == nil, "\(what): \(found.state), \(found.error?.rawValue ?? "no error"), \(found.models.count) models", line: line)
}
private func short(_ models: [CodeModel]) -> [String] { models.map { "\($0.id) \($0.loaded ? "loaded" : "rests") \($0.sees ? "sees" : "blind") \($0.context)" } }

/// What each kind says about its models, and what Capiz makes of it.
@MainActor func testKinds() async {
    let about = newFolder("about").appendingPathComponent("about.json")
    func runs(_ models: [String: Any]) { try! JSONSerialization.data(withJSONObject: ["running": models]).write(to: about) }

    // Ollama. What runs on somebody's servers is nowhere: not by its fields, not by its name.
    let ollama = Away.plays("ollama", about: about), a = engine(ollama.port)
    var found = await a.search(port: ollama.port)
    check(found.count == 1 && found[0].kind == .ollama && found[0].problem == nil && found[0].context == nil, "Ollama, and nobody knows what a model that rests will read: \(found)")
    same(found.first?.models, ["llama3.2:3b", "gemma4:12b", "tiny:1b"], "neither its cloud models nor one for searching")
    _ = a.take(found[0], context: 4_242, none)
    var state = await a.look()
    isReady(state, "Ollama")
    same(short(state.models), ["llama3.2:3b rests blind 4096", "gemma4:12b rests sees 4096", "tiny:1b rests blind 2048"], "a careful guess, never the most that a model could read")
    check(state.models.allSatisfy { $0.thinking == ["off"] && !$0.loading } && state.port == ollama.port && state.other == a.who && state.own == nil, "the rest of it")
    same(a.engine("llama3.2:3b")?.context, nil, "so the page is not told a number either, also not the one that was typed: that is for unknown programs"); same(a.engine("llama3.2:3b")?.problem, nil, "nor that it is too little")
    runs(["llama3.2:3b": 4096, "gemma4:12b": 65_536])
    state = await a.look()
    same(short(state.models), ["llama3.2:3b loaded blind 4096", "gemma4:12b loaded sees 65536", "tiny:1b rests blind 2048"], "what runs says how much it reads")
    check(a.engine("llama3.2:3b")?.problem == .too_small && a.engine("llama3.2:3b")?.context == 4096, "too little for Code")
    check(a.engine("gemma4:12b")?.problem == nil && a.engine("gemma4:12b")?.context == 65_536 && a.engine("")?.problem == nil, "and enough")
    same(await a.search(port: ollama.port).first?.context, 4096, "a search names the one that reads least")
    check(!ollama.asked.contains("/api/show"), "the list says it all")

    // An older one does not say in the list what a model can do.
    let old = Away.plays("old"), b = engine(old.port)
    found = await b.search(port: old.port)
    same(found.first?.models, ["llama3.2:3b", "gemma4:12b", "tiny:1b"], "asked for each one: the same, and still no model of somebody's servers")
    let asks = old.asked.filter { $0 == "/api/show" }.count
    _ = b.take(found[0], context: nil, none)
    state = await b.look()
    same(state.models.map(\.sees), [false, true, false], "which can see"); same(old.asked.filter { $0 == "/api/show" }.count, asks * 2, "taken anew it is asked anew")
    _ = await b.look()
    same(old.asked.filter { $0 == "/api/show" }.count, asks * 2, "and then no more")

    let mute = Away.plays("mute"), m = engine(mute.port)
    same(await m.search(port: mute.port).first?.models, [], "one that does not say where a model runs has none")
    mute.stop()

    // LM Studio.
    runs(["qwen/qwen3.6-27b": [32_768, 8_192]])
    let studio = Away.plays("lmstudio", about: about), c = engine(studio.port)
    found = await c.search(port: studio.port)
    check(found.first?.kind == .lmstudio && found.first?.problem == nil, "LM Studio, although it says 200 to everything: \(found)")
    _ = c.take(found[0], context: nil, none)
    state = await c.look()
    same(short(state.models), ["qwen/qwen3.6-27b loaded sees 8192", "google/gemma-4-e4b rests blind 4096"], "two copies: the one that reads less counts. None for searching")
    same(state.models.map(\.name), ["Qwen3.6 27B", "Gemma 4 E4B"], "its names for people")

    // llama.cpp, with one model and with several.
    let llama = Away.plays("llamacpp"), d = engine(llama.port)
    found = await d.search(port: llama.port)
    check(found.first?.kind == .llamacpp && found.first?.context == 32_768, "llama.cpp: \(found)")
    _ = d.take(found[0], context: nil, none)
    state = await d.look()
    same(short(state.models), ["/models of mine/gemma-4-12B-it-Q4_K_M.gguf loaded sees 32768"], "what it was started with, and never what it could read at most"); same(state.models.first?.name, "gemma-4-12B-it-Q4_K_M", "a name and no path")
    let router = Away.plays("router"), e = engine(router.port)
    found = await e.search(port: router.port)
    _ = e.take(found[0], context: nil, none)
    same(short(await e.look().models), ["big loaded sees 65536", "small rests sees 4096"], "of several models each says how it is, and one that makes sound does not write")
    let loads = Away.plays("loading"), f = engine(loads.port)
    found = await f.search(port: loads.port)
    check(found.first?.kind == .llamacpp && found.first?.problem == nil, "it still loads: that is no reason against it")
    _ = f.take(found[0], context: nil, none)
    says(await f.look(), .loading, .busy, "it loads")

    // Any other program. What it does not say the owner types, and without that Chat gets a careful number.
    let plain = Away.plays("plain"), g = engine(plain.port)
    found = await g.search(port: plain.port)
    check(found.first?.kind == .plain && found.first?.context == 32_768 && found.first?.models == ["Qwen3_5-9B-Q4"], "neither of the two on the internet: \(found)")
    let bare = Away.plays("bare"), h = engine(bare.port)
    found = await h.search(port: bare.port)
    check(found.first?.kind == .plain && found.first?.problem == nil && found.first?.context == nil, "nothing but names, so the page has to ask: \(found)")
    _ = h.take(found[0], context: nil, none)
    same(await h.look().models.map(\.context), [8_192, 8_192], "without a number")
    check(h.engine("other")?.problem == .too_small && h.engine("other")?.context == 8_192, "that is too little for Code")
    _ = h.take(found[0], context: 65_536, none)
    same(await h.look().models.map(\.context), [65_536, 65_536], "the number that was typed"); check(h.engine("other")?.problem == nil && h.engine("")?.context == 65_536, "is enough")
    _ = h.take(found[0], context: nil, none)
    same(await h.look().models.map(\.context), [65_536, 65_536], "and it is not asked for a second time")
    for one in [ollama, old, studio, llama, router, loads, plain, bare] { one.stop() }
}

/// Programs that are no engine, or that say what can't be.
@MainActor func testStrange() async {
    for (kind, problem) in [("key", SetupOtherEngine.Problem.needs_key), ("key-plain", .needs_key), ("omlx", .omlx), ("other", .not_engine), ("forbidden", .not_engine), ("huge", .not_engine), ("redirect", .not_engine), ("hang", .not_engine)] {
        let one = Away.plays(kind), other = engine(one.port), found = await other.search(port: one.port)
        check(found.count == 1 && found[0].problem == problem && found[0].models.isEmpty, "\(kind): \(found)")
        check(await other.again(one.port) == nil, "\(kind): it can't be taken")
        check(!one.asked.contains("/elsewhere"), "nobody goes where it points")
        if kind == "omlx" { same(Set(one.asked), ["/health"], "an oMLX is asked nothing more") }
        one.stop()
    }
    // One in use that is another one behind the same process from now on.
    let about = newFolder("about").appendingPathComponent("about.json"), one = Away.plays("bare", about: about), other = engine(one.port)
    _ = other.take(await other.search(port: one.port)[0], context: 32_768, none)
    isReady(await other.look(), "as taken")
    func plays(_ kind: String) { try! JSONSerialization.data(withJSONObject: ["as": kind]).write(to: about) }
    plays("key-plain"); says(await other.look(), .needsKey, .needs_key, "it wants a key now"); same(other.engine("other")?.problem, .needs_key, "the page hears why"); same(other.engine("other")?.context, nil, "and no number")
    plays("other"); says(await other.look(), .missing, .omlx_other, "it talks like no engine now"); same(other.engine("other")?.problem, .not_engine, "why")
    plays("bare"); isReady(await other.look(), "and it is back"); same(other.engine("other")?.problem, nil, "nothing is wrong any more")

    // What a hostile one says about itself.
    let bad = Away.plays("hostile"), b = engine(bad.port), found = await b.search(port: bad.port)
    same(found.first?.models, ["good", "-x", "../x", "<img src=x onerror=alert(1)>", "it's \"quoted\": yes", String(repeating: "é", count: 300)], "only names that everybody reads the same way, each once")
    check(found.first?.engine.name == "Python" && found.first?.kind == .plain && found.first?.problem == nil, "its name comes from its file, although it says that it is oMLX: \(found.first?.engine.name ?? "")")
    if let one = found.first { _ = b.take(one, context: nil, none) }
    let sizes = await b.look().models.map(\.context)
    check(sizes.count == 6 && sizes.allSatisfy { (1...SetupLimit.otherContext.upperBound).contains($0) } && sizes[0] == SetupLimit.otherContext.upperBound, "sizes that can be: \(sizes)")
    let many = Away.plays("many"), c = engine(many.port)
    same(await c.search(port: many.port).first?.models.count, 200, "not more than a page can show")
    one.stop(); bad.stop(); many.stop()

    // A name from a file, for people.
    for (path, name) in ["/Applications/Ollama.app/Contents/Resources/ollama": "Ollama", "/opt/homebrew/Cellar/ollama/0.40.26/bin/ollama": "Ollama", "/opt/homebrew/bin/llama-server": "llama.cpp",
                         "/Applications/LM Studio.app/Contents/Frameworks/LM Studio Helper.app/Contents/MacOS/LM Studio Helper": "LM Studio", "/Users/x/.lmstudio/bin/llmster": "LM Studio", "/Applications/Jan.app/Contents/Resources/bin/llama-server": "Jan",
                         "/usr/local/bin/python3.12": "python3.12", "/tmp/a\u{202E}b\nc": "a b c", "/tmp/\u{200B}": "Another program", "/tmp/" + String(repeating: "x", count: 90): String(repeating: "x", count: 59) + "…"] {
        same(SetupOther.name(path), name, "the name of \(path)")
    }
    // Only the file of an engine says who answers. Everything else runs or passes on what it is given, or nobody knows whether it does.
    for path in ["/Applications/Ollama.app/Contents/Resources/ollama", "/a/Ollama", "/a/llama-server", "/a/llama", "/Applications/Jan.app/Contents/Resources/bin/llama-server", "/Applications/LM Studio.app/Contents/MacOS/LM Studio",
                 "/Applications/LM Studio.app/Contents/Frameworks/LM Studio Helper (Plugin).app/Contents/MacOS/LM Studio Helper (Plugin)", "/Users/x/.lmstudio/bin/llmster", "/Users/x/.lmstudio/bin/lms"] {
        check(SetupOther.isKnownByFile(path), "an engine: \(path)")
    }
    for path in ["/usr/bin/python3", "/a/Python.app/Contents/MacOS/Python", "/a/python3.12-intel64", "/a/node", "/a/node22", "/a/java", "/usr/bin/perl5.34", "/usr/bin/ssh", "/bin/zsh", "/a/com.docker.backend", "/a/shimmy", "/a/nodepad", "/python3/engine", "/ollama/engine",
                 "/Applications/OrbStack.app/Contents/Frameworks/OrbStack Helper.app/Contents/MacOS/OrbStack Helper", "/opt/homebrew/bin/limactl", "/a/gvproxy", "/a/qemu-system-aarch64", "/a/nginx", "/a/caddy", "/a/kubectl", "/a/autossh", "/a/cloudflared", "/a/uv",
                 "/a/litellm", "/Users/x/.lmstudio/.internal/utils/node", "/Applications/LM Studio.app/Contents/Resources/app/.webpack/bin/node", "/a/LM Studio", "/a/lms", ""] {
        check(!SetupOther.isKnownByFile(path), "counts only as this very process: \(path)")
    }
}
