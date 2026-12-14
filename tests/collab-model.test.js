// collab-model (Dalga 4A): ortak çalışma veri modeli, CRDT adaptörü, kesirli indeks, içerik adresli bloblar.
// Kabul (plan §3.5): samples/ DXF'leri ve test fikstürleri .vcad → CRDT → geri dönüşte aynı CadDocument; 2–3 sanal eş
// rastgele işlemlerden sonra yakınsar; alan grubu kuralı (polyline köşeleri karışmaz); 100 bin nesnede ölçüm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { createGroup } from '../src/groups.js';
import { registry, registerCollabField, collabFields } from '../src/ext-api.js';
import { keyBetween, nKeysBetween, validOrderKey, compareOrder, stableOrderKeys } from '../src/collab/fracindex.js';
import { canonicalJson } from '../src/plugin-host.js';
import { encodeBlob, decodeBlob, blobify, unblobify, isBlobRef, BLOB_REF } from '../src/collab/blobs.js';
import { crdt as A, createCrdtDoc, CRDT_ENGINE } from '../src/collab/crdt-adapter.js';
import {
  vcadToSnapshot, snapshotToVcad, writeSnapshot, readSnapshot, vcadToCrdt, crdtToVcad, canonicalVcad, entityGroups, entityFromGroups,
  unsyncedKeys, normalizeCollabField, referencedBlobs, unreferencedBlobs, STYLE_KEYS, TEXT_KEYS, VCAD_KEYS, LOCAL_KEYS, MODEL_SCHEMA, ROOTS,
} from '../src/collab/model.js';
import { fixtureDoc as dwgFixture } from './dwgwrite-fixture.js';
import { kitchenSink } from './integration-fixtures.js';
import { fixtureDoc as ifcFixture } from './ifcout-fixture.js';
import { budget } from './_env.js';

/** tekrarlanabilir sözde rastgele (mulberry32) */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ------------------------------------------------------------------ kesirli indeks

test('fracindex: arada anahtar, sıra, geçerlilik', () => {
  assert.equal(keyBetween(null, null), 'a0');
  const a = keyBetween(null, null), b = keyBetween(a, null), c = keyBetween(null, a), m = keyBetween(a, b);
  assert.ok(c < a && a < m && m < b);
  for (const k of [a, b, c, m]) assert.ok(validOrderKey(k), k);
  assert.ok(!validOrderKey('a00'), 'kesir 0 ile bitemez');
  assert.ok(!validOrderKey('b0'), 'tamsayı bölümü eksik');
  assert.ok(!validOrderKey(''));
  assert.throws(() => keyBetween(b, a));
  assert.throws(() => keyBetween('a0', 'a0'));
  assert.deepEqual(nKeysBetween('a0', 'a1', 0), []);
  const five = nKeysBetween('a0', 'a1', 5);
  assert.equal(five.length, 5);
  for (let i = 0; i < 5; i++) assert.ok((i ? five[i - 1] : 'a0') < five[i] && five[i] < 'a1');
  assert.equal(compareOrder('a1', 'x', 'a1', 'y'), -1, 'eşit anahtarda kimlik belirler');
  assert.equal(compareOrder('a2', 'a', 'a1', 'z'), 1);
});

test('fracindex: rastgele 20 000 ekleme sırayı korur; 100 000 sona ekleme kısa kalır', () => {
  const r = rng(7), arr = [];
  for (let i = 0; i < 20000; i++) {
    const j = Math.floor(r() * (arr.length + 1));
    const k = keyBetween(arr[j - 1] ?? null, arr[j] ?? null);
    assert.ok(validOrderKey(k));
    if (j > 0) assert.ok(arr[j - 1] < k);
    if (j < arr.length) assert.ok(k < arr[j]);
    arr.splice(j, 0, k);
  }
  const ks = nKeysBetween(null, null, 100000);
  for (let i = 1; i < ks.length; i++) assert.ok(ks[i - 1] < ks[i]);
  assert.ok(Math.max(...ks.map((k) => k.length)) <= 5, 'log62 büyüme');
  let k = 'a0';
  for (let i = 0; i < 5000; i++) k = keyBetween(null, k);
  assert.ok(k.length <= 4, 'başa ekleme de log büyür: ' + k);
});

test('fracindex: stableOrderKeys önceki anahtarları korur, yalnız taşınan/yeni kimliğe anahtar verir', () => {
  const ids = Array.from({ length: 10 }, (_, i) => 'n' + i);
  const k0 = stableOrderKeys(ids);
  assert.deepEqual(k0, nKeysBetween(null, null, 10));
  const prev = new Map(ids.map((id, i) => [id, k0[i]]));
  // n7'yi başa taşı, n3'ü sil, sona ve araya yeni ekle
  const next = ['n7', 'n0', 'n1', 'n2', 'yeni1', 'n4', 'n5', 'n6', 'n8', 'n9', 'yeni2'];
  const k1 = stableOrderKeys(next, (id) => prev.get(id));
  for (let i = 1; i < k1.length; i++) assert.ok(k1[i - 1] < k1[i], 'kesin artan');
  const changed = next.filter((id, i) => prev.get(id) !== k1[i]);
  assert.deepEqual(changed.sort(), ['n7', 'yeni1', 'yeni2']);
  // eşit anahtarlar (eşzamanlı aynı yere ekleme) ayrıştırılır
  const k2 = stableOrderKeys(['a', 'b', 'c'], () => 'a5');
  assert.ok(k2[0] < k2[1] && k2[1] < k2[2]);
  assert.equal(k2.filter((k) => k === 'a5').length, 1);
});

// ------------------------------------------------------------------ bloblar

test('blobs: SHA-256 (FIPS 180-4) içerik adresi, doğrulama, kurcalama reddi', () => {
  const v = { a: [1, 2, 3], b: 'ğüşİ' };
  const { key, bytes } = encodeBlob(v);
  assert.equal(key, 'sha256-' + createHash('sha256').update(Buffer.from(bytes)).digest('hex'));
  assert.equal(encodeBlob({ b: 'ğüşİ', a: [1, 2, 3] }).key, key, 'kanonik JSON: anahtar sırası önemsiz');
  assert.deepEqual(decodeBlob(key, bytes), v);
  const bad = bytes.slice(); bad[2] ^= 1;
  assert.throws(() => decodeBlob(key, bad), /özet/);
  // FIPS 180-4 örnek vektörü "abc"
  assert.equal(encodeBlob('abc').key, 'sha256-' + createHash('sha256').update('"abc"').digest('hex'));
});

