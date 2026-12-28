// Dış okuyucu bulguları (gpt-rapor2): rapor pencereden fazlasını söylemez, satır / mahal / uyarı düşürmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setHost, registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel, newPanel, computeProject } from '../src/panel.js';
import { SOURCES, parseVform, buildReport, reportCsv } from '../src/reports.js';
import { DEFAULTS, egCalc } from '../src/ext/earthgrid.js';
import { electricalReport } from '../src/elreport.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { computeLoadFlow, lfReport } from '../src/ext/loadflow.js';
import { computeUnbal, ubReport } from '../src/ext/unbal.js';
import { assembleModel } from '../src/light/lightreport.js';
import { reportSection as thermalSection } from '../src/ext/thermal.js';
import { costQuantities, computeCost, costCsv, normalizeState, defaultState } from '../src/boqcost.js';
import { costSheets, costDocument, costSection } from '../src/costreport.js';
import { projectBoq } from '../src/boq.js';
import { checkFormulas } from '../src/progress/xlsxf.js';

const rec = () => { const D = { paras: [], tables: [], heading() {}, space() {}, kv() {}, para: (s, _pt, o) => D.paras.push({ s: String(s), ...o }), table: (h, r) => D.tables.push({ h: h.map((x) => x.t), r: r.map((x) => x.cells || x) }) }; return D; };
const host = (list, ext = {}) => { const P = { list, cur: 0, source: null, ext }, doc = new CadDocument(); setHost({ project: () => P, modelDoc: doc, doc, saveProject() {}, h: () => null, fmt: (v) => String(v) }); return { P, doc }; };
const num = (s) => +String(s).replace(/\./g, '').replace(',', '.');
const priz = (o) => ({ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 25, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, ...o });

test('1: pano cetveli tali pano çıkışında korumanın seçildiği akımı ve devrenin sonucunu yazar', () => {
  const a = examplePanel(), b = { ...newPanel(), name: 'TP-2', parent: a.name, ks: 0.7, circuits: [priz({ phase: 'L2' })], feeder: { cable: 'NYY 5x6', L: 30, S: 6, mat: 'Cu', In: 6, curve: 'C' } };
  const list = [a, b], v = computeProject(list).get(a.name).rows.find((r) => r.virtual);
  assert.ok(v.warnIn && v.Imax > 6 && v.I < 3, `${v.I} / ${v.Imax}`);
  const r = SOURCES.panels.rows({ project: { list } }).find((x) => x.no === v.no);
  assert.ok(Math.abs(r.I - v.Imax) < 1e-9); assert.equal(r.okIz, 'uygun'); assert.equal(r.result, 'Uygun değil');
  const form = parseVform(readFileSync(new URL('../forms/pano-cetveli.vform', import.meta.url), 'utf8'), { sources: SOURCES }).form;
  assert.match(reportCsv(buildReport(form, { project: { list } })).split(/\r?\n/).find((l) => l.includes('TP-2 besleme')), /;6,8;C6;.*Uygun değil/);
});

test('1: pano hesabı kurulamadığında (aynı ad) cetvel iki panonun da devrelerini yazar, sonuç "Uygun" olmaz', () => {
  const list = [{ ...newPanel(), name: 'X', circuits: [priz({ no: '1' })] }, { ...newPanel(), name: 'X', circuits: [priz({ no: '7' })] }];
  assert.throws(() => computeProject(list));
  const r = SOURCES.panels.rows({ project: { list } });
  assert.deepEqual(r.map((x) => x.no), ['1', '7']); assert.ok(r.every((x) => x.result === 'Kontrol edilemedi'), r.map((x) => x.result).join());
});

