// DWG yerinde kayıt (Ü2.6) — ikinci tur inceleme düzeltmeleri: DWG'den gelen LINE kopyasında gerçek renk ve okuyucunun bildirmediği
// özelliklerin kaybı, diskte değişen dosyanın üzerine yazma, R2000'de LibreDWG dökümünün kararsızlığı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { snapshotDoc, planInplace, bindFresh } from '../src/dwg/inplace/plan.js';
import { saveInplace, buildInplace } from '../src/dwg/inplace/save.js';
import { verifyWithLibredwg, recordComparer } from '../src/dwg/inplace/verify.js';
import { InplaceR2010 } from '../src/dwg/inplace/r2010edit.js';
import { InplaceR2000 } from '../src/dwg/inplace/edit.js';
import { assembleRecord2010, readLine2010 } from '../src/dwg/inplace/r2010obj.js';
import { CanonBitWriter } from '../src/dwg/inplace/r2000file.js';
import { BitWriter } from '../src/dwg/bits.js';
import { SPECS, Enc, T } from '../src/dwg/r2000spec.js';
import { RAW_KEY } from '../src/dwg/inplace/source.js';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument } from '../src/document.js';

const R2000 = new Uint8Array(fs.readFileSync('samples/example_2000.dwg'));
const R2018 = new Uint8Array(fs.readFileSync('samples/example_2018.dwg'));
let lib = null;
const getLib = async () => (lib ||= await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/'));
async function quiet(fn) { const l = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = l; } }
async function loadDoc(bytes) {
  const L = await getLib();
  const out = await quiet(() => parseDrawing(L, { Dwg_File_Type, Dwg_Object_Type }, 'a.dwg', bytes.slice().buffer));
  const doc = new CadDocument(); doc.load(out, 'a.dwg');
  return { doc, out, src: { version: out.dwgSource.version, layers: out.layers }, snap: snapshotDoc(doc, { version: out.dwgSource.version, layers: out.layers }) };
}
const byHandle = (doc, h) => [...doc.items.values()].find((it) => String(it.e.handle).toUpperCase() === h);
const copy = (doc, h) => doc.transformIds('kopya', [byHandle(doc, h).id], [1, 0, 0, 1, 10, 0], true)[0];
const refused = (doc, snap, re) => { const p = planInplace(doc, snap); assert.equal(p.ok, false, 'plan reddedilmeli'); assert.match(p.reasons.join(' | '), re); };

/** R2018 örneğinde LINE 8B'yi verilen ortak veri değerleriyle yeniden yaz (sınama dosyası üretimi) */
function craft2018({ color = 256, rgb = null, ltflags = 0, psflags = 0, mflags = 0, shadow = 0, thickness = 0 }) {
  const s = new InplaceR2010(R2018); const { b, at } = s.cur(0x8B); const l = readLine2010(b, at, s.version);
  const io = new Enc(); io.w = new CanonBitWriter(128); const w = io.w;
  w.BB(0); w.RC(T.LINE); w.H(0, 0x8B); w.BS(0); w.B(0); w.BB(2); w.BL(0); w.B(1); w.B(0);
  if (rgb == null) w.BS(color); else { w.BS(color | 0x8000); w.BL((0xC2000000 | rgb) >>> 0); }
  w.BD(1); w.BB(ltflags); w.BB(psflags); w.BB(mflags); w.RC(shadow); w.B(0); w.B(0); w.B(0); w.BS(0); w.RC(29);
  SPECS[T.LINE].data(io, { p1: l.p1, p2: l.p2, thickness, extrusion: { x: 0, y: 0, z: 1 } });
  w.B(0);
  const hw = new BitWriter(32); hw.H(5, 0x10);
  s.put(0x8B, assembleRecord2010(w, hw));
  return s.save().bytes;
}
function craft2000(mut) { const s = new InplaceR2000(R2000); s.modify(0x8B, mut); return s.save().bytes; }

