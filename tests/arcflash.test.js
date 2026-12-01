import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COEF, CONFIGS, arcFlash, iarc, varCf, enclosureCF, checkInputs, boundaryFromE, energyAt, jToCal, calToJ, EB, J_PER_CAL,
  interpolate, distanceExponent, boundaryForThreshold, TYPICAL, suggestTypical,
} from '../src/arcflash/ieee1584.js';
import { dcDoan, dguvAssess, defaultDguvSettings, kPof, DGUV } from '../src/arcflash/dguv.js';
import { runArcStudy, normalizeState, DEFAULT_STATE, normalizeBusCfg, protectionTime, ibfCases, arcCsv, applyTypical, iacCheck } from '../src/arcflash/study.js';
import { labelData, labelEntities, labelsPdf } from '../src/arcflash/labels.js';
import { arcRulePack, arcIssueToFinding, ARC_RULES } from '../src/rules/arc.js';
import { newTccDevice, tripModel } from '../src/tcc/devices.js';
import { validateRecord } from '../src/catalog.js';
import { validatePack, makeFinding } from '../src/rules.js';

const near = (a, b, tol) => Math.abs(a - b) <= tol;
const rel = (a, b, r) => Math.abs(a - b) <= r * Math.abs(b);

const D1 = { config: 'VCB', Voc_kV: 4.16, Ibf_kA: 15, G_mm: 104, D_mm: 914.4, H_mm: 1143, W_mm: 762, Dp_mm: 508 };
const D2 = { config: 'VCB', Voc_kV: 0.48, Ibf_kA: 45, G_mm: 32, D_mm: 609.6, H_mm: 610, W_mm: 610, Dp_mm: 254 };

// ---------------------------------------------------------------- katsayı dosyası yapısı
test('katsayı dosyası: tüm düzenler, tablo uzunlukları, kaynak / doğrulama işaretleri', () => {
  assert.deepEqual(COEF.configs, CONFIGS);
  for (const c of CONFIGS) {
    for (const v of ['600', '2700', '14300']) {
      assert.equal(COEF.table1[c][v].length, 10, `Tablo 1 ${c}/${v}`);
      assert.equal(COEF.tableE[v][c].length, 13, `Tablo 3–5 ${c}/${v}`);
      for (const x of [...COEF.table1[c][v], ...COEF.tableE[v][c]]) assert.ok(Number.isFinite(x));
    }
    assert.equal(COEF.table2[c].length, 7);
    assert.ok(c in COEF.verified);
  }
  for (const t of ['Typical', 'Shallow']) for (const c of ['VCB', 'VCBB', 'HCB']) assert.equal(COEF.table7[t][c].length, 3);
  assert.match(COEF.note, /IEEE 1584-2018/);
  assert.equal(COEF.verified.VCBB, false); // örnekle sınanmayan düzen doğrulanmış gibi gösterilmez
  assert.ok(TYPICAL.length >= 10 && TYPICAL.every((t) => t.G > 0 && t.D >= 305));
  assert.equal(suggestTypical(0.4).key, 'ag-pano');
  assert.equal(suggestTypical(11).key, 'og15-hucre');
});

test('birim dönüşümleri: 1 cal = 4,184 J; AFB eşiği 1,2 cal/cm² = 5,0208 J/cm²', () => {
  assert.equal(J_PER_CAL, 4.184);
  assert.ok(near(calToJ(1.2), 5.0208, 1e-12));
  assert.ok(near(EB, 5.0208, 1e-12));
  assert.ok(near(jToCal(calToJ(8)), 8, 1e-12));
  assert.ok(near(jToCal(12.552), 3, 1e-12));
  assert.ok(near((50 / 12.552) * EB, 20, 1e-12)); // eşitlik 7–10'daki 20 sabiti
});

