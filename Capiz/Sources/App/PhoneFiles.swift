import CryptoKit
import Foundation

/// The files of the page on the phone. There is nothing secret in them, they are the same for everybody who has Capiz. All the same only those are given
/// that the page of "Chat" needs, only by a name that stands in the list compiled into Capiz, and only if they are still what was built.
struct PhoneFiles {
    static let page = "studio/pages/local-chat/phone.html", icon = "assets/brand/phone-icon.png"
    private static let types = ["html": "text/html; charset=utf-8", "mjs": "text/javascript; charset=utf-8", "js": "text/javascript; charset=utf-8",
                                "css": "text/css; charset=utf-8", "svg": "image/svg+xml", "png": "image/png", "woff2": "font/woff2"]

    let root: URL
    let names: Set<String>
    let matches: (String, Data) -> Bool
    /// Stands in front of every address: "/a" and some letters that change with the files. So the phone can keep them, and never mixes two versions.
    let prefix: String

    /// `manifest`: name → SHA-256.
    init(root: URL, manifest: [String: String], matches: @escaping (String, Data) -> Bool) {
        self.root = root.standardizedFileURL.resolvingSymlinksInPath()
        self.matches = matches
        names = Set(manifest.keys.filter(PhoneFiles.isAllowed))
        let all = names.sorted().map { "\($0) \(manifest[$0] ?? "")" }.joined(separator: "\n")
        prefix = "/a" + SHA256.hash(data: Data(all.utf8)).prefix(8).map { String(format: "%02x", $0) }.joined() + "/"
    }

    /// The page and what it is made of. No other page, nothing of the other sections.
    static func isAllowed(_ name: String) -> Bool {
        let parts = name.split(separator: "/", omittingEmptySubsequences: false).map(String.init), kind = (name as NSString).pathExtension
        guard types[kind] != nil, PhoneHTTP.isPath("/" + name) else { return false }
        if kind == "html" { return name == page }
        switch parts[0] {
        case "studio": return parts.count == 2 || (parts[1] == "pages" && parts.count > 3 && parts[2] == "local-chat")
        case "lib", "assets": return true
        case "native": return kind == "css"
        default: return parts.count == 1 && kind == "css"
        }
    }

    var start: String { prefix + PhoneFiles.page }

    func answer(_ path: String) -> PhoneAnswer {
        if path == "/" { return PhoneAnswer(status: 302, type: "text/plain", more: ["Location": start]) }
        if ["/apple-touch-icon.png", "/apple-touch-icon-precomposed.png"].contains(path) { return file(PhoneFiles.icon, stays: false) }
        // The icon on the Home Screen was made with an older Capiz.
        if path.hasSuffix("/" + PhoneFiles.page), !path.hasPrefix(prefix), path.hasPrefix("/a") { return PhoneAnswer(status: 302, type: "text/plain", more: ["Location": start]) }
        guard path.hasPrefix(prefix) else { return .error("not_found", 404) }
        return file(String(path.dropFirst(prefix.count)), stays: true)
    }

    private func file(_ name: String, stays: Bool) -> PhoneAnswer {
        guard names.contains(name), let type = PhoneFiles.types[(name as NSString).pathExtension] else { return .error("not_found", 404) }
        let url = root.appendingPathComponent(name).standardizedFileURL.resolvingSymlinksInPath()
        var about = stat()
        guard url.path == root.path + "/" + name, lstat(url.path, &about) == 0, (about.st_mode & S_IFMT) == S_IFREG, let data = try? Data(contentsOf: url) else {
            return .error("not_found", 404)
        }
        guard matches(name, data) else {
            SecurityLog.note("integrity", "refused \(name) for the phone: not the file that was built and signed")
            return .error("not_found", 404)
        }
        // The page itself is asked for each time: it names the files that count now.
        return PhoneAnswer(type: type, body: data, stays: stays && name != PhoneFiles.page)
    }
}
