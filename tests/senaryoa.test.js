// İkinci inceleyicinin tam proje senaryoları (bulgu 1, 2, 9, 11, 12): bara kanalı besleme ve faz dengesizliğiyle Σ%e.
// Beklenen değerler buradaki el bağıntılarıyla bulunur; program modülleri yalnız sonuç tarafındadır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { setHost, getHost } from '../src/ext-api.js';
import { newPanel, computeProject, panelStatus, rowIssues, rowStatus, panelCsv, panelEntities, riserEntities } from '../src/panel.js';
import { projectBusways, buswayCheck } from '../src/net/busway.js';
import { dimensionProject, dimensionCsv } from '../src/net/dimension.js';
import { runDimension } from '../src/ext/dimension.js';
import { assignBusway } from '../src/ext/busbar.js';
import { evaluate } from '../src/rules.js';
import { buildNetModel } from '../src/net/model.js';
import { scCsv } from '../src/net/shortcircuit.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { SOURCES } from '../src/reports.js';
import { scheduleRow, panelTotals } from '../src/agent/tools/elec-panel.js';
import { electricalReport } from '../src/elreport.js';
import { PdfDoc } from '../src/pdfdoc.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
const RT3 = Math.sqrt(3);
const BW = { type: 'BK630', name: 'BK630', mat: 'Al', In: 630, R20: 0.09, X: 0.04, Rpe: 0.1, Icw: 40, tcw: 1, Ipk: 84 };
const BK200 = { ...BW, type: 'BK200', name: 'BK200', In: 200, kT: [[30, 1], [40, 0.9]] };
const mot = (no, desc, P, eta, cos, L, cable, S, x = {}) => ({ no, desc, kind: 'motor', phase: '3F', P, eta, cos, kst: 7, L, cable, S, curve: 'D', In: 0, rcd: false, start: 'YD', ...x });
const base = (name, x) => ({ ...newPanel(), name, circuits: [], mainKind: 'MCCB', supply: 'trafo', ks: 0.8, Icn: 36, ...x });
function proje(f1 = {}, f2 = {}) {
  return { cur: 0, ext: {}, source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10.5, Ur: 400, c: 1.1 }, list: [
    base('ADP', { method: 'E', feeder: { cable: '4x(4x240)', L: 10, S: 240, Spe: 240, n: 4, mat: 'Cu', method: 'E' }, circuits: [{ no: '1', desc: 'KGK', kind: 'diger', phase: '3F', P: 20, cos: 0.95, L: 15, cable: 'NYY 5x16', S: 16, curve: 'C', In: 0, rcd: false }] }),
    base('MCC1', { parent: 'ADP', feeder: { cable: '2x(4x185)', L: 40, S: 185, Spe: 95, n: 2, mat: 'Cu', method: 'E', ...f1 }, circuits: [
      mot('1', 'Pompa', 22, 0.92, 0.86, 40, 'NYY 4x16', 16), mot('2', 'Fan', 90, 0.95, 0.87, 30, 'NYY 3x120+70', 120, { Spe: 70, Ii: 1760 }), mot('3', 'Konveyör', 4, 0.86, 0.82, 50, 'NYY 4x4', 4)] }),
    base('MCC2', { parent: 'ADP', feeder: { cable: 'NYY 5x16', L: 30, S: 16, mat: 'Cu', busway: { ...BW }, ...f2 }, circuits: [
      mot('1', 'Kompresör', 55, 0.94, 0.87, 35, 'NYY 3x50+25', 50, { Spe: 25, start: 'VFD', pfIn: 0.95, curve: 'C' }), mot('2', 'Mikser', 11, 0.9, 0.85, 25, 'NYY 4x6', 6)] })] };
}
function ortam(P) {
  const c = cizim();
  setHost({ ...getHost(), modelDoc: c.doc, project: () => P, setProject() {}, saveProject() {} });
  return { doc: c.doc, m: () => computeProject(P.list, P.source), kod: () => evaluate({ doc: c.doc, project: P }).findings };
}
/** Hesap raporuna yazılan bütün metinler (paragraf, tablo hücresi, anahtar-değer) */
async function rapor(P) {
  const y = [];
  class Doc extends PdfDoc { para(s, ...x) { y.push(String(s)); return super.para(s, ...x); } kv(p, ...x) { for (const q of p) y.push(q.join(': ')); return super.kv(p, ...x); } table(c, r, ...x) { for (const q of r) y.push((q.cells || q).join(' | ')); return super.table(c, r, ...x); } }
  await electricalReport(P.list, {}, P.source, { Doc }); return y;
}
const satir = (m, ust, ad) => m.get(ust).rows.find((r) => r.no === '→' + ad);

