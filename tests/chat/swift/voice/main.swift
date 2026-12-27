import AppKit
import AVFoundation
import Foundation

// ChatVoice: when the microphone goes on and off, what is heard, what is read aloud. Nothing real: no microphone, no sound, no question of macOS.

setvbuf(stdout, nil, _IOLBF, 0)
let me = ChatVoiceState.Reading(chat: "c-1", message: "m-1")

Task { @MainActor in
    await testStart()
    await testRefusals()
    await testHeard()
    await testEnds()
    await testStopWhileStarting()
    await testReading()
    await testSettings()
    testChoice()
    await testSound()
    await testWatch()
    finish("voice")
}
RunLoop.main.run()

@MainActor func testStart() async {
    let room = Room()
    same(room.voice.state, ChatVoiceState(can: .no, language: "en-US"), "at first nothing is known")
    same(room.took(), [], "and nothing was touched")
    await room.ready()
    check(room.voice.state.can == .yes && room.voice.state.languages.count == 3 && room.voice.state.voices.count == 4, "after the first look")
    same(room.took(), [], "looking asks for nothing")
    same(await room.voice.listen("c-1"), nil, "it listens")
    same(room.took(), ["ask", "hear en-US", "microphone on"], "permission, recogniser, microphone")
    same(room.voice.state.listening, "c-1", "the state")
    same(await room.voice.listen("c-1"), nil, "again for the same chat")
    same(await room.voice.listen("c-2")?.code, .not_now, "another chat")
    same(room.voice.read(["x"], language: "en", as: me)?.code, .not_now, "reading while it listens")
    same(room.took(), [], "nothing was started twice")
    room.voice.stop()
    same(room.took(), ["microphone off"], "the microphone is off when stop returns")
    await until { room.voice.state.listening == nil }
    same(room.voice.state.listening, nil, "it ended")
    same(room.took(), ["finish"], "the recogniser was asked for the last words")
    room.voice.stop()
    room.voice.quiet()
    same(room.took(), [], "stopping twice does nothing")
}

@MainActor func testRefusals() async {
    var room = Room()
    await room.ready()
    room.access.says = false
    same(await room.voice.listen("c-1")?.code, .voice_denied, "the owner says no")
    same(room.took(), ["ask"], "then neither recogniser nor microphone")
    same(room.voice.state.can, .denied, "and the page knows")

    room = Room(); await room.ready()
    room.microphone.works = false
    same(await room.voice.listen("c-1")?.code, .voice_mic, "no microphone")
    check(room.took().last == "cancel" && room.voice.state.listening == nil, "the recogniser is let go")

    room = Room(); await room.ready()
    room.hearing.starts = false
    same(await room.voice.listen("c-1")?.code, .voice_no, "the recogniser does not start")
    check(!room.took().contains("microphone on"), "then no microphone")

    // No question of macOS for a language that can't work.
    room = Room(language: "de-AT"); await room.ready()
    check(room.voice.state.can == .load && room.voice.state.language == "de-DE", "a language that has to be loaded")
    same(await room.voice.listen("c-1")?.code, .voice_load, "it is not loaded by itself")
    same(room.took(), [], "nothing was asked and nothing was loaded")
    room.hearing.loads = .offline
    same(await room.voice.load("de-DE")?.code, .offline, "loading without the internet")
    room.hearing.loads = nil
    same(await room.voice.load("de-DE"), nil, "loading")
    same(room.voice.state.can, .yes, "now it can")
    same(room.took(), ["load de-DE", "load de-DE"], "loaded only when it was said")

    room = Room(language: "tlh"); await room.ready()
    check(room.voice.state.can == .no && room.voice.state.language == "tlh", "a language that nobody knows")
    same(await room.voice.listen("c-1")?.code, .voice_no, "it is refused")
    same(room.took(), [], "without a question")
}

