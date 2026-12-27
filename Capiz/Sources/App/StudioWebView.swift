import AppKit
import WebKit

/// Capiz (Stage 3, N3; EXTRAS §E5.3, DESIGN-3 §9.5): the window's web view, with drag and drop taken by native
/// code first.
///
/// - Text and link drags go to the page as before (WebKit delivers them; the page's document-level handlers always
///   `preventDefault`). Files (file URLs, file promises from Photos or Mail) never reach the page as `File` objects:
///   native code asks the page which target is under the pointer (`__hsApp.dropTargetAt(x, y)`), refuses the drop when
///   there is none, and otherwise stages the items with `DropIntake` and hands the page only staged items
///   (`drop.files {target, items, refused}`), never paths.
/// - A drop never navigates: a main-frame navigation that starts within two seconds of a drop is cancelled
///   (`MainWindowController`), on top of the navigation policy (which already refuses navigations the user didn't click).
/// - While a file drag hovers, the last answer of `dropTargetAt` for that spot decides the cursor ("not allowed" where
///   no target is).
protocol StudioDropHandling: AnyObject {
    func hasDropTarget(at point: CGPoint, completion: @escaping (Bool) -> Void)
    func fileDrop(at point: CGPoint, urls: [URL], promises: [NSFilePromiseReceiver])
}

final class StudioWebView: WKWebView {
    weak var dropHandler: StudioDropHandling?
    /// Uptime of the last drop on this view (MainWindowController cancels navigations right after one).
    private(set) var lastDropAt: TimeInterval = -1_000
    private var hover: (point: CGPoint, hasTarget: Bool)?
    private var lookupInFlight = false

    /// The page fills the window, also under the title bar. macOS lets a window be moved by the title bar only where no
    /// view below it says no, and a web view says no: the active window could be resized but not moved. This gives the
    /// free title bar back; its buttons and the page itself still never move the window (`isMovableByWindowBackground`
    /// is off).
    override var mouseDownCanMoveWindow: Bool { true }

    // MARK: - Covered by the startup opening

    /// While the opening covers the page (OpeningOverlay), nothing of the mouse or a drag reaches it. The overlay takes
    /// the events that go to the view on top; but mouse moves go to every view with a tracking area under the pointer,
    /// covered or not, so the page's areas are put away for that time. Assistive technology presses buttons without any
    /// event, so the page is not there for it either.
    var takesNoInput = false {
        didSet {
            guard takesNoInput != oldValue else { return }
            if takesNoInput {
                let areas = trackingAreas
                areas.forEach { super.removeTrackingArea($0) }
                heldTrackingAreas = areas
            } else {
                let areas = heldTrackingAreas
                heldTrackingAreas = []
                areas.forEach { super.addTrackingArea($0) }
            }
            setAccessibilityHidden(takesNoInput)
            if !takesNoInput { NSAccessibility.post(element: self, notification: .layoutChanged) }
        }
    }
    private var heldTrackingAreas: [NSTrackingArea] = []

    override func addTrackingArea(_ area: NSTrackingArea) {
        if takesNoInput { heldTrackingAreas.append(area) } else { super.addTrackingArea(area) }
    }

    override func removeTrackingArea(_ area: NSTrackingArea) {
        if let index = heldTrackingAreas.firstIndex(of: area) { heldTrackingAreas.remove(at: index) } else { super.removeTrackingArea(area) }
    }

    override func performKeyEquivalent(with event: NSEvent) -> Bool {
        takesNoInput ? false : super.performKeyEquivalent(with: event)
    }

    override func accessibilityChildren() -> [Any]? { takesNoInput ? [] : super.accessibilityChildren() }
    override func accessibilityHitTest(_ point: NSPoint) -> Any? { takesNoInput ? nil : super.accessibilityHitTest(point) }
    override var accessibilityFocusedUIElement: Any? { takesNoInput ? nil : super.accessibilityFocusedUIElement }
    /// WebKit answers the older questions itself, and these are the ones assistive technology asks a web view.
    @available(macOS, deprecated: 10.10)
    override func accessibilityAttributeValue(_ attribute: NSAccessibility.Attribute) -> Any? {
        if takesNoInput, [.children, .visibleChildren, .selectedChildren, .contents, .focusedUIElement].contains(attribute) { return nil }
        return super.accessibilityAttributeValue(attribute)
    }

    // MARK: - Drag and drop

