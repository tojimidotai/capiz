// Flowcharts and states (rich/flow.mjs and rich/layout.mjs): blocks as local models write them, with their usual mistakes, are read as they were
// meant, and whatever is in them, no box lies on another one, every line ends at its boxes, and nothing leaves the picture.
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, broken, drawn, quickest, wordsOf, written } from './kinds-check.mjs';
import { build, play, skip } from './tool.mjs';
import * as flow from '../../../Capiz/Web/studio/pages/local-chat/rich/flow.mjs';
import { lines } from '../../../Capiz/Web/studio/pages/local-chat/rich/draw.mjs';
import { layout } from '../../../Capiz/Web/studio/pages/local-chat/rich/layout.mjs';

/** name: [the block, how many boxes, lines and frames it has, some of its words]. */
const SAMPLES = {
  // ---------- as it should be, and nearly ----------
  trip: [`%%{init: {"theme": "forest"}}%%
flowchart TD
    %% Saturday, before breakfast
    A[Look at the weather] --> B{Rain, or wind (over 50 km/h)?}
    B -->|no| C[Train to Sintra]
    B -->|yes| D["Oceanarium, then a long lunch"]:::quiet
    C --> E(Pena Palace<br/>by bus 434)
    E --> F([Back by 7 pm]);
    D --> F
    style A fill:#f9f,stroke:#333
    classDef quiet fill:#eee
    click C "https://www.cp.pt" "Trains"`, 6, 6, 0, ['Rain, or wind (over 50 km/h)?', 'Pena Palace\nby bus 434']],
  login: [`graph TD
    Start([User opens the app]) --> Check{Logged in?}
    Check -- Yes --> Home[Show the home screen]
    Check -- No --> Login[Show the login form]
    Login --> Enter[/Enter name and password/]
    Enter --> Valid{Valid?}
    Valid -- No --> Error[Show an error]
    Error --> Enter
    Valid -- Yes --> Home
    Home --> End([Done])`, 8, 9, 0, ['Enter name and password']],
  services: [`flowchart LR
    subgraph Client
        A[Browser] --> B[React app]
    end
    subgraph Server ["Backend services"]
        C[API gateway] --> D[Auth service]
        C --> E[Order service]
        E --> F[(Postgres)]
        D --> G[(Redis)]
    end
    B -->|HTTPS| C
    E -.->|events| H{{Kafka}}
    H --> I[Mail worker]`, 9, 8, 2, ['Backend services', 'Postgres']],
  shapes: [`flowchart LR
    a[Box] --> b(Round) --> c([Pill]) --> d[[Subroutine]] --> e[(Database)]
    e --> f((Circle)) --> g(((Double))) --> h{Choice} --> i{{Hexagon}}
    i --> j[/Input/] --> k[\\Output\\] --> l[/Trapezoid\\] --> m[\\Other/] --> n>Flag]`, 14, 13, 0, ['Double', 'Other', 'Flag']],
  named: [`flowchart TD
    A@{ shape: manual-input, label: "User types a name"}
    B@{ shape: cyl, label: "Customer table" }
    C@{ shape: diamond, label: "Known?" }
    D@{ shape: docs }
    A --> C
    C -- yes --> B
    C -- no --> D
    A e1@--> B
    e1@{ animate: true }`, 4, 4, 0, ['User types a name', 'Customer table', 'D']],
  arrows: [`graph LR
    A --> B
    B --- C
    C -.-> D
    D ==> E
    E --o F
    F --x G
    G <--> H
    H o--o I
    I x--x J
    J -.- K
    K === L
    L ~~~ M
    M ----> N`, 14, 13, 0],
  words: [`graph LR
    A -- one --> B
    B -->|two| C
    C -. three .-> D
    D == four ==> E
    E ---|five| F
    F -- "six, (seven)" --- G
    G -.->|"eight | nine"| H
    H <-->|ten| A`, 8, 8, 0, ['one', 'two', 'three', 'four', 'five', 'six, (seven)', 'eight | nine', 'ten']],
  chains: [`graph LR
    A & B --> C & D --> E
    E --> F --> G & H`, 8, 9, 0],
  // ---------- mistakes ----------
  brackets: [`flowchart TD
    A[Call f(x) and g(y)] --> B[Read items[0]]
    B --> C(Sum (net), without tax)
    C --> D{Is total > 100 € (incl. tax)?}
    D -->|Yes (free)| E[Ship for free :)]
    D -->|No, pay| F[Add 4,90 €; then ship]`, 6, 5, 0, ['Call f(x) and g(y)', 'Read items[0]', 'Is total > 100 € (incl. tax)?', 'Yes (free)', 'Ship for free :)', 'Add 4,90 €; then ship']],
  quotes: [`flowchart TD
    A["Start here] --> B["He said \\"go\\" (twice)"]
    B --> C[Never closed"]
    C --> D['single quotes']
    D --> E["\`**Bold** words\`"]`, 5, 4, 0, ['Start here', 'He said "go" (twice)', 'Never closed', 'single quotes', 'Bold words']],
  unclosed: [`graph TD
    A[Open the file --> B{Is it empty?
    B -->|yes B2[Stop]
    B -->|no| C[Read it`, 4, 3, 0, ['Open the file', 'Is it empty?', 'Stop', 'yes', 'Read it']],
  noDirection: [`flowchart
    Order --> Pay --> Ship`, 3, 2, 0],
  oneLine: ['graph LR; A[Wake up]-->B[Coffee]; B-->C{Weekend?}; C-->|yes|D[Sleep again]; C-->|no|E[Work];', 5, 4, 0, ['Wake up', 'Sleep again']],
  headAndFirst: ['graph TD A[First] --> B[Second]\nB --> C[Third]', 3, 2, 0, ['First', 'Third']],
  semicolons: ['graph TD;\n    A-->B;\n    A-->C;\n    B-->D;\n    C-->D;', 4, 4, 0],
  spaces: [`flowchart TD
    Collect the data --> Clean the data
    Clean the data --> Train the model
    Train the model --> Good enough?
    Good enough? -->|No| Collect the data
    Good enough? -->|Yes| Publish`, 5, 5, 0, ['Good enough?', 'Collect the data']],
  otherArrows: [`flowchart TD
    A[One] -> B[Two]
    B => C[Three]
    C —> D[Four]
    D → E[Five]
    E -->> F[Six]
    F --&gt; G[Seven]
    G ..> H[Eight]
    I[Nine] <-- H`, 9, 8, 0, ['Seven', 'Nine']],
  wrongWords: [`flowchart LR
    A[Order] -->|paid|> B[Pack]
    B --|by post|--> C[Send]
    B -- |by hand| --> D[Bring]
    C --> E[Done]: after two days
    D --> E : at once`, 5, 5, 0, ['paid', 'by post', 'by hand', 'after two days', 'at once']],
  brokenChain: [`flowchart TD
    A[Seed]
      --> B[Plant]
      --> C[Water] -->
    D[Harvest]`, 4, 3, 0, ['Seed', 'Harvest']],
  rows: [`flowchart TD
    A["Buy tickets
    two weeks before"] --> B[Pack
    the bags]
    B --> C@{
      shape: rounded,
      label: "Leave at eight"
    }`, 3, 2, 0, ['Buy tickets\ntwo weeks before', 'Pack\nthe bags', 'Leave at eight']],
  noEnd: [`graph TD
    subgraph Kitchen
      A[Cook] --> B[Serve]
    subgraph Room
      B --> C[Eat]
    end
    C --> D[Pay]`, 4, 3, 2, ['Kitchen', 'Room']],
  tooManyEnds: [`graph TD
    subgraph Kitchen
      A[Cook] --> B[Serve]
    end
    end
    B --> C[Eat]
    end`, 3, 2, 1],
  endAsBox: [`flowchart TD
    start --> work
    work --> end
    end --> start`, 3, 3, 0, ['end']],
  styles: [`flowchart LR
    A[Red]:::hot --> B[Green]
    B --> C[Blue] --> D[None]
    classDef hot fill:#ff6b6b,stroke:#c92a2a,color:#fff,stroke-width:2px
    classDef cold fill:rgb(208, 235, 255),stroke:#1971c2
    class C cold
    style B fill:lightgreen,stroke:#2f9e44,stroke-width:4px;
    linkStyle 0 stroke:#ff3,stroke-width:4px,color:red;
    linkStyle default stroke:red`, 4, 3, 0],
  hostile: [`flowchart TD
    A["<img src=x onerror=alert(1)>"] --> B["<script>alert(2)</script>"]
    B --> C["javascript:alert(3)"]
    click A "javascript:alert(4)" "x"
    click B call alert(5)
    style A fill:url(https://a.example/x),background:url(//a.example)
    classDef x fill:red;}</style><script>alert(6)</script>
    class C x`, 3, 2, 0, ['<img src=x onerror=alert(1)>', '<script>alert(2)</script>']],
  icons: [`graph TD
    A[fa:fa-car Drive] --> B(fab:fa-github Push)
    B --> C[🚀 Launch]
    C --> D[fa:fa-check]`, 4, 3, 0, ['Drive', 'Push', '🚀 Launch']],
  comments: [`flowchart TD
    // how the day goes
    A[Up] --> B[Out] // before eight
    # not real
    B --> C[Home] %% late
    \`\`\``, 3, 2, 0, ['Out', 'Home']],
  commas: [`flowchart TD
    A[Boss] --> B[Ann], C[Ben], D[Cleo]
    B, C --> E[Report]`, 5, 5, 0, ['Cleo', 'Report']],
  // ---------- frames ----------
  nested: [`flowchart TB
    subgraph cloud [Cloud]
      direction TB
      subgraph net1 [Public network]
        LB[Load balancer]
      end
      subgraph net2 [Private network]
        direction LR
        W1[Web 1]
        W2[Web 2]
        W3[Web 3]
        subgraph data [Data]
          DB[(Primary)] --> R[(Replica)]
        end
      end
    end
    U((User)) --> LB
    LB --> W1 & W2 & W3
    W1 --> DB
    W2 --> DB
    W3 --> DB`, 7, 8, 4, ['Private network', 'Replica']],
  frameEnds: [`flowchart LR
    subgraph Front
      a1[Form] --> a2[Check]
    end
    subgraph Back
      b1[Queue] --> b2[Worker]
    end
    subgraph Nothing
    end
    Front --> Back
    Back --> Nothing
    Front -->|logs| log[(Log)]`, 6, 5, 2, ['Nothing', 'logs']],
  frameNamedLikeBox: [`graph TD
    subgraph Backend
      Backend[Backend server] --> DB[(Data)]
    end
    App --> Backend
    Backend --> Mail`, 4, 3, 1, ['Backend server', 'Mail']],
  laterFrames: [`graph TD
    A[Idea] --> B[Sketch]
    B --> C[Build]
    C --> D[Test]
    D --> E[Launch]
    subgraph "Phase 1: think"
      A
      B
    end
    subgraph "Phase 2: do"
      C
      D
    end`, 5, 4, 2, ['Phase 1: think', 'Phase 2: do']],
  backForth: [`flowchart TD
    subgraph app [App]
      UI[Screen]
      State[State]
      UI --> State
    end
    subgraph api [Server]
      Auth[Sign in]
      Data[Read data]
      Auth --> Data
    end
    State -->|asks| Auth
    Data -->|answers| UI
    Data --> DB[(Tables)]
    DB --> Data`, 5, 6, 2],
  ownDirection: [`flowchart TD
    A[Start] --> steps
    subgraph steps [Three steps]
      direction LR
      s1[Wash] --> s2[Cut] --> s3[Cook]
    end
    steps --> B[Eat]`, 5, 4, 1],
  // ---------- large, wide, dense ----------
  wide: [`flowchart LR
    A[Collect requirements] --> B[Write the specification] --> C[Design the interface] --> D[Build a prototype] --> E[Test with five people] --> F{Good enough?} -->|yes| G[Release]
    F -->|no| C`, 7, 7, 0],
  family: [`graph TD
    CEO[Managing director] --> CTO[Technology]
    CEO --> CFO[Finance]
    CEO --> COO[Operations]
    CEO --> CMO[Marketing]
    CTO --> Dev[Development]
    CTO --> IT[IT support]
    CTO --> QA[Quality]
    CFO --> Acc[Accounting]
    CFO --> Pay[Payroll]
    COO --> Log[Logistics]
    COO --> Buy[Purchasing]
    CMO --> Web[Website]
    CMO --> Ads[Campaigns]
    CMO --> PR[Press]`, 15, 14, 0],
  support: [`flowchart TD
    A[Printer does not print] --> B{Is it switched on?}
    B -->|No| C[Switch it on]
    C --> Z{Does it print now?}
    B -->|Yes| D{Paper in the tray?}
    D -->|No| E[Put paper in]
    E --> Z
    D -->|Yes| F{Red light?}
    F -->|Yes| G[Open the cover and take the jammed paper out]
    G --> Z
    F -->|No| H{Connected to the Wi-Fi?}
    H -->|No| I[Connect it again]
    I --> Z
    H -->|Yes| J[Restart the Mac and the printer]
    J --> Z
    Z -->|Yes| K([Done])
    Z -->|No| L[/Call the service/]`, 13, 16, 0],
  crossing: [`flowchart LR
    A1 --> B2
    A1 --> B3
    A2 --> B1
    A2 --> B3
    A3 --> B1
    A3 --> B2
    B1 --> C
    B2 --> C
    B3 --> C`, 7, 9, 0],
  loops: [`flowchart TD
    A[Wait] --> A
    A -->|event| B[Handle it]
    B --> B
    B -->|retry| B
    B --> A
    B --> C[Stop]`, 3, 5, 0, ['retry']],
  parts: [`flowchart TD
    A[Plan A] --> B[Do it]
    C[Plan B] --> D[Do it slowly] --> E[Rest]
    F[Alone]
    G[Also alone]`, 7, 3, 0, ['Also alone']],
  long: [`flowchart TD
    A[This is a very long sentence that a model wrote into a single box although nobody should ever do that because it is hard to read and does not fit anywhere] --> B{And here is a decision with far too many words in it, so many that the diamond has to become really large?}
    B -->|a label on a line that is much longer than a label should be| C[Donaudampfschifffahrtsgesellschaftskapitänsmütze]
    B -->|short| D[Ok]`, 4, 3, 0],
  scripts: [`flowchart TD
    A[明天早上先看一下天气预报再决定] --> B{下雨吗?}
    B -->|是| C[هل سنذهب غدا إلى المتحف؟]
    B -->|否| D[Πάμε στη θάλασσα]
    C --> E[👨‍👩‍👧 zu Hause]`, 5, 4, 0, ['下雨吗?', '是']],
  // ---------- states ----------
  battery: [`stateDiagram-v2
    [*] --> Full
    Full --> InUse : lid opens
    InUse --> Asleep : lid closes
    Asleep --> InUse : lid opens
    InUse --> Empty : after 15 h
    Empty --> Full : 2 h at the cable
    Full --> [*]
    note right of Asleep : loses about 1 % a night`, 6, 7, 0, ['lid opens', 'loses about 1 % a night']],
  player: [`stateDiagram-v2
    direction LR
    [*] --> Idle
    state "Playing a song" as Play
    Idle --> Play: play
    Play --> Paused: pause
    Paused --> Play: play
    Play --> Idle: stop
    Paused --> Idle: stop
    Play --> [*]`, 5, 7, 0, ['Playing a song', 'stop']],
  composite: [`stateDiagram-v2
    [*] --> Open
    state Open {
        [*] --> Editing
        Editing --> Saving : ⌘S
        Saving --> Editing : done
        state Saving {
            [*] --> Writing
            Writing --> Checking
            Checking --> [*]
        }
    }
    Open --> Closed : close
    Closed --> [*]
    note left of Closed
        Nothing is lost,
        the text is on the disk.
    end note`, 9, 9, 2, ['Writing', 'close', 'Nothing is lost,\nthe text is on the disk.']],
  choices: [`stateDiagram-v2
    state check <<choice>>
    state split <<fork>>
    state meet <<join>>
    [*] --> Paid
    Paid --> check
    check --> split : amount is right
    check --> Refund : too much
    split --> Pack
    split --> Invoice
    Pack --> meet
    Invoice --> meet
    meet --> Sent
    Sent --> [*]
    Refund --> [*]`, 10, 11, 0, ['amount is right']],
  sloppyStates: [`stateDiagram
    [*] -> Not started
    Not started -> In progress: somebody begins
    In progress --> Done : finished
    In progress --> Blocked
    Blocked : waits for an answer
    Blocked --> In progress
    Done --> [*]
    state Archived
    hide empty description`, 7, 6, 0, ['Not started', 'waits for an answer', 'Archived', 'somebody begins']],
};
const SOURCES = Object.fromEntries(Object.entries(SAMPLES).map(([name, [source]]) => [name, source]));
const WIDTHS = [320, 460, 680, 1000];
const read = (source) => flow.read(lines(source));
const draw = (source, width = 680) => drawn(flow, source, { width });
const textsOf = (model) => [...model.nodes, ...model.groups, ...model.edges, ...model.nodes.flatMap((node) => node.notes)].map((one) => one.text);

