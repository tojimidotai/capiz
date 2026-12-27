import Foundation

/// Capiz (Stage 3, N1; EXTRAS §E1.3): the extras settings record `hs.native.extras.v1`, owned by native code.
/// The key starts with `hs.native.`, so page storage calls can never write it (NativeBridge.isNativeOnlyKey); the page
/// changes it only through `extras.set {patch}`, which is validated field by field here. A stored record is
/// re-validated on every read: a junk field falls back to its default, the rest is kept.
///
/// Pure (Foundation only): unit-tested in `tests/stage3/s3-native1/tests/swift`.
struct ExtrasSettings: Equatable {
    struct Shortcut: Equatable {
        var keyCode = 49
        var key = "Space"
        var modifiers = ["control", "shift"]
    }

    static let storageKey = "hs.native.extras.v1"
    /// Read by Stage 1/2 (`applicationShouldTerminateAfterLastWindowClosed`); nothing ever wrote it from a UI.
    static let legacyKey = "hs.settings.keepRunningInMenuBar"

    static let onCloseValues = ["quit", "menubar", "background"]
    static let previewValues = ["short", "chat", "none"]
    static let dockBadgeValues = ["needs-you", "needs-you-and-inbox", "off"]
    static let captureKeepValues = ["until-sent", "7d"]
    static let notifyKinds = ["replies", "prompts", "results", "kanban", "system", "quickAsk"]
    static let modifierNames = ["control", "option", "shift", "command"]

    var quickAskEnabled = true
    var shortcut = Shortcut()
    var quickAskAgent = ""
    var onClose = "quit"
    var menuBarIcon = true
    var menuChatNames = true
    var notify: [String: Bool] = Dictionary(uniqueKeysWithValues: ExtrasSettings.notifyKinds.map { ($0, true) })
    var preview = "short"
    var sound = true
    var dockBadge = "needs-you"
    /// Milliseconds since 1970; 0 = not muted.
    var mutedUntil: Double = 0
    var captureKeep = "until-sent"
    var captureIncludeStudio = false
    var stripPhotoDetails = true

    struct Invalid: Error, Equatable {
        let field: String
        var message: String { "Invalid setting: \(field)" }
    }

    // MARK: - Reading (lenient: field by field)

    /// The record from storage: every valid field kept, every missing or invalid one at its default.
    static func from(_ raw: Any?) -> ExtrasSettings {
        var settings = ExtrasSettings()
        guard let record = raw as? [String: Any] else { return settings }
        for (group, fields) in record {
            guard let fields = fields as? [String: Any] else { continue }
            for (name, value) in fields {
                _ = try? settings.apply(group: group, field: name, value: value)
            }
        }
        return settings
    }

    /// Migration of the Stage 1 key: `keepRunningInMenuBar === true` → `onClose: "background"` (its closest meaning),
    /// only when no v1 record exists yet. `removeLegacy` is true whenever the old key is present (it is then removed).
    static func migrate(record: Any?, legacy: Any?) -> (settings: ExtrasSettings, removeLegacy: Bool, migrated: Bool) {
        var settings = from(record)
        var migrated = false
        if record == nil, (legacy as? Bool) == true {
            settings.onClose = "background"
            migrated = true
        }
        return (settings, legacy != nil, migrated)
    }

    // MARK: - Writing (strict: a patch is all valid or rejected)

    /// The settings with `patch` (a partial record) applied. Unknown groups or fields, wrong types and values outside
    /// the allowed sets reject the whole patch with "Invalid setting: <group>.<field>".
    func applying(patch: Any?) -> Result<ExtrasSettings, Invalid> {
        guard let patch = patch as? [String: Any], patch.count <= 8 else { return .failure(Invalid(field: "patch")) }
        var next = self
        for (group, fields) in patch.sorted(by: { $0.key < $1.key }) {
            if group == "v" {
                guard (fields as? NSNumber)?.intValue == 1, !Self.isBool(fields) else { return .failure(Invalid(field: "v")) }
                continue
            }
            guard let fields = fields as? [String: Any], fields.count <= 16 else { return .failure(Invalid(field: group)) }
            for (name, value) in fields.sorted(by: { $0.key < $1.key }) {
                do { try next.apply(group: group, field: name, value: value) } catch let error as Invalid { return .failure(error) } catch {
                    return .failure(Invalid(field: "\(group).\(name)"))
                }
            }
        }
        return .success(next)
    }

    private static func isBool(_ value: Any) -> Bool {
        guard let number = value as? NSNumber else { return false }
        return CFGetTypeID(number) == CFBooleanGetTypeID()
    }

