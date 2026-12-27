// Gerçek uygulamayı (src/main.js ve bütün src/ext modülleri) Node'da açar: küçük sahte DOM (tests/_dom.js) +
// gerçek Skia tuvali (@napi-rs/canvas; pdfjs-dist'in isteğe bağlı bağımlılığı). Ölçüm ve piksel eşitliği içindir.
// Tarayıcıdan farkı: GPU rasteri, düzen (layout) ve işçiler yoktur; DOM işlemleri gerçekte olduğundan ucuz/pahalı olabilir.
import fs from 'node:fs';
import path from 'node:path';
import { registerHooks } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** import.meta.glob('./x/*.js', {eager}) → durağan içe aktarma; ?raw/?inline varlıklar boş nesne döner */
export function expandGlob(src, dir) {
  let n = 0, head = '';
  const out = src.replace(/import\.meta\.glob\('([^']+)'(?:,\s*(\{[^}]*\}))?\)/g, (m, pat, opt) => {
    if (!/\.js$/.test(pat) || !/eager:\s*true/.test(opt || '')) return '({})';
    const base = path.join(dir, path.dirname(pat));
    const names = fs.readdirSync(base).filter((f) => f.endsWith('.js')).sort();
    const items = names.map((f) => { const v = `__glob${n++}`; const rel = `${path.dirname(pat)}/${f}`; head += `import * as ${v} from '${rel}';`; return `'${rel}': ${v}`; });
    return `({${items.join(',')}})`;
  });
  return head + out.replace(/import\.meta\.env\b/g, '({})'); // Vite'ın derleme değişkenleri: burada hiçbiri verilmemiş
}

