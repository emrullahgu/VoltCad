// IFC içe aktarma (ifcin): STEP okuyucu, geometri değerlendiricisi, anlamsal model (katlar, mahaller, miktarlar, birimler)
// ve kat kesiti. Fikstür: kendi ürettiğimiz kurgusal örnek IFC (src/ifc/sample.js), IFC4 / IFC2X3 × mm / m.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseStep, parseArgs, decodeStepString, num, str, enumOf, isRef } from '../src/ifc/step.js';
import { triangulate2D, area2, createGeometry } from '../src/ifc/geom.js';
import { loadModelSteps, storeyCut, meshGroups, convexHull2, footprintFromMesh, categoryOf, unitsOf } from '../src/ifc/model.js';
import { sampleIfc, stepString, sampleGid } from '../src/ifc/sample.js';
import { ringArea2D } from '../src/geom/bvh.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const load = (text, o) => { const it = loadModelSteps(text, o); for (;;) { const r = it.next(); if (r.done) return r.value; } };
const VARIANTS = [['IFC4', 'mm'], ['IFC4', 'm'], ['IFC2X3', 'mm'], ['IFC2X3', 'm']];

test('STEP: dizgi kaçışları (\\X2\\, \\X\\, \\S\\, \'\'), türlenmiş değer, sayım, liste, yorum, $ ve *', () => {
  assert.equal(decodeStepString("Toplant\\X2\\0131\\X0\\ Odas\\X2\\0131\\X0\\"), 'Toplantı Odası');
  assert.equal(decodeStepString("\\X\\E7ay"), 'çay');
  assert.equal(decodeStepString("\\S\\g"), String.fromCharCode('g'.charCodeAt(0) + 128));
  assert.equal(decodeStepString("O''Neil"), "O'Neil");
  assert.equal(decodeStepString('\\X4\\0001F600\\X0\\'), '\u{1F600}');
  const t = "'a,b''c',#12,(1.5,-2.E-3,3),.T.,$,*,IFCLABEL('x'),/* yorum */ IFCPLANEANGLEMEASURE(0.5),\"0A\",()";
  const a = parseArgs(t, 0, t.length);
  assert.equal(a[0], "a,b'c");
  assert.deepEqual(a[1], { ref: 12 }); assert.ok(isRef(a[1]));
  assert.deepEqual(a[2], [1.5, -0.002, 3]);
  assert.equal(enumOf(a[3]), 'T');
  assert.equal(a[4], null);
  assert.deepEqual(a[5], { derived: true });
  assert.equal(str(a[6]), 'x'); assert.equal(a[6].type, 'IFCLABEL');
  assert.equal(num(a[7]), 0.5);
  assert.deepEqual(a[8], { binary: '0A' });
  assert.deepEqual(a[9], []);
  assert.equal(stepString("Açık 'ofis'"), "'A\\X2\\00E7\\X0\\\\X2\\0131\\X0\\k ''ofis'''");
  assert.equal(decodeStepString(stepString("Açık 'ofis'").slice(1, -1)), "Açık 'ofis'");
  assert.equal(sampleGid(1).length, 22);
  assert.notEqual(sampleGid(1), sampleGid(2));
});

test('STEP: dizinleme, başlık (şema), byType, eksik kimlik, karmaşık örnek, bozuk satır ve STEP olmayan dosya', () => {
  const text = [
    'ISO-10303-21;', 'HEADER;', "FILE_DESCRIPTION(('x'),'2;1');", "FILE_NAME('d.ifc','2026',(''),(''),'','uyg','');", "FILE_SCHEMA(('IFC4'));", 'ENDSEC;',
    'DATA;', "#1= IFCCARTESIANPOINT((0.,0.,0.));", '/* yorum; ) ( */', "#2=IFCDIRECTION((0.,0.,1.)) ;", "#10=IFCLABEL_BOZUK", "#3=(IFCA() IFCB());",
    "#4=IFCPROPERTYSINGLEVALUE('A;(b)',$,IFCTEXT('c)'),$);", 'ENDSEC;', 'END-ISO-10303-21;',
  ].join('\n');
  const M = parseStep(new TextEncoder().encode(text));
  assert.equal(M.schema, 'IFC4');
  assert.equal(M.header.name, 'd.ifc'); assert.equal(M.header.app, 'uyg');
  assert.deepEqual(M.byType('IFCCARTESIANPOINT'), [1]);
  assert.deepEqual(M.get(2).args[0], [0, 0, 1]);
  assert.equal(M.typeOf(3), '(COMPLEX)');
  assert.equal(M.get(4).args[0], 'A;(b)'); assert.equal(str(M.get(4).args[2]), 'c)');
  assert.equal(M.get(99), null);
  assert.equal(M.types().get('IFCDIRECTION'), 1);
  assert.throws(() => parseStep('merhaba'), /ISO-10303-21/);
});

