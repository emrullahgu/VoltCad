// Gök kaynaklı radyozite (src/daylight/skyrad.js, Dalga 4 dl-skyrad). Kabul (plan §3.3):
//  • ρ = 0 kutuda skyrad DF, dl-df SC ile ±%1 içinde;
//  • düzgün ρ'lu kutuda BRE ortalama DF ile ±%15 (yöntem farkı docs/features/daylight-radiosity.md'de belgelenir);
//  • enerji dengesi: giren akı = yutulan akı + kaçan akı;
//  • bölüt doğrusallığı: E(a·S1 + b·S2) = a·E(S1) + b·E(S2) ve C·S = doğrudan çözüm;
//  • src/light/radiosity.js değişmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {
  SKYRAD_DEFAULTS, SKYRAD_SURFACES, skyradError, skyradGeometry, skyradPatches, skyradPatchSize, skyradFormFactors, rectFF,
  patchLocator, skyradSkyVector, skyradSolve, skyradCoefficients, applyCoefficients, energyBalance, breAverageDF,
  createSkyradHandler, createSkyradClient, skyradTransferables,
} from '../src/daylight/skyrad.js';
import { roomDF, skyComponent, gridPoints } from '../src/daylight/df.js';
import { reinhartPatches, patchIndex } from '../src/daylight/skypatches.js';
import { ffParallelEqual, ffPerpCommonEdge } from '../src/light/radiosity.js';
import { t } from '../src/i18n.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);
const mean = (a) => Array.from(a).reduce((s, x) => s + x, 0) / a.length;
const RHO0 = { floor: 0, wall: 0, ceiling: 0, glass: 0 };
const uniformRho = (r) => ({ floor: r, wall: r, ceiling: r, glass: r });
const ROOM = { width: 4, depth: 6, height: 3, windows: [{ wall: 'south', u0: 1, u1: 3, z0: 1, z1: 2.2 }] };

// ------------------------------------------------------------------ kabul: ρ = 0 → dl-df SC

test('kabul: ρ = 0 kutuda skyrad DF = dl-df SC (±%1; sürekli gök)', () => {
  const r = skyradSolve({ ...ROOM, rho: RHO0 }, { spacing: 0.5, maxPatches: 120 });
  const d = roomDF(ROOM, { spacing: 0.5 });
  assert.equal(r.count, d.sc.length);
  for (let i = 0; i < r.count; i++) {
    near(r.df[i], d.sc[i], 0.01 * d.sc[i] + 1e-9, `nokta ${i}`);
    assert.equal(r.irc[i], 0);
  }
  near(r.balance.escaped, 0, 1e-15, 'ρ_cam = 0 iken pencere yamasına ışık düşmez');
});

test('kabul: ρ = 0, gök bölütlü (MF4) kipte de SC ile ±%1; dış engelde SC + ERC ile ±%1', () => {
  const r = skyradSolve({ ...ROOM, rho: RHO0 }, { spacing: 0.75, maxPatches: 60, mode: 'patches', mf: 4 });
  const d = roomDF(ROOM, { spacing: 0.75 });
  for (let i = 0; i < r.count; i++) near(r.df[i], d.sc[i], 0.01 * d.sc[i], `MF4 nokta ${i}`);
  // pencerenin önünde 8 m uzakta 5 m yüksek engel duvarı (r = 0,1)
  const positions = new Float64Array([-30, -8, 0, 34, -8, 0, 34, -8, 5, -30, -8, 0, 34, -8, 5, -30, -8, 5]);
  const ro = skyradSolve({ ...ROOM, rho: RHO0 }, { spacing: 0.75, maxPatches: 60, obstructions: { positions } });
  const doo = roomDF(ROOM, { spacing: 0.75, obstructions: { positions } });
  let lower = 0;
  for (let i = 0; i < ro.count; i++) {
    near(ro.df[i], doo.sc[i] + doo.erc[i], 0.01 * (doo.sc[i] + doo.erc[i]), `engelli nokta ${i}`);
    if (ro.df[i] < r.df[i] - 1e-9) lower++;
  }
  assert.ok(lower > 0, 'engel DF\'yi düşürür');
});

