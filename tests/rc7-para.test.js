// rc.7: miktar, kompanzasyon ve para bulguları. Beklenen değerler elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { computeAll as kayip, genLoadsFromPanels, genLoadsSign, reportSection as kayipRaporu } from '../src/ext/losses.js';
import { projectTxData, txInput } from '../src/ext/thermeq.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const pdf = () => { const out = [], put = (...a) => out.push(a.flat(9).map((x) => (x && typeof x === 'object' ? x.t ?? '' : String(x ?? ''))).join(' | ')); return { heading: put, para: (s) => put(s), kv: put, table: put, get yazi() { return out.join('\n'); } }; };
const KAYNAK = { SkQ: 250, Sr: 250, uk: 4, Pk: 3.25, Ur: 400 };
const devre = (no, P, o = {}) => ({ no: String(no), desc: 'Priz', kind: 'priz', phase: '3F', P, cos: 0.8, L: 20, S: 2.5, curve: 'B', In: 16, cable: 'NYM 5x2,5', ...o });
/** Tek panolu proje ve ana pencere kancası */
function proje(circuits, ext = {}, doc = new CadDocument()) {
  const p = Object.assign(newPanel(), { name: 'ADP', U: 400, ks: 1, circuits });
  const P = { list: [p], source: { ...KAYNAK }, ext };
  setHost({ app: { message() {}, fileName: 'a.dxf' }, editor: { run() {} }, renderer: { request() {} }, doc, modelDoc: doc, h: () => ({}), $: () => ({}), toast() {}, fmt: String, project: () => P, saveProject() {}, saveBlob: async () => {} });
  return { P, p, doc };
}

test('Panolardan doldur: gücü boş devre 0 kW sayılmaz; jeneratör ve trafo sonucu kontrol edilemedi, devre adıyla', () => {
  const { P, p } = proje([devre(1, 8), devre(2, ''), devre(3, 0, { desc: 'Yedek' })]);
  const loads = genLoadsFromPanels(P.list);
  near(loads[0].kW, 8);
  P.ext.losses = { report: true, gen: { loads, from: genLoadsSign(loads) } };
  let A = kayip();
  assert.equal(A.gen.ok, false);
  assert.match(A.gen.errors.join(), /ADP\/2\b.*jeneratör gücü kontrol edilemedi/);
  assert.doesNotMatch(A.gen.errors.join(), /ADP\/3/, 'yedek devre eksik değildir');
  assert.equal(A.sel.ok, false); assert.match(A.sel.errors.join(), /kontrol edilemedi/);
  assert.match(A.net.warnings.join(), /ADP\/2/);
  const D = pdf(), bulgu = []; kayipRaporu(D, { bulgu, findings: bulgu, issues: bulgu });
  assert.doesNotMatch(D.yazi, /→ \d+ kVA/, 'raporda seçilmiş güç yazılmaz');
  // toplam elle yazılırsa hesap yapılır; güç cetvele girilince liste yenilenmesi istenir
  P.ext.losses.gen.loads[0].kW = 12; assert.equal(kayip().gen.ok, true);
  P.ext.losses.gen.loads[0].kW = 8; p.circuits[1].P = 4;
  A = kayip(); assert.equal(A.gen.ok, true); assert.equal(A.gen.stale, true); assert.equal(A.sel.ok, true);
});

test('Panolardan doldur: hiçbir devresinin gücü olmayan pano ve gücü boş motor listeden düşmez', () => {
  const { P } = proje([devre(1, ''), devre(2, '', { kind: 'motor', desc: 'Pompa' })]);
  const loads = genLoadsFromPanels(P.list);
  assert.deepEqual(loads.map((l) => l.kW), ['', '']);
  P.ext.losses = { gen: { loads: [...loads, { name: 'Elle', kW: 10, cos: 0.9 }], from: '' } };
  const e = kayip().gen.errors.join('; ');
  assert.match(e, /ADP\/1/); assert.match(e, /ADP\/2/);
});

test('OGTRAFO tepe yükü panolardan alınırken gücü boş devre varsa denetim yapılamaz', () => {
  proje([devre(1, 8), devre(2, '')]);
  const tx = { useSource: true, Sr: '', peakKVA: '', input: { params: {}, profile: [1, 1] } };
  assert.match(txInput(tx, projectTxData())._hata.join(), /ADP\/2/);
  assert.equal(txInput({ ...tx, peakKVA: 100 }, projectTxData())._hata.length, 0);
});

