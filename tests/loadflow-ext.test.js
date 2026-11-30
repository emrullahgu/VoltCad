// YUKAKISI eklentisi (src/ext/loadflow.js): komutlar, sekme, CSV, rapor bölümü, KAYIPRAPOR akım kaynağı, sağlayıcı, LISP
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, lossLoadSource, loadFlowResult } from '../src/ext-api.js';
import { lfState, computeLoadFlow, render, exportCsv, lfReport, cableLookup } from '../src/ext/loadflow.js';
import { computeAll } from '../src/ext/losses.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { Lisp } from '../src/lisp.js';
import { computeProject } from '../src/panel.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup() {
  const doc = new CadDocument();
  doc.net = buildingNet();
  const project = buildingProject();
  const msgs = [], saved = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob: async (...a) => saved.push(a),
  };
  setHost(H);
  return { doc, project, H, msgs, saved, mk };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };

test('komut adları, menü, sekme, dışa aktarma ve kancalar kayıtlı', () => {
  for (const c of ['YUKAKISI', 'YÜKAKIŞI', 'LOADFLOW', 'POWERFLOW']) assert.equal(registry.commands[c], 'loadflow', c);
  for (const c of ['YUKAKISICSV', 'LOADFLOWCSV']) assert.equal(registry.commands[c], 'loadflowcsv', c);
  assert.ok(registry.actions.loadflow && registry.actions.loadflowcsv);
  assert.ok(registry.menu.some((m) => /YUKAKISI/.test(m.label)));
  assert.ok(registry.tabs.some((t) => t.key === 'loadflow'));
  assert.ok(registry.exportItems.some((m) => /Yük akışı/.test(m.label)));
  assert.ok(registry.lossLoadSources.length >= 1);
  assert.ok(registry.loadFlowProviders.length >= 1);
});

test('ayarlar proje eklenti verisinde (project.ext.loadflow) normalize edilerek saklanır', () => {
  const { project } = setup();
  const st = lfState();
  assert.equal(project.ext.loadflow, st);
  assert.equal(st.thetaVd, 55);
  st.thetaVd = 70;
  assert.equal(lfState().thetaVd, 70);
  assert.equal(project.ext.loadflow.thetaVd, 70);
});

test('hesap: doc.net ile model, panel.js karşılaştırması, önbellek', () => {
  setup();
  const r = computeLoadFlow();
  assert.ok(r.L.converged);
  assert.equal(r.L.S.sources.size, 3);
  assert.ok([...r.L.S.loads.values()].every((l) => l.dUpanel != null));
  assert.equal(computeLoadFlow(), r, 'aynı girdi → önbellek');
  assert.equal(loadFlowResult(), r.L);
  assert.notEqual(loadFlowResult({ settings: { thetaVd: 20 } }), r.L);
});

test('sekme: ayarlar, sonuç tabloları ve bulgular', () => {
  setup();
  lfState().comp = [{ bus: 'ADP-A', cos2: 0.98, on: true }];
  const el = { kids: [], replaceChildren(...k) { this.kids = k.flat(); } };
  render(el);
  const t = text(el);
  for (const s of ['Ayarlar', 'Kaynaklar', 'Bara gerilimleri', 'Yükler', 'Dallar', 'Kompanzasyon etkisi', 'Yakınsadı']) assert.ok(t.includes(s), s);
  assert.ok(find(el, (n) => n.attrs?.['data-bus'] === 'P:ADP-A').length === 1);
  assert.ok(find(el, (n) => n.attrs?.['data-load'] === 'C:TP-1/1').length === 1);
});

test('KAYIPRAPOR: akımlar yük akışından; ayar kapalıysa devre Ib', () => {
  const { project } = setup();
  const res = computeProject(project.list, project.source);
  const ls = lossLoadSource({ list: project.list, res, source: project.source });
  assert.ok(ls && typeof ls.currentOf === 'function' && /yük akışı/.test(ls.label));
  const A = computeAll({});
  assert.equal(A.net.currentSrc, 'loadflow');
  lfState().losses = false;
  assert.equal(lossLoadSource({ list: project.list, res, source: project.source }), null);
  assert.equal(computeAll({}).net.currentSrc, 'Ib');
});

test('CSV dışa aktarma ve rapor bölümü (PdfDoc)', async () => {
  const { saved } = setup();
  await exportCsv();
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0], 'deneme_yukakisi.csv');
  assert.ok(saved[0][1].includes('Dallar'));
  const D = new PdfDoc({ title: 'test' });
  const r = computeLoadFlow();
  lfReport(D, r.L, r.M);
  // kayıtlı bölüm de çalışır (ext verisi var)
  for (const fn of registry.reportSections) fn(D, {});
  assert.ok(D);
});

test('LISP: (vc:loadflow-du) ve (vc:loadflow-bus "ADP-A")', async () => {
  const { doc } = setup();
  const host = { doc, editor: { sel: new Set(), currentLayer: '0' }, print() {} };
  const lisp = new Lisp(host);
  for (const fn of registry.lispInstallers) { try { fn(lisp, host); } catch { /* DOM gerektiren eklentiler */ } }
  const du = await lisp.evalString('(vc:loadflow-du)');
  assert.ok(typeof du === 'number' && du > 0 && du < 6);
  const bus = await lisp.evalString('(vc:loadflow-bus "ADP-A")');
  assert.ok(Array.isArray(bus) && bus.length === 3 && bus[0] > 200);
});

test('katalog araması: kayıt yoksa null', () => {
  setup();
  assert.equal(cableLookup('olmayan-kayit'), null);
});
