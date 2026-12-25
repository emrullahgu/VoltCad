// rc.5: pano ve hesap pencerelerinde sayı / yüzde arayüz dilinin biçiminde; rapor dili penceresi; yeni çizimin çıktı dili
import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom, h, El } from './_dom.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { fmt } from '../src/editor.js';
import { addCatalog, setLang, getLang, setOutLang, setOutLangResolver, getOutLang, parseNum } from '../src/i18n.js';
import { pctUi } from '../src/i18nout.js';
import { examplePanel, computeProject } from '../src/panel.js';
import { initPanelUI, panelDialog } from '../src/ui/panel-ui.js';
import * as L from '../src/ext/language.js';
import { outLangRow } from '../src/ui/outlang-row.js';

const en = { 'Rapor dili (bu çizim)': 'Report language (this drawing)' };
addCatalog('en', en); addCatalog('de', { x: 'y' });
const ui = (l) => setLang(l, { persist: false });
const nb = (s) => s.replace(/[\u00a0\u202f]/g, ' ');

test('fmt: Türkçe biçim aynı kalır, öteki dillerde arayüz dilinin biçimi', () => {
  ui('tr');
  assert.deepEqual([fmt(16.39, 2), fmt(1234.5), fmt(null), fmt(''), fmt(1234567), fmt(0)], ['16,39', '1.234,5', '—', '—', '1.2346e+6', '0']);
  assert.equal(pctUi(fmt(9.4, 1)), '%9,4'); assert.equal(pctUi('—'), '%—');
  ui('en');
  assert.deepEqual([fmt(16.39, 2), fmt(1234.5), fmt(null)], ['16.39', '1,234.5', '—']);
  assert.equal(pctUi(fmt(9.4, 1)), '9.4%');
  ui('de'); assert.equal(fmt(1234.5), '1.234,5'); assert.equal(nb(pctUi(fmt(9.4, 1))), '9,4 %');
  ui('tr');
});
test('yazılan sayının okunması değişmedi', () => {
  for (const l of ['tr', 'en']) { ui(l); assert.equal(parseNum('1,5'), 1.5); assert.equal(parseNum('1.5'), 1.5); }
  ui('tr'); assert.equal(parseNum('1.234'), 1.234); assert.equal(parseNum('1.234,5'), 1234.5);
});

function panelText(lang) {
  ui(lang);
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  const dlg = new El('div'); dlg.id = 'dlg'; document.body.append(dlg);
  const doc = new CadDocument(), pn = examplePanel(), project = { list: [pn], cur: 0, source: null };
  let form = null;
  const host = { h, $: (q) => document.querySelector(q), fmt, toast() {}, modelDoc: doc, doc, app: {}, editor: { doc, sel: new Set() }, openDlg: (fn) => new Promise((res) => { form = new El('form'); fn(form, res, () => {}); }) };
  setHost(host);
  initPanelUI({ project, get current() { return pn; }, set current(_v) { /* tek pano */ }, save() {}, descendants: () => new Set(), setProject() {}, projectResult: (p) => computeProject([p], null).get(p.name) });
  const before = JSON.stringify(pn);
  panelDialog();
  return { text: form.textContent, same: JSON.stringify(pn) === before, inputs: form.querySelectorAll('input').map((i) => i.value) };
}
test('pano penceresi özeti: İngilizce arayüzde ondalık nokta ve "9.4%"; Türkçe eskisi gibi; veri ve girdiler aynı', () => {
  const tr = panelText('tr'), e = panelText('en'); ui('tr');
  assert.match(tr.text, /Kurulu güç \d+,\d+ kW/); assert.match(tr.text, /Dengesizlik %\d+,\d/);
  assert.match(e.text, /Kurulu güç \d+\.\d+ kW/); assert.match(e.text, /Dengesizlik \d+\.\d%/);
  assert.ok(e.same && tr.same); assert.deepEqual(e.inputs, tr.inputs);
});
test('topraklama ağı notu çizime çıktı diliyle yazılır (arayüz dili karışmaz)', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/ext/earthgrid.js', import.meta.url), 'utf8');
  assert.match(src, /gridEntities\(frame, r, \{ toM \}\)/);
});

