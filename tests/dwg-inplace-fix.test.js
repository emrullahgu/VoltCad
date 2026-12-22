// DWG yerinde kayıt (Ü2.6) — inceleme düzeltmeleri: '_' önekli kullanıcı verisi / XDATA kaybı, kayıt sırasında düzenleme,
// DWG/DXF yol karışması, denenmemiş sürüm, ölçekleme, çizim sırası, LibreDWG denetiminin boşlukları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { saveInplace, buildInplace } from '../src/dwg/inplace/save.js';
import { verifyContainer, verifyWithLibredwg, libredwgSnapshot } from '../src/dwg/inplace/verify.js';
import { InplaceR2010 } from '../src/dwg/inplace/r2010edit.js';
import { InplaceR2000 } from '../src/dwg/inplace/edit.js';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';
import { registry, setHost, registerXdataField } from '../src/ext-api.js';

const R2000 = new Uint8Array(fs.readFileSync('samples/example_2000.dwg'));
const R2018 = new Uint8Array(fs.readFileSync('samples/example_2018.dwg'));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
let lib = null;
const getLib = async () => (lib ||= await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/'));
async function quiet(fn) { const l = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = l; } }
async function parse(bytes, name = 'ornek.dwg') {
  const L = await getLib();
  return quiet(() => parseDrawing(L, { Dwg_File_Type, Dwg_Object_Type }, name, bytes.slice().buffer));
}
async function loadDoc(bytes = R2018) {
  const out = await parse(bytes); const doc = new CadDocument(); doc.load(out, 'ornek.dwg');
  return { doc, out, snap: snapshotDoc(doc, { version: out.dwgSource.version, layers: out.layers }) };
}
const itemOf = (doc, pred) => [...doc.items.values()].find((it) => pred(it.e));
const LINE = (x = 0, extra = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 10, y: 5, z: 0 }, ...extra });
const refused = (doc, snap, re) => { const p = planInplace(doc, snap); assert.equal(p.ok, false, 'plan reddedilmeli'); assert.match(p.reasons.join(' | '), re); };

// ---------------------------------------------------------------- 1) sessiz veri kaybı
test('1: var olan LINE / INSERT üzerindeki _wno, _wire, _room, xdata ve _pass düzenlemesi planı reddeder', async () => {
  const edits = [
    ['LINE', (e) => { e._wno = 'W12'; }], ['LINE', (e) => { e._wire = { no: '5', color: 'BK', mm2: 1.5, cable: 'W1' }; }],
    ['LINE', (e) => { e.xdata = [{ appName: 'VOLTCAD', data: [[1000, 'x']] }]; }], ['LINE', (e) => { e._pass = { xd: [1] }; }],
    ['INSERT', (e) => { e._cref = '=A1/3.2'; }], ['INSERT', (e) => { e._dtLock = true; }], ['LWPOLYLINE', (e) => { e._room = { name: 'Oda' }; }],
  ];
  for (const [type, fn] of edits) {
    const { doc, snap } = await loadDoc(); const it = itemOf(doc, (e) => e.type === type);
    doc.modifyIds('x', [it.id], fn);
    refused(doc, snap, new RegExp(`${type} .* değişti`));
  }
});

test('1: uç nokta değişikliğiyle birlikte tel verisi de değişmişse modify üretilmez', async () => {
  const { doc, snap } = await loadDoc(); const it = itemOf(doc, (e) => e.type === 'LINE');
  doc.modifyIds('x', [it.id], (e) => { e.endPoint = { x: 1, y: 2, z: 0 }; e._wno = '7'; });
  refused(doc, snap, /LINE .* değişti/);
});

test('1: blok tanımı içindeki varlığın _wire / xdata düzenlemesi planı reddeder', async () => {
  for (const fn of [(e) => { e._wire = { no: '1' }; }, (e) => { e.xdata = [{ appName: 'A', data: [1] }]; }]) {
    const { doc, snap } = await loadDoc();
    const b = [...doc.blocks.values()].find((x) => !/^\*/.test(x.name) && x.entities?.length);
    fn(b.entities[0]);
    refused(doc, snap, /katman, blok/);
  }
});

test('1: yeni LINE\'daki _wno / _wire / _pass / tanınmayan "_" alan reddedilir; geçici _srcUid engel değildir', async () => {
  for (const extra of [{ _wno: '3' }, { _wire: { no: '3' } }, { _pass: { xd: [1] } }, { _bilinmeyen: 1 }]) {
    const { doc, snap } = await loadDoc(); doc.addEntities('x', [LINE(0, extra)]);
    refused(doc, snap, /desteklenmeyen özellik/);
  }
  const { doc, snap } = await loadDoc(); const [id] = doc.addEntities('x', [LINE()]); doc.items.get(id).e._srcUid = 'k';
  assert.ok(planInplace(doc, snap).ok);
});