// ---------- what must be true of every figure ----------
const near = (a, b, by = 0.6) => Math.abs(a - b) <= by;
const meet = (a, b, by = 0) => a.x + by < b.x + b.w && b.x + by < a.x + a.w && a.y + by < b.y + b.h && b.y + by < a.y + a.h;
const holds = (a, b, by) => b.x >= a.x + by && b.y >= a.y + by && b.x + b.w <= a.x + a.w - by && b.y + b.h <= a.y + a.h - by;

/** Everything that is wrong with a layout. */
function faults(graph, out) {
  const wrong = [];
  const above = new Map([...graph.nodes, ...graph.groups].map((one) => [one.id, one.group ?? null]));
  const around = (id) => { const list = []; for (let up = above.get(id); up; up = above.get(up)) list.push(up); return list; };
  const picture = { x: 0, y: 0, w: out.w, h: out.h };
  const inside = (what, box) => { if (!Object.values(box).slice(0, 4).every(Number.isFinite) || !holds(picture, box, -0.01)) wrong.push(`${what} leaves the picture`); };
  for (const { id } of graph.nodes) if (!out.nodes.has(id)) wrong.push(`${id} is missing`);
  for (const { id } of graph.groups) if (!out.groups.has(id)) wrong.push(`frame ${id} is missing`);

  const boxes = [...out.nodes].flatMap(([id, { x, y, w, h, notes }]) => [[id, { x, y, w, h }, id], ...notes.map((note, i) => [`note ${i} of ${id}`, note, id])]);
  boxes.forEach(([name, box], i) => {
    inside(name, box);
    for (const [other, two] of boxes.slice(i + 1)) if (meet(box, two, -8)) wrong.push(`${name} and ${other} are too close`);
  });
  const frames = [...out.groups].map(([id, { x, y, w, h }]) => [id, { x, y, w, h }]);
  for (const [id, frame] of frames) {
    inside(`frame ${id}`, frame);
    for (const [name, box, owner] of boxes) if (around(owner).includes(id) ? !holds(frame, box, 8) : meet(frame, box)) wrong.push(`frame ${id} goes through ${name}`);
    for (const [other, two] of frames) if (id < other && !around(id).includes(other) && !around(other).includes(id) && meet(frame, two)) wrong.push(`frames ${id} and ${other} meet`);
  }
  const titles = graph.groups.filter((group) => group.title).map((group) => [`title of ${group.id}`, { ...out.groups.get(group.id).title, ...group.title }]);
  for (const [name, title] of titles) { inside(name, title); for (const [other, box] of boxes) if (meet(title, box)) wrong.push(`${name} lies on ${other}`); }

  const labels = [];
  const pieces = [];
  out.edges.forEach((edge, i) => {
    const { from, to, label } = graph.edges[i];
    // Only two kinds have no line: a second one from a box to itself, and one from a frame to what is in it.
    if (!edge) { if (from === to ? !graph.edges.slice(0, i).some((one) => one.from === from && one.to === to) : !around(from).includes(to) && !around(to).includes(from)) wrong.push(`line ${i} is missing`); return; }
    const ends = [[edge.parts[0][0], from], [edge.parts.at(-1).at(-1), to]];
    for (const [[x, y], id] of ends) {
      const { x: a, y: b, w, h } = out.nodes.get(id) ?? out.groups.get(id);
      const at = ((near(x, a) || near(x, a + w)) && y >= b - 0.6 && y <= b + h + 0.6) || ((near(y, b) || near(y, b + h)) && x >= a - 0.6 && x <= a + w + 0.6);
      // With an inset the line ends at the shape, which lies inside of its box.
      if (!at && !graph.nodes.find((node) => node.id === id)?.inset) wrong.push(`line ${i} does not end at ${id}`);
      if (!holds({ x: a, y: b, w, h }, { x, y, w: 0, h: 0 }, -0.6)) wrong.push(`line ${i} does not reach ${id}`);
    }
    if (Boolean(label) !== Boolean(edge.label)) wrong.push(`the words of line ${i} are missing`);
    if (edge.label) { labels.push([`words of line ${i}`, edge.label]); inside(`words of line ${i}`, edge.label); }
    for (const part of edge.parts) for (let k = 1; k < part.length; k += 1) {
      const [[a, b], [c, d]] = [part[k - 1], part[k]];
      if (!near(a, c, 0.01) && !near(b, d, 0.01)) wrong.push(`line ${i} is slanted`);
      const piece = { x: Math.min(a, c), y: Math.min(b, d), w: Math.abs(a - c), h: Math.abs(b - d) };
      inside(`line ${i}`, piece);
      pieces.push([i, piece]);
    }
  });
  const shapes = new Map(graph.nodes.map((node) => [node.id, Boolean(node.inset)]));
  for (const [i, piece] of pieces) {
    const { from, to } = graph.edges[i];
    for (const [name, { x, y, w, h }, owner] of boxes) {
      if (shapes.get(owner) && name === owner && (owner === from || owner === to)) continue;
      if (meet(piece, { x: x + 1, y: y + 1, w: w - 2, h: h - 2 })) wrong.push(`line ${i} goes through ${name}`);
    }
    for (const [name, box] of [...labels, ...titles]) if (meet(piece, box)) wrong.push(`line ${i} goes through the ${name}`);
  }
  labels.forEach(([name, label], i) => {
    for (const [other, box] of [...boxes, ...titles, ...labels.slice(i + 1)]) if (meet(label, box)) wrong.push(`the ${name} lie on ${other}`);
  });
  return wrong;
}

