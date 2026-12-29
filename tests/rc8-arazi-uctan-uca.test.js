// rc.8 eğimli arazide GES, uçtan uca kabul: çizimdeki kotlardan yüzey, yerleşim, çizim, metraj, rapor ve yıllık verim birlikte.
// Belge: docs/features/pvterrain.md. İklim serisi ve araziler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { El, h, installDom } from './_dom.js';
import { registry, setHost } from '../src/ext-api.js';
import { addCatalog, setLang, setOutLang } from '../src/i18n.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { encodeVcad } from '../src/vcadfile.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { yieldIncomplete } from '../src/pv/yield.js';
import { yieldReportModel, yieldXlsxSheets } from '../src/pv/yieldreport.js';
import { arrayFrame, ringArea } from '../src/pv/layout.js';
import { openBuf, openDxf } from './fixtures/u2-10a.mjs';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { settleSide } from '../src/sidestate.js';
import { evaluate, createContext } from '../src/rules.js';
import * as Y from '../src/ext/pvlayout.js';
import * as A from '../src/ext/pvterrain.js';
import * as PY from '../src/ext/pvyield.js';
import { loadGeneric } from '../src/ext/catalog.js';
import { elecCfg } from '../src/ext/pvelec.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const yakin = (a, b, e, m = '') => assert.ok(Math.abs(a - b) <= e, `${m} ${a}, beklenen ${b} ± ${e}`);
const oran = (a, b, r, m = '') => yakin(a, b, r * Math.abs(b), m);
const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
const RAD = Math.PI / 180, UTM = [482000, 4420000, 0];
const LIMIT = { tauMax: 15, guMax: 20, gvMax: 20, cMin: 0.5, footF: 0.5, footR: 2.5, legMin: 0.3, legMax: 4, stepMax: 1, kinkMax: 10 };
const kutu = (w, d, x = 0, y = 0) => [[x, y], [x + w, y], [x + w, y + d], [x, y + d]];
const nokta = (x, y, z, layer = 'KOT') => ({ type: 'POINT', layer, colorIndex: 256, position: { x, y, z } });
const cizgi = (pts, o = {}) => ({ type: 'LWPOLYLINE', layer: 'PARSEL', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...o });

let IKLIM = null;
/** Kurgusal saatlik yıl: açık gökyüzü ışınımının saatten saate değişen payı */
function iklim() {
  if (IKLIM) return IKLIM;
  const lat = 39.9, lon = 32.85, tz = 3, n = 8760, bos = () => new Float64Array(n).fill(NaN);
  const w = { source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, t: new Float64Array(n), ghi: new Float64Array(n), dni: bos(), dhi: bos(), tAir: new Float64Array(n), ws: new Float64Array(n).fill(2) };
  for (let i = 0; i < n; i++) {
    w.t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000;
    const cz = Math.cos(sunPosition(w.t[i], lat, lon).zenith * RAD);
    w.ghi[i] = cz > 0 ? 900 * cz * (0.6 + 0.05 * (i % 9)) : 0;
    w.tAir[i] = 5 + (i % 24) + (i % 13);
  }
  return (IKLIM = packWeather({ ...w, stamp: 'start', warnings: [] }));
}

/**
 * Bir saha: kotlu noktalar (ya da ents), parsel, arazi kaydı, STRING tasarımı, iklim, yerleşim kaydı.
 * f(x, y): kot (m), yerel koordinat; yer: kaydırma (m); don: döndürme (°, saat yönünün tersi); units: 6 m, 5 cm, 4 mm; G null: düz kayıt
 */
function saha(f, { w = 60, d = 40, ring = kutu(w, d), step = 10, pay = 20, drop = () => false, ents = null, rule = null, yer = UTM, don = 0, units = 6, G = {}, T = {}, prm = {}, ns = 10, np = 2, ek = [] } = {}) {
  installDom();
  registry.docStates.find((x) => x.key === 'pvyield').restore(null);
  const u = { 6: 1, 5: 0.01, 4: 0.001 }[units], c = Math.cos(don * RAD), s = Math.sin(don * RAD), P = (x, y, z = 0) => [(x * c - y * s + yer[0]) / u, (x * s + y * c + yer[1]) / u, (z + yer[2]) / u];
  const doc = new CadDocument(), msgs = [], design = { id: 'fv-1', name: 'Saha A', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns, np, nInv: 1 } };
  doc.units = units;
  for (const l of ['KOT', 'PARSEL']) doc.addLayer(l);
  const project = { list: [], cur: 0, ext: { pvstrings: { v: 1, designs: [design], cur: 'fv-1' },
    pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: iklim(), horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } } } };
  const app = { message: (m, bad) => msgs.push([m, !!bad]), prompt() {} }, K = { doc, project, design, msgs, dlg: null, u, P };
  const ed = { doc, sel: new Set(), app, selectionChanged() {}, run(n) { return registry.actions[registry.commands[n] || n]?.(this, app); }, finishTool() {} };
  setHost({ app, editor: ed, renderer: { request() {}, zoomBox() {}, zoomExtents() {} }, doc, modelDoc: doc, h, toast: (m, bad) => msgs.push([m, !!bad]), fmt: (v, n = 2) => (v == null ? '—' : (+v).toFixed(n)), renderLayers() {}, project: () => project, saveProject() {}, unitMm: () => u * 1000, saveBlob: async () => {},
    openDlg: (b) => new Promise((res) => { const g = new El('form'); document.body.append(g); K.dlg = g; b(g, res, () => { g.remove(); if (K.dlg === g) K.dlg = null; }); }) });
  const kot = [];
  if (!ents) for (let y = -pay; y <= d + pay; y += step) for (let x = -pay; x <= w + pay; x += step) if (!drop(x, y)) kot.push(nokta(...P(x, y, f(x, y))));
  doc.addEntities('kot', ents ? ents(P) : kot);
  const [sinir] = doc.addEntities('parsel', [cizgi(ring.map(([x, y]) => P(x, y)))]), ekler = ek.length ? doc.addEntities('ek', ek.map((e) => e(P))) : [];
  const S = Object.assign(A.newTerrain({ name: 'Etüt', rule: rule || { layers: ['KOT'], kinds: ['point'] } }), { maxEdge: 3 * step, zErr: 0.02, ...T });
  const L = Y.newLayout(Y.geomFromEntities([sinir, ...ekler].map((id) => doc.items.get(id).e), doc.blocks, A.isTerrainEntity), 'Saha');
  Y.linkDesign(L, design); Object.assign(L.prm, { lat: 39, northDeg: 90 + don }, prm); L.report = true;
  if (G) { Y.setTerrain(L, S.id); Object.assign(L.terrain, LIMIT, G); }
  const y = PY.yieldStore(); y.planeFrom = 'layout'; y.losses.shadingOn = true; y.losses.dcFromElec = y.losses.acFromElec = false;
  return Object.assign(K, { L, T: S, s: y, ed, sinir, $: (q) => K.dlg?.querySelector(q), metin: () => K.dlg?.textContent || '', kotlar: () => doc.order.filter((id) => doc.items.get(id).e.layer === 'KOT') });
}
const hesap = (K) => { const r = Y.computeLayout(K.L); assert.ok(r.layout.ok, r.layout.errors.join('; ')); return r; };
const duzHesap = (K) => { const L = structuredClone(K.L); delete L.terrain; const r = Y.computeLayout(L); assert.ok(r.layout.ok, r.layout.errors.join('; ')); return r; };
const ciz = (K) => { const r = Y.placeLayout(K.doc, K.L); assert.ok(r.ok, r.errors?.join('; ')); return r.res; };
const cizili = (K, q = () => true) => K.doc.order.map((id) => K.doc.items.get(id).e).filter((e) => e.pvLayout === K.L.id && q(e));
const satirlar = (kur) => { const s = []; kur({ heading: (x) => s.push(x), kv: (r) => s.push(...r.map((x) => x.join(': '))), para: (x) => s.push(x) }); return s.join('\n'); };
const rapor = () => satirlar((D) => Y.reportSection(D));
const verimBolumu = () => satirlar((D) => PY.reportSection(D));
const metraj = (K) => { const b = Y.pvBoq(K.doc, [K.L]); return [...b.notes, ...b.rows.map((r) => `${r.item} ${r.qty} ${r.note || ''}`)].join('\n'); };
const verimRaporu = (R) => { const m = yieldReportModel(R.res, R.self, { systemName: 'Saha A' }), s = m.meta.map((x) => x.join(': ')); for (const b of m.sections) for (const q of b.blocks) { if (q.text) s.push(q.text); for (const r of q.rows || []) s.push((r.cells || r).join(' | ')); } return s.join('\n'); };
const kayip = (res, k) => { const i = res.waterfall.findIndex((q) => q.key === k); return (100 * res.waterfall[i].loss) / res.waterfall[i - 1].kWh; };
/** Olumlu söz: genel sonuç "UYGUN" ya da en az bir masa "uygun" */
const OLUMLU = /UYGUN —|UYGUN$|(^|\D)[1-9]\d* masa uygun,/m;
/** GESYERLES penceresindeki sonuç alanı; pencere kapatılır */
async function pencere(K) { K.ed.sel.clear(); K.ed.run('GESYERLES'); await bekle(50); const m = K.$('[data-pvl="result"]').textContent, n = [...(K.dlg?.querySelectorAll('[data-pvl="terrain-state"]') || [])].map((e) => e.textContent).join('\n'); K.dlg.remove(); K.dlg = null; return `${n}\n${m}`; }
/** Masaların yerel eksende alt ve üst kenar uçları ile sıraya dik aralığı */
const yerel = (r, prm) => { const F = arrayFrame(prm.azimuth, prm.northDeg); return r.layout.tables.map((q) => { const p = q.corners.map(F.toLocal); return { row: q.row, alt: [p[0][0], p[1][0]], ust: [p[3][0], p[2][0]], v0: Math.min(...p.map((x) => x[1])), v1: Math.max(...p.map((x) => x[1])) }; }); };

