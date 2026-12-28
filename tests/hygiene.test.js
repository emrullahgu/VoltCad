// Proje hijyeni (src/hygiene.js + src/ext/hygiene.js): önizleme belgeyi değiştirmez, tek geri alma adımı, AUDIT onarımları,
// küçük boşluk yapıştırma (birim dönüşümü), kopuk polyline birleştirme, iç içe PURGE, katman standardı, CSV, komutlar
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry, setHost } from '../src/ext-api.js';
import { builtinStandard } from '../src/standards.js';
import { undoBegin, undoEnd } from '../src/undomem.js';
import {
  runHygiene, commitHygiene, auditEntity, purgeScan, createModel, reportRows, reportTotal, hygieneCsv, hygieneSummary, mmToUnits,
  normalizeHygieneOptions, HYGIENE_DEFAULTS, FIX_LABELS, isXrefBlock, moveArcEnd,
} from '../src/hygiene.js';
import '../src/ext/hygiene.js';

const L = (x1, y1, x2, y2, o = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...o });
const PL = (pts, o = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: pts.map(([x, y, b]) => ({ x, y, bulge: b || 0 })), ...o });
const OFF = { audit: false, degenerate: false, emptyText: false, overkill: false, gaps: false, joinPlines: false, purge: false, standards: false };
const fixes = (r) => Object.fromEntries(reportRows(r.report).map((x) => [x.fix, x.count]));

function messy() {
  const doc = new CadDocument();
  doc.addLayer('BOS'); doc.addLayer('DUVAR'); doc.addLayer('BLOKKATMAN');
  doc.blocks.set('KULLANILMAYAN', { name: 'KULLANILMAYAN', entities: [L(0, 0, 1, 1, { layer: 'BLOKKATMAN' })] });
  doc.blocks.set('BOSBLOK', { name: 'BOSBLOK', entities: [] });
  const ids = doc.addEntities('x', [
    L(0, 0, 10, 0), L(0, 0, 10, 0), L(5, 0, 20, 0), L(3, 3, 3, 3),
    PL([[0, 50], [10, 50], [20, 50]], { layer: 'DUVAR' }), PL([[20.004, 50], [30, 50], [30, 60]], { layer: 'DUVAR' }),
    PL([[100, 100], [110, 100], [110, 110], [100.003, 100]], { layer: 'DUVAR' }),
    { type: 'TEXT', layer: '0', text: '  ', startPoint: { x: 0, y: 0 }, textHeight: 2.5 },
    { type: 'MTEXT', layer: '0', text: '{\\fArial;}', insertionPoint: { x: 0, y: 0 }, height: 2.5 },
    { type: 'INSERT', layer: '0', name: 'BOSBLOK', insertionPoint: { x: 0, y: 0 } },
    { type: 'INSERT', layer: '0', name: 'YOK', insertionPoint: { x: 0, y: 0 } },
    { type: 'CIRCLE', layer: '0', center: { x: NaN, y: 0 }, radius: 1 },
    { type: 'TEXT', layer: '0', text: 'A', startPoint: { x: 0, y: 0 }, textHeight: -1 },
  ]);
  doc.blocks.delete('YOK');
  return { doc, ids };
}

