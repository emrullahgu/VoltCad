// Ü5.1 — Palet sürükleme: tutup taşıma, hedef düğmeleri, önizleme. Hedef hesabı model.js'te (dropTarget, guidesFor).
// Esc iptal eder; Ctrl basılıyken yapıştırılmaz (AutoCAD). Bırakılana dek yerleşim değişmez.
import * as M from './model.js';
import { t } from '../../i18n.js';
import { el } from './views.js';

const DRAG_SLOP = 5;
const rectOf = (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; };
const px = (e, r) => Object.assign(e.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });

/** Ayırıcı / kenar sürüklemesi: onMove(dx, dy), bırakınca onEnd() */
export function trackPointer(e, onMove, onEnd) {
  e.preventDefault(); e.stopPropagation();
  const x0 = e.clientX, y0 = e.clientY, id = e.pointerId, tgt = e.currentTarget;
  try { tgt.setPointerCapture(id); } catch { /* yok say */ }
  tgt.classList.add('drag');
  const mv = (ev) => { if (ev.pointerId === id) onMove(ev.clientX - x0, ev.clientY - y0); };
  const up = (ev) => {
    if (ev.pointerId !== id) return;
    window.removeEventListener('pointermove', mv, true); window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', up, true);
    tgt.classList.remove('drag');
    onEnd();
  };
  window.addEventListener('pointermove', mv, true); window.addEventListener('pointerup', up, true); window.addEventListener('pointercancel', up, true);
}

/**
 * @param {object} o layout() → yerleşim · stackEls: Map(sid → DOM) · active() · front() · inFlow(s, zone) · hides(s) · shortOf(pid)
 *   rects() → {canvas, work, home, form} öğeleri · cmdRect() komut satırının ilk yüzen yeri · onDrop(sid|null) · onCancel()
 */
