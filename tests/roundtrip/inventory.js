// Ü2.11 gidiş-dönüş test kümesi: dosya envanteri ve envanter karşılaştırması.
// Envanter, dosyanın LibreDWG ile okunmuş hâlinden çıkarılır (uygulamanın kendi modelinden değil): böylece VoltCAD'in
// yükleyip kaydettiği dosya ile kaynak dosya aynı okuyucuyla karşılaştırılır. Okuyucunun hiç göremediği kayıp
// için ODA File Converter kapısı (oda.js) ayrı bir bağımsız okuyucu sağlar.
// Karşılaştırılan: varlık türü sayıları (blok içleri dahil), katmanlar, bloklar, metin içerikleri, ana geometri
// (toleranslı), XDATA (uygulama adına göre), OLE / proxy sayıları; nesne/sözlük sayıları yalnız uyarı.
// Saf modül: LibreDWG örneği (lib) ve dosya türü sabitleri dışarıdan verilir; DOM yok.
import { dxfNameOf, decodeDxfText } from '../../src/dwg/selfcheck.js';
import { decodeAppName } from '../../src/dxfpass.js';
import { dxfForLibredwg } from '../../src/dxf/utf8in.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
const isAnon = (b) => /^\*/.test(b) && !/^\*(MODEL|PAPER)_SPACE/.test(b);
export const OLE_TYPES = new Set(['OLE2FRAME', 'OLEFRAME']);
export const PROXY_TYPES = new Set(['ACAD_PROXY_ENTITY']);
export const PROXY_OBJECTS = new Set(['ACAD_PROXY_OBJECT']);
/** Sembol tabloları ve denetim nesneleri: ayrı (katman/blok) karşılaştırılır ya da DXF/DWG okumasında adı farklıdır */
const TABLE_OBJECTS = /^(.*_CONTROL|BLOCK_HEADER|BLOCK_RECORD|LAYER|STYLE|LTYPE|APPID|DIMSTYLE|VPORT|VIEW|UCS|VX_TABLE_RECORD)$/;
/** Geometri imzası türü → envanterdeki (dosya) tür adları: imza eşleşmesi tür sayısı farkından ayrılırken kullanılır */
// PLINE3D de LWPOLYLINE'ı sayar: 3B çoklu çizgi LWPOLYLINE'a (Z'si atılarak) çevrilirse tür toplamı değişmez, imza eşleşmez → geometri kaybı
const GEOM_TYPES = { PLINE: ['LWPOLYLINE', 'POLYLINE'], PLINE3D: ['POLYLINE', 'LWPOLYLINE'] };
/** Alt varlıklar: sayıları çoklu çizgi biçimi değişince doğal olarak değişir; geometri POLYLINE imzasıyla denetlenir (yalnız uyarı) */
export const SUB_ENTITIES = new Set(['VERTEX', 'SEQEND']);
/** Varsayılan geometri toleransı (çizim birimi; göreli kısım büyük koordinatlar için) */
export const DEFAULT_TOL = 1e-6;

// ------------------------------------------------------------------ okuma

/**
 * Baytları LibreDWG ile aç. DWG için hata kodu da alınır (dwg_read_data kodu yalnız konsola yazar).
 * @returns {{ptr: number|null, error: number}}
 */
export function openWithLibredwg(lib, bytes, kind, fileType) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let ptr = null, error = 0;
  const wi = lib.wasmInstance;
  try {
    if (kind === 'dwg' && wi?.FS && typeof wi.dwg_read_file === 'function') {
      const fn = '/vc_roundtrip.dwg';
      try { wi.FS.writeFile(fn, u8); const r = wi.dwg_read_file(fn); ptr = r?.data || null; error = r?.error | 0; } finally { try { if (wi.FS.analyzePath(fn, false).exists) wi.FS.unlink(fn); } catch { /* yok say */ } }
    } else {
      const src = kind === 'dxf' ? dxfForLibredwg(u8) : u8; // DXF 2007+: UTF-8 → \U+XXXX (uygulamadaki okuma yolu)
      ptr = lib.dwg_read_data(src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength), kind === 'dxf' ? fileType.DXF : fileType.DWG);
    }
  } catch { ptr = null; }
  return { ptr: ptr || null, error };
}

