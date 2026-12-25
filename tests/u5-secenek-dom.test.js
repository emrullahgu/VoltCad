// Ü5.5 — Seçenekler ve CUI pencereleri: Uygula / İptal / Sıfırla, arama, klavye geçersiz kılma, çift tık, içe aktarma onayı
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createDialogs } from '../src/ui/dialogs.js';

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };

class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.kids = []; this.ls = {}; this.at = {}; this.text = ''; this.style = { setProperty(k, v) { this[k] = v; } }; this.dataset = {}; this.value = ''; this.checked = false; this.disabled = false; this.hidden = false;
    const cls = this.cls = new Set();
    this.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, on) => (on ?? !cls.has(c) ? cls.add(c) : cls.delete(c)) };
  }
  set className(v) { this.cls.clear(); for (const c of v.split(/\s+/)) if (c) this.cls.add(c); }
  get className() { return [...this.cls].join(' '); }
  get textContent() { return this.text + this.kids.map((k) => k.textContent).join(''); } set textContent(v) { this.text = String(v); this.kids = []; }
  setAttribute(k, v) { this.at[k] = v; if (k.startsWith('data-')) this.dataset[k.slice(5)] = v; if (k === 'value') this.value = v; if (k === 'id') this.id = v; }
  getAttribute(k) { return this.at[k] ?? null; }
  append(...k) { for (const c of k.flat()) if (c != null && c !== false) { const n = typeof c === 'object' ? c : Object.assign(new El('#text'), { text: String(c) }); n.parent = this; this.kids.push(n); } }
  replaceChildren(...k) { this.kids = []; this.text = ''; this.append(...k); }
  addEventListener(t, f) { (this.ls[t] ||= []).push(f); }
  fire(t, ev = {}) { for (const f of this.ls[t] || []) f({ target: this, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {}, ...ev }); }
  focus() { document.activeElement = this; }
  remove() {}
  *walk() { for (const c of this.kids) { yield c; yield* c.walk(); } }
  querySelector(s) { const m = /^\[([\w-]+)(?:="(.*)")?\]$/.exec(s); return m ? [...this.walk()].find((e) => (m[2] == null ? e[m[1]] === true || e.at[m[1]] != null : e.at[m[1]] === m[2])) ?? null : [...this.walk()].find((e) => s.startsWith('.') && e.cls.has(s.slice(1))) ?? null; }
  querySelectorAll() { return []; }
}
const h = (tag, attrs, ...kids) => {
  const e = new El(tag);
  for (const [k, v] of Object.entries(attrs || {})) { if (v == null || v === false) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'class') e.className = v; else if (k in e && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v === true ? '' : v); }
  e.append(...kids);
  if (tag === 'select') e.value = (e.kids.find((o) => o.selected) || e.kids.find((o) => o.at.selected != null) || e.kids[0])?.at.value ?? '';
  return e;
};
let dlg;
globalThis.document = { head: new El('head'), body: new El('body'), documentElement: new El('html'), activeElement: null, getElementById: (id) => (id === 'dlg' ? dlg : null), createElement: (t) => new El(t), querySelector: () => null, addEventListener() {} };
const keyL = [];
globalThis.window = { localStorage: globalThis.localStorage, addEventListener: (t, f) => { if (t === 'keydown') keyL.push(f); } };

const { setHost, registry } = await import('../src/ext-api.js');
const { SYSVARS } = await import('../src/sysvars.js');
await import('../src/selection.js');
const OPT = await import('../src/ext/options.js');
const CUI = await import('../src/ext/cui.js');
const { shortcutApi } = await import('../src/ext/palettes.js');
const C = await import('../src/options/cui.js');
const D = createDialogs(h, () => dlg);
let ran, app, ed;
const sv = (n) => [...dlg.walk()].find((e) => e.at['data-sv'] === n);
const btn = (text) => [...dlg.walk()].find((e) => e.tagName === 'BUTTON' && e.textContent === text);
const tab = (k) => [...dlg.walk()].find((e) => e.at['data-tab'] === k).fire('click');
const put = (n, v) => { const e = sv(n); e.value = String(v); e.fire('input'); e.fire('change'); };

