// Pencere testleri için sahte konak: gerçek pencere kodu sahte DOM'da açılır (bkz. bos-alan-diyalog.test.js). Test dosyası değildir.
import { installDom, h, El } from './_dom.js';
import { setHost, registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { fmt } from '../src/editor.js';
import { computeProject } from '../src/panel.js';
import { initPanelUI } from '../src/ui/panel-ui.js';

export { El, h, registry };

export function setup(list = [], doc = new CadDocument()) {
  installDom();
  Object.defineProperty(El.prototype, 'options', { configurable: true, get() { return this.querySelectorAll('option'); } });
  Object.defineProperty(El.prototype, 'selectedIndex', { configurable: true, get() { return Math.max(0, this.options.findIndex((o) => o.selected)); }, set(i) { this.value = this.options[i]?.value ?? ''; } });
  const calc = new El('div'); calc.id = 'tab-calc'; document.body.append(calc);
  const dlg = new El('div'); dlg.id = 'dlg'; document.body.append(dlg);
  globalThis.DOMParser = class { parseFromString() { return { documentElement: new El('svg') }; } }; document.importNode = (n) => n;
  El.prototype.showModal = () => {}; El.prototype.close = () => {}; El.prototype.show = () => {};
  let project = { list, cur: 0, source: null };
  const host = {
    h, $: (q) => document.querySelector(q), fmt, toast: (m, bad) => { if (bad) host.bad.push(String(m)); }, bad: [], modelDoc: doc, doc, project: () => project, saveProject() {}, saveBlob: async () => {}, unitMm: () => 1,
    openDlg: (fn) => new Promise((res) => { const f = new El('form'); dlg.replaceChildren(f); fn(f, res, () => {}); host.open = f; }), confirm: async () => true, renderLayers() {}, updateTitle() {}, setProject: (p) => { project = p; },
    renderer: { request() {}, requestOverlay() {} }, app: { fileName: '', message() {}, selBox: () => null }, editor: null, onActiveDoc() {},
  };
  host.editor = { doc, sel: new Set(), app: host.app, run() {}, setTool() {}, selectionChanged() {}, unitName: () => 'mm', defaultTextHeight: () => 250, commit() {} };
  setHost(host);
  initPanelUI({ project, get current() { return project.list[project.cur]; }, set current(p) { project.cur = project.list.indexOf(p); }, save() {}, setProject() {}, projectResult: (p) => computeProject(project.list, project.source).get(p.name), descendants: () => new Set([project.list[0].name]), confirm: (...a) => host.confirm(...a), saveBlob() {}, renderLayers() {}, pickRoute() {}, newDrawing() {} });
  return host;
}
export const settle = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
/** Sekmeyi yeni bir öğeye çizer */
export async function openTab(key) { const el = new El('div'); document.body.append(el); registry.tabs.find((x) => x.key === key).render(el); await settle(); return el; }
/** Pencereyi açar; sonuç sözü pencere kapanınca çözüldüğünden beklenmez */
export async function openDialog(host, fn) { host.open = null; Promise.resolve(fn()).catch((e) => { host.err = e; }); await settle(); if (host.err) throw host.err; return host.open; }
export const change = async (i, v) => { i.value = v; i.fire('input'); i.fire('change'); await settle(); };
