// SPLINEDIT (SPE) — AutoCAD istem sırasıyla:
//   Spline seçin: → [Kapat|Aç / Birleştir / Uydurma verisi / Köşe düzenle / Polyline'a dönüştür / Ters çevir / Geri al / Çıkış]
//   Uydurma verisi: [Ekle/siL/Taşı/Boşalt/teĞetler/çıKış] · Köşe: [Ekle/siL/Taşı/Ağırlık/çıkış]
// Geometri: src/splinefit.js, src/grips.js (tutamaçlarla aynı işlemler). Belge: docs/features/komut-denetimi.md
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { linePath, previewEntity } from '../editor.js';
import { dist, cvSpline, fitParams, fitSpline, toPolyline } from '../cmdgeom.js';
import { reverseEntity } from '../modify2.js';
import { joinCurves, JOIN_TYPES } from '../joincurves.js';
import { fitDefined, fitTwin } from '../splinefit.js';
import { applyGripOption, stretchByGrips } from '../grips.js';
import { curveOf, insertKnot, nearestParam, nurbsOf } from '../curves.js';
import { angOpts, askObjects, markOp, msg, pickType, undoLast } from './util.js';

const clone = (o) => structuredClone(o);
export const SE = {
  close: { key: 'Close', tr: 'Kapat' }, open: { key: 'Open', tr: 'Aç' }, join: { key: 'Join', tr: 'Birleştir' }, fit: { key: 'Fit', en: 'Fit data', tr: 'uydurma Verisi' }, edit: { key: 'Edit', en: 'Edit vertex', tr: 'köşe düZenle' },
  poly: { key: 'Polyline', en: 'convert to Polyline', tr: 'Polyline’a dönüştür', id: 'poly' }, reverse: { key: 'Reverse', tr: 'terS çevir' }, undo: { key: 'Undo', tr: 'Geri al' }, exit: { key: 'eXit', tr: 'çıkış', id: 'exit' },
  add: { key: 'Add', tr: 'Ekle' }, del: { key: 'Delete', tr: 'siL', id: 'del' }, move: { key: 'Move', tr: 'Taşı' }, purge: { key: 'Purge', tr: 'Boşalt' }, tangents: { key: 'Tangents', tr: 'teĞetler' }, weight: { key: 'Weight', tr: 'ağıRlık' }, tMove: { key: 'Move', tr: 'taŞı' },
};
export const SE_SETS = [[SE.close, SE.join, SE.fit, SE.edit, SE.poly, SE.reverse, SE.undo, SE.exit], [SE.open, SE.join, SE.fit, SE.edit, SE.poly, SE.reverse, SE.undo, SE.exit],
  [SE.add, SE.del, SE.tMove, SE.purge, SE.tangents, SE.exit], [SE.add, SE.del, SE.move, SE.weight, SE.exit]];

const XY = (p) => [p.x, p.y];
const closed = (e) => (e.flag & 1) === 1;
const flatZ = (e) => { const z = e.controlPoints?.[0]?.z || e.fitPoints?.[0]?.z || 0; return [...(e.controlPoints || []), ...(e.fitPoints || [])].every((p) => Math.abs((p.z || 0) - z) < 1e-9) ? z : null; };
const rational = (e) => !!e.weights?.length && e.weights.some((w) => Math.abs(w - e.weights[0]) > 1e-12);
/** Uydurma noktaları; kapalı eğride sondaki yinelenen nokta atılır */
const fitPts = (e) => { const f = e.fitPoints.map(XY); if (fitTwin(e)) f.pop(); return f; };
/** Eldeki eğrinin düğüm aralığı kuralı (SPLKNOTS: 0 kiriş, 1 merkezcil, 2 eşit); tanınmazsa kiriş */
function knotRule(e, f) {
  const P = closed(e) && f.length > 2 ? [...f, f[0]] : f, U = e.knots || [];
  if (U.length !== P.length + 6 || P.length < 3) return 0;
  const u = U.slice(3, 3 + P.length), L = u.at(-1) - u[0];
  for (const k of [0, 1, 2]) { const q = fitParams(P, k); if (q.every((v, i) => Math.abs(v / q.at(-1) - (u[i] - u[0]) / L) < 1e-6)) return k; }
  return 0;
}
/** Yeni eğri tanımını nesneye yazar (Z sabit; uydurma noktaları verilmezse silinir) */
function put(e, g, z, fit = null, isClosed = closed(e)) {
  const n = clone(e);
  n.controlPoints = g.controlPoints.map((p) => ({ x: p.x, y: p.y, z })); n.knots = g.knots; n.degree = g.degree; n.weights = g.weights || [];
  n.fitPoints = fit ? fit.map((p) => ({ x: p[0], y: p[1], z })) : [];
  n.flag = ((n.flag || 0) & ~(1 | 2 | 4)) | 8 | (isClosed ? 1 : 0) | (n.weights.length ? 4 : 0);
  if ('numberOfFitPoints' in n) n.numberOfFitPoints = n.fitPoints.length;
  if ('numberOfControlPoints' in n) n.numberOfControlPoints = n.controlPoints.length;
  if ('numberOfKnots' in n) n.numberOfKnots = n.knots.length;
  return n;
}
/**
 * Kapat / Aç. Uydurma tanımlı eğri uydurma noktalarından, öteki denetim noktalarından yeniden kurulur (kapalı: periyodik, dikişte sürekli).
 * Dönüş: yeni nesne | null (3B, ağırlıklı ya da yetersiz nokta)
 */
