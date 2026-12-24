// Ek açıklama ölçeği inceleme düzeltmeleri — geri al / yinele tutarlılığı, listeden silinen ölçek, EXPLODE, DXF özel ölçek adı,
// pencere görüntüsünde eski k, ızgara sorgusu payı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import {
  cfgOf, cfgRef, setCannoscale, curN, curK, annoViewOf, sanitizeCfg, annoXdataPart, annoXdataSet, finishDxfLoad, ANNO_XKEYS,
} from '../src/annoscale.js';
import { setAnnotative, afterDxfLoad } from '../src/ext/annoscale.js';
import { addScale } from '../src/ext/scalelist.js';
import { scaleListOf, sanitizeList } from '../src/scalelist.js';
import { explodeEntity } from '../src/modify.js';
import { orderedCandidates } from '../src/perf.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { translate } from '../src/geometry.js';
import '../src/ext/dxfcompat.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b)), `${a} ≉ ${b}`);
const P = (x, y) => ({ x, y, z: 0 });
const text = (o = {}) => ({ type: 'TEXT', layer: '0', text: 'PANO', startPoint: P(10, 20), endPoint: P(0, 0), textHeight: 250, rotation: 0, halign: 0, valign: 0, ...o });

function setup(ents = [text()]) {
  const doc = new CadDocument();
  doc.units = 4;
  cfgRef(doc).cur = '1:100';
  const ids = doc.addEntities('ekle', ents);
  return { doc, ids, e: (i) => doc.items.get(ids[i])?.e };
}
/** Tüm ek açıklamalı nesnelerin k'si CANNOSCALE'e eşit mi */
const consistent = (doc) => [...doc.items.values()].every((it) => !it.e._anno || Math.abs(it.e._anno.k - curK(doc)) < 1e-9);

// ---------------------------------------------------------------- 1 / 5. geri al / yinele
test('geri al: silinmiş ek açıklamalı nesne, nesnesiz ölçek değişiminden sonra geri gelince ölçekle uyumlu', () => {
  const { doc, ids, e } = setup();
  setAnnotative(doc, ids, true);
  doc.deleteIds('sil', ids);
  const r = setCannoscale(doc, '1:50');
  assert.equal(r.count, 0);
  doc.undo(); // ölçek değişimi geri alınır
  assert.equal(cfgOf(doc).cur, '1:100');
  doc.undo(); // silme geri alınır
  near(e(0).textHeight, 250); near(e(0)._anno.k, 100);
  assert.ok(consistent(doc));
  doc.redo(); doc.redo();
  assert.equal(cfgOf(doc).cur, '1:50');
  assert.equal(e(0), undefined);
  // pencere görüntüsü: 1:50 penceresinde ölçek uyumlu (yeniden kurulmaz) — tutarlı durumda
  doc.undo(); doc.undo();
  assert.ok(consistent(doc));
});

test('yinele: ölçek değişimi yinele yığınını temizler (eski boyutlu nesne geri gelmez)', () => {
  const { doc, ids } = setup();
  setAnnotative(doc, ids, true);
  doc.undo(); // ek açıklamalı yapma geri alındı
  doc.undo(); // ekleme geri alındı
  setCannoscale(doc, '1:50');
  assert.equal(doc.redoStack.length, 0);
  assert.equal(doc.redo(), null);
  assert.ok(consistent(doc));
});

test('pencere görüntüsü: nesnenin k\'si pencere ölçeğinden farklıysa (CANNOSCALE eşit olsa bile) pencere ölçeğinde kurulur', () => {
  const { doc, ids, e } = setup();
  setAnnotative(doc, ids, true);
  doc.modifyIds('ölçek', ids, (x) => { x._anno.scales.push('1:50'); });
  // uyumsuz durumu el ile kur: CANNOSCALE 1:50 ama nesne k = 100 (eski bir sürümden / dış araçtan)
  cfgRef(doc).cur = '1:50';
  const it = doc.items.get(ids[0]);
  const v = annoViewOf(doc, { vpN: 50 })(it);
  assert.notEqual(v, it);
  const h0 = it.bbox[3] - it.bbox[1], h1 = v.bbox[3] - v.bbox[1];
  assert.ok(h1 < h0 * 0.75, `pencerede yazı küçülmeli: ${h1} / ${h0}`);
  // tutarlı nesne: hızlı yol (aynı öğe)
  cfgRef(doc).cur = '1:100';
  assert.equal(annoViewOf(doc, { vpN: 100 })(it), it);
  near(e(0).textHeight, 250);
});

