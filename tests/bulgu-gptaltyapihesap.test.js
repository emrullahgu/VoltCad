// Hesap modülleri: jeneratör, akü / KGK, harmonik ağ, yük akışı, motor kalkışı ve flicker — eski sonuç, eksik girdi,
// pencere / rapor uyuşmazlığı ve yanlış toplamlar. Beklenen değerler testte elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { sizeGenerator } from '../src/net/sources.js';
import { computeAll, genLoadsFromPanels, genLoadsSign, reportSection as lossReport } from '../src/ext/losses.js';
import { defaultState, runBattery } from '../src/dc/study.js';
import { reportSection as dcReport } from '../src/ext/dcsys.js';
import { hfState, computeHarmFlow, render as renderHf } from '../src/ext/harmflow.js';
import { dropSpectrum } from '../src/net/harmflow.js';
import { lfRead, computeLoadFlow } from '../src/ext/loadflow.js';
import { computeMotorStart } from '../src/ext/motorstart.js';
import { computeMotorDyn, computeFlicker, flkState, mdReport } from '../src/ext/motordyn.js';
import { motorDynCsv } from '../src/net/motordyn.js';
import { compLoads } from '../src/net/unbalrun.js';
import { harmonicsReport, DEFAULTS as HDEF } from '../src/harmonics.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };
const pdf = () => { const out = []; const put = (...a) => out.push(a.flat(9).map((x) => (x && typeof x === 'object' ? x.t ?? '' : String(x ?? ''))).join(' | ')); return { ensure() {}, gap() {}, text() {}, heading: (s) => put(s), para: (s) => put(s), kv: (r) => put(r), table: (c, r) => put(c, r), get yazi() { return out.join('\n'); } }; };

/** ADP: tek pano, 20 m NYY 4x50 besleme, 30 kW motor (Sgiriş = 30/(0,92·0,85) = 38,36 kVA); 250 kVA trafo */
function adp(ext = {}) {
  const p = newPanel();
  Object.assign(p, { name: 'ADP', U: 400, ks: 0.7 });
  p.feeder = { ...p.feeder, L: 20, S: 50, cable: 'NYY 4x50' };
  p.circuits = [{ no: '1', desc: 'Motor', kind: 'motor', phase: '3F', P: 30, eta: 0.92, cos: 0.85, kst: 7.5, L: 120, cable: 'NYY 4x10', S: 10, curve: 'D', In: 63 }];
  const project = { list: [p], source: { SkQ: 250, Sr: 250, uk: 4, Pk: 3.25, Ur: 400 }, ext };
  const doc = new CadDocument(), msgs = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  setHost({
    app: { message: (m) => msgs.push(m), fileName: 'a.dxf' }, editor: { run() {} }, renderer: { request() {} }, doc, modelDoc: doc,
    h: (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null)), $: () => ({ style: {} }), toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob: async () => {},
  });
  return { project, p, c: p.circuits[0], ext, mk, msgs };
}
const sabit = (...Qc) => ({ comp: Qc.map((q) => ({ bus: 'ADP', mode: 'fixed', Qc: q, on: true })) });

test('jeneratör: kalkış kVA ölçütü en ağır "son kalkan motor" toplamına göredir', () => {
  // A: 50 kVA, 3× → 150; B: 100 kVA, 5×/3 → 166,7. Son kalkan A: 100 + 150 = 250 kVA; son kalkan B: 50 + 166,7 = 216,7 kVA
  const m = { motor: true, cos: 1, eta: 1 };
  const G = sizeGenerator({ loads: [{ name: 'A', kW: 50, kst: 3, start: 'DOL', ...m }, { name: 'B', kW: 100, kst: 5, start: 'YD', ...m }], diversity: 1, maxLoading: 100, xd: 0.1, dip: 20, startCap: 1.5 });
  near(G.Speak, 250, 1e-9); near(G.Scap, 250 / 1.5, 1e-9); assert.equal(G.Sgen, 200);
  assert.equal(G.step.name, 'B', 'çökme ölçütü en büyük kalkış basamağında kalır'); assert.equal(G.capStep.name, 'A');
});

