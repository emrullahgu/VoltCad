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

test('1: _pass.sig (yükleme özeti, gecikmeli damgalanır) değişiklik sayılmaz; _pass\'in kalanı sayılır', async () => {
  const { doc } = await loadDoc(); const e = itemOf(doc, (x) => x.type === 'LWPOLYLINE').e; e._pass = { xd: [1] };
  const snap = snapshotDoc(doc, {}); e._pass.sig = 'abc'; assert.ok(planInplace(doc, snap).ok);
  e._pass.xd = [2]; refused(doc, snap, /LWPOLYLINE .* değişti/);
});

test('1: kalıcı UID alanı (_uid) yeni LINE\'ı engellemez', async () => {
  const { UID_XDATA_KEY } = await import('../src/uiddxf.js'); const f = { key: UID_XDATA_KEY, get: (e) => e.uid, set() {} };
  registerXdataField(f);
  try { const { doc, snap } = await loadDoc(); doc.addEntities('x', [LINE()]); const p = planInplace(doc, snap); assert.ok(p.ok, p.reasons.join()); } finally { registry.xdataFields.splice(registry.xdataFields.indexOf(f), 1); }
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
  assert.throws(() => s.save(), /yeni nesne eklenemiyor\. Dosyanız değişmedi/);
  const d = new InplaceR2010(R2018); const ax = d.doc.section('AcDb:AuxHeader'); ax.data = ax.data.slice(); ax.data[85] ^= 0x55;
  d.deleteEntity(0x177); assert.doesNotThrow(() => d.save());
  const o = new InplaceR2000(R2000); const l = o.doc.locators.find((x) => x.nr === 5); const bad = R2000.slice(); bad[l.at + 79] ^= 0x55;
  const r = await quiet(() => saveInplace(bad, [{ op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 1, y: 1 }, layer: 0x10 }], { lib: L }));
  assert.equal(r.ok, false); assert.equal(r.bytes, undefined); assert.match(r.reason, /yeni nesne eklenemiyor\. Dosyanız değişmedi/);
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
    for (const layer of [0x8B, 0x1F, 0xFFFFFF]) assert.throws(() => new C(bytes).addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }, { layer }), /Katman tanıtıcısı/);
  }
});

// ---------------------------------------------------------------- 2, 3, 6) kayıt akışı (src/ext/dwginplace.js; işçi, masaüstü ve pencereler sahte)
const during = { fn: null, calls: 0 };
globalThis.Worker = class {
  postMessage(m) {
    during.calls++;
    (async () => {
      const L = await getLib(); const fn = during.fn; during.fn = null;
      const r = await quiet(() => saveInplace(m.inplace.src, m.inplace.ops, { lib: L }));
      await fn?.(); this.onmessage({ data: { id: m.id, ok: true, inplace: r } });
    })();
  }
  terminate() {}
};
/** Uygulama taklidi: choose(başlık, düğmeler) → tıklanacak düğmenin metni; pick: kaydetme penceresinde seçilen yol */
async function app0(bytes = R2018, { path = 'C:/x/a.dwg', choose = () => null, pick = null, onSave = null } = {}) {
  const ui = await import('../src/ext/dwginplace.js');
  const doc = new CadDocument(); doc.load(await parse(bytes), 'a.dwg');
  const A = { doc, ui, app: { fileName: 'a.dwg', filePath: path, savePath: null }, saves: [], dialogs: [], toasts: [], project: {} };
  const h = (tag, props, ...kids) => ({ tag, props, kids });
  const text = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(text).join(' '));
  const buttons = (n, out = []) => { if (n?.tag === 'button') out.push(n); (n?.kids || []).forEach((k) => buttons(k, out)); return out; };
  globalThis.window = { desktop: { saveFile: async (o) => { A.saves.push(o); const r = await onSave?.(A, o); return r?.conflict ? r : o.path || pick; } } };
  const inits = registry.inits; registry.inits = []; // yalnız bu eklentinin akışı: diğer eklentilerin arayüz kurulumu çalışmaz
  setHost({ app: A.app, doc, modelDoc: doc, h, toast: (m, err) => A.toasts.push([m, !!err]), project: () => A.project,
    openDlg: (build) => new Promise((resolve) => {
      const f = { kids: [], append(...k) { this.kids.push(...k); } }; build(f, resolve, () => {});
      const bs = buttons(f); A.dialogs.push({ title: text(f.kids[0]), text: text(f), buttons: bs.map(text), primary: bs.filter((b) => /primary/.test(b.props.class)).map(text) });
      const want = choose(text(f.kids[0]), bs.map(text)); const b = bs.find((x) => text(x) === want); if (b) b.props.onclick(); else resolve(null);
    }) });
  registry.inits = inits;
  return A;
}
const readBack = async (bytes) => { const d = new CadDocument(); d.load(await parse(bytes), 'b.dwg'); return d; };
const linesAt = (doc, x) => [...doc.items.values()].filter((it) => it.e.type === 'LINE' && it.e.startPoint.x === x).length;

