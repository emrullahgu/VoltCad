// Ü2.10b ikinci uyum turu B: ACIS (SAB → SAT, AcDs), DWG'den ham türler, ölçü / LEADER / MLINE sadakati, açıklamalı bağlam verisi.
// Fikstürler: samples/ (depoda) ve burada kurulan sentetik DXF kayıtları. Belge: docs/features/uyum-ikinci-tur-b.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { loadExtensions } from './roundtrip/harness.js';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { saveReport } from '../src/lossreport.js';
import { parseSource } from '../src/dxf/sourcedoc.js';
import { convertSab } from '../src/acis/sabsat.js';
import { parseAcds } from '../src/dwg/acds.js';
import { parseR2004 } from '../src/dwg/inplace/r2004file.js';
import { isSab, parseSat, loadAcis } from '../src/acis/sat.js';
import { tessellateModel } from '../src/acis/tess.js';
import { acisSourceOf, hexToBytes } from '../src/acis/decrypt.js';
import * as F from './acis3d-fixtures.js';

await loadExtensions();
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const sample = (f) => fs.readFileSync(fileURLToPath(new URL(`../samples/${f}`, import.meta.url)));
function open(data, name) {
  const b = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  const doc = new CadDocument();
  doc.load(db, name);
  return doc;
}
const all = (d) => [...new Set([...[...d.items.values()].map((x) => x.e), ...(d.layouts || []).flatMap((l) => l.entities || []), ...[...d.blocks.values()].flatMap((b) => b.entities || [])])];
const byH = (d, h) => all(d).find((e) => String(e.handle).toUpperCase() === h);
/** Kayıt: tutamaç → [[kod, değer], …] */
function rec(txt, h) { const S = parseSource(txt), r = S.recs.find((x) => x.h === h); if (!r) return null; const o = []; for (let k = r.s; k < r.e; k++) o.push([S.code[k], S.vl[k]]); return o; }
const recsOf = (txt, type) => { const S = parseSource(txt); return S.recs.filter((r) => r.type === type).map((r) => { const o = []; for (let k = r.s; k < r.e; k++) o.push([S.code[k], S.vl[k]]); return o; }); };
const v = (r, c) => r?.find((x) => x[0] === c)?.[1];
/** Başvuru denetimi: yinelenen tutamaç / boşta işaretçi yok */
function audit(txt) {
  const S = parseSource(txt), h = new Set(), bad = [];
  for (const r of S.recs) if (r.h) { if (h.has(r.h)) bad.push('yinelenen ' + r.h); h.add(r.h); }
  for (const r of S.recs) for (let k = r.s + 1; k < r.e; k++) if ((S.code[k] >= 320 && S.code[k] <= 369) || S.code[k] === 1005) { const x = S.vl[k].trim().toUpperCase().replace(/^0+(?=.)/, ''); if (x !== '0' && !h.has(x)) bad.push(`${r.type} ${S.code[k]} → ${x}`); }
  assert.deepEqual(bad, []);
}
const xf = (dx, dy) => [1, 0, 0, 1, dx, dy];
const edit = (d, e, fn) => { const it = [...d.items.values()].find((x) => x.e === e); d.modifyIds('düzenle', [it.id], fn); };
const moveE = (d, e, m) => edit(d, e, (x) => transformEntity(x, m));
/** Modeldeki yüz sayısı */
const faces = (s) => loadAcis(s).bodies.reduce((n, b) => n + b.faces.length, 0);

// ---------------------------------------------------------------- 3) ACIS

const d2000 = open(sample('example_2000.dwg'), 'example_2000.dwg');
const d2018 = open(sample('example_2018.dwg'), 'example_2018.dwg');
const satRecs = (t) => parseSat(t).records;

test('ACIS: example_2018.dwg REGION SAB\'si, AutoCAD\'in example_2000.dwg\'ye yazdığı SAT 400 ile aynı kayıtlara çevrilir', () => {
  for (const h of ['176', '37D']) {
    const a = byH(d2000, h), b = byH(d2018, h);
    assert.equal(a?.type, 'REGION'); assert.equal(b?.type, 'REGION');
    assert.ok(a._pass.sat, 'R2000: SAT metni'); assert.ok(b._pass.sab, 'R2018: SAB');
    const conv = convertSab(hexToBytes(b._pass.sab));
    assert.equal(conv.why, null);
    // öznitelikler (persubent-…-attrib) taşınmaz: başvuru dizisinden çıkarılıp işaretçiler yeniden numaralanır
    const src = satRecs(a._pass.sat), keep = [], idx = new Map();
    src.forEach((r, i) => { if (!/attrib$/.test(r.name)) { idx.set(i, keep.length); keep.push(r); } });
    const want = keep.map((r) => [r.name, ...r.data.map((t) => (t && typeof t === 'object' ? { p: idx.get(t.p) ?? -1 } : t))]);
    const got = satRecs(conv.out.text).map((r) => [r.name, ...r.data]);
    assert.equal(got.length, want.length);
    got.forEach((g, i) => { assert.equal(g.length, want[i].length, g[0]); g.forEach((t, k) => (typeof t === 'number' ? assert.ok(Math.abs(t - want[i][k]) <= 1e-12 * Math.max(1, Math.abs(t)), `${g[0]} ${k}`) : assert.deepEqual(t, want[i][k], `${g[0]} ${k}`))); });
  }
});

