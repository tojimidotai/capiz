// Capiz (security round 4, sec-fix4, rck3-3): generates Capiz/Web/lib/unicode-lookalikes.mjs, the table of
// characters that look like shell punctuation or like Latin letters and digits but are different characters.
//
// Source data: this Mac's ICU (libicucore, the same Unicode data WebKit and Foundation use):
//   - UTS #39 confusables (uspoof_getSkeleton: a character whose skeleton equals the skeleton of a shell character,
//     e.g. U+02BC MODIFIER LETTER APOSTROPHE -> "'", U+037E GREEK QUESTION MARK -> ";"),
//   - compatibility forms (NFKC: U+FF07 FULLWIDTH APOSTROPHE -> "'", U+FE5F SMALL NUMBER SIGN -> "#"),
//   - a short curated list of characters that are drawn the same in the approval card's font but are in neither
//     (U+266F MUSIC SHARP SIGN for "#", U+01C0 LATIN LETTER DENTAL CLICK for "|", ...; listed below with reasons).
// Shell lookalikes found through confusables only count when the character belongs to the Latin, Common or Inherited
// script (Script_Extensions), so ordinary Japanese, Chinese, Greek or Cyrillic text is not marked as punctuation
// (letters of those scripts are handled by the letter table and the card's mixed-script rule instead).
//
// Usage (swiftc, no SwiftPM):
//   swiftc -O tools/unicode-lookalikes.swift -o .cache/tmp/unicode-lookalikes
//   .cache/tmp/unicode-lookalikes --write Capiz/Web/lib/unicode-lookalikes.mjs   (regenerate)
//   .cache/tmp/unicode-lookalikes --check Capiz/Web/lib/unicode-lookalikes.mjs   (build.sh: fail if stale)
//   .cache/tmp/unicode-lookalikes --stats                                               (counts only)
import Foundation

// MARK: - ICU through dlopen (libicucore ships with macOS; its headers are not in the SDK)

typealias SpoofOpen = @convention(c) (UnsafeMutablePointer<Int32>) -> OpaquePointer?
typealias SpoofSkeleton = @convention(c) (OpaquePointer?, UInt32, UnsafePointer<UInt16>, Int32, UnsafeMutablePointer<UInt16>, Int32,
                                          UnsafeMutablePointer<Int32>) -> Int32
typealias ScriptExtensions = @convention(c) (Int32, UnsafeMutablePointer<Int32>, Int32, UnsafeMutablePointer<Int32>) -> Int32
typealias VersionGetter = @convention(c) (UnsafeMutablePointer<UInt8>) -> Void

func fail(_ message: String) -> Never { FileHandle.standardError.write(("✗ unicode-lookalikes: " + message + "\n").data(using: .utf8)!); exit(1) }

guard let icu = dlopen("/usr/lib/libicucore.A.dylib", RTLD_NOW) else { fail("libicucore not found") }
func symbol<T>(_ name: String, _ type: T.Type) -> T {
    guard let pointer = dlsym(icu, name) else { fail("ICU symbol \(name) missing") }
    return unsafeBitCast(pointer, to: type)
}
let spoofOpen = symbol("uspoof_open", SpoofOpen.self)
let spoofSkeleton = symbol("uspoof_getSkeleton", SpoofSkeleton.self)
let scriptExtensions = symbol("uscript_getScriptExtensions", ScriptExtensions.self)
let unicodeVersion = symbol("u_getUnicodeVersion", VersionGetter.self)
let icuVersion = symbol("u_getVersion", VersionGetter.self)

var status: Int32 = 0
guard let checker = spoofOpen(&status), status <= 0 else { fail("uspoof_open failed (\(status))") }

func skeleton(_ text: String) -> String {
    let units = Array(text.utf16)
    var out = [UInt16](repeating: 0, count: 64)
    var error: Int32 = 0
    let count = spoofSkeleton(checker, 0, units, Int32(units.count), &out, 64, &error)
    guard error <= 0, count >= 0 else { return text }
    return String(utf16CodeUnits: out, count: Int(min(count, 64)))
}

/// Script_Extensions as ICU script codes (0 Common, 1 Inherited, 25 Latin).
func scripts(_ value: UInt32) -> Set<Int32> {
    var codes = [Int32](repeating: 0, count: 32)
    var error: Int32 = 0
    let count = scriptExtensions(Int32(value), &codes, 32, &error)
    guard error <= 0, count > 0 else { return [] }
    return Set(codes.prefix(Int(count)))
}