/** DXF metnindeki varlık/nesne kayıtlarını sayar (LibreDWG'nin DXF okuyucusu bazı türleri atlayabilir: OLE, proxy) */
export function scanDxfRecordCounts(text) {
  const counts = {};
  let sec = '';
  const L = String(text).split(/\r\n|\r|\n/);
  for (let i = 0; i + 1 < L.length; i += 2) {
    if (L[i].trim() !== '0') continue;
    const v = L[i + 1].trim();
    if (v === 'SECTION') { sec = (L[i + 3] || '').trim(); continue; }
    if (sec !== 'ENTITIES' && sec !== 'BLOCKS' && sec !== 'OBJECTS') continue;
    if (v === 'BLOCK' || v === 'ENDBLK' || v === 'ENDSEC') continue;
    counts[v] = (counts[v] || 0) + 1;
  }
  return counts;
}

/** DXF metnindeki XDATA (1001) uygulama adları: {APP: kayıt sayısı} (yalnız ENTITIES/BLOCKS) */
export function scanDxfXdata(text) {
  const apps = {};
  let sec = '';
  const L = String(text).split(/\r\n|\r|\n/);
  for (let i = 0; i + 1 < L.length; i += 2) {
    const c = L[i].trim();
    if (c === '0' && L[i + 1].trim() === 'SECTION') { sec = (L[i + 3] || '').trim(); continue; }
    if (c === '1001' && (sec === 'ENTITIES' || sec === 'BLOCKS')) { const a = up(L[i + 1]); apps[a] = (apps[a] || 0) + 1; }
  }
  return apps;
}

// ------------------------------------------------------------------ metin

