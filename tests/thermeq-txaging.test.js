// IEC 60076-7 trafo ısıl modeli ve yaşlanma (src/net/txaging.js) + kayıp verisi paylaşımı (src/net/sources.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  simulateSeries, simulateCycle, steadyState, ageingRate, normalizeParams, maxProfileScale, agingCsv, agingChartSvg, COOLING, SAMPLE_PROFILE, refTemp,
} from '../src/net/txaging.js';
import { transformerLossRatio } from '../src/net/sources.js';

// IEC 60076-7:2005 Ek C örneği — girdiler (3 dakikalık örnekler: K, θa) ve yayımlanmış sıcak nokta değerleri (Tablo C.2)
const K = [0.81, 0.87, 0.88, 0.86, 0.90, 0.92, 0.95, 0.96, 0.97, 1.00, 1.70, 1.70, 1.73, 1.72, 1.69, 1.68, 1.71, 1.69, 1.67, 1.68, 1.63, 1.59, 1.53, 1.49, 1.41, 1.38, 1.32, 1.28, 1.21, 1.19, 0.87, 0.88, 0.87, 0.86, 0.85, 0.87, 0.83, 0.86, 0.85, 0.82, 0.86];
const TA = [30.3, 29.9, 29.8, 29.5, 29.6, 29.5, 29.5, 28.9, 29.0, 28.6, 28.0, 28.7, 27.8, 28.1, 27.9, 27.1, 26.9, 26.7, 27.2, 26.7, 26.9, 26.5, 26.2, 26.3, 25.4, 25.6, 25.3, 24.8, 24.5, 24.3, 24.1, 24.3, 24.1, 23.4, 23.6, 23.8, 23.1, 23.3, 23.1, 22.3, 22.2];
const THETA_H = [90.5, 91.6, 92.7, 93.2, 94.3, 95.6, 97.2, 98.6, 100.0, 101.6, 118.6, 132.1, 143.5, 152.4, 158.8, 163.6, 168.2, 171.5, 173.6, 175.7, 176.1, 175.6, 173.8, 171.5, 167.8, 164.3, 160.1, 156.0, 151.1, 146.8, 136.9, 129.1, 122.8, 117.5, 113.1, 110.0, 106.6, 104.5, 102.6, 100.4, 99.3];
const ANNEX_C = { R: 8, dThetaOr: 45, dThetaHr: 35, x: 0.8, y: 1.3, k11: 0.5, k21: 2, k22: 2, tauO: 150, tauW: 7 };

test('IEC 60076-7 Ek C örnek yük çevrimi: sıcak nokta her adımda ±2 K, ömür kaybı ±%2', () => {
  const r = simulateSeries(K.map((k, i) => ({ K: k, thetaA: TA[i] })), ANNEX_C, { Dt: 3, paper: 'upgraded' });
  assert.ok(r.ok, r.errors?.join());
  assert.equal(r.rows.length, 41);
  r.rows.forEach((row, i) => assert.ok(Math.abs(row.thetaH - THETA_H[i]) <= 2, `adım ${i}: ${row.thetaH.toFixed(2)} ≠ ${THETA_H[i]}`));
  // başlangıç değerleri (Ek C adım 3) ve ilk adım
  assert.ok(Math.abs(r.rows[0].thetaO - 63.9) < 0.1);
  assert.ok(Math.abs(r.rows[1].thetaO - 64.0) < 0.1);
  // en yüksek sıcak nokta 176,1 °C (60. dakika)
  const mx = r.rows.reduce((a, b) => (b.thetaH > a.thetaH ? b : a));
  assert.equal(mx.t, 60);
  assert.ok(Math.abs(mx.thetaH - 176.1) < 1);
  // ömür kaybı: 8851 min (6,15 gün)
  assert.ok(Math.abs(r.L / 8851 - 1) < 0.02, `L = ${r.L}`);
  assert.equal(r.warnings.length, 0);
  // Dt > τw/2 uyarısı
  assert.ok(simulateSeries([{ K: 1, thetaA: 20 }, { K: 1, thetaA: 20 }], ANNEX_C, { Dt: 5 }).warnings.length === 1);
});

test('göreli yaşlanma hızı (§6.2): 98 °C → 1, her 6 K iki katı; iyileştirilmiş kâğıt 110 °C → 1', () => {
  assert.equal(ageingRate(98), 1);
  assert.ok(Math.abs(ageingRate(104) - 2) < 1e-12);
  assert.ok(Math.abs(ageingRate(80) - 0.125) < 1e-12);
  assert.ok(Math.abs(ageingRate(140) - 128) < 1e-9);
  assert.ok(Math.abs(ageingRate(110, 'upgraded') - 1) < 1e-12);
  assert.ok(Math.abs(ageingRate(98, 'upgraded') - 0.282) < 0.002);
  assert.ok(Math.abs(ageingRate(140, 'upgraded') - 17.2) < 0.1);
  assert.equal(refTemp('upgraded'), 110);
  assert.equal(refTemp('normal'), 98);
});

