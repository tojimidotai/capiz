import CoreGraphics
import Foundation

/// Capiz (Stage 3, N3; EXTRAS §E6.4, §E6.10): the pure parts of screen capture, unit-tested in
/// `tests/stage3/s3-native3/tests/swift`:
/// - `CaptureRetention`: which stored captures a launch sweep deletes (meta + clock → ids; no timers);
/// - `CaptureGeometry`: crop and hidden areas from view points to picture pixels (clamped, whole pixels), the output
///   size (long edge ≤ 2560 px) and the output format (PNG, or JPEG 0.9 when the PNG is over 4 MB);
/// - `CaptureSource`: the picked window's app name, cleaned (no window titles are ever kept).
enum CaptureRetention {
    struct Entry: Equatable {
        let id: String
        /// Milliseconds since 1970 (the store's `createdAt`).
        let createdAt: Int
        /// True once Hermes has it (the page said so with `capture.discard {id, sent:true}` while keeping copies).
        let sent: Bool
        /// Milliseconds since 1970; set for a sent capture kept "For 7 days".
        let keepUntil: Int?
        /// False when the meta is missing, unreadable or not a capture's.
        let valid: Bool
    }

    static let unsentLifetimeMs = 24 * 3600 * 1000
    static let keptLifetimeMs = 7 * 24 * 3600 * 1000

    /// The ids a sweep at `nowMs` deletes: anything that isn't a valid capture; unsent captures older than 24 hours;
    /// sent captures past their keep date, without one, or older than 7 days.
    static func sweep(_ entries: [Entry], nowMs: Int) -> [String] {
        entries.filter { entry in
            guard entry.valid else { return true }
            if !entry.sent { return nowMs - entry.createdAt > unsentLifetimeMs || entry.createdAt - nowMs > unsentLifetimeMs }
            guard let until = entry.keepUntil else { return true }
            return nowMs > until || nowMs - entry.createdAt > keptLifetimeMs
        }.map(\.id)
    }

    /// The meta of a stored capture → an entry (`valid` only for `origin: "capture"` with a numeric `createdAt`).
    static func entry(id: String, meta: [String: Any]?) -> Entry {
        guard let meta, meta["origin"] as? String == "capture", let created = (meta["createdAt"] as? NSNumber)?.intValue else {
            return Entry(id: id, createdAt: 0, sent: false, keepUntil: nil, valid: false)
        }
        return Entry(id: id, createdAt: created, sent: meta["sent"] as? Bool ?? false,
                     keepUntil: (meta["keepUntil"] as? NSNumber)?.intValue, valid: true)
    }

    /// After `capture.discard {id, sent}`: delete the file, or (sent and "For 7 days") keep it until `nowMs + 7 days`.
    static func keepAfterDiscard(sent: Bool, keep: String) -> Bool { sent && keep == "7d" }
}

enum CaptureGeometry {
    static let maxLongEdge: CGFloat = 2560
    static let pngLimitBytes = 4 * 1024 * 1024
    static let jpegQuality: CGFloat = 0.9

    /// A rectangle in points (top-left origin) → whole pixels at `scale`, clamped to `pixelSize`. Empty when nothing
    /// of it is inside.
    static func pixels(fromPoints rect: CGRect, scale: CGFloat, pixelSize: CGSize) -> CGRect {
        let scaled = CGRect(x: rect.minX * scale, y: rect.minY * scale, width: rect.width * scale, height: rect.height * scale)
        return clamp(scaled.standardized, to: pixelSize)
    }

    /// A rectangle in the preview's view (points, top-left origin) where the picture is drawn in `imageFrame` → picture
    /// pixels (top-left origin), whole pixels, clamped.
    static func pixels(fromView rect: CGRect, imageFrame: CGRect, pixelSize: CGSize) -> CGRect {
        guard imageFrame.width > 0, imageFrame.height > 0 else { return .zero }
        let sx = pixelSize.width / imageFrame.width, sy = pixelSize.height / imageFrame.height
        let r = rect.standardized
        let mapped = CGRect(x: (r.minX - imageFrame.minX) * sx, y: (r.minY - imageFrame.minY) * sy, width: r.width * sx, height: r.height * sy)
        return clamp(mapped, to: pixelSize)
    }

