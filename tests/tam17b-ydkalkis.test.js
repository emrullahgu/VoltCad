// Dış inceleme bulgusu 5: yıldızda / oto-trafoda duran motor kendiliğinden tam gerilime geçirilmez.
// Beklenen süreler bu dosyadaki bağımsız entegralden gelir (∫ J/(T − TL) dω, orta nokta kuralı), programın RK4'ünden değil.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildMotorModel, loadTorqueFn, simulateStart, theveninProvider, normalizeMdSettings, normalizeMotorDyn, runDynamicStart } from '../src/net/motordyn.js';
import { motorData } from '../src/net/motorstart.js';
import { buildNetModel } from '../src/net/model.js';
import { newPanel } from '../src/panel.js';

const UPH = 400 / Math.sqrt(3), F0 = 50;
const Ro = 0.12, Xo = 0.6, J = 1.5, WS = 2 * Math.PI * F0 / 2; // 4 kutup: 157,08 rad/s
// tek kafes devre (R1 = 0, Xm yok): T = 3·U²/ωs·(R/s)/((R/s)² + X²) — elle yazılmış formül
const Tm = (w, U) => { const r = Ro / (1 - w / WS); return (3 * U * U / WS) * r / (r * r + Xo * Xo); };
const model = () => buildMotorModel(motorData({ P: 30, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.35 }, { Unom: 400, conn: '3F' }), { ckt: { Ro, Xo }, J, poles: 4, sN: 0.02 }, normalizeMdSettings({}));
const run = (method, tl, opts = {}) => { const mdl = model(); return simulateStart({ mdl, method, opts: { dt: 0.002, ...opts }, TL: () => tl, provider: theveninProvider({ E: UPH }) }); };
/** w0 → w1 hızlanma süresi: orta nokta kuralı */
const sure = (w0, w1, U, tl, n = 200000) => { const h = (w1 - w0) / n; let s = 0; for (let i = 0; i < n; i++) s += h * J / (Tm(w0 + (i + 0.5) * h, U) - tl); return s; };
/** t süresi sonunda hız (açık Euler, çok küçük adım) */
const hiz = (w, t, U, tl, n = 200000) => { const h = t / n; for (let i = 0; i < n; i++) w += (h * (Tm(w, U) - tl)) / J; return w; };
const near = (a, b, r) => assert.ok(Math.abs(a / b - 1) < r, `${a} ~ ${b}`);

test('yıldızda moment yetiyorsa: geçiş anı ve hızlanma süresi elle entegralle aynı', () => {
  const tl = 40, U = UPH / Math.sqrt(3), wg = 0.85 * WS, we = 0.95 * WS;
  const t1 = sure(0, wg, U, tl), r = run('YD', tl, { ydSwitch: 0.85 }), sw = r.events.filter((e) => e.kind === 'switch');
  assert.equal(r.status, 'ok'); assert.equal(sw.length, 1); assert.equal(r.reduced, false);
  assert.ok(sw[0].t >= t1 - 1e-6 && sw[0].t < t1 + 0.004, `${sw[0].t} ~ ${t1}`);
  near(r.tAcc, t1 + sure(wg, we, UPH, tl), 5e-3);
  const ta = sure(0, wg, 0.65 * UPH, tl), a = run('AT', tl, { a: 0.65, atSwitch: 0.85 });
  near(a.tAcc, ta + sure(wg, we, UPH, tl), 5e-3);
});

test('yük momenti yıldız momentinden büyük: geçiş yok, motor kalkmaz; röle süresi girilirse tam o anda geçilir', () => {
  // yıldız kalkış momenti: (3·(400/3)²/157,08)·0,12/(0,12² + 0,6²) = 339,5·0,3205 = 108,8 N·m; üçgende 326,4 N·m
  near(Tm(0, UPH / Math.sqrt(3)), 108.8, 2e-3);
  for (const [m, tl] of [['YD', 150], ['AT', 160]]) { // AT %65: 0,4225·326,4 = 137,9 N·m
    const r = run(m, tl, { a: 0.65 });
    assert.equal(r.status, 'noStart', m); assert.equal(r.ok, false); assert.equal(r.tAcc, null); assert.equal(r.reduced, true);
    assert.deepEqual(r.events, []);
    const z = run(m, tl, { a: 0.65, [m === 'YD' ? 'ydTime' : 'atTime']: 6 }), sw = z.events.filter((e) => e.kind === 'switch');
    assert.equal(z.status, 'ok', m); assert.ok(Math.abs(sw[0].t - 6) < 0.003, `${sw[0].t}`);
    near(z.tAcc - 6, sure(0, 0.95 * WS, UPH, tl), 5e-3);
  }
});

test('yıldızda ara hızda durma: "durdu"; kısa röle süresinde geçiş hızı elle hesapla aynı', () => {
  // yük hızla artar: TL = 20 + 400·(ω/ωs) → yıldız momentini 0,85·ns altında keser
  const mdl = model(), U = UPH / Math.sqrt(3), TL = (w) => 20 + 400 * (w / WS), P = theveninProvider({ E: UPH });
  let w = 0; while (Tm(w, U) > TL(w)) w += 0.001;
  const r = simulateStart({ mdl, method: 'YD', opts: { dt: 0.002 }, TL, provider: P });
  assert.ok(w < 0.85 * WS); assert.equal(r.status, 'stall'); assert.equal(r.events.length, 0);
  near(r.last.n, w * 60 / (2 * Math.PI), 5e-3);
  const z = run('YD', 40, { ydTime: 0.5 }), i = z.samples.t.findIndex((t) => t >= z.events[0].t - 1e-9);
  near(z.samples.n[i] * 2 * Math.PI / 60, hiz(0, z.events[0].t, U, 40), 2e-3);
});

test('ağ etüdü: bulgu motorun yıldızda kalkmadığını söyler, süre verilmez', () => {
  const p = { ...newPanel(), name: 'A', U: 400, U1: 230, ks: 1, circuits: [{ no: '1', desc: 'Motor', kind: 'motor', phase: '3F', P: 5.5, eta: 0.89, cos: 0.85, kst: 7, L: 10, S: 6, cable: 'NYY 4x6', curve: 'D', In: 16, start: 'YD' }] };
  p.feeder = { cable: 'NYY 4x50', L: 1, S: 50, mat: 'Cu' };
  const M = buildNetModel({ project: { list: [p], source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6, Ur: 400 } }, net: null });
  const go = (o) => runDynamicStart({ M, settings: { load: { type: 'const', t0: 1, tn: 1 }, motors: { 'A/1': o } } });
  const D = go({}), i = D.issues.find((x) => x.code === 'mdNoStart');
  assert.equal(D.results[0].ok, false); assert.equal(D.results[0].sim.tAcc, null);
  assert.equal(i.severity, 'error'); assert.match(i.text, /yıldızda.*motor kalkmıyor.*geçiş süresini girin/);
  const Z = go({ ydTime: 6 }); assert.equal(Z.results[0].ok, true); assert.ok(Z.results[0].sim.tAcc > 6);
  assert.deepEqual(normalizeMotorDyn({ ydTime: '6', atTime: '' }), { ydTime: 6 });
});
