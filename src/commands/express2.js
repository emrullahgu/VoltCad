// Komut denetimi, 3. bölüm: COPYM, MOCORO, EXTRIM (Express) ve klasik komut satırı dizisi -ARRAY — AutoCAD istem sırasıyla.
// Belge: docs/features/komut-denetimi.md
import { t, tn } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { linePath, previewPrims, newId, fmt } from '../editor.js';
import { translate, rotate, scale, mul } from '../geometry.js';
import { fenceTrim, TRIM_TYPES } from '../trimmodes.js';
import { piecesOf, pieceAt } from '../modify.js';
import { curveOf } from '../curves.js';
import { MAX_ARRAY_ENTITIES } from '../arrays.js';
import { ang, dist } from '../cmdgeom.js';
import { copyMany } from './modify.js';
import { askObjects, distOpts, msg, markOp, undoLast, pickType, ucsA, D2R } from './util.js';

export const X2 = {
  repeat: { key: 'Repeat', tr: 'Yinele' }, divide: { key: 'Divide', tr: 'Böl' }, measure: { key: 'Measure', tr: 'öLç' }, array: { key: 'Array', tr: 'diZi' }, undo: { key: 'Undo', tr: 'Geri al' }, exit: { key: 'eXit', tr: 'Çıkış', id: 'exit' },
  move: { key: 'Move', tr: 'Taşı' }, copy: { key: 'Copy', tr: 'Kopya' }, rotate: { key: 'Rotate', tr: 'Döndür' }, scale: { key: 'Scale', tr: 'Ölçekle' }, base: { key: 'Base', en: 'Base pt', tr: 'baz Noktası' },
  rect: { key: 'Rectangular', tr: 'Dikdörtgen' }, polar: { key: 'Polar', tr: 'dairEsel' }, yes: { key: 'Yes', tr: 'Evet' }, no: { key: 'No', tr: 'Hayır' },
};
export const X2_SETS = [[X2.repeat, X2.array, X2.divide, X2.measure, X2.undo, X2.exit], [X2.move, X2.copy, X2.rotate, X2.scale, X2.base, X2.undo, X2.exit], [X2.rect, X2.polar], [X2.base], [X2.yes, X2.no]];
const MAX_COPIES = 32767;

/** Ön seçim ya da "Nesneleri seçin" → go(ids) */
const withObjects = (ed, tl, title, go) => {
  const pre = [...ed.sel];
  if (pre.length) go(pre); else askObjects(ed, tl, { title, onDone: (ids) => { if (ids.length) go(ids); else ed.finishTool(); } });
};

