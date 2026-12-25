// IEC 61660-1 DC kısa devre (src/dc/sc61660.js) ve DC ark (src/arcflash/dcarc.js)
// Örnek: IEC 61660-3 / 61660-2 tarzında kendi örneğimiz — 220 V akü + 400 V AC beslemeli üç fazlı köprü doğrultucu.
// Şekillerden okunan değerler (akü tpB, τ1B) testte girdi olarak verilir; beklenen değerler elle (bağımsız) hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  approxCurrent, batteryContribution, rectifierContribution, customContribution, combine, dcShortCircuit, acImpedance, batteryRise, fitTau1, sampleCurve,
} from '../src/dc/sc61660.js';
import { doanArc, stokesArc, stokesVarc, dcArc, BOX_DEFAULTS } from '../src/arcflash/dcarc.js';
import { dcDoan } from '../src/arcflash/dguv.js';

const within = (a, b, tol = 0.03) => Math.abs(a - b) <= tol * Math.abs(b);
const near = (a, b, msg, tol = 0.03) => assert.ok(within(a, b, tol), `${msg}: ${a} ≉ ${b} (±%${tol * 100})`);

// --------------------------------------------------------------- girdiler (örnek)
const BAT = { UnB_V: 220, RB_ohm: 0.040, RBL_ohm: 0.010, LBBr_H: 100e-6, tp_s: 0.008, tau1_s: 0.002, name: 'Akü' };
const REC = { UnN_V: 400, c: 1.1, RN_ohm: 0.004, XN_ohm: 0.016, RDBr_ohm: 0.003, LDBr_H: 0, name: 'Doğrultucu' };
// elle hesaplanan beklenen değerler (bağımsız hesap, 4 anlamlı basamak)
const EXP = {
  ipB: 5021.7, IkB: 4389.0, // EB = 231 V, RBBr = 0,046 Ω, RBBr + 0,1·RB = 0,050 Ω (Denk. 22)
  rho: 0.375, lambda: 0.96515, IkD: 20076, kappa: 1.40132, ipD: 28133, tpD_ms: 10.204, tau1D_ms: 3.2533, tau2D_ms: 6.2745, // Denk. 13–19, 55
};

test('yaklaşım işlevi: i(0) = 0, i(tp) = ip, sonsuzda Ik, τ2 sonrasında Ik + (ip − Ik)/e', () => {
  const s = { ip: 1000, tp: 0.01, tau1: 0.003, tau2: 0.05, Ik: 600 };
  assert.equal(approxCurrent(s, 0), 0);
  near(approxCurrent(s, s.tp), 1000, 'tepe', 1e-12);
  near(approxCurrent(s, 10), 600, 'yarı kalıcı', 1e-9);
  near(approxCurrent(s, s.tp + s.tau2), 600 + 400 / Math.E, 'τ2', 1e-12);
  // yükselme: 1 − e^(−t/τ1) biçimi
  const t = 0.004;
  near(approxCurrent(s, t), 1000 * (1 - Math.exp(-t / 0.003)) / (1 - Math.exp(-0.01 / 0.003)), 'yükselme', 1e-12);
});

test('akü katkısı (§2.5): ipB, IkB elle hesapla ±%3; Şekil 10 değerleri girdi', () => {
  const b = batteryContribution(BAT);
  assert.ok(b.ok, b.errors?.join());
  near(b.EB, 231, 'EB', 1e-12);
  near(b.RBBr, 0.046, 'RBBr', 1e-12);
  near(b.ip, EXP.ipB, 'ipB');
  near(b.Ik, EXP.IkB, 'IkB');
  near(b.ip, 231 / 0.046, 'ipB tam', 1e-9);
  near(b.Ik, 0.95 * 231 / 0.05, 'IkB tam', 1e-9);
  assert.equal(b.tp, 0.008); assert.equal(b.tau1, 0.002); assert.equal(b.tau2, 0.1);
  assert.equal(b.approx, false);
  near(b.invDelta, 2 / (0.046 / 100e-6 + 1 / 0.03), '1/δB', 1e-12);
});

