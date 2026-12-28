// .vcad v2: kalıcı UID (uid.js), sürüm + göç (vcad-migrate.js), JSON/zip kapsayıcı (vcadfile.js),
// DXF 2004'te UID (XDATA "_uid" + VOLTCAD_UID XRECORD; uiddxf.js + src/ext/vcad2.js) — LibreDWG ile geri okuma.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { translate } from '../src/geometry.js';
import { createGroup } from '../src/groups.js';
import { ensureDynamicSymbol } from '../src/symbols.js';
import { newUid, validUid, stampChanges, ensureDocUids, findByUid, uniqueUids } from '../src/uid.js';
import { migrateVcad, repairUids, vcadVersionOf, VCAD_VERSION, MIGRATIONS } from '../src/vcad-migrate.js';
import { encodeVcad, decodeVcad, isZip, parseDataUrl, bytesToBase64, base64ToBytes, VCAD_ZIP_JSON } from '../src/vcadfile.js';
import { parseUidRecords, uidTableFromLibredwg, dxfUidOptions, UID_XRECORD } from '../src/uiddxf.js';
import { registry } from '../src/ext-api.js';
import { unzipSync, zipSync, strFromU8 } from'three/examples/jsm/libs/fflate.module.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js'; // UID XDATA alanı, XRECORD sonlandırıcısı, yükleme kancası (dxfcompat'tan sonra — main.js ile aynı sıra)

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));

/** LibreDWG ile oku → CadDocument (parser.worker.js ile aynı veri biçimi; yükleme kancaları çalışır) */
function reload(txt, into = new CadDocument()) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  into.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects) }, 'geri.dxf');
  return into;
}
const ents = (d) => d.order.map((id) => d.items.get(id).e);
const uidsOf = (d) => ents(d).map((e) => e.uid);
const line = (x, layer = '0') => ({ type: 'LINE', layer, startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 10, y: 5, z: 0 } });
const PNG = 'data:image/png;base64,' + bytesToBase64(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 250, 251, 252, 0]));

// ---------------------------------------------------------------- UID üretimi

test('UID: 25 haneli base36, benzersiz, ~129 bit', () => {
  const s = new Set();
  for (let i = 0; i < 20000; i++) { const u = newUid(); assert.match(u, /^[0-9a-z]{25}$/); s.add(u); }
  assert.equal(s.size, 20000);
  assert.ok(5 * Math.log2(36 ** 5) >= 128);
  assert.ok(validUid('abc_DEF-123') && !validUid('') && !validUid('a b') && !validUid(42) && !validUid('x'.repeat(65)));
});

// ---------------------------------------------------------------- belge kuralları

test('Ekleme UID alır; değişiklik, geri al / yinele UID\'yi korur', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('çiz', [line(0), line(20)]);
  const ua = doc.items.get(a).e.uid, ub = doc.items.get(b).e.uid;
  assert.ok(validUid(ua) && validUid(ub) && ua !== ub);
  doc.transformIds('taşı', [a], translate(5, 5));
  assert.equal(doc.items.get(a).e.uid, ua, 'taşıma UID değiştirmez');
  // eklentinin UID'siz ya da yanlış UID'li "after" vermesi düzeltilir
  doc.commit('özel', [{ id: a, before: structuredClone(doc.items.get(a).e), after: { ...line(99), uid: 'baska' } }]);
  assert.equal(doc.items.get(a).e.uid, ua);
  doc.deleteIds('sil', [a]);
  assert.ok(!doc.items.has(a));
  doc.undo();
  assert.equal(doc.items.get(a).e.uid, ua, 'silme geri alınınca aynı UID');
  doc.undo(); doc.undo();
  assert.equal(doc.items.get(a).e.uid, ua);
  doc.redo(); doc.redo(); doc.redo();
  assert.ok(!doc.items.has(a));
  doc.undo(); doc.undo(); doc.undo(); doc.undo(); // ekleme de geri alındı
  assert.equal(doc.items.size, 0);
  doc.redo();
  assert.deepEqual(uidsOf(doc), [ua, ub], 'yinelenen ekleme aynı UID\'leri getirir');
});

