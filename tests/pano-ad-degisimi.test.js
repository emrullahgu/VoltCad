// Pano adıyla anahtarlanan ayarlar: ad değişince taşınır, sahipsiz rapor isteği söylenir
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, El, bekle } from './_bosdeger.js';
import { newPanel, computeProject, exampleCircuits } from '../src/panel.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';
import { reportSection } from '../src/ext/busbar.js';

const panoUI = (project, H) => initPanelUI({ project, get current() { return project.list[project.cur]; }, set current(p) { project.cur = project.list.indexOf(p); }, save() {}, setProject() {}, projectResult: (p) => computeProject(project.list, project.source).get(p.name), descendants: () => new Set(), confirm: H.confirm, pickRoute() {}, newDrawing() {}, saveBlob: H.saveBlob });
class Rapor { constructor() { this.s = []; } heading(x) { this.s.push(x); } para(x) { this.s.push(x); } table(_c, r) { this.s.push(JSON.stringify(r)); } kv(r) { this.s.push(JSON.stringify(r)); } }

test('pano yeniden adlandırılınca ada bağlı ayarlar (bara, ısıl, yerleşim, kablolama) taşınır; silinince silinir', async () => {
  const a = newPanel(), b = newPanel(); a.name = 'TP-1'; b.name = 'TP-2'; a.circuits = exampleCircuits();
  const project = { list: [a, b], cur: 0, source: null, ext: { busbar: { panels: { 'TP-1': { report: true }, 'TP-2': { report: false } } }, thermal: { panels: { 'TP-1': { W: 600 } } }, vwire: { panels: { 'TP-1': { enabled: true } } }, plan: { x: 1 } } };
  const H = kur({ project }); El.prototype.showModal ||= () => {}; panoUI(project, H);
  panelDialog(); await bekle();
  const ad = H.form.querySelectorAll('input').find((x) => x.value === 'TP-1'); yaz(ad, 'ADP');
  assert.equal(a.name, 'ADP');
  assert.deepEqual(Object.keys(project.ext.busbar.panels).sort(), ['ADP', 'TP-2']); assert.equal(project.ext.thermal.panels.ADP.W, 600); assert.equal(project.ext.vwire.panels.ADP.enabled, true);
  const D = new Rapor(); reportSection(D, { list: project.list, issues: [], findings: [] }); assert.match(D.s.join('\n'), /ADP/);
  H.form.querySelectorAll('button').find((x) => x.textContent === 'Panoyu sil').click(); await bekle();
  assert.equal(project.list.length, 1); assert.deepEqual(Object.keys(project.ext.busbar.panels), ['TP-2']);
});

test('eski projede sahipsiz kalmış bara raporu isteği sessizce atlanmaz', () => {
  const p = newPanel(); p.name = 'YENİ';
  kur({ project: { list: [p], cur: 0, source: null, ext: { busbar: { panels: { ESKİ: { report: true } } } } } });
  const D = new Rapor(), ctx = { list: [p], issues: [], findings: [] }; reportSection(D, ctx);
  assert.match(D.s.join('\n'), /"ESKİ" panosu projede yok/); assert.ok(ctx.findings.some((f) => f.severity === 'unchecked'));
});