test('kompanzasyon: otomatik grup, aynı baradaki ve altındaki sabit grubun gücünü düşer', async () => {
  const { runLoadFlow, loadFlowCsv } = await import('../src/net/loadflow.js');
  const { buildNetModel } = await import('../src/net/model.js');
  const { buildingProject } = await import('./netmodel-fixtures.js');
  const proj = buildingProject();
  for (const p of proj.list) for (const c of p.circuits) c.cos = 0.7;
  const M = buildNetModel({ project: proj, net: { version: 1, system: 'TN-S', grid: { earthing: 'TN-S' } } });
  const run = (comp) => runLoadFlow({ M, settings: { comp } });
  const oto = { bus: 'ADP-A', mode: 'auto', cos2: 0.95, steps: 5, pattern: '1:1', round: 0.5 };
  const tek = run([oto]).comp[0], Q = Math.round(tek.Qneed * 0.6 * 10) / 10;
  // sabit grup açığın bir kısmını kapatır: otomatik grup yalnız kalanı devreye alır (yazım sırası önemsiz)
  for (const L of [run([oto, { bus: 'ADP-A', mode: 'fixed', Qc: Q }]), run([{ bus: 'ADP-A', mode: 'fixed', Qc: Q }, oto])]) {
    const a = L.comp.find((c) => c.mode === 'auto');
    near(a.Qneed, tek.Qneed - Q, 1e-9); assert.ok(a.Qsw > 0 && a.Qsw + Q <= tek.Qneed + 1e-9);
    assert.ok(!a.leading && !L.issues.some((i) => i.code === 'compLeading'));
    assert.ok(a.Qneed - a.Qsw < a.plan.unit && a.cos2got > tek.cos1); near(a.Qother, Q);
  }
  // sabit grup tek başına fazla: otomatik kademe açılmaz, aşırı kompanzasyon bulgudur
  const L2 = run([oto, { bus: 'ADP-A', mode: 'fixed', Qc: tek.Q1 * 1.5 }]);
  assert.equal(L2.comp[0].mode, 'auto'); assert.equal(L2.comp[0].Qsw, 0);
  assert.equal(L2.issues.filter((i) => i.code === 'compLeading').length, 1);
  assert.match(loadFlowCsv(L2), /aşırı kompanzasyon/);
  // alt baradaki grup üst baranın açığından düşülür
  const alt = buildingProject().list.find((p) => p.parent === 'ADP-A').name;
  near(run([oto, { bus: alt, mode: 'fixed', Qc: 1 }]).comp[0].Qneed, tek.Qneed - 1, 1e-9);
  // gücü yazılmamış sabit grup sessizce atlanmaz
  assert.equal(run([oto, { bus: 'ADP-A', mode: 'fixed' }]).issues.find((i) => i.code === 'compData')?.severity, 'unchecked');
});

test('METRAJ / MALIYET: trafo, jeneratör, KGK modelden sayılır; plandaki sembol ve elle eklenen kalem çift sayılmaz', async () => {
  const { projectBoq } = await import('../src/boq.js');
  const { costQuantities, computeCost, defaultState } = await import('../src/boqcost.js');
  const { itemOut } = await import('../src/i18nout.js');
  const doc = new CadDocument();
  const ekle = (x) => doc.addEntities('x', [{ type: 'INSERT', layer: '0', name: 'VC_TRAFO', insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const { P } = proje([devre(1, 8)], {}, doc);
  doc.net = { sources: [{ id: 'TR2', name: 'TR2', kind: 'mvtrafo', bus: 'ADP', params: { Sr: 250 } }, { id: 'G1', name: 'G1', kind: 'gen', bus: 'ADP', params: { Sr: 100 } }, { id: 'U', name: 'UPS', kind: 'ups', bus: 'ADP', params: {} }] };
  const al = (R) => Object.fromEntries(R.filter((r) => /Transf|Jener|KGK/.test(r.item)).map((r) => [r.item, r.qty]));
  const model = { 'Transformatör 250 kVA': 2, 'Jeneratör 100 kVA': 1, 'Kesintisiz güç kaynağı (KGK) ? kVA': 1 };
  ekle(0); ekle(5);
  for (const f of [projectBoq, costQuantities]) assert.deepEqual(al(f(P.list, doc, P.source).rows), model, 'iki sembol modeldeki iki trafodur');
  ekle(10); // modelde olmayan üçüncü trafo sembolü kaybolmaz
  for (const f of [projectBoq, costQuantities]) assert.deepEqual(al(f(P.list, doc, P.source).rows), { ...model, 'Transformatör': 1 });
  // birim fiyat uydurulmaz; elle eklenmiş aynı cihaz söylenir
  const q = costQuantities(P.list, doc, P.source, { extra: [{ cat: 'Ek kalemler', item: 'TRAFO 250 kVA', unit: 'adet', qty: 1 }] });
  assert.ok(q.notes.some((n) => /"TRAFO 250 kVA".*aynı olabilir/.test(n)));
  assert.equal(computeCost(q.rows, defaultState(), q).lines.find((l) => l.item === 'Jeneratör 100 kVA').status, 'unmapped');
  // eski sürüm kendi ağ modeliyle sayılır, açık çizimin kaynakları karışmaz
  const { setPanelNet } = await import('../src/panel.js'), off = setPanelNet(() => doc.net);
  try { assert.deepEqual(al(costQuantities(P.list, new CadDocument(), P.source, { project: {} }).rows), { 'Transformatör 250 kVA': 1 }); } finally { off(); }
  assert.equal(itemOut({ cat: 'Kaynak cihazları', item: 'Jeneratör 100 kVA' }), 'Jeneratör 100 kVA');
});
