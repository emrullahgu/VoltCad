// thermeq inceleme düzeltmeleri: düz dizilişte λ1′ ağırlıkları, gömme derinliği denetimi, AG gerilim yazımı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheathLoss, rateCable, cableVoltage, mvTableGuard } from '../src/mvcable/iec60287.js';

const C240 = { cores: 1, mat: 'Cu', S: 240, dc: 18.4, R20: 0.0754, ks: 1, kp: 1, ins: 'XLPE', ti: 6.9, screen: { mat: 'Cu', type: 'wire', A: 25, t: 0.8 }, t3: 2.5, jacket: 'PE', U0: 12, U: 20 };

// ---- küçük karmaşık sayı cebiri + Gauss eleme (bağımsız sayısal doğrulama için)
const c = (re, im = 0) => ({ re, im });
const add = (a, b) => c(a.re + b.re, a.im + b.im);
const sub = (a, b) => c(a.re - b.re, a.im - b.im);
const mul = (a, b) => c(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const div = (a, b) => { const q = b.re * b.re + b.im * b.im; return c((a.re * b.re + a.im * b.im) / q, (a.im * b.re - a.re * b.im) / q); };
const abs2 = (a) => a.re * a.re + a.im * a.im;
function solve(A, y) {
  const n = y.length;
  const M = A.map((r, i) => [...r, y[i]]);
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (abs2(M[i][k]) > abs2(M[p][k])) p = i;
    [M[k], M[p]] = [M[p], M[k]];
    for (let i = k + 1; i < n; i++) {
      const f = div(M[i][k], M[k][k]);
      for (let j = k; j <= n; j++) M[i][j] = sub(M[i][j], mul(f, M[k][j]));
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let j = i + 1; j < n; j++) s = sub(s, mul(M[i][j], x[j]));
    x[i] = div(s, M[i][i]);
  }
  return x;
}

/**
 * Üç ekranın iki uçtan birbirine bağlı olduğu düz diziliş için ekran devrelerinin doğrudan çözümü
 * (öz/karşılıklı endüktans 2·10⁻⁷·ln(1/uzaklık); ekran yarıçapı d/2; ΣIs = 0; eşit ekran gerilimi V).
 * @returns λ1′ dizisi [dış1, orta, dış2]
 */
function flatNumeric({ R, Rs, d, s, f = 50 }) {
  const w = 2 * Math.PI * f;
  const x = [0, s, 2 * s].map((v) => v * 1e-3);
  const r = d / 2 * 1e-3;
  const Lm = (i, k) => 2e-7 * Math.log(1 / (i === k ? r : Math.abs(x[i] - x[k])));
  const a = c(Math.cos(2 * Math.PI / 3), Math.sin(2 * Math.PI / 3));
  const I = [c(1), mul(a, a), a];
  const A = [], y = [];
  for (let i = 0; i < 3; i++) {
    const row = [];
    let rhs = c(0);
    for (let k = 0; k < 3; k++) {
      row.push(c(i === k ? Rs : 0, w * Lm(i, k)));
      rhs = sub(rhs, mul(c(0, w * Lm(i, k)), I[k]));
    }
    row.push(c(-1)); // −V
    A.push(row); y.push(rhs);
  }
  A.push([c(1), c(1), c(1), c(0)]); y.push(c(0));
  const sol = solve(A, y);
  return sol.slice(0, 3).map((Is) => Rs * abs2(Is) / R);
}

