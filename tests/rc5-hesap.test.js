// rc5: bağımsız Rust karşılaştırmasında bulunan hesap hataları (döngü empedansı, 125 A üstü cihaz, ısıl dayanım, Ik, harmonik)
import test from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelCsv, panelEntities, panelStatus } from '../src/panel.js';
import { setup, change, settle } from './_diyalog.js';
import { showCalcKind } from '../src/ui/calc-panel.js';
import { CadDocument } from '../src/document.js';
import { levelText } from '../src/selectivity.js';
import { icnStatus } from '../src/rules/panel-level.js';
import { analyzeCabinet, ratingCheck, panelRating, summaryLines } from '../src/cabinet.js';
import { scheduleRow, panelTotals } from '../src/agent/tools/elec-panel.js';
import { projectShortCircuit } from '../src/sc60909.js';
import { buildNetModel } from '../src/net/model.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { annexE2024 } from '../src/harmonics.js';
import { dimensionProject } from '../src/net/dimension.js';
import { shortCircuitCalc } from '../src/agent/tools/elec-sc.js';

const pano = (o = {}, circuits = []) => ({ ...newPanel(), sys: 'TN-S', Ze: 0.05, supply: 'trafo', ...o, feeder: { cable: 'NYY 5x16', L: 0, S: 16, mat: 'Cu', ...(o.feeder || {}) }, circuits });
const devre = (o = {}) => ({ no: '1', desc: 'Isıtıcı', kind: 'diger', phase: '3F', P: 30, cos: 1, L: 117, S: 16, cable: 'NYY 5x16', curve: 'C', In: 63, rcd: false, ...o });
const yakin = (a, b, tol = 1e-4) => assert.ok(Math.abs(a - b) <= tol * Math.abs(b), `${a} ≠ ${b}`);
const boyut = (list, settings = {}) => dimensionProject({ list, source: null }, { settings: { onlyIncrease: true, ...settings } });

test('döngü empedansı: XLPE 90 °C → c = 1,28; PVC 1,2 aynı kalır (satır, besleme, BOYUTLANDIR)', () => {
  const R = (c, L, S) => Math.hypot((2 * c * L) / (56 * S), (2 * 0.08 * L) / 1000);
  const satir = (cable) => computeProject([pano({}, [devre({ cable })])]).get('TP-1').rows[0].loop;
  const x = satir('N2XH 5x16'), p = satir('NYY 5x16');
  yakin(x.Zs, 0.05 + R(1.28, 117, 16)); yakin(p.Zs, 0.05 + R(1.2, 117, 16));
  assert.equal(p.ok, true); assert.equal(x.ok, false); // 63·10·Zs: PVC < 230 V, XLPE > 230 V
  // besleme kablosundan türetilen Ze ve üst panodaki çıkış satırı
  const zincir = (cable) => computeProject([pano({ Ze: 0.1 }), pano({ name: 'TP-2', parent: 'TP-1', Ze: '', feeder: { cable, L: 80, S: 25 } }, [devre({ L: 10 })])]);
  const zx = zincir('N2XH 5x25'), zp = zincir('NYY 5x25');
  yakin(zx.get('TP-2').Ze, 0.1 + R(1.28, 80, 25)); yakin(zp.get('TP-2').Ze, 0.1 + R(1.2, 80, 25));
  yakin(zx.get('TP-1').rows[0].loop.Zs, 0.1 + R(1.28, 80, 25));
  const d = (cable) => boyut([pano({}, [devre({ cable, sizeLock: true })])]).rows[0].criteria.c3.Zs;
  yakin(d('N2XH 5x16'), x.Zs); yakin(d('NYY 5x16'), p.Zs);
  // asistan: zincir kipinde yalıtım döngüye de girer
  const z = (insulation) => shortCircuitCalc(null, { mode: 'chain', source: { Sr_kVA: 400, uk_pct: 4 }, cables: [{ L_m: 100, S_mm2: 25, insulation }] }).nodes[1].Ze_ohm;
  assert.ok(z('XLPE') > z('PVC') * 1.05);
});

