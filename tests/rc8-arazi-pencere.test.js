// rc.8 eğimli arazide GES, pencere paketi: yerleşim izi, arazi güzergâhlı kablo boyu, bilinmeyen en uzun hat
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import KAT from '../data/catalog/generic/pv-ornek.json' with { type: 'json' };
import { layoutArray } from '../src/pv/layout.js';
import { assignStrings } from '../src/pv/cabling.js';
import { analyzePvElec, drawnRunGap, drawnStringRun, elecVerdict, elecWorst } from '../src/pv/elecdesign.js';
import { elecFindings } from '../src/rules/pv-protection.js';
import * as Y from '../src/ext/pvlayout.js';

const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

function kur() {
  const doc = new CadDocument(), project = { list: [], ext: {} };
  setHost({ doc, modelDoc: doc, project: () => project, saveProject() {}, unitMm: () => 1000, renderer: { request() {} }, toast() {} });
  const [id] = doc.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[0, 0], [30, 0], [30, 20], [0, 20]].map(([x, y]) => ({ x, y, bulge: 0 })) }]);
  const L = Y.newLayout(Y.geomFromEntities([doc.items.get(id).e], doc.blocks));
  return { doc, project, L };
}

test('layoutKey: dışa verilen iz, yerleştirmede saklanan izdir; kaydı değiştirmez, girdi değişince değişir', () => {
  const { doc, L } = kur();
  const once = JSON.stringify(L), key = Y.layoutKey(L, doc);
  assert.equal(JSON.stringify(L), once);
  assert.match(key, /^g:[^.]+\.m:[^.]+\.s:[^.]+\.l:[^.]+\.t:[^.]+\.c:[^.]+$/, 'düz kayıtta altı parça');
  assert.ok(Y.placeLayout(doc, L).ok);
  assert.equal(L.last.key, Y.layoutKey(L, doc)); assert.equal(Y.layoutStale(L, doc), '');
  const son = Y.layoutKey(L, doc); L.prm.tilt = +L.prm.tilt + 1;
  const a = son.split('.'), b = Y.layoutKey(L, doc).split('.');
  assert.deepEqual(a.map((x, i) => x === b[i]), [true, true, true, false, true, true]); assert.notEqual(Y.layoutStale(L, doc), '');
});

// ---------------- assignStrings: route ----------------
const LAY = layoutArray({ boundary: [[0, 0], [80, 0], [80, 60], [0, 60]], obstacles: [], paths: [], module: { length: 2.278, width: 1.134, Pmax_W: 550 }, lat: 39 });
const PLAN = { ns: 16, stringsPerMppt: 2, mppts: 6, nInv: 1 };
const plan = (a, b) => Math.abs(a.u - b.u) + Math.abs(a.v - b.v);

test('assignStrings: route yoksa gap ve longestPlan hiç yazılmaz; düz güzergâh aynı sonucu verir', () => {
  for (const pattern of ['serpentine', 'leapfrog', 'row']) {
    const A = assignStrings(LAY, PLAN, { pattern }), B = assignStrings(LAY, PLAN, { pattern, route: (a, b) => ({ len: plan(a, b), gap: 0 }) });
    assert.ok(A.ok && A.strings.length === 12);
    assert.ok(!('gap' in A.totals) && !('longestPlan' in A.totals) && A.strings.every((s) => !('gap' in s)));
    assert.equal(B.totals.gap, 0); assert.ok(!('longestPlan' in B.totals)); assert.ok(B.strings.every((s) => s.gap === 0));
    delete B.totals.gap; for (const s of B.strings) delete s.gap;
    assert.deepEqual(B, A);
  }
});

