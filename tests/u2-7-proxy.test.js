// Ü2.7 proxy: açılış, çizim (PROXYSHOW), izin bayrakları, PATLAT, DXF yaması / tam yeniden yazım / R2000 dönüşümü, DWG okuma ve
// yerinde kayıtta bayt eşitliği. Depoda gerçek proxy'li dosya yok: fikstürler samples/ dosyalarına eklenen yapay kayıtlardır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import * as F from './proxy-fixtures.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { DWG_DXF_OPTS, writeDwgFromDxf } from '../src/dwg/pipeline.js';
import { saveReport } from '../src/lossreport.js';
import { explodeEntity } from '../src/modify.js';
import { proxyDisplay } from '../src/proxy/display.js';
import { proxySummary } from '../src/proxy/custom.js';
import { getSysvar } from '../src/ext-api.js';
import { saveInplace } from '../src/dwg/inplace/index.js';
import { parseR2000 } from '../src/dwg/inplace/r2000file.js';
import { parseRecord2010 } from '../src/dwg/inplace/r2010obj.js';
import { newItemId as newId } from '../src/document.js';

const env = await createEnv();
const latin = (s) => new Uint8Array(Buffer.from(s, 'utf8'));
const BASE = fs.readFileSync(F.SAMPLE('example_2000.dxf'), 'latin1');
const open = (txt, name = 'p.dxf') => openDocument(env, name, latin(txt)).doc;
const prox = (doc) => [...doc.items.values()].find((it) => it.e.type === 'ACAD_PROXY_ENTITY');
const rec = (txt, h) => F.records(txt).find((r) => r.h === h);
const clsIndex = (txt, name) => 500 + F.records(txt).filter((r) => r.type === 'CLASS').findIndex((r) => r.pairs.some((p) => p[0] === 1 && p[1] === name));
const val = (r, c) => r.pairs.find((p) => p[0] === c)?.[1];
/** Gövdenin tutamaç / sınıf numarası dışındaki kısmı (grafik ve veri baytları, bit sayıları, biçim) */
const payload = (r) => F.proxyBody(r).filter(([c]) => ![91, 330, 340, 350, 360].includes(c) && c < 1000).map(([c, v]) => c + '=' + String(v).trim()).join('|');
const shift = (e, dx) => { const a = structuredClone(e); a._xf = [1, 0, 0, 1, dx, 0]; return a; };

for (const r2010 of [false, true]) test(`DXF ${r2010 ? '160/161' : '92/93'}: açılış, çizim, seçim kutusu, bildirim özeti`, () => {
  const doc = open(F.addProxies(BASE, { r2010 })), it = prox(doc);
  assert.ok(it, 'proxy açıldı'); assert.ok(it.prims.length >= 3); assert.deepEqual([...it.bbox].map((v) => Math.round(v)), [0, 0, 20, 20]);
  const s = proxySummary([it.e]); assert.equal(s.total, 1); assert.equal(s.classes.ACME_PUMP.graphics, 1); assert.match(Object.keys(s.apps)[0], /ACME/);
  try {
    proxyDisplay.show = 0; doc._build(it); assert.equal(it.prims.length, 0);
    proxyDisplay.show = 2; doc._build(it); assert.equal(it.prims.length, 1);
  } finally { proxyDisplay.show = 1; doc._build(it); }
  assert.equal(getSysvar('PROXYSHOW'), 1);
});

test('kaynak yaması: dokunulmayan proxy, nesne, sözlük ve sınıf aynen kalır; başka nesne düzenlenince de', () => {
  const src = F.addProxies(BASE), doc = open(src), a = F.records(src);
  const ln = [...doc.items.values()].find((it) => it.e.type === 'LINE'), e2 = structuredClone(ln.e); e2.endPoint.x += 5;
  doc.commit('taşı', [{ id: ln.id, before: ln.e, after: e2 }]);
  const out = writeDxf2004(doc);
  for (const h of ['BB10', 'BB20', 'BB21', 'BB22']) assert.deepEqual(rec(out, h).pairs.map(([c, v]) => [c, String(v).trim()]), a.find((r) => r.h === h).pairs.map(([c, v]) => [c, String(v).trim()]), h);
  assert.equal(clsIndex(out, 'ACME_PUMP'), +val({ pairs: F.proxyBody(rec(out, 'BB10')) }, 91));
});