test('kalıcı durum: K = 1 → θh = θa + Δθor + Δθhr; sabit profilde çevrim kalıcı duruma eşit', () => {
  const p = normalizeParams({ cooling: 'ONAN', R: 6, dThetaOr: 55, dThetaHr: 25 });
  const s = steadyState(1, 20, p);
  assert.ok(Math.abs(s.thetaH - 100) < 1e-9 && Math.abs(s.thetaO - 75) < 1e-9);
  const c = simulateCycle({ profile: Array(24).fill(1), ambient: 20, params: { cooling: 'ONAN', R: 6, dThetaOr: 55, dThetaHr: 25 } });
  assert.ok(c.ok);
  assert.ok(Math.abs(c.maxThetaH - 100) < 0.05);
  assert.ok(Math.abs(c.Vavg - ageingRate(100)) < 0.01);
  assert.ok(Math.abs(c.Lh - 24 * ageingRate(100)) < 0.2);
  assert.ok(c.converged);
  // Δθhr verilmezse H·gr
  assert.equal(normalizeParams({ R: 5, dThetaOr: 50, H: 1.1, gr: 20 }).dThetaHr, 22);
  // Tablo 5 değerleri
  assert.deepEqual({ ...COOLING.ONAF, label: undefined }, { label: undefined, x: 0.8, y: 1.3, k11: 0.5, k21: 2.0, k22: 2.0, tauO: 150, tauW: 7 });
});

test('24 h çevrim: örnek (kurgusal) profil, sınır denetimi, izin verilen yük çarpanı', () => {
  const input = { profile: SAMPLE_PROFILE, ambient: 25, params: { cooling: 'DIST', R: 6, dThetaOr: 55, dThetaHr: 23 }, trafoClass: 'dist', loading: 'normal' };
  const r = simulateCycle(input);
  assert.ok(r.ok);
  assert.equal(r.hourly.length, 24);
  assert.equal(r.checks.length, 3);
  assert.ok(r.maxThetaH > r.maxThetaO);
  assert.ok(r.tMaxH >= 17 * 60 && r.tMaxH <= 21 * 60, `tepe ${r.tMaxH}`); // akşam tepesi
  const k = maxProfileScale(input);
  assert.ok(k > 1 && k < 2, `k = ${k}`);
  const at = simulateCycle({ ...input, profile: SAMPLE_PROFILE.map((v) => v * k) });
  assert.ok(Math.abs(at.maxThetaH - 120) < 0.5, `θh = ${at.maxThetaH}`);
  // aşırı yük: sınır ihlali ve gaz kabarcığı uyarısı
  const over = simulateCycle({ ...input, profile: SAMPLE_PROFILE.map((v) => v * 1.8) });
  assert.ok(over.checks.some((c) => c.ok === false));
  assert.ok(over.warnings.some((w) => /kabarcı/.test(w)));
  // saatlik ortam sıcaklığı
  const amb = simulateCycle({ ...input, ambient: Array.from({ length: 24 }, (_, i) => 20 + 10 * Math.sin((i - 9) / 24 * 2 * Math.PI)) });
  assert.ok(amb.ok);
  // CSV / SVG
  assert.match(agingCsv(r), /^Saat;K/);
  assert.equal(agingCsv(r).split('\r\n').length, 26);
  assert.match(agingChartSvg(r), /^<svg[^>]+viewBox/);
  assert.equal(agingChartSvg({ ok: false }), '');
});

test('hatalı girdi: eksik parametre ve profil uzunluğu', () => {
  assert.ok(simulateCycle({ profile: SAMPLE_PROFILE, params: {} }).errors.length >= 3);
  assert.equal(simulateCycle({ profile: [1, 2], params: ANNEX_C }).ok, false);
  assert.equal(simulateSeries([], ANNEX_C).ok, false);
});

test('kayıp verisi paylaşımı: R = Pk/P0 (KAYIPRAPOR P0 öncelikli)', () => {
  const a = transformerLossRatio({ Sr: 1000, Pk: 10.5, P0: 1.4 }, {});
  assert.deepEqual({ ...a, R: +a.R.toFixed(9) }, { Sr: 1000, P0: 1.4, Pk: 10.5, R: 7.5, from: 'kaynak tanımı' });
  assert.equal(transformerLossRatio({ Sr: 1000, Pk: 10.5 }, { P0: 1.5 }).R, 7);
  assert.equal(transformerLossRatio({ Sr: 1000, Pk: 10.5 }, {}).R, null);
  assert.equal(transformerLossRatio(undefined, undefined).R, null);
});

test('grafik: yanlış yazılan çok büyük yük pencereyi dondurmaz', () => {
  const r = simulateCycle({ params: { cooling: 'ONAN', R: 6, dThetaOr: 55, dThetaHr: 25 }, profile: Array(24).fill(5000), ambient: 20 });
  assert.ok(r.ok && r.maxThetaH > 1e5);
  assert.ok(agingChartSvg(r).match(/<line/g).length < 60);
});
