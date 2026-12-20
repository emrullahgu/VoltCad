// Gün ışığı faktörü: pencere tümleviyle SC, ERC, BRE bölünmüş akı IRC, ortalama DF (src/daylight/df.js, Dalga 4
// dl-df-splitflux). Kabul (plan §3.3): engelsiz yatay sonsuz açıklıkta DF = %100; sonsuz düşey cephede denizlik kotunda
// DF ≈ %39,6; dikdörtgen pencerede SC ±%0,2 DF (BRE çizelgesi yerine kapalı biçim türetme — çizelge değerleri
// doğrulanmalı, dağıtılmaz); τ = 0 iken DF = 0; ortalama DF formülü nokta ortalamasıyla uyumlu; simetri korunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DF_DEFAULTS, dfError, skyFunction, triangulatePolygon, sphericalTriangles, hemisphereTriangles, prepareObstructions,
  skyComponent, planeNormal, polygonArea, rectSkyComponentCIE, rectSkyComponentUniform, obstructionC, groundG,
  verticalSkyComponent, splitFluxIRC, averageDF, boxRoom, gridSpacing, gridPoints, dfStats, dfGrid, createDfHandler, createDfClient, roomDF,
} from '../src/daylight/df.js';
import { buildBVH } from '../src/geom/bvh.js';
import { t } from '../src/i18n.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);
const BIG = 1e5;
const rect = (x0, x1, y, z0, z1) => [[x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1]];
/** iki üçgenlik dikdörtgen engel (konum dizisi) */
const quad = (p) => ({ positions: new Float64Array([...p[0], ...p[1], ...p[2], ...p[0], ...p[2], ...p[3]]) });

// ------------------------------------------------------------------ kabul: uç durumlar

test('engelsiz yatay sonsuz açıklıkta DF = %100 (kapalı, düzgün ve CIE genel gök)', () => {
  const roof = [{ polygon: [[-BIG, -BIG, 1], [BIG, -BIG, 1], [BIG, BIG, 1], [-BIG, BIG, 1]] }];
  near(skyComponent([0, 0, 0], [0, 0, 1], roof).sc, 100, 1e-3, 'kapalı gök');
  near(skyComponent([0, 0, 0], [0, 0, 1], roof, { sky: 'uniform' }).sc, 100, 1e-3, 'düzgün gök');
  near(skyComponent([0, 0, 0], [0, 0, 1], null).sc, 100, 1e-3, 'açık hava noktası');
  // güneşli gök de Eh = 1'e ölçeklenir (sayısal Eh, ızgara hatası ~%0,1)
  const r = skyComponent([0, 0, 0], [0, 0, 1], null, { sky: { model: 'cie', type: 12, sunAlt: 40, sunAz: 180 } });
  near(r.sc, 100, 0.5, 'CIE tip 12');
  near(r.skyAngle, 2 * Math.PI, 1e-6, 'yarıküre katı açısı');
  assert.equal(r.erc, 0);
});

test('sonsuz düşey cephede denizlik kotunda DF ≈ %39,6 (düşey gök bileşeni)', () => {
  const vsc = (7 * Math.PI / 9) ** -1 * (2 / 3) * (Math.PI / 4 + 2 / 3) * 100; // kapalı biçim
  near(vsc, 39.6, 0.05);
  near(skyComponent([0, 0, 1], [0, -1, 0], null).sc, vsc, 1e-4, 'açık cephe');
  near(obstructionC(0), vsc, 1e-9, 'C(0°)');
  // pencere olarak: cephe düzleminde sonsuz açıklık, nokta denizlik kotunda, cephenin hemen içinde
  const win = [{ polygon: rect(-BIG, BIG, 0, 1, BIG) }];
  near(skyComponent([0, 1e-3, 1], [0, -1, 0], win).sc, vsc, 1e-3, 'sonsuz pencere');
  // düzgün gökte düşey düzlem yarı yarıküre → %50
  near(skyComponent([0, 0, 1], [0, -1, 0], null, { sky: 'uniform' }).sc, 50, 1e-4);
});

test('τ = 0 iken DF = 0 (SC, ERC, IRC, ortalama DF)', () => {
  const win = [{ polygon: rect(-1, 1, 2, 0, 1.5), tau: 0 }];
  const r = skyComponent([0, 0, 0], [0, 0, 1], win, { obstructions: quad(rect(-BIG, BIG, 10, -1, 5)) });
  assert.equal(r.sc, 0); assert.equal(r.erc, 0);
  const room = { width: 4, depth: 5, height: 2.8, windows: [{ wall: 'south', u0: 1, u1: 3, z0: 0.9, z1: 2.2, tau: 0 }] };
  const R = roomDF(room, { spacing: 0.5 });
  assert.equal(R.irc, 0);
  assert.equal(R.averageDF, 0);
  assert.ok(Array.from(R.df).every((v) => v === 0));
  assert.equal(R.stats.max, 0);
});

