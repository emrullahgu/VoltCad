// Ü1.10 — Çizim komutları (AutoCAD istem sırası ve seçenekleri). Tablo: docs/features/komut-esligi.md
// LINE, PLINE, CIRCLE, ARC, ELLIPSE, RECTANG, POLYGON, SPLINE, XLINE, RAY, POINT, DIVIDE, MEASURE
import { ocsMatrix, ocsApply, isTiltedOcs } from '../ocs.js';
import { getElevation } from '../model3d.js';
import { t, tc } from '../i18n.js';
import { uL, uU } from '../units.js';
import { prompt, promptTool } from '../prompt.js';
import { isIso, isoCircle } from '../draftframe.js';
import { KW } from './kw.js';
import { gv, sv, plineGen } from '../cmdvars.js';
import { linePath, previewEntity, lenLabel, fmt, rectVertices } from '../editor.js';
import {
  ang, dist, polar, mid, norm, bulge3, centerArc, arcFromBulge, tangentBulge, flipBulge, endDir, circum, ttrCircle, pieceEntity,
  fitSpline, fitWithTolerance, cvSpline, polyToSpline, ellipsePoly,
} from '../cmdgeom.js';
import { tangentTo, through, tangentCircle, tangentDiameter } from '../tangentcircle.js';
import { divideMeasure } from '../modify2.js';
import { annoIns } from '../anno/insert.js'; // açıklayıcı blok
import { ensureSymbolBlock, SYMBOLS, SYMBOL_LAYERS } from '../symbols.js';
import { polyPath, polyEntity } from './polypath.js';
import { isInf, infEntity } from '../infline.js';
import { D2R, XY, UP, msg, ucsA, distOpts, angOpts, nonNeg, markOp, undoMark, pickType, refPick } from './util.js';

const TAU = Math.PI * 2;
const CURVES = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D'];
/** Son çizilen çizgi/yay/polyline ucu (LINE, ARC, PLINE ilk istemde Enter: buradan sürer) */
const setLast = (ed, ids, p, dir, arc = false) => { ed.lastPoint = p; ed.app.lastSeg = { ...markOp(ed.doc, ids), p: [p[0], p[1]], dir, arc }; };
/** Genel U ile geri alınan nesnenin ucu geçersizdir: adımı yığında yoksa ve nesnesi de kalmadıysa sayılmaz */
const getLast = (ed) => {
  const L = ed.app.lastSeg;
  return L?.doc === ed.doc && (L.doc.undoStack.includes(L.op) || L.ids.some((id) => L.doc.items.has(id))) ? L : null;
};
const noLast = (ed) => { msg(ed, t('Devam edilecek çizgi ya da yay yok'), true); return true; };

// ==================== LINE ====================
export function lineTool(ed) {
  const title = t('ÇİZGİ');
  const segs = []; // eklenen parçalar (Geri al): {doc, op, ids}
  let tl;
  const last0 = ed.lastPoint || [0, 0]; // ilk nokta da geri alınırsa LASTPOINT komuttan önceki değerdir
  const first = () => prompt(ed, tl, t('İlk noktayı belirtin'), { title, onPoint: add, onEnter: resume });
  function resume() {
    const L = getLast(ed);
    if (!L) return noLast(ed);
    tl.pts = [L.p];
    if (!L.arc) { next(); return true; }
    // AutoCAD: son nesne yaysa çizgi yaya teğet başlar, yalnız uzunluk sorulur
    const go = (d) => { if (!(d > 0)) { msg(ed, t('Değer sıfırdan büyük olmalı.'), true); return true; } add(polar(L.p, L.dir, d)); return true; };
    prompt(ed, tl, t('Çizginin uzunluğunu belirtin'), { title, inputKind: 'distance', points: true, onValue: go, onPoint: (p) => go(dist(L.p, p)) });
    return true;
  }
  const next = () => prompt(ed, tl, t('Sonraki noktayı belirtin'), {
    title, keywords: tl.pts.length > 2 ? [KW.close, KW.undo] : [KW.undo],
    onPoint: add,
    onKeyword: (id) => {
      if (id === 'close') { add(tl.pts[0]); ed.finishTool(); return; }
      const s = tl.pts.length > 1 ? segs.at(-1) : null;
      if (s && s.ids.some((k) => s.doc.items.has(k)) && !undoMark(ed, s, t('Çizgi geri al'))) { next(); return; } // parça duruyorsa uç nokta da durur
      if (s) { segs.pop(); ed.app.lastSeg = s.prev; }
      tl.pts.pop();
      ed.lastPoint = tl.pts.at(-1) || last0; // "@" kalan uçtan ölçülür
      if (tl.pts.length) next(); else first();
    },
    onEnter: () => ed.finishTool(),
  });
  function add(p) {
    if (tl.pts.length) {
      const a = tl.pts.at(-1);
      const ids = ed.doc.addEntities(t('Çizgi'), [{ type: 'LINE', ...ed.newEntityProps(), startPoint: XY(a), endPoint: XY(p) }]);
      segs.push({ ...markOp(ed.doc, ids), prev: ed.app.lastSeg });
      setLast(ed, ids, p, ang(a, p));
    }
    tl.pts.push(p);
    next();
  }
  return promptTool(ed, {
    pts: [],
    base: () => tl.pts.at(-1),
    start(tt) { tl = tt; first(); },
    preview(ctx, r, c) { if (tl.pts.length) { linePath(ctx, r, [tl.pts.at(-1), c]); lenLabel(ctx, r, tl.pts.at(-1), c, ed); } },
  });
}

// ==================== PLINE ====================
export function plineTool(ed) {
  const doc0 = ed.doc; // Esc/bitiş pafta sekmesi değiştikten sonra gelse de nesne çizimin başladığı alana yazılır
  const title = t('POLYLINE');
  let tl, E;
  const engine = (dir0) => polyPath(ed, tl, {
    title: () => title, widths: true, w0: gv(ed, 'PLINEWID') || 0, dir0,
    onFirst: () => { E.S.arc = false; first(); }, onEnter: () => commit(false), onClose: () => commit(true), onWidth: (w) => sv(ed, 'PLINEWID', w),
  });
  const first = () => prompt(ed, tl, t('Başlangıç noktasını belirtin'), { title, onPoint: begin, onEnter: () => { const L = getLast(ed); if (!L) return noLast(ed); E = engine(L.dir); begin(L.p); return true; } });
  function begin(p) { msg(ed, t('Geçerli çizgi genişliği {w}', { w: fmt(E.S.w0) })); E.start(p); }
  function write(closed) {
    const v = E.S.v;
    if (v.length < 2) return false;
    const ids = doc0.addEntities('Polyline', [polyEntity(v, closed, ed.newEntityProps(), plineGen(ed) ? { flag: (closed ? 1 : 0) | 128 } : {})]);
    if (doc0 === ed.doc && !closed) { const p = v.at(-2), q = v.at(-1); setLast(ed, ids, [q.x, q.y], endDir([p.x, p.y], [q.x, q.y], p.bulge), !!p.bulge); }
    return true;
  }
  function commit(closed) { const ok = write(closed); ed.finishTool(ok ? t('Polyline oluşturuldu') : ''); }
  return promptTool(ed, {
    base: () => E?.base(),
    start(tt) { tl = tt; E = engine(0); first(); },
    // Ü1.1: Esc çizilen parçaları silmez (AutoCAD: PLINE'da Esc, o ana kadarki polylinei bırakır)
    cancel() { write(false); E.S.v = []; },
    preview(ctx, r, c) { previewPath(ctx, r, ed, E, c); },
  });
}
export function previewPath(ctx, r, ed, E, c) {
  const w = E?.withCursor(c);
  if (!w) return;
  if (w.v.length > 1) previewEntity(ctx, r, ed, { type: 'LWPOLYLINE', layer: '0', flag: 0, constantWidth: 0, vertices: w.v.map((q) => ({ x: q.x, y: q.y, bulge: q.bulge })) });
  const b = E.base();
  if (w.free) linePath(ctx, r, [b, c]);
  lenLabel(ctx, r, b, c, ed);
}

