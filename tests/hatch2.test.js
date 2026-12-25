// Tarama 2: .PAT ayrıştırma, desen çizgisi üretimi (ada/kesik), gradyan (ekran/PDF/DXF 450–470), ilişkili tarama,
// HATCHEDIT yardımcıları, yol boyunca tarama — src/hatchpat.js, src/hatchassoc.js, src/ext/hatch2.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { plotPdf, hatchSegments } from '../src/pdf.js';
import { tess, I, translate } from '../src/geometry.js';
import { registry, getSysvar, setSysvar } from '../src/ext-api.js';
import {
  parsePat, formatPat, BUILTIN_PATTERNS, VOLTCAD_PAT, findPattern, patternToDefLines, patternFromDefLines, userDefLines, defLinesOf,
  familySegments, patternSegments, selectRingsByStyle, separateRingGroups, ringDepths, interiorPoint, ringArea, pointInRing,
  gradientSpec, gradientPaint, gradientColorAt, gradientDxfPairs, pdfShading, tintColor, hatchFields, hatchSettingsOf, GRADIENT_NAMES,
} from '../src/hatchpat.js';
import { stripPaths, pathRings, boundaryPathOf, isClosedBoundary, findRegionAt, assocXdataPart, assocXdataSet, ASSOC_XKEYS, regenHatch } from '../src/hatchassoc.js';
import { buildHatches, editedHatch, separateHatch, reassociate, originFor, parseRgbText, rgbText, addPatText, userPatterns } from '../src/ext/hatch2.js';

const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
const D2R = Math.PI / 180;
const line = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: x1, y: y1 }, endPoint: { x: x2, y: y2 } });
const rect = (x0, y0, x1, y1) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] });
const circle = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const sqRing = (x, y, s) => [x, y, x + s, y, x + s, y + s, x, y + s];
const sqPath = (x, y, s) => ({ boundaryPathTypeFlag: 3, hasBulge: false, isClosed: true, numberOfVertices: 4, vertices: [{ x, y, bulge: 0 }, { x: x + s, y, bulge: 0 }, { x: x + s, y: y + s, bulge: 0 }, { x, y: y + s, bulge: 0 }] });
const segLen = (s) => Math.hypot(s[2] - s[0], s[3] - s[1]);
const VIEW = [-100, -100, 600, 400];
const fakeEd = (doc) => ({ doc, newEntityProps: () => ({ layer: '0', colorIndex: 256 }), r: { viewRect: () => VIEW } });
const hatches = (doc) => [...doc.items.values()].filter((it) => it.e.type === 'HATCH');

// ---------------------------------------------------------------- .PAT
test('.PAT ayrıştırma: başlık, açıklama, yorum, kesikler, birim çarpanı, hatalar', () => {
  const txt = `; deneme
;%TYPE=MODEL
*DENEME1, İlk desen ; satır sonu yorumu
45, 0,0, 0,3.175
*deneme2,Kesikli
0, 1,2, 3,4, 5,-2,0,-2
90 0 0 0 1
*BOS
*HATALI
abc, 1, 2
0, 0,0, 1,0
`;
  const r = parsePat(txt);
  assert.deepEqual(r.patterns.map((p) => p.name), ['DENEME1', 'DENEME2']);
  assert.equal(r.patterns[0].desc, 'İlk desen');
  assert.equal(r.patterns[0].type, 'MODEL');
  assert.deepEqual(r.patterns[1].lines[0], { angle: 0, x: 1, y: 2, dx: 3, dy: 4, dashes: [5, -2, 0, -2] });
  assert.equal(r.patterns[1].lines[1].angle, 90);                         // boşlukla ayrılmış satır da okunur
  assert.ok(r.errors.some((e) => /Desen çizgisi yok: BOS/.test(e.msg)));
  assert.ok(r.errors.some((e) => /Geçersiz desen satırı \(HATALI\)/.test(e.msg)));
  assert.ok(r.errors.some((e) => /dy\) 0: HATALI/.test(e.msg)));
  // inç → mm
  const mm = parsePat('*A\n45, 0,0, 0,0.125, 0.25,-0.125\n', { unitFactor: 25.4 }).patterns[0].lines[0];
  assert.ok(near(mm.dy, 3.175) && near(mm.dashes[0], 6.35) && near(mm.dashes[1], -3.175));
  assert.equal(mm.angle, 45);                                             // açı çarpılmaz
  // biçimle → geri oku
  const back = parsePat(formatPat(r.patterns)).patterns;
  assert.deepEqual(back.map((p) => p.lines), r.patterns.map((p) => p.lines));
  assert.equal(parsePat('45,0,0,0,1').errors[0].msg, 'Desen başlığından (*AD) önce satır');
});

test('yerleşik desenler: hepsi hatasız ayrışır, SOLID ve temel adlar var', () => {
  const r = parsePat(VOLTCAD_PAT);
  assert.deepEqual(r.errors, []);
  for (const n of ['SOLID', 'ANSI31', 'ANSI32', 'ANSI37', 'NET', 'LINE', 'VC_ISO_45', 'VC_ISO_KESIK', 'VC_TUGLA', 'VC_KABLO', 'VC_TOPRAKLAMA']) assert.ok(BUILTIN_PATTERNS.has(n), n);
  assert.ok(BUILTIN_PATTERNS.size >= 20);
  assert.equal(findPattern('ansi31').name, 'ANSI31');
  const lib = new Map([['ANSI31', { name: 'ANSI31', lines: [{ angle: 0, x: 0, y: 0, dx: 0, dy: 9, dashes: [] }] }]]);
  assert.equal(findPattern('ANSI31', lib).lines[0].dy, 9);                // kullanıcı kütüphanesi önce
  assert.equal(findPattern('YOK_BOYLE'), null);
});