test('jeneratör: panolardan alınan toplam yükün kVA değeri devre kVA toplamıdır', () => {
  const { p } = adp();
  p.ks = 1;
  p.circuits = [{ no: '1', kind: 'diger', phase: '3F', P: 50, cos: 0.5 }, { no: '2', kind: 'diger', phase: '3F', P: 50, cos: 1 }];
  const loads = genLoadsFromPanels([p]);
  assert.equal(loads.length, 1);
  near(loads[0].kW / loads[0].cos, 50 / 0.5 + 50 / 1, 0.05); // 150 kVA; /0,9 = 166,7 → 200 kVA
  assert.equal(sizeGenerator({ loads, diversity: 1, maxLoading: 90 }).Sgen, 200);
});

test('jeneratör: MOTORKALKIS yol verici ayarı yük listesine alınır ve değişince sonuç eski sayılır', () => {
  const { p, c } = adp();
  const eski = genLoadsSign(genLoadsFromPanels([p]));
  assert.equal(eski, JSON.stringify([[30, 0.85, 0.92, 7.5, true, 'DOL']]), 'doğrudan yol vermede kayıtlı imza değişmez');
  const S = (loads) => sizeGenerator({ loads, diversity: 1 }).step.Sstart;
  Object.assign(c, { start: 'SS', startLim: 2 });
  const l2 = genLoadsFromPanels([p]);
  near(S(l2), 2 * 30 / (0.92 * 0.85), 0.05); // 76,7 kVA
  const st = { gen: { loads: l2, from: genLoadsSign(l2) } };
  assert.equal(computeAll({ list: [p], source: null, st }).gen.stale, false);
  c.startLim = 5;
  assert.equal(computeAll({ list: [p], source: null, st }).gen.stale, true);
  near(S(genLoadsFromPanels([p])), 5 * 30 / (0.92 * 0.85), 0.05); // 191,8 kVA
  delete c.startLim;
  // eski beklenti 0,5·Ist = 3,75×In idi: MOTORKALKIS aynı satırda 3×In kabul eder; iki pencere aynı motora iki kalkış gücü veriyordu (senaryo bulgusu 4)
  near(S(genLoadsFromPanels([p])), 3 * 30 / (0.92 * 0.85), 1e-6, 'sınır girilmemişse MOTORKALKIS kabulü (3×In)');
  Object.assign(c, { start: 'AT', startTap: 0.8 }); // hat tarafı a²: 0,64·7,5·38,36 = 184,1 kVA
  const at = genLoadsFromPanels([p]);
  assert.equal(at[0].start, 'AT'); near(S(at), 0.64 * 7.5 * 30 / (0.92 * 0.85), 0.05);
  Object.assign(c, { start: 'DOL', kst: '', slr: 9 }); // sLR = 9 kVA/kW → 270 kVA
  near(S(genLoadsFromPanels([p])), 270, 0.1);
});

const aku = (deg) => { const s = defaultState(); s.usedBatt = true; deg(s); return JSON.parse(JSON.stringify(s)); };
const rapor = (s) => { const D = pdf(), ctx = { issues: [] }; dcReport(D, s, ctx); return D.yazi; };

test('akü: boşalma tablosunda yinelenen süre varsa boyut seçilmez', () => {
  const s = aku((x) => { x.batt.periods = [{ A: 100, M: 1 }]; x.batt.table = [[1, 620], [1, 610], [600, 20]]; x.batt.sizes = [50, 100]; });
  const r = runBattery(s);
  assert.equal(r.batt.ok, false); assert.match(r.batt.errors.join(), /1 dk/); assert.equal(r.batt.pick ?? null, null);
  assert.doesNotMatch(rapor(s), /50 Ah/);
});