test('1: eklentinin varlık dışında tuttuğu XDATA alanı (registerXdataField get) da özete girer', async () => {
  const store = new WeakMap(); const field = { key: 'sinama', get: (e) => store.get(e) || '', set() {} };
  registerXdataField(field);
  try {
    const a = await loadDoc(); assert.ok(planInplace(a.doc, a.snap).ok);
    store.set(itemOf(a.doc, (e) => e.type === 'INSERT').e, 'v'); refused(a.doc, a.snap, /INSERT .* değişti/);
    const b = await loadDoc(); store.set([...b.doc.blocks.values()].find((x) => x.entities?.length).entities[0], 'v'); refused(b.doc, b.snap, /katman, blok/);
    const c = await loadDoc(); const [id] = c.doc.addEntities('x', [LINE()]); store.set(c.doc.items.get(id).e, 'v'); refused(c.doc, c.snap, /sinama/);
  } finally { registry.xdataFields.splice(registry.xdataFields.indexOf(field), 1); }
});

test('1: 12 haneden küçük değişiklik de değişikliktir (büyük koordinatta kayıp yok); kopyalanan sade LINE eklenir', async () => {
  const { doc, snap } = await loadDoc(); const it = itemOf(doc, (e) => e.type === 'LINE');
  const x = it.e.endPoint.x + 1e-11;
  doc.modifyIds('x', [it.id], (e) => { e.endPoint = { ...e.endPoint, x }; });
  const p = planInplace(doc, snap); assert.ok(p.ok); assert.equal(p.ops.length, 1); assert.equal(p.ops[0].p2.x, x);
  const b = await loadDoc(); const l = itemOf(b.doc, (e) => e.type === 'LINE');
  b.doc.transformIds('kopya', [l.id], [1, 0, 0, 1, 10, 0], true);
  const q = planInplace(b.doc, b.snap); assert.ok(q.ok, q.reasons.join()); assert.equal(q.counts.add, 1);
});

// ---------------------------------------------------------------- 7) kalınlık ve çizim sırası
test('7: ByBlock (-2) kalınlıklı yeni LINE reddedilir; ByLayer karşılıkları kabul edilir', async () => {
  { const { doc, snap } = await loadDoc(); doc.addEntities('x', [LINE(0, { lineweight: -2 })]); refused(doc, snap, /çizgi kalınlığı/); }
  for (const lineweight of [29, -1, null]) { const { doc, snap } = await loadDoc(); doc.addEntities('x', [LINE(0, { lineweight })]); assert.ok(planInplace(doc, snap).ok); }
});

test('7: en alta gönderilen yeni LINE planı reddeder; yeni çizgilerin kendi sırası DWG\'ye aynen yazılır', async () => {
  const { doc, snap } = await loadDoc(); const [a, b] = doc.addEntities('x', [LINE(1), LINE(2)]);
  doc.order = [...doc.order.filter((i) => i !== a), a];
  const p = planInplace(doc, snap); assert.ok(p.ok); assert.deepEqual(p.ops.map((o) => o.p1.x), [2, 1]); assert.deepEqual(p.newItems.map((n) => n.id), [b, a]);
  doc.reorder([a], 'back');
  refused(doc, snap, /çizim sırası/);
});

// ---------------------------------------------------------------- 5) ölçekleme ve geri sarma
/** R2018 örneğine n LINE ekleyip büyük dosya üret */
function bigR2018(n) {
  const s = new InplaceR2010(R2018); const hs = [];
  s.atomic(() => { for (let i = 0; i < n; i++) hs.push(s.addLine({ x: i, y: 0, z: 0 }, { x: i, y: 1, z: 0 }, { layer: 0x10 })); });
  return { bytes: s.save().bytes, hs };
}

test('5: R2018 kayıt süresi işlem × nesne ile büyümez; toplu sahiplik listesi doğru yazılır', async () => {
  const { bytes, hs } = bigR2018(3000);
  const work = (n) => { let c = 0; const s = new InplaceR2010(bytes); const cur = s.cur.bind(s); s.cur = (h) => { c++; return cur(h); };
    s.atomic(() => { for (const h of hs.slice(0, n)) s.deleteEntity(h); for (let i = 0; i < n; i++) s.addLine({ x: i, y: 5, z: 0 }, { x: i, y: 6, z: 0 }, { layer: 0x10 }); });
    return { c, s }; };
  const a = work(10), b = work(1000);
  assert.ok(b.c - a.c < 990 * 12, `işlem başına kayıt okuma sabit olmalı (${a.c} → ${b.c})`); // eski kod: işlem başına ~3.500
  const out = b.s.save().bytes;
  const v = verifyContainer(bytes, out, b.s); assert.ok(v.ok, v.problems.slice(0, 3).join('; '));
  const t = new InplaceR2010(out); const own = t.block(t.modelSpace()).entities.map((e) => e.abs);
  assert.equal(own.length, 68 + 3000); assert.equal(new Set(own).size, own.length); assert.ok(own.every((h) => t.loc.has(h)));
  assert.deepEqual(own.slice(-1000), b.s.add.map((x) => x.h), 'yeni çizgiler sırayla sonda');
});