// ==================== CIRCLE ====================
export function circleTool(ed) {
  const title = t('DAİRE');
  let tl;
  const lastR = () => gv(ed, 'CIRCLERAD') || undefined;
  function make(c, rad) {
    if (!(rad > 0)) { msg(ed, t('Yarıçap sıfırdan büyük olmalı.'), true); return true; }
    sv(ed, 'CIRCLERAD', rad);
    ed.doc.addEntities(t('Daire'), [{ type: 'CIRCLE', ...ed.newEntityProps(), center: XY(c), radius: rad, thickness: 0, extrusionDirection: UP }]);
    ed.finishTool(t('Daire: R={rad} {unit}', { rad: uL(ed, rad), unit: uU(ed) }));
    return true;
  }
  const center = () => {
    tl.mode = 'cr'; tl.pts = [];
    prompt(ed, tl, t('Dairenin merkez noktasını belirtin'), {
      title, keywords: [KW.p3, KW.p2, KW.ttr],
      onPoint: (p) => { tl.pts = [p]; radius(); },
      onKeyword: (id) => { tl.mode = id; tl.pts = []; tl.con = []; if (id === 'ttr') tangent(0); else along(); },
    });
  };
  const radius = () => prompt(ed, tl, t('Dairenin yarıçapını belirtin'), {
    title, keywords: [KW.diameter], inputKind: 'distance', points: true, positive: true, default: lastR(),
    onValue: (v) => make(tl.pts[0], v),
    onPoint: (p) => make(tl.pts[0], dist(tl.pts[0], p)),
    onKeyword: () => {
      tl.mode = 'dia';
      prompt(ed, tl, t('Dairenin çapını belirtin'), {
        title, inputKind: 'distance', points: true, positive: true, default: lastR() && lastR() * 2,
        onValue: (v) => make(tl.pts[0], v / 2),
        onPoint: (p) => make(tl.pts[0], dist(tl.pts[0], p) / 2),
      });
    },
    // eski kısayol: "D20" / "Ç20" (çap) tek satırda
    onText: (s) => { const m = s.match(/^[DdÇç]\s*([\d.,]+)$/); return m ? make(tl.pts[0], +m[1].replace(',', '.') / 2) : false; },
  });
  function along() {
    const n = tl.pts.length;
    const text = tl.mode === '3p'
      ? [t('Daire üzerindeki ilk noktayı belirtin'), t('Daire üzerindeki ikinci noktayı belirtin'), t('Daire üzerindeki üçüncü noktayı belirtin')][n]
      : [t('Dairenin çapının ilk uç noktasını belirtin'), t('Dairenin çapının ikinci uç noktasını belirtin')][n];
    // TAN: nokta yerine teğet nesne seçilir (AutoCAD "Tan, Tan, Tan"); üç koşul birlikte çözülür — src/tangentcircle.js
    const tan = tl.tanNext;
    prompt(ed, tl, tan ? (n === 0 ? t('Dairenin ilk teğeti için nesne üzerinde bir nokta belirtin') : n === 1 ? t('Dairenin ikinci teğeti için nesne üzerinde bir nokta belirtin') : t('Dairenin üçüncü teğeti için nesne üzerinde bir nokta belirtin')) : text, { title, ...(tan ? { inputKind: 'pick' } : {}), onPoint: (p) => {
      let k = through(p);
      if (tan) {
        const id = refPick(ed, p, CURVES);
        k = id != null && tangentTo(ed.doc.items.get(id).e, p);
        if (!k) { msg(ed, t('Çizgi, yay, daire veya polyline seçin'), true); return; }
      }
      tl.tanNext = false;
      tl.con.push(k); tl.pts.push(p);
      const again = (m) => { msg(ed, m, true); tl.con.pop(); tl.pts.pop(); along(); };
      if (tl.mode === '2p' && tl.pts.length === 2) {
        const d = tangentDiameter(...tl.con);
        if (d) make(mid(...d), dist(...d) / 2); else again(tl.con.some((q) => q.t !== 'pt') ? t('Bu seçimlerle teğet daire yok') : t('Yarıçap sıfırdan büyük olmalı.'));
        return;
      }
      if (tl.mode === '3p' && tl.pts.length === 3) {
        if (tl.con.some((q) => q.t !== 'pt')) { const c = tangentCircle(tl.con); if (c) make(c.c, c.r); else again(t('Bu seçimlerle teğet daire yok')); return; }
        const c = circum(...tl.pts);
        if (!c) { again(t('Noktalar doğrusal, daire çizilemez')); return; }
        make([c[0], c[1]], c[2]); return;
      }
      along();
    } });
  }
  function tangent(k) {
    prompt(ed, tl, k ? t('Dairenin ikinci teğeti için nesne üzerinde bir nokta belirtin') : t('Dairenin ilk teğeti için nesne üzerinde bir nokta belirtin'), { title, inputKind: 'pick', onPoint: (p) => {
      const id = refPick(ed, p, CURVES);
      if (id == null) { msg(ed, t('Çizgi, yay, daire veya polyline seçin')); return; }
      tl.tan = k ? [tl.tan[0], { id, p }] : [{ id, p }];
      if (!k) { tangent(1); return; }
      prompt(ed, tl, t('Dairenin yarıçapını belirtin'), distOpts(ed, tl, { title, positive: true, default: lastR(), onValue: (r) => {
        const [a, b] = tl.tan, ea = ed.doc.items.get(a.id)?.e, eb = ed.doc.items.get(b.id)?.e;
        const c = ea && eb && ttrCircle(ea, a.p, eb, b.p, r);
        if (!c) { msg(ed, t('Bu yarıçapla teğet daire yok'), true); ed.finishTool(); return true; }
        return make(c.c, r);
      } }));
    } });
  }
  return promptTool(ed, {
    pts: [], mode: 'cr', tan: null, con: [], tanNext: false,
    /** osnap.js: 2N/3N noktasında TAN (yazılan, menü ya da araç çubuğu) yakalama değil teğet koşuludur */
    onSnapOverride(o) { if (o.kind !== 'tan' || (tl.mode !== '2p' && tl.mode !== '3p')) return false; tl.tanNext = true; along(); return true; },
    base: () => (tl.mode === 'cr' || tl.mode === 'dia' ? tl.pts[0] : tl.pts.at(-1)),
    start(tt) { tl = tt; center(); },
    preview(ctx, r, c) {
      let cc = null, rad = 0;
      if (tl.mode === 'cr' && tl.pts.length) { cc = tl.pts[0]; rad = dist(cc, c); }
      else if (tl.mode === 'dia') { cc = tl.pts[0]; rad = dist(cc, c) / 2; } // imlecin uzaklığı çaptır
      else if (tl.mode === '2p' && tl.pts.length === 1) { cc = mid(tl.pts[0], c); rad = dist(tl.pts[0], c) / 2; }
      else if (tl.mode === '3p' && tl.pts.length === 2) { const k = circum(tl.pts[0], tl.pts[1], c); if (k) { cc = [k[0], k[1]]; rad = k[2]; } }
      else if (tl.mode === '3p' && tl.pts.length === 1) linePath(ctx, r, [tl.pts[0], c]);
      if (!cc) return;
      const [x, y] = r.toScreen(cc[0], cc[1]);
      ctx.beginPath(); ctx.arc(x, y, rad * r.view.s, 0, TAU); ctx.stroke();
      if (tl.mode === 'cr') lenLabel(ctx, r, cc, c, ed, 'R=');
      else if (tl.mode === 'dia') lenLabel(ctx, r, cc, c, ed, 'Ø=');
    },
  });
}

