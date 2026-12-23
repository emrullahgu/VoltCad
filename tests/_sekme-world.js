// Çizim sekmesi testlerinin ortak dünyası: gerçek CadDocument + sahte ana uygulama (src/main.js tabCore sözleşmesi).
import { CadDocument } from '../src/document.js';
import { SYSVARS } from '../src/sysvars.js';
import * as API from '../src/ext-api.js';
import { createTabs } from '../src/tabs/manager.js';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const memStore = (cap = Infinity) => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem(k, v) { if (String(v).length > cap) throw new Error('quota'); m.set(k, String(v)); } }; };
export const memIdb = () => { const m = new Map(); return { m, async put(k, v) { m.set(k, v); }, async get(k) { return m.get(k); }, async del(k) { m.delete(k); }, async keys() { return [...m.keys()]; } }; };
export const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x, y: 0 } });

export function world(opt = {}) {
  let doc = new CadDocument();
  const subs = new Set(), log = [];
  let tabs = null;
  const watch = (d) => { d.on((k) => { if (d === doc) for (const f of subs) f(k, undefined, d); else tabs?.background(d, k); }); return d; };
  watch(doc);
  const renderer = { doc, view: { cx: 0, cy: 0, s: 1 }, selection: new Set(), layout: null, request() {} };
  const app = { doc, renderer, fileName: null, filePath: null, savePath: null, prompt() {} };
  const editor = { app, r: renderer, tool: null, ucs: null, currentLayer: '0', currentColor: 256, get doc() { return renderer.doc; }, get sel() { return renderer.selection; }, setUcs(u) { this.ucs = u; }, cancel() { if (this.tool) { this.tool.cancel?.(); this.tool = null; log.push('iptal'); } } };
  let project = { list: [{ name: 'P0' }], cur: 0 }, plot = { area: 'extents' };
  const H = {
    app, editor, renderer, get modelDoc() { return doc; }, get doc() { return renderer.doc; }, project: () => project, setProject: (p) => { project = p; },
    vcadData: () => doc.toNative({ panels: project, view: renderer.view }), onActiveDoc: (f) => { subs.add(f); return () => subs.delete(f); },
    tabCore: { newDoc: () => watch(new CadDocument()), swap: (d) => { doc = d; app.doc = d; renderer.doc = d; }, notifySwitch: () => { for (const f of [...subs]) f('load', { switch: true }, doc); }, newProject: () => ({ list: [{ name: 'P0' }], cur: 0 }),
      plotState: () => plot, confirmDiscard: async () => { log.push('sor'); return opt.discard !== false; }, abort() {}, close3D() {}, refresh() { log.push('yenile'); }, save: async () => { log.push('kaydet:' + app.fileName); if (opt.saveOk !== false) { doc.dirty = false; tabs.saved(); } } },
  };
  const idb = memIdb(), store = memStore(), said = [];
  API.registry.docStates = [];
  tabs = createTabs({ H, sysvars: SYSVARS, docStates: () => API.registry.docStates, held: API.tabsHeld, idb: () => idb, store, say: (k) => said.push(k), softWait: 60, ask: async (x) => opt.ask?.(x) ?? null, modalOpen: () => !!opt.modal, newDrawingName: 'Yeni.dxf', ...opt.over });
  H.onActiveDoc((k, i) => tabs.onDoc(k, i));
  const load = (name, path, n = 1) => { doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: Array.from({ length: n }, (_, i) => line(i + 1)), header: {} }, name); app.fileName = name; app.filePath = path; app.savePath = null; };
  const open = async (name, path, n) => { if (!(await tabs.beforeOpen(path))) return false; await tabs.enter({ name, path }); load(name, path, n); return true; };
  const neu = () => { if (!tabs.enterNew()) return false; load(tabs.newName(), null, 0); return true; };
  return { H, tabs, open, neu, load, idb, store, log, said, app, editor, renderer, opt, get doc() { return doc; }, get plot() { return plot; }, setProject: (p) => { project = p; }, get project() { return project; } };
}