// ---------------------------------------------------------------- Ek D.1 (OG) ve Ek D.2 (AG)
test('IEEE 1584-2018 Ek D.1 (4,16 kV VCB, 15 kA): ara ve son değerler', () => {
  const r = arcFlash({ ...D1, T_ms: 197, T_ms_min: 223 });
  assert.ok(r.ok && r.inRange, JSON.stringify(r.errors));
  const I = r.Iarc;
  assert.ok(near(I.Iarc600, 11.117, 5e-4)); assert.ok(near(I.Iarc2700, 12.816, 5e-4)); assert.ok(near(I.Iarc14300, 14.116, 5e-4));
  assert.ok(near(I.Iarc, 12.979, 5e-4));
  assert.ok(near(r.enc.W1, 27.632, 5e-4)); assert.ok(near(r.enc.H1, 45, 5e-4)); assert.ok(near(r.enc.EES, 36.316, 5e-4));
  assert.ok(near(r.CF, 1.284, 5e-4));
  assert.ok(near(r.full.E600, 8.652, 5e-4)); assert.ok(near(r.full.E2700, 11.977, 5e-4)); assert.ok(near(r.full.E14300, 13.367, 5e-4));
  assert.ok(near(r.full.E, 12.152, 5e-4));
  assert.ok(near(r.full.AFB600, 1285, 0.5)); assert.ok(near(r.full.AFB2700, 1591, 0.5)); assert.ok(near(r.full.AFB14300, 1707, 0.5));
  assert.ok(near(r.full.AFB, 1606, 0.5));
  assert.ok(near(r.VarCf, 0.047, 5e-4)); assert.ok(near(1 - 0.5 * r.VarCf, 0.977, 5e-4));
  assert.ok(near(I.reduced.Iarc600, 10.856, 5e-4)); assert.ok(near(I.reduced.Iarc2700, 12.515, 5e-4)); assert.ok(near(I.reduced.Iarc14300, 13.786, 5e-4));
  assert.ok(near(I.reduced.Iarc, 12.675, 5e-4));
  assert.ok(near(r.reduced.E600, 8.980, 5e-4)); assert.ok(near(r.reduced.E2700, 13.018, 5e-4)); assert.ok(near(r.reduced.E14300, 15.602, 5e-4));
  assert.ok(near(r.reduced.E, 13.343, 5e-4));
  assert.ok(near(r.reduced.AFB600, 1316, 0.5)); assert.ok(near(r.reduced.AFB2700, 1678, 0.5)); assert.ok(near(r.reduced.AFB14300, 1884, 0.5));
  assert.ok(near(r.reduced.AFB, 1704, 0.5));
  assert.equal(r.worst, 'reduced'); // büyük enerji azaltılmış akım senaryosunda
  assert.ok(near(r.E, 13.343, 5e-4)); assert.ok(near(r.E_cal, 13.343 / 4.184, 1e-3));
});

test('IEEE 1584-2018 Ek D.2 (480 V VCB, 45 kA): AG son ark akımı, CF, E, AFB', () => {
  const r = arcFlash({ ...D2, T_ms: 61.3, T_ms_min: 319 });
  assert.ok(r.ok && r.lv);
  assert.ok(near(r.Iarc.Iarc600, 32.449, 5e-4));
  assert.ok(near(r.Iarc.Iarc, 28.793, 5e-4));
  assert.ok(near(r.enc.W1, 24.016, 5e-4)); assert.ok(near(r.enc.EES, 24.016, 5e-4)); assert.ok(near(r.CF, 1.085, 5e-4));
  assert.equal(r.enc.type, 'Typical'); // derinlik 254 mm > 203,2 mm
  assert.ok(near(r.full.E, 11.585, 5e-4)); assert.ok(near(r.full.AFB, 1029, 0.5));
  assert.ok(near(r.VarCf, 0.247, 5e-4));
  assert.ok(near(r.Iarc.reduced.Iarc, 25.244, 5e-4));
  assert.ok(near(r.reduced.E, 53.156, 5e-4)); assert.ok(near(r.reduced.AFB, 2669, 0.5));
  assert.equal(r.worst, 'reduced');
});

test('ark süresi işlevi: tam / azaltılmış akımda ayrı okunur; 2 s sınırı yalnız istenirse', () => {
  const seen = [];
  const tripTime = (Ia, which) => { seen.push([which, Ia]); return { t_s: which === 'full' ? 0.0613 : 0.319, source: 'deneme' }; };
  const r = arcFlash({ ...D2, tripTime });
  assert.deepEqual(seen.map((s) => s[0]), ['full', 'reduced']);
  assert.ok(near(seen[0][1], 28.793, 5e-4)); assert.ok(near(seen[1][1], 25.244, 5e-4));
  assert.ok(near(r.reduced.E, 53.156, 5e-4));
  const slow = arcFlash({ ...D2, tripTime: () => ({ t_s: 5 }) });
  assert.equal(slow.reduced.T_ms, 5000); assert.equal(slow.reduced.capped, false);
  const cap = arcFlash({ ...D2, tripTime: () => ({ t_s: 5 }), capT_s: 2 });
  assert.equal(cap.reduced.T_ms, 2000); assert.equal(cap.reduced.capped, true); assert.equal(cap.reduced.T_raw_ms, 5000);
  assert.ok(rel(cap.reduced.E, slow.reduced.E * 0.4, 1e-9)); // E ∝ T
  const none = arcFlash({ ...D2, tripTime: () => null });
  assert.equal(none.ok, false);
  assert.match(none.errors.join(' '), /Açma süresi yok/);
});

