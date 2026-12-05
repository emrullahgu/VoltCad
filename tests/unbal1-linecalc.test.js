// Hat empedansı (src/net/linecalc.js): değiştirilmiş Carson + Kron, eş merkezli nötrlü kablo, şönt admitans, simetrili bileşen.
// Doğrulama: IEEE 13 düğüm fiderinde yayımlanan faz empedans matrisleri (601–606) ve suseptansları (tests/unbal1-fixtures.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/net/cmatrix.js';
import { carsonPrimitive, kron, overheadLine, concentricCable, zabcFromSeq, seqMatrix, lineFromSpec, perMile, phaseIdx, FT, MILE } from '../src/net/linecalc.js';
import { ieee13Config, ieee4Line } from './unbal1-build.js';
import { IEEE13_CONFIG } from './unbal1-fixtures.js';

const { C } = X;
const full3 = ([aa, ab, ac, bb, bc, cc]) => [[aa, ab, ac], [ab, bb, bc], [ac, bc, cc]];
const relErr = (a, b) => X.abs(X.sub(a, b)) / Math.max(1e-12, X.abs(b));

test('Carson: 60 Hz, 100 Ω·m katsayıları (Ω/mil) ve simetri', () => {
  const P = carsonPrimitive([{ x: 0, y: 10, gmr: 1 * FT, r: 0 }, { x: 1 * FT, y: 10, gmr: 1 * FT, r: 0 }], { f: 60, rho: 100 });
  const zm = X.scale(P[0][0], MILE / 1000);
  assert.ok(Math.abs(zm.re - 0.0953) < 2e-4, `toprak direnci ${zm.re}`);
  assert.ok(Math.abs(zm.im - 0.12134 * 7.93402) < 2e-3, `reaktans ${zm.im}`);
  assert.ok(X.near(P[0][1], P[1][0]));
  // GMR = D = 1 ft → öz ve karşılıklı reaktans eşit
  assert.ok(Math.abs(P[0][0].im - P[0][1].im) < 1e-12);
  assert.throws(() => carsonPrimitive([{ x: 0, y: 1, gmr: 0, r: 0 }]), /GMR/);
  assert.throws(() => carsonPrimitive([{ x: 0, y: 1, gmr: 0.01, r: 0 }, { x: 0, y: 1, gmr: 0.01, r: 0 }]), /aynı konumda/);
});

test('Kron: tn ve indirgenmiş matris kapalı biçimle aynı', () => {
  const Zp = [[C(2, 3), C(0.5, 1), C(0.4, 0.9)], [C(0.5, 1), C(2, 3), C(0.4, 0.8)], [C(0.4, 0.9), C(0.4, 0.8), C(3, 2)]];
  const { Z, tn } = kron(Zp, 2);
  const want = X.sub(Zp[0][1], X.div(X.mul(Zp[0][2], Zp[2][1]), Zp[2][2]));
  assert.ok(X.near(Z[0][1], want, 1e-12));
  assert.ok(X.near(tn[0][0], X.neg(X.div(Zp[2][0], Zp[2][2])), 1e-12));
  assert.equal(kron(Zp, 3).tn, null);
});

for (const id of [601, 602, 603, 604, 605]) {
  test(`IEEE 13 konfigürasyon ${id}: Carson + Kron yayımlanan faz matrisiyle ±%0,2, suseptans ±%0,3`, () => {
    const g = ieee13Config(id, { fromGeometry: true });
    const pub = ieee13Config(id);
    const Zg = perMile(g.Z), Zp = perMile(pub.Z), Yg = perMile(g.Y), Yp = perMile(pub.Y);
    const idx = phaseIdx(IEEE13_CONFIG[id].ph);
    for (const i of idx) for (const j of idx) {
      assert.ok(relErr(Zg[i][j], Zp[i][j]) < 2e-3, `Z${'abc'[i]}${'abc'[j]} ${X.fmtPolar(Zg[i][j], 4)} ≠ ${X.fmtPolar(Zp[i][j], 4)}`);
      assert.ok(relErr(Yg[i][j], Yp[i][j]) < 3e-3, `Y${'abc'[i]}${'abc'[j]} ${Yg[i][j].im * 1e6} ≠ ${Yp[i][j].im * 1e6}`);
    }
    // olmayan faz satırları sıfır
    for (let i = 0; i < 3; i++) if (!idx.includes(i)) assert.equal(X.abs(g.Z[i][i]), 0);
  });
}

