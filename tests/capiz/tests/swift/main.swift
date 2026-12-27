// DataLock and DataStore, compiled from the current sources: one process per data folder, the lock is not inherited by a
// started program, and a quit without changes leaves the settings file alone.
import Foundation

enum Log { static func info(_ s: String) {}; static func error(_ s: String) { print("  log: \(s)") } }
var failed = 0
func check(_ ok: Bool, _ name: String) { print("  \(ok ? "✓" : "✗") \(name)"); if !ok { failed += 1 } }

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
if CommandLine.arguments.count > 2 {   // the second process: only says what it got
    switch DataLock.acquire(in: folder) { case .held: print("held"); case .busy: print("busy"); case .unavailable: print("unavailable") }
    exit(0)
}
func other() -> String {
    let p = Process(), out = Pipe()
    p.executableURL = URL(fileURLWithPath: CommandLine.arguments[0]); p.arguments = [folder.path, "second"]; p.standardOutput = out
    try! p.run(); p.waitUntilExit()
    return String(decoding: out.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
}
check(other() == "held", "a free folder is locked")
check(DataLock.acquire(in: folder) == .held && DataLock.acquire(in: folder) == .held, "the app holds its lock")
check(other() == "busy", "a second app is refused")
let child = Process(); child.executableURL = URL(fileURLWithPath: "/bin/sleep"); child.arguments = ["20"]; try! child.run()
DataLock.release()
check(other() == "held", "a program started by the app does not keep the lock")
child.terminate()
check(DataLock.acquire(in: folder.appendingPathComponent("missing")) == .unavailable, "a folder that cannot be locked is not called busy")

let file = folder.appendingPathComponent("storage-local.json")
try! Data(#"{"b":1,"a":2}"#.utf8).write(to: file)
let untouched = try! Data(contentsOf: file)
let store = DataStore(fileURL: file)
store.set(["a": 2]); store.flush()
check(try! Data(contentsOf: file) == untouched, "a quit without changes does not rewrite the settings")
store.set(["a": 3]); store.flush()
let saved = try! JSONSerialization.jsonObject(with: Data(contentsOf: file)) as! [String: Int]
check(saved == ["a": 3, "b": 1], "a change is saved at quit")
let after = try! Data(contentsOf: file); try! untouched.write(to: file); store.flush()
check(try! Data(contentsOf: file) == untouched && after != untouched, "saved changes are not written twice")

let locked = folder.appendingPathComponent("locked"), blocked = locked.appendingPathComponent("storage-local.json")
try! FileManager.default.createDirectory(at: locked, withIntermediateDirectories: true)
let second = DataStore(fileURL: blocked)
try! FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: locked.path)
second.set(["x": 1]); second.flush()
check(!FileManager.default.fileExists(atPath: blocked.path), "a save into a closed folder fails")
try! FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: locked.path)
second.flush()
check(FileManager.default.fileExists(atPath: blocked.path), "a failed save is tried again at quit")
exit(failed == 0 ? 0 : 1)
