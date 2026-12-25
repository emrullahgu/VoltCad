// IEC 60287 OG kablo akım taşıma kapasitesi (src/mvcable/iec60287.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  rateCable, currentFromLosses, skinF, skinProximity, conductorRdc, dielectricLoss, sheathLoss, t4Ground, layerT, geometry,
  conductorTemperature, neherMcGrath, mvTableGuard, cableVoltage, validateCable, cablePositions, mutualF,
} from '../src/mvcable/iec60287.js';
import SAMPLES from '../data/mvcable/ornek-kablolar-kurgusal.json' with { type: 'json' };

const near = (a, b, tolPct, msg) => assert.ok(Math.abs(a / b - 1) <= tolPct / 100, `${msg}: ${a} ≠ ${b} (±%${tolPct})`);
const C240 = { cores: 1, mat: 'Cu', S: 240, dc: 18.4, R20: 0.0754, ks: 1, kp: 1, ins: 'XLPE', ti: 6.9, screen: { mat: 'Cu', type: 'wire', A: 25, t: 0.8 }, t3: 2.5, jacket: 'PE', U0: 12, U: 20 };
const BURIED = { install: 'ground', formation: 'trefoil', bonding: 'both', L: 1.0, rhoSoil: 1.0, theta0: 20 };

test('literatür örneği (basit d.a. örneği, girdiler testte): R = 0,387 mΩ/m, ΣT = 8,38 K·m/W, Δθ = 65 K → ≈ 142 A (±%3)', () => {
  // Yayımlanmış öğretici örnek: 50 mm² Cu XLPE, yalıtım 5,88 + toprak 2,5 K·m/W, 90 °C / 25 °C
  const I = currentFromLosses({ dTheta: 65, R: 0.387e-3, T1: 5.88, T4: 2.5, n: 1 });
  near(I, 142, 3, 'I');
  // dielektrik kayıp ve λ1 akımı düşürür
  assert.ok(currentFromLosses({ dTheta: 65, R: 0.387e-3, T1: 5.88, T4: 2.5, Wd: 0.5 }) < I);
  assert.ok(currentFromLosses({ dTheta: 65, R: 0.387e-3, T1: 5.88, T4: 2.5, lambda1: 0.2 }) < I);
  assert.equal(currentFromLosses({ dTheta: -1, R: 1e-4, T1: 1 }), 0);
});

test('literatür örneği (elle türetilmiş IEC 60287 hesabı, 12/20 kV 1x240 Cu, üçgen, 1 m, ρ = 1): ara değerler ve I (±%3)', () => {
  // Bağımsız el hesabı — modül kodu kullanılmadan, IEC 60287-1-1 / -2-1 bağıntılarıyla adım adım
  const f = 50, w = 2 * Math.PI * f;
  const Rdc = 0.0754e-3 * (1 + 0.00393 * (90 - 20));
  const xs4 = (8 * Math.PI * f / Rdc * 1e-7) ** 2;
  const ys = xs4 / (192 + 0.8 * xs4);
  const Di = 18.4 + 2 * 6.9, Dsc = Di + 1.6, d = Di + 0.8, De = Dsc + 5.0; // 38,8 mm
  const s = De; // bitişik üçgen
  const Fp = ys, r = 18.4 / s;
  const yp = Fp * r * r * (0.312 * r * r + 1.18 / (Fp + 0.27));
  const R = Rdc * (1 + ys + yp);
  const Rs = (1.7241e-8 / 25e-6); // 20 °C'de (θs yinelemesiz ilk yaklaşım için aşağıda düzeltilir)
  const X = 2 * w * 1e-7 * Math.log(2 * s / d);
  const T1 = 3.5 / (2 * Math.PI) * Math.log(1 + 2 * 6.9 / 18.4);
  const T3 = 1.6 * 3.5 / (2 * Math.PI) * Math.log(1 + 2 * 2.5 / Dsc); // toprakta bitişik üçgen: dış kılıf × 1,6
  const u = 2 * 1000 / De;
  const T4 = 1.5 / Math.PI * 1.0 * (Math.log(2 * u) - 0.630);
  // θs yinelemesi (elle 3 adım)
  let thS = 80, I = 0, l1 = 0;
  for (let k = 0; k < 20; k++) {
    const RsT = Rs * (1 + 0.00393 * (thS - 20));
    l1 = (RsT / R) / (1 + (RsT / X) ** 2);
    I = Math.sqrt(70 / (R * T1 + R * (1 + l1) * (T3 + T4)));
    thS = 90 - I * I * R * T1;
  }
  const res = rateCable(C240, BURIED);
  assert.ok(res.ok, res.errors?.join());
  near(res.Rdc, Rdc, 0.1, 'R′'); near(res.ys, ys, 0.5, 'ys'); near(res.yp, yp, 0.5, 'yp'); near(res.R, R, 0.1, 'R');
  near(res.T1, T1, 0.5, 'T1'); near(res.T3, T3, 0.5, 'T3'); near(res.T4, T4, 0.5, 'T4');
  near(res.lambda1, l1, 1, 'λ1');
  near(res.I, I, 3, 'I');
  // büyüklük sırası: tipik katalog değerleri (≈ 500–600 A) aralığında
  assert.ok(res.I > 480 && res.I < 620, `I = ${res.I}`);
  assert.equal(res.Wd, 0, 'U0 = 12 kV < 127 kV: XLPE dielektrik kaybı ihmal');
  assert.ok(res.WdCalc > 0 && res.WdCalc < 0.1);
  // enerji dengesi: θs ve yüzey sıcaklığı
  near(res.thetaS, 90 - (res.Wc) * res.T1, 0.01, 'θs');
});

