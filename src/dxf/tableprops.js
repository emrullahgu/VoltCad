// Tablo / nesne kayıtlarının VoltCAD'de taşınan özellikleri: katman (renk indeksi, 290, saydamlık), blok (birim, parçalanabilirlik,
// eşit ölçek, açıklama) ve sayfa ayarı (LAYOUT / PLOTSETTINGS) — saf mantık, DOM yok.
// Kullananlar: src/dxf2004.js (tam yazım), src/dxf/patchwriter.js (kaynak yaması), src/parsecore.js (okuma).
// libredwg-web bu alanların bir bölümünü hiç vermez (LAYOUT'un AcDbPlotSettings grupları, XDATA), bir bölümünü sürümden bağımsız
// 0 döndürür (BLOCK_RECORD 280 yoksa da explodability = 0) → DXF'te ham metinden okunur.
import { ACI, nearestAci, hexToRgb } from '../colors.js';
import { trToCode } from '../layerstates.js';
import { pageSetupToPlotSettings, pageSetupFromPlotSettings, normalizePageSetup } from '../plot/pagesetup.js';
import { nameKey, decodeU } from './sourcedoc.js';

const num = (v) => { const n = Number(v) || 0; return Number.isInteger(n) ? n.toFixed(1) : String(+n.toPrecision(15)); };

// ---------------------------------------------------------------- katman

/** Katman renginin yazılacak onaltılık değeri */
export const layerHex = (L) => L.color || '#ffffff';
/** Katmanın ACI indeksi: L.aci (ikiz indeksler: 10, 50 … 255) rengiyle tutarlıysa o, değilse renge en yakın indeks (eskimiş ipucu yok sayılır) */
export function layerAci(L) {
  const hex = layerHex(L), a = L.aci;
  if (hex === '#000000') return 7; // gerçek siyah: indeks 7 + 420 = 0 (yalnız indeks okuyan program beyaz / siyah gösterir)
  return a >= 1 && a <= 255 && ACI[a].toLowerCase() === hex.toLowerCase() ? a : nearestAci(hex);
}
/** Katman rengi grupları: 62 (kapalıysa eksi) ve indeksle aynı değilse 420 gerçek renk */
export function layerColorPairs(L) {
  const hex = layerHex(L), aci = layerAci(L);
  const out = [[62, String(L.off ? -aci : aci)]];
  if (ACI[aci].toLowerCase() !== hex.toLowerCase()) { const [r, g, b] = hexToRgb(hex); out.push([420, String((r << 16) | (g << 8) | b)]); }
  return out;
}
export const TR_APP = 'AcCmTransparency';
/** Katman saydamlığı XDATA'sı (AutoCAD: 1001 AcCmTransparency / 1071 0x02000000 | alfa); saydam değilse [] */
export function layerTrPairs(L) { const c = trToCode(L?.transparency); return c ? [[1001, TR_APP], [1071, String(c)]] : []; }

export const DESC_APP = 'AcAecLayerStandard';
export const layerDesc = (L) => String(L?.desc ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, 255);
/** XDATA dizgisi en çok 255 bayttır; ASCII dışı karakter \U+XXXX (7 bayt) sayılır. Uzun açıklamanın sonu kesilir (.vcad'de tamdır) */
const fitXstr = (s) => { let n = 0, o = ''; for (const c of s) { for (let i = 0; i < c.length; i++) n += c.charCodeAt(i) > 126 ? 7 : 1; if (n > 255) break; o += c; } return o; };
/** Katman açıklaması XDATA'sı (AutoCAD: 1001 AcAecLayerStandard / 1000 '' / 1000 açıklama); yoksa [] */
export function layerDescPairs(L, enc = (s) => s) { const d = fitXstr(layerDesc(L)); return d ? [[1001, DESC_APP], [1000, ''], [1000, enc(d)]] : []; }

