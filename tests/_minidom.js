// Küçük sahte DOM (yalnız arayüz mantığı testleri için; ölçü ve görünüm gerçek tarayıcıda denenir).
const one = (e, s) => {
  if (/\s/.test(s)) { const p = s.split(/\s+/), last = p.pop(); if (!one(e, last)) return false; for (let x = e.parentNode; x; x = x.parentNode) if (one(x, p.join(' '))) return true; return false; }
  if (s.endsWith(':not([disabled])')) return one(e, s.slice(0, -16)) && e.getAttribute('disabled') == null;
  const m = /^([a-z]+)?((?:[.#][\w-]+)*)((?:\[[^\]]+\])*)$/.exec(s);
  if (!m) return false;
  if (m[1] && e.tagName !== m[1].toUpperCase()) return false;
  for (const p of m[2].match(/[.#][\w-]+/g) || []) if (p[0] === '#' ? e.id !== p.slice(1) : !e.classList.contains(p.slice(1))) return false;
  for (const a of m[3].match(/\[[^\]]+\]/g) || []) { const [, k, v] = /^\[([\w-]+)(?:="?([^"]*)"?)?\]$/.exec(a); const x = e.getAttribute(k); if (x == null || (v != null && x !== v)) return false; }
  return true;
};
export class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.children = []; this.parentNode = null; this.attrs = {}; this.style = {}; this.ls = {}; this.set = new Set(); this.own = ''; this.value = ''; this.clientWidth = 1000; this.scrollWidth = 1000; this.dataset = {};
    const s = this.set;
    this.classList = { add: (...c) => c.forEach((x) => s.add(x)), remove: (...c) => c.forEach((x) => s.delete(x)), contains: (c) => s.has(c), toggle: (c, f = !s.has(c)) => { if (f) s.add(c); else s.delete(c); return f; } };
  }
  get id() { return this.attrs.id || ''; } set id(v) { this.attrs.id = v; }
  get className() { return [...this.set].join(' '); } set className(v) { this.setAttribute('class', v); }
  get title() { return this.attrs.title || ''; }
  get hidden() { return 'hidden' in this.attrs; } set hidden(v) { if (v) this.attrs.hidden = ''; else delete this.attrs.hidden; }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); } set textContent(v) { this.children = []; this.own = v; }
  get isConnected() { return document.body.contains(this); }
  setAttribute(k, v) { if (k === 'class') { this.set.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.set.add(c)); } else this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; } removeAttribute(k) { delete this.attrs[k]; }
  append(...k) { for (const n of k) if (typeof n === 'string') this.own += n; else { n.remove(); this.children.push(n); n.parentNode = this; } }
  replaceChildren(...k) { [...this.children].forEach((c) => c.remove()); this.append(...k); }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  insertAdjacentHTML() {}
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
  addEventListener(t, f) { (this.ls[t] ||= []).push(f); } removeEventListener(t, f) { this.ls[t] = (this.ls[t] || []).filter((x) => x !== f); }
  /** Olayı kabarcıklandırır; { prevented, stopped } döner */
  fire(type, o = {}) {
    const e = { type, target: this, detail: 1, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, stopImmediatePropagation() { this.stopped = true; }, ...o };
    for (let x = this; x && !e.stopped; x = x.parentNode) for (const f of x.ls[type] || []) f(e);
    if (!e.stopped) for (const f of document.ls[type] || []) f(e);
    return e;
  }
  click(detail = 1) { return this.fire('click', { detail }); }
  key(key, o = {}) { return this.fire('keydown', { key, ...o }); }
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 }; }
  focus() { document.activeElement = this; } scrollIntoView() {}
  matches(sel) { return sel.split(',').some((s) => one(this, s.trim())); }
  closest(sel) { for (let x = this; x; x = x.parentNode) if (x.matches(sel)) return x; return null; }
  *walk() { for (const c of this.children) { yield c; yield* c.walk(); } }
  querySelectorAll(sel) { return [...this.walk()].filter((c) => c.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}
export function installDom() {
  const body = new El('body'), wl = {};
  globalThis.document = {
    body, ls: {}, activeElement: body, documentElement: new El('html'), createElement: (t) => new El(t), querySelector: (s) => body.querySelector(s), querySelectorAll: (s) => body.querySelectorAll(s),
    getElementById: (id) => [...body.walk()].find((e) => e.id === id) ?? null,
    addEventListener(t, f) { (this.ls[t] ||= []).push(f); }, removeEventListener(t, f) { this.ls[t] = (this.ls[t] || []).filter((x) => x !== f); },
  };
  globalThis.window = { ls: wl, addEventListener: (t, f) => (wl[t] ||= []).push(f), removeEventListener: (t, f) => { wl[t] = (wl[t] || []).filter((x) => x !== f); } };
  globalThis.innerWidth = 1400; globalThis.innerHeight = 800;
  return { body, window: globalThis.window };
}