export function createDrag(o) {
  let d = null, off = null;

  /** src: {sid} bütün yığın · {sid, pids:[p]} tek sekme · {pids:['cmd']} sabit yerindeki komut satırı */
  function start(e, src) {
    if (e.button || d || off || !o.active()) return;
    const x0 = e.clientX, y0 = e.clientY, id = e.pointerId;
    const mv = (ev) => {
      if (ev.pointerId !== id) return;
      if (!d) { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_SLOP) return; d = begin(src, x0, y0); if (!d) { off(); return; } }
      ev.preventDefault();
      update(ev.clientX, ev.clientY, ev.ctrlKey);
    };
    const up = (ev) => { if (ev.pointerId !== id) return; off(); if (d) { update(ev.clientX, ev.clientY, ev.ctrlKey); finish(true); } };
    const cn = (ev) => { if (ev.pointerId === id) { off(); finish(false); } };
    const kd = (ev) => {
      if (!d) return;
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); off(); finish(false); } else if (ev.key === 'Control') update(d.x, d.y, true);
    };
    const ku = (ev) => { if (d && ev.key === 'Control') update(d.x, d.y, false); };
    const evs = { pointermove: mv, pointerup: up, pointercancel: cn, keydown: kd, keyup: ku };
    for (const [k, fn] of Object.entries(evs)) window.addEventListener(k, fn, true);
    off = () => { for (const [k, fn] of Object.entries(evs)) window.removeEventListener(k, fn, true); off = null; };
  }

  function begin(src, x0, y0) {
    const L = o.layout(), f = src.sid ? M.findStack(L, src.sid) : null;
    if (src.sid && !f) return null;
    const pids = src.pids || [...f.stack.tabs], whole = !!f && pids.length === f.stack.tabs.length;
    const els = o.rects(), srcEl = f ? o.stackEls.get(src.sid) : els.form, r = rectOf(srcEl);
    const floatMove = whole && !f.zone; // yüzen pencerenin kendisi taşınır
    const back = whole ? f.stack.back?.rect : null;
    const size = floatMove ? f.stack.rect : back || (f ? { w: Math.min(Math.max(r.w, 260), 640), h: Math.max(200, Math.min(r.h, innerHeight * 0.65)) } : o.cmdRect());
    const grab = { x: floatMove ? x0 - r.x : Math.min(Math.max(x0 - r.x, 20), size.w - 40), y: floatMove ? y0 - r.y : 14 };
    const preview = el('div', { class: 'dock-preview hidden' });
    const ghost = el('div', { class: 'dock-ghost' + (floatMove ? ' hidden' : '') }, pids.length > 1 ? t('{name} +{n}', { name: o.shortOf(f.stack.active), n: pids.length - 1 }) : o.shortOf(pids[0]));
    const layer = el('div', { class: 'dock-drag' }, preview, ghost);
    document.body.append(layer);
    const own = (s) => whole && s.id === src.sid;
    const stacks = M.ZONES.flatMap((z) => L.zones[z].stacks.filter((s) => o.inFlow(s, z)).map((s) => ({ sid: s.id, zone: z, rect: rectOf(o.stackEls.get(s.id)), own: own(s) })));
    const fl = L.floats.filter((s) => !o.hides(s)).sort((a, b) => (a.id === o.front()) - (b.id === o.front()));
    stacks.push(...fl.map((s) => ({ sid: s.id, zone: null, rect: rectOf(o.stackEls.get(s.id)), own: own(s) })));
    return {
      L, pids, sid: src.sid, floatMove, layer, preview, ghost, grab, w: size.w, h: size.h, srcEl, guides: [], target: null, x: x0, y: y0,
      locked: pids.some((p) => L.noDock.includes(p)),
      env: { canvas: rectOf(els.canvas), work: rectOf(els.work), home: rectOf(els.home), canHome: pids.length === 1 && pids[0] === M.HOME_ID, stacks },
    };
  }

  const same = (a, b) => !!a && !!b && a.type === b.type && a.zone === b.zone && a.sid === b.sid && a.before === b.before;
  function update(x, y, ctrl) {
    d.x = x; d.y = y;
    const env = { ...d.env, x, y }, free = d.locked || ctrl;
    d.target = free ? null : M.dropTarget(env);
    d.guides.forEach((g) => g.remove());
    d.guides = (free ? [] : M.guidesFor(env)).map((g) => {
      const ic = { before: g.v ? 'top' : 'left', after: g.v ? 'bottom' : 'right', home: null }[g.kind];
      const n = el('div', { class: `dock-guide ${g.kind}${same(g.target, d.target) ? ' on' : ''}`, icon: ic === undefined ? g.kind : ic });
      px(n, g.rect);
      return n;
    });
    d.layer.append(...d.guides);
    const p = M.previewRect(d.target, env, (z) => d.L.zones[z].size);
    d.preview.classList.toggle('hidden', !p);
    if (p) px(d.preview, p);
    Object.assign(d.ghost.style, { left: x + 14 + 'px', top: y + 14 + 'px' });
    if (d.floatMove) Object.assign(d.srcEl.style, { left: x - d.grab.x + 'px', top: y - d.grab.y + 'px' });
  }

  function finish(ok) {
    if (!d) return;
    const g = d, { L } = g;
    d = null;
    g.layer.remove();
    if (!ok) { o.onCancel(); return; }
    let id;
    if (g.target) {
      const rect = g.floatMove ? { ...M.findStack(L, g.sid).stack.rect } : null;
      id = M.place(L, g.pids, g.target);
      if (rect && id && g.target.type !== 'tab') M.findStack(L, id).stack.back = { rect }; // çift tık: eski yüzen yerine
    } else {
      const rect = M.clampRect({ x: g.x - g.grab.x, y: g.y - g.grab.y, w: g.w, h: g.h }, innerWidth, innerHeight);
      if (g.floatMove) { M.findStack(L, g.sid).stack.rect = rect; id = g.sid; } else id = M.place(L, g.pids, { type: 'float', rect });
    }
    o.onDrop(id);
  }

  return { start, get busy() { return !!d; }, cancel() { off?.(); finish(false); } };
}
