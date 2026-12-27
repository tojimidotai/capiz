import AVFoundation
import Foundation

/// Everything around `ChatVoice`, made up. `log` has what was done, in order.
@MainActor final class Room {
    var log: [String] = []
    let access = FakeAccess(), microphone = FakeMicrophone(), hearing = FakeHearing(), speaking = FakeSpeaking()
    var away: () -> Void = {}
    var states: [ChatVoiceState] = []
    var heard: [String] = []                    // "chat|text|final"
    var levels: [(chat: String, level: Double, at: Double)] = []
    let voice: ChatVoice

    init(language: String = "en-US", seconds: Double = 60, lastWords: Double = 0.4) {
        var leave: (() -> Void)?
        voice = ChatVoice(.init(access: access, microphone: microphone, hearing: hearing, speaking: speaking, watch: { leave = $0 }, language: { language }, seconds: seconds, lastWords: lastWords))
        away = leave!
        microphone.note = { [weak self] in self?.log.append($0) }
        hearing.note = microphone.note
        speaking.note = microphone.note
        access.note = microphone.note
        voice.onChange = { [weak self] in self?.states.append($0) }
        voice.onHeard = { [weak self] in self?.heard.append("\($0)|\($1)|\($2)") }
        voice.onLevel = { [weak self] in self?.levels.append(($0, $1, ProcessInfo.processInfo.systemUptime)) }
    }
    func took() -> [String] { defer { log = [] }; return log }
    func ready() async { voice.use(language: "", voice: "", rate: 0.5); await until { !self.voice.state.voices.isEmpty } }
}

final class FakeAccess: ChatVoiceAccess {
    var note: (String) -> Void = { _ in }
    var isDenied = false, says = true
    var before: () async -> Void = {}
    @MainActor func ask() async -> Bool { note("ask"); await before(); if !says { isDenied = true }; return says }
}

final class FakeMicrophone: ChatMicrophone {
    var note: (String) -> Void = { _ in }
    var works = true
    private(set) var isOn = false
    private(set) var take: (AVAudioPCMBuffer) -> Void = { _ in }, gone: () -> Void = {}
    func start(_ take: @escaping (AVAudioPCMBuffer) -> Void, gone: @escaping () -> Void) -> Bool {
        note(works ? "microphone on" : "microphone fails")
        (self.take, self.gone, isOn) = (take, gone, works)
        return works
    }
    func stop() { if isOn { note("microphone off"); isOn = false } }
}

final class FakeHearing: ChatHearing {
    var note: (String) -> Void = { _ in }
    var list: [ChatVoiceState.Language] = [.init(id: "de-DE", state: .load), .init(id: "en-GB", state: .ready), .init(id: "en-US", state: .ready)]
    var starts = true, hangs = false
    var loads: ChatErrorCode?
    var lastWords: String?
    var beforeStart: () async -> Void = {}
    private(set) var pieces = 0
    private(set) var heard: (String, Bool) -> Void = { _, _ in }, failed: () -> Void = {}
    func languages() async -> [ChatVoiceState.Language] { list }
    @MainActor func load(_ language: String) async -> ChatErrorCode? {
        note("load \(language)")
        if loads == nil, let at = list.firstIndex(where: { $0.id == language }) { list[at].state = .ready }
        return loads
    }
    @MainActor func start(_ language: String, heard: @escaping (String, Bool) -> Void, failed: @escaping () -> Void) async -> Bool {
        note("hear \(language)")
        await beforeStart()
        (self.heard, self.failed) = (heard, failed)
        return starts
    }
    func take(_ sound: AVAudioPCMBuffer) { pieces += 1 }
    @MainActor func finish() async {
        note("finish")
        let heard = self.heard              // the one of this round
        if hangs { await seconds(1.5) } else { await seconds(0.02) }
        if let lastWords { heard(lastWords, true) }
    }
    func cancel() { note("cancel") }
}

final class FakeSpeaking: ChatSpeaking {
    var note: (String) -> Void = { _ in }
    var onVoices: (() -> Void)?
    var list: [ChatVoiceState.Voice] = [.init(id: "anna", name: "Anna", language: "de-DE", good: false), .init(id: "daniel", name: "Daniel", language: "en-GB", good: true),
                                        .init(id: "samantha", name: "Samantha", language: "en-US", good: false), .init(id: "ava", name: "Ava", language: "en-US", good: true)]
    private(set) var done: () -> Void = {}
    func voices() -> [ChatVoiceState.Voice] { list }
    func say(_ parts: [String], voice: String?, language: String, rate: Double, done: @escaping () -> Void) {
        note("say \(parts.joined(separator: "/")) \(voice ?? "-") \(language) \(rate)")
        self.done = done
    }
    func stop() { note("silent") }
}

/// A piece of sound that nobody recorded.
func wave(_ loud: Float, rate: Double = 48_000, channels: UInt32 = 1, frames: UInt32 = 4_800) -> AVAudioPCMBuffer {
    let sound = AVAudioPCMBuffer(pcmFormat: AVAudioFormat(standardFormatWithSampleRate: rate, channels: channels)!, frameCapacity: frames)!
    sound.frameLength = frames
    for channel in 0..<Int(channels) { for at in 0..<Int(frames) { sound.floatChannelData![channel][at] = loud * sin(Float(at) * 0.05) } }
    return sound
}
