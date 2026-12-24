// Tablo çizimi — modelden (src/table/model.js) blok içeriği, ölçüler, isabet testi ve blok yaşam döngüsü. Saf mantık, DOM yok.
//
// Bloğun orijini tablonun ekleme noktasıdır (sol üst köşe; yukarı doğru tabloda sol alt). Blok adı içerikten türetilir
// (*U + özet): aynı içerikli kopyalar aynı bloğu paylaşır, geri al / yinele ve ortak çalışmada eksik blok yerinde yeniden kurulur.
import { mul, translate, rotate, scale, tess, textWidth, I, LW_TABLE } from '../geometry.js';
import { layoutMText } from '../text/mtextlayout.js';
import { hexToRgb } from '../colors.js';
import { attribsFor } from '../palettes.js';
import { isTable, nRows, nCols, cellAt, covered, mergeRoot, merges, cellFormat, edgeStyle, tableStyleOf, minRow, rowClass, recalc, holdMerges } from './model.js';

/** Tablonun geçerli stili: tablo stili × tablo ölçeği (T.k) + tabloya özgü hücre boşlukları (T.hm, T.vm) */
export function styleFor(doc, T) {
  const S = tableStyleOf(doc, T.style), k = T.k > 0 ? T.k : 1;
  if (T.hm == null && T.vm == null && k === 1) return S;
  const cls = (c) => ({ ...c, h: c.h * k });
  return { ...S, hm: T.hm ?? S.hm * k, vm: T.vm ?? S.vm * k, title: cls(S.title), header: cls(S.header), data: cls(S.data) };
}

const sum = (a, i, j) => { let s = 0; for (let k = i; k < j; k++) s += a[k]; return s; };
export const tableWidth = (T) => sum(T.cols, 0, T.cols.length);
export const tableHeight = (T) => sum(T.rows, 0, T.rows.length);
/** Hücre dikdörtgeni (yerel): x sağa, y yukarı; birleşik hücrede birleşimin tamamı */
export function cellRect(T, r, c) {
  const m = mergeRoot(T, r, c), x1 = sum(T.cols, 0, m.c), x2 = x1 + sum(T.cols, m.c, m.c + m.cs), a = sum(T.rows, 0, m.r), b = a + sum(T.rows, m.r, m.r + m.rs);
  return T.up ? { x1, x2, y1: a, y2: b, r: m.r, c: m.c } : { x1, x2, y1: -b, y2: -a, r: m.r, c: m.c };
}
/** Aralığın dikdörtgeni (yerel) */
export function rangeRect(T, R) {
  const a = cellRect(T, R.r1, R.c1), b = cellRect(T, R.r2, R.c2);
  return { x1: Math.min(a.x1, b.x1), x2: Math.max(a.x2, b.x2), y1: Math.min(a.y1, b.y1), y2: Math.max(a.y2, b.y2) };
}
/** Yerel noktadaki hücre {r, c} (birleşimin kökü) ya da null */
export function cellAtPoint(T, x, y) {
  const d = T.up ? y : -y;
  if (x < 0 || d < 0) return null;
  let c = 0, r = 0, s = 0;
  for (; c < T.cols.length; c++) { s += T.cols[c]; if (x <= s) break; }
  s = 0;
  for (; r < T.rows.length; r++) { s += T.rows[r]; if (d <= s) break; }
  if (c >= T.cols.length || r >= T.rows.length) return null;
  const m = mergeRoot(T, r, c);
  return { r: m.r, c: m.c };
}
/** Tablonun yerel → dünya dönüşümü (INSERT; blok tabanı 0,0) */
export function tableMatrix(e, blk = null) {
  const p = e.insertionPoint || { x: 0, y: 0 }, bp = blk?.basePoint || { x: 0, y: 0 };
  const m = mul(translate(p.x, p.y), mul(rotate(e.rotation || 0), mul(scale(e.xScale ?? 1, e.yScale ?? 1), translate(-(bp.x || 0), -(bp.y || 0)))));
  return e.extrusionDirection?.z < 0 ? mul([-1, 0, 0, 1, 0, 0], m) : m;
}
export function invert(m) {
  const d = m[0] * m[3] - m[1] * m[2];
  if (!(Math.abs(d) > 1e-300)) return null;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}