let booted = null;
export async function bootApp({ W = 1600, H = 900 } = {}) {
  if (booted) return booted;
  const { createCanvas, Path2D, Image, GlobalFonts } = await import('@napi-rs/canvas');
  registerHooks({
    load(url, ctx, next) {
      const r = next(url, ctx);
      if (!url.startsWith('file:') || !/\/src\/.*\.js$/.test(url) || r.source == null) return r;
      const s = typeof r.source === 'string' ? r.source : Buffer.from(r.source).toString('utf8');
      return /import\.meta\.(glob\(|env\b)/.test(s) ? { ...r, source: expandGlob(s, path.dirname(fileURLToPath(url))) } : r;
    },
  });
  const { installDom, El } = await import('../../tests/_dom.js');
  installDom();
  const d = globalThis.document, w = globalThis.window;
  const size = { left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0 };
  const mk = (tag) => {
    const el = new El(tag);
    if (tag === 'canvas') {
      const c = createCanvas(1, 1);
      Object.defineProperties(el, { width: { get: () => c.width, set: (v) => { c.width = v; } }, height: { get: () => c.height, set: (v) => { c.height = v; } } });
      const ctx = c.getContext('2d'), draw = ctx.drawImage.bind(ctx);
      ctx.drawImage = (img, ...a) => draw(img?._skia || img, ...a);
      el._skia = c; el.getContext = (k) => (k === '2d' ? ctx : null);
      el.toDataURL = (...a) => c.toDataURL(...a); el.toBlob = (f) => f(new Blob([c.toBuffer('image/png')]));
    }
    return el;
  };
  // index.html'deki kimlikli öğeler (sınıf ve iç içelik korunur)
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const bodyHtml = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));
  const parseInto = (root, text) => {
    const stack = [root], VOID = /^(img|input|br|link|meta|hr)$/i;
    for (const m of text.matchAll(/<(\/)?([a-z][\w-]*)((?:\s+[\w:-]+(?:=(?:"[^"]*"|'[^']*'))?)*)\s*(\/)?>|([^<]+)/gi)) {
      if (m[5] != null) { if (m[5].trim()) stack.at(-1).append(m[5].trim()); continue; }
      if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
      const el = mk(m[2] === 'script' ? 'x' : m[2]);
      for (const a of m[3].matchAll(/([\w:-]+)(?:=(?:"([^"]*)"|'([^']*)'))?/g)) el.setAttribute(a[1], a[2] ?? a[3] ?? '');
      stack.at(-1).append(el);
      if (!m[4] && !VOID.test(m[2])) stack.push(el);
    }
  };
  Object.defineProperty(El.prototype, 'innerHTML', { configurable: true, get() { return this._html || ''; }, set(v) { this.replaceChildren(); this._html = String(v); parseInto(this, this._html); } });
  parseInto(d.body, bodyHtml);
  const byId = new Map(); // sahte DOM'un doğrusal kimlik araması ölçümü bozmasın
  const slowId = d.querySelector;
  d.querySelector = (s) => { if (/^#[\w-]+$/.test(s)) { const e = byId.get(s); if (e?.isConnected) return e; const x = slowId(s); if (x) byId.set(s, x); return x; } return slowId(s); };
  d.getElementById = (id) => d.querySelector('#' + id);
  d.body.querySelector('#canvasWrap').getBoundingClientRect = () => size;
  d.body.querySelector('#cad').getBoundingClientRect = () => size;
  const listen = () => { const ls = {}; return { ls, add: (t, f) => (ls[t] ||= []).push(f), fire: (t, e) => { for (const f of [...(ls[t] || [])]) f(e); } }; };
  const dl = listen(), wl = listen();
  Object.assign(d, {
    createElement: mk, createElementNS: (_, t) => mk(t), createTextNode: (s) => ({ nodeType: 3, data: s, parentNode: null, get textContent() { return this.data; }, remove() { this.parentNode?._drop(this); } }),
    createDocumentFragment: () => new El('fragment'), addEventListener: dl.add, baseURI: 'http://localhost/', title: '', hidden: false, visibilityState: 'visible', fonts: { ready: Promise.resolve(), addEventListener() {}, load: async () => [], add() {} }, readyState: 'complete',
    execCommand() { return false; },
  });
  const El2 = El.prototype;
  El2.replaceChildren2 = El2.replaceChildren;
  El2.replaceChildren = function replaceChildren(...k) { for (const c of this.kids) c.parentNode = null; this.kids = []; this.append(...k); }; // O(n²) değil
  El2.hasChildNodes = function hasChildNodes() { return this.kids.length > 0; };
  El2.toggleAttribute = function toggleAttribute(k, f = !this.hasAttribute(k)) { if (f) this.setAttribute(k, ''); else this.removeAttribute(k); return f; };
  El2.showModal = function showModal() { this.open = true; }; El2.show = El2.showModal; El2.close = function close() { this.open = false; };
  El2.dispatchEvent = function dispatchEvent(e) { this.fire(e.type, e); return true; };
  El2.animate = () => ({ cancel() {}, finished: Promise.resolve() });
  const raf = new Map(); let rafId = 0;
  Object.assign(globalThis, {
    Path2D, Image, addEventListener: wl.add, removeEventListener() {}, dispatchEvent() { return true; },
    location: new URL('http://localhost/'), history: { replaceState() {}, pushState() {} },
    requestAnimationFrame: (f) => { raf.set(++rafId, f); return rafId; }, cancelAnimationFrame: (i) => raf.delete(i),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} }, MutationObserver: class { observe() {} disconnect() {} takeRecords() { return []; } }, IntersectionObserver: class { observe() {} disconnect() {} },
    HTMLElement: El, Element: El, Node: El, getComputedStyle: () => new Proxy({ getPropertyValue: () => '' }, { get: (t, k) => t[k] ?? '' }),
    Worker: class { postMessage() {} terminate() {} addEventListener() {} }, matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    alert() {}, confirm: () => true, devicePixelRatio: 1, sessionStorage: globalThis.localStorage, screen: { width: W, height: H },
  });
  const win = globalThis;
  win.window = win; win.self = win; win.parent = win; win.top = win;
  if (process.env.PERF_VERBOSE !== '1') { console.warn = () => {}; }
  await import('../../src/i18n.js');
  await import('../../src/main.js');
  const V = win.voltcad;
  /** Bekleyen kareleri çalıştırır (tarayıcının rAF'ı yerine) */
  const frame = () => { const fs2 = [...raf.values()]; raf.clear(); for (const f of fs2) f(performance.now()); return fs2.length; };
  const settle = (max = 100000) => { let k = 0; while (raf.size && k < max) { frame(); k++; } return k; };
  booted = { V, app: V.app, editor: V.editor, renderer: V.renderer, get doc() { return V.doc; }, frame, settle, raf, fire: wl.fire, fireDoc: dl.fire, createCanvas, GlobalFonts, w };
  return booted;
}