/** Any graph, the same one for the same seed. */
function anyGraph(seed, { nodes: n = 12, edges: m = 14, groups: g = 0, labels = 0.3, back = 0.1, notes = 0, direction = 'TD' }) {
  let state = (seed * 2654435761) % 4294967296 || 1;
  const random = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 4294967296; };
  const size = (least, more) => 2 * Math.round((least + random() * more) / 2);
  const one = (list) => list[Math.floor(random() * list.length)];
  const groups = [];
  for (let i = 0; i < g; i += 1) groups.push({ id: `g${i}`, group: i && random() < 0.4 ? one(groups).id : null, direction: random() < 0.2 ? 'LR' : undefined, title: random() < 0.8 ? { w: size(30, 120), h: 16 } : undefined });
  const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, w: size(50, 130), h: size(34, 50), group: g && random() < 0.7 ? one(groups).id : null, notes: random() < notes ? [{ w: 90, h: 40, side: random() < 0.5 ? 'left' : 'right' }] : [] }));
  const edges = Array.from({ length: m }, () => {
    let [a, b] = [Math.floor(random() * n), Math.floor(random() * n)];
    if (a > b && random() > back) [a, b] = [b, a];
    return { from: g && random() < 0.05 ? one([...nodes, ...groups]).id : `n${a}`, to: `n${b}`, label: random() < labels ? { w: size(20, 80), h: 16 } : undefined };
  });
  return { direction, nodes, groups, edges };
}

