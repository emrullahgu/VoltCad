// Uçtan uca arazi tipi 5 MW FV santrali: batı alanı (550 W modül, 10 × 250 kW dizi eviricisi), doğu alanı (600 W modül, 2,5 MW merkezi
// evirici). Proje gerçek modüllerle adım adım kurulur, sonra gerçek projelerdeki gibi değiştirilir; aynı değeri gösteren yerler
// (yerleşim, STRING, GESDC, metraj, maliyet, verim, rapor, tek hat) her değişiklikten sonra karşılaştırılır.
// Beklenen sayılar program modülleri kullanılmadan buradaki el bağıntılarıyla bulunur. Modül, evirici ve iklim KURGUSALDIR.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities, computeCost, defaultState } from '../src/boqcost.js';
import { newLayout, linkDesign, placeLayout, computeLayout, geomFromEntities, pvBoq, reportSection as layoutReport } from '../src/ext/pvlayout.js';
import { newDesign, assignRecord, designResult, pvStore } from '../src/ext/pvstrings.js';
import { elecCfg, elecResult, placeSld, sldStale, buildTrReport, reportSection as elecReport } from '../src/ext/pvelec.js';
import { yieldStore, buildInputs, runProjectYield, reportSection as yieldReport } from '../src/ext/pvyield.js';
import { packWeather } from '../src/pv/weather.js';
import { sunPosition } from '../src/pv/sun.js';
import { computeGridConn } from '../src/ext/gridconn.js';
import { newPanel } from '../src/panel.js';
import { electricalReport } from '../src/elreport.js';
import { commCfg, commData } from '../src/ext/pvcomm.js';
import { commitImport, S as CAT } from '../src/ext/catalog.js';
import { sldDrift } from '../src/pv/sld.js';
import { elecFindings } from '../src/rules/pv-protection.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const cl = (o) => JSON.parse(JSON.stringify(o));
const gen = JSON.parse(readFileSync(new URL('../data/catalog/generic/pv-ornek.json', import.meta.url), 'utf8')).items;
const kayit = (id, base, pv = {}, mech = {}) => { const r = cl(gen.find((g) => g.id === base)); Object.assign(r, { id, description: id, source: { type: 'user', ref: 'kurgusal' } }); Object.assign(r.pv, pv); if (r.mech) Object.assign(r.mech, mech); if (pv.Vdc_max_V) delete r.pv.effCurve; return r; };
const KATALOG = [
  kayit('mod-a', 'gen-pv-mod-ornek-550'), // Voc 49,8 V, βVoc −0,28 %/K, 2,278 × 1,134 m
  kayit('mod-b', 'gen-pv-mod-ornek-550', { Pmax_W: 600, Voc_V: 41.7, Isc_A: 18.4, Vmp_V: 34.6, Imp_A: 17.34, cellsSeries: 60, ImaxOCPR_A: 35 }, { W: 1303, H: 2172 }),
  kayit('inv-250', 'gen-pv-inv-ornek-50k', { Vdc_max_V: 1500, Vmppt_min_V: 500, Vmppt_max_V: 1500, Vstart_V: 550, nMppt: 12, inputsPerMppt: 2, Imax_mppt_A: 40, Isc_max_mppt_A: 60, Pdc_max_W: 375000, Pac_nom_W: 250000, Pac_max_W: 250000, Vac_V: 800, Iac_max_A: 181 }),
  kayit('inv-200', 'gen-pv-inv-ornek-50k', { Vdc_max_V: 1500, Vmppt_min_V: 500, Vmppt_max_V: 1500, Vstart_V: 550, nMppt: 10, inputsPerMppt: 2, Imax_mppt_A: 40, Isc_max_mppt_A: 60, Pdc_max_W: 300000, Pac_nom_W: 200000, Pac_max_W: 200000, Vac_V: 800, Iac_max_A: 145 }),
  kayit('inv-2500', 'gen-pv-inv-ornek-50k', { Vdc_max_V: 1500, Vmppt_min_V: 800, Vmppt_max_V: 1400, Vstart_V: 850, nMppt: 1, inputsPerMppt: 200, Imax_mppt_A: 3200, Isc_max_mppt_A: 6400, Pdc_max_W: 3500000, Pac_nom_W: 2500000, Pac_max_W: 2500000, Vac_V: 690, Iac_max_A: 2100 }),
];
const OX = 486250, OY = 4420811; // UTM benzeri saha koordinatı

