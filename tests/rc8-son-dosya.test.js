// rc.8 deneme, son dosya bulguları: kaydı olmayan modüllerin üstüne yerleştirme, büyük sayılar, RENDER, pencere sonrası imleç.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import * as ext from '../src/ext/pvlayout.js';
import '../src/ext/renderscene.js';
import { acadPage } from '../src/help/acad.js';
import { numText } from '../src/props/ui.js';
import { fmtNum, fmtNumOut, _resetI18n } from '../src/i18n.js';
import { fmtNum as promptNum } from '../src/prompt.js';
import { ocsAxes } from '../src/ocs.js';
import { createDialogs } from '../src/ui/dialogs.js';

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat()); }, querySelector: () => null, addEventListener() {} });
const find = (n, pred) => { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || []) { const r = find(k, pred); if (r) return r; } return null; };
function kur(yanit) {
  const doc = new CadDocument(), project = { list: [], ext: {} }, asked = [], app = { message() {}, prompt() {}, fileName: 'a.dwg' };
  const ed = { doc, sel: new Set(), app, finishTool() {}, run() {} };
  const H = { app, editor: ed, renderer: { request() {} }, doc, modelDoc: doc, h: node, toast() {}, fmt: String, project: () => project, saveProject() {}, confirm: async (...a) => { asked.push(a); return yanit; },
    openDlg: (b) => new Promise((res) => { const f = node('form'); H.dlg = f; b(f, res, () => {}); }) };
  setHost(H);
  return { doc, H, project, asked };
}
const ring = [[0, 0], [40, 0], [40, 25], [0, 25]];
const moduller = (doc) => [...ext.drawnModules(doc).values()].reduce((n, q) => n + q.n, 0);
async function yerlestir(yanit, sinir = ring) {
  const w = kur(yanit), L = ext.newLayout({ boundary: ring, obstacles: [], paths: [] });
  assert.ok(ext.placeLayout(w.doc, L, 1).ok); const n = moduller(w.doc);
  w.project.ext = {}; // DWG / DXF başka bilgisayarda açıldı: kayıt yok
  const L2 = ext.newLayout({ boundary: sinir, obstacles: [], paths: [] }); w.doc.units = 6;
  const p = registry.actions.pvlayout(w.H.editor, w.H.app); find(w.H.dlg, (x) => x.attrs?.['data-pvl'] === 'place').attrs.onclick();
  await p; await new Promise((r) => setTimeout(r, 5));
  return { ...w, n, L2 };
}
test('GESYERLES: kaydı olmayan modüller sorulur; silinince modül iki kez sayılmaz, tek geri alma adımıdır', async () => {
  const w = await yerlestir(true);
  assert.equal(w.asked.length, 1); assert.match(w.asked[0][1], new RegExp(`${w.n} modül`));
  assert.equal(moduller(w.doc), w.n); assert.ok(!ext.pvBoq(w.doc).rows.some((r) => /kaydı olmayan/.test(r.item)));
  w.doc.undo(); assert.equal(moduller(w.doc), w.n); assert.equal(ext.strayModules(w.doc, w.L2).n, w.n);
});
test('GESYERLES: ikisini de sakla / vazgeç; başka parseldeki modüller sorulmaz', async () => {
  let w = await yerlestir('alt'); assert.equal(moduller(w.doc), 2 * w.n);
  w = await yerlestir(null); assert.equal(moduller(w.doc), w.n);
  w = await yerlestir(true, ring.map(([x, y]) => [x + 100, y])); assert.equal(w.asked.length, 0); assert.equal(moduller(w.doc), 2 * w.n);
});
test('GESYERLES: aynı kimlikle başka parsele kopyalanmış modüller silinmez, silinen sayı sorulan sayıdır', async () => {
  const { doc, project } = kur(true), L = ext.newLayout({ boundary: ring, obstacles: [], paths: [] });
  assert.ok(ext.placeLayout(doc, L, 1).ok);
  const n = moduller(doc), es = doc.order.map((id) => structuredClone(doc.items.get(id).e)).filter((e) => e.pvLayout), dx = (p) => p && { ...p, x: p.x + 100 };
  doc.addEntities('COPY', es.map((e) => ({ ...e, uid: undefined, ...(e.vertices ? { vertices: e.vertices.map(dx) } : e.insertionPoint ? { insertionPoint: dx(e.insertionPoint) } : { startPoint: dx(e.startPoint), endPoint: dx(e.endPoint) }) })));
  assert.equal(moduller(doc), 2 * n);
  project.ext = {};
  const L2 = ext.newLayout({ boundary: ring, obstacles: [], paths: [] }), old = ext.strayModules(doc, L2);
  assert.equal(old.n, n); assert.equal(old.ids.length, es.length); assert.equal(new Set(old.ids).size, old.ids.length);
  assert.ok(ext.placeLayout(doc, L2, 1, old.ids).ok);
  assert.equal(ext.drawnModules(doc).get(L.id)?.n, n, 'öbür parseldeki kopya durur');
});
test('araziye oturan eğik modül de bulunur (nesne düzlemi koordinatı)', () => {
  const { doc } = kur(null), X = ocsAxes({ x: 0.3, y: -0.2, z: 0.9 }), W = { x: 20, y: 10, z: 100 }, on = (a) => W.x * a.x + W.y * a.y + W.z * a.z;
  doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'VC_FV_MODUL', insertionPoint: { x: on(X.x), y: on(X.y), z: on(X.n) }, extrusionDirection: { ...X.n }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, pvLayout: 'gy-7' }]);
  assert.equal(ext.drawnModules(doc).get('gy-7')?.n, 1);
  assert.equal(ext.strayModules(doc, { geom: { boundary: ring } }).n, 1);
  assert.equal(ext.strayModules(doc, { geom: { boundary: ring.map(([x, y]) => [x + 100, y]) } }).n, 0);
});
test('büyük sayılar üslü yazılmaz: kuzey koordinatı, toplam alan, istem ve rapor aynı', () => {
  _resetI18n();
  assert.equal(numText(4420020), '4420020'); assert.equal(numText(4420020.1234), '4420020,1234');
  assert.equal(fmtNum(63000000, 3, { group: true }), '63.000.000'); assert.equal(fmtNumOut(63000000, 3, { group: true }), '63.000.000');
  assert.equal(promptNum(4420020.5), '4420020,5'); assert.equal(fmtNum(1e15), '1.0000e+15');
});
test('RENDER, şeritteki düğme gibi render sahnesini açar; kamera eklemez ve "karşılığı yok" listesinde değildir', () => {
  assert.equal(registry.commands.RENDER, 'renderscene');
  assert.ok(!acadPage((c) => c in registry.commands).missing.includes('RENDER'));
});
test('pencere kapanınca imleç hemen komut satırına konur (ekran çizimi gecikse de ilk harfler kaybolmaz)', () => {
  const sel = [], inp = { value: 'AB', setSelectionRange: (...a) => sel.push(a) }, eski = globalThis.document;
  const dlg = { open: false, replaceChildren() {}, append() {}, showModal() { this.open = true; }, close() { this.open = false; globalThis.document = { activeElement: inp }; } };
  globalThis.document = { activeElement: null };
  try { createDialogs(() => ({ querySelector: () => null }), () => dlg).openDlg((f, resolve, close) => close()); } finally { globalThis.document = eski; }
  assert.deepEqual(sel, [[2, 2]]);
});
