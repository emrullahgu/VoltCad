// Blok sayımı (COUNT / SAY) ve canlı sayım tablosu (COUNTTABLE / SAYTABLO) — saf mantık, DOM yok.
// Kayıt ve arayüz: src/ext/count.js · Belge: docs/features/count.md
//
// Sayım modeli (FreeCAD ArchSchedule'ın "sorgu → tablo" fikri; kod alınmadı, yalnız fikir):
//   1) Örnekler (instances): çizimdeki her INSERT ve isteğe bağlı olarak blok tanımlarının içindeki (iç içe) INSERT'ler
//      dünya koordinatında tek tek çıkarılır. MINSERT (sütun × satır dizi ekleme) her hücre için ayrı örnek verir.
//   2) Kapsam süzgeci: tüm çizim, seçili nesneler, dikdörtgen pencere ya da kapalı sınır (çokgen).
//      Pencere/sınırda bir örnek, ekleme noktası alanın içindeyse sayılır (MINSERT'te hücre hücre).
//   3) Gruplama anahtarı: blok adı (+ dinamik görünürlük durumu) (+ seçilen öznitelik değerleri, ör. PANO/DEVRE) (+ katman).
//   4) Olası hatalar: üst üste binen kopyalar (aynı ad/durum/konum/açı/ölçek), patlatılmış semboller
//      (blok geometrisinin INSERT olmadan, benzerlik dönüşümüyle çizimde bulunması), tanımsız blok başvuruları.
import { ocsMatrix, planMul } from './ocs.js';
import { I, mul, translate, rotate, scale, apply, textWidth } from './geometry.js';
import { SYMBOLS, DYNAMIC_SYMBOLS, LABEL_KEYS } from './symbols.js';
import { effectiveBlockName } from './dxf/effname.js';
import { tOut, numLocale, getOutLang } from './i18n.js';
import { csvRow, csvCellQ } from './csvout.js';
import { srcOut } from './i18nout.js';

const TAU = Math.PI * 2;
/** MINSERT hücreleri bu sayıdan fazlaysa tek tek açılmaz (ekleme noktasında ağırlıklı tek örnek) */
export const MAX_CELLS = 10000;
/** İç içe blok derinlik sınırı (geometry.js tess ile aynı) */
const MAX_DEPTH = 16;
/** Patlatılmış sembol aramasında denenecek en çok varsayım (büyük çizimlerde süre sınırı) */
const MAX_HYPOTHESES = 400000;

// ---------------------------------------------------------------- temel yardımcılar

/**
 * Bir INSERT'in temsil ettiği blok adedi: MINSERT'te sütun × satır, normal eklemede 1.
 * (Metraj / boq.js, otomatik devre ve sayım aynı kuralı kullanır.)
 */
export const insertCount = (e) => Math.max(1, e?.columnCount || 1) * Math.max(1, e?.rowCount || 1);

/** Dinamik (görünürlük durumlu) bloğun etkin durumu: {name, idx} ya da null */
export function visState(blk, e) {
  const S = blk?._vis?.states;
  if (!S?.length) return null;
  return S.find((s) => s.name === e?._state) || S[0];
}

/** Bloğun bu eklemede görünen nesneleri (dinamik blokta yalnız etkin durum — geometry.js çizimiyle aynı) */
export function blockEntities(blk, e) {
  const ents = blk?.entities || [];
  const st = visState(blk, e);
  if (!st) return ents;
  const keep = new Set(st.idx);
  return ents.filter((_, i) => keep.has(i));
}

/** INSERT hücre dönüşümleri (blok → üst koordinat), geometry.js tess ile aynı sıra: T(ip)·R(rot)·T(c·dx, r·dy)·S(sx, sy)·T(−taban) */
export function cellMatrices(e, blk, limit = MAX_CELLS) {
  const bp = blk?.basePoint || { x: 0, y: 0 };
  const ip = e.insertionPoint || { x: 0, y: 0 };
  const cols = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1);
  const pre = ocsMatrix(e) || I;
  const base = mul(pre, mul(translate(+ip.x || 0, +ip.y || 0), rotate(e.rotation || 0)));
  const tail = mul(scale(e.xScale ?? 1, e.yScale ?? 1), translate(-(bp.x || 0), -(bp.y || 0)));
  if (cols * rows > limit) return { cells: [mul(base, tail)], weight: cols * rows };
  const cells = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push(mul(base, mul(translate(c * (e.columnSpacing || 0), r * (e.rowSpacing || 0)), tail)));
  return { cells, weight: 1 };
}

const attrText = (a) => String((typeof a?.text === 'object' ? a.text?.text : a?.text) ?? '');
const upTag = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR');
/** INSERT özniteliği (etiket büyük/küçük harf duyarsız); yoksa '' */
export function attrValue(e, tag) {
  const T = upTag(tag);
  const a = (e?.attribs || []).find((x) => upTag(x?.tag) === T);
  return a ? attrText(a).trim() : '';
}

const LABELS = new Map([...SYMBOLS, ...DYNAMIC_SYMBOLS].map((s) => [s.name, s.label.replace(' (dinamik)', '')]));
/** Görünen ad: VoltCAD sembolünde açıklama, diğer bloklarda blok adı */
export const blockLabel = (name) => LABELS.get(name) || String(name ?? '');
/** Metraj / fiyat / sözleşme anahtarındaki ad: sembolün görünen adı sonradan değişse de aynı kalır */
export const blockKey = (name) => LABEL_KEYS.get(name) || blockLabel(name);
/** Sayım satırının belge dilindeki [adı, durumu]: standart sembol çevrilir (ad — durum birlikte, yoksa yalnız ad); kullanıcının bloğu çevrilmez */
function outNames(r) {
  if (!LABELS.has(r.name)) return [r.name, r.state];
  const whole = r.state ? srcOut(r.label) : r.label;
  return whole !== r.label ? whole.split(' — ') : [srcOut(blockLabel(r.name)), r.state];
}

