// Yıldırımdan korunma (IEC 62305-3:2010) — tablo değerleri ve geometri. Beklenen değerler aşağıda adım adım elle
// hesaplanmıştır; tablo değerlerinin kaynakları docs/features/lightning.md dosyasındadır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LPS, LPS_CLASSES, KM_TABLE, KC_TABLE, lpsClass, protectedRadius, sphereSag, maxSpacing, kcSimple, separationDistance,
  downConductorCount, uncoveredRegion, rodPairs, planAnalysis, sectionAnalysis, meshAnalysis, minAreaRect, equalPositions,
  cornerPositions, makeInsert, parseNum, getAttrText, ROD_BLOCK, DOWN_BLOCK, BLOCK_DEFS, planEntities, sectionEntities, meshEntities,
} from '../src/lightning.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('IEC 62305-3:2010 Tablo 2 (R, göz), Tablo 4 (iniş aralığı), Tablo 10/11/12 (ki, km, kc)', () => {
  assert.deepEqual(LPS_CLASSES, ['I', 'II', 'III', 'IV']);
  assert.deepEqual(LPS_CLASSES.map((c) => LPS[c].R), [20, 30, 45, 60]); // Tablo 2: yuvarlanan küre yarıçapı [m]
  assert.deepEqual(LPS_CLASSES.map((c) => LPS[c].w), [5, 10, 15, 20]); // Tablo 2: göz boyutu w × w [m]
  assert.deepEqual(LPS_CLASSES.map((c) => LPS[c].d), [10, 10, 15, 20]); // Tablo 4: iniş iletkenleri arası tipik uzaklık [m]
  assert.deepEqual(LPS_CLASSES.map((c) => LPS[c].ki), [0.08, 0.06, 0.04, 0.04]); // Tablo 10
  assert.deepEqual(KM_TABLE.map((k) => k.km), [1, 0.5]); // Tablo 11: hava; beton, tuğla, ahşap
  assert.deepEqual(KC_TABLE.map((k) => k.kc), [1, 0.66, 0.44]); // Tablo 12
  assert.equal(lpsClass('iii').R, 45);
  assert.equal(lpsClass('V'), null);
  assert.equal(kcSimple(1), 1); assert.equal(kcSimple(2), 0.66); assert.equal(kcSimple(3), 0.44); assert.equal(kcSimple(12), 0.44);
  assert.equal(kcSimple(0), null);
});

test('çubuğun koruma yarıçapı r = √(2Rh − h²) ve küre sehimi p = R − √(R² − (d/2)²)', () => {
  // LPS III, h = 2 m: r = √(2·45·2 − 2²) = √176 = 13,2665 m ; iki çubuk arasında en büyük aralık 2r = 26,533 m
  near(protectedRadius(45, 2), Math.sqrt(176), 1e-12);
  near(protectedRadius(45, 2), 13.2665, 1e-4);
  near(maxSpacing(45, 2), 26.533, 1e-3);
  // LPS I, h = 5 m: r = √(200 − 25) = √175 = 13,2288 m
  near(protectedRadius(20, 5), 13.2288, 1e-4);
  assert.equal(protectedRadius(20, 25), 20); // h ≥ R → R
  assert.equal(protectedRadius(20, 0), 0);
  // DEHN Yıldırımdan Korunma Kılavuzu Tablo 5.1.1.2 (yukarı yuvarlanmış) ile karşılaştırma:
  // d = 10 m, R = 20 m: p = 20 − √(400 − 25) = 20 − 19,3649 = 0,6351 (tablo 0,64)
  near(sphereSag(20, 10), 0.6351, 1e-4);
  // d = 20 m, R = 30 m: p = 30 − √(900 − 100) = 30 − 28,2843 = 1,7157 (tablo 1,72)
  near(sphereSag(30, 20), 1.7157, 1e-4);
  // d = 35 m, R = 60 m: p = 60 − √(3600 − 306,25) = 60 − 57,3912 = 2,6088 (tablo 2,61)
  near(sphereSag(60, 35), 2.6088, 1e-4);
  // d = 16 m, R = 45 m: p = 45 − √(2025 − 64) = 45 − 44,2832 = 0,7168 (tablo 0,72)
  near(sphereSag(45, 16), 0.7168, 1e-4);
  assert.equal(sphereSag(20, 41), Infinity); // d/2 > R: küre düzleme iner
  // tutarlılık: eşit yükseklikte p ≤ h ⇔ d ≤ 2r
  for (const [R, h] of [[20, 1], [30, 2.5], [45, 6], [60, 0.5]]) {
    const d = maxSpacing(R, h);
    near(sphereSag(R, d), h, 1e-9, `R=${R} h=${h}`);
  }
});