// ==================== ARC ====================
export function arcTool(ed) {
  const title = t('YAY');
  const CTRL_END = t('Yayın bitiş noktasını belirtin (yönü değiştirmek için Ctrl basılı tutun)');
  let tl;
  const ent = (a) => ({ type: 'ARC', ...ed.newEntityProps(), center: XY(a.c), radius: a.r, startAngle: a.a0, endAngle: a.a1, extrusionDirection: UP });
  /** Başlangıç tl.s, r = {q: bitiş, b: bulge} → ARC ekle */
  function done(r) {
    const a = r?.b ? arcFromBulge(tl.s, r.q, r.b) : null;
    if (a) { const ids = ed.doc.addEntities('Yay', [ent(a)]); setLast(ed, ids, r.q, endDir(tl.s, r.q, r.b), true); }
    ed.finishTool(a ? t('Yay: R={r}', { r: fmt(a.r) }) : t('Noktalar doğrusal, yay çizilemez'));
  }
  /** Nokta istemi: fn(p, ev) → {q, b}; önizleme aynı işlevle */
  const point = (text, fn, opts = {}) => { prompt(ed, tl, text, { title, ...opts, onPoint: (p, ev) => done(fn(p, ev)) }); tl.fn = fn; };
  const ask = (text, opts) => { tl.fn = null; prompt(ed, tl, text, { title, ...opts }); };
  const flip = (r, ev) => (r && ev?.ctrlKey ? { q: r.q, b: flipBulge(r.b) } : r);
  /** Merkezden a kadar süpürülen yayın sonu */
  const about = (a) => ({ q: polar(tl.c, ang(tl.c, tl.s) + a, dist(tl.c, tl.s)), b: Math.tan(a / 4) });
  function angle(go) {
    const chk = (a) => { if (!a || Math.abs(a) >= TAU - 1e-12) { msg(ed, t('Açı 0 ile ±360 arasında olmalı.'), true); return true; } go(a); return true; };
    ask(t('Kapsanan açıyı belirtin'), { inputKind: 'angle', angle: 'rot', points: true, onValue: (d) => chk(d * D2R), onPoint: (p) => chk(norm(tl.c ? ang(tl.c, p) - ang(tl.c, tl.s) : ang(tl.s, p))) });
  }

  const start = () => ask(t('Yayın başlangıç noktasını belirtin'), {
    keywords: [KW.center],
    onPoint: (p) => { tl.s = p; second(); },
    onKeyword: () => askCenter(() => ask(t('Yayın başlangıç noktasını belirtin'), { onPoint: (p) => { tl.s = p; centerEnd(); } })),
    onEnter: () => { // AutoCAD: son çizgi/yayın ucundan teğet yay
      const L = getLast(ed);
      if (!L) return noLast(ed);
      tl.s = L.p;
      point(CTRL_END, (p, ev) => flip({ q: p, b: tangentBulge(L.p, L.dir, p) }, ev));
      return true;
    },
  });
  const second = () => ask(t('Yayın ikinci noktasını belirtin'), {
    keywords: [KW.center, KW.end],
    onPoint: (m) => { tl.m = m; point(t('Yayın bitiş noktasını belirtin'), (p) => ({ q: p, b: bulge3(tl.s, m, p) })); },
    onKeyword: (id) => {
      if (id === 'center') { askCenter(centerEnd); return; }
      ask(t('Yayın bitiş noktasını belirtin'), { onPoint: (p) => { tl.e = p; endOpts(); } });
    },
  });
  function askCenter(next) { ask(t('Yayın merkez noktasını belirtin'), { onPoint: (p) => { tl.c = p; next(); } }); }
  function centerEnd() {
    point(CTRL_END, (p, ev) => centerArc(tl.s, tl.c, p, !!ev?.ctrlKey), {
      keywords: [KW.angle, KW.chord],
      onKeyword: (id) => {
        if (id === 'angle') { angle((a) => done(about(a))); return; }
        const go = (L) => {
          const r = dist(tl.c, tl.s);
          if (!L || Math.abs(L) > 2 * r + 1e-9) { msg(ed, t('Kiriş çaptan uzun olamaz'), true); return true; }
          const w = 2 * Math.asin(Math.min(1, Math.abs(L) / (2 * r)));
          done(about(L > 0 ? w : TAU - w)); return true; // eksi kiriş: büyük yay
        };
        ask(t('Kiriş uzunluğunu belirtin'), { inputKind: 'distance', points: true, onValue: go, onPoint: (p) => go(dist(tl.s, p)) });
      },
    });
  }
  function endOpts() {
    point(t('Yayın merkez noktasını belirtin (yönü değiştirmek için Ctrl basılı tutun)'), (p, ev) => centerArc(tl.s, p, tl.e, !!ev?.ctrlKey), {
      keywords: [KW.angle, KW.direction, KW.radiusR],
      onKeyword: (id) => {
        if (id === 'angle') { angle((a) => done({ q: tl.e, b: Math.tan(a / 4) })); return; }
        if (id === 'direction') {
          const fn = (p) => ({ q: tl.e, b: tangentBulge(tl.s, ang(tl.s, p), tl.e) });
          ask(t('Yayın başlangıç noktasındaki teğet yönünü belirtin'), { inputKind: 'angle', points: true, onValue: (d) => { done({ q: tl.e, b: tangentBulge(tl.s, d * D2R + ucsA(ed), tl.e) }); return true; }, onPoint: (p) => done(fn(p)) });
          tl.fn = fn;
          return;
        }
        const go = (r) => {
          const L = dist(tl.s, tl.e);
          if (!r || L > 2 * Math.abs(r) + 1e-9) { msg(ed, t('Bu yarıçap uçlar arasındaki uzaklık için çok küçük'), true); return true; }
          const h = Math.asin(Math.min(1, L / (2 * Math.abs(r))));
          done({ q: tl.e, b: Math.tan((r > 0 ? h : Math.PI - h) / 2) }); return true; // eksi yarıçap: büyük yay
        };
        ask(t('Yayın yarıçapını belirtin'), { inputKind: 'distance', points: true, onValue: go, onPoint: (p) => go(dist(tl.e, p)) });
      },
    });
  }
  return promptTool(ed, {
    s: null, c: null, m: null, e: null, fn: null,
    base: () => tl.c || tl.m || tl.e || tl.s,
    start(tt) { tl = tt; start(); },
    preview(ctx, r, c) {
      const b = tl.base();
      if (b) linePath(ctx, r, [b, c]);
      const k = tl.fn && tl.s ? tl.fn(c) : null, a = k?.b ? arcFromBulge(tl.s, k.q, k.b) : null;
      if (a) previewEntity(ctx, r, ed, ent(a));
    },
  });
}