test('KGK: paralel dizi sayısı pozitif tam sayı olmalıdır', () => {
  const ups = (n) => runBattery(aku((x) => { Object.assign(x.ups, { on: true, P_W: 50000, strings: n }); }));
  assert.equal(ups(1).ups.autonomy.ok, true); assert.equal(ups(null).ups.autonomy.strings, 1, 'boş: tek dizi');
  for (const n of [0, -1, 1.4]) { const r = ups(n); assert.equal(r.ups.autonomy.ok, false, String(n)); assert.equal(r.ups.required.ok, false); assert.ok(r.issues.some((i) => i.code === 'DC.UPS.INPUT')); }
});

test('akü: hücre gerilimi bulguları raporda da yazılır, öneri ihlali azaltan yöndedir', () => {
  const s = aku((x) => { Object.assign(x.batt, { Umax_V: 242, Umin_V: 187, n: 110 }); });
  const r = runBattery(s), w = r.issues.filter((i) => /1\.700 V|258\.5 V/.test(i.text));
  assert.equal(w.length, 2); assert.ok(w.every((i) => i.severity === 'warning'));
  assert.match(rapor(s), /258\.5 V/);
  // Vson = Umin/n: 187/110 = 1,700; 120 hücrede 1,558 V → hücre sayısı AZALTILMALI
  assert.match(w.map((i) => i.text).join(), /hücre sayısını azaltın/);
  const e = aku((x) => { Object.assign(x.batt, { Umax_V: 242, Umin_V: 250 }); x.vent.on = false; });
  assert.ok(runBattery(e).issues.some((i) => i.severity === 'error' && /Umin < Umax/.test(i.text)));
  assert.match(rapor(e), /Umin < Umax/);
});

test('akü raporu: bir hesabın hatası öbür hesapların sonucunu gizlemez', () => {
  const a = aku((x) => { x.ups.on = true; x.batt.periods[0].M = null; });
  const ra = runBattery(a), Ta = rapor(a);
  assert.equal(ra.batt.ok, false); assert.equal(ra.ups.autonomy.ok, true);
  assert.match(Ta, /1\. periyot/); assert.match(Ta, new RegExp(ra.ups.autonomy.t_min.toFixed(1).replace('.', ',') + ' dk'));
  const b = aku((x) => { Object.assign(x.ups, { on: true, P_W: 50000, C_Ah: null }); });
  const rb = runBattery(b);
  assert.equal(rb.ups.autonomy.ok, false); assert.equal(rb.ups.required.ok, true);
  assert.match(rapor(b), new RegExp(rb.ups.required.C_Ah.toFixed(1).replace('.', ',') + ' Ah/dizi'));
});

test('harmonik ağ: en büyük mertebe daraltılıp genişletilince spektrum kaybolmaz', () => {
  adp({ harmflow: { spectra: [{ id: 'Drive', name: 'Drive', pct: { 5: 20, 25: 50 } }], loads: { 'L:ADP/1': { spec: 'Drive' } }, byKind: { motor: 'Drive' } } });
  const tdd = (h) => { hfState().hmax = h; hfState(); return computeHarmFlow().S.pcc; };
  near(tdd(50).THDi, Math.hypot(20, 50), 0.01); // √(20² + 50²) = 53,85
  near(tdd(10).THDi, 20, 0.01);
  near(tdd(50).THDi, 53.85, 0.01);
});

test('harmonik ağ: silinen kullanıcı spektrumu bara enjeksiyonunda 6 darbeliye dönmez', () => {
  const { ext } = adp({ harmflow: { spectra: [{ id: 'Drive', name: 'Drive', pct: { 5: 20 } }], inj: [{ bus: 'ADP', name: 'Enj', I1: 100, spec: 'Drive', on: true }] } });
  assert.deepEqual(computeHarmFlow().S.orders, [5]);
  dropSpectrum(hfState(), 'Drive'); hfState();
  assert.equal(ext.harmflow.inj[0].spec, 'Drive');
  const S = computeHarmFlow().S;
  assert.deepEqual(S.hnet.injections, []); assert.match(S.issues.find((i) => i.code === 'spectrumLost').text, /Enj \(Drive\)/);
  assert.equal(S.pcc.tddOk ?? null, null, 'uygun denmez');
});

