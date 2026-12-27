import AppKit
import WebKit

/// The menu of the right mouse button as WebKit makes it, and what `ChatWebView` leaves of it. It is emptied before it could open on a screen.
@MainActor private enum Menus {
    static var made: [String] = [], left: [String] = []
    static func name(_ item: NSMenuItem) -> String {
        if item.isSeparatorItem { return "-" }
        let name = item.identifier?.rawValue ?? ""
        return name.hasPrefix("WKMenuItemIdentifier") ? String(name.dropFirst(20)) : "\(item.tag)"
    }
    static func watch() {
        let name = #selector(NSView.willOpenMenu(_:with:))
        guard let method = class_getInstanceMethod(ChatWebView.self, name) else { return check(false, "no such method") }
        typealias Open = @convention(c) (NSView, Selector, NSMenu, NSEvent) -> Void
        let own = unsafeBitCast(method_getImplementation(method), to: Open.self)
        let block: @convention(block) (NSView, NSMenu, NSEvent) -> Void = { view, menu, event in
            made = menu.items.map(Menus.name)
            own(view, name, menu, event)
            left = menu.items.map(Menus.name)
            menu.removeAllItems()
        }
        method_setImplementation(method, imp_implementationWithBlock(block))
    }
}

@MainActor func menu() async {
    Menus.watch()
    let full = "position:fixed;inset:0;width:100%;height:100%;"
    // Only two: after a menu like the second one WebKit makes no more of them in a program that is never in front.
    for (what, html, script, bad, good) in [
        ("a link", "<a href='http://127.0.0.1:51999/link' style='\(full)display:block'>source</a>", "", ["OpenLink", "OpenLinkInNewWindow", "DownloadLinkedFile", "ShareMenu"], ["CopyLink"]),
        ("a field", "<textarea spellcheck=false style='\(full)font-size:120px'>deposit deposit deposit deposit deposit</textarea>", "const field = document.querySelector('textarea'); field.focus(); field.select()",
         ["SearchWeb", "Translate", "WritingTools", "ShareMenu", "SpeechMenu"], ["LookUp", "-", "13", "Copy", "Paste", "-", "SpellingMenu"])] {
        let scene = Scene(), id = await scene.chat("Hello"), web = await scene.open(id), window = scene.windows.window(id)!
        (Menus.made, Menus.left) = ([], [])
        _ = await js(web, "document.body.innerHTML = html; \(script)", ["html": html])
        await seconds(0.3)
        web.rightMouseDown(with: NSEvent.mouseEvent(with: .rightMouseDown, location: NSPoint(x: 200, y: 400), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime,
                                                    windowNumber: window.windowNumber, context: nil, eventNumber: 1, clickCount: 1, pressure: 1)!)
        await until(9) { !Menus.made.isEmpty }
        check(!Set(bad).isDisjoint(with: Menus.made), "\(what): WebKit offers more than we want: \(Menus.made)")
        same(Menus.left, good, "\(what): what is left")
        scene.windows.closeAll()
    }

    // All that WebKit has a name for, and what a later macOS may add.
    let menu = NSMenu(), stays = ["Copy", "CopyLink", "CopyImage", "Paste", "LookUp", "SpellingMenu"]
    func add(_ title: String, _ name: String?, _ tag: Int = 0) { let item = NSMenuItem(title: title, action: nil, keyEquivalent: ""); item.tag = tag; item.identifier = name.map { .init($0) }; menu.addItem(item) }
    let goes = ["AddHighlightToCurrentQuickNote", "AddHighlightToNewQuickNote", "CopyLinkWithHighlight", "CopyMediaLink", "CopySubject", "DownloadImage", "DownloadLinkedFile", "DownloadMedia", "GoBack", "GoForward", "InspectElement", "OpenFrameInNewWindow",
                "OpenImageInNewWindow", "OpenLink", "OpenLinkInNewWindow", "OpenMediaInNewWindow", "Proofread", "Reload", "RevealImage", "Rewrite", "SearchWeb", "ShareMenu", "SpeechMenu", "SubstitutionsMenu", "Summarize", "ToggleFullScreen",
                "TogglePictureInPicture", "ToggleVideoViewer", "Translate", "WritingTools", "SomethingNew"]
    menu.addItem(.separator())
    for name in goes + stays { add(name, "WKMenuItemIdentifier" + name, 13); menu.addItem(.separator()); menu.addItem(.separator()) }
    for tag in 0...120 { add("tag \(tag)", tag % 2 == 0 ? nil : "forwardContextMenuAction:", tag) }
    menu.addItem(.separator())
    ChatWebView.tidy(menu)
    same(menu.items.map(Menus.name), stays.flatMap { [$0, "-"] } + ["13", "15", "16", "17", "18"], "only what stays on this Mac, and single lines between")
    menu.removeAllItems(); add("Reload", "WKMenuItemIdentifierReload")
    ChatWebView.tidy(menu)
    same(menu.numberOfItems, 0, "nothing is left of it")
}
