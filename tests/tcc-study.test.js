import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newTccDevice, tripModel } from '../src/tcc/devices.js';
import { kValue, insKey, cableOverlay, trafoOverlay, motorOverlay, ikLines, ikFromPanelResult, cableCheck, trafoCheck, motorCheck } from '../src/tcc/overlays.js';
import { exampleStudy, normalizeStudy, runStudy, DEFAULT_STUDY, newOverlay } from '../src/tcc/study.js';
import { tccChartModel, tccChartSvg, chartMapping, dragValues, tccPdf, tccEntities } from '../src/tcc/chart.js';

const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));

test('kablo hasar eğrisi: IEC 60364-4-43 Tablo 43A k ve t = (kS/I)²', () => {
  assert.equal(kValue({ mat: 'Cu', ins: 'PVC', S: 95 }), 115);
  assert.equal(kValue({ mat: 'Cu', ins: 'PVC', S: 400 }), 103);
  assert.equal(kValue({ mat: 'Al', ins: 'XLPE' }), 94);
  assert.equal(insKey('N2XH'), 'XLPE'); assert.equal(insKey('H07RN-F'), 'RUBBER60'); assert.equal(insKey('NYY'), 'PVC');
  const c = cableOverlay({ S: 16, mat: 'Cu', ins: 'PVC' });
  assert.equal(c.kS, 115 * 16);
  for (const [I, t] of c.pts) assert.ok(near(t, (1840 / I) ** 2));
  assert.ok(c.pts[0][1] <= 5 + 1e-9); // t ≤ 5 s
  assert.equal(cableOverlay({ S: 50, n: 2 }).kS, 115 * 100);
  assert.ok(cableOverlay({ S: 0 }).error);
});

test('kablo kontrolü: aşırı yük (I2 ≤ 1,45·Iz) ve kısa devre', () => {
  const m = tripModel(newTccDevice('MCB-60898', { In: 32, curve: 'C' }));
  const ov = cableOverlay({ S: 6, ins: 'PVC', Iz: 41 });
  const r = cableCheck(m, ov, { Ikmin: 250, Ikmax: 6000, In: 32 });
  assert.equal(r.find((x) => x.key === 'I2').status, 'ok');
  assert.equal(r.find((x) => x.key === 'Ik min').status, 'ok'); // 250 A: termik bölge, açma (kS/I)² altında
  assert.equal(r.find((x) => x.key === 'Ik maks').status, 'unchecked'); // < 0,1 s: I²t gerekli
  const d = newTccDevice('MCB-60898', { In: 32, curve: 'C' });
  d.letThrough.i2t = [[1000, 8000], [10000, 40000]];
  assert.equal(cableCheck(tripModel(d), ov, { Ikmax: 6000 }).find((x) => x.key === 'Ik maks').status, 'ok');
  assert.equal(cableCheck(m, cableOverlay({ S: 2.5, Iz: 20 }), { In: 32 }).find((x) => x.key === 'I2').status, 'bad');
});

test('trafo ve motor kaplamaları', () => {
  const t = trafoOverlay({ Sr: 630, U: 400, uk: 6 });
  assert.ok(near(t.Ir, 630000 / (Math.sqrt(3) * 400)));
  assert.ok(near(t.Ith, t.Ir / 0.06, 1e-9)); // sonsuz şebeke: I = Ir·100/uk
  assert.ok(near(t.inrush.I, 12 * t.Ir)); assert.equal(t.tk, 2);
  for (const [I, tt] of t.pts) assert.ok(near(tt, 2 * (t.Ith / I) ** 2));
  const tz = trafoOverlay({ Sr: 630, U: 400, uk: 6, SkQ: 250 });
  assert.ok(tz.Ith < t.Ith);
  const etu = tripModel(newTccDevice('ETU-LSIG', { In: 1000, settings: { Ir: 0.9, tr: 12, Isd: 5, tsd: 0.3, Ii: null } }));
  assert.ok(trafoCheck(etu, t).every((x) => x.status === 'ok'));
  const mo = motorOverlay({ P: 30, U: 400, cos: 0.85, eta: 0.92, kst: 7, tst: 3 });
  assert.ok(near(mo.In, 30000 / (Math.sqrt(3) * 400 * 0.85 * 0.92)));
  assert.ok(near(mo.Ist, 7 * mo.In)); assert.ok(near(mo.Ipk, 1.8 * mo.Ist));
  const tm = tripModel(newTccDevice('TM-60947', { In: 100, settings: { Ir: 0.7, Ii: 10 } }));
  assert.ok(motorCheck(tm, mo).every((x) => x.status === 'ok'), JSON.stringify(motorCheck(tm, mo)));
  assert.equal(motorCheck(tripModel(newTccDevice('MCB-60898', { In: 63, curve: 'D' })), mo).find((x) => x.key === 'start').status, 'bad');
  assert.equal(motorCheck(tripModel(newTccDevice('MCB-60898', { In: 63, curve: 'B' })), mo).find((x) => x.key === 'peak').status, 'bad');
  assert.ok(motorOverlay({}).error);
});

