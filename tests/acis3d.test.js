// acis3d: ACIS SAT/SAB okuma (düzlem, silindir/koni, küre, tor), DXF şifre çözümü, R2013+ ACDSDATA (SAB), üçgen alanı
// (analitik ±%1), desteklenmeyen yüz sayımı, POLYFACE / M×N ağ görüntüleme (collect3D sağlayıcısı), plan çizimi, rapor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import { scanDxfPass, readDxfText, acisEncrypt, acisDecrypt, satBody } from '../src/dxfpass.js';
import { collect3D } from '../src/view3d.js';
import { tess, translate, I } from '../src/geometry.js';
import { decodeLine, satFromTags, acisSourceOf, acdsRecord, hexToBytes, looksLikeSat } from '../src/acis/decrypt.js';
import { parseSat, parseSab, isSab, loadAcis, buildModel } from '../src/acis/sat.js';
import { tessellateModel, soupArea, soupVolume, makeSurface } from '../src/acis/tess.js';
import { polyMeshFromRaw, isPolyMeshRaw, polylineHeader } from '../src/acis/polymesh.js';
import { acisMesh, scanDocAcis, summaryText, isAcisEntity, isPolyMeshEntity, entityXf, planTess } from '../src/acis/doc.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/region.js';
import { acisView3dProvider } from '../src/ext/acis3d.js';
import * as F from './acis3d-fixtures.js';
import { budget } from './_env.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
const rel = (a, b) => Math.abs(a / b - 1);
const areaOf = (sat, opts) => { const t = tessellateModel(loadAcis(sat), opts); return { A: soupArea(t.tri), V: soupVolume(t.tri), t }; };

function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc = new CadDocument();
  doc.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects), pass: scanDxfPass(txt) }, 'acis.dxf');
  return doc;
}
/** collect3D için asgari belge */
function miniDoc(ents, blocks = {}) {
  const items = new Map(), order = [];
  ents.forEach((e, i) => { items.set(i + 1, { id: i + 1, e }); order.push(i + 1); });
  return { items, order, layers: new Map([['0', { name: '0', color: '#ffffff' }]]), blocks: new Map(Object.entries(blocks)), layouts: [] };
}
const faceCount = (data) => { let n = 0; for (const a of data.faces.values()) n += a.length / 9; return n; };
const allFaces = (data) => { const out = []; for (const a of data.faces.values()) out.push(...a); return out; };

// ---------------------------------------------------------------- şifre çözümü

test('acis3d: DXF ACIS satır şifresi (159 − c, "^ " kuralı) — dxfpass şifrelemesiyle gidiş-dönüş', () => {
  const s = '400 26 1 0 body $-1 $1 $-1 $-1 # A_@~ ^';
  const enc = acisEncrypt(s);
  assert.ok(enc.includes('^ '), 'A → "^ " kaçışı');
  assert.equal(decodeLine(enc), s);
  assert.equal(decodeLine(enc), acisDecrypt(enc));
  assert.equal(decodeLine('koo mi n o'), '400 26 1 0');
});

test('acis3d: 1/3 grup çiftlerinden SAT (3 = önceki satırın devamı), şifresiz veri de kabul', () => {
  const sat = F.cube().B.sat(700);
  const body = satBody('3DSOLID', sat.replace(/\n$/, ''));
  assert.ok(body.some((t) => t[0] === 1));
  const out = satFromTags(body);
  assert.equal(out.trim(), sat.trim());
  // uzun satır 3 gruplarına bölünmüş
  const long = 'x'.repeat(300);
  const t2 = satFromTags([[100, 'AcDbModelerGeometry'], [70, '1'], [1, '700 0 1 0'], [1, long.slice(0, 255)], [3, long.slice(255)]]);
  assert.equal(t2.split('\n')[1], long);
  assert.ok(looksLikeSat(t2));
  assert.equal(satFromTags([[1, 'çöp']]), null);
});

// ---------------------------------------------------------------- ayrıştırma

