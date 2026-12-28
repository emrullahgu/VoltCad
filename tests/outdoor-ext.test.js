// Dış alan / ışık kirliliği eklentisi (src/ext/outdoor.js): komutlar (DISALAN, ISIKKIRLILIGI, DISKURAL), çizime yazma,
// proje verisinde (.vcad) saklama, rapor katkıları. Sahte ana makine; fotometri sentetik.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { illuminanceAt, measureSpec } from '../src/light/illum.js';
import { cmdOutdoor, cmdObtrusive, windowLinesOf, setRules, rulesNow, obtrusiveRulesNow, reportRows, validateAllRules, LAYER, _internal as X } from '../src/ext/outdoor.js';
import { DEFAULT_OUTDOOR_RULES_JSON } from '../src/light/outdoor.js';
import { _internal as LC } from '../src/ext/lightcalc.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const pl = (pts, closed = true) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
const ins = (name, x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
// tam kesimli sentetik dağılım (γ ≥ 90° → 0)
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g < 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });

function setup() {
  const doc = new CadDocument();
  doc.units = 6; // metre
  const toasts = [];
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  const hash = addFile(S, 'test.ldt', LDT);
  S.types.push({ id: 'A', hash, phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const ed = { doc, sel: new Set(), app: { message: () => {} }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, this.app); } };
  const H = {
    app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, toast: (m) => toasts.push(m),
    project: () => project, saveProject: () => {}, unitMm: () => 1000, renderLayers: () => {}, openDlg: () => Promise.resolve(null),
  };
  setHost(H);
  return { doc, ed, H, project, toasts };
}

test('komutlar ve rapor katkısı kayıtlı', () => {
  for (const c of ['DISALAN', 'DIŞALAN', 'OUTDOORAREA', 'ISIKKIRLILIGI', 'IŞIKKİRLİLİĞİ', 'OBTRUSIVELIGHT', 'DISKURAL', 'OUTDOORRULES']) assert.ok(registry.commands[c], c);
  assert.ok(registry.lightReportParts.some((p) => p.key === 'outdoor'));
});

test('DISALAN: alan hesabı illum.js ile aynı; çizime yazma tek geri alma adımı, sonuç projede', () => {
  const { doc, project } = setup();
  doc.addEntities('arm', [ins('ARM1', 5, 5), ins('ARM1', 15, 5)]);
  const [area] = doc.addEntities('alan', [pl([[0, 0], [20, 0], [20, 10], [0, 10]])]);
  const r = cmdOutdoor({ doc }, [area], { rho: 0.2, step: 90, ref: 'ORNEK-D1' });
  assert.equal(r.rows.length, 1);
  assert.equal(r.nLum, 2);
  near(r.MF, 0.8);
  const row = r.rows[0];
  const { scene } = LC.buildScene(doc, 0.8);
  const p = row.res.grid.pts[3];
  near(row.res.values[3], illuminanceAt(scene, [p.x, p.y, p.z], measureSpec('Eh')), 1e-9);
  assert.ok(row.res.gr && Number.isFinite(row.res.gr.max.GR));
  assert.equal(row.req.ref, 'ORNEK-D1');
  const n0 = doc.items.size;
  const w = cmdOutdoor({ doc }, [area], { rho: 0.2, step: 90, write: true, name: 'Otopark' });
  assert.ok(w.written > 0);
  assert.equal(doc.items.size, n0 + w.written);
  assert.ok([...doc.items.values()].some((it) => it.e.layer === LAYER && it.e.type === 'TEXT' && /Em/.test(it.e.text)));
  const run = project.ext.outdoor.runs.find((x) => x.name === 'Otopark');
  assert.ok(run);
  assert.equal(run.nLum, 2);
  near(run.MF, 0.8);
  assert.ok(Number.isFinite(run.GR));
  doc.undo();
  assert.equal(doc.items.size, n0);
  // rapor satırları
  const rows = reportRows(project.ext.outdoor);
  assert.equal(rows.areas.length, 1);
  assert.equal(rows.areas[0][0], 'Otopark');
  assert.throws(() => cmdOutdoor({ doc }, []), /kapalı polyline/);
});