test('Kopya yeni UID alır (COPY, ARRAY, yapıştırma); kaynak UID\'si değişmez', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('çiz', [line(0)]);
  const ua = doc.items.get(a).e.uid;
  const [c] = doc.transformIds('kopyala', [a], translate(50, 0), true);
  assert.notEqual(doc.items.get(c).e.uid, ua);
  assert.equal(doc.items.get(a).e.uid, ua);
  // yapıştırma: UID'si dolu nesne eklenir → yine yeni UID
  const [p] = doc.addEntities('yapıştır', [structuredClone(doc.items.get(a).e)]);
  assert.notEqual(doc.items.get(p).e.uid, ua);
  // aynı nesne iki eklemede kullanılırsa iki ayrı UID
  const o = line(300);
  doc.commit('çift', [{ id: 9e6 + 1, before: null, after: o }, { id: 9e6 + 2, before: null, after: o }]);
  assert.notEqual(doc.items.get(9e6 + 1).e.uid, doc.items.get(9e6 + 2).e.uid);
  const all = uidsOf(doc);
  assert.equal(new Set(all).size, all.length);
});

test('Yer değiştirme: aynı adımda silinen nesnenin UID\'sini ilk ekleme devralır (TRIM/PEDIT benzeri)', () => {
  const doc = new CadDocument();
  const [a] = doc.addEntities('çiz', [line(0)]);
  const before = structuredClone(doc.items.get(a).e), ua = before.uid;
  const arc = { type: 'ARC', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 5, startAngle: 0, endAngle: 1, uid: ua };
  doc.commit('dönüştür', [{ id: a, before, after: null }, { id: 9e6 + 10, before: null, after: arc }, { id: 9e6 + 11, before: null, after: { ...arc } }]);
  assert.equal(doc.items.get(9e6 + 10).e.uid, ua, 'ilk parça UID\'yi devralır');
  assert.notEqual(doc.items.get(9e6 + 11).e.uid, ua, 'ikinci parça yeni UID');
  doc.undo();
  assert.equal(doc.items.get(a).e.uid, ua);
  doc.redo();
  assert.equal(doc.items.get(9e6 + 10).e.uid, ua);
  // silinmemiş bir nesnenin UID'si devralınamaz
  const stolen = { ...line(5), uid: ua };
  const [s] = doc.addEntities('x', [stolen]);
  assert.notEqual(doc.items.get(s).e.uid, ua);
});

test('stampChanges / uniqueUids: saf yardımcılar', () => {
  const doc = new CadDocument();
  const ch = [{ id: 1, before: null, after: { type: 'POINT' } }];
  stampChanges(doc, ch);
  assert.ok(validUid(ch[0].after.uid));
  stampChanges(doc, []); stampChanges(doc, null);
  const rep = { assigned: 0, duplicates: 0 };
  const list = [{ uid: 'a' }, { uid: 'a' }, {}, { uid: 'bad uid' }, null];
  uniqueUids(list, new Set(), rep);
  assert.equal(list[0].uid, 'a');
  assert.ok(list[1].uid !== 'a' && validUid(list[2].uid) && validUid(list[3].uid));
  assert.deepEqual(rep, { assigned: 2, duplicates: 1 });
});

test('Aynı after nesnesi iki ayrı commit\'te kullanılırsa: önceki geri alma kaydının UID\'si bozulmaz (geri al / yinele sonrası çift UID yok)', () => {
  const doc = new CadDocument();
  const e = line(0);
  doc.commit('1', [{ id: 9e6 + 21, before: null, after: e }]);
  doc.commit('2', [{ id: 9e6 + 22, before: null, after: e }]);
  const u1 = doc.items.get(9e6 + 21).e.uid, u2 = doc.items.get(9e6 + 22).e.uid;
  assert.ok(validUid(u1) && validUid(u2) && u1 !== u2);
  assert.equal(e.uid, u1, 'çağıranın nesnesi ilk damgayı korur');
  doc.undo(); doc.undo(); doc.redo(); doc.redo();
  assert.equal(doc.items.get(9e6 + 21).e.uid, u1, 'ilk nesne UID\'sini korur');
  assert.equal(doc.items.get(9e6 + 22).e.uid, u2);
  // değişiklik (live) yolunda yanlış UID'li after da kopyalanarak düzeltilir; çağıranın nesnesi değişmez
  const bad = { ...line(5), uid: 'baska' };
  doc.commit('3', [{ id: 9e6 + 21, before: structuredClone(doc.items.get(9e6 + 21).e), after: bad }]);
  assert.equal(bad.uid, 'baska');
  assert.equal(doc.items.get(9e6 + 21).e.uid, u1);
});