    private static func bool(_ value: Any) -> Bool? { isBool(value) ? (value as? NSNumber)?.boolValue : nil }

    private static func choice(_ value: Any, _ allowed: [String]) -> String? {
        guard let text = value as? String, allowed.contains(text) else { return nil }
        return text
    }

    private mutating func apply(group: String, field: String, value: Any) throws {
        let name = "\(group).\(field)"
        let bad = Invalid(field: name)
        switch (group, field) {
        case ("quickAsk", "enabled"): guard let v = Self.bool(value) else { throw bad }; quickAskEnabled = v
        case ("quickAsk", "agent"):
            guard let text = value as? String else { throw bad }
            if text.isEmpty { quickAskAgent = "" } else { guard let agent = NotifyRoute.profileName(text) else { throw bad }; quickAskAgent = agent }
        case ("quickAsk", "shortcut"): guard let v = Self.shortcut(value) else { throw bad }; shortcut = v
        case ("lifetime", "onClose"): guard let v = Self.choice(value, Self.onCloseValues) else { throw bad }; onClose = v
        case ("lifetime", "menuBarIcon"): guard let v = Self.bool(value) else { throw bad }; menuBarIcon = v
        case ("lifetime", "menuChatNames"): guard let v = Self.bool(value) else { throw bad }; menuChatNames = v
        case ("notifications", "preview"): guard let v = Self.choice(value, Self.previewValues) else { throw bad }; preview = v
        case ("notifications", "sound"): guard let v = Self.bool(value) else { throw bad }; sound = v
        case ("notifications", "dockBadge"): guard let v = Self.choice(value, Self.dockBadgeValues) else { throw bad }; dockBadge = v
        case ("notifications", "mutedUntil"):
            guard !Self.isBool(value), let number = (value as? NSNumber)?.doubleValue, number.isFinite, number >= 0,
                  number <= 4_102_444_800_000 else { throw bad }   // until 2100 at most
            mutedUntil = number.rounded(.down)
        case ("notifications", let kind) where Self.notifyKinds.contains(kind):
            guard let v = Self.bool(value) else { throw bad }; notify[kind] = v
        case ("capture", "keep"): guard let v = Self.choice(value, Self.captureKeepValues) else { throw bad }; captureKeep = v
        case ("capture", "includeStudio"): guard let v = Self.bool(value) else { throw bad }; captureIncludeStudio = v
        case ("drop", "stripPhotoDetails"): guard let v = Self.bool(value) else { throw bad }; stripPhotoDetails = v
        default: throw bad
        }
    }

    /// F13-F19 virtual key codes: the only keys a shortcut may use without a modifier (EXTRAS §E2.3; N2).
    static let loneFunctionKeyCodes: Set<Int> = [105, 107, 113, 106, 64, 79, 80]

    /// `{keyCode 0-127, key (≤ 16 printable characters), modifiers: 1-4 distinct of control/option/shift/command}`
    /// (0 modifiers only for F13-F19). N2's HotkeySpec adds the reserved list and warnings on top (AppLifetime).
    static func shortcut(_ value: Any) -> Shortcut? {
        guard let object = value as? [String: Any], object.count <= 3, Set(object.keys).isSubset(of: ["keyCode", "key", "modifiers"]),
              let codeNumber = object["keyCode"] as? NSNumber, !isBool(codeNumber),
              codeNumber.doubleValue == codeNumber.doubleValue.rounded(), (0...127).contains(codeNumber.intValue),
              let key = object["key"] as? String, !key.isEmpty, key.count <= 16, NotifyText.clean(key) == key,
              let modifiers = object["modifiers"] as? [String],
              (loneFunctionKeyCodes.contains(codeNumber.intValue) ? 0...4 : 1...4).contains(modifiers.count),
              Set(modifiers).count == modifiers.count, modifiers.allSatisfy({ modifierNames.contains($0) }) else { return nil }
        return Shortcut(keyCode: codeNumber.intValue, key: key, modifiers: modifierNames.filter { modifiers.contains($0) })
    }

    // MARK: - Meaning

    /// A change that widens what runs after the window closes (needs a native confirm first, EXTRAS §E3.4, T-MB-1).
    func isWidening(from old: ExtrasSettings) -> Bool { onClose == "background" && old.onClose != "background" }

