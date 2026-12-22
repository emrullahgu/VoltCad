// Geometri araçları — saf hesaplar: BOUNDARY bölge/ada çözücüsü, WIPEOUT halkası, MEASUREGEOM bağıntıları, MATCHPROP ayarları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { tess, I, primsBBox } from '../src/geometry.js';
import { regionAt, regionFromSegments, regionPolylines, ringToVertices, ringArea, simplifyRing } from '../src/boundtools.js';
import { makeWipeout, wipeoutRing } from '../src/wipeout.js';
import {
  distanceInfo, pathLength, polygonInfo, bulgePolyInfo, ellipseArcLength, radiusInfo, arcAngle, angleAtVertex, angleBetweenLines,
  lineSegmentAt, entityAreaInfo, toSquareMeters, AreaTotal,
} from '../src/measuregeom.js';
import { matchProps, defaultMatchSettings, MATCH_PROPS, settingsSummary } from '../src/matchprop.js';

const near = (a, b, t = 1e-9) => Math.abs(a - b) <= t;
const rect = (x0, y0, x1, y1, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], ...extra });
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const circle = (x, y, r) => ({ type: 'CIRCLE', layer: '0', center: { x, y }, radius: r });

// ---------------- BOUNDARY ----------------
function room() {
  const doc = new CadDocument();
  // 100×60 oda, sağda r=10 kolon (daire), solda 20×10 dikdörtgen kolon, duvardan sarkan bir çizgi
  doc.addEntities('x', [rect(0, 0, 100, 60), circle(70, 30, 10), rect(10, 10, 30, 20), line(0, 40, 20, 40)]);
  return doc;
}
const REGION = [-10, -10, 110, 70];

test('BOUNDARY: dış sınır + adalar; ada algılama kapalıyken yalnız dış sınır', () => {
  const doc = room();
  const r = regionAt(doc, 50, 30, REGION, { islands: true });
  assert.equal(r.outer.length / 2, 4);                 // sarkan çizgi budanır: dikdörtgen 4 köşe
  assert.ok(near(ringArea(r.outer), 6000, 1e-6));      // 100 × 60
  assert.equal(r.islands.length, 2);
  const pl = regionPolylines(r);
  const circ = pl.islands.find((v) => v.length === 2); // daire → 2 yarım yay (bulge = tan(π/4) = 1)
  assert.ok(circ && circ.every((v) => near(Math.abs(v.bulge), 1, 1e-9)));
  assert.ok(pl.islands.some((v) => v.length === 4 && v.every((q) => q.bulge === 0)));
  assert.ok(near(pl.area, 6000 - Math.PI * 100 - 200, 1e-6), String(pl.area)); // tam alan: 6000 − π·10² − 20·10
  const r2 = regionAt(doc, 50, 30, REGION, { islands: false });
  assert.equal(r2.islands.length, 0);
  assert.ok(near(r2.area, 6000, 1e-6));
});

test('BOUNDARY: ışın önce adaya çarpsa da dış sınır bulunur; ada içinden tıklama adayı verir', () => {
  const doc = room();
  const r = regionAt(doc, 40, 30, REGION);               // sağında daire kolon var
  assert.ok(near(ringArea(r.outer), 6000, 1e-6));
  const c = regionAt(doc, 70, 30, REGION);               // dairenin içi
  const v = regionPolylines(c).outer;
  assert.equal(v.length, 2);
  assert.ok(near(bulgePolyInfo(v, true).area, Math.PI * 100, 1e-9));
  assert.equal(regionAt(doc, 200, 200, [150, 150, 250, 250]), null); // boş bölge
});

test('BOUNDARY: üst üste binen eş doğrultulu duvar çizgileri birleştirilir', () => {
  const doc = new CadDocument();
  // alt duvar iki parça ve 40–60 arası üst üste biniyor
  doc.addEntities('x', [line(0, 0, 60, 0), line(40, 0, 100, 0), line(100, 0, 100, 50), line(100, 50, 0, 50), line(0, 50, 0, 0)]);
  const r = regionAt(doc, 50, 25, REGION);
  assert.ok(r);
  assert.ok(near(r.area, 5000, 1e-6));
  assert.equal(simplifyRing(r.outer).length / 2, 4);
});

