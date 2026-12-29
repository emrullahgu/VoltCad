// Aydınlatma, acil aydınlatma, LENI ve GES: eksik / boş / olanaksız girdi "uygun" kararı veremez.
// Üç sonuç: uygun (true) · uygun değil (false) · kontrol edilemedi (null, eksik girdinin adıyla).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { birlesik, kararImi, kararMetni, pozitif, sayi, sinir } from '../src/karar.js';
import { prepareScene } from '../src/light/illum.js';
import { antiPanic, emergencyTypes, emphasisCheck, evalRoute, glareCheck, highRisk, sampleEmergencyType, summaryLine, toFindings } from '../src/light/emergency.js';
import { placeEmergency, placementSummary } from '../src/light/emerg-auto.js';
import { checkDesign, designVerdict, stringOptions } from '../src/pv/strings.js';
import { INV, MOD, SITE } from './pvstrings-fixtures.js';
import { acSide, analyzePvElec, elecVerdict, normalizeElec } from '../src/pv/elecdesign.js';
import { dcDrop, sizeCable } from '../src/pv/dccable.js';
import { analyzePvEarthing } from '../src/pv/earthing.js';
import { buildPvSld } from '../src/pv/sld.js';
import { trReportModel } from '../src/pv/trreport.js';
import { commissioningModel } from '../src/pv/commissioning.js';
import { assembleModel } from '../src/light/lightreport.js';
import { checkOutdoor, uncheckedOf, verdictOf } from '../src/light/outdoor.js';
import { reportRows } from '../src/ext/outdoor.js';
import { lumenCalc } from '../src/lighting.js';
import { foFromFA, leni, lpdCheck, lpdFindings, normZone, zoneEnergy } from '../src/light/energy.js';
import { newScene } from '../src/light/scenes.js';
import { sunPosition } from '../src/pv/sun.js';
import { parseWeatherCsv } from '../src/pv/weather.js';
import { runYield } from '../src/pv/yield.js';
import { hourlyRows, yieldReportModel, yieldXlsxSheets } from '../src/pv/yieldreport.js';

const yakin = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);

test('karar: boş ve null 0 sayılmaz, denetlenmemiş alt denetim "uygun" vermez', () => {
  for (const v of ['', ' ', null, undefined, NaN, Infinity, 'abc', true, {}]) assert.equal(sayi(v), null, String(v));
  assert.equal(sayi('1,5'), 1.5); assert.equal(sayi(0), 0); assert.equal(pozitif(0), null);
  assert.equal(sinir(null, '≥', 0), null); assert.equal(sinir('', '≤', 5), null); assert.equal(sinir(3, '≤', null), null);
  assert.equal(sinir(3, '≤', 5), true); assert.equal(sinir(6, '≤', 5), false); assert.equal(sinir(Infinity, '≤', 40), false);
  assert.equal(birlesik([]), null); assert.equal(birlesik([{ ok: true }, { ok: null }]), null);
  assert.equal(birlesik([{ ok: null }, { ok: false }]), false); assert.equal(birlesik([{ ok: true }, true]), true);
  assert.equal(birlesik([{ ok: true }, {}]), null);
  assert.deepEqual([true, false, null].map((x) => kararImi(x)), ['✓', '✗', '?']);
  assert.equal(kararMetni(undefined), 'kontrol edilemedi');
});

// ------------------------------------------------------------------ acil aydınlatma

const normalTip = (F = 1200) => { const T = sampleEmergencyType(F, 'A1'); delete T.emergency; T.sample = false; return T; };
const YOL = { pts: [[0, 0], [12, 0]], width: 2, label: 'K1' };
const dizi = (T) => [2, 6, 10].map((x) => ({ x, y: 0, z: 2.8, typeId: 'A1', type: T }));

test('acil: Φ_acil / BLF girilmemişse kaçış yolu, anti-panik, yüksek risk ve vurgu "uygun" olmaz', () => {
  const [bos] = emergencyTypes([normalTip()], {});
  assert.equal(bos.em.src, 'yok');
  const sc = prepareScene(dizi(bos), [bos], { MF: 0.8 });
  const ring = [0, -2, 12, -2, 12, 2, 0, 2];
  const R = [evalRoute(sc, YOL), antiPanic(sc, { ring }), highRisk(sc, { ring, Etask: 100 }), emphasisCheck(sc, [{ x: 2, y: 0, kind: 'yangin' }])[0]];
  assert.ok(R[0].Emin > 5 && R[1].Emin > 5, 'tam akıyla bol bol yeter');
  for (const r of [R[0], R[1], R[3]]) assert.equal(r.ok, null, r.kind);
  assert.notEqual(R[2].ok, true);
  assert.equal(R[3].checks[0].ok, true, 'uzaklık akıya bağlı değildir');
  const f = toFindings(R);
  assert.ok(f.some((x) => x.code === 'EM.KACIS.MERKEZ' && x.severity === 'unchecked' && /A1.*Φ_acil.*BLF/.test(x.message)));
  assert.ok(!f.some((x) => x.code.startsWith('EM.KACIS') && x.severity === 'error'));
  assert.match(summaryLine(R[0]), /KONTROL EDİLEMEDİ.*BLF/);
  assert.ok(!summaryLine(R[0]).includes('✓'));

  // aynı tip BLF = 1 girilince karar verilir ve sayılar aynıdır
  const [tam] = emergencyTypes([normalTip()], { A1: { blf: 1 } });
  const t1 = evalRoute(prepareScene(dizi(tam), [tam], { MF: 0.8 }), YOL);
  assert.equal(t1.ok, true); yakin(t1.Emin, R[0].Emin, 1e-9);
  assert.match(summaryLine(t1), /✓/);
});