test('hat: önizleme belgeyi değiştirmez; uygulama tek geri alma adımı; geri al / yinele', () => {
  const { doc, ids } = messy();
  const snap = JSON.stringify([...doc.items.values()].map((it) => it.e));
  const n0 = doc.items.size, u0 = doc.undoStack.length;
  const res = runHygiene(doc, {}, { keepLayers: ['0'] });
  assert.equal(JSON.stringify([...doc.items.values()].map((it) => it.e)), snap, 'önizleme belgeyi değiştirdi');
  const f = fixes(res);
  assert.equal(f.emptyBlockRef, 1); assert.equal(f.missingBlock, 1); assert.equal(f.nan, 1); assert.equal(f.badValue, 1);
  assert.equal(f.zero, 1); assert.equal(f.emptyText, 2);
  assert.equal(f.ok_duplicate, 1); assert.equal(f.ok_merged, 1);
  assert.equal(f.gap, 1); assert.equal(f.join, 1); assert.equal(f.closed, 1);
  assert.equal(f.layer, 2); assert.equal(f.block, 2);
  assert.ok(reportTotal(res.report) > 10);
  const c = commitHygiene(doc, res);
  assert.ok(c.changes > 0 && c.tables);
  assert.equal(doc.undoStack.length, u0 + 1);
  assert.deepEqual([...doc.layers.keys()].sort(), ['0', 'DUVAR']);
  assert.equal(doc.blocks.size, 0);
  const types = [...doc.items.values()].map((it) => it.e.type).sort();
  assert.deepEqual(types, ['LINE', 'LWPOLYLINE', 'LWPOLYLINE', 'TEXT']);
  const line = [...doc.items.values()].find((it) => it.e.type === 'LINE').e;
  assert.deepEqual([line.startPoint.x, line.endPoint.x], [0, 20]);
  const joined = doc.items.get(ids[4]).e;
  assert.deepEqual(joined.vertices.map((v) => [v.x, v.y]), [[0, 50], [30, 50], [30, 60]], 'birleşen polyline sadeleşti');
  assert.equal(doc.items.get(ids[6]).e.flag & 1, 1, 'kapatıldı');
  assert.equal(doc.items.get(ids[12]).e.textHeight, 2.5);
  doc.undo();
  assert.equal(doc.items.size, n0);
  assert.equal(JSON.stringify([...doc.items.values()].map((it) => it.e)).length, snap.length);
  assert.deepEqual([...doc.layers.keys()], ['0', 'BOS', 'DUVAR', 'BLOKKATMAN']);
  assert.deepEqual([...doc.blocks.keys()], ['KULLANILMAYAN', 'BOSBLOK']);
  doc.redo();
  assert.equal(doc.items.size, 4);
  assert.equal(doc.blocks.size, 0);
  // ikinci çalıştırma: yapılacak bir şey kalmamalı
  const again = runHygiene(doc, {}, { keepLayers: ['0'] });
  assert.equal(reportTotal(again.report), 0, hygieneSummary(again.report));
  assert.equal(commitHygiene(doc, again), null);
});

test('AUDIT: tek nesne onarımları', () => {
  const blocks = new Map([['B', { entities: [] }]]);
  assert.equal(auditEntity(L(0, NaN, 1, 1)).e, null);
  assert.equal(auditEntity({ type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: Infinity, startAngle: 0, endAngle: 1 }).e, null);
  assert.equal(auditEntity({ type: 'INSERT', name: 'X', layer: '0', insertionPoint: { x: 0, y: 0 } }, { blocks }).fixes[0], 'missingBlock');
  let r = auditEntity({ type: 'INSERT', name: 'B', layer: '', insertionPoint: { x: 0, y: 0 }, xScale: 0, yScale: NaN, rotation: Infinity, columnCount: 0 }, { blocks });
  assert.deepEqual([r.e.layer, r.e.xScale, r.e.yScale, r.e.rotation, r.e.columnCount], ['0', 1, 1, 0, 1]);
  assert.deepEqual(r.fixes.sort(), ['badValue', 'noLayer']);
  r = auditEntity(PL([[0, 0], [NaN, 1], [2, 2]]));
  assert.equal(r.e.vertices.length, 2); assert.equal(r.fixes[0], 'nanVert');
  assert.equal(auditEntity(PL([[0, 0], [NaN, 1]])).e, null);
  r = auditEntity(L(0, 0, 1, 1, { colorIndex: 999, color: 5, lineweight: 77, lineTypeScale: -2 }));
  assert.equal(r.e.colorIndex, 256); assert.equal(r.e.color, undefined); assert.equal(r.e.lineweight, undefined); assert.equal(r.e.lineTypeScale, undefined);
  const ok = L(0, 0, 1, 1);
  assert.equal(auditEntity(ok).e, ok, 'geçerli nesne aynen döner (kopyalanmaz)');
  // eksik katman tanımı eklenir
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [L(0, 0, 1, 0)]);
  doc.items.get(id).e.layer = 'HAYALET';
  const res = runHygiene(doc, { ...OFF, audit: true });
  assert.equal(fixes(res).missingLayer, 1);
  commitHygiene(doc, res);
  assert.ok(doc.layers.has('HAYALET'));
  doc.undo();
  assert.ok(!doc.layers.has('HAYALET'));
});