test('blobs: eşik üstü alanlar başvuruya döner, geri çözülür; eksik blob raporlanır', () => {
  const store = new Map();
  const big = 'x'.repeat(5000), arr = Array.from({ length: 600 }, (_, i) => ({ x: i, y: i / 3 }));
  const g = { small: 1, big, arr };
  const out = blobify(g, (k, b) => store.set(k, b), { min: 4096 });
  assert.notEqual(out, g);
  assert.equal(out.small, 1);
  assert.ok(isBlobRef(out.big) && isBlobRef(out.arr));
  assert.equal(store.size, 2);
  assert.equal(blobify({ small: 1 }, () => assert.fail(), { min: 4096 }).small, 1);
  assert.deepEqual(unblobify(out, (k) => store.get(k)), g);
  const miss = new Set();
  const part = unblobify(out, (k) => (k === out.big[BLOB_REF] ? undefined : store.get(k)), miss);
  assert.equal(part.big, undefined);
  assert.deepEqual(part.arr, arr);
  assert.deepEqual([...miss], [out.big[BLOB_REF]]);
});

// ------------------------------------------------------------------ alan grupları

test('model: nesne alan gruplarına ayrılır ve aynen geri birleşir', () => {
  const e = { uid: 'u1', type: 'TEXT', layer: 'A', colorIndex: 3, lineType: 'DASHED', text: 'Pano', styleName: 'ROMANS', startPoint: { x: 1, y: 2, z: 0 }, textHeight: 2.5, _circuit: 'S1', _xf: [1, 0] };
  const rec = entityGroups(e, new Set(['_circuit']));
  assert.equal(rec.t, 'TEXT');
  assert.deepEqual(rec.s, { layer: 'A', colorIndex: 3, lineType: 'DASHED' });
  assert.deepEqual(rec.x, { text: 'Pano', styleName: 'ROMANS' });
  assert.deepEqual(rec.g, { startPoint: { x: 1, y: 2, z: 0 }, textHeight: 2.5, _xf: [1, 0] }, 'bilinmeyen alan geometriyle kalır');
  assert.equal(rec['f:_circuit'], 'S1');
  assert.deepEqual(entityFromGroups('u1', rec), e);
});

// ------------------------------------------------------------------ gidiş-dönüş

const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function parse(file) {
  const buf = fs.readFileSync(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const ptr = lib.dwg_read_data(ab, Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  return { header: db.header, layers: db.tables.LAYER.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities, layouts: db.layouts, styles: db.tables.STYLE?.entries, ltypes: db.tables.LTYPE?.entries };
}

/** CadDocument → .vcad → CRDT → (ikili güncelleme, başka eş) → .vcad → CadDocument; iki belge karşılaştırılır */
function roundTrip(doc, label) {
  const v1 = doc.toNative();
  const y1 = createCrdtDoc({ clientId: 11 });
  vcadToCrdt(A, y1, v1);
  const update = A.encodeState(y1);
  const y2 = createCrdtDoc({ clientId: 22 });
  A.applyUpdate(y2, update);
  const { vcad, report } = crdtToVcad(A, y2);
  assert.deepEqual(report.missingBlobs, [], label);
  assert.deepEqual(report.duplicateLayers, [], label);
  assert.deepEqual(report.orphanEntities, [], label);
  const doc2 = new CadDocument();
  doc2.loadNative(JSON.parse(JSON.stringify(vcad)), label);
  const v2 = doc2.toNative();
  assert.deepEqual(canonicalVcad(v2), canonicalVcad(v1), label + ': CadDocument aynı kalmalı');
  // ayrıntılı denetimler (karşılaştırmanın ne kapsadığı açık olsun)
  assert.deepEqual([...doc2.layers.keys()], [...doc.layers.keys()], label + ': katman sırası');
  assert.deepEqual([...doc2.blocks.keys()], [...doc.blocks.keys()], label + ': blok sırası');
  assert.deepEqual(doc2.order.map((id) => doc2.items.get(id).e.uid), doc.order.map((id) => doc.items.get(id).e.uid), label + ': çizim sırası / UID');
  assert.equal(doc2.uid, doc.uid);
  assert.equal(doc2.constraints.length, doc.constraints.length, label + ': kısıt');
  assert.equal(doc2.groups.size, doc.groups.size, label + ': grup');
  return { v1, update, vcad, doc2 };
}

for (const f of ['samples/example_2000.dxf', 'samples/test3d.dxf', 'samples/layout_test.dxf']) {
  test('gidiş-dönüş: ' + f + ' → .vcad → CRDT → CadDocument', () => {
    const doc = new CadDocument();
    doc.load(parse(f), f);
    assert.ok(doc.items.size > 0);
    const { v1, update } = roundTrip(doc, f);
    console.log(f, 'nesne', v1.entities.length, 'pafta', v1.layouts.length, 'blok', v1.blocks.length, 'güncelleme bayt', update.length, 'JSON bayt', JSON.stringify(v1).length);
  });
}

test('gidiş-dönüş: test fikstürleri (DWG yazma, "her şey", IFC) + kısıt + grup + pafta', () => {
  for (const [name, make] of [['dwgwrite-fixture', dwgFixture], ['integration kitchenSink', () => kitchenSink().doc], ['ifcout-fixture', ifcFixture]]) {
    const doc = make();
    const ids = [...doc.order];
    // kısıtlar ve adlandırılmış grup: oturum kimlikleri UID'ye çevrilip geri numaralanmalı
    const lines = ids.filter((id) => doc.items.get(id).e.type === 'LINE');
    if (lines.length >= 2) {
      doc.constraints.push({ id: 'k1', type: 'horizontal', a: { id: lines[0], k: 'p0' }, b: { id: lines[0], k: 'p1' } });
      doc.constraints.push({ id: 'k2', type: 'parallel', a: { id: lines[0], k: 'l' }, b: { id: lines[1], k: 'l' }, value: 0 });
    }
    createGroup(doc, { name: 'G-' + name.length, desc: 'açıklama', ids: ids.slice(0, 3) });
    doc.layouts.push({ name: 'Pafta Ç', tab: 9, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [{ center: { x: 1, y: 2 }, width: 10, height: 5 }],
      entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 5, y: 5 } }] });
    const { vcad, doc2 } = roundTrip(doc, name);
    assert.equal(vcad.layouts.at(-1).name, 'Pafta Ç');
    assert.equal(doc2.layouts.at(-1).entities.length, 1);
  }
});

// ------------------------------------------------------------------ eklenti alanları

