import AppKit
import AVFoundation
import Foundation
import Speech

/// Speaking instead of typing, and reading aloud, for Chat. Both happen on this Mac: no sound and no word leaves it. A language that the Mac can't
/// understand by itself is not offered. What was heard goes to `onHeard` and from there into the text field; nothing here can send it.
///
/// The microphone is on only between a click and the first of these: another click, five minutes, a locked screen, sleep, another user, a microphone
/// that is gone, a recogniser that gave up, or the center's `stop`. Main thread only.
final class ChatVoice: ChatVoicing {
    /// What needs a microphone, a loudspeaker or a permission. Tests put in their own.
    struct Parts {
        var access: ChatVoiceAccess
        var microphone: ChatMicrophone
        var hearing: ChatHearing
        var speaking: ChatSpeaking
        var watch: (_ away: @escaping () -> Void) -> Void
        var language: () -> String              // the one of the Mac
        var seconds = ChatLimit.listenSeconds
        var lastWords = 3.0                     // so long the recogniser may take for the last words
        static var mac: Parts {
            var hearing: ChatHearing = ChatOldHearing()
            if #available(macOS 26, *), SpeechTranscriber.isAvailable { hearing = ChatNewHearing() }
            return Parts(access: ChatMacAccess(), microphone: ChatMacMicrophone(), hearing: hearing, speaking: ChatMacSpeaking(), watch: ChatVoice.watch,
                         language: { Locale.preferredLanguages.first ?? "en-US" })
        }
    }

    private(set) var state: ChatVoiceState { didSet { if state != oldValue { onChange?(state) } } }
    var onChange: ((ChatVoiceState) -> Void)?
    var onHeard: ((String, String, Bool) -> Void)?
    var onLevel: ((String, Double) -> Void)?

    private let parts: Parts
    private var wanted = (language: "", voice: "", rate: 0.5)
    private var isKnown = false                 // the languages and voices were looked up
    private var isStarting = false, isEnding = false
    private var listens = 0, reads = 0          // what comes from an earlier round is thrown away
    private var open = ""                       // heard, but not final yet

    init(_ parts: Parts = .mac) {
        self.parts = parts
        state = ChatVoiceState(can: .no, language: parts.language())
        parts.watch { [weak self] in self?.stop(); self?.quiet() }
        parts.speaking.onVoices = { [weak self] in Task { @MainActor in await self?.lookUpVoices() } }
    }

    deinit { parts.microphone.stop() }

    func use(language: String, voice: String, rate: Double) {
        let isNew = !isKnown || language != wanted.language
        wanted = (language, voice, rate)
        guard isNew else { return }
        isKnown = true
        settle(state.languages)
        Task { @MainActor in
            await lookUp()
            await lookUpVoices()
        }
    }

    @MainActor private func lookUpVoices() async {
        let speaking = parts.speaking
        state.voices = await Task.detached { speaking.voices() }.value
    }

    @MainActor private func lookUp() async { settle(await parts.hearing.languages()) }

    private func settle(_ languages: [ChatVoiceState.Language]) {
        var next = state
        next.languages = languages
        next.language = ChatVoice.closest(to: wanted.language.isEmpty ? parts.language() : wanted.language, in: languages)
        let found = languages.first { $0.id == next.language }
        next.can = found == nil ? .no : parts.access.isDenied ? .denied : found?.state == .ready ? .yes : .load
        state = next
    }

    // MARK: - Listening

