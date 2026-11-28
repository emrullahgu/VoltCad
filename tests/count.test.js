// COUNT / SAY ve canlı sayım tablosu (src/count.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument, transformEntity } from '../src/document.js';
import { ensureSymbolBlock, ensureDynamicSymbol, SYMBOLS } from '../src/symbols.js';
import { explodeEntity } from '../src/modify.js';
import { mul, translate, rotate, scale } from '../src/geometry.js';
import {
  insertCount, countBlocks, countName, collectInstances, pointInPolygon, findDuplicates, entityFeatures, findExploded,
  countTableEntities, createCountTable, refreshCountTables, restoreCountTables, encodeTableOptions, decodeTableOptions,
  tableOptions, tableXdataItems, tableOptionsFromXdata, countCsv, blockLabel, attrValue, blockSignatures,
} from '../src/count.js';

const ins = (name, x, y, o = {}) => ({ type: 'INSERT', layer: o.layer || 'E-PRIZ', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: o.s ?? 1, yScale: o.ys ?? o.s ?? 1, zScale: 1, rotation: o.rot || 0, ...o.extra });
const att = (tag, text) => ({ type: 'ATTRIB', layer: '0', tag, text, startPoint: { x: 0, y: 0 }, textHeight: 1 });
const row = (r, label) => r.rows.find((x) => x.label === label);

function baseDoc() {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_PRIZ_TOPRAKLI');
  ensureSymbolBlock(doc, 'VC_SPOT');
  return doc;
}

test('insertCount: MINSERT sütun × satır, normal ekleme 1', () => {
  assert.equal(insertCount({ columnCount: 3, rowCount: 2 }), 6);
  assert.equal(insertCount({}), 1);
  assert.equal(insertCount({ columnCount: 0, rowCount: 0 }), 1);
  assert.equal(insertCount(null), 1);
});

test('COUNT: üst düzey + MINSERT, etiketler ve toplam', () => {
  const doc = baseDoc();
  doc.addEntities('x', [ins('VC_PRIZ_TOPRAKLI', 0, 0), ins('VC_PRIZ_TOPRAKLI', 10, 0), ins('VC_SPOT', 0, 50),
    ins('VC_SPOT', 100, 100, { extra: { columnCount: 3, rowCount: 2, columnSpacing: 10, rowSpacing: 20 } })]);
  const r = countBlocks(doc);
  assert.equal(row(r, 'Topraklı priz').count, 2);
  assert.equal(row(r, 'Spot / tavan armatürü').count, 7);
  assert.equal(r.total, 9);
  assert.equal(r.top, 9);
  assert.equal(r.nested, 0);
  assert.equal(countName(doc, 'VC_SPOT'), 7);
  // MINSERT hücre konumları (tess ile aynı): 3 sütun × 2 satır
  const { instances } = collectInstances(doc, { names: ['VC_SPOT'] });
  const pts = instances.filter((x) => x.pt[1] >= 100).map((x) => x.pt.join(',')).sort();
  assert.deepEqual(pts, ['100,100', '100,120', '110,100', '110,120', '120,100', '120,120']);
});

