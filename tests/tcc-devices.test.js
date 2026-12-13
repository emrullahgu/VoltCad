import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pchip, curveFn, scanSelectivity, snap, shiftI, sampleFn } from '../src/tcc/envelope.js';
import {
  newTccDevice, tripModel, deviceBand, normalizeTccDevice, toOpenJson, fromOpenJson, tccFromCatalog, tccFromLegacy, validateTccDevice, stepsOf, TCC_SCHEMA,
} from '../src/tcc/devices.js';
import { ggConventional, checkConventional, checkGates, fuseFuseI2t, i2tAt } from '../src/tcc/fuse.js';

const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

test('PCHIP: düğümlerden geçer, monoton kalır', () => {
  const f = pchip([0, 1, 2, 3], [10, 5, 4, 0]);
  assert.equal(f(0), 10); assert.equal(f(2), 4); assert.equal(f(4), null);
  let prev = Infinity;
  for (let x = 0; x <= 3; x += 0.01) { const v = f(x); assert.ok(v <= prev + 1e-12); prev = v; }
});

test('curveFn: log-log ara değer, basamak ve uzatma', () => {
  const f = curveFn([[10, 100], [100, 1]]);
  assert.ok(near(f(31.6227766), 10, 1e-6)); // log-log doğru: tam ortada 10 s
  assert.equal(f(5), Infinity);
  assert.equal(f(1000), 1); // hold
  const g = curveFn([[10, 100], [100, 1]], { beyond: 'i2t' });
  assert.ok(near(g(1000), 0.01));
  const s = curveFn([[10, 100], [50, 1], [50, 0.01], [500, 0.01]]);
  assert.equal(s(50), 0.01); assert.ok(s(49.9) > 0.9);
  assert.ok(near(shiftI(f, 0.9)(31.6227766 * 0.9), 10, 1e-6));
});

test('scanSelectivity: ilk ihlal akımı ve aralıklar', () => {
  const up = (I) => (I >= 1000 ? 0.01 : I > 100 ? 1000 / I : Infinity);
  const down = (I) => (I >= 200 ? 0.02 : I > 20 ? 50 / I : Infinity);
  const r = scanSelectivity(up, down, 10, 5000);
  assert.ok(near(r.first, 1000, 1e-4));
  assert.equal(r.intervals.length, 1);
  assert.equal(scanSelectivity(up, down, 10, 900).first, null);
});

test('MCB: IEC 60898-1 noktaları ve ani açma bölgesi', () => {
  const m = tripModel(newTccDevice('MCB-60898', { In: 16, curve: 'C' }));
  assert.ok(m.ok);
  assert.equal(m.pickLo, 1.13 * 16); assert.equal(m.pickHi, 1.45 * 16);
  assert.equal(m.tmin(1.1 * 16), Infinity); // 1,13·In altında açmaz
  assert.ok(near(m.tmin(2.55 * 16), 1)); assert.ok(near(m.tmax(2.55 * 16), 60));
  assert.equal(m.tmax(1.4 * 16), Infinity);
  assert.ok(m.tmin(79.9) >= 0.1 - 1e-9); // 5·In altında 0,1 s içinde açmaz
  assert.ok(m.tmax(160) <= 0.1); // 10·In'de 0,1 s içinde açar
  assert.ok(near(m.instI, 160, 1e-3));
  assert.ok(near(tripModel(newTccDevice('MCB-60898', { In: 40, curve: 'B' })).tmax(2.55 * 40), 120));
  const b = deviceBand(m, { I0: 10, I1: 1000 });
  assert.ok(b.lo.length > 50 && b.hi.length > 50);
});

test('TM: geleneksel akımlar ve Ii ±%20', () => {
  const m = tripModel(newTccDevice('TM-60947', { In: 250, settings: { Ir: 0.8, Ii: 10 } }));
  assert.ok(m.ok);
  assert.ok(near(m.pickLo, 1.05 * 200)); assert.ok(near(m.pickHi, 1.3 * 200));
  assert.ok(near(m.tmax(1.3 * 200 * 1.0000001), 7200, 1e-3)); // In > 63 A: 2 saat
  assert.ok(m.tmin(1999) > 0.5); assert.ok(m.tmin(2001) <= 0.005 + 1e-12); // 0,8·Ii = 2000 A
  assert.ok(m.tmax(2999) > 0.03); assert.equal(m.tmax(3001), 0.03); // 1,2·Ii = 3000 A
  assert.equal(m.handles.length, 2);
});