test('acil: tam akıyla bile yetmeyen yol "uygun değil"; akısı bilinen armatür tek başına yetiyorsa Emin uygundur', () => {
  const [az] = emergencyTypes([normalTip(20)], {});
  assert.equal(evalRoute(prepareScene(dizi(az), [az]), YOL).ok, false);
  const [bil] = emergencyTypes([{ ...normalTip(), id: 'B' }], { B: { blf: 0.5 } });
  const [yok] = emergencyTypes([normalTip()], {});
  const sc = prepareScene([...[2, 6, 10].map((x) => ({ x, y: 0, z: 2.8, typeId: 'B', type: bil })), { x: 4, y: 0, z: 2.8, typeId: 'A1', type: yok }], [], {});
  const r = evalRoute(sc, YOL);
  assert.deepEqual(r.checks.map((c) => c.ok), [true, true, null]);
  assert.equal(r.ok, null);
});

test('acil: hesap noktası kalmayan alan, kamaşma ve Ra eksikliği kontrol edilemedi olur', () => {
  const [bos] = emergencyTypes([normalTip(6000)], {});
  const sc = prepareScene(dizi(bos), [bos]);
  assert.equal(antiPanic(sc, { ring: [0, 0, 0.8, 0, 0.8, 0.8, 0, 0.8] }).ok, null);
  const g = glareCheck(dizi(bos));
  assert.ok(g[0].Imax > g[0].limit); assert.equal(g[0].ok, null);
  assert.equal(toFindings(g)[0].severity, 'unchecked');
  assert.equal(glareCheck(dizi(emergencyTypes([normalTip(100)], {})[0]))[0].ok, true, 'üst sınır sınırın altındaysa kesin uygundur');
  assert.equal(toFindings([{ kind: 'ra', typeId: 'A1', value: null, limit: 40 }])[0]?.severity, 'unchecked');
});

test('acil yerleşim: acil akı yokken aralık hesaplanmaz; mevcut armatürün akısı yoksa özet "bulgu yok" demez', () => {
  const [bos] = emergencyTypes([normalTip()], {});
  assert.throws(() => placeEmergency({ routes: [YOL], type: bos }), /BLF/);
  const ornek = emergencyTypes([sampleEmergencyType()], {})[0];
  const tam = placeEmergency({ routes: [YOL], type: ornek });
  assert.equal(tam.ok, true); assert.match(placementSummary(tam, [YOL]), /bulgusu yok/);
  const r = placeEmergency({ routes: [YOL], type: ornek, existing: [{ x: 6, y: 0, z: 2.8, typeId: 'A1', type: bos }] });
  assert.equal(r.ok, null); assert.match(placementSummary(r, [YOL]), /kontrol edilemedi/);
});

// ------------------------------------------------------------------ FV string

const kod = (r, c) => r.checks.filter((x) => x.code === c);
const tasarim = (ek = {}) => ({ id: 'd', module: { ...MOD, ...ek.module }, inverter: { ...INV, ...ek.inverter }, site: { ...SITE, ...ek.site }, config: { ns: 18, np: 2, nInv: 1, ...ek.config } });

test('string: tam girdide sayılar ve karar değişmez', () => {
  const r = checkDesign(tasarim());
  assert.equal(r.ok, true); assert.deepEqual(r.missing, []); assert.equal(designVerdict(r).startsWith('Tasarım uygun'), true);
  yakin(kod(r, 'PV.VOC.INV')[0].value, 18 * 49.5 * (1 - 0.0027 * -40), 1e-6);
});

test('string: boş en düşük sıcaklık −10 °C sayılıp Voc onaylanmaz', () => {
  for (const Tmin of [null, '', undefined]) {
    const r = checkDesign(tasarim({ site: { Tmin }, config: { ns: 20 } }));
    // −30 °C'lik sahada 20 × 49,5 × 1,1485 = 1137 V > 1100 V olurdu; −10 °C ile 1083 V "uygun" çıkıyordu
    for (const c of [...kod(r, 'PV.VOC.INV'), ...kod(r, 'PV.VOC.MOD'), ...kod(r, 'PV.VMP.MAX')]) { assert.equal(c.ok, null, c.code); assert.match(c.message, /en düşük ortam sıcaklığı/); }
    assert.equal(r.ok, null); assert.match(designVerdict(r), /kontrol edilemedi.*en düşük ortam sıcaklığı/);
  }
  assert.equal(checkDesign(tasarim({ site: { Tmin: null, TcellMin: -20 } })).ok, true, 'elle hücre sıcaklığı yeterlidir');
  assert.equal(kod(checkDesign(tasarim({ site: { Tmin: null }, config: { ns: 23 } })), 'PV.VOC.INV')[0].ok, false, '25 °C’de bile aşan string uygunsuzdur');
  const h = checkDesign(tasarim({ site: { TambMax: null } }));
  assert.equal(kod(h, 'PV.VMP.MIN')[0].ok, null); assert.equal(h.ok, null);
});

