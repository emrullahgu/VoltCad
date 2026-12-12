// Dinamik motor hızlanması — inceleme düzeltmeleri (yumuşak yol verici rampasında yanlış durma; tMax'ta tAcc varken zaman aşımı).
// Tüm veriler KURGUSALDIR (gerçek motor / yük / üretici verisi değildir).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { motorData } from '../src/net/motorstart.js';
import { buildMotorModel, loadTorqueFn, simulateStart, theveninProvider, normalizeMdSettings, runDynamicStart } from '../src/net/motordyn.js';
import { buildNetModel } from '../src/net/model.js';
import { newPanel } from '../src/panel.js';

const md30 = () => motorData({ P: 30, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.35, tlr: 2.2 }, { Unom: 400, conn: '3F' });

test('SS rampası sürerken (t < tr) 2 s durma denetimi kalkışı kesmez — sabit momentli yükte motor rampa sonunda kalkar', () => {
  const mdl = buildMotorModel(md30(), { J: 2, nN: 1470, tk: 2.8 }, normalizeMdSettings({}));
  const prov = theveninProvider({ E: 400 / Math.sqrt(3) });
  for (const [ssRamp, t0] of [[20, 0.5], [10, 0.5], [20, 0.8]]) {
    const r = simulateStart({ mdl, method: 'SS', opts: { ssRamp, tMax: 120 }, TL: loadTorqueFn({ type: 'const', t0, tn: t0 }, mdl), provider: prov });
    assert.equal(r.status, 'ok', `ssRamp=${ssRamp}, t0=${t0}: ${r.status}`);
    assert.ok(r.tAcc > 2, 'kopma rampanın içinde, 2 s sonrasında');
    assert.ok(r.events.some((e) => e.kind === 'end'));
  }
});

test('SS: akım sınırında kalıp hiç kopamayan motor rampa bitiminden sonra yine durma/kalkamama olarak raporlanır', () => {
  const mdl = buildMotorModel(md30(), { J: 2, nN: 1470, tk: 2.8 }, normalizeMdSettings({}));
  const prov = theveninProvider({ E: 400 / Math.sqrt(3) });
  const In = mdl.In ?? 55;
  const r = simulateStart({ mdl, method: 'SS', opts: { ssRamp: 5, tMax: 120, Ilim: 1.5 * In }, TL: loadTorqueFn({ type: 'const', t0: 0.9, tn: 0.9 }, mdl), provider: prov });
  assert.ok(r.status === 'noStart' || r.status === 'stall', r.status);
  assert.ok(r.samples.t[r.samples.t.length - 1] >= 5, 'karar rampa bitiminden önce verilmez');
});

test('tMax, tAcc + tAfter içinde kalırsa: son hıza ulaşılmışsa durum "ok", mdTimeout yok', () => {
  const p = newPanel();
  p.name = 'ADP';
  p.circuits = [{ no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 22, eta: 0.92, cos: 0.85, kst: 7, cosst: 0.3, tlr: 2.0, L: 120, cable: 'NYY 4x10', S: 10, curve: 'D', In: 50 }];
  const M = buildNetModel({ project: { list: [p], source: { SkQ: 250, Sr: 400, uk: 4, Pk: 4.6, Ur: 400 } }, net: null });
  const ref = runDynamicStart({ M, settings: { motors: { 'ADP/1': { J: 3 } } } }).results[0];
  assert.ok(ref.sim.tAcc > 0);
  const tMax = Math.ceil(ref.sim.tAcc * 10) / 10 + 0.2;
  const D = runDynamicStart({ M, settings: { tMax, tAfter: 1, motors: { 'ADP/1': { J: 3 } } } });
  const r = D.results[0];
  assert.ok(r.sim.tAcc != null && r.sim.tAcc + 1 > tMax, 'senaryo: tAcc + tAfter > tMax');
  assert.equal(r.sim.status, 'ok');
  assert.ok(!D.issues.some((i) => i.code === 'mdTimeout' || i.id === 'mdTimeout' || /mdTimeout/.test(JSON.stringify(i))));
  // tAcc yoksa hâlâ zaman aşımı
  const D2 = runDynamicStart({ M, settings: { tMax: 1, motors: { 'ADP/1': { J: 300 } } } });
  assert.equal(D2.results[0].sim.status, 'timeout');
});