test('1. düz TIN: masa, modül, adım ve kablo düz hesapla aynı; verim farkı yalnız sıra uçlarından', (c) => {
  const K = saha(() => 100, { w: 160, d: 60, G: { cont: false }, prm: { nCols: 6 } }), a = hesap(K), b = duzHesap(K);
  assert.ok(b.layout.tables.length / b.layout.rows.length >= 10);
  for (const k of ['modules', 'tables', 'rows', 'kWp']) assert.equal(a.layout.totals[k], b.layout.totals[k], k);
  a.layout.tables.forEach((q, i) => q.corners.forEach((p, j) => { yakin(p[0], b.layout.tables[i].corners[j][0], 1e-6); yakin(p[1], b.layout.tables[i].corners[j][1], 1e-6); }));
  for (const k of ['min', 'mean', 'max']) yakin(a.layout.pitch[k], b.layout.pitch.pitch, 1e-6, k);
  for (const k of ['strings', 'homeRun', 'plus', 'minus', 'jumper', 'longest', 'dcCable', 'connectors']) yakin(a.cabling.totals[k], b.cabling.totals[k], 1e-6, k);
  assert.deepEqual(a.structure, b.structure); assert.equal(a.layout.terrain.state, true);
  const R = PY.runProjectYield(K.s).res; delete K.L.terrain; const D = PY.runProjectYield(K.s).res, fark = 100 * (R.annual.Yf / D.annual.Yf - 1);
  c.diagnostic(`masa gölgesi arazi %${kayip(R, 'shadeIrr').toFixed(3)}, düz %${kayip(D, 'shadeIrr').toFixed(3)}; Yf farkı %${fark.toFixed(3)}`);
  assert.equal(R.complete, true, R.missing.join()); assert.ok(kayip(R, 'shadeIrr') <= kayip(D, 'shadeIrr') + 0.03); assert.equal(R.terrain.hill_kWh, 0); yakin(R.terrain.orient_kWh, 0, 1e-6 * R.annual.E_grid);
  // 5 sıranın ucundaki ve en öndeki masalar düz hesaptaki sonsuz sıradan az gölge alır: ölçülen fark %0,054; sınır, ızgara payı eksi yönde, bunun dört katı artı yönde
  assert.ok(fark >= -0.03 && fark <= 0.2, `${fark}`);
});

test('2. arkaya yükselen yamaçta adım küçülür, alçalanda büyür (kapalı formül ± 3 mm); çok dik alçalanda gölgesiz konum yok', (c) => {
  const kur = (g) => saha((x, y) => 100 + g * y, { w: 100, d: 90, prm: { nCols: 6 }, G: { cont: false, gvMax: 90, legMax: 9 } });
  const duz = duzHesap(kur(0)), L = duz.layout.table.depth, b = 25 * RAD, d0 = duz.layout.pitch.pitch, ap = Math.atan((L * Math.sin(b)) / (d0 - L * Math.cos(b)));
  const formul = (a) => (L * Math.sin(ap + b) * Math.cos(a)) / Math.sin(ap + a);
  yakin(formul(0), d0, 1e-9);
  for (const g of [0.1, -0.1, 0.2, -0.2]) {
    const p = hesap(kur(g)).layout.pitch, d = formul(Math.atan(g));
    c.diagnostic(`arkaya %${100 * g}: ${p.min.toFixed(4)} … ${p.max.toFixed(4)} m, formül ${d.toFixed(4)}, düz ${d0.toFixed(4)}`);
    yakin(p.min, d, 0.003, `${g}`); yakin(p.max, d, 0.003, `${g}`); assert.ok(g > 0 ? p.max < d0 : p.min > d0);
  }
  const Z = Y.computeLayout(kur(-Math.tan(ap) - 0.05).L).layout; assert.match([...Z.notes, ...Z.errors].join('\n'), /gölgesiz konum yok/); assert.ok(Z.rows.length <= 1, `${Z.rows.length}`);
});