/**
 * Nesne saydamlığının DXF 440 değeri ya da null (katmandan). Açık alfa paketli (0x02000000 | alfa) ya da libredwg'nin DWG
 * biçiminde (transparencyType 2/3 + alfa baytı) gelir; paketsiz küçük değer alfa değildir (bkz. src/pdf.js primAlpha).
 */
export function entityTrCode(e) {
  const v = e?.transparency, ty = e?.transparencyType;
  if (typeof v === 'number' && (v & 0x02000000)) return 0x02000000 | (v & 0xff);
  if (typeof v === 'number' && (ty === 3 || ty === 2) && v >= 20 && v <= 255) return 0x02000000 | v;
  return ty === 1 ? 0x01000000 : null;
}

// ---------------------------------------------------------------- blok

/** BLOCK_RECORD 70 / 280 / 281 gruplarının geldiği sürüm (R2007); öncesinde birim 'DesignCenter Data' XDATA'sındadır */
export const BLOCK_GROUPS_VERSION = 'AC1021';
export const BLOCK_X = '_block';
/** Bloğun taşınan özellikleri (karşılaştırma ve yazım için normalleştirilmiş) */
export function blockProps(b) {
  const u = Number(b?.units);
  return { u: Number.isInteger(u) && u > 0 && u <= 24 ? u : 0, x: b?.explodable === false ? 0 : 1, s: b?.scaleUniform ? 1 : 0, a: b?.annotative ? 1 : b?._acAnno ? 0 : null, d: String(b?.description ?? '').replace(/[\r\n]+/g, ' ').trim() };
}
/** R2007+ BLOCK_RECORD grupları */
export const blockGroups = (p) => [[70, String(p.u)], [280, String(p.x)], [281, String(p.s)]];
/** AutoCAD'in R2007 öncesi blok birimi (XDATA ACAD "DesignCenter Data"; 1001 hariç) */
export const designCenterItems = (u) => [[1000, 'DesignCenter Data'], [1002, '{'], [1070, '1'], [1070, String(u)], [1002, '}']];
/** R2007 öncesinde karşılığı olmayan parçalanamaz / eşit ölçek özellikleri VOLTCAD XDATA'sında (AutoCAD aynen saklar; 1001 hariç) */
export const blockXItems = (p) => (p.x && !p.s ? [] : [[1000, BLOCK_X], [1070, String(p.x)], [1070, String(p.s)]]);
/**
 * Açıklayıcı (annotative) işareti: bütün sürümlerde VOLTCAD XDATA'sında (_blockanno=1; AutoCAD'in işaretlediği blokta kaldırıldıysa =0).
 * AutoCAD'in kendi işareti (AcadAnnotative) yalnız okunur: başvuruların bağlam verisi yazılmadan konursa AutoCAD boyutları kendi hesaplar.
 */
export const blockAnnoItems = (p) => (p.a == null ? [] : [[1000, `_blockanno=${p.a}`]]);
export const isBlockAnno = (v) => /^_blockanno=[01]$/.test(String(v));
/** XDATA çiftleri AutoCAD'in açıklayıcı işaretini taşıyor mu (AcadAnnotative: AnnotativeData { 1070 sürüm, 1070 1 }) */
export function acadAnnoFlag(pairs) {
  const i = (pairs || []).findIndex((p) => p[0] === 1000 && String(p[1]).trim() === 'AnnotativeData');
  return i >= 0 && pairs.slice(i, i + 6).filter((p) => p[0] === 1070).map((p) => parseInt(p[1], 10))[1] === 1;
}
/** VoltCAD dinamik bloğunun durum bloğu: _dynstate, dinamik blok adı, durum adı, durum sırası (kullanılmayan durum da geri kurulsun) */
export const DYN_STATE = '_dynstate';
export function dynStateItems(b, enc = (s) => s) {
  const o = b?._derived && b._dynOf;
  if (!o || !(o.at >= 0)) return [];
  const n = [enc(o.block), enc(o.state)];
  return n.some((s) => !s || s.length > 255) ? [] : [[1000, DYN_STATE], [1000, n[0]], [1000, n[1]], [1070, String(o.at)]];
}
/** R2004 (AC1018) BLOCK_RECORD kaydının sonuna eklenecek XDATA */
export function blockXdataPairs(p) {
  const out = [];
  if (p.u) out.push([1001, 'ACAD'], ...designCenterItems(p.u));
  const x = [...blockXItems(p), ...blockAnnoItems(p)];
  if (x.length) out.push([1001, 'VOLTCAD'], ...x);
  return out;
}

