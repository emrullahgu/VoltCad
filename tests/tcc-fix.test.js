// TCC paketi (2c-7) inceleme düzeltmeleri için gerileme testleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toNumber, parseCurveCsv, parseSelectivityTable, parsePointText } from '../src/tcc/tables.js';
import { newTccDevice, tripModel, toOpenJson, fromOpenJson, stepsOf, overrideIssue } from '../src/tcc/devices.js';
import { cableOverlay, cableCheck } from '../src/tcc/overlays.js';

test('toNumber: tek noktalı değer ondalıktır, binlik yalnız belirsizlik yokken', () => {
  assert.equal(toNumber('0.006'), 0.006);
  assert.equal(toNumber('1.200'), 1.2);
  assert.equal(toNumber('12.345'), 12.345);
  assert.equal(toNumber('1.234,5'), 1234.5);
  assert.equal(toNumber('1.234.567'), 1234567);
  assert.equal(toNumber('1,234.5'), 1234.5);
  assert.equal(toNumber('0,08'), 0.08);
  assert.equal(toNumber('1 500'), 1500);
});

test('virgül ayıraçlı eğri ve seçicilik CSV: 1000 kat ölçek hatası yok', () => {
  const c = parseCurveCsv('x,y\n920,1.200\n1700,0.080\n3400,0.006');
  assert.deepEqual(c.max, [[920, 1.2], [1700, 0.08], [3400, 0.006]]);
  assert.equal(c.errors.length, 0);
  const s = parseSelectivityTable('up_id,down_id,Is_kA\nA,B,1.500');
  assert.equal(s.rows[0].Is_kA, 1.5);
  const s2 = parseSelectivityTable('up_id;down_id;Is_kA\nA;B;1,5');
  assert.equal(s2.rows[0].Is_kA, 1.5);
});

test('nokta tablosu metni: virgül ayıraçlı satır ve boşluklu binlik', () => {
  assert.deepEqual(parsePointText('160,7200').pts, [[160, 7200]]);
  assert.deepEqual(parsePointText('1 500; 20').pts, [[1500, 20]]);
  assert.deepEqual(parsePointText('0,5 100\n2\t0,01').pts, [[0.5, 100], [2, 0.01]]);
  assert.deepEqual(parsePointText('160, 7200').pts, [[160, 7200]]);
  const bad = parsePointText('160\n200; 1');
  assert.deepEqual(bad.pts, [[200, 1]]);
  assert.equal(bad.errors.length, 1);
});

test('§4.5 örneği: tek noktalı geleneksel işaretler parametrik ETU modelini bozmaz', () => {
  const doc = { schema: 'voltcad.tcc/1', device: { catalogId: 'user-mccb-250', type: 'MCCB', In: 250, settings: { Ir: 0.8, tr: 5, Isd: 6, tsd: 0.1, i2tS: false, Ii: 10, Ig: null, tg: null } }, parametric: { model: 'ETU-LSIG', tol: { L: [-0.1, 0.1], S: [-0.1, 0.1], I: [-0.15, 0.15] } }, curves: { min: [[1.05, 7200]], max: [[1.30, 7200]] }, letThrough: { i2t: [[10000, 1.2e5]], ipeak: [[10000, 9000]] }, source: { type: 'user', ref: '', date: '', license: '' } };
  const x = fromOpenJson(doc);
  assert.equal(x.errors.length, 0);
  const d = x.devices[0];
  assert.ok(overrideIssue(d));
  const M = tripModel(d);
  const noPts = tripModel({ ...d, curves: { min: [], max: [], unit: 'A' } });
  assert.equal(M.tmin(2), Infinity); // 2 A'de açma yok
  assert.equal(M.tmax(1000), noPts.tmax(1000));
  assert.equal(M.pickHi, noPts.pickHi);
  assert.ok(M.warnings.some((w) => /yok sayıldı/.test(w)));
  // tamamı In altında kalan çok noktalı tablo da (birim A) yok sayılır
  const e = newTccDevice('ETU-LSIG', { In: 250, curves: { min: [], max: [[1.3, 7200], [10, 0.1]], unit: 'A' } });
  assert.match(overrideIssue(e), /×In/);
  // geçerli üretici eğrisi hâlâ modelin yerine geçer
  const ok = newTccDevice('ETU-LSIG', { In: 250, curves: { min: [], max: [[300, 7200], [3000, 0.1]], unit: 'A' } });
  assert.equal(overrideIssue(ok), null);
  assert.ok(tripModel(ok).notes.some((n) => /parametrik modelin yerine/.test(n)));
});

test('açık JSON: katalogdan gelen ayar adımları (steps) ve pickupL korunur', () => {
  const d = newTccDevice('ETU-LSIG', { In: 630 });
  d.parametric.steps = { Ir: [0.5, 0.6, 1] };
  d.parametric.tol = { pickupL: [1.1, 1.2] };
  const j = toOpenJson(d);
  assert.deepEqual(j.parametric.steps, { Ir: [0.5, 0.6, 1] });
  assert.deepEqual(j.parametric.tol.pickupL, [1.1, 1.2]);
  const r = fromOpenJson(JSON.parse(JSON.stringify(j)));
  assert.deepEqual(stepsOf(r.devices[0], 'Ir'), [0.5, 0.6, 1]);
  assert.ok(Math.abs(tripModel(r.devices[0]).pickHi - 1.2 * 630) < 1e-9);
  assert.equal(toOpenJson(newTccDevice('MCB-60898', { In: 16 })).parametric.steps, undefined);
});

test('kablo kontrolü: gG sigortada I2 = If (IEC 60269-1 Tablo 2), aM için I2 tanımsız', () => {
  const f = newTccDevice('FUSE', { In: 100, curves: { min: [], max: [[200, 300], [1000, 0.1]], unit: 'A' } });
  const ov = cableOverlay({ S: 35, Iz: 120 });
  const r = cableCheck(tripModel(f), ov, {});
  const i2 = r.find((x) => x.key === 'I2');
  assert.equal(i2.status, 'ok'); // 160 A ≤ 174 A
  assert.match(i2.text, /I2 = 160 A/);
  const am = newTccDevice('FUSE', { In: 100, fuseClass: 'aM', curves: { min: [], max: [[400, 10], [2000, 0.05]], unit: 'A' } });
  assert.equal(cableCheck(tripModel(am), ov, {}).find((x) => x.key === 'I2').status, 'bad');
  // MCB davranışı değişmedi: I2 = 1,45·In
  const mcb = tripModel(newTccDevice('MCB-60898', { In: 32 }));
  assert.match(cableCheck(mcb, cableOverlay({ S: 6, Iz: 41 }), {}).find((x) => x.key === 'I2').text, /I2 = 46\.4 A/);
});
