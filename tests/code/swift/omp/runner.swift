import Darwin
import Foundation

func alive(_ pid: Int32) -> Bool { kill(pid, 0) == 0 }
func seconds(_ n: Double) async { try? await Task.sleep(nanoseconds: UInt64(n * 1e9)) }

func runnerTests() async {
    let folder = place("runner")
    func sh(_ script: String, seconds: Double = 10, limit: Int = 1 << 20, folder at: URL? = nil) async -> (CodeJobResult, Double) {
        let job = CodeJob(program: URL(fileURLWithPath: "/bin/zsh"), arguments: ["-f", "-c", script], folder: at ?? folder,
                          environment: ["PATH": "/usr/bin:/bin", "ONLY": "this one"], byteLimit: limit, seconds: seconds)
        let clock = Date()
        return (await CodeRunner().run(job), -clock.timeIntervalSinceNow)
    }
    func words(_ result: CodeJobResult) -> String { String(decoding: result.output, as: UTF8.self) }

    let bytes = await sh(#"print -n '\xe9\x00\xff'; print -n 'error ' >&2; print -n end; exit 3"#).0
    check(bytes.output == Data([0xE9, 0, 0xFF]) + Data("error end".utf8), "runner: both outputs in their order, bytes that are not UTF-8 \([UInt8](bytes.output))")
    check(bytes.status == 3 && !bytes.cut && !bytes.timedOut, "runner: exit code")
    let small = await sh("pwd -P; print $ONLY; umask; cat; print x > made; stat -f %Lp made; print ${#argv}").0
    let lines = words(small).split(separator: "\n").map(String.init)
    check(lines.first == folder.resolvingSymlinksInPath().path && lines.dropFirst() == ["this one", "022", "644", "0"], "runner: folder, environment, umask, no input \(lines)")

    let long = await sh("repeat 40000 print 0123456789abcdef; print -n end >&2; exit 0", limit: 1_000).0
    check(long.output.count == 1_000 && long.cut && long.status == 0, "runner: cut at the limit, the program still ends normally")
    let exact = await sh("print -n 12345", limit: 5).0
    check(words(exact) == "12345" && !exact.cut, "runner: exactly the limit")
    let killed = await sh("kill -9 $$").0
    check(killed.status == nil && !killed.timedOut, "runner: ended by a signal")

    // The time limit ends the group: the program, its child, the child's child; also when they ignore SIGTERM.
    let (late, took) = await sh("trap '' TERM; print $$; (trap '' TERM; sh -c 'echo $$; trap \"\" TERM; sleep 77 & echo $!; wait') & print $!; wait", seconds: 1)
    let pids = words(late).split(separator: "\n").compactMap { Int32($0) }
    check(late.timedOut && late.status == nil && took < 4, "runner: time limit, \(took) s")
    check(pids.count == 4 && !pids.contains(where: alive), "runner: the whole group is gone \(pids.map { ($0, alive($0)) })")
    // A program that is done leaves nothing behind either, and nobody waits for what it left.
    let (left, quick) = await sh("sleep 78 & print $!")
    let child = Int32(words(left).trimmingCharacters(in: .whitespacesAndNewlines)) ?? 0
    check(left.status == 0 && quick < 2 && child > 0 && !alive(child), "runner: a program left in the background, \(quick) s")
    // Something that left the group on purpose is not ended, and does not hold up the result.
    let (away, wait) = await sh("/usr/bin/python3 -I -c 'import os,time; os.setsid(); print(os.getpid(), flush=True); time.sleep(5)' & sleep 1; print done")
    check(away.status == 0 && words(away).contains("done") && wait < 4, "runner: a program in a group of its own, \(wait) s")

    let missing = CodeJob(program: folder.appendingPathComponent("missing"), arguments: [], folder: folder, environment: [:], byteLimit: 10, seconds: 1)
    let none = await CodeRunner().run(missing)
    check(none.status == nil && none.output.isEmpty && !none.timedOut, "runner: no such program")
    let nowhere = await sh("print x", folder: folder.appendingPathComponent("missing")).0
    check(nowhere.status == nil && nowhere.output.isEmpty, "runner: no such folder")
    put("#!/no/such/shell\n", folder.appendingPathComponent("bad"))
    chmod(folder.path + "/bad", 0o755)
    let bad = await CodeRunner().run(CodeJob(program: folder.appendingPathComponent("bad"), arguments: [], folder: folder, environment: [:], byteLimit: 1_000, seconds: 5))
    check(bad.status != 0 && !bad.output.isEmpty, "runner: a program that can't run says why")

    // Many at once
    let clock = Date()
    await withTaskGroup(of: Bool.self) { group in
        for n in 0..<40 { group.addTask { words(await sh("sleep 0.3; print \(n)").0) == "\(n)\n" } }
        for await ok in group { check(ok, "runner: one of forty at the same time") }
    }
    print(String(format: "  40 programs at once: %.1f s", -clock.timeIntervalSinceNow))
}
