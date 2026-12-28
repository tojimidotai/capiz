// Puts a band with the word DEV on the app icon, for the copy to try things in (`build.sh`, try).
// Usage (repository folder):
//   iconutil -c iconset Capiz/Resources/AppIcon.icns -o .cache/base.iconset
//   swiftc tools/dev-icon.swift -o .cache/dev-icon-tool && .cache/dev-icon-tool .cache/base.iconset .cache/dev.iconset
//   iconutil -c icns .cache/dev.iconset -o Capiz/Resources/AppIcon-dev.icns
import AppKit

let arguments = CommandLine.arguments
guard arguments.count == 3 else { print("usage: dev-icon <in.iconset> <out.iconset>"); exit(2) }
let from = URL(fileURLWithPath: arguments[1]), to = URL(fileURLWithPath: arguments[2])
try FileManager.default.createDirectory(at: to, withIntermediateDirectories: true)
for name in try FileManager.default.contentsOfDirectory(atPath: from.path) where name.hasPrefix("icon_") {
    guard let base = NSBitmapImageRep(data: try Data(contentsOf: from.appendingPathComponent(name))) else { print("not a picture: \(name)"); exit(1) }
    let side = base.pixelsWide, s = CGFloat(side) / 1024
    guard let out = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
          let context = NSGraphicsContext(bitmapImageRep: out) else { exit(1) }
    NSGraphicsContext.current = context
    context.imageInterpolation = .high
    base.draw(in: NSRect(x: 0, y: 0, width: side, height: side))
    // Only where the tile is: its round corners stay round.
    context.compositingOperation = .sourceAtop
    let band = NSRect(x: 0, y: 0, width: 1024 * s, height: 400 * s)
    NSColor(srgbRed: 1, green: 0.62, blue: 0.04, alpha: 1).setFill()
    band.fill(using: .sourceAtop)
    let font = NSFont.systemFont(ofSize: 250 * s, weight: .black)
    let text = NSAttributedString(string: "DEV", attributes: [.font: font, .kern: 14 * s, .foregroundColor: NSColor(srgbRed: 0.13, green: 0.07, blue: 0.25, alpha: 1)])
    let size = text.size()
    // The tile starts at 100 of 1024, so the middle of the band that shows is at 250.
    text.draw(at: NSPoint(x: (1024 * s - size.width) / 2 + 7 * s, y: 250 * s - size.height / 2))
    context.flushGraphics()
    guard let png = out.representation(using: .png, properties: [:]) else { exit(1) }
    try png.write(to: to.appendingPathComponent(name))
}