test('registerCollabField: doğrulama, ext-api ile model kuralları aynı', () => {
  const before = registry.collabFields.length;
  assert.throws(() => registerCollabField({ key: 'uid', scope: 'entity' }), /yerleşik/);
  assert.throws(() => registerCollabField({ key: 'layer', scope: 'entity' }), /yerleşik/);
  assert.throws(() => registerCollabField({ key: 'view', scope: 'project' }), /yerleşik/);
  assert.throws(() => registerCollabField({ key: 'layers', scope: 'project' }), /yerleşik/);
  assert.throws(() => registerCollabField({ key: '9x' }), /anahtar/);
  assert.throws(() => registerCollabField({ key: 'a', scope: 'global' }), /kapsam/);
  const off = registerCollabField({ key: 'boq' });
  assert.throws(() => registerCollabField({ key: 'boq' }), /zaten/);
  assert.equal(collabFields().length, before + 1);
  off();
  assert.equal(registry.collabFields.length, before);
  // aynı girdi kümesinde iki doğrulayıcı aynı kararı verir
  for (const scope of ['doc', 'project', 'entity']) {
    for (const key of ['uid', 'type', ...STYLE_KEYS, ...TEXT_KEYS, ...VCAD_KEYS, ...LOCAL_KEYS, '_circuit', 'panels', 'boq', 'x.y']) {
      let a = true, b = true;
      try { const o = registerCollabField({ key, scope }); o(); } catch { a = false; }
      try { normalizeCollabField({ key, scope }); } catch { b = false; }
      assert.equal(a, b, scope + ':' + key);
    }
  }
});

test('model: kayıtlı eklenti verisi senkronize, kayıtsız veri yerelde kalır ve listelenir', () => {
  const doc = new CadDocument();
  doc.uid = 'docuid0000000000000000001';
  doc.addEntities('e', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 }, _circuit: 'S-3' }]);
  const v = doc.toNative({ panels: [{ name: 'P1' }], panel: { x: 1 }, view: { z: 2 }, saved: 'şimdi', app: 'VoltCAD' });
  v.docExt = { boq: { rows: 3 }, lighting: { lux: 500 } };
  const fields = [{ key: 'boq' }, { key: 'panels', scope: 'project' }, { key: '_circuit', scope: 'entity' }];
  assert.deepEqual(unsyncedKeys(v, fields), { docExt: ['lighting'], project: ['panel'] });
  const snap = vcadToSnapshot(v, { fields });
  assert.deepEqual(Object.keys(snap.ext).sort(), ['doc:boq', 'prj:panels']);
  const uid = v.entities[0].uid;
  assert.equal(snap.entities[uid]['f:_circuit'], 'S-3');
  // başka eş: yerel verisi yok → yalnız senkronize olanlar
  const y = createCrdtDoc(); writeSnapshot(A, y, snap);
  const remote = crdtToVcad(A, y).vcad;
  assert.deepEqual(remote.docExt, { boq: { rows: 3 } });
  assert.deepEqual(remote.panels, [{ name: 'P1' }]);
  assert.equal(remote.panel, undefined);
  assert.equal(remote.view, undefined);
  assert.equal(remote.entities[0]._circuit, 'S-3');
  // yerel veriyle birleşim: kayıtsızlar korunur, senkronize değer kazanır
  const local = { ...v, docExt: { ...v.docExt, boq: { rows: 0 } } };
  const merged = crdtToVcad(A, y, { local }).vcad;
  assert.deepEqual(merged.docExt, { boq: { rows: 3 }, lighting: { lux: 500 } });
  assert.deepEqual(merged.panel, { x: 1 });
});

// ------------------------------------------------------------------ bloblar modelde

test('model: büyük alanlar blob olur, aynı içerik bir kez taşınır, bozuk blob raporlanır', () => {
  const doc = new CadDocument();
  const img = 'data:image/png;base64,' + 'QUJD'.repeat(30000);
  doc.addEntities('e', [
    { type: 'IMAGE', layer: '0', insertionPoint: { x: 0, y: 0 }, dataUrl: img, width: 10, height: 10 },
    { type: 'IMAGE', layer: '0', insertionPoint: { x: 50, y: 0 }, dataUrl: img, width: 10, height: 10 },
  ]);
  const v = doc.toNative();
  const y = createCrdtDoc({ clientId: 5 });
  const { snap } = vcadToCrdt(A, y, v);
  assert.equal(Object.keys(snap.blobs).length, 1, 'aynı resim tek blob');
  assert.equal(referencedBlobs(snap).size, 1);
  assert.deepEqual(unreferencedBlobs(snap), []);
  const y2 = createCrdtDoc({ clientId: 6 });
  A.applyUpdate(y2, A.encodeState(y));
  const back = crdtToVcad(A, y2).vcad;
  assert.equal(back.entities[0].dataUrl, img);
  assert.deepEqual(canonicalVcad(back), canonicalVcad(v));
  // kurcalanmış blob: alan düşer, rapor edilir (yanlış veri sessizce kabul edilmez)
  const s2 = readSnapshot(A, y2);
  const k = Object.keys(s2.blobs)[0];
  s2.blobs[k] = s2.blobs[k].slice(); s2.blobs[k][100] ^= 1;
  const { vcad, report } = snapshotToVcad(s2);
  assert.deepEqual(report.missingBlobs, [k]);
  assert.equal(vcad.entities[0].dataUrl, undefined);
});

// ------------------------------------------------------------------ sanal eşler

/** n eş; her biri kendi CRDT belgesi. Güncellemeler kuyruğa düşer, rastgele sırayla (tekrarlı) teslim edilir. */
function makePeers(n, base) {
  const peers = [];
  for (let i = 0; i < n; i++) {
    const y = createCrdtDoc({ clientId: 100 + i });
    const p = { y, inbox: [] };
    A.onUpdate(y, (u, origin) => { if (origin !== 'remote') for (const q of peers) if (q !== p) q.inbox.push(u); });
    peers.push(p);
  }
  if (base) for (const p of peers) A.applyUpdate(p.y, base);
  return peers;
}
function deliver(peers, r, all = false) {
  for (const p of peers) {
    if (!p.inbox.length) continue;
    // karışık sıra + ara sıra yineleme (aktarım katmanı yeniden gönderebilir): CRDT sıradan ve tekrardan etkilenmemeli
    const take = all ? p.inbox.length : Math.floor(r() * (p.inbox.length + 1));
    const batch = p.inbox.splice(0, take);
    for (let i = batch.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [batch[i], batch[j]] = [batch[j], batch[i]]; }
    for (const u of batch) { A.applyUpdate(p.y, u); if (r() < 0.1) A.applyUpdate(p.y, u); }
  }
}
const sortedEntities = (y) => {
  const coll = A.root(y, 'entities');
  return A.keys(coll).map((k) => [k, A.fields(A.record(coll, k)).k]).sort((a, b) => compareOrder(a[1], a[0], b[1], b[0]));
};

