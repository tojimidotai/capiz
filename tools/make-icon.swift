// Draws the Capiz app icon from tools/icon/icon.metal: a window of capiz shell, slid open to the morning sun over the sea.
// Original artwork, no third-party parts. The picture is computed on the graphics chip of this Mac, 96 to 1536 passes a size.
// Usage (repository folder):
//   swiftc -O tools/make-icon.swift -o .cache/make-icon && .cache/make-icon tools/icon/icon.metal .cache/AppIcon.iconset
//   iconutil -c icns .cache/AppIcon.iconset -o Capiz/Resources/AppIcon.icns
// Next to the .iconset it writes AppIcon-1024.png (for Capiz/Resources) and icon-16, -32, -48 (64 px) and -128.png (for
// Capiz/Web/assets/icons; these fill their square).
//
// The app icon is the standard Mac tile: 824 of 1024 pixels with clear space around it. macOS 14 and 15 show it as it is;
// macOS 26 and later recognise the shape and draw their own tile from it. It has no 16 and 32 pixel pictures on purpose:
// with them in the file macOS 27 puts the small sizes in a grey box.
import AppKit
import Metal

let arguments = CommandLine.arguments
guard arguments.count == 3 else { print("usage: make-icon <icon.metal> <out.iconset>"); exit(2) }
let source = try String(contentsOfFile: arguments[1], encoding: .utf8), out = URL(fileURLWithPath: arguments[2])
// The folder is deleted and made again, so it has to be an .iconset with nothing but icons in it, or not there yet.
let old = FileManager.default.fileExists(atPath: out.path) ? try? FileManager.default.contentsOfDirectory(atPath: out.path) : []
guard out.pathExtension == "iconset", old?.allSatisfy({ $0.hasPrefix("icon_") || $0 == ".DS_Store" }) == true else { print("\(out.path) must be an .iconset folder with only icons in it, or a new one"); exit(2) }

let head = """
#include <metal_stdlib>
using namespace metal;
constant float PI = 3.14159265358979;
struct U { float2 res; float time; uint sample; uint samples; float p[16]; };
inline float rand(thread uint& s) { s = s * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; w = (w >> 22u) ^ w; return float(w) * 2.3283064365386963e-10; }
inline float2 rand2(thread uint& s) { float x = rand(s); return float2(x, rand(s)); }
inline float3 aces(float3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }

"""
let tail = """

kernel void draw(texture2d<float, access::read_write> sum [[texture(0)]], constant U& u [[buffer(0)]], uint2 g [[thread_position_in_grid]]) {
    uint rng = (g.x * 1973u + g.y * 9277u + u.sample * 26699u) | 1u; rand(rng); rand(rng);
    float4 c = shade(float2(g) + rand2(rng), u, rng);
    if (any(isnan(c)) || any(isinf(c))) c = float4(0);
    sum.write((u.sample == 0 ? float4(0) : sum.read(g)) + c, g);
}
"""
struct Uniforms { var size: SIMD2<Float>; var time: Float = 0; var sample: UInt32; var samples: UInt32
    var p: (Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float) = (0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0) }

guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else { print("no graphics chip"); exit(1) }
let program = try device.makeComputePipelineState(function: device.makeLibrary(source: head + source + tail, options: nil).makeFunction(name: "draw")!)

func encoded(_ x: Float) -> Float { let c = min(max(x, 0), 1); return c <= 0.0031308 ? 12.92 * c : 1.055 * pow(c, 1 / 2.4) - 0.055 }

/// One picture. `bold` is how much stronger the drawing is than the large one, so that it still reads when it is small.
func picture(_ size: Int, passes: Int, bold: Float) -> NSBitmapImageRep {
    let shape = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba32Float, width: size, height: size, mipmapped: false)
    shape.usage = [.shaderRead, .shaderWrite]; shape.storageMode = .shared
    let sum = device.makeTexture(descriptor: shape)!
    for pass in 0..<passes { autoreleasepool {
        var u = Uniforms(size: SIMD2(Float(size), Float(size)), sample: UInt32(pass), samples: UInt32(passes)); u.p.0 = bold
        let commands = queue.makeCommandBuffer()!, encoder = commands.makeComputeCommandEncoder()!
        encoder.setComputePipelineState(program); encoder.setTexture(sum, index: 0); encoder.setBytes(&u, length: MemoryLayout<Uniforms>.stride, index: 0)
        encoder.dispatchThreads(MTLSize(width: size, height: size, depth: 1), threadsPerThreadgroup: MTLSize(width: 16, height: 16, depth: 1))
        encoder.endEncoding(); commands.commit(); commands.waitUntilCompleted()
        if let error = commands.error { print("the graphics chip stopped: \(error)"); exit(1) }
    } }
    var linear = [Float](repeating: 0, count: size * size * 4)
    sum.getBytes(&linear, bytesPerRow: size * 16, from: MTLRegionMake2D(0, 0, size, size), mipmapLevel: 0)
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                               colorSpaceName: .calibratedRGB, bitmapFormat: [.alphaNonpremultiplied], bytesPerRow: size * 4, bitsPerPixel: 32)!.retagging(with: .sRGB)!
    for i in linear.indices { rep.bitmapData![i] = i % 4 == 3 ? 255 : UInt8(encoded(linear[i] / Float(passes)) * 255 + 0.5) }
    return rep
}

/// The picture as a rounded tile. `margin` is the clear space on each side and `corner` the radius, both of 1024.
func tile(_ rep: NSBitmapImageRep, _ size: Int, margin: CGFloat, corner: CGFloat) -> NSBitmapImageRep {
    let tile = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!.retagging(with: .sRGB)!
    let unit = CGFloat(size) / 1024, box = NSRect(x: 0, y: 0, width: size, height: size).insetBy(dx: margin * unit, dy: margin * unit)
    NSGraphicsContext.saveGraphicsState(); NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: tile); NSGraphicsContext.current?.imageInterpolation = .high
    NSBezierPath(roundedRect: box, xRadius: corner * unit, yRadius: corner * unit).addClip()
    rep.draw(in: box); NSGraphicsContext.restoreGraphicsState()
    return tile
}
func appIcon(_ rep: NSBitmapImageRep) -> NSBitmapImageRep { tile(rep, rep.pixelsWide, margin: 100, corner: 185.4) }
func write(_ rep: NSBitmapImageRep, _ url: URL) throws { try rep.representation(using: .png, properties: [:])!.write(to: url) }

try? FileManager.default.removeItem(at: out)
try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
let beside = out.deletingLastPathComponent()
let small = picture(64, passes: 1536, bold: 1), medium = picture(128, passes: 768, bold: 0.65), large = picture(512, passes: 192, bold: 0.1)
let middle = picture(256, passes: 384, bold: 0.35), full = picture(1024, passes: 96, bold: 0)
for (name, rep) in [("32x32@2x", small), ("128x128", medium), ("128x128@2x", middle), ("256x256", middle), ("256x256@2x", large), ("512x512", large), ("512x512@2x", full)] {
    try write(appIcon(rep), out.appendingPathComponent("icon_\(name).png"))
}
try write(appIcon(full), beside.appendingPathComponent("AppIcon-1024.png"))
for (name, rep, size) in [("16", small, 16), ("32", small, 32), ("48", small, 64), ("128", medium, 128)] { try write(tile(rep, size, margin: 0, corner: 230), beside.appendingPathComponent("icon-\(name).png")) }
print("ok")
