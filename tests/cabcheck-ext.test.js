// Pano denetimi eklentisi (src/ext/cabcheck.js): sahte ana makineyle kayıtlar, tel güzergâhı doluluğu (SANALKABLO sonucu),
// "cabcheck" kural paketi (PANO.KANAL.TEL), kapı cihazları (.vcad proje verisi) ve PANODENETIM penceresi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { examplePanel } from '../src/panel.js';
import { listPacks, evaluate } from '../src/rules.js';
import { makeProject } from './schemnet-fixture.js';

const cabExt = await import('../src/ext/cabinet.js');
const vwExt = await import('../src/ext/vwire.js');
const ext = await import('../src/ext/cabcheck.js');

function fakeH() {
  return (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || n.items || []).map(textOf).join(''));

function setup() {
  const { doc } = makeProject();
  const project = { list: [examplePanel()], cur: 0, source: null };
  const toasts = [];
  const ed = { doc, tool: null, app: { message() {} }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, {}); } };
  const H = {
    app: ed.app, editor: ed, doc, modelDoc: doc, h: fakeH(), fmt: String, toast: (m, bad) => toasts.push([m, !!bad]),
    project: () => project, saveProject() {}, unitMm: () => 1, renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; H.lastDlg = f; build(f, resolve, () => {}); resolve(null); }),
  };
  setHost(H);
  cabExt._test.setCur(null);
  vwExt._test.setCur(null);
  const cab = cabExt.cabinetOf(project.list[0]);
  Object.assign(cab, { mode: 'manual', enclosure: { W: 600, H: 800, D: 250 } });
  cab.extra = [{ tag: '-K1', name: 'Kontaktör', modules: 3 }, { tag: '-S1', name: 'Buton', modules: 1 }, { tag: '-H1', name: 'Lamba', modules: 1 }, { tag: '-X1:1', name: 'Klemens', W: 5.2, H: 50, D: 45 }];
  return { doc, project, H, toasts, pn: project.list[0], cab };
}

test('kayıtlar: komutlar, menü, kural paketi', () => {
  setup();
  for (const k of ['CABINETCHECK', 'PANODENETIM', 'PANODENETİM', 'PDENETIM']) assert.equal(registry.commands[k], 'cabcheck', k);
  assert.ok(registry.actions.cabcheck);
  assert.ok(registry.menu.some((m) => m.kbd === 'PANODENETIM'));
  assert.ok(listPacks().some((p) => p.id === 'cabcheck'));
});

test('tel güzergâhı doluluğu ve PANO.KANAL.TEL: sınır düşükse uyarı, SANALKABLO yoksa sessiz', () => {
  const { pn, doc, project, cab } = setup();
  const RF = ext.routeFillFor(pn);
  assert.equal(RF.wires, 5);
  assert.ok(RF.rows.some((d) => d.fill > 0));
  // SANALKABLO hiç çalışmadıysa paket sessiz
  delete project.ext?.vwire;
  const r0 = evaluate({ doc, project: project.list }, { packs: ['cabcheck'] });
  assert.equal((r0.findings || r0).filter((f) => f.code === 'PANO.KANAL.TEL').length, 0);
  vwExt.stateOf(pn);
  cab.settings.fillMax = 0.0001; // test için çok düşük sınır
  const r1 = evaluate({ doc, project: project.list }, { packs: ['cabcheck'] });
  const list = (r1.findings || r1).filter((f) => f.code === 'PANO.KANAL.TEL');
  assert.ok(list.length >= 1);
  assert.match(list[0].message, /^TP-1: kanal .*\(doğrulanmalı\)/);
});

test('PANODENETIM penceresi: kapı cihazı .vcad durumunda, 2,5B çakışma ve ısıl tablo', async () => {
  const { pn, project, H, cab } = setup();
  cab.door = [{ tag: '-P1', name: 'Voltmetre', x: 100, y: 100, W: 72, H: 72, D: 240 }]; // 240 > z_kapı 230 → derinlik aşımı
  await H.editor.run('PANODENETIM');
  const t = textOf(H.lastDlg);
  assert.match(t, /2,5B çakışma: \d+ bulgu/);
  assert.match(t, /-P1/);
  assert.match(t, /Isıl \(IEC TR 60890\)/);
  assert.match(t, /Kanal doluluğu \(sınır %50 — doğrulanmalı\)/);
  assert.equal(project.ext.cabinet.panels[pn.name].door.length, 1, 'kapı cihazları .vcad proje verisinde');
  const A = cabExt.analyzeFor(pn);
  assert.ok(A.findings.some((f) => f.code === 'PANO.CAKISMA' && f.data?.kind === 'KAPICIHAZ'));
});