test('boşluk: birim dönüşümü (m), tolerans dışı açıklık kalır, yay ucu sabit, T bağlantısında birleştirme yok', () => {
  assert.equal(mmToUnits(0.01, 4), 0.01);
  assert.equal(mmToUnits(0.01, 6), 1e-5);
  assert.ok(Math.abs(mmToUnits(25.4, 1) - 1) < 1e-12);
  const doc = new CadDocument();
  doc.units = 6; // metre: 0,01 mm = 1e-5 m
  const ids = doc.addEntities('x', [
    L(0, 0, 1, 0), L(1 + 5e-6, 0, 2, 0), // 5 µm açıklık → kapanır
    L(0, 5, 1, 5), L(1 + 5e-4, 5, 2, 5), // 0,5 mm → kalır
    { type: 'ARC', layer: '0', center: { x: 10, y: 0 }, radius: 1, startAngle: 0, endAngle: Math.PI / 2 }, L(11 + 4e-6, 0, 12, 0),
  ]);
  const res = runHygiene(doc, { ...OFF, gaps: true });
  assert.equal(fixes(res).gap, 2);
  commitHygiene(doc, res);
  const e = (i) => doc.items.get(ids[i]).e;
  // uzun doğrunun ucu hedef: ikinci doğru (eşit uzunluk → ilk sıradaki) — iki uç çakışık
  assert.ok(Math.hypot(e(0).endPoint.x - e(1).startPoint.x, e(0).endPoint.y - e(1).startPoint.y) < 1e-12);
  assert.ok(Math.abs(e(3).startPoint.x - (1 + 5e-4)) < 1e-12, 'tolerans dışı açıklık değişmedi');
  assert.equal(e(4).startAngle, 0, 'yay değişmedi');
  assert.ok(Math.abs(e(5).startPoint.x - 11) < 1e-12, 'doğru yay ucuna yapıştı');
  // T bağlantısı: üç polyline ucu aynı noktada → birleştirilmez; iki uç → birleşir
  const d2 = new CadDocument();
  const p = d2.addEntities('x', [PL([[0, 0], [10, 0]]), PL([[10, 0], [20, 0], [20, 5]]), PL([[10, 0], [10, 10]]), PL([[50, 0], [60, 0]]), PL([[60, 0], [60, 10]])]);
  const r2 = runHygiene(d2, { ...OFF, joinPlines: true });
  assert.equal(fixes(r2).join, 1);
  commitHygiene(d2, r2);
  assert.equal(d2.items.size, 4);
  assert.deepEqual(d2.items.get(p[3]).e.vertices.map((v) => [v.x, v.y]), [[50, 0], [60, 0], [60, 10]]);
  // farklı katmandaki polyline'lar birleşmez; LINE yalnız seçenekle katılır
  const d3 = new CadDocument();
  const q = d3.addEntities('x', [PL([[0, 0], [10, 0]]), PL([[10, 0], [10, 10]], { layer: 'X' }), L(0, 0, 0, -5)]);
  assert.equal(fixes(runHygiene(d3, { ...OFF, joinPlines: true })).join, undefined);
  const r3 = runHygiene(d3, { ...OFF, joinPlines: true, joinLines: true });
  assert.equal(fixes(r3).join, 1);
  commitHygiene(d3, r3);
  assert.deepEqual(d3.items.get(q[0]).e.vertices.map((v) => [v.x, v.y]), [[0, -5], [0, 0], [10, 0]]);
});

test('kopuk polyline: ters yönlü parçalar ve yaylar doğru yönde birleşir, halka kapanır', () => {
  const doc = new CadDocument();
  const b = Math.tan(Math.PI / 8); // çeyrek yay
  const ids = doc.addEntities('x', [
    PL([[0, 0], [10, 0, b], [15, 5]]),          // sağa, sonra çeyrek yay yukarı
    PL([[15, 15], [15, 5]]),                       // ters yönlü (aşağıdan yukarı olmalı)
    PL([[0, 15], [15, 15]]),                       // ters
    PL([[0, 0], [0, 15]]),                         // halka kapanır
  ]);
  const res = runHygiene(doc, { ...OFF, joinPlines: true });
  assert.equal(fixes(res).join, 3); assert.equal(fixes(res).closed, 1);
  commitHygiene(doc, res);
  const e = doc.items.get(ids[0]).e;
  assert.equal(e.flag & 1, 1);
  assert.equal(e.vertices.length, 5);
  assert.ok(Math.abs(e.vertices[1].bulge - b) < 1e-12, 'yay yönü korundu');
  // alan (işaretli) halka boyunca tutarlı: tümü aynı yönde dolaşılır
  let A = 0; const v = e.vertices; for (let i = 0; i < v.length; i++) { const j = (i + 1) % v.length; A += v[i].x * v[j].y - v[j].x * v[i].y; }
  assert.ok(Math.abs(A) > 100);
});