func version(_ getter: VersionGetter) -> String {
    var parts = [UInt8](repeating: 0, count: 4)
    getter(&parts)
    return "\(parts[0]).\(parts[1])"
}

// MARK: - The rule

/// The shell characters whose lookalikes matter: quoting (' " `), comments (#), command separators and pipes (; | &),
/// expansion ($), escaping and paths (\ /), grouping and assignment (( ) =), options (-), redirection (< >).
let shellCharacters: [Character] = ["'", "\"", "`", "#", ";", "|", "&", "$", "\\", "/", "(", ")", "=", "-", "<", ">"]

/// Drawn like the shell character in the card's monospace font, but neither a confusable nor a compatibility form.
let curated: [(UInt32, Character, String)] = [
    (0x266F, "#", "MUSIC SHARP SIGN"),
    (0x22D5, "#", "EQUAL AND PARALLEL TO"),
    (0x2317, "#", "VIEWDATA SQUARE"),
    (0x01C0, "|", "LATIN LETTER DENTAL CLICK (a letter: confusables maps it to l, like |)"),
    (0x05C0, "|", "HEBREW PUNCTUATION PASEQ (Hebrew script)"),
    (0x2758, "|", "LIGHT VERTICAL BAR"),
    (0x23D0, "|", "VERTICAL LINE EXTENSION"),
]

/// Confusables has two prototypes for a vertical line: "l" (for |, I, 1) and U+2502 BOX DRAWINGS LIGHT VERTICAL (for
/// U+FF5C and other bars). Both count as "|".
let extraSkeletonTargets: [(String, Character)] = [("\u{2502}", "|")]

/// The suspicious rule of text-safety.mjs (those are marked as hidden already; left out of this table).
func isSuspicious(_ scalar: Unicode.Scalar) -> Bool {
    let p = scalar.properties
    if p.isDefaultIgnorableCodePoint || p.isBidiControl { return true }
    switch p.generalCategory {
    case .control, .format, .privateUse, .unassigned, .surrogate, .lineSeparator, .paragraphSeparator, .spaceSeparator: return true
    default: return false
    }
}

func isLetterOrNumber(_ scalar: Unicode.Scalar) -> Bool {
    switch scalar.properties.generalCategory {
    case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter,
         .decimalNumber, .letterNumber, .otherNumber: return true
    default: return false
    }
}

func isAsciiAlnum(_ text: String) -> Bool {
    !text.isEmpty && text.unicodeScalars.allSatisfy { ($0.value >= 0x30 && $0.value <= 0x39) || ($0.value >= 0x41 && $0.value <= 0x5A) || ($0.value >= 0x61 && $0.value <= 0x7A) }
}

var shellSkeleton: [String: Character] = [:]
for character in shellCharacters where shellSkeleton[skeleton(String(character))] == nil {
    shellSkeleton[skeleton(String(character))] = character
}
for (prototype, character) in extraSkeletonTargets where shellSkeleton[skeleton(prototype)] == nil {
    shellSkeleton[skeleton(prototype)] = character
}
let latinish: Set<Int32> = [0, 1, 25]

var shell: [UInt32: Character] = [:]
var letters: Set<UInt32> = []
var viaConfusables = 0, viaCompatibility = 0
for value in UInt32(0x80)...0x10FFFF {
    guard let scalar = Unicode.Scalar(value), !isSuspicious(scalar) else { continue }
    let text = String(Character(scalar))
    let skel = skeleton(text)
    let nfkc = text.precomposedStringWithCompatibilityMapping
    if let target = shellCharacters.first(where: { String($0) == nfkc }) {
        shell[value] = target; viaCompatibility += 1; continue
    }
    if let target = shellSkeleton[skel], skel != text || extraSkeletonTargets.contains(where: { $0.0 == text }), !scripts(value).isDisjoint(with: latinish) {
        // '|' has the skeleton "l": letters and digits with that skeleton are letter lookalikes, not pipes.
        if !(isAsciiAlnum(skel) && isLetterOrNumber(scalar)) { shell[value] = target; viaConfusables += 1; continue }
    }
    if isLetterOrNumber(scalar), isAsciiAlnum(skel) || isAsciiAlnum(nfkc) { letters.insert(value) }
}
for (value, target, _) in curated { shell[value] = target; letters.remove(value) }

