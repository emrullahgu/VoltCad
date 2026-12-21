// Kavşak / meydan / viraj (src/road/junction.js ve src/ext/road-junction.js) testleri: bağımsız evalGrid hesabıyla eşleşme,
// kavşak sınıfı kuralı, alan dışı direklerin katkısı, alan dışı noktaların dışlanması, arayüzde "parıltı hesaplanmaz" notu,
// çizime yazma (tek geri alma adımı) ve proje verisinde saklama. Fotometri sentetiktir (izotrop).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateJunction, resolveJunctionClass, loopsFromRings, areaInfo, splitLuminaires, parseIncoming, junctionRecord, sanitizeRecord,
  JUNCTION_SCHEMA, LUMINANCE_NOTE, AREA_KINDS,
} from '../src/road/junction.js';
import { prepareScene, evalGrid, gridStats, illuminanceAt, measureSpec } from '../src/light/illum.js';
import { pointInLoops } from '../src/light/calcsurf.js';
import { normalizeClassRules, DEFAULT_CLASS_RULES_JSON, DEFAULT_TEDAS_PROFILE } from '../src/road/classes.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { cmdJunction, reportRows, LAYER, _internal as X } from '../src/ext/road-junction.js';
import { _internal as LC } from '../src/ext/lightcalc.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${msg} beklenen ${b}, bulunan ${a}`);
const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const TYPES = [{ id: 'T', ph: isoPh(1000) }];
const scn = (pts) => prepareScene(pts.map(([x, y, z]) => ({ x, y, z, typeId: 'T' })), TYPES);
const sq = (x0, y0, x1, y1) => [x0, y0, x1, y0, x1, y1, x0, y1];

/** Sınırları dolu kural tablosu (test için uydurma sayılar; standart değeri DEĞİLDİR) */
function testRules() {
  const j = JSON.parse(JSON.stringify(DEFAULT_CLASS_RULES_JSON));
  const fam = j.baskilar['2015'].aileler;
  fam.C.siniflar.C1 = { E_ort: 30, Uo: 0.4 };
  fam.C.siniflar.C3 = { E_ort: 5, Uo: 0.1 };
  j.dogrulandi = true;
  return normalizeClassRules(j);
}

// ---------------------------------------------------------------- kabul 1: bağımsız evalGrid

test('kare alan ortasında tek izotrop armatür: Ē ve Emin illum.js evalGrid ile eşleşir', () => {
  const L = 12, H = 10, s = 1.5;
  const scene = scn([[L / 2, L / 2, H]]);
  const r = evaluateJunction(scene, { loops: [sq(0, 0, L, L)], cls: 'C3', maxSpacing: s });
  assert.equal(r.schema, JUNCTION_SCHEMA);
  // bağımsız hesap: photometry.js ızgara alanı, hücre merkezleri
  const nx = Math.ceil(L / s), sx = L / nx;
  const field = { nx, ny: nx, sx, sy: sx, ox: sx / 2, oy: sx / 2, mask: new Uint8Array(nx * nx).fill(1), values: new Float64Array(nx * nx) };
  const st = gridStats(evalGrid(field, scene, { toM: 1, z: 0, measure: 'Eh' }));
  assert.equal(r.grid.count, st.n);
  near(r.values.E_ort, st.Eavg, 1e-12, 'Ē');
  near(r.values.E_min, st.Emin, 1e-12, 'Emin');
  near(r.values.Uo, st.U0, 1e-12, 'Uo');
  // elle: köşe hücre merkezi (0,75; 0,75), d² = 2·5,25² + 100
  const d2 = 2 * (L / 2 - sx / 2) ** 2 + H * H;
  near(r.values.E_min, (1000 * H) / d2 ** 1.5, 1e-12, 'Emin elle');
  assert.equal(r.luminaires.inside, 1);
  assert.equal(r.luminaires.outside, 0);
  near(r.area, L * L, 1e-12);
});

// ---------------------------------------------------------------- kabul 2: kavşak sınıfı