// ------------------------------------------------------------------ kabul: düzgün ρ → BRE ortalama DF

test('kabul: düzgün ρ\'lu kutuda çalışma düzlemi ortalaması BRE (Littlefair) ortalama DF ile ±%15', () => {
  // 0,5 m duvar şeridi dışarıda (EN 17037 referans düzlemi kavramı — doğrulanmalı); geniş pencereli derin ofis odaları
  for (const [W, D, H, rho] of [[6, 8, 3, 0.5], [5, 10, 3, 0.5], [6, 8, 3, 0.7]]) {
    const room = { width: W, depth: D, height: H, rho: uniformRho(rho), windows: [{ wall: 'south', u0: 0.5, u1: W - 0.5, z0: 0.9, z1: H - 0.3 }] };
    const r = skyradSolve(room, { spacing: 0.5, border: 0.5, maxPatches: 300 });
    const bre = r.breAverageDF;
    near(bre, breAverageDF(skyradGeometry(room)), 1e-12);
    const ratio = r.stats.mean / bre;
    assert.ok(ratio > 0.85 && ratio < 1.15, `${W}×${D}×${H} ρ=${rho}: skyrad/BRE = ${ratio.toFixed(3)}`);
  }
});

test('integral küre denetimi: düzgün ρ\'da yüzey ortalaması Φ_giren / (A·(1 − ρ))', () => {
  for (const rho of [0.3, 0.6, 0.85]) {
    const room = { ...ROOM, rho: uniformRho(rho) };
    const r = skyradSolve(room, { spacing: 1, maxPatches: 200 });
    let sA = 0, sE = 0;
    for (let i = 0; i < r.patches.count; i++) { sA += r.patches.area[i]; sE += r.patches.area[i] * r.patches.E[i]; }
    near(sE / sA, r.balance.in / (r.totalArea * (1 - rho)), 1e-10 * r.balance.in, `ρ=${rho}`);
  }
});

// ------------------------------------------------------------------ kabul: enerji dengesi

test('kabul: enerji dengesi — giren akı = yutulan akı + kaçan akı (çok pencere, çatı penceresi, engel, bölütlü gök)', () => {
  const positions = new Float64Array([-30, -6, 0, 34, -6, 0, 34, -6, 4, -30, -6, 0, 34, -6, 4, -30, -6, 4]);
  const cases = [
    [ROOM, {}],
    [{ ...ROOM, rho: { floor: 0.3, wall: 0.6, ceiling: 0.8, glass: 0.15, east: 0.2 } }, { groundReflectance: 0.3 }],
    [{ width: 5, depth: 4, height: 2.7, windows: [{ wall: 'south', u0: 0.5, u1: 2, z0: 0.8, z1: 2.1 }, { wall: 'east', u0: 1, u1: 3, z0: 1, z1: 2 }, { wall: 'ceiling', u0: 2, u1: 3, v0: 1.5, v1: 2.5, tau: 0.6 }] }, { obstructions: { positions } }],
    [ROOM, { mode: 'patches', mf: 2, sky: { model: 'cie', type: 12, sunAlt: 35, sunAz: 200 } }],
  ];
  for (const [room, o] of cases) {
    const r = skyradSolve(room, { spacing: 1, maxPatches: 160, ...o });
    const b = r.balance;
    assert.ok(b.in > 0 && b.absorbed > 0);
    near(b.in, b.absorbed + b.escaped, 1e-12 * b.in, 'denge');
    assert.ok(Math.abs(b.rel) < 1e-12);
    assert.ok(r.enclosureError < 1e-6, `kapalılık sapması ${r.enclosureError}`);
    // bağımsız denetim (engelsiz durumlar): pencereden giren akı (dış yüz tümlevi) = Σ A·E_dir (karşılıklılık)
    if (!o.obstructions) assert.ok(Math.abs(r.windowFluxError) < 0.02, `pencere akısı farkı ${r.windowFluxError}`);
  }
  // camın yansıttığı ışığın kalanı kaçar
  const r2 = skyradSolve(ROOM, { spacing: 1, maxPatches: 120 });
  assert.ok(r2.balance.escaped > 0 && r2.balance.escaped < r2.balance.in);
  // energyBalance doğrudan da kullanılabilir
  const P = { count: 2, area: Float64Array.of(1, 2), rho: Float64Array.of(0.5, 0.1), win: Int32Array.of(-1, 0) };
  const e = energyBalance(P, Float64Array.of(1, 0), Float64Array.of(2, 1));
  near(e.in, 1, 0); near(e.absorbed, 1, 1e-15); near(e.escaped, 1.8, 1e-15);
});