// ---------------------------------------------------------------- metin ölçüsü, satır yüksekliği

const styleRec = (doc, name) => doc?.textStyles?.get?.(String(name || 'Standard').toUpperCase()) || null;
const wfOf = (doc, name) => { const w = +styleRec(doc, name)?.widthFactor; return w > 0 ? w : 1; };
/** Hücre metninin kapladığı yükseklik (yazı kutusu): tek satır h × 4/3, ek satır 5/3 h (AutoCAD satır kuralı) */
function textExtent(doc, text, f, width) {
  if (!text) return { h: 0, lines: 0 };
  const L = layoutMText({ text, attachmentPoint: 1, rectWidth: width }, { measure: textWidth, baseH: f.h, wf: wfOf(doc, f.st), width });
  return { h: Math.max(L.height, f.h) + f.h / 3, w: L.width };
}
/** Hücre içeriğinin gerektirdiği satır yüksekliği */
export function neededHeight(doc, T, S, r, c) {
  const x = cellAt(T, r, c), f = cellFormat(T, S, r, c), R = cellRect(T, r, c), w = R.x2 - R.x1 - 2 * S.hm;
  if (!x?.t) return 2 * S.vm + f.h * (4 / 3);
  if (f.rot === 90 || f.rot === 270) return textExtent(doc, x.t, f, 0).w + 2 * S.vm;
  return textExtent(doc, x.t, f, Math.max(w, f.h)).h + 2 * S.vm;
}
/** Metne sığmayan satırları büyütür (hiç küçültmez; AutoCAD da satırı içerik kadar büyütür). Değişen satır sayısı döner. */
export function growRows(doc, T, S, r1 = 0, r2 = nRows(T) - 1) { return holdMerges(T, () => growNow(doc, T, S, r1, r2)); }
function growNow(doc, T, S, r1, r2) {
  let n = 0;
  for (let r = r1; r <= r2; r++) {
    let need = 0;
    for (let c = 0; c < nCols(T); c++) if (!covered(T, r, c) && mergeRoot(T, r, c).rs === 1) need = Math.max(need, neededHeight(doc, T, S, r, c));
    if (need > T.rows[r] * (1 + 1e-9)) { T.rows[r] = need; n++; }
  }
  for (const m of merges(T)) if (m.rs > 1 && m.r >= r1 && m.r <= r2) { const need = neededHeight(doc, T, S, m.r, m.c), have = sum(T.rows, m.r, m.r + m.rs); if (need > have * (1 + 1e-9)) { T.rows[m.r + m.rs - 1] += need - have; n++; } }
  return n;
}
/** Satır yüksekliklerini içeriğin gerektirdiği en küçük değere indirir */
export function fitRows(doc, T, S, r1 = 0, r2 = nRows(T) - 1) { for (let r = r1; r <= r2; r++) T.rows[r] = minRow(S[rowClass(T, r)], S) * 1e-6; growRows(doc, T, S, r1, r2); }
/** Sütunları en uzun satırlarına göre genişletir / daraltır (en az 2 yazı yüksekliği) */
export function fitCols(doc, T, S, c1 = 0, c2 = nCols(T) - 1) { holdMerges(T, () => fitNow(doc, T, S, c1, c2)); }
function fitNow(doc, T, S, c1, c2) {
  for (let c = c1; c <= c2; c++) {
    let w = 0;
    for (let r = 0; r < nRows(T); r++) {
      const x = cellAt(T, r, c);
      if (!x?.t || covered(T, r, c) || mergeRoot(T, r, c).cs > 1) continue;
      const f = cellFormat(T, S, r, c);
      const E = textExtent(doc, x.t, f, 0);
      w = Math.max(w, f.rot === 90 || f.rot === 270 ? E.h : E.w);
    }
    if (w > 0) T.cols[c] = w * 1.04 + 2 * S.hm + S.data.h * 0.2;
  }
}

// ---------------------------------------------------------------- blok içeriği

