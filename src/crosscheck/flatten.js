// Çapraz kontrol — çizimi düz listeye çevirme: yazılar (yer, boy, yön, kapladığı kutu), yatay / dikey çizgiler, blok eklemeleri, tablolar.
// Blok içeriği açılır; her parça MODELDEKİ nesnenin kimliğini taşır. Kapalı / dondurulmuş katman okunmaz. Saf mantık, DOM yok.
import { mul, apply, textWidth, cleanText, cleanMText } from '../geometry.js';
import { ocsMatrix } from '../ocs.js';
import { blockEntities, cellMatrices } from '../count.js';
import { effectiveBlockName } from '../dxf/effname.js';
import { symbolInfo } from '../electrical.js';
import { isLegend } from '../diagsym.js';
import { isTable, cellPlain, cellAt, mergeRoot } from '../table/model.js';
import { foldDesc, kindFromText } from '../loadwords.js';

const MAX_DEPTH = 8, I = [1, 0, 0, 1, 0, 0];

/** Yön: 0 yatay, 1 dikey (90° / 270°), -1 eğik */
const dirOf = (a) => { const d = (((a * 180) / Math.PI) % 180 + 180) % 180; return d < 3 || d > 177 ? 0 : Math.abs(d - 90) < 3 ? 1 : -1; };

const SYM_NOT = /data|\btv\b|\btel\b|telefon|rj45|anahtar|switch|pano|panel|schalter|buat|kasa/;
/** Yabancı bloğun adından tür: 'priz' | 'aydinlatma' | null (ad kesin bilgi değildir) */
function foreignCat(name) {
  const d = foldDesc(name).replace(/[_\-.$*]+/g, ' ').trim();
  if (!d || SYM_NOT.test(d.replace(/led panel/, 'led'))) return null;
  const k = kindFromText(d);
  return k === 'priz' || k === 'aydinlatma' ? k : null;
}

/** Tablo modeli → hücre ızgarası [{s, r, c (kök)}]; birleşik hücrenin değeri bütün hücrelerinde görünür */
export function tableGrid(T) {
  const root = (r, c) => { const m = mergeRoot(T, r, c); return { s: cellPlain(cellAt(T, m.r, m.c)).replace(/\s*\n\s*/g, ' ').trim(), r: m.r, c: m.c }; };
  return T.rows.map((_, r) => T.cols.map((__, c) => root(r, c)));
}

/**
 * @param {{order, items: Map, blocks: Map, layers?: Map, layouts?: object[], units?: number}} doc CadDocument ya da aynı alanlı düz nesne
 * @returns {{texts, hs, vs, inserts, tables, boxes, spaces: number, count: number}[]} çizim alanı (model, her pafta) başına bir liste
 */
export function flattenDrawing(doc) {
  const out = [];
  const model = [];
  for (const id of doc.order || []) { const e = doc.items.get(id)?.e; if (e) model.push([id, e]); }
  out.push(flattenSpace(doc, model, ''));
  for (const l of doc.layouts || []) {
    const ents = l._doc ? l._doc.order.map((id) => l._doc.items.get(id)?.e) : l.entities;
    if (ents?.length) out.push(flattenSpace(doc, ents.map((e, i) => [`${l.name}:${i}`, e]), l.name));
  }
  return out;
}

