// Ü3.4 — BLEND (AutoCAD): iki açık eğrinin seçime yakın uçları arasına geçiş spline'ı. Geometri: src/editgeom.js blendSpline
//   Süreklilik = Teğet / İlk nesneyi seçin veya [Süreklilik]: / İkinci nesneyi seçin:
// Süreklilik: Teğet (3. derece) ya da Yumuşak (uçlarda eğrilik de eşit, 5. derece); oturum boyunca hatırlanır.
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { previewEntity, newId } from '../editor.js';
import { BLEND_TYPES, blendSpline, endInfo } from '../editgeom.js';
import { msg, clearSel, showSel, pickType } from './util.js';

export function blendTool(ed) {
  const title = t('GEÇİŞ EĞRİSİ'), smooth = () => ed.app.blendCont === 'smooth';
  let tl;
  /** Tıklanan açık eğri: {id, p} | null (nedeni söylenir) */
  const pick = (p) => {
    const id = pickType(ed, p, BLEND_TYPES);
    if (id == null) { msg(ed, t('Çizgi, yay, elips yayı, spline ya da açık polyline seçin')); return null; }
    if (!endInfo(ed.doc.items.get(id).e, p)) { msg(ed, t('Kapalı nesnenin ucu yoktur; açık bir nesne seçin'), true); return null; }
    return { id, p };
  };
  const solve = (b, props) => { const [e, f] = [tl.first, b].map((x) => ed.doc.items.get(x.id)?.e); return e && f ? blendSpline(e, tl.first.p, f, b.p, { smooth: smooth(), props }) : null; };
  const first = () => prompt(ed, tl, t('İlk nesneyi seçin'), {
    title, inputKind: 'pick', keywords: [KW.continuity], onEnter: () => { clearSel(ed); ed.finishTool(); },
    onKeyword: () => prompt(ed, tl, t('Sürekliliği girin'), {
      title, or: false, inputKind: 'keyword', keywords: [KW.bTangent, KW.smooth], default: smooth() ? 'smooth' : 'tangent',
      onKeyword: (id) => { ed.app.blendCont = id; first(); },
    }),
    onPoint: (p) => { const a = pick(p); if (a) { tl.first = a; showSel(ed, [a.id]); second(); } },
  });
  const second = () => prompt(ed, tl, t('İkinci nesneyi seçin'), {
    title, inputKind: 'pick',
    onPoint: (p) => {
      const b = pick(p), s = b && solve(b, ed.newEntityProps());
      if (!b) return;
      if (!s) { msg(ed, t('Seçilen uçlar çakışık: arada geçiş eğrisi oluşmaz'), true); return; }
      clearSel(ed);
      ed.doc.commit(t('Geçiş eğrisi'), [{ id: newId(), before: null, after: s }]);
      ed.finishTool(t('Geçiş eğrisi eklendi'));
    },
  });
  return promptTool(ed, {
    first: null, cancel() { clearSel(ed); },
    start(tt) { tl = tt; msg(ed, t('Süreklilik = {v}', { v: smooth() ? t('Yumuşak') : t('Teğet') })); first(); },
    preview(ctx, r, c) {
      const id = tl.first && c ? pickType(ed, c, BLEND_TYPES) : null, s = id != null && solve({ id, p: c }, { layer: '0' });
      if (s) previewEntity(ctx, r, ed, s);
    },
  });
}
