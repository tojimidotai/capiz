import AppKit

// Usage: real <folder to write in> <the repository> <the omp file> [story ...]

setvbuf(stdout, nil, _IOLBF, 0)
umask(0o077)                                        // as Capiz

/// omp's own folders in the owner's home folder. Capiz's omp must not make or touch them.
func touched() -> [String] {
    [".omp", ".agents", ".agent"].map { name in
        var info = stat()
        return lstat(home + "/" + name, &info) == 0 ? "\(name) \(info.st_mtimespec.tv_sec).\(info.st_mtimespec.tv_nsec)" : "\(name) -"
    }
}

let wanted = CommandLine.arguments.dropFirst(4)
let stories: [Story] = wanted.isEmpty ? everyDay : (everyDay + byHand).filter { wanted.contains($0.name) }
server = Server(stories)

Task { @MainActor in
    let clock = Date(), before = touched()
    if wanted.isEmpty { await Capiz(data: folder("data-spoiled")).install(spoiled: true) }
    let capiz = await Capiz.fresh("data")
    for story in stories {
        let before = bad, clock = Date()
        do { try await story.play(try capiz.talk(story.name, story.files)) } catch { check(false, "\(story.name): \(error)") }
        print(String(format: "%@ %@ %.1f s", bad == before ? "✓" : "✗", story.name, since(clock)))
    }
    capiz.center.endAll(within: 3)
    // omp's helper program ends by itself when no omp and no service needs it.
    let helpers = Date()
    while !(await running(work.path + "/data")).isEmpty, since(helpers) < 40 { await pause(0.2) }
    note(String(format: "omp's helper program ended %.0f s after the last omp", since(helpers)))
    same(await running(work.path + "/data"), [], "processes that are left")
    same(touched(), before, "omp's folders in the home folder")
    server.process.terminate()
    print(String(format: "%@ code real: %d checks%@, %.0f s", bad == 0 ? "✓" : "✗", good, bad == 0 ? "" : " passed, \(bad) failed", since(clock)))
    exit(bad == 0 ? 0 : 1)
}
RunLoop.main.run()