test('COUNT: iç içe bloklar (dünya konumu, katman mirası) ve nested=false', () => {
  const doc = baseDoc();
  doc.blocks.set('ODA', { name: 'ODA', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 100, y: 0 } },
    ins('VC_SPOT', 10, 10, { layer: '0' }), ins('VC_SPOT', 90, 10, { layer: 'E-AYD' }),
  ] });
  doc.addEntities('x', [ins('ODA', 1000, 0, { layer: 'MIMARI' }), ins('ODA', 0, 0, { layer: 'MIMARI', rot: Math.PI / 2, extra: { columnCount: 2, columnSpacing: 200 } })]);
  const r = countBlocks(doc);
  const spot = row(r, 'Spot / tavan armatürü');
  assert.equal(row(r, 'ODA').count, 3);
  assert.equal(spot.count, 6);
  assert.equal(spot.nested, 6);
  assert.equal(spot.top, 0);
  assert.equal(r.total, 9);
  const { instances } = collectInstances(doc, { names: ['VC_SPOT'] });
  const p = instances.map((x) => x.pt.map((v) => Math.round(v * 1e6) / 1e6).join(',')).sort();
  // döndürülmüş MINSERT: sütun aralığı yerel x yönünde (dünya +y)
  assert.ok(p.includes('1010,10') && p.includes('1090,10'));
  assert.ok(p.includes('-10,10') && p.includes('-10,90') && p.includes('-10,210') && p.includes('-10,290'));
  // 0 katmanındaki iç blok üst eklemenin katmanını alır, kendi katmanı olan korunur
  assert.deepEqual([...spot.layers].sort(), ['E-AYD', 'MIMARI']);
  const flat = countBlocks(doc, { nested: false });
  assert.equal(row(flat, 'Spot / tavan armatürü'), undefined);
  assert.equal(flat.total, 3);
});

test('COUNT: kendi kendine başvuran blok sonsuz döngüye girmez', () => {
  const doc = new CadDocument();
  doc.blocks.set('A', { name: 'A', basePoint: { x: 0, y: 0 }, entities: [ins('B', 1, 0)] });
  doc.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [ins('A', 1, 0)] });
  doc.addEntities('x', [ins('A', 0, 0)]);
  const r = countBlocks(doc);
  assert.equal(row(r, 'A').count, 1);
  assert.equal(row(r, 'B').count, 1);
});

test('COUNT: dinamik blok görünürlük durumları ayrı satır / birleşik', () => {
  const doc = new CadDocument();
  ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  doc.addEntities('x', [ins('VC_DIN_PRIZ', 0, 0, { extra: { _state: 'Çift' } }), ins('VC_DIN_PRIZ', 5, 0, { extra: { _state: 'Çift' } }), ins('VC_DIN_PRIZ', 9, 0)]);
  const r = countBlocks(doc);
  assert.equal(row(r, 'Priz — Çift').count, 2);
  assert.equal(row(r, 'Priz — Topraklı').count, 1); // durum yok: ilk durum
  const m = countBlocks(doc, { states: false });
  assert.equal(m.rows.length, 1);
  assert.equal(row(m, 'Priz').count, 3);
});

test('COUNT: özniteliğe göre gruplama (PANO/DEVRE), eksik değer boş', () => {
  const doc = baseDoc();
  doc.addEntities('x', [
    ins('VC_PRIZ_TOPRAKLI', 0, 0, { extra: { attribs: [att('PANO', 'TP-1'), att('DEVRE', '3')] } }),
    ins('VC_PRIZ_TOPRAKLI', 5, 0, { extra: { attribs: [att('pano', 'TP-1'), att('DEVRE', { text: '3' })] } }),
    ins('VC_PRIZ_TOPRAKLI', 9, 0, { extra: { attribs: [att('PANO', 'TP-2'), att('DEVRE', '1')] } }),
    ins('VC_PRIZ_TOPRAKLI', 12, 0),
  ]);
  assert.equal(attrValue(doc.items.get(doc.order[1]).e, 'Pano'), 'TP-1');
  const r = countBlocks(doc, { attrs: 'PANO, DEVRE' });
  assert.deepEqual(r.options.attrs, ['PANO', 'DEVRE']);
  assert.deepEqual(r.rows.map((x) => [x.attrs.PANO, x.attrs.DEVRE, x.count]), [['', '', 1], ['TP-1', '3', 2], ['TP-2', '1', 1]]);
  const csv = countCsv(r);
  assert.ok(csv.startsWith('﻿"Blok";"Açıklama";"Durum";"PANO";"DEVRE";"Adet"'));
  assert.ok(csv.includes('"VC_PRIZ_TOPRAKLI";"Topraklı priz";"";"TP-1";"3";"2"'));
});

