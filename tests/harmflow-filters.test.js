// Filtre tasarımı (src/net/filters.js): filtreli kademe ve tek ayarlı filtre sayıları; Qc / Qeff / Qr ayrımı; IEEE 18 görev
// denetimi. Beklenen değerler el hesabıyla (yorumlarda adım adım).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designFilter, filterZ, parallelResonance, capacitorDuty, pickRatedVoltage, gridSearch, UR_LIST } from '../src/net/filters.js';
import { detuned } from '../src/compensation.js';

const near = (a, b, rel = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(a), Math.abs(b)), `${msg} beklenen ${b}, bulunan ${a}`);

test('filtreli kademe p = %7, Qeff = 50 kVAr, U = 400 V: Qc, Xc, XL, L, hn, fn, Uc1, Qr', () => {
  const F = designFilter({ type: 'detuned', U: 400, Qeff: 50, p: 7, Ur: 440 });
  assert.ok(F.ok);
  // Qc = Qeff·(1 − p) = 50·0,93 = 46,5 kVAr (kondansatörün ŞEBEKE gerilimindeki gücü)
  near(F.Qc, 46.5);
  // Qeff = Qc·hn²/(hn² − 1): hn² = 1/0,07 = 14,2857 → 46,5·14,2857/13,2857 = 50
  near(F.Qc * F.hn ** 2 / (F.hn ** 2 - 1), 50);
  near(F.Qeff, 50);
  // Xc = 400²/46 500 = 3,44086 Ω; XL = 0,07·Xc = 0,240860 Ω; L = XL/(2π·50) = 0,76668 mH
  near(F.Xc, 160000 / 46500);
  near(F.XL, 0.07 * 160000 / 46500);
  near(F.L, (0.07 * 160000 / 46500) / (2 * Math.PI * 50));
  near(F.L * 1e3, 0.76668, 1e-4);
  // hn = 1/√0,07 = 3,7796; fn = 188,98 Hz (compensation.detuned ile aynı)
  near(F.hn, 1 / Math.sqrt(0.07));
  near(F.fn, detuned({ p: 7 }).fr);
  near(F.fn, 188.982, 1e-5);
  // kondansatör uç gerilimi Uc1 = U/(1 − p) = 430,11 V (compensation.detuned Uc ile aynı) → 440 V anma yeterli
  near(F.Uc1, 400 / 0.93);
  near(F.Uc1, detuned({ p: 7 }).Uc);
  assert.equal(F.Ur, 440);
  // anma (etiket) gücü 440 V'ta: Qr = Qc·(440/400)² = 46,5·1,21 = 56,265 kVAr — Qc'den ve Qeff'ten AYRI
  near(F.Qr, 46.5 * 1.21);
  assert.ok(F.Qr > F.Qeff && F.Qeff > F.Qc);
  // reaktör gücü QL = Qeff·p/(1 − p) = 50·0,07/0,93 = 3,7634 kVAr
  near(F.QL, 50 * 0.07 / 0.93);
  // temel bileşen akımı I1 = Qeff/(√3·U) = 72,169 A; Z(hn) saf dirençli (R), Z(1) kapasitif
  near(F.I1, 50000 / (Math.sqrt(3) * 400));
  near(filterZ(F, F.hn).im, 0, 1e-9);
  near(filterZ(F, 1).im, -(F.Xc - F.XL));
  // compensation.detuned Q (anma Qr, Ur ile) ↔ Qeff: Qr·(Un/Ur)²/(1 − p) = Qeff
  near(detuned({ p: 7, Qr: F.Qr, Ur: 440 }).Q, 50);
});