// ==================== ELLIPSE ====================
export function ellipseTool(ed) {
  const S = { arc: false, o: null, a: null, p1: null, g: null, s: null, stage: '' };
  let tl;
  const ask = (text, opts) => prompt(ed, tl, text, { title: S.arc ? t('ELİPS (yay)') : t('ELİPS'), ...opts });
  /** Öteki yarı eksen uzunluğu r2 → {major, ratio, swap} (r2 daha uzunsa büyük eksen odur) */
  function shape(r2) {
    const mx = S.a[0] - S.o[0], my = S.a[1] - S.o[1], L = Math.hypot(mx, my);
    if (!(L > 0) || !(r2 > 0)) return null;
    return r2 > L ? { major: [(-my / L) * r2, (mx / L) * r2], ratio: L / r2, swap: true } : { major: [mx, my], ratio: r2 / L, swap: false };
  }
  const ent = (g, s = 0, e = TAU) => ({ type: 'ELLIPSE', ...ed.newEntityProps(), center: XY(S.o), majorAxisEndPoint: XY(g.major), axisRatio: g.ratio, startAngle: s, endAngle: e, extrusionDirection: UP });
  const other = (p) => { const d = [S.a[0] - S.o[0], S.a[1] - S.o[1]], L = Math.hypot(...d) || 1; return Math.abs(((p[0] - S.o[0]) * -d[1] + (p[1] - S.o[1]) * d[0]) / L); };

  function first() {
    ask(S.arc ? t('Elips yayının eksen uç noktasını belirtin') : t('Elipsin eksen uç noktasını belirtin'), {
      keywords: [...(S.arc ? [KW.center] : [KW.arc, KW.center]), ...(isIso(ed) ? [KW.isocircle] : [])],
      onPoint: (p) => { S.p1 = p; ask(t('Eksenin diğer uç noktasını belirtin'), { onPoint: (q) => { if (!(dist(p, q) > 0)) return; S.o = mid(p, q); S.a = p; minor(); } }); },
      onKeyword: (id) => {
        if (id === 'arc') { S.arc = true; first(); return; }
        if (id === 'isocircle') { ask(t('İzometrik dairenin merkezini belirtin'), { onPoint: (o) => { S.o = o; isoRadius(false); } }); return; }
        ask(S.arc ? t('Elips yayının merkezini belirtin') : t('Elipsin merkezini belirtin'), { onPoint: (o) => { S.o = o; ask(t('Eksenin uç noktasını belirtin'), { onPoint: (q) => { if (!(dist(o, q) > 0)) return; S.a = q; minor(); } }); } });
      },
    });
  }
  /** r6: izometrik daire — yarıçap / çap; düzlem F5 ile değişirse önizleme de değişir */
  function isoRadius(dia) {
    S.stage = 'iso';
    const go = (v) => { const g = isoCircle(ed, dia ? v / 2 : v); S.a = [S.o[0] + g.major[0], S.o[1] + g.major[1]]; finish(g); return true; };
    ask(dia ? t('İzometrik dairenin çapını belirtin') : t('İzometrik dairenin yarıçapını belirtin'), {
      keywords: dia ? [] : [KW.diameter], inputKind: 'distance', points: true, positive: true,
      onValue: go, onPoint: (p) => { if (dist(S.o, p) > 0) go(dist(S.o, p)); }, onKeyword: () => isoRadius(true),
    });
  }
  function minor() {
    S.stage = 'minor';
    ask(t('Diğer eksene uzaklığı belirtin'), {
      keywords: [KW.rotationD], inputKind: 'distance', points: true, positive: true,
      onValue: (v) => { finish(shape(v)); return true; },
      onPoint: (p) => finish(shape(other(p))),
      onKeyword: () => {
        const go = (d) => {
          const k = Math.abs(Math.cos(d * D2R));
          if (k < 0.01) { msg(ed, t('Döndürme açısı 0 ile 89,4 derece arasında olmalı'), true); return true; }
          finish(shape(dist(S.o, S.a) * k)); return true;
        };
        ask(t('Ana eksen etrafındaki döndürmeyi belirtin'), { inputKind: 'angle', angle: 'size', points: true, onValue: go, onPoint: (p) => go((ang(S.o, p) - ang(S.o, S.a)) / D2R) });
      },
    });
  }
  function finish(g) {
    if (!g) { msg(ed, t('Eksen uzunluğu sıfır olamaz'), true); return; }
    S.g = g;
    if (S.arc) { startAngle(false); return; }
    ed.doc.addEntities(t('Elips'), [gv(ed, 'PELLIPSE') === 1 ? ellipsePoly(S.o, g.major, g.ratio, ed.newEntityProps()) : ent(g)]);
    ed.finishTool();
  }
  // Yazılan açı ilk belirtilen eksen ucundan ölçülür; varlıktaki açı büyük eksene göre elips parametresidir
  const dirOf = (g) => ang([0, 0], g.major);
  const toParam = (world) => { const d = world - dirOf(S.g); return norm(Math.atan2(Math.sin(d) / S.g.ratio, Math.cos(d))); };
  const byAngle = (d) => toParam(ang(S.o, S.a) + d * D2R);
  const byParam = (d) => norm(d * D2R - (S.g.swap ? Math.PI / 2 : 0));
  function startAngle(par) {
    S.stage = 'arc';
    const set = (u) => { S.s = u; endAngle(par); };
    ask(par ? t('Başlangıç parametresini belirtin') : t('Başlangıç açısını belirtin'), {
      keywords: [par ? KW.angle : KW.parameter], inputKind: 'angle', angle: 'rot', points: true,
      onValue: (d) => { set(par ? byParam(d) : byAngle(d)); return true; }, onPoint: (p) => set(toParam(ang(S.o, p))),
      onKeyword: () => startAngle(!par),
    });
  }
  function endAngle(par) {
    const end = (e) => {
      if (Math.abs(norm(e - S.s + 1e-9) - 1e-9) < 1e-9) { msg(ed, t('Başlangıç ve bitiş aynı olamaz'), true); return true; }
      ed.doc.addEntities(t('Elips'), [ent(S.g, S.s, e)]); ed.finishTool(); return true;
    };
    const viaPoint = (p) => end(toParam(ang(S.o, p)));
    ask(par ? t('Bitiş parametresini belirtin') : t('Bitiş açısını belirtin'), {
      keywords: [par ? KW.angle : KW.parameter, KW.included], inputKind: 'angle', angle: 'rot', points: true,
      onValue: (d) => end(par ? byParam(d) : byAngle(d)), onPoint: viaPoint,
      onKeyword: (id) => {
        if (id !== 'included') { endAngle(!par); return; }
        const w0 = dirOf(S.g) + Math.atan2(Math.sin(S.s) * S.g.ratio, Math.cos(S.s)); // başlangıcın dünya doğrultusu
        ask(t('Yay için kapsanan açıyı belirtin'), { inputKind: 'angle', angle: 'rot', points: true, default: 180, onValue: (d) => end(toParam(w0 + d * D2R)), onPoint: viaPoint });
      },
    });
  }
  return promptTool(ed, {
    base: () => S.o || S.p1,
    start(tt) { tl = tt; first(); },
    preview(ctx, r, c) {
      const b = tl.base(); if (b) linePath(ctx, r, [b, c]);
      if (S.stage === 'minor') { const g = shape(other(c)); if (g) previewEntity(ctx, r, ed, ent(g)); }
      if (S.stage === 'iso' && dist(S.o, c) > 0) previewEntity(ctx, r, ed, ent(isoCircle(ed, dist(S.o, c))));
      if (S.stage === 'arc') previewEntity(ctx, r, ed, S.s == null ? ent(S.g) : ent(S.g, S.s, toParam(ang(S.o, c))));
    },
  });
}