// ==================== COPYM ====================
export function copymTool(ed) {
  const title = 'COPYM', hist = [];
  let tl, ids = [], base = null, last = null, step = null, mode = null;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const tooMany = (n) => { if (n * ids.length <= MAX_ARRAY_ENTITIES) return false; msg(ed, t('Dizi çok büyük: en çok {n} nesne oluşturulabilir', { n: fmt(MAX_ARRAY_ENTITIES) }), true); return true; };
  /** Kaynaktan ofsetlere kopyalar; son kopyanın yeri sonraki "Yinele"nin başlangıcıdır */
  function put(offs) {
    if (!offs.length) { next(); return; }
    if (tooMany(offs.length)) { next(); return; }
    const made = copyMany(ed.doc, t('Çoklu kopya'), ids.filter((id) => ed.doc.items.has(id)), offs.map((o) => translate(o[0], o[1])));
    hist.push({ ...markOp(ed.doc, made), last, step });
    const prev = last || [0, 0], end = offs.at(-1), b = offs.length > 1 ? offs.at(-2) : prev;
    step = [end[0] - b[0], end[1] - b[1]]; last = end; next();
  }
  /** Böl: baz ile bitiş arasına n eşit aralık · Ölç: baz → bitiş doğrultusunda d aralıkla */
  const spread = (kind) => {
    mode = kind;
    ask(kind === 'divide' ? t('Bölünecek aralığın bitiş noktasını belirtin') : t('Ölçülecek aralığın bitiş noktasını belirtin'), { onEnter: () => { mode = null; next(); }, onPoint: (p) => {
      const v = [p[0] - base[0], p[1] - base[1]], L = Math.hypot(...v);
      if (!(L > 0)) return;
      const line = (n, d) => { mode = null; put(Array.from({ length: n }, (_, i) => [(v[0] / L) * d * (i + 1), (v[1] / L) * d * (i + 1)])); };
      if (kind === 'divide') ask(t('Kopya sayısını girin'), { inputKind: 'int', onValue: (n) => { if (!(n >= 1 && n <= MAX_COPIES)) msg(ed, t('Kopya sayısı 1 ile {n} arasında olmalı', { n: MAX_COPIES }), true); else line(n, L / n); return true; } });
      else ask(t('Kopyalar arasındaki uzaklığı belirtin'), distOpts(ed, tl, { title, positive: true, onValue: (d) => {
        const n = d > 0 ? Math.floor(L / d + 1e-9) : 0;
        if (n < 1 || n > MAX_COPIES) { msg(ed, t('Bu aralıkla kopya sığmıyor'), true); return true; }
        line(n, d); return true;
      } }));
    } });
  };
  /** Dizi: satır × sütun, UCS eksenlerinde; kaynak nesne dizinin ilk öğesidir */
  const grid = () => {
    const count = (text, go) => ask(text, { inputKind: 'int', default: 1, onValue: (n) => { if (!(n >= 1 && n <= MAX_COPIES)) msg(ed, t('Sayı 1 ile {n} arasında olmalı', { n: MAX_COPIES }), true); else go(n); return true; } });
    const gap = (n, text, go) => (n < 2 ? go(0) : ask(text, { inputKind: 'real', onValue: (v) => { if (!v) msg(ed, t('Aralık sıfır olamaz'), true); else go(v); return true; } }));
    count(t('Satır sayısını girin'), (R) => count(t('Sütun sayısını girin'), (C) => {
      if (R * C < 2) { msg(ed, t('Tek öğeli dizi oluşturulamaz'), true); next(); return; }
      if (tooMany(R * C - 1)) { next(); return; }
      gap(R, t('Satırlar arası uzaklığı girin'), (dy) => gap(C, t('Sütunlar arası uzaklığı belirtin'), (dx) => put(Array.from({ length: R * C - 1 }, (_, k) => ed.rotU([((k + 1) % C) * dx, Math.floor((k + 1) / C) * dy])))));
    }));
  };
  const next = () => ask(t('İkinci noktayı belirtin'), {
    keywords: X2_SETS[0], default: 'exit',
    onPoint: (p) => put([[p[0] - base[0], p[1] - base[1]]]),
    onKeyword: (id) => {
      if (id === 'exit') ed.finishTool();
      else if (id === 'undo') { const h = hist.at(-1); if (undoLast(ed, hist, t('Geri al'))) { last = h.last; step = h.step; } next(); }
      else if (id === 'repeat') { if (!step) { msg(ed, t('Yinelenecek kopya yok'), true); next(); } else put([[last[0] + step[0], last[1] + step[1]]]); }
      else if (id === 'array') grid(); else spread(id);
    },
  });
  return promptTool(ed, {
    base: () => base,
    start(tt) { tl = tt; withObjects(ed, tl, title, (l) => { ids = l; ask(t('Baz noktasını belirtin'), { onEnter: () => ed.finishTool(), onPoint: (p) => { base = p; next(); } }); }); },
    preview(ctx, r, c) { if (!base) return; linePath(ctx, r, [base, c]); if (!mode) previewPrims(ctx, r, ed, ids, translate(c[0] - base[0], c[1] - base[1])); },
  });
}

