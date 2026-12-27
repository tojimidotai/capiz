import Foundation

/// Capiz (Stage 3, N2; EXTRAS §E3.2-E3.5, DESIGN-3 §9.3): the menu bar icon's menu, built from the page's last
/// validated `app.status` snapshot (AppStatusIntake), the close mode and the settings. No timers and no polling: the
/// controller rebuilds it when the menu opens.
///
/// - Every title is cleaned again (`NotifyText.clean`, ≤ 48) even though the intake already cleaned it.
/// - Ids that open something come only from the snapshot (`open-session:<id>`, `open-direct:<agent>`,
///   `open-room:<id>`); the controller checks an id against the model before acting on it.
/// - "Needs you" and "Running now" show at most 5 chats; Direct chats ▸ and Rooms ▸ at most 8 entries.
/// - "Show chat names in the menu" off: counts only ("1 reply running", "3 agents"), no chat or room names.
/// - Menu bar mode (window closed, web view released): the resting variant, no sections or submenus.
///
/// Pure (Foundation + NotifyText): unit-tested in `tests/stage3/s3-native2/tests/swift`.
struct StatusMenuModel: Equatable {
    enum Kind: String { case item, header, note, separator, section, submenu }
    enum Icon: String { case ready, working, needsYou = "needs-you", notRunning = "not-running" }

    struct Item: Equatable {
        var id: String
        var title: String
        var kind: Kind = .item
        var enabled = true
        var key = ""                 // key equivalent display only ("⌘N"); the controller sets the real one
        var children: [Item] = []
        var checked = false
        var indent = 0

        func dictionary() -> [String: Any] {
            var out: [String: Any] = ["id": id, "title": title, "kind": kind.rawValue, "enabled": enabled]
            if !key.isEmpty { out["key"] = key }
            if checked { out["checked"] = true }
            if indent > 0 { out["indent"] = indent }
            if !children.isEmpty { out["children"] = children.map { $0.dictionary() } }
            return out
        }
    }

    struct Options {
        /// false = menu bar mode (the window is closed and the page released): the resting variant.
        var studioOpen = true
        var chatNames = true
        var hotkeyDisplay = ""           // "" = no key shown (disabled or not registered)
        var mutedUntil: Double = 0       // ms since 1970
        var nowMs: Double = 0
        var readOnly = false
        var quickAskRunning = false
        /// Menu bar mode: the native check of Hermes (nil = still checking).
        var restingGateway: String?
    }

    static let titleCap = 48
    static let chatCap = 5
    static let submenuCap = 8

    var items: [Item] = []
    var icon: Icon = .ready
    var tooltip = "Capiz"

    // MARK: - Build