    static func isFileDrag(_ info: NSDraggingInfo) -> Bool {
        let board = info.draggingPasteboard
        return board.canReadObject(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true])
            || board.canReadObject(forClasses: [NSFilePromiseReceiver.self], options: nil)
    }

    /// The drop point in the page's CSS pixels (top-left origin of the view).
    func cssPoint(_ info: NSDraggingInfo) -> CGPoint {
        let local = convert(info.draggingLocation, from: nil)
        let y = isFlipped ? local.y : bounds.height - local.y
        let zoom = max(0.25, pageZoom)
        return CGPoint(x: (local.x / zoom).rounded(), y: (y / zoom).rounded())
    }

    var recentlyDropped: Bool { ProcessInfo.processInfo.systemUptime - lastDropAt < 2 }

    /// Dev harness `droptext`: its synthetic page drop counts as a drop on this view (the navigation guard applies).
    func markDrop() { lastDropAt = ProcessInfo.processInfo.systemUptime }

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation {
        if takesNoInput { return [] }
        let operation = super.draggingEntered(sender)
        guard Self.isFileDrag(sender) else { return operation }
        hover = nil
        return fileOperation(sender)
    }

    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation {
        if takesNoInput { return [] }
        let operation = super.draggingUpdated(sender)
        guard Self.isFileDrag(sender) else { return operation }
        return fileOperation(sender)
    }

    override func draggingExited(_ sender: NSDraggingInfo?) {
        hover = nil
        super.draggingExited(sender)
    }

    /// Copy where the page has a target, "not allowed" where its last answer for this spot was no target.
    private func fileOperation(_ sender: NSDraggingInfo) -> NSDragOperation {
        let point = cssPoint(sender)
        if !lookupInFlight, hover.map({ abs($0.point.x - point.x) + abs($0.point.y - point.y) > 6 }) ?? true, let handler = dropHandler {
            lookupInFlight = true
            handler.hasDropTarget(at: point) { [weak self] has in
                self?.lookupInFlight = false
                self?.hover = (point, has)
            }
        }
        if let hover, !hover.hasTarget, abs(hover.point.x - point.x) + abs(hover.point.y - point.y) <= 24 { return [] }
        return .copy
    }

    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if takesNoInput { return false }
        if Self.isFileDrag(sender) { return dropHandler != nil }
        return super.prepareForDragOperation(sender)
    }

    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        if takesNoInput { return false }
        lastDropAt = ProcessInfo.processInfo.systemUptime
        guard Self.isFileDrag(sender) else { return super.performDragOperation(sender) }   // text and links: the page
        let board = sender.draggingPasteboard
        let urls = (board.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL]) ?? []
        let promises = urls.isEmpty ? ((board.readObjects(forClasses: [NSFilePromiseReceiver.self], options: nil) as? [NSFilePromiseReceiver]) ?? []) : []
        let point = cssPoint(sender)
        let known = hover
        // WebKit forgets the drag (the page sees dragleave and clears its overlay); the files never reach the page.
        super.draggingExited(sender)
        hover = nil
        if let known, !known.hasTarget, abs(known.point.x - point.x) + abs(known.point.y - point.y) <= 24 {
            SecurityLog.note("drop", "refused a file drop with no target", quiet: true)
            return false
        }
        guard let handler = dropHandler, !(urls.isEmpty && promises.isEmpty) else { return false }
        handler.fileDrop(at: point, urls: urls, promises: promises)
        return true
    }

    override func concludeDragOperation(_ sender: NSDraggingInfo?) {
        if let sender, Self.isFileDrag(sender) { return }
        super.concludeDragOperation(sender)
    }
}

/// Native side of drops on the window: asks the page for the target, stages files, tells the page (`drop.files`).
final class DropCoordinator: StudioDropHandling {
    weak var windowController: MainWindowController?
    let store: AttachmentStore
    let folderTokens = DropIntake.FolderTokens()
    /// The Hermes homes in use (configured home, ~/.hermes, served agents' homes): never attached from.
    var hermesHomes: () -> [String] = { [] }
    /// Files for the section "Chat", which keeps its own copies. `done` when nobody needs received ones any more.
    var onChatFiles: ((_ files: [URL], _ refused: [ChatRefusal], _ done: @escaping () -> Void) -> Void)?
    /// The last drop's outcome for the dev harness (names, reasons and sizes only).
    private(set) var last: [String: Any]?

    static let kinds: Set<String> = ["composer", "agent", "chat", "room", "picture", "code", "local-chat"]
    static let promiseTimeout: TimeInterval = 30

    init(store: AttachmentStore) { self.store = store }

