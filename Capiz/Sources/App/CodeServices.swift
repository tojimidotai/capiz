import Foundation

/// Servers that the agent started under a name and that go on by themselves. They belong to omp's helper program, so they outlive the
/// session and Capiz, and only omp can list and end them. What omp prints is read tolerantly: an entry that is not understood is left out.
final class CodeServices {
    /// How omp is started for this: the same folders as for a session, no key. `neutral`: the empty folder in which it is launched.
    struct Seat { var program: URL; var neutral: URL; var environment: [String: String] }

    private let runner: CodeRunning, lock = NSLock()
    /// omp's own ids of the servers that were listed, by folder and name. By a name alone omp also ends one of another project, if that is the only one left.
    private var ids: [String: String] = [:]
    init(runner: CodeRunning) { self.runner = runner }

    /// Empty also when there is no omp or it does not answer. `project` is left out, `CodeCenter` knows it.
    func list(_ seat: Seat) async -> [CodeService] {
        let result = await run(["ps", "--all", "--json"], seat, seconds: 10)
        let found = result.timedOut || result.cut ? [] : Self.read(result.output)
        lock.withLock { for (service, id) in found { ids[service.folder + "\n" + service.name] = id } }
        return found.map(\.service)
    }

    /// `folder` as `list` gave it.
    func stop(_ name: String, folder: String, _ seat: Seat) async -> Bool {
        let path = folder == "~" || folder.hasPrefix("~/") ? NSHomeDirectory() + folder.dropFirst() : folder
        guard CodeField.name.accepts(name), !Self.isOmps(name), path.hasPrefix("/"), !path.utf8.contains(0) else { return false }
        let id = lock.withLock { ids[folder + "\n" + name] }
        return await run(["ps", "stop", id ?? name, "--dir=" + path], seat, seconds: 20).status == 0
    }

    private func run(_ arguments: [String], _ seat: Seat, seconds: Double) async -> CodeJobResult {
        await runner.run(CodeJob(program: seat.program, arguments: arguments, folder: seat.neutral, environment: seat.environment, byteLimit: 4 << 20, seconds: seconds))
    }

    // MARK: - What omp prints

    private static func read(_ output: Data) -> [(service: CodeService, id: String?)] {
        var file = object(output)
        // Warnings come through the same pipe, before or after it.
        if file == nil, let key = output.range(of: Data("\"reports\"".utf8)), let start = output[..<key.lowerBound].lastIndex(of: UInt8(ascii: "{")),
           let end = output.lastIndex(of: UInt8(ascii: "}")), start < end { file = object(Data(output[start...end])) }
        var out: [(service: CodeService, id: String?)] = []
        for report in list(file?["reports"]) {
            for unit in list(report["units"]) where out.count < 100 {
                guard let service = service(unit), !out.contains(where: { $0.service.name == service.name && $0.service.folder == service.folder }) else { continue }
                out.append((service, (unit["id"] as? String).flatMap { CodeField.name.accepts($0) ? $0 : nil }))
            }
        }
        return out
    }

    private static func object(_ data: Data) -> [String: Any]? { (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] }
    private static func list(_ value: Any?) -> [[String: Any]] { (value as? [Any] ?? []).compactMap { $0 as? [String: Any] } }

    /// omp's own ones, for example its browser.
    private static func isOmps(_ key: String) -> Bool { key.hasPrefix("omp.") }

    private static func service(_ unit: [String: Any]) -> CodeService? {
        let key = unit["key"] as? String ?? "", label = unit["label"] as? String ?? ""
        guard !isOmps(key), !isOmps(label), unit["kind"] as? String == "proc",      // every other kind is a helper of omp
              let scope = unit["scope"] as? [String: Any], scope["kind"] as? String == "project",
              let folder = scope["dir"] as? String, folder.hasPrefix("/"), folder.utf8.count <= CodeLimit.path,
              let name = [key, label].first(where: { CodeField.name.accepts($0) }) else { return nil }
        let state: CodeService.State
        switch unit["state"] as? String {
        case "starting": state = .starting
        case "ready", "running": state = .running
        case "failed": state = .failed
        default: return nil         // it has ended
        }
        return CodeService(name: name, folder: (folder as NSString).abbreviatingWithTildeInPath, state: state, since: time(unit["startedAt"]))
    }

    /// Milliseconds, seconds or a date as text.
    private static func time(_ value: Any?) -> Int64? {
        if let text = value as? String {
            let reader = ISO8601DateFormatter()
            for options: ISO8601DateFormatter.Options in [[.withInternetDateTime, .withFractionalSeconds], .withInternetDateTime] {
                reader.formatOptions = options
                if let date = reader.date(from: text) { return Int64(date.timeIntervalSince1970 * 1_000) }
            }
            return nil
        }
        guard let number = CodeField.number(value), (1...100_000_000_000_000).contains(number) else { return nil }
        return Int64(number < 100_000_000_000 ? number * 1_000 : number)
    }
}
