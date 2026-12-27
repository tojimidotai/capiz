import Foundation
import CoreGraphics

// s3-native3-fix (copy of the N3 runner + N3S-1/N3S-2 tests): unit tests of the pure Swift files DropPolicy, CaptureRetention (with CaptureGeometry and
// CaptureSource) and of DropIntake on a fixture folder this test makes (and removes) inside the unit's scratch folder.
// Invented values only. Argument 1: the fixture folder (must be inside .cache/test-bin of this project).

var passed = 0
var failed = 0
func check(_ cond: Bool, _ label: String, line: Int = #line) {
    if cond { passed += 1 } else { failed += 1; print("  ✗ \(label) (line \(line))") }
}
func eq<T: Equatable>(_ a: T, _ b: T, _ label: String, line: Int = #line) {
    if a == b { passed += 1 } else { failed += 1; print("  ✗ \(label): got \(a), want \(b) (line \(line))") }
}

let args = CommandLine.arguments
guard args.count > 1, args[1].hasPrefix(String(#filePath.dropLast("/tests/stage3/s3-native4/tests/swift-units/s3-native3-fix/main.swift".count)) + "/.cache/test-bin/") else {
    print("✗ needs the fixture folder inside .cache/test-bin/"); exit(2)
}
let fixtures = URL(fileURLWithPath: args[1], isDirectory: true)
let fm = FileManager.default

// MARK: - DropPolicy: content

print("DropPolicy content")
let png: [UInt8] = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13] + Array(repeating: 0, count: 40)
let jpeg: [UInt8] = [0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10] + Array("JFIF".utf8) + Array(repeating: 0, count: 40)
let gif = Array("GIF89a".utf8) + Array(repeating: 1, count: 20)
let webp = Array("RIFF".utf8) + [0x24, 0, 0, 0] + Array("WEBPVP8 ".utf8) + Array(repeating: 0, count: 20)
let heic: [UInt8] = [0, 0, 0, 0x18] + Array("ftypheic".utf8) + Array(repeating: 0, count: 20)
let pdf = Array("%PDF-1.7\n%".utf8) + [0xE2, 0xE3] + Array(repeating: 0x20, count: 30)
let zipBytes: [UInt8] = [0x50, 0x4B, 0x03, 0x04, 0x14, 0, 0, 0] + Array(repeating: 0, count: 30)
let rtf = Array("{\\rtf1\\ansi hello}".utf8)
let text = Array("hello, world\nsecond line\n".utf8)
let machO: [UInt8] = [0xCF, 0xFA, 0xED, 0xFE, 0x0C, 0, 0, 1] + Array(repeating: 0, count: 60)
let fat: [UInt8] = [0xCA, 0xFE, 0xBA, 0xBE, 0, 0, 0, 2] + Array(repeating: 0, count: 60)
let elf: [UInt8] = [0x7F, 0x45, 0x4C, 0x46, 2, 1, 1, 0] + Array(repeating: 0, count: 60)
var pe = [UInt8](repeating: 0, count: 0x100); pe[0] = 0x4D; pe[1] = 0x5A; pe[0x3C] = 0x80; pe[0x80] = 0x50; pe[0x81] = 0x45
let bookmark: [UInt8] = Array("book".utf8) + [0, 0, 0, 0] + Array("mark".utf8) + [0, 0, 0, 0] + Array(repeating: 7, count: 20)
eq(DropPolicy.content(png), .png, "png magic")
eq(DropPolicy.content(jpeg), .jpeg, "jpeg magic")
eq(DropPolicy.content(gif), .gif, "gif magic")
eq(DropPolicy.content(webp), .webp, "webp magic")
eq(DropPolicy.content(heic), .heif, "heic brand")
eq(DropPolicy.content([0, 0, 0, 0x18] + Array("ftypavif".utf8) + Array(repeating: 0, count: 8)), .binary, "avif is not on the list")
eq(DropPolicy.content(pdf), .pdf, "pdf header")
eq(DropPolicy.content(Array(" junk\n".utf8) + pdf), .pdf, "pdf header after a little junk")
eq(DropPolicy.content(zipBytes), .zip, "zip container")
eq(DropPolicy.content(rtf), .rtf, "rtf")
eq(DropPolicy.content(text), .text, "text")
eq(DropPolicy.content([0xFF, 0xFE, 0x68, 0x00, 0x69, 0x00]), .text, "UTF-16 with BOM is text")
eq(DropPolicy.content(Array("abc".utf8) + [0] + Array("def".utf8)), .binary, "NUL byte → binary")
eq(DropPolicy.content(machO), .program, "Mach-O 64 LE")
eq(DropPolicy.content([0xFE, 0xED, 0xFA, 0xCE] + Array(repeating: 0, count: 8)), .program, "Mach-O 32 BE")
eq(DropPolicy.content(fat), .program, "fat binary")
eq(DropPolicy.content(elf), .program, "ELF")
eq(DropPolicy.content(pe), .program, "PE (MZ + PE header)")
eq(DropPolicy.content(Array("MZ is a text that starts with MZ".utf8)), .text, "MZ text without NUL is text")
eq(DropPolicy.content(bookmark), .bookmark, "Finder alias bookmark")
eq(DropPolicy.content([]), .text, "empty is text")