/** Sayıma girmeyen bloklar: anonim (*U, *D, *T…) ve sayım tablosunun kendisi */
const countable = (name, blk) => !!name && !String(name).startsWith('*') && !blk?._countTable;

/** Ayarları normalleştirir */
export function normalizeOptions(o = {}) {
  const attrs = (Array.isArray(o.attrs) ? o.attrs : String(o.attrs || '').split(/[,;]/)).map(upTag).filter(Boolean);
  let polygon = o.polygon || null;
  if (polygon && typeof polygon[0] === 'number') { const p = []; for (let i = 0; i + 1 < polygon.length; i += 2) p.push([polygon[i], polygon[i + 1]]); polygon = p; }
  let scope = o.scope || 'all';
  if (scope === 'window' && !(Array.isArray(o.window) && o.window.length === 4)) scope = 'all';
  if (scope === 'polygon' && !(polygon && polygon.length >= 3)) scope = 'all';
  if (scope === 'ids' && !o.ids) scope = 'all';
  const w = scope === 'window' ? [Math.min(o.window[0], o.window[2]), Math.min(o.window[1], o.window[3]), Math.max(o.window[0], o.window[2]), Math.max(o.window[1], o.window[3])] : null;
  return {
    _norm: true, scope, ids: scope === 'ids' ? [...o.ids] : null, window: w, polygon: scope === 'polygon' ? polygon : null,
    nested: o.nested !== false, states: o.states !== false, byLayer: !!o.byLayer, attrs: [...new Set(attrs)],
    names: o.names ? new Set([].concat(o.names)) : null, skip: typeof o.skip === 'function' ? o.skip : null,
    duplicates: o.duplicates !== false, exploded: o.exploded !== false, tol: +o.tol > 0 ? +o.tol : null,
  };
}

/** Çokgen içinde mi (ışın atma; kenar üstü içeride sayılır) */
export function pointInPolygon(x, y, poly, tol = 0) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    // kenar üzerinde mi
    const dx = xj - xi, dy = yj - yi, L2 = dx * dx + dy * dy;
    const t = L2 ? Math.max(0, Math.min(1, ((x - xi) * dx + (y - yi) * dy) / L2)) : 0;
    if (Math.hypot(xi + t * dx - x, yi + t * dy - y) <= tol) return true;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Kapsam testi (ekleme noktası) */
function inScope(o, x, y, tol) {
  if (o.window) { const w = o.window; return x >= w[0] - tol && x <= w[2] + tol && y >= w[1] - tol && y <= w[3] + tol; }
  if (o.polygon) return pointInPolygon(x, y, o.polygon, tol);
  return true;
}

/** Çizim ölçeğine göre varsayılan karşılaştırma toleransı: kapsam köşegeninin 1e-7'si */
export function defaultTolerance(doc) {
  let ext = null;
  try { ext = doc.extents?.(false); } catch { ext = null; }
  const d = ext ? Math.hypot(ext[2] - ext[0], ext[3] - ext[1]) : 0;
  return Math.max(1e-9, (isFinite(d) ? d : 0) * 1e-7);
}

// ---------------------------------------------------------------- örnekleri çıkarma

/**
 * Çizimdeki blok örnekleri (dünya koordinatında).
 * @returns {{instances: object[], missing: Map<string,{name,ids:Set,count}>}}
 *  örnek: {id (üst düzey nesne), name, state, attrs, layer, pt:[x,y], depth, rot, sc, mir, w (ağırlık), rowKey?}
 */
export function collectInstances(doc, opts = {}, tol = 0) {
  const o = opts._norm ? opts : normalizeOptions(opts);
  const instances = [], missing = new Map();
  const ids = o.ids || doc.order;
  const walk = (e, parentM, id, depth, parentLayer, stack, wParent, box = null) => {
    if (o.skip?.(e, box)) return; // MALIYET: tek hat şemasının sembolleri (src/diagsym.js); box: içinde durduğu bloğun nesneleri
    const name = e.name;
    const blk = doc.blocks.get(name);
    if (blk?._countTable || stack.includes(name)) return; // döngüsel blok başvurusu yeniden sayılmaz
    const layer = depth && (!e.layer || e.layer === '0') ? parentLayer : e.layer || '0';
    if (!blk && countable(name, blk)) {
      const m = missing.get(name) || { name, ids: new Set(), count: 0 };
      m.ids.add(id); m.count += insertCount(e) * wParent;
      missing.set(name, m);
    }
    const { cells, weight } = cellMatrices(e, blk);
    const w = weight * wParent;
    const st = visState(blk, e);
    const state = st ? st.name : typeof e._state === 'string' ? e._state : '';
    const shown = effectiveBlockName(doc, name); // Ü2.10a: AutoCAD dinamik blok örneği (*U12) kaynak bloğunun adıyla sayılır
    const want = countable(shown, blk) && (!o.names || o.names.has(shown) || o.names.has(name));
    const attrs = want && o.attrs.length ? Object.fromEntries(o.attrs.map((t) => [t, attrValue(e, t)])) : null;
    const bp = blk?.basePoint || { x: 0, y: 0 };
    const kids = o.nested && blk && depth < MAX_DEPTH ? blockEntities(blk, e).filter((x) => x?.type === 'INSERT') : [];
    const sub = kids.length ? [...stack, name] : stack;
    for (const C of cells) {
      const M = mul(parentM, C);
      if (want) {
        const [x, y] = apply(M, bp.x || 0, bp.y || 0);
        if (inScope(o, x, y, tol)) {
          const det = M[0] * M[3] - M[1] * M[2];
          instances.push({ id, name: shown, state, attrs, layer, pt: [x, y], depth, rot: Math.atan2(M[1], M[0]), sc: Math.sqrt(Math.abs(det)), mir: det < 0, w });
        }
      }
      for (const k of kids) walk(k, M, id, depth + 1, layer, sub, w, blk.entities);
    }
  };
  for (const id of ids) {
    const e = doc.items.get(id)?.e;
    if (!e || e.type !== 'INSERT') continue;
    walk(e, I, id, 0, e.layer || '0', [], 1);
  }
  return { instances, missing };
}