// ------------------------------------------------------------------ kabul: dikdörtgen pencere SC

test('dikdörtgen düşey pencere SC, kapalı biçimle ±%0,2 DF (CIE kapalı ve düzgün gök)', () => {
  for (const [W, H, D] of [[1, 1, 1], [2, 1, 3], [0.5, 2, 1], [3, 3, 0.5], [10, 0.2, 4], [0.3, 0.3, 6]]) {
    const win = [{ polygon: rect(0, W, D, 0, H) }];
    near(skyComponent([0, 0, 0], [0, 0, 1], win).sc, rectSkyComponentCIE(W, H, D), 0.002, `CIE ${W}×${H}@${D}`);
    near(skyComponent([0, 0, 0], [0, 0, 1], win, { sky: 'uniform' }).sc, rectSkyComponentUniform(W, H, D), 0.002, `düzgün ${W}×${H}@${D}`);
  }
  // W, H → ∞: çeyrek gök %25 (her iki gökte de)
  near(rectSkyComponentCIE(1e7, 1e7, 1), 25, 1e-4);
  near(rectSkyComponentUniform(1e7, 1e7, 1), 25, 1e-4);
});

test('yatay tavan açıklığı: düzgün gökte nokta-dikdörtgen biçim çarpanı (Howell) ile ±%0,2 DF', () => {
  for (const [a, b, h] of [[1, 1, 1], [2, 0.5, 1.5], [4, 4, 0.5]]) {
    const win = [{ polygon: [[0, 0, h], [a, 0, h], [a, b, h], [0, b, h]] }];
    near(skyComponent([0, 0, 0], [0, 0, 1], win, { sky: 'uniform' }).sc, rectSkyComponentUniform(a, h, b, 'horizontal'), 0.002, `${a}×${b}@${h}`);
  }
});

test('genel konum köşe kurallarıyla: pencere ortasının karşısındaki nokta = iki köşe çözümünün toplamı', () => {
  const W = 2, H = 1.5, D = 2.5;
  const sc = skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: rect(-W / 2, W / 2, D, 0, H) }]).sc;
  near(sc, 2 * rectSkyComponentCIE(W / 2, H, D), 0.002);
  // denizlik çalışma düzleminin üstündeyse: (0…z1) − (0…z0)
  const z0 = 0.4, z1 = 1.8;
  const sc2 = skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: rect(0, W, D, z0, z1) }]).sc;
  near(sc2, rectSkyComponentCIE(W, z1, D) - rectSkyComponentCIE(W, z0, D), 0.002);
});

test('iki pencere toplanır; çerçeve ve bakım katsayısı SC\'yi doğrusal ölçekler', () => {
  const A = rect(-2, -1, 2, 0, 1.2), B = rect(1, 2, 2, 0, 1.2);
  const sA = skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: A }]).sc, sB = skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: B }]).sc;
  near(skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: A }, { polygon: B }]).sc, sA + sB, 1e-12);
  near(skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: A, tau: 0.7, maintenance: 0.9, frame: 0.8 }]).sc, sA * 0.7 * 0.9 * 0.8, 1e-9);
  // köşe sırası (saat yönü / tersi) sonucu değiştirmez
  near(skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: [...A].reverse() }]).sc, sA, 1e-6); // tümleme hatası düzeyinde
  // geliş açısı işlevi: 1 → aynı; 0 → 0
  near(skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: A }], { angular: () => 1 }).sc, sA, 1e-12);
  assert.equal(skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: A }], { angular: () => 0 }).sc, 0);
});

test('referans düzleminin arkasındaki ve ufkun altındaki pencere katkı vermez', () => {
  // çalışma düzleminin altında kalan pencere (z < 0) → 0
  assert.equal(skyComponent([0, 0, 0.85], [0, 0, 1], [{ polygon: rect(-1, 1, 2, 0, 0.8) }]).sc, 0);
  // noktanın arkasındaki düzlem (n·ω < 0)
  assert.equal(skyComponent([0, 0, 0], [0, 1, 0], [{ polygon: rect(-1, 1, -2, 0, 2) }]).sc, 0);
  // içbükey (L biçimli) çokgen: iki dikdörtgenin toplamı
  const L = [[0, 2, 0], [2, 2, 0], [2, 2, 1], [1, 2, 1], [1, 2, 2], [0, 2, 2]];
  const sum = skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: rect(0, 2, 2, 0, 1) }]).sc + skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: rect(0, 1, 2, 1, 2) }]).sc;
  near(skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: L }]).sc, sum, 1e-6);
  assert.equal(triangulatePolygon(L).length, 4);
});

