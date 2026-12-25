// KARŞILAŞTIR / DWGCOMPARE saf mantığı (src/compare.js): eşleme sırası (UID → tutamaç → içerik özeti → geometri / konum),
// sınıflandırma (eklendi / silindi / değişti / taşındı / yalnız özellik), öznitelik, katman, blok ve pano farkları,
// "karşıdakini al" işlemleri (tek geri alma adımı), revizyon bulutları, CSV, PDF ve DXF gidiş-dönüşünde gürültüsüzlük.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { applyOps } from '../src/ops.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { uidTableFromLibredwg, dxfUidOptions } from '../src/uiddxf.js';
import { scanDxfPass } from '../src/dxfpass.js';
import {
  compareDocs, matchRecords, makeContext, entriesOf, eqTol, diffKeys, normView, repPoint, attribDiff, compareLayers, compareBlocks,
  comparePanels, panelList, clusterBoxes, cloudVertices, revcloudEntities, acceptOps, compareCsv, summaryText, describeChange,
  docFromNative, panelsOfNative, reverseResult, statsOf, fmtValue, KIND, KINDS,
} from '../src/compare.js';
import { buildComparePdf } from '../src/comparereport.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/vcad2.js';

const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 }, ...extra });
const circle = (x, y, r, extra = {}) => ({ type: 'CIRCLE', layer: '0', center: { x, y, z: 0 }, radius: r, ...extra });
const text = (x, y, s, extra = {}) => ({ type: 'TEXT', layer: '0', startPoint: { x, y, z: 0 }, text: s, textHeight: 2.5, ...extra });
const ins = (name, x, y, attrs = {}, extra = {}) => ({
  type: 'INSERT', layer: '0', name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0,
  attribs: Object.entries(attrs).map(([tag, v], i) => ({ type: 'ATTRIB', layer: '0', tag, text: v, startPoint: { x: x + 3, y: y - 3 * i, z: 0 }, textHeight: 1.5 })),
  ...extra,
});

/** Örnek "eski" çizim: katmanlar, blok, nesneler */
function base() {
  const d = new CadDocument();
  d.addLayer('E-PRIZ', '#ff7f00');
  d.addLayer('E-AYD', '#ffff00');
  d.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [circle(0, 0, 2)] });
  d.addEntities('ilk', [
    line(0, 0), line(0, 20), line(0, 40), circle(100, 100, 5), text(5, 5, 'Pano A'), line(200, 0),
    ins('PRIZ', 50, 50, { NO: '1', DEVRE: 'TP-1/3' }, { layer: 'E-PRIZ' }),
  ]);
  d.undoStack.length = 0;
  return d;
}
/** Aynı UID'lerle bağımsız kopya (.vcad anlık görüntüsünden) */
function twin(d) { return docFromNative(structuredClone(d.toNative()), 'kopya.vcad'); }
const byType = (res, kind) => res.items.filter((it) => it.kind === kind);
const ids = (d) => [...d.order];

test('aynı çizim: fark yok; tüm nesneler UID ile eşlenir', () => {
  const a = base(), b = twin(a);
  const r = compareDocs(a, b);
  assert.equal(r.items.length, 0);
  assert.equal(r.counts.same, 7);
  assert.equal(r.byMatch.uid, 7);
  assert.equal(r.layers.length, 0);
  assert.equal(r.blocks.length, 0);
  assert.match(summaryText(r), /Fark yok/);
});

test('sınıflandırma: eklendi / silindi / değişti / taşındı / yalnız özellik + öznitelik', () => {
  const b = base(), a = twin(b);
  const I = ids(a);
  a.modifyIds('taşı', [I[1]], (e) => { e.startPoint.x += 50; e.endPoint.x += 50; });
  a.modifyIds('renk', [I[2]], (e) => { e.colorIndex = 1; });
  a.modifyIds('yarıçap', [I[3]], (e) => { e.radius = 7; });
  a.modifyIds('yazı', [I[4]], (e) => { e.text = 'Pano B'; });
  a.deleteIds('sil', [I[5]]);
  a.modifyIds('öznitelik', [I[6]], (e) => { e.attribs[0].text = '2'; });
  a.addEntities('ekle', [line(300, 300)]);
  const r = compareDocs(a, b);
  const s = r.stats;
  assert.deepEqual([s.added, s.deleted, s.modified, s.moved, s.props], [1, 1, 3, 1, 1]);
  const mv = byType(r, KIND.MOVED)[0];
  assert.deepEqual(mv.delta, [50, 0]);
  assert.equal(mv.by, 'uid');
  assert.match(describeChange(mv), /Δ \(50; 0\)/);
  const pr = byType(r, KIND.PROPS)[0];
  assert.equal(pr.fields[0].key, 'colorIndex');
  assert.equal(pr.fields[0].to, 1);
  const tx = r.items.find((it) => it.type === 'TEXT');
  assert.equal(tx.kind, KIND.MODIFIED);
  assert.deepEqual(tx.fields.map((f) => [f.key, f.from, f.to]), [['text', 'Pano A', 'Pano B']]);
  const at = r.items.find((it) => it.type === 'INSERT');
  assert.equal(at.kind, KIND.MODIFIED);
  assert.deepEqual(at.attribs, [{ tag: 'NO', from: '1', to: '2' }]);
  assert.equal(at.fields.length, 0, 'yalnız öznitelik değeri: geometri alanı yok');
  assert.equal(s.attribs, 1);
  // silinen nesne yalnız B'de, eklenen yalnız A'da
  assert.equal(byType(r, KIND.DELETED)[0].a, null);
  assert.equal(byType(r, KIND.ADDED)[0].b, null);
  // numaralar sıralı ve benzersiz
  assert.deepEqual(r.items.map((it) => it.n), r.items.map((_, i) => i + 1));
});