test('ACIS: analitik katılar SAB → SAT 400 sonrası aynı alan ve hacmi verir; spline yüzey çevrilmez', () => {
  const area = (t) => { let s = 0; for (let i = 0; i < t.length; i += 9) { const u = [t[i + 3] - t[i], t[i + 4] - t[i + 1], t[i + 5] - t[i + 2]], w = [t[i + 6] - t[i], t[i + 7] - t[i + 1], t[i + 8] - t[i + 2]]; s += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2; } return s; };
  for (const [n, k] of Object.entries({ cube: F.cube(), cylinder: F.cylinder(), sphere: F.sphere(), hemisphere: F.hemisphere(), plate: F.plateWithHole(), cone: F.cone(), torus: F.torus() })) {
    const sab = F.satToSab(k.B.sat(22300), 'ASM BinaryFile4'), r = convertSab(sab);
    assert.equal(r.why, null, n);
    assert.match(r.out.text, /^400 /);
    const a = area(tessellateModel(loadAcis({ kind: 'sab', bytes: sab })).tri), b = area(tessellateModel(loadAcis({ kind: 'sat', text: r.out.text })).tri);
    assert.ok(a > 0 && Math.abs(a - b) < 1e-6 * a, `${n}: ${a} ${b}`);
  }
  const bad = convertSab(F.satToSab(F.withSpline().B.sat(22300)));
  assert.equal(bad.out, null); assert.match(bad.why, /spline/);
  assert.equal(convertSab(new Uint8Array(40)).out, null, 'imzasız veri');
  const cut = F.satToSab(F.cube().B.sat(22300)); assert.equal(convertSab(cut.subarray(0, cut.length >> 1)).out, null, 'yarım veri');
});

test('ACIS: R2018 DWG\'deki REGION ve 3DSOLID görüntülenir, DXF 2004\'e ve R2000 hattına SAT olarak yazılır', () => {
  const m = tessellateModel(loadAcis(acisSourceOf(byH(d2018, '176'))));
  assert.ok(m.tri.length > 0 && m.edges.length > 0);
  for (const opts of [{}, DWG_DXF_OPTS]) {
    const txt = writeDxf2004(d2018, opts), r = open(txt, 'a.dxf');
    audit(txt);
    for (const h of ['176', '37D', '2E1']) {
      const s = acisSourceOf(byH(r, h));
      const why = convertSab(hexToBytes(byH(d2018, h)._pass.sab)).why;
      if (why) continue;
      assert.equal(s?.kind, 'sat', h); assert.ok(faces(s) > 0, h);
    }
  }
  const rep = saveReport(d2018);
  assert.equal(rep.kept.REGION, 2); assert.equal(rep.lost.REGION, undefined);
  assert.equal(saveReport(d2018, { pass: false }).lost.REGION, 2);
});

/** AcDs bölümü (ODA §24 düzeni): segidx, datidx, bir _data_, istenirse blob01 parçaları */
function acdsSection(items, { blobPage = 0 } = {}) {
  const segs = [null];
  const seg = (name, body, obj = 0) => { const b = new Uint8Array(0x30 + body.length); const d = new DataView(b.buffer); b[0] = 0xac; b[1] = 0xd5; [...name].forEach((c, i) => { b[2 + i] = c.charCodeAt(0); }); d.setUint32(8, segs.length, true); d.setUint32(0x10, b.length, true); d.setUint32(0x24, obj, true); b.fill(0x55, 0x28, 0x30); b.set(body, 0x30); segs.push(b); return segs.length - 1; };
  const u = (...x) => { const b = new Uint8Array(x.length * 4), d = new DataView(b.buffer); x.forEach((n, i) => d.setUint32(i * 4, n, true)); return b; };
  const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  segs.push(null); // 1: segidx yeri
  const datas = items.map(([, bytes]) => {
    if (!blobPage) return cat(u(bytes.length), bytes);
    const n = Math.ceil(bytes.length / blobPage), pages = [];
    for (let i = 0; i < n; i++) { const part = bytes.subarray(i * blobPage, (i + 1) * blobPage); pages.push(seg('blob01', cat(u(bytes.length, 0, i * blobPage, 0, i, n, part.length, 0), part)), part.length); }
    return cat(u(0xbb106bb1, bytes.length, 0, n, 36 + n * 8, blobPage, bytes.length - (n - 1) * blobPage, 0, 0), u(...pages));
  });
  const head = items.length * 0x14, pad = (16 - ((0x30 + head) % 16)) % 16;
  let at = 0;
  const hdr = items.map(([h], i) => { const r = u(0x14, 1, h, 0, at); at += datas[i].length; return r; });
  const di = seg('_data_', cat(...hdr, new Uint8Array(pad), ...datas), (0x30 + head + pad) / 16);
  const ix = seg('datidx', cat(u(items.length, 0), ...items.map((_, i) => u(di, i * 0x14, 1))));
  const si = new Uint8Array(0x30 + segs.length * 12); si[0] = 0xac; si[1] = 0xd5; [...'segidx'].forEach((c, i) => { si[2 + i] = c.charCodeAt(0); });
  const sd = new DataView(si.buffer); sd.setUint32(8, 1, true); sd.setUint32(0x10, si.length, true); segs[1] = si;
  let pos = 0x80; segs.forEach((s, i) => { if (!s) return; sd.setUint32(0x30 + i * 12, pos, true); sd.setUint32(0x38 + i * 12, s.length, true); pos += s.length; });
  const h = new Uint8Array(0x80), hd = new DataView(h.buffer); h.set([0x6a, 0x61, 0x72, 0x64]); hd.setUint32(4, 0x80, true); hd.setUint32(0x18, 0x80, true); hd.setUint32(0x20, segs.length, true); hd.setUint32(0x28, ix, true);
  return cat(h, ...segs.filter(Boolean));
}

test('AcDs bölümü: example_2018.dwg dizini okunur; sentetik SAB kaydı ve blob01 parçaları birleşir; bozuk veri sınırlı kalır', () => {
  const real = parseR2004(new Uint8Array(sample('example_2018.dwg'))).section('AcDb:AcDsPrototype_1b').data;
  const m = parseAcds(real);
  assert.deepEqual([...m.keys()], ['22', '176', '2E1', '37D']);
  assert.equal(String.fromCharCode(...m.get('22').subarray(1, 4)), 'PNG'); // küçük resim: istenirse süzülür
  const solids = parseAcds(real, isSab);
  assert.deepEqual([...solids.keys()], ['176', '2E1', '37D']);
  for (const [h, b] of solids) assert.deepEqual(b, hexToBytes(byH(d2018, h)._pass.sab), h + ': LibreDWG\'nin verdiği SAB ile aynı');
  const sab = new Uint8Array(F.satToSab(F.plateWithHole().B.sat(22300), 'ASM BinaryFile4'));
  for (const opt of [{}, { blobPage: 700 }]) {
    const sec = acdsSection([[0x2a, sab], [0x2b, new Uint8Array([1, 2, 3])]], opt), r = parseAcds(sec, isSab);
    assert.deepEqual([...r.keys()], ['2A']); assert.deepEqual(r.get('2A'), sab);
    for (let i = 0; i < 400; i++) { const c = sec.slice(); c[(i * 7919) % c.length] ^= 1 << (i % 8); const x = parseAcds(c); for (const b of x.values()) assert.ok(b.length <= c.length); }
    for (const n of [0, 5, 0x80, 0x90, sec.length >> 1]) parseAcds(sec.slice(0, n));
  }
});

