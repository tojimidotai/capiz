import Foundation

// CodeReducer and CodeSession against the recorded frames of the real omp, and every transition of the state machine.
// Usage: session <fixtures> <expected> <work folder> [update]

let fixtures = URL(fileURLWithPath: CommandLine.arguments[1]), expected = URL(fileURLWithPath: CommandLine.arguments[2])
let update = CommandLine.arguments.count > 4 && CommandLine.arguments[4] == "update"

func files(_ folder: String) -> [URL] {
    let all = (try? FileManager.default.contentsOfDirectory(at: fixtures.appendingPathComponent(folder), includingPropertiesForKeys: nil)) ?? []
    return all.filter { $0.pathExtension == "jsonl" }.sorted { $0.path < $1.path }
}

func compare(_ name: String, _ got: String) {
    let file = expected.appendingPathComponent("\(name).txt")
    if update { try! FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true); try! got.write(to: file, atomically: true, encoding: .utf8); return }
    guard let want = try? String(contentsOf: file, encoding: .utf8) else { return check(false, "no expectation for \(name)") }
    guard got != want else { passes += 1; return }
    let a = got.components(separatedBy: "\n"), b = want.components(separatedBy: "\n")
    let at = zip(a, b).enumerated().first { $0.element.0 != $0.element.1 }?.offset ?? min(a.count, b.count)
    check(false, "\(name), line \(at + 1)\n    got:      \(at < a.count ? a[at] : "(end)")\n    expected: \(at < b.count ? b[at] : "(end)")")
}

/// The recordings with real models have only what omp said, so they go straight through the reducer.
func replay(_ file: URL) -> String {
    let shop = "/Users/me/Projects/shop", scene = Scene(file, shop: shop, omp: "/omp")
    var reducer = CodeReducer(session: "s", project: shop, stamp: "t"), at: Int64 = 0
    let page = FakePage(reducer.live), task = scene.lines.lazy.compactMap { $0.out.flatMap(Frame.words) }.first ?? "?"
    page.take(reducer.begin(1, .init(id: "i-t-0", text: task, sent: task), at: 0))
    var frames = 0, early = 0
    for line in scene.lines {
        guard let frame = line.out else { continue }
        at = line.at; frames += 1
        // Somebody has pressed "Allow" as soon as the call goes on.
        let type = frame["type"] as? String ?? ""
        if type.hasPrefix("tool_execution_") || type == "message_start" { for ask in reducer.asks { page.take(reducer.answered(ask.id, refused: false, at: at)) } }
        let events = reducer.take(frame, at: at)
        for case .ask(let ask) in events where ask.item == nil { early += 1 }
        page.take(events.merged())
    }
    page.take(reducer.closeAsks(.gone, at: at) + reducer.finish(stopped: false, at: at))
    let live = NSDictionary(dictionary: page.live), want = NSDictionary(dictionary: reducer.live.json as? [String: Any] ?? [:])
    eq(live, want, "\(scene.name): live")
    check(reducer.unfinished.isEmpty, "\(scene.name): something is still open")
    Show.places = [(shop, "SHOP")]
    var out = Show.items(page.items)
    out += page.asked.map { "? \(Show.ask($0))" }
    out.append("# frames \(frames), questions without a step \(early), context \(reducer.live.context?.used ?? 0)")
    return out.joined(separator: "\n") + "\n"
}

let run = Task { @MainActor in
    let scenes = files("frames"), recordings = files("recordings")
    check(scenes.count >= 33 && recordings.count >= 20, "recordings are missing: \(scenes.count) and \(recordings.count)")
    for file in scenes {
        let player = Player(file)
        await player.play()
        compare("frames/\(player.scene.name)", player.summary())
    }
    for file in recordings { compare("recordings/\(file.deletingPathExtension().lastPathComponent)", replay(file)) }
    await transitions()
    await abilities()
    print(failures == 0 ? "✓ session: \(passes) checks, \(scenes.count) scenes, \(recordings.count) recordings" : "✗ session: \(failures) of \(passes + failures) checks failed")
    exit(failures == 0 ? 0 : 1)
}
RunLoop.main.run()