test('üçgenleme: delikli çokgen alanı korunur; içbükey L; eş doğrusal köşe', () => {
  const triArea = (P, idx) => { let s = 0; for (let t = 0; t < idx.length; t += 3) { const a = P[idx[t]], b = P[idx[t + 1]], c = P[idx[t + 2]]; s += ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2; } return s; };
  const outer = [[0, 0], [10, 0], [10, 8], [0, 8]];
  const h1 = [[2, 2], [2, 4], [4, 4], [4, 2]], h2 = [[6, 5], [6, 7], [8, 7], [8, 5]];
  const rings = [outer, h1, h2];
  const idx = triangulate2D(rings);
  near(triArea(rings.flat(), idx), 80 - 4 - 4, 1e-9, 'delikli alan');
  for (let t = 0; t < idx.length; t += 3) { const P = rings.flat(); const a = P[idx[t]], b = P[idx[t + 1]], c = P[idx[t + 2]]; assert.ok((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) >= -1e-12, 'CCW üçgen'); }
  const L = [[0, 0], [6, 0], [6, 2], [3, 2], [3, 5], [0, 5]];
  near(triArea(L, triangulate2D([L])), area2(L), 1e-12, 'L');
  const C = [[0, 0], [2, 0], [4, 0], [4, 3], [0, 3]];
  near(triArea(C, triangulate2D([C])), 12, 1e-12, 'eş doğrusal');
  assert.deepEqual(convexHull2([[0, 0], [1, 1], [2, 0], [2, 2], [0, 2], [1, 0.5]]), [0, 0, 2, 0, 2, 2, 0, 2]);
  assert.equal(categoryOf('IFCWALLSTANDARDCASE'), 'wall'); assert.equal(categoryOf('IFCDOOR'), 'door'); assert.equal(categoryOf('IFCFLOWTERMINAL'), 'other');
});

for (const [schema, unit] of VARIANTS) {
  test(`örnek IFC (${schema}, ${unit}): katlar, birimler, mahal sayısı ve alanları IfcQuantityArea ±%1, yükseklikler`, () => {
    const { text, expect } = sampleIfc({ schema, unit });
    const W = load(text, { name: 'ornek.ifc' });
    const S = W.summary;
    assert.equal(S.schema, schema);
    near(S.units.length, unit === 'mm' ? 0.001 : 1, 1e-15);
    near(S.units.angle, Math.PI / 180, 1e-12, 'derece birimi');
    assert.deepEqual(S.storeys.map((s) => s.name), expect.storeys.map((s) => s.name));
    S.storeys.forEach((s, i) => near(s.elevation, expect.storeys[i].elevation, 1e-9, 'kat kotu'));
    assert.equal(S.spaces.length, expect.spaces.length, 'mahal sayısı');
    for (const ex of expect.spaces) {
      const sp = S.spaces.find((x) => x.name === ex.name);
      assert.ok(sp, ex.name);
      assert.equal(sp.longName, ex.longName);
      assert.equal(sp.src, ex.src, `${ex.name} ayak izi kaynağı`);
      near(sp.q.NetFloorArea, ex.area, 1e-9, 'miktar okundu');
      assert.ok(Math.abs(sp.area - sp.q.NetFloorArea) <= 0.01 * sp.q.NetFloorArea, `${ex.name}: alan ${sp.area} / miktar ${sp.q.NetFloorArea}`);
      near(sp.area, ex.area, 1e-6, 'kesin alan');
      near(sp.height, ex.height, 1e-9, 'yükseklik');
      near(sp.q.Height, ex.height, 1e-9, 'Height miktarı (uzunluk birimiyle ölçeklenir)');
      near(sp.zmin, ex.zmin, 1e-9, 'taban kotu');
      assert.ok(ringArea2D(sp.ring) > 0, 'CCW');
      assert.equal(sp.storey, S.storeys.find((s) => s.name === ex.storey).gid);
    }
    assert.equal(S.counts.byCat.wall, expect.walls);
    assert.equal(S.counts.byCat.door, 2); assert.equal(S.counts.byCat.window, 2); assert.equal(S.counts.byCat.column, 2);
    assert.equal(S.counts.openings, 4);
    assert.deepEqual(S.stats.unsupported, {});
    assert.equal(S.stats.failed, 0);
    assert.equal(S.apertures.length, 4);
    const win = S.apertures.find((a) => a.cat === 'window' && a.storey === S.storeys[0].gid);
    near(win.zmin, 0.9, 1e-9); near(win.zmax, 2.1, 1e-9);
    // 3B ağları: kategori grupları, origin'e göre Float32
    const G = meshGroups(W);
    assert.deepEqual(G.map((g) => g.cat).sort(), ['column', 'door', 'slab', 'wall', 'window']);
    assert.ok(G.every((g) => g.positions instanceof Float32Array && g.positions.length % 9 === 0));
  });
}