/** Eş üzerinde rastgele model işlemi (binding'in yazacağı biçimde: kayıt/alan yazımı) */
function randomOp(p, r, seq) {
  const ents = A.root(p.y, 'entities');
  const keys = A.keys(ents);
  const pick = () => keys[Math.floor(r() * keys.length)];
  const op = r();
  A.transact(p.y, () => {
    if (op < 0.3 || keys.length < 3) {
      const order = sortedEntities(p.y), j = Math.floor(r() * (order.length + 1));
      let k;
      try { k = keyBetween(order[j - 1]?.[1] ?? null, order[j]?.[1] ?? null); } catch { k = keyBetween(order.at(-1)?.[1] ?? null, null); }
      const uid = 'p' + A.clientId(p.y) + 'n' + seq;
      A.putRecord(ents, uid, { k, sp: '', ...entityGroups({ type: 'LWPOLYLINE', layer: 'L' + Math.floor(r() * 3), flag: 0, vertices: [{ x: r(), y: r() }, { x: r(), y: r() }, { x: r(), y: r() }] }) });
    } else if (op < 0.45) {
      A.remove(ents, pick());
    } else if (op < 0.65) {
      const rec = A.record(ents, pick());
      const g = JSON.parse(JSON.stringify(A.getField(rec, 'g')));
      if (g.vertices) g.vertices[Math.floor(r() * g.vertices.length)] = { x: r() * 100, y: r() * 100 };
      A.setField(rec, 'g', g);
    } else if (op < 0.8) {
      A.setField(A.record(ents, pick()), 's', { layer: 'L' + Math.floor(r() * 3), colorIndex: 1 + Math.floor(r() * 7) });
    } else if (op < 0.9) {
      const order = sortedEntities(p.y), j = Math.floor(r() * order.length);
      let k; try { k = keyBetween(null, order[0][1]); } catch { k = keyBetween(order.at(-1)[1], null); }
      A.setField(A.record(ents, order[j][0]), 'k', k);
    } else {
      const lay = A.root(p.y, 'layers');
      A.putRecord(lay, 'lay' + A.clientId(p.y) + '_' + seq, { k: 'a' + Math.floor(r() * 9 + 1), n: 'K' + seq, p: { color: '#ff0000' } });
    }
  }, 'local');
}

for (const n of [2, 3]) {
  test(`yakınsama: ${n} sanal eş, rastgele işlem dizisi, karışık/yinelenen teslim`, () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const r = rng(seed * 31 + n);
      const origin = createCrdtDoc({ clientId: 99 });
      const doc = new CadDocument();
      doc.addEntities('e', Array.from({ length: 20 }, (_, i) => ({ type: 'LINE', layer: '0', startPoint: { x: i, y: 0 }, endPoint: { x: i, y: 1 } })));
      vcadToCrdt(A, origin, doc.toNative());
      const peers = makePeers(n, A.encodeState(origin));
      for (let step = 0; step < 150; step++) {
        randomOp(peers[Math.floor(r() * n)], r, step);
        if (r() < 0.3) deliver(peers, r);
      }
      deliver(peers, r, true);
      const snaps = peers.map((p) => canonicalJson({ ...readSnapshot(A, p.y), blobs: Object.keys(readSnapshot(A, p.y).blobs).sort() }));
      for (let i = 1; i < n; i++) assert.equal(snaps[i], snaps[0], `seed ${seed}: eş ${i} yakınsamadı`);
      const orders = peers.map((p) => sortedEntities(p.y).map(([k]) => k).join());
      for (let i = 1; i < n; i++) assert.equal(orders[i], orders[0], 'çizim sırası aynı');
      // vcad'e dönüş de aynı ve geçerli
      const vs = peers.map((p) => JSON.stringify(canonicalVcad(crdtToVcad(A, p.y).vcad)));
      for (let i = 1; i < n; i++) assert.equal(vs[i], vs[0]);
      const d = new CadDocument(); d.loadNative(JSON.parse(vs[0]), 'x');
      assert.equal(d.items.size, A.size(A.root(peers[0].y, 'entities')));
    }
  });
}

test('alan grubu kuralı: iki eş aynı polyline\'ın farklı köşelerini değiştirir → geometri bir eşinki, asla karışmaz', () => {
  const base = { type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] };
  for (const [ca, cb] of [[1, 2], [2, 1], [7, 3], [1000, 999999]]) {
    const y0 = createCrdtDoc({ clientId: 1 });
    A.transact(y0, () => A.putRecord(A.root(y0, 'entities'), 'pl', { k: 'a0', sp: '', ...entityGroups(base) }));
    const ya = createCrdtDoc({ clientId: ca }), yb = createCrdtDoc({ clientId: cb });
    A.applyUpdate(ya, A.encodeState(y0)); A.applyUpdate(yb, A.encodeState(y0));
    const edit = (y, i, pt) => {
      const rec = A.record(A.root(y, 'entities'), 'pl');
      const g = JSON.parse(JSON.stringify(A.getField(rec, 'g')));
      g.vertices[i] = pt;
      A.transact(y, () => A.setField(rec, 'g', g));
      return g;
    };
    const gA = edit(ya, 0, { x: -5, y: -5 }), gB = edit(yb, 2, { x: 50, y: 50 });
    // B ayrıca rengi değiştirir: farklı grup → ikisi de korunur
    A.transact(yb, () => A.setField(A.record(A.root(yb, 'entities'), 'pl'), 's', { layer: '0', colorIndex: 1 }));
    const ua = A.encodeState(ya), ub = A.encodeState(yb);
    A.applyUpdate(ya, ub); A.applyUpdate(yb, ua);
    const ga = A.getField(A.record(A.root(ya, 'entities'), 'pl'), 'g'), gb = A.getField(A.record(A.root(yb, 'entities'), 'pl'), 'g');
    assert.deepEqual(ga, gb, 'yakınsar');
    const isA = JSON.stringify(ga) === JSON.stringify(gA), isB = JSON.stringify(ga) === JSON.stringify(gB);
    assert.ok(isA !== isB, 'geometri tam olarak bir eşinki olmalı (karışım yok): ' + JSON.stringify(ga.vertices));
    assert.deepEqual(A.getField(A.record(A.root(ya, 'entities'), 'pl'), 's'), { layer: '0', colorIndex: 1 }, 'farklı alan grubu birleşir');
  }
});

