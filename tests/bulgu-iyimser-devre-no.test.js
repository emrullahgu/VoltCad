// Devre numarası değişince / devre silinince numaraya bağlı hesap ayarları: harmonik yük sessizce "doğrusal" olmaz, elle kayıp kaybolmaz
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, El, bekle } from './_bosdeger.js';
import { newPanel, computeProject } from '../src/panel.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';
import { buildNetModel } from '../src/net/model.js';
import { runHarmonicStudy } from '../src/net/harmflow.js';
import { renumberCircuitData } from '../src/panelkeys.js';
import { applyCircuitPatches } from '../src/datagrid.js';
import { panelLosses, fillDefaults } from '../src/thermal.js';

const proje = () => {
  const p = { ...newPanel(), name: 'AP', supply: 'trafo', mainIn: 100, feeder: { cable: 'NYY', L: 10, S: 35, mat: 'Cu' }, circuits: [1, 2, 11].map((n) => ({ no: String(n), desc: `Yük ${n}`, kind: 'diger', phase: '3F', P: 20, cos: 0.95, L: 20, S: 10, cable: 'NYY', In: 40, curve: 'C' })) };
  return { list: [p], cur: 0, source: { kind: 'trafo', Sr: 100, uk: 6, Pk: 1.75, SkQ: 100 }, ext: {
    harmflow: { loads: { 'C:AP/1': { spec: '6p' } } }, motordyn: { motors: { 'AP/1': { J: 9 }, 'AP/2': { J: 5 } }, keys: ['AP/1', 'AP/11'] }, thermal: { panels: { AP: { overrides: { 'c:1': { P: 120 }, 'c:2': { P: 7 }, main: { P: 3 } } } } } } };
};
const thd = (project) => runHarmonicStudy({ M: buildNetModel({ project, net: null }), lf: false, scan: false, settings: project.ext.harmflow }).buses.find((b) => b.name === 'AP').THDv;
const kayip = (project) => panelLosses(project.list[0], computeProject(project.list, project.source).get('AP'), fillDefaults({ ...project.ext.thermal.panels.AP })).total;
const ui = async (project) => { const H = kur({ project }); El.prototype.showModal ||= () => {}; initPanelUI({ project, get current() { return project.list[0]; }, set current(p) { /* tek pano */ }, save() {}, setProject() {}, projectResult: (p) => computeProject(project.list, project.source).get(p.name), descendants: () => new Set() }); panelDialog(); await bekle(); return H; };
const no = (H, v) => H.form.querySelectorAll('input').find((x) => x.value === v && x.parentNode.tagName === 'TD');
const yazTus = (el, s) => { for (let i = 1; i <= s.length; i++) { el.value = s.slice(0, i); el.fire('input'); } yaz(el, s); };

test('pano penceresi: numara değişince harmonik kaynak ve elle kayıp yeni numaraya taşınır (THDv ve kayıp aynı kalır)', async () => {
  const project = proje(), t0 = thd(project), k0 = kayip(project), H = await ui(project);
  assert.ok(t0 > 0.3, String(t0));
  yazTus(no(H, '1'), '15');
  assert.equal(project.list[0].circuits[0].no, '15'); assert.deepEqual(Object.keys(project.ext.harmflow.loads), ['C:AP/15']);
  assert.ok(Math.abs(thd(project) - t0) < 1e-9); assert.ok(Math.abs(kayip(project) - k0) < 1e-9);
  assert.deepEqual(project.ext.motordyn.keys, ['AP/15', 'AP/11']); assert.equal(project.ext.motordyn.motors['AP/15'].J, 9);
});

test('pano penceresi: yer değiştirme (1 ↔ 2) ara çakışmaya rağmen ayarları doğru devrede tutar; silinen devrenin ayarı kalmaz', async () => {
  const project = proje(), [a, b] = project.list[0].circuits, H = await ui(project);
  const ilk = no(H, '1'), iki = no(H, '2');
  yaz(ilk, '2', 'input'); yaz(ilk, '2'); assert.equal(project.ext.motordyn.motors['AP/1'].J, 9, 'çakışma sürerken taşınmaz');
  yaz(iki, '1', 'input'); yaz(iki, '1');
  assert.deepEqual([a.no, b.no], ['2', '1']); assert.equal(project.ext.motordyn.motors['AP/2'].J, 9); assert.equal(project.ext.motordyn.motors['AP/1'].J, 5);
  assert.equal(project.ext.thermal.panels.AP.overrides['c:2'].P, 120); assert.equal(project.ext.thermal.panels.AP.overrides.main.P, 3);
  H.form.querySelectorAll('button').filter((x) => x.textContent === '×')[0].click(); await bekle();
  assert.equal(project.list[0].circuits.length, 2); assert.deepEqual(project.ext.harmflow.loads, {}); assert.ok(!('AP/2' in project.ext.motordyn.motors));
});

test('veri tablosu: numara değişikliği ve geri alınması ayarları birlikte taşır', () => {
  const project = proje(), once = structuredClone(project.ext), yama = [{ pi: 0, ci: 0, set: { no: '2' }, prev: { no: '1' } }, { pi: 0, ci: 1, set: { no: '1' }, prev: { no: '2' } }];
  applyCircuitPatches(project, yama, 'after'); assert.ok(project.ext.harmflow.loads['C:AP/2']); assert.equal(project.ext.motordyn.motors['AP/1'].J, 5);
  applyCircuitPatches(project, yama, 'before'); assert.deepEqual(JSON.parse(JSON.stringify(project.ext)), once);
});

test('adı "AP/1" ile başlayan başka panonun kayıtları ve benzer numaralar değişmez', () => {
  const project = proje(); project.list.push({ ...newPanel(), name: 'AP/1' });
  project.ext.harmflow.loads = { 'C:AP/1': { spec: '6p' }, 'C:AP/1/3': { spec: '6p' }, 'C:AP/11': { spec: '6p' } };
  renumberCircuitData(project, 'AP', new Map([['3', '4'], ['11', '12']]));
  assert.deepEqual(Object.keys(project.ext.harmflow.loads).sort(), ['C:AP/1', 'C:AP/1/3', 'C:AP/12']);
});