/** MTEXT biçim kodlarını ayıklayıp düz metin (karşılaştırma anahtarı) üretir */
export function plainText(s) {
  return decodeDxfText(String(s ?? ''))
    .replace(/\\[Pp]/g, ' ')
    .replace(/\\[~]/g, ' ')
    .replace(/\\[ACFHQTWfcpa][^;\\{}]*;/g, '')
    .replace(/\\[LlOoKkNX]/g, '')
    .replace(/\\S([^;]*);/g, (_, a) => a.replace(/[\^#/]/g, '/'))
    .replace(/\\([\\{}])/g, '$1')
    .replace(/[{}]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Bir varlıktaki metin içerikleri (TEXT, MTEXT, ATTRIB, ATTDEF, TOLERANCE; MULTILEADER ve ACAD_TABLE içleri) */
export function textsOf(e) {
  const out = [];
  const push = (s) => { if (typeof s === 'string') { const p = plainText(s); if (p) out.push(p); } };
  switch (e.type) {
    case 'TEXT': case 'MTEXT': case 'TOLERANCE': push(e.text); break;
    case 'ATTRIB': case 'ATTDEF': push(typeof e.text === 'object' ? e.text?.text : e.text); break;
    case 'MULTILEADER': case 'ACAD_TABLE': {
      // içerik derinde (bağlam verisi, hücreler): 'text' / 'textString' adlı dize alanları toplanır
      const seen = new Set(); const stack = [[e, 0]];
      while (stack.length) {
        const [o, d] = stack.pop();
        if (!o || typeof o !== 'object' || seen.has(o) || d > 6) continue;
        seen.add(o);
        for (const [k, v] of Object.entries(o)) {
          if ((k === 'text' || k === 'textString') && typeof v === 'string') push(v);
          else if (v && typeof v === 'object') stack.push([v, d + 1]);
        }
      }
      break;
    }
    default: break;
  }
  return out;
}

// ------------------------------------------------------------------ geometri imzası

const num = (v) => (Number.isFinite(+v) ? +v : 0);
const pt = (p) => (p ? [num(p.x), num(p.y), num(p.z)] : [0, 0, 0]);
/**
 * Varlığın ana geometrisi: {tag, nums} — tag: tür + sayısal olmayan kısım (blok adı, köşe sayısı); nums: koordinatlar.
 * Desteklenmeyen tür → null (geometri karşılaştırmasına girmez; tür sayısı yine karşılaştırılır).
 */
export function geomOf(e) {
  const t = e.type;
  switch (t) {
    case 'LINE': return { tag: t, nums: [...pt(e.startPoint), ...pt(e.endPoint)] };
    case 'CIRCLE': return { tag: t, nums: [...pt(e.center), num(e.radius)] };
    case 'ARC': return { tag: t, nums: [...pt(e.center), num(e.radius), num(e.startAngle), num(e.endAngle)] };
    case 'POINT': return { tag: t, nums: pt(e.position) };
    case 'TEXT': return { tag: t, nums: [...pt(e.startPoint).slice(0, 2), num(e.textHeight)] };
    case 'ATTRIB': case 'ATTDEF': { const x = typeof e.text === 'object' && e.text ? e.text : e; return { tag: t, nums: [...pt(x.startPoint).slice(0, 2), num(x.textHeight)] }; }
    case 'MTEXT': return { tag: t, nums: [...pt(e.insertionPoint).slice(0, 2), num(e.textHeight)] };
    case 'INSERT': return { tag: `${t}:${isAnon(up(e.name)) ? '*' : up(e.name)}`, nums: [...pt(e.insertionPoint), num(e.xScale ?? 1), num(e.yScale ?? 1), num(e.rotation)] };
    case 'ELLIPSE': return { tag: t, nums: [...pt(e.center), ...pt(e.majorAxisEndPoint), num(e.axisRatio)] };
    case 'SOLID': case '3DFACE': case 'TRACE': return { tag: t, nums: [...pt(e.corner1), ...pt(e.corner2), ...pt(e.corner3), ...pt(e.corner4)].filter((_, i) => t !== 'SOLID' || i % 3 !== 2) };
    // 2B çoklu çizgi: LWPOLYLINE ile eski POLYLINE (2B) aynı imzayı taşır (yazıcılar birini diğerine çevirebilir)
    case 'LWPOLYLINE': case 'POLYLINE2D': {
      const v = Array.isArray(e.vertices) ? e.vertices : [];
      return { tag: `PLINE:${v.length}`, nums: v.flatMap((p) => [num(p.x), num(p.y), num(p.bulge)]) };
    }
    case 'POLYLINE3D': {
      const v = Array.isArray(e.vertices) ? e.vertices : [];
      return { tag: `PLINE3D:${v.length}`, nums: v.flatMap((p) => pt(p)) };
    }
    case 'XLINE': case 'RAY': return { tag: t, nums: [...pt(e.firstPoint), ...pt(e.unitDirection)] };
    default: return null;
  }
}

// ------------------------------------------------------------------ envanter

/**
 * Dosya envanteri.
 * @param {object} lib LibreDWG örneği
 * @param {Uint8Array} bytes dosya baytları
 * @param {{kind: 'dxf'|'dwg', fileType: object}} opt fileType: Dwg_File_Type
 * @returns {object} envanter ya da {fatal: true, error}
 */
export function readInventory(lib, bytes, { kind, fileType }) {
  const { ptr, error } = openWithLibredwg(lib, bytes, kind, fileType);
  if (!ptr) return { fatal: true, error };
  if (error >= 128) { try { lib.dwg_free(ptr); } catch { /* yok say */ } return { fatal: true, error }; }
  const inv = { fatal: false, error, version: '', types: {}, objTypes: {}, layers: [], blocks: [], texts: {}, geom: [], xdata: {}, xdataEntities: 0, ole: 0, proxy: 0, proxyObjects: 0, numObjects: 0 };
  try {
    try { const v = lib.dwg_get_version_type(ptr); inv.version = String((v && (v.hdr || v.name)) || ''); } catch { /* yok */ }
    const n = lib.dwg_get_num_objects(ptr);
    inv.numObjects = n;
    for (let i = 0; i < n; i++) {
      const o = lib.dwg_get_object(ptr, i); if (!o) continue;
      const name = String(lib.dwg_object_get_dxfname(o) || '');
      if (lib.dwg_object_get_supertype(o) === 0) {
        const t = dxfNameOf(name);
        if (t === 'BLOCK' || t === 'ENDBLK') continue;
        inv.types[t] = (inv.types[t] || 0) + 1;
      } else inv.objTypes[name] = (inv.objTypes[name] || 0) + 1;
    }
    const db = lib.convert(ptr);
    inv.layers = [...new Set((db.tables?.LAYER?.entries || []).map((l) => String(l.name ?? '').trim()))];
    inv.blocks = [...new Set((db.tables?.BLOCK_RECORD?.entries || []).map((b) => up(b.name)).filter(Boolean))];
    // varlıklar: üst düzey (model + kâğıt) ve blok içleri; tutamaca göre tekilleştirilir; INSERT öznitelikleri dahil
    const seen = new Set();
    const visit = (e, owner) => {
      if (!e || typeof e !== 'object') return;
      const h = e.handle != null ? String(e.handle).toUpperCase() : null;
      if (h && seen.has(h)) return;
      if (h) seen.add(h);
      for (const s of textsOf(e)) inv.texts[s] = (inv.texts[s] || 0) + 1;
      const g = geomOf(e);
      if (g) inv.geom.push({ tag: `${owner}|${g.tag}`, type: g.tag.split(':')[0], nums: g.nums, handle: h || '' });
      if (Array.isArray(e.xdata) && e.xdata.length) {
        inv.xdataEntities++;
        for (const x of e.xdata) { const a = up(decodeAppName(x?.appName)); if (a) inv.xdata[a] = (inv.xdata[a] || 0) + 1; }
      }
      for (const a of Array.isArray(e.attribs) ? e.attribs : []) visit(a, owner);
    };
    for (const e of db.entities || []) visit(e, '');
    for (const b of db.tables?.BLOCK_RECORD?.entries || []) {
      const nm = up(b.name);
      // anonim bloklar (*D, *U, *T…) kayıtta yeniden adlandırılabilir ve sınıf değiştirebilir (tablo *T → *U): tek sahip '*'
      const owner = /^\*(MODEL|PAPER)_SPACE/.test(nm) ? '' : isAnon(nm) ? '*' : nm;
      for (const e of b.entities || []) visit(e, owner);
    }
  } finally { try { lib.dwg_free(ptr); } catch { /* yok say */ } }
  for (const [t, c] of Object.entries(inv.types)) { if (OLE_TYPES.has(t)) inv.ole += c; if (PROXY_TYPES.has(t)) inv.proxy += c; }
  for (const [t, c] of Object.entries(inv.objTypes)) if (PROXY_OBJECTS.has(t)) inv.proxyObjects += c;
  return inv;
}

/**
 * DXF kaynakta LibreDWG'nin göremediği kayıtları metin taramasıyla tamamlar: OLE/proxy sayıları ve XDATA
 * uygulamaları için (okuyucu ve tarama) en büyüğü alınır. DWG için değişiklik yok.
 */
export function augmentWithDxfScan(inv, text) {
  if (!inv || inv.fatal) return inv;
  const c = scanDxfRecordCounts(text);
  const sum = (set) => Object.entries(c).filter(([t]) => set.has(t)).reduce((a, [, n]) => a + n, 0);
  inv.scan = { ole: sum(OLE_TYPES), proxy: sum(PROXY_TYPES), proxyObjects: sum(PROXY_OBJECTS) };
  inv.ole = Math.max(inv.ole, inv.scan.ole);
  inv.proxy = Math.max(inv.proxy, inv.scan.proxy);
  inv.proxyObjects = Math.max(inv.proxyObjects, inv.scan.proxyObjects);
  for (const t of [...OLE_TYPES, ...PROXY_TYPES]) if ((c[t] || 0) > (inv.types[t] || 0)) inv.types[t] = c[t];
  const xs = scanDxfXdata(text);
  for (const [a, n] of Object.entries(xs)) if (n > (inv.xdata[a] || 0)) inv.xdata[a] = n;
  return inv;
}

/** Envanterin kısa özeti (rapor tablosu için) */
export function inventorySummary(inv) {
  if (!inv || inv.fatal) return { fatal: true, error: inv?.error | 0 };
  const ents = Object.values(inv.types).reduce((a, b) => a + b, 0);
  return { version: inv.version, entities: ents, types: Object.keys(inv.types).length, layers: inv.layers.length, blocks: inv.blocks.length,
    texts: Object.values(inv.texts).reduce((a, b) => a + b, 0), xdata: inv.xdataEntities, ole: inv.ole, proxy: inv.proxy + inv.proxyObjects, objects: inv.numObjects, error: inv.error | 0 };
}

// ------------------------------------------------------------------ karşılaştırma

/**
 * Temsil değişimleri: anlam korunur, yalnız kayıt biçimi değişir (2B çoklu çizgi LWPOLYLINE ↔ eski POLYLINE).
 * Geometri ayrıca PLINE imzasıyla denetlenir; bu yüzden sayıya göre eşleştirme bir silmeyi gizleyemez.
 * Raporda "dönüşüm" olur; yalnız --strict ile kayıp sayılır.
 */
export const REPRESENTATION_CONVERSIONS = { POLYLINE: ['LWPOLYLINE'], LWPOLYLINE: ['POLYLINE'] };

/**
 * İndirgemeler: nesne başka türe çevrilirken anlamını yitirir (ölçü bloğa, katı/bölge çizgiye, öznitelik düz metne,
 * tablo bloğa, kılavuz çizgiye, silme alanı dolguya patlatılır). AutoCAD'de artık o nesne değildir.
 * Varsayılan olarak KAYIP sayılır ("indirgeme" kategorisi). Yalnız hedef biçimin o türü hiç taşıyamadığı durumda
 * (kayıtçının `forcedDowngrades` listesi, ör. R12'de LEADER yok) "dönüşüm" sayılır; --allow-conversions hepsine izin verir.
 * Eşleştirme sayıyadır (min(eksik, fazla)); bu türlerin çoğunun geometrisi denetlenmez — izinli olsa bile kanıt değildir.
 */
export const DOWNGRADE_CONVERSIONS = {
  DIMENSION: ['INSERT'], ARC_DIMENSION: ['INSERT', 'DIMENSION'], LARGE_RADIAL_DIMENSION: ['INSERT', 'DIMENSION'],
  MULTILEADER: ['LEADER', 'MTEXT', 'INSERT'], LEADER: ['LWPOLYLINE', 'POLYLINE', 'INSERT'], ACAD_TABLE: ['INSERT'], MLINE: ['LWPOLYLINE', 'LINE', 'INSERT'],
  REGION: ['POLYLINE', 'LWPOLYLINE', '3DSOLID'], '3DSOLID': ['POLYLINE'], WIPEOUT: ['SOLID', 'HATCH'],
  ATTDEF: ['TEXT'], ATTRIB: ['TEXT'],
};

/** Bütün bilinen tür değişimleri (temsil + indirgeme); geriye dönük uyumluluk ve belge için */
export const KNOWN_CONVERSIONS = { ...REPRESENTATION_CONVERSIONS, ...DOWNGRADE_CONVERSIONS };

const closeTo = (a, b, tol) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const qkey = (g, tol) => g.tag + '|' + g.nums.map((v) => Math.round(v / tol)).join(',');

/**
 * Geometri eşleştirme: önce nicelenmiş anahtarla, kalanlar türe göre toleranslı birebir aranır.
 * @returns {{unmatchedSrc: object[], unmatchedOut: object[]}}
 */
export function matchGeometry(src, out, tol = DEFAULT_TOL, { fuzzyLimit = 4e6 } = {}) {
  const pool = new Map();
  for (const g of out) { const k = qkey(g, tol); if (!pool.has(k)) pool.set(k, []); pool.get(k).push(g); }
  let restSrc = [];
  for (const g of src) { const arr = pool.get(qkey(g, tol)); if (arr && arr.length) arr.pop(); else restSrc.push(g); }
  let restOut = [];
  for (const arr of pool.values()) for (const g of arr) restOut.push(g);
  if (restSrc.length && restOut.length && restSrc.length * restOut.length <= fuzzyLimit) {
    const byTag = new Map();
    for (const g of restOut) { if (!byTag.has(g.tag)) byTag.set(g.tag, []); byTag.get(g.tag).push(g); }
    const left = [];
    for (const g of restSrc) {
      const cand = byTag.get(g.tag) || [];
      const i = cand.findIndex((o) => o.nums.length === g.nums.length && o.nums.every((v, k) => closeTo(v, g.nums[k], tol)));
      if (i >= 0) cand.splice(i, 1); else left.push(g);
    }
    restSrc = left;
    restOut = [...byTag.values()].flat();
  }
  return { unmatchedSrc: restSrc, unmatchedOut: restOut };
}


/**
 * İki envanteri karşılaştırır.
 * @param {object} src kaynak envanteri
 * @param {object} out kaydedilip yeniden açılan dosyanın envanteri
 * @param {{tol?: number, conversions?: object, downgrades?: object, allowDowngrades?: boolean|string[], ignoreTypes?: string[]}} opt
 *   conversions: temsil değişimleri (her zaman "dönüşüm"); downgrades: indirgeme tablosu;
 *   allowDowngrades: true → bütün indirgemeler "dönüşüm"; dizi → yalnız bu kaynak türleri (biçimin zorunlu kıldığı); false → hepsi kayıp
 * @returns {{losses: object[], conversions: object[], warnings: object[], rows: object[]}}
 *   kayıp/uyarı öğesi: {cat, subject, count, detail?}; izinli indirgeme dönüşüm öğesinde downgrade: true taşır
 */
export function compareInventory(src, out, { tol = DEFAULT_TOL, conversions = REPRESENTATION_CONVERSIONS, downgrades = DOWNGRADE_CONVERSIONS, allowDowngrades = false, ignoreTypes = [] } = {}) {
  const losses = [], conv = [], warnings = [], rows = [];
  if (!out || out.fatal) { losses.push({ cat: 'okuma', subject: 'yeniden-acma', count: 1, detail: `LibreDWG yeniden okuyamadı (hata kodu ${out?.error | 0})` }); return { losses, conversions: conv, warnings, rows }; }
  const ignore = new Set(ignoreTypes);
  // varlık türleri
  const deficit = {}, surplus = {};
  for (const t of [...new Set([...Object.keys(src.types), ...Object.keys(out.types)])].sort()) {
    const a = src.types[t] || 0, b = out.types[t] || 0;
    rows.push({ type: t, source: a, output: b });
    if (ignore.has(t)) continue;
    if (SUB_ENTITIES.has(t)) { if (a !== b) warnings.push({ cat: 'alt-varlık', subject: t, count: Math.abs(a - b), detail: `${a} → ${b}` }); continue; }
    if (a > b) deficit[t] = a - b; else if (b > a) surplus[t] = b - a;
  }
  const pair = (from, to) => { const m = Math.min(deficit[from] || 0, surplus[to] || 0); if (m) { deficit[from] -= m; surplus[to] -= m; } return m; };
  // önce temsil değişimleri (geometrisi ayrıca denetlenir), sonra indirgemeler
  for (const [from, tos] of Object.entries(conversions || {})) {
    for (const to of tos) { const m = pair(from, to); if (m) conv.push({ cat: 'dönüşüm', subject: `${from}→${to}`, count: m }); }
  }
  const allowed = (t) => allowDowngrades === true || (Array.isArray(allowDowngrades) && allowDowngrades.includes(t));
  for (const [from, tos] of Object.entries(downgrades || {})) {
    for (const to of tos) {
      const m = pair(from, to);
      if (!m) continue;
      if (allowed(from)) conv.push({ cat: 'dönüşüm', subject: `${from}→${to}`, count: m, downgrade: true });
      else losses.push({ cat: 'indirgeme', subject: `${from}→${to}`, count: m, detail: `${from} ${src.types[from] || 0} → ${out.types[from] || 0}; nesne ${to} olarak yazıldı` });
    }
  }
  for (const t of Object.keys(deficit)) {
    if (!deficit[t]) continue;
    if (OLE_TYPES.has(t) || PROXY_TYPES.has(t)) continue; // ayrı kategoride
    losses.push({ cat: 'varlık', subject: t, count: deficit[t], detail: `${src.types[t] || 0} → ${out.types[t] || 0}` });
  }
  for (const [t, n] of Object.entries(surplus)) if (n) warnings.push({ cat: 'fazla-varlık', subject: t, count: n, detail: `${src.types[t] || 0} → ${out.types[t] || 0}` });
  // OLE / proxy
  if (out.ole < src.ole) losses.push({ cat: 'ole', subject: 'OLE2FRAME', count: src.ole - out.ole, detail: `${src.ole} → ${out.ole}` });
  if (out.proxy < src.proxy) losses.push({ cat: 'proxy', subject: 'ACAD_PROXY_ENTITY', count: src.proxy - out.proxy, detail: `${src.proxy} → ${out.proxy}` });
  if (out.proxyObjects < src.proxyObjects) losses.push({ cat: 'proxy', subject: 'ACAD_PROXY_OBJECT', count: src.proxyObjects - out.proxyObjects, detail: `${src.proxyObjects} → ${out.proxyObjects}` });
  // katmanlar
  const outLayers = new Set(out.layers.map(up));
  const missingLayers = src.layers.filter((l) => !outLayers.has(up(l)));
  for (const l of missingLayers) losses.push({ cat: 'katman', subject: l, count: 1 });
  // bloklar (anonim bloklar yeniden adlandırılabilir: sayıları uyarı)
  const outBlocks = new Set(out.blocks);
  for (const b of src.blocks) if (!isAnon(b) && !outBlocks.has(b) && !/^\*(MODEL|PAPER)_SPACE/.test(b)) losses.push({ cat: 'blok', subject: b, count: 1 });
  const anonA = src.blocks.filter(isAnon).length, anonB = out.blocks.filter(isAnon).length;
  if (anonA !== anonB) warnings.push({ cat: 'anonim-blok', subject: '*', count: Math.abs(anonA - anonB), detail: `${anonA} → ${anonB}` });
  // metinler
  for (const [s, n] of Object.entries(src.texts)) {
    const m = out.texts[s] || 0;
    if (m < n) losses.push({ cat: 'metin', subject: s.length > 60 ? s.slice(0, 57) + '…' : s, count: n - m });
  }
  // geometri: tür sayısı farkı kadar eşleşmeyen imza zaten "varlık" kaybıdır; fazlası geometri değişikliğidir
  const { unmatchedSrc } = matchGeometry(src.geom, out.geom, tol);
  const byType = {};
  for (const g of unmatchedSrc) (byType[g.type] ||= []).push(g);
  for (const [t, arr] of Object.entries(byType)) {
    const names = GEOM_TYPES[t] || [t];
    const sum = (inv) => names.reduce((a, n) => a + (inv.types[n] || 0), 0);
    const d = Math.max(0, sum(src) - sum(out));
    const changed = arr.length - d;
    if (changed > 0) losses.push({ cat: 'geometri', subject: t, count: changed, detail: arr.slice(0, 3).map((g) => g.handle || g.tag).join(', ') });
  }
  // XDATA
  for (const [a, n] of Object.entries(src.xdata)) {
    const m = out.xdata[a] || 0;
    if (m < n) losses.push({ cat: 'xdata', subject: a, count: n - m, detail: `${n} → ${m}` });
  }
  // nesne/sözlük sayıları (yalnız uyarı: VoltCAD OBJECTS bölümünü şablondan kurar)
  const objKeys = new Set([...Object.keys(src.objTypes), ...Object.keys(out.objTypes)]);
  for (const k of [...objKeys].sort()) {
    if (TABLE_OBJECTS.test(k) || PROXY_OBJECTS.has(k)) continue;
    const a = src.objTypes[k] || 0, b = out.objTypes[k] || 0;
    if (a > b) warnings.push({ cat: 'nesne', subject: k, count: a - b, detail: `${a} → ${b}` });
  }
  return { losses, conversions: conv, warnings, rows };
}

/** Kayıp imzası (taban çizgisi karşılaştırması için): {"kategori:konu": sayı} */
export function lossSignature(cmp) {
  const sig = {};
  for (const l of [...(cmp.losses || []), ...(cmp.conversions || [])]) { const k = `${l.cat}:${l.subject}`; sig[k] = (sig[k] || 0) + l.count; }
  return sig;
}
