// Aydınlatma enerjisi saf mantığı (src/light/energy.js): LENI basit yöntem, FO/FD/FC, parazitik enerji, sahne programı,
// LPD ve sınır tablosu, MCB ani akım eşiği, MCB başına sürücü sayısı, devre bağlı yükü ve kural bulguları. Veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULTS, LPD_LIMITS, SAMPLE_DRIVER, MCB_TRIP, DEFAULT_INRUSH,
  validateDefaults, parseDefaultsJson, defaultsTable, validateLpdLimits, parseLpdLimitsJson, lpdProfiles, lpd, lpdCheck, instancesPower,
  foFromFA, occupancyFactor, daylightFactor, constantIlluminance, usageHours, dimPower, scheduleEnergy, zoneEnergy, leni, normZone,
  parseMcbKey, normDriver, parseDriversJson, pulseFactor, tripPeak, driverCurrent, maxDriversPerMcb, circuitInrush, circuitLoads,
  electricalFindings, lpdFindings, normInrushCfg, parsePulseTable,
} from '../src/light/energy.js';
import { fcLinear } from '../src/light/maintenance.js';
import { newScene } from '../src/light/scenes.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

test('gömülü tablolar geçerli; tüm varsayılanlar "doğrulanmalı" (kullanici_dogruladi: false); LPD sınırları varsayılan boş', () => {
  assert.deepEqual(validateDefaults(DEFAULTS), []);
  assert.equal(DEFAULTS.kullanici_dogruladi, false);
  for (const k of ['formul', 'FO', 'FD', 'FC', 'parazitik', 'karartma']) assert.equal(DEFAULTS[k].kullanici_dogruladi, false, k);
  for (const [k, b] of Object.entries(DEFAULTS.bina_tipleri)) if (!k.startsWith('_')) assert.equal(b.kullanici_dogruladi, false, k);
  assert.match(DEFAULTS.formul.madde, /15193-1:2017/);
  assert.deepEqual(validateLpdLimits(LPD_LIMITS), []);
  assert.deepEqual(lpdProfiles(LPD_LIMITS), {}, 'örnek profiller denetimde kullanılmaz');
  assert.ok(Object.values(LPD_LIMITS.ornek).every((p) => /KURGUSAL|Kurgusal/.test(`${p.ad} ${p.kaynak}`)));
});

test('kullanıcı tablosu: varsayılanın üstüne birleşir, geçersiz değer reddedilir', () => {
  const r = parseDefaultsJson(JSON.stringify({ bina_tipleri: { buro: { tD: 2000 } }, kullanici_dogruladi: true }));
  assert.deepEqual(r.errors, []);
  assert.equal(r.table.bina_tipleri.buro.tD, 2000);
  assert.equal(r.table.bina_tipleri.buro.tN, 250, 'değişmeyen alan korunur');
  assert.equal(r.table.FO.secenekler.elle.FOC, 1);
  assert.ok(parseDefaultsJson('{bozuk').errors[0].includes('JSON'));
  assert.ok(parseDefaultsJson(JSON.stringify({ bina_tipleri: { x: { tD: 8000, tN: 2000 } } })).errors.some((e) => e.includes('tD + tN')));
  assert.ok(parseDefaultsJson(JSON.stringify({ FO: { secenekler: { y: { FOC: 1.4 } } } })).errors.length);
  assert.ok(parseDefaultsJson(JSON.stringify({ karartma: { p0: 1 } })).errors.length);
  assert.ok(parseLpdLimitsJson(JSON.stringify({ profiller: { a: { ad: 'A' } } })).errors.length, 'sınırsız profil reddedilir');
  const L = parseLpdLimitsJson(JSON.stringify({ profiller: { buro: { ad: 'Büro', lpd_max: 9 } } }));
  assert.deepEqual(L.errors, []);
  assert.equal(lpdProfiles(L.table).buro.lpd_max, 9);
  assert.equal(defaultsTable(null), DEFAULTS);
});

test('LENI kabul ölçütü: FD = FO = FC = 1 ise W_L = Pn·(tD + tN)/1000; LENI = W/A', () => {
  const z = zoneEnergy({ name: 'B1', A: 50, Pn: 600, tD: 2000, tN: 300, control: 'elle', daylight: 'yok', fc: 'yok', parasitic: 'yok' });
  assert.equal(z.method, 'basit');
  assert.equal(z.FO, 1); assert.equal(z.FD, 1); assert.equal(z.FC, 1);
  near(z.WL, 600 * 2300 / 1000);
  near(z.WP, 0);
  near(z.LENI, (600 * 2300 / 1000) / 50);
  near(z.lpd, 12);
  // bina tipinden saat (büro: tD 2250, tN 250; FA 0,2 → FO = FOC)
  const b = zoneEnergy({ A: 10, Pn: 100, profile: 'buro', control: 'elle', fc: 'yok' });
  assert.equal(b.tD, 2250); assert.equal(b.tN, 250);
  near(b.WL, 100 * 2500 / 1000);
  assert.deepEqual(b.issues, []);
});