/** PDF yerine satırları toplayan rapor alıcısı */
class Rapor { constructor() { this.o = []; } heading(x) { this.o.push(x); } kv(r) { for (const x of r) this.o.push(x.join(': ')); } para(x) { this.o.push(x); } table(c, r) { for (const x of r) this.o.push((x.cells || x).join(' | ')); } }
const rapor = (fn, ctx) => { const D = new Rapor(); fn(D, ctx); return D.o.join('\n'); };

let sonHost;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } });
after(() => { if (sonHost) setHost(sonHost); });

/** Santral: iki sınır komutla çizilir, iki tasarım ve iki yerleşim kurulur, çizime işlenir */
function santral() {
  const W = cizim(), doc = W.doc; doc.units = 6;
  const P = { list: [], cur: 0, source: null, ext: {} };
  setHost({ ...getHost(), project: () => P, saveProject() {}, unitMm: () => 1000, fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)) });
  commitImport(cl(KATALOG), 'project', 'replace');
  const alan = (dx, w, h) => { W.go('PLINE', `${OX + dx},${OY}`, `${OX + dx + w},${OY}`, `${OX + dx + w},${OY + h}`, `${OX + dx},${OY + h}`, 'c'); return geomFromEntities([W.last('LWPOLYLINE')], doc.blocks); };
  const tasarim = (ad, m, v, cfg) => { const d = newDesign(ad); assignRecord(d, CAT.store.get(m)); assignRecord(d, CAT.store.get(v)); d.site = { Tmin: -15, TambMax: 40, G: 1000 }; d.config = { ...cfg }; d.report = true; return d; };
  const d1 = tasarim('Batı', 'mod-a', 'inv-250', { ns: 26, np: 2, mpptsUsed: 10, nInv: 10 });
  const d2 = tasarim('Doğu', 'mod-b', 'inv-2500', { ns: 30, np: 150, mpptsUsed: 1, nInv: 1 }); d2.stringFuse = true;
  const yer = (ad, d, geom, nCols, targets) => { const L = newLayout(geom, ad); linkDesign(L, d); Object.assign(L.prm, { nCols, nRows: 2, setback: 5, pitchMode: 'manual', pitch: 9, fillPartial: false }); L.targets = targets; L.report = true; return L; };
  const L1 = yer('Batı', d1, alan(0, 400, 78), 13, Array.from({ length: 10 }, (_, i) => [OX + 20 + 40 * i, OY + 39]));
  const L2 = yer('Doğu', d2, alan(450, 316, 96), 15, [[OX + 608, OY + 48]]);
  const r1 = placeLayout(doc, L1), r2 = placeLayout(doc, L2);
  assert.ok(r1.ok && r2.ok); assert.deepEqual(W.errs(), []);
  return { W, doc, P, d1, d2, L1, L2, r1, r2 };
}
const satir = (rows, grp, re) => rows.find((r) => r.grp.includes(grp) && re.test(r.item));

test('kuruluş: modül, güç, gerilim ve kablo değerleri el hesabıyla aynı; yerleşim, STRING, GESDC ve metraj birbirini tutar', () => {
  const S = santral(), { doc, d1, d2, L1, L2, r1, r2 } = S;
  // batı: masa 13 × 2, sıra başına ⌊390,5 / 15,482⌋ = 25 masa, (68 − 4,147) / 9 → 8 sıra; doğu: 15 × 10 masa
  assert.equal(r1.res.layout.totals.modules, 25 * 8 * 26); assert.equal(r2.res.layout.totals.modules, 15 * 10 * 30);
  const a = designResult(d1), b = designResult(d2);
  assert.equal(a.totals.modules, 5200); assert.equal(b.totals.modules, 4500);
  near(a.totals.Pdc_W + b.totals.Pdc_W, 5200 * 550 + 4500 * 600, 1e-12); near(L1.last.kWp + L2.last.kWp, 5560, 1e-12);
  // Voc(−15 °C) = 49,8·(1 + 0,0028·40) = 55,378 V → 26 modül 1439,8 V
  near(a.checks.find((c) => c.code === 'PV.VOC.INV').value, 26 * 49.8 * 1.112, 1e-9); assert.equal(a.ok, true);
  // ilk string: uçlar masanın sol ucunda, evirici (20; 39)
  const cb = Math.cos((25 * Math.PI) / 180), u = 5 + (390 - (25 * 15.482 - 0.5)) / 2 + 0.567, v0 = 5 + (2.278 * cb) / 2, v1 = v0 + 2.298 * cb;
  const s = r1.res.cabling.strings[0];
  near(s.plus, (20 - u + 39 - v0 + 1) * 1.05, 1e-6); near(s.minus, (20 - u + 39 - v1 + 1) * 1.05, 1e-6);
  const M = projectBoq([], doc).rows;
  assert.equal(satir(M, 'Batı', /modülü/).qty, 5200); assert.equal(satir(M, 'Doğu', /String sayısı/).qty, 150);
  near(satir(M, 'Batı', /\(\+\)/).qty, r1.res.cabling.totals.plus, 1e-4);
  assert.equal(M.filter((r) => /VC_FV_MODUL/.test(r.item)).length, 0, 'modül bloğu ikinci kez sayılmaz');
});