test('eşzamanlı silme düzenlemeyi yener; eşzamanlı aynı adlı katman raporlanır; silinen paftanın nesnesi kaybolmaz', () => {
  const doc = new CadDocument();
  doc.addEntities('e', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }]);
  doc.layouts.push({ name: 'P1', tab: 1, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0 }, radius: 1 }], viewports: [] });
  const v = doc.toNative();
  const uid = v.entities[0].uid, puid = v.layouts[0].entities[0].uid;
  const y0 = createCrdtDoc({ clientId: 1 }); vcadToCrdt(A, y0, v);
  const ya = createCrdtDoc({ clientId: 2 }), yb = createCrdtDoc({ clientId: 3 });
  A.applyUpdate(ya, A.encodeState(y0)); A.applyUpdate(yb, A.encodeState(y0));
  A.transact(ya, () => { A.remove(A.root(ya, 'entities'), uid); A.remove(A.root(ya, 'layouts'), 'P1'); A.putRecord(A.root(ya, 'layers'), 'la', { k: 'a5', n: 'ORTAK', p: { color: '#ff0000' } }); });
  A.transact(yb, () => {
    A.setField(A.record(A.root(yb, 'entities'), uid), 'g', { startPoint: { x: 9, y: 9 }, endPoint: { x: 1, y: 0 } });
    A.putRecord(A.root(yb, 'layers'), 'lb', { k: 'a6', n: 'ORTAK', p: { color: '#00ff00' } });
  });
  const ua = A.encodeState(ya), ub = A.encodeState(yb);
  A.applyUpdate(ya, ub); A.applyUpdate(yb, ua);
  for (const y of [ya, yb]) {
    assert.equal(A.record(A.root(y, 'entities'), uid), undefined, 'silme kazanır');
    const { vcad, report } = crdtToVcad(A, y);
    assert.deepEqual(report.duplicateLayers, ['lb']);
    assert.equal(vcad.layers.filter((L) => L.name === 'ORTAK').length, 1);
    assert.deepEqual(report.orphanEntities, [puid]);
    assert.equal(vcad.layouts.find((L) => L.name === 'P1').entities[0].uid, puid, 'pafta yeniden kurulur');
  }
});

test('adaptör: bozuk güncelleme reddedilir, belge değişmez; yeni model sürümü reddedilir; gözlem olayları', () => {
  assert.equal(CRDT_ENGINE, 'yjs-13');
  const y = createCrdtDoc({ clientId: 4 });
  const doc = new CadDocument();
  doc.addEntities('e', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } }]);
  vcadToCrdt(A, y, doc.toNative());
  const before = JSON.stringify(readSnapshot(A, y));
  assert.throws(() => A.applyUpdate(y, new Uint8Array([255, 255, 255, 255, 1, 2, 3])), /geçersiz güncelleme/);
  assert.throws(() => A.applyUpdate(y, 'metin'), TypeError);
  assert.equal(JSON.stringify(readSnapshot(A, y)), before);
  // gözlem: kayıt ekleme ve alan güncelleme ayrı ayrı bildirilir
  const seen = [];
  const off = A.observe(y, ROOTS, (ch, origin) => seen.push({ ch, origin }));
  const uid = Object.keys(readSnapshot(A, y).entities)[0];
  A.transact(y, () => A.setField(A.record(A.root(y, 'entities'), uid), 's', { layer: '0', colorIndex: 2 }), 'test');
  A.transact(y, () => A.putRecord(A.root(y, 'entities'), 'yeni', { k: 'b00', sp: '', t: 'POINT', g: { position: { x: 0, y: 0 } } }));
  off();
  assert.deepEqual(seen[0], { ch: [{ coll: 'entities', key: uid, action: 'update', fields: ['s'] }], origin: 'test' });
  assert.deepEqual(seen[1].ch, [{ coll: 'entities', key: 'yeni', action: 'add' }]);
  // aynı değeri yeniden yazmak güncelleme üretmez (gereksiz ağ trafiği / LWW ezmesi yok)
  let n = 0; const off2 = A.onUpdate(y, () => n++);
  writeSnapshot(A, y, readSnapshot(A, y));
  off2();
  assert.equal(n, 0);
  A.transact(y, () => A.setField(A.root(y, 'meta'), 'schema', MODEL_SCHEMA + 1));
  assert.throws(() => readSnapshot(A, y), /model sürümü/);
});

test('fark yazımı: değişmeyen nesneler yeniden yazılmaz, silinenler silinir', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('e', Array.from({ length: 50 }, (_, i) => ({ type: 'CIRCLE', layer: '0', center: { x: i, y: 0 }, radius: 1 })));
  const y = createCrdtDoc({ clientId: 8 });
  const first = vcadToCrdt(A, y, doc.toNative());
  const records = ['layers', 'ltypes', 'styles', 'blocks', 'layouts', 'entities', 'constraints', 'groups', 'ext'].reduce((s, c) => s + Object.keys(first.snap[c]).length, 0);
  assert.deepEqual(first.stats, { put: records, patched: 0, removed: 0, repairedBlobs: 0 });
  doc.transformIds('taşı', [ids[3]], [1, 0, 0, 1, 5, 5]);
  doc.deleteIds('sil', [ids[7]]);
  const updates = [];
  const off = A.onUpdate(y, (u) => updates.push(u));
  const second = vcadToCrdt(A, y, doc.toNative());
  off();
  assert.deepEqual(second.stats, { put: 0, patched: 1, removed: 1, repairedBlobs: 0 });
  assert.equal(updates.length, 1, 'tek işlem → tek güncelleme');
  assert.ok(updates[0].length < 300, 'yalnız değişen alan gönderilir: ' + updates[0].length + ' bayt');
});

// ------------------------------------------------------------------ 100 bin nesne ölçümü

