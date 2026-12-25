// Boş değer testlerinin ortak sahte DOM'u ve uygulama arayüzü (gerçek pencere kodu çalışır)
import fs from 'node:fs';
import { installDom, h, El } from './_dom.js';
import { setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { fmt } from '../src/editor.js';
import * as karar from '../src/karar.js';

const aralik = globalThis.setInterval;
globalThis.setInterval = (...a) => { const z = aralik(...a); z.unref?.(); return z; }; // pencerelerin yoklama sayaçları test sürecini açık tutmasın

export { h, El };
export const bekle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

/** Uygulama arayüzü: H.form açık pencerenin gövdesi, H.toasts [ileti, hata mı], H.files kaydedilen dosyalar, H.onay onay sorularının yanıtı */
export function kur({ project = { list: [], cur: 0, source: null, ext: {} }, doc = new CadDocument(), extra = {} } = {}) {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  if (!Object.getOwnPropertyDescriptor(El.prototype, 'selVal')) { // SELECT: seçili seçeneğin değeri
    const v = Object.getOwnPropertyDescriptor(El.prototype, 'value');
    Object.defineProperty(El.prototype, 'selVal', { configurable: true, value: true });
    Object.defineProperty(El.prototype, 'value', { configurable: true, set: v.set, get() { return this._v == null && this.tagName === 'SELECT' ? (this.querySelectorAll('option').find((o) => o.selected) || this.querySelector('option'))?.value ?? '' : v.get.call(this); } });
  }
  document.createElementNS = (ns, ad) => document.createElement(ad);
  const dlg = new El('div'); dlg.id = 'dlg'; document.body.append(dlg);
  const H = {
    h, $: (q) => document.querySelector(q), fmt, toasts: [], files: [], sorular: [], onay: true, form: null, sonuc: undefined, kapandi: false,
    toast: (m, e) => H.toasts.push([String(m), !!e]), modelDoc: doc, doc, project: () => project, setProject: (p) => { project = p; }, saveProject() {}, unitMm: () => 1,
    saveBlob: async (name, data) => { H.files.push([name, data]); return true; },
    openDlg: (fn) => new Promise((res) => { const f = new El('form'); dlg.replaceChildren(f); H.form = f; H.kapandi = false; H.sonuc = undefined; fn(f, (v) => { H.sonuc = v; res(v); }, () => { H.kapandi = true; }); }),
    confirm: async (...a) => { H.sorular.push(a.join(' ')); return H.onay; }, renderLayers() {}, updateTitle() {},
    renderer: { request() {}, requestOverlay() {}, viewRect: () => [0, 0, 100, 100] }, app: { fileName: '', message: (m, e) => H.toasts.push([String(m), !!e]), selBox: () => null }, onActiveDoc() {}, ...extra,
  };
  H.editor = { doc, sel: new Set(), app: H.app, r: H.renderer, run() {}, setTool() {}, selectionChanged() {}, finishTool() {}, unitName: () => 'mm', defaultTextHeight: () => 250, commit() {}, newEntityProps: () => ({ layer: '0' }), ...(extra.editor || {}) };
  setHost(H);
  return H;
}
/** Alana değer yazıp olayı yollar */
export function yaz(el, v, olay = 'change') {
  if (!el) throw new Error('alan bulunamadı'); el.value = v; el.fire(olay);
  if (typeof el[`on${olay}`] === 'function') el[`on${olay}`]({ type: olay, target: el }); // el.onchange = … ile bağlanan işleyici
  return el; }
export const dugme = (root, re) => { const b = root.querySelectorAll('button').find((x) => re.test(x.textContent)); if (!b) throw new Error(`düğme yok: ${re}`); return b; };
/** Etiketli alan: etiketin içindeki ya da etiketten sonraki ilk giriş */
export function alan(root, re) {
  const L = root.querySelectorAll('label').find((x) => re.test(x.textContent));
  if (!L) throw new Error(`etiket yok: ${re}`);
  const ic = L.querySelector('input'); if (ic) return ic;
  const k = L.parentNode.children, n = k[k.indexOf(L) + 1];
  return n.tagName === 'INPUT' ? n : n.querySelector('input');
}
/** src/main.js içindeki "app.<ad> = …" pencere işlevini verilen bağımlılıklarla çalıştırır (main.js tarayıcısız yüklenemez) */
export function anaPencere(ad, dep) {
  const src = fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const a = src.indexOf(`app.${ad} = `), b = src.indexOf('\n});\n', a);
  if (a < 0 || b < 0) throw new Error(`${ad} bulunamadı`);
  const app = dep.app || {};
  dep = { ...karar, ...dep };
  new Function('app', ...Object.keys(dep).filter((k) => k !== 'app'), src.slice(a, b + 4))(app, ...Object.entries(dep).filter(([k]) => k !== 'app').map(([, v]) => v));
  return app[ad];
}