test('yön: reverse eklendi ↔ silindi ve önce ↔ sonra değiştirir', () => {
  const b = base(), a = twin(b);
  a.modifyIds('renk', [ids(a)[2]], (e) => { e.colorIndex = 3; });
  a.addEntities('ekle', [line(300, 300)]);
  const r = compareDocs(a, b, { reverse: true });
  assert.equal(r.stats.deleted, 1);
  assert.equal(r.stats.added, 0);
  const p = byType(r, KIND.PROPS)[0];
  assert.equal(p.fields[0].from, 3);
  assert.equal(r.reverse, true);
  const back = reverseResult(structuredClone({ ...r, items: r.items.map((it) => ({ ...it, a: null, b: null })) }));
  assert.equal(back.items.filter((it) => it.kind === 'added').length, 1);
});

test('UID yokken: tutamaç, içerik özeti, geometri, taşıma ve yakınlık adımları', () => {
  const strip = (d, keepHandle) => {
    const n = structuredClone(d.toNative());
    for (const e of n.entities) { delete e.uid; if (!keepHandle) delete e.handle; }
    const x = docFromNative(n, 'x');
    return x;
  };
  const b = base(), a = twin(b);
  const I = ids(a);
  a.modifyIds('taşı', [I[1]], (e) => { e.startPoint.x += 5; e.endPoint.x += 5; });
  a.modifyIds('renk', [I[2]], (e) => { e.colorIndex = 1; });
  a.modifyIds('yarıçap', [I[3]], (e) => { e.radius = 7; });
  // tutamaçlar korunmuş: değişenler tutamaçla eşlenir
  const r1 = compareDocs(strip(a, true), strip(b, true));
  assert.equal(r1.items.length, 3);
  assert.ok(r1.items.every((it) => it.by === 'handle'), JSON.stringify(r1.byMatch));
  assert.equal(r1.handlesUnrelated, false);
  // tutamaç da yok: içerik özeti + geometri (renk) + taşıma + yakınlık (yarıçap)
  const r2 = compareDocs(strip(a, false), strip(b, false));
  assert.equal(r2.byMatch.hash, 4);
  assert.equal(r2.items.find((it) => it.kind === KIND.PROPS)?.by, 'geom');
  assert.equal(r2.items.find((it) => it.kind === KIND.MOVED)?.by, 'move');
  assert.equal(r2.items.find((it) => it.type === 'CIRCLE')?.by, 'prox');
  assert.equal(r2.items.length, 3);
  // yakınlık kapalı: değişenler eklendi + silindi olur
  const r3 = compareDocs(strip(a, false), strip(b, false), { proximity: false });
  assert.equal(r3.stats.added, 2);
  assert.equal(r3.stats.deleted, 2);
});

test('ilişkisiz dosyalar: tesadüfen çakışan tutamaçlar kullanılmaz', () => {
  const a = new CadDocument(), b = new CadDocument();
  const A = [], B = [];
  for (let i = 0; i < 20; i++) { A.push(line(i * 100, 0, { handle: (0x200 + i).toString(16) })); B.push(circle(i * 37 + 5000, 900, 3, { handle: (0x200 + i).toString(16) })); }
  const ea = A.map((e, i) => ({ id: i, i, e, bbox: null })), eb = B.map((e, i) => ({ id: i, i, e, bbox: null }));
  void ea; void eb;
  // farklı tip: zaten eşlenmez; aynı tip ama uzak / farklı içerik çiftleri
  const B2 = A.map((e, i) => line(i * 100 + 7777, 5000 + i * 13, { handle: e.handle, layer: 'X' }));
  a.addEntities('a', A); b.addEntities('b', B2);
  // addEntities yeni tutamaç verebilir: tutamaçlar kayıt sonrası eşitlenir
  a.order.forEach((id, i) => { a.items.get(id).e.handle = (0x200 + i).toString(16); });
  b.order.forEach((id, i) => { b.items.get(id).e.handle = (0x200 + i).toString(16); b.items.get(id).e.uid = 'farkli' + i; });
  const r = compareDocs(a, b);
  assert.equal(r.handlesUnrelated, true);
  assert.ok(!r.byMatch.handle);
  void B;
});