test('ayırma mesafesi s = ki·(kc/km)·l (6.3, Denk. 4)', () => {
  // IET örneği (LPS IV, 4 iniş, taş/tuğla, l = 18 m): s = 0,04·0,44·18/0,5 = 0,6336 m ≈ 0,63 m
  const a = separationDistance({ cls: 'IV', kc: 0.44, km: 0.5, l: 18 });
  assert.ok(a.ok); near(a.s, 0.6336, 1e-12);
  // LPS I, 2 iniş (kc = 0,66), hava (km = 1), l = 10 m: s = 0,08·0,66·10 = 0,528 m ; mevcut 0,50 m < 0,528 → uygun değil
  const b = separationDistance({ cls: 'I', kc: kcSimple(2), km: 1, l: 10, dist: 0.5 });
  near(b.s, 0.528, 1e-12); assert.equal(b.pass, false);
  const c = separationDistance({ cls: 'II', kc: 0.44, km: 1, l: 25, dist: 0.7 }); // 0,06·0,44·25 = 0,66 m ≤ 0,70
  near(c.s, 0.66, 1e-12); assert.equal(c.pass, true);
  assert.equal(separationDistance({ cls: '', kc: 0.44, km: 1, l: 5 }).ok, false);
  assert.equal(separationDistance({ cls: 'I', kc: 1.2, km: 1, l: 5 }).ok, false);
});

test('iniş iletkeni sayısı: n = max(2, ⌈P/d⌉) (Tablo 4, 5.3.3)', () => {
  // çevre 100 m, LPS III (d = 15 m): 100/15 = 6,67 → 7 iniş, gerçek aralık 14,29 m
  const a = downConductorCount(100, 15);
  assert.equal(a.n, 7); near(a.spacing, 100 / 7, 1e-12); assert.equal(a.minRule, false);
  // çevre 20 m, LPS IV (d = 20 m): 1 → en az 2 kuralı
  const b = downConductorCount(20, 20);
  assert.equal(b.n, 2); assert.equal(b.minRule, true);
  assert.equal(downConductorCount(120, 10).n, 12); // tam bölünme yukarı yuvarlanmaz
  assert.equal(downConductorCount(0, 10), null);
});

test('iniş yerleşimi: eşit aralık ve köşelerden başlayan', () => {
  const roof = [[0, 0], [30, 0], [30, 20], [0, 20]]; // P = 100 m
  const e = equalPositions(roof, 7);
  near(e.P, 100, 1e-12); near(e.spacing, 100 / 7, 1e-12);
  // 3. nokta s = 2·100/7 = 28,571 → (28,571; 0); 4. s = 42,857 → 30 m kenarı bitti, (30; 12,857)
  near(e.pts[2].x, 28.5714, 1e-4); near(e.pts[3].x, 30, 1e-9); near(e.pts[3].y, 12.8571, 1e-4);
  // köşeler + 30 m kenarlar ⌈30/15⌉ = 2 parça, 20 m kenarlar ⌈20/15⌉ = 2 parça → 4 köşe + 4 ara = 8 iniş, en büyük aralık 15 m
  const c = cornerPositions(roof, 15);
  assert.equal(c.corners, 4); assert.equal(c.pts.length, 8); near(c.spacing, 15, 1e-9);
  assert.deepEqual(c.pts.map((p) => [+p.x.toFixed(6), +p.y.toFixed(6)]), [[0, 0], [15, 0], [30, 0], [30, 10], [30, 20], [15, 20], [0, 20], [0, 10]]);
});