// ------------------------------------------------------------------ ERC ve engeller

test('ERC: pencereye paralel sonsuz engel önündeki düşey cephede SC = VSC(α), SC + ERC = C(α) (BVH ışın sınaması)', () => {
  for (const alpha of [10, 25, 40]) {
    const d = 8, zp = 1; // engel 8 m önde, cephe noktası 1 m yükseklikte
    const top = zp + d * Math.tan(alpha * Math.PI / 180);
    const obst = quad(rect(-BIG, BIG, -d, -1, top));
    const r = skyComponent([0, 1e-3, zp], [0, -1, 0], null, { obstructions: obst });
    const vsc = verticalSkyComponent(alpha);
    near(vsc, obstructionC(alpha, { obstructionRatio: 0 }), 1e-12);
    near(r.sc, vsc, 0.02, `SC α=${alpha}`);
    near(r.sc + r.erc, obstructionC(alpha), 0.02, `SC+ERC α=${alpha}`);
    near(r.erc, DF_DEFAULTS.obstructionRatio * (obstructionC(0) - vsc), 0.02, `ERC α=${alpha}`);
    assert.ok(r.obstructedAngle > 0 && r.skyAngle > 0);
  }
  // sabit yükseklikli profil: kapalı biçim, paralel engelden küçük (her azimutta daha yüksek)
  near(verticalSkyComponent(0, { profile: 'constant' }), verticalSkyComponent(0), 1e-12);
  assert.ok(verticalSkyComponent(30, { profile: 'constant' }) < verticalSkyComponent(30));
  assert.equal(verticalSkyComponent(90), 0);
});

test('engel oranı işlev olarak (engel kimliğine göre) ve hazır BVH kabul edilir', () => {
  const p = quad(rect(-BIG, BIG, -8, -1, 5));
  const ids = new Int32Array([7, 7]);
  const B = buildBVH(p.positions, { ids });
  const r1 = skyComponent([0, 1e-3, 1], [0, -1, 0], null, { obstructions: B, obstructionRatio: (id) => (id === 7 ? 0.3 : 0) });
  const r2 = skyComponent([0, 1e-3, 1], [0, -1, 0], null, { obstructions: { ...p, ids }, obstructionRatio: 0.3 });
  near(r1.erc, r2.erc, 1e-9);
  near(r1.sc, r2.sc, 1e-9);
  assert.equal(prepareObstructions(null), null);
  assert.equal(prepareObstructions({ positions: new Float64Array(0) }), null);
  assert.throws(() => prepareObstructions({ foo: 1 }), (e) => e.code === 'df/obstructions');
});

// ------------------------------------------------------------------ IRC ve ortalama DF

test('BRE bölünmüş akı IRC: formül yapısı, C ve G katsayıları', () => {
  near(groundG(0.1), 5, 1e-12);
  near(groundG(0.2), 10, 1e-12);
  // C engel açısıyla azalır, 90°'de yalnız engel yansıması kalır (VSC(90°) = 0)
  let prev = Infinity;
  for (let a = 0; a <= 90; a += 10) { const c = obstructionC(a); assert.ok(c < prev); prev = c; }
  near(obstructionC(90, { obstructionRatio: 0 }), 0, 1e-9);
  near(obstructionC(90), 0.1 * obstructionC(0), 1e-9);
  const p = { windowArea: 3, totalArea: 90, meanReflectance: 0.5, rfw: 0.3, rcw: 0.6, tau: 0.8 };
  const r = splitFluxIRC(p);
  near(r.irc, (0.8 * 3 * (r.C * 0.3 + 5 * 0.6)) / (90 * 0.5), 1e-12);
  // C elle verilebilir (ör. kullanıcının BRE çizelgesinden)
  near(splitFluxIRC({ ...p, C: 39 }).irc, (0.8 * 3 * (39 * 0.3 + 5 * 0.6)) / 45, 1e-12);
  assert.throws(() => splitFluxIRC({ ...p, totalArea: 2 }), (e) => e.code === 'df/areas');
  assert.throws(() => splitFluxIRC({ ...p, rfw: undefined }), (e) => e.code === 'df/reflectance');
  assert.throws(() => splitFluxIRC({ ...p, meanReflectance: 1 }), (e) => e.code === 'df/range01');
});

test('ortalama DF (Littlefair): k·W·θ/(A·(1 − R²)); θ = 90 − engel açısı', () => {
  const p = { windowArea: 3, totalArea: 90, meanReflectance: 0.5, tau: 0.7 };
  near(averageDF(p), (0.7 * 3 * 90) / (90 * 0.75), 1e-12);
  near(averageDF({ ...p, obstructionAngle: 30 }), (0.7 * 3 * 60) / (90 * 0.75), 1e-12);
  near(averageDF({ ...p, theta: 45 }), (0.7 * 3 * 45) / (90 * 0.75), 1e-12);
  assert.equal(averageDF({ ...p, tau: 0 }), 0);
});

