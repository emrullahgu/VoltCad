// qodo inceleme bulguları için gerileme testleri (acil aydınlatma kamaşması, ark parlaması etiketi / LISP değerleri).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maxIntensityInZone, glareCheck } from '../src/light/emergency.js';
import { prepareInstance } from '../src/light/illum.js';
import { runArcStudy, normalizeState, DEFAULT_STATE, normalizeBusCfg } from '../src/arcflash/study.js';
import * as labels from '../src/arcflash/labels.js';

// Dar tepe: C = 0° düzleminde yalnız γ = 62,5° → 1000 cd; diğer her yerde 10 cd. Ölçüm 15° × 2,5°.
function peakType({ sym = 'none', peakC = 0 } = {}) {
  const gA = []; for (let g = 0; g <= 180; g += 2.5) gA.push(g);
  const pa = []; for (let c = 0; c < (sym === 'c0' ? 181 : 360); c += 15) pa.push(c);
  const planes = pa.map((a) => ({ a, v: gA.map((g) => (a === peakC && g === 62.5 ? 1000 : 10)) }));
  return { id: 'PEAK', ph: { sym, planes, pa, gAngles: gA, tilt: null } };
}
const D2R = Math.PI / 180;

test('kamaşma: ızgara arasına düşen dar tepe kaçırılmaz (döndürülmüş, simetrili ve eğimli armatür)', () => {
  const T = peakType();
  for (const rotZ of [0, 2 * D2R, 7.3 * D2R]) {
    const mx = maxIntensityInZone(prepareInstance({ x: 0, y: 0, z: 3, rotZ, type: T }, T, { MF: 1 }));
    assert.ok(Math.abs(mx.I - 1000) < 1e-9, `rotZ ${rotZ}: ${mx.I}`);
    assert.ok(Math.abs(mx.gamma - 62.5) < 1e-9);
  }
  // c0 simetrisi: tepe C = 30° düzleminde → aynalı C = 330° de aynı değer
  const S = peakType({ sym: 'c0', peakC: 30 });
  assert.ok(Math.abs(maxIntensityInZone(prepareInstance({ x: 0, y: 0, z: 3, rotZ: 1 * D2R, type: S }, S, { MF: 1 })).I - 1000) < 1e-9);
  // eğimli armatür: tepe düğümü dünya bölgesinde kalır (10° eğim, γ_dünya ∈ [52,5; 72,5])
  const tilted = maxIntensityInZone(prepareInstance({ x: 0, y: 0, z: 3, rotZ: 3 * D2R, tilt: 10 * D2R, type: T }, T, { MF: 1 }));
  assert.ok(Math.abs(tilted.I - 1000) < 1e-9, `eğimli: ${tilted.I}`);
  // denetim: 2,4 m'de sınır 500 cd → 1000 cd tepe kaçırılmamalı
  const G = glareCheck([{ x: 0, y: 0, z: 2.4, rotZ: 2 * D2R, type: T, uid: 'L1' }]);
  assert.equal(G[0].ok, false);
  assert.ok(Math.abs(G[0].Imax - 1000) < 1e-9);
});

function scWithInfinite() {
  const bus = (Ik3, extra = {}) => ({ Ik3, Un: 400, Z1: { R: 0.003, X: 0.01 }, ...extra });
  return {
    modes: [{ id: 'N', name: 'Normal' }, { id: 'S', name: 'Şebeke sonsuz' }],
    perMode: new Map([
      ['N', { max: { buses: new Map([['P:ADP', bus(20000)]]) }, min: { buses: new Map([['P:ADP', bus(15000)]]) } }],
      ['S', { max: { buses: new Map([['P:ADP', bus(0, { infinite: true })]]) }, min: { buses: new Map([['P:ADP', bus(0, { infinite: true })]]) } }],
    ]),
    buses: [{ id: 'P:ADP', name: 'ADP', atMax: { Un: 400 } }],
  };
}

test('ark etiketi: sonsuz kaynaklı (Ibf belirsiz) mod varken diğer moddan etiket basılmaz', () => {
  const st = normalizeState(DEFAULT_STATE());
  st.buses['P:ADP'] = normalizeBusCfg({ prot: { src: 'manual', t_s: 0.1 } });
  st.settings.engineer = 'Deneme';
  const R = runArcStudy({ sc: scWithInfinite(), state: st });
  const b = R.buses.find((x) => x.id === 'P:ADP');
  assert.ok(b.worst, 'hesaplanabilen mod var');
  assert.equal(b.unresolved.length, 2);
  assert.ok(R.issues.some((i) => i.code === 'ARC.INF'));
  const L = labels.labelData(b, st.settings, { version: '1', date: '2026-12-01' });
  assert.equal(L.ok, false);
  assert.match(L.reason, /belirsiz/);
  // beslenmeyen mod (Ik3 = 0, sonsuz değil) belirsizlik değildir: etiket üretilir
  const sc = scWithInfinite();
  for (const k of ['max', 'min']) sc.perMode.get('S')[k].buses.get('P:ADP').infinite = false;
  const R2 = runArcStudy({ sc, state: st });
  const b2 = R2.buses.find((x) => x.id === 'P:ADP');
  assert.equal(b2.unresolved.length, 0);
  assert.equal(labels.labelData(b2, st.settings, { version: '1', date: '2026-12-01' }).ok, true);
});

test('ark LISP değerleri: geçerli en kötü durum yoksa nil (model dışı, eksik süre, belirsiz Ibf)', () => {
  assert.equal(typeof labels.arcValue, 'function');
  const st = normalizeState(DEFAULT_STATE());
  st.buses['M:1'] = normalizeBusCfg({ name: 'İyi', Un_V: 400, Ibf_kA: 20, prot: { src: 'manual', t_s: 0.1 } });
  st.buses['M:2'] = normalizeBusCfg({ name: 'Uzak', Un_V: 400, Ibf_kA: 20, D: 200, prot: { src: 'manual', t_s: 0.1 } });
  st.buses['M:3'] = normalizeBusCfg({ name: 'DC1', dc: { on: true, V: 220, Ibf_kA: 8, T_s: 0.2, box: true }, Un_V: 220, Ibf_kA: 8 });
  const R = runArcStudy({ sc: null, state: st });
  const by = (id) => R.buses.find((b) => b.id === id);
  assert.ok(labels.arcValue(by('M:1'), 'E') > 0);
  assert.equal(labels.arcValue(by('M:1'), 'E'), by('M:1').worst.E_cal);
  assert.equal(labels.arcValue(by('M:1'), 'AFB'), by('M:1').worst.AFB_mm);
  assert.ok(by('M:2').worst && by('M:2').worst.inRange === false, 'model dışı sonuç tanılama için durur');
  assert.equal(labels.arcValue(by('M:2'), 'E'), null);
  assert.equal(labels.arcValue(by('M:2'), 'AFB'), null);
  assert.equal(labels.arcValue(by('M:3'), 'E'), by('M:3').dc.E_cal);
  assert.equal(labels.arcValue(null, 'E'), null);
  const st2 = normalizeState(DEFAULT_STATE());
  st2.buses['P:ADP'] = normalizeBusCfg({ prot: { src: 'manual', t_s: 0.1 } });
  const bi = runArcStudy({ sc: scWithInfinite(), state: st2 }).buses[0];
  assert.equal(labels.arcValue(bi, 'E'), null);
});
