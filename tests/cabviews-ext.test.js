// Pano görünüşleri eklentisi (src/ext/cabviews.js): sahte ana makineyle kayıtlar, görünüşleri / katıları / NC çizimini yerleştirme
// (tek geri alma adımı, yeniden yerleştirmede eskiler silinir), DXF 2004 XDATA gidiş-dönüşü, NC DXF kaydı, 3B önizleme sağlayıcısı,
// pencereler ve yerleştirme aracı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { VIEW_LAYERS } from '../src/cabinet/views.js';
import { NC_LAYERS, scanNcDxf } from '../src/cabinet/ncdxf.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı
import '../src/ext/solid3d.js'; // VSOLID → POLYFACE yazıcısı

const cabExt = await import('../src/ext/cabinet.js');
const ext = await import('../src/ext/cabviews.js');

function fakeH() {
  return (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
}
function findAll(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (pred(n)) out.push(n);
  for (const k of n.kids || n.items || []) findAll(k, pred, out);
  return out;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

function setup({ unitMm = 1, door = true } = {}) {
  const doc = new CadDocument();
  const project = { list: [examplePanel()], cur: 0, source: null };
  const msgs = [], toasts = [], saved = [];
  const ed = {
    doc, tool: null, app: { message: (m, bad) => msgs.push([m, !!bad]) },
    finishTool(m) { msgs.push([m, false]); this.tool = null; },
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; if (registry.tools[n]) this.tool = registry.tools[n](this); else registry.actions[n]?.(this, {}); },
  };
  const H = {
    app: ed.app, editor: ed, doc, modelDoc: doc, h: fakeH(), fmt: String, toast: (m, bad) => toasts.push([m, !!bad]), saveBlob: async (...a) => { saved.push(a); },
    project: () => project, saveProject() {}, unitMm: () => unitMm, renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; H.lastDlg = f; build(f, resolve, () => {}); resolve(null); }),
  };
  setHost(H);
  cabExt._test.setCur(null);
  ext._test.setCur(null);
  const cab = cabExt.cabinetOf(project.list[0]);
  Object.assign(cab, { mode: 'manual', enclosure: { W: 600, H: 800, D: 250 } });
  cab.door = door ? [{ tag: '-P1', x: 100, y: 600, W: 96, H: 96, D: 60 }, { tag: '-S1', x: 300, y: 620, W: 30, H: 30, D: 50 }] : [];
  return { doc, project, ed, H, msgs, toasts, saved, pn: project.list[0] };
}
const ents = (doc, f) => [...doc.order].map((id) => doc.items.get(id)?.e).filter((e) => e && (!f || f(e)));

test('kayıtlar: komutlar (PANOGORUNUS ön görünüşte kalır), yerleştirme aracı, XDATA alanları, 3B sağlayıcı, menü', () => {
  const c = registry.commands;
  for (const k of ['CABINETVIEWS', 'PANOGORUNUSLER', 'PANOGÖRÜNÜŞLER', 'PGV']) assert.equal(c[k], 'cabviews', k);
  for (const k of ['CABINET3D', 'PANO3B', 'PANO3D']) assert.equal(c[k], 'cab3d', k);
  for (const k of ['NCDXF', 'DELIKDXF', 'DELİKDXF', 'PANONC']) assert.equal(c[k], 'cabnc', k);
  assert.equal(c.PANOGORUNUS, 'cabinetview'); // mevcut komut değişmedi
  assert.equal(typeof registry.tools.cabviewsplace, 'function');
  for (const k of ['cabview', 'cab3b', 'cabnc']) assert.ok(registry.xdataFields.some((f) => f.key === k), k);
  assert.ok(registry.view3dProviders.some((p) => p.scene === ext.view3dScene));
  for (const k of ['PANOGORUNUSLER', 'PANO3B', 'DELIKDXF']) assert.ok(registry.menu.some((m) => m.kbd === k), k);
});

