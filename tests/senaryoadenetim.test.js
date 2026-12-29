// Bara kanalı bulgularının (tests/senaryoa.test.js) bağımsız denetimi: beklenen değerler buradaki el bağıntılarıyla bulunur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { setHost, getHost } from '../src/ext-api.js';
import { newPanel, computeProject, panelStatus, setPanelBusway } from '../src/panel.js';
import { projectBusways, buswayDrop, buswayIz, normalizeBuswayStore } from '../src/net/busway.js';
import { buswayWithstand } from '../src/net/withstand.js';
import { runDimension } from '../src/ext/dimension.js';
import { evaluate } from '../src/rules.js';
import { revisionImpact } from '../src/revimpact.js';
import { costQuantities } from '../src/boqcost.js';
import { catalogLinks } from '../src/spec/sartname.js';
import { cableRuns } from '../src/tray3d.js';
import { devicesFromPanel } from '../src/cabinet.js';
import { referencedIds } from '../src/catalog.js';

const near = (a, b, rel = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const BW = { type: 'BK630', name: 'BK630', mat: 'Al', In: 630, R20: 0.09, X: 0.04, Rpe: 0.1, Icw: 40, tcw: 1, Ipk: 84 };
const dev = (no, phase, P, x = {}) => ({ no, desc: 'Yük ' + no, kind: 'diger', phase, P, cos: 0.9, L: 10, cable: 'NYY 5x16', S: 16, curve: 'C', In: 0, rcd: false, ...x });
const pano = (name, circuits, x = {}) => ({ ...newPanel(), name, mainKind: 'MCCB', supply: 'trafo', ks: 1, Icn: 36, method: 'E', circuits, ...x });
const proje = (busway = BW, x = {}, ext = {}) => ({ cur: 0, ext, source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, c: 1.1 }, list: [
  pano('ADP', [dev('1', '3F', 20)], { feeder: { cable: '4x(4x240)', L: 10, S: 240, Spe: 240, n: 4, mat: 'Cu', method: 'E' } }),
  pano('TP', [dev('1', '3F', 40)], { parent: 'ADP', feeder: { cable: '2x(5x16)', n: 2, L: 30, S: 16, mat: 'Cu', busway: { ...busway } }, ...x })] });
function ortam(P) {
  const c = cizim();
  setHost({ ...getHost(), modelDoc: c.doc, project: () => P, setProject() {}, saveProject() {} });
  return { doc: c.doc, m: () => computeProject(P.list, P.source), kod: () => evaluate({ doc: c.doc, project: P }).findings };
}
const satir = (m) => m.get('ADP').rows.find((r) => r.no === '→TP');

test('virgüllü kT tablosu ve virgüllü tcw: PANO, BOYUTLANDIR ve BARAKANALI aynı değeri kullanır', () => {
  const kT = [['30', '1'], ['40', '0,9'], ['50', '0,8']], P = proje({ ...BW, kT, tcw: '0,5' }, {}, { busway: { settings: { Ta: 45, kH: 1, kM: 1 } } }), O = ortam(P), m = O.m();
  near(satir(m).IzC, 630 * 0.85); near(m.get('TP').feedAmp.IzC, 630 * 0.85);
  near(runDimension({}).rows.find((r) => r.no === '→TP').criteria.c1.Iz, 630 * 0.85);
  near(projectBusways(P, m).find((x) => x.panel === 'TP').check.rating.Iz, 630 * 0.85);
  near(buswayIz({ In: 630, R20: 0.09, kT: [[50, 0.8], [30, 1], [40, 0.9]] }, { Ta: 45 }).Iz, 630 * 0.85);
  near(buswayWithstand({ Icw: '40', tcw: '0,5' }), 8e8); near(buswayWithstand({ Icw: 40 }), 1.6e9);
  assert.equal(buswayWithstand({ Icw: 40, tcw: 'x' }), null); assert.equal(buswayWithstand({ Icw: 40, tcw: 0 }), null);
});

test('tip kimliği olmayan kopya %e = 0 ile "uygun" olmaz; okunamayan kH 1 sayılmaz', () => {
  const a = ortam(proje()).m(), { type, name, ...yalin } = BW, b = ortam(proje(yalin)).m();
  assert.ok(satir(a).pct > 0.05); near(satir(b).pct, satir(a).pct); near(b.get('TP').cumFeed, a.get('TP').cumFeed);
  assert.equal(normalizeBuswayStore({ settings: { kH: '' } }).settings.kH, 1);
  const P = proje(BW, {}, { busway: { settings: { Ta: 30, kH: 'x' } } }), m = ortam(P).m();
  assert.ok(m.get('TP').feedAmp.izMiss.includes('kH')); assert.equal(panelStatus(P.list[0], m.get('ADP')).status, 'unchecked');
});