// ---------------------------------------------------------------- sayfa ayarı

export const PAGE_X = '_pagesetup';
const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const STR_CODES = new Set([1, 2, 4, 6, 7]);
const isReal = (c) => (c >= 40 && c <= 59) || (c >= 140 && c <= 149);
/** Sayfa ayarı → DXF değerleriyle AcDbPlotSettings grupları ([kod, dizgi]) */
export function pagePlotPairs(setup, { unitMm = 1, isModel = false, enc = (s) => s } = {}) {
  return pageSetupToPlotSettings(setup, isModel ? { unitMm, isModel: true } : { paperSpace: true })
    .map(([c, v]) => [c, STR_CODES.has(c) ? enc(String(v ?? '')) : isReal(c) ? num(v) : String(Math.round(Number(v) || 0))]);
}
/** AutoCAD PLOTSETTINGS'te karşılığı olmayan VoltCAD alanları (çerçeve, antet, başlık metinleri, SVG çıktısı…) → XDATA öğeleri (1001 hariç) */
export function pageXItems(setup) {
  const s = normalizePageSetup(setup);
  const o = { f: s.frame ? 1 : 0, b: s.titleBlock ? 1 : 0, p: s.fitPad, w: s.lineMm };
  if (s.device === 'svg' || s.device === 'system') o.d = s.device;
  if (s.transparency) o.a = 1; // saydamlığı çizdir
  if (!s.pdfLayers) o.l = 0;
  if (s.title.project || s.title.drawing || s.title.author) o.t = [s.title.project, s.title.drawing, s.title.author];
  const js = asciiJson(o), out = [[1000, PAGE_X]];
  for (let i = 0; i < js.length; i += 240) out.push([1000, js.slice(i, i + 240)]);
  return out;
}
/** Okunan PLOTSETTINGS grupları + XDATA öğeleri → sayfa ayarı */
export function pageFromRecord(rec, { unitMm = 1, isModel = false } = {}) {
  const s = pageSetupFromPlotSettings(rec.pairs, isModel ? { unitMm } : { paperSpace: true });
  if (!rec.x) return s;
  let o = null;
  try { o = JSON.parse(rec.x); } catch { return s; }
  if (!o || typeof o !== 'object') return s;
  const t = Array.isArray(o.t) ? o.t : [];
  return normalizePageSetup({ ...s, frame: !!o.f, titleBlock: !!o.b, fitPad: o.p, lineMm: o.w, transparency: !!o.a, pdfLayers: o.l !== 0, ...(o.d === 'svg' || o.d === 'system' ? { device: o.d } : {}), title: { project: t[0], drawing: t[1], author: t[2] } });
}
/**
 * Hiç ayarlanmamış sayfa ayarı mı: yazıcı adı boş (VoltCAD / ezdxf şablonu) ya da modelde AutoCAD'in 'none_device' varsayılanı.
 * Bunlar içe alınmaz: VoltCAD'in kendi varsayılanı geçerli kalır (dosyada kullanıcı seçimi yok).
 */
export function pageUnset(pairs, isModel) {
  const v = (c) => String(pairs.find((p) => p[0] === c)?.[1] ?? '').trim();
  return !v(2) || (isModel && /^none_device$/i.test(v(2)));
}

// ---------------------------------------------------------------- okuma (DXF ham metni)