test('GESDC: girilen string boyu çizimdekinden kısaysa gerilim düşümü "uygun" sayılmaz', () => {
  const S = santral(), { d1, L1, P } = S, c = elecCfg(d1.id);
  assert.equal(c.string.L, 30); // başlangıç değeri
  const uzun = L1.last.strings.longest; assert.ok(uzun > 100);
  const r = elecResult(d1), k = (code, x = r) => x.checks.filter((q) => q.code === code);
  // ΔU = 2·L·I·R′ / U; R′ aynı, boyla doğru orantılı
  const g = r.groups[0], yuzde = (g.strCable.drop.pct * uzun) / 30;
  assert.ok(yuzde > c.vd.string && g.strCable.drop.pct < c.vd.string);
  // ürün kararı (rc.8): aşılan gerilim düşümü sınırı, kesit elle girilmiş olsa da uygunsuzluktur (önceden 'warning')
  assert.ok(k('PVE.STR.VD').every((x) => x.ok === false && x.severity === 'error'), 'çizimdeki boyla sınır aşılıyor');
  assert.ok(k('PVE.VD.TOTAL').every((x) => x.ok === false));
  assert.ok(k('PVE.STR.LEN').length === 10 && k('PVE.STR.LEN')[0].message.includes('30 m'));
  assert.ok(elecFindings(d1, c, P).some((x) => x.code === 'PVE.STR.LEN'), 'MESAJLAR bulgusu');
  // gerçek boy girilince uyarı kalkar; kesit buna göre seçilir
  c.string.L = Math.ceil(uzun);
  const r2 = elecResult(d1); assert.equal(k('PVE.STR.LEN', r2).length, 0);
  assert.ok(r2.groups[0].strCable.S > g.strCable.S); assert.ok(k('PVE.STR.VD', r2).every((x) => x.ok));
  // birleştirici kutulu tasarım: string + ana DC boyu birlikte karşılaştırılır
  const e = elecCfg(S.d2.id), hat = S.L2.last.strings.longest;
  e.combiner = 'yes'; e.string.L = 40; e.main.L = Math.ceil(hat); assert.equal(k('PVE.STR.LEN', elecResult(S.d2)).length, 0);
  e.main.L = 20; assert.equal(elecResult(S.d2).groups[0].drawnL, hat - 20); assert.equal(k('PVE.STR.LEN', elecResult(S.d2)).length, 1);
});