beforeEach(() => {
  dlg = new El('dialog'); dlg.open = false; dlg.showModal = () => { dlg.open = true; }; dlg.close = () => { dlg.open = false; };
  ran = []; app = { onSelection() {}, inLayout: false };
  ed = { app, doc: { items: new Map([[1, { id: 1, e: { type: 'LINE' } }], [2, { id: 2, e: { type: 'TEXT' } }]]) }, sel: new Set(), selectionChanged() {}, run: (c) => ran.push(c), cancel() {}, tool: null };
  setHost({ app, editor: ed, doc: ed.doc, renderer: { request() {}, canvas: Object.assign(new El('canvas'), { parentElement: new El('div') }) }, h, openDlg: D.openDlg, toast: (m) => ran.push('!' + m), saveBlob: (n, t) => ran.push([n, t]) });
  SYSVARS.set('PICKBOX', 3); SYSVARS.set('CURSORSIZE', 5); CUI.setCuiState(C.emptyCui()); shortcutApi.set([]); ran.length = 0;
});

test('OPTIONS: Uygula’ya kadar değişmez; İptal vazgeçer; Tamam yazar ve kapatır; Sıfırla taslaktadır', async () => {
  OPT.openOptions('selection');
  assert.equal(btn('Uygula').disabled, true); put('PICKBOX', 12); assert.equal(btn('Uygula').disabled, false); assert.equal(SYSVARS.get('PICKBOX'), 3);
  btn('İptal').fire('click'); assert.equal(dlg.open, false); assert.equal(SYSVARS.get('PICKBOX'), 3);
  OPT.openOptions('selection'); put('PICKBOX', 12); btn('Uygula').fire('click'); assert.equal(SYSVARS.get('PICKBOX'), 12); assert.equal(dlg.open, true);
  btn('Sekmeyi sıfırla').fire('click'); assert.equal(sv('PICKBOX').value, '3'); assert.equal(SYSVARS.get('PICKBOX'), 12);
  btn('Tamam').fire('click'); assert.equal(SYSVARS.get('PICKBOX'), 3); assert.equal(dlg.open, false);
});

test('OPTIONS: geçersiz değer hata gösterir, Tamam kapatmaz ve hiçbir şey yazmaz', () => {
  OPT.openOptions('selection'); put('PICKBOX', 9); put('GRIPOBJLIMIT', 'abc'); btn('Tamam').fire('click');
  assert.equal(dlg.open, true); assert.match([...dlg.walk()].find((e) => e.cls.has('vc-opt-err')).textContent, /GRIPOBJLIMIT/); assert.equal(SYSVARS.get('PICKBOX'), 3);
});

test('OPTIONS: PICKAUTO bitleri ayrı; bir bit diğerlerini bozmaz', () => {
  SYSVARS.set('PICKAUTO', 5); OPT.openOptions('selection');
  const b = [...dlg.walk()].filter((e) => e.at['data-sv'] === 'PICKAUTO'); assert.deepEqual(b.map((e) => e.checked), [true, false, true]);
  b[1].checked = true; b[1].fire('change'); btn('Uygula').fire('click'); assert.equal(SYSVARS.get('PICKAUTO'), 7); SYSVARS.set('PICKAUTO', 5);
});

test('OPTIONS: arama sonuçtan değiştirilebilir; profil ekle / geçerli yap değerleri geri getirir', () => {
  OPT.openOptions('display');
  const q = [...dlg.walk()].find((e) => e.at.type === 'search'); q.value = 'seçim kutusu'; q.fire('input'); put('PICKBOX', 20); btn('Uygula').fire('click'); assert.equal(SYSVARS.get('PICKBOX'), 20);
  tab('profiles'); const name = [...dlg.walk()].find((e) => e.at.placeholder === 'Profil adı'); name.value = 'Büyük'; btn('Listeye ekle').fire('click');
  SYSVARS.set('PICKBOX', 4); OPT.activateProfile('Büyük'); assert.equal(SYSVARS.get('PICKBOX'), 20); OPT.activateProfile('Varsayılan'); assert.equal(SYSVARS.get('PICKBOX'), 4);
});

