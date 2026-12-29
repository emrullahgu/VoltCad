// GPT tam denetim 16, bulgu 14 ve 19: içe aktarma ve onayın düşmesi TEK geri alma adımıdır (src/sidestate.js ile)
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { prepared, release, settle } from './_geri-duzenek.js';
import { settleSide } from '../src/sidestate.js';
import { registry } from '../src/ext-api.js';
import { newTccDevice } from '../src/tcc/devices.js';
import '../src/ext/tccview.js';
import '../src/ext/reactivepenalty.js';
import { DEFAULT_TABLE } from '../src/reactivepenalty.js';
import { parseCurveCsv, mergeCurveCsv } from '../src/tcc/tables.js';

after(release);
const hazir = async (ext) => { const W = await prepared(); Object.assign(W.project.ext ||= {}, ext); settleSide(W.doc); W.onSave = () => settleSide(W.doc); return [W, W.doc.undoStack.length]; };

test('19: sınır değişince onay düşer; bir geri al ikisini de getirir, yinele ikisini de götürür', async () => {
  const [W, n] = await hazir({ reactive: { rows: [], table: { ...structuredClone(DEFAULT_TABLE), verified: true } } });
  registry.actions.reactivepenalty(W.ed); await settle(6);
  const tb = () => { const { verified, limits } = W.project.ext.reactive.table; return [verified, limits.ind]; };
  const el = document.body.querySelectorAll('input').find((i) => (i.type || i.getAttribute('type')) === 'number' && i.value === '20'); assert.ok(el, 'endüktif sınır alanı');
  el.value = '30'; el.fire('input'); await settle(6); settleSide(W.doc);
  assert.deepEqual(tb(), [false, 30]); assert.equal(W.doc.undoStack.length, n + 1);
  W.doc.undo(); assert.deepEqual(tb(), [true, 20]);
  W.doc.redo(); assert.deepEqual(tb(), [false, 30]);
});
test('14: birimi çevrilen eğri tek adımda geri alınır, eski noktalar ve birim aynen döner', async () => {
  const d = newTccDevice('POINTS', { In: 100 }); d.curves = { unit: 'xIn', min: [[2, 10], [5, 1]], max: [] };
  const [W, n] = await hazir({ tcc: { devices: [d] } }), c = () => W.project.ext.tcc.devices[0].curves;
  Object.assign(c(), mergeCurveCsv(c(), parseCurveCsv('max;300;20\nmax;600;2'), 100).curves); settleSide(W.doc); // 300 / 100 = 3, 600 / 100 = 6
  assert.deepEqual(c(), { unit: 'xIn', min: [[2, 10], [5, 1]], max: [[3, 20], [6, 2]] }); assert.equal(W.doc.undoStack.length, n + 1);
  W.doc.undo(); assert.deepEqual(c(), { unit: 'xIn', min: [[2, 10], [5, 1]], max: [] });
});