@MainActor func testHeard() async {
    let room = Room()
    await room.ready()
    _ = await room.voice.listen("c-1")
    for (words, isFinal) in [("what", false), (" what about ", false), ("what about", false), ("What about the deposit?", true), ("", false), ("and", false), ("", true), ("", true)] { room.hearing.heard(words, isFinal) }
    same(room.heard, ["c-1|what|false", "c-1|what about|false", "c-1|What about the deposit?|true", "c-1|and|false", "c-1||true"], "words, each once, without blanks around them")
    room.heard = []
    room.hearing.heard("the rent", false)
    room.voice.stop()
    await until { room.voice.state.listening == nil }
    same(room.heard, ["c-1|the rent|false", "c-1|the rent|true"], "words that never became final stay")
    let old = room.hearing.heard
    room.heard = []
    old("late", true)
    _ = await room.voice.listen("c-2")
    old("late", true)
    same(room.heard, [], "words of an earlier round are nobody's")

    // The last words come before the state says that it ended.
    room.hearing.lastWords = "please"
    var listening: [String?] = []
    room.voice.onHeard = { _, _, _ in listening.append(room.voice.state.listening) }
    room.voice.stop()
    await until { room.voice.state.listening == nil }
    same(listening, ["c-2"], "the last words come first")

    // The recogniser hangs.
    room.hearing.hangs = true
    _ = await room.voice.listen("c-1")
    _ = room.took()
    let start = ProcessInfo.processInfo.systemUptime
    room.voice.stop()
    same(await room.voice.listen("c-1")?.code, .not_now, "not while the last words are awaited")
    await until { room.voice.state.listening == nil }
    check((0.3...0.9).contains(ProcessInfo.processInfo.systemUptime - start), "it does not wait for ever")
    same(room.took(), ["microphone off", "finish", "cancel"], "then it is cancelled")
    room.hearing.lastWords = "too late"
    listening = []
    same(await room.voice.listen("c-3"), nil, "and the next round can start")
    await seconds(1.5)
    check(listening.isEmpty && room.voice.state.listening == "c-3", "the end of the old round does not end the new one")
}

/// Threat 12: each end of section 9 V. The center's ends (chat hidden or closed, window closed, quit) are all `stop`.
@MainActor func testEnds() async {
    let ends: [(String, (Room) -> Void)] = [("stop", { $0.voice.stop() }), ("a locked screen or sleep", { $0.away() }), ("the microphone is gone", { $0.microphone.gone() }),
                                            ("the recogniser gave up", { $0.hearing.failed() })]
    for (what, end) in ends {
        let room = Room()
        await room.ready()
        _ = await room.voice.listen("c-1")
        check(room.microphone.isOn, "\(what): on")
        end(room)
        check(!room.microphone.isOn, "\(what): off at once")
        await until { room.voice.state.listening == nil }
        same(room.voice.state.listening, nil, what)
    }
    let room = Room(seconds: 0.3)
    await room.ready()
    _ = await room.voice.listen("c-1")
    await seconds(0.15)
    room.voice.stop()
    await until { room.voice.state.listening == nil }
    _ = await room.voice.listen("c-1")
    await seconds(0.2)
    check(room.microphone.isOn, "the time of the first round does not end the second one")
    await until { !room.microphone.isOn }
    check(!room.microphone.isOn, "after its time it ends by itself")
    same(ChatVoice.Parts(access: room.access, microphone: room.microphone, hearing: room.hearing, speaking: room.speaking, watch: { _ in }, language: { "en" }).seconds, 300, "in the app after five minutes")

    // The object goes away in the middle.
    let microphone = FakeMicrophone()
    var voice: ChatVoice? = ChatVoice(.init(access: FakeAccess(), microphone: microphone, hearing: FakeHearing(), speaking: FakeSpeaking(), watch: { _ in }, language: { "en-US" }))
    _ = await voice?.listen("c-1")
    check(microphone.isOn, "on before the end")
    voice = nil
    check(!microphone.isOn, "off with its owner")
}

