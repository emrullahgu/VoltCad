// İnceleme bulguları: doğrusal armatür ekseni uyarısı, EULUMDAT boş çevirme katsayısı, GESYERLES tasarım değişimi ve
// yıllık verimin motor dışı, bağımsız zincirle karşılaştırılması. Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { luminairesFromInserts, parseLdt } from '../src/photometry.js';
import { resolveInstances } from '../src/light/illum.js';
import { emitDims, parsePhotometryEx } from '../src/light/phfile.js';
import { axisMismatch } from '../src/light/axischeck.js';
import { runYield } from '../src/pv/yield.js';
import * as pvl from '../src/ext/pvlayout.js';
import { parsePvgisTmyCsv, packWeather, unpackWeather, labelTimes } from '../src/pv/weather.js';
import { alignLoad } from '../src/pv/selfuse.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';
import { MOD, INV } from './pvstrings-fixtures.js';

const D = Math.PI / 180;

test('doğrusal EULUMDAT armatür + Lineer sembolü: C0 ofseti 0 iken uyarı, 90 iken yok; dönüş / ayna / genel ofset / panel', () => {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_LINEER'); ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const li = ldtText({ Isym: 4, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: Array.from({ length: 7 }, () => G19.map(() => 100)), flux: 4000 }).split('\r\n');
  li[15] = '1200'; li[16] = '100';
  const ph = parsePhotometryEx(li.join('\r\n'), 'a.ldt'), d = emitDims(ph);
  const n = (name, { rot = 0, sx = 1, c0T = 0, c0 = 0, ov = null } = {}) => {
    const T = { id: 'A', ph, emitL: d.L, emitW: d.W, c0: c0T };
    const e = { type: 'INSERT', name, insertionPoint: { x: 5, y: 3, z: 0 }, rotation: rot, xScale: sx, yScale: 1, ...(ov ? { _illum: ov } : {}) };
    const lums = luminairesFromInserts([e], c0, { blocks: doc.blocks });
    const R = resolveInstances(lums, { types: [T], Hm: 3, toM: 1 });
    return axisMismatch(lums, R.instances, doc.blocks, c0).n;
  };
  const L = 'VC_ARMATUR_LINEER';
  assert.equal(n(L), 1); assert.equal(n(L, { rot: 1.1 }), 1); assert.equal(n(L, { rot: 1.1, sx: -1 }), 1);
  assert.equal(n(L, { c0T: 90 }), 0); assert.equal(n(L, { c0: 90, rot: 0.4, sx: -1 }), 0); assert.equal(n(L, { c0T: -90 }), 0);
  assert.equal(n(L, { ov: { rot: 90 } }), 0); assert.equal(n(L, { ov: { rot: 90 }, sx: -1, rot: 2 }), 0);
  assert.equal(n('VC_ARMATUR_PANEL'), 0); // kare sembolde yön bilinemez
});

test('EULUMDAT: boş çevirme katsayısı 1 alınır ve bildirilir', () => {
  const li = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 2000 }).split('\r\n');
  li[23] = '';
  const p = parseLdt(li.join('\r\n'));
  assert.equal(p.planes[0].v[0], 200); assert.equal(p.warnings.length, 1);
});

test('GESYERLES: listeden başka STRING tasarımı seçilince eski modülün katalog ölçüleri yeni modülünmüş gibi kalmaz', () => {
  const doc = new CadDocument(), project = { list: [], ext: {} };
  setHost({ editor: { doc, sel: new Set() }, renderer: { request() {} }, doc, modelDoc: doc, project: () => project, saveProject() {}, unitMm: () => 1000, toast() {}, h: () => ({}), renderLayers() {} });
  const design = (id, moduleId) => ({ id, name: id, moduleId, module: { ...MOD }, inverter: { ...INV }, config: { ns: 18, np: 1, nInv: 1 } });
  const L = pvl.newLayout({ boundary: [[0, 0], [30, 0], [30, 20], [0, 20]], obstacles: [], paths: [] });
  pvl.linkDesign(L, design('a', 'yok-A'), { length: 2.1, width: 1.05 });
  assert.equal(L.module.sample, false);
  pvl.linkDesign(L, design('b', 'yok-B'));
  assert.equal(L.module.sample, true);
  // elle girilen ölçüyle ilk kez bağlanınca ölçü kullanıcınındır
  const M = pvl.newLayout({ boundary: [[0, 0], [30, 0], [30, 20], [0, 20]], obstacles: [], paths: [] });
  Object.assign(M.module, { length: 1.9, width: 1.1, sample: false, dimsFrom: 'user' });
  pvl.linkDesign(M, design('b', 'yok-B'));
  assert.equal(M.module.sample, false);
});