// ağ önbelleği Float32 (origin'e göre): kesit koordinatları ≈ 1e-6 m duyarlıdır
test('kat kesiti (z = kat kotu + 1 m): duvarlar kapalı halka, kapı / pencere boşlukları ana duvara bağlı, döndürülmüş iç duvar ve kolon', () => {
  const { text } = sampleIfc({ schema: 'IFC4', unit: 'mm' });
  const W = load(text);
  const st = W.summary.storeys;
  for (const [i, s] of st.entries()) {
    const c = storeyCut(W, { z: s.elevation + 1.0 });
    assert.equal(c.open, 0, 'kapalı ağlar → açık kesit yok');
    assert.deepEqual(c.counts, { wall: 5, column: 1, door: 1, window: 1 }, `kat ${i}`);
    const walls = c.items.filter((x) => x.cat === 'wall');
    assert.ok(walls.every((w) => w.rings.length === 1 && w.rings[0].closed && w.storey === s.gid));
    // iç duvar: 0,2 × 7,6 m, x = 5,9 … 6,1 (RefDirection ile döndürülmüş yerleşim)
    const inner = walls.find((w) => w.name === 'Ic duvar');
    near(Math.abs(ringArea2D(inner.rings[0].pts)), 0.2 * 7.6, 1e-5, 'iç duvar alanı');
    const xs = inner.rings[0].pts.filter((_, k) => k % 2 === 0);
    near(Math.min(...xs), 5.9, 1e-5); near(Math.max(...xs), 6.1, 1e-5);
    assert.equal(inner.voids.length, 1, 'kapı boşluğu');
    near(Math.abs(ringArea2D(inner.voids[0])), 0.3 * 0.9, 1e-5);
    const south = walls.find((w) => w.name === 'Dis duvar G');
    assert.equal(south.voids.length, 1, 'pencere boşluğu (2. katta eşlenmiş öğeli duvar)');
    near(Math.abs(ringArea2D(south.rings[0].pts)), 12 * 0.2, 1e-5);
    const col = c.items.find((x) => x.cat === 'column');
    near(Math.abs(ringArea2D(col.rings[0].pts)), 0.5 * 24 * 0.15 ** 2 * Math.sin((2 * Math.PI) / 24), 1e-5, '24 kenarlı çember');
  }
  // kesit kategorisi süzgeci ve yalnız kat elemanları
  const c2 = storeyCut(W, { z: 1.0, cats: ['wall'] });
  assert.deepEqual(c2.counts, { wall: 5 });
  const c3 = storeyCut(W, { z: 3.25 + 1, storey: st[0].gid, onlyStorey: true });
  assert.equal(c3.items.length, 0, '2. kat kotunda zemin kat elemanı yok');
  // döşeme kesiti: z = −0,1
  assert.deepEqual(storeyCut(W, { z: -0.1 }).counts, { slab: 1 });
  assert.throws(() => storeyCut(W, {}), /kotu/);
});

test('ayak izi: ağ kesiti dış halka + delik; birimler bulunmazsa metre; eksik geometri sayılır', () => {
  // içi boş kutu (dış 4 × 4, iç 2 × 2 delik): iki kapalı kabuk → dış halka ve delik
  const box = (x0, y0, x1, y1, z0, z1, inward = false) => {
    const P = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
    const F = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    const out = [];
    for (const f of F) { const ff = inward ? [f[0], f[2], f[1]] : f; for (const i of ff) out.push(...P[i]); }
    return out;
  };
  const fp = footprintFromMesh(Float64Array.from([...box(0, 0, 4, 4, 0, 3), ...box(1, 1, 3, 3, 0, 3, true)]));
  near(ringArea2D(fp.ring), 16, 1e-9); assert.equal(fp.holes.length, 1); near(ringArea2D(fp.holes[0]), -4, 1e-9);
  near(fp.height, 3, 1e-12);
  const text = ['ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;', "#1=IFCPROJECT('p',$,'P',$,$,$,$,$,$);", "#2=IFCWALL('w',$,'W',$,$,$,$,$,$);", 'ENDSEC;', 'END-ISO-10303-21;'].join('\n');
  const W = load(text);
  assert.equal(W.summary.units.found, false); assert.equal(W.summary.units.length, 1);
  assert.equal(W.summary.counts.noGeom, 1);
  assert.equal(W.summary.counts.elements, 0);
  assert.throws(() => load(text.replace("'IFC4'", "'AP214'")), /IFC şeması/);
  const M = parseStep(text);
  assert.equal(unitsOf(M).length, 1);
  assert.equal(createGeometry(M).productShape(null, null), null);
});

