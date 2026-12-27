import Foundation

/// The `setup.*` commands of the page. What comes in is not trusted: only the commands and keys of `SetupRule`, only so many bytes, and a real click
/// where something is loaded, removed or switched. A model is named by its id in Capiz's own list; nothing here takes an address, a size or a path.
/// What goes out is the whole state, what a search found, or exactly one code of `SetupErrorCode`.
final class SetupBridge {
    typealias Body = [String: Any]
    typealias Reply = (Any?, String?) -> Void

    private let center: SetupCenter
    var readOnly: () -> Bool = { ReadOnlyGuard.isEnabled }
    /// One real click counts for one thing.
    var takeClick: () -> Bool = { UserIntent.takeActivation(10) }

    init(center: SetupCenter) { self.center = center }

    /// For `NativeBridge.extraHandlers`, which only the page itself in the main window reaches.
    var handlers: [String: (_ body: Body, _ reply: @escaping Reply) -> Void] {
        Dictionary(uniqueKeysWithValues: SetupRule.all.keys.map { name in (name, { [weak self] body, reply in
            guard let self else { reply(nil, SetupErrorCode.not_now.rawValue); return }
            self.handle(name, body, reply)
        }) })
    }

    func handle(_ command: String, _ body: Body, _ reply: @escaping Reply) {
        do {
            if readOnly() && command != "setup.get" { throw SetupError(.not_now) }
            guard let rule = SetupRule.all[command], SetupBridge.isSmall(body), rule.accepts(body) else { throw SetupError(.bad_request) }
            // Now, not in the task: a click belongs to the command that came right after it.
            if rule.click, !takeClick() { throw SetupError(.need_click) }
        } catch { refuse(command, error, reply); return }
        Task { @MainActor in
            do {
                let found = try await run(command, body)
                reply(found?.json ?? center.state().json, nil)
            } catch { refuse(command, error, reply) }
        }
    }

    /// A log line has the command and the code, never a value.
    private func refuse(_ command: String, _ error: Error, _ reply: Reply) {
        let code = (error as? SetupError)?.code ?? .not_now
        if code == .bad_request || code == .need_click { SecurityLog.note("setup", "\(command) refused: \(code.rawValue)") }
        else { Log.info("setup: \(command) refused, \(code.rawValue)") }
        reply(nil, code.rawValue)
    }

    private static func isSmall(_ body: Body) -> Bool {
        guard JSONSerialization.isValidJSONObject(body), let data = try? JSONSerialization.data(withJSONObject: body) else { return false }
        return data.count <= SetupLimit.request
    }

    /// nil: the state is the answer.
    @MainActor private func run(_ command: String, _ body: Body) async throws -> SetupFound? {
        let model = body["model"] as? String
        // These can begin a set-up, and that depends on whether the oMLX app answers now.
        if ["setup.start", "setup.resume", "setup.model.get", "setup.engine.update"].contains(command) { await center.lookForApp() }
        switch command {
        case "setup.get": break
        case "setup.start": try center.start(SetupGoal(rawValue: body["goal"] as? String ?? "") ?? .chat, model: model)
        case "setup.stop": center.stop()
        case "setup.resume": try center.resume()
        case "setup.cancel": try await center.cancel()
        case "setup.model.get": try center.get(model ?? "")
        case "setup.model.remove": try await center.remove(model ?? "")
        case "setup.engine.start": try await center.startEngine()
        case "setup.engine.update": try center.updateEngine()
        case "setup.engine.remove": try await center.removeEngine()
        case "setup.use": try await center.use(body["engine"] as? String == "own" ? .own : .app)
        case "setup.other.look": return await center.lookForOthers(CodeField.int(body["port"]))
        case "setup.other.use": try await center.useOther(CodeField.int(body["port"]) ?? 0, context: CodeField.int(body["context"]))
        case "setup.other.forget": try center.forgetOther()
        default: throw SetupError(.bad_request)
        }
        return nil
    }
}
