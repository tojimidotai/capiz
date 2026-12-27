import Foundation
// Test stubs: no file logging, no data folder (so the test binary never writes under ~/Library).
enum AppPaths {
    static var hermesHome: URL { URL(fileURLWithPath: String(#filePath.dropLast("/tests/stage2/f0fix/tests/swift/stubs.swift".count)) + "/.cache/test-bin/unit-home", isDirectory: true) }
}
enum Log {
    static var lines: [String] = []
    static func info(_ message: @autoclosure () -> String) { lines.append(message()) }
    static func error(_ message: @autoclosure () -> String) { lines.append(message()) }
}
// Security round (sec-fix): GatewayService.swift is compiled into the tests for the environment allowlist.
extension AppPaths {
    static var hermesHomeOverridden: Bool { true }
}