test('string: artı işaretli sıcaklık katsayısı reddedilir, eksik βVoc ile Voc onaylanmaz', () => {
  for (const k of ['betaVoc_pct', 'gammaPmp_pct', 'betaVmp_pct']) {
    const r = checkDesign(tasarim({ module: { [k]: 0.27 } }));
    assert.equal(r.ok, false); assert.match(r.errors.join(), /eksi olmalı/);
  }
  const r = checkDesign(tasarim({ module: { betaVoc_pct: null } }));
  assert.equal(kod(r, 'PV.VOC.INV')[0].ok, null); assert.match(kod(r, 'PV.VOC.INV')[0].message, /βVoc/); assert.equal(r.ok, null);
});

test('string: eksik veri genel kararı "uygun" yapmaz, seçenekler de "uygun" görünmez', () => {
  for (const ek of [{ module: { Pmax_W: null } }, { inverter: { Pac_nom_W: null } }, { module: { VsysMax_V: null } }, { inverter: { Isc_max_mppt_A: null, Imax_mppt_A: null } }, { module: { ImaxOCPR_A: null } }, { inverter: { inputsPerMppt: null } }]) {
    const r = checkDesign(tasarim(ek));
    assert.equal(r.ok, null, JSON.stringify(ek)); assert.ok(r.missing.length, JSON.stringify(ek));
  }
  const r = checkDesign(tasarim({ module: { Pmax_W: null } }));
  assert.equal(kod(r, 'PV.DCAC')[0].ok, null); assert.equal(r.totals.Pdc_W, null);
  assert.ok(stringOptions({ ...MOD, Pmax_W: null }, INV, SITE).options.every((o) => o.status !== 'ok'));
  assert.ok(stringOptions(MOD, INV, SITE).options.some((o) => o.status === 'ok'));
  assert.equal(checkDesign(tasarim({ config: { np: null } })).ok, false, 'boşaltılan Np 1 sayılmaz');
});

test('string: W / kW karışıklığı (DC/AC > 3 ya da < 0,1) hatadır', () => {
  for (const Pac_nom_W of [20, 20e6]) {
    const r = checkDesign(tasarim({ inverter: { Pac_nom_W } }));
    assert.equal(r.ok, false); assert.equal(kod(r, 'PV.DCAC')[0].severity, 'error'); assert.match(kod(r, 'PV.DCAC')[0].message, /W \/ kW/);
  }
});

// ------------------------------------------------------------------ FV elektrik tasarımı

const SPD = { fuse: { Un: 1100 }, spd: { lps: 'no', dc: { type: '2', Ucpv: 1100, Iscpv: 60, Up: 3.5, lead: 0.3 }, UwInv: 6, Lcable: 8 }, ac: { L: 10, Lspd: 5, spd: { type: '2', Uc: 275, Up: 1.5, lead: 0.3 } } };
const birlestir = (a, b) => { const o = { ...a }; for (const [k, v] of Object.entries(b || {})) o[k] = v && typeof v === 'object' && !Array.isArray(v) ? birlestir(a?.[k] || {}, v) : v; return o; };
const kutulu = tasarim({ inverter: { Isc_max_mppt_A: 40, Imax_mppt_A: 40, Vac_V: 400 }, config: { np: 3 } });
const elek = (cfg, d = kutulu) => analyzePvElec(d, birlestir(birlestir(SPD, { string: { L: 30 }, main: { L: 40 } }), cfg), { sit: { lps: false } });

test('GESDC: birleştirici kutu varken ana DC kablo boyu boş / 0 ise ΔU denetimi atlanmaz', () => {
  const tam = elek({});
  assert.equal(tam.ok, true, JSON.stringify(tam.checks.filter((k) => k.ok !== true)));
  for (const L of [0, null, '']) {
    const r = elek({ main: { L } });
    assert.equal(kod(r, 'PVE.MAIN.VD')[0].ok, null); assert.match(kod(r, 'PVE.MAIN.VD')[0].message, /uzunluğu/);
    assert.equal(kod(r, 'PVE.VD.TOTAL')[0].ok, null); assert.equal(r.ok, null);
    assert.equal(r.totals.loss_W, null); assert.ok(kod(r, 'PVE.MAIN.IZ').length, 'akım taşıma yine denetlenir');
    assert.match(elecVerdict(r), /kontrol edilemedi/);
  }
  assert.equal(kod(elek({ main: { L: null }, string: { L: 400, S: 4 } }), 'PVE.VD.TOTAL')[0].ok, false, 'bilinen parça tek başına aşıyor');
});