@MainActor func testStopWhileStarting() async {
    // The chat is closed, or the screen locked, while macOS still asks or the recogniser still gets ready.
    for (what, end) in [("stop", { (room: Room) in room.voice.stop() }), ("away", { $0.away() })] {
        for atQuestion in [true, false] {
            let room = Room()
            await room.ready()
            let wait: () async -> Void = { @MainActor in end(room); await seconds(0.05) }
            if atQuestion { room.access.before = wait } else { room.hearing.beforeStart = wait }
            same(await room.voice.listen("c-1")?.code, .not_now, "\(what) while it starts")
            check(!room.log.contains("microphone on") && room.voice.state.listening == nil, "\(what): the microphone never went on")
            (room.access.before, room.hearing.beforeStart) = ({}, {})
            same(await room.voice.listen("c-1"), nil, "\(what): the next click works")
        }
    }
    let room = Room()
    await room.ready()
    room.access.before = { @MainActor in
        same(await room.voice.listen("c-2")?.code, .not_now, "two at once")
        same(room.voice.read(["x"], language: "en", as: me)?.code, .not_now, "reading while it starts")
    }
    same(await room.voice.listen("c-1"), nil, "the first one goes on")
}

@MainActor func testReading() async {
    let room = Room()
    await room.ready()
    room.states = []
    same(room.voice.read(["One.", "Two."], language: "en", as: me), nil, "it reads")
    same(room.took(), ["silent", "say One./Two. ava en 0.5"], "with a good voice of the Mac's country")
    same(room.voice.state.reading, me, "the state")
    let old = room.speaking.done, other = ChatVoiceState.Reading(chat: "c-2", message: "m-2")
    _ = room.voice.read(["Drei."], language: "de", as: other)
    same(room.took(), ["silent", "say Drei. anna de 0.5"], "something else is read")
    old()
    same(room.voice.state.reading, other, "the end of the first one does not end the second one")
    room.speaking.done()
    same(room.voice.state.reading, nil, "after the last word")
    same(room.states.map(\.reading), [me, other, nil], "one event for each change")
    _ = room.voice.read(["x"], language: "en", as: me)
    _ = room.took()
    room.voice.quiet()
    check(room.took() == ["silent"] && room.voice.state.reading == nil, "quiet")
    _ = room.voice.read(["x"], language: "en", as: me)
    room.away()
    same(room.voice.state.reading, nil, "a locked screen or sleep")
    _ = room.voice.read(["x"], language: "en", as: me)
    _ = room.took()
    same(await room.voice.listen("c-1"), nil, "listening ends reading")
    same(room.took(), ["silent", "ask", "hear en-US", "microphone on"], "first silence, then the microphone")
}

@MainActor func testSettings() async {
    let room = Room()
    await room.ready()
    room.voice.use(language: "de-DE", voice: "daniel", rate: 0.7)
    check(room.voice.state.language == "de-DE" && room.voice.state.can == .load, "another language, at once")
    _ = room.voice.read(["x"], language: "en", as: me)
    same(room.took().last, "say x daniel en 0.7", "the owner's voice")
    _ = room.voice.read(["x"], language: "de", as: me)
    same(room.took().last, "say x anna de 0.7", "it is not used for a language that it does not speak")
    room.speaking.list.append(.init(id: "petra", name: "Petra", language: "de-DE", good: true))
    room.speaking.onVoices?()
    await until { room.voice.state.voices.count == 5 }
    _ = room.voice.read(["x"], language: "de", as: me)
    same(room.took().last, "say x petra de 0.7", "a voice that was just loaded")
    room.voice.use(language: "", voice: "", rate: 0.5)
    same(room.voice.state.language, "en-US", "back to the language of the Mac")
}