// ---------------------------------------------------------------- 1) gerçek renk
test('1: gerçek renkli LINE kopyası ve kayıttan sonra geri alınan silinmişi reddedilir (R2018)', async () => {
  for (const ci of [5, 0]) {
    const bytes = craft2018({ color: ci, rgb: 0x123456 });
    const { doc, snap, src } = await loadDoc(bytes);
    assert.equal(byHandle(doc, '8B').e.color, 0x123456); assert.equal(byHandle(doc, '8B').e.colorIndex, 257); // dosyadaki ACI indeksi değil gerçek renk geçerli (src/normalize.js)
    const id = copy(doc, '8B'); refused(doc, snap, /gerçek renk/);
    // kullanıcı kopyaya ACI rengi verirse (color silinir) eklenebilir
    doc.modifyIds('renk', [id], (e) => { delete e.color; e.colorIndex = 3; }); assert.ok(planInplace(doc, snap).ok);
    doc.undo(); doc.undo();
    // sil → kaydet → geri al → kaydet
    doc.deleteIds('sil', [byHandle(doc, '8B').id]);
    const p = planInplace(doc, snap); assert.deepEqual(p.counts, { modify: 0, add: 0, delete: 1 });
    const L = await getLib(); const r = await quiet(() => saveInplace(bytes, p.ops, { lib: L })); assert.ok(r.ok, r.problems?.join());
    const next = bindFresh(snapshotDoc(doc, src), []); doc.undo();
    refused(doc, next, /gerçek renk/);
  }
});

test('1: doğrulama eklenen LINE\'da RGB görürse yazımı reddeder', async () => {
  const L = await getLib(); const add = { op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 1, y: 1 }, layer: 0x10, color: 5 };
  const b = buildInplace(R2018, [add]);
  const tinted = new Proxy(L, { get(t, k) { const v = t[k]; if (k === 'convert') return (p) => { const db = t.convert(p); for (const e of db.entities) if (parseInt(e.handle, 16) === b.added[0].h) e.color = 0x123456; return db; }; return typeof v === 'function' ? v.bind(t) : v; } });
  const v = await quiet(() => verifyWithLibredwg(tinted, R2018, b.bytes, b.expect)); assert.match(v.problems.join(), /beklenen renkte değil: #123456/);
  for (const bytes of [R2000, R2018]) for (const color of [0, 5, 256]) { const r = await quiet(() => saveInplace(bytes, [{ ...add, color }], { lib: L })); assert.ok(r.ok, r.problems?.join()); }
});

// ---------------------------------------------------------------- 2) okuyucunun bildirmediği özellikler
test('2: kalınlık / çizgi tipi bayrağı / çizim stili / malzeme / gölge taşıyan LINE\'ın kopyası reddedilir', async () => {
  const cases = [
    [() => craft2018({ thickness: 7 }), /thickness/], [() => craft2018({ ltflags: 1 }), /linetype/], [() => craft2018({ ltflags: 2 }), /linetype/],
    [() => craft2018({ shadow: 3 }), /shadow/], [() => craft2018({ mflags: 1 }), /material/], [() => craft2018({ psflags: 1 }), /plotstyle/],
    [() => craft2000((o) => { o.thickness = 7; }), /thickness/], [() => craft2000((o) => { o.ltflags = 2; }), /linetype/], [() => craft2000((o) => { o.ltflags = 1; }), /linetype/],
  ];
  for (const [make, re] of cases) {
    const { doc, snap, src } = await loadDoc(make());
    assert.match(byHandle(doc, '8B').e[RAW_KEY], re);
    copy(doc, '8B'); refused(doc, snap, re); doc.undo();
    doc.addEntities('ötele', [{ ...structuredClone(byHandle(doc, '8B').e), handle: undefined, uid: undefined }]); refused(doc, snap, re); doc.undo();
    // sil → kaydet → geri al: özgün çizgi sadeleştirilmiş hâliyle geri yazılmaz
    doc.deleteIds('sil', [byHandle(doc, '8B').id]); assert.ok(planInplace(doc, snap).ok);
    const next = snapshotDoc(doc, src); doc.undo(); refused(doc, next, re);
  }
});