test('desen → tanım çizgileri: ölçek, açı, orijin ve ters dönüşüm', () => {
  const pat = { name: 'T', lines: [{ angle: 30, x: 1, y: 2, dx: 3, dy: 4, dashes: [5, -1] }] };
  const [L] = patternToDefLines(pat, { scale: 2, angle: 90 * D2R, origin: { x: 10, y: 20 } });
  assert.ok(near(L.angle, 120 * D2R));
  assert.ok(near(L.base.x, 10 - 4) && near(L.base.y, 20 + 2));          // R(90°)·2·(1,2) = (−4, 2)
  const a = 120 * D2R, d = [Math.cos(a), Math.sin(a)], n = [-d[1], d[0]];
  assert.ok(near(L.offset.x, 2 * (3 * d[0] + 4 * n[0])) && near(L.offset.y, 2 * (3 * d[1] + 4 * n[1])));
  assert.deepEqual(L.dashLengths, [10, -2]);
  const back = patternFromDefLines([L], { name: 'T', scale: 2, angle: 90 * D2R, origin: { x: 10, y: 20 } }).lines[0];
  for (const k of ['angle', 'x', 'y', 'dx', 'dy']) assert.ok(near(back[k], pat.lines[0][k]), k);
  assert.deepEqual(back.dashes.map((v) => +v.toFixed(9)), [5, -1]);
  // kullanıcı tanımlı çift: iki dik aile, aralık = spacing
  const u = userDefLines({ spacing: 5, angle: 10 * D2R, double: true });
  assert.equal(u.length, 2);
  assert.ok(near(u[1].angle - u[0].angle, Math.PI / 2));
  for (const x of u) assert.ok(near(Math.hypot(x.offset.x, x.offset.y), 5));
  // tanım çizgisi olmayan desenli varlık: yerleşik desenden
  const dl = defLinesOf({ patternName: 'NET', patternScale: 2, patternAngle: 0 });
  assert.equal(dl.length, 2);
  assert.ok(near(Math.hypot(dl[0].offset.x, dl[0].offset.y), 6.35));
});

// ---------------------------------------------------------------- çizgi üretimi
test('çizgi üretimi: 100×100 kare, 10 aralıklı yatay aile → 9 iç çizgi (kenardan geçen sayılmaz), toplam uzunluk', () => {
  const L = { angle: 0, base: { x: 0, y: 0 }, offset: { x: 0, y: 10 } };
  const r = familySegments([sqRing(0, 0, 100)], L);
  // y = 0 ve y = 100 kenar çizgileri: yarı açık kural → alt kenar sayılır (0 uzunluk değil 100) — sınırla çakışan çizgi tek
  const ys = [...new Set(r.segs.map((s) => +s[1].toFixed(9)))].sort((a, b) => a - b);
  assert.deepEqual(ys, [0, 10, 20, 30, 40, 50, 60, 70, 80, 90]);
  assert.ok(r.segs.every((s) => near(segLen(s), 100)));
  // kaydırılmış taban: kenardan geçmeyen 10 çizgi
  const r2 = familySegments([sqRing(0, 0, 100)], { ...L, base: { x: 0, y: 5 } });
  assert.equal(r2.segs.length, 10);
  // 45° aile: toplam uzunluk ≈ alan / aralık
  const a = 45 * D2R, sp = 2;
  const r3 = familySegments([sqRing(0, 0, 100)], { angle: a, base: { x: 0, y: 0 }, offset: { x: -Math.sin(a) * sp, y: Math.cos(a) * sp } });
  const tot = r3.segs.reduce((s, g) => s + segLen(g), 0);
  assert.ok(Math.abs(tot - 10000 / sp) / (10000 / sp) < 0.02, String(tot));
});

test('çizgi üretimi: ada (çift-tek) ve tepe noktasından geçen çizgi (eşkenar dörtgen)', () => {
  const outer = sqRing(0, 0, 100), hole = sqRing(30, 30, 40);
  const L = { angle: 0, base: { x: 0, y: 5 }, offset: { x: 0, y: 10 } };
  const r = familySegments([outer, hole], L);
  // y = 35, 45, 55, 65 ada içinden: her biri iki parça (0–30, 70–100)
  const at = (y) => r.segs.filter((s) => near(s[1], y));
  assert.equal(at(45).length, 2);
  assert.ok(near(at(45).reduce((s, g) => s + segLen(g), 0), 60));
  assert.equal(at(15).length, 1);
  assert.equal(r.segs.length, 10 + 4);
  // eşkenar dörtgen: y = 0 çizgisi sol/sağ köşelerden geçer — tek parça (−50…50) olmalı, taşma olmamalı
  const dia = [0, -50, 50, 0, 0, 50, -50, 0];
  const r2 = familySegments([dia], { angle: 0, base: { x: 0, y: 0 }, offset: { x: 0, y: 10 } });
  const mid = r2.segs.filter((s) => near(s[1], 0));
  assert.equal(mid.length, 1);
  assert.ok(near(segLen(mid[0]), 100));
  assert.equal(r2.segs.length, 9);                                        // y = −40 … 40 (alt/üst tepe: 0 uzunluk / yarı açık kural)
});

test('kesikli desen: evre çizgi orijininden, parça sayısı ve kapsama oranı; nokta (0) öğesi', () => {
  // 5 çizgi, −5 boşluk, periyot 10; tek yatay çizgi 0…100 → 10 parça, toplam 50
  const L = { angle: 0, base: { x: 0, y: 50 }, offset: { x: 0, y: 1000 }, dashes: [5, -5] };
  const r = familySegments([sqRing(0, 0, 100)], L);
  assert.equal(r.segs.length, 10);
  assert.ok(near(r.segs.reduce((s, g) => s + segLen(g), 0), 50));
  assert.ok(near(r.segs[0][0], 0) && near(r.segs[0][2], 5));
  // dashed: false → sürekli
  assert.equal(familySegments([sqRing(0, 0, 100)], L, { dashed: false }).segs.length, 1);
  // nokta deseni: 0, −10 → 0,10,…,90 (10 nokta; t = 100 sınırın kendisi: yarı açık aralık)
  const p = familySegments([sqRing(0, 0, 100)], { ...L, dashes: [0, -10] });
  assert.equal(p.segs.length, 10);
  assert.ok(p.segs.every((s) => s[0] === s[2] && s[1] === s[3]));
  // komşu çizginin evre kayması (dx): ikinci çizgi 2,5 kaymalı başlar
  const q = familySegments([sqRing(0, 0, 100)], { angle: 0, base: { x: 0, y: 25 }, offset: { x: 2.5, y: 50 }, dashes: [5, -5] });
  const row2 = q.segs.filter((s) => near(s[1], 75)).sort((a, b) => a[0] - b[0]);
  // ikinci çizginin orijini base + offset = (2,5; 75): kesik 2,5…7,5, boşluk −2,5…2,5 → ilk parça 2,5…7,5
  assert.ok(near(row2[0][0], 2.5) && near(row2[0][2], 7.5), JSON.stringify(row2[0]));
  const row1 = q.segs.filter((s) => near(s[1], 25)).sort((a, b) => a[0] - b[0]);
  assert.ok(near(row1[0][0], 0) && near(row1[0][2], 5));
});

