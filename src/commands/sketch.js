// SKETCH (serbest çizim) ve SOLID (2B dolu dörtgen / üçgen) — AutoCAD istem sırasıyla. Belge: docs/features/komut-denetimi.md
import { t, tn, tc } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { linePath, previewEntity, fmt } from '../editor.js';
import { gv, sv } from '../cmdvars.js';
import { dist, fitSpline, fitWithTolerance } from '../cmdgeom.js';
import { distOpts, msg, XY, atZ } from './util.js';

export const SK = {
  type: { key: 'Type', tr: 'tÜr' }, increment: { key: 'Increment', tr: 'Artım' }, tolerance: { key: 'toLerance', tr: 'tolerans', id: 'tolerance' },
  line: { key: 'Line', tr: 'Çizgi' }, polyline: { key: 'Polyline', tr: 'pOlyline' }, spline: { key: 'Spline', tr: 'sPLine' },
};
export const SK_SETS = [[SK.type, SK.increment, SK.tolerance], [SK.line, SK.polyline, SK.spline]];

/** Bir kalem hareketinin noktaları → nesneler (SKPOLY 0 çizgi, 1 polyline, 2 spline) */
export function sketchEntities(pts, skpoly, props, tol = 0.5) {
  if (pts.length < 2) return [];
  if (skpoly === 0) return pts.slice(1).map((q, i) => ({ type: 'LINE', ...props, startPoint: XY(pts[i]), endPoint: XY(q) }));
  if (skpoly === 2 && pts.length > 2) {
    const s = fitSpline(pts.length > 80 ? pts : fitWithTolerance(pts, Math.max(0, tol))); // uzun hareket: her noktadan geçer (tolerans araması karesel)
    if (s) return [{ type: 'SPLINE', ...props, flag: 8, ...s, fitPoints: [], numberOfFitPoints: 0 }];
  }
  const closed = pts.length > 3 && dist(pts[0], pts[pts.length - 1]) < 1e-9;
  return [{ type: 'LWPOLYLINE', ...props, flag: closed ? 1 : 0, constantWidth: 0, vertices: (closed ? pts.slice(0, -1) : pts).map((q) => ({ x: q[0], y: q[1], bulge: 0 })) }];
}

export function sketchTool(ed) {
  const title = t('SERBEST ÇİZİM'), TYPES = ['line', 'polyline', 'spline'], names = () => [t('Çizgi'), t('Polyline'), t('Spline')];
  const S = { strokes: [], cur: null };
  let tl;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  function main() {
    if (S.cur) { ask(t('Kalem aşağıda: imleci götürün, kaldırmak için tıklayın'), { defaultText: t('Enter: kaydet'), onPoint: up, onEnter: save }); return; }
    if (S.strokes.length) { ask(t('Kalemi indirmek için tıklayın'), { defaultText: t('Enter: kaydet'), onPoint: down, onEnter: save }); return; }
    msg(ed, t('Tür = {a}   Artım = {b}   Tolerans = {c}', { a: names()[gv(ed, 'SKPOLY')], b: fmt(gv(ed, 'SKETCHINC')), c: fmt(gv(ed, 'SKTOLERANCE')) }));
    ask(t('Serbest çizime başlamak için tıklayın'), {
      keywords: SK_SETS[0], onPoint: down, onEnter: () => ed.finishTool(),
      onKeyword: (id) => {
        if (id === 'type') { ask(t('Serbest çizim türünü seçin'), { inputKind: 'keyword', keywords: SK_SETS[1], default: TYPES[gv(ed, 'SKPOLY')], onKeyword: (k) => { sv(ed, 'SKPOLY', TYPES.indexOf(k)); main(); } }); return; }
        const inc = id === 'increment', n = inc ? 'SKETCHINC' : 'SKTOLERANCE';
        ask(inc ? t('Artımı belirtin') : t('Spline uydurma toleransını belirtin'), distOpts(ed, tl, { title, positive: inc, default: gv(ed, n), onValue: (v) => { if (v < 0) { msg(ed, t('Değer negatif olamaz.'), true); return true; } sv(ed, n, v); main(); return true; } }));
      },
    });
  }
  const down = (p) => { S.cur = [[p[0], p[1]]]; S.strokes.push(S.cur); main(); };
  const up = (p) => { if (dist(S.cur.at(-1), p) > 0) S.cur.push([p[0], p[1]]); S.cur = null; main(); };
  function save() {
    const kind = gv(ed, 'SKPOLY'), out = S.strokes.flatMap((s) => sketchEntities(s, kind, ed.newEntityProps(), gv(ed, 'SKTOLERANCE')));
    if (out.length) ed.doc.addEntities(t('Serbest çizim'), out);
    ed.finishTool(out.length ? tn('{n} nesne kaydedildi', out.length) : t('Serbest çizim boş; nesne eklenmedi'));
  }
  return promptTool(ed, {
    start(tt) { tl = tt; main(); },
    /** Kalem aşağıdayken imleç artımdan uzaklaştıkça nokta alınır */
    onHover(p) { if (S.cur && dist(S.cur.at(-1), p) >= gv(ed, 'SKETCHINC')) S.cur.push([p[0], p[1]]); },
    preview(ctx, r, c) { for (const s of S.strokes) if (s.length > 1) linePath(ctx, r, s); if (S.cur) linePath(ctx, r, [S.cur.at(-1), c]); },
  });
}

/** SOLID: 1., 2., 3., 4. nokta (3-4 çapraz sıradadır), sonra 3. ve 4. nokta sürer. 4. noktada Enter: üçgen */
export function solidTool(ed) {
  const title = t('DOLU ALAN');
  let tl, a, b, c = null;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const ent = (p, q) => ({ type: 'SOLID', ...ed.newEntityProps(), corner1: XY(a), corner2: XY(atZ(b, a)), corner3: XY(atZ(p, a)), corner4: XY(atZ(q, a)) }); // düzlemsel: kot ilk köşenin
  const third = () => { c = null; ask(t('Üçüncü noktayı belirtin'), { onPoint: (p) => { c = p; fourth(); }, onEnter: () => ed.finishTool() }); };
  const fourth = () => ask(t('Dördüncü noktayı belirtin'), {
    defaultText: tc('komut', 'çıkış'),
    onPoint: (p) => { ed.doc.addEntities(t('Dolu alan'), [ent(c, p)]); a = c; b = p; third(); },
    onEnter: () => { ed.doc.addEntities(t('Dolu alan'), [ent(c, c)]); ed.finishTool(); },
  });
  return promptTool(ed, {
    snapZ: 1, base: () => c || b || a,
    start(tt) { tl = tt; ask(t('İlk noktayı belirtin'), { onPoint: (p) => { a = p; ask(t('İkinci noktayı belirtin'), { onPoint: (q) => { b = q; third(); } }); } }); },
    preview(ctx, r, q) { if (b) previewEntity(ctx, r, ed, c ? ent(c, q) : ent(q, q)); else if (a) linePath(ctx, r, [a, q]); },
  });
}