// ---------------------------------------------------------------- sayım

const SEP = '\u0001';
/** Satır anahtarı */
const rowKeyOf = (o, x) => [x.name, o.states ? x.state : '', ...(o.attrs.length ? o.attrs.map((t) => x.attrs?.[t] ?? '') : []), o.byLayer ? x.layer : ''].join(SEP);
const natural = (a, b) => String(a).localeCompare(String(b), 'tr', { numeric: true, sensitivity: 'base' });

/**
 * Blok sayımı.
 * @param {CadDocument} doc
 * @param {object} opts {scope:'all'|'ids'|'window'|'polygon', ids, window:[x0,y0,x1,y1], polygon:[[x,y]…],
 *   nested=true, states=true, byLayer=false, attrs:['PANO','DEVRE'] | 'PANO,DEVRE', names, duplicates=true, exploded=true, tol}
 * @returns {{rows, total, top, nested, issues:{duplicates, exploded, missing, explodedTruncated}, options, tol}}
 */
export function countBlocks(doc, opts = {}) {
  const o = normalizeOptions(opts);
  const tol = o.tol ?? defaultTolerance(doc);
  const { instances, missing } = collectInstances(doc, o, tol);
  const rows = new Map();
  for (const x of instances) {
    const key = rowKeyOf(o, x);
    x.rowKey = key;
    let r = rows.get(key);
    if (!r) {
      const base = blockLabel(x.name);
      r = { key, name: x.name, label: o.states && x.state ? `${base} — ${x.state}` : base, state: o.states ? x.state : '', attrs: x.attrs ? { ...x.attrs } : {}, layer: o.byLayer ? x.layer : '',
        count: 0, top: 0, nested: 0, ids: new Set(), pts: [], layers: new Set(), dup: 0, exploded: 0 };
      rows.set(key, r);
    }
    r.count += x.w;
    if (x.depth) r.nested += x.w; else r.top += x.w;
    r.ids.add(x.id); r.layers.add(x.layer);
    if (r.pts.length < 20000) r.pts.push(x.pt);
  }
  const issues = { duplicates: [], exploded: [], missing: [...missing.values()].map((m) => ({ name: m.name, label: blockLabel(m.name), ids: [...m.ids], count: m.count })), explodedTruncated: false };
  if (o.duplicates) {
    issues.duplicates = findDuplicates(instances.filter((x) => !x.depth), tol);
    for (const g of issues.duplicates) for (const x of g.members.slice(1)) { const r = rows.get(x.rowKey); if (r) r.dup += x.w; }
  }
  if (o.exploded) {
    // ölçekler ve aranacak adlar kapsamdan bağımsız: tüm çizimdeki eklemelerden
    const every = o.scope === 'all' ? instances : collectInstances(doc, { ...o, scope: 'all', ids: null, window: null, polygon: null }, tol).instances;
    const scales = new Map();
    for (const x of every) { let s = scales.get(x.name); if (!s) scales.set(x.name, (s = new Set([1]))); s.add(+x.sc.toPrecision(12)); }
    const names = o.names ? [...o.names] : [...scales.keys()];
    for (const n of names) if (!scales.has(n)) scales.set(n, new Set([1]));
    const fx = findExploded(doc, names.filter((n) => doc.blocks.has(n)), { scales, tol, scope: o });
    issues.exploded = fx.found;
    issues.explodedTruncated = fx.truncated;
    for (const g of fx.found) {
      const r = [...rows.values()].find((q) => q.name === g.name && (!o.states || !g.state || q.state === g.state)) || [...rows.values()].find((q) => q.name === g.name);
      if (r) r.exploded++;
    }
  }
  const list = [...rows.values()].sort((a, b) => natural(a.label, b.label) || o.attrs.reduce((s, t) => s || natural(a.attrs[t], b.attrs[t]), 0) || natural(a.layer, b.layer));
  for (const r of list) r.ids = [...r.ids];
  let total = 0, top = 0, nested = 0;
  for (const r of list) { total += r.count; top += r.top; nested += r.nested; }
  return { rows: list, total, top, nested, issues, options: o, tol };
}

/** Tek blok adının sayısı (kapsam ayarlarıyla) */
export function countName(doc, name, opts = {}) {
  const r = countBlocks(doc, { ...opts, names: [name], duplicates: false, exploded: false });
  return r.rows.reduce((s, x) => s + x.count, 0);
}

// ---------------------------------------------------------------- üst üste binen kopyalar

const angDiff = (a, b) => { let d = (a - b) % TAU; if (d < 0) d += TAU; return Math.min(d, TAU - d); };