test('DXF 2004: büyük çizim (UID XDATA ile) yığın taşmasına düşmeden yazılır', () => {
  const doc = new CadDocument();
  const N = 15000; // UID XDATA ile eskiden ~8,3 bin LINE üstünde RangeError (splice(...dizi))
  const ch = [];
  for (let i = 0; i < N; i++) ch.push({ id: 8e6 + i, before: null, after: line(i * 20) });
  doc.commit('çok', ch);
  const txt = writeDxf2004(doc);
  assert.equal((txt.match(/\r\nLINE\r\n/g) || []).length, N);
  assert.ok((txt.match(/\r\n_uid\r\n/g) || []).length >= N, 'her nesnede UID XDATA');
  assert.ok(txt.trimEnd().endsWith('EOF'));
});

// ---------------------------------------------------------------- .vcad v2 gidiş-dönüş

function sampleDoc() {
  const doc = new CadDocument();
  doc.addLayer('E-AYD', '#ffcc00');
  ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  doc.blocks.set('BLK', { name: 'BLK', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 'E-AYD'), { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 3 }] });
  const ids = doc.addEntities('çiz', [line(0, 'E-AYD'), line(20), { type: 'INSERT', layer: '0', name: 'BLK', insertionPoint: { x: 100, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'INSERT', layer: 'E-AYD', name: 'VC_DIN_PRIZ', _state: 'Çift', insertionPoint: { x: 200, y: 0, z: 0 }, xScale: 100, yScale: 100, zScale: 100, rotation: 0 },
    { type: 'DIMENSION', _native: true, _kind: 'arclen', layer: '0', text: '', centerPoint: { x: 500, y: 0, z: 0 }, firstPoint: { x: 600, y: 0, z: 0 }, arcPoint: { x: 500, y: 100, z: 0 }, textPoint: { x: 590, y: 90, z: 0 }, _dimTxt: 2.5 }]);
  doc.addConstraint({ type: 'HOR', a: { id: ids[1] } });
  createGroup(doc, { name: 'G1', ids: [ids[0], ids[1]] });
  doc.layouts.push({ name: 'PAFTA-01', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [line(10, '0'), line(30, 'E-AYD')] });
  return { doc, ids };
}

test('.vcad v2: toNative sürüm 2 + belge/katman/blok/nesne UID\'leri; JSON gidiş-dönüşünde aynen korunur', () => {
  const { doc } = sampleDoc();
  const o = JSON.parse(JSON.stringify(doc.toNative({ app: 'VoltCAD' })));
  assert.equal(o.format, 'voltcad');
  assert.equal(o.version, VCAD_VERSION);
  assert.equal(VCAD_VERSION, 2);
  assert.ok(validUid(o.uid) && o.uid === doc.uid);
  assert.ok(o.layers.every((L) => validUid(L.uid)));
  assert.ok(o.blocks.every((b) => validUid(b.uid) && (b.entities || []).every((e) => validUid(e.uid))));
  assert.ok(o.entities.every((e) => validUid(e.uid)));
  assert.ok(o.layouts[0].entities.every((e) => validUid(e.uid)));
  const d2 = new CadDocument();
  d2.loadNative(o, 'x.vcad');
  assert.equal(d2.uid, doc.uid);
  assert.deepEqual(uidsOf(d2), uidsOf(doc));
  for (const [n, L] of doc.layers) assert.equal(d2.layers.get(n).uid, L.uid, n);
  for (const [n, b] of doc.blocks) {
    assert.equal(d2.blocks.get(n).uid, b.uid, n);
    assert.deepEqual((d2.blocks.get(n).entities || []).map((e) => e.uid), (b.entities || []).map((e) => e.uid));
  }
  assert.deepEqual(d2.layouts[0].entities.map((e) => e.uid), doc.layouts[0].entities.map((e) => e.uid));
  // kısıtlama ve grup eşlemesi (idMap) bozulmaz
  assert.equal(d2.constraints.length, 1);
  assert.equal(d2.items.get(d2.constraints[0].a.id).e.uid, doc.items.get(doc.constraints[0].a.id).e.uid);
  assert.deepEqual(d2.groups.get('G1').ids.map((id) => d2.items.get(id).e.uid), doc.groups.get('G1').ids.map((id) => doc.items.get(id).e.uid));
  // ikinci tur: aynı çıktı
  const o2 = JSON.parse(JSON.stringify(d2.toNative({ app: 'VoltCAD' })));
  assert.deepEqual(o2.entities.map((e) => e.uid), o.entities.map((e) => e.uid));
  // açılmış pafta belgesinden yazılan nesneler de UID'lerini korur
  const pd = d2.paperDoc(d2.layouts[0]);
  const o3 = d2.toNative();
  assert.deepEqual(o3.layouts[0].entities.map((e) => e.uid), doc.layouts[0].entities.map((e) => e.uid));
  assert.equal(pd.items.size, 2);
  assert.ok(findByUid(d2, doc.layouts[0].entities[1].uid)?.layout === d2.layouts[0]);
  assert.equal(findByUid(d2, ents(doc)[0].uid).e.type, 'LINE');
  assert.equal(findByUid(d2, 'yok'), null);
});

