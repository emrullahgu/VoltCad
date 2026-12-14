// Proje yapısı (IEC 81346 yön ağaçları), sayfa (pafta) üst verisi ve şema sayfası ızgarası — saf mantık, DOM yok.
// Arayüz: src/ext/refdes.js (YAPI, SAYFA) · Kalıcılık: .vcad docExt.refdes ve DXF "VOLTCAD_REFDES" XRECORD (src/refdesdxf.js)
//
// Veri (model belgesinde doc.vcRefdes):
//   {v: 1, order: ['==','=','++','+','&','-'], style: 'dot'|'prefix',
//    nodes: [{p: '=', code: 'AYD', desc: 'Aydınlatma'}, {p: '+', code: 'TP1.K2', desc: '…'}],   // code: noktalı düzeyler
//    classes: [{kod: 'KX', ust: 'K', ad: '…'}],      // projeye özel sınıf kodları (IEC 81346-2 tablosunu tamamlar)
//    classMap: {BLOK_ADI: 'F' | ''},                 // blok → sınıf harfi ('' = cihaz değil)
//    sheets: {PAFTA_ADI: {pageNo, desc, type, fg, fn, site, loc, doc, rev, grid: {cols, rows, rect?}}},
//    dt: {...}}                                       // son DTNUM ayarları
// Sayfa anahtarı pafta (layout) adıdır; model alanı için MODEL_SHEET kullanılır.
import { parseRefdes, formatRefdes, fromFields, compareRefdes, natural, aspectLevels, STRUCT_PREFIXES, ASPECT_KEYS, upCode } from './refdes.js';
import { t, tOut, N_ } from './i18n.js';

export const DATA_VERSION = 1;
export const MODEL_SHEET = '*MODEL';
/** Sayfa türü adları — Türkçe kaynak (çeviri kimliği). Arayüz: PAGE_TYPES (t), çıktı/rapor: pageTypeOut (tOut). */
export const PAGE_TYPES_SRC = {
  multi: N_('Çok hatlı şema'), single: N_('Tek hat şeması'), overview: N_('Genel bakış'), panel: N_('Pano yerleşimi'), install: N_('Tesisat planı'),
  report: N_('Rapor / liste'), cover: N_('Kapak'), other: N_('Diğer'),
};
export const PAGE_TYPES = Object.fromEntries(Object.entries(PAGE_TYPES_SRC).map(([k, v]) => [k, t(v)]));
/** Sayfa türünün çıktı dilindeki adı (rapor / dışa aktarım) */
export const pageTypeOut = (type) => (PAGE_TYPES_SRC[type] ? tOut(PAGE_TYPES_SRC[type]) : '');
export const DEFAULT_GRID = { cols: 8, rows: 6 };
export const GRID_LIMITS = { cols: [1, 99], rows: [1, 24] }; // satır: tek harf (A…Z, I ve O hariç)
export const GRID_LAYER = 'VC-SAYFA-IZGARA';

const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
const str = (v) => (v == null ? '' : String(v));
const clampInt = (v, [a, b], d) => { const n = Math.round(+v); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : d; };

// ---------------------------------------------------------------- veri

/** Boş yapı verisi */
export function emptyData() {
  return { v: DATA_VERSION, order: ['==', '=', '++', '+', '&', '-'], style: 'dot', nodes: [], classes: [], classMap: {}, sheets: {}, dt: {} };
}
/** Belgenin yapı verisi (yoksa oluşturulur) */
export function ensureData(doc) {
  if (!isObj(doc.vcRefdes)) doc.vcRefdes = emptyData();
  return doc.vcRefdes;
}
/** Dosyadan gelen veriyi doğrular / tamamlar (bilinmeyen alanlar atılır, bozuk kayıtlar düşer) */
export function normalizeData(o) {
  const d = emptyData();
  if (!isObj(o)) return d;
  if (Array.isArray(o.order)) {
    const ord = o.order.filter((p) => d.order.includes(p));
    d.order = [...new Set([...ord, ...d.order])];
  }
  d.style = o.style === 'prefix' ? 'prefix' : 'dot';
  const seen = new Set();
  for (const n of Array.isArray(o.nodes) ? o.nodes : []) {
    if (!isObj(n) || !STRUCT_PREFIXES.includes(n.p)) continue;
    const code = nodeCode(n.p, n.code);
    if (!code || seen.has(n.p + code)) continue;
    seen.add(n.p + code);
    d.nodes.push({ p: n.p, code, desc: str(n.desc) });
  }
  for (const c of Array.isArray(o.classes) ? o.classes : []) {
    const kod = upCode(str(c?.kod)).replace(/[^A-Z]/g, '');
    if (kod && kod.length <= 3 && !d.classes.some((x) => x.kod === kod)) d.classes.push({ kod, ust: kod[0], ad: str(c.ad) });
  }
  if (isObj(o.classMap)) for (const [k, v] of Object.entries(o.classMap)) { const c = upCode(str(v)).replace(/[^A-Z]/g, '').slice(0, 3); d.classMap[k] = c; }
  if (isObj(o.sheets)) for (const [k, v] of Object.entries(o.sheets)) if (isObj(v)) d.sheets[k] = normalizeSheet(v);
  if (isObj(o.dt)) d.dt = { ...o.dt };
  return d;
}
/** Yapı düğümü kodu: önek atılmış, büyük harf, noktalı düzeyler ("TP1.K2"); geçersizse '' */
export function nodeCode(p, code) {
  const lv = aspectLevels(p, code);
  if (!lv.length) return '';
  const r = parseRefdes(p + lv.join('.'));
  return r.ok ? lv.join('.') : '';
}