    /// Stage 3 (N2, n1-L3): a change that shows more than before (longer notification previews, chat names in the menu,
    /// Capiz's own windows in the capture picker, photo details kept, a global shortcut turned back on). Page script
    /// may ask for it only right after a real click in the window (no sheet); narrowing changes need nothing.
    func isLoosening(from old: ExtrasSettings) -> Bool {
        let previewRank = ["none": 0, "chat": 1, "short": 2]
        return (previewRank[preview] ?? 0) > (previewRank[old.preview] ?? 0)
            || (menuChatNames && !old.menuChatNames)
            || (captureIncludeStudio && !old.captureIncludeStudio)
            || (!stripPhotoDetails && old.stripPhotoDetails)
            || (quickAskEnabled && !old.quickAskEnabled)
    }

    /// Stage 3 (N2 fix, N2S-2): what `extras.set` from page script may do with the quick-ask shortcut. A global shortcut
    /// takes a key away from every app, so only the native recorder picks a new one (`extras.recordShortcut`, after a
    /// click, stores it natively; the page's following `extras.set` carries the same key: `.unchanged`). From the page
    /// only Reset (back to the default) is taken, and only right after a real click (`.needsClick` otherwise).
    enum PageShortcutChange: Equatable { case unchanged, allowed, needsClick, refused }

    static func pageShortcutChange(from old: Shortcut, to new: Shortcut, clicked: Bool) -> PageShortcutChange {
        func same(_ a: Shortcut, _ b: Shortcut) -> Bool { a.keyCode == b.keyCode && Set(a.modifiers) == Set(b.modifiers) }
        if same(old, new) { return .unchanged }
        guard same(new, Shortcut()) else { return .refused }
        return clicked ? .allowed : .needsClick
    }

    /// `onClose != quit` forces the menu bar icon while the window is closed (in menu bar mode it is the only way back).
    func menuBarIconShown(windowOpen: Bool) -> Bool { windowOpen ? menuBarIcon : (onClose != "quit") }

    func kindEnabled(_ kind: String) -> Bool { notify[NotifyGate.settingKey(kind: kind)] ?? true }

    func dictionary() -> [String: Any] {
        [
            "v": 1,
            "quickAsk": ["enabled": quickAskEnabled, "agent": quickAskAgent,
                         "shortcut": ["keyCode": shortcut.keyCode, "key": shortcut.key, "modifiers": shortcut.modifiers]],
            "lifetime": ["onClose": onClose, "menuBarIcon": menuBarIcon, "menuChatNames": menuChatNames],
            "notifications": (notify as [String: Any]).merging(["preview": preview, "sound": sound, "dockBadge": dockBadge, "mutedUntil": mutedUntil] as [String: Any]) { _, new in new },
            "capture": ["keep": captureKeep, "includeStudio": captureIncludeStudio],
            "drop": ["stripPhotoDetails": stripPhotoDetails],
        ]
    }
}

/// Capiz (Stage 3, N1; EXTRAS §E3.3 + DESIGN-3 §9.3): the page's `app.status` push, validated and bounded.
/// Every field is checked (names via `NotifyRoute.profileName`, ids ≤ 200 without control characters, titles cleaned by
/// `NotifyText.clean` to 48, counts clamped 0-9999, colours `#rrggbb`), unknown keys are dropped, and more than 4
/// pushes per second are ignored. The last valid snapshot is kept for the Chat menu (now) and the menu bar (N2).
struct AppStatusIntake {
    struct ChatFlags: Equatable {
        var running = false, inRoom = false, canAttach = false, canCapture = false, hasAgent = false
    }

    static let maxPerSecond = 4
    static let gatewayValues = ["running", "degraded", "starting", "stopped", "unknown"]
    static let agentStates = ["idle", "working", "new", "waiting", "unavailable"]
    /// DESIGN-3 §3.4: the twelve monogram hue ids.
    static let hues = ["violet", "iris", "azure", "teal", "jade", "lime", "amber", "tangerine", "coral", "rose", "orchid", "graphite"]

    private(set) var snapshot: [String: Any]?
    private(set) var chat: ChatFlags?
    private(set) var accepted = 0
    private(set) var ignored = 0
    private(set) var lastAt: TimeInterval = 0
    private var recent: [TimeInterval] = []

    /// Validates one push. false = ignored (rate limit or not an object); the page's answer is `true` either way.
    @discardableResult
    mutating func accept(_ raw: Any?, now: TimeInterval) -> Bool {
        recent.removeAll { now - $0 >= 1 || $0 > now }
        guard recent.count < Self.maxPerSecond, let body = raw as? [String: Any] else { ignored += 1; return false }
        recent.append(now)
        let clean = Self.validate(body)
        snapshot = clean
        chat = (clean["chat"] as? [String: Bool]).map { flags in
            ChatFlags(running: flags["running"] ?? false, inRoom: flags["inRoom"] ?? false, canAttach: flags["canAttach"] ?? false,
                      canCapture: flags["canCapture"] ?? false, hasAgent: flags["hasAgent"] ?? false)
        }
        accepted += 1
        lastAt = now
        return true
    }