function flattenSpace(doc, list, space) {
  const S = { space, texts: [], hs: [], vs: [], inserts: [], tables: [], count: list.length };
  const hidden = new Map();
  const isHidden = (n) => { let v = hidden.get(n); if (v === undefined) { const L = doc.layers?.get?.(n); v = !!L && (!!L.off || !!L.frozen); hidden.set(n, v); } return v; };
  const catCache = new Map();
  const catOf = (e) => {
    let c = catCache.get(e.name);
    if (c === undefined) {
      const n = effectiveBlockName(doc, e.name), i = symbolInfo(n);
      if (i) c = { name: n, cat: i.cat, sure: true };
      else { const k = /^[*_]/.test(n) ? null : foreignCat(n); c = { name: n, cat: k, sure: false }; }
      catCache.set(e.name, c);
    }
    return c;
  };
  const seg = (M, x1, y1, x2, y2, id) => {
    const [ax, ay] = apply(M, x1, y1), [bx, by] = apply(M, x2, y2), dx = Math.abs(bx - ax), dy = Math.abs(by - ay);
    if (!(dx + dy > 0) || !Number.isFinite(dx + dy)) return;
    if (dy <= dx * 0.002) S.hs.push({ y: (ay + by) / 2, a: Math.min(ax, bx), b: Math.max(ax, bx), id });
    else if (dx <= dy * 0.002) S.vs.push({ x: (ax + bx) / 2, a: Math.min(ay, by), b: Math.max(ay, by), id });
  };
  const push = (M, s, x, y, h, rot, ha, va, id, extra) => {
    if (!s || !(h > 0)) return;
    const [px, py] = apply(M, x, y), k = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1;
    if (!Number.isFinite(px + py)) return;
    const ang = Math.atan2(M[1] * Math.cos(rot) + M[3] * Math.sin(rot), M[0] * Math.cos(rot) + M[2] * Math.sin(rot));
    const H = h * k, w = textWidth(s, H) * (extra?.xs || 1), d = dirOf(ang);
    const u = ha === 1 || ha === 4 ? -w / 2 : ha === 2 ? -w : 0, v = va === 2 || ha === 4 ? -H / 2 : va === 3 ? -H : 0;
    const c = Math.cos(ang), n = Math.sin(ang), xs = [], ys = [];
    for (const [a, b] of [[u, v], [u + w, v], [u, v + H], [u + w, v + H]]) { xs.push(px + a * c - b * n); ys.push(py + a * n + b * c); }
    const t = { s, x: px, y: py, h: H, d, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), ids: [id], layer: extra?.layer || '0' };
    if (extra?.attr) t.attr = extra.attr;
    S.texts.push(t);
  };
  const textEnt = (M, e, id, layer, attr = null) => {
    const o = e.text && typeof e.text === 'object' ? { ...e, ...e.text } : e, s = cleanText(o.text).replace(/\s+$/, '');
    if (!s.trim()) return;
    const p = ((o.halign || o.valign) && o.endPoint) || o.startPoint || o.insertionPoint, ha = o.halign === 3 || o.halign === 5 ? 0 : o.halign || 0;
    const q = ha === 0 && o.halign ? o.startPoint : p;
    if (q) push(mul(M, ocsMatrix(e) || I), s, q.x, q.y, +o.textHeight, +o.rotation || 0, ha, o.valign || 0, id, { layer, xs: +o.xScale || 1, attr });
  };
  const mtextEnt = (M, e, id, layer) => {
    const lines = cleanMText(typeof e.text === 'string' ? e.text : e.text?.text || '').split('\n'), h = +e.textHeight, ap = e.attachmentPoint || 1, p = e.insertionPoint;
    if (!p || !(h > 0)) return;
    const rot = e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : +e.rotation || 0;
    const ls = h * (5 / 3) * (+e.lineSpacing || 1), ha = (ap - 1) % 3, row = Math.floor((ap - 1) / 3), H = (lines.length - 1) * ls + h;
    const top = row === 0 ? 0 : row === 1 ? H / 2 : H, c = Math.cos(rot), n = Math.sin(rot);
    lines.forEach((s, i) => { const v = top - h - i * ls; if (s.trim()) push(M, s.trim(), p.x - v * n, p.y + v * c, h, rot, ha, 0, id, { layer }); });
  };
  const visit = (e, M, id, depth, parentLayer, stack, box, inSym) => {
    if (!e || e.isVisible === false) return;
    const layer = depth && (!e.layer || e.layer === '0') ? parentLayer : e.layer || '0';
    if (isHidden(layer)) return;
    switch (e.type) {
      case 'TEXT': if (!inSym) textEnt(M, e, id, layer); return;
      case 'MTEXT': if (!inSym) mtextEnt(M, e, id, layer); return;
      case 'LINE': seg(M, e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y, id); return;
      case 'LWPOLYLINE': case 'POLYLINE2D': {
        const v = e.vertices || [], m = mul(M, ocsMatrix(e) || I);
        for (let i = 1; i < v.length; i++) if (!v[i - 1].bulge) seg(m, v[i - 1].x, v[i - 1].y, v[i].x, v[i].y, id);
        if (e.flag & 1 && v.length > 2) seg(m, v[v.length - 1].x, v[v.length - 1].y, v[0].x, v[0].y, id);
        return;
      }
      case 'INSERT': break;
      default: return;
    }
    if (depth === 0 && isTable(e)) {
      const blk = doc.blocks?.get(e.name), n0 = S.texts.length, h0 = S.hs.length, v0 = S.vs.length;
      if (blk) for (const C of cellMatrices(e, blk).cells) for (const k of blk.entities || []) visit(k, mul(M, C), id, depth + 1, layer, [e.name], blk.entities, false);
      const tx = S.texts.splice(n0), hs = S.hs.splice(h0), vs = S.vs.splice(v0), ip = e.insertionPoint || { x: 0, y: 0 };
      const xs = [ip.x, ...hs.flatMap((q) => [q.a, q.b]), ...tx.flatMap((q) => [q.x0, q.x1])], ys = [ip.y, ...vs.flatMap((q) => [q.a, q.b]), ...tx.flatMap((q) => [q.y0, q.y1])];
      const mm = (a, f) => a.reduce((p, q) => (f(p, q) ? p : q));
      S.tables.push({ id, T: e._tbl, h: tx.length ? tx[0].h : 1, box: [mm(xs, (p, q) => p < q), mm(ys, (p, q) => p < q), mm(xs, (p, q) => p > q), mm(ys, (p, q) => p > q)] });
      return;
    }
    const blk = doc.blocks?.get(e.name);
    if (stack.includes(e.name) || blk?._countTable) return;
    const info = catOf(e), sym = !inSym && info.cat && info.cat !== 'tek_hat' && info.cat !== 'sema' ? info : null;
    if (!sym && isLegend(e, doc.blocks)) return;
    const atts = {};
    for (const a of e.attribs || []) {
      const o = a.text && typeof a.text === 'object' ? a.text : a, s = cleanText(o.text || '').trim();
      if (!s || !a.tag) continue;
      atts[fold1(a.tag)] = s;
      if (!sym && !inSym && !((a.flags ?? 0) & 1) && a.isVisible !== false) textEnt(M, a, id, layer);
    }
    const { cells, weight } = cellMatrices(e, blk);
    for (const C of cells) {
      const m = mul(M, C);
      if (sym) {
        const bp = blk?.basePoint || { x: 0, y: 0 }, [x, y] = apply(m, bp.x || 0, bp.y || 0);
        S.inserts.push({ id, x, y, r: symbolRadius(blk, m, bp), name: info.name, cat: info.cat, sure: info.sure, atts, w: weight / cells.length, layer });
      }
      if (blk && depth < MAX_DEPTH && !(sym && info.sure)) for (const k of blockEntities(blk, e)) if (k?.type !== 'ATTDEF') visit(k, m, id, depth + 1, layer, [...stack, e.name], blk.entities, inSym || !!sym);
    }
  };
  for (const [id, e] of list) visit(e, I, id, 0, e.layer || '0', [], null, false);
  return S;
}