test('gelen yollar M2 + M3 ise kavşak sınıfı C1 olur', () => {
  const c = resolveJunctionClass({ incoming: ['M2', 'M3'], profile: DEFAULT_TEDAS_PROFILE });
  assert.equal(c.cls, 'C1');
  assert.equal(c.source, 'kavsak');
  assert.equal(c.from, 'M2');
  assert.ok(c.warnings.some((w) => /doğrulanmamış/.test(w)), 'doğrulanmamış kural uyarısı');
  assert.deepEqual(parseIncoming('m2, M3; c4'), ['M2', 'M3', 'C4']);
  const r = evaluateJunction(scn([[5, 5, 8]]), { loops: [sq(0, 0, 10, 10)], incoming: parseIncoming('M2 + M3'), rules: testRules() });
  assert.equal(r.cls, 'C1');
  assert.equal(r.classSource, 'kavsak');
  assert.equal(r.family, 'C');
  assert.ok(r.check.rows.some((x) => x.key === 'E_ort' && x.limit === 30));
  assert.equal(typeof r.ok, 'boolean');
});

test('sınıf seçimi: elle C/P, M elle reddedilir, kural farkı uyarısı, sınıfsız hata', () => {
  assert.equal(resolveJunctionClass({ cls: 'p2' }).cls, 'P2');
  assert.throws(() => resolveJunctionClass({ cls: 'M3' }), /C ya da P/);
  assert.throws(() => resolveJunctionClass({ cls: 'X9' }), /Geçersiz sınıf/);
  const c = resolveJunctionClass({ cls: 'C2', incoming: ['M2'] });
  assert.equal(c.cls, 'C2');
  assert.equal(c.ruleCls, 'C1');
  assert.ok(c.warnings.some((w) => /farklı/.test(w)));
  assert.equal(resolveJunctionClass({}).cls, null);
  assert.throws(() => evaluateJunction(scn([[0, 0, 8]]), { loops: [sq(0, 0, 10, 10)] }), /sınıfı belirlenemedi/);
  assert.throws(() => evaluateJunction(scn([[0, 0, 8]]), { loops: [sq(0, 0, 10, 10)], cls: 'C2', kind: 'tunel' }), /alan türü/);
  assert.deepEqual([...AREA_KINDS], ['kavsak', 'meydan', 'viraj']);
});

// ---------------------------------------------------------------- kabul 3: alan dışı armatür ve noktalar

test('alan dışı armatürlerin katkısı hesaba girer, alan dışı noktalar girmez', () => {
  // L biçimli alan: 20×20 kareden sağ üst 10×10 çıkarılmış
  const Lshape = [0, 0, 20, 0, 20, 10, 10, 10, 10, 20, 0, 20];
  const inner = [[5, 5, 8]];
  const outerLum = [30, 5, 8]; // alanın dışında (x > 20)
  const a = evaluateJunction(scn(inner), { loops: [Lshape], cls: 'C3', maxSpacing: 1, keepValues: true });
  const b = evaluateJunction(scn([...inner, outerLum]), { loops: [Lshape], cls: 'C3', maxSpacing: 1, keepValues: true });
  assert.equal(b.luminaires.inside, 1);
  assert.equal(b.luminaires.outside, 1);
  assert.ok(b.values.E_ort > a.values.E_ort, 'dış armatür ortalamayı artırır');
  // her nokta için fark = dış armatürün tek başına katkısı
  const only = scn([outerLum]);
  const pts = b.grid.points;
  const ehB = b.measures.Eh.byDir[0].values, ehA = a.measures.Eh.byDir[0].values;
  for (let k = 0; k < pts.length; k += 17) near(ehB[k] - ehA[k], illuminanceAt(only, [pts[k].x, pts[k].y, 0], measureSpec('Eh')), 1e-9, `nokta ${k}`);
  // noktalar yalnız alan içinde: 400 hücreden kesik çeyrekteki 100'ü atılır
  assert.equal(b.grid.count, 300);
  for (const p of pts) {
    assert.ok(pointInLoops(p.x, p.y, [Lshape]), `alan dışı nokta ${p.x},${p.y}`);
    assert.ok(!(p.x > 10 && p.y > 10));
  }
  near(areaInfo([Lshape]).area, 300, 1e-12);
  // alan içinde direk yoksa uyarı
  const c = evaluateJunction(scn([outerLum]), { loops: [Lshape], cls: 'C3' });
  assert.ok(c.warnings.some((w) => /Alan içinde direk yok/.test(w)));
});