test('yıllık verim: motor dışı bağımsız zincir (Astronomical Almanac güneş konumu, Hay-Davies, Faiman, PVWatts) ile ‰5 içinde', () => {
  const lat = 38.4, lon = 27.1, tz = 3, tilt = 28, az = 165, n = 8760;
  const w = { source: 'csv', meta: { lat, lon, tz }, n, stepMin: 60, stamp: 'instant', t: new Float64Array(n), ghi: new Float64Array(n), dni: new Float64Array(n), dhi: new Float64Array(n), tAir: new Float64Array(n), ws: new Float64Array(n) };
  const P = 100000, Pac = 65000, gam = -0.0035, etaNom = 0.96;
  let E = 0, H = 0;
  const m360 = (x) => ((x % 360) + 360) % 360;
  for (let i = 0; i < n; i++) {
    const ms = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000; w.t[i] = ms;
    // Michalsky 1988 / Almanac
    const d = ms / 86400000 + 2440587.5 - 2451545, g = m360(357.528 + 0.9856003 * d) * D, q = m360(280.46 + 0.9856474 * d);
    const lam = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * D, ep = (23.439 - 4e-7 * d) * D;
    const dec = Math.asin(Math.sin(ep) * Math.sin(lam)), ra = Math.atan2(Math.cos(ep) * Math.sin(lam), Math.cos(lam));
    const ha = m360(280.46061837 + 360.98564736629 * d + lon) * D - ra;
    // doğu, kuzey, yukarı
    const s = [-Math.cos(dec) * Math.sin(ha), Math.sin(dec) * Math.cos(lat * D) - Math.cos(dec) * Math.cos(ha) * Math.sin(lat * D), Math.sin(dec) * Math.sin(lat * D) + Math.cos(dec) * Math.cos(ha) * Math.cos(lat * D)];
    const up = s[2], sky = 0.6 + 0.4 * Math.sin(i * 0.013) ** 2;
    const dni = up > 0.05 ? 850 * Math.exp(-0.12 / up) * sky : 0, dhi = up > 0.05 ? 60 + 90 * up : 0, ghi = dni * Math.max(0, up) + dhi;
    const Ta = 15 + 12 * Math.sin((i / 8760) * 2 * Math.PI - 1.7), ws = 2.5;
    w.ghi[i] = ghi; w.dni[i] = dni; w.dhi[i] = dhi; w.tAir[i] = Ta; w.ws[i] = ws;
    if (!(ghi > 0)) continue;
    const c = Math.max(0, s[0] * Math.sin(tilt * D) * Math.sin(az * D) + s[1] * Math.sin(tilt * D) * Math.cos(az * D) + s[2] * Math.cos(tilt * D));
    const b = 2 * Math.PI * (Math.floor(i / 24)) / 365; // Spencer
    const E0 = 1361 * (1.00011 + 0.034221 * Math.cos(b) + 0.00128 * Math.sin(b) + 0.000719 * Math.cos(2 * b) + 0.000077 * Math.sin(2 * b));
    const A = dni / E0, G = dni * c + dhi * (A * c / Math.max(up, 0.01745) + (1 - A) * (1 + Math.cos(tilt * D)) / 2) + ghi * 0.2 * (1 - Math.cos(tilt * D)) / 2;
    H += G / 1000;
    const Tc = Ta + G / (25 + 6.84 * ws), pdc = P * G / 1000 * (1 + gam * (Tc - 25)), pdc0 = Pac / etaNom, z = pdc / pdc0;
    const eta = z > 0 ? (etaNom / 0.9637) * (-0.0162 * z - 0.0059 / z + 0.9858) : 0;
    E += Math.max(0, Math.min(Pac, eta * pdc)) / 1000;
  }
  const zero = Object.fromEntries(['soiling_pct', 'quality_pct', 'lid_pct', 'degradation_pct_yr', 'mismatch_pct', 'otherDc_pct', 'dcWiring_pct', 'acWiring_pct', 'availability_pct'].map((k) => [k, 0]));
  const r = runYield(w, { simple: { Pdc_W: P, Pac_W: Pac, gammaPmp_pct: -0.35, etaNom } }, { plane: { tilt, surfAz: az, albedo: 0.2, model: 'haydavies', iam: 'none' }, temp: { model: 'faiman' }, dc: { model: 'pvwatts' }, inv: { model: 'pvwatts', night_W: 0 }, losses: { ...zero, transformer: null, shading: null } });
  assert.ok(Math.abs(r.annual.H_poa / H - 1) < 0.005, `H ${r.annual.H_poa} / ${H}`);
  assert.ok(Math.abs(r.annual.E_grid / E - 1) < 0.005, `E ${r.annual.E_grid} / ${E}`);
  assert.ok(r.annual.clipHours > 0);
});

