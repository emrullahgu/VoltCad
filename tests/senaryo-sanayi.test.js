// Uçtan uca sanayi tesisi: 1000 kVA trafo, ana dağıtım panosu, iki motor panosu (biri bara kanalıyla), yıldız-üçgen ve frekans
// çeviricili motorlar, kompanzasyon, harmonik, KGK, jeneratör, tava, seçicilik, kısa devre, ısıl, DC kumanda, ark etiketi.
// Sonra proje gerçek projedeki gibi değişir; her değişiklikten sonra aynı değeri gösteren yerler karşılaştırılır.
// Beklenen değerler buradaki el bağıntılarıyla bulunur; program modülleri yalnız sonuç tarafındadır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { setHost, getHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel, computeProject, panelStatus, panelCsv, setPanelSc } from '../src/panel.js';
import { renamePanel, renamePanelData } from '../src/panelkeys.js';
import { normalizeNet } from '../src/net/model.js';
import { suggestModes } from '../src/net/opmodes.js';
import { projectBusways } from '../src/net/busway.js';
import { dimensionCsv, applyDimension } from '../src/net/dimension.js';
import { evaluate } from '../src/rules.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { networkLosses } from '../src/losses.js';
import { electricalReport } from '../src/elreport.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { labelData, labelEntities, LABEL_LAYER } from '../src/arcflash/labels.js';
import { normalizeBusCfg } from '../src/arcflash/study.js';
import { commitNet, currentModel, netOf } from '../src/ext/netmodel.js';
import { computeSc } from '../src/ext/sc2.js';
import { runDimension } from '../src/ext/dimension.js';
import { computeAll } from '../src/ext/losses.js';
import { computeArc } from '../src/ext/arcflash.js';
import { computeLoadFlow } from '../src/ext/loadflow.js';
import { computeHarmFlow } from '../src/ext/harmflow.js';
import { computeMotorStart } from '../src/ext/motorstart.js';
import { computeSc as dcSc, computeBattery, dcState } from '../src/ext/dcsys.js';
import { ikDriftText } from '../src/ext/tccview.js';
import { panelTotals } from '../src/agent/tools/elec-panel.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const RT3 = Math.sqrt(3);
// ---------------------------------------------------------------- el bağıntıları
const ZQ = (1.1 * 400 ** 2) / 500e6, XQ = 0.995 * ZQ, RQ = 0.1 * XQ;
const ZT = (0.06 * 400 ** 2) / 1000e3, RT = (10500 * 400 ** 2) / 1000e3 ** 2, XT = Math.sqrt(ZT ** 2 - RT ** 2);
const KT = (0.95 * 1.1) / (1 + (0.6 * XT * 1000e3) / 400 ** 2);
const ZF = { R: 10 / (56 * 960), X: (0.08 * 10) / 1000 / 4 }; // 4×240, 10 m
const ik3 = (R, X) => (1.1 * 400) / RT3 / Math.hypot(R, X) / 1000;
const A1 = { R: RQ + KT * RT + ZF.R, X: XQ + KT * XT + ZF.X }; // proje trafosu + besleme (ADP barasına kadar)
const A2 = { R: RQ + KT * RT, X: XQ + KT * XT }; // ikinci trafo doğrudan baraya
const par = (a, b) => { const d = { R: a.R + b.R, X: a.X + b.X }, m = d.R ** 2 + d.X ** 2, n = { R: a.R * b.R - a.X * b.X, X: a.R * b.X + a.X * b.R }; return { R: (n.R * d.R + n.X * d.X) / m, X: (n.X * d.R - n.R * d.X) / m }; };

