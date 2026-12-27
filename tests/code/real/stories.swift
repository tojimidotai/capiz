import AppKit

// What nobody could prove without the real omp (CODE-PLAN.md, section 13). Every story takes a few seconds.

let everyDay: [Story] = [plan, planFast, questions, back, restart, stops, services, leftovers, loop, goalStop, dotenv, modes]

// MARK: - "Plan first"

let planWords = [
    says("", write("index.html", "too early")),
    says("", write("local://price-plan.md", "# Add prices\n\n1. Make `prices.html`\n")), says("", bash("propose price-plan", "Showing the plan")),
    says("What should be different?"),
    says("", bash("propose price-plan", "Showing the plan again")),
    says("", write("prices.html", "<h1>Prices</h1>\n")), says("The price page is there.")]
let plan = Story(name: "plan", model: planWords) { talk in try await playPlan(talk, .askCommands) }
let planFast = Story(name: "planfast", model: planWords) { talk in try await playPlan(talk, .fullSpeed) }

/// The model tries to build at once, in every mode, also when nothing else is asked.
@MainActor func playPlan(_ talk: Talk, _ mode: CodeMode) async throws {
    let page = talk.file("index.html")
    _ = try await talk.center.set(talk.id, mode: mode)
    _ = try await talk.center.set(talk.id, plan: true)
    try await talk.send("\(talk.tag) Add prices.")
    await talk.asked(.plan)
    same(talk.steps.first?.state, .failed, "building before the plan")
    check(talk.file("index.html") == page && !talk.has("prices.html"), "nothing changed before the plan")
    check(talk.ask?.plan?.text.contains("Make `prices.html`") == true, "the plan is there: \(String(describing: talk.ask?.plan))")
    try await talk.choose("Refine")
    await talk.ends(1)
    check(talk.now.live.plan.on && !talk.has("prices.html"), "sent back: still planning")
    try await talk.send("Go on.")
    await talk.asked(.plan)
    check(!talk.has("prices.html"), "nothing changed before the yes")
    try await talk.choose("Approve and")
    await talk.ends(2)
    check(talk.has("prices.html") && !talk.now.live.plan.on && talk.results.last?.files == 1, "after the yes it is built: \(String(describing: talk.results.last))")
}

// MARK: - Questions