/** VoltCAD DXF 2004 çıktısı → AC1027 benzeri kaynak: 3DSOLID verisi ACDSDATA'da */
function acdsDxf(sab) {
  const d = new CadDocument();
  d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  const T = writeDxf2004(d).replace(/\r\n/g, '\n').replace(/(\$ACADVER\n\s*1\n)AC\d+/, '$1AC1027').replace(/(\$HANDSEED\n\s*5\n)[0-9A-F]+/, '$1FFFF');
  const ms = recsOf(T, 'BLOCK_RECORD').find((r) => /^\*model_space$/i.test(v(r, 2)));
  const hex = [...sab].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase(), L = (a) => a.join('\n') + '\n';
  const solid = L(['0', '3DSOLID', '5', 'F0A', '330', v(ms, 5), '100', 'AcDbEntity', '8', '0', '100', 'AcDbModelerGeometry', '290', '1', '2', '{11111111-2222-3333-4444-555555555555}', '100', 'AcDb3dSolid', '350', '0']);
  const data = L(['0', 'SECTION', '2', 'ACDSDATA', '70', '2', '71', '2', '0', 'ACDSRECORD', '90', '1', '2', 'AcDbDs::ID', '280', '10', '320', 'F0A', '2', 'ASM_Data', '280', '15', '94', String(sab.length), ...hex.match(/.{1,254}/g).flatMap((c) => ['310', c]), '0', 'ENDSEC']);
  let i = T.indexOf('ENTITIES\n'); i = T.indexOf('0\nENDSEC', i); while (T[i - 1] === ' ') i--;
  const S = T.slice(0, i) + solid + T.slice(i);
  let k = S.lastIndexOf('0\nEOF'); while (S[k - 1] === ' ') k--;
  return S.slice(0, k) + data + S.slice(k);
}

test('ACIS: ACDSDATA\'lı kaynak — yama veriyi aynen korur, tam yeniden yazım SAT üretir, taşınan katı kaybolmaz', () => {
  const src = acdsDxf(F.satToSab(F.plateWithHole().B.sat(22300), 'ASM BinaryFile4'));
  const area = (d, h) => faces(acisSourceOf(byH(d, h)));
  const d = open(src, 'k.dxf'), n = area(d, 'F0A');
  assert.equal(n, 7);
  const line = all(d).find((e) => e.type === 'LINE');
  moveE(d, line, xf(5, 5));
  const p = writeDxf2004(d);
  assert.match(p, /ACDSRECORD/); assert.deepEqual(rec(p, 'F0A'), rec(src, 'F0A')); audit(p);
  assert.equal(area(open(p, 'p.dxf'), 'F0A'), 7);
  const full = writeDxf2004(open(src, 'k.dxf'), { patch: false });
  assert.doesNotMatch(full, /ACDSRECORD/);
  assert.equal(acisSourceOf(byH(open(full, 'f.dxf'), 'F0A')).kind, 'sat'); assert.equal(area(open(full, 'f.dxf'), 'F0A'), 7);
  // katının kendisi taşınır: anonim blok + INSERT (veri SAT)
  const d2 = open(src, 'k.dxf'); moveE(d2, byH(d2, 'F0A'), xf(100, 0));
  for (const o of [{}, { patch: false }]) {
    const t = writeDxf2004(d2, o), r = open(t, 't.dxf'), s = all(r).filter((e) => e.type === '3DSOLID' && acisSourceOf(e));
    audit(t); assert.ok(s.length >= 1, JSON.stringify(o));
    assert.ok([...r.items.values()].some((x) => x.e.type === 'INSERT' && Math.abs(x.e.insertionPoint.x - 100) < 1e-9));
  }
  // yalnız katman değişti: veri kalır
  const d3 = open(src, 'k.dxf'), e3 = byH(d3, 'F0A'); d3.addLayer('YENI');
  edit(d3, e3, (e) => { e.layer = 'YENI'; });
  const t3 = writeDxf2004(d3), r3 = open(t3, 't.dxf'), b3 = all(r3).filter((e) => e.type === '3DSOLID');
  audit(t3); assert.equal(b3.length, 1); assert.equal(b3[0].layer, 'YENI'); assert.ok(acisSourceOf(b3[0]));
});

// ---------------------------------------------------------------- DWG'den ham türler

