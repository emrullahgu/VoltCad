// İşlem günlüğü (src/journal.js) ve depo / gzip (src/histstore.js): kayıt, geri al / yinele, yeniden oynatma,
// halka arabellek, kalıcılık (bellek deposu), kırpma ve eklenti tümleşimi (src/ext/journal.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument, translate } from '../src/document.js';
import { Journal, stepToOps, entryText, exportJournal } from '../src/journal.js';
import { memoryStore, encodeText, decodeText, canGzip, safeJson } from '../src/histstore.js';
import { applyOps } from '../src/ops.js';
import { registerCommitHook, setHost } from '../src/ext-api.js';
import { undoBegin, undoEnd } from '../src/undomem.js';

const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 }, ...extra });
const state = (doc) => JSON.stringify(doc.order.map((id) => doc.items.get(id).e));
const manual = () => { const q = []; return { setTimer: (fn) => { q.push(fn); return q.length; }, clearTimer: () => {}, run: () => { while (q.length) q.shift()(); } }; };

/** Belgeye bağlı günlük: kanca ile kayıt */
function attach(doc, j, docKey = 'D1') {
  return registerCommitHook(({ doc: d, kind, op }) => { if (d === doc) j.record({ kind, op, docKey, cmd: 'TEST' }); });
}

test('stepToOps: commit, geri al (ters sıra) ve birleşik adım', () => {
  const doc = new CadDocument();
  doc.addEntities('a', [line(0, 0), line(0, 10)]);
  const op = doc.undoStack[0];
  const f = stepToOps(op, 'after');
  assert.deepEqual(f.counts, { add: 2, mod: 0, del: 0, other: 0 });
  assert.equal(f.ops[0].op, 'add');
  assert.equal(f.ops[0].uid, op.changes[0].after.uid);
  const b = stepToOps(op, 'before');
  assert.deepEqual(b.ops.map((o) => o.op), ['del', 'del']);
  assert.equal(b.ops[0].uid, op.changes[1].after.uid, 'geri alma ters sırada');
  undoBegin(doc);
  doc.addEntities('b', [line(5, 5)]);
  doc.transformIds('taşı', [doc.order[0]], translate(1, 0));
  const g = undoEnd(doc);
  const c = stepToOps(g, 'after');
  assert.deepEqual(c.ops.map((o) => o.op), ['add', 'mod'], 'grup düzleştirildi');
  const t = stepToOps(op, 'after', 1);
  assert.equal(t.ops.length, 1); assert.equal(t.truncated, true); assert.equal(t.counts.add, 2, 'sayım tam');
});

test('her commit / geri al / yinele bir girdi; zaman, kullanıcı, komut, alan', () => {
  let now = 1000;
  const j = new Journal({ now: () => now++, user: 'ayse' });
  const doc = new CadDocument();
  const off = attach(doc, j);
  doc.addEntities('Çizgi', [line(0, 0)]);
  doc.modifyIds('Renk', [doc.order[0]], (e) => { e.colorIndex = 1; });
  doc.deleteIds('Sil', [doc.order[0]]);
  doc.undo();
  doc.redo();
  off();
  const en = j.list();
  assert.deepEqual(en.map((e) => e.kind), ['commit', 'commit', 'commit', 'undo', 'redo']);
  assert.deepEqual(en.map((e) => e.label), ['Çizgi', 'Renk', 'Sil', 'Sil', 'Sil']);
  assert.ok(en.every((e) => e.user === 'ayse' && e.cmd === 'TEST' && e.docKey === 'D1' && e.space === 'model'));
  assert.deepEqual(en.map((e) => e.t), [1000, 1001, 1002, 1003, 1004]);
  assert.deepEqual(en[3].ops.map((o) => o.op), ['add'], 'geri alınan silme = ekleme');
  assert.equal(entryText(en[0]), 'Çizgi (+1)');
  assert.match(entryText(en[3]), /^Geri al: Sil/);
  assert.equal(en[1].seq + 1, en[2].seq);
});

test('günlük yeniden oynatılabilir: aynı işlemler boş belgede aynı sonucu (UID dahil) verir', () => {
  const j = new Journal();
  const doc = new CadDocument();
  const off = attach(doc, j);
  doc.addEntities('ekle', [line(0, 0), line(0, 20), line(0, 40)]);
  doc.transformIds('taşı', [doc.order[1]], translate(5, 5));
  doc.transformIds('kopyala', [doc.order[0]], translate(0, 100), true);
  doc.deleteIds('sil', [doc.order[2]]);
  doc.undo();
  doc.redo();
  applyOps(doc, [{ op: 'mod', uid: doc.items.get(doc.order[0]).e.uid, patch: { layer: 'K' } }], { cmd: 'API' });
  off();
  const replay = new CadDocument();
  for (const e of j.list()) {
    const r = applyOps(replay, e.ops);
    assert.equal(r.ok, true, `${e.label}: ${JSON.stringify(r.errors)}`);
  }
  assert.equal(state(replay), state(doc));
  assert.equal(j.list().at(-1).cmd, 'API', 'API işleminin komut adı kancadan gelir');
  assert.ok(replay.layers.has('K'));
});

