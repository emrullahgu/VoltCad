// r6 hesap-ileri bağımsız inceleme: motor kalkışı, akü sıcaklığı, sessiz varsayılanlar, yük akışı artıkları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { polesFromSpeed, buildMotorModel, normalizeMotorDyn, normalizeMdSettings, simulateStart, loadTorqueFn, theveninProvider, endSpeed } from '../src/net/motordyn.js';
import { motorData } from '../src/net/motorstart.js';
import { tempFactor } from '../src/dc/battery.js';
import { busbarForces } from '../src/busbar-calc.js';
import { coordinate } from '../src/mvprot.js';
import { networkLosses } from '../src/losses.js';
import { fromLfNetwork, solveUnbalanced } from '../src/net/unbal.js';
import { solveLoadFlow } from '../src/net/loadflow.js';
import { solveLoadFlowY } from '../src/net/lfybus.js';

test('kutup sayısı: senkron hızın kendisi yazılsa da doğru (1500 → 4, 1000 → 6, 750 → 8)', () => {
  for (const [n, p] of [[3000, 2], [1500, 4], [1000, 6], [750, 8], [2900, 2], [1390, 4], [1495, 4], [980, 6], [735, 8], [590, 10]]) assert.equal(polesFromSpeed(n), p, `${n}`);
  assert.equal(polesFromSpeed(1800, 60), 4); assert.equal(polesFromSpeed(1750, 60), 4);
});

const md = (o = {}) => motorData({ P: 0.75, eta: 0.78, cos: 0.79, kst: 5, cosst: 0.6, ...o }, { Unom: 400, conn: '3F' });
const start = (nN, load, method = 'DOL') => {
  const m = buildMotorModel(md({ start: method }), normalizeMotorDyn({ nN }), normalizeMdSettings({}));
  return { m, r: simulateStart({ mdl: m, TL: loadTorqueFn(load, m), method, provider: theveninProvider({ E: 400 / Math.sqrt(3) }) }) };
};

test('küçük motor (1390 / 1420 d/dk): anma yükünde "durdu" değil, etiket hızına ulaşır', () => {
  for (const nN of [1390, 1420]) for (const load of [{ type: 'const', t0: 1, tn: 1 }, { type: 'quad', t0: 0.1, tn: 1 }]) for (const meth of ['DOL', 'YD']) {
    if (meth === 'YD' && load.type === 'const') continue; // yıldızda sabit anma momenti gerçekten kaldırılamaz
    const { r } = start(nN, load, meth);
    assert.equal(r.status, 'ok', `${nN} ${load.type} ${meth}`);
    assert.ok(Math.abs(r.last.n - nN) < 3, `${r.last.n}`);
  }
  assert.equal(endSpeed(0.95, 0.03), 0.95); // büyük motorda ölçüt değişmez
  assert.equal(start(1390, { type: 'const', t0: 3, tn: 3 }).r.ok, false); // aşırı yük hâlâ yakalanır
});

test('etiket hızı kutup sayısıyla bağdaşmıyorsa kullanılmaz ve kabul listesinde bildirilir', () => {
  const st = normalizeMdSettings({});
  for (const nN of [1500, 1750]) {
    const m = buildMotorModel(md(), normalizeMotorDyn({ nN }), st);
    assert.equal(m.sN, st.sN); assert.ok(m.assumed.some((x) => /nN/.test(x) && /kullanılmadı/.test(x)), `${nN}`);
  }
  assert.ok(!buildMotorModel(md(), normalizeMotorDyn({ nN: 1450 }), st).assumed.some((x) => /kullanılmadı/.test(x)));
});

test('kurşun-asit akü sıcaklık çarpanı yayımlanan değerlere %1,5 içinde uyar (10 °C 1,19; 4,4 °C 1,30; 15,6 °C 1,11)', () => {
  for (const chem of ['PbA-V', 'PbA-VRLA']) for (const [T, want] of [[15.6, 1.11], [10, 1.19], [4.4, 1.3]]) {
    const v = tempFactor({ chem, T_C: T }).Tt;
    assert.ok(Math.abs(v - want) < 0.015 * want, `${T} °C: ${v}`);
  }
});

test('geçersiz isteğe bağlı değerler sessizce varsayılana dönmez: κ, CTI, LF, k', () => {
  const b = { ip: 50, l: 1, a: 0.2, b: 60, d: 10 };
  assert.equal(busbarForces({ ...b, kappa: 18 }).ok, false); assert.equal(busbarForces({ ...b, kappa: 0.5 }).ok, false);
  assert.equal(busbarForces({ ...b, kappa: '' }).kappa, 1.8); assert.equal(busbarForces({ ...b, kappa: 1.6 }).kappa, 1.6);
  assert.ok(coordinate({ cti: -1, devices: [] }).warns.some((w) => /CTI/.test(w)));
  assert.equal(coordinate({ cti: '', devices: [] }).warns.length, 0); assert.equal(coordinate({ cti: 0.25, devices: [] }).warns.length, 0);
  const w = (st) => networkLosses([], new Map(), st).warnings.filter((x) => /Yük/.test(x)).length;
  assert.equal(w({ LF: 60 }), 1); assert.equal(w({ LF: 0.6, k: -1 }), 1); assert.equal(w({ LF: '0.6', k: 0.2 }), 0); assert.equal(w({ mode: 'profile', profile: [] }), 1);
});

