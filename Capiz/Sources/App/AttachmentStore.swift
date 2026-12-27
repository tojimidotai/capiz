import Foundation

/// Capiz: staged attachment files for the page (bridge ops `files.put/replace/get/delete/list`).
///
/// Layout: `<data>/attachments/<id>/<name>` plus `<id>/.meta.json` (`{id, name, mime, size, createdAt}`).
/// Directories are 0700 and files 0600. Ids are lowercase UUIDs, validated on every lookup, so a
/// page can never name a path outside the attachments folder. All disk work runs on a private queue;
/// completions are delivered on the main queue.
///
/// Stage 3 (N3, EXTRAS §E6.4): a second root, `<data>/captures.noindex/` (screen captures; Spotlight skips `.noindex`,
/// Time Machine is told to skip it), with the same layout and `origin: "capture"` in the meta. `files.get/replace/delete`
/// look in both roots; `files.list` lists the attachments root only (captures are managed by `capture.*`). Dropped files
/// are staged by `DropIntake` in the attachments root with the same layout (`origin`, `fromInternet` in the meta).
final class AttachmentStore {
    static let maxBytes = 256 * 1024 * 1024

    private let queue = DispatchQueue(label: "hermes-studio.attachments", qos: .userInitiated)
    private let localFiles: LocalFileRegistry

    init(localFiles: LocalFileRegistry) {
        self.localFiles = localFiles
    }

    private var root: URL { AppPaths.attachmentsDirectory }
    private var capturesRoot: URL { AppPaths.capturesDirectory }

    /// The root that holds `id` (attachments first, then captures); the attachments root when neither does.
    private func folderOf(_ id: String) -> URL {
        let attachments = root.appendingPathComponent(id, isDirectory: true)
        if FileManager.default.fileExists(atPath: attachments.path) { return attachments }
        let capture = capturesRoot.appendingPathComponent(id, isDirectory: true)
        return FileManager.default.fileExists(atPath: capture.path) ? capture : attachments
    }

    /// Stage 3 (N3): the roots a Quick Look token may point into (attachment-store files only).
    var storeRoots: [URL] { [root, capturesRoot] }

    /// Stage 3 (N3): runs `work` on the store's queue (DropIntake, captures), result on the main queue.
    func onQueue<T>(_ work: @escaping () -> T, completion: @escaping (T) -> Void) {
        queue.async { let value = work(); DispatchQueue.main.async { completion(value) } }
    }

    /// The one place this store registers `hermes-studio://app/__file/<token>` tokens (main thread only, like every
    /// LocalFileRegistry use). Stage 3 (N3): staged drops and captures use it too; only files inside this store's own
    /// roots get a token (anything else answers "").
    func token(for file: URL) -> String {
        let path = file.standardizedFileURL.path
        guard storeRoots.contains(where: { path.hasPrefix($0.standardizedFileURL.path + "/") }) else { return "" }
        return localFiles.register(file)
    }

    // MARK: - Ops