// ---------------------------------------------------------------- 2. listeden silinen / yeniden adlandırılan ölçek
test('CANNOSCALE ölçek listesinden silinince geçerli N korunur: TAŞI nesneyi yeniden boyutlandırmaz', () => {
  const { doc, ids, e } = setup();
  addScale(doc, { name: 'Detay', paper: 1, drawing: 20 });
  setAnnotative(doc, ids, true);
  setCannoscale(doc, 'Detay');
  near(e(0).textHeight, 50);
  doc._scaleList = sanitizeList(scaleListOf(doc).filter((s) => s.name !== 'Detay'));
  assert.equal(curN(doc), 20);
  assert.equal(cfgOf(doc).cur, '1:20'); // görünen ad N'den
  doc.transformIds('taşı', ids, translate(10, 0));
  near(e(0).textHeight, 50); near(e(0)._anno.k, 20); near(e(0)._anno.paper.h, 2.5);
  // yeniden adlandırma (ad aynı N'li kayda dönerse o ad görünür) ve kayıt değeri değişse de geçerli N değişmez
  addScale(doc, { name: 'Detay', paper: 1, drawing: 25 });
  assert.equal(cfgOf(doc).cur, '1:20');
  assert.equal(curN(doc), 20);
  doc.transformIds('taşı', ids, translate(10, 0));
  near(e(0).textHeight, 50);
  // .vcad: n korunur
  const c = sanitizeCfg(JSON.parse(JSON.stringify(doc.annoscale)));
  assert.equal(c.n, 20); assert.equal(c.nFor, 'Detay');
});

test('eski ayar (n yok) ve çözülemeyen ad: N ek açıklamalı nesnelerin k\'sinden çıkarılır', () => {
  const { doc, ids, e } = setup();
  setAnnotative(doc, ids, true);
  setCannoscale(doc, '1:50');
  doc.annoscale = { cur: 'Kayıp' };
  assert.equal(curN(doc), 50);
  doc.transformIds('taşı', ids, translate(5, 0));
  near(e(0).textHeight, 125);
});

// ---------------------------------------------------------------- 3. EXPLODE
test('EXPLODE: blok içindeki ek açıklamalı yazı görüntülendiği boyutta kalır (INSERT ölçeği korunur)', () => {
  const doc = new CadDocument();
  doc.units = 4;
  cfgRef(doc).cur = '1:100';
  doc.blocks.set('B', { name: 'B', basePoint: P(0, 0), entities: [text({ startPoint: P(0, 0), _anno: { paper: { h: 2.5 }, scales: ['1:100'], k: 100 } })] });
  const [ins] = doc.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'B', insertionPoint: P(0, 0), xScale: 2, yScale: 2, rotation: 0 }]);
  setCannoscale(doc, '1:50');
  const parts = explodeEntity(doc, doc.items.get(ins).e);
  near(parts[0].textHeight, 500);
  doc.deleteIds('Parçala', [ins]);
  const [id] = doc.addEntities('Parçala', parts);
  const t = doc.items.get(id).e;
  near(t.textHeight, 500); near(t._anno.k, 50); near(t._anno.paper.h, 10);
  assert.deepEqual(t._anno.scales, ['1:100']);
  // blok tanımı değişmedi
  near(doc.blocks.get('B').entities[0]._anno.paper.h, 2.5);
});

