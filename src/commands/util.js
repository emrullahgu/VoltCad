// Ü1.10 — Komut araçlarının ortak yardımcıları (istem seçenekleri, komut içi geri alma, nesne seçme)
// editor.js ile karşılıklı içe aktarma: buradaki işlevler yalnız çalışma anında editor.js'e başvurur.
import { t } from '../i18n.js';
import { prompt } from '../prompt.js';
import { linePath, lenLabel } from '../editor.js';
import { ang, dist } from '../cmdgeom.js';

export const D2R = Math.PI / 180;
export const XY = (p) => ({ x: p[0], y: p[1], z: 0 });
export const UP = { x: 0, y: 0, z: 1 };
export const msg = (ed, s, err = false) => ed.app.message?.(s, err);
export const clearSel = (ed) => { ed.sel.clear(); ed.selectionChanged(); };
export const showSel = (ed, ids) => { ed.sel.clear(); for (const id of ids) ed.sel.add(id); ed.selectionChanged(); };
/** Yazılan açıların başvurusu: etkin UCS X ekseni (rad) */
export const ucsA = (ed) => ed.ucs?.a || 0;

/**
 * Mesafe istemi seçenekleri — sayı yazılabilir ya da iki nokta gösterilir (AutoCAD: ilk noktadan sonra
 * "İkinci noktayı belirtin" sorulur, iki nokta arasındaki uzaklık değer olarak opts.onValue'ya gider).
 * İkinci nokta isteminde lastik çizgi ve "@" göreli girdi ilk noktaya göredir.
 */
export function distOpts(ed, tl, opts) {
  return {
    ...opts, inputKind: 'distance', points: true,
    onPoint: (p) => twoPoint(ed, tl, p, opts.title, (q) => {
      const d = dist(p, q);
      if (opts.positive && !(d > 0)) { msg(ed, t('Değer sıfırdan büyük olmalı.'), true); return false; }
      return () => opts.onValue(d);
    }),
  };
}
/** Açı istemi: derece yazılır (UCS'e göre) ya da iki nokta gösterilir. onValue(rad, dünya açısı) */
export function angOpts(ed, tl, opts) {
  return {
    ...opts, inputKind: 'angle', points: true,
    onValue: (d) => opts.onValue(d * D2R + ucsA(ed)),
    onPoint: (p) => twoPoint(ed, tl, p, opts.title, (q) => (dist(p, q) > 0 ? () => opts.onValue(ang(p, q)) : false)),
  };
}
function twoPoint(ed, tl, p, title, done) {
  const prevBase = tl.base, prevPreview = tl.preview;
  tl.base = () => p;
  tl.preview = (ctx, r, c) => { linePath(ctx, r, [p, c]); lenLabel(ctx, r, p, c, ed); };
  prompt(ed, tl, t('İkinci noktayı belirtin'), { title, onPoint: (q) => { const f = done(q); if (!f) return; tl.base = prevBase; tl.preview = prevPreview; f(); } });
}
/** Negatif olmayan değer: geçersizse ileti, istem sürer */
export const nonNeg = (ed, set) => (v) => { if (v < 0) { msg(ed, t('Değer negatif olamaz.'), true); return true; } set(v); return true; };

/** Komut içi geri alma işareti: son belge işlemi (ve eklenen nesneler) */
export function markOp(doc, ids = []) { return { doc, op: doc.undoStack[doc.undoStack.length - 1], ids }; }
/** İşaretli işlemi geri alır: hâlâ en üstteyse belge geri alması, değilse eklenen nesneleri siler. false: yapılamadı */
export function undoMark(ed, m, label) {
  if (m.doc.undoStack[m.doc.undoStack.length - 1] === m.op) { m.doc.undo(); return true; }
  const ids = m.ids.filter((id) => m.doc.items.has(id));
  if (ids.length) { m.doc.deleteIds(label, ids); return true; }
  msg(ed, t('Geri alınamadı: çizimde başka bir değişiklik yapılmış'), true);
  return false;
}
/** Geri al yığını: hist.pop + ileti */
export function undoLast(ed, hist, label) {
  const h = hist.pop();
  if (!h) { msg(ed, t('Geri alınacak işlem yok')); return false; }
  if (!undoMark(ed, h, label)) { hist.length = 0; return false; }
  return true;
}

/** Tıklanan noktadaki nesne kimliği (tür süzgeciyle) */
export const pickType = (ed, p, types) => ed.hitTest(p[0], p[1], ed.tol(8), types ? (it) => types.includes(it.e.type) : null);

/**
 * "Nesneleri seçin:" alt istemi (araç içinde): tıklama ekler, Shift+tık çıkarır, boş alanda iki köşe pencere/kesişen.
 * opts: {title, text, keywords, onKeyword, defaultText, filter, preset, onDone(ids, windows)}
 */
export function askObjects(ed, tl, opts) {
  const ids = new Set(opts.preset || []), windows = [];
  let win = null;
  const prevBase = tl.base, prevPreview = tl.preview;
  tl.base = () => win;
  tl.preview = (ctx, r, c) => { if (win) drawWindow(ctx, r, win, c); };
  const ask = () => prompt(ed, tl, win ? t('Karşı köşeyi belirtin') : opts.text || t('Nesneleri seçin'), {
    title: opts.title, inputKind: win ? 'point' : 'pick', ...(win ? {} : { keywords: opts.keywords, defaultText: opts.defaultText }),
    onPoint: pick,
    onKeyword: (id, kw) => { restore(); opts.onKeyword(id, kw, [...ids]); },
    onEnter: () => { if (win) { win = null; ask(); return; } restore(); opts.onDone([...ids], windows); },
  });
  function restore() { tl.base = prevBase; tl.preview = prevPreview; }
  function pick(p, ev) {
    if (win) {
      const a = win, cross = p[0] < a[0], box = [Math.min(a[0], p[0]), Math.min(a[1], p[1]), Math.max(a[0], p[0]), Math.max(a[1], p[1])];
      win = null;
      const hit = ed.boxSelect(box, cross).filter((id) => !opts.filter || opts.filter(ed.doc.items.get(id)));
      if (cross && hit.length) windows.push(box);
      hit.forEach((id) => ids.add(id));
      msg(ed, t('{n} bulundu, toplam {k}', { n: hit.length, k: ids.size }));
    } else {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), opts.filter || null);
      if (id == null) { win = p; ask(); return; }
      if (ev?.shiftKey) ids.delete(id); else ids.add(id);
      msg(ed, t('{n} bulundu, toplam {k}', { n: 1, k: ids.size }));
    }
    showSel(ed, ids);
    ask();
  }
  if (ids.size) showSel(ed, ids);
  ask();
}
export function drawWindow(ctx, r, a, c) {
  const crossing = c[0] < a[0];
  ctx.save(); ctx.strokeStyle = crossing ? '#3cc85a' : '#3c78ff'; if (crossing) ctx.setLineDash([5, 4]);
  linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]);
  ctx.restore();
}