    /// Picture pixels → the preview's view (points), the inverse of `pixels(fromView:…)` (for drawing the boxes).
    static func view(fromPixels rect: CGRect, imageFrame: CGRect, pixelSize: CGSize) -> CGRect {
        guard pixelSize.width > 0, pixelSize.height > 0 else { return .zero }
        let sx = imageFrame.width / pixelSize.width, sy = imageFrame.height / pixelSize.height
        return CGRect(x: imageFrame.minX + rect.minX * sx, y: imageFrame.minY + rect.minY * sy, width: rect.width * sx, height: rect.height * sy)
    }

    /// Whole pixels (outward), inside `0…size`.
    static func clamp(_ rect: CGRect, to size: CGSize) -> CGRect {
        let r = rect.standardized
        let x0 = max(0, floor(r.minX)), y0 = max(0, floor(r.minY))
        let x1 = min(size.width, ceil(r.maxX)), y1 = min(size.height, ceil(r.maxY))
        guard x1 > x0, y1 > y0 else { return .zero }
        return CGRect(x: x0, y: y0, width: x1 - x0, height: y1 - y0)
    }

    /// The crop actually used: the requested one clamped, or the whole picture when it is empty or smaller than 8 px.
    static func effectiveCrop(_ crop: CGRect?, pixelSize: CGSize) -> CGRect {
        let whole = CGRect(origin: .zero, size: pixelSize)
        guard let crop else { return whole }
        let c = clamp(crop, to: pixelSize)
        return (c.width < 8 || c.height < 8) ? whole : c
    }

    /// Hidden areas relative to the crop (picture pixels, top-left origin), clamped to it; empty ones dropped.
    static func hiddenInCrop(_ hides: [CGRect], crop: CGRect) -> [CGRect] {
        hides.compactMap { box in
            let inside = clamp(box, to: CGSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)).intersection(crop)
            guard !inside.isNull, inside.width >= 1, inside.height >= 1 else { return nil }
            return inside.offsetBy(dx: -crop.minX, dy: -crop.minY)
        }
    }

    /// The output size for a crop: the long edge at most 2560 px, aspect kept, at least 1 px.
    static func outputSize(for crop: CGSize) -> CGSize {
        let long = max(crop.width, crop.height)
        guard long > maxLongEdge else { return CGSize(width: max(1, crop.width), height: max(1, crop.height)) }
        let f = maxLongEdge / long
        return CGSize(width: max(1, (crop.width * f).rounded()), height: max(1, (crop.height * f).rounded()))
    }

    enum Format: String { case png, jpeg }

    /// PNG unless it is over 4 MB, then JPEG at quality 0.9.
    static func format(pngBytes: Int) -> Format { pngBytes > pngLimitBytes ? .jpeg : .png }

    /// "screen-YYYY-MM-DD-HHMM.png" (local time).
    static func fileName(date: Date, format: Format, calendar: Calendar = .current) -> String {
        let c = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        return String(format: "screen-%04d-%02d-%02d-%02d%02d.%@", c.year ?? 0, c.month ?? 0, c.day ?? 0, c.hour ?? 0, c.minute ?? 0,
                      format == .png ? "png" : "jpg")
    }
}

enum CaptureSource {
    /// The picked window's app name for the tile ("Screen · {app}"): one line, hidden characters removed (NotifyText),
    /// at most 64 characters; a display has no app.
    static func cleanApp(_ raw: String?) -> String? {
        guard let raw else { return nil }
        let cleaned = NotifyText.clean(String(raw.prefix(400)), max: 64).trimmingCharacters(in: .whitespaces)
        return cleaned.isEmpty ? nil : cleaned
    }

    /// The header line of the preview sheet: "Safari window · 1440 × 900 · taken just now".
    static func header(kind: String, app: String?, width: Int, height: Int) -> String {
        let what = kind == "display" ? "Screen" : "\(app ?? "App") window"
        return "\(what) · \(width) × \(height) · taken just now"
    }

    /// VoiceOver label: "Screen capture of Safari window, 1440 by 900".
    static func spoken(kind: String, app: String?, width: Int, height: Int) -> String {
        let what = kind == "display" ? "the screen" : "\(app ?? "an app") window"
        return "Screen capture of \(what), \(width) by \(height)"
    }
}