test('W_L = Σ Pn·FC·FO·(tD·FD + tN)/1000 — tüm faktörlerle; W_P parazitik (güç ve varsayılan)', () => {
  const z = zoneEnergy({ A: 100, Pn: 1000, tD: 2000, tN: 500, FO: 0.9, FD: 0.7, fc: 'yaklasik', MF: 0.8, parasitic: 'guc', Ppc: 5, Pem: 2, te: 8760 });
  near(z.FC, 0.9);
  near(z.WL, (1000 * 0.9 * 0.9 * (2000 * 0.7 + 500)) / 1000);
  near(z.WP, (5 * (8760 - 2500) + 2 * 8760) / 1000);
  near(z.W, z.WL + z.WP);
  near(z.LENI, z.W / 100);
  const v = zoneEnergy({ A: 40, Pn: 0, tD: 1000, tN: 0, parasitic: 'varsayilan' });
  near(v.WP, (DEFAULTS.parazitik.varsayilan_kWh_m2.acil + DEFAULTS.parazitik.varsayilan_kWh_m2.kontrol) * 40);
  near(constantIlluminance({ fc: 'dogrusal', MF: 0.7 }).FC, fcLinear(0.7));
  assert.equal(constantIlluminance({ fc: 'elle', FC: 0.85 }).FC, 0.85);
  assert.equal(constantIlluminance({ fc: 'yaklasik' }).FC, 1, 'MF yoksa 1');
  const bad = zoneEnergy({ Pn: 10, tD: 8000, tN: 1000 });
  assert.ok(bad.issues.some((x) => x.includes('Alan')));
  assert.ok(bad.issues.some((x) => x.includes('ty')));
});

test('FO: FOC ve FA parçalı bağıntısı süreklidir; FA yoksa FO = FOC', () => {
  assert.equal(foFromFA(0.8, null), 0.8);
  near(foFromFA(0.8, 0), 1);
  near(foFromFA(0.8, 0.1), 1 - 0.2 * 0.1 / 0.2);
  near(foFromFA(0.8, 0.2), 0.8);
  near(foFromFA(0.8, 0.5), 0.5);
  near(foFromFA(0.8, 0.9), 0.1);
  near(foFromFA(0.8, 1), 0);
  for (const c of [0.8, 0.9, 1]) for (const a of [0.2, 0.9]) near(foFromFA(c, a - 1e-9), foFromFA(c, a), 1e-6, `süreklilik FOC ${c} FA ${a}`);
  const o = occupancyFactor({ control: 'elle_ac_otomatik_kapa', profile: 'buro' });
  assert.equal(o.FOC, 0.8); near(o.FA, 0.2); near(o.FO, 0.8);
  near(occupancyFactor({ control: 'otomatik_ac_kapa', FA: 0.4 }).FO, 0.9 + 0.2 - 0.4);
  assert.equal(occupancyFactor({ FO: 0.75 }).src, 'elle');
});

test('FD = 1 − FD,S·FD,C·(A_D/A); saat kaynağı', () => {
  const d = daylightFactor({ daylight: 'otomatik_karartma', FDS: 0.6, A: 100, AD: 40 });
  near(d.FD, 1 - 0.6 * DEFAULTS.FD.kontrol.otomatik_karartma.FDC * 0.4);
  assert.equal(daylightFactor({ daylight: 'yok', FDS: 0.6 }).FD, 1);
  near(daylightFactor({ daylight: 'elle', FDS: 0.5 }).FD, 1, 1e-12, 'A_D yoksa tasarruf sayılmaz (güvenli taraf)');
  assert.equal(usageHours({ tD: 100, tN: 10 }).src, 'elle');
  assert.equal(usageHours({}).tD, null);
});