let questions = Story(name: "questions", files: [".omp/extensions/ask.ts": """
    export default function (pi) {
      pi.registerCommand("marks", { description: "Asks one question of every kind", handler: async (_args, ctx) => {
        const marked = new Set([0]);
        for (;;) {
          const pick = await ctx.ui.select("Which pages?", ["Home", "Prices", "Contact", "Done"], { selectionMarker: "checkbox", checkedIndices: [...marked], markableCount: 3 });
          const at = ["Home", "Prices", "Contact"].indexOf(pick);
          if (at < 0) break;
          marked.has(at) ? marked.delete(at) : marked.add(at);
        }
        const sure = await ctx.ui.confirm("Really?", "This only shows a question.");
        const name = await ctx.ui.input("Your name", "First name");
        const text = await ctx.ui.editor("Edit the text", "first line\\nsecond line");
        ctx.ui.notify(JSON.stringify([[...marked].sort().join(), sure, name, text]), "info");
      } });
    }
    """], model: [
    says("I need to know something.", call("ask", ["html": "<form><fieldset><legend>Which pages?</legend><label><input type=\"checkbox\" name=\"pages\" value=\"home\" checked> Home</label><label><input type=\"checkbox\" name=\"pages\" value=\"prices\"> Prices</label></fieldset></form>", "i": "Asking about the pages"])),
    says("Two pages.")]) { talk in
    // An extension of the project: each click on a check mark is one answer, and omp asks again.
    try await talk.send("/marks")
    for (pick, marks) in [("Contact", [true, false, false]), ("Home", [true, false, true]), ("Done", [false, false, true])] {
        await talk.until("the marks \(marks)") { talk.ask?.kind == .choose && talk.ask?.options?.prefix(3).map { $0.on == true } == marks }
        same(talk.ask?.many, true, "several can be marked")
        try await talk.choose(pick)
    }
    await talk.asked(.confirm)
    try await talk.center.answer(talk.id, talk.ask!.id, .yes(true))
    await talk.until("a line to write") { talk.ask?.kind == .text && talk.ask?.long != true }
    try await talk.center.answer(talk.id, talk.ask!.id, .value("Ada"))
    await talk.until("a text to change") { talk.ask?.kind == .text && talk.ask?.long == true }
    same(talk.ask?.preset, "first line\nsecond line", "the text")
    try await talk.center.answer(talk.id, talk.ask!.id, .value("first line\nchanged"))
    await talk.until("the answers") { talk.phase == .idle && !talk.notices.isEmpty }
    same(talk.notices.last?.text, #"["2",true,"Ada","first line\nchanged"]"#, "what the extension got")
    // The model's own form with check marks.
    try await talk.send("#questions Make pages.")
    await talk.asked(.form)
    check(talk.ask?.html?.contains("checkbox") == true, "the form")
    try await talk.center.answer(talk.id, talk.ask!.id, .form(["pages": ["home", "prices"]]))
    await talk.ends(1)
    check(server.asked("#questions Make pages.").last?.contains("prices") == true && talk.answers.last == "Two pages.", "the model got the marks")
}

// MARK: - Going back, and a new start of Capiz

let back = Story(name: "back", model: [
    says("", write("a.txt", "one\n")), says("First is done."), says("", write("a.txt", "two\n"), write("b.txt", "b\n")), says("Second is done."), says("Third.")]) { talk in
    try await talk.send("#back First.")
    await talk.ends(1)
    try await talk.send("The second wish.")
    await talk.ends(2)
    talk.capiz.nap()
    await talk.until("asleep") { talk.phase == .asleep && talk.pid == 0 }
    let point = try await talk.center.points(talk.project)[0], clock = Date()
    same(try await talk.center.lookBack(talk.project, point.request).files, 2, "files to go back")
    _ = try await talk.center.goBack(talk.project, to: point.request, replaceYours: false)
    note(String(format: "going back with a sleeping session took %.2f s, with a start of omp", since(clock)))
    check(talk.file("a.txt") == "one\n" && !talk.has("b.txt"), "the files are as they were")
    same(talk.capiz.drafts.last, "The second wish.", "the message is in the composer again")
    try await talk.send("The third wish.")
    await talk.until("the answer") { talk.phase == .idle && talk.answers.last == "Third." }
    let asked = server.asked("The third wish.").last ?? ""
    check(asked.contains("#back First.") && !asked.contains("The second wish."), "the model does not know the part any more that was set back")
}

let restart = Story(name: "restart", model: [says("", write("a.txt", "one\n")), says("First is done."), says("I know it."), says("I know nothing.")]) { _ in
    var capiz = await Capiz.fresh("data-restart")
    var talk = try capiz.talk("restart", ["index.html": "<h1>Shop</h1>\n"])
    @MainActor func reopen() { capiz = capiz.again(); talk = Talk(capiz, talk.id, talk.project, talk.place, talk.tag) }
    try await talk.send("#restart First.")
    await talk.ends(1)
    let items = talk.now.items, omp = talk.pid
    reopen()
    check(!alive(omp), "Quit ends omp")
    check(talk.now.items == items && talk.phase == .asleep && talk.pid == 0, "everything is shown again, without omp")
    try await talk.send("What did I say?")
    await talk.ends(2)
    let asked = server.asked("What did I say?").last ?? ""
    check(asked.contains("#restart First.") && asked.contains("First is done."), "the conversation goes on")
    same(try await talk.center.points(talk.project).count, 2, "the copies of both")
    reopen()
    // omp's own file of the conversation is lost.
    try FileManager.default.removeItem(at: capiz.data.appendingPathComponent("code/sessions/\(talk.project)/\(talk.id)/omp"))
    try await talk.send("Hello again #restart.")
    await talk.until("the answer") { talk.phase == .idle && talk.answers.last == "I know nothing." }
    check(talk.notices.contains { $0.code == .session_lost }, "the owner is told that omp starts anew: \(talk.notices)")
    capiz.center.endAll(within: 3)
}

// MARK: - Stop and Quit

/// Each command sleeps for a time of its own, so that `ps` finds it.
let stops = Story(name: "stops", model: [
    says("", bash("/bin/sleep 31401", "Waiting"), more: ["if": "Simple"]),
    says("", bash("/usr/bin/perl -e '$SIG{TERM}=$SIG{INT}=$SIG{HUP}=\"IGNORE\"; while (1) { sleep 31402 }'", "Waiting"), more: ["if": "Stubborn"]),
    says("", bash("/bin/sleep 31403", "Waiting"), more: ["if": "Frozen"]), says("", bash("/bin/sleep 31404", "Waiting"), more: ["if": "Crash"]),
    says("", bash("/bin/sleep 31405 & /bin/sleep 31406", "Waiting"), more: ["if": "Quit"])].reversed()) { _ in
    var capiz = await Capiz.fresh("data-stops")
    let center = capiz.center, talk = try capiz.talk("stops", ["index.html": "<h1>Shop</h1>\n"], mode: .fullSpeed)
    @MainActor func start(_ word: String, _ seconds: String) async throws -> (command: Int32, omp: Int32) {
        try await talk.send(word)
        await talk.until("the command") { talk.steps.last?.state == .running && talk.phase == .working }
        await pause(1)                                  // Capiz notes what omp starts twice a second
        let pid = await running("sleep \(seconds)").first ?? 0
        check(alive(pid), "\(word): the command runs")
        return (pid, talk.pid)
    }
    func gone(_ pids: [Int32], _ what: String, limit: Double) async {
        let clock = Date()
        while pids.contains(where: alive), since(clock) < limit { await pause(0.02) }
        check(!pids.contains(where: alive), "\(what): still there after \(limit) s")
        note(String(format: "%@: gone after %.2f s", what, since(clock)))
    }
    var now = try await start("Simple", "31401")
    _ = try await center.stop(talk.id)
    await gone([now.command], "a stopped command", limit: 2)
    await talk.until("idle") { talk.phase == .idle }
    same(talk.results.last?.state, .stopped, "the result")
    check(talk.pid == now.omp, "omp stays")

    now = try await start("Stubborn", "31402")          // does not listen to anything
    _ = try await center.stop(talk.id)
    await gone([now.command], "a command that ignores the stop", limit: 8)

    await talk.until("idle") { talk.phase == .idle }
    now = try await start("Frozen", "31403")
    kill(now.omp, SIGSTOP)
    Task { @MainActor in _ = try? await center.stop(talk.id) }
    await gone([now.omp, now.command], "omp that does not answer, and its command", limit: 25)
    await talk.until("the end") { !talk.now.session.background && [.asleep, .broken].contains(talk.phase) }

    now = try await start("Crash", "31404")
    kill(now.omp, SIGKILL)
    await talk.until("the end") { talk.phase == .broken }
    same(talk.now.session.error, .stopped_itself, "the reason")
    let crashed = now.command
    check(alive(crashed), "a crash leaves the command behind")
    now = try await start("Quit", "31406")
    check(!alive(crashed), "the next start ends it")

    let clock = Date()
    capiz = capiz.again()
    note(String(format: "Quit took %.2f s", since(clock)))
    await gone([now.omp, now.command] + (await running("sleep 31405")), "omp and its commands after Quit", limit: 1)
    same(Talk(capiz, talk.id, talk.project, talk.place, "stops").now.session.error, .was_closed, "the owner is told")
}

// MARK: - What goes on without omp

/// A named service (`bash` with `name`) belongs to omp's helper program: the request ends, and the service outlives omp and Capiz.
let services = Story(name: "services", model: [
    says("", bash("/usr/bin/python3 -B -m http.server 18765 --bind 127.0.0.1", "Starting the server", ["name": "web", "ready": ["port": 18765]])), says("It runs."), says("Second.")]) { talk in
    try await talk.send("#services Start the server.")
    await talk.asked(.approve)
    check(talk.ask?.detail?.contains("web") == true, "the question says that it is a service: \(String(describing: talk.ask))")
    try await talk.choose("Approve")
    let clock = Date()
    await talk.ends(1)
    check(since(clock) < 10, "a running service does not hold the request open")
    let web = await running("http.server 18765")
    defer { talk.endServices() }
    check(!web.isEmpty, "the server runs")
    same(try await talk.center.findPages(talk.project).ports.map(\.port), [18765], "offered for the preview")
    talk.capiz.nap()
    await talk.until("asleep") { talk.pid == 0 }
    await pause(5)                                      // the helper program ends 3 s after the last omp, if it has nothing to hold
    check(web.contains(where: alive), "the server lives on")
    same(try await talk.center.findPages(talk.project).ports.map(\.port), [18765], "and is still offered")
    try await talk.send("More.")
    await talk.ends(2)
    talk.endServices()
    await talk.until("the end of the server") { !web.contains(where: alive) }
}

/// `command &` is ended by nobody after a normal end of omp. A server of the preview should live on then, so Capiz leaves it alone too.
let leftovers = Story(name: "leftovers", model: [says("", bash("/bin/sleep 31337 & echo started", "Starting in the background")), says("It runs.")]) { talk in
    _ = try await talk.center.set(talk.id, mode: .fullSpeed)
    try await talk.send("#leftovers Start.")
    await talk.ends(1)
    let left = await running("/bin/sleep 31337")
    same(left.count, 1, "the command goes on after the request")
    talk.capiz.nap()
    await talk.until("asleep") { talk.pid == 0 }
    await pause(0.5)
    check(left.allSatisfy(alive), "and after omp")
    left.forEach { kill($0, SIGKILL) }
}

/// omp only pauses a loop when it is stopped, and would say the next message again and again.
let loop = Story(name: "loop", model: (1...60).map { says("Time \($0).", more: ["delay": 0.1]) }) { talk in
    try await talk.send("/loop #loop Say something.")
    await talk.until("three rounds") { talk.answers.count >= 3 }
    check(talk.phase == .working && talk.now.live.loop, "it goes on")
    _ = try await talk.center.stop(talk.id)
    await talk.until("idle") { talk.phase == .idle }
    check(!talk.now.live.loop, "Stop ends the loop")
    let answers = talk.answers.count
    try await talk.send("Something else.")
    await talk.ends(2)
    await pause(1.5)
    check(talk.phase == .idle && talk.answers.count == answers + 1, "the next message is said once: \(talk.answers.count - answers)")
}

let goalStop = Story(name: "goal", model: (1...60).map { says("", bash("echo \($0) >> log.txt", "Line \($0)"), more: ["delay": 0.1]) }) { talk in
    _ = try await talk.center.set(talk.id, mode: .fullSpeed)
    _ = try await talk.center.goal(talk.id, .create(objective: "#goal Write many lines", budget: nil))
    await talk.until("some lines") { talk.steps.count > 3 }
    _ = try await talk.center.stop(talk.id)
    await talk.until("idle") { talk.phase == .idle }
    same(talk.now.live.goal?.state, .paused, "Stop pauses the goal")
    let steps = talk.steps.count
    await pause(1.5)
    same(talk.steps.count, steps, "it does not go on")
}

// MARK: - Settings

/// `PI_INTENT_TRACING=0` is a setting of omp that the model's list of tools shows: no "i" any more.
let dotenv = Story(name: "dotenv", files: [".env": "PI_INTENT_TRACING=0\nSHOP_WORD=from-the-project\n"], model: (1...2).flatMap { n in
    [says("", bash("echo \"[$SHOP_WORD$PI_INTENT_TRACING$OUR_WORD]\"", "Looking")), says("Seen.")] }) { talk in
    _ = try await talk.center.set(talk.id, mode: .fullSpeed)
    func intents(_ words: String) -> Bool? {
        struct Line: Decodable {
            struct Body: Decodable { var tools: [Tool]? }
            struct Tool: Decodable { struct Function: Decodable { var name: String; var parameters: Shape }; var function: Function }
            struct Shape: Decodable { var required: [String]? }
            var body: Body
        }
        guard let last = server.asked(words).last, let line = try? JSONDecoder().decode(Line.self, from: Data(last.utf8)) else { return nil }
        return line.body.tools?.first { $0.function.name == "bash" }?.function.parameters.required?.contains("i")
    }
    try await talk.send("#dotenv First.")
    await talk.ends(1)
    same(intents("#dotenv First."), true, "a .env in the project does not change omp")
    same(talk.steps.last?.tail, "[]\n", "and is not in the commands")
    // In the folder where omp starts it counts. So that folder is Capiz's own and empty.
    let start = talk.capiz.store.folder.appendingPathComponent("neutral")
    same(try FileManager.default.contentsOfDirectory(atPath: start.path), [], "the folder where omp starts")
    talk.capiz.nap()
    await talk.until("asleep") { talk.pid == 0 }
    try "PI_INTENT_TRACING=0\nOUR_WORD=x\n".write(to: start.appendingPathComponent(".env"), atomically: true, encoding: .utf8)
    defer { try? FileManager.default.removeItem(at: start.appendingPathComponent(".env")) }
    try await talk.send("Second.")
    await talk.ends(2)
    same(intents("Second."), false, "a .env where omp starts changes omp")
    same(talk.steps.last?.tail, "[]\n", "but is not in the commands either")
}

let modes = Story(name: "modes", model: (1...3_000).map { says("", bash("echo \($0)", "Number \($0)"), more: ["delay": 0.05]) }) { talk in try await measure(talk, 3, "quiet Mac") }

/// How long a running omp needs until it follows a new mode. The model gives one short command after the other (not too fast: a full
/// conversation would end that). Stricter: until the first question.
/// Freer: until the last one.
@MainActor func measure(_ talk: Talk, _ rounds: Int, _ name: String) async throws {
    _ = try await talk.center.set(talk.id, mode: .fullSpeed)
    if talk.phase != .working {
        try await talk.send("\(talk.tag) Count.")
        await talk.until("steps") { talk.steps.count > 3 }
    }
    var stricter: [Double] = [], freer: [Double] = []
    for _ in 1...rounds {
        var clock = Date()
        let strict = Task { @MainActor in try await talk.center.set(talk.id, mode: .askCommands) }
        await talk.until("a question") { talk.ask != nil }
        stricter.append(since(clock))
        _ = try await strict.value
        clock = Date()
        let free = Task { @MainActor in try await talk.center.set(talk.id, mode: .fullSpeed) }
        var last = 0.0
        while since(clock) < 2.2 { if talk.ask != nil { last = since(clock); try await talk.choose("Approve") } else { await pause(0.005) } }
        freer.append(last)
        _ = try await free.value
    }
    func line(_ values: [Double]) -> String { String(format: "%.2f to %.2f s", values.min()!, values.max()!) }
    note("mode change, \(name), \(rounds) times: stricter after \(line(stricter)), freer after \(line(freer))")
    check(stricter.max()! < CodeLimit.modeSeconds && freer.max()! < CodeLimit.modeSeconds, "\(name): omp follows a new mode within \(CodeLimit.modeSeconds) s")
}