test('DWG: çok yüzlü ağ ve TOLERANCE okunur, DXF 2004\'e DXF kaynağındaki değerlerle yazılır', () => {
  const dx = open(sample('example_2000.dxf'), 'example_2000.dxf');
  for (const src of [d2000, d2018]) {
    const t = open(writeDxf2004(src), 'a.dxf');
    for (const [h, type] of [['4E4', 'POLYLINE'], ['4F1', 'TOLERANCE']]) {
      const a = byH(t, h), b = byH(dx, h);
      assert.equal(a?.type, type); assert.equal(b?.type, type);
      const num = (r) => r.filter(([c]) => c === 1 || (c >= 10 && c < 60) || (c >= 71 && c <= 74)).map(([c, x]) => [c, c === 1 ? x : +(+x).toFixed(6)]).filter(([c, x]) => x !== 0 && c !== 11); // 11: varsayılan yön (1,0,0) DXF kaynağında yazılmamış
      assert.deepEqual(num(a._pass.raw), num(b._pass.raw), type);
      assert.deepEqual((a._pass.sub || []).map(num), (b._pass.sub || []).map(num), type);
    }
  }
});
test('ACIS: R2013+ yamasında veri SAB olarak ACDSDATA\'da kalır; taşınan ve kopyalanan katının kaydı yeni tutamacı gösterir', () => {
  // spline yüzeyli katı SAT'a çevrilemez: yama yine de korur
  for (const B of [F.cube().B, F.withSpline().B]) {
    const src = acdsDxf(F.satToSab(B.sat(22300), 'ASM BinaryFile4')), hex = v(recsOf(src, 'ACDSRECORD')[0], 310);
    const link = (t) => { const R = recsOf(t, 'ACDSRECORD'); assert.ok(R.every((r) => v(r, 310) === hex)); return R.map((r) => v(r, 320)).sort(); };
    const solids = (t) => recsOf(t, '3DSOLID');
    const check = (t, n) => { audit(t); assert.equal(solids(t).length, n); assert.deepEqual(link(t), solids(t).map((r) => v(r, 5)).sort()); for (const r of solids(t)) { assert.equal(v(r, 290), '1'); assert.equal(v(r, 1), undefined); } };
    const a = open(src, 'k.dxf'); a.addLayer('YENI'); edit(a, byH(a, 'F0A'), (e) => { e.layer = 'YENI'; });
    const ta = writeDxf2004(a); check(ta, 1); assert.equal(v(solids(ta)[0], 8), 'YENI'); assert.equal(v(solids(ta)[0], 5), 'F0A');
    const b = open(src, 'k.dxf'); moveE(b, byH(b, 'F0A'), xf(100, 0)); check(writeDxf2004(b), 1);
    const c = open(src, 'k.dxf'), copy = structuredClone(byH(c, 'F0A')); delete copy.handle; delete copy.uid; copy.layer = '0';
    c.addEntities('kopya', [transformEntity(copy, xf(50, 0)) || copy]); check(writeDxf2004(c), 2);
    const z = open(src, 'k.dxf'); z.deleteIds('sil', [[...z.items.values()].find((x) => x.e.type === '3DSOLID').id]);
    const tz = writeDxf2004(z); check(tz, 0);
  }
  // yama kapalı ve çevrilemeyen yüzey: katı yazılamaz, kayıp raporunda görünür
  const s = open(acdsDxf(F.satToSab(F.withSpline().B.sat(22300), 'ASM BinaryFile4')), 'k.dxf');
  assert.equal(saveReport(s).lost['3DSOLID'], 1);
  assert.equal(recsOf(writeDxf2004(s, { patch: false }), '3DSOLID').length, 0);
});

// ---------------------------------------------------------------- 1) açıklamalı bağlam verisi (sentetik: depodaki örneklerde yok)

const { afterDxfLoad } = await import('../src/ext/annoscale.js');
const { registry } = await import('../src/ext-api.js');
registry.loadHooks.push((db, doc) => { afterDxfLoad(doc); }); // uygulamada registerInit içinde kaydedilir
const A = await import('../src/annoscale.js');