test('COUNT: kapsam — seçim, pencere, kapalı sınır (MINSERT hücre hücre)', () => {
  const doc = baseDoc();
  const ids = doc.addEntities('x', [ins('VC_SPOT', 0, 0, { extra: { columnCount: 4, rowCount: 1, columnSpacing: 10 } }), ins('VC_SPOT', 100, 100), ins('VC_PRIZ_TOPRAKLI', 5, 5)]);
  assert.equal(countBlocks(doc, { scope: 'ids', ids: [ids[1], ids[2]] }).total, 2);
  const w = countBlocks(doc, { scope: 'window', window: [15, -1, -1, 6] }); // köşeler ters verilebilir
  assert.equal(row(w, 'Spot / tavan armatürü').count, 2); // x = 0 ve 10 hücreleri
  assert.equal(row(w, 'Topraklı priz').count, 1);
  const tri = [[-5, -5], [40, -5], [-5, 40]];
  const p = countBlocks(doc, { scope: 'polygon', polygon: tri.flat() });
  assert.equal(row(p, 'Spot / tavan armatürü').count, 4);
  assert.equal(p.total, 5);
  assert.ok(pointInPolygon(0, 0, [[0, 0], [1, 0], [0, 1]], 1e-9)); // köşe üstü içeride
  assert.ok(!pointInPolygon(2, 2, [[0, 0], [1, 0], [0, 1]]));
  // geçersiz kapsam tüm çizime döner
  assert.equal(countBlocks(doc, { scope: 'polygon', polygon: [[0, 0]] }).total, 6);
});

test('COUNT: sayım tablosu ve anonim bloklar sayılmaz', () => {
  const doc = baseDoc();
  doc.blocks.set('*U5', { name: '*U5', basePoint: { x: 0, y: 0 }, entities: [ins('VC_SPOT', 0, 0)] });
  doc.addEntities('x', [ins('*U5', 0, 0), ins('VC_SPOT', 3, 3)]);
  const { insert } = createCountTable(doc, {}, [500, 500]);
  doc.addEntities('t', [insert]);
  const r = countBlocks(doc);
  assert.deepEqual(r.rows.map((x) => [x.name, x.count]), [['VC_SPOT', 2]]); // *U5 içindeki iç blok sayılır
});

test('COUNT: üst üste binen kopyalar (aynı konum/açı/ölçek); sırt sırta farklı açı kopya değil', () => {
  const doc = baseDoc();
  const [a, b, c] = doc.addEntities('x', [ins('VC_PRIZ_TOPRAKLI', 10, 10), ins('VC_PRIZ_TOPRAKLI', 10, 10), ins('VC_PRIZ_TOPRAKLI', 10, 10, { rot: Math.PI }),
    ins('VC_PRIZ_TOPRAKLI', 50, 10), ins('VC_SPOT', 50, 10)]);
  const r = countBlocks(doc);
  assert.equal(r.issues.duplicates.length, 1);
  const d = r.issues.duplicates[0];
  assert.deepEqual(d.ids.sort(), [a, b].sort());
  assert.equal(d.extra, 1);
  assert.equal(row(r, 'Topraklı priz').dup, 1);
  assert.ok(!d.ids.includes(c));
  // MINSERT sıfır aralık: hücreler üst üste
  const doc2 = baseDoc();
  doc2.addEntities('x', [ins('VC_SPOT', 0, 0, { extra: { columnCount: 3, columnSpacing: 0 } })]);
  const r2 = countBlocks(doc2);
  assert.equal(r2.issues.duplicates[0].extra, 2);
  // 1e-7 göreli tolerans: çok yakın ama aynı olmayan konum kopya değil
  assert.equal(findDuplicates([{ name: 'A', state: '', pt: [0, 0], rot: 0, sc: 1, mir: false, w: 1, id: 1 }, { name: 'A', state: '', pt: [0.01, 0], rot: 0, sc: 1, mir: false, w: 1, id: 2 }], 1e-6).length, 0);
});

