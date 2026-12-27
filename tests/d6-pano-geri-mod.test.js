// PANO: katalog kaydı ve alan düzenlemesi geri alınır; ana şalter en elverişsiz işletme modunun akımıyla önerilir ve denetlenir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { computeProject, newPanel, panelStatus, panelCsv, setPanelLoad } from '../src/panel.js';
import { normalizeNet } from '../src/net/model.js';
import { panelNetLoad } from '../src/net/loadflow.js';
import { GridModel } from '../src/ui/grid.js';
import { circuitSource, circuitPlan, applyCircuitPatches } from '../src/datagrid.js';
import { S, loadGeneric, applyToProject, syncAll } from '../src/ext/catalog.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';
import pack from '../src/rules/panel.js';
import fs from 'node:fs';

const devre = (no, x = {}) => ({ no, desc: `Priz ${no}`, kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 25, S: 2.5, cable: 'NYM 3x2,5', curve: 'B', rcd: true, ...x });
function kur(circuits = [devre('1'), devre('2', { P: 3.5 })]) {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const f = new El('form'), dlg = new El('div'), doc = new CadDocument(); document.body.append(dlg); dlg.append(f);
  let kapat = null;
  const pn = { ...newPanel(), name: 'DP', circuits };
  const C = { project: { list: [pn], cur: 0 }, current: pn, saves: 0, save() { C.saves++; }, setProject(p) { C.project = p; C.current = p.list[0]; }, projectResult: (p) => computeProject(C.project.list, null).get(p.name), descendants: (n) => new Set([n]) };
  setHost({ h, $: () => dlg, fmt: (v) => String(v), toast() {}, openDlg: (fn) => new Promise((res) => { f.replaceChildren(); kapat = res; fn(f, res, () => {}); }), modelDoc: doc, editor: {}, app: {}, project: () => C.project, saveProject: () => C.save() });
  initPanelUI(C);
  const dugme = (s) => f.querySelectorAll('button').find((b) => b.textContent === s);
  const yaz = (eski, v) => { const el = f.querySelectorAll('input').find((x) => x.value === eski); el.value = v; el.fire('input'); return el; };
  return { f, C, pn, doc, dugme, yaz, kapat: () => kapat(null) };
}

test('PANO: kapanan her alan düzenlemesi tek geri alma adımıdır; yazarken adım oluşmaz', () => {
  const { f, pn, doc, yaz, C } = kur(); panelDialog(); const once = structuredClone(pn);
  const el = yaz('3.5', '4'); yaz('4', '4.5'); assert.equal(doc.undoStack.length, 0); el.fire('change');
  assert.equal(doc.undoStack.length, 1); assert.match(doc.undoStack[0].label, /DP\/2/); el.fire('change'); assert.equal(doc.undoStack.length, 1, 'değişmeyen alan adım üretmez');
  yaz('NYM 3x2,5', 'NYM 3x4').fire('change'); // ad; kesit ve kablo birlikte değişir
  f.fire('change'); // satır yeniden kurulunca sahte DOM'da olay forma ulaşmaz (tarayıcıda yol baştan bellidir)
  assert.equal(pn.circuits[0].S, 4); assert.equal(doc.undoStack.length, 2);
  const son = structuredClone(pn), s = C.saves;
  doc.undo(); assert.equal(pn.circuits[0].S, 2.5); assert.equal(pn.circuits[1].P, 4.5); doc.undo(); assert.deepEqual(pn, once); assert.ok(C.saves > s);
  doc.redo(); doc.redo(); assert.deepEqual(pn, son);
});

test('PANO: düğmenin değiştirdiği değer sonraki alan adımına karışmaz; alan kapanmadan kapanan pencere düzenlemeyi kaybetmez', async () => {
  const { pn, doc, yaz, dugme, kapat } = kur(); panelDialog();
  dugme('+ Devre').fire('click'); assert.equal(pn.circuits.length, 3); assert.equal(doc.undoStack.length, 0);
  yaz('3.5', '5'); kapat(); await new Promise((r) => setTimeout(r, 5));
  assert.equal(doc.undoStack.length, 1); doc.undo(); assert.equal(pn.circuits[1].P, 3.5); assert.equal(pn.circuits.length, 3);
});

