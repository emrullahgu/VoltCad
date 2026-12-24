// SPLINEDIT (AutoCAD istem sırası). Geometri: src/splineedit.js · Belge: docs/features/duzenleme-secenekleri.md
// SPDX-License-Identifier: GPL-3.0-or-later
//   Select spline:
//   Enter an option [Close(Open)/Join/Fit data/Edit vertex/convert to Polyline/Reverse/Undo/eXit] <eXit>:
//   Uydurma verisi: [Add/Close(Open)/Delete/Move/Purge/Tangents/eXit] <eXit>:
//   Köşe düzenle:   [Add/Delete/Elevate order/Move/Weight/eXit] <eXit>:
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { gv } from '../cmdvars.js';
import { linePath } from '../editor.js';
import { joinCurves } from '../joincurves.js';
import { reverseEntity } from '../modify2.js';
import { polyToSpline, toPolyline } from '../cmdgeom.js';
import { isClosed, hasFit, closeSpline, openSpline, purgeFit, cvForm, setTangents, addCv, elevateSpline, setWeight, editPoints, movePoint, deletePoint, addFit } from '../splineedit.js';
import { msg, clearSel, showSel, angOpts, undoLast, markOp, pickType, askObjects } from './util.js';

const clone = (o) => structuredClone(o);
const POLY = ['LWPOLYLINE', 'POLYLINE2D'];
const JOINABLE = ['LINE', 'ARC', ...POLY, 'ELLIPSE', 'SPLINE'];

