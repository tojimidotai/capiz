"""The scenes that record.py plays with the real omp.

Each has: name, about, play(o) and, if needed, files (the project), asks (script of the mock model, see mock_model.py), mode
(omp's approval mode, "write" unless given), config (more of omp's config.yml), context (size of the model's context),
commands (True keeps the whole catalog of "/" commands). `o` is record.py's Omp.
"""

import random

PAGE = "<!doctype html>\n<title>Shop</title>\n<h1>Shop</h1>\n<p>Open from 9 to 5.</p>\n"
FILES = {"index.html": PAGE, "notes.md": "# Notes\n\n- colours: blue\n"}
APPROVE, SESSION, DENY = "Approve", "for this session", "Deny"
SCENES = []


def call(name, **args):
    return {"name": name, "args": args}


def prose(sentences, seed=1):
    """Text without repetitions: omp stops an answer that repeats itself and asks again."""
    words = ("tea bread shop door window garden river morning paper letter blue green quiet heavy small open warm early "
             "table road music winter house friend market boat stone apple light story").split()
    pick = random.Random(seed)
    return " ".join(" ".join(pick.choice(words) for _ in range(pick.randint(5, 9))).capitalize() + "." for _ in range(sentences))


def bash(command, title, **more):
    return call("bash", command=command, i=title, **more)


def says(text="", *calls, **more):
    return dict({"text": text, "tool_calls": list(calls)}, **more)


def scene(name, about, **more):
    def add(play):
        SCENES.append(dict({"name": name, "about": about, "files": FILES, "play": play}, **more))
        return play
    return add


def choose(o, question, start):
    """Answers with the option that starts with (or contains) this text; a label must be repeated exactly."""
    o.answer(question, value=next(x for x in question["options"] if start in x))


# --- a normal request ------------------------------------------------------------------------------------------------
@scene("answer", "A question, thinking, one step that needs no permission (read), an answer.", asks=[
    says("I will look at the page.", call("read", path="index.html", i="Reading the page"), thinking="I should look at the page first. Then I can say what it is."),
    says("It is a small page for a shop. It shows the opening hours, and there are some notes in notes.md.")])
def _(o):
    o.prompt("What is in this project?")
    o.settled()


@scene("edit", "Mode write: a new file, the default edit script over two files, then a command that needs permission and gets it.", asks=[
    says("I will add a style file.", call("write", path="style.css", content="body { font: 16px system-ui; }\nh1 { color: teal; }\n", i="Creating the style file")),
    says("Now the page and the notes.", call("edit", i="Linking the style", input=(
        "@@:open index.html\n@@:find\n<title>Shop</title>\n@@:rep\n<title>Shop</title>\n<link rel=\"stylesheet\" href=\"style.css\">\n"
        "@@:open notes.md\n@@:find\n- colours: blue\n@@:rep\n- colours: teal\n"))),
    says("A quick check.", bash("ls -1 && grep -c stylesheet index.html", "Checking the files")),
    says("The page now has a **style file** with a teal heading.\n\nI also changed the colour in the notes.")])
def _(o):
    o.prompt("Give the page a teal heading.")
    choose(o, o.question("select"), APPROVE)
    o.settled()


@scene("ask-first", "Mode always-ask: write, edit and a command each ask; the edit is refused; 'for this session' covers the second command.",
       mode="always-ask", asks=[
           says("", call("write", path="about.html", content="<h1>About</h1>\n", i="Creating the about page")),
           says("", call("edit", i="Changing the hours", input="@@:open index.html\n@@:find\n9 to 5\n@@:rep\n8 to 6\n")),
           says("Then I leave the hours as they are.", bash("wc -l index.html", "Counting lines")),
           says("", bash("wc -l about.html", "Counting lines again")),
           says("I made about.html. The opening hours stay as they were.")])
def _(o):
    o.prompt("Add an about page and change the hours to 8 to 6.")
    choose(o, o.question("select"), APPROVE)
    choose(o, o.question("select"), DENY)
    choose(o, o.question("select"), SESSION)
    o.settled()


@scene("long-command", "A command longer than the 2,000 characters that omp puts into the question; the question is dismissed.", asks=[
    says("", bash("printf '%s\\n' " + " ".join("line-%04d" % i for i in range(400)) + " > long.txt", "Writing a long list")),
    says("I did not write the list.")])