test('akü: Şekil 10 girilmezse fiziksel model — tp L ile artar, τ1 < tp, "yaklaşık" uyarısı', () => {
  const a = batteryContribution({ ...BAT, tp_s: null, tau1_s: null, LBBr_H: 20e-6 });
  const b = batteryContribution({ ...BAT, tp_s: null, tau1_s: null, LBBr_H: 200e-6 });
  assert.ok(a.approx && b.approx);
  assert.ok(a.warnings.some((w) => /Şekil 10/.test(w)));
  assert.ok(b.tp > a.tp, 'endüktans arttıkça tepe zamanı artar');
  assert.ok(a.tau1 < a.tp && b.tau1 < b.tp);
  assert.ok(a.tp > 0 && a.tp < 0.1);
  // kapalı biçim tepe zamanı sayısal en büyükle uyumlu
  const T = 200e-6 / 0.046, TB = 0.03, al = b.Ik / b.ip;
  const i = (t) => al * (1 - Math.exp(-t / T)) + (1 - al) * TB / (TB - T) * (Math.exp(-t / TB) - Math.exp(-t / T));
  let best = 0, bt = 0;
  for (let k = 1; k < 200000; k++) { const t = k * 1e-6; const v = i(t); if (v > best) { best = v; bt = t; } }
  near(b.tp, bt, 'model tp', 0.01);
  // fitTau1: tam üstel eğriyi geri bulur
  const tau = 0.003, tp = 0.01;
  near(fitTau1((t) => (1 - Math.exp(-t / tau)) / (1 - Math.exp(-tp / tau)), tp), tau, 'τ1 uydurma', 0.01);
  const r = batteryRise({ T: 1e-4, alpha: 0.8 });
  assert.ok(r.tp > 0 && r.tau1 > 0 && !r.monotonic);
});

test('doğrultucu katkısı (§2.4): λD, IkD, κD, ipD, tpD, τ1D, τ2D elle hesapla ±%0,05', () => {
  const r = rectifierContribution(REC);
  assert.ok(r.ok, r.errors?.join());
  near(r.rho, EXP.rho, 'ρ', 1e-9);
  near(r.lambda, EXP.lambda, 'λD');
  near(r.Ik, EXP.IkD, 'IkD');
  near(r.kappa, EXP.kappa, 'κD', 5e-4);
  near(r.ip, EXP.ipD, 'ipD', 5e-4);
  near(r.tp * 1000, EXP.tpD_ms, 'tpD', 5e-4);
  near(r.tau1 * 1000, EXP.tau1D_ms, 'τ1D', 5e-4);
  near(r.tau2 * 1000, EXP.tau2D_ms, 'τ2D', 5e-4);
  // sınır durumları: RDBr = 0 → λD = 1; saf reaktif → κD → 2 (Şekil 8'in LDBr/LN = 0 eğrisinin başlangıcı)
  assert.ok(Math.abs(rectifierContribution({ ...REC, RDBr_ohm: 0 }).lambda - 1) < 1e-12);
  near(rectifierContribution({ ...REC, RN_ohm: 0, RDBr_ohm: 0 }).kappa, 2, 'κD üst sınır', 1e-9);
  // 60 Hz: süreler 50/60 ölçeklenir
  const r60 = rectifierContribution({ ...REC, f_Hz: 60 });
  near(r60.tau2, r.tau2 * 50 / 60, 'τ2 60 Hz', 1e-9);
  // LDBr > 0: Denk. 55 LDBr/LN'yi doğrudan içerir (şekilden okuma gerekmez); κD girilirse kullanılır
  const L = rectifierContribution({ ...REC, LDBr_H: 0.0001 });
  assert.equal(L.warnings.length, 0);
  const lr = 0.0001 / (0.016 / (100 * Math.PI)); // = 1,9635
  near(L.kappa, 1 + (0.40132 * 2 / Math.PI) * Math.atan(1 / lr), 'κD, LDBr > 0', 5e-4);
  near(L.tp * 1000, 3 * L.kappa + 6 + 4 * (lr - 1), 'tpD, LDBr/LN > 1', 1e-9);
  assert.ok(rectifierContribution({ ...REC, kappa: 0.5 }).warnings.length > 0);
  assert.ok(rectifierContribution({ ...REC, kappa: 2.5 }).warnings.length > 0);
  assert.equal(rectifierContribution({ ...REC, LDBr_H: 0.0001, kappa: 1.1 }).kappa, 1.1);
  // akım sınırlaması yalnız Ik'yı sınırlar
  const lim = rectifierContribution({ ...REC, Ilim_A: 1000 });
  assert.equal(lim.Ik, 1000); near(lim.ip, EXP.ipD, 'sınırlı ip');
  assert.ok(lim.limited);
  // hatalı girdi
  assert.equal(rectifierContribution({ UnN_V: 400 }).ok, false);
  assert.equal(batteryContribution({ UnB_V: 0 }).ok, false);
});