print("DropPolicy decide")
func decided(_ name: String, _ head: [UInt8]) -> String {
    let d = DropPolicy.decide(name: name, head: head)
    if let a = d.accepted { return "\(a.kind.rawValue):\(a.mime)" }
    return d.reason?.rawValue ?? "?"
}
eq(decided("photo.png", png), "image:image/png", "png name + png")
eq(decided("photo.PNG", png), "image:image/png", "upper-case extension")
eq(decided("photo.png", jpeg), "image:image/jpeg", "image name + other image content: the content decides")
eq(decided("photo.heic", heic), "image:image/heic", "heic")
eq(decided("anim.gif", gif), "image:image/gif", "gif")
eq(decided("photo.webp", webp), "image:image/webp", "webp")
eq(decided("photo.png", text), "type", "image name + text content")
eq(decided("photo.png", pdf), "type", "image name + pdf content")
eq(decided("report.pdf", pdf), "file:application/pdf", "pdf")
eq(decided("report.pdf", png), "type", "pdf name + png content")
eq(decided("report.pdf", machO), "program", "Mach-O renamed .pdf")
eq(decided("notes.txt", elf), "program", "ELF renamed .txt")
eq(decided("setup.png", pe), "program", "PE renamed .png")
eq(decided("deck.pptx", zipBytes), "file:application/vnd.openxmlformats-officedocument.presentationml.presentation", "pptx")
eq(decided("sheet.xlsx", pdf), "type", "xlsx name + pdf content")
eq(decided("letter.rtf", rtf), "file:application/rtf", "rtf")
eq(decided("page.html", Array("<script>alert(1)</script>".utf8)), "file:text/plain", "html attached as plain text")
eq(decided("data.json", Array("{\"a\":1}".utf8)), "file:application/json", "json")
eq(decided("table.csv", text), "file:text/csv", "csv")
eq(decided("script.sh", Array("#!/bin/sh\necho hi\n".utf8)), "file:text/plain", "script attached as text")
eq(decided("notes.txt", png), "type", "txt name + png content (NUL bytes)")
eq(decided("photo.png", bookmark), "link", "alias named photo.png")
eq(decided("disk.dmg", zipBytes), "type", "dmg not attached")
eq(decided("archive.zip", zipBytes), "type", "zip not attached")
eq(decided("README", text), "type", "no extension")

print("DropPolicy before open")
func before(_ name: String, symlink: Bool = false, dir: Bool = false, regular: Bool = true, package: Bool = false,
            dataless: Bool = false, size: Int64 = 10, sensitive: Bool = false, links: Int = 1) -> String {
    DropPolicy.decideBeforeOpen(name: name, isSymlink: symlink, isDirectory: dir, isRegular: regular && !dir && !symlink,
                                isPackage: package, dataless: dataless, size: size, inSensitivePlace: sensitive, linkCount: links)?.rawValue ?? "ok"
}
// N3S-2: hard links (st_nlink > 1) are refused as links; a secret place or name still says "secret".
eq(before("notes.txt", links: 2), "link", "N3S-2: hard-linked file -> link")
eq(before("notes.txt", links: 1), "ok", "N3S-2: single link goes on")
eq(before("notes.txt", sensitive: true, links: 2), "secret", "N3S-2: hard link in a key folder -> secret")
eq(before(".env", links: 3), "secret", "N3S-2: secret name wins over link")
eq(before("Project", dir: true, links: 4), "folder", "N3S-2: folders (nlink = entries) are not links")
eq(before("photo.png", symlink: true), "link", "symlink")
eq(before("Project", dir: true), "folder", "folder")
eq(before("Project", dir: true, sensitive: true), "secret", "folder in a key folder")
eq(before("Tool.app", dir: true), "package", "app by name")
eq(before("Thing", dir: true, package: true), "package", "package by flag")
eq(before("Installer.pkg"), "package", "flat pkg")
eq(before("fifo.txt", regular: false), "unreadable", "not a regular file")
eq(before("plan.pdf", dataless: true), "icloud", "iCloud placeholder")
eq(before("notes.txt", sensitive: true), "secret", "file in a key folder")
for name in [".env", ".env.local", "server.pem", "my.key", "cert.p12", "cert.pfx", "id_rsa", "id_rsa.pub", "id_ed25519", "id_ecdsa_sk",
             "login.keychain-db", "auth.json", "credentials", "credentials.json", ".netrc", ".npmrc", ".pypirc", "ID_RSA"] {
    eq(before(name), "secret", "secret name \(name)")
}
for name in ["notes.txt", "photo.png", "keynote-notes.md", "authors.json", "credit.txt", "envelope.txt"] {
    eq(before(name), "ok", "ordinary name \(name)")
}
eq(before("disk.dmg"), "type", "unknown type")
eq(before("big.pdf", size: 25 * 1024 * 1024 + 1), "too_large", "26 MB document")
eq(before("ok.pdf", size: 25 * 1024 * 1024), "ok", "25 MB document")
eq(before("big.png", size: 20 * 1024 * 1024 + 1), "too_large", "image over 20 MB")
eq(before("ok.png", size: 20 * 1024 * 1024), "ok", "20 MB image")