// ---------------------------------------------------------------- sınır tutarlılığı
test('sınır tutarlılığı: AFB mesafesinde E = 1,2 cal/cm²; D büyüdükçe E azalır', () => {
  const p = { ...D2, T_ms: 100 };
  const r = arcFlash(p);
  const Eafb = energyAt(p, 'full', r.full.AFB);
  assert.ok(rel(Eafb, EB, 1e-9), `AG: ${Eafb}`);
  assert.ok(energyAt(p, 'full', 900) < energyAt(p, 'full', 600));
  const k12 = distanceExponent('VCB', 600);
  assert.ok(rel(energyAt(p, 'full', 1200) / energyAt(p, 'full', 600), 2 ** k12, 1e-9)); // E ∝ D^k12
  // OG: AFB ara değerlerden ara değerlenir — E(AFB) eşiğe yakın (ara değerleme farkı küçük)
  const q = { ...D1, T_ms: 200 };
  const h = arcFlash(q);
  assert.ok(rel(energyAt(q, 'full', h.full.AFB), EB, 0.03));
  // boundaryFromE: E(D) = Eb ise sınır D'dir
  assert.ok(rel(boundaryFromE(EB, 700, -1.6), 700, 1e-12));
  // kullanıcı eşiği sınırı < AFB (eşik > 1,2 cal/cm²)
  const b40 = boundaryForThreshold({ ...r, worst: 'full' }, calToJ(1.2));
  assert.ok(rel(b40, r.full.AFB, 1e-9));
  assert.ok(boundaryForThreshold({ ...r, worst: 'full' }, calToJ(8)) < r.full.AFB);
  assert.ok(near(interpolate(2.7, 1, 2, 3), 2, 1e-12)); assert.ok(near(interpolate(14.3, 1, 2, 3), 3, 1e-12));
});

test('muhafaza düzeltmesi: açık hava CF = 1, sığ muhafaza, 1244,6 mm sınırı', () => {
  assert.equal(enclosureCF({ config: 'VOA', Voc_kV: 0.4 }).CF, 1);
  const sh = enclosureCF({ config: 'VCB', Voc_kV: 0.4, H_mm: 355.6, W_mm: 304.8, Dp_mm: 100 });
  assert.equal(sh.type, 'Shallow');
  const ty = enclosureCF({ config: 'VCB', Voc_kV: 0.4, H_mm: 355.6, W_mm: 304.8, Dp_mm: 250 });
  assert.equal(ty.type, 'Typical'); assert.equal(ty.EES, 20);
  const big = enclosureCF({ config: 'HCB', Voc_kV: 13.8, H_mm: 1500, W_mm: 1500, Dp_mm: 900 });
  assert.deepEqual(big.clamped, ['W', 'H']);
  const c = checkInputs({ config: 'HCB', Voc_kV: 13.8, Ibf_kA: 20, G_mm: 152, D_mm: 914.4, H_mm: 1500, W_mm: 1500, Dp_mm: 900 });
  assert.equal(c.inRange, false); assert.match(c.warnings.join(' '), /1244,6|1244.6/);
  for (const cfg of CONFIGS) {
    const r = arcFlash({ config: cfg, Voc_kV: 0.4, Ibf_kA: 20, G_mm: 25, D_mm: 457.2, H_mm: 508, W_mm: 508, Dp_mm: 300, T_ms: 100 });
    assert.ok(r.ok && r.E > 0 && r.AFB > 0, cfg);
    assert.ok(r.Iarc.Iarc < 20 && r.Iarc.reduced.Iarc < r.Iarc.Iarc, cfg);
    assert.ok(varCf(cfg, 0.4) > 0);
  }
});