test('AC empedansı: şebeke + trafo (IEC 60909 yaklaşımı)', () => {
  const z = acImpedance({ Ur_V: 400, SkQ_MVA: 500, Sr_kVA: 100, uk_pct: 4, Pk_W: 1750 });
  assert.ok(z.ok);
  const ZQ = 1.1 * 400 ** 2 / 500e6, ZT = 0.04 * 400 ** 2 / 100e3, RT = 1750 * 400 ** 2 / 100e3 ** 2;
  near(z.RN, ZQ * 0.1 / Math.sqrt(1.01) + RT, 'RN', 1e-9);
  near(z.XN, ZQ / Math.sqrt(1.01) + Math.sqrt(ZT ** 2 - RT ** 2), 'XN', 1e-9);
  assert.equal(acImpedance({ Ur_V: 400 }).ok, false);
  // Pk, uk ile bağdaşmıyor (RT ≥ ZT): sessizce kırpılmaz, gerekçeyle reddedilir
  assert.match(acImpedance({ Ur_V: 400, Sr_kVA: 100, uk_pct: 4, Pk_W: 4500 }).errors[0], /RT ≥ ZT/);
  assert.equal(acImpedance({ Ur_V: 400, Sr_kVA: 100, uk_pct: 400, Pk_W: 1750 }).ok, false);
});

test('toplam akım (§3): bağımsız süperpozisyonla tepe ±%0,5, Ik = ΣIk, τ2 tanımı', () => {
  const b = batteryContribution(BAT), r = rectifierContribution(REC);
  const T = combine([b, r], { UnDC_V: 220 });
  assert.ok(T.ok && !T.single);
  assert.equal(T.sigmaP, 1);
  near(T.Ik, EXP.IkB + EXP.IkD, 'ΣIk');
  // bağımsız kaba tarama
  const sum = (t) => approxCurrent(b, t) + approxCurrent(r, t);
  let ip = 0, tp = 0;
  for (let k = 1; k <= 300000; k++) { const t = k * 1e-6; const v = sum(t); if (v > ip) { ip = v; tp = t; } }
  near(T.ip, ip, 'Σ ip', 0.005);
  near(T.tp, tp, 'Σ tp', 0.02);
  assert.ok(T.ip <= EXP.ipB + EXP.ipD, 'toplam tepe kısmi tepelerin toplamını aşamaz');
  near(T.curve(T.tp + T.tau2), T.Ik + (T.ip - T.Ik) / Math.E, 'τ2 noktası', 1e-3);
  assert.ok(T.tau1 > 0 && T.tau1 < 0.05);
  assert.ok(T.Ith > 0 && T.Ith < T.ip);
  // tek kaynak: kaynak değerleri aynen
  const S = combine([r], {});
  assert.ok(S.single); assert.equal(S.ip, r.ip); assert.equal(S.Ik, r.Ik);
  // ortak dal: bara gerilimi V = Rc·Ik, iki kaynak kendi yasasıyla. Elle (Rc = 2 mΩ, Ik = 22 855 A → V = 45,71 V):
  //   akü   IkB = (0,95·231 − 45,71)/0,050 = 3474,8 A
  //   doğr. V/I direnç gibi seri: I²·(XN² + a²) + (4/3)·a·V·I + (4/9)·V² = A², a = RN + ⅔·RDBr = 0,006 Ω, A = (3√2/π)·1,1·400/√3 = 343,07 V
  //         I = 19 381 A: 109 681 + 7087 + 929 = 117 697 = 343,07² ; toplam 3474,8 + 19 381 = 22 855 A
  // (eski Norton σk = 1/(1 + 0,002·24 465/220) = 0,818 → 20 012 A; bağımsız zaman alanı çözümü 22 653 A, bkz. tests/rc5-bara.test.js)
  const C = combine([b, r], { UnDC_V: 220, Rc_ohm: 0.002 });
  near(C.Ik, 22855, 'Ik (ortak dal)', 1e-3);
  near(C.parts[0].IkCor, 3474.8, 'IkB (ortak dal)', 1e-3); near(C.parts[1].IkCor, 19381, 'IkD (ortak dal)', 1e-3);
  near(C.sigmaK, C.Ik / (b.Ik + r.Ik), 'σk azalma oranı', 1e-12);
  assert.ok(C.ip < T.ip);
  assert.equal(sampleCurve(T, null, 10).length, 11);
});