test('sahne / kontrol grubu programı: W_L = FC·Σ h·Σ P_g·p(k)/1000, p(k) = p0 + (1 − p0)·k', () => {
  const groups = [{ id: 'C:P1/1', P: 200 }, { id: 'C:P1/2', P: 100 }];
  const full = newScene('Tam', 1), half = newScene('Yarım', 0.5, { 'C:P1/2': 0 });
  near(dimPower(0.5, 0.1), 0.55); assert.equal(dimPower(0, 0.1), 0); near(dimPower(1, 0.3), 1);
  const r = scheduleEnergy(groups, [{ scene: full, h: 1000 }, { scene: half, h: 500 }], { p0: 0 });
  near(r.E, 1000 * 300 + 500 * 200 * 0.5);
  near(r.perGroup['C:P1/2'], 1000 * 100);
  assert.equal(r.hours, 1500);
  const z = zoneEnergy({ A: 20, groups, schedule: [{ scene: full, h: 1000 }, { scene: half, h: 500 }], fc: 'elle', FC: 0.9, parasitic: 'guc', Ppc: 2, Pem: 0 }, { ...DEFAULTS, karartma: { p0: 0 } });
  assert.equal(z.method, 'program');
  near(z.Pn, 300, 1e-12, 'Pn grup toplamı');
  near(z.WL, 0.9 * (1000 * 300 + 500 * 200 * 0.5) / 1000);
  near(z.WP, 2 * (8760 - 1500) / 1000);
  assert.ok(scheduleEnergy(groups, [{ scene: full, h: 9000 }]).issues.length, 'ty aşımı bildirilir');
});

test('LENI toplamı: bina LENI = ΣW / ΣA; normZone temizler', () => {
  const r = leni([{ name: 'a', A: 10, Pn: 100, tD: 1000, tN: 0 }, { name: 'b', A: 30, Pn: 300, tD: 1000, tN: 1000 }]);
  near(r.WL, 100 + 600); near(r.A, 40); near(r.LENI, 700 / 40);
  const n = normZone({ name: ' X\u0001 ', A: '12', Pn: -5, profile: 'buro', schedule: [{ scene: 's1', h: '100' }, { h: 3 }], groups: [{ id: 'C:P/1', P: '40' }] });
  assert.equal(n.name, 'X'); assert.equal(n.A, 12); assert.equal(n.Pn, undefined);
  assert.deepEqual(n.schedule, [{ scene: 's1', h: 100 }]);
  assert.equal(n.groups[0].P, 40);
  assert.equal(normZone(null), null);
});

test('LPD = ΣP/A, normalize LPD = ΣP/(A·Ē/100); sınır denetimi ve bulgu', () => {
  const r = lpd({ P: 360, A: 40, Eavg: 450 });
  near(r.lpd, 9); near(r.lpdn, 2);
  assert.equal(lpd({ P: 10, A: 0 }).lpd, null);
  assert.equal(lpd({ P: 10, A: 5 }).lpdn, null);
  assert.equal(lpdCheck(r, null), null);
  assert.ok(lpdCheck(r, { lpd_max: 10 }).ok);
  const c = lpdCheck(r, { lpd_max: 8, lpdn_max: 1.5 });
  assert.equal(c.ok, false); assert.deepEqual(c.fails.map((x) => x.k), ['lpd', 'lpdn']);
  const f = lpdFindings([{ name: 'Oda', ...r }], { b: { ad: 'Büro', lpd_max: 8 } }, 'b');
  assert.equal(f.length, 1); assert.equal(f[0].code, 'AYD.LPD');
  assert.deepEqual(lpdFindings([{ name: 'Oda', ...r }], {}, ''), []);
  const ip = instancesPower([{ typeId: 'A' }, { typeId: 'A' }, { typeId: 'B' }], (i) => (i.typeId === 'A' ? 36 : null));
  assert.equal(ip.P, 72); assert.equal(ip.unknown, 1); assert.equal(ip.byType.get('A').n, 2);
});

test('MCB ani akım eşiği: Î = √2·m_min·In·k(tw); darbe tablosu enterpolasyonu (varsayılan temkinli k = 1)', () => {
  assert.equal(MCB_TRIP.B.min, 3); assert.equal(MCB_TRIP.C.min, 5); assert.equal(MCB_TRIP.D.min, 10);
  near(tripPeak('B', 16), Math.SQRT2 * 3 * 16);
  near(tripPeak('c', 10), Math.SQRT2 * 5 * 10);
  assert.equal(tripPeak('K', 16), null); assert.equal(tripPeak('B', 0), null);
  assert.equal(pulseFactor(200), 1, 'varsayılan temkinli');
  const t = [[100, 2], [500, 1.2], [1000, 1]];
  assert.equal(pulseFactor(50, t), 2); near(pulseFactor(300, t), 1.6); assert.equal(pulseFactor(5000, t), 1); assert.equal(pulseFactor(null, t), 1);
  near(tripPeak('B', 16, 300, { pulse: t }), Math.SQRT2 * 48 * 1.6);
  assert.deepEqual(parsePulseTable('500=1,2; 100=2; x=1; 200=-1'), [[100, 2], [500, 1.2]]);
  const cfg = normInrushCfg({ pulse: '100=2', pulseUser: true, warn: 5, U: 10 });
  assert.equal(cfg.pulseUser, true); assert.equal(cfg.warn, DEFAULT_INRUSH.warn); assert.equal(cfg.U, 230);
  assert.equal(normInrushCfg({ pulseUser: true }).pulseUser, false, 'k = 1 tablosu "kullanıcı verisi" sayılmaz');
});