/**
 * Aynı blok (ve aynı dinamik durum) aynı konumda, aynı açı / ölçek / ayna ile birden çok kez eklenmişse grup döner.
 * Farklı açılı aynı noktadaki ekler (ör. duvarın iki yüzündeki sırt sırta prizler) kopya sayılmaz.
 * @returns {{name, label, state, pt, ids, n, extra, members}[]}
 */
export function findDuplicates(instances, tol) {
  const q = Math.max(tol, 1e-12) * 4;
  const cell = new Map();
  const parent = instances.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const same = (a, b) => a.name === b.name && a.state === b.state && a.mir === b.mir && Math.abs(a.sc - b.sc) <= 1e-9 * Math.max(1, a.sc) && angDiff(a.rot, b.rot) <= 1e-7
    && Math.hypot(a.pt[0] - b.pt[0], a.pt[1] - b.pt[1]) <= tol;
  instances.forEach((x, i) => {
    const cx = Math.round(x.pt[0] / q), cy = Math.round(x.pt[1] / q);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const j of cell.get(`${cx + dx},${cy + dy}`) || []) if (same(instances[j], x)) parent[find(i)] = find(j);
    }
    const k = `${cx},${cy}`;
    const c = cell.get(k); if (c) c.push(i); else cell.set(k, [i]);
  });
  const groups = new Map();
  instances.forEach((x, i) => { const r = find(i); const g = groups.get(r); if (g) g.push(x); else groups.set(r, [x]); });
  const out = [];
  for (const m of groups.values()) {
    if (m.length < 2) continue;
    const n = m.reduce((s, x) => s + x.w, 0);
    out.push({ name: m[0].name, label: blockLabel(m[0].name), state: m[0].state, pt: m[0].pt, ids: [...new Set(m.map((x) => x.id))], n, extra: n - m[0].w, members: m });
  }
  return out.sort((a, b) => natural(a.label, b.label) || a.pt[0] - b.pt[0] || a.pt[1] - b.pt[1]);
}

// ---------------------------------------------------------------- patlatılmış semboller

/**
 * Nesnenin karşılaştırma öğeleri (dünya / blok koordinatında):
 *  s: doğru parçası {a, b}  ·  c: daire {c, r}  ·  a: yay {c, r, p, q} (uçlar sırasız karşılaştırılır)  ·  t: yazı {p, str}
 * LINE, LWPOLYLINE / POLYLINE2D (yaylı kenarlar dahil), CIRCLE, ARC, SOLID/TRACE kenarları, TEXT/MTEXT (konum + metin).
 * Öznitelik tanımı (ATTDEF), tarama vb. yok sayılır.
 */
export function entityFeatures(e, M = I) {
  const F = [];
  if (!e) return F;
  const m = planMul(M, ocsMatrix(e) || I);
  const P = (p) => apply(m, +p.x || 0, +p.y || 0);
  const k = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
  const seg = (a, b) => { if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 0) F.push({ k: 's', a, b }); };
  switch (e.type) {
    case 'LINE': if (e.startPoint && e.endPoint) seg(P(e.startPoint), P(e.endPoint)); break;
    case 'CIRCLE': if (e.center && e.radius > 0) F.push({ k: 'c', c: P(e.center), r: e.radius * k }); break;
    case 'ARC': {
      if (!e.center || !(e.radius > 0)) break;
      const c = e.center, r = e.radius;
      F.push({ k: 'a', c: P(c), r: r * k, p: P({ x: c.x + r * Math.cos(e.startAngle || 0), y: c.y + r * Math.sin(e.startAngle || 0) }), q: P({ x: c.x + r * Math.cos(e.endAngle || 0), y: c.y + r * Math.sin(e.endAngle || 0) }) });
      break;
    }
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const V = (e.vertices || []).map((v) => v?.vertex ? { ...v.vertex, bulge: v.bulge ?? v.vertex.bulge } : v).filter((v) => v && Number.isFinite(+v.x) && Number.isFinite(+v.y));
      const closed = !!((e.flag ?? e.flags ?? 0) & 1);
      const n = V.length;
      for (let i = 0; i < (closed ? n : n - 1); i++) {
        const a = V[i], b = V[(i + 1) % n];
        const bu = +a.bulge || 0;
        if (Math.abs(bu) < 1e-12) { seg(P(a), P(b)); continue; }
        const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
        if (!(L > 0)) continue;
        const th = 4 * Math.atan(bu), r = Math.abs(L / (2 * Math.sin(th / 2)));
        const d = (L / 2) / Math.tan(th / 2); // merkezin kirişe uzaklığı (işaretli)
        const cx = (a.x + b.x) / 2 - (dy / L) * d, cy = (a.y + b.y) / 2 + (dx / L) * d;
        F.push({ k: 'a', c: P({ x: cx, y: cy }), r: r * k, p: P(a), q: P(b) });
      }
      break;
    }
    case 'TEXT': case 'MTEXT': {
      const t = e.type === 'TEXT' ? e.startPoint : e.insertionPoint;
      const str = String(e.text ?? '');
      if (t && str.trim()) F.push({ k: 't', p: P(t), str });
      break;
    }
    case 'SOLID': case 'TRACE': {
      const C = [e.corner1, e.corner2, e.corner4 || e.corner3, e.corner3].filter(Boolean).map(P);
      const U = [];
      for (const p of C) if (!U.some((u) => Math.hypot(u[0] - p[0], u[1] - p[1]) <= 1e-12)) U.push(p);
      if (U.length >= 2) for (let i = 0; i < U.length; i++) { const a = U[i], b = U[(i + 1) % U.length]; if (U.length === 2 && i === 1) break; seg(a, b); }
      break;
    }
    default: break;
  }
  return F;
}