// ==================== MOCORO ====================
export function mocoroTool(ed) {
  const title = 'MOCORO', hist = [];
  let tl, ids = [], base = null, live = null;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const around = (p, m) => mul(translate(p[0], p[1]), mul(m, translate(-p[0], -p[1])));
  function run(label, m, copy, nb = base) {
    ids = ids.filter((id) => ed.doc.items.has(id));
    if (!ids.length) { ed.finishTool(t('Nesne kalmadı')); return; }
    const made = ed.doc.transformIds(label, ids, m, copy);
    hist.push({ ...markOp(ed.doc, copy ? made : []), base, xform: !copy }); base = nb; live = null; ed.selectionChanged?.(); options();
  }
  const vec = (p) => translate(p[0] - base[0], p[1] - base[1]);
  const back = () => { live = null; options(); };
  function options() {
    ask(t('Bir seçenek girin'), { or: false, inputKind: 'keyword', keywords: X2_SETS[1], default: 'exit', onKeyword: (id) => {
      if (id === 'exit') ed.finishTool();
      else if (id === 'undo') {
        const h = hist.at(-1);
        // dönüşümün tek geri alma yolu belge geri almasıdır; araya başka işlem girdiyse yarım geri alma yapılmaz
        if (h?.xform && h.doc.undoStack.at(-1) !== h.op) msg(ed, t('Geri alınamadı: çizimde başka bir değişiklik yapılmış'), true);
        else if (undoLast(ed, hist, t('Geri al'))) base = h.base;
        options();
      } else if (id === 'base') ask(t('Yeni baz noktasını belirtin'), { onEnter: back, onPoint: (p) => { base = p; options(); } });
      else if (id === 'move') { live = vec; ask(t('İkinci noktayı belirtin'), { onEnter: back, onPoint: (p) => run(t('Taşı'), vec(p), false, p) }); }
      else if (id === 'copy') { live = vec; ask(t('İkinci noktayı belirtin'), { onEnter: back, onPoint: (p) => run(t('Kopyala'), vec(p), true) }); }
      else if (id === 'rotate') {
        live = (p) => around(base, rotate(ang(base, p) - ucsA(ed)));
        ask(t('Dönüş açısını belirtin'), { inputKind: 'angle', points: true, onEnter: back, onValue: (d) => { run(t('Döndür'), around(base, rotate(d * D2R)), false); return true; }, onPoint: (p) => { if (dist(base, p) > 0) run(t('Döndür'), live(p), false); } });
      } else {
        const k = (f) => { if (!(f > 0) || !Number.isFinite(f)) msg(ed, t('Değer sıfırdan büyük olmalı.'), true); else run(t('Ölçekle'), around(base, scale(f, f)), false); return true; };
        live = (p) => { const f = dist(base, p); return f > 0 ? around(base, scale(f, f)) : null; };
        ask(t('Ölçek katsayısını belirtin'), { inputKind: 'real', points: true, onEnter: back, onValue: k, onPoint: (p) => k(dist(base, p)) });
      }
    } });
  }
  return promptTool(ed, {
    base: () => (live ? base : null),
    start(tt) { tl = tt; withObjects(ed, tl, title, (l) => { ids = l; ask(t('Baz noktasını belirtin'), { onEnter: () => ed.finishTool(), onPoint: (p) => { base = p; options(); } }); }); },
    preview(ctx, r, c) { const m = live?.(c); if (!m) return; linePath(ctx, r, [base, c]); previewPrims(ctx, r, ed, ids, m); },
  });
}