test('acis3d: SAT kayıt ayrıştırma — sürüm 700 (kimlik + pattern) ve 400, @dizgiler, sıra numaraları', () => {
  const a = parseSat(F.cube().B.sat(700));
  assert.equal(a.version, 700);
  assert.equal(a.records[0].name, 'body');
  assert.ok(a.records.some((r) => r.name === 'plane-surface'));
  const edge = a.records.find((r) => r.name === 'edge');
  assert.ok(edge.data.includes('unknown'), '@7 dizgisi tek belirteç');
  const b = parseSat(F.cube().B.sat(400));
  assert.equal(b.version, 400);
  assert.equal(b.records.length, a.records.length);
  // "-N" sıra numaralı kayıtlar
  const txt = F.cube().B.sat(400).split('\n').map((L, i) => (i >= 3 && !L.startsWith('End') ? `-${i - 3} ${L}` : L)).join('\n');
  assert.equal(parseSat(txt).records.length, b.records.length);
  assert.throws(() => parseSat(''), /boş/);
});

// ---------------------------------------------------------------- analitik alan kabulü (±%1)

for (const [name, fn] of [['küp', F.cube], ['silindir', F.cylinder], ['küre', F.sphere], ['delikli plaka', F.plateWithHole],
  ['yarım küre', F.hemisphere], ['koni', F.cone], ['tor', F.torus]]) {
  test(`acis3d: ${name} — üçgen alanı analitik alanın ±%1'i, hacim ±%1, yüzler dışa dönük (SAT 700 ve 400)`, () => {
    const fx = fn();
    for (const v of [700, 400]) {
      const { A, V, t } = areaOf(fx.B.sat(v));
      assert.ok(rel(A, fx.AREA) < 0.01, `${name} v${v}: alan ${A} ≠ ${fx.AREA}`);
      assert.ok(rel(V, fx.VOLUME) < 0.01, `${name} v${v}: hacim ${V} ≠ ${fx.VOLUME} (yön)`);
      assert.equal(t.report.unsupported, 0);
      assert.equal(t.report.failed, 0, JSON.stringify(t.report.failedReasons));
      assert.equal(t.report.drawn, t.report.faces);
    }
  });
}

test('acis3d: daha ince açı adımı alan hatasını küçültür; mutlak tolerans uygulanır', () => {
  const fx = F.sphere();
  const e5 = rel(areaOf(fx.B.sat()).A, fx.AREA), e2 = rel(areaOf(fx.B.sat(), { angle: 2 }).A, fx.AREA);
  assert.ok(e2 < e5, `${e2} < ${e5}`);
  const et = rel(areaOf(fx.B.sat(), { tol: 0.001 }).A, fx.AREA);
  assert.ok(et < 0.002, String(et));
});

test('acis3d: desteklenmeyen (spline) yüz sayılır ve raporlanır, kalan yüzler çizilir', () => {
  const { B } = F.withSpline();
  const t = tessellateModel(loadAcis(B.sat()));
  assert.equal(t.report.faces, 6);
  assert.equal(t.report.drawn, 5);
  assert.equal(t.report.unsupported, 1);
  assert.deepEqual(t.report.unsupportedKinds, { spline: 1 });
  assert.ok(Math.abs(soupArea(t.tri) - 500) < 1e-6);
});

test('acis3d: gövde dönüşümü (transform) uygulanır; alan korunur', () => {
  const fx = F.cube(10);
  const c = Math.cos(Math.PI / 6), s = Math.sin(Math.PI / 6);
  fx.B.transform = [c, s, 0, -s, c, 0, 0, 0, 1, 100, 200, 5];
  const { A, V, t } = areaOf(fx.B.sat(700));
  assert.ok(Math.abs(A - 600) < 1e-6 && Math.abs(V - 1000) < 1e-6);
  let zMin = Infinity, xMin = Infinity;
  for (let i = 0; i < t.tri.length; i += 3) { xMin = Math.min(xMin, t.tri[i]); zMin = Math.min(zMin, t.tri[i + 2]); }
  assert.ok(Math.abs(zMin - 5) < 1e-9);
  assert.ok(xMin > 90 && xMin < 100, String(xMin));
});

