// The startup opening, compiled from the current sources: when it plays, opens and ends (OpeningPlan), how sharp it is
// drawn (OpeningScale), and that Resources/Opening.metal compiles and keeps its promises (OpeningPicture).
import Foundation

var failed = 0
func check(_ ok: Bool, _ name: String) { print("  \(ok ? "✓" : "✗") \(name)"); if !ok { failed += 1 } }

// MARK: Whether it plays
func skips(window: Bool = true, motion: Bool = false, voiceOver: Bool = false, switches: Bool = false) -> Bool {
    OpeningPlan.reasonToSkip(windowShown: window, reduceMotion: motion, voiceOver: voiceOver, switchControl: switches) != nil
}
check(!skips(), "it plays when the window is shown")
check(skips(motion: true), "never with Reduce Motion")
check(skips(voiceOver: true) && skips(switches: true), "never with VoiceOver or Switch Control")
check(skips(window: false), "never without a window")

// MARK: Light or dark
func light(_ mode: Any?, systemIsDark: Bool, theme: String? = nil, themes: Any? = nil) -> Bool {
    var settings: [String: Any] = [:]
    if let mode { settings["colorMode"] = mode }
    if let theme { settings["appearanceTheme"] = theme }
    return OpeningPlan.isLight(settings: settings, customThemes: themes, systemIsDark: systemIsDark)
}
check(light("light", systemIsDark: true) && !light("dark", systemIsDark: false), "light and dark win over the system")
check(light("system", systemIsDark: false) && !light("system", systemIsDark: true), "system follows the system")
check(light(" System ", systemIsDark: false) && light("LIGHT", systemIsDark: true), "spelled as the page reads it")
check(!light(nil, systemIsDark: false) && !light("blue", systemIsDark: false) && !light(3, systemIsDark: false), "missing or unknown means dark, as in the page")
check(!OpeningPlan.isLight(settings: nil, customThemes: nil, systemIsDark: false) && !OpeningPlan.isLight(settings: "x", customThemes: 1, systemIsDark: false),
      "a first run and damaged settings are dark")
let id = "custom:00000000-0000-4000-8000-000000000000"
let lightOnly: [String: Any] = ["themes": [["id": id, "document": ["name": "a", "colors": ["paper": "#ffffff"]]]]]
let both: [String: Any] = ["themes": [["id": id, "document": ["name": "a", "colors": ["paper": "#ffffff"], "darkColors": ["paper": "#000000"]]]]]
check(light("dark", systemIsDark: true, theme: id, themes: lightOnly), "a custom theme without dark colours stays light")
check(!light("dark", systemIsDark: true, theme: id, themes: both) && light("light", systemIsDark: true, theme: id, themes: both), "a custom theme with both follows the mode")
check(!light("dark", systemIsDark: true, theme: "custom:gone", themes: both) && !light("dark", systemIsDark: true, theme: "studio", themes: lightOnly), "a theme that isn't there changes nothing")

// MARK: Input
check(OpeningPlan.keyEnds(command: false, isRepeat: false), "a key press ends it")
check(!OpeningPlan.keyEnds(command: true, isRepeat: false) && !OpeningPlan.keyEnds(command: false, isRepeat: true), "a Command shortcut or a held key doesn't")

// When the input on it is over, and the page may have the next press.
/// An opening on which these keys were pressed and released at once.
func pressed(_ times: Double..., key: UInt16 = 36) -> OpeningInput {
    var input = OpeningInput()
    for time in times { input.keyDown(key, command: false, isRepeat: false, at: time); input.keyUp(key) }
    return input
}
func over(_ input: OpeningInput, _ time: Double, buttonDown: Bool = false) -> Bool { input.isOver(at: time, buttonDown: buttonDown) }
check(over(OpeningInput(), 0) && over(OpeningInput(), 0, buttonDown: true), "without input there is nothing to wait for, also while a file is dragged in another app")
check(!over(pressed(10), 10.3), "Return, and Return again 0.3 s later: the second one is still swallowed")
check(!over(pressed(10, 10.3), 10.7) && over(pressed(10, 10.3), 10.76), "the second press starts the wait again")
check(!over(pressed(10, 10.2, 10.4, 10.6, 10.8), 10.95) && over(pressed(10, 10.2, 10.4, 10.6, 10.8), 11.01), "typing goes to the page 1 s after the first key at the latest")
var input = OpeningInput()
input.keyDown(36, command: false, isRepeat: false, at: 20); input.keyDown(36, command: false, isRepeat: true, at: 21)
check(!over(input, 24), "a held key is waited for")
input.keyUp(49)
check(!over(input, 24), "another key's release doesn't end that")
input.keyUp(36)
check(over(input, 24), "its own does")
input = OpeningInput()
input.keyDown(36, command: false, isRepeat: false, at: 30); input.forgetKeys()
check(!over(input, 30.4) && over(input, 30.5), "a key whose release never comes (Command went down) blocks nothing")
input = OpeningInput()
input.keyDown(0, command: true, isRepeat: false, at: 40)
check(over(input, 40), "a Command shortcut doesn't count")
input.mouseDown(at: 50)
check(!over(input, 52, buttonDown: true), "a mouse button held on it is waited for")
input.mouseUp()
check(over(input, 52, buttonDown: true), "and no other one")
input = OpeningInput()
for time in [60, 60.3] { input.mouseDown(at: time); input.mouseUp() }
check(!over(input, 60.7) && over(input, 60.76), "a double click is over 0.45 s after its last press")

