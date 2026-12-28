// Yerel adlandırılmış sürümler (src/versions.js): anlık görüntü kaydet / listele / yükle / sil / adlandır ve
// geri yüklemenin YENİ bir değişiklik (tek geri alma adımı) olarak gidiş-dönüşü. Depo: bellek soyutlaması (histstore.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument, translate } from '../src/document.js';
import { memoryStore, canGzip } from '../src/histstore.js';
import {
  saveVersion, listVersions, loadVersion, deleteVersion, renameVersion, clearVersions, diffToOps, diffSets,
  defaultVersionName, checkVersionName, getVersionMeta,
} from '../src/versions.js';
import { applyOps } from '../src/ops.js';

const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 }, ...extra });
/** Karşılaştırılabilir durum: nesneler (sıra + UID), katmanlar, bloklar, değişkenler */
const state = (doc) => JSON.stringify({
  e: doc.order.map((id) => doc.items.get(id).e),
  l: [...doc.layers.values()].map((L) => ({ off: false, frozen: false, locked: false, ...L })).sort((a, b) => a.name.localeCompare(b.name)),
  b: [...doc.blocks.entries()].sort(), lt: doc.ltscale, u: doc.units,
});

function sample() {
  const doc = new CadDocument();
  doc.addLayer('E-PRIZ', '#ff7f00');
  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 2 }] });
  doc.addEntities('ilk', [
    line(0, 0), line(0, 20, { layer: 'E-PRIZ' }), { type: 'INSERT', layer: 'E-PRIZ', name: 'PRIZ', insertionPoint: { x: 50, y: 50, z: 0 } },
    { type: 'TEXT', layer: '0', startPoint: { x: 5, y: 5, z: 0 }, text: 'Pano A', textHeight: 2.5 },
  ]);
  doc.undoStack.length = 0;
  return doc;
}

import { planRest } from '../src/versionrest.js';

test('kaydet → listele → yükle gidiş-dönüşü (gzip, üst veri)', async () => {
  const store = memoryStore();
  const doc = sample();
  const native = doc.toNative({ app: 'VoltCAD' });
  const m = await saveVersion(store, native, { name: '  Proje onayı ', desc: 'müşteriye giden', user: 'ali', fileName: 'kat1.dxf', now: 5000 });
  assert.equal(m.name, 'Proje onayı');
  assert.equal(m.docKey, doc.uid);
  assert.equal(m.count, 4);
  assert.equal(m.enc, canGzip() ? 'gzip' : 'none');
  assert.ok(m.bytes > 0 && m.raw > 0);
  if (canGzip()) assert.ok(m.bytes < m.raw, 'sıkıştırıldı');
  const list = await listVersions(store, doc.uid);
  assert.deepEqual(list.map((x) => x.id), [m.id]);
  assert.equal((await listVersions(store, 'baska')).length, 0);
  const back = await loadVersion(store, m.id);
  assert.equal(back.format, 'voltcad');
  assert.deepEqual(back.entities.map((e) => e.uid), native.entities.map((e) => e.uid));
  assert.deepEqual(back.entities, JSON.parse(JSON.stringify(native.entities)));
});

test('liste yeniden eskiye; ad değiştirme, silme, belgeye ait tümünü silme', async () => {
  const store = memoryStore();
  const doc = sample();
  const n = doc.toNative();
  const a = await saveVersion(store, n, { name: 'A', now: 1000 });
  const b = await saveVersion(store, n, { name: 'B', now: 2000 });
  assert.deepEqual((await listVersions(store)).map((x) => x.name), ['B', 'A']);
  await renameVersion(store, a.id, 'A2', 'açıklama');
  assert.equal((await getVersionMeta(store, a.id)).name, 'A2');
  assert.equal((await getVersionMeta(store, a.id)).desc, 'açıklama');
  await deleteVersion(store, b.id);
  assert.deepEqual((await listVersions(store)).map((x) => x.name), ['A2']);
  await assert.rejects(loadVersion(store, b.id), /bulunamadı/);
  assert.equal(store.size('versions'), 2, 'yalnız A2 üst verisi + verisi kaldı');
  assert.equal(await clearVersions(store, doc.uid), 1);
  assert.equal(store.size('versions'), 0);
});

test('ad doğrulama ve varsayılan ad', async () => {
  assert.throws(() => checkVersionName('  '), /boş/);
  assert.throws(() => checkVersionName('x'.repeat(121)), /120/);
  assert.equal(defaultVersionName([]), 'Sürüm 1');
  assert.equal(defaultVersionName([{ name: 'Sürüm 2' }]), 'Sürüm 3');
  assert.equal(defaultVersionName([{ name: 'Sürüm 2' }, { name: 'Sürüm 3' }]), 'Sürüm 4');
  await assert.rejects(saveVersion(memoryStore(), { format: 'baska' }, { name: 'x' }), /Geçersiz/);
});