test('çatı − daireler: korunmayan alan (Green teoremi) ve taramada yay (bulge) döngüleri', () => {
  const sq = [[0, 0], [20, 0], [20, 20], [0, 20]];
  // ortada r = 5 daire: 400 − 25π
  let r = uncoveredRegion(sq, [{ x: 10, y: 10, r: 5 }]);
  near(r.area, 400 - 25 * Math.PI, 1e-9); assert.equal(r.loops.length, 2); assert.ok(r.chainOk);
  // köşede r = 5 daire: çeyrek daire düşer → 400 − 25π/4 ; döngüde yay köşesi bulge = −tan(90°/4) = −0,41421
  r = uncoveredRegion(sq, [{ x: 0, y: 0, r: 5 }]);
  near(r.area, 400 - (25 * Math.PI) / 4, 1e-9);
  assert.equal(r.loops.length, 1);
  near(Math.min(...r.loops[0].map((v) => v.bulge)), -Math.tan(Math.PI / 8), 1e-12);
  // iki kesişen daire (r = 5, merkezler arası 6): birleşim = 2·25π − mercek, mercek = 2r²·acos(d/2r) − (d/2)·√(4r² − d²) = 50·acos(0,6) − 3·8
  const big = [[-50, -50], [50, -50], [50, 50], [-50, 50]];
  const lens = 50 * Math.acos(0.6) - 24;
  r = uncoveredRegion(big, [{ x: -3, y: 0, r: 5 }, { x: 3, y: 0, r: 5 }]);
  near(r.area, 10000 - (50 * Math.PI - lens), 1e-9);
  // tamamen örten daire ve özdeş daireler
  assert.equal(uncoveredRegion(sq, [{ x: 10, y: 10, r: 15 }]).area, 0);
  near(uncoveredRegion(sq, [{ x: 10, y: 10, r: 5 }, { x: 10, y: 10, r: 5 }]).area, 400 - 25 * Math.PI, 1e-9);
  // saat yönünde verilen çatı halkası aynı sonucu verir
  near(uncoveredRegion([...sq].reverse(), [{ x: 10, y: 10, r: 5 }]).area, 400 - 25 * Math.PI, 1e-9);
});

test('plan analizi: 20 m × 20 m çatı köşelerinde 2 m çubuklar, LPS III', () => {
  const sq = [[0, 0], [20, 0], [20, 20], [0, 20]];
  const rods = [[0, 0], [20, 0], [20, 20], [0, 20]].map(([x, y]) => ({ x, y, h: 2 }));
  const res = planAnalysis(sq, rods, 45);
  assert.ok(res.ok);
  // kenar çiftleri d = 20: p = 45 − √(2025 − 100) = 1,1252 ≤ 2 ; köşegen d = 28,284: p = 45 − √(2025 − 200) = 2,2800 > 2
  const side = res.pairs.filter((p) => Math.abs(p.d - 20) < 1e-9), diag = res.pairs.filter((p) => Math.abs(p.d - Math.sqrt(800)) < 1e-9);
  assert.equal(side.length, 4); assert.equal(diag.length, 2);
  for (const p of side) { near(p.p, 1.1252, 1e-4); assert.ok(p.ok); }
  for (const p of diag) { near(p.p, 2.2800, 1e-4); assert.ok(!p.ok); }
  assert.equal(res.pairsBad, 2);
  // korunmayan orta bölge (dört yay arası): r = √176; komşu dairelerin kesişimi (10; √(r² − 100)) = (10; √76)
  // köşeleri (10; √76), (20 − √76; 10), (10; 20 − √76), (√76; 10) olan kare (köşegen 20 − 2√76) eksi 4 daire kesiti
  const r = Math.sqrt(176), q = 20 - 2 * Math.sqrt(76);
  const chord = (q / 2) * Math.SQRT2, th = 2 * Math.asin(chord / (2 * r));
  const expected = (q * q) / 2 - 4 * (r * r / 2) * (th - Math.sin(th)); // ≈ 3,1381 m²
  near(res.area, expected, 1e-9);
  near(res.area, 3.1381, 1e-4);
  near(res.ratio, expected / 400, 1e-12);
  assert.equal(res.protected, false);
  // çubuklar 4 m olunca köşegen p = 2,28 ≤ 4: çatı tamamen korunur
  const res4 = planAnalysis(sq, rods.map((o) => ({ ...o, h: 4 })), 45);
  assert.equal(res4.area, 0); assert.equal(res4.pairsBad, 0); assert.ok(res4.protected);
});

test('Gabriel komşuluğu: aradaki uç varken uzak çift kontrol edilmez', () => {
  const rods = [{ x: 0, y: 0, h: 1 }, { x: 10, y: 0, h: 1 }, { x: 20, y: 0, h: 1 }];
  const p = rodPairs(rods, 20);
  assert.deepEqual(p.map((o) => [o.i, o.j]), [[0, 1], [1, 2]]);
});

const box = (x0, y0, x1, y1) => [{ a: [x0, y0], b: [x0, y1] }, { a: [x0, y1], b: [x1, y1] }, { a: [x1, y1], b: [x1, y0] }];
const r3 = (p) => p.map((v) => +v.toFixed(3));

