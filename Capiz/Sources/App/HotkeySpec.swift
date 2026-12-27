import Foundation

/// Capiz (Stage 3, N2; EXTRAS §E2.3): the quick-ask shortcut model. Key names and display strings, the rules a
/// shortcut must follow, the refused list and the warnings.
///
/// - A shortcut needs ⌘ or ⌃ (⌥-only, ⇧-only and ⌥⇧ combinations type characters), or it is a lone F13-F19.
/// - Refused outright: macOS' own keys (⌘Q, ⌘W, ⌘H, ⌘M, ⌘Tab, ⌘`, ⌘Space, ⌃Space, ⌃⌘Q, ⌥⌘Esc, ⇧⌘3/4/5/6, ⌃⌘Space …)
///   and every key equivalent of Capiz's own menus (passed in as `appShortcuts`, plus a fixed list for safety).
/// - Warned (allowed): any ⌃⌥ combination (VoiceOver's modifier) and a combination macOS lists as an enabled system
///   shortcut (passed in as `systemShortcuts`; read by HotkeyService in release builds).
///
/// Pure (Foundation only): unit-tested in `tests/stage3/s3-native2/tests/swift`.
enum HotkeySpec {
    typealias Shortcut = ExtrasSettings.Shortcut

    /// The default (DESIGN-3 Q5, EXTRAS §E2.3): ⌃⇧Space.
    static let defaultShortcut = Shortcut(keyCode: 49, key: "Space", modifiers: ["control", "shift"])
    /// What a dev build registers when the user sets HS_DEV_REAL_HOTKEY=1 (never collides with real use): ⌃⌥⇧F12.
    static let devRealShortcut = Shortcut(keyCode: 111, key: "F12", modifiers: ["control", "option", "shift"])

    /// F13-F19 virtual key codes: the only keys allowed without a modifier.
    static let loneFunctionKeyCodes: Set<Int> = [105, 107, 113, 106, 64, 79, 80]

    /// Virtual key code → canonical key name (ANSI layout names, as Carbon's kVK_* constants).
    static let keyNames: [Int: String] = {
        var names: [Int: String] = [
            0: "A", 1: "S", 2: "D", 3: "F", 4: "H", 5: "G", 6: "Z", 7: "X", 8: "C", 9: "V", 11: "B", 12: "Q", 13: "W",
            14: "E", 15: "R", 16: "Y", 17: "T", 18: "1", 19: "2", 20: "3", 21: "4", 22: "6", 23: "5", 24: "=", 25: "9",
            26: "7", 27: "-", 28: "8", 29: "0", 30: "]", 31: "O", 32: "U", 33: "[", 34: "I", 35: "P", 36: "Return",
            37: "L", 38: "J", 39: "'", 40: "K", 41: ";", 42: "\\", 43: ",", 44: "/", 45: "N", 46: "M", 47: ".",
            48: "Tab", 49: "Space", 50: "`", 51: "Delete", 53: "Esc", 114: "Help", 115: "Home", 116: "PageUp",
            117: "ForwardDelete", 119: "End", 121: "PageDown", 123: "Left", 124: "Right", 125: "Down", 126: "Up",
        ]
        let functionKeys: [(Int, Int)] = [(122, 1), (120, 2), (99, 3), (118, 4), (96, 5), (97, 6), (98, 7), (100, 8),
                                          (101, 9), (109, 10), (103, 11), (111, 12), (105, 13), (107, 14), (113, 15),
                                          (106, 16), (64, 17), (79, 18), (80, 19), (90, 20)]
        for (code, number) in functionKeys { names[code] = "F\(number)" }
        return names
    }()

    static let keySymbols: [String: String] = [
        "Return": "↩", "Tab": "⇥", "Delete": "⌫", "Esc": "⎋", "ForwardDelete": "⌦", "Left": "←", "Right": "→",
        "Down": "↓", "Up": "↑", "PageUp": "⇞", "PageDown": "⇟", "Home": "↖", "End": "↘",
    ]

    static let modifierOrder = ["control", "option", "shift", "command"]
    static let modifierSymbols = ["control": "⌃", "option": "⌥", "shift": "⇧", "command": "⌘"]
    static let modifierWords = ["control": "Control", "option": "Option", "shift": "Shift", "command": "Command"]

    // MARK: - Names and display

    static func keyName(keyCode: Int) -> String? { keyNames[keyCode] }

    static func isLoneFunctionKey(_ keyCode: Int) -> Bool { loneFunctionKeyCodes.contains(keyCode) }