test('ortalama DF formülü nokta ortalamasıyla uyumlu', () => {
  // (1) Littlefair θ terimi = pencereye gelen düşey aydınlık düzeyi: θ/2 ≈ C + G. Pencere düzleminde NOKTA tümleviyle
  //     hesaplanan düşey gök bileşeni + zemin payı, θ = 90°'de %1 içinde 45'e eşittir.
  const vscWin = skyComponent([0, 1e-3, 1.5], [0, -1, 0], [{ polygon: rect(-BIG, BIG, 0, 0.9, BIG) }]).sc;
  near((vscWin + groundG()) / 45, 1, 0.01, 'θ/2 ≈ C + G');
  // (2) Nokta yönteminde akı korunur: yatay açıklıktan giren akı, altındaki düzlemdeki noktaların SC tümlevine eşit.
  //     (pencere 1×1 m, 1 m yüksekte; düzlem 30 m × 30 m, 0,5 m ızgara; sınır dışı kayıp ≈ %0,3)
  const win = [{ polygon: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] }];
  const g = gridPoints({ x0: -14.5, y0: -14.5, x1: 15.5, y1: 15.5, z: 0, spacing: 0.5 });
  const res = dfGrid({ points: g.points, windows: win });
  const flux = res.sc.reduce((s, v) => s + v, 0) * g.spacing[0] * g.spacing[1] / 100;
  near(flux, 1, 0.01, 'akı korunumu');
  // (3) Kutu odada ızgara ortalaması (SC + ERC + IRC, 0,5 m kenar şeridi dışarıda) / Littlefair ortalaması. Yöntem
  //     farkı nedeniyle 1'den büyüktür (Littlefair deneysel bağıntısı pencere yakınındaki yüksek nokta değerlerini
  //     düzleştirir; belge: docs/features/daylight-df.md "Yöntem farkları"). Gerileme için ölçülen değerin ±%10'una
  //     sabitlenir: IRC ya da averageDF'deki sistematik bir hata bu bandı aşar.
  for (const [room, want] of [
    [{ width: 4, depth: 6, height: 2.8, windows: [{ wall: 'south', u0: 0.8, u1: 3.2, z0: 0.9, z1: 2.4 }] }, 1.289],
    [{ width: 6, depth: 8, height: 3, windows: [{ wall: 'south', u0: 0.5, u1: 5.5, z0: 0.8, z1: 2.6 }] }, 1.088],
    [{ width: 3, depth: 5, height: 2.7, windows: [{ wall: 'north', u0: 1, u1: 2, z0: 1, z1: 2.2, tau: 0.7 }] }, 1.486],
  ]) {
    const R = roomDF(room, { border: 0.5, spacing: 0.5 });
    const ratio = R.stats.mean / R.averageDF;
    near(ratio / want, 1, 0.1, `oran ${ratio}`);
  }
  // (4) roomDF'nin IRC ve ortalama DF'si elle hesaplanan değerlerle: 4×5×3 m oda, güney duvarında 2×1,2 m açıklık
  //     (u 1…3, z 0,9…2,1), varsayılan ρ: zemin 0,2, duvar 0,5, tavan 0,7, cam 0,1; τ = k = 1.
  //     A = 2·20 + 2·9·3 = 94; R = (20·0,2 + 20·0,7 + 51,6·0,5 + 2,4·0,1)/94 = 44,04/94;
  //     orta yükseklik 1,5 m, pencere duvarı dışı çevre 4 + 2·5 = 14 → alt/üst duvar 21 m²;
  //     R_fw = (4 + 10,5)/41, R_cw = (14 + 10,5)/41; C = VSC(0) + 0 (engelsiz), G = 50·0,1 = 5.
  {
    const R = roomDF({ width: 4, depth: 5, height: 3, windows: [{ wall: 'south', u0: 1, u1: 3, z0: 0.9, z1: 2.1 }] }, { spacing: 0.5 });
    const Rm = 44.04 / 94, rfw = 14.5 / 41, rcw = 24.5 / 41, C = verticalSkyComponent(0);
    near(C, 39.6177, 1e-4, 'C engelsiz');
    near(R.irc, (2.4 * (C * rfw + 5 * rcw)) / (94 * (1 - Rm)), 1e-9, 'IRC');
    near(R.irc, 0.8166, 1e-4);
    near(R.averageDF, (2.4 * 90) / (94 * (1 - Rm * Rm)), 1e-9, 'Littlefair');
    near(R.averageDF, 2.9441, 1e-4);
  }
});