print("DropPolicy caps and places")
var totals: (items: Int, images: Int, bytes: Int64) = (0, 0, 0)
var fit = 0
for _ in 0..<12 where DropPolicy.fits(kind: .file, size: 1000, accepted: &totals) { fit += 1 }
eq(fit, 10, "at most 10 items per drop")
totals = (0, 0, 0); fit = 0
for _ in 0..<8 where DropPolicy.fits(kind: .image, size: 1000, accepted: &totals) { fit += 1 }
eq(fit, 6, "at most 6 images per drop")
totals = (0, 0, 0)
check(DropPolicy.fits(kind: .file, size: 25 << 20, accepted: &totals) && DropPolicy.fits(kind: .file, size: 25 << 20, accepted: &totals), "two 25 MB fit")
check(!DropPolicy.fits(kind: .file, size: 25 << 20, accepted: &totals), "a third 25 MB is over 60 MB")
check(DropPolicy.fits(kind: .file, size: 10 << 20, accepted: &totals), "10 MB more fits exactly 60 MB")
let roots = DropPolicy.sensitiveRoots(home: "/Users/someone/", hermesHomes: ["/Users/someone/.hermes", "/Users/someone/hermes-agents/bumble/"])
check(roots.contains("/Users/someone/.ssh") && roots.contains("/Users/someone/Library/Keychains") && roots.contains("/Users/someone/.config/gcloud"), "key folders")
check(roots.contains("/Users/someone/hermes-agents/bumble"), "served agent home, trailing slash removed")
eq(roots.filter { $0 == "/Users/someone/.hermes" }.count, 1, "duplicates removed")
check(DropPolicy.isInside("/Users/someone/.ssh/id_x", roots: roots), "inside .ssh")
check(DropPolicy.isInside("/Users/someone/.ssh", roots: roots), "the folder itself")
check(!DropPolicy.isInside("/Users/someone/.sshkeys/x", roots: roots), "whole components only")

print("DropPolicy names")
// N3S-1: the name re-encoded picture bytes are sent under.
eq(DropPolicy.encodedName("IMG_0001.HEIC", mime: "image/jpeg"), "IMG_0001.jpg", "N3S-1: heic -> jpg name")
eq(DropPolicy.encodedName("photo.webp", mime: "image/png"), "photo.png", "N3S-1: webp -> png name")
eq(DropPolicy.encodedName("photo.JPG", mime: "image/jpeg"), "photo.JPG", "N3S-1: jpg kept")
eq(DropPolicy.encodedName("photo.jpeg", mime: "image/jpeg"), "photo.jpeg", "N3S-1: jpeg kept")
eq(DropPolicy.encodedName("photo.png", mime: "image/png"), "photo.png", "N3S-1: png kept")
eq(DropPolicy.encodedName("anim.gif", mime: "image/png"), "anim.png", "N3S-1: gif -> png name")
eq(DropPolicy.encodedName("Pasted image", mime: "image/jpeg"), "Pasted image.jpg", "N3S-1: no extension -> .jpg")
eq(DropPolicy.encodedName("x.heic", mime: "image/heic"), "x.heic", "N3S-1: other types untouched")
let tricky = ["../../etc/passwd", ".hidden.png", "a/b\\c:d.txt", "inv\u{202E}fdp.exe.png", "zero\u{200B}width.md", "  spaced .txt  ",
              String(repeating: "x", count: 300) + ".pdf", "", "\u{FEFF}bom.txt", "tab\tname.txt", "line\nbreak.txt"]