test('tek ayarlı filtre hn = 4,7, Qeff = 300 kVAr, q = 40; Qc verilerek ters yön; R ve paralel rezonans', () => {
  const F = designFilter({ type: 'tuned', U: 400, Qeff: 300, hn: 4.7, q: 40 });
  // p = 1/4,7² = 0,045269; Qc = 300·(1 − p) = 286,419 kVAr; Xc = 0,558622 Ω; XL = Xc/hn² = 0,025288 Ω
  near(F.p, 100 / 4.7 ** 2);
  near(F.Qc, 300 * (1 - 1 / 4.7 ** 2));
  near(F.XL, F.Xc / 4.7 ** 2);
  // R = XL·hn/q = 0,025288·4,7/40 = 0,0029714 Ω
  near(F.R, F.XL * 4.7 / 40);
  near(F.fn, 235);
  // kondansatör uç gerilimi 400/(1 − 0,045269) = 418,97 V → listeden 440 V
  near(F.Uc1, 400 / (1 - 1 / 4.7 ** 2));
  assert.equal(F.Ur, 440);
  // Qc verilerek: Qeff = Qc/(1 − p)
  const G = designFilter({ type: 'tuned', U: 400, Qc: F.Qc, hn: 4.7, q: 40 });
  near(G.Qeff, 300);
  // kaynak reaktansı Xs = 400²/20 MVA = 0,008 Ω: h_p = √(Xc/(Xs + XL)) < hn (paralel rezonans ayarın altında)
  const hp = parallelResonance(F, 0.008);
  near(hp, Math.sqrt(F.Xc / (0.008 + F.XL)));
  assert.ok(hp < 4.7 && hp > 3);
  // reaktörsüz kondansatör: h_p = √(Sk/Qc)
  const C = designFilter({ type: 'cap', U: 400, Qeff: 200 });
  near(parallelResonance(C, 0.008), Math.sqrt(20000 / 200));
  assert.equal(C.hn, null); assert.equal(C.Qc, 200); assert.equal(C.Ur, 400);
});

test('anma gerilimi seçimi, pay ve uyarı; hatalı girdiler', () => {
  assert.equal(pickRatedVoltage(430.1), 440);
  assert.equal(pickRatedVoltage(470), 480);
  assert.equal(pickRatedVoltage(1234), 1240); // liste dışı: 10 V'a yukarı
  assert.equal(pickRatedVoltage(430, [400, 500]), 500);
  assert.ok(UR_LIST.includes(525));
  const F = designFilter({ type: 'detuned', U: 400, Qeff: 50, p: 7, margin: 10 }); // 430,1·1,1 = 473,1 → 480
  assert.equal(F.Ur, 480);
  const W = designFilter({ type: 'detuned', U: 400, Qeff: 50, p: 7, Ur: 400 });
  assert.ok(W.warnings.length === 1);
  assert.equal(designFilter({ type: 'detuned', U: 400, Qeff: 50 }).ok, false);
  assert.equal(designFilter({ type: 'tuned', U: 400, hn: 4.7 }).ok, false);
  assert.equal(designFilter({ type: 'tuned', U: 400, hn: 0.9, Qeff: 10 }).ok, false);
});

test('IEEE 18 görev denetimi: yalnız temel bileşen, harmonikli ve sınır aşımı', () => {
  const F = designFilter({ type: 'detuned', U: 400, Qeff: 50, p: 7, Ur: 440 });
  // yalnız temel bileşen: Vrms = I1·Xc = Uc1/√3; % = Uc1/Ur = 430,11/440 = %97,75
  const d0 = capacitorDuty(F, {});
  near(d0.pct.Vrms, (400 / 0.93) / 440 * 100);
  near(d0.pct.Vpeak, d0.pct.Vrms);
  // Irms = I1 = 72,17 A; Ir = Qr/(√3·Ur) = 56 265/(√3·440) = 73,83 A → %97,75
  near(d0.pct.Irms, F.I1 / F.Ir * 100);
  assert.ok(d0.ok);
  // 5. harmonik 30 A: Vc5 = 30·Xc/5; Vrms = √(Vc1² + Vc5²), Vtepe (aritmetik) = Vc1 + Vc5
  const d1 = capacitorDuty(F, { 5: 30 });
  const Vc1 = F.I1 * F.Xc, Vc5 = 30 * F.Xc / 5;
  near(d1.Vrms, Math.hypot(Vc1, Vc5));
  near(d1.pct.Vpeak, (Vc1 + Vc5) / (440 / Math.sqrt(3)) * 100);
  near(d1.Irms, Math.hypot(F.I1, 30));
  near(d1.Q, 3 * d1.Vrms * d1.Irms / 1e3);
  // aşırı harmonik akımı: Irms > %135
  const d2 = capacitorDuty(F, { 5: 80 });
  assert.equal(d2.ok, false);
  assert.ok(d2.fails.includes('Irms'));
  // dizi biçimi aynı sonucu verir
  const arr = []; arr[5] = 30;
  near(capacitorDuty(F, arr).Vrms, d1.Vrms);
});

test('ızgara araması: en küçük puanlı uygun aday', () => {
  const r = gridSearch({ U: 400 }, { hnList: [4.3, 4.7], Qlist: [100, 200] }, (F) => ({ ok: F.hn > 4.5, score: 1 / F.Qeff }));
  assert.equal(r.rows.length, 4);
  assert.equal(r.best.hn, 4.7);
  assert.equal(r.best.Qeff, 200);
});