    @MainActor func listen(_ chat: String) async -> ChatError? {
        guard !isStarting, !isEnding, state.listening == nil else { return state.listening == chat && !isEnding ? nil : ChatError(.not_now) }
        quiet()
        listens += 1
        let mine = listens
        isStarting = true
        defer { isStarting = false }
        await lookUp()
        // First whether it can work at all: a question of macOS for nothing would only confuse.
        switch state.languages.first(where: { $0.id == state.language })?.state {
        case nil: return ChatError(.voice_no)
        case .load?: return ChatError(.voice_load)
        case .ready?: break
        }
        let language = state.language
        let isAllowed = await parts.access.ask()
        settle(state.languages)
        guard isAllowed else { return ChatError(.voice_denied) }
        // `stop` came while macOS asked: the chat may be closed by now.
        guard mine == listens else { return ChatError(.not_now) }
        let started = await parts.hearing.start(language, heard: { [weak self] in if self?.listens == mine { self?.heard($0, $1) } },
                                                failed: { [weak self] in if self?.listens == mine { self?.stop() } })
        guard mine == listens else { parts.hearing.cancel(); return ChatError(.not_now) }
        guard started else { return ChatError(.voice_no) }
        guard parts.microphone.start(take(chat, mine), gone: { [weak self] in if self?.listens == mine { self?.stop() } }) else {
            parts.hearing.cancel()
            return ChatError(.voice_mic)
        }
        open = ""
        state.listening = chat
        DispatchQueue.main.asyncAfter(deadline: .now() + parts.seconds) { [weak self] in if self?.listens == mine { self?.stop() } }
        return nil
    }

    /// What happens with each piece of sound. Runs on the thread of the microphone.
    private func take(_ chat: String, _ mine: Int) -> (AVAudioPCMBuffer) -> Void {
        let hearing = parts.hearing
        var next = 0.0
        return { [weak self] sound in
            hearing.take(sound)
            let now = ProcessInfo.processInfo.systemUptime
            guard now >= next else { return }
            next = now + ChatLimit.levelSeconds
            let level = ChatSound.level(sound)
            DispatchQueue.main.async { if let self, self.listens == mine, !self.isEnding, self.state.listening == chat { self.onLevel?(chat, level) } }
        }
    }

    private func heard(_ text: String, _ isFinal: Bool) {
        guard let chat = state.listening else { return }
        let text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard text != open || isFinal && !open.isEmpty else { return }
        open = isFinal ? "" : text
        onHeard?(chat, text, isFinal)
    }

    /// The microphone is off when this returns. Then the recogniser gets a moment for the last words.
    func stop() {
        if isStarting { listens += 1 }
        guard state.listening != nil, !isEnding else { return }
        isEnding = true
        parts.microphone.stop()
        let mine = listens
        DispatchQueue.main.asyncAfter(deadline: .now() + parts.lastWords) { [weak self] in
            guard let self, self.isEnding, self.listens == mine else { return }
            self.parts.hearing.cancel()
            self.ended()
        }
        Task { @MainActor in
            await parts.hearing.finish()
            if isEnding, listens == mine { ended() }
        }
    }

    private func ended() {
        // Words that never became final were on the screen, so they stay.
        if !open.isEmpty { heard(open, true) }
        listens += 1
        isEnding = false
        state.listening = nil
    }

    @MainActor func load(_ language: String) async -> ChatError? {
        let miss = await parts.hearing.load(language)
        await lookUp()
        return miss.map { ChatError($0) }
    }

    // MARK: - Reading aloud

    func read(_ parts: [String], language: String, as reading: ChatVoiceState.Reading) -> ChatError? {
        guard state.listening == nil, !isStarting else { return ChatError(.not_now) }
        reads += 1
        let mine = reads, voice = ChatVoice.voice(for: language, wanted: wanted.voice, mac: self.parts.language(), in: state.voices)
        self.parts.speaking.stop()
        state.reading = reading
        self.parts.speaking.say(parts, voice: voice, language: language, rate: wanted.rate) { [weak self] in if self?.reads == mine { self?.state.reading = nil } }
        return nil
    }

    func quiet() {
        guard state.reading != nil else { return }
        reads += 1
        parts.speaking.stop()
        state.reading = nil
    }

    // MARK: - Choosing

    /// Language and script without the country: "en-US" and "en-GB" are the same, "zh-CN" and "zh-TW" are not.
    private static func kind(_ language: String) -> String {
        let full = Locale.Language(identifier: Locale.Language(identifier: language).maximalIdentifier)
        return "\(full.languageCode?.identifier ?? language)-\(full.script?.identifier ?? "")"
    }
    private static func country(_ language: String) -> String? { Locale.Language(identifier: Locale.Language(identifier: language).maximalIdentifier).region?.identifier }