test('ops.js katman / değişken işlemleri günlükte yer alır, geri alınca tersleri', () => {
  const j = new Journal();
  const doc = new CadDocument();
  const off = attach(doc, j);
  applyOps(doc, [{ op: 'layer', name: 'E-PANO', props: { color: '#ff00ff' } }, { op: 'setvar', name: 'LTSCALE', value: 4 }]);
  doc.undo();
  off();
  const [a, b] = j.list();
  assert.deepEqual(a.ops.map((o) => o.op).sort(), ['layer', 'setvar']);
  assert.ok(b.ops.some((o) => o.op === 'setvar' && o.value === 1), 'geri al: eski değer');
  assert.ok(b.ops.some((o) => o.op === 'layer' && o.delete), 'geri al: katman silinir');
});

test('halka arabellek ve kapatma (enabled=false)', () => {
  const j = new Journal({ limit: 5 });
  for (let i = 0; i < 12; i++) j.add({ label: 'n' + i, docKey: 'X' });
  assert.equal(j.list().length, 5);
  assert.equal(j.list()[0].label, 'n7');
  j.enabled = false;
  assert.equal(j.add({ label: 'yok' }), null);
  assert.equal(j.list().length, 5);
  assert.equal(j.list({ text: 'N11' }).length, 1, 'metin süzgeci büyük/küçük harf duyarsız');
});

test('kalıcılık: gecikmeli toplu yazım, gzip, yükleme, temizleme, budama', async () => {
  const store = memoryStore();
  const tm = manual();
  const j = new Journal({ store, setTimer: tm.setTimer, clearTimer: tm.clearTimer, flushCount: 1000, maxChunks: 3 });
  const doc = new CadDocument();
  const off = attach(doc, j, 'DOC-A');
  doc.addEntities('a', [line(0, 0)]);
  doc.addEntities('b', [line(0, 9)]);
  assert.equal(store.size('oplog'), 0, 'zamanlayıcı tetiklenmeden yazılmaz');
  tm.run();
  await j.writing;
  assert.equal(store.size('oplog'), 1, 'iki girdi tek parçada');
  const [rec] = await store.list('oplog', 'DOC-A/');
  assert.equal(rec.value.enc, canGzip() ? 'gzip' : 'none');
  assert.equal(rec.value.n, 2);
  for (let i = 0; i < 5; i++) { doc.addEntities('c' + i, [line(i, 50)]); await j.flush(); }
  off();
  assert.equal(store.size('oplog'), 3, 'belge başına en çok maxChunks parça (eskiler silindi)');
  const loaded = await j.loadPersisted('DOC-A');
  assert.deepEqual(loaded.map((e) => e.label), ['c2', 'c3', 'c4']);
  assert.equal(loaded[0].ops[0].entity.type, 'LINE');
  const h = await j.history('DOC-A');
  assert.equal(h.length, 7, 'bellek + kalıcı, yinelenenler bir kez');
  const j2 = new Journal({ store });
  assert.equal((await j2.history('DOC-A')).length, 3, 'yeni oturum kalıcı günlüğü okur');
  assert.equal(await j.clearPersisted('DOC-A'), 3);
  assert.equal(store.size('oplog'), 0);
  assert.equal(j.list({ docKey: 'DOC-A' }).length, 0);
});

test('yazma hatası: girdiler kaybolmaz, sonraki flush yeniden dener', async () => {
  const good = memoryStore();
  let fail = true;
  const store = { ...good, put: async (...a) => { if (fail) throw new Error('kota'); return good.put(...a); } };
  const j = new Journal({ store, setTimer: () => 0, clearTimer: () => {} });
  j.add({ label: 'x', docKey: 'K' });
  await j.flush();
  assert.equal(j.lastError?.message, 'kota');
  fail = false;
  await j.flush();
  assert.equal(j.lastError, null);
  assert.equal((await j.loadPersisted('K')).length, 1);
});