test('değişiklik: string 26 → 28, modül, sıra aralığı ve istasyon yeri; metraj ve rapor eski yerleşimi sessizce göstermez', () => {
  const S = santral(), { doc, W, d1, L1 } = S, not = () => pvBoq(doc).notes.filter((n) => n.startsWith('Batı: yerleştirmeden')), rap = () => rapor(layoutReport);
  assert.deepEqual(not(), []); assert.ok(!rap().includes('yerleştirmeden sonra'));
  // 28 modül: −15 °C'ta 28 · 55,378 = 1550,6 V > 1500 V (26: 1439,8 V)
  d1.config.ns = 28;
  const r = designResult(d1), voc = r.checks.find((c) => c.code === 'PV.VOC.INV');
  assert.equal(r.ok, false); near(voc.value, 28 * 49.8 * 1.112, 1e-9); assert.equal(voc.ok, false); assert.equal(voc.severity, 'error');
  assert.equal(elecResult(d1).ok, false, 'GESDC kararı da düşer');
  assert.ok(not()[0]?.includes('string düzeni') && !not()[0].includes('modül')); assert.ok(rap().includes(not()[0]));
  d1.config.ns = 26; assert.deepEqual(not(), []);
  // sıra aralığı 9 → 12 m: (68 − 4,147) / 12 → 6 sıra = 3900 modül; 5200 modüllük düzenin 50 stringi kurulamaz
  L1.prm.pitch = 12; assert.ok(not()[0].includes('yerleşim ayarları'));
  const p = placeLayout(doc, L1); assert.equal(p.res.layout.totals.modules, 25 * 6 * 26); assert.equal(L1.last.strings.strings, 150);
  assert.deepEqual(not(), []); assert.equal(satir(pvBoq(doc).rows, 'Batı', /modülü/).qty, 3900);
  // geri al / yinele: metraj hep çizimdeki yerleşimi anlatır
  W.go('U'); assert.equal(L1.last.modules, 5200); assert.equal(L1.last.pitch, 9); assert.equal(satir(pvBoq(doc).rows, 'Batı', /String/).qty, 200);
  assert.ok(not()[0].includes('yerleşim ayarları'), 'ayar 12 m, çizim 9 m');
  W.go('REDO'); assert.equal(L1.last.modules, 3900); assert.deepEqual(not(), []);
  L1.prm.pitch = 9; placeLayout(doc, L1);
  // istasyon 150 m taşınır: modül sayısı aynı, yalnız kablo değişir
  const eski = L1.last.strings.homeRun; L1.targets = L1.targets.map(([x, y]) => [x, y + 150]);
  assert.ok(not()[0].includes('toplama noktası'));
  // hedef sahanın üstüne çıkar: her ucun boyu Δv kadar değişir (dik açılı güzergâh)
  const once = placeLayout(doc, L1).res.cabling.strings[0];
  assert.ok(L1.last.strings.homeRun > eski + 200 * 2 * 100); near(satir(pvBoq(doc).rows, 'Batı', /\(\+\)/).qty, L1.last.strings.plus, 1e-4); assert.ok(once.plus > 150);
  W.go('U'); near(L1.last.strings.homeRun, eski, 1e-12, 'geri alınan taşımada kablo metrajı da eski'); near(satir(pvBoq(doc).rows, 'Batı', /\(\+\)/).qty, L1.last.strings.plus, 1e-4);
  L1.targets = L1.targets.map(([x, y]) => [x, y - 150]); assert.deepEqual(not(), []);
  // modül değişir: güç ve ölçüler yerleşime yansır, çizim yeniden yerleştirilene kadar uyarı kalır
  assignRecord(d1, CAT.store.get('mod-b')); d1.config.ns = 30;
  assert.ok(/modül, string düzeni/.test(not()[0]));
  const q = placeLayout(doc, L1); assert.deepEqual(not(), []); assert.equal(L1.module.width, 1.303); assert.match(satir(pvBoq(doc).rows, 'Batı', /modülü/).item, /mod-b/);
  near(q.res.layout.totals.kWp, q.res.layout.totals.modules * 0.6, 1e-12);
});

test('izi olmayan eski yerleşim kaydı: yeniden hesapla karşılaştırılır', () => {
  const { doc, L1 } = santral(); delete L1.last.key;
  assert.ok(!pvBoq(doc).notes.some((n) => n.startsWith('Batı')));
  L1.prm.pitch = 12; assert.ok(pvBoq(doc).notes.some((n) => n.startsWith('Batı: yerleştirmeden')));
});