test('harmonik ağ: "IL için yük akışını kullan" kapalıyken kompanzasyon alınır, IL bağlı yükten gelir', () => {
  adp({ loadflow: sabit(50), harmflow: { byKind: { motor: '6p' }, useLf: false, useLfComp: true } });
  const S = computeHarmFlow().S;
  assert.equal(S.pcc.ILsrc, 'sum'); assert.ok(S.hnet.shunts.some((s) => s.kind === 'filter'));
  hfState().useLf = true;
  assert.equal(computeHarmFlow().S.pcc.ILsrc, 'lf');
});

test('harmonik ağ: frekans taraması ve filtre araması girdi değişince eski sayılır', async () => {
  const { mk } = adp({ harmflow: { byKind: { motor: '6p' }, filters: [{ bus: 'ADP', type: 'cap', Qeff: 50, on: true }] } });
  const eskiDP = globalThis.DOMParser, eskiDoc = globalThis.document;
  globalThis.DOMParser = class { parseFromString() { return { documentElement: null }; } };
  globalThis.document = { importNode: () => null, documentElement: { dataset: {} }, querySelector: () => null };
  try {
    const el = mk('div', {}, []);
    const btn = (re) => find(el, (n) => n.tag === 'button' && re.test(text(n)))[0].attrs.onclick();
    const bekle = async (re) => { for (let i = 0; i < 200 && !re.test(text(el)); i++) await new Promise((r) => setTimeout(r, 20)); assert.match(text(el), re); };
    renderHf(el);
    btn(/^Frekans taraması/); await bekle(/\|Z\| ΩADP/); btn(/^Filtre ara/); await bekle(/Filtre araması \(ADP\)/);
    const once = find(el, (n) => n.tag === 'table').length;
    hfState().filters[0].Qeff = 100; renderHf(el);
    assert.doesNotMatch(text(el), /Filtre araması \(ADP\)/); assert.equal(find(el, (n) => n.tag === 'table').length, once - 1);
    assert.match(text(el), /eski girdilerle/);
    hfState().filters[0].Qeff = 50; renderHf(el);
    assert.match(text(el), /Filtre araması \(ADP\)/, 'girdi aynıysa sonuç geçerlidir');
    btn(/^Filtre ara/); hfState().filters[0].Qeff = 100; // iş sürerken değişiklik
    await bekle(/eski girdilerle/); await new Promise((r) => setTimeout(r, 300));
    assert.doesNotMatch(text(el), /Filtre araması \(ADP\)/);
  } finally { globalThis.DOMParser = eskiDP; globalThis.document = eskiDoc; if (eskiDP === undefined) delete globalThis.DOMParser; if (eskiDoc === undefined) delete globalThis.document; }
});

test('yük akışı: aynı baradaki iki sabit grup tek grupla aynı toplamı ve rezonansı verir', () => {
  adp({ loadflow: sabit(50, 50) });
  const iki = computeLoadFlow(), L2 = iki.L;
  adp({ loadflow: sabit(100) });
  const L1 = computeLoadFlow().L;
  near(L2.totals.Qsrc, L1.totals.Qsrc, 1e-6); near(L2.totals.Qload, L1.totals.Qload, 1e-6);
  for (const c of L2.comp) near(c.rez.hr, L1.comp[0].rez.hr, 1e-9); // h = √(Sk/ΣQc)
  assert.ok(L2.issues.filter((i) => i.code === 'compResonance').length <= 1);
  const cl = compLoads({ M: iki.M, md: L2.mode, lst: L2.settings, lf: L2 });
  assert.equal(new Set(cl.map((l) => l.id)).size, 2, 'dengesiz yük akışı da iki ayrı yük görür');
});