def _(o):
    o.prompt("Write a list of 400 lines.")
    o.answer(o.question("select"), cancelled=True)
    o.settled()


@scene("failing-step", "A command that fails, an edit that does not fit, a tool that does not exist.", mode="yolo", asks=[
    says("", bash("echo working; ls no-such-file; exit 3", "Trying a command")),
    says("", call("edit", i="Changing a line", input="@@:open index.html\n@@:find\nnot in the file\n@@:rep\nnew\n")),
    says("", call("make_coffee", cups=2)),
    says("Nothing worked, sorry.")])
def _(o):
    o.prompt("Try some things.")
    o.settled()


@scene("live-output", "A command that writes something every 0.3 s: tool_execution_update holds the whole output so far.", mode="yolo", asks=[
    says("", bash("for n in 1 2 3 4 5 6; do echo step $n of 6; sleep 0.3; done", "Counting to six")),
    says("Done.")])
def _(o):
    o.prompt("Count slowly.")
    o.settled()


# --- questions -------------------------------------------------------------------------------------------------------
FORM = """<form>
  <p>Two things decide how the shop looks.</p>
  <fieldset><legend>Which colour?</legend>
    <label><input type="radio" name="colour" value="blue" checked> Blue</label>
    <label><input type="radio" name="colour" value="green"> Green</label>
  </fieldset>
  <fieldset><legend>Which pages?</legend>
    <label><input type="checkbox" name="pages" value="home" checked> Home</label>
    <label><input type="checkbox" name="pages" value="prices"> Prices</label>
    <label><input type="checkbox" name="pages" value="contact"> Contact</label>
  </fieldset>
  <label>Name of the shop <input type="text" name="title" placeholder="My shop" maxlength="40" required></label>
  <label>How many products? <input type="number" name="count" min="1" max="50" value="6"></label>
  <label>Currency <select name="currency"><option value="eur" selected>Euro</option><option value="usd">Dollar</option></select></label>
  <label><input type="checkbox" name="dark" value="yes"> Also a dark version</label>
</form>"""


@scene("form", "omp's ask tool: a form with every normal control, answered; the free 'Other' answer in a checkbox group.", asks=[
    says("I need to know a few things.", call("ask", html=FORM, i="Asking about the look")),
    says("Good: a green shop with three pages.")])
def _(o):
    o.prompt("Make me a shop page.")
    o.answer(o.question("form"), data={"colour": "green", "pages": ["home", "prices", "Opening hours"], "title": "Corner shop", "count": 12, "currency": "eur"})
    o.settled()


@scene("form-wrong", "Three answers that break the form: a missing required text and a number over the maximum pass, an unknown name fails the question, "
       "a cancelled form ends the whole request.", asks=[
    says("", call("ask", html=FORM, i="Asking about the look")),
    says("", call("ask", html=FORM, i="Asking about the look again")),
    says("", call("ask", html='<form><p>Which one?</p><label><input type="radio" name="one" value="a"> A</label><label><input type="radio" name="one" value="b"> B</label></form>', i="Asking again")),
    says("Then I decide by myself.")])
def _(o):
    o.prompt("Make me a shop page.")
    o.answer(o.question("form"), data={"colour": "green", "count": 99})
    o.answer(o.question("form"), data={"colour": "green", "title": "Shop", "count": "many", "weather": "nice"})
    o.answer(o.question("form"), cancelled=True)
    o.settled()


EXTENSION = """export default function (pi) {
  pi.registerCommand("ask-all", { description: "Asks one question of every kind", handler: async (_args, ctx) => {
    ctx.ui.notify("Questions are coming", "info");
    const one = await ctx.ui.select("Which size?", [{ label: "Small", description: "Fits a phone" }, { label: "Large", description: "Fills the screen" }], { initialIndex: 1 });
    const sure = await ctx.ui.confirm("Really?", "This only shows a question.");
    const name = await ctx.ui.input("Your name", "First name");
    const secret = await ctx.ui.input("A password", "Nobody sees it", { secret: true });
    const text = await ctx.ui.editor("Edit the text", "first line\\nsecond line");
    const late = await ctx.ui.confirm("Quick?", "This question ends by itself.", { timeout: 700 });
    ctx.ui.setEditorText("text for the composer");
    ctx.ui.notify(JSON.stringify({ one, sure, name, secret: !!secret, text, late }), "warning");
  } });
  pi.registerCommand("marks", { description: "Asks a question with check marks", handler: async (_args, ctx) => {
    const marked = new Set([0]);
    for (;;) {
      const pick = await ctx.ui.select("Which pages?", ["Home", "Prices", "Contact", "Done"], { selectionMarker: "checkbox", checkedIndices: [...marked], markableCount: 3 });
      const at = ["Home", "Prices", "Contact"].indexOf(pick);
      if (at < 0) break;
      marked.has(at) ? marked.delete(at) : marked.add(at);
    }
    ctx.ui.notify("Marked: " + [...marked].join(), "info");
  } });
  pi.registerCommand("oops", { description: "Fails", handler: async () => { throw new Error("made to fail"); } });
}
"""


