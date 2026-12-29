// Uçtan uca OG müşteri tesisi: 34,5 kV giriş, iki 1600 kVA trafo (paralel), röle koruması, OG kablosu, AG ana pano, jeneratör, topraklama ağı,
// tek hat paftası, metraj, rapor ve aylık reaktif ceza. Sonra proje değişir: 34,5 → 15,8 kV, S"k yarılanır, bir trafo 2000 kVA olur, OG kablosu ısınır,
// toprak özdirenci büyük ölçülür. Her değişiklikten sonra aynı değeri gösteren yerler karşılaştırılır. Beklenenler buradaki el bağıntılarıyla bulunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel, computeProject, panelStatus, panelCsv } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { suggestModes } from '../src/net/opmodes.js';
import { evaluate } from '../src/rules.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { electricalReport } from '../src/elreport.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { newDevice, coordinate, trafoCalc } from '../src/mvprot.js';
import { ikSources } from '../src/mvprotproj.js';
import { rectFrame, gridEntities, gridNoteStale } from '../src/earthgrid.js';
import { DEFAULTS as EG, egCalc } from '../src/ext/earthgrid.js';
import { thermState } from '../src/ext/thermeq.js';
import { rateCable } from '../src/mvcable/iec60287.js';
import { commitNet, currentModel, netOf } from '../src/ext/netmodel.js';
import { computeSc } from '../src/ext/sc2.js';
import { runDimension } from '../src/ext/dimension.js';
import { computeLoadFlow } from '../src/ext/loadflow.js';
import { computeAll } from '../src/ext/losses.js';
import { generateViews, stalePages } from '../src/ext/agtasarim.js';
import { analyzeReactive, reactiveVerdict } from '../src/reactivepenalty.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const RT3 = Math.sqrt(3);
// ---------------------------------------------------------------- el bağıntıları (IEC 60909-0, AG'ye indirgenmiş)
const trafo = (Sr, Pk, Sk) => { const ZQ = (1.1 * 400 ** 2) / (Sk * 1e6), XQ = 0.995 * ZQ, ZT = (0.06 * 400 ** 2) / (Sr * 1e3), RT = (Pk * 1e3 * 400 ** 2) / (Sr * 1e3) ** 2, XT = Math.sqrt(ZT ** 2 - RT ** 2), KT = (0.95 * 1.1) / (1 + (0.6 * XT * Sr * 1e3) / 400 ** 2); return { R: 0.1 * XQ + KT * RT, X: XQ + KT * XT }; };
const FEED = { R: 10 / (56 * 240 * 8), X: (0.08 * 10) / 1000 / 8 }; // 8×240 mm², 10 m
const par = (a, b) => { const y = (z) => ({ g: z.R / (z.R ** 2 + z.X ** 2), b: z.X / (z.R ** 2 + z.X ** 2) }), p = y(a), q = y(b), g = p.g + q.g, c = p.b + q.b, d = g * g + c * c; return { R: g / d, X: c / d }; };
const ik3 = (z) => (1.1 * 400) / RT3 / Math.hypot(z.R, z.X) / 1000;
/** Proje trafosu beslemesiyle, TR2 doğrudan ADP barasına */
const ikADP = (S1, P1, S2, P2, Sk1, Sk2 = Sk1) => { const a = trafo(S1, P1, Sk1); return ik3(par({ R: a.R + FEED.R, X: a.X + FEED.X }, trafo(S2, P2, Sk2))); };
const sverak = (rho, LT, A, h) => rho * (1 / LT + (1 / Math.sqrt(20 * A)) * (1 + 1 / (1 + h * Math.sqrt(20 / A))));

