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
import { El, h, installDom } from './_dom.js';
import { registry } from '../src/ext-api.js';
import * as A from '../src/ext/pvterrain.js';
import { boqRows } from '../src/pv/cabling.js';
import { planePoint, slopeRun } from '../src/pv/tableplane.js';
import { arrayFrame } from '../src/pv/layout.js';
import { collect3D } from '../src/view3d.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { openBuf, openDxf } from './fixtures/u2-10a.mjs';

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
const plan = (a, b, kind) => Math.abs(a.u - b.u) + (kind === 'jumper' ? slopeRun(LAY, a, b) : Math.abs(a.v - b.v)); // rc.9: köprü masa boyunca (el hesabı rc9-kopru-egik.test.js)

test('assignStrings: route yoksa gap ve longestPlan hiç yazılmaz; düz güzergâh aynı sonucu verir', () => {
  for (const pattern of ['serpentine', 'leapfrog', 'row']) {
    const A = assignStrings(LAY, PLAN, { pattern }), B = assignStrings(LAY, PLAN, { pattern, route: (a, b, kind) => ({ len: plan(a, b, kind), gap: 0 }) });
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

// ---------------- arazili yerleşim: hesap, çizim, saklama, pencere, metraj, rapor ----------------
const UX = 482000, UY = 4420000;
const nokta = (x, y, z, layer = 'KOT') => ({ type: 'POINT', layer, colorIndex: 256, position: { x, y, z } });
const cokgen = (pts, o = {}) => ({ type: 'LWPOLYLINE', layer: 'PARSEL', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...o });
const dik = (x, y, w, d) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
const LIMIT = { tauMax: 15, guMax: 20, gvMax: 20, cMin: 0.5, footF: 0.5, footR: 2.5, legMin: 0.3, legMax: 4, stepMax: 1, kinkMax: 10 };
/**
 * Kotlu nokta ızgarası + parsel + yerleşim. f(x, y): kot (m); boylar metre verilir, çizim birimi units (6 m, 5 cm, 4 mm)
 */
function arazi(f, { units = 6, w = 60, d = 50, step = 10, drop = () => false, G = {}, T = {}, prm = {}, yer = [UX, UY] } = {}) {
  installDom();
  const doc = new CadDocument(), project = { list: [], ext: {} }, msgs = [], u = { 6: 1, 5: 0.01, 4: 0.001 }[units];
  doc.units = units;
  for (const l of ['KOT', 'PARSEL']) doc.addLayer(l);
  const P = [];
  for (let y = -20; y <= d + 20; y += step) for (let x = -20; x <= w + 20; x += step) if (!drop(x, y)) P.push(nokta((x + yer[0]) / u, (y + yer[1]) / u, f(x, y) / u));
  const app = { message: (m, bad) => msgs.push([m, !!bad]), prompt() {} }, W = { doc, project, msgs, u, dlg: null, zoom: null };
  const ed = { doc, sel: new Set(), app, selectionChanged() {}, run(n) { return registry.actions[registry.commands[n] || n]?.(this, app); }, finishTool() {} };
  setHost({ app, editor: ed, renderer: { request() {}, zoomBox(b) { W.zoom = b; } }, doc, modelDoc: doc, h, toast: (m, bad) => msgs.push([m, !!bad]), fmt: (v, n = 2) => (v == null ? '—' : (+v).toFixed(n)), renderLayers() {}, project: () => project, saveProject() {}, unitMm: () => u * 1000,
    openDlg: (b) => new Promise((res) => { const g = new El('form'); document.body.append(g); W.dlg = g; b(g, res, () => { g.remove(); if (W.dlg === g) W.dlg = null; }); }) });
  doc.addEntities('kot', P);
  const [sinirId] = doc.addEntities('parsel', [cokgen(dik(yer[0] / u, yer[1] / u, w / u, d / u))]);
  const S = Object.assign(A.newTerrain({ name: 'Etüt', rule: { layers: ['KOT'], kinds: ['point'] } }), { maxEdge: 30, zErr: 0.02, ...T });
  const L = Y.newLayout(Y.geomFromEntities([doc.items.get(sinirId).e], doc.blocks), 'Saha');
  Object.assign(L.prm, { lat: 39 }, prm); L.report = true;
  Object.assign(L.strings, { ns: 10, stringsPerMppt: 2, mppts: 2 });
  if (G) { Y.setTerrain(L, S.id); Object.assign(L.terrain, LIMIT, G); }
  Object.assign(W, { L, T: S, ed, sinirId, $: (q) => W.dlg?.querySelector(q), $$: (q) => W.dlg?.querySelectorAll(q) || [], set: (k, v) => { const e = W.$(`[data-k="${k}"]`); assert.ok(e, k); e.value = v; e.fire('input'); e.fire('change'); } });
  return W;
}
const egim = (x, y) => 100 + 0.05 * x + 0.04 * y;
const cizim = (W, q = (e) => e.pvLayout) => W.doc.order.map((id) => W.doc.items.get(id).e).filter(q);
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
function raporu(L) { const s = []; Y.reportSection({ heading: (x) => s.push(x), kv: (r) => s.push(...r.map((x) => x.join(': '))), para: (x) => s.push(x) }, { layouts: [L] }); return s; }
/** Bütün çıktı metinleri: özet, metraj, rapor */
const ciktilar = (W) => { const b = Y.pvBoq(W.doc, [W.L]); return [...raporu(W.L), ...b.notes, ...b.rows.map((r) => `${r.item} ${r.note || ''}`)].join('\n'); };

test('arazi: tek masa tasarımın oturtma sayılarıyla (τ 2,862405°; eğim 25,152864°; ayak 0,940134 / 2,073914)', () => {
  const W = arazi((x, y) => 100 + 0.05 * x - 0.10 * y, { w: 10.5, d: 6, step: 5, yer: [0, 0], G: { cMin: 0.6, footF: 0.6, footR: 2.6, legMin: 0 }, T: { zErr: 0 }, prm: { nCols: 1, nRows: 1, orient: 'landscape', setback: 0, tilt: 25 } });
  Object.assign(W.L.module, { length: 10, width: 4 }); W.L.strings.ns = 1; W.L.strings.stringsPerMppt = 1; W.L.strings.mppts = 1;
  const r = Y.computeLayout(W.L);
  assert.ok(r.layout.ok, r.layout.errors.join()); assert.equal(r.layout.tables.length, 1);
  const q = r.layout.tables[0], S = r.terrain.sum;
  near(q.tau, 2.862405, 1e-5); near(q.tilt, 25.152864, 1e-5); near(q.az, 186.112598, 1e-5); near(q.w, 9.987523, 1e-5);
  near(S.legF[0], 0.9401, 1e-4); near(S.legF[1], 0.9401, 1e-4); near(S.legR[0], 2.0739, 1e-4); near(S.legR[1], 2.0739, 1e-4);
  assert.equal(S.state, true); assert.equal(S.follow, 'row'); assert.equal(r.structure.supports, Math.ceil(10 / W.L.struct.supportSpacing) + 1); assert.equal(S.legN, 2 * r.structure.supports);
  // çizimdeki modülün köşeleri gerçek düzlemdedir (blok köşeleri 3B'ye çevrilince)
  assert.ok(Y.placeLayout(W.doc, W.L).ok);
  const F = arrayFrame(180, 90), k3 = [[0, 0], [10, 0], [10, 4], [0, 4]].map(([s, d]) => { const p = planePoint(q.plane, s, d); return [...F.toWorld(p[0], p[1]), p[2]]; });
  const D = collect3D(W.doc, () => 'k'), O = D.origin || [0, 0, 0], pts = []; for (const g of D.lines.values()) for (let i = 0; i < g.length; i += 3) pts.push([g[i] + O[0], g[i + 1] + O[1], g[i + 2] + (O[2] || 0)]);
  for (const c of k3) assert.ok(pts.filter((p) => Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]) < 1e-6).length >= 2, `köşe ${c}`); // modül ve masa
});

test('arazi: düz TIN (z = 100) düz hesapla aynı masa, modül, adım ve kabloyu verir', () => {
  const W = arazi(() => 100, { w: 150, d: 60, G: { cont: false }, prm: { nCols: 6 } }), a = Y.computeLayout(W.L), D = structuredClone(W.L); delete D.terrain;
  const b = Y.computeLayout(D);
  assert.ok(a.layout.ok && b.layout.ok); assert.ok(b.layout.tables.length / b.layout.rows.length >= 10); assert.ok(!('terrain' in b));
  assert.deepEqual([a.layout.totals.modules, a.layout.totals.tables, a.layout.rows.length], [b.layout.totals.modules, b.layout.totals.tables, b.layout.rows.length]);
  a.layout.modules.forEach((m, i) => { near(m.center[0], b.layout.modules[i].center[0], 1e-6); near(m.center[1], b.layout.modules[i].center[1], 1e-6); });
  near(a.terrain.sum.pitch.mean, b.layout.pitch.pitch, 1e-4);
  for (const k of ['homeRun', 'jumper', 'longest', 'dcCable', 'connectors']) near(a.cabling.totals[k], b.cabling.totals[k], 1e-6);
  assert.deepEqual(a.structure, b.structure); assert.equal(a.cabling.totals.gap, 0);
});

test('arazi: çizim nesneleri kotludur; sonuç rengi, etiket, katman; tek geri alma adımı özeti de geri alır', () => {
  const W = arazi(egim), n0 = W.doc.undoStack.length, r = Y.placeLayout(W.doc, W.L), T = r.res.layout.totals;
  assert.ok(r.ok, r.errors?.join()); assert.equal(W.doc.undoStack.length, n0 + 1);
  assert.equal(W.L.last.terrain.state, true, JSON.stringify(W.L.last.terrain.why)); assert.deepEqual([W.L.last.pitch, W.L.last.gcr, W.L.last.limitAngle], [null, null, null]);
  const mod = cizim(W, (e) => e.type === 'INSERT'), masa = cizim(W, (e) => e.layer === Y.LAYERS.table);
  assert.equal(mod.length, T.modules); assert.equal(masa.length, T.tables);
  assert.ok(mod.every((e) => e.extrusionDirection && Math.abs(e.xScale - W.L.module.width) < 1e-9 && Math.abs(e.yScale - W.L.module.length) < 1e-9 && e.pvLayout === W.L.id)); // ölçek gerçek boy, plan değil
  assert.ok(masa.every((e) => e.type === 'POLYLINE3D' && e.flag & 1 && e.vertices.length === 4 && e.colorIndex === 256 && e.vertices.every((v) => v.z > 100)));
  const kablo = cizim(W, (e) => e.layer === Y.LAYERS.cable), sira = cizim(W, (e) => e.layer === Y.LAYERS.string && e.type === 'POLYLINE3D'), yazi = cizim(W, (e) => e.type === 'TEXT');
  assert.equal(kablo.length, 2 * r.res.cabling.strings.length); assert.equal(sira.length, r.res.cabling.strings.length); assert.ok(yazi.every((e) => e.elevation > 100));
  for (const e of kablo) for (const v of e.vertices) near(v.z, egim(v.x - UX, v.y - UY), 1e-6); // kablo zemindedir
  assert.ok(!W.doc.layers.has(Y.HOLE_LAYERS.ground) && !W.doc.layers.has(Y.HOLE_LAYERS.other)); assert.deepEqual(Object.keys(Y.LAYERS), ['mod', 'table', 'cable', 'string']);
  assert.match(W.L.last.key, /\.a:[^.]+$/); assert.equal(Y.layoutStale(W.L, W.doc), '');
  W.doc.undo(); assert.equal(W.L.last, null); assert.equal(W.L.placed, false); assert.equal(cizim(W).length, 0);
  W.doc.redo(); assert.equal(W.L.last.terrain.name, 'Etüt'); assert.equal(cizim(W, (e) => e.type === 'INSERT').length, T.modules);
  // sınır aşılınca masa kırmızı, sınır girilmeyince turuncu; yeniden yerleştirme öncekileri siler
  W.L.terrain.guMax = 1; Y.placeLayout(W.doc, W.L); assert.ok(cizim(W, (e) => e.layer === Y.LAYERS.table).every((e) => e.colorIndex === 1)); assert.equal(W.L.last.terrain.state, false);
  W.L.terrain.guMax = null; Y.placeLayout(W.doc, W.L); assert.ok(cizim(W, (e) => e.layer === Y.LAYERS.table).every((e) => e.colorIndex === 30)); assert.equal(W.L.last.terrain.state, null);
  assert.equal(cizim(W, (e) => e.type === 'INSERT').length, T.modules);
});

test('arazi: düz zemine dönünce kayıtta alan kalmaz, sonuç ve iz düz kaydınkidir', () => {
  const W = arazi(egim, { G: null }), once = JSON.stringify(W.L), key = Y.layoutKey(W.L, W.doc), n = Y.computeLayout(W.L).layout.totals.modules;
  assert.ok(!('terrain' in W.L)); assert.equal(key.split('.').length, 6);
  Y.setTerrain(W.L, W.T.id); assert.deepEqual(W.L.terrain, { ...Y.TERRAIN_DEFAULTS, id: W.T.id }); assert.equal(Y.layoutKey(W.L, W.doc).split('.').length, 7);
  Y.setTerrain(W.L, ''); assert.equal(JSON.stringify(W.L), once); assert.equal(Y.layoutKey(W.L, W.doc), key);
  assert.ok(Y.placeLayout(W.doc, W.L).ok); assert.ok(!('terrain' in W.L.last) && !('terrain' in W.L.last.boqSrc)); assert.equal(W.L.last.modules, n);
  Y.setTerrain(W.L, W.T.id); assert.match(Y.layoutStale(W.L, W.doc), /arazi yüzeyi/); // düz yerleştirilmiş, sonra arazi seçilmiş
});

test('arazi: nokta, ayar ya da onay değişince BAYAT; yüzeyin adı değişince değil; silinen yüzeyde düz hesap yapılmaz', () => {
  const W = arazi(egim); assert.ok(Y.placeLayout(W.doc, W.L).ok);
  const eski = () => Y.layoutStale(W.L, W.doc), id = W.doc.order.find((x) => W.doc.items.get(x).e.type === 'POINT');
  W.T.name = 'Başka ad'; assert.equal(eski(), '');
  const e = W.doc.items.get(id).e, git = (z) => W.doc.commit('taşı', [{ id, before: structuredClone(W.doc.items.get(id).e), after: { ...e, position: { ...e.position, z } } }]);
  git(e.position.z + 0.2); assert.match(eski(), /arazi yüzeyi ya da sınırları/); assert.match(ciktilar(W), /GÜNCEL DEĞİL/); W.doc.undo(); assert.equal(eski(), '');
  W.doc.commit('sil', [{ id, before: structuredClone(W.doc.items.get(id).e), after: null }]); assert.notEqual(eski(), ''); W.doc.undo(); assert.equal(eski(), '');
  for (const [k, v] of [['zErr', 0.05], ['outK', null]]) { const o = W.T[k]; W.T[k] = v; assert.notEqual(eski(), '', k); W.T[k] = o; assert.equal(eski(), ''); }
  W.L.terrain.legMax = 3.9; assert.notEqual(eski(), ''); W.L.terrain.legMax = LIMIT.legMax; assert.equal(eski(), '');
  const once = cizim(W).length; A.deleteTerrain(W.doc, W.T.id);
  assert.notEqual(eski(), '');
  const r = Y.placeLayout(W.doc, W.L); assert.equal(r.ok, false); assert.match(r.errors.join(), /Arazi yüzeyi bulunamadı: Etüt\..*düz zemin hesabı yapılmadı/); assert.equal(cizim(W).length, once);
  W.doc.undo(); assert.equal(eski(), '');
});

test('arazi: verinin yarısı yoksa boş yerler çizilir ve sayılır, sonuç kontrol edilemedi; kablo boşluğu en uzunu bilinmez yapar', () => {
  const tam = arazi(egim), nT = Y.computeLayout(tam.L).layout.totals.tables, W = arazi(egim, { drop: (x) => x > 30, T: { maxEdge: 15 } });
  W.L.targets = [[UX + 58, UY + 25]];
  const r = Y.placeLayout(W.doc, W.L), S = W.L.last.terrain;
  assert.ok(r.ok); assert.ok(r.res.layout.totals.tables < nT); assert.ok(S.holes.ground > 0); assert.equal(S.state, null); assert.equal(S.bad, 0);
  const bos = cizim(W, (e) => e.layer === Y.HOLE_LAYERS.ground); assert.equal(bos.length, S.holes.ground); assert.ok(bos.every((e) => e.type === 'LWPOLYLINE' && e.flag === 1 && e.pvLayout === W.L.id && e.colorIndex === 8));
  assert.ok(W.L.last.strings.gap > 0); assert.equal(W.L.last.strings.longest, null); assert.ok(cizim(W, (e) => e.layer === Y.LAYERS.cable).every((e) => e.vertices.every((v) => Number.isFinite(v.z) && v.z > 99)));
  const m = ciktilar(W); assert.match(m, /KONTROL EDİLEMEDİ/); assert.match(m, /Arazi verisi olmayan \d+ masa yeri/); assert.match(m, /string ana hat \(\+\) .*arazi verisi dışında, planda ölçüldü/); assert.doesNotMatch(m, /UYGUN —/);
  // hiç arazi yoksa düz hesaba düşülmez
  const Z = arazi(egim, { drop: (x, y) => y > -10 }); assert.match(Y.placeLayout(Z.doc, Z.L).errors.join(), /arazi verisi yok|kullanılamıyor/);
});

test('arazi: boş, eksi ve olanaksız sınırlarda ve onaysız yüzeyde hiçbir çıktı "UYGUN" demez', () => {
  for (const k of ['tauMax', 'guMax', 'gvMax', 'cMin', 'footF', 'footR', 'legMin', 'legMax', 'stepMax', 'kinkMax']) {
    const W = arazi(egim, { G: { [k]: null } }), r = Y.placeLayout(W.doc, W.L);
    assert.ok(r.ok, k); assert.equal(W.L.last.terrain.state, null, k); assert.match(ciktilar(W), /KONTROL EDİLEMEDİ/); assert.doesNotMatch(ciktilar(W), /UYGUN —/, k); assert.match(raporu(W.L).join('\n'), /girilmedi/, k);
    for (const v of [-1, 1e9]) { W.L.terrain[k] = v; assert.equal(Y.computeLayout(W.L).layout.ok, false, `${k} ${v}`); }
  }
  for (const G of [{ legMin: 3, legMax: 2 }, { footF: 2.6, footR: 1 }, { pitchMax: 1 }, { compact: -1 }, { pad: -1 }, { legClass: 0 }]) assert.equal(Y.computeLayout(arazi(egim, { G }).L).layout.ok, false, JSON.stringify(G));
  for (const T of [{ zErr: null }, { zErr: -1 }, { maxEdge: null }, { outK: null }]) {
    const W = arazi(egim, { T }), r = Y.placeLayout(W.doc, W.L);
    if (T.zErr === -1) { assert.equal(r.ok, false); continue; }
    assert.ok(r.ok, JSON.stringify(T)); assert.equal(W.L.last.terrain.state, null); assert.equal(W.L.last.terrain.ok, 0); assert.doesNotMatch(ciktilar(W), /UYGUN —/);
  }
  // pencerede görünmeyen alan hesabı durdurmaz
  assert.ok(Y.computeLayout(arazi(egim, { G: { pitchMax: 1 }, prm: { pitchMode: 'gcr', gcr: 0.4 } }).L).layout.ok); assert.ok(Y.computeLayout(arazi(egim, { G: { follow: 'step', tauMax: 99 } }).L).layout.ok);
  const W = arazi(egim, { T: { maxEdge: null } }), n = Y.computeLayout(W.L).layout.notes.join('\n'); assert.match(n, /onay bekliyor: en uzun üçgen kenarı girilmedi\. Yerleşim taslaktır/);
  W.L.prm.mount = 'inplane'; assert.match(Y.computeLayout(W.L).layout.errors.join(), /Çatı düzleminde montaj arazi yüzeyiyle kullanılamaz/);
});

test('arazi: mm, cm ve m çizimde aynı sonuç; kaydırma masa sayısını değiştirmez', () => {
  const al = (o) => { const W = arazi((x, y) => egim(x, y) + 0.8 * Math.sin(x / 9), o), r = Y.placeLayout(W.doc, W.L); assert.ok(r.ok, r.errors?.join()); const q = cizim(W, (e) => e.type === 'INSERT')[7]; return { S: W.L.last.terrain, t: r.res.layout.totals, c: r.res.cabling.totals, z: r.res.layout.tables.map((x) => x.cornersZ), xs: q.xScale * W.u }; };
  const m = al({}), cm = al({ units: 5 }), mm = al({ units: 4 }), o = al({ yer: [0, 0] });
  for (const b of [cm, mm, o]) { assert.equal(b.t.modules, m.t.modules); near(b.c.dcCable, m.c.dcCable, 1e-3); near(b.S.pitch.mean, m.S.pitch.mean, 1.1e-4); near(b.S.legSum, m.S.legSum, 1e-3); near(b.xs, m.xs, 1e-9); b.z.forEach((c, i) => c.forEach((z, j) => near(z, m.z[i][j], 1e-6))); }
});

test('arazi: DXF ve DWG gidiş-dönüşünde modül sayısı, normal, köşe kotu, etiket ve yüzey korunur', () => {
  const W = arazi(egim, { drop: (x) => x > 40, T: { maxEdge: 15 }, w: 60 }); assert.ok(Y.placeLayout(W.doc, W.L).ok);
  const dxf = writeDxf2004(W.doc), dwg = dxfToDwgR2000(dxf), buf = Buffer.from(dwg.bytes || dwg.data || dwg), once = cizim(W), key = A.terrainState(W.T.id, W.doc, 1).key;
  const say = (l) => { const o = {}; for (const e of l) o[`${e.type}|${e.layer}`] = (o[`${e.type}|${e.layer}`] || 0) + 1; return o; };
  for (const [ad, d] of [['DXF', openDxf(dxf)], ['DWG', openBuf(buf, 'k.dwg')]]) {
    const son = d.order.map((id) => d.items.get(id).e).filter((e) => e.pvLayout === W.L.id);
    assert.deepEqual(say(son), say(once), ad);
    const ins = (l) => l.filter((e) => e.type === 'INSERT'), kose = (l) => l.filter((e) => e.type === 'POLYLINE3D' && e.layer === Y.LAYERS.table).flatMap((e) => e.vertices), a = ins(once), b = ins(son);
    a.forEach((e, i) => { for (const k of 'xyz') { near(b[i].extrusionDirection[k], e.extrusionDirection[k], 1e-9); near(b[i].insertionPoint[k], e.insertionPoint[k], 1e-3); } assert.equal(b[i].pvString || '', e.pvString); });
    kose(once).forEach((v, i) => { for (const k of 'xyz') near(kose(son)[i][k], v[k], 1e-3); });
    son.filter((e) => e.type === 'TEXT').forEach((e, i) => near(e.startPoint.z ?? e.elevation, once.filter((x) => x.type === 'TEXT')[i].elevation, 1e-3));
    assert.equal(A.terrainState(W.T.id, d, 1).key, key, ad);
  }
});

test('metraj: ayak boyu sınıfları (2,50: 2; 3,25: 1; 3,75: 1), toplam boy, bilgi satırları; düz kayıtta satır eklenmez', () => {
  const o = { name: 'S', layout: LAY, cabling: null }, flat = boqRows(o), terrain = { legs: [{ len: 2.5, n: 2 }, { len: 3.25, n: 1 }, { len: 3.75, n: 1 }], legN: 4, legSum: 11.384, drive: 1.5, lack: false, hint: { n: 1, max: 0.1, cut: 4, fill: 5 }, volume: { name: 'Mevcut', state: null, cut: 1234567.8, fill: 850 }, gap: 0 };
  const R = boqRows({ ...o, terrain }), ek = R.filter((r) => !flat.some((q) => q.item === r.item));
  assert.deepEqual(ek.map((r) => [r.item, r.qty, r.unit, !!r.info]), [['Dikme, boy 2,5 m sınıfı', 2, 'adet', false], ['Dikme, boy 3,25 m sınıfı', 1, 'adet', false], ['Dikme, boy 3,75 m sınıfı', 1, 'adet', false], ['Dikme toplam boyu', 11.4, 'm', true],
    ['Kazı, ayak çevresinde', 4, 'm³', true], ['Dolgu, ayak çevresinde', 5, 'm³', true], ['Kazı, mevcut zeminden yerleşim yüzeyine', 1234567.8, 'm³', true], ['Dolgu, mevcut zeminden yerleşim yüzeyine', 850, 'm³', true]]);
  assert.match(ek[0].note, /çakma derinliği 1,5 m dahil/); assert.match(ek[6].note, /Mevcut; hacim kısmi ya da taslaktır/);
  const W = arazi(egim, { G: { legClass: 0.25, drive: 1.5 } }); Y.placeLayout(W.doc, W.L);
  const S = W.L.last.terrain, b = Y.pvBoq(W.doc, [W.L]).rows, sinif = b.filter((r) => /^Dikme, boy/.test(r.item));
  assert.ok(sinif.length > 0); assert.equal(sinif.reduce((s, r) => s + r.qty, 0), S.legN); near(b.find((r) => r.item === 'Dikme toplam boyu').qty, S.legSum, 0.051); assert.equal(b.find((r) => /^Sehpa ayağı/.test(r.item)).qty * 2, S.legN);
  W.L.terrain.drive = null; W.L.terrain.legClass = null; W.L.terrain.footF = null; Y.placeLayout(W.doc, W.L);
  const c = Y.pvBoq(W.doc, [W.L]); assert.ok(!c.rows.some((r) => /^Dikme, boy/.test(r.item))); assert.ok(!c.rows.find((r) => r.item === 'Dikme toplam boyu').info); assert.match(c.rows.find((r) => r.item === 'Dikme toplam boyu').note, /yalnız üst boy, çakma derinliği girilmedi; .*boylar geçicidir/); assert.match(c.notes.join(), /arazi sonucu KONTROL EDİLEMEDİ/);
});

test('kazı-dolgu: denge 1000 × 0,90 − 850 = +50; mevcut zeminle hacim, eksik çarpan, kısmi örtüşme, aynı kayıt', () => {
  assert.equal(Y.earthBalance(1000, 850, 0.9), 50); for (const c of [null, '', 0, -1]) assert.equal(Y.earthBalance(1000, 850, c), null); assert.equal(Y.earthBalance(NaN, 1, 1), null);
  const W = arazi(egim); W.doc.addLayer('MEVCUT');
  const ekle = (x1) => W.doc.addEntities('m', [-20, 0, 20, 40, 60, 80].filter((x) => x <= x1).flatMap((x) => [-20, 0, 20, 40, 60, 80].map((y) => nokta(UX + x, UY + y, egim(x, y) + 0.5, 'MEVCUT'))));
  const ids = ekle(99), B = Object.assign(A.newTerrain({ name: 'Mevcut', rule: { layers: ['MEVCUT'], kinds: ['point'] } }), { maxEdge: 40, zErr: 0 });
  W.L.terrain.baseId = B.id;
  let V = Y.computeLayout(W.L).terrain.sum.volume;
  near(V.cut, 0.5 * 60 * 50, 1e-2); near(V.fill, 0, 1e-6); near(V.net, -1500, 1e-2); near(V.area, 3000, 1e-2); assert.deepEqual([V.state, V.balance, V.name], [true, null, 'Mevcut']);
  W.L.terrain.compact = 0.9; assert.ok(Y.placeLayout(W.doc, W.L).ok); near(W.L.last.terrain.volume.balance, 1350, 1e-2);
  assert.match(ciktilar(W), /"Mevcut" → yerleşim yüzeyi, sınır içinde: kazı 1\.500 m³ · dolgu 0 m³ · net -1\.500 m³; Denge \(kazı × 0,9 − dolgu\): 1\.350 m³/);
  B.maxEdge = null; assert.notEqual(Y.layoutStale(W.L, W.doc), ''); V = Y.computeLayout(W.L).terrain.sum.volume; assert.deepEqual([V.state, V.balance], [null, null]); near(V.cut, 1500, 1e-2); B.maxEdge = 40; assert.equal(Y.layoutStale(W.L, W.doc), '');
  W.doc.commit('sil', ids.map((id) => ({ id, before: structuredClone(W.doc.items.get(id).e), after: null }))); ekle(40);
  V = Y.computeLayout(W.L).terrain.sum.volume; near(V.uncovered, 20 * 50, 1e-2); assert.equal(V.balance, null); Y.placeLayout(W.doc, W.L); assert.match(ciktilar(W), /Hacim kısmidir: sınır içinde 1\.000 m²/);
  W.L.terrain.baseId = W.T.id; V = Y.computeLayout(W.L).terrain.sum.volume; assert.equal(V.cut, null); assert.match(V.why, /aynı kayıt/);
  W.L.terrain.baseId = 'ar-99'; assert.match(Y.computeLayout(W.L).terrain.sum.volume.why, /bulunamadı/);
});

test('rapor: arazi satırları, sınırlar, NOTE_T; düz kaydın satırları ve notu arazili kayıtta yazılmaz', () => {
  const W = arazi(egim, { G: { stepMax: null } }); Y.placeLayout(W.doc, W.L);
  const s = raporu(W.L), all = s.join('\n');
  for (const k of ['Arazi yüzeyi', 'Sonuç (arazi)', 'Masa düzlemi', 'Sıra adımı', 'Zemin eğimi', 'Ayak üst boyu', 'Alt kenar açıklığı', 'Boş bırakılan yerler', 'Masalar arası basamak / kırılma']) assert.equal(s.filter((x) => x.startsWith(`${k}: `)).length, 1, k);
  assert.match(all, /Etüt: \d+ nokta, \d+ üçgen; kaynak: Nokta \(POINT\); kot 98,2 … 106,8 m; kot belirsizliği ± \[m\]: 0,02/); assert.match(all, /yan masayla basamak: sınır girilmedi/); assert.match(all, /basamak \[m\] girilmedi, kırılma \[°\] 10/);
  assert.match(all, /tesviye projesi, güneş izleyici/); assert.doesNotMatch(all, /aynı kotta zemin varsayımıyla|sınır açısı|^Montaj:/m);
  W.L.terrain.cont = false; Y.placeLayout(W.doc, W.L); assert.match(raporu(W.L).join('\n'), /Masalar arası basamak \/ kırılma: denetim yapılmadı \(kullanıcı kapattı\)/);
});

// ---------------- seçim ve pencere ----------------
test('seçim: arazi nesnesi sınır, engel ya da yol olmaz; kapalı 3B çoklu çizgi sınır olur, açığı yol olmaz', () => {
  const b3 = (z, flag, r = dik(0, 0, 40, 30)) => ({ type: 'POLYLINE3D', layer: 'P3', colorIndex: 256, flag, vertices: r.map(([x, y], i) => ({ x, y, z: z + i })), uid: `u${flag}` });
  const g = Y.geomFromEntities([b3(5, 9), b3(5, 8, dik(5, 5, 3, 3)), cokgen(dik(10, 10, 2, 2), { uid: 'e' })]); assert.deepEqual([g.boundary.length, g.obstacles.length, g.paths.length, g.src.b], [4, 1, 0, 'u9']); assert.equal(Y.geomFromEntities([b3(5, 8)]), null);
  assert.equal(Y.geomFromEntities([b3(5, 9), cokgen(dik(10, 10, 2, 2))], new Map(), (e) => e.type === 'LWPOLYLINE').obstacles.length, 0);
  // izlenen sınır sonradan 3B çizgiye çevrilirse izlenir
  const W = arazi(egim), e = W.doc.items.get(W.sinirId).e, src = W.L.geom.src.b; assert.ok(src);
  W.doc.commit('3B', [{ id: W.sinirId, before: structuredClone(e), after: { ...b3(100, 9, dik(UX, UY, 50, 40)), uid: src } }]);
  assert.equal(Y.boundaryGone(W.L, W.doc), false); assert.equal(Y.liveGeom(W.L, W.doc).boundary[1][0], UX + 50);
});

test('GESYERLES: seçimdeki kapalı eşyükselti engel sayılmaz ve söylenir; yalnız arazi seçiliyse kayıt açılmaz', async () => {
  const W = arazi(egim, { G: null }), egri = cokgen(dik(UX + 10, UY + 10, 20, 15), { layer: 'KOT', elevation: 103 }); W.T.rule.kinds.push('contour');
  const [id] = W.doc.addEntities('e', [egri]); W.ed.sel.add(id).add(W.sinirId); W.ed.run('GESYERLES');
  assert.equal(Y.pvlStore().layouts.length, 1); assert.equal(W.L.geom.obstacles.length, 0); assert.ok(W.msgs.some(([m]) => m === 'Seçimdeki 1 arazi nesnesi sınır ya da engel sayılmadı'));
  Y.pvlStore().layouts.length = 0; W.msgs.length = 0; W.dlg = null; W.ed.sel.clear(); W.ed.sel.add(id); W.ed.run('GESYERLES');
  assert.equal(Y.pvlStore().layouts.length, 0); assert.equal(W.dlg, null); assert.match(W.msgs[0][0], /hepsi arazi kaynağı: yerleşim sınırını ayrı katmana alın/); assert.equal(W.msgs[0][1], true);
});

test('pencere: arazi yoksa tek satır; yüzey seçilene kadar kayıt değişmez; seçince alanlar, gecikmeli hesap, sonuç satırları', async () => {
  const Z = kur(), once = JSON.stringify(Z.L); let W = arazi(egim, { G: null }); const T = W.project.ext.pvterrain; delete W.project.ext.pvterrain;
  W.ed.run('GESYERLES'); await bekle(60); assert.match(W.dlg.textContent, /Arazi yüzeyi yok: hesap düz zemin kabulüyledir/); assert.ok(!W.$('[data-k="terrainId"]')); assert.ok(once && !('terrain' in W.L));
  W.dlg.remove(); W.project.ext.pvterrain = T; W.ed.run('GESYERLES');
  assert.ok(!('terrain' in W.L)); assert.match(W.$('[data-pvl="result"]').textContent, /GCR .* sınır açısı/); assert.ok(!W.$('[data-k="guMax"]')); assert.match(W.dlg.textContent, /aynı kotta zemin varsayımıyla/);
  W.set('terrainId', W.T.id); assert.equal(W.L.terrain.id, W.T.id); assert.match(W.dlg.textContent, /Hesaplanıyor/); assert.match(W.dlg.textContent, /çakma derinliği \[m\]/); assert.doesNotMatch(W.dlg.textContent, /aynı kotta zemin varsayımıyla/);
  for (const k of ['follow', 'tauMax', 'guMax', 'gvMax', 'cMin', 'footF', 'footR', 'legMin', 'legMax', 'pitchMax', 'cont', 'stepMax', 'kinkMax', 'skipBad', 'legClass', 'drive', 'baseId', 'pad', 'compact']) assert.equal(W.$$(`[data-k="${k}"]`).length, 1, k);
  await bekle(80); assert.match(W.$('[data-pvl="terrain-state"]').textContent, /^Arazi sonucu: KONTROL EDİLEMEDİ — 0 masa uygun, 0 uygun değil, \d+ kontrol/); assert.doesNotMatch(W.$('[data-pvl="result"]').textContent, /sınır açısı/);
  for (const [k, v] of Object.entries(LIMIT)) W.set(k, String(v));
  assert.ok(W.$('[data-pvl="busy"]')); await bekle(400); assert.match(W.$('[data-pvl="terrain-state"]').textContent, /^Arazi sonucu: UYGUN — \d+ masa uygun, 0 uygun değil, 0/); assert.match(W.$('[data-pvl="crit"]').textContent, /öndeki masadan 0, yandaki masadan 0, yakın araziden 0/);
  W.set('follow', 'step'); assert.ok(!W.$('[data-k="tauMax"]')); assert.equal(W.L.terrain.tauMax, 15);
  // pencere açıkken kayıt silinirse ya da proje değişirse gecikmeli hesap çalışmaz, hata vermez
  Y.pvlStore().layouts.length = 0; await bekle(60);
  W.L.terrain = { ...W.L.terrain, id: 'ar-9' }; Y.pvlStore().layouts.push(W.L); W.dlg.remove(); W.ed.run('GESYERLES'); await bekle(60);
  assert.match(W.$('[data-k="terrainId"]').textContent, /ar-9 \(projede yok\)/); assert.match(W.$('[data-pvl="result"]').textContent, /Arazi yüzeyi bulunamadı: ar-9/);
  W.set('terrainId', ''); assert.ok(!('terrain' in W.L)); assert.match(W.$('[data-pvl="result"]').textContent, /sınır açısı/);
});

test('pencere: yerleştirilen yerleşimde "Çizimde göster" nedenin masalarını seçer; bildirim sonucu söyler; yan masa gölgesi görünür', async () => {
  const W = arazi((x, y) => egim(x, y) + (x > 30 ? 0.08 * (x - 30) : 0), { G: { guMax: 9 } }); W.ed.run('GESYERLES'); await bekle(60);
  assert.ok(W.$$('[data-why]').length && !W.$('[data-pvl="show"]')); // çizimde henüz yok
  W.$('[data-pvl="place"]').click(); await bekle(5); assert.ok(W.msgs.some(([m, bad]) => /yerleştirildi — Arazi sonucu: UYGUN DEĞİL$/.test(m) && bad));
  W.ed.sel.clear(); W.ed.run('GESYERLES'); await bekle(60);
  const kart = W.$$('[data-why]').find((e) => e.getAttribute('data-why') === 'GU'), n = parseInt(kart.textContent, 10); assert.match(kart.textContent, /masa: sıra boyunca zemin eğimi sınırı aşıyor/);
  kart.querySelector('button').click(); await bekle(5); assert.equal(W.dlg, null); assert.equal(W.ed.sel.size, n); assert.equal(W.L.last.terrain.why.GU, n);
  for (const id of W.ed.sel) { const e = W.doc.items.get(id).e; assert.equal(e.layer, Y.LAYERS.table); assert.equal(e.colorIndex, 1); } assert.ok(W.zoom);
  const B = arazi((x, y) => 100 + 0.3 * x, { G: { follow: 'step', guMax: 40, stepMax: 5, legMax: 9 } }), S = Y.computeLayout(B.L).terrain.sum.crit; assert.ok(S.side > 0, JSON.stringify(S)); assert.equal(S.n, S.table + S.hill + S.side);
  B.ed.run('GESYERLES'); await bekle(60); assert.ok(B.$('[data-pvl="crit"]').textContent.includes(`${S.n} (öndeki masadan ${S.table}, yandaki masadan ${S.side}, yakın araziden ${S.hill})`));
});

// ---------------- bağımsız denetim ----------------
test('GESYERLES: önce engel ya da yol sayılmış eğri sonradan arazi kaynağı olunca engel kalmaz, çıkarıldığı söylenir; gerçek engel korunur', async () => {
  const W = arazi(egim, { G: null }), D = W.doc, egri = (r, flag, z) => cokgen(r, { layer: 'EGRI', flag, elevation: z }); D.addLayer('EGRI');
  const [a] = D.addEntities('e', [egri(dik(UX + 10, UY + 10, 20, 15), 1, 103)]), [b] = D.addEntities('e', [egri([[UX, UY + 5], [UX + 60, UY + 5]], 0, 102)]), [c] = D.addEntities('e', [cokgen(dik(UX + 45, UY + 30, 5, 5))]);
  const run = (...ids) => { W.dlg?.remove(); W.msgs.length = 0; W.ed.sel.clear(); for (const id of ids) W.ed.sel.add(id); W.ed.run('GESYERLES'); };
  run(W.sinirId, a, b, c); assert.deepEqual([W.L.geom.obstacles.length, W.L.geom.paths.length], [2, 1]); // arazi kaydı bu eğrileri henüz okumuyor
  A.newTerrain({ name: 'Eğri', rule: { layers: ['EGRI'], kinds: ['contour'] } });
  run(W.sinirId, a); // b ve c seçilmedi
  assert.deepEqual([W.L.geom.obstacles.length, W.L.geom.paths.length], [1, 0]); assert.equal(W.L.geom.obstacles[0][0][0], UX + 45); assert.deepEqual([W.L.geom.src.o.length, W.L.geom.src.p.length], [1, 0]);
  const m = W.msgs.map((x) => x[0]).join('\n'); assert.match(m, /Önceki 2 engel \/ yol arazi kaynağı olduğundan yerleşimden çıkarıldı/); assert.match(m, /\(1 önceki engel \/ yol korundu\)/); assert.match(m, /Seçimdeki 1 arazi nesnesi/);
  run(W.sinirId, a); assert.doesNotMatch(W.msgs.map((x) => x[0]).join('\n'), /çıkarıldı/);
});

test('"Çizimde göster": paftada model nesnesi seçilmez; pencere açıkken arazi değiştiyse eski masalar yeni nedenle seçilmez', async () => {
  const W = arazi(egim, { G: { guMax: 1 } }); assert.ok(Y.placeLayout(W.doc, W.L).ok);
  W.ed.run('GESYERLES'); await bekle(60); W.ed.app.inLayout = true; W.msgs.length = 0;
  W.$('[data-pvl="show"]').click(); await bekle(5); assert.equal(W.ed.sel.size, 0); assert.equal(W.zoom, null); assert.match(W.msgs[0][0], /Model sekmesine geçin/); assert.equal(W.msgs[0][1], true);
  W.ed.app.inLayout = false; W.dlg?.remove(); W.ed.run('GESYERLES'); await bekle(60); W.msgs.length = 0;
  const id = W.doc.order.find((x) => W.doc.items.get(x).e.type === 'POINT'), e = W.doc.items.get(id).e;
  W.doc.commit('taşı', [{ id, before: structuredClone(e), after: { ...e, position: { ...e.position, z: e.position.z + 1 } } }]);
  W.$('[data-pvl="show"]').click(); await bekle(5); assert.equal(W.ed.sel.size, 0); assert.match(W.msgs[0][0], /yerleştirmeden sonra değişti/); assert.equal(W.msgs[0][1], true);
});

test('pencere: bütün yerler boş kalınca sıra adımı "tek sıra", gölge "0" yazılmaz', async () => {
  const W = arazi(egim, { G: { guMax: 1, skipBad: true } }); W.ed.run('GESYERLES'); await bekle(60);
  const m = W.$('[data-pvl="result"]').textContent; assert.match(m, /0 modül · 0 masa/); assert.match(m, /Arazi sonucu: KONTROL EDİLEMEDİ — 0 masa uygun/); assert.match(m, /Sıra adımı —/); assert.doesNotMatch(m, /tek sıra|öndeki masadan/); assert.match(m, /Sınırlara uymayan \d+ masa yeri boş bırakıldı/);
});
