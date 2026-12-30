import Foundation

/// Where Capiz keeps its own files.
///
/// The data directory comes from the `HSDataDirectory` key in Info.plist (set at build time) and falls back to
/// ~/Library/Application Support/Capiz. Nothing else on disk is written by the app.
///
/// Security round (sec-local-2 / sec-build-2): the test overrides `CAPIZ_DATA`, `CAPIZ_WEB_ROOT`
/// and `HERMES_HOME` exist only in dev builds (`build.sh` compiles `build/dev/Capiz.app` with `-DHS_DEV`).
/// A release build reads none of them: its data folder is the one in Info.plist, its web UI is the signed bundle's,
/// and its Hermes home is ~/.hermes.
enum AppPaths {
    static let bundleIdentifier = Bundle.main.bundleIdentifier ?? "app.capiz"

    #if HS_DEV
    static let isDevBuild = true
    #else
    static let isDevBuild = false
    #endif

    /// A non-empty environment value, in dev builds only (always nil in release builds).
    static func devEnvironment(_ key: String) -> String? {
        #if HS_DEV
        guard let value = ProcessInfo.processInfo.environment[key], !value.isEmpty else { return nil }
        return value
        #else
        return nil
        #endif
    }

    static var dataDirectory: URL { resolvedDataDirectory.url }

    /// Set when the data folder is not the one configured in Info.plist (`HSDataDirectory`), so the
    /// app delegate can log it once the logger is usable (logging from here would recurse).
    static var dataDirectoryNote: String? { resolvedDataDirectory.note }

    private static let resolvedDataDirectory: (url: URL, note: String?) = {
        let fm = FileManager.default
        var candidate: URL?
        var note: String?
        var standardPlace = false // an empty key asks for Application Support on purpose: nothing to report
        if let env = devEnvironment("CAPIZ_DATA") {
            candidate = URL(fileURLWithPath: (env as NSString).expandingTildeInPath, isDirectory: true)
            note = "data folder overridden by CAPIZ_DATA: \(candidate!.path)"
        } else if let configured = Bundle.main.object(forInfoDictionaryKey: "HSDataDirectory") as? String,
                  !configured.hasPrefix("__") {
            if configured.isEmpty { standardPlace = true } else {
                candidate = URL(fileURLWithPath: (configured as NSString).expandingTildeInPath, isDirectory: true)
            }
        }
        let url = candidate ?? fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Capiz", isDirectory: true)
        if candidate == nil, !standardPlace {
            note = "HSDataDirectory missing from Info.plist; falling back to \(url.path)"
        }
        try? fm.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        return (url, note)
    }()