    /// The language that is meant: this one, else the same one of another country, first what is here already. Nothing fits: as it was wanted.
    static func closest(to wanted: String, in languages: [ChatVoiceState.Language]) -> String {
        if languages.contains(where: { $0.id == wanted }) { return wanted }
        let base = kind(wanted), home = country(String(wanted.prefix { $0 != "-" }))
        let same = languages.filter { kind($0.id) == base }
        return (same.first { $0.state == .ready } ?? same.first { country($0.id) == home } ?? same.first)?.id ?? wanted
    }

    /// The owner's voice if it speaks this language, else a good one, if possible from his country. nil: macOS chooses.
    static func voice(for language: String, wanted: String, mac: String, in voices: [ChatVoiceState.Voice]) -> String? {
        let base = kind(language), same = voices.filter { kind($0.language) == base }
        if let own = same.first(where: { $0.id == wanted }) { return own.id }
        let home = country(language.contains("-") || kind(mac) != base ? language : mac)
        let near = same.filter { country($0.language) == home }
        return (near.first(where: \.good) ?? near.first ?? same.first(where: \.good) ?? same.first)?.id
    }

    /// Nobody sits in front of the Mac any more.
    static func watch(_ away: @escaping () -> Void) {
        let center = NSWorkspace.shared.notificationCenter
        for name in [NSWorkspace.willSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
            center.addObserver(forName: name, object: nil, queue: .main) { _ in away() }
        }
        DistributedNotificationCenter.default().addObserver(forName: Notification.Name("com.apple.screenIsLocked"), object: nil, queue: .main) { _ in away() }
    }
}

// MARK: - What it needs

protocol ChatVoiceAccess {
    /// The owner said no before. Asks nothing.
    var isDenied: Bool { get }
    /// Microphone and speech recognition; macOS asks only the first time.
    func ask() async -> Bool
}

protocol ChatMicrophone: AnyObject {
    /// `take` comes on a thread of its own, `gone` on the main thread. False: there is none, or it does not work.
    func start(_ take: @escaping (AVAudioPCMBuffer) -> Void, gone: @escaping () -> Void) -> Bool
    /// Off when this returns.
    func stop()
}

/// Makes text of sound, on this Mac only.
protocol ChatHearing: AnyObject {
    /// Only what this Mac can understand by itself, now or after loading.
    func languages() async -> [ChatVoiceState.Language]
    func load(_ language: String) async -> ChatErrorCode?
    /// `heard`: the text since the last final one. Both closures come on the main thread. False: it did not start.
    func start(_ language: String, heard: @escaping (String, Bool) -> Void, failed: @escaping () -> Void) async -> Bool
    /// On the thread of the microphone.
    func take(_ sound: AVAudioPCMBuffer)
    /// Comes back when the last words were given to `heard`.
    func finish() async
    func cancel()
}

protocol ChatSpeaking: AnyObject {
    /// The owner loaded or removed one in System Settings.
    var onVoices: (() -> Void)? { get set }
    /// Can take a moment. Any thread.
    func voices() -> [ChatVoiceState.Voice]
    /// `done`: on the main thread after the last word, not after `stop`.
    func say(_ parts: [String], voice: String?, language: String, rate: Double, done: @escaping () -> Void)
    func stop()
}

// MARK: - Sound

enum ChatSound {
    /// Without a real microphone macOS gives 0 Hz or no channel. `installTap` would end the app with that.
    static func isUsable(rate: Double, channels: UInt32) -> Bool { rate > 0 && channels > 0 }

    /// 0: silence (or below -50 dB), 1: as loud as it gets.
    static func level(_ sound: AVAudioPCMBuffer) -> Double {
        guard let wave = sound.floatChannelData?[0], sound.frameLength > 0 else { return 0 }
        let sum = (0..<Int(sound.frameLength)).reduce(0.0) { $0 + Double(wave[$1 * sound.stride]) * Double(wave[$1 * sound.stride]) }
        let power = sum / Double(sound.frameLength)
        return power > 0 ? min(1, max(0, 1 + 10 * log10(power) / 50)) : 0
    }
}

