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

import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { fixDxfProxies } from '../src/proxy/dxfproxy.js';
import { attachGraphicProxies } from '../src/proxy/dwgproxy.js';
import { proxyShapes } from '../src/proxy/snap.js';
import { bytesToChunks } from '../src/proxy/data.js';
import { tess, newTessPass, I } from '../src/geometry.js';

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

test('R2000 dönüşümü: proxy grafiği anonim blok + INSERT; rapor "dönüştürülen"; grafiksiz proxy kayıp', async () => {
  const doc = open(F.addProxies(BASE)), txt = writeDxf2004(doc, DWG_DXF_OPTS), R = F.records(txt);
  assert.equal(R.filter((r) => r.type === 'ACAD_PROXY_ENTITY').length, 0);
  const r = saveReport(doc, { proxyBlock: true }); assert.equal(r.converted.ACAD_PROXY_ENTITY, 1); assert.ok(!r.lost.ACAD_PROXY_ENTITY);
  assert.equal(saveReport(doc, {}).kept.ACAD_PROXY_ENTITY, 1);
  const d2 = open(txt); assert.ok([...d2.items.values()].some((x) => x.e.type === 'INSERT' && x.bbox && Math.round(x.bbox[2]) === 20 && Math.round(x.bbox[3]) === 20 && Math.round(x.bbox[0]) === 0));
  const g0 = open(F.addProxies(BASE, { graphics: new Uint8Array(0) })); assert.equal(saveReport(g0, { proxyBlock: true }).lost.ACAD_PROXY_ENTITY, 1);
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

const quiet = (fn) => { const L = console.log, W = console.warn; console.log = console.warn = () => {}; try { return fn(); } finally { console.log = L; console.warn = W; } };

test('DWG yerinde kayıt (üretim yolu): başka nesne düzenlenince proxy baytları aynı; proxy düzenlenirse yerinde kayıt reddedilir', () => {
  const d = F.dwg2000WithProxies(4095), load = () => { const { doc, db } = openDocument(env, 'a.dwg', d.bytes); return { doc, snap: snapshotDoc(doc, db.dwgSource) }; };
  const pick = (doc) => [...doc.items.values()].find((i) => parseInt(i.e.handle, 16) === d.proxy);
  const { doc, snap } = load(), ln = [...doc.items.values()].find((i) => i.e.type === 'LINE'); doc.transformIds('t', [ln.id], [1, 0, 0, 1, 3, 0]);
  const p = planInplace(doc, snap); assert.ok(p.ok); const r = quiet(() => saveInplace(d.bytes, p.ops, { lib: env.lib })); assert.ok(r.ok, r.reason);
  const a = parseR2000(d.bytes), b = parseR2000(r.bytes); for (const h of [d.proxy, d.custom]) assert.deepEqual(Buffer.from(b.objects.get(h).rec), Buffer.from(a.objects.get(h).rec));
  const edits = { taşı: (x, i) => x.transformIds('t', [i.id], [1, 0, 0, 1, 50, 0]), renk: (x, i) => x.commit('r', [{ id: i.id, before: i.e, after: { ...structuredClone(i.e), colorIndex: 3 } }]), sil: (x, i) => x.commit('s', [{ id: i.id, before: i.e, after: null }]),
    kopya: (x, i) => { const c = structuredClone(i.e); delete c.handle; delete c.uid; x.commit('k', [{ id: newId(), before: null, after: c }]); } };
  for (const [k, fn] of Object.entries(edits)) { const L = load(); fn(L.doc, pick(L.doc)); const q = planInplace(L.doc, L.snap); assert.equal(q.ok, false, k); assert.match(q.reasons.join(), /PROXY/, k); }
});

test('blok tanımındaki proxy blokta kalır (LibreDWG model uzayına koyuyordu) ve kayıtta yerinde yazılır', () => {
  const doc = open(F.addProxies(BASE)), it = prox(doc); doc.transformIds('t', [it.id], [1, 0, 0, 1, 100, 0]);
  const src = writeDxf2004(doc, { patch: false }), d2 = open(src); // proxy artık anonim blokta
  assert.equal(prox(d2), undefined, 'model uzayında proxy yok');
  assert.equal([...d2.blocks.values()].flatMap((b) => b.entities || []).filter((e) => e.type === 'ACAD_PROXY_ENTITY').length, 1);
  for (const o of [{}, { patch: false }]) assert.deepEqual(F.records(writeDxf2004(d2, o)).filter((r) => r.type === 'ACAD_PROXY_ENTITY').map((r) => r.sec), ['BLOCKS']);
  // 160/161: verisiz hayalet kopya yok
  assert.equal([...open(F.addProxies(BASE, { r2010: true })).items.values()].filter((i) => i.e.type === 'ACAD_PROXY_ENTITY').length, 1);
});

test('fixDxfProxies: sahibi uyuşmayan / dosyada olmayan kayıt çıkarılır, doğru kayıt ve başka türler kalır', () => {
  const P = (handle, own, type = 'ACAD_PROXY_ENTITY') => ({ type, handle, ownerBlockRecordSoftId: own }), good = P('A1', '1F'), ln = P('A9', '77', 'LINE');
  const out = { entities: [good, P('A2', '1F'), P('FF', '1F'), ln], blocks: [{ name: '*Model_Space', entities: [good, P('A2', '1F')] }, { name: 'B', entities: null }] };
  assert.equal(fixDxfProxies(out, { ents: { A1: { t: 'ACAD_PROXY_ENTITY', raw: [], own: '1F' }, A2: { t: 'ACAD_PROXY_ENTITY', raw: [], own: '2A' } } }), 3);
  assert.deepEqual(out.entities, [good, ln]); assert.deepEqual(out.blocks[0].entities, [good]);
});

test('R2000 DWG çıktısı: proxy grafiği blokta; proxy nesnesi hiç yazılmaz ve kayıp raporuna geçer', () => {
  const doc = open(F.addProxies(BASE)), txt = writeDxf2004(doc, DWG_DXF_OPTS), R = F.records(txt);
  assert.equal(R.filter((r) => /PROXY/.test(r.type)).length, 0); assert.ok(!/ACME_KURAL[\s\S]{0,40}BB22/.test(txt));
  const dict = R.find((r) => r.type === 'DICTIONARY' && r.pairs.some((p) => p[1] === 'ACME_KURAL')); assert.ok(dict, 'sözlüğün kendisi durur');
  assert.ok(!R.some((r) => r.pairs.some((p) => p[0] === 3 && p[1] === 'KURAL1')), 'boşa çıkan girdi yok');
  assert.equal(saveReport(doc, { proxyBlock: true }).lost.ACAD_PROXY_OBJECT, 2); assert.equal(saveReport(doc, {}).lost.ACAD_PROXY_OBJECT, undefined);
  const b = quiet(() => writeDwgFromDxf(txt, { lib: env.lib, backend: 'js', dwgType: 0 })).bytes, d2 = openDocument(env, 'c.dwg', b).doc;
  assert.ok([...d2.items.values()].some((x) => x.e.type === 'INSERT' && x.bbox && [...x.bbox].map(Math.round).join() === '0,0,20,20' && x.prims.length === 3));
  assert.equal([...parseR2000(b).objects.values()].filter((o) => o.type === 498 || o.type === 499).length, 0);
});

test('özel sınıflı DXF varlığı (proxy değil, kendi adıyla): grafiği çizilir, patlatılır, ham kayıt korunur; R2004 DWG yolunda yalnız grafik', () => {
  const g = F.pumpGraphics(), P = F.toPairs(BASE); F.insertBefore(P, 'CLASSES', F.cls('ACME_VANA', 'AcmeVana', 'ACME', 4095));
  F.insertBefore(P, 'ENTITIES', [[0, 'ACME_VANA'], [5, 'BC01'], [330, '1F'], [100, 'AcDbEntity'], [8, '0'], [92, String(g.length)], ...bytesToChunks(g), [100, 'AcmeVana'], [70, '7'], [40, '1.25']]);
  const doc = open(F.toText(P)), it = [...doc.items.values()].find((i) => i.e.type === 'ACME_VANA'); assert.ok(it); assert.equal(it.prims.length, 3);
  assert.equal(explodeEntity(doc, it.e).length, 3); assert.equal(proxySummary([it.e]).classes.ACME_VANA.n, 1);
  for (const o of [{}, { patch: false }]) { const r = F.records(writeDxf2004(doc, o)).find((x) => x.type === 'ACME_VANA'); assert.ok(r.pairs.some((p) => p[0] === 40 && p[1].trim() === '1.25')); assert.equal(r.pairs.filter((p) => p[0] === 310).map((p) => p[1]).join(''), Buffer.from(g).toString('hex').toUpperCase()); }
  const e = { type: 'ACAD_PROXY_ENTITY', handle: '55', layer: '0', graphicsData: Buffer.from(g).toString('hex'), applicationEntityClassId: 500 }, out = { entities: [e], blocks: [], layers: [], ltypes: [] };
  assert.equal(attachGraphicProxies(out, [{ dxfName: 'ACME_X', cppName: 'X', appName: 'ACME' }]), 1); assert.ok(e._pass.vis); assert.equal(e.graphicsData, undefined);
  const d = open(BASE); d.commit('ekle', [{ id: newId(), before: null, after: { ...e, colorIndex: 256, lineweight: 29, lineTypeScale: 1, isVisible: true, lineType: '' } }]);
  assert.equal(saveReport(d, {}).converted.ACAD_PROXY_ENTITY, 1); assert.equal(F.records(writeDxf2004(d, { patch: false })).filter((r) => /PROXY_ENT/.test(r.type)).length, 0);
});

test('yakalama şekilleri: daire merkezi ve çizgi kesin; dönüşüm uygulanır; PROXYSHOW ≠ 1 → null', () => {
  const doc = open(F.addProxies(BASE)), e = { ...prox(doc).e, _xf: [1, 0, 0, 1, 100, 0] }, S = proxyShapes(e).map((x) => x.sh);
  const c = S.find((s) => s.t === 'arc'); assert.deepEqual([c.c[0], c.c[1], c.r], [110, 10, 5]); assert.deepEqual(S.find((s) => s.t === 'seg').b, [120, 20]);
  try { proxyDisplay.show = 2; assert.equal(proxyShapes(e), null); } finally { proxyDisplay.show = 1; }
});

test('düşman grafik: iç içe 60 kırpma × 256 köşe × 40 bin daire süre sınırında çizilir', () => {
  const I4 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], m = F.mf();
  for (let k = 0; k < 60; k++) m.op(27, (w) => { w.rd(0, 0, 1, 0, 0, 0).rl(256); for (let i = 0; i < 256; i++) w.rd(50 * Math.cos(i / 40.7), 50 * Math.sin(i / 40.7)); w.rd(...I4).rd(...I4).rl(0, 0).rd(0, 0).rl(0); });
  for (let i = 0; i < 40000; i++) m.op(2, (w) => w.rd(i % 90, 0, 0, 5, 0, 0, 1));
  const g = m.bytes(), e = { type: 'ACAD_PROXY_ENTITY', layer: '0', _pass: { raw: [[0, 'ACAD_PROXY_ENTITY'], [100, 'AcDbEntity'], [100, 'AcDbProxyEntity'], [92, String(g.length)], ...bytesToChunks(g)] } }, out = [], t0 = performance.now();
  tess(e, { m: I, layer: null, color: null, blocks: new Map(), depth: 0, pass: newTessPass(5e6) }, out);
  assert.ok(performance.now() - t0 < 15000, String(performance.now() - t0)); assert.ok(out.length > 0);
});

// ---------------------------------------------------------------- bağımsız inceleme (Ü2.7-r)

/** Sahiplik denetimi: her proxy'nin 360'ı var olan ve sahibi (330) o varlık olan nesneyi gösterir; nesne paylaşılmaz, tutamaç yinelenmez */
function checkOwned(txt, n) {
  const R = F.records(txt).filter((r) => r.sec !== 'HEADER' && r.sec !== 'CLASSES'), H = new Map();
  for (const r of R) { const h = r.type === 'DIMSTYLE' ? r.pairs.find((p) => p[0] === 105)?.[1] : r.h; if (h) { assert.ok(!H.has(h), 'yinelenen ' + h); H.set(h, r); } }
  const seen = new Set();
  for (const r of R) if (r.type === 'ACAD_PROXY_ENTITY') { const h = val({ pairs: F.proxyBody(r) }, 360), o = H.get(h); assert.equal(o?.type, 'ACAD_PROXY_OBJECT', `${r.h} → ${h}`); assert.equal(val(o, 330), r.h); assert.ok(!seen.has(h)); seen.add(h); }
  assert.equal(seen.size, n);
  assert.equal(R.filter((r) => r.type === 'ACAD_PROXY_OBJECT').length, n + 1, 'öksüz nesne yok'); // + sözlükteki kural nesnesi
}
test('taşınan ve kopyalanan proxy: sahip olunan nesne kaybolmaz, her kopya kendi nesnesini gösterir (yama + tam yazım)', () => {
  for (const patch of [true, false]) for (const moveSrc of [false, true]) {
    const doc = open(F.addProxies(BASE)), it = prox(doc);
    for (const dx of [30, 0, 60]) { const c = structuredClone(it.e); delete c.handle; delete c.uid; if (dx) c._xf = [1, 0, 0, 1, dx, 0]; doc.commit('k', [{ id: newId(), before: null, after: c }]); }
    if (moveSrc) doc.transformIds('t', [it.id], [1, 0, 0, 1, 9, 0]);
    const out = writeDxf2004(doc, patch ? {} : { patch: false }); checkOwned(out, 4);
    assert.equal(F.records(out).filter((r) => r.type === 'CLASS' && val(r, 1) === 'ACME_PUMP').length, 1, 'ASCII dışı uygulama adında sınıf yinelenmez');
    for (const r of F.records(out).filter((x) => /^ACAD_PROXY/.test(x.type))) assert.equal(+val({ pairs: F.proxyBody(r) }, 91), clsIndex(out, r.type === 'ACAD_PROXY_ENTITY' ? 'ACME_PUMP' : 'ACME_RULES'));
  }
});

test('AutoCAD ile gelen MPOLYGON sınıf bayrakları yüzünden kilitlenmez; PROXYSHOW yalnız başka uygulamaların nesnelerini gizler', () => {
  const g = F.pumpGraphics(), P = F.toPairs(BASE);
  F.insertBefore(P, 'CLASSES', F.cls('MPOLYGON', 'AcDbMPolygon', '"AcMPolygonObj15|Version(1.0.0.0) Product Desc: Object enabler for the AcDbMPolygon entity|Company: Autodesk, Inc."', 1025));
  F.insertBefore(P, 'ENTITIES', [[0, 'MPOLYGON'], [5, 'BC01'], [330, '1F'], [100, 'AcDbEntity'], [8, '0'], [92, String(g.length)], ...bytesToChunks(g), [100, 'AcDbMPolygon'], [70, '1']]);
  const doc = open(F.toText(P)), it = [...doc.items.values()].find((i) => i.e.type === 'MPOLYGON'); assert.equal(it.prims.length, 3); assert.equal(proxySummary([it.e]).total, 0);
  doc.transformIds('t', [it.id], [1, 0, 0, 1, 5, 0]); assert.deepEqual(doc.items.get(it.id).e._xf, [1, 0, 0, 1, 5, 0]);
  const core = { type: 'TOLERANCE', layer: '0', _pass: { raw: [[0, 'TOLERANCE'], [100, 'AcDbEntity'], [92, String(g.length)], ...bytesToChunks(g), [100, 'AcDbFcf']] } }, out = [];
  try { proxyDisplay.show = 0; tess(core, { m: I, layer: null, color: null, blocks: new Map(), depth: 0, pass: newTessPass(1e5) }, out); } finally { proxyDisplay.show = 1; }
  assert.equal(out.length, 3);
});

test('R2000 dönüşümü: proxy yerine geçen INSERT, proxy üzerindeki yabancı XDATA ve uzantı sözlüğünü taşır', () => {
  const P = F.toPairs(F.addProxies(BASE)), i = P.findIndex((p) => p[0] === 5 && p[1] === 'BB10'); let j = i; while (P[j][0] !== 0) j++;
  P.splice(j, 0, [1001, 'ACAD'], [1000, 'pompa-7'], [1005, 'BB10']); P.splice(i + 1, 0, [102, '{ACAD_XDICTIONARY'], [360, 'BC00'], [102, '}']);
  F.insertBefore(P, 'OBJECTS', [[0, 'DICTIONARY'], [5, 'BC00'], [330, 'BB10'], [100, 'AcDbDictionary'], [281, '1'], [3, 'X'], [360, 'BC01'], [0, 'XRECORD'], [5, 'BC01'], [330, 'BC00'], [100, 'AcDbXrecord'], [280, '1'], [1, 'veri']]);
  const R = F.records(writeDxf2004(open(F.toText(P)), DWG_DXF_OPTS)), ins = R.find((r) => r.type === 'INSERT' && r.pairs.some((p) => p[1] === 'pompa-7')); assert.ok(ins);
  assert.equal(val(ins, 1005), ins.h); const x = R.find((r) => r.type === 'DICTIONARY' && r.h === val(ins, 360)); assert.equal(val(x, 330), ins.h);
  assert.ok(R.some((r) => r.type === 'XRECORD' && r.h === val(x, 360)));
});
