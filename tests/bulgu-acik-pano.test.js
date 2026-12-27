// PANO penceresi ve VERITABLO: devre numarası değişince ağ modelindeki (doc.net) kayıtlar da taşınır; proje değişikliği kural denetimini bayatlatır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, El, bekle } from './_bosdeger.js';
import { CadDocument } from '../src/document.js';
import { newPanel, computeProject } from '../src/panel.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';
import { buildNetModel, emptyNet } from '../src/net/model.js';
import { buildSource, applyChanges } from '../src/ext/datagrid.js';
import { GridModel } from '../src/ui/grid.js';
import { renumberCircuitData, renamePanel } from '../src/panelkeys.js';
import { readFileSync } from 'node:fs';
import { registry, setSysvar, getSysvar } from '../src/ext-api.js';
import { R, runCheck, cancelSchedule, staleText } from '../src/ext/rules.js';

const proje = () => ({ list: [{ ...newPanel(), name: 'AP', supply: 'trafo', mainIn: 100, circuits: [1, 2, 11].map((n) => ({ no: String(n), desc: `Yük ${n}`, kind: 'diger', phase: '3F', P: 20, cos: 0.95, L: 20, S: 10, cable: 'NYY', In: 40, curve: 'C' })) }], cur: 0, source: { kind: 'trafo', Sr: 100, uk: 6, Pk: 1.75, SkQ: 100 }, ext: {} });
const agli = () => { const doc = new CadDocument(); doc.net = { ...emptyNet(), switches: { 'B:AP/1': { normal: 'open', locked: true } }, lines: { 'B:AP/1': { L: 33 }, 'B:AP/11': { L: 7 } }, loadConn: { 'C:AP/1': { conn: 'a' } } }; return doc; };
const ui = async (project, doc) => { const H = kur({ project, doc }); El.prototype.showModal ||= () => {}; initPanelUI({ project, get current() { return project.list[0]; }, set current(p) { /* tek pano */ }, save() { H.saveProject(); }, setProject() {}, projectResult: (p) => computeProject(project.list, project.source).get(p.name), descendants: () => new Set() }); panelDialog(); await bekle(); return H; };
const no = (H, v) => H.form.querySelectorAll('input').find((x) => x.value === v && x.parentNode.tagName === 'TD');
const acik = (project, doc) => [...buildNetModel({ project, net: doc.net }).switches].filter(([, s]) => (s.normal ?? s.state) === 'open').map(([id]) => id);

test('numara değişince açık ve kilitli şalter, hat tanımı ve faz bağlantısı yeni numaraya geçer; geri al / yinele birlikte', async () => {
  const project = proje(), doc = agli(), once = structuredClone(doc.net), H = await ui(project, doc);
  assert.deepEqual(acik(project, doc), ['B:AP/1']);
  yaz(no(H, '1'), '15', 'input'); yaz(no(H, '15'), '15');
  assert.deepEqual(acik(project, doc), ['B:AP/15']);
  assert.deepEqual(doc.net.lines, { 'B:AP/15': { L: 33 }, 'B:AP/11': { L: 7 } }); assert.deepEqual(Object.keys(doc.net.loadConn), ['C:AP/15']);
  const sonra = structuredClone(doc.net);
  doc.undo(); assert.equal(project.list[0].circuits[0].no, '1'); assert.deepEqual(doc.net, once); assert.deepEqual(acik(project, doc), ['B:AP/1']);
  doc.redo(); assert.equal(project.list[0].circuits[0].no, '15'); assert.deepEqual(doc.net, sonra);
});

