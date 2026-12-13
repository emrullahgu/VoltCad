// BAKIMFAKTORU eklentisi (src/ext/maint.js): sahte DOM ve ana makineyle MF düğmesi, diyalog, kayıt ve rapor
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, mfAssist } from '../src/ext-api.js';

class El {
  constructor(tag, attrs = {}, kids = []) {
    this.tag = tag; this.attrs = {}; this.kids = []; this.style = {}; this.listeners = {}; this.value = ''; this.checked = false; this.disabled = false; this.className = '';
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) this.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled') this[k] = v;
      else if (k === 'class') this.className = v;
      else if (k === 'style') for (const d of String(v).split(';')) { const [a, b] = d.split(':'); if (b != null) this.style[a.trim()] = b.trim(); }
      else this.attrs[k] = v;
    }
    this.append(...kids);
  }
  append(...x) { for (const c of x.flat()) if (c != null && c !== false) this.kids.push(c); }
  replaceChildren(...x) { this.kids = []; this.append(...x); }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  fire(t, ev = {}) { for (const f of this.listeners[t] || []) f({ preventDefault() {}, target: this, ...ev }); }
  set textContent(s) { this.kids = [String(s)]; }
  get textContent() { return this.kids.map((k) => (k instanceof El ? k.textContent : String(k))).join(''); }
  showModal() { this.open = true; }
  close() { if (this.open) { this.open = false; this.fire('close'); } }
  remove() { this.removed = true; }
  click() { this.fire('click'); }
  *walk() { yield this; for (const k of this.kids) if (k instanceof El) yield* k.walk(); }
  find(pred) { for (const e of this.walk()) if (pred(e)) return e; return null; }
}
const h = (tag, attrs, ...kids) => new El(tag, attrs, kids);
const dialogs = [];
globalThis.document = { body: { append: (d) => dialogs.push(d) } };

const project = { ext: {} };
const toasts = [];
setHost({ h, fmt: String, toast: (m) => toasts.push(m), project: () => project, saveProject() {}, saveBlob() {}, unitMm: () => 1000, editor: { run() {} } });
await import('../src/ext/maint.js');

const button = (root, re) => root.find((e) => e.tag === 'button' && re.test(e.textContent));
const tick = () => new Promise((r) => setTimeout(r, 0));

test('kayıtlar: komut adları, Hesap sekmesi, MF yardımcısı', () => {
  assert.equal(registry.commands.BAKIMFAKTORU, 'maintfactor');
  assert.equal(registry.commands.MAINTFACTOR, 'maintfactor');
  assert.equal(registry.commands.BAKIMF, 'maintfactor');
  assert.ok(registry.actions.maintfactor);
  assert.ok(registry.calcs.some((c) => c.key === 'maint'));
  assert.equal(typeof registry.mfAssist, 'function');
});

test('MF yardımcısı: hata olursa alan aynen döner (eski davranış)', () => {
  const keep = registry.mfAssist;
  const inp = h('input');
  registry.mfAssist = () => { throw new Error('x'); };
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(mfAssist(inp, {}, () => {}), inp); } finally { console.warn = warn; }
  registry.mfAssist = null;
  assert.equal(mfAssist(inp, {}, () => {}), inp);
  registry.mfAssist = keep;
});

test('AYD alanı: "CIE 97…" düğmesi diyaloğu açar, Uygula MF\'yi alana ve geri çağırıma yazar, proje verisine kaydeder', async () => {
  const inp = h('input', { value: '0.8' });
  let picked = null;
  const wrap = mfAssist(inp, { source: 'AYD', k: () => 1.6 }, (v) => { picked = v; });
  assert.notEqual(wrap, inp);
  assert.ok(wrap.kids.includes(inp));
  dialogs.length = 0;
  button(wrap, /CIE 97/).click();
  await tick();
  const dlg = dialogs.at(-1);
  assert.ok(dlg?.open, 'diyalog açık');
  // oda indeksi çizimden gelir
  const kIn = dlg.find((e) => e.tag === 'input' && e.value === '1.6');
  assert.ok(kIn, 'k alanı 1,6 ile dolu');
  // örnek tablo uyarısı görünür
  assert.ok(/kurgusal/.test(dlg.textContent));
  const apply = button(dlg, /uygula/);
  assert.ok(apply && !apply.disabled);
  apply.click();
  await tick();
  assert.ok(picked > 0.4 && picked < 1, String(picked));
  assert.equal(inp.value, String(picked));
  assert.ok(dlg.removed);
  const L = project.ext.maint.last;
  assert.equal(L.MFdesign, picked);
  assert.equal(L.source, 'AYD');
  assert.ok(L.lines.some((l) => /LLMF · LSF · LMF · RSMF/.test(l)));
  assert.equal(project.ext.maint.input.k, 1.6);
});

test('rapor bölümü: son hesabı ve doğrulanmamış tablo notunu yazar', () => {
  const out = [];
  const D = { heading: (t) => out.push(t), para: (t) => out.push(t), table() {} };
  for (const fn of registry.reportSections) fn(D, {});
  assert.ok(out.some((t) => /Bakım faktörü \(CIE 97:2005 yöntemi\)/.test(t)));
  assert.ok(out.some((t) => /DOĞRULANMAMIŞ/.test(t)));
  project.ext.maint.report = false;
  const out2 = [];
  for (const fn of registry.reportSections) fn({ heading: (t) => out2.push(t), para: (t) => out2.push(t), table() {} }, {});
  assert.ok(!out2.some((t) => /Bakım faktörü/.test(t)));
});

test('Kapat: null döner, alan değişmez; kullanıcı tablosu JSON ile kaydedilir', async () => {
  const inp = h('input', { value: '0.7' });
  let picked = 'yok';
  const wrap = mfAssist(inp, { source: 'FOTOMETRI', ring: [0, 0, 10, 0, 10, 5, 0, 5], toM: 1, hm: () => 2 }, (v) => { picked = v; });
  button(wrap, /CIE 97/).click();
  await tick();
  const dlg = dialogs.at(-1);
  // k = 10·5/(2·15) = 1,67
  assert.ok(dlg.find((e) => e.tag === 'input' && e.value === '1.67'));
  // tablo düzenleyici: verified=true ile kaydet
  button(dlg, /Tablolar \(JSON\)/).click();
  const ta = dlg.find((e) => e.tag === 'textarea');
  const t = JSON.parse(ta.value); t.verified = true; t.label = 'Proje tablosu';
  ta.value = JSON.stringify(t);
  button(dlg, /Projeye kaydet/).click();
  assert.equal(project.ext.maint.tables.label, 'Proje tablosu');
  // bozuk JSON kaydedilmez
  ta.value = '{';
  button(dlg, /Projeye kaydet/).click();
  assert.equal(project.ext.maint.tables.label, 'Proje tablosu');
  button(dlg, /^Kapat$/).click();
  await tick();
  assert.equal(picked, 'yok');
  assert.equal(inp.value, '0.7');
});