test('geometri: IfcIndexedPolyCurve yayı, IfcTrimmedCurve, türetilmiş profil, I profili, eşlenmiş öğe ölçeği, boolean yaklaşımı', () => {
  const text = ['ISO-10303-21;', 'HEADER;', "FILE_SCHEMA(('IFC4'));", 'ENDSEC;', 'DATA;',
    "#1=IFCCARTESIANPOINTLIST2D(((0.,0.),(2.,0.),(2.,1.),(1.,2.),(0.,1.)));",
    "#2=IFCINDEXEDPOLYCURVE(#1,(IFCLINEINDEX((1,2,3)),IFCARCINDEX((3,4,5)),IFCLINEINDEX((5,1))),.F.);",
    "#3=IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#2);",
    "#4=IFCCARTESIANPOINT((0.,0.,0.));", "#5=IFCAXIS2PLACEMENT3D(#4,$,$);", "#6=IFCDIRECTION((0.,0.,1.));",
    "#7=IFCEXTRUDEDAREASOLID(#3,#5,#6,1.);",
    "#8=IFCCARTESIANPOINT((0.,0.));", "#9=IFCAXIS2PLACEMENT2D(#8,$);",
    "#10=IFCISHAPEPROFILEDEF(.AREA.,$,#9,0.2,0.3,0.01,0.02,$,$,$);",
    "#11=IFCCARTESIANTRANSFORMATIONOPERATOR2D($,$,#8,2.);",
    "#12=IFCDERIVEDPROFILEDEF(.AREA.,$,#10,#11,$);",
    "#13=IFCEXTRUDEDAREASOLID(#12,#5,#6,1.);",
    "#14=IFCBOOLEANCLIPPINGRESULT(.DIFFERENCE.,#7,#99);",
    "#15=IFCCIRCLE(#9,1.);", "#16=IFCCARTESIANPOINT((1.,0.));", "#17=IFCCARTESIANPOINT((-1.,0.));",
    "#18=IFCTRIMMEDCURVE(#15,(#16),(#17),.T.,.CARTESIAN.);",
    'ENDSEC;', 'END-ISO-10303-21;'].join('\n');
  const M = parseStep(text);
  const G = createGeometry(M);
  const vol = (t) => { let v = 0; for (let i = 0; i < t.length; i += 9) v += (t[i] * (t[i + 4] * t[i + 8] - t[i + 5] * t[i + 7]) - t[i + 1] * (t[i + 3] * t[i + 8] - t[i + 5] * t[i + 6]) + t[i + 2] * (t[i + 3] * t[i + 7] - t[i + 4] * t[i + 6])) / 6; return v; };
  // yay (2,1)→(1,2)→(0,1): merkez (1,1), r = 1, yarım çember (üstte) → alan 2·1 + π/2
  const pr = G.profile({ ref: 3 })[0].outer;
  near(area2(pr), 2 + 6 * Math.sin(Math.PI / 12), 1e-9, 'yaylı profil (12 parçalı yarım çember)');
  near(Math.abs(vol(G.item({ ref: 7 }))), area2(pr), 1e-9, 'ekstrüzyon hacmi = profil alanı × 1');
  // I profili alanı: 2·b·tf + (d − 2tf)·tw, türetilmiş ×2 ölçek → ×4
  const Ia = 2 * 0.2 * 0.02 + (0.3 - 0.04) * 0.01;
  near(Math.abs(vol(G.item({ ref: 13 }))), 4 * Ia, 1e-12, 'türetilmiş profil (ölçek 2)');
  assert.ok(G.stats.approx.get('IFCISHAPEPROFILEDEF') >= 1);
  near(Math.abs(vol(G.item({ ref: 14 }))), area2(pr), 1e-9, 'boolean FARK: ilk işlenen');
  assert.ok(G.stats.approx.get('IFCBOOLEANCLIPPINGRESULT/DIFFERENCE') >= 1);
  const arc = G.curve2D({ ref: 18 });
  near(arc[0][0], 1, 1e-12); near(arc[arc.length - 1][0], -1, 1e-12); near(Math.max(...arc.map((p) => p[1])), 1, 1e-12, 'üst yarım çember');
});

test('samples/ornek-ofis.ifc üreticiyle aynıdır (belirlenimci) ve yüklenir', async () => {
  const { readFileSync } = await import('node:fs');
  const file = readFileSync(new URL('../samples/ornek-ofis.ifc', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(file, sampleIfc().text);
  assert.equal(load(file).summary.spaces.length, 5);
});
