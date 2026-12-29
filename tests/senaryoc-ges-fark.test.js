// Aynı GES'in STRING / GESDC ve GESYERLES / GESVERIM kayıtlarında iki farklı değer hiçbir çıktıda sessiz kalmaz (gpt-rc8_senaryo 5);
// yerleştirdikten sonra silinen, taşınan çıktı "güncel" görünmez (7). Modül, evirici ve iklim KURGUSALDIR.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cizim } from './_senaryo.js';
import { setHost, getHost } from '../src/ext-api.js';
import { projectBoq } from '../src/boq.js';
import { evaluate, createContext } from '../src/rules.js';
import { newLayout, linkDesign, placeLayout, computeLayout, geomFromEntities, resolveDesign, layoutStale, reportSection as layoutReport } from '../src/ext/pvlayout.js';
import { newDesign, assignRecord, reportSection as stringReport } from '../src/ext/pvstrings.js';
import { elecCfg, elecResult, buildTrReport, reportSection as elecReport } from '../src/ext/pvelec.js';
import { yieldStore, runProjectYield, reportSection as yieldReport, savedYieldState } from '../src/ext/pvyield.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { CadDocument } from '../src/document.js';
import { drawnStringRun } from '../src/pv/elecdesign.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { commitImport, S as CAT } from '../src/ext/catalog.js';

const cl = (o) => JSON.parse(JSON.stringify(o));
const gen = JSON.parse(readFileSync(new URL('../data/catalog/generic/pv-ornek.json', import.meta.url), 'utf8')).items;
const kayit = (id, base, pv = {}) => { const r = cl(gen.find((g) => g.id === base)); Object.assign(r, { id, description: id, source: { type: 'user', ref: 'kurgusal' } }); Object.assign(r.pv, pv); if (pv.Vdc_max_V) delete r.pv.effCurve; return r; };
const KATALOG = [
  kayit('mod-a', 'gen-pv-mod-ornek-550'), // 550 W, 2,278 × 1,134 m
  kayit('inv-250', 'gen-pv-inv-ornek-50k', { Vdc_max_V: 1500, Vmppt_min_V: 500, Vmppt_max_V: 1500, Vstart_V: 550, nMppt: 12, inputsPerMppt: 2, Imax_mppt_A: 40, Isc_max_mppt_A: 60, Pdc_max_W: 375000, Pac_nom_W: 250000, Pac_max_W: 250000, Vac_V: 800, Iac_max_A: 181 }),
];
class Rapor { constructor() { this.o = []; } heading(x) { this.o.push(x); } kv(r) { for (const x of r) this.o.push(x.join(': ')); } para(x) { this.o.push(x); } table(c, r) { for (const x of r) this.o.push((x.cells || x).join(' | ')); } }
const rapor = (fn) => { const D = new Rapor(); fn(D); return D.o.join('\n'); };
function iklim() {
  const lat = 39, lon = 32.5, tz = 3, n = 8760, t = new Float64Array(n), ghi = new Float64Array(n), tAir = new Float64Array(n).fill(15), ws = new Float64Array(n).fill(2);
  for (let i = 0; i < n; i++) { t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000; const cz = Math.cos((sunPosition(t[i], lat, lon).zenith * Math.PI) / 180); ghi[i] = cz > 0 ? 900 * cz : 0; }
  return packWeather({ source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t, ghi, dni: new Float64Array(n).fill(NaN), dhi: new Float64Array(n).fill(NaN), tAir, ws, warnings: [] });
}
const W0 = iklim();
let sonHost;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } });
after(() => { if (sonHost) setHost(sonHost); });