test('BOUNDARY: yay geri kazanımı — doğruyla kesilen daire, altıgen yay olmaz', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [circle(0, 0, 50), line(-60, 20, 60, 20)]);
  const r = regionAt(doc, 0, 0, [-70, -70, 70, 70]);
  const v = ringToVertices(r.outer);
  assert.ok(v.length <= 6, JSON.stringify(v));
  assert.ok(v.some((q) => Math.abs(q.bulge) > 0.5));
  const th = 2 * Math.acos(20 / 50);
  const exact = Math.PI * 2500 - 0.5 * 2500 * (th - Math.sin(th)); // daire − kesme alanı ½r²(θ − sinθ)
  assert.ok(Math.abs(bulgePolyInfo(v, true).area - exact) / exact < 1e-4);
  // düzgün altıgen: köşe dönüşü 60° > 4,5° → düz kalır
  const hex = []; for (let k = 0; k < 6; k++) hex.push(10 * Math.cos((k * Math.PI) / 3), 10 * Math.sin((k * Math.PI) / 3));
  assert.ok(ringToVertices(hex).every((q) => q.bulge === 0));
  assert.equal(ringToVertices(hex).length, 6);
});

test('BOUNDARY: saf parça girişi (regionFromSegments)', () => {
  const segs = [[0, 0, 10, 0], [10, 0, 10, 10], [10, 10, 0, 10], [0, 10, 0, 0], [3, 3, 7, 3], [7, 3, 7, 7], [7, 7, 3, 7], [3, 7, 3, 3]];
  const r = regionFromSegments(segs, 1, 1);
  assert.equal(r.islands.length, 1);
  assert.ok(near(r.area, 100 - 16));
  const inner = regionFromSegments(segs, 5, 5);
  assert.ok(near(inner.area, 16));
  assert.equal(inner.islands.length, 0);
});

// ---------------- WIPEOUT ----------------
test('WIPEOUT: noktalardan maske; piksel sınırı normalleştirilir ve geri dönüşüm aynı noktaları verir', () => {
  const pts = [[0, 0], [40, 0], [40, 20], [10, 30]];
  const w = makeWipeout(pts, { layer: 'M' });
  assert.equal(w.type, 'WIPEOUT');
  assert.deepEqual(w.position, { x: 0, y: 0, z: 0 });
  assert.deepEqual(w.uPixel, { x: 40, y: 0, z: 0 });
  assert.deepEqual(w.vPixel, { x: 0, y: 30, z: 0 });
  assert.deepEqual(w.clippingBoundaryPath[0], { x: -0.5, y: 0.5 });       // sol alt → (−0,5; +0,5) (y aşağı)
  assert.ok(near(w.clippingBoundaryPath[2].y, 0.5 - 20 / 30));
  assert.deepEqual(w.clippingBoundaryPath.at(-1), w.clippingBoundaryPath[0]); // çokgen kapatılır
  const r = wipeoutRing(w);
  assert.equal(r.length, 8);
  pts.flat().forEach((v, i) => assert.ok(near(r[i], v, 1e-9)));
  assert.equal(makeWipeout([[0, 0], [10, 0], [20, 0]]), null); // doğrusal
  assert.equal(makeWipeout([[0, 0], [10, 0]]), null);
});

test('WIPEOUT: DWG biçimi dikdörtgen kırpma (tip 1) ve kırpma kapalı', () => {
  const e = { type: 'WIPEOUT', position: { x: 5, y: 5 }, uPixel: { x: 0.1, y: 0 }, vPixel: { x: 0, y: 0.1 }, imageSize: { x: 100, y: 50 }, clipping: 1, clippingBoundaryType: 1, clippingBoundaryPath: [{ x: -0.5, y: -0.5 }, { x: 99.5, y: 49.5 }] };
  assert.deepEqual(wipeoutRing(e).map((v) => +v.toFixed(9)), [5, 10, 15, 10, 15, 5, 5, 5]);
  assert.deepEqual(wipeoutRing({ ...e, clipping: 0 }).map((v) => +v.toFixed(9)), [5, 10, 15, 10, 15, 5, 5, 5]);
});