test('GESDC: boşaltılan string / AC kablo boyu ve sınır varsayılana dönmez', () => {
  for (const [cfg, k] of [[{ string: { L: null } }, 'PVE.STR.VD'], [{ string: { L: 0 } }, 'PVE.STR.VD'], [{ string: { S: 25 }, vd: { string: null } }, 'PVE.STR.VD'], [{ vd: { total: '' } }, 'PVE.VD.TOTAL'], [{ ac: { L: 0 } }, 'PVE.AC.VD'], [{ ac: { vdLimit: null } }, 'PVE.AC.VD']]) {
    const r = elek(cfg);
    assert.equal(kod(r, k)[0]?.ok, null, `${k} ${JSON.stringify(cfg)}`); assert.equal(r.ok, null);
  }
  assert.equal(sizeCable({ Ireq: 10, Iop: 9, L: null, U: 700, vdLimit: 1 }).okVd, null);
  assert.equal(dcDrop({ L: 0, I: 10, S: 4, U: 700 }).pct, null);
});

test('GESDC: AC gerilim düşümü evirici geriliminde ve işletme sıcaklığında', () => {
  const ac = { ...normalizeElec({}).ac, S: 16, L: 28 };
  // 72,2 A, 16 mm², 28 m: 20 °C'de %0,98 (sınır altında), θ = 64 °C'de %1,15
  const a = acSide({ Iac_max_A: 72.2, Vac_V: 400, Pac_nom_W: 50000 }, 1, ac);
  const th = 30 + 60 * (72.2 / a.iz.IzC) ** 2;
  yakin(a.vd, (100 * Math.sqrt(3) * 72.2 * (28 / (56 * 16)) * (1 + 0.00393 * (th - 20))) / 400, 1e-9);
  assert.ok(a.vd > 1.1 && a.vd < 1.2, `ΔU ${a.vd}`);
  assert.equal(a.U0, 230, '400 V şebekede anma 230 V korunur');
  // 800 V evirici: ΔU, U ve SPD Uc alt sınırı 800 V'a göre (400 V'a göre değil)
  const b = acSide({ Iac_max_A: 80.2, Vac_V: 800, Pac_nom_W: 110000 }, 1, { ...ac, S: 25, L: 100 });
  const thb = 30 + 60 * (80.2 / b.iz.IzC) ** 2;
  yakin(b.vd, 1.2403 * (1 + 0.00393 * (thb - 20)), 1e-3);
  assert.equal(b.U, 800); yakin(b.U0, 461.88, 0.01); yakin(b.spd.UcMin, 1.1 * 461.88, 0.02);
  const c = acSide({ Pac_nom_W: 5000, phases: 1, Vac_V: 240 }, 1, ac);
  yakin(c.Iac, 5000 / 240, 1e-9); assert.equal(c.U0, 240);
});

test('GESDC: YKS durumu bilinmiyorsa Tip 2 SPD yeterli sayılmaz; şema ve rapor "uygun" yazmaz', () => {
  const r = analyzePvElec(kutulu, birlestir(SPD, { main: { L: 40 }, spd: { lps: 'auto' } }), { sit: { lps: null } });
  assert.equal(kod(r, 'PVE.SPD.TYPE')[0].ok, null); assert.equal(kod(r, 'PVE.AC.SPD.TYPE')[0].ok, null); assert.equal(r.ok, null);
  const yazi = JSON.stringify(buildPvSld(r, { s: 1, origin: [0, 0] }).ents);
  assert.match(yazi, /denetim EKSİK/); assert.doesNotMatch(yazi, /denetimler uygun/);
  assert.ok(trReportModel({ res: r }).warnings.some((w) => /kontrol edilemedi/.test(w)));
  const tam = elek({});
  assert.match(JSON.stringify(buildPvSld(tam, { s: 1, origin: [0, 0] }).ents), /denetimler uygun/);
  assert.ok(!trReportModel({ res: tam }).warnings.length);
});

test('GESDC: string denetimindeki "kontrol edilemedi" elektrik kararına ve Voc’ye bağlı denetimlere taşınır', () => {
  const r = elek({}, { ...kutulu, site: { Tmin: null, TambMax: 40 } });
  assert.equal(r.ok, null); assert.ok(kod(r, 'PVE.STRING').some((k) => k.ok === null && k.src === 'PV.VOC.INV'));
  assert.equal(kod(r, 'PVE.SPD.UCPV')[0].ok, null);
  assert.equal(analyzePvEarthing(kutulu, SPD, { moduleClass: 'II' }, { sit: { lps: null } }).ok, null);
});

test('devreye alma: sıcaklıksız Voc ve yarım yalıtım testi "uygun" vermez', () => {
  const d = tasarim({ config: { np: 1 } }), on = commissioningModel({ design: d, comm: { cond: { G: 1000, Tmod: 25 } } }).strings[0];
  const olc = { voc: on.vocExp, isc: on.iscExp, pol: 'ok', risoP: 30, risoN: 30, testV: on.testVReq };
  const model = (cond, m) => commissioningModel({ design: d, comm: { cond, rows: { [on.id]: m } } }).strings[0];
  assert.equal(model({ G: 1000, Tmod: 25 }, olc).result, 'uygun');
  assert.equal(model({ G: 1000 }, olc).result, 'eksik');
  for (const k of ['risoN', 'testV']) assert.equal(model({ G: 1000, Tmod: 25 }, { ...olc, [k]: null }).status.riso, null, k);
  assert.equal(model({ G: 1000, Tmod: 25 }, { ...olc, risoN: null, risoP: 0.1 }).status.riso, false);
});