for raw in tricky {
    let stored = DropPolicy.storedName(raw)
    eq(DropPolicy.safeComponent(stored), stored, "stored name passes the store's own check: \(raw.debugDescription)")
    eq(DropPolicy.storedName(stored), stored, "idempotent: \(raw.debugDescription)")
    check(!stored.contains("/") && !stored.hasPrefix(".") && stored.count <= 180, "one safe component: \(raw.debugDescription)")
    check(!stored.unicodeScalars.contains { $0.value == 0x202E || $0.value == 0x200B || $0.value == 0xFEFF || $0.value < 0x20 }, "no hidden characters: \(raw.debugDescription)")
}
check(DropPolicy.storedName(String(repeating: "x", count: 300) + ".pdf").hasSuffix(".pdf"), "long name keeps its extension")
eq(DropPolicy.safeComponent("report.pdf"), "report.pdf", "ordinary name unchanged")
eq(DropPolicy.shownName("/a/b/photo\u{202E}gnp.exe"), "photognp.exe", "shown name: last component, cleaned")

// MARK: - DropIntake on real files

print("DropIntake")
try? fm.removeItem(at: fixtures)
let src = fixtures.appendingPathComponent("src", isDirectory: true)
let outside = fixtures.appendingPathComponent("outside", isDirectory: true)
let fakeHome = fixtures.appendingPathComponent("home", isDirectory: true)
let store = fixtures.appendingPathComponent("store", isDirectory: true)
for dir in [src, outside, fakeHome.appendingPathComponent(".ssh"), store] {
    try! fm.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
}
func write(_ url: URL, _ bytes: [UInt8]) { try! Data(bytes).write(to: url) }
func path(_ name: String) -> URL { src.appendingPathComponent(name) }
write(path("photo.png"), png)
write(path("notes.txt"), text)
write(outside.appendingPathComponent("secret.txt"), text)
try! fm.createSymbolicLink(atPath: path("link-out.txt").path, withDestinationPath: outside.appendingPathComponent("secret.txt").path)
try! fm.createSymbolicLink(atPath: path("link-in.txt").path, withDestinationPath: path("notes.txt").path)
// A real Finder alias (bookmark file) named like a picture.
let bookmarkData = try! path("notes.txt").bookmarkData(options: .suitableForBookmarkFile, includingResourceValuesForKeys: nil, relativeTo: nil)
try! URL.writeBookmarkData(bookmarkData, to: path("alias.png"))
try! fm.createDirectory(at: path("Tool.app/Contents/MacOS"), withIntermediateDirectories: true)
write(path("Tool.app/Contents/Info.plist"), Array("<plist/>".utf8))
write(path("report.pdf"), machO)
write(path("real.pdf"), pdf)
// 26 MB document (sparse) and 21 MB picture.
fm.createFile(atPath: path("big.pdf").path, contents: nil); truncate(path("big.pdf").path, 26 * 1024 * 1024)
write(path("bigpic.png"), png); truncate(path("bigpic.png").path, 21 * 1024 * 1024)
// Quarantined download.
write(path("download.pdf"), pdf)
let qvalue = "0083;6789abcd;Safari;"
_ = qvalue.withCString { setxattr(path("download.pdf").path, "com.apple.quarantine", $0, strlen($0), 0, 0) }
// Secret names and a key folder.
write(path(".env"), text); write(path("id_ed25519"), text)
write(fakeHome.appendingPathComponent(".ssh/known.txt"), text)
mkfifo(path("pipe.txt").path, 0o600)
write(path("disk.dmg"), zipBytes)
write(path("grow.txt"), Array(repeating: 0x61, count: 1000))

let tokens = DropIntake.FolderTokens()
let env = DropIntake.Environment(root: store, sensitiveRoots: DropIntake.resolvedRoots(DropPolicy.sensitiveRoots(home: fakeHome.path, hermesHomes: [])),
                                 folderTokens: tokens)
func one(_ name: String, _ url: URL? = nil, accepting: DropIntake.Accepting = .any) -> DropIntake.Result {
    DropIntake.intake(urls: [url ?? path(name)], origin: "drop", env: env, accepting: accepting)
}
func reason(_ r: DropIntake.Result) -> String { r.items.isEmpty ? (r.refused.first?.reason.rawValue ?? "?") : "staged" }