test('assignStrings: arazi güzergâhı ana hattı, köprüyü ve en uzunu uzatır; işleve modül, hedef ve tür gider', () => {
  const tur = { jumper: 0, home: 0 }, o = { pattern: 'row', targets: [[40, -5]], riser: 1, slack: 0.1 };
  const A = assignStrings(LAY, PLAN, o), B = assignStrings(LAY, PLAN, { ...o, route: (a, b, kind) => { tur[kind]++; if (kind === 'jumper') assert.ok(Number.isInteger(a.table) && Number.isInteger(b.table)); else near(b.v, A.targets[0].v); return { len: 1.25 * plan(a, b), gap: 0 }; } });
  assert.deepEqual(tur, { jumper: 12 * 15, home: 24 });
  A.strings.forEach((s, i) => { near(B.strings[i].plus, (1.25 * (s.plus / 1.1 - 1) + 1) * 1.1); near(B.strings[i].minus, (1.25 * (s.minus / 1.1 - 1) + 1) * 1.1); });
  near(B.totals.longest, Math.max(...B.strings.flatMap((s) => [s.plus, s.minus]))); assert.ok(B.totals.longest > A.totals.longest);
  near(B.totals.dcCable, B.strings.reduce((q, s) => q + s.total, 0), 1e-6);
  // planda erişimin içinde, arazide dışında kalan ara köprü ister
  const reach = 1.2, C = assignStrings(LAY, PLAN, { ...o, leadReach: reach }), D = assignStrings(LAY, PLAN, { ...o, leadReach: reach, route: (a, b) => ({ len: 1.25 * plan(a, b), gap: 0 }) });
  assert.ok(D.totals.nJumpers > C.totals.nJumpers && D.totals.connectors > C.totals.connectors);
});

test('assignStrings: hat arazi dışından geçerse boy yazılır, en uzun bilinmez; ölçülemeyen hat da böyle sayılır', () => {
  let n = 0;
  const A = assignStrings(LAY, PLAN), B = assignStrings(LAY, PLAN, { route: (a, b, kind) => ({ len: plan(a, b), gap: kind === 'home' && n++ === 3 ? 7.5 : 0 }) });
  assert.equal(B.totals.longest, null); assert.equal(B.totals.longestPlan, A.totals.longest);
  assert.equal(B.totals.gap, 7.5); assert.deepEqual(B.strings.map((s) => s.gap), [0, 7.5, ...Array(10).fill(0)]); assert.equal(B.totals.homeRun, A.totals.homeRun);
  assert.ok(B.notes.some((x) => /7,5 m bölümü arazi verisi dışında/.test(x)));
  for (const kotu of [null, {}, { len: NaN, gap: 0 }, { len: -1, gap: 0 }, { len: 5 }, { len: 5, gap: NaN }, { len: Infinity, gap: 0 }]) {
    const C = assignStrings(LAY, PLAN, { route: () => kotu });
    assert.equal(C.totals.longest, null, JSON.stringify(kotu)); assert.equal(C.totals.longestPlan, A.totals.longest); assert.ok(C.totals.gap > 0 && Number.isFinite(C.totals.homeRun));
  }
  assert.equal(assignStrings(LAY, PLAN, { route: (a, b) => ({ len: plan(a, b), gap: 1e-12 }) }).totals.longest, A.totals.longest, 'yuvarlama artığı boşluk değildir');
});

// ---------------- GESDC: bilinmeyen en uzun hat ----------------
const pv = (id) => structuredClone(KAT.items.find((r) => r.id === id).pv);
const TAS = { id: 'fv-1', name: 'A', module: pv('gen-pv-mod-ornek-550'), inverter: pv('gen-pv-inv-ornek-50k'), site: { Tmin: -10, TambMax: 40 }, config: { ns: 14, np: 2, nInv: 1 } };
const proje = (...s) => ({ ext: { pvlayout: { layouts: s.map((strings) => ({ strings: { source: 'design', designId: 'fv-1' }, last: { strings } })) } } });
const elek = (project, cfg = {}) => analyzePvElec(TAS, cfg, { sit: { lps: false }, project });
const kod = (r, c) => r.checks.filter((k) => k.code === c);
const ACIK = (longestPlan, gap = 12) => ({ longest: null, longestPlan, gap });

