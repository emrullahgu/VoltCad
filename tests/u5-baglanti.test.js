// Ü3/Ü4 komutlarının çekirdeğe bağlantısı: kısaltmalar, tırnaklı .scr değeri, katman rengi ikiz indeksi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { registry } from '../src/ext-api.js';
import { parseScript } from '../src/cmdengine.js';
import { setLayerColor } from '../src/colors.js';

function rig() {
  const doc = new CadDocument();
  const renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  return new Editor({ renderer, doc, message() {}, prompt() {}, onTool() {} });
}

test('T/MT, DT/TEXT, B, I ve PURGE yeni komutlara gider; -B eski akışta kalır; eklenti yoksa çekirdek çalışır', () => {
  const got = [], keep = { a: { ...registry.actions }, t: { ...registry.tools } };
  try {
    for (const n of ['blockdlg', 'insertdlg', 'purgedlg']) registry.actions[n] = () => got.push(n);
    for (const n of ['dtext', 'mtextnew']) registry.tools[n] = () => { got.push(n); return { name: n, prompt: '', onPoint() {} }; };
    const ed = rig();
    for (const c of ['T', 'MT', 'DT', 'TEXT', 'B', 'I', 'PURGE']) { ed.run(c); ed.cancel(true); }
    assert.deepEqual(got, ['mtextnew', 'mtextnew', 'dtext', 'dtext', 'blockdlg', 'insertdlg', 'purgedlg']);
    got.length = 0; ed.run('-B'); assert.deepEqual(got, []);
  } finally {
    for (const [r, k] of [[registry.actions, keep.a], [registry.tools, keep.t]]) { for (const n of Object.keys(r)) if (!(n in k)) delete r[n]; Object.assign(r, k); }
  }
  const ed = rig(); ed.run('T'); assert.equal(ed.tool?.name, 'text');
});

test('.scr: tırnak içindeki boşluk Enter sayılmaz', () => {
  assert.deepEqual(parseScript('-INSERT "Oda planı.dwg" 0,0 1\n'), ['-INSERT', 'Oda planı.dwg', '0,0', '1']);
  assert.deepEqual(parseScript('A "B C"\nD'), ['A', 'B C', 'D']);
  assert.deepEqual(parseScript('TEXT 5" X'), ['TEXT', '5"', 'X'], 'inç işareti tırnak değildir');
  assert.deepEqual(parseScript('A "kapanmayan B\nC'), ['A', '"kapanmayan', 'B', 'C']);
  assert.deepEqual(parseScript('A "" B'), ['A', '', 'B'], 'boş tırnak: boş değer');
});

test('setLayerColor: ikiz indeks saklanır, renk değişince eski ipucu silinir', () => {
  const L = { color: '#ffffff', aci: 10 };
  setLayerColor(L, '#00ff00'); assert.equal('aci' in L, false); assert.equal(L.color, '#00ff00');
  setLayerColor(L, '#ff0000', 10); assert.equal(L.aci, 10);
  setLayerColor(L, '#ff0000', 1); assert.equal('aci' in L, false);
});