test('ölçüm: 100 000 nesne — kodlama süresi ve bayt bütçesi', () => {
  const N = 100000;
  const layers = Array.from({ length: 20 }, (_, i) => ({ name: 'K' + i, color: '#ff0000', off: false, frozen: false, locked: false, uid: 'lay' + String(i).padStart(22, '0') }));
  const entities = [];
  for (let i = 0; i < N; i++) {
    const uid = 'e' + String(i).padStart(24, '0'), layer = 'K' + (i % 20);
    switch (i % 4) {
      case 0: entities.push({ uid, type: 'LINE', layer, colorIndex: 256, startPoint: { x: i, y: i * 0.5, z: 0 }, endPoint: { x: i + 10.25, y: i * 0.5 + 3.125, z: 0 } }); break;
      case 1: entities.push({ uid, type: 'CIRCLE', layer, center: { x: i * 1.1, y: 7.3, z: 0 }, radius: 2.5 }); break;
      case 2: entities.push({ uid, type: 'LWPOLYLINE', layer, flag: 0, vertices: [{ x: i, y: 0, bulge: 0 }, { x: i + 1.5, y: 2, bulge: 0 }, { x: i + 3, y: 0.7, bulge: 0 }, { x: i + 4, y: 4, bulge: 0 }] }); break;
      default: entities.push({ uid, type: 'TEXT', layer, startPoint: { x: i, y: -5, z: 0 }, textHeight: 2.5, text: 'Devre S-' + i, rotation: 0 });
    }
  }
  const v = { format: 'voltcad', version: 2, uid: 'doc000000000000000000000001', units: 4, ltscale: 1, header: { INSUNITS: 4 }, layers, ltypes: [], textStyles: [],
    psltscale: 1, blocks: [], entities, constraints: [], idMap: entities.map((_, i) => i + 1), groups: [], layouts: [], docExt: {} };
  const json = JSON.stringify(v).length;
  let t = performance.now();
  const snap = vcadToSnapshot(v);
  const tSnap = performance.now() - t; t = performance.now();
  const y = createCrdtDoc({ clientId: 1 });
  writeSnapshot(A, y, snap, { owned: true });
  const tWrite = performance.now() - t; t = performance.now();
  const update = A.encodeState(y);
  const tEncode = performance.now() - t; t = performance.now();
  const y2 = createCrdtDoc({ clientId: 2 });
  A.applyUpdate(y2, update);
  const tApply = performance.now() - t; t = performance.now();
  const back = crdtToVcad(A, y2).vcad;
  const tRead = performance.now() - t;
  assert.equal(back.entities.length, N);
  assert.deepEqual(back.entities[N - 1], entities[N - 1]);
  const total = tSnap + tWrite + tEncode;
  console.log(`100k: JSON ${(json / 1e6).toFixed(2)} MB, CRDT ${(update.length / 1e6).toFixed(2)} MB (${(update.length / N).toFixed(0)} B/nesne, ×${(update.length / json).toFixed(2)}); ` +
    `snapshot ${tSnap.toFixed(0)} ms, yazım ${tWrite.toFixed(0)} ms, kodlama ${tEncode.toFixed(0)} ms, uygulama ${tApply.toFixed(0)} ms, okuma ${tRead.toFixed(0)} ms`);
  // bütçe (docs/features/collab-model.md "ölçülen sınırlar"): bayt ≤ 1.5 × JSON, tam kodlama ≤ 15 s (CI çarpanıyla)
  assert.ok(update.length <= 1.5 * json, 'bayt bütçesi');
  assert.ok(total <= budget(15000), 'kodlama süresi bütçesi: ' + total.toFixed(0));
  assert.ok(tApply + tRead <= budget(15000), 'çözme süresi bütçesi');
});

// ------------------------------------------------------------------ inceleme düzeltmeleri: farklı eklenti kümeleri,
// kısıt kimliği, yerel birleşim, nesne alanı ad alanı, blob onarımı, gerçek yazım yolu üzerinden yakınsama

const lineDoc = (n = 2) => {
  const doc = new CadDocument();
  doc.addEntities('e', Array.from({ length: n }, (_, i) => ({ type: 'LINE', layer: '0', startPoint: { x: i, y: 0 }, endPoint: { x: i, y: 10 } })));
  return doc;
};
const sync = (...ys) => { const us = ys.map((y) => A.encodeState(y)); for (const y of ys) for (const u of us) A.applyUpdate(y, u); };
const peerOf = (y0, clientId) => { const y = createCrdtDoc({ clientId }); A.applyUpdate(y, A.encodeState(y0)); return y; };

test('farklı eklenti kümeleri: alanı kaydetmeyen eş başkasının eklenti verisini silmez, geometriye karıştırmaz', () => {
  const FA = [{ key: 'boq' }, { key: '_circuit', scope: 'entity' }];
  const vA = lineDoc().toNative();
  vA.docExt = { boq: { x: 1 } };
  vA.entities[0]._circuit = 'S1';
  const uid = vA.entities[0].uid;
  const ya = createCrdtDoc({ clientId: 1 });
  vcadToCrdt(A, ya, vA, { fields: FA });
  const yb = peerOf(ya, 2);
  // B'de eklenti yok: CadDocument.toNative kayıtsız docExt'i yazmaz, nesne özelliği (_circuit) ise nesnede kalır
  const vb = crdtToVcad(A, yb).vcad;
  delete vb.docExt.boq;
  assert.equal(vb.entities[0]._circuit, 'S1');
  vb.entities[0].endPoint = { x: 9, y: 9 };
  vcadToCrdt(A, yb, vb);
  // B'nin _circuit'i hiç taşımayan bir nesnesi de 'f:' alanını düşürmemeli
  const vb2 = crdtToVcad(A, yb).vcad;
  delete vb2.entities[0]._circuit;
  vcadToCrdt(A, yb, vb2);
  sync(ya, yb);
  for (const y of [ya, yb]) {
    assert.deepEqual(A.keys(A.root(y, 'ext')), ['doc:boq'], 'BOQ verisi herkeste kalır');
    const rec = A.fields(A.record(A.root(y, 'entities'), uid));
    assert.equal(rec['f:_circuit'], 'S1', "eklenti alanı 'f:' grubunda kalır");
    assert.equal(rec.g._circuit, undefined, 'geometri grubuna karışmaz');
    assert.deepEqual(rec.g.endPoint, { x: 9, y: 9 }, 'B\'nin geometri düzenlemesi geçer');
    const v = crdtToVcad(A, y, { fields: FA }).vcad;
    assert.deepEqual(v.docExt.boq, { x: 1 });
    assert.equal(v.entities[0]._circuit, 'S1');
  }
  // alanı KAYDEDEN eş silebilir
  const vA2 = crdtToVcad(A, ya, { fields: FA }).vcad;
  delete vA2.docExt.boq; delete vA2.entities[0]._circuit;
  vcadToCrdt(A, ya, vA2, { fields: FA });
  sync(ya, yb);
  for (const y of [ya, yb]) {
    assert.deepEqual(A.keys(A.root(y, 'ext')), []);
    assert.equal(A.fields(A.record(A.root(y, 'entities'), uid))['f:_circuit'], undefined);
  }
});