const DALGA = (x, y) => 100 + 0.05 * y + 0.02 * x + 1.2 * Math.sin(x / 11) + 0.8 * Math.cos(y / 13);
test('3. kaydırma ve döndürme: aynı masa sayısı, aynı verim', (c) => {
  const al = (o) => { const K = saha(DALGA, { w: 80, d: 50, prm: { nCols: 4 }, ...o }), r = hesap(K), Q = PY.runProjectYield(K.s).res; assert.equal(Q.complete, true, Q.missing.join()); return { n: r.layout.tables.length, m: r.layout.modules.length, Yf: Q.annual.Yf, o: Q.terrain.orient_kWh }; };
  const a = al({ yer: [0, 0, 0] }), b = al({ yer: [500000, 4400000, 1000] }), d = al({ yer: [0, 0, 0], don: 37 });
  c.diagnostic(`Yf ${a.Yf}; kaydırma ${(b.Yf / a.Yf - 1).toExponential(1)}, döndürme ${(d.Yf / a.Yf - 1).toExponential(1)}`);
  assert.ok(a.o > 0); assert.deepEqual([b.n, b.m, d.n, d.m], [a.n, a.m, a.n, a.m]); oran(b.Yf, a.Yf, 1e-6); oran(d.Yf, a.Yf, 1e-4);
});

test('4. arazinin yarısı yoksa: masa azalır, boş yerler çizilir, sonuç kontrol edilemedi, verim EKSİK VERİ', async () => {
  const n = hesap(saha(DALGA)).layout.tables.length, K = saha(DALGA, { drop: (x) => x > 30, T: { maxEdge: 15 } }), r = ciz(K), S = K.L.last.terrain;
  assert.ok(r.layout.tables.length > 0 && r.layout.tables.length < n); assert.ok(S.holes.ground > 0); assert.equal(S.state, null);
  assert.equal(cizili(K, (e) => e.layer === 'FV-MASA-ARAZIYOK').length, S.holes.ground);
  const Q = PY.runProjectYield(K.s), hepsi = [await pencere(K), rapor(), metraj(K)];
  for (const m of hepsi) { assert.match(m, /KONTROL EDİLEMEDİ/); assert.doesNotMatch(m, /UYGUN —/); }
  assert.equal(Q.res.complete, false); assert.match(yieldIncomplete(Q.res), /EKSİK VERİ/); for (const m of [verimRaporu(Q), verimBolumu(), JSON.stringify(yieldXlsxSheets(Q.res)[0])]) assert.match(m, /EKSİK VERİ/);
});

test('5. boş, eksi ve olanaksız sınır: pencere, rapor, metraj ve bildirimde "uygun" yok', async () => {
  const bak = async (ad, G, T = {}) => {
    const K = saha(DALGA, { G, T }), ham = await pencere(K); K.ed.sel.clear(); K.ed.run('GESYERLES'); await bekle(40); K.$('[data-pvl="place"]').click(); await bekle(2);
    const hepsi = [ham, K.msgs.map((x) => x[0]).join('\n'), rapor(), metraj(K)].join('\n');
    assert.doesNotMatch(hepsi, OLUMLU, ad); return { K, hepsi };
  };
  for (const k of Object.keys(LIMIT)) {
    const { K, hepsi } = await bak(`${k} boş`, { [k]: null }); assert.equal(K.L.last.terrain.state, null, k); assert.match(hepsi, /girilmedi/); assert.match(hepsi, /KONTROL EDİLEMEDİ/);
    for (const v of [-1, 1e9]) { const Z = await bak(`${k} ${v}`, { [k]: v }); assert.equal(Z.K.L.last, null, `${k} ${v}: çizilmez`); assert.ok(Z.K.msgs.some((m) => m[1]), `${k} ${v}: neden bildirilir`); }
  }
  for (const G of [{ legMin: 3, legMax: 2 }, { footF: 2.6, footR: 1 }, { footR: 9 }, { pitchMax: 1 }]) assert.equal((await bak(JSON.stringify(G), G)).K.L.last, null, JSON.stringify(G));
  for (const T of [{ zErr: null }, { zErr: -1 }, { maxEdge: null }, { maxEdge: -5 }, { outK: null }, { outK: -1 }]) await bak(JSON.stringify(T), {}, T);
  // karşı sınama: bütün sınırlar doluyken aynı arama "uygun" bulur
  const K = saha(DALGA); ciz(K); assert.match(rapor(), OLUMLU); assert.match(await pencere(K), OLUMLU);
});

/** Kotu f olan yüzeyin eşyükselti eğrileri, y sabit doğrular boyunca (f yalnız y'ye bağlı) */
const egriler = (kotlar, x0, x1) => (P) => kotlar.map(([y, z]) => { const a = P(x0, y, z), b = P(x1, y, z), m = [1, 2, 3, 4, 5].map((i) => P(x0 + ((x1 - x0) * i) / 6, y, z)); return cizgi([a, ...m, b], { layer: 'KOT', flag: 0, elevation: a[2] }); });
test('6. eşyükselti eğrisi, 5 m aralık: eğim eğimli üçgende değerlendirilir, sırttaki düz üçgende ve ayakta "uygun" yok', () => {
  // güney yamacı %20, sırtta iki 120 m eğrisi arası 30 m
  const kaynak = { ents: egriler([[-25, 105], [0, 110], [25, 115], [50, 120], [80, 120], [105, 115]], -40, 120), rule: { layers: ['KOT'], kinds: ['contour'] }, w: 80, d: 80, T: { maxEdge: 60, zErr: 0.89 }, G: { gvMax: 25, legMax: 6 } };
  const K = saha(null, kaynak), r = ciz(K), tb = r.layout.tables, kodlar = (q) => new Set(q.why.map((x) => x.code));
  const yamac = tb.filter((q) => Math.max(...q.corners.map((p) => p[1] - UTM[1])) < 48), sirt = tb.filter((q) => Math.min(...q.corners.map((p) => p[1] - UTM[1])) > 52);
  assert.ok(yamac.length > 2 && sirt.length > 2);
  for (const q of yamac) { yakin(q.gv, 0.2, 1e-6); assert.ok(!kodlar(q).has('GV') && !kodlar(q).has('GU'), JSON.stringify(q.why)); }
  for (const q of sirt) { yakin(q.gv, 0, 1e-6); for (const k of ['GV', 'GU', 'LEG']) assert.ok(q.why.some((x) => x.code === k && x.state === null), `${k} ${JSON.stringify(q.why)}`); }
  assert.ok(sirt.every((q) => q.state === null)); assert.equal(K.L.last.terrain.state, null); assert.doesNotMatch([rapor(), metraj(K)].join('\n'), /UYGUN —/); assert.match(rapor(), /yalnız eğriden üretilmiş düz üçgen/);
  // 1/5000 haritanın kot hatası (0,89 m) ayak bandından büyükse yamaçta da ayak sonucu verilmez: hiçbir masa uygun değildir
  const boy = Math.max(...yamac[0].legs.map((x) => x.len)); K.L.terrain.legMax = +(boy + 0.5).toFixed(2); ciz(K); assert.equal(K.L.last.terrain.ok, 0); assert.equal(K.L.last.terrain.bad, 0); assert.doesNotMatch([rapor(), metraj(K)].join('\n'), OLUMLU); assert.match(rapor(), /kot belirsizliğinden yakın/);
  // eğim sınırı yamaçta aşılınca sonuç kesindir: uygun değil
  K.L.terrain.gvMax = 15; const z = hesap(K).layout.tables; assert.ok(z.filter((q) => q.gv > 0.19).every((q) => q.state === false && kodlar(q).has('GV')));
});