test('negatif adım (dy < 0, ayna dönüşümü): çizgiler sınırın içinde kalır, kesik evresi doğru çizgi orijininden', () => {
  // '*B / 0, 0,0, 0,-3' → y = 0…10 halkasında y = 0 (alt kenar, yarı açık), 3, 6, 9 — eskiden −9, −6, −3 çıkıyordu
  const B = parsePat('*B\n0, 0,0, 0,-3\n').patterns[0];
  const rb = familySegments([[0, 0, 10, 0, 10, 10, 0, 10]], patternToDefLines(B, {})[0]);
  const ys = [...new Set(rb.segs.map((s) => +s[1].toFixed(9)))].sort((a, b) => a - b);
  assert.ok(ys.length >= 3 && ys.every((y) => y >= 0 && y <= 10), JSON.stringify(ys));
  assert.ok([3, 6, 9].every((y) => ys.includes(y)));
  // evre: k = −1 çizgisi (y = 75) orijini base − offset = (−2,5; 75) → ilk kesik 0…2,5, sonra 7,5…12,5
  const q = familySegments([sqRing(0, 0, 100)], { angle: 0, base: { x: 0, y: 25 }, offset: { x: 2.5, y: -50 }, dashes: [5, -5] });
  const row = q.segs.filter((s) => near(s[1], 75)).sort((a, b) => a[0] - b[0]);
  assert.ok(near(row[0][0], 0) && near(row[0][2], 2.5) && near(row[1][0], 7.5) && near(row[1][2], 12.5), JSON.stringify(row.slice(0, 2)));
  assert.ok(q.segs.every((s) => s[1] >= 0 && s[1] <= 100 && s[0] >= 0 && s[2] <= 100));
  // yerleşik VC_TUGLA (dy < 0 aile): tüm parçalar karenin içinde
  const tug = patternToDefLines(BUILTIN_PATTERNS.get('VC_TUGLA'), {}).map((x) => ({ ...x, dashes: x.dashLengths }));
  const ts = patternSegments([sqRing(0, 0, 100)], tug);
  assert.ok(ts.length > 0);
  assert.ok(ts.every((s) => [s[0], s[1], s[2], s[3]].every((v) => v >= -1e-6 && v <= 100 + 1e-6)), 'VC_TUGLA kare dışına taşıyor');
  // ayna (negatif X ölçekli blok / OCS z = −1): tess(m = [−1,0,0,1,0,0]) → çizgiler aynalanmış halkanın içinde
  const H = { type: 'HATCH', layer: '0', colorIndex: 256, ...hatchFields({ paths: [sqPath(10, 10, 20)], kind: 'pattern', pattern: BUILTIN_PATTERNS.get('LINE') }) };
  for (const m of [I, [-1, 0, 0, 1, 0, 0], [1, 0, 0, -1, 0, 0]]) {
    const prims = [];
    tess(H, { m, layer: null, color: null, depth: 0 }, prims);
    const fp = prims.find((p) => p.t === 'fill' && p.lines?.length);
    assert.ok(fp, 'desen dolgusu yok');
    const xs = fp.rings[0].filter((_, i) => i % 2 === 0), yr = fp.rings[0].filter((_, i) => i % 2 === 1);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...yr), Math.max(...yr)];
    const segs = hatchSegments(fp, 1);
    assert.ok(segs.length > 0);
    assert.ok(segs.every((s) => s[1] >= y0 - 1e-6 && s[1] <= y1 + 1e-6 && Math.min(s[0], s[2]) >= x0 - 1e-6 && Math.max(s[0], s[2]) <= x1 + 1e-6), `m=${m}: ${JSON.stringify(segs[0])}`);
  }
});

test('yoğunluk koruması ve PDF ortak kırpıcısı', () => {
  const r = familySegments([sqRing(0, 0, 1e6)], { angle: 0, base: { x: 0, y: 0 }, offset: { x: 0, y: 1 } }, { maxLines: 1000 });
  assert.equal(r.skipped, 'dense');
  assert.equal(r.segs.length, 0);
  const segs = hatchSegments({ rings: [sqRing(0, 0, 100)], lines: [{ angle: 0, base: { x: 0, y: 5 }, offset: { x: 0, y: 10 } }] }, 1);
  assert.equal(segs.length, 10);
  // k·adım < 0,05 mm → atlanır
  assert.equal(hatchSegments({ rings: [sqRing(0, 0, 100)], lines: [{ angle: 0, base: { x: 0, y: 5 }, offset: { x: 0, y: 10 } }] }, 0.001).length, 1); // sık desen kaybolmaz, seyreltilir (r6)
  // çok aileli desen (NET): iki aile
  const net = patternToDefLines(BUILTIN_PATTERNS.get('VC_KARE10'), {}).map((x) => ({ ...x, dashes: x.dashLengths }));
  const n = patternSegments([sqRing(1, 1, 100)], net);
  assert.equal(n.length, 20);
});

test('ada algılama biçimleri (DXF 75) ve ayrı tarama grupları', () => {
  const rings = [sqRing(0, 0, 100), sqRing(10, 10, 80), sqRing(30, 30, 40), sqRing(200, 0, 50)];
  assert.deepEqual(ringDepths(rings), [0, 1, 2, 0]);
  assert.equal(selectRingsByStyle(rings, 0).length, 4);                   // Normal
  assert.equal(selectRingsByStyle(rings, 1).length, 3);                   // Dış: derinlik ≤ 1
  assert.deepEqual(selectRingsByStyle(rings, 2), [rings[0], rings[3]]);   // Yok say
  assert.deepEqual(separateRingGroups(rings).map((g) => g.sort()), [[0, 1], [2], [3]]);
  const ip = interiorPoint([sqRing(0, 0, 100), sqRing(10, 10, 80)]);
  assert.ok(pointInRing(ip[0], ip[1], sqRing(0, 0, 100)) && !pointInRing(ip[0], ip[1], sqRing(10, 10, 80)));
  // geometry.js tess: Dış biçimde en içteki halka çizilmez
  const prims = [];
  tess({ type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, hatchStyle: 1, boundaryPaths: [sqPath(0, 0, 100), sqPath(10, 10, 80), sqPath(30, 30, 40)] }, { m: I, layer: null, color: null, depth: 0 }, prims);
  assert.equal(prims.find((p) => p.t === 'fill').rings.length, 2);
});