/** text[from, to) içindeki `type` kayıtları: [[kod, değer], …] (0 çiftinden sonrası); metnin tamamı satırlara bölünmez */
function* recordsOf(text, type, from, to) {
  const pat = '\n' + type;
  for (let i = from; (i = text.indexOf(pat, i)) >= 0 && i < to;) {
    let e = i + pat.length;
    while (text[e] === ' ' || text[e] === '\r') e++;
    const at = i; i = e;
    if (text[e] !== '\n') continue;
    const ls = text.lastIndexOf('\n', at - 1) + 1;
    if (text.slice(ls, at).trim() !== '0') continue;
    const out = [];
    let pos = e + 1;
    while (pos < to) {
      let a = text.indexOf('\n', pos); if (a < 0) a = text.length;
      const c = parseInt(text.slice(pos, a), 10);
      if (!Number.isFinite(c) || c === 0) break;
      let b = text.indexOf('\n', a + 1); if (b < 0) b = text.length;
      let v = text.slice(a + 1, b); if (v.endsWith('\r')) v = v.slice(0, -1);
      out.push([c, v]);
      pos = b + 1;
    }
    i = Math.max(e, pos - 1); // sonraki kaydın "0" satırından önceki satır sonu
    yield out;
  }
}
/** Bölüm aralıkları: AD → [başlangıç, bitiş] */
function sectionSpans(text) {
  const out = new Map();
  const re = /(?:^|\n)[ \t]*0[ \t]*\r?\nSECTION[ \t]*\r?\n[ \t]*2[ \t]*\r?\n[ \t]*(TABLES|BLOCKS|OBJECTS)[ \t]*(?=\r?\n)/g;
  for (let m; (m = re.exec(text));) {
    const e = text.indexOf('\nENDSEC', re.lastIndex);
    const end = e < 0 ? text.length : e;
    if (!out.has(m[1])) out.set(m[1], [re.lastIndex, end]);
    re.lastIndex = end;
  }
  return out;
}
/** XDATA: uygulama adı (büyük harf) → öğeler */
function xdataOf(pairs) {
  const m = new Map(); let cur = null;
  for (const [c, v] of pairs) { if (c === 1001) { cur = []; m.set(v.trim().toUpperCase(), cur); } else if (cur && c >= 1000) cur.push([c, v]); }
  return m;
}
/** 'DesignCenter Data' öğelerinden blok birimi (yoksa null) */
export function designCenterUnits(items) {
  const i = (items || []).findIndex((x) => x[0] === 1000 && x[1].trim() === 'DesignCenter Data');
  if (i < 0) return null;
  const n = [];
  for (let k = i + 1; k < items.length && !(items[k][0] === 1002 && items[k][1].trim() === '}'); k++) if (items[k][0] === 1070) n.push(parseInt(items[k][1], 10));
  return n.length >= 2 && Number.isInteger(n[1]) ? n[1] : null;
}
const plotRecord = (pairs) => {
  const ps = [], lo = {};
  let sub = '';
  for (const [c, v] of pairs) {
    if (c === 100) { sub = v.trim(); continue; }
    if (c >= 1000) break;
    if (sub === 'AcDbPlotSettings') { if (!isPtr(c)) ps.push([c, STR_CODES.has(c) ? decodeU(v) : v]); } else if (sub === 'AcDbLayout' && c === 1 && lo.name == null) lo.name = v;
  }
  const x = (xdataOf(pairs).get('VOLTCAD') || []);
  const i = x.findIndex((p) => p[0] === 1000 && p[1] === PAGE_X);
  return { pairs: ps, x: i >= 0 ? x.slice(i + 1).filter((p) => p[0] === 1000).map((p) => p[1]).join('') : '', name: lo.name };
};
const isPtr = (c) => c >= 320 && c <= 369;