test('v1 → v2 göçü: UID atanır, eski alanlar korunur; çift UID onarılır; yeni sürüm reddedilir', () => {
  const { doc } = sampleDoc();
  const v1 = JSON.parse(JSON.stringify(doc.toNative()));
  // v1 dosyası: sürüm 1, hiçbir yerde uid yok
  v1.version = 1; delete v1.uid;
  const strip = (a) => { for (const x of a || []) { delete x.uid; strip(x.entities); } };
  strip(v1.layers); strip(v1.blocks); strip(v1.entities); strip(v1.layouts);
  assert.equal(vcadVersionOf(v1), 1);
  assert.equal(vcadVersionOf({ format: 'voltcad' }), 1, 'version alanı yoksa v1');
  const d = new CadDocument();
  d.loadNative(structuredClone(v1), 'eski.vcad');
  assert.ok(validUid(d.uid));
  const u = uidsOf(d);
  assert.equal(u.length, ents(doc).length);
  assert.ok(u.every(validUid) && new Set(u).size === u.length);
  assert.ok([...d.layers.values()].every((L) => validUid(L.uid)));
  assert.ok([...d.blocks.values()].every((b) => validUid(b.uid)));
  assert.ok(d.layouts[0].entities.every((e) => validUid(e.uid)));
  assert.equal(d.constraints.length, 1, 'kısıtlamalar idMap ile eşlenir');
  assert.equal(d.groups.get('G1').ids.length, 2);
  // migrateVcad bilgi nesnesi
  const info = {};
  const m = migrateVcad(structuredClone(v1), info);
  assert.equal(m.version, 2);
  assert.equal(info.from, 1); assert.equal(info.to, 2); assert.equal(info.migrated, true);
  assert.ok(info.assigned > 10);
  const info2 = {};
  migrateVcad(m, info2);
  assert.deepEqual([info2.migrated, info2.assigned, info2.duplicates], [false, 0, 0], 'v2 üzerinde idempotent');
  // elle bozulmuş v2: yinelenen nesne UID'si onarılır (ilk geçen korunur)
  const bad = structuredClone(m);
  bad.entities[1].uid = bad.entities[0].uid;
  bad.layouts[0].entities[0].uid = bad.entities[0].uid; // model ve pafta tek kapsam
  const rep = repairUids(bad);
  assert.equal(rep.duplicates, 2);
  assert.equal(bad.entities[0].uid, m.entities[0].uid);
  assert.notEqual(bad.entities[1].uid, bad.entities[0].uid);
  // biçim / sürüm denetimi
  assert.throws(() => migrateVcad({ format: 'voltcad', version: 3 }), /daha yeni/);
  assert.throws(() => migrateVcad({ format: 'baska' }), /VoltCAD proje dosyası değil/);
  assert.throws(() => migrateVcad(null), /VoltCAD proje dosyası değil/);
  assert.throws(() => migrateVcad({ format: 'voltcad', version: 'x' }), /Geçersiz/);
  assert.throws(() => new CadDocument().loadNative({ format: 'voltcad', version: 99 }, 'x'), /daha yeni/);
  assert.equal(typeof MIGRATIONS[1], 'function');
});

