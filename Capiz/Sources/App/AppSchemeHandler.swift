import Foundation
import UniformTypeIdentifiers
import WebKit

/// Serves the bundled web UI from `hermes-studio://app/…` and routes `…/__proxy/…`
/// requests through `NetworkProxy`, so the page is a single origin with no CORS friction.
///
/// Capiz (security round):
/// - `__proxy/` answers only requests that carry the per-launch `X-HS-Proxy` header, which only the preload's
///   fetch/XHR wrappers add (sec-web-1). Element loads (`<script src>`, `<img>`, CSS `url()`, `<iframe>`, `<object>`,
///   media), workers, `sendBeacon`, navigations and a frame's own fetch cannot set it, so they get a 403 and a
///   `security proxy-nonce` line. Proxied responses carry `CSP: sandbox; default-src 'none'` and nosniff
///   (NetworkProxy), and the window never shows them as documents (MainWindowController).
/// - Bundled files: symlinks are resolved before the web-root test and only regular files are served (sec-build-6);
///   every file is checked against the build-time SHA-256 manifest (WebIntegrity, sec-local-8); HTML is served with
///   a path-scoped Content-Security-Policy header (scripts only from sidepanel.js, lib/, studio/, native/; images and
///   fonts only from assets/; no frames, workers or objects; `frame-ancestors 'none'`).
final class AppSchemeHandler: NSObject, WKURLSchemeHandler {
    static let scheme = AppOrigin.scheme
    static let host = AppOrigin.host
    static var origin: String { "\(scheme)://\(host)" }

    private let webRoot: URL
    private let proxy: NetworkProxy
    private let localFiles: LocalFileRegistry
    /// The Content-Security-Policy header every bundled HTML document is served with.
    let documentPolicy: String

    init(webRoot: URL, proxy: NetworkProxy, localFiles: LocalFileRegistry) {
        self.webRoot = webRoot.standardizedFileURL.resolvingSymlinksInPath()
        self.proxy = proxy
        self.localFiles = localFiles
        self.documentPolicy = Self.documentPolicy(webRoot: self.webRoot)
    }

    /// The page CSP (header form). Path-scoped: a proxied or user file can never be a script, style, image, font or
    /// frame of the app, even if it were served on the app's origin.
    static func documentPolicy(webRoot: URL) -> String {
        let o = origin
        let rootScripts = WebIntegrity.rootFiles(withExtensions: ["js", "mjs"], webRoot: webRoot).map { "\(o)/\($0)" }
        let rootStyles = WebIntegrity.rootFiles(withExtensions: ["css"], webRoot: webRoot).map { "\(o)/\($0)" }
        let folders = ["lib/", "studio/", "native/"].map { "\(o)/\($0)" }
        return [
            "default-src 'none'",
            "script-src " + (rootScripts + folders).joined(separator: " "),
            "style-src 'unsafe-inline' " + (rootStyles + folders).joined(separator: " "),
            "img-src \(o)/assets/ data: blob:",
            "font-src \(o)/assets/",
            "media-src blob:",
            "connect-src 'self' blob: data:",
            "worker-src 'none'",
            "child-src 'none'",
            "frame-src 'none'",
            "object-src 'none'",
            "manifest-src 'none'",
            "form-action 'none'",
            "base-uri 'none'",
            "frame-ancestors 'none'",
        ].joined(separator: "; ")
    }