test('125 A üstü koruma: kompakt şalter, Ia = 1,2·Ii (Ii yoksa 1,2·10·In); 125 A ve altı MCB aynı kalır', () => {
  const kur = (feeder) => [pano({ Ze: 0.08 }), pano({ name: 'TP-2', parent: 'TP-1', Ze: '', feeder: { cable: 'NYY 5x150', L: 10, S: 150, In: 250, curve: 'C', ...feeder } }, [devre({ P: 60, L: 5, S: 35, cable: 'NYY 5x35', In: 100, curve: 'B' })])];
  const satir = (f) => computeProject(kur(f)).get('TP-1').rows[0];
  const a = satir({});
  yakin(a.loop.Ia, 3000); assert.equal(a.loop.ok, false); assert.ok(a.mccb && a.IiAssumed); // eskiden 10·In = 2500 A → 208 V "UYGUN"
  const b = satir({ Ii: 1500 });
  yakin(b.loop.Ia, 1800); assert.equal(b.loop.ok, true); assert.equal(b.IiAssumed, false);
  assert.equal(satir({ Ii: 6 }).loopMiss, 'II'); // kat olarak yazılmış: denetlenemez
  const c = satir({ In: 100 });
  yakin(c.loop.Ia, 1000); assert.equal(c.mccb, undefined);
  yakin(satir({ In: 100, devKind: 'MCCB', Ii: 600 }).loop.Ia, 720);
  // etiket: çizim, CSV, asistan, kayıp listesi
  const list = kur({ Ii: 1500 });
  assert.match(panelCsv(list[0], list), /MCCB 250/); assert.match(panelCsv(list[0], list), /UYGUN \(MCCB\)/);
  const { entities } = panelEntities(new CadDocument(), list[0], [0, 0], 250, list);
  assert.ok(entities.some((e) => e.text === 'MCCB 250 A')); assert.ok(!entities.some((e) => /^C250/.test(e.text || '')));
  assert.equal(scheduleRow(list[0], b).device, 'MCCB');
  assert.match(computeProject(list).get('TP-2').mainSelUp, /MCCB 250/);
  // BOYUTLANDIR aynı Ia'yı kullanır; ayar değişince önbellekteki eski model kullanılmaz
  const ia = (f) => boyut(kur(f)).rows.find((r) => r.virtual).Ia;
  yakin(ia({}), 3000); yakin(ia({ Ii: 1500 }), 1800); yakin(ia({ Ii: 2000 }), 2400); yakin(ia({ In: 100 }), 1000);
  assert.equal(boyut(kur({ Ii: 6 })).rows.find((r) => r.virtual).criteria.c3.status, 'unchecked');
});

test('125 A üstü motor devresi: ani açmama 0,8·Ii; Ii girilmeden sonuç eskisinden iyi olamaz', () => {
  const m = (o) => computeProject([pano({}, [devre({ kind: 'motor', desc: 'Pompa', P: 75, eta: 0.95, kst: 6, cos: 0.87, S: 95, cable: 'NYY 5x95', In: 160, ...o })])]).get('TP-1').rows[0].motor;
  yakin(m({}).noTrip, 800); yakin(m({ curve: 'D' }).noTrip, 1280); yakin(m({ Ii: 1600 }).noTrip, 1280); yakin(m({ In: 125 }).noTrip, 625);
});

test('ısıl dayanım kartı ve asistan: t < 0,1 s denetlenemez; k kesite göre (PVC > 300 mm²: 103 / 68)', async () => {
  setup([]);
  showCalcKind('therm'); await settle();
  const box = document.querySelector('#tab-calc'), [I, s, S] = box.querySelectorAll('input'), k = box.querySelectorAll('select')[1];
  const kart = async (o) => { for (const [el, v] of [[I, o.I], [s, o.t], [S, o.S]]) await change(el, String(v)); k.value = o.k || 'Cu-PVC'; k.fire('change'); await settle(); return box.textContent; };
  const kisa = await kart({ I: 20, t: 0.02, S: 25 }); // Ik²·t = 8·10⁶ < (115·25)²: eskiden UYGUN
  assert.doesNotMatch(kisa, /UYGUN/); assert.match(kisa, /434\.5\.2/);
  assert.doesNotMatch(await kart({ I: 20, t: 0.02, S: 16 }), /UYGUN/);
  assert.match(await kart({ I: 5, t: 0.1, S: 16 }), /UYGUN/);
  const b = await kart({ I: 44, t: 1, S: 400 }); // 115·400 = 46 kA, doğrusu 103·400 = 41,2 kA
  assert.match(b, /41,2 kA/); assert.match(b, /UYGUN DEĞİL/); assert.match(b, /427,18/);
  assert.match(await kart({ I: 44, t: 1, S: 400, k: 'Cu-XLPE' }), /57,2 kA/);
  const arac = (t_s, S_mm2 = 25) => shortCircuitCalc(null, { mode: 'chain', source: { Sr_kVA: 630, uk_pct: 4 }, t_s, cables: [{ L_m: 10, S_mm2 }] });
  const a = arac(0.02), t = a.nodes[1].thermal;
  assert.equal(t.ok, null); assert.ok(a.uyarilar.some((w) => /434\.5\.2/.test(w)));
  assert.equal(arac(0.02, 1.5).nodes[1].thermal.ok, null);
  assert.equal(arac(0.2, 1.5).nodes[1].thermal.ok, false); assert.equal(arac(0.2, 240).nodes[1].thermal.ok, true);
});

