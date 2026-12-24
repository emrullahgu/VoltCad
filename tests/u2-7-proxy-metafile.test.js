// Ü2.7 proxy grafik metadosyası: elle kurulan akışlarla her işlem kodu, özellikler, yığınlar, bozuk girdi ve varlıklara çevirme.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mf, pumpGraphics, SAMPLE, records } from './proxy-fixtures.js';
import { decodeMetafile, OP } from '../src/proxy/metafile.js';
import { metafileEntities } from '../src/proxy/entities.js';
import { chunkBytes, bytesToChunks, graphicsBytes, recodeBody } from '../src/proxy/data.js';
import { BitWriter } from '../src/dwg/bits.js';
import { rng, mutateBytes } from './fuzz/lib.mjs';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);
const one = (f, base = { layer: 'P', colorIndex: 3 }, names = null) => { const d = decodeMetafile(f.bytes()); assert.equal(d.bad, 0); assert.equal(d.truncated, false); assert.deepEqual(d.unknown, {}); return metafileEntities(d, base, names); };
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

test('1 sınırlar, 2 daire, 3 üç noktalı daire', () => {
  const d = decodeMetafile(mf().op(1, (w) => w.rd(-1, -2, 0, 3, 4, 0)).bytes());
  assert.deepEqual(d.extents, [[-1, -2, 0], [3, 4, 0]]);
  const [c] = one(mf().op(2, (w) => w.rd(1, 2, 3, 5, 0, 0, 1)));
  assert.equal(c.type, 'CIRCLE'); assert.deepEqual(c.center, { x: 1, y: 2, z: 3 }); assert.equal(c.radius, 5); assert.equal(c.layer, 'P'); assert.equal(c.colorIndex, 3);
  const [q] = one(mf().op(3, (w) => w.rd(1, 0, 0, 0, 1, 0, -1, 0, 0)));
  assert.equal(q.type, 'CIRCLE'); near(q.radius, 1); near(q.center.x, 0); near(q.center.y, 0);
  const [t] = one(mf().op(2, (w) => w.rd(0, 0, 0, 2, 1, 0, 0))); // dik düzlem → örneklenmiş çizgi
  assert.equal(t.type, 'POLYLINE3D'); for (const v of t.vertices) near(Math.hypot(v.y, v.z), 2);
  assert.equal(one(mf().op(3, (w) => w.rd(0, 0, 0, 1, 0, 0, 2, 0, 0)))[0].type, 'LWPOLYLINE'); // doğrusal: çember yok
});

test('4 yay (merkez), 5 yay (3 nokta), 44 eliptik yay; sektör / kiriş', () => {
  const [a] = one(mf().op(4, (w) => w.rd(0, 0, 0, 2, 0, 0, 1, 0, 1, 0, Math.PI / 2).rl(0)));
  assert.equal(a.type, 'ARC'); near(a.startAngle, Math.PI / 2); near(a.endAngle, Math.PI); assert.equal(a.radius, 2);
  const [n] = one(mf().op(4, (w) => w.rd(0, 0, 0, 2, 0, 0, -1, 1, 0, 0, Math.PI / 2).rl(0))); // −Z normali: saat yönü
  near(n.startAngle, 1.5 * Math.PI); near(n.endAngle % (2 * Math.PI), 0);
  assert.equal(one(mf().op(4, (w) => w.rd(0, 0, 0, 2, 0, 0, 1, 1, 0, 0, 1).rl(1))).length, 2); // sektör: yay + iki yarıçap
  assert.equal(one(mf().op(4, (w) => w.rd(0, 0, 0, 2, 0, 0, 1, 1, 0, 0, 1).rl(2)))[1].type, 'LINE'); // kiriş
  const [b] = one(mf().op(5, (w) => w.rd(1, 0, 0, 0, 1, 0, -1, 0, 0).rl(0)));
  assert.equal(b.type, 'ARC'); near(b.startAngle, 0); near(b.endAngle, Math.PI); near(b.radius, 1);
  const [e] = one(mf().op(44, (w) => w.rd(0, 0, 0, 0, 0, 1, 4, 2, 0, Math.PI, 0).rl(0)));
  assert.equal(e.type, 'ELLIPSE'); near(e.axisRatio, 0.5); near(Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y), 4);
});