// ---------------------------------------------------------------- gradyan
test('gradyan: alanlar, tek renk tonu, boya (doğrusal/silindir/küresel/eğri), PDF gölgeleme', () => {
  const e = hatchFields({ paths: [sqPath(0, 0, 100)], kind: 'gradient', gradient: { name: 'linear', angle: 0, centered: true, one: false, color1: '#ff0000', color2: '#0000ff' } });
  assert.equal(e.patternName, 'SOLID');
  assert.equal(e.gradientFlag, 1);
  assert.equal(e.gradientName, 'LINEAR');
  const g = gradientSpec(e);
  assert.deepEqual(g.c1, [255, 0, 0]);
  assert.deepEqual(g.c2, [0, 0, 255]);
  const gp = gradientPaint([sqRing(0, 0, 100)], g);
  assert.equal(gp.type, 'linear');
  assert.ok(near(gp.x0, 0) && near(gp.x1, 100) && near(gp.y0, 50));
  assert.deepEqual(gradientColorAt(gp.stops, 0), [255, 0, 0]);
  assert.deepEqual(gradientColorAt(gp.stops, 1), [0, 0, 255]);
  // ton: 0 siyah, 0,5 kendisi, 1 beyaz
  assert.deepEqual(tintColor([100, 50, 200], 0), [0, 0, 0]);
  assert.deepEqual(tintColor([100, 50, 200], 0.5), [100, 50, 200]);
  assert.deepEqual(tintColor([100, 50, 200], 1), [255, 255, 255]);
  const one = gradientSpec(hatchFields({ paths: [], kind: 'gradient', gradient: { name: 'CYLINDER', one: true, tint: 0.5, color1: '#336699' } }));
  assert.equal(one.one, true);
  assert.deepEqual(one.c2, [0x33, 0x66, 0x99]);
  const cyl = gradientPaint([sqRing(0, 0, 100)], one);
  assert.deepEqual(cyl.stops.map((s) => s[0]), [0, 0.5, 1]);
  const sph = gradientPaint([sqRing(0, 0, 100)], { ...g, name: 'SPHERICAL' });
  assert.equal(sph.type, 'radial');
  assert.ok(near(sph.cx, 50) && near(sph.cy, 50) && near(sph.r, Math.hypot(50, 50)));
  const sh = gradientPaint([sqRing(0, 0, 100)], { ...g, name: 'SPHERICAL', shift: 1 });     // kaydırılmış: odak sola-yukarı
  assert.ok(sh.cx < 50 && sh.cy > 50);
  const inv = gradientPaint([sqRing(0, 0, 100)], { ...g, name: 'INVSPHERICAL' });
  assert.deepEqual(inv.stops[0][1], g.c1);                                 // ters: merkez 1. renk
  const cur = gradientPaint([sqRing(0, 0, 100)], { ...g, name: 'CURVED' });
  assert.equal(cur.stops.length, 9);
  // açı 90°: doğrusal eksen y yönünde
  const g90 = gradientPaint([sqRing(0, 0, 100)], { ...g, angle: Math.PI / 2 });
  assert.ok(near(g90.x0, 50) && near(g90.y0, 0) && near(g90.y1, 100));
  // PDF
  const X = (x) => x, Y = (y) => y;
  const p2 = pdfShading(gp, X, Y);
  assert.match(p2, /^<< \/ShadingType 2 \/ColorSpace \/DeviceRGB \/Coords \[0 50 100 50\]/);
  assert.match(p2, /\/FunctionType 3/);
  assert.match(pdfShading(sph, X, Y), /\/ShadingType 3 .*\/Coords \[50 50 0 50 50 70\.7107\]/);
  assert.match(pdfShading(gp, X, Y, true), /\/C0 \[0\.299 0\.299 0\.299\]/); // tek renk baskı: kırmızının parlaklığı (BT.601: 0,299)
  // tüm adlar boya üretir
  for (const n of GRADIENT_NAMES) assert.ok(gradientPaint([sqRing(0, 0, 10)], { ...g, name: n }), n);
});

test('gradyan DXF 450–470 kodları ve HATCHEDIT ayarlarına geri dönüş', () => {
  const e = hatchFields({ paths: [sqPath(0, 0, 10)], kind: 'gradient', gradient: { name: 'INVCURVED', angle: 30, centered: false, one: false, color1: '#102030', color2: '#a0b0c0' } });
  const pairs = gradientDxfPairs(e);
  assert.deepEqual(pairs.map((p) => p[0]), [450, 451, 460, 461, 452, 462, 453, 463, 421, 463, 421, 470]);
  const m = new Map(); for (const [c, v] of pairs) if (!m.has(c)) m.set(c, v);
  assert.ok(near(m.get(460), 30 * D2R));
  assert.equal(m.get(461), 1);
  assert.equal(m.get(421), 0x102030);
  assert.equal(pairs.at(-1)[1], 'INVCURVED');
  assert.deepEqual(gradientDxfPairs(hatchFields({ paths: [], kind: 'solid' })), []);
  const s = hatchSettingsOf(e);
  assert.equal(s.kind, 'gradient');
  assert.deepEqual(s.gradient, { name: 'INVCURVED', angle: 30, centered: false, one: false, tint: 1, color1: '#102030', color2: '#a0b0c0' });
});

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function readDxf(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  return db.entities.filter((x) => x.type === 'HATCH');
}