test('7. dosyadan al, yerleştir, geri al, yinele: her biri tek adım; özet ve arazi kaydı birlikte döner', async () => {
  const K = saha(DALGA, { G: null }); settleSide(K.doc); const adim = () => K.doc.undoStack.length, kayit = () => (K.project.ext.pvterrain?.terrains || []).length, n0 = adim(), k0 = kayit();
  const satir = []; for (let y = -20, i = 1; y <= 60; y += 10) for (let x = -20; x <= 80; x += 10) satir.push(`P${i++} ${(UTM[0] + x).toFixed(3)} ${(UTM[1] + y).toFixed(3)} ${DALGA(x, y).toFixed(3)}`);
  const is = registry.fileImporters.ncn('saha.ncn', new TextEncoder().encode(satir.join('\n')).buffer); await bekle(5);
  const kutucuk = K.$('[data-k="checked"]'); kutucuk.checked = true; kutucuk.fire('change'); K.$('[data-ar="take"]').click(); await bekle(20);
  assert.match(K.metin(), /99 nokta alındı/); assert.equal(adim(), n0 + 1); assert.equal(kayit(), k0 + 1);
  K.dlg.querySelectorAll('button').at(-1).click(); const [T] = await is, noktalar = () => K.doc.order.filter((id) => K.doc.items.get(id).e.layer === T.rule.layers[0]).length; assert.equal(noktalar(), 99);
  K.doc.undo(); assert.deepEqual([adim(), kayit(), noktalar()], [n0, k0, 0]); K.doc.redo(); assert.deepEqual([adim(), kayit(), noktalar()], [n0 + 1, k0 + 1, 99]);
  Object.assign(K.project.ext.pvterrain.terrains.at(-1), { maxEdge: 30, zErr: 0.02 }); Y.setTerrain(K.L, T.id); Object.assign(K.L.terrain, LIMIT); settleSide(K.doc); const ayar = adim() - n0 - 1; // ayarlar kendi adımında
  // dosyadan alınan yüzey, çizimdeki aynı noktalardan kurulan yüzeyle aynı yerleşimi verir (dosyada mm)
  const a = hesap(K).layout; K.L.terrain.id = K.T.id; const b = hesap(K).layout; K.L.terrain.id = T.id; assert.equal(a.modules.length, b.modules.length); yakin(a.pitch.mean, b.pitch.mean, 0.005);
  const n1 = adim(); ciz(K); const ozet = structuredClone(K.L.last), m = cizili(K).length; assert.equal(adim(), n1 + 1); assert.equal(ozet.terrain.name, 'saha');
  K.doc.undo(); assert.equal(adim(), n1); assert.equal(K.L.last, null); assert.equal(cizili(K).length, 0); K.doc.redo(); assert.deepEqual(K.L.last, ozet); assert.equal(cizili(K).length, m); assert.equal(Y.layoutStale(K.L, K.doc), '');
  for (let i = 0; i < ayar + 1; i++) K.doc.undo(); const yok = adim(); K.doc.undo(); assert.deepEqual([yok, adim()], [n0 + 1, n0]); assert.equal(kayit(), k0); assert.ok(!('terrain' in Y.pvlStore().layouts[0]));
  assert.match(Y.computeLayout(Y.setTerrain(structuredClone(K.L), T.id)).layout.errors.join(), /Arazi yüzeyi bulunamadı.*düz zemin hesabı yapılmadı/); // düz hesaba düşülmez
  while (K.doc.redoStack.length) K.doc.redo(); assert.equal(K.L.last.terrain.name, 'saha'); assert.equal(Y.layoutStale(K.L, K.doc), '');
});

test('8. nokta taşınır, eklenir, silinir: yerleşim, metraj, rapor ve verim BAYAT; ad değişince değil', () => {
  const K = saha(DALGA); ciz(K); PY.runProjectYield(K.s); const fp = K.s.lastSummary.fp;
  const eski = () => [!!Y.layoutStale(K.L, K.doc), /GÜNCEL DEĞİL/.test(rapor()), /yerleştirmeden sonra değişti/.test(metraj(K)), PY.yieldStale(fp, K.s), /BAYAT/.test(verimBolumu())], hepsi = (v) => assert.deepEqual(eski(), Array(5).fill(v));
  hepsi(false); K.T.name = 'Yeni ad'; hepsi(false);
  const id = K.kotlar()[30], e = K.doc.items.get(id).e;
  K.doc.commit('taşı', [{ id, before: structuredClone(e), after: { ...e, position: { ...e.position, x: e.position.x + 0.5 } } }]); hepsi(true); K.doc.undo(); hepsi(false);
  K.doc.addEntities('ekle', [nokta(...K.P(33, 17, 103.5))]); hepsi(true); K.doc.undo(); hepsi(false);
  K.doc.commit('sil', [{ id, before: structuredClone(e), after: null }]); hepsi(true); K.doc.undo(); hepsi(false);
});

