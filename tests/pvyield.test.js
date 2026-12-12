// GES yıllık verim motoru (src/pv/{celltemp,dcmodel,inverter,yield,selfuse,yieldreport}.js)
// Tek nokta başvuru değerleri pvlib-python (BSD-3-Clause, © pvlib python Developers) tests/test_temperature.py,
// tests/test_pvsystem.py ve tests/test_inverter.py fikstürlerindeki girdilerle aynı tanımlardan elle hesaplanmıştır.
// İklim serisi KURGUSALDIR (Haurwitz açık gök biçimi × yapay bulut çarpanı); gerçek istasyon verisi değildir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faiman, pvsystCell, sapmCell, noctCell, cellTempFn, cellTempSeries } from '../src/pv/celltemp.js';
import { pvwattsDc, lambertW, lambertWexp, singleDiode, calcparamsDesoto, fitDesoto, desotoFromDiode, panDiodeHints, makeDcModel, iFromV, vFromI } from '../src/pv/dcmodel.js';
import { pvwattsAc, curveAc, makeInverterModel, euroEta, ondExtras } from '../src/pv/inverter.js';
import { runYield, rowDiffuseLoss, combinedLossPct, PVWATTS_LOSSES, STAGES, waterfallGroups, normalizeSystem } from '../src/pv/yield.js';
import { parseLoadCsv, alignLoad, selfConsumption, profileFromShape, packLoad, unpackLoad, toHourly } from '../src/pv/selfuse.js';
import { yieldReportModel, yieldReportPdf, yieldXlsxSheets, hourlyCsv } from '../src/pv/yieldreport.js';
import { poaSeries } from '../src/pv/transpose.js';
import { flatHorizon } from '../src/pv/horizon.js';
import { sunPosition } from '../src/pv/sun.js';
import { writeXlsx } from '../src/xlsx.js';
import { registerPvYieldProvider, pvYieldResult } from '../src/ext-api.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} ${a} ≉ ${b} (±${tol})`);
const rel = (a, b, r, msg = '') => assert.ok(Math.abs(a - b) <= r * Math.max(Math.abs(b), 1e-12), `${msg} ${a} ≉ ${b} (±%${r * 100})`);