test('DXF 2004 gidiş-dönüş (libredwg): gradyan kodları, özel desen kesikleri, kullanıcı tanımlı çift, ada biçimi', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [
    { layer: '0', ...hatchFields({ paths: [sqPath(0, 0, 100)], kind: 'gradient', gradient: { name: 'SPHERICAL', angle: 30, centered: false, one: false, color1: '#ff0000', color2: '#00ff00' } }) },
    { layer: '0', ...hatchFields({ paths: [sqPath(200, 0, 100), sqPath(230, 30, 40)], kind: 'pattern', pattern: BUILTIN_PATTERNS.get('VC_ISO_KESIK'), scale: 2, angle: 15, style: 1 }) },
    { layer: '0', ...hatchFields({ paths: [sqPath(400, 0, 100)], kind: 'user', scale: 5, angle: 10, double: true }) },
    { layer: '0', ...hatchFields({ paths: [sqPath(600, 0, 100)], kind: 'gradient', gradient: { name: 'CYLINDER', one: true, tint: 0.25, color1: '#4080c0' } }) },
    { layer: '0', ...hatchFields({ paths: [sqPath(800, 0, 50)], kind: 'pattern', pattern: parsePat('*OZEL\n0, 0,0, 0,4, 3,-1\n').patterns[0], custom: true }) },
  ]);
  const txt = writeDxf2004(doc);
  assert.match(txt, /\n470\r?\nSPHERICAL\r?\n/);
  const hs = readDxf(txt);
  assert.equal(hs.length, 5);
  const [g, p, u, g1, o] = hs;
  assert.equal(g.gradientFlag, 1);
  assert.equal(g.gradientName, 'SPHERICAL');
  assert.ok(near(g.gradientRotation, 30 * D2R));
  assert.equal(g.gradientDefinition, 1);
  assert.deepEqual(g.gradientColors.map((c) => c.rgb), [0xff0000, 0x00ff00]);
  const gs = gradientSpec(g);
  assert.deepEqual([gs.c1, gs.c2, gs.name], [[255, 0, 0], [0, 255, 0], 'SPHERICAL']);
  assert.equal(g1.gradientColorFlag, 1);
  assert.ok(near(g1.colorTint, 0.25));
  assert.equal(gradientSpec(g1).one, true);
  // desen: kesik uzunlukları ölçekli, ada biçimi korunur
  assert.equal(p.patternName, 'VC_ISO_KESIK');
  assert.equal(p.hatchStyle, 1);
  assert.ok(near(p.definitionLines[0].angle, 60 * D2R));
  assert.deepEqual(p.definitionLines[0].dashLengths, [10, -4]);
  // geri okunan desen HATCHEDIT'te aynı birim desene döner
  const st = hatchSettingsOf(p);
  assert.ok(near(st.scale, 2) && near(st.angle, 15));
  assert.ok(near(st.pattern.lines[0].angle, 45) && near(st.pattern.lines[0].dy, 2.5) && near(st.pattern.lines[0].dx, 3.5));
  assert.equal(u.patternType, 0);
  assert.equal(u.definitionLines.length, 2);
  assert.equal(o.patternType, 2);                                          // özel (.PAT)
  assert.deepEqual(o.definitionLines[0].dashLengths, [3, -1]);
});

test('PDF çıktısı: gradyan tarama sayfa kaynağında /Shading, içerikte kırpılmış "sh"', async () => {
  const doc = new CadDocument();
  doc.addEntities('x', [
    { layer: '0', ...hatchFields({ paths: [sqPath(0, 0, 100)], kind: 'gradient', gradient: { name: 'LINEAR', color1: '#ff0000', color2: '#0000ff' } }) },
    { layer: '0', ...hatchFields({ paths: [sqPath(150, 0, 100)], kind: 'pattern', pattern: BUILTIN_PATTERNS.get('VC_ISO_KESIK'), scale: 4 }) },
  ]);
  const { bytes } = await plotPdf(doc, { window: [0, 0, 300, 150], paper: 'A4', landscape: true, scaleN: 2, mono: false, lineMm: 0.18, useLw: false, title: null, noFrame: true });
  const s = Buffer.from(bytes).toString('latin1');
  assert.match(s, /\/Shading << \/Sh0 << \/ShadingType 2/);
  const a = s.indexOf('stream\n') + 7, b = s.indexOf('\nendstream');
  const raw = zlib.inflateSync(Buffer.from(s.slice(a, b), 'latin1')).toString('latin1');
  assert.match(raw, /W\* n \/Sh0 sh Q/);
});

// ---------------------------------------------------------------- ilişkili tarama
test('ilişkili tarama (nesne): sınır taşınınca/tutamaçla değişince aynı geri alma adımında yeniden kurulur', () => {
  const doc = new CadDocument();
  const [rid] = doc.addEntities('x', [rect(0, 0, 100, 50)]);
  const ents = buildHatches(fakeEd(doc), { ids: [rid], rings: [], res: { kind: 'pattern', patternName: 'ANSI31', scale: 1, angle: 0, assoc: true, style: 0, originMode: 'current' } });
  assert.equal(ents.length, 1);
  assert.deepEqual(ents[0]._hassoc, { v: 1, o: [doc.items.get(rid).e.uid] });
  assert.equal(ents[0].associativity, 1);
  const [hid] = doc.addEntities('h', ents);
  const n0 = doc.undoStack.length;
  doc.transformIds('taşı', [rid], [1, 0, 0, 1, 10, 5]);
  assert.equal(doc.undoStack.length, n0 + 1);                              // tek adım
  assert.deepEqual(doc.items.get(hid).e.boundaryPaths[0].vertices.map((q) => [q.x, q.y]), [[10, 5], [110, 5], [110, 55], [10, 55]]);
  // tutamaç (köşe sürükleme) → yamuk
  doc.modifyIds('tutamaç', [rid], (e) => { e.vertices[2].x = 150; });
  assert.ok(near(Math.abs(ringArea(pathRings(doc.items.get(hid).e.boundaryPaths)[0])), 100 * 50 + 40 * 50 / 2));
  doc.undo();
  assert.ok(near(Math.abs(ringArea(pathRings(doc.items.get(hid).e.boundaryPaths)[0])), 5000));
  doc.undo();
  assert.equal(doc.items.get(hid).e.boundaryPaths[0].vertices[0].x, 0);
  doc.redo();
  assert.equal(doc.items.get(hid).e.boundaryPaths[0].vertices[0].x, 10);
  // sınır ile birlikte kopyalanınca kopya, sınırın kopyasına bağlanır; yalnız tarama kopyalanırsa ilişkisiz
  doc.transformIds('kopya', [rid, hid], [1, 0, 0, 1, 0, 200], true);
  doc.transformIds('kopya2', [hid], [1, 0, 0, 1, 300, 0], true);
  const hs = hatches(doc);
  assert.equal(hs.length, 3);
  const copyRect = [...doc.items.values()].find((it) => it.e.type === 'LWPOLYLINE' && it.id !== rid);
  assert.deepEqual(hs[1].e._hassoc.o, [copyRect.e.uid]);
  assert.notEqual(hs[1].e.uid, hs[0].e.uid);
  assert.equal(hs[2].e._hassoc, undefined);
  assert.equal(hs[2].e.associativity, 0);
  // kopya sınır düzenlenince yalnız kopya tarama değişir
  doc.transformIds('taşı', [copyRect.id], [1, 0, 0, 1, 0, 10]);
  assert.equal(doc.items.get(hs[1].id).e.boundaryPaths[0].vertices[0].y, 215);
  assert.equal(doc.items.get(hid).e.boundaryPaths[0].vertices[0].y, 5);
  // sınır silinince ilişki kalkar, tarama kalır
  doc.deleteIds('sil', [rid]);
  assert.ok(doc.items.has(hid));
  assert.equal(doc.items.get(hid).e._hassoc, undefined);
  doc.undo();
  assert.ok(doc.items.get(hid).e._hassoc);
});