test('geri yükleme: fark işlemleri belgeyi sürüme döndürür; tek geri alma adımı; U ile geri', async () => {
  const store = memoryStore();
  const doc = sample();
  const m = await saveVersion(store, doc.toNative(), { name: 'v1' });
  const s1 = state(doc);
  // sürümden sonra: ekle, değiştir, sil, katman, blok, değişken, sıra
  const ids = [...doc.order];
  doc.addEntities('yeni', [line(100, 100, { layer: 'YENI-K' })]);
  doc.transformIds('taşı', [ids[0]], translate(7, 7));
  doc.deleteIds('sil', [ids[3]]);
  doc.layers.get('E-PRIZ').color = '#00ff00';
  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0)] });
  doc.ltscale = 3;
  doc.reorder([ids[2]], 'back');
  const s2 = state(doc);
  const steps = doc.undoStack.length;
  assert.notEqual(s2, s1);

  const native = await loadVersion(store, m.id);
  const sets = diffSets(doc, native);
  assert.equal(sets.added.size, 1);
  assert.equal(sets.changed.size, 1);
  assert.equal(sets.removed.size, 1);
  const { ops, stats } = diffToOps(doc, native);
  assert.deepEqual([stats.add, stats.mod, stats.del], [1, 1, 1]);
  assert.ok(stats.layers >= 1 && stats.blocks === 1 && stats.vars === 1 && stats.order);
  const r = applyOps(doc, ops, { label: 'Sürüme dön: v1' });
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(state(doc), s1, 'belge sürümle özdeş (UID, sıra, katman, blok, LTSCALE)');
  assert.ok(!doc.layers.has('YENI-K'), 'sonradan eklenen boş katman kaldırıldı');
  assert.equal(doc.undoStack.length, steps + 1, 'tek adım');
  assert.equal(doc.undoStack.at(-1).label, 'Sürüme dön: v1');
  assert.equal(doc.undo(), 'Sürüme dön: v1');
  assert.equal(state(doc), s2, 'geri al: geri yükleme öncesi duruma döner');
  doc.redo();
  assert.equal(state(doc), s1);
  // ikinci kez: fark yok
  const again = diffToOps(doc, native);
  assert.equal(again.ops.filter((o) => !(o.op === 'layer' && o.delete)).length, 0, 'zaten aynı');
  assert.equal(applyOps(doc, again.ops).noop, true);
});

test('başka bir belgeye uygulama: UID eşleşmez, tüm nesneler değişir ama yine tek adım', async () => {
  const store = memoryStore();
  const a = sample();
  const m = await saveVersion(store, a.toNative(), { name: 'A' });
  const b = new CadDocument();
  b.addEntities('b', [line(1, 1), line(2, 2)]);
  const { ops, stats } = diffToOps(b, await loadVersion(store, m.id));
  assert.deepEqual([stats.add, stats.del], [4, 2]);
  const r = applyOps(b, ops);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.equal(JSON.stringify(b.order.map((id) => b.items.get(id).e)), JSON.stringify(a.order.map((id) => a.items.get(id).e)));
});

test('nesne dışı bölümler: farklı olan adıyla bildirilir, sürümdeki hâline döner ve adımla geri alınır', () => {
  const doc = sample();
  const n = JSON.parse(JSON.stringify(doc.toNative()));
  assert.deepEqual(planRest(doc, n).parts, []);
  n.layouts = [{ name: 'A1', entities: [], viewports: [] }];
  n.constraints = [{ id: 1, type: 'horizontal', a: { id: n.idMap[0] } }];
  const r = planRest(doc, n);
  assert.deepEqual([r.parts, r.left], [['paftalar', 'kısıtlamalar'], []]);
  assert.deepEqual(r.commit(null, 'Sürüme dön'), []);
  assert.equal(doc.layouts[0].name, 'A1'); assert.equal(doc.constraints[0].a.id, doc.order[0]);
  doc.undo(); assert.deepEqual([doc.layouts.length, doc.constraints.length], [0, 0]);
  doc.redo(); assert.deepEqual(planRest(doc, n).parts, []);
});

// ---- inceleme düzeltmeleri (d2/journal-fix)
test('geri yükleme: PURGE ile silinmiş anonim ölçü bloğu (*D1) ve dış başvuru katmanı (XR|DUVAR) geri gelir', async () => {
  const { purgeInfo } = await import('../src/modify.js');
  const doc = new CadDocument();
  doc.addLayer('XR|DUVAR', '#808080');
  doc.blocks.set('*D1', { name: '*D1', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0)] });
  doc.addEntities('ilk', [{ type: 'DIMENSION', layer: '0', name: '*D1' }, line(0, 5, { layer: 'XR|DUVAR' })]);
  doc.undoStack.length = 0;
  const native = JSON.parse(JSON.stringify(doc.toNative({ app: 'VoltCAD' }))); // toNative katman / blok UID'lerini de atar
  const before = state(doc);
  // ölçü ve duvar silinir, PURGE başvurulmayan blok / katmanı kaldırır
  assert.ok(applyOps(doc, doc.order.map((id) => ({ op: 'del', uid: doc.items.get(id).e.uid }))).ok);
  const p = purgeInfo(doc);
  assert.ok(p.blocks.includes('*D1') && p.layers.includes('XR|DUVAR'));
  for (const b of p.blocks) doc.blocks.delete(b);
  for (const l of p.layers) doc.layers.delete(l);
  const r = applyOps(doc, diffToOps(doc, native).ops);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.equal(state(doc), before);
});

test('listVersionsFor: aynı dosya adlı (yeni docKey ile yeniden açılmış DWG) sürümler de listelenir', async () => {
  const { listVersionsFor, sameFileOtherKey } = await import('../src/versions.js');
  const store = memoryStore();
  const a = sample(), b = sample(), c = sample();
  const m1 = await saveVersion(store, a.toNative(), { name: 'v1', fileName: 'C:\\proje\\A.dwg', now: 1000 });
  await saveVersion(store, c.toNative(), { name: 'başka', fileName: 'B.dwg', now: 2000 });
  const mine = await saveVersion(store, b.toNative(), { name: 'v2', fileName: 'a.DWG', now: 3000 });
  const l = await listVersionsFor(store, b.uid, 'A.dwg');
  assert.deepEqual(l.map((m) => m.name), ['v2', 'v1']);
  assert.equal(sameFileOtherKey(m1, b.uid, 'A.dwg'), true);
  assert.equal(sameFileOtherKey(mine, b.uid, 'A.dwg'), false);
  assert.deepEqual((await listVersionsFor(store, b.uid, '')).map((m) => m.name), ['v2']);
});