test('ISIKKIRLILIGI: pencere çizgisi → Ev / I, ULR = 0 (tam kesimli, eğimsiz), bölge sınırları kullanıcıdan', () => {
  const { doc, project } = setup();
  doc.addEntities('arm', [ins('ARM1', 0, 0)]);
  const [ln] = doc.addEntities('pencere', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 10, y: -1, z: 0 }, endPoint: { x: 10, y: 1, z: 0 } }]);
  const lines = windowLinesOf(doc, [ln]);
  assert.equal(lines.length, 1);
  const r = cmdObtrusive({ doc }, lines, { zone: 'E3', period: 'once', z0: 1, z1: 3 });
  assert.equal(r.res.ulr.ULR, 0);
  assert.ok(r.res.Ev > 0);
  assert.equal(r.res.ok, null, 'şablonda sınır yok');
  // kurgusal kullanıcı sınırları
  const json = JSON.parse(JSON.stringify(DEFAULT_OUTDOOR_RULES_JSON));
  json.isik_kirliligi.bolgeler.find((z) => z.kod === 'E3').Ev_once = 0.001;
  json.isik_kirliligi.bolgeler.find((z) => z.kod === 'E3').ULR = 0.02;
  setRules(json);
  assert.equal(obtrusiveRulesNow().zones.get('E3').Ev.once, 0.001);
  const r2 = cmdObtrusive({ doc }, lines, { zone: 'E3', period: 'once', z0: 1, z1: 3, write: true, name: 'Komşu' });
  assert.equal(r2.res.ok, false);
  assert.equal(r2.res.checks.find((c) => c.key === 'ULR').ok, true);
  assert.ok(r2.written >= 2);
  const rec = project.ext.outdoor.obtr.find((x) => x.name === 'Komşu');
  assert.equal(rec.zone, 'E3');
  assert.equal(rec.ok, false);
  assert.equal(reportRows(project.ext.outdoor).obtr.length, 1);
  // geçersiz tablo reddedilir, null şablona döner
  assert.throws(() => setRules({ gr: { us: -2 } }), /gr\.us/);
  assert.ok(validateAllRules({ isik_kirliligi: { bolgeler: [{ kod: 'X' }] } }).errors.length);
  setRules(null);
  assert.equal(rulesNow().verified, false);
  assert.throws(() => cmdObtrusive({ doc }, lines, { zone: 'E9' }), /Çevre bölgesi/);
  assert.throws(() => cmdObtrusive({ doc }, lines, { zone: 'E2', z0: 3, z1: 1 }), /üst kotu/);
});

test('AYDRAPOR katkısı: veri yokken sayfa yok, veri varsa kabuller ve render', () => {
  const { doc, project } = setup();
  const part = registry.lightReportParts.find((p) => p.key === 'outdoor');
  assert.equal(part.render, undefined);
  assert.deepEqual(part.assume(), []);
  doc.addEntities('arm', [ins('ARM1', 5, 5)]);
  const [area] = doc.addEntities('alan', [pl([[0, 0], [10, 0], [10, 10], [0, 10]])]);
  cmdOutdoor({ doc }, [area], { rho: 0.2, step: 90, write: true, name: 'A1' });
  assert.equal(typeof part.render, 'function');
  assert.equal(part.assume().length, 1);
  const calls = [];
  const D = { heading: (t) => calls.push(['h', t]), para: (t) => calls.push(['p', t]), table: (c, rows) => calls.push(['t', rows.length]) };
  part.render(D);
  assert.ok(calls.some((c) => c[0] === 'h' && /EN 12464-2/.test(c[1])));
  assert.ok(calls.some((c) => c[0] === 't' && c[1] === 1));
  assert.ok(X.hasData());
  assert.ok(project.ext.outdoor.params && project.ext.outdoor.oparams);
});

test('tipi çözülemeyen armatür varken GR / Ev / ULR sınırı "uygun" sayılmaz, raporda yazılır; aşım kalır', () => {
  const { doc, project } = setup();
  project.ext.photometry.types.push({ ...project.ext.photometry.types[0], id: 'B' }); // iki tip: varsayılan yok
  doc.addEntities('arm', [ins('ARM1', 5, 5), ins('ARM1', 15, 5)]);
  const [area] = doc.addEntities('alan', [pl([[0, 0], [20, 0], [20, 10], [0, 10]])]);
  const P = { rho: 0.2, step: 90, Em: 1, GRL: 90 };
  assert.equal(cmdOutdoor({ doc }, [area], P).rows[0].res.ok, true);
  project.ext.photometry.blockMap.ARM2 = { type: 'YOK' }; doc.addEntities('arm', [ins('ARM2', 10, 5)]);
  const r = cmdOutdoor({ doc }, [area], { ...P, write: true, name: 'Otopark' }).rows[0].res;
  assert.equal(r.ok, null); assert.ok(r.checks.every((c) => c.ok === null));
  assert.equal(cmdOutdoor({ doc }, [area], { ...P, Em: 1e4 }).rows[0].res.ok, false);
  assert.match(reportRows().areas[0].at(-1), /kontrol edilemedi/);
  const p = []; X.renderReport({ heading() {}, table() {}, para: (s) => p.push(s) }); assert.match(p.join('\n'), /Hesaba katılmayan blok var.*Otopark: 1/);
  const o = cmdObtrusive({ doc }, [[[0, 30], [5, 30]]], {}); assert.ok(o.res.skipped === 1 && o.res.ok !== true);
});