// MARK: When it opens and ends
/// Runs a plan at 120 frames a second; the page is ready at `ready`. Answers when it opened and when it was over.
func play(ready: Double?, rate: Double = 120) -> (opens: Double?, over: Double?, steady: Bool) {
    var plan = OpeningPlan(), opens: Double?, last = OpeningPlan.latestReveal, steady = true
    for frame in 0..<Int(6 * rate) {
        let time = Double(frame) / rate
        if let ready, time >= ready { plan.pageIsReady() }
        let step = plan.step(to: time)
        if opens != nil, step.revealAt != last { steady = false }
        last = step.revealAt
        if step.isOpening, opens == nil { opens = step.revealAt }
        if step.isOver { return (opens, time, steady) }
    }
    return (opens, nil, steady)
}
let frame = 1.0 / 120 + 0.0001
let early = play(ready: 0.3), late = play(ready: 1.9), never = play(ready: nil), slow = play(ready: 1.9, rate: 8)
check(early.opens == 1.1 && abs(early.over! - 1.9) < frame, "a page that is ready early: opens at 1.1 s, over 0.8 s later")
check(abs(late.opens! - 1.9) < frame && abs(late.over! - 2.7) < 2 * frame, "ready at 1.9 s: opens then")
check(abs(never.opens! - 3) < frame && abs(never.over! - 3.8) < 2 * frame, "never ready: opens at 3 s all the same")
check(early.steady && late.steady && never.steady, "the moment stands once it is chosen, however often the page says it")
check(slow.opens! >= 1.9 && slow.opens! <= 1.9 + 0.13, "slow frames: the opening never starts in the past")
var waiting = OpeningPlan()
check(waiting.step(to: 1) == OpeningPlan.Step(revealAt: 3, isOpening: false, isOver: false), "before that the shader gets the latest moment")
check(OpeningPlan.latestReveal + OpeningPlan.revealLength < OpeningPlan.hardLimit && OpeningPlan.hardLimit <= 5, "the plain timer (5 s) comes after every regular end")
check(OpeningPlan.skipFade == 0.18 && OpeningPlan.settle < OpeningPlan.settleLimit && OpeningPlan.settleLimit <= 1, "a skip is short")

// MARK: Sharpness
var scale = OpeningScale()
for _ in 0..<50 { scale.note(graphicsTime: 0.005, scale: scale.value) }
check(scale.value == 1, "fast frames stay sharp")
scale.note(graphicsTime: 0.02, scale: 1); scale.note(graphicsTime: 0.001, scale: 1); scale.note(graphicsTime: 0.02, scale: 1)
check(scale.value == 1, "a single slow frame changes nothing")
scale.note(graphicsTime: 0.02, scale: 1)
check(scale.value == 0.85, "two in a row lower it one step")
scale.note(graphicsTime: 0.02, scale: 1); scale.note(graphicsTime: 0.02, scale: 1)
check(scale.value == 0.85, "frames drawn before the change don't count")
for _ in 0..<50 { scale.note(graphicsTime: 0.02, scale: scale.value) }
check(scale.value == 0.5, "never below half")
for _ in 0..<50 { scale.note(graphicsTime: 0.001, scale: scale.value) }
check(scale.value == 0.5, "never back up")