test('9. DXF ve DWG gidiş-dönüşü: aynı üçgenler, aynı modül sayısı, köşe kotları 1 mm içinde; .vcad arazi kaydıyla 5 KB\'den az büyür', (c) => {
  const K = saha(DALGA); ciz(K); const once = A.terrainState(K.T.id, K.doc, 1).tin, dxf = writeDxf2004(K.doc), dwg = dxfToDwgR2000(dxf), kose = (d) => d.order.map((id) => d.items.get(id).e).filter((e) => e.type === 'POLYLINE3D' && e.layer === 'FV-MASA').flatMap((e) => e.vertices.slice(0, 4));
  for (const [ad, d] of [['DXF', openDxf(dxf)], ['DWG', openBuf(Buffer.from(dwg.bytes || dwg.data || dwg), 'k.dwg')]]) {
    const st = A.terrainState(K.T.id, d, 1); assert.equal(st.state, true, ad); assert.deepEqual([...st.tin.tri], [...once.tri], ad); for (const k of ['X', 'Y', 'Z']) once[k].forEach((v, i) => yakin(st.tin[k][i], v, 1e-3, ad));
    assert.equal(Y.drawnModules(d).get(K.L.id).n, K.L.last.modules, ad); const a = kose(K.doc), b = kose(d); assert.equal(a.length, b.length); a.forEach((p, i) => { for (const k of 'xyz') yakin(b[i][k], p[k], 1e-3, ad); });
  }
  const boy = (o) => encodeVcad(o).length ?? encodeVcad(o).data.length, tam = { v: 1, project: K.project }, yok = structuredClone(tam); delete yok.project.ext.pvterrain; for (const L of yok.project.ext.pvlayout.layouts) { delete L.terrain; delete L.last.terrain; delete L.last.boqSrc.terrain; }
  const artis = JSON.stringify(tam).length - JSON.stringify(yok).length; c.diagnostic(`arazi kaydı ${artis} bayt (JSON)`); assert.ok(artis > 500 && artis < 5120, `${artis}`); assert.ok(boy(tam) - boy(yok) < 5120);
});

test('10. güney yarıküre ayna yerleşim; mm, cm, m çizim; yana eğimli yamaçta adım masa sayısıyla büyümez', (c) => {
  const al = (o, f = DALGA) => { const K = saha(f, { w: 70, d: 50, prm: { nCols: 5, ...o.prm }, ...o, prm: { nCols: 5, ...o.prm } }), r = hesap(K); return { n: r.layout.tables.length, p: r.layout.rows.map((q) => q.pitch), z: r.layout.tables.map((q) => q.cornersZ), kablo: r.cabling.totals.dcCable, K, r }; };
  const kuzey = al({}), guney = al({ don: 180, prm: { lat: -39, azimuth: 0, northDeg: 90 } });
  assert.equal(guney.n, kuzey.n); kuzey.p.forEach((v, i) => { if (v != null) yakin(guney.p[i], v, 1e-3); }); assert.equal(guney.r.layout.terrain.state, true);
  for (const units of [5, 4]) { const b = al({ units }); assert.equal(b.n, kuzey.n); b.p.forEach((v, i) => { if (v != null) yakin(v, kuzey.p[i], 1e-6); }); yakin(b.kablo, kuzey.kablo, 1e-6 * kuzey.kablo); b.z.forEach((q, i) => q.forEach((v, j) => yakin(v, kuzey.z[i][j], 1e-6))); }
  const yan = [4, 20].map((n) => { const K = saha((x) => 100 + 0.05 * x, { w: 6 * n + 4, d: 60, prm: { nCols: 5 }, G: { cont: false } }), r = hesap(K); return { n: Math.max(...r.layout.rows.map((q) => q.tables.length)), p: r.layout.pitch.max }; });
  c.diagnostic(`yana %5: ${yan.map((x) => `${x.n} masa ${x.p.toFixed(3)} m`).join(', ')}`); assert.ok(yan[1].n >= 4 * yan[0].n); yakin(yan[1].p, yan[0].p, 0.05);
});

test('11. girintili sınır, küçük arazi, düşey yüz, yinelenen nokta, kotsuz eğri, yangın geçidi: çökme ve yanlış "uygun" yok', async () => {
  // L biçimli sınır: bütün masalar sınırın içinde
  const ring = [[0, 0], [70, 0], [70, 25], [30, 25], [30, 60], [0, 60]], L1 = saha(DALGA, { w: 70, d: 60, ring }), r = ciz(L1), sb = L1.L.prm.setback;
  for (const q of r.layout.tables) for (const p of q.corners) { const x = p[0] - UTM[0], y = p[1] - UTM[1]; assert.ok(x >= sb - 1e-6 && y >= sb - 1e-6 && ((x <= 70 - sb + 1e-6 && y <= 25 - sb + 1e-6) || (x <= 30 - sb + 1e-6 && y <= 60 - sb + 1e-6)), `${x} ${y}`); }
  assert.ok(r.layout.tables.some((q) => q.corners[0][0] - UTM[0] > 35) && r.layout.tables.some((q) => q.corners[0][1] - UTM[1] > 30)); assert.ok(Math.abs(ringArea(ring)) < 4200);
  // sahadan küçük arazi
  const k = saha(DALGA, { drop: (x, y) => x < 0 || x > 30 || y < 0 || y > 30, T: { maxEdge: 15 } }); ciz(k); assert.equal(k.L.last.terrain.state, null); assert.ok(k.L.last.terrain.holes.ground > 0); assert.doesNotMatch(rapor(), /UYGUN —/);
  // yüz kaynağı: düşey yüz alınmaz ve sayılır; üst üste binen yüz onay bekletir
  const yuz = (P, a, b, c) => { const q = (v) => { const [x, y, z] = P(...v); return { x, y, z }; }; return { type: '3DFACE', layer: 'KOT', colorIndex: 256, corner1: q(a), corner2: q(b), corner3: q(c), corner4: q(c) }; }, Z = (x, y) => [x, y, 100 + 0.04 * y], zemin = (P) => [yuz(P, Z(-20, -20), Z(80, -20), Z(80, 60)), yuz(P, Z(-20, -20), Z(80, 60), Z(-20, 60))], face = { layers: ['KOT'], kinds: ['face'] };
  const v = saha(null, { rule: face, ents: (P) => [...zemin(P), yuz(P, [0, 0, 100], [10, 0, 100], [10, 0, 110])] }), sv = A.terrainState(v.T.id); assert.equal(sv.state, true, sv.reasons.join()); assert.match(sv.warnings.join(), /1 düşey yüz alınmadı/); ciz(v); assert.match(rapor(), /1 düşey yüz alınmadı/);
  const o = saha(null, { rule: face, ents: (P) => [...zemin(P), yuz(P, [0, 0, 101], [40, 0, 101], [0, 30, 101])] }); assert.equal(A.terrainState(o.T.id).state, null); ciz(o); assert.doesNotMatch([rapor(), metraj(o), await pencere(o)].join('\n'), OLUMLU);
  // aynı yerde aynı kot birleşir; farklı kotta karar istenir
  const y1 = saha(DALGA, { ek: [(P) => nokta(...P(10.004, 10, DALGA(10, 10) + 0.004))] }), s1 = A.terrainState(y1.T.id); assert.equal(s1.state, true); assert.equal(s1.issues.dup, 1);
  const y2 = saha(DALGA, { ek: [(P) => nokta(...P(10, 10, DALGA(10, 10) + 0.4))] }); ciz(y2); assert.equal(y2.L.last.terrain.state, null); assert.doesNotMatch([rapor(), await pencere(y2)].join('\n'), OLUMLU);
  y2.T.dupRule = 'mean'; ciz(y2); assert.equal(y2.L.last.terrain.state, true);
  // kotsuz eğri
  const e0 = saha(DALGA, { rule: { layers: ['KOT'], kinds: ['point', 'contour'] }, ek: [(P) => cizgi([P(5, 5), P(50, 5)], { layer: 'KOT', flag: 0, elevation: 0 })] }), se = A.terrainState(e0.T.id); assert.equal(se.state, null); assert.match(se.reasons.join(), /kotu 0 olan 1 nesne/); assert.match(se.warnings.join(), /eşyükselti eğrisinin kotu yok/);
  ciz(e0); assert.doesNotMatch([rapor(), await pencere(e0)].join('\n'), OLUMLU); e0.T.zeroZ = 'skip'; ciz(e0); assert.equal(e0.L.last.terrain.state, true);
  // yangın geçidi iki yönde
  const F = saha(DALGA, { w: 120, d: 90, prm: { nCols: 4, fireRun: 30, fireWidth: 4 } }), q = yerel(hesap(F), F.L.prm), sirali = (l) => l.sort((a, b) => a[0][0] - b[0][0]);
  /** list: her parçanın alt ve üst kenarındaki [baş, son]; geçit iki kenarda da en az 4 m, geçitler arası blok en çok 30 m */
  const blok = (list) => { let bas = list[0].map((e) => e[0]), once = list[0], gecit = 0; for (const b of [...list.slice(1), null]) { const acik = b ? Math.min(...b.map((e, i) => e[0] - once[i][1])) : Infinity; if (acik >= 4 - 1e-6) { once.forEach((e, i) => assert.ok(e[1] - bas[i] <= 30 + 1e-6, `${e[1] - bas[i]}`)); bas = b?.map((e) => e[0]); if (b) gecit++; } once = b; } return gecit; };
  for (const n of new Set(q.map((x) => x.row))) assert.equal(blok(sirali(q.filter((x) => x.row === n).map((x) => [x.alt, x.ust]))), 3, `sıra ${n}`);
  assert.ok(blok(sirali([...new Set(q.map((x) => x.row))].map((n) => { const s = q.filter((x) => x.row === n); return [[Math.min(...s.map((x) => x.v0)), Math.max(...s.map((x) => x.v1))]]; }))) >= 2);
});