test('geçerlilik aralığı: hata ve uyarılar (madde 4.2)', () => {
  assert.ok(checkInputs({ ...D2, config: 'XYZ' }).errors.length);
  assert.ok(checkInputs({ ...D2, Ibf_kA: 0 }).errors.length);
  assert.ok(checkInputs({ ...D2, H_mm: '' }).errors.length);
  assert.equal(checkInputs({ ...D2, config: 'HOA', H_mm: null }).errors.length, 0); // açık havada muhafaza ölçüsü gerekmez
  assert.equal(checkInputs({ ...D2, Ibf_kA: 110 }).inRange, false);
  assert.equal(checkInputs({ ...D2, D_mm: 300 }).inRange, false);
  assert.equal(checkInputs({ ...D2, G_mm: 80 }).inRange, false);
  assert.equal(checkInputs({ ...D2, Voc_kV: 0.2 }).inRange, false);
  assert.equal(checkInputs({ ...D1, Ibf_kA: 70 }).inRange, false);
  assert.equal(checkInputs({ ...D2, W_mm: 100 }).inRange, false); // genişlik < 4·G
  assert.equal(checkInputs(D2).inRange, true);
  const r = iarc({ config: 'VCB', Voc_kV: 0.48, Ibf_kA: 45, G_mm: 32 });
  assert.equal(r.lv, true); assert.equal(r.reduced.Iarc600, r.Iarc600); // AG azaltılmış senaryoda Iarc_600 tam değer (eşitlik 6 payı)
});

// ---------------------------------------------------------------- DC (Doan) ve DGUV
test('DC ark: Doan E = 0,01·V·Iarc·T/D², Iarc = 0,5·Ibf; kutu çarpanı ×3', () => {
  const r = dcDoan({ Vsys_V: 125, Ibf_kA: 10, T_s: 0.1, D_mm: 457.2 });
  assert.ok(r.ok);
  assert.equal(r.Iarc_kA, 5);
  const E = (0.01 * 125 * 5000 * 0.1) / 45.72 ** 2;
  assert.ok(rel(r.E_cal, E, 1e-12));
  assert.ok(rel(r.E_J, E * 4.184, 1e-12));
  assert.ok(rel((0.01 * 125 * 5000 * 0.1) / (r.AFB_mm / 10) ** 2, 1.2, 1e-12)); // AFB'de 1,2 cal/cm²
  const b = dcDoan({ Vsys_V: 125, Ibf_kA: 10, T_s: 0.1, D_mm: 457.2, box: true });
  assert.equal(b.factor, 3); assert.ok(rel(b.E_cal, 3 * E, 1e-12));
  assert.match(b.note, /DC yöntemi yoktur/);
  assert.ok(rel(dcDoan({ Vsys_V: 125, Ibf_kA: 10, T_s: 0.1, D_mm: 457.2, box: true, boxFactor: 2 }).E_cal, 2 * E, 1e-12));
  assert.equal(dcDoan({ Vsys_V: 0, Ibf_kA: 10, T_s: 0.1, D_mm: 400 }).ok, false);
});

test('DGUV-I 203-077: W_LB = kP·√3·Un·Ik·tk, sınıf karşılaştırması, doğrulanmamış uyarısı', () => {
  assert.equal(DGUV.verified, false);
  assert.ok(DGUV.classes.every((c) => c.verified === false));
  const s = defaultDguvSettings();
  assert.ok(rel(kPof(0.3, s), s.kPa / 0.3 ** s.kPb, 1e-12));
  const r = dguvAssess({ Un_V: 400, Ik3_kA: 10, tk_s: 0.1, a_mm: 300, kP: 0.3, kT: 1, box: true });
  assert.ok(r.ok);
  assert.ok(rel(r.W_LB_kJ, (0.3 * Math.sqrt(3) * 400 * 10000 * 0.1) / 1000, 1e-12));
  assert.ok(rel(r.classes[0].W_LBaeq_kJ, DGUV.classes[0].W_LP_kJ, 1e-12)); // a = a_test, kT = 1
  assert.equal(r.pick, r.classes.find((c) => c.pass)?.key ?? null);
  assert.ok(r.unverified); assert.match(r.warnings.join(' '), /doğrulanacak/);
  const big = dguvAssess({ Un_V: 400, Ik3_kA: 50, tk_s: 1, a_mm: 300, kP: 0.3 });
  assert.equal(big.pick, null);
  assert.ok(!dguvAssess({ Un_V: 400, Ik3_kA: 10, tk_s: 0.1, a_mm: 300 }).ok); // kP ve R/X yok
  // uzaklık arttıkça eşdeğer dayanım artar
  const far = dguvAssess({ Un_V: 400, Ik3_kA: 10, tk_s: 0.1, a_mm: 600, kP: 0.3, kT: 1 });
  assert.ok(far.classes[0].W_LBaeq_kJ > r.classes[0].W_LBaeq_kJ);
});