// ---------- reading ----------
test('every block is read with its boxes, its lines, its frames and its words', () => {
  assert.ok(Object.keys(SAMPLES).length >= 40);
  for (const [name, [source, boxes, edges, frames, words = []]] of Object.entries(SAMPLES)) {
    const model = read(source);
    assert.deepEqual([model?.nodes.length, model?.edges.length, model?.groups.length], [boxes, edges, frames], name);
    for (const text of words) assert.ok(textsOf(model).includes(text), `${name}: "${text}" is not in ${JSON.stringify(textsOf(model))}`);
  }
});

test('shapes and lines are what their signs say', () => {
  assert.deepEqual(read(SOURCES.shapes).nodes.map((node) => node.shape), ['box', 'round', 'pill', 'double', 'store', 'circle', 'ring', 'choice', 'hex', 'lean', 'leanback', 'trapup', 'trapdown', 'flag']);
  assert.deepEqual(read(SOURCES.named).nodes.map((node) => [node.text, node.shape]).sort(), [['Customer table', 'store'], ['D', 'box'], ['Known?', 'choice'], ['User types a name', 'box']]);
  const sign = { arrow: '>', circle: 'o', cross: 'x', null: '' };
  const looks = (source) => read(source).edges.map(({ tail, style, head }) => `${tail === 'arrow' ? '<' : sign[tail]} ${style} ${sign[head]}`.trim());
  assert.deepEqual(looks(SOURCES.arrows), ['solid >', 'solid', 'dashed >', 'thick >', 'solid o', 'solid x', '< solid >', 'o solid o', 'x solid x', 'dashed', 'thick', 'none', 'solid >']);
  assert.deepEqual(read(SOURCES.words).edges.map(({ text, style, head }) => [text, style, head]), [
    ['one', 'solid', 'arrow'], ['two', 'solid', 'arrow'], ['three', 'dashed', 'arrow'], ['four', 'thick', 'arrow'], ['five', 'solid', null], ['six, (seven)', 'solid', null], ['eight | nine', 'dashed', 'arrow'], ['ten', 'solid', 'arrow'],
  ]);
  assert.deepEqual(read(SOURCES.otherArrows).edges.map(({ from, to }) => from + to), ['AB', 'BC', 'CD', 'DE', 'EF', 'FG', 'GH', 'HI'], 'an arrow that points back is a line in the other direction');
});