// ==================== EXTRIM ====================
/** Kesici kenarın sık örneklenmiş noktaları: {pts, closed} | null. Kiriş hatası nesne boyunun 2,5e-5'inden küçük */
export function edgeSamples(e) {
  const pts = [], add = (p) => { const q = pts.at(-1); if (!q || dist(p, q) > 1e-12) pts.push([p[0], p[1]]); };
  let closed = false;
  if (e.type === 'ELLIPSE' || e.type === 'SPLINE') {
    const C = curveOf(e); if (!C) return null;
    for (let i = 0; i <= 2000; i++) add(C.ev(C.t0 + ((C.t1 - C.t0) * i) / 2000));
    closed = C.closed || dist(pts[0], pts.at(-1)) < 1e-9;
  } else {
    const P = piecesOf(e); if (!P?.pieces.length) return null;
    for (const pc of P.pieces) { const n = pc.k === 'A' ? Math.max(8, Math.ceil(Math.abs(pc.sw) * 100)) : 1; for (let i = 0; i <= n; i++) add(pieceAt(pc, i / n)); }
    closed = P.closed || e.type === 'CIRCLE';
  }
  if (closed && pts.length > 2 && dist(pts[0], pts.at(-1)) < 1e-9) pts.pop();
  return pts.length > 1 ? { pts, closed: closed && pts.length > 2 } : null;
}
const normal = (a, b) => { const L = dist(a, b); return [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; };
/** Noktanın kenara göre yanı: +1 sol, −1 sağ (gidiş yönüne göre) */
export function sideOf({ pts, closed }, p) {
  if (closed) {
    let A = 0, inside = false;
    pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; A += a[0] * b[1] - b[0] * a[1]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < a[0] + ((p[1] - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside; });
    return inside === A > 0 ? 1 : -1;
  }
  let best = Infinity, s = 1;
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], k = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))), q = [a[0] + dx * k, a[1] + dy * k], d = dist(p, q);
    if (d > best + 1e-12) continue;
    let n = normal(a, b); // köşede iki parçanın ortalama normali
    if (k === 1 && pts[i + 2]) { const m = normal(b, pts[i + 2]); n = [n[0] + m[0], n[1] + m[1]]; } else if (k === 0 && i) { const m = normal(pts[i - 1], a); n = [n[0] + m[0], n[1] + m[1]]; }
    best = d; s = (p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1] >= 0 ? 1 : -1;
  }
  return s;
}
/** Kenara eps uzaklıkta, s yanında koşut çit (köşeler gönyeli) */
export function sideFence({ pts, closed }, s, eps) {
  const n = pts.length, out = pts.map((p, i) => {
    const a = i ? pts[i - 1] : closed ? pts[n - 1] : null, b = i < n - 1 ? pts[i + 1] : closed ? pts[0] : null;
    const u = a && normal(a, p), v = b && normal(p, b), m = u && v ? [u[0] + v[0], u[1] + v[1]] : u || v, k = u && v ? Math.min(10, 1 / Math.max(1e-9, 1 + u[0] * v[0] + u[1] * v[1])) : 1;
    return [p[0] + s * eps * m[0] * k, p[1] + s * eps * m[1] * k];
  });
  if (closed) out.push([...out[0]]);
  return out;
}
/** Kenarın p yanında kalan parçaları kırpar → fenceTrim sonucu [{id, add, cut}] */
export function extrim(doc, id, p) {
  const S = edgeSamples(doc.items.get(id).e);
  if (!S) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of S.pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const fence = sideFence(S, sideOf(S, p), 1e-4 * Math.hypot(x1 - x0, y1 - y0));
  return fenceTrim(doc, fence, { edgeIds: [id], deleteIsolated: false }).filter((r) => r.id !== id);
}
export function extrimTool(ed) {
  const title = 'EXTRIM';
  let tl;
  return promptTool(ed, { start(tt) {
    tl = tt;
    prompt(ed, tl, t('Kesici kenar olacak çizgi, polyline, daire, yay, elips ya da spline’ı seçin'), { title, inputKind: 'pick', onEnter: () => ed.finishTool(), onPoint: (p) => {
      const id = pickType(ed, p, TRIM_TYPES);
      if (id == null) { msg(ed, t('Kesici kenar olabilecek bir nesne seçin'), true); return; }
      prompt(ed, tl, t('Kırpılacak yanı gösterin'), { title, onEnter: () => ed.finishTool(), onPoint: (q) => {
        const doc = ed.doc, res = doc.items.has(id) ? extrim(doc, id, q) : null;
        if (!res?.length) { ed.finishTool(t('Bu yanda kırpılacak nesne yok')); return; }
        doc.commit(t('Kenarın bir yanını kırp'), res.flatMap((r) => [{ id: r.id, before: structuredClone(doc.items.get(r.id).e), after: null }, ...r.add.map((e) => ({ id: newId(), before: null, after: e }))]));
        ed.finishTool(tn('{n} nesne kırpıldı', res.length));
      } });
    } });
  } });
}