    static func count(_ value: Any?) -> Int? {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(), number.doubleValue.isFinite else { return nil }
        return Int(min(9999, max(0, number.doubleValue.rounded(.down))))
    }

    static func flag(_ value: Any?) -> Bool? {
        guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return nil }
        return number.boolValue
    }

    static func title(_ value: Any?) -> String? {
        guard let text = value as? String else { return nil }
        return NotifyText.cap(NotifyText.redact(NotifyText.clean(String(text.prefix(2000)))).text, 48)
    }

    static func color(_ value: Any?) -> String? {
        guard let text = value as? String, text.count == 7, text.hasPrefix("#"),
              text.dropFirst().unicodeScalars.allSatisfy({ CharacterSet(charactersIn: "0123456789abcdefABCDEF").contains($0) }) else { return nil }
        return text.lowercased()
    }

    static func validate(_ body: [String: Any]) -> [String: Any] {
        var out: [String: Any] = [:]
        if let gateway = body["gateway"] as? String, gatewayValues.contains(gateway) { out["gateway"] = gateway }
        if let agents = body["agents"] as? [Any] {
            out["agents"] = agents.prefix(32).compactMap { item -> [String: Any]? in
                guard let a = item as? [String: Any], let name = NotifyRoute.profileName(a["name"]) else { return nil }
                var agent: [String: Any] = ["name": name, "label": title(a["label"]) ?? name]
                if let hue = a["hue"] as? String, hues.contains(hue) { agent["hue"] = hue }
                if let state = a["state"] as? String, agentStates.contains(state) { agent["state"] = state }
                return agent
            }
        }
        if let current = NotifyRoute.profileName(body["currentAgent"]) { out["currentAgent"] = current }
        func chats(_ key: String, prompts: Bool) {
            guard let list = body[key] as? [Any] else { return }
            out[key] = list.prefix(5).compactMap { item -> [String: Any]? in
                guard let c = item as? [String: Any], let session = NotifyRoute.sessionId(c["sessionId"]) else { return nil }
                var chat: [String: Any] = ["sessionId": session, "title": title(c["title"]) ?? ""]
                if let agent = NotifyRoute.profileName(c["agent"]) { chat["agent"] = agent }
                if prompts { chat["kind"] = (c["kind"] as? String) == "clarify" ? "clarify" : "approval" }
                return chat
            }
        }
        chats("running", prompts: false)
        chats("prompts", prompts: true)
        for key in ["runningCount", "routinesRunning", "promptCount", "inbox"] { if let n = count(body[key]) { out[key] = n } }
        if let readOnly = flag(body["readOnly"]) { out["readOnly"] = readOnly }
        if let zoom = (body["textZoom"] as? NSNumber), CFGetTypeID(zoom) != CFBooleanGetTypeID(), zoom.doubleValue.isFinite {
            out["textZoom"] = min(1.6, max(0.8, zoom.doubleValue))
        }
        if let look = body["appearance"] as? [String: Any] {
            var appearance: [String: Any] = [:]
            if let mode = look["mode"] as? String, ["dark", "light"].contains(mode) { appearance["mode"] = mode }
            for key in ["accent", "background", "signalB"] { if let c = color(look[key]) { appearance[key] = c } }
            out["appearance"] = appearance
        }
        if let rooms = body["rooms"] as? [Any] {
            out["rooms"] = rooms.prefix(8).compactMap { item -> [String: Any]? in
                guard let r = item as? [String: Any], let id = NotifyRoute.sessionId(r["id"]) else { return nil }
                return ["id": id, "name": title(r["name"]) ?? "", "answering": flag(r["answering"]) ?? false]
            }
        }
        if let chat = body["chat"] as? [String: Any] {
            var flags: [String: Bool] = [:]
            for key in ["running", "inRoom", "canAttach", "canCapture", "hasAgent"] { flags[key] = flag(chat[key]) ?? false }
            out["chat"] = flags
        }
        return out
    }

    func stats() -> [String: Any] {
        ["accepted": accepted, "ignored": ignored, "lastAt": lastAt, "snapshot": snapshot ?? NSNull()]
    }
}