test('a chain connects each with each, also over several lines', () => {
  assert.deepEqual(read(SOURCES.chains).edges.map(({ from, to }) => from + to), ['AC', 'AD', 'BC', 'BD', 'CE', 'DE', 'EF', 'FG', 'FH']);
  assert.deepEqual(read(SOURCES.brokenChain).edges.map(({ from, to }) => from + to), ['AB', 'BC', 'CD']);
  assert.deepEqual(read(SOURCES.commas).edges.map(({ from, to }) => from + to), ['AB', 'AC', 'AD', 'BE', 'CE']);
});

test('a box is in its frame, wherever the frame is written', () => {
  const homes = (source) => { const { nodes, groups } = read(source); const name = (id) => groups.find((group) => group.id === id)?.text ?? ''; return Object.fromEntries(nodes.map((node) => [node.id, name(node.group)])); };
  assert.deepEqual(homes(SOURCES.laterFrames), { A: 'Phase 1: think', B: 'Phase 1: think', C: 'Phase 2: do', D: 'Phase 2: do', E: '' });
  assert.deepEqual(homes(SOURCES.frameNamedLikeBox), { Backend: 'Backend', DB: 'Backend', App: '', Mail: '' });
  assert.deepEqual(homes(SOURCES.noEnd), { A: 'Kitchen', B: 'Kitchen', C: 'Room', D: 'Kitchen' });
  const { groups, edges } = read(SOURCES.nested);
  const [cloud, , net2, data] = groups;
  assert.deepEqual([cloud.group, net2.group, data.group, net2.direction], [null, cloud.id, net2.id, 'LR']);
  assert.equal(edges.length, 8);
  // Nobody can take the name that a frame has inside.
  assert.deepEqual(read('graph TD\nsubgraph x\nframe 0 --> b\nend\n"<br>frame 0" --> start').nodes.map((node) => node.text), ['frame 0', 'b', 'start']);
  // Frames in frames without a box: the innermost one is the box.
  const { nodes, groups: around } = read('graph TD\nsubgraph A\nsubgraph B\nsubgraph C\nend\nend\nend\nD --> A');
  assert.deepEqual([nodes.map((node) => node.text).sort(), around.map((group) => group.text)], [['C', 'D'], ['A', 'B']]);
});