test('MCB başına sürücü: ani akım ve sürekli akım sınırı; üretici tablosu önceliklidir', () => {
  const d = normDriver({ id: 'src1', Ipeak: 20, tw: 250, P: 46 }).driver;
  assert.equal(d.id, 'SRC1');
  const m = maxDriversPerMcb(d, { curve: 'C', In: 16 });
  assert.equal(m.by, 'ani'); assert.equal(m.n, Math.floor((Math.SQRT2 * 5 * 16) / 20));
  near(driverCurrent(d), 46 / (230 * 0.95));
  // büyük sürücü: sürekli akım sınırlar
  const big = normDriver({ id: 'BIG', Ipeak: 1, P: 1000 }).driver;
  const mb = maxDriversPerMcb(big, { curve: 'C', In: 10 });
  assert.equal(mb.by, 'surekli'); assert.equal(mb.n, Math.floor(10 / (1000 / (230 * 0.95))));
  const t = normDriver({ id: 'T', Ipeak: 20, maxPerMcb: { B16: 25, 'c 16': 40 } }).driver;
  assert.deepEqual(t.maxPerMcb, { B16: 25, C16: 40 });
  assert.equal(maxDriversPerMcb(t, { curve: 'B', In: 16 }).n, 25);
  assert.equal(maxDriversPerMcb(t, { curve: 'B', In: 16 }).by, 'uretici');
  assert.equal(maxDriversPerMcb(t, { curve: 'B', In: 10 }).by, 'ani', 'tabloda olmayan MCB → tahmin');
  assert.ok(normDriver({ id: 'X' }).errors.length, 'Ipeak ya da tablo gerekli');
  assert.ok(normDriver({ id: 'X', Ipeak: -1 }).errors.length);
  assert.ok(normDriver({ id: 'X', Ipeak: 3, maxPerMcb: { Z9: 3 } }).errors.length);
  assert.deepEqual(parseMcbKey('C 10'), { curve: 'C', In: 10 }); assert.equal(parseMcbKey('K10'), null);
  const p = parseDriversJson(JSON.stringify({ surucu: [{ id: 'a', Ipeak: 5 }, { id: '' }] }));
  assert.equal(p.drivers.length, 1); assert.ok(p.errors.length);
  assert.ok(normDriver(SAMPLE_DRIVER).driver.sample, 'örnek sürücü işaretli');
  assert.match(SAMPLE_DRIVER.name, /Kurgusal/);
});

test('devre ani akımı: tepe akımlar toplanır, karışık sürücü ve üretici tablosu, veri / MCB eksikliği', () => {
  const lib = new Map([['A', { id: 'A', Ipeak: 20, tw: 200, P: 30 }], ['B', { id: 'B', Ipeak: 10, tw: 400, P: 20 }], ['T', { id: 'T', maxPerMcb: { B16: 10 } }]]);
  const mcb = { curve: 'B', In: 16 };
  const Itr = Math.SQRT2 * 3 * 16;
  const r = circuitInrush({ drivers: { A: 2, B: 1 } }, lib, mcb);
  near(r.Ipk, 50); near(r.Itrip, Itr); near(r.ratio, 50 / Itr); assert.equal(r.tw, 400);
  assert.equal(r.status, 'ok');
  assert.equal(circuitInrush({ drivers: { A: 4 } }, lib, mcb).status, 'fail');
  assert.equal(circuitInrush({ drivers: { A: 3 } }, lib, mcb).nMax, 3);
  const w = circuitInrush({ drivers: { A: 3 } }, lib, mcb); // 60 / 67,9 = %88 → ok (uyarı %90)
  assert.equal(w.status, 'ok');
  assert.equal(circuitInrush({ drivers: { A: 3 } }, lib, mcb, { ...DEFAULT_INRUSH, warn: 0.8 }).status, 'warn');
  const tr = circuitInrush({ drivers: { T: 12 } }, lib, mcb);
  assert.equal(tr.by, 'uretici'); near(tr.ratio, 1.2); assert.equal(tr.status, 'fail');
  near(circuitInrush({ drivers: { A: 1, T: 5 } }, lib, mcb).ratio, 20 / Itr + 0.5, 1e-9, 'karışık: kullanım oranları toplanır');
  assert.equal(circuitInrush({ drivers: { T: 2 } }, lib, { curve: 'C', In: 10 }).status, 'unchecked', 'tablosu olmayan MCB');
  assert.equal(circuitInrush({ drivers: { A: 1 } }, lib, null).status, 'unchecked');
  assert.equal(circuitInrush({ drivers: { Z: 1 } }, lib, mcb).status, 'nodata');
  assert.deepEqual(circuitInrush({ drivers: { A: 1, Z: 2 } }, lib, mcb).unknown, ['Z']);
  assert.equal(circuitInrush({ drivers: {}, noDriver: 3 }, lib, mcb).status, 'nodata');
  assert.equal(circuitInrush({ drivers: {} }, lib, mcb).status, 'none');
  // eş zamanlılık çarpanı
  near(circuitInrush({ drivers: { A: 1 } }, lib, mcb, { ...DEFAULT_INRUSH, simultaneous: 2 }).Ipk, 40);
});

