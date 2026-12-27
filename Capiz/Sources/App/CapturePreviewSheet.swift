import AppKit

/// Capiz (Stage 3, N3; EXTRAS §E6.2 step 5, §E6.8): the native preview of one screen capture, before anything is
/// stored or sent. The picture, "Safari window · 1440 × 900 · taken just now", tools Crop and Hide area (draw a box;
/// arrow keys move it, ⇧-arrows resize it, Delete removes a hidden area), Undo; [Retake…] [Cancel] [Add to message]
/// (Return adds, Esc cancels). Hidden areas are burned into the pixels as solid black when the picture is added
/// (`CaptureService.render`). A sheet on the main window (composer), a child panel over the quick-ask panel.
///
/// Page script can't reach it (no bridge op answers it). Dev builds show it too (it is Capiz's own window, no AppKit
/// state is written) and the harness answers it (`capturesheet …`) through the same handlers.
final class CapturePreviewSheet: NSObject, NSWindowDelegate {
    enum Outcome { case add(crop: CGRect?, hides: [CGRect]), cancel, retake }

    /// The sheet on screen (at most one: captures run one at a time).
    private(set) static weak var current: CapturePreviewSheet?
    private static var retained: CapturePreviewSheet?

    let image: CGImage
    let kind: String
    let app: String?
    private(set) var window: NSPanel!
    private let canvas: CaptureCanvasView
    private let modes = NSSegmentedControl(labels: ["Crop", "Hide area"], trackingMode: .selectOne, target: nil, action: nil)
    private let undoButton = NSButton(title: "Undo", target: nil, action: nil)
    private weak var parent: NSWindow?
    private var asSheet = false
    private var completion: ((Outcome) -> Void)?

    private init(image: CGImage, kind: String, app: String?) {
        self.image = image
        self.kind = kind == "display" ? "display" : "window"
        self.app = app
        canvas = CaptureCanvasView(image: image)
        super.init()
    }

    static func present(image: CGImage, kind: String, app: String?, over parent: NSWindow?, attachAsSheet: Bool,
                        completion: @escaping (Outcome) -> Void) {
        current?.finish(.cancel)
        let sheet = CapturePreviewSheet(image: image, kind: kind, app: app)
        sheet.completion = completion
        sheet.parent = parent
        sheet.build()
        retained = sheet
        current = sheet
        sheet.show(attachAsSheet: attachAsSheet)
    }

    // MARK: - Building