// ==================== RECTANG ====================
export function rectTool(ed) {
  const title = t('DİKDÖRTGEN');
  // Oturum boyunca hatırlanan ayarlar (AutoCAD gibi)
  const o = (ed.app.rectOpts ||= {});
  for (const [k, v] of Object.entries({ fillet: 0, ch1: 0, ch2: 0, width: 0, len: 10, wid: 10, rot: 0, elev: 0, thick: 0, area: 100 })) o[k] ??= v;
  let tl;
  const modes = () => [
    o.ch1 || o.ch2 ? t('Pah={a}×{b}', { a: fmt(o.ch1), b: fmt(o.ch2) }) : '',
    o.elev ? t('Kot={v}', { v: fmt(o.elev) }) : '',
    o.fillet ? t('Yuvarla={r}', { r: fmt(o.fillet) }) : '',
    o.thick ? t('Kalınlık={v}', { v: fmt(o.thick) }) : '',
    o.width ? t('Genişlik={w}', { w: fmt(o.width) }) : '',
    o.rot ? t('Döndürme={v}°', { v: fmt(o.rot) }) : '',
  ].filter(Boolean).join(', ');
  const ttl = () => (modes() ? `${title} (${modes()})` : title);
  const any = (text, def, set) => prompt(ed, tl, text, distOpts(ed, tl, { title, default: def, onValue: (v) => { set(v); return true; } }));
  const min0 = (text, def, set) => prompt(ed, tl, text, distOpts(ed, tl, { title, default: def, onValue: nonNeg(ed, set) }));
  const pos = (text, def, set) => prompt(ed, tl, text, distOpts(ed, tl, { title, default: def, positive: true, onValue: (v) => { set(v); return true; } }));
  const first = () => prompt(ed, tl, t('İlk köşe noktasını belirtin'), {
    title: ttl(), keywords: [KW.chamfer, KW.elevation, KW.fillet, KW.thickness, KW.width],
    onPoint: (p) => { tl.pts = [p]; second(); },
    onKeyword: (id) => {
      if (id === 'chamfer') min0(t('Dikdörtgenler için ilk pah mesafesini belirtin'), o.ch1, (v) => { o.ch1 = v; min0(t('Dikdörtgenler için ikinci pah mesafesini belirtin'), o.ch2 || o.ch1, (w) => { o.ch2 = w; o.fillet = 0; first(); }); });
      else if (id === 'elevation') any(t('Dikdörtgenler için kotu belirtin'), o.elev, (v) => { o.elev = v; first(); });
      else if (id === 'fillet') min0(t('Dikdörtgenler için yuvarlatma yarıçapını belirtin'), o.fillet, (v) => { o.fillet = v; if (v) { o.ch1 = 0; o.ch2 = 0; } first(); });
      else if (id === 'thickness') any(t('Dikdörtgenler için kalınlığı belirtin'), o.thick, (v) => { o.thick = v; first(); });
      else min0(t('Dikdörtgenler için çizgi genişliğini belirtin'), o.width, (v) => { o.width = v; first(); });
    },
  });
  const second = () => {
    tl.dim = false;
    prompt(ed, tl, t('Diğer köşe noktasını belirtin'), {
      title: ttl(), keywords: [KW.area, KW.dimensions, KW.rotationR],
      onPoint: (p) => make(tl.pts[0], p),
      onKeyword: (id) => {
        if (id === 'dimensions') pos(t('Dikdörtgenlerin uzunluğunu belirtin'), o.len, (L) => { o.len = L; pos(t('Dikdörtgenlerin genişliğini belirtin'), o.wid, (W) => { o.wid = W; place(); }); });
        else if (id === 'rotation') rotation();
        else prompt(ed, tl, t('Geçerli birimlerde dikdörtgenin alanını girin'), { title, inputKind: 'real', positive: true, default: o.area, onValue: (A) => { o.area = A; byArea(A); return true; } });
      },
    });
  };
  const setDir = (p, q) => { if (dist(p, q) > 0) o.rot = +((ang(p, q) - ucsA(ed)) / D2R).toFixed(9); second(); };
  function rotation() {
    prompt(ed, tl, t('Döndürme açısını belirtin'), {
      title, keywords: [KW.pickPoints], inputKind: 'angle', points: true, default: o.rot,
      onValue: (d) => { o.rot = d; second(); return true; },
      onPoint: (p) => setDir(tl.pts[0], p),
      onKeyword: () => prompt(ed, tl, t('İlk noktayı belirtin'), { title, onPoint: (p) => prompt(ed, tl, t('İkinci noktayı belirtin'), { title, onPoint: (q) => setDir(p, q) }) }),
    });
  }
  /** Alan + bir kenar; pah/yuvarlatmada kesilen köşeler hesaba katılır (AutoCAD) */
  function byArea(A) {
    const corner = o.fillet ? (4 - Math.PI) * o.fillet ** 2 : 2 * o.ch1 * o.ch2;
    prompt(ed, tl, t('Dikdörtgen boyutları neye göre hesaplansın'), { title, or: false, keywords: [KW.recLength, KW.width], default: 'length', inputKind: 'keyword', onKeyword: (id) => {
      if (id === 'length') pos(t('Dikdörtgenin uzunluğunu girin'), o.len, (L) => { o.len = L; o.wid = (A + corner) / L; drawNow(); });
      else pos(t('Dikdörtgenin genişliğini girin'), o.wid, (W) => { o.wid = W; o.len = (A + corner) / W; drawNow(); });
    } });
  }
  /** Alan: AutoCAD köşe sormaz, dikdörtgen ilk köşeden +X/+Y yönünde (döndürülmüş eksenlerde) çizilir */
  const drawNow = () => make(tl.pts[0], fromF(tl.pts[0], [o.len, o.wid]));
  /** Boyutlar: dört olası konumdan biri gösterilir */
  function place() { tl.dim = true; prompt(ed, tl, t('Diğer köşe noktasını belirtin'), { title: ttl(), onPoint: (p) => make(tl.pts[0], dimCorner(p)) }); }
  // Dikdörtgen eksenleri: UCS + döndürme
  const frame = () => ucsA(ed) + o.rot * D2R;
  const toF = (a, p) => { const w = frame(), c = Math.cos(w), s = Math.sin(w), x = p[0] - a[0], y = p[1] - a[1]; return w ? [x * c + y * s, -x * s + y * c] : [x, y]; };
  const fromF = (a, u) => { const w = frame(), c = Math.cos(w), s = Math.sin(w); return w ? [a[0] + u[0] * c - u[1] * s, a[1] + u[0] * s + u[1] * c] : [a[0] + u[0], a[1] + u[1]]; };
  /** Boyutlar: köşe imlecin bulunduğu çeyreğe göre */
  const dimCorner = (p) => { const a = tl.pts[0], u = toF(a, p); return fromF(a, [u[0] < 0 ? -o.len : o.len, u[1] < 0 ? -o.wid : o.wid]); };
  const corners = (a, p) => { const u = toF(a, p); return [[a[0], a[1]], fromF(a, [u[0], 0]), [p[0], p[1]], fromF(a, [0, u[1]])]; };
  function make(a, p) {
    const { vertices, note } = rectVertices(corners(a, p), o), u = toF(a, p);
    if (Math.abs(u[0]) < 1e-12 || Math.abs(u[1]) < 1e-12) { msg(ed, t('Dikdörtgenin kenarı sıfır olamaz'), true); return; }
    if (note) msg(ed, note);
    ed.doc.addEntities(t('Dikdörtgen'), [{ type: 'LWPOLYLINE', ...ed.newEntityProps(), flag: 1 | plineGen(ed), constantWidth: o.width || 0, vertices, ...(o.elev ? { elevation: o.elev } : {}), ...(o.thick ? { thickness: o.thick } : {}) }]);
    ed.finishTool(t('Dikdörtgen: {w} × {h} {unit}', { w: uL(ed, Math.abs(u[0])), h: uL(ed, Math.abs(u[1])), unit: uU(ed) }));
  }
  return promptTool(ed, {
    pts: [], dim: false,
    base: () => tl.pts[0],
    start(tt) { tl = tt; first(); },
    preview(ctx, r, c) {
      if (!tl.pts.length) return;
      previewEntity(ctx, r, ed, { type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 0, vertices: rectVertices(corners(tl.pts[0], tl.dim ? dimCorner(c) : c), o).vertices });
    },
  });
}