/// Hands sound on in the form that the recogniser wants. The microphone can change in the middle (headphones), so the form of each piece counts.
final class ChatSoundGate {
    private let lock = NSLock()
    private var format: AVAudioFormat?
    private var give: ((AVAudioPCMBuffer) -> Void)?
    private var converter: AVAudioConverter?

    func open(_ format: AVAudioFormat, _ give: @escaping (AVAudioPCMBuffer) -> Void) { lock.withLock { (self.format, self.give, converter) = (format, give, nil) } }
    /// After this nothing comes through any more.
    func close() { lock.withLock { (format, give, converter) = (nil, nil, nil) } }
    func take(_ sound: AVAudioPCMBuffer) { lock.withLock { if let format, let give, let sound = convert(sound, format) { give(sound) } } }

    private func convert(_ sound: AVAudioPCMBuffer, _ format: AVAudioFormat) -> AVAudioPCMBuffer? {
        if sound.format == format { return sound }
        if converter?.inputFormat != sound.format {
            converter = AVAudioConverter(from: sound.format, to: format)
            converter?.primeMethod = .none          // else the first piece begins with silence that nobody recorded
        }
        let size = AVAudioFrameCount((Double(sound.frameLength) * format.sampleRate / sound.format.sampleRate).rounded(.up)) + 1
        guard let converter, let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: size) else { return nil }
        var isGiven = false
        converter.convert(to: out, error: nil) { _, status in
            status.pointee = isGiven ? .noDataNow : .haveData
            defer { isGiven = true }
            return isGiven ? nil : sound
        }
        return out.frameLength > 0 ? out : nil
    }
}

// MARK: - macOS

struct ChatMacAccess: ChatVoiceAccess {
    var isDenied: Bool {
        [.denied, .restricted].contains(AVCaptureDevice.authorizationStatus(for: .audio)) || [.denied, .restricted].contains(SFSpeechRecognizer.authorizationStatus())
    }
    func ask() async -> Bool {
        guard await AVCaptureDevice.requestAccess(for: .audio) else { return false }
        return await withCheckedContinuation { done in SFSpeechRecognizer.requestAuthorization { done.resume(returning: $0 == .authorized) } }
    }
}

final class ChatMacMicrophone: ChatMicrophone {
    private var engine: AVAudioEngine?
    private var observer: NSObjectProtocol?
    private var changes = 0

    func start(_ take: @escaping (AVAudioPCMBuffer) -> Void, gone: @escaping () -> Void) -> Bool {
        stop()
        changes = 0
        return begin(take, gone)
    }

    func stop() {
        if let observer { NotificationCenter.default.removeObserver(observer) }
        engine?.inputNode.removeTap(onBus: 0)
        engine?.stop()
        (engine, observer) = (nil, nil)
    }

    private func begin(_ take: @escaping (AVAudioPCMBuffer) -> Void, _ gone: @escaping () -> Void) -> Bool {
        guard AVCaptureDevice.default(for: .audio) != nil else { return false }
        let engine = AVAudioEngine(), format = engine.inputNode.outputFormat(forBus: 0)
        guard ChatSound.isUsable(rate: format.sampleRate, channels: format.channelCount) else { return false }
        self.engine = engine
        engine.inputNode.installTap(onBus: 0, bufferSize: 4_096, format: format) { sound, _ in take(sound) }
        // Headphones that change to their microphone do this right after the start, and pulling them out does it too: once more with what is there now.
        observer = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
            guard let self, self.engine === engine else { return }
            self.stop()
            self.changes += 1
            if self.changes > 5 || !self.begin(take, gone) { gone() }
        }
        engine.prepare()
        do { try engine.start() } catch { stop(); return false }
        return true
    }
}

