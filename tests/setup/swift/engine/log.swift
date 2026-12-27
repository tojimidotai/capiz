import Foundation

/// Stands in for the log of Capiz: everything is kept, so that the search for keys at the end finds it.
enum Log {
    static func info(_ message: @autoclosure () -> String) { note(message()) }
    static func error(_ message: @autoclosure () -> String) { note(message()) }
}
