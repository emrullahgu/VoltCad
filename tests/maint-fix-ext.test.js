// BAKIMFAKTORU eklentisi inceleme düzeltmeleri: ayrı <dialog> tuşları çizime sızdırmaz; rapor bağıntısı PDF'te basılabilir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost, registry } from '../src/ext-api.js';
import { textOps } from '../src/pdf.js';

class El {
  constructor(tag, attrs = {}, kids = []) {
    this.tag = tag; this.attrs = {}; this.kids = []; this.style = {}; this.listeners = {}; this.value = ''; this.checked = false; this.disabled = false; this.className = '';
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) this.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked' || k === 'disabled') this[k] = v;
      else if (k === 'class') this.className = v;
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
setHost({ h, fmt: String, toast() {}, project: () => project, saveProject() {}, saveBlob() {}, unitMm: () => 1000, editor: { run() {} } });
const { openMfDialog, REPORT_FORMULA } = await import('../src/ext/maint.js');

const button = (root, re) => root.find((e) => e.tag === 'button' && re.test(e.textContent));
/** PDF metin kodlayıcısının '?' ile değiştirdiği (karşılığı olmayan) karakter var mı */
const unprintable = (s) => {
  const ops = textOps(s, 9);
  const q = (ops.match(/\?/g) || []).length;
  return q - (s.match(/\?/g) || []).length;
};

test('ayrı diyalog: tuş olayları pencereye (çizim kısayollarına) ulaşmaz', async () => {
  dialogs.length = 0;
  const p = openMfDialog({ source: 'BAKIMFAKTORU', apply: false });
  const dlg = dialogs.at(-1);
  assert.ok(dlg?.open);
  assert.ok(dlg.listeners.keydown?.length, 'keydown dinleyicisi yok');
  for (const key of ['Delete', 'Backspace', 'z', 's']) {
    let stopped = false;
    dlg.fire('keydown', { key, ctrlKey: key.length === 1, stopPropagation() { stopped = true; } });
    assert.ok(stopped, `${key} durdurulmadı`);
  }
  button(dlg, /^Kapat$/).click();
  assert.equal(await p, null);
});

test('rapor: bağıntı ve açıklama satırları PDF yazı tipinde basılabilir (∫ yok)', async () => {
  assert.ok(!REPORT_FORMULA.includes('∫'));
  assert.equal(unprintable(REPORT_FORMULA), 0, textOps(REPORT_FORMULA, 9));
  // bölünmeyen temizlik aralığı (not satırı dâhil) ve CIC ile bir hesap kaydet
  dialogs.length = 0;
  project.ext.maint = { input: { years: 10, lumClean: 3, roomClean: 3, cic: true, k: 2 } };
  const p = openMfDialog({ source: 'test', apply: false });
  const dlg = dialogs.at(-1);
  button(dlg, /^Kaydet$/).click();
  await p;
  const out = [];
  for (const fn of registry.reportSections) fn({ heading: (t) => out.push(t), para: (t) => out.push(t), table() {} }, {});
  assert.ok(out.includes(REPORT_FORMULA));
  assert.ok(out.some((t) => /^Not: temizlik aralıkları/.test(t)));
  for (const t of out) assert.equal(unprintable(t), 0, t);
});

test('rapor: belge dili hesaptan sonra değişirse açıklama satırları ve tarih yeni belge dilinde', async () => {
  const { setOutLang, addCatalog } = await import('../src/i18n.js');
  const fs = await import('node:fs');
  for (const f of fs.readdirSync(new URL('../src/locales/en/', import.meta.url))) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog('en', JSON.parse(fs.readFileSync(new URL(`../src/locales/en/${f}`, import.meta.url), 'utf8')));
  const run = () => { const out = []; for (const fn of registry.reportSections) fn({ heading: (t) => out.push(t), para: (t) => out.push(t), table() {} }, {}); return out; };
  project.ext.maint = JSON.parse(JSON.stringify(project.ext.maint)); // kaydet / aç
  project.ext.maint.last.date = '2026-05-01';
  const L = project.ext.maint.last, tr = run();
  assert.deepEqual(tr.filter((x) => L.lines.includes(x)), L.lines, 'dil değişmediyse satırlar aynı');
  assert.ok(tr.some((x) => /01\.05\.2026/.test(x)));
  setOutLang('en');
  try {
    const en = run();
    // lamba ve tablo adı kullanıcının tablosundandır, çevrilmez
    assert.ok(!en.some((x) => /Lamba:|Çalışma:|temizlik|Hesap tarihi/.test(x)), en.join(' | '));
    const mf = en.find((x) => x.startsWith('MF = LLMF'));
    assert.ok(mf.includes(L.MF.toFixed(3)), mf);
    assert.ok(en.some((x) => /May 1, 2026/.test(x)));
  } finally { setOutLang(''); }
});