test('kısıt kimliği: iki eş aynı kısıtın değerini aynı anda değiştirir → tek kısıt, değer bir eşinki', () => {
  for (const [ca, cb] of [[1, 2], [2, 1]]) {
    const doc = lineDoc();
    const v = doc.toNative();
    v.constraints = [{ id: 1, type: 'distance', a: { id: v.idMap[0], k: 'p0' }, b: { id: v.idMap[0], k: 'p1' }, value: 10, expr: 'L' }];
    const y0 = createCrdtDoc({ clientId: 9 });
    vcadToCrdt(A, y0, v);
    const ya = peerOf(y0, ca), yb = peerOf(y0, cb);
    const edit = (y, value) => {
      const w = crdtToVcad(A, y).vcad;
      w.constraints[0].value = value; delete w.constraints[0].expr;
      return vcadToCrdt(A, y, w).stats;
    };
    assert.deepEqual(edit(ya, 20), { put: 0, patched: 1, removed: 0, repairedBlobs: 0 }, 'değer düzenlemesi aynı kaydın alanıdır');
    edit(yb, 30);
    sync(ya, yb);
    const ra = crdtToVcad(A, ya).vcad.constraints, rb = crdtToVcad(A, yb).vcad.constraints;
    assert.equal(ra.length, 1, 'iki çelişkili kısıt oluşmaz');
    assert.deepEqual(ra, rb);
    assert.ok([20, 30].includes(ra[0].value));
    assert.equal(ra[0].expr, undefined);
  }
  // eski biçimli kayıt (tüm gövde 'c' içinde) okunmaya devam eder
  const y = createCrdtDoc({ clientId: 3 });
  const v = lineDoc().toNative();
  vcadToCrdt(A, y, v);
  A.transact(y, () => A.putRecord(A.root(y, 'constraints'), 'heski', { k: 'a0', c: { id: 7, type: 'horizontal', a: { uid: v.entities[0].uid, k: 'p0' }, b: { uid: v.entities[0].uid, k: 'p1' }, value: 0 } }));
  const back = crdtToVcad(A, y).vcad.constraints;
  assert.deepEqual(back, [{ id: 7, type: 'horizontal', a: { k: 'p0', id: 0 }, b: { k: 'p1', id: 0 }, value: 0 }]);
});

test('yerel birleşim: başka eşin sildiği senkronize alan yerel kopyadan geri dirilmez', () => {
  const F = [{ key: 'boq' }, { key: 'panels', scope: 'project' }];
  const vc = lineDoc().toNative({ panels: [1] });
  vc.docExt = { boq: { x: 1 } };
  const yc = createCrdtDoc({ clientId: 1 });
  vcadToCrdt(A, yc, vc, { fields: F });
  const yd = peerOf(yc, 2);
  const dLocal = crdtToVcad(A, yd, { fields: F }).vcad;
  dLocal.docExt.lighting = { lux: 300 }; // kayıtsız yerel veri
  assert.deepEqual(dLocal.docExt.boq, { x: 1 });
  const vc2 = crdtToVcad(A, yc, { fields: F }).vcad;
  delete vc2.docExt.boq; delete vc2.panels;
  vcadToCrdt(A, yc, vc2, { fields: F });
  sync(yc, yd);
  const merged = crdtToVcad(A, yd, { local: dLocal, fields: F }).vcad;
  assert.deepEqual(merged.docExt, { lighting: { lux: 300 } }, 'boq silinmiş kalır, kayıtsız yerel veri korunur');
  assert.equal(merged.panels, undefined);
  // D bunu geri yazınca silme kalıcıdır
  vcadToCrdt(A, yd, merged, { fields: F });
  sync(yc, yd);
  assert.deepEqual(A.keys(A.root(yc, 'ext')), []);
});

test('nesne alanı yalnız eklenti ad alanında; geometri anahtarı kaydedilemez, CRDT\'den gelen sahte f: alanı yok sayılır', () => {
  for (const key of ['vertices', 'start', 'points', 'startPoint', 'radius', 'closed', '_xf', '_ml', '_native'])
    assert.throws(() => registerCollabField({ key, scope: 'entity' }), /yerleşik|ad alanında/, key);
  for (const key of ['_circuit', 'boq.cost']) { const off = registerCollabField({ key, scope: 'entity' }); off(); }
  assert.throws(() => normalizeCollabField({ key: 'vertices', scope: 'entity' }), /ad alanında/);
  // kötü niyetli/bozuk eş geometriyi 'f:vertices' ile bölmeye çalışır
  const v = { ...lineDoc(1).toNative() };
  v.entities = [{ uid: 'pl0000000000000000000001', type: 'LWPOLYLINE', layer: '0', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }];
  v.idMap = [0];
  const y = createCrdtDoc({ clientId: 5 });
  vcadToCrdt(A, y, v);
  A.transact(y, () => A.setField(A.record(A.root(y, 'entities'), 'pl0000000000000000000001'), 'f:vertices', [{ x: 99, y: 99 }]));
  const back = crdtToVcad(A, y).vcad;
  assert.deepEqual(back.entities[0].vertices, v.entities[0].vertices, 'geometri g grubundan gelir');
  vcadToCrdt(A, y, back);
  assert.equal(A.fields(A.record(A.root(y, 'entities'), 'pl0000000000000000000001'))['f:vertices'], undefined, 'geçersiz f: alanı korunmaz');
});