test('PURGE: iç içe kullanım, pafta, XREF, geçerli katman, yazı stili / çizgi tipi', () => {
  const doc = new CadDocument();
  for (const n of ['A', 'B', 'IC', 'PAFTA', 'GECERLI', 'XR|DIS', 'STILKATMAN']) doc.addLayer(n);
  doc.layers.get('STILKATMAN').lt = 'OZEL';
  doc.ltypes.set('OZEL', { name: 'OZEL', pattern: [1, -1], total: 2 });
  doc.ltypes.set('ATIL', { name: 'ATIL', pattern: [1, -1], total: 2 });
  doc.textStyles.set('KULLANILAN', { name: 'Kullanilan' });
  doc.textStyles.set('ATIL', { name: 'Atil' });
  doc.textStyles.set('SEKIL', { name: 'Sekil', shape: true });
  doc.blocks.set('DIS', { name: 'DIS', entities: [L(0, 0, 1, 0, { layer: 'B' })] });
  doc.blocks.set('IC', { name: 'IC', entities: [L(0, 0, 1, 0, { layer: 'IC' })] });
  doc.blocks.set('ICIN_ICI', { name: 'ICIN_ICI', entities: [{ type: 'INSERT', name: 'IC', layer: '0', insertionPoint: { x: 0, y: 0 } }] });
  doc.blocks.set('PAFTA_BLOK', { name: 'PAFTA_BLOK', entities: [] });
  doc.blocks.set('XREF', { name: 'XREF', entities: [], _xref: { file: 'x.dwg' } });
  doc.blocks.set('*Model_Space', { name: '*Model_Space', entities: [] });
  doc.blocks.set('KULLANILAN', { name: 'KULLANILAN', entities: [{ type: 'ATTDEF', layer: 'A', text: { text: '', styleName: 'Kullanilan' } }] });
  doc.addEntities('x', [{ type: 'INSERT', name: 'KULLANILAN', layer: '0', insertionPoint: { x: 0, y: 0 } }, L(0, 0, 1, 1, { layer: 'STILKATMAN' })]);
  doc.layouts = [{ name: 'P1', entities: [{ type: 'INSERT', name: 'PAFTA_BLOK', layer: 'PAFTA', insertionPoint: { x: 0, y: 0 } }], viewports: [] }];
  const s = purgeScan(createModel(doc), { keepLayers: ['GECERLI'] });
  assert.deepEqual(s.layers.sort(), ['B', 'IC']);
  assert.deepEqual(s.blocks.sort(), ['DIS', 'IC', 'ICIN_ICI']);
  assert.deepEqual(s.linetypes, ['ATIL'], 'yerleşik çizgi tipleri (DASHED…) ve katmanın çizgi tipi korunur');
  assert.deepEqual(s.textStyles, ['ATIL']);
  // seçmeli temizlik
  const res = runHygiene(doc, { ...OFF, purge: true, purgeLayers: false, purgeStyles: false }, { keepLayers: ['GECERLI'] });
  const f = fixes(res);
  assert.equal(f.layer, undefined); assert.equal(f.block, 3); assert.equal(f.linetype, 1); assert.equal(f.textstyle, undefined);
  commitHygiene(doc, res);
  assert.ok(!doc.blocks.has('IC') && doc.blocks.has('PAFTA_BLOK') && doc.blocks.has('XREF'));
  assert.ok(!doc.ltypes.has('ATIL') && doc.ltypes.has('DASHED'));
  doc.undo();
  assert.ok(doc.blocks.has('IC') && doc.ltypes.has('ATIL'));
});

test('OVERKILL blok tanımlarında yalnız istenirse; geri alınır, eklemeler yeniden çizilir', () => {
  const doc = new CadDocument();
  const ents = [L(0, 0, 10, 0), L(0, 0, 10, 0), L(5, 0, 15, 0), { type: 'ATTDEF', layer: '0', tag: 'NO', text: { text: '' } }];
  doc.blocks.set('SEMBOL', { name: 'SEMBOL', entities: ents });
  const [ins] = doc.addEntities('x', [{ type: 'INSERT', name: 'SEMBOL', layer: '0', insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0 }]);
  const r0 = runHygiene(doc, { ...OFF, overkill: true });
  assert.equal(reportTotal(r0.report), 0, 'varsayılan: bloklara dokunulmaz');
  const res = runHygiene(doc, { ...OFF, overkill: true, blocks: true });
  assert.equal(fixes(res).blockOverkill, 3);
  const blk = doc.blocks.get('SEMBOL');
  commitHygiene(doc, res);
  assert.equal(doc.blocks.get('SEMBOL'), blk, 'blok nesnesinin kimliği korunur');
  assert.equal(blk.entities.length, 2);
  assert.equal(blk.entities[1].type, 'ATTDEF');
  const bb = doc.items.get(ins).bbox;
  assert.ok(bb[2] >= 15 - 1e-9, 'ekleme yeniden çizildi');
  doc.undo();
  assert.equal(doc.blocks.get('SEMBOL').entities.length, 4);
});

