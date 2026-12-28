// Capiz › Code: English texts, one table per view (tests/stage3/s3-integ/merge-strings.mjs reads this default export and
// writes them as studio.code.<key>). A key starts with its view's name (talk…, composer…, asks…, start…, side…, abilities…), so no two
// tables can use the same one; the frame's keys are in strings-page.mjs. tests/code/web/demo/check.mjs checks this.
import page from './strings-page.mjs';
import talk from './strings-talk.mjs';
import composer from './strings-composer.mjs';
import asks from './strings-asks.mjs';
import start from './strings-start.mjs';
import side from './strings-side.mjs';
import abilities from './strings-abilities.mjs';

export default { ...page, ...talk, ...composer, ...asks, ...start, ...side, ...abilities };
