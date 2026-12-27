// Sequence diagrams (rich/sequence.mjs) as local models write them, with their mistakes: what is understood, and that the picture can be read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { all, broken, check, drawn, quickest, real, wordsOf, written } from './kinds-check.mjs';
import { build, skip } from './tool.mjs';

const kind = await import('../../../Capiz/Web/studio/pages/local-chat/rich/sequence.mjs');
const draw = (source, options) => drawn(kind, source, options);
const says = (source) => draw(source).says;

const LONG = 'Could you please have a look at the contract that I sent you yesterday evening and tell me whether paragraph seven is really what we had agreed on last week';
/** name: [the block, what VoiceOver says about it] */
const SAMPLES = {
  order: ['sequenceDiagram\n    autonumber\n    participant Y as You\n    participant S as Shop\n    Y->>S: Order\n    S-->>Y: Laptop arrives\n    Note over Y,S: 14 days to change your mind\n    alt You keep it\n        Y->>S: Nothing to do\n    else You send it back\n        Y->>S: Say so in writing\n        S-->>Y: Money back\n    end',
    ['1. You to Shop: Order', '2. Shop to You: Laptop arrives', 'Note: 14 days to change your mind', 'If You keep it', '3. You to Shop: Nothing to do', 'Else You send it back', '4. You to Shop: Say so in writing', '5. Shop to You: Money back', 'End of: If You keep it']],
  login: ['sequenceDiagram\n    actor User\n    participant Browser\n    participant API as API Gateway\n    participant Auth as Auth Service\n    participant DB as Database\n    User->>+Browser: Enter e-mail and password\n    Browser->>+API: POST /login\n    API->>+Auth: Check credentials\n    Auth->>+DB: SELECT user WHERE email = ?\n    DB-->>-Auth: User row\n    Auth->>Auth: Compare the hash of the password\n    alt Password is right\n        Auth-->>API: Token (valid for 15 minutes)\n        API-->>Browser: 200 OK, sets a cookie\n        Browser-->>User: Shows the start page\n    else Password is wrong\n        Auth-->>-API: 401 Unauthorized\n        API-->>-Browser: 401\n        Browser--x-User: Error message\n    end\n    Note right of DB: Only the hash is stored, never the password itself',
    ['User to Browser: Enter e-mail and password', 'Browser to API Gateway: POST /login', 'API Gateway to Auth Service: Check credentials', 'Auth Service to Database: SELECT user WHERE email = ?', 'Database to Auth Service: User row', 'Auth Service to Auth Service: Compare the hash of the password', 'If Password is right', 'Auth Service to API Gateway: Token (valid for 15 minutes)', 'API Gateway to Browser: 200 OK, sets a cookie', 'Browser to User: Shows the start page', 'Else Password is wrong', 'Auth Service to API Gateway: 401 Unauthorized', 'API Gateway to Browser: 401', 'Browser to User: Error message', 'End of: If Password is right', 'Note: Only the hash is stored, never the password itself']],
  // Nobody is introduced, names have blanks and hyphens, there is a ";" at each end and one inside the words.
  unnamed: ['sequenceDiagram\nWeb Client->>api-gateway: GET /orders;\napi-gateway->>order-service: list(id, 20); newest first\norder-service-->>api-gateway: 20 orders;\napi-gateway -->> Web Client : JSON',
    ['Web Client to api-gateway: GET /orders', 'api-gateway to order-service: list(id, 20); newest first', 'order-service to api-gateway: 20 orders', 'api-gateway to Web Client: JSON']],
  // Quotation marks everywhere, "as" the wrong way round (as in PlantUML), other capitals, the long name instead of the short one.
  quoted: ['sequenceDiagram\nparticipant "Web shop" as W\nparticipant B as "The bank"\n"W"->>B: "Pay 40 €, please"\nb-->>W: "Paid"\nThe bank->>W: Receipt',
    ['Web shop to The bank: Pay 40 €, please', 'The bank to Web shop: Paid', 'The bank to Web shop: Receipt']],
  // Arrows of a flowchart, a long dash, "=>", "→", an arrow without words, and one without the colon.
  arrows: ['sequenceDiagram\nparticipant A\nparticipant B\nA -->|asks| B\nB -- answers --> A\nA —> B: with a long dash\nA => B: fat\nB → A: one sign\nA->>B\nB->>A Thank you\nA <<->> B: both\nB<<--A: the other way',
    ['A to B: asks', 'B to A: answers', 'A to B: with a long dash', 'A to B: fat', 'B to A: one sign', 'A to B', 'B to A: Thank you', 'A to B: both', 'A to B: the other way']],
  // An "end" is missing at the end, one inside, and one is too many.
  ends: ['sequenceDiagram\nalt [Is open]\nloop Every day\nA->>B: Ask\nelse Is closed\nA->>C: Ask\nend\nend\nend\nopt Rain\nA->>A: Umbrella',
    ['If Is open', 'Repeat Every day', 'A to B: Ask', 'End of: Repeat Every day', 'Else Is closed', 'A to C: Ask', 'End of: If Is open', 'Optional Rain', 'A to A: Umbrella', 'End of: Optional Rain']],
  blocks: ['sequenceDiagram\n  box rgb(230,240,255) At home\n  actor A as Anna\n  participant T as Thermostat\n  end\n  participant C as Cloud\n  loop Every 10 minutes\n    T-)C: Temperature\n    opt Window is open\n      C--)A: "Close the window"\n    end\n  end\n  par Heating\n    T->>T: Turn on\n  and Message\n    T->>A: Warm in 20 minutes\n  end\n  rect rgb(200, 255, 200)\n    A->T: Thanks\n    T<<->>C: Sync\n  end\n  critical Connect\n   T->>C: Hello\n  option No network\n   T->>T: Try again later\n  end\n  break Cloud is gone\n   C-xT: Lost\n  end\n  Note left of A: Reads this on the way home',
    ['Repeat Every 10 minutes', 'Thermostat to Cloud: Temperature', 'Optional Window is open', 'Cloud to Anna: Close the window', 'End of: Optional Window is open', 'End of: Repeat Every 10 minutes', 'At the same time Heating', 'Thermostat to Thermostat: Turn on', 'And Message', 'Thermostat to Anna: Warm in 20 minutes', 'End of: At the same time Heating', 'Anna to Thermostat: Thanks', 'Thermostat to Cloud: Sync', 'Critical Connect', 'Thermostat to Cloud: Hello', 'If No network', 'Thermostat to Thermostat: Try again later', 'End of: Critical Connect', 'Stop Cloud is gone', 'Cloud to Thermostat: Lost', 'End of: Stop Cloud is gone', 'Note: Reads this on the way home']],
  // Everything that is only writing, for other programs, or for the mouse.
  clutter: ['---\ntitle: Tea\nconfig:\n  theme: dark\n---\n%%{init: {"theme":"forest"}}%%\nsequenceDiagram\n%% a comment\nparticipant K@{ "type": "queue" } as Kettle\nstyle K fill:#f9f\nclassDef hot fill:#f00\nlink K: Shop @ https://a.example/x->y\nclick K "https://a.example"\naccTitle: Tea\nYou->>K: **Boil**<br/>the water:::hot\nactivate K\nK-->>You: Done &amp; hot\ndeactivate K\ndeactivate K\ndestroy K',
    ['You to Kettle: Boil the water:::hot', 'Kettle to You: Done & hot']],
  notes: ['sequenceDiagram\nA->>B: Hello\nnote over A, B : small letters\nNote left A: no "of"\nNote right of B:said without a blank\nNote: nobody named\nNote over A\ntwo\nlines\nend note\nB->>A: Bye',
    ['A to B: Hello', 'Note: small letters', 'Note: no "of"', 'Note: said without a blank', 'Note: nobody named', 'Note: two lines', 'B to A: Bye']],
  chinese: ['sequenceDiagram\nparticipant 用户\nparticipant 服务器 as 天气服务器\n用户->>服务器：请求天气预报\n服务器-->>用户：明天有雨，请带伞\nNote over 用户,服务器：完成', ['用户 to 天气服务器: 请求天气预报', '天气服务器 to 用户: 明天有雨，请带伞', 'Note: 完成']],
  arabic: ['sequenceDiagram\nparticipant ع as العميل\nparticipant م as المتجر\nع->>م: أريد شراء كتاب\nم-->>ع: تفضل 😀', ['العميل to المتجر: أريد شراء كتاب', 'المتجر to العميل: تفضل 😀']],
  long: [`sequenceDiagram\nAlice->>Bob: ${LONG}\nBob->>Bob: Thinks about it for a very long time and then forgets that he wanted to answer at all\nNote left of Alice: She waits\nNote right of Bob: He sleeps, and nobody dares to wake him up because he was working all night\nNote over Alice,Bob: Donaudampfschifffahrtsgesellschaftskapitän`,
    [`Alice to Bob: ${LONG}`, 'Bob to Bob: Thinks about it for a very long time and then forgets that he wanted to answer at all', 'Note: She waits', 'Note: He sleeps, and nobody dares to wake him up because he was working all night', 'Note: Donaudampfschifffahrtsgesellschaftskapitän']],
  busy: ['sequenceDiagram\nA->>+B: one\nB->>+B: two\nB->>+C: three\nloop x\nalt y\npar z\nopt w\nC->>C: deep\nend\nend\nelse no\nC-->>-B: back\nend\nend\nB-->>-B: end\nB-->>A-: after the name\nA->>C: over B\nC->>A: A long text that goes over B and says a lot of things',
    ['A to B: one', 'B to B: two', 'B to C: three', 'Repeat x', 'If y', 'At the same time z', 'Optional w', 'C to C: deep', 'End of: Optional w', 'End of: At the same time z', 'Else no', 'C to B: back', 'End of: If y', 'End of: Repeat x', 'B to B: end', 'B to A: after the name', 'A to C: over B', 'C to A: A long text that goes over B and says a lot of things']],
  many: [`sequenceDiagram\n${Array.from({ length: 12 }, (_, i) => `participant P${i} as Department ${i}`).join('\n')}\n${Array.from({ length: 11 }, (_, i) => `P${i}->>P${i + 1}: Please sign`).join('\n')}\nP11-->>P0: All have signed`,
    [...Array.from({ length: 11 }, (_, i) => `Department ${i} to Department ${i + 1}: Please sign`), 'Department 11 to Department 0: All have signed']],
};
const SOURCES = Object.fromEntries(Object.entries(SAMPLES).map(([name, [source]]) => [name, source]));