test('tolerans ve gürültü: varsayılan alanlar, kimlik alanları, küçük yuvarlama farkı', () => {
  assert.ok(eqTol({ x: 1, y: 2 }, { x: 1 + 1e-9, y: 2, z: 0 }, 1e-6));
  assert.ok(!eqTol({ x: 1 }, { x: 1.1 }, 1e-6));
  assert.ok(eqTol({ handle: 'A', uid: 'u1', xdata: [1], v: [] }, { handle: 'B', uid: 'u2', v: undefined }, 1e-6));
  assert.deepEqual(diffKeys({ a: 1, b: 2, layer: '0' }, { a: 1, b: 3, layer: 'X' }, 1e-6), ['b', 'layer']);
  const v = normView({ type: 'DIMENSION', name: '*D12', handle: '1F', defPoint: 1 });
  assert.equal(v.name, undefined);
  assert.equal(v.handle, undefined);
  assert.deepEqual(repPoint(line(3, 4)), [3, 4]);
  assert.deepEqual(repPoint(text(7, 8, 'x')), [7, 8]);
  // küçük sayısal gürültü (DXF yazım / okuma) fark sayılmaz
  const b = base(), a = twin(b);
  a.modifyIds('gürültü', [ids(a)[0]], (e) => { e.startPoint.x += 1e-9; e.thickness = 0; });
  assert.equal(compareDocs(a, b).items.length, 0);
  // açık tolerans: 0,5 birimlik fark yok sayılır
  a.modifyIds('küçük', [ids(a)[3]], (e) => { e.radius += 0.4; });
  assert.equal(compareDocs(a, b).items.length, 1);
  assert.equal(compareDocs(a, b, { tol: 0.5 }).items.length, 0);
});

test('yok sayılan özellikler: renk ve katman', () => {
  const b = base(), a = twin(b);
  a.modifyIds('renk', [ids(a)[0]], (e) => { e.colorIndex = 5; });
  a.modifyIds('katman', [ids(a)[1]], (e) => { e.layer = 'E-AYD'; });
  assert.equal(compareDocs(a, b).stats.props, 2);
  assert.equal(compareDocs(a, b, { ignore: ['color'] }).stats.props, 1);
  assert.equal(compareDocs(a, b, { ignore: ['color', 'layer'] }).items.length, 0);
});

test('taşınmış ve aynı zamanda rengi değişmiş blok: taşındı + özellik alanı', () => {
  const b = base(), a = twin(b);
  const I = ids(a);
  a.modifyIds('taşı', [I[6]], (e) => { e.insertionPoint.x += 10; e.insertionPoint.y -= 4; for (const t of e.attribs) { t.startPoint.x += 10; t.startPoint.y -= 4; } e.colorIndex = 2; });
  const r = compareDocs(a, b);
  assert.equal(r.items.length, 1);
  const it = r.items[0];
  assert.equal(it.kind, KIND.MOVED);
  assert.deepEqual(it.delta, [10, -4]);
  assert.ok(it.fields.some((f) => f.group === 'prop' && f.key === 'colorIndex'));
  // döndürülmüş blok taşınma sayılmaz
  a.modifyIds('döndür', [I[6]], (e) => { e.rotation = 0.5; });
  assert.equal(compareDocs(a, b).items[0].kind, KIND.MODIFIED);
});

test('öznitelik farkı: etiket büyük/küçük harf duyarsız, eksik etiket', () => {
  const d = attribDiff(ins('B', 0, 0, { no: '1', YENI: 'x' }), ins('B', 0, 0, { NO: '1', ESKI: 'y' }));
  assert.deepEqual(d, [{ tag: 'ESKI', from: 'y', to: null }, { tag: 'YENI', from: null, to: 'x' }]);
});