test('görünüşler: tek geri alma adımı; yeniden yerleştirmede eskiler silinir; katmanlar; ölçüler model değeriyle', () => {
  const { doc, pn } = setup();
  const n0 = doc.undoStack.length;
  const r = ext.placeViews(doc, pn, [1000, 0]);
  assert.equal(doc.undoStack.length, n0 + 1);
  assert.equal(r.removed, 0);
  const mine = ents(doc, (e) => e.cabview === 'TP-1');
  assert.equal(mine.length, r.V.entities.length);
  assert.ok(mine.some((e) => e.type === 'DIMENSION'));
  for (const L of [VIEW_LAYERS.frame, VIEW_LAYERS.dim, VIEW_LAYERS.door, VIEW_LAYERS.device]) assert.ok(doc.layers.has(L), L);
  const T = Object.fromEntries(r.V.dims.map((d) => [`${d.view}.${d.id}`, d.measured]));
  assert.equal(T['front.W'], 600); assert.equal(T['side.D'], 250); assert.equal(T['door.W'], 600);
  // yeniden yerleştirme: eskiler silinir, sayı aynı kalır
  const r2 = ext.placeViews(doc, pn, [3000, 0]);
  assert.equal(r2.removed, mine.length);
  assert.equal(ents(doc, (e) => e.cabview === 'TP-1').length, mine.length);
  doc.undo();
  const back = ents(doc, (e) => e.cabview === 'TP-1');
  assert.equal(back.length, mine.length);
  assert.ok(back.some((e) => e.type === 'LWPOLYLINE' && Math.abs(e.vertices[0].x - 1000) < 1e-9));
  // DXF 2004: VOLTCAD XDATA "cabview"
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes('cabview') && txt.includes('TP-1'));
});

test('3B katılar: VSOLID kutu sayısı = cihaz sayısı + yapı; yeniden eklemede eskiler silinir; DXF POLYFACE', () => {
  const { doc, pn } = setup();
  const r = ext.placeSolids(doc, pn, [0, 0, 0]);
  const sol = ents(doc, (e) => e.type === 'VSOLID' && typeof e.cab3b === 'string');
  assert.equal(sol.length, r.boxes.length);
  const dev = sol.filter((e) => /\|(device|door)\|/.test(e.cab3b));
  assert.equal(dev.length, r.A.pack.placed.length + 2);
  assert.ok(sol.every((e) => e.cab3b.startsWith('TP-1|')));
  assert.ok(sol.every((e) => e.history?.params?.source === 'cabviews'));
  const r2 = ext.placeSolids(doc, pn, [500, 0, 0]);
  assert.equal(r2.removed, sol.length);
  assert.equal(ents(doc, (e) => e.type === 'VSOLID').length, sol.length);
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes('cab3b') && txt.includes('POLYLINE'));
});

test('NC: çizime yerleştirme (katmanlar, e.cabnc), DXF kaydı (saveBlob), elle delik satırları', async () => {
  const { doc, pn, saved, toasts } = setup();
  const r = ext.placeNc(doc, pn, [0, -2000]);
  const nc = ents(doc, (e) => e.cabnc === 'TP-1');
  assert.equal(nc.filter((e) => e.type === 'CIRCLE').length, r.N.summary.holes);
  assert.ok(doc.layers.has(NC_LAYERS.cut) && doc.layers.has('NC-DELIK-4.2') && doc.layers.has('NC-DELIK-22.3'));
  // elle delik / kesim: ayrıştır → durum (.vcad proje verisi) → NC modeli
  const p = ext.parseExtra('# yorum\nplaka 100 50 6,5\nkapi 300 400 50 40 2\nbozuk satır\nplaka 1 2');
  assert.deepEqual(p.holes, [{ face: 'plate', x: 100, y: 50, d: 6.5 }]);
  assert.deepEqual(p.cuts, [{ face: 'door', x: 300, y: 400, w: 50, h: 40, r: 2 }]);
  assert.equal(p.errors.length, 2);
  const st = ext.panelState(pn);
  Object.assign(st, { holes: p.holes, cuts: p.cuts });
  assert.equal(ext.extraText(st), 'plaka 100 50 6,5\nkapi 300 400 50 40 2');
  const R = await ext.saveNcDxf(pn);
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0], 'TP-1-nc.dxf');
  const S = scanNcDxf(saved[0][1]);
  assert.equal(S.circles.length, r.N.summary.holes + 1);
  assert.ok(S.circles.some((c) => c.layer === 'NC-DELIK-6.5'));
  assert.equal(S.polys.filter((x) => x.layer === NC_LAYERS.cut).length, r.N.summary.cuts + 1);
  assert.equal(R.N.summary.byD['6.5'], 1);
  assert.match(toasts.at(-1)[0], /G-code değildir/);
});