    /// The folders a drop is never taken from, resolved with `realpath` in release builds (dev builds compare the paths
    /// as given, so a test never looks at the real home's key folders).
    func environment(root: URL = AppPaths.attachmentsDirectory) -> DropIntake.Environment {
        let roots = DropPolicy.sensitiveRoots(home: NSHomeDirectory(), hermesHomes: hermesHomes())
        return DropIntake.Environment(root: root, sensitiveRoots: AppPaths.isDevBuild ? roots : DropIntake.resolvedRoots(roots), folderTokens: folderTokens)
    }

    /// `{kind, agent?, sessionId?, target?}` from the page's answer, validated (closed kinds, profile and session id
    /// rules), or nil.
    static func validTarget(_ raw: Any?) -> [String: Any]? {
        guard let t = raw as? [String: Any], let kind = t["kind"] as? String, kinds.contains(kind) else { return nil }
        var out: [String: Any] = ["kind": kind]
        switch kind {
        case "agent":
            guard let agent = NotifyRoute.profileName(t["agent"]) else { return nil }
            out["agent"] = agent
            if let target = t["target"] as? String, ["direct", "new"].contains(target) { out["target"] = target }
        case "chat":
            guard let session = NotifyRoute.sessionId(t["sessionId"]) else { return nil }
            out["sessionId"] = session
        default: break
        }
        return out
    }

    /// The page's target under a point (CSS pixels), only when chat-core has both drop hooks.
    func pageTarget(at point: CGPoint, completion: @escaping ([String: Any]?) -> Void) {
        guard let controller = windowController, controller.isPageLoaded, let webView = controller.webView else { completion(nil); return }
        let script = """
        const app = window.__hsApp;
        if (!app || typeof app.dropTargetAt !== 'function' || typeof app.stageFiles !== 'function') return null;
        const t = await app.dropTargetAt(x, y);
        if (!t || typeof t !== 'object') return null;
        return { kind: String(t.kind || ''), agent: t.agent == null ? null : String(t.agent),
                 sessionId: t.sessionId == null ? null : String(t.sessionId), target: t.target == null ? null : String(t.target) };
        """
        webView.callAsyncJavaScript(script, arguments: ["x": Double(point.x), "y": Double(point.y)], in: nil, in: .page) { result in
            if case .success(let value) = result { completion(Self.validTarget(value)) } else { completion(nil) }
        }
    }

    func hasDropTarget(at point: CGPoint, completion: @escaping (Bool) -> Void) {
        pageTarget(at: point) { completion($0 != nil) }
    }

    func fileDrop(at point: CGPoint, urls: [URL], promises: [NSFilePromiseReceiver]) {
        pageTarget(at: point) { [weak self] target in
            guard let self else { return }
            guard let target else {
                SecurityLog.note("drop", "refused a file drop with no target", quiet: true)
                Log.info("drop refused: no target under the pointer")
                return
            }
            if !promises.isEmpty {
                self.receive(promises) { received, failed in
                    self.deliver(target: target, urls: received.urls, origin: "drop", extraRefused: failed, promised: true) { _ in
                        try? FileManager.default.removeItem(at: received.folder)
                    }
                }
            } else {
                self.deliver(target: target, urls: urls, origin: "drop", extraRefused: [], completion: nil)
            }
        }
    }

    /// Stages `urls` for `target` and sends `drop.files` (rooms: nothing is staged, every file is refused with `room`).
    /// For "Code" the files stay where they are and the page gets their places; only what another app has just made (`promised`) is
    /// staged, and only pictures. The completion gets the harness's view of it.
    func deliver(target: [String: Any], urls: [URL], origin: String, extraRefused: [DropIntake.Refusal], promised: Bool = false,
                 completion: (([String: Any]) -> Void)?) {
        let kind = target["kind"] as? String ?? ""
        if kind == "room" {
            let refused = urls.map { DropIntake.Refusal(name: DropPolicy.shownName($0.path), reason: .room, listToken: nil) } + extraRefused
            send(target: target, items: [], refused: refused, completion: completion)
            return
        }
        if kind == "code", !promised {
            let files = CodeFiles.picked(urls), taken = Set(files.map(\.path))
            let refused = urls.filter { !taken.contains($0.path) }.map { DropIntake.Refusal(name: DropPolicy.shownName($0.path), reason: .folder, listToken: nil) }
            send(target: target, items: [], files: files, refused: refused + extraRefused, completion: completion)
            return
        }
        if kind == "local-chat" {
            let summary: [String: Any] = ["target": target, "files": urls.count, "refused": extraRefused.map(\.dictionary)]
            last = summary
            guard let onChatFiles else { completion?(summary); return }
            onChatFiles(urls, extraRefused.map(ChatRefusal.init)) { completion?(summary) }
            return
        }
        let env = environment()
        let accepting: DropIntake.Accepting = kind == "picture" || kind == "code" ? .picture : .any
        store.onQueue({ DropIntake.intake(urls: urls, origin: origin, env: env, accepting: accepting) }) { [weak self] result in
            guard let self else { return }
            var items = result.items
            for index in items.indices { items[index].token = self.store.token(for: items[index].file) }
            self.send(target: target, items: items, refused: result.refused + extraRefused, completion: completion)
        }
    }

