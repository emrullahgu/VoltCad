// REVCLOUD (dikdörtgen, çokgen, serbest, nesne; yay uzunluğu, stil) ve DONUT — AutoCAD istem sırasıyla.
// Geometri (cloudFromPath) saftır; araçlar src/prompt.js istem API'sini kullanır. Belge: docs/features/komut-denetimi.md
import { t, tc } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { linePath, previewEntity, newId, fmt } from '../editor.js';
import { SYSVARS } from '../sysvars.js';
import { gv, sv } from '../cmdvars.js';
import { pathOf, pathLength, pointAt, donut } from '../modify2.js';
import { dist } from '../cmdgeom.js';
import { normalizeOcs } from '../document.js';
import { distOpts, msg, pickType, elevOf } from './util.js';
import { KW } from './kw.js';

const BULGE = 0.52; // yaklaşık 110° yay
const ARC_CHORD = (() => { const h = 2 * Math.atan(BULGE); return h / Math.sin(h); })(); // yay uzunluğu / kiriş
const CORNER = Math.PI / 9; // 20°'den keskin dönüş köşedir; bulut köşede bölünür
const MAX_ARCS = 20000;

export const RC = {
  arcLen: { key: 'Arc', en: 'Arc length', tr: 'Yay uzunluğu' },
  object: { key: 'Object', tr: 'Nesne' },
  rect: { key: 'Rectangular', tr: 'Dikdörtgen' },
  poly: { key: 'Polygonal', tr: 'Çokgen' },
  free: { key: 'Freehand', tr: 'serbEst' },
  style: { key: 'Style', tr: 'sTil' },
  modify: { key: 'Modify', tr: 'dÜzenle' },
  normal: { key: 'Normal', tr: 'NOrmal' },
  calligraphy: { key: 'Calligraphy', tr: 'Kaligrafi' },
};
export const RC_SETS = [[RC.arcLen, RC.object, RC.rect, RC.poly, RC.free, RC.style, RC.modify], [RC.normal, RC.calligraphy], [KW.yes, KW.no], [KW.undo]];

SYSVARS.define('REVCLOUDCREATEMODE', { type: 'int', scope: 'registry', init: 1, values: [0, 1, 2], desc: t('Revizyon bulutu çizim yöntemi (0 serbest, 1 dikdörtgen, 2 çokgen)') });
SYSVARS.define('REVCLOUDAPPROXARCLEN', { type: 'real', scope: 'session', init: 0, min: 0, desc: t('Revizyon bulutunun yaklaşık yay uzunluğu (0: görünüme göre)') });
SYSVARS.define('DONUTID', { type: 'real', scope: 'session', init: 0.5, min: 0, desc: t('Halkanın varsayılan iç çapı') });
SYSVARS.define('DONUTOD', { type: 'real', scope: 'session', init: 1, min: 0, desc: t('Halkanın varsayılan dış çapı') });

const segDist = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0; return dist(p, [a[0] + u * dx, a[1] + u * dy]); };
const area2 = (p) => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length], o = p[0]; s += (a[0] - o[0]) * (b[1] - o[1]) - (b[0] - o[0]) * (a[1] - o[1]); } return s; };

/**
 * Yol boyunca bulut köşeleri. pts: [[x, y]…] (kapalı yolda son nokta ilk noktayı yinelemeyebilir).
 * Kapalı yolda yaylar dışa, reverse ile içe bakar. Çok kısa yay uzunluğunda yay sayısı MAX_ARCS ile sınırlıdır (null).
 */
