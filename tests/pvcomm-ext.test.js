// FV topraklama + devreye alma eklentisi (src/ext/pvcomm.js): sahte ana makineyle komutlar (GESTOPRAK, GESTEST), proje verisinde
// kalıcılık (.vcad), rapor kaynakları, boş / dolu form PDF ve XLSX, "pvcomm" kural paketi, GESDC düğmeleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { getPack } from '../src/rules.js';
import {
  commStore, earthCfg, commCfg, commData, earthResult, currentDesign, makeCommBook, makeCommXlsx, installForms, setForms, FORMS, SOURCES,
} from '../src/ext/pvcomm.js';
import { state as reportsState } from '../src/ext/reports.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function findAll(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (pred(n)) out.push(n);
  for (const k of n.kids || n.items || []) findAll(k, pred, out);
  return out;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || n.items || []).map(textOf).join(''));

const FORM_DIR = new URL('../forms/pv/', import.meta.url);
setForms(Object.fromEntries(fs.readdirSync(FORM_DIR).filter((n) => n.endsWith('.vform')).map((n) => [n, fs.readFileSync(new URL(n, FORM_DIR), 'utf8')])));

function setup() {
  const doc = new CadDocument();
  const design = { id: 'fv-1', name: 'Çatı A', module: { ...MOD, cellsSeries: 108 }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 2, nInv: 1, mpptsUsed: 1 } };
  const project = { list: [examplePanel()], cur: 0, ext: { pvstrings: { v: 1, designs: [design], cur: 'fv-1' } } };
  const toasts = [], blobs = [];
  const ed = { doc, sel: new Set(), app: { message(m, bad) { toasts.push([m, !!bad]); } }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, {}); } };
  const H = {
    app: ed.app, editor: ed, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, $: () => null,
    toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), saveBlob: async (...a) => { blobs.push(a); return true; },
    project: () => project, saveProject: () => {},
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; build(f, resolve, () => {}); H.lastDlg = f; resolve(null); }),
  };
  setHost(H);
  return { H, doc, project, design, toasts, blobs };
}

test('komutlar, menü, rapor kaynakları, şablonlar ve kural paketi kayıtlı', () => {
  for (const c of ['GESTOPRAK', 'FVTOPRAK', 'PVEARTH', 'GESTEST', 'FVTEST', 'GESDEVREYEALMA', 'PVCOMM']) assert.ok(registry.commands[c], c);
  for (const a of ['pvearth', 'pvcomm']) assert.ok(registry.actions[a], a);
  for (const k of ['GESTOPRAK', 'GESTEST']) assert.ok(registry.menu.some((m) => m.kbd === k), k);
  for (const k of ['fv_kunye', 'fv_test_listesi', 'fv_string_olcum', 'fv_topraklama']) assert.equal(registry.reportSources[k], SOURCES[k], k);
  assert.deepEqual([...FORMS.keys()], ['fv-kunye', 'fv-test-listesi', 'fv-string-olcum', 'fv-topraklama']);
  assert.ok(getPack('pvcomm')?.builtin);
});

test('GESDC penceresinde GESTOPRAK / GESTEST düğmeleri', async () => {
  const { H } = setup();
  await H.editor.run('GESDC');
  const txt = textOf({ kids: H.lastDlg.items });
  assert.match(txt, /GESTOPRAK/);
  assert.match(txt, /GESTEST/);
});

test('GESTOPRAK: ayar proje verisine yazılır, denetimler gösterilir, JSON gidiş-dönüş', async () => {
  const { H, project } = setup();
  await H.editor.run('GESTOPRAK');
  assert.ok(project.ext.pvcomm.items['fv-1'].earth, 'topraklama ayarı oluşturuldu');
  assert.equal(commStore(), project.ext.pvcomm);
  let txt = textOf({ kids: H.lastDlg.items });
  assert.match(txt, /sınıf II/);
  const c = earthCfg('fv-1');
  c.moduleClass = 'I';
  const r = earthResult(currentDesign());
  assert.equal(r.checks.find((k) => k.code === 'FV.TOPRAK.KORUMA').ok, false);
  await H.editor.run('GESTOPRAK');
  txt = textOf({ kids: H.lastDlg.items });
  assert.match(txt, /UYGUN DEĞİL/);
  const back = JSON.parse(JSON.stringify(project.ext.pvcomm));
  assert.equal(back.items['fv-1'].earth.moduleClass, 'I');
});