test('6 çoklu çizgi, 7 çokgen (dolu/boş), 32 normalli çoklu çizgi', () => {
  assert.equal(one(mf().op(6, (w) => w.rl(2).rd(0, 0, 0, 1, 1, 0)))[0].type, 'LINE');
  const p = one(mf().op(6, (w) => w.rl(3).rd(0, 0, 0, 1, 1, 0, 2, 0, 0)))[0];
  assert.equal(p.type, 'LWPOLYLINE'); assert.equal(p.flag, 0);
  assert.equal(one(mf().op(6, (w) => w.rl(3).rd(0, 0, 0, 1, 1, 5, 2, 0, 0)))[0].type, 'POLYLINE3D');
  const pg = (w) => w.rl(3).rd(0, 0, 0, 4, 0, 0, 0, 3, 0);
  assert.equal(one(mf().op(7, pg))[0].flag, 1);
  assert.equal(one(mf().op(20, (w) => w.rl(1)).op(7, pg))[0].type, 'SOLID');
  assert.equal(one(mf().op(20, (w) => w.rl(2)).op(7, pg))[0].type, 'LWPOLYLINE');
  const h = one(mf().op(20, (w) => w.rl(1)).op(7, (w) => w.rl(5).rd(0, 0, 0, 4, 0, 0, 4, 4, 0, 2, 1, 0, 0, 4, 0)))[0];
  assert.equal(h.type, 'HATCH'); assert.equal(h.boundaryPaths[0].vertices.length, 5);
  assert.equal(one(mf().op(32, (w) => w.rl(3).rd(0, 0, 0, 1, 1, 0, 2, 0, 0, 0, 0, 1)))[0].type, 'LWPOLYLINE');
});

test('8 ağ: kenar renkleri / görünürlük; 9 kabuk: yüzler, delik, kenar gizleme', () => {
  const pts = (w) => { w.rl(2, 2).rd(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0); };
  assert.equal(one(mf().op(8, (w) => { pts(w); w.rl(0, 0, 0); })).length, 4);
  const e = one(mf().op(8, (w) => { pts(w); w.rl(0x41).rl(1, 2, 3, 4).rl(1, 0, 1, 1).rl(0, 0); }));
  assert.deepEqual(e.map((x) => x.colorIndex), [1, 3, 4]);
  const sh = (w) => w.rl(4).rd(0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0);
  const f = one(mf().op(9, (w) => sh(w).rl(5, 4, 0, 1, 2, 3).rl(0x40).rl(1, 0, 1, 1).rl(0, 0)));
  assert.equal(f[0].type, '3DFACE'); assert.equal(f[0].flag, 2);
  assert.equal(one(mf().op(20, (w) => w.rl(1)).op(9, (w) => sh(w).rl(5, 4, 0, 1, 2, 3).rl(0, 0, 0))).some((x) => x.type === 'SOLID'), true);
  const hole = one(mf().op(20, (w) => w.rl(1)).op(9, (w) => w.rl(6).rd(0, 0, 0, 9, 0, 0, 0, 9, 0, 1, 1, 0, 2, 1, 0, 1, 2, 0).rl(8, 3, 0, 1, 2, -3, 3, 4, 5).rl(0, 0, 0)));
  assert.equal(hole.find((x) => x.type === 'HATCH').boundaryPaths.length, 2);
  const bad = decodeMetafile(mf().op(9, (w) => sh(w).rl(5, 4, 0, 1, 2, 99).rl(0, 0, 0)).bytes()); // köşe dizini taşıyor
  assert.equal(bad.ops[0].partial, true); assert.equal(bad.ops[0].f.length, 0);
});