    /// The shortcut with its key name re-derived from the key code (the page's `key` is never trusted) and the
    /// modifiers in macOS order; nil for an unknown key code or modifier.
    static func normalized(_ shortcut: Shortcut) -> Shortcut? {
        guard let name = keyName(keyCode: shortcut.keyCode),
              shortcut.modifiers.allSatisfy({ modifierOrder.contains($0) }),
              Set(shortcut.modifiers).count == shortcut.modifiers.count else { return nil }
        return Shortcut(keyCode: shortcut.keyCode, key: name, modifiers: modifierOrder.filter { shortcut.modifiers.contains($0) })
    }

    /// "⌃⇧Space", "⌘⇧K" is shown as "⇧⌘K" (macOS order ⌃⌥⇧⌘), "F13".
    static func display(_ shortcut: Shortcut) -> String {
        let name = keyName(keyCode: shortcut.keyCode) ?? shortcut.key
        let mods = modifierOrder.filter { shortcut.modifiers.contains($0) }.compactMap { modifierSymbols[$0] }.joined()
        return mods + (keySymbols[name] ?? name)
    }

    /// For VoiceOver: "Control-Shift-Space".
    static func spoken(_ shortcut: Shortcut) -> String {
        let name = keyName(keyCode: shortcut.keyCode) ?? shortcut.key
        let words = modifierOrder.filter { shortcut.modifiers.contains($0) }.compactMap { modifierWords[$0] }
        return (words + [name]).joined(separator: "-")
    }

    /// Carbon modifier mask (cmdKey 0x100, shiftKey 0x200, optionKey 0x800, controlKey 0x1000).
    static func carbonModifiers(_ shortcut: Shortcut) -> UInt32 {
        var mask: UInt32 = 0
        if shortcut.modifiers.contains("command") { mask |= 0x100 }
        if shortcut.modifiers.contains("shift") { mask |= 0x200 }
        if shortcut.modifiers.contains("option") { mask |= 0x800 }
        if shortcut.modifiers.contains("control") { mask |= 0x1000 }
        return mask
    }

    /// Modifier names from a Carbon mask, or from NSEvent-style flags (command 1<<20, shift 1<<17, option 1<<19,
    /// control 1<<18) when the value is larger than 16 bits (symbolic hot key lists use either form).
    static func modifiers(fromMask mask: Int) -> [String] {
        var out: [String] = []
        if mask > 0xFFFF {
            if mask & (1 << 18) != 0 { out.append("control") }
            if mask & (1 << 19) != 0 { out.append("option") }
            if mask & (1 << 17) != 0 { out.append("shift") }
            if mask & (1 << 20) != 0 { out.append("command") }
        } else {
            if mask & 0x1000 != 0 { out.append("control") }
            if mask & 0x800 != 0 { out.append("option") }
            if mask & 0x200 != 0 { out.append("shift") }
            if mask & 0x100 != 0 { out.append("command") }
        }
        return out
    }

    /// A menu key equivalent ("n" with ⌘, "N" = ⇧, "," …) as a shortcut, for the list of Capiz's own keys.
    static func shortcut(menuKey: String, command: Bool, shift: Bool, option: Bool, control: Bool) -> Shortcut? {
        guard menuKey.count == 1, let scalar = menuKey.unicodeScalars.first else { return nil }
        let upper = menuKey.uppercased()
        var shifted = shift
        if CharacterSet.uppercaseLetters.contains(scalar) { shifted = true }
        let lookup: String
        switch menuKey {
        case " ": lookup = "Space"
        case "\r": lookup = "Return"
        case "\t": lookup = "Tab"
        case "\u{1b}": lookup = "Esc"
        case "+": lookup = "="; shifted = true
        default: lookup = upper
        }
        guard let code = keyNames.first(where: { $0.value == lookup })?.key else { return nil }
        var mods: [String] = []
        if control { mods.append("control") }
        if option { mods.append("option") }
        if shifted { mods.append("shift") }
        if command { mods.append("command") }
        return Shortcut(keyCode: code, key: lookup, modifiers: mods)
    }

    // MARK: - Rules

    struct Check: Equatable {
        /// nil = allowed.
        var refused: String?
        /// "needs-modifier" | "reserved" | "studio" | "unknown-key"
        var code: String?
        /// Shown under the shortcut in Settings (allowed, with a note).
        var warning: String?
        var ok: Bool { refused == nil }
    }

    private static func s(_ keyCode: Int, _ mods: [String]) -> Shortcut {
        Shortcut(keyCode: keyCode, key: keyName(keyCode: keyCode) ?? "", modifiers: modifierOrder.filter { mods.contains($0) })
    }

