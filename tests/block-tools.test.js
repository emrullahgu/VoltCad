// Ü3.9 BEDIT (src/block/bedit.js), WBLOCK (src/block/wblock.js), PURGE (src/block/purge.js), AUDIT (src/block/audit.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { makeAttdef, planInsert, commitBlocks } from '../src/block/core.js';
import { planStart, planSave, planDiscard, workingSet, beditMatrix, hideFilter, trackChanges, sessionToNative, sessionFromNative } from '../src/block/bedit.js';
import { registry } from '../src/ext-api.js';
import { breakEntity, explodeEntity, purgeInfo } from '../src/modify.js';
import { setHost } from '../src/ext-api.js';
import { wblockNative, wblockDxf, wblockAllDxf, docFromNative, wblockFileName } from '../src/block/wblock.js';
import { purgePreview, purgeApply } from '../src/block/purge.js';
import { blockAudit, auditReport, auditFix, auditText } from '../src/block/audit.js';

const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

/** Oturumu eklentideki gibi commit kancasıyla izler; dönen işlev izlemeyi bitirir */
function track(d, session) {
  const hook = { before: (doc, ch) => { if (doc === d) trackChanges(doc, session, ch); } };
  registry.txHooks.push(hook);
  return () => registry.txHooks.splice(registry.txHooks.indexOf(hook), 1);
}
const insertOf = (name, x = 0, extra = {}) => ({ type: 'INSERT', layer: '0', name, insertionPoint: { x, y: 0 }, xScale: 1, yScale: 1, rotation: 0, ...extra });

function beditDoc() {
  const d = new CadDocument();
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 10, 0), makeAttdef({ tag: 'AD', pt: [0, 2] })] });
  const ins = planInsert(d, 'B', { pt: [100, 100], sx: 2, rotation: Math.PI / 2 }).insert;
  const [insId] = d.addEntities('i', [ins]);
  const [ins2] = d.addEntities('i', [planInsert(d, 'B', { pt: [-50, 0] }).insert]);
  return { d, insId, ins2 };
}

test('BEDIT: yerinde kopya → düzenle → kaydet; tanım blok çerçevesine döner, kopyalar silinir, tek geri alma adımı', () => {
  const { d, insId, ins2 } = beditDoc();
  const s = planStart(d, 'B', { ins: d.items.get(insId).e, insId });
  assert.equal(s.error, undefined);
  assert.equal(s.session.inPlace, true);
  const off = track(d, s.session);
  commitBlocks(d, 'bedit', [], s.changes);
  const ws = workingSet(d, s.session);
  assert.equal(ws.length, 2);
  // kopya çizgi dünyada: (0,0)-(10,0) → ×2, 90° → (100,100)-(100,120)
  const L = d.items.get(ws[0]).e;
  assert.ok(near(L.endPoint.x, 100, 1e-9) && near(L.endPoint.y, 120, 1e-9));
  // düzenle: kopyayı değiştir + oturumda yeni nesne çiz
  d.modifyIds('uzat', [ws[0]], (e) => { e.endPoint = { x: 100, y: 140, z: 0 }; return e; });
  d.addEntities('yeni', [line(100, 100, 120, 100)]);
  assert.equal(workingSet(d, s.session).length, 3);
  off();
  const n0 = d.undoStack.length;
  const p = planSave(d, s.session);
  assert.equal(p.error, undefined);
  assert.equal(p.count, 3);
  assert.equal(p.tagsChanged, false);
  commitBlocks(d, 'bsave', [{ name: 'B', before: p.before, after: p.def }], p.changes);
  assert.equal(d.undoStack.length, n0 + 1);
  const ents = d.blocks.get('B').entities;
  assert.equal(ents.length, 3);
  assert.ok(near(ents[0].endPoint.x, 20, 1e-9) && near(ents[0].endPoint.y, 0, 1e-9), JSON.stringify(ents[0].endPoint));
  // yeni çizgi (100,100)-(120,100) → blokta (0,0)-(0,-10)
  assert.ok(near(ents[2].endPoint.x, 0, 1e-9) && near(ents[2].endPoint.y, -10, 1e-9), JSON.stringify(ents[2].endPoint));
  assert.ok(ents.every((e) => !('_bedit' in e) && !e.uid));
  assert.deepEqual([...d.items.keys()].sort(), [insId, ins2].sort(), 'kopyalar silindi, eklemeler duruyor');
  d.undo();
  assert.equal(d.blocks.get('B').entities.length, 2);
});

