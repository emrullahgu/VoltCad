// pvcomm inceleme düzeltmeleri — NOCT/NMOT yokken ölçüm sıcaklığı, yalıtım sistem gerilimi dayanağı / sınır satırı,
// ışınım girilmeyince Isc değerlendirmesi, satır G doğrulaması, geçersiz tolerans notu. Veriler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  commissioningModel, expectedString, measurementCellTemp, isoLimit, normalizeComm, normalizeRiso, systemVoltage, DEFAULT_RISO, USYS_BASIS,
} from '../src/pv/commissioning.js';
import { checkDesign, moduleAt } from '../src/pv/strings.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const mkDesign = (o = {}) => ({ id: 'fv-1', name: 'Çatı A', module: { ...MOD, cellsSeries: 108 }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 2, nInv: 1, mpptsUsed: 1 }, ...o });
const noRef = () => { const m = { ...MOD }; delete m.NOCT_C; delete m.NMOT_C; return m; };

test('NOCT/NMOT yok: ölçüm sıcaklığı ortam + 30 K · G/1000; tek "ortam" ve not', () => {
  const m = noRef();
  const t = measurementCellTemp(m, { Tamb: 20, G: 300 });
  near(t.T, 20 + 30 * 0.3);
  assert.equal((t.basis.match(/ortam/g) || []).length, 1, t.basis);
  assert.ok(t.notes.some((n) => /NOCT\/NMOT yok/.test(n)));
  // G = 1000'de STRING kabulüyle aynı (ortam + 30 K)
  near(measurementCellTemp(m, { Tamb: 10, G: 1000 }).T, 40);
  // dTcellDefault proje girdisi
  near(measurementCellTemp(m, { Tamb: 20, G: 500 }, { dTcellDefault: 40 }).T, 40);
  // not beklenen değer notlarına ve modele ulaşır
  const e = expectedString(m, 18, { Tamb: 20, G: 300, irr: false });
  assert.ok(e.notes.some((n) => /NOCT\/NMOT yok/.test(n)));
  near(e.voc, 18 * moduleAt(m, 29).Voc);
  // sağlıklı string (29 °C'deki Voc) artık FV.TEST vermez
  const d = mkDesign({ module: { ...m, cellsSeries: 108 } });
  const healthy = 18 * moduleAt(m, 29).Voc;
  const model = commissioningModel({ design: d, comm: { cond: { Tamb: 20, G: 300, irr: false }, rows: { 'E1.M1.S1': { voc: healthy } } } });
  assert.equal(model.findings.filter((x) => x.code === 'FV.TEST').length, 0);
  assert.ok(model.notes.some((n) => /NOCT\/NMOT yok/.test(n)));
});

test('yalıtım: sistem gerilimi dayanağı seçilebilir (max varsayılan, stc125, tmin); 120 V sınırı "< 120"', () => {
  assert.ok(USYS_BASIS.max && USYS_BASIS.stc125 && USYS_BASIS.tmin);
  near(systemVoltage(10, 42, 46.4, 'stc125'), 525);
  near(systemVoltage(10, 42, 46.4, 'tmin'), 464);
  near(systemVoltage(10, 42, 46.4), 525);
  assert.equal(isoLimit(DEFAULT_RISO, systemVoltage(10, 42, 46.4, 'tmin')).testV, 500);
  assert.equal(isoLimit(DEFAULT_RISO, systemVoltage(10, 42, 46.4)).testV, 1000);
  // sınır satırı: tam 120 V → 500 V satırı; 119,9 V → 250 V; tam 500 V → 500 V (≤)
  assert.equal(isoLimit(undefined, 120).testV, 500);
  assert.equal(isoLimit(undefined, 119.9).testV, 250);
  assert.equal(isoLimit(undefined, 500).testV, 500);
  assert.equal(normalizeRiso(DEFAULT_RISO).rows[0].strict, true);
  assert.equal(normalizeRiso({ rows: [{ uMax: 100, testV: 250, min: 0.5 }, { uMax: null, testV: 500, min: 1 }] }).rows[0].strict, undefined);
  // modelde dayanak
  const d = mkDesign({ config: { ns: 9, np: 1, nInv: 1, mpptsUsed: 1 } });
  const L = checkDesign(d).limits;
  const tmin = commissioningModel({ design: d, comm: { usysBasis: 'tmin' } });
  near(tmin.Usys, 9 * L.vocTmin);
  const def = commissioningModel({ design: d, comm: {} });
  near(def.Usys, Math.max(9 * MOD.Voc_V * 1.25, 9 * L.vocTmin));
  assert.equal(def.comm.usysBasis, 'max');
  assert.equal(normalizeComm({ usysBasis: 'zzz' }).usysBasis, 'max');
  assert.ok(def.notes.some((n) => /Yalıtım testi sistem gerilimi/.test(n)));
});

test('ışınım girilmedi: Isc denetlenmez (bulgu yok, not); satır G ≤ 0 yok sayılır; tolerans 0 → not', () => {
  const d = mkDesign();
  const base = commissioningModel({ design: d, comm: { cond: { Tmod: 30 } } });
  const r = base.strings[0];
  const m = commissioningModel({ design: d, comm: { cond: { Tmod: 30 }, rows: { 'E1.M1.S1': { isc: r.iscExp * 0.73 } } } });
  assert.equal(m.findings.filter((x) => x.code === 'FV.TEST').length, 0);
  assert.equal(m.strings[0].status.isc, null);
  assert.equal(m.strings[0].iscDev, null);
  assert.ok(m.notes.some((n) => /Isc değerlendirilmedi/.test(n)));
  // satır G verilirse Isc yine denetlenir
  const g = commissioningModel({ design: d, comm: { cond: { Tmod: 30 }, rows: { 'E1.M1.S1': { isc: 1, G: 700 } } } });
  assert.equal(g.strings[0].status.isc, false);
  // satır G = 0 / negatif → yok sayılır (mesajda G = 0 yok)
  assert.equal(normalizeComm({ rows: { a: { G: 0 } } }).rows.a.G, null);
  assert.equal(normalizeComm({ rows: { a: { G: -5 } } }).rows.a.G, null);
  const z = commissioningModel({ design: d, comm: { rows: { 'E1.M1.S1': { voc: 800, G: 0 } } } });
  assert.ok(z.findings.every((x) => !/G = 0 W/.test(x.message) && !/G = −5/.test(x.message)));
  assert.equal(z.strings[0].G, 1000);
  // tolerans 0 → varsayılan, not
  const t0 = commissioningModel({ design: d, comm: { tol: 0 } });
  assert.equal(t0.comm.tol, 5);
  assert.ok(t0.notes.some((n) => /Tolerans .* geçersiz/.test(n)));
});