let staged = one("photo.png")
eq(reason(staged), "staged", "regular picture staged")
if let item = staged.items.first {
    eq(item.kind, .image, "kind image"); eq(item.mime, "image/png", "mime from content"); eq(item.size, png.count, "size")
    check(!item.fromInternet, "not from the internet")
    var st = stat()
    check(lstat(item.file.path, &st) == 0 && (st.st_mode & 0o777) == 0o600, "staged file 0600")
    check(lstat(item.file.deletingLastPathComponent().path, &st) == 0 && (st.st_mode & 0o777) == 0o700, "staged folder 0700")
    let meta = try? JSONSerialization.jsonObject(with: Data(contentsOf: item.file.deletingLastPathComponent().appendingPathComponent(".meta.json"))) as? [String: Any]
    eq(meta?["origin"] as? String, "drop", "meta origin"); eq(meta?["name"] as? String, "photo.png", "meta name")
    eq(meta?["id"] as? String, item.id, "meta id")
    eq(try? Data(contentsOf: item.file), Data(png), "bytes copied exactly")
    check(item.file.path.hasPrefix(store.path + "/"), "inside the store root")
    eq(item.dictionary.keys.sorted(), ["fromInternet", "id", "kind", "mime", "name", "origin", "size", "token"], "StagedItem keys (no path)")
}
eq(reason(one("link-out.txt")), "link", "symlink to a file outside")
// N3S-2: a hard link outside a key folder to a file inside it, and any other hard-linked file, are refused as links.
write(path("hl-src.txt"), text)
try! fm.linkItem(at: fakeHome.appendingPathComponent(".ssh/known.txt"), to: path("innocent.txt"))
try! fm.linkItem(at: path("hl-src.txt"), to: path("hl-twin.txt"))
eq(reason(one("innocent.txt")), "link", "N3S-2: hard link to a file in ~/.ssh refused")
eq(reason(one("hl-twin.txt")), "link", "N3S-2: hard-linked ordinary file refused")
eq(reason(one("known.txt", fakeHome.appendingPathComponent(".ssh/known.txt"))), "secret", "N3S-2: the linked file itself is secret")
try! fm.removeItem(at: path("hl-twin.txt"))
let single = one("hl-src.txt")
eq(reason(single), "staged", "N3S-2: back to one link -> staged")
if let item = single.items.first { try? fm.removeItem(at: item.file.deletingLastPathComponent()) }   // keeps the later store count
try! fm.removeItem(at: path("innocent.txt"))
eq(reason(one("link-in.txt")), "link", "symlink to a file inside")
eq(reason(one("alias.png")), "link", "Finder alias named .png")
eq(reason(one("Tool.app")), "package", ".app bundle")
eq(reason(one("report.pdf")), "program", "Mach-O renamed .pdf")
eq(reason(one("real.pdf")), "staged", "real pdf")
eq(reason(one("big.pdf")), "too_large", "26 MB file")
eq(reason(one("bigpic.png")), "too_large", "21 MB picture")
eq(reason(one(".env")), "secret", ".env")
eq(reason(one("id_ed25519")), "secret", "id_ed25519")
eq(reason(one("known.txt", fakeHome.appendingPathComponent(".ssh/known.txt"))), "secret", "ordinary name inside ~/.ssh")
eq(reason(one(".ssh", fakeHome.appendingPathComponent(".ssh"))), "secret", "the key folder itself")
eq(reason(one("pipe.txt")), "unreadable", "FIFO")
eq(reason(one("disk.dmg")), "type", "dmg")
eq(reason(one("missing.txt")), "unreadable", "missing file")
let q = one("download.pdf")
eq(reason(q), "staged", "quarantined download staged")
if let item = q.items.first {
    check(item.fromInternet, "fromInternet true")
    var buffer = [CChar](repeating: 0, count: 256)
    let n = getxattr(item.file.path, "com.apple.quarantine", &buffer, buffer.count, 0, 0)
    eq(n > 0 ? String(cString: Array(buffer.prefix(n)) + [0]) : "", qvalue, "quarantine copied to the staged copy unchanged")
    check(getxattr(path("download.pdf").path, "com.apple.quarantine", nil, 0, 0, 0) > 0, "the original keeps its quarantine")
}
// A file that changes while it is read.
DropIntake.testHookAfterFirstChunk = { p in
    if let h = FileHandle(forWritingAtPath: p) { h.seekToEndOfFile(); h.write(Data("more".utf8)); try? h.close() }
}
let grow = one("grow.txt")
DropIntake.testHookAfterFirstChunk = nil
eq(reason(grow), "unreadable", "changed during read")
let leftovers = (try? fm.contentsOfDirectory(atPath: store.path)) ?? []
eq(leftovers.count, staged.items.count + 2, "nothing left behind by refused items (only the 3 staged ones)")