test('what local models write is understood, with their mistakes', () => {
  for (const [name, [source, wanted]] of Object.entries(SAMPLES)) assert.deepEqual(says(source), wanted, name);
  assert.equal(draw(SOURCES.clutter).name, 'Tea');
  assert.equal(draw(SOURCES.order).name, 'Sequence diagram');
});

test('no words lie on others or on a line, and nothing leaves the picture, at every width', () => {
  for (const [name, source] of Object.entries(SOURCES)) for (const width of [320, 432, 640, 860]) check(draw(source, { width }), `${name} at ${width}`);
});

test('it stays within the room as long as it can be read, and gets wider with many people', () => {
  for (const name of ['order', 'quoted', 'arrows', 'blocks', 'chinese', 'long', 'busy']) assert.ok(draw(SOURCES[name], { width: 432 }).w <= 432, `${name}: ${draw(SOURCES[name], { width: 432 }).w}`);
  assert.ok(draw(SOURCES.login, { width: 670 }).w <= 670);
  const many = draw(SOURCES.many, { width: 432 });
  assert.ok(many.w > 900, 'twelve people are not pressed into 432 px');
  assert.ok(all(many.el).filter((one) => one.tag === 'text').every((one) => one.attributes['font-size'] >= 10));
});

test('people stand in the order in which they are named, and those of a box side by side', () => {
  const heads = (source) => wordsOf(draw(source).el).slice(-new Set(says(source).flatMap((line) => line.replace(/:.*/, '').split(' to '))).size);
  assert.deepEqual(heads('sequenceDiagram\nC->>A: 1\nA->>B: 2'), ['C', 'A', 'B']);
  assert.deepEqual(heads('sequenceDiagram\nparticipant B\nC->>A: 1\nA->>B: 2'), ['B', 'C', 'A']);
  assert.deepEqual(heads('sequenceDiagram\nA->>B: 1\nB->>C: 2\nbox Blue Team\nparticipant A\nparticipant C\nend'), ['A', 'C', 'B']);
});