// ------------------------------------------------------------------ simetri

test('simetri: ortalanmış pencerede DF ızgarası x\'te aynalı; duvar seçimi döndürmeyle tutarlı', () => {
  const room = { width: 4, depth: 5, height: 2.8, windows: [{ wall: 'south', u0: 1, u1: 3, z0: 0.9, z1: 2.2 }] };
  const R = roomDF(room, { spacing: 0.5 });
  const { nx, ny } = R.grid;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    near(R.df[j * nx + i], R.df[j * nx + (nx - 1 - i)], 1e-6, `(${i},${j})`);
  }
  // aynı oda pencereyi kuzey duvarında taşıyorsa ızgara y'de ters çevrilmiş olur (CIE kapalı gök azimuttan bağımsız)
  const N = roomDF({ ...room, windows: [{ ...room.windows[0], wall: 'north' }] }, { spacing: 0.5 });
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    near(R.df[j * nx + i], N.df[(ny - 1 - j) * nx + (nx - 1 - i)], 1e-6);
  }
  // batı / doğu: genişlik ve derinlik yer değiştirmiş oda
  const Wr = roomDF({ width: 5, depth: 4, height: 2.8, windows: [{ wall: 'west', u0: 1, u1: 3, z0: 0.9, z1: 2.2 }] }, { spacing: 0.5 });
  near(Wr.stats.mean, R.stats.mean, 1e-6);
  near(Wr.averageDF, R.averageDF, 1e-12);
});

// ------------------------------------------------------------------ kutu oda, ızgara, istatistik

test('kutu oda: alanlar, yansıtma ortalamaları, R_fw / R_cw', () => {
  const R = boxRoom({ width: 4, depth: 5, height: 3, rho: { floor: 0.2, wall: 0.5, ceiling: 0.8, glass: 0.1 }, windows: [{ wall: 'south', u0: 1, u1: 3, z0: 1, z1: 2 }] });
  near(R.windowArea, 2, 1e-12);
  near(R.totalArea, 2 * 20 + 2 * 9 * 3, 1e-12);
  near(R.meanReflectance, (20 * 0.2 + 20 * 0.8 + (54 - 2) * 0.5 + 2 * 0.1) / 94, 1e-12);
  near(R.midHeight, 1.5, 1e-12);
  const perim = 4 + 2 * 5;
  near(R.rfw, (20 * 0.2 + perim * 1.5 * 0.5) / (20 + perim * 1.5), 1e-12);
  near(R.rcw, (20 * 0.8 + perim * 1.5 * 0.5) / (20 + perim * 1.5), 1e-12);
  near(polygonArea(R.windows[0].polygon), 2, 1e-12);
  assert.deepEqual(planeNormal(R.windows[0].polygon).map((v) => Math.round(v)), [0, -1, 0].map((v) => Math.round(v)));
  assert.throws(() => boxRoom({ width: 4, depth: 5, height: 3, windows: [{ wall: 'south', u0: 1, u1: 5, z0: 1, z1: 2 }] }), (e) => e.code === 'df/window-rect');
  assert.throws(() => boxRoom({ width: 4, depth: 5, height: 3, windows: [{ wall: 'south', u0: 1, u1: 2, z0: 1, z1: 2 }, { wall: 'east', u0: 1, u1: 2, z0: 1, z1: 2 }] }), (e) => e.code === 'df/one-wall');
  assert.throws(() => boxRoom({ width: 0, depth: 5, height: 3, windows: [] }), (e) => e.code === 'df/room');
});

test('pencerenin normali odadan dışarı bakar (SC > 0 odanın içinde)', () => {
  for (const wall of ['south', 'north', 'west', 'east']) {
    const R = boxRoom({ width: 4, depth: 4, height: 3, windows: [{ wall, u0: 1, u1: 3, z0: 1, z1: 2.5 }] });
    const c = [2, 2, 0.85];
    const n = planeNormal(R.windows[0].polygon);
    const p0 = R.windows[0].polygon[0];
    assert.ok((p0[0] - c[0]) * n[0] + (p0[1] - c[1]) * n[1] > 0, `${wall}: normal dışa`);
    assert.ok(skyComponent(c, [0, 0, 1], R.windows).sc > 0, wall);
  }
});