// MARK: - Output

func ranges<T: Equatable>(_ values: [(UInt32, T)]) -> [(UInt32, UInt32, T)] {
    var out: [(UInt32, UInt32, T)] = []
    for (value, tag) in values.sorted(by: { $0.0 < $1.0 }) {
        if let last = out.last, last.1 + 1 == value, last.2 == tag { out[out.count - 1].1 = value } else { out.append((value, value, tag)) }
    }
    return out
}
func hex(_ value: UInt32) -> String { "0x" + String(value, radix: 16, uppercase: true) }
func jsString(_ character: Character) -> String {
    switch character {
    case "'": return "\"'\""
    case "\"": return "'\"'"
    case "\\": return "'\\\\'"
    default: return "'\(character)'"
    }
}

let shellRanges = ranges(shell.map { ($0.key, $0.value) })
let letterRanges = ranges(letters.map { ($0, true) })
let source = "ICU \(version(icuVersion)), Unicode \(version(unicodeVersion)): UTS #39 confusables + NFKC + \(curated.count) curated"
var lines: [String] = []
lines.append("// GENERATED by tools/unicode-lookalikes.swift from this Mac's ICU data. Do not edit: build.sh fails when this file")
lines.append("// differs from what the generator produces (run it with --write to refresh). Used by text-safety.mjs (sec-fix4, rck3-3).")
lines.append("// \(source).")
lines.append("// Curated (drawn alike in the card's font, in neither data set): " + curated.map { String(format: "U+%04X", $0.0) + " \($0.1) \($0.2)" }.joined(separator: "; ") + ".")
lines.append("")
lines.append("export const LOOKALIKE_SOURCE = '\(source)';")
lines.append("")
lines.append("/** [first, last, shell character] ranges: characters that look like that shell character but are not (\(shell.count)). */")
lines.append("export const SHELL_LOOKALIKES = [")
var row = ""
for (first, last, target) in shellRanges {
    let item = "[\(hex(first)),\(hex(last)),\(jsString(target))],"
    if row.count + item.count > 116 { lines.append("  " + row); row = "" }
    row += item
}
if !row.isEmpty { lines.append("  " + row) }
lines.append("];")
lines.append("")
lines.append("/** [first, last] ranges: letters and digits (any script) that look like Latin letters or digits (\(letters.count)). */")
lines.append("export const LETTER_LOOKALIKES = [")
row = ""
for (first, last, _) in letterRanges {
    let item = "[\(hex(first)),\(hex(last))],"
    if row.count + item.count > 116 { lines.append("  " + row); row = "" }
    row += item
}
if !row.isEmpty { lines.append("  " + row) }
lines.append("];")
let output = lines.joined(separator: "\n") + "\n"

let args = CommandLine.arguments
if args.count >= 2, args[1] == "--stats" {
    print("\(source)")
    print("shell lookalikes: \(shell.count) (confusables \(viaConfusables), compatibility \(viaCompatibility), curated \(curated.count)) in \(shellRanges.count) ranges")
    print("letter lookalikes: \(letters.count) in \(letterRanges.count) ranges")
    for character in shellCharacters {
        let list = shell.filter { $0.value == character }.keys.sorted().map { String(format: "%04X", $0) }
        print("  \(character) \(list.count): \(list.prefix(40).joined(separator: " "))\(list.count > 40 ? " …" : "")")
    }
    exit(0)
}
guard args.count == 3, args[1] == "--write" || args[1] == "--check" else {
    fail("usage: unicode-lookalikes --write <file> | --check <file> | --stats")
}
if args[1] == "--write" {
    do { try output.write(toFile: args[2], atomically: true, encoding: .utf8) } catch { fail("cannot write \(args[2]): \(error)") }
    print("✓ wrote \(args[2]) (\(shell.count) shell lookalikes, \(letters.count) letter lookalikes; \(source))")
} else {
    let current = (try? String(contentsOfFile: args[2], encoding: .utf8)) ?? ""
    guard current == output else {
        fail("\(args[2]) is out of date for this Mac's Unicode data (\(source)). Regenerate: swiftc -O tools/unicode-lookalikes.swift -o .cache/tmp/unicode-lookalikes && .cache/tmp/unicode-lookalikes --write \(args[2])")
    }
    print("✓ lookalike table up to date (\(source))")
}