test('yalnız Ze: U0/Ze en büyük kısa devre akımı değildir — uygun kanıtı olmaz, uygunsuzluğu gösterebilir', () => {
  const kur = (Ze, o = {}, c = {}) => { const p = pano({ Ze, mainIn: 160, mainKind: 'MCCB', mainIi: 1600, ...o }, [devre({ In: 16, curve: 'B', ...c })]); return { p, r: computeProject([p]).get('TP-1') }; };
  // seçicilik: Ik = 230/0,2 = 1150 A ≤ Is = 1280 A → eskiden "tam"
  const a = kur(0.2);
  assert.equal(a.r.Ik, null); yakin(a.r.IkLow, 1150); assert.equal(a.r.rows[0].sel.level, 'kısmi?');
  const b = kur(0.05).r.rows[0].sel; // 4600 A > 1280 A: tam olmadığı kesin
  assert.equal(b.level, 'kısmi'); assert.match(levelText(b), /Ik ≥ 4\.600 A/);
  const c = kur(0.2, { Ik3: 1.2 }); assert.equal(c.r.Ik, 1200); assert.equal(c.r.rows[0].sel.level, 'tam'); // Ik3 girilince aynı
  // kesme kapasitesi
  assert.equal(icnStatus(a.p, a.r).ok, null); assert.equal(panelTotals(a.p, a.r).icn_ok, null);
  assert.equal(panelTotals(a.p, a.r).Ik_max_A, null); assert.equal(panelTotals(a.p, a.r).Ik_low_A, 1150);
  const d = kur(0.02, { Icn: 6 }); // 11,5 kA > 6 kA
  assert.equal(icnStatus(d.p, d.r).ok, false); assert.equal(panelTotals(d.p, d.r).icn_ok, false);
  assert.ok(panelStatus(d.p, d.r).level.some((q) => q.code === 'PNL.ICN' && /U0\/Ze = 11,5/.test(q.text)));
  // pano gövdesi (Icw, Ipk): 11,5 kA ≤ 12 kA → eskiden uygun
  const kab = (Icw) => ratingCheck(d.p, d.r, { ...panelRating(d.p), Icw });
  assert.equal(kab(12).okIcw, null); assert.equal(kab(12).okIpk, null); assert.equal(kab(12).IkA, null); assert.equal(kab(10).okIcw, false);
  const bul = (Icw) => analyzeCabinet({ pn: { ...d.p, iec61439: { Icw } }, res: d.r }).findings.filter((x) => x.code === 'PANO.ICW').map((x) => x.severity);
  assert.deepEqual(bul(12), ['unchecked']); assert.deepEqual(bul(10), ['error']);
  assert.deepEqual(bul(undefined), ['unchecked']); // dayanım da girilmemiş: bulgu sessizce kaybolmaz
  assert.ok(summaryLines(analyzeCabinet({ pn: d.p, res: d.r })).some((s) => /KONTROL EDİLEMEDİ/.test(s) && /U0\/Ze/.test(s)));
  // BOYUTLANDIR: ölçüt 2 yalnız alt sınırla uygun olamaz
  const R = boyut([a.p]).rows[0]; assert.equal(R.IkmaxStart, null); assert.notEqual(R.criteria.c2.status, 'ok');
});

test('BOYUTLANDIR, 3. harmonik: In ve 1,45 koşulu Ek E ile düzeltilmiş kapasiteyle (faz ve nötr esası, iki tablo)', () => {
  // Ib = 33 A, In = 40 A, NYY 6 mm² (C, 30 °C): Iz = 41 A
  const kos = (thd3, annexE, S) => { const p = pano({}, [devre({ P: 22.863, S, cable: `NYY 5x${S}`, In: 40, L: 5, thd3, sizeLock: true })]); return boyut([p], { annexE }).rows[0].criteria.c1; };
  for (const [e, thd, k] of [['2009', 20, 0.86], ['2009', 33, 0.86], ['2009', 40, 0.86 / 1.2]]) {
    const c = kos(thd, e, 6);
    yakin(c.IzH, 41 * k, 1e-3); assert.equal(c.status, 'bad', `${e} %${thd}`); // eskiden yalnız Ib / k ≤ Iz → uygun (%20, %33)
    assert.equal(kos(thd, e, 16).status, 'ok');
  }
  for (const thd of [20, 33, 40]) { const c = kos(thd, '2024', 6), a = annexE2024(33, 0.33 * thd); yakin(c.IzH, 41 * a.kEq, 1e-3); assert.equal(c.status, 41 * a.kEq < 40 ? 'bad' : 'ok'); }
  for (const thd of [0, 15]) { const c = kos(thd, '2009', 6); assert.equal(c.IzH, undefined); assert.equal(c.status, 'ok'); }
});

