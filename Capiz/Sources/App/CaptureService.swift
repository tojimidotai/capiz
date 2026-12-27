import AppKit
import ImageIO
import UniformTypeIdentifiers
#if !HS_DEV
import ScreenCaptureKit
#endif

/// Capiz (Stage 3, N3; EXTRAS §E6, DESIGN-3 §9.6): screen capture for the composer and the quick-ask panel.
///
/// - Only from a click in Capiz (Screen… in the composer's "+" menu or Chat menu, the panel's Screen… button): the page's
///   `capture.start` also needs a recent real gesture (`UserIntent`, checked in NativeBridge) and Capiz must be the
///   active app (or the panel in front). No target parameter, no timer, no repeat, no shortcut outside Capiz.
/// - Release builds: macOS' own content picker (`SCContentSharingPicker`: one window or one display, Capiz's own windows
///   left out unless Settings says otherwise) and ONE frame (`SCScreenshotManager`, no cursor, no audio); the picker is
///   turned off right after the pick. No content enumeration and no stream object is ever created (S5). If macOS still
///   asks for Screen Recording, a native sheet explains and only its button asks macOS (`CGRequestScreenCaptureAccess`)
///   and opens System Settings; Capiz never turns it on.
/// - Dev builds never touch ScreenCaptureKit, the picker or TCC (the ScreenCaptureKit code is not even compiled in):
///   the frame comes from the harness's queued fixture (`capturefake`), then the real preview sheet, which the harness
///   answers (`capturesheet add|cancel|retake|crop|hide`).
/// - Then the native preview sheet (crop, hide areas, confirm): hidden areas are burned into the pixels as solid black,
///   the picture is scaled to a long edge ≤ 2560 px and stored as PNG (JPEG 0.9 over 4 MB) in `captures.noindex/`
///   (0600, `origin: "capture"`). Only the picked window's app name is kept (never a window title). Logs record sizes and
///   outcomes only.
final class CaptureService: NSObject {
    static let shared = CaptureService()

    /// The attachments store (AppDelegate sets it).
    weak var store: AttachmentStore?
    /// Settings: "Show Capiz's own windows in the picker" and "Keep a copy" (AppDelegate sets it).
    var settings: () -> (includeStudio: Bool, keep: String) = { (false, "until-sent") }

    private(set) var busy = false
    /// Capture ids per target handed out since launch and not discarded (at most 4 in one draft).
    private var draft: [String: [String]] = ["composer": [], "quickask": []]
    private(set) var lastItem: [String: Any]?
    private(set) var lastOutcome = ""
    static let maxInDraft = 4
    static let targets: Set<String> = ["composer", "quickask"]

    static let messages: [String: String] = [
        "cancelled": "",
        "unavailable": "Screen capture isn’t available on this Mac.",
        "denied": "macOS needs your OK before Capiz can capture the screen.",
        "busy": "A screen capture is already in progress.",
        "not_active": "Screen capture starts only from a click in Capiz.",
        "too_many": "A message can have up to 4 screen captures.",
        "failed": "Capiz couldn’t capture the screen. Try again.",
        "closed": "That window closed before it was captured.",
        "store": "Capiz couldn’t store the screen capture.",
    ]

    static func refusal(_ code: String) -> [String: Any] {
        let wire = ["closed", "store"].contains(code) ? "failed" : code
        return ["ok": false, "code": wire, "message": messages[code] ?? messages["failed"]!]
    }

    // MARK: - Status

    var available: Bool { true }   // macOS 14+ (the minimum) has the picker; dev builds use the fake source

    func status() -> [String: Any] {
        ["available": available, "method": available ? "picker" : "none",
         "permission": DevHarness.isEnabled ? "dev" : "not-needed", "stored": store?.capturesCount() ?? 0]
    }

    /// `extras.get` runtime `capture` (N1/N2 left a placeholder; NativeBridge fills it from here).
    func runtime() -> [String: Any] {
        ["available": available, "permission": DevHarness.isEnabled ? "dev" : "not-needed", "stored": store?.capturesCount() ?? 0]
    }