test('arrows look like what they mean', () => {
  const parts = (arrow) => { const el = draw(`sequenceDiagram\nA${arrow}B: x`).el; return all(el).filter((one) => one.tag === 'path' && one.attributes['stroke-opacity'] === undefined).map((one) => one.attributes.class); };
  const [line, dashed, head] = ['hs-lc-fig-line', 'hs-lc-fig-line is-dashed', 'hs-lc-fig-head'];
  assert.deepEqual(['->>', '-->>', '->', '-->', '-x', '--x', '-)', '--)', '<<->>'].map(parts), [[line, head], [dashed, head], [line, head], [dashed, head], [line, line], [dashed, line], [line, line], [dashed, line], [line, head, head]]);
});

test('somebody is busy from "+" to "-", and to the end when nobody says stop', () => {
  const bars = (source) => all(draw(source).el).filter((one) => one.tag === 'rect' && one.attributes.width === '8').map((one) => Number(one.attributes.height));
  assert.equal(bars('sequenceDiagram\nA->>+B: 1\nB->>C: 2\nB-->>-A: 3').length, 1);
  assert.equal(bars('sequenceDiagram\nA->>B: 1\nactivate B\nB->>C: 2\nB-->>A: 3\ndeactivate B').length, 1);
  const [closed] = bars('sequenceDiagram\nA->>+B: 1\nB-->>-A: 2\nA->>B: 3\nA->>B: 4');
  const [open] = bars('sequenceDiagram\nA->>+B: 1\nB-->>A: 2\nA->>B: 3\nA->>B: 4');
  assert.ok(open > closed + 40, `${open} and ${closed}`);
  assert.equal(bars('sequenceDiagram\ndeactivate B\nA->>B: 1').length, 0);
});

