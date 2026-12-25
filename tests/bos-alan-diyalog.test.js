// Boş alanlar: her elektrik hesap penceresi yeni (boş) projede açılır; her sayı alanı sırayla boşaltılır.
// Hiçbiri hata atmaz, boşaltılan alan ekranda boş kalır, "NaN / undefined / Infinity / null" yazılmaz (sahte DOM, gerçek pencere kodu).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeSync } from 'node:fs';
import { installDom, h, El } from './_dom.js';
import { setHost, registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { fmt } from '../src/editor.js';
import { fmtNum } from '../src/i18n.js';
import { fmtNum as promptNum } from '../src/prompt.js';
import { createStaleGuard, STALE } from '../src/ui/stale.js';
import { newPanel, exampleCircuits, computeProject } from '../src/panel.js';
import { initPanelUI, panelDialog, sourceDialog, boqDialog } from '../src/ui/panel-ui.js';
import { showCalcKind } from '../src/ui/calc-panel.js';

const EXTS = ['agtasarim', 'arcflash', 'busbar', 'cabcheck', 'dcsys', 'demand', 'dimension', 'earthgrid', 'earthlp', 'faultsim', 'gridconn', 'harmflow', 'harmonics', 'lightcalc', 'lightenergy', 'lightning',
  'loadflow', 'losses', 'maint', 'motordyn', 'motorstart', 'mvprot', 'netmodel', 'netsolver', 'outdoor', 'photometry', 'pvcomm', 'pvelec', 'pvlayout', 'pvstrings', 'pvyield', 'reactivepenalty', 'room', 'sc2', 'tccview',
  'thermal', 'thermeq', 'ugr', 'unbal', 'vfdload'];
const ACTIONS = ['aggorunum', 'agbelge', 'agtasarim', 'arcflash', 'batterysize', 'busbarforce', 'busway', 'cabcheck', 'dcshortcircuit', 'dimdialog', 'earthgrid', 'earthmethod', 'faultscan', 'firerule', 'gensize', 'harmonics', 'lossreport', 'lprisk',
  'lightenergy', 'lightrules', 'inrushcheck', 'maintfactor', 'mvprot', 'netearthcheck', 'netexport', 'netmodel', 'netopmodes', 'netsolver', 'ogkablo', 'outdoorrules', 'panelheat', 'pvcomm', 'pvearth', 'pvelec', 'pvselfuse', 'pvstring', 'pvyield', 'reactivepenalty', 'tccview', 'trafosize',
  'trafotoc', 'trafoyaslanma', 'ugrtable'];
const TABS = ['arc', 'loadflow', 'motorstart', 'motordyn', 'flicker', 'harmflow', 'unbalflow', 'unbal', 'sc2', 'gridconn', 'demand', 'vfdload'];

const errors = [];
let dlg, open = null, project;
function setup(list) {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  Object.defineProperty(El.prototype, 'selectedIndex', { configurable: true, get() { return Math.max(0, this.options.findIndex((o) => o.selected)); } });
  const calc = new El('div'); calc.id = 'tab-calc'; document.body.append(calc);
  dlg = new El('div'); dlg.id = 'dlg'; document.body.append(dlg);
  globalThis.DOMParser = class { parseFromString() { return { documentElement: new El('svg') }; } }; document.importNode = (n) => n;
  El.prototype.showModal = () => {}; El.prototype.close = () => {}; El.prototype.show = () => {};
  const doc = new CadDocument();
  project = { list, cur: 0, source: null };
  const host = {
    h, $: (q) => document.querySelector(q), fmt, toast: (m, bad) => { if (bad) host.bad.push(String(m)); }, bad: [], modelDoc: doc, doc, project: () => project, saveProject() {}, saveBlob: async () => {}, unitMm: () => 1,
    openDlg: (fn) => new Promise((res) => { const f = new El('form'); dlg.replaceChildren(f); fn(f, res, () => {}); open = f; }), confirm: async () => true, renderLayers() {}, updateTitle() {}, setProject: (p) => { project = p; },
    renderer: { request() {}, requestOverlay() {} }, app: { fileName: '', message() {}, selBox: () => null }, editor: null, onActiveDoc() {},
  };
  host.editor = { doc, sel: new Set(), app: host.app, run() {}, setTool() {}, selectionChanged() {}, unitName: () => 'mm', defaultTextHeight: () => 250, commit() {} };
  setHost(host);
  initPanelUI({ project, get current() { return project.list[project.cur]; }, set current(p) { project.cur = project.list.indexOf(p); }, save() {}, setProject() {}, projectResult: (p) => computeProject(project.list, project.source).get(p.name), descendants: () => new Set([project.list[0].name]), confirm: async () => true, saveBlob() {}, renderLayers() {}, pickRoute() {}, newDrawing() {} });
  return host;
}
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
// Hesap AYARI olan alanlar (sınır, ortam, yöntem): boşaltılınca belgelenmiş varsayılan değer alana GÖRÜNÜR biçimde geri yazılır,
// yani ekrandaki değer hesabın kullandığı değerdir. Proje verisi girilen pencereler (pano, devre, trafo, kablo) bu listede yoktur.
const SETTING_DEFAULTS = new Set(['busway', 'cabcheck', 'sekme/demand', 'sekme/flicker', 'sekme/gridconn', 'sekme/harmflow', 'sekme/loadflow', 'sekme/motordyn', 'sekme/motorstart', 'sekme/unbal']);
const WIZARD_DEFAULTS = /^(0|2|6)\. /; // AGTASARIM: S"kQ max, RX, Ur (docs/features/agtasarim.md)
// çizimde seçim / armatür isteyen eylemler boş projede pencere açmaz
const NEEDS_DRAWING = new Set(['earthgrid', 'inrushcheck']);
// (DISKURAL açıklamasındaki "(null: denetim yapılmaz)" JSON değerini anlatır, sayılmaz)
const GARBAGE = /\bNaN\b|\bundefined\b|\bInfinity\b|\bnull\b/;
const nums = (root) => root.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'number' && !i.disabled);
const nameOf = (i, k) => `${k}. ${i.getAttribute('data-k') || i.getAttribute('title')?.slice(0, 40) || i.parentNode?.textContent?.slice(0, 40) || ''}`;