test('GESTEST: her string bir satır; ölçüm girişi sapmayı ve FV.TEST bulgusunu üretir', async () => {
  const { H, project } = setup();
  await H.editor.run('GESTEST');
  const rows = findAll({ kids: H.lastDlg.items }, (n) => n.tag === 'tr' && n.attrs?.['data-string']);
  assert.deepEqual(rows.map((r) => r.attrs['data-string']), ['E1.M1.S1', 'E1.M1.S2']);
  // ölçülen Voc girişi (onchange) → kaydedilir, sapma hücresi güncellenir
  const c = commCfg('fv-1');
  c.cond.G = 900; c.cond.Tamb = 20;
  const exp = commData(currentDesign()).model.strings[0].vocExp;
  const vocIn = findAll(rows[0], (n) => n.tag === 'input' && n.attrs['data-k'] === 'voc')[0];
  vocIn.attrs.onchange({ target: { value: String(+(exp * 0.9).toFixed(3)) } });
  assert.ok(Math.abs(project.ext.pvcomm.items['fv-1'].comm.rows['E1.M1.S1'].voc - exp * 0.9) < 1e-2);
  assert.match(textOf(rows[0]), /−10/);
  const m = commData(currentDesign()).model;
  assert.equal(m.findings.filter((x) => x.code === 'FV.TEST').length, 1);
  const summary = findAll({ kids: H.lastDlg.items }, (n) => n.attrs?.['data-pvc'] === 'summary')[0];
  assert.match(textOf(summary), /FV\.TEST/);
  // kural paketi bulguyu görür
  const rule = getPack('pvcomm').rules.find((x) => x.code === 'FV.TEST');
  assert.equal(rule.check(null, { project }).length, 1);
});

test('boş / dolu form PDF ve XLSX; şablonlar RAPORLAR\'a eklenir', async () => {
  const { H, project, blobs } = setup();
  const c = commCfg('fv-1');
  c.cond.G = 950; c.cond.Tmod = 40;
  c.meta.tesis = 'Deneme GES';
  const m0 = commData(currentDesign()).model;
  for (const r of m0.strings) c.rows[r.id] = { voc: r.vocExp, isc: r.iscExp, pol: 'ok', risoP: 30, risoN: 30, testV: 1000 };
  earthCfg('fv-1');
  const full = await makeCommBook(H, { blank: false });
  assert.equal(String.fromCharCode(...full.bytes.slice(0, 5)), '%PDF-');
  assert.equal(full.book.parts.length, 4);
  const strRep = full.book.parts.find((p) => p.rep.form.id === 'fv-string-olcum').rep;
  assert.equal(strRep.items.filter((x) => x.type === 'row').length, 2);
  assert.ok(strRep.items.filter((x) => x.type === 'row').every((x) => x.row.result === 'uygun'));
  const topr = full.book.parts.find((p) => p.rep.form.id === 'fv-topraklama').rep;
  assert.ok(topr.rows.length > 0, 'topraklama denetimleri formda');
  const blank = await makeCommBook(H, { blank: true });
  const bRep = blank.book.parts.find((p) => p.rep.form.id === 'fv-string-olcum').rep;
  assert.ok(bRep.items.filter((x) => x.type === 'row').every((x) => x.row.vocMeas === '' && x.row.vocExp > 0));
  const kunye = blank.book.parts.find((p) => p.rep.form.id === 'fv-kunye').rep;
  assert.ok(kunye.rows.some((r) => r.alan === 'Tesis / proje' && r.deger === ''), 'boş formda künye boş');
  const x = makeCommXlsx(H, { blank: false });
  assert.equal(x.bytes[0], 0x50);
  assert.equal(x.reps.length, 4);
  // GESTEST düğmeleri saveBlob çağırır
  await H.editor.run('GESTEST');
  const btns = findAll({ kids: H.lastDlg.items }, (n) => n.tag === 'button');
  const pdfBtn = btns.find((b) => textOf(b) === 'Boş form PDF');
  const xlsBtn = btns.find((b) => textOf(b) === 'Dolu form XLSX');
  await pdfBtn.attrs.onclick();
  await xlsBtn.attrs.onclick();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(blobs.length, 2);
  assert.match(blobs[0][0], /_bos\.pdf$/);
  assert.match(blobs[1][0], /\.xlsx$/);
  // RAPORLAR'a kurulum
  assert.equal(installForms(), 4);
  assert.ok(reportsState().forms['fv-string-olcum']);
  assert.ok(project.ext.reports?.forms?.['fv-kunye'] || reportsState().forms['fv-kunye']);
});

test('tasarım yoksa pencere STRING yönlendirmesi gösterir; rapor kaynakları boş döner', async () => {
  const { H, project } = setup();
  project.ext.pvstrings.designs = [];
  await H.editor.run('GESTEST');
  assert.match(textOf({ kids: H.lastDlg.items }), /STRING/);
  assert.deepEqual(SOURCES.fv_string_olcum.rows({}), []);
});