test('ilişkili tarama: DİZİ (tek commit, çok kopya) her tarama kopyasını kendi sınır kopyasına bağlar', () => {
  const doc = new CadDocument();
  const [rid] = doc.addEntities('x', [rect(0, 0, 10, 10)]);
  const [h0] = buildHatches(fakeEd(doc), { ids: [rid], rings: [], res: { kind: 'solid', assoc: true, style: 0, originMode: 'current' } });
  const [hid] = doc.addEntities('h', [h0]);
  // editor.js 'array' gibi: tüm kopyalar tek addEntities çağrısında (kaynak UID'leri kopyada duruyor)
  const ents = [];
  for (const dx of [20, 40]) for (const id of [rid, hid]) { const e = structuredClone(doc.items.get(id).e); delete e.handle; transformEntity(e, translate(dx, 0)); ents.push(e); }
  const nids = doc.addEntities('Dizi', ents);
  const [r20, hc20, r40, hc40] = nids.map((id) => doc.items.get(id));
  assert.deepEqual(hc20.e._hassoc.o, [r20.e.uid]);
  assert.deepEqual(hc40.e._hassoc.o, [r40.e.uid]);
  assert.notEqual(r20.e.uid, r40.e.uid);
  // x = 20 sınırı taşınınca yalnız onun taraması; x = 40 sınırı taşınınca yalnız onun taraması güncellenir
  doc.transformIds('taşı', [r20.id], translate(0, 5));
  assert.deepEqual(doc.items.get(hc20.id).e.boundaryPaths[0].vertices[0], { x: 20, y: 5, bulge: 0 });
  assert.equal(doc.items.get(hc40.id).e.boundaryPaths[0].vertices[0].y, 0);
  doc.transformIds('taşı', [r40.id], translate(0, 7));
  assert.equal(doc.items.get(hc40.id).e.boundaryPaths[0].vertices[0].y, 7);
  assert.equal(doc.items.get(hc20.id).e.boundaryPaths[0].vertices[0].y, 5);
  assert.equal(doc.items.get(hid).e.boundaryPaths[0].vertices[0].y, 0);
  // ters sıra (taramalar önce) ve çapraz yerleşim de doğru eşleşir
  const ents2 = [];
  for (const dx of [100, 60]) { const e = structuredClone(doc.items.get(hid).e); delete e.handle; transformEntity(e, translate(dx, 0)); ents2.push(e); }
  for (const dx of [60, 100]) { const e = structuredClone(doc.items.get(rid).e); delete e.handle; transformEntity(e, translate(dx, 0)); ents2.push(e); }
  const [ha, hb, ra, rb] = doc.addEntities('Dizi', ents2).map((id) => doc.items.get(id));
  assert.deepEqual(ha.e._hassoc.o, [rb.e.uid]);                           // x = 100
  assert.deepEqual(hb.e._hassoc.o, [ra.e.uid]);                           // x = 60
});

test('ilişkili tarama (iç nokta): çizgilerden oda büyütülünce bölge yeniden bulunur; ada korunur; tarama tek başına taşınırsa ilişki kalkar', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('x', [line(0, 0, 100, 0), line(100, 0, 100, 100), line(100, 100, 0, 100), line(0, 100, 0, 0), circle(50, 50, 10)]);
  const reg = findRegionAt(doc, 20, 20, { view: VIEW });
  assert.equal(reg.islands.length, 1);
  const ring = Object.assign(Array.from(reg.outer), { seed: [20, 20] });
  const [e] = buildHatches(fakeEd(doc), { ids: [], rings: [ring], res: { kind: 'solid', assoc: true, style: 0, originMode: 'current' } });
  assert.equal(e.boundaryPaths.length, 2);                                // dış + ada
  assert.deepEqual(e._hassoc.s, [[20, 20]]);
  assert.deepEqual(e._hassoc.n, [2]);
  assert.equal(e._hassoc.b.length, 5);                                    // 4 çizgi + daire
  const [hid] = doc.addEntities('h', [e]);
  // sağ duvarı 150'ye taşı (STRETCH): üç çizgi tek işlemde
  doc.modifyIds('uzat', ids.slice(0, 3), (x) => { for (const k of ['startPoint', 'endPoint']) if (x[k].x === 100) x[k].x = 150; });
  const rr = pathRings(doc.items.get(hid).e.boundaryPaths);
  const areas = rr.map((r) => Math.abs(ringArea(r))).sort((a, b) => b - a);
  assert.ok(near(areas[0], 15000, 1e-3), String(areas));
  assert.equal(rr.length, 2);
  // ada (daire) taşınınca ada da güncellenir
  doc.transformIds('taşı', [ids[4]], [1, 0, 0, 1, 50, 0]);
  const isl = pathRings(doc.items.get(hid).e.boundaryPaths).find((r) => Math.abs(ringArea(r)) < 1000);
  let cx = 0; for (let i = 0; i < isl.length; i += 2) cx += isl[i]; cx /= isl.length / 2;
  assert.ok(near(cx, 100, 0.5), String(cx));
  // tüm sınır taşınırsa tohum da kayar
  doc.transformIds('taşı', ids, [1, 0, 0, 1, 1000, 0]);
  assert.deepEqual(doc.items.get(hid).e._hassoc.s, [[1020, 20]]);
  // tarama sınırsız taşınırsa: ilişki kalkar (AutoCAD gibi)
  doc.transformIds('taşı', [hid], [1, 0, 0, 1, 0, 500]);
  assert.equal(doc.items.get(hid).e._hassoc, undefined);
  // regenHatch: sınır açılırsa kayıp
  const doc2 = new CadDocument();
  const ids2 = doc2.addEntities('x', [line(0, 0, 100, 0), line(100, 0, 100, 100), line(100, 100, 0, 100), line(0, 100, 0, 0)]);
  const reg2 = findRegionAt(doc2, 50, 50, { view: VIEW });
  const [e2] = buildHatches(fakeEd(doc2), { ids: [], rings: [Object.assign(Array.from(reg2.outer), { seed: [50, 50] })], res: { kind: 'solid', assoc: true, style: 0, originMode: 'current' } });
  const [h2] = doc2.addEntities('h', [e2]);
  doc2.modifyIds('aç', [ids2[1]], (x) => { x.startPoint.x = 120; x.endPoint.x = 120; });
  assert.equal(doc2.items.get(h2).e._hassoc, undefined);
  assert.ok(near(Math.abs(ringArea(pathRings(doc2.items.get(h2).e.boundaryPaths)[0])), 10000));  // tarama yerinde kalır
  assert.equal(regenHatch(doc2, doc2.items.get(h2)), null);
});