export function setSplineClosed(e, on) {
  const z = flatZ(e);
  if (z == null || closed(e) === on) return null;
  if (fitDefined(e)) {
    const f = fitPts(e), knots = knotRule(e, f);
    if (on && f.length > 2 && dist(f[0], f.at(-1)) < 1e-9) f.pop();
    if (f.length < (on ? 3 : 2)) return null;
    const g = fitSpline(f, { closed: on, knots }); return g && put(e, g, z, f, on);
  }
  if (rational(e)) return null;
  const c = e.controlPoints.map(XY), d = e.degree || 3;
  if (!on) {
    const wrap = c.length > 2 * d && c.slice(0, d).every((p, i) => dist(p, c[c.length - d + i]) < 1e-9);
    if (wrap) return put(e, cvSpline(c.slice(0, -d), d, false), z, null, false);
    const n = clone(e); n.flag &= ~(1 | 2); return n; // uçları çakışan sıkıştırılmış eğri: biçim değişmez, yalnız bayrak
  }
  if (dist(c[0], c.at(-1)) < 1e-9) c.pop();
  return c.length < 3 ? null : put(e, cvSpline(c, d, true), z, null, true);
}
/** Uç teğetleri (birim vektör; null: doğal uç) ile uydurma eğrisini yeniden kurar */
export function setSplineTangents(e, t0, t1) {
  const z = flatZ(e); if (z == null || closed(e) || !fitDefined(e)) return null;
  const f = fitPts(e), g = fitSpline(f, { t0, t1, knots: knotRule(e, f) }); return g && put(e, g, z, f);
}
/** Eğri üzerindeki noktaya denetim noktası ekler (Boehm düğüm ekleme): biçim değişmez */
export function addSplineCv(e, p) {
  const C = curveOf(e), N = nurbsOf(e), z = flatZ(e); if (!C || !N || z == null) return null;
  const u = nearestParam(C, p[0], p[1]).t, lo = N.knots[N.deg], hi = N.knots[N.ctrl.length], eps = 1e-9 * (hi - lo);
  if (!(u > lo + eps && u < hi - eps) || N.knots.filter((x) => Math.abs(x - u) <= eps).length >= N.deg) return null;
  // periyodik eğride eklenen düğüm sarmalı bozardı: sıkıştırılmış eğride güvenlidir
  if (closed(e) && Math.abs(N.knots[0] - lo) > eps) return null;
  const [H, K] = insertKnot(N.ctrl.map((q, i) => [q.x * N.w[i], q.y * N.w[i], N.w[i]]), [...N.knots], N.deg, u), w = H.map((h) => h[2]);
  return put(e, { controlPoints: H.map((h) => ({ x: h[0] / h[2], y: h[1] / h[2] })), knots: K, degree: N.deg, weights: w.some((x) => Math.abs(x - 1) > 1e-12) ? w : [] }, z);
}