test('WIPEOUT: çizim ilkelleri — maske (wipe) + çerçeve; çerçeve kapalıyken yalnız maske, sınır kutusu korunur', () => {
  const w = makeWipeout([[0, 0], [10, 0], [10, 5]]);
  const out = []; tess(w, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, out);
  assert.deepEqual(out.map((p) => p.t), ['wipe', 'pl']);
  const out2 = []; tess({ ...w, _frame: false }, { m: I, layer: null, color: null, blocks: new Map(), depth: 0 }, out2);
  assert.deepEqual(out2.map((p) => p.t), ['wipe']);
  assert.deepEqual(primsBBox(out2), [0, 0, 10, 5]);
});

// ---------------- MEASUREGEOM ----------------
test('MEA mesafe: 3-4-5 üçgeni ve çoklu nokta', () => {
  const d = distanceInfo([0, 0], [3, 4]);
  assert.equal(d.d, 5);
  assert.ok(near(d.angle, (Math.atan2(4, 3) * 180) / Math.PI));     // 53,130102°
  assert.ok(near(distanceInfo([0, 0], [0, -1]).angle, 270));
  assert.equal(pathLength([[0, 0], [3, 4], [3, 10]]), 11);
  assert.equal(pathLength([[0, 0], [10, 0], [10, 10]], true), 10 + 10 + Math.hypot(10, 10));
});

test('MEA alan: bulgeli polyline (stadyum), açık polyline kirişle kapanır, daire/yay/elips', () => {
  // 10×4 dikdörtgen + iki yarım daire (r = 2): A = 40 + 4π, çevre = 20 + 4π
  const st = bulgePolyInfo([{ x: 0, y: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 4 }, { x: 0, y: 4, bulge: 1 }], true);
  assert.ok(near(st.area, 40 + 4 * Math.PI)); assert.ok(near(st.perimeter, 20 + 4 * Math.PI));
  // açık yarım daire: alan π·5²/2, uzunluk 5π (kapatan kiriş uzunluğa katılmaz)
  const half = bulgePolyInfo([{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0 }], false);
  assert.ok(near(half.area, (Math.PI * 25) / 2)); assert.ok(near(half.perimeter, 5 * Math.PI));
  assert.ok(near(entityAreaInfo(circle(0, 0, 10)).area, 100 * Math.PI));
  // çeyrek yay r = 10: kesme alanı ½r²(θ − sinθ) = 50(π/2 − 1), uzunluk 5π
  const q = entityAreaInfo({ type: 'ARC', center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 });
  assert.ok(near(q.area, 50 * (Math.PI / 2 - 1))); assert.ok(near(q.perimeter, 5 * Math.PI));
  const el = entityAreaInfo({ type: 'ELLIPSE', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 10, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: 2 * Math.PI });
  assert.ok(near(el.area, 50 * Math.PI));
  assert.ok(near(el.perimeter, 48.44224110, 1e-6)); // a = 10, b = 5 elips çevresi (eliptik integral)
  const he = entityAreaInfo({ type: 'ELLIPSE', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 10, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI });
  assert.ok(near(he.area, 25 * Math.PI));
  assert.ok(near(ellipseArcLength(10, 10, 0, Math.PI), 10 * Math.PI, 1e-9));
  const pl = entityAreaInfo(rect(0, 0, 4, 3));
  assert.equal(pl.area, 12); assert.equal(pl.perimeter, 14);
  assert.equal(polygonInfo([[0, 0], [4, 0], [4, 3]]).area, 6);
});

