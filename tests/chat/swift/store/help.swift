import Foundation

let canary = "canary/key+0000-of-the-test"
let noSpace: ChatError? = ChatError(.no_space)
private var made = 0

/// An empty data folder.
func newData() -> URL {
    made += 1
    let url = Kit.work.appendingPathComponent("data-\(made)")
    try! FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
    return url
}
/// The store as Capiz makes it at its start.
func open(_ data: URL) -> ChatStore { ChatStore(data: data, withoutKey: { $0.replacingOccurrences(of: canary, with: "[key]") }) }

extension ChatStore {
    func new(window: Bool = false) -> String {
        guard case .success(let chat) = create(window: window) else { print("✗ no chat"); exit(1) }
        return chat.id
    }
    /// A question below the visible end, or below `parent`.
    @discardableResult func ask(_ chat: String, _ text: String, below parent: String?? = nil, at: Int64 = 1_000, files: [ChatSentFile]? = nil) -> String {
        let id = nextMessage(chat)
        append(ChatMessage(id: id, parent: parent ?? self.chat(chat)?.leaf, role: .user, at: at, text: text, day: "Friday, 25 December 2026", files: files), chat: chat)
        return id
    }
    @discardableResult func reply(_ chat: String, _ text: String, below parent: String? = nil, at: Int64 = 2_000, end: ChatEnd? = .done) -> String {
        let id = nextMessage(chat)
        append(ChatMessage(id: id, parent: parent ?? self.chat(chat)?.leaf, role: .model, at: at, text: text, model: "qwen", end: end), chat: chat)
        return id
    }
    func texts(_ chat: String) -> [String] { path(chat, to: nil).map(\.text) }
    func place(_ chat: String, _ file: String) -> URL { folder.appendingPathComponent("chats/\(chat)/\(file)") }
}

func bytes(_ url: URL) -> Data { (try? Data(contentsOf: url)) ?? Data() }
func object(_ url: URL) -> [String: Any] { (try? JSONSerialization.jsonObject(with: bytes(url))) as? [String: Any] ?? [:] }
func put(_ value: Any, _ url: URL) { try! JSONSerialization.data(withJSONObject: value).write(to: url) }
func isThere(_ url: URL) -> Bool { var info = stat(); return lstat(url.path, &info) == 0 }
func rights(_ url: URL) -> Int { var info = stat(); return lstat(url.path, &info) == 0 ? Int(info.st_mode & 0o777) : -1 }
func everything(_ folder: URL) -> [URL] { (FileManager.default.enumerator(at: folder, includingPropertiesForKeys: nil)?.allObjects as? [URL]) ?? [] }

/// As on a full disk: no file can become longer than this.
func withFull<T>(_ size: Int, _ body: () -> T) -> T {
    signal(SIGXFSZ, SIG_IGN)
    var old = rlimit()
    getrlimit(RLIMIT_FSIZE, &old)
    var new = old
    new.rlim_cur = rlim_t(size)
    setrlimit(RLIMIT_FSIZE, &new)
    defer { setrlimit(RLIMIT_FSIZE, &old) }
    return body()
}