/** Açıklamalı TEXT (1:50 ve 1:100, farklı konum), MTEXT ve INSERT içeren kaynak; CANNOSCALE = 1:50 */
function annoDxf() {
  const d = new CadDocument();
  d.blocks.set('B1', { name: 'B1', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }] });
  d.addEntities('x', [
    { type: 'TEXT', layer: '0', text: 'YAZI', startPoint: { x: 10, y: 20, z: 0 }, textHeight: 125, rotation: 0, styleName: 'Standard' },
    { type: 'MTEXT', layer: '0', text: 'COK', insertionPoint: { x: 500, y: 0, z: 0 }, textHeight: 125, rectWidth: 1000, rotation: 0, attachmentPoint: 1, styleName: 'Standard' },
    { type: 'INSERT', layer: '0', name: 'B1', insertionPoint: { x: 0, y: 900, z: 0 }, xScale: 50, yScale: 50, zScale: 50, rotation: 0 },
  ]);
  d._scaleList = [{ name: '1:50', paper: 1, drawing: 50 }, { name: '1:100', paper: 1, drawing: 100 }, { name: '1:20', paper: 1, drawing: 20 }];
  const L = writeDxf2004(d).split(/\r?\n/), R = []; // kayıtlar: [[kod, değer], …]
  for (let i = 0; i + 1 < L.length; i += 2) { const q = [+L[i], L[i + 1]]; if (q[0] === 0) R.push([]); R[R.length - 1].push(q); }
  const pr = (...a) => { const o = []; for (let i = 0; i < a.length; i += 2) o.push([+a[i], String(a[i + 1])]); return o; };
  const hd = R[0]; hd[hd.findIndex((q) => q[1] === '$HANDSEED') + 1][1] = 'FFFF';
  const scale = (n) => v(R.find((r) => r[0][1] === 'SCALE' && v(r, 300) === n), 5), s50 = scale('1:50'), s100 = scale('1:100');
  const objs = [];
  const add = (type, h, cls, pos) => { // uzantı sözlüğü + AcadAnnotative + iki bağlam
    const r = R.find((x) => x[0][1] === type), own = v(r, 5), x = r.findIndex((q) => q[0] === 1001);
    if (x >= 0) r.splice(x);
    r.splice(r.findIndex((q) => q[0] === 5) + 1, 0, ...pr(102, '{ACAD_XDICTIONARY', 360, h + '0', 102, '}'));
    r.push(...pr(1001, 'AcadAnnotative', 1000, 'AnnotativeData', 1002, '{', 1070, 1, 1070, 1, 1002, '}'));
    objs.push(pr(0, 'DICTIONARY', 5, h + '0', 330, own, 100, 'AcDbDictionary', 280, 1, 281, 1, 3, 'AcDbContextDataManager', 360, h + '1', 3, 'BASKA_VERI', 360, h + '5'),
      pr(0, 'DICTIONARY', 5, h + '1', 330, h + '0', 100, 'AcDbDictionary', 280, 1, 281, 1, 3, 'ACDB_ANNOTATIONSCALES', 360, h + '2'),
      pr(0, 'DICTIONARY', 5, h + '2', 330, h + '1', 100, 'AcDbDictionary', 280, 1, 281, 1, 3, '*A1', 360, h + '3', 3, '*A2', 360, h + '4'),
      ...[[h + '3', s50, 1], [h + '4', s100, 0]].map(([y, sc, def]) => pr(0, cls, 5, y, 330, h + '2', 100, 'AcDbObjectContextData', 70, 3, 290, def, 100, 'AcDbAnnotScaleObjectContextData', 340, sc, ...pos(def))),
      pr(0, 'XRECORD', 5, h + '5', 330, h + '0', 100, 'AcDbXrecord', 280, 1, 1, 'BASKA'));
  };
  const xy = (c, x, y) => [c, x, c + 10, y], z = (c) => [c + 20, '0.0'];
  add('TEXT', 'A1', 'ACDB_TEXTOBJECTCONTEXTDATA_CLASS', (d1) => [100, 'AcDbTextObjectContextData', 70, 0, 50, '0.0', ...(d1 ? xy(10, 10, 20) : xy(10, 40, 60)), ...xy(11, 0, 0)]);
  add('MTEXT', 'A2', 'ACDB_MTEXTOBJECTCONTEXTDATA_CLASS', (d1) => [100, 'AcDbMTextObjectContextData', 70, 1, ...xy(10, 1, 0), ...z(10), ...xy(11, d1 ? 500 : 700, 0), ...z(11), 40, d1 ? 1000 : 2000, 41, 0, 42, 10, 43, 10, 71, 0]);
  add('INSERT', 'A3', 'ACDB_BLKREFOBJECTCONTEXTDATA_CLASS', (d1) => [100, 'AcDbBlkrefObjectContextData', 50, 0, ...xy(10, 0, d1 ? 900 : 950), ...z(10), ...[41, 42, 43].flatMap((c) => [c, d1 ? 50 : 100])]);
  const ap = R.findIndex((r) => r[0][1] === 'APPID');
  R.splice(ap, 0, pr(0, 'APPID', 5, 'AF1', 330, v(R[ap], 330), 100, 'AcDbSymbolTableRecord', 100, 'AcDbRegAppTableRecord', 2, 'AcadAnnotative', 70, 0));
  const ci = R.findIndex((r) => r[0][1] === 'SECTION' && v(r, 2) === 'CLASSES');
  R.splice(ci + 1, 0, ...['TEXT', 'MTEXT', 'BLKREF'].map((k) => pr(0, 'CLASS', 1, `ACDB_${k}OBJECTCONTEXTDATA_CLASS`, 2, `AcDb${k}ObjectContextData`, 3, 'ObjectDBX Classes', 90, 1153, 91, 2, 280, 0, 281, 0)));
  const nod = R.find((r) => r[0][1] === 'DICTIONARY'); nod.push(...pr(3, 'AcDbVariableDictionary', 350, 'AF2')); // CANNOSCALE = 1:50
  objs.push(pr(0, 'DICTIONARY', 5, 'AF2', 330, v(nod, 5), 100, 'AcDbDictionary', 281, 1, 3, 'CANNOSCALE', 350, 'AF3'), pr(0, 'DICTIONARYVAR', 5, 'AF3', 330, 'AF2', 100, 'DictionaryVariables', 280, 0, 1, '1:50'));
  let e = R.length - 1; while (R[e][0][1] !== 'ENDSEC') e--;
  R.splice(e, 0, ...objs);
  return R.flat().map(([c, x]) => `${c}\n${x}`).join('\n') + '\n';
}
const ctxRecs = (t, k) => recsOf(t, `ACDB_${k}OBJECTCONTEXTDATA_CLASS`).map((r) => ({ sc: v(recsOf(t, 'SCALE').find((s) => v(s, 5) === v(r, 340)), 300), def: +v(r, 290), x: +v(r, k === 'MTEXT' ? 11 : 10), y: +v(r, k === 'MTEXT' ? 21 : 20) })).sort((a, b) => a.sc.localeCompare(b.sc, 'en', { numeric: true }));
const typ = (d, ty) => [...d.items.values()].find((x) => x.e.type === ty).e;

test('Açıklamalı: bağlam verisi ölçek listesi, CANNOSCALE ve ölçek başına konum olarak okunur', () => {
  const src = annoDxf(); audit(src);
  const d = open(src, 'a.dxf'), tx = typ(d, 'TEXT'), mt = typ(d, 'MTEXT');
  assert.equal(A.cfgOf(d).cur, '1:50');
  assert.deepEqual(tx._anno.scales, ['1:50', '1:100']); assert.ok(Math.abs(tx._anno.paper.h - 2.5) < 1e-9);
  assert.deepEqual(mt._anno.scales, ['1:50', '1:100']);
  const at100 = A.displayEntity(d, tx, 100); assert.equal(at100.textHeight, 250); assert.deepEqual([at100.startPoint.x, at100.startPoint.y], [40, 60]);
  assert.equal(A.displayEntity(d, mt, 100).insertionPoint.x, 700); assert.equal(tx.startPoint.x, 10);
  A.setCannoscale(d, '1:100'); assert.deepEqual([typ(d, 'TEXT').startPoint.x, typ(d, 'TEXT').textHeight], [40, 250]);
  d.undo(); assert.deepEqual([typ(d, 'TEXT').startPoint.x, typ(d, 'TEXT').textHeight], [10, 125]);
});

test('Açıklamalı: değişmeyen nesnenin bağlam verisi yamada aynen, tam yazımda eşdeğer kalır', () => {
  const src = annoDxf();
  for (const o of [{}, { patch: false }]) {
    const d = open(src, 'a.dxf'); d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } }]);
    const t = writeDxf2004(d, o); audit(t);
    for (const k of ['TEXT', 'MTEXT', 'BLKREF']) assert.deepEqual(ctxRecs(t, k), ctxRecs(src, k), k);
    assert.equal(recsOf(t, 'XRECORD').filter((r) => v(r, 1) === 'BASKA').length, 3);
    assert.deepEqual(typ(open(t, 'b.dxf'), 'TEXT')._anno, typ(d, 'TEXT')._anno);
  }
});

