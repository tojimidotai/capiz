// The small window without design, as long as window.html does not exist. It talks to Capiz the way the real one has to.
import * as kit from '/web/studio/kit.mjs';
import { pageStrings } from '/web/studio/i18n.mjs';
import strings from '/web/studio/pages/local-chat/strings.mjs';
import { createEngine } from '/web/studio/pages/local-chat/engine.mjs';
import { mountWith } from './bare.mjs';

const engine = createEngine({ call: (op, payload) => webkit.messageHandlers.chatWindow.postMessage({ ...payload, op }) });
const page = await mountWith(document.querySelector('.hs-page'), { kit, t: pageStrings('local-chat', strings) }, engine, { small: true });
page.show();
await page.ready;
await engine.act.open({ chat: engine.state.window.chat });
window.demo = { page, engine, state: engine.state, act: engine.act };