// ---------------------------------------------------------------- çalışma (bara × mod)
function fakeSc() {
  const bus = (Ik3, Un = 400) => ({ Ik3, Un, Z1: { R: 0.003, X: 0.01 } });
  const perMode = new Map([
    ['N', { max: { buses: new Map([['P:ADP', bus(30000)], ['P:T1', bus(12000)]]) }, min: { buses: new Map([['P:ADP', bus(22000)], ['P:T1', bus(8000)]]) } }],
    ['G', { max: { buses: new Map([['P:ADP', bus(9000)], ['P:T1', bus(5000)]]) }, min: { buses: new Map([['P:ADP', bus(7000)], ['P:T1', bus(4000)]]) } }],
  ]);
  return {
    modes: [{ id: 'N', name: 'Normal' }, { id: 'G', name: 'Jeneratör' }], perMode,
    buses: [{ id: 'P:ADP', name: 'ADP', atMax: { Un: 400 } }, { id: 'P:T1', name: 'T1', atMax: { Un: 400 } }],
  };
}

test('çalışma: her bara × mod × Ibf max/min; TCC açma süresi; en kötü durum zarfı', () => {
  const dev = newTccDevice('ETU-LSIG', { name: 'Q0', In: 1600, settings: { Ir: 1, tr: 10, Isd: 4, tsd: 0.3, Ii: null } });
  const st = normalizeState(DEFAULT_STATE());
  st.buses['P:ADP'] = normalizeBusCfg({ prot: { src: 'tcc', id: dev.id } });
  st.buses['P:T1'] = normalizeBusCfg({ prot: { src: 'manual', t_s: 0.05 } });
  st.settings.engineer = 'Deneme Mühendis';
  const R = runArcStudy({ sc: fakeSc(), state: st, tcc: [dev] });
  assert.equal(R.rows.length, 8); // 2 bara × 2 mod × 2 durum
  const adp = R.buses.find((b) => b.id === 'P:ADP');
  assert.ok(adp.worst);
  const m = tripModel(dev);
  for (const r of adp.rows) {
    const s = r.res[r.which];
    assert.ok(rel(s.T_ms, m.tmax(s.Iarc * 1000) * 1000, 1e-9), 'süre TCC en geç açma eğrisinden');
    assert.match(r.Tsource, /TCC: Q0/);
  }
  assert.equal(adp.worst.E_J, Math.max(...adp.rows.map((r) => r.E_J)));
  const t1 = R.buses.find((b) => b.id === 'P:T1');
  assert.ok(t1.rows.every((r) => r.T_ms === 50));
  // jeneratör modunda düşük akım: ETU kısa gecikme bölgesine düşmeyebilir → uzun süre; zarf bunu yakalar
  assert.ok(['Normal', 'Jeneratör'].includes(adp.worst.modeName));
  assert.ok(R.issues.some((i) => i.code === 'ARC.IAC.NODATA'));
  const csv = arcCsv(R);
  assert.ok(csv.startsWith('﻿') && csv.includes('ADP') && csv.includes('Jeneratör'));
  const cases = ibfCases({ id: 'P:ADP' }, st.buses['P:ADP'], fakeSc(), { useMin: false });
  assert.equal(cases.length, 2);
});