test('maliyet: METRAJ ile aynı FV kalemleri; geri alınan yerleştirmede ve başka proje sürümünde de tutar', () => {
  const S = santral(), { doc, P, L1 } = S, st = defaultState();
  const Q = () => costQuantities([], doc, null, st), fv = (q) => q.rows.filter((r) => r.cat === 'FV yerleşimi'), q = Q();
  const M = projectBoq([], doc).rows.filter((r) => !/String sayısı/.test(r.item)), top = new Map(); // iki yerleşimin aynı kalemi toplanır
  for (const r of M) if (/FV yerleşimi/.test(r.grp)) top.set(r.item, (top.get(r.item) || 0) + r.qty);
  assert.equal(fv(q).length, top.size); for (const r of fv(q)) near(r.qty, top.get(r.item), 1e-6, r.item);
  near(fv(q).find((r) => /ana hat \(\+\)/.test(r.item)).qty, L1.last.strings.plus + S.L2.last.strings.plus, 1e-5);
  assert.ok(!q.rows.some((r) => /VC_FV_MODUL|String sayısı/.test(r.item)), 'modül bloğu ikinci kez, bilgi satırı malzeme olarak sayılmaz');
  // el hesabı: 5200 modül × 2 TL (kurgusal fiyat)
  st.lists = [{ id: 'f', name: 'f', currency: 'TRY', items: [{ poz: 'M1', desc: 'modül', unit: 'adet', price: 2, currency: 'TRY' }] }];
  st.map = { [fv(q).find((r) => /mod-a/.test(r.item)).key]: { poz: 'M1' } }; st.vatOn = false;
  near(computeCost(q.rows, st, q).total, 5200 * 2, 1e-9);
  // eski yerleşim uyarısı maliyette de görünür
  L1.prm.pitch = 12; assert.ok(Q().notes.some((n) => n.startsWith('Batı: yerleştirmeden')) && Q().notesOut.some((n) => n.startsWith('Batı: yerleştirmeden')));
  // eski sürümün metrajı kendi proje kaydından: açık projedeki yerleşim silinse de değişmez
  const eskiP = cl(P); P.ext.pvlayout.layouts = [];
  assert.equal(fv(costQuantities([], doc, null, { ...st, project: eskiP })).length, top.size); assert.equal(fv(Q()).length, 1);
});

test('silinen tasarımın numarası yeniden verilmez: kablo ayarı ve saha ölçümleri yeni tasarıma geçmez', () => {
  const S = santral(), { d2 } = S;
  elecCfg(d2.id).string.L = 400; commCfg(d2.id).rows['E1.M1.S1'] = { voc: 1200, pol: 'ok' };
  pvStore().designs.splice(pvStore().designs.indexOf(d2), 1);
  const y = newDesign('Yeni'); assert.notEqual(y.id, d2.id);
  assert.equal(elecCfg(y.id).string.L, 30); assert.equal(commData(y).model.summary.measured, 0);
  // hiçbir yerde izi kalmasa da sayaç geri gitmez
  pvStore().designs.pop(); delete S.P.ext.pvelec.items[y.id]; assert.notEqual(newDesign('Sonraki').id, y.id);
});

/** Kurgusal açık gökyüzü yılı (saatlik) */
function iklim() {
  const lat = 39, lon = 32.5, tz = 3, n = 8760, t = new Float64Array(n), ghi = new Float64Array(n), tAir = new Float64Array(n), ws = new Float64Array(n).fill(2);
  for (let i = 0; i < n; i++) { t[i] = Date.UTC(2023, 0, 1) - tz * 3600000 + i * 3600000 + 1800000; const cz = Math.cos((sunPosition(t[i], lat, lon).zenith * Math.PI) / 180); ghi[i] = cz > 0 ? 1000 * cz * Math.exp(-0.057 / cz) : 0; tAir[i] = 14 + 8 * Math.sin((2 * Math.PI * (i / 24 - 100)) / 365); }
  return packWeather({ source: 'csv', meta: { lat, lon, tz, elev: 900, name: 'Kurgusal' }, n, stepMin: 60, stamp: 'start', t, ghi, dni: new Float64Array(n).fill(NaN), dhi: new Float64Array(n).fill(NaN), tAir, ws, warnings: [] });
}

