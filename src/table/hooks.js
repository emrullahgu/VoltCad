// Tablo — belge kancaları (DOM yok): değişen tablonun bloğu, eksik bloğun onarımı, stillerin saklanması, DXF alanları, tutamaçlar.
// Arayüz ve komutlar: src/ext/table.js. Belge: docs/features/tablo.md
import { registry as EXT, registerPrimFilter, registerTxHook, registerCommitHook, registerNativeHook, registerCollabField, registerLoadHook, registerXdataField, registerDxfWriter, registerGripProvider, getHost } from '../ext-api.js';
import { tess, I } from '../geometry.js';
import { t } from '../i18n.js';
import { isTable, normalizeTableStyle, styleTable, nCols, nRows, sanitizeTable, holdMerges } from './model.js';
import { healTable, refreshTable, pruneTableBlocks, tableMatrix, invert, tableWidth, tableHeight, growRows, styleFor, tableEntities, neededHeight, restyledTables, resyncTables, tableInsert } from './geom.js';
import { loadTables, mergeXdataStyles, writeTable, tableXdata, tableFromXdata } from './dxf.js';
import { tableFromEntities } from './recon.js';
import { contentHash } from '../dxfident.js';

const PREVIEW = '*U99999999';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

registerPrimFilter((e, prims, doc) => {
  if (!isTable(e) || !healTable(doc, e)) return undefined;
  const out = [];
  tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles }, out);
  return out;
});
const mirrored = (e) => (e.xScale ?? 1) * (e.yScale ?? 1) < 0 && !(e.extrusionDirection?.z < 0) && !((e.columnCount || 1) > 1 || (e.rowCount || 1) > 1);
/** AYNALA: tablo aynalanmış yerine geçer ama yazılar ve sütun sırası okunur kalır (AutoCAD gibi) */
function unmirror(e) {
  const W = tableWidth(e._tbl), H = tableHeight(e._tbl) * (e._tbl.up ? -1 : 1), m = tableMatrix(e), r = e.rotation || 0, sx = Math.abs(e.xScale ?? 1), sy = Math.abs(e.yScale ?? 1);
  // aynalı dikdörtgenin köşesi: aynı yönde okunursa öteki yatay kenar, 180° dönük okunursa öteki düşey kenar
  const flipX = (e.xScale ?? 1) < 0, dir = r + (flipX ? Math.PI : 0), back = Math.cos(dir) < -1e-9 || (Math.abs(Math.cos(dir)) <= 1e-9 && Math.sin(dir) < 0);
  const [x, y] = back ? [W, 0] : [0, -H], a = back ? dir + Math.PI : dir;
  e.insertionPoint = { ...e.insertionPoint, x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
  e.xScale = sx; e.yScale = sy; e.rotation = Math.atan2(Math.sin(a), Math.cos(a));
}
registerTxHook({
  before(doc, changes) {
    for (const c of changes) {
      const a = c.after;
      if (!isTable(a)) continue;
      if (mirrored(a) && !(c.before && mirrored(c.before))) unmirror(a);
      if (doc.blocks.has(a.name) && a.name !== PREVIEW && (!c.before || (same(c.before._tbl, a._tbl) && c.before.name === a.name))) continue;
      if (doc.blocks.has(a.name) && a.name !== PREVIEW && c.before && same(c.before._tbl, a._tbl)) continue; // yalnız blok adı değişti (ör. yeniden adlandırma)
      if (a._tsrc && doc.blocks.has(a.name) && a.name === a._tsrc.name && a._tsrc.key === contentHash({ t: a._tbl })) continue; // kaynaktaki tablo, yalnız hücrelerindeki blok / yazı stili yeniden adlandırıldı (names.js)
      refreshTable(doc, a);
    }
  },
  after(doc, changes) {
    const old = new Set();
    for (const c of changes) if (isTable(c.before) && c.before.name !== c.after?.name) old.add(c.before.name);
    if (doc.blocks.has(PREVIEW)) old.add(PREVIEW);
    if (old.size) pruneTableBlocks(doc, old);
  },
});

// geri al / yinele işlem kancası çalıştırmaz: bırakılan halin bloğu burada atılır (dosyada kullanılmayan *U bloğu birikmesin)
registerCommitHook(({ doc, kind, op }) => {
  if (kind !== 'undo' && kind !== 'redo') return;
  const old = new Set();
  for (const c of op.changes || []) for (const e of [c.before, c.after]) if (isTable(e) && doc.items.get(c.id)?.e.name !== e.name) old.add(e.name);
  if (old.size) pruneTableBlocks(doc, old);
});

registerNativeHook({
  key: 'tablestyles',
  save: (doc) => (doc.tableStyles?.tbl ? { cur: doc.tableStyles.cur, tbl: doc.tableStyles.tbl } : undefined),
  load: (doc, d) => {
    const prev = doc.tableStyles;
    delete doc.tableStyles; delete doc._tblSrc;
    if (d?.tbl && typeof d.tbl === 'object') { const tbl = {}; for (const [n, s] of Object.entries(d.tbl)) tbl[n] = normalizeTableStyle(s, n); if (Object.keys(tbl).length) { doc.tableStyles = { cur: String(d.cur || 'Standard'), tbl }; styleTable(doc); } }
    const clean = (e) => { if (e?._tbl) { const T = sanitizeTable(e._tbl); if (T) e._tbl = T; else delete e._tbl; } };
    for (const it of doc.items.values()) clean(it.e);
    for (const L of doc.layouts || []) (L.entities || []).forEach(clean);
    if (prev && !same(prev, doc.tableStyles)) resyncTables(doc); // ortak çalışma: stil nesnelerden sonra geldi
    pruneTableBlocks(doc, new Set(doc.blocks.keys())); // önizleme / artık bloklar
  },
});
if (!(EXT.collabFields || []).some((x) => x.key === 'tablestyles')) registerCollabField({ key: 'tablestyles', label: t('Tablo stilleri') });
registerLoadHook((db, doc) => { loadTables(db, doc); mergeXdataStyles(doc); });
registerXdataField({ key: '_tbl', label: t('Tablo verisi'), inBlocks: true, get: () => '', set() {}, items: tableXdata, load: tableFromXdata });
registerXdataField({ key: '_tlost', label: t('Tablo işareti'), get: (e) => (e._tlost ? '1' : ''), set: (e, v) => { if ((e.type === 'INSERT' || e.type === 'ACAD_TABLE') && v === '1') e._tlost = true; } });
registerDxfWriter(writeTable);

// ---------------------------------------------------------------- modeli olmayan tablo → model

/** Tablo görünümlü INSERT → modelli yeni nesne (çizgi / yazılardan); tanınmazsa null. Zaten modelliyse kopyası. */
export function toTable(doc, e) {
  if (isTable(e)) return structuredClone(e);
  if (e?._tlost) return null;
  const b = e?.type === 'INSERT' && doc.blocks.get(e.name);
  if (!b || (e.attribs || []).length || (e.columnCount || 1) > 1 || (e.rowCount || 1) > 1) return null;
  const S = styleTable(doc), o = tableFromEntities(b.entities, { style: S.cur, st: styleFor(doc, { style: S.cur }) });
  if (!o) return null;
  const x = structuredClone(e), m = tableMatrix(e, b), f = e.extrusionDirection?.z < 0 ? -1 : 1;
  x.insertionPoint = { x: f * (m[0] * o.x + m[2] * o.y + m[4]), y: m[1] * o.x + m[3] * o.y + m[5], z: e.insertionPoint?.z || 0 };
  x._table = true; x._tbl = o.T;
  return x;
}

// ---------------------------------------------------------------- stiller

/** Tablo stillerini tek geri alma adımıyla değiştirir; stili kullanan tablolar (model ve paftalar) yenilenir. next: {cur, tbl}, ren: Map(eski ad → yeni ad) */
export function applyTableStyles(doc, next, label, ren = new Map()) {
  const main = doc._model || doc, old = structuredClone(styleTable(main));
  if (same(old, next)) return false;
  const up = (s) => String(s).toUpperCase(), docs = [main, ...(main.layouts || []).map((L) => main.paperDoc(L))];
  main.tableStyles = structuredClone(next);
  const changed = new Set([...Object.keys(old.tbl), ...Object.keys(next.tbl)].filter((n) => !same(old.tbl[n], next.tbl[n])));
  // stilin yazı yüksekliği / boşluğu elle değişti: tablo yeni ölçüleri aynen kullanır (yerleştirme ölçeği k kalkar)
  const dims = (s) => s && [s.hm, s.vm, s.title.h, s.header.h, s.data.h], sized = new Set([...changed].filter((n) => old.tbl[n] && next.tbl[n] && !same(dims(old.tbl[n]), dims(next.tbl[n]))).map(up));
  for (const [a, b] of ren) if (!same(dims(old.tbl[a]), dims(next.tbl[b]))) sized.add(up(a));
  // blok içindeki tabloların stil adı da değişir (yoksa blok düzenlenince Standard'a dönerlerdi)
  const inBlocks = (map) => { if (map.size) for (const b of main.blocks.values()) for (const e of b.entities || []) if (isTable(e)) { const to = map.get(up(e._tbl.style)); if (to) e._tbl.style = to; } };
  const fwd = new Map([...ren].map(([a, b]) => [up(a), b])), rev = new Map([...ren].map(([a, b]) => [up(b), a]));
  inBlocks(fwd);
  const jobs = [];
  for (const d of docs) {
    const L = [];
    for (const it of d.items.values()) {
      if (!isTable(it.e)) continue;
      const to = [...ren].find(([a]) => up(a) === up(it.e._tbl.style))?.[1];
      if (!to && ![...changed].some((n) => up(n) === up(it.e._tbl.style))) continue;
      const a = structuredClone(it.e); if (sized.has(up(a._tbl.style))) delete a._tbl.k; if (to) a._tbl.style = to;
      L.push({ id: it.id, before: structuredClone(it.e), after: refreshTable(d, a) });
    }
    if (L.length) jobs.push([d, L]);
  }
  // öteki paftaların geri alma yığını ayrıdır: tablo bu arada düzenlendiyse kopya geri konmaz, yalnız stili değişir
  const swap = (d, side) => (x) => {
    const e = d.items.get(x.id)?.e, from = side === 'after' ? 'before' : 'after';
    if (!isTable(e)) return null;
    if (same({ ...e, name: '' }, { ...x[from], name: '' })) return x;
    const a = structuredClone(e); if (up(a._tbl.style) === up(x[from]._tbl.style)) a._tbl.style = x[side]._tbl.style;
    if (a._tbl.k === x[from]._tbl.k) { if (x[side]._tbl.k) a._tbl.k = x[side]._tbl.k; else delete a._tbl.k; }
    return { id: x.id, [side]: refreshTable(d, a) };
  };
  const other = jobs.filter(([d]) => d !== doc), put = (side) => { main.dirty = true; for (const [d, L] of other) { d._applyChanges(L.map(swap(d, side)).filter(Boolean), side); d.emit('change'); } };
  put('after');
  doc.commit(label, jobs.find(([d]) => d === doc)?.[1] || [], { undo: () => { main.tableStyles = structuredClone(old); inBlocks(rev); put('before'); resyncTables(main); }, redo: () => { main.tableStyles = structuredClone(next); inBlocks(fwd); put('after'); resyncTables(main); } });
  return true;
}
export { restyledTables, tableInsert };

// ---------------------------------------------------------------- tutamaçlar: sütun genişliği, satır yüksekliği

const MAXG = 120;
const lines = (a) => { const o = [0]; for (const v of a) o.push(o.at(-1) + v); return o; };
const plain = (e) => isTable(e) && !((e.columnCount || 1) > 1 || (e.rowCount || 1) > 1);
/** Sütunun daralabileceği en küçük genişlik */
const minCol = (S) => 2 * S.hm + S.data.h * 0.5;

/** (k, d) tutamaç değişikliği modele: tc/tr çizgi numarası, ts köşe; wide: yalnız o satır / sütun (tablo büyür). false: olmaz */
export function dragTable(doc, T, k, d, wide = false) { return holdMerges(T, () => dragNow(doc, T, k, d, wide)); }
function dragNow(doc, T, k, d, wide) {
  const S = styleFor(doc, T), n = +k.slice(2);
  if (k.startsWith('tc')) {
    if (n === nCols(T) && !wide) { const W = tableWidth(T), f = (W + d) / W; if (!(f > 0) || T.cols.some((w) => w * f < minCol(S))) return false; T.cols = T.cols.map((w) => w * f); return true; }
    const a = T.cols[n - 1] + d, b = T.cols[n] - d;
    if (a < minCol(S) || (!wide && b < minCol(S))) return false;
    T.cols[n - 1] = a; if (!wide) T.cols[n] = b;
    return true;
  }
  const floor = (r) => { let m = 0; for (let c = 0; c < nCols(T); c++) m = Math.max(m, T.cells[r][c]?.ms?.[0] > 1 ? 0 : neededHeight(doc, T, S, r, c)); return m; };
  if (n === nRows(T) && !wide) { const H = tableHeight(T), f = (H + d) / H; if (!(f > 0)) return false; T.rows = T.rows.map((h, r) => Math.max(h * f, Math.min(h, floor(r)))); return true; }
  T.rows[n - 1] = Math.max(T.rows[n - 1] + d, Math.min(T.rows[n - 1], floor(n - 1)));
  return true;
}
/** Sürükleme sırasında tek bir geçici blok kullanılır; asıl blok işlem kancasında kurulur */
let pvTimer = 0;
function preview(e, doc) {
  const S = styleFor(doc, e._tbl);
  growRows(doc, e._tbl, S);
  doc.blocks.set(PREVIEW, { name: PREVIEW, basePoint: { x: 0, y: 0, z: 0 }, entities: tableEntities(doc, e._tbl, S), _tkey: 'preview' });
  e.name = PREVIEW;
  clearTimeout(pvTimer); pvTimer = setTimeout(() => doc.blocks.delete(PREVIEW), 5000); pvTimer?.unref?.(); // vazgeçilen sürükleme artık bırakmaz
  return true;
}
const delta = (e, k, dx, dy) => { const m = invert(tableMatrix(e)); if (!m) return null; return k.startsWith('tc') ? m[0] * dx + m[2] * dy : (m[1] * dx + m[3] * dy) * (e._tbl.up ? 1 : -1); };
const gripPt = (e, k) => { const T = e._tbl, m = tableMatrix(e), n = +k.slice(2), c = k.startsWith('tc'), x = c ? lines(T.cols)[n] : 0, y = c ? 0 : lines(T.rows)[n] * (T.up ? 1 : -1); return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]; };
const curDoc = () => getHost()?.editor?.doc;
registerGripProvider('INSERT', {
  grips(e) {
    if (!plain(e)) return null;
    const T = e._tbl, out = [], G = (k) => { const [x, y] = gripPt(e, k); out.push({ k, x, y }); };
    const m = tableMatrix(e);
    out.push({ k: 'move', x: m[4], y: m[5] });
    for (let j = nCols(T) > MAXG ? nCols(T) : 1; j <= nCols(T); j++) G('tc' + j);
    for (let i = nRows(T) > MAXG ? nRows(T) : 1; i <= nRows(T); i++) G('tr' + i);
    return out;
  },
  stretch(e, grips, dx, dy) {
    const doc = curDoc();
    if (!plain(e) || !doc || !grips.every((g) => /^t[cr]\d+$/.test(g.k))) return null;
    for (const g of grips) { const d = delta(e, g.k, dx, dy); if (d == null || !dragTable(doc, e._tbl, g.k, d)) return false; }
    return preview(e, doc);
  },
  options(e, k) {
    if (!plain(e) || !/^t[cr]\d+$/.test(k)) return null;
    return k[1] === 'c' ? [{ id: 'stretch', label: t('Sütun genişliği'), prompt: t('Yeni konum') }, { id: 'wide', label: t('Yalnız bu sütun (tablo genişler)'), prompt: t('Yeni konum') }]
      : [{ id: 'stretch', label: t('Satır yüksekliği'), prompt: t('Yeni konum') }, { id: 'wide', label: t('Yalnız bu satır'), prompt: t('Yeni konum') }];
  },
  apply(e, k, id, p) {
    const doc = curDoc();
    if (!plain(e) || !/^t[cr]\d+$/.test(k) || !doc || !p) return null;
    const g = gripPt(e, k), d = delta(e, k, p[0] - g[0], p[1] - g[1]);
    return d != null && dragTable(doc, e._tbl, k, d, id === 'wide') && preview(e, doc);
  },
});
