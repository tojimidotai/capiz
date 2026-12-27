import AppKit

setvbuf(stdout, nil, _IONBF, 0)
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
Task { @MainActor in
    await webTests()
    await checkTests()
    print(bad == 0 ? "✓ preview: \(good) checks" : "✗ preview: \(bad) of \(good + bad) checks failed")
    exit(bad == 0 ? 0 : 1)
}
app.run()