test('1: boyu, R′20 / In ya da X′ değeri olmayan bara kanalı hiçbir yerde "uygun" değildir', () => {
  { const P = proje(), O = ortam(P), m = O.m(); assert.equal(panelStatus(P.list[2], m.get('MCC2')).status, 'ok'); near(m.get('MCC2').Ze, 0.01756, 1e-3); }
  for (const [ad, boz] of [['boş', (f) => { f.L = ''; }], ['yok', (f) => { delete f.L; }], ['eksi', (f) => { f.L = -30; }], ['yazı', (f) => { f.L = 'x'; }], ['R20', (f) => { delete f.busway.R20; }], ['In', (f) => { f.busway.In = 0; }], ['X', (f) => { delete f.busway.X; }]]) {
    const P = proje(), O = ortam(P); boz(P.list[2].feeder);
    const m = O.m(), r = m.get('MCC2'), v = satir(m, 'ADP', 'MCC2');
    assert.equal(r.Ze, null, `${ad}: Ze yalnız alt sınır, kullanılmaz`); assert.ok(r.zeLack?.pano === 'MCC2', ad);
    assert.ok(r.cumUnk, ad); assert.ok(r.rows.every((x) => x.cum == null && x.loop == null), ad);
    assert.equal(v.pct, null, ad); assert.equal(v.loop, null, ad); assert.notEqual(v.wst.status, 'ok', ad);
    if (r.Ik3 != null) assert.ok(r.ik3Upper, `${ad}: Ik3 üst sınır`);
    for (const p of [P.list[0], P.list[2]]) assert.equal(panelStatus(p, m.get(p.name)).status, 'unchecked', `${ad} ${p.name}`);
    assert.equal(rowStatus(P.list[0], v), 'unchecked', ad);
    const D = runDimension({}), d = D.rows.find((x) => x.no === '→MCC2');
    assert.equal(d.status, 'unchecked', ad); assert.equal(d.changed, false, ad); for (const k of ['c2', 'c3', 'c4']) assert.notEqual(d.criteria[k].status, 'ok', `${ad} ${k}`);
    for (const x of D.rows.filter((q) => q.pano === 'MCC2')) for (const k of ['c3', 'c4']) assert.notEqual(x.criteria[k].status, 'ok', `${ad} ${x.no} ${k}`);
    const F = O.kod(); if (ad !== 'X') assert.ok(F.some((f) => f.refs.panel === 'MCC2' && f.code === 'BARA.KANAL.VERI'), `${ad}: BARA.KANAL.VERI`);
    assert.ok(F.some((f) => f.refs.panel === 'MCC2' && f.unk !== false && /^PNL\./.test(f.code) && /bara kanalı|L \(m\)|boyu/i.test(f.message)), `${ad}: MESAJLAR eksik girdiyi adıyla yazar`);
    assert.match(panelCsv(P.list[2], P.list, P.source), /KONTROL EDİLEMEDİ/i, ad);
  }
});

test('1: boy yalnız tip kopyasındaysa o kullanılır; yazılmış 0 m beslemede bilinen değerdir', () => {
  const A = proje(), B = proje(); delete B.list[2].feeder.L; B.list[2].feeder.busway.L = 30;
  const a = computeProject(A.list, A.source), b = computeProject(B.list, B.source);
  for (const k of ['Ze', 'Ik3']) near(b.get('MCC2')[k], a.get('MCC2')[k], 1e-12, k);
  near(b.get('MCC2').feed.pct, a.get('MCC2').feed.pct, 1e-12); near(satir(b, 'ADP', 'MCC2').pct, satir(a, 'ADP', 'MCC2').pct, 1e-12);
  assert.equal(panelStatus(B.list[2], b.get('MCC2')).status, 'ok'); assert.equal(rowStatus(B.list[0], satir(b, 'ADP', 'MCC2')), 'ok');
  const C = proje({}, { L: 0 }), c = computeProject(C.list, C.source).get('MCC2');
  assert.equal(c.cumUnk, null); near(c.Ze, computeProject(C.list, C.source).get('ADP').Ze, 1e-9);
});