const LW_IDX = (w) => (w === -1 ? 29 : w === -2 ? 30 : w == null || w === -3 ? 31 : Math.max(0, LW_TABLE.reduce((b, v, i) => (Math.abs(v - w) < Math.abs(LW_TABLE[b] - w) ? i : b), 0)));
/** ACI / '#rrggbb' → varlık renk alanları */
export function colorProps(c) {
  if (typeof c === 'string') { const [r, g, b] = hexToRgb(c); return { colorIndex: 257, color: (r << 16) | (g << 8) | b }; }
  return { colorIndex: c ?? 0 };
}

/** Tablonun blok varlıkları (yerel koordinat) */
export function tableEntities(doc, T, S) { return holdMerges(T, () => entitiesNow(doc, T, S)); }
function entitiesNow(doc, T, S) {
  const out = [], nr = nRows(T), nc = nCols(T);
  const base = (p) => ({ layer: '0', lineType: 'ByBlock', lineweight: 30, ...p });
  // 1) zemin
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    if (covered(T, r, c)) continue;
    const f = cellFormat(T, S, r, c);
    if (!f.bg) continue;
    const q = cellRect(T, r, c), P = (x, y) => ({ x, y, z: 0 });
    out.push(base({ type: 'SOLID', ...colorProps(f.bg), corner1: P(q.x1, q.y1), corner2: P(q.x2, q.y1), corner3: P(q.x1, q.y2), corner4: P(q.x2, q.y2) }));
  }
  // 2) kenarlıklar: aynı çizgi üzerindeki aynı biçimli komşu kenarlar tek LINE olur
  const xs = [0], ys = [0];
  for (const w of T.cols) xs.push(xs.at(-1) + w);
  for (const h of T.rows) ys.push(ys.at(-1) + (T.up ? h : -h));
  const sameRoot = (a, b, c, d) => { const p = mergeRoot(T, a, b), q = mergeRoot(T, c, d); return p.r === q.r && p.c === q.c && p.rs * p.cs > 1; };
  const run = (count, styleAt, seg) => {
    let s = -1, cur = null;
    const flush = (k) => { if (cur) { const [x1, y1, x2, y2] = seg(s, k); out.push(base({ type: 'LINE', ...colorProps(cur.c), lineweight: LW_IDX(cur.w), startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } })); } cur = null; };
    for (let k = 0; k < count; k++) {
      const b = styleAt(k), v = b && b.v ? b : null;
      if (cur && v && v.w === cur.w && v.c === cur.c) continue;
      flush(k);
      if (v) { cur = v; s = k; }
    }
    flush(count);
  };
  for (let i = 0; i <= nr; i++) run(nc, (c) => (i > 0 && i < nr ? (sameRoot(i - 1, c, i, c) ? null : edgeStyle(T, S, i, c, 't')) : i === 0 ? edgeStyle(T, S, 0, c, 't') : edgeStyle(T, S, nr - 1, c, 'b')), (a, b) => [xs[a], ys[i], xs[b], ys[i]]);
  for (let j = 0; j <= nc; j++) run(nr, (r) => (j > 0 && j < nc ? (sameRoot(r, j - 1, r, j) ? null : edgeStyle(T, S, r, j, 'l')) : j === 0 ? edgeStyle(T, S, r, 0, 'l') : edgeStyle(T, S, r, nc - 1, 'r')), (a, b) => [xs[j], ys[a], xs[j], ys[b]]);
  // 3) içerik
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const x = cellAt(T, r, c);
    if (!x || covered(T, r, c)) continue;
    const f = cellFormat(T, S, r, c), q = cellRect(T, r, c);
    if (x.blk) { const b = blockEntity(doc, x.blk, q, S, f); if (b) out.push(base(b)); continue; }
    if (!x.t) continue;
    const col = (f.al - 1) % 3, row = Math.floor((f.al - 1) / 3); // yazı kutusu hücre boşluğuna dayanır (AutoCAD'in *T bloğuyla aynı: tests/tablo-dxf.test.js)
    const ip = { x: col === 0 ? q.x1 + S.hm : col === 1 ? (q.x1 + q.x2) / 2 : q.x2 - S.hm, y: row === 0 ? q.y2 - S.vm : row === 1 ? (q.y1 + q.y2) / 2 : q.y1 + S.vm, z: 0 };
    let al = f.al, w = q.x2 - q.x1 - 2 * S.hm;
    if (f.rot === 90 || f.rot === 270) { al = rotatedAlign(f.al, f.rot); w = q.y2 - q.y1 - 2 * S.vm; } else if (f.rot === 180) al = 10 - f.al;
    out.push(base({ type: 'MTEXT', ...colorProps(f.c), text: x.t, insertionPoint: ip, textHeight: f.h, rectWidth: Math.max(w, f.h * 0.5), attachmentPoint: al, rotation: (f.rot * Math.PI) / 180, styleName: f.st }));
  }
  return out;
}
/** Dönmüş yazıda aynı köşeye denk gelen bağlama noktası (1–9): hücre köşesi yazının çerçevesine çevrilir */
function rotatedAlign(al, rot) {
  const x = ((al - 1) % 3) - 1, y = 1 - Math.floor((al - 1) / 3), [u, v] = rot === 90 ? [y, -x] : [-y, x];
  return (1 - v) * 3 + (u + 1) + 1;
}
/** Bloğun ATTDEF'lerinden, hücrede saklanan değerlerle ATTRIB'ler (etiketi yinelenenler sırayla eşlenir) */
function cellAttribs(b, blk, ins) {
  if (!blk.att?.length) return [];
  const left = blk.att.slice(), U = (s) => String(s ?? '').toUpperCase();
  return attribsFor(b, ins).map((a) => { const i = left.findIndex((p) => U(p[0]) === U(a.tag)); return i < 0 ? a : { ...a, text: left.splice(i, 1)[0][1] }; });
}
/** Hücredeki blok: ölçek otomatikse hücreye sığdırılır, ortalanır */
function blockEntity(doc, blk, q, S) {
  const b = doc?.blocks?.get(blk.name);
  if (!b) return null;
  const box = blockBox(doc, b.entities) || blockBox(doc, cellAttribs(b, blk, { insertionPoint: b.basePoint || { x: 0, y: 0 }, layer: '0' })); // yalnız öznitelikli blok
  if (!box) return null;
  const w = box[2] - box[0], h = box[3] - box[1], aw = q.x2 - q.x1 - 2 * S.hm, ah = q.y2 - q.y1 - 2 * S.vm;
  let k = blk.k || 1;
  if (blk.auto) k = Math.min(w > 0 ? aw / w : Infinity, h > 0 ? ah / h : Infinity);
  if (!(k > 0) || !Number.isFinite(k)) k = 1;
  const bp = b.basePoint || { x: 0, y: 0 }, cx = (box[0] + box[2]) / 2 - bp.x, cy = (box[1] + box[3]) / 2 - bp.y;
  const ins = { type: 'INSERT', layer: '0', colorIndex: 0, name: blk.name, insertionPoint: { x: (q.x1 + q.x2) / 2 - cx * k, y: (q.y1 + q.y2) / 2 - cy * k, z: 0 }, xScale: k, yScale: k, zScale: k, rotation: 0, columnCount: 1, rowCount: 1 }, attribs = cellAttribs(b, blk, ins);
  return attribs.length ? { ...ins, attribs } : ins;
}
export function blockBox(doc, ents) {
  const prims = [];
  try { for (const be of ents || []) if (be.type !== 'ATTDEF') tess(be, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 1, styles: doc.textStyles }, prims); } catch { return null; }
  let b = null;
  const text = !prims.some((p) => p.pts?.length); // yalnız yazıdan oluşan blok: yazı kutusu
  if (text) for (const p of prims) if (p.t === 'text' && p.str) {
    const w = textWidth(p.str, p.h) * (p.wf || 1), x = p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0, y = p.va === 'top' ? -p.h : p.va === 'middle' ? -p.h / 2 : 0, c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
    p.pts = [[x, y], [x + w, y], [x, y + p.h], [x + w, y + p.h]].flatMap(([u, v]) => [p.x + u * c - v * s, p.y + u * s + v * c]);
  }
  for (const p of prims) for (let i = 0; i + 1 < (p.pts?.length || 0); i += 2) { const x = p.pts[i], y = p.pts[i + 1]; b = b ? [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)] : [x, y, x, y]; }
  return b;
}