test('ızgara aralığı ve noktaları', () => {
  near(gridSpacing(10), 1, 1e-12);
  near(gridSpacing(1), 0.2, 1e-12);
  assert.equal(gridSpacing(1e9), 10);
  const g = gridPoints({ x0: 0, y0: 0, x1: 4, y1: 2, z: 0.85, spacing: 1 });
  assert.equal(g.nx, 4); assert.equal(g.ny, 2);
  assert.deepEqual(Array.from(g.points.slice(0, 3)), [0.5, 0.5, 0.85]);
  const b = gridPoints({ x0: 0, y0: 0, x1: 4, y1: 4, border: 0.5, spacing: 1 });
  assert.equal(b.nx, 3);
  near(b.points[0], 0.5 + 0.5, 1e-12);
  assert.throws(() => gridPoints({ x0: 0, y0: 0, x1: 1, y1: 1, border: 0.6 }), (e) => e.code === 'df/room');
});

test('dfStats: ortalama, ortanca, düzgünlük, eşik payları', () => {
  const s = dfStats([1, 2, 3, 4, NaN], { thresholds: [2, 3.5] });
  assert.equal(s.count, 4); near(s.mean, 2.5, 1e-12); near(s.median, 2.5, 1e-12);
  near(s.uniformity, 0.4, 1e-12); near(s.above[2], 0.75, 1e-12); near(s.above[3.5], 0.25, 1e-12);
  assert.equal(dfStats([]).count, 0);
});

// ------------------------------------------------------------------ gök ve doğrulama

test('skyFunction: Eh = 1 ölçekli; karanlık gök hata', () => {
  // kapalı gök: L(zenit) = 9/(7π)
  near(skyFunction().L(0, 0, 1), 9 / (7 * Math.PI), 1e-12);
  near(skyFunction('cie-overcast').L(1, 0, 0) * 3, skyFunction().L(0, 0, 1), 1e-12, '3:1');
  assert.equal(skyFunction().L(0, 0, -0.1), 0);
  near(skyFunction('uniform').L(0, 1, 0), 1 / Math.PI, 1e-12);
  assert.equal(skyFunction({ model: 'perez', epsilon: 2, delta: 0.2, sunAlt: 30, sunAz: 180 }).model, 'perez');
  assert.throws(() => skyFunction({ model: 'perez', dhi: 0, dni: 0, sunAlt: 30, sunAz: 180, doy: 172 }), (e) => e.code === 'df/dark-sky');
});

test('girdi doğrulama: kararlı kodlar ve çevrilmemiş anahtar', () => {
  assert.throws(() => skyComponent([0, 0], [0, 0, 1], null), (e) => e.code === 'df/not-vector' && typeof e.i18nKey === 'string');
  assert.throws(() => skyComponent([0, 0, 0], [0, 0, 0], null), (e) => e.code === 'df/not-vector');
  assert.throws(() => skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: [[0, 1, 0], [1, 1, 0]] }]), (e) => e.code === 'df/window-polygon');
  assert.throws(() => skyComponent([0, 0, 0], [0, 0, 1], [{ polygon: rect(0, 1, 1, 0, 1), tau: 1.5 }]), (e) => e.code === 'df/range01');
  assert.throws(() => skyComponent([0, 0, 0], [0, 0, 1], 'x'), (e) => e.code === 'df/windows');
  assert.throws(() => obstructionC(95), (e) => e.code === 'df/angle');
  assert.throws(() => rectSkyComponentCIE(1, 1, 0), (e) => e.code === 'df/rect');
  const e = dfError('df/x', 'Gün ışığı faktörü: {name} 0 ile 1 arasında olmalı: {value}', { name: 'a', value: '2' });
  assert.equal(e.code, 'df/x'); assert.match(e.message, /a 0 ile 1/);
});

test('küresel üçgenler: yarıküre katı açısı 2π, kırpılmış yarıküre π', () => {
  const sa = (tris) => tris.reduce((s, [a, b, c]) => {
    // L'Huilier yerine Van Oosterom–Strackee
    const num = Math.abs(a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]));
    const d = 1 + (a[0] * b[0] + a[1] * b[1] + a[2] * b[2]) + (b[0] * c[0] + b[1] * c[1] + b[2] * c[2]) + (c[0] * a[0] + c[1] * a[1] + c[2] * a[2]);
    let o = 2 * Math.atan2(num, d); if (o < 0) o += 2 * Math.PI;
    return s + o;
  }, 0);
  near(sa(hemisphereTriangles([0, 0, 1])), 2 * Math.PI, 1e-9);
  near(sa(hemisphereTriangles([0, 1, 0])), Math.PI, 1e-9);
  near(sa(hemisphereTriangles([0, 1, 0], { horizon: false })), 2 * Math.PI, 1e-9);
  // küçük pencere: üçgen sayısı ≥ 2, hepsi birim vektör
  const T = sphericalTriangles([0, 0, 0], [0, 0, 1], rect(0, 1, 2, 0, 1));
  assert.ok(T.length >= 2 && T.every((t) => t.every((v) => Math.abs(Math.hypot(...v) - 1) < 1e-12)));
});

// ------------------------------------------------------------------ işçi protokolü ve istemci

