import AppKit

/// Capiz (Stage 3, N2; EXTRAS §E3, DESIGN-3 §9.3): the menu bar icon and its menu.
///
/// - Release builds show a real status item while `menuBarIconShown` says so (the setting while the window is open;
///   always in menu bar and background modes while it is closed, as the only way back). Dev builds never create one
///   (EXTRAS §E8.4): the same model is read by the harness (`statusmenu`), drawn as a picture (`statusmenushot`) and
///   run item by item (`statusinvoke`). Only a dev build the user launched with HS_DEV_REAL_STATUSITEM=1 shows it.
/// - The menu is rebuilt from `StatusMenuModel` when it opens (`menuNeedsUpdate`); nothing polls. In menu bar mode the
///   header comes from one `gateway.status` check started when the menu opens ("Checking Hermes…" until it answers).
/// - Items run the existing commands after bringing the window forward (`open-session`, `open-page`, `new-chat`,
///   `open-settings {pane:'desktop'}`), the page hooks `openDirectChat` / `openRoom`, the quick-ask panel, or the
///   native Pause notifications setting. An id that opens something must exist in the current model.
final class StatusItemController: NSObject, NSMenuDelegate {
    static let shared = StatusItemController()

    private var statusItem: NSStatusItem?
    private let menu = NSMenu(title: "Capiz")
    private(set) var model = StatusMenuModel()
    /// Menu bar mode: the last native check of Hermes ("running" | "stopped" | …), nil while checking.
    private(set) var restingGateway: String?
    private var checkGeneration = 0
    private(set) var shown = false
    private(set) var lastInvoked: [String: Any] = [:]

    /// Reads Hermes' state through the control socket (AppDelegate: GatewayService.status), for menu bar mode.
    var gatewayCheck: ((@escaping ([String: Any]) -> Void) -> Void)?
    /// Starts Hermes (AppDelegate → NativeBridge's existing start path); only from the Start Hermes item.
    var startHermes: (() -> Void)?

    /// Whether this process shows a real status item (release builds; a dev build only with HS_DEV_REAL_STATUSITEM=1).
    var isReal: Bool { !DevHarness.isEnabled || AppPaths.devEnvironment("HS_DEV_REAL_STATUSITEM") == "1" }

    override init() {
        super.init()
        menu.delegate = self
        menu.autoenablesItems = false
    }

    // MARK: - Visibility and icon

    /// Called when the settings, the window state or `app.status` change.
    func refresh() {
        let lifetime = AppLifetime.shared
        shown = lifetime.windowOpen ? lifetime.settings.menuBarIconShown(windowOpen: true) : lifetime.effectiveOnClose != "quit"
        model = currentModel()
        guard isReal else { return }
        if shown { installItem() } else { removeItem() }
        updateButton()
    }

    private func installItem() {
        guard statusItem == nil else { return }
        guard !DevHarness.isEnabled || AppPaths.devEnvironment("HS_DEV_REAL_STATUSITEM") == "1" else { return }
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.menu = menu
        statusItem = item
        Log.info("menu bar icon shown")
    }

    private func removeItem() {
        guard let item = statusItem else { return }
        NSStatusBar.system.removeStatusItem(item)
        statusItem = nil
        Log.info("menu bar icon removed")
    }

    private func updateButton() {
        guard let item = statusItem else { return }
        // While Capiz runs on after the window closes, the icon is the only way back: it can't be dragged away.
        item.behavior = AppLifetime.shared.effectiveOnClose == "quit" ? [.removalAllowed] : []
        item.button?.image = Self.icon(model.icon)
        item.button?.toolTip = model.tooltip
        item.button?.setAccessibilityLabel(model.tooltip)
    }

    // MARK: - Model