    func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
        guard let url = urlSchemeTask.request.url else {
            urlSchemeTask.didFailWithError(URLError(.badURL))
            return
        }
        let path = url.path
        if path.hasPrefix("/__proxy/") {
            guard NetworkProxy.hasValidNonce(urlSchemeTask.request) else {
                let target = NetworkProxy.targetURL(fromProxyPath: path)
                SecurityLog.note("proxy-nonce", "refused \(urlSchemeTask.request.httpMethod ?? "GET") \(target.map { SecurityLog.target($0) } ?? "(unreadable target)") (no per-launch header: element load, frame, worker or navigation)")
                NetworkProxy.respondJSON(urlSchemeTask, status: 403, body: NetworkPolicy.blockedBody("This load can't use Capiz's network proxy."))
                return
            }
            proxy.start(urlSchemeTask)
            return
        }
        if path.hasPrefix("/__file/") {
            serveLocalFile(urlSchemeTask, token: String(path.dropFirst("/__file/".count)))
            return
        }
        serveBundled(urlSchemeTask, path: path)
    }

    func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {
        proxy.stop(urlSchemeTask)
    }

    // MARK: - Bundled assets

    private func serveBundled(_ task: WKURLSchemeTask, path rawPath: String) {
        var relative = rawPath.removingPercentEncoding ?? rawPath
        if relative.isEmpty || relative == "/" { relative = "/index.html" }
        guard !relative.contains("\0") else {
            respond(task, status: 400, body: Data("Bad request".utf8), mime: "text/plain")
            return
        }
        let rootPath = webRoot.path
        // sec-build-6: resolve symlinks first, then require the result to stay inside the (resolved) web root.
        var fileURL = webRoot.appendingPathComponent(String(relative.drop(while: { $0 == "/" }))).standardizedFileURL.resolvingSymlinksInPath()
        guard fileURL.path.hasPrefix(rootPath + "/") || fileURL.path == rootPath else {
            SecurityLog.note("integrity", "refused a path outside the web root")
            respond(task, status: 403, body: Data("Forbidden".utf8), mime: "text/plain")
            return
        }
        var st = stat()
        if lstat(fileURL.path, &st) == 0, (st.st_mode & S_IFMT) == S_IFDIR {
            fileURL = fileURL.appendingPathComponent("index.html")
        }
        guard lstat(fileURL.path, &st) == 0, (st.st_mode & S_IFMT) == S_IFREG, let data = try? Data(contentsOf: fileURL) else {
            respond(task, status: 404, body: Data("Not found: \(relative)".utf8), mime: "text/plain")
            return
        }
        let relativePath = String(fileURL.path.dropFirst(rootPath.count + 1))
        guard WebIntegrity.matches(relativePath: relativePath, data: data) else {
            SecurityLog.note("integrity", "refused \(relativePath): not the file that was built and signed")
            respond(task, status: 404, body: Data("Not found: \(relative)".utf8), mime: "text/plain")
            return
        }
        let mime = Self.mimeType(for: fileURL)
        respond(task, status: 200, body: data, mime: mime, policy: mime.hasPrefix("text/html") ? documentPolicy : nil)
    }

    private func serveLocalFile(_ task: WKURLSchemeTask, token: String) {
        guard let fileURL = localFiles.resolve(token: token), let data = try? Data(contentsOf: fileURL) else {
            respond(task, status: 404, body: Data("Not found".utf8), mime: "text/plain")
            return
        }
        // rev-guard-1: a chosen or attached file is shown, never run: script, style and page types are served as
        // plain text (nosniff then refuses them as <script>/<link>), and every response carries a sandbox CSP.
        respond(task, status: 200, body: data, mime: Self.localFileMimeType(for: fileURL), sandboxed: true)
    }

    /// The type a user file is served as through `__file/`: never one WebKit would run as app code.
    static func localFileMimeType(for url: URL) -> String {
        let mime = mimeType(for: url)
        let base = mime.components(separatedBy: ";").first?.trimmingCharacters(in: .whitespaces).lowercased() ?? ""
        let active: Set<String> = ["text/html", "text/javascript", "application/javascript", "text/css",
                                   "application/xhtml+xml", "application/wasm", "text/xml", "application/xml",
                                   "image/svg+xml"]
        return active.contains(base) ? "text/plain; charset=utf-8" : mime
    }

    private func respond(_ task: WKURLSchemeTask, status: Int, body: Data, mime: String, sandboxed: Bool = false, policy: String? = nil) {
        var headers = [
            "Content-Type": mime,
            "Content-Length": String(body.count),
            "Cache-Control": "no-cache",
            "X-Content-Type-Options": "nosniff",
            "Cross-Origin-Resource-Policy": "same-origin",
        ]
        if sandboxed { headers["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'; frame-ancestors 'none'" }
        else if let policy { headers["Content-Security-Policy"] = policy }
        let response = HTTPURLResponse(url: task.request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(response)
        task.didReceive(body)
        task.didFinish()
    }

    static func mimeType(for url: URL) -> String {
        switch url.pathExtension.lowercased() {
        case "html", "htm": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json", "map": return "application/json; charset=utf-8"
        case "svg": return "image/svg+xml"
        case "png": return "image/png"
        case "jpg", "jpeg": return "image/jpeg"
        case "gif": return "image/gif"
        case "webp": return "image/webp"
        case "ico": return "image/x-icon"
        case "woff2": return "font/woff2"
        case "woff": return "font/woff"
        case "ttf": return "font/ttf"
        case "otf": return "font/otf"
        case "webm": return "video/webm"
        case "mp4": return "video/mp4"
        case "mp3": return "audio/mpeg"
        case "wav": return "audio/wav"
        case "ogg": return "audio/ogg"
        case "wasm": return "application/wasm"
        case "txt", "md": return "text/plain; charset=utf-8"
        case "pdf": return "application/pdf"
        default:
            if let type = UTType(filenameExtension: url.pathExtension), let mime = type.preferredMIMEType { return mime }
            return "application/octet-stream"
        }
    }
}

/// Hands out opaque tokens for local files the user explicitly chose (dialog.openFiles) and for Capiz's own staged
/// attachments (AttachmentStore), so the page can preview them via `hermes-studio://app/__file/<token>` without broad
/// disk access. There is no bridge op that registers a path the page names (rev-guard-1); responses are sandboxed and
/// never typed as script or style (AppSchemeHandler.localFileMimeType).
final class LocalFileRegistry {
    /// id -> file URL. Tokens look like "<id>/<file name>"; only the id is looked up.
    private var files: [String: URL] = [:]

    func register(_ url: URL) -> String {
        let id = files.first(where: { $0.value == url })?.key ?? UUID().uuidString.lowercased()
        files[id] = url
        let name = url.lastPathComponent.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? "file"
        return "\(id)/\(name)"
    }

    func resolve(token: String) -> URL? {
        guard let id = token.split(separator: "/").first else { return nil }
        return files[String(id).lowercased()]
    }
}