const mot = (no, desc, P, eta, cos, kst, L, cable, S, x = {}) => ({ no, desc, kind: 'motor', phase: '3F', P, eta, cos, kst, L, cable, S, curve: 'D', In: 0, rcd: false, ...x });
const BW = { type: 'BK630', name: 'BK630', mat: 'Al', In: 630, R20: 0.09, X: 0.04, Rpe: 0.1, Icw: 40, tcw: 1, Ipk: 84 };
function proje() {
  const base = (name, x) => ({ ...newPanel(), name, circuits: [], mainKind: 'MCCB', supply: 'trafo', ks: 0.8, Icn: 36, ...x });
  return { cur: 0, ext: {}, source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, c: 1.1 }, list: [
    base('ADP', { method: 'E', feeder: { cable: '4x(4x240)', L: 10, S: 240, Spe: 240, n: 4, mat: 'Cu', method: 'E' }, circuits: [{ no: '1', desc: 'KGK', kind: 'diger', phase: '3F', P: 20, cos: 0.95, L: 15, cable: 'NYY 5x16', S: 16, curve: 'C', In: 0, rcd: false }] }),
    base('MCC1', { parent: 'ADP', feeder: { cable: '2x(4x185)', L: 40, S: 185, Spe: 95, n: 2, mat: 'Cu', method: 'E' }, circuits: [
      mot('1', 'Pompa', 22, 0.92, 0.86, 7, 40, 'NYY 4x16', 16, { start: 'YD' }),
      mot('2', 'Fan', 90, 0.95, 0.87, 7, 30, 'NYY 3x120+70', 120, { Spe: 70, start: 'YD', Ii: 1760 }),
      mot('3', 'Konveyör', 4, 0.86, 0.82, 6, 50, 'NYY 4x4', 4)] }),
    base('MCC2', { parent: 'ADP', feeder: { cable: 'NYY 5x16', L: 30, S: 16, mat: 'Cu', busway: { ...BW } }, circuits: [
      mot('1', 'Kompresör', 55, 0.94, 0.87, 7, 35, 'NYY 3x50+25', 50, { Spe: 25, start: 'VFD', pfIn: 0.95, curve: 'C' }),
      mot('2', 'Mikser', 11, 0.9, 0.85, 7, 25, 'NYY 4x6', 6)] })] };
}
const TR2 = { id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 1000, uk: 6, Pk: 10.5 } };
const GEN = { id: 'G1', kind: 'gen', name: 'G1', bus: 'ADP', role: 'backup', params: { Ur: 400, Sr: 200, xd2: 12, cosr: 0.8, RGX: 0.15 } };
function ortam(P = proje()) {
  const c = cizim();
  setHost({ ...getHost(), modelDoc: c.doc, project: () => P, setProject: (p) => { P = p; }, saveProject() {} });
  return { c, doc: c.doc, get P() { return P; }, m: () => computeProject(P.list, P.source) };
}
const kaynak = (...sources) => commitNet(normalizeNet({ system: 'TN-S', sources }), 'kaynak');
const kodlar = (O) => evaluate({ doc: O.doc, project: O.P }).findings;

/** Aynı değeri gösteren yerler: pano cetveli ↔ kısa devre ↔ boyutlandırma ↔ yük akışı ↔ metraj ↔ maliyet ↔ CSV ↔ asistan */
function karsilastir(O, ad) {
  const m = O.m(), { R } = computeSc({ motors: 'off' }), D = runDimension({}), list = O.P.list;
  for (const b of R.buses) near(m.get(b.name).Ik3, b.Ik3max / 1000, 6e-3, `${ad} ${b.name} Ik3`);
  assert.deepEqual(D.issues, [], ad);
  if (!O.P.ext.dimension) assert.equal(D.rows.length, [...m.values()].reduce((s, r) => s + r.rows.length, 0), 'hiçbir satır sessizce düşmedi');
  for (const r of D.rows) {
    const q = m.get(r.pano).rows.find((x) => String(x.no) === r.no), k = `${ad} ${r.pano}/${r.no}`;
    if (r.changed) continue; // önerilen yeni kesit: satırdaki kabloyla karşılaştırılmaz
    near(r.criteria.c4.pct / r.Ib, q.pct / q.I, 0.02, `${k} %e/A`);
    near(r.criteria.c1.Iz, q.IzC, 1e-9, `${k} Iz`);
    near(r.criteria.c3.Zs, q.loop.Zs, 0.05, `${k} Zs`); // motorsuz pano zinciri ile zarf arasındaki 1,05 eşiği
  }
  for (const p of list) assert.equal(panelTotals(p, m.get(p.name)).icn_ok, panelStatus(p, m.get(p.name)).level.every((x) => x.code !== 'PNL.ICN'), `${ad} asistan ${p.name}`);
  const boq = projectBoq(list, null, O.P.source).rows, cost = costQuantities(list, null, O.P.source).rows;
  const L = list.reduce((s, p) => s + p.feeder.L * (p.feeder.n || 1) + p.circuits.reduce((a, c) => a + c.L, 0), 0);
  for (const rows of [boq, cost]) near(rows.filter((r) => r.unit === 'm').reduce((s, r) => s + r.qty, 0), L, 1e-9, `${ad} kablo boyu`);
  assert.ok(computeLoadFlow().L.converged, `${ad} yük akışı`);
  return { m, D, R };
}

