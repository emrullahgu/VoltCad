// Ü1.10 — Sorgu komutları (AutoCAD istem sırası): DIST, AREA, ID. Tablo: docs/features/komut-esligi.md
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { linePath, drawLabel, lenLabel, fmt } from '../editor.js';
import { bulgePts } from '../geometry.js';
import { slopeText, areaZText, distanceInfo, bulgePolyInfo, entityAreaInfo, toSquareMeters, AreaTotal } from '../measuregeom.js';
import { SYSVARS } from '../sysvars.js';
import { cmdCtx } from '../cmdvars.js';
import { msg, ucsA, refPick } from './util.js';
import { uL, uU, uD, unDeg, areaText, spaceUnits, showUnitsOf, isFeet } from '../units.js';
import { polyPath } from './polypath.js';
import { previewPath } from './draw.js';

/** Köşeler (yaylar parçalanmış) → [[x,y]…] */
const flat = (v, closed) => { const p = bulgePts(v, closed), o = []; for (let i = 0; i < p.length; i += 2) o.push([p[i], p[i + 1]]); return o; };

// ==================== DIST ====================
export function distTool(ed) {
  const title = t('ÖLÇ'), u = () => uU(ed);
  let tl, E = null, a = null;
  const second = () => prompt(ed, tl, t('İkinci noktayı belirtin'), {
    title, keywords: [KW.multiplePts],
    onPoint: (p) => {
      const i = distanceInfo(a, p, ucsA(ed));
      ed.app.lastDistance = i.d;
      let lbl = unDeg(t('Mesafe: {d} {u}\nΔX: {dx}  ΔY: {dy}\nAçı: {deg}°', { d: uL(ed, i.d), u: u(), dx: uL(ed, i.dx), dy: uL(ed, i.dy), deg: uD(ed, i.angle) }));
      const dz = (p[2] || 0) - (a[2] || 0);
      if (dz) lbl += `\n${slopeText(dz, Math.hypot(i.d, dz), (v) => uL(ed, v))}`;
      ed.measure = { pts: [a, p], label: lbl, at: p };
      ed.finishTool(lbl.replace(/\n/g, '  |  '));
    },
    onKeyword: () => { // Çoklu nokta: [Arc/(Close)/Length/Undo/Total] <Total>
      E = polyPath(ed, tl, { title: () => title, totalFrom: 1, onFirst: () => { E = null; first(); }, onEnter: () => total(false), onTotal: () => total(false), onClose: () => total(true) });
      E.start(a);
    },
  });
  const first = () => { a = null; prompt(ed, tl, t('İlk noktayı belirtin'), { title, onPoint: (p) => { a = p; second(); } }); };
  function total(closed) {
    const v = E.S.v;
    if (v.length < 2) { ed.finishTool(); return; }
    const d = bulgePolyInfo(v, closed).perimeter, lbl = t('Mesafe = {d} {u}', { d: uL(ed, d), u: u() });
    ed.app.lastDistance = d;
    ed.measure = { pts: flat(v, closed), closed, label: lbl, at: [v.at(-1).x, v.at(-1).y] };
    ed.finishTool(lbl);
  }
  return promptTool(ed, {
    snapZ: 2, base: () => (E ? E.base() : a),
    start(tt) { tl = tt; first(); },
    preview(ctx, r, c) {
      if (E) { previewPath(ctx, r, ed, E, c); const w = E.withCursor(c); if (w) drawLabel(ctx, r, [c[0], c[1]], t('Mesafe = {d} {u}', { d: uL(ed, bulgePolyInfo(w.v, false).perimeter), u: u() })); } else if (a) { linePath(ctx, r, [a, c]); lenLabel(ctx, r, a, c, ed); }
    },
  });
}