    static func build(snapshot: [String: Any]?, options o: Options) -> StatusMenuModel {
        var model = StatusMenuModel()
        let s = snapshot ?? [:]
        let gateway = o.studioOpen ? (s["gateway"] as? String ?? "unknown") : (o.restingGateway ?? "checking")
        let readOnly = o.readOnly || (s["readOnly"] as? Bool ?? false)
        let agents = (s["agents"] as? [[String: Any]] ?? [])
        var items: [Item] = []

        // Header (disabled): "● Hermes is running · default, juniper".
        var header = headerTitle(gateway: gateway)
        if o.studioOpen, gateway == "running" || gateway == "degraded", !agents.isEmpty {
            let labels = agents.prefix(3).map { clean($0["label"] as? String ?? $0["name"] as? String ?? "") }.filter { !$0.isEmpty }
            if !labels.isEmpty {
                header += " · " + labels.joined(separator: ", ") + (agents.count > 3 ? " +\(agents.count - 3)" : "")
            }
        }
        items.append(Item(id: "header", title: clean(header, max: 72), kind: .header, enabled: false))
        if readOnly { items.append(Item(id: "readonly-note", title: "Read-only test", kind: .note, enabled: false)) }
        if !o.studioOpen, o.restingGateway != nil {
            items.append(Item(id: "checked-note", title: "Checked just now, when you opened this menu.", kind: .note, enabled: false))
        }
        items.append(Item(id: "sep-1", title: "", kind: .separator, enabled: false))
        items.append(Item(id: "ask", title: "Ask Hermes…", key: o.hotkeyDisplay))
        items.append(Item(id: "new-chat", title: "New chat", key: "⌘N"))
        if gateway == "stopped" && !readOnly { items.append(Item(id: "start-hermes", title: "Start Hermes")) }

        if o.studioOpen {
            let prompts = (s["prompts"] as? [[String: Any]] ?? [])
            let promptCount = max(count(s["promptCount"]), prompts.count)
            let running = (s["running"] as? [[String: Any]] ?? [])
            let runningCount = max(count(s["runningCount"]), running.count)
            let routines = count(s["routinesRunning"])
            var section: [Item] = []
            if promptCount > 0 {
                section.append(Item(id: "section-needs-you", title: "Needs you", kind: .section, enabled: false))
                if o.chatNames {
                    for chat in prompts.prefix(chatCap) {
                        guard let id = chat["sessionId"] as? String, !id.isEmpty else { continue }
                        section.append(Item(id: "open-session:\(id)", title: "● " + chatLine(chat, agents: agents), indent: 1))
                    }
                    if promptCount > min(prompts.count, chatCap) {
                        section.append(Item(id: "more-prompts", title: "\(promptCount - min(prompts.count, chatCap)) more", kind: .note, enabled: false, indent: 1))
                    }
                } else {
                    section.append(Item(id: "count-prompts", title: plural(promptCount, "chat needs you", "chats need you"), kind: .note, enabled: false, indent: 1))
                }
            }
            if runningCount > 0 || routines > 0 {
                section.append(Item(id: "section-running", title: "Running now", kind: .section, enabled: false))
                if runningCount > 0 {
                    if o.chatNames {
                        for chat in running.prefix(chatCap) {
                            guard let id = chat["sessionId"] as? String, !id.isEmpty else { continue }
                            section.append(Item(id: "open-session:\(id)", title: chatLine(chat, agents: agents, agentFirst: false), indent: 1))
                        }
                        if runningCount > min(running.count, chatCap) {
                            section.append(Item(id: "more-running", title: "\(runningCount - min(running.count, chatCap)) more", kind: .note, enabled: false, indent: 1))
                        }
                    } else {
                        section.append(Item(id: "count-running", title: plural(runningCount, "reply running", "replies running"), kind: .note, enabled: false, indent: 1))
                    }
                }
                if routines > 0 {
                    section.append(Item(id: "open-page:routines", title: plural(routines, "routine running", "routines running"), indent: 1))
                }
            }
            if !section.isEmpty {
                items.append(Item(id: "sep-2", title: "", kind: .separator, enabled: false))
                items += section
            }

            // Direct chats ▸ and Rooms ▸ (DESIGN-3 §9.3): while Capiz is open and the page sends the shelf model
            // (agents with a state word: chat-core sends states only while "Show direct chats in the sidebar" is on).
            let shelf = agents.filter { $0["state"] is String }
            let rooms = (s["rooms"] as? [[String: Any]] ?? [])
            var team: [Item] = []
            if !shelf.isEmpty {
                if o.chatNames {
                    let children = shelf.prefix(submenuCap).map { agent -> Item in
                        let name = agent["name"] as? String ?? ""
                        let label = clean(agent["label"] as? String ?? name)
                        let state = agent["state"] as? String ?? "idle"
                        let word = stateWord(state)
                        return Item(id: "open-direct:\(name)", title: word.isEmpty ? label : "\(label) · \(word)", enabled: state != "unavailable")
                    }
                    team.append(Item(id: "direct-chats", title: "Direct chats", kind: .submenu, children: children))
                } else {
                    team.append(Item(id: "count-agents", title: plural(shelf.count, "agent", "agents"), kind: .note, enabled: false))
                }
            }
            if !rooms.isEmpty {
                if o.chatNames {
                    let children = rooms.prefix(submenuCap).compactMap { room -> Item? in
                        guard let id = room["id"] as? String, !id.isEmpty else { return nil }
                        let name = clean(room["name"] as? String ?? "")
                        let title = name.isEmpty ? "Room" : name
                        return Item(id: "open-room:\(id)", title: (room["answering"] as? Bool ?? false) ? "\(title) · answering" : title)
                    }
                    team.append(Item(id: "rooms", title: "Rooms", kind: .submenu, children: children))
                } else {
                    team.append(Item(id: "count-rooms", title: plural(rooms.count, "room", "rooms"), kind: .note, enabled: false))
                }
            }
            items.append(Item(id: "sep-3", title: "", kind: .separator, enabled: false))
            items += team
            let inbox = count(s["inbox"])
            items.append(Item(id: "open-page:inbox", title: inbox > 0 ? "Inbox · \(inbox) new" : "Inbox"))
            let muted = o.mutedUntil > o.nowMs
            items.append(Item(id: "pause", title: muted ? "Notifications paused" : "Pause notifications", kind: .submenu, children: [
                Item(id: "pause:1h", title: "For 1 hour"),
                Item(id: "pause:tomorrow", title: "Until tomorrow"),
                Item(id: "pause:resume", title: "Resume", enabled: muted),
            ]))
        } else {
            items.append(Item(id: "sep-2", title: "", kind: .separator, enabled: false))
            items.append(Item(id: "resting-note", title: "Capiz is resting. Chats and routines aren’t watched until you open it.", kind: .note, enabled: false))
        }

        items.append(Item(id: "sep-4", title: "", kind: .separator, enabled: false))
        items.append(Item(id: "open-window", title: "Open Capiz", key: "⌘0"))
        items.append(Item(id: "settings", title: "Settings…", key: "⌘,"))
        items.append(Item(id: "quit", title: "Quit Capiz", key: "⌘Q"))
        items.append(Item(id: "quit-note", title: "Hermes keeps running for chat apps and routines.", kind: .note, enabled: false))
        model.items = items

        // Icon and the accessibility label / tooltip.
        let promptCount = o.studioOpen ? max(count(s["promptCount"]), (s["prompts"] as? [Any])?.count ?? 0) : 0
        let runningCount = o.studioOpen ? max(count(s["runningCount"]), (s["running"] as? [Any])?.count ?? 0) : 0
        let routines = o.studioOpen ? count(s["routinesRunning"]) : 0
        if gateway == "stopped" {
            model.icon = .notRunning
            model.tooltip = "Capiz, Hermes isn’t running"
        } else if promptCount > 0 {
            model.icon = .needsYou
        } else if runningCount > 0 || routines > 0 || o.quickAskRunning {
            model.icon = .working
        }
        if gateway != "stopped" {
            var parts: [String] = []
            if promptCount > 0 { parts.append("\(promptCount) needs you") }
            if runningCount > 0 { parts.append(plural(runningCount, "reply running", "replies running")) }
            if routines > 0 { parts.append(plural(routines, "routine running", "routines running")) }
            if !o.studioOpen { parts.append("resting") }
            model.tooltip = (["Capiz"] + parts).joined(separator: ", ")
        }
        return model
    }