    func put(name rawName: String?, base64: String?, mime rawMime: String?, completion: @escaping (Any?, String?) -> Void) {
        queue.async { [self] in
            guard let base64, let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else {
                return finish(completion, nil, "files.put needs base64 data")
            }
            guard data.count <= Self.maxBytes else { return finish(completion, nil, "File is larger than 256 MB") }
            let id = UUID().uuidString.lowercased()
            let name = Self.safeName(rawName)
            let mime = Self.safeMime(rawMime)
            let folder = root.appendingPathComponent(id, isDirectory: true)
            let file = folder.appendingPathComponent(name)
            let meta: [String: Any] = ["id": id, "name": name, "mime": mime, "size": data.count,
                                       "createdAt": Int(Date().timeIntervalSince1970 * 1000)]
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                        attributes: [.posixPermissions: 0o700])
                try Self.writePrivate(data, to: file)
                try Self.writePrivate(JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys]),
                                      to: folder.appendingPathComponent(".meta.json"))
            } catch {
                try? FileManager.default.removeItem(at: folder)
                return finish(completion, nil, "Couldn't store the file: \(error.localizedDescription)")
            }
            DispatchQueue.main.async {
                let token = self.token(for: file)
                completion(["id": id, "name": name, "mime": mime, "path": file.path, "token": token, "size": data.count], nil)
            }
        }
    }

    /// Replaces a stored file's bytes in place (same id and name; atomic write) — page blobs rewrite one document
    /// without a new attachments folder per save (P-library hook 7). Unknown ids answer "File not found".
    func replace(id rawId: String?, base64: String?, mime rawMime: String?, completion: @escaping (Any?, String?) -> Void) {
        queue.async { [self] in
            guard let id = Self.validId(rawId), var meta = readMeta(id) else { return finish(completion, nil, "File not found") }
            guard let base64, let data = Data(base64Encoded: base64, options: .ignoreUnknownCharacters) else {
                return finish(completion, nil, "files.replace needs base64 data")
            }
            guard data.count <= Self.maxBytes else { return finish(completion, nil, "File is larger than 256 MB") }
            let name = meta["name"] as? String ?? ""
            let folder = folderOf(id)
            let file = folder.appendingPathComponent(name)
            guard !name.isEmpty, FileManager.default.fileExists(atPath: file.path) else { return finish(completion, nil, "File not found") }
            if let rawMime { meta["mime"] = Self.safeMime(rawMime) }
            meta["size"] = data.count
            do {
                try Self.writePrivate(data, to: file)
                try Self.writePrivate(JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys]),
                                      to: folder.appendingPathComponent(".meta.json"))
            } catch {
                return finish(completion, nil, "Couldn't store the file: \(error.localizedDescription)")
            }
            finish(completion, ["id": id, "name": name, "mime": meta["mime"] as? String ?? "application/octet-stream", "size": data.count], nil)
        }
    }

    func get(id rawId: String?, completion: @escaping (Any?, String?) -> Void) {
        queue.async { [self] in
            guard let id = Self.validId(rawId), let meta = readMeta(id) else { return finish(completion, nil, "File not found") }
            let name = meta["name"] as? String ?? ""
            let file = folderOf(id).appendingPathComponent(name)
            guard !name.isEmpty, let data = try? Data(contentsOf: file) else { return finish(completion, nil, "File not found") }
            finish(completion, ["id": id, "name": name, "mime": meta["mime"] as? String ?? "application/octet-stream",
                                "size": data.count, "base64": data.base64EncodedString()], nil)
        }
    }

    func delete(id rawId: String?, completion: @escaping (Any?, String?) -> Void) {
        queue.async { [self] in
            guard let id = Self.validId(rawId) else { return finish(completion, nil, "Invalid file id") }
            let folder = folderOf(id)
            if FileManager.default.fileExists(atPath: folder.path) {
                do { try FileManager.default.removeItem(at: folder) } catch {
                    return finish(completion, nil, "Couldn't delete the file: \(error.localizedDescription)")
                }
            }
            finish(completion, true, nil)
        }
    }

    func list(completion: @escaping (Any?, String?) -> Void) {
        queue.async { [self] in
            let ids = ((try? FileManager.default.contentsOfDirectory(atPath: root.path)) ?? []).compactMap(Self.validId)
            let entries: [[String: Any]] = ids.compactMap { id in
                guard let meta = readMeta(id) else { return nil }
                return ["id": id, "name": meta["name"] as? String ?? "", "mime": meta["mime"] as? String ?? "application/octet-stream",
                        "size": meta["size"] as? Int ?? 0, "createdAt": meta["createdAt"] as? Int ?? 0]
            }.sorted { ($0["createdAt"] as? Int ?? 0) < ($1["createdAt"] as? Int ?? 0) }
            finish(completion, entries, nil)
        }
    }

    // MARK: - Helpers

    private func finish(_ completion: @escaping (Any?, String?) -> Void, _ value: Any?, _ error: String?) {
        DispatchQueue.main.async { completion(value, error) }
    }

    private func readMeta(_ id: String) -> [String: Any]? {
        let url = folderOf(id).appendingPathComponent(".meta.json")
        guard let data = try? Data(contentsOf: url),
              let meta = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let name = meta["name"] as? String, name == Self.safeName(name) else { return nil }
        return meta
    }

    private static func writePrivate(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: [.atomic])
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }

    private static let idPattern = try! NSRegularExpression(pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")

    static func validId(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let id = raw.lowercased()
        let range = NSRange(id.startIndex..., in: id)
        return idPattern.firstMatch(in: id, range: range) != nil ? id : nil
    }

    /// A single path component: no separators, no leading dots (so it can't collide with `.meta.json`),
    /// no control characters, at most 180 characters. Stage 3 (N3): the rule lives in `DropPolicy.safeComponent`
    /// (pure, unit-tested; unchanged), so staged drops and captures pass this store's own check.
    static func safeName(_ raw: String?) -> String { DropPolicy.safeComponent(raw) }

    private static func safeMime(_ raw: String?) -> String {
        let mime = (raw ?? "").trimmingCharacters(in: .whitespaces).lowercased()
        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "/.+-_;= "))
        guard !mime.isEmpty, mime.count <= 160, mime.contains("/"), mime.unicodeScalars.allSatisfy(allowed.contains) else {
            return "application/octet-stream"
        }
        return mime
    }
}

// MARK: - Stage 3 (N3): screen captures (`captures.noindex/`, EXTRAS §E6.4)