test('birim yanlışlığıyla kilometrelerce büyük çıkan sınır: masa dizilmez, neden yazılır; düz ve arazili yerleşimde program kilitlenmez', async () => {
  for (const G of [{}, null]) {
    const K = saha(DALGA, { G }); K.doc.commit('büyüt', [{ id: K.sinir, before: structuredClone(K.doc.items.get(K.sinir).e), after: { ...K.doc.items.get(K.sinir).e, vertices: kutu(60000, 40000).map(([x, y]) => ({ x: x + UTM[0], y: y + UTM[1], bulge: 0 })) } }]);
    K.L.geom = Y.liveGeom(K.L, K.doc); const a = performance.now(), r = Y.computeLayout(K.L); assert.ok(performance.now() - a < 1000); assert.equal(r.layout.ok, false); assert.match(r.layout.errors.join(), /Yerleşim sınırı 2\.400 km²: en çok 10 km²/); assert.equal(Y.placeLayout(K.doc, K.L).ok, false);
  }
  const K = saha(DALGA); K.L.geom.boundary = kutu(3100, 3100).map(([x, y]) => [x + UTM[0], y + UTM[1]]); K.L.geom.src = null; assert.ok(!/en çok 10 km²/.test((Y.computeLayout({ ...K.L, prm: { ...K.L.prm, setback: 1500 } }).layout.errors || []).join())); // 9,6 km² sınırın altındadır
});

test('12. pencere, metraj, hesap ve verim raporu 12 dilde: Türkçe metin, boş yer tutucu ve bozuk sayı kalmaz', async () => {
  const LOC = new URL('../src/locales/', import.meta.url), diller = fs.readdirSync(LOC, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name); assert.equal(diller.length, 12);
  const sorun = [];
  // özel adlar; bağlantı deseninin adı modül yüklenirken çevrilir (programda dil değişince sayfa yeniden açılır)
  const birak = (s) => s.replace(/Büyük Ölçekli Harita ve Harita Bilgileri Üretim Yönetmeliği|mük\.|Etüt|Yılan \(şeritte gidiş-dönüş\)/g, '');
  try {
    for (const l of diller) {
      for (const f of fs.readdirSync(new URL(`${l}/`, LOC))) if (!f.startsWith('_')) addCatalog(l, JSON.parse(fs.readFileSync(new URL(`${l}/${f}`, LOC), 'utf8')));
      setLang(l, { storage: null, persist: false }); setOutLang(l);
      const K = saha(DALGA, { drop: (x) => x > 40, T: { maxEdge: 15 }, G: { stepMax: null, guMax: 6, legMax: 2.2, legClass: 0.25, pad: 4, baseId: 'ar-1', compact: 0.9 }, prm: { nCols: 4 } }); K.design.name = 'A'; K.L.name = 'S'; K.project.ext.pvweather.sets[0].name = 'W'; ciz(K);
      const win = await pencere(K); K.ed.sel.clear(); K.ed.run('GESARAZI'); await bekle(5); const ar = K.metin(); K.dlg.remove(); K.dlg = null; const R = PY.runProjectYield(K.s), all = { win, ar, rapor: rapor(), metraj: metraj(K), verim: verimRaporu(R), bolum: verimBolumu() };
      for (const [ad, x] of Object.entries(all)) { const kalan = [...new Set(birak(x).match(/.{0,40}(?:[ğşıİĞŞ]|undefined|NaN|\{\w+\}).{0,40}/g) || [])]; for (const q of kalan) sorun.push(`${l} ${ad}: ${q}`); assert.ok(x.length > 40, `${l} ${ad}`); }
    }
    assert.deepEqual(sorun, []);
  } finally { setLang('tr', { storage: null, persist: false }); setOutLang(null); }
});