test('halkalar: yay parçaları düzleşir, birim dönüşümü toM ile, delik alanı çıkar', () => {
  const ring = [{ x: 0, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 10000 }, { x: 0, y: 10000 }];
  const [flat] = loopsFromRings([ring], 0.001);
  assert.deepEqual(flat, [0, 0, 10, 0, 10, 10, 0, 10]);
  const half = loopsFromRings([[{ x: 0, y: 0, b: 1 }, { x: 10, y: 0 }]], 1); // yarım daire + kiriş
  assert.ok(half[0].length > 8);
  near(areaInfo(half).area, (Math.PI * 25) / 2, 0.01);
  const holed = areaInfo([sq(0, 0, 10, 10), sq(4, 4, 6, 6)]);
  near(holed.area, 96, 1e-12);
  assert.throws(() => loopsFromRings([[{ x: 0, y: 0 }, { x: 1, y: 1 }]]), /kapalı bir çokgen/);
  assert.throws(() => loopsFromRings([ring], 0), /birim/);
  assert.deepEqual(splitLuminaires(scn([[5, 5, 8], [50, 5, 8]]), [sq(0, 0, 10, 10)]), { total: 2, inside: 1, outside: 1 });
});

test('sonuç parıltı içermez ve not taşır; kayıt gidiş-dönüşü', () => {
  const r = evaluateJunction(scn([[5, 5, 8]]), { loops: [sq(0, 0, 10, 10)], cls: 'C3', kind: 'meydan', rules: testRules() });
  assert.equal(r.luminance, null);
  assert.ok(r.notes.some((n) => /parıltı hesaplanmaz/.test(n)));
  assert.match(LUMINANCE_NOTE, /parıltı hesaplanmaz/);
  const rec = junctionRecord(r, { name: 'Meydan 1', date: '2026-12-21', MF: 0.8, centroid: [5, 5] });
  assert.equal(rec.kind, 'meydan');
  assert.equal(rec.cls, 'C3');
  const back = sanitizeRecord(JSON.parse(JSON.stringify(rec)));
  assert.deepEqual(back, rec);
  assert.equal(sanitizeRecord({ name: 'x', cls: 'M3' }), null);
  assert.equal(sanitizeRecord(null), null);
  const dirty = sanitizeRecord({ name: 'y', cls: 'C2', kind: '<script>', values: { E_ort: 'NaN', Uo: 0.5 }, centroid: [1] });
  assert.equal(dirty.kind, 'kavsak');
  assert.deepEqual(dirty.values, { Uo: 0.5 });
  assert.equal(dirty.centroid, null);
});

// ---------------------------------------------------------------- arayüz (src/ext/road-junction.js)

const pl = (pts) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
const ins = (name, x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g < 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });

function setup({ dlg = null } = {}) {
  const doc = new CadDocument();
  doc.units = 6; // metre
  const toasts = [];
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  const hash = addFile(S, 'test.ldt', LDT);
  S.types.push({ id: 'A', hash, phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const messages = [];
  const ed = { doc, sel: new Set(), app: { message: (m) => messages.push(m) }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, this.app); } };
  const h = (tag, attrs, ...children) => ({
    tag, attrs: attrs || {}, children: children.flat().filter((c) => c != null && c !== false),
    append(...c) { this.children.push(...c); }, replaceChildren(...c) { this.children = c; },
  });
  const H = {
    app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, toast: (m) => toasts.push(m), h,
    project: () => project, saveProject: () => {}, unitMm: () => 1000, renderLayers: () => {},
    openDlg: (fn) => { if (dlg) { const f = { children: [], append(...c) { this.children.push(...c); } }; dlg.form = f; fn(f, () => {}, () => {}); } return Promise.resolve(null); },
  };
  setHost(H);
  return { doc, ed, H, project, toasts, messages };
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.children || []).map(textOf).join(' '));

test('komutlar ve rapor katkısı kayıtlı (Türkçe takma adlar dahil)', () => {
  for (const c of ['KAVSAKHESAP', 'KAVŞAKHESAP', 'KAVSAK', 'KAVŞAK', 'MEYDANHESAP', 'VIRAJHESAP', 'VİRAJHESAP', 'ROADJUNCTION']) assert.ok(registry.commands[c], c);
  assert.ok(registry.lightReportParts.some((p) => p.key === 'roadjunction'));
});

