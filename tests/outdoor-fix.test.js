// d3b/outdoor-fix — inceleme düzeltmelerinin regresyon testleri (DISALAN Ra gereksinimi / kurulu Ra, GR madde atfı)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeOutdoor, outdoorRequirement, DEFAULT_OUTDOOR_RULES } from '../src/light/outdoor.js';
import { prepareInstance } from '../src/light/illum.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { cmdOutdoor, _internal as X } from '../src/ext/outdoor.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const isoPh = (I) => ({ format: 'test', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });
const rectB = (x0, y0, x1, y1) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const area = { loops: [rectB(0, 0, 10, 10)] };
const scene = [prepareInstance({ x: 5, y: 5, z: 8 }, { id: 'T', ph: isoPh(20000) })];
const raCheck = (r) => r.checks.find((c) => c.key === 'Ra');

test('Ra: kurulu Ra verilmezse alan kararı verilmez (Em/Uo/GR uygun olsa da kontrol edilemedi), uyarı verilir', () => {
  const req = outdoorRequirement({ ref: 'ORNEK-D1', Ra: '' }, DEFAULT_OUTDOOR_RULES);
  assert.equal(req.Ra, 20);
  const r = computeOutdoor(area, scene, { req, rho: 0.2 });
  assert.ok(r.checks.filter((c) => c.key !== 'Ra').every((c) => c.ok === true));
  const c = raCheck(r);
  assert.equal(c.value, null);
  assert.equal(c.ok, null);
  assert.equal(r.ok, null, 'denetlenmemiş gereksinimle "uygun" denmez');
  assert.ok(r.warnings.some((w) => /kurulu \(armatür\) Ra girilmedi/.test(w)));
});

test('Ra: kurulu Ra gereksinimden küçükse uygun değil, büyükse uygun', () => {
  const req = outdoorRequirement({ ref: 'ORNEK-D1' }, DEFAULT_OUTDOOR_RULES);
  const bad = computeOutdoor(area, scene, { req, rho: 0.2, Ra: 10 });
  assert.deepEqual([raCheck(bad).value, raCheck(bad).limit, raCheck(bad).ok], [10, 20, false]);
  assert.equal(bad.ok, false);
  const good = computeOutdoor(area, scene, { req, rho: 0.2, Ra: 80 });
  assert.equal(raCheck(good).ok, true);
  assert.equal(good.ok, true);
  assert.ok(!good.warnings.some((w) => /Ra girilmedi/.test(w)));
});

function setup() {
  const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g < 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });
  const doc = new CadDocument();
  doc.units = 6;
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  S.types.push({ id: 'A', hash: addFile(S, 'test.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const ed = { doc, sel: new Set(), app: { message: () => {} }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, this.app); } };
  setHost({ app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, toast: () => {}, project: () => project, saveProject: () => {}, unitMm: () => 1000, renderLayers: () => {}, openDlg: () => Promise.resolve(null) });
  return { doc };
}
const pl = (pts) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
const ins = (name, x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });

test('DISALAN: gereksinim Ra (P.Ra) kurulu Ra (P.RaInst) olarak kullanılmaz', () => {
  const { doc } = setup();
  assert.equal(X.DEFAULTS.RaInst, '');
  doc.addEntities('arm', [ins('ARM1', 5, 5), ins('ARM1', 15, 5)]);
  const [a] = doc.addEntities('alan', [pl([[0, 0], [20, 0], [20, 10], [0, 10]])]);
  // eski hata: Ra = 10 hem gereksinim hem "sağlanan" sayılıyor, denetim her zaman ✓ çıkıyordu
  const r1 = cmdOutdoor({ doc }, [a], { rho: 0.2, step: 90, ref: 'ORNEK-D1', Ra: 30, RaInst: 10 });
  const c1 = raCheck(r1.rows[0].res);
  assert.deepEqual([c1.value, c1.limit, c1.ok], [10, 30, false]);
  assert.equal(r1.rows[0].res.ok, false);
  const r2 = cmdOutdoor({ doc }, [a], { rho: 0.2, step: 90, ref: 'ORNEK-D1', Ra: 30 });
  const c2 = raCheck(r2.rows[0].res);
  assert.deepEqual([c2.value, c2.limit, c2.ok], [null, 30, null]);
});

test('belge: GR_L atfı EN 12464-2 §4.4 (kamaşma), §4.3 (aydınlık düzeyi) değil', () => {
  const md = readFileSync(new URL('../docs/features/outdoor.md', import.meta.url), 'utf8');
  assert.ok(!/§4\.3 \/ §5/.test(md));
  assert.ok(/EN 12464-2:2014 §4\.4/.test(md));
});