test('kesit: alçak yapı (10 m), uçsuz — çatı ve köşeler değer, zeminde koruma bölgesi √(2Rh − h²)', () => {
  const s = sectionAnalysis(box(0, 0, 20, 10), 45);
  assert.ok(s.ok); assert.equal(s.protected, false);
  // köşe (0;10) ile zemine aynı anda değen küre: merkez x = −√(2·45·10 − 100) = −28,284, kot 45
  assert.equal(s.bridges.length, 2);
  assert.deepEqual(r3(s.bridges[0].c), [-28.284, 45]);
  assert.deepEqual(r3(s.bridges[0].t1), [-28.284, 0]);
  assert.deepEqual(r3(s.bridges[0].t2), [0, 10]);
  const kinds = s.structTouches.map((t) => t.k).sort();
  assert.deepEqual(kinds, ['pt', 'pt', 'seg']); // iki çatı köşesi + çatı yüzeyi
});

test('kesit: çatı köşelerinde 3 m uçlar — yapı korunur, iki uç arası köprü yayı', () => {
  const segs = [...box(0, 0, 20, 10), { a: [0, 10], b: [0, 13], lps: true }, { a: [20, 10], b: [20, 13], lps: true }];
  const s = sectionAnalysis(segs, 45);
  assert.ok(s.protected); assert.equal(s.structTouches.length, 0);
  // uçlar arası köprü: merkez (10; 13 + √(2025 − 100)) = (10; 56,875) ; en alt nokta 11,875 m > çatı 10 m (sehim 1,125 m)
  const mid = s.bridges.find((b) => Math.abs(b.c[0] - 10) < 1e-6);
  assert.ok(mid);
  near(mid.c[1], 13 + Math.sqrt(1925), 1e-9);
  near(mid.c[1] - 45, 11.875, 1e-3);
  // dış yaylar zemine: x = −√(2·45·13 − 169) = −31,639
  assert.ok(s.bridges.some((b) => Math.abs(b.c[0] + Math.sqrt(1170 - 169)) < 1e-6));
  // merkez izi sürekli ve tanım aralığını kapsar
  assert.equal(s.trace.length, 1);
});

test('kesit: R\'den yüksek kule (80 m, LPS III) — yan yüzeyler 45 m üstünde değer', () => {
  const s = sectionAnalysis(box(0, 0, 10, 80), 45);
  const segs = s.structTouches.filter((t) => t.k === 'seg' && Math.abs(t.a[0] - t.b[0]) < 1e-9);
  assert.equal(segs.length, 2);
  for (const t of segs) { near(Math.min(t.a[1], t.b[1]), 45, 1e-6); near(Math.max(t.a[1], t.b[1]), 80, 1e-6); }
  // duvar dibinde zemin + duvar (kot R) köprüsü: çeyrek yay, merkez (−45; 45) ve (55; 45)
  assert.deepEqual(s.bridges.map((b) => r3(b.c)).sort((a, b) => a[0] - b[0]), [[-45, 45], [55, 45]]);
});

test('ağ denetimi: göz boyutları, ağ dışı çatı ve kenar örtüsü (Tablo 2)', () => {
  const roof = [[0, 0], [30, 0], [30, 20], [0, 20]];
  const per = [[0, 0, 30, 0], [30, 0, 30, 20], [30, 20, 0, 20], [0, 20, 0, 0]];
  const inner = [[10, 0, 10, 20], [20, 0, 20, 20], [0, 10, 30, 10]];
  // 10 m aralıklı ağ → 6 göz, en büyük 10 × 10 m: LPS II (w = 10) uygun, LPS I (w = 5) uygun değil
  let m = meshAnalysis(roof, [...per, ...inner], 10);
  assert.equal(m.cells.length, 6); assert.equal(m.maxA, 10); assert.equal(m.maxB, 10); assert.ok(m.pass);
  assert.equal(m.uncoveredArea, 0); near(m.edgeRatio, 1, 1e-12);
  m = meshAnalysis(roof, [...per, ...inner], 5);
  assert.equal(m.badCells.length, 6); assert.equal(m.pass, false);
  // iletken halkası kenardan 1 m içeride: ağ dışı şerit 30·20 − 28·18 = 96 m², kenar örtüsü 0
  m = meshAnalysis(roof, [[1, 1, 29, 1], [29, 1, 29, 19], [29, 19, 1, 19], [1, 19, 1, 1], [10, 1, 10, 19], [20, 1, 20, 19], [1, 10, 29, 10]], 10);
  near(m.uncoveredArea, 96, 1e-9); assert.equal(m.edgeRatio, 0); assert.equal(m.pass, false);
  assert.equal(m.maxA, 9); assert.equal(m.maxB, 10);
  // 8 × 12 m göz: uzun kenar 12 > 10 → uygun değil (alan 96 < 100 olsa bile)
  m = meshAnalysis([[0, 0], [8, 0], [8, 12], [0, 12]], [[0, 0, 8, 0], [8, 0, 8, 12], [8, 12, 0, 12], [0, 12, 0, 0]], 10);
  assert.equal(m.maxA, 8); assert.equal(m.maxB, 12); assert.equal(m.pass, false);
  // açık uçlu iletkenler kapalı göz oluşturmaz
  m = meshAnalysis(roof, [[0, 5, 30, 5], [0, 15, 30, 15]], 10);
  assert.equal(m.cells.length, 0); assert.equal(m.pass, false); near(m.uncoveredArea, 600, 1e-9);
});