    func inDraft(_ target: String) -> Int {
        guard let store else { return 0 }
        draft[target] = (draft[target] ?? []).filter { store.captureExists($0) }
        return draft[target]?.count ?? 0
    }

    func forget(_ id: String) {
        for key in draft.keys { draft[key]?.removeAll { $0 == id } }
    }

    // MARK: - Start

    /// Whether Capiz may start a capture now: the active app (or, for the panel, the panel in front). Dev builds never
    /// take focus, so there the visible window or panel counts, unless the harness simulates an inactive app.
    func studioActive(for target: String, panelVisible: Bool) -> Bool {
        if DevHarness.isEnabled {
            if DevHarness.captureSimulatesInactive() { return false }
            return target == "quickask" ? panelVisible : (AppLifetime.shared.windowController?.window?.isVisible ?? false)
        }
        if NSApp.isActive { return true }
        return target == "quickask" && panelVisible
    }

    /// `capture.start {for}` (page) and the panel's Screen… button. The completion gets `{ok:true, item}` or a refusal
    /// (`code` cancelled | unavailable | denied | busy | not_active | too_many | failed, `message`).
    func start(for target: String, parent: NSWindow?, panelVisible: Bool = false, completion: @escaping ([String: Any]) -> Void) {
        guard Self.targets.contains(target) else { completion(Self.refusal("failed")); return }
        guard !busy else { note("busy"); completion(Self.refusal("busy")); return }
        guard studioActive(for: target, panelVisible: panelVisible) else { note("not_active"); completion(Self.refusal("not_active")); return }
        guard inDraft(target) < Self.maxInDraft else { note("too_many"); completion(Self.refusal("too_many")); return }
        guard available else { completion(Self.refusal("unavailable")); return }
        busy = true
        QuickAskController.shared.captureInProgress = true
        let finish: ([String: Any]) -> Void = { [weak self] answer in
            self?.busy = false
            QuickAskController.shared.captureInProgress = false
            if let item = answer["item"] as? [String: Any], let id = item["id"] as? String {
                self?.draft[target, default: []].append(id)
                self?.lastItem = item
            }
            self?.lastOutcome = (answer["ok"] as? Bool == true) ? "added" : (answer["code"] as? String ?? "failed")
            completion(answer)
        }
        acquire(parent: parent) { [weak self] frame in
            guard let self else { return }
            switch frame {
            case .failure(let code):
                self.note(code)
                finish(Self.refusal(code))
            case .success(let picked):
                self.preview(picked, parent: parent, target: target, finish: finish)
            }
        }
    }

    struct Frame { let image: CGImage; let kind: String; let app: String? }
    enum Acquired { case success(Frame), failure(String) }