test('katman standardı: hijyen + standart düzeltmesi tek geri alma adımı; UNDO grubu açıksa grup içinde kalır', () => {
  const doc = new CadDocument();
  doc.addLayer('Prizler');
  const [a] = doc.addEntities('x', [L(0, 0, 10, 0, { layer: 'Prizler' }), L(0, 0, 10, 0, { layer: 'Prizler' })]);
  const std = builtinStandard();
  const u0 = doc.undoStack.length;
  const res = runHygiene(doc, { ...OFF, overkill: true, standards: true }, { standard: std });
  assert.equal(fixes(res).std, 1);
  assert.equal(doc.items.get(a).e.layer, 'Prizler', 'önizleme değiştirmez');
  const c = commitHygiene(doc, res, { standard: std });
  assert.equal(c.standards, 1);
  assert.equal(doc.undoStack.length, u0 + 1, 'tek adım');
  assert.equal(doc.items.size, 1);
  assert.equal(doc.items.get(a).e.layer, 'E-PRIZ');
  assert.ok(!doc.layers.has('Prizler'));
  doc.undo();
  assert.equal(doc.items.size, 2);
  assert.equal(doc.items.get(a).e.layer, 'Prizler');
  assert.ok(doc.layers.has('Prizler'));
  doc.redo();
  assert.equal(doc.items.get(a).e.layer, 'E-PRIZ');
  // açık UNDO grubu: birleştirme gruba bırakılır
  const d2 = new CadDocument();
  d2.addLayer('Prizler');
  d2.addEntities('x', [L(0, 0, 10, 0, { layer: 'Prizler' }), L(0, 0, 10, 0, { layer: 'Prizler' })]);
  const n = d2.undoStack.length;
  undoBegin(d2);
  commitHygiene(d2, runHygiene(d2, { ...OFF, overkill: true, standards: true }, { standard: std }), { standard: std });
  assert.equal(d2.undoStack.length, n + 2);
  undoEnd(d2);
  assert.equal(d2.undoStack.length, n + 1);
});

test('kapsam: seçim verilirse OVERKILL / boşluk yalnız seçimde; kilitli katman atlanır', () => {
  const doc = new CadDocument();
  doc.addLayer('K', '#fff', { locked: true });
  const ids = doc.addEntities('x', [L(0, 0, 10, 0), L(0, 0, 10, 0), L(0, 5, 10, 5), L(0, 5, 10, 5), L(0, 9, 1, 9, { layer: 'K' }), L(0, 9, 1, 9, { layer: 'K' })]);
  const res = runHygiene(doc, { ...OFF, overkill: true }, { ids: [ids[0], ids[1]] });
  assert.equal(fixes(res).ok_duplicate, 1);
  const all = runHygiene(doc, { ...OFF, overkill: true });
  assert.equal(fixes(all).ok_duplicate, 2);
  assert.equal(all.report.locked, 2);
});

test('CSV rapor: BOM, ";" ayraç, özet + nesne satırları; seçenek doğrulama', () => {
  const { doc } = messy();
  const res = runHygiene(doc, {}, { keepLayers: ['0'] });
  const csv = hygieneCsv(res.report, { drawing: 'ornek.dxf', date: new Date(2026, 10, 29) });
  assert.ok(csv.startsWith('﻿'));
  assert.match(csv, /"Çizim";"ornek.dxf"/);
  assert.match(csv, /"Denetim \(AUDIT\)";"Tanımsız bloğa başvuru silindi";"1"/);
  assert.match(csv, /"Kullanılmayanları temizle \(PURGE\)";"Kullanılmayan katman silindi";"LAYER";"BOS";"BOS"/);
  assert.ok(csv.endsWith('\r\n'));
  for (const r of reportRows(res.report)) assert.ok(FIX_LABELS[r.fix], r.fix);
  const o = normalizeHygieneOptions({ gapTolMm: -3, overkillOpts: { tol: 0.5 }, purge: 0 });
  assert.equal(o.gapTolMm, HYGIENE_DEFAULTS.gapTolMm);
  assert.equal(o.overkillOpts.tol, 0.5);
  assert.equal(o.overkillOpts.plines, true);
  assert.equal(o.purge, false);
});