test('COUNT: tanımsız blok başvurusu işaretlenir', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('x', [ins('YOK', 0, 0, { extra: { columnCount: 2 } })]);
  const r = countBlocks(doc);
  assert.deepEqual(r.issues.missing, [{ name: 'YOK', label: 'YOK', ids: [id], count: 2 }]);
  assert.equal(row(r, 'YOK').count, 2);
});

test('entityFeatures: polyline yaylı kenarı yay öğesi, daire, SOLID kenarları', () => {
  const f = entityFeatures({ type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 2, y: 0, bulge: 0 }, { x: 2, y: 5 }] });
  assert.equal(f.length, 2);
  assert.equal(f[0].k, 'a');
  assert.ok(Math.abs(f[0].r - 1) < 1e-12 && Math.abs(f[0].c[0] - 1) < 1e-12 && Math.abs(f[0].c[1]) < 1e-12);
  assert.equal(f[1].k, 's');
  assert.equal(entityFeatures({ type: 'SOLID', corner1: { x: 0, y: 0 }, corner2: { x: 1, y: 0 }, corner3: { x: 0, y: 1 }, corner4: { x: 0, y: 1 } }).length, 3);
  assert.equal(entityFeatures({ type: 'TEXT', text: 'x' }).length, 0);
});

test('COUNT: patlatılmış semboller (öteleme, dönme, ayna; bilinen ölçek) bulunur, yanlış pozitif yok', () => {
  const doc = baseDoc();
  const S = 100;
  doc.addEntities('x', [ins('VC_PRIZ_TOPRAKLI', 0, 0, { s: S })]);
  // patlatılmış kopyalar: döndürülmüş ve aynalı (explodeEntity = X komutu)
  const ex1 = explodeEntity(doc, ins('VC_PRIZ_TOPRAKLI', 5000, 300, { s: S, rot: 0.5236 }));
  const ex2 = explodeEntity(doc, ins('VC_PRIZ_TOPRAKLI', -2000, 700, { s: S, ys: -S, rot: 1.1 }));
  // ayrıca bir kez daha parçalanmış polyline/çizgi kalıntıları ve ilgisiz çizgiler
  const noise = [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 1000 }, endPoint: { x: 80, y: 1000 } }, { type: 'LINE', layer: '0', startPoint: { x: 300, y: 1000 }, endPoint: { x: 300, y: 1080 } }];
  doc.addEntities('ex', [...ex1, ...ex2, ...noise]);
  const r = countBlocks(doc);
  const fx = r.issues.exploded;
  assert.equal(fx.length, 2);
  const got = fx.map((g) => [Math.round(g.pt[0]), Math.round(g.pt[1]), g.mir]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(got, [[-2000, 700, true], [5000, 300, false]]);
  assert.equal(row(r, 'Topraklı priz').exploded, 2);
  assert.ok(fx.every((g) => g.ids.length === 4));
  // pencere kapsamı patlatılmışları da süzer
  assert.equal(countBlocks(doc, { scope: 'window', window: [4000, 0, 6000, 1000] }).issues.exploded.length, 1);
  // ölçek bilinmiyorsa (çizimde o ölçekte ekleme yoksa) aranmaz
  const ex3 = explodeEntity(doc, ins('VC_PRIZ_TOPRAKLI', 9000, 0, { s: 37 }));
  doc.addEntities('ex3', ex3);
  assert.equal(countBlocks(doc).issues.exploded.length, 2);
  assert.equal(findExploded(doc, ['VC_PRIZ_TOPRAKLI'], { scales: new Map([['VC_PRIZ_TOPRAKLI', new Set([37])]]), tol: 1e-6 }).found.length, 1);
  // exploded=false: arama yapılmaz
  assert.equal(countBlocks(doc, { exploded: false }).issues.exploded.length, 0);
});

