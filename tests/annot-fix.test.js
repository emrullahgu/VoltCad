// İlişkisel ölçü + MLEADER inceleme düzeltmeleri — PURGE içerik bloğu, XDATA ASCII/parçalama, STRETCH, kopuk işaret önbelleği
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { setSysvar, getSysvar } from '../src/ext-api.js';
import { purgeInfo } from '../src/modify.js';
import { purgeScan } from '../src/hygiene.js';
import { applyOps } from '../src/ops.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import { afterLoad, marksOf } from '../src/ext/annot.js';
import { dassocXdataPart, DASSOC_XKEYS } from '../src/dimassoc.js';
import {
  buildMLeader, ensureBalloonBlock, styleTable, normalizeStyle, mlXdataPart, mlXdataSet, ML_XKEYS, stretchMLeader, layoutMLeader,
  BALLOON_BLOCK,
} from '../src/mleader.js';

const P = (x, y) => ({ x, y, z: 0 });
const props = { layer: '0', colorIndex: 256 };
const get = (doc, id) => doc.items.get(id).e;
const enc = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
const balloon = (doc, attrs = { DEVRE: 'L1', KESIT: '3x2,5' }) => buildMLeader({ leaders: [[[0, 0]]], landing: [50, 40], attrs, style: { ...styleTable(doc).DEVREBALON, h: 5 }, styleName: 'DEVREBALON', props, blocks: doc.blocks });

async function roundTrip(txt) {
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt);
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d2 = new CadDocument();
  d2.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  afterLoad(d2);
  return d2;
}

// ---------------------------------------------------------------- 1. PURGE
test('PURGE: yerel MLEADER içerik bloğu (VC_DEVREBALON ve kullanıcı bloğu) kullanılmış sayılır', () => {
  const doc = new CadDocument();
  ensureBalloonBlock(doc);
  doc.blocks.set('KULLANICI_BALON', { name: 'KULLANICI_BALON', basePoint: P(0, 0), entities: [{ type: 'CIRCLE', layer: 'BALONK', center: P(0, 0), radius: 1 }, { type: 'ATTDEF', layer: '0', tag: 'NO', text: '', startPoint: P(0, 0), endPoint: P(0, 0), textHeight: 0.5 }] });
  doc.blocks.set('BOS', { name: 'BOS', basePoint: P(0, 0), entities: [] });
  doc.addLayer('BALONK', '#ffffff');
  const user = normalizeStyle({ kind: 'block', block: 'KULLANICI_BALON', h: 5 }, 'KB');
  doc.addEntities('b', [balloon(doc), buildMLeader({ leaders: [[[0, 0]]], landing: [-50, 40], attrs: { NO: '7' }, style: user, styleName: 'KB', props, blocks: doc.blocks })]);
  assert.deepEqual(purgeInfo(doc).blocks, ['BOS']);
  assert.ok(!purgeInfo(doc).layers.includes('BALONK'), 'içerik bloğundaki katman da kullanımda');
  const s = purgeScan(doc);
  assert.deepEqual(s.blocks, ['BOS']);
  assert.ok(!s.layers.includes('BALONK'));
  // ops: kullanımdaki içerik bloğu silinemez
  const r = applyOps(doc, [{ op: 'block', name: BALLOON_BLOCK, delete: true }], { dryRun: true });
  assert.equal(r.ok, false);
  assert.match(r.errors[0].message, /kullanımda/);
});

// ---------------------------------------------------------------- 2. XDATA
test('XDATA: ölçü ilişkisi parçaları ASCII; Türkçe uzun sonekle de 255 sınırını aşmaz', () => {
  const doc = new CadDocument();
  doc.addEntities('ç', [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(100, 0) }]);
  const [D] = doc.addEntities('ö', [{ type: 'DIMENSION', _native: true, layer: '0', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 0), definitionPoint: P(50, -10), text: '', _dimTxt: 2.5, _prec: 2, _dsep: ',', _suffix: ' mm² ğüşİ çok uzun sonek yazısı burada xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' }]);
  const parts = DASSOC_XKEYS.map((_, k) => dassocXdataPart(get(doc, D), k)).filter(Boolean);
  assert.ok(parts.length >= 1);
  for (const p of parts) { assert.match(p, /^[\x20-\x7e]*$/); assert.ok(enc(p).length <= 255); }
});