test('ilişki kaydı DXF XDATA parçaları (≤ 240 karakter) ve geri birleştirme', () => {
  const a = { v: 1, o: [], s: [[1.5, 2.5]], n: [1], b: Array.from({ length: 12 }, (_, i) => 'u'.repeat(24) + i) };
  const e = { type: 'HATCH', _hassoc: a };
  const parts = ASSOC_XKEYS.map((_, k) => assocXdataPart(e, k)).filter((x) => x != null);
  assert.ok(parts.length >= 2);
  assert.ok(parts.every((p) => p.length <= 250));
  const back = { type: 'HATCH' };
  [...parts].reverse().forEach((p) => assocXdataSet(back, parts.indexOf(p), p));   // ters sırada gelse de
  assert.deepEqual(back._hassoc, a);
  assert.equal(back.__hassocParts, undefined);
  assert.equal(assocXdataPart({ type: 'LINE' }, 0), undefined);
  // XDATA alanları kayıtlı
  assert.ok(ASSOC_XKEYS.every((k) => registry.xdataFields.some((f) => f.key === k)));
});

// ---------------------------------------------------------------- yol boyunca tarama
test('yol boyunca tarama: çizgi şeridi (orta/sol/sağ), yay, kapalı polyline halka, yola ilişki', () => {
  const ln = line(0, 0, 100, 0);
  const area = (paths) => pathRings(paths).reduce((s, r) => s + Math.abs(ringArea(r)), 0);
  const c = stripPaths(ln, 10, 'C');
  assert.equal(c.length, 1);
  assert.ok(near(area(c), 1000));
  const rr = pathRings(c)[0];
  let ymin = Infinity, ymax = -Infinity; for (let i = 1; i < rr.length; i += 2) { ymin = Math.min(ymin, rr[i]); ymax = Math.max(ymax, rr[i]); }
  assert.ok(near(ymin, -5) && near(ymax, 5));
  const L = pathRings(stripPaths(ln, 10, 'L'))[0];
  assert.ok(L.filter((_, i) => i % 2).every((y) => y >= -1e-9 && y <= 10 + 1e-9));
  const R = pathRings(stripPaths(ln, 10, 'R'))[0];
  assert.ok(R.filter((_, i) => i % 2).every((y) => y <= 1e-9 && y >= -10 - 1e-9));
  // yarım daire yay r = 50, genişlik 10: alan = π(55² − 45²)/2
  const arc = { type: 'ARC', layer: '0', center: { x: 0, y: 0 }, radius: 50, startAngle: 0, endAngle: Math.PI };
  assert.ok(Math.abs(area(stripPaths(arc, 10)) - Math.PI * (55 ** 2 - 45 ** 2) / 2) < 5);
  // kapalı kare polyline: iki sınır (halka), çift-tek alan = 110² − 90²
  const sq = stripPaths(rect(0, 0, 100, 100), 10);
  assert.equal(sq.length, 2);
  const rs = pathRings(sq).map((r) => Math.abs(ringArea(r))).sort((a, b) => b - a);
  assert.ok(near(rs[0] - rs[1], 110 ** 2 - 90 ** 2, 1e-6), String(rs));
  assert.equal(stripPaths(ln, 0), null);
  // yola ilişkili: yol uzayınca şerit yeniden kurulur
  const doc = new CadDocument();
  const [lid] = doc.addEntities('x', [ln]);
  const e = { layer: '0', ...hatchFields({ paths: c, kind: 'solid' }), _hassoc: { v: 1, p: doc.items.get(lid).e.uid, w: 10, j: 'C' }, associativity: 1 };
  const [hid] = doc.addEntities('h', [e]);
  doc.modifyIds('uzat', [lid], (x) => { x.endPoint.x = 200; });
  assert.ok(near(area(doc.items.get(hid).e.boundaryPaths), 2000));
  doc.deleteIds('sil', [lid]);
  assert.equal(doc.items.get(hid).e._hassoc, undefined);
});

