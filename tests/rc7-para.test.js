// rc.7: miktar, kompanzasyon ve para bulguları. Beklenen değerler elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { computeAll as kayip, genLoadsFromPanels, genLoadsSign, reportSection as kayipRaporu } from '../src/ext/losses.js';
import { projectTxData, txInput } from '../src/ext/thermeq.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const pdf = () => { const out = [], put = (...a) => out.push(a.flat(9).map((x) => (x && typeof x === 'object' ? x.t ?? x.cells?.join(' ¦ ') ?? '' : String(x ?? ''))).join(' | ')); return { heading: put, para: (s) => put(s), kv: put, table: put, get yazi() { return out.join('\n'); } }; };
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

/** PRJ: ADP/1 iki armatür (tip A 36 W), ADP/2 bir armatür; cetvel çizimle aynı */
async function armaturlu() {
  const { addFile } = await import('../src/light/phfile.js'), { ldtText, G19, C24 } = await import('./photometry-fixtures.js');
  const { ensureSymbolBlock } = await import('../src/symbols.js'), { setAttr, ensureAttdefs } = await import('../src/electrical.js');
  const ldt = (watt) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => 100)], flux: 10000, sets: [{ flux: 10000, watt }] });
  const { h, El, installDom } = await import('./_dom.js'); installDom();
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL'); ensureAttdefs(doc, 'VC_ARMATUR_PANEL');
  const arm = (x, no) => { const e = { type: 'INSERT', layer: '0', name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }; setAttr(doc, e, 'PANO', 'ADP'); setAttr(doc, e, 'DEVRE', no); setAttr(doc, e, 'GUC', '36'); return e; };
  const ids = doc.addEntities('x', [arm(0, '1'), arm(5, '1'), arm(9, '2')]);
  const ayd = (no, P) => devre(no, P, { desc: 'Aydınlatma', kind: 'aydinlatma', phase: 'L1' });
  const R = proje([ayd(1, 0.072), ayd(2, 0.036)], {}, doc), S = { params: { Hm: 2.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { VC_ARMATUR_PANEL: { type: 'A' } } };
  for (const [id, w] of [['A', 36], ['B', 20]]) S.types.push({ id, hash: addFile(S, `${id}.ldt`, ldt(w)), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  R.P.ext.photometry = S;
  const dlg = new El('div'), f = new El('form'), msgs = []; document.body.append(dlg); dlg.append(f);
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const H = { h, $: () => dlg, app: { message: (m) => msgs.push(m) }, fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), toast: (m) => msgs.push(m), openDlg: (fn) => new Promise((res) => fn(f, res, () => {})), doc, modelDoc: doc, editor: { sel: new Set(), run() {} }, renderer: { request() {}, zoomBox() {} }, project: () => R.P, saveProject() {} };
  setHost(H);
  return { ...R, S, ids, f, msgs, H };
}

test('armatür değişince PANO farkı yazar; tek düğme sembol ve cetvel gücünü tek geri alma adımında günceller, elle yazılan P kalır', async () => {
  const { scheduleDrift, driftNote, driftLines } = await import('../src/autocircuit.js'), { getAttr } = await import('../src/electrical.js');
  await import('../src/ext/lightenergy.js');
  const { initPanelUI, panelDialog } = await import('../src/ui/panel-ui.js'), { computeProject, panelCsv } = await import('../src/panel.js');
  const { P, p, doc, S, ids, f, msgs } = await armaturlu();
  const guc = () => ids.map((i) => getAttr(doc.items.get(i).e, 'GUC')), fark = () => scheduleDrift(doc, P.list);
  assert.deepEqual(fark(), []);
  S.blockMap.VC_ARMATUR_PANEL.type = 'B'; // 36 W → 20 W
  assert.deepEqual(fark().map((d) => [d.no, d.lum.from, d.lum.to]), [['1', 72, 40], ['2', 36, 20]]);
  assert.match(driftLines(fark()).join(), /armatürlerin gücü 40 W, sembollerde 72 W/);
  assert.match(driftNote(fark()), /Armatür gücüyle güncelle/); assert.doesNotMatch(driftNote(fark()), /Çizimden güncelle/);
  assert.match(panelCsv(p, P.list, P.source, { drift: driftNote(fark()) }), /KONTROL EDİLEMEDİ/);
  p.circuits[1].P = 0.05; // kullanıcı elle yazdı
  initPanelUI({ project: P, current: p, save() {}, setProject() {}, projectResult: (x) => computeProject(P.list, P.source).get(x.name), descendants: () => new Set(['ADP']), confirm: async () => true, saveBlob() {}, renderLayers() {} });
  panelDialog();
  const d = () => f.querySelectorAll('button').find((b) => b.textContent === 'Armatür gücüyle güncelle');
  const n = doc.undoStack.length; d().fire('click');
  assert.equal(doc.undoStack.length, n + 1);
  assert.deepEqual(guc(), ['20', '20', '20']); assert.deepEqual(p.circuits.map((c) => c.P), [0.04, 0.05]);
  assert.match(msgs.at(-1), /ADP\/1.*değiştirilmeyen devreler: ADP\/2/);
  assert.equal(d(), undefined, 'fark kalmadı'); assert.deepEqual(fark().map((x) => [x.no, x.diffs[0].drawing]), [['2', 0.02]]);
  doc.undo(); assert.deepEqual(guc(), ['36', '36', '36']); assert.deepEqual(p.circuits.map((c) => c.P), [0.072, 0.05]);
  doc.redo(); assert.deepEqual(guc(), ['20', '20', '20']); assert.deepEqual(p.circuits.map((c) => c.P), [0.04, 0.05]);
  // tipi atanmamış armatüre projenin varsayılan tipi güç önermez
  S.blockMap = {}; S.params.defType = 'A'; assert.ok(!fark().some((x) => x.lum));
});

test('hak ediş: onaydan sonra değişen birim fiyatın farkı ayrı satırdır; seçenekle eski miktar onay fiyatında kalır', async () => {
  const { normalizeProgress, computeAll, setLocked, progressCsv } = await import('../src/progress/model.js');
  const { manualItem, mergeContract } = await import('../src/progress/contract.js');
  const { progressSheets } = await import('../src/progress/workbook.js'), { checkFormulas } = await import('../src/progress/xlsxf.js');
  const { writeProgressSection } = await import('../src/progress/report.js');
  const it = manualItem({ poz: 'A', desc: 'Kablo', unit: 'm', qty: 100, price: 10 });
  const st = normalizeProgress({ contract: { items: [it] }, periods: [{ no: 1, date: '2026-01-31', cum: { [it.id]: 40 } }, { no: 2, date: '2026-02-28', cum: { [it.id]: 60 } }, { no: 3, date: '2026-03-31', cum: { [it.id]: 100 } }], template: { vatPct: 20 } });
  setLocked(st, st.periods[0], true); // 40 × 10 = 400
  assert.doesNotMatch(progressCsv(st, computeAll(st), 1), /birim fiyat değişikliğinden/, 'fark yoksa satır da yok');
  st.contract.items[0].price = 12;
  const now = (k) => computeAll(st).icmal.map((I) => I.now[k]);
  // varsayılan (belgelenen): 60 × 12 − 400 = 320; bunun 40 × 2 = 80'i önceki işin farkı; 3. dönem 40 × 12
  assert.deepEqual([now('work'), now('redo')], [[400, 320, 480], [0, 80, 0]]);
  assert.match(progressCsv(st, computeAll(st), 1), /birim fiyat değişikliğinden gelen kısmı[^\n]*;80;0;80/);
  const D = pdf(); writeProgressSection(D, st, computeAll(st), 1); assert.match(D.yazi, /birim fiyat değişikliğinden gelen kısmı/);
  const denet = () => { for (const upTo of [1, 2]) { const c = checkFormulas(progressSheets(st, computeAll(st), { upTo })); assert.deepEqual([c.errors, c.mismatches], [[], []]); } };
  denet();
  assert.equal(computeAll(st).icmal[1].now.total, 320, 'fark toplama ikinci kez girmez');
  // onaylanan dönemde satır saklanır; eski onayda (redo yok) onay fiyatından bulunur
  setLocked(st, st.periods[1], true); delete st.periods[1].snap.redo; assert.deepEqual(now('redo'), [0, 80, 0]); setLocked(st, st.periods[1], false);
  // seçenek: 400 + 20 × 12 = 640; + 40 × 12; tamamlanınca 1120
  st.contract.keepApproved = true;
  assert.deepEqual([now('work'), now('redo')], [[400, 240, 480], [0, 0, 0]]);
  assert.equal(computeAll(st).icmal[2].cum.work, 1120);
  assert.ok(computeAll(st).q[1].warnings.some((w) => /onaylı tutarında kaldı, 80,00/.test(w)));
  denet();
  // onaylıdan az ölçüm: eksilen 10 m onay fiyatıyla düşer
  st.periods[1].cum[it.id] = 30; assert.equal(now('work')[1], -100); st.periods[1].cum[it.id] = 60;
  // seçim yeniden dondurmada ve kayıtta kalır
  assert.equal(mergeContract(st.contract, { items: [] }).keepApproved, true);
  assert.equal(normalizeProgress(JSON.parse(JSON.stringify(st))).contract.keepApproved, true);
});

test('CSV: başlık satırındaki ayarlar da belge dilinin ondalığıyla yazılır (α = 3,2; Plt ≤ 0,65)', async () => {
  const { runFlicker, flickerCsv } = await import('../src/net/flicker.js'), { setOutLang } = await import('../src/i18n.js');
  const R = runFlicker({ rows: [{ name: 'M', d: 1.5, F: 1, perHour: 2 }] }); R.settings.alpha = 3.2;
  const tr = flickerCsv(R); assert.match(tr, /α = 3,2/); assert.match(tr, /Plt ≤ 0,65/); assert.doesNotMatch(tr, /\d\.\d/);
  setOutLang('en'); try { assert.match(flickerCsv(R), /α = 3\.2/); } finally { setOutLang(null); }
});

test('metraj farkı: aynı ad farklı birimde karşılaştırılmaz; m ile 100 m çevrilir', async () => {
  const { quantityDiff } = await import('../src/progress/revdiff.js');
  const r = (unit, qty) => [{ key: 'Ek kalemler|Kablo', cat: 'Ek kalemler', item: 'Kablo', unit, qty }];
  assert.deepEqual(quantityDiff(r('m', 12), r('adet', 12)).rows.map((x) => [x.status, x.unit, x.dQty]), [['added', 'adet', 12], ['removed', 'm', -12]]);
  assert.deepEqual(quantityDiff(r('100 m', 0.5), r('m', 60)).rows.map((x) => [x.status, x.unit, x.dQty]), [['changed', 'm', 10]]);
});

test('yerleşik rapor şablonları: müşteri metninde program içi ad yok; malzeme listesi hak ediş için doğru yeri gösterir', async () => {
  const fs = await import('node:fs'), path = await import('node:path');
  const all = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((x) => (x.isDirectory() ? all(path.join(d, x.name)) : [path.join(d, x.name)]));
  for (const f of all('forms')) {
    const o = JSON.parse(fs.readFileSync(f, 'utf8')), s = [o.name, o.title, o.description, o.empty, ...(o.notes || [])].join(' ');
    assert.doesNotMatch(s, /panelMerge|Dalga \d|\(cablecores\)|\(wires\)|süresi süresi/u, f);
  }
  assert.match(JSON.parse(fs.readFileSync('forms/malzeme-listesi.vform', 'utf8')).notes[0], /hak ediş için METRAJ ve MALIYET/);
});

test('MESAJLAR: seçili armatür gücü bulgusundaki düğme yalnız o devrenin sembol ve cetvel gücünü günceller', async () => {
  const { getAttr } = await import('../src/electrical.js'), { registry } = await import('../src/ext-api.js'), { El } = await import('./_dom.js');
  await import('../src/ext/lightenergy.js'); const M = await import('../src/ext/messages.js'), R = await import('../src/ext/rules.js');
  const { p, doc, S, ids } = await armaturlu();
  S.blockMap.VC_ARMATUR_PANEL.type = 'B'; R.runCheck();
  const f = M.visibleFindings().find((x) => x.code === 'AYD.GUC' && x.refs.circuit === '1'); assert.ok(f);
  const el = new El('div'), tab = registry.tabs.find((x) => x.key === 'messages'); M.F.selected = f.id; tab.render(el);
  el.querySelectorAll('button').find((b) => b.textContent === 'Armatür gücüyle güncelle').fire('click');
  assert.deepEqual(ids.map((i) => getAttr(doc.items.get(i).e, 'GUC')), ['20', '20', '36']); assert.deepEqual(p.circuits.map((c) => c.P), [0.04, 0.036]);
  assert.ok(!M.visibleFindings().some((x) => x.code === 'AYD.GUC' && x.refs.circuit === '1'), 'bulgu kapanır');
  doc.undo(); assert.deepEqual(p.circuits.map((c) => c.P), [0.072, 0.036]);
});

test('Panolardan doldur: gücü eksik motor yalnız kendi satırını eksik yapar; motorun gücü listeye yazılınca hesap yapılır', () => {
  const { P } = proje([devre(1, 8), devre(2, '', { kind: 'motor', desc: 'Pompa' })]);
  const loads = genLoadsFromPanels(P.list); P.ext.losses = { gen: { loads, from: genLoadsSign(loads) } };
  assert.deepEqual(kayip().gen.incomplete, ['ADP/2']);
  loads.find((l) => l.motor).kW = 5.5;
  assert.equal(kayip().gen.ok, true);
});

const trafoSembol = (x, o = {}) => ({ type: 'INSERT', layer: '0', name: 'VC_TRAFO', insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...o });
test('METRAJ: blok içindeki trafo sembolünün modelden fazlası düşmez', async () => {
  const { costQuantities } = await import('../src/boqcost.js'), { P, doc } = proje([devre(1, 8)]);
  doc.blocks.set('KOSK', { name: 'KOSK', basePoint: { x: 0, y: 0, z: 0 }, entities: [trafoSembol(0)] });
  doc.addEntities('x', [0, 5, 9].map((x) => trafoSembol(x, { name: 'KOSK' })));
  const q = costQuantities(P.list, doc, P.source, { nested: true }).rows.filter((r) => /Transf/.test(r.item)).map((r) => [r.item, r.qty]);
  assert.deepEqual(q, [['Transformatör 250 kVA', 1], ['Transformatör', 2]]);
});

test('MALIYET: eski projede trafo sembolüne verilmiş fiyat ya da "hariç" seçimi modelden sayılan trafoda geçerli kalır', async () => {
  const { costQuantities, computeCost, autoMatch, normalizeState } = await import('../src/boqcost.js'), { P, doc } = proje([devre(1, 8)]);
  doc.addEntities('x', [trafoSembol(0)]);
  const q = costQuantities(P.list, doc, P.source), eski = 'Semboller / bloklar|Transformatör', yeni = 'Kaynak cihazları|Transformatör 250 kVA';
  const st = normalizeState({ lists: [{ id: 'L', name: 'L', currency: 'TRY', items: [{ poz: 'T1', desc: 'Trafo', unit: 'adet', price: 1000 }, { poz: 'T2', desc: 'Transformatör 250 kVA', unit: 'adet', price: 7 }] }], map: { [eski]: { poz: 'T1', list: 'L', auto: false } } });
  const satir = () => computeCost(q.rows, st, q).lines.find((l) => l.key === yeni);
  assert.equal(satir().amount, 1000);
  assert.equal(autoMatch(q.rows, st.lists, st.map).map[yeni], undefined, 'elle verilen eşlemenin yerine öneri geçmez');
  st.map[eski] = { skip: true }; assert.equal(satir().status, 'skip');
  st.map[eski] = { poz: 'T1', list: 'L' }; st.map[yeni] = {}; assert.equal(satir().status, 'unmapped', 'kullanıcı yeni kalemin eşlemesini kaldırabilir');
});

test('armatür gücü: PANO, MESAJLAR ile aynı %5 toleransı kullanır; boş GUC hep bildirilir', async () => {
  const { lumPowerDiff, energyCheck } = await import('../src/ext/lightenergy.js'), { setAttr } = await import('../src/electrical.js'), { doc, S, ids } = await armaturlu();
  const yaz = (id, w) => { const e = structuredClone(doc.items.get(id).e); setAttr(doc, e, 'GUC', w); doc.commit('güç', [{ id, before: doc.items.get(id).e, after: e }]); };
  const mesaj = () => energyCheck(doc).filter((f) => /^AYD\.GUC(YOK)?$/.test(f.code)).map((f) => f.key).sort(), pano = () => [...lumPowerDiff(doc).keys()].sort();
  assert.deepEqual([pano(), mesaj()], [[], []]);
  yaz(ids[2], '35'); assert.deepEqual([pano(), mesaj()], [[], []], '1 / 36 W sınırın içinde');
  yaz(ids[2], '33'); assert.deepEqual([pano(), mesaj()], [['ADP/2'], ['ADP/2']]);
  yaz(ids[0], '35'); yaz(ids[1], '35'); assert.deepEqual(pano(), ['ADP/2'], 'devre toplamı 70 / 72 W');
  yaz(ids[1], ''); assert.ok(pano().includes('ADP/1'), 'boş güç küçük devrede de söylenir');
  assert.ok(S.types.length);
});

test('armatüre atanmış tip artık yoksa projenin varsayılan tipi güç önermez', async () => {
  const { lumPowerDiff } = await import('../src/ext/lightenergy.js'), { doc, S } = await armaturlu();
  S.blockMap.VC_ARMATUR_PANEL.type = 'SILINDI'; S.params.defType = 'B';
  assert.equal(lumPowerDiff(doc).size, 0);
});

test('hak ediş: "onay fiyatında kalsın" ilk dondurmadan önce işaretlenirse kaybolmaz', async () => {
  const { freezeContract } = await import('../src/progress/contract.js');
  assert.equal(freezeContract({ lines: [] }, { keepApproved: true }).contract.keepApproved, true);
  const src = (await import('node:fs')).readFileSync('src/ext/progress.js', 'utf8');
  assert.match(src, /freezeContract\(cost, \{[^}]*keepApproved: st\.contract\.keepApproved/);
});