test('2: tek düzeltilmiş Iz — Ib ≤ In ≤ Iz (PANO, BOYUTLANDIR, BARAKANALI)', () => {
  // el hesabı: Iz = 200 · 0,9 · 1 · 1 = 180 A; Ib ≈ 164 A ≤ 180 A ama şalter 200 A > 180 A
  const P = proje({ busway: { ...BK200 } }), O = ortam(P); P.ext.busway = { settings: { Ta: 40, kH: 1, kM: 1 } }; P.list[1].mainIn = 200;
  const bak = () => { const m = O.m(); return { m, r: m.get('MCC1'), v: satir(m, 'ADP', 'MCC1'), b: projectBusways(P, m).find((x) => x.panel === 'MCC1').check, d: runDimension({}).rows.find((x) => x.no === '→MCC1') }; };
  let q = bak();
  const I = Math.max(q.r.It, q.r.Imax); assert.ok(I > 160 && I < 180, `Ib ${I}`);
  for (const iz of [q.r.feedAmp.IzC, q.v.IzC, q.b.rating.Iz, q.d.criteria.c1.Iz]) near(iz, 180, 1e-9);
  assert.equal(q.r.feedAmp.okIz, false); assert.equal(q.v.okIz, false); assert.equal(q.b.checks.rating, false); assert.equal(q.d.criteria.c1.status, 'bad');
  assert.match(q.d.criteria.c1.lines.join(' '), /200[^]*0,9[^]*180/);
  assert.equal(rowStatus(P.list[0], q.v), 'bad');
  const F = O.kod(), f = F.find((x) => x.code === 'BARA.KANAL.AKIM'); assert.match(f.message, /200[^]*>[^]*180/); assert.ok(F.some((x) => x.code === 'PNL.IZ' && x.refs.panel === 'ADP'));
  P.list[1].feeder.busway = { ...BK200, kT: [[30, 1], [40, 1]] }; q = bak(); // Iz = 200: hepsi uygun
  assert.equal(q.v.okIz, true); assert.equal(q.b.checks.rating, true); assert.equal(q.d.criteria.c1.status, 'ok');
  // kH ve kM de her yerde: 200 · 1 · 0,95 · 0,98 = 186,2
  Object.assign(P.ext.busway.settings, { kH: 0.95, kM: 0.98 }); q = bak(); for (const iz of [q.v.IzC, q.b.rating.Iz, q.d.criteria.c1.Iz]) near(iz, 186.2, 1e-9);
  // düzeltme bilinmiyor: tablo var sıcaklık yok; sıcaklık tablonun üstünde; tablo yok ama ortam başvuru sıcaklığının (35 °C) üstünde; kH geçersiz
  for (const [bw, s] of [[BK200, {}], [BK200, { Ta: 45 }], [{ ...BK200, kT: undefined }, { Ta: 50 }], [{ ...BK200, kT: undefined }, { kH: 0 }]]) {
    P.list[1].feeder.busway = { ...bw, In: 630 }; P.ext.busway.settings = s; q = bak(); const k = JSON.stringify(s);
    assert.equal(q.v.okIz, null, k); assert.equal(q.r.feedAmp.okIz, null, k); assert.equal(q.b.checks.rating, null, k); assert.equal(q.d.criteria.c1.status, 'unchecked', k); assert.equal(rowStatus(P.list[0], q.v), 'unchecked', k);
    assert.ok(rowIssues(P.list[0], q.v).some((x) => /Iz′/.test(x.text)), k);
    P.list[1].feeder.busway.In = 150; q = bak(); assert.equal(q.v.okIz, false, 'üst sınır bile yetmiyor: kesin'); assert.equal(q.b.checks.rating, false);
  }
});