// ---------------------------------------------------------------- HATCHEDIT
test('HATCHEDIT: desen/ölçek/açı/orijin değişimi, ilişki kapatma, ayrı taramalar, yeniden ilişkilendirme', () => {
  const doc = new CadDocument();
  const [r1, r2] = doc.addEntities('x', [rect(0, 0, 100, 100), rect(200, 0, 300, 100)]);
  const [e] = buildHatches(fakeEd(doc), { ids: [r1, r2], rings: [], res: { kind: 'pattern', patternName: 'ANSI31', scale: 1, angle: 0, assoc: true, style: 0, originMode: 'current' } });
  assert.equal(e.boundaryPaths.length, 2);
  const [hid] = doc.addEntities('h', [e]);
  const cur = doc.items.get(hid).e;
  const S = { ...hatchSettingsOf(cur), kind: 'pattern', patternName: 'VC_KARE10', scale: 2, angle: 30, originMode: 'bl', assoc: true };
  const ed = editedHatch(cur, S);
  assert.equal(ed.patternName, 'VC_KARE10');
  assert.ok(near(ed.patternScale, 2) && near(ed.patternAngle, 30 * D2R));
  assert.deepEqual(ed._hatchOrigin, { x: 0, y: 0 });
  assert.equal(ed.definitionLines.length, 2);
  assert.deepEqual(ed._hassoc, cur._hassoc);
  assert.equal(ed.uid, cur.uid);
  assert.deepEqual(ed.boundaryPaths, cur.boundaryPaths);
  const noA = editedHatch(cur, { ...S, assoc: false });
  assert.equal(noA._hassoc, undefined);
  assert.equal(noA.associativity, 0);
  // gradyana çevir: desen alanları temizlenir
  const gr = editedHatch(cur, { ...S, kind: 'gradient', gradient: { name: 'CURVED', angle: 0, centered: true, one: false, tint: 1, color1: '#000000', color2: '#ffffff' } });
  assert.equal(gr.gradientFlag, 1);
  assert.equal(gr.definitionLines.length, 0);
  // ayrı taramalar: iki dış sınır → iki tarama, ilişki bölünür
  const parts = separateHatch(ed);
  assert.equal(parts.length, 2);
  assert.deepEqual(parts.map((p) => p._hassoc.o), [[doc.items.get(r1).e.uid], [doc.items.get(r2).e.uid]]);
  assert.ok(parts.every((p) => p.uid === undefined && p.boundaryPaths.length === 1));
  // yeniden ilişkilendirme: ilişkisiz tarama, aynı biçimli kapalı nesneleri bulur
  const plain = { ...noA };
  const [pid] = doc.addEntities('p', [plain]);
  assert.deepEqual(reassociate(doc, doc.items.get(pid)), { v: 1, o: [doc.items.get(r1).e.uid, doc.items.get(r2).e.uid] });
  // orijin kipleri
  assert.deepEqual(originFor('c', [sqPath(0, 0, 10)]), { x: 5, y: 5 });
  assert.deepEqual(originFor('tr', [sqPath(0, 0, 10)]), { x: 10, y: 10 });
  assert.equal(originFor('current', [sqPath(0, 0, 10)]), null);
  assert.deepEqual(originFor('xy', [], { x: 3, y: 4 }), { x: 3, y: 4 });
});

test('HATCH kurucusu: HPSEPARATE ile her sınır ayrı tarama; ilişkisiz kip; ELLIPSE/SPLINE sınırı', () => {
  const doc = new CadDocument();
  const ell = { type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 50, y: 0 }, axisRatio: 0.5, startAngle: 0, endAngle: Math.PI * 2 };
  const [a, b, c] = doc.addEntities('x', [rect(0, 0, 10, 10), circle(50, 50, 5), ell]);
  assert.ok(isClosedBoundary(doc.items.get(c).e));
  const bp = boundaryPathOf(doc.items.get(c).e);
  assert.ok(Math.abs(Math.abs(ringArea(pathRings([bp])[0])) - Math.PI * 50 * 25) / (Math.PI * 1250) < 0.01);
  const sep = buildHatches(fakeEd(doc), { ids: [a, b, c], rings: [], res: { kind: 'solid', assoc: false, separate: true, style: 0, originMode: 'current' } });
  assert.equal(sep.length, 3);
  assert.ok(sep.every((e) => e._hassoc === undefined && e.associativity === 0));
  // eski askHatch sonucu ({pattern, scale, angle}) da çalışır
  const old = buildHatches(fakeEd(doc), { ids: [a], rings: [], res: { pattern: 'NET', scale: 2, angle: 0 } });
  assert.equal(old[0].patternName, 'NET');
  assert.equal(old[0].patternScale, 2);
  assert.equal(registry.hatchBuilder != null && registry.hatchBoundaryOk != null, true);
  assert.equal(registry.hatchBoundaryOk(ell), true);
  assert.equal(registry.hatchBoundaryOk(line(0, 0, 1, 1)), false);
});

// ---------------------------------------------------------------- komutlar / sistem değişkenleri
test('komutlar ve AutoCAD sistem değişkenleri', () => {
  for (const [k, v] of [['HATCHEDIT', 'hatchedit'], ['HE', 'hatchedit'], ['TARADUZENLE', 'hatchedit'], ['GRADIENT', 'gradient'], ['GD', 'gradient'], ['HATCHPATH', 'hatchpath'], ['TARAYOL', 'hatchpath'], ['PATLOAD', 'patload']]) assert.equal(registry.commands[k], v, k);
  for (const n of ['HPNAME', 'HPSCALE', 'HPANG', 'HPASSOC', 'HPDOUBLE', 'HPSPACE', 'HPISLANDDETECTION', 'HPSEPARATE', 'GFNAME', 'GFANG', 'GFSHIFT', 'GFCLRSTATE', 'GFCLR1', 'GFCLR2', 'GFCLRLUM']) assert.ok(registry.sysvars[n], n);
  assert.equal(registry.sysvars.HPISLANDDETECTION.init, 1); // AutoCAD ilk değeri: 1 (Dış)
  setSysvar('HPNAME', 'vc_tugla');
  assert.equal(getSysvar('HPNAME'), 'VC_TUGLA');
  assert.throws(() => setSysvar('HPNAME', 'YOK_BOYLE'), /Desen bulunamadı/);
  assert.throws(() => setSysvar('HPSCALE', 0), /Sıfırdan büyük/);
  assert.throws(() => setSysvar('HPISLANDDETECTION', 3), /0–2/);
  setSysvar('GFCLR1', '#0080ff');
  assert.equal(getSysvar('GFCLR1'), 'RGB 000,128,255');
  assert.equal(parseRgbText('RGB 255,0,16'), '#ff0010');
  assert.equal(rgbText('#ff0010'), 'RGB 255,000,016');
  assert.throws(() => parseRgbText('kırmızı'));
  // .PAT kütüphanesi: yüklenen desen HPNAME ile seçilebilir
  const r = addPatText('*KULLANICI_DESEN, deneme\n0, 0,0, 0,0.1\n', 25.4);
  assert.deepEqual(r.added, ['KULLANICI_DESEN']);
  assert.ok(near(userPatterns.get('KULLANICI_DESEN').lines[0].dy, 2.54));
  setSysvar('HPNAME', 'kullanici_desen');
  assert.equal(getSysvar('HPNAME'), 'KULLANICI_DESEN');
  setSysvar('HPNAME', 'ANSI31');
});