// ==================== AREA ====================
/** Alan metni: "12 mm² (0,000012 m²)" */
function areaStr(ed, A) {
  if (isFeet(showUnitsOf(ed.doc))) return areaText(ed.doc, A);
  const u = ed.unitName(), su = spaceUnits(ed.doc), m2 = toSquareMeters(A, su);
  return `${uL(ed, A)}${u ? ` ${u}²` : ''}${m2 != null && su !== 6 ? ` (${fmt(m2, 4)} m²)` : ''}`;
}
export function areaTool(ed) {
  const sum = new AreaTotal(); // Ekle / Çıkar toplamı
  let tl, E = null, sign = 0; // 0 tek ölçüm, +1 ekle, −1 çıkar
  const title = () => (sign ? t('ALAN ({k}, toplam {v})', { k: sign > 0 ? t('EKLE') : t('ÇIKAR'), v: areaStr(ed, sum.total) }) : t('ALAN'));
  const remember = (A, P) => { ed.app.lastArea = A; ed.app.lastPerimeter = P; };
  /** Sonuç: tek ölçümde komut biter; Ekle/Çıkar'da toplam gösterilir ve sürer. true: bitti */
  function report(A, P, open, geom, note = '') {
    remember(A, P);
    const u = uU(ed);
    const l = [t('Alan: {A}', { A: areaStr(ed, A) }), open ? t('Uzunluk: {P} {u}', { P: uL(ed, P), u }) : t('Çevre: {P} {u}', { P: uL(ed, P), u })];
    if (sign) { sum.add(A, P, sign); l.push(t('Toplam alan: {A}', { A: areaStr(ed, sum.total) })); }
    if (note) l.push(note);
    if (geom) ed.measure = { ...geom, label: l.join('\n') };
    if (sign) { msg(ed, l.join('  |  ')); return false; }
    ed.finishTool(l.join('  |  ')); return true;
  }
  function first() {
    E = null;
    prompt(ed, tl, t('İlk köşe noktasını belirtin'), {
      title: title(), keywords: sign ? [KW.object, sign > 0 ? KW.subtract : KW.add] : [KW.object, KW.add, KW.subtract], ...(sign ? {} : { default: 'object' }),
      onPoint: (p) => { E = polyPath(ed, tl, { title, onFirst: first, onEnter: total, onTotal: total, totalFrom: 3 }); E.start(p); },
      onKeyword: (id) => {
        if (id === 'object') { object(); return; }
        sign = id === 'add' ? 1 : -1; first();
      },
      onEnter: sign ? done : null,
    });
  }
  function done() { ed.app.lastArea = sum.total; ed.finishTool(t('Toplam alan: {A}', { A: areaStr(ed, sum.total) })); }
  function total() {
    const v = E.S.v;
    if (v.length < 3 && !v[0]?.bulge) { msg(ed, t('En az 3 nokta gerekli'), true); if (sign) first(); else ed.finishTool(); return; }
    const r = bulgePolyInfo(v, true), pts = flat(v, true), n = pts.length;
    if (!report(r.area, r.perimeter, false, { pts, closed: true, at: [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n] }, areaZText(E.S.z, (z) => uL(ed, z)))) first();
  }
  function object() {
    prompt(ed, tl, t('Nesne seçin'), { title: title(), inputKind: 'pick', onEnter: () => (sign ? first() : ed.finishTool()), onPoint: (p) => {
      const id = refPick(ed, p);
      const r = id != null && entityAreaInfo(ed.doc.items.get(id).e, ed.doc.blocks);
      if (!r) { msg(ed, t('Seçilen nesnenin alanı yok'), true); return; }
      if (!report(r.area, r.perimeter, !r.closed, null)) object();
    } });
  }
  return promptTool(ed, {
    snapZ: 2, base: () => E?.base() || null,
    start(tt) {
      tl = tt;
      // önceden seçili nesneler: toplam alan doğrudan hesaplanır
      const L = [...(ed.sel || [])].map((id) => entityAreaInfo(ed.doc.items.get(id)?.e, ed.doc.blocks)).filter(Boolean);
      if (L.length) { const A = L.reduce((s, x) => s + x.area, 0), P = L.reduce((s, x) => s + x.perimeter, 0); remember(A, P); tl.pre = t('{n} nesne — Alan: {A} | Çevre: {P} {u}', { n: L.length, A: areaStr(ed, A), P: uL(ed, P), u: uU(ed) }); }
      first();
    },
    autoRun() { if (tl.pre) ed.finishTool(tl.pre); },
    preview(ctx, r, c) {
      const w = E?.withCursor(c);
      if (!w) return;
      const pts = flat(w.v, true);
      ctx.save(); ctx.fillStyle = sign < 0 ? 'rgba(255,80,80,.15)' : 'rgba(60,200,90,.15)'; ctx.beginPath();
      pts.forEach((p, i) => { const [x, y] = r.toScreen(p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
      ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
      if (w.v.length >= 3) drawLabel(ctx, r, c, areaStr(ed, bulgePolyInfo(w.v, true).area));
    },
  });
}

// ==================== ID ====================
export function idTool(ed) {
  return promptTool(ed, {
    start(tl) {
      prompt(ed, tl, t('Bir nokta belirtin'), { title: 'ID', onPoint: (p) => {
        const q = ed.toU(p);
        // AutoCAD: ID son noktayı (LASTPOINT, @) günceller
        const c = SYSVARS.ctx || cmdCtx(ed);
        try { SYSVARS.set('LASTPOINT', [p[0], p[1], p[2] || 0], { ctx: c, source: 'command' }); } catch { /* bağlam salt okunur */ }
        ed.finishTool(`X = ${uL(ed, q[0])}   Y = ${uL(ed, q[1])}   Z = ${uL(ed, p[2] || 0)}${ed.ucs ? '  (UCS)' : ''}`);
      } });
    },
  });
}