test('numbers begin, step and stop as asked', () => {
  const numbered = (source) => says(source).map((line) => /^\d+/.exec(line)?.[0] ?? '');
  assert.deepEqual(numbered('sequenceDiagram\nA->>B: x\nautonumber 10 5\nA->>B: x\nA->>B: x\nautonumber off\nA->>B: x'), ['', '10', '15', '']);
});

test('nothing useful, too much, or something else gives no figure', () => {
  for (const source of ['sequenceDiagram', 'sequenceDiagram\nparticipant A\nparticipant B', 'sequenceDiagram\nHere is what happens next.\nIt is e-xtremely simple', 'sequenceDiagram\nalt nothing\nend']) assert.equal(draw(source), null, source);
  const rows = (count, row) => `sequenceDiagram\n${Array.from({ length: count }, (_, i) => row(i)).join('\n')}`;
  assert.ok(draw(rows(300, () => 'A->>B: x')));
  assert.equal(draw(rows(301, () => 'A->>B: x')), null);
  assert.equal(draw(rows(151, (i) => `A->>P${i}: x`)), null);
  assert.equal(draw(rows(5000, () => 'participant A')), null);
});

test('a stranger\'s words are only words', () => {
  const { el } = draw('sequenceDiagram\nparticipant A as <img src=x onerror=alert(1)>\nA->>B: <script>alert(1)</script> url(https://a.example)\nNote over A: {to} {text} </text><a href="https://a.example">');
  const text = wordsOf(el).join(' ');
  assert.ok(text.includes('<script>') && text.includes('{to}'));
  assert.ok(all(el).every((one) => Object.values(one.attributes).every((value) => !/script|example|alert/.test(value))));
});

test('half and broken blocks give a figure that can be read, or none', () => {
  let some = 0;
  for (const source of broken(Object.values(SOURCES), 800)) {
    let figure;
    try { figure = draw(source, { width: 500 }); } catch (error) { throw new Error(`${error.message} in\n${source}`, { cause: error }); }
    if (figure) { check(figure, source); some += 1; }
  }
  assert.ok(some > 700, `${some}`);
});

test('it is quick, also with something hostile', () => {
  const time = (source, options) => { const before = performance.now(); draw(source, options); return performance.now() - before; };
  time(SOURCES.login);
  for (const [name, source] of Object.entries(SOURCES)) assert.ok(quickest(() => draw(source), 50) < 50, name);
  for (const piece of ['A->>', 'alt x\n', 'A-x', '"', 'as ', ' ', 'Note over A,', '(', 'x)', 'participant A(((((x\n', 'A->>B: x\n', 'end\n', 'box a\n']) {
    const ms = time(`sequenceDiagram\n${piece.repeat(Math.floor(200_000 / piece.length))}`);
    assert.ok(ms < 1000, `${JSON.stringify(piece)}: ${ms} ms`);
  }
});

test('drawing twice gives the same', () => { assert.equal(written(draw(SOURCES.blocks).el), written(draw(SOURCES.blocks).el)); });

await build();
test('in the real WebKit, with the real font', { skip }, async () => {
  const { wrong, slowest } = await real('sequence', SOURCES, [432, 640, 860]);
  assert.deepEqual(wrong, []);
  assert.ok(slowest < 50, `${slowest} ms`);
});