/** 520 modül: 20 string × 26, tek 250 kW evirici (10 MPPT × 2); 20 masa (13 × 2) */
function santral() {
  const W = cizim(), doc = W.doc; doc.units = 6;
  const P = { list: [], cur: 0, source: null, ext: { pvweather: { v: 1, sets: [{ id: 'iv-1', name: 'Yıl', data: W0, horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } } } };
  setHost({ ...getHost(), project: () => P, saveProject() {}, unitMm: () => 1000, fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)) });
  commitImport(cl(KATALOG), 'project', 'replace');
  W.go('PLINE', '0,0', '78,0', '78,46', '0,46', 'c');
  const d = newDesign('Saha'); assignRecord(d, CAT.store.get('mod-a')); assignRecord(d, CAT.store.get('inv-250'));
  d.site = { Tmin: -15, TambMax: 40, G: 1000 }; d.config = { ns: 26, np: 2, mpptsUsed: 10, nInv: 1 }; d.report = true;
  const L = newLayout(geomFromEntities([W.last('LWPOLYLINE')], doc.blocks), 'Yer'); linkDesign(L, d);
  Object.assign(L.prm, { nCols: 13, nRows: 2, setback: 1, pitchMode: 'manual', pitch: 9, fillPartial: false }); L.targets = [[70, 23]]; L.report = true;
  const r = placeLayout(doc, L); assert.ok(r.ok, r.errors?.join()); assert.equal(r.res.layout.totals.modules, 520);
  const c = elecCfg(d.id); c.report = true; c.string.L = Math.ceil(L.last.strings.longest);
  const s = yieldStore(); s.designId = d.id;
  return { W, doc, P, d, L, s };
}
const mesaj = ({ doc, P }) => evaluate(createContext({ list: P.list, project: P, doc })).findings.filter((f) => f.code === 'GESY.FARK').map((f) => f.message);
/** Her çıktının metni: hangisi farkı söylüyor */
async function ciktilar(S) {
  const r = runProjectYield(S.s), { model } = await buildTrReport(S.d);
  return { yerlesim: rapor(layoutReport), string: rapor(stringReport), gesdc: rapor(elecReport), gesrapor: model.warnings.join('\n'), metraj: projectBoq([], S.doc).notes.join('\n'), mesajlar: mesaj(S).join('\n'), verim: r.res.warnings.join('\n'), verimRaporu: rapor(yieldReport) };
}
const hepsi = async (S, re) => { for (const [k, v] of Object.entries(await ciktilar(S))) assert.match(v, re, k); };
const hicbiri = async (S, re) => { for (const [k, v] of Object.entries(await ciktilar(S))) assert.doesNotMatch(v, re, k); };

test('5: yerleşimde elle değişen modül gücü (600 W) bağlı STRING tasarımından (550 W) farklıyken hiçbir çıktı susmaz', async () => {
  const S = santral(), { doc, W, L, d } = S, fark = /600 W.*550 W/;
  await hicbiri(S, /550 W\)? ?(bağlı|farklı)|farklı bırakıldı|çizimdeki yerleşim/); assert.deepEqual(mesaj(S), []);
  assert.equal(L.last.kWp, 286); runProjectYield(S.s); assert.equal(savedYieldState(S.s), null);
  L.module.Pmax_W = 600; placeLayout(doc, L); assert.equal(L.last.kWp, 312);
  assert.equal(savedYieldState(S.s)?.severity, 'warning', 'önceki verim özeti güncel sayılmaz');
  assert.match(computeLayout(L).layout.notes.join('\n'), fark);
  await hepsi(S, fark);
  assert.equal(S.s.lastSummary.complete, false, 'hangi modülün kurulacağı seçilmedi: verim tamam sayılmaz');
  const k = elecResult(d).checks.find((x) => x.code === 'PVE.LAYOUT'); assert.equal(k.ok, null); assert.notEqual(elecResult(d).ok, true);
  // yerleştirme geri alınır / yinelenir: kayıttaki 600 W durduğu sürece fark yazılır
  placeLayout(doc, L); W.go('U'); W.go('U'); assert.equal(L.last.kWp, 286); for (const say of [stringReport, elecReport, layoutReport]) assert.match(rapor(say), fark);
  W.go('REDO'); assert.equal(L.last.kWp, 312); for (const say of [stringReport, elecReport, layoutReport]) assert.match(rapor(say), fark);
  await hepsi(S, fark);
  // yerleşimdeki korunur: karar kesinleşir ama iki değer çıktılarda yazılı kalır
  resolveDesign(L, false); await hepsi(S, /600 W.*550 W/);
  assert.equal(S.s.lastSummary.complete, true); assert.equal(elecResult(d).checks.find((x) => x.code === 'PVE.LAYOUT').ok, false);
  L.module.Pmax_W = 610; assert.equal(elecResult(d).checks.find((x) => x.code === 'PVE.LAYOUT').ok, null, 'değer yine değişince karar düşer');
  // tasarımınki alınır ve yeniden yerleştirilir: fark kalmaz
  resolveDesign(L, true); placeLayout(doc, L); assert.equal(L.last.kWp, 286);
  await hicbiri(S, /600 W|610 W/); assert.deepEqual(mesaj(S), []); assert.ok(!elecResult(d).checks.some((x) => x.code === 'PVE.LAYOUT'));
});

