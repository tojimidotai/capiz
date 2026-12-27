import AppKit
import QuartzCore

/// Compiles the startup opening's picture away from the main thread, from the first moments of the launch on.
final class OpeningLoader {
    private var result: Result<OpeningPicture, Error>?
    private var waiting: ((Result<OpeningPicture, Error>) -> Void)?

    init() {
        // Dev builds only: `CAPIZ_OPENING=broken` stands for a Mac that can't compile the shader.
        let shader = AppPaths.devEnvironment("CAPIZ_OPENING") == "broken" ? "broken on purpose" : OpeningSource.shader
        DispatchQueue.global(qos: .userInteractive).async {
            let result = Result { try OpeningPicture(shader: shader) }
            DispatchQueue.main.async {
                self.result = result
                self.waiting?(result)
                self.waiting = nil
            }
        }
    }

    /// Main thread: at once when it is done, else as soon as it is.
    func whenDone(_ block: @escaping (Result<OpeningPicture, Error>) -> Void) {
        if let result { block(result) } else { waiting = block }
    }
}

/// The startup opening: a picture over the whole window content, drawn by the graphics chip, that opens onto the running
/// app. Above the page and the sidebar material, below the window buttons and sheets. Played once, for the first page of
/// a launch (AppDelegate); `OpeningPlan` holds the rules, `OpeningPicture` draws.
///
/// The app behind it is already live (an approval card may be waiting), so nothing the user does may reach it unseen:
/// this view takes every mouse, scroll, gesture, drag and plain key event of the page's area and drops it. A click or a
/// key press ends the opening early. Command shortcuts, menus, window buttons, moving and resizing are not touched.
///
/// It can't lock the window: `leave()` takes everything away in one place, every way out leads there, and a plain timer
/// calls it after `OpeningPlan.hardLimit` whatever state the picture is in.
final class OpeningOverlay: NSView {
    /// The toolbar's buttons and title: hidden (true) while the picture is closed, shown again (false) for good.
    private let hideToolbar: (Bool) -> Void
    /// Called once, when nothing of it is left in the window.
    private let onGone: () -> Void
    private weak var page: StudioWebView?
    private let isLight: Bool

    private var plan = OpeningPlan()
    private var scale = OpeningScale()
    private var picture: OpeningPicture?
    /// The wood of the first frame: a plain colour, there from the window's very first frame until the picture is.
    private let wood = CALayer()
    private let canvas = CAMetalLayer()
    private var link: CADisplayLink?
    private var pending = PendingFrames()
    private var observers: [NSObjectProtocol] = []

    private var clockStart: CFTimeInterval?
    private var coveredSince: CFTimeInterval?
    private var ending: OpeningPlan.Ending?
    private var isGone = false
    private var toolbarHidden = false
    private var input = OpeningInput()
    /// Nothing of the picture is visible any more.
    private var isInvisible = false
    private var isWaiting = false
    /// Dev builds only (`CAPIZ_OPENING=stuck`): the picture stands still, to check that the plain timer ends it.
    private let isStuck = AppPaths.devEnvironment("CAPIZ_OPENING") == "stuck"

    // For the log line and the dev harness.
    private var firstFrameAt: CFTimeInterval?
    private var firstFrameCertain = false
    private var readyAt: CFTimeInterval?
    private var lastTick: CFTimeInterval = 0
    private var frames = 0
    private var dropped = 0
    private var worstGraphicsTime = 0.0
    private var lastUniforms: OpeningPicture.Uniforms?

    /// Frames handed to the screen and not shown yet. A layer has three; asking for more would make the main thread wait.
    private final class PendingFrames {
        private let lock = NSLock()
        private var count = 0
        func begin() -> Bool { lock.lock(); defer { lock.unlock() }; if count >= 3 { return false }; count += 1; return true }
        func end() { lock.lock(); count -= 1; lock.unlock() }
    }

