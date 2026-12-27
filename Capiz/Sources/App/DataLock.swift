import Foundation

/// One app at a time per data folder. The store keeps all settings in memory and rewrites the whole file, so two running
/// copies would overwrite each other. The lock is held until the process ends; macOS drops it even after a crash.
enum DataLock {
    enum Outcome { case held, busy, unavailable }

    private static var descriptor: Int32 = -1

    /// `.busy` only when another process really holds the lock. A folder that cannot be locked (`.unavailable`) is not a
    /// reason to refuse the launch.
    static func acquire(in directory: URL) -> Outcome {
        if descriptor >= 0 { return .held }
        // Close-on-exec: a Hermes started from here keeps running after Capiz quits and must not keep the lock.
        let fd = open(directory.appendingPathComponent(".lock").path, O_CREAT | O_RDWR | O_CLOEXEC | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { return .unavailable }
        if flock(fd, LOCK_EX | LOCK_NB) == 0 { descriptor = fd; return .held }
        let busy = errno == EWOULDBLOCK
        close(fd)
        return busy ? .busy : .unavailable
    }

    static func release() {
        if descriptor >= 0 { close(descriptor); descriptor = -1 }
    }
}
