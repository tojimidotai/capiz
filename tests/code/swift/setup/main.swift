import Foundation

setlinebuf(stdout)          // what failed is seen even if the test is killed
Task {
    await MainActor.run { testStore() }
    // Mostly waiting for the local servers, so side by side.
    async let install: Void = testInstall()
    async let omlx: Void = testOmlx()
    async let own: Void = testOwn()
    async let loads: Void = testOmpLoads()
    async let overtaken: Void = testOvertaken()
    async let busy: Void = testBusy()
    _ = await (install, omlx, own, loads, overtaken, busy)
    await testQuits()           // on its own: it starts many processes on the main thread, and others count seconds there
    await MainActor.run { testCanary() }
    let end = summary()
    print("\(end.good) checks passed, \(end.bad) failed")
    exit(end.bad == 0 ? 0 : 1)
}
RunLoop.main.run()

/// The key stands in the key files of the tests and nowhere else: no other file (also not the logs of the servers), no state, no event.
func testCanary() {
    let asJSON = String(decoding: try! JSONEncoder().encode(canary).dropFirst().dropLast(), as: UTF8.self)
    var files = 0, keys = 0
    for case let url as URL in FileManager.default.enumerator(at: work, includingPropertiesForKeys: nil)! {
        guard let data = try? Data(contentsOf: url, options: .mappedIfSafe) else { continue }
        files += 1
        let found = [canary, asJSON, "7f3a"].contains { data.range(of: Data($0.utf8)) != nil }
        if url.lastPathComponent == "omlx.key" { keys += 1 } else if url.lastPathComponent != "setup" { check(!found, "the key is in \(url.path)") }
    }
    check(files > 50 && keys > 5, "the search saw \(files) files and \(keys) key files")
    let said = summary().said
    check(said.count > 50 && !said.contains { $0.contains("7f3a") }, "the key is in one of \(said.count) states or events")
}