const fold1 = (s) => String(s).toUpperCase().replace(/İ/g, 'I').replace(/Ü/g, 'U').replace(/Ç/g, 'C').replace(/\s+/g, '_');
const radii = new WeakMap();
/** Sembolün kabaca yarıçapı (devre yazısının ne kadar yakın olması gerektiği) */
function symbolRadius(blk, m, bp) {
  if (!blk) return 0;
  let r = radii.get(blk);
  if (r === undefined) {
    r = 0;
    const p = (q) => { if (q) r = Math.max(r, Math.hypot((+q.x || 0) - (bp.x || 0), (+q.y || 0) - (bp.y || 0))); };
    for (const e of blk.entities || []) { p(e.startPoint); p(e.endPoint); if (e.center && e.radius) r = Math.max(r, Math.hypot(e.center.x - (bp.x || 0), e.center.y - (bp.y || 0)) + e.radius); for (const v of e.vertices || []) p(v); }
    radii.set(blk, r);
  }
  return r * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** Kağıdı 90° çevirir: dikey yazılı cetvel yatay okunur (ids ve özgün yer korunur) */
export function quarterTurn(S) {
  return {
    ...S, turned: true,
    texts: S.texts.map((t) => ({ ...t, o: t.o || t, d: t.d === 1 ? 0 : t.d === 0 ? 1 : -1, x: t.y, y: -t.x, x0: t.y0, x1: t.y1, y0: -t.x1, y1: -t.x0 })),
    hs: S.vs.map((l) => ({ y: -l.x, a: l.a, b: l.b, id: l.id })),
    vs: S.hs.map((l) => ({ x: l.y, a: -l.b, b: -l.a, id: l.id })),
  };
}

/** Sıralı dizide [lo, hi] aralığı (ikili arama); key: sıralama değeri */
export function range(arr, key, lo, hi) {
  let a = 0, b = arr.length;
  while (a < b) { const m = (a + b) >> 1; if (arr[m][key] < lo) a = m + 1; else b = m; }
  const i0 = a; b = arr.length;
  while (a < b) { const m = (a + b) >> 1; if (arr[m][key] <= hi) a = m + 1; else b = m; }
  return arr.slice(i0, a);
}