test('2: damgalı LINE\'ın kendi uç noktası değiştirilebilir (kayıt korunur); sade LINE\'ın kopyası ve geri alınanı eklenir', async () => {
  const L = await getLib(); const bytes = craft2018({ thickness: 7, shadow: 3 });
  const { doc, snap } = await loadDoc(bytes);
  doc.modifyIds('x', [byHandle(doc, '8B').id], (e) => { e.endPoint = { x: 1, y: 2, z: 0 }; });
  const p = planInplace(doc, snap); assert.ok(p.ok, p.reasons.join());
  const r = await quiet(() => saveInplace(bytes, p.ops, { lib: L })); assert.ok(r.ok, r.problems?.join());
  const s = new InplaceR2010(r.bytes); const c = s.cur(0x8B); const l = readLine2010(c.b, c.at, s.version);
  assert.equal(l.thickness, 7); assert.equal(l.c.shadow, 3); assert.equal(l.p2.x, 1);
  for (const src of [R2000, R2018]) {
    const a = await loadDoc(src); assert.equal(byHandle(a.doc, '8B').e[RAW_KEY], undefined);
    copy(a.doc, '8B'); assert.ok(planInplace(a.doc, a.snap).ok); a.doc.undo();
    a.doc.deleteIds('sil', [byHandle(a.doc, '8B').id]); const next = snapshotDoc(a.doc, a.src); a.doc.undo();
    assert.deepEqual(planInplace(a.doc, next).counts, { modify: 0, add: 1, delete: 0 });
  }
});

test('2: patlatılan LWPOLYLINE\'dan ve blok tanımından gelen çizgiler de damgayı taşır', async () => {
  const { explodeEntity } = await import('../src/modify.js');
  const s = new InplaceR2000(R2000); s.modify(0x8D, (o) => { o.ltflags = 2; });
  const { doc, snap } = await loadDoc(s.save().bytes);
  const parts = explodeEntity(doc, byHandle(doc, '8D').e).filter((e) => e.type === 'LINE'); assert.ok(parts.length);
  doc.addEntities('patlat', parts); refused(doc, snap, /linetype/);
  const inner = [...doc.blocks.values()].flatMap((b) => b.entities || []).find((e) => String(e.handle).toUpperCase() === '4F4');
  assert.match(inner[RAW_KEY], /linetype/);
});

// ---------------------------------------------------------------- 4) R2000 dökümünün kararsızlığı
/** LibreDWG taklidi: h varlığının dökümünü yalnız n. ve sonraki okumada değiştirir */
const flakyLib = (L, h, from, fn) => { let n = 0; return new Proxy(L, { get(t, k) { const v = t[k]; if (k === 'convert') return (p) => { const db = t.convert(p); if (++n >= from) for (const e of db.entities) if (String(e.handle).toUpperCase() === h) fn(e); return db; }; return typeof v === 'function' ? v.bind(t) : v; } }); };

test('4: example_2000.dwg üzerinde 8F ve 179 silme her seferinde kaydedilir', async () => {
  const L = await getLib();
  for (const h of [0x8F, 0x179]) for (let i = 0; i < 3; i++) { const r = await quiet(() => saveInplace(R2000, [{ op: 'delete', h }], { lib: L })); assert.ok(r.ok, r.problems?.join()); }
});

