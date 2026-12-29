// rc.8 eğimli arazi, paket 2b: arazi kaydı, durumu, GESARAZI / ARAZIOKU / ARAZIBOY pencereleri (src/ext/pvterrain.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { h, El, installDom } from './_dom.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { openDxf } from './fixtures/u2-10a.mjs';
import { classifyCommand } from '../src/review/mode.js';
import { VIEWER_EXCLUDED_EXT } from '../src/viewer/manifest.js';
import { collectTerrain } from '../src/pv/terrainsrc.js';
import { settleSide } from '../src/sidestate.js';
import * as A from '../src/ext/pvterrain.js';

const close = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const X = 482000, Y = 4420000;
const pt = (x, y, z, layer = 'KOT') => ({ type: 'POINT', layer, colorIndex: 256, position: { x, y, z } });
const lw = (v, z, o = {}) => ({ type: 'LWPOLYLINE', layer: 'KOT', colorIndex: 256, flag: 0, constantWidth: 0, elevation: z, vertices: v.map(([x, y]) => ({ x, y, bulge: 0 })), ...o });
const line = (a, b, layer = 'KANAL') => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: a[0], y: a[1], z: a[2] || 0 }, endPoint: { x: b[0], y: b[1], z: b[2] || 0 } });
const face = (a, b, c, layer = 'YUZ') => { const q = ([x, y, z]) => ({ x, y, z }); return { type: '3DFACE', layer, colorIndex: 256, corner1: q(a), corner2: q(b), corner3: q(c), corner4: q(c) }; };
const txt = (x, y, text, layer = 'YAZI') => ({ type: 'TEXT', layer, colorIndex: 256, text, startPoint: { x, y }, endPoint: { x: 0, y: 0 }, textHeight: 1, rotation: 0, xScale: 1 });
/** n × n nokta, aralık d, kot f(x, y) */
const grid = (f, n = 11, d = 10, layer = 'KOT') => Array.from({ length: n * n }, (_, i) => { const x = (i % n) * d, y = Math.floor(i / n) * d; return pt(X + x, Y + y, f(x, y), layer); });
const slope = (x, y) => 100 + 0.1 * x + 0.05 * y;

function kur(ents = [], { units = 6 } = {}) {
  installDom();
  const doc = new CadDocument(), project = { list: [], ext: {} }, msgs = [];
  doc.units = units; for (const e of ents) doc.addLayer(e.layer);
  if (ents.length) doc.addEntities('hazır', ents);
  const W = { doc, project, msgs, dlg: null, saves: 0, zoom: null, runs: [] };
  const app = { message: (m, bad) => msgs.push([m, !!bad]), prompt() {} };
  const ed = { doc, sel: new Set(), app, selectionChanged() {}, run(n) { W.runs.push(n); return registry.actions[registry.commands[n] || n]?.(this, app); } };
  setHost({
    app, editor: ed, renderer: { request() {}, zoomExtents() {}, zoomBox(b) { W.zoom = b; } }, doc, modelDoc: doc, h, toast: (m, bad) => msgs.push([m, !!bad]), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), renderLayers() {},
    project: () => project, saveProject: () => { W.saves++; }, unitMm: () => ({ 6: 1000, 5: 10, 4: 1 }[units] ?? 1),
    openDlg: (b) => new Promise((res) => { const f = new El('form'); document.body.append(f); W.dlg = f; b(f, res, () => { f.remove(); if (W.dlg === f) W.dlg = null; }); }),
  });
  W.ed = ed; W.$ = (s) => W.dlg?.querySelector(s); W.$$ = (s) => W.dlg?.querySelectorAll(s) || []; W.text = () => W.dlg?.textContent || '';
  W.set = (s, v) => { const e = W.$(s); assert.ok(e, s); e.value = v; e.fire('change'); };
  W.tick = (s, on) => { const e = W.$(s); assert.ok(e, s); e.checked = on; e.fire('change'); };
  W.st = (id = A.terrainStore().cur) => A.terrainState(id);
  return W;
}
const wait = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const rule = (o = {}) => ({ layers: ['KOT'], kinds: ['point'], ...o });
/** Eksiksiz ayarlı yüzey */
const surface = (o = {}, r = {}) => Object.assign(A.newTerrain({ rule: rule(r) }), { maxEdge: 30, zErr: 0.05, ...o });
const bytes = (s) => new TextEncoder().encode(s);