extension AttachmentStore {
    /// Stores an encoded capture (PNG or JPEG) with `origin: "capture"` → the staged item (EXTRAS §E6.6 `item`).
    func storeCapture(data: Data, format: CaptureGeometry.Format, width: Int, height: Int, source: [String: Any],
                      completion: @escaping ([String: Any]?, String?) -> Void) {
        queue.async { [self] in
            let id = UUID().uuidString.lowercased()
            let folder = capturesRoot.appendingPathComponent(id, isDirectory: true)
            let name = CaptureGeometry.fileName(date: Date(), format: format)
            let file = folder.appendingPathComponent(name)
            let mime = format == .png ? "image/png" : "image/jpeg"
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
                try Self.writePrivate(data, to: file)
                try DropIntake.writeMeta(folder: folder, id: id, name: name, mime: mime, size: data.count, origin: "capture",
                                         fromInternet: false, now: Date(), extra: ["width": width, "height": height, "source": source])
            } catch {
                try? FileManager.default.removeItem(at: folder)
                return DispatchQueue.main.async { completion(nil, "store") }
            }
            DispatchQueue.main.async {
                let token = self.token(for: file)
                completion(["id": id, "name": name, "mime": mime, "size": data.count, "width": width, "height": height, "token": token,
                            "source": source, "kind": "image", "origin": "capture", "fromInternet": false], nil)
            }
        }
    }

    /// `capture.discard {id, sent?}`: only ids whose meta says `origin: "capture"`. Deleted, unless it was sent and the
    /// setting keeps copies "For 7 days" (then marked `sent`, kept until 7 days from now; the launch sweep removes it).
    func discardCapture(id rawId: String?, sent: Bool, keep: String, completion: @escaping (Bool) -> Void) {
        queue.async { [self] in
            guard let id = Self.validId(rawId) else { return DispatchQueue.main.async { completion(false) } }
            let folder = capturesRoot.appendingPathComponent(id, isDirectory: true)
            let metaURL = folder.appendingPathComponent(".meta.json")
            guard let data = try? Data(contentsOf: metaURL), var meta = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
                  meta["origin"] as? String == "capture" else { return DispatchQueue.main.async { completion(false) } }
            if CaptureRetention.keepAfterDiscard(sent: sent, keep: keep) {
                meta["sent"] = true
                meta["keepUntil"] = Int(Date().timeIntervalSince1970 * 1000) + CaptureRetention.keptLifetimeMs
                if let out = try? JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys]) { try? Self.writePrivate(out, to: metaURL) }
            } else {
                try? FileManager.default.removeItem(at: folder)
            }
            DispatchQueue.main.async { completion(true) }
        }
    }

    /// `capture.clearAll`: every stored capture → how many were removed.
    func clearCaptures(completion: @escaping (Int) -> Void) {
        queue.async { [self] in
            var removed = 0
            for id in captureIds() where (try? FileManager.default.removeItem(at: capturesRoot.appendingPathComponent(id, isDirectory: true))) != nil {
                removed += 1
            }
            DispatchQueue.main.async { completion(removed) }
        }
    }

    /// The number of stored captures (for `capture.status` and Settings' "Delete screen captures (n)…"). A directory
    /// listing only, so it never waits behind a long copy on the store's queue.
    func capturesCount() -> Int { captureIds().count }

    /// The meta of one stored capture (dev harness `capturelast`; never the picture).
    func captureMeta(_ rawId: String?) -> [String: Any]? {
        guard let id = Self.validId(rawId) else { return nil }
        let url = capturesRoot.appendingPathComponent(id, isDirectory: true).appendingPathComponent(".meta.json")
        guard let data = try? Data(contentsOf: url) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    /// Whether a stored capture with this id still exists (draft counting).
    func captureExists(_ id: String) -> Bool {
        FileManager.default.fileExists(atPath: capturesRoot.appendingPathComponent(id, isDirectory: true).path)
    }

    /// The launch sweep (EXTRAS §E6.4, no timers): unsent captures older than 24 h, kept ones past their date or older
    /// than 7 days, and anything in the captures folder that isn't a capture; leftovers of file promises. → removed count.
    func launchSweep(completion: @escaping (Int) -> Void) {
        queue.async { [self] in
            let fm = FileManager.default
            let entries: [CaptureRetention.Entry] = captureIds().map { id in
                let url = capturesRoot.appendingPathComponent(id, isDirectory: true).appendingPathComponent(".meta.json")
                let meta = (try? Data(contentsOf: url)).flatMap { (try? JSONSerialization.jsonObject(with: $0)) as? [String: Any] }
                return CaptureRetention.entry(id: id, meta: meta)
            }
            var removed = 0
            for id in CaptureRetention.sweep(entries, nowMs: Int(Date().timeIntervalSince1970 * 1000)) {
                if (try? fm.removeItem(at: capturesRoot.appendingPathComponent(id, isDirectory: true))) != nil { removed += 1 }
            }
            let incoming = root.appendingPathComponent(".incoming", isDirectory: true)
            for name in (try? fm.contentsOfDirectory(atPath: incoming.path)) ?? [] where Self.validId(name) != nil {
                try? fm.removeItem(at: incoming.appendingPathComponent(name, isDirectory: true))
            }
            DispatchQueue.main.async { completion(removed) }
        }
    }

    /// Valid capture ids (UUID folder names) in the captures folder; anything else there is left alone.
    private func captureIds() -> [String] {
        ((try? FileManager.default.contentsOfDirectory(atPath: capturesRoot.path)) ?? []).compactMap(Self.validId)
    }
}
