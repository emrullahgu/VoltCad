// DC sistem: silinen / okunamayan akım 0 A sayılmaz (küçük akü, küçük kısa devre akımı); istenen süre yoksa KGK karşılaştırması yapılmış görünmez
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultState, runBattery, runShortCircuit, newSource, normalizeState } from '../src/dc/study.js';

const kos = (deg) => { const s = defaultState(); s.batt.chem = 'PbA-VRLA'; deg(s); return runBattery(JSON.parse(JSON.stringify(s))); };

test('akü görev çevrimi: boş ya da okunamayan periyot akımı / süresi akü boyunu küçültmez, periyot adıyla istenir', () => {
  const tam = kos(() => {}); assert.equal(tam.batt.ok, true);
  assert.ok(kos((s) => { s.batt.periods[1].A = 0; }).batt.C < tam.batt.C, 'yazılan 0 A geçerlidir');
  for (const [k, v] of [['A', null], ['A', ''], ['A', '40 A'], ['M', null], ['M', '58 dk']]) {
    const r = kos((s) => { s.batt.periods[1][k] = v; });
    assert.equal(r.batt.ok, false, `${k} = ${v}`); assert.match(r.batt.errors.join(), /2\. periyot/); assert.ok(r.issues.some((i) => i.code === 'DC.BAT.INPUT'));
  }
  for (const v of [null, '']) assert.ok(kos((s) => { s.batt.T_C = v; }).issues.some((i) => i.code === 'DC.BAT.TEMP' && i.severity === 'warning'), 'boş sıcaklık sessizce 25 °C olmaz');
  assert.ok(!tam.issues.some((i) => i.code === 'DC.BAT.TEMP'));
  assert.equal(kos((s) => { s.batt.T_C = null; s.batt.Tt = 1.2; }).batt.Tt, 1.2);
  const rast = (o) => kos((s) => { s.batt.random = o; }).batt;
  assert.ok(rast({ A: 200, M: 1 }).C > tam.batt.C); assert.equal(rast({ A: null, M: 1 }).C, tam.batt.C, 'boş rastgele yük: yük yok');
  assert.equal(rast({ A: '200 A', M: 1 }).ok, false); assert.equal(rast({ A: 200, M: null }).ok, false);
});

test('elle girilen DC kaynak: boş Ik 0 A sayılmaz (kesme kapasitesi denetimi sessizce geçmez)', () => {
  const kd = (Ik) => { const s = defaultState(); s.sc.sources = [{ ...newSource('custom'), ip_A: 9000, Ik_A: Ik, tp_s: 0.01, tau1_s: 0.005, tau2_s: 0.02 }]; s.sc.Icu_kA = 5; return runShortCircuit(JSON.parse(JSON.stringify(s))); };
  assert.ok(kd(8000).issues.some((i) => i.code === 'DC.SC.ICU' && i.severity === 'error'));
  assert.ok(!kd(0).issues.some((i) => i.severity === 'error'), 'kondansatör: yazılan 0 geçerli');
  assert.ok(kd(null).issues.some((i) => i.code === 'DC.SC.INPUT' && i.severity === 'error'));
  assert.equal(normalizeState({ sc: { sources: [{ kind: 'custom', ip_A: 1 }] } }).sc.sources[0].Ik_A, 0, 'alan hiç yoksa (eski kayıt) 0');
});

test('KGK: silinen AF 1 sayılmaz (süre %25 uzamaz); istenen süre boşsa karşılaştırılamadığı yazılır', () => {
  const k = (deg) => kos((s) => { s.ups.on = true; s.ups.P_W = 5000; s.ups.t_min = 5; deg(s.ups); });
  const tam = k(() => {}), bos = k((u) => { u.AF = null; });
  assert.equal(bos.ups.autonomy.t_min, tam.ups.autonomy.t_min); assert.ok(bos.issues.some((i) => i.code === 'DC.UPS.NOTE' && /AF/.test(i.text)));
  assert.ok(k((u) => { u.AF = 1; }).ups.autonomy.t_min > tam.ups.autonomy.t_min);
  assert.ok(!tam.issues.some((i) => i.code === 'DC.UPS.INPUT'));
  assert.ok(k((u) => { u.t_min = null; }).issues.some((i) => i.code === 'DC.UPS.INPUT'));
});
