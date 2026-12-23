// Ü5.3 palet testlerinin küçük sahte DOM'u (ölçü ve görünüm gerçek tarayıcıda denenir). Test dosyası değildir.
const one = (e, s) => {
  const m = /^([a-z]+|\*)?((?:[.#][\w-]+)*)((?:\[[^\]]+\])*)$/i.exec(s);
  if (!m) return false;
  if (m[1] && m[1] !== '*' && e.tagName !== m[1].toUpperCase()) return false;
  for (const p of m[2].match(/[.#][\w-]+/g) || []) if (p[0] === '#' ? e.id !== p.slice(1) : !e.classList.contains(p.slice(1))) return false;
  for (const a of m[3].match(/\[[^\]]+\]/g) || []) { const [, k, v] = /^\[([\w-]+)(?:="([^"]*)")?\]$/.exec(a); const x = e.getAttribute(k); if (x == null || (v != null && x !== v)) return false; }
  return true;
};
/** Boşlukla ayrılmış ata seçicileri: "#a .b" */
const matchPath = (e, sel) => {
  const parts = sel.trim().split(/\s+/);
  if (!one(e, parts.pop())) return false;
  let x = e.parentNode;
  while (parts.length) { while (x && !one(x, parts.at(-1))) x = x.parentNode; if (!x) return false; parts.pop(); x = x.parentNode; }
  return true;
};
const dash = (k) => 'data-' + k.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
class Text { constructor(s) { this.nodeType = 3; this.data = s; this.parentNode = null; } get textContent() { return this.data; } remove() { this.parentNode?._drop(this); } }
export class El {
  constructor(tag) {
    this.nodeType = 1; this.tagName = tag.toUpperCase(); this.kids = []; this.parentNode = null; this.attrs = {}; this.ls = {}; this.set = new Set(); this._v = null;
    this.style = { setProperty(k, v) { this[k] = v; } }; this.scrollTop = 0; this.clientWidth = 300; this.clientHeight = 240; this.offsetWidth = 300; this.offsetHeight = 240;
    this.disabled = false; this.checked = false; this.selected = false;
    const s = this.set;
    this.classList = { add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)), contains: (c) => s.has(c), toggle: (c, f = !s.has(c)) => { if (f) s.add(c); else s.delete(c); return f; } };
    this.dataset = new Proxy({}, { get: (_, k) => (typeof k === 'string' ? this.attrs[dash(k)] : undefined), set: (_, k, v) => { this.attrs[dash(k)] = String(v); return true; } });
  }
  get ownerDocument() { return globalThis.document; }
  get children() { return this.kids.filter((k) => k.nodeType === 1); } get childNodes() { return this.kids; }
  get id() { return this.attrs.id || ''; } set id(v) { this.attrs.id = v; }
  get className() { return [...this.set].join(' '); } set className(v) { this.setAttribute('class', v); }
  get title() { return this.attrs.title || ''; } set title(v) { this.attrs.title = v; }
  get hidden() { return 'hidden' in this.attrs; } set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  set innerHTML(v) { this.replaceChildren(); this._html = v; } get innerHTML() { return this._html || ''; }
  get textContent() { return this.kids.map((k) => k.textContent).join(''); } set textContent(v) { this.replaceChildren(String(v)); }
  get value() { if (this._v != null) return this._v; if (this.tagName === 'SELECT') return this.querySelector('option')?.value ?? ''; return this.attrs.value ?? (this.tagName === 'OPTION' ? this.textContent : ''); }
  set value(v) { this._v = String(v); }
  setAttribute(k, v) { if (k === 'class') { this.set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.set.add(c)); } else this.attrs[k] = String(v); }
  getAttribute(k) { return k === 'class' ? this.className : this.attrs[k] ?? null; }
  hasAttribute(k) { return k in this.attrs; } removeAttribute(k) { delete this.attrs[k]; }
  get firstChild() { return this.kids[0] ?? null; } get firstElementChild() { return this.children[0] ?? null; } get lastElementChild() { return this.children.at(-1) ?? null; }
  get parentElement() { return this.parentNode; }
  get isConnected() { return document.body.contains(this); }
  _drop(n) { this.kids = this.kids.filter((c) => c !== n); n.parentNode = null; }
  insertBefore(n, before) { if (typeof n !== 'object') n = new Text(String(n)); n.remove?.(); const i = before ? this.kids.indexOf(before) : this.kids.length; this.kids.splice(i, 0, n); n.parentNode = this; return n; }
  append(...k) { k.forEach((n) => this.insertBefore(n, null)); } appendChild(n) { return this.insertBefore(n, null); }
  prepend(...k) { const f = this.firstChild; k.forEach((n) => this.insertBefore(n, f)); }
  after(...k) { const p = this.parentNode, i = p.kids.indexOf(this); k.forEach((n, j) => p.insertBefore(n, p.kids[i + 1 + j] || null)); }
  replaceChildren(...k) { for (const c of [...this.kids]) this._drop(c); this.append(...k); }
  replaceWith(n) { const p = this.parentNode; if (!p) return; p.insertBefore(n, this); this.remove(); }
  remove() { this.parentNode?._drop(this); }
  insertAdjacentHTML() {}
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  addEventListener(t, f) { (this.ls[t] ||= []).push(f); } removeEventListener(t, f) { this.ls[t] = (this.ls[t] || []).filter((x) => x !== f); }
  /** Olay köpürür (stopPropagation'a uyar); dönen nesnede defaultPrevented */
  fire(type, o = {}) {
    let stop = false;
    const e = { type, target: this, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() { stop = true; }, stopImmediatePropagation() { stop = true; }, ...o };
    for (let x = this; x && !stop; x = ['blur', 'focus', 'scroll'].includes(type) ? null : x.parentNode) { e.currentTarget = x; for (const f of [...(x.ls[type] || [])]) f(e); }
    return e;
  }
  click() { this.fire('click'); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 300, bottom: 240, width: 300, height: 240 }; }
  setPointerCapture() {} scrollIntoView() {} select() {}
  focus() { const a = document.activeElement; if (a === this) return; document.activeElement = this; if (a && a !== document.body) a.fire('blur'); }
  blur() { if (document.activeElement === this) { document.activeElement = document.body; this.fire('blur'); } }
  matches(sel) { return sel.split(',').some((s) => matchPath(this, s)); }
  closest(sel) { for (let x = this; x; x = x.parentNode) if (x.nodeType === 1 && x.matches(sel)) return x; return null; }
  *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
  querySelectorAll(sel) { return [...this.walk()].filter((c) => c.matches(sel)); }
  querySelector(sel) { for (const c of this.walk()) if (c.matches(sel)) return c; return null; }
}
/** main.js h() ile aynı davranış */
export function h(tag, attrs = {}, ...kids) {
  const el = new El(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
  return el;
}
export function installDom() {
  const body = new El('body'), store = new Map();
  const target = { addEventListener() {}, removeEventListener() {} };
  globalThis.document = {
    ...target, body, head: new El('head'), activeElement: body, documentElement: new El('html'), createElement: (t) => new El(t),
    getElementById: (id) => [...body.walk()].find((e) => e.id === id) ?? null, querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s),
  };
  globalThis.window = { ...target, matchMedia: () => ({ matches: false, addEventListener() {} }), innerWidth: 1400, innerHeight: 800 };
  globalThis.innerWidth = 1400; globalThis.innerHeight = 800;
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } };
  return { body, store };
}
/** Sürükle-bırak veri taşıyıcısı */
export function dataTransfer() { const m = new Map(); return { effectAllowed: '', dropEffect: '', files: [], get types() { return [...m.keys()]; }, setData: (k, v) => m.set(k, v), getData: (k) => m.get(k) || '', setDragImage() {} }; }
/** Sahte konak (ext-api setHost) */
export function makeHost(doc, ed, extra = {}) {
  const msgs = [];
  const H = { editor: ed, get doc() { return ed.doc; }, modelDoc: doc, h, $: (s) => document.querySelector(s), toast: (m, e) => msgs.push([m, !!e]), app: { message: (m, e) => msgs.push([m, !!e]) }, renderer: { request() {}, requestOverlay() {} }, renderLayers() {}, updateTitle() {}, fmt: String, ...extra };
  H.msgs = msgs;
  return H;
}