test('PANO: geri alma, sonradan başka yoldan değişen alanın üzerine yazmaz; kopyalanan projede de aynı devreyi bulur', () => {
  const { pn, doc, yaz, C } = kur(); panelDialog(); yaz('3.5', '4').fire('change');
  C.project = structuredClone(C.project); doc.undo(); assert.equal(C.project.list[0].circuits[1].P, 3.5); doc.redo();
  C.project.list[0].circuits[1].P = 9; doc.undo(); assert.equal(C.project.list[0].circuits[1].P, 9); assert.equal(pn.circuits[1].P, 4);
});

test('katalog kaydını uygulama tek geri alma adımıdır (devre, ana şalter, besleme, kaynak, eşitleme)', async () => {
  await loadGeneric(Object.fromEntries(fs.readdirSync('data/catalog/generic').map((f) => [f, JSON.parse(fs.readFileSync(`data/catalog/generic/${f}`, 'utf8'))])));
  const { C, pn, doc } = kur(), hal = () => structuredClone([C.project.source, pn]);
  for (const [id, hedef] of [['gen-mcb-1p-c-6ka', { type: 'circuit', panel: 'DP', index: 0 }], ['gen-cable-n2xh-4', { type: 'circuit', panel: 'DP', index: 0 }], ['gen-mccb-160-3p-tm-36ka', { type: 'main', panel: 'DP' }], ['gen-cable-nyy-50', { type: 'feeder', panel: 'DP' }], ['gen-trafo-oil-400kva', { type: 'source' }]]) {
    const once = hal(), n = doc.undoStack.length; applyToProject(id, hedef); const son = hal();
    assert.notDeepEqual(son, once, id); assert.equal(doc.undoStack.length, n + 1, id);
    doc.undo(); assert.deepEqual(hal(), once, id); doc.redo(); assert.deepEqual(hal(), son, id);
  }
  const n = doc.undoStack.length; pn.feeder.S = 16; syncAll(); assert.equal(pn.feeder.S, 50); assert.equal(doc.undoStack.length, n + 1); doc.undo(); assert.equal(pn.feeder.S, 16);
  assert.ok(S.store.get('gen-cable-nyy-50'));
});

// ---- işletme modu ----
// Elle hesap (400 V, cos φ 0,8, ideal kaynaklar, hat boyları yok sayılır): I = P / (√3·400·0,8)
//   A panosu 40 kW → 72,17 A (şalter 80 A) · B panosu 30 kW → 54,13 A (şalter 63 A)
//   T2 devre dışı, kuplaj kapalı: A girişinden 72,17 + 54,13 = 126,30 A → 160 A
const I = (kW) => (kW * 1000) / (Math.sqrt(3) * 400 * 0.8);
const pano = (name, P, x = {}) => ({ ...newPanel(), name, supply: 'trafo', ks: 1, feeder: { cable: 'NYY 4x95', L: 0, S: 95, mat: 'Cu' }, Ze: 0.05, Ik3: 5, Icn: 25, circuits: [{ no: '1', desc: 'Güç', kind: 'diger', phase: '3F', P, cos: 0.8, L: 0.01, S: 50, cable: 'NYY 4x50', curve: 'C' }], ...x });
const T2 = { id: 'T2', kind: 'grid', name: 'T2', bus: 'B', role: 'normal', params: {}, sw: {} }, K1 = { id: 'K1', name: 'K1', a: 'A', b: 'B', normal: 'open' };
const MOD = { id: 'M2', name: 'T2 arızalı', kind: 'coupling', sw: { 'M:B': 'open', 'Q:K1': 'closed' }, active: true };
function hesap(list, raw) {
  const net = raw && normalizeNet(raw), off = setPanelLoad((l, s, panelRes) => panelNetLoad(l, s, net, { panelRes }));
  try { const res = computeProject(list, null); return { res, csv: panelCsv(list[0], list, null), a: res.get('A'), q: panelStatus(list[0], res.get('A')) }; } finally { off(); }
}
const NET = { sources: [T2], couplings: [K1], modes: [{ id: 'N', name: 'Normal', kind: 'normal', sw: {}, active: true }, MOD] };
const main = (pn, res) => pack.rules.find((x) => x.code === 'PNL.MAIN').check({ pn, res });