test('2: Df bilinmeyen topraklama ağında rapor yeşil "UYGUN" yazmaz; aşım ve kanıtlanan ölçüt değişmez', async () => {
  const st = { ...DEFAULTS, igMode: 'fault', If: 2000, Df: '', XR: '', report: true }, { P } = host([{ ...newPanel(), name: 'ADP' }], { earthgrid: st });
  const satir = async () => { const L = []; class Doc extends PdfDoc { para(s, pt, o) { L.push({ s: String(s), ...o }); return super.para(s, pt, o); } } await electricalReport(P.list, {}, null, { Doc }); return L.filter((x) => /^E[ms] = /.test(x.s)); };
  let r = egCalc(st); assert.equal(r.dfUnknown, true); assert.equal(r.checks.touch, true);
  let L = await satir(); assert.equal(L.length, 2);
  assert.match(L[0].s, /≤ Edokunma.*Kontrol edilemedi/); assert.notEqual(L[0].color, '0.05 0.5 0.2');
  // adım gerilimi √3 payıyla da sağlanıyorsa kesindir
  assert.equal(r.verdict.step, r.Es * Math.sqrt(3) <= r.Estep ? true : null);
  st.Df = 1; r = egCalc(st); assert.equal(r.safe, true); L = await satir(); assert.ok(L.every((x) => /— UYGUN$/.test(x.s)), JSON.stringify(L));
  st.Df = ''; st.If = 9000; r = egCalc(st); assert.equal(r.verdict.touch, false); assert.match((await satir())[0].s, /UYGUN DEĞİL/);
  setHost(null);
});

test('3: yük akışı raporundaki dal tablosu penceredeki dalların tümüdür, kayıplar toplamı verir', () => {
  const a = examplePanel(); a.feeder.L = 30; host([a]);
  const { L, M } = computeLoadFlow(), D = rec(); lfReport(D, L, M);
  const T = D.tables.find((x) => x.h[0] === 'Dal'), brs = [...L.S.branches.values()].filter((b) => !b.deenergized);
  assert.equal(T.r.length, brs.length); assert.ok(brs.some((b) => b.In < 1 && b.loss.P > 10), 'nötr akımı olmayan motor');
  assert.ok(Math.abs(T.r.reduce((s, r) => s + num(r[4]), 0) - L.totals.Ploss * 1000) <= brs.length / 2);
  setHost(null);
});

test('3: küçük dal kayıpları da penceredeki gibi yazılır, sıfıra yuvarlanıp toplamdan kopmaz', () => {
  host([{ ...newPanel(), name: 'ADP', circuits: Array.from({ length: 40 }, (_, i) => priz({ no: String(i + 1), P: 0.15, phase: ['L1', 'L2', 'L3'][i % 3] })) }]);
  const { L, M } = computeLoadFlow(), D = rec(); lfReport(D, L, M);
  const w = D.tables.find((x) => x.h[0] === 'Dal').r.reduce((s, r) => s + num(r[4]), 0), T = L.totals.Ploss * 1000;
  assert.ok(T > 5 && Math.abs(w - T) <= 41 * 0.05, `${w} / ${T}`);
  setHost(null);
});

test('7: dengesiz akış raporu 30 daldan sonrasını da yazar', () => {
  const p = { ...newPanel(), name: 'ADP', circuits: Array.from({ length: 31 }, (_, i) => priz({ no: String(i + 1), phase: ['L1', 'L2', 'L3'][i % 3] })) }; host([p]);
  const { U, M } = computeUnbal(), D = rec(); ubReport(D, U, M);
  const n = [...U.S.branches.values()].filter((b) => !b.deenergized).length; assert.equal(n, 32);
  assert.equal(D.tables.find((x) => x.h[0] === 'Dal').r.length, n);
  setHost(null);
});