test('Açıklamalı: taşınan / ölçeği eklenen / çıkarılan nesnede bağlam kayıtları güncellenir; geçersiz kalacak veri yazılmaz', () => {
  const src = annoDxf();
  for (const o of [{}, { patch: false }]) {
    const d = open(src, 'a.dxf');
    for (const ty of ['TEXT', 'MTEXT', 'INSERT']) moveE(d, typ(d, ty), xf(1000, 0));
    let t = writeDxf2004(d, o); audit(t);
    assert.deepEqual(ctxRecs(t, 'TEXT'), [{ sc: '1:50', def: 1, x: 1010, y: 20 }, { sc: '1:100', def: 0, x: 1040, y: 60 }]);
    assert.deepEqual(ctxRecs(t, 'MTEXT'), [{ sc: '1:50', def: 1, x: 1500, y: 0 }, { sc: '1:100', def: 0, x: 1700, y: 0 }]);
    assert.deepEqual(ctxRecs(t, 'BLKREF'), [{ sc: '1:50', def: 1, x: 1000, y: 900 }, { sc: '1:100', def: 0, x: 1000, y: 950 }]);
    assert.equal(recsOf(t, 'XRECORD').filter((r) => v(r, 1) === 'BASKA').length, o.patch === false ? 0 : 3);
    const r = open(t, 'b.dxf'); assert.equal(A.displayEntity(r, typ(r, 'TEXT'), 100).startPoint.x, 1040);
    // ölçek ekle / çıkar, geçerli ölçeği değiştir
    const d2 = open(src, 'a.dxf'); edit(d2, typ(d2, 'TEXT'), (e) => { A.addScaleTo(e, '1:20'); A.removeScaleFrom(e, '1:50'); });
    A.setCannoscale(d2, '1:100', { auto: 0 });
    t = writeDxf2004(d2, o); audit(t);
    assert.deepEqual(ctxRecs(t, 'TEXT').map((x) => [x.sc, x.def]), [['1:20', 0], ['1:100', 1]]);
    assert.deepEqual(open(t, 'c.dxf') && [...typ(open(t, 'c.dxf'), 'TEXT')._anno.scales].sort(), ['1:100', '1:20']);
    // katman değişikliği: aynen
    const d3 = open(src, 'a.dxf'); d3.addLayer('YENI'); for (const ty of ['TEXT', 'INSERT']) edit(d3, typ(d3, ty), (e) => { e.layer = 'YENI'; });
    t = writeDxf2004(d3, o); audit(t); assert.deepEqual(ctxRecs(t, 'TEXT'), ctxRecs(src, 'TEXT')); assert.deepEqual(ctxRecs(t, 'BLKREF'), ctxRecs(src, 'BLKREF'));
    // döndürülen INSERT: eski konumlu bağlam yazılmaz; ek açıklaması kaldırılan yazıda AcadAnnotative de kalmaz
    const d4 = open(src, 'a.dxf'); moveE(d4, typ(d4, 'INSERT'), [0, 1, -1, 0, 0, 0]); edit(d4, typ(d4, 'TEXT'), (e) => A.clearAnno(e));
    t = writeDxf2004(d4, o); audit(t); assert.equal(ctxRecs(t, 'BLKREF').length, 0); assert.equal(ctxRecs(t, 'TEXT').length, 0); assert.equal(ctxRecs(t, 'MTEXT').length, 2);
    assert.ok(!recsOf(t, 'TEXT')[0].some(([c, x]) => c === 1001 && x === 'AcadAnnotative'));
    assert.equal(typ(open(t, 'd.dxf'), 'TEXT')._anno, undefined);
    // kopya: kendi bağlam kayıtları
    const d5 = open(src, 'a.dxf'), cp = structuredClone(typ(d5, 'TEXT')); delete cp.handle; delete cp.uid; transformEntity(cp, xf(0, 5)); d5.addEntities('kopya', [cp]);
    t = writeDxf2004(d5, o); audit(t); assert.deepEqual(ctxRecs(t, 'TEXT').map((x) => x.y).sort((a, b) => a - b), [20, 25, 60, 65]);
  }
});

test('Açıklamalı blok: ölçekleri doğrulanan bağlam verisi okunur, ölçek değişiminde ve döndürmede güncellenir; doğrulanamayan aynen kalır', () => {
  const src = annoDxf(), scl = (t) => recsOf(t, 'ACDB_BLKREFOBJECTCONTEXTDATA_CLASS').map((r) => [+v(r, 10), +v(r, 20), +v(r, 41), +v(r, 42), +v(r, 43), +v(r, 50)]).sort((a, b) => a[2] - b[2]);
  for (const o of [{}, { patch: false }]) {
    const d = open(src, 'a.dxf'), e = typ(d, 'INSERT'); assert.deepEqual(e._anno.scales, ['1:50', '1:100']); assert.equal(e._anno.paper.s, 1);
    A.setCannoscale(d, '1:100'); assert.deepEqual([typ(d, 'INSERT').xScale, typ(d, 'INSERT').insertionPoint.y], [100, 950]);
    let t = writeDxf2004(d, o); audit(t);
    assert.deepEqual(scl(t), [[0, 900, 50, 50, 50, 0], [0, 950, 100, 100, 100, 0]]); assert.equal(+v(recsOf(t, 'INSERT')[0], 41), 100);
    assert.deepEqual(typ(open(t, 'b.dxf'), 'INSERT')._anno.paper, e._anno.paper);
    edit(d, typ(d, 'INSERT'), (x) => { x.xScale = x.yScale = x.zScale = 200; A.addScaleTo(x, '1:20'); }); // kâğıt ölçeği 2
    t = writeDxf2004(d, o); audit(t); assert.deepEqual(scl(t).map((x) => x[2]), [40, 100, 200]);
    // ANNORESET: konum farkı bağlamdan da kalkar
    const d2 = open(src, 'a.dxf'); edit(d2, typ(d2, 'INSERT'), (x) => { delete x._anno.off; }); t = writeDxf2004(d2, o); audit(t); assert.deepEqual(scl(t).map((x) => x[1]), [900, 900]);
    // ölçekleri orantılı olmayan bağlam: ek açıklamalı sayılmaz, kayıt aynen durur
    const bad = src.replace(/\n41\n100\n42\n100\n43\n100\n/, '\n41\n50\n42\n50\n43\n50\n'); assert.notEqual(bad, src);
    const d3 = open(bad, 'a.dxf'); assert.equal(typ(d3, 'INSERT')._anno, undefined); A.setCannoscale(d3, '1:100'); assert.equal(typ(d3, 'INSERT').xScale, 50);
    t = writeDxf2004(d3, o); audit(t); assert.deepEqual(scl(t), scl(bad));
  }
});