test('acis3d: SAB (ikili) — her iki imza, SAT ile aynı alan', () => {
  const sat = F.cube().B.sat(700);
  for (const sig of ['ACIS BinaryFile', 'ASM BinaryFile4']) {
    const sab = F.satToSab(sat, sig);
    assert.ok(isSab(sab));
    const a = parseSab(sab);
    assert.equal(a.version, 700);
    assert.equal(a.records.length, parseSat(sat).records.length);
    const t = tessellateModel(buildModel(a));
    assert.ok(Math.abs(soupArea(t.tri) - 600) < 1e-9);
    assert.ok(Math.abs(soupVolume(t.tri) - 1000) < 1e-9);
  }
  assert.equal(isSab(new Uint8Array(20)), false);
});

test('acis3d: bozuk veri — hata yakalanır, rapor hatayı taşır', () => {
  const e = { type: '3DSOLID', _pass: { sat: '700 0 1 0\nx\n1 1 1\nbody $-1 -1 $-1 $9 $-1 $-1 #\nface 1 2 3 #\n' } };
  const r = acisMesh(e);
  assert.ok(r);
  assert.equal(r.tri.length, 0);
  // provider: üçgen yok → kenar yok; çizilmiş sayılır ama yüz yok — okunamayan kaynak (veri yok) false döner
  assert.equal(acisView3dProvider.entity({ type: '3DSOLID', _pass: { raw: [[0, '3DSOLID'], [100, 'AcDbEntity']], noData: true } }, { m: I, zOff: 0, col: '#fff', tri() {}, edge() {}, seg() {} }), false);
});

// ---------------------------------------------------------------- DXF kapları

test('acis3d: gerçek DXF (samples/example_2000.dxf, AutoCAD R2000 şifreli SAT) — REGION alanı, kapalı 3DSOLID', () => {
  const txt = readDxfText(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url)));
  const pass = scanDxfPass(txt);
  const acis = Object.entries(pass.ents).filter(([, i]) => ['3DSOLID', 'REGION', 'BODY'].includes(i.t));
  assert.equal(acis.length, 3);
  for (const [, info] of acis) {
    const src = acisSourceOf({ _pass: { raw: info.raw } });
    assert.equal(src.kind, 'sat');
    const t = tessellateModel(loadAcis(src));
    assert.equal(t.report.failed, 0);
    assert.equal(t.report.drawn, t.report.faces);
    if (info.t === '3DSOLID') assert.ok(soupVolume(t.tri) > 0, 'kapalı ve dışa dönük');
  }
  const reg = acis.find(([h]) => h === '176')[1];
  const t = tessellateModel(loadAcis(acisSourceOf({ _pass: { raw: reg.raw } })));
  // 3204.29 × 4029.15 dikdörtgen (köşe noktalarından)
  const A = (6836.331483613786986 - 3632.041854448754748) * (3983.339979056661832 + 45.80779034293664154);
  assert.ok(rel(soupArea(t.tri), A) < 1e-9);
});