// ------------------------------------------------------------------ aydınlatma enerjisi

test('LPD: gücü bilinmeyen armatür ya da eksik Ē varken sınır "uygun" çıkmaz', () => {
  const prof = { lpd_max: 10, lpdn_max: 2 };
  assert.equal(lpdCheck({ lpd: 8, lpdn: 1.6 }, prof).ok, true);
  const u = lpdCheck({ lpd: 8, lpdn: 1.6, unknown: 3 }, prof);
  assert.equal(u.ok, null); assert.match(u.missing.join(), /3 armatürün gücü/);
  assert.equal(lpdCheck({ lpd: 12, lpdn: 1.6, unknown: 3 }, prof).ok, false, 'bilinen parça sınırı aşıyor');
  assert.equal(lpdCheck({ lpd: null, lpdn: null }, prof).ok, null);
  assert.equal(lpdCheck({ lpd: 8, lpdn: null }, prof).ok, null);
  assert.equal(lpdCheck({ lpd: 8, lpdn: null }, { lpd_max: 10 }).ok, true, 'Ē yalnız normalize sınırda gerekir');
  const f = lpdFindings([{ name: 'Ofis', lpd: 8, lpdn: 1.6, unknown: 3 }], { p: prof }, 'p');
  assert.equal(f[0].severity, 'unchecked'); assert.match(f[0].message, /kontrol edilemedi/);
});

test('LENI: eksik güç, alan, saat ya da parazitik güçte sayı verilmez; toplam eksik bölgeyi atlamaz', () => {
  const tam = { name: 'Tam', A: 100, Pn: 1000, tD: 2000, tN: 500, control: 'elle' };
  yakin(zoneEnergy(tam).LENI, 25, 1e-9);
  for (const [b, re] of [[{ Pn: undefined }, /Pn/], [{ A: undefined }, /Alan/], [{ tD: undefined, profile: 'yok-boyle' }, /saat/], [{ tD: 8000, tN: 1000 }, /ty/], [{ parasitic: 'guc' }, /Ppc, Pem/],
    [{ Pn: undefined, groups: [{ id: 'g', P: 400, unknown: 2 }] }, /2 armatür/]]) {
    const z = zoneEnergy({ ...tam, ...b });
    assert.equal(z.LENI, null, JSON.stringify(b)); assert.equal(z.complete, false); assert.match(z.issues.join(' '), re);
    const r = leni([tam, { ...tam, ...b }]);
    assert.equal(r.LENI, null); assert.equal(r.complete, false);
  }
  assert.equal(zoneEnergy({ ...tam, Pn: 0 }).LENI, 0, 'girilen 0 W geçerlidir');
  const g = [{ id: 'g', P: null }];
  assert.equal(zoneEnergy({ A: 10, groups: g, schedule: [{ scene: newScene('Tam', 1), h: 100 }] }).LENI, null);
});

test('FO: bağıntının eksiye indiği FOC / FA çiftinde enerji eksi çıkmaz, "hesaplanamadı" denir', () => {
  const z = zoneEnergy({ A: 100, Pn: 1000, tD: 2500, tN: 0, FOC: 0.5, FA: 0.85 });
  assert.equal(z.FO, null); assert.equal(z.LENI, null); assert.match(z.issues.join(), /FOC/);
  yakin(foFromFA(0.8, 0.95), 0.05, 1e-12); yakin(foFromFA(0.9, 0.5), 0.6, 1e-12);
});

// ------------------------------------------------------------------ GES verimi