test('TEXTSIZE değişince var olan DWG üzerine kayıtta yazılır; ikinci kayıtta yeniden yazılmaz', async () => {
  const { bindTextSize } = await import('../src/props/current.js');
  const A = await app0(R2018); A.app.doc = A.doc; bindTextSize(A.app);
  A.doc._dwgSrc.textSize = 2.5; A.app.textHeight = 180; during.calls = 0;
  assert.equal(await A.ui.saveBackDwg(), true);
  assert.equal(A.dialogs.length, 0, JSON.stringify(A.dialogs)); assert.equal(during.calls, 1);
  assert.equal((await parse(A.saves[0].data)).srcHeader.TEXTSIZE, 180);
  assert.equal(A.doc._dwgSrc.textSize, 180);
  await A.ui.saveBackDwg(); assert.equal(during.calls, 1, 'dosyada zaten var');
});

test('pano verisi DWG\'ye yazılmadan önce adıyla bir kez sorulur; .vcad önerilir, seçilirse DWG yazılmaz', async () => {
  const had = registry.fileTabs; let pano = true; registry.fileTabs = { hasProject: () => pano };
  try {
    let ans = 'DWG olarak kaydet', vcad = 0;
    const A = await app0(R2018, { choose: () => ans }); A.app.fileOps = { saveVcad: () => { vcad++; } };
    A.doc.addEntities('x', [LINE(1001)]);
    assert.equal(await A.ui.saveBackDwg(), true);
    assert.equal(A.dialogs.length, 1); assert.match(A.dialogs[0].text, /pano cetvelleri, devreler/); assert.deepEqual(A.dialogs[0].primary, ['.vcad olarak kaydet']);
    assert.equal(A.saves.length, 1);
    A.doc.addEntities('x', [LINE(1002)]); await A.ui.saveBackDwg();
    assert.equal(A.dialogs.length, 1, 'aynı oturumda yeniden sorulmaz'); assert.equal(A.saves.length, 2);
    ans = '.vcad olarak kaydet'; const B = await app0(R2018, { choose: () => ans }); B.app.fileOps = A.app.fileOps; B.doc.addEntities('x', [LINE(1001)]);
    await B.ui.saveBackDwg(); await new Promise((r) => { setTimeout(r, 5); });
    assert.equal(B.saves.length, 0); assert.equal(vcad, 1); assert.equal(B.doc.dirty, true);
    pano = false; ans = null; await B.ui.saveBackDwg(); assert.equal(B.dialogs.length, 1); assert.equal(B.saves.length, 1);
    // deneysel DWG kopyası: ilk pencerede söylenir
    pano = true; const { runDwgOut } = await import('../src/ext/dwgout.js'); await runDwgOut();
    assert.match(B.dialogs[1].text, /pano cetvelleri, devreler/); assert.ok(B.dialogs[1].buttons.includes('.vcad olarak kaydet'));
  } finally { registry.fileTabs = had; }
});