test('arayüzde "parıltı hesaplanmaz" notu görünür', () => {
  const dlg = {};
  const { doc, ed } = setup({ dlg });
  doc.addEntities('arm', [ins('ARM1', 5, 5)]);
  const [area] = doc.addEntities('alan', [pl([[0, 0], [10, 0], [10, 10], [0, 10]])]);
  ed.sel = new Set([area]);
  ed.run('KAVSAKHESAP');
  assert.ok(dlg.form, 'diyalog açıldı');
  assert.match(textOf({ children: dlg.form.children }), /parıltı hesaplanmaz/);
});

test('KAVSAKHESAP: çizimdeki direklerle hesap, çizime yazma tek geri alma adımı, sonuç projede', () => {
  const { doc, project } = setup();
  doc.addEntities('arm', [ins('ARM1', 5, 5), ins('ARM1', 25, 5)]); // ikincisi alan dışında
  const [area] = doc.addEntities('alan', [pl([[0, 0], [10, 0], [10, 10], [0, 10]])]);
  const r = cmdJunction({ doc }, [area], { incoming: 'M2, M3', kind: 'kavsak' });
  assert.equal(r.rows.length, 1);
  const res = r.rows[0].res;
  assert.equal(res.cls, 'C1');
  assert.equal(res.luminaires.total, 2);
  assert.equal(res.luminaires.outside, 1);
  near(r.MF, 0.8);
  // aynı sahneyle bağımsız nokta hesabı
  const { scene } = LC.buildScene(doc, 0.8);
  const again = evaluateJunction(scene, { loops: [sq(0, 0, 10, 10)], cls: 'C1' });
  near(res.values.E_ort, again.values.E_ort, 1e-12);
  const n0 = doc.items.size;
  const w = cmdJunction({ doc }, [area], { incoming: 'M2 M3', write: true, name: 'Kavşak A', values: true });
  assert.ok(w.written > 0);
  assert.equal(doc.items.size, n0 + w.written);
  const texts = [...doc.items.values()].filter((it) => it.e.layer === LAYER && it.e.type === 'TEXT').map((it) => it.e.text);
  assert.ok(texts.some((s) => /C1/.test(s)));
  assert.ok(texts.some((s) => /parıltı hesaplanmaz/i.test(s)));
  const rec = project.ext.roadjunction.runs.find((x) => x.name === 'Kavşak A');
  assert.ok(rec);
  assert.equal(rec.cls, 'C1');
  assert.equal(rec.nOut, 1);
  // .vcad gidiş-dönüşü: proje verisi JSON'dan geri okunur
  const round = JSON.parse(JSON.stringify(project.ext.roadjunction));
  assert.deepEqual(round.runs.map(sanitizeRecord), round.runs);
  doc.undo();
  assert.equal(doc.items.size, n0);
  const rows = reportRows(project.ext.roadjunction);
  assert.equal(rows.length, 1);
  assert.equal(rows[0][0], 'Kavşak A');
  assert.throws(() => cmdJunction({ doc }, []), /kapalı polyline/);
  assert.throws(() => cmdJunction({ doc }, [area], { incoming: '', cls: '' }), /sınıfı belirlenemedi/);
});

test('AYDRAPOR katkısı: veri yokken sayfa yok, veri varsa not ve tablo', () => {
  const { doc } = setup();
  const part = registry.lightReportParts.find((p) => p.key === 'roadjunction');
  assert.equal(part.render, undefined);
  assert.deepEqual(part.assume(), []);
  doc.addEntities('arm', [ins('ARM1', 5, 5)]);
  const [area] = doc.addEntities('alan', [pl([[0, 0], [10, 0], [10, 10], [0, 10]])]);
  cmdJunction({ doc }, [area], { cls: 'C3', kind: 'viraj', write: true, name: 'Viraj 1' });
  assert.equal(typeof part.render, 'function');
  assert.equal(part.assume().length, 2);
  const calls = [];
  part.render({ heading: (s) => calls.push(['h', s]), para: (s) => calls.push(['p', s]), table: (c, rows) => calls.push(['t', rows.length]) });
  assert.ok(calls.some(([k, v]) => k === 't' && v === 1));
  assert.ok(calls.some(([k, v]) => k === 'p' && /parıltı hesaplanmaz/.test(v)));
  assert.ok(X.DEFAULTS);
});
