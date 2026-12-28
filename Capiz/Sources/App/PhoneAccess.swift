import CryptoKit
import Foundation

/// A phone that was paired. There is no secret in it: `key` is the public half, the other one never leaves the phone.
struct PhoneDevice: Codable, Equatable {
    var id: String
    var name: String
    var key: String                 // P-256, uncompressed point, base64
    var login: String               // who it is for Tailscale
    var paired: Int64               // milliseconds
    var seen: Int64
}

/// Who may come in. Three steps, each needs the one before:
///   pair       the phone makes a pair of keys and sends the public one, with the code that stands in Capiz's window on this Mac. The code is good for ten
///              minutes, for one phone, and for five tries.
///   session    the phone signs a number that Capiz made up a moment ago. For that it gets a pass that is good for some hours.
///   request    each one carries the pass. It is in the memory of the page and of Capiz, in no file and in no cookie.
/// Main thread only, except nothing.
final class PhoneAccess {
    enum Refusal: String, Error { case code_wrong, code_gone, unpaired, bad_request, too_many }
    enum Limit {
        static let codeSeconds = 600.0, codeTries = 5, letters = 8, phones = 5
        static let challengeSeconds = 60.0, passSeconds = 12 * 3600.0, passes = 40, unusedDays = 90
    }

    /// `way`: a yes from before 0.8.0, when the address was not kept with it. New fields have to be optional: a file that can't be read is an empty one.
    private struct Record: Codable {
        var v = 1, on = false, phones: [PhoneDevice] = []
        var way: Bool?, wayTo: String?, entries: [String]?, alarm: Bool?
    }
    private struct Code { var hash: Data; var text: String; var until: TimeInterval; var tries = 0 }
    private struct Pass { var phone: String; var login: String; var until: TimeInterval }

    private let file: URL
    private let clock: () -> TimeInterval           // never goes back
    private let wall: () -> Int64
    private var record: Record
    private var code: Code?
    private var passes: [Data: Pass] = [:]          // by the hash of the pass
    private let mark = SymmetricKey(size: .bits256) // new with each start: a number that an earlier Capiz made up is worth nothing
    private var used: [String: TimeInterval] = [:]  // numbers that were signed already
    /// The list, the switch or the code has changed.
    var onChange: () -> Void = {}
    /// A phone may not come in any more: whatever is open for it ends.
    var onRemoved: (String) -> Void = { _ in }

    /// Goes on while this Mac sleeps, so ten minutes are ten minutes.
    static func now() -> TimeInterval { TimeInterval(clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) / 1e9 }

    init(folder: URL, clock: @escaping () -> TimeInterval = PhoneAccess.now,
         wall: @escaping () -> Int64 = { Int64(Date().timeIntervalSince1970 * 1000) }) {
        (file, self.clock, self.wall) = (folder.appendingPathComponent("access.json"), clock, wall)
        // One that can't be read lets nobody in, and is off.
        record = (try? Data(contentsOf: file)).flatMap { try? JSONDecoder().decode(Record.self, from: $0) } ?? Record()
        record.phones = Array(record.phones.filter { PhoneAccess.publicKey($0.key) != nil && !$0.login.isEmpty }.prefix(Limit.phones))
        forgetUnused()
    }

    // MARK: - What is kept

    var on: Bool { record.on }
    var phones: [PhoneDevice] { record.phones }

    /// The owner has said yes to the entry in Tailscale for this address, and for no other: with another account or in another network Capiz asks again.
    /// Capiz adds it when this is turned on, and takes it away when it is turned off or Capiz quits.
    func agreed(_ net: PhoneNet) -> Bool {
        if let to = record.wayTo { return to == net.name }
        return record.way == true && record.phones.contains { $0.login == net.login }
    }
    func agree(_ net: PhoneNet) {
        guard record.wayTo != net.name else { return }
        var next = record
        (next.way, next.wayTo) = (true, net.name)
        if !save(next) { record = next }
    }

