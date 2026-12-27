import Foundation

// Usage: engine <work folder> <tests/code/kit> <this folder> <the real home> [child <data> <modes>]
// The helpers (check, until, Server, canary …) are those of tests/code/swift/setup/kit.swift.
setlinebuf(stdout)
if CommandLine.arguments.count > 7 { playCapiz() }
Task {
    async let a: Void = testLife()
    async let b: Void = testCrashes()
    async let c: Void = testBadOnes()
    async let d: Void = testDeaf()
    async let e: Void = testCapizCrashes()
    async let f: Void = testLeft()
    async let g: Void = testPorts()
    async let h: Void = testStops()
    async let i: Void = testFresh()
    async let j: Void = testNoFile()
    async let k: Void = testBeside()
    _ = await (a, b, c, d, e, f, g, h, i, j, k)
    await MainActor.run { testSecrets() }
    let end = summary()
    print("\(end.good) checks passed, \(end.bad) failed")
    exit(end.bad == 0 ? 0 : 1)
}
RunLoop.main.run()