test('işçi işleyicisi: ilerleme, sonuç (aktarılan tipli diziler), hata ve iptal', async () => {
  const out = [];
  const h = createDfHandler((m, tr) => out.push([m, tr]));
  const g = gridPoints({ x0: 0, y0: 0, x1: 4, y1: 4, z: 0.85, spacing: 0.5 });
  await h({ data: { id: 1, cmd: 'grid', points: g.points, windows: [{ polygon: rect(1, 3, 0, 0.9, 2.2) }], irc: 1 } });
  const done = out.find(([m]) => m.type === 'done');
  assert.ok(done);
  assert.equal(done[0].result.count, 64);
  assert.equal(done[1].length, 3);
  near(done[0].result.df[0], done[0].result.sc[0] + 1, 1e-12);
  // senkron dfGrid ile aynı sonuç
  const ref = dfGrid({ points: g.points, windows: [{ polygon: rect(1, 3, 0, 0.9, 2.2) }], irc: 1 });
  near(done[0].result.stats.mean, ref.stats.mean, 1e-12);
  out.length = 0;
  await h({ data: { id: 2, cmd: 'bogus' } });
  assert.equal(out[0][0].type, 'error'); assert.equal(out[0][0].error.code, 'df/command'); assert.equal(typeof out[0][0].error.i18nKey, 'string');
  out.length = 0;
  await h({ data: { id: 3, cmd: 'grid', points: [0, 0, 0], windows: [{ polygon: [[0, 0, 0]] }] } });
  assert.equal(out[0][0].error.code, 'df/window-polygon');
  // iptal: büyük iş, iptal iletisi ilk dilimden sonra işlenir
  out.length = 0;
  const big = gridPoints({ x0: 0, y0: 0, x1: 20, y1: 20, z: 0.85, spacing: 0.1 });
  const p = h({ data: { id: 4, cmd: 'grid', points: big.points, windows: [{ polygon: rect(1, 19, 0, 0.9, 2.2) }] } });
  await h({ data: { id: 4, cmd: 'cancel' } });
  await p;
  const last = out[out.length - 1][0];
  assert.equal(last.type, 'error'); assert.equal(last.error.code, 'df/cancelled');
});

test('istemci: işçi yoksa satır içi; sahte işçiyle protokol; işçi çökerse satır içine düşer', async () => {
  const g = gridPoints({ x0: 0, y0: 0, x1: 2, y1: 2, z: 0.85, spacing: 0.5 });
  const job = { points: g.points, windows: [{ polygon: rect(0.5, 1.5, 0, 0.9, 2) }] };
  const ref = dfGrid(job);
  const C0 = createDfClient({ worker: false });
  assert.equal(C0.mode, 'inline');
  const prog = [];
  const r0 = await C0.grid(job, { onProgress: (p) => prog.push(p) }).promise;
  near(r0.stats.mean, ref.stats.mean, 1e-12);
  assert.ok(prog.length >= 1);
  // sahte işçi: aynı işleyiciyi zaman uyumsuz çalıştırır
  class FakeWorker {
    constructor(url, o) { this.url = url; this.o = o; this.h = createDfHandler((m) => setTimeout(() => this.onmessage?.({ data: m }), 0)); }
    postMessage(m) { setTimeout(() => this.h({ data: structuredClone(m) }), 0); }
    terminate() { this.dead = true; }
  }
  const C1 = createDfClient({ WorkerImpl: FakeWorker });
  assert.equal(C1.mode, 'worker');
  const r1 = await C1.grid(job).promise;
  near(r1.stats.mean, ref.stats.mean, 1e-12);
  // hata iletisi Error'a çevrilir
  await assert.rejects(C1.grid({ points: [0, 0, 0], windows: [{ polygon: [[0, 0, 0]] }] }).promise, (e) => e.code === 'df/window-polygon');
  // çöken işçi → bekleyen işler satır içinde tamamlanır
  class CrashWorker { postMessage() { setTimeout(() => this.onerror?.({ preventDefault() {} }), 0); } terminate() {} }
  const C2 = createDfClient({ WorkerImpl: CrashWorker });
  const r2 = await C2.grid(job).promise;
  near(r2.stats.mean, ref.stats.mean, 1e-12);
  assert.equal(C2.mode, 'inline');
  // satır içinde iptal
  const C3 = createDfClient({ worker: false });
  const j3 = C3.grid(job); j3.cancel();
  await assert.rejects(j3.promise, (e) => e.code === 'df/cancelled');
  // kapatılan istemci yeni iş almaz
  C3.terminate();
  await assert.rejects(C3.grid(job).promise, (e) => e.code === 'df/closed');
  // terminate() satır içi işleri de durdurur (işçisiz ve çöken işçi sonrası): söz reddedilir, iş ilerlemez
  const big = gridPoints({ x0: 0, y0: 0, x1: 20, y1: 20, z: 0.85, spacing: 0.1 });
  const C4 = createDfClient({ worker: false });
  let steps4 = 0;
  const j4 = C4.grid({ points: big.points, windows: job.windows }, { onProgress: () => { steps4++; } });
  await new Promise((r) => setTimeout(r, 5));
  C4.terminate();
  await assert.rejects(j4.promise, (e) => e.code === 'df/closed');
  const at4 = steps4;
  await new Promise((r) => setTimeout(r, 60));
  assert.ok(steps4 <= at4 + 1, `kapatıldıktan sonra ilerledi: ${at4} → ${steps4}`);
  const C5 = createDfClient({ WorkerImpl: CrashWorker });
  const j5 = C5.grid({ points: big.points, windows: job.windows });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(C5.mode, 'inline');
  C5.terminate();
  await assert.rejects(j5.promise, (e) => e.code === 'df/closed');
});