// ------------------------------------------------------------------ kabul: bölüt doğrusallığı ve katsayılar

test('kabul: bölüt doğrusallığı — E(a·S1 + b·S2) = a·E(S1) + b·E(S2); C·S = doğrudan çözüm (makine hassasiyeti)', () => {
  const room = { width: 3, depth: 4, height: 2.8, windows: [{ wall: 'south', u0: 0.5, u1: 2.5, z0: 0.9, z1: 2.2 }, { wall: 'ceiling', u0: 1, u1: 2, v0: 2.5, v1: 3.5 }] };
  const o = { spacing: 0.75, mode: 'patches', mf: 1, maxPatches: 120 };
  const pt = reinhartPatches(1, { ground: true });
  const S1 = skyradSkyVector(pt, { sky: 'cie-overcast' });
  const S2 = skyradSkyVector(pt, { sky: { model: 'cie', type: 12, sunAlt: 40, sunAz: 180 } });
  assert.equal(S1.length, pt.count);
  const mix = S1.map((v, i) => 2 * v + 0.5 * S2[i]);
  const r1 = skyradSolve(room, { ...o, skyVector: S1 }), r2 = skyradSolve(room, { ...o, skyVector: S2 }), r12 = skyradSolve(room, { ...o, skyVector: mix });
  for (let i = 0; i < r1.count; i++) near(r12.df[i], 2 * r1.df[i] + 0.5 * r2.df[i], 1e-12 * r12.df[i], `doğrusallık ${i}`);
  // tek parça (birim) gökler toplamı
  const C = skyradCoefficients(room, o);
  assert.equal(C.count, r1.count); assert.equal(C.patchCount, pt.count); assert.equal(C.groundIndex, pt.count - 1);
  for (const S of [S1, S2, mix]) {
    const a = applyCoefficients(C, S);
    const r = skyradSolve(room, { ...o, skyVector: S });
    for (let i = 0; i < r.count; i++) near(a.df[i], r.df[i], 1e-12 * r.df[i], `C·S ${i}`);
  }
  // birim parça sütunu = tek parçalı gökle çözüm
  const k = 120;
  const e = new Float64Array(pt.count); e[k] = 1;
  const rk = skyradSolve(room, { ...o, skyVector: e });
  for (let i = 0; i < rk.count; i++) near(100 * C.coef[i * C.patchCount + k], rk.df[i], 1e-12 + 1e-12 * rk.df[i]);
  // katsayılar negatif değil; yatay noktada zemin parçasının doğrudan katsayısı 0, iç yansımayla > 0
  assert.ok(C.coef.every((v) => v >= 0));
  for (let i = 0; i < C.count; i++) assert.equal(C.direct[i * C.patchCount + C.groundIndex], 0);
  assert.ok(C.coef[C.groundIndex] > 0);
  assert.throws(() => applyCoefficients(C, [1, 2]), (err) => err.code === 'skyrad/sky-vector');
  assert.throws(() => skyradSolve(room, { ...o, skyVector: [1, 2, 3] }), (err) => err.code === 'skyrad/sky-vector');
});