export function cloudFromPath(pts, { arc, closed = true, reverse = false, calligraphy = false } = {}) {
  let p = pts.filter((q, i) => !i || dist(q, pts[i - 1]) > 1e-12);
  if (closed && p.length > 1 && dist(p[0], p[p.length - 1]) <= 1e-9) p = p.slice(0, -1);
  if (p.length < (closed ? 3 : 2) || !(arc > 0)) return null;
  if (closed && area2(p) < 0) p.reverse();
  const n = p.length, turn = (a, b, c) => { const u = Math.atan2(b[1] - a[1], b[0] - a[0]), w = Math.atan2(c[1] - b[1], c[0] - b[0]); let d = Math.abs(w - u) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; return d; };
  let at = []; // köşe dizinleri
  for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) if (turn(p[(i - 1 + n) % n], p[i], p[(i + 1) % n]) > CORNER) at.push(i);
  if (!closed) at = [0, ...at, n - 1]; else if (!at.length) at = [0];
  const runs = [];
  for (let k = 0; k < at.length - (closed ? 0 : 1); k++) {
    const a = at[k], b = closed ? (at[k + 1] ?? at[0] + n) : at[k + 1], run = [];
    for (let i = a; i <= b; i++) run.push(p[i % n]);
    runs.push(run);
  }
  const chord = arc / ARC_CHORD, L = runs.map(pathLength);
  if (L.reduce((s, x) => s + x, 0) / chord > MAX_ARCS) return null;
  const v = [], b = reverse ? -BULGE : BULGE, w = calligraphy ? arc * 0.12 : 0;
  const add = (q) => v.push({ x: q[0], y: q[1], bulge: b, ...(w ? { startWidth: 0, endWidth: w } : {}) });
  runs.forEach((run, i) => {
    const k = Math.max(closed && runs.length === 1 ? 3 : 1, Math.round(L[i] / chord));
    for (let j = 0; j < k; j++) { const q = j ? pointAt(run, (L[i] * j) / k) : { x: run[0][0], y: run[0][1] }; add([q.x, q.y]); }
  });
  if (!closed) { const e = p[n - 1]; v.push({ x: e[0], y: e[1], bulge: 0 }); }
  return v;
}

/**
 * Bulutun (ya da başka bir polyline'ın) bir bölümünü yeni yolla değiştirir. path: ilk ve son noktası polyline'ın EN YAKIN köşesine oturur.
 * Dönüş: silinecek yanı seçilebilen adaylar [{vertices, erased: [[x, y]…]}]; kapalıda iki, açıkta bir aday. Kalan köşeler ve yayları değişmez.
 */
export function spliceCloud(e, path) {
  const V = e.vertices || [], n = V.length, closed = !!(e.flag & 1);
  if (n < 2 || path.length < 2) return [];
  const near = (p) => { let b = 0; for (let i = 1; i < n; i++) if (dist(p, [V[i].x, V[i].y]) < dist(p, [V[b].x, V[b].y])) b = i; return b; };
  let i = near(path[0]), j = near(path.at(-1)), way = path.map((p) => [p[0], p[1]]);
  if (i === j) return [];
  way[0] = [V[i].x, V[i].y]; way[way.length - 1] = [V[j].x, V[j].y];
  const bulged = V.filter((v) => v.bulge), sign = bulged.reduce((s, v) => s + Math.sign(v.bulge), 0) < 0;
  let len = 0; for (const [k, v] of V.entries()) if (v.bulge) { const w = V[(k + 1) % n], h = 2 * Math.atan(Math.abs(v.bulge)), c = Math.hypot(w.x - v.x, w.y - v.y); len += (c * h) / Math.sin(h); }
  const arc = bulged.length ? len / bulged.length : pathLength(way) / 8; // yeni yaylar eskilerle aynı boydadır
  const calligraphy = V.some((v) => v.endWidth > 0 && !(v.startWidth > 0));
  const range = (a, b) => { const o = []; for (let k = a; k !== b; k = (k + 1) % n) o.push(structuredClone(V[k])); return o; }; // [a, b)
  const cloud = (w) => cloudFromPath(w, { arc, closed: false, reverse: sign, calligraphy })?.slice(0, -1);
  const one = (from, to, w) => { const c = cloud(w); return c && { vertices: [...c, ...range(to, from)], erased: [...range(from, to), V[to]].map((v) => [v.x, v.y]) }; };
  if (closed) return [one(i, j, way), one(j, i, [...way].reverse())].filter(Boolean);
  if (i > j) { [i, j] = [j, i]; way = way.reverse(); }
  const c = cloud(way);
  return c ? [{ vertices: [...structuredClone(V.slice(0, i)), ...c, ...structuredClone(V.slice(j))], erased: [] }] : [];
}

