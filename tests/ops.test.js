// İşlem API'si v1 (src/ops.js): applyOps anlamı, atomiklik, tek geri alma adımı, ters işlemler, dryRun, sorgu, getApi().
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { applyOps, queryEntities, entityByUid, wcmatch, makeVarAdapter, describe } from '../src/ops.js';
import { registry, registerSysvar, setHost, getApi, API_VERSION, registerCommitHook } from '../src/ext-api.js';
import { validUid } from '../src/uid.js';

const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: { x, y, z: 0 }, endPoint: { x: x + 10, y, z: 0 }, ...extra });
const snap = (doc) => JSON.stringify({
  ents: doc.order.map((id) => doc.items.get(id).e),
  layers: [...doc.layers.values()], blocks: [...doc.blocks.keys()], lt: doc.ltscale, u: doc.units,
});
const uids = (doc) => doc.order.map((id) => doc.items.get(id).e.uid);
function mkDoc(n = 3) {
  const doc = new CadDocument();
  doc.addEntities('başlangıç', Array.from({ length: n }, (_, i) => line(i * 20, 0)));
  doc.undoStack.length = 0;
  return doc;
}

test('add / mod / del tek geri alma adımıdır; geri al ve yinele tam döner', () => {
  const doc = mkDoc(3);
  const [a, b, c] = uids(doc);
  const s0 = snap(doc);
  const r = applyOps(doc, [
    { op: 'add', entity: line(100, 100, { layer: 'YENI' }) },
    { op: 'mod', uid: a, patch: { colorIndex: 1 } },
    { op: 'del', uid: b },
  ], { label: 'test' });
  assert.equal(r.ok, true);
  assert.equal(doc.undoStack.length, 1, 'tek adım');
  assert.equal(doc.undoStack[0].label, 'test');
  assert.equal(r.summary.added.length, 1);
  assert.deepEqual(r.summary.modified, [a]);
  assert.deepEqual(r.summary.deleted, [b]);
  assert.ok(doc.layers.has('YENI'), 'eksik katman aynı adımda oluşturuldu');
  assert.equal(entityByUid(doc, a).colorIndex, 1);
  assert.equal(entityByUid(doc, b), null);
  assert.ok(entityByUid(doc, c));
  const s1 = snap(doc);
  assert.equal(doc.undo(), 'test');
  assert.equal(snap(doc), s0, 'geri al: nesneler + katmanlar eski haline döndü');
  assert.ok(!doc.layers.has('YENI'), 'otomatik katman geri alındı');
  doc.redo();
  assert.equal(snap(doc), s1, 'yinele aynı sonucu verir');
});

test('verilen UID korunur; aynı UID iki kez eklenemez', () => {
  const doc = mkDoc(1);
  const u = 'abcdefghij0123456789klmno';
  const r = applyOps(doc, [{ op: 'add', uid: u, entity: line(0, 50) }]);
  assert.equal(r.ok, true);
  assert.ok(entityByUid(doc, u), 'UID korunur (keepUid)');
  const r2 = applyOps(doc, [{ op: 'add', entity: line(0, 60, { uid: u }) }]);
  assert.equal(r2.ok, false);
  assert.match(r2.errors[0].message, /zaten var/);
});

test('atomiklik: tek hata varsa hiçbir şey uygulanmaz; hata dizini döner', () => {
  const doc = mkDoc(2);
  const [a] = uids(doc);
  const s0 = snap(doc);
  const r = applyOps(doc, [
    { op: 'mod', uid: a, patch: { colorIndex: 3 } },
    { op: 'del', uid: 'yok_boyle_bir_uid' },
    { op: 'frobnicate' },
    { op: 'add', entity: { layer: '0' } },
  ]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.errors.map((e) => e.index), [1, 2, 3]);
  assert.equal(snap(doc), s0);
  assert.equal(doc.undoStack.length, 0);
});