// ---------------- Eklenti komutları (sahte ana bilgisayar) ----------------
function host(doc) {
  const msgs = [];
  const ed = {
    doc, currentLayer: '0', sel: new Set(), selectionChanged() {}, prompt: '', tool: null, app: { message: (m) => msgs.push(m) },
    setPrompt(p) { this.prompt = p; }, finishTool(m) { if (m) msgs.push(m); this.tool = null; },
  };
  setHost({ editor: ed, modelDoc: doc, get doc() { return doc; }, app: { message: (m) => msgs.push(m) }, toast: (m) => msgs.push(m), renderLayers() {}, renderer: { request() {} } });
  return { ed, msgs };
}

test('komutlar: OVERKILL / -OVERKILL / HIJYEN / -HIJYEN kayıtları', () => {
  for (const c of ['HIJYEN', 'CLEANUP', 'PROJEHIJYENI', 'TEMIZLIK']) assert.equal(registry.commands[c], 'hygiene', c);
  for (const c of ['-OVERKILL', '-TEMIZLE']) assert.equal(registry.commands[c], 'overkillcl', c);
  assert.equal(registry.commands['-HIJYEN'], 'hygienecl');
  assert.ok(registry.actions.overkilldlg && registry.actions.hygiene && registry.tools.overkillcl);
  assert.ok(registry.menu.some((m) => /HIJYEN/.test(m.label)));
});

test('-OVERKILL komut satırı: seçenekler, Enter ile varsayılan, tek geri alma adımı', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('x', [L(0, 0, 10, 0, { colorIndex: 1 }), L(5, 0, 20, 0, { colorIndex: 3 }), L(20, 0, 30, 0, { colorIndex: 3 })]);
  const { ed, msgs } = host(doc);
  const t = registry.tools.overkillcl(ed); ed.tool = t;
  assert.match(ed.prompt, /Nesneleri seçin/, 'seçim yoksa AutoCAD gibi önce nesne seçimi');
  assert.equal(t.onValue(''), true);
  assert.match(ed.prompt, /Bitti\(D\)\/Yoksay\(I\)\/tOlerans\(O\)\/Polyline\(P\)\/kısmi örTüşme\(T\)\/uç uca\(E\)\/ilişkisellik\(A\)/);
  assert.equal(t.onValue('I'), true); assert.match(ed.prompt, /Yok sayılacak/);
  assert.equal(t.onValue('renk'), true); assert.match(ed.prompt, /yok say: color/);
  assert.equal(t.onValue('E'), true); assert.equal(t.onValue('evet'), true);
  assert.equal(t.onValue('O'), true); assert.equal(t.onValue('0,001'), true); assert.match(ed.prompt, /tol 0.001/);
  assert.equal(t.onValue('P'), true); t.finish(); assert.match(ed.prompt, /genişlik/); t.finish(); assert.match(ed.prompt, /bölme/); t.finish();
  assert.match(ed.prompt, /Bitti/);
  assert.equal(t.onValue('zzz'), true); assert.ok(msgs.some((m) => /Geçersiz/.test(m)));
  const u = doc.undoStack.length;
  t.finish();
  assert.equal(ed.tool, null);
  assert.equal(doc.undoStack.length, u + 1);
  assert.equal(doc.items.size, 1);
  const e = doc.items.get(ids[0]).e;
  assert.deepEqual([e.startPoint.x, e.endPoint.x, e.colorIndex], [0, 30, 1]);
  assert.ok(msgs.some((m) => /OVERKILL \(tüm çizim\)/.test(m)));
});

test('-HIJYEN: kayıtlı (varsayılan) ayarlarla uygular, tek adım', () => {
  const { doc } = messy();
  const { ed, msgs } = host(doc);
  const u = doc.undoStack.length;
  registry.actions.hygienecl(ed, {});
  assert.equal(doc.undoStack.length, u + 1);
  assert.equal(doc.items.size, 4);
  assert.ok(msgs.some((m) => /Proje temizliği:/.test(m)));
  registry.actions.hygienecl(ed, {});
  assert.ok(msgs.some((m) => /temizlenecek bir şey bulunamadı/.test(m)));
});