const ev = (key, o = {}) => { const e = { key, code: '', stopped: 0, getModifierState: () => false, preventDefault() { this.stopped++; }, stopImmediatePropagation() {}, ...o }; return e; };
test('CUI klavye: yerleşik kısayol değiştirilir, kapatılır; basılı tuş yerleşiğe düşmez; metin alanında ve inceleme modunda çalışmaz', () => {
  CUI.openCui('keys'); const [cap] = [...dlg.walk()].filter((e) => e.cls.has('vc-cui-key')), mac = [...dlg.walk()].find((e) => e.cls.has('vc-cui-mac'));
  cap.fire('keydown', ev('F8')); mac.value = 'ERASE'; mac.fire('input'); btn('Ata').fire('click'); assert.deepEqual(CUI.cuiState().keys, [], 'Tamam’a kadar yazılmaz');
  btn('Tamam').fire('click'); assert.deepEqual(CUI.cuiState().keys, [{ combo: 'F8', macro: 'ERASE' }]); assert.deepEqual(JSON.parse(mem.get(C.CUI_KEY)).keys.length, 1);
  CUI.setCuiState({ ...C.emptyCui(), keys: [{ combo: 'F8', macro: '' }] });
  assert.equal(CUI.onKey(ev('F8')), true); assert.equal(CUI.onKey(ev('F8', { repeat: true })), true); assert.equal(CUI.onKey(ev('F7')), false);
  document.activeElement = Object.assign(new El('input'), { id: 'x' }); assert.equal(CUI.onKey(ev('F8')), false); assert.equal(CUI.onKey(ev('F8', { repeat: true })), false);
  document.activeElement = null; document.body.classList.add('review-mode'); assert.equal(CUI.onKey(ev('F8')), false); document.body.classList.remove('review-mode');
  assert.ok(keyL.includes(CUI.onKey));
});

test('CUI çift tık: hiçbir şey yapma, özellikler, tür genel ayarı ezer', () => {
  assert.equal(CUI.dblClick(1), false);
  CUI.setCuiState({ dbl: { '*': { act: 'props' }, TEXT: { act: 'none' } } });
  assert.equal(CUI.dblClick(1), true); assert.deepEqual(ran, ['properties']); assert.deepEqual([...ed.sel], [1]); assert.equal(CUI.dblClick(2), true); assert.equal(ran.length, 1); assert.equal(CUI.dblClick(99), false);
});

test('CUI içe aktarma: İptal dokunmaz; onaylanmayan makro ve LISP alınmaz; hiçbir komut çalışmaz', () => {
  const txt = JSON.stringify({ format: C.CUI_FORMAT, version: 1, shortcuts: [{ combo: 'Alt+Q', macro: 'LINE' }, { combo: 'Alt+W', macro: 'ZOOM E\nREGEN' }, { combo: 'Alt+E', macro: '(startapp "x")' }] });
  CUI.importDialog(txt); btn('İptal').fire('click'); assert.deepEqual(shortcutApi.list(), []);
  CUI.importDialog(txt); assert.match(dlg.textContent, /startapp/); btn('İçe aktar').fire('click');
  assert.deepEqual(shortcutApi.list().map((b) => b.combo), ['Alt+Q']); assert.ok(ran.every((x) => String(x).startsWith('!')), String(ran));
});

test('CUI araç çubuğu / takma ad sekmeleri çizilir; dışa aktarma dosya verir; Hepsini sıfırla taslaktadır', () => {
  CUI.setCuiState({ mouse: { b4: { act: 'none' } } }); CUI.openCui('keys');
  for (const k of ['mouse', 'dbl', 'menu', 'toolbar', 'alias']) tab(k);
  btn('Özelleştirmeyi dışa aktar…').fire('click'); assert.equal(JSON.parse(ran[0][1]).format, C.CUI_FORMAT); assert.deepEqual(JSON.parse(ran[0][1]).mouse, { b4: { act: 'none' } });
  btn('Hepsini sıfırla').fire('click'); assert.ok(CUI.cuiState().mouse.b4); btn('Uygula').fire('click'); assert.deepEqual(CUI.cuiState().mouse, {});
});