test('sürekli ve bölütlü (MF4) gök aynı ortalamayı verir (±%1); τ çarpanı DF\'yi doğrusal ölçekler', () => {
  const room = { ...ROOM, rho: uniformRho(0.5) };
  const c = skyradSolve(room, { spacing: 1, maxPatches: 80 });
  const p = skyradSolve(room, { spacing: 1, maxPatches: 80, mode: 'patches', mf: 4 });
  near(p.stats.mean, c.stats.mean, 0.01 * c.stats.mean);
  const t7 = skyradSolve({ ...room, windows: [{ ...room.windows[0], tau: 0.7 }] }, { spacing: 1, maxPatches: 80 });
  for (let i = 0; i < c.count; i++) near(t7.df[i], 0.7 * c.df[i], 1e-12 * c.df[i]);
});

test('simetri: ortalanmış pencerede DF x = W/2\'ye göre simetrik; derinlikle azalır', () => {
  const r = skyradSolve({ ...ROOM, rho: uniformRho(0.5) }, { spacing: 0.5, maxPatches: 200 });
  const g = gridPoints({ x0: 0, y0: 0, x1: 4, y1: 6, spacing: 0.5 });
  const { nx, ny } = g;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) near(r.df[j * nx + i], r.df[j * nx + (nx - 1 - i)], 1e-6 * r.df[j * nx + i], `(${i},${j})`);
  const ic = Math.floor(nx / 2);
  // arka duvara bitişik son sıra hariç (doğrudan aydınlanan arka duvarın yansıması orada IRC'yi yeniden artırır)
  for (let j = 1; j < ny - 1; j++) assert.ok(r.df[j * nx + ic] < r.df[(j - 1) * nx + ic], `sıra ${j}`);
  // iç yansıma her noktada pozitif ve arka bölümde payı büyür
  assert.ok(r.irc.every((v) => v > 0));
  assert.ok(r.irc[(ny - 1) * nx + ic] / r.df[(ny - 1) * nx + ic] > r.irc[ic] / r.df[ic]);
});

// ------------------------------------------------------------------ biçim çarpanları ve yamalar

test('biçim çarpanları: Howell C-11 / C-14 kapalı biçimleri, karşılıklılık, kapalı kutuda Σ F = 1', () => {
  const geom = skyradGeometry({ width: 2, depth: 3, height: 2.5, windows: [{ wall: 'north', u0: 0.5, u1: 1.5, z0: 1, z1: 2 }] });
  const S = Object.fromEntries(geom.surfaces.map((s) => [s.name, s]));
  const whole = (name) => { const s = S[name]; return { S: s, u0: s.u0, u1: s.u1, v0: s.v0, v1: s.v1 }; };
  near(rectFF(whole('floor'), whole('ceiling')), ffParallelEqual(2, 3, 2.5), 1e-12, 'taban → tavan');
  near(rectFF(whole('floor'), whole('south')), ffPerpCommonEdge(3, 2.5, 2), 1e-9, 'taban → güney duvarı');
  near(rectFF(whole('west'), whole('floor')), ffPerpCommonEdge(2.5, 2, 3), 1e-9, 'batı duvarı → taban');
  assert.equal(rectFF(whole('floor'), whole('floor')), 0);
  const P = skyradPatches(geom, { maxSize: 0.5 });
  const { F, enclosureError } = skyradFormFactors(P);
  assert.ok(enclosureError < 1e-9, `kapalılık ${enclosureError}`);
  const n = P.count;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = 0; j < n; j++) s += F[i * n + j];
    near(s, 1, 1e-12);
  }
  for (let i = 0; i < n; i += 7) for (let j = 0; j < n; j += 5) near(P.area[i] * F[i * n + j], P.area[j] * F[j * n + i], 1e-9 * (P.area[i] + P.area[j]), `karşılıklılık ${i},${j}`);
});

