import Foundation

/// Capiz (Stage 2 integration, the notify contract): what a notification remembers and what a click on it opens.
///
/// `HSNative.call('notify', {title, body, id?, sessionId?, profile?, page?, params?})`:
/// - `sessionId` a chat id, `profile` an agent name, `page` a registered Capiz page id (e.g. `kanban`, `inbox`),
///   `params` a small JSON object of plain values (e.g. `{select: '<task id>'}`, `{select: '<profile>/<session>'}`).
/// - Only these routing fields go into the notification's `userInfo`, checked and bounded here (plain property-list
///   values, no nulls, short strings, a few keys), so nothing the page sends can bloat or break the notification.
/// - A click runs the UI command `open-page {page, params, profile}` when a page is set, else
///   `open-session {sessionId, profile}`; with neither it only brings the window forward. `params` also carries
///   `profile` (unless it names one itself), so a handler that passes `params` straight to the router keeps it.
///
/// Pure functions, no AppKit: the guard tests (`tests/stage2/f0fix/tests/swift`) compile and check this file.
enum NotifyRoute {
    static let maxSessionIdLength = 200
    static let maxNameLength = 64
    static let maxPageLength = 40
    static let maxParamKeys = 16
    static let maxParamKeyLength = 40
    static let maxParamStringLength = 400
    /// `params` as JSON at most this many bytes, else it is dropped (the page still opens).
    static let maxParamsBytes = 2048
    static let maxIdentifierLength = 200

    /// The `userInfo` for a `notify` body: only the valid routing fields.
    static func userInfo(from body: [String: Any]) -> [String: Any] {
        var info: [String: Any] = [:]
        if let session = sessionId(body["sessionId"]) { info["sessionId"] = session }
        if let profile = profileName(body["profile"]) { info["profile"] = profile }
        if let page = pageId(body["page"]) {
            info["page"] = page
            if let params = params(body["params"]), !params.isEmpty { info["params"] = params }
        }
        return info
    }

    /// The UI command a click on a notification with this `userInfo` runs, or nil when there is nothing to open.
    static func command(for userInfo: [AnyHashable: Any]) -> (name: String, payload: [String: Any])? {
        let profile = profileName(userInfo["profile"])
        if let page = pageId(userInfo["page"]) {
            var params = params(userInfo["params"]) ?? [:]
            if let profile, params["profile"] == nil { params["profile"] = profile }
            var payload: [String: Any] = ["page": page, "params": params]
            if let profile { payload["profile"] = profile }
            return ("open-page", payload)
        }
        if let session = sessionId(userInfo["sessionId"]) {
            var payload: [String: Any] = ["sessionId": session]
            if let profile { payload["profile"] = profile }
            return ("open-session", payload)
        }
        return nil
    }

    /// The request identifier: the page's id when it is a short plain string, else nil (a fresh UUID is used).
    static func identifier(_ value: Any?) -> String? {
        guard let text = value as? String, !text.isEmpty, text.count <= maxIdentifierLength, !hasControl(text) else { return nil }
        return text
    }

    // MARK: - Field checks

    static func sessionId(_ value: Any?) -> String? {
        guard let text = (value as? String)?.trimmingCharacters(in: .whitespaces), !text.isEmpty,
              text.count <= maxSessionIdLength, !hasControl(text) else { return nil }
        return text
    }

    /// Agent (profile) names: letters, digits, `.`, `_`, `-`, not starting with a dot (Hermes' own names are narrower).
    static func profileName(_ value: Any?) -> String? {
        guard let text = (value as? String)?.trimmingCharacters(in: .whitespaces), !text.isEmpty,
              text.count <= maxNameLength, !text.hasPrefix("."),
              text.unicodeScalars.allSatisfy({ isASCIIAlnum($0) || "._-".unicodeScalars.contains($0) }) else { return nil }
        return text
    }

    /// Capiz page ids: lower-case letters, digits and `-`/`_`, starting with a letter (so no `_dev` pages).
    static func pageId(_ value: Any?) -> String? {
        guard let text = value as? String, !text.isEmpty, text.count <= maxPageLength,
              let first = text.unicodeScalars.first, ("a"..."z").contains(first),
              text.unicodeScalars.allSatisfy({ ("a"..."z").contains($0) || ("0"..."9").contains($0) || $0 == "-" || $0 == "_" }) else { return nil }
        return text
    }

    /// A small object of plain values: string keys (letter first, then letters, digits, `_`), values a string, a
    /// number or a boolean. Other entries are left out; too many keys or too many bytes drop the whole object.
    static func params(_ value: Any?) -> [String: Any]? {
        guard let object = value as? [String: Any] else {
            if let bridged = value as? [AnyHashable: Any] {
                var copy: [String: Any] = [:]
                for (key, item) in bridged { if let key = key as? String { copy[key] = item } }
                return params(copy)
            }
            return nil
        }
        guard object.count <= maxParamKeys * 2 else { return nil }
        var out: [String: Any] = [:]
        for (key, item) in object {
            guard isParamKey(key) else { continue }
            if let number = item as? NSNumber {
                // NSNumber covers Bool too; keep booleans as booleans and finite numbers only.
                if CFGetTypeID(number) == CFBooleanGetTypeID() { out[key] = number.boolValue }
                else if number.doubleValue.isFinite { out[key] = number }
            } else if let text = item as? String {
                guard text.count <= maxParamStringLength, !hasControl(text) else { continue }
                out[key] = text
            }
        }
        guard out.count <= maxParamKeys else { return nil }
        if let data = try? JSONSerialization.data(withJSONObject: out), data.count > maxParamsBytes { return nil }
        return out
    }

    private static func isParamKey(_ key: String) -> Bool {
        guard !key.isEmpty, key.count <= maxParamKeyLength, let first = key.unicodeScalars.first, isASCIILetter(first) else { return false }
        return key.unicodeScalars.allSatisfy { isASCIIAlnum($0) || $0 == "_" }
    }

    private static func isASCIILetter(_ scalar: Unicode.Scalar) -> Bool { ("a"..."z").contains(scalar) || ("A"..."Z").contains(scalar) }
    private static func isASCIIAlnum(_ scalar: Unicode.Scalar) -> Bool { isASCIILetter(scalar) || ("0"..."9").contains(scalar) }
    private static func hasControl(_ text: String) -> Bool {
        text.unicodeScalars.contains { $0.value < 0x20 || $0.value == 0x7F || (0x2028...0x2029).contains($0.value) }
    }
}