test('IEEE 13 konfigürasyon 606: eş merkezli nötrlü kablo ±%0,2, suseptans ±%0,2', () => {
  const g = perMile(ieee13Config(606, { fromGeometry: true }).Z), p = perMile(ieee13Config(606).Z);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) assert.ok(relErr(g[i][j], p[i][j]) < 2e-3, `Z${i}${j}`);
  const y = perMile(ieee13Config(606, { fromGeometry: true }).Y)[0][0].im * 1e6;
  assert.ok(Math.abs(y - 96.8897) / 96.8897 < 2e-3, `y ${y}`);
  assert.throws(() => concentricCable({ cables: [{ ph: 'a', x: 0, y: 0 }], phase: { gmr: 0.01 }, strand: {} }), /eksik/);
});

test('havai hat: 3 telli (nötrsüz) ilkel = indirgenmiş, açık nötr 4×4, tn ile nötr akımı', () => {
  const l3 = ieee4Line(false), l4 = ieee4Line(true);
  assert.equal(l3.tn, null);
  assert.ok(Array.isArray(l4.tn) && l4.tn.length === 1);
  // nötr, faz öz empedansını düşürür (karşılıklı bağlaşım toprak dönüşünü azaltır)
  assert.ok(l4.Zabc[0][0].re < l3.Zabc[0][0].re + 1e-12 || l4.Zabc[0][0].im < l3.Zabc[0][0].im);
  const o = overheadLine({ f: 50, phases: ['a', 'b', 'c'].map((ph, i) => ({ ph, x: i * 0.4, y: 8, gmr: 0.005, r: 0.3 })), neutrals: [{ x: 0.2, y: 7.5, gmr: 0.004, r: 0.5 }], kron: false });
  assert.equal(o.Z4.length, 4);
  assert.ok(X.near(o.Z4[0][0], o.prim[0][0]));
  assert.equal(o.Yabc, null, 'çap yok → şönt yok');
  assert.throws(() => overheadLine({ phases: [] }), /faz iletkeni yok/);
  assert.throws(() => overheadLine({ phases: [{ ph: 'a', x: 0, y: 1, gmr: 0.01, r: 1 }, { ph: 'a', x: 1, y: 1, gmr: 0.01, r: 1 }] }), /iki kez/);
});

test('simetrili bileşen ↔ faz matrisi: Z012 köşegen (Z0, Z1, Z1)', () => {
  const Z = zabcFromSeq({ R: 0.2, X: 0.08 }, { R: 0.8, X: 0.32 });
  const S = seqMatrix(Z);
  assert.ok(X.near(S[0][0], C(0.8, 0.32), 1e-9));
  assert.ok(X.near(S[1][1], C(0.2, 0.08), 1e-9));
  assert.ok(X.near(S[2][2], C(0.2, 0.08), 1e-9));
  assert.ok(X.abs(S[0][1]) < 1e-12 && X.abs(S[1][2]) < 1e-12);
  const one = zabcFromSeq({ R: 0.2, X: 0.08 }, { R: 0.8, X: 0.32 }, 'b');
  assert.equal(X.abs(one[0][0]), 0);
  assert.ok(X.near(one[1][1], C(0.4, 0.16)));
});

test('lineFromSpec: seq / matrix / geometry, uzunlukla ölçek, hatalar', () => {
  const s = lineFromSpec({ type: 'seq', L: 500, R1: 0.2, X1: 0.08, R0: 0.8, X0: 0.32, B1: 3 });
  assert.ok(X.near(s.Z[0][0], C(0.2, 0.08), 1e-9), 'Zs·0,5 km = (2·0,2+0,8)/3·0,5');
  assert.ok(Math.abs(s.Y[0][0].im - 1.5e-6) < 1e-15);
  const m = lineFromSpec({ type: 'matrix', L: 1000, Z: full3([{ re: 1, im: 1 }, { R: 0.1, X: 0.2 }, 0, { re: 1, im: 1 }, 0, { re: 1, im: 1 }]) });
  assert.ok(X.near(m.Z[0][1], C(0.1, 0.2)));
  const g = lineFromSpec({ type: 'geometry', L: 1000, geom: { phases: [{ ph: 'a', x: 0, y: 8, gmr: 0.005, r: 0.3 }], neutrals: [{ x: 0.5, y: 8, gmr: 0.004, r: 0.5 }] } });
  assert.equal(g.phases, 'a');
  assert.throws(() => lineFromSpec({ type: 'seq' }), /uzunluğu/);
  assert.throws(() => lineFromSpec({ type: 'matrix', L: 10, Z: [[1]] }), /3×3/);
});