const near = (p, q, t) => Math.abs(p[0] - q[0]) <= t && Math.abs(p[1] - q[1]) <= t && Math.hypot(p[0] - q[0], p[1] - q[1]) <= t;
const keyPt = (f) => (f.k === 's' ? [(f.a[0] + f.b[0]) / 2, (f.a[1] + f.b[1]) / 2] : f.k === 't' ? f.p : f.c);
const segLen = (f) => Math.hypot(f.b[0] - f.a[0], f.b[1] - f.a[1]);
function featMatch(f, g, t) {
  if (f.k !== g.k) return false;
  if (f.k === 's') return (near(f.a, g.a, t) && near(f.b, g.b, t)) || (near(f.a, g.b, t) && near(f.b, g.a, t));
  if (f.k === 't') return f.str === g.str && near(f.p, g.p, t);
  if (Math.abs(f.r - g.r) > t || !near(f.c, g.c, t)) return false;
  return f.k === 'c' || (near(f.p, g.p, t) && near(f.q, g.q, t)) || (near(f.p, g.q, t) && near(f.q, g.p, t));
}
function xfFeat(f, H, s) {
  const A = (p) => apply(H, p[0], p[1]);
  if (f.k === 's') return { k: 's', a: A(f.a), b: A(f.b) };
  if (f.k === 'c') return { k: 'c', c: A(f.c), r: f.r * s };
  if (f.k === 't') return { k: 't', p: A(f.p), str: f.str };
  return { k: 'a', c: A(f.c), r: f.r * s, p: A(f.p), q: A(f.q) };
}

/** Çizimdeki üst düzey (INSERT olmayan) nesnelerin öğe dizini */
export function featureIndex(doc, ids = doc.order, tol) {
  const q = Math.max(tol, 1e-12) * 4;
  const grid = new Map(), segs = [];
  for (const id of ids) {
    const e = doc.items.get(id)?.e;
    if (!e || e.type === 'INSERT') continue;
    for (const f of entityFeatures(e)) {
      f.id = id;
      const [x, y] = keyPt(f);
      const k = `${Math.round(x / q)},${Math.round(y / q)}`;
      const c = grid.get(k); if (c) c.push(f); else grid.set(k, [f]);
      if (f.k === 's') segs.push({ len: segLen(f), f });
    }
  }
  segs.sort((a, b) => a.len - b.len);
  const lookup = (f, t) => {
    const [x, y] = keyPt(f);
    const cx = Math.round(x / q), cy = Math.round(y / q);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (const g of grid.get(`${cx + dx},${cy + dy}`) || []) if (featMatch(f, g, t)) return g;
    return null;
  };
  /** uzunluğu [lo, hi] aralığındaki parçalar */
  const segsBetween = (lo, hi) => {
    let a = 0, b = segs.length;
    while (a < b) { const m = (a + b) >> 1; if (segs[m].len < lo) a = m + 1; else b = m; }
    const out = [];
    for (let i = a; i < segs.length && segs[i].len <= hi; i++) out.push(segs[i].f);
    return out;
  };
  return { lookup, segsBetween, size: segs.length };
}

/** Bloğun karşılaştırma öğeleri (blok koordinatında; dinamik blokta her durum ayrı) */
export function blockSignatures(blk) {
  const variants = blk?._vis?.states?.length
    ? blk._vis.states.map((s) => ({ state: s.name, ents: blockEntities(blk, { _state: s.name }) }))
    : [{ state: '', ents: blk?.entities || [] }];
  return variants.map((v) => {
    const feats = [];
    for (const e of v.ents) if (e && e.type !== 'INSERT') feats.push(...entityFeatures(e));
    let anchor = null;
    for (const f of feats) if (f.k === 's' && (!anchor || segLen(f) > segLen(anchor))) anchor = f;
    return { state: v.state, feats, anchor };
  }).filter((v) => v.anchor && v.feats.filter((f) => f.k !== 't').length >= 2);
}

/**
 * Patlatılmış (INSERT olmadan geometrisi duran) blok örnekleri.
 * Yöntem: bloğun en uzun doğru parçası çapa alınır; çizimde uzunluğu (bilinen ekleme ölçekleri × çapa boyu) tutan her parça için
 * 2 yön × (aynasız / aynalı) benzerlik dönüşümü kurulur ve bloğun diğer tüm öğeleri tolerans içinde aranır. Tümü bulunursa örnek kaydedilir.
 * @param {string[]} names aranacak bloklar
 * @param {{scales: Map<string, Set<number>>, tol:number, scope?:object}} o
 * @returns {{found: {name,label,state,pt,rot,sc,mir,ids}[], truncated:boolean}}
 */