// ---------------------------------------------------------------- blok yaşam döngüsü

/** İki 32 bitlik özet: blok adındaki sayı ve içerik anahtarı */
function hash(s) {
  let a = 0x811c9dc5, b = 0x1000193 ^ s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13); }
  return { n: 100000000 + ((a >>> 0) % 900000000), key: (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36) };
}
/** Tablonun çizim anahtarı: model + stil + kullanılan yazı stillerinin genişlikleri */
export function tableKey(doc, T) {
  const S = styleFor(doc, T);
  return hash(JSON.stringify([T, S]));
}
/** Modelden bloğu kurar (varsa kullanır) ve adını döndürür */
export function ensureTableBlock(doc, T) {
  const { n, key } = tableKey(doc, T);
  for (let k = n; ; k++) {
    const name = '*U' + k, b = doc.blocks.get(name);
    if (b && b._tkey !== key) continue; // özet çakışması ya da dosyadaki başka blok
    if (!b) doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: tableEntities(doc, T, styleFor(doc, T)), _tkey: key });
    return name;
  }
}
/** Kullanılmayan tablo blokları (yalnız bu modülün kurdukları) atılır; geri alma gerekirse blok modelden yeniden kurulur */
export function pruneTableBlocks(doc, names) {
  const cand = new Set([...names].filter((n) => doc.blocks.get(n)?._tkey));
  if (!cand.size) return 0;
  const see = (e) => { if (e?.name && e.type === 'INSERT') cand.delete(e.name); };
  for (const it of doc.items.values()) see(it.e);
  const main = doc._model || doc;
  if (main !== doc) for (const it of main.items?.values?.() || []) see(it.e);
  for (const L of main.layouts || []) for (const e of L._doc ? [...L._doc.items.values()].map((x) => x.e) : L.entities || []) see(e);
  for (const [n, b] of doc.blocks) if (!cand.has(n)) for (const e of b.entities || []) see(e);
  for (const n of cand) doc.blocks.delete(n);
  return cand.size;
}
/** Değişen tabloyu hazırlar: formüller, satır yükseklikleri, blok. e yerinde değişir. grow: satırlar içeriğe göre büyüsün */
export function refreshTable(doc, e, { grow = true } = {}) {
  const S = styleFor(doc, e._tbl);
  recalc(e._tbl);
  if (grow) growRows(doc, e._tbl, S);
  e.name = ensureTableBlock(doc, e._tbl);
  return e;
}
/** Tablo nesnesi (INSERT) */
export function tableInsert(doc, T, p, props = {}) {
  const e = { type: 'INSERT', layer: '0', colorIndex: 256, ...props, name: '', insertionPoint: { x: p[0], y: p[1], z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1, columnSpacing: 0, rowSpacing: 0, _table: true, _tbl: T };
  return refreshTable(doc, e);
}
/** Modeli olan ama bloğu olmayan / eskimiş INSERT: çizimden önce blok yerine konur (geri al, uzak eş, silinen blok) */
export function healTable(doc, e) {
  if (!isTable(e)) return false;
  if (doc.blocks.has(e.name)) return false;
  e.name = ensureTableBlock(doc, e._tbl);
  return true;
}
/** Geçerli stile göre çizilmemiş tablo bloklarını yeniler (stil geri alındı / uzaktan değişti: blok, eski stil geri gelmeden onarılmış olabilir). Yenilenen sayısı döner. */
export function resyncTables(doc) {
  const main = doc._model || doc, old = new Set();
  let n = 0;
  for (const d of [main, ...(main.layouts || []).map((L) => L._doc).filter(Boolean)]) for (const it of d.items.values()) {
    const k = isTable(it.e) && d.blocks.get(it.e.name)?._tkey;
    if (!k || k === tableKey(d, it.e._tbl).key) continue;
    old.add(it.e.name); it.e.name = ensureTableBlock(d, it.e._tbl); d._build(it); n++;
  }
  if (n) pruneTableBlocks(main, old);
  return n;
}
/** Stili kullanan tabloların yeni halleri (stil değişince): [{id, before, after}] */
export function restyledTables(doc, names) {
  const set = new Set([...names].map((s) => String(s).toUpperCase())), out = [];
  for (const it of doc.items.values()) if (isTable(it.e) && set.has(String(it.e._tbl.style).toUpperCase())) out.push({ id: it.id, before: structuredClone(it.e), after: refreshTable(doc, structuredClone(it.e)) });
  return out;
}
