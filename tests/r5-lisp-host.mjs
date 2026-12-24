// LISP rutin sınamaları için gerçek düzenleyiciyle başsız ortam: src/main.js'teki lispHost / cmdEngine bağlantısının aynısı.
// inputs: getpoint/getstring/entsel … istemlerinin sırayla alacağı yanıtlar ('ESC' → iptal).
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { Lisp, show } from '../src/lisp.js';
import { CommandEngine, parseScript } from '../src/cmdengine.js';
import { setHost, registry as EXT } from '../src/ext-api.js';
import '../src/ext/actrec.js';
import '../src/ext/vlisp.js';

const interval = globalThis.setInterval;
globalThis.setInterval = (...a) => { const h = interval(...a); h.unref?.(); return h; };

export function world(inputs = [], opts = {}) {
  const doc = new CadDocument(), out = [], asked = [];
  const renderer = { canvas: { style: {}, addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 800, 600], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomBox(b) { this.box = b; }, zoomExtents() { this.ext = true; } };
  const app = { renderer, doc, message: (m) => out.push('\n' + m), prompt() {}, onTool() {}, textHeight: 2.5, onLayers() {} };
  const editor = new Editor(app); setHost({ app, editor, renderer, doc, modelDoc: doc });
  const pull = (prompt) => { asked.push(String(prompt).replace(/^\n+/, '')); if (!inputs.length) throw new Error(`beklenmeyen istem: ${prompt}`); const v = inputs.shift(); if (v === 'ESC') throw Object.assign(new Error('*İptal*'), { lispCancel: true }); return v; };
  const host = {
    doc, editor, app, print: (s) => out.push(s), alert: async (s) => { out.push(`[ALERT ${s}]`); }, vfs: new Map(),
    // sayı (nesne kimliği) → o nesneye tıklanmış gibi: entsel noktayı alıp hitTest ile nesneyi bulur
    getPoint: async (p) => { const v = pull(p); if (typeof v !== 'number') return v; const real = editor.hitTest; editor.hitTest = () => { editor.hitTest = real; return v; }; const b = doc.items.get(v)?.bbox; return b ? [b[0], b[1]] : [0, 0]; }, getString: async (p) => pull(p), getSelection: async (p) => { const v = pull(p); return v === 'ALL' ? [...doc.order] : v; },
    command: (a) => eng.run(a), lispCommand: (a) => eng.lispCommand(a), endCommand: () => eng.endCommand(), cancelCommand: () => eng.cancelCommand(), commandActive: () => eng.commandActive(), commandName: () => eng.commandName(),
    breathe: true, ...opts,
  };
  const lisp = new Lisp(host);
  const eng = new CommandEngine({ doc, editor, app, lisp, print: host.print, onCommand: (p, n) => host.onCommand?.(p, n), getPoint: host.getPoint, getString: host.getString, getSelection: host.getSelection, evalLisp: (s) => lisp.evalString(s), runLispCommand: (n) => lisp.runCommand(n),
    get lastPoint() { return host.lastPoint; }, set lastPoint(v) { host.lastPoint = v; }, get prevSelection() { return host.prevSelection; }, set prevSelection(v) { host.prevSelection = v; } });
  Object.assign(host, eng.feeds({ getPoint: host.getPoint, getString: host.getString, getSelection: host.getSelection }));
  for (const fn of EXT.lispInstallers) { try { fn(lisp, host); } catch { /* palet eklentisi DOM ister (main.js de yutar) */ } }
  const add = (...e) => doc.addEntities('hazırlık', e.map((x) => ({ layer: '0', colorIndex: 256, isVisible: true, ...x })));
  return {
    doc, editor, app, renderer, host, lisp, eng, out, asked, inputs, add,
    ev: async (s) => show(await lisp.evalString(s)), run: (n) => lisp.runCommand(n), script: (s) => eng.runScript(parseScript(s)),
    text: () => out.join(''), ents: (type) => doc.order.map((id) => doc.items.get(id).e).filter((e) => !type || e.type === type),
  };
}
export const line = (x0, y0, x1, y1, o = {}) => ({ type: 'LINE', startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 }, ...o });
export const circ = (x, y, r, o = {}) => ({ type: 'CIRCLE', center: { x, y, z: 0 }, radius: r, extrusionDirection: { x: 0, y: 0, z: 1 }, ...o });
export const pl = (pts, closed = false, o = {}) => ({ type: 'LWPOLYLINE', flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y, b]) => ({ x, y, bulge: b || 0 })), ...o });
export const txt = (s, x, y, h = 2.5, o = {}) => ({ type: 'TEXT', text: s, startPoint: { x, y }, endPoint: { x: 0, y: 0 }, textHeight: h, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard', ...o });
export const attdef = (tag, def, x, y, o = {}) => ({ type: 'ATTDEF', tag, prompt: tag + '?', text: def, startPoint: { x, y }, endPoint: { x: 0, y: 0 }, textHeight: 2.5, rotation: 0, xScale: 1, halign: 0, valign: 0, flags: 0, styleName: 'Standard', layer: '0', colorIndex: 256, ...o });
