// qodo inceleme bulguları — regresyon testleri (FV elektrik kararı, dengesiz akışta girdi yük nesneleri, IEEE 519 çift harmonik).
// Örnek modül / evirici kurgusaldır (tests/pvstrings-fixtures.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { analyzePvElec, elecWorst } from '../src/pv/elecdesign.js';
import { checkDesign } from '../src/pv/strings.js';
import { solveUnbalanced, summarizeUnbal } from '../src/net/unbal.js';
import { ieee519Class, ieee519CurrentLimit } from '../src/harmonics.js';
import * as X from '../src/net/cmatrix.js';

const design = (cfg = {}, inv = {}) => ({ id: 'fv-q', name: 'Çatı', module: MOD, inverter: { ...INV, ...inv }, site: SITE, config: { ns: 18, np: 2, nInv: 1, ...cfg } });

test('#1 GESDC: STRING boyutlandırma hatası (Voc,maks > evirici) elektrik kararını UYGUN DEĞİL yapar', () => {
  const ok = analyzePvElec(design(), {}, { sit: { lps: false } });
  assert.equal(ok.ok, true, 'temel tasarım elektrik açısından uygun');
  assert.ok(!ok.checks.some((k) => k.code === 'PVE.STRING'));
  const d = design({ ns: 21 }); // 21 × 54,85 V ≈ 1152 V > 1100 V
  const s = checkDesign(d);
  assert.equal(s.ok, false);
  assert.ok(s.checks.some((k) => k.code === 'PV.VOC.INV' && k.ok === false));
  const r = analyzePvElec(d, {}, { sit: { lps: false } });
  assert.equal(r.ok, false, 'string hatası karara taşınmalı');
  assert.equal(elecWorst(r), 'error');
  const k = r.checks.find((x) => x.code === 'PVE.STRING');
  assert.ok(k && k.ok === false && k.severity === 'error' && k.src === 'PV.VOC.INV');
  assert.match(k.message, /STRING/);
  assert.ok(r.groups.length > 0, 'kablo / koruma hesapları yine yapılır');
  // giriş sayısı aşımı (PV.INPUTS) birleştirici kutuyla çözülür: karara taşınmaz
  const box = design({ np: 3 }, { Isc_max_mppt_A: 40 }); // 3 × 12,81 = 38,44 A ≤ 40 A
  assert.ok(checkDesign(box).checks.some((x) => x.code === 'PV.INPUTS' && x.ok === false));
  const rb = analyzePvElec(box, {}, { sit: { lps: false } });
  assert.ok(rb.groups[0].combinerUsed);
  assert.ok(!rb.checks.some((x) => x.code === 'PVE.STRING'));
});

test('#18 dengesiz akış: atlanan yük işareti girdi nesnesine yazılmaz; faz düzeltilince yük yeniden çözüme katılır', () => {
  const { C } = X;
  const Z = [[C(0.1), C(), C()], [C(), C(0.1), C()], [C(), C(), C(0.1)]];
  const net = { nodes: [{ id: 'S', Un: 400 }, { id: 'B', Un: 400 }], source: { node: 'S', E: 230 }, branches: [{ id: 'SB', from: 'S', to: 'B', Z, phases: 'b' }], loads: [{ id: 'lx', node: 'B', conn: 'ab', P: 1 }] };
  const R1 = solveUnbalanced(net);
  assert.ok(R1.issues.some((i) => i.code === 'loadPhase'));
  assert.equal(summarizeUnbal(R1).loads.get('lx').skipped, true);
  assert.deepEqual(Object.keys(net.loads[0]).sort(), ['P', 'conn', 'id', 'node'], 'girdi yük nesnesi değiştirilmemeli');
  net.branches[0].phases = 'abc';
  const R2 = solveUnbalanced(net);
  assert.ok(!R2.issues.some((i) => i.code === 'loadPhase'));
  const L = summarizeUnbal(R2).loads.get('lx');
  assert.ok(!L.skipped, 'yük artık atlanmamalı');
  assert.ok(R2.Iload.has('lx'));
  assert.ok(L.P > 0.9, `P = ${L.P}`);
});

test('#5 IEEE 519-2022 Tablo 2 dipnotu: h ≤ 6 çiftler %50, h > 6 çiftler tablo değeri (2014: tüm çiftler %25 — bu profil 2022)', () => {
  const cls = ieee519Class(10); // < 20
  assert.equal(ieee519CurrentLimit(cls, 2), 2.0);
  assert.equal(ieee519CurrentLimit(cls, 6), 2.0);
  assert.equal(ieee519CurrentLimit(cls, 8), 4.0);
  assert.equal(ieee519CurrentLimit(cls, 5), 4.0);
});