test('4, 8: 200\'den sonraki UGR sonucu, mahal, hesap yüzeyi ve armatür tipi rapordan düşmez', () => {
  const run = (name) => ({ name, Eavg: 500, Emin: 350, Emax: 600, U0: 0.7, g2: 0.58, area: 20 }), U = (name, v) => ({ name, eyes: [{ UGR: v }] });
  const M = assembleModel({ photometry: { runs: [run('Office')] }, rooms: { Office: { Em: 300, UGRL: 19 } }, ugr: { runs: [...Array.from({ length: 200 }, (_, i) => U(`N${i}`, 15)), U('Office', 25)] } });
  assert.equal(M.rooms[0].ugr?.value, 25); assert.equal(M.rooms[0].ok, false); assert.equal(M.ugrOther.length, 200);
  const S = (uid, o) => ({ uid, name: uid, role: 'free', measure: 'Eh', Em: 500, Emin: 350, Emax: 600, Uo: 0.7, g2: 0.5, n: 9, ...o });
  const R = assembleModel({ photometry: { runs: Array.from({ length: 201 }, (_, i) => run(`Room${i + 1}`)) }, calcResults: Array.from({ length: 201 }, (_, i) => S(`Y${i + 1}`)) });
  assert.equal(R.rooms.length, 402); assert.ok(R.rooms.some((x) => x.name === 'Room201') && R.rooms.some((x) => x.name === 'Y201')); assert.equal(R.energy.rows.length, 402);
  // 41. çevre yüzeyi uygun değilse mahal uygun sayılmaz
  const G = assembleModel({ rooms: { 'uid:A': { Em: 300 } }, calcResults: [S('A'), ...Array.from({ length: 40 }, (_, i) => S(`c${i}`, { parent: 'A', role: 'surround', reqEm: 300, ok: i < 39 }))] });
  assert.equal(G.rooms.length, 1); assert.equal(G.rooms[0].surfaces.length, 41); assert.equal(G.rooms[0].ok, false);
});

const cost = (extra, items, o = {}, doc = null) => {
  const st = normalizeState({ ...defaultState(), currency: 'TRY', extra, ...o });
  st.lists = [{ id: 'L', name: 'L', currency: 'TRY', items: items.map((x) => ({ poz: 'X', desc: 'Wire', currency: 'TRY', ...x })) }];
  const q = costQuantities([], doc, null, { extra: st.extra, linear: st.linear, linearRules: st.linearRules });
  for (const r of q.rows) if (r.item === 'Wire') st.map[r.key] = { poz: 'X' };
  return { q, st, cost: computeCost(q.rows, st, q) };
};
const wire = (o) => ({ id: String(Math.random()), cat: 'Ek kalemler', item: 'Wire', unit: 'm', qty: 1000, panel: 'TP-1', ...o });

test('5: Excel\'de miktar değişince pano toplamı da değişir; ilk açılışta kuruşu kuruşuna aynıdır', () => {
  const { st, cost: c } = cost([wire(), wire({ qty: 1, panel: 'TP-2' }), wire({ qty: 1, panel: 'TP-3' }), wire({ item: 'Başka', qty: 5, panel: 'TP-2' })], [{ unit: 'km', price: 5000.07 }]);
  const sh = costSheets(c, st), r0 = checkFormulas(sh); assert.deepEqual(r0.errors, []); assert.deepEqual(r0.mismatches, []);
  const O = sh[1].rows, at = (ad) => O.findIndex((r) => r[0] === ad); assert.ok(at('TP-1') > 0);
  // Wire miktarı iki katına çıkar: Özet'teki pano satırları da yeni tutardan hesaplanır
  sh[0].rows.find((r) => r[1]?.v === 'Wire')[2].v *= 2;
  const m = new Map(checkFormulas(sh).mismatches.filter((x) => x.sheet === sh[1].name).map((x) => [x.ref, x.computed]));
  const pano = ['TP-1', 'TP-2', 'TP-3'].map((ad) => m.get(`B${at(ad) + 1}`)), T = Math.round(2.004 * 5000.07 * 100) / 100;
  assert.ok(Math.abs(pano[0] - 2 * 5000.07) < 0.011, String(pano[0])); assert.ok(Math.abs(pano.reduce((a, b) => a + b, 0) - T) < 1e-6, pano.join());
});