test('states have their start, their end, notes and choices', () => {
  const { nodes, edges, states } = read(SOURCES.battery);
  assert.equal(states, true);
  assert.deepEqual(nodes.filter((node) => !node.text).map((node) => node.shape), ['dot', 'end']);
  assert.deepEqual(nodes.find((node) => node.id === 'Asleep').notes, [{ text: 'loses about 1 % a night', side: 'right' }]);
  assert.equal(edges.find((edge) => edge.from === 'Empty').text, '2 h at the cable');
  const composite = read(SOURCES.composite);
  assert.equal(composite.nodes.filter((node) => node.shape === 'dot').length, 3, 'every state with states in it has a start of its own');
  assert.deepEqual(read(SOURCES.choices).nodes.filter((node) => node.shape).map((node) => node.shape).sort(), ['bar', 'bar', 'choice', 'dot', 'end']);
});

test('of colours only the nearest one of ours is left', () => {
  const known = { '#f9f': 'violet', '#ff6b6b': 'rose', '#ffcc00': 'amber', '#90EE90': 'green', '#2a9d8f': 'teal', '#bbf': 'blue', 'rgb(208, 235, 255)': 'blue', 'hsl(270, 80%, 60%)': 'violet', '#888888': 'gray', lightgreen: 'green', LightBlue: 'blue' };
  for (const [css, name] of Object.entries(known)) assert.equal(flow.nearest(css), name, css);
  for (const css of ['#fff', 'white', '#000', 'url(https://a.example/x)', 'var(--x)', 'constructor', '', undefined]) assert.equal(flow.nearest(css), null, String(css));
  assert.deepEqual(read(SOURCES.styles).nodes.map((node) => node.color), ['rose', 'green', 'blue', null]);
});

test('nothing useful or too much gives no figure', () => {
  const boxes = (n) => `graph TD\n${Array.from({ length: n / 2 }, (_, i) => `a${i} --> b${i}`).join('\n')}`;
  assert.equal(read(boxes(150)).nodes.length, 150);
  assert.equal(read(`${boxes(150)}\nc`), null);
  assert.equal(read(`graph TD\n${'a --> b\n'.repeat(300)}`).edges.length, 300);
  assert.equal(read(`graph TD\n${'a --> b\n'.repeat(301)}`), null);
  assert.equal(read('graph TD\na & b & c & d & e & f & g & h & i & j --> k & l & m & n & o & p & q & r & s & t\n'.repeat(4)), null, 'also when few lines make many');
  for (const source of ['', 'graph', 'flowchart TD', 'flowchart TD\n%% nothing', 'graph TD\n---', 'stateDiagram-v2\n}\n}', 'graph TD\nend\nend', 'flowchart TD\nstyle A fill:red']) assert.equal(draw(source), null, JSON.stringify(source));
});

// ---------- where everything stands ----------
test('in every width no box lies on another one, every line ends at its boxes, and nothing leaves the picture', () => {
  for (const [name, source] of Object.entries(SOURCES)) for (const width of WIDTHS) {
    const plan = flow.best(read(source), width);
    assert.deepEqual(faults(plan, plan.place), [], `${name} at ${width}`);
  }
});

test('so it is for any graph up to 150 boxes, and for the same graph it is always the same', () => {
  const kinds = [
    [60, { }], [60, { nodes: 10, edges: 25, back: 0.4 }], [40, { nodes: 20, edges: 30, labels: 1, back: 0.3 }], [60, { groups: 4, edges: 18, back: 0.2 }], [30, { nodes: 40, edges: 50, groups: 12, back: 0.3 }],
    [40, { nodes: 10, notes: 0.5, back: 0.5 }], [10, { nodes: 20, edges: 4 }], [4, { nodes: 150, edges: 170 }], [4, { nodes: 150, edges: 300, back: 0.3 }], [4, { nodes: 130, edges: 300, groups: 20, back: 0.2 }],
  ];
  for (const [count, options] of kinds) for (let seed = 1; seed <= count; seed += 1) {
    const direction = ['TD', 'LR', 'BT', 'RL'][seed % 4];
    const graph = anyGraph(seed, { ...options, direction });
    const before = JSON.stringify(graph);
    const out = layout(graph, { width: 700 });
    assert.deepEqual(faults(graph, out), [], JSON.stringify({ seed, direction, ...options }));
    assert.equal(JSON.stringify(graph), before, 'the graph itself stays as it was');
    if (seed <= 3) assert.deepEqual(layout(JSON.parse(before), { width: 700 }), out);
  }
});