test('acis3d: DXF yükleme hattı — ACIS katıları ve POLYFACE 3B görünümde, plan çiziminde kenarlar', () => {
  const doc = reload(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1'));
  const rows = scanDocAcis(doc).rows;
  assert.ok(rows.filter((r) => r.type === '3DSOLID' || r.type === 'REGION').length >= 1, JSON.stringify(rows));
  assert.ok(rows.some((r) => /POLYFACE/.test(r.type)), 'POLYFACE satırı');
  const colorOf = (p) => p.color || '#ffffff';
  const data = collect3D(doc, colorOf);
  assert.ok(data.stats.acis >= 1, JSON.stringify(data.stats));
  assert.ok(data.stats.polyfaces >= 1, JSON.stringify(data.stats));
  assert.equal(data.stats.solids, 0, 'okunamayan katı kalmadı');
  // plan: model alanındaki ACIS / POLYFACE nesnelerinin ilkelleri var
  for (const it of doc.items.values()) if (isAcisEntity(it.e) || isPolyMeshEntity(it.e)) assert.ok(it.prims.length > 0, it.e.type);
  const s = summaryText(scanDocAcis(doc).total);
  assert.match(s, /yüz çizildi/);
});

test('acis3d: R2013+ ACDSDATA (SAB) kaydı varlığa bağlanır ve okunur', () => {
  const sab = F.satToSab(F.cube().B.sat(700), 'ASM BinaryFile4');
  const hex = [...sab].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  const chunks = hex.match(/.{1,254}/g);
  const rec = [[0, 'ACDSRECORD'], [90, '1'], [2, 'AcDbDs::ID'], [280, '10'], [320, '2A'], [2, 'ASM_Data'], [280, '15'], [94, String(sab.length)], ...chunks.map((c) => [310, c])];
  const a = acdsRecord(rec);
  assert.equal(a.handle, '2A');
  assert.deepEqual([...hexToBytes(a.hex)], [...sab]);
  // DXF taraması: ENTITIES'te veri taşımayan 3DSOLID + ACDSDATA bölümü
  const lines = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1027', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES', '0', '3DSOLID', '5', '2A', '330', '1F', '100', 'AcDbEntity', '8', '0', '100', 'AcDbModelerGeometry', '290', '0', '2', '{00000000-0000-0000-0000-000000000000}', '100', 'AcDb3dSolid', '350', '0', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ACDSDATA', '70', '2', '71', '2', '0', 'ACDSRECORD', '90', '1', '2', 'AcDbDs::ID', '280', '10', '320', '2A', '2', 'ASM_Data', '280', '15', '94', String(sab.length),
    ...chunks.flatMap((c) => ['310', c]), '0', 'ENDSEC', '0', 'EOF'];
  const pass = scanDxfPass(lines.join('\n'));
  assert.equal(pass.ents['2A'].sab, hex);
  const src = acisSourceOf({ type: '3DSOLID', _pass: { raw: pass.ents['2A'].raw, sab: pass.ents['2A'].sab, noData: true } });
  assert.equal(src.kind, 'sab');
  const t = tessellateModel(loadAcis(src));
  assert.ok(Math.abs(soupArea(t.tri) - 600) < 1e-9);
});

// ---------------------------------------------------------------- 3B sağlayıcı (collect3D)

test('acis3d: collect3D — DWG SAT (_pass.sat) katısı üçgenlenir; INSERT ve _xf dönüşümü uygulanır', () => {
  const sat = F.cylinder(5, 10).B.sat(700);
  const solid = { type: '3DSOLID', layer: '0', handle: 'A1', _pass: { sat } };
  const d1 = collect3D(miniDoc([solid]), () => '#ff0000');
  assert.equal(d1.stats.acis, 1);
  assert.ok(faceCount(d1) > 100);
  assert.ok(rel(soupArea(allFaces(d1)), F.cylinder(5, 10).AREA) < 0.01);
  assert.ok(d1.edges.size > 0, 'B-rep kenarları');
  // blok içinde, ötelenmiş ekleme
  const blk = { name: 'K', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ ...solid, handle: 'B1' }] };
  const ins = { type: 'INSERT', layer: '0', name: 'K', insertionPoint: { x: 100, y: 50, z: 7 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 };
  const d2 = collect3D(miniDoc([ins], { K: blk }), () => '#ff0000');
  const f2 = allFaces(d2);
  let xMin = Infinity, zMin = Infinity;
  for (let i = 0; i < f2.length; i += 3) { xMin = Math.min(xMin, f2[i]); zMin = Math.min(zMin, f2[i + 2]); }
  assert.ok(Math.abs(xMin - 95) < 0.05, String(xMin));
  assert.ok(Math.abs(zMin - 7) < 1e-9, String(zMin));
  // TAŞI (_xf)
  const moved = { ...solid, handle: 'A2', _xf: translate(10, 0) };
  const f3 = allFaces(collect3D(miniDoc([moved]), () => '#f00'));
  let x3 = Infinity; for (let i = 0; i < f3.length; i += 3) x3 = Math.min(x3, f3[i]);
  assert.ok(Math.abs(x3 - 5) < 0.05);
  // aynalanmış: hacim işareti korunur (üçgen yönü çevrilir)
  const T = entityXf({ _xf: [-1, 0, 0, 1, 0, 0] }, I, 0);
  assert.equal(T.mirror, true);
  const mir = allFaces(collect3D(miniDoc([{ ...solid, handle: 'A3', _xf: [-1, 0, 0, 1, 0, 0] }]), () => '#f00'));
  assert.ok(soupVolume(mir) > 0);
});