@scene("dialogs", "An extension of the project asks one question of every kind: select with descriptions, confirm, input, hidden input, editor, one with a time limit.",
       files=dict(FILES, **{".omp/extensions/ask.ts": EXTENSION}))
def _(o):
    o.command("prompt", message="/ask-all")
    choose(o, o.question("select"), "Small")
    o.answer(o.question("confirm"), confirmed=True)
    o.answer(o.question("input"), value="Ada")
    o.answer(o.question("input"), value="made-up")
    o.answer(o.question("editor"), value="first line\nchanged line")
    o.question("confirm")
    o.wait("prompt_result")
    o.rest(0.5)
    o.command("prompt", message="/oops")
    o.rest(1)


@scene("marks", "A question with check marks: every click is one answer, omp asks again with the new marks.",
       files=dict(FILES, **{".omp/extensions/ask.ts": EXTENSION}))
def _(o):
    o.command("prompt", message="/marks")
    for pick in ("Contact", "Home", "Done"):
        choose(o, o.question("select"), pick)
    o.wait("prompt_result")
    o.rest(0.5)


# --- plan, to-dos, helpers, goal -------------------------------------------------------------------------------------
PLAN = "# Add a price page\n\n1. Create `prices.html` with a table\n2. Link it from `index.html`\n\n" + "\n".join("- detail %d" % i for i in range(1, 41)) + "\n"


@scene("plan", "Plan mode on, the plan is sent back once ('Refine plan'), then approved and carried out.", asks=[
    says("", call("write", path="local://price-page-plan.md", content=PLAN, i="Writing the plan")),
    says("", bash("propose price-page-plan", "Showing the plan")),
    says("What should be different?"),
    says("", call("edit", i="Changing the plan", input="@@:open local://price-page-plan.md\n@@:find\n- detail 40\n@@:rep\n- prices in euro\n")),
    says("", bash("propose price-page-plan", "Showing the plan again")),
    says("", call("write", path="prices.html", content="<h1>Prices</h1>\n<table><tr><td>Tea</td><td>3 €</td></tr></table>\n", i="Creating the price page")),
    says("The price page is there.")])
def _(o):
    o.prompt("/plan on")
    o.rest(0.3)
    o.ask("get_state")
    o.prompt("Plan a page with prices.")
    choose(o, o.question("select"), "Refine")
    o.settled()
    o.prompt("Prices in euro, please.")
    choose(o, o.question("select"), "Approve and")
    o.settled()
    o.ask("get_state")
    o.prompt("/plan off")
    o.rest(0.3)


@scene("todos", "A to-do list in two parts, worked through; one item is dropped.", mode="yolo", asks=[
    says("", call("todo", op="init", i="Planning the work", list=[{"phase": "Look", "items": ["Read the page"]}, {"phase": "Build", "items": ["Add a menu", "Add a footer", "Add a map"]}]),
         call("read", path="index.html", i="Reading the page")),
    says("", call("todo", op="done", task="Read the page", i="Ticking off"), bash("echo '<nav>Menu</nav>' >> index.html", "Adding the menu")),
    says("", call("todo", op="done", task="Add a menu", i="Ticking off"), call("todo", op="drop", task="Add a map", i="Dropping the map"),
         bash("echo '<footer>Bye</footer>' >> index.html", "Adding the footer")),
    says("The menu is there."),
    says("", call("todo", op="done", task="Add a footer", i="Ticking off")),
    says("Menu and footer are there. I left out the map.")])
def _(o):
    o.prompt("Add a menu, a footer and a map.")
    o.settled()