export function splineditTool(ed) {
  const title = 'SPLINEDIT', hist = [];
  let tl, id = null, show = null, line = null;
  const E = () => ed.doc.items.get(id)?.e;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const near = (list, p) => { let b = 0; list.forEach((q, i) => { if (dist(XY(q), p) < dist(XY(list[b]), p)) b = i; }); return b; };
  /** fn(kopya) → yeni nesne | true (yerinde değişti) | null/false */
  function change(label, fn, fail = t('Bu spline için uygulanamadı')) {
    const b = E(); if (!b) return false;
    const c = clone(b), r = fn(c), after = r === true ? c : r;
    if (!after) { msg(ed, fail, true); return false; }
    if (after.handle == null && b.handle != null) after.handle = b.handle;
    ed.doc.commit(label, [{ id, before: clone(b), after }]); hist.push(markOp(ed.doc)); return true;
  }
  const gone = () => { if (E()?.type === 'SPLINE') return false; ed.finishTool(t('Spline artık çizimde yok')); return true; };
  function options() {
    show = null; line = null;
    if (gone()) return;
    ask(t('Bir seçenek girin'), { or: false, inputKind: 'keyword', keywords: SE_SETS[closed(E()) ? 1 : 0], default: 'exit', onKeyword: (k) => {
      if (k === 'exit') { ed.finishTool(); return; }
      if (gone()) return;
      if (k === 'close' || k === 'open') change(k === 'close' ? t('Spline kapat') : t('Spline aç'), (e) => setSplineClosed(e, k === 'close'), t('3B, ağırlıklı ya da üçten az noktalı spline kapatılıp açılamaz'));
      else if (k === 'reverse') change(t('Ters çevir'), reverseEntity);
      else if (k === 'undo') undoLast(ed, hist, t('Geri al'));
      else if (k === 'join') { join(); return; } else if (k === 'fit') { fitMenu(); return; } else if (k === 'edit') { cvMenu(); return; } else if (k === 'poly') { poly(); return; }
      options();
    } });
  }
  const join = () => askObjects(ed, tl, { title, text: t('Birleştirilecek açık eğrileri seçin'), filter: (it) => JOIN_TYPES.includes(it.e.type), onDone: (l) => {
    if (gone()) return;
    const all = [id, ...l.filter((x) => x !== id && ed.doc.items.has(x))], ent = all.map((x) => ed.doc.items.get(x).e), r = all.length > 1 ? joinCurves(ent) : null;
    ed.sel.clear(); ed.selectionChanged();
    if (!r || r.entity.type !== 'SPLINE' || !r.used.includes(0)) msg(ed, t('Spline ile uç uca gelen açık eğri yok'), true);
    else {
      const b = E(), after = r.entity; if (b.handle != null) after.handle = b.handle;
      ed.doc.commit(t('Birleştir'), [{ id, before: clone(b), after }, ...r.used.filter((k) => k).map((k) => ({ id: all[k], before: clone(ent[k]), after: null }))]);
      hist.push(markOp(ed.doc)); msg(ed, tn('{n} nesne spline’a eklendi', r.used.length - 1));
    }
    options();
  } });
  const poly = () => ask(t('Duyarlığı girin'), { inputKind: 'int', default: 10, onValue: (v) => {
    if (!(v >= 0 && v <= 99)) { msg(ed, t('Duyarlık 0 ile 99 arasında olmalı'), true); return true; }
    if (change(t('Polyline\'a dönüştür'), (e) => toPolyline(e, v))) ed.finishTool(t('Spline polyline’a dönüştürüldü')); else options();
    return true;
  } });
  /** Nokta gösterilerek yapılan yinelenen işlem: Enter alt menüye döner */
  const pickLoop = (text, back, fn) => { const loop = () => { if (!gone()) ask(text, { onEnter: back, onPoint: (p) => { if (!gone()) fn(p, loop); } }); }; loop(); };
  const movePt = (kind, list, back) => pickLoop(t('Taşınacak noktayı gösterin'), back, (p, loop) => {
    const i = near(list(), p), a = XY(list()[i]); line = a;
    ask(t('Noktanın yeni yerini belirtin'), { onEnter: () => { line = null; loop(); }, onPoint: (q) => { line = null; if (!gone()) change(t('Spline noktası taşı'), (e) => stretchByGrips(e, [{ k: kind + i, x: a[0], y: a[1] }], q[0] - a[0], q[1] - a[1])); loop(); } });
  });
  function fitMenu() {
    if (gone()) return;
    line = null;
    if (!fitDefined(E())) { msg(ed, t('Bu spline uydurma noktalarıyla tanımlı değil; Köşe düzenle seçeneğini kullanın'), true); options(); return; }
    show = 'fitPoints';
    const list = () => E().fitPoints;
    ask(t('Uydurma verisi seçeneğini girin'), { or: false, inputKind: 'keyword', keywords: SE_SETS[2], default: 'exit', onKeyword: (k) => {
      if (k === 'exit') { options(); return; }
      if (gone()) return;
      if (k === 'add') pickLoop(t('Arkasına nokta eklenecek uydurma noktasını gösterin'), fitMenu, (p, loop) => {
        const i = near(list(), p); line = XY(list()[i]);
        ask(t('Yeni uydurma noktasını belirtin'), { onEnter: () => { line = null; loop(); }, onPoint: (q) => { line = null; if (!gone()) change(t('Uydurma noktası ekle'), (e) => applyGripOption(e, 'f' + i, 'addfit', q)); loop(); } });
      });
      else if (k === 'del') pickLoop(t('Silinecek uydurma noktasını gösterin'), fitMenu, (p, loop) => { change(t('Uydurma noktası sil'), (e) => applyGripOption(e, 'f' + near(e.fitPoints, p), 'remfit'), t('En az 2 uydurma noktası kalmalı')); loop(); });
      else if (k === 'move') movePt('f', list, fitMenu);
      else if (k === 'purge') { change(t('Uydurma verisini boşalt'), (e) => { if (!(e.controlPoints?.length > 1)) return null; e.fitPoints = []; if ('numberOfFitPoints' in e) e.numberOfFitPoints = 0; return true; }); options(); }
      else tangents();
    } });
  }
  function tangents() {
    if (closed(E())) { msg(ed, t('Kapalı spline’ın uç teğeti yoktur'), true); fitMenu(); return; }
    // yön, eğrinin gidiş yönündedir; Enter: o uç doğal (serbest) kalır
    const one = (text, next) => ask(text, { ...angOpts(ed, tl, { title, onValue: (a) => { next([Math.cos(a), Math.sin(a)]); return true; } }), defaultText: t('doğal'), onEnter: () => next(null) });
    one(t('Başlangıç teğetini belirtin'), (a) => one(t('Bitiş teğetini belirtin'), (b) => { if (gone()) return; change(t('Spline teğetleri'), (e) => setSplineTangents(e, a, b)); fitMenu(); }));
  }
  function cvMenu() {
    if (gone()) return;
    line = null; show = 'controlPoints';
    const list = () => E().controlPoints;
    if (!(list()?.length > 1)) { msg(ed, t('Bu spline’ın denetim noktası yok; Uydurma verisi seçeneğini kullanın'), true); options(); return; }
    ask(t('Köşe düzenleme seçeneğini girin'), { or: false, inputKind: 'keyword', keywords: SE_SETS[3], default: 'exit', onKeyword: (k) => {
      if (k === 'exit') { options(); return; }
      if (gone()) return;
      if (k === 'add') pickLoop(t('Denetim noktası eklenecek yeri eğri üzerinde gösterin'), cvMenu, (p, loop) => { change(t('Denetim noktası ekle'), (e) => addSplineCv(e, p)); loop(); });
      else if (k === 'del') pickLoop(t('Silinecek denetim noktasını gösterin'), cvMenu, (p, loop) => { change(t('Denetim noktası sil'), (e) => applyGripOption(e, 'c' + near(e.controlPoints, p), 'remcv'), t('Bu denetim noktası silinemez')); loop(); });
      else if (k === 'move') movePt('c', list, cvMenu);
      else pickLoop(t('Ağırlığı değişecek denetim noktasını gösterin'), cvMenu, (p, loop) => {
        const i = near(list(), p);
        ask(t('Yeni ağırlığı girin'), { inputKind: 'real', positive: true, default: E().weights?.[i] ?? 1, onValue: (w) => { if (gone()) return true; change(t('Denetim noktası ağırlığı'), (e) => setSplineWeight(e, i, w), t('Kapalı (periyodik) spline’da ağırlık değiştirilemez')); loop(); return true; } });
      });
    } });
  }
  return promptTool(ed, {
    base: () => line,
    start(tt) {
      tl = tt;
      const go = (x) => { id = x; ed.sel.clear(); ed.selectionChanged(); options(); };
      const pre = [...ed.sel].filter((x) => ed.doc.items.get(x)?.e.type === 'SPLINE');
      if (pre.length === 1) { go(pre[0]); return; }
      ask(t('Spline seçin'), { inputKind: 'pick', onEnter: () => ed.finishTool(), onPoint: (p) => { const x = pickType(ed, p, ['SPLINE']); if (x == null) msg(ed, t('Bir spline seçin'), true); else go(x); } });
    },
    preview(ctx, r, c) {
      const e = E(); if (!e) return;
      previewEntity(ctx, r, ed, e);
      if (line) linePath(ctx, r, [line, c]);
      if (show) for (const q of e[show] || []) { const [x, y] = r.toScreen(q.x, q.y); ctx.strokeRect(x - 4, y - 4, 8, 8); }
    },
  });
}
/** i. denetim noktasının ağırlığı; periyodik kapalı eğride null */
export function setSplineWeight(e, i, w) {
  const n = e.controlPoints.length; if (closed(e) || !(w > 0) || !(i >= 0 && i < n)) return null;
  const x = clone(e), W = x.weights?.length === n ? [...x.weights] : Array(n).fill(1); W[i] = w;
  x.weights = W.some((v) => v !== 1) ? W : []; x.flag = ((x.flag || 0) & ~4) | (x.weights.length ? 4 : 0); x.fitPoints = [];
  if ('numberOfFitPoints' in x) x.numberOfFitPoints = 0;
  return x;
}
