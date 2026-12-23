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
