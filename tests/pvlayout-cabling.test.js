// FV string ataması, kablo tahmini, taşıyıcı ve metraj (src/pv/cabling.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutArray } from '../src/pv/layout.js';
import { stringSlots, moduleOrder, leapfrogOrder, assignStrings, structureBoq, boqRows } from '../src/pv/cabling.js';
import { normalizeDesign } from '../src/pv/strings.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≉ ${b} (±${tol})`);
const rectR = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
// modül 2 × 1 m dikey, masa 5 × 2 şerit, eğim 0 → masa 5 m × 4 m; 2 masa yan yana (tek sıra)
const LAY = layoutArray({
  boundary: rectR(0, 0, 10, 4), module: { length: 2, width: 1, Pmax_W: 500 }, orient: 'portrait', nCols: 5, nRows: 2, gapX: 0, gapY: 0, tableGap: 0,
  tilt: 0, pitchMode: 'manual', pitch: 5, minAisle: 0, setback: 0, align: 'start', fillPartial: false, optimize: false,
});

test('örnek yerleşim: 2 masa × 10 modül', () => {
  assert.equal(LAY.totals.modules, 20);
  assert.equal(LAY.totals.tables, 2);
});

test('string düzeni: elle girdi ve STRING tasarımı (MPPT başına farklı Ns/Np)', () => {
  const a = stringSlots({ ns: 10, stringsPerMppt: 2, mppts: 2, nInv: 3 });
  assert.equal(a.nStrings, 12); assert.equal(a.slots[5].inv, 1); assert.equal(a.slots[5].mppt, 0); assert.equal(a.slots[5].idx, 1);
  const d = normalizeDesign({ inverter: { nMppt: 2 }, config: { mppts: [{ ns: 18, np: 2 }, { ns: 16, np: 1 }], nInv: 2 } });
  const b = stringSlots(d);
  assert.equal(b.nStrings, 6);
  assert.deepEqual(b.slots.map((s) => s.ns), [18, 18, 16, 18, 18, 16]);
  assert.equal(stringSlots({ ns: 0, stringsPerMppt: 2 }).nStrings, 0);
});

test('bağlantı sırası: yılan desende masa içinde şerit dönüşü; atlamalı sıra', () => {
  const o = moduleOrder(LAY, 'serpentine').map((m) => [m.table, m.lane, m.col]);
  assert.deepEqual(o.slice(0, 10), [[0, 0, 0], [0, 0, 1], [0, 0, 2], [0, 0, 3], [0, 0, 4], [0, 1, 4], [0, 1, 3], [0, 1, 2], [0, 1, 1], [0, 1, 0]]);
  assert.deepEqual(leapfrogOrder([0, 1, 2, 3, 4, 5]), [0, 2, 4, 5, 3, 1]);
  assert.deepEqual(leapfrogOrder([0, 1, 2, 3, 4]), [0, 2, 4, 3, 1]);
  const r = moduleOrder(LAY, 'row');
  assert.equal(r.length, 20);
  assert.deepEqual(r.slice(0, 10).map((m) => m.lane), Array(10).fill(0)); // şerit boyunca iki masa
  assert.equal(r[10].lane, 1); assert.ok(r[10].u > r[11].u); // ikinci şerit ters yönde
});

test('yılan: Ns = 10 → her masa bir string, iki uç masanın aynı ucunda; uç kabloları ve konnektörler', () => {
  const c = assignStrings(LAY, { ns: 10, stringsPerMppt: 2, mppts: 1, nInv: 1 }, { pattern: 'serpentine', targets: [[0, -2]], riser: 0, slack: 0, leadReach: 2.0 });
  assert.ok(c.ok);
  assert.equal(c.strings.length, 2);
  const s = c.strings[0];
  assert.equal(s.id, 'E1.M1.S1');
  // ilk modül merkezi (0,5; 1), son modül (0,5; 3) → hedef (0; −2): |0,5| + 3 = 3,5 ve 0,5 + 5 = 5,5
  near(s.plus, 3.5, 1e-9); near(s.minus, 5.5, 1e-9);
  assert.equal(s.nJumpers, 0); assert.equal(s.connectors, 4);
  near(c.totals.homeRun, c.strings.reduce((q, x) => q + x.plus + x.minus, 0), 1e-9);
  assert.equal(c.unassigned.length, 0);
});