test('başlangıç: el hesabı ile bütün yerler aynı', () => {
  const O = ortam(), { m } = karsilastir(O, 'başlangıç');
  near(m.get('ADP').Ik3, ik3(A1.R, A1.X), 1e-3);
  near(m.get('MCC1').Ik3, ik3(A1.R + 40 / (56 * 370), A1.X + 0.0016), 1e-3);
  near(m.get('MCC2').Ik3, ik3(A1.R + 0.0027, A1.X + 0.0012), 1e-3); // bara kanalı 30 m
  near(m.get('MCC1').rows[0].I, 22000 / 0.92 / (RT3 * 400 * 0.86), 1e-9);
  for (const p of O.P.list) assert.deepEqual([p.name, panelStatus(p, m.get(p.name)).bad, panelStatus(p, m.get(p.name)).status], [p.name, [], 'ok']);
});

test('değişiklik: motor 22 → 37 kW; pano 40 m uzaklaşır', () => {
  const O = ortam(), c = O.P.list[1].circuits[0];
  c.P = 37;
  let { m } = karsilastir(O, '37 kW');
  const I = 37000 / 0.92 / (RT3 * 400 * 0.86), r = m.get('MCC1').rows[0];
  near(r.I, I, 1e-9); assert.equal(r.InUsed, 80);
  assert.equal(r.okIz, false); assert.ok(panelStatus(O.P.list[1], m.get('MCC1')).bad.includes('1'), '16 mm² artık yetmez, eski "uygun" kalmaz');
  near(m.get('MCC1').Pk, 37 / 0.92 + 90 / 0.95 + 4 / 0.86, 1e-9);
  applyDimension(O.P, runDimension({}));
  ({ m } = karsilastir(O, '37 kW boyutlandırıldı'));
  assert.ok(c.S > 16 && c.cable.includes(String(c.S))); assert.equal(m.get('MCC1').rows[0].okIz, true);
  assert.equal(O.P.list[2].feeder.S, 16, 'bara kanalının satırındaki eski kesit boyutlandırılmaz');
  const e0 = m.get('MCC1').feed.pct;
  O.P.list[1].feeder.L = 80;
  ({ m } = karsilastir(O, '+40 m'));
  near(m.get('MCC1').feed.pct, 2 * e0, 1e-9); near(m.get('ADP').rows.find((x) => x.no === '→MCC1').pct, 2 * e0, 1e-3);
  near(m.get('MCC1').Ik3, ik3(A1.R + 80 / (56 * 370), A1.X + 0.0032), 1e-3);
});

test('ikinci trafo paralel: kesme kapasitesi, seçicilik ve bara kanalı iki trafonun akımıyla denetlenir; geri al / yinele', async () => {
  const O = ortam();
  kaynak(TR2);
  const { m } = karsilastir(O, 'TR2'), Z = par(A1, A2), Ik = ik3(Z.R, Z.X);
  near(m.get('ADP').Ik3, Ik, 2e-3); assert.ok(Ik > 36, 'el hesabı: 36 kA yetmez');
  assert.equal(panelStatus(O.P.list[0], m.get('ADP')).status, 'bad');
  assert.ok(kodlar(O).some((f) => f.code === 'PNL.ICN' && f.refs.panel === 'ADP' && /KISADEVRE/.test(f.message)));
  assert.match(panelCsv(O.P.list[0], O.P.list, O.P.source), /UYGUN DEĞİL — Kesme kapasitesi/);
  near(m.get('ADP').Ik, Ik * 1000, 2e-3, 'seçicilik akımı');
  const bw = projectBusways(O.P, m)[0]; // kanal başı = ADP barası
  near(bw.check.sc.IkStart, Ik, 2e-3); assert.equal(bw.check.checks.icw, false, 'Icw 40 kA yetmez');
  assert.ok((await electricalReport(O.P.list, {}, O.P.source)).length > 5000);
  assert.ok(computeAll().net.warnings.some((w) => /1 ek kaynak/.test(w)));
  O.c.go('U'); near(O.m().get('ADP').Ik3, ik3(A1.R, A1.X), 1e-3); assert.equal(panelStatus(O.P.list[0], O.m().get('ADP')).status, 'ok');
  O.c.go('REDO'); near(O.m().get('ADP').Ik3, Ik, 2e-3);
  // başka bir pano listesi (asistan taslağı) çizimin ağına bağlanmaz
  near(computeProject([O.P.list[0]], O.P.source).get('ADP').Ik3, ik3(A1.R, A1.X), 1e-3);
});