test('2: kayıt sürerken yapılan düzenleme "kaydedildi" sayılmaz ve sonraki kayıtta yazılır', async () => {
  const A = await app0(); const [a] = A.doc.addEntities('x', [LINE(1001)]);
  during.fn = () => { A.doc.addEntities('x', [LINE(2002)]); A.doc.modifyIds('x', [a], (e) => { e.endPoint = { x: 7, y: 7, z: 0 }; }); };
  assert.equal(await A.ui.saveBackDwg(), true);
  assert.equal(A.saves.length, 1);
  const first = await readBack(A.saves[0].data); assert.equal(linesAt(first, 1001), 1); assert.equal(linesAt(first, 2002), 0);
  assert.equal(A.doc.dirty, true, 'yazılmayan düzenleme var'); assert.ok(A.toasts.some(([m, e]) => e && /dosyada YOK/.test(m)));
  const p = planInplace(A.doc, A.doc._dwgInplace); assert.deepEqual(p.counts, { modify: 1, add: 1, delete: 0 });
  await A.ui.saveBackDwg();
  const second = await readBack(A.saves[1].data); assert.equal(linesAt(second, 1001), 1); assert.equal(linesAt(second, 2002), 1);
  assert.deepEqual([...second.items.values()].find((it) => it.e.startPoint?.x === 1001).e.endPoint, { x: 7, y: 7, z: 0 });
  assert.equal(A.doc.dirty, false);
  // değişiklik yoksa üçüncü kayıt işlem üretmez; geri al → silme planlanır, yinele → yeniden aynı
  assert.equal(planInplace(A.doc, A.doc._dwgInplace).ops.length, 0);
  A.doc.undo(); A.doc.undo(); assert.deepEqual(planInplace(A.doc, A.doc._dwgInplace).counts, { modify: 1, add: 0, delete: 1 });
  A.doc.redo(); A.doc.redo(); assert.equal(planInplace(A.doc, A.doc._dwgInplace).ops.length, 0);
});

test('2: kaydetme penceresi açıkken yapılan düzenleme de korunur', async () => {
  const A = await app0(R2018, { path: null, pick: 'C:/x/b.dwg', onSave: (x) => x.doc.addEntities('x', [LINE(2002)]) });
  A.doc.addEntities('x', [LINE(1001)]);
  await A.ui.saveBackDwg();
  assert.equal(A.doc.dirty, true); assert.equal(planInplace(A.doc, A.doc._dwgInplace).counts.add, 1);
});

test('2: aynı anda ikinci kayıt başlamaz; kayıt sırasında başka çizim açılırsa hiçbir şey yazılmaz', async () => {
  const A = await app0(); A.doc.addEntities('x', [LINE(1)]); const n = during.calls;
  const one = A.ui.saveBackDwg(); assert.equal(await A.ui.saveBackDwg(), true); await one;
  assert.equal(during.calls, n + 1); assert.equal(A.saves.length, 1);
  const B = await app0(); B.doc.addEntities('x', [LINE(1)]); const other = await parse(R2000, 'c.dwg');
  during.fn = () => { B.doc.load(other, 'c.dwg'); B.app.fileName = 'c.dwg'; B.app.filePath = 'C:/x/c.dwg'; };
  await B.ui.saveBackDwg();
  assert.equal(B.saves.length, 0); assert.equal(B.doc._dwgSrc.version, 'AC1015'); assert.ok(B.toasts.some(([m, e]) => e && /başka bir çizim/.test(m)));
});

test('2: yazım hatası bildirilir, çizim kaydedilmemiş kalır; .vcad açılınca önceki DWG baytları bırakılır', async () => {
  const err = console.error; console.error = () => {};
  try {
    const A = await app0(R2018, { onSave: () => { throw new Error('EBUSY'); } }); A.doc.addEntities('x', [LINE(1)]);
    assert.equal(await A.ui.saveBackDwg(), true); assert.equal(A.doc.dirty, true); assert.ok(A.toasts.some(([m, e]) => e && /EBUSY/.test(m)));
    A.doc.loadNative(A.doc.toNative(), 'a.dwg'); assert.equal(A.doc._dwgSrc, null); assert.equal(A.ui.inplaceState(A.doc).ok, false);
  } finally { console.error = err; }
});

