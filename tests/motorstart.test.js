// Statik motor kalkışı (src/net/motorstart.js) — elle hesap (kapalı biçim) doğrulamaları ve ağ modeli üzerinde etüt.
// Tüm veriler KURGUSALDIR (gerçek motor / jeneratör / üretici verisi değildir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as X from '../src/net/cmatrix.js';
import {
  motorData, lockedRotorZ, startingLoad, approxDip, genTransientZ, solveStartStep, runMotorStart, normalizeMsSettings, codeLetterSlr,
  motorStartCsv, MS_DEFAULTS, MS_METHODS, CODE_LETTERS,
} from '../src/net/motorstart.js';
import { voltageDip } from '../src/net/sources.js';
import { buildNetModel } from '../src/net/model.js';
import { newPanel } from '../src/panel.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const E0 = 400 / SQ3;
const near = (a, b, rel = 1e-6, abs = 1e-9) => Math.abs(a - b) <= Math.max(abs, rel * Math.max(Math.abs(a), Math.abs(b)));

// tek baralı ağ: kaynak (E, Zs) → bara B; motor yükü B'de
const oneBus = (Zs = C(), loads = []) => ({ nodes: [{ id: 'S', Un: 400 }, { id: 'B', Un: 400 }], sources: [{ id: 'S', E: E0, Z: Zs }], branches: [{ id: 'b', a: 'S', b: 'B', Z: C(), Zn: C() }], loads });
const motorBase = (P = 0, Q = 0) => ({ id: 'M', node: 'B', conn: '3F', P, Q, model: 'P', Unom: 400, meta: { kind: 'motor' } });
const phaseMag = (R, k) => X.abs(X.sub(R.V.get(k)[0], R.V.get(k)[3]));

test('giriş görünür gücü, kst, kilitli rotor empedansı (elle hesap)', () => {
  // Pn = 11 kW, η = 0,9, cos φ = 0,85 → S_giriş = 11/(0,9·0,85) = 14,379 kVA; kst = 7 → S_LR = 100,65 kVA
  const md = motorData({ P: 11, eta: 0.9, cos: 0.85, kst: 7, cosst: 0.3 }, { Unom: 400, conn: '3F' });
  assert.ok(near(md.Sin, 11 / (0.9 * 0.85)));
  assert.ok(near(md.SLR, 7 * 11 / (0.9 * 0.85)));
  assert.ok(near(md.In, md.Sin * 1e3 / (SQ3 * 400)));
  assert.ok(near(md.ZLR, 400 * 400 / (md.SLR * 1e3)));
  assert.ok(near(lockedRotorZ(400, 7, md.Sin), md.ZLR));
  assert.equal(md.kstSrc, 'I_LR/In');
  assert.deepEqual(md.assumed, []);
  // çıkış gücüyle hesap (yanlış) kalkış kVA'sını eksik verir: 7·11/0,85 < 7·S_giriş
  assert.ok(7 * 11 / 0.85 < md.SLR);
  // eksik veri → kabuller
  const md2 = motorData({ P: 5.5 }, { Unom: 400, conn: '3F' });
  assert.equal(md2.kst, 7);
  assert.ok(md2.assumed.some((a) => /η/.test(a)) && md2.assumed.some((a) => /kst/.test(a)) && md2.assumed.some((a) => /cos φst/.test(a)));
});

test('kod harfi ve sLR (kVA/kW) → S_LR; kst önceliği', () => {
  assert.ok(near(codeLetterSlr('H'), 7.1 / 0.746));
  assert.ok(near(codeLetterSlr('g'), 6.3 / 0.746));
  assert.equal(codeLetterSlr('I'), null); // I harfi tabloda yok
  assert.equal(Object.keys(CODE_LETTERS).length, 19);
  const a = motorData({ P: 30, eta: 0.93, cos: 0.86, kstCode: 'H' }, { Unom: 400 });
  assert.ok(near(a.SLR, 30 * 7.1 / 0.746));
  assert.ok(near(a.kst, a.SLR / a.Sin));
  assert.match(a.kstSrc, /kod harfi H/);
  const b = motorData({ P: 30, eta: 0.93, cos: 0.86, slr: 9 }, { Unom: 400 });
  assert.ok(near(b.SLR, 270));
  const c = motorData({ P: 30, eta: 0.93, cos: 0.86, slr: 9, kst: 6 }, { Unom: 400 });
  assert.equal(c.kstSrc, 'I_LR/In');
});