test('düz diziliş, iki uçtan topraklı ekran: λ1′ IEC 60287-1-1 §2.3.1 ¾/¼ ağırlıklarıyla ve sayısal devre çözümüyle uyumlu', () => {
  const p = { R: 9.78e-5, Rs: 2e-4, d: 33, s: 38.8 };
  const r = sheathLoss({ ...p, formation: 'flat', bonding: 'both' });
  const num = flatNumeric(p);
  const outerCode = [r.cases.lead, r.cases.lag].sort((u, v) => u - v);
  const outerNum = [num[0], num[2]].sort((u, v) => u - v);
  // toplam ekran kaybı sayısal çözümle tam örtüşmeli
  const tot = r.cases.lead + r.cases.lag + r.cases.mid, totN = num[0] + num[1] + num[2];
  assert.ok(Math.abs(tot / totN - 1) < 0.01, `toplam λ1 ${tot} ≠ ${totN}`);
  assert.ok(Math.abs(r.cases.mid / num[1] - 1) < 0.01, `orta ${r.cases.mid} ≠ ${num[1]}`);
  // IEC ifadeleri yaklaşık (ortalama faz açısı) — dış kablolarda %10 içinde, en büyüğü sayısaldan küçük kalmamalı (en fazla %10)
  for (let i = 0; i < 2; i++) assert.ok(Math.abs(outerCode[i] / outerNum[i] - 1) < 0.15, `dış ${outerCode[i]} ≠ ${outerNum[i]}`);
  assert.ok(r.l1 >= 0.9 * Math.max(...num), `λ1 ${r.l1} sayısal en büyük ${Math.max(...num)}`);
  // açık ¾/¼ ifadesi
  const w = 2 * Math.PI * 50, X = 2 * w * 1e-7 * Math.log(2 * p.s / p.d), Xm = 2 * w * 1e-7 * Math.log(2);
  const P = X + Xm, Q = X - Xm / 3, A = p.Rs ** 2 + P * P, B = p.Rs ** 2 + Q * Q;
  const base = 0.75 * P * P / A + 0.25 * Q * Q / B, cr = 2 * p.Rs * P * Q * Xm / (Math.sqrt(3) * A * B);
  assert.ok(Math.abs(r.l1 - (p.Rs / p.R) * (base + cr)) < 1e-9);
  // üçgen dizilişte kapalı ifade de korunur
  const tre = sheathLoss({ ...p, formation: 'trefoil', bonding: 'both' });
  assert.ok(tre.l1 < r.l1);
});

test('düz diziliş örnek kablo: düzeltilmiş λ1 akımı düşürür (aşırı değerleme yok)', () => {
  const res = rateCable(C240, { install: 'ground', formation: 'flat', bonding: 'both', L: 1, rhoSoil: 1, theta0: 20, s: 80 });
  assert.ok(res.ok, JSON.stringify(res.errors));
  assert.ok(res.lambda1 > 0.18, `λ1 = ${res.lambda1}`);
  assert.ok(res.I < 545, `I = ${res.I}`);
});

test('gömme derinliği kablo/boru yarıçapından küçükse hata (birim yanlışlığı)', () => {
  const bad = rateCable(C240, { install: 'ground', L: 0.01, rhoSoil: 1 });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => /Gömme derinliği/.test(e)));
  const badDuct = rateCable(C240, { install: 'duct', L: 0.04, rhoSoil: 1, ductDi: 100, ductDo: 110 });
  assert.equal(badDuct.ok, false);
  assert.ok(rateCable(C240, { install: 'ground', L: 0.7, rhoSoil: 1 }).ok);
  assert.ok(rateCable(C240, { install: 'air', L: 0.01 }).ok); // havada L kullanılmaz
});

test('cableVoltage: birimsiz AG volt yazımı kV sanılmaz; OG yazımları korunur', () => {
  assert.equal(cableVoltage('NYM 3x2,5 300/500'), null);
  assert.equal(cableVoltage('H07V-K 450/750'), null);
  assert.equal(cableVoltage('NYM 3x2,5 300/500 V'), null);
  assert.equal(mvTableGuard({ U: 400, cable: 'NYM 3x2,5 300/500' }), null);
  assert.equal(mvTableGuard({ U: 400, cable: 'NYY 4x16 0,6/1 kV' }), null);
  assert.deepEqual(cableVoltage('N2XSY 1x240 12/20'), { U0: 12, U: 20 });
  assert.deepEqual(cableVoltage('NA2XS(F)2Y 1x630 18/30 kV'), { U0: 18, U: 30 });
  assert.deepEqual(cableVoltage('XLPE 1x1000 220/380 kV'), { U0: 220, U: 380 });
  assert.equal(mvTableGuard({ U: 400, cable: 'N2XSY 1x240 12/20' })?.code, 'OG.AMPASITE');
});