test('yer değiştirme (1 ↔ 2): her devre kendi şalterini korur; ağda kaydı olmayan numara da tek adımda geri alınır', async () => {
  const project = proje(), doc = agli(), H = await ui(project, doc), a = no(H, '1'), b = no(H, '2');
  yaz(a, '2', 'input'); yaz(a, '2'); yaz(b, '1', 'input'); yaz(b, '1');
  assert.deepEqual(acik(project, doc), ['B:AP/2']);
  const n = doc.undoStack?.length; doc.net.switches = {};
  doc.net = emptyNet(); yaz(no(H, '11'), '12', 'input'); yaz(no(H, '12'), '12');
  assert.equal(project.list[0].circuits[2].no, '12'); assert.equal(doc.undoStack?.length, n + 1);
  doc.undo(); assert.deepEqual(project.list[0].circuits.map((c) => c.no), ['2', '1', '11']); doc.redo(); assert.equal(project.list[0].circuits[2].no, '12');
});

test('VERITABLO: numara değişikliği ağ modelini de taşır, geri al / yinele birlikte', () => {
  const project = proje(), doc = agli(), once = structuredClone(doc.net), H = kur({ project, doc });
  const src = buildSource('circuits', {}, H), m = new GridModel({ columns: src.columns, rows: src.rows });
  m.setCell(0, m.colIndex('no'), '15');
  const r = applyChanges(src, m, H); assert.ok(r.ok, r.message);
  assert.equal(project.list[0].circuits[0].no, '15'); assert.deepEqual(acik(project, doc), ['B:AP/15']);
  doc.undo(); assert.deepEqual(doc.net, once); assert.equal(project.list[0].circuits[0].no, '1');
  doc.redo(); assert.deepEqual(acik(project, doc), ['B:AP/15']);
});

test('SEMAURET seçimi (sürücü) devresiyle taşınır; silinen devreninki yeni devreye geçmez', async () => {
  const project = proje(), doc = agli(), ov = { 'AP/1': { start: 'vfd' }, 'AP/11': { start: 'dol' } }; doc.net = null; doc.vcSchemgen = { settings: { overrides: ov } };
  const H = await ui(project, doc), oku = () => doc.vcSchemgen.settings.overrides;
  yaz(no(H, '1'), '15', 'input'); yaz(no(H, '15'), '15');
  assert.deepEqual(oku(), { 'AP/15': { start: 'vfd' }, 'AP/11': { start: 'dol' } });
  doc.undo(); assert.deepEqual(oku(), ov); assert.equal(project.list[0].circuits[0].no, '1'); doc.redo(); assert.ok(oku()['AP/15']);
  const n = doc.undoStack.length;
  H.form.querySelectorAll('button').filter((x) => x.textContent === '×')[0].click(); await bekle();
  // devre silme artık kendisi bir geri alma adımıdır: geri alınca satır da numarasıyla döner
  assert.deepEqual(oku(), { 'AP/11': { start: 'dol' } }); assert.equal(doc.undoStack.length, n + 1);
  doc.undo(); assert.equal(project.list[0].circuits[0].no, '15'); assert.deepEqual(oku(), { 'AP/15': { start: 'vfd' }, 'AP/11': { start: 'dol' } });
});

test('daha eski bir ağ düzenlemesi geri alınırken pano adı da önce geri döner', () => {
  const project = proje(), doc = new CadDocument(), a = { ...emptyNet(), switches: { 'B:AP/1': { normal: 'open' } } }; doc.net = null;
  doc.commit('ağ', [], { undo: () => { doc.net = a; }, redo: () => { doc.net = null; } }); // ağdaki kayıt silinmiş
  renamePanel({ project: () => project, doc, pn: project.list[0], to: 'XP' });
  doc.undo(); assert.equal(project.list[0].name, 'AP'); doc.undo(); assert.deepEqual(acik(project, doc), ['B:AP/1']);
});

test('döşeme şekli değişince elle girilen Iz′ kalır ama söylenir', async () => {
  const project = proje(), H = await ui(project, agli()), [a, b] = project.list[0].circuits; a.Iz = 50; b.Iz = 60;
  const sec = H.form.querySelectorAll('select').filter((s) => s.querySelectorAll('option').some((o) => o.value === 'A1')); // ilki panonun, sonrakiler devrelerin
  assert.equal(sec.length, 4);
  yaz(sec[1], 'A1'); assert.equal(a.Iz, 50); assert.ok(H.toasts.some(([m, e]) => e && /1 \(50 A\)/.test(m)));
  H.toasts.length = 0; yaz(sec[0], 'E'); assert.ok(H.toasts.some(([m]) => /2 \(60 A\)/.test(m) && !/50 A/.test(m)), 'kendi döşemesi olan devre panodan etkilenmez');
  H.toasts.length = 0; yaz(sec[3], 'A1'); assert.deepEqual(H.toasts, []);
});