test('4: kaydı aynı kalan varlığın değişken XDATA adı ret nedeni değildir (komşu ve değiştirilen LINE dahil); gerçek fark reddedilir', async () => {
  const L = await getLib(); const junk = (e) => { for (const x of e.xdata || []) x.appName += '搀'; };
  // 2E1 düzenlenmez; 8F, 8E silinince zincir komşusudur (kaydındaki bağ değişir)
  for (const [h, del] of [['2E1', 0x8F], ['8F', 0x90], ['8F', 0x8D]]) {
    const r = await quiet(() => saveInplace(R2000, [{ op: 'delete', h: del }], { lib: flakyLib(L, h, 3, junk) }));
    assert.ok(r.ok, r.problems?.join()); assert.ok(r.report.unstable.includes(h));
  }
  // tanımı olmayan komşu (DIMENSION, MULTILEADER…): ham bitlerle karşılaştırılır
  { const s = new InplaceR2000(R2000); const own = s.chain(s.modelSpace()); let n = 0, wipe = 0;
    for (let i = 1; i < own.length; i++) {
      const a = s.open(own[i - 1]); if (!(a.partial || a.key === 'WIPEOUT') || a.o.nolinks || ![T.LINE, T.LWPOLYLINE, T.POINT, T.ARC, T.TEXT, T['3DFACE']].includes(s.open(own[i]).key)) continue;
      let out; try { out = buildInplace(R2000, [{ op: 'delete', h: own[i] }]); } catch { continue; }
      const cmp = recordComparer(R2000, out.bytes); assert.equal(cmp(own[i - 1]), 'links'); assert.equal(cmp(own[i]), null); n++;
      if (a.key === 'WIPEOUT') { assert.ok(a.complete, 'AutoCAD\'in yazdığı WIPEOUT kaydı tam çözülür (Ü2.4)'); wipe++; }
    }
    assert.ok(n > wipe && wipe > 0, `sınanacak komşu bulunamadı (${n}, ${wipe})`); }
  // zincir komşusunda uygulama adı dışındaki fark kabul edilmez
  const bad = await quiet(() => saveInplace(R2000, [{ op: 'delete', h: 0x90 }], { lib: flakyLib(L, '8F', 3, (e) => { e.layer = 'başka'; }) }));
  assert.equal(bad.ok, false); assert.match(bad.problems.join(), /8F/);
  // XDATA'lı LINE'ın uç noktası değişince adındaki kalıntı ret nedeni değildir; XDATA değeri değişirse reddedilir
  const app = new InplaceR2000(R2000).open(0x8F).o.eed[0];
  const s = new InplaceR2000(R2000); s.modify(0x8B, (o) => { o.eed = [structuredClone(app)]; }); const src = s.save().bytes;
  const mod = [{ op: 'modify', type: 'LINE', h: 0x8B, p1: { x: 1, y: 2 }, p2: { x: 3, y: 4 } }];
  const ok = await quiet(() => saveInplace(src, mod, { lib: flakyLib(L, '8B', 3, junk) })); assert.ok(ok.ok, ok.problems?.join());
  const no = await quiet(() => saveInplace(src, mod, { lib: flakyLib(L, '8B', 3, (e) => { e.xdata = []; }) })); assert.equal(no.ok, false);
});

test('Ctrl+S işleyicisi varsayılan kapalıdır (DWGCTRLS = 0): penceresiz false döner; 1 iken DWG yoluna girer', async () => {
  const { registry, runSaveHandlers, setHost, getSysvar, setSysvar } = await import('../src/ext-api.js');
  await import('../src/ext/dwginplace.js');
  const doc = new CadDocument(), dialogs = [];
  doc._dwgSrc = { version: 'AC1032', bytes: new Uint8Array(8) };
  const inits = registry.inits; registry.inits = [];
  setHost({ app: { fileName: 'a.dwg', filePath: 'C:/x/a.dwg' }, doc, modelDoc: doc, h: () => ({}), toast() {}, project: () => ({}), openDlg: async () => { dialogs.push(1); return null; } });
  registry.inits = inits;
  assert.equal(getSysvar('DWGCTRLS'), 0);
  assert.equal(await runSaveHandlers({ saveAs: false }), false); assert.equal(dialogs.length, 0);
  setSysvar('DWGINPLACE', 0); setSysvar('DWGCTRLS', 1); // yerinde kayıt kapalı → yedek seçenekler penceresi: işleyici devrede demektir
  try { assert.equal(await runSaveHandlers({ saveAs: false }), true); assert.equal(dialogs.length, 1); } finally { setSysvar('DWGCTRLS', 0); setSysvar('DWGINPLACE', 1); }
});
