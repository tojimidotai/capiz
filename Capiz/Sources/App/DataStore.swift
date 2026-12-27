import Foundation

/// A small persistent key/value store that backs the web UI's `chrome.storage.local` shim.
///
/// Values are arbitrary JSON. Writes are coalesced and saved atomically to
/// `<data>/storage-local.json`; `flush()` is called on quit so nothing is lost.
final class DataStore {
    struct Change {
        let key: String
        let oldValue: Any?
        let newValue: Any?
    }

    private let fileURL: URL
    private var values: [String: Any] = [:]
    private var pendingSave: DispatchWorkItem?
    private var unsaved = false      // a quit without changes never rewrites the file
    private var saveFailed = false   // only touched on ioQueue; a failed save is tried again at quit
    private let ioQueue = DispatchQueue(label: "hermes-studio.datastore.io")

    init(fileURL: URL) {
        self.fileURL = fileURL
        load()
    }

    private func load() {
        guard let data = try? Data(contentsOf: fileURL), !data.isEmpty else { return }
        do {
            if let object = try JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as? [String: Any] {
                values = object
            }
        } catch {
            // Keep a copy of the unreadable file rather than silently discarding the user's settings.
            let backup = fileURL.deletingPathExtension().appendingPathExtension("corrupt-\(Int(Date().timeIntervalSince1970)).json")
            try? FileManager.default.copyItem(at: fileURL, to: backup)
            Log.error("storage file unreadable, backed up to \(backup.lastPathComponent): \(error)")
        }
    }

    // MARK: - chrome.storage semantics

    /// `keys == nil` returns everything.
    func get(_ keys: [String]?) -> [String: Any] {
        guard let keys else { return values }
        var result: [String: Any] = [:]
        for key in keys { if let v = values[key] { result[key] = v } }
        return result
    }

    @discardableResult
    func set(_ items: [String: Any]) -> [Change] {
        var changes: [Change] = []
        for (key, newValue) in items {
            let old = values[key]
            if let old, Self.jsonEqual(old, newValue) { continue }
            values[key] = newValue
            changes.append(Change(key: key, oldValue: old, newValue: newValue))
        }
        if !changes.isEmpty { scheduleSave() }
        return changes
    }

    @discardableResult
    func remove(_ keys: [String]) -> [Change] {
        var changes: [Change] = []
        for key in keys {
            if let old = values.removeValue(forKey: key) {
                changes.append(Change(key: key, oldValue: old, newValue: nil))
            }
        }
        if !changes.isEmpty { scheduleSave() }
        return changes
    }

    @discardableResult
    func clear() -> [Change] {
        let changes = values.map { Change(key: $0.key, oldValue: $0.value, newValue: nil) }
        values.removeAll()
        scheduleSave()
        return changes
    }

    func bytesInUse(_ keys: [String]?) -> Int {
        let subset = get(keys)
        return (try? JSONSerialization.data(withJSONObject: subset, options: [.fragmentsAllowed]).count) ?? 0
    }

    // MARK: - Persistence

    private func scheduleSave() {
        unsaved = true
        pendingSave?.cancel()
        let work = DispatchWorkItem { [weak self] in self?.saveNow() }
        pendingSave = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25, execute: work)
    }

    func flush() {
        pendingSave?.cancel()
        pendingSave = nil
        let retry = ioQueue.sync { saveFailed }   // waits for a save under way
        if unsaved || retry { saveNow(synchronously: true) }
    }

    private func saveNow(synchronously: Bool = false) {
        guard JSONSerialization.isValidJSONObject(values),
              let data = try? JSONSerialization.data(withJSONObject: values, options: [.sortedKeys]) else {
            Log.error("storage contains a non-JSON value; save skipped")
            return
        }
        unsaved = false
        let url = fileURL
        let write = { [self] in
            saveFailed = false
            do {
                try data.write(to: url, options: [.atomic])
                try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
            } catch {
                saveFailed = true
                Log.error("storage save failed: \(error)")
            }
        }
        if synchronously { ioQueue.sync(execute: write) } else { ioQueue.async(execute: write) }
    }

    private static func jsonEqual(_ a: Any, _ b: Any) -> Bool {
        guard let da = try? JSONSerialization.data(withJSONObject: ["v": a], options: [.sortedKeys]),
              let db = try? JSONSerialization.data(withJSONObject: ["v": b], options: [.sortedKeys]) else { return false }
        return da == db
    }
}