test('en küçük alanlı dikdörtgen: döndürülmüş 10 × 4 dikdörtgen', () => {
  const c = Math.cos(0.5), s = Math.sin(0.5), R = (x, y) => [x * c - y * s, x * s + y * c];
  const r = minAreaRect([R(0, 0), R(10, 0), R(10, 4), R(0, 4)]);
  near(r.a, 4, 1e-9); near(r.b, 10, 1e-9);
});

test('blok eklemesi ve öznitelikler: konum ölçek/dönüşle, sayı ayrıştırma', () => {
  const e = makeInsert(ROD_BLOCK, 100, 50, 2, 'YK-CUBUK', { YK_H: 'h=2,5 m' });
  const def = BLOCK_DEFS[ROD_BLOCK].find((d) => d.tag === 'YK_H');
  near(e.attribs[0].startPoint.x, 100 + 2 * def.startPoint.x, 1e-12);
  near(e.attribs[0].textHeight, 2 * def.textHeight, 1e-12);
  assert.equal(getAttrText(e, 'YK_H'), 'h=2,5 m');
  assert.equal(parseNum(getAttrText(e, 'YK_H')), 2.5);
  const d = makeInsert(DOWN_BLOCK, 0, 0, 1, 'YK-INIS', { YK_NO: 'İ1', YK_L: 'L=12 m' }, Math.PI / 2);
  const no = d.attribs.find((a) => a.tag === 'YK_NO'), dno = BLOCK_DEFS[DOWN_BLOCK].find((x) => x.tag === 'YK_NO');
  near(no.startPoint.x, -dno.startPoint.y, 1e-12); near(no.startPoint.y, dno.startPoint.x, 1e-12); // 90° dönüş
  assert.equal(parseNum('abc'), NaN);
});

test('çizim nesneleri: plan, kesit ve ağ çıktıları geçerli alanlar içerir', () => {
  const sq = [[0, 0], [20, 0], [20, 20], [0, 20]];
  const rods = [[0, 0], [20, 0], [20, 20], [0, 20]].map(([x, y]) => ({ x, y, h: 2 }));
  const pe = planEntities(planAnalysis(sq, rods, 45), { cls: 'III', th: 0.5 });
  assert.equal(pe.filter((e) => e.type === 'CIRCLE').length, 4);
  const hatch = pe.find((e) => e.type === 'HATCH');
  assert.ok(hatch && hatch.layer === 'YK-KORUNMAYAN' && hatch.boundaryPaths.length === 1 && hatch.boundaryPaths[0].vertices.every((v) => v.bulge < 0));
  assert.equal(pe.filter((e) => e.type === 'LINE').length, 2); // iki köşegen çift p > h
  assert.ok(pe.some((e) => e.type === 'MTEXT' && e.text.includes('korunmayan')));
  const se = sectionEntities(sectionAnalysis(box(0, 0, 20, 10), 45), { cls: 'III', th: 0.5 });
  assert.equal(se.filter((e) => e.type === 'ARC').length, 2);
  for (const a of se.filter((e) => e.type === 'ARC')) assert.ok(a.startAngle >= 0 && a.startAngle < 2 * Math.PI && a.endAngle >= 0 && a.endAngle < 2 * Math.PI);
  assert.ok(se.some((e) => e.layer === 'YK-KESIT-TEMAS'));
  const roof = [[0, 0], [30, 0], [30, 20], [0, 20]];
  const me = meshEntities(meshAnalysis(roof, [[1, 1, 29, 1], [29, 1, 29, 19], [29, 19, 1, 19], [1, 19, 1, 1]], 10), { cls: 'II', th: 0.5 });
  const mh = me.filter((e) => e.type === 'HATCH');
  // 28 × 18 göz > 10 m ve ağ dışı şerit (dış halka + delik), ikisi de YK-AG-HATA katmanında
  assert.equal(mh.length, 2);
  assert.ok(mh.every((e) => e.layer === 'YK-AG-HATA'));
  assert.ok(mh.some((e) => e.boundaryPaths.length === 2));
});