test('6: metraj kuralı çalışmadıysa CSV, XLSX, PDF / Word ve elektrik raporu bunu ve keşfin eksik olduğunu yazar', async () => {
  const doc = new CadDocument(); doc.addEntities('x', [{ type: 'LINE', layer: 'E-BORU', colorIndex: 256, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5000, y: 0, z: 0 } }]);
  const { q, st, cost: c } = cost([wire()], [{ unit: 'm', price: 5 }], { linear: true, linearRules: [{ pattern: '[', label: 'Pipe' }] }, doc);
  assert.match(q.issues.join('\n'), /düzenli ifade: "\["[^]*Keşif eksik/);
  const paras = []; class Doc extends PdfDoc { para(s, ...x) { paras.push(String(s)); return super.para(s, ...x); } }
  await costDocument(c, st, { Doc }); const D = rec(); costSection(D, c, st);
  for (const [ad, s] of [['csv', costCsv(c)], ['xlsx', JSON.stringify(costSheets(c, st))], ['pdf', paras.join('\n')], ['rapor', D.paras.map((x) => x.s).join('\n')]]) { assert.match(s, /düzenli ifade/, ad); assert.match(s, /Keşif eksik/, ad); }
  assert.deepEqual(checkFormulas(costSheets(c, st)).mismatches, []);
  // eklentinin metraj bölümü hata verirse de susulmaz
  const bozuk = () => { throw new Error('bölüm yok'); }, w = console.warn; registry.boqSections.push(bozuk); console.warn = () => {};
  try { assert.match(costQuantities([], doc).issues.join('\n'), /bölüm yok[^]*Keşif eksik/); assert.match(projectBoq([], doc).notes.join('\n'), /bölüm yok/); } finally { registry.boqSections.splice(registry.boqSections.indexOf(bozuk), 1); console.warn = w; }
  assert.deepEqual(costQuantities([], doc, null, { linear: true }).issues, []);
});

test('6: bozuk eklenti bölümü Türkçe arayüzde de bir kez uyarır', () => {
  const bozuk = () => { throw new Error('bölüm yok'); }, w = console.warn; registry.boqSections.push(bozuk); console.warn = () => {};
  try { const q = costQuantities([], new CadDocument()); assert.equal(q.issues.length, 2, q.issues.join('\n')); assert.equal(q.issuesOut.length, 2); } finally { registry.boqSections.splice(registry.boqSections.indexOf(bozuk), 1); console.warn = w; }
});

test('5: Excel pano toplamları her payda açılışta belgedeki kuruşu verir (yarım kuruş, büyük tutar)', () => {
  let s = 7; const rnd = () => (s = (s * 48271) % 2147483647) / 2147483647;
  for (let k = 0; k < 600; k++) {
    const extra = Array.from({ length: 2 + Math.floor(rnd() * 6) }, (_, i) => wire({ unit: 'adet', qty: +(rnd() * (k % 2 ? 10 : 3000)).toFixed(k % 4), panel: `P${i}` }));
    const { st, cost: c } = cost(extra, [{ unit: 'adet', price: +(rnd() * (k % 5 ? 100 : 1e6)).toFixed(2) }]);
    const r = checkFormulas(costSheets(c, st)); assert.deepEqual([r.errors, r.mismatches], [[], []], `örnek ${k}`);
  }
});

test('9: km\'ye çevrilen miktar belgede tutarı verecek kadar yazılır; elle km girilen de yuvarlanmaz', () => {
  for (const extra of [[wire({ unit: 'km', qty: 1 }), wire({ qty: 0.4 })], [wire({ unit: 'km', qty: 1.0004 })]]) {
    const { st, cost: c } = cost(extra, [{ unit: 'km', price: 100000 }]), D = rec(); costSection(D, c, st);
    assert.equal(D.tables[0].r[0][1], '1,0004 km'); assert.equal(D.tables[0].r[0][5], '100.040,00 TRY');
  }
});

test('10: ısıl rapordaki toplam, yazılan satırların toplamıdır; hesaptaki yuvarlanmamış değer ayrıca yazılır', () => {
  const pn = examplePanel(); host([pn], { thermal: { panels: { [pn.name]: { report: true } } } });
  const D = rec(); thermalSection(D, { list: [pn], issues: [] });
  const r = D.tables[0].r, top = r.at(-1); assert.equal(top[0], 'Toplam');
  assert.equal(num(top[4]), Math.round(r.slice(0, -1).reduce((s, x) => s + (num(String(x[4]).replace('*', '')) || 0), 0) * 100) / 100);
  assert.ok(D.paras.some((p) => /yuvarlanmamış toplamı/.test(p.s)));
  setHost(null);
});