export function splineditTool(ed) {
  const title = 'SPLINEDIT', hist = [];
  let tl, id = null;
  const E = () => ed.doc.items.get(id)?.e;
  const ask = (text, opts) => prompt(ed, tl, text, { title, ...opts });
  const finish = () => { clearSel(ed); ed.finishTool(); };
  const bad = (text) => msg(ed, text || t('Bu işlem bu spline’da yapılamaz'), true);
  function commit(label, after, more = []) {
    const b = E();
    if (b.handle != null && after.type === b.type) after.handle = b.handle;
    ed.doc.commit(label, [{ id, before: clone(b), after }, ...more]);
    hist.push(markOp(ed.doc)); showSel(ed, [id]);
  }
  /** fn(e) → yeni varlık | null; next: sonraki istem */
  function change(label, fn, next, err) { const b = E(), a = b && fn(b); if (a) commit(label, a); else bad(err); next(); }

  const select = () => ask(t('Spline seçin'), { inputKind: 'pick', onEnter: finish, onPoint: (p) => {
    const k = pickType(ed, p, ['SPLINE', ...POLY]);
    if (k == null || !take(k)) msg(ed, t('Spline ya da PEDIT Spline ile uydurulmuş polyline seçin'), true);
  } });
  /** Spline uydurulmuş polyline AutoCAD'deki gibi spline'a çevrilir */
  function take(k) {
    const e = ed.doc.items.get(k).e;
    if (POLY.includes(e.type)) {
      const s = polyToSpline(e, gv(ed, 'SPLINETYPE'));
      if (!s) return false;
      id = k; commit(t('Spline’a dönüştür'), s);
    }
    id = k; showSel(ed, [k]); options();
    return true;
  }
  const alive = () => { if (E()?.type === 'SPLINE') return true; id = null; tl.pt = null; clearSel(ed); select(); return false; };

  function options() {
    tl.pt = null; tl.from = null;
    if (!alive()) return;
    const e = E();
    ask(t('Bir seçenek girin'), {
      or: false, onEnter: finish, inputKind: 'keyword', default: 'exit', onKeyword: option,
      keywords: [isClosed(e) ? KW.open : KW.close, KW.join, hasFit(e) ? KW.seFit : null, KW.seVertex, KW.sePoly, KW.reverse, KW.undo, KW.aExit].filter(Boolean),
    });
  }
  function option(k) {
    if (!alive()) return;
    if (k === 'exit') finish();
    else if (k === 'close') change(t('SPLINEDIT Kapat'), closeSpline, options);
    else if (k === 'open') change(t('SPLINEDIT Aç'), openSpline, options);
    else if (k === 'join') join();
    else if (k === 'fit') fitData();
    else if (k === 'edit') { const e = E(); if (cvForm(e)) vertex(); else { bad(); options(); } }
    else if (k === 'polyline') ask(t('Duyarlığı girin'), { inputKind: 'int', default: 10, onValue: (v) => {
      if (!(v >= 0 && v <= 99)) { msg(ed, t('Duyarlık 0 ile 99 arasında olmalı'), true); return true; }
      const a = toPolyline(E(), v); if (!a) { bad(); options(); return true; }
      commit(t('Polyline\'a dönüştür'), a); finish(); return true;
    } });
    else if (k === 'reverse') change(t('SPLINEDIT Ters çevir'), reverseEntity, options);
    else if (k === 'undo') { undoLast(ed, hist, t('Geri al')); if (E()) showSel(ed, [id]); options(); }
  }
  function join() {
    if (isClosed(E())) { bad(t('Kapalı spline birleştirilemez')); options(); return; }
    askObjects(ed, tl, { title, text: t('Birleştirilecek nesneleri seçin'), filter: (it) => JOINABLE.includes(it.e.type), onDone: (list) => {
      if (!alive()) return;
      const all = [id, ...list.filter((k) => k !== id)], ents = all.map((k) => ed.doc.items.get(k).e);
      const r = all.length > 1 ? joinCurves(ents, Math.max(1e-6, ed.tol(1) * 1e-3)) : null;
      if (!r || r.used.length < 2 || !r.used.includes(0) || r.entity.type !== 'SPLINE') { bad(t('Spline ile uç uca gelen nesne yok')); showSel(ed, [id]); options(); return; }
      commit(t('SPLINEDIT birleştir'), r.entity, r.used.filter((k) => k > 0).map((k) => ({ id: all[k], before: clone(ents[k]), after: null })));
      msg(ed, tn('{n} nesne spline’a eklendi', '{n} nesne spline’a eklendi', r.used.length - 1));
      options();
    } });
  }

  // ---------------------------------------------------------------- noktalar
  const pts = () => editPoints(E(), tl.pt.fit);
  const nearest = (p) => { let b = 0, d = Infinity; pts().forEach((q, i) => { const k = Math.hypot(q.x - p[0], q.y - p[1]); if (k < d) { d = k; b = i; } }); return b; };
  const pickPoint = (text, back, fn) => ask(text, { onEnter: back, onPoint: (p) => { if (alive()) fn(nearest(p)); } });
  /** Nokta gezme: [Next/Previous/Select point/eXit] <N>; extra: değer / nokta işleyicisi */
  function walk(text, back, extra, def = 'next') {
    if (!alive()) return;
    const again = (d = def) => walk(text, back, extra, d), P = pts();
    tl.pt.i = Math.min(tl.pt.i, P.length - 1);
    const q = P[tl.pt.i]; tl.from = extra.onPoint ? [q.x, q.y] : null;
    ask(typeof text === 'function' ? text() : text, {
      keywords: [KW.next, KW.previous, KW.sePick, KW.aExit], default: def, ...extra.opts,
      ...(extra.onPoint ? { onPoint: (p) => { if (alive()) { extra.onPoint(p, tl.pt.i); again(); } } } : {}),
      ...(extra.onValue ? { onValue: (v) => { if (alive()) { extra.onValue(v, tl.pt.i); again(); } return true; } } : {}),
      onKeyword: (k) => {
        if (k === 'exit') { tl.from = null; back(); }
        else if (k === 'select') pickPoint(t('Noktayı seçin'), again, (i) => { tl.pt.i = i; again(); });
        else { const n = P.length; tl.pt.i = (tl.pt.i + (k === 'next' ? 1 : n - 1)) % n; ed.r.requestOverlay?.(); again(k); }
      },
    });
  }
  const mover = (back) => walk(t('Yeni yeri belirtin'), back, { onPoint: (p, i) => change(t('SPLINEDIT Nokta taşı'), (e) => movePoint(e, tl.pt.fit, i, p[0], p[1]), () => {}) });
  const remover = (back) => pickPoint(t('Silinecek noktayı seçin'), back, (i) => change(t('SPLINEDIT Nokta sil'), (e) => deletePoint(e, tl.pt.fit, i), () => { if (alive()) remover(back); }, t('Bu nokta silinemez: eğri için yeterli nokta kalmaz')));

  function fitData() {
    tl.from = null;
    if (!alive()) return;
    const e = E();
    if (!hasFit(e)) { options(); return; }
    tl.pt = { fit: true, i: tl.pt?.fit ? tl.pt.i : 0 };
    ask(t('Uydurma verisi seçeneğini girin'), {
      or: false, onEnter: options, inputKind: 'keyword', default: 'exit',
      keywords: [KW.seAdd, isClosed(e) ? KW.seOpen : KW.close, KW.seDelete, KW.move, KW.sePurge, isClosed(e) ? null : KW.seTangents, KW.aExit].filter(Boolean),
      onKeyword: (k) => {
        if (!alive()) return;
        if (k === 'exit') options();
        else if (k === 'close') change(t('SPLINEDIT Kapat'), closeSpline, fitData);
        else if (k === 'open') change(t('SPLINEDIT Aç'), openSpline, fitData);
        else if (k === 'move') mover(fitData);
        else if (k === 'delete') remover(fitData);
        else if (k === 'purge') change(t('SPLINEDIT Uydurma verisini temizle'), purgeFit, options);
        else if (k === 'add') pickPoint(t('Var olan uydurma noktasını seçin'), fitData, (i) => { tl.pt.i = i; adder(); });
        else tangents();
      },
    });
  }
  function adder() {
    const q = pts()[tl.pt.i]; tl.from = [q.x, q.y];
    ask(t('Eklenecek yeni uydurma noktasını belirtin'), { onEnter: fitData, onPoint: (p) => {
      if (!alive()) return;
      const n = pts().length;
      change(t('SPLINEDIT Uydurma noktası ekle'), (e) => addFit(e, tl.pt.i, p[0], p[1]), () => { if (alive()) { if (pts().length > n) tl.pt.i++; adder(); } });
    } });
  }
  function tangents() {
    const dir = (a) => [Math.cos(a), Math.sin(a)], P = E().fitPoints, end = (text, i, done) => { tl.from = [P[i].x, P[i].y]; ask(text, { ...angOpts(ed, tl, { title, onValue: (a) => { done(dir(a)); return true; } }), onEnter: () => done(null) }); };
    end(t('Başlangıç teğetinin yönünü belirtin <doğal uç>'), 0, (t0) => end(t('Bitiş teğetinin yönünü belirtin <doğal uç>'), P.length - 1, (t1) => { if (alive()) change(t('SPLINEDIT Teğetler'), (e) => setTangents(e, t0, t1), fitData); }));
  }

  function vertex() {
    tl.from = null;
    if (!alive()) return;
    tl.pt = { fit: false, i: tl.pt && !tl.pt.fit ? tl.pt.i : 0 };
    /** Periyodik ya da yalnız uydurma noktalı eğri: ilk düzenlemede uçları sabit denetim noktalı biçime geçer (biçim değişmez) */
    const ready = (next) => { const e = E(), c = cvForm(e); if (c !== e) commit(t('SPLINEDIT Uydurma verisini temizle'), c); next(); };
    ask(t('Köşe düzenleme seçeneğini girin'), {
      or: false, onEnter: options, inputKind: 'keyword', default: 'exit', keywords: [KW.seAdd, KW.seDelete, KW.seElevate, KW.move, KW.seWeight, KW.aExit],
      onKeyword: (k) => {
        if (!alive()) return;
        if (k === 'exit') options();
        else if (k === 'add') addVertex();
        else if (k === 'delete') ready(() => remover(vertex));
        else if (k === 'move') ready(() => mover(vertex));
        else if (k === 'weight') ready(() => walk(() => t('Yeni ağırlığı girin (geçerli: {w})', { w: +(E().weights?.[tl.pt.i] ?? 1).toFixed(6) }), vertex, { opts: { inputKind: 'real' }, onValue: (w, i) => { if (!(w > 0)) msg(ed, t('Değer sıfırdan büyük olmalı.'), true); else change(t('SPLINEDIT Ağırlık'), (e) => setWeight(e, i, w), () => {}); } }));
        else elevate();
      },
    });
  }
  const addVertex = () => ask(t('Spline üzerinde bir nokta belirtin'), { onEnter: vertex, onPoint: (p) => { if (alive()) change(t('SPLINEDIT Denetim noktası ekle'), (e) => addCv(e, p[0], p[1]), () => { if (alive()) addVertex(); }); } });
  function elevate() {
    const d = E().controlPoints?.length ? E().degree || 3 : 3;
    ask(t('Yeni mertebeyi girin (derece + 1)'), { inputKind: 'int', default: d + 1, onValue: (v) => {
      if (!(v >= d + 1 && v <= 26)) { msg(ed, t('Mertebe {a} ile 26 arasında olmalı', { a: d + 1 }), true); return true; }
      if (v === d + 1) vertex(); else change(t('SPLINEDIT Derece yükselt'), (e) => elevateSpline(e, v - 1), vertex);
      return true;
    } });
  }

  return promptTool(ed, {
    pt: null, from: null,
    base: () => tl.from,
    cancel() { clearSel(ed); },
    start(tt) {
      tl = tt;
      const pre = [...ed.sel];
      if (pre.length !== 1 || !['SPLINE', ...POLY].includes(ed.doc.items.get(pre[0])?.e.type) || !take(pre[0])) select();
    },
    preview(ctx, r, c) {
      if (tl.from) linePath(ctx, r, [tl.from, c]);
      if (!tl.pt || E()?.type !== 'SPLINE') return;
      const P = pts();
      if (!tl.pt.fit && P.length > 1) linePath(ctx, r, P.map((q) => [q.x, q.y]));
      ctx.save(); ctx.strokeStyle = '#ff4fd8'; ctx.lineWidth = 1.5; ctx.beginPath();
      P.slice(0, 2000).forEach((q, i) => { const [x, y] = r.toScreen(q.x, q.y), s = i === tl.pt.i ? 7 : 3; ctx.moveTo(x - s, y - s); ctx.lineTo(x + s, y + s); ctx.moveTo(x - s, y + s); ctx.lineTo(x + s, y - s); });
      ctx.stroke(); ctx.restore();
    },
  });
}
