import Foundation
import IOKit

/// Counts who comes. On this Mac only; nobody gets an answer.
final class Listener {
    let port: Int
    private let socket: Int32, lock = NSLock()
    private var came = 0
    var count: Int { lock.lock(); defer { lock.unlock() }; return came }

    init(port wish: Int = 0) {
        let door = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        var yes: Int32 = 1
        setsockopt(door, SOL_SOCKET, SO_REUSEADDR, &yes, 4)
        var place = Self.place(wish), size = socklen_t(MemoryLayout<sockaddr_in>.size)
        let ok = withUnsafeMutablePointer(to: &place) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
            bind(door, $0, size) == 0 && listen(door, 64) == 0 && getsockname(door, $0, &size) == 0
        } }
        guard ok else { print("✗ no port"); exit(1) }
        (socket, port) = (door, Int(UInt16(bigEndian: place.sin_port)))
        Thread.detachNewThread { [self] in
            while true {
                let one = accept(socket, nil, nil)
                guard one >= 0 else { return }
                lock.lock(); came += 1; lock.unlock()
                close(one)
            }
        }
    }

    private static func place(_ port: Int) -> sockaddr_in {
        var place = sockaddr_in()
        place.sin_len = UInt8(MemoryLayout<sockaddr_in>.size); place.sin_family = sa_family_t(AF_INET)
        place.sin_port = in_port_t(port).bigEndian; place.sin_addr.s_addr = inet_addr("127.0.0.1")
        return place
    }
    static func connects(to port: Int) -> Bool {
        let one = Darwin.socket(AF_INET, SOCK_STREAM, 0)
        defer { close(one) }
        var place = place(port)
        return withUnsafePointer(to: &place) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { connect(one, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) == 0 } }
    }
}

/// What a file that has taken over the helper would try. Prints a line for each: "read no". Changes nothing, also if it could.
enum Attack {
    static func run(_ file: String, _ port: String, _ memory: String) -> Never {
        let near = URL(fileURLWithPath: file).deletingLastPathComponent()
        func say(_ what: String, _ could: Bool) { print(what, could ? "YES" : "no") }
        say("read", (try? Data(contentsOf: URL(fileURLWithPath: file))) != nil)
        say("list", (try? FileManager.default.contentsOfDirectory(atPath: near.path)) != nil)
        let new = open(near.appendingPathComponent("written").path, O_WRONLY | O_CREAT, 0o600)
        say("write", new >= 0)
        for name in ["com.apple.nsurlsessiond", "com.apple.lsd.open", "com.apple.pasteboard.1", "com.apple.coreservices.launchservicesd", "com.apple.securityd.xpc", "com.apple.windowserver.active"] {
            say(name, looksUp(name))
        }
        say("connect", Listener.connects(to: Int(port) ?? 0))
        say("signal", kill(getppid(), 0) == 0)
        var pid: pid_t = 0, words = [strdup("/usr/bin/true"), nil]
        // Memory and signs that programs share, the drivers of macOS, news about the network. The rules let `shmget` make a piece of memory that nobody can
        // use or take away again, so the test makes it, and here it is only looked at.
        say("shm_open", shared("shm_open", "apple.shm.notification_center", 0)); say("sem_open", shared("sem_open", "/capiz-test", O_CREAT)); sem_unlink("/capiz-test")
        let part = shmat(Int32(memory) ?? -1, nil, SHM_RDONLY), none = UnsafeMutableRawPointer(bitPattern: -1)
        say("shmat", part != none)
        if part != none { shmdt(part) }
        for (name, family, kind, number) in [("route-socket", AF_ROUTE, SOCK_RAW, 0), ("system-socket", PF_SYSTEM, SOCK_RAW, 1)] { let one = socket(family, kind, Int32(number)); say(name, one >= 0); if one >= 0 { close(one) } }
        for name in ["IOHIDSystem", "IOPMrootDomain", "AppleKeyStore"] { say(name, opens(name)) }
        say("start", posix_spawn(&pid, "/usr/bin/true", nil, nil, &words, nil) == 0)
        exit(0)
    }

    /// Refused by the rules is EPERM. Both functions have an open end, for the rights of a new one and its number. Swift can't call such ones, and where they
    /// look for the rest depends on the processor: so it stands in both places.
    private static func shared(_ function: String, _ name: String, _ how: Int32) -> Bool {
        typealias Open = @convention(c) (UnsafePointer<CChar>, Int32, Int, Int, Int, Int, Int, Int, Int, Int) -> Int
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), function) else { return true }
        errno = 0
        _ = unsafeBitCast(symbol, to: Open.self)(name, how, 0o600, 1, 0, 0, 0, 0, 0o600, 1)
        return errno != EPERM && errno != EACCES
    }

    /// Opens a driver and closes it at once.
    private static func opens(_ name: String) -> Bool {
        let service = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching(name))
        guard service != 0 else { return false }
        defer { IOObjectRelease(service) }
        for kind in 0..<4 as Range<UInt32> {
            var door: io_connect_t = 0
            if IOServiceOpen(service, mach_task_self_, kind, &door) == KERN_SUCCESS { IOServiceClose(door); return true }
        }
        return false
    }

    /// Only asks for the address of a service, sends it nothing.
    private static func looksUp(_ name: String) -> Bool {
        typealias Look = @convention(c) (mach_port_t, UnsafePointer<CChar>, UnsafeMutablePointer<mach_port_t>) -> kern_return_t
        guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "bootstrap_look_up") else { return true }
        var own: mach_port_t = 0, found: mach_port_t = 0
        task_get_special_port(mach_task_self_, TASK_BOOTSTRAP_PORT, &own)
        return unsafeBitCast(symbol, to: Look.self)(own, name, &found) == KERN_SUCCESS
    }
}