test('CUI içe aktarma: kapatılan tuş ve gizlenen öğe önizlemede görünür', () => {
  CUI.importDialog(JSON.stringify({ format: C.CUI_FORMAT, version: 1, keys: [{ combo: 'Ctrl+S', macro: '' }], mouse: { b4: { act: 'none' } }, menu: { edit: { hide: ['erase'] } } }));
  assert.match(dlg.textContent, /Ctrl\+S[^]*kapatılacak/); assert.match(dlg.textContent, /gizlenecek: erase/);
  btn('İptal').fire('click'); assert.deepEqual(CUI.cuiState().keys, []);
});

test('CUI klavye: çok satırlı makro düzenlenince satırları korunur', () => {
  shortcutApi.set([{ combo: 'Alt+Q', label: 'a', macro: 'ZOOM E\nREGEN' }]); CUI.openCui('keys');
  [...dlg.walk()].find((e) => e.at['aria-label'] === 'Alt+Q kısayolunu değiştir').fire('click');
  const mac = [...dlg.walk()].find((e) => e.cls.has('vc-cui-mac')); assert.equal(mac.value, 'ZOOM E ⏎ REGEN');
  mac.value += ' ⏎ LINE'; mac.fire('input'); btn('Ata').fire('click'); btn('Tamam').fire('click');
  assert.equal(shortcutApi.list()[0].macro, 'ZOOM E\nREGEN\nLINE');
});

test('CUI çift tık gerçek belge ve düzenleyiciyle çalışır (seçim o nesneye geçer)', async () => {
  const { CadDocument } = await import('../src/document.js'), { Editor } = await import('../src/editor.js'), { getHost } = await import('../src/ext-api.js');
  const doc = new CadDocument(), renderer = { canvas: new El('canvas'), selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-10, -10, 110, 70], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const a = { renderer, doc, message() {}, prompt() {}, onTool() {}, editEntity: () => ran.push('edit') }, E = new Editor(a);
  doc.commit('x', [{ id: 7, before: null, after: { type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 0, y: 0 }, endPoint: { x: 50, y: 0 } } }]);
  const id = [...doc.items.keys()][0]; a.dblClickAction = CUI.dblClick; setHost({ ...getHost(), app: a, editor: E, renderer });
  E.canvas.getBoundingClientRect = () => ({ left: 0, top: 0 });
  E.onDblClick({ clientX: 25, clientY: 0 }); assert.deepEqual(ran, ['edit'], 'atama yok: yerleşik düzenleme');
  CUI.setCuiState({ dbl: { LINE: { act: 'props' } } }); ran.length = 0; E.run = (c) => ran.push(c);
  E.onDblClick({ clientX: 25, clientY: 0 }); assert.deepEqual(ran, ['properties']); assert.deepEqual([...E.sel], [id]);
});
void registry;

test('kullanıcı kısayolları: #dlg dışındaki pencere (güncelleme) açıkken çizimde komut çalıştırmaz', async () => {
  document.activeElement = null; (await import('../src/ext-api.js')).getHost().renderLayers = () => {};
  const q = document.querySelector, press = () => { const e = ev('F8', { code: 'F8', altKey: false, ctrlKey: false, shiftKey: false, metaKey: false }); keyL.forEach((f) => f(e)); return e.stopped; };
  for (const [ad, kur] of [['CUI', () => CUI.setCuiState({ ...C.emptyCui(), keys: [{ combo: 'F8', macro: 'ERASE' }] })], ['palet', () => { CUI.setCuiState(C.emptyCui()); shortcutApi.set([{ combo: 'Alt+Q', macro: 'ERASE' }]); }]]) {
    kur(); const key = ad === 'CUI' ? press : () => { const e = ev('q', { code: 'KeyQ', altKey: true, ctrlKey: false, shiftKey: false, metaKey: false }); keyL.forEach((f) => f(e)); return e.stopped; };
    document.querySelector = (s) => (s === 'dialog[open]' ? {} : null);
    try { assert.equal(key(), 0, ad); } finally { document.querySelector = q; }
    assert.equal(key(), 1, ad + ': pencere kapanınca çalışır');
    await new Promise((r) => setTimeout(r, 20)); // makro eşzamansız biter
  }
});