/** Görünüme göre varsayılan yay uzunluğu (iki anlamlı basamak) */
function autoArc(ed) {
  const r = ed.r, s = r.view?.s || 1;
  return +((Math.hypot(r.W || 800, r.H || 600) / s) * 0.02).toPrecision(2);
}

export function revcloudTool(ed) {
  const title = t('REVİZYON BULUTU'), MODES = ['free', 'rect', 'poly'];
  const S = { mode: MODES[gv(ed, 'REVCLOUDCREATEMODE')] || 'rect', pts: [], stage: 'start', obj: null };
  let tl;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const arcLen = () => gv(ed, 'REVCLOUDAPPROXARCLEN') || autoArc(ed);
  const calligraphy = () => !!ed.app.revcloudCalligraphy;
  /** Düzenlenen polyline'ın dünya koordinatlı kopyası (ters normalli polyline'ın köşeleri aynalı saklanır) */
  const target = () => { const it = ed.doc.items.get(S.obj); if (!it) return null; const e = structuredClone(it.e); normalizeOcs(e); return e; };
  const make = (pts, closed, reverse = false) => {
    const vertices = cloudFromPath(pts, { arc: arcLen(), closed, reverse, calligraphy: calligraphy() });
    return vertices && { type: 'LWPOLYLINE', layer: ed.app.markupLayer || 'REVİZYON', colorIndex: 256, isVisible: true, flag: closed ? 1 : 0, constantWidth: 0, vertices, ...elevOf(S.pts[0]) };
  };
  const done = (e, del = null) => {
    if (!e) { msg(ed, t('Bulut oluşturulamadı: alan ya da yay uzunluğu uygun değil'), true); return false; }
    ed.markupLayer(); // katman nesneyle açılır; önizleme çizimi değiştirmez
    const ch = [{ id: newId(), before: null, after: e }];
    if (del != null) ch.push({ id: del, before: structuredClone(ed.doc.items.get(del).e), after: null });
    ed.doc.commit(t('Revizyon bulutu'), ch);
    ed.finishTool(t('Revizyon bulutu eklendi (katman: {layer})', { layer: e.layer }));
    return true;
  };
  /** Köşeler: kenarlar geçerli UCS eksenlerine paraleldir (RECTANG ile aynı) */
  const rectPts = (a, c) => {
    if (!ed.ucs) return [[a[0], a[1]], [c[0], a[1]], [c[0], c[1]], [a[0], c[1]]];
    const p = ed.toU(a), q = ed.toU(c); return [[a[0], a[1]], ed.toW([q[0], p[1]]), [c[0], c[1]], ed.toW([p[0], q[1]])];
  };

  function start() {
    S.stage = 'start'; S.pts = [];
    msg(ed, t('Yaklaşık yay uzunluğu: {a}   Stil: {s}', { a: fmt(arcLen()), s: calligraphy() ? t('Kaligrafi') : t('Normal') }));
    ask(S.mode === 'rect' ? t('İlk köşe noktasını belirtin') : S.mode === 'poly' ? t('Başlangıç noktasını belirtin') : t('İlk noktayı belirtin'), {
      keywords: RC_SETS[0], default: 'object',
      onPoint: (p) => { S.pts = [p]; if (S.mode === 'rect') corner(); else if (S.mode === 'poly') next(); else free(); },
      onKeyword,
    });
  }
  function onKeyword(id) {
    if (id === 'arc') {
      ask(t('Yaklaşık yay uzunluğunu belirtin'), distOpts(ed, tl, { title, positive: true, default: arcLen(), onValue: (v) => { sv(ed, 'REVCLOUDAPPROXARCLEN', v); start(); return true; } }));
    } else if (id === 'style') {
      ask(t('Yay stilini seçin'), { inputKind: 'keyword', keywords: RC_SETS[1], default: calligraphy() ? 'calligraphy' : 'normal', onKeyword: (k) => { ed.app.revcloudCalligraphy = k === 'calligraphy'; start(); } });
    } else if (id === 'object') {
      S.stage = 'object';
      ask(t('Nesne seçin'), { inputKind: 'pick', onPoint: (p) => {
        const oid = pickType(ed, p, ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE']);
        if (oid == null) { msg(ed, t('Çizgi, yay, daire, polyline, elips ya da spline seçin'), true); return; }
        const P = pathOf(ed.doc.items.get(oid).e, ed.doc.blocks);
        if (!P) { msg(ed, t('Bulut oluşturulamadı: alan ya da yay uzunluğu uygun değil'), true); return; }
        S.obj = oid; S.pts = P.pts; reverse(P.closed || dist(P.pts[0], P.pts[P.pts.length - 1]) < 1e-9);
      } });
    } else if (id === 'modify') {
      S.stage = 'object';
      ask(t('Düzenlenecek polyline ya da bulutu seçin'), { inputKind: 'pick', onPoint: (p) => {
        const oid = pickType(ed, p, ['LWPOLYLINE']);
        if (oid == null) { msg(ed, t('Bir polyline seçin'), true); return; }
        S.obj = oid; S.pts = [p]; way();
      } });
    } else { S.mode = { rectangular: 'rect', polygonal: 'poly', freehand: 'free' }[id]; sv(ed, 'REVCLOUDCREATEMODE', MODES.indexOf(S.mode)); start(); }
  }
  function corner() {
    S.stage = 'rect';
    ask(t('Karşı köşeyi belirtin'), { onPoint: (p) => {
      const a = S.pts[0], u = ed.toU(a), w = ed.toU(p), tol = 1e-12 * Math.max(1, ...[...a, ...p, ...u, ...w].map((v) => Math.abs(v) || 0)); // büyük (ülke) koordinatlarında dönüşüm artığı
      if (Math.abs(u[0] - w[0]) <= tol || Math.abs(u[1] - w[1]) <= tol) { msg(ed, t('Dikdörtgenin alanı sıfır olamaz'), true); return; }
      done(make(rectPts(a, p), true));
    } });
  }
  /** Düzenle: yeni sınırın noktaları; Enter ile son nokta polyline'ın en yakın köşesine bağlanır */
  function way() {
    S.stage = 'way';
    ask(t('Sonraki noktayı belirtin'), {
      keywords: S.pts.length > 1 ? [KW.undo] : [],
      onPoint: (p) => { if (dist(p, S.pts.at(-1)) > 0) S.pts.push(p); way(); },
      onKeyword: () => { S.pts.pop(); ed.lastPoint = S.pts.at(-1); way(); },
      onEnter: () => {
        const e = target(), l = e ? spliceCloud(e, S.pts) : [];
        if (!l.length) { msg(ed, t('Yeni sınırın iki ucu polyline’ın farklı köşelerine gelmeli'), true); return; }
        if (l.length === 1) flip(l[0]); else side(l);
      },
    });
  }
  function side(l) {
    S.stage = 'side';
    ask(t('Silinecek yanı gösterin'), { onPoint: (p) => { const d = (c) => Math.min(...c.erased.slice(1).map((q, i) => segDist(p, c.erased[i], q))); flip(d(l[0]) <= d(l[1]) ? l[0] : l[1]); } });
  }
  function flip(c) {
    S.stage = 'flip'; S.cand = c;
    ask(t('Yön ters çevrilsin mi?'), { inputKind: 'keyword', keywords: RC_SETS[2], default: 'no', onKeyword: (k) => {
      const it = ed.doc.items.get(S.obj); if (!it) { ed.finishTool(); return; }
      const before = structuredClone(it.e), after = { ...target(), vertices: c.vertices.map((v) => (k === 'yes' && v.bulge ? { ...v, bulge: -v.bulge } : v)) };
      if (after.numberOfVertices != null) after.numberOfVertices = after.vertices.length;
      ed.doc.commit(t('Revizyon bulutunu düzenle'), [{ id: S.obj, before, after }]); ed.finishTool();
    } });
  }
  function next() {
    S.stage = 'poly';
    ask(t('Sonraki noktayı belirtin'), {
      keywords: S.pts.length > 1 ? [KW.undo] : [],
      onPoint: (p) => { if (dist(p, S.pts.at(-1)) > 0) S.pts.push(p); next(); },
      onKeyword: () => { S.pts.pop(); ed.lastPoint = S.pts.at(-1); next(); },
      onEnter: () => { if (S.pts.length < 3) { msg(ed, t('En az 3 nokta gerekli'), true); return; } done(make(S.pts, true)); },
    });
  }
  function free() {
    S.stage = 'free';
    ask(t('İmleci bulut yolu boyunca götürün; başlangıca dönünce kapanır'), {
      defaultText: t('Enter: açık bitir'),
      onPoint: (p) => { hover(p); },
      onEnter: () => { if (S.pts.length < 2) { ed.finishTool(); return; } reverse(false); },
    });
  }
  /** Serbest çizim: imleç yay uzunluğu kadar uzaklaştıkça nokta alınır */
  function hover(p) {
    const a = arcLen() / ARC_CHORD, l = S.pts.at(-1);
    if (dist(l, p) < a * 0.5) return;
    S.pts.push([p[0], p[1]]);
    if (S.pts.length > 4 && pathLength(S.pts) > a * 4 && dist(p, S.pts[0]) <= a) reverse(true);
  }
  function reverse(closed) {
    S.stage = 'reverse'; S.closed = closed;
    ask(t('Yön ters çevrilsin mi?'), { inputKind: 'keyword', keywords: RC_SETS[2], default: 'no', onKeyword: (k) => { if (!done(make(S.pts, closed, k === 'yes'), S.obj)) start(); } });
  }
  return promptTool(ed, {
    base: () => (S.stage === 'poly' || S.stage === 'way' ? S.pts.at(-1) : null),
    start(tt) { tl = tt; start(); },
    onHover(p) { if (S.stage === 'free') hover(p); },
    preview(ctx, r, c) {
      if (S.stage === 'way') { linePath(ctx, r, [...S.pts, c]); return; }
      if (S.stage === 'flip') { const e = target(); if (e) previewEntity(ctx, r, ed, { ...e, vertices: S.cand.vertices }); return; }
      const e = S.stage === 'rect' ? make(rectPts(S.pts[0], c), true) : S.stage === 'poly' && S.pts.length > 1 ? make([...S.pts, c], true)
        : S.stage === 'free' && S.pts.length > 1 ? make(S.pts, false) : S.stage === 'reverse' ? make(S.pts, S.closed) : null;
      if (e) previewEntity(ctx, r, ed, e); else if (S.stage === 'poly') linePath(ctx, r, [S.pts[0], c]);
    },
  });
}

export function donutTool(ed) {
  const title = t('HALKA');
  let tl, din = gv(ed, 'DONUTID'), dout = gv(ed, 'DONUTOD'), center = false;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const inner = () => ask(t('Halkanın iç çapını belirtin'), distOpts(ed, tl, { title, default: din, onValue: (v) => {
    if (v < 0) { msg(ed, t('Değer negatif olamaz.'), true); return true; }
    din = v; outer(); return true;
  } }));
  const outer = () => ask(t('Halkanın dış çapını belirtin'), distOpts(ed, tl, { title, positive: true, default: dout, onValue: (v) => {
    dout = v;
    if (dout < din) [din, dout] = [dout, din]; // AutoCAD: küçük olan iç çaptır
    sv(ed, 'DONUTID', din); sv(ed, 'DONUTOD', dout); place(); return true;
  } }));
  const place = () => {
    center = true;
    ask(t('Halkanın merkezini belirtin'), { defaultText: tc('komut', 'çıkış'), onEnter: () => ed.finishTool(), onPoint: (p) => { ed.doc.addEntities(t('Halka'), [{ ...donut(p[0], p[1], din, dout, ed.newEntityProps()), ...elevOf(p) }]); } });
  };
  return promptTool(ed, {
    snapZ: 1, start(tt) { tl = tt; inner(); },
    preview(ctx, r, c) { if (center) previewEntity(ctx, r, ed, donut(c[0], c[1], din, dout, ed.newEntityProps())); },
  });
}