    /// Where an entry to Capiz may still stand in Tailscale ("mac.tail1234.ts.net me@example.com"). Written down before one is added, and taken off only when it is gone for certain.
    var entries: [String] { record.entries ?? [] }
    func hasEntry(_ net: PhoneNet) -> Bool { entries.contains(where: net.isHere) }
    func mark(_ net: PhoneNet) -> Bool {
        guard !hasEntry(net) else { return true }
        var next = record
        next.entries = entries.suffix(4) + [net.entry]
        return save(next)
    }
    /// It is gone here. One of the same account and network with an older name of this Mac counts for nothing either: nobody finds that name any more.
    func unmark(_ net: PhoneNet) { forget { net.isHere($0) || net.isOldName($0) } }
    func forgetOldNames(_ net: PhoneNet) { forget(net.isOldName) }
    private func forget(_ which: (String) -> Bool) {
        let left = entries.filter { !which($0) }
        guard left.count < entries.count else { return }
        var next = record
        next.entries = left.isEmpty ? nil : left
        if !save(next) { record = next }
    }

    /// Something else has answered a phone in the place of Capiz. What it left there could use the key of the phone, so no phone may come in any more.
    var alarm: Bool { record.alarm == true }
    func raiseAlarm() {
        guard !record.phones.isEmpty else { return }
        for phone in record.phones { remove(phone.id) }
        var next = record
        next.alarm = true
        if !save(next) { record = next }
        onChange()
    }
    func endAlarm() {
        guard alarm else { return }
        var next = record
        next.alarm = nil
        if !save(next) { record = next }
        onChange()
    }

    /// False: it could not be stored, and then it stays off. Off works always.
    @discardableResult func turn(_ on: Bool) -> Bool {
        guard on != record.on else { return true }
        var next = record
        next.on = on
        if on { guard save(next) else { return false } } else { passes = [:]; code = nil; lessen(next) }
        onChange()
        return true
    }

    /// It is out from this moment on, also if the disk is full.
    func remove(_ id: String) {
        var next = record
        next.phones.removeAll { $0.id == id }
        lessen(next)
        passes = passes.filter { $0.value.phone != id }
        onRemoved(id)
        onChange()
    }

    /// For what takes something away. If the disk is full, the file goes: without it Capiz is off and knows no phone after the next start.
    private func lessen(_ next: Record) {
        guard !save(next) else { return }
        record = next
        try? FileManager.default.removeItem(at: file)
    }

    private func forgetUnused() {
        let oldest = wall() - Int64(Limit.unusedDays) * 86_400_000
        record.phones.removeAll { $0.seen < oldest }
    }

    private func save(_ next: Record) -> Bool {
        let folder = file.deletingLastPathComponent()
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            try encoder.encode(next).write(to: file, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
        } catch {
            Log.error("phone: the list of phones could not be stored")
            return false
        }
        record = next
        return true
    }

    // MARK: - The code

    /// Letters and digits that nobody mixes up.
    static let alphabet = Array("ABCDEFGHJKMNPQRSTUVWXYZ23456789")

    /// The code that counts now, for the window: "ABCD-EFGH". nil: there is none.
    var codeNow: (text: String, seconds: Double)? {
        guard let code, code.until > clock() else { return nil }
        return (String(code.text.prefix(4)) + "-" + code.text.suffix(4), code.until - clock())
    }

    /// The one before is worth nothing any more.
    func newCode() {
        let text = String((0..<Limit.letters).map { _ in PhoneAccess.alphabet.randomElement()! })       // SystemRandomNumberGenerator
        code = Code(hash: PhoneAccess.hash(text), text: text, until: clock() + Limit.codeSeconds)
        onChange()
    }

    func dropCode() {
        guard code != nil else { return }
        code = nil
        onChange()
    }

    /// `key`: the public key. `proof`: the code, signed with the other half, so that nobody can pair a key that is not his own.
    func pair(code typed: String, key: String, proof: String, name: String, login: String) throws -> PhoneDevice {
        guard record.on, var known = code, known.until > clock() else { throw Refusal.code_gone }
        let plain = String(typed.uppercased().filter { PhoneAccess.alphabet.contains($0) })
        known.tries += 1
        code = known
        guard typed.utf8.count <= 40, PhoneAccess.same(PhoneAccess.hash(plain), known.hash) else {
            if known.tries >= Limit.codeTries { code = nil; onChange(); throw Refusal.code_gone }
            throw Refusal.code_wrong
        }
        guard let publicKey = PhoneAccess.publicKey(key), PhoneAccess.isSigned("capiz-phone-pair|\(plain)", proof, by: publicKey), !login.isEmpty else { throw Refusal.bad_request }
        guard record.phones.count < Limit.phones else { throw Refusal.too_many }
        let title = ChatText.line(name, 40)
        let phone = PhoneDevice(id: PhoneAccess.random(12), name: title.isEmpty ? "Phone" : title, key: key, login: login, paired: wall(), seen: wall())
        var next = record
        next.phones.append(phone)
        guard save(next) else { throw Refusal.too_many }
        code = nil                                              // for one phone only
        onChange()
        return phone
    }