@scene("helpers", "Two helper agents at the same time; the main answer comes before they are done; one is stopped by the owner, the other gets a message.",
       asks=[
           says("Two helpers look at it.", call("task", i="Starting two helpers", context="# Goal\nCheck the shop page.", tasks=[
               {"name": "PageReader", "task": "# Target\nindex.html\n# Change\nHELPER-ONE reads the page", "solutionSpace": "one fix"},
               {"name": "SlowOne", "task": "# Target\nnotes.md\n# Change\nHELPER-TWO waits", "solutionSpace": "one fix"}])),
           says("The helpers are working.", **{"if": "Let helpers check the page."}),
           {"if": "HELPER-TWO waits", "tool_calls": [bash("echo waiting; sleep 20", "Waiting")]},
           {"if": "HELPER-ONE reads the page", "delay": 0.5, "tool_calls": [call("read", path="index.html", i="Reading the page")]},
           {"if": "HELPER-ONE reads the page", "text": "The page is fine.", "delay": 1.8},
           {"if": "HELPER-ONE reads the page", "text": "The hours are fine too.", "delay": 0.3},
           says("One helper was stopped, the other says the page is fine.", **{"if": "Let helpers check the page."})])
def _(o):
    o.prompt("Let helpers check the page.")
    choose(o, o.question("select"), APPROVE)
    o.wait("subagent_progress")
    o.rest(1.2)
    o.ask("get_subagents")
    o.ask("steer_subagent", subagentId="PageReader", message="Look at the hours too.")
    o.ask("cancel_subagent", subagentId="SlowOne")
    o.settled(60)


@scene("goal", "A goal goes on by itself, is paused, resumed and dropped. No prompt_result at all.", mode="yolo", asks=[
    says("I start.", bash("echo one >> log.txt", "First step")),
    says("One step done."),
    says("", bash("echo two >> log.txt", "Second step"), delay=0.4),
    says("Two steps done."),
    says("Nothing more to do right now.", delay=0.3)])
def _(o):
    o.ask("goal", op="create", objective="Write three lines into log.txt", token_budget=500000)
    o.wait("tool_execution_end")
    o.wait("agent_end")
    o.wait("agent_start")
    o.ask("goal", op="pause")
    o.rest(1.5)
    o.ask("get_state")
    o.ask("goal", op="resume")
    o.settled()
    o.ask("get_state")
    o.ask("goal", op="drop")
    o.rest(1)
    o.ask("goal", op="get")


@scene("goal-done", "/goal starts a goal like a message; the agent finishes it with its goal tool.", mode="yolo", asks=[
    says("", bash("echo one >> log.txt", "The only step")),
    says("The step is done."),
    says("", call("goal", op="complete")),
    says("The goal is reached.")])
def _(o):
    o.prompt("/goal Write a line into log.txt")
    o.wait(lambda f: f.get("type") == "goal_updated" and (f.get("goal") or {}).get("status") not in ("active", None), 15)
    o.settled()
    o.ask("get_state")


@scene("loop", "/loop 2: the request runs once and is then repeated twice, each time as a normal message of the user; then the loop ends by itself.", mode="yolo", asks=[
    says("First time.", delay=0.2), says("Second time.", delay=0.2), says("Third time.", delay=0.2)])
def _(o):
    o.prompt("/loop 2 Say something new.")
    o.wait(lambda f: f.get("type") == "loop_updated" and not f.get("loop"), 20)
    o.rest(1.5)
    o.ask("get_state")


# --- while it works --------------------------------------------------------------------------------------------------
@scene("queue", "Messages while it works: refused without streamingBehavior, one 'now', two 'after', one of them taken back, then stop gives the rest back.", mode="yolo", asks=[
    says("", bash("sleep 1.5; echo slept", "Waiting a little")),
    says(prose(20), pace=0.15), says(prose(20, 2), pace=0.15)])
def _(o):
    o.prompt("Work slowly.")
    o.wait("tool_execution_start")
    o.prompt("This one is refused.")
    o.prompt("Use green.", streamingBehavior="steer")
    o.prompt("Then add a map.", streamingBehavior="followUp")
    o.prompt("Then tidy up.", streamingBehavior="followUp")
    o.ask("remove_queued_message", message="Then add a map.", queue="followUp")
    o.wait("message_update", 10)
    o.rest(0.8)
    o.ask("abort_and_restore_queue")
    o.settled()