test('verim: sonuç hangi tasarımın ve yerleşimin olduğunu bilir; evirici ya da sıra aralığı değişince rapor eskiyi sessizce yazmaz', () => {
  const S = santral(), { doc, P, d1, d2, L1, L2 } = S;
  P.ext.pvweather = { v: 1, sets: [{ id: 'iv-1', name: 'Kurgusal yıl', data: iklim(), horizon: null }], cur: 'iv-1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae', horizonDiffuse: false } };
  const s = yieldStore(); Object.assign(s.losses, { shadingOn: true }); s.designId = d1.id;
  elecCfg(d1.id).string.L = Math.ceil(L1.last.strings.longest);
  const r = runProjectYield(s), rap = (D = rapor(yieldReport)) => D;
  assert.equal(r.res.sizes.Pstc_W, 5200 * 550); assert.equal(r.res.sizes.Pac_W, 2.5e6); assert.equal(r.res.complete, true); assert.ok(!r.res.warnings.some((w) => /çizimdeki/.test(w)));
  near(r.res.meta.losses.dcWiring_pct, elecResult(d1).totals.loss_pct, 1e-12, 'DC kablo kaybı GESDC ile aynı');
  assert.ok(!/BAYAT/.test(rap())); near(s.lastSummary.E_grid, r.res.annual.E_grid, 1e-12);
  // evirici değişir: 10 × 200 kW, DC/AC = 2860 / 2000 = 1,43 → uyarı; verim özeti eskidir
  assignRecord(d1, CAT.store.get('inv-200'));
  const c = designResult(d1); near(c.totals.ratio, 2860 / 2000, 1e-12); assert.equal(c.checks.find((x) => x.code === 'PV.DCAC').ok, false);
  const issues = []; assert.match(rapor(yieldReport, { issues }), /BAYAT/); assert.equal(issues.length, 1);
  const r2 = runProjectYield(s); assert.equal(r2.res.sizes.Pac_W, 2e6); assert.ok(r2.res.annual.E_grid < r.res.annual.E_grid); assert.ok(!/BAYAT/.test(rap()));
  // sıra aralığı 12 m: çizimde 3900 modül kalır, verim 5200 modülün
  L1.prm.pitch = 12; placeLayout(doc, L1); assert.match(rap(), /BAYAT/);
  assert.ok(runProjectYield(s).res.warnings.some((w) => /5200 modül/.test(w) && /3900 modül/.test(w))); assert.match(rap(), /3900 modül/);
  // doğu tasarımının gölgesi doğu yerleşiminden alınır (seçim yapılmamışken listedeki ilk yerleşimden değil)
  s.designId = d2.id; L2.prm.pitch = 8; const I = buildInputs(s); assert.equal(I.cfg.losses.shading.pitch, 8); assert.ok(I.info.notes.some((n) => n.includes('"Doğu"')));
  // silinen tasarım: başka tasarımın verimi verilmez
  pvStore().designs.splice(pvStore().designs.indexOf(d2), 1);
  assert.throws(() => buildInputs(s), /projede yok/); assert.match(rap(), /BAYAT/);
  const { fp, ...eskiOzet } = s.lastSummary; s.lastSummary = eskiOzet; assert.match(rap(), /Eski sürümle/); assert.match(rap(), /BAYAT/, 'izi olmayan eski özet de tasarım silinince bayattır'); s.lastSummary = { ...eskiOzet, fp };
  // silinen tasarıma bağlı yerleşim: pencerede görünmeyen örnek düzenle (20 modül) string kurulmaz
  const L = computeLayout(L2); assert.equal(L.cabling.ok, false); assert.ok(L.layout.notes.some((n) => /projede yok/.test(n)));
  placeLayout(doc, L2); assert.ok(pvBoq(doc).notes.some((n) => /^Doğu: string kurulmadan/.test(n)));
});

test('boş Np ve MPPT başına düzen: STRING, GESDC, yerleşim ve verim aynı string sayısını kullanır', () => {
  const { d1, L1 } = santral(), say = () => [designResult(d1).totals?.strings, elecResult(d1).groups?.reduce((a, g) => a + g.np * 10, 0), computeLayout(L1).cabling.totals?.strings];
  d1.config = { ns: 26, nInv: 10, mppts: [{ ns: 26, np: 2 }, { ns: null, np: 1 }, { ns: 0, np: 0 }] }; // Ns'si boş satır ortak Ns ile
  assert.deepEqual(say(), [30, 30, 30]);
  d1.config = { ns: 26, np: 2, mpptsUsed: 0, nInv: 10 }; assert.deepEqual(say(), [20, 20, 20]);
});