test('Göç zinciri: gelecekteki sürümler sırayla uygulanır (v1 → v2 → v3 benzetimi)', () => {
  // zincirin genel davranışı: MIGRATIONS[n] n → n+1; sürüm numarasını zincir yazar
  const calls = [];
  const saved = { ...MIGRATIONS };
  MIGRATIONS[1] = (o) => { calls.push(1); return saved[1](o); };
  try {
    const o = migrateVcad({ format: 'voltcad', entities: [{ type: 'LINE' }], layers: [{ name: '0' }] });
    assert.deepEqual(calls, [1]);
    assert.equal(o.version, 2);
    assert.ok(validUid(o.entities[0].uid) && validUid(o.layers[0].uid));
  } finally { MIGRATIONS[1] = saved[1]; }
});

// ---------------------------------------------------------------- kapsayıcı (JSON / zip)

test('Kapsayıcı: resimsiz proje düz JSON; gömülü resim varsa zip (project.json + media/), açılışta magic ile ayırt edilir', () => {
  const { doc } = sampleDoc();
  const plain = encodeVcad(doc.toNative());
  assert.equal(plain.zip, false);
  assert.equal(typeof plain.data, 'string');
  assert.deepEqual(JSON.parse(plain.data), JSON.parse(JSON.stringify(doc.toNative())));
  const bom = new TextEncoder().encode('﻿' + plain.data);
  assert.equal(isZip(bom), false);
  assert.equal(decodeVcad(bom).obj.uid, doc.uid, 'UTF-8 BOM\'lu JSON açılır');
  assert.equal(decodeVcad(plain.data).obj.uid, doc.uid);

  const img = (x) => ({ type: 'IMAGE', layer: '0', _src: PNG, position: { x, y: 0, z: 0 }, uPixel: { x: 1, y: 0, z: 0 }, vPixel: { x: 0, y: 1, z: 0 }, imageSize: { x: 4, y: 4 }, _opacity: 0.6, _name: 'a.png' });
  doc.addEntities('resim', [img(0), img(50)]);
  doc.layouts[0].entities.push(img(5));
  const obj = doc.toNative({ app: 'VoltCAD' });
  const z = encodeVcad(obj);
  assert.equal(z.zip, true);
  assert.equal(z.media, 1, 'aynı resim bir kez saklanır');
  assert.ok(z.data instanceof Uint8Array && isZip(z.data));
  const files = unzipSync(z.data);
  assert.deepEqual(Object.keys(files).sort(), ['media/1.png', VCAD_ZIP_JSON]);
  assert.equal(Object.keys(files)[0], VCAD_ZIP_JSON, 'project.json arşivin ilk girdisi');
  assert.deepEqual([...files['media/1.png']], [...parseDataUrl(PNG).bytes]);
  const inner = strFromU8(files[VCAD_ZIP_JSON]);
  assert.ok(!inner.includes('base64'), 'JSON içinde base64 kalmaz');
  assert.ok(inner.includes('vcad-media:media/1.png#image/png'));
  assert.ok(obj.entities.some((e) => e._src === PNG), 'kaynak nesne değiştirilmez');
  // ArrayBuffer olarak açılır, resimler geri gelir, içerik özdeş
  const back = decodeVcad(z.data.buffer.slice(z.data.byteOffset, z.data.byteOffset + z.data.byteLength));
  assert.equal(back.zip, true);
  assert.equal(back.media, 1);
  assert.deepEqual(back.warnings, []);
  assert.deepEqual(back.obj, JSON.parse(JSON.stringify(obj)));
  const d2 = new CadDocument();
  d2.loadNative(back.obj, 'resimli.vcad');
  assert.equal(ents(d2).filter((e) => e._src === PNG).length, 2);
  assert.deepEqual(uidsOf(d2), uidsOf(doc));
  // zorla JSON / zorla zip
  assert.equal(encodeVcad(obj, { zip: false }).zip, false);
  assert.equal(isZip(encodeVcad({ format: 'voltcad', version: 2 }, { zip: true }).data), true);
});

