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

const SPD = { spd: { lps: 'no', dc: { type: '2', Ucpv: 1100, Iscpv: 60, Up: 3.5, lead: 0.3 }, UwInv: 6, Lcable: 8 }, ac: { L: 10, Lspd: 5, spd: { type: '2', Uc: 275, Up: 1.5, lead: 0.3 } } };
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
  for (const [cfg, k] of [[{ string: { L: null } }, 'PVE.STR.VD'], [{ string: { L: 0 } }, 'PVE.STR.VD'], [{ vd: { string: null } }, 'PVE.STR.VD'], [{ vd: { total: '' } }, 'PVE.VD.TOTAL'], [{ ac: { L: 0 } }, 'PVE.AC.VD'], [{ ac: { vdLimit: null } }, 'PVE.AC.VD']]) {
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