test('katman ve blok tanımı farkları', () => {
  const b = base(), a = twin(b);
  a.layers.get('E-PRIZ').color = '#00ff00';
  a.layers.get('E-AYD').off = true;
  a.addLayer('YENI', '#ffffff');
  b.addLayer('ESKI', '#ffffff');
  a.blocks.set('PRIZ', { ...a.blocks.get('PRIZ'), entities: [circle(0, 0, 3)] });
  a.blocks.set('ANAHTAR', { name: 'ANAHTAR', basePoint: { x: 0, y: 0, z: 0 }, entities: [] });
  a.blocks.set('*U5', { name: '*U5', entities: [] });
  const L = compareLayers(a, b);
  assert.deepEqual(L.map((x) => [x.name, x.kind]), [['E-AYD', 'modified'], ['E-PRIZ', 'modified'], ['ESKI', 'deleted'], ['YENI', 'added']]);
  assert.deepEqual(L[1].fields.map((f) => [f.key, f.from, f.to]), [['color', '#ff7f00', '#00ff00']]);
  const B = compareBlocks(a, b);
  assert.deepEqual(B.map((x) => [x.name, x.kind]), [['ANAHTAR', 'added'], ['PRIZ', 'modified']]);
  const r = compareDocs(a, b);
  assert.equal(r.stats.layers, 4);
  assert.equal(r.stats.blocks, 2);
});

test('pano cetveli farkı (autocircuit panelDiff + silinen satırlar + pano özellikleri)', () => {
  const pB = { list: [{ name: 'TP-1', U: 400, circuits: [{ no: '1', desc: 'Aydınlatma', P: 0.8 }, { no: '2', desc: 'Priz', P: 2 }] }, { name: 'TP-2', circuits: [] }] };
  const pA = { list: [{ name: 'TP-1', U: 380, circuits: [{ no: '1', desc: 'Aydınlatma', P: 1.2 }, { no: '3', desc: 'Klima', P: 2.5 }] }, { name: 'TP-3', circuits: [{ no: '1' }] }] };
  const r = comparePanels(pA, pB);
  assert.deepEqual(r.map((p) => [p.name, p.kind]), [['TP-1', 'modified'], ['TP-2', 'deleted'], ['TP-3', 'added']]);
  const t1 = r[0];
  assert.deepEqual(t1.rows.added.map((x) => x.no), ['3']);
  assert.deepEqual(t1.rows.deleted.map((x) => x.no), ['2']);
  assert.deepEqual(t1.rows.changed, [{ no: '1', field: 'P', from: 0.8, to: 1.2 }]);
  assert.deepEqual(t1.props, [{ key: 'U', from: 400, to: 380 }]);
  assert.equal(panelList({ circuits: [] }).length, 1);
  assert.equal(panelList(null).length, 0);
  // compareDocs içinde
  const res = compareDocs(base(), base(), { panelsA: pA, panelsB: pB, layers: false, blocks: false });
  assert.equal(res.stats.panelRows, 3 + 1 + 0);
  assert.equal(panelsOfNative({ panel: { name: 'X', circuits: [] } }).list.length, 1);
});

test('"karşıdakini al": tek geri alma adımı; sonra fark kalmaz; geri al eski hâle döner', () => {
  const b = base(), a = twin(b);
  b.addLayer('E-YENI', '#123456');
  b.blocks.set('LAMBA', { name: 'LAMBA', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ ...circle(0, 0, 1), layer: 'E-YENI' }] });
  b.addEntities('b', [ins('LAMBA', 400, 400, {}, { layer: 'E-YENI' })]);
  const I = ids(a);
  a.modifyIds('taşı', [I[1]], (e) => { e.startPoint.x += 50; e.endPoint.x += 50; });
  a.deleteIds('sil', [I[5]]);
  a.addEntities('ekle', [line(300, 300)]);
  a.undoStack.length = 0;
  const before = JSON.stringify(a.toNative().entities);
  const r = compareDocs(a, b);
  assert.equal(r.stats.added, 1);
  assert.equal(r.stats.deleted, 2);
  assert.equal(r.stats.moved, 1);
  const ops = acceptOps(r.items, a, b);
  assert.ok(ops.some((o) => o.op === 'layer' && o.name === 'E-YENI' && o.props.color === '#123456'));
  assert.ok(ops.some((o) => o.op === 'block' && o.name === 'LAMBA'));
  const moved = byType(r, KIND.MOVED)[0];
  const modOp = ops.find((o) => o.op === 'mod');
  assert.equal(modOp.uid, moved.a.uid);
  assert.equal(modOp.entity.handle, moved.a.e.handle, 'A\'nın tutamacı korunur');
  const res = applyOps(a, ops, { label: 'al' });
  assert.ok(res.ok, JSON.stringify(res.errors));
  assert.equal(a.undoStack.length, 1, 'tek geri alma adımı');
  const r2 = compareDocs(a, b);
  assert.equal(r2.items.length, 0, JSON.stringify(r2.items.map((x) => [x.kind, x.type, describeChange(x)])));
  assert.equal(r2.layers.filter((L) => L.kind !== 'modified').length, 0);
  a.undo();
  assert.equal(JSON.stringify(a.toNative().entities), before);
  assert.ok(!a.layers.has('E-YENI') && !a.blocks.has('LAMBA'));
  // tek değişiklik: yalnız o nesne
  const r3 = compareDocs(a, b);
  const one = acceptOps([byType(r3, KIND.ADDED)[0]], a, b);
  assert.deepEqual(one.map((o) => o.op), ['del']);
});

