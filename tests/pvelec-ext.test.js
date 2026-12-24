// FV elektrik eklentisi (src/ext/pvelec.js): sahte ana makineyle komutlar (GESDC, GESSLD, GESRAPOR), proje verisinde kalıcılık,
// tek hat şemasının belgeye eklenmesi, proje dosyası PDF'i, elektrik hesap raporu bölümü ve "pvprot" kural paketi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { examplePanel } from '../src/panel.js';
import { getPack } from '../src/rules.js';
import {
  elecStore, elecCfg, elecResult, currentPvDesign, placeSld, buildTrReport, reportSection,
} from '../src/ext/pvelec.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || n.items || []).map(textOf).join(''));

function setup() {
  const doc = new CadDocument();
  const design = { id: 'fv-1', name: 'Çatı A', module: { ...MOD }, inverter: { ...INV, inputsPerMppt: 2 }, site: { ...SITE }, config: { ns: 18, np: 3, nInv: 1 } };
  const project = { list: [examplePanel()], cur: 0, ext: { pvstrings: { v: 1, designs: [design], cur: 'fv-1' } } };
  const toasts = [], blobs = [];
  let saves = 0;
  const ed = { doc, sel: new Set(), app: { message(m, bad) { toasts.push([m, !!bad]); } }, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, {}); } };
  const H = {
    app: ed.app, editor: ed, renderer: { request() {} }, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, $: () => null,
    toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), saveBlob: async (...a) => { blobs.push(a); return true; },
    project: () => project, saveProject: () => { saves++; },
    openDlg: (build) => new Promise((resolve) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; build(f, resolve, () => {}); H.lastDlg = f; resolve(null); }),
  };
  setHost(H);
  return { H, doc, project, design, toasts, blobs, saves: () => saves };
}

test('komutlar, menü, hesap sekmesi, rapor bölümü ve kural paketi kayıtlı', () => {
  for (const c of ['GESDC', 'FVDC', 'DCKABLO', 'GESKORUMA', 'GESSLD', 'FVTEKHAT', 'GESTEKHAT', 'GESRAPOR', 'FVRAPOR', 'LISANSSIZRAPOR']) assert.ok(registry.commands[c], c);
  for (const a of ['pvelec', 'pvsld', 'pvtrreport']) assert.ok(registry.actions[a], a);
  assert.ok(registry.tools.pvsldplace);
  assert.ok(registry.calcs.some((c) => c.key === 'pvelec'));
  assert.ok(registry.reportSections.includes(reportSection));
  for (const k of ['GESDC', 'GESSLD', 'GESRAPOR']) assert.ok(registry.menu.some((m) => m.kbd === k), k);
  assert.ok(getPack('pvprot')?.builtin);
});

test('GESDC: ayar proje verisine yazılır (.vcad), pencere sonuçları gösterir', async () => {
  const { H, project } = setup();
  assert.equal(currentPvDesign().id, 'fv-1');
  await H.editor.run('GESDC');
  assert.ok(project.ext.pvelec.items['fv-1'], 'ayar oluşturuldu');
  assert.equal(elecStore(), project.ext.pvelec);
  const txt = textOf({ kids: H.lastDlg.items });
  assert.match(txt, /Denetimler/);
  assert.match(txt, /gPV 16/);
  // ayar değişikliği sonuca yansır
  const c = elecCfg('fv-1');
  c.string.S = 6;
  assert.equal(elecResult(currentPvDesign()).groups[0].strCable.S, 6);
  // JSON gidiş-dönüş (.vcad)
  const back = JSON.parse(JSON.stringify(project.ext.pvelec));
  assert.equal(back.items['fv-1'].string.S, 6);
});