test('9: bara kanalı metrajı eski paralel kablo sayısıyla çarpılmaz; kabloya dönünce sayı yerindedir', () => {
  const P = proje({ busway: { ...BK200 } }), c = P.list[1].circuits[0]; Object.assign(c, { n: 2, busway: { ...BW, name: 'BK-D' } });
  const boy = (rows, re) => rows.filter((r) => r.unit === 'm' && re.test(r.item ?? '')).reduce((s, r) => s + r.qty, 0);
  for (const f of [projectBoq, costQuantities]) { const { rows } = f(P.list, null, P.source); assert.equal(boy(rows, /BK200/), 40, f.name); assert.equal(boy(rows, /BK-D/), 40, f.name); }
  assignBusway(P.list[1], null, null); assignBusway(P.list[1], '1', null);
  assert.equal(P.list[1].feeder.n, 2);
  for (const f of [projectBoq, costQuantities]) assert.equal(boy(f(P.list, null, P.source).rows, /185/), 80, f.name);
});

test('11: çizim, rapor, CSV, MESAJLAR, malzeme listesi, KISADEVRE, ajan bara kanalının adını yazar (eski kablo değil)', async () => {
  const P = proje({ busway: { ...BK200 } }), O = ortam(P); P.ext.busway = { settings: { Ta: 40 } }; P.list[1].mainIn = 200;
  Object.assign(P.list[1].feeder, { cableCatalogId: 'ESKI-KABLO' }); Object.assign(P.list[1].circuits[0], { busway: { ...BW, name: 'BK-D' }, cable: 'NYY 4x16' });
  const m = O.m(), r = m.get('MCC1');
  const yeni = { cizim: JSON.stringify([panelEntities(O.doc, P.list[1], [0, 0], 250, P.list, P.source).entities, riserEntities(O.doc, P.list, [0, 0], 250, P.source)]), csv: panelCsv(P.list[1], P.list, P.source) + panelCsv(P.list[0], P.list, P.source),
    mesaj: O.kod().filter((f) => f.refs.panel === 'MCC1').map((f) => f.message).join('\n'), durum: JSON.stringify(panelStatus(P.list[1], r).level),
    cetvel: JSON.stringify(SOURCES.panels.rows({ project: P, doc: O.doc })), ajan: JSON.stringify([panelTotals(P.list[1], r), scheduleRow(P.list[0], satir(m, 'ADP', 'MCC1'))]), malzeme: JSON.stringify(SOURCES.bom.rows({ project: P, doc: O.doc })), kisa: scCsv(buildNetModel({ project: P, net: { system: 'TN-S' } })), rapor: (await rapor(P)).join(' ') };
  for (const [k, s] of Object.entries(yeni)) assert.doesNotMatch(s, k === 'rapor' ? /4x185/ : /4x185|ESKI-KABLO/, k); // rapordaki katalog başvuru listesi eski kaydı da taşır (kabloya dönülünce gerekir)
  for (const k of ['cizim', 'csv', 'mesaj', 'durum', 'cetvel', 'ajan', 'rapor']) assert.match(yeni[k], /BK200/, k);
  const c = SOURCES.panels.rows({ project: P, doc: O.doc }).find((x) => x.no === '→MCC1'); assert.equal(c.S, null);
});

/** Büro: 58 spot L2'de, üç priz; 110 m NYY 5x4 besleme, sayaçtan (sınır aydınlatma %1,5) */
const buro = () => [base('K3', { mainKind: 'MCB', supply: 'sayac', ks: 1, Icn: 10, limitTotal: '', feeder: { cable: 'NYY 5x4', L: 110, S: 4, mat: 'Cu' }, circuits: [
  { no: '1', desc: 'Spot', kind: 'aydinlatma', phase: 'L2', P: 0.35, cos: 0.95, L: 20, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 10, rcd: false },
  ...['L1', 'L2', 'L3'].map((phase, i) => ({ no: String(i + 2), desc: 'Priz', kind: 'priz', phase, P: 0.3, cos: 1, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true }))] })];

