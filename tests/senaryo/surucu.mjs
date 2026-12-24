// Düzenleme senaryosu sürücüsü: gerçek Editor'ü sahte çizici ile rastgele komutlardan geçirir, her komuttan sonra belgeyi denetler.
import fs from 'node:fs';
import { CadDocument } from '../../src/document.js';
import { Editor } from '../../src/editor.js';
import { setHost } from '../../src/ext-api.js';
import { createGroup } from '../../src/groups.js';
import { assocUids as hatchRefs } from '../../src/hatchassoc.js';
import { assocRefs } from '../../src/dimassoc.js';
import { ENT, TYPES, addBlocks, badNumber, rng } from './nesneler.mjs';

globalThis.Path2D ??= class { moveTo() {} lineTo() {} closePath() {} arc() {} rect() {} ellipse() {} bezierCurveTo() {} addPath() {} };
const EXT = new URL('../../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT));

export const snap = (doc) => JSON.stringify({
  order: doc.order.map((id) => [id, doc.items.get(id)?.e]),
  blocks: [...doc.blocks].sort((a, b) => (a[0] < b[0] ? -1 : 1)),
  layers: [...doc.layers], groups: [...doc.groups], cons: doc.constraints, styles: [...doc.textStyles], ltypes: [...doc.ltypes],
});
/** Nesne nesne ilk fark (hata iletisi için) */
export function firstDiff(a, b) {
  if (a === b) return null;
  const x = JSON.parse(a), y = JSON.parse(b);
  for (const k of Object.keys(x)) {
    if (JSON.stringify(x[k]) === JSON.stringify(y[k])) continue;
    if (!Array.isArray(x[k])) return k;
    if (x[k].length !== y[k].length) return `${k}: ${x[k].length} → ${y[k].length}`;
    const i = x[k].findIndex((v, j) => JSON.stringify(v) !== JSON.stringify(y[k][j]));
    return `${k}[${i}]\n    ${JSON.stringify(x[k][i]).slice(0, 700)}\n    ${JSON.stringify(y[k][i]).slice(0, 700)}`;
  }
  return 'alan sırası';
}

/** Belge tutarlılığı: sayılar sonlu, sıra ve tablo uyumlu, başvurular geçerli. Dönüş: sorun metni | null */
export function check(doc) {
  if (doc.order.length !== doc.items.size || new Set(doc.order).size !== doc.order.length) return `sıra ${doc.order.length} / tablo ${doc.items.size}`;
  const handles = new Set(), uids = new Set();
  for (const id of doc.order) {
    const it = doc.items.get(id);
    if (!it) return `sırada olmayan nesne ${id}`;
    const e = it.e, w = `${e.type} #${id}`, bad = badNumber(e);
    if (bad) return `${w}: sonlu olmayan sayı ${bad}`;
    if (it.bbox && it.bbox[0] <= it.bbox[2] && !it.bbox.every(Number.isFinite) && !it.prims.some((p) => p.infinite)) return `${w}: kutu ${it.bbox}`;
    for (const p of it.prims) { if (p.t === 'pl' && !p.infinite) { for (const v of p.pts) if (!Number.isFinite(v)) return `${w}: çizimde sonlu olmayan nokta`; } else if (p.t === 'text' && ![p.x, p.y, p.h, p.rot, p.wf].every(Number.isFinite)) return `${w}: yazı ilkeli`; }
    if (e.layer && !doc.layers.has(e.layer)) return `${w}: katman yok ${e.layer}`;
    if (e.type === 'INSERT' && !doc.blocks.has(e.name)) return `${w}: blok yok ${e.name}`;
    if (e.handle != null) { if (handles.has(e.handle)) return `${w}: yinelenen tutamaç ${e.handle}`; handles.add(e.handle); }
    if (e.uid != null) { if (uids.has(e.uid)) return `${w}: yinelenen uid`; uids.add(e.uid); }
    if (e.type === 'LWPOLYLINE' && e.vertices.length < 2) return `${w}: ${e.vertices.length} köşeli polyline`;
    if ((e.type === 'ARC' || e.type === 'CIRCLE') && !(e.radius > 0)) return `${w}: yarıçap ${e.radius}`;
    if (e.type === 'ELLIPSE' && !(e.axisRatio > 0 && e.axisRatio <= 1 + 1e-9)) return `${w}: eksen oranı ${e.axisRatio}`;
  }
  for (const [id, { e }] of doc.items) {
    for (const u of hatchRefs(e._hassoc)) if (!uids.has(u)) return `tarama #${id}: sınır yok ${u}`;
    for (const ref of assocRefs(e._dassoc)) {
      if (!ref.k && (!uids.has(ref.u) || (ref.u2 && !uids.has(ref.u2)))) return `ölçü #${id}: başvuru yok ${ref.u}`;
    }
  }
  for (const [key, g] of doc.groups) if (new Set(g.ids).size !== g.ids.length) return `grup ${key}: yinelenen üye`;
  for (const c of doc.constraints) for (const r of [c.a, c.b, c.m]) if (r?.id != null && !doc.items.has(r.id)) return `kısıtlama silinmiş nesneye bağlı ${r.id}`;
  return null;
}

export function rig({ view = [0, 0] } = {}) {
  const doc = addBlocks(new CadDocument());
  const ctx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : () => (k === 'measureText' ? { width: 1 } : undefined)), set: (o, k, v) => { o[k] = v; return true; } });
  const renderer = {
    canvas: { addEventListener() {}, style: {}, focus() {} }, selection: new Set(), view: { s: 10, cx: view[0], cy: view[1] }, W: 1600, H: 1200, ctx,
    viewRect: () => [view[0] - 300, view[1] - 300, view[0] + 300, view[1] + 300], toScreen: (x, y) => [(x - view[0]) * 10, (view[1] - y) * 10], toWorld: (x, y) => [x / 10 + view[0], view[1] - y / 10],
    request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {},
  };
  const msgs = [];
  const app = { renderer, doc, message: (m, e) => msgs.push([m, !!e]), prompt() {}, onTool() {}, onLayers() {}, onSelection() {}, showText() { return true; } };
  const ed = new Editor(app);
  app.editor = ed;
  setHost({ app, editor: ed, renderer, doc, modelDoc: doc, openDlg: async () => null, model: () => true, renderLayers() {}, unitMm: () => 1, project: () => null });
  return { doc, ed, app, msgs, ctx, renderer };
}