test('blok adı büyük-küçük harf duyarsız: AUDIT silmez, PURGE kullanılmış sayar', () => {
  const doc = new CadDocument();
  doc.addLayer('IC');
  doc.blocks.set('Priz', { name: 'Priz', entities: [L(0, 0, 1, 0, { layer: 'IC' })] });
  doc.addEntities('x', [{ type: 'INSERT', name: 'PRIZ', layer: '0', insertionPoint: { x: 0, y: 0 } }]);
  assert.equal(auditEntity(doc.items.get(doc.order[0]).e, { blocks: doc.blocks }).e?.type, 'INSERT');
  const s = purgeScan(createModel(doc));
  assert.deepEqual(s.blocks, []);
  assert.deepEqual(s.layers, [], 'blok içindeki katman da kullanılmış sayılır');
  const res = runHygiene(doc, { ...OFF, audit: true, purge: true });
  assert.equal(reportTotal(res.report), 0);
});

test('XREF: dosyadan okunmuş (çözümlenmemiş, içi boş) dış referans eklemesi ve tanımı varsayılan hijyende silinmez', () => {
  const xdb = (blk) => ({
    header: { INSUNITS: 4 }, layers: [{ name: '0' }, { name: 'XREF' }], blocks: [blk],
    entities: [{ type: 'INSERT', layer: 'XREF', name: blk.name, insertionPoint: { x: 0, y: 0, z: 0 } }, L(0, 0, 10, 0)],
  });
  // eski ayrıştırıcı / eski .vcad: bayrak yok, handle var, içi boş → olası XREF
  const doc = new CadDocument();
  doc.load(xdb({ name: 'MIMARI_PLAN', basePoint: { x: 0, y: 0, z: 0 }, entities: [], handle: '1F0' }), 'a.dwg');
  assert.ok(isXrefBlock(doc.blocks.get('MIMARI_PLAN')));
  const r = runHygiene(doc, {}, { keepLayers: ['0'] });
  const f = fixes(r);
  assert.equal(f.emptyBlockRef, undefined);
  assert.equal(f.block, undefined);
  assert.equal(f.layer, undefined);
  commitHygiene(doc, r);
  assert.equal(doc.items.size, 2);
  assert.ok(doc.blocks.has('MIMARI_PLAN') && doc.layers.has('XREF'));
  // ayrıştırıcı BLOCK_RECORD bayrağını taşıyorsa: 4 (xref) korunur, 0 (sıradan boş blok) eskisi gibi temizlenir
  const d2 = new CadDocument();
  d2.load(xdb({ name: 'X2', basePoint: { x: 0, y: 0, z: 0 }, entities: [], handle: '1F1', flags: 4 }), 'b.dwg');
  assert.equal(fixes(runHygiene(d2, {}, { keepLayers: ['0'] })).emptyBlockRef, undefined);
  const d3 = new CadDocument();
  d3.load(xdb({ name: 'BOS', basePoint: { x: 0, y: 0, z: 0 }, entities: [], handle: '1F2', flags: 0 }), 'c.dwg');
  const f3 = fixes(runHygiene(d3, {}, { keepLayers: ['0'] }));
  assert.equal(f3.emptyBlockRef, 1);
  assert.equal(f3.block, 1);
});

test('kopuk polyline birleştirme: farklı XDATA / genişletme sözlüğü taşıyanlar birleşmez, aynı XDATA birleşir', () => {
  const xd = (c) => [{ app: 'VOLTCAD', values: [[1000, c]] }];
  const doc = new CadDocument();
  doc.units = 6;
  const ids = doc.addEntities('x', [
    PL([[0, 0], [5, 0]], { layer: 'KABLO', xdata: xd('C1') }), PL([[5, 0], [5, 7]], { layer: 'KABLO', xdata: xd('C2') }),
    PL([[20, 0], [25, 0]], { layer: 'KABLO', xdata: xd('C3') }), PL([[25, 0], [25, 7]], { layer: 'KABLO' }),
    PL([[40, 0], [45, 0]], { layer: 'KABLO', extensionDictionary: 'A1' }), PL([[45, 0], [45, 7]], { layer: 'KABLO', extensionDictionary: 'A2' }),
    PL([[60, 0], [65, 0]], { layer: 'KABLO', xdata: xd('C4') }), PL([[65, 0], [65, 7]], { layer: 'KABLO', xdata: xd('C4') }),
  ]);
  const r = runHygiene(doc, {});
  assert.equal(fixes(r).join, 1, 'yalnız aynı XDATA\'lı çift');
  commitHygiene(doc, r);
  assert.equal(doc.items.size, 7);
  for (const i of [0, 1, 2, 3, 4, 5]) assert.ok(doc.items.has(ids[i]), `parça ${i} korunur`);
  assert.deepEqual(doc.items.get(ids[1]).e.xdata, xd('C2'));
  assert.equal(doc.items.get(ids[6]).e.vertices.length, 3);
  assert.deepEqual(doc.items.get(ids[6]).e.xdata, xd('C4'));
});