    func currentModel() -> StatusMenuModel {
        let lifetime = AppLifetime.shared
        let settings = lifetime.settings
        var options = StatusMenuModel.Options()
        options.studioOpen = lifetime.pageAlive || lifetime.effectiveOnClose != "menubar" || lifetime.windowOpen
        options.chatNames = settings.menuChatNames
        options.hotkeyDisplay = HotkeyService.shared.menuDisplay
        options.mutedUntil = settings.mutedUntil
        options.nowMs = Date().timeIntervalSince1970 * 1000
        options.readOnly = ReadOnlyGuard.isEnabled
        options.quickAskRunning = QuickAskController.shared.isRunning
        options.restingGateway = restingGateway
        // In menu bar mode the page is gone: no sections from a stale snapshot.
        return StatusMenuModel.build(snapshot: options.studioOpen ? lifetime.status.snapshot : nil, options: options)
    }

    /// The menu is about to open (and the harness's `statusmenu`): in menu bar mode, one fresh check of Hermes.
    func willOpen(completion: (() -> Void)? = nil) {
        let lifetime = AppLifetime.shared
        guard lifetime.effectiveOnClose == "menubar", !lifetime.pageAlive, !lifetime.windowOpen, let gatewayCheck else {
            model = currentModel()
            completion?()
            return
        }
        restingGateway = nil
        model = currentModel()
        checkGeneration += 1
        let generation = checkGeneration
        gatewayCheck { [weak self] doc in
            guard let self, generation == self.checkGeneration else { completion?(); return }
            let state = doc["state"] as? String ?? "unknown"
            self.restingGateway = state == "ready" ? "running" : (state == "stopped" ? "stopped" : (state == "draining" ? "degraded" : "unknown"))
            self.model = self.currentModel()
            self.fill(self.menu, with: self.model.items)   // updated in place while the menu is open
            self.updateButton()
            completion?()
        }
    }

    // MARK: - NSMenuDelegate

    func menuNeedsUpdate(_ menu: NSMenu) {
        guard menu === self.menu else { return }
        model = currentModel()
        fill(menu, with: model.items)
    }

    func menuWillOpen(_ menu: NSMenu) {
        guard menu === self.menu else { return }
        willOpen()
    }

    // MARK: - Building the NSMenu (the real item and the harness picture share this)

    func buildMenu() -> NSMenu {
        let copy = NSMenu(title: "Capiz")
        copy.autoenablesItems = false
        fill(copy, with: model.items)
        return copy
    }

    private func fill(_ target: NSMenu, with items: [StatusMenuModel.Item]) {
        target.removeAllItems()
        for entry in items { target.addItem(menuItem(entry)) }
    }