// ---------------------------------------------------------------- yapı ağacı

/** Düğüm ekler / açıklamasını günceller. @returns {{ok, error?, node?}} */
export function upsertNode(data, p, code, desc = '') {
  if (!STRUCT_PREFIXES.includes(p)) return { ok: false, error: t('Geçersiz yön: {p}', { p }) };
  const c = nodeCode(p, code);
  if (!c) return { ok: false, error: t('Geçersiz kod: "{code}" (yalnız harf, rakam ve düzey ayırıcı nokta)', { code }) };
  let n = data.nodes.find((x) => x.p === p && x.code === c);
  if (n) n.desc = str(desc) || n.desc;
  else { n = { p, code: c, desc: str(desc) }; data.nodes.push(n); }
  return { ok: true, node: n };
}
/** Düğümü (ve isteğe bağlı alt düğümlerini) siler; sayfa başvuruları değişmez (YAPI'da "tanımsız" görünür) */
export function removeNode(data, p, code, withChildren = true) {
  const n0 = data.nodes.length;
  data.nodes = data.nodes.filter((x) => !(x.p === p && (x.code === code || (withChildren && x.code.startsWith(code + '.')))));
  return n0 - data.nodes.length;
}
/**
 * Düğümü yeniden adlandırır: alt düğümler ve sayfa başvuruları da güncellenir (cihaz öznitelikleri ayrıca: renameInDevices).
 * @returns {{ok, error?, sheets: string[]}}
 */
export function renameNode(data, p, oldCode, newCode) {
  const nc = nodeCode(p, newCode);
  if (!nc) return { ok: false, error: t('Geçersiz kod: "{code}"', { code: newCode }), sheets: [] };
  if (nc === oldCode) return { ok: true, sheets: [] };
  if (data.nodes.some((x) => x.p === p && x.code === nc)) return { ok: false, error: `${p}${nc} zaten var`, sheets: [] };
  const map = (c) => (c === oldCode ? nc : c.startsWith(oldCode + '.') ? nc + c.slice(oldCode.length) : c);
  for (const n of data.nodes) if (n.p === p) n.code = map(n.code);
  const key = ASPECT_KEYS[p], sheets = [];
  for (const [name, s] of Object.entries(data.sheets || {})) {
    const lv = aspectLevels(p, s[key]);
    if (!lv.length) continue;
    const c = map(lv.join('.'));
    if (c !== lv.join('.')) { s[key] = p + c; sheets.push(name); }
  }
  return { ok: true, sheets };
}
/** Öznitelik / alan değerinde yön kodunu yeniden adlandırır ("=AYD.A1" → "=ILK.A1"); değişmezse null */
export function renameInValue(value, p, oldCode, newCode) {
  const parsed = parseRefdes(str(value));
  const lv = parsed.aspects[p];
  if (!lv) return null;
  const cur = lv.join('.');
  if (cur !== oldCode && !cur.startsWith(oldCode + '.')) return null;
  parsed.aspects[p] = (newCode + cur.slice(oldCode.length)).split('.');
  return formatRefdes(parsed);
}

/**
 * Yön ağaçları: tanımlı düğümler + sayfalarda / cihazlarda kullanılan tanımsız kodlar.
 * @param {object} data
 * @param {{p, code, kind: 'sheet'|'device', name?}[]} uses  kullanımlar (sayfa adları, cihaz sayıları)
 * @returns {Object<string, node[]>}  önek → kök düğümler; node = {p, code, label, desc, declared, children, sheets[], devices}
 */