/** Pencereyi açar, her sayı alanını boşaltır; kusurları listeler */
async function sweep(name, show) {
  const t0 = performance.now(), r = await sweepOne(name, show);
  if (process.env.VC_SURE) writeSync(2, `# ${name} ${Math.round(performance.now() - t0)} ms\n${r.map((x) => '! ' + x + '\n').join('')}`);
  return r;
}
async function sweepOne(name, show) {
  const out = [];
  const bad = (where, e) => out.push(`${name} [${where}]: ${e?.message ?? e}`);
  const openIt = async () => { errors.length = 0; const r = await show(); await settle(); for (const e of errors) bad('açılış', e); errors.length = 0; return r; };
  let root;
  try { root = await openIt(); } catch (e) { bad('açılış', e); return out; }
  if (!root) { bad('açılış', 'pencere açılmadı'); return out; }
  const g0 = GARBAGE.exec(root.textContent.replace('(null:', '')); if (g0) bad('açılış', `ekranda "${g0[0]}"`);
  const n = nums(root).length;
  for (let k = 0; k < n; k++) {
    const i = nums(root)[k]; if (!i) continue;
    const old = i.value, w = nameOf(i, k);
    try {
      i.focus(); i.value = ''; i.fire('input'); i.fire('change'); await settle();
      const g = GARBAGE.exec(root.textContent.replace('(null:', '')); if (g) bad(w, `boş alanda ekranda "${g[0]}"`);
      const now = nums(root)[k]; if (now && now !== i && now.value !== '' && !SETTING_DEFAULTS.has(name) && !(name === 'agtasarim' && WIZARD_DEFAULTS.test(w))) bad(w, `boşaltılan alana "${now.value}" yazıldı`);
      for (const e of errors) bad(w, e);
      errors.length = 0;
      const j = nums(root)[k]; if (j) { j.value = old; j.fire('input'); j.fire('change'); await settle(); }
    } catch (e) { bad(w, e); }
    errors.length = 0;
  }
  return out;
}