test('GESSLD: şema belgeye eklenir (bloklar, katmanlar, tek geri alma adımı)', () => {
  const { doc, design } = setup();
  const n0 = doc.items.size;
  const r = placeSld([0, 0], 10, design, doc);
  assert.equal(doc.items.size - n0, r.ids.length);
  for (const b of ['VC_FV_STRING', 'VC_FV_EVIRICI', 'VC_FV_DC_AYIRICI', 'VC_SAYAC_CIFT', 'VC_SEBEKE']) assert.ok(doc.blocks.has(b), b);
  for (const L of ['FV-TEKHAT', 'FV-TEKHAT-HAT', 'FV-TEKHAT-YAZI']) assert.ok(doc.layers.has(L), L);
  assert.ok(r.counts.inserts > 10);
});

test('GESSLD aracı: nokta seçimiyle yerleştirir, sayı girişi sembol boyunu değiştirir', () => {
  const { H, doc } = setup();
  let msg = null;
  const ed = { ...H.editor, doc, tol: (px) => px, setPrompt() {}, finishTool(m) { msg = m; } };
  const t = registry.tools.pvsldplace(ed);
  assert.equal(t.onValue('7,5'), true);
  assert.equal(t.s, 7.5);
  t.onPoint([10, 20]);
  assert.match(msg, /FV tek hat şeması çizildi/);
  const ins = [...doc.items.values()].map((x) => x.e).filter((e) => e.type === 'INSERT');
  assert.ok(ins.every((e) => e.xScale === 7.5));
});

test('GESRAPOR: künye ve kontrol listesi işaretleri kalıcı, PDF kaydedilir', async () => {
  const { H, project, blobs } = setup();
  await H.editor.run('GESRAPOR');
  const st = elecStore();
  const inp = find({ kids: H.lastDlg.items }, (n) => n.tag === 'input' && n.attrs['data-k'] === 'proje');
  inp.attrs.onchange({ target: { value: ' Örnek GES ' } });
  assert.equal(project.ext.pvelec.meta.proje, 'Örnek GES');
  const cb = find({ kids: H.lastDlg.items }, (n) => n.tag === 'input' && n.attrs['data-k'] === 'cl-G1');
  cb.attrs.onchange({ target: { checked: true } });
  assert.equal(st.checklist.G1.done, true);
  const btn = find({ kids: H.lastDlg.items }, (n) => n.tag === 'button' && textOf(n) === 'PDF oluştur');
  await btn.attrs.onclick();
  assert.equal(blobs.length, 1);
  assert.match(blobs[0][0], /^Örnek_GES_lisanssiz_ges_proje\.pdf$/);
  const { model, bytes } = await buildTrReport();
  assert.equal(model.checklist.find((x) => x.id === 'G1').status, 'done');
  assert.equal(new TextDecoder().decode(bytes.slice(0, 5)), '%PDF-');
});

test('elektrik hesap raporu bölümü: yalnız "rapora ekle" işaretli ayarlar', () => {
  const { design } = setup();
  const calls = [];
  const D = { heading: (...a) => calls.push(['h', ...a]), kv: (...a) => calls.push(['kv', ...a]), table: (...a) => calls.push(['t', ...a]), para: (...a) => calls.push(['p', ...a]) };
  const issues = [];
  reportSection(D, { designs: [design, { ...design, id: 'x' }], items: { 'fv-1': { report: true }, x: { report: false } }, issues });
  assert.equal(calls.filter((c) => c[0] === 'h').length, 1);
  assert.match(calls.find((c) => c[0] === 'h')[1], /FV DC kablo ve koruma — Çatı A/);
  assert.ok(calls.find((c) => c[0] === 't')[2].length > 5);
});

test('kural paketi: GESDC ayarı olan tasarım bulgu üretir (MESAJLAR)', async () => {
  const { project } = setup();
  elecCfg('fv-1');
  const pack = getPack('pvprot');
  const f = pack.rules.find((r) => r.code === 'PVE.SPD.MISSING').check(null, { project });
  assert.equal(f.length, 2);
  assert.match(f[0].message, /^Çatı A — MPPT 1: DC SPD tanımlı değil/);
});