test('blob onarımı: kurcalanmış blobu dürüst eş onarır; blobu okuyamayan eşin geri yazımı veriyi silmez', () => {
  const doc = new CadDocument();
  const img = 'data:image/png;base64,' + 'QUJD'.repeat(30000);
  doc.addEntities('e', [{ type: 'IMAGE', layer: '0', insertionPoint: { x: 0, y: 0 }, dataUrl: img, width: 10, height: 10 }]);
  const v = doc.toNative();
  const yh = createCrdtDoc({ clientId: 1 });
  const { snap } = vcadToCrdt(A, yh, v);
  const key = Object.keys(snap.blobs)[0];
  const ym = peerOf(yh, 2), yc = peerOf(yh, 3);
  // kötü niyetli eş aynı anahtara başka bayt yazar (Y.Map son yazan kazanır)
  A.transact(ym, () => A.putBinary(A.root(ym, 'blobs'), key, new Uint8Array([1, 2, 3])));
  A.applyUpdate(yc, A.encodeState(ym));
  const read = crdtToVcad(A, yc);
  assert.deepEqual(read.report.missingBlobs, [key]);
  assert.equal(read.vcad.entities[0].dataUrl, undefined);
  // C resmi taşır ve geri yazar: okuyamadığı dataUrl başvurusu korunmalı
  read.vcad.entities[0].insertionPoint = { x: 5, y: 5 };
  vcadToCrdt(A, yc, read.vcad);
  assert.ok(isBlobRef(A.fields(A.record(A.root(yc, 'entities'), v.entities[0].uid)).g.dataUrl), 'başvuru korunur');
  sync(yh, ym, yc);
  // dürüst eş (bellekteki nesne dataUrl'yi taşır; C'nin taşıması uygulanmış) bir sonraki yazımında blobu onarır
  const vh = JSON.parse(JSON.stringify(v));
  vh.entities[0].insertionPoint = { x: 5, y: 5 };
  assert.equal(vcadToCrdt(A, yh, vh).stats.repairedBlobs, 1);
  assert.equal(vcadToCrdt(A, yh, vh).stats.repairedBlobs, 0, 'onarılmış blob yeniden yazılmaz');
  sync(yh, ym, yc);
  for (const y of [yh, ym, yc]) {
    const { vcad, report } = crdtToVcad(A, y);
    assert.deepEqual(report.missingBlobs, []);
    assert.equal(vcad.entities[0].dataUrl, img);
    assert.deepEqual(vcad.entities[0].insertionPoint, { x: 5, y: 5 });
  }
});

for (const n of [2, 3]) {
  test(`yakınsama (gerçek yazım yolu): ${n} eş, her biri kendi vcad'i ve eklenti kümesiyle vcadToCrdt yazar`, () => {
    const FIELDS = [[{ key: 'boq' }, { key: '_circuit', scope: 'entity' }], [], [{ key: '_circuit', scope: 'entity' }]];
    for (const seed of [1, 2, 3, 4]) {
      const r = rng(seed * 101 + n);
      const doc = lineDoc(8);
      const v0 = doc.toNative();
      v0.docExt = { boq: { rev: 0 } };
      v0.entities.forEach((e, i) => { if (i % 2 === 0) e._circuit = 'S' + i; });
      const circuitUids = v0.entities.filter((e) => e._circuit).map((e) => e.uid);
      v0.constraints = v0.entities.slice(0, 6).map((e, i) => ({ id: i + 1, type: 'distance', a: { id: v0.idMap[i], k: 'p0' }, b: { id: v0.idMap[i], k: 'p1' }, value: 10 }));
      const origin = createCrdtDoc({ clientId: 99 });
      vcadToCrdt(A, origin, v0, { fields: FIELDS[0] });
      const peers = makePeers(n, A.encodeState(origin)).map((p, i) => ({ ...p, fields: FIELDS[i] }));
      const regDoc = (p, k) => p.fields.some((f) => (f.scope ?? 'doc') === 'doc' && f.key === k);
      const regEnt = (p) => p.fields.some((f) => f.scope === 'entity');
      for (let step = 0; step < 120; step++) {
        const p = peers[Math.floor(r() * n)];
        const v = crdtToVcad(A, p.y, { fields: p.fields }).vcad;
        for (const k of Object.keys(v.docExt)) if (!regDoc(p, k)) delete v.docExt[k]; // CadDocument.toNative kayıtsızı yazmaz
        const E = v.entities, op = r();
        const at = () => Math.floor(r() * E.length);
        if (op < 0.2 && E.length) { const e = E[at()]; e.startPoint = { x: r() * 100, y: r() * 100 }; } // taşı
        else if (op < 0.35 && E.length > 1) { // sırayı değiştir (idMap nesneyle birlikte)
          const i = at(), j = at();
          const [e] = E.splice(i, 1), [id] = v.idMap.splice(i, 1);
          E.splice(j, 0, e); v.idMap.splice(j, 0, id);
        } else if (op < 0.45 && E.length > 3) { const i = at(); E.splice(i, 1); v.idMap.splice(i, 1); } // sil
        else if (op < 0.55) { E.push({ uid: 'n' + seed + 'x' + step + 'p' + A.clientId(p.y), type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: r(), y: 1 } }); v.idMap.push(1000 + step); }
        else if (op < 0.75 && v.constraints.length) v.constraints[Math.floor(r() * v.constraints.length)].value = Math.round(r() * 1000); // kısıt değeri
        else if (op < 0.88 && regDoc(p, 'boq')) v.docExt.boq = { rev: step };
        else if (regEnt(p) && E.length) { const e = E.find((x) => x._circuit) || E[0]; e._circuit = 'S' + step; }
        vcadToCrdt(A, p.y, v, { fields: p.fields });
        if (r() < 0.4) deliver(peers, r);
      }
      deliver(peers, r, true);
      const snaps = peers.map((p) => canonicalJson(readSnapshot(A, p.y)));
      for (let i = 1; i < n; i++) assert.equal(snaps[i], snaps[0], `seed ${seed}: eş ${i} yakınsamadı`);
      const y = peers[0].y;
      assert.ok(A.has(A.root(y, 'ext'), 'doc:boq'), `seed ${seed}: eklenti verisi (boq) korunur`);
      const ents = A.root(y, 'entities');
      for (const u of circuitUids) {
        const rec = A.record(ents, u);
        if (!rec) continue; // silinmiş
        const f = A.fields(rec);
        assert.equal(typeof f['f:_circuit'], 'string', `seed ${seed}: ${u} _circuit 'f:' grubunda kalır`);
        assert.equal(f.g._circuit, undefined, `seed ${seed}: _circuit geometriye karışmaz`);
      }
      const { vcad } = crdtToVcad(A, y, { fields: FIELDS[0] });
      const ident = vcad.constraints.map((c) => canonicalJson({ type: c.type, a: c.a, b: c.b }));
      assert.equal(new Set(ident).size, ident.length, `seed ${seed}: kimlik başına tek kısıt`);
      const alive = new Set(vcad.entities.map((e) => e.uid));
      assert.equal(vcad.constraints.length, v0.entities.slice(0, 6).filter((e) => alive.has(e.uid)).length, `seed ${seed}: yaşayan her nesnenin tek kısıtı`);
      const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(vcad)), 'x');
      assert.equal(d.items.size, A.size(ents));
    }
  });
}