test('5: STRING tasarımında değişen modül gücü ve string düzeni, yeniden yerleştirilene dek her çıktıda yazılır', async () => {
  const S = santral(), { doc, d, L } = S;
  d.module.Pmax_W = 600; await hepsi(S, /550 W.*600 W/);
  placeLayout(doc, L); await hicbiri(S, /550 W/);
  d.config.nInv = 2; await hepsi(S, /520 modül.*1040 modül/); assert.equal(elecResult(d).checks.find((x) => x.code === 'PVE.LAYOUT').ok, false);
});

test('5: elle girilen modül ölçüsü katalogdakinden farklıysa yazılır; elektrik sonucunu belirsiz yapmaz', async () => {
  const S = santral(), { doc, d, L } = S;
  Object.assign(L.module, { width: 1.1, dimsFrom: 'user' }); placeLayout(doc, L);
  await hepsi(S, /2,278 × 1,1 m.*2,278 × 1,134 m/); assert.equal(S.s.lastSummary.complete, true);
  resolveDesign(L, false); await hepsi(S, /farklı bırakıldı/); assert.equal(d.module.Pmax_W, 550);
});

test('5: verim, bağlı olmayan yerleşimin ya da elle yazılan gücün farkını söyler', () => {
  const S = santral(), { L, s } = S; L.strings.source = 'manual'; s.planeFrom = 'layout'; s.layoutId = L.id;
  const uy = () => runProjectYield(s).res.warnings.filter((w) => /kWp \(520 modül\)/.test(w));
  assert.deepEqual(uy(), []); // 520 × 550 W = 286 kWp, tasarım da
  L.module.Pmax_W = 600; assert.match(uy()[0], /312,00 kWp.*286,00 kWp/);
  L.module.Pmax_W = 550; s.source = 'simple'; Object.assign(s.simple, { Pdc_kWp: 300, Pac_kW: 250 }); assert.match(uy()[0], /286,00 kWp.*300,00 kWp/);
  s.simple.Pdc_kWp = 286; assert.deepEqual(uy(), []);
});

// ---------------- 7: yerleştirdikten sonra çizimde değişen çıktı ----------------
const degisti = /yerleştirmeden sonra değişti/;
const katman = (doc, ad) => doc.order.filter((id) => doc.items.get(id).e.layer === ad);
const sil = (S, ids) => S.doc.commit('SİL', ids.map((id) => ({ id, before: cl(S.doc.items.get(id).e), after: null })));
const kaydir = (S, ids, dx, kopya) => S.doc.commit('TAŞI', ids.map((id, i) => {
  const e = cl(S.doc.items.get(id).e), a = cl(e);
  for (const p of a.vertices || [a.insertionPoint, a.startPoint, a.endPoint].filter(Boolean)) p.x += dx;
  if (kopya) delete a.uid;
  return kopya ? { id: 900000 + i, before: null, after: a } : { id, before: e, after: a };
}));
const bayat = ({ doc, P }) => evaluate(createContext({ list: P.list, project: P, doc })).findings.filter((f) => f.code === 'GESY.BAYAT').map((f) => f.message).join();

test('7: silinen kablo hatları: GESDC eski hattı önermez, bütün çıktılar uyarır; Geri Al / Yinele izlenir', async () => {
  const S = santral(), { doc, W, d, P } = S, uzun = drawnStringRun(P, d.id);
  assert.ok(uzun > 0); assert.equal(layoutStale(S.L), ''); await hicbiri(S, degisti); assert.equal(bayat(S), '');
  const kablo = katman(doc, 'FV-KABLO'); assert.equal(kablo.length, 40);
  sil(S, kablo);
  assert.equal(drawnStringRun(P, d.id), null, 'silinmiş hattın boyu çizimden alınmaz');
  assert.notEqual(elecResult(d).ok, true);
  const C = await ciktilar(S); C.mesajlar = bayat(S);
  for (const [k, v] of Object.entries(C)) { assert.match(v, degisti, k); assert.match(v, /kablo hattı: çizimde 0, yerleştirmede 40/, k); }
  assert.equal(C.metraj.match(/yerleştirmede 40/g).length, 1, 'metrajda bir kez');
  placeLayout(doc, S.L); sil(S, katman(doc, 'FV-KABLO')); // verim hesabı kendi adımıdır, Yinele'yi temizler: silme ondan sonra yinelenir
  W.go('U'); assert.equal(drawnStringRun(P, d.id), uzun); assert.equal(layoutStale(S.L), '');
  W.go('REDO'); assert.equal(drawnStringRun(P, d.id), null); assert.match(layoutStale(S.L), degisti);
  W.go('U'); await hicbiri(S, degisti);
  placeLayout(doc, S.L); assert.equal(drawnStringRun(P, d.id), uzun); assert.equal(layoutStale(S.L), '');
});

