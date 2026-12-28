import CryptoKit
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
let arguments = Array(CommandLine.arguments.dropFirst())
Task { @MainActor in
    if arguments.first == "serve", let port = arguments.dropFirst().first.flatMap({ Int($0) }) { await serve(port); return }
    // One part alone: its name behind the command.
    let parts: [(String, @MainActor () async -> Void)] = [("reading", reading), ("files", files), ("tailscale", tailscale), ("commands", commands), ("parcels", parcels), ("keys", keys), ("through", through), ("limits", limits)]
    for (name, run) in parts where arguments.isEmpty || arguments.contains(name) {
        let since = Date()
        await run()
        print("  \(name) \(String(format: "%.1f", Date().timeIntervalSince(since))) s")
    }
    finish("phone")
}
RunLoop.main.run()