test('yeni çizim arayüz dilini alır; Türkçe arayüzde ve şablondaki seçimde değişiklik yok', () => {
  const hook = registry.nativeHooks.find((x) => x.key === 'i18n');
  ui('tr'); let d = {}; L.followUiLang(d); assert.deepEqual(d, {}); assert.equal(hook.save(d), undefined);
  ui('en'); L.followUiLang(d); assert.equal(d.i18nOut, 'en'); assert.deepEqual(hook.save(d), { out: 'en' });
  d = {}; hook.load(d, { out: 'de' }); L.followUiLang(d, { docExt: { i18n: { out: 'de' } } }); assert.equal(d.i18nOut, 'de');
  d = {}; hook.load(d, undefined); assert.equal(d.i18nOut, 'tr', 'mevcut çizim Türkçe kalır'); assert.equal(hook.save(d), undefined);
  ui('tr');
});
test('yabancı arayüzde açıkça seçilen Türkçe çıktı şablonda da korunur', async () => {
  const hook = registry.nativeHooks.find((x) => x.key === 'i18n');
  ui('en'); const d = { i18nOut: 'en' }; await L.setDocOutLang(d, 'tr');
  const out = hook.save(d); assert.deepEqual(out, { out: 'tr' }); assert.equal(d.dirty, true);
  const n = {}; hook.load(n, out); L.followUiLang(n, { docExt: { i18n: out } }); assert.equal(n.i18nOut, 'tr'); assert.deepEqual(hook.save(n), out);
  ui('tr'); const k = { i18nOut: 'en' }; await L.setDocOutLang(k, 'tr'); assert.equal(hook.save(k), undefined);
});
test('rapor penceresi: çıktı dili yalnız arayüz dilinden farklıysa görünür ve orada değişir', async () => {
  installDom(); setOutLang(null);
  const d = { i18nOut: 'tr', emit(k) { this.ev = k; } };
  setOutLangResolver(() => d.i18nOut);
  ui('tr'); assert.deepEqual(outLangRow(h, d), []);
  ui('en');
  const [label, sel] = outLangRow(h, d);
  assert.equal(label.textContent, en['Rapor dili (bu çizim)']);
  assert.deepEqual(sel.querySelectorAll('option').filter((o) => o.selected).map((o) => o.value), ['tr']);
  sel.value = 'en'; sel.fire('change');
  assert.equal(getOutLang(), 'en'); assert.equal(d.ev, 'change'); assert.equal(d.dirty, true);
  assert.deepEqual(outLangRow(h, d), []);
  setOutLangResolver(null); ui('tr'); assert.equal(getLang(), 'tr');
});
test('main.js: rapor penceresi satırı ve yeni çizim bağlı', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  assert.match(src, /inp\('date'\), \.\.\.outLangRow\(h, doc\)/);
  assert.match(src, /followUiLang\(doc, tpl\?\.native\)/);
  assert.match(src, /let doc = new CadDocument\(\);[^\n]*\nfollowUiLang\(doc\);/, 'açılıştaki boş çizim');
});
test('boş çizime dosya açılınca kayıtlı ayarı olmayan çizim yine Türkçe çıktı verir', () => {
  ui('en');
  const src = new CadDocument(), saved = JSON.parse(JSON.stringify(src.toNative()));
  const a = new CadDocument(); L.followUiLang(a); a.loadNative(saved, 'a.vcad'); assert.equal(a.i18nOut, 'tr');
  const b = new CadDocument(); L.followUiLang(b); b.load({ layers: [], blocks: [], entities: [], header: {} }, 'b.dxf'); assert.equal(b.i18nOut, undefined);
  ui('tr');
});