test('ana şalter önerisi: bir trafo devre dışı, kuplaj kapalıyken geçen akım; mod adıyla yazılır', () => {
  const { a, res, csv } = hesap([pano('A', 40), pano('B', 30)], NET);
  assert.ok(Math.abs(a.It - 72.17) < 0.01); assert.ok(Math.abs(a.netLoad.I - (I(40) + I(30))) < 0.05, String(a.netLoad.I)); assert.ok(Math.abs(a.netLoad.I - 126.30) < 0.05);
  assert.equal(a.netLoad.mode, 'T2 arızalı'); assert.equal(a.main, 160); assert.equal(a.warnMain, false); assert.match(csv, /126,3 A.*T2 arızalı/);
  assert.equal(res.get('B').main, 63); assert.equal(res.get('B').netLoad.over, false);
  // eşzamanlılık her panoda kendi yüküne uygulanır: 0,5·72,17 + 0,8·54,13 = 79,39 A
  assert.ok(Math.abs(hesap([pano('A', 40, { ks: 0.5 }), pano('B', 30, { ks: 0.8 })], NET).a.netLoad.I - 79.39) < 0.05);
});

test('pano yalnız kendi yükünü taşıdığı modda kendi talep akımıyla denetlenir: hat düşümü sınırdaki ana şaltere yeni hata vermez', () => {
  // 55 kW → 99,23 A (en yüklü faz 230 V ile 99,64 A) ≤ 100 A; yük akışı düşük gerilimde aynı yükü 100,6 A bulur
  const uzun = (S = 50) => ({ cable: `NYY 4x${S}`, L: 60, S, mat: 'Cu' }), A = () => pano('A', 55, { feeder: uzun(), mainIn: 100 });
  const sinir = { ...NET, modes: [NET.modes[0], { ...MOD, name: 'T1 arızalı', sw: { 'M:A': 'open', 'Q:K1': 'closed' } }] };
  const r = hesap([A(), pano('B', 5)], sinir); assert.equal(r.a.warnMain, false); assert.equal(r.q.status, hesap([A(), pano('B', 5)], null).q.status);
  // B girişi A'nın yükünü de taşır: 99,23 + 9,02 = 108,25 A → 125 A
  assert.ok(Math.abs(r.res.get('B').netLoad.I - (I(55) + I(5))) < 0.5, String(r.res.get('B').netLoad.I)); assert.equal(r.res.get('B').main, 125);
  // yedek jeneratör ve aynı baradaki KGK / GES de panonun kendi yükünü büyütmez
  for (const kind of ['gen', 'ups', 'pv', 'storage', 'trafo']) assert.equal(hesap([A()], { sources: [{ id: 'G1', kind, name: 'G1', bus: 'A', role: kind === 'gen' ? 'backup' : 'normal', params: {}, sw: {} }] }).a.warnMain, false, kind);
});

test('elle girilen ana şalter ve besleme kablosu mod akımıyla denetlenir', () => {
  const L = [pano('A', 40, { mainIn: 100 }), pano('B', 30)], { a, q } = hesap(L, NET);
  assert.equal(a.warnMainBy, 'mode'); assert.equal(q.status, 'bad'); assert.match(q.level.find((x) => x.code === 'PNL.MAIN').text, /100 A < 126,3 A.*T2 arızalı/); assert.match(main(L[0], a).message, /T2 arızalı/);
  // NYY 25 mm² (C yöntemi, PVC, 3 yüklü): Iz′ 80 A'e yeter, 160 A'e yetmez
  const K = () => [pano('A', 40, { feeder: { cable: 'NYY 4x25', L: 0, S: 25, mat: 'Cu' } }), pano('B', 30)];
  assert.equal(hesap(K(), null).a.feedAmp.okIz, true); assert.equal(hesap(K(), NET).a.feedAmp.okIz, false);
});

test('ağ modelinde ek kaynak ve kuplaj yoksa sonuç değişmez', () => {
  const L = () => [pano('A', 40), pano('B', 30)], yok = computeProject(L(), null).get('A');
  for (const raw of [null, {}]) assert.deepEqual(hesap(L(), raw).a, yok);
});