test('a tree is even: who has others below stands in their middle', () => {
  const { place } = flow.best(read(SOURCES.family.replace('TD', 'LR')), 680);
  const middle = (id) => place.nodes.get(id).y + place.nodes.get(id).h / 2;
  for (const [id, kids] of Object.entries({ CTO: ['Dev', 'QA'], CFO: ['Acc', 'Pay'], COO: ['Log', 'Buy'], CMO: ['Web', 'PR'], CEO: ['CTO', 'CMO'] })) assert.ok(near(middle(id), (middle(kids[0]) + middle(kids[1])) / 2, 18), `${id}: ${middle(id)}, ${kids.map(middle)}`);
});

test('lines are calm: none makes a small step aside', () => {
  const steps = [];
  for (const [name, source] of Object.entries(SOURCES)) for (const width of WIDTHS) {
    flow.best(read(source), width).place.edges.forEach((edge, i) => {
      for (const part of edge?.parts ?? []) for (let k = 2; k < part.length - 1; k += 1) {
        const [before, [a, b], [c, d]] = [part[k - 2], part[k - 1], part[k]];
        const next = part[k + 1];
        const far = Math.abs(a - c) + Math.abs(b - d);
        // Between two pieces that go the same way.
        if (far < 12 && Math.sign(a - before[0]) === Math.sign(next[0] - c) && Math.sign(b - before[1]) === Math.sign(next[1] - d)) steps.push(`${name} at ${width}: line ${i} ${far}`);
      }
    });
  }
  assert.deepEqual(steps, []);
});

test('the room decides: a wide figure turns, and no letter gets smaller than 11 px', () => {
  assert.equal(flow.best(read(SOURCES.wide), 1400).direction, 'LR');
  assert.equal(flow.best(read(SOURCES.wide), 460).direction, 'TD');
  assert.equal(flow.best(read(SOURCES.trip), 1400).direction, 'TD', 'what fits stays as it was written');
  for (const [name, source] of Object.entries(SOURCES)) for (const width of WIDTHS) {
    const figure = draw(source, width);
    const scale = Number(/scale\(([\d.]+)\)/.exec(figure.el.children[0].attributes.transform)[1]);
    const least = Math.min(...all(figure.el).filter((one) => one.tag === 'text').map((one) => Number(one.attributes['font-size']))) * scale;
    assert.ok(least >= 10.99, `${name} at ${width}: ${least} px`);
    // Then it is wider than the column instead, and as large as it was meant.
    assert.ok(figure.w <= width + 4 || scale === 1, `${name} at ${width}: ${figure.w}`);
  }
  assert.ok(draw(SOURCES.support, 320).w > 320);
});

// ---------- drawing ----------
test('it has a name and says in sentences what it shows', () => {
  const trip = draw(SOURCES.trip);
  assert.equal(trip.name, 'Flowchart');
  assert.equal(trip.says[0], 'Look at the weather, then Rain, or wind (over 50 km/h)?');
  assert.ok(trip.says.includes('Rain, or wind (over 50 km/h)? yes: Oceanarium, then a long lunch'), JSON.stringify(trip.says));
  assert.ok(draw(SOURCES.services).says.includes('Client: Browser, React app'));
  const battery = draw(SOURCES.battery);
  assert.equal(battery.name, 'States');
  assert.equal(battery.says[0], 'Start, then Full');
  assert.ok(battery.says.includes('Note at Asleep: loses about 1 % a night'));
  assert.equal(draw(`---\ntitle: A day in Lisbon\n---\n${SOURCES.trip.split('\n').slice(1).join('\n')}`).name, 'A day in Lisbon');
  for (const [name, source] of Object.entries(SOURCES)) for (const line of draw(source).says) assert.ok(line && !/\n|undefined|null/.test(line), `${name}: ${line}`);
});

test('a choice, a fork and a join have words of their own, and only the beginning is called so', () => {
  assert.deepEqual(draw(SOURCES.choices).says, ['Start, then Paid', 'Paid, then Choice', 'Choice, amount is right: Fork', 'Choice, too much: Refund', 'Fork, then Pack', 'Fork, then Invoice', 'Pack, then Join', 'Invoice, then Join', 'Join, then Sent', 'Sent, then End', 'Refund, then End']);
  const two = draw('stateDiagram-v2\n state a <<choice>>\n state b [[choice]]\n state "Is it paid?" as c\n state d <<join>>\n [*] --> a\n a --> b: no\n a --> c: yes\n b --> d\n c --> d\n d --> [*]').says;
  assert.deepEqual(two, ['Start, then Choice 1', 'Choice 1, no: Choice 2', 'Choice 1, yes: Is it paid?', 'Choice 2, then Join', 'Is it paid? then Join', 'Join, then End'].map((line) => line.replace('paid? then', 'paid?, then')));
});

test('every word is in the picture, and lines that nobody should see are not', () => {
  for (const name of ['trip', 'services', 'words', 'composite', 'parts']) {
    const shown = wordsOf(draw(SOURCES[name]).el).join(' ');
    for (const text of textsOf(read(SOURCES[name]))) for (const word of text.split(/\s+/)) assert.ok(shown.includes(word), `${name}: ${word}`);
  }
  const paths = (source) => all(draw(source).el).filter((one) => /\bhs-lc-fig-line\b/.test(one.attributes.class ?? '')).length;
  assert.equal(paths('graph LR\nA ~~~ B'), 0);
  assert.equal(paths('graph LR\nA --> B'), 1);
});