test('karşı UID geçerli çizimde başka nesnede varsa yeni UID verilir', () => {
  const a = base(), b = base();
  // b'nin nesnesine a'daki bir UID'yi ver (farklı nesne) — eşleme UID ile olur; yalnız-B nesnesi için çakışma denetimi
  const extra = line(900, 900);
  b.addEntities('x', [extra]);
  const r = compareDocs(a, b, { proximity: false });
  const del = r.items.filter((it) => it.kind === KIND.DELETED);
  const targetUid = ids(a).map((id) => a.items.get(id).e.uid)[0];
  del[0].b.e.uid = targetUid;
  const ops = acceptOps(del, a, b).filter((o) => o.op === 'add');
  assert.ok(ops.every((o) => o.entity.uid !== targetUid));
});

test('revizyon bulutları: kümeleme ve dışa bakan yaylı kapalı polyline', () => {
  const boxes = [[0, 0, 1, 1], [1.5, 0, 2, 1], [100, 100, 101, 101], null, [50, 50, 50, 50]];
  const g = clusterBoxes(boxes, 1);
  assert.deepEqual(g.map((x) => x.members), [[0, 1], [4], [2]]);
  assert.deepEqual(g[0].bbox, [0, 0, 2, 1]);
  const v = cloudVertices([0, 0, 10, 5], 2.5);
  assert.equal(v.length, 4 + 2 + 4 + 2);
  assert.ok(v.every((p) => p.bulge === 0.55));
  const ents = revcloudEntities([{ bbox: [0, 0, 1, 1] }, { bbox: [1.2, 0, 2, 1] }, { bbox: [200, 200, 210, 205] }], { layer: 'REVİZYON' });
  assert.equal(ents.length, 2);
  for (const e of ents) { assert.equal(e.type, 'LWPOLYLINE'); assert.equal(e.flag, 1); assert.equal(e.layer, 'REVİZYON'); assert.ok(e.vertices.length >= 4 && e.vertices.length <= 400); }
  // bulut kutusu kümeyi kapsar
  const xs = ents[1].vertices.map((p) => p.x), ys = ents[1].vertices.map((p) => p.y);
  assert.ok(Math.min(...xs) < 200 && Math.max(...xs) > 210 && Math.min(...ys) < 200 && Math.max(...ys) > 205);
});

test('CSV raporu: BOM, ; ayırıcı, bölümler ve tırnaklama', () => {
  const b = base(), a = twin(b);
  a.modifyIds('öznitelik', [ids(a)[6]], (e) => { e.attribs[0].text = '2;3'; });
  a.addEntities('ekle', [line(300, 300)]);
  const r = compareDocs(a, b, { panelsA: { list: [{ name: 'TP-1', circuits: [{ no: '1', desc: 'A' }] }] }, panelsB: { list: [{ name: 'TP-1', circuits: [] }] } });
  const csv = compareCsv(r, { meta: { a: 'yeni.dwg', b: 'eski.dwg' } });
  assert.ok(csv.startsWith('﻿# VoltCAD'));
  assert.match(csv, /Bölüm;No;Değişiklik;Eşleme;Nesne;Katman/);
  assert.match(csv, /\r\nNesne;\d+;Eklendi;;LINE;0;/);
  assert.match(csv, /Öznitelik;.*"NO: 1 → 2;3"/);
  assert.match(csv, /Pano satırı;1;Eklendi;;TP-1/);
  assert.match(csv, /# Karşı çizim \(B\);eski\.dwg/);
});

test('PDF raporu üretilir (geçerli PDF başlığı)', async () => {
  const b = base(), a = twin(b);
  a.modifyIds('öznitelik', [ids(a)[6]], (e) => { e.attribs[0].text = '2'; });
  a.addEntities('ekle', [line(300, 300)]);
  a.layers.get('E-PRIZ').color = '#00ff00';
  const r = compareDocs(a, b, { panelsA: { list: [{ name: 'TP-1', circuits: [{ no: '1', desc: 'Aydınlatma', P: 1 }] }] }, panelsB: { list: [{ name: 'TP-1', circuits: [] }] } });
  const bytes = await buildComparePdf(r, { a: 'yeni.dwg', b: 'eski.dwg', user: 'test' });
  assert.ok(bytes.length > 800);
  assert.equal(new TextDecoder('latin1').decode(bytes.slice(0, 5)), '%PDF-');
});

test('düz nesne listesi ve kaba sınır kutusu ile karşılaştırma', () => {
  const r = compareDocs([line(0, 0), circle(5, 5, 1)], [line(0, 0), circle(5, 5, 2)]);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].by, 'prox');
  assert.equal(entriesOf([line(0, 0)])[0].bbox.length, 4);
  const ctx = makeContext(null, null, {}, entriesOf([line(0, 0)]), []);
  assert.ok(ctx.tol >= 1e-6);
  const m = matchRecords([], [], ctx);
  assert.deepEqual([m.pairs.length, m.onlyA.length, m.onlyB.length], [0, 0, 0]);
});