test('12: rapor belirleyici fazın Σ%e değerini sınırla karşılaştırır, dengeli değeri ayrıca adlandırır', async () => {
  const list = buro(), P = { cur: 0, ext: {}, list, source: {} }; ortam(P);
  const bul = () => { const r = computeProject(list, P.source).get('K3'); return { r, c: r.rows[0] }; };
  let { r, c } = bul(); // sınırı iki değerin arasına koyan yük: dengeli değer sağlar, L2 sağlamaz
  for (let kW = 0.35; kW < 4 && !(c.cumMax > c.limT && c.cum <= c.limT); kW += 0.05) { list[0].circuits[0].P = kW; ({ r, c } = bul()); }
  assert.ok(c.cum <= c.limT && c.cumMax > c.limT, `${c.cum} ${c.cumMax} ${c.limT}`);
  assert.equal(c.cumPhase, 'L2'); near(c.cumMax, r.cumPh.L2 + c.pct, 1e-12);
  const s = await rapor(P), n = (v, d) => v.toFixed(d).replace('.', ',').replace(/,?0+$/, '');
  const satirlar = s.filter((x) => /Σ%e = /.test(x)).join(' ');
  assert.ok(satirlar.includes(`Σ%e = ${n(c.cumMax, 3)} > `), satirlar.slice(0, 600));
  assert.ok(!satirlar.includes(`Σ%e = ${n(c.cum, 3)} ≤`)); assert.match(satirlar, /L2/); assert.ok(satirlar.includes(n(c.cum, 3)), 'dengeli değer de adıyla yazılır');
  assert.ok(s.some((x) => x.includes(`${n(c.cumMax, 2)} L2`)), 'cetvel sütunu belirleyici fazı yazar');
  const csv = panelCsv(list[0], list, P.source).split('\n')[1]; assert.ok(csv.includes(n(c.cumMax, 2)), csv);
});