    static func headerTitle(gateway: String) -> String {
        switch gateway {
        case "running": return "● Hermes is running"
        case "degraded": return "● Hermes is having trouble"
        case "starting": return "◌ Hermes is starting…"
        case "stopped": return "◌ Hermes isn’t running"
        case "checking": return "◌ Checking Hermes…"
        default: return "◌ Capiz can’t tell whether Hermes is running"
        }
    }

    static func stateWord(_ state: String) -> String {
        switch state {
        case "working": return "working"
        case "new": return "new reply"
        case "waiting": return "waiting for you"
        case "unavailable": return "unavailable"
        default: return ""
        }
    }

    static func chatLine(_ chat: [String: Any], agents: [[String: Any]], agentFirst: Bool = true) -> String {
        let title = clean(chat["title"] as? String ?? "")
        let shown = title.isEmpty ? "Untitled chat" : title
        guard let agent = chat["agent"] as? String, !agent.isEmpty else { return shown }
        let label = clean(agents.first(where: { ($0["name"] as? String) == agent })?["label"] as? String ?? agent)
        return clean(agentFirst ? "\(label) · \(shown)" : "\(shown) · \(label)", max: titleCap + 20)
    }

    static func clean(_ text: String, max: Int = titleCap) -> String { NotifyText.clean(String(text.prefix(400)), max: max) }

    static func count(_ value: Any?) -> Int { (value as? Int) ?? AppStatusIntake.count(value) ?? 0 }

    static func plural(_ n: Int, _ one: String, _ other: String) -> String { "\(n) \(n == 1 ? one : other)" }

    // MARK: - Lookup

    /// The item with `id`, searched in submenus too (ids that open something must exist in the model).
    func item(_ id: String) -> Item? {
        func find(_ list: [Item]) -> Item? {
            for entry in list {
                if entry.id == id { return entry }
                if let hit = find(entry.children) { return hit }
            }
            return nil
        }
        return find(items)
    }

    func dictionary() -> [String: Any] {
        ["items": items.map { $0.dictionary() }, "icon": icon.rawValue, "tooltip": tooltip]
    }

    /// "Until tomorrow": 8:00 the next morning in the given calendar (ms since 1970).
    static func tomorrowMorning(nowMs: Double, calendar: Calendar = .current) -> Double {
        let now = Date(timeIntervalSince1970: nowMs / 1000)
        let start = calendar.startOfDay(for: now)
        let next = calendar.date(byAdding: .day, value: 1, to: start) ?? now.addingTimeInterval(86_400)
        let morning = calendar.date(byAdding: .hour, value: 8, to: next) ?? next
        return (morning.timeIntervalSince1970 * 1000).rounded(.down)
    }
}