const filled = () => [{ ...newPanel(), feeder: { ...newPanel().feeder, L: 30 }, circuits: exampleCircuits(), Ik3: 6, Ze: 0.3 }];
for (const [label, list] of [['yeni boş proje', () => [newPanel()]], ['örnek devreli pano', filled]]) {
  test(`boş alan: ${label} — pano, kaynak, metraj, Hesap sekmesi ve tüm hesap pencereleri`, async () => {
    const H = setup(list());
    for (const m of EXTS) await import(`../src/ext/${m}.js`);
    const cw = console.warn, ce = console.error; const grab = (...a) => { const e = a.find((x) => x instanceof Error); if (e) errors.push(e); };
    console.warn = grab; console.error = grab;
    const onRej = (e) => errors.push(e); process.on('unhandledRejection', onRej);
    const out = [];
    try {
      const dlgOf = (fn) => async () => { open = null; dlg.replaceChildren(); Promise.resolve(fn()).catch((e) => errors.push(e)); await settle(); return open || document.body.querySelector('dialog'); } // sonuç sözü pencere kapanınca çözülür: beklenmez;
      const reset = () => { project.list.splice(0, project.list.length, ...list()); };
      for (const [n, fn] of [['PANO', panelDialog], ['Kaynak / trafo', sourceDialog], ['Metraj', boqDialog]]) { reset(); project.source = null; out.push(...await sweep(n, dlgOf(fn))); }
      const calc = document.querySelector('#tab-calc');
      for (const k of ['vd', 'comp', 'sc', 'earth', 'therm', 'iz', ...registry.calcs.map((c) => 'ext:' + c.key)]) { reset(); out.push(...await sweep('Hesap/' + k, () => { showCalcKind(k); return calc; })); }
      for (const a of ACTIONS) { reset(); assert.ok(registry.actions[a], `eylem yok: ${a}`); H.bad.length = 0; const r = await sweep(a, dlgOf(() => registry.actions[a](H.editor, H.app))); if (!open && (H.bad.length || NEEDS_DRAWING.has(a))) continue; out.push(...r); }
      for (const tb of registry.tabs.filter((x) => EXTS.length && TABS.includes(x.key))) { reset(); out.push(...await sweep('sekme/' + tb.key, () => { const el = new El('div'); document.body.append(el); tb.render(el); return el; })); }
    } finally { console.warn = cw; console.error = ce; process.off('unhandledRejection', onRej); }
    assert.deepEqual(out, []);
  });
}

test('ortak sayı biçimleyicileri: boş, null, undefined ve NaN 0 ya da hata değildir', () => {
  for (const v of ['', null, undefined, NaN]) { assert.equal(fmt(v), '—'); assert.equal(promptNum(v), '—'); }
  for (const v of ['', null, undefined]) assert.equal(fmtNum(v), '');
  assert.equal(fmt('12.5', 1), '12,5'); assert.equal(fmt(0), '0'); assert.equal(fmtNum(0), '0');
});

test('PANO: yenileme hata verirse eski sonuç ekranda kalmaz', async () => {
  setup(filled()); panelDialog(); await settle();
  const box = open.querySelector('.result'); assert.match(box.textContent, /Ana şalter/);
  const ce = console.error; console.error = () => {};
  try {
    project.list.push({ ...newPanel() }); // aynı adlı ikinci pano: computeProject hata atar
    const i = nums(open)[0]; i.value = '390'; i.fire('input'); i.fire('change'); await settle();
  } finally { console.error = ce; }
  assert.match(open.textContent, /Pano hesabı yapılamadı/); assert.doesNotMatch(open.textContent, /Ana şalter ≥/);
});

test('diğer pencereler: alan dinleyicisi hata atarsa sonuç gizlenir, sonraki değişiklikte işaret kalkar', () => {
  installDom(); const f = new El('form'), i = new El('input'), r = h('div', { class: 'result' }, 'eski'); f.append(i, r);
  const g = createStaleGuard(h);
  g.begin({ target: i }); g.fail(new Error('x')); assert.ok(f.classList.contains(STALE)); assert.match(f.textContent, /Hesap yenilenemedi/);
  g.begin({ target: i }); assert.ok(!f.classList.contains(STALE)); assert.doesNotMatch(f.textContent, /Hesap yenilenemedi/);
});