test('dryRun belgeyi değiştirmez ama özet ve ters işlemleri verir', () => {
  const doc = mkDoc(2);
  const [a, b] = uids(doc);
  const s0 = snap(doc);
  const ops = [{ op: 'mod', uid: a, patch: { layer: 'X' } }, { op: 'del', uid: b }, { op: 'setvar', name: 'LTSCALE', value: 5 }];
  const r = applyOps(doc, ops, { dryRun: true });
  assert.equal(r.ok, true);
  assert.equal(r.dryRun, true);
  assert.equal(snap(doc), s0);
  assert.equal(doc.undoStack.length, 0);
  assert.deepEqual(r.summary.vars, ['LTSCALE']);
  assert.ok(r.inverse.length >= 3);
  assert.equal(describe(r.summary).includes('~1'), true);
});

test('ters işlemler belgeyi önceki duruma döndürür (yeni adım olarak)', () => {
  const doc = mkDoc(4);
  const [a, b, c, d] = uids(doc);
  const s0 = snap(doc);
  const r = applyOps(doc, [
    { op: 'layer', name: 'E-PRIZ', props: { color: '#ff7f00' } },
    { op: 'mod', uid: a, patch: { layer: 'E-PRIZ', startPoint: { x: -5, y: -5, z: 0 } } },
    { op: 'del', uid: b },
    { op: 'add', entity: line(500, 500) },
    { op: 'setvar', name: 'LTSCALE', value: 2.5 },
    { op: 'order', uids: [d, c] },
  ]);
  assert.equal(r.ok, true);
  assert.equal(doc.ltscale, 2.5);
  assert.deepEqual(uids(doc).slice(0, 2), [d, c], 'sıra uygulandı');
  const inv = applyOps(doc, r.inverse, { label: 'ters' });
  assert.equal(inv.ok, true, JSON.stringify(inv.errors));
  assert.equal(snap(doc), s0, 'ters işlem sonrası belge özdeş (UID, sıra, katman, değişken)');
  assert.equal(doc.undoStack.length, 2);
  doc.undo(); doc.undo();
  assert.equal(snap(doc), s0, 'iki adım geri alınınca yine başlangıç');
});

test('aynı UID üzerindeki ardışık işlemler birleştirilir', () => {
  const doc = mkDoc(1);
  const [a] = uids(doc);
  const u = 'zzzzzzzzzzzzzzzzzzzzzzzzz';
  const r = applyOps(doc, [
    { op: 'add', uid: u, entity: line(1, 1) },
    { op: 'mod', uid: u, patch: { colorIndex: 2 } },
    { op: 'del', uid: a },
    { op: 'add', entity: line(7, 7, { uid: a }) },
  ]);
  assert.equal(r.ok, true);
  assert.deepEqual(r.summary.added, [u]);
  assert.deepEqual(r.summary.modified, [a], 'del + add = mod (iç id korunur)');
  assert.equal(entityByUid(doc, u).colorIndex, 2);
  const r2 = applyOps(doc, [{ op: 'add', uid: 'yyyyyyyyyyyyyyyyyyyyyyyyy', entity: line(0, 0) }, { op: 'del', uid: 'yyyyyyyyyyyyyyyyyyyyyyyyy' }]);
  assert.equal(r2.noop, true, 'add + del: değişiklik yok, adım açılmaz');
  assert.equal(doc.undoStack.length, 1);
});

test('patch: null anahtar siler; UID değiştirilemez; entity ile tam değiştirme', () => {
  const doc = mkDoc(1);
  const [a] = uids(doc);
  applyOps(doc, [{ op: 'mod', uid: a, patch: { colorIndex: 5, lineweight: 30 } }]);
  applyOps(doc, [{ op: 'mod', uid: a, patch: { lineweight: null } }]);
  assert.equal('lineweight' in entityByUid(doc, a), false);
  assert.equal(applyOps(doc, [{ op: 'mod', uid: a, patch: { uid: 'baska' } }]).ok, false);
  const r = applyOps(doc, [{ op: 'mod', uid: a, entity: { type: 'CIRCLE', layer: '0', center: { x: 0, y: 0, z: 0 }, radius: 3 } }]);
  assert.equal(r.ok, true);
  const e = entityByUid(doc, a);
  assert.equal(e.type, 'CIRCLE');
  assert.equal(e.uid, a, 'UID aynı');
});

