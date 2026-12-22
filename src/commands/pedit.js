// Ü1.10 — PEDIT (AutoCAD istem sırası). Tablo: docs/features/komut-esligi.md
//   Select polyline or [Multiple]:
//   Object selected is not a polyline. Do you want to turn it into one? <Y>
//   Enter an option [Close(Open)/Join/Width/Edit vertex/Fit/Spline/Decurve/Ltype gen/Reverse/Undo]:
//   Köşe düzenleme: [Next/Previous/Break/Insert/Move/Regen/Straighten/Tangent/Width/eXit] <N>:
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { gv } from '../cmdvars.js';
import { linePath, newId } from '../editor.js';
import { joinEntities } from '../modify.js';
import { reverseEntity } from '../modify2.js';
import { ang, dist, decurvePoly, fitCurvePoly, splinePoly, toPolyline } from '../cmdgeom.js';
import { msg, clearSel, showSel, distOpts, nonNeg, markOp, undoLast, pickType, askObjects, ucsA, D2R } from './util.js';

const clone = (o) => structuredClone(o);
const POLY = ['LWPOLYLINE', 'POLYLINE2D'];
const CONV = ['LINE', 'ARC', 'SPLINE'];

export function peditTool(ed) {
  const title = 'PEDIT';
  const hist = [];
  let tl, ids = [];
  const E = (id) => ed.doc.items.get(id)?.e;
  const ask = (text, opts) => prompt(ed, tl, text, { title, ...opts });
  const finish = () => { clearSel(ed); ed.finishTool(); };
  function commit(label, changes) { if (!changes.length) { msg(ed, t('Değişiklik yok')); return false; } ed.doc.commit(label, changes); hist.push(markOp(ed.doc)); return true; }
  /** Seçili polyline'ların her birine fn(e) → yeni varlık | null */
  function each(label, fn) {
    const ch = [];
    for (const id of ids) { const b = E(id), a = b && fn(b); if (a) ch.push({ id, before: clone(b), after: a }); }
    commit(label, ch); options();
  }

  const select = () => ask(t('Polyline seçin'), {
    inputKind: 'pick',
    keywords: [KW.multiple], onEnter: finish,
    onPoint: (p) => {
      const id = pickType(ed, p, [...POLY, ...CONV]);
      if (id == null) { msg(ed, t('Polyline, çizgi, yay ya da spline seçin')); return; }
      convert([id]);
    },
    onKeyword: () => askObjects(ed, tl, { title, filter: (it) => [...POLY, ...CONV].includes(it.e.type), onDone: (list) => { if (list.length) convert(list); else finish(); } }),
  });
  /** Polyline olmayanlar: "… polyline'a dönüştürülsün mü? <E>" (PEDITACCEPT 1: sorulmaz) */
  function convert(list) {
    const non = list.filter((id) => !POLY.includes(E(id).type));
    const go = (yes) => {
      if (yes && non.length) commit(t('Polyline\'a dönüştür'), non.map((id) => ({ id, before: clone(E(id)), after: toPolyline(E(id)) })));
      ids = list.filter((id) => POLY.includes(E(id).type));
      if (!ids.length) { select(); return; }
      showSel(ed, ids); options();
    };
    if (!non.length || gv(ed, 'PEDITACCEPT') === 1) { go(true); return; }
    msg(ed, t('Seçilen nesne polyline değil'));
    ask(t('Polyline\'a dönüştürülsün mü?'), { inputKind: 'keyword', keywords: [KW.yes, KW.no], default: 'yes', onKeyword: (k) => go(k === 'yes') });
  }
  function options() {
    ids = ids.filter((id) => E(id));
    if (!ids.length) { finish(); return; }
    tl.edit = null;
    const closed = (E(ids[0]).flag & 1) === 1;
    ask(t('Bir seçenek girin'), {
      or: false, onEnter: finish, inputKind: 'keyword', onKeyword: option,
      keywords: [closed ? KW.open : KW.close, KW.join, KW.plWidth, KW.editVertex, KW.peFit, KW.spline, KW.decurve, KW.ltypeGen, KW.reverse, KW.undo],
    });
  }
  function option(id) {
    if (id === 'close') each(t('PEDIT Kapat'), (e) => ((e.flag & 1) ? null : { ...clone(e), flag: (e.flag || 0) | 1 }));
    else if (id === 'open') each(t('PEDIT Aç'), (e) => ((e.flag & 1) ? { ...clone(e), flag: e.flag & ~1 } : null));
    else if (id === 'join') join();
    else if (id === 'width') ask(t('Tüm parçalar için yeni genişliği belirtin'), distOpts(ed, tl, { title, onValue: nonNeg(ed, (w) => each(t('PEDIT Genişlik'), (e) => { const x = clone(e); x.constantWidth = w; for (const v of x.vertices) { delete v.startWidth; delete v.endWidth; } return x; })) }));
    else if (id === 'edit') { if (ids.length > 1) { msg(ed, t('Köşe düzenleme tek polyline ile çalışır'), true); options(); return; } tl.edit = { id: ids[0], i: 0, mark: null }; vertex('next'); }
    else if (id === 'fit') each(t('PEDIT Yay uydur'), fitCurvePoly);
    else if (id === 'spline') each(t('PEDIT Spline'), (e) => splinePoly(e, { type: gv(ed, 'SPLINETYPE'), segs: gv(ed, 'SPLINESEGS') }));
    else if (id === 'decurve') each(t('PEDIT Düzleştir'), decurvePoly);
    else if (id === 'ltype') ask(t('Polyline çizgi tipi üretimini girin'), { or: false, inputKind: 'keyword', keywords: [KW.on, KW.off], default: E(ids[0]).flag & 128 ? 'on' : 'off', onKeyword: (k) => each(t('PEDIT Çizgi tipi üretimi'), (e) => ({ ...clone(e), flag: k === 'on' ? (e.flag || 0) | 128 : e.flag & ~128 })) });
    else if (id === 'reverse') each(t('PEDIT Ters çevir'), reverseEntity);
    else if (id === 'undo') { undoLast(ed, hist, t('Geri al')); options(); }
  }
  function join() {
    const pid = ids[0];
    askObjects(ed, tl, { title, text: t('Birleştirilecek nesneleri seçin'), preset: ids.slice(1), filter: (it) => ['LINE', 'ARC', ...POLY].includes(it.e.type), onDone: (list) => {
      const all = [pid, ...list.filter((id) => id !== pid)];
      const r = all.length > 1 ? joinEntities(all.map(E), Math.max(1e-6, ed.tol(1) * 1e-3)) : null;
      showSel(ed, ids);
      if (!r || r.joined < 2 || !r.used.includes(0)) { msg(ed, t('Polyline ile uç uca gelen nesne yok'), true); options(); return; }
      const pb = E(pid);
      commit(t('PEDIT birleştir'), [{ id: pid, before: clone(pb), after: { ...r.entity, constantWidth: pb.constantWidth || 0 } }, ...r.used.filter((k) => k > 0).map((k) => ({ id: all[k], before: clone(E(all[k])), after: null }))]);
      msg(ed, tn('{n} nesne polyline\'a eklendi', r.joined - 1));
      options();
    } });
  }

  // ---------------------------------------------------------------- köşe düzenleme
  const verts = () => E(tl.edit.id).vertices;
  const isFrame = (v) => !!(v.flag & 16);
  const VK = [KW.next, KW.previous, KW.break, KW.insert, KW.move, KW.regen, KW.straighten, KW.vTangent, KW.plWidth, KW.aExit];
  function change(label, fn) { const b = E(tl.edit.id), a = clone(b); if (fn(a.vertices, a) !== false) commit(label, [{ id: tl.edit.id, before: clone(b), after: a }]); }
  const step = (d) => {
    const v = verts(), n = v.length; let i = tl.edit.i;
    do { i += d; } while (v[i] && isFrame(v[i]));
    if (i < 0 || i >= n) msg(ed, t('Polyline ucuna gelindi')); else tl.edit.i = i;
    ed.r.requestOverlay?.();
  };
  /** def: Enter'ın yineleyeceği Sonraki/Önceki (AutoCAD <N>/<P>) */
  function vertex(def) {
    ask(t('Köşe düzenleme seçeneğini girin'), { or: false, inputKind: 'keyword', keywords: VK, default: def, onKeyword: (id) => {
      const i = tl.edit.i, v = verts(), cur = v[i], again = () => vertex(def);
      const at = [cur.x, cur.y];
      if (id === 'next') { step(1); vertex('next'); } else if (id === 'previous') { step(-1); vertex('previous'); }
      else if (id === 'exit') options();
      else if (id === 'regen') { ed.r.request?.(); again(); }
      else if (id === 'insert') { tl.from = at; ask(t('Yeni köşenin yerini belirtin'), { onEnter: again, onPoint: (p) => { change(t('PEDIT Köşe ekle'), (w) => { w[i].bulge = 0; w.splice(i + 1, 0, { x: p[0], y: p[1], bulge: 0 }); }); tl.from = null; again(); } }); }
      else if (id === 'move') { tl.from = at; ask(t('İşaretli köşenin yeni yerini belirtin'), { onEnter: again, onPoint: (p) => { change(t('PEDIT Köşe taşı'), (w) => { w[i].x = p[0]; w[i].y = p[1]; }); tl.from = null; again(); } }); }
      else if (id === 'tangent') { const set = (a) => { change(t('PEDIT Köşe teğeti'), (w) => { w[i]._tan = a; }); again(); return true; }; ask(t('Köşe teğetinin yönünü belirtin'), { inputKind: 'angle', points: true, onValue: (d) => set(d * D2R + ucsA(ed)), onPoint: (p) => { if (dist(at, p) > 0) set(ang(at, p)); } }); }
      else if (id === 'width') {
        const w0 = cur.startWidth ?? E(tl.edit.id).constantWidth ?? 0;
        ask(t('Sonraki parçanın başlangıç genişliğini belirtin'), distOpts(ed, tl, { title, default: w0, onValue: nonNeg(ed, (a) => ask(t('Sonraki parçanın bitiş genişliğini belirtin'), distOpts(ed, tl, { title, default: a, onValue: nonNeg(ed, (b) => {
          change(t('PEDIT Parça genişliği'), (w, e) => { const c = e.constantWidth || 0; if (c) { for (const q of w) { q.startWidth ??= c; q.endWidth ??= c; } e.constantWidth = 0; } w[i].startWidth = a; w[i].endWidth = b; }); again();
        }) }))) }));
      } else { tl.edit.mark = i; span(id, 'next', def); } // Kopar / Düzleştir: ikinci köşe seçimi
    } });
  }
  /** Kopar ve Düzleştir: [Next/Previous/Go/eXit] <N> */
  function span(kind, def, back) {
    ask(t('Bir seçenek girin'), { or: false, inputKind: 'keyword', keywords: [KW.next, KW.previous, KW.go, KW.aExit], default: def, onKeyword: (id) => {
      if (id === 'next') { step(1); span(kind, 'next', back); return; }
      if (id === 'previous') { step(-1); span(kind, 'previous', back); return; }
      const [a, b] = [tl.edit.mark, tl.edit.i].sort((x, y) => x - y);
      tl.edit.mark = null;
      if (id === 'go') { if (kind === 'break') breakAtVertices(a, b); else { change(t('PEDIT Düzleştir'), (w) => { w[a].bulge = 0; w.splice(a + 1, Math.max(0, b - a - 1)); }); tl.edit.i = a; } }
      vertex(back);
    } });
  }
  /** a–b köşeleri arasını siler (a = b: o köşeden ikiye böler); düzenleme ilk parçada sürer */
  function breakAtVertices(a, b) {
    const id = tl.edit.id, e = E(id), closed = (e.flag & 1) === 1, v = e.vertices.filter((q) => !isFrame(q)), n = v.length;
    if (!closed && ((a === b && (a === 0 || a === n - 1)) || (a === 0 && b === n - 1))) { msg(ed, t('Bu köşelerden koparılamaz'), true); return; }
    const mk = (w) => { const x = { ...clone(e), type: 'LWPOLYLINE', flag: e.flag & ~7, vertices: w.map((q) => ({ ...q, flag: undefined })) }; delete x.handle; x.vertices.at(-1).bulge = 0; return x; };
    const parts = (closed ? [[...v.slice(b), ...v.slice(0, a + 1).map((q) => ({ ...q }))]] : [v.slice(0, a + 1), v.slice(b)]).filter((w) => w.length > 1).map(mk);
    if (!parts.length) { msg(ed, t('Bu köşelerden koparılamaz'), true); return; }
    commit(t('PEDIT Kopar'), [{ id, before: clone(e), after: parts[0] }, ...parts.slice(1).map((x) => ({ id: newId(), before: null, after: x }))]);
    tl.edit.i = Math.min(tl.edit.i, parts[0].vertices.length - 1);
  }

  return promptTool(ed, {
    edit: null, from: null,
    base: () => tl.from,
    cancel() { clearSel(ed); },
    start(tt) {
      tl = tt;
      const pre = [...ed.sel].filter((id) => [...POLY, ...CONV].includes(E(id)?.type));
      if (pre.length) convert(pre); else select();
    },
    preview(ctx, r, c) {
      if (tl.from) linePath(ctx, r, [tl.from, c]);
      const v = tl.edit && E(tl.edit.id)?.vertices[tl.edit.i];
      if (!v) return;
      const [x, y] = r.toScreen(v.x, v.y); // AutoCAD: geçerli köşe X ile işaretlenir
      ctx.save(); ctx.strokeStyle = '#ff4fd8'; ctx.lineWidth = 2; ctx.beginPath();
      ctx.moveTo(x - 7, y - 7); ctx.lineTo(x + 7, y + 7); ctx.moveTo(x - 7, y + 7); ctx.lineTo(x + 7, y - 7); ctx.stroke(); ctx.restore();
    },
  });
}