@scene("stop-answer", "Stop in the middle of an answer.", asks=[says(prose(30), pace=0.1)])
def _(o):
    o.prompt("Write a long text.")
    o.wait("message_update")
    o.rest(0.6)
    o.ask("abort_and_restore_queue")
    o.settled()


@scene("stop-command", "Stop while a command runs.", mode="yolo", asks=[says("", bash("echo begin; sleep 30; echo end", "Waiting long"))])
def _(o):
    o.prompt("Run something long.")
    o.wait("tool_execution_update")
    o.rest(0.5)
    o.ask("abort_and_restore_queue")
    o.settled()


@scene("stop-question", "Stop while omp waits for permission: no sign that the question is gone.", asks=[says("", bash("touch made.txt", "Making a file"))])
def _(o):
    o.prompt("Make a file.")
    o.question("select")
    o.ask("abort_and_restore_queue")
    o.settled()


@scene("aside", "A question on the side while it works; a second one is cancelled; a third at the same time is refused.", asks=[
    says(prose(12), pace=0.12),
    says("It is a page for a shop. It shows the opening hours and has a few notes about colours, nothing more yet.", pace=0.1),
    says(prose(20, 2), pace=0.2)])
def _(o):
    o.prompt("Work on the page.")
    o.wait("message_update")
    o.ask("btw", question="What is this project?", inject=False)
    o.wait(lambda f: f.get("type") == "btw_record" and f["record"]["status"] != "running")
    first = o.ask("btw", question="And what is missing?", inject=False)
    o.wait("btw_delta")
    o.ask("btw", question="One more?", inject=False)
    o.ask("btw_cancel", recordId=first["data"]["record"]["id"])
    o.settled()


@scene("background", "'Tell it now' turns a running command into a background job: the step ends, its real output comes later, and only then is the session quiet.", mode="yolo", asks=[
    says("", bash("echo begin; sleep 2; echo late > late.txt; echo end", "Slow command")),
    says("Good, green it is. The command goes on in the background."),
    says("The slow command is done now.")])
def _(o):
    o.prompt("Run the slow command.")
    o.wait("tool_execution_update")
    o.rest(0.4)
    o.prompt("Use green.", streamingBehavior="steer")
    o.settled()


@scene("mode-change", "The mode changes while omp runs: Capiz only writes a new settings file. The first command asks, the second does not.", asks=[
    says("", bash("echo one", "First command")),
    says("", bash("echo two", "Second command")),
    says("Both ran.")])
def _(o):
    o.prompt("Run two commands.")
    question = o.question("select")
    o.put(note="mode changed to yolo in capiz.yml; the open question stays open")
    o.settings("yolo")
    o.rest(1.5)
    choose(o, question, APPROVE)
    o.settled()


# --- commands, models, conversation ------------------------------------------------------------------------------------
@scene("commands", "The catalog of '/' commands, some that need no model, one that omp does not know, a skill.", commands=True,
       files=dict(FILES, **{".omp/skills/greeting/SKILL.md": "---\nname: greeting\ndescription: Says hello in the style of the shop\n---\nSay hello politely.\n",
                            ".omp/commands/hours.md": "---\ndescription: Tell the opening hours\n---\nWhat are the opening hours? $ARGUMENTS\n"}),
       asks=[says("I do not know this command."), says("Good day, and welcome to the shop!"), says("From 9 to 5.")])
def _(o):
    o.ask("get_available_commands")
    o.prompt("/usage")
    o.rest(0.5)
    o.prompt("/clear")
    o.settled()
    o.prompt("/skill:greeting")
    o.settled()
    o.prompt("/hours on Sunday")
    o.settled()
    o.prompt("/rename Shop page")
    o.rest(0.5)
    o.ask("get_state")


@scene("compact", "The command compact tidies up, then /compact finds nothing to do: its start and end come after the reply.",
       config={"compaction": {"keepRecentTokens": 300, "methodOrder": ["soft"]}}, asks=[
           says(prose(60, 1)), says(prose(60, 2)), says("Summary: we talked about a shop and a bakery."), says("Summary: still the shop.")])
def _(o):
    o.prompt("Tell me about shops.")
    o.settled()
    o.prompt("And about bakeries.")
    o.settled()
    o.ask("compact")
    o.rest(1)
    o.prompt("/compact")
    o.rest(1)
    o.ask("get_state")


