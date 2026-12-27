import Foundation

/// The startup opening's decisions, without a window or a graphics chip (tests/capiz/tests/swift/opening/main.swift):
/// whether it plays, light or dark, when the picture opens, when it is over, and how sharp it is drawn.
///
/// Two clocks: the picture's own (`time`, seconds since its first frame; it stands still while the window is covered)
/// decides what is drawn; a plain wall clock limits the whole thing (`firstFrameLimit`, `hardLimit`).
struct OpeningPlan {
    /// The picture opens no earlier than this, so it can be seen; and no later than `latestReveal`, ready or not.
    static let earliestReveal = 1.1
    static let latestReveal = 3.0
    /// The shader's promise: this long after the reveal starts every pixel is transparent.
    static let revealLength = 0.8
    /// A click or a key ends it early: the picture fades over this time.
    static let skipFade = 0.18
    /// After every click and key press the window goes on swallowing input this long, so the second half of a double click
    /// or a second Return can't press something in the app that nobody has looked at yet (OpeningInput).
    static let settle = 0.45
    /// But not longer than this after the first press: someone who simply starts typing must not lose more than that.
    static let settleLimit = 1.0
    /// No picture within this time after the window appeared: the app simply shows.
    static let firstFrameLimit = 1.5
    /// Whatever happens, nothing covers the window after this.
    static let hardLimit = 5.0

    /// Why it ended (log line and dev harness).
    enum Ending: String { case opened, click, key, failed, late, limit, closed }

    // MARK: - Whether it plays

    /// nil: play it. Otherwise the reason not to, for the log.
    static func reasonToSkip(windowShown: Bool, reduceMotion: Bool, voiceOver: Bool, switchControl: Bool) -> String? {
        if !windowShown { return "the window is not shown" }
        if reduceMotion { return "Reduce Motion is on" }
        if voiceOver { return "VoiceOver is on" }
        if switchControl { return "Switch Control is on" }
        return nil
    }

    // MARK: - Light or dark

    /// What the page will look like, from the same stored settings it reads (`hermesBrowserSettings`): `colorMode` is
    /// dark, light or system, and dark when missing or unknown (normalizeColorMode). A custom theme without dark colours
    /// stays light in dark mode (customThemeEffectiveMode).
    static func isLight(settings: Any?, customThemes: Any?, systemIsDark: Bool) -> Bool {
        let settings = settings as? [String: Any] ?? [:]
        let mode = (settings["colorMode"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if mode == "light" || (mode == "system" && !systemIsDark) { return true }
        guard let theme = settings["appearanceTheme"] as? String, theme.hasPrefix("custom:"),
              let themes = (customThemes as? [String: Any])?["themes"] as? [[String: Any]],
              let document = themes.first(where: { $0["id"] as? String == theme })?["document"] as? [String: Any] else { return false }
        return !(document["darkColors"] is [String: Any])
    }

    // MARK: - Input

    /// Whether a key press ends the opening. Command shortcuts belong to the menus; a key still held from before (the
    /// Return that opened the app) repeats and is only swallowed.
    static func keyEnds(command: Bool, isRepeat: Bool) -> Bool { !command && !isRepeat }

    // MARK: - The picture's clock

    private(set) var isReady = false
    private(set) var revealAt: Double?

    /// The page says what is behind the picture may be seen. Saying it again changes nothing.
    mutating func pageIsReady() { isReady = true }

    struct Step: Equatable {
        /// The shader's p0. While the moment is unknown it is the latest possible one.
        let revealAt: Double
        let isOpening: Bool
        let isOver: Bool
    }

    /// The frame at `time`. The reveal never starts in the past: a page that is ready late, or a frame that comes late,
    /// starts it at this very frame.
    mutating func step(to time: Double) -> Step {
        if revealAt == nil, isReady || time >= Self.latestReveal { revealAt = max(Self.earliestReveal, time) }
        guard let revealAt else { return Step(revealAt: Self.latestReveal, isOpening: false, isOver: false) }
        return Step(revealAt: revealAt, isOpening: time >= revealAt, isOver: time >= revealAt + Self.revealLength)
    }
}

/// The user's input on the opening that is still under way. The overlay stays in the window, unseen, until it is over: a
/// held Return would go on repeating in the page, and a second press would land there.
struct OpeningInput {
    private var heldKeys: Set<UInt16> = []
    private var mouseIsDown = false
    private var settledAt = 0.0
    private var firstPress: Double?

    /// Command shortcuts belong to the menus and don't count.
    mutating func keyDown(_ key: UInt16, command: Bool, isRepeat: Bool, at now: Double) {
        if command { return }
        heldKeys.insert(key)
        if !isRepeat { press(at: now) }
    }
    mutating func keyUp(_ key: UInt16) { heldKeys.remove(key) }
    /// The releases of keys won't come: macOS doesn't report them while Command is down, and after another window got the
    /// keyboard they go there.
    mutating func forgetKeys() { heldKeys = [] }
    mutating func mouseDown(at now: Double) { mouseIsDown = true; press(at: now) }
    mutating func mouseUp() { mouseIsDown = false }
    private mutating func press(at now: Double) {
        let first = firstPress ?? now
        firstPress = first
        settledAt = min(now + OpeningPlan.settle, first + OpeningPlan.settleLimit)
    }

    /// `buttonDown`: some mouse button of the Mac is down. Only one pressed here counts, not a drag from another app.
    func isOver(at now: Double, buttonDown: Bool) -> Bool { heldKeys.isEmpty && !(mouseIsDown && buttonDown) && now >= settledAt }
}

/// How many pixels are drawn per screen pixel (per side). Full size, unless the graphics chip is too slow: two frames in
/// a row over the budget lower it one step, down to half. It never goes back up, so the picture can't flicker.
struct OpeningScale {
    static let budget = 0.006
    static let steps = [1, 0.85, 0.7, 0.5]
    private var step = 0
    private var slowFrames = 0
    var value: Double { Self.steps[step] }

    /// The graphics time of a finished frame, drawn at `scale` (frames under way when the scale changed don't count).
    mutating func note(graphicsTime: Double, scale: Double) {
        guard scale == value else { return }
        slowFrames = graphicsTime > Self.budget ? slowFrames + 1 : 0
        if slowFrames >= 2, step < Self.steps.count - 1 { step += 1; slowFrames = 0 }
    }
}