test('yol verme yöntemleri: hat tarafı kalkış gücü / akımı', () => {
  const base = { P: 22, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.3 };
  const dol = motorData({ ...base, start: 'DOL' }, { Unom: 400 });
  const yd = motorData({ ...base, start: 'YD' }, { Unom: 400 });
  const at = motorData({ ...base, start: 'AT', startTap: 0.65 }, { Unom: 400 });
  const ss = motorData({ ...base, start: 'SS', startLim: 3.5 }, { Unom: 400 });
  const vfd = motorData({ ...base, start: 'VFD' }, { Unom: 400 });
  assert.ok(near(yd.Sline, dol.Sline / 3) && near(yd.kT, 1 / 3));
  assert.ok(near(at.Sline, dol.Sline * 0.65 * 0.65) && near(at.kT, 0.4225));
  assert.ok(near(ss.Iline, 3.5 * ss.In) && ss.model === 'I');
  assert.ok(near(ss.kT, (3.5 / 7) ** 2));
  assert.ok(near(vfd.Iline, vfd.In) && near(vfd.cosLine, 0.95));
  // yumuşak yol verici akım sınırı kilitli rotor akımını aşamaz
  const ss2 = motorData({ ...base, start: 'SS', startLim: 9 }, { Unom: 400 });
  assert.ok(near(ss2.Iline, ss2.ILR));
  // bilinmeyen yöntem → DOL
  assert.equal(motorData({ ...base, start: 'XYZ' }, { Unom: 400 }).method, 'DOL');
  assert.equal(Object.keys(MS_METHODS).join(','), 'DOL,YD,AT,SS,VFD');
});

test('elle hesap 1: ideal kaynak + Zs, DOL — V = E·Z_LR/(Z_LR + Zs)', () => {
  const md = motorData({ P: 11, eta: 0.9, cos: 0.85, kst: 7, cosst: 0.3 }, { Unom: 400 });
  const Zs = C(0.005, 0.05);
  const net = oneBus(Zs, [motorBase()]);
  const r = solveStartStep(net, { startNew: [startingLoad(net.loads[0], md)] });
  assert.ok(r.converged);
  const ZLR = X.polar(md.ZLR, Math.acos(0.3));
  const Vexp = X.abs(X.mul(C(E0), X.div(ZLR, X.add(ZLR, Zs))));
  assert.ok(near(phaseMag(r.start.R, 'B'), Vexp, 1e-6));
  assert.ok(near(phaseMag(r.pre.R, 'B'), E0, 1e-9));
  // yıldız-üçgen: Z = 3·Z_LR
  const yd = motorData({ P: 11, eta: 0.9, cos: 0.85, kst: 7, cosst: 0.3, start: 'YD' }, { Unom: 400 });
  const r2 = solveStartStep(net, { startNew: [startingLoad(net.loads[0], yd)] });
  const Z3 = X.scale(ZLR, 3);
  assert.ok(near(phaseMag(r2.start.R, 'B'), X.abs(X.mul(C(E0), X.div(Z3, X.add(Z3, Zs)))), 1e-6));
  // oto-trafo a = 0,5: Z = Z_LR/a²
  const at = motorData({ P: 11, eta: 0.9, cos: 0.85, kst: 7, cosst: 0.3, start: 'AT', startTap: 0.5 }, { Unom: 400 });
  const r3 = solveStartStep(net, { startNew: [startingLoad(net.loads[0], at)] });
  const Z4 = X.scale(ZLR, 4);
  assert.ok(near(phaseMag(r3.start.R, 'B'), X.abs(X.mul(C(E0), X.div(Z4, X.add(Z4, Zs)))), 1e-6));
});