test('komşu baranın yükü eksikse, kuplajlı mod yoksa ya da hesap yapılamazsa "kontrol edilemedi"; kesin aşım yine uygunsuzdur', () => {
  const loadunk = (q) => q.level.find((x) => x.code === 'PNL.LOADUNK')?.text || '';
  const eksik = hesap([pano('A', 40, { mainIn: 160 }), pano('B', '')], NET);
  assert.equal(eksik.a.incomplete.length, 0); assert.equal(eksik.q.status, 'unchecked', JSON.stringify(eksik.q)); assert.match(loadunk(eksik.q), /B\/1/);
  const modsuz = hesap([pano('A', 40), pano('B', 30)], { ...NET, modes: [] });
  assert.equal(modsuz.q.status, 'unchecked', JSON.stringify(modsuz.q)); assert.match(loadunk(modsuz.q), /K1.*ISLETMEMODU/); assert.equal(pack.rules.find((x) => x.code === 'PNL.LOADUNK').check({ pn: pano('A', 40), res: modsuz.a }).fixCmd, 'ISLETMEMODU');
  assert.equal(loadunk(hesap([pano('A', 40), pano('B', 30)], { ...NET, modes: [], couplings: [{ ...K1, locked: true }] }).q), '');
  // kuplajlı mod var ama hesaba katılmıyor: "Önerilen modları ekle" onu yeniden eklemez, giderme yolu kutudur
  const kapali = loadunk(hesap([pano('A', 40), pano('B', 30)], { ...NET, modes: [NET.modes[0], { ...MOD, active: false }] }).q); assert.match(kapali, /T2 arızalı.*hesaba kat/); assert.doesNotMatch(kapali, /Önerilen/);
  const B2 = pano('B', 30); B2.circuits.push({ ...B2.circuits[0], no: '2', P: '' });
  assert.equal(hesap([pano('A', 40, { mainIn: 100 }), B2], NET).q.status, 'bad');
  const off = setPanelLoad(() => { throw new Error('x'); }), w = console.warn; console.warn = () => {};
  try { const p = pano('A', 40); assert.match(loadunk(panelStatus(p, computeProject([p], null).get('A'))), /çözülemedi/); } finally { console.warn = w; off(); }
});

test('kuplajlı tali panolar: üst panodaki çıkış da mod akımıyla denetlenir', () => {
  const L = [pano('A', 5), pano('T1', 40, { parent: 'A' }), pano('T2', 30, { parent: 'A' })];
  const r = hesap(L, { couplings: [{ ...K1, a: 'T1', b: 'T2' }], modes: [{ id: 'X', name: 'T2 beslemesi açık', kind: 'coupling', sw: { 'M:T2': 'open', 'Q:K1': 'closed' }, active: true }] });
  const v = r.a.rows.find((x) => x.no === '→T1'); assert.equal(r.res.get('T1').main, 160); assert.equal(v.InUsed, 160); assert.ok(Math.abs(v.Imax - 126.30) < 0.05);
  L[1].feeder.In = 100; assert.equal(hesap(L, { couplings: [{ ...K1, a: 'T1', b: 'T2' }], modes: [{ id: 'X', name: 'x', kind: 'coupling', sw: { 'M:T2': 'open', 'Q:K1': 'closed' }, active: true }] }).a.rows.find((x) => x.no === '→T1').warnIn, true);
});

test('VERITABLO: yük türü seçili devrelerin hepsine birden verilir (Ctrl+D)', () => {
  const P = { list: [{ ...newPanel(), name: 'DP', circuits: [devre('1'), devre('2'), devre('3')] }] }, src = circuitSource(P), m = new GridModel(src), c = m.columns.findIndex((x) => x.key === 'loadType');
  m.setCell(0, c, 'ev'); m.sel.ranges = [{ r0: 0, c0: c, r1: 2, c1: c }]; assert.equal(m.fillDown().errors.length, 0);
  applyCircuitPatches(P, circuitPlan(P, m.changes()).patches, 'after'); assert.deepEqual(P.list[0].circuits.map((x) => x.loadType), ['ev', 'ev', 'ev']);
});

test('YUKAKISI eklentisi açık projenin mod akımını pano cetveline verir; başka pano listesi çizimin ağına bağlanmaz', async () => {
  await import('../src/ext/loadflow.js');
  const { C, doc } = kur(); C.project.list = [pano('A', 40), pano('B', 30)]; doc.net = normalizeNet(NET);
  assert.equal(computeProject(C.project.list, null).get('A').main, 160); assert.equal(computeProject([pano('A', 40)], null).get('A').netLoad, undefined);
  doc.net = null; assert.equal(computeProject(C.project.list, null).get('A').main, 80);
});

test('AGMODELI: ek kaynağın Rol ve Bara kutuları okunacak kadar geniş', () => {
  const src = fs.readFileSync('src/ext/netmodel.js', 'utf8');
  assert.match(src, /const WIDE = \{ style: 'min-width:\d+px' \}/); for (const k of ['role', 'bus']) assert.ok(new RegExp(`sources\\[i\\]\\.${k} = v; \\}\\), WIDE\\)`).test(src), k);
});