test('a stranger\'s words are only words', () => {
  for (const width of WIDTHS) {
    const { el, name, says } = draw(SOURCES.hostile, width);
    assert.ok(wordsOf(el).join(' ').includes('<script>alert(2)</script>'));
    assert.ok(!/alert\((?:4|5|6)\)|example/.test([name, ...says, written(el)].join(' ')), 'links, clicks and styles are not there at all');
    for (const one of all(el)) for (const [key, value] of Object.entries(one.attributes)) assert.ok(!/script|example|alert|url|:|&/.test(value), `${key}="${value}"`);
  }
});

test('half and broken blocks give a figure that can be read, or none', () => {
  let some = 0;
  for (const source of broken(Object.values(SOURCES), 500)) {
    try {
      const model = read(source);
      if (!model) continue;
      const plan = flow.best(model, 460);
      assert.deepEqual(faults(plan, plan.place), []);
      assert.ok(draw(source, 460).says.every((line) => typeof line === 'string'));
      some += 1;
    } catch (error) { throw new Error(`${error.message} in\n${source}`, { cause: error }); }
  }
  assert.ok(some > 400, `${some}`);
});

test('it is quick, also with 150 boxes', () => {
  for (const [name, source] of Object.entries(SOURCES)) { const ms = quickest(() => draw(source), 60); assert.ok(ms < 60, `${name}: ${ms} ms`); }
  for (let seed = 1; seed <= 4; seed += 1) for (const options of [{ nodes: 150, edges: 170 }, { nodes: 150, edges: 300, back: 0.3 }, { nodes: 130, edges: 300, groups: 20 }]) {
    const graph = anyGraph(seed, options);
    const ms = quickest(() => layout(graph, { width: 700 }), 100);
    assert.ok(ms < 100, `${JSON.stringify(options)}: ${ms} ms`);
  }
});

test('something hostile ends soon as well', () => {
  const starts = ['', 'style ', 'subgraph ', 'state ', 'A["', 'A -- ', 'A@{'];
  const pieces = ['[', '(', '{', '"', '|', '-', '-->', ' ', 'a ', 'a-', 'a & ', '@{', ':::', '.', '=', '<', '—', 'a[b', 'a(b', '-- a [', '&lt;', '**', '<b'];
  for (const head of ['flowchart TD', 'stateDiagram-v2']) for (const start of starts) for (const piece of pieces) {
    const row = (start + piece.repeat(2000)).slice(0, 2000);
    const block = lines(`${head}\n${`${row}\n`.repeat(99)}`);
    const before = performance.now();
    drawn({ ...flow, draw: (_, options) => flow.draw(block, options) }, '');
    const ms = performance.now() - before;
    assert.ok(ms < 1500, `${JSON.stringify([head, start, piece])}: ${ms} ms`);
  }
});

// ---------- the real thing ----------
await build();
test('in the real WebKit, with the real font, all words are inside of their shapes', { skip }, async () => {
  const { result, noise } = await play('start,bare', `
    const { lines } = await import('/web/studio/pages/local-chat/rich/draw.mjs');
    const flow = await import('/web/studio/pages/local-chat/rich/flow.mjs');
    const { formatMessage } = await import('/web/lib/i18n.mjs');
    const sheet = document.createElement('link'); sheet.rel = 'stylesheet'; sheet.href = '/web/studio/pages/local-chat/rich/figure.css';
    await new Promise((done) => { sheet.onload = done; document.head.append(sheet); });
    const place = document.createElement('figure'); place.className = 'hs-lc-fig'; place.style.cssText = 'position:fixed;inset:0;overflow:auto'; document.body.append(place);
    const wrong = []; let [slowest, words, boxed] = [0, 0, 0];
    for (const [name, source] of Object.entries(${JSON.stringify(SOURCES)})) for (const width of [460, 680]) {
      const before = performance.now();
      const out = flow.draw(lines(source), { t: (key, params) => formatMessage(flow.STRINGS[key], params), width });
      slowest = Math.max(slowest, performance.now() - before);
      place.replaceChildren(out.el);
      const boxOf = (el) => { const { x, y, width: w, height: h } = el.getBBox(); return { text: el.textContent, el, x1: x, x2: x + w, y1: y + h * 0.18, y2: y + h * 0.82 }; };
      const texts = [...out.el.querySelectorAll('text')].map(boxOf);
      const at = name + ' at ' + width + ': ';
      texts.forEach((a, i) => {
        words += 1;
        for (const b of texts.slice(i + 1)) if (a.x1 < b.x2 && b.x1 < a.x2 && a.y1 < b.y2 && b.y1 < a.y2) wrong.push(at + '"' + a.text + '" lies on "' + b.text + '"');
        // A box is a group with its shape first, a note one with a rect. What has neither is written on a line or on a frame.
        if (a.el.parentNode === out.el.firstElementChild) return;
        const first = a.el.parentNode.firstElementChild;
        const shape = first.tagName === 'g' ? first.firstElementChild : first.classList.contains('hs-lc-fig-box') ? first : null;
        if (!shape) return;
        boxed += 1;
        const move = first.tagName === 'g' ? first.transform.baseVal.getItem(0).matrix : { e: 0, f: 0 };
        for (const x of [a.x1, a.x2]) for (const y of [a.y1, a.y2]) if (!shape.isPointInFill(new DOMPoint(x - move.e, y - move.f))) { wrong.push(at + '"' + a.text + '" looks out of its box'); return; }
      });
    }
    return { wrong, slowest, words, boxed };`);
  assert.equal(noise, '');
  assert.deepEqual(result.wrong, []);
  assert.ok(result.words > 600 && result.boxed > 500, `${result.words}, ${result.boxed}`);
  assert.ok(result.slowest < 150, `${result.slowest} ms`);
});