test('dengesiz akış: reddedilen trafo tanımı kablo modeline düşmez; dal açık, hata bildirilir', () => {
  const lf = { nodes: [{ id: 'a', Un: 34500 }, { id: 'b', Un: 400 }], sources: [{ id: 'a', E: 34500 / Math.sqrt(3), Z: { re: 0, im: 0 } }],
    branches: [{ id: 't', a: 'a', b: 'b', Z: { re: 0.01, im: 0.01 } }], loads: [{ id: 'l', node: 'b', conn: '3F', P: 10, Q: 0, model: 'P', Unom: 400 }] };
  const bad = fromLfNetwork(lf, { lines: { t: { xf: { conn: 'Dyn11', Sn: 1000, uk: 6, Pk: 10000 } } } });
  assert.equal(bad.net.branches.length, 0);
  assert.ok(bad.issues.some((i) => i.code === 'lineSpec' && i.severity === 'error'));
  assert.equal(solveUnbalanced(bad.net).energized.has('b'), false);
  assert.equal(fromLfNetwork(lf, { lines: { t: { xf: { conn: 'Dyn11', Sn: 1000, uk: 6, Pk: 10 } } } }).net.branches[0].kind, 'xf');
});

// ---- yük akışı: çözücüden bağımsız düğüm akım dengesi (Kirchhoff) ----
const c = (re, im = 0) => ({ re, im }), add = (a, b) => c(a.re + b.re, a.im + b.im), sub = (a, b) => c(a.re - b.re, a.im - b.im);
const div = (a, b) => { const d = b.re ** 2 + b.im ** 2; return c((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); };
const abs = (a) => Math.hypot(a.re, a.im);
function drawn(ld, V) {
  const o = [c(0), c(0), c(0), c(0)];
  const el = (p, q, P, Q, Un) => {
    const U = sub(V[p], V[q]), k = abs(U) / Un, f = ld.model === 'Z' ? k * k : ld.model === 'I' ? k : 1;
    const s = div(c(P * f, Q * f), U), I = c(s.re, -s.im);
    o[p] = add(o[p], I); o[q] = sub(o[q], I);
  };
  if (ld.conn === '3F') for (const [p, q] of [[0, 1], [1, 2], [2, 0]]) el(p, q, ld.P * 1e3 / 3, ld.Q * 1e3 / 3, 400);
  else el(+ld.conn[1] - 1, 3, ld.P * 1e3, ld.Q * 1e3, 230);
  return o;
}
test('yük akışı (süpürme ve Y-bus): rastgele gözlü, dengesiz, iki kaynaklı ağlarda düğüm akım dengesi < 10 mA', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let k = 0; k < 30; k++) {
    const n = 4 + Math.floor(rnd() * 10), nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, Un: 400 })), branches = [], loads = [];
    for (let i = 1; i < n; i++) branches.push({ id: `b${i}`, a: `n${Math.floor(rnd() * i)}`, b: `n${i}`, Z: c(0.002 + rnd() * 0.03, 0.001 + rnd() * 0.01), Zn: c(0.002 + rnd() * 0.05, 0.002) });
    for (let j = 0; j < 3; j++) { const a = Math.floor(rnd() * n), b = Math.floor(rnd() * n); if (a !== b) branches.push({ id: `m${j}`, a: `n${a}`, b: `n${b}`, Z: c(0.01, 0.004), Zn: c(0.01, 0.004) }); }
    for (let i = 1; i < n; i++) { const conn = ['L1', 'L2', 'L3', '3F'][Math.floor(rnd() * 4)]; loads.push({ id: `l${i}`, node: `n${i}`, conn, P: rnd() * 6, Q: rnd() * 3, model: ['P', 'I', 'Z'][Math.floor(rnd() * 3)], Unom: conn === '3F' ? 400 : 230 }); }
    const sources = [{ id: 'n0', E: 231, Z: c(0.002, 0.008) }, ...(k % 2 ? [{ id: `n${n - 1}`, E: 229, Z: c(0.004, 0.01) }] : [])];
    for (const solve of [solveLoadFlow, solveLoadFlowY]) {
      const R = solve({ nodes, branches, loads, sources });
      assert.ok(R.converged);
      for (const { id } of nodes) for (let p = 0; p < 4; p++) {
        const V = R.V.get(id), s = sources.find((x) => x.id === id);
        if (s && p === 3) continue; // kaynak yıldız noktası topraklı
        let I = c(0);
        for (const b of branches) if (b.a === id || b.b === id) I = add(I, div(sub(R.V.get(b.a === id ? b.b : b.a)[p], V[p]), p === 3 ? b.Zn : b.Z));
        for (const l of loads) if (l.node === id) I = sub(I, drawn(l, V)[p]);
        if (s) { const a = [0, -2, 2][p] * Math.PI / 3; I = add(I, div(sub(c(s.E * Math.cos(a), s.E * Math.sin(a)), V[p]), s.Z)); }
        assert.ok(abs(I) < 0.01, `${id}/${p}: ${abs(I)} A`);
      }
    }
  }
});