test('ETU-LSIG: L, S (sabit / I²t), I, G bölgeleri ve toleranslar', () => {
  const d = newTccDevice('ETU-LSIG', { In: 630, settings: { Ir: 1, tr: 10, Isd: 4, tsd: 0.2, Ii: 12, Ig: 0.3, tg: 0.4 } });
  const m = tripModel(d);
  assert.ok(m.ok);
  // L: t = tr·(6·Ir/I)², akım toleransı ±%10
  const I = 3 * 630;
  assert.ok(near(m.tmax(I), 10 * ((6 * 630) / (I / 1.1)) ** 2));
  assert.ok(near(m.tmin(I), 10 * ((6 * 630) / (I / 0.9)) ** 2));
  assert.equal(m.tmin(1.04 * 630), Infinity); // 1,05·Ir altında açmaz
  assert.equal(m.tmax(1.29 * 630), Infinity); // 1,30·Ir'e kadar açma kesin değil
  // S sabit: 4·Ir ±%10, tsd ±%10
  assert.ok(near(m.tmax(5000), 0.22)); assert.ok(near(m.tmin(5000), 0.18));
  // I: 12·In ±%15
  assert.equal(m.tmax(12 * 630 * 1.16), 0.05); assert.equal(m.tmin(12 * 630 * 0.86), 0.01);
  assert.ok(m.ground && near(m.ground.tmax(500), 0.44));
  // I²t açık S: Isd üstünde t = max(tsd, tsd·(10·Ir/I)²)
  d.device.settings.i2tS = true;
  const m2 = tripModel(d);
  const Ix = 3000; // nominal (tolerans hariç) değerlendirme: en geç eğri = g(I/1,1)·1,1
  assert.ok(near(m2.tmax(Ix), Math.max(0.2, 0.2 * ((10 * 630) / (Ix / 1.1)) ** 2) * 1.1));
  assert.equal(m.handles.map((x) => x.param).join(','), 'Ir,Isd,Ii');
  const v = validateTccDevice(normalizeTccDevice({ ...d, device: { ...d.device, settings: { ...d.device.settings, Isd: null, Ii: null } } }));
  assert.ok(v.warnings.some((w) => /S ve I kapalı/.test(w)));
});

test('sigorta: nokta tablosu, geleneksel noktalar (IEC 60269-1 Tablo 2), kapılar ve I²t', () => {
  assert.deepEqual([ggConventional(4).If, ggConventional(10).If, ggConventional(16).Inf, ggConventional(100).t, ggConventional(250).t, ggConventional(630).t], [2.1, 1.9, 1.25, 7200, 10800, 14400]);
  const empty = tripModel(newTccDevice('FUSE', { In: 100 }));
  assert.equal(empty.ok, false);
  const f = newTccDevice('FUSE', { In: 100, curves: { unit: 'A', min: [[140, 7200], [400, 20], [1500, 0.08]], max: [[160, 7200], [460, 20], [1700, 0.08]] } });
  const m = tripModel(f);
  assert.ok(m.ok);
  assert.equal(m.tmin(130), Infinity);
  assert.ok(near(m.tmax(1700), 0.08)); assert.ok(near(m.tmax(3400), 0.02)); // I²t uzatma
  assert.ok(checkConventional(m, 100).every((c) => c.status === 'ok'));
  const bad = tripModel(newTccDevice('FUSE', { In: 100, curves: { unit: 'A', max: [[110, 7200], [460, 20]] } }));
  assert.ok(bad.warnings.some((w) => /Inf/.test(w))); // 125 A'de erime riski
  const g = checkGates(m, { In: 100, Imin10: 300, Imax5: 650, Imin01: 1000, Imax01: 1800 });
  assert.equal(g.length, 4);
  assert.ok(g.every((x) => x.status === 'ok'), JSON.stringify(g));
  assert.equal(checkGates(m, { In: 100, Imax5: 600 })[0].status, 'bad'); // 600 A'de kesme 5,7 s > 5 s
  assert.ok(near(i2tAt([[1000, 1e4], [10000, 1e5]], 3162.27766), 3.16227766e4, 1e-6));
  const up = newTccDevice('FUSE', { In: 160 }), dn = newTccDevice('FUSE', { In: 100 });
  assert.equal(fuseFuseI2t(up, dn, 5000).ok, true);
  up.letThrough.i2tPre = [[1000, 5e4]]; dn.letThrough.i2t = [[1000, 6e4]];
  assert.equal(fuseFuseI2t(up, dn, 5000).basis, 'I²t'); assert.equal(fuseFuseI2t(up, dn, 5000).ok, false);
});