test('BEDIT: eşit olmayan ölçekte yalnız öteleme; kapat (kaydetmeden) tanımı değiştirmez; döngü reddedilir; gizleme süzgeci', () => {
  const d = new CadDocument();
  d.blocks.set('N', { name: 'N', basePoint: { x: 1, y: 1, z: 0 }, entities: [line(1, 1, 2, 1)] });
  const ins = { type: 'INSERT', layer: '0', name: 'N', insertionPoint: { x: 10, y: 0 }, xScale: 2, yScale: 3, rotation: 0.3 };
  const m = beditMatrix(d.blocks.get('N'), ins);
  assert.equal(m.inPlace, false);
  assert.deepEqual(m.M, [1, 0, 0, 1, 9, -1]);
  const s = planStart(d, 'N', { ins });
  commitBlocks(d, 'b', [], s.changes);
  const before = d.blocks.get('N');
  const dis = planDiscard(d, s.session);
  d.commit('kapat', dis.changes);
  assert.equal(d.items.size, 0);
  assert.equal(d.blocks.get('N'), before);
  // döngü: oturumda bloğun kendi eklemesi eklenirse kaydedilemez
  const s2 = planStart(d, 'N', {});
  const off = track(d, s2.session);
  commitBlocks(d, 'b', [], s2.changes);
  d.addEntities('kendisi', [{ type: 'INSERT', layer: '0', name: 'N', insertionPoint: { x: 0, y: 0 } }]);
  off();
  assert.match(planSave(d, s2.session).error, /döngüsel/);
  const f = hideFilter(s2.session, d);
  assert.deepEqual(f({ type: 'INSERT', name: 'N' }, [], d), []);
  assert.equal(f({ type: 'INSERT', name: 'X' }, [], d), null);
  assert.match(planStart(d, '*U2', {}).error || planStart(d, 'YOK', {}).error, /./);
  d.blocks.set('V', { name: 'V', entities: [], _vis: { states: [{ name: 'a', idx: [] }] } });
  assert.match(planStart(d, 'V', {}).error, /dinamik/);
});

test('WBLOCK: blok → yeni çizim; bağımlı iç bloklar, katmanlar, çizgi tipleri taşınır; DXF yazılır', () => {
  const d = new CadDocument();
  d.addLayer('E-PRIZ', '#ff7f00', { lt: 'DASHED' });
  d.addLayer('BOS', '#00ff00');
  d.blocks.set('İÇ', { name: 'İÇ', basePoint: { x: 0, y: 0 }, entities: [{ ...line(0, 0, 1, 0, 'E-PRIZ'), lineType: 'CENTER' }] });
  d.blocks.set('PRİZ', { name: 'PRİZ', basePoint: { x: 5, y: 5 }, units: 4, entities: [line(5, 5, 6, 5), { type: 'INSERT', layer: '0', name: 'İÇ', insertionPoint: { x: 5, y: 5 }, xScale: 1, yScale: 1, rotation: 0 }, makeAttdef({ tag: 'NO', pt: [5, 6] })] });
  d.blocks.set('KULLANILMAYAN', { name: 'KULLANILMAYAN', entities: [line(0, 0, 1, 1)] });
  const r = wblockNative(d, { source: 'block', name: 'PRİZ' });
  assert.equal(r.error, undefined);
  assert.deepEqual(r.native.blocks.map((b) => b.name), ['İÇ']);
  assert.ok(near(r.native.entities[0].startPoint.x, 0), 'taban noktası 0,0');
  assert.deepEqual(r.native.layers.map((l) => l.name).sort(), ['0', 'E-PRIZ']);
  assert.ok(r.native.ltypes.some((l) => l.key === 'CENTER') && r.native.ltypes.some((l) => l.key === 'DASHED'));
  assert.equal(r.native.units, 4);
  const nd = docFromNative(r.native);
  assert.equal(nd.items.size, 3);
  assert.ok(nd.blocks.has('İÇ') && !nd.blocks.has('KULLANILMAYAN'));
  const dxf = wblockDxf(r.native, 'PRİZ.dxf');
  assert.match(dxf, /AC1018/);
  assert.match(dxf, /\nATTDEF\r?\n/);
  assert.match(dxf, /E-PRIZ/);
  assert.equal(wblockFileName({ source: 'block', name: 'a/b' }), 'a_b');
  assert.equal(d.blocks.size, 3, 'kaynak çizim değişmez');
});