test('devre bağlı yükü ve kural bulguları: GUC karşılaştırması, ani akım (temkinli → uyarı, kullanıcı verisi → hata), MCB yok', () => {
  const loads = circuitLoads([
    { uid: 'u1', pano: 'P1', devre: '1', n: 1, P: 36, declared: null, drivers: { A: 1 } },
    { uid: 'u2', pano: 'P1', devre: '1', n: 1, P: 36, declared: null, drivers: { A: 1 } },
    { uid: 'u3', pano: 'P1', devre: '2', n: 2, P: 72, declared: 50, drivers: { A: 6 } },
    { uid: 'u4', pano: 'P1', devre: '3', n: 1, P: null, declared: 20, drivers: {}, noDriver: 1 },
    { uid: 'u5', pano: '', devre: '', n: 1, P: 36 },
  ]);
  const c1 = loads.get('P1/1');
  assert.equal(c1.n, 2); assert.equal(c1.P, 72); assert.equal(c1.nEmptyDeclared, 2); assert.deepEqual(c1.drivers, { A: 2 });
  assert.equal(loads.get('P1/3').unknownP, 1);
  const lib = new Map([['A', { id: 'A', Ipeak: 20, tw: 200, P: 30 }]]);
  const mcbOf = (p, d) => (d === '1' || d === '2' ? { curve: 'B', In: 16 } : null);
  const f = electricalFindings(loads, { lib, mcbOf });
  const codes = (k) => f.filter((x) => x.code === k);
  assert.equal(codes('AYD.GUCYOK').length, 1);
  assert.equal(codes('AYD.GUCYOK')[0].refs.circuit, '1');
  assert.equal(codes('AYD.GUCYOK')[0].fixCmd, 'AYDGUCYAZ');
  assert.equal(codes('AYD.GUC').length, 1, '50 W ≠ 72 W');
  assert.equal(codes('AYD.ANIAKIM').length, 1);
  assert.equal(codes('AYD.ANIAKIM')[0].severity, 'warning', 'darbe verisi yok → temkinli tahmin, uyarı');
  assert.match(codes('AYD.ANIAKIM')[0].message, /temkinli/);
  assert.deepEqual(codes('AYD.ANIAKIM')[0].refs.uids, ['u3']);
  assert.equal(codes('AYD.GUCBILINMIYOR').length, 1);
  assert.equal(codes('AYD.DEVRESIZ').length, 1);
  const f2 = electricalFindings(loads, { lib, mcbOf, cfg: normInrushCfg({ pulse: [[100, 1.05], [1000, 1]], pulseUser: true }) });
  assert.equal(f2.find((x) => x.code === 'AYD.ANIAKIM').severity, 'error');
  const f3 = electricalFindings(circuitLoads([{ uid: 'x', pano: 'P', devre: '9', n: 1, P: 10, declared: 10, drivers: { A: 1 } }]), { lib, mcbOf: () => null });
  assert.deepEqual(f3.map((x) => x.code), ['AYD.MCB']);
  assert.equal(f3[0].severity, 'unchecked');
  // tolerans içinde GUC farkı bulgu üretmez
  assert.deepEqual(electricalFindings(circuitLoads([{ pano: 'P', devre: '1', n: 1, P: 100, declared: 103 }]), {}), []);
});