test('COUNT: patlatılmış dinamik blok durumu ve yaylı polyline içeren blok', () => {
  const doc = new CadDocument();
  ensureDynamicSymbol(doc, 'VC_DIN_ANAHTAR');
  doc.blocks.set('YAYLI', { name: 'YAYLI', basePoint: { x: 0, y: 0 }, entities: [
    { type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 4, y: 0, bulge: 0.4 }, { x: 4, y: 2, bulge: 0 }, { x: 0, y: 2, bulge: 0 }] },
    { type: 'CIRCLE', layer: '0', center: { x: 2, y: 1 }, radius: 0.5 },
  ] });
  doc.addEntities('x', [ins('VC_DIN_ANAHTAR', 0, 0, { s: 10, extra: { _state: 'Vavien' } }), ins('YAYLI', 0, 100, { s: 2 })]);
  const ex = [...explodeEntity(doc, ins('VC_DIN_ANAHTAR', 500, 500, { s: 10, rot: 2, extra: { _state: 'Vavien' } })), ...explodeEntity(doc, ins('YAYLI', 800, 100, { s: 2, ys: -2, rot: 0.3 }))];
  doc.addEntities('ex', ex);
  const r = countBlocks(doc);
  const fx = r.issues.exploded.map((g) => [g.name, g.state, Math.round(g.pt[0]), Math.round(g.pt[1])]).sort();
  assert.deepEqual(fx, [['VC_DIN_ANAHTAR', 'Vavien', 500, 500], ['YAYLI', '', 800, 100]]);
});

test('COUNT: alt küme geometrili bloklar — patlatılmış "Çift priz" "Topraklı priz" sayılmaz (yazı öğesi ayırır)', () => {
  const doc = baseDoc();
  ensureSymbolBlock(doc, 'VC_PRIZ_CIFT');
  doc.addEntities('x', [ins('VC_PRIZ_TOPRAKLI', 0, 0, { s: 50 }), ins('VC_PRIZ_CIFT', 0, 100, { s: 50 })]);
  doc.addEntities('ex', [...explodeEntity(doc, ins('VC_PRIZ_CIFT', 700, 700, { s: 50, rot: 1 })), ...explodeEntity(doc, ins('VC_PRIZ_TOPRAKLI', 900, 700, { s: 50, rot: 1 }))]);
  const fx = countBlocks(doc).issues.exploded.map((g) => [g.name, Math.round(g.pt[0])]).sort();
  assert.deepEqual(fx, [['VC_PRIZ_CIFT', 700], ['VC_PRIZ_TOPRAKLI', 900]]);
  // seçim kapsamı: yalnız seçili nesnelerin geometrisi aranır
  const ids = doc.order.slice(2, 2 + 5);
  assert.deepEqual(countBlocks(doc, { scope: 'ids', ids }).issues.exploded.map((g) => g.name), ['VC_PRIZ_CIFT']);
});