test('GESYERLES: eşleme izi olmayan eski kayıtta tasarımdan farklı modül gücü sessizce değişmez; iki değer gösterilir, seçim kalıcıdır', () => {
  const doc = new CadDocument(), project = { list: [], ext: {} };
  setHost({ editor: { doc, sel: new Set() }, renderer: { request() {} }, doc, modelDoc: doc, project: () => project, saveProject() {}, unitMm: () => 1000, toast() {}, h: () => ({}), renderLayers() {} });
  const d = { id: 'a', name: 'a', moduleId: 'M', moduleLabel: 'Modül M', module: { ...MOD, Pmax_W: 550 }, inverter: { ...INV }, config: { ns: 18, np: 1, nInv: 1 } };
  const old = (m) => {
    project.ext.pvstrings = { designs: [d] }; d.module.Pmax_W = 550;
    const L = pvl.newLayout({ boundary: [[0, 0], [30, 0], [30, 20], [0, 20]], obstacles: [], paths: [] });
    delete L.strings.sync; Object.assign(L.module, m); return L;
  };
  const note = (L) => pvl.computeLayout(L, 1).layout.notes.find((n) => /STRING tasarımındaki/.test(n));
  for (const take of [true, false]) {
    const L = old({ Pmax_W: 545 }), n = note(L);
    assert.equal(L.module.Pmax_W, 545); assert.match(n, /545 W/); assert.match(n, /550 W/);
    assert.equal(note(L), n, 'karar verilene dek sürer');
    pvl.resolveDesign(L, take);
    assert.equal(note(L), undefined); assert.equal(L.module.Pmax_W, take ? 550 : 545);
    d.module.Pmax_W = 560; pvl.computeLayout(L, 1); assert.equal(L.module.Pmax_W, 560, 'sonraki tasarım değişikliği izlenir');
  }
  // rapor: önceden yerleştirilmiş eski kayıtta da fark yazılır; karar verilince uyarı kalkar, kWp eskiyse yeniden yerleştirme istenir
  const rep = (L) => { const out = []; pvl.reportSection({ heading() {}, kv() {}, para: (x) => out.push(x) }, { layouts: [L] }); return out.join('\n'); };
  for (const take of [true, false]) {
    const L = old({ Pmax_W: 545 }); L.report = true; L.last = pvl.summary(L, pvl.computeLayout(L, 1));
    assert.ok(!L.last.notes.some((n) => /STRING tasarımındaki/.test(n)));
    assert.match(rep(L), /545 W.*550 W/); assert.doesNotMatch(rep(L), /yeniden yerleştirin/);
    pvl.resolveDesign(L, take);
    assert.doesNotMatch(rep(L), /geçerli olanı seçin/);
    (take ? assert.match : assert.doesNotMatch)(rep(L), /545 W modül gücüyledir; güncel modül gücü 550 W/);
  }
  for (const Pmax_W of [null, 0, '', -545]) { const L = old({ Pmax_W }), r = pvl.computeLayout(L, 1).layout; assert.equal(r.totals.kWp, null); assert.ok(r.notes.some((n) => /kWp hesaplanamadı/.test(n))); }
  const o = old({ catId: 'ESKI' }); assert.ok(note(o)); assert.equal(o.module.catId, 'ESKI');
  const same = old({}); assert.equal(note(same), undefined); assert.ok(same.strings.sync);
});

test('PVGIS ışınım kayması yük profilini komşu saate taşımaz (eksi, artı ve ±1 saat; saklamadan sonra da)', () => {
  for (const off of [-0.18, 0.18, -1, 1, 0]) {
    const w = parsePvgisTmyCsv(['Latitude (decimal degrees): 39.9', 'Longitude (decimal degrees): 32.8', 'Elevation (m): 900', `Irradiance Time Offset (h): ${off}`, 'time(UTC),T2m,RH,G(h),Gb(n),Gd(h),IR(h),WS10m,WD10m,SP',
      ...Array.from({ length: 48 }, (_, i) => `2015010${1 + Math.floor(i / 24)}:${String(i % 24).padStart(2, '0')}00,5,60,0,0,0,300,2,180,91000`)].join('\n'));
    assert.equal(w.t[0], Date.UTC(2023, 0, 1) + Math.round(off * 60) * 60000, 'güneş konumu kaymalı anda');
    for (const x of [w, unpackWeather(JSON.parse(JSON.stringify(packWeather(w))))]) {
      const al = alignLoad({ kind: 'day24', stepMin: 60, values: Array.from({ length: 24 }, (_, h) => h) }, { t: labelTimes(x), n: x.n, stepH: 1, tz: 3 });
      assert.deepEqual([...al.values], Array.from({ length: 48 }, (_, i) => (i + 3) % 24), String(off));
    }
  }
  // kaymanın uygulanmadığı eski kayıt: damga olduğu gibi kalır
  const e = { source: 'pvgis-tmy', meta: { irradianceTimeOffsetH: -0.18 }, n: 2, t: Float64Array.from([0, 3600000]) };
  assert.equal(labelTimes(e), e.t);
});