// MARK: The picture
func uniforms(_ width: Int, _ height: Int, _ time: Double, p0: Double = 1.1, light: Bool = false, points: Double = 1) -> OpeningPicture.Uniforms {
    OpeningPicture.Uniforms(width: width, height: height, time: time, revealAt: p0, light: light, pixelsPerPoint: points)
}
check(MemoryLayout<OpeningPicture.Uniforms>.stride == 88 && MemoryLayout<OpeningPicture.Uniforms>.offset(of: \.p) == 20, "the values lie as the shader reads them")
do {
    let picture = try OpeningPicture(shader: OpeningSource.shader)
    check(true, "Opening.metal compiles")
    for (width, height, points) in [(1240, 820, 1.0), (2480, 1640, 2.0), (720, 520, 1.0), (620, 410, 0.5)] {
        for light in [false, true] {
            let name = "\(width) x \(height) \(light ? "light" : "dark")"
            var opaque = true, premultiplied = true
            for time in [0, 0.55, 1.05, 1.3, 1.7] {
                let bytes = picture.pixels(uniforms(width, height, time, light: light, points: points))!
                for i in stride(from: 0, to: bytes.count, by: 4) {
                    let a = bytes[i + 3]
                    if a != 255, time < 1.1 { opaque = false }
                    if bytes[i] > a || bytes[i + 1] > a || bytes[i + 2] > a { premultiplied = false }
                }
            }
            check(opaque, "\(name): nothing shows through before it opens")
            check(premultiplied, "\(name): colours are premultiplied")
            let after = [1.9, 1.95, 3].allSatisfy { picture.pixels(uniforms(width, height, $0, light: light, points: points))!.allSatisfy { $0 == 0 } }
            let lateAfter = picture.pixels(uniforms(width, height, 3.8, p0: 3, light: light, points: points))!.allSatisfy { $0 == 0 }
            check(after && lateAfter, "\(name): fully transparent 0.8 s after it opens")
        }
    }
    // The plain colour shown before the first frame: the commonest colour of that frame should be close to it.
    for light in [false, true] {
        let bytes = picture.pixels(uniforms(1240, 820, 0, light: light))!
        var bins: [Int: (count: Int, sum: [Int])] = [:]
        for i in stride(from: 0, to: bytes.count, by: 4) {
            let rgb = [Int(bytes[i + 2]), Int(bytes[i + 1]), Int(bytes[i])]
            var bin = bins[(rgb[0] / 16) << 8 | (rgb[1] / 16) << 4 | rgb[2] / 16] ?? (0, [0, 0, 0])
            bin.count += 1
            for c in 0..<3 { bin.sum[c] += rgb[c] }
            bins[(rgb[0] / 16) << 8 | (rgb[1] / 16) << 4 | rgb[2] / 16] = bin
        }
        let top = bins.values.max { $0.count < $1.count }!
        let common = top.sum.map { $0 / top.count }
        let ours = OpeningPicture.firstColour(light: light)
        let mine = [ours.red, ours.green, ours.blue].map { Int(($0 * 255).rounded()) }
        let distance = zip(common, mine).map { abs($0 - $1) }.max()!
        let hex = { (c: [Int]) in "#" + c.map { String(format: "%02x", $0) }.joined() }
        check(distance <= 40, "\(light ? "light" : "dark"): the colour before the first frame (\(hex(mine))) is close to its wood (\(hex(common)))")
    }
} catch { check(false, "Opening.metal compiles: \(error)") }

func constant(_ body: String) -> [UInt8]? {
    (try? OpeningPicture(shader: "float4 shade(float2 px, constant U& u, thread uint& rng) { \(body) }"))?.pixels(uniforms(8, 8, 0))
}
let half = constant("return float4(0.25, 0.25, 0.25, 0.5);")!     // linear 0.5 at half alpha: sRGB 0.735 * 0.5 = 94
check(half.enumerated().allSatisfy { $0.offset % 4 == 3 ? abs(Int($0.element) - 128) <= 1 : abs(Int($0.element) - 94) <= 2 }, "linear light becomes premultiplied sRGB")
check(constant("return float4(0.0/(u.time*0.0), 1.0, 1.0, 1.0);")!.allSatisfy { $0 == 0 }, "a pixel that is not a number is transparent")
check(constant("return float4(9.0, 9.0, 9.0, 1.0);")!.allSatisfy { $0 >= 254 }, "too bright is white")
check((try? OpeningPicture(shader: "float4 shade(")) == nil && (try? OpeningPicture(shader: "")) == nil, "a broken or missing shader is an error, not a crash")

print(failed == 0 ? "opening: all passed" : "opening: \(failed) FAILED")
exit(failed == 0 ? 0 : 1)