test('eksik çıkış listesi gerilim düşümünü küçültmez', () => {
  const bw = { ...BW, L: 60 }, uc = buswayDrop({ bw, I: 300 }).dU;
  near(buswayDrop({ bw, I: 300, taps: [{ pos: 60, I: 100 }] }).dU, uc);
  near(buswayDrop({ bw, I: 300, taps: [{ pos: 0, I: 0 }] }).dU, uc);
  near(buswayDrop({ bw, I: 300, taps: [{ pos: 30, I: 300 }] }).dU, uc / 2);
});

test('revizyon karşılaştırması: her revizyonun bulguları kendi Ta / kH ayarıyla, açık projeninkiyle değil', () => {
  const s = (kH) => ({ busway: { settings: { Ta: 30, kH, kM: 1 } } }), acik = setPanelBusway(() => ({ Ta: 30, kH: 0.05, kM: 1 }));
  try {
    const f = (a, b) => revisionImpact({ old: { project: proje(BW, {}, s(a)) }, new: { project: proje(BW, {}, s(b)) } }).findings;
    const kotu = f(1, 0.05), ayni = f(1, 1);
    assert.ok(kotu.added.length > 0 && kotu.after > kotu.before, 'yeni revizyonun kH değeri bulgu doğurur');
    assert.deepEqual(ayni.added, []); assert.equal(ayni.before, kotu.before, 'eski revizyon açık projeden etkilenmez');
  } finally { acik(); }
});

test('besleme %e sınırı en yüklü fazda da aranır (kök ve tali pano), dengeli yükte değişmez', () => {
  // tek fazda 10 kW, 5x10 mm² Cu: ΔUfaz = 2·I·R (cosφ = 1, X etkisiz); dengeli değer bunun altıda biri
  const I = 10000 / (400 / Math.sqrt(3));
  const mk = (tali, circuits) => { const f = { cable: 'NYY 5x10', L: 60, S: 10, Spe: 10, mat: 'Cu', method: 'E' }; const P = proje(); P.list[1].circuits = circuits; P.list[1].feeder = f; if (!tali) { P.list = [P.list[1]]; delete P.list[0].parent; } return P; };
  for (const tali of [false, true]) {
    const P = mk(tali, [dev('1', 'L1', 10, { cos: 1, cable: 'NYM 3x10', S: 10 })]), O = ortam(P), r = O.m().get('TP'), k = O.kod().filter((x) => ['PNL.FEEDVD', 'PNL.VD'].includes(x.code));
    near(r.feed.pctMax, (100 * 2 * I * r.feed.R) / (400 / Math.sqrt(3)), 1e-6);
    assert.ok(r.feed.pct < 3 && r.feed.pctMax > 3, `${r.feed.pct} ${r.feed.pctMax}`);
    assert.equal(k.length, 1); assert.equal(k[0].code, tali ? 'PNL.VD' : 'PNL.FEEDVD'); assert.equal(k[0].refs.panel, tali ? 'ADP' : 'TP'); assert.match(k[0].message, /en yüklü fazda L1/);
    assert.equal(panelStatus(P.list[0], O.m().get(P.list[0].name)).status, 'bad'); // tali besleme üst panonun satırıdır
    const D = ortam(mk(tali, ['L1', 'L2', 'L3'].map((f, i) => dev(String(i + 1), f, 10 / 3, { cos: 1, cable: 'NYM 3x10', S: 10 }))));
    assert.equal(D.kod().filter((x) => ['PNL.FEEDVD', 'PNL.VD'].includes(x.code)).length, 0);
  }
});

test('bara kanalı satırında eski kablo: tava doluluğu ve pano klemensi sayılmaz, kabloya dönünce geri gelir', () => {
  const P = proje(), O = ortam(P); P.list[1].circuits.push(dev('2', '3F', 10, { busway: { ...BW }, L: 12 }));
  const anahtar = () => cableRuns(O.doc, P).map((r) => `${r.panel}/${r.no}`).sort();
  const klemens = () => devicesFromPanel(P.list[1], O.m().get('TP'), {}).filter((d) => d.kind === 'TERMINAL').length;
  const giris = () => devicesFromPanel(P.list[1], O.m().get('TP'), {}).flatMap((d) => d.wires || []).filter((w) => w.feed).length;
  assert.deepEqual(anahtar(), ['ADP/1', 'TP/1']); assert.equal(klemens(), 5); assert.equal(giris(), 0);
  delete P.list[1].circuits[1].busway; delete P.list[1].feeder.busway;
  assert.deepEqual(anahtar(), ['ADP/1', 'TP/1', 'TP/2', 'TP/null']); assert.equal(klemens(), 10); assert.equal(giris(), 1);
});

