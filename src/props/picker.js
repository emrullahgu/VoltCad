// Ü3.6 — Komut içi nesne seçme aracı ("Nesneleri seçin veya [seçenek]:"). Tık, boş alanda iki tıkla pencere, Shift ile çıkarma.
// Seçilenler düzenleyicinin seçim kümesinde birikir (vurgu ordan gelir). DOM yok.
import { prompt, matchKeyword } from '../prompt.js';
import { SELECT_KW, allIds, lastId, previousIds } from '../selectobj.js';
import { t } from '../i18n.js';

/** Tıklamanın gerçek yeri: nesne seçerken nesne yakalama (OSNAP) noktası değil, imlecin altı */
export const rawPoint = (ed, p, ev) => (ev && ed.cursorScreen && ed.r?.toWorld ? ed.r.toWorld(...ed.cursorScreen) : p);

/** Kilitli katmanlar dahil isabet (hitTest kilitlileri atlar; LAYULK / LAYFRZ kilitli katmandaki nesneyi de seçer) */
export function withLocked(doc, fn) {
  if (Object.prototype.hasOwnProperty.call(doc, 'isLocked')) return fn();
  doc.isLocked = () => false; // örnek üzerinde geçici örtme; eşzamanlı bölüm bitince prototip yöntemi geri gelir
  try { return fn(); } finally { delete doc.isLocked; }
}
export function hitAt(ed, p, { locked = false } = {}) {
  const f = () => ed.hitTest(p[0], p[1], ed.tol(8));
  return (locked ? withLocked(ed.doc, f) : f()) ?? null;
}

/** Pencere önizlemesi: soldan sağa pencere (sürekli), sağdan sola kesişen (kesikli) */
function drawWindow(ctx, r, a, c) {
  const [x0, y0] = r.toScreen(a[0], a[1]), [x1, y1] = r.toScreen(c[0], c[1]), crossing = c[0] < a[0];
  ctx.save();
  ctx.setLineDash(crossing ? [5, 4] : []); ctx.strokeStyle = crossing ? '#3cc85a' : '#3c78ff';
  ctx.fillStyle = crossing ? 'rgba(60,200,90,.12)' : 'rgba(60,120,255,.12)';
  ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
  ctx.restore();
}

/**
 * tool üzerinde seçim istemi kurar. o: {title, text, keywords, onKeyword(id), locked, onDone(ids)} — Enter seçimi bitirir.
 * Araç start/preview için tool.pickPreview kullanır (promptTool tanımındaki preview: pickPreview(tool)).
 */
export function pickMany(ed, tool, o) {
  tool.win = null;
  if (!o.locked) { // bütün AutoCAD seçim seçenekleri (ALL, W, C, F, P, L, R …) ortak seçim motorundan: src/selectobj.js
    const had = [...ed.sel];
    prompt(ed, tool, o.text, { title: o.title, keywords: o.keywords, onKeyword: o.onKeyword, inputKind: 'selection', onSelection: (l) => {
      const ids = l.filter((id) => ed.doc.items.has(id));
      ed.sel.clear();
      for (const id of ids) ed.sel.add(id);
      ed.selectionChanged();
      o.onDone(ids);
    } });
    if (had.length) { for (const id of had) ed.sel.add(id); ed.selectionChanged(); } // seçenekten dönüldü: seçilenler kalır
    return;
  }
  const add = (ids, ev) => {
    for (const id of ids) { if (ev?.shiftKey) ed.sel.delete(id); else ed.sel.add(id); }
    ed.selectionChanged();
  };
  const ask = () => prompt(ed, tool, tool.win ? t('Karşı köşeyi belirtin') : o.text, {
    title: o.title, inputKind: 'pick', keywords: tool.win ? [] : o.keywords,
    onKeyword: o.onKeyword,
    onText: (s) => { // kilitli katmandakileri de seçen istem (LAYISO): ALL / Last / Previous / Window / Crossing
      const k = tool.win ? null : matchKeyword(s, SELECT_KW)?.id;
      if (k === 'window' || k === 'crossing' || k === 'box') return true; // pencere boş yere iki tıkla (ya da iki köşe yazılarak) açılır
      if (!['all', 'last', 'previous'].includes(k)) return false;
      const l = withLocked(ed.doc, () => (k === 'last' ? [lastId(ed.doc, { locked: true })] : k === 'previous' ? previousIds(ed) : ed.doc.order.filter((id) => !ed.doc.layers.get(ed.doc.items.get(id)?.e.layer)?.frozen))).filter((id) => id != null);
      if (l.length) add(l); else ed.app.message?.(k === 'previous' ? t('Önceki seçim kümesi yok.') : t('Çizimde seçilebilecek nesne yok.'), true);
      return true;
    },
    onPoint: (p, ev) => {
      const q = rawPoint(ed, p, ev);
      if (tool.win) {
        const a = tool.win, box = [Math.min(a[0], q[0]), Math.min(a[1], q[1]), Math.max(a[0], q[0]), Math.max(a[1], q[1])];
        tool.win = null;
        const f = () => ed.boxSelect(box, q[0] < a[0]);
        add(o.locked ? withLocked(ed.doc, f) : f(), ev); ask(); return;
      }
      const id = hitAt(ed, q, o);
      if (id != null) add([id], ev); else { tool.win = q; ask(); }
    },
    onEnter: () => {
      if (tool.win) { tool.win = null; ask(); return; }
      const ids = [...ed.sel].filter((id) => ed.doc.items.has(id));
      o.onDone(ids);
    },
  });
  ask();
}
export const pickPreview = (get) => (ctx, r, c) => { const w = get()?.win; if (w) drawWindow(ctx, r, w, c); };