test('yardım sayfasındaki örnek: dosya, sınırlar ve beklenen sayılar programla aynı', async () => {
  const md = fs.readFileSync(new URL('../docs/features/pvterrain.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n'), ornek = md.slice(md.indexOf('## Adım adım örnek'), md.indexOf('## Arazi yüzeyi (GESARAZI)')), dosya = /```text\n([\s\S]*?)```/.exec(ornek)[1];
  const tablo = (ilk) => { const s = ornek.slice(ornek.indexOf(ilk)).split('\n'), o = new Map(); for (const r of s.slice(2)) { if (!r.startsWith('|')) break; const [, a, b] = r.split('|').map((x) => x.trim()); o.set(a, b); } return o; };
  const K = saha(null, { G: null, ents: () => [] }); K.project.ext = {}; // boş çizim, boş proje; yalnız 60 × 40 m dikdörtgen
  assert.match(ornek, /`482000,4420000`, karşı köşe için `@60,40`/); const q = K.doc.items.get(K.sinir).e.vertices; assert.deepEqual([q[0].x, q[0].y, q[2].x, q[2].y], [482000, 4420000, 482060, 4420040]);
  const is = registry.fileImporters.ncn('ornek-arazi.ncn', new TextEncoder().encode(dosya).buffer); await bekle(5);
  const kutucuk = K.$('[data-k="checked"]'); kutucuk.checked = true; kutucuk.fire('change'); K.$('[data-ar="take"]').click(); await bekle(20);
  const durum = () => K.$('[data-ar="state"]').textContent, yaz = (k, v) => { const e = K.$(`[data-k="${k}"]`); assert.ok(e, k); e.value = v; e.fire('input'); e.fire('change'); };
  assert.ok(ornek.includes(`"${durum()}"`), durum()); K.$('[data-ar="suggest"]').click(); assert.match(ornek, /"Kot belirsizliği" alanına 0,03/); yaz('zErr', '0.03'); assert.equal(durum(), 'ARAZİ HAZIR');
  assert.match(K.$('[data-ar="stats"]').textContent, /^30 nokta · 40 üçgen · 8\.000 m² · kot 97,62 … 105,51 m$/); assert.match(ornek, /30 nokta, 40 üçgen, 8\.000 m², kot 97,62 … 105,51 m/);
  K.dlg.querySelectorAll('button').at(-1).click(); const [T] = await is; assert.equal(T.name, 'ornek-arazi');
  await loadGeneric({ pv: async () => JSON.parse(fs.readFileSync(new URL('../data/catalog/generic/pv-ornek.json', import.meta.url), 'utf8')) });
  // STRING adımı: tablo pencerenin alanlarına yazılır, toplam satırı sayfadakiyle aynıdır
  K.ed.run('STRING'); await bekle(5); const D = tablo('| STRING alanı | Örnek değer |'), DALAN = { 'FV modülü': 'module', Evirici: 'inverter', 'En düşük ortam sıcaklığı [°C]': 'Tmin', 'En yüksek ortam sıcaklığı [°C]': 'TambMax', 'Seri modül Ns': 'ns', 'MPPT başına paralel string Np': 'np', 'Kullanılan MPPT (en çok 4)': 'mpptsUsed', 'Evirici sayısı': 'nInv' };
  assert.deepEqual([...D.keys()], Object.keys(DALAN));
  for (const [ad, k] of Object.entries(DALAN)) {
    assert.ok(K.metin().includes(ad), ad); const e = K.$(`[data-k="${k}"]`);
    if (e.tagName !== 'SELECT') { yaz(k, D.get(ad).replace(',', '.').replace('−', '-')); continue; }
    const o = e.querySelectorAll('option').find((x) => x.textContent.includes(D.get(ad))); assert.ok(o, ad); e.value = o.getAttribute('value'); e.fire('change');
  }
  await bekle(5); const st = K.$('[data-pv="result"]').textContent.replace(/(\d)\.(\d\d) k/g, '$1,$2 k'); // sahte fmt nokta yazar
  assert.match(st, /Tasarım uygunHücre/); assert.ok(st.includes(`Toplam: ${/toplam satırı "(.*?)"/.exec(ornek)[1]}`), st); K.dlg.remove(); K.dlg = null;
  K.ed.sel.clear(); K.ed.sel.add(K.sinir); K.ed.run('GESYERLES'); await bekle(50); const sonuc = () => K.$('[data-pvl="terrain-state"]').textContent.replace('Arazi sonucu: ', ''), alan = () => K.$('[data-pvl="result"]').textContent;
  const duz = Y.computeLayout(Y.pvlStore().layouts[0]).layout.pitch.pitch.toFixed(2).replace('.', ',');
  yaz('terrainId', T.id); await bekle(50); assert.ok(ornek.includes(`"${sonuc()}"`), sonuc());
  const G = tablo('| Alan | Örnek değer |'), ALAN = { 'Sıra ekseni eğimi en çok [°]': ['tauMax'], 'Sıra boyunca zemin eğimi en çok [%]': ['guMax'], 'Arkaya doğru zemin eğimi en çok [%]': ['gvMax'], 'Alt kenar açıklığı en az [m]': ['cMin'], 'Ön / arka ayak yeri, alt kenardan yatay [m]': ['footF', 'footR'], 'Ayak üst boyu en az / en çok [m]': ['legMin', 'legMax'], 'Masalar arası basamak en çok [m]': ['stepMax'], 'Masalar arası kırılma en çok [°]': ['kinkMax'] };
  assert.deepEqual([...G.keys()], Object.keys(ALAN)); for (const [ad, ks] of Object.entries(ALAN)) { assert.ok(K.metin().includes(ad), ad); G.get(ad).split(' / ').forEach((v, i) => yaz(ks[i], v.replace(',', '.'))); }
  await bekle(400); const B = tablo('| Satır | Beklenen |'), m = alan();
  assert.equal(sonuc(), B.get('Arazi sonucu')); assert.ok(m.startsWith(B.get('Modül, masa, sıra')), m.slice(0, 80)); assert.equal(B.get('Sıra adımı'), `6,12 m (aynı yerleşim düz zeminde ${duz} m)`); assert.match(m, /Sıra adımı 6,12 … 6,12 m/);
  const [e, a] = B.get('Masa eğimi ve azimutu').split(' ve '); assert.ok(m.includes(`Masa eğimi ${e}, azimut ${a}`), m); assert.ok(m.includes(`Ayak üst boyu ${B.get('Ayak üst boyu')}`), m);
  yaz('legMax', '1.7'); await bekle(400); assert.ok(ornek.includes(`"${sonuc()}"`), sonuc()); assert.match(alan(), /6 masa: ayak boyu sınır dışında/); assert.match(alan(), /6 masa: ayak boyu sınıra kot belirsizliğinden yakın/);
  yaz('legMax', '3.5'); await bekle(400); const n = K.doc.undoStack.length; K.$('[data-pvl="place"]').click(); await bekle(5); assert.equal(K.doc.undoStack.length, n + 1); const L = Y.pvlStore().layouts[0]; assert.equal(L.last.modules, 576); assert.equal(Y.layoutStale(L, K.doc), '');
  K.dlg?.remove(); K.dlg = null;
  K.ed.run('GESDC'); await bekle(5); const dc = () => K.$('[data-pve="result"]').textContent, al = K.$('[data-pve="run-take"]');
  assert.match(dc(), /UYGUN DEĞİL.*ayarda 30 m, çizimdeki en uzun string hattı 47,4 m/); assert.ok(ornek.includes(`**${al.textContent}**`), al.textContent);
  K.project.ext.pvweather = { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: iklim(), horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } };
  const s = PY.yieldStore(); s.planeFrom = 'layout'; s.losses.shadingOn = true; let R = PY.runProjectYield(s).res;
  assert.equal(R.complete, false); assert.match(R.missing.join(), /DC kablo kaybı/); assert.match(R.warnings.join('\n'), /boyu 30,0 m, çizimdeki en uzun string hattı 47,4 m/); // boy alınmadan
  al.click(); await bekle(5); assert.match(dc(), /Uygun \(uyarılarla\).*1×6 mm² · ΔU %0[.,]92/); assert.doesNotMatch(dc(), /✗/); assert.match(ornek, /6 mm², gerilim düşümü %0,92/); K.dlg.remove(); K.dlg = null;
  R = PY.runProjectYield(s).res; assert.equal(R.complete, true, R.missing.join()); assert.deepEqual(R.warnings, []);
  assert.deepEqual([R.sizes.Pstc_W, R.sizes.Pac_W, +R.sizes.dcac.toFixed(2)], [230400, 200000, 1.15]); assert.match(ornek, /230,4 kWp \/ 200 kW, DC\/AC 1,15/);
});

