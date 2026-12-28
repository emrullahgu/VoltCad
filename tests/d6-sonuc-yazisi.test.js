// Çizime yazılan hesap sonuçları: yeniden yazınca eski yazı (eski "uygun") aynı geri alma adımında kalkar; AYD özeti bayatlar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { freshIdentity } from '../src/dxfident.js';
import { addFile } from '../src/light/phfile.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/lightcalc.js';
import '../src/ext/photometry.js';
import * as LA from '../src/ext/lightauto.js';
import { staleLight } from '../src/ext/lightreport.js';
import { cmdOutdoor } from '../src/ext/outdoor.js';
import { writeResults, resultKey, RESULT_FLAG } from '../src/written.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const pl = (pts, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
const box = (x0, y0, x1, y1, extra) => pl([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], extra);
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...extra });
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });
function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', kids: kids.flat().filter((k) => k != null),
    replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
const all = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) all(k, pred, out); } return out; };
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

function setup({ types = true } = {}) {
  const doc = new CadDocument(); doc.units = 6;
  const toasts = [], project = { ext: { photometry: { params: { Hm: 2.8, MF: 0.8, defType: 'A' }, runs: [], calc: {}, files: {}, types: [], blockMap: {} } } };
  const S = project.ext.photometry;
  if (types) S.types.push({ id: 'A', hash: addFile(S, 'test.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const ed = { doc, sel: new Set(), app: { message: () => {} }, run(name) { return registry.actions[registry.commands[name] || name]?.(this, this.app); } };
  setHost({
    app: ed.app, editor: ed, doc, modelDoc: doc, h: node, toast: (m) => toasts.push(m), fmt: (v, d = 2) => (+v).toFixed(d), project: () => project, saveProject() {}, unitMm: () => 1000, renderLayers() {},
    openDlg: (build) => new Promise((resolve) => {
      const f = { kids: [], append(...x) { this.kids.push(...x.flat()); } };
      build(f, resolve, () => {});
      all(f, (n) => n.tag === 'button' && textOf(n) === 'Çizime yaz ve rapora kaydet')[0].attrs.onclick();
    }),
  });
  return { doc, ed, project, toasts };
}
const texts = (doc, re) => [...doc.items.values()].map((it) => it.e).filter((e) => /^M?TEXT$/.test(e.type) && re.test(e.text)).map((e) => e.text);

test('YUZEYHESAP yeniden yazılınca eski özet ve nokta değerleri aynı adımda kalkar; başka yüzeye ve kullanıcı yazısına dokunulmaz', async () => {
  const { doc, ed, toasts } = setup();
  const gorev = (x, n) => box(x, 1, x + 2, 3, { layer: 'E-AYD-HESAP', _calcsurf: { r: 'task', o: 'h', z: 0.85, E: 100, n } });
  const [salon, oda] = doc.addEntities('s', [gorev(1, 'Salon'), gorev(21, 'Oda')]);
  const [arm] = doc.addEntities('a', [ins('VC_ARMATUR_PANEL', 2, 2), ins('VC_ARMATUR_PANEL', 22, 2)]);
  doc.addEntities('y', [{ type: 'TEXT', layer: 'E-AYD-HESAP', text: 'not 1', startPoint: { x: 1.37, y: 1.21, z: 0 }, textHeight: 0.1 }]);
  await ed.run('YUZEYHESAP');
  const ilk = doc.items.size;
  const eski = texts(doc, /^Salon .*uygun/);
  assert.ok(eski.length >= 1); assert.equal(texts(doc, /^Salon /).length, 3, 'görev alanı, yakın çevre, arka plan');
  const odaIlk = texts(doc, /^Oda /);
  doc.modifyIds('taşı', [arm], (e) => { e.insertionPoint.x = 9; });
  ed.sel = new Set([salon]);
  await ed.run('YUZEYHESAP');
  assert.equal(texts(doc, /^Salon /).length, 3);
  assert.equal(texts(doc, /^Salon .* uygun/).length, 0, 'eski "uygun" kalmaz');
  assert.equal(doc.items.size, ilk, 'eski nokta değerleri de kalkar');
  assert.deepEqual(texts(doc, /^Oda /), odaIlk);
  assert.equal(texts(doc, /^not 1$/).length, 1);
  assert.match(toasts.at(-1), /önceki sonucun \d+ nesnesi kaldırıldı/);
  doc.undo();
  assert.deepEqual(texts(doc, /^Salon .*uygun/).sort(), eski.sort(), 'tek geri alma eskisini getirir');
  assert.equal(doc.items.size, ilk);
  assert.ok(oda);
});

test('FOTOMETRİ aynı alanda (adı her seferinde değişse de) ve DISALAN eski yazısını değiştirir', async () => {
  const { doc, ed, project } = setup();
  const [oda, arm] = doc.addEntities('s', [box(0, 0, 6, 4), ins('VC_ARMATUR_PANEL', 3, 2)]);
  ed.sel = new Set([oda, arm]);
  await ed.run('FOTOMETRI');
  const n = doc.items.size;
  await ed.run('FOTOMETRI');
  assert.equal(doc.items.size, n);
  assert.equal(project.ext.photometry.runs.length, 2, 'rapor kaydı silinmez');
  cmdOutdoor(ed, [oda], { write: true, Em: 1 });
  const m = doc.items.size;
  assert.ok(m > n);
  cmdOutdoor(ed, [oda], { write: true, Em: 1 });
  assert.equal(doc.items.size, m);
});

test('writeResults: işaretsiz eski yazı aynı noktadaysa kalkar, kopyanın sahipliği yoktur, işaret DXF alanından geçer', () => {
  const doc = new CadDocument();
  const T = (x, text) => ({ type: 'TEXT', layer: 'E-HESAP', text, startPoint: { x, y: 0, z: 0 }, textHeight: 1 });
  doc.addEntities('eski', [T(0, '120'), T(0.5, '121'), T(0, 'Salon'), { ...box(0, 0, 1, 1), layer: 'E-HESAP', _calcsurf: { r: 'free' } }]);
  const k = [resultKey('x', 1)];
  assert.equal(writeResults(doc, 'yaz', [{ keys: k, ents: [T(0, '80'), { ...box(0, 0, 1, 1), layer: 'E-HESAP' }] }]).removed, 1);
  assert.deepEqual(texts(doc, /./).sort(), ['121', '80', 'Salon']);
  const e = [...doc.items.values()].at(-2).e, c = freshIdentity(doc, structuredClone(e));
  assert.ok(e[RESULT_FLAG]); assert.equal(c[RESULT_FLAG], undefined);
  const f = registry.xdataFields.find((x) => x.key === RESULT_FLAG), back = {};
  f.set(back, f.get(e)); assert.equal(back[RESULT_FLAG], e[RESULT_FLAG]);
  assert.equal(writeResults(doc, 'boş', [{ keys: k, ents: [] }]).removed, 2, 'hesaplanamayan yüzeyin eski yazısı kalkar');
});

test('MESAJLAR: yalnız çevre yüzeyi eskiyse o yazılır, görev alanı da eskiyse mahal bir kez yazılır', async () => {
  const { doc, ed } = setup();
  doc.addEntities('s', [box(1, 1, 3, 3, { layer: 'E-AYD-HESAP', _calcsurf: { r: 'task', o: 'h', z: 0.85, E: 100, n: 'Salon' } })]);
  const [, uzak, yakin] = doc.addEntities('a', [ins('VC_ARMATUR_PANEL', 2, 2), ins('VC_ARMATUR_PANEL', 900, 900), ins('VC_ARMATUR_PANEL', 2, 3)]);
  await ed.run('YUZEYHESAP');
  const cur = () => staleLight(doc, {}).map((x) => x.name);
  assert.deepEqual(cur(), []);
  const cevre = doc._lightcalc.results.find((r) => r.parent); cevre.Em *= 2; // görev alanının sonucu aynı, çevreninki farklı
  doc.modifyIds('t', [uzak], (e) => { e.insertionPoint.x = 901; });
  assert.deepEqual(cur(), [cevre.name]);
  doc.modifyIds('t', [yakin], (e) => { e.insertionPoint.x = 30; });
  assert.deepEqual(cur(), ['Salon']);
});

for (const types of [true, false]) test(`AYD özeti: armatür taşınınca, silinince, eklenince ve oda değişince BAYAT (fotometri dosyası ${types ? 'var' : 'yok'})`, () => {
  const { doc } = setup({ types });
  const [oda] = doc.addEntities('o', [box(0, 0, 6, 4)]);
  const ring = types ? [0, 0, 6, 0, 6, 4, 0, 4] : [6, 4, 0, 4, 0, 0, 6, 0]; if (types) ring.uid = doc.items.get(oda).e.uid; // kimliksiz halka: oda içine tıklanarak bulunan
  const ids = doc.addEntities('AYD', [ins('VC_ARMATUR_PANEL', 1.5, 2), ins('VC_ARMATUR_PANEL', 4.5, 2), { type: 'MTEXT', layer: 'E-HESAP', text: 'A=24 m²  Ē=500 lx', insertionPoint: { x: 3, y: 2, z: 0 }, textHeight: 0.18 }]);
  assert.equal(registry.lightLabel(doc, ids[2], ids.slice(0, 2), ring, { cmd: 'AYD', name: 'Ofis' }), true);
  const cur = () => staleLight(doc, {}).map((x) => `${x.cmd} ${x.name}: ${x.why}`);
  assert.deepEqual(cur(), []);
  const veri = structuredClone(LA.saveNative(doc)); // .vcad gidiş-dönüşü
  LA.loadNative(doc, veri); assert.deepEqual(cur(), []);
  for (const [ad, yap] of [
    ['taşı', () => doc.modifyIds('t', [ids[0]], (e) => { e.insertionPoint.x = 30; })],
    ['oda içinde taşı', () => doc.modifyIds('t', [ids[0]], (e) => { e.insertionPoint.x = 2; })],
    ['sil', () => doc.deleteIds('s', [ids[1]])],
    ['ekle', () => doc.addEntities('e', [ins('VC_ARMATUR_PANEL', 3, 1)])],
  ]) { yap(); assert.deepEqual(cur(), ['AYD Ofis: armatürler değişti'], ad); doc.undo(); assert.deepEqual(cur(), [], `${ad} geri alındı`); }
  doc.modifyIds('o', [oda], (e) => { e.vertices[1].x = 8; e.vertices[2].x = 8; });
  assert.match(cur()[0] || '', /^AYD Ofis: .*(alan|armatür)/);
});

test('gerilim düşümü notu: aynı güzergâh seçiliyken yeniden yazılınca eskisi kalkar, seçimsiz ve başka hattın notu durur', async () => {
  const { doc, ed } = setup();
  const C = await import('../src/ui/calc-panel.js');
  const L = (y) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y, z: 0 }, endPoint: { x: 50, y, z: 0 } });
  const [a, b] = doc.addEntities('h', [L(0), L(9)]);
  const boxes = { [a]: [0, 0, 50, 0], [b]: [0, 9, 50, 9] };
  ed.app.textHeight = 1; ed.app.selBox = () => boxes[[...ed.sel][0]] || null; ed.defaultTextHeight = () => 1;
  const st = C.calcNoteState();
  const not = (ok, ...sel) => { st.last = { r: { P: 10, I: 16, dU: 3, pct: 0.8 }, ok }; ed.sel = new Set(sel); C.insertCalcNote(); };
  not(true, a); not(true, b); not(false, a);
  assert.deepEqual(texts(doc, /ΔU/).map((s) => (/UYGUN DEĞİL/.test(s) ? 0 : 1)).sort(), [0, 1]);
  not(true); assert.equal(texts(doc, /ΔU/).length, 3);
});
