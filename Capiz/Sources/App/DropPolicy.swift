import Foundation

/// Capiz (Stage 3, N3; EXTRAS §E5.2, DESIGN-3 §9.5): what a dropped (or pasted, or chosen) item may be. Pure
/// rules only (no disk, no AppKit), unit-tested in `tests/stage3/s3-native3/tests/swift`. `DropIntake` applies them to
/// real files through one descriptor per item.
///
/// - Type by content (magic bytes), and the name must agree: an image name needs image content, a PDF name a PDF
///   header, an Office name a ZIP container, a text name text (no NUL bytes). Programs (Mach-O, fat, ELF, PE) are refused
///   whatever their name; scripts are attached as text and never run.
/// - Never attached: links and aliases, apps and packages, files that usually hold keys, anything in a folder that holds
///   keys (or in a Hermes home), iCloud files that are not downloaded, unknown types, oversized or too many items.
/// - Names Hermes sees are cleaned (`storedName`): one path component, no hidden or reordering characters.
enum DropPolicy {
    // MARK: - Caps (EXTRAS §E5.2, §E5.8)

    static let imageMaxBytes = 20 * 1024 * 1024
    static let fileMaxBytes = 25 * 1024 * 1024
    static let maxItems = 10
    static let maxDropBytes = 60 * 1024 * 1024
    static let maxImages = 6
    /// Bytes read for the content check.
    static let headBytes = 8192

    // MARK: - Kinds and reasons

    enum Kind: String { case image, file }

    /// Refusal reason codes (the page words them; EXTRAS §E5.2). `folder` carries a one-time list offer; `room` is a
    /// file dropped on a room (DESIGN-3 §9.5: rooms take text only for now).
    enum Reason: String {
        case link, package, program, secret, icloud, tooLarge = "too_large", count, type, unreadable, folder, room
    }

    /// What the content looks like (first bytes only).
    enum Content: Equatable {
        case png, jpeg, gif, webp, heif, pdf, zip, rtf, program, bookmark, text, binary
    }

    // MARK: - Types by name

    /// Image extensions → their MIME type (the content decides the final type among images).
    static let imageExtensions: [String: String] = [
        "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp",
        "heic": "image/heic", "heif": "image/heif",
    ]

    /// Text-like names attached as text (HTML and XML as plain text; scripts as text, never run).
    static let textExtensions: Set<String> = [
        "txt", "md", "markdown", "csv", "tsv", "json", "yaml", "yml", "toml", "xml", "html", "htm", "log",
        "py", "js", "mjs", "ts", "tsx", "swift", "go", "rs", "c", "h", "cpp", "java", "rb", "sh", "zsh", "sql", "css",
    ]