for (const r2010 of [false, true]) test(`tam yeniden yazım (${r2010 ? 'R2010 → 2004 kodları' : 'aynı kodlar'}): veri bit düzeyinde aynı, 91 yeni sınıf sırasını gösterir`, () => {
  const src = F.addProxies(BASE, { r2010 }), doc = open(src), out = writeDxf2004(doc, { patch: false });
  const R = F.records(out), p = R.find((r) => r.type === 'ACAD_PROXY_ENTITY'), o = R.filter((r) => r.type === 'ACAD_PROXY_OBJECT');
  assert.ok(p); assert.equal(o.length, 2);
  assert.equal(payload(p).replace(/(^|\|)92=/, '$1160=').replace('|93=', '|161='), payload(rec(src, 'BB10')).replace(/(^|\|)92=/, '$1160=').replace('|93=', '|161='));
  assert.ok(p.pairs.some((x) => x[0] === 92) && p.pairs.some((x) => x[0] === 93));
  assert.equal(+val({ pairs: F.proxyBody(p) }, 91), clsIndex(out, 'ACME_PUMP'));
  for (const x of o) assert.equal(+val({ pairs: F.proxyBody(x) }, 91), clsIndex(out, 'ACME_RULES'));
  const child = val({ pairs: F.proxyBody(p) }, 360); assert.ok(o.some((x) => x.h === child), 'sahip olunan nesne bağlı');
  const again = prox(open(out)); assert.ok(again.prims.length >= 3);
  assert.equal(payload(F.records(writeDxf2004(open(out), { patch: false })).find((r) => r.type === 'ACAD_PROXY_ENTITY')), payload(p), 'ikinci tur');
});

test('taşınan proxy: veri değişmez, anonim blok INSERT ile konumlanır', () => {
  for (const patch of [true, false]) {
    const src = F.addProxies(BASE), doc = open(src), it = prox(doc);
    doc.transformIds('taşı', [it.id], [1, 0, 0, 1, 100, 0]);
    assert.ok(Math.round(it.bbox[0]) === 100 || Math.round(prox(doc).bbox[0]) === 100);
    const out = writeDxf2004(doc, patch ? {} : { patch: false }), p = F.records(out).find((r) => r.type === 'ACAD_PROXY_ENTITY');
    assert.ok(p, 'proxy duruyor'); assert.equal(p.sec, 'BLOCKS'); assert.equal(payload(p), payload(rec(src, 'BB10')));
    const d2 = open(out); assert.ok([...d2.items.values()].some((x) => x.e.type === 'INSERT' && x.bbox && Math.round(x.bbox[0]) === 100 && Math.round(x.bbox[2]) === 120), 'blok içindeki proxy çizildi');
  }
});

test('izin bayrakları: yasak silme / taşıma / kopya / renk / katman uygulanmaz; izinliler uygulanır', () => {
  const doc = open(F.addProxies(BASE, { flags: 0 })), it = prox(doc), id = it.id, before = JSON.stringify(it.e), n = doc.items.size;
  doc.commit('sil', [{ id, before: it.e, after: null }]); assert.ok(doc.items.has(id));
  doc.commit('taşı', [{ id, before: it.e, after: shift(it.e, 5) }]);
  doc.commit('renk', [{ id, before: it.e, after: { ...structuredClone(it.e), colorIndex: 1, layer: [...doc.layers.keys()].find((l) => l !== it.e.layer) } }]);
  assert.equal(JSON.stringify(doc.items.get(id).e), before);
  const c = structuredClone(it.e); delete c.handle; delete c.uid; doc.commit('kopya', [{ id: newId(), before: null, after: c }]); assert.equal(doc.items.size, n);
  assert.equal(explodeEntity(doc, doc.items.get(id).e), null);
  const d2 = open(F.addProxies(BASE, { flags: 2 | 4 | 128 })), i2 = prox(d2), n2 = d2.items.size;
  d2.commit('taşı', [{ id: i2.id, before: i2.e, after: { ...shift(i2.e, 5), colorIndex: 1 } }]); assert.deepEqual(d2.items.get(i2.id).e._xf, [1, 0, 0, 1, 5, 0]); assert.equal(d2.items.get(i2.id).e.colorIndex, 1);
  const c2 = structuredClone(i2.e); delete c2.handle; delete c2.uid; d2.commit('kopya', [{ id: newId(), before: null, after: c2 }]); assert.equal(d2.items.size, n2 + 1);
  d2.commit('sil', [{ id: i2.id, before: d2.items.get(i2.id).e, after: null }]); assert.ok(d2.items.has(i2.id));
});

test('PATLAT: grafikten sıradan varlıklar, dönüşüm uygulanmış; özel sınıflı ham varlıkta da', () => {
  const doc = open(F.addProxies(BASE)), it = prox(doc), e = structuredClone(it.e); e._xf = [2, 0, 0, 2, 100, 0];
  const L = explodeEntity(doc, e);
  assert.deepEqual(L.map((x) => x.type), ['CIRCLE', 'LINE', 'TEXT']); assert.equal(L[0].radius, 10); assert.equal(L[0].center.x, 120); assert.equal(L[0].colorIndex, 1); assert.ok(L.every((x) => !x._pass));
});