test('7: modüller parselin dışına, tek modül 1 cm taşınınca; kopya; dondurulan katman ve silinen yazı değişiklik değildir', async () => {
  const S = santral(), { doc, W, L, s } = S, mod = katman(doc, 'FV-MODUL');
  runProjectYield(s); assert.equal(savedYieldState(s), null);
  kaydir(S, mod, 100); assert.match(layoutStale(L), /modül: yeri ya da biçimi değişmiş/); assert.equal(savedYieldState(s)?.severity, 'warning');
  assert.match(runProjectYield(s).res.warnings.join(), degisti); W.go('U'); assert.equal(layoutStale(L), '');
  kaydir(S, [mod[7]], 0.01); assert.match(layoutStale(L), degisti); W.go('U');
  // ağırlık merkezi aynı kalan karşılıklı taşıma da görülür
  const a = cl(doc.items.get(mod[0]).e), b = cl(doc.items.get(mod[300]).e), A = cl(a), B = cl(b); A.insertionPoint.x += 0.5; B.insertionPoint.x -= 0.5;
  doc.commit('x', [{ id: mod[0], before: a, after: A }, { id: mod[300], before: b, after: B }]); assert.match(layoutStale(L), degisti); W.go('U');
  // yalnız masa çizgisi silinirse kablo boyları geçerli kalır
  sil(S, katman(doc, 'FV-MASA').slice(0, 1)); assert.match(layoutStale(L), /masa: çizimde 19, yerleştirmede 20/); assert.ok(drawnStringRun(S.P, S.d.id) > 0); W.go('U');
  kaydir(S, doc.order.filter((id) => doc.items.get(id).e.pvLayout), 200, true); assert.match(layoutStale(L), /modül: çizimde 1040, yerleştirmede 520.*kopya olabilir/); W.go('U');
  sil(S, doc.order.filter((id) => doc.items.get(id).e.type === 'TEXT')); assert.equal(layoutStale(L), '');
  for (const ad of ['FV-MODUL', 'FV-KABLO']) Object.assign(doc.layers.get(ad), { frozen: true, visible: false }); assert.equal(layoutStale(L), '');
  sil(S, doc.order.filter((id) => doc.items.get(id).e.pvLayout == null)); assert.match(layoutStale(L), /çatı sınırı/); assert.equal(drawnStringRun(S.P, S.d.id), null);
});

test('7: özeti olmayan eski kayıt nedensiz eskimez, kesin bilinen değişiklik yine görülür; .vcad sonrası da bilinir', () => {
  const S = santral(), { doc, W, L } = S; const out = S.P.ext.pvlayout.out; assert.ok(out[L.id].m);
  const { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: S.P })).data), D2 = new CadDocument(); D2.loadNative(obj, 'x.vcad');
  assert.equal(layoutStale(L, D2), '');
  assert.ok(JSON.stringify(out[L.id]).length < 900, 'özet nesne sayısıyla büyümez');
  delete S.P.ext.pvlayout.out; assert.equal(layoutStale(L), '');
  kaydir(S, [katman(doc, 'FV-MODUL')[3]], 0.01); assert.equal(layoutStale(L), '', 'eski kayıtta küçük kayma bilinemez'); W.go('U');
  kaydir(S, katman(doc, 'FV-MODUL'), 100); assert.match(layoutStale(L), degisti); W.go('U');
  sil(S, katman(doc, 'FV-KABLO')); assert.match(layoutStale(L), /çizimde 0, yerleştirmede 40/); W.go('U');
  sil(S, katman(doc, 'FV-MODUL').slice(0, 1)); assert.match(layoutStale(L), /çizimde 519/);
});

test('7: tasarıma bağlı olmayan yerleşimin düzlemini kullanan verim de uyarır', () => {
  const S = santral(), { L, s, doc } = S; L.strings.source = 'manual'; placeLayout(doc, L); s.planeFrom = 'layout'; s.layoutId = L.id;
  assert.ok(!degisti.test(runProjectYield(s).res.warnings.join())); assert.equal(savedYieldState(s), null);
  kaydir(S, katman(doc, 'FV-MODUL'), 100); assert.equal(savedYieldState(s)?.severity, 'warning');
  assert.match(runProjectYield(s).res.warnings.join(), degisti);
});