// ==================== -ARRAY (klasik, ilişkisiz) ====================
export function classicArrayTool(ed) {
  const title = '-ARRAY';
  let tl, ids = [], base = null;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const tooBig = (n) => { if (n * ids.length <= MAX_ARRAY_ENTITIES) return false; msg(ed, t('Dizi çok büyük: en çok {n} nesne oluşturulabilir', { n: fmt(MAX_ARRAY_ENTITIES) }), true); ed.finishTool(); return true; };
  function make(mats) {
    if (tooBig(mats.length)) return;
    if (mats.length) copyMany(ed.doc, t('Dizi'), ids, mats);
    ed.finishTool(tn('{n} nesne kopyalandı', mats.length * ids.length));
  }
  const count = (text, def, go) => ask(text, { inputKind: 'int', default: def, onValue: (n) => { if (!(n >= 1 && n <= MAX_COPIES)) msg(ed, t('Sayı 1 ile {n} arasında olmalı', { n: MAX_COPIES }), true); else go(n); return true; } });
  const gap = (text, go, points) => ask(text, { inputKind: 'real', points: !!points, onPoint: points || undefined, onValue: (v) => { if (!v) msg(ed, t('Aralık sıfır olamaz'), true); else go(v); return true; } });
  const rect = () => count(t('Satır sayısını girin'), 1, (R) => count(t('Sütun sayısını girin'), 1, (C) => {
    if (R * C < 2) { msg(ed, t('Tek öğeli dizi oluşturulamaz'), true); ed.finishTool(); return; }
    const done = (dy, dx) => {
      const out = [];
      if (tooBig(R * C - 1)) return;
      for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) if (i || j) out.push(translate(...ed.rotU([j * dx, i * dy])));
      make(out);
    };
    const col = (dy) => (C > 1 ? gap(t('Sütunlar arası uzaklığı belirtin'), (dx) => done(dy, dx)) : done(dy, 0));
    // birim hücre: iki köşe hem satır hem sütun aralığını verir
    const cell = (a) => ask(t('Karşı köşeyi belirtin'), { onPoint: (b) => { const p = ed.toU(a), q = ed.toU(b); if (p[0] !== q[0] && p[1] !== q[1]) done(q[1] - p[1], q[0] - p[0]); } });
    if (R > 1) gap(C > 1 ? t('Satırlar arası uzaklığı girin ya da birim hücreyi belirtin') : t('Satırlar arası uzaklığı girin'), col, C > 1 ? cell : null); else col(0);
  }));
  const polar = () => {
    const center = (c) => count(t('Dizideki öğe sayısını girin'), undefined, (n) => {
      if (n < 2) { msg(ed, t('Öğe sayısı en az 2 olmalı'), true); ed.finishTool(); return; }
      ask(t('Doldurulacak açıyı belirtin (+ saat yönünün tersi, - saat yönü)'), { inputKind: 'angle', default: 360, onValue: (d) => {
        if (!d || Math.abs(d) > 360) { msg(ed, t('Açı sıfırdan farklı ve en çok 360 olmalı'), true); return true; }
        ask(t('Nesneler dizilirken döndürülsün mü?'), { inputKind: 'keyword', or: false, keywords: X2_SETS[4], default: 'yes', onKeyword: (k) => {
          const st = (d * D2R) / (Math.abs(d) === 360 ? n : n - 1), at = (i) => mul(translate(c[0], c[1]), mul(rotate(st * i), translate(-c[0], -c[1])));
          const box = ed.selectionBox(ids), ref = base || (box ? [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2] : c);
          make(Array.from({ length: n - 1 }, (_, i) => { const m = at(i + 1); if (k === 'yes') return m; return translate(m[0] * ref[0] + m[2] * ref[1] + m[4] - ref[0], m[1] * ref[0] + m[3] * ref[1] + m[5] - ref[1]); }));
        } });
        return true;
      } });
    });
    ask(t('Dizinin merkez noktasını belirtin'), { keywords: X2_SETS[3], onPoint: center, onKeyword: () => ask(t('Nesnelerin baz noktasını belirtin'), { onPoint: (p) => { base = p; polar(); } }) });
  };
  return promptTool(ed, { start(tt) {
    tl = tt;
    withObjects(ed, tl, title, (l) => { ids = l; ask(t('Dizi türünü girin'), { or: false, inputKind: 'keyword', keywords: X2_SETS[2], default: 'rectangular', onKeyword: (id) => (id === 'polar' ? polar() : rect()) }); });
  } });
}