    /// One frame: the dev fixture, or (release) the system picker and one screenshot.
    private func acquire(parent: NSWindow?, done: @escaping (Acquired) -> Void) {
        if DevHarness.isEnabled {
            guard let fake = DevHarness.takeCaptureFake() else { done(.failure("cancelled")); return }
            done(.success(Frame(image: fake.image, kind: fake.kind, app: CaptureSource.cleanApp(fake.app))))
            return
        }
        #if !HS_DEV
        if #available(macOS 14.0, *) {
            pickOneFrame(parent: parent, done: done)
            return
        }
        #endif
        done(.failure("unavailable"))
    }

    private func preview(_ frame: Frame, parent: NSWindow?, target: String, finish: @escaping ([String: Any]) -> Void) {
        CapturePreviewSheet.present(image: frame.image, kind: frame.kind, app: frame.app, over: parent, attachAsSheet: target == "composer") { [weak self] outcome in
            guard let self else { return }
            switch outcome {
            case .cancel:
                self.note("cancelled")
                finish(Self.refusal("cancelled"))
            case .retake:
                // Retake: a new pick (the busy flag is kept; the old frame is dropped, nothing was stored).
                self.acquire(parent: parent) { again in
                    switch again {
                    case .failure(let code): self.note(code); finish(Self.refusal(code))
                    case .success(let next): self.preview(next, parent: parent, target: target, finish: finish)
                    }
                }
            case .add(let crop, let hides):
                guard let rendered = Self.render(frame.image, crop: crop, hides: hides), let store = self.store else {
                    self.note("failed"); finish(Self.refusal("failed")); return
                }
                var source: [String: Any] = ["kind": frame.kind == "display" ? "display" : "window"]
                if frame.kind != "display", let app = frame.app { source["app"] = app }
                store.storeCapture(data: rendered.data, format: rendered.format, width: rendered.width, height: rendered.height, source: source) { item, error in
                    guard let item, error == nil else { self.note("store"); finish(Self.refusal("store")); return }
                    Log.info("capture stored: \(rendered.width)×\(rendered.height) \(rendered.format.rawValue) \(rendered.data.count) bytes (\(target))")
                    finish(["ok": true, "item": item])
                }
            }
        }
    }

    private func note(_ code: String) {
        Log.info("capture \(code)")
        if ["not_active", "busy", "too_many"].contains(code) { SecurityLog.note("capture", "refused: \(code)", quiet: true) }
    }

    // MARK: - Rendering (crop, black-out, scale, encode)

    /// Crop (picture pixels, top-left origin; nil = whole), hidden areas burned in as opaque black, long edge ≤ 2560 px,
    /// PNG (JPEG 0.9 when the PNG is over 4 MB).
    static func render(_ image: CGImage, crop: CGRect?, hides: [CGRect]) -> (data: Data, format: CaptureGeometry.Format, width: Int, height: Int)? {
        let pixelSize = CGSize(width: image.width, height: image.height)
        let cropRect = CaptureGeometry.effectiveCrop(crop, pixelSize: pixelSize)
        let boxes = CaptureGeometry.hiddenInCrop(hides, crop: cropRect)
        guard let cropped = image.cropping(to: cropRect) else { return nil }
        let out = CaptureGeometry.outputSize(for: cropRect.size)
        let w = Int(out.width), h = Int(out.height)
        let f = out.width / cropRect.width
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.interpolationQuality = .high
        ctx.draw(cropped, in: CGRect(x: 0, y: 0, width: w, height: h))
        ctx.setFillColor(CGColor(srgbRed: 0, green: 0, blue: 0, alpha: 1))
        ctx.setBlendMode(.copy)
        for box in boxes {
            // Top-left origin → the context's bottom-left origin; whole pixels outward so nothing of the area shows.
            let r = CGRect(x: box.minX * f, y: CGFloat(h) - box.maxY * f, width: box.width * f, height: box.height * f).integral
            ctx.fill(r)
        }
        guard let result = ctx.makeImage(), let png = encode(result, type: UTType.png, quality: nil) else { return nil }
        if CaptureGeometry.format(pngBytes: png.count) == .png { return (png, .png, w, h) }
        // JPEG has no alpha: flatten on white first.
        guard let flat = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                                   bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
        flat.setFillColor(CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1))
        flat.fill(CGRect(x: 0, y: 0, width: w, height: h))
        flat.draw(result, in: CGRect(x: 0, y: 0, width: w, height: h))
        guard let flatImage = flat.makeImage(), let jpeg = encode(flatImage, type: UTType.jpeg, quality: CaptureGeometry.jpegQuality) else { return nil }
        return (jpeg, .jpeg, w, h)
    }

    private static func encode(_ image: CGImage, type: UTType, quality: CGFloat?) -> Data? {
        let data = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(data, type.identifier as CFString, 1, nil) else { return nil }
        var props: [CFString: Any] = [:]
        if let quality { props[kCGImageDestinationLossyCompressionQuality] = quality }
        CGImageDestinationAddImage(dest, image, props as CFDictionary)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return data as Data
    }

    // MARK: - Release: the system picker and one frame

    #if !HS_DEV
    private var pickerObserver: AnyObject?

    @available(macOS 14.0, *)
    private func pickOneFrame(parent: NSWindow?, done: @escaping (Acquired) -> Void) {
        guard !DevHarness.isEnabled else { done(.failure("unavailable")); return }   // never in dev builds (compiled out there too)
        let picker = SCContentSharingPicker.shared
        var configuration = SCContentSharingPickerConfiguration()
        configuration.allowedPickerModes = [.singleWindow, .singleDisplay]
        configuration.allowsChangingSelectedContent = false
        if !settings().includeStudio, let own = Bundle.main.bundleIdentifier { configuration.excludedBundleIDs = [own] }
        picker.defaultConfiguration = configuration
        picker.maximumStreamCount = 1
        let observer = PickerObserver()
        pickerObserver = observer
        let stop: () -> Void = { [weak self] in
            picker.remove(observer)
            picker.isActive = false
            self?.pickerObserver = nil
        }
        observer.onCancel = { DispatchQueue.main.async { stop(); done(.failure("cancelled")) } }
        observer.onFail = { _ in DispatchQueue.main.async { stop(); done(.failure("failed")) } }
        observer.onPick = { [weak self] filter in
            DispatchQueue.main.async {
                stop()   // one pick, then the picker is off; nothing keeps running
                self?.captureOne(filter: filter, parent: parent, done: done)
            }
        }
        picker.add(observer)
        picker.isActive = true
        picker.present()
    }

    @available(macOS 14.0, *)
    private func captureOne(filter: SCContentFilter, parent: NSWindow?, done: @escaping (Acquired) -> Void) {
        let configuration = SCStreamConfiguration()   // settings for the one screenshot (no stream is created)
        let scale = CGFloat(filter.pointPixelScale)
        configuration.width = max(1, Int(filter.contentRect.width * scale))
        configuration.height = max(1, Int(filter.contentRect.height * scale))
        configuration.showsCursor = false
        configuration.capturesAudio = false
        let kind = filter.style == .display ? "display" : "window"
        var app: String?
        if #available(macOS 15.2, *), kind == "window" {
            app = filter.includedWindows.first?.owningApplication?.applicationName   // the app's name only, never the window title
        }
        SCScreenshotManager.captureImage(contentFilter: filter, configuration: configuration) { [weak self] image, error in
            DispatchQueue.main.async {
                if let image {
                    done(.success(Frame(image: image, kind: kind, app: CaptureSource.cleanApp(app))))
                } else if let error = error as NSError?, error.domain == SCStreamErrorDomain, error.code == SCStreamError.userDeclined.rawValue {
                    self?.explainPermission(parent: parent)
                    done(.failure("denied"))
                } else {
                    done(.failure(kind == "window" ? "closed" : "failed"))
                }
            }
        }
    }

    /// macOS still wants Screen Recording: explain; only the sheet's button asks macOS and opens System Settings.
    private func explainPermission(parent: NSWindow?) {
        guard !DevHarness.isEnabled else { return }
        ConfirmPrompt.ask(window: parent, title: "macOS needs your OK before Capiz can capture the screen.",
                          message: "Open System Settings › Privacy & Security › Screen & System Audio Recording, turn on Capiz, then try again. Capiz can’t turn this on for you.",
                          confirmTitle: "Open System Settings", kind: "capture-permission") { yes in
            guard yes, !DevHarness.isEnabled else { return }
            _ = CGRequestScreenCaptureAccess()
            if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture") {
                NSWorkspace.shared.open(url)
            }
        }
    }
    #endif
}

#if !HS_DEV
/// The picker's answers (one pick or a cancel). The protocol's stream parameter is always nil here: Capiz never creates
/// a stream, it takes one screenshot of the picked content.
@available(macOS 14.0, *)
private final class PickerObserver: NSObject, SCContentSharingPickerObserver {
    var onPick: ((SCContentFilter) -> Void)?
    var onCancel: (() -> Void)?
    var onFail: ((Error) -> Void)?
    func contentSharingPicker(_ picker: SCContentSharingPicker, didCancelFor stream: SCStream?) { onCancel?() }
    func contentSharingPicker(_ picker: SCContentSharingPicker, didUpdateWith filter: SCContentFilter, for stream: SCStream?) { onPick?(filter) }
    func contentSharingPickerStartDidFailWithError(_ error: Error) { onFail?(error) }
}
#endif