test('elle hesap 2: sabit akım (yumuşak yol verici) — hat akımı k·In', () => {
  const md = motorData({ P: 30, eta: 0.92, cos: 0.86, kst: 7, cosst: 0.35, start: 'SS', startLim: 3 }, { Unom: 400 });
  const net = oneBus(C(0.004, 0.03), [motorBase()]);
  const r = solveStartStep(net, { startNew: [startingLoad(net.loads[0], md)] });
  assert.ok(r.converged);
  const I = r.start.S.loads.get('M').mag;
  for (const i of I) assert.ok(near(i, 3 * md.In, 1e-6));
});

test('elle hesap 3: yüksüz jeneratör, R = 0, cos φst = 0 → d = x′d·s/(1 + x′d·s) (sources.js voltageDip ile özdeş)', () => {
  const Sr = 200, xdp = 25;
  const Zg = genTransientZ({ Sr, Ur: 400, xdp });
  assert.ok(near(Zg.im, 0.25 * 400 * 400 / 200e3) && Zg.re === 0);
  const md = motorData({ P: 37, eta: 0.93, cos: 0.86, kst: 6.5, cosst: 0 }, { Unom: 400 });
  const net = oneBus(C(), [motorBase()]);
  const r = solveStartStep(net, { startNew: [startingLoad(net.loads[0], md)], gen: new Map([['S', Zg]]) });
  const d = 1 - phaseMag(r.start.R, 'B') / E0;
  assert.ok(near(d, voltageDip(md.SLR, Sr, 0.25), 1e-6), `${d} ≠ ${voltageDip(md.SLR, Sr, 0.25)}`);
});

test('elle hesap 4: yüklü jeneratör — E′ = U + jX′d·I_önce, ardından paralel empedans bölücü', () => {
  const Sr = 250, Zg = genTransientZ({ Sr, Ur: 400, xdp: 20 });
  // önceden 60 kW sabit empedans (omik) yük: Y eşdeğeri R = 400²/60 kW
  const Rl = 400 * 400 / 60e3;
  const other = { id: 'L', node: 'B', conn: '3F', P: 60, Q: 0, model: 'Z', Unom: 400 };
  const md = motorData({ P: 30, eta: 0.92, cos: 0.86, kst: 7, cosst: 0.3 }, { Unom: 400 });
  const net = oneBus(C(), [other, motorBase()]);
  const r = solveStartStep(net, { startNew: [startingLoad(net.loads[1], md)], gen: new Map([['S', Zg]]) });
  assert.ok(r.converged);
  const Ipre = E0 / Rl;
  const Ep = X.add(C(E0), X.mul(Zg, C(Ipre)));
  const Zm = X.polar(md.ZLR, Math.acos(0.3));
  const Zp = X.div(X.mul(Zm, C(Rl)), X.add(Zm, C(Rl)));
  const Vexp = X.abs(X.mul(Ep, X.div(Zp, X.add(Zp, Zg))));
  assert.ok(near(phaseMag(r.start.R, 'B'), Vexp, 1e-6));
  assert.ok(near(phaseMag(r.pre.R, 'B'), E0, 1e-9), 'önce: AVR uç gerilimini tutar');
});