test('keşif ile şartname kayıt bağlantısı: aynı kalem, aynı metre (bara kanalı ↔ kablo)', () => {
  const lookup = (id) => (id === 'BK630' ? { id, kind: 'BUSWAY' } : id === 'KBL' ? { id, kind: 'CABLE' } : null);
  const P = proje({ ...BW, L: '12,5' }); P.list[1].feeder.cableCatalogId = 'KBL'; delete P.list[1].feeder.L;
  const O = ortam(P), bak = () => [catalogLinks(P.list, [], P.source, lookup).uses, costQuantities(P.list, O.doc, P.source).rows];
  let [u, q] = bak();
  const kalem = (id) => [...u].filter(([, l]) => l.some((x) => x.id === id));
  assert.equal(kalem('KBL').length, 0); assert.equal(kalem('BK630').length, 1);
  assert.deepEqual(kalem('BK630')[0][1][0], { id: 'BK630', qty: 12.5, byPanel: { TP: 12.5 } });
  near(q.find((r) => r.key === kalem('BK630')[0][0]).qty, 12.5);
  delete P.list[1].feeder.busway; P.list[1].feeder.L = 30; [u, q] = bak();
  assert.equal(kalem('BK630').length, 0); assert.equal(kalem('KBL')[0][1][0].qty, 60);
  near(q.find((r) => r.key === kalem('KBL')[0][0]).qty, 60);
});

test('rapordaki katalog başvuruları: eski kablonun değil bara kanalının kaydı', () => {
  const P = proje(); P.list[1].feeder.cableCatalogId = 'KBL';
  assert.deepEqual(referencedIds(P, [], (id) => id === 'BK630'), ['BK630']); assert.deepEqual(referencedIds(P), []);
  delete P.list[1].feeder.busway; assert.deepEqual(referencedIds(P), ['KBL']);
});

test('BOYUTLANDIR tali beslemenin %e sınırını en yüklü fazda da arar ve kesiti PANO sınırı sağlayana kadar büyütür', () => {
  const P = { ...proje(null), list: [
    pano('ADP', [dev('1', '3F', 5)], { feeder: { cable: '4x240', L: 1, S: 240, mat: 'Cu', method: 'E' } }),
    pano('TP', [dev('1', 'L1', 8, { cos: 1, cable: 'NYM 3x10', S: 10 })], { parent: 'ADP', feeder: { cable: 'NYY 5x16', L: 100, S: 16, mat: 'Cu', method: 'E' } })] };
  const O = ortam(P), r = O.m().get('TP');
  assert.ok(r.feed.pct < 3 && r.feed.pctMax > 3, `${r.feed.pct} ${r.feed.pctMax}`);
  near(r.feed.pctMax, (100 * 2 * (8000 / 230) * r.feed.R) / (400 / Math.sqrt(3)), 5e-3); // yalnız L1 yüklü: gidiş + nötr
  const s = runDimension({}).rows.find((x) => x.no === '→TP');
  assert.ok(s.to.S > 16, `kesit ${s.to.S}`);
  assert.ok((s.criteria.c4.pctMax ?? s.criteria.c4.pct) <= 3 + 1e-9);
  // önerilen kesitle PANO da sınırı sağlar; bir alt kesit sağlamaz
  const dene = (S) => { const Q = structuredClone(P); Q.list[1].feeder.S = S; Q.list[1].feeder.cable = `NYY 5x${S}`; return computeProject(Q.list, Q.source).get('TP').feed.pctMax; };
  near(s.criteria.c4.pctMax ?? s.criteria.c4.pct, dene(s.to.S), 1e-6);
  assert.ok(dene(s.to.S) <= 3 && dene(16) > 3);
  const D = { ...P, list: [P.list[0], { ...P.list[1], circuits: ['L1', 'L2', 'L3'].map((f, i) => dev(String(i + 1), f, 8 / 3, { cos: 1, cable: 'NYM 3x10', S: 10 })) }] };
  ortam(D); assert.equal(runDimension({}).rows.find((x) => x.no === '→TP').criteria.c4.pctMax, undefined); // dengeli yükte değişmez
});