/// macOS 26 and later: works only on this Mac, there is no other way in it.
@available(macOS 26, *)
final class ChatNewHearing: ChatHearing {
    private let gate = ChatSoundGate()
    private var analyzer: SpeechAnalyzer?
    private var input: AsyncStream<AnalyzerInput>.Continuation?
    private var results: Task<Void, Never>?

    func languages() async -> [ChatVoiceState.Language] {
        let ready = Set(await SpeechTranscriber.installedLocales.map { $0.identifier(.bcp47) })
        let all = Set(await SpeechTranscriber.supportedLocales.map { $0.identifier(.bcp47) })
        return all.sorted().map { .init(id: $0, state: ready.contains($0) ? .ready : .load) }
    }

    /// The only place that contacts Apple, and only after the click that belongs to it.
    func load(_ language: String) async -> ChatErrorCode? {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)) else { return .voice_no }
        let modules = [ChatNewHearing.transcriber(locale)]
        await makeRoom(for: locale)
        do { try await AssetInventory.assetInstallationRequest(supporting: modules)?.downloadAndInstall() } catch { return .offline }
        return await AssetInventory.status(forModules: modules) == .installed ? nil : .voice_no
    }

    @MainActor func start(_ language: String, heard: @escaping (String, Bool) -> Void, failed: @escaping () -> Void) async -> Bool {
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: Locale(identifier: language)) else { return false }
        let transcriber = ChatNewHearing.transcriber(locale)
        guard await AssetInventory.status(forModules: [transcriber]) == .installed,
              let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [transcriber]) else { return false }
        await makeRoom(for: locale)
        _ = try? await AssetInventory.reserve(locale: locale)
        let analyzer = SpeechAnalyzer(modules: [transcriber]), (stream, input) = AsyncStream<AnalyzerInput>.makeStream()
        do { try await analyzer.start(inputSequence: stream) } catch { return false }
        (self.analyzer, self.input) = (analyzer, input)
        results = Task { @MainActor in
            do { for try await result in transcriber.results { heard(String(result.text.characters), result.isFinal) } } catch { failed() }
        }
        gate.open(format) { input.yield(AnalyzerInput(buffer: $0)) }
        return true
    }

    func take(_ sound: AVAudioPCMBuffer) { gate.take(sound) }

    @MainActor func finish() async {
        let mine = analyzer
        gate.close()
        input?.finish()
        try? await mine?.finalizeAndFinishThroughEndOfInput()
        await results?.value
        // It can take so long that it was cancelled and somebody speaks again.
        if analyzer === mine { (analyzer, input, results) = (nil, nil, nil) }
    }

    func cancel() {
        gate.close()
        input?.finish()
        results?.cancel()
        if let analyzer { Task { await analyzer.cancelAndFinishNow() } }
        (analyzer, input, results) = (nil, nil, nil)
    }

    private static func transcriber(_ locale: Locale) -> SpeechTranscriber {
        SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.volatileResults, .fastResults], attributeOptions: [])
    }

    /// macOS keeps only a few languages for each app. The one that is wanted now takes the place of another one.
    private func makeRoom(for locale: Locale) async {
        let kept = await AssetInventory.reservedLocales
        guard !kept.contains(where: { $0.identifier(.bcp47) == locale.identifier(.bcp47) }), kept.count >= AssetInventory.maximumReservedLocales, let first = kept.first else { return }
        await AssetInventory.release(reservedLocale: first)
    }
}

/// macOS 14 and 15. This recogniser can also ask Apple's servers, so it is used only for languages that it knows on this Mac, and every request says so.
final class ChatOldHearing: ChatHearing {
    private var task: SFSpeechRecognitionTask?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var ended: (() -> Void)?
    private let gate = ChatSoundGate()

    func languages() async -> [ChatVoiceState.Language] {
        SFSpeechRecognizer.supportedLocales().filter { SFSpeechRecognizer(locale: $0)?.supportsOnDeviceRecognition == true }
            .map { $0.identifier(.bcp47) }.sorted().map { .init(id: $0, state: .ready) }
    }