test('3B önizleme: sağlayıcı yalnız açık panoyu çizer (nesne eklenmez); durum proje verisinde', () => {
  const { doc, pn, project } = setup();
  const calls = [];
  const api = { doc, triArray: (col, arr) => calls.push(arr.length), edge: () => {}, colorOf: () => '#fff' };
  ext.view3dScene(api);
  assert.equal(calls.length, 0);
  assert.equal(ext.togglePreview(pn, [10, 20]), true);
  assert.deepEqual(project.ext.cabviews.preview, [{ panel: 'TP-1', at: [10, 20] }]);
  ext.view3dScene(api);
  const tris = calls.reduce((a, n) => a + n / 9, 0);
  const { boxes } = ext.boxesFor(pn);
  assert.equal(tris, boxes.length * 12);
  assert.equal(doc.items.size, 0);
  assert.equal(ext.togglePreview(pn), false);
  assert.deepEqual(project.ext.cabviews.preview, []);
});

test('yerleştirme aracı: görünüş, katı, önizleme ve NC; pano yoksa uyarı', () => {
  const { doc, ed, msgs, pn, project, toasts } = setup();
  assert.equal(ext.startPlace('views', pn), true);
  assert.ok(ed.tool?.onPoint);
  ed.tool.onPoint([0, 0]);
  assert.match(msgs.at(-1)[0], /TP-1: 4 görünüş, \d+ ölçü yerleştirildi/);
  ext.startPlace('3d', pn);
  ed.tool.onPoint([2000, 0]);
  assert.match(msgs.at(-1)[0], /katı kutu \(cihaz \d+\) eklendi/);
  ext.startPlace('nc', pn);
  ed.tool.onPoint([0, -3000]);
  assert.match(msgs.at(-1)[0], /NC çizimi — \d+ delik, 1 kesim/);
  ext.startPlace('preview', pn);
  ed.tool.onPoint([5, 5]);
  assert.match(msgs.at(-1)[0], /önizleme açıldı/);
  assert.equal(project.ext.cabviews.preview.length, 1);
  assert.ok(ents(doc, (e) => e.cabview).length > 0 && ents(doc, (e) => e.cab3b).length > 0 && ents(doc, (e) => e.cabnc).length > 0);
  project.list.length = 0;
  assert.equal(ext.startPlace('views', null), false);
  assert.match(toasts.at(-1)[0], /Önce bir pano/);
});

test('pencereler: üç kip hatasız kurulur; düğmeler ve özetler', async () => {
  const { H } = setup();
  for (const [cmd, keys] of [['PANOGORUNUSLER', ['place']], ['PANO3B', ['solid', 'preview', 'boxes']], ['DELIKDXF', ['save', 'placeNc', 'ncsum']]]) {
    H.editor.run(cmd);
    await new Promise((r) => setTimeout(r, 0));
    const f = H.lastDlg;
    assert.ok(f, cmd);
    for (const k of keys) assert.equal(findAll({ kids: f.items }, (n) => n.attrs?.['data-cv'] === k).length, 1, `${cmd} ${k}`);
    assert.ok(!/Hesap yapılamadı/.test(textOf({ kids: f.items })), cmd);
  }
  assert.match(textOf({ kids: H.lastDlg.items }), /G-code üretilmez/);
});