export function structureTree(data, uses = []) {
  const out = {};
  const byKey = new Map();
  const get = (p, code, declared) => {
    const k = p + code;
    let n = byKey.get(k);
    if (!n) {
      const lv = code.split('.');
      n = { p, code, label: lv[lv.length - 1], desc: '', declared: false, children: [], sheets: [], devices: 0 };
      byKey.set(k, n);
      if (lv.length > 1) get(p, lv.slice(0, -1).join('.'), false).children.push(n);
      else (out[p] ||= []).push(n);
    }
    if (declared) n.declared = true;
    return n;
  };
  for (const n of data.nodes || []) { const t = get(n.p, n.code, true); t.desc = n.desc; }
  for (const u of uses) {
    if (!STRUCT_PREFIXES.includes(u.p) || !u.code) continue;
    const t = get(u.p, u.code, false);
    if (u.kind === 'sheet' && u.name != null) t.sheets.push(u.name);
    else if (u.kind === 'device') t.devices += u.n || 1;
  }
  const sortRec = (list) => { list.sort((a, b) => natural(a.code, b.code)); for (const n of list) sortRec(n.children); return list; };
  for (const p of Object.keys(out)) sortRec(out[p]);
  return out;
}
/** Ağaçtaki toplam (alt düğümler dahil) cihaz sayısı */
export const subtreeDevices = (n) => n.devices + n.children.reduce((s, c) => s + subtreeDevices(c), 0);

// ---------------------------------------------------------------- sayfa üst verisi