test('adı "AP/1" olan başka panonun ağ kayıtlarına dokunulmaz', () => {
  const project = proje(); project.list.push({ ...newPanel(), name: 'AP/1' });
  const net = { ...emptyNet(), switches: { 'B:AP/1/1': { normal: 'open' }, 'B:AP/11': { normal: 'open' } } };
  assert.deepEqual(Object.keys(renumberCircuitData(project, 'AP', new Map([['1', '9'], ['11', '12']]), net).switches), ['B:AP/1/1', 'B:AP/12']);
});

test('PANO penceresinde düzenleme çizimi değiştirmese de kural denetimini bayatlatır ve canlı kipte yeniden denetler', async () => {
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.ok(main.split(/\r?\n/).some((l) => l.startsWith('const savePanel = ') && l.includes('EXT.rulesProject?.()')));
  const project = proje(), doc = agli(), live = getSysvar('RULELIVE'), H = await ui(project, doc);
  H.saveProject = () => registry.rulesProject?.();
  try {
    setSysvar('RULELIVE', 0); cancelSchedule(); runCheck({ quiet: true }); assert.equal(R.stale, false);
    H.saveProject(); assert.equal(R.stale, false, 'içerik aynı: pencere açılıp kapanınca bayatlamaz');
    project.cur = 5; project.ext.rules = { ignored: { x: {} } }; H.saveProject(); assert.equal(R.stale, false, 'etkin pano ve yok sayma listesi denetim girdisi değil');
    yaz(no(H, '11'), '12', 'input'); assert.equal(R.stale, true); assert.ok(staleText());
    runCheck({ quiet: true }); assert.equal(R.stale, false);
    setSysvar('RULELIVE', 1); cancelSchedule(); project.list[0].circuits[0].P = 30; assert.equal(registry.rulesProject(), true, 'canlı kip: yeniden denetim planlanır');
  } finally { cancelSchedule(); setSysvar('RULELIVE', live); cancelSchedule(); R.everRun = false; }
});

test('"AP/2" adlı bir pano varken de AP\'nin 2. devresinin şalteri devresiyle taşınır; AP/2 panosununkiler kalır', () => {
  const project = proje(); project.list.push({ ...newPanel(), name: 'AP/2', parent: 'AP', circuits: [] });
  const net = { ...emptyNet(), switches: { 'B:AP/2': { normal: 'open' }, 'B:AP/2/1': { normal: 'open' }, 'P:AP/2': {} } };
  assert.deepEqual(Object.keys(renumberCircuitData(project, 'AP', new Map([['2', '7']]), net).switches).sort(), ['B:AP/2/1', 'B:AP/7', 'P:AP/2']);
});

test('3B tavada devreye elle girilen kablo çapı numarayla taşınır; geri alma arada girilen çapı düşürmez', async () => {
  const project = proje(), doc = agli(), H = await ui(project, doc);
  doc._tray3d = { settings: {}, unitMm: 1, sel: { 'AP/1': { od: 31 } } };
  yaz(no(H, '1'), '15', 'input'); yaz(no(H, '15'), '15');
  assert.deepEqual(doc._tray3d.sel, { 'AP/15': { od: 31 } });
  doc._tray3d.sel['AP/2'] = { od: 22 };
  doc.undo(); assert.deepEqual(doc._tray3d.sel, { 'AP/1': { od: 31 }, 'AP/2': { od: 22 } });
  doc.redo(); assert.deepEqual(doc._tray3d.sel, { 'AP/15': { od: 31 }, 'AP/2': { od: 22 } });
});