test('Kapsayıcı: eksik resim uyarı verir, bozuk dosyalar açıklayıcı hata verir', () => {
  const z = encodeVcad({ format: 'voltcad', version: 2, entities: [{ type: 'IMAGE', _src: PNG }] });
  const files = unzipSync(z.data);
  delete files['media/1.png'];
  const r = decodeVcad(new Uint8Array(zipFiles(files)));
  assert.equal(r.obj.entities[0]._src, undefined);
  assert.match(r.warnings[0], /bulunamadı: media\/1\.png/);
  assert.throws(() => decodeVcad(new Uint8Array([0x50, 0x4b, 3, 4, 9, 9, 9])), /bozuk/);
  assert.throws(() => decodeVcad('{yarım'), /bozuk ya da eksik/);
  assert.throws(() => decodeVcad(42), /okunamadı/);
  assert.deepEqual([...base64ToBytes(bytesToBase64(new Uint8Array([0, 255, 128])))], [0, 255, 128]);
  assert.equal(parseDataUrl('data:image/png,ham'), null, 'base64 olmayan data URL çıkarılmaz');
});
const zipFiles = (f) => zipSync(f);

// ---------------------------------------------------------------- DXF 2004

test('DXF 2004 gidiş-dönüşü: nesne (model, pafta, blok içi), katman, blok ve belge UID\'leri korunur', () => {
  const { doc } = sampleDoc();
  ensureDocUids(doc);
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes(UID_XRECORD) && txt.includes('AcDbXrecord'));
  assert.ok(/\r\n1001\r\nVOLTCAD\r\n1000\r\n_uid\r\n1000\r\n[0-9a-z]{25}\r\n/.test(txt));
  const back = reload(txt);
  assert.equal(back.uid, doc.uid, 'belge UID');
  const byUid = new Map(ents(back).map((e) => [e.uid, e]));
  for (const e of ents(doc)) {
    const b = byUid.get(e.uid);
    assert.ok(b, `${e.type} UID'si geri gelir`);
    assert.equal(b.type, e.type);
  }
  assert.equal(byUid.get(ents(doc).find((e) => e.type === 'DIMENSION').uid)._kind, 'arclen', 'yay uzunluğu ölçüsü (işaretten geri kurulan) UID\'sini korur');
  assert.equal(byUid.get(ents(doc).find((e) => e.name === 'VC_DIN_PRIZ').uid).name, 'VC_DIN_PRIZ', 'dinamik blok eklemesi');
  // paftalar
  const L = back.layouts.find((l) => l.name === 'PAFTA-01');
  assert.deepEqual(L.entities.map((e) => e.uid).sort(), doc.layouts[0].entities.map((e) => e.uid).sort());
  // katmanlar
  for (const n of ['0', 'E-AYD']) assert.equal(back.layers.get(n).uid, doc.layers.get(n).uid, `katman ${n}`);
  // bloklar (+ blok içi nesneler)
  assert.equal(back.blocks.get('BLK').uid, doc.blocks.get('BLK').uid);
  assert.deepEqual(back.blocks.get('BLK').entities.map((e) => e.uid), doc.blocks.get('BLK').entities.map((e) => e.uid));
  assert.equal(back.blocks.get('VC_DIN_PRIZ').uid, doc.blocks.get('VC_DIN_PRIZ').uid, 'yeniden kurulan dinamik blok');
  // tüm kimlikler benzersiz
  const all = [...uidsOf(back), ...L.entities.map((e) => e.uid)];
  assert.equal(new Set(all).size, all.length);
  // ikinci tur (DXF → DXF) ve .vcad üzerinden
  const again = reload(writeDxf2004(back));
  assert.deepEqual(uidsOf(again).sort(), uidsOf(back).sort());
  const nat = new CadDocument();
  nat.loadNative(JSON.parse(JSON.stringify(back.toNative())), 'x.vcad');
  const third = reload(writeDxf2004(nat));
  assert.deepEqual(uidsOf(third).sort(), uidsOf(back).sort());
  assert.equal(third.uid, doc.uid);
});

test('DXF: yinelenen UID (başka CAD\'de kopyalanmış nesne) yüklemede yenilenir; aynı belge nesnesine yeni çizim önceki UID\'yi taşımaz', () => {
  const doc = new CadDocument();
  const [a, b] = doc.addEntities('çiz', [line(0), line(20)]);
  doc.items.get(b).e.uid = doc.items.get(a).e.uid; // AutoCAD COPY: XDATA da kopyalanır
  const back = reload(writeDxf2004(doc));
  const u = uidsOf(back);
  assert.equal(u.length, 2);
  assert.ok(u.includes(doc.items.get(a).e.uid), 'ilk geçen korunur');
  assert.notEqual(u[0], u[1]);
  // aynı CadDocument'e UID'siz (yabancı) çizim yüklenir: yeni belge UID'si
  const old = back.uid;
  back.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: [line(1)], header: { INSUNITS: 4 } }, 'yeni.dxf');
  assert.ok(validUid(back.uid) && back.uid !== old);
  assert.ok(validUid(ents(back)[0].uid));
  assert.ok(validUid(back.layers.get('0').uid));
});