test('tek hat şeması: hesap değişince eskidiği rapor, pencere ve bulgularda yazılır; .vcad ve DXF sonrasında da bilinir', async () => {
  const S = santral(), { doc, P, d1 } = S; pvStore().cur = d1.id;
  elecCfg(d1.id).report = true; elecCfg(d1.id).string.L = Math.ceil(S.L1.last.strings.longest);
  assert.equal(sldStale(elecResult(d1)), null, 'şema yok');
  placeSld([OX, OY - 60], 2, d1);
  const yazi = () => S.W.all('TEXT').filter((e) => e.pvSld).map((e) => e.text);
  assert.ok(yazi().some((x) => x.includes('26 × 550 Wp')) && yazi().some((x) => x.includes('2.860 kWp DC')));
  assert.equal(sldStale(elecResult(d1)), false);
  assert.ok(!projectBoq([], doc).rows.some((r) => /evirici|kutu|sigorta/i.test(r.item)), 'şema sembolü malzeme sayılmaz');
  // yazı değişmeyen ayar (dil / ad dışı) uyarı üretmez; 28 modül, evirici ve kablo boyu üretir
  const eski = cl(d1);
  d1.config.ns = 28; assert.equal(sldStale(elecResult(d1)), true);
  assert.ok(elecFindings(d1, elecCfg(d1.id), P, doc).some((x) => x.code === 'PVE.SLD'));
  assert.match(rapor(elecReport), /tek hat şeması güncel hesaptan farklı/);
  const { model } = await buildTrReport(d1); assert.ok(model.warnings.some((w) => /tek hat/.test(w)));
  assert.ok(!JSON.stringify(model.sections.find((x) => x.id === 'sld')).includes('aynı hesaptan'));
  Object.assign(d1, eski); assert.equal(sldStale(elecResult(d1)), false);
  assignRecord(d1, CAT.store.get('inv-200')); assert.equal(sldStale(elecResult(d1)), true); Object.assign(d1, cl(eski));
  // kayıt: .vcad (çizim + proje) ve DXF
  const { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data), acilan = new CadDocument(); acilan.loadNative(obj, 'x.vcad');
  assert.equal(sldDrift(acilan, elecResult(d1)), false); assert.deepEqual(pvBoq(acilan, obj.panels.ext.pvlayout.layouts), pvBoq(doc), 'yeniden açılan projede aynı metraj ve notlar');
  const geri = await dxfRoundtrip(doc), res = elecResult(d1);
  assert.equal(sldDrift(geri, res), false); assert.equal(satir(pvBoq(geri).rows, 'Batı', /modülü/).qty, 5200); assert.equal(satir(pvBoq(geri).rows, 'Doğu', /modülü/).qty, 4500);
  d1.config.ns = 25; assert.equal(sldDrift(geri, elecResult(d1)), true);
  // SEMAGUNCELLE şemayı yerinde yeniler; tek adımdır
  const bas = () => S.W.all('TEXT').find((e) => e._panoCiz?.startsWith('ges')), [yer, n] = [bas().startPoint, doc.undoStack.length];
  S.W.go('SEMAGUNCELLE'); assert.equal(sldStale(elecResult(d1)), false); assert.equal(doc.undoStack.length, n + 1);
  assert.ok(yazi().some((x) => x.includes('25 × 550 Wp')) && Math.hypot(bas().startPoint.x - yer.x, bas().startPoint.y - yer.y) < 1e-3);
});

test('bağlantı: evirici değişince ağ modelindeki FV kaynağı eski güçte kalırsa sonuç onaylanmaz', () => {
  const { doc, P, d1, d2 } = santral(), pn = (name) => ({ ...newPanel(), name, circuits: [] });
  P.list = [pn('OGK')]; P.source = { SkQ: 500, Sr: 6300, uk: 7, Pk: 45, Ur: 800, c: 1.1 }; P.ext.gridconn = {};
  doc.net = { version: 1, system: 'IT', grid: { earthing: 'IT' }, sources: [['PV1', 'Batı'], ['PV2', 'Doğu']].map(([id, name]) => ({ id, kind: 'pv', name, bus: 'OGK', params: { Sr: 2500, Ur: 800, Ilimit: 1.1 } })) };
  const fark = () => computeGridConn().A.issues.filter((i) => /STRING tasarımlarının evirici gücü/.test(i.text));
  assert.equal(computeGridConn().A.totals.pv, 5000); assert.deepEqual(fark(), []);
  assignRecord(d1, CAT.store.get('inv-200')); // 10 × 200 = 2000 kW + 2500 kW
  assert.equal(fark().length, 1); assert.equal(fark()[0].severity, 'unchecked'); assert.match(fark()[0].text, /5\.000 kVA.*4\.500 kW/);
  doc.net.sources[0].params.Sr = 2000; assert.deepEqual(fark(), []);
  // seçenek tasarım (yalnız doğu kurulacak) yanlış uyarı üretmez
  doc.net.sources.shift(); assert.deepEqual(fark(), []); assert.equal(d2.config.nInv, 1);
});

