// Draws the Capiz app icon and the phone icon: the mark, flat, in black on white (look "b"; "a" and "c" were the other drafts).
// Original artwork, no third-party parts. The sunrise icon that came before is drawn by tools/make-icon.swift.
// Usage (repository folder):
//   swiftc -O tools/flat-icon.swift -o .cache/flat-icon && .cache/flat-icon .cache/icons
//   iconutil -c icns .cache/icons/b/AppIcon.iconset -o Capiz/Resources/AppIcon.icns
//   and from .cache/icons/b: AppIcon-1024.png to Capiz/Resources, phone-180.png to Capiz/Web/assets/brand/phone-icon.png
import AppKit
import SwiftUI

let out = URL(fileURLWithPath: CommandLine.arguments[1])
func gray(_ v: Double, _ a: Double = 1) -> CGColor { CGColor(srgbRed: v, green: v, blue: min(1, v + 0.006), alpha: a) }
func squircle(_ r: CGRect, _ radius: CGFloat) -> CGPath { SwiftUI.Path(roundedRect: r, cornerRadius: radius, style: .continuous).cgPath }
func round(_ r: CGRect, _ c: CGFloat) -> CGPath { CGPath(roundedRect: r, cornerWidth: c, cornerHeight: c, transform: nil) }

/// The mark in its own units: a square of 54, y down. `line` is the thickness of the frame (4.5 in the app).
struct Mark {
    var line: CGFloat = 4.5, outer: CGFloat = 13.5, small: CGFloat = 1.8
    var whole: CGPath { squircle(CGRect(x: 0, y: 0, width: 54, height: 54), outer) }
    /// The four openings: round corners inside, and along the outside exactly as far from the edge as the frame is thick. The sun is cut out of the sky.
    var panes: [CGPath] {
        let l = line, up0 = 18.75 - l / 2, up1 = 18.75 + l / 2, a0 = 24.75 - l / 2, a1 = 24.75 + l / 2, b0 = horizon, b1 = 30.75 + l / 2, e = 54 - l
        let inside = whole.subtracting(whole.copy(strokingWithWidth: 2 * l, lineCap: .butt, lineJoin: .round, miterLimit: 4))
        return [CGRect(x: l, y: l, width: up0 - l, height: a0 - l), CGRect(x: l, y: a1, width: up0 - l, height: e - a1), CGRect(x: up1, y: l, width: e - up1, height: b0 - l),
                CGRect(x: up1, y: b1, width: e - up1, height: e - b1)].enumerated().map { n, r in let p = round(r, small).intersection(inside); return n == 2 ? p.subtracting(sun) : p }
    }
    var horizon: CGFloat { 30.75 - line / 2 }
    var centre: CGFloat { (18.75 + line / 2 + 54 - line) / 2 }
    var sun: CGPath { let p = CGMutablePath(); p.addArc(center: CGPoint(x: centre, y: horizon), radius: 10.5, startAngle: 0, endAngle: 2 * .pi, clockwise: false); return p }
    var gleam: CGPath { let h = max(4.5, line), y = (30.75 + line / 2 + 54 - line) / 2 - h / 2; return CGPath(roundedRect: CGRect(x: centre - 6.75, y: y, width: 13.5, height: h), cornerWidth: h / 2, cornerHeight: h / 2, transform: nil) }
}

enum Look: String, CaseIterable { case a, b, c }

func fill(_ g: CGContext, _ path: CGPath, _ top: CGColor, _ bottom: CGColor, _ box: CGRect, evenOdd: Bool = false) {
    g.saveGState(); g.addPath(path); g.clip(using: evenOdd ? .evenOdd : .winding)
    let shade = CGGradient(colorsSpace: CGColorSpace(name: CGColorSpace.sRGB)!, colors: [top, bottom] as CFArray, locations: [0, 1])!
    g.drawLinearGradient(shade, start: CGPoint(x: box.midX, y: box.minY), end: CGPoint(x: box.midX, y: box.maxY), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]); g.restoreGState()
}