test('boşluk: iki yay arasındaki açıklık gerçekten kapanır (yay ucu hedef noktaya taşınır, yarıçap uyarlanır)', () => {
  const doc = new CadDocument();
  doc.units = 4;
  const ids = doc.addEntities('x', [
    { type: 'ARC', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 },
    { type: 'ARC', layer: '0', center: { x: 0, y: 20.003, z: 0 }, radius: 10, startAngle: Math.PI, endAngle: 1.5 * Math.PI },
  ]);
  const ends = (e) => [[e.center.x + e.radius * Math.cos(e.startAngle), e.center.y + e.radius * Math.sin(e.startAngle)], [e.center.x + e.radius * Math.cos(e.endAngle), e.center.y + e.radius * Math.sin(e.endAngle)]];
  const r = runHygiene(doc, { ...OFF, gaps: true, gapTolMm: 0.01 });
  assert.equal(fixes(r).gap, 1);
  commitHygiene(doc, r);
  const a = ends(doc.items.get(ids[0]).e), b = ends(doc.items.get(ids[1]).e);
  const d = Math.min(...a.flatMap((p) => b.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1]))));
  assert.ok(d < 1e-9, `uç aralığı ${d}`);
  // taşınan yayın öteki ucu yerinde
  const moved = Math.abs(doc.items.get(ids[0]).e.radius - 10) > 1e-12 ? 0 : 1;
  assert.ok(Math.abs(doc.items.get(ids[moved]).e.radius - 10) > 1e-6, 'taşınan yayın yarıçapı uyarlandı');
  const other = ends(doc.items.get(ids[moved]).e)[0]; // iki yayda da açıklık bitiş ucunda; başlangıç ucu sabit
  const orig = moved === 0 ? [10, 0] : [-10, 20.003];
  assert.ok(Math.hypot(other[0] - orig[0], other[1] - orig[1]) < 1e-9);
  // doğrusal üç nokta → yay değişmez
  const e = { type: 'ARC', center: { x: 0, y: 0 }, radius: 1, startAngle: 0, endAngle: Math.PI };
  assert.equal(moveArcEnd(e, 1, [1, 0]), false);
  assert.equal(e.radius, 1);
});

test('-OVERKILL betik uyumu: "Nesneleri seçin" ALL, Enter, Enter; AutoCAD T harfi', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [L(0, 0, 10, 0), L(5, 0, 20, 0), L(0, 5, 10, 5), L(0, 5, 10, 5)]);
  const { ed, msgs } = host(doc);
  const t = registry.tools.overkillcl(ed); ed.tool = t;
  assert.equal(t.onValue('ALL'), true);
  assert.ok(!msgs.some((m) => /Geçersiz/.test(m)), 'ALL geçerli seçim');
  assert.match(ed.prompt, /Nesneleri seçin/);
  t.finish(); // Enter: seçimi bitir
  assert.match(ed.prompt, /Bitti\(D\)/);
  assert.equal(t.onValue('T'), true); assert.match(ed.prompt, /Kısmen örtüşen/);
  assert.equal(t.onValue('E'), true);
  assert.equal(t.onValue('A'), true); assert.match(ed.prompt, /İlişkisel/); t.finish();
  t.finish(); // Enter: Bitti
  assert.equal(ed.tool, null);
  assert.equal(doc.items.size, 2);
  // önceden seçim varsa (pickfirst) seçim sorulmaz, yalnız seçim işlenir
  const d2 = new CadDocument();
  const q = d2.addEntities('x', [L(0, 0, 10, 0), L(0, 0, 10, 0), L(0, 5, 10, 5), L(0, 5, 10, 5)]);
  const h2 = host(d2);
  h2.ed.sel = new Set([q[0], q[1]]);
  const t2 = registry.tools.overkillcl(h2.ed); h2.ed.tool = t2;
  assert.match(h2.ed.prompt, /Bitti\(D\)/);
  t2.finish();
  assert.equal(d2.items.size, 3);
});