test('biçimleme ve istatistik', () => {
  assert.equal(fmtValue({ x: 1.5, y: 2 }), '(1,5; 2)');
  assert.equal(fmtValue(null), '—');
  assert.equal(fmtValue(true), 'evet');
  assert.equal(fmtValue('x'.repeat(100), 10).length, 10);
  const s = statsOf({ items: [{ kind: 'added', attribs: [] }, { kind: 'moved', attribs: [{}] }], layers: [], blocks: [], panels: [] });
  assert.deepEqual([s.added, s.moved, s.attribs, s.total], [1, 1, 1, 2]);
  assert.deepEqual(KINDS, ['added', 'deleted', 'modified', 'moved', 'props']);
});

test('.vcad v1 (UID\'siz) anlık görüntüsü göç edilerek karşılaştırılır', () => {
  const n = structuredClone(base().toNative());
  n.version = 1; delete n.uid;
  for (const e of n.entities) delete e.uid;
  const d = docFromNative(n, 'eski.vcad');
  assert.ok([...d.items.values()].every((it) => typeof it.e.uid === 'string'));
  assert.throws(() => docFromNative({ format: 'x' }), /VoltCAD/);
});

// ---------------------------------------------------------------- DXF gidiş-dönüşü (LibreDWG ile gerçek okuma)
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
function reload(txt, name = 'geri.dxf') {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d = new CadDocument();
  d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects), pass: scanDxfPass(txt) }, name);
  return d;
}

test('DXF gidiş-dönüşü: kaydedip yeniden okunan çizim kendisiyle aynı (UID eşlemesi), düzenleme farkı bulunur', () => {
  const d0 = reload(writeDxf2004(base()));
  const d1 = reload(writeDxf2004(d0), 'ikinci.dxf');
  const r = compareDocs(d1, d0);
  assert.equal(r.items.length, 0, JSON.stringify(r.items.slice(0, 3).map((x) => [x.kind, x.type, x.fields.map((f) => f.key)])));
  assert.equal(r.byMatch.uid, d0.items.size);
  // düzenle → kaydet → oku: yalnız düzenlenen fark
  const I = ids(d1);
  const circ = I.find((id) => d1.items.get(id).e.type === 'CIRCLE');
  d1.modifyIds('yarıçap', [circ], (e) => { e.radius = 9; });
  const d2 = reload(writeDxf2004(d1), 'üçüncü.dxf');
  const r2 = compareDocs(d2, d0);
  assert.equal(r2.items.length, 1);
  assert.equal(r2.items[0].type, 'CIRCLE');
  assert.equal(r2.items[0].kind, KIND.MODIFIED);
});