test('deri etkisi F(x): parçalı ifadeler süreklidir; yakınlık yp aralıkla azalır', () => {
  assert.ok(Math.abs(skinF(2.8) - skinF(2.8000001)) < 0.01);
  assert.ok(Math.abs(skinF(3.8) - skinF(3.8000001)) < 0.01);
  assert.equal(skinF(0), 0);
  const Rp = conductorRdc({ S: 240, mat: 'Cu', R20: 0.0754, theta: 90 });
  const a = skinProximity({ Rp, dc: 18.4, s: 40 }), b = skinProximity({ Rp, dc: 18.4, s: 80 });
  assert.ok(a.yp > b.yp && b.yp > 0);
  assert.equal(skinProximity({ Rp, dc: 18.4, s: 40, proximity: false }).yp, 0);
  // R20 verilmezse ρ/S
  near(conductorRdc({ S: 100, mat: 'Cu', theta: 20 }), 1.7241e-8 / 100e-6, 1e-6, 'ρ/S');
  near(conductorRdc({ S: 100, mat: 'Al', theta: 20 }), 2.8264e-8 / 100e-6, 1e-6, 'Al');
});

test('dielektrik kayıp Wd = ωCU0²tanδ ve kapasite', () => {
  const r = dielectricLoss({ U0: 76, eps: 2.5, tand: 0.001, Di: 60, dc: 30 });
  const C = 2.5 / (18 * Math.log(2)) * 1e-9;
  near(r.C, C, 1e-6, 'C');
  near(r.Wd, 2 * Math.PI * 50 * C * 76000 ** 2 * 0.001, 1e-6, 'Wd');
  assert.equal(dielectricLoss({ U0: 10, Di: 10, dc: 12 }).Wd, 0);
  // wd: 'on' kaybı dahil eder ve akımı düşürür
  const on = rateCable(C240, { ...BURIED, wd: 'on' }), off = rateCable(C240, BURIED);
  assert.ok(on.Wd > 0 && on.I < off.I);
});