test('çok uzun dizeler (gömülü resim) günlükte kırpılır; BigInt ve döngü güvenli', async () => {
  const store = memoryStore();
  const j = new Journal({ store, setTimer: () => 0, clearTimer: () => {}, maxStr: 100 });
  const ent = { type: 'IMAGE', layer: '0', uid: 'aaaaaaaaaaaaaaaaaaaaaaaaa', src: 'data:' + 'x'.repeat(1000), handle: 12n };
  j.add({ label: 'resim', docKey: 'R', ops: [{ op: 'add', uid: ent.uid, entity: ent }] });
  await j.flush();
  const [e] = await j.loadPersisted('R');
  assert.deepEqual(e.ops[0].entity.src, { $kirpildi: 1005 });
  assert.equal(e.ops[0].entity.handle, '12');
  const cyc = { a: 1 }; cyc.self = cyc;
  const shared = { p: 1 };
  assert.equal(safeJson({ cyc, x: shared, y: shared }), '{"cyc":{"a":1,"self":null},"x":{"p":1},"y":{"p":1}}', 'paylaşılan başvuru korunur, döngü null');
  const ex = JSON.parse(exportJournal(j.list(), { docKey: 'R' }));
  assert.equal(ex.format, 'voltcad-oplog');
  assert.equal(ex.entries.length, 1);
});

test('gzip kodlama gidiş-dönüş; sıkıştırma kapatılabilir', async () => {
  const txt = JSON.stringify({ s: 'çğıöşü ÇĞİÖŞÜ '.repeat(500) });
  const g = await encodeText(txt);
  if (canGzip()) { assert.equal(g.enc, 'gzip'); assert.ok(g.data.byteLength < txt.length / 5, 'sıkıştı'); }
  assert.equal(await decodeText(g), txt);
  const n = await encodeText(txt, { compress: false });
  assert.equal(n.enc, 'none');
  assert.equal(await decodeText(n), txt);
  await assert.rejects(decodeText({ enc: 'brotli', data: '' }), /Bilinmeyen kodlama/);
});

test('eklenti: model ve pafta değişiklikleri kaydedilir, geçici belgeler kaydedilmez', async () => {
  const { journal } = await import('../src/ext/journal.js');
  const model = new CadDocument();
  model.uid = 'modeldocuid00000000000000';
  const paper = new CadDocument();
  model.layouts = [{ name: 'A1', _doc: paper, entities: [] }];
  setHost({ doc: model, modelDoc: model, editor: { lastCommand: 'line', currentLayer: '0' }, app: { fileName: 'deneme.dxf' } });
  journal.clearMemory();
  model.addEntities('Çizgi', [line(0, 0)]);
  paper.addEntities('Not', [line(0, 0)]);
  new CadDocument().addEntities('geçici', [line(0, 0)]);
  const en = journal.list({ docKey: model.uid });
  assert.deepEqual(en.map((e) => [e.label, e.space, e.cmd, e.docName]), [['Çizgi', 'model', 'line', 'deneme.dxf'], ['Not', 'pafta: A1', 'line', 'deneme.dxf']]);
  setHost(null);
});

// ---- inceleme düzeltmeleri (d2/journal-fix)
test('bellek: girdiler canlı nesne tutmaz (kırpılmış JSON), bayt bütçesi en eskileri atar', () => {
  const j = new Journal({ maxStr: 100, maxBytes: 20000 });
  const doc = new CadDocument();
  const off = attach(doc, j);
  try {
    doc.addEntities('büyük', [line(0, 0, { src: 'x'.repeat(5000) })]);
    const en = j.entries[0];
    const live = doc.items.get(doc.order[0]).e;
    assert.notEqual(en.ops[0].entity, live, 'kopya, başvuru değil');
    assert.deepEqual(en.ops[0].entity.src, { $kirpildi: 5000 }, 'bellekte de kırpıldı');
    live.startPoint.x = 99;
    assert.equal(en.ops[0].entity.startPoint.x, 0, 'sonraki değişiklik günlüğü etkilemez');
    for (let i = 0; i < 200; i++) doc.addEntities('ç', [line(i, i)]);
    assert.ok(j.entries.length < 201, 'bütçe aşılınca eskiler atıldı');
    assert.ok(j.memBytes <= 20000, `memBytes ${j.memBytes}`);
    assert.equal(j.entries.at(-1).ops[0].entity.startPoint.x, 199, 'en yeni kalır');
    assert.equal(j.memBytes, j.entries.reduce((s, e) => s + e.bytes, 0));
    j.clearMemory();
    assert.equal(j.memBytes, 0);
  } finally { off(); }
});

test('kalıcılık: tüm belgeler için üst sınır (maxTotalChunks) en eski parçaları siler', async () => {
  const store = memoryStore();
  let t = 1000;
  const j = new Journal({ store, maxTotalChunks: 3, now: () => t, ...manual() });
  for (const k of ['A', 'B', 'C', 'D', 'E']) { t += 10; j.add({ kind: 'note', label: k, docKey: 'K' + k }); await j.flush(); }
  const keys = await store.keys('oplog', '');
  assert.equal(keys.length, 3);
  assert.deepEqual(keys.map((k) => k.split('/')[0]).sort(), ['KC', 'KD', 'KE']);
});