test('DXF gürültüsü: bellekteki çizim ile kaydedilip okunan DXF aynıdır (varsayılan alanlar, iç içe öznitelik yazısı, sayaçlar)', () => {
  const d = new CadDocument();
  d.addLayer('E-PRIZ', '#ff7f00');
  d.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [circle(0, 0, 2)] });
  d.addEntities('a', [
    line(0, 0), circle(5, 5, 3), text(5, 5, 'Pano A'),
    { type: 'LWPOLYLINE', layer: 'E-PRIZ', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0, bulge: 0.5 }, { x: 10, y: 10 }] },
    { type: 'LWPOLYLINE', layer: '0', flag: 0, constantWidth: 0.5, vertices: [{ x: 0, y: 0 }, { x: 10, y: 3 }] },
    ins('PRIZ', 50, 50, {}, { layer: 'E-PRIZ' }), ins('PRIZ', 80, 50, { NO: '5' }, { layer: 'E-PRIZ' }),
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 1, y: 2, z: 0 }, text: 'Merhaba', textHeight: 2 },
    { type: 'ARC', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 4, startAngle: 0, endAngle: 1.2 },
    { type: 'ELLIPSE', layer: '0', center: { x: 30, y: 30, z: 0 }, majorAxisEndPoint: { x: 5, y: 0, z: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 },
    { type: 'POINT', layer: '0', position: { x: 1, y: 1, z: 0 } },
    { type: 'HATCH', layer: '0', patternName: 'ANSI31', solidFill: 0, associativity: 0, numberOfBoundaryPaths: 1,
      boundaryPaths: [{ boundaryPathTypeFlag: 3, hasBulge: false, isClosed: true, numberOfVertices: 3, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 5, y: 0, bulge: 0 }, { x: 5, y: 5, bulge: 0 }] }],
      hatchStyle: 0, patternType: 1, patternAngle: 0, patternScale: 1, numberOfDefinitionLines: 1,
      definitionLines: [{ angle: Math.PI / 4, base: { x: 0, y: 0 }, offset: { x: -2.245, y: 2.245 }, numberOfDashLengths: 0, dashLengths: [] }], extrusionDirection: { x: 0, y: 0, z: 1 } },
  ]);
  const r = compareDocs(d, reload(writeDxf2004(d)));
  assert.equal(r.byMatch.uid, 12);
  assert.equal(r.items.length, 0, JSON.stringify(r.items.map((x) => [x.type, x.fields.map((f) => f.key)])));
  assert.equal(r.layers.length, 0, 'Defpoints gibi kendiliğinden oluşan katmanlar fark sayılmaz');
  assert.equal(r.blocks.length, 0);
});

test('DXF gidiş-dönüşü: VoltCAD UID\'si yazılmamış dosyalar tutamaçla eşlenir', () => {
  const was = dxfUidOptions.enabled;
  dxfUidOptions.enabled = false;
  try {
    const d0 = reload(writeDxf2004(base()));
    const d1 = reload(writeDxf2004(d0), 'ikinci.dxf');
    const I = ids(d1);
    const ln = I.find((id) => d1.items.get(id).e.type === 'LINE');
    d1.modifyIds('taşı', [ln], (e) => { e.startPoint.y += 3; e.endPoint.y += 3; });
    const d2 = reload(writeDxf2004(d1), 'üçüncü.dxf');
    const r = compareDocs(d2, d0);
    assert.ok(!r.byMatch.uid, 'UID\'ler her okumada yeni');
    assert.ok(r.byMatch.handle >= 6, JSON.stringify(r.byMatch));
    assert.equal(r.items.length, 1, JSON.stringify(r.items.map((x) => [x.kind, x.type, x.by, describeChange(x)])));
    assert.equal(r.items[0].kind, KIND.MOVED);
    assert.deepEqual(r.items[0].delta.map((v) => Math.round(v * 1e6) / 1e6), [0, 3]);
  } finally { dxfUidOptions.enabled = was; }
});

// ---------------------------------------------------------------- inceleme düzeltmeleri