test('ekran kaybı: tek noktadan bağlı → λ1′ = 0; düz dizilişte dış kablo en kayıplı; boru kılıfta girdap kaybı', () => {
  const R = 9.78e-5, Rs = 8e-4;
  const tre = sheathLoss({ R, Rs, d: 33, s: 38.8, formation: 'trefoil', bonding: 'both' });
  const X = 2 * 2 * Math.PI * 50 * 1e-7 * Math.log(2 * 38.8 / 33);
  near(tre.l1, (Rs / R) / (1 + (Rs / X) ** 2), 1e-6, 'λ1′ üçgen');
  const flat = sheathLoss({ R, Rs, d: 33, s: 38.8, formation: 'flat', bonding: 'both' });
  assert.ok(flat.cases.lead > flat.cases.mid && flat.l1 >= flat.cases.lead && flat.l1 > tre.l1);
  assert.equal(sheathLoss({ R, Rs, d: 33, s: 38.8, formation: 'trefoil', bonding: 'single' }).l1, 0);
  const tube = sheathLoss({ R, Rs: 5e-5, d: 80, s: 100, formation: 'trefoil', bonding: 'single', tube: true, ts: 2, Ds: 82, rhoS: 2.84e-8 });
  assert.ok(tube.l1pp > 0 && tube.l1p === 0);
  const both = rateCable(C240, BURIED), single = rateCable(C240, { ...BURIED, bonding: 'single' });
  assert.ok(single.I > both.I && single.lambda1 === 0);
});

test('T4: tek kablo, üçgen/düz bitişik ve Kennelly üst üste bindirme', () => {
  const T = t4Ground({ rho: 1, L: 1, De: 0.05, formation: 'single' });
  near(T.T4, 1 / (2 * Math.PI) * Math.log(40 + Math.sqrt(40 * 40 - 1)), 1e-9, 'tek');
  const tre = t4Ground({ rho: 1.2, L: 0.8, De: 0.04, s: 0.04, formation: 'trefoil' });
  near(tre.T4, 1.5 / Math.PI * 1.2 * (Math.log(80) - 0.63), 1e-9, 'üçgen');
  const fl = t4Ground({ rho: 1, L: 1, De: 0.04, s: 0.04, formation: 'flat' });
  near(fl.T4, 0.475 * Math.log(100) - 0.346, 1e-9, 'düz');
  // aralıklı düz: orta kablo ρ/2π·ln{(u+√(u²−1))·[1 + (2L/s)²]}
  const sp = t4Ground({ rho: 1, L: 1, De: 0.04, s: 0.2, formation: 'flat' });
  const u = 50;
  near(sp.T4, 1 / (2 * Math.PI) * Math.log((u + Math.sqrt(u * u - 1)) * (1 + (2 / 0.2) ** 2)), 1e-9, 'Kennelly');
  assert.equal(sp.hottest, 1);
  // geometri: üçgen eksenleri eşkenar
  const P = cablePositions('trefoil', 1, 0.1);
  near(Math.hypot(P[0][0] - P[1][0], P[0][1] - P[1][1]), 0.1, 1e-9, 's');
  near(Math.hypot(P[1][0] - P[2][0], P[1][1] - P[2][1]), 0.1, 1e-9, 's');
  assert.ok(mutualF(P, 0) > 1);
  assert.equal(layerT(3.5, 0, 10), 0);
});

test('kurulum karşılaştırması: boru < doğrudan toprak; güneş akımı düşürür; havada yineleme yakınsar', () => {
  const g = rateCable(C240, BURIED), d = rateCable(C240, { ...BURIED, install: 'duct', duct: 'PE', ductDi: 60, ductDo: 70 });
  assert.ok(d.I < g.I && d.T4parts.T4a > 0 && d.T4parts.T4b > 0);
  assert.ok(!d.warnings.some((w) => /Boru çapı girilmedi/.test(w)));
  const dd = rateCable(C240, { ...BURIED, install: 'duct' });
  assert.ok(dd.warnings.some((w) => /Boru çapı girilmedi/.test(w)));
  const a = rateCable(C240, { install: 'air', formation: 'trefoil', theta0: 30 }), s = rateCable(C240, { install: 'air', formation: 'trefoil', theta0: 30, sun: true });
  assert.ok(a.ok && s.I < a.I && a.I > g.I);
  // havada: yüzey sıcaklığı tutarlılığı (T4 = 1/(π·De·h·Δθs^¼))
  const De = a.geom.De / 1000, dTs = a.thetaE - 30;
  near(a.T4, 1 / (Math.PI * De * a.T4parts.h * dTs ** 0.25), 0.1, 'T4 hava');
  // daha sıcak ortam ve daha yüksek ρ akımı düşürür
  assert.ok(rateCable(C240, { ...BURIED, theta0: 30 }).I < g.I);
  assert.ok(rateCable(C240, { ...BURIED, rhoSoil: 2.5 }).I < g.I);
  // Al < Cu aynı kesitte
  assert.ok(rateCable({ ...C240, mat: 'Al', R20: 0.125 }, BURIED).I < g.I);
});