test('yaklaşık çökme S/(S + Sk) ve ayar normalizasyonu', () => {
  assert.ok(near(approxDip(1000, 9), 100 * 1000 / 10000));
  assert.equal(approxDip(0, 5), 0);
  assert.equal(approxDip(100, null), 0);
  const st = normalizeMsSettings({ dipMotor: 200, cosst: 2, sources: { G1: { xdp: 30, rx: 'x' } }, sequence: { on: true, steps: [{ t: 5, motors: ['A/1', 'A/1'] }, { t: -1, motors: ['x'] }, { t: 0, motors: ['A/2'] }] } });
  assert.equal(st.dipMotor, MS_DEFAULTS.dipMotor);
  assert.equal(st.cosst, MS_DEFAULTS.cosst);
  assert.deepEqual(st.sources, { G1: { xdp: 30 } });
  assert.deepEqual(st.sequence.steps, [{ t: 0, motors: ['A/2'] }, { t: 5, motors: ['A/1'] }]);
});

// ---------------------------------------------------------------- ağ modeli
function motorProject({ L = 60, gen = false } = {}) {
  const p = newPanel();
  p.name = 'ADP'; p.feeder.L = 30; // yeni panonun besleme boyu boştur; tam veri
  p.circuits = [
    { no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 22, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.3, L, cable: 'NYY 4x10', S: 10, curve: 'D', In: 50 },
    { no: '2', desc: 'Fan', kind: 'motor', phase: '3F', P: 11, eta: 0.9, cos: 0.85, kst: 6.5, cosst: 0.35, L, cable: 'NYY 4x4', S: 4, curve: 'D', In: 25, start: 'YD' },
    { no: '3', desc: 'Aydınlatma', kind: 'aydinlatma', phase: 'L1', P: 2, cos: 0.95, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
  ];
  const project = { list: [p], source: { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 } };
  const net = gen ? { version: 1, sources: [{ id: 'G1', kind: 'gen', name: 'G1', bus: 'ADP', params: { Sr: 100, Ur: 400 }, sw: { id: 'M:ADP', normal: 'closed' } }] } : null;
  return { project, M: buildNetModel({ project, net }) };
}

test('ağ modeli: her motor tek tek — motor ucu ≥ bara çökmesi; yaklaşık ile tutarlı; CSV', () => {
  const { M } = motorProject();
  const R = runMotorStart({ M });
  assert.equal(R.motors.length, 2);
  assert.deepEqual(R.motors.map((m) => m.key), ['ADP/1', 'ADP/2']);
  assert.equal(R.cases.length, 2);
  for (const c of R.cases) {
    assert.ok(c.converged);
    const m = c.motorsAt[0];
    const bus = c.buses.find((b) => b.name === 'ADP');
    assert.ok(m.dip > bus.dip && bus.dip > 0, `${m.dip} > ${bus.dip}`);
    // doğrusal yaklaşık formül (açılar dahil) fazörsel sonuca yakındır; fark: diğer yüklerin sabit güç modeli gerilim düşünce akımı artırır
    assert.ok(Math.abs(m.approx - m.dip) < 0.15 * m.dip + 0.3, `${m.approx} ~ ${m.dip}`);
  }
  // yıldız-üçgen fanın hat kalkış gücü 1/3
  const fan = R.motors.find((m) => m.key === 'ADP/2');
  assert.ok(near(fan.md.Sline, fan.md.SLR / 3));
  const csv = motorStartCsv(R);
  assert.match(csv, /Motorlar/);
  assert.match(csv, /Pompa/);
  assert.ok(csv.startsWith('﻿'));
});

test('ağ modeli: eşik aşımı bulguları (kullanıcı eşiği)', () => {
  const { M } = motorProject({ L: 150 });
  const R = runMotorStart({ M, settings: { dipMotor: 2, dipOther: 1 } });
  assert.ok(R.issues.some((i) => i.code === 'msMotorDip'));
  assert.ok(R.issues.some((i) => i.code === 'msBusDip'));
  const R2 = runMotorStart({ M, settings: { dipMotor: 60, uMinMotor: 10, dipOther: 60, uMinOther: 10 } });
  assert.ok(!R2.issues.some((i) => /Dip$/.test(i.code)));
  assert.ok(R2.cases.every((c) => c.ok));
});

test('jeneratör beslemeli: x′d ile; L = 0 → kapalı biçimle aynı', () => {
  const { M } = motorProject({ L: 0, gen: true });
  const R = runMotorStart({ M, settings: { sources: { G1: { xdp: 30 } }, individual: true } });
  assert.equal(R.gen.length, 1);
  const c = R.cases.find((x) => x.key === 'ADP/1');
  assert.ok(c.converged);
  // önce: diğer yükler (fan 11/0,9 kW, aydınlatma 2 kW 1F) çalışıyor — elle: E′ ve yükler sabit güç; burada yalnız
  // motor ucunun jeneratör x′d ile belirgin çökmesi ve kaynak satırının geçici işaretli olması denetlenir
  assert.ok(c.sources.some((s) => s.transient));
  const md = R.motors.find((m) => m.key === 'ADP/1').md;
  const dApprox = 100 * voltageDip(md.SLR, 100, 0.3);
  assert.ok(Math.abs(c.motorsAt[0].dip - dApprox) < 0.1 * dApprox, `${c.motorsAt[0].dip} ~ ${dApprox}`);
  // x′d girilmezse varsayılan + bilgi bulgusu
  const R2 = runMotorStart({ M });
  assert.ok(R2.issues.some((i) => i.code === 'msGenXd'));
});

test('sıralı kalkış: önceki motorlar çalışan yük, süre içindekiler hâlâ kalkışta, sonrakiler kapalı', () => {
  const { M } = motorProject();
  const R = runMotorStart({ M, settings: { individual: false, sequence: { on: true, steps: [{ t: 0, motors: ['ADP/1'] }, { t: 10, motors: ['ADP/2'] }, { t: 12, motors: ['YOK/9'] }] } } });
  assert.equal(R.cases.length, 0);
  const S = R.sequence;
  assert.equal(S.steps.length, 2);
  assert.deepEqual(S.steps[0].starting, ['ADP/1']);
  assert.deepEqual(S.steps[0].off, [R.motors[1].id]);
  assert.deepEqual(S.steps[1].starting, ['ADP/2']);
  assert.deepEqual(S.steps[1].still, []);
  assert.ok(S.steps[1].running.includes('ADP/1'));
  assert.ok(R.issues.some((i) => i.code === 'msSeqUnknown'));
  // adım 2'nin önceki durumunda pompa çalışıyor → bara önce gerilimi adım 1'inkinden düşük
  const b1 = S.steps[0].buses.find((b) => b.name === 'ADP'), b2 = S.steps[1].buses.find((b) => b.name === 'ADP');
  assert.ok(b2.Upre < b1.Upre);
  // örtüşme: tst = 20 s → pompa t = 10'da hâlâ kalkışta
  for (const c of M.G.topo.byName.get('ADP').circuits) if (c.no === '1') c.tst = 20;
  const R2 = runMotorStart({ M, settings: { individual: false, sequence: { on: true, steps: [{ t: 0, motors: ['ADP/1'] }, { t: 10, motors: ['ADP/2'] }] } } });
  assert.deepEqual(R2.sequence.steps[1].still, ['ADP/1']);
  assert.ok(R2.sequence.steps[1].worstBus.dip > 0);
  assert.equal(R2.sequence.steps[1].motorsAt.length, 2);
});

test('kalkış momenti: Tst/Tn = tLR·kT·(U/Un)² ve uyarı', () => {
  const { M } = motorProject({ L: 150 });
  for (const c of M.G.topo.byName.get('ADP').circuits) if (c.no === '2') c.tlr = 2.2; // YD: kT = 1/3
  const R = runMotorStart({ M });
  const m = R.cases.find((c) => c.key === 'ADP/2').motorsAt[0];
  assert.ok(near(m.torque, 2.2 / 3 * (m.Ust / 100) ** 2));
  assert.ok(R.issues.some((i) => i.code === 'msTorque'));
});