test('katman: kullanımdaki katman silinemez, soft atlanır; 0 ve geçerli katman korunur', () => {
  const doc = mkDoc(1);
  const [a] = uids(doc);
  applyOps(doc, [{ op: 'layer', name: 'K1' }, { op: 'mod', uid: a, patch: { layer: 'K1' } }]);
  assert.equal(applyOps(doc, [{ op: 'layer', name: 'K1', delete: true }]).ok, false);
  assert.equal(applyOps(doc, [{ op: 'layer', name: 'K1', delete: true, soft: true }]).noop, true);
  assert.equal(applyOps(doc, [{ op: 'layer', name: '0', delete: true }]).ok, false);
  applyOps(doc, [{ op: 'layer', name: 'K2' }]);
  assert.equal(applyOps(doc, [{ op: 'layer', name: 'K2', delete: true }], { currentLayer: 'K2' }).ok, false);
  const r = applyOps(doc, [{ op: 'del', uid: a }, { op: 'layer', name: 'K1', delete: true }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  assert.ok(!doc.layers.has('K1'));
  doc.undo();
  assert.ok(doc.layers.has('K1') && entityByUid(doc, a), 'geri al: katman ve nesne döner');
  assert.equal(applyOps(doc, [{ op: 'layer', name: 'kötü/ad' }]).ok, false);
  assert.equal(applyOps(doc, [{ op: 'layer', name: 'K3', props: { color: 'kırmızı' } }]).ok, false);
});

test('blok: oluştur / değiştir / kullanımdaysa silinemez; INSERT yeniden çizilir', () => {
  const doc = mkDoc(0);
  const def = { basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0)] };
  const r = applyOps(doc, [{ op: 'block', name: 'B1', def }, { op: 'add', uid: 'iiiiiiiiiiiiiiiiiiiiiiiii', entity: { type: 'INSERT', layer: '0', name: 'B1', insertionPoint: { x: 100, y: 0, z: 0 } } }]);
  assert.equal(r.ok, true, JSON.stringify(r.errors));
  const it = [...doc.items.values()][0];
  assert.ok(it.bbox && it.bbox[0] >= 99, 'INSERT blokla çizildi');
  assert.equal(applyOps(doc, [{ op: 'block', name: 'B1', delete: true }]).ok, false);
  applyOps(doc, [{ op: 'block', name: 'B1', def: { basePoint: { x: 0, y: 0, z: 0 }, entities: [line(0, 0), line(0, 50)] } }]);
  assert.ok([...doc.items.values()][0].bbox[3] >= 49, 'blok değişince INSERT yeniden kuruldu');
  doc.undo();
  assert.ok([...doc.items.values()][0].bbox[3] < 1, 'geri al: eski blok');
  doc.undo();
  assert.equal(doc.blocks.has('B1'), false);
  assert.equal(doc.items.size, 0);
});