test('Ik çizgileri ve pano sonucundan Ik', () => {
  assert.deepEqual(ikLines({ Ikmax: 12000, Ikmin: 900 }).map((x) => x.key), ['max', 'min']);
  assert.deepEqual(ikFromPanelResult({ Ik3: 12.5, Ik1min: 950 }), { Ikmax: 12500, Ikmin: 950 });
  assert.deepEqual(ikFromPanelResult({ sc: { Ik3: 8000 }, Ik1min: null }), { Ikmax: 8000, Ikmin: null });
});

test('çalışma: kurgusal örnek, kontroller ve grafik', () => {
  const st = normalizeStudy(exampleStudy());
  assert.equal(st.devices.length, 4);
  assert.ok(st.devices[2].source.ref.includes('KURGUSAL'));
  const R = runStudy(st);
  assert.equal(R.pairs.length, 3);
  assert.equal(R.pairs[0].res.basis, 'tablo'); assert.equal(R.pairs[0].res.level, 'tam');
  assert.ok(R.checks.some((c) => c.scope === 'fuse' && c.items.every((x) => x.status === 'ok')));
  assert.ok(R.checks.some((c) => c.scope === 'trafo'));
  const m = R.chart;
  assert.ok(m.I0 > 0 && m.I1 > m.I0 && m.I1 / m.I0 <= 1e6);
  assert.equal(m.vlines.length, 2);
  assert.ok(m.bands.length >= 3 && m.curves.length >= 8);
  assert.ok(m.handles.some((x) => x.param === 'Isd') && m.handles.some((x) => x.ground));
  // kilitli cihazın tutamağı yok
  st.devices[0].locked = true;
  assert.ok(!tccChartModel(st).handles.some((x) => x.devId === st.devices[0].id));
  // normalleştirme aynı nesneleri korur
  const ids = st.devices;
  normalizeStudy(st);
  assert.ok(st.devices.every((d, i) => d === ids[i]));
  assert.deepEqual(normalizeStudy({}).devices, []);
  assert.equal(normalizeStudy({ overlays: [{ type: 'x' }, { type: 'cable' }] }).overlays.length, 1);
  assert.equal(DEFAULT_STUDY().Un, 400);
  assert.equal(newOverlay('motor').kst, 7);
});

test('grafik: SVG tutamakları, ters eşleme ve sürükleme değerleri', () => {
  const st = normalizeStudy(exampleStudy());
  const m = runStudy(st, { suggest: false }).chart;
  const svg = tccChartSvg(m, { handles: true });
  assert.ok(svg.startsWith('<svg') && svg.includes('class="tcc-h"') && svg.includes('data-param="Isd"'));
  assert.ok(!tccChartSvg(m).includes('class="tcc-h"'));
  const A = chartMapping(m, 760, 520);
  assert.ok(near(A.invX(A.X(1234)), 1234, 1e-9)); assert.ok(near(A.invY(A.Y(0.37)), 0.37, 1e-9));
  const hd = m.handles.find((x) => x.param === 'Isd');
  const v = dragValues(hd, 6000, 0.2);
  assert.ok(near(v.Isd, 6000 * hd.scale)); assert.equal(v.tsd, 0.2);
  assert.deepEqual(Object.keys(dragValues(m.handles.find((x) => x.param === 'Ii' || x.axis === 'I'), 5000, 1)).length, 1);
  // sabit eksen
  const m2 = tccChartModel(st, null, { I0: 1, I1: 1e5 });
  assert.equal(m2.I0, 1); assert.equal(m2.I1, 1e5);
  assert.ok(tccEntities(m).length > 20);
});

test('PDF dışa aktarma', async () => {
  const st = normalizeStudy(exampleStudy());
  const R = runStudy(st, { suggest: false });
  const bytes = await tccPdf(R.chart, { table: { cols: [{ t: 'Çift', w: 50 }, { t: 'Düzey', w: 50 }], rows: R.pairs.map((p) => [p.up.name, p.res.level]) }, notes: ['not'] });
  assert.ok(bytes.length > 1000);
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
});

test('ön ayar dosyası: düzenlenebilir varsayılanlar ve yalnız jenerik veri', () => {
  const p = JSON.parse(readFileSync(new URL('../data/tcc/tolerance-presets.json', import.meta.url), 'utf8'));
  assert.equal(p.schema, 'voltcad.tcc-presets/1');
  assert.deepEqual(p.mcb.mag.C, [5, 10]);
  assert.deepEqual(p.etu.pickupL, [1.05, 1.3]);
  assert.ok(Array.isArray(p.etu.steps.Isd));
});