// Folder: refused with a one-time list token.
let project = src.appendingPathComponent("Project", isDirectory: true)
try! fm.createDirectory(at: project.appendingPathComponent("src/deep/deeper/deepest/too-deep"), withIntermediateDirectories: true)
write(project.appendingPathComponent("README.md"), text)
write(project.appendingPathComponent(".hidden"), text)
write(project.appendingPathComponent("src/main.py"), Array(repeating: 0x61, count: 2048))
write(project.appendingPathComponent("src/deep/deeper/deepest/too-deep/x.txt"), text)
try! fm.createDirectory(at: project.appendingPathComponent("App.app/Contents"), withIntermediateDirectories: true)
write(project.appendingPathComponent("App.app/Contents/inside.txt"), text)
try! fm.createSymbolicLink(atPath: project.appendingPathComponent("linked").path, withDestinationPath: outside.path)
let folder = one("Project", project)
eq(reason(folder), "folder", "folder refused as a folder")
if let token = folder.refused.first?.listToken {
    let list = DropIntake.folderList(token: token, tokens: tokens)
    let listText = list?["text"] as? String ?? ""
    check(listText.contains("README.md") && listText.contains("src/main.py · 2 KB"), "names and sizes listed")
    check(!listText.contains(".hidden"), "hidden files skipped")
    check(!listText.contains("inside.txt") && listText.contains("App.app (app or package, not listed)"), "packages not entered")
    check(!listText.contains("linked") && !listText.contains("secret.txt"), "symlinked folders not followed")
    check(!listText.contains("x.txt") && !listText.contains("too-deep"), "at most 4 levels")
    check(listText.hasPrefix("Files in “Project”"), "heading")
    check(DropIntake.folderList(token: token, tokens: tokens) == nil, "token works once")
} else { check(false, "folder list token issued") }
let expiring = DropIntake.FolderTokens()
var clock: TimeInterval = 1000
expiring.clock = { clock }
let t2 = expiring.issue(path: project.path, dev: 0, ino: 0, name: "Project")
clock += 121
check(expiring.take(t2) == nil, "token expires after 2 minutes")
let folderSt = { () -> stat in var st = stat(); lstat(project.path, &st); return st }()
let t3 = tokens.issue(path: project.path, dev: folderSt.st_dev, ino: folderSt.st_ino &+ 1, name: "Project")
check(DropIntake.folderList(token: t3, tokens: tokens) == nil, "a swapped folder (other inode) is not listed")

// Caps across one drop.
var many: [URL] = []
for i in 0..<11 { let u = path("n\(i).txt"); write(u, text); many.append(u) }
let capped = DropIntake.intake(urls: many, origin: "drop", env: env)
eq(capped.items.count, 10, "10 staged"); eq(capped.refused.map(\.reason.rawValue), ["count"], "the 11th refused with count")
var pics: [URL] = []
for i in 0..<7 { let u = path("p\(i).png"); write(u, png); pics.append(u) }
let picCapped = DropIntake.intake(urls: pics, origin: "drop", env: env)
eq(picCapped.items.count, 6, "6 pictures staged"); eq(picCapped.refused.count, 1, "7th picture refused")
// The picture well: one PNG/JPEG/HEIC/WebP picture only.
write(path("anim.gif"), gif)
eq(reason(one("anim.gif", accepting: .picture)), "type", "picture well refuses GIF")
eq(reason(one("notes.txt", accepting: .picture)), "type", "picture well refuses documents")
let well = DropIntake.intake(urls: [path("photo.png"), pics[0]], origin: "drop", env: env, accepting: .picture)
eq(well.items.count, 1, "picture well takes one"); eq(well.refused.first?.reason.rawValue, "count", "the second is refused")
// Pasted bytes.
if case .success(let pasted) = DropIntake.stage(data: Data(png), name: "Pasted image.png", origin: "paste", env: env, accepting: DropIntake.Accepting(imagesOnly: true)) {
    eq(pasted.origin, "paste", "paste origin"); eq(pasted.mime, "image/png", "paste mime")
} else { check(false, "pasted picture staged") }
if case .failure(let refused) = DropIntake.stage(data: Data(text), name: "Pasted image.png", origin: "paste", env: env, accepting: DropIntake.Accepting(imagesOnly: true)) {
    eq(refused.reason.rawValue, "type", "pasted non-picture refused")
} else { check(false, "pasted text refused as a picture") }
if case .failure(let refused) = DropIntake.stage(data: Data(machO), name: "Pasted image.png", origin: "paste", env: env) {
    eq(refused.reason.rawValue, "program", "pasted program refused")
} else { check(false, "pasted program refused") }
// Sensitive roots resolve symlinks (a key folder that is itself a link).
try! fm.createSymbolicLink(atPath: fixtures.appendingPathComponent("ssh-link").path, withDestinationPath: fakeHome.appendingPathComponent(".ssh").path)
let viaLink = DropIntake.resolvedRoots([fixtures.appendingPathComponent("ssh-link").path])
check(viaLink.contains(fakeHome.appendingPathComponent(".ssh").path), "resolvedRoots adds the real path of a linked key folder")
let realHomeSsh = DropIntake.realPlace(of: fixtures.appendingPathComponent("ssh-link/known.txt").path) ?? ""
check(DropPolicy.isInside(realHomeSsh, roots: env.sensitiveRoots), "a file reached through a linked parent is still in the key folder")
eq(reason(one("known.txt", fixtures.appendingPathComponent("ssh-link/known.txt"))), "secret", "file via a symlinked parent of ~/.ssh refused")