test('acis3d: kapalı katmandaki ve okunamayan katılar — yerleşik davranış korunur', () => {
  const doc = miniDoc([{ type: '3DSOLID', layer: '0', _pass: { raw: [[0, '3DSOLID'], [100, 'AcDbEntity']], noData: true } }]);
  const d = collect3D(doc, () => '#fff');
  assert.equal(d.stats.solids, 1);
  assert.ok(!d.stats.acis);
  // yerel VoltCAD REGION'u ACIS sayılmaz
  assert.equal(isAcisEntity({ type: 'REGION', loops: [] }), false);
  assert.equal(isAcisEntity({ type: 'REGION' }), true);
});

// ---------------------------------------------------------------- POLYFACE / M×N ağ

const vtx = (x, y, z, flag, idx = []) => [[0, 'VERTEX'], [8, '0'], [100, 'AcDbEntity'], [100, 'AcDbVertex'], [10, String(x)], [20, String(y)], [30, String(z)], [70, String(flag)], ...idx.map((v, k) => [71 + k, String(v)])];
function pfaceCube() {
  const raw = [[0, 'POLYLINE'], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbPolyFaceMesh'], [66, '1'], [10, '0'], [20, '0'], [30, '0'], [70, '64'], [71, '8'], [72, '6']];
  const P = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
  const Fc = [[1, 4, 3, 2], [5, 6, 7, 8], [1, 2, 6, 5], [2, 3, 7, 6], [3, 4, 8, 7], [4, 1, 5, -8]]; // son yüzün 4. kenarı görünmez
  const sub = [...P.map((p) => vtx(...p, 192)), ...Fc.map((f) => vtx(0, 0, 0, 128, f)), [[0, 'SEQEND']]];
  return { raw, sub };
}

test('acis3d: POLYFACE (70 & 64) — yüzler, görünmez kenar, alan', () => {
  const { raw, sub } = pfaceCube();
  assert.equal(isPolyMeshRaw(raw), true);
  assert.equal(polylineHeader(raw).flags, 64);
  const m = polyMeshFromRaw(raw, sub);
  assert.equal(m.kind, 'pface');
  assert.equal(m.pos.length, 24);
  assert.equal(m.tri.length / 3, 12);
  assert.equal(m.faces, 6);
  assert.equal(m.invisible, 1);
  const e = { type: 'POLYLINE', layer: '0', handle: '9', _pass: { raw, sub } };
  const d = collect3D(miniDoc([e]), () => '#0f0');
  assert.equal(d.stats.polyfaces, 1);
  assert.equal(faceCount(d), 12);
  assert.ok(Math.abs(soupArea(allFaces(d)) - 6) < 1e-12);
  // plan çizimi: kenar izdüşümleri
  const prims = []; tess(e, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, prims);
  assert.ok(prims.length >= 8 && prims.every((p) => p.t === 'pl'));
});

test('acis3d: M×N çokgen ağı (70 & 16) — açık/kapalı N yönü, yumuşatılmış ağ uydurma köşeleri', () => {
  const mk = (flags, m, n, extra = []) => [[0, 'POLYLINE'], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbPolygonMesh'], [70, String(flags)], [71, String(m)], [72, String(n)], ...extra];
  const grid = (m, n, flag = 64) => { const s = []; for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) s.push(vtx(i, j, (i * j) % 2, flag)); return s; };
  const open = polyMeshFromRaw(mk(16, 3, 4), grid(3, 4));
  assert.equal(open.kind, 'mesh');
  assert.equal(open.tri.length / 3, 2 * 2 * 3);
  const closed = polyMeshFromRaw(mk(16 | 32, 3, 4), grid(3, 4));
  assert.equal(closed.tri.length / 3, 2 * 2 * 4);
  // yumuşatılmış: denetim noktaları (16) atlanır, 73×74 uydurma köşesi (8) kullanılır
  const sm = polyMeshFromRaw(mk(16 | 4, 2, 2, [[73, '3'], [74, '3'], [75, '6']]), [...grid(2, 2, 16), ...grid(3, 3, 8)]);
  assert.equal(sm.m, 3); assert.equal(sm.tri.length / 3, 8);
  assert.equal(polyMeshFromRaw(mk(16, 3, 4), grid(2, 2)), null, 'eksik köşe');
  assert.equal(polyMeshFromRaw(mk(8, 3, 4), grid(3, 4)), null, '3B polyline ağ değil');
  const e = { type: 'POLYLINE', layer: '0', _pass: { raw: mk(16, 3, 4), sub: grid(3, 4) } };
  assert.equal(faceCount(collect3D(miniDoc([e]), () => '#00f')), 12);
});

// ---------------------------------------------------------------- plan ve rapor

test('acis3d: plan çizimi (registerEntityTess) — 3DSOLID kenar izdüşümü, yerel REGION çizimi korunur', () => {
  const e = { type: '3DSOLID', layer: '0', _pass: { sat: F.cube(10).B.sat() } };
  const prims = []; tess(e, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, prims);
  assert.equal(prims.length, 12, 'küpün 12 kenarı');
  const reg = { type: 'REGION', layer: '0', loops: [[{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }]] };
  const p2 = []; tess(reg, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, p2);
  assert.equal(p2.length, 1, 'yerel REGION halkası');
  const acisReg = { type: 'REGION', layer: '0', _pass: { sat: F.cube(10).B.sat() } };
  const p3 = []; tess(acisReg, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, p3);
  assert.equal(p3.length, 12);
  assert.equal(planTess({ type: 'LINE' }, { pl() {} }), false);
});

test('acis3d: belge raporu — desteklenmeyen yüz sayısı satırda ve özette', () => {
  const doc = miniDoc([
    { type: '3DSOLID', layer: 'A', handle: '10', _pass: { sat: F.withSpline().B.sat() } },
    { type: 'BODY', layer: 'B', handle: '11', _pass: { sat: F.sphere().B.sat(400) } },
    { type: '3DSOLID', layer: 'C', handle: '12', _pass: { raw: [[0, '3DSOLID'], [100, 'AcDbEntity']], noData: true } },
    { type: 'POLYLINE', layer: '0', handle: '13', _pass: pfaceCube() },
  ]);
  const { rows, total } = scanDocAcis(doc);
  assert.equal(rows.length, 4);
  const r0 = rows.find((r) => r.handle === '10');
  assert.equal(r0.unsupported, 1);
  assert.match(r0.unsupportedKinds, /spline ×1/);
  assert.equal(r0.status, 'kısmen çizildi');
  assert.equal(rows.find((r) => r.handle === '11').status, 'çizildi');
  assert.match(rows.find((r) => r.handle === '12').status, /verisi yok/);
  assert.equal(total.unsupported, 1);
  assert.equal(total.unread, 1);
  assert.equal(total.polyfaces, 1);
  const s = summaryText(total);
  assert.match(s, /1 desteklenmeyen yüz \(spline ×1\)/);
  assert.match(summaryText(scanDocAcis(miniDoc([])).total), /yok/);
});

test('acis3d: yüzey değerlendiricileri — uv(ev(u, v)) tutarlı, normaller birim', () => {
  const S = [
    makeSurface({ kind: 'cone', center: [1, 2, 3], normal: [0, 0, 1], major: [4, 0, 0], ratio: 1, sin: 0.3, cos: Math.sqrt(1 - 0.09) }),
    makeSurface({ kind: 'sphere', center: [0, 0, 0], radius: 3, uDir: [1, 0, 0], pole: [0, 0, 1] }),
    makeSurface({ kind: 'torus', center: [0, 0, 0], normal: [0, 1, 0], major: 10, minor: 2, uDir: [1, 0, 0] }),
  ];
  for (const s of S) for (const [u, v] of [[0.3, 0.4], [-2, 1.1], [3, -0.7]]) {
    const p = s.ev(u, v), [u2, v2] = s.uv(p), q = s.ev(u2, v2);
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-9, s.kind);
    const n = s.nrm(u, v);
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-9);
  }
  assert.equal(makeSurface({ kind: 'cone', center: [0, 0, 0], normal: [0, 0, 1], major: [1, 0, 0], sin: 1, cos: 0 }), null);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri

const zRange = (f) => { let lo = Infinity, hi = -Infinity, xl = Infinity, xh = -Infinity; for (let i = 0; i < f.length; i += 3) { lo = Math.min(lo, f[i + 2]); hi = Math.max(hi, f[i + 2]); xl = Math.min(xl, f[i]); xh = Math.max(xh, f[i]); } return { lo, hi, xl, xh }; };

test('acis3d: ölçekli / aynalı blok — INSERT Z ölçeği (işaretli) ACIS katısına uygulanır, iç içe bloklarda birikir', () => {
  const fx = F.cylinder(5, 10);
  const solid = { type: '3DSOLID', layer: '0', handle: 'C1', _pass: { sat: fx.B.sat(700) } };
  const K = { name: 'K', basePoint: { x: 0, y: 0, z: 0 }, entities: [solid] };
  const ins = (o) => ({ type: 'INSERT', layer: '0', name: 'K', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
  // eşit ölçek 2: x −10..10, z 0..20; hacim 8 kat, pozitif
  const f1 = allFaces(collect3D(miniDoc([ins({ xScale: 2, yScale: 2, zScale: 2 })], { K }), () => '#f00'));
  const r1 = zRange(f1);
  assert.ok(Math.abs(r1.xl + 10) < 0.05 && Math.abs(r1.xh - 10) < 0.05, JSON.stringify(r1));
  assert.ok(Math.abs(r1.lo) < 1e-9 && Math.abs(r1.hi - 20) < 1e-9, JSON.stringify(r1));
  assert.ok(rel(soupVolume(f1), fx.VOLUME * 8) < 0.01);
  // birim dönüşümü (25,4) — Z de ölçeklenir
  const r2 = zRange(allFaces(collect3D(miniDoc([ins({ xScale: 25.4, yScale: 25.4, zScale: 25.4 })], { K }), () => '#f00')));
  assert.ok(Math.abs(r2.hi - 254) < 1e-6, JSON.stringify(r2));
  // zScale = −1: Z aynalanır (−10..0), üçgen yönü çevrilir (hacim pozitif kalır)
  const f3 = allFaces(collect3D(miniDoc([ins({ zScale: -1 })], { K }), () => '#f00'));
  const r3 = zRange(f3);
  assert.ok(Math.abs(r3.lo + 10) < 1e-9 && Math.abs(r3.hi) < 1e-9, JSON.stringify(r3));
  assert.ok(soupVolume(f3) > 0 && rel(soupVolume(f3), fx.VOLUME) < 0.01);
  // OCS'si ters blok (ekstrüzyon 0,0,−1): x aynası + Z işareti → dönme; hacim pozitif, z −10..0
  const f4 = allFaces(collect3D(miniDoc([ins({ extrusionDirection: { x: 0, y: 0, z: -1 } })], { K }), () => '#f00'));
  const r4 = zRange(f4);
  assert.ok(Math.abs(r4.lo + 10) < 1e-9 && Math.abs(r4.hi) < 1e-9, JSON.stringify(r4));
  assert.ok(soupVolume(f4) > 0);
  // iç içe: dış blok zScale 3, iç ekleme zScale 2 → z 0..60
  const OUT = { name: 'OUT', basePoint: { x: 0, y: 0, z: 0 }, entities: [ins({ zScale: 2 })] };
  const r5 = zRange(allFaces(collect3D(miniDoc([ins({ name: 'OUT', zScale: 3 })], { K, OUT }), () => '#f00')));
  assert.ok(Math.abs(r5.lo) < 1e-9 && Math.abs(r5.hi - 60) < 1e-9, JSON.stringify(r5));
  // entityXf: _zs ile 3B yön
  assert.equal(entityXf({ _zs: -1 }, I, 0).mirror, true);
  assert.equal(entityXf({ _zs: -1, _xf: [-1, 0, 0, 1, 0, 0] }, I, 0).mirror, false);
  assert.equal(entityXf({ _zs: 2 }, I, 0).zs, 2);
});

test('acis3d: ince tor — yüz üçgen bütçesi ızgarayı seyreltir (donma yok), alan doğru kalır', () => {
  const B = F.torus(1000, 1).B;
  const A = 4 * Math.PI * Math.PI * 1000;
  for (const angle of [5, 1]) {
    const t0 = Date.now();
    const t = tessellateModel(loadAcis(B.sat(700)), { angle });
    const n = t.tri.length / 9;
    assert.ok(n <= 130000, `açı ${angle}: ${n} üçgen`);
    assert.ok(t.report.coarse >= 1);
    assert.ok(rel(soupArea(t.tri), A) < 0.01, String(soupArea(t.tri)));
    assert.ok(Date.now() - t0 < budget(4000), `açı ${angle}: ${Date.now() - t0} ms`);
  }
  // olağan tor bütçeye takılmaz
  const r = tessellateModel(loadAcis(F.torus().B.sat(700)));
  assert.equal(r.report.coarse, 0);
  // model bütçesi de yüz bütçesini sınırlar
  const small = tessellateModel(loadAcis(B.sat(700)), { maxTris: 5000 });
  assert.ok(small.tri.length / 9 <= 6000, String(small.tri.length / 9));
});

test('acis3d: SAB eğri yüzler — silindir, küre, yarım küre, delikli plaka, koni, tor SAT ile aynı alan', () => {
  const cases = { cylinder: F.cylinder(), sphere: F.sphere(), hemisphere: F.hemisphere(), plate: F.plateWithHole(), cone: F.cone(), torus: F.torus() };
  for (const [nm, fx] of Object.entries(cases)) {
    if (!fx) continue;
    const sat = fx.B.sat(700);
    const tSat = tessellateModel(loadAcis(sat));
    for (const sig of ['ACIS BinaryFile', 'ASM BinaryFile4']) {
      const tSab = tessellateModel(loadAcis(F.satToSab(sat, sig)));
      assert.ok(rel(soupArea(tSab.tri), fx.AREA) < 0.01, `${nm} ${sig}: ${soupArea(tSab.tri)} / ${fx.AREA}`);
      assert.ok(Math.abs(soupArea(tSab.tri) - soupArea(tSat.tri)) < 1e-6 * fx.AREA, `${nm}: SAB ≠ SAT`);
    }
  }
  // tiplenmiş alanlar: kürenin yarıçapı double, koninin sin/cos/ölçek double
  const sp = parseSab(F.satToSab(F.sphere().B.sat(700))).records.find((r) => r.name === 'sphere-surface');
  assert.ok(sp.data.some((t) => t === 5), 'yarıçap ayrı double');
});