test('DXFUID=0: DXF\'e UID yazılmaz; geri okumada nesneler yine (yeni) UID alır', () => {
  const { doc } = sampleDoc();
  dxfUidOptions.enabled = false;
  let txt;
  try { txt = writeDxf2004(doc); } finally { dxfUidOptions.enabled = true; }
  assert.ok(!txt.includes('_uid') && !txt.includes(UID_XRECORD));
  const back = reload(txt);
  assert.ok(uidsOf(back).every(validUid));
  // istisna: yay uzunluğu ölçüsünün geri kurma işareti ölçünün tüm alanlarını (uid dahil) taşır
  const old = new Set(ents(doc).filter((e) => e.type !== 'DIMENSION').map((e) => e.uid));
  assert.ok(!uidsOf(back).some((u) => old.has(u)));
  assert.notEqual(back.uid, doc.uid);
});

test('XRECORD ayrıştırma: tutamaçla eşleme, bozuk kayıtlar atlanır; eklenti kayıtları', () => {
  const r = parseUidRecords([{ code: 70, value: 2 }, { code: 2, value: '' }, { code: 1, value: 'docuid' },
    { code: 70, value: 0 }, { code: 2, value: 'KAT-\\U+015E' }, { code: 320, value: '2f' }, { code: 1, value: 'u1' },
    { code: 70, value: 0 }, { code: 2, value: 'BOS' }, { code: 1, value: 'geçersiz uid' },
    { code: 70, value: 1 }, { code: 2, value: 'BLK' }, { code: 1, value: 'u2' }, { code: 999, value: 'x' }]);
  assert.equal(r.doc, 'docuid');
  assert.deepEqual(r.layers, [{ kind: 0, name: 'KAT-Ş', handle: '2F', uid: 'u1' }]);
  assert.deepEqual(r.blocks.map((b) => [b.name, b.uid]), [['BLK', 'u2']]);
  assert.deepEqual(parseUidRecords(null), { doc: null, layers: [], blocks: [] });
  assert.equal(uidTableFromLibredwg(null), null);
  assert.equal(uidTableFromLibredwg({ DICTIONARY: [{ entries: { VOLTCAD_UID: '99' } }], XRECORD: [] }), null);
  // katman AutoCAD'de yeniden adlandırılmış: tutamaçla eşlenir
  const doc = new CadDocument();
  doc.addLayer('YENI-AD', '#ff0000');
  const hook = registry.loadHooks.at(-1);
  hook({ layers: [{ name: 'YENI-AD', handle: '2F' }], uids: r }, doc);
  assert.equal(doc.layers.get('YENI-AD').uid, 'u1');
  assert.equal(doc.uid, 'docuid');
  assert.ok(registry.xdataFields.some((f) => f.key === '_uid'));
  for (const c of ['UIDLIST', 'KIMLIK', 'UIDSELECT', 'KIMLIKBUL', 'DXFUID']) assert.ok(registry.commands[c], c);
});

test('.vcad açılışı çizimi kirletmez: proje kancasının geri yüklediği değişkenler kaydedilmemiş saymaz', () => {
  const src = new CadDocument(); src.addEntities('Çizgi', [line(0)]);
  const native = JSON.parse(JSON.stringify(src.toNative())), hook = { key: 'deneme', save: () => undefined, load: (d) => { d.dirty = true; } };
  registry.nativeHooks.push(hook);
  try {
    const doc = new CadDocument(); let dirtyAtLoad = null;
    doc.on((k) => { if (k === 'load') dirtyAtLoad = doc.dirty; });
    doc.loadNative(native, 'a.vcad');
    assert.equal(doc.dirty, false); assert.equal(dirtyAtLoad, false); assert.equal(doc.items.size, 1);
  } finally { registry.nativeHooks.splice(registry.nativeHooks.indexOf(hook), 1); }
});