test('10/11 metin, 36/38 Unicode metin', () => {
  const [a] = one(mf().op(10, (w) => w.rd(1, 2, 0, 0, 0, 1, 0, 1, 0, 2.5, 0.8, 0.1).ps('AB')));
  assert.equal(a.type, 'TEXT'); assert.equal(a.text, 'AB'); near(a.rotation, Math.PI / 2); near(a.textHeight, 2.5); near(a.xScale, 0.8); near(a.obliqueAngle, 0.1);
  assert.equal(one(mf().op(36, (w) => w.rd(1, 2, 0, 0, 0, 1, 1, 0, 0, 2.5, 1, 0).us('Şalter')))[0].text, 'Şalter');
  const t2 = (w, s) => { w.rd(1, 2, 0, 0, 0, 1, 1, 0, 0)[s](s === 'us' ? 'Iğdır' : 'IGDIR').rl(-1, 1).rd(3, 1, 0, 1).rl(0, 0, 0, 1, 0); return w; };
  const [b] = one(mf().op(11, (w) => t2(w, 'ps').ps('txt.shx').ps('')), {}, { style: (f) => (f === 'txt.shx' ? 'YAZI' : null) });
  assert.equal(b.text, '%%uIGDIR'); assert.equal(b.styleName, 'YAZI'); assert.equal(b.textHeight, 3);
  const [c] = one(mf().op(38, (w) => t2(w, 'us').rl(1, 0, 0, 0).us('Arial').us('arial.ttf').us('')), {}, { style: (f, g, face) => face });
  assert.equal(c.text, '%%uIğdır'); assert.equal(c.styleName, 'Arial');
});

test('12 xline, 13 ray, 33 LWPOLYLINE kaydı', () => {
  const [x] = one(mf().op(12, (w) => w.rd(0, 0, 0, 3, 4, 0))); assert.equal(x.type, 'XLINE'); near(x.unitDirection.x, 0.6);
  assert.equal(one(mf().op(13, (w) => w.rd(0, 0, 0, 3, 4, 0)))[0].type, 'RAY');
  const b = new BitWriter(64); b.BS(512 | 16 | 4); b.BD(0.5); b.BL(3); b.BL(3); b.RD(0); b.RD(0); b.DD(10, 0); b.DD(0, 0); b.DD(10, 10); b.DD(5, 0); b.BD(1); b.BD(0); b.BD(0);
  const by = b.toBytes();
  const [p] = one(mf().op(33, (w) => w.rl(by.length).raw(by)));
  assert.equal(p.type, 'LWPOLYLINE'); assert.equal(p.flag, 1); assert.equal(p.constantWidth, 0.5); assert.equal(p.vertices.length, 3); assert.equal(p.vertices[0].bulge, 1); assert.deepEqual([p.vertices[2].x, p.vertices[2].y], [10, 5]);
});