/**
 * DXF metninden blok özellikleri ve sayfa ayarları.
 * @returns {{blocks: Map<string, {units?, explodable?, scaleUniform?, description?}>, blockFlags: Map<string, number> (BLOCK 70), xrefPaths: Map<string, string> (dış referans yolu, BLOCK 1), layouts: Map<string, {pairs, x}>, pages: {name, pairs, x}[]}} anahtar: nameKey(ad)
 */
export function scanDxfTableProps(text) {
  const blocks = new Map(), layouts = new Map(), pages = [], blockFlags = new Map(), xrefPaths = new Map();
  const sp = sectionSpans(text);
  const at = (n) => { const k = nameKey(n); let o = blocks.get(k); if (!o) blocks.set(k, (o = {})); return o; };
  const T = sp.get('TABLES'), B = sp.get('BLOCKS'), O = sp.get('OBJECTS');
  if (T) for (const r of recordsOf(text, 'BLOCK_RECORD', T[0], T[1])) {
    const own = r.findIndex((p) => p[0] >= 1000), g = new Map();
    for (const [c, v] of own < 0 ? r : r.slice(0, own)) if (!g.has(c)) g.set(c, v);
    if (!g.has(2)) continue;
    const xd = xdataOf(r), o = at(g.get(2));
    const vx = xd.get('VOLTCAD') || [], i = vx.findIndex((p) => p[0] === 1000 && p[1] === BLOCK_X);
    const flags = i >= 0 ? vx.slice(i + 1, i + 3).map((p) => parseInt(p[1], 10)) : [];
    const u = parseInt(g.get(70), 10) || designCenterUnits(xd.get('ACAD')) || 0;
    if (u > 0 && u <= 24) o.units = u;
    if (g.has(280) ? parseInt(g.get(280), 10) === 0 : flags[0] === 0) o.explodable = false;
    if (g.has(281) ? parseInt(g.get(281), 10) === 1 : flags[1] === 1) o.scaleUniform = true;
    const ba = vx.find((p) => p[0] === 1000 && isBlockAnno(p[1]))?.[1];
    if (acadAnnoFlag(xd.get('ACADANNOTATIVE'))) o._acAnno = o.annotative = true;
    if (ba) { if (ba.endsWith('1')) o.annotative = true; else delete o.annotative; }
    const ds = vx.findIndex((p) => p[0] === 1000 && p[1] === DYN_STATE), dv = ds >= 0 ? vx.slice(ds + 1, ds + 4) : [];
    if (dv.length === 3 && dv[0][0] === 1000 && dv[1][0] === 1000) o._dynOf = { block: decodeU(dv[0][1]), state: decodeU(dv[1][1]), at: parseInt(dv[2][1], 10) || 0 };
  }
  if (B) for (const r of recordsOf(text, 'BLOCK', B[0], B[1])) {
    const nm = r.find((p) => p[0] === 2)?.[1], d = r.find((p) => p[0] === 4)?.[1];
    if (nm != null && !blockFlags.has(nameKey(nm))) blockFlags.set(nameKey(nm), parseInt(r.find((p) => p[0] === 70)?.[1], 10) || 0);
    if (nm != null && (blockFlags.get(nameKey(nm)) & 4)) { const p = r.find((q) => q[0] === 1)?.[1]; if (p?.trim()) xrefPaths.set(nameKey(nm), decodeU(p).trim()); }
    if (nm != null && d?.trim()) at(nm).description = decodeU(d).trim();
  }
  if (O) {
    for (const r of recordsOf(text, 'LAYOUT', O[0], O[1])) { const p = plotRecord(r); if (p.name != null && !layouts.has(nameKey(p.name))) layouts.set(nameKey(p.name), { pairs: p.pairs, x: p.x }); }
    for (const r of recordsOf(text, 'PLOTSETTINGS', O[0], O[1])) {
      const p = plotRecord(r), name = p.pairs.find((q) => q[0] === 1)?.[1];
      if (name?.trim()) pages.push({ name, pairs: p.pairs, x: p.x });
    }
  }
  return { blocks, blockFlags, xrefPaths, layouts, pages };
}
