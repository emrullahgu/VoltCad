// Uçtan uca çizim senaryoları için düzenek: bütün eklentiler yüklü gerçek Editor + komut motoru, sahte çizici (DOM yok). Test dosyası değildir.
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { setHost, registry } from '../src/ext-api.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import { trimSettings, offsetSettings } from '../src/cmdvars.js';
import { SYSVARS } from '../src/sysvars.js';
import { OSMODE_BITS } from '../src/snaps.js';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));
const { __osnap } = await import('../src/ext/osnap.js');
const { changeViewports } = await import('../src/plot/floating.js');
const { Lisp } = await import('../src/lisp.js');

/** Yazılan komut satırı: go('L', '0,0', '@10<0', '') — boş dizge Enter; [x,y] fare tıklaması (yakalamalı) */
export function cizim() {
  Object.assign(offsetSettings, { through: false, erase: false, layer: 'source', gapType: 0 });
  trimSettings.quick = true; trimSettings.edgeExtend = false;
  for (const [n, v] of [['TRIMMODE', 1], ['ARRAYTYPE', 0], ['ARRAYASSOCIATIVITY', 1], ['PEDITACCEPT', 0], ['PROJMODE', 1]]) SYSVARS.set(n, v);
  const doc = new CadDocument();
  const W = 800, H = 600;
  const renderer = {
    canvas: { style: {}, addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W, H, layout: null,
    viewRect: () => [renderer.view.cx - W / 2 / renderer.view.s, renderer.view.cy - H / 2 / renderer.view.s, renderer.view.cx + W / 2 / renderer.view.s, renderer.view.cy + H / 2 / renderer.view.s],
    toScreen: (x, y) => [(x - renderer.view.cx) * renderer.view.s + W / 2, H / 2 - (y - renderer.view.cy) * renderer.view.s],
    toWorld: (x, y) => [(x - W / 2) / renderer.view.s + renderer.view.cx, (H / 2 - y) / renderer.view.s + renderer.view.cy],
    request() {}, requestOverlay() {},
    zoomBox([a, b, c, d]) { renderer.view.cx = (a + c) / 2; renderer.view.cy = (b + d) / 2; renderer.view.s = Math.min(W / (c - a), H / (d - b)); },
    zoomExtents() { const b = doc.extents?.() || [0, 0, 100, 100]; this.zoomBox(b); },
  };
  const msgs = [], prompts = [], texts = [];
  const app = {
    renderer, doc, inLayout: false, layoutIndex: -1, aliases: {},
    message: (m, e) => msgs.push([m, !!e]), prompt: (p) => prompts.push(p), onTool() {}, onLayers() {}, showBlocks() {}, askText: async () => null, showText: (a, b) => { texts.push(b); return true; },
  };
  const ed = new Editor(app);
  app.editor = ed;
  // main.js setLayout / addViewport karşılığı (arayüzsüz)
  app.setLayout = (i) => {
    app.floating?.leave(); ed.cancel(true); ed.sel.clear();
    const L = doc.layouts[i];
    app.inLayout = !!L; app.layoutIndex = L ? i : -1;
    renderer.layout = L ? { name: L.name, paperDoc: doc.paperDoc(L), viewports: L.viewports, limits: [L.min.x, L.min.y, L.max.x, L.max.y] } : null;
    ed.restoreUcs(); // main.js setLayout gibi
    if (L) renderer.zoomBox(renderer.layout.limits); else renderer.zoomExtents();
  };
  app.addViewport = (vp) => { Object.assign(vp, { displayCenter: { x: 0, y: 0 }, viewHeight: vp.height, targetPoint: { x: 0, y: 0, z: 0 } }); changeViewports(app, ed, 'Pencere', () => doc.layouts[app.layoutIndex].viewports.push(vp)); };
  setHost({ app, editor: ed, renderer, get doc() { return doc; }, modelDoc: doc, toast: (m, e) => msgs.push([m, !!e]), renderLayers() {} });
  __osnap.reset(ed); __osnap.st.tool = null;
  ed.inputHook = (s) => { if (__osnap.st.tool !== ed.tool) { __osnap.reset(ed); __osnap.st.tool = ed.tool; } return __osnap.inputHook(ed, s); };
  ed.snapFilter = (k) => (__osnap.st.ov ? __osnap.st.ov === k : !!(__osnap.st.mask & (OSMODE_BITS[k] || 0)));
  ed.snapExtra = (x, y, tol, best, bd, cands) => __osnap.snapExtra(ed, x, y, tol, best, bd, cands);
  const lisp = new Lisp({ get doc() { return doc; }, editor: ed, app, print: (s) => texts.push(s), command: (a) => eng.run(a), vfs: new Map(), getPoint: (p, b) => ed.ask('point', p, b), getString: (p, s) => ed.ask('string', p, null, { spaces: s }), getSelection: (p) => ed.askSelection(p) });
  const eng = new CommandEngine({ doc, editor: ed, app, print() {}, evalLisp: (s) => lisp.evalString(s), runLispCommand: async () => false });
  for (const fn of registry.lispInstallers) { try { fn(lisp, lisp.host); } catch { /* düzenekte olmayan arayüz */ } }
  const R = {
    ed, doc, app, msgs, prompts, texts, lisp, eng, log: [],
    move(p) { ed.updateCursor(...renderer.toScreen(p[0], p[1])); return R; },
    click(p, ev = {}) { R.move(p); const q = ed.point(); if (ed.ptTool) { ed.tool.onPoint(q, ev); ed.pointDone(); ed.refreshCursor(); } else { const id = ed.hitTest(p[0], p[1], ed.tol(8)); if (id != null) { ed.sel.add(id); ed.selectionChanged(); } } return R; },
    go(...seq) { for (const s of seq) { if (typeof s === 'string') ed.input(s); else R.click(s); R.log.push([s, prompts.at(-1), msgs.at(-1)?.[0]]); } return R; },
    get prompt() { return prompts.at(-1); },
    get msg() { return msgs.at(-1)?.[0]; },
    errs: () => msgs.filter((m) => m[1]).map((m) => m[0]),
    all: (type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !type || e.type === type),
    last: (type) => R.all(type).at(-1),
    script: (s) => eng.run(parseScript(s)),
    lsp: (s) => lisp.evalString(s),
  };
  return R;
}