test('WBLOCK: seçim ve tüm çizim', () => {
  const d = new CadDocument();
  const ids = d.addEntities('t', [line(10, 10, 20, 10, 'A'), line(0, 0, 1, 1, 'B')]);
  const r = wblockNative(d, { source: 'objects', ids: [ids[0]], base: [10, 10] });
  assert.equal(r.native.entities.length, 1);
  assert.ok(near(r.native.entities[0].startPoint.x, 0));
  assert.deepEqual(r.native.layers.map((l) => l.name).sort(), ['0', 'A']);
  assert.equal(r.native.entities[0].uid, undefined);
  assert.equal(wblockNative(d, { source: 'all' }).native.entities.length, 2);
  assert.match(wblockNative(d, { source: 'objects', ids: [] }).error, /seçilmedi/);
});

test('PURGE: önizleme ağacı, temizlenemeyen nedenleri, seçerek temizleme ve geri alma', () => {
  const d = new CadDocument();
  d.addLayer('KULLANILAN'); d.addLayer('BOS1'); d.addLayer('GECERLI');
  d.blocks.set('DIŞ', { name: 'DIŞ', entities: [{ type: 'INSERT', layer: '0', name: 'İÇ', insertionPoint: { x: 0, y: 0 } }] });
  d.blocks.set('İÇ', { name: 'İÇ', entities: [line(0, 0, 1, 1, 'BOS1')] });
  d.blocks.set('KULL', { name: 'KULL', entities: [line(0, 0, 1, 1)] });
  d.addEntities('t', [line(0, 0, 1, 0, 'KULLANILAN'), { type: 'INSERT', layer: '0', name: 'KULL', insertionPoint: { x: 0, y: 0 } }, { ...line(5, 5, 5, 5), layer: '0' }]);
  const p = purgePreview(d, { currentLayer: 'GECERLI', geometry: true });
  assert.deepEqual(p.purgeable.blocks, ['DIŞ', 'İÇ'], 'iç içe kullanılmayan da bulunur');
  assert.deepEqual(p.purgeable.layers, ['BOS1']);
  assert.ok(p.inUse.layers.find((l) => l.name === 'GECERLI').reason === 'current');
  assert.equal(p.inUse.blocks.find((b) => b.name === 'KULL').model, 1);
  assert.equal(p.geometry.zero, 1);
  const n0 = d.undoStack.length;
  const r = purgeApply(d, { blocks: ['DIŞ', 'İÇ'], layers: ['BOS1', 'KULLANILAN'] }, { currentLayer: 'GECERLI', geometry: true });
  assert.equal(r.counts.blocks, 2);
  assert.equal(r.counts.layers, 1, 'kullanılan katman seçilse bile silinmez');
  assert.equal(r.geometry, 1);
  assert.equal(d.undoStack.length, n0 + 1, 'tek geri alma adımı');
  assert.ok(!d.blocks.has('DIŞ') && !d.layers.has('BOS1') && d.layers.has('KULLANILAN'));
  assert.equal(d.items.size, 2);
  d.undo();
  assert.ok(d.blocks.has('DIŞ') && d.blocks.has('İÇ') && d.layers.has('BOS1'));
  assert.equal(d.items.size, 3);
  assert.equal(purgeApply(d, {}, {}), null);
});

