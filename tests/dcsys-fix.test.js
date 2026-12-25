// dcsys inceleme düzeltmeleri: katalog kaydı seçiminin önceden dolu örnek alanlara uygulanması ve boşalma tablosu
// ayrıştırıcısının "t, I" satırlarını düşürmemesi (src/dc/study.js applyCatalogRecord / parseDischargeTable)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { rectifierContribution } from '../src/dc/sc61660.js';
import { newSource, defaultState, resolveRectifier, resolveBattery, applyCatalogRecord, parseDischargeTable, runBattery } from '../src/dc/study.js';

const GEN = JSON.parse(fs.readFileSync('data/catalog/generic/dc-ornek.json', 'utf8'));
const byId = Object.fromEntries(GEN.items.map((r) => [r.id, r]));
const lookup = (id) => byId[id] || null;
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} ≉ ${b}`);
const trafo = (r) => r.z.parts.find((p) => p.name === 'Trafo');

test('dcsys-fix: doğrultucu kaydı seçilince Sr/uk/RD/LD/Ilim kayıttan gelir (25 kVA örneği değil)', () => {
  const s = newSource('rectifier');
  s.catalogId = 'gen-dc-redresor-110v-50a-ornek';
  const before = resolveRectifier(s, lookup);
  close(trafo(before).X, 0.352, 1e-3); // hata: 25 kVA örnek değeri
  const ch = applyCatalogRecord(s, lookup(s.catalogId), 'rectifier');
  assert.ok(ch.includes('Sr_kVA') && ch.includes('Ilim_A'));
  assert.equal(s.Sr_kVA, 10); assert.equal(s.uk_pct, 6); assert.equal(s.UnN_V, 400); assert.equal(s.Ilim_A, 55);
  close(s.RDBr_ohm, 0.02); close(s.LDBr_H, 0.002);
  const z = resolveRectifier(s, lookup);
  const ZT = 0.06 * 400 * 400 / 10e3;
  close(Math.hypot(trafo(z).R, trafo(z).X), ZT, 1e-9);
  assert.equal(z.Ilim_A, 55);
  assert.equal(s.Pk_W, 0, 'örnek trafonun Pk değeri yeni güce taşınmaz');
  // çözülemeyen trafo verisi gerekçesiyle görünür, eski doğrudan değerler kullanılmaz
  const bad = resolveRectifier({ ...s, Pk_W: 5000, RN_ohm: 0.01, XN_ohm: 0.1 }, lookup);
  assert.equal(bad.XN_ohm, null);
  assert.ok(rectifierContribution(bad).errors.some((e) => /RT ≥ ZT/.test(e)));
});

test('dcsys-fix: akü kaynağına Ni-Cd kaydı Ri ve anma gerilimini yazar', () => {
  const s = newSource('battery');
  s.catalogId = 'gen-dc-aku-nicd-1v2-100ah-ornek';
  close(resolveBattery(s, lookup).RB_ohm, 0.0644); // hata: 104 · 0,6 mΩ örnek değeri
  applyCatalogRecord(s, lookup(s.catalogId), 'battery');
  assert.equal(s.Ri_mOhm, 1.0);
  close(s.UnB_V, 104 * 1.2);
  const b = resolveBattery(s, lookup);
  close(b.RB_ohm, (104 * 1.0 + 2) / 1000);
  close(b.UnB_V, 124.8);
});

test("dcsys-fix: doğrudan RB girilmişse kayıt seçimi RB'yi sıfırlar; Ri yoksa Vnom/Isc kullanılır", () => {
  const s = { ...newSource('battery'), RB_ohm: 0.5 };
  const ch = applyCatalogRecord(s, { kind: 'BATTERY', dc: { Vnom_V: 2, Isc_A: 2000 } }, 'battery');
  assert.equal(s.RB_ohm, null);
  assert.ok(ch.includes('RB_ohm'));
  close(s.Ri_mOhm, 1);
  close(s.UnB_V, 208);
});

test('dcsys-fix: KGK / boyutlandırma kaydı; tür uyuşmazlığı ya da boş kayıt hiçbir şey değiştirmez', () => {
  const U = defaultState().ups;
  applyCatalogRecord(U, lookup('gen-dc-aku-vrla-2v-200ah-ornek'), 'ups');
  assert.equal(U.C_Ah, 200); assert.equal(U.H_h, 10); assert.equal(U.chem, 'PbA-VRLA');
  const s = newSource('rectifier'), copy = { ...s };
  assert.deepEqual(applyCatalogRecord(s, lookup('gen-dc-aku-vrla-2v-200ah-ornek'), 'rectifier'), []);
  assert.deepEqual(applyCatalogRecord(s, null, 'rectifier'), []);
  assert.deepEqual(s, copy);
  const B = defaultState().batt;
  applyCatalogRecord(B, lookup('gen-dc-aku-nicd-1v2-100ah-ornek'), 'batt');
  assert.equal(B.chem, 'NiCd');
});

test('dcsys-fix: boşalma tablosu "t, I" satırları düşürülmez', () => {
  assert.deepEqual(parseDischargeTable('1, 620\n60, 125'), [[1, 620], [60, 125]]);
  assert.deepEqual(parseDischargeTable('1;620\n 60 ; 125 \n600\t20\n300 36'), [[1, 620], [60, 125], [600, 20], [300, 36]]);
  assert.deepEqual(parseDischargeTable('1,5;620\n2,5, 500'), [[1.5, 620], [2.5, 500]]);
  assert.deepEqual(parseDischargeTable('x;y\n\n0;5'), []);
  // ayrıştırılan tablo kullanılır: kurgusal Peukert uyarısı çıkmaz
  const st = defaultState();
  st.batt.table = parseDischargeTable('1, 620\n5, 480\n15, 300\n30, 200\n60, 125\n180, 54\n300, 36\n600, 20');
  st.batt.Cref_Ah = 200;
  assert.equal(st.batt.table.length, 8);
  const R = runBattery(st);
  assert.ok(R.batt.ok);
  assert.ok(!R.batt.warnings.some((w) => /Peukert/.test(w)));
});