export function findExploded(doc, names, o) {
  const tol = o.tol ?? defaultTolerance(doc);
  const scope = o.scope || { scope: 'all' };
  const ids = scope.ids || doc.order;
  const found = [];
  if (!names.length) return { found, truncated: false };
  const idx = featureIndex(doc, ids, tol);
  if (!idx.size) return { found, truncated: false };
  let budget = MAX_HYPOTHESES, truncated = false;
  const seen = new Set();
  for (const name of names) {
    const blk = doc.blocks.get(name);
    if (!blk || blk._countTable) continue;
    const bp = blk.basePoint || { x: 0, y: 0 };
    const scales = [...(o.scales?.get(name) || [1])].filter((s) => s > 0);
    for (const sig of blockSignatures(blk)) {
      const { a, b } = sig.anchor;
      const l0 = segLen(sig.anchor);
      for (const s of scales) {
        const t = Math.max(tol, l0 * s * 1e-9);
        for (const g of idx.segsBetween(l0 * s - 2 * t, l0 * s + 2 * t)) {
          for (const [p, q] of [[g.a, g.b], [g.b, g.a]]) for (const mir of [false, true]) {
            if (--budget < 0) { truncated = true; break; }
            const my = mir ? -1 : 1;
            const th = Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.atan2(my * (b[1] - a[1]), b[0] - a[0]);
            const H = mul(translate(p[0], p[1]), mul(rotate(th), mul(scale(s, my * s), translate(-a[0], -a[1]))));
            const used = new Set([g.id]);
            let ok = true;
            for (const f of sig.feats) {
              if (f === sig.anchor) continue;
              const m = idx.lookup(xfFeat(f, H, s), t);
              if (!m) { ok = false; break; }
              used.add(m.id);
            }
            if (!ok) continue;
            const key = `${name}${SEP}${[...used].sort((x, y) => x - y).join(',')}`;
            if (seen.has(key)) continue;
            const [x, y] = apply(H, bp.x || 0, bp.y || 0);
            if ((scope.window || scope.polygon) && !inScope(scope, x, y, tol)) continue;
            seen.add(key);
            found.push({ name, label: blockLabel(name), state: sig.state, pt: [x, y], rot: Math.atan2(H[1], H[0]), sc: s, mir, ids: [...used] });
          }
          if (truncated) break;
        }
        if (truncated) break;
      }
      if (truncated) break;
    }
    if (truncated) break;
  }
  // Alt küme eşleşmeleri atılır: tüm nesneleri daha büyük bir eşleşmeye ait olan örnek (ör. "Vavien" içinde "Adi" anahtar,
  // "Çift priz" içinde "Topraklı priz") ayrı patlatılmış sembol sayılmaz.
  found.sort((a, b) => b.ids.length - a.ids.length);
  const claimed = new Set(), kept = [];
  for (const g of found) {
    if (g.ids.every((id) => claimed.has(id))) continue;
    for (const id of g.ids) claimed.add(id);
    kept.push(g);
  }
  kept.sort((a, b) => natural(a.label, b.label) || a.pt[0] - b.pt[0] || a.pt[1] - b.pt[1]);
  return { found: kept, truncated };
}

// ---------------------------------------------------------------- sayım tablosu (COUNTTABLE)

/** Tablo sütunları (seçeneklere göre) */
export function tableColumns(o) {
  return [tOut('No'), tOut('Blok / sembol'), ...o.attrs, ...(o.byLayer ? [tOut('Katman')] : []), tOut('Adet')];
}

/** Tablo verisi (başlık hariç satırlar) */
export function tableData(res) {
  const o = res.options;
  return res.rows.map((r, i) => [String(i + 1), outNames(r).filter(Boolean).join(' — '), ...o.attrs.map((t) => r.attrs[t] || '—'), ...(o.byLayer ? [r.layer] : []), fmtCount(r.count)]);
}
export const fmtCount = (n) => Number(n).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: 0 });

/** Kapsam açıklaması */
export function scopeText(o) {
  if (o.scope === 'window') return tOut('pencere');
  if (o.scope === 'polygon') return tOut('kapalı sınır');
  if (o.scope === 'ids') return tOut('seçim');
  return tOut('tüm çizim');
}


/**
 * Sayım tablosunun blok içi nesneleri (sol üst köşe 0,0; aşağı doğru). Katman 0, renk ByBlock: INSERT'in katman/rengini alır.
 * @returns {{entities: object[], width: number, height: number}}
 */
