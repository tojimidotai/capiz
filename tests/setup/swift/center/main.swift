import Foundation

// Usage: center <folder with the examples> <empty folder>

setlinebuf(stdout)
var good = 0, bad = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String, line: Int = #line) { if ok { good += 1 } else { bad += 1; print("✗ line \(line): \(what())") } }
func same<T: Equatable>(_ a: T, _ b: T, _ what: String, line: Int = #line) { check(a == b, "\(what)\n    is        \(a)\n    should be \(b)", line: line) }
func fails(_ code: SetupErrorCode, _ what: String, line: Int = #line, _ work: () async throws -> Void) async {
    do { try await work(); check(false, "\(what): no error", line: line) } catch { same((error as? SetupError)?.code, code, what, line: line) }
}
@MainActor func until(_ what: String, line: Int = #line, _ done: () -> Bool) async {
    for _ in 0..<1_500 { if done() { return }; try? await Task.sleep(nanoseconds: 2_000_000) }
    check(false, "it never came to: \(what)", line: line)
}
@MainActor func settled() async { try? await Task.sleep(nanoseconds: 40_000_000) }

let contract = URL(fileURLWithPath: CommandLine.arguments[1]), work = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
Task { @MainActor in
    testContract()
    testOtherContract()
    testFits()
    testSevenForEachMac()
    testList()
    for part in [testOtherIsNoWordHere, testChat, testCode, testSkips, testSpace, testOffline, testStop, testFailedStart, testCancel, testPrefs, testReplace, testAnotherModel, testRemoveModel, testTakesOver, testRemoveEngine,
                 testChoice, testApp, testAppWorksOn, testAppStays, testChangeOver, testComing, testReady, testBroken, testStartAgain, testMoved, testSpoiled, testAfterApp, testChatAsksToo, testRefusedTry, testGivenUp, testPicked, testSeal, testSystem, testLeftovers, testUpdate, testLeft, testQuit, testBridge] { calls = []; await part() }
    print("\(good) checks passed, \(bad) failed")
    exit(bad == 0 ? 0 : 1)
}
RunLoop.main.run()
