import AppKit

// The same beginning as `main.swift` of Capiz: this program is its own helper.
umask(0o077)
if CommandLine.arguments.dropFirst().first == ChatReader.argument { ChatReader.main(Array(CommandLine.arguments.dropFirst(2))) }
// A mistake in the test must not leave a crash report in the library of whoever runs it.
ChatReader.endWithoutReport()

// chat-joined make <folder>              the files, in the box
// chat-joined life <folder> [part…]      one life of Capiz, see `life`
// chat-joined victim <folder> <data> <oMLX> <port>    a Capiz that is killed, started by `crash`
setvbuf(stdout, nil, _IOLBF, 0)
NSApplication.shared.setActivationPolicy(.prohibited)

@MainActor func life(_ only: [String]) async {
    let ports = Ports(), web = StandIn.web(), service = StandIn("fake_tavily.py", ["--key", searchKey, "--time", "0.02", "--stdin"]), data = Kit.work.appendingPathComponent("data")
    var server = StandIn.omlx("normal", key: key)
    (Mac.app, Mac.port, Mac.ports) = (server.pid, server.port, [server.port, web.port, service.port])
    Mac.search = service.port
    try! Pages.take()
    var capiz = Capiz(data: data, web: web), said = ""
    func part(_ name: String, _ run: () async -> Void) async {
        guard only.isEmpty || only.contains(name) else { return }
        let began = Date()
        await run()
        print("  \(name): \(String(format: "%.1f", Date().timeIntervalSince(began))) s")
    }
    await setUp(capiz, server)
    var paper: (chat: String, file: String)?
    await part("scan") { paper = await scan(capiz) }
    await part("talk") { await talk(capiz, server) }
    await part("papers") { await papers(capiz, server) }
    await part("full") { await full(capiz, server) }
    await part("arriving") { await arriving(capiz, server) }
    await part("internet") { await internet(capiz, server, web) }
    await part("service") { await searchService(capiz, server, web, service) }
    await part("wall") { await wall(capiz, server, web) }
    await part("attacks") { await attacks(capiz, server, web) }
    await part("pictures") { await pictures(capiz, server, web) }
    await part("rich") { await rich(capiz, server) }
    await part("temporary") { await temporary(capiz, server) }
    await part("two") { await two(capiz, server) }
    await part("search") { await search(capiz) }
    await part("scanned") { if let paper { await scanned(capiz, server, paper) } }
    clean(server, "oMLX")
    await part("omlx") { server = await omlx(capiz, server) }
    await part("own") { await own(capiz, server) }
    await part("other") { await other(capiz, server) }
    await part("engine") { await engine(capiz, server) }
    await part("restart") {
        let old = capiz
        capiz = await restart(old, data, server, web)
        said += old.said + text(old.main.outlet.batches)
    }
    await part("crash") { await crash(server, web) }
    await part("old") { await older(server, web) }
    clean(server, "the second oMLX")
    capiz.quit()
    said += capiz.said + text(capiz.main.outlet.batches)
    if only.isEmpty {
        same(web.events("counted").count, 0, "nobody came to this Mac")
        // A look a thousand times a second can miss a short one, so the stand-ins that were busy have to be there: the look works.
        check(ports.all.isSubset(of: Mac.ports), "the connections of all this time go only to what this test started: \(ports.all.subtracting(Mac.ports))")
        check(ports.all.isSuperset(of: [Mac.port, server.port, web.port, service.port]), "and were seen: \(ports.all)")
        check(!ports.paths.contains { $0.lowercased().contains("hermes") || $0.contains("gateway") }, "sockets that are files: \(ports.paths)")
        keepCache(capiz)
        afterwards(said, [data] + ["crash", "old"].map(Kit.work.appendingPathComponent))
    }
    finish("joined")
}

switch CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "" {
case "make":
    do { try MakeFiles(folder: files, port: 1).all() } catch { print("✗ files: \(error)"); exit(1) }
    exit(0)
case "victim": Task { @MainActor in await victim() }
case "life": Task { @MainActor in await life(Array(CommandLine.arguments.dropFirst(3))) }
default: print("✗ make or life"); exit(2)
}
RunLoop.main.run()