    static var storageFile: URL { dataDirectory.appendingPathComponent("storage-local.json") }
    static var logsDirectory: URL {
        let url = dataDirectory.appendingPathComponent("logs", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        return url
    }
    static var attachmentsDirectory: URL {
        let url = dataDirectory.appendingPathComponent("attachments", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        return url
    }

    /// Stage 3 (N3, EXTRAS §E6.4): screen captures, `<data>/captures.noindex/` (0700; the `.noindex` suffix keeps
    /// Spotlight and Live Text indexing out, and the folder is marked excluded from Time Machine backups).
    static var capturesDirectory: URL {
        let url = dataDirectory.appendingPathComponent("captures.noindex", isDirectory: true)
        if !FileManager.default.fileExists(atPath: url.path) {
            try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        }
        excludeFromBackupOnce(url)
        return url
    }

    /// Stage 3 (N3): where file promises (Photos, Mail) are received before `DropIntake` stages them (0700, emptied at
    /// launch and after each drop).
    static var incomingDirectory: URL {
        let url = attachmentsDirectory.appendingPathComponent(".incoming", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        return url
    }

    /// The "Code" section: what the Swift compiler keeps for the checks (about 200 MB after the first use). May go at any time.
    static var codeCacheDirectory: URL {
        let url = dataDirectory.appendingPathComponent("code/swift.noindex", isDirectory: true)
        try? FileManager.default.createDirectory(at: url, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        excludeFromBackupOnce(url)
        return url
    }

    private static var backupExcluded = Set<String>()
    private static let backupLock = NSLock()

    /// Marks a folder as excluded from Time Machine (`isExcludedFromBackup`, an attribute on the folder itself), once per
    /// launch.
    private static func excludeFromBackupOnce(_ url: URL) {
        backupLock.lock(); defer { backupLock.unlock() }
        guard !backupExcluded.contains(url.path), FileManager.default.fileExists(atPath: url.path) else { return }
        backupExcluded.insert(url.path)
        var target = url
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? target.setResourceValues(values)
    }

    /// True while a dev build serves the web UI from `CAPIZ_WEB_ROOT` (never in release builds).
    static var webRootOverridden: Bool { devEnvironment("CAPIZ_WEB_ROOT") != nil }

    /// The bundled web UI (index.html, scripts, styles, assets).
    static var webRoot: URL {
        if let override = devEnvironment("CAPIZ_WEB_ROOT") {
            return URL(fileURLWithPath: override, isDirectory: true)
        }
        return Bundle.main.resourceURL!.appendingPathComponent("Web", isDirectory: true)
    }

    /// True while a dev build talks to a test home (`HERMES_HOME`); never in release builds.
    static var hermesHomeOverridden: Bool { devEnvironment("HERMES_HOME") != nil }

    /// The user's real Hermes home (~/.hermes).
    static var realHermesHome: URL {
        FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".hermes", isDirectory: true)
    }

    /// The user's Hermes home (read-only for discovery; the app never writes here itself).
    static var hermesHome: URL {
        if let env = devEnvironment("HERMES_HOME") {
            return URL(fileURLWithPath: (env as NSString).expandingTildeInPath, isDirectory: true)
        }
        return realHermesHome
    }

    /// Security round (sec-local-9): the data folder must belong to this user; it and everything Capiz keeps in it
    /// is made private (folders 0700, files 0600) at every launch, not only when first created. Returns a problem
    /// (the app refuses to run) when the folder belongs to someone else or is a symlink.
    static func secureDataDirectory() -> String? {
        let fm = FileManager.default
        let root = dataDirectory.path
        var st = stat()
        guard lstat(root, &st) == 0 else { return "the data folder \(root) could not be created" }
        guard (st.st_mode & S_IFMT) == S_IFDIR else { return "the data folder \(root) is not a folder (a symlink or a file)" }
        guard st.st_uid == getuid() else { return "the data folder \(root) belongs to another user" }
        if (st.st_mode & 0o077) != 0 { chmod(root, 0o700) }
        // Private folders and files Capiz writes: logs, the dev harness inbox/outbox, attachments, rule-list store.
        // Stage 3 (N3): screen captures and the file-promise inbox. The "Code" section's folder and its key for oMLX, and Chat's key for its search service.
        // Capiz's own oMLX, whose settings have its keys, and its models.
        let privateFolders = ["logs", ".devharness", ".devharness/inbox", ".devharness/outbox", "attachments", "readonly-guard-rules", "web-rules",
                              "captures.noindex", "attachments/.incoming", "code", "chat", "engine.noindex", "models.noindex"]
        for name in privateFolders {
            let path = (root as NSString).appendingPathComponent(name)
            if lstat(path, &st) == 0, (st.st_mode & S_IFMT) == S_IFDIR, st.st_uid == getuid(), (st.st_mode & 0o077) != 0 { chmod(path, 0o700) }
        }
        let privateFiles = ["storage-local.json", "secrets.key", "logs/capiz.log", "logs/capiz.1.log", "code/omlx.key", "chat/tavily.key", "chat/firecrawl.key", "setup.json", "engines.json"]
        for name in privateFiles {
            let path = (root as NSString).appendingPathComponent(name)
            if lstat(path, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, st.st_uid == getuid(), (st.st_mode & 0o077) != 0 { chmod(path, 0o600) }
        }
        for folder in [".devharness/outbox"] {
            let dir = (root as NSString).appendingPathComponent(folder)
            for file in (try? fm.contentsOfDirectory(atPath: dir)) ?? [] {
                let path = (dir as NSString).appendingPathComponent(file)
                if lstat(path, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, (st.st_mode & 0o077) != 0 { chmod(path, 0o600) }
            }
        }
        return nil
    }
}

/// Minimal file logger inside the data directory (rotates at ~2 MB). Files are 0600 (sec-local-9).
enum Log {
    private static let queue = DispatchQueue(label: "capiz.log")
    private static let formatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    static func info(_ message: @autoclosure () -> String) { write("INFO", message()) }
    static func error(_ message: @autoclosure () -> String) { write("ERROR", message()) }

    /// Waits until every line written so far is in the log file (fix3: before quitting at startup).
    static func flush() { queue.sync {} }

    private static func write(_ level: String, _ message: String) {
        let line = "\(formatter.string(from: Date())) [\(level)] \(message)\n"
        #if DEBUG
        FileHandle.standardError.write(line.data(using: .utf8)!)
        #endif
        queue.async {
            let url = AppPaths.logsDirectory.appendingPathComponent("capiz.log")
            let fm = FileManager.default
            if let attrs = try? fm.attributesOfItem(atPath: url.path),
               let size = attrs[.size] as? NSNumber, size.intValue > 2_000_000 {
                let old = AppPaths.logsDirectory.appendingPathComponent("capiz.1.log")
                try? fm.removeItem(at: old)
                try? fm.moveItem(at: url, to: old)
            }
            if !fm.fileExists(atPath: url.path) { fm.createFile(atPath: url.path, contents: nil, attributes: [.posixPermissions: 0o600]) }
            if let handle = try? FileHandle(forWritingTo: url) {
                handle.seekToEndOfFile()
                handle.write(line.data(using: .utf8)!)
                try? handle.close()
            }
        }
    }
}
