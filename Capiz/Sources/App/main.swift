import AppKit

// Capiz — a native macOS client for a local Hermes Agent gateway.
// Entry point: a plain NSApplication with our delegate. No login items, no background agents:
// when the app quits, every process it owns is gone. For a file of "Chat" Capiz starts itself
// once more as a closed-off reader (ChatReader), which ends when the file is read.

// Security round (sec-local-9): every file and folder Capiz creates is private to this user (0600 / 0700).
umask(0o077)

if CommandLine.arguments.dropFirst().first == ChatReader.argument { ChatReader.main(Array(CommandLine.arguments.dropFirst(2))) }

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