    private func menuItem(_ entry: StatusMenuModel.Item) -> NSMenuItem {
        switch entry.kind {
        case .separator:
            return .separator()
        case .section:
            return NSMenuItem.sectionHeader(title: entry.title)   // VoiceOver reads it as a header (macOS 14+)
        default:
            let item = NSMenuItem(title: entry.title, action: entry.kind == .item ? #selector(choose(_:)) : nil, keyEquivalent: "")
            item.target = self
            item.representedObject = entry.id
            item.isEnabled = entry.enabled && entry.kind != .header && entry.kind != .note
            item.indentationLevel = entry.indent
            item.state = entry.checked ? .on : .off
            if let key = Self.keyEquivalents[entry.id] {
                item.keyEquivalent = key.key
                item.keyEquivalentModifierMask = key.mask
            } else if entry.id == "ask", !entry.key.isEmpty, let key = Self.menuKey(HotkeyService.shared.shortcut) {
                // Shown next to Ask Hermes… (the global shortcut itself is Carbon's; this only labels it).
                item.keyEquivalent = key.key
                item.keyEquivalentModifierMask = key.mask
            }
            if entry.kind == .submenu {
                let sub = NSMenu(title: entry.title)
                sub.autoenablesItems = false
                for child in entry.children { sub.addItem(menuItem(child)) }
                item.submenu = sub
                item.isEnabled = !entry.children.isEmpty
            }
            return item
        }
    }

    /// Display-only key equivalents (the menu bar menu runs them itself only while it is open).
    private static let keyEquivalents: [String: (key: String, mask: NSEvent.ModifierFlags)] = [
        "new-chat": ("n", [.command]), "open-window": ("0", [.command]), "settings": (",", [.command]), "quit": ("q", [.command]),
    ]

    /// The quick-ask shortcut as a menu key equivalent (letters, digits, Space, Return, Tab, F-keys; nil otherwise).
    static func menuKey(_ shortcut: HotkeySpec.Shortcut) -> (key: String, mask: NSEvent.ModifierFlags)? {
        guard let name = HotkeySpec.keyName(keyCode: shortcut.keyCode) else { return nil }
        var mask: NSEvent.ModifierFlags = []
        if shortcut.modifiers.contains("control") { mask.insert(.control) }
        if shortcut.modifiers.contains("option") { mask.insert(.option) }
        if shortcut.modifiers.contains("shift") { mask.insert(.shift) }
        if shortcut.modifiers.contains("command") { mask.insert(.command) }
        let key: String
        switch name {
        case "Space": key = " "
        case "Return": key = "\r"
        case "Tab": key = "\t"
        default:
            if name.count == 1 { key = name.lowercased() }
            else if name.hasPrefix("F"), let number = Int(name.dropFirst()), (1...20).contains(number),
                    let scalar = UnicodeScalar(NSF1FunctionKey + number - 1) { key = String(Character(scalar)) }
            else { return nil }
        }
        return (key, mask)
    }

    @objc private func choose(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        _ = perform(id)
    }

    // MARK: - Actions

    /// Runs one item (a real menu choice, or the harness's `statusinvoke`). False for an id the model doesn't have,
    /// a disabled item, or an id of an unknown shape.
    @discardableResult
    func perform(_ id: String) -> Bool {
        let current = currentModel()
        model = current
        guard let entry = current.item(id), entry.enabled, entry.kind == .item else {
            lastInvoked = ["id": String(id.prefix(80)), "ok": false]
            return false
        }
        let lifetime = AppLifetime.shared
        let (verb, argument) = Self.split(id)
        var ok = true
        switch verb {
        case "ask":
            QuickAskController.shared.show(source: "menu")
        case "new-chat":
            lifetime.showWindow(activate: true) { controller in controller?.send(command: "new-chat") }
        case "open-session":
            let chats = ((lifetime.status.snapshot?["prompts"] as? [[String: Any]]) ?? []) + ((lifetime.status.snapshot?["running"] as? [[String: Any]]) ?? [])
            let agent = chats.first(where: { ($0["sessionId"] as? String) == argument })?["agent"] as? String
            var payload: [String: Any] = ["sessionId": argument]
            if let agent { payload["profile"] = agent }
            lifetime.showWindow(activate: true) { controller in controller?.send(command: "open-session", payload: payload) }
        case "open-direct":
            lifetime.showWindow(activate: true) { controller in controller?.callPageHook("openDirectChat", arguments: [argument]) }
        case "open-room":
            lifetime.showWindow(activate: true) { controller in controller?.callPageHook("openRoom", arguments: [argument]) }
        case "open-page":
            guard ["inbox", "routines"].contains(argument) else { ok = false; break }
            lifetime.showWindow(activate: true) { controller in controller?.send(command: "open-page", payload: ["page": argument]) }
        case "pause":
            let now = Date().timeIntervalSince1970 * 1000
            let until: Double
            switch argument {
            case "1h": until = (now + 3_600_000).rounded(.down)
            case "tomorrow": until = StatusMenuModel.tomorrowMorning(nowMs: now)
            default: until = 0
            }
            lifetime.updateSettings { $0.mutedUntil = until }
        case "open-window":
            lifetime.showWindow(activate: true, completion: nil)
        case "settings":
            lifetime.showWindow(activate: true) { controller in controller?.send(command: "open-settings", payload: ["pane": "desktop"]) }
        case "quit":
            NSApp.terminate(nil)
        case "start-hermes":
            lifetime.showWindow(activate: true, completion: nil)
            startHermes?()
        default:
            ok = false
        }
        lastInvoked = ["id": String(id.prefix(80)), "verb": verb, "ok": ok, "at": ISO8601DateFormatter().string(from: Date())]
        if ok { Log.info("menu bar item: \(verb)") }
        return ok
    }

    /// "open-session:abc" → ("open-session", "abc"); the argument keeps any later ':'.
    static func split(_ id: String) -> (String, String) {
        guard let colon = id.firstIndex(of: ":") else { return (id, "") }
        return (String(id[..<colon]), String(id[id.index(after: colon)...]))
    }

    /// `extras.get` runtime.statusItem.
    func runtime() -> [String: Any] { ["shown": shown, "real": isReal, "icon": model.icon.rawValue] }

    // MARK: - Icon (Capiz's own mark as a template image, four states; no animation)

    static func icon(_ state: StatusMenuModel.Icon) -> NSImage {
        let image = NSImage(size: NSSize(width: 18, height: 18), flipped: true) { bounds in
            // The mark of the app icon (tools/art/generate_art.py, mark_window) set on half points, so that every line
            // is whole pixels on a Retina screen: a window with the shell panel and its two panes at the left and the sun
            // rising over the horizon at the right. Outer edges sit on whole points for a 1x screen.
            let line: CGFloat = 1.5
            let window = NSRect(x: 1, y: 1, width: 16, height: 16)
            let mark = NSBezierPath(roundedRect: window, xRadius: 4, yRadius: 4)
            mark.append(NSBezierPath(roundedRect: window.insetBy(dx: line, dy: line), xRadius: 2.5, yRadius: 2.5).reversed)
            mark.appendRect(NSRect(x: 6, y: 2, width: line, height: 14))
            mark.appendRect(NSRect(x: 2, y: 7.5, width: 4.5, height: line))
            let sunrise = NSBezierPath() // one outline, the same way round as the rectangles, so that no seam can show
            sunrise.move(to: NSPoint(x: 7, y: 9.5)); sunrise.line(to: NSPoint(x: 8.5, y: 9.5))
            sunrise.appendArc(withCenter: NSPoint(x: 11.5, y: 9.5), radius: 3, startAngle: 180, endAngle: 360)
            sunrise.line(to: NSPoint(x: 16, y: 9.5)); sunrise.line(to: NSPoint(x: 16, y: 11)); sunrise.line(to: NSPoint(x: 7, y: 11))
            sunrise.close()
            mark.append(sunrise)

            // What is cut out of the mark: a clear edge around the ring or dot in the corner, or beside the slash.
            let badge = NSRect(x: 12, y: 12, width: 6, height: 6)
            let slash = NSBezierPath()
            slash.move(to: NSPoint(x: 2, y: 2)); slash.line(to: NSPoint(x: 16, y: 16))
            slash.lineWidth = line; slash.lineCapStyle = .round
            let clear = NSBezierPath(rect: bounds)
            clear.windingRule = .evenOdd
            switch state {
            case .ready: break
            case .working, .needsYou: clear.appendOval(in: badge.insetBy(dx: -line, dy: -line))
            case .notRunning:
                clear.move(to: NSPoint(x: 1, y: -1)); clear.line(to: NSPoint(x: 19, y: 17))
                clear.line(to: NSPoint(x: 17, y: 19)); clear.line(to: NSPoint(x: -1, y: 1)); clear.close()
            }

            NSGraphicsContext.saveGraphicsState()
            clear.addClip()
            NSColor.black.withAlphaComponent(state == .notRunning ? 0.45 : 1).set()
            mark.fill()
            if state == .ready { // in the other states the ring, the dot or the slash runs through this place
                NSBezierPath(roundedRect: NSRect(x: 9.5, y: 12.5, width: 4, height: line), xRadius: line / 2, yRadius: line / 2).fill()
            }
            NSGraphicsContext.restoreGraphicsState()

            NSColor.black.set()
            switch state {
            case .ready: break
            case .working:
                let ring = NSBezierPath(ovalIn: badge.insetBy(dx: line / 2, dy: line / 2))
                ring.lineWidth = line
                ring.stroke()
            case .needsYou: NSBezierPath(ovalIn: badge).fill()
            case .notRunning: slash.stroke()
            }
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = "Capiz"
        return image
    }
}
