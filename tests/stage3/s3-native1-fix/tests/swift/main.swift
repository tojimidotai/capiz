import Foundation

// s3-native1-fix (M1): an approval notice goes through the native backstop. The strict step is the security round's
// NativeBridge.noticeText(approval: true) (replicated here from its two lines, which run-tests.sh pins by grep), then
// NotifyText.approvalNotice: secrets out, title ≤ 64, body ≤ 140, marks kept. Fixture read only; nothing written.

var failures = 0, passes = 0
func check(_ cond: Bool, _ label: String) { if cond { passes += 1 } else { failures += 1; print("FAIL: \(label)") } }

func strict(_ title: String, _ body: String) -> (title: String, body: String) {
    (String(StrictText.marked(DisplayText.singleLine(title)).prefix(200)), String(HermesSites.marked(body).prefix(1000)))
}

let env = ProcessInfo.processInfo.environment
guard let path = env["FIX_FIXTURE"], let data = FileManager.default.contents(atPath: path),
      let root = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { print("✗ FIX_FIXTURE missing"); exit(2) }
for c in root["cases"] as? [[String: Any]] ?? [] {
    let name = c["name"] as? String ?? "?"
    let s = strict(c["title"] as? String ?? "", c["body"] as? String ?? "")
    let before = NotifyText.Output(title: s.title, subtitle: "", body: s.body, redactions: 0)   // what shipped before M1
    let out = NotifyText.approvalNotice(strictTitle: s.title, strictBody: s.body)
    if let t = c["expectTitle"] as? String { check(out.title == t, "\(name): title \(out.title.debugDescription)") }
    if let b = c["expectBody"] as? String { check(out.body == b, "\(name): body \(out.body.debugDescription)") }
    for secret in c["mustNot"] as? [String] ?? [] {
        check(!out.title.contains(secret) && !out.body.contains(secret), "\(name): secret gone")
        if env["SHOW_BEFORE"] == "1" { print("  before M1, \(name): secret shown = \(before.title.contains(secret) || before.body.contains(secret))") }
    }
    for part in c["mustHave"] as? [String] ?? [] { check(out.body.contains(part), "\(name): keeps \(part)") }
    if let n = c["minRedactions"] as? Int { check(out.redactions >= n, "\(name): redactions \(out.redactions) ≥ \(n)") }
    if let n = c["maxRedactions"] as? Int { check(out.redactions <= n, "\(name): redactions \(out.redactions) ≤ \(n)") }
    check(out.title.count <= NotifyText.titleCap && out.body.count <= NotifyText.bodyCap && out.subtitle.isEmpty, "\(name): caps 64/140")
}
check(NotifyText.hermesSiteMarker == HermesSites.marker, "site marker spelled as HermesSites.marker")
// Idempotent: feeding the shown text back changes nothing (the dev harness and Notifier agree on one pass).
let again = NotifyText.approvalNotice(strictTitle: "Waiting for your approval", strictBody: "curl -H 'X-Api-Key: •••' •••")
check(again.body == "curl -H 'X-Api-Key: •••' •••" && again.redactions == 0, "redaction mark is a fixed point")
print("s3-native1-fix M1 tests: \(passes) passed, \(failures) failed")
exit(failures == 0 ? 0 : 1)