test('atlamalı: uçlar bitişik (bir modül aralığı); erişimi aşan köprüler sayılır', () => {
  const c = assignStrings(LAY, { ns: 10, stringsPerMppt: 1, mppts: 2, nInv: 1 }, { pattern: 'leapfrog', targets: [[0, -2]], riser: 0, slack: 0, leadReach: 2.0 });
  const s = c.strings[0];
  const [a, b] = s.ends;
  near(Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]), 1, 1e-9);
  assert.equal(s.nJumpers, 0); // 2 modül aralığı = 2 m ≤ erişim
  const tight = assignStrings(LAY, { ns: 10, stringsPerMppt: 1, mppts: 2, nInv: 1 }, { pattern: 'leapfrog', leadReach: 1.5, riser: 0, slack: 0 });
  assert.ok(tight.strings[0].nJumpers > 0);
  assert.equal(tight.strings[0].connectors, (2 + tight.strings[0].nJumpers) * 2);
  assert.ok(tight.notes.some((n) => /köprü/.test(n)));
  // doğrusal desende uçlar uzak: ilk string ana hattı 16 m, atlamalıda 8 m
  const row = assignStrings(LAY, { ns: 10, stringsPerMppt: 1, mppts: 2, nInv: 1 }, { pattern: 'row', targets: [[0, -2]], riser: 0, slack: 0 });
  near(row.strings[0].plus + row.strings[0].minus, 16, 1e-9); near(c.strings[0].plus + c.strings[0].minus, 8, 1e-9);
});

test('pay ve iniş: (Manhattan + iniş)·(1 + pay); evirici başına hedef; eksik/artan modül notları', () => {
  const c = assignStrings(LAY, { ns: 10, stringsPerMppt: 1, mppts: 1, nInv: 2 }, { pattern: 'serpentine', targets: [[0, -2], [10, -2]], riser: 1, slack: 0.1, leadReach: 1.5 });
  near(c.strings[0].plus, (3.5 + 1) * 1.1, 1e-9);
  assert.equal(c.strings[1].inv, 1);
  near(c.strings[1].plus, (Math.abs(5.5 - 10) + 3 + 1) * 1.1, 1e-9); // ikinci masanın ilk modülü (5,5; 1) → (10; −2)
  assert.equal(c.byInverter.length, 2);
  const few = assignStrings(LAY, { ns: 8, stringsPerMppt: 1, mppts: 1, nInv: 1 }, {});
  assert.equal(few.totals.unassigned, 12); assert.ok(few.notes.some((n) => /atanmadı/.test(n)));
  assert.ok(few.notes.some((n) => /ağırlık merkezi/.test(n)));
  const many = assignStrings(LAY, { ns: 10, stringsPerMppt: 3, mppts: 1, nInv: 1 }, {});
  assert.equal(many.strings.length, 2); assert.ok(many.notes.some((n) => /kurulamadı/.test(n)));
  assert.equal(assignStrings(LAY, { ns: 0 }).ok, false);
  assert.equal(assignStrings({ ok: false }, { ns: 10 }).ok, false);
});

test('taşıyıcı metrajı: ray, kelepçe, ayak / kanca', () => {
  const s = structureBoq(LAY, 'flat', { railOverhang: 0.05, supportSpacing: 2.5 });
  assert.equal(s.rails, 2 * 2 * 2); // 2 masa × 2 şerit × 2 ray
  near(s.railLength, 8 * 5.1, 1e-9);
  assert.equal(s.endClamps, 2 * 2 * 4);
  assert.equal(s.midClamps, 2 * 2 * 2 * 4);
  assert.equal(s.supports, 2 * 3); // ceil(5/2,5) + 1
  const h = structureBoq(LAY, 'inplane', { hookSpacing: 1.2 });
  assert.equal(h.supports, 0); assert.equal(h.hooks, 8 * (Math.ceil(5.1 / 1.2) + 1));
});

test('metraj satırları: modül, masa, ray, kelepçe, kablo, konnektör', () => {
  const c = assignStrings(LAY, { ns: 10, stringsPerMppt: 2, mppts: 1, nInv: 1 }, { targets: [[0, -2]] });
  const rows = boqRows({ name: 'Çatı A', layout: LAY, cabling: c, mount: 'flat' });
  const get = (re) => rows.find((r) => re.test(r.item));
  assert.equal(get(/^FV modülü/).qty, 20); assert.equal(get(/^FV modülü/).note, '10 kWp');
  assert.equal(get(/Taşıyıcı masa 5×2/).qty, 2);
  assert.equal(get(/Montaj rayı/).unit, 'm');
  assert.equal(get(/String sayısı/).qty, 2);
  near(get(/ana hat \(\+\)/).qty + get(/ana hat \(−\)/).qty, c.totals.homeRun, 0.11);
  assert.equal(get(/konnektör/).qty, 8);
  assert.ok(rows.every((r) => r.grp === 'FV yerleşimi — Çatı A'));
  assert.deepEqual(boqRows({ layout: { ok: false } }), []);
});
