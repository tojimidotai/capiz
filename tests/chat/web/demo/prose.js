// The typography of an answer (prose.mjs, talk-prose.css) at one look: everything that a text can have, in the place of the last answer.
//   shot.sh "$PWD/.cache/chat-tmp/shot/prose.png" 992 2400 file,light "$(cat tests/chat/web/demo/prose.js)"      the page
//   shot.sh "$PWD/.cache/chat-tmp/shot/prose.png" 460 2600 window "$(cat tests/chat/web/demo/prose.js)"          the small window
// Another size of the letters: put "globalThis.proseSize = 18;" before it, 13 to 18. The picture is painted here, nothing is loaded.
const { createProse } = await import('/web/studio/pages/local-chat/prose.mjs');
const { pageStrings } = await import('/web/studio/i18n.mjs');
const t = pageStrings('local-chat', (await import('/web/studio/pages/local-chat/strings.mjs')).default);
const old = document.querySelector('.hs-lc-turn.is-last .hs-lc-answer > .hs-lc-prose');
if (globalThis.proseSize) old.closest('.hs-lc-talk').style.setProperty('--lc-text', `${globalThis.proseSize}px`);
const canvas = Object.assign(document.createElement('canvas'), { width: 1200, height: 800 });
const pen = canvas.getContext('2d');
const sky = pen.createLinearGradient(0, 0, 1200, 800);
sky.addColorStop(0, '#284b63'); sky.addColorStop(1, '#f4a259');
pen.fillStyle = sky; pen.fillRect(0, 0, 1200, 800);
const data = {
  answer: { given: [{ n: 1, file: 'f-1', name: 'Studio lease 2027.pdf', pages: 24, from: 1, to: 20 }], sources: [1, 3] },
  sources: [{ n: 1, url: 'https://www.nyc.example/', site: 'nyc.example', title: 'x', pictures: [{ k: 1, alt: 'The entrance of the building', w: 1200, h: 800 }] }, { n: 3, url: 'https://www.rent.example/', site: 'rent.example', title: 'y', pictures: [] }],
  files: [{ id: 'f-1', kind: 'pdf', n: 1, name: 'Studio lease 2027.pdf' }, { id: 'f-2', kind: 'picture', n: 2, name: 'Floor plan.png', kept: true, out: false }],
};
const prose = createProse({ t, copyText: async () => {}, loadPicture: async () => canvas.toDataURL('image/jpeg') });
old.replaceWith(prose.el);
prose.draw({ ...data, text: `# The house in one page
**It has a quiet entrance and a small yard.** You find both on the plan [w1] and in the lease [d1 p7], and the prices are <font color="green">lower</font> than <font color="red">last year</font> [d1 p9, w3]. <small>Counted without the garage.</small>

[w1 i1]

## What it costs
A sentence with <mark>a marked part</mark>, CO<sub>2</sub>, 540 cm<sup>2</sup>, <u>a line below</u>, \`some code\`, a [link](https://www.nyc.example/rent) and <kbd>⌘</kbd> <kbd>K</kbd>.

| Name | Street | Rooms | Price per month | From |
|---|---|---|---|---|
| North | 12 Long Street | 3 | 1,200 € | May 1 |
| South | 4 Short Lane | 2 | 980 € | June 1 [d1 p3] |
| East | 88 Park Side | 4 | **1,750 €** | July 1 |

> [!TIP]
> Ask for the yard first. <small>There is only one.</small>

### A table that is wider than its place

| Name | Street | Rooms | Price per month | Deposit | From | Heating | Water | Garage | Who to call |
|---|---|---|---|---|---|---|---|---|---|
| North | 12 Long Street | 3 | 1,200 € | 2,400 € | May 1 | gas | 40 € | yes | Ms Miller |
| South | 4 Short Lane | 2 | 980 € | 1,960 € | June 1 | heat pump | 35 € | no | Mr Brown |

### What to do
1. Call, and ask about the yard. This point has words enough to go on for more than one line, so that one sees where the second one stands.
2. Go there
   - on a weekday
   - not at noon
3. Decide

- [x] Read the lease
- [ ] Measure the kitchen

#### A quiet heading
> A quote with a longer text that goes on over the end of the line, so that the bar beside it is seen.
> <small>Somebody who lives there</small>

> [!WARNING]
> Two things:
> - the **deposit** is due before you move in
> - the late fee is <font color="orange">50 €</font>

\`\`\`js
const year = 12 * 1200; // without the deposit
\`\`\`

[w1 i1] [d2]

---

The end.` });
await new Promise((done) => setTimeout(done, 500));
const thread = document.querySelector('.hs-lc-thread');
prose.el.scrollIntoView();
thread.scrollTop -= 20;
await new Promise((done) => setTimeout(done, 200));
return `${prose.el.offsetHeight} px, ${prose.el.querySelectorAll('.is-wide').length} wide`;
