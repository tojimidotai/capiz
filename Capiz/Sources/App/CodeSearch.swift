import Foundation

/// Looks through what was said in all sessions: the owner's requests and the answers. On the main thread like the store, so it stops after a
/// short time and says that there is more.
enum CodeSearch {
    private static let seconds = 0.3, page = 50

    static func find(_ text: String, in store: CodeStoring) -> CodeFindings {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines), clock = ProcessInfo.processInfo, end = clock.systemUptime + seconds
        var found = CodeFindings(hits: [], more: false)
        guard !words.isEmpty else { return found }
        search: for session in store.sessions {
            var before: String?
            repeat {
                guard clock.systemUptime < end else { found.more = true; break search }
                let part = store.items(session: session.id, before: before, limit: page)
                for item in part.items.reversed() where item.gone != true {
                    guard let said = said(item), let place = said.range(of: words, options: [.caseInsensitive, .diacriticInsensitive]) else { continue }
                    guard found.hits.count < CodeLimit.hits else { found.more = true; break search }
                    found.hits.append(CodeHit(session: session.id, item: item.id, request: item.request, at: item.at, text: piece(of: said, around: place)))
                }
                before = part.older ? part.items.first?.id : nil
            } while before != nil
        }
        found.hits.sort { $0.at > $1.at }
        return found
    }

    private static func said(_ item: CodeItem) -> String? {
        switch item.body {
        case .user(let user): return user.text
        case .answer(let answer): return answer.text
        default: return nil
        }
    }

    /// One line, with the place that was found near its beginning.
    private static func piece(of text: String, around place: Range<String.Index>) -> String {
        let start = text.index(place.lowerBound, offsetBy: -50, limitedBy: text.startIndex) ?? text.startIndex
        let end = max(place.upperBound, text.index(place.lowerBound, offsetBy: 110, limitedBy: text.endIndex) ?? text.endIndex)
        let line = text[start..<end].split(whereSeparator: \.isWhitespace).joined(separator: " ")
        return (start > text.startIndex ? "…" : "") + line + (end < text.endIndex ? "…" : "")
    }
}