test('motor kalkışı: sabit kompanzasyon statik ve dinamik etütte ağda kalır', () => {
  const kos = (lf) => { adp({ loadflow: lf }); return { s: computeMotorStart().R, d: computeMotorDyn().D }; };
  const a = kos({}), b = kos(sabit(100));
  // sabit empedanslı kondansatör iki durumda da ağdadır: kalkış öncesi ve kalkıştaki gerilim yükselir
  assert.ok(b.s.cases[0].motorsAt[0].Upre > a.s.cases[0].motorsAt[0].Upre + 0.3); assert.ok(b.s.cases[0].motorsAt[0].Ust > a.s.cases[0].motorsAt[0].Ust + 0.2);
  assert.ok(b.d.results[0].pre.U.pct > a.d.results[0].pre.U.pct + 0.3); assert.ok(b.d.results[0].term0 > a.d.results[0].term0 + 0.2);
  const o = kos({ comp: [{ bus: 'ADP', mode: 'auto', cos2: 0.95, on: true }] });
  for (const R of [o.s, o.d]) assert.ok(R.issues.some((i) => i.code === 'msAutoComp' && /ADP/.test(i.text)));
  assert.ok(!b.s.issues.some((i) => i.code === 'msAutoComp')); assert.equal(lfRead().comp.length, 1);
});

test('dinamik kalkış: sürücünün satırdaki giriş cos φ değeri kullanılır', () => {
  const { c } = adp({ motordyn: { motors: { 'ADP/1': { nN: 1390 } } } });
  Object.assign(c, { start: 'VFD', pfIn: 0.95 });
  const a = computeMotorDyn().D.results[0].sim.peak.I;
  c.pfIn = 0.6;
  const b = computeMotorDyn().D.results[0].sim.peak.I;
  near(b / a, 0.95 / 0.6, 0.15); // sabit güç: I = P/(√3·U·cos φ), U biraz düşer
});

test('dinamik kalkış: rapor ve CSV motorun gerçekten ulaştığı hızı yazar', () => {
  adp({ motordyn: { motors: { 'ADP/1': { nN: 1390 } } } });
  const D = computeMotorDyn().D;
  near(D.results[0].sim.nEnd, 1335, 0.01); // 1 − 1,5·(1 − 1390/1500) = 0,89
  const P = pdf(); mdReport(P, D);
  assert.match(P.yazi, /%89 ns/); assert.doesNotMatch(P.yazi, /%95/);
  const csv = motorDynCsv(D);
  assert.match(csv, /son hız = %89 ns/); assert.match(csv.split('\r\n')[3], /;89,0$/);
});

test('flicker: d değeri silinen kaynak listede kalır ve sonuç "uygun" olmaz', () => {
  adp({ flicker: { useDyn: false, sources: [{ name: 'A', d: 10, F: 1, perHour: 1 }, { name: 'B', d: 1, F: 1, perHour: 1 }] } });
  assert.equal(computeFlicker().F.ok, false);
  delete flkState().sources[0].d;
  assert.equal(flkState().sources.length, 2);
  const F = computeFlicker().F;
  assert.equal(F.ok, null); assert.match(F.issues.find((i) => i.code === 'flkMissing').text, /A \(d\)/); assert.equal(F.rows.length, 1);
});

test('harmonik raporu: Ek E kablo bağıntısı PCC talep akımını (IL) değil kablo akımını (I1) yazar', () => {
  const D = new Proxy(pdf(), { get: (o, k) => (k in o ? o[k] : () => {}) });
  harmonicsReport(D, { ...structuredClone(HDEF), IL: 1000, report: true });
  assert.match(D.yazi, /IzB ≥ I1\/k = /); assert.doesNotMatch(D.yazi, /IL\/k/);
});

test('jeneratör raporu: kalkış kVA ölçütü başka motordan geliyorsa o motor yazılır', () => {
  const m = { motor: true, cos: 1, eta: 1 };
  const gen = { loads: [{ name: 'A', kW: 50, kst: 3, start: 'DOL', ...m }, { name: 'B', kW: 100, kst: 5, start: 'YD', ...m }], diversity: 1, maxLoading: 100, xd: 0.1, dip: 20, startCap: 1.5 };
  const { project } = adp();
  project.ext.losses = { report: true, gen };
  const D = pdf(); lossReport(D, { list: project.list, src: project.source });
  assert.match(D.yazi, /200 kVA/); assert.match(D.yazi, /A en son yol alırken 250 kVA/);
});