@scene("auto-compact", "The context is full: omp tidies up by itself.", mode="yolo", context=24000, config={"compaction": {"thresholdTokens": 13000}}, asks=[
    says("", bash("for i in $(seq 1 900); do echo line $i of a long output; done", "Printing a lot")),
    says("Summary of the work: a long list was printed."), says("The list has 900 lines."), says("Yes, still here."), says("Fine.")])
def _(o):
    o.prompt("Print a lot.")
    o.settled()
    o.prompt("Are you still there?")
    o.settled()


@scene("models", "Other model, other thinking level, a picture for a model that can see, and a model that does not exist.", asks=[
    says("I see a small red square.")])
def _(o):
    o.ask("set_model", provider="omlx", modelId="mock-eyes")
    o.ask("set_thinking_level", level="high")
    o.ask("set_thinking_level", level="max")
    o.ask("set_model", provider="omlx", modelId="gone")
    o.prompt("What is on this picture?", images=[{"type": "image", "mimeType": "image/png", "data": RED}])
    o.settled()
    o.ask("get_state")


RED = "iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGP4z8AARwzEcQCukw/x0F8jngAAAABJRU5ErkJggg=="


@scene("retry", "The model server fails twice, omp waits and tries again, then it works.", asks=[
    {"end": "error"}, {"end": "error"}, says("Now it worked.")])
def _(o):
    o.prompt("Say something.")
    o.settled(40)


@scene("model-error", "The model server always fails: omp gives up.", config={"retry": {"maxRetries": 1, "baseDelayMs": 100}},
       asks=[{"end": "error"}] * 30)
def _(o):
    o.prompt("Say something.")
    o.settled(40)


@scene("cut-answer", "The answer is cut because it was too long; then an answer that breaks off.", config={"retry": {"maxRetries": 1, "baseDelayMs": 100}}, asks=[
    says("This answer is too long and", why="length")] + [says("This one breaks", end="drop")] * 6)
def _(o):
    o.prompt("Write a very long text.")
    o.settled(40)
    o.prompt("Once more.")
    o.settled(40)


@scene("reopen", "The same conversation after a new start of omp, then back to before the second request (navigate_tree).", asks=[
    says("Hello! What shall I do?"), says("The hours are 9 to 5."), says("I only know about the hello.")])
def _(o):
    o.prompt("Hello")
    o.settled()
    o.ask("get_branch_messages")
    o.prompt("What are the hours?")
    o.settled()
    o.quit()
    o.put(note="omp ended; second start with the same --session-id")
    o.start()
    known = o.ask("get_branch_messages")["data"]["messages"]
    o.ask("navigate_tree", entryId=known[1]["entryId"])
    o.ask("get_branch_messages")
    o.prompt("What did I ask before?")
    o.settled()


@scene("new-conversation", "/session delete: omp deletes the conversation and goes on with a new one under another id.", asks=[says("Hello!"), says("Hello again!")])
def _(o):
    o.prompt("Hello")
    o.settled()
    o.prompt("/session delete")
    o.rest(1.5)
    o.ask("get_state")


SERVER = """import json, sys
for line in sys.stdin:
    ask = json.loads(line)
    kind = ask.get("method")
    if kind == "initialize":
        out = {"protocolVersion": ask["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "stock", "version": "1"}}
    elif kind == "tools/list":
        out = {"tools": [{"name": "count", "description": "Counts a product in the store", "inputSchema": {"type": "object", "properties": {"product": {"type": "string"}}, "required": ["product"]}}]}
    elif kind == "tools/call":
        out = {"content": [{"type": "text", "text": "12 pieces of " + ask["params"]["arguments"]["product"]}]}
    else:
        out = {}
    if "id" in ask:
        print(json.dumps({"jsonrpc": "2.0", "id": ask["id"], "result": out}), flush=True)
"""


@scene("nested", "A connected tool (MCP) called from inside a command: the question belongs to an inner call (parentToolCallId).", mode="always-ask",
       files=dict(FILES, **{"stock.py": SERVER, ".omp/mcp.json": '{"mcpServers": {"stock": {"command": "/usr/bin/python3", "args": ["stock.py"]}}}\n'}), asks=[
           says("I ask the store.", bash("mcp__stock_count --product tea", "Counting the tea")),
           says("There are 12 pieces of tea.")])
def _(o):
    o.rest(1.5)
    o.prompt("How much tea is there?")
    choose(o, o.question("select"), APPROVE)
    o.settled()