test('özellikler: 14 renk, 16 katman, 18 çizgi tipi, 19 işaret, 22 gerçek renk, 23 kalınlık, 24 ölçek, 25 kalınlık (z); 26/34/35 atlanır', () => {
  const ln = (w) => w.rl(2).rd(0, 0, 0, 1, 1, 0);
  const names = { lay: { 2: 'MEKANİK' }, lt: { 1: 'DASHED' } };
  const L = one(mf().op(14, (w) => w.rl(1)).op(6, ln).op(22, (w) => w.rl(0xC2112233)).op(6, ln).op(22, (w) => w.rl(0xC3000005)).op(6, ln).op(22, (w) => w.rl(0xC0000000)).op(6, ln).op(14, (w) => w.rl(0)).op(6, ln)
    .op(16, (w) => w.rl(2)).op(18, (w) => w.rl(1)).op(19, (w) => w.rl(7)).op(23, (w) => w.rl(50)).op(24, (w) => w.rd(2)).op(25, (w) => w.rd(4)).op(26, (w) => w.rl(0, 0)).op(34, (w) => w.rl(0, 0)).op(35, (w) => w.rl(0)).op(6, ln), { layer: 'P', colorIndex: 3 }, names);
  assert.deepEqual(L.slice(0, 5).map((e) => e.colorIndex), [1, 257, 5, 256, 3]); assert.equal(L[1].color, 0x112233);
  const e = L[5]; assert.equal(e.layer, 'MEKANİK'); assert.equal(e.lineType, 'DASHED'); assert.equal(e.lineTypeScale, 2); assert.equal(e.thickness, 4); assert.equal(e.lineweight, 11);
  assert.equal(one(mf().op(18, (w) => w.rl(32767)).op(6, ln), { lineType: 'X' })[0].lineType, 'ByLayer');
  assert.equal(one(mf().op(18, (w) => w.rl(32766)).op(6, ln), { lineType: 'X' })[0].lineType, 'X');
});

test('27/28 kırpma, 29/30/31 matris yığını', () => {
  const ln = (w) => w.rl(2).rd(0, 0, 0, 1, 0, 0);
  const T = [...I]; T[3] = 10; const S = [...I]; S[0] = S[5] = S[10] = 2;
  const L = one(mf().op(29, (w) => w.rd(...T)).op(30, (w) => w.rd(...S)).op(6, ln).op(31).op(6, ln).op(31).op(6, ln).op(31));
  assert.deepEqual(L.map((e) => [e.startPoint.x, e.endPoint.x]), [[10, 12], [10, 11], [0, 1]]);
  const mir = [...I]; mir[0] = -1; // ayna: yay yönü ve metin
  const M = one(mf().op(29, (w) => w.rd(...mir)).op(4, (w) => w.rd(0, 0, 0, 2, 0, 0, 1, 1, 0, 0, Math.PI / 2).rl(0)).op(10, (w) => w.rd(5, 2, 0, 0, 0, 1, 1, 0, 0, 1, 1, 0).ps('A')));
  near(M[0].startAngle, Math.PI / 2); near(M[0].endAngle, Math.PI); assert.equal(M[1].extrusionDirection.z, -1);
  const clip = (w) => w.rd(0, 0, 1, 0, 0, 0).rl(2).rd(0, 0, 5, 5).rd(...I).rd(...I).rl(0, 0).rd(0, 0).rl(0);
  const C = one(mf().op(27, clip).op(6, ln).op(28).op(6, ln));
  assert.deepEqual(C[0]._pclip, [[0, 0, 5, 0, 5, 5, 0, 5]]); assert.equal(C[1]._pclip, undefined);
});

test('bilinmeyen kod boyuyla atlanır; kısa / bozuk kayıt geri kalanı düşürmez', () => {
  const ln = (w) => w.rl(2).rd(0, 0, 0, 1, 0, 0);
  const d = decodeMetafile(mf().op(51, (w) => w.rl(1, 2, 3)).op(6, (w) => w.rl(1e9)).op(8, (w) => w.rl(0xFFFFFFFF, 0xFFFFFFFF)).op(6, ln).bytes());
  assert.deepEqual(d.unknown, { 51: 1 }); assert.equal(d.bad, 2); assert.equal(d.ops.length, 1);
  const b = pumpGraphics(), cut = decodeMetafile(b.subarray(0, b.length - 40)); assert.equal(cut.truncated, true); assert.ok(cut.ops.length >= 2);
  assert.equal(decodeMetafile(mf().op(6, (w) => w.rl(2).rd(NaN, 0, 0, 1, 0, 0)).bytes()).ops.length, 0);
  for (const z of [new Uint8Array(0), new Uint8Array(7), new Uint8Array(4096), new Uint8Array(4096).fill(255), null]) assert.equal(decodeMetafile(z).ops.length, 0);
});

