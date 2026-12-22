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