test('çalışma: elle Ibf, 2 s uyarısı / sınırı, kullanıcı eşiği, eksik süre, model dışı', () => {
  const st = normalizeState(DEFAULT_STATE());
  st.buses['M:1'] = normalizeBusCfg({ name: 'Elle', Un_V: 400, Ibf_kA: 40, prot: { src: 'manual', t_s: 3 } });
  st.buses['M:2'] = normalizeBusCfg({ name: 'Süresiz', Un_V: 400, Ibf_kA: 20 });
  st.buses['M:3'] = normalizeBusCfg({ name: 'Uzak', Un_V: 400, Ibf_kA: 20, D: 200, prot: { src: 'manual', t_s: 0.1 } });
  let R = runArcStudy({ sc: null, state: st });
  assert.equal(R.rows.filter((r) => r.busId === 'M:1').length, 1);
  assert.ok(R.issues.some((i) => i.code === 'ARC.T2S' && i.busId === 'M:1' && /mühendislik kararı/.test(i.text)));
  assert.ok(R.issues.some((i) => i.code === 'ARC.THRESH' && /standart hükmü değildir/.test(i.text)));
  assert.ok(R.issues.some((i) => i.code === 'ARC.NOTIME' && i.busId === 'M:2'));
  assert.ok(R.issues.some((i) => i.code === 'ARC.RANGE' && i.busId === 'M:3'));
  const E3 = R.buses.find((b) => b.id === 'M:1').worst.E_J;
  st.settings.capT = true;
  R = runArcStudy({ sc: null, state: st });
  const w = R.buses.find((b) => b.id === 'M:1').worst;
  assert.equal(w.T_ms, 2000);
  assert.ok(rel(w.E_J, (E3 * 2) / 3, 1e-9));
  assert.ok(R.issues.some((i) => i.code === 'ARC.T2S' && /kesildi/.test(i.text)));
  assert.equal(protectionTime({ prot: { src: 'manual', t_s: '' } }, 1000), null);
  assert.equal(protectionTime({ prot: { src: 'tcc', id: 'yok' } }, 1000).t_s, null);
});

test('IEC TR 61641: beyan akımı ve süresi denetimi (elle ve katalog internalArc)', () => {
  const st = normalizeState(DEFAULT_STATE());
  st.buses['M:1'] = normalizeBusCfg({ name: 'P1', Un_V: 400, Ibf_kA: 40, prot: { src: 'manual', t_s: 0.5 }, iac: { Ip_kA: 30, t_s: 0.3, criteria: '1–5' } });
  st.buses['M:2'] = normalizeBusCfg({ name: 'P2', Un_V: 400, Ibf_kA: 20, prot: { src: 'manual', t_s: 0.1 }, enclosureId: 'gen-x' });
  const lookup = (id) => (id === 'gen-x' ? { id, kind: 'ENCLOSURE', internalArc: { Ip_kA: 25, t_s: 0.5, criteria: '1–7' } } : null);
  const R = runArcStudy({ sc: null, state: st, lookup });
  const f1 = R.issues.filter((i) => i.busId === 'M:1').map((i) => i.code);
  assert.ok(f1.includes('ARC.IAC.IP') && f1.includes('ARC.IAC.T'));
  const f2 = R.issues.filter((i) => i.busId === 'M:2' && i.code.startsWith('ARC.IAC'));
  assert.equal(f2.length, 0);
  assert.equal(R.buses.find((b) => b.id === 'M:2').iac.decl.from, 'katalog gen-x');
  // OG barada iç ark (AG pano) denetimi yapılmaz
  assert.equal(iacCheck({ rows: [{ Un_V: 11000, Ibf_kA: 10, res: { ok: false } }], worst: null }, normalizeBusCfg({})).findings.length, 0);
  // katalog şeması internalArc alanını tanır
  const v = validateRecord({ id: 'gen-x', kind: 'ENCLOSURE', description: 'Kurgusal pano', source: { type: 'user' }, internalArc: { Ip_kA: 25, t_s: 0.5, criteria: '1–7' } });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.ok(!v.warnings.some((w) => w.path === '/internalArc'));
});

test('kural paketi: geçerli paket, bulgu şeması ve madde atıfları; 40 cal/cm² standart atfı taşımaz', () => {
  const st = normalizeState(DEFAULT_STATE());
  st.buses['M:1'] = normalizeBusCfg({ name: 'P1', Un_V: 400, Ibf_kA: 40, prot: { src: 'manual', t_s: 3 } });
  const R = runArcStudy({ sc: null, state: st });
  const pack = arcRulePack(() => R);
  assert.deepEqual(validatePack(pack), []);
  const all = pack.rules.flatMap((r) => [].concat(r.check({}, {}) || []));
  assert.ok(all.length >= 2);
  for (const raw of all) {
    const f = makeFinding(raw, {}, pack);
    assert.ok(f.id && f.code.startsWith('ARC.') && f.message);
  }
  assert.equal(ARC_RULES['ARC.THRESH'].clause, '');
  assert.match(ARC_RULES['ARC.T2S'].clause, /Ek B/);
  const p = arcIssueToFinding({ code: 'ARC.RANGE', severity: 'warning', text: 'x', busId: 'P:ADP', bus: 'ADP' });
  assert.equal(p.refs.panel, 'ADP');
  assert.equal(arcRulePack(() => null).rules[0].check({}, {}), null);
});