test('iptal ve kapatma hataları çevrilmiş ileti ve i18nKey taşır (satır içi yol)', async () => {
  const g = gridPoints({ x0: 0, y0: 0, x1: 2, y1: 2, z: 0.85, spacing: 0.5 });
  const C = createDfClient({ worker: false });
  const j = C.grid({ points: g.points, windows: [{ polygon: rect(0.5, 1.5, 0, 0.9, 2) }] }); j.cancel();
  await assert.rejects(j.promise, (e) => e.i18nKey === 'Gün ışığı faktörü hesabı iptal edildi' && e.message === t(e.i18nKey) && e.name === 'AbortError');
  C.terminate();
  await assert.rejects(C.grid({ points: g.points, windows: [] }).promise, (e) => e.i18nKey === 'Gün ışığı faktörü hesabı kapatıldı' && e.message === t(e.i18nKey));
});

test('roomDF: sonuç alanları ve eşik payları', () => {
  const R = roomDF({ width: 4, depth: 5, height: 2.8, windows: [{ wall: 'south', u0: 1, u1: 3, z0: 0.9, z1: 2.2, tau: 0.7 }] }, { spacing: 0.5, thresholds: [2] });
  assert.equal(R.df.length, R.grid.nx * R.grid.ny);
  assert.ok(R.irc > 0 && R.averageDF > 0);
  near(R.C, obstructionC(0), 1e-12); near(R.G, 5, 1e-12);
  assert.ok(R.stats.above[2] > 0 && R.stats.above[2] < 1);
  // pencereden uzaklaştıkça DF azalır (orta sütun)
  const { nx, ny } = R.grid, i = Math.floor(nx / 2);
  for (let j = 1; j < ny; j++) assert.ok(R.df[j * nx + i] < R.df[(j - 1) * nx + i]);
});

test('roomDF: obstructionRatio işlev olarak verilebilir (SC/ERC kimliğe göre, IRC sayı/varsayılan)', () => {
  const room = { width: 4, depth: 5, height: 2.8, windows: [{ wall: 'south', u0: 1, u1: 3, z0: 0.9, z1: 2.2 }] };
  // pencerenin önünde (y < 0) 10 m uzakta, 6 m yüksek engel duvarı
  const positions = new Float64Array([-20, -10, 0, 24, -10, 0, 24, -10, 6, -20, -10, 0, 24, -10, 6, -20, -10, 6]);
  const obstructions = { positions, ids: [7, 7] };
  const fn = roomDF(room, { spacing: 0.5, obstructions, obstructionRatio: (id) => (id === 7 ? 0.2 : 0) });
  const num = roomDF(room, { spacing: 0.5, obstructions, obstructionRatio: 0.2 });
  near(fn.stats.mean - fn.irc, num.stats.mean - num.irc, 1e-9, 'SC + ERC aynı');
  near(fn.C, obstructionC(0), 1e-12); // işlevde IRC varsayılan oranla
  const fn2 = roomDF(room, { spacing: 0.5, obstructions, obstructionRatio: () => 0.2, ircObstructionRatio: 0.3, obstructionAngle: 20 });
  near(fn2.C, obstructionC(20, { obstructionRatio: 0.3 }), 1e-12);
});

// ------------------------------------------------------------------ dosya düzeni

test('işçi giriş dosyası yalnız N_ kullanır; df.js hiçbir ağ çağrısı içermez', () => {
  const w = fs.readFileSync(new URL('../src/daylight/df.worker.js', import.meta.url), 'utf8');
  assert.match(w, /createDfHandler/);
  assert.doesNotMatch(w, /\bt\(/);
  const src = fs.readFileSync(new URL('../src/daylight/df.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|WebSocket|egressSend/);
});