// MARK: - CaptureRetention

print("CaptureRetention")
let now = 1_800_000_000_000
let hour = 3_600_000
func entry(_ id: String, ageH: Int, sent: Bool = false, keepUntilH: Int? = nil, valid: Bool = true) -> CaptureRetention.Entry {
    CaptureRetention.Entry(id: id, createdAt: now - ageH * hour, sent: sent, keepUntil: keepUntilH.map { now + $0 * hour }, valid: valid)
}
let swept = Set(CaptureRetention.sweep([
    entry("fresh", ageH: 23), entry("old", ageH: 25), entry("kept", ageH: 48, sent: true, keepUntilH: 72),
    entry("expired", ageH: 10, sent: true, keepUntilH: -1), entry("sentNoKeep", ageH: 1, sent: true),
    entry("tooOld", ageH: 24 * 8, sent: true, keepUntilH: 5), entry("junk", ageH: 0, valid: false), entry("future", ageH: -30),
], nowMs: now))
eq(swept, ["old", "expired", "sentNoKeep", "tooOld", "junk", "future"], "sweep picks exactly the expired ones")
eq(CaptureRetention.entry(id: "a", meta: ["origin": "drop", "createdAt": 1]).valid, false, "a non-capture meta is not valid")
eq(CaptureRetention.entry(id: "a", meta: nil).valid, false, "missing meta")
let e = CaptureRetention.entry(id: "a", meta: ["origin": "capture", "createdAt": 5, "sent": true, "keepUntil": 9])
check(e.valid && e.sent && e.keepUntil == 9 && e.createdAt == 5, "meta read")
check(CaptureRetention.keepAfterDiscard(sent: true, keep: "7d"), "sent + 7 days keeps")
check(!CaptureRetention.keepAfterDiscard(sent: false, keep: "7d"), "removed chip is deleted even with 7 days")
check(!CaptureRetention.keepAfterDiscard(sent: true, keep: "until-sent"), "until-sent deletes after sending")

// MARK: - CaptureGeometry