// ---------------------------------------------------------------- 2) ölçüler, LEADER, MLINE

const DIM_T = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION']);
const flat = (r) => r.filter(([c]) => (c >= 1 && c <= 7 && c !== 5) || (c >= 10 && c < 80) || (c >= 40 && c < 150) || (c >= 270 && c < 300)).map(([c, x]) => [c, Number.isFinite(+x) && x.trim() !== '' ? +(+x).toFixed(5) : x.trim()]);
const val = (x) => (x == null ? null : x.trim() !== '' && Number.isFinite(+x) ? +(+x).toFixed(6) : x.trim());
/** İki kaydın aynı kodlu noktaları (dx,dy) kadar kaymış mı */
function shifted(a, b, dx, dy, codes) { for (const c of codes) { const p = v(a, c), q = v(b, c); if (p == null) { assert.equal(q, undefined, String(c)); continue; } assert.ok(Math.abs(+q - +p - (c % 100 >= 20 && c % 100 < 30 ? dy : dx)) < 1e-6, `${c}: ${p} → ${q}`); } }

test('Ölçü / LEADER / MLINE: dokunulmayan nesne tam yazımda kaynak alanlarıyla kalır, DIMASSOC ve MLINESTYLE korunur', () => {
  const src = sample('example_2000.dxf').toString('utf8'), d = open(src, 'e.dxf'), t = writeDxf2004(d, { patch: false }); audit(t);
  const SS = parseSource(src).recs.filter((r) => r.sec === 'ENTITIES' && (DIM_T.has(r.type) || r.type === 'MLINE'));
  assert.equal(SS.length, 11);
  for (const s of SS) {
    const a = rec(src, s.h), b = rec(t, s.h); assert.ok(b, s.h); assert.equal(b[0][1], s.type);
    const sub = (r) => flat(r.slice(r.findIndex(([c, x]) => c === 100 && x.trim() !== 'AcDbEntity')).filter(([c]) => c !== 2 && c < 1000));
    assert.deepEqual(sub(b), sub(a), `${s.type} ${s.h}`);
    if (s.type === 'DIMENSION') assert.ok(recsOf(t, 'BLOCK').some((x) => v(x, 2) === v(b, 2)), 'ölçü bloğu');
  }
  // 42F, tam yazımda yeniden numaralanan 3B çoklu çizgi köşesine bağlıdır: 331 = 0 ile yarım yazılmaz, kaldırılır
  assert.deepEqual(recsOf(t, 'DIMASSOC').map((r) => v(r, 5)).sort(), recsOf(src, 'DIMASSOC').map((r) => v(r, 5)).filter((h) => h !== '42F').sort());
  assert.deepEqual(recsOf(t, 'MLINESTYLE').map((r) => v(r, 2).toUpperCase()), recsOf(src, 'MLINESTYLE').map((r) => v(r, 2).toUpperCase()));
});

test('Ölçü: taşınan ve yazısı değişen ölçü kendi türünde yazılır, *D bloğu yeniden kurulur; patlatılmaz', () => {
  const src = sample('example_2000.dxf').toString('utf8');
  for (const o of [{}, { patch: false }]) {
    const d = open(src, 'e.dxf'), dims = [...d.items.values()].map((x) => x.e).filter((e) => DIM_T.has(e.type) && !e._native);
    assert.ok(dims.length >= 9, String(dims.length));
    for (const e of dims) moveE(d, e, xf(1000, 500));
    const t = writeDxf2004(d, o), back = open(t, 't.dxf'); audit(t);
    for (const e of dims) {
      const h = String(e.handle).toUpperCase(), a = rec(src, h), b = rec(t, h);
      assert.equal(b?.[0][1], e.type, h);
      shifted(a, b, 1000, 500, [10, 20, 11, 21, 13, 23, 14, 24, 15, 25]);
      for (const c of [1, 3, 42, 50, 70, 71]) assert.deepEqual(val(v(b, c)), val(v(a, c)), `${h} ${c}`);
      assert.ok(back.blocks.get(v(b, 2))?.entities?.length, h);
    }
    const d2 = open(src, 'e.dxf'), e = [...d2.items.values()].map((x) => x.e).find((x) => x.type === 'DIMENSION' && !x._native);
    edit(d2, e, (x) => { x.text = 'L=<> mm'; });
    const b = rec(writeDxf2004(d2, o), String(e.handle).toUpperCase());
    assert.equal(b[0][1], 'DIMENSION'); assert.equal(v(b, 1), 'L=<> mm');
  }
});

