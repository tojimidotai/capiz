// Capiz › Chat: English texts (tests/stage3/s3-integ/merge-strings.mjs reads this default export and writes them as
// studio.local-chat.<key>). The screens have their own tables, and a key starts with the name of its view (talk…, composer…, start…, hello… and list…,
// find…, side…, menus…, window…), so no two tables can use the same one. prose.mjs and the files in rich/ bring theirs along.
import { STRINGS as prose } from './prose.mjs';
import { STRINGS as chart } from './rich/chart.mjs';
import { STRINGS as drawing } from './rich/drawing.mjs';
import { STRINGS as figure } from './rich/figure.mjs';
import { STRINGS as flow } from './rich/flow.mjs';
import { STRINGS as gantt } from './rich/gantt.mjs';
import { STRINGS as mindmap } from './rich/mindmap.mjs';
import { STRINGS as picture } from './rich/picture.mjs';
import { STRINGS as pie } from './rich/pie.mjs';
import { STRINGS as sequence } from './rich/sequence.mjs';
import { STRINGS as timeline } from './rich/timeline.mjs';
import shared from './strings-shared.mjs';
import talk from './strings-talk.mjs';
import side from './strings-side.mjs';
import hello from './strings-hello.mjs';
import phone from './strings-phone.mjs';

export default { ...shared, ...talk, ...side, ...hello, ...phone, ...chart, ...drawing, ...figure, ...flow, ...gantt, ...mindmap, ...picture, ...pie, ...prose, ...sequence, ...timeline };