test('yamalar pencere kenarlarına hizalı; yama sayısı sınırı; pencere yamaları cam yansıtmasını taşır', () => {
  const geom = skyradGeometry({ ...ROOM, rho: { glass: 0.12 } });
  const P = skyradPatches(geom, { maxPatches: 300 });
  assert.ok(P.count <= 300 && P.count > 50);
  near(P.size, skyradPatchSize(geom, { maxPatches: 300 }), 0);
  let aw = 0, atot = 0;
  for (let i = 0; i < P.count; i++) {
    atot += P.area[i];
    if (P.win[i] >= 0) { aw += P.area[i]; near(P.rho[i], 0.12, 0); assert.equal(SKYRAD_SURFACES[P.surface[i]], 'south'); }
  }
  near(aw, 2 * 1.2, 1e-12, 'pencere alanı tam yamalanır');
  near(atot, geom.totalArea, 1e-9);
  assert.equal(skyradPatches(geom, { maxSize: 1 }).size, 1);
});

test('gök parçası bulucu skypatches.patchIndex ile aynı (MF1, MF3) ve zemini ayırır', () => {
  for (const mf of [1, 3]) {
    const pt = reinhartPatches(mf, { ground: true });
    const loc = patchLocator(pt);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let k = 0; k < 2000; k++) {
      const alt = rnd() * 89.9, az = rnd() * 360;
      const z = Math.sin(alt * Math.PI / 180), c = Math.cos(alt * Math.PI / 180);
      const x = c * Math.sin(az * Math.PI / 180), y = c * Math.cos(az * Math.PI / 180);
      assert.equal(loc(x, y, z), patchIndex(Math.asin(z) * 180 / Math.PI, ((Math.atan2(x, y) * 180 / Math.PI) + 360) % 360, pt), `MF${mf} alt ${alt} az ${az}`);
    }
    assert.equal(loc(0, 1, -0.2), pt.groundIndex);
    assert.equal(loc(0, 0, 1), pt.skyCount - 1);
  }
});

// ------------------------------------------------------------------ doğrulama hataları

test('geçersiz girdiler kararlı kodlu, çevrilmiş hata verir', () => {
  const bad = [
    [{ width: 0, depth: 1, height: 1, windows: [] }, 'skyrad/room'],
    [{ width: 1, depth: 1, height: 1, windows: [] }, 'skyrad/windows'],
    [{ width: 2, depth: 2, height: 2, windows: [{ wall: 'floor', u0: 0, u1: 1, v0: 0, v1: 1 }] }, 'skyrad/window-wall'],
    [{ width: 2, depth: 2, height: 2, windows: [{ wall: 'south', u0: 0, u1: 3, z0: 0.5, z1: 1 }] }, 'skyrad/window-rect'],
    [{ width: 2, depth: 2, height: 2, windows: [{ wall: 'south', u0: 0, u1: 1, z0: 0.5, z1: 1.5 }, { wall: 'south', u0: 0.5, u1: 1.5, z0: 1, z1: 1.8 }] }, 'skyrad/window-overlap'],
    [{ width: 2, depth: 2, height: 2, rho: { wall: 1 }, windows: [{ wall: 'south', u0: 0, u1: 1, z0: 0.5, z1: 1.5 }] }, 'skyrad/range01'],
    [{ width: 2, depth: 2, height: 2, windows: [{ wall: 'south', u0: 0, u1: 1, z0: 0.5, z1: 1.5, tau: 1.2 }] }, 'skyrad/range01'],
  ];
  for (const [room, code] of bad) {
    assert.throws(() => skyradGeometry(room), (e) => e.code === code && typeof e.i18nKey === 'string' && e.message === t(e.i18nKey, e.i18nParams), code);
  }
  assert.throws(() => skyradSolve(ROOM, { mode: 'bogus' }), (e) => e.code === 'skyrad/mode');
  assert.throws(() => skyradSolve(ROOM, { points: [1, 1, 5] }), (e) => e.code === 'skyrad/point-outside');
  assert.throws(() => skyradSolve(ROOM, { points: [1, 1] }), (e) => e.code === 'skyrad/points');
  assert.throws(() => skyradSolve(ROOM, { normal: [0, 0, 0] }), (e) => e.code === 'skyrad/not-vector');
  assert.equal(skyradError('x', 'Gök radyozitesi hesabı başarısız').code, 'x');
  // birbirine değen (çakışmayan) pencereler kabul edilir
  assert.equal(skyradGeometry({ width: 2, depth: 2, height: 2, windows: [{ wall: 'south', u0: 0, u1: 1, z0: 0.5, z1: 1.5 }, { wall: 'south', u0: 1, u1: 2, z0: 0.5, z1: 1.5 }] }).windows.length, 2);
});