test('Sayım tablosu: oluşturma, canlı güncelleme, imza ile gereksiz yeniden kurma yok', () => {
  const doc = baseDoc();
  doc.addEntities('x', [ins('VC_SPOT', 0, 0), ins('VC_SPOT', 10, 0), ins('VC_PRIZ_TOPRAKLI', 0, 10)]);
  const { name, insert } = createCountTable(doc, { attrs: [] }, [1000, 1000], { h: 5 });
  assert.equal(name, 'VC_SAYIM_TABLO_1');
  const [tid] = doc.addEntities('Sayım tablosu', [insert]);
  const texts = () => doc.blocks.get(name).entities.filter((e) => e.type === 'TEXT').map((e) => e.text);
  assert.deepEqual(texts().slice(0, 1), ['BLOK SAYIM TABLOSU']);
  assert.ok(texts().includes('Spot / tavan armatürü'));
  assert.ok(texts().includes('3')); // TOPLAM
  assert.deepEqual(refreshCountTables(doc), []); // değişiklik yok
  const bb0 = doc.items.get(tid).bbox;
  assert.ok(bb0 && bb0[0] >= 999 && bb0[3] > 1000);
  // yeni ekleme → tablo güncellenir, INSERT yeniden kurulur
  const [nid] = doc.addEntities('y', [ins('VC_SPOT', 20, 0)]);
  assert.deepEqual(refreshCountTables(doc), [name]);
  assert.ok(texts().includes('4'));
  // geri al → eski sayım
  doc.undo();
  assert.ok(!doc.items.has(nid));
  assert.deepEqual(refreshCountTables(doc), [name]);
  assert.ok(!texts().includes('4'));
  // tablo silinirse (başvuru yok) güncellenmez
  doc.deleteIds('sil', [tid]);
  doc.addEntities('z', [ins('VC_SPOT', 30, 0)]);
  assert.deepEqual(refreshCountTables(doc), []);
  // başlık yazısı XDATA ayarlarını taşır
  const title = doc.blocks.get(name).entities[0];
  assert.equal(title._vcx[0][1], '_countTable');
});

test('Sayım tablosu: pencere kapsamı ve öznitelik sütunları; paftadaki tablo da yeniden kurulur', () => {
  const doc = baseDoc();
  doc.addEntities('x', [ins('VC_SPOT', 0, 0, { extra: { attribs: [att('PANO', 'A')] } }), ins('VC_SPOT', 500, 0)]);
  const { name, insert } = createCountTable(doc, { scope: 'window', window: [-10, -10, 10, 10], attrs: 'PANO' }, [0, 0]);
  const pd = doc.paperDoc({ name: 'Pafta1', entities: [insert], viewports: [] });
  doc.layouts = [{ name: 'Pafta1', entities: [insert], viewports: [], _doc: pd }];
  const blk = doc.blocks.get(name);
  assert.deepEqual(blk._countTable.window, [-10, -10, 10, 10]);
  const t = blk.entities.filter((e) => e.type === 'TEXT').map((e) => e.text);
  assert.ok(t.includes('PANO') && t.includes('A') && t.includes('Kapsam: pencere · iç içe bloklar dahil'));
  const it = [...pd.items.values()][0];
  const before = it.prims.length;
  doc.addEntities('y', [ins('VC_PRIZ_TOPRAKLI', 1, 1)]);
  assert.deepEqual(refreshCountTables(doc), [name]);
  assert.ok(it.prims.length > before);
});

test('countTableEntities: sütunlar, sağa dayalı adet, toplam satırı', () => {
  const doc = baseDoc();
  doc.addEntities('x', [ins('VC_SPOT', 0, 0)]);
  const { entities, width, height } = countTableEntities(countBlocks(doc, { byLayer: true }), { h: 2 });
  assert.ok(width > 0 && height === 2 * 2 * 3); // başlık + 1 satır + toplam
  const adet = entities.find((e) => e.type === 'TEXT' && e.text === 'Adet');
  assert.equal(adet.halign, 2);
  assert.ok(entities.some((e) => e.text === 'Katman') && entities.some((e) => e.text === 'TOPLAM'));
  assert.ok(entities.every((e) => e.layer === '0' && e.colorIndex === 0));
});