test('5: atomic hata alırsa iç içe işlemler, bekleyen sahiplik listesi ve $HANDSEED geri sarılır', () => {
  for (const [C, bytes] of [[InplaceR2010, R2018], [InplaceR2000, R2000]]) {
    const s = new C(bytes); const ref = new C(bytes).save().bytes;
    const seed = s.handseedInfo?.value ?? s.handseed;
    assert.throws(() => s.atomic(() => {
      const h = s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { layer: 0x10 }); s.deleteEntity(0x177);
      if (s.block) assert.equal(s.block(s.modelSpace()).owned, 68); // bekleyen liste okununca yazılır
      s.deleteEntity(h); s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { layer: 0x10 });
      throw new Error('dur');
    }), /dur/);
    assert.equal(s.handseed, seed); assert.equal(s.add.length + s.replace.size + s.remove.size + s.log.length, 0);
    assert.ok(same(s.save().bytes, ref));
    // geri sarmadan sonra oturum kullanılabilir
    s.deleteEntity(0x177); const v = verifyContainer(bytes, s.save().bytes, s); assert.ok(v.ok, v.problems.join('; '));
  }
});

// ---------------------------------------------------------------- 6) AuxHeader kopyası
test('6: AuxHeader\'daki $HANDSEED kopyası bulunamazsa ekleme reddedilir (bayat kopya bırakılmaz); silme etkilenmez', async () => {
  const L = await getLib();
  const s = new InplaceR2010(R2018); const aux = s.doc.section('AcDb:AuxHeader'); aux.data = aux.data.slice(); aux.data[85] ^= 0x55;
  s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { layer: 0x10 });
  assert.throws(() => s.save(), /AuxHeader/);
  const d = new InplaceR2010(R2018); const ax = d.doc.section('AcDb:AuxHeader'); ax.data = ax.data.slice(); ax.data[85] ^= 0x55;
  d.deleteEntity(0x177); assert.doesNotThrow(() => d.save());
  const o = new InplaceR2000(R2000); const l = o.doc.locators.find((x) => x.nr === 5); const bad = R2000.slice(); bad[l.at + 79] ^= 0x55;
  const r = await quiet(() => saveInplace(bad, [{ op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 1, y: 1 }, layer: 0x10 }], { lib: L }));
  assert.equal(r.ok, false); assert.equal(r.bytes, undefined); assert.match(r.reason, /AuxHeader/);
});

// ---------------------------------------------------------------- 8) LibreDWG denetimi
test('8: LibreDWG dönüştürücüsü hata verirse (kaynak ya da çıktı) doğrulama başarısızdır', async () => {
  const L = await getLib();
  for (const failAt of [2, 4]) { // her okuma convert'i iki kez çağırır (envanter + varlık dökümü): 2 kaynağın, 4 çıktının dökümü
    let n = 0;
    const bad = new Proxy(L, { get(t, k) { if (k === 'convert') return (p) => { if (++n === failAt) throw new Error('convert bozuk'); return t.convert(p); }; const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; } });
    const r = await quiet(() => saveInplace(R2018, [{ op: 'delete', h: 0x177 }], { lib: bad }));
    assert.equal(r.ok, false); assert.equal(r.bytes, undefined); assert.match(r.problems.join(), /convert bozuk/);
  }
});

test('8: eklenen LINE\'ın katmanı ve rengi de denetlenir; modify yalnız uç noktayı değiştirmiş olmalı', async () => {
  const L = await getLib();
  for (const bytes of [R2018, R2000]) {
    const add = { op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 1, y: 1 }, layer: 0x89, color: 3 };
    const b = buildInplace(bytes, [add]); const ref = await quiet(() => libredwgSnapshot(L, bytes));
    const v = (exp) => quiet(() => verifyWithLibredwg(L, bytes, b.bytes, { added: [{ ...b.expect.added[0], ...exp }] }, { srcSnap: ref }));
    const ok = await v({}); assert.ok(ok.ok, ok.problems.join('; '));
    assert.match((await v({ layer: 0x10 })).problems.join(), /beklenen katmanda değil/);
    assert.match((await v({ color: 256 })).problems.join(), /beklenen renkte değil/);
    const m = buildInplace(bytes, [{ op: 'modify', type: 'LINE', h: 0x8B, p1: { x: 1, y: 2 }, p2: { x: 3, y: 4 } }]);
    const src = { ...ref, ents: new Map(ref.ents) }; src.ents.set('8B', { ...ref.ents.get('8B'), layer: 'başka' });
    const w = await quiet(() => verifyWithLibredwg(L, bytes, m.bytes, m.expect, { srcSnap: src }));
    assert.match(w.problems.join(), /uç noktaları dışındaki/);
  }
});

test('8: katman yerine başka nesnenin tutamacı verilirse ekleme reddedilir (R2000 ve R2018)', () => {
  for (const [C, bytes] of [[InplaceR2010, R2018], [InplaceR2000, R2000]]) {
    for (const layer of [0x8B, 0x1F, 0xFFFFFF]) assert.throws(() => new C(bytes).addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { layer }), /Katman tutamacı/);
  }
});