/// Draws into the unit square `box`. bold: 0 for large pictures, 1 for the smallest. phone: fills the square, because iOS cuts the corners itself.
func draw(_ look: Look, _ g: CGContext, _ box: CGRect, bold: CGFloat, phone: Bool) {
    let side = box.width, shape = phone ? CGPath(rect: box, transform: nil) : squircle(box, side * 0.225)
    let share: CGFloat = look == .c ? 1 : 0.60 + 0.03 * bold
    var mark = Mark(); mark.line = look == .c ? 4.6 + 0.5 * bold : 4.5 + 0.9 * bold
    if look == .c { mark.outer = 54 * 0.225 + 0.6 }
    let unit = side * share / 54
    var place = CGAffineTransform(translationX: box.midX - 27 * unit, y: box.midY - 27 * unit).scaledBy(x: unit, y: unit)
    func at(_ p: CGPath) -> CGPath { p.copy(using: &place)! }
    let area = CGRect(x: box.midX - 27 * unit, y: box.midY - 27 * unit, width: 54 * unit, height: 54 * unit)
    switch look {
    case .a, .b:
        let night = look == .a
        fill(g, shape, night ? gray(0.225) : gray(1), night ? gray(0.095) : gray(0.905), box)
        let frame = CGMutablePath(); frame.addPath(at(mark.whole)); for p in mark.panes { frame.addPath(at(p)) }
        let top = night ? gray(1) : gray(0.20), bottom = night ? gray(0.86) : gray(0.07)
        fill(g, frame, top, bottom, area, evenOdd: true)
        fill(g, at(mark.gleam), top, bottom, area)
    case .c:
        fill(g, shape, gray(1), gray(0.88), box)
        let p = mark.panes
        for n in 0...1 { fill(g, at(p[n]), gray(0.33), gray(0.20), area) }
        fill(g, at(p[2]), gray(0.13), gray(0.25), at(p[2]).boundingBox); fill(g, at(p[3]), gray(0.17), gray(0.09), at(p[3]).boundingBox)
        fill(g, at(mark.gleam), gray(1), gray(0.88), box)
    }
    if !phone && look != .a {                                     // a hairline, so that the white tile has an edge on a white ground
        g.saveGState(); g.addPath(shape); g.clip(); g.addPath(shape); g.setStrokeColor(gray(0, 0.10)); g.setLineWidth(max(side * 0.004, 1)); g.strokePath(); g.restoreGState()
    }
}

func picture(_ size: Int, _ body: (CGContext) -> Void) -> CGImage {
    let g = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    g.translateBy(x: 0, y: CGFloat(size)); g.scaleBy(x: 1, y: -1); g.setShouldAntialias(true); g.interpolationQuality = .high; body(g); return g.makeImage()!
}
func save(_ image: CGImage, _ url: URL) throws { try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!.write(to: url) }

for look in Look.allCases {
    let folder = out.appendingPathComponent(look.rawValue), set = folder.appendingPathComponent("AppIcon.iconset")
    try FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)
    func mac(_ size: Int, _ bold: CGFloat) -> CGImage { picture(size) { let u = CGFloat(size) / 1024; draw(look, $0, CGRect(x: 100 * u, y: 100 * u, width: 824 * u, height: 824 * u), bold: bold, phone: false) } }
    // No 16 and 32 pixel pictures on purpose: with them macOS 27 puts the small sizes in a grey box (tools/make-icon.swift).
    for (name, size, bold) in [("32x32@2x", 64, 1.0), ("128x128", 128, 0.6), ("128x128@2x", 256, 0.3), ("256x256", 256, 0.3), ("256x256@2x", 512, 0.1), ("512x512", 512, 0.1), ("512x512@2x", 1024, 0)] {
        try save(mac(size, CGFloat(bold)), set.appendingPathComponent("icon_\(name).png"))
    }
    try save(mac(1024, 0), folder.appendingPathComponent("AppIcon-1024.png"))
    for size in [180, 1024] { try save(picture(size) { draw(look, $0, CGRect(x: 0, y: 0, width: size, height: size), bold: size == 180 ? 0.4 : 0, phone: true) }, folder.appendingPathComponent("phone-\(size).png")) }
}
print("ok")