    /// macOS keys a quick-ask shortcut may never take (EXTRAS §E2.3).
    static let reserved: [Shortcut] = [
        s(12, ["command"]), s(13, ["command"]), s(4, ["command"]), s(46, ["command"]),          // ⌘Q ⌘W ⌘H ⌘M
        s(48, ["command"]), s(48, ["command", "shift"]),                                         // ⌘Tab ⇧⌘Tab
        s(50, ["command"]), s(50, ["command", "shift"]),                                         // ⌘` ⇧⌘`
        s(49, ["command"]), s(49, ["control"]), s(49, ["control", "command"]),                   // ⌘Space ⌃Space ⌃⌘Space
        s(49, ["option", "command"]), s(49, ["control", "option"]),                              // ⌥⌘Space ⌃⌥Space
        s(12, ["control", "command"]), s(53, ["option", "command"]),                             // ⌃⌘Q ⌥⌘Esc
        s(20, ["shift", "command"]), s(21, ["shift", "command"]), s(23, ["shift", "command"]), s(22, ["shift", "command"]), // ⇧⌘3-6
        s(3, ["control", "command"]),                                                            // ⌃⌘F full screen
    ]

    /// Capiz's own menu keys as of Stage 3, used besides the live menu list (EXTRAS §E2.3 + DESIGN-3 §7.11).
    static let studioKeys: [Shortcut] = {
        var list: [Shortcut] = [
            s(45, ["command"]), s(40, ["command"]), s(37, ["command"]), s(43, ["command"]), s(33, ["command"]),   // ⌘N ⌘K ⌘L ⌘, ⌘[
            s(15, ["command"]), s(1, ["control", "command"]), s(15, ["shift", "command"]), s(29, ["command"]),    // ⌘R ⌃⌘S ⇧⌘R ⌘0
            s(24, ["command"]), s(24, ["shift", "command"]), s(27, ["command"]),                                  // ⌘= ⌘+ ⌘-
            s(45, ["shift", "command"]), s(45, ["option", "command"]), s(38, ["command"]),                        // ⇧⌘N ⌥⌘N ⌘J
            s(1, ["shift", "command"]), s(46, ["shift", "command"]), s(44, ["command"]), s(2, ["shift", "command"]), // ⇧⌘S ⇧⌘M ⌘/ ⇧⌘D
            s(47, ["command"]), s(34, ["control", "command"]), s(0, ["shift", "command"]),                        // ⌘. ⌃⌘I ⇧⌘A
        ]
        for code in [18, 19, 20, 21, 23, 22, 26, 28, 25] { list.append(s(code, ["command"])) }               // ⌘1-9
        return list
    }()

    static let voiceOverWarning = "VoiceOver uses Control-Option. Pick another shortcut if you use VoiceOver."
    static let systemWarning = "macOS uses this shortcut for one of its own features. It may not reach Capiz."

    private static func same(_ a: Shortcut, _ b: Shortcut) -> Bool {
        a.keyCode == b.keyCode && Set(a.modifiers) == Set(b.modifiers)
    }

    /// Whether `shortcut` may be the quick-ask shortcut, with the refusal reason or a warning.
    static func check(_ shortcut: Shortcut, appShortcuts: [Shortcut] = [], systemShortcuts: [Shortcut] = []) -> Check {
        guard let s = normalized(shortcut) else {
            return Check(refused: "That key can’t be used for a shortcut.", code: "unknown-key", warning: nil)
        }
        let mods = Set(s.modifiers)
        let hasCommandOrControl = mods.contains("command") || mods.contains("control")
        if !hasCommandOrControl && !(mods.isEmpty && isLoneFunctionKey(s.keyCode)) {
            return Check(refused: "Use Command or Control with another key (or F13 to F19 on its own).", code: "needs-modifier", warning: nil)
        }
        if reserved.contains(where: { same($0, s) }) {
            return Check(refused: "macOS needs \(display(s)) for itself. Choose another shortcut.", code: "reserved", warning: nil)
        }
        if (studioKeys + appShortcuts).contains(where: { same($0, s) }) {
            return Check(refused: "Capiz already uses \(display(s)) in its menus. Choose another shortcut.", code: "studio", warning: nil)
        }
        if mods.contains("control") && mods.contains("option") {
            return Check(refused: nil, code: nil, warning: voiceOverWarning)
        }
        if systemShortcuts.contains(where: { same($0, s) }) {
            return Check(refused: nil, code: nil, warning: systemWarning)
        }
        return Check(refused: nil, code: nil, warning: nil)
    }

    /// The shortcut to register: the stored one when it passes the rules, else the default.
    static func effective(_ stored: Shortcut, appShortcuts: [Shortcut] = []) -> Shortcut {
        guard let s = normalized(stored), check(s, appShortcuts: appShortcuts).ok else { return defaultShortcut }
        return s
    }

    /// The copy Settings and the menu use when another app holds the key (EXTRAS §E2.3).
    static func conflictMessage(_ shortcut: Shortcut) -> String {
        "Another app already uses \(display(shortcut)). Choose another shortcut."
    }

    static func dictionary(_ s: Shortcut) -> [String: Any] {
        ["keyCode": s.keyCode, "key": s.key, "modifiers": s.modifiers]
    }
}
