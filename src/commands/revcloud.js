// REVCLOUD (dikdörtgen, çokgen, serbest, nesne; yay uzunluğu, stil) ve DONUT — AutoCAD istem sırasıyla.
// Geometri (cloudFromPath) saftır; araçlar src/prompt.js istem API'sini kullanır. Belge: docs/features/komut-denetimi.md
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { linePath, previewEntity, newId, fmt } from '../editor.js';
import { SYSVARS } from '../sysvars.js';
import { gv, sv } from '../cmdvars.js';
import { pathOf, pathLength, pointAt, donut } from '../modify2.js';
import { dist } from '../cmdgeom.js';
import { distOpts, msg, pickType } from './util.js';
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
  normal: { key: 'Normal', tr: 'NOrmal' },
  calligraphy: { key: 'Calligraphy', tr: 'Kaligrafi' },
};
export const RC_SETS = [[RC.arcLen, RC.object, RC.rect, RC.poly, RC.free, RC.style], [RC.normal, RC.calligraphy], [KW.yes, KW.no], [KW.undo]];

SYSVARS.define('REVCLOUDCREATEMODE', { type: 'int', scope: 'registry', init: 1, values: [0, 1, 2], desc: t('Revizyon bulutu çizim yöntemi (0 serbest, 1 dikdörtgen, 2 çokgen)') });
SYSVARS.define('REVCLOUDAPPROXARCLEN', { type: 'real', scope: 'session', init: 0, min: 0, desc: t('Revizyon bulutunun yaklaşık yay uzunluğu (0: görünüme göre)') });
SYSVARS.define('DONUTID', { type: 'real', scope: 'session', init: 0.5, min: 0, desc: t('Halkanın varsayılan iç çapı') });
SYSVARS.define('DONUTOD', { type: 'real', scope: 'session', init: 1, min: 0, desc: t('Halkanın varsayılan dış çapı') });

const area2 = (p) => { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return s; };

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
  const make = (pts, closed, reverse = false) => {
    const vertices = cloudFromPath(pts, { arc: arcLen(), closed, reverse, calligraphy: calligraphy() });
    return vertices && { type: 'LWPOLYLINE', ...ed.markupLayer(), flag: closed ? 1 : 0, constantWidth: 0, vertices };
  };
  const done = (e, del = null) => {
    if (!e) { msg(ed, t('Bulut oluşturulamadı: alan ya da yay uzunluğu uygun değil'), true); return false; }
    const ch = [{ id: newId(), before: null, after: e }];
    if (del != null) ch.push({ id: del, before: structuredClone(ed.doc.items.get(del).e), after: null });
    ed.doc.commit(t('Revizyon bulutu'), ch);
    ed.finishTool(t('Revizyon bulutu eklendi (katman: {layer})', { layer: e.layer }));
    return true;
  };
  const rectPts = (a, c) => [[a[0], a[1]], [c[0], a[1]], [c[0], c[1]], [a[0], c[1]]];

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
    } else { S.mode = { rectangular: 'rect', polygonal: 'poly', freehand: 'free' }[id]; sv(ed, 'REVCLOUDCREATEMODE', MODES.indexOf(S.mode)); start(); }
  }
  function corner() {
    S.stage = 'rect';
    ask(t('Karşı köşeyi belirtin'), { onPoint: (p) => {
      const a = S.pts[0];
      if (a[0] === p[0] || a[1] === p[1]) { msg(ed, t('Dikdörtgenin alanı sıfır olamaz'), true); return; }
      done(make(rectPts(a, p), true));
    } });
  }
  function next() {
    S.stage = 'poly';
    ask(t('Sonraki noktayı belirtin'), {
      keywords: S.pts.length > 1 ? [KW.undo] : [],
      onPoint: (p) => { if (dist(p, S.pts.at(-1)) > 0) S.pts.push(p); next(); },
      onKeyword: () => { S.pts.pop(); next(); },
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
    base: () => (S.stage === 'poly' ? S.pts.at(-1) : S.stage === 'rect' ? null : null),
    start(tt) { tl = tt; start(); },
    onHover(p) { if (S.stage === 'free') hover(p); },
    preview(ctx, r, c) {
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
    ask(t('Halkanın merkezini belirtin'), { defaultText: t('çıkış'), onEnter: () => ed.finishTool(), onPoint: (p) => { ed.doc.addEntities(t('Halka'), [donut(p[0], p[1], din, dout, ed.newEntityProps())]); } });
  };
  return promptTool(ed, {
    start(tt) { tl = tt; inner(); },
    preview(ctx, r, c) { if (center) previewEntity(ctx, r, ed, donut(c[0], c[1], din, dout, ed.newEntityProps())); },
  });
}