test('XDATA: Türkçe uzun sonekli DIMLINEAR LibreDWG gidiş-dönüşünde ilişkisini ve yerel ölçülüğünü korur', async () => {
  const doc = new CadDocument();
  doc.addEntities('ç', [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(100, 0) }]);
  doc.addEntities('ö', [{ type: 'DIMENSION', _native: true, layer: '0', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 0), definitionPoint: P(50, -10), text: '', _dimTxt: 2.5, _prec: 2, _dsep: ',', styleName: 'VOLTCAD', _suffix: ' mm² ğüşİ çok uzun sonek yazısı burada xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx' }]);
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes('_dassoc0'));
  const d2 = await roundTrip(txt);
  const dd = [...d2.items.values()].find((i) => i.e.type === 'DIMENSION').e;
  assert.ok(dd._dassoc, 'ilişki geri okundu');
  assert.equal(dd._native, true);
  assert.equal(dd._suffix, ' mm² ğüşİ çok uzun sonek yazısı burada xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx');
});

test('XDATA: uzun Türkçe balon kaydı parçalanır (ASCII, ≤ 255) ve geri birleşir', () => {
  const doc = new CadDocument();
  ensureBalloonBlock(doc);
  const e = balloon(doc, { DEVRE: 'ŞÖMİNE ÜSTÜ AYDINLATMA ĞÇİŞÜÖ', KESIT: '3x2,5 mm² ÇİFT ŞÖNT ĞÜŞ' });
  const parts = ML_XKEYS.map((_, k) => mlXdataPart(e, k));
  const got = parts.filter(Boolean);
  assert.ok(got.length >= 2, 'parçalı');
  for (const p of got) { assert.match(p, /^[\x20-\x7e]*$/); assert.ok(enc(p).length <= 255); }
  const back = { type: 'MULTILEADER', leaderSections: structuredClone(e.leaderSections), textHeight: 5 };
  // ters sırada gelse de yalnız tüm parçalar gelince uygulanır
  const order = parts.map((v, k) => [v, k]).filter(([v]) => v).reverse();
  order.forEach(([v, k], i) => assert.equal(mlXdataSet(back, v, k), i === order.length - 1));
  assert.deepEqual(back._ml.attrs, e._ml.attrs);
  assert.equal(back.__mlParts, undefined);
  // kısa kayıt: eski biçim (tek _ml alanında düz JSON)
  const s = balloon(doc);
  assert.ok(mlXdataPart(s, 0).startsWith('{'));
  assert.equal(mlXdataPart(s, 1), undefined);
});

test('XDATA: MLEADERDXF = 1, Türkçe uzun değerli balon LibreDWG ile geri okununca yerel kalır ve değerleri çizilir', async () => {
  const prev = getSysvar('MLEADERDXF');
  setSysvar('MLEADERDXF', 1);
  let txt;
  const attrs = { DEVRE: 'ŞÖMİNE ÜSTÜ AYDINLATMA ĞÇİŞÜÖ', KESIT: '3x2,5 mm² ÇİFT ŞÖNT ĞÜŞ' };
  try {
    const doc = new CadDocument();
    ensureBalloonBlock(doc);
    doc.addEntities('b', [balloon(doc, attrs)]);
    txt = writeDxf2004(doc);
  } finally { setSysvar('MLEADERDXF', prev); }
  assert.ok(txt.includes('\n_ml\r\n') || txt.includes('\n_ml\n'), '_ml yazıldı');
  const d2 = await roundTrip(txt);
  const it = [...d2.items.values()].find((i) => i.e.type === 'MULTILEADER' || i.e.type === 'MLEADER');
  assert.ok(it?.e._ml, 'VoltCAD verisi geri okundu');
  assert.deepEqual(it.e._ml.attrs, attrs);
  assert.ok(it.prims.some((p) => p.t === 'text' && p.str === attrs.DEVRE), 'balon değerleri çizilir');
});