test('MEA alan: adalı tarama (çift-tek), m² dönüşümü ve ekle/çıkar toplamı', () => {
  const sq = (x0, y0, s) => ({ boundaryPathTypeFlag: 3, vertices: [{ x: x0, y: y0 }, { x: x0 + s, y: y0 }, { x: x0 + s, y: y0 + s }, { x: x0, y: y0 + s }] });
  const h = entityAreaInfo({ type: 'HATCH', layer: '0', solidFill: 1, patternName: 'SOLID', boundaryPaths: [sq(0, 0, 10), sq(4, 4, 2)] });
  assert.equal(h.area, 96); assert.equal(h.perimeter, 48); assert.equal(h.exact, true);
  assert.equal(toSquareMeters(2.5e6, 4), 2.5);        // mm² → m²
  assert.ok(near(toSquareMeters(1, 2), 0.09290304));  // ft² (1 ft = 0,3048 m)
  assert.equal(toSquareMeters(1, 0), null);
  const T = new AreaTotal();
  T.add(100, 40); T.add(50, 30); T.add(30, 22, -1);
  assert.equal(T.total, 120);
  T.undo();
  assert.equal(T.total, 150);
});

test('MEA yarıçap ve açı', () => {
  assert.deepEqual(radiusInfo(circle(1, 2, 5)), { r: 5, d: 10, center: [1, 2], kind: 'CIRCLE' });
  const pl = { type: 'LWPOLYLINE', flag: 0, vertices: [{ x: 0, y: 0 }, { x: 10, y: 0, bulge: 1 }, { x: 10, y: 10 }] };
  const r = radiusInfo(pl, [15, 5]);                     // (10,0)→(10,10) saat yönü tersi yarım daire: merkez (10,5), r = 5
  assert.ok(near(r.r, 5) && near(r.center[0], 10) && near(r.center[1], 5));
  assert.equal(radiusInfo(pl, [5, 0]), null);            // düz parça
  assert.deepEqual(lineSegmentAt(pl, [5, 0.1]), [[0, 0], [10, 0]]);
  assert.equal(angleAtVertex([0, 0], [1, 0], [0, 1]), 90);
  assert.ok(near(arcAngle({ startAngle: (350 * Math.PI) / 180, endAngle: (10 * Math.PI) / 180 }), 20, 1e-9));
  const a = angleBetweenLines([[0, 0], [10, 0]], [8, 0], [[0, 0], [10, 10]], [5, 5]);
  assert.ok(near(a.angle, 45, 1e-9));
  const b = angleBetweenLines([[-10, 0], [10, 0]], [-5, 0], [[0, 0], [10, 10]], [5, 5]);
  assert.ok(near(b.angle, 135, 1e-9));                   // seçim tarafı açının tarafını belirler
  assert.equal(angleBetweenLines([[0, 0], [10, 0]], [1, 0], [[0, 5], [10, 5]], [1, 5]).parallel, true);
});

// ---------------- MATCHPROP ----------------
test('MATCHPROP: tüm ayarlar, kapalı ayar korunur, türe özgü özellikler', () => {
  const src = { type: 'LINE', layer: 'E-AYD', colorIndex: 1, lineType: 'DASHED', lineTypeScale: 2, lineweight: 50, thickness: 3, startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } };
  const dst = { type: 'CIRCLE', layer: '0', colorIndex: 256, color: 0xff8000, lineType: '', center: { x: 0, y: 0 }, radius: 1 };
  const r = matchProps(src, dst);
  assert.equal(r.e.layer, 'E-AYD'); assert.equal(r.e.colorIndex, 1); assert.equal(r.e.color, undefined);
  assert.equal(r.e.lineType, 'DASHED'); assert.equal(r.e.lineTypeScale, 2); assert.equal(r.e.lineweight, 50); assert.equal(r.e.thickness, 3);
  assert.equal(dst.layer, '0');                                         // girdi değişmez
  const s = defaultMatchSettings(); s.layer = false; s.thickness = false;
  const r2 = matchProps(src, dst, s);
  assert.equal(r2.e.layer, '0'); assert.equal(r2.e.thickness, undefined); assert.equal(r2.e.colorIndex, 1);
  assert.ok(!r2.changed.includes('layer'));
  // yazı: yükseklik + stil; LINE → MTEXT: kalınlık (thickness) MTEXT'e uygulanmaz
  const t = matchProps({ type: 'TEXT', layer: '0', textHeight: 250, styleName: 'ROMANS' }, { type: 'MTEXT', layer: '0', textHeight: 100, text: 'x' });
  assert.equal(t.e.textHeight, 250); assert.equal(t.e.styleName, 'ROMANS'); assert.ok(t.changed.includes('text'));
  assert.ok(!matchProps(src, { type: 'MTEXT', layer: '0', textHeight: 1 }).changed.includes('thickness'));
  // ATTRIB iç içe yazı nesnesi
  const at = matchProps({ type: 'TEXT', textHeight: 7 }, { type: 'ATTRIB', text: { text: 'A', textHeight: 2 } });
  assert.equal(at.e.text.textHeight, 7);
});

