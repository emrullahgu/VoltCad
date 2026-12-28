// FV modül dizisi yerleşimi (Dalga 2e-8): çatı/arazi sınırı (kapalı çokgen) içinde, kenar payı, engel payı, yangın/bakım
// yolları ve masa (N×M modül) düzeniyle. Saf, DOM'suz; tüm uzunluklar METRE, açılar derece. Çizim birimine çevirme
// eklentinin işidir (src/ext/pvlayout.js). Belge: docs/features/pvlayout.md
//
// Yerel çerçeve: v = dizinin baktığı yönün TERSİ ("arka"), u = v'nin −90° döndürülmüşü (sıra boyunca). Güneye bakan dizi,
// kuzey +Y iken u = doğu, v = kuzey olur. Sıralar v boyunca adım (pitch) aralığıyla dizilir; her sıra bir "şerit"tir.
// Şeritte serbest u aralıkları kesin olarak bulunur: sınır/engel/yol kenarları şeride (payıyla genişletilmiş) kırpılır,
// u izdüşümleri payla genişletilip birleştirilir; kalan her aralık bir bütün olarak ya içeride ya dışarıdadır (orta nokta testi).
// Pay, kare (Chebyshev) komşulukla uygulanır: gerçek (Öklid) uzaklık her zaman ≥ pay — köşelerde güvenli yanda kalır.
import { shadingPitch, tableDims, gcr as gcrOf, limitAngle } from './rowshade.js';

import { t, fmtNum } from '../i18n.js';
import { alanDenetimi } from '../karar.js';
const D2R = Math.PI / 180;
const fin = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
const EPS = 1e-9;

// ---------------- çokgen yardımcıları ----------------
export function ringArea(r) {
  let a = 0;
  for (let i = 0, n = r.length; i < n; i++) { const p = r[i], q = r[(i + 1) % n]; a += (p[0] - r[0][0]) * (q[1] - r[0][1]) - (q[0] - r[0][0]) * (p[1] - r[0][1]); }
  return a / 2;
}
export function pointInRing(p, r) {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Kapanış noktası tekrarı ve sıfır uzunluklu kenarlar atılır */
export function cleanRing(pts) {
  const out = [];
  for (const p of pts || []) {
    const q = [+p[0], +p[1]];
    if (!Number.isFinite(q[0]) || !Number.isFinite(q[1])) continue;
    const l = out[out.length - 1];
    if (!l || Math.hypot(l[0] - q[0], l[1] - q[1]) > 1e-9) out.push(q);
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-9) out.pop();
  return out;
}

/** Dizi çerçevesi: azimut (K = 0 saat yönü) + kuzeyin çizimdeki açısı (CCW, +X'ten; varsayılan 90° = +Y) */
export function arrayFrame(azimuth = 180, northDeg = 90) {
  const face = (northDeg - azimuth) * D2R; // baktığı yönün çizim açısı
  const tu = face + Math.PI / 2; // u ekseni (v = face + π ⇒ u = v − π/2)
  const cu = Math.cos(tu), su = Math.sin(tu);
  return {
    thetaU: tu, face,
    toLocal: (p) => [p[0] * cu + p[1] * su, -p[0] * su + p[1] * cu],
    toWorld: (u, v) => [u * cu - v * su, u * su + v * cu],
  };
}

/** Aralık listesini birleştirir (sıralı, örtüşenler tek) */
function mergeIntervals(list) {
  list.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const iv of list) {
    const l = out[out.length - 1];
    if (l && iv[0] <= l[1] + EPS) l[1] = Math.max(l[1], iv[1]); else out.push([iv[0], iv[1]]);
  }
  return out;
}
/** Kenarın [vA, vB] bandına düşen parçasının u izdüşümü (yoksa null) */
function clipU(a, b, vA, vB) {
  let [u1, v1] = a, [u2, v2] = b;
  // yalnız bant kenarına değen kenar engel değildir (dikdörtgen kenara sıfır payla oturabilir)
  if (Math.max(v1, v2) <= vA + EPS || Math.min(v1, v2) >= vB - EPS) return null;
  if (Math.abs(v2 - v1) < EPS) return [Math.min(u1, u2), Math.max(u1, u2)];
  const at = (v) => u1 + ((u2 - u1) * (v - v1)) / (v2 - v1);
  const lo = Math.max(vA, Math.min(v1, v2)), hi = Math.min(vB, Math.max(v1, v2));
  const ua = at(lo), ub = at(hi);
  return [Math.min(ua, ub), Math.max(ua, ub)];
}