test('faz başına besleme düşümü: aynı fazda farklı cosφ → P ve Q ayrı toplanır; aynı cosφ değişmez', () => {
  const tek = (no, phase, P, cos) => devre({ no, phase, P, cos, L: 1, S: 10, cable: 'NYY 3x10', In: 63 });
  const kur = (c) => computeProject([pano({ ks: 1, feeder: { cable: 'NYY 5x10', L: 50, S: 10 } }, c)]).get('TP-1');
  const a = kur([tek('1', 'L1', 10, 1), tek('2', 'L2', 5, 1), tek('3', 'L2', 5, 0.6)]).feed.ph;
  // elle: SL2 = √(10² + 6,667²) = 12,02 kVA (aritmetik 5 + 8,33 = 13,33 değil)
  const Q = 5 * (0.8 / 0.6), I = [[10, 0], [10, -Q], [0, 0]].map((v) => v.map((x) => (x * 1000) / (400 / Math.sqrt(3))));
  const [R, X] = [50 / 560, 0.004], h = Math.sqrt(3) / 2;
  const du = (i) => { const [p, q, r] = [I[i], I[(i + 1) % 3], I[(i + 2) % 3]]; const re = 2 * p[0] - (q[0] + r[0]) / 2 + h * (q[1] - r[1]), im = 2 * p[1] - (q[1] + r[1]) / 2 + h * (r[0] - q[0]); return (100 * (re * R - im * X)) / (400 / Math.sqrt(3)); };
  yakin(a.L1, du(0), 1e-3); yakin(a.L2, du(1), 1e-3); yakin(a.L1, 1.585, 2e-3); yakin(a.L2, 2.546, 2e-3);
  // tali pano üzerinden de aynı faz yükü
  const alt = [tek('1', 'L1', 10, 1), tek('2', 'L2', 5, 1), tek('3', 'L2', 5, 0.6)];
  const ust = computeProject([pano({ ks: 1, feeder: { cable: 'NYY 5x10', L: 50, S: 10 } }), pano({ ks: 1, name: 'TP-2', parent: 'TP-1', Ze: '', feeder: { cable: 'NYY 5x10', L: 5, S: 10 } }, alt)]).get('TP-1').feed.ph;
  yakin(ust.L2, a.L2, 1e-3); yakin(ust.L1, a.L1, 1e-3);
});

test('OG şebeke besleyicisi: cQ = 1,10, AG tarafındaki c = 1,05 olsa da', () => {
  const src = { Sr: 1000, uk: 6, Pk: 10, SkQ: 50, Ur: 400 };
  const Ik = (c) => projectShortCircuit({ ...src, c }, []).source.bus.Ik3;
  yakin(Ik(1.05), 19000, 1e-3); // eskiden 19,24 kA
  yakin(shortCircuitCalc(null, { mode: 'chain', source: { Sr_kVA: 1000, uk_pct: 6, Pk_kW: 10, SkQ_MVA: 50, c: 1.05 }, cables: [] }).nodes[0].Ik3_kA, 19, 1e-3);
});

test('KISADEVRE: XLPE kabloda en küçük akım en az 90 °C iletkenle; PVC ve elle girilen θe değişmez', () => {
  const src = { Sr: 630, uk: 4, Pk: 6.5, SkQ: 500, c: 1.1, Ur: 400 };
  const kur = (cable, ins, settings = {}) => { const list = [pano({ Ze: '' }), pano({ name: 'TP-2', parent: 'TP-1', Ze: '', feeder: { cable, L: 80, S: 16, ...(ins ? { ins } : {}) } }, [devre()])]; return scAnalyze(buildNetModel({ project: { list, source: src }, net: { system: 'TN-S' } }), { settings }).buses.find((b) => b.name === 'TP-2').Ik1min; };
  const at = (th) => kur('NYY 5x16', null, { thetaE: th });
  yakin(kur('N2XH 5x16'), at(90), 1e-9); yakin(kur('NYY 5x16', 'XLPE'), at(90), 1e-9);
  assert.ok(kur('N2XH 5x16') < at(80)); yakin(kur('NYY 5x16'), at(80), 1e-9);
  yakin(kur('N2XH 5x16', null, { thetaE: 70 }), at(70), 1e-9);
});
