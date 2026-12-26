// Son inceleme: pano silmenin geri alınması dizinin kopyalandığı durumda, seçimsiz notlar ve önerilen sonuç adları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { removePanel } from '../src/panelkeys.js';
import { writeResults, resultKey, freeName, RESULT_FLAG } from '../src/written.js';

test('pano silme: arada başka adım (AGTASARIM) diziyi kopyalarıyla değiştirdiyse de geri al tali panoları bağlar, yinele siler', () => {
  const pano = (name, parent, x = {}) => ({ ...newPanel(), name, parent, circuits: [{ no: '1', desc: 'Priz', P: 2 }], ...x });
  const P = { cur: 0, ext: {}, list: [pano('ADP', ''), pano('DP', 'ADP', { sys: 'TT' }), pano('TP', 'DP')] }, doc = new CadDocument();
  const kopya = () => { P.list = structuredClone(P.list); }, ozet = () => P.list.map((p) => [p.name, p.parent, p.sys || '']), once = ozet();
  removePanel({ project: () => P, doc, pn: P.list[1] });
  const sonra = ozet(); assert.deepEqual(sonra, [['ADP', '', ''], ['TP', 'ADP', 'TT']]);
  kopya(); doc.undo(); assert.deepEqual(ozet(), once);
  kopya(); doc.redo(); assert.deepEqual(ozet(), sonra);
  kopya(); doc.undo(); assert.deepEqual(ozet(), once);
});

const T = (text, x = 0) => ({ type: 'TEXT', layer: 'E-HESAP', text, startPoint: { x, y: 0, z: 0 }, textHeight: 1 });
test('anahtarsız sonuç (seçimsiz gerilim düşümü notu) aynı noktadaki başka notu silmez', () => {
  const doc = new CadDocument();
  writeResults(doc, 'a', [{ keys: [], ents: [T('Linye 1 %e=1,2')] }]);
  assert.equal(writeResults(doc, 'b', [{ keys: [], ents: [T('Linye 2 %e=2,4')] }]).removed, 0);
  assert.equal(doc.items.size, 2);
  assert.ok([...doc.items.values()].every((it) => !(RESULT_FLAG in it.e)));
  assert.equal(writeResults(doc, 'c', [{ keys: [resultKey('dU', 'x')], ents: [T('Linye 3 %e=3,6')] }]).removed, 2, 'sahipli yazı aynı noktadaki işaretsiz eskilerin yerini alır');
});

test('önerilen ad silinmiş kaydın ardından var olan adı yinelemez', () => {
  const ad = (v) => `Alan ${v}`;
  assert.equal(freeName([], ad), 'Alan 1');
  assert.equal(freeName([{ name: 'Alan 2' }], ad), 'Alan 3');
});