test('setvar: belge değişkenleri ve kayıtlı sistem değişkenleri; geçersiz değer / salt okunur reddedilir', () => {
  const doc = mkDoc(0);
  registerSysvar('OPSTESTVAR', { init: 1, type: 'int', normalize: (v) => { const n = Number(v); if (!(n >= 0)) throw new Error('negatif olamaz'); return n; } });
  registerSysvar('OPSRO', { init: 7, readOnly: true });
  const vars = makeVarAdapter(doc, registry.sysvars);
  assert.equal(applyOps(doc, [{ op: 'setvar', name: 'opstestvar', value: '4' }], { vars }).ok, true);
  assert.equal(registry.sysvars.OPSTESTVAR.value, 4);
  doc.undo();
  assert.equal(registry.sysvars.OPSTESTVAR.value, 1, 'geri al değişkeni de geri alır');
  assert.equal(applyOps(doc, [{ op: 'setvar', name: 'OPSTESTVAR', value: -1 }], { vars }).ok, false);
  assert.equal(applyOps(doc, [{ op: 'setvar', name: 'OPSRO', value: 1 }], { vars }).ok, false);
  assert.equal(applyOps(doc, [{ op: 'setvar', name: 'YOKBOYLE', value: 1 }], { vars }).ok, false);
  assert.equal(applyOps(doc, [{ op: 'setvar', name: 'INSUNITS', value: 6 }]).ok, true);
  assert.equal(doc.units, 6);
  assert.equal(applyOps(doc, [{ op: 'setvar', name: 'LTSCALE', value: 0 }]).ok, false);
});

test('sorgu: tür / katman kalıbı (wcmatch), bbox, uids, where, limit', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [line(0, 0, { layer: 'E-PRIZ' }), line(0, 100, { layer: 'E-AYD' }), { type: 'CIRCLE', layer: 'E-PRIZ', center: { x: 500, y: 500, z: 0 }, radius: 5 }]);
  assert.equal(queryEntities(doc, { type: 'LINE' }).length, 2);
  assert.equal(queryEntities(doc, { layer: 'E-P*' }).length, 2);
  assert.equal(queryEntities(doc, { layer: '~E-P*' }).length, 1);
  assert.equal(queryEntities(doc, { type: ['CIRCLE', 'ARC'] }).length, 1);
  assert.equal(queryEntities(doc, { bbox: [-1, -1, 11, 1] }).length, 1);
  assert.equal(queryEntities(doc, { where: (e) => e.startPoint?.y === 100 }).length, 1);
  assert.equal(queryEntities(doc, { limit: 1 }).length, 1);
  const q = queryEntities(doc, {});
  assert.ok(q.every((e) => validUid(e.uid)));
  q[0].layer = 'DEGISTI';
  assert.notEqual(doc.items.get(doc.order[0]).e.layer, 'DEGISTI', 'sorgu kopya döner');
  assert.ok(wcmatch('ABC', 'a?c') && wcmatch('A1', 'A#') && !wcmatch('AB', 'A#') && wcmatch('x', 'y,X'));
});

test('getApi v1: dar, dondurulmuş, UID ile düzenleme ve onChange', () => {
  const doc = mkDoc(2);
  setHost({ doc, modelDoc: doc, editor: { currentLayer: '0' } });
  const api = getApi();
  assert.equal(api.apiVersion, 1);
  assert.equal(API_VERSION, 1);
  assert.ok(Object.isFrozen(api));
  assert.deepEqual(Object.keys(api).sort(), ['apiVersion', 'applyOps', 'entget', 'entmod', 'getvar', 'onChange', 'query', 'setvar']);
  const events = [];
  const off = api.onChange((ev) => events.push(ev));
  const [a] = api.query({ type: 'LINE' }).map((e) => e.uid);
  const r = api.entmod(a, { colorIndex: 4 });
  assert.equal(r.ok, true);
  assert.equal(api.entget(a).colorIndex, 4);
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].modified, [a]);
  assert.equal(events[0].kind, 'commit');
  assert.equal(events[0].cmd, 'API');
  doc.undo();
  assert.equal(events[1].kind, 'undo');
  assert.deepEqual(events[1].modified, [a]);
  assert.equal(api.getvar('LTSCALE'), 1);
  api.setvar('LTSCALE', 3);
  assert.equal(doc.ltscale, 3);
  assert.throws(() => api.setvar('YOKBOYLE', 1), /Bilinmeyen/);
  off();
  api.applyOps([{ op: 'del', uid: a }]);
  assert.equal(events.length, 2, 'abonelik kaldırıldı');
  setHost(null);
});