print("CaptureGeometry")
let px = CGSize(width: 2880, height: 1800)
eq(CaptureGeometry.pixels(fromPoints: CGRect(x: 10, y: 10, width: 200, height: 40), scale: 1, pixelSize: px), CGRect(x: 10, y: 10, width: 200, height: 40), "scale 1")
eq(CaptureGeometry.pixels(fromPoints: CGRect(x: 10, y: 10, width: 200, height: 40), scale: 2, pixelSize: px), CGRect(x: 20, y: 20, width: 400, height: 80), "scale 2")
eq(CaptureGeometry.pixels(fromPoints: CGRect(x: 10.4, y: 10.6, width: 100.2, height: 40), scale: 3, pixelSize: px), CGRect(x: 31, y: 31, width: 301, height: 121), "scale 3, outward whole pixels")
eq(CaptureGeometry.pixels(fromPoints: CGRect(x: 1400, y: 880, width: 200, height: 100), scale: 2, pixelSize: px), CGRect(x: 2800, y: 1760, width: 80, height: 40), "clamped at the edge")
eq(CaptureGeometry.pixels(fromPoints: CGRect(x: 5000, y: 5000, width: 10, height: 10), scale: 1, pixelSize: px), .zero, "outside → empty")
eq(CaptureGeometry.pixels(fromPoints: CGRect(x: 100, y: 100, width: -50, height: -20), scale: 1, pixelSize: px), CGRect(x: 50, y: 80, width: 50, height: 20), "negative size standardized")
let frame = CGRect(x: 20, y: 10, width: 720, height: 450)   // 2880×1800 drawn at a quarter
eq(CaptureGeometry.pixels(fromView: CGRect(x: 20, y: 10, width: 72, height: 45), imageFrame: frame, pixelSize: px), CGRect(x: 0, y: 0, width: 288, height: 180), "view → pixels")
eq(CaptureGeometry.pixels(fromView: CGRect(x: 0, y: 0, width: 40, height: 30), imageFrame: frame, pixelSize: px), CGRect(x: 0, y: 0, width: 80, height: 80), "view → pixels clamped at the picture")
let back = CaptureGeometry.view(fromPixels: CGRect(x: 288, y: 180, width: 288, height: 180), imageFrame: frame, pixelSize: px)
eq(back, CGRect(x: 92, y: 55, width: 72, height: 45), "pixels → view")
eq(CaptureGeometry.effectiveCrop(nil, pixelSize: px), CGRect(origin: .zero, size: px), "no crop = whole")
eq(CaptureGeometry.effectiveCrop(CGRect(x: 10, y: 10, width: 4, height: 400), pixelSize: px), CGRect(origin: .zero, size: px), "a sliver = whole")
eq(CaptureGeometry.effectiveCrop(CGRect(x: 100, y: 50, width: 3000, height: 100), pixelSize: px), CGRect(x: 100, y: 50, width: 2780, height: 100), "crop clamped")
let inCrop = CaptureGeometry.hiddenInCrop([CGRect(x: 90, y: 40, width: 30, height: 30), CGRect(x: 0, y: 0, width: 10, height: 10), CGRect(x: 150, y: 60, width: 10.5, height: 5)],
                                          crop: CGRect(x: 100, y: 50, width: 200, height: 100))
eq(inCrop, [CGRect(x: 0, y: 0, width: 20, height: 20), CGRect(x: 50, y: 10, width: 11, height: 5)], "hidden areas clamped to the crop and offset; outside ones dropped")
eq(CaptureGeometry.outputSize(for: CGSize(width: 5120, height: 2880)), CGSize(width: 2560, height: 1440), "6K → 2560 long edge")
eq(CaptureGeometry.outputSize(for: CGSize(width: 1800, height: 3000)), CGSize(width: 1536, height: 2560), "tall picture")
eq(CaptureGeometry.outputSize(for: CGSize(width: 1440, height: 900)), CGSize(width: 1440, height: 900), "small kept")
eq(CaptureGeometry.format(pngBytes: 4 * 1024 * 1024), .png, "4 MB PNG stays PNG")
eq(CaptureGeometry.format(pngBytes: 4 * 1024 * 1024 + 1), .jpeg, "over 4 MB → JPEG")
var cal = Calendar(identifier: .gregorian); cal.timeZone = TimeZone(identifier: "UTC")!
eq(CaptureGeometry.fileName(date: Date(timeIntervalSince1970: 1_766_400_000), format: .png, calendar: cal), "screen-2025-12-22-1040.png", "file name")
eq(CaptureGeometry.fileName(date: Date(timeIntervalSince1970: 1_766_400_000), format: .jpeg, calendar: cal), "screen-2025-12-22-1040.jpg", "jpeg file name")

print("CaptureSource")
eq(CaptureSource.cleanApp("Safari"), "Safari", "app name")
eq(CaptureSource.cleanApp("Sa\u{202E}irafs\u{200B}"), "Sairafs", "bidi and zero-width removed")
eq(CaptureSource.cleanApp(String(repeating: "A", count: 200))?.count ?? 0 <= 64, true, "≤ 64 characters")
eq(CaptureSource.cleanApp("   "), nil, "blank → none")
eq(CaptureSource.cleanApp(nil), nil, "nil")
eq(CaptureSource.header(kind: "window", app: "Safari", width: 1440, height: 900), "Safari window · 1440 × 900 · taken just now", "header")
eq(CaptureSource.header(kind: "display", app: "Safari", width: 3024, height: 1964), "Screen · 3024 × 1964 · taken just now", "display header ignores the app")
eq(CaptureSource.spoken(kind: "window", app: "Safari", width: 1440, height: 900), "Screen capture of Safari window, 1440 by 900", "VoiceOver label")

try? fm.removeItem(at: fixtures)
print(failed == 0 ? "✓ \(passed) passed" : "✗ \(failed) failed, \(passed) passed")
exit(failed == 0 ? 0 : 1)
