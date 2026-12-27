import AppKit
import WebKit

// What all parts of this test use: counting, a throwaway project, waiting, and stand-ins for the parts of Capiz that the preview calls.

var bad = 0, good = 0
func check(_ ok: Bool, _ what: @autoclosure () -> String) {
    if CommandLine.arguments.contains("-vv") { print("  \(ok) \(what())") }
    if ok { good += 1 } else { bad += 1; print("✗ \(what())") }
}

/// A folder of files under the test's own place. "/" at the start of a text = a link to it.
struct Place {
    static let top = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let url: URL
    var project: CodeProject { CodeProject(id: url.lastPathComponent, name: url.lastPathComponent, place: "~/x", path: url.path) }

    init(_ name: String, _ files: [String: String] = [:]) {
        url = Place.top.appendingPathComponent(name, isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        for (path, text) in files { write(path, text) }
    }
    func write(_ path: String, _ text: String) { write(path, Data(text.utf8)) }
    func write(_ path: String, _ data: Data) {
        let file = url.appendingPathComponent(path)
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try! data.write(to: file)
    }
    func link(_ path: String, to target: String) { symlink(target, url.appendingPathComponent(path).path) }
}

@MainActor func wait(_ seconds: Double = 10, _ until: () -> Bool) async -> Bool {
    let end = Date().addingTimeInterval(seconds)
    while !until() {
        if Date() > end { return false }
        try? await Task.sleep(nanoseconds: 20_000_000)
    }
    return true
}

@MainActor func run(_ web: WKWebView, _ script: String, _ world: WKContentWorld? = nil) async -> Any? {
    await withCheckedContinuation { done in
        web.callAsyncJavaScript(script, arguments: [:], in: nil, in: world ?? .page) { result in
            switch result {
            case .success(let value): done.resume(returning: value)
            case .failure(let error): done.resume(returning: "failed: \((error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error)")
            }
        }
    }
}

// The real ones are in SecurityPolicy, SecurityLog and DevHarness. Nothing here opens a browser.
enum DevHarness { static let isEnabled = true }
enum ExternalOpener {
    static var opened: [String] = []
    static func open(_ url: URL, via: String, window: NSWindow?, completion: @escaping (Bool, String?) -> Void) { opened.append(url.absoluteString) }
}
enum SecurityLog {
    static var lines: [String] = []
    static func note(_ kind: String, _ detail: String, quiet: Bool = false) { lines.append("\(kind) \(detail)") }
}

@MainActor func timed(_ name: String, _ part: @MainActor () async -> Void) async {
    let start = Date()
    await part()
    if CommandLine.arguments.contains("-v") { print(String(format: "  %@ %.1f s", name, Date().timeIntervalSince(start))) }
}