test('registerCommitHook: commit, geri al, yinele bildirilir; kaldırma işlevi döner', () => {
  const doc = new CadDocument();
  const seen = [];
  const off = registerCommitHook(({ kind, op }) => seen.push([kind, op.label]));
  doc.addEntities('Ekle', [line(0, 0)]);
  doc.undo(); doc.redo();
  off();
  doc.addEntities('Sonra', [line(0, 0)]);
  assert.deepEqual(seen, [['commit', 'Ekle'], ['undo', 'Ekle'], ['redo', 'Ekle']]);
});

// ---- inceleme düzeltmeleri (d2/journal-fix)
test('blok başvurusu: DIMENSION / ARC_DIMENSION / LARGE_RADIAL_DIMENSION / ACAD_TABLE e.name ile kullanılan blok silinemez', () => {
  for (const type of ['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE']) {
    const doc = new CadDocument();
    doc.blocks.set('DIMB', { name: 'DIMB', basePoint: { x: 0, y: 0, z: 0 }, entities: [] });
    doc.addEntities('ölçü', [{ type, layer: '0', name: 'DIMB' }]);
    const r = applyOps(doc, [{ op: 'block', name: 'DIMB', delete: true }]);
    assert.equal(r.ok, false, type);
    assert.match(r.errors[0].message, /kullanımda/);
    assert.ok(doc.blocks.has('DIMB'));
    const s = applyOps(doc, [{ op: 'block', name: 'DIMB', delete: true, soft: true }]);
    assert.ok(s.ok && s.noop, 'soft: sessizce atlanır');
  }
});

test('DWG adları: anonim blok (*D1) ve dış başvuru katmanı (XR|DUVAR) kabul edilir; yasak karakterler yine reddedilir', () => {
  const doc = new CadDocument();
  const r = applyOps(doc, [
    { op: 'layer', name: 'XR|DUVAR', props: { color: '#00ff00' } },
    { op: 'block', name: '*D1', def: { entities: [line(0, 0, { layer: 'XR|DUVAR' })] } },
    { op: 'add', entity: { type: 'DIMENSION', layer: 'XR|DUVAR', name: '*D1' } },
  ]);
  assert.ok(r.ok, JSON.stringify(r.errors));
  assert.ok(doc.layers.has('XR|DUVAR') && doc.blocks.has('*D1'));
  for (const bad of ['A*B', '*', '|DUVAR', 'XR|', 'A|B|C', 'a<b']) {
    assert.equal(applyOps(doc, [{ op: 'layer', name: bad }]).ok, false, bad);
  }
  assert.equal(applyOps(doc, [{ op: 'block', name: '*D1x', def: {} }]).ok, false);
});

test('kısıtlamalı nesne silinince commit sarmalayıcısı hooks.journal ve bytes alanlarını korur', () => {
  const doc = new CadDocument();
  doc.addEntities('iki', [line(0, 0), line(0, 10)]);
  const [id0] = doc.order;
  const a = doc.items.get(id0).e.uid;
  doc.constraints.push({ id: 1, type: 'fix', a: { id: id0 } });
  const r = applyOps(doc, [{ op: 'del', uid: a }, { op: 'setvar', name: 'LTSCALE', value: 3 }], { cmd: 'X' });
  assert.ok(r.ok);
  const op = doc.undoStack.at(-1);
  assert.equal(op.hooks.journal?.cmd, 'X');
  assert.deepEqual(op.hooks.journal.ops, [{ op: 'setvar', name: 'LTSCALE', value: 3 }]);
  assert.equal(doc.constraints.length, 0);
  doc.undo();
  assert.equal(doc.ltscale ?? 1, 1, 'geri al: değişken de döner');
  assert.equal(doc.constraints.length, 1, 'geri al: kısıtlama döner');
  doc.redo();
  assert.equal(doc.ltscale, 3);
});