test('kaynak verisi eksik ikinci besleme: "uygun" verilmez, kesin uygunsuzluk korunur', () => {
  const O = ortam();
  kaynak({ ...TR2, kind: 'grid', params: { Un: 400, SkQmax: null } });
  let r = O.m().get('ADP');
  assert.equal(r.Ik3, null); assert.equal(panelStatus(O.P.list[0], r).status, 'unchecked'); assert.equal(panelTotals(O.P.list[0], r).icn_ok, null);
  O.P.list[0].Icn = 10; r = O.m().get('ADP'); assert.equal(panelStatus(O.P.list[0], r).status, 'bad');
});

test('jeneratöre aktarma: otomatik kesme jeneratörün küçük akımıyla denetlenir', () => {
  const O = ortam();
  kaynak(GEN);
  const N = netOf(); N.modes = suggestModes(currentModel()); commitNet(N, 'modlar');
  const { m, R } = karsilastir(O, 'jeneratör');
  // Z1 = RG + jX"d, Z0 = 0,5·Z1 (docs/features/sc2.md kabulü), KG ile; Ik1min = cmin·√3·Un / |2·Z1 + Z0|
  const Xd = (0.12 * 400 ** 2) / 200e3, KG = 1.1 / (1 + 0.12 * 0.6), Ik1 = (0.9 * RT3 * 400) / (KG * Math.hypot(2.5 * 0.15 * Xd, 2.5 * Xd));
  near(R.buses.find((b) => b.name === 'ADP').Ik1min, Ik1, 1e-3);
  near(m.get('ADP').Ik1min, Ik1, 2e-3);
  const r = m.get('MCC2').rows[0]; // C100: Ia = 1000 A; panoda döngü jeneratörünki
  near(r.loop.Zs, m.get('MCC2').Ze + Math.hypot(1.2 * 35 / 56 * (1 / 50 + 1 / 25), 2 * 0.08 * 35 / 1000), 1e-9);
  assert.ok(m.get('MCC2').Ze > 4 * 0.0176, 'trafo döngüsü değil');
  near(m.get('ADP').Ik3, ik3(A1.R, A1.X), 1e-3, 'en büyük akım trafonunki kalır');
  O.P.list[2].circuits[0].curve = 'D'; // 2000 A gerekir, jeneratör sağlayamaz
  const s = panelStatus(O.P.list[2], O.m().get('MCC2')); assert.deepEqual(s.bad, ['1']);
});

test('bara kanalı: boyutlandırma ve kayıp satırdaki eski kablo kesitini kullanmaz', () => {
  const O = ortam(), D = runDimension({}), r = D.rows.find((x) => x.no === '→MCC2');
  // R = 0,09·30/1000 = 2,7 mΩ, X = 1,2 mΩ; cosφ panodan
  const q = O.m().get('MCC2'), s = Math.sqrt(1 - q.cos ** 2);
  near(q.feed.pct, (100 * RT3 * q.It * (0.0027 * q.cos + 0.0012 * s)) / 400, 1e-9);
  near(r.criteria.c4.pct, q.feed.pct, 1e-3); near(r.Ib, Math.max(q.It, q.Imax), 1e-3); // düşüm dengeli akımla, aşırı yük en yüklü fazla: ikisi de PANO ile aynı
  assert.equal(r.criteria.c1.Iz, 630); assert.equal(r.changed, false); assert.equal(r.cable, 'BK630');
  assert.ok(!Object.values(r.criteria).some((c) => c.status === 'bad'));
  const satir = dimensionCsv(D).split('\r\n').find((x) => x.includes('→MCC2')); assert.doesNotMatch(satir, /5x16|"16"/);
  delete O.P.list[2].feeder.busway.Icw;
  assert.match(runDimension({}).rows.find((x) => x.no === '→MCC2').criteria.c2.lines.join(), /Icw yok/);
  // kayıp: 3·I²·R, 20 °C sabit
  const lo = networkLosses(O.P.list, O.m(), { thetaMode: 'fixed', theta: 20 }, { source: O.P.source }), it = lo.items.find((i) => i.key === 'c:ADP:→MCC2:k');
  near(it.P, 3 * q.It ** 2 * 0.0027, 2e-3); assert.match(it.label, /BK630/); assert.equal(it.S, '');
});