test('açık JSON (voltcad.tcc/1) gidiş-dönüş', () => {
  const d = newTccDevice('ETU-LSIG', { In: 400, name: 'Q1', settings: { Ir: 0.8, tr: 6, Isd: 5, tsd: 0.1, Ii: null } });
  d.locked = true;
  const j = toOpenJson(d);
  assert.equal(j.schema, TCC_SCHEMA); assert.equal(j.parametric.model, 'ETU-LSIG'); assert.equal(j.device.settings.Ii, null);
  const r = fromOpenJson(JSON.parse(JSON.stringify([j])));
  assert.equal(r.errors.length, 0);
  assert.equal(r.devices[0].name, 'Q1'); assert.equal(r.devices[0].locked, true);
  assert.deepEqual(r.devices[0].device.settings, d.device.settings);
  // belge §4.5 örneği (app alanı olmadan)
  const doc = { schema: 'voltcad.tcc/1', device: { catalogId: 'user-mccb-250', type: 'MCCB', In: 250, settings: { Ir: 0.8, tr: 5, Isd: 6, tsd: 0.1, i2tS: false, Ii: 10, Ig: null, tg: null } }, parametric: { model: 'ETU-LSIG', tol: { L: [-0.1, 0.1], S: [-0.1, 0.1], I: [-0.15, 0.15] } }, curves: { min: [], max: [] }, letThrough: { i2t: [[10000, 1.2e5]], ipeak: [[10000, 9000]] }, source: { type: 'user', ref: '', date: '', license: '' } };
  const x = fromOpenJson(doc);
  assert.equal(x.devices[0].parametric.model, 'ETU-LSIG');
  assert.ok(tripModel(x.devices[0]).ok);
  assert.equal(fromOpenJson({ schema: 'baska/1' }).errors.length, 1);
});

test('katalog ve eski biçimden dönüşüm', () => {
  const mcb = tccFromCatalog({ id: 'gen-mcb-1p-c-6ka', kind: 'MCB', electrical: { In: [6, 10, 16] }, trip: { kind: 'MCB', params: { curve: 'C' } } }, 16);
  assert.equal(mcb.parametric.model, 'MCB-60898'); assert.equal(mcb.device.In, 16); assert.equal(mcb.device.catalogId, 'gen-mcb-1p-c-6ka');
  const tm = tccFromCatalog({ id: 'gen-mccb-250', kind: 'MCCB', electrical: { In: [250] }, trip: { kind: 'TM', params: { Ir: [0.8, 1], Ii_x: 10 }, tol: { I: [-0.2, 0.2] } } });
  assert.equal(tm.parametric.model, 'TM-60947'); assert.equal(tm.device.settings.Ii, 10); assert.equal(tm.device.settings.Ir, 1);
  const etu = tccFromCatalog({ id: 'u-etu', kind: 'ACB', electrical: { In: [1600] }, trip: { kind: 'ETU', params: { Ir: [0.4, 0.5, 0.6, 0.8, 1], tr: [3, 6, 12], Isd: 6, tsd: 0.2, Ii: null } } });
  assert.equal(etu.parametric.model, 'ETU-LSIG'); assert.equal(etu.device.settings.Ir, 1); assert.equal(etu.device.settings.Ii, null);
  assert.deepEqual(stepsOf(etu, 'Ir'), [0.4, 0.5, 0.6, 0.8, 1]);
  const fu = tccFromCatalog({ id: 'u-fuse', kind: 'FUSE', electrical: { In: [63] }, trip: { kind: 'FUSE', curve_points: { unit: 'xIn', lo: [[2, 100], [10, 0.05]], hi: [[2.5, 100], [12, 0.05]] } } });
  assert.equal(fu.parametric.model, 'FUSE'); assert.equal(fu.curves.unit, 'xIn');
  assert.ok(near(tripModel(fu).pickHi, 2.5 * 63));
  assert.equal(tccFromCatalog({ id: 'x', kind: 'RCD', electrical: { In: [40] }, trip: { kind: 'RCD' } }), null);
  assert.equal(tccFromLegacy({ kind: 'MCCB', In: 160, Ii: 1000 }).device.settings.Ii, 6.25);
  assert.equal(tccFromLegacy({ kind: 'MCB', curve: 'B', In: 10 }).device.curve, 'B');
});

test('örnekleme ve adım', () => {
  assert.equal(snap(0.93, [0.8, 0.9, 1]), 0.9);
  const segs = sampleFn((I) => (I > 10 ? 100 / I : Infinity), { I0: 1, I1: 100, n: 20 });
  assert.equal(segs.length, 1); assert.ok(segs[0][0][0] > 10);
});