test('MATCHPROP: tarama deseni/ölçek/açı ve ölçü özellikleri derin kopyalanır', () => {
  const hs = { type: 'HATCH', layer: '0', patternName: 'ANSI37', solidFill: 0, patternAngle: 0.5, patternScale: 4, definitionLines: [{ angle: 0.5, base: { x: 0, y: 0 }, offset: { x: 1, y: 2 } }] };
  const hd = { type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, boundaryPaths: [] };
  const r = matchProps(hs, hd);
  assert.equal(r.e.patternName, 'ANSI37'); assert.equal(r.e.solidFill, 0); assert.equal(r.e.patternScale, 4); assert.equal(r.e.patternAngle, 0.5);
  r.e.definitionLines[0].offset.x = 99;
  assert.equal(hs.definitionLines[0].offset.x, 1);
  const ds = { type: 'DIMENSION', _native: true, _dimTxt: 50, _dimAsz: 40, _prec: 0, _suffix: ' mm', styleName: 'VOLTCAD' };
  const dd = { type: 'DIMENSION', _native: true, _dimTxt: 2.5, _prec: 2, _tick: true };
  const d = matchProps(ds, dd);
  assert.equal(d.e._dimTxt, 50); assert.equal(d.e._dimAsz, 40); assert.equal(d.e._prec, 0); assert.equal(d.e._suffix, ' mm'); assert.equal(d.e._tick, undefined);
  const off = defaultMatchSettings(); off.dim = false; off.hatch = false;
  assert.equal(matchProps(ds, dd, off).e._dimTxt, 2.5);
  assert.equal(matchProps(hs, hd, off).e.patternName, 'SOLID');
  assert.equal(MATCH_PROPS.length, 16); // Ü3.6: AutoCAD'in temel + özel grupları
  assert.equal(settingsSummary(Object.fromEntries(MATCH_PROPS.map((p) => [p.key, false]))), 'hiçbiri');
});

// ---------------- gözden geçirme (v2): büyük koordinat hassasiyeti, alan taşımayan nesneler, UCS, boş değişiklik ----------------
test('BOUNDARY/MEA: UTM koordinatında (x ≈ 4,5·10⁵, y ≈ 4,5·10⁶ m) alan ve yay geri kazanımı hassas', () => {
  const OX = 452123.457, OY = 4512345.678;
  // ayakkabı bağı ilk köşeye göre: 3 × 4 m oda tam 12 m² (mutlak koordinat çarpımlarında ≈ 2,4·10⁻⁴ m² hata olurdu)
  const sq = [[OX, OY], [OX + 3, OY], [OX + 3, OY + 4], [OX, OY + 4]];
  assert.equal(polygonInfo(sq).area, 12);
  assert.equal(bulgePolyInfo(sq.map(([x, y]) => ({ x, y })), true).area, 12);
  assert.equal(ringArea(sq.flat()), 12);
  for (const k of [1, 0.01]) { // 3 × 4 m ve 3 × 4 cm (ekran bölgesi küçük, koordinat büyük: birleştirme toleransı ulp'tan küçük olmamalı)
    const doc = new CadDocument();
    doc.addEntities('x', [rect(OX, OY, OX + 3 * k, OY + 4 * k), circle(OX + 1.5 * k, OY + 2 * k, 0.3 * k)]);
    const r = regionAt(doc, OX + 0.5 * k, OY + 0.5 * k, [OX - k, OY - k, OX + 4 * k, OY + 5 * k], { islands: true });
    assert.equal(r.islands.length, 1, `k=${k}: ada`);
    const pl = regionPolylines(r);
    assert.equal(pl.islands[0].length, 2, `k=${k}: daire adası 2 yarım yay`);
    assert.ok(pl.islands[0].every((v) => near(Math.abs(v.bulge), 1, 1e-6)));
    assert.ok(near(pl.area / (k * k), 12 - Math.PI * 0.09, 1e-6), `k=${k}: net alan ${pl.area / k / k}`);
  }
});