/**
 * Şeritteki serbest aralıklar.
 * @param {object} geo {boundary, obstacles, paths} yerel çerçevede; her öğe {pts, margin, closed, kind}
 * @param {number} v0 şerit alt kenarı; @param {number} dp şerit derinliği
 */
export function freeIntervals(geo, v0, dp) {
  const blocked = [];
  const edgesOf = (g) => {
    const n = g.pts.length, m = g.margin;
    const last = g.closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const iv = clipU(g.pts[i], g.pts[(i + 1) % n], v0 - m, v0 + dp + m);
      if (iv) blocked.push([iv[0] - m, iv[1] + m]);
    }
    if (!g.closed && n === 1) { const p = g.pts[0]; if (p[1] >= v0 - m && p[1] <= v0 + dp + m) blocked.push([p[0] - m, p[0] + m]); }
  };
  edgesOf(geo.boundary);
  for (const g of geo.obstacles) edgesOf(g);
  for (const g of geo.paths) edgesOf(g);
  const B = mergeIntervals(blocked);
  const [umin, umax] = geo.uRange;
  const free = [];
  let cur = umin;
  for (const [a, b] of B) { if (a > cur + EPS) free.push([cur, Math.min(a, umax)]); cur = Math.max(cur, b); if (cur >= umax) break; }
  if (cur < umax - EPS) free.push([cur, umax]);
  const vm = v0 + dp / 2;
  return free.filter(([a, b]) => {
    if (b - a <= EPS) return false;
    const p = [(a + b) / 2, vm];
    if (!pointInRing(p, geo.boundary.pts)) return false;
    for (const o of geo.obstacles) if (o.closed && pointInRing(p, o.pts)) return false;
    return true;
  });
}

export const LAYOUT_DEFAULTS = Object.freeze({
  orient: 'portrait', nCols: 10, nRows: 2, gapX: 0.02, gapY: 0.02, tableGap: 0.5,
  mount: 'flat', tilt: 25, azimuth: 180, northDeg: 90,
  pitchMode: 'shade', pitch: null, gcr: 0.45, minAisle: 0.6,
  lat: 39.0, lon: null, tz: 3, from: 10, to: 14, time: 'solar',
  setback: 1.0, clearance: 0.5, pathWidth: 1.2, rowGap: 0.3,
  fireRun: null, fireWidth: 1.2,
  align: 'center', fillPartial: true, minCols: 2, optimize: true,
});

/**
 * Sıra adımını (yatay, önden öne) parametrelerden belirler.
 * @returns {{pitch, mode, gcr, limitAngle, shade?, notes, errors, footDepth, tilt}}
 */
export function rowPitch(prm, T) {
  const notes = [], errors = [];
  const inplane = prm.mount === 'inplane';
  const tilt = Math.max(0, Math.min(89, fin(prm.tilt) ?? 0));
  const cb = Math.cos(tilt * D2R);
  const footDepth = T.depth * cb;
  if (inplane) {
    const g = Math.max(0, fin(prm.rowGap) ?? 0);
    const pitch = (T.depth + g) * cb;
    notes.push(t('Çatı düzleminde montaj: sıra adımı = (masa derinliği + sıra arası boşluk)·cos(çatı eğimi); sıradan sıraya gölge yok'));
    return { pitch, mode: 'inplane', gcr: gcrOf(T.depth, T.depth + g), limitAngle: 0, notes, errors, footDepth, tilt };
  }
  const aisle = Math.max(0, fin(prm.minAisle) ?? 0);
  const minPitch = footDepth + aisle;
  let pitch = null, shade = null;
  const mode = prm.pitchMode === 'gcr' ? 'gcr' : prm.pitchMode === 'manual' ? 'manual' : 'shade';
  if (mode === 'shade') {
    shade = shadingPitch({ L: T.depth, tilt, azimuth: fin(prm.azimuth) ?? (fin(prm.lat) < 0 ? 0 : 180), lat: fin(prm.lat), lon: fin(prm.lon), tz: fin(prm.tz), from: prm.from, to: prm.to, time: prm.time, date: prm.date });
    if (!shade.ok) errors.push(...shade.errors); else { pitch = shade.pitch; notes.push(...shade.notes); }
  } else if (mode === 'gcr') {
    const g = fin(prm.gcr);
    if (!(g > 0 && g <= 1)) errors.push(t('GCR 0…1 aralığında olmalı')); else pitch = T.depth / g;
  } else {
    const p = fin(prm.pitch);
    if (!(p > 0)) errors.push(t('Sıra adımı > 0 olmalı')); else pitch = p;
  }
  if (pitch != null && pitch < minPitch - 1e-9) {
    notes.push(t('Sıra adımı {pitch} m, masa izdüşümü + en dar geçiş ({minPitch} m) altında — {minPitch} m alındı', { pitch: fmtNum(pitch, 2), minPitch: fmtNum(minPitch, 2) }));
    pitch = minPitch;
  }
  return { pitch, mode, gcr: pitch ? gcrOf(T.depth, pitch) : null, limitAngle: pitch ? limitAngle(T.depth, tilt, pitch) : null, shade, notes, errors, footDepth, tilt };
}