test('3a: DXF kayıt yolu DWG için kullanılmaz: .dxf dosyasının üzerine DWG baytları yazılmaz', async () => {
  const A = await app0(R2018, { path: null, pick: 'C:/x/a.dwg' }); A.app.savePath = 'C:/x/a_rev.dxf'; A.doc.addEntities('x', [LINE(1)]);
  await A.ui.saveBackDwg();
  assert.equal(A.saves[0].path, null, 'yol sorulmalı'); assert.equal(A.saves[0].defaultName, 'a.dwg');
  assert.equal(A.app.savePath, 'C:/x/a_rev.dxf'); assert.equal(A.app.filePath, 'C:/x/a.dwg');
  await A.ui.saveBackDwg(); assert.equal(A.saves[1].path, 'C:/x/a.dwg');
  const B = await app0(R2018, { path: 'C:/x/proje.vcad', pick: null }); await B.ui.saveBackDwg(); assert.equal(B.saves[0].path, null);
});

test('3b: DWG kaydı app.savePath\'i değiştirmez (sonraki DXF kaydı DWG\'nin üzerine yazmaz); Farklı kaydet özgün dosyayı bırakır', async () => {
  const A = await app0(R2018, { pick: 'C:/y/yeni.dwg' }); A.doc.addEntities('x', [LINE(1)]);
  await A.ui.saveBackDwg(); assert.equal(A.app.savePath, null); assert.equal(A.saves[0].path, 'C:/x/a.dwg');
  await A.ui.saveBackDwg({ saveAs: true }); assert.equal(A.saves[1].path, null);
  assert.equal(A.app.filePath, 'C:/y/yeni.dwg'); assert.equal(A.app.fileName, 'yeni.dwg');
  await A.ui.saveBackDwg(); assert.equal(A.saves[2].path, 'C:/y/yeni.dwg', 'Farklı kaydet sonrası özgün dosyaya yazılmaz');
});

test('6: denenmemiş sürüm (R2010/R2013): varsayılan yedek yazıcı, yerinde kayıt açık seçimle ve yeni dosya adıyla', async () => {
  const mark = (A) => { A.doc._dwgSrc.version = 'AC1027'; };
  const A = await app0(); mark(A); A.doc.addEntities('x', [LINE(1)]); await A.ui.saveBackDwg();
  assert.equal(A.saves.length, 0); assert.equal(A.dialogs.length, 1); assert.match(A.dialogs[0].title, /denenmedi/); assert.deepEqual(A.dialogs[0].primary, ['DWG R2000 kopyası olarak kaydet']);
  assert.equal(A.doc.dirty, true);
  const B = await app0(R2018, { pick: 'C:/x/kopya.dwg', choose: (_t, bs) => bs.find((b) => /Yine de yerinde/.test(b)) }); mark(B); B.doc.addEntities('x', [LINE(1)]); await B.ui.saveBackDwg();
  assert.equal(B.saves.length, 1); assert.equal(B.saves[0].path, null, 'özgün dosyanın üzerine sessizce yazılmaz');
});

// ---------------------------------------------------------------- ikinci tur: diskte değişen DWG
test('diskte değişen DWG: ana süreç çakışma bildirirse üzerine yazılmaz; yalnız farklı adla kaydedilebilir', async () => {
  const { createHash } = await import('node:crypto'); const sha = (b) => createHash('sha256').update(b).digest('hex');
  const clash = (_A, o) => (o.path ? { conflict: true, path: o.path } : null);
  const A = await app0(R2018, { onSave: clash }); A.doc.addEntities('x', [LINE(1)]);
  await A.ui.saveBackDwg();
  assert.deepEqual(A.saves[0].expect, { size: R2018.length, sha256: sha(R2018) });
  assert.equal(A.saves.length, 1); assert.match(A.dialogs[0].title, /diskte değişmiş/); assert.equal(A.dialogs[0].buttons.length, 2);
  assert.equal(A.doc.dirty, true); assert.equal(planInplace(A.doc, A.doc._dwgInplace).counts.add, 1); assert.equal(A.app.dwgSaved, undefined);
  const B = await app0(R2018, { onSave: clash, pick: 'C:/x/benim.dwg', choose: (_t, bs) => bs.find((b) => /Farklı adla/.test(b)) }); B.doc.addEntities('x', [LINE(1)]);
  await B.ui.saveBackDwg();
  assert.equal(B.saves.length, 2); assert.equal(B.saves[1].path, null); assert.equal(B.saves[1].expect, undefined);
  assert.equal(B.app.filePath, 'C:/x/benim.dwg'); assert.equal(B.doc.dirty, false);
  // sonraki kayıt yeni dosyanın baytlarını bekler
  B.doc.addEntities('x', [LINE(2)]); await B.ui.saveBackDwg();
  assert.equal(B.saves[2].expect.sha256, sha(B.saves[1].data));
});