// Ölçüt programdan bağımsızdır: bir girdi eksikken verilen "uygun" ancak o girdinin olabilecek en küçük ve en büyük değerinde de "uygun değil" olmuyorsa doğrudur.
test('1: rastgele projeler — eksik boy, kesit, empedans, düzeltme, trafo ya da jeneratör verisi "uygun" doğurmaz', async () => {
  let sd = 20261; const rnd = () => ((sd = (sd * 1103515245 + 12345) % 2147483648) / 2147483648), sec = (a) => a[Math.floor(rnd() * a.length)];
  const kanal = () => ({ type: 'B', name: 'B', mat: 'Al', In: sec([250, 400, 630]), R20: 0.09, X: 0.04, Rpe: 0.1, Icw: 40, tcw: 1, Ipk: 84, ...(rnd() < 0.6 ? { kT: [[30, 1], [40, 0.9], [50, 0.8]] } : {}) });
  const hat = (uc, bes) => { const S = bes ? sec([70, 95, 120]) : sec([6, 10, 16]); return { cable: `NYY ${uc ? 5 : 3}x${S}`, L: sec([5, 12, 20]), S, Spe: S, mat: 'Cu', n: sec([1, 1, 2]), ...(rnd() < (bes ? 0.5 : 0.25) ? { busway: kanal() } : {}) }; };
  const uret = () => {
    const N = 2 + Math.floor(rnd() * 2), net = { system: 'TN-S', sources: rnd() < 0.5 ? [{ id: 'G1', kind: 'gen', name: 'G1', bus: 'P0', role: 'backup', earthing: 'TN-S', params: { Sr: 400, xd2: 12, RX: 0.1 } }] : [] };
    const list = Array.from({ length: N }, (_, i) => base('P' + i, { ambient: 35, method: sec(['C', 'E']), Icn: 50, ...(i ? { parent: 'P' + Math.floor(rnd() * i) } : {}), feeder: hat(true, true), circuits: Array.from({ length: 1 + Math.floor(rnd() * 2) }, (_, j) => {
      const uc = rnd() < 0.6; return { no: String(j + 1), desc: 'd', kind: uc ? sec(['motor', 'diger']) : sec(['priz', 'aydinlatma']), phase: uc ? '3F' : sec(['L1', 'L2', 'L3']), P: uc ? 4 : 1, eta: 0.9, cos: 0.9, kst: 6, curve: uc ? 'D' : 'B', In: 0, ...hat(uc), rcd: !uc, rcdIdn: 30, rcdType: 'A' }; }) }));
    return { P: { cur: 0, list, source: { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 }, ext: { busway: { settings: { Ta: 35, kH: 1, kM: 1 } } } }, net };
  };
  const yargi = ({ P, net }) => {
    const O = ortam(P); O.doc.net = net; const m = O.m(), o = {}, koy = (k, s) => { o[k] = s === 'ok' || s === 'bad' || s === 'na' ? s : 'unchecked'; };
    for (const pn of P.list) { const r = m.get(pn.name); koy('pano ' + pn.name, panelStatus(pn, r).status); for (const x of r.rows) koy(`satır ${pn.name}/${x.no}`, rowStatus(pn, x)); }
    for (const b of projectBusways(P, m)) koy('kanal ' + b.label, !b.check?.ok || b.check.pass == null ? '' : b.check.pass ? 'ok' : 'bad');
    for (const x of runDimension({}).rows) { koy(`boyutlandır ${x.pano}/${x.no}`, x.status); for (const k of ['c1', 'c2', 'c3', 'c4']) koy(`${k} ${x.pano}/${x.no}`, x.criteria[k].status); }
    return { o, O };
  };
  const alanlar = ({ P, net }) => {
    const F = [], ekle = (ad, yer, uclar) => F.push({ ad, yer, uclar });
    const hatAl = (al, ad) => {
      ekle(ad + ' L', (q) => [al(q), 'L'], [0.1, 3000]);
      if (!al({ P }).busway) { ekle(ad + ' S', (q) => [al(q), 'S'], [240, 1.5]); return; }
      for (const [k, u] of [['R20', [0.01, 9]], ['X', [0.001, 9]], ['In', [6300, 10]], ['Icw', [200, 1]]]) ekle(`${ad} kanal ${k}`, (q) => [al(q).busway, k], u);
      if (al({ P }).busway.kT) ekle(ad + ' kanal Ta', (q) => [q.P.ext.busway.settings, 'Ta'], [20, 50]);
    };
    P.list.forEach((pn, i) => { hatAl((q) => q.P.list[i].feeder, pn.name); pn.circuits.forEach((c, j) => { hatAl((q) => q.P.list[i].circuits[j], `${pn.name}/${c.no}`); ekle(`${pn.name}/${c.no} P`, (q) => [q.P.list[i].circuits[j], 'P'], [0.1, 300]); }); });
    ekle('trafo Sr', (q) => [q.P.source, 'Sr'], [50, 5000]); ekle('trafo uk', (q) => [q.P.source, 'uk'], [2, 20]);
    if (net.sources.length) { ekle('jeneratör Sr', (q) => [q.net.sources[0].params, 'Sr'], [20, 5000]); ekle('jeneratör xd2', (q) => [q.net.sources[0].params, 'xd2'], [5, 40]); }
    return F;
  };
  const kotu = [], UY = /\| Uygun$/; let n = 0, uygun = 0, rap = 0;
  for (let q = 0; q < 4; q++) {
    const T = uret(); uygun += Object.values(yargi(T).o).filter((x) => x === 'ok').length;
    for (const { ad, yer, uclar } of alanlar(T)) {
      if (rnd() > 0.45) continue;
      const boz = (v) => { const p = structuredClone(T), [o, k] = yer(p); if (v === undefined) delete o[k]; else o[k] = v; return p; }, uc = uclar.map((v) => yargi(boz(v)).o);
      for (const v of ['', undefined, -1]) {
        const p = boz(v), { o, O } = yargi(p); n++;
        for (const k in o) if (o[k] === 'ok' && uc.some((u) => u[k] === 'bad')) kotu.push(`${ad} = ${JSON.stringify(v)} → ${k}`);
        if (v !== '' || rnd() > 0.4) continue;
        rap++;
        const uyg = (await rapor(p.P)).filter((s) => UY.test(s)).length, say = Object.entries(o).filter(([k, s]) => /^(satır|pano)/.test(k) && s === 'ok').length;
        if (uyg > say) kotu.push(`${ad}: raporda ${uyg} "Uygun", PANO'da ${say}`);
        if (Object.entries(o).some(([k, s]) => /^(satır|pano)/.test(k) && s === 'unchecked') && !O.kod().some((f) => /^(PNL|BARA|KANAL|DIM|SRC|NET)/.test(f.rule || f.id || f.code || ''))) kotu.push(`${ad}: MESAJLAR'da bulgu yok`);
      }
    }
  }
  assert.deepEqual([...new Set(kotu)].slice(0, 20), []);
  assert.ok(n > 80 && uygun > 60 && rap > 8, `yeterli örnek: ${n} / ${uygun} / ${rap}`);
});