/** Anonim bloklu (ölçü / dinamik blok durumu) iki bağımsız dosya: aynı *D1 / *U1 adı, farklı içerik */
function anonPair(type, nm, extraA, extraB, entsA, entsB) {
  const mk = (ents, extra) => {
    const d = new CadDocument();
    d.blocks.set(nm, { name: nm, basePoint: { x: 0, y: 0, z: 0 }, entities: ents });
    d.addEntities('ilk', [{ type, layer: '0', name: nm, ...extra }]);
    d.undoStack.length = 0;
    return d;
  };
  return [mk(entsA, extraA), mk(entsB, extraB)];
}
const ln2 = (x0, y0, x1, y1) => ({ type: 'LINE', layer: '0', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const bboxOf = (d) => [...d.items.values()].map((it) => (it.bbox || []).map((v) => Math.round(v)));

test('al: anonim blok adı (*D, *U) çakışınca karşı tanım yeni anonim adla kopyalanır', () => {
  // ölçü: A ve B'de *D1 farklı içerik
  const [a, b] = anonPair('DIMENSION', '*D1', { subDefinitionPoint1: { x: 0, y: 5, z: 0 } }, { subDefinitionPoint1: { x: 1000, y: 1005, z: 0 } },
    [ln2(0, 5, 10, 5)], [ln2(1000, 1005, 1010, 1005), ln2(1000, 1050, 1010, 1050)]);
  const r = compareDocs(a, b, { handles: false, proximity: false });
  const del = r.items.find((it) => it.kind === KIND.DELETED);
  assert.ok(del, JSON.stringify(r.items.map((x) => x.kind)));
  const ops = acceptOps([del], a, b);
  const bop = ops.find((o) => o.op === 'block');
  assert.ok(bop && bop.name !== '*D1' && /^\*D\d+$/.test(bop.name), JSON.stringify(ops.map((o) => [o.op, o.name])));
  assert.equal(ops.find((o) => o.op === 'add').entity.name, bop.name);
  const res = applyOps(a, ops);
  assert.ok(res.ok, JSON.stringify(res.errors));
  assert.equal(a.blocks.get('*D1').entities.length, 1, 'A\'nın kendi *D1 tanımı değişmez');
  assert.ok(bboxOf(a).some((bb) => JSON.stringify(bb) === JSON.stringify([1000, 1005, 1010, 1050])), JSON.stringify(bboxOf(a)));

  // dinamik blok durumu: INSERT *U1 (A: daire, B: çizgiler) — "değişti" kabul edilince sonraki karşılaştırma temiz
  const [c] = anonPair('INSERT', '*U1', { insertionPoint: { x: 0, y: 0, z: 0 } }, { insertionPoint: { x: 0, y: 0, z: 0 } },
    [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 3 }], []);
  const d2 = twin(c); // c ile aynı UID, fakat *U1 içeriği farklı
  d2.blocks.set('*U1', { name: '*U1', basePoint: { x: 0, y: 0, z: 0 }, entities: [ln2(0, 0, 10, 0), ln2(0, 0, 0, 10)] });
  const r2 = compareDocs(c, d2);
  assert.equal(r2.items.length, 1);
  assert.equal(r2.items[0].kind, KIND.MODIFIED);
  const res2 = applyOps(c, acceptOps(r2.items, c, d2));
  assert.ok(res2.ok, JSON.stringify(res2.errors));
  const insName = [...c.items.values()][0].e.name;
  assert.notEqual(insName, '*U1');
  assert.equal(c.blocks.get(insName).entities.length, 2);
  assert.equal(compareDocs(c, d2).items.length, 0, 'kabul sonrası fark kalmaz');

  // aynı içerikli anonim blok yeniden kullanılır (kopya tanım üretilmez)
  const [e1, e2] = anonPair('INSERT', '*U1', { insertionPoint: { x: 0, y: 0, z: 0 } }, { insertionPoint: { x: 500, y: 0, z: 0 } }, [ln2(0, 0, 1, 1)], [ln2(0, 0, 1, 1)]);
  const r3 = compareDocs(e1, e2, { handles: false, proximity: false });
  const ops3 = acceptOps(r3.items.filter((it) => it.kind === KIND.DELETED), e1, e2);
  assert.ok(ops3.length && !ops3.some((o) => o.op === 'block'), JSON.stringify(ops3.map((o) => o.op)));
});

test('özellik: renk 0 (BYBLOCK) ve kalınlık 0 (0,00 mm) eksik / BYLAYER ile aynı sayılmaz', () => {
  for (const [k, v] of [['colorIndex', 0], ['lineweight', 0]]) {
    const a = base(), b = twin(a);
    a.modifyIds('özellik', [a.order[0]], (e) => { e[k] = v; });
    const r = compareDocs(a, b);
    assert.equal(r.items.length, 1, k);
    assert.equal(r.items[0].kind, KIND.PROPS, k);
    assert.equal(r.items[0].fields[0].key, k);
  }
  // BYLAYER yazımları (eksik, 256, −1, 29) yine aynıdır
  const a = base(), b = twin(a);
  a.modifyIds('özellik', [a.order[0], a.order[1]], (e) => { e.colorIndex = 256; e.lineweight = e.startPoint.y ? 29 : -1; });
  assert.equal(compareDocs(a, b).items.length, 0);
  assert.equal(eqTol({ colorIndex: 0 }, {}, 1e-6), false);
  assert.equal(eqTol({ lineweight: -1 }, {}, 1e-6), true);
  assert.deepEqual(diffKeys({ colorIndex: 0 }, { colorIndex: 256 }, 1e-6), ['colorIndex']);
});

test('pano cetveli: iç kayıt alanları ("_" ile başlayan) fark sayılmaz, gerçek alanlar sayılır', () => {
  const p = (row = {}, o = {}) => ({ list: [{ name: 'TP-1', ks: 1, circuits: [{ no: '1', P: 1, L: 5, ...row }], ...o }] });
  const ic = p({ _gucEksik: 1, _gucIz: '["TP-1/1",1]', _autoDesc: '2 priz' }, { _x: 1 });
  assert.deepEqual(comparePanels(p(), ic), []); assert.deepEqual(comparePanels(ic, p()), []);
  const [d] = comparePanels(p({ P: 2, _gucEksik: 2 }, { ks: 0.8, _x: 1 }), p());
  assert.deepEqual([d.kind, d.props.map((x) => x.key), d.rows.changed], [KIND.MODIFIED, ['ks'], [{ no: '1', field: 'P', from: 1, to: 2 }]]);
});