test('AUDIT: döngü, eksik / tanımsız öznitelik, geçersiz taban, nesne düzeyi; onarım tek adım', () => {
  const d = new CadDocument();
  d.blocks.set('A', { name: 'A', basePoint: { x: NaN, y: 0 }, entities: [line(0, 0, 1, 0), { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 0, y: 0 } }] });
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [{ type: 'INSERT', layer: '0', name: 'A', insertionPoint: { x: 0, y: 0 } }] });
  d.blocks.set('T', { name: 'T', basePoint: { x: 0, y: 0 }, entities: [makeAttdef({ tag: 'X', value: 'v', pt: [0, 0] }), makeAttdef({ tag: 'Y', pt: [0, 1] })] });
  const [ti] = d.addEntities('t', [{ type: 'INSERT', layer: '0', name: 'T', insertionPoint: { x: 0, y: 0 }, attribs: [{ type: 'ATTRIB', tag: 'X', text: 'özel', startPoint: { x: 0, y: 0 } }, { type: 'ATTRIB', tag: 'Z', text: 'yetim', startPoint: { x: 0, y: 0 } }] }]);
  d.addEntities('t', [{ type: 'INSERT', layer: '0', name: 'YOK', insertionPoint: { x: 0, y: 0 } }]);
  const codes = blockAudit(d).issues.map((i) => i.code).sort();
  assert.deepEqual(codes, ['badBase', 'cycle', 'missingAttrib', 'orphanAttrib']);
  const rep = auditReport(d);
  assert.ok(rep.rows.some((r) => r.fix === 'missingBlock'));
  assert.match(auditText(rep), /Döngüsel/);
  const n0 = d.undoStack.length;
  const r = auditFix(d);
  assert.ok(r.blocks >= 3 && r.entities >= 1);
  assert.equal(d.undoStack.length, n0 + 1, 'tek geri alma adımı');
  assert.deepEqual(blockAudit(d).issues.map((i) => i.code), ['orphanAttrib'], 'yalnız rapor kalır');
  const at = d.items.get(ti).e.attribs;
  assert.deepEqual(at.map((a) => a.tag), ['X', 'Y', 'Z'], 'tanımsız öznitelik silinmez');
  assert.equal(at[0].text, 'özel');
  assert.equal(d.blocks.get('A').basePoint.x, 0);
  d.undo();
  assert.ok(Number.isNaN(d.blocks.get('A').basePoint.x));
  assert.equal(blockAudit(d).issues.length, 4);
});

test('BEDIT çalışma kümesi: küme dışı nesneyi bölen / parçalayan adım çizimde kalır; küme nesnesinin parçaları kümede', () => {
  const d = new CadDocument();
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0, 10, 0), insertOf('IC')] });
  d.blocks.set('IC', { name: 'IC', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 5, 1, 5), line(1, 5, 2, 5)] });
  const [out, outIns] = d.addEntities('m', [line(0, 50, 100, 50), insertOf('IC', 200)]);
  const p = planStart(d, 'B', {}), s = p.session;
  const off = track(d, s);
  commitBlocks(d, 'b', [], p.changes);
  const brk = (id, a, b) => { const e = d.items.get(id).e; const parts = breakEntity(e, a, b); assert.equal(parts.length, 2); let k = 0; d.commit('Kopar', [{ id, before: structuredClone(e), after: null }, ...parts.map((x) => ({ id: `k${id}-${k++}`, before: null, after: x }))]); };
  const xpl = (id) => { const e = d.items.get(id).e; let k = 0; d.commit('X', [{ id, before: structuredClone(e), after: null }, ...explodeEntity(d, e).map((x) => ({ id: `x${id}-${k++}`, before: null, after: x }))]); };
  brk(out, [40, 50], [60, 50]); // model çizgisi: parçaları modelde kalır
  xpl(outIns); // model eklemesi: parçaları modelde kalır
  assert.equal(workingSet(d, s).length, 2);
  brk(s.ids[0], [4, 0], [6, 0]); // küme çizgisi: parçalar kümede
  xpl(s.ids[1]); // küme eklemesi parçalanır: parçalar kümede
  assert.equal(workingSet(d, s).length, 4);
  // TRIM gibi yerinde değişiklik işareti düşürse de üyelik korunur; dış nesnenin değişikliği üyelik kazandırmaz
  const wid = workingSet(d, s)[0];
  d.commit('kırp', [{ id: wid, before: structuredClone(d.items.get(wid).e), after: line(0, 0, 3, 0) }]);
  d.modifyIds('taşı', [`k${out}-0`], (e) => { e.startPoint.y += 1; });
  // uzak eşin eklediği nesne kümeye girmez
  d.commit('uzak', [{ id: 'r1', before: null, after: line(0, 9, 1, 9) }], null, { remote: true });
  assert.equal(workingSet(d, s).length, 4);
  // geri al / yinele üyeliği bozmaz
  d.undo(); d.undo(); d.undo();
  assert.equal(workingSet(d, s).length, 3);
  d.redo(); d.redo(); d.redo();
  assert.equal(workingSet(d, s).length, 4);
  off();
  const sv = planSave(d, s), dis = planDiscard(d, s);
  assert.equal(sv.count, 4);
  assert.equal(dis.changes.length, 4);
  commitBlocks(d, 'bsave', [{ name: 'B', before: sv.before, after: sv.def }], sv.changes);
  assert.deepEqual([...d.items.keys()].sort(), [`k${out}-0`, `k${out}-1`, 'r1', `x${outIns}-0`, `x${outIns}-1`].sort(), 'model nesneleri duruyor');
});

