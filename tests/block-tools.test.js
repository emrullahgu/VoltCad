// Ü3.9 BEDIT (src/block/bedit.js), WBLOCK (src/block/wblock.js), PURGE (src/block/purge.js), AUDIT (src/block/audit.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { makeAttdef, planInsert, commitBlocks } from '../src/block/core.js';
import { planStart, planSave, planDiscard, workingSet, beditMatrix, hideFilter } from '../src/block/bedit.js';
import { wblockNative, wblockDxf, docFromNative, wblockFileName } from '../src/block/wblock.js';
import { purgePreview, purgeApply } from '../src/block/purge.js';
import { blockAudit, auditReport, auditFix, auditText } from '../src/block/audit.js';

const line = (x0, y0, x1, y1, layer = '0') => ({ type: 'LINE', layer, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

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
  commitBlocks(d, 'b', [], s2.changes);
  d.addEntities('kendisi', [{ type: 'INSERT', layer: '0', name: 'N', insertionPoint: { x: 0, y: 0 } }]);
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