test('kayıtlar: komutlar, menü, dosya türleri, etiket; inceleme modunda yasak, görüntüleyicide yok', () => {
  for (const [n, c] of [['pvterrain', ['GESARAZI', 'GESARAZİ', 'ARAZIMODEL', 'ARAZİMODEL', 'PVTERRAIN']], ['pvterrainin', ['ARAZIOKU', 'ARAZİOKU', 'TERRAININ']], ['pvterrainlen', ['ARAZIBOY', 'ARAZİBOY', 'TERRAINLEN']]]) {
    for (const x of c) assert.equal(registry.commands[x], n, x);
    assert.equal(classifyCommand(n), 'deny'); assert.equal(typeof registry.actions[n], 'function'); assert.ok(registry.menu.some((m) => m.kbd === c[0]));
  }
  for (const x of ['ncn', 'xyz', 'xml']) { assert.equal(typeof registry.fileImporters[x], 'function'); assert.match(fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8'), new RegExp(`id="fileInput" accept="[^"]*\\.${x}[,"]`)); assert.match(fs.readFileSync(new URL('../electron/main.cjs', import.meta.url), 'utf8'), new RegExp(`'webp', [^\\]]*'${x}'`)); }
  assert.ok(VIEWER_EXCLUDED_EXT.includes('pvterrain.js'));
  assert.ok(registry.xdataFields.some((f) => f.key === 'pvTerrain'));
});

test('kayıt: pencereyi açmak projeye yazmaz; "Yeni yüzey" seçimden önerilen kaynağı alır; kimlik yeniden kullanılmaz', async () => {
  const W = kur([...grid(slope), lw([[X, Y], [X + 50, Y]], 0, { layer: 'PARSEL' })]), once = JSON.stringify(W.project);
  assert.equal(A.terrainStore(), null); assert.deepEqual(A.terrainList(), []); assert.equal(A.terrainState('ar-1'), null);
  for (const id of W.doc.order) W.ed.sel.add(id);
  W.ed.run('GESARAZI');
  assert.equal(JSON.stringify(W.project), once); assert.equal(W.saves, 0);
  assert.match(W.$('[data-ar="tip"]').textContent, /KOT \(Nokta \(POINT\)\)$/); // kotu 0 olan parsel çizgisi önerilmez
  W.$('[data-ar="new"]').click();
  const s = W.project.ext.pvterrain, T = s.terrains[0];
  assert.deepEqual([s.v, s.seq, s.cur, T.id, T.rule.layers, T.rule.kinds], [1, 1, 'ar-1', 'ar-1', ['KOT'], ['point']]);
  assert.deepEqual([T.zUnit, T.maxEdge, T.zErr, T.zeroZ, T.dupRule, T.outK, T.accept, T.tol, T.file], ['dwg', null, null, '', '', 8, null, 0.01, null]);
  assert.ok(W.saves > 0);
  assert.ok(A.deleteTerrain(W.doc, 'ar-1')); assert.equal(A.newTerrain().id, 'ar-2');
  W.project.ext.pvlayout = { layouts: [{ id: 'gy-1', terrain: { id: 'ar-7', baseId: 'ar-9' } }] };
  assert.equal(A.newTerrain().id, 'ar-10'); // yerleşimin aradığı eski kimlik başka yüzeye verilmez
});

test('durum: en uzun kenar girilince hazır; özet sayıları', () => {
  const W = kur(grid(slope)), T = surface({ maxEdge: null });
  let r = W.st(); assert.equal(r.state, null); assert.match(r.reasons.join(), /en uzun üçgen kenarı girilmedi/); assert.ok(r.tin);
  T.maxEdge = 0; assert.equal(W.st().state, null);
  T.maxEdge = 30; r = W.st();
  assert.deepEqual([r.state, r.reasons, r.warnings, r.src.n], [true, [], [], 121]);
  assert.deepEqual([r.stats.n, r.stats.m], [121, 200]); close(r.stats.area, 1e4, 1e-6); close(r.stats.p50, 100 * Math.hypot(0.1, 0.05), 1e-6); close(r.stats.zMax, 115, 1e-9);
  T.maxEdge = 5; r = W.st(); assert.equal(r.state, false); assert.equal(r.tin, null); assert.match(r.reasons.join(), /kullanılabilir yüzey yok/);
  T.maxEdge = 30; T.zErr = null; r = W.st(); assert.equal(r.state, true); assert.match(r.warnings.join(), /Kot belirsizliği girilmedi/);
  T.zErr = -1; assert.equal(W.st().state, null);
  T.zErr = 0.05; T.outK = null; assert.equal(W.st().state, null);
});

test('durum: kullanılamaz ve onay bekleyen kaynaklar "hazır" olmaz', () => {
  const cases = [
    ['kaynak yok', [], {}, {}, false, /kotlu nesne yok|çizimde yok/],
    ['katman seçilmemiş', grid(slope), {}, { layers: [] }, false, /katmanı seçilmedi/],
    ['tür seçilmemiş', grid(slope), {}, { kinds: [] }, false, /türü seçilmedi/],
    ['yüz ve nokta birlikte', [...grid(slope), face([X, Y, 1], [X + 5, Y, 1], [X, Y + 5, 2], 'KOT')], {}, { kinds: ['point', 'face'] }, false, /hem yüzey hem nokta/],
    ['tek doğru', [0, 1, 2, 3].map((i) => pt(X + i, Y, 100 + i)), {}, {}, false, /tek doğru/],
    ['kotu 0, karar yok', [...grid(slope), pt(X + 5, Y + 5, 0)], {}, {}, null, /kotu 0 olan 1 nesne/],
    ['yalnız kotu 0, karar yok', grid(() => 0), {}, {}, null, /kotu 0 olan 121/],
    ['bütün kotlar 0', grid(() => 0), { zeroZ: 'use' }, {}, null, /Bütün kotlar 0/],
    ['bütün kotlar 0, alınmadı', grid(() => 0), { zeroZ: 'skip' }, {}, false, /kotlu nesne yok/],
    ['farklı kot', [...grid(slope), pt(X + 50, Y + 50, 120)], {}, {}, null, /aynı yerde farklı kot: 1/],
    ['kesişen hat', [...grid(slope), lw([[X + 1, Y + 5], [X + 99, Y + 5]], 100), lw([[X + 5, Y + 1], [X + 5, Y + 99]], 101)], {}, { kinds: ['point', 'contour'] }, null, /hatlar farklı kotla kesişiyor/],
    ['üst üste yüz', [face([X, Y, 1], [X + 5, Y, 1], [X, Y + 5, 2], 'KOT'), face([X + 1, Y + 1, 1], [X + 6, Y + 1, 1], [X + 1, Y + 6, 2], 'KOT')], {}, { kinds: ['face'] }, null, /üst üste/],
    ['aykırı nokta', grid((x, y) => slope(x, y) + (x === 50 && y === 50 ? 10 : 0)), {}, {}, null, /aykırı nokta onaylanmadı/],
    ['yazı katmanı yok', grid(slope), {}, { kinds: ['point', 'text'] }, null, /kot yazısı katmanı seçilmedi/],
    ['silinen katman', grid(slope), {}, { layers: ['KOT', 'ESKI'] }, null, /çizimde yok: ESKI/],
  ];
  for (const [ad, ents, o, r, state, why] of cases) {
    const W = kur(ents); surface(o, r);
    const s = W.st(); assert.equal(s.state, state, ad); assert.match(s.reasons.join('; '), why, ad); if (state === false) assert.equal(s.tin, null, ad);
  }
  const W = kur(grid(slope), { units: 0 }); surface(); assert.equal(W.st().state, null); assert.match(W.st().reasons.join(), /birimi tanımsız/);
  assert.equal(A.terrainState('ar-1', null, 1).state, false);
  // kararlar verilince hazır
  for (const [ents, o] of [[[...grid(slope), pt(X + 5, Y + 5, 0)], { zeroZ: 'skip' }], [[...grid(slope), pt(X + 50, Y + 50, 107.6)], { dupRule: 'max' }]]) { const V = kur(ents); surface(o); assert.equal(V.st().state, true, JSON.stringify(V.st().reasons)); }
});

test('300.000 noktadan çoğu üçgenlenmez, seyreltilmez', () => {
  const W = kur(), T = surface(), items = new Map(), order = [];
  for (let i = 0; i < 300001; i++) { items.set(i, { e: pt(X + (i % 600), Y + Math.floor(i / 600), 100) }); order.push(i); }
  const s = A.terrainState(T.id, { items, order, units: 6, layers: new Map([['KOT', {}]]) }, 1);
  assert.equal(s.state, false); assert.equal(s.tin, null); assert.match(s.reasons.join(), /nokta: en çok/); assert.equal(s.src.n, 300001);
  assert.ok(W);
});

test('eskime: nokta taşınınca ve yeni nesne eklenince değişir; ad, geri alma ve yineleme değiştirmez; aynı izde TIN yeniden kurulmaz', () => {
  const W = kur(grid(slope)), T = surface(), a = W.st();
  T.name = 'Başka ad'; assert.equal(W.st().key, a.key); assert.equal(W.st().tin, a.tin);
  const id = W.doc.order[60], e = W.doc.items.get(id).e;
  W.doc.commit('taşı', [{ id, before: structuredClone(e), after: { ...structuredClone(e), position: { ...e.position, z: e.position.z + 0.1 } } }]);
  const b = W.st(); assert.notEqual(b.key, a.key); assert.notEqual(b.tin, a.tin); assert.equal(b.state, true);
  W.doc.undo(); assert.equal(W.st().key, a.key);
  W.doc.commit('sil', [{ id, before: structuredClone(W.doc.items.get(id).e), after: null }]); assert.notEqual(W.st().key, a.key);
  W.doc.undo(); assert.equal(W.st().key, a.key);
  // iz yalnız kullanılan değerlerdir: sonradan eklenen kotsuz nokta izi değiştirmez ama durumu düşürür
  W.doc.addEntities('x', [pt(X + 3, Y + 3, 0)]);
  assert.equal(W.st().key, a.key); assert.equal(W.st().state, null);
});

test('aykırı nokta onayı yalnız o noktalar içindir; başka ayar onayı düşürmez, yeni aykırı nokta düşürür', () => {
  const W = kur(grid((x, y) => slope(x, y) + (x === 50 && y === 50 ? 10 : 0))), T = surface();
  let s = W.st(); close(s.outliers[0].r, 10, 1e-6); assert.deepEqual([s.outliers[0].x, s.outliers[0].y], [X + 50, Y + 50]);
  A.acceptOutliers(s); s = W.st(); assert.equal(s.state, true); assert.equal(s.accepted, true);
  T.zErr = 0.1; assert.equal(W.st().state, true);
  W.doc.addEntities('x', [pt(X + 25, Y + 25, 150)]); assert.equal(W.st().state, null);
});

test('uyarılar: kotsuz eğri, blok içi, özel nesne, kot birimi, olağandışı eğim, düz üçgen', () => {
  const W = kur([...grid(slope), lw([[X, Y], [X + 9, Y]], 0), { type: 'INSERT', layer: 'KOT', colorIndex: 256, name: 'ALT', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }, { type: 'AECC_TIN_SURFACE', layer: 'KOT' }]);
  W.doc.blocks.set('ALT', { name: 'ALT', basePoint: { x: 0, y: 0, z: 0 }, entities: [face([0, 0, 1], [1, 0, 1], [0, 1, 1])] });
  surface({ zeroZ: 'skip' }, { kinds: ['point', 'contour'] });
  const s = W.st(), w = s.warnings.join('\n'); assert.equal(s.state, true);
  for (const x of [/1 eşyükselti eğrisinin kotu yok/, /1 blok içinde arazi nesnesi var, okunmadı: EXPLODE ile açın/, /1 özel nesne/]) assert.match(w, x);
  const M = kur(grid(slope).map((e) => ({ ...e, position: { x: e.position.x * 1000, y: e.position.y * 1000, z: e.position.z } })), { units: 4 });
  surface({ zUnit: 'm' }); assert.match(M.st().warnings.join(), /Kaynak kotları metre, çizim birimi mm/); close(M.st().stats.zMax, 115); close(M.st().stats.area, 1e4, 1e-6);
  M.project.ext.pvterrain.terrains[0].zUnit = 'dwg'; assert.match(M.st().warnings.join(), /Eğim olağandışı/); // kot mm sayılır: yüzey dümdüz
  const C = kur([lw([[X, Y], [X + 50, Y], [X + 50, Y + 5], [X, Y + 5]], 100), lw([[X, Y + 30], [X + 50, Y + 30]], 105)]);
  surface({ maxEdge: 80 }, { kinds: ['contour'] }); assert.match(C.st().warnings.join(), /düz üçgen/); assert.ok(C.st().stats.flatPct > 5);
});

test('isTerrainEntity: kaynak nesneler; kotu 0 parsel çizgisi, başka katman ve programın kendi ağı değil', () => {
  kur([pt(X, Y, 5)]);
  assert.equal(A.isTerrainEntity(pt(0, 0, 5)), false); // kayıt yokken hiçbir nesne
  surface({}, { kinds: ['point', 'contour', 'face'] });
  assert.equal(A.isTerrainEntity(pt(0, 0, 5)), true); assert.equal(A.isTerrainEntity(lw([[0, 0], [1, 1]], 950)), true);
  assert.equal(A.isTerrainEntity(lw([[0, 0], [1, 1]], 0)), false); assert.equal(A.isTerrainEntity(pt(0, 0, 5, 'X')), false);
  assert.equal(A.isTerrainEntity({ ...face([0, 0, 1], [1, 0, 1], [0, 1, 1], 'KOT'), pvTerrain: 'ar-1|x' }), false);
});

test('renkli ağ: eğim sınıfları, tek geri alma adımı, yenisi eskisinin yerine; kaynak sayılmaz; DXF gidiş-dönüşünde etiket ve üçgenler aynı', () => {
  const W = kur(grid((x) => 100 + (x < 50 ? 0.03 * x : 1.5 + 0.3 * (x - 50)))); surface();
  const s = W.st(), n0 = W.doc.items.size, u0 = W.doc.undoStack.length, C = A.slopeClasses(s.tin);
  close(C.classes[0].area, 5000, 1e-6); close(C.classes[5].area, 5000, 1e-6); assert.deepEqual(C.classes.map((c) => c.from), [0, 5, 10, 15, 20, 25]);
  assert.equal(A.meshStatus(W.doc, s), '');
  assert.deepEqual(A.writeMesh(W.doc, s), { added: 200, removed: 0 });
  assert.equal(W.doc.undoStack.length, u0 + 1); assert.equal(W.doc.items.size, n0 + 200);
  const M = [...W.doc.items.values()].map((i) => i.e).filter((e) => e.type === '3DFACE');
  assert.ok(M.every((e) => e.layer === 'ARAZI-UCGEN')); assert.deepEqual([3, 1].map((c) => M.filter((e) => e.colorIndex === c).length), [100, 100]);
  assert.equal(W.st().key, s.key); assert.equal(A.meshStatus(W.doc, W.st()), 'ok');
  assert.deepEqual(A.writeMesh(W.doc, s), { added: 200, removed: 200 }); W.doc.undo(); W.doc.undo(); assert.equal(W.doc.items.size, n0); W.doc.redo();
  const back = openDxf(writeDxf2004(W.doc)), B = [...back.items.values()].map((i) => i.e).filter((e) => e.type === '3DFACE');
  assert.equal(B.length, 200); assert.ok(B.every((e) => e.pvTerrain === M[0].pvTerrain)); assert.equal(A.meshStatus(back, A.terrainState('ar-1', back)), 'ok');
  assert.equal(A.terrainState('ar-1', back).key, s.key);
  const id = W.doc.order[60], e = W.doc.items.get(id).e; W.doc.commit('taşı', [{ id, before: structuredClone(e), after: { ...structuredClone(e), position: { ...e.position, z: e.position.z + 0.2 } } }]);
  assert.equal(A.meshStatus(W.doc, W.st()), 'old');
});

test('renkli ağ: sınır değeri üst sınıfta; uzun kenarlı üçgen yazılmaz, düz üçgen gri; mm çizimde kot çizim biriminde', () => {
  const W = kur([[0, 0], [100, 0], [0, 100], [100, 100]].map(([x, y]) => pt((X + x) * 1000, (Y + y) * 1000, 100 + 0.05 * x)), { units: 4 }); surface({ zUnit: 'm', maxEdge: 150 });
  const E = A.meshEntities(W.st().T, W.st().tin); assert.equal(E.length, 2); assert.ok(E.every((e) => e.colorIndex === 70)); // tam %5
  close(Math.max(...E.flatMap((e) => [e.corner1.z, e.corner2.z, e.corner3.z])), 105000, 1e-6); close(Math.min(...E.map((e) => e.corner1.x)), X * 1000, 1e-3);
  const L = kur([...grid(slope, 3), pt(X + 500, Y + 10, 120)]); surface(); const s = L.st(); assert.ok(s.stats.longN > 0); assert.equal(A.meshEntities(s.T, s.tin).length, s.stats.m - s.stats.longN);
  const F = kur([lw([[X, Y], [X + 50, Y], [X + 50, Y + 5], [X, Y + 5]], 100), lw([[X, Y + 30], [X + 50, Y + 30]], 105)]); surface({ maxEdge: 80 }, { kinds: ['contour'] });
  assert.ok(A.meshEntities(F.st().T, F.st().tin).some((e) => e.colorIndex === 8));
});

test('yüzeyi sil: kayıt ve ağı tek adımda gider, birlikte döner; kaynak nesneler kalır', () => {
  const W = kur(grid(slope)); surface(); A.newTerrain({ name: 'İkinci' }); A.terrainStore().cur = 'ar-1'; A.writeMesh(W.doc, W.st('ar-1'));
  const was = JSON.stringify(W.project), u = W.doc.undoStack.length;
  A.deleteTerrain(W.doc, 'ar-1');
  assert.deepEqual(A.terrainList().map((x) => x.id), ['ar-2']); assert.equal(A.terrainStore().cur, 'ar-2'); assert.equal(W.doc.items.size, 121); assert.equal(W.doc.undoStack.length, u + 1);
  W.doc.undo(); assert.equal(JSON.stringify(W.project), was); assert.equal(W.doc.items.size, 321);
  W.doc.redo(); assert.deepEqual(A.terrainList().map((x) => x.id), ['ar-2']); assert.equal(W.doc.items.size, 121);
});

test('ayar değişikliği, hemen ardından yazılan ağın ya da silmenin adımına karışmaz', () => {
  const W = kur(grid(slope)); surface(); settleSide(W.doc); const u = W.doc.undoStack.length, T = () => A.terrainList()[0];
  T().zErr = 0.2; A.writeMesh(W.doc, W.st()); assert.equal(W.doc.undoStack.length, u + 2);
  W.doc.undo(); assert.equal(T().zErr, 0.2); assert.equal(W.doc.items.size, 121); W.doc.undo(); assert.equal(T().zErr, 0.05);
  T().zErr = 0.3; A.deleteTerrain(W.doc, 'ar-1'); W.doc.undo(); assert.equal(T().zErr, 0.3); W.doc.undo(); assert.equal(T().zErr, 0.05);
});

test('ARAZIOKU, nokta dosyası: onay işareti olmadan alınmaz; okunamayan ve kotsuz satır bildirilir; nesneler ve kayıt tek adım', async () => {
  const W = kur(grid(slope, 2, 10, 'BASKA')); settleSide(W.doc);
  const n0 = W.doc.items.size, u0 = W.doc.undoStack.length, was = JSON.stringify(W.project);
  const p = registry.fileImporters.ncn('saha.ncn', bytes('P1 482000,123 4420000,456 951,23\nP2 482010,5 4420000,1 952\nP3 482000,2 4420010,3 953\nP4 482010,1 4420010,2 954\nP5 482005,1 4420005,2\nbozuk satır\n'));
  await wait();
  assert.match(W.text(), /Araziyi dosyadan al — saha\.ncn/); assert.match(W.$('[data-ar="guess"]').textContent, /Sıra dosyada yazılı değildir; önizlemeden doğrulayın/);
  assert.deepEqual(W.$$('[data-col]').map((e) => e.querySelectorAll('option').find((o) => o.selected).value), ['no', 'x', 'y', 'z']);
  assert.equal(W.$('[data-ar="take"]').disabled, true);
  W.tick('[data-k="checked"]', true); assert.equal(W.$('[data-ar="take"]').disabled, false);
  W.set('[data-k="unit"]', '0.001'); assert.equal(W.$('[data-ar="take"]').disabled, true); assert.equal(W.$('[data-k="checked"]').checked, false); // birim değişti: yeniden onay
  W.set('[data-k="unit"]', '1'); W.tick('[data-k="checked"]', true);
  W.$('[data-ar="take"]').click(); await wait();
  const P = [...W.doc.items.values()].map((i) => i.e).filter((e) => e.layer === 'ARAZI-NOKTA');
  assert.equal(P.length, 4); assert.deepEqual(P[0].position, { x: 482000.123, y: 4420000.456, z: 951.23 }); assert.ok(P.every((e) => !e.pvTerrain));
  assert.equal(W.doc.undoStack.length, u0 + 1);
  const T = A.terrainList()[0]; assert.deepEqual([T.name, T.rule.layers, T.rule.kinds, T.file.name], ['saha', ['ARAZI-NOKTA'], ['point'], 'saha.ncn']); assert.match(T.file.date, /^\d{4}-\d\d-\d\d$/);
  assert.match(W.$('[data-ar="notes"]').textContent, /4 nokta alındı; 1 satır okunamadı, 1 noktanın kotu yok \(alınmadı\)/); assert.match(W.$('[data-ar="notes"]').textContent, /6\. satır: .*bozuk satır/);
  assert.match(W.$('[data-ar="state"]').textContent, /ONAY BEKLİYOR/);
  settleSide(W.doc); assert.equal(W.doc.undoStack.length, u0 + 1);
  const now = JSON.stringify(W.project);
  W.doc.undo(); assert.equal(W.doc.items.size, n0); assert.equal(JSON.stringify(W.project), was); assert.ok(!W.doc.layers.has('ARAZI-NOKTA'));
  W.doc.redo(); assert.equal(W.doc.items.size, n0 + 4); assert.equal(JSON.stringify(W.project), now);
  assert.ok(p);
});

test('ARAZIOKU: ters sıra kendiliğinden bulunur; seçilen sütun ötekinden kalkar; dolu katman söylenir; numaralar isteğe bağlı', async () => {
  const W = kur([pt(X, Y, 5, 'ARAZI-NOKTA')]);
  registry.fileImporters.xyz('t.xyz', bytes('P2;4420001.5;482001.5;950\nP3;4420011.5;482001.5;951\nP4;4420001.5;482011.5;952\n')); await wait();
  const roles = () => W.$$('[data-col]').map((e) => e.querySelectorAll('option').find((o) => o.selected).value);
  assert.deepEqual(roles(), ['no', 'y', 'x', 'z']); assert.equal(W.$('[data-k="layer"]').value, 'ARAZI-NOKTA-2'); // dolu katman önerilmez
  W.set('[data-col="1"]', 'x'); assert.deepEqual(roles(), ['no', 'x', '', 'z']); W.tick('[data-k="checked"]', true); assert.equal(W.$('[data-ar="take"]').disabled, true);
  W.set('[data-col="1"]', 'y'); W.set('[data-col="2"]', 'x');
  const l = W.$('[data-k="layer"]'); l.value = 'arazi-nokta'; l.fire('input'); assert.match(W.$('[data-ar="layer-warn"]').textContent, /Bu katmanda nesne var/);
  l.value = 'A*B'; l.fire('input'); W.tick('[data-k="checked"]', true); assert.equal(W.$('[data-ar="take"]').disabled, true);
  l.value = 'YENI'; l.fire('input'); W.tick('[data-k="labels"]', true); W.$('[data-ar="take"]').click(); await wait();
  const E = [...W.doc.items.values()].map((i) => i.e); assert.deepEqual(E.filter((e) => e.layer === 'YENI').map((e) => e.position), [{ x: 482001.5, y: 4420001.5, z: 950 }, { x: 482001.5, y: 4420011.5, z: 951 }, { x: 482011.5, y: 4420001.5, z: 952 }]);
  assert.deepEqual(E.filter((e) => e.type === 'TEXT').map((e) => [e.layer, e.text]), [['YENI-NO', 'P2'], ['YENI-NO', 'P3'], ['YENI-NO', 'P4']]);
});

test('ARAZIOKU: birimsiz çizime alınmaz, birim istenir; mm çizimde kot ve koordinat mm; iptal hiçbir şey yazmaz', async () => {
  const src = bytes('1 482000.1 4420000.1 950.5\n2 482010.1 4420000.1 951\n3 482000.1 4420010.1 952\n');
  const W = kur([pt(1, 1, 1)], { units: 0 }); registry.fileImporters.ncn('a.ncn', src); await wait();
  W.tick('[data-k="checked"]', true); assert.equal(W.$('[data-ar="take"]').disabled, true); assert.match(W.$('[data-ar="unit"]').textContent, /program milimetre sayar/);
  W.$('[data-ar="units"]').click(); await wait(); assert.deepEqual(W.runs, ['UNITS']); assert.equal(W.doc.items.size, 1);
  const M = kur([pt(1, 1, 1)], { units: 4 }); registry.fileImporters.ncn('a.ncn', src); await wait();
  M.tick('[data-k="checked"]', true); M.$('[data-ar="take"]').click(); await wait();
  close([...M.doc.items.values()].map((i) => i.e).find((e) => e.layer === 'ARAZI-NOKTA').position.z, 950500, 1e-6);
  const C = kur([pt(1, 1, 1)]); registry.fileImporters.ncn('a.ncn', src); await wait(); C.dlg.querySelectorAll('button').find((b) => b.textContent === 'İptal').click(); await wait();
  assert.equal(C.doc.items.size, 1); assert.equal(A.terrainStore(), null);
});

const LX = (units, surf, extra = '') => `<?xml version="1.0"?><LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">${units}<Surfaces>${surf}</Surfaces>${extra}</LandXML>`;
const SURF = (name, dz = 0, hide = '') => `<Surface name="${name}"><Definition surfType="TIN"><Pnts><P id="1">4420000 482000 ${951 + dz}</P><P id="2">4420000 482010 ${952 + dz}</P><P id="3">4420010 482010 ${953 + dz}</P><P id="4">4420010 482000 ${952 + dz}</P></Pnts><Faces><F>1 2 3</F><F${hide}>1 3 4</F></Faces></Definition></Surface>`;
const M_ = '<Units><Metric linearUnit="meter"/></Units>';

test('ARAZIOKU, LandXML: kuzey-doğu-kot; her yüzey kendi katmanında ayrı kayıt; gizli yüz söylenir; hepsi tek adım', async () => {
  const W = kur([pt(1, 1, 1, '0')]); settleSide(W.doc); const u0 = W.doc.undoStack.length;
  registry.fileImporters.xml('y.xml', bytes(LX(M_, SURF('Mevcut', 0, ' i="1"') + SURF('Öneri', 1)))); await wait();
  assert.match(W.$('[data-ar="info"]').textContent, /Mevcut: 4 nokta, 1 üçgen, 1 gizli yüz/); assert.equal(W.$('[data-ar="unit-file"]').textContent, 'metre');
  W.$('[data-ar="take"]').click(); await wait();
  const F = [...W.doc.items.values()].map((i) => i.e).filter((e) => e.type === '3DFACE');
  assert.deepEqual(F.map((e) => e.layer), ['ARAZI-YUZEY', 'ARAZI-YUZEY-2', 'ARAZI-YUZEY-2']); assert.deepEqual(F[0].corner1, { x: 482000, y: 4420000, z: 951 });
  assert.deepEqual(A.terrainList().map((T) => [T.id, T.name, T.rule.layers[0], T.rule.kinds[0]]), [['ar-1', 'Mevcut', 'ARAZI-YUZEY', 'face'], ['ar-2', 'Öneri', 'ARAZI-YUZEY-2', 'face']]);
  assert.match(W.$('[data-ar="notes"]').textContent, /"Mevcut": 1 gizli yüz alınmadı/); assert.equal(W.st('ar-2').state, true);
  settleSide(W.doc); assert.equal(W.doc.undoStack.length, u0 + 1); W.doc.undo(); assert.equal(A.terrainStore(), null); assert.equal(W.doc.items.size, 1);
});

test('ARAZIOKU, LandXML: birimi yazmayan dosyada birim istenir; LandXML olmayan ve bozuk dosya alınmaz; yalnız nokta', async () => {
  const W = kur([pt(1, 1, 1, '0')]);
  registry.fileImporters.xml('b.xml', bytes(LX('', SURF('A')))); await wait(); assert.equal(W.$('[data-ar="take"]').disabled, true);
  W.set('[data-k="unit"]', '0.01'); assert.equal(W.$('[data-ar="take"]').disabled, false); W.$('[data-ar="take"]').click(); await wait();
  close([...W.doc.items.values()].map((i) => i.e).find((e) => e.type === '3DFACE').corner1.z, 9.51);
  for (const [s, why] of [['<Baska/>', /LandXML dosyası değil/], [LX(M_, SURF('A').replace('1 2 3', '1 2 9')), /olmayan 9 numaralı/]]) { const V = kur([pt(1, 1, 1, '0')]); await registry.fileImporters.xml('c.xml', bytes(s)); assert.equal(V.dlg, null); assert.match(V.msgs.at(-1)[0], why); assert.equal(V.msgs.at(-1)[1], true); assert.equal(A.terrainStore(), null); }
  const P = kur([pt(1, 1, 1, '0')]); registry.fileImporters.xml('p.xml', bytes(LX(M_, '', '<CgPoints><CgPoint name="1">4420000 482000 951</CgPoint><CgPoint name="2">4420000 482010</CgPoint></CgPoints>'))); await wait();
  P.$('[data-ar="take"]').click(); await wait(); assert.match(P.$('[data-ar="notes"]').textContent, /1 nokta alındı; 1 noktanın kotu yok/); assert.deepEqual(A.terrainList()[0].rule, { layers: ['ARAZI-NOKTA'], kinds: ['point'], textLayer: null, textDist: null });
});

test('GESARAZI penceresi: durum satırı, kararlar, öneri, listeler ve çizimde seçme', async () => {
  const W = kur([...grid((x, y) => slope(x, y) + (x === 50 && y === 50 ? 10 : 0)), pt(X + 5, Y + 5, 0), pt(X + 20, Y + 20, 130)]); Object.assign(A.newTerrain({ rule: rule() }));
  W.ed.run('GESARAZI'); const st = () => W.$('[data-ar="state"]').textContent;
  assert.match(st(), /^ONAY BEKLİYOR — .*kotu 0 olan 1 nesne.*en uzun üçgen kenarı girilmedi.*farklı kot: 1.*aykırı nokta/); assert.match(W.$('[data-ar="stats"]').textContent, /taslak/);
  assert.match(W.$('[data-ar="suggest"]').textContent, /^Öneriyi al \(50 m\)$/); W.$('[data-ar="suggest"]').click(); assert.equal(A.terrainList()[0].maxEdge, 50);
  W.set('[data-k="zeroZ"]', 'skip'); W.set('[data-k="dupRule"]', 'min'); W.set('[data-k="zErr"]', '0.05');
  assert.match(st(), /^ONAY BEKLİYOR — \d+ aykırı nokta onaylanmadı$/);
  W.$('[data-ar="accept"]').click(); assert.equal(st(), 'ARAZİ HAZIR'); assert.doesNotMatch(W.$('[data-ar="stats"]').textContent, /taslak/);
  assert.match(W.text(), /121 nokta · 200 üçgen/); assert.match(W.text(), /ortanca %/); assert.match(W.$('[data-ar="dup"]').textContent, /sağa 482\.020, yukarı 4\.420\.020: 103 \/ 130 m/); assert.match(W.text(), /Uzaktan değerlendirme saha ölçümünün yerine geçmez/);
  W.set('[data-k="maxEdge"]', ''); assert.match(st(), /ONAY BEKLİYOR/);
  W.$('[data-ar="dup-sel"]').click(); await wait();
  assert.equal(W.dlg, null); assert.deepEqual([...W.ed.sel].map((id) => W.doc.items.get(id).e.position.z).sort(), [103, 130]); assert.ok(W.zoom);
});

test('GESARAZI penceresi: kesişen hatlar seçilir; kot yazısı alanları yalnız işaretliyken; yüzeyi kullanan yerleşim silmeden önce söylenir', async () => {
  const W = kur([...grid(slope), lw([[X + 1, Y + 5], [X + 99, Y + 5]], 100), lw([[X + 5, Y + 1], [X + 5, Y + 99]], 101), txt(X, Y, '951.2')]); surface({}, { kinds: ['point', 'contour'] });
  W.project.ext.pvlayout = { layouts: [{ id: 'gy-1', name: 'Saha A', terrain: { id: 'ar-1' } }] };
  W.ed.run('GESARAZI'); assert.equal(W.$('[data-k="textLayer"]'), null); W.tick('[data-kind="text"]', true); assert.ok(W.$('[data-k="textLayer"]')); assert.ok(W.$('[data-k="textDist"]')); W.tick('[data-kind="text"]', false);
  W.$('[data-ar="delete"]').click(); assert.match(W.$('[data-ar="users"]').textContent, /Saha A/); assert.equal(A.terrainList().length, 1);
  W.$('[data-ar="cross-sel"]').click(); await wait(); assert.equal([...W.ed.sel].filter((id) => W.doc.items.get(id).e.type === 'LWPOLYLINE').length, 2);
  W.ed.run('GESARAZI'); W.$('[data-ar="delete"]').click(); W.$('[data-ar="delete"]').click(); assert.equal(A.terrainList().length, 0); assert.match(W.text(), /Henüz arazi yüzeyi yok/);
});

test('hacim: 50 m² üzerinde +1 m = 50 m³ dolgu; örtüşmeyen alan kısmi; onaysız yüzeyde "kontrol edilemedi"', () => {
  const tri = (z, dx = 0) => [[X + dx, Y], [X + 10 + dx, Y], [X + dx, Y + 10]].map(([x, y], i) => [x, y, z[i]]);
  const hacim = (a, b, dx = 0, o = {}) => {
    const W = kur([face(...tri(a), 'M'), face(...tri(b, dx), 'O')]); A.newTerrain({ name: 'Mevcut', rule: { layers: ['M'], kinds: ['face'] } }); Object.assign(A.newTerrain({ name: 'Öneri', rule: { layers: ['O'], kinds: ['face'] } }), o); A.terrainStore().cur = 'ar-1';
    W.ed.run('GESARAZI'); W.$('[data-ar="volume-open"]').click(); W.$('[data-ar="volume-run"]').click(); return W.$('[data-ar="volume-result"]').textContent;
  };
  assert.match(hacim([100, 100, 100], [101, 101, 101]), /^Kazı 0 m³ · dolgu 50 m³ · fark 50 m³ · karşılaştırılamayan alan 0 m²/);
  assert.match(hacim([100, 100, 100], [101, 99, 99]), /Kazı 20,8 m³ · dolgu 4,2 m³ · fark -16,7 m³/);
  assert.match(hacim([100, 100, 100], [101, 101, 101], 5), /karşılaştırılamayan alan 75 m².*Hacim kısmidir/);
  assert.match(hacim([100, 100, 100], [101, 101, 101], 50), /^kontrol edilemedi: iki yüzey bu alanda üst üste gelmiyor$/);
  assert.match(hacim([100, 100, 100], [0, 0, 0], 0, { zeroZ: 'use' }), /kontrol edilemedi: Öneri: ONAY BEKLİYOR/);
  assert.match(hacim([100, 100, 100], [0, 0, 0]), /^kontrol edilemedi: Öneri: ONAY BEKLİYOR/);
});

test('hacim: seçili kapalı çizgi sınırdır; tek yüzeyde düğme kapalı', () => {
  const W = kur([...grid(() => 100), ...grid(() => 102, 11, 10, 'ONERI'), lw([[X + 10, Y + 10], [X + 30, Y + 10], [X + 30, Y + 20], [X + 10, Y + 20]], 0, { flag: 1, layer: 'PARSEL' })]); surface();
  const id = W.doc.order.at(-1); W.ed.sel.add(id); W.ed.run('GESARAZI'); assert.equal(W.$('[data-ar="volume-open"]').disabled, true); W.dlg.remove();
  surface({}, { layers: ['ONERI'] }); A.terrainStore().cur = 'ar-1'; W.ed.run('GESARAZI'); W.$('[data-ar="volume-open"]').click(); W.$('[data-k="ring"]').value = 'ring'; W.$('[data-ar="volume-run"]').click();
  assert.match(W.$('[data-ar="volume-result"]').textContent, /dolgu 400 m³/);
});

test('ARAZIBOY: 60 m +%10, 40 m −%20 = 101,091 m; dikdörtgen 300,639 m; arazi dışı planda ölçülür ve söylenir', () => {
  const z = (x) => 100 + 0.1 * Math.min(x, 60) - 0.2 * Math.max(0, x - 60), P = [0, 60, 100].flatMap((x) => [0, 50].map((y) => pt(X + x, Y + y, z(x))));
  const W = kur([...P, line([X, Y + 25], [X + 100, Y + 25]), line([X, Y + 10], [X + 150, Y + 10])]); surface({ maxEdge: 90 });
  const ids = W.doc.order.slice(-2), E = (i) => W.doc.items.get(ids[i]).e, s = W.st(); assert.equal(s.state, true);
  close(A.terrainLengths([E(0)], s.tin, 1).total.len, 101.091, 5e-4);
  const r = A.terrainLengths([E(1), pt(X, Y, 1)], s.tin, 1); close(r.total.gap, 50, 1e-6); close(r.total.len, 151.091, 5e-4); assert.equal(r.skipped, 1);
  for (const id of W.doc.order.slice(-3)) W.ed.sel.add(id); W.ed.run('ARAZIBOY');
  assert.match(W.$('[data-ar="lengths"]').textContent, /101,09/); assert.match(W.$('[data-ar="gap"]').textContent, /^50 m'si arazi verisi dışında, planda ölçüldü$/); assert.match(W.text(), /1 nesne çizgi değil/); assert.equal(W.$('[data-ar="draft"]'), null);
  A.terrainList()[0].maxEdge = null; W.dlg.remove(); W.ed.run('ARAZIBOY'); assert.match(W.$('[data-ar="draft"]').textContent, /^kontrol edilemedi/);
  const D = kur([...[[0, 0], [100, 0], [0, 50], [100, 50]].map(([x, y]) => pt((X + x) * 1000, (Y + y) * 1000, (100 + 0.08 * x) * 1000)), lw([[0, 0], [100, 0], [100, 50], [0, 50]].map(([x, y]) => [(X + x) * 1000, (Y + y) * 1000]), 0, { flag: 1, layer: 'CIT' })], { units: 4 }); surface({ maxEdge: 150 });
  close(A.terrainLengths([D.doc.items.get(D.doc.order.at(-1)).e], D.st().tin, 0.001).total.len, 300.639, 5e-4);
});

test('ARAZIBOY: yüzey ya da seçim yoksa söylenir; paftada çalışmaz', () => {
  const W = kur([line([0, 0], [1, 1])]); W.ed.sel.add(W.doc.order[0]); W.ed.run('ARAZIBOY'); assert.match(W.msgs.at(-1)[0], /önce GESARAZI/); assert.equal(W.dlg, null);
  W.ed.app.inLayout = true; for (const c of ['GESARAZI', 'ARAZIOKU', 'ARAZIBOY']) { W.ed.run(c); assert.match(W.msgs.at(-1)[0], /Model sekmesine geçin/); assert.equal(W.dlg, null); }
});

test('kaynak seçimden: kotsuz nokta ve sayı yazısı birlikteyse kot yazısı önerilir; kot yazısı durumu', () => {
  const W = kur([pt(X, Y, 0), pt(X + 10, Y, 0), pt(X, Y + 10, 0), txt(X + 0.2, Y, '951,20'), txt(X + 10.2, Y, '952.10'), txt(X + 0.2, Y + 10, '953'), txt(X + 5, Y + 5, 'ÇAM')]);
  const R = A.ruleFromEntities([...W.doc.items.values()].map((i) => i.e)); assert.deepEqual(R, { layers: ['KOT'], kinds: ['point', 'text'], textLayer: 'YAZI', textDist: null });
  const T = Object.assign(A.newTerrain({ rule: R }), { maxEdge: 30, zErr: 0.1 }); assert.equal(W.st().state, null); assert.match(W.st().reasons.join(), /yazı ile nokta arası uzaklık girilmedi/);
  T.rule.textDist = 1; const s = W.st(); assert.equal(s.state, true); close(s.stats.zMin, 951.2); assert.match(s.warnings.join('\n'), /1 yazı kot olarak okunamadı[\s\S]*1 kot yazısı tam sayı/);
  assert.equal(A.ruleFromEntities([txt(0, 0, '5')]), null); assert.equal(collectTerrain(W.doc, T, 1).kind.length, 3);
});

// ---------------- bağımsız denetim ----------------
const N3 = bytes('1 482000.1 4420000.1 950.5\n2 482010.1 4420000.1 951\n3 482000.1 4420010.1 952\n');
const al = async (W, layer = null, labels = false) => {
  registry.fileImporters.ncn('a.ncn', N3); await wait();
  if (layer) { const l = W.$('[data-k="layer"]'); l.value = layer; l.fire('input'); }
  if (labels) W.tick('[data-k="labels"]', true);
  W.tick('[data-k="checked"]', true); W.$('[data-ar="take"]').click(); await wait();
};

test('denetim: büyük/küçük harfi farklı yazılan katman aynı katmandır; ikinci katman açılmaz', async () => {
  const W = kur([pt(1, 1, 1, 'Zemin'), pt(2, 2, 1, 'Zemin-No')]); await al(W, 'ZEMIN', true);
  assert.deepEqual([...W.doc.layers.keys()], ['0', 'Zemin', 'Zemin-No']); assert.deepEqual([...new Set([...W.doc.items.values()].map((i) => i.e.layer))], ['Zemin', 'Zemin-No']);
  assert.deepEqual(A.terrainList()[0].rule.layers, ['Zemin']); assert.equal(W.st().src.n, 4);
  const M = kur(grid(slope)); M.doc.addLayer('Arazi-Ucgen'); surface(); A.writeMesh(M.doc, M.st()); assert.ok(!M.doc.layers.has('ARAZI-UCGEN')); assert.equal([...M.doc.items.values()].filter((i) => i.e.layer === 'Arazi-Ucgen').length, 200);
});

test('denetim: inceleme modunda bırakılan arazi dosyası pencere açmaz, "alındı" demez; geri çevrilen işlem iz bırakmaz', async () => {
  const { setActive } = await import('../src/ext/review.js');
  const W = kur([pt(1, 1, 1)]), was = JSON.stringify(W.project), L = [...W.doc.layers.keys()];
  setActive(true, { quiet: true });
  try {
    for (const x of ['ncn', 'xyz', 'xml']) { registry.fileImporters[x]('a.' + x, N3); await wait(); assert.equal(W.dlg, null, x); }
    assert.ok(W.msgs.length > 0 && W.msgs.every(([m, bad]) => bad && /salt okunur/.test(m)), JSON.stringify(W.msgs));
    assert.deepEqual(A.importTerrain(W.doc, 'x', [{ name: 'A', layer: 'YENI', kinds: ['point'], ents: [pt(0, 0, 1, 'YENI')] }]), []);
  } finally { setActive(false, { quiet: true }); }
  assert.deepEqual([...W.doc.layers.keys()], L); assert.equal(JSON.stringify(W.project), was); assert.equal(W.doc.items.size, 1);
});

test('denetim: renkli ağın üçgeni silinince, taşınınca ya da çoğaltılınca "yüzeyle aynı değil" yazar', () => {
  const W = kur(grid(slope)); surface(); A.writeMesh(W.doc, W.st()); assert.equal(A.meshStatus(W.doc, W.st()), 'ok');
  const M = W.doc.order.filter((id) => W.doc.items.get(id).e.pvTerrain), e = W.doc.items.get(M[0]).e, move = (q) => { const o = structuredClone(q); for (const c of ['corner1', 'corner2', 'corner3', 'corner4']) o[c].x += 1; return o; };
  for (const ch of [[{ id: M[0], before: structuredClone(e), after: null }], [{ id: M[0], before: structuredClone(e), after: move(e) }], [{ id: 'kopya', before: null, after: structuredClone(e) }], [{ id: 'cizgi', before: null, after: { ...line([X, Y], [X + 1, Y]), pvTerrain: e.pvTerrain } }]]) {
    W.doc.commit('x', ch); assert.equal(A.meshStatus(W.doc, W.st()), 'old'); W.doc.undo(); assert.equal(A.meshStatus(W.doc, W.st()), 'ok');
  }
  W.doc.commit('x', [{ id: M[0], before: structuredClone(e), after: null }]); W.ed.run('GESARAZI'); assert.match(W.$('[data-ar="mesh-old"]').textContent, /bu yüzeyle aynı değil/);
});

test('denetim: daire ve yayların boyu gerçek yay boyudur (r = 400 m dairede fark 2 cm\'den az), eğik ve aynalı düzlemde de', () => {
  const W = kur([[-900, -900], [900, -900], [-900, 900], [900, 900]].map(([x, y]) => pt(X + x, Y + y, 100))); surface({ maxEdge: 5000 });
  const T = W.st().tin, len = (e) => A.terrainLengths([{ layer: 'K', ...e }], T, 1).total.plan, c = { x: X, y: Y, z: 0 }, C = 2 * Math.PI * 400;
  close(len({ type: 'CIRCLE', center: c, radius: 400 }), C, 0.02);
  close(len({ type: 'ARC', center: c, radius: 400, startAngle: 5, endAngle: 1 }), 400 * (2 * Math.PI - 4), 0.02);
  close(len(lw([[X - 400, Y], [X + 400, Y]], 0, { flag: 1, vertices: [{ x: X - 400, y: Y, bulge: 1 }, { x: X + 400, y: Y, bulge: 1 }] })), C, 0.02);
  for (const s of [1, -1]) { // çeyrek yay + kiriş: iki yönde de yayın kendi tarafında
    const e = lw([[X + 400, Y], [X, Y + 400], [X, Y]], 0, { vertices: [{ x: X + 400, y: Y, bulge: s * Math.tan(Math.PI / 8) }, { x: X, y: Y + 400, bulge: 0 }, { x: X, y: Y, bulge: 0 }] });
    close(len(e), C / 4 + 400, 0.02);
  }
  close(len({ type: 'ARC', center: { x: -X, y: Y, z: 0 }, radius: 400, startAngle: 0, endAngle: 1, extrusionDirection: { x: 0, y: 0, z: -1 } }), 400, 0.01);
  const g = A.terrainLengths([{ type: 'ARC', layer: 'K', center: { x: -X, y: Y, z: 0 }, radius: 400, startAngle: 0, endAngle: 1, extrusionDirection: { x: 0, y: 0, z: -1 } }], T, 1).total.gap; assert.equal(g, 0); // aynalı yay arazinin içinde
});

test('denetim: katman yeniden adlandırılınca kaynak kuralı izler', () => {
  const W = kur([...grid(slope), txt(X, Y, '951.2')]); surface({}, { textLayer: 'YAZI' }); const R = () => A.terrainList()[0].rule;
  for (const fn of registry.layerRename) fn(W.doc, 'KOT', 'ZEMIN'); assert.deepEqual([R().layers, R().textLayer], [['ZEMIN'], 'YAZI']);
  for (const fn of registry.layerRename) fn(W.doc, 'YAZI', 'KOTLAR'); assert.equal(R().textLayer, 'KOTLAR');
  for (const fn of registry.layerRename) fn(W.doc, 'ZEMIN', 'KOT'); assert.deepEqual(R().layers, ['KOT']); assert.equal(W.st().src.n, 121);
});

test('denetim: hacim farkı "-0" yazılmaz; pencere kapanıp proje değişince gecikmeli hesap çökmez', async () => {
  const f = (z) => [[X, Y, z], [X + 1, Y, z], [X, Y + 1, z]], W = kur([face(...f(100), 'M'), face(...f(99.95), 'O')]);
  for (const l of ['M', 'O']) A.newTerrain({ name: l, rule: { layers: [l], kinds: ['face'] } }); A.terrainStore().cur = 'ar-1';
  W.ed.run('GESARAZI'); W.$('[data-ar="volume-open"]').click(); W.$('[data-ar="volume-run"]').click(); assert.match(W.$('[data-ar="volume-result"]').textContent, /fark 0 m³/);
  const e = W.$('[data-k="zErr"]'); e.value = '0.2'; e.fire('input'); delete W.project.ext.pvterrain;
  await new Promise((r) => setTimeout(r, 400)); // yakalanmayan hata testi düşürür
});

test('denetim: LandXML\'de 300.000\'den çok nokta alınmaz, nedeni yazılır', async () => {
  const W = kur([pt(1, 1, 1, '0')]), P = []; for (let i = 0; i < 300001; i++) P.push(`<CgPoint>${4420000 + i % 600} ${482000 + Math.floor(i / 600)} 9</CgPoint>`);
  registry.fileImporters.xml('p.xml', bytes(LX(M_, '', `<CgPoints>${P.join('')}</CgPoints>`))); await wait();
  assert.equal(W.$('[data-ar="take"]').disabled, true); assert.match(W.$('[data-ar="info"]').textContent, /300\.001 nokta: en çok 300\.000/);
});