test('BEDIT oturumunun kaydı: geçersiz veri reddedilir', () => {
  const { d } = beditDoc();
  const p = planStart(d, 'B', {});
  commitBlocks(d, 'b', [], p.changes);
  const n = JSON.parse(JSON.stringify(sessionToNative(p.session)));
  assert.equal(sessionFromNative(d, n).ids.length, 2);
  assert.equal(sessionFromNative(d, { ...n, name: 'YOK' }), null);
  assert.equal(sessionFromNative(d, { ...n, M: [1, 2] }), null);
  assert.equal(sessionFromNative(d, undefined), null);
});

/** Model + pafta: 'B' modelde, 'ANTET' açılmamış paftada kullanılıyor */
function paperDocs() {
  const d = new CadDocument();
  d.addLayer('DUVAR'); d.addLayer('BOS'); d.addLayer('PAFTA');
  for (const n of ['B', 'ANTET', 'BOSTA']) d.blocks.set(n, { name: n, basePoint: { x: 0, y: 0 }, entities: [line(0, 0, 1, 0)] });
  d.addEntities('m', [insertOf('B'), line(0, 0, 5, 0, 'DUVAR')]);
  d.layouts = [{ name: 'P1', viewports: [], entities: [line(0, 0, 9, 9, 'PAFTA')] }, { name: 'P2', viewports: [], entities: [insertOf('ANTET'), line(3, 3, 3, 3)] }];
  return { d, pd: d.paperDoc(d.layouts[0]) };
}

test('PURGE pafta sekmesinden: modelin ve öteki paftaların kullandığı tanım silinmez; geri alma etkin paftadan', () => {
  const { d, pd } = paperDocs();
  const pv = purgePreview(d, { geometry: true });
  assert.deepEqual(pv.purgeable.blocks, ['BOSTA']);
  assert.deepEqual(pv.purgeable.layers, ['BOS']);
  assert.equal(pv.geometry.zero, 1, 'paftadaki sıfır uzunluklu çizgi de bulunur');
  assert.equal(pv.inUse.layers.find((l) => l.name === 'PAFTA').count, 1);
  const n0 = d.undoStack.length;
  const r = purgeApply(d, { blocks: ['BOSTA', 'B', 'ANTET'], layers: ['BOS', 'DUVAR'] }, { geometry: true, lead: pd });
  assert.deepEqual([r.counts.blocks, r.counts.layers, r.geometry], [1, 1, 1]);
  assert.ok(d.blocks.has('B') && d.blocks.has('ANTET') && d.layers.has('DUVAR') && d.layers.has('PAFTA'));
  assert.equal(pd.undoStack.length, 1);
  assert.equal(d.undoStack.length, n0, 'model yığınına adım yazılmaz');
  assert.equal(d.layouts[1]._doc.items.size, 1);
  pd.undo();
  assert.ok(d.blocks.has('BOSTA') && d.layers.has('BOS'));
  assert.equal(d.layouts[1]._doc.items.size, 2);
  pd.redo();
  assert.ok(!d.blocks.has('BOSTA'));
});