test('Tablo ayarları: kodlama/çözme, parçalar ≤ 255 bayt, XDATA haritası', () => {
  const poly = Array.from({ length: 40 }, (_, i) => [Math.cos(i) * 12345.678901, Math.sin(i) * 98765.4321]);
  const t = tableOptions({ scope: 'polygon', polygon: poly, attrs: ['PANO', 'DEVRE NO', 'ŞALT'], nested: false, states: false, byLayer: true }, { h: 3.5, title: 'SAYIM; ÖZET=1' });
  const chunks = encodeTableOptions(t);
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.length <= 240 && /^[\x20-\x7e]*$/.test(c)));
  const d = decodeTableOptions(chunks);
  assert.deepEqual(d, { ...t, polygon: t.polygon.map((p) => p.map((v) => +v.toPrecision(12))) });
  const items = tableXdataItems(t);
  const map = new Map();
  for (let i = 0; i < items.length; i += 2) map.set(items[i][1], items[i + 1][1]);
  assert.deepEqual(tableOptionsFromXdata(map), d);
  assert.equal(tableOptionsFromXdata(new Map()), null);
  assert.equal(decodeTableOptions(['v=9;sc=all']), null);
  // seçim kapsamı kalıcı değildir → tüm çizim
  assert.equal(tableOptions({ scope: 'ids', ids: [1] }).scope, 'all');
  // bozuk pencere → tüm çizim
  assert.equal(decodeTableOptions(['v=1;sc=window;w=1,2']).scope, 'all');
});

test('restoreCountTables: blok içi başlık XDATA\'sından ayarlar geri kurulur', () => {
  const doc = baseDoc();
  doc.addEntities('x', [ins('VC_SPOT', 0, 0)]);
  const t = tableOptions({ attrs: 'PANO' }, { h: 4 });
  const items = tableXdataItems(t);
  const map = new Map(); for (let i = 0; i < items.length; i += 2) map.set(items[i][1], items[i + 1][1]);
  doc.blocks.set('VC_SAYIM_TABLO_3', { name: 'VC_SAYIM_TABLO_3', basePoint: { x: 0, y: 0 }, entities: [{ type: 'TEXT', text: 'BLOK SAYIM TABLOSU', _xd: map }] });
  doc.addEntities('t', [ins('VC_SAYIM_TABLO_3', 0, 0)]);
  assert.equal(restoreCountTables(doc, (e) => e._xd || null), 1);
  assert.deepEqual(doc.blocks.get('VC_SAYIM_TABLO_3')._countTable, t);
  assert.deepEqual(refreshCountTables(doc), ['VC_SAYIM_TABLO_3']);
  assert.equal(countBlocks(doc).total, 1); // tablo sayılmaz
});

test('blockLabel ve transformEntity ile taşınan tablo konumu korunur', () => {
  assert.equal(blockLabel('VC_DIN_PRIZ'), 'Priz');
  assert.equal(blockLabel('BENIM'), 'BENIM');
  const e = ins('X', 1, 1);
  transformEntity(e, mul(translate(5, 0), mul(rotate(0), scale(1, 1))));
  assert.equal(e.insertionPoint.x, 6);
});

test('Patlatılmış sembol: doğru parçası olmayan yerleşik semboller aranamaz (belgedeki liste)', () => {
  // docs/features/count.md "Sınırlamalar" bölümündeki liste ile aynı olmalı
  const ARANAMAZ = ['VC_BUAT', 'VC_BUTON', 'VC_DUMAN', 'VC_ISI', 'VC_MOTOR', 'VC_TV'];
  const doc = new CadDocument();
  let x = 0;
  for (const s of SYMBOLS) {
    ensureSymbolBlock(doc, s.name);
    doc.addEntities('a', [ins(s.name, x, 0)]);
    doc.addEntities('b', explodeEntity(doc, ins(s.name, x, 5000, { rot: 0.3 })));
    x += 1000;
  }
  const imzasiz = SYMBOLS.map((s) => s.name).filter((n) => blockSignatures(doc.blocks.get(n)).length === 0).sort();
  assert.deepEqual(imzasiz, ARANAMAZ);
  const bulunan = new Set(countBlocks(doc).issues.exploded.map((g) => g.name));
  const bulunamayan = SYMBOLS.map((s) => s.name).filter((n) => !bulunan.has(n)).sort();
  assert.deepEqual(bulunamayan, ARANAMAZ);
  assert.equal(bulunan.size, SYMBOLS.length - ARANAMAZ.length);
});