    /// Document names with a binary container.
    static let documentExtensions: [String: (mime: String, content: Content)] = [
        "pdf": ("application/pdf", .pdf),
        "rtf": ("application/rtf", .rtf),
        "docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", .zip),
        "xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", .zip),
        "pptx": ("application/vnd.openxmlformats-officedocument.presentationml.presentation", .zip),
    ]

    /// Apps, installers, bundles and other packages (refused even as flat files, e.g. a `.pkg`).
    static let packageExtensions: Set<String> = [
        "app", "pkg", "mpkg", "bundle", "framework", "plugin", "kext", "xpc", "appex", "prefpane", "saver", "workflow",
        "action", "scptd", "systemextension", "qlgenerator", "mdimporter", "osax", "service", "dext", "driver",
        "photoslibrary", "musiclibrary", "keychain", "rtfd", "pages", "numbers",
    ]

    static func ext(_ name: String) -> String { (name as NSString).pathExtension.lowercased() }

    static func mimeForText(_ ext: String) -> String {
        switch ext {
        case "md", "markdown": return "text/markdown"
        case "csv": return "text/csv"
        case "tsv": return "text/tab-separated-values"
        case "json": return "application/json"
        default: return "text/plain"   // html/htm/xml too: attached as text, never rendered
        }
    }

    /// The kind a name promises (nil = Capiz doesn't attach this type).
    static func kindByName(_ name: String) -> Kind? {
        let e = ext(name)
        if imageExtensions[e] != nil { return .image }
        if textExtensions.contains(e) || documentExtensions[e] != nil { return .file }
        return nil
    }

    static func maxBytes(for kind: Kind) -> Int { kind == .image ? imageMaxBytes : fileMaxBytes }

    // MARK: - Secrets and sensitive places

    /// Names that usually hold keys or passwords (no override; EXTRAS §E5.2).
    static func isSecretName(_ rawName: String) -> Bool {
        let name = rawName.lowercased()
        if name == ".env" || name.hasPrefix(".env.") { return true }
        if [".netrc", ".npmrc", ".pypirc", "auth.json"].contains(name) { return true }
        if name.hasPrefix("credentials") { return true }
        if name.hasPrefix("id_rsa") || name.hasPrefix("id_ed25519") || name.hasPrefix("id_ecdsa") || name.hasPrefix("id_dsa") { return true }
        if name.contains(".keychain") { return true }
        for suffix in [".pem", ".key", ".p12", ".pfx"] where name.hasSuffix(suffix) { return true }
        return false
    }

    /// Folders whose contents are never attached, given the home folder and the Hermes homes in use (the configured
    /// home, `~/.hermes`, every served agent's home). Paths are compared after `realpath` by the caller.
    static func sensitiveRoots(home: String, hermesHomes: [String]) -> [String] {
        let h = home.hasSuffix("/") ? String(home.dropLast()) : home
        var roots = ["\(h)/.ssh", "\(h)/.gnupg", "\(h)/.aws", "\(h)/.config/gcloud", "\(h)/Library/Keychains", "\(h)/.hermes"]
        roots.append(contentsOf: hermesHomes)
        var seen = Set<String>()
        return roots.compactMap { raw in
            var r = raw
            while r.count > 1, r.hasSuffix("/") { r.removeLast() }
            guard r.hasPrefix("/"), r.count > 1, seen.insert(r).inserted else { return nil }
            return r
        }
    }

    /// True when `path` is one of `roots` or inside one (whole path components only).
    static func isInside(_ path: String, roots: [String]) -> Bool {
        roots.contains { root in path == root || path.hasPrefix(root + "/") }
    }

    // MARK: - Content (magic bytes)

    static func content(_ head: [UInt8]) -> Content {
        func starts(_ bytes: [UInt8], at offset: Int = 0) -> Bool {
            head.count >= offset + bytes.count && Array(head[offset..<offset + bytes.count]) == bytes
        }
        if isProgram(head) { return .program }
        if starts([0x62, 0x6F, 0x6F, 0x6B, 0, 0, 0, 0, 0x6D, 0x61, 0x72, 0x6B]) { return .bookmark }   // "book\0\0\0\0mark": a Finder alias
        if starts([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) { return .png }
        if starts([0xFF, 0xD8, 0xFF]) { return .jpeg }
        if starts(Array("GIF87a".utf8)) || starts(Array("GIF89a".utf8)) { return .gif }
        if starts(Array("RIFF".utf8)), starts(Array("WEBP".utf8), at: 8) { return .webp }
        if starts(Array("ftyp".utf8), at: 4), head.count >= 12 {
            let brand = String(decoding: head[8..<12], as: UTF8.self)
            if ["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1"].contains(brand) { return .heif }
        }
        if starts([0x50, 0x4B, 0x03, 0x04]) { return .zip }
        if starts(Array("{\\rtf".utf8)) { return .rtf }
        // A PDF header may follow a little junk (at most 1 KB, as readers allow).
        let pdf = Array("%PDF-".utf8)
        let limit = min(head.count, 1024)
        if limit >= pdf.count {
            for i in 0...(limit - pdf.count) where head[i] == 0x25 && Array(head[i..<i + pdf.count]) == pdf { return .pdf }
        }
        return looksLikeText(head) ? .text : .binary
    }

    /// Mach-O (32/64-bit, both byte orders), fat/universal binaries (also Java class files, same magic), ELF, and PE
    /// (an `MZ` header whose `e_lfanew` points at `PE\0\0`, or `MZ` with NUL bytes).
    static func isProgram(_ head: [UInt8]) -> Bool {
        guard head.count >= 4 else { return false }
        let magic = UInt32(head[0]) << 24 | UInt32(head[1]) << 16 | UInt32(head[2]) << 8 | UInt32(head[3])
        let programs: Set<UInt32> = [0xFEEDFACE, 0xFEEDFACF, 0xCEFAEDFE, 0xCFFAEDFE, 0xCAFEBABE, 0xBEBAFECA, 0xCAFEBABF, 0xBFBAFECA, 0x7F454C46]
        if programs.contains(magic) { return true }
        if head[0] == 0x4D, head[1] == 0x5A {   // "MZ"
            if head.count >= 0x40 {
                let offset = Int(head[0x3C]) | Int(head[0x3D]) << 8 | Int(head[0x3E]) << 16 | Int(head[0x3F]) << 24
                if offset >= 0x40, offset + 4 <= head.count, head[offset] == 0x50, head[offset + 1] == 0x45, head[offset + 2] == 0, head[offset + 3] == 0 {
                    return true
                }
            }
            return head.contains(0)
        }
        return false
    }

    /// Text: no NUL bytes in the sample (UTF-16 with a byte-order mark is text too).
    static func looksLikeText(_ head: [UInt8]) -> Bool {
        if head.count >= 2, (head[0] == 0xFF && head[1] == 0xFE) || (head[0] == 0xFE && head[1] == 0xFF) { return true }
        return !head.contains(0)
    }

    static func imageMime(_ content: Content) -> String? {
        switch content {
        case .png: return "image/png"
        case .jpeg: return "image/jpeg"
        case .gif: return "image/gif"
        case .webp: return "image/webp"
        case .heif: return "image/heic"
        default: return nil
        }
    }

    // MARK: - Decisions

    /// What `lstat` (and the name) already decide, before anything is opened. nil = go on to open and read.
    /// N3S-2: a regular file with more than one hard link (`st_nlink > 1`) is refused as `link`: its other names may sit
    /// in a folder that holds keys, and the place checks only ever see the name that was dropped.
    static func decideBeforeOpen(name: String, isSymlink: Bool, isDirectory: Bool, isRegular: Bool, isPackage: Bool,
                                 dataless: Bool, size: Int64, inSensitivePlace: Bool, linkCount: Int = 1) -> Reason? {
        if isSymlink { return .link }
        if isDirectory {
            if isPackage || packageExtensions.contains(ext(name)) { return .package }
            return inSensitivePlace ? .secret : .folder
        }
        guard isRegular else { return .unreadable }
        if inSensitivePlace || isSecretName(name) { return .secret }
        if linkCount > 1 { return .link }
        if isPackage || packageExtensions.contains(ext(name)) { return .package }
        if dataless { return .icloud }
        guard let kind = kindByName(name) else { return .type }
        if size > Int64(maxBytes(for: kind)) { return .tooLarge }
        return nil
    }

    /// The content check after reading the first bytes: the kind and MIME type to store, or the reason it is refused.
    static func decideContent(name: String, head: [UInt8]) -> (kind: Kind, mime: String)? {
        decide(name: name, head: head).accepted
    }

    static func decide(name: String, head: [UInt8]) -> (accepted: (kind: Kind, mime: String)?, reason: Reason?) {
        let found = content(head)
        if found == .program { return (nil, .program) }
        if found == .bookmark { return (nil, .link) }
        let e = ext(name)
        if imageExtensions[e] != nil {
            // Any image content under any image name is fine (the content decides the type); anything else is not.
            guard let mime = imageMime(found) else { return (nil, .type) }
            return ((.image, mime), nil)
        }
        if let doc = documentExtensions[e] {
            return found == doc.content ? ((.file, doc.mime), nil) : (nil, .type)
        }
        if textExtensions.contains(e) {
            return found == .text ? ((.file, mimeForText(e)), nil) : (nil, .type)
        }
        return (nil, .type)
    }

    /// Per-drop caps, applied in order: at most `maxItems` items, `maxImages` images and `maxDropBytes` in all; extra
    /// items are refused with `count`. Returns which of the candidates fit.
    static func fits(kind: Kind, size: Int64, accepted: inout (items: Int, images: Int, bytes: Int64)) -> Bool {
        if accepted.items >= maxItems { return false }
        if kind == .image && accepted.images >= maxImages { return false }
        if accepted.bytes + size > Int64(maxDropBytes) { return false }
        accepted.items += 1
        if kind == .image { accepted.images += 1 }
        accepted.bytes += size
        return true
    }

    // MARK: - Names

    /// A single path component as the attachments store keeps it: no separators, no leading dots (so it can't collide
    /// with `.meta.json`), no control characters, at most 180 characters (`AttachmentStore.safeName` uses this).
    static func safeComponent(_ raw: String?) -> String {
        var name = (raw ?? "").components(separatedBy: CharacterSet(charactersIn: "/\\:").union(.controlCharacters)).joined(separator: "_")
        name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        while name.hasPrefix(".") { name.removeFirst() }
        if name.count > 180 {
            let ext = (name as NSString).pathExtension
            let stem = String((name as NSString).deletingPathExtension.prefix(ext.isEmpty ? 180 : max(1, 179 - ext.count)))
            name = ext.isEmpty ? stem : "\(stem).\(ext)"
        }
        return name.isEmpty ? "file" : name
    }

    /// N3S-1: the name re-encoded picture bytes are sent under, with an extension that matches them (`IMG_1.HEIC` +
    /// image/jpeg → `IMG_1.jpg`); Hermes takes the image type from the name first (`image.attach_bytes` filename hint).
    static func encodedName(_ name: String, mime: String) -> String {
        let wanted: [String]
        switch mime {
        case "image/png": wanted = ["png"]
        case "image/jpeg": wanted = ["jpg", "jpeg"]
        default: return name
        }
        if wanted.contains(ext(name)) { return name }
        let stem = (name as NSString).deletingPathExtension
        return "\(stem.isEmpty ? "image" : stem).\(wanted[0])"
    }

    /// The name a dropped item is stored and sent under: hidden and reordering characters removed (DisplayText, by
    /// Unicode property), then one safe path component. Idempotent, so the store's own check accepts it.
    static func storedName(_ raw: String) -> String {
        safeComponent(DisplayText.singleLine(raw))
    }

    /// The name shown in a refusal (cleaned, at most 80 characters; never a path).
    static func shownName(_ raw: String) -> String {
        let cleaned = DisplayText.singleLine((raw as NSString).lastPathComponent).trimmingCharacters(in: .whitespaces)
        let capped = cleaned.count > 80 ? String(cleaned.prefix(79)) + "…" : cleaned
        return capped.isEmpty ? "item" : capped
    }
}
