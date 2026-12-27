import AppKit
import Carbon

/// Capiz (Stage 3, N2; EXTRAS §E2.3, §E8.4): the quick-ask global shortcut through Carbon's hot key API, the
/// only API here that reaches outside Capiz's windows. It needs no permission and the handler learns only that hot
/// key 1 ('HSqa') was pressed: no key codes of other typing, no text, no window information (T-QA-1, static S1/S3).
///
/// - Release builds register the shortcut from Settings › Desktop (default ⌃⇧Space) while quick ask is on, and
///   unregister it on change, when it is turned off and when the app quits.
/// - Dev builds never register a real hot key (EXTRAS §E8.4): `hotkey press` in the harness runs `firePressed()`,
///   the same path the Carbon handler takes. Only a dev build the user launched with HS_DEV_REAL_HOTKEY=1 registers,
///   and then ⌃⌥⇧F12 instead, so it can't collide with real use (never set by an automated run).
/// - A key another app holds (`eventHotKeyExistsErr`) is reported as `conflict: "app"`; Settings and the menu say so.
final class HotkeyService {
    static let shared = HotkeyService()

    private var hotKeyRef: EventHotKeyRef?
    private var handlerRef: EventHandlerRef?
    /// Runs on the main thread when the hot key fires (QuickAskController.toggle).
    var onPress: (() -> Void)?
    /// Capiz's own menu key equivalents (AppDelegate fills it from the main menu), refused as quick-ask shortcuts.
    var appShortcuts: () -> [HotkeySpec.Shortcut] = { [] }

    private(set) var enabled = false
    private(set) var registered = false
    private(set) var conflict: String?
    private(set) var shortcut = HotkeySpec.defaultShortcut
    private(set) var warning: String?
    private(set) var presses = 0
    private(set) var lastStatus: OSStatus = 0

    static let signature: OSType = 0x4853_7161   // 'HSqa'
    static let hotKeyNumber: UInt32 = 1

    /// Whether this process registers a real hot key (release builds; a dev build only with HS_DEV_REAL_HOTKEY=1).
    var isReal: Bool { !DevHarness.isEnabled || AppPaths.devEnvironment("HS_DEV_REAL_HOTKEY") == "1" }

    /// (Re)applies the settings: unregisters, then registers the effective shortcut when quick ask is on.
    func apply(_ settings: ExtrasSettings) {
        unregister()
        enabled = settings.quickAskEnabled
        let apps = appShortcuts()
        shortcut = HotkeySpec.effective(settings.shortcut, appShortcuts: apps)
        warning = HotkeySpec.check(shortcut, appShortcuts: apps, systemShortcuts: systemShortcuts()).warning
        conflict = nil
        guard enabled else { return }
        register(shortcut)
    }

    private func register(_ wanted: HotkeySpec.Shortcut) {
        // Dev builds: simulated (the harness's `hotkey press`); a real registration only on the user's own switch.
        guard !DevHarness.isEnabled || AppPaths.devEnvironment("HS_DEV_REAL_HOTKEY") == "1" else {
            registered = true
            return
        }
        let target = DevHarness.isEnabled ? HotkeySpec.devRealShortcut : wanted
        installHandlerIfNeeded()
        let hotKeyID = EventHotKeyID(signature: Self.signature, id: Self.hotKeyNumber)
        var ref: EventHotKeyRef?
        let status = RegisterEventHotKey(UInt32(target.keyCode), HotkeySpec.carbonModifiers(target), hotKeyID,
                                         GetApplicationEventTarget(), 0, &ref)
        lastStatus = status
        if status == noErr, let ref {
            hotKeyRef = ref
            registered = true
            Log.info("quick ask shortcut registered (\(HotkeySpec.display(target)))")
        } else {
            registered = false
            conflict = status == OSStatus(eventHotKeyExistsErr) ? "app" : "system"
            Log.info("quick ask shortcut not registered (\(HotkeySpec.display(target)), status \(status))")
        }
    }

    func unregister() {
        if let ref = hotKeyRef { UnregisterEventHotKey(ref) }
        hotKeyRef = nil
        registered = false
    }

    /// The Carbon handler for kEventHotKeyPressed on the application target (installed once, release paths only).
    private func installHandlerIfNeeded() {
        guard handlerRef == nil else { return }
        var spec = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        let status = InstallEventHandler(GetApplicationEventTarget(), { _, event, _ -> OSStatus in
            var id = EventHotKeyID()
            let read = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                                         MemoryLayout<EventHotKeyID>.size, nil, &id)
            guard read == noErr, id.signature == HotkeyService.signature, id.id == HotkeyService.hotKeyNumber else {
                return OSStatus(eventNotHandledErr)
            }
            DispatchQueue.main.async { HotkeyService.shared.firePressed() }
            return noErr
        }, 1, &spec, nil, &handlerRef)
        if status != noErr { Log.error("quick ask: hot key handler not installed (status \(status))") }
    }

    /// The hot key was pressed (Carbon handler, or the dev harness's `hotkey press`). Opens or hides the panel only:
    /// a press never sends anything (T-QA-7) and never starts Hermes (T-QA-8).
    func firePressed() {
        guard enabled else { return }
        presses += 1
        onPress?()
    }

    /// Enabled macOS shortcuts (for the "macOS uses this shortcut" warning). Release builds only: dev builds read
    /// nothing from the system.
    func systemShortcuts() -> [HotkeySpec.Shortcut] {
        guard !DevHarness.isEnabled else { return [] }
        var unmanaged: Unmanaged<CFArray>?
        guard CopySymbolicHotKeys(&unmanaged) == noErr, let list = unmanaged?.takeRetainedValue() as? [[String: Any]] else { return [] }
        return list.prefix(400).compactMap { entry in
            guard (entry[kHISymbolicHotKeyEnabled as String] as? Bool) ?? false,
                  let code = (entry[kHISymbolicHotKeyCode as String] as? NSNumber)?.intValue,
                  let mask = (entry[kHISymbolicHotKeyModifiers as String] as? NSNumber)?.intValue,
                  let name = HotkeySpec.keyName(keyCode: code) else { return nil }
            return HotkeySpec.Shortcut(keyCode: code, key: name, modifiers: HotkeySpec.modifiers(fromMask: mask))
        }
    }

    /// `extras.get` runtime.hotkey.
    func runtime() -> [String: Any] {
        var out: [String: Any] = [
            "enabled": enabled, "registered": registered, "conflict": conflict ?? NSNull(),
            "display": HotkeySpec.display(shortcut), "spoken": HotkeySpec.spoken(shortcut),
            "shortcut": HotkeySpec.dictionary(shortcut), "real": isReal,
        ]
        if let warning { out["warning"] = warning }
        if conflict == "app" { out["message"] = HotkeySpec.conflictMessage(shortcut) }
        return out
    }

    /// The key shown next to "Ask Hermes…" in the menus ("" when quick ask is off or the key isn't registered).
    var menuDisplay: String { enabled && registered ? HotkeySpec.display(shortcut) : "" }
}