// ---------------------------------------------------------------- 3. STRETCH
test('STRETCH: yalnız penceredeki kılavuz köşesi taşınır; iniş ve yazı yerinde kalır', () => {
  const e = buildMLeader({ leaders: [[[0, 0]]], landing: [100, 80], text: 'NOT', style: { h: 10 }, props });
  const a0 = { ...e.textAnchor };
  assert.equal(stretchMLeader(e, [-5, -5, 5, 5], 10, 0), true);
  assert.deepEqual([e.leaderSections[0].leaderLines[0].vertices[0].x, e.leaderSections[0].lastLeaderLinePoint.x], [10, 100]);
  assert.deepEqual([e.textAnchor.x, e.textAnchor.y], [a0.x, a0.y]);
  // iniş noktası penceredeyse iniş + yazı taşınır, uç kalır
  assert.equal(stretchMLeader(e, [95, 75, 105, 85], 0, 20), true);
  assert.deepEqual([e.leaderSections[0].leaderLines[0].vertices[0].y, e.leaderSections[0].lastLeaderLinePoint.y, e.textAnchor.y], [0, 100, a0.y + 20]);
  // pencere hiçbir noktayı içermiyorsa değişmez
  assert.equal(stretchMLeader(e, [500, 500, 600, 600], 5, 5), false);
  // içerik noktası (balon merkezi) penceredeyse iniş noktası onunla taşınır
  const doc = new CadDocument();
  ensureBalloonBlock(doc);
  const b = balloon(doc);
  const c = b._ml.ins.insertionPoint;
  const L = { ...b.leaderSections[0].lastLeaderLinePoint };
  stretchMLeader(b, [c.x - 1, c.y - 1, c.x + 1, c.y + 1], 5, 0, doc.blocks);
  assert.equal(b.leaderSections[0].lastLeaderLinePoint.x, L.x + 5);
  assert.equal(b.leaderSections[0].leaderLines[0].vertices[0].x, 0);
  layoutMLeader(b, doc.blocks);
  assert.equal(b._ml.ins.insertionPoint.x, c.x + 5);
});

test('STRETCH: editor.js stretchEntity yerel MLEADER için stretchMLeader kullanır', () => {
  const src = fs.readFileSync(new URL('../src/stretch.js', import.meta.url), 'utf8');
  assert.match(src, /case 'MULTILEADER': case 'MLEADER': if \(nativizeMLeader\(e\)\) \{ stretchMLeader\(e, win\.slice\(0, 4\), dx, dy\)/);
});

// ---------------------------------------------------------------- 4. kopuk işaret önbelleği
test('kopuk ölçü işaretleri: aynı belgeye aynı nesne sayılı başka dosya yüklenince eski işaretler kalmaz', () => {
  const A = new CadDocument();
  const [L] = A.addEntities('ç', [{ type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(100, 0) }]);
  A.addEntities('ö', [{ type: 'DIMENSION', _native: true, layer: '0', dimensionType: 0, rotationAngle: 0, subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 0), definitionPoint: P(50, -10), text: '', _dimTxt: 2.5 }]);
  A.deleteIds('sil', [L]);
  const fileA = JSON.parse(JSON.stringify(A.toNative()));
  const B = new CadDocument();
  B.addEntities('ç', [{ type: 'LINE', layer: '0', startPoint: P(500, 500), endPoint: P(600, 500) }]);
  const fileB = JSON.parse(JSON.stringify(B.toNative()));
  const main = new CadDocument();
  main.loadNative(fileA, 'a.vcad');
  assert.ok(marksOf(main).length > 0, 'A: kopuk işaret');
  main.loadNative(fileB, 'b.vcad');
  assert.equal(main.items.size, 1);
  assert.deepEqual(marksOf(main), [], 'B: işaret yok');
  // yükleme kancası çalışmasa da (ör. eklenti kancası yok) yığın kimliği önbelleği geçersiz kılar
  main.loadNative(fileA, 'a.vcad');
  assert.ok(marksOf(main).length > 0);
  main.undoStack = []; main.redoStack = [];
  main.items.clear(); main.order = [];
  main._insert(structuredClone(fileB.entities[0]));
  assert.deepEqual(marksOf(main), []);
});