func testChoice() {
    let all = ["de-DE", "en-AU", "en-GB", "en-US", "pt-BR", "pt-PT", "zh-CN", "zh-TW", "yue-CN"].map { ChatVoiceState.Language(id: $0, state: $0 == "en-GB" ? .ready : .load) }
    for (wanted, found) in [("en-US", "en-US"), ("en", "en-GB"), ("en-DE", "en-GB"), ("de-AT", "de-DE"), ("pt", "pt-BR"), ("pt-AO", "pt-BR"), ("zh-Hans-US", "zh-CN"), ("zh-Hant-HK", "zh-TW"),
                            ("yue", "yue"), ("fr-FR", "fr-FR"), ("", "")] {
        same(ChatVoice.closest(to: wanted, in: all), found, "language for \"\(wanted)\"")
    }
    let voices = [("a", "en-GB", true), ("b", "en-US", false), ("c", "de-DE", false), ("d", "zh-CN", false), ("e", "zh-TW", true)].map { ChatVoiceState.Voice(id: $0.0, name: $0.0, language: $0.1, good: $0.2) }
    for (language, wanted, mac, found) in [("en", "", "en-US", "b"), ("en", "", "en-GB", "a"), ("en", "", "de-DE", "b"), ("en-AU", "", "en-US", "a"), ("en", "a", "en-US", "a"), ("en", "c", "en-US", "b"),
                                           ("zh", "", "en-US", "d"), ("zh-TW", "", "en-US", "e"), ("fr", "", "en-US", nil), ("en", "gone", "en-US", "b")] as [(String, String, String, String?)] {
        same(ChatVoice.voice(for: language, wanted: wanted, mac: mac, in: voices), found, "voice for \(language), \"\(wanted)\", \(mac)")
    }
}

@MainActor func testSound() async {
    check(!ChatSound.isUsable(rate: 0, channels: 1) && !ChatSound.isUsable(rate: 48_000, channels: 0) && ChatSound.isUsable(rate: 16_000, channels: 1), "a microphone that is none")
    same(ChatSound.level(wave(0)), 0, "silence")
    let quiet = ChatSound.level(wave(0.01)), loud = ChatSound.level(wave(0.5))
    check(quiet > 0 && loud > quiet && loud < 1 && ChatSound.level(wave(9)) == 1, "levels \(quiet) \(loud)")

    // The form of the recogniser: other rate, one channel, whole numbers. In the middle the microphone changes.
    let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: 16_000, channels: 1, interleaved: true)!
    let gate = ChatSoundGate()
    var got: [AVAudioPCMBuffer] = []
    gate.take(wave(0.5))
    gate.open(format) { got.append($0) }
    for _ in 0..<10 { gate.take(wave(0.5)) }
    let first = got.reduce(0) { $0 + Int($1.frameLength) }
    check((15_000...16_010).contains(first), "one second at 48,000 Hz became \(first) at 16,000 Hz")
    for _ in 0..<10 { gate.take(wave(0.5, rate: 44_100, channels: 2, frames: 4_410)) }
    let second = got.reduce(0) { $0 + Int($1.frameLength) } - first
    check((15_000...16_010).contains(second), "one second at 44,100 Hz in stereo became \(second)")
    check(got.allSatisfy { $0.format == format } && (0..<100).contains { abs(Int(got[1].int16ChannelData![0][$0])) > 8_000 }, "the form and the loudness are right")
    let count = got.count
    gate.close()
    gate.take(wave(0.5))
    same(got.count, count, "closed is closed")

    // At most ten levels a second, however fast the pieces come; nothing after the end.
    let room = Room()
    await room.ready()
    _ = await room.voice.listen("c-1")
    let take = room.microphone.take, start = ProcessInfo.processInfo.systemUptime
    for _ in 0..<50 { take(wave(0.5)); await seconds(0.01) }
    await seconds(0.05)
    // On a busy Mac the pauses take longer than asked.
    let most = Int((ProcessInfo.processInfo.systemUptime - start) * 10) + 2
    same(room.hearing.pieces, 50, "every piece goes to the recogniser")
    check((3...most).contains(room.levels.count) && room.levels.allSatisfy { $0.chat == "c-1" && (0...1).contains($0.level) }, "\(room.levels.count) levels, at most \(most) in this time")
    room.voice.stop()
    let levels = room.levels.count
    await seconds(0.12)
    take(wave(0.5))
    await seconds(0.05)
    same(room.levels.count, levels, "no level after the end")
}

/// The real watch, told of sleep and of another user only inside this program.
@MainActor func testWatch() async {
    var count = 0
    ChatVoice.watch { count += 1 }
    for name in [NSWorkspace.willSleepNotification, NSWorkspace.sessionDidResignActiveNotification] { NSWorkspace.shared.notificationCenter.post(name: name, object: nil) }
    same(count, 2, "sleep and another user are noticed before the call comes back")
}