/** Sayfa kaydını doğrular (bilinmeyen alanlar atılır) */
export function normalizeSheet(s) {
  const o = { pageNo: str(s.pageNo).trim().slice(0, 16), desc: str(s.desc).slice(0, 400), type: PAGE_TYPES[s.type] ? s.type : 'multi', rev: str(s.rev).slice(0, 16) };
  for (const [p, k] of Object.entries(ASPECT_KEYS)) {
    if (p === '-') continue;
    const lv = aspectLevels(p, s[k]);
    if (lv.length) o[k] = p + lv.join('.');
  }
  if (s.grid && isObj(s.grid)) o.grid = normalizeGrid(s.grid);
  return o;
}
/** Izgara: {cols, rows, rect?: [x0, y0, x1, y1], margin?} */
export function normalizeGrid(g) {
  const o = { cols: clampInt(g.cols, GRID_LIMITS.cols, DEFAULT_GRID.cols), rows: clampInt(g.rows, GRID_LIMITS.rows, DEFAULT_GRID.rows) };
  if (Array.isArray(g.rect) && g.rect.length === 4 && g.rect.every(Number.isFinite)) {
    const [a, b, c, d] = g.rect;
    if (Math.abs(c - a) > 1e-9 && Math.abs(d - b) > 1e-9) o.rect = [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
  }
  if (Number.isFinite(+g.margin) && +g.margin > 0) o.margin = +g.margin;
  return o;
}
/** Sayfa kaydı (yoksa varsayılan; belgeye yazılmaz) */
export function sheetMeta(data, name, index = 0) {
  const s = data?.sheets?.[name];
  const def = { pageNo: String(index + 1), desc: '', type: 'multi', rev: '' };
  return s ? { ...def, ...s, pageNo: s.pageNo || def.pageNo } : def;
}
/** Sayfa kaydını günceller (patch alanları normalize edilir); boş alanlar silinir */
export function setSheet(data, name, patch) {
  const cur = data.sheets[name] || {};
  const next = { ...cur, ...patch };
  for (const k of Object.values(ASPECT_KEYS)) if (k in patch && !patch[k]) delete next[k];
  if ('grid' in patch && !patch.grid) delete next.grid;
  data.sheets[name] = normalizeSheet(next);
  return data.sheets[name];
}
/** Sayfanın yapısı (ayrıştırılmış) */
export const sheetStructure = (meta) => fromFields(meta || {});
/** Sayfa tam adı: "=AYD+TP1/3" (yapı + "/" + sayfa no) */
export function pageDesignation(meta, opt = {}) {
  const st = formatRefdes(sheetStructure(meta), opt);
  return `${st}/${meta?.pageNo ?? ''}`;
}

/**
 * Projenin sayfaları (paftalar) sıralı: {name, index, layout, meta, pageNo}
 * @param {'tab'|'structure'} by  'tab': pafta sekme sırası; 'structure': yapı, sonra sayfa no (doğal sıra)
 */
export function listPages(doc, data, by = 'tab') {
  const pages = (doc.layouts || []).map((L, i) => { const meta = sheetMeta(data, L.name, i); return { name: L.name, index: i, layout: L, meta, pageNo: meta.pageNo }; });
  if (by === 'structure') pages.sort((a, b) => compareRefdes(sheetStructure(a.meta), sheetStructure(b.meta), data?.order) || natural(a.pageNo, b.pageNo) || a.index - b.index);
  return pages;
}
/** Aynı yapıda aynı sayfa numarası (çakışma) listesi: [{key, names}] */
export function pageConflicts(doc, data) {
  const m = new Map();
  for (const p of listPages(doc, data)) {
    const k = pageDesignation(p.meta);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(p.name);
  }
  return [...m].filter(([, v]) => v.length > 1).map(([key, names]) => ({ key, names }));
}
/** Pafta adı değişti / silindi: sayfa kaydı taşınır ya da silinir */
export function renameSheet(data, oldName, newName) {
  if (!data?.sheets?.[oldName]) return false;
  if (newName != null) data.sheets[newName] = data.sheets[oldName];
  delete data.sheets[oldName];
  return true;
}
/** Paftası olmayan sayfa kayıtları (yetim) */
export function orphanSheets(doc, data) {
  const names = new Set((doc.layouts || []).map((L) => L.name));
  return Object.keys(data?.sheets || {}).filter((k) => k !== MODEL_SHEET && !names.has(k));
}

// ---------------------------------------------------------------- ızgara

/** Izgara satır harfleri: I ve O 1 ve 0 ile karışmasın diye kullanılmaz (ISO 5457 bölge başvurusu alışkanlığı) */
export const ROW_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
/** Satır etiketi: 0 → A, 7 → H, 8 → J, 23 → Z, 24 → AA */
export function rowLabel(i) {
  const B = ROW_LETTERS.length;
  let s = '', n = i;
  do { s = ROW_LETTERS[n % B] + s; n = Math.floor(n / B) - 1; } while (n >= 0);
  return s;
}
/** Paftanın kâğıt sınırı: geçerli min/max, yoksa görünüm pencerelerinin kapsamı; bulunamazsa null */
export function layoutRect(L) {
  if (L?.min && L?.max && L.max.x > L.min.x && L.max.y > L.min.y) return [L.min.x, L.min.y, L.max.x, L.max.y];
  let b = null;
  for (const vp of L?.viewports || []) {
    const c = vp.viewportCenter; if (!c || !(vp.width > 0) || !(vp.height > 0)) continue;
    const r = [c.x - vp.width / 2, c.y - vp.height / 2, c.x + vp.width / 2, c.y + vp.height / 2];
    b = b ? [Math.min(b[0], r[0]), Math.min(b[1], r[1]), Math.max(b[2], r[2]), Math.max(b[3], r[3])] : r;
  }
  return b;
}
/** Izgaranın etkin dikdörtgeni: kayıtlı rect, yoksa sınır − kenar payı */
export function gridRect(grid, fallback) {
  if (grid?.rect) return grid.rect;
  if (!fallback) return null;
  const m = +grid?.margin > 0 ? +grid.margin : 0;
  const r = [fallback[0] + m, fallback[1] + m, fallback[2] - m, fallback[3] - m];
  return r[2] > r[0] && r[3] > r[1] ? r : fallback;
}
/**
 * Noktanın ızgara hücresi: sütunlar soldan sağa 1…n, satırlar yukarıdan aşağı A…; dışarıdaysa null.
 * Sınır üstü: sağ / alt kenardaki nokta son sütun / satıra sayılır.
 */
export function gridCell(grid, rect, x, y) {
  if (!grid || !rect) return null;
  const [x0, y0, x1, y1] = rect, eps = 1e-9 * Math.max(1, x1 - x0, y1 - y0);
  if (!(x >= x0 - eps && x <= x1 + eps && y >= y0 - eps && y <= y1 + eps)) return null;
  const cols = grid.cols || DEFAULT_GRID.cols, rows = grid.rows || DEFAULT_GRID.rows;
  const ci = Math.min(cols - 1, Math.max(0, Math.floor(((x - x0) / (x1 - x0)) * cols)));
  const ri = Math.min(rows - 1, Math.max(0, Math.floor(((y1 - y) / (y1 - y0)) * rows)));
  return { col: ci + 1, row: ri + 1, rowLabel: rowLabel(ri) };
}
/**
 * Çapraz başvuru adresi. Desen belirteçleri: {Y} sayfa yapısı, {S} sayfa no, {C} sütun, {R} satır harfi.
 * Varsayılan "/{S}.{C}{R}" → "/3.4B" (IEC 61082-1'deki ızgara başvurusu fikri; biçim proje kabulüdür).
 */
export function cellAddress(meta, cell, pattern = '/{S}.{C}{R}') {
  if (!cell) return '';
  return String(pattern)
    .replace(/\{Y\}/g, formatRefdes(sheetStructure(meta)))
    .replace(/\{S\}/g, meta?.pageNo ?? '')
    .replace(/\{C\}/g, String(cell.col))
    .replace(/\{R\}/g, cell.rowLabel);
}
/**
 * Izgara kenar etiketleri ve bölme çizgileri (kâğıt alanı nesneleri): dış çerçeve, iç kenarda etiket şeridi, sütun
 * numaraları üst ve altta, satır harfleri solda ve sağda. Katman GRID_LAYER; yeniden çizimde bu katman temizlenir.
 * @param {number[]} rect [x0, y0, x1, y1]
 * @param {{cols, rows}} grid
 * @param {{band?: number, textHeight?: number, layer?: string}} opt  band: etiket şeridi genişliği (varsayılan kısa kenarın %2,5'i)
 */
export function gridEntities(rect, grid, opt = {}) {
  const [x0, y0, x1, y1] = rect;
  const W = x1 - x0, H = y1 - y0;
  const band = +opt.band > 0 ? +opt.band : Math.max(1e-6, Math.min(W, H) * 0.025);
  const th = +opt.textHeight > 0 ? +opt.textHeight : band * 0.6;
  const layer = opt.layer || GRID_LAYER;
  const cols = grid.cols || DEFAULT_GRID.cols, rows = grid.rows || DEFAULT_GRID.rows;
  const L = (ax, ay, bx, by) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: ax, y: ay, z: 0 }, endPoint: { x: bx, y: by, z: 0 } });
  const T = (x, y, text) => ({ type: 'TEXT', layer, colorIndex: 256, text, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: th, rotation: 0, xScale: 1, halign: 1, valign: 2 });
  const out = [
    { type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, vertices: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, bulge: 0 })) },
    { type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, vertices: [[x0 + band, y0 + band], [x1 - band, y0 + band], [x1 - band, y1 - band], [x0 + band, y1 - band]].map(([x, y]) => ({ x, y, bulge: 0 })) },
  ];
  for (let i = 0; i < cols; i++) {
    const a = x0 + (W * i) / cols, b = x0 + (W * (i + 1)) / cols, m = (a + b) / 2;
    if (i > 0) out.push(L(a, y1, a, y1 - band), L(a, y0, a, y0 + band));
    out.push(T(m, y1 - band / 2, String(i + 1)), T(m, y0 + band / 2, String(i + 1)));
  }
  for (let j = 0; j < rows; j++) {
    const a = y1 - (H * j) / rows, b = y1 - (H * (j + 1)) / rows, m = (a + b) / 2;
    if (j > 0) out.push(L(x0, a, x0 + band, a), L(x1, a, x1 - band, a));
    out.push(T(x0 + band / 2, m, rowLabel(j)), T(x1 - band / 2, m, rowLabel(j)));
  }
  return out;
}

// ---------------------------------------------------------------- model ↔ kâğıt

/** Görünüm penceresinde model noktası → kâğıt noktası (dönmesiz pencere; renderer.js ile aynı bağıntı) */
export function modelToPaper(vp, x, y) {
  const vs = vp.height / vp.viewHeight;
  const c = vp.viewportCenter, dc = vp.displayCenter || { x: 0, y: 0 };
  return [c.x + (x - dc.x) * vs, c.y + (y - dc.y) * vs];
}
/** Model noktasını gösteren ilk (sekme sırasıyla) pafta penceresi: {index, layout, vp, paper: [x, y]} ya da null */
export function pageOfModelPoint(layouts, x, y) {
  for (let i = 0; i < (layouts || []).length; i++) {
    const L = layouts[i];
    for (const vp of L.viewports || []) {
      if (!(vp.height > 0) || !(vp.viewHeight > 0) || !vp.viewportCenter) continue;
      const [px, py] = modelToPaper(vp, x, y), c = vp.viewportCenter;
      if (Math.abs(px - c.x) <= vp.width / 2 + 1e-9 && Math.abs(py - c.y) <= vp.height / 2 + 1e-9) return { index: i, layout: L, vp, paper: [px, py] };
    }
  }
  return null;
}