const mesajlar = (K) => evaluate(createContext({ list: [], project: K.project, doc: K.doc })).findings.filter((f) => /^GES[YV]\./.test(f.code) && f.code !== 'GESY.FARK' /* küçük deneme tasarımı bütün modülleri istemez */).map((f) => ({ ...f, n: f.refs.ents.length }));
const kurulu = (f, o) => { const K = saha(f, { np: 1, ...o }); K.L.module.sample = false; return K; };
test('MESAJLAR arazili yerleşimin kararını penceredeki sayı ve nedenlerle yazar, masaları seçer', () => {
  // batı yarısı düz, doğu yarısı sıra boyunca %10: sınır %5
  const f = (x) => 100 + 0.1 * Math.max(0, x - 30), G = { guMax: 5, cont: false };
  let K = kurulu(f, { G }); ciz(K); let S = K.L.last.terrain, m = mesajlar(K);
  assert.ok(S.bad > 0 && S.ok > 0 && S.state === false, JSON.stringify(S.why));
  const kotu = m.filter((x) => x.severity === 'error'); assert.equal(kotu.length, 1); assert.equal(kotu[0].code, 'GESY.ARAZI'); assert.equal(kotu[0].n, S.bad); assert.equal(kotu[0].refs.uids.length, S.bad);
  assert.ok(kotu[0].message.startsWith(`Saha: UYGUN DEĞİL — ${S.ok} masa uygun, ${S.bad} uygun değil, ${S.unknown} kontrol edilemedi; `), kotu[0].message); assert.match(kotu[0].message, new RegExp(`${S.why.GU} masa: sıra boyunca zemin eğimi sınırı aşıyor`));
  // sınır girilmedi: hiçbir masa denetlenemez
  K = kurulu(f, { G: { ...G, guMax: null, legMax: null } }); ciz(K); S = K.L.last.terrain; m = mesajlar(K);
  assert.equal(S.state, null); assert.deepEqual(m.map((x) => [x.code, x.severity, x.n]), [['GESY.ARAZI', 'unchecked', S.unknown]]); assert.match(m[0].message, /KONTROL EDİLEMEDİ.*sıra boyunca zemin eğimi: sınır girilmedi/);
  // uygun yerleşim, yerleştirilmemiş kayıt ve düz zemin: bulgu yok
  K = kurulu(() => 100, { G: { cont: false } }); assert.deepEqual(mesajlar(K), []); ciz(K); assert.equal(K.L.last.terrain.state, true); assert.deepEqual(mesajlar(K), []);
  K = kurulu(() => 100, { G: null }); ciz(K); assert.deepEqual(mesajlar(K), []);
  // düz yerleşimde de örnek modül ölçüsü ve kurulmayan string "tüm kurallar sağlanıyor" dedirtmez; rapor aynı metni yazar
  K.L.module.sample = true; m = mesajlar(K); assert.deepEqual(m.map((x) => [x.code, x.severity]), [['GESY.EKSIK', 'unchecked']]); assert.match(m[0].message, /Saha: modül ölçüleri örnek değerdir/);
  const ctx = { issues: [], findings: [] }; satirlar((D) => Y.reportSection(D, ctx)); assert.match(JSON.stringify(ctx), /modül ölçüleri örnek değerdir/);
});

test('MESAJLAR eksik veriyle hesaplanmış yıllık verimi kesin saymaz', () => {
  const K = kurulu(() => 100, { G: null }); ciz(K); PY.runProjectYield(K.s); assert.deepEqual(mesajlar(K), []);
  K.s.losses.dcFromElec = true; const L = K.L.last.strings.longest; assert.ok(L > 35, `${L}`); // GESDC boyu 30 m
  const R = PY.runProjectYield(K.s).res; assert.equal(R.complete, false); assert.match(R.warnings.join('\n'), /GESDC'de string kablosu boyu 30,0 m, çizimdeki en uzun string hattı/);
  const m = mesajlar(K); assert.deepEqual(m.map((x) => [x.code, x.severity]), [['GESV.EKSIK', 'unchecked']]); assert.match(m[0].message, /yıllık verim kesin değil; eksik: DC kablo kaybı \(GESDC\)/);
  elecCfg(K.design.id).string.L = Math.ceil(L); assert.equal(PY.runProjectYield(K.s).res.complete, true); assert.deepEqual(mesajlar(K), []);
});

test('GESVERIM: hesap başlayamazsa nedeni görünür alana kaydırılır', async () => {
  const K = kurulu(() => 100, { G: null }), eski = El.prototype.scrollIntoView, nereye = [];
  K.project.ext.pvstrings.designs = []; El.prototype.scrollIntoView = function () { nereye.push(this); };
  try { K.ed.run('GESVERIM'); K.$('[data-act="run"]').click(); await bekle(40); assert.match(K.$('[data-pvy="error"]').textContent, /^STRING tasarımı yok/); assert.equal(nereye.at(-1), K.$('[data-pvy="result"]')); } finally { if (eski) El.prototype.scrollIntoView = eski; else delete El.prototype.scrollIntoView; K.dlg.remove(); }
});

test('12. metinler 12 dilde tam; yardım dizini arazi sayfasını bulur', () => {
  const r = spawnSync(process.execPath, ['tools/i18n-extract.mjs', '--check'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 }), n = r.stdout.match(/^\s*eksik: \d+/gm) || [];
  assert.equal(r.status, 0); assert.equal(n.length, 12); assert.ok(n.every((x) => /eksik: 0$/.test(x)), n.join());
  const D = JSON.parse(fs.readFileSync(new URL('../src/agent/help-index.json', import.meta.url), 'utf8')), ham = JSON.stringify(D); for (const x of ['pvterrain', 'GESARAZI', 'ARAZIOKU', 'ARAZIBOY']) assert.ok(ham.includes(x), x);
});