    // MARK: - The pass

    /// A number to sign: made up here, good for a minute. Nothing is kept about it, so nobody can fill anything by asking for many.
    func challenge() -> String {
        let text = "\(PhoneAccess.random(24)).\(Int(clock() + Limit.challengeSeconds))"
        return "\(text).\(PhoneAccess.text(Data(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: mark))))"
    }

    private func isMine(_ challenge: String) -> Bool {
        let parts = challenge.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard challenge.utf8.count <= 200, parts.count == 3, let until = Int(parts[1]), let seal = PhoneAccess.data(parts[2]) else { return false }
        return HMAC<SHA256>.isValidAuthenticationCode(seal, authenticating: Data("\(parts[0]).\(parts[1])".utf8), using: mark)
            && Double(until) > clock() && used[challenge] == nil
    }

    /// `host`: the address that the phone sees. It is signed too, so what was signed for another address is worth nothing here.
    func pass(phone id: String, challenge: String, proof: String, login: String, host: String) throws -> String {
        forgetUnused()
        guard record.on, isMine(challenge), let at = record.phones.firstIndex(where: { $0.id == id }), record.phones[at].login == login,
              let key = PhoneAccess.publicKey(record.phones[at].key),
              PhoneAccess.isSigned("capiz-phone-pass|\(host)|\(id)|\(challenge)", proof, by: key) else { throw Refusal.unpaired }
        let now = clock()
        used = used.filter { $0.value > now }
        used[challenge] = now + Limit.challengeSeconds + 1
        passes = passes.filter { $0.value.until > now }
        // More than a few pages at once are left over from before.
        while passes.count >= Limit.passes, let oldest = passes.min(by: { $0.value.until < $1.value.until }) { passes[oldest.key] = nil }
        let pass = PhoneAccess.random(32)
        passes[PhoneAccess.hash(pass)] = Pass(phone: id, login: login, until: now + Limit.passSeconds)
        var next = record
        next.phones[at].seen = wall()
        _ = save(next)
        onChange()
        return pass
    }

    /// The phone that this request comes from. nil: none that may come in.
    func phone(_ authorization: String?, login: String) -> PhoneDevice? {
        guard record.on, let authorization, authorization.hasPrefix("Bearer "), authorization.utf8.count < 100,
              let pass = passes[PhoneAccess.hash(String(authorization.dropFirst(7)))], pass.until > clock(), pass.login == login else { return nil }
        return record.phones.first { $0.id == pass.phone && $0.login == login }
    }

    // MARK: - Small things

    static func random(_ bytes: Int) -> String { text(SymmetricKey(size: .init(bitCount: bytes * 8)).withUnsafeBytes { Data($0) }) }
    private static func hash(_ text: String) -> Data { Data(SHA256.hash(data: Data(text.utf8))) }

    /// base64 for addresses, without "=".
    static func text(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    static func data(_ text: String) -> Data? {
        guard text.utf8.count <= 400, text.utf8.allSatisfy({ (97...122).contains($0) || (65...90).contains($0) || (48...57).contains($0) || $0 == 45 || $0 == 95 }) else { return nil }
        let plain = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        return Data(base64Encoded: plain + String(repeating: "=", count: (4 - plain.count % 4) % 4))
    }

    static func publicKey(_ text: String) -> P256.Signing.PublicKey? {
        guard let data = data(text), data.count == 65 else { return nil }
        return try? P256.Signing.PublicKey(x963Representation: data)            // checks that the point is on the curve
    }
    private static func isSigned(_ text: String, _ proof: String, by key: P256.Signing.PublicKey) -> Bool {
        guard let data = data(proof), let signature = try? P256.Signing.ECDSASignature(rawRepresentation: data) else { return false }
        return key.isValidSignature(signature, for: Data(text.utf8))
    }
    /// Takes the same time wherever the first difference is.
    private static func same(_ a: Data, _ b: Data) -> Bool { a.count == b.count && zip(a, b).reduce(UInt8(0)) { $0 | ($1.0 ^ $1.1) } == 0 }
}