test('Çekirdek PURGE taraması (purgeInfo) da model + paftaları görür', () => {
  const { d, pd } = paperDocs();
  setHost({ modelDoc: d });
  try {
    for (const doc of [d, pd]) { const p = purgeInfo(doc); assert.deepEqual(p.blocks, ['BOSTA']); assert.deepEqual(p.layers, ['BOS']); }
  } finally { setHost(null); }
});

test('PURGE: korunan blok (açık BEDIT) ve içindekiler listelenmez', () => {
  const d = new CadDocument();
  d.addLayer('ICKAT');
  d.blocks.set('Z', { name: 'Z', entities: [insertOf('ZIC')] });
  d.blocks.set('ZIC', { name: 'ZIC', entities: [line(0, 0, 1, 0, 'ICKAT')] });
  assert.deepEqual(purgePreview(d).purgeable.blocks, ['Z', 'ZIC']);
  const p = purgePreview(d, { keepBlocks: ['Z'] });
  assert.deepEqual(p.purgeable.blocks, []);
  assert.deepEqual(p.purgeable.layers, []);
  assert.equal(purgeApply(d, { blocks: ['Z', 'ZIC'] }, { keepBlocks: ['Z'] }), null);
});

test('WBLOCK tüm çizim: paftalar, gruplar ve birimsizlik korunur; kullanılmayan yazılmaz; DXF paftayı taşır', () => {
  const { d } = paperDocs();
  d.units = 0;
  const ids = d.order.slice();
  d.groups.set('G', { name: 'G', desc: '', selectable: true, unnamed: false, ids });
  const w = wblockNative(d, { source: 'all' });
  assert.equal(w.native.units, 0);
  assert.equal(wblockNative(d, { source: 'objects', ids: [ids[0]] }).native.units, 0);
  assert.deepEqual(w.native.blocks.map((b) => b.name), ['B', 'ANTET']);
  assert.deepEqual(w.native.layers.map((l) => l.name).sort(), ['0', 'DUVAR', 'PAFTA']);
  assert.equal(w.stats.layouts, 2);
  assert.equal(w.stats.entities, 5);
  assert.notEqual(w.native.uid, d.uid);
  const nd = docFromNative(w.native);
  assert.deepEqual(nd.layouts.map((l) => [l.name, l.entities.length]), [['P1', 1], ['P2', 2]]);
  assert.equal(nd.groups.get('G').ids.length, 2);
  const maps = [d.blocks, d.layers];
  const dxf = wblockAllDxf(d);
  assert.match(dxf, /ANTET/); assert.match(dxf, /PAFTA/); assert.doesNotMatch(dxf, /BOSTA/);
  assert.deepEqual([d.blocks === maps[0], d.layers === maps[1], d.blocks.has('BOSTA')], [true, true, true], 'kaynak değişmez');
});

test('Geçici belge (WBLOCK DXF) eklenti oturum kancalarını çalıştırmaz', () => {
  let n = 0;
  const hook = { key: 'deneme', save: () => undefined, load: () => { n++; } };
  registry.nativeHooks.push(hook);
  const d = new CadDocument();
  const ids = d.addEntities('t', [line(0, 0, 1, 0)]);
  wblockDxf(wblockNative(d, { source: 'objects', ids }).native);
  assert.equal(n, 0);
  assert.ok(registry.nativeHooks.includes(hook));
  registry.nativeHooks.splice(registry.nativeHooks.indexOf(hook), 1);
});

test('AUDIT döngü onarımı görünürlük durumu dizinlerini yeniden eşler', () => {
  const d = new CadDocument();
  d.blocks.set('V', { name: 'V', basePoint: { x: 0, y: 0 }, entities: [insertOf('V'), line(0, 0, 1, 0), line(0, 0, 2, 0)], _vis: { states: [{ name: 'a', idx: [0, 1] }, { name: 'b', idx: [2] }] } });
  auditFix(d);
  assert.deepEqual(d.blocks.get('V')._vis.states.map((s) => s.idx), [[0], [1]]);
});