test('iletken sıcaklığı: anma akımında θmax, düşük yükte daha düşük', () => {
  const r = rateCable(C240, BURIED);
  near(conductorTemperature(C240, BURIED, r.I), 90, 0.05, 'θ(I)');
  const t80 = conductorTemperature(C240, BURIED, 0.8 * r.I);
  assert.ok(t80 > 20 && t80 < 75, `θ = ${t80}`);
  assert.equal(conductorTemperature(C240, BURIED, 0), null);
});

test('Neher-McGrath: LF = 1 iken IEC ile yakın (±%5), LF < 1 daha yüksek akım; havada karşılaştırma yok', () => {
  const r = rateCable(C240, BURIED);
  const n1 = neherMcGrath(r, { LF: 1, rho: 1, L: 1 });
  assert.ok(Math.abs(n1.diffPct) < 5, `fark %${n1.diffPct}`);
  const n7 = neherMcGrath(r, { LF: 0.7, rho: 1, L: 1 });
  assert.ok(n7.I > n1.I);
  assert.equal(neherMcGrath(rateCable(C240, { install: 'air' }), { rho: 1, L: 1 }), null);
});

test('üç damarlı kablo ve örnek (kurgusal) yapılar hesaplanır', () => {
  for (const c of SAMPLES.cables) {
    const { id, name, ...cab } = c;
    assert.match(name, /kurgusal/i, id);
    const r = rateCable(cab, BURIED);
    assert.ok(r.ok && r.I > 100 && r.I < 1500, `${id}: ${r.I}`);
  }
  const three = SAMPLES.cables.find((c) => c.cores === 3);
  const r = rateCable(three, BURIED);
  assert.equal(r.n, 3);
  assert.ok(r.warnings.some((w) => /T2/.test(w)));
  // kullanıcı T değerleri hesaplananın yerine geçer
  const o = rateCable({ ...three, Tover: { T1: 0.5, T2: 0.1, T3: 0.1 } }, BURIED);
  assert.equal(o.T1, 0.5);
  assert.ok(!o.warnings.some((w) => /T2/.test(w)));
});

test('doğrulama hataları ve geometri', () => {
  assert.ok(validateCable({}).length >= 3);
  const r = rateCable({ ...C240, dc: '' }, BURIED);
  assert.equal(r.ok, false);
  assert.ok(rateCable(C240, { ...BURIED, L: 0 }).errors.some((e) => /derinli/i.test(e)));
  assert.ok(validateCable({ ...C240, De: 20 }).some((e) => /Dış çap/.test(e)));
  const g = geometry(C240);
  near(g.De, 38.8, 1e-9, 'De');
  near(g.dmean, 33.0, 1e-9, 'd');
});

test('OG.AMPASITE: IEC 60364 tablosu OG kablosunda kullanılırsa uyarı', () => {
  assert.deepEqual(cableVoltage('N2XSY 1x240/25 12/20 kV'), { U0: 12, U: 20 });
  assert.deepEqual(cableVoltage('NA2XS(F)2Y 3x1x150 RM/25 6/10 kV'), { U0: 6, U: 10 });
  assert.deepEqual(cableVoltage('NYY 0,6/1 kV 4x16'), { U0: 0.6, U: 1 });
  assert.equal(cableVoltage('NYY 3x150/70'), null);
  assert.equal(mvTableGuard({ U: 400, cable: 'NYY 4x16 0,6/1 kV' }), null);
  assert.equal(mvTableGuard({ U: 20000, cable: 'N2XSY 1x95', usesTable: false }), null);
  assert.equal(mvTableGuard({ U: 400, cable: 'N2XSY 1x95/16 12/20 kV' }).code, 'OG.AMPASITE');
  assert.match(mvTableGuard({ U: 20000, cable: 'XLPE 1x95' }).message, /IEC 60364/);
  assert.ok(mvTableGuard({ U: 400, cable: 'NA2XSY 1x150' }));
});