function iklim({ bosIsinim = null, sicaklik = 30 } = {}) {
  const n = 8760, lat = 37, lon = 35, tz = 3, a = () => new Float64Array(n).fill(NaN);
  const w = { source: 'csv', meta: { lat, lon, tz, elev: 100, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t: new Float64Array(n), ghi: a(), dni: a(), dhi: a(), tAir: a(), ws: new Float64Array(n).fill(2), warnings: [] };
  for (let i = 0; i < n; i++) {
    w.t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000;
    const cz = Math.cos((sunPosition(w.t[i], lat, lon).zenith * Math.PI) / 180);
    if (!(bosIsinim && i >= bosIsinim[0] && i < bosIsinim[1])) w.ghi[i] = cz > 0 ? 900 * cz : 0;
    if (sicaklik != null) w.tAir[i] = sicaklik;
  }
  return w;
}
const SIS = { simple: { Pdc_W: 100000, Pac_W: 80000, gammaPmp_pct: -0.4 } };
const verim = (w, cfg = {}) => runYield(w, SIS, { plane: { tilt: 25, surfAz: 180 }, ...cfg });

test('GES verimi: hava sıcaklığı yoksa 20 °C sessizce alınmaz', () => {
  const tam = verim(iklim());
  assert.equal(tam.complete, true); assert.equal(tam.warnings.length, 0, tam.warnings.join()); yakin(tam.monthly[0].tAir, 30, 1e-9);
  const r = verim(iklim({ sicaklik: null }));
  assert.equal(r.complete, false); assert.match(r.missing.join(), /hava sıcaklığı/); assert.ok(r.warnings.some((x) => /20 °C/.test(x)));
  assert.equal(r.monthly[0].tAir, null);
  const m = yieldReportModel(r);
  assert.match(JSON.stringify(m.sections[0]), /EKSİK VERİ/); assert.match(JSON.stringify(yieldXlsxSheets(r)[0].rows), /EKSİK VERİ/);
  assert.doesNotMatch(JSON.stringify(yieldReportModel(tam)), /EKSİK VERİ/);
  // kullanıcının onayladığı sabit sıcaklık: gerçek 30 °C verisiyle aynı enerji, varsayım olarak yazılır
  const s = verim(iklim({ sicaklik: null }), { temp: { constTair: 30 } });
  assert.equal(s.complete, true); yakin(s.annual.E_grid, tam.annual.E_grid, 20); /* yalnız güneş kırılma düzeltmesi farklı */ assert.ok(s.notes.some((x) => /sabit 30 °C/.test(x)));
  assert.ok(r.annual.E_grid > tam.annual.E_grid * 1.02);
});

test('GES verimi: tümü boş ışınım adımları sayılır, yıllık değer "eksik" işaretlenir', () => {
  const r = verim(iklim({ bosIsinim: [3648, 5112] }));
  assert.equal(r.complete, false); assert.match(r.missing.join(), /ışınım/); assert.ok(r.warnings.some((x) => /ışınım bileşeni eksik/.test(x)));
  const satir = hourlyRows(r)[1 + 3648 + 12];
  assert.deepEqual(satir.slice(1), ['', '', '', '', '', ''], 'bilinmeyen adım 0 kW yazılmaz');
  // yalnız gece boş: üretimi etkilemez
  const g = iklim(); for (let i = 0; i < g.n; i++) if (g.ghi[i] === 0) g.ghi[i] = NaN;
  assert.equal(verim(g).complete, true);
  const csv = parseWeatherCsv(['time;ghi;tair', ...Array.from({ length: 48 }, (_, i) => `2023-06-${String(1 + Math.floor(i / 24)).padStart(2, '0')} ${String(i % 24).padStart(2, '0')}:00;${i < 24 ? '100' : ''};`)].join('\n'), { lat: 37, lon: 35, tz: 3 });
  assert.ok(csv.warnings.some((x) => /^24 adımda hiçbir ışınım/.test(x)), csv.warnings.join('|'));
  assert.ok(csv.warnings.some((x) => /hava sıcaklığı yok/.test(x)));
});

// ------------------------------------------------------------------ dış alan ve lümen yöntemi

test('dış alan: denetlenmemiş gereksinimle "uygun" çıkmaz; eksik adıyla yazılır', () => {
  assert.equal(verdictOf(checkOutdoor({ Em: 182, Uo: 0.5, GR: 30, Ra: NaN }, { Em: 20, Uo: 0.25, GRL: 45, Ra: 80 })), null);
  assert.deepEqual(uncheckedOf(checkOutdoor({ Em: 182, Ra: NaN }, { Em: 20, Ra: 80 })), ['Ra']);
  // eski kayıtta ok: true yazılmış olsa da rapor satırı denetim satırlarından kurulur
  const kayit = (checks, ok) => reportRows({ runs: [{ name: 'A', req: { Em: 20, Ra: 80 }, checks, ok }] }).areas[0].at(-1);
  const em = { key: 'Em', value: 182, limit: 20, ok: true };
  assert.equal(kayit([em, { key: 'Ra', value: null, limit: 80, ok: null }], true), 'kontrol edilemedi (eksik: Ra)');
  assert.equal(kayit([em, { key: 'Ra', value: 85, limit: 80, ok: true }], true), 'uygun');
  assert.equal(kayit([em, { key: 'Ra', value: 70, limit: 80, ok: false }], false), 'UYGUN DEĞİL');
  assert.equal(kayit([], null), '—');
});

test('lümen yöntemi: olanaksız yükseklik ya da eksik girdiyle N, Ē ve yerleşim verilmez', () => {
  const o = { ring: [0, 0, 10, 0, 10, 6, 0, 6], toM: 1, H: 3, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8 };
  assert.deepEqual(lumenCalc(o).errors, []); assert.equal(lumenCalc(o).N, 16);
  for (const b of [{ H: 0.8 }, { H: 0 }, { susp: 2.5 }, { phi: 0 }, { UF: '' }, { MF: 0 }, { MF: 1.2 }, { E: 0 }, { H: null }]) {
    const r = lumenCalc({ ...o, ...b });
    assert.ok(r.errors.length, JSON.stringify(b)); assert.equal(r.N, null); assert.equal(r.Eavg, null); assert.equal(r.points.length, 0);
  }
  const p = lumenCalc({ ...o, P: 0 });
  assert.equal(p.N, 16); assert.equal(p.wpm2, null, 'gücü girilmemiş armatür 0 W/m² göstermez');
});

test('aydınlatma raporu: kural tablosunda olmayan profil "uygun" bırakmaz', () => {
  const run = { name: 'Ofis', Eavg: 520, Emin: 350, Emax: 700, U0: 0.67, area: 50, nLum: 4 };
  const mk = (profile) => assembleModel({ photometry: { runs: [run] }, rooms: { Ofis: { Em: 500, ...(profile ? { profile } : {}) } } }).rooms[0];
  assert.equal(mk('').ok, true);
  assert.equal(mk('YOK-1').ok, null);
});

// ------------------------------------------------------------------ bağımsız denetimde bulunanlar

test('GESDC: boşaltılan ortam sıcaklığı ya da devre sayısı kabloyu "uygun" yapmaz', () => {
  for (const [cfg, kodlar] of [[{ string: { Tamb: null } }, ['PVE.STR.IZ', 'PVE.STR.VD']], [{ string: { group: '' } }, ['PVE.STR.IZ']], [{ main: { Tamb: '' } }, ['PVE.MAIN.IZ', 'PVE.MAIN.VD']], [{ main: { group: null } }, ['PVE.MAIN.IZ']], [{ ac: { Tamb: null } }, ['PVE.AC.CABLE', 'PVE.AC.VD']], [{ ac: { group: null } }, ['PVE.AC.CABLE', 'PVE.AC.VD']]]) {
    const r = elek(cfg);
    for (const k of kodlar) { const c = kod(r, k)[0]; assert.equal(c.ok, null, `${k} ${JSON.stringify(cfg)}`); assert.match(c.message, /ortam sıcaklığı|devre sayısı/); }
    assert.equal(r.ok, null);
  }
  assert.equal(sizeCable({ Ireq: 500, Iop: 9, L: 10, U: 700, S: 4, Tamb: null }).okIz, false, 'en iyimser katsayıyla bile yetmeyen kablo uygunsuzdur');
});

test('GESDC: sigorta Un ve SPD bağlantı boyu girilmemişse denetim yapılmış sayılmaz; aşım yine kesindir', () => {
  assert.equal(kod(elek({ fuse: { Un: null } }), 'PVE.FUSE.UN')[0].ok, null);
  for (const [cfg, k] of [[{ spd: { dc: { lead: null } } }, 'PVE.SPD.UP'], [{ ac: { spd: { lead: '' } } }, 'PVE.AC.SPD.UP']]) {
    const r = elek(cfg); assert.equal(kod(r, k)[0].ok, null, k); assert.match(kod(r, k)[0].message, /bağlantı iletkeni/); assert.equal(r.ok, null);
  }
  assert.equal(kod(elek({ spd: { dc: { lead: null, Up: 5 } } }), 'PVE.SPD.UP')[0].ok, false);
  // 0 / eksi uzunluk girilmemiş sayılır: 30 + 40 m kablo 10 m kuralını aşar
  for (const Lcable of [0, -5]) assert.equal(kod(elek({ spd: { Lcable } }), 'PVE.SPD.NEAR')[0].ok, false);
});

test('GESDC: gerekli aşırı akım koruması yoksa karar "uygun (uyarılarla)" olmaz', () => {
  const r = elek({ fuse: { mode: 'none' } });
  assert.equal(kod(r, 'PVE.FUSE.NEED')[0].severity, 'error'); assert.equal(r.ok, false);
  const oto = elek({});
  assert.equal(oto.ok, true, 'STRING\'deki PV.REV, GESDC sigortayla çözünce taşınmaz');
  // Ürün kararı (rc.8): aşılan gerilim düşümü sınırı, kesit elle girilmiş olsa da uygunsuzluktur; önceden "uygun (uyarılarla)" bekleniyordu
  const vd = elek({ string: { S: 2.5 }, vd: { string: 0.1 } }), sema = JSON.stringify(buildPvSld(vd, { s: 1, origin: [0, 0] }).ents);
  assert.equal(vd.ok, false); assert.equal(kod(vd, 'PVE.STR.VD')[0].severity, 'error'); assert.match(sema, /UYGUN OLMAYAN denetimler var/); assert.doesNotMatch(sema, /UYARILARLA/);
});

test('GESDC: evirici akım, güç ve gerilimi bağdaşmıyorsa AC tarafı onaylanmaz', () => {
  const d = (inverter) => ({ ...kutulu, inverter: { ...kutulu.inverter, ...inverter } });
  // 20 kW, 400 V → 28,9 A
  yakin(elek({}).ac.Iac, 20000 / (Math.sqrt(3) * 400), 1e-9);
  for (const Iac_max_A of [0, -5, '']) yakin(elek({}, d({ Iac_max_A })).ac.Iac, 28.8675, 1e-3);
  yakin(elek({}, d({ Pac_max_W: 22 })).ac.Iac, 28.8675, 1e-3);
  for (const inv of [{ Iac_max_A: 0.032 }, { Iac_max_A: 32, Vac_V: 0.4 }, { Vac_V: 0.8 }]) {
    const r = elek({}, d(inv));
    for (const k of ['PVE.AC.BRK', 'PVE.AC.CABLE', 'PVE.AC.VD', ...(inv.Vac_V ? ['PVE.AC.SPD.UC'] : [])]) assert.equal(kod(r, k)[0].ok, null, `${k} ${JSON.stringify(inv)}`);
    assert.equal(r.ok, null);
  }
  assert.equal(elek({}, d({ Iac_max_A: 32 })).ok, true);
});

test('string: birim hatası, yer değiştirmiş değer ve yarım MPPT satırı "uygun" vermez', () => {
  for (const module of [{ betaVoc_pct: -0.0027 }, { gammaPmp_pct: -0.0035 }, { Vmp_V: 49.5, Voc_V: 41.3 }, { Imp_A: 11 }]) { const r = checkDesign(tasarim({ module })); assert.equal(r.ok, false); assert.ok(r.errors.length, JSON.stringify(module)); }
  const m = (mppts) => checkDesign(tasarim({ config: { ns: null, mppts } }));
  assert.equal(m([{ ns: 18, np: 2 }, { ns: 18, np: 0 }]).ok, true, 'Np = 0 kullanılmayan MPPT');
  for (const y of [{ ns: 18, np: null }, { ns: null, np: 2 }, { ns: 0, np: 2 }]) { const r = m([{ ns: 18, np: 2 }, y]); assert.equal(r.ok, null, JSON.stringify(y)); assert.match(designVerdict(r), /MPPT 2/); }
});

test('acil: anma akısından büyük acil akı geçersizdir', () => {
  const [T] = emergencyTypes([normalTip(200)], { A1: { emFlux: 1200 } });
  assert.equal(T.em.src, 'yok'); assert.equal(T.em.k, 1); assert.equal(T.em.over, true);
  assert.notEqual(evalRoute(prepareScene(dizi(T), [T]), YOL).ok, true);
  assert.equal(emergencyTypes([normalTip(200)], { A1: { emFlux: 200 } })[0].em.k, 1);
  assert.match(toFindings([{ kind: 'flux', typeId: 'A1', src: 'yok', over: true }])[0].message, /anma akısından büyük/);
});

test('aydınlatma: 0 W armatür, eksi güç, olanaksız sınır ve yüzde UF', () => {
  assert.equal(lpdCheck({ lpd: 0, lpdn: 0 }, { lpd_max: 10, lpdn_max: 2 }).ok, null);
  const z = { A: 100, tD: 2000, tN: 500, groups: [{ id: 'g', P: -400 }] };
  for (const x of [z, normZone(z)]) assert.equal(zoneEnergy(x).LENI, null);
  // A_D boş: 1000 W · 2500 h / 100 m² = 25 kWh/(m²·a), gün ışığı tasarrufu yok
  const g = zoneEnergy({ A: 100, Pn: 1000, tD: 2000, tN: 500, control: 'elle', daylight: 'otomatik_karartma', FDS: 0.6 });
  yakin(g.LENI, 25, 1e-9); assert.match(g.issues.join(), /güvenli taraf/);
  assert.equal(checkOutdoor({ Em: 5 }, { Em: 0 })[0].ok, null);
  assert.equal(checkOutdoor({ Ra: 800 }, { Ra: 80 })[0].ok, null);
  const o = { ring: [0, 0, 10, 0, 10, 6, 0, 6], toM: 1, H: 3, wp: 0.85, susp: 0, E: 500, phi: 4000, P: 36, UF: 0.6, MF: 0.8 };
  for (const b of [{ UF: 60 }, { susp: -1 }]) assert.ok(lumenCalc({ ...o, ...b }).errors.length);
});

test('GES: bağdaşmayan modül verisi, olanaksız NOCT / Uw, boş evirici sayısı ve gerilimi', () => {
  for (const module of [{ Imp_A: 0.00969 }, { Vmp_V: 0.0413 }]) assert.match(checkDesign(tasarim({ module })).errors.join(), /bağdaşmıyor/);
  assert.equal(kod(checkDesign(tasarim({ module: { NOCT_C: 0 } })), 'PV.VMP.MIN')[0].ok, null);
  for (const nInv of [null, '', 0]) { const r = checkDesign(tasarim({ config: { nInv } })); assert.equal(r.ok, null); assert.match(designVerdict(r), /evirici sayısı/); }
  const u = elek({ spd: { UwInv: 6000 } }); assert.equal(kod(u, 'PVE.SPD.UP')[0].ok, null); assert.match(kod(u, 'PVE.SPD.UP')[0].message, /olanaksız/);
  const v = elek({ ac: { U: null } }, { ...kutulu, inverter: { ...kutulu.inverter, Vac_V: null } });
  assert.equal(kod(v, 'PVE.AC.BRK')[0].ok, null); assert.match(kod(v, 'PVE.AC.BRK')[0].message, /AC gerilimi girilmemiş/);
  for (const group of [0, -2]) { assert.equal(kod(elek({ string: { group } }), 'PVE.STR.IZ')[0].ok, null); assert.equal(kod(elek({ ac: { group } }), 'PVE.AC.CABLE')[0].ok, null); }
});