/**
 * Yerleşim.
 * @param {object} prm LAYOUT_DEFAULTS alanları +
 *   boundary: [[x,y]] (m, dünya), obstacles: [[[x,y]]], paths: [{pts:[[x,y]], width?}], module: {length, width, Pmax_W?}
 * @returns {{ok, errors, notes, frame, pitch, table, rows, tables, modules, totals}}
 */
export function layoutArray(prm0 = {}) {
  const prm = { ...LAYOUT_DEFAULTS, ...prm0 };
  const errors = [], notes = [];
  const boundary = cleanRing(prm.boundary);
  if (boundary.length < 3) errors.push(t('Yerleşim sınırı en az 3 köşeli kapalı bir çokgen olmalı'));
  const mod = prm.module || {};
  if (!(+mod.length > 0 && +mod.width > 0)) errors.push(t('Modül boyutları (uzun ve kısa kenar, m) gerekli'));
  // boşaltılmış pay / uzaklık 0 m sayılmaz (0 açıkça yazılabilir); yalnız bu yerleşimde kullanılan alanlar istenir
  const inplane = prm.mount === 'inplane';
  const bos = [['setback', t('Sınır kenar payı [m]')], (prm.obstacles || []).length && ['clearance', t('Engel payı [m]')], (prm.paths || []).some((p) => fin(p?.width) == null) && ['pathWidth', t('Yol çizgisi genişliği [m]')],
    inplane ? ['rowGap', t('Sıra arası boşluk (eğik) [m]')] : ['minAisle', t('En dar sıra arası geçiş [m]')], fin(prm.fireRun) > 0 && ['fireWidth', t('Geçit genişliği [m]')], ['tilt', t('Eğim β [°]')], ['azimuth', t('Azimut γ [°]')]]
    .filter((x) => x && fin(prm[x[0]]) == null).map((x) => x[1]);
  if (bos.length) errors.push(t('Yerleşim yapılamaz, girilmemiş: {list} (pay yoksa 0 yazın)', { list: bos.join(', ') }));
  // eksi pay 0 m sayılmaz (yerleşim kenar payı olmadan yapılırdı)
  const IST = { bos: true };
  errors.push(...alanDenetimi([[prm.setback, t('Sınır kenar payı [m]'), 0, 1e4, IST], [prm.clearance, t('Engel payı [m]'), 0, 1e4, IST], [prm.pathWidth, t('Yol çizgisi genişliği [m]'), 0, 1e4, IST], [prm.tilt, t('Eğim β [°]'), 0, 89, IST],
    [prm.fireRun, t('Kesintisiz blok en çok [m]'), 0, 1e6, IST], ...(fin(prm.fireRun) > 0 ? [[prm.fireWidth, t('Geçit genişliği [m]'), 0, 1e4, IST]] : []), [prm.tableGap, t('Masa arası boşluk [m]'), 0, 1e4],
    [prm.gapX, t('Modül arası boşluk x / y [m]'), 0, 100], [prm.gapY, t('Modül arası boşluk x / y [m]'), 0, 100], [prm.nCols, t('Masa: sütun × şerit'), 1, 1e4], [prm.nRows, t('Masa: sütun × şerit'), 1, 100],
    inplane ? [prm.rowGap, t('Sıra arası boşluk (eğik) [m]'), 0, 1e4, IST] : [prm.minAisle, t('En dar sıra arası geçiş [m]'), 0, 1e4, IST]]));
  if (errors.length) return { ok: false, errors, notes, tables: [], modules: [], rows: [], totals: null };
  const T = tableDims({ length: +mod.length, width: +mod.width }, prm.orient, prm.nCols, prm.nRows, Math.max(0, +prm.gapX || 0), Math.max(0, +prm.gapY || 0));
  const P = rowPitch(prm, T);
  notes.push(...P.notes);
  // geçit masaların arasında bırakılır: tek masa sınırı aşıyorsa hiçbir blok sınıra uymaz
  if (fin(prm.fireRun) > 0 && Math.max(T.width, P.footDepth) > +prm.fireRun + EPS) return { ok: false, errors: [t('Tek masa ({w} × {d} m, planda) kesintisiz blok sınırını ({run} m) aşıyor: masanın sütun ya da şerit sayısını azaltın', { w: fmtNum(T.width, 2), d: fmtNum(P.footDepth, 2), run: fmtNum(+prm.fireRun, 2) })], notes, tables: [], modules: [], rows: [], totals: null, pitch: P, table: T };
  if (P.errors.length || !(P.pitch > 0)) return { ok: false, errors: P.errors.length ? P.errors : [t('Sıra adımı belirlenemedi')], notes, tables: [], modules: [], rows: [], totals: null, pitch: P, table: T };
  const F = arrayFrame(fin(prm.azimuth) ?? 180, fin(prm.northDeg) ?? 90);
  const setback = Math.max(0, fin(prm.setback) ?? 0), clr = Math.max(0, fin(prm.clearance) ?? 0);
  const loc = (r) => r.map(F.toLocal);
  const bl = loc(boundary);
  const geo = {
    boundary: { pts: bl, margin: setback, closed: true },
    obstacles: (prm.obstacles || []).map(cleanRing).filter((r) => r.length >= 3).map((r) => ({ pts: loc(r), margin: clr, closed: true })),
    paths: (prm.paths || []).map((p) => ({ pts: loc(cleanRing(p.pts || p)), margin: Math.max(0, (fin(p.width) ?? fin(prm.pathWidth) ?? 0) / 2), closed: false })).filter((g) => g.pts.length >= 1),
  };
  const us = bl.map((p) => p[0]), vs = bl.map((p) => p[1]);
  geo.uRange = [Math.min(...us) - 1, Math.max(...us) + 1];
  const vmin = Math.min(...vs), vmax = Math.max(...vs);
  const dp = P.footDepth, pitch = P.pitch;
  const tg = Math.max(0, fin(prm.tableGap) ?? 0), gx = Math.max(0, +prm.gapX || 0);
  const fireRun = fin(prm.fireRun) > 0 ? +prm.fireRun : null, fireW = Math.max(0, fin(prm.fireWidth) ?? 0);
  const minCols = Math.max(1, Math.min(T.nCols, Math.round(fin(prm.minCols) ?? 1)));

  // tek bir u aralığına masaları dizer → [{u0, cols}]
  const pack = (a, b) => {
    const out = [];
    let cur = a, runStart = a;
    const widthOf = (c) => c * T.along + (c - 1) * gx;
    for (;;) {
      let c = T.nCols;
      let w = widthOf(c);
      if (fireRun && cur + w - runStart > fireRun + EPS && cur > runStart + EPS) { cur = cur - tg + Math.max(tg, fireW); runStart = cur; }
      if (cur + w > b + EPS) {
        if (!prm.fillPartial) break;
        c = Math.floor((b - cur + gx + EPS) / (T.along + gx));
        if (c < minCols) break;
        c = Math.min(c, T.nCols); w = widthOf(c);
      }
      out.push({ u0: cur, cols: c, w });
      cur += w + tg;
      if (c < T.nCols) break;
    }
    if (out.length && prm.align === 'center') {
      const used = out[out.length - 1].u0 + out[out.length - 1].w - a;
      const sh = (b - a - used) / 2;
      for (const t of out) t.u0 += sh;
    }
    return out;
  };

  const run = (phase) => {
    const rows = [];
    let v0 = vmin + setback + phase, blockStart = v0, prevEnd = null;
    for (let guard = 0; guard < 100000 && v0 + dp <= vmax - setback + EPS; guard++) {
      if (fireRun && prevEnd != null && v0 + dp - blockStart > fireRun + EPS) {
        const need = prevEnd + fireW;
        if (v0 < need) v0 = need;
        blockStart = v0;
        if (v0 + dp > vmax - setback + EPS) break;
      }
      const ivs = freeIntervals(geo, v0, dp);
      const tabs = [];
      for (const [a, b] of ivs) tabs.push(...pack(a, b));
      if (tabs.length) { rows.push({ v0, tables: tabs }); prevEnd = v0 + dp; }
      v0 += pitch;
    }
    return rows;
  };
  const count = (rows) => rows.reduce((s, r) => s + r.tables.reduce((q, t) => q + t.cols, 0), 0);
  let best = run(0), bestPhase = 0;
  if (prm.optimize) {
    for (let k = 1; k < 8; k++) {
      const ph = (pitch * k) / 8;
      const r = run(ph), n = count(r);
      if (n > count(best) + 0) { best = r; bestPhase = ph; }
    }
  }
  // 0 m geçit: bloklar yalnız masa ve sıra aralığıyla ayrılır; o aralık da yoksa masalar bitişir. Bitişik uzunluk sınırı aşıyorsa sınır uygulanmamıştır
  if (fireRun && !(fireW > 0)) {
    const asar = (L) => { let a = null, son = null; return L.some(([x, w]) => { if (a == null || x - son > EPS) a = x; son = x + w; return son - a > fireRun + EPS; }); };
    if (asar(best.map((r) => [r.v0, dp])) || best.some((r) => asar(r.tables.map((q) => [q.u0, q.w]).sort((p, q) => p[0] - q[0])))) return { ok: false, errors: [t('Geçit genişliği 0 m ve masa ya da sıra arasında boşluk yok: masalar bitişik kalır, kesintisiz blok sınırı ({run} m) uygulanamaz. Geçit genişliğine 0\'dan büyük değer girin', { run: fmtNum(fireRun, 2) })], notes, tables: [], modules: [], rows: [], totals: null, pitch: P, table: T };
    notes.push(t('Geçit genişliği 0 m: bloklar arasında geçit bırakılmadı, yalnız masa ve sıra aralığı var'));
  }
  // çıktı: masalar ve modüller (dünya koordinatı, m)
  const tables = [], modules = [], rowsOut = [];
  const cb = Math.cos(P.tilt * D2R);
  const modPlanDepth = T.slope * cb, stepV = (T.slope + (+prm.gapY || 0)) * cb;
  const rect = (u0, v0, w, d) => [F.toWorld(u0, v0), F.toWorld(u0 + w, v0), F.toWorld(u0 + w, v0 + d), F.toWorld(u0, v0 + d)];
  best.forEach((r, ri) => {
    const row = { index: ri, v0: r.v0, tables: [] };
    r.tables.sort((a, b) => a.u0 - b.u0).forEach((t, ti) => {
      const id = tables.length;
      const tab = { id, row: ri, col: ti, u0: t.u0, v0: r.v0, w: t.w, d: dp, cols: t.cols, lanes: T.nRows, corners: rect(t.u0, r.v0, t.w, dp), modules: [] };
      for (let j = 0; j < T.nRows; j++) {
        for (let i = 0; i < t.cols; i++) {
          const u = t.u0 + i * (T.along + gx), v = r.v0 + j * stepV;
          const m = { id: modules.length, table: id, row: ri, lane: j, col: i, u: u + T.along / 2, v: v + modPlanDepth / 2, u0: u, v0: v, w: T.along, d: modPlanDepth, corners: rect(u, v, T.along, modPlanDepth) };
          m.center = F.toWorld(m.u, m.v);
          modules.push(m); tab.modules.push(m.id);
        }
      }
      tables.push(tab); row.tables.push(id);
    });
    rowsOut.push(row);
  });
  const nMod = modules.length;
  const areaB = Math.abs(ringArea(boundary));
  const modArea = nMod * +mod.length * +mod.width;
  const Pmax = fin(mod.Pmax_W);
  const sizes = new Map();
  for (const t of tables) { const k = `${t.cols}×${t.lanes}`; sizes.set(k, (sizes.get(k) || 0) + 1); }
  if (!nMod) notes.push(t('Sınır içine hiç masa sığmadı — kenar payını, masa boyutunu ya da sıra adımını küçültün'));
  return {
    ok: true, errors, notes,
    frame: { thetaU: F.thetaU, face: F.face, azimuth: fin(prm.azimuth) ?? 180, northDeg: fin(prm.northDeg) ?? 90 },
    pitch: P, table: T, phase: bestPhase, rows: rowsOut, tables, modules,
    totals: {
      modules: nMod, tables: tables.length, rows: rowsOut.length, tableSizes: Object.fromEntries(sizes),
      kWp: Pmax > 0 ? (nMod * Pmax) / 1000 : null, boundaryArea: areaB, moduleArea: modArea,
      planCoverage: areaB > 0 ? (modArea * cb) / areaB : null, gcr: P.gcr, pitch: P.pitch,
    },
  };
}