    private func send(target: [String: Any], items: [DropIntake.Item], files: [CodePicked] = [], refused: [DropIntake.Refusal],
                      completion: (([String: Any]) -> Void)?) {
        var payload: [String: Any] = ["target": target, "items": items.map(\.dictionary), "refused": refused.map(\.dictionary)]
        if !files.isEmpty { payload["files"] = files.map(\.json) }
        Log.info("drop: \(items.count) staged, \(refused.count) refused (\(target["kind"] as? String ?? "?"))")
        let summary: [String: Any] = [
            "target": target,
            "accepted": items.map { ["id": $0.id, "name": $0.name, "mime": $0.mime, "size": $0.size, "kind": $0.kind.rawValue,
                                     "fromInternet": $0.fromInternet, "origin": $0.origin] },
            "refused": refused.map(\.dictionary),
        ]
        guard let controller = windowController, !(items.isEmpty && files.isEmpty && refused.isEmpty) else {
            last = summary; completion?(summary); return
        }
        controller.send(command: "drop.files", payload: payload) { [weak self] handled in
            guard let self else { return }
            if !handled {
                // No page handler took it: nothing may stay staged for a drop the page never saw.
                for item in items { self.store.delete(id: item.id) { _, _ in } }
                Log.info("drop: the page had no drop.files handler; staged items removed")
            }
            var out = summary
            out["delivered"] = handled
            self.last = out
            completion?(out)
        }
    }

    /// File promises (Photos, Mail): received into `<data>/attachments/.incoming/<uuid>/` (0700), at most 30 s.
    func receive(_ promises: [NSFilePromiseReceiver], completion: @escaping ((folder: URL, urls: [URL]), [DropIntake.Refusal]) -> Void) {
        let folder = AppPaths.incomingDirectory.appendingPathComponent(UUID().uuidString.lowercased(), isDirectory: true)
        guard mkdir(folder.path, 0o700) == 0 else {
            completion((folder, []), promises.flatMap { $0.fileNames }.map { DropIntake.Refusal(name: DropPolicy.shownName($0), reason: .unreadable, listToken: nil) })
            return
        }
        let queue = OperationQueue()
        queue.qualityOfService = .userInitiated
        let group = DispatchGroup()
        let lock = NSLock()
        var received: [URL] = []
        var failedNames: [String] = []
        for promise in promises.prefix(DropPolicy.maxItems * 2) {
            let names = promise.fileNames
            group.enter()
            promise.receivePromisedFiles(atDestination: folder, options: [:], operationQueue: queue) { url, error in
                lock.lock()
                if error == nil, url.deletingLastPathComponent().standardizedFileURL.path == folder.standardizedFileURL.path { received.append(url) }
                else { failedNames.append(contentsOf: names) }
                lock.unlock()
                group.leave()
            }
        }
        DispatchQueue.global(qos: .userInitiated).async {
            let timedOut = group.wait(timeout: .now() + Self.promiseTimeout) == .timedOut
            lock.lock()
            let urls = received
            var failed = failedNames
            lock.unlock()
            if timedOut { failed.append("item") }
            DispatchQueue.main.async {
                completion((folder, urls), failed.map { DropIntake.Refusal(name: DropPolicy.shownName($0), reason: .unreadable, listToken: nil) })
            }
        }
    }

    /// `drop.folderList {listToken}` → `{name, count, text}`.
    func folderList(token: String?, completion: @escaping (Any?, String?) -> Void) {
        guard let token, token.count <= 64 else { completion(nil, "This list is no longer available."); return }
        let tokens = folderTokens
        store.onQueue({ DropIntake.folderList(token: token, tokens: tokens) }) { result in
            if let result { completion(result, nil) } else { completion(nil, "This list is no longer available.") }
        }
    }
}

extension ChatRefusal {
    /// A file that another app promised and did not give.
    init(_ refused: DropIntake.Refusal) { self.init(name: refused.name, code: .file_place) }
}