    /// These versions load languages only in System Settings.
    func load(_ language: String) async -> ChatErrorCode? { .voice_no }

    @MainActor func start(_ language: String, heard: @escaping (String, Bool) -> Void, failed: @escaping () -> Void) async -> Bool {
        guard let recogniser = SFSpeechRecognizer(locale: Locale(identifier: language)), recogniser.supportsOnDeviceRecognition, recogniser.isAvailable else { return false }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        request.shouldReportPartialResults = true
        request.taskHint = .dictation
        self.request = request
        gate.open(request.nativeAudioFormat) { request.append($0) }
        task = recogniser.recognitionTask(with: request) { [weak self] result, error in
            DispatchQueue.main.async {
                guard let self, self.request === request else { return }
                if let result { heard(result.bestTranscription.formattedString, result.isFinal) }
                guard error != nil || result?.isFinal == true else { return }
                // At the end it was asked to finish; else it gave up by itself.
                if let ended = self.ended { self.ended = nil; ended() } else { failed() }
            }
        }
        return true
    }

    func take(_ sound: AVAudioPCMBuffer) { gate.take(sound) }

    @MainActor func finish() async {
        gate.close()
        guard let request, let task, task.state != .completed, task.state != .canceling else { return cancel() }
        await withCheckedContinuation { done in
            ended = { done.resume() }
            request.endAudio()
        }
        if self.request === request { cancel() }
    }

    func cancel() {
        gate.close()
        task?.cancel()
        (task, request) = (nil, nil)
        if let ended { self.ended = nil; ended() }
    }
}

final class ChatMacSpeaking: NSObject, ChatSpeaking, AVSpeechSynthesizerDelegate {
    private var synthesizer: AVSpeechSynthesizer?
    private var last: AVSpeechUtterance?
    private var done: (() -> Void)?
    var onVoices: (() -> Void)?

    override init() {
        super.init()
        NotificationCenter.default.addObserver(forName: AVSpeechSynthesizer.availableVoicesDidChangeNotification, object: nil, queue: .main) { [weak self] _ in self?.onVoices?() }
    }

    /// Without the joke voices. Better ones are loaded by the owner in System Settings.
    func voices() -> [ChatVoiceState.Voice] {
        AVSpeechSynthesisVoice.speechVoices().filter { $0.voiceTraits.isEmpty }
            .map { .init(id: $0.identifier, name: $0.name, language: $0.language, good: $0.quality != .default) }
            .sorted { ($0.language, $0.good ? 0 : 1, $0.name) < ($1.language, $1.good ? 0 : 1, $1.name) }
    }

    func say(_ parts: [String], voice: String?, language: String, rate: Double, done: @escaping () -> Void) {
        stop()
        let chosen = voice.flatMap { AVSpeechSynthesisVoice(identifier: $0) } ?? AVSpeechSynthesisVoice(language: language)
        let list = parts.map { part -> AVSpeechUtterance in
            let one = AVSpeechUtterance(string: part)
            one.voice = chosen
            one.rate = min(AVSpeechUtteranceMaximumSpeechRate, max(AVSpeechUtteranceMinimumSpeechRate, Float(rate)))
            return one
        }
        guard let last = list.last else { return done() }
        // A new one each time: one that was just stopped can swallow what it gets next.
        let synthesizer = AVSpeechSynthesizer()
        synthesizer.delegate = self
        (self.synthesizer, self.last, self.done) = (synthesizer, last, done)
        list.forEach(synthesizer.speak)
    }

    func stop() {
        let old = synthesizer
        (synthesizer, last, done) = (nil, nil, nil)
        old?.stopSpeaking(at: .immediate)
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) { atEnd(utterance) }
    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) { atEnd(utterance) }

    private func atEnd(_ utterance: AVSpeechUtterance) {
        DispatchQueue.main.async {
            guard utterance === self.last else { return }
            let done = self.done
            (self.synthesizer, self.last, self.done) = (nil, nil, nil)
            done?()
        }
    }
}
