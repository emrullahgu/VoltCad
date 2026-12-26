// Trafo Sr / uk girilmemişse motor kalkışı ve dengesiz akış "uygun" demez (kaynak empedansı 0 alınınca çökme ≈ 0 çıkar). Ağ kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject } from '../src/panel.js';
import { buildNetModel } from '../src/net/model.js';
import { runMotorStart, motorStartCsv } from '../src/net/motorstart.js';
import { runDynamicStart } from '../src/net/motordyn.js';
import { runUnbalanced } from '../src/net/unbalrun.js';
import { runHarmonicStudy, dropSpectrum } from '../src/net/harmflow.js';

const kos = (s) => {
  const p = { list: [{ ...newPanel(), name: 'AP', supply: 'trafo', mainIn: 160, feeder: { cable: 'NYY', L: 10, S: 95, mat: 'Cu' }, circuits: [
    { no: 1, desc: 'Motor', kind: 'motor', phase: '3F', P: 45, cos: 0.86, eta: 0.92, kst: 7, L: 15, S: 35, cable: 'NYY', In: 100, curve: 'D' },
    { no: 2, desc: 'Isıtıcı', kind: 'diger', phase: 'L1', P: 5, cos: 0.95, L: 10, S: 6, cable: 'NYM', In: 32 }] }], source: { kind: 'trafo', Sr: 100, uk: 4, Pk: 1.75, SkQ: 100, ...s } };
  const M = buildNetModel({ project: p, net: null }), panelRes = computeProject(p.list, p.source);
  return { ms: runMotorStart({ M, panelRes }), dy: runDynamicStart({ M, panelRes, keys: ['AP/1'] }), ub: runUnbalanced({ M }), hf: runHarmonicStudy({ M, lf: false, scan: false, settings: { byKind: { motor: '6p' }, inj: [{ on: true, name: 'E', bus: 'AP', I1: 60, spec: '6p', cos: 0.95 }] } }) };
};

test('elle hesap: 45 kW motor, 100 kVA trafo — çökme %14 dolayındadır ve sınırı aşar', () => {
  // S_kalkış = 7·45/(0,86·0,92) = 398 kVA; S_k,trafo = 100/0,04 = 2500 kVA; çökme ≲ 398/(398 + 2500) = %13,7 + kablo payı − yük
  const c = kos({}).ms.cases[0]; assert.equal(c.ok, false); assert.ok(c.worstBus.dip > 12 && c.worstBus.dip < 16, String(c.worstBus.dip));
});

test('Sr ya da uk boş / okunamıyor: kalkış, dinamik kalkış, VUF ve THDv kontrol edilemedi, nedeni yazılır', () => {
  for (const s of [{ Sr: '' }, { Sr: null }, { Sr: '100 kVA' }, { uk: '' }, { uk: 0 }, { Sr: '', uk: '', Pk: '', SkQ: '' }]) {
    const k = JSON.stringify(s), { ms, dy, ub, hf } = kos(s);
    assert.equal(ms.cases[0].ok, null, k); assert.ok(ms.issues.some((i) => i.code === 'msNoSourceZ' && i.severity === 'unchecked'), k);
    assert.doesNotMatch(motorStartCsv(ms), /;(uygun|UYGUN);/i);
    assert.equal(dy.results[0].ok, null, k);
    assert.ok(ub.issues.some((i) => i.code === 'cableMissing' && i.severity === 'unchecked'), k);
    assert.ok(hf.buses.every((b) => b.okThd !== true), k);
  }
  assert.ok(!kos({}).ms.issues.some((i) => i.code === 'msNoSourceZ'));
});

test('GESBAGLANTI: trafo uk girilmemişse bara gerilimi denetimleri "uygun" olmaz; değer girilince karar verilir', async () => {
  const { plantProject, plantNet } = await import('./gridconn-fixtures.js');
  const { assessDg } = await import('../src/net/dergen.js');
  const kos2 = (s) => { const project = plantProject({ feederL: 20, feederS: 95 }); Object.assign(project.source, s); return assessDg({ M: buildNetModel({ project, net: plantNet({ pv: 30, bess: 0 }) }), settings: { minLoad: 0 } }); };
  const volt = (A) => A.checks.filter((c) => c.kind === 'busUmax' && c.enabled && c.value != null);
  const tam = volt(kos2({})), eksik = volt(kos2({ uk: '' }));
  assert.ok(tam.length && tam.every((c) => c.ok === true), JSON.stringify(tam));
  assert.ok(eksik.every((c) => c.ok !== true && /Trafo/.test(c.note)), JSON.stringify(eksik));
});

test('harmonik akış: hiç kaynak atanmamışsa ya da atanan spektrum silinmişse "sınır içinde" denmez; açıkça "yok" denen yük kabul edilir', () => {
  const bak = (settings, kind = 'diger') => {
    const p = { list: [{ ...newPanel(), name: 'AP', supply: 'trafo', feeder: { L: 10, S: 95, cable: 'NYY', mat: 'Cu' }, circuits: [{ no: '1', desc: 'Sürücü', kind, phase: '3F', P: 60, cos: 0.95, L: 20, S: 25, cable: 'NYY' }] }], source: { kind: 'trafo', Sr: 100, uk: 6, Pk: 1.75, SkQ: 100 } };
    const S = runHarmonicStudy({ M: buildNetModel({ project: p, net: null }), lf: false, scan: false, settings }); return { ok: S.buses.find((b) => b.name === 'AP').okThd, kod: S.issues.filter((i) => i.severity === 'unchecked').map((i) => i.code) };
  };
  assert.equal(bak({ loads: { 'C:AP/1': { spec: '6p' } } }).ok, false);
  assert.equal(bak({}).ok, null); assert.ok(bak({}).kod.includes('cableMissing'));
  const s = { spectra: [{ id: 'olcum', name: 'Ölçüm', pct: { 5: 40, 7: 20 } }], loads: { 'C:AP/1': { spec: 'olcum' } } };
  assert.equal(bak(s).ok, false);
  const silik = bak({ ...s, spectra: [] }); assert.equal(silik.ok, null); assert.ok(silik.kod.includes('spectrumLost'));
  const tur = { spectra: s.spectra, byKind: { diger: 'olcum' } }; assert.equal(bak(tur).ok, false);
  dropSpectrum(tur, 'olcum'); const t = bak(JSON.parse(JSON.stringify(tur)));
  assert.equal(t.ok, null, 'türe atanan spektrum silinmiş'); assert.ok(t.kod.includes('spectrumLost'));
  assert.equal(bak({ ...tur, byKind: { diger: '6p' } }).ok, false, 'yeni seçim işareti kaldırır');
  assert.equal(bak({ loads: { 'C:AP/1': { spec: 'ext' } } }).ok, null, 'HARMONIK satırı silinmiş');
  assert.equal(bak({ loads: { 'C:AP/1': { spec: 'none' } } }).ok, true);
});