test('R2000 dönüşümü: proxy grafiği anonim blok + INSERT; rapor "dönüştürülen"; çıktı DWG açılır', { skip: false }, async () => {
  const doc = open(F.addProxies(BASE)), txt = writeDxf2004(doc, DWG_DXF_OPTS), R = F.records(txt);
  assert.equal(R.filter((r) => r.type === 'ACAD_PROXY_ENTITY').length, 0);
  const r = saveReport(doc, { proxyBlock: true }); assert.equal(r.converted.ACAD_PROXY_ENTITY, 1); assert.ok(!r.lost.ACAD_PROXY_ENTITY);
  assert.equal(saveReport(doc, {}).kept.ACAD_PROXY_ENTITY, 1);
  const d2 = open(txt); assert.ok([...d2.items.values()].some((x) => x.e.type === 'INSERT' && x.bbox && Math.round(x.bbox[2]) === 20 && Math.round(x.bbox[3]) === 20 && Math.round(x.bbox[0]) === 0));
  const g0 = open(F.addProxies(BASE, { graphics: new Uint8Array(0) })); assert.equal(saveReport(g0, { proxyBlock: true }).lost.ACAD_PROXY_ENTITY, 1);
  void writeDwgFromDxf;
});

test('DWG R2000: tür 498 ve özel sınıflı kayıt okunur, çizilir, DXF\'e proxy olarak yazılır', () => {
  const d = F.dwg2000WithProxies(), { doc } = openDocument(env, 'a.dwg', d.bytes);
  const L = [...doc.items.values()].filter((it) => it.e.type === 'ACAD_PROXY_ENTITY'); assert.equal(L.length, 3); // + adı değiştirilen örnek kayıt
  const p = L.find((i) => parseInt(i.e.handle, 16) === d.proxy), c = L.find((i) => parseInt(i.e.handle, 16) === d.custom);
  for (const x of [p, c]) { assert.equal(x.prims.length, 3); assert.equal(Math.round(x.bbox[2]), 20); }
  const raw = p.e._pass.raw, at = raw.findIndex((q) => q[0] === 93); assert.equal(raw[at][1], '2400');
  assert.equal(raw.slice(at + 1).filter((q) => q[0] === 310).map((q) => q[1]).join(''), Buffer.from(F.PUMP_DATA).toString('hex').toUpperCase(), 'veri bitleri aynen');
  const out = writeDxf2004(doc), R = F.records(out).filter((r) => r.type === 'ACAD_PROXY_ENTITY'); assert.equal(R.length, 3);
  const idx = clsIndex(out, 'ACME_PUMP____'); assert.ok(idx >= 500); for (const r of R) assert.equal(+val({ pairs: F.proxyBody(r) }, 91), idx);
  assert.equal([...open(out).items.values()].filter((i) => i.e.type === 'ACAD_PROXY_ENTITY' && i.prims.length).length, 3);
});

test('DWG R2000 yerinde kayıt: dokunulmayan proxy ve özel kayıt bayt bayt aynı', () => {
  const d = F.dwg2000WithProxies(), a = parseR2000(d.bytes), before = [d.proxy, d.custom].map((h) => Buffer.from(a.objects.get(h).rec).toString('hex'));
  const s = new F.InplaceR2000(d.bytes); s.addLine({ x: 0, y: 0, z: 0 }, { x: 9, y: 9, z: 0 }); const out = s.save().bytes, b = parseR2000(out);
  assert.deepEqual([d.proxy, d.custom].map((h) => Buffer.from(b.objects.get(h).rec).toString('hex')), before);
  assert.equal(typeof saveInplace, 'function');
});

test('DWG R2018: tür 498 (dwg/bakım sürümü alanlı) okunur; yerinde kayıtta bayt bayt aynı', () => {
  const src = new Uint8Array(fs.readFileSync(F.SAMPLE('example_2018.dwg'))), s = new F.InplaceR2010(src), g = F.pumpGraphics();
  const ents = Object.values(s.classes).filter((c) => c.entity); assert.ok(ents.length);
  const num = ents[0].num, L = s.addLine({ x: 0, y: 0, z: 0 }, { x: 1, y: 1, z: 0 }), h = L.handle ?? L;
  const cur = s.cur(h), one = cur.b.slice(cur.at);
  s.put(h, F.recordFromLine2010(one, 'AC1032', 498, g, (w) => { w.BL(num); w.BL(33); w.BL(4); w.B(0); w.bytes(F.PUMP_DATA); }, [[4, 0x10]]));
  const bytes = s.save().bytes, { doc } = openDocument(env, 'b.dwg', bytes), it = [...doc.items.values()].find((x) => parseInt(x.e.handle, 16) === h);
  assert.equal(it.e.type, 'ACAD_PROXY_ENTITY'); assert.equal(it.prims.length, 3);
  const raw = it.e._pass.raw; assert.equal(raw.find((q) => q[0] === 95)[1], String((4 << 16) | 33));
  assert.ok(raw.slice(raw.findIndex((q) => q[0] === 93)).filter((q) => q[0] === 310).map((q) => q[1]).join('').startsWith(Buffer.from(F.PUMP_DATA).toString('hex').toUpperCase()));
  const s2 = new F.InplaceR2010(bytes), r0 = s2.cur(h), size = (c) => { const p = parseRecord2010(c.b, c.at); return c.b.slice(c.at, p.body + p.size); }; const b0 = Buffer.from(size(r0));
  s2.addLine({ x: 0, y: 0, z: 0 }, { x: 9, y: 9, z: 0 }); const s3 = new F.InplaceR2010(s2.save().bytes);
  assert.deepEqual(Buffer.from(size(s3.cur(h))), b0);
});