test('MLINE: taşınan çoklu çizgi MLINE kalır; hizalama, ölçek, eleman ve kesme parametreleri korunur; R2000 DWG hattında patlatılıp raporlanır', () => {
  const src = sample('example_2000.dxf').toString('utf8');
  for (const o of [{}, { patch: false }]) {
    const d = open(src, 'e.dxf'), e = typ(d, 'MLINE'), h = String(e.handle).toUpperCase(); moveE(d, e, xf(1000, 500));
    const t = writeDxf2004(d, o), a = rec(src, h), b = rec(t, h); audit(t);
    assert.equal(b[0][1], 'MLINE');
    for (const c of [2, 40, 70, 71, 72, 73]) assert.deepEqual(val(v(b, c)), val(v(a, c)), String(c));
    const seq = (r, c) => r.filter((x) => x[0] === c).map((x) => +(+x[1]).toFixed(6));
    for (const c of [12, 22, 13, 23, 74, 41, 75, 42]) assert.deepEqual(seq(b, c), seq(a, c), String(c));
    assert.deepEqual(seq(b, 11), seq(a, 11).map((x) => +(x + 1000).toFixed(6))); assert.deepEqual(seq(b, 21), seq(a, 21).map((x) => +(x + 500).toFixed(6)));
  }
  const d = open(src, 'e.dxf');
  assert.equal(recsOf(writeDxf2004(d, DWG_DXF_OPTS), 'MLINE').length, 0); assert.equal(saveReport(d, { dwg: true }).converted.MLINE, 1);
});

test('LEADER: çengel, bağlı yazı (340), eğri ve DSTYLE verisi korunur; taşınınca LEADER kalır; bağlı yazı silinince yazısız olur', () => {
  const d0 = new CadDocument();
  d0.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }, { type: 'MTEXT', layer: '0', text: 'NOT', insertionPoint: { x: 30, y: 20, z: 0 }, textHeight: 2.5, rectWidth: 20, rotation: 0, attachmentPoint: 1, styleName: 'Standard' }]);
  let T = writeDxf2004(d0).replace(/\r\n/g, '\n').replace(/(\$HANDSEED\n\s*5\n)[0-9A-F]+/, '$1FFFF');
  const mt = v(recsOf(T, 'MTEXT')[0], 5), ms = v(recsOf(T, 'BLOCK_RECORD').find((r) => /^\*model_space$/i.test(v(r, 2))), 5);
  const L = ['0', 'LEADER', '5', 'F0B', '330', ms, '100', 'AcDbEntity', '8', '0', '100', 'AcDbLeader', '3', 'Standard', '71', '1', '72', '0', '73', '0', '74', '1', '75', '1', '40', '2.5', '41', '20.0', '76', '3', '10', '0.0', '20', '0.0', '30', '0.0', '10', '20.0', '20', '20.0', '30', '0.0', '10', '29.0', '20', '20.0', '30', '0.0', '340', mt,
    '211', '1.0', '221', '0.0', '231', '0.0', '210', '0.0', '220', '0.0', '230', '1.0', '212', '0.0', '222', '0.0', '232', '0.0', '213', '1.0', '223', '0.0', '233', '0.0', '1001', 'ACAD', '1000', 'DSTYLE', '1002', '{', '1070', '41', '1040', '3.5', '1002', '}'];
  let i = T.indexOf('ENTITIES\n'); i = T.lastIndexOf('\n', T.indexOf('ENDSEC', i) - 2) + 1;
  const src = T.slice(0, i) + L.join('\n') + '\n' + T.slice(i); audit(src);
  for (const o of [{}, { patch: false }]) {
    const d = open(src, 'l.dxf'); assert.equal(byH(d, 'F0B').type, 'LEADER');
    const same = rec(writeDxf2004(d, { ...o }), 'F0B'), a = rec(src, 'F0B');
    const body = (r) => flat(r.slice(r.findIndex(([c, x]) => c === 100 && x === 'AcDbLeader')));
    assert.deepEqual(body(same), body(a)); assert.ok(same.some(([c, x]) => c === 1040 && +x === 3.5), 'DSTYLE');
    moveE(d, byH(d, 'F0B'), xf(100, 50));
    const t = writeDxf2004(d, o), b = rec(t, 'F0B'); audit(t);
    const pts = (r, c) => r.filter((x) => x[0] === c).map((x) => +x[1]);
    assert.equal(b[0][1], 'LEADER'); assert.deepEqual(pts(b, 10), [100, 120, 129]); assert.deepEqual(pts(b, 20), [50, 70, 70]);
    for (const c of [3, 71, 72, 73, 74, 75, 76, 40, 41, 213]) assert.deepEqual(val(v(b, c)), val(v(a, c)), String(c));
    assert.equal(v(b, 340), v(recsOf(t, 'MTEXT')[0], 5)); assert.ok(b.some(([c, x]) => c === 1040 && +x === 3.5));
    d.deleteIds('sil', [[...d.items.values()].find((x) => x.e.type === 'MTEXT').id]);
    const t2 = writeDxf2004(d, o), c2 = rec(t2, 'F0B'); audit(t2); assert.equal(v(c2, 340), undefined); assert.equal(val(v(c2, 73)), 3);
  }
});

test('Açıklamalı: adından çözülemeyen ölçek dosyadan alınır; kayıp raporu güncellenen bağlamı kayıp saymaz, atılanı sayar', () => {
  const src = annoDxf().replace(/\n1:100\n/g, '\nDetay\n');
  const d = open(src, 'a.dxf'), tx = typ(d, 'TEXT');
  assert.deepEqual(tx._anno.scales, ['1:50', 'Detay']); assert.equal(A.nOfName(d, 'Detay'), 100);
  assert.equal(A.displayEntity(d, tx, 100).startPoint.x, 40);
  const t = writeDxf2004(d, { patch: false }); assert.deepEqual(recsOf(t, 'SCALE').map((r) => v(r, 300)).filter((x) => x === 'Detay'), ['Detay']);
  // BASKA_VERI girdisi olmadan: bağlam güncellenince kayıp yok, döndürülen INSERT'te var
  const lean = annoDxf().replace(/3\nBASKA_VERI\n360\n\w+\n/g, '').replace(/0\nXRECORD\n5\nA\d5\n[\s\S]*?1\nBASKA\n/g, '');
  const d2 = open(lean, 'a.dxf'); moveE(d2, typ(d2, 'TEXT'), xf(5, 5)); assert.equal(saveReport(d2).xdict, 0);
  moveE(d2, typ(d2, 'INSERT'), [0, 1, -1, 0, 0, 0]); assert.equal(saveReport(d2).xdict, 1);
});