// ---------------------------------------------------------------- etiket
test('etiket: yalnız E + çalışma mesafesi + sınırlar; KKD kategorisi yok; zorunlu alanlar; model dışı etiket yok', async () => {
  const st = normalizeState(DEFAULT_STATE());
  st.buses['M:1'] = normalizeBusCfg({ name: 'P1', Un_V: 400, Ibf_kA: 20, prot: { src: 'manual', t_s: 0.1 }, approach: { limited_mm: 1067, restricted_mm: 305 }, equipLabel: 'Ana pano' });
  st.buses['M:2'] = normalizeBusCfg({ name: 'P2', Un_V: 400, Ibf_kA: 20, D: 200, prot: { src: 'manual', t_s: 0.1 } });
  st.buses['M:3'] = normalizeBusCfg({ name: 'DC1', dc: { on: true, V: 220, Ibf_kA: 8, T_s: 0.2, box: true }, Un_V: 220, Ibf_kA: 8 });
  const R = runArcStudy({ sc: null, state: st });
  const b1 = R.buses.find((b) => b.id === 'M:1');
  const noEng = labelData(b1, st.settings, { version: '0.8.1', date: '2026-12-01' });
  assert.equal(noEng.ok, false); assert.match(noEng.reason, /sorumlu mühendis/);
  st.settings.engineer = 'Deneme';
  const L = labelData(b1, st.settings, { version: '0.8.1', date: '2026-12-01' });
  assert.ok(L.ok);
  const text = [...L.lines.map((l) => `${l.k} ${l.v}`), ...L.foot].join('\n');
  assert.match(text, /cal\/cm²/); assert.match(text, /1067 mm/); assert.match(text, /305 mm/); assert.match(text, /400 V AC/);
  assert.doesNotMatch(text, /kategori\s*[0-4]|PPE category\s*[0-4]|HRC/i);
  assert.match(text, /KKD kategorisi verilmez/);
  assert.match(text, /2026-12-01/); assert.match(text, /VoltCAD 0\.8\.1/); assert.match(text, /Normal|elle/);
  assert.ok(text.includes(String(Math.round(b1.worst.AFB_mm))));
  assert.equal(L.signal, 'UYARI / WARNING');
  assert.equal(labelData(R.buses.find((b) => b.id === 'M:2'), st.settings, { version: '1' }).ok, false); // D < 305 mm
  const Ldc = labelData(R.buses.find((b) => b.id === 'M:3'), st.settings, { version: '1' });
  assert.ok(Ldc.ok && Ldc.dc); assert.match(Ldc.foot.join(' '), /DC yöntemi yoktur/); assert.match(Ldc.lines[2].v, /V DC/);
  const tr = labelData(b1, { ...st.settings, labelLang: 'tr', thresholdCal: 0.1 }, { version: '1' });
  assert.equal(tr.signal, 'TEHLİKE'); assert.ok(tr.danger);
  const ents = labelEntities(L, { x: 10, y: 20, W: 148, H: 105 });
  assert.ok(ents.length > 10 && ents.every((e) => e.layer === 'E-ARK'));
  assert.ok(ents.some((e) => e.type === 'TEXT' && /cal\/cm²/.test(e.text)));
  const bytes = await labelsPdf([L, Ldc]);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
});

test('durum normalleştirme ve tipik sınıf uygulama', () => {
  const st = normalizeState({ settings: { thresholdCal: 25 }, buses: { 'P:A': { config: 'HCB' } } });
  assert.equal(st.settings.thresholdCal, 25); assert.equal(st.settings.capT, false);
  assert.equal(st.buses['P:A'].config, 'HCB'); assert.equal(st.buses['P:A'].prot.src, 'manual');
  const c = applyTypical(normalizeBusCfg({}), 'ag-hucre');
  assert.equal(c.G, 32); assert.equal(c.D, 609.6);
  assert.equal(normalizeState(null).version, 1);
});