test('düşey alıcı normali: pencereye bakan nokta, zeminsiz skyComponent ile aynı; dış zemin ek ışık verir (ρ = 0)', () => {
  // karşı (kuzey) duvara yakın, pencereye (güneye) bakan düşey noktalar; denizlik (1 m) altındaki yönlerde dış zemin görülür
  const pts = [2, 5.9, 1.5, 1, 5.5, 1.2];
  const r = skyradSolve({ ...ROOM, rho: RHO0 }, { points: pts, normal: [0, -1, 0], maxPatches: 60, groundReflectance: 0 });
  const rg = skyradSolve({ ...ROOM, rho: RHO0 }, { points: pts, normal: [0, -1, 0], maxPatches: 60, groundReflectance: 0.2 });
  const geom = skyradGeometry(ROOM);
  for (let i = 0; i < 2; i++) {
    const sc = skyComponent(pts.slice(3 * i, 3 * i + 3), [0, -1, 0], [{ polygon: geom.windows[0].polygon }]).sc;
    near(r.df[i], sc, 1e-9 * sc + 1e-12);
    assert.ok(rg.df[i] > r.df[i]);
  }
});

// ------------------------------------------------------------------ işçi ve istemci

test('işçi işleyicisi: çözüm, katsayı, hata ve iptal iletileri', async () => {
  const out = [];
  const h = createSkyradHandler((m, tr) => out.push([m, tr]));
  const o = { spacing: 1, maxPatches: 60 };
  await h({ data: { id: 1, cmd: 'solve', room: ROOM, opts: o } });
  const done = out.map((x) => x[0]).filter((m) => m.type === 'done');
  assert.equal(done.length, 1);
  const ref = skyradSolve(ROOM, o);
  near(done[0].result.stats.mean, ref.stats.mean, 1e-12);
  assert.ok(out.find((x) => x[0].type === 'done')[1].length > 0, 'tipli diziler aktarılır');
  out.length = 0;
  await h({ data: { id: 2, cmd: 'coefficients', room: ROOM, opts: { ...o, mf: 1 } } });
  assert.equal(out.at(-1)[0].type, 'done'); assert.equal(out.at(-1)[0].result.patchCount, 146);
  out.length = 0;
  await h({ data: { id: 3, cmd: 'bogus', room: ROOM } });
  assert.equal(out[0][0].type, 'error'); assert.equal(out[0][0].error.code, 'skyrad/command'); assert.equal(typeof out[0][0].error.i18nKey, 'string');
  out.length = 0;
  await h({ data: { id: 4, cmd: 'solve', room: { width: -1 } } });
  assert.equal(out[0][0].error.code, 'skyrad/room');
  out.length = 0;
  const p = h({ data: { id: 5, cmd: 'solve', room: ROOM, opts: { maxPatches: 600, spacing: 0.25 } } });
  await h({ data: { id: 5, cmd: 'cancel' } });
  await p;
  const last = out.at(-1)[0];
  assert.equal(last.type, 'error'); assert.equal(last.error.code, 'skyrad/cancelled');
  assert.deepEqual(skyradTransferables({ a: new Float64Array(2), b: { c: new Int32Array(1) }, d: [1] }).length, 2);
});