// ---------------------------------------------------------------- 4. DXF: özel ölçek adı
test('XDATA: geometrinin N\'si ve özel ölçek adlarının değerleri yazılır; yüklemede liste geri kurulur', () => {
  const { doc, ids, e } = setup();
  addScale(doc, { name: 'Detay', paper: 1, drawing: 75 });
  setAnnotative(doc, ids, true);
  setCannoscale(doc, 'Detay');
  near(e(0).textHeight, 187.5);
  const s = annoXdataPart(e(0), 0, doc);
  const o = JSON.parse(s);
  assert.equal(o.n, 75); assert.deepEqual(o.m, { Detay: 75 }); assert.equal(o.c, 'Detay');
  const d2 = new CadDocument(); d2.units = 4;
  const t = text({ textHeight: 187.5 }); annoXdataSet(t, s);
  const [i2] = d2.addEntities('dxf', [t]);
  Object.assign(d2.items.get(i2).e, { textHeight: 187.5, _anno: t._anno }); // yükleme commit'ten geçmez: geometri yazıldığı gibi
  const r = finishDxfLoad(d2);
  assert.equal(r.cur, 'Detay'); assert.equal(curN(d2), 75);
  const L = [...d2.items.values()][0].e;
  near(L._anno.k, 75); near(L._anno.paper.h, 2.5); near(L.textHeight, 187.5);
  assert.ok(scaleListOf(d2).some((x) => x.name === 'Detay'));
  // eski XDATA (n / m yok, ad çözülemez): N model / kâğıt oranından
  const d3 = new CadDocument(); d3.units = 4;
  const t3 = text({ textHeight: 187.5 }); annoXdataSet(t3, JSON.stringify({ p: { h: 2.5 }, s: ['Detay'], c: 'Detay' }));
  const [i3] = d3.addEntities('dxf', [t3]);
  Object.assign(d3.items.get(i3).e, { textHeight: 187.5, _anno: t3._anno });
  finishDxfLoad(d3);
  const L3 = [...d3.items.values()][0].e;
  near(L3.textHeight, 250); near(L3._anno.paper.h, 2.5); near(L3._anno.k, curK(d3)); // geçerli ölçeğe (1:100) yeniden kuruldu, kâğıt korunur
  assert.equal(ANNO_XKEYS.length, 12);
});

test('DXF gidiş-dönüş (libredwg): özel ölçekli ek açıklamalı yazı, sonraki düzenleme ve ölçek değişiminde doğru boyut', async () => {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const { doc, ids, e } = setup();
  addScale(doc, { name: 'Detay', paper: 1, drawing: 75 });
  setAnnotative(doc, ids, true);
  setCannoscale(doc, 'Detay');
  const txt = writeDxf2004(doc);
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt);
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d2 = new CadDocument();
  d2.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  afterDxfLoad(d2);
  const id = [...d2.items.keys()].find((k) => d2.items.get(k).e.type === 'TEXT');
  const g = () => d2.items.get(id).e;
  assert.ok(g()._anno, 'XDATA geri okunmalı');
  assert.equal(cfgOf(d2).cur, 'Detay');
  near(g().textHeight, 187.5, 1e-6); near(g()._anno.k, 75 / (d2.units === 6 ? 1000 : 1), 1e-6); near(g()._anno.paper.h, 2.5, 1e-6);
  d2.modifyIds('move', [id], (x) => { x.startPoint = P(100, 100); });
  near(g()._anno.paper.h, 2.5, 1e-6);
  setCannoscale(d2, '1:50');
  near(g()._anno.paper.h, 2.5, 1e-6);
  near(g().textHeight / curK(d2), 2.5, 1e-6);
  assert.ok(e(0));
});

// ---------------------------------------------------------------- 6. ızgara sorgusu payı
test('pafta penceresi: büyüyen ek açıklamalı nesne için ızgara sorgusu payı (pad) — aday listesinde kalır', () => {
  const lines = [];
  for (let i = 0; i < 5000; i++) lines.push({ type: 'LINE', layer: '0', startPoint: P((i % 100) * 300, Math.floor(i / 100) * 500), endPoint: P((i % 100) * 300 + 100, Math.floor(i / 100) * 500) });
  const { doc, ids } = setup([...lines, text({ text: 'PANO-1', startPoint: P(20000, 20000) })]);
  const tid = ids[ids.length - 1];
  setAnnotative(doc, [tid], true);
  doc.modifyIds('ölçek', [tid], (x) => { x._anno.scales.push('1:500'); });
  doc.reindex?.();
  const view = annoViewOf(doc, { vpN: 500 });
  const it = doc.items.get(tid);
  const v = view(it);
  const win = [it.bbox[2] + 2000, 20000, v.bbox[2] - 100, 21000];
  assert.ok(v.bbox[2] > win[0] && it.bbox[2] < win[0], 'kayıtlı sınır pencere dışında, büyütülmüş görüntü içeride');
  const pad = view.pad();
  assert.ok(pad > 0);
  const cand = orderedCandidates(doc, win[0] - pad, win[1] - pad, win[2] + pad, win[3] + pad);
  assert.ok([...cand].includes(tid));
  // model alanı / küçülen pencere: pay yok
  assert.equal(annoViewOf(doc, { vpN: 50 }).pad(), 0);
});