test('frekans çevirici: panoda kilitli rotor akımı aranmaz; yıldız-üçgen ve doğrudan yol vermede aranır', () => {
  const O = ortam(), r = O.m().get('MCC2').rows; // C100, ani açmama 500 A; 7 × 97 A olsaydı "uygun değil"
  near(r[0].motor.Ist, r[0].I, 1e-9); assert.equal(r[0].motor.ok, true);
  near(r[1].motor.Ist, 7 * r[1].I, 1e-9);
  O.P.list[2].circuits[0].start = ''; assert.equal(O.m().get('MCC2').rows[0].motor.ok, false);
});

test('ark etiketi: sonuç değişince çizimdeki etiket eski diye bildirilir; .vcad ve DXF işareti taşır', async () => {
  const O = ortam();
  O.P.ext.arcflash = { version: 1, settings: { engineer: 'A. B.' }, buses: { 'P:ADP': { ...normalizeBusCfg({}, 400), prot: { src: 'manual', id: '', t_s: 0.2, ratio: '', tOpen_s: '' } } } };
  const ent = computeArc().R.buses.find((b) => b.id === 'P:ADP'), L = labelData(ent, O.P.ext.arcflash.settings, { version: '1', date: '2026-01-01' });
  assert.ok(L.ok, L.reason);
  O.doc.addLayer(LABEL_LAYER, '#ff8000'); O.doc.addEntities('etiket', labelEntities(L, {}));
  const eski = () => computeArc().R.issues.filter((i) => i.code === 'ARC.LABEL');
  assert.deepEqual(eski(), []);
  kaynak(TR2);
  assert.deepEqual(eski().map((i) => [i.severity, i.busId]), [['error', 'P:ADP']]);
  assert.ok(kodlar(O).some((f) => f.code === 'ARC.LABEL' && f.severity === 'error'));
  const isaret = (d) => d.order.map((id) => d.items.get(id).e._arc).filter(Boolean);
  assert.equal(isaret(O.doc).length, 1);
  assert.deepEqual(isaret(await dxfRoundtrip(O.doc)), isaret(O.doc));
  // kaydet / aç: ağ, etüt ve sonuç aynı
  const s0 = JSON.stringify([...O.m()].map(([k, r]) => [k, r.Ik3, r.Ze, r.Pt, r.rows.map((x) => [x.I, x.pct, x.IzC])]));
  const d = decodeVcad(encodeVcad(O.doc.toNative({ panels: O.P }), { zip: true }).data).obj, doc = new CadDocument();
  doc.loadNative(d, 'a.vcad');
  setHost({ ...getHost(), modelDoc: doc, doc, project: () => d.panels });
  assert.equal(JSON.stringify([...computeProject(d.panels.list, d.panels.source)].map(([k, r]) => [k, r.Ik3, r.Ze, r.Pt, r.rows.map((x) => [x.I, x.pct, x.IzC])])), s0);
  assert.deepEqual(isaret(doc), isaret(O.doc)); assert.equal(eski().length, 1);
});

test('TCC: panodan alınan Ik eskiyince söylenir', () => {
  const O = ortam(), r = O.m().get('ADP');
  const st = { Ik: { max: Math.round(r.Ik3 * 1000), min: Math.round(r.Ik1min), from: 'pano', panel: 'ADP' } };
  assert.equal(ikDriftText(st), '');
  kaynak(TR2); assert.match(ikDriftText(st), /ADP.*Ik al/);
  assert.equal(ikDriftText({ Ik: { ...st.Ik, from: '' } }), '', 'elle girilen değer kullanıcınındır');
});

