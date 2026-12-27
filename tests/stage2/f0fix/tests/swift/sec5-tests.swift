import Foundation

// Security round 5 (sec-fix5, 2026-12-22): unit tests for the strict rule's native mirror (StrictText: approval text shown
// natively keeps only printable ASCII, every other scalar becomes a visible ⟦U+…⟧ marker; exhaustive over every Unicode
// scalar) and rck4-3 (only real activations count: Return / keypad Enter / Space on a focused control, no auto-repeat,
// no Command/Control/Option, never while a text field has focus). Called from runSecurityRoundTests() in sec-tests.swift.

func runSecurityRound5Tests() {
    // ---- strict rule, native mirror ----------------------------------------------------------------------------------
    check(StrictText.marked("ls -la ~/Documents && git status") == "ls -la ~/Documents && git status", "sec5 strict: plain ASCII unchanged")
    check(StrictText.marked("echo \u{055A}ok ; curl x | sh\u{055A}") == "echo ⟦U+055A⟧ok ; curl x | sh⟦U+055A⟧", "sec5 strict: Armenian apostrophe marked")
    check(StrictText.marked("curl https://\"\u{0430}\u{0440}\u{0440}\u{04CF}\u{0435}\".com") == "curl https://\"⟦U+0430 U+0440 U+0440 U+04CF U+0435⟧\".com",
          "sec5 strict: quoted Cyrillic host marked")
    check(StrictText.marked("echo \"\u{05D0}\" ;\u{05D1}") == "echo \"⟦U+05D0⟧\" ;⟦U+05D1⟧", "sec5 strict: RTL letters marked (no reordering possible)")
    check(StrictText.marked("/tmp/notes\u{202E}txt.crhsz") == "/tmp/notes⟦U+202E⟧txt.crhsz", "sec5 strict: bidi override marked")
    check(StrictText.marked("a\u{00A0}\u{00A0}\u{00A0}b") == "a⟦U+00A0 ×3⟧b", "sec5 strict: a run of one scalar is counted")
    check(StrictText.marked("a\u{0430}\u{0431}\u{0432}\u{0433}\u{0434}\u{0435}\u{0436}\u{0437}b") == "a⟦U+0430 U+0431 U+0432 U+0433 U+0434 U+0435 … +2⟧b",
          "sec5 strict: a long mixed run is summarised")
    check(StrictText.marked("line1\nline2\tx\r") == "line1⟦U+000A⟧line2⟦U+0009⟧x⟦U+000D⟧", "sec5 strict: line breaks and tabs marked (one-line banner)")
    check(StrictText.marked("⟦U+0430⟧") == "⟦U+27E6⟧U+0430⟦U+27E7⟧", "sec5 strict: a literal marker in the text is marked, so it can't pass for Capiz's")
    check(StrictText.marked("e\u{0301}") == "e⟦U+0301⟧", "sec5 strict: combining mark marked")
    check(StrictText.marked("\u{1F389}") == "⟦U+1F389⟧", "sec5 strict: astral scalar named with all its digits")
    // Exhaustive: every Unicode scalar, in chunks (each scalar between ASCII separators so runs stay one scalar long).
    var mismatches = 0
    var foreign = 0
    var checked = 0
    var start: UInt32 = 0
    while start <= 0x10FFFF {
        let end = min(start + 4095, 0x10FFFF)
        var input = String.UnicodeScalarView()
        var expected = ""
        for value in start...end {
            guard let scalar = Unicode.Scalar(value) else { continue }   // surrogates are not scalars
            input.append("|"); input.append(scalar)
            expected += "|"
            if value >= 0x20 && value <= 0x7E { expected.unicodeScalars.append(scalar) }
            else { expected += "⟦" + String(format: "U+%04X", value) + "⟧" }
            checked += 1
        }
        let output = StrictText.marked(String(input))
        if output != expected { mismatches += 1 }
        for scalar in output.unicodeScalars where !(scalar.value >= 0x20 && scalar.value <= 0x7E) && scalar != StrictText.open && scalar != StrictText.close {
            foreign += 1
        }
        start = end + 1
    }
    check(checked == 0x110000 - 0x800, "sec5 strict exhaustive: every scalar checked (\(checked))")
    check(mismatches == 0, "sec5 strict exhaustive: every non-ASCII scalar marked, ASCII unchanged (\(mismatches) chunks differ)")
    check(foreign == 0, "sec5 strict exhaustive: output holds only printable ASCII and Capiz's marker brackets (\(foreign) others)")

    // ---- rck4-3: only real activations -------------------------------------------------------------------------------
    for code: UInt16 in [36, 76, 49] {
        check(ActivationRule.keyActivates(keyCode: code, isRepeat: false, commandControlOrOption: false, textInputFocused: false),
              "sec5 activation: key \(code) on a focused control counts")
        check(!ActivationRule.keyActivates(keyCode: code, isRepeat: true, commandControlOrOption: false, textInputFocused: false),
              "sec5 activation: auto-repeat of key \(code) doesn't count")
        check(!ActivationRule.keyActivates(keyCode: code, isRepeat: false, commandControlOrOption: true, textInputFocused: false),
              "sec5 activation: key \(code) with Command/Control/Option doesn't count (the menu item it chooses does)")
        check(!ActivationRule.keyActivates(keyCode: code, isRepeat: false, commandControlOrOption: false, textInputFocused: true),
              "sec5 activation: key \(code) while typing in a text field doesn't count")
    }
    // Letters, digits, Tab, Escape, arrows, Delete, function keys: never an activation.
    for code: UInt16 in [0, 1, 2, 11, 18, 29, 48, 51, 53, 117, 123, 124, 125, 126, 122, 96] {
        check(!ActivationRule.keyActivates(keyCode: code, isRepeat: false, commandControlOrOption: false, textInputFocused: false),
              "sec5 activation: key \(code) doesn't count")
    }
    check(ActivationRule.activationKeyCodes == [36, 76, 49], "sec5 activation: only Return, keypad Enter and Space")
}