test('dcShortCircuit: kapalı kaynak dışarıda, hatalı kaynak raporlanır, elle kaynak', () => {
  const c = customContribution({ ip_A: 2000, Ik_A: 0, tp_s: 0.001, tau1_s: 0.0003, tau2_s: 0.005, name: 'Kondansatör' });
  assert.ok(c.ok);
  const R = dcShortCircuit({ UnDC_V: 220, sources: [{ kind: 'battery', ...BAT }, { kind: 'rectifier', ...REC, on: false }, { kind: 'custom', ip_A: 2000, Ik_A: 0, tp_s: 0.001, tau1_s: 0.0003, tau2_s: 0.005 }, { kind: 'rectifier', UnN_V: 400 }] });
  assert.equal(R.parts.length, 3);
  assert.equal(R.errors.length, 1);
  assert.ok(R.total.ok);
  near(R.total.Ik, EXP.IkB, 'kondansatör Ik = 0');
});

test('DC ark — Doan: Iarc = 0,5·Ibf, E = 0,01·V·Iarc·T/D², etikette "Yöntem: Doan" ve muhafazakâr', () => {
  const p = { Vsys_V: 220, Ibf_kA: 24.14, T_s: 0.2, D_mm: 455 };
  const r = doanArc(p);
  assert.ok(r.ok && r.conservative);
  near(r.Iarc_kA, 12.07, 'Iarc', 1e-12);
  near(r.E_cal, 0.01 * 220 * 12070 * 0.2 / 45.5 ** 2, 'E', 1e-12);
  assert.match(r.labelText, /Yöntem: Doan/);
  assert.match(r.labelText, /muhafazakâr/);
  assert.deepEqual(r.E_cal, dcDoan(p).E_cal); // tek kaynak (dguv.js)
  near(r.E_J, r.E_cal * 4.184, 'J/cm²', 1e-3);
  // AFB: 1,2 cal/cm² uzaklığı
  near(0.01 * 220 * 12070 * 0.2 / (r.AFB_mm / 10) ** 2, 1.2, 'AFB', 1e-9);
  assert.equal(doanArc({ Vsys_V: 0 }).ok, false);
  assert.equal(doanArc({ ...p, box: true }).factor, 3);
});

test('DC ark — Stokes–Oppenlander: çalışma noktası, E bağıntıları, Doan ≥ Stokes (aynı Rsys)', () => {
  const p = { Vsys_V: 220, Ibf_kA: 10, gap_mm: 25, T_s: 0.2, D_mm: 455 };
  const s = stokesArc(p);
  assert.ok(s.ok && s.sustained);
  const I = s.Iarc_kA * 1000;
  near(220 - 0.022 * I, stokesVarc(I, 25), 'Vsys − R·I = Varc', 1e-6);
  near(s.Varc_V, (20 + 0.534 * 25) * I ** 0.12, 'Varc', 1e-9);
  near(s.E_J, s.Parc_kW * 1000 * 0.2 / (4 * Math.PI * 45.5 ** 2), 'açık hava E', 1e-9);
  const d = doanArc(p);
  assert.ok(d.Parc_kW >= s.Parc_kW - 1e-9, 'Doan en büyük güç');
  // muhafaza
  const b = stokesArc({ ...p, box: true });
  near(b.E_J, BOX_DEFAULTS.k * b.Parc_kW * 1000 * 0.2 / (10 ** 2 + 45.5 ** 2), 'muhafaza E', 1e-9);
  assert.ok(b.warnings.some((w) => /doğrulanacak/.test(w)));
  // seçim
  const both = dcArc({ ...p, method: 'both' });
  assert.ok(both.ok && both.main.method === 'doan' && both.stokes.ok);
  assert.equal(dcArc({ ...p, method: 'stokes' }).main.method, 'stokes');
  assert.equal(stokesArc({ ...p, gap_mm: 0 }).ok, false);
});