test('drawnStringRun: arazi verisi dışından geçen hat varsa null; başka yerleşimin bilinen hattı onun yerine geçmez', () => {
  assert.equal(drawnStringRun(proje({ longest: 40 }, { longest: 63 }), 'fv-1'), 63); assert.equal(drawnRunGap(proje({ longest: 40 }), 'fv-1'), null);
  assert.equal(drawnStringRun(proje({ longest: 40, gap: 0 }), 'fv-1'), 40);
  const p = proje({ longest: 80 }, ACIK(50));
  assert.equal(drawnStringRun(p, 'fv-1'), null); assert.deepEqual(drawnRunGap(p, 'fv-1'), { gap: 12, min: 80 });
  assert.equal(drawnStringRun(p, 'fv-2'), null); assert.equal(drawnRunGap(p, 'fv-2'), null, 'başka tasarım');
  assert.deepEqual(drawnRunGap(proje({ longest: null, gap: 3 }), 'fv-1'), { gap: 3, min: null });
});

test('GESDC: en uzun hat bilinmiyorsa gerilim düşümü "uygun" olmaz, nedeni yazılır; sınır aşılıyorsa uygun değil kalır', () => {
  const L30 = { string: { L: 30 } }, duz = elek(proje({ longest: 25 }), L30), r = elek(proje(ACIK(25)), L30);
  for (const c of ['PVE.STR.VD', 'PVE.VD.TOTAL']) {
    assert.ok(kod(duz, c).length === 4 && kod(duz, c).every((k) => k.ok === true), c);
    for (const k of kod(r, c)) { assert.equal(k.ok, null, c); assert.equal(k.severity, 'unchecked'); assert.match(k.message, /kontrol edilemedi: .*12 m bölümü arazi verisi dışında/); }
  }
  assert.notEqual(r.ok, true); assert.notEqual(elecWorst(r), 'ok'); assert.match(elecVerdict(r), /PVE\.STR\.VD.*PVE\.VD\.TOTAL|UYGUN DEĞİL/);
  assert.equal(r.totals.drawnStr_m, null, 'bilinmeyen boy pencerede öneri olmaz');
  const pr = proje(ACIK(25)); assert.ok(elecFindings(TAS, L30, pr).some((x) => x.code === 'PVE.STR.VD' && x.severity === 'unchecked'), 'MESAJLAR bulgusu');
  // bilinen alt sınır girilen boydan uzun: eksik boy uyarısı; sınırı aşıyorsa kesin uygun değil
  const u = elek(proje(ACIK(35)), L30); assert.ok(kod(u, 'PVE.STR.LEN').every((k) => k.ok === false && /daha uzun olabilir/.test(k.message)) && kod(u, 'PVE.STR.LEN').length === 4);
  assert.ok(kod(u, 'PVE.STR.VD').every((k) => k.ok === null));
  const x = elek(proje(ACIK(900)), L30);
  for (const c of ['PVE.STR.VD', 'PVE.VD.TOTAL']) assert.ok(kod(x, c).every((k) => k.ok === false && !/kontrol edilemedi/.test(k.message)), c);
});

test('GESDC: en uzun hat bilinmiyorsa 10 m SPD kuralı da sağlanmış sayılmaz; elle girilen boy geçerlidir', () => {
  const n = (r) => kod(r, 'PVE.SPD.NEAR').map((k) => k.ok), c = { string: { L: 6 } };
  assert.deepEqual(n(elek(proje({ longest: 6 }), c)), []);
  assert.deepEqual(n(elek(proje(ACIK(6)), c)), [null, null, null, null]);
  assert.deepEqual(n(elek(proje(ACIK(14)), c)), [false, false, false, false]);
  assert.deepEqual(n(elek(proje(ACIK(6)), { ...c, spd: { Lcable: 6 } })), []);
});

test('GESDC: birleştirici kutuda da bilinmeyen hat uygun sayılmaz; düz yerleşimde sonuç değişmez', () => {
  const c = { combiner: 'yes', nSub: 1, string: { L: 30 }, main: { L: 20 } }, r = elek(proje(ACIK(45)), c);
  assert.ok(kod(r, 'PVE.STR.VD').every((k) => k.ok === null) && kod(r, 'PVE.VD.TOTAL').every((k) => k.ok !== true)); assert.equal(kod(r, 'PVE.STR.LEN').length, 0, '45 − 20 < 30');
  assert.deepEqual(elek(proje({ longest: 45, gap: 0 }), c), elek(proje({ longest: 45 }), c));
});