test('DXF kaydından sonra DWGSAVEBACK: kilit / izleme yolu DWG\'ye, sonraki DXF kaydında yine DXF\'e döner', async () => {
  const { docPathOf } = await import('../src/checkout.js'); const { savePathNeedsRewrite } = await import('../src/ext-api.js');
  const A = await app0(); A.app.savePath = 'C:/x/a.dxf'; assert.equal(docPathOf(A.app), 'C:/x/a.dxf');
  A.doc.addEntities('x', [LINE(1)]); await A.ui.saveBackDwg(); assert.equal(docPathOf(A.app), 'C:/x/a.dwg');
  savePathNeedsRewrite(A.app.savePath); assert.equal(docPathOf(A.app), 'C:/x/a.dxf');
});

test('DXF olarak kaydedilmiş çizim DWG yazılınca o klasöre bağlı kalmaz: göreli ad DWG\'nin klasöründedir, eski DXF ezilmez', async () => {
  const { createSaver } = await import('../src/savedrawing.js');
  const A = await app0(R2018, { path: 'D:/source/A.dxf', pick: 'D:/rev/B.dwg' }); A.app.fileName = 'A_rev.dxf'; A.app.savePath = 'D:/source/A_rev.dxf'; A.app.filePath = 'D:/source/A_rev.dxf';
  A.doc.addEntities('x', [LINE(1)]); await A.ui.saveBackDwg();
  assert.equal(A.app.filePath, 'D:/rev/B.dwg');
  const sv = createSaver({ doc: A.doc, app: A.app, EXT: registry, h() {}, toast() {}, openDlg() {}, getSysvar: (_n, d) => d, desktop: { openPath: async () => null } });
  assert.equal((await sv.resolveTyped('A_rev.dxf', 'dxf2004')).path, 'D:/rev/A_rev.dxf');
  assert.equal(sv.target().kind, 'ask');
});

test('özgün sürümle başka klasöre kayıt: göreli dış referans yolu değişmediyse söylenir; aynı klasörde söylenmez', async () => {
  for (const [to, n] of [['C:/k/b.dwg', 1], ['C:/x/b.dwg', 0]]) {
    const A = await app0(R2018, { pick: to }), bitti = registry.dwgSameRest(A.doc);
    A.doc.blocks.set('ref', { name: 'ref', basePoint: { x: 0, y: 0, z: 0 }, entities: [], _xref: { path: '.\\ref.dxf', pathType: 'relative', found: 'C:\\x\\ref.dxf', file: 'ref.dxf', status: 'loaded' } }); bitti();
    assert.equal(await A.ui.saveBackDwg({ saveAs: true }), true);
    assert.equal(A.saves.length, 1, JSON.stringify(A.toasts)); assert.equal(A.toasts.filter(([m, err]) => err && /güncellenemedi \(\.\\ref\.dxf\)/.test(m)).length, n, JSON.stringify(A.toasts));
    const son = A.toasts.filter(([m]) => /özgün sürümle kaydedildi/.test(m)); assert.equal(A.toasts.at(-1), son[0], 'doğrulama notu ile uyarı tek bildirimdedir (ayrı yazılsa uyarı notu silerdi)');
    assert.deepEqual(son.map(([m, err]) => [m.includes(A.ui.INPLACE_VALIDATION_NOTE), /güncellenemedi/.test(m), err]), [[true, !!n, !!n]]);
  }
});