test('sınırlar: matris yığını, işlem ve nokta bütçesi', () => {
  const m = mf(); for (let i = 0; i < 100; i++) m.op(29, (w) => w.rd(...I)); assert.equal(decodeMetafile(m.bytes()).truncated, true);
  const c = mf(); for (let i = 0; i < 50; i++) c.op(2, (w) => w.rd(1, 2, 3, 5, 0, 0, 1));
  assert.equal(decodeMetafile(c.bytes(), { limits: { ops: 10 } }).ops.length, 10);
  assert.equal(decodeMetafile(mf().op(6, (w) => { w.rl(20); for (let i = 0; i < 60; i++) w.rd(i); }).bytes(), { limits: { points: 10 } }).truncated, true);
});

test('rastgele kesme / bozma: hata fırlatmaz, süre ve çıktı sınırlı', () => {
  const clip = (w) => w.rd(0, 0, 1, 0, 0, 0).rl(2).rd(0, 0, 5, 5).rd(...I).rd(...I).rl(0, 0).rd(0, 0).rl(0);
  const seed = mf().op(27, clip).op(29, (w) => w.rd(...I)).op(8, (w) => w.rl(2, 2).rd(0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0).rl(1, 1, 2, 3, 4, 0, 0)).op(9, (w) => w.rl(3).rd(0, 0, 0, 1, 0, 0, 0, 1, 0).rl(4, 3, 0, 1, 2, 0, 0, 0)).op(31).op(28).op(2, (w) => w.rd(1, 2, 3, 5, 0, 0, 1)).bytes();
  const t0 = performance.now();
  for (let i = 0; i < 3000; i++) { const r = rng(i + 1), b = mutateBytes(i & 1 ? seed : pumpGraphics(), r); const d = decodeMetafile(b); const e = metafileEntities(d, {}); assert.ok(e.length <= b.length); assert.ok(e.every((x) => !/NaN|null/.test(JSON.stringify(Object.values(x).filter((v) => typeof v === 'number'))))); }
  assert.ok(performance.now() - t0 < 20000);
});

test('310 öbekleri ve sürüm kodları (92/93 ↔ 160/161) gidiş-dönüş', () => {
  const g = pumpGraphics(), C = bytesToChunks(g); assert.ok(C.every(([c, v]) => c === 310 && v.length <= 254)); assert.deepEqual(chunkBytes(C.map((c) => c[1])), g);
  const body = [[0, 'ACAD_PROXY_ENTITY'], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbProxyEntity'], [90, '498'], [91, '500'], [160, String(g.length)], ...C, [161, '16'], [310, 'ABCD'], [94, '0'], [95, '29'], [70, '0']];
  assert.deepEqual(graphicsBytes('ACAD_PROXY_ENTITY', body).bytes, g);
  const old = recodeBody('ACAD_PROXY_ENTITY', body, 'AC1018'); assert.ok(old.some((p) => p[0] === 92) && old.some((p) => p[0] === 93) && !old.some((p) => p[0] === 160));
  assert.deepEqual(recodeBody('ACAD_PROXY_ENTITY', old, 'AC1027').map((p) => p[0]), body.map((p) => p[0]));
});

test('samples/example_2000.dxf: gerçek nesne grafikleri bozuksuz çözülür', () => {
  let n = 0;
  for (const r of records(fs.readFileSync(SAMPLE('example_2000.dxf'), 'latin1'))) {
    if (r.sec !== 'ENTITIES') continue; const g = graphicsBytes(r.type, r.pairs)?.bytes; if (!(g?.length > 8)) continue;
    n++; const d = decodeMetafile(g); assert.equal(d.bad, 0, r.type); assert.equal(d.truncated, false, r.type); assert.ok(metafileEntities(d, {}).length > 0);
  }
  assert.ok(n >= 4, String(n));
});
void OP;
