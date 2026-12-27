// AutoCAD'in yay uzunluğu ölçüsü (ARC_DIMENSION, resmi "*D4" bloğunda) WBLOCK'ta ve blok içinde kaybolmaz; dış referans, dosya normal
// açılınca ham kayıttan kurulan nesneleri (REGION, ağ, yay uzunluğu ölçüsü) de gösterir. Kaynak: samples/ (AutoCAD örnekleri).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument, sampleSources } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { wblockNative, wblockDxf } from '../src/block/wblock.js';
import { blockUsage, dependentBlocks } from '../src/block/core.js';
import { purgeInfo } from '../src/modify.js';
import { bindXref } from '../src/xref.js';
import { parseDrawing } from '../src/parsecore.js';
import { completeXrefDb, hasRawOnly } from '../src/xrefpass.js';
import { _xrefInternals as X } from '../src/ext/xref.js';

const env = await createEnv(), KAYNAK = sampleSources().filter((s) => /^example_/.test(s.name));
const enc = (s) => (typeof s === 'string' ? new TextEncoder().encode(s) : s);
const kur = (doc) => { setHost({ app: { parseCad: async (n, b) => ({ db: parseDrawing(env.lib, env.consts, n, b) }), message() {} }, editor: { sel: new Set(), doc, run() {} }, doc, modelDoc: doc, renderer: { request() {} }, h: () => ({}), $: () => null, toast() {} }); return doc; };
const ac = (ad, veri) => kur(openDocument(env, ad, enc(veri)).doc);
const kaynak = (ad) => KAYNAK.find((s) => s.name === ad);
const yay = (d) => [...d.items.values()].find((i) => i.e.type === 'ARC_DIMENSION');
const ekle = (name) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const kopya = (e) => { const c = structuredClone(e); delete c.uid; delete c.handle; return c; };
// tablo normal açılışta ızgara INSERT'ine çevrilir, referansta kendi bloğuyla ACAD_TABLE kalır
const say = (list) => list.reduce((o, e) => { const k = e.type === 'ACAD_TABLE' ? 'INSERT' : e.type; o[k] = (o[k] || 0) + 1; return o; }, {});

test('WBLOCK: yay uzunluğu ölçüsü resmiyle birlikte yazılır (nesne, blok ve ekleme kaynağı; DXF ve .vcad)', () => {
  const s = kaynak('example_2000.dxf'), d = ac(s.name, s.bytes), a = yay(d), n = a.prims.length;
  assert.equal(a.e.name, '*D4'); assert.ok(n > 5);
  d.blocks.set('YAY', { name: 'YAY', basePoint: { x: 0, y: 0, z: 0 }, entities: [kopya(a.e)] });
  const [ins] = d.addEntities('x', [ekle('YAY')]);
  assert.ok(dependentBlocks(d.blocks, ['*D4']).has('YAY')); assert.ok(blockUsage(d).get('*D4').model >= 1); assert.ok(!purgeInfo(d).blocks.includes('*D4'));
  for (const o of [{ source: 'objects', ids: [a.id] }, { source: 'block', name: 'YAY' }, { source: 'objects', ids: [ins] }]) {
    const w = wblockNative(d, o), v = new CadDocument(); assert.ok(w.native.blocks.some((b) => b.name === '*D4'));
    v.loadNative(decodeVcad(encodeVcad(w.native).data).obj, 'w.vcad');
    for (const q of [ac('w.dxf', wblockDxf(w.native, 'w.dxf')), v]) { assert.equal(q.items.size, 1); assert.equal([...q.items.values()][0].prims.length, n, JSON.stringify(o)); }
  }
});

test('blok içindeki yay uzunluğu ölçüsü dosya açılınca çizilir (iç içe blokta da)', () => {
  for (const s of KAYNAK) {
    const d = ac(s.name, s.bytes), a = yay(d); if (!a) continue;
    d.blocks.set('YAY', { name: 'YAY', basePoint: { x: 0, y: 0, z: 0 }, entities: [kopya(a.e)] }); d.blocks.set('DIS', { name: 'DIS', basePoint: { x: 0, y: 0, z: 0 }, entities: [ekle('YAY')] });
    d.addEntities('x', [ekle('YAY'), ekle('DIS')]);
    const q = ac('a.dxf', writeDxf2004(d));
    for (const ad of ['YAY', 'DIS']) { const it = [...q.items.values()].find((i) => i.e.name === ad), n = it.prims.length; q._build(it); assert.ok(n > 5, `${s.name} ${ad}: ${n}`); assert.equal(n, it.prims.length); }
  }
});

test('dış referans: normal açılışta görünen her nesne referansta da vardır; bağlanınca dosyaya yazılır', async () => {
  assert.ok(KAYNAK.length >= 3);
  for (const [k, s] of KAYNAK.entries()) {
    const mode = k % 2 ? 'bind' : 'insert'; // bind: katmanlar P$0$ önekini alır
    const src = ac(s.name, s.bytes), beklenen = say([...src.items.values()].map((i) => i.e).filter((e) => e.type !== 'VIEWPORT'));
    const h = kur(new CadDocument()); h.units = src.units;
    const prep = await X.prepare(h, 'P', { name: s.name, data: enc(s.bytes).slice().buffer });
    X.applyPrepared(h, prep, { attach: true });
    const B = h.blocks.get('P'); assert.deepEqual(say(B.entities), beklenen, s.name);
    for (const e of B.entities) if (e.type === 'ARC_DIMENSION') { assert.equal(e.name, 'P|*D4'); assert.ok(h.blocks.has(e.name)); assert.match(e.layer, /^P\|/); }
    const [id] = h.addEntities('i', [ekle('P')]), n = h.items.get(id).prims.length;
    bindXref(h, 'P', { mode }); assert.deepEqual(say(h.blocks.get('P').entities), beklenen, `${s.name} bağlı`);
    const q = ac('b.dxf', writeDxf2004(h)), it = [...q.items.values()].find((i) => i.e.name === 'P');
    // ham kayıttan gelenler türü, sayısı ve katmanıyla yazılır (yazıcının öbür türlerdeki bilinen sadeleştirmeleri burada sınanmaz)
    const oz = (l) => l.filter((e) => /^(REGION|POLYLINE|ARC_DIMENSION)$/.test(e.type)).map((e) => `${e.type} ${e.layer}`).sort();
    assert.ok(oz(h.blocks.get('P').entities).length >= 3); assert.deepEqual(oz(q.blocks.get('P').entities), oz(h.blocks.get('P').entities), `${s.name} DXF`);
    assert.ok(it.prims.length >= n * 0.9, `${s.name}: ${it.prims.length} / ${n}`);
  }
});

test('ham kaydı olmayan dosyada geçici belge kurulmaz; verilen veri değişmez', async () => {
  const d = new CadDocument(); d.addEntities('c', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 0, z: 0 } }]);
  const u = enc(writeDxf2004(d)), db = parseDrawing(env.lib, env.consts, 'c.dxf', u.slice().buffer);
  assert.equal(hasRawOnly(db), false); assert.equal(await completeXrefDb(db, 'c.dxf'), db);
  const s = kaynak('example_2000.dxf'), k = parseDrawing(env.lib, env.consts, s.name, enc(s.bytes).slice().buffer), n = k.entities.length;
  assert.equal(hasRawOnly(k), true); const r = await completeXrefDb(k, s.name); assert.equal(k.entities.length, n); assert.ok(r.entities.length > n);
});