test('devreye alma: yerleşim, STRING ve ölçüm tablosu aynı string adlarını kullanır; düzen değişince ölçüm sessizce düşmez', () => {
  const { d1, r1 } = santral(), c = commCfg(d1.id), M = () => commData(d1).model, kayip = () => M().findings.filter((x) => /artık bulunmayan/.test(x.message));
  assert.deepEqual(M().strings.map((s) => s.id), r1.res.cabling.strings.map((s) => s.id));
  // 25 °C, 1000 W/m²: beklenen Voc = 26 · 49,8 V
  Object.assign(c.cond, { G: 1000, Tmod: 25 }); c.rows['E10.M10.S2'] = { voc: 26 * 49.8, isc: 13.95 }; c.rows['E10.M9.S1'] = {};
  const s = M().strings.at(-1); near(s.vocExp, 1294.8, 1e-9); assert.equal(s.status.voc, true); assert.equal(kayip().length, 0);
  d1.config.ns = 30; assert.equal(M().strings.at(-1).status.voc, false, '26 modüllük ölçüm 30 modüllük stringe uygun sayılmaz');
  d1.config = { ns: 26, np: 2, mpptsUsed: 10, nInv: 9 }; assert.equal(M().summary.measured, 0); assert.equal(kayip().length, 1); assert.match(kayip()[0].message, /1 adet: E10\.M10\.S2/);
});

test('OG bağlantı: girilen trafo gücü evirici toplamının altında kalırsa GESDC uygun demez', () => {
  const { d1, P } = santral(), c = elecCfg(d1.id), k = () => elecResult(d1).checks.find((x) => x.code === 'PVE.AC.TRAFO');
  assert.equal(k(), undefined); c.ac.connection = 'OG'; assert.equal(k().ok, null, 'trafo gücü girilmemiş: kontrol edilemedi'); assert.notEqual(elecResult(d1).ok, true);
  c.ac.trafo_kVA = 2500; assert.equal(k().ok, true); // 10 × 250 kW
  d1.config.nInv = 12; assert.equal(k().ok, false); assert.equal(k().severity, 'error'); assert.equal(elecResult(d1).ok, false);
  assert.match(k().message, /2\.500 kVA.*3\.000 kVA/); assert.ok(elecFindings(d1, c, P).some((x) => x.code === 'PVE.AC.TRAFO'));
  d1.config.nInv = 10; c.ac.cosphi = 0.9; assert.equal(k().ok, false, '2500 / 0,9 = 2778 kVA');
});

test('çit, kablo hendeği ve yakalama iletkeni: UTM koordinatında çizilen boylar metraj ve maliyette el hesabıyla aynı; rapor bütün bölümlerle üretilir', async () => {
  const { W, doc, P, d1 } = santral(), st = defaultState();
  const ciz = (katman, ...p) => { doc.addLayer(katman, '#808080'); W.go('PLINE', ...p, ''); W.last('LWPOLYLINE').layer = katman; };
  ciz('FV-CIT', `${OX - 10},${OY - 10}`, '@786<0', '@116<90', '@786<180', '@116<270'); // 2·(786 + 116) = 1804 m
  ciz('FV-HENDEK', `${OX + 200},${OY + 39}`, '@408,0', '@0,9'); // 417 m
  ciz('YK-ILETKEN', `${OX},${OY - 20}`, '@30,40'); // 50 m
  st.linearRules = [{ pattern: '^FV-CIT$', label: 'Çit' }, { pattern: '^FV-HENDEK$', label: 'Kablo hendeği' }];
  const q = costQuantities([], doc, null, st).rows, m = (re) => q.find((r) => re.test(r.item))?.qty;
  near(m(/^Çit/), 1804, 1e-6); near(m(/^Kablo hendeği/), 417, 1e-6); near(m(/^Yakalama iletkeni/), 50, 1e-6);
  near(projectBoq([], doc).rows.find((r) => /^Yakalama iletkeni/.test(r.item)).qty, 50, 1e-6);
  elecCfg(d1.id).report = true; P.list = [{ ...newPanel(), name: 'YARDIMCI', circuits: [] }];
  const pdf = await electricalReport(P.list, {}, null); assert.equal(Buffer.from(pdf.slice(0, 5)).toString(), '%PDF-');
});
