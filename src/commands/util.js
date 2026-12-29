// Ü1.10 — Komut araçlarının ortak yardımcıları (istem seçenekleri, komut içi geri alma, nesne seçme)
// editor.js ile karşılıklı içe aktarma: buradaki işlevler yalnız çalışma anında editor.js'e başvurur.
import { t, tn } from '../i18n.js';
import { undoOwn } from '../undomem.js';
import { prompt } from '../prompt.js';
import { linePath, lenLabel } from '../editor.js';
import { ang, dist } from '../cmdgeom.js';
import { Z_GIVEN } from '../model3d.js';

export const D2R = Math.PI / 180;
/** Yazılan / yakalanan kot (3. bileşen) korunur; Z_GIVEN: geçerli ELEVATION eklenmez (kot 0 yazılmış olsa da) */
export const XY = (p) => { const q = { x: p[0], y: p[1], z: p[2] || 0 }; if (p.length > 2) Z_GIVEN.add(q); return q; };
/** p noktası q'nun kotunda (q'da kot verilmemişse p de kotsuz) */
export const atZ = (p, q) => (q?.length > 2 ? [p[0], p[1], q[2]] : [p[0], p[1]]);
/** Düz polyline'ın kotu ilk noktanınkidir (AutoCAD) */
export const elevOf = (p) => (p?.length > 2 ? { elevation: p[2] } : {});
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
  // op yoksa geri alma kapalıdır (UNDO Denetim: Hiçbiri); komuttan önceki adımsa işlem hiç adım bırakmamıştır: çizime dokunulmaz
  if (m.op && m.op !== ed._cmdUndo?.top && !undoOwn(m.doc, m.op)) return true;
  const ids = m.ids.filter((id) => m.doc.items.has(id));
  if (ids.length) { m.doc.deleteIds(label, ids); return true; }
  msg(ed, m.op ? t('Geri alınamadı: çizimde başka bir değişiklik yapılmış') : undoOwn(m.doc, null), true);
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
/** Yalnız okunan nesne (teğet, bölünecek eğri, alan, ölçüm): kilitli katmandaki de seçilir — kilit yalnız değişikliği engeller (AutoCAD) */
export function refPick(ed, p, types) {
  const f = typeof types === 'function' ? types : types ? (it) => types.includes(it.e.type) : null, tol = ed.tol(8);
  return ed.hitTest(p[0], p[1], tol, f) ?? ed.hitCandidates?.(p[0], p[1], tol, f, true)[0]?.id ?? null;
}

/** Tıklanan yerde yalnız kilitli katmanda uygun nesne varsa nedenini söyler (yoksa false) */
export function saidLocked(ed, p, types) {
  if (!ed.hitCandidates?.(p[0], p[1], ed.tol(8), (it) => types.includes(it.e.type), true).length) return false;
  msg(ed, tn('{n} nesne kilitli katmanda', 1), true);
  return true;
}

/**
 * Araç içindeki "Nesneleri seçin:" istemi — Ü3.2 seçim motoru (src/selectobj.js): tık, pencere, kement, W/C/F/P/L/R/U…
 * Aracın kendi seçenekleri (keywords) motorunkilerden öncedir. preset sonuca her zaman girer; süzgece uymayanlar atılır.
 * opts: {title, text, keywords, onKeyword, filter, preset, onDone(ids)}
 */
export function askObjects(ed, tl, opts) {
  prompt(ed, tl, opts.text || t('Nesneleri seçin'), {
    title: opts.title, inputKind: 'selection', keywords: opts.keywords || [], onKeyword: opts.onKeyword,
    onSelection: (ids) => {
      const ok = ids.filter((id) => !opts.filter || opts.filter(ed.doc.items.get(id)));
      if (ok.length < ids.length) msg(ed, t('{n} nesne uygun türde değil, atlandı', { n: ids.length - ok.length }));
      opts.onDone([...new Set([...(opts.preset || []), ...ok])]);
    },
  });
}