    init(page: StudioWebView, light: Bool, loader: OpeningLoader, hideToolbar: @escaping (Bool) -> Void, onGone: @escaping () -> Void) {
        self.page = page
        self.isLight = light
        self.hideToolbar = hideToolbar
        self.onGone = onGone
        super.init(frame: page.frame)
        let root = CALayer()
        layer = root              // before wantsLayer: this view brings its own layers
        wantsLayer = true
        let colour = OpeningPicture.firstColour(light: light)
        wood.backgroundColor = CGColor(srgbRed: colour.red, green: colour.green, blue: colour.blue, alpha: 1)
        root.addSublayer(wood)
        canvas.pixelFormat = OpeningPicture.pixelFormat
        canvas.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
        canvas.isOpaque = false
        canvas.framebufferOnly = true
        root.addSublayer(canvas)
        // Everything that could be dropped on the page behind is refused here (files, text, links, promises).
        registerForDraggedTypes(Array(Set(page.registeredDraggedTypes + [.fileURL, .URL, .string, .html, .rtf, .tiff, .png, .pdf]
            + NSFilePromiseReceiver.readableDraggedTypes.map { NSPasteboard.PasteboardType($0) })))
        setAccessibilityElement(false)
        setAccessibilityHidden(true)
        focusRingType = .none
        loader.whenDone { [weak self] result in
            guard let self, !self.isGone else { return }
            switch result {
            case .success(let picture):
                self.picture = picture
                self.canvas.device = picture.device
                #if HS_DEV
                Self.current = self
                Self.picture = picture
                #endif
            case .failure(let error):
                Log.error("opening: not played, \("\(error)".replacingOccurrences(of: "\n", with: " ").prefix(300))")
                self.end(.failed)
            }
        }
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    /// Called once the view is in its window, before the window is shown.
    func begin() {
        guard let window else { leave(); return }
        toolbarHidden = true
        hideToolbar(true)
        page?.takesNoInput = true
        window.makeFirstResponder(self)
        fitLayers()
        let link = displayLink(target: self, selector: #selector(tick(_:)))
        // Asked for by name: without it macOS often shows our frames one refresh later, and every fourth has to be left out.
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
        let center = NotificationCenter.default
        observers = [
            center.addObserver(forName: NSWindow.didChangeOcclusionStateNotification, object: window, queue: .main) { [weak self] _ in self?.windowVisibilityChanged() },
            center.addObserver(forName: NSWindow.didResignKeyNotification, object: window, queue: .main) { [weak self] _ in
                self?.input.forgetKeys()            // their release goes to another window
            },
        ]
        AppLifetime.after(OpeningPlan.firstFrameLimit) { [weak self] in
            guard let self, self.firstFrameAt == nil else { return }
            self.end(.late)
        }
        AppLifetime.after(OpeningPlan.hardLimit) { [weak self] in
            guard let self, !self.isGone else { return }
            if self.ending == nil { self.ending = .limit }
            self.leave()
        }
    }

    /// The page: what is behind the picture may be seen now (bridge op `startup.ready`).
    func pageIsReady() {
        if readyAt == nil { readyAt = CACurrentMediaTime() }
        plan.pageIsReady()
    }

    // MARK: - Drawing

    override func layout() { super.layout(); fitLayers() }
    override func setFrameSize(_ size: NSSize) { super.setFrameSize(size); fitLayers() }
    override func viewDidChangeBackingProperties() { super.viewDidChangeBackingProperties(); fitLayers() }

    private var pixelsPerPoint: Double { Double(window?.backingScaleFactor ?? 1) }

    /// Layers and pixel size follow the view, its display and the drawing scale. A frame of the new size is drawn in the
    /// same step, so a window being resized never shows a stretched one.
    private func fitLayers() {
        guard !isGone else { return }
        let points = pixelsPerPoint, factor = points * scale.value
        let size = CGSize(width: max(1, (bounds.width * factor).rounded()), height: max(1, (bounds.height * factor).rounded()))
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        wood.frame = bounds
        canvas.frame = bounds
        canvas.contentsScale = points
        let changed = canvas.drawableSize != size
        if changed { canvas.drawableSize = size }
        if changed, clockStart != nil, coveredSince == nil { draw(at: max(lastTick, CACurrentMediaTime()), withLayout: true) }
        CATransaction.commit()
    }

    @objc private func tick(_ link: CADisplayLink) {
        let now = link.targetTimestamp
        if clockStart != nil, lastTick > 0, link.duration > 0 {
            dropped += max(0, Int(((now - lastTick) / link.duration).rounded()) - 1)
        }
        lastTick = now
        if isStuck, frames > 0 { return }
        draw(at: now, withLayout: false)
    }

    private func draw(at now: CFTimeInterval, withLayout: Bool) {
        guard let picture, !isGone, !isInvisible else { return }
        let time = clockStart.map { max(0, now - $0) } ?? 0
        let step = plan.step(to: time)
        if step.isOver {
            end(.opened)
            return
        }
        guard pending.begin() else { dropped += withLayout ? 0 : 1; return }
        guard let drawable = canvas.nextDrawable() else { pending.end(); return }
        let factor = scale.value
        let uniforms = OpeningPicture.Uniforms(width: drawable.texture.width, height: drawable.texture.height, time: time,
                                               revealAt: step.revealAt, light: isLight, pixelsPerPoint: pixelsPerPoint * factor)
        guard let buffer = picture.draw(uniforms, into: drawable.texture) else { pending.end(); return }
        if clockStart == nil { clockStart = now }
        if step.isOpening { showToolbar(); removeWood() }
        lastUniforms = uniforms
        frames += 1
        let pending = pending
        drawable.addPresentedHandler { [weak self] shown in
            pending.end()
            let at = shown.presentedTime, now = CACurrentMediaTime()
            DispatchQueue.main.async { self?.frameShown(at: at > 0 ? at : now, isCertain: at > 0) }
        }
        buffer.addCompletedHandler { [weak self] done in
            let took = done.gpuEndTime - done.gpuStartTime, failed = done.status == .error
            DispatchQueue.main.async { self?.frameDrawn(graphicsTime: took, scale: factor, failed: failed) }
        }
        if withLayout {
            canvas.presentsWithTransaction = true
            buffer.commit()
            buffer.waitUntilScheduled()
            drawable.present()
            canvas.presentsWithTransaction = false
        } else {
            buffer.present(drawable)
            buffer.commit()
        }
        #if HS_DEV
        Self.onFrame?(self, time)
        #endif
    }

    /// A frame came back from the screen. A frame that was never shown comes back too, without a time (the first ones of
    /// a window that is only just appearing, or all of them while macOS does not say). The wood stays under the picture
    /// until one was surely shown, or until the picture opens: so the page can't flash up between the two.
    private func frameShown(at time: CFTimeInterval, isCertain: Bool) {
        guard !isGone, !firstFrameCertain, isCertain || firstFrameAt == nil else { return }
        firstFrameAt = time
        firstFrameCertain = isCertain
        if isCertain { removeWood() }
    }

    /// From here on the picture's own transparency counts.
    private func removeWood() {
        guard wood.superlayer != nil else { return }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        wood.removeFromSuperlayer()
        CATransaction.commit()
    }

    private func frameDrawn(graphicsTime: Double, scale drawnAt: Double, failed: Bool) {
        guard !isGone else { return }
        if failed {
            if ending == nil { Log.error("opening: the graphics chip refused a frame") }
            end(.failed)
            return
        }
        worstGraphicsTime = max(worstGraphicsTime, graphicsTime)
        let before = scale.value
        scale.note(graphicsTime: graphicsTime, scale: drawnAt)
        if scale.value != before { fitLayers() }
    }

    /// Covered or in the Dock: nothing is drawn and the picture's clock stands still. A window that went away (closed,
    /// hidden) ends it.
    private func windowVisibilityChanged() {
        guard let window, !isGone else { return }
        if !window.isVisible, !window.isMiniaturized { end(.closed); return }
        let covered = !window.occlusionState.contains(.visible)
        if covered, coveredSince == nil {
            coveredSince = CACurrentMediaTime()
            link?.isPaused = true
        } else if !covered, let since = coveredSince {
            clockStart = clockStart.map { $0 + CACurrentMediaTime() - since }
            coveredSince = nil
            lastTick = 0
            pending = PendingFrames()       // frames for a covered window may never be reported as shown
            link?.isPaused = false
        }
    }

    // MARK: - The end

    private func showToolbar() {
        guard toolbarHidden else { return }
        toolbarHidden = false
        hideToolbar(false)
    }

    /// Ends the opening, for the first reason that comes. Opened or closed: it is gone at once. Else it fades first.
    func end(_ reason: OpeningPlan.Ending) {
        guard !isGone else { return }
        if reason == .closed { ending = ending ?? reason; leave(); return }     // also in the middle of a fade
        guard ending == nil else { return }
        ending = reason
        showToolbar()
        if reason == .opened { leaveWhenReleased(); return }
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 1
        fade.toValue = 0
        fade.duration = OpeningPlan.skipFade
        fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
        layer?.add(fade, forKey: "end")
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        layer?.opacity = 0
        CATransaction.commit()
        AppLifetime.after(OpeningPlan.skipFade) { [weak self] in self?.leaveWhenReleased() }
    }

    /// The picture is out of sight. It leaves as soon as the user's input on it is over (OpeningInput); until then it goes
    /// on taking the input, unseen.
    private func leaveWhenReleased() {
        guard !isGone, !isWaiting else { return }
        isInvisible = true
        link?.isPaused = true
        if input.isOver(at: CACurrentMediaTime(), buttonDown: NSEvent.pressedMouseButtons != 0) { leave(); return }
        isWaiting = true
        AppLifetime.after(0.03) { [weak self] in
            self?.isWaiting = false
            self?.leaveWhenReleased()
        }
    }

    /// Takes everything away: view, layers, display link, graphics program, observers. The page gets the keyboard, unless
    /// something else in the window has it. (A sheet or another window keeps it anyway: this only concerns this window.)
    private func leave() {
        guard !isGone else { return }
        isGone = true
        showToolbar()
        link?.invalidate()
        link = nil
        for observer in observers { NotificationCenter.default.removeObserver(observer) }
        observers = []
        page?.takesNoInput = false
        if let window, window.firstResponder === self { window.makeFirstResponder(page) }
        #if HS_DEV
        Self.last = state()
        #endif
        if ending != .failed || frames > 0 {       // a shader that failed has its line in the log already
            let first = firstFrameAt == nil ? "no picture" : "\(frames) frames, \(dropped) dropped"
            Log.info("opening: ended (\(ending?.rawValue ?? "removed")); \(first), graphics at most \(String(format: "%.1f", worstGraphicsTime * 1000)) ms a frame, scale \(scale.value)")
        }
        picture = nil
        canvas.removeFromSuperlayer()
        wood.removeFromSuperlayer()
        if superview != nil { removeFromSuperview() }
        onGone()
    }

    /// Taken out of the window by something else (the window is being torn down).
    override func viewDidMoveToWindow() {
        super.viewDidMoveToWindow()
        if window == nil, link != nil { ending = ending ?? .closed; leave() }
    }

    // MARK: - Input: all of it stops here

    override var acceptsFirstResponder: Bool { !isGone }
    /// The page can't take the keyboard while it is covered.
    override func resignFirstResponder() -> Bool { isGone }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
    /// Only says that the title bar above may move the window, as for the page (StudioWebView). A "no" here would last:
    /// macOS works that area out while the opening covers it and does not look again when it is gone.
    override var mouseDownCanMoveWindow: Bool { true }
    override func resetCursorRects() { addCursorRect(bounds, cursor: .arrow) }
    override func menu(for event: NSEvent) -> NSMenu? { nil }

    override func keyDown(with event: NSEvent) {
        let command = event.modifierFlags.contains(.command)
        input.keyDown(event.keyCode, command: command, isRepeat: event.isARepeat, at: CACurrentMediaTime())
        if OpeningPlan.keyEnds(command: command, isRepeat: event.isARepeat) { end(.key) }
    }
    override func keyUp(with event: NSEvent) { input.keyUp(event.keyCode) }
    override func flagsChanged(with event: NSEvent) { if event.modifierFlags.contains(.command) { input.forgetKeys() } }

    private func click(_ event: NSEvent) {
        // The band beside the window buttons still moves the window.
        if let window, event.type == .leftMouseDown, event.locationInWindow.y >= window.contentLayoutRect.maxY {
            window.performDrag(with: event)
            return
        }
        input.mouseDown(at: CACurrentMediaTime())
        end(.click)
    }
    override func mouseDown(with event: NSEvent) { click(event) }
    override func rightMouseDown(with event: NSEvent) { click(event) }
    override func otherMouseDown(with event: NSEvent) { click(event) }
    override func mouseUp(with event: NSEvent) { input.mouseUp() }
    override func rightMouseUp(with event: NSEvent) { input.mouseUp() }
    override func otherMouseUp(with event: NSEvent) { input.mouseUp() }
    override func mouseDragged(with event: NSEvent) {}
    override func rightMouseDragged(with event: NSEvent) {}
    override func otherMouseDragged(with event: NSEvent) {}
    override func mouseMoved(with event: NSEvent) {}
    override func mouseEntered(with event: NSEvent) {}
    override func mouseExited(with event: NSEvent) {}
    override func scrollWheel(with event: NSEvent) {}
    override func magnify(with event: NSEvent) {}
    override func smartMagnify(with event: NSEvent) {}
    override func rotate(with event: NSEvent) {}
    override func swipe(with event: NSEvent) {}
    override func beginGesture(with event: NSEvent) {}
    override func endGesture(with event: NSEvent) {}
    override func pressureChange(with event: NSEvent) {}
    override func quickLook(with event: NSEvent) {}
    override func tabletPoint(with event: NSEvent) {}
    override func tabletProximity(with event: NSEvent) {}

    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { [] }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { [] }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool { false }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool { false }

    // MARK: - Dev harness

    #if HS_DEV
    /// The report of the last opening, kept after it is gone.
    private(set) static var last: [String: Any]?
    /// Whether anything of an opening is still in memory.
    static var isInMemory: Bool { current != nil || picture != nil }
    private static weak var current: OpeningOverlay?
    private static weak var picture: OpeningPicture?
    /// Called for every frame, right after it was handed to the screen.
    static var onFrame: ((OpeningOverlay, Double) -> Void)?

    func state() -> [String: Any] {
        let sinceLaunch: (CFTimeInterval?) -> Any = { $0.map { Int(($0 - DevHarness.processStart) * 1000) } ?? NSNull() }
        return [
            "playing": !isGone && ending == nil, "ending": ending?.rawValue ?? NSNull(), "light": isLight,
            "time": lastUniforms.map { Double($0.time) } ?? 0, "p0": plan.revealAt ?? NSNull(), "covered": coveredSince != nil,
            "firstFrameMs": sinceLaunch(firstFrameAt), "firstFrameReported": firstFrameCertain, "readyMs": sinceLaunch(readyAt), "endedMs": isGone ? sinceLaunch(CACurrentMediaTime()) : NSNull(),
            "frames": frames, "dropped": dropped, "worstGpuMs": (worstGraphicsTime * 100_000).rounded() / 100, "scale": scale.value,
            "pixels": "\(Int(canvas.drawableSize.width))x\(Int(canvas.drawableSize.height))", "toolbarHidden": toolbarHidden,
        ]
    }

    /// What assistive technology finds of the page in this window: by walking down from the window (the page's view, and how
    /// many children it names), and by asking what is at the middle of the page.
    /// Ask twice: WebKit builds its answers after the first question. (`older`: what WebKit's own, older interface says.)
    static func pageForAssistiveTechnology(in window: NSWindow) -> [String: Any] {
        func page(_ element: Any, _ depth: Int) -> StudioWebView? {
            if let page = element as? StudioWebView { return page }
            guard depth < 12, let children = (element as? NSAccessibilityProtocol)?.accessibilityChildren() else { return nil }
            return children.lazy.compactMap { page($0, depth + 1) }.first
        }
        let frame = window.frame, found = page(window, 0)
        let hit = window.contentView?.accessibilityHitTest(NSPoint(x: frame.midX, y: frame.midY))
        let older = (found?.perform(NSSelectorFromString("accessibilityAttributeValue:"), with: "AXChildren")?.takeUnretainedValue() as? [Any])?.map { String(describing: type(of: $0)) } ?? []
        return ["found": found != nil, "children": found?.accessibilityChildren()?.count ?? 0, "older": older, "focused": found?.accessibilityFocusedUIElement.map { String(describing: type(of: $0)) } ?? "nothing",
                "pageAtPoint": (found?.accessibilityHitTest(NSPoint(x: frame.midX, y: frame.midY))).map { String(describing: type(of: $0)) } ?? "nothing", "atPoint": hit.map { String(describing: type(of: $0)) } ?? "nothing"]
    }

    /// What the overlay shows right now: the wood (until the first frame is on screen) and the picture as last drawn
    /// (drawn again into memory), both under the layer's present opacity (the fade).
    func currentLook() -> (wood: NSColor?, picture: CGImage?, opacity: Double) {
        (wood.superlayer == nil ? nil : wood.backgroundColor.flatMap { NSColor(cgColor: $0) }, currentPicture(),
         Double(layer?.presentation()?.opacity ?? layer?.opacity ?? 1))
    }

    private func currentPicture() -> CGImage? {
        guard let uniforms = lastUniforms, let bytes = picture?.pixels(uniforms), let space = CGColorSpace(name: CGColorSpace.sRGB),
              let data = CGDataProvider(data: Data(bytes) as CFData) else { return nil }
        let info = CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)
        return CGImage(width: Int(uniforms.res.x), height: Int(uniforms.res.y), bitsPerComponent: 8, bitsPerPixel: 32,
                       bytesPerRow: Int(uniforms.res.x) * 4, space: space, bitmapInfo: info, provider: data, decode: nil,
                       shouldInterpolate: true, intent: .defaultIntent)
    }
    #endif
}