    private func build() {
        let panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: 720, height: 560), styleMask: [.titled, .docModalWindow],
                            backing: .buffered, defer: true)
        panel.title = "Screen capture"
        panel.isReleasedWhenClosed = false
        panel.isRestorable = false
        panel.tabbingMode = .disallowed
        panel.delegate = self
        panel.animationBehavior = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? .none : .documentWindow
        panel.setAccessibilityLabel("Screen capture preview")

        let w = image.width, h = image.height
        let header = NSTextField(labelWithString: CaptureSource.header(kind: kind, app: app, width: w, height: h))
        header.font = .systemFont(ofSize: 13, weight: .semibold)
        header.lineBreakMode = .byTruncatingTail

        modes.selectedSegment = 0
        modes.target = self
        modes.action = #selector(modeChanged(_:))
        modes.setToolTip("Drag to choose the part to keep", forSegment: 0)
        modes.setToolTip("Drag over anything you want blacked out", forSegment: 1)
        undoButton.target = self
        undoButton.action = #selector(undoClicked(_:))
        undoButton.bezelStyle = .rounded
        undoButton.keyEquivalent = "z"
        undoButton.keyEquivalentModifierMask = [.command]
        let tools = NSStackView(views: [modes, undoButton])
        tools.orientation = .horizontal
        tools.spacing = 8

        canvas.setAccessibilityLabel(CaptureSource.spoken(kind: kind, app: app, width: w, height: h))
        canvas.translatesAutoresizingMaskIntoConstraints = false
        canvas.onChange = { [weak self] in self?.refresh() }
        let ratio = CGFloat(h) / CGFloat(max(1, w))
        let canvasWidth: CGFloat = 688
        let canvasHeight = min(420, max(180, canvasWidth * ratio))

        let note1 = NSTextField(wrappingLabelWithString: "Only this picture goes into your message. Nothing is sent until you press Ask.")
        let note2 = NSTextField(wrappingLabelWithString: "Hidden areas are blacked out in the picture itself before it is saved.")
        for note in [note1, note2] {
            note.font = .systemFont(ofSize: 11)
            note.textColor = .secondaryLabelColor
            note.preferredMaxLayoutWidth = canvasWidth
        }

        let retake = NSButton(title: "Retake…", target: self, action: #selector(retakeClicked(_:)))
        let cancel = NSButton(title: "Cancel", target: self, action: #selector(cancelClicked(_:)))
        cancel.keyEquivalent = "\u{1b}"
        let add = NSButton(title: "Add to message", target: self, action: #selector(addClicked(_:)))
        add.keyEquivalent = "\r"
        for button in [retake, cancel, add] { button.bezelStyle = .rounded }
        let spacer = NSView()
        spacer.setContentHuggingPriority(NSLayoutConstraint.Priority(1), for: .horizontal)
        let buttons = NSStackView(views: [retake, spacer, cancel, add])
        buttons.orientation = .horizontal
        buttons.spacing = 8

        let stack = NSStackView(views: [header, tools, canvas, note1, note2, buttons])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 8
        stack.edgeInsets = NSEdgeInsets(top: 16, left: 16, bottom: 16, right: 16)
        stack.setCustomSpacing(12, after: canvas)
        stack.setCustomSpacing(14, after: note2)
        stack.translatesAutoresizingMaskIntoConstraints = false
        let content = NSView()
        content.addSubview(stack)
        panel.contentView = content
        NSLayoutConstraint.activate([
            stack.leadingAnchor.constraint(equalTo: content.leadingAnchor), stack.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            stack.topAnchor.constraint(equalTo: content.topAnchor), stack.bottomAnchor.constraint(equalTo: content.bottomAnchor),
            canvas.widthAnchor.constraint(equalToConstant: canvasWidth), canvas.heightAnchor.constraint(equalToConstant: canvasHeight),
            buttons.widthAnchor.constraint(equalTo: stack.widthAnchor, constant: -32),
        ])
        panel.setContentSize(stack.fittingSize)
        panel.initialFirstResponder = canvas
        window = panel
        refresh()
    }

    private func show(attachAsSheet: Bool) {
        asSheet = attachAsSheet && parent != nil && (parent?.isVisible ?? false) && !(parent is NSPanel)
        if asSheet, let parent {
            parent.beginSheet(window) { _ in }
        } else {
            if let parent {
                let frame = parent.frame
                window.setFrameTopLeftPoint(NSPoint(x: frame.midX - window.frame.width / 2, y: frame.maxY - 12))
                window.level = parent.level
                parent.addChildWindow(window, ordered: .above)
            } else {
                window.center()
                window.level = .floating
            }
            if DevHarness.isEnabled { window.orderFrontRegardless() } else { window.makeKeyAndOrderFront(nil) }
        }
        if !DevHarness.isEnabled { window.makeFirstResponder(canvas) }
    }

    private func refresh() {
        undoButton.isEnabled = canvas.canUndo
        modes.selectedSegment = canvas.mode == .crop ? 0 : 1
    }

    // MARK: - Actions

    @objc private func modeChanged(_ sender: NSSegmentedControl) { canvas.mode = sender.selectedSegment == 0 ? .crop : .hide }
    @objc private func undoClicked(_ sender: Any?) { canvas.undo() }
    @objc private func retakeClicked(_ sender: Any?) { finish(.retake) }
    @objc private func cancelClicked(_ sender: Any?) { finish(.cancel) }
    @objc private func addClicked(_ sender: Any?) { finish(.add(crop: canvas.crop, hides: canvas.hides)) }

    func finish(_ outcome: Outcome) {
        guard let completion else { return }
        self.completion = nil
        if asSheet, let parent, window.sheetParent === parent { parent.endSheet(window) }
        else { parent?.removeChildWindow(window); window.orderOut(nil) }
        if Self.current === self { Self.current = nil }
        if Self.retained === self { Self.retained = nil }
        completion(outcome)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool { finish(.cancel); return false }

    /// Cancels this preview when it sits over `window` (the quick-ask panel hiding takes its preview with it).
    func cancel(ifOver window: NSWindow?) {
        guard let window, parent === window else { return }
        finish(.cancel)
    }

    // MARK: - Harness (dev builds; the same handlers as the buttons and the canvas)

    /// `add`, `cancel`, `retake`, `crop` (picture pixels), `hide` (picture pixels), `undo`.
    func harness(_ op: String, rect: CGRect?) -> Bool {
        switch op {
        case "add": addClicked(nil)
        case "cancel": cancelClicked(nil)
        case "retake": retakeClicked(nil)
        case "undo": canvas.undo()
        case "crop":
            guard let rect else { return false }
            canvas.mode = .crop
            canvas.apply(rect: rect)
        case "hide":
            guard let rect else { return false }
            canvas.mode = .hide
            canvas.apply(rect: rect)
        default: return false
        }
        return true
    }

    var state: [String: Any] {
        func r(_ rect: CGRect) -> [Int] { [Int(rect.minX), Int(rect.minY), Int(rect.width), Int(rect.height)] }
        return ["open": completion != nil, "kind": kind, "app": app ?? NSNull(), "width": image.width, "height": image.height,
                "mode": canvas.mode == .crop ? "crop" : "hide", "crop": canvas.crop.map(r) ?? NSNull(), "hides": canvas.hides.map(r),
                "sheet": asSheet, "undo": canvas.canUndo]
    }
}

/// The picture with its crop frame and hidden areas (top-left origin, like the picture's pixels).
final class CaptureCanvasView: NSView {
    enum Mode { case crop, hide }

    let image: CGImage
    var mode: Mode = .crop { didSet { selected = mode == .crop ? -1 : (hides.isEmpty ? nil : hides.count - 1); needsDisplay = true; onChange?() } }
    /// Picture pixels (top-left origin); nil = the whole picture.
    private(set) var crop: CGRect?
    private(set) var hides: [CGRect] = []
    /// -1 = the crop frame, n = hidden area n, nil = nothing (keyboard moves act on it).
    private var selected: Int?
    private var history: [(CGRect?, [CGRect])] = []
    private var dragStart: CGPoint?
    private var dragRect: CGRect?
    var onChange: (() -> Void)?
    var canUndo: Bool { !history.isEmpty }

    init(image: CGImage) {
        self.image = image
        super.init(frame: .zero)
        setAccessibilityElement(true)
        setAccessibilityRole(.image)
    }

    required init?(coder: NSCoder) { fatalError("not used") }

    override var isFlipped: Bool { true }
    override var acceptsFirstResponder: Bool { true }
    override var focusRingMaskBounds: NSRect { bounds }
    override func drawFocusRingMask() { bounds.fill() }

    private var pixelSize: CGSize { CGSize(width: image.width, height: image.height) }

    /// Where the picture is drawn (aspect fit, centred).
    var imageFrame: CGRect {
        let size = pixelSize
        guard size.width > 0, size.height > 0, bounds.width > 0, bounds.height > 0 else { return .zero }
        let f = min(bounds.width / size.width, bounds.height / size.height)
        let w = size.width * f, h = size.height * f
        return CGRect(x: (bounds.width - w) / 2, y: (bounds.height - h) / 2, width: w, height: h)
    }

    override func draw(_ dirtyRect: NSRect) {
        guard let ctx = NSGraphicsContext.current?.cgContext else { return }
        NSColor.windowBackgroundColor.blended(withFraction: 0.08, of: .black)?.setFill()
        bounds.fill()
        let frame = imageFrame
        ctx.saveGState()
        // The view is flipped; CGImage draws bottom-up, so flip for the picture itself.
        ctx.translateBy(x: frame.minX, y: frame.maxY)
        ctx.scaleBy(x: 1, y: -1)
        ctx.draw(image, in: CGRect(origin: .zero, size: frame.size))
        ctx.restoreGState()
        let toView = { (r: CGRect) in CaptureGeometry.view(fromPixels: r, imageFrame: frame, pixelSize: self.pixelSize) }
        for (index, box) in hides.enumerated() {
            NSColor.black.setFill()
            toView(box).fill()
            if selected == index { NSColor.controlAccentColor.setStroke(); NSBezierPath(rect: toView(box).insetBy(dx: -1, dy: -1)).stroke() }
        }
        if let crop {
            let c = toView(crop)
            let shade = NSBezierPath(rect: frame)
            shade.append(NSBezierPath(rect: c).reversed)
            NSColor.black.withAlphaComponent(0.45).setFill()
            shade.fill()
            let outline = NSBezierPath(rect: c.insetBy(dx: 0.5, dy: 0.5))
            outline.lineWidth = selected == -1 ? 2 : 1
            NSColor.white.setStroke()
            outline.setLineDash([5, 3], count: 2, phase: 0)
            outline.stroke()
            for corner in [CGPoint(x: c.minX, y: c.minY), CGPoint(x: c.maxX, y: c.minY), CGPoint(x: c.minX, y: c.maxY), CGPoint(x: c.maxX, y: c.maxY)] {
                NSColor.white.setFill()
                NSBezierPath(ovalIn: CGRect(x: corner.x - 4, y: corner.y - 4, width: 8, height: 8)).fill()
            }
        }
        if let dragRect {
            let d = dragRect.standardized
            if mode == .hide { NSColor.black.withAlphaComponent(0.85).setFill(); d.fill() }
            NSColor.controlAccentColor.setStroke()
            NSBezierPath(rect: d).stroke()
        }
    }

    // MARK: Mouse

    override func mouseDown(with event: NSEvent) {
        window?.makeFirstResponder(self)
        dragStart = convert(event.locationInWindow, from: nil)
        dragRect = nil
    }

    override func mouseDragged(with event: NSEvent) {
        guard let start = dragStart else { return }
        let p = convert(event.locationInWindow, from: nil)
        dragRect = CGRect(x: start.x, y: start.y, width: p.x - start.x, height: p.y - start.y).standardized.intersection(imageFrame)
        needsDisplay = true
    }

    override func mouseUp(with event: NSEvent) {
        defer { dragStart = nil; dragRect = nil; needsDisplay = true }
        guard let drawn = dragRect, drawn.width >= 4, drawn.height >= 4 else { return }
        apply(rect: CaptureGeometry.pixels(fromView: drawn, imageFrame: imageFrame, pixelSize: pixelSize))
    }

    /// A new crop frame or hidden area in picture pixels (the harness uses this too).
    func apply(rect: CGRect) {
        let r = CaptureGeometry.clamp(rect, to: pixelSize)
        guard r.width >= 1, r.height >= 1 else { return }
        history.append((crop, hides))
        if mode == .crop { crop = r; selected = -1 } else { hides.append(r); selected = hides.count - 1 }
        needsDisplay = true
        onChange?()
    }

    func undo() {
        guard let last = history.popLast() else { return }
        (crop, hides) = last
        selected = mode == .crop ? (crop == nil ? nil : -1) : (hides.isEmpty ? nil : hides.count - 1)
        needsDisplay = true
        onChange?()
    }

    // MARK: Keyboard (arrows move the selected frame, ⇧-arrows resize it, Delete removes a hidden area)

    override func keyDown(with event: NSEvent) {
        let shift = event.modifierFlags.contains(.shift)
        let step = max(1, CGFloat(image.width) / 200)
        var dx: CGFloat = 0, dy: CGFloat = 0
        switch event.keyCode {
        case 123: dx = -step
        case 124: dx = step
        case 125: dy = step
        case 126: dy = -step
        case 51, 117:
            if let index = selected, index >= 0, index < hides.count {
                history.append((crop, hides)); hides.remove(at: index); selected = hides.isEmpty ? nil : hides.count - 1
                needsDisplay = true; onChange?()
            }
            return
        default:
            super.keyDown(with: event); return
        }
        guard let index = selected else {
            // Nothing selected yet: start a crop frame (or hidden area) in the middle of the picture.
            let size = pixelSize
            apply(rect: CGRect(x: size.width / 4, y: size.height / 4, width: size.width / 2, height: size.height / 2))
            return
        }
        var rect = index == -1 ? (crop ?? CGRect(origin: .zero, size: pixelSize)) : hides[index]
        if shift { rect.size.width = max(8, rect.width + dx); rect.size.height = max(8, rect.height + dy) }
        else { rect.origin.x += dx; rect.origin.y += dy }
        rect.origin.x = min(max(0, rect.minX), pixelSize.width - rect.width)
        rect.origin.y = min(max(0, rect.minY), pixelSize.height - rect.height)
        let clamped = CaptureGeometry.clamp(rect, to: pixelSize)
        history.append((crop, hides))
        if index == -1 { crop = clamped } else { hides[index] = clamped }
        needsDisplay = true
        onChange?()
    }
}
