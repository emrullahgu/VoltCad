// Ü3.6 — Geçerli özelliklerin (CLAYER, CECOLOR, CELTYPE, CELTSCALE, CELWEIGHT, TEXTSIZE) DXF gidiş-dönüşü. DOM yok. Ayrıntı: docs/features/ozellikler.md
//   yama    currentChanged(doc, ad, çiftler)   kaynağı yamalayan kayıt (dxf/patchwriter.js) yalnız değişen değeri yazar
//   okuma  dxfCurrentProps(tampon)   HEADER metninden (LibreDWG başlıkta bu değerleri vermiyor) → src/parsecore.js
//   yazma  celFinalize(w)            registerDxfFinalizer: başlık değerleri + kullanılmayan geçerli çizgi tipinin LTYPE kaydı
import { LW_TABLE } from '../geometry.js';
import { readDxfText } from '../dxfpass.js';
import { ltypeDxfRecord } from '../textltype.js';
import { currentVar, BYLAYER, BYBLOCK, CURRENT_DEFAULTS } from './common.js';
import { currentLayerOf, currentColorOf, layerNamed, textSizeOf } from './current.js';
import { nearestAci } from '../colors.js';
import { currentTextStyle } from '../text/curstyle.js';

/** İlk ENDSEC'e kadarki baytlar (başlık bölümü); en çok 4 MB */
function headerBytes(buf) {
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf), n = Math.min(u8.length, 4 * 1024 * 1024) - 5;
  for (let i = 0; i < n; i++) if (u8[i] === 69 && u8[i + 1] === 78 && u8[i + 2] === 68 && u8[i + 3] === 83 && u8[i + 4] === 69 && u8[i + 5] === 67) return u8.subarray(0, i);
  return u8.subarray(0, 0);
}

/** DXF tamponu → {CELTYPE?, CELTSCALE?, CELWEIGHT?} (doc.header alanları; geçersiz değer atlanır) */
export function dxfCurrentProps(buf) {
  const text = readDxfText(headerBytes(buf)) || '', out = {};
  for (const [name, code] of Object.entries(CODES)) {
    const v = parseVar(name, new RegExp(`\\$${name}[ \\t]*\\r?\\n[ \\t]*${code}[ \\t]*\\r?\\n([^\\r\\n]*)`).exec(text)?.[1]);
    if (v !== undefined) out[name] = v;
  }
  return out;
}
const CODES = { CLAYER: 8, CECOLOR: 62, CELTYPE: 6, CELTSCALE: 40, CELWEIGHT: 370, TEXTSTYLE: 7, TEXTSIZE: 40 }; // TEXTSTYLE: geçerli yazı stili
const unesc = (s) => s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (m, x) => String.fromCharCode(parseInt(x, 16)));
/** Başlık değeri (ham metin) → doğrulanmış değer | undefined */
function parseVar(name, raw) {
  const s = String(raw ?? '').trim(), n = Number(s);
  if (!s) return undefined;
  if (name === 'CLAYER' || name === 'TEXTSTYLE') return unesc(s);
  if (name === 'CELTYPE') return unesc(s).toUpperCase();
  if (name === 'CECOLOR') return Number.isInteger(n) && n >= 0 && n <= 256 ? n : undefined;
  if (name === 'CELTSCALE' || name === 'TEXTSIZE') return Number.isFinite(n) && n > 0 ? n : undefined;
  return [-1, -2, -3, ...LW_TABLE].includes(n) ? n : undefined;
}

/** DWG başlığı (dwg_free öncesi; CELWEIGHT libredwg'den okunamaz) → doc.header alanları */
export function dwgCurrentProps(lib, ptr, db) {
  const out = {}, val = (n) => { try { const r = lib.dwg_dynapi_header_value(ptr, n); return r?.success ? r.data : null; } catch { return null; } };
  const byHandle = (n, table) => {
    const p = val(n), h = p ? Number(lib.dwg_ref_get_absref(p)).toString(16).toUpperCase() : '';
    return h ? (table?.entries || []).find((x) => String(x.handle ?? '').toUpperCase().replace(/^0+/, '') === h)?.name : undefined;
  };
  const la = byHandle('CLAYER', db.tables?.LAYER), lt = byHandle('CELTYPE', db.tables?.LTYPE), s = Number(val('CELTSCALE')), c = val('CECOLOR');
  if (la) out.CLAYER = la;
  if (lt) out.CELTYPE = String(lt).toUpperCase();
  if (Number.isFinite(s) && s > 0) out.CELTSCALE = s;
  if (c && typeof c === 'object') {
    const rgb = Number(c.rgb) >>> 0, m = rgb >>> 24; // R2004+: C0 ByLayer, C1 ByBlock, C2 gerçek renk, C3 ACI; eski sürümde yalnız indeks
    const v = m === 0xc0 ? 256 : m === 0xc1 ? 0 : m === 0xc2 ? '#' + (rgb & 0xffffff).toString(16).padStart(6, '0') : m === 0xc3 ? rgb & 0xff : c.index;
    if (typeof v === 'string' || (Number.isInteger(v) && v >= 0 && v <= 256)) out.CECOLOR = v;
  }
  return out;
}