test('istemci: işçisiz satır içi; sahte işçiyle protokol; çöken işçi satır içine düşer; iptal ve kapatma', async () => {
  const o = { spacing: 1, maxPatches: 60 };
  const ref = skyradSolve(ROOM, o);
  const C0 = createSkyradClient({ worker: false });
  assert.equal(C0.mode, 'inline');
  const prog = [];
  const r0 = await C0.solve(ROOM, o, { onProgress: (p) => prog.push(p) }).promise;
  near(r0.stats.mean, ref.stats.mean, 1e-12);
  assert.ok(prog.length >= 1 && prog.every((p) => typeof p.stage === 'string'));
  class FakeWorker {
    constructor(url, opt) { this.url = url; this.opt = opt; this.h = createSkyradHandler((m) => setTimeout(() => this.onmessage?.({ data: m }), 0)); }
    postMessage(m) { setTimeout(() => this.h({ data: structuredClone(m) }), 0); }
    terminate() { this.dead = true; }
  }
  const C1 = createSkyradClient({ WorkerImpl: FakeWorker });
  assert.equal(C1.mode, 'worker');
  near((await C1.solve(ROOM, o).promise).stats.mean, ref.stats.mean, 1e-12);
  const cf = await C1.coefficients(ROOM, { ...o, mf: 1 }).promise;
  assert.equal(cf.patchCount, 146);
  await assert.rejects(C1.solve({ width: 1 }, o).promise, (e) => e.code === 'skyrad/room' && e.message === t(e.i18nKey, e.i18nParams));
  class CrashWorker { postMessage() { setTimeout(() => this.onerror?.({ preventDefault() {} }), 0); } terminate() {} }
  const C2 = createSkyradClient({ WorkerImpl: CrashWorker });
  near((await C2.solve(ROOM, o).promise).stats.mean, ref.stats.mean, 1e-12);
  assert.equal(C2.mode, 'inline');
  const C3 = createSkyradClient({ worker: false });
  const j3 = C3.solve(ROOM, o); j3.cancel();
  await assert.rejects(j3.promise, (e) => e.code === 'skyrad/cancelled' && e.name === 'AbortError' && e.message === t(e.i18nKey));
  const j3b = C3.solve(ROOM, { maxPatches: 600, spacing: 0.25 });
  await new Promise((r) => setTimeout(r, 5));
  C3.terminate();
  await assert.rejects(j3b.promise, (e) => e.code === 'skyrad/closed');
  await assert.rejects(C3.solve(ROOM, o).promise, (e) => e.code === 'skyrad/closed');
});

// ------------------------------------------------------------------ dosya düzeni

test('kabul: src/light/radiosity.js değişmez (dalga-4 içeriğinin SHA-256 özeti, satır sonları LF)', () => {
  const src = fs.readFileSync(new URL('../src/light/radiosity.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(crypto.createHash('sha256').update(src).digest('hex'), '65dd3eedfac928851bd2165e790d04f55410b22e86c6c5e7c6127751ae480b66');
});

test('işçi giriş dosyası çeviri çağrısı içermez; skyrad.js ağ çağrısı içermez; varsayılanlar donuk', () => {
  const w = fs.readFileSync(new URL('../src/daylight/skyrad.worker.js', import.meta.url), 'utf8');
  assert.match(w, /createSkyradHandler/);
  assert.doesNotMatch(w, /\bt\(/);
  const src = fs.readFileSync(new URL('../src/daylight/skyrad.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /\bfetch\(|XMLHttpRequest|WebSocket|egressSend/);
  assert.ok(Object.isFrozen(SKYRAD_DEFAULTS) && Object.isFrozen(SKYRAD_DEFAULTS.rho));
});