// ==================== POLYGON ====================
export function polygonTool(ed) {
  const title = t('ÇOKGEN');
  let tl;
  const ask = (text, opts) => prompt(ed, tl, text, { title, ...opts });
  /** R0: yarıçap (I: köşe, C: kenar ortası uzaklığı); a: köşe (I) ya da kenar ortası (C) doğrultusu; null: alt kenar yatay */
  function ring(R0, a) {
    const n = tl.n, h = Math.PI / n, R = tl.mode === 'C' ? R0 / Math.cos(h) : R0;
    const a0 = a == null ? ucsA(ed) - Math.PI / 2 + h : a + (tl.mode === 'C' ? h : 0);
    return Array.from({ length: n }, (_, i) => polar(tl.c, a0 + (i * TAU) / n, R));
  }
  function byEdge(p, q) {
    const out = [p, q], L = dist(p, q);
    let d = ang(p, q);
    while (out.length < tl.n) { d += TAU / tl.n; out.push(polar(out.at(-1), d, L)); }
    return out;
  }
  const ent = (pts) => ({ type: 'LWPOLYLINE', ...ed.newEntityProps(), flag: 1 | plineGen(ed), constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
  const add = (pts) => { ed.doc.addEntities(t('Çokgen'), [ent(pts)]); ed.finishTool(); return true; };
  const sides = () => ask(t('Kenar sayısını girin'), { inputKind: 'int', default: gv(ed, 'POLYSIDES'), onValue: (n) => {
    if (!(n >= 3 && n <= 1024)) { msg(ed, t('Kenar sayısı 3 ile 1024 arasında olmalı'), true); return true; }
    sv(ed, 'POLYSIDES', n); tl.n = n; center(); return true;
  } });
  const center = () => ask(t('Çokgenin merkezini belirtin'), {
    keywords: [KW.edge],
    onPoint: (p) => { tl.c = p; option(); },
    onKeyword: () => ask(t('Kenarın ilk uç noktasını belirtin'), { onPoint: (p) => { tl.e = p; ask(t('Kenarın ikinci uç noktasını belirtin'), { onPoint: (q) => { if (dist(p, q) > 0) add(byEdge(p, q)); } }); } }),
  });
  const option = () => ask(t('Bir seçenek girin'), {
    or: false, inputKind: 'keyword', keywords: [KW.inscribed, KW.circumscribed], default: ed.app.polyMode === 'C' ? 'circumscribed' : 'inscribed',
    onKeyword: (id) => {
      tl.mode = ed.app.polyMode = id === 'circumscribed' ? 'C' : 'I';
      tl.rad = true;
      ask(t('Çemberin yarıçapını belirtin'), { inputKind: 'distance', points: true, positive: true, onValue: (r) => add(ring(r, null)), onPoint: (p) => { if (dist(tl.c, p) > 0) add(ring(dist(tl.c, p), ang(tl.c, p))); } });
    },
  });
  return promptTool(ed, {
    n: 0, c: null, e: null, mode: 'I', rad: false,
    base: () => tl.c || tl.e,
    start(tt) { tl = tt; sides(); },
    preview(ctx, r, c) {
      if (tl.rad && dist(tl.c, c) > 0) previewEntity(ctx, r, ed, ent(ring(dist(tl.c, c), ang(tl.c, c))));
      else if (tl.e && dist(tl.e, c) > 0) previewEntity(ctx, r, ed, ent(byEdge(tl.e, c)));
    },
  });
}

// ==================== SPLINE ====================
export function splineTool(ed) {
  const title = t('SPLINE');
  const S = { t0: null, t1: null, tol: 0 };
  let tl;
  const isCV = () => gv(ed, 'SPLMETHOD') === 1;
  const show = () => msg(ed, isCV() ? t('Geçerli ayarlar: Yöntem=CV  Derece={d}', { d: gv(ed, 'SPLDEGREE') })
    : t('Geçerli ayarlar: Yöntem=Uydurma  Düğümler={k}', { k: [tc('spline', 'Kiriş'), t('Merkezcil'), t('Eşit')][gv(ed, 'SPLKNOTS')] }));
  const ask = (text, opts) => prompt(ed, tl, text, { title, ...opts });
  function shape(pts, closed) {
    if (isCV()) return { ...cvSpline(pts, gv(ed, 'SPLDEGREE'), closed), fitPoints: [], numberOfFitPoints: 0 };
    const o = { knots: gv(ed, 'SPLKNOTS'), t0: S.t0, t1: S.t1, closed };
    const g = fitSpline(fitWithTolerance(pts, S.tol, o), o);
    // tolerans varsa eğri uydurma noktalarından geçmez: yalnız kontrol noktaları saklanır
    return g && { ...g, fitPoints: S.tol ? [] : pts.map(XY), numberOfFitPoints: S.tol ? 0 : pts.length };
  }
  const ent = (pts, closed) => { const g = shape(pts, closed); return g && { type: 'SPLINE', ...ed.newEntityProps(), flag: 8 | (closed ? 1 : 0), ...g }; };
  function done(closed = false) {
    const e = tl.pts.length >= 2 ? ent(tl.pts, closed) : null;
    if (e) ed.doc.addEntities('Spline', [e]);
    ed.finishTool();
  }
  const setVar = (n, v) => { sv(ed, n, v); show(); first(); };
  const first = () => ask(t('İlk noktayı belirtin'), {
    keywords: isCV() ? [KW.method, KW.degree, KW.object] : [KW.method, KW.knots, KW.object],
    onPoint: (p) => { tl.pts = [p]; next(); },
    onKeyword: (id) => {
      if (id === 'method') ask(t('Spline oluşturma yöntemini girin'), { or: false, inputKind: 'keyword', keywords: [KW.fit, KW.cv], default: isCV() ? 'cv' : 'fit', onKeyword: (k) => setVar('SPLMETHOD', k === 'cv' ? 1 : 0) });
      else if (id === 'knots') ask(t('Düğüm parametrelemesini girin'), { or: false, inputKind: 'keyword', keywords: [KW.kChord, KW.kSquare, KW.kUniform], default: ['chord', 'sqrt', 'uniform'][gv(ed, 'SPLKNOTS')], onKeyword: (k) => setVar('SPLKNOTS', { chord: 0, sqrt: 1, uniform: 2 }[k]) });
      else if (id === 'degree') ask(t('Spline derecesini girin'), { inputKind: 'int', default: gv(ed, 'SPLDEGREE'), onValue: (d) => { if (!(d >= 1 && d <= 5)) msg(ed, t('Derece 1 ile 5 arasında olmalı'), true); else setVar('SPLDEGREE', d); return true; } });
      else object();
    },
  });
  function object() {
    ask(t('Spline uydurulmuş polyline seçin'), { inputKind: 'pick', onEnter: () => ed.finishTool(), onPoint: (p) => {
      const id = pickType(ed, p, ['LWPOLYLINE', 'POLYLINE2D']);
      const e = id != null && polyToSpline(ed.doc.items.get(id).e, gv(ed, 'SPLINETYPE'));
      if (!e) { msg(ed, t('Yalnız PEDIT Spline ile uydurulmuş polyline dönüştürülebilir'), true); return; }
      ed.doc.commit(t('Spline’a dönüştür'), [{ id, before: structuredClone(ed.doc.items.get(id).e), after: e }]);
      ed.finishTool();
    } });
  }
  const askTan = (text, set) => ask(text, angOpts(ed, tl, { title, onValue: (a) => { set([Math.cos(a), Math.sin(a)]); return true; } }));
  function next() {
    const n = tl.pts.length;
    const kw = isCV() ? (n > 2 ? [KW.close, KW.undo] : n > 1 ? [KW.undo] : [])
      : n === 1 ? [KW.startTan, KW.tolerance] : [KW.endTan, KW.tolerance, KW.undo, n > 2 ? KW.close : null];
    ask(t('Sonraki noktayı girin'), {
      keywords: kw,
      onPoint: (p) => { if (dist(p, tl.pts.at(-1)) > 1e-12) tl.pts.push(p); next(); },
      onEnter: () => done(),
      onKeyword: (id) => {
        if (id === 'undo') { tl.pts.pop(); ed.lastPoint = tl.pts.at(-1); next(); } else if (id === 'close') done(true);
        else if (id === 'tolerance') ask(t('Uydurma toleransını belirtin'), distOpts(ed, tl, { title, default: S.tol, onValue: nonNeg(ed, (v) => { S.tol = v; next(); }) }));
        else if (n === 1) askTan(t('Başlangıç teğetini belirtin'), (v) => { S.t0 = v; next(); });
        else askTan(t('Bitiş teğetini belirtin'), (v) => { S.t1 = v; done(); });
      },
    });
  }
  return promptTool(ed, {
    pts: [],
    base: () => tl.pts.at(-1),
    start(tt) { tl = tt; show(); first(); },
    preview(ctx, r, c) { if (!tl.pts.length || dist(tl.pts.at(-1), c) < 1e-12) return; const e = ent([...tl.pts, c], false); if (e) previewEntity(ctx, r, ed, e); },
  });
}

// ==================== XLINE / RAY ====================
export function xlineTool(ed) {
  const title = t('SONSUZ ÇİZGİ');
  let tl;
  const ask = (text, opts) => { tl.fn = null; prompt(ed, tl, text, { title, ...opts }); };
  const ent = (p, a) => ({ type: 'XLINE', ...ed.newEntityProps(), firstPoint: XY(p), unitDirection: { x: Math.cos(a), y: Math.sin(a), z: 0 } });
  const add = (r) => { if (r) ed.doc.addEntities('XLINE', [ent(...r)]); };
  const finish = () => ed.finishTool();
  /** "Geçeceği noktayı belirtin" (Enter'a kadar yinelenir): fn(p) → [nokta, açı] | null */
  function through(fn) { ask(t('Geçeceği noktayı belirtin'), { onPoint: (p) => add(fn(p)), onEnter: finish }); tl.fn = fn; }
  const first = () => ask(t('Bir nokta belirtin'), {
    keywords: [KW.hor, KW.ver, KW.ang, KW.bisect, KW.offset],
    onPoint: (o) => { tl.o = o; through((p) => (dist(o, p) > 0 ? [o, ang(o, p)] : null)); },
    onKeyword: (id) => {
      if (id === 'hor') through((p) => [p, ucsA(ed)]);
      else if (id === 'ver') through((p) => [p, ucsA(ed) + Math.PI / 2]);
      else if (id === 'ang') askAng();
      else if (id === 'bisect') bisect();
      else offset();
    },
  });
  function askAng() {
    const text = t('Sonsuz çizginin açısını girin');
    ask(text, {
      ...angOpts(ed, tl, { title, onValue: (a) => { through((p) => [p, a]); return true; } }), keywords: [KW.reference], default: 0,
      onKeyword: () => pickLine((a, b) => ask(text, { inputKind: 'angle', angle: 'rot', default: 0, onValue: (d) => { through((p) => [p, ang(a, b) + d * D2R]); return true; } })),
    });
  }
  /** Çizgi, polyline kenarı, XLINE ya da RAY seçimi → iki noktası */
  function pickLine(go) {
    ask(t('Bir çizgi nesnesi seçin'), { inputKind: 'pick', onEnter: finish, onPoint: (p) => {
      const id = refPick(ed, p, ['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'XLINE', 'RAY']);
      const e = id != null ? ed.doc.items.get(id).e : null;
      const g = isInf(e) && infEntity(e);
      if (g) { go([g.x, g.y], [g.x + g.dx, g.y + g.dy]); return; }
      const s = e && pieceEntity(e, p);
      if (s?.type !== 'LINE') { msg(ed, t('Çizgi veya polyline seçin')); return; }
      go([s.startPoint.x, s.startPoint.y], [s.endPoint.x, s.endPoint.y]);
    } });
  }
  function bisect() {
    ask(t('Açının köşe noktasını belirtin'), { onPoint: (v) => {
      tl.o = v;
      ask(t('Açının başlangıç noktasını belirtin'), { onPoint: (s) => {
        const fn = (e) => { const a0 = ang(v, s); return [v, a0 + norm(ang(v, e) - a0) / 2]; };
        ask(t('Açının bitiş noktasını belirtin'), { onPoint: (e) => add(fn(e)), onEnter: finish }); tl.fn = fn;
      } });
    } });
  }
  function offset() {
    const d0 = gv(ed, 'OFFSETDIST');
    const again = (d) => pickLine((a, b) => {
      const w = ang(a, b);
      const fn = (p) => { const h = (p[0] - a[0]) * -Math.sin(w) + (p[1] - a[1]) * Math.cos(w); return h ? [polar(a, w + Math.PI / 2, d > 0 ? Math.sign(h) * d : h), w] : null; };
      ask(d > 0 ? t('Ötelenecek tarafı belirtin') : t('Geçeceği noktayı belirtin'), { onPoint: (p) => { const r = fn(p); if (r) { add(r); again(d); } } });
      tl.fn = fn;
    });
    const set = (d) => { sv(ed, 'OFFSETDIST', d); again(d); return true; };
    ask(t('Öteleme mesafesini belirtin'), { ...distOpts(ed, tl, { title, positive: true, onValue: set }), keywords: [KW.through], default: d0 > 0 ? d0 : 'through', onKeyword: () => set(-1) });
  }
  return promptTool(ed, {
    o: null, fn: null,
    base: () => tl.o,
    start(tt) { tl = tt; first(); },
    preview(ctx, r, c) { const k = tl.fn?.(c); if (k) previewEntity(ctx, r, ed, ent(...k)); },
  });
}
export function rayTool(ed) {
  const title = t('IŞIN');
  let tl;
  const ent = (o, p) => { const a = ang(o, p); return { type: 'RAY', ...ed.newEntityProps(), firstPoint: XY(o), unitDirection: { x: Math.cos(a), y: Math.sin(a), z: 0 } }; };
  return promptTool(ed, {
    pts: [],
    base: () => tl.pts[0],
    start(tt) {
      tl = tt;
      prompt(ed, tl, t('Başlangıç noktasını belirtin'), { title, onPoint: (o) => {
        tl.pts = [o];
        prompt(ed, tl, t('Geçeceği noktayı belirtin'), { title, onPoint: (p) => { if (dist(o, p) > 0) ed.doc.addEntities('RAY', [ent(o, p)]); }, onEnter: () => ed.finishTool() });
      } });
    },
    preview(ctx, r, c) { if (tl.pts.length && dist(tl.pts[0], c) > 0) previewEntity(ctx, r, ed, ent(tl.pts[0], c)); },
  });
}

// ==================== POINT ====================
export function pointTool(ed) {
  return promptTool(ed, {
    start(tl) {
      msg(ed, t('Geçerli nokta kipleri: PDMODE={m}  PDSIZE={s}', { m: gv(ed, 'PDMODE'), s: fmt(gv(ed, 'PDSIZE')) }));
      prompt(ed, tl, t('Bir nokta belirtin'), { title: t('NOKTA'), onPoint: (p) => { ed.doc.addEntities(t('Nokta'), [{ type: 'POINT', ...ed.newEntityProps(), position: XY(p) }]); ed.finishTool(); } });
    },
  });
}

// ==================== DIVIDE / MEASURE ====================
/** Eğri üzerindeki noktanın kotu: eğimli çizgide ara değer; eğik düzlemde ve düz olmayan spline'da 0 */
function zOn(e) {
  if (e.type === 'LINE') {
    const a = e.startPoint, b = e.endPoint, dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy, z = a.z || 0, dz = (b.z || 0) - z;
    return (q) => (L > 0 ? z + (dz * ((q.x - a.x) * dx + (q.y - a.y) * dy)) / L : z);
  }
  const z = getElevation(e) || 0, flat = !isTiltedOcs(e) && [...(e.controlPoints || []), ...(e.fitPoints || [])].every((p) => (p.z || 0) === z);
  return () => (flat ? z : 0);
}
export function divideTool(ed, isMeasure) {
  const title = isMeasure ? t('ÖLÇÜYLE BÖL') : t('BÖL');
  const S = { id: null, pick: null, block: null, align: true };
  let tl;
  const ask = (text, opts) => prompt(ed, tl, text, { title, ...opts });
  const select = () => ask(isMeasure ? t('Ölçüyle bölünecek nesneyi seçin') : t('Bölünecek nesneyi seçin'), { inputKind: 'pick', onPoint: (p) => {
    const id = refPick(ed, p, [...CURVES, 'ELLIPSE', 'SPLINE']);
    if (id == null) { msg(ed, t('Çizgi, yay, daire, polyline, elips ya da spline seçin')); return; }
    S.id = id; S.pick = p; value(true);
  } });
  const value = (withBlock) => ask(isMeasure ? t('Parça uzunluğunu belirtin') : t('Parça sayısını girin'), {
    ...(isMeasure ? distOpts(ed, tl, { title, positive: true, onValue: make }) : { inputKind: 'int', onValue: (n) => {
      if (n >= 2 && n <= 32767) return make(n);
      msg(ed, t('Parça sayısı 2 ile 32767 arasında olmalı'), true); return true;
    } }),
    keywords: withBlock ? [KW.block] : [], onKeyword: askBlock,
  });
  const askBlock = () => ask(t('Eklenecek bloğun adını girin'), { inputKind: 'string', onValue: (s) => {
    const nm = [...ed.doc.blocks.keys()].find((k) => k.toUpperCase() === s.toUpperCase()) || s.toUpperCase();
    if (!ed.doc.blocks.has(nm) && !ensureSymbolBlock(ed.doc, nm)) { msg(ed, t('Blok bulunamadı: {v}', { v: s }), true); return true; }
    S.block = nm;
    ask(t('Blok nesneyle hizalansın mı?'), { inputKind: 'keyword', keywords: [KW.yes, KW.no], default: 'yes', onKeyword: (id) => { S.align = id === 'yes'; value(false); } });
    return true;
  } });
  /** Açık nesnenin uçları (MEASURE seçime yakın uçtan başlar) */
  function endsOf(e) {
    if (e.type === 'LINE') return [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]];
    const M = ocsMatrix(e); // aynalı / eğik düzlem: uçlar çizildikleri yerde
    if (e.type === 'ARC') return [e.startAngle, e.endAngle].map((a) => ocsApply(M, polar([e.center.x, e.center.y], a, e.radius)));
    if (e.vertices && !(e.flag & 1)) return [e.vertices[0], e.vertices.at(-1)].map((v) => ocsApply(M, [v.x, v.y]));
    return null;
  }
  function make(v) {
    const e = ed.doc.items.get(S.id)?.e;
    if (!e) { ed.finishTool(); return true; }
    const ends = isMeasure ? endsOf(e) : null;
    const fromEnd = !!ends && dist(S.pick, ends[1]) < dist(S.pick, ends[0]);
    const r = divideMeasure(e, isMeasure ? { d: v, fromEnd, blocks: ed.doc.blocks } : { n: v, blocks: ed.doc.blocks });
    if (r?.tooMany) { msg(ed, t('Parça sayısı 2 ile 32767 arasında olmalı'), true); return true; }
    if (!r || !r.points.length) { msg(ed, t('Nokta üretilemedi'), true); return true; }
    // nokta ve blok nesnenin üstündedir: kot ondan gelir, işaretsiz özelliklere geçerli ELEVATION ayrıca eklenmez
    const zAt = zOn(e), props = structuredClone(ed.newEntityProps()), sym = S.block && SYMBOLS.find((x) => x.name === S.block);
    const size = sym ? ed.app.symbolSize || +(ed.defaultTextHeight() * 3).toPrecision(2) : 1;
    const ents = r.points.map((q) => (S.block
      ? annoIns(ed.doc, { type: 'INSERT', ...props, layer: sym ? SYMBOL_LAYERS[sym.cat] || props.layer : props.layer, name: S.block, insertionPoint: { x: q.x, y: q.y, z: zAt(q) }, xScale: size, yScale: size, zScale: 1, rotation: S.align ? q.angle : 0 })
      : { type: 'POINT', ...props, position: { x: q.x, y: q.y, z: zAt(q) } }));
    ed.doc.addEntities(title, ents);
    ed.finishTool(S.block ? t('{n} blok yerleştirildi (yol {len})', { n: ents.length, len: fmt(r.length, 2) }) : t('{n} nokta yerleştirildi (yol {len})', { n: ents.length, len: fmt(r.length, 2) }));
    return true;
  }
  return promptTool(ed, { start(tt) { tl = tt; select(); } });
}