/** Rastgele çizim: her türden nesneler, kilitli / donuk / kapalı katmanlar, gruplar, kısmen üst üste */
export function randomDoc(r, { n = 14, at = [0, 0], types = TYPES, spread = 30 } = {}) {
  const R = rig({ view: at }), { doc } = R;
  doc.addLayer('KILIT', '#ff0000', { locked: true }); doc.addLayer('DONUK', '#00ff00', { frozen: true }); doc.addLayer('KAPALI', '#0000ff', { off: true }); doc.addLayer('DUVAR', '#ffff00', { colorIndex: 2 });
  const ents = [];
  for (let i = 0; i < n; i++) {
    const e = ENT[r.pick(types)](at[0] + r.int(-spread, spread), at[1] + r.int(-spread, spread));
    e.layer = r.chance(0.2) ? r.pick(['KILIT', 'DONUK', 'KAPALI']) : r.pick(['0', 'DUVAR']);
    if (r.chance(0.2)) e.colorIndex = r.int(1, 7);
    ents.push(e);
  }
  const ids = doc.addEntities('başlangıç', ents);
  if (r.chance(0.5)) createGroup(doc, { name: 'G1', ids: ids.slice(0, 3) });
  if (r.chance(0.35)) R.ed.setUcs({ o: [at[0] + 3, at[1] - 4], a: r.pick([0.5, -1.2, Math.PI / 2, 2.8]) });
  doc.undoStack = [];
  return R;
}

/** Nesne üzerinde bir nokta (çizilen ilkellerden) */
function pointOn(r, doc) {
  for (let k = 0; k < 8; k++) {
    const it = doc.items.get(r.pick(doc.order)), p = it && doc.isVisible(it) ? r.pick(it.prims) : null;
    if (!p) continue;
    if (p.t === 'pl' && !p.infinite && p.pts.length >= 4) { const i = r.int(0, p.pts.length / 2 - 2) * 2, t = r.pick([0, 0.5, r()]); return [p.pts[i] + (p.pts[i + 2] - p.pts[i]) * t, p.pts[i + 1] + (p.pts[i + 3] - p.pts[i + 1]) * t]; }
    if (p.t === 'text') return [p.x, p.y];
  }
  return null;
}
const kwText = (k) => (typeof k === 'string' ? k : k.key || k.en || k.id);
/** Komut sürerken bir girdi seçer: istemdeki seçenek, sayı, Enter ya da nokta */
export function randomInput(r, R, at) {
  const { ed, doc } = R, spec = ed.tool?.spec, kws = spec?.keywords || [];
  const free = [at[0] + r.int(-40, 40), at[1] + r.int(-30, 30)];
  const pick = spec?.inputKind === 'pick' || /seç/i.test(ed.tool?.prompt || '');
  if (pick && r.chance(0.6)) return pointOn(r, doc) || free;
  const q = r();
  if (kws.length && q < 0.3) return kwText(r.pick(kws));
  if (q < 0.42) return '';
  const num = r.pick(['0', '1', '2', '3', '5', '0.5', '-2', '45', '90', '180', '1e-9', '100']);
  if (spec && ['int', 'real', 'distance', 'angle', 'integer'].includes(spec.inputKind) && q < 0.75) return num;
  if (q < 0.48) return num;
  if (q < 0.52) return r.pick(['@10,0', '@5<30', '@0,0', '<45']);
  return (r.chance(0.7) && pointOn(r, doc)) || free;
}
export async function feed(R, x) {
  const { ed } = R;
  if (typeof x === 'string') { const v = ed.input(x); if (v?.then) await v; return; }
  ed.tool?.preview?.(R.ctx, R.renderer, x);
  if (ed.tool?.onPoint) { const v = (R.wrap || ((f) => f()))(() => ed.tool.onPoint([x[0], x[1]], {})); if (v?.then) await v; } else ed.input(`*${x[0]},${x[1]}`);
}
/** Kesişen çizim için eğri türleri */
export const CURVES = ['line', 'line', 'arc', 'arcOver', 'arcDown', 'circle', 'circleDown', 'ellipse', 'earc', 'earcDown', 'pline', 'plineClosed', 'plineArc', 'plineArcClosed', 'plineWide', 'plineTaper', 'plineDown', 'plineZero', 'poly2d', 'spline', 'splineFit', 'xline', 'ray', 'hatch', 'text'];
export { rng, ENT, TYPES };