// ---------------------------------------------------------------- proje
const dev = (no, desc, P, n, x = {}) => ({ no, desc, kind: 'diger', phase: '3F', P, cos: 0.95, L: 25, cable: `${n}x(NYY 4x240)`, S: 240, n, curve: 'C', In: 0, rcd: false, ...x });
const L = 30, FR = rectFrame([[0, 0], [L, 0], [L, L], [0, L]].map(([x, y]) => ({ x, y })));
function proje() {
  const r1 = newDevice('relay', 1), r2 = newDevice('relay', 2), t1 = newDevice('trafo', 1), ag = newDevice('relay', 3);
  Object.assign(r1, { id: 'giris', name: 'Giriş rölesi', U: 34.5 }); Object.assign(r1.ph.I1, { mode: 'dt', Is: 200, t: 0.95 });
  Object.assign(r2, { id: 'fider', name: 'Trafo fideri', U: 34.5 }); Object.assign(r2.ph.I1, { mode: 'dt', Is: 60, t: 0.6 }); Object.assign(r2.ph.I2, { on: true, Is: 700, t: 0.05 });
  Object.assign(t1, { id: 'tr1', name: 'TR1', Sr: 1600, U1: 34.5, U2: 0.4, uk: 6, SkQ: 500, conn: 'Dyn', inrushK: 10, inrushT: 0.1, tk: 2 });
  Object.assign(ag, { id: 'ag', name: 'AG ana', U: 0.4 }); Object.assign(ag.ph.I1, { mode: 'dt', Is: 2500, t: 0.25 });
  const mv = { Ubase: 0.4, cti: 0.3, tStep: 0.01, title: '', report: true, devices: [r1, r2, t1, ag], pairs: { fider: { Imax: 1500, Imin: '', IminType: '2F', Ie: '', src: 'elle' }, ag: { Imax: 0, Imin: '', IminType: '2F', Ie: '', src: 'bus' } } };
  return { cur: 0, source: { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, P0: 1.7, Ur: 400, c: 1.1 }, list: [{ ...newPanel(), name: 'ADP', mainKind: 'MCCB', supply: 'trafo', ks: 1, Icn: 100, method: 'E', groupMode: 'tray', limit: 5, feeder: { cable: '8x(4x240)', L: 10, S: 240, Spe: 240, n: 8, mat: 'Cu', method: 'E' }, circuits: [dev('1', 'Üretim', 500, 3), dev('2', 'Soğutma', 300, 2)] }],
    ext: { mvprot: mv, earthgrid: { ...EG, rho: 60, Lx: L, Ly: L, D: 5, nR: 12, Lr: 3, igMode: 'fault', If: 1000, Sf: 0.6, Df: 1, UTp: 220, report: true } } };
}
const TR2 = { id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 1600, uk: 6, Pk: 14 } };
const GEN = { id: 'G1', kind: 'gen', name: 'G1', bus: 'ADP', role: 'backup', params: { Ur: 400, Sr: 1000, xd2: 12, cosr: 0.8, RGX: 0.15 } };
function ortam() {
  const c = cizim(); let P = proje(); c.doc.units = 6;
  setHost({ ...getHost(), modelDoc: c.doc, doc: c.doc, project: () => P, setProject: (p) => { P = p; }, saveProject() {} });
  P.ext.mvprot.pairs.ag.Imax = Math.round(ikSources(P.ext.mvprot, P).find((s) => s.key === 'bus').I);
  commitNet(normalizeNet({ system: 'TN-S', sources: [TR2] }), 'TR2');
  const th = thermState(); th.report = true; th.studies[0].Iload = 60; th.tx.enabled = false;
  // 34,5 kV hat: 20,3/35 (42) kV kablo, bütün hat denetimleri tam
  Object.assign(th.studies[0].cable, { U0: 20.3, U: 35, Um: 42 }); th.studies[0].sys = { len: 400, cosfi: 0.9, dUlim: 2, U: 34.5, cat: 'A', Ik: 8.4, tk: 1 };
  const O = { c, doc: c.doc, P, m: () => computeProject(P.list, P.source), kod: () => evaluate({ doc: c.doc, project: P }).findings };
  O.agCiz = () => { if (!O.doc.layers.has('E-HESAP')) { O.doc.addLayer('E-HESAP', '#00ff7f'); O.doc.addLayer('E-TOPRAKLAMA', '#00ff00'); } O.doc.addEntities('ağ', gridEntities(FR, egCalc(P.ext.earthgrid), { toM: 1 }).ents.filter((e) => e.type !== 'INSERT')); };
  O.pafta = () => assert.equal(generateViews({ views: ['device', 'sc'], all: true }, { apply: true }).ok, true);
  O.agCiz(); O.pafta();
  return O;
}
async function rapor(P) {
  let y = ''; class Doc extends PdfDoc { para(s, ...x) { y += `${s}\n`; return super.para(s, ...x); } }
  await electricalReport(P.list, { project: 'OG tesis' }, P.source, { Doc }); return y.split('\n').filter((s) => s.startsWith('• ')).join('\n');
}
/** Aynı akımı gösteren yerler: pano ↔ kısa devre ↔ boyutlandırma ↔ pafta ↔ KORUMA kaynağı; metraj ↔ maliyet */
function karsilastir(O, Ik, ad) {
  const m = O.m(), r = m.get('ADP'), { R } = computeSc({ motors: 'off' }), b = R.buses.find((x) => x.name === 'ADP');
  near(r.Ik3, Ik, 2e-3, `${ad} pano`); near(b.Ik3max / 1000, Ik, 2e-3, `${ad} KISADEVRE`);
  near(ikSources(O.P.ext.mvprot, O.P).find((s) => s.key === 'pano:ADP').I / 1000, Ik, 2e-3, `${ad} KORUMA`);
  assert.deepEqual(runDimension({}).issues, [], ad); assert.ok(computeLoadFlow().L.converged, ad);
  assert.ok(r.Ik1min <= b.Ik1min * 1.001, `${ad}: otomatik kesme tek trafonun (küçük) akımıyla denetlenir`);
  const boq = projectBoq(O.P.list, null, O.P.source).rows, cost = costQuantities(O.P.list, null, O.P.source).rows, boy = 8 * 10 + O.P.list[0].circuits.reduce((s, c) => s + c.n * c.L, 0);
  for (const q of [boq, cost]) near(q.filter((x) => x.unit === 'm').reduce((s, x) => s + x.qty, 0), boy, 1e-9, `${ad} kablo`);
  return m;
}
const has = (F, re) => F.some((f) => re.test(`${f.code} ${f.message}`));
const eski = (F) => ({ ik: has(F, /Ik maks eski/), trafo: has(F, /projedeki trafolarla uyuşmuyor|şebeke S"k/), pafta: has(F, /NET\.PAFTA/), not: has(F, /TOPRAK\.NOT/) });
const TEMIZ = { ik: false, trafo: false, pafta: false, not: false };

test('başlangıç: el hesabı ile bütün yerler aynı, eskiyen ve denetlenemeyen koruma sonucu yok', async () => {
  const O = ortam(); karsilastir(O, ikADP(1600, 14, 1600, 14, 500), 'başlangıç');
  assert.deepEqual(eski(O.kod()), TEMIZ); assert.deepEqual(O.kod().filter((f) => /^(PROT|TOPRAK|OG)\./.test(f.code) && f.severity !== 'info').map((f) => f.message), []);
  // OG tarafı: trafo dayanım akımı I = U/(√3(Zt + Zs)) ve OG anma akımı
  const T = trafoCalc(O.P.ext.mvprot.devices[2]); near(T.Ith1, (34.5 / (RT3 * ((0.06 * 34.5 ** 2) / 1.6 + 34.5 ** 2 / 500))) * 1000, 1e-9); near(T.Ir1, 1600 / (RT3 * 34.5), 1e-9);
  const eg = egCalc(O.P.ext.earthgrid); near(eg.Rg, sverak(60, 2 * 7 * L + 36, L * L, 0.5), 1e-9); near(eg.GPR, 600 * eg.Rg, 1e-9); near(eg.UE, 0.6 * 1000 * eg.Rg, 1e-9);
  const s = await rapor(O.P); assert.doesNotMatch(s, /Koruma koordinasyonu|Topraklama ağı|OG kablo/);
  assert.ok(projectBoq(O.P.list, null, O.P.source).notes.some((n) => /1\.600 kVA, TR2 1\.600 kVA/.test(n)));
});

test('S"k yarılanır: iki trafonun şebekesi birlikte değişmeden sessiz kalınmaz; yenilenince her yer aynı', async () => {
  const O = ortam(); O.P.source.SkQ = 250;
  assert.ok(ikADP(1600, 14, 1600, 14, 250) < ikADP(1600, 14, 1600, 14, 500));
  karsilastir(O, ikADP(1600, 14, 1600, 14, 250, 500), 'yalnız proje kaynağı');
  assert.deepEqual(eski(O.kod()), { ik: true, trafo: false, pafta: true, not: false }); // çalışma trafosu hâlâ TR2 ile (500 MVA) eşleşir
  const fark = () => currentModel().issues.filter((i) => i.code === 'skqDiffer').length; assert.equal(fark(), 1, 'iki pencere farklı S"kQ taşıyor');
  const n = netOf(); n.sources[0].params.SkQmax = 250; commitNet(n, 'TR2 şebekesi'); assert.equal(fark(), 0);
  karsilastir(O, ikADP(1600, 14, 1600, 14, 250), 'iki trafo');
  assert.deepEqual(eski(O.kod()), { ik: true, trafo: true, pafta: true, not: false }); assert.match(await rapor(O.P), /Ik maks eski/);
  const st = O.P.ext.mvprot; st.devices[2].SkQ = 250; st.pairs.ag.Imax = Math.round(ikSources(st, O.P).find((s) => s.key === 'bus').I); O.pafta();
  assert.deepEqual(eski(O.kod()), TEMIZ); assert.doesNotMatch(await rapor(O.P), /Ik maks eski/);
  O.c.go('U', 'U'); assert.equal(netOf().sources[0].params.SkQmax, 500); karsilastir(O, ikADP(1600, 14, 1600, 14, 250, 500), 'geri al');
  O.c.go('REDO', 'REDO'); karsilastir(O, ikADP(1600, 14, 1600, 14, 250), 'yinele'); assert.equal(stalePages().length, 0);
});

test('TR2 2000 kVA olur: kesme kapasitesi, aşırı yük ve koruma çalışması yeni trafoyla', () => {
  const O = ortam(), n = netOf(); Object.assign(n.sources[0].params, { Sr: 2000, Pk: 18 }); commitNet(n, '2000 kVA');
  const Ik = ikADP(1600, 14, 2000, 18, 500); karsilastir(O, Ik, '2000 kVA'); assert.ok(Ik > 80);
  O.P.list[0].Icn = 80; assert.equal(panelStatus(O.P.list[0], O.m().get('ADP')).status, 'bad'); assert.match(panelCsv(O.P.list[0], O.P.list, O.P.source), /Kesme kapasitesi/);
  assert.equal(eski(O.kod()).pafta, true); O.pafta(); assert.equal(eski(O.kod()).pafta, false);
  // ikisi de 2000 yapılırsa çalışmadaki 1600 kVA'lık trafonun projede karşılığı kalmaz
  O.P.source.Sr = 2000; assert.equal(eski(O.kod()).trafo, true);
  assert.ok(computeAll().net.warnings.some((w) => /1 ek kaynak/.test(w)));
  // toplam 4000 kVA: 4100 kW kesin aşırı yük, tek trafodan ikiye çıkınca susmaz
  O.P.list[0].circuits[0].P = 3800; assert.ok(panelStatus(O.P.list[0], O.m().get('ADP')).level.some((x) => x.code === 'PNL.TRAFO' && x.bad));
});

test('34,5 → 15,8 kV: yalnız bir yerde değişen gerilim denetimi düşürmez, "kontrol edilemedi" yazılır', async () => {
  const O = ortam(), [r1, r2, t1] = O.P.ext.mvprot.devices, prot = () => O.kod().filter((f) => f.code === 'PROT.INPUT' && f.severity === 'unchecked').length;
  t1.U1 = 15.8; assert.ok(prot() > 0); assert.match(await rapor(O.P), /TR1 kontrol edilemedi \(listede trafonun üstünde 15,8 kV koruma cihazı yok\)/);
  r1.U = r2.U = 15.8; assert.equal(prot(), 0);
  // aynı ayarla ani akım artık röleyi açtırır: 10·Ir1 = 10·1600/(√3·15,8) = 585 A < 700 A; I> 60 A / 0,6 s > 0,1 s → açmaz
  const C = coordinate(O.P.ext.mvprot).trafos[0]; near(C.calc.Ir1, 1600 / (RT3 * 15.8), 1e-9); assert.equal(C.checks.find((x) => x.key === 'inrush').status, 'ok');
  r2.ph.I2.Is = 500; assert.equal(coordinate(O.P.ext.mvprot).trafos[0].checks.find((x) => x.key === 'inrush').status, 'bad');
  r2.ph.I1.Is = ''; assert.ok(has(O.kod(), /I> akım ayarı/)); assert.ok(!coordinate(O.P.ext.mvprot).pairs[1].cases.some((c) => c.status === 'ok'));
});

test('OG kablosu ve toprak: yük artar, özdirenç büyük ölçülür; pencere, MESAJLAR, rapor ve çizim notu birlikte değişir', async () => {
  const O = ortam(), s = O.P.ext.thermeq.studies[0], I = rateCable(s.cable, s.inst).I;
  s.inst.rhoSoil = 2.5; const I2 = rateCable(s.cable, s.inst).I; assert.ok(I2 < I, 'kötü toprakta akım kapasitesi düşer');
  s.Iload = (I + I2) / 2; assert.ok(has(O.kod(), /^OG\.KABLO.*>/)); assert.match(await rapor(O.P), /OG kablo 1: yük akımı/);
  s.Iload = ''; assert.match(await rapor(O.P), /yük akımı girilmedi/);
  const g = O.P.ext.earthgrid, R0 = egCalc(g).Rg; g.rho = 480;
  near(egCalc(g).Rg, 8 * R0, 1e-9); const F = O.kod(); assert.ok(has(F, /TOPRAK\.UTP/) && has(F, /TOPRAK\.NOT/)); assert.match(await rapor(O.P), /Em = .* > UTp/);
  // üstüne çizmek eski notu geçersiz kılmaz: eski not silinene kadar bildirilir (g-tam19 bulgu 16)
  O.agCiz(); assert.equal(eski(O.kod()).not, true); O.doc.deleteIds('sil', gridNoteStale(O.doc, egCalc(g))); assert.equal(eski(O.kod()).not, false);
});

test('jeneratöre aktarma: en küçük akım jeneratörünki, en büyük akım iki trafonunki', () => {
  const O = ortam(), n = netOf(); n.sources.push(structuredClone(GEN)); commitNet(n, 'G1');
  const N = netOf(); N.modes = suggestModes(currentModel()); commitNet(N, 'modlar');
  const Xd = (0.12 * 400 ** 2) / 1000e3, KG = 1.1 / (1 + 0.12 * 0.6), Ik1 = (0.9 * RT3 * 400) / (KG * Math.hypot(2.5 * 0.15 * Xd, 2.5 * Xd));
  const m = O.m(); near(m.get('ADP').Ik1min, Ik1, 2e-3); near(m.get('ADP').Ik3, ikADP(1600, 14, 1600, 14, 500), 2e-3);
  assert.ok(projectBoq(O.P.list, null, O.P.source).notes.some((x) => /G1 1\.000 kVA/.test(x)));
});

test('.vcad ve DXF gidiş-dönüşü: sonuçlar, pafta ve not aynı; eskime sonradan da bulunur', async () => {
  const O = ortam(), iz = (P) => JSON.stringify([...computeProject(P.list, P.source)].map(([k, r]) => [k, r.Ik3, r.Ik1min, r.trafo, r.rows.map((x) => [x.I, x.pct, x.IzC])])), s0 = iz(O.P);
  const d = decodeVcad(encodeVcad(O.doc.toNative({ panels: O.P }), { zip: true }).data).obj, doc = new CadDocument(); doc.loadNative(d, 'a.vcad');
  const back = await dxfRoundtrip(O.doc);
  assert.deepEqual(stalePages(back), []); assert.deepEqual(gridNoteStale(back, egCalc(O.P.ext.earthgrid)), []);
  setHost({ ...getHost(), modelDoc: doc, doc, project: () => d.panels });
  assert.equal(iz(d.panels), s0); assert.deepEqual(eski(evaluate({ doc, project: d.panels }).findings), TEMIZ);
  d.panels.ext.earthgrid.rho = 200; d.panels.source.Sr = 1000;
  assert.equal(gridNoteStale(back, egCalc(d.panels.ext.earthgrid)).length, 1); assert.deepEqual(eski(evaluate({ doc, project: d.panels }).findings), { ik: true, trafo: false, pafta: true, not: true });
});

test('aylık reaktif ceza: eksik okuma "aşılmadı" değildir; sınır aşımı el hesabıyla', () => {
  const rows = [{ period: 'Ocak', Wa: 400000, Wri: 90000, Wrc: 2000, priceInd: 1.5 }, { period: 'Şubat', Wa: 380000, Wri: null, Wrc: 1500 }], A = analyzeReactive({ rows, group: 'og' });
  assert.equal(reactiveVerdict(A), 'over'); near(A.periods[0].ri, 22.5, 1e-12); near(A.totals.penalty, 90000 * 1.5, 1e-12); assert.equal(A.totals.missingReadings, 1); assert.equal(A.totals.ri, null);
  assert.equal(reactiveVerdict(analyzeReactive({ rows: [rows[1]], group: 'og' })), 'unknown');
});