test('MEA alan: blok, yazı ve ölçü alan taşımaz; açık nesne işaretli; spline yaklaşık', () => {
  const blocks = new Map([['LAMBA', { name: 'LAMBA', basePoint: { x: 0, y: 0, z: 0 }, entities: [rect(-3, -3, 3, 3)] }]]);
  assert.equal(entityAreaInfo({ type: 'INSERT', layer: '0', name: 'LAMBA', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 }, blocks), null);
  assert.equal(entityAreaInfo({ type: 'DIMENSION', layer: '0', subDefinitionPoint1: { x: 0, y: 0 }, subDefinitionPoint2: { x: 100, y: 0 }, definitionPoint: { x: 0, y: 10 }, textPoint: { x: 50, y: 10 } }, blocks), null);
  assert.equal(entityAreaInfo({ type: 'TEXT', layer: '0', startPoint: { x: 0, y: 0 }, textHeight: 2.5, text: 'A' }, blocks), null);
  assert.equal(entityAreaInfo(circle(0, 0, 1)).closed, true);
  assert.equal(entityAreaInfo({ type: 'ARC', center: { x: 0, y: 0 }, radius: 1, startAngle: 0, endAngle: 1 }).closed, false);
  assert.equal(entityAreaInfo({ ...rect(0, 0, 1, 1), flag: 0 }).closed, false);
  const sp = entityAreaInfo({ type: 'SPLINE', layer: '0', degree: 1, flag: 0, controlPoints: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], knots: [0, 0, 0.5, 1, 1] });
  assert.equal(sp.exact, false); assert.equal(sp.closed, false);
  assert.ok(near(sp.area, 50, 1e-6), `spline alanı ${sp.area}`);       // kirişle kapalı üçgen
  assert.ok(near(sp.perimeter, 20, 1e-6), `spline boyu ${sp.perimeter}`); // boy kiriş hariç
});

test('MEA mesafe: UCS eksenlerinde ΔX, ΔY ve XY açısı', () => {
  const a30 = Math.PI / 6;
  const d = distanceInfo([0, 0], [Math.cos(a30) * 10, Math.sin(a30) * 10], a30);
  assert.ok(near(d.d, 10) && near(d.dx, 10) && near(d.dy, 0, 1e-12));
  assert.ok(near(d.angle, 0, 1e-9) || near(d.angle, 360, 1e-9));
  const w = distanceInfo([0, 0], [0, 10], a30);                   // dünya +Y = UCS'de 60°
  assert.ok(near(w.angle, 60, 1e-9) && near(w.dx, 5) && near(w.dy, Math.sqrt(75)));
});

test('MATCHPROP: aynı özellikler (varsayılan değer yazılmamış olsa da) değişiklik üretmez', () => {
  const src = { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 0 } };   // colorIndex/lineType/ltscale/thickness yok
  const dst = { type: 'CIRCLE', layer: '0', colorIndex: 256, lineType: 'BYLAYER', center: { x: 0, y: 0 }, radius: 1 };
  assert.equal(JSON.stringify(matchProps(src, dst).e), JSON.stringify(dst));
  const r2 = matchProps({ ...src, thickness: 5, lineTypeScale: 2 }, dst);
  assert.equal(r2.e.thickness, 5); assert.equal(r2.e.lineTypeScale, 2);
  assert.equal(matchProps(src, r2.e).e.thickness, 0);                  // kaynakta kalınlık yok → 0
  assert.equal(matchProps(src, r2.e).e.lineTypeScale, 1);
});