/** Başlık değişkenlerinin adları: yazıcıya (setHeader) ve yamaya bildirilir; asıl değerleri celFinalize yazar */
export const currentHeaderVars = () => [['$CLAYER', [[8, '0']]], ['$CECOLOR', [[62, '256']]], ['$CELTYPE', [[6, 'ByLayer']]], ['$CELTSCALE', [[40, '1.0']]], ['$CELWEIGHT', [[370, '-1']]], ['$TEXTSIZE', [[40, '2.5']]], ['$TEXTSTYLE', [[7, 'Standard']]]];
const colorAci = (c) => (typeof c === 'string' ? nearestAci(c) : c); // başlıkta yalnız ACI yazılır
/** Kaynak DXF'teki değer (pairs: [[kod, metin]]) belgedekinden farklı mı. Bu değişkenlerden değilse null */
export function currentChanged(doc, name, pairs) {
  const k = String(name).slice(1), code = CODES[k];
  if (!code) return null;
  const src = parseVar(k, (pairs || []).find((p) => +p[0] === code)?.[1]);
  if (k === 'CLAYER') { const now = currentLayerOf(doc), was = layerNamed(doc, src ?? '0'); return now == null ? was == null : now !== was; } // was null: kaynaktaki geçerli katman silinmiş
  if (k === 'CECOLOR') { const now = currentColorOf(doc); return now != null && colorAci(now) !== (src ?? 256); }
  if (k === 'TEXTSTYLE') return doc?.header?.TEXTSTYLE != null && currentTextStyle(doc).toUpperCase() !== (src ?? 'Standard').toUpperCase();
  if (k === 'TEXTSIZE') { const now = textSizeOf(doc); return now != null && now !== src; }
  const now = currentVar(doc, k), was = src ?? CURRENT_DEFAULTS[k];
  return typeof was === 'number' ? +now !== was : String(now).toUpperCase() !== was;
}

/** registerDxfFinalizer: varsayılandan farklı geçerli özellikler başlığa yazılır */
export function celFinalize(w) {
  const { doc, P } = w;
  const put = (name, code, v) => { const i = P.findIndex((p) => p[0] === 9 && p[1] === name); if (i >= 0 && P[i + 1]?.[0] === code) P[i + 1][1] = v; };
  const s = +currentVar(doc, 'CELTSCALE'), lw = +currentVar(doc, 'CELWEIGHT'), lt = String(currentVar(doc, 'CELTYPE')).toUpperCase();
  const la = currentLayerOf(doc), col = currentColorOf(doc);
  if (la != null) put('$CLAYER', 8, w.enc(la));
  if (col != null) put('$CECOLOR', 62, String(colorAci(col)));
  const th = textSizeOf(doc) ?? (doc._srcHdr?.TEXTSIZE > 0 ? doc._srcHdr.TEXTSIZE : null); // verilmemişse kaynaktaki değer kalır
  if (th) put('$TEXTSIZE', 40, w.num ? w.num(th) : String(th));
  if (s > 0 && s !== 1) put('$CELTSCALE', 40, String(s));
  if (lw !== -1) put('$CELWEIGHT', 370, String(lw));
  if (lt === BYLAYER) return;
  if (lt === BYBLOCK) { put('$CELTYPE', 6, 'ByBlock'); return; }
  if (lt === 'CONTINUOUS') { put('$CELTYPE', 6, 'Continuous'); return; }
  // başlık yalnız LTYPE tablosundaki bir ada başvurabilir; yazıcı tabloya yalnız çizimde kullanılan tipleri koyar
  const T = w.tableRange('LTYPE');
  let rec = null;
  for (let i = T.s + 1; i < T.e && !rec; i++) if (P[i][0] === 2 && P[i][1].toUpperCase() === w.enc(lt).toUpperCase()) rec = P[i][1];
  if (!rec) {
    const def = doc.ltypes?.get(lt);
    if (!def || def.elems?.some((e) => (e.flag | 0) & 6)) return; // gömülü yazı/şekil STYLE kaydı ister: kullanılmıyorsa ByLayer kalır
    w.addRecords('LTYPE', [ltypeDxfRecord(lt, def, { H: w.H, owner: T.h, num: w.num, enc: w.enc })]);
    rec = w.enc(lt);
  }
  put('$CELTYPE', 6, rec);
}