export function countTableEntities(res, { h = 2.5, title = tOut('BLOK SAYIM TABLOSU') } = {}) {
  const o = res.options;
  const E = [];
  const P = { layer: '0', colorIndex: 0 };
  const line = (x1, y1, x2, y2) => E.push({ type: 'LINE', ...P, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
  const text = (s, x, y, th, ha = 0) => E.push({ type: 'TEXT', ...P, text: String(s), startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: th, rotation: 0, xScale: 1, halign: ha, valign: 2 });
  const head = tableColumns(o);
  const data = tableData(res);
  const foot = ['', tOut('TOPLAM'), ...o.attrs.map(() => ''), ...(o.byLayer ? [''] : []), fmtCount(res.total)];
  const grid = [head, ...data, foot];
  const th = h * 0.85, pad = h * 0.6;
  const widths = head.map((_, j) => Math.max(h * 3, ...grid.map((r) => textWidth(String(r[j] ?? ''), th) * 1.05 + 2 * pad)));
  const W = widths.reduce((s, v) => s + v, 0), rh = h * 2;
  // başlık
  text(title, 0, h * 0.9, h * 1.3, 0);
  E[E.length - 1].valign = 0;
  const sub = tOut('Kapsam: {scope}', { scope: scopeText(o) }) + (o.nested ? ' · ' + tOut('iç içe bloklar dahil') : '') + (o.states ? '' : ' · ' + tOut('dinamik durumlar birleşik'));
  // tablo
  const rowsN = grid.length;
  for (let i = 0; i <= rowsN; i++) line(0, -i * rh, W, -i * rh);
  line(0, -rh + rh * 0.06, W, -rh + rh * 0.06); // başlık satırı çift çizgi
  line(0, -(rowsN - 1) * rh - rh * 0.06, W, -(rowsN - 1) * rh - rh * 0.06); // toplam satırı üst çift çizgi
  let x = 0;
  for (let j = 0; j <= head.length; j++) { line(x, 0, x, -rowsN * rh); if (j < head.length) x += widths[j]; }
  grid.forEach((r, i) => {
    let cx = 0;
    r.forEach((s, j) => {
      if (s !== '' && s != null) {
        const right = j === head.length - 1 || j === 0;
        text(s, right ? cx + widths[j] - pad : cx + pad, -i * rh - rh / 2, th, right ? 2 : 0);
      }
      cx += widths[j];
    });
  });
  text(sub, 0, -rowsN * rh - h * 1.4, h * 0.7, 0);
  return { entities: E, width: W, height: rowsN * rh };
}

/** Tablo içeriğinin imzası (değişmediyse blok yeniden kurulmaz) */
export function tableSignature(res, t) {
  return JSON.stringify([t.h, t.title, tableColumns(res.options), tableData(res), res.total, scopeText(res.options), res.options.nested, res.options.states]);
}

// ---- tablo ayarlarının kalıcılığı (.vcad: blok._countTable · DXF: başlık yazısında VOLTCAD XDATA) ----

const XKEY = '_countTable';
const CHUNK = 240;
const num = (v) => String(+(+v).toPrecision(12));

/** Tablo ayarları → saklanacak sade nesne (yalnız kalıcı tutulabilen kapsamlar: tüm çizim / pencere / sınır) */
export function tableOptions(o, { h = 2.5, title = tOut('BLOK SAYIM TABLOSU') } = {}) {
  const n = normalizeOptions(o);
  const scope = n.scope === 'ids' ? 'all' : n.scope;
  return { v: 1, scope, window: scope === 'window' ? n.window : null, polygon: scope === 'polygon' ? n.polygon.map((p) => [+p[0], +p[1]]) : null,
    nested: n.nested, states: n.states, byLayer: n.byLayer, attrs: n.attrs, h: +h > 0 ? +h : 2.5, title: String(title || tOut('BLOK SAYIM TABLOSU')) };
}

/** Ayarlar → ASCII dizgi parçaları (her biri ≤ 240 karakter; DXF XDATA 1000 sınırı 255 bayt) */
export function encodeTableOptions(t) {
  const enc = encodeURIComponent;
  const parts = [`v=1`, `sc=${t.scope}`, `n=${t.nested ? 1 : 0}`, `s=${t.states ? 1 : 0}`, `l=${t.byLayer ? 1 : 0}`, `h=${num(t.h)}`, `t=${enc(t.title)}`];
  if (t.attrs?.length) parts.push(`a=${t.attrs.map(enc).join(',')}`);
  if (t.scope === 'window' && t.window) parts.push(`w=${t.window.map(num).join(',')}`);
  if (t.scope === 'polygon' && t.polygon) parts.push(`p=${t.polygon.map((p) => `${num(p[0])},${num(p[1])}`).join(',')}`);
  const s = parts.join(';');
  const out = [];
  for (let i = 0; i < s.length; i += CHUNK) out.push(s.slice(i, i + CHUNK));
  return out;
}

/** encodeTableOptions tersi (hatalı/eksik alanlar varsayılana döner) */
export function decodeTableOptions(chunks) {
  const s = [].concat(chunks).join('');
  const kv = new Map();
  for (const p of s.split(';')) { const i = p.indexOf('='); if (i > 0) kv.set(p.slice(0, i), p.slice(i + 1)); }
  if (kv.get('v') !== '1') return null;
  const dec = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
  const nums = (x) => String(x || '').split(',').filter((v) => v !== '').map(Number);
  let scope = kv.get('sc') || 'all';
  let window = null, polygon = null;
  if (scope === 'window') { const w = nums(kv.get('w')); if (w.length === 4 && w.every(Number.isFinite)) window = w; else scope = 'all'; }
  if (scope === 'polygon') { const p = nums(kv.get('p')); if (p.length >= 6 && p.length % 2 === 0 && p.every(Number.isFinite)) { polygon = []; for (let i = 0; i < p.length; i += 2) polygon.push([p[i], p[i + 1]]); } else scope = 'all'; }
  if (!['all', 'window', 'polygon'].includes(scope)) scope = 'all';
  const h = +kv.get('h');
  return { v: 1, scope, window, polygon, nested: kv.get('n') !== '0', states: kv.get('s') !== '0', byLayer: kv.get('l') === '1',
    attrs: kv.get('a') ? kv.get('a').split(',').map(dec).filter(Boolean) : [], h: h > 0 ? h : 2.5, title: kv.has('t') ? dec(kv.get('t')) : tOut('BLOK SAYIM TABLOSU') };
}

/** XDATA öğeleri (dxfcompat.js writeWithXdata _vcx biçimi): [[1000, anahtar], [1000, değer], ...] */
export function tableXdataItems(t) {
  const items = [];
  encodeTableOptions(t).forEach((c, i) => items.push([1000, i ? `${XKEY}${i}` : XKEY], [1000, c]));
  return items;
}

/** Okunan XDATA (dxfcompat.js parseXdataValues Map'i) → ayarlar ya da null */
export function tableOptionsFromXdata(map) {
  if (!map || typeof map.get !== 'function' || typeof map.get(XKEY) !== 'string') return null;
  const chunks = [map.get(XKEY)];
  for (let i = 1; typeof map.get(`${XKEY}${i}`) === 'string'; i++) chunks.push(map.get(`${XKEY}${i}`));
  return decodeTableOptions(chunks);
}

/** Tablo ayarlarından sayım (sayım tablosu her zaman model alanını sayar) */
export function countForTable(doc, t) {
  return countBlocks(doc, { scope: t.scope, window: t.window, polygon: t.polygon, nested: t.nested, states: t.states, byLayer: t.byLayer, attrs: t.attrs, duplicates: false, exploded: false });
}

/** Sayım tablosu bloğunun nesnelerini kurar (blok tanımı yerinde güncellenir). true: içerik değişti */
export function buildCountTableBlock(doc, blk) {
  const t = blk._countTable;
  const res = countForTable(doc, t);
  const sig = tableSignature(res, t);
  if (blk._countSig === sig && blk.entities?.length) return false;
  const { entities } = countTableEntities(res, t);
  // DXF kalıcılığı: başlık yazısı VOLTCAD XDATA'sını taşır (blok içi nesneler dxfcompat geri yüklemesinde dokunulmadan kalır)
  if (entities[0]) entities[0]._vcx = tableXdataItems(t);
  blk.entities = entities;
  blk._countSig = sig;
  return true;
}

/** Yeni sayım tablosu bloğu adı: VC_SAYIM_TABLO_n */
export function newTableBlockName(doc) {
  let k = 1;
  while (doc.blocks.has(`VC_SAYIM_TABLO_${k}`)) k++;
  return `VC_SAYIM_TABLO_${k}`;
}

/**
 * Sayım tablosu oluşturur: blok (ayarlarla) + sol üst köşesi `at` olan INSERT nesnesi (çizime eklenmez; çağıran addEntities ile ekler).
 * @returns {{name, insert}}
 */
export function createCountTable(doc, opts, at, { h = 2.5, title, props = {} } = {}) {
  const t = tableOptions(opts, { h, title });
  const name = newTableBlockName(doc);
  const blk = { name, basePoint: { x: 0, y: 0, z: 0 }, entities: [], _countTable: t };
  doc.blocks.set(name, blk);
  buildCountTableBlock(doc, blk);
  const insert = { type: 'INSERT', layer: '0', colorIndex: 256, ...props, name, insertionPoint: { x: at[0], y: at[1], z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 };
  return { name, insert };
}

/** Belgelerde (model + açık paftalar) bloğa başvuran öğeler */
function referencingItems(docs, names) {
  const out = [];
  for (const d of docs) for (const it of d.items.values()) if (it.e?.type === 'INSERT' && names.has(it.e.name)) out.push([d, it]);
  return out;
}

/**
 * Canlı sayım tabloları: model alanındaki sayım değiştiyse tablo bloklarını yeniden kurar ve bunlara başvuran
 * INSERT'leri (model + açık paftalar) yeniden çizime hazırlar. Geri al yığınına girmez (alan gibi her an yeniden hesaplanır).
 * @param {CadDocument} doc model alanı belgesi
 * @param {{force?: boolean}} [o]
 * @returns {string[]} güncellenen tablo blokları
 */
export function refreshCountTables(doc, { force = false } = {}) {
  const tables = [...doc.blocks.values()].filter((b) => b?._countTable);
  if (!tables.length) return [];
  const docs = [doc, ...(doc.layouts || []).map((L) => L._doc).filter(Boolean)];
  const used = new Set();
  for (const d of docs) for (const it of d.items.values()) if (it.e?.type === 'INSERT' && doc.blocks.get(it.e.name)?._countTable) used.add(it.e.name);
  for (const L of doc.layouts || []) if (!L._doc) for (const e of L.entities || []) if (e?.type === 'INSERT' && doc.blocks.get(e.name)?._countTable) used.add(e.name);
  const changed = [];
  for (const b of tables) {
    if (!used.has(b.name)) continue;
    if (force) b._countSig = null;
    if (buildCountTableBlock(doc, b)) changed.push(b.name);
  }
  if (changed.length) {
    const names = new Set(changed);
    for (const [d, it] of referencingItems(docs, names)) d._build(it);
  }
  return changed;
}

/** Yüklemede (DXF): blok içindeki başlık yazısının XDATA'sından tablo ayarlarını geri kurar. readXdata: (e) => Map|null */
export function restoreCountTables(doc, readXdata) {
  let n = 0;
  for (const b of doc.blocks.values()) {
    if (!b || b._countTable) continue;
    for (const e of b.entities || []) {
      const t = tableOptionsFromXdata(readXdata(e));
      if (t) { b._countTable = t; b._countSig = null; n++; break; }
    }
  }
  return n;
}

// ---------------------------------------------------------------- CSV

/** Sayım sonucunu CSV (Excel, ; ayraçlı, UTF-8 BOM) olarak verir */
export function countCsv(res) {
  const o = res.options;
  const head = [tOut('Blok'), tOut('Açıklama'), ...(o.states ? [tOut('Durum')] : []), ...o.attrs, ...(o.byLayer ? [tOut('Katman')] : []), tOut('Adet'), tOut('Üst düzey'), tOut('İç içe'), tOut('Olası kopya'), tOut('Parçalanmış?')];
  const lines = [head, ...res.rows.map((r) => [r.name, outNames(r)[0], ...(o.states ? [outNames(r)[1]] : []), ...o.attrs.map((t) => r.attrs[t] || ''), ...(o.byLayer ? [r.layer] : []), r.count, r.top, r.nested, r.dup, r.exploded]),
    [tOut('TOPLAM'), '', ...(o.states ? [''] : []), ...o.attrs.map(() => ''), ...(o.byLayer ? [''] : []), res.total, res.top, res.nested, '', '']];
  return '﻿' + lines.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}