// ---------------- kurgusal iklim yılı ----------------
function syntheticYear({ lat = 39.9, lon = 32.85, tz = 3, year = 2023, stepMin = 60 } = {}) {
  const n = Math.round((365 * 24 * 60) / stepMin);
  const t = new Float64Array(n), ghi = new Float64Array(n), dni = new Float64Array(n).fill(NaN), dhi = new Float64Array(n).fill(NaN), tAir = new Float64Array(n), ws = new Float64Array(n);
  const t0 = Date.UTC(year, 0, 1) - tz * 3600000, dtm = stepMin * 60000;
  for (let i = 0; i < n; i++) {
    t[i] = t0 + i * dtm + dtm / 2;
    const s = sunPosition(t[i], lat, lon);
    const cz = Math.cos((s.zenith * Math.PI) / 180);
    const hrs = (i * stepMin) / 60;
    const cloud = 0.72 + 0.28 * Math.sin(hrs * 0.37) * Math.sin(hrs / 97);
    ghi[i] = cz > 0 ? 1098 * cz * Math.exp(-0.057 / cz) * cloud : 0;
    tAir[i] = 12 - 10 * Math.cos((2 * Math.PI * (hrs / 24 - 15)) / 365) + 5 * Math.sin((2 * Math.PI * ((hrs % 24) - 9)) / 24);
    ws[i] = 2 + Math.abs(Math.sin(hrs / 13));
  }
  return { source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal yıl' }, n, stepMin, stamp: 'start', t, ghi, dni, dhi, tAir, ws };
}
const W = syntheticYear();
const MOD = Object.freeze({ Pmax_W: 400, Isc_A: 10.5, Voc_V: 49.5, Imp_A: 9.9, Vmp_V: 40.4, alphaIsc_pct: 0.05, betaVoc_pct: -0.28, cellsSeries: 72, gammaPmp_pct: -0.35 });
const INV = Object.freeze({ Pac_nom_W: 50000, Pac_max_W: 50000, Pdc_max_W: 60000, Vmppt_min_V: 500, Vmppt_max_V: 850, nMppt: 2,
  effCurve: [[2500, 94], [5000, 96.5], [10000, 97.8], [25000, 98.3], [37500, 98.2], [50000, 98.0]] });

// ---------------- hücre sıcaklığı ----------------
test('Hücre sıcaklığı: Faiman, PVsyst, SAPM, NOCT (pvlib girdileriyle elle hesap)', () => {
  near(faiman(900, 20, 5), 20 + 900 / (25 + 6.84 * 5), 1e-12);
  near(faiman(900, 20, 5), 35.2027, 1e-4, 'Faiman (900 W/m², 20 °C, 5 m/s)');
  near(pvsystCell(900, 20, 5), 45.137931034, 1e-8, 'PVsyst varsayılan (Uc 29, Uv 0, η 0,1, α 0,9)');
  near(pvsystCell(900, 20, 5, { uc: 25, uv: 1.2 }), 20 + (0.9 * 900 * 0.9) / 31, 1e-9);
  near(sapmCell(900, 20, 5, -3.47, -0.0594, 3), 20 + 900 * Math.exp(-3.767) + 2.7, 1e-9);
  near(sapmCell(900, 20, 5, -3.47, -0.0594, 3), 43.509, 1e-3, 'SAPM açık sehpa cam/cam (pvlib test_sapm_cell)');
  near(noctCell(800, 20, 45), 45, 1e-12, 'NOCT tanımı: 800 W/m², 20 °C → NOCT');
  assert.equal(faiman(0, 12, 3), 12);
  const fn = cellTempFn({ model: 'pvsyst', uc: 15 });
  near(fn(1000, 25, 2), 25 + 0.9 * 1000 * 0.9 / 15, 1e-9);
  assert.throws(() => cellTempFn({ model: 'yok' }), /Bilinmeyen/);
  const s = cellTempSeries([0, 500, NaN], [10, NaN, 5], null, { model: 'faiman' });
  near(s[0], 10, 1e-12); near(s[1], 20 + 500 / 31.84, 1e-9); near(s[2], 5, 1e-12);
});

// ---------------- DC modeller ----------------
test('PVWatts DC ve evirici: pvlib tek nokta değerleri', () => {
  near(pvwattsDc(900, 30, 100, -0.003), 88.65, 1e-9, 'pvwatts_dc(900, 30, 100, −0,003)');
  near(pvwattsAc(90, 100, 0.95), 85.58556604752516, 1e-9, 'inverter.pvwatts(90, 100, 0,95)');
  near(pvwattsAc(200, 100, 0.95), 95, 1e-12, 'kırpma Pac0 = η·Pdc0');
  assert.equal(pvwattsAc(0, 100), 0);
});

test('Lambert W ve tek diyot çözümü tutarlı', () => {
  near(lambertW(1), 0.5671432904097838, 1e-14, 'Ω sabiti');
  near(lambertW(-1 / Math.E), -1, 1e-6);
  near(lambertWexp(1000) + Math.log(lambertWexp(1000)), 1000, 1e-9);
  const p = { IL: 10, I0: 1e-10, Rs: 0.3, Rsh: 300, a: 1.8 };
  for (const V of [0, 20, 35, 42]) near(vFromI(iFromV(V, p), p), V, 1e-8, `V(I(V)) @${V}`);
  const d = singleDiode(p);
  near(iFromV(d.voc, p), 0, 1e-9, 'I(Voc) = 0');
  near(d.isc, iFromV(0, p), 1e-12);
  // MPP: dP/dV ≈ 0
  const h = 1e-4, dP = ((d.vmp + h) * iFromV(d.vmp + h, p) - (d.vmp - h) * iFromV(d.vmp - h, p)) / (2 * h);
  near(dP, 0, 1e-4, 'dP/dV(MPP)');
});

test('De Soto parametre bulma STC noktalarını ve Voc sıcaklık katsayısını sağlar', () => {
  const r = fitDesoto(MOD);
  assert.ok(r.ok, r.notes.join(';'));
  const stc = singleDiode(calcparamsDesoto(1000, 25, r.params));
  rel(stc.isc, MOD.Isc_A, 1e-6, 'Isc'); rel(stc.voc, MOD.Voc_V, 1e-6, 'Voc'); rel(stc.vmp, MOD.Vmp_V, 1e-5, 'Vmp'); rel(stc.imp, MOD.Imp_A, 1e-5, 'Imp');
  const hot = singleDiode(calcparamsDesoto(1000, 35, r.params));
  near((hot.voc - stc.voc) / 10, (MOD.betaVoc_pct / 100) * MOD.Voc_V, 1e-6, 'βVoc');
  assert.ok(r.n > 0.8 && r.n < 1.5, `n = ${r.n}`);
  const m = makeDcModel(MOD, { model: 'desoto' });
  near(m.at(1000, 25).p, 400, 1e-6, 'etiket gücü');
  const g = (m.at(1000, 35).p / m.at(1000, 25).p - 1) / 10;
  assert.ok(g < -0.002 && g > -0.005, `güç sıcaklık katsayısı ${g}`);
  assert.ok(m.at(200, 25).p / 80 > 0.95 && m.at(200, 25).p / 80 < 1.03, 'düşük ışınım verimi makul');
  assert.equal(m.at(0, 25).p, 0);
  // pAtV: MPP'de en büyük
  const a = m.at(800, 40);
  near(m.pAtV(800, 40, a.vmp), a.p, 1e-6 * a.p);
  assert.ok(m.pAtV(800, 40, a.vmp * 0.8) < a.p && m.pAtV(800, 40, a.vmp * 1.05) < a.p);
  assert.equal(fitDesoto({ Isc_A: 1 }).ok, false);
  assert.throws(() => makeDcModel({}, {}), /Pmax/);
});

test('PAN tek diyot değerleri (kurgusal PAN) → De Soto parametreleri', () => {
  const pan = ['PVObject_=pvModule', '  Isc=10.500', '  Voc=49.50', '  RShunt=400', '  RSerie=0.30', '  Gamma=0.98', '  NCelS=72', '  muGamma=-0.0004', 'End of PVObject pvModule'].join('\r\n');
  const hnt = panDiodeHints(pan);
  assert.equal(hnt.Rsh, 400); assert.equal(hnt.Rs, 0.3); assert.equal(hnt.gamma, 0.98); assert.equal(hnt.Ns, 72);
  const r = desotoFromDiode({ Isc: 10.5, Voc: 49.5, Rs: 0.3, Rsh: 400, gamma: 0.98, Ns: 72 });
  assert.ok(r.ok);
  const p = calcparamsDesoto(1000, 25, r.params);
  near(iFromV(0, p), 10.5, 1e-9, 'Isc'); near(vFromI(0, p), 49.5, 1e-9, 'Voc');
  const m = makeDcModel(MOD, { model: 'desoto', diode: hnt });
  assert.ok(m.notes.some((x) => /PAN/.test(x)));
  near(m.at(1000, 25).p, 400, 1e-6, 'etikete ölçek');
});

// ---------------- evirici ----------------
test('Evirici: verim eğrisi, eşik, Pdc_max, kırpma, gerilime göre eğri, Avrupa verimi', () => {
  const pts = [[1000, 90], [5000, 96], [10000, 97]];
  near(curveAc(pts, 7500), 7500 * 0.965, 1e-9, 'doğrusal ara değer');
  near(curveAc(pts, 20000), 20000 * 0.97, 1e-9, 'son noktanın üstü');
  near(curveAc(pts, 1000), 900, 1e-9);
  assert.ok(curveAc(pts, 300) < 300 * 0.9, 'ilk noktanın altında kayıp payı artar');
  assert.ok(curveAc(pts, 10) >= 0);
  const inv = makeInverterModel({ ...INV, Pthresh_W: 100, nightLoss_W: 3 }, { model: 'curve' });
  assert.equal(inv.type, 'curve');
  let r = inv.step(50);
  assert.equal(r.pac, 0); near(r.lossThresh, 50, 1e-12);
  r = inv.step(70000);
  near(r.lossPdcMax, 10000, 1e-9);
  near(r.pacRaw, 60000 * 0.98, 1e-6);
  near(r.lossClip, 60000 * 0.98 - 50000, 1e-6);
  near(r.pac, 50000, 1e-9);
  near(r.lossThresh + r.lossPdcMax + r.lossEff + r.lossClip + r.pac, 70000, 1e-6, 'kayıp korunumu');
  const mv = makeInverterModel({ Pac_nom_W: 10000, effCurves: [{ V: 400, points: [[1000, 94], [10000, 96]] }, { V: 800, points: [[1000, 96], [10000, 98]] }] });
  near(mv.eta(10000, 600), 97, 1e-9, 'iki gerilim eğrisi arası');
  near(mv.eta(10000, 300), 96, 1e-9);
  const fl = makeInverterModel({ Pac_nom_W: 10000, eta_euro_pct: 97 });
  assert.equal(fl.type, 'flat');
  assert.ok(fl.notes.length);
  near(euroEta(fl, 10000), 97, 1e-9);
  const pw = makeInverterModel({ Pac_nom_W: 95 }, { model: 'pvwatts', etaNom: 0.95 });
  near(pw.step(90).pac, 85.58556604752516, 1e-9, 'PVWatts evirici = pvlib');
  assert.throws(() => makeInverterModel({}), /Pac_nom/);
  const ex = ondExtras(['PVObject_=pvGInverter', '  PVObject_Converter=TConverter', '    PSeuil=50.0', '    Night_Loss=2.5', '  End of TConverter', 'End of PVObject pvGInverter'].join('\n'));
  near(ex.Pthresh_W, 50, 1e-9); near(ex.nightLoss_W, 2.5, 1e-12);
});

// ---------------- verim motoru ----------------
test('Kabul: PVWatts başvuru zinciri — yıllık AC enerjisi ±%1 (pvlib ModelChain.with_pvwatts tanımlarıyla iç tutarlılık; dış pvlib çıktısı değil)', () => {
  const P0 = 100000, gamma = -0.0037, etaNom = 0.96, pdc0Inv = 100000, lossTot = combinedLossPct(PVWATTS_LOSSES);
  near(lossTot, 14.0757, 1e-3, 'PVWatts toplam kaybı');
  // başvuru: transpose.js (pvweather, pvlib vektörleriyle doğrulanmış) + bağımsız döngü
  const poa = poaSeries(W, { tilt: 30, surfAz: 180, model: 'perez', albedo: 0.2, iam: { model: 'physical' } });
  let Eref = 0;
  for (let i = 0; i < W.n; i++) {
    const g = poa.poa_global[i], e = poa.poa_effective[i];
    if (!(g > 0)) continue;
    const tc = W.tAir[i] + g * Math.exp(-3.56 - 0.075 * W.ws[i]) + (g / 1000) * 3;
    const pdc = (e / 1000) * P0 * (1 + gamma * (tc - 25)) * (1 - lossTot / 100);
    const z = pdc / pdc0Inv;
    const pac = pdc > 0 ? Math.max(0, Math.min((etaNom / 0.9637) * (-0.0162 * z - 0.0059 / z + 0.9858) * pdc, etaNom * pdc0Inv)) : 0; // pvlib: [0, Pac0]
    Eref += pac / 1000;
  }
  const r = runYield(W, { simple: { Pdc_W: P0, Pac_W: etaNom * pdc0Inv, etaNom } }, {
    plane: { tilt: 30, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'physical' },
    temp: { model: 'sapm', preset: 'open_rack_glass_polymer' }, dc: { model: 'pvwatts', gamma }, inv: { model: 'pvwatts', etaNom },
    losses: { soiling_pct: 0, quality_pct: 0, lid_pct: 0, degradation_pct_yr: 0, mismatch_pct: 0, dcWiring_pct: 0, acWiring_pct: 0, availability_pct: 0, otherDc_pct: lossTot },
  });
  assert.ok(Eref > 100000 && Eref < 200000, `başvuru ${Eref}`);
  rel(r.annual.E_ac, Eref, 0.01, 'yıllık AC (±%1)');
  rel(r.annual.E_ac, Eref, 1e-6, 'aynı tanımlar → sayısal olarak eşit');
  rel(r.annual.H_poa, poa.sums.H_poa, 1e-9, 'H_POA');
  near(r.annual.PR, r.annual.E_grid / (r.annual.H_poa * P0 / 1000), 1e-12, 'PR = Yf/Yr');
  assert.equal(r.models.dc, 'pvwatts');
});

test('Kabul: kayıp şelalesi toplamı = başlangıç − şebeke; evirici kalemleri = DC − AC; aylık = yıllık', () => {
  const r = runYield(W, { module: MOD, inverter: { ...INV, Pthresh_W: 80, nightLoss_W: 6 }, config: { mppts: [{ ns: 18, np: 8 }, { ns: 18, np: 8 }], nInv: 1 } }, {
    plane: { tilt: 30, surfAz: 180, iam: 'ashrae' }, dc: { model: 'desoto' }, temp: { model: 'pvsyst' },
    losses: { soiling_pct: [3, 3, 2, 2, 1, 1, 1, 1, 2, 2, 3, 3], quality_pct: -0.5, lid_pct: 1.5, degradation_pct_yr: 0.5, year: 3, mismatch_pct: 1, otherDc_pct: 0.3,
      dcWiring_pct: 1.2, acWiring_pct: 0.6, availability_pct: 1, shading: { L: 4.2, pitch: 8, nRows: 8, mode: 'bypass', nBlocks: 2 }, transformer: { Sn_kVA: 100, P0_W: 180, Pk_W: 1250 } },
  }, { horizon: flatHorizon(4) });
  const wf = r.waterfall;
  assert.equal(wf.length, STAGES.length);
  const sum = wf.reduce((s, x) => s + x.loss, 0);
  near(sum, wf[0].kWh - r.annual.E_grid, 1e-6 * wf[0].kWh, 'şelale toplamı');
  near(r.inverterSum, r.annual.E_dc - r.annual.E_ac, 1e-6 * r.annual.E_dc, 'evirici kalemleri = DC − AC');
  const g = waterfallGroups(wf);
  near(g['ışınım'] + g['FV dizisi'] + g.evirici + g.AC, sum, 1e-6 * wf[0].kWh);
  for (const k of ['horizon', 'shadeIrr', 'iam', 'soiling', 'temp', 'shadeEl', 'lid', 'degradation', 'mismatch', 'dcWiring', 'invEff', 'invNight', 'acWiring', 'transformer', 'availability']) {
    assert.ok(wf.find((x) => x.key === k).loss > 0, `${k} kaybı > 0`);
  }
  assert.ok(wf.find((x) => x.key === 'quality').loss < 0, 'kalite kazancı negatif kayıp');
  near(r.monthly.reduce((s, m) => s + m.E_grid, 0), r.annual.E_grid, 1e-6 * r.annual.E_grid, 'aylık toplam');
  near(r.monthly.reduce((s, m) => s + m.H_poa, 0), r.annual.H_poa, 1e-9 * r.annual.H_poa);
  assert.ok(r.annual.PR > 0.55 && r.annual.PR < 0.9, `PR ${r.annual.PR}`);
  assert.ok(r.annual.H_poa < r.annual.H_poa_free, 'ufuk kaybı');
  near(r.hourly.pgrid.reduce((s, v) => s + v, 0), r.annual.E_grid, 1e-3 * r.annual.E_grid, 'saatlik toplam');
  assert.equal(r.lifetime.length, 25);
  near(r.lifetime[2].E, r.annual.E_grid, 1e-6 * r.annual.E_grid, '3. yıl = benzetim yılı');
  assert.ok(r.notes.some((x) => /Sıra gölgesi/.test(x)));
});

test('Sıra gölgesi: gök yaygını engeli sınır durumları; daha sık sıra → daha çok kayıp', () => {
  assert.equal(rowDiffuseLoss(2, 0, 4), 0);
  assert.equal(rowDiffuseLoss(2, 30, 0), 0);
  const a = rowDiffuseLoss(2, 30, 6), b = rowDiffuseLoss(2, 30, 3.5);
  assert.ok(a > 0 && b > a && b < 0.5, `${a} ${b}`);
  // çok uzak sıra → 0'a yaklaşır
  assert.ok(rowDiffuseLoss(2, 30, 1000) < 1e-3);
  const base = { module: MOD, inverter: INV, config: { mppts: [{ ns: 18, np: 6 }], nInv: 1 } };
  const lo = { soiling_pct: 0, lid_pct: 0, mismatch_pct: 0, dcWiring_pct: 0, acWiring_pct: 0 };
  const e0 = runYield(W, base, { losses: lo }, { hourly: false }).annual.E_grid;
  const e1 = runYield(W, base, { losses: { ...lo, shading: { L: 2.3, pitch: 5, nRows: 10 } } }, { hourly: false }).annual.E_grid;
  const e2 = runYield(W, base, { losses: { ...lo, shading: { L: 2.3, pitch: 3.5, nRows: 10 } } }, { hourly: false }).annual.E_grid;
  const e3 = runYield(W, base, { losses: { ...lo, shading: { L: 2.3, pitch: 3.5, nRows: 10, mode: 'bypass', nBlocks: 1 } } }, { hourly: false }).annual.E_grid;
  assert.ok(e0 > e1 && e1 > e2 && e2 > e3, `${e0} ${e1} ${e2} ${e3}`);
});

test('Sistem tanımı, hatalar ve uyarılar', () => {
  assert.throws(() => runYield(null, { simple: { Pdc_W: 1, Pac_W: 1 } }), /İklim/);
  assert.throws(() => normalizeSystem({ module: { Pmax_W: 400 }, inverter: { Pac_nom_W: 1000 }, config: { mppts: [] } }), /String düzeni/);
  assert.throws(() => normalizeSystem({ simple: { Pdc_W: 0, Pac_W: 1 } }), /Pdc/);
  const S = normalizeSystem({ module: MOD, inverter: INV, config: { mppts: [{ ns: 18, np: 3 }, { ns: 17, np: 2 }], nInv: 2 } });
  assert.equal(S.nMod, (54 + 34) * 2); assert.equal(S.Pstc, S.nMod * 400);
  // De Soto kurulamazsa PVWatts'a düşer
  const r = runYield(W, { module: { Pmax_W: 400 }, inverter: INV, config: { mppts: [{ ns: 18, np: 2 }] } }, { dc: { model: 'desoto' } }, { hourly: false });
  assert.equal(r.models.dc, 'pvwatts');
  assert.ok(r.warnings.some((x) => /PVWatts/.test(x)));
  // MPPT penceresi dışı (çok kısa string) De Soto'da kayıp
  const r2 = runYield(W, { module: MOD, inverter: INV, config: { mppts: [{ ns: 11, np: 6 }] } }, { dc: { model: 'desoto' } }, { hourly: false });
  assert.ok(r2.waterfall.find((x) => x.key === 'mppt').loss > 0, 'MPPT kaybı');
  assert.ok(r2.annual.mpptOutHours > 1000);
});

// ---------------- öz tüketim ----------------
test('Kabul: öz tüketim oranı elle hesaplanan küçük örnekle aynı', () => {
  const prod = [0, 2, 5, 3, 0, -0.1], load = [1, 1, 1, 4, 2, 0];
  const r = selfConsumption(prod, load, { stepH: 1 });
  // öz = 0+1+1+3+0+0 = 5; üretim 10; tüketim 9 + 0,1 (gece tüketimi) = 9,1
  near(r.E_self, 5, 1e-12); near(r.E_prod, 10, 1e-12); near(r.E_load, 9.1, 1e-12);
  near(r.E_export, 5, 1e-12); near(r.E_import, 4.1, 1e-12);
  near(r.selfConsumption, 0.5, 1e-12); near(r.selfSufficiency, 5 / 9.1, 1e-12);
  const c = selfConsumption(prod, load, { stepH: 1, exportLimit_kW: 2 });
  near(c.E_export, 1 + 2, 1e-12, 'sınırlı ihracat'); near(c.E_curtailed, 2, 1e-12);
  near(c.peakExport_kW, 2, 1e-12);
});

test('Yük profili CSV okuyucu: tek sütun, zaman + kW (15 dk → saatlik), tarih + saat, tipik gün, ondalık virgül', () => {
  const one = parseLoadCsv(['Tüketim (kWh)', ...Array.from({ length: 8760 }, () => '1,5')].join('\n'), { tz: 3, year: 2023 });
  assert.equal(one.n, 8760); near(one.annual_kWh, 13140, 1e-9); assert.equal(one.unit, 'kWh');
  near(one.t[0], Date.UTC(2023, 0, 1) - 3 * 3600000, 0);
  const q = ['zaman;güç (kW)'];
  for (let i = 0; i < 8; i++) q.push(`2023-03-01 ${String(Math.floor(i / 4)).padStart(2, '0')}:${String((i % 4) * 15).padStart(2, '0')};${i < 4 ? '4' : '8'}`);
  const L = parseLoadCsv(q.join('\n'), { tz: 3 });
  assert.equal(L.stepMin, 60); assert.equal(L.n, 2);
  near(L.values[0], 4, 1e-12, '4 kW × 1 h'); near(L.values[1], 8, 1e-12);
  const dh = parseLoadCsv('Tarih,Saat,Yük kWh\n01.01.2023,0,2\n01.01.2023,1,3\n01.01.2023,2,4', { tz: 0 });
  assert.equal(dh.n, 3); near(dh.t[1] - dh.t[0], 3600000, 0);
  const d24 = parseLoadCsv(Array.from({ length: 24 }, (_, h) => String(h < 12 ? 1 : 2)).join('\n'));
  assert.equal(d24.kind, 'day24'); near(d24.annual_kWh, 36 * 365, 1e-9);
  assert.ok(d24.warnings.some((x) => /Birim/.test(x)));
  const w = parseLoadCsv('deger (W)\n500\n-3\nabc\n1000');
  near(w.values[0], 0.5, 1e-12); assert.equal(w.values[1], 0); assert.ok(w.warnings.length >= 2);
  assert.throws(() => parseLoadCsv(''), /boş/);
  const h = toHourly({ n: 4, stepMin: 30, t: Float64Array.from([0, 1800000, 3600000, 5400000]), values: Float64Array.from([1, 2, 3, 4]), kind: 'series' });
  assert.deepEqual(Array.from(h.values), [3, 7]);
});

test('Yük hizalama ve örnek profil; paketleme', () => {
  const tz = 3;
  const prof = profileFromShape({ annual_kWh: 10000, shape: 'konut', year: 2024, tz });
  assert.equal(prof.n, 8784); near(prof.values.reduce((s, v) => s + v, 0), 10000, 1e-6);
  assert.ok(prof.sample && /kurgusal/.test(prof.name));
  // 2023 üretim serisine hizala (artık yıl → 29 Şubat atlanır, kayıp yok)
  const al = alignLoad(prof, { t: W.t, n: W.n, stepH: 1, tz });
  assert.equal(al.missing, 0);
  near(al.values[0], prof.values[0], 1e-12, 'ilk saat aynı');
  // tipik gün
  const d24 = { kind: 'day24', values: Float64Array.from({ length: 24 }, (_, h) => h), stepMin: 60 };
  const a2 = alignLoad(d24, { t: W.t, n: 48, stepH: 1, tz });
  assert.equal(a2.values[13], 13, 'yerel saat 13');
  const pk = unpackLoad(packLoad(prof));
  assert.equal(pk.n, prof.n); near(pk.values[100], prof.values[100], 6e-4); near(pk.t[5], prof.t[5], 0);
  const one = parseLoadCsv('t;kWh\n2023-01-01 00:00;1\n2023-01-01 01:00;2\n2023-01-01 05:00;3', { tz });
  const pk2 = unpackLoad(packLoad(one));
  assert.deepEqual(Array.from(pk2.t), Array.from(one.t), 'düzensiz zaman korunur');
  assert.throws(() => profileFromShape({ annual_kWh: 1, shape: 'yok' }), /Bilinmeyen/);
});

// ---------------- rapor ----------------
test('Rapor: model, PDF, XLSX ve saatlik CSV', async () => {
  const r = runYield(W, { module: MOD, inverter: INV, config: { mppts: [{ ns: 18, np: 6 }], nInv: 1 } }, { losses: { degradation_pct_yr: 0.5 } });
  const load = profileFromShape({ annual_kWh: 40000, shape: 'ticari', year: 2023, tz: 3 });
  const lv = alignLoad(load, { t: W.t, n: W.n, stepH: 1, tz: 3 }).values;
  const self = selfConsumption(Float64Array.from(r.hourly.pgrid), lv, { stepH: 1, t: W.t, tz: 3 });
  assert.ok(self.monthly && self.monthly.length === 12);
  near(self.monthly.reduce((s, m) => s + m.E_self, 0), self.E_self, 1e-6);
  const m = yieldReportModel(r, self, { project: 'Deneme', systemName: 'Çatı A', loadName: load.name, loadSample: true });
  assert.deepEqual(m.sections.map((s) => s.id), ['ozet', 'aylik', 'kayip', 'model', 'oztuketim', 'omur']);
  const bytes = await yieldReportPdf(m, r);
  assert.equal(String.fromCharCode(...bytes.slice(0, 5)), '%PDF-');
  const sheets = yieldXlsxSheets(r, self, m, { hourlyLoad: lv });
  assert.deepEqual(sheets.map((s) => s.name), ['Özet', 'Aylık', 'Kayıp şelalesi', 'Öz tüketim', 'Saatlik']);
  assert.equal(sheets[4].rows.length, W.n + 1);
  assert.equal(sheets[4].rows[0].length, 8);
  const x = writeXlsx(sheets);
  assert.ok(x.length > 1000 && x[0] === 0x50 && x[1] === 0x4b);
  const csv = hourlyCsv(r);
  assert.equal(csv.split('\r\n').length, W.n + 1);
  assert.match(csv.split('\r\n')[13], /^2023-01-01 12:30;/, 'hesap anı (aralık ortası), yerel saat');
});

test('ext-api: GES verim sağlayıcısı kaydı', () => {
  const off = registerPvYieldProvider((ctx) => (ctx.want === 'x' ? { annual: { E_grid: 1 } } : null));
  assert.equal(pvYieldResult({ want: 'x' }).annual.E_grid, 1);
  off();
  assert.equal(pvYieldResult({ want: 'x' }), null);
});
