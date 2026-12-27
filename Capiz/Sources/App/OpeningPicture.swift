import Metal
import simd

/// Draws the startup opening's picture: Resources/Opening.metal, compiled into the binary as text (`OpeningSource`,
/// made by build.sh) and turned into a graphics program at launch. No file is read for it.
///
/// The shader file defines `float4 shade(float2 px, constant U& u, thread uint& rng)` and nothing else is asked of it:
///   px    the pixel, origin top left;  returns LINEAR rgb, premultiplied by alpha
///   u     res = size in pixels, time = seconds since the first frame, sample = 0, samples = 1,
///         p[0] = second at which the reveal starts, p[1] = 1 in light mode, p[2] = pixels per point
///   given: PI, rand(rng) and rand2(rng) 0…1, aces(rgb)
/// `p[0] + 0.8` seconds in, every pixel is transparent.
final class OpeningPicture {
    struct Uniforms {
        var res: SIMD2<Float>
        var time: Float
        var sample: UInt32 = 0
        var samples: UInt32 = 1
        var p: (Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float, Float)

        init(width: Int, height: Int, time: Double, revealAt: Double, light: Bool, pixelsPerPoint: Double) {
            res = SIMD2(Float(width), Float(height))
            self.time = Float(time)
            p = (Float(revealAt), light ? 1 : 0, Float(pixelsPerPoint), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
        }
    }

    static let pixelFormat = MTLPixelFormat.bgra8Unorm

    /// The wood of the picture's first frame (sRGB): shown until that frame is on screen.
    static func firstColour(light: Bool) -> (red: Double, green: Double, blue: Double) {
        let bytes: [Double] = light ? [0xb8, 0xad, 0xd4] : [0x33, 0x26, 0x5a]
        return (bytes[0] / 255, bytes[1] / 255, bytes[2] / 255)
    }

    private static let head = """
    #include <metal_stdlib>
    using namespace metal;
    constant float PI = 3.14159265358979;
    struct U { float2 res; float time; uint sample; uint samples; float p[16]; };
    inline float rand(thread uint& s) { s = s * 747796405u + 2891336453u; uint w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u; w = (w >> 22u) ^ w; return float(w) * 2.3283064365386963e-10; }
    inline float2 rand2(thread uint& s) { float x = rand(s); return float2(x, rand(s)); }
    inline float3 aces(float3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
    #line 1

    """

    /// macOS lays the layer over the page in display (sRGB) values, premultiplied, while the shader answers in linear
    /// light: so the colour is taken out of its alpha, encoded and multiplied again. A grain of at most one step out of
    /// 255 hides the bands of an 8 bit picture. A pixel that is not a number counts as transparent (read from its bits:
    /// the compiler may assume that ordinary comparisons never see one).
    private static let tail = """

    struct OpeningCorner { float4 position [[position]]; };
    vertex OpeningCorner opening_vertex(uint i [[vertex_id]]) {
        OpeningCorner o; o.position = float4(float2((i << 1) & 2, i & 2) * 2.0 - 1.0, 0.0, 1.0); return o;
    }
    fragment float4 opening_fragment(OpeningCorner in [[stage_in]], constant U& u [[buffer(0)]]) {
        uint2 g = uint2(in.position.xy);
        uint rng = (g.x * 1973u + g.y * 9277u + u.sample * 26699u) | 1u; rand(rng); rand(rng);
        uint grain = rng ^ 0x9e3779b9u;
        float4 c = shade(float2(g) + 0.5, u, rng);
        if (any((as_type<uint4>(c) & 0x7f800000u) == 0x7f800000u)) return float4(0.0);
        float a = clamp(c.a, 0.0, 1.0);
        if (a <= 0.0) return float4(0.0);
        float3 l = clamp(c.rgb / a, 0.0, 1.0);
        float3 e = select(1.055 * pow(l, float3(1.0 / 2.4)) - 0.055, 12.92 * l, l <= 0.0031308);
        float n = (rand(grain) - rand(grain)) / 255.0;
        return float4(clamp(e * a + n, 0.0, a), a);
    }
    """

    enum Problem: Error, CustomStringConvertible {
        case noDevice, noProgram
        var description: String { self == .noDevice ? "no graphics device" : "the graphics program is incomplete" }
    }

    let device: MTLDevice
    let queue: MTLCommandQueue
    private let pipeline: MTLRenderPipelineState

    /// Takes 30 to 200 ms: not for the main thread.
    init(shader: String) throws {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue() else { throw Problem.noDevice }
        let library = try device.makeLibrary(source: Self.head + shader + Self.tail, options: nil)
        guard let vertex = library.makeFunction(name: "opening_vertex"), let fragment = library.makeFunction(name: "opening_fragment") else {
            throw Problem.noProgram
        }
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = vertex
        descriptor.fragmentFunction = fragment
        descriptor.colorAttachments[0].pixelFormat = Self.pixelFormat
        self.device = device
        self.queue = queue
        pipeline = try device.makeRenderPipelineState(descriptor: descriptor)
    }

    /// One frame into `texture`, ready to be presented or committed; nil when the graphics chip takes no more work.
    func draw(_ uniforms: Uniforms, into texture: MTLTexture) -> MTLCommandBuffer? {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0].texture = texture
        pass.colorAttachments[0].loadAction = .dontCare
        pass.colorAttachments[0].storeAction = .store
        guard let buffer = queue.makeCommandBuffer(), let encoder = buffer.makeRenderCommandEncoder(descriptor: pass) else { return nil }
        var uniforms = uniforms
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentBytes(&uniforms, length: MemoryLayout<Uniforms>.stride, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        return buffer
    }

    /// The same frame as bytes (BGRA, premultiplied, sRGB), for the dev harness and the tests.
    func pixels(_ uniforms: Uniforms) -> [UInt8]? {
        let width = Int(uniforms.res.x), height = Int(uniforms.res.y)
        let description = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: Self.pixelFormat, width: width, height: height, mipmapped: false)
        description.usage = .renderTarget
        description.storageMode = .shared
        guard let texture = device.makeTexture(descriptor: description), let buffer = draw(uniforms, into: texture) else { return nil }
        buffer.commit()
        buffer.waitUntilCompleted()
        guard buffer.status == .completed else { return nil }
        var bytes = [UInt8](repeating: 0, count: width * height * 4)
        texture.getBytes(&bytes, bytesPerRow: width * 4, from: MTLRegionMake2D(0, 0, width, height), mipmapLevel: 0)
        return bytes
    }
}