test('pano adı değişir: ikinci trafo, kompanzasyon, kalkış sırası, ark ve boyutlandırma ayarları panoda kalır', () => {
  const O = ortam();
  commitNet(normalizeNet({ system: 'TN-S', sources: [TR2], buses: [{ name: 'ADP', sys: 'TN-S' }], switches: { 'M:ADP': { poles: 4 }, 'B:ADP/→MCC1': { poles: 3 } }, cep: { bus: 'ADP' }, loadConn: { 'C:ADP/1': { conn: 'abc' } },
    modes: [{ id: 'N', name: 'N', kind: 'normal', sw: { 'M:ADP': 'closed', 'B:ADP/→MCC2': 'closed' } }] }), 'ağ');
  O.P.ext = { loadflow: { comp: [{ bus: 'ADP', on: true, mode: 'fixed', Q: 100 }] }, motorstart: { sequence: { on: true, steps: [{ t: 0, motors: ['MCC1/1', 'MCC1/2'] }] } }, motordyn: { keys: ['MCC1/2'], motors: { 'MCC1/2': { J: 3 } } },
    arcflash: { buses: { 'P:ADP': { note: 'x' } } }, dimension: { dim: { scope: 'panel', panel: 'MCC1' } }, progress: { items: [{ panel: 'ADP' }] } };
  const ozet = () => { const { m, R } = karsilastir(O, 'ad'); return [[...m.values()].map((r) => [r.Ik3, r.Ze]), R.buses.map((b) => b.Ik3max).sort()]; };
  const s0 = ozet(), ren = (a, b) => renamePanel({ project: () => O.P, doc: O.doc, pn: O.P.list.find((p) => p.name === a), to: b });
  O.doc._tray3d = { sel: { 'besleme:MCC1': { on: true }, 'MCC1/1': { od: 20 }, 'ADP/1': { on: true } } };
  O.doc.addEntities('etiket', [{ type: 'TEXT', layer: LABEL_LAYER, text: '4,0 cal/cm²', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 0, y: 0, z: 0 }, textHeight: 3, _arc: { bus: 'P:ADP', E: 4 } }]);
  ren('ADP', 'ANA'); ren('MCC1', 'POMPA');
  assert.deepEqual(ozet(), s0, 'sonuç yalnız adla değişmez');
  assert.deepEqual(currentModel().issues.filter((i) => /unknownBus|stale/.test(i.code)), []);
  assert.deepEqual(Object.keys(O.doc.net.switches), ['M:ANA', 'B:ANA/→POMPA']); assert.deepEqual(O.doc.net.modes[0].sw, { 'M:ANA': 'closed', 'B:ANA/→MCC2': 'closed' });
  const x = O.P.ext;
  assert.equal(x.loadflow.comp[0].bus, 'ANA'); assert.deepEqual(x.motorstart.sequence.steps[0].motors, ['POMPA/1', 'POMPA/2']);
  assert.deepEqual([x.motordyn.keys, Object.keys(x.motordyn.motors)], [['POMPA/2'], ['POMPA/2']]); assert.deepEqual(Object.keys(x.arcflash.buses), ['P:ANA']);
  assert.equal(x.dimension.dim.panel, 'POMPA'); assert.equal(x.progress.items[0].panel, 'ADP', 'geçmiş hak ediş kaydı değişmez');
  assert.deepEqual(O.doc._tray3d.sel, { 'besleme:POMPA': { on: true }, 'POMPA/1': { od: 20 }, 'ANA/1': { on: true } }, '3B tava seçimi');
  assert.deepEqual([...O.doc.items.values()].map((i) => i.e._arc?.bus).filter(Boolean), ['P:ANA'], 'çizimdeki ark etiketi yeni adla denetlenir');
  assert.ok(!computeMotorStart().R.issues.some((i) => i.code === 'msSeqUnknown'));
  // adı başka panonun adının başı olan pano: yalnız kendi kimlikleri değişir
  const P = { list: [{ name: 'A', circuits: [{ no: '1' }] }, { name: 'A/B', circuits: [{ no: '1' }] }], ext: { faultsim: { devices: { 'C:A/1': 1, 'B:A/B/1': 2, 'M:A/B': 3, 'M:A': 4 } } } };
  renamePanelData(P, 'A', 'Z'); assert.deepEqual(Object.keys(P.ext.faultsim.devices).sort(), ['B:A/B/1', 'C:Z/1', 'M:A/B', 'M:Z']);
});

test('harmonik, kalkış, DC kumanda ve akü etütleri değişen projeyi izler', () => {
  const O = ortam(), enj = () => { const R = computeHarmFlow(); return R.S.hnet.injections.map((i) => i.name + i.I1.toFixed(1)); };
  const a = enj(); assert.equal(a.length, 1, 'yalnız frekans çeviricili motor harmonik kaynağı'); assert.match(a[0], /MCC2\/1/);
  O.P.list[2].circuits[0].P = 75; assert.notDeepEqual(enj(), a);
  dcState(); const sc = dcSc(), ak = computeBattery();
  assert.ok(sc && ak); assert.notEqual(sc.sc?.total?.Ik, 0);
});

test('ağ kancası hata verirse pano hesabı sürer', () => {
  const geri = setPanelSc(() => { throw new Error('x'); }), w = console.warn; console.warn = () => {};
  try { const P = proje(); near(computeProject(P.list, P.source).get('ADP').Ik3, ik3(A1.R, A1.X), 1e-3); } finally { console.warn = w; geri(); }
});
