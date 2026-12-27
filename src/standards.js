// CAD standartları denetimi (STANDARDS / CHECKSTANDARDS / LAYTRANS) — saf mantık, DOM yok.
//
// Kalıp: "denetle → raporla → onar" (ezdxf, src/ezdxf/audit.py, MIT lisansı — yalnız yaklaşım alındı, kod kopyalanmadı):
//   1) checkStandards(): çizimdeki katman / çizgi tipi / yazı stili / ölçü stili tanımlarını ve kullanımlarını standart
//      dosyasıyla karşılaştırır, her uyumsuzluk için bir "sorun" kaydı üretir (değiştirmez).
//   2) Kullanıcı sorunu düzeltir (önerilen ya da seçtiği standart nesneyle), yok sayar veya rapor alır (CSV / HTML).
//   3) fixProblems() + commitFix(): düzeltmeleri tek bir geri alınabilir adım olarak uygular (doc.commit + tablo kancaları).
//
// Standart dosyası (.vcstd, JSON) — alanlar AutoCAD adlarıyla (DXF grup kodları parantez içinde):
//   { "format": "voltcad-standards", "version": 1, "name": "...", "description": "...",
//     "layers":     [{ "name": "E-PRIZ", "color": 30 | "#ff7f00" (62 / 420), "linetype": "CONTINUOUS" (6),
//                      "lineweight": 0.25 | "default" (370, mm), "transparency": 0..90 (440, %), "description": "..." },
//                    { "name": "E-*", "wildcard": true }],          // joker: eşleşen her katman standarttır
//     "linetypes":  [{ "name": "DASHED", "pattern": [12.7, -6.35] (49), "description": "..." }],
//     "textStyles": [{ "name": "Standard", "font": "txt.shx" (3), "bigFont": "" (4), "widthFactor": 1 (41),
//                      "obliqueAngle": 0 (50, derece), "height": 0 (40, sabit yükseklik) }],
//     "dimStyles":  [{ "name": "ISO-25", "default": true, "DIMSCALE": 1, "DIMTXT": 2.5, "DIMASZ": 2.5, "DIMDEC": 2, ... }],
//     "layerMap":   [{ "from": "PRIZ*,*SOCKET*", "to": "E-PRIZ" }],   // LAYTRANS çeviri kuralları (WCMATCH jokerleri)
//     "linetypeMap": [...], "textStyleMap": [...], "dimStyleMap": [...],
//     "options": { "check": { "layers": true, "linetypes": true, "textStyles": true, "dimStyles": true } } }
import { ACI, rgbIntToHex } from './colors.js';
import { LW_TABLE, lwValue } from './geometry.js';
import { parseStyles, ltypeDef, withFont, DEFAULT_STYLE_FONT } from './textltype.js';
import { wcmatch } from './lisp.js';
import { DEFAULT_LTYPES } from './document.js';
import { SYMBOL_LAYERS } from './symbols.js';
import { LAYER_COLORS } from './palettes.js';
import { LINYE_LAYER } from './electrical.js';
import { LAYER as EARTH_LAYER, NOTE_LAYER } from './earthgrid.js';
import { TB_LAYER } from './titleblock.js';
import { t, tn, tOut, tnOut, tcOut, N_, numLocale, getOutLang } from './i18n.js';
import { csvRow, csvCellQ } from './csvout.js';
import { defaultStyle, normalizeStyle, dsState, findName, STANDARD } from './dimstyle.js';
import { forEachEntity, skipBlock } from './entitywalk.js';
import { putTable, putDimState, namesUsed } from './tablemerge.js';

export const FORMAT = 'voltcad-standards';
export const FILE_EXT = 'vcstd';
export const KINDS = ['layer', 'linetype', 'textstyle', 'dimstyle', 'dimension'];
const KIND_SRC = { layer: N_('Katman'), linetype: N_('Çizgi tipi'), textstyle: N_('Yazı stili'), dimstyle: N_('Ölçü stili'), dimension: N_('VoltCAD ölçüleri') };
export const KIND_LABEL = Object.fromEntries(Object.entries(KIND_SRC).map(([k, v]) => [k, t(v)]));
const kindOut = (k) => (KIND_SRC[k] ? tOut(KIND_SRC[k]) : k);
const CATEGORY = { layer: 'layers', linetype: 'linetypes', textstyle: 'textStyles', dimstyle: 'dimStyles', dimension: 'dimStyles' };
const MAP_KEY = { layer: 'layerMap', linetype: 'linetypeMap', textstyle: 'textStyleMap', dimstyle: 'dimStyleMap' };

/** Her zaman var olan (silinemeyen) adlar: ad denetiminden muaf, standartta tanımlıysa özellikleri denetlenir */
export const ALWAYS = {
  layer: new Set(['0', 'DEFPOINTS']),
  linetype: new Set(['BYLAYER', 'BYBLOCK', 'CONTINUOUS']),
  textstyle: new Set(['STANDARD']),
  dimstyle: new Set(['STANDARD']),
};

/** Ölçü stili değişkenleri (DIMSTYLE tablo kaydı; libredwg alan adları AutoCAD sistem değişkeni adlarıyla aynı) */
export const DIM_VARS = {
  DIMSCALE: t('Genel ölçek'), DIMTXT: t('Yazı yüksekliği'), DIMASZ: t('Ok boyu'), DIMEXO: t('Uzatma çizgisi kaçıklığı'), DIMEXE: t('Uzatma çizgisi taşması'),
  DIMGAP: t('Yazı boşluğu'), DIMDEC: t('Ondalık hane'), DIMADEC: t('Açısal ondalık hane'), DIMLFAC: t('Ölçek katsayısı'), DIMTSZ: t('Eğik çizgi boyu'),
};
const DIM_INT = new Set(['DIMDEC', 'DIMADEC']);

// ---------------------------------------------------------------- yardımcılar
const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O', Â: 'A', Î: 'I', Û: 'U' };
/** Ad kimliği (AutoCAD: büyük/küçük harf duyarsız) */
export const key = (s) => String(s ?? '').toUpperCase();
/** Türkçe harfleri ASCII karşılığına indirger: joker eşleme ve benzerlik için ("REVİZYON" ≈ "REVIZYON") */
export const fold = (s) => String(s ?? '').toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖÂÎÛ]/g, (c) => FOLD[c]);
/** AutoCAD WCMATCH (*, ?, #, @, ., [...], [~...], ~, `, virgülle seçenekler) — Türkçe harf ve büyük/küçük harf duyarsız */
export const wild = (name, pattern) => { try { return wcmatch(fold(name), fold(pattern), true); } catch { return false; } };
const isPattern = (s) => /[*?[]/.test(String(s));
const near = (a, b, tol = 1e-6) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const clone = (o) => (o == null ? o : structuredClone(o));
const hexNorm = (h) => { const x = String(h || '').toLowerCase(); return x === '#000000' ? '#ffffff' : x; };
const ltNorm = (s) => { const u = key(s); return u === '' ? 'CONTINUOUS' : u; };
/** Yazı tipi dosyası karşılaştırması: klasör atılır, uzantısız ad .shx sayılır */
export const fontNorm = (f) => { const b = String(f || '').trim().toLowerCase().split(/[\\/]/).pop(); return !b ? '' : /\.[a-z0-9]+$/.test(b) ? b : b + '.shx'; };
const R2D = 180 / Math.PI, D2R = Math.PI / 180;

/** Levenshtein uzaklığından benzerlik (0…1), Türkçe harf ve büyük/küçük harf duyarsız */
export function similarity(a, b) { return simFolded(fold(a), fold(b), 0); }

let ROW_A = new Int32Array(64), ROW_B = new Int32Array(64);
/**
 * Katlanmış (fold) iki ad için benzerlik; minScore altında kalacağı kesinleşince 0 döner (erken çıkış):
 *   uzaklık ≥ |n − m| olduğundan uzunluk oranı yetmiyorsa hiç hesaplanmaz; satır en küçüğü sınırı aşınca durulur.
 */
function simFolded(s, t, minScore = 0) {
  if (s === t) return 1;
  const n = s.length, m = t.length;
  if (!n || !m) return 0;
  const mx = Math.max(n, m);
  const lim = Math.floor(mx * (1 - minScore) + 1e-9); // izin verilen en büyük uzaklık
  if (Math.abs(n - m) > lim) return 0;
  if (ROW_A.length <= m) { ROW_A = new Int32Array(m + 1); ROW_B = new Int32Array(m + 1); }
  let prev = ROW_A, cur = ROW_B;
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let rowMin = i;
    const c = s.charCodeAt(i - 1);
    for (let j = 1; j <= m; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (c === t.charCodeAt(j - 1) ? 0 : 1));
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > lim) return 0;
    const x = prev; prev = cur; cur = x;
  }
  const sc = 1 - prev[m] / mx;
  return sc >= minScore ? sc : 0;
}

/** Renk girdisi → {hex, aci?}; ACI 1–255 tamsayı, "#rrggbb" gerçek renk veya {r,g,b} */
export function parseColor(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' || /^\d+$/.test(String(v).trim())) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 255) throw new Error(t('Geçersiz ACI renk numarası: {v} (1–255 olmalı)', { v }));
    return { hex: ACI[n].toLowerCase(), aci: n };
  }
  if (typeof v === 'object' && [v.r, v.g, v.b].every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return { hex: '#' + [v.r, v.g, v.b].map((x) => x.toString(16).padStart(2, '0')).join('') };
  const s = String(v).trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return { hex: s };
  if (/^#[0-9a-f]{3}$/.test(s)) return { hex: '#' + [...s.slice(1)].map((c) => c + c).join('') };
  throw new Error(t('Geçersiz renk: {v} (ACI numarası veya #rrggbb)', { v: JSON.stringify(v) }));
}
/** Hex rengin tam karşılığı olan ACI numarası (yoksa 0) — 7 beyaz/siyah: '#000000' de 7 sayılır */
export const aciOf = (hex) => { const h = hexNorm(hex); const i = ACI.findIndex((x, k) => k > 0 && x.toLowerCase() === h); return i > 0 ? i : 0; };
export const colorText = (c) => { if (c == null) return '—'; const n = c.aci || aciOf(c.hex); return n ? `ACI ${n}` : c.hex; };
/** Katman rengi (hex) → gösterim */
export const layerColorText = (hex) => colorText({ hex: hexNorm(hex) });

/** Çizgi kalınlığı girdisi (mm; "default"/"Varsayılan"/-3 → null) → yüzde-mm tamsayısı (DXF 370) */
export function parseLineweight(v) {
  if (v === undefined) return undefined;
  if (v === null || v === -3 || /^(default|varsay[ıi]lan|bylayer)$/i.test(String(v).trim())) return null;
  const mm = typeof v === 'string' ? Number(v.replace(',', '.')) : Number(v);
  if (!Number.isFinite(mm) || mm < 0) throw new Error(t('Geçersiz çizgi kalınlığı: {v}', { v }));
  // 2,11 mm'den büyük değerler yüzde-mm (DXF 370) kabul edilir: 25 → 0,25 mm
  const hund = Math.round(mm > 2.11 ? mm : mm * 100);
  if (!LW_TABLE.includes(hund)) throw new Error(t('Standart dışı çizgi kalınlığı: {v} (geçerli: {values} mm)', { v, values: LW_TABLE.map((x) => (x / 100).toFixed(2)).join(', ') }));
  return hund;
}
export const lwText = (lw) => (lw == null ? t('Varsayılan') : `${(lw / 100).toLocaleString(numLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} mm`);

// ---------------------------------------------------------------- standart dosyası
function normMap(list, what) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new Error(t('{what} bir liste olmalı', { what }));
  return list.map((r, i) => {
    if (!r || typeof r.from !== 'string' || typeof r.to !== 'string' || !r.from.trim() || !r.to.trim()) throw new Error(t('{what}[{i}]: "from" ve "to" metin olmalı', { what, i }));
    return { from: r.from.trim(), to: r.to.trim() };
  });
}
function normList(list, what, fn) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw new Error(t('{what} bir liste olmalı', { what }));
  const seen = new Set();
  return list.map((x, i) => {
    if (!x || typeof x.name !== 'string' || !x.name.trim()) throw new Error(t('{what}[{i}]: ad ("name") eksik', { what, i }));
    const n = x.name.trim();
    if (seen.has(key(n))) throw new Error(t('{what}: "{name}" iki kez tanımlı', { what, name: n }));
    seen.add(key(n));
    try { return fn({ ...x, name: n }); } catch (err) { throw new Error(`${what} "${n}": ${err.message}`); }
  });
}
const optNum = (v, what, { min = -Infinity, max = Infinity, int = false } = {}) => {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (int && !Number.isInteger(n))) throw new Error(t('geçersiz {what}: {v}', { what, v }));
  return n;
};

/**
 * Standart nesnesini doğrular ve iç biçime çevirir (girdi: JSON metni veya nesne). Hatalı dosyada açıklamalı Error fırlatır.
 * İç biçim: layers[].color {hex, aci?}, lineweight yüzde-mm | null, textStyles[].obliqueAngle derece.
 */
export function parseStandard(input, fallbackName = 'Standart') {
  let o = input;
  if (typeof input === 'string') {
    try { o = JSON.parse(input.replace(/^﻿/, '')); } catch (err) { throw new Error(t('Standart dosyası JSON değil: {message}', { message: err.message })); }
  }
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error(t('Standart dosyası bir JSON nesnesi olmalı'));
  if (o.format != null && o.format !== FORMAT) throw new Error(t('Bilinmeyen biçim: {format} (beklenen {expected})', { format: o.format, expected: FORMAT }));
  if (o.version != null && !(Number(o.version) >= 1 && Number(o.version) < 2)) throw new Error(t('Desteklenmeyen sürüm: {version}', { version: o.version }));
  const std = {
    format: FORMAT, version: 1,
    name: String(o.name || fallbackName).slice(0, 200), description: String(o.description || '').slice(0, 2000),
    layers: normList(o.layers, 'layers', (x) => {
      const d = { name: x.name };
      if (x.wildcard === true || isPattern(x.name)) d.wildcard = true;
      const c = parseColor(x.color); if (c) d.color = c;
      if (x.linetype != null && x.linetype !== '') d.linetype = ltNorm(x.linetype);
      const lw = parseLineweight(x.lineweight); if (lw !== undefined) d.lineweight = lw;
      const tr = optNum(x.transparency, t('saydamlık'), { min: 0, max: 90 }); if (tr !== undefined) d.transparency = tr;
      if (x.description) d.description = String(x.description);
      return d;
    }),
    linetypes: normList(o.linetypes, 'linetypes', (x) => {
      const d = { name: x.name };
      if (x.pattern != null) {
        if (!Array.isArray(x.pattern) || !x.pattern.length || x.pattern.some((v) => !Number.isFinite(Number(v)))) throw new Error(t('desen ("pattern") sayı listesi olmalı'));
        d.pattern = x.pattern.map(Number);
      }
      if (x.description) d.description = String(x.description);
      return d;
    }),
    textStyles: normList(o.textStyles, 'textStyles', (x) => {
      const d = { name: x.name };
      if (x.font != null) d.font = String(x.font);
      if (x.bigFont != null) d.bigFont = String(x.bigFont);
      const wf = optNum(x.widthFactor, t('genişlik katsayısı'), { min: 0.01, max: 100 }); if (wf !== undefined) d.widthFactor = wf;
      const ob = optNum(x.obliqueAngle, t('eğiklik açısı'), { min: -85, max: 85 }); if (ob !== undefined) d.obliqueAngle = ob;
      const hh = optNum(x.height, t('sabit yükseklik'), { min: 0 }); if (hh !== undefined) d.height = hh;
      return d;
    }),
    dimStyles: normList(o.dimStyles, 'dimStyles', (x) => {
      const d = { name: x.name };
      if (x.default === true) d.default = true;
      for (const v of Object.keys(DIM_VARS)) {
        const n = optNum(x[v], v, { min: 0, int: DIM_INT.has(v), max: DIM_INT.has(v) ? 8 : Infinity });
        if (n !== undefined) d[v] = n;
      }
      return d;
    }),
    layerMap: normMap(o.layerMap, 'layerMap'), linetypeMap: normMap(o.linetypeMap, 'linetypeMap'),
    textStyleMap: normMap(o.textStyleMap, 'textStyleMap'), dimStyleMap: normMap(o.dimStyleMap, 'dimStyleMap'),
    options: { check: {} },
  };
  const ch = o.options?.check;
  if (ch && typeof ch === 'object') for (const k of ['layers', 'linetypes', 'textStyles', 'dimStyles']) if (typeof ch[k] === 'boolean') std.options.check[k] = ch[k];
  return std;
}

/** İç biçim → .vcstd JSON metni (insan okunur; renk ACI varsa numara, yoksa #rrggbb; kalınlık mm) */
export function serializeStandard(std) {
  const o = {
    format: FORMAT, version: 1, name: std.name, description: std.description || undefined,
    layers: std.layers.map((d) => ({
      name: d.name, wildcard: d.wildcard || undefined, color: d.color ? d.color.aci ?? d.color.hex : undefined, linetype: d.linetype,
      lineweight: d.lineweight === undefined ? undefined : d.lineweight === null ? 'default' : d.lineweight / 100, transparency: d.transparency, description: d.description,
    })),
    linetypes: std.linetypes.map((d) => ({ name: d.name, pattern: d.pattern, description: d.description })),
    textStyles: std.textStyles.map((d) => ({ ...d })),
    dimStyles: std.dimStyles.map((d) => ({ ...d })),
  };
  for (const k of ['layerMap', 'linetypeMap', 'textStyleMap', 'dimStyleMap']) if (std[k]?.length) o[k] = std[k];
  if (Object.keys(std.options?.check || {}).length) o.options = { check: std.options.check };
  return JSON.stringify(o, null, 2) + '\n';
}

/** Birden çok standart: listede önce gelen öncelikli (AutoCAD STANDARDS sırası); aynı adlı tanımlarda ilki geçerli */
export function mergeStandards(list) {
  const ok = (list || []).filter(Boolean);
  if (ok.length === 1) return ok[0];
  const out = parseStandard({ name: ok.map((s) => s.name).join(' + ') || 'Standart' });
  for (const cat of ['layers', 'linetypes', 'textStyles', 'dimStyles']) {
    const seen = new Set();
    for (const s of ok) for (const d of s[cat] || []) if (!seen.has(key(d.name))) { seen.add(key(d.name)); out[cat].push(d); }
  }
  for (const k of ['layerMap', 'linetypeMap', 'textStyleMap', 'dimStyleMap']) for (const s of ok) out[k].push(...(s[k] || []));
  // Kategori açık/kapalı: o kategoride söz sahibi olan (seçeneği açıkça veren ya da tanım listesi dolu olan) ilk standart karar verir.
  // Böylece tanımsız bir standardın (ör. yazı stili tanımlamayan yerleşik standart) "kapalı"sı, sonraki standardın tanımlarını susturmaz.
  for (const k of ['layers', 'linetypes', 'textStyles', 'dimStyles']) {
    const s = ok.find((x) => typeof x.options?.check?.[k] === 'boolean' || (x[k] || []).length > 0);
    if (s) out.options.check[k] = s.options?.check?.[k] ?? true;
  }
  return out;
}

const dimRec = (src) => { const d = {}; for (const v of Object.keys(DIM_VARS)) { const n = Number(src?.[v]); if (src?.[v] != null && Number.isFinite(n)) d[v] = n; } return d; };

/**
 * DWG/DXF şablonundan standart (AutoCAD .dws karşılığı): parser.worker.js çıktısı (db.layers, db.ltypes, db.styles, db.dimstyles).
 * Dış referans katmanları ("|" içeren) alınmaz.
 */
export function standardFromDb(db, name = t('Şablon')) {
  const layers = [], seen = new Set();
  for (const l of db?.layers || []) {
    if (!l?.name || String(l.name).includes('|') || seen.has(key(l.name))) continue;
    seen.add(key(l.name));
    // doc.load ile aynı kural: ACI (kapalı katmanda negatif) öncelikli, ACI yoksa gerçek renk (420)
    const ci = Math.abs(l.colorIndex | 0);
    const color = ci >= 1 && ci <= 255 ? ci : l.color != null && l.color >= 0 ? rgbIntToHex(l.color) : 7;
    const lw = lwValue(l.lineweight);
    layers.push({ name: String(l.name), color, linetype: ltNorm(l.lineType), lineweight: lw == null ? 'default' : lw / 100 });
  }
  const linetypes = [];
  for (const lt of db?.ltypes || []) {
    if (!lt?.name || String(lt.name).includes('|')) continue;
    const u = key(lt.name);
    if (u === 'BYLAYER' || u === 'BYBLOCK') continue;
    const def = ltypeDef(lt);
    linetypes.push(def && u !== 'CONTINUOUS' ? { name: String(lt.name), pattern: def.pattern, description: lt.description || undefined } : { name: String(lt.name) });
  }
  const textStyles = [...parseStyles((db?.styles || []).filter((s) => s?.name && !String(s.name).includes('|') && !s.shape && !(s.standardFlag & 1))).values()]
    .map((s) => ({ name: s.name, font: s.font, bigFont: s.bigFont || '', widthFactor: s.widthFactor, obliqueAngle: +(s.obliqueAngle * R2D).toFixed(6), height: s.fixedHeight }));
  const dimStyles = (db?.dimstyles || []).filter((d) => d?.name && !String(d.name).includes('|')).map((d) => ({ name: String(d.name), ...dimRec(d) }));
  return parseStandard({ name, layers, linetypes, textStyles, dimStyles });
}

/** Geçerli çizimden standart oluşturur (AutoCAD'de çizimi .dws olarak kaydetmek) */
export function standardFromDoc(doc, name = t('Çizim standardı')) {
  const lt = scanUsage(doc).linetypes;
  const layers = [...doc.layers.values()].filter((L) => !String(L.name).includes('|')).map((L) => ({
    name: L.name, color: aciOf(L.color) || hexNorm(L.color),
    linetype: ltNorm(L.lt), lineweight: L.lw == null ? 'default' : L.lw / 100, ...(L.transparency ? { transparency: L.transparency } : {}),
  }));
  const linetypes = [{ name: 'CONTINUOUS' }];
  for (const u of lt.keys()) if (!ALWAYS.linetype.has(u) && !u.includes('|')) { const d = doc.ltypes.get(u); linetypes.push(d ? { name: d.name || u, pattern: d.pattern } : { name: u }); }
  const textStyles = [...doc.textStyles.values()].filter((s) => !String(s.name).includes('|')).map((s) => ({ name: s.name, font: s.font, bigFont: s.bigFont || '', widthFactor: s.widthFactor, obliqueAngle: +((s.obliqueAngle || 0) * R2D).toFixed(6), height: s.fixedHeight || 0 }));
  const dimStyles = [...getDimStyleTable(doc).values()].map((d) => ({ name: d.name, ...dimRec(d) }));
  return parseStandard({ name, layers, linetypes, textStyles, dimStyles });
}

/** WCMATCH: sözcük adın tamamı ya da ayraçla (WCMATCH "." = harf/rakam dışı karakter) ayrılmış bir parçası — "E-LIGHT", "LIGHT_1" evet, "SKYLIGHT" hayır */
export const tok = (...words) => words.flatMap((w) => [w, `${w}.*`, `*.${w}`, `*.${w}.*`]).join(',');

/** Yerleşik VoltCAD elektrik standardı:uygulamanın kendi oluşturduğu E-… katmanları ve renkleri (symbols.js, palettes.js …) */
export function builtinStandard() {
  const L = (name, color, description) => ({ name, color, linetype: 'CONTINUOUS', description });
  const cat = Object.entries(SYMBOL_LAYERS).reduce((m, [c, n]) => { (m[n] = m[n] || []).push(c); return m; }, {});
  const desc = { priz: tOut('Prizler'), anahtar: tOut('Anahtarlar'), aydinlatma: tOut('Aydınlatma'), pano: tOut('Panolar'), zayif: tOut('Zayıf akım'), tek_hat: tOut('Tek hat şeması'), topraklama: tOut('Topraklama') };
  const layers = Object.entries(cat).map(([n, cs]) => L(n, LAYER_COLORS[n] || '#ffffff', tOut('{list} sembolleri', { list: cs.map((c) => desc[c] || c).join(', ') })));
  const extra = [
    [LINYE_LAYER, LAYER_COLORS[LINYE_LAYER] || '#ff5050', tOut('Linye güzergâhları')], [NOTE_LAYER, '#00ff7f', tOut('Hesap notları')],
    ['E-KABLO-ETIKET', '#00ffff', tOut('Güzergâh / kablo etiketleri')], ['E-METRAJ', '#00ffff', tOut('Metraj tablosu')], ['E-CETVEL', '#00ffff', tOut('Pano cetveli')],
    ['E-KOLON', '#ffbf00', tOut('Kolon şeması')], ['E-AYD-HESAP', '#ffaa00', tOut('Aydınlatma hesabı (fotometri)')], [EARTH_LAYER, '#00ff00', tOut('Topraklama ızgarası')],
    [TB_LAYER, '#ffffff', tOut('Pafta çerçevesi / antet')], ['REVİZYON', '#ff0000', tOut('Revizyon işaretlemeleri')], ['ALTLIK', '#808080', tOut('Raster altlık')],
  ];
  for (const [n, c, d] of extra) if (!layers.some((x) => key(x.name) === key(n))) layers.push(L(n, c, d));
  return parseStandard({
    name: t('VoltCAD elektrik standardı'), description: tOut('VoltCAD sembol, linye, hesap ve pafta katmanları (uygulamanın kendi katman adları ve renkleri).'),
    layers,
    linetypes: [{ name: 'CONTINUOUS' }, ...Object.keys(DEFAULT_LTYPES).map((n) => ({ name: n }))],
    // Kısa / genel sözcükler yalnız ayrı sözcük olarak eşleşir (tok): BACKGROUND, EARTHWORK, SKYLIGHT, METADATA, PANORAMA eşleşmez.
    // Uzun, yalnız elektrikte geçen Türkçe sözcükler (AYDINLATMA, TOPRAKLAMA, ZAYIF, LINYE, REVIZYON) alt dize olarak kalır.
    layerMap: [
      { from: tok('PRIZ', 'PRIZLER', 'SOCKET', 'SOCKETS', 'OUTLET', 'OUTLETS', 'RECEPTACLE', 'RECEPTACLES'), to: 'E-PRIZ' },
      { from: '*AYDINLATMA*,' + tok('LIGHT', 'LIGHTS', 'LIGHTING', 'ARMATUR', 'LAMBA', 'ANAHTAR', 'SWITCH', 'SWITCHES'), to: 'E-AYDINLATMA' },
      { from: tok('PANO', 'PANOLAR', 'SWITCHBOARD', 'DIST.BOARD', 'DISTRIBUTION.BOARD'), to: 'E-PANO' },
      { from: '*ZAYIF*,' + tok('DATA', 'TELEFON', 'CCTV', 'ALARM', 'YANGIN.ALARM'), to: 'E-ZAYIF-AKIM' },
      { from: '*TOPRAKLAMA*,' + tok('TOPRAK', 'EARTH', 'EARTHING', 'GROUND', 'GROUNDING', 'PARAFUDR'), to: 'E-TOPRAKLAMA' },
      { from: '*LINYE*,' + tok('CIRCUIT', 'CIRCUITS'), to: LINYE_LAYER },
      { from: tok('TEK.HAT', 'TEKHAT', 'SINGLE.LINE', 'SINGLELINE'), to: 'E-TEK-HAT' },
      { from: '*REVIZYON*,' + tok('REVISION', 'REVISIONS', 'MARKUP'), to: 'REVİZYON' },
    ],
    // Yazı / ölçü stili tanımı yok: bu kategoriler kendiliğinden denetlenmez (enabled), birleşimde başka standardı susturmaz
    options: { check: { layers: true, linetypes: true } },
  });
}

// ---------------------------------------------------------------- ölçü stili tablosu (belge başına)
const DIM_TABLES = new WeakMap();
/** DWG/DXF'ten okunan DIMSTYLE kayıtlarını belgeye bağlar (registerLoadHook); boş liste tabloyu temizler */
export function setDimStyleTable(doc, entries) {
  const m = new Map();
  for (const d of entries || []) if (d?.name && !String(d.name).includes('|')) m.set(key(d.name), { name: String(d.name), ...dimRec(d) });
  DIM_TABLES.set(doc, m);
  return m;
}
/** Çizimin ölçü stilleri: ad → DIM… değerleri. Dosyaya yazılan tablo doc._dimStyles'tır (src/dimstyle.js); o kurulmadıysa dosyadan okunan kayıtlar */
export function getDimStyleTable(doc) {
  let raw = DIM_TABLES.get(doc);
  if (!raw) { raw = new Map(); DIM_TABLES.set(doc, raw); }
  if (!doc._dimStyles) return raw;
  const m = new Map(), auto = JSON.stringify(defaultStyle());
  for (const [n, s] of Object.entries(doc._dimStyles.tbl || {})) {
    const own = n === STANDARD && JSON.stringify(normalizeStyle(s, n)) === auto ? raw.get(key(n)) : { name: n, ...dimRec(s) }; // otomatik Standard yazılmaz: dosyadaki kayıt geçerlidir
    if (own) m.set(key(n), own);
  }
  return m;
}
/** Düzeltilecek stil tablosunun kopyası (doc._dimStyles biçimi) */
function dimStateOf(doc) {
  if (doc._dimStyles) return dsState({ _dimStyles: clone(doc._dimStyles) });
  const s = dsState({});
  for (const r of getDimStyleTable(doc).values()) if (key(r.name) !== key(STANDARD)) s.tbl[r.name] = normalizeStyle(r, r.name);
  return s;
}

// ---------------------------------------------------------------- kullanım taraması
export { forEachEntity };
const TEXTY = new Set(['TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB']);
const textObj = (e) => ((e.type === 'ATTDEF' || e.type === 'ATTRIB') && e.text && typeof e.text === 'object' ? e.text : e);
/** Ad → {name, count} haritaları: katmanlar, çizgi tipleri (katman + nesne), yazı stilleri, ölçü stilleri (VoltCAD dışı ölçüler) */
export function scanUsage(doc) {
  const add = (m, n) => { const k = key(n); const r = m.get(k); if (r) r.count++; else m.set(k, { name: String(n), count: 1 }); };
  const layers = new Map(), linetypes = new Map(), textStyles = new Map(), dimStyles = new Map();
  const native = [];
  for (const L of doc.layers.values()) { const u = ltNorm(L.lt); if (u !== 'CONTINUOUS') add(linetypes, L.lt); }
  forEachEntity(doc, (e, w) => {
    add(layers, e.layer || '0');
    const lt = key(e.lineType);
    if (lt && lt !== 'BYLAYER' && lt !== 'BYBLOCK' && lt !== 'CONTINUOUS') add(linetypes, e.lineType);
    if (TEXTY.has(e.type)) { const t = textObj(e); if (t.styleName) add(textStyles, t.styleName); }
    if (e.type === 'DIMENSION') {
      if (e._native) { if (w.id != null) native.push(w.id); } else if (e.styleName) add(dimStyles, e.styleName);
    }
  });
  return { layers, linetypes, textStyles, dimStyles, native };
}

// ---------------------------------------------------------------- denetim
const enabled = (std, cat) => std.options?.check?.[cat] ?? (std[cat] || []).length > 0;

/** Ad için standart tanımı: önce tam ad (büyük/küçük harf duyarsız), sonra sıradaki ilk joker */
export function findDef(std, kind, name) {
  const list = std[CATEGORY[kind]] || [];
  const u = key(name);
  return list.find((d) => !d.wildcard && key(d.name) === u) || list.find((d) => d.wildcard && wild(name, d.name)) || null;
}
/** Aday listesinin (açılır liste) en fazla uzunluğu: önerilen + benzerler önce, kalan yer standart adlarıyla dolar */
export const MAX_CANDIDATES = 60;
const CAND_CACHE = new Map(); // standart imzası → Map(ad → sonuç); son 8 imza tutulur
/** Tür için hazırlık (checkStandards çağrısı başına bir kez): katlanmış adlar + önbellek. İmza aynı kaldıkça önbellek çağrılar arasında yaşar. */
export function candidatePrep(std, kind) {
  const list = (std[CATEGORY[kind]] || []).filter((d) => !d.wildcard);
  const rules = std[MAP_KEY[kind]] || [];
  const sig = `${kind}\u0001${list.map((d) => d.name).join('\u0002')}\u0001${rules.map((r) => `${r.from}\u0003${r.to}`).join('\u0002')}`;
  let memo = CAND_CACHE.get(sig);
  if (!memo) {
    memo = new Map();
    CAND_CACHE.set(sig, memo);
    if (CAND_CACHE.size > 8) CAND_CACHE.delete(CAND_CACHE.keys().next().value);
  }
  return { list, rules, folded: list.map((d) => fold(d.name)), memo };
}
/**
 * Önerilen hedef ve aday listesi: çeviri kuralı > Türkçe harf farkı > benzerlik (≥ 0,5).
 * "*" ile başlayan adlar (AutoCAD'in gizli sistem katmanları, ör. *ADSK_SYSTEM_LIGHTS) için öneri yapılmaz, yalnız aday listelenir.
 */
export function candidatesFor(std, kind, name, prep = candidatePrep(std, kind)) {
  const hit = prep.memo.get(name);
  if (hit) return { ...hit, candidates: hit.candidates.slice() };
  const { list, rules, folded } = prep;
  const system = String(name).startsWith('*');
  const rule = system ? null : rules.find((r) => wild(name, r.from));
  const ruleTarget = rule && list.find((d) => key(d.name) === key(rule.to));
  const f = fold(name);
  const scored = [];
  for (let i = 0; i < list.length; i++) { const sc = simFolded(f, folded[i], 0.5); if (sc >= 0.5) scored.push({ name: list[i].name, score: sc }); }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'tr'));
  let recommended = null, reason = '';
  if (ruleTarget) { recommended = ruleTarget.name; reason = t('çeviri kuralı "{from}"', { from: rule.from }); }
  else if (rule && !ruleTarget) { recommended = rule.to; reason = t('çeviri kuralı "{from}" (hedef standartta tanımsız)', { from: rule.from }); }
  else if (!system && scored[0]?.score === 1) { recommended = scored[0].name; reason = t('Türkçe harf / yazım farkı'); }
  const names = new Set(recommended ? [recommended] : []);
  for (const x of scored) { if (names.size >= MAX_CANDIDATES) break; names.add(x.name); }
  for (const d of list) { if (names.size >= MAX_CANDIDATES) break; names.add(d.name); }
  const res = { recommended, reason, candidates: [...names], best: scored[0] || null };
  if (prep.memo.size > 20000) prep.memo.clear();
  prep.memo.set(name, res);
  return { ...res, candidates: res.candidates.slice() };
}

const diff = (prop, label, actual, expected, text = (v) => String(v ?? '—')) => ({ prop, label, actual, expected, actualText: text(actual), expectedText: text(expected) });

/** Renk eşitliği: kanal başına ≤ 2 fark yuvarlama sayılır (ör. VoltCAD'in #ff7f00'ı ile ACI 30 = #ff8000) */
export function sameColor(a, b) {
  const x = hexNorm(a), y = hexNorm(b);
  if (x === y) return true;
  if (!/^#[0-9a-f]{6}$/.test(x) || !/^#[0-9a-f]{6}$/.test(y)) return false;
  for (let i = 1; i < 7; i += 2) if (Math.abs(parseInt(x.slice(i, i + 2), 16) - parseInt(y.slice(i, i + 2), 16)) > 2) return false;
  return true;
}
function layerDiffs(L, d) {
  const out = [];
  if (d.color && !sameColor(L.color, d.color.hex)) out.push({ ...diff('color', t('Renk'), hexNorm(L.color), d.color.hex), actualText: layerColorText(L.color), expectedText: colorText(d.color) });
  if (d.linetype && ltNorm(L.lt) !== d.linetype) out.push(diff('linetype', t('Çizgi tipi'), ltNorm(L.lt), d.linetype));
  if (d.lineweight !== undefined && (L.lw ?? null) !== d.lineweight) out.push(diff('lineweight', t('Çizgi kalınlığı'), L.lw ?? null, d.lineweight, lwText));
  // Saydamlık DWG'den okunamaz: katmanda değer yoksa (undefined) bilinmiyor sayılır, denetlenmez.
  if (d.transparency !== undefined && typeof L.transparency === 'number' && L.transparency !== d.transparency) out.push(diff('transparency', t('Saydamlık'), L.transparency || 0, d.transparency, (v) => `%${v}`));
  return out;
}
function ltDiffs(def, d) {
  if (!d.pattern || !def?.pattern) return [];
  const same = def.pattern.length === d.pattern.length && def.pattern.every((v, i) => near(v, d.pattern[i]));
  return same ? [] : [diff('pattern', 'Desen', def.pattern, d.pattern, (p) => (p || []).map((v) => +(+v).toFixed(4)).join(', '))];
}
function styleDiffs(s, d) {
  const out = [];
  if (d.font != null && fontNorm(s.font) !== fontNorm(d.font)) out.push(diff('font', t('Yazı tipi'), s.font || '', d.font));
  if (d.bigFont != null && fontNorm(s.bigFont) !== fontNorm(d.bigFont)) out.push(diff('bigFont', t('Büyük yazı tipi'), s.bigFont || '', d.bigFont));
  if (d.widthFactor != null && !near(s.widthFactor || 1, d.widthFactor)) out.push(diff('widthFactor', t('Genişlik katsayısı'), s.widthFactor || 1, d.widthFactor));
  if (d.obliqueAngle != null && !near((s.obliqueAngle || 0) * R2D, d.obliqueAngle, 1e-4)) out.push(diff('obliqueAngle', t('Eğiklik açısı'), +((s.obliqueAngle || 0) * R2D).toFixed(4), d.obliqueAngle, (v) => `${v}°`));
  if (d.height != null && !near(s.fixedHeight || 0, d.height)) out.push(diff('height', t('Sabit yükseklik'), s.fixedHeight || 0, d.height));
  return out;
}
function dimTableDiffs(r, d) {
  const out = [];
  for (const v of Object.keys(DIM_VARS)) if (d[v] !== undefined && r[v] !== undefined && !near(r[v], d[v])) out.push(diff(v, `${v} (${DIM_VARS[v]})`, r[v], d[v]));
  return out;
}
/** VoltCAD'in kendi ölçüleri (DIMENSION _native): ölçü başına özellikler, standardın varsayılan ölçü stiliyle (DIMSCALE çarpanlı) */
export function nativeDimDiffs(e, d) {
  const sc = d.DIMSCALE > 0 ? d.DIMSCALE : 1;
  const txt = e._dimTxt || 2.5;
  const cur = { DIMTXT: txt, DIMASZ: e._dimAsz || txt, DIMEXO: e._dimExo ?? txt * 0.25, DIMEXE: e._dimExe ?? txt * 0.5, DIMDEC: e._prec ?? 2, DIMADEC: e._aprec ?? 0, DIMLFAC: e._lfac || 1 };
  const exp = {};
  for (const v of ['DIMTXT', 'DIMASZ', 'DIMEXO', 'DIMEXE']) if (d[v] !== undefined) exp[v] = d[v] * sc;
  for (const v of ['DIMDEC', 'DIMADEC', 'DIMLFAC']) if (d[v] !== undefined) exp[v] = d[v];
  return Object.keys(exp).filter((v) => !near(cur[v], exp[v])).map((v) => diff(v, `${v} (${DIM_VARS[v]})`, +(+cur[v]).toFixed(6), +(+exp[v]).toFixed(6)));
}
export const defaultDimStyle = (std) => std.dimStyles.find((d) => d.default) || std.dimStyles.find((d) => key(d.name) === 'STANDARD') || std.dimStyles[0] || null;

/** Sorun anahtarı (yok sayma listesi için kalıcı kimlik); özellik sorununa istenen değerler eklenir: standart değişince yok sayma geçmez */
export const problemKey = (kind, code, name) => `${kind}|${code}|${key(name)}`;

/**
 * Çizimi standarda göre denetler. Belge değişmez.
 * @param {object} opts {ignored: Iterable<string>} — yok sayılan sorun anahtarları (sonuçta ignored:true işaretlenir)
 * @returns {{problems: object[], stats: object, standard: string}}
 *   sorun: {key, kind, code:'name'|'props', name, count, def?, diffs:[{prop,label,actualText,expectedText}], recommended, reason, candidates, ignored, text}
 */
export function checkStandards(doc, std, opts = {}) {
  const ignored = new Set(opts.ignored || []);
  const use = scanUsage(doc);
  const problems = [];
  const stats = {};
  const preps = {};
  const push = (p) => { p.key = problemKey(p.kind, p.code, p.name) + (p.code === 'props' ? '|' + p.diffs.map((d) => `${d.prop}=${JSON.stringify(d.expected)}`).join(';') : ''); p.ignored = ignored.has(p.key); p.text = problemText(p); problems.push(p); };
  const checkName = (kind, name, count, propsFn) => {
    const def = findDef(std, kind, name);
    const st = stats[kind];
    st.checked++;
    if (!def) {
      if (ALWAYS[kind]?.has(key(name))) { st.ok++; return; }
      const c = candidatesFor(std, kind, name, preps[kind] || (preps[kind] = candidatePrep(std, kind)));
      push({ kind, code: 'name', name, count, diffs: [], recommended: c.recommended, reason: c.reason, candidates: c.candidates });
      return;
    }
    const diffs = propsFn ? propsFn(def) : [];
    if (diffs.length) push({ kind, code: 'props', name, count, def: def.name, wildcard: !!def.wildcard, diffs, recommended: def.wildcard ? name : def.name, reason: t('standart özellikler'), candidates: [def.wildcard ? name : def.name] });
    else st.ok++;
  };
  if (enabled(std, 'layers')) {
    stats.layer = { checked: 0, ok: 0, skipped: 0 };
    for (const L of doc.layers.values()) {
      if (String(L.name).includes('|')) { stats.layer.skipped++; continue; } // dış referans katmanı (AutoCAD de denetlemez)
      checkName('layer', L.name, use.layers.get(key(L.name))?.count || 0, (d) => layerDiffs(L, d));
    }
  }
  if (enabled(std, 'linetypes')) {
    stats.linetype = { checked: 0, ok: 0, skipped: 0 };
    for (const [u, r] of use.linetypes) {
      if (u.includes('|')) { stats.linetype.skipped++; continue; }
      checkName('linetype', doc.ltypes.get(u)?.name || r.name, r.count, (d) => ltDiffs(doc.ltypes.get(u), d));
    }
  }
  if (enabled(std, 'textStyles')) {
    stats.textstyle = { checked: 0, ok: 0, skipped: 0 };
    const names = new Map();
    for (const [u, s] of doc.textStyles) names.set(u, s.name);
    for (const [u, r] of use.textStyles) if (!names.has(u)) names.set(u, r.name);
    for (const [u, n] of names) {
      if (u.includes('|')) { stats.textstyle.skipped++; continue; }
      const s = doc.textStyles.get(u);
      checkName('textstyle', n, use.textStyles.get(u)?.count || 0, (d) => (s ? styleDiffs(s, d) : []));
    }
  }
  if (enabled(std, 'dimStyles')) {
    stats.dimstyle = { checked: 0, ok: 0, skipped: 0 };
    const table = getDimStyleTable(doc);
    const names = new Map();
    for (const [u, r] of table) names.set(u, r.name);
    for (const [u, r] of use.dimStyles) if (!names.has(u)) names.set(u, r.name);
    for (const [u, n] of names) {
      if (u.includes('|')) { stats.dimstyle.skipped++; continue; }
      const r = table.get(u);
      checkName('dimstyle', n, use.dimStyles.get(u)?.count || 0, (d) => (r ? dimTableDiffs(r, d) : []));
    }
    const dd = defaultDimStyle(std);
    stats.dimension = { checked: use.native.length, ok: 0, skipped: 0 };
    if (dd) {
      const groups = new Map();
      for (const id of use.native) {
        const diffs = nativeDimDiffs(doc.items.get(id).e, dd);
        if (!diffs.length) { stats.dimension.ok++; continue; }
        const sig = diffs.map((x) => `${x.prop}=${x.actual}`).join(';');
        const g = groups.get(sig);
        if (g) { g.ids.push(id); g.count++; } else groups.set(sig, { kind: 'dimension', code: 'props', name: sig, count: 1, ids: [id], def: dd.name, diffs, recommended: dd.name, reason: t('varsayılan ölçü stili "{name}"', { name: dd.name }), candidates: [dd.name] });
      }
      for (const g of groups.values()) push(g);
    } else stats.dimension = { checked: 0, ok: 0, skipped: 0, unchecked: use.native.length }; // standartta ölçü stili yok: ölçüler denetlenmedi
  }
  return { problems, stats, standard: std.name };
}

/** Sorunun tek satırlık açıklaması (rapor ve liste için) */
export function problemText(p) {
  const what = KIND_LABEL[p.kind];
  const diffs = p.diffs.map((d) => `${d.label} ${d.actualText} ≠ ${d.expectedText}`).join('; ');
  if (p.kind === 'dimension') return tn('{n} VoltCAD ölçüsü "{style}" ölçü stiline uymuyor: {diffs}', p.count, { style: p.def, diffs });
  if (p.code === 'name') return p.recommended ? t('{what} "{name}" standartta yok — öneri: "{rec}" ({reason})', { what, name: p.name, rec: p.recommended, reason: p.reason }) : t('{what} "{name}" standartta yok', { what, name: p.name });
  return p.wildcard ? t('{what} "{name}" özellikleri standarda uymuyor (joker "{pattern}"): {diffs}', { what, name: p.name, pattern: p.def, diffs }) : t('{what} "{name}" özellikleri standarda uymuyor: {diffs}', { what, name: p.name, diffs });
}

// ---------------------------------------------------------------- düzeltme
function layerPropsFrom(def, L) {
  if (!def) return L;
  if (def.color) L.color = def.color.hex;
  if (def.linetype) L.lt = def.linetype === 'CONTINUOUS' ? '' : def.linetype;
  if (def.lineweight !== undefined) L.lw = def.lineweight;
  if (def.transparency !== undefined) L.transparency = def.transparency;
  return L;
}
function styleFrom(def, s = null) {
  let o = s ? { ...s } : { name: def.name, font: DEFAULT_STYLE_FONT, bigFont: '', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0, lastHeight: 2.5, generation: 0, shape: false, vertical: false };
  if (def.font != null) o = withFont(o, def.font); // eski TrueType aile adı (XDATA) yeni dosyaya taşınmaz
  if (def.bigFont != null) o.bigFont = def.bigFont;
  if (def.widthFactor != null) o.widthFactor = def.widthFactor;
  if (def.obliqueAngle != null) o.obliqueAngle = def.obliqueAngle * D2R;
  if (def.height != null) o.fixedHeight = def.height;
  return o;
}
/** Map'i aynı sırada, bir anahtarı yeni adla değiştirerek yeniden kurar (yerinde) */
function renameKey(map, oldK, newK, val) {
  const entries = [...map.entries()].map(([k, v]) => (k === oldK ? [newK, val] : [k, v]));
  map.clear(); for (const [k, v] of entries) map.set(k, v);
}
const findLayerKey = (layers, name, except = null) => { const u = key(name); for (const k of layers.keys()) if (k !== except && key(k) === u) return k; return null; };
const snap = (m) => [...m.entries()].map(([k, v]) => [k, clone(v)]);

/**
 * Düzeltme planı: belgeyi DEĞİŞTİRMEZ; commitFix() ile uygulanır.
 * items: [{problem, target?}] — target verilmezse problem.recommended kullanılır (ad sorunlarında hedef yoksa atlanır).
 * @returns {{label, changes, tables:{before, after}, mutations, renames:{layer: Map}, fixed: object[], skipped: object[], rebuild: boolean}}
 */
export function fixProblems(doc, std, items) {
  const dim = dimStateOf(doc);
  const before = { layers: snap(doc.layers), textStyles: snap(doc.textStyles), ltypes: snap(doc.ltypes) };
  const W = { layers: new Map(before.layers.map(([k, v]) => [k, clone(v)])), textStyles: new Map(before.textStyles.map(([k, v]) => [k, clone(v)])),
    ltypes: new Map(before.ltypes.map(([k, v]) => [k, clone(v)])) };
  const ren = { layer: new Map(), linetype: new Map(), textstyle: new Map(), dimstyle: new Map() }; // KAYNAK (büyük harf) → hedef ad
  const nativeEdits = new Map(); // id → {prop: değer}
  const fixed = [], skipped = [];
  let rebuild = false, dimEdited = false;
  for (const it of items || []) {
    const p = it.problem;
    const target = String(it.target ?? p.recommended ?? '').trim();
    if (!target) { skipped.push({ problem: p, reason: t('hedef seçilmedi') }); continue; }
    if (p.kind === 'layer') {
      const srcK = findLayerKey(W.layers, p.name);
      if (srcK == null) { skipped.push({ problem: p, reason: t('katman artık yok') }); continue; }
      const def = findDef(std, 'layer', target);
      if (p.code === 'props' && key(target) === key(srcK)) { W.layers.set(srcK, layerPropsFrom(def, { ...W.layers.get(srcK) })); fixed.push(p); continue; }
      if (ALWAYS.layer.has(key(srcK))) { skipped.push({ problem: p, reason: t('"{name}" katmanı yeniden adlandırılamaz', { name: srcK }) }); continue; }
      const tgtK = findLayerKey(W.layers, target, srcK);
      if (tgtK != null) W.layers.delete(srcK); // hedef var: nesneler taşınır, kaynak katman silinir (birleştirme)
      else renameKey(W.layers, srcK, target, layerPropsFrom(def && !def.wildcard ? def : null, { ...W.layers.get(srcK), name: target }));
      ren.layer.set(key(srcK), tgtK ?? target);
      fixed.push(p);
    } else if (p.kind === 'linetype') {
      const u = key(p.name), def = findDef(std, 'linetype', target);
      if (p.code === 'props' && key(target) === u) {
        if (def?.pattern) { const old = W.ltypes.get(u) || { name: p.name }; W.ltypes.set(u, { ...old, name: old.name || p.name, pattern: def.pattern.slice(), total: def.pattern.reduce((s, v) => s + Math.abs(v), 0) }); delete W.ltypes.get(u).elems; rebuild = true; }
        fixed.push(p); continue;
      }
      const tu = key(target);
      if (!W.ltypes.has(tu) && tu !== 'CONTINUOUS' && def?.pattern) { W.ltypes.set(tu, { name: def.name, pattern: def.pattern.slice(), total: def.pattern.reduce((s, v) => s + Math.abs(v), 0) }); rebuild = true; }
      if (W.ltypes.has(u) && !DEFAULT_LTYPES[u]) W.ltypes.delete(u);
      ren.linetype.set(u, tu === 'CONTINUOUS' ? 'CONTINUOUS' : (def && !def.wildcard ? def.name : target));
      rebuild = true;
      fixed.push(p);
    } else if (p.kind === 'textstyle') {
      const u = key(p.name), def = findDef(std, 'textstyle', target);
      if (p.code === 'props' && key(target) === u) { const s = W.textStyles.get(u); if (s && def) W.textStyles.set(u, styleFrom(def, s)); rebuild = true; fixed.push(p); continue; }
      const tu = key(target);
      if (!W.textStyles.has(tu)) W.textStyles.set(tu, def && !def.wildcard ? styleFrom(def) : { ...(W.textStyles.get(u) || styleFrom({ name: target })), name: target });
      if (!ALWAYS.textstyle.has(u)) W.textStyles.delete(u);
      ren.textstyle.set(u, W.textStyles.get(tu).name);
      rebuild = true;
      fixed.push(p);
    } else if (p.kind === 'dimstyle') {
      const u = key(p.name), def = findDef(std, 'dimstyle', target);
      const from = findName(dim.tbl, p.name), old = dim.tbl[from];
      if (p.code === 'props' && key(target) === u) { if (def) { const n = from || p.name; dim.tbl[n] = normalizeStyle({ ...old, ...dimRec(def) }, n); dimEdited = true; } fixed.push(p); continue; }
      let to = findName(dim.tbl, target);
      if (!to) { to = def && !def.wildcard ? def.name : target; dim.tbl[to] = normalizeStyle({ ...old, ...dimRec(def) }, to); }
      if (from && !ALWAYS.dimstyle.has(u)) { delete dim.tbl[from]; if (dim.cur === from) dim.cur = to; }
      dimEdited = true;
      ren.dimstyle.set(u, to);
      fixed.push(p);
    } else if (p.kind === 'dimension') {
      const d = findDef(std, 'dimstyle', target) || defaultDimStyle(std);
      if (!d) { skipped.push({ problem: p, reason: t('standartta ölçü stili yok') }); continue; }
      const sc = d.DIMSCALE > 0 ? d.DIMSCALE : 1;
      const set = {};
      if (d.DIMTXT !== undefined) set._dimTxt = d.DIMTXT * sc;
      if (d.DIMASZ !== undefined) set._dimAsz = d.DIMASZ * sc;
      if (d.DIMEXO !== undefined) set._dimExo = d.DIMEXO * sc;
      if (d.DIMEXE !== undefined) set._dimExe = d.DIMEXE * sc;
      if (d.DIMDEC !== undefined) set._prec = d.DIMDEC;
      if (d.DIMADEC !== undefined) set._aprec = d.DIMADEC;
      if (d.DIMLFAC !== undefined) set._lfac = d.DIMLFAC;
      const ovr = Object.fromEntries(['DIMDEC', 'DIMADEC', 'DIMLFAC'].filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
      if (Object.keys(ovr).length) set._dovr = ovr; // değer ölçüye özgüdür: stil yeniden uygulanınca geri dönmesin
      for (const id of p.ids || []) nativeEdits.set(id, { ...(nativeEdits.get(id) || {}), ...set });
      fixed.push(p);
    }
  }
  // Katmanların çizgi tipleri (çizgi tipi ad düzeltmesi)
  if (ren.linetype.size) for (const L of W.layers.values()) { const tg = L.lt && ren.linetype.get(key(L.lt)); if (tg) L.lt = tg === 'CONTINUOUS' ? '' : key(tg); }
  // Varlık geçişi (tek tarama): katman / çizgi tipi / yazı stili / ölçü stili adları
  const remap = (e) => {
    const o = {};
    const L = ren.layer.get(key(e.layer || '0')); if (L != null) o.layer = L;
    const lt = e.lineType && ren.linetype.get(key(e.lineType)); if (lt) o.lineType = lt === 'CONTINUOUS' ? 'CONTINUOUS' : lt;
    if (TEXTY.has(e.type)) { const to = textObj(e); const s = to.styleName && ren.textstyle.get(key(to.styleName)); if (s) o.style = s; }
    if (e.type === 'DIMENSION' && e.styleName) { const d = ren.dimstyle.get(key(e.styleName)); if (d) o.dim = d; }
    return Object.keys(o).length ? o : null;
  };
  const applyTo = (e, o) => {
    if (o.layer != null) e.layer = o.layer;
    if (o.lineType) e.lineType = o.lineType;
    if (o.style) textObj(e).styleName = o.style;
    if (o.dim) e.styleName = o.dim;
  };
  const changes = [], mutations = [];
  for (const [id, it] of doc.items) {
    const e = it.e;
    let after = null;
    const o = remap(e);
    const ao = (e.attribs || []).map(remap);
    const ne = nativeEdits.get(id);
    if (o || ao.some(Boolean) || ne) {
      after = clone(e);
      if (o) applyTo(after, o);
      ao.forEach((x, i) => { if (x) applyTo(after.attribs[i], x); });
      if (ne) Object.assign(after, ne, ne._dovr ? { _dovr: { ...(e._dovr || {}), ...ne._dovr } } : {});
      if (JSON.stringify(after) !== JSON.stringify(e)) changes.push({ id, before: clone(e), after });
    }
  }
  // Blok tanımları ve paftalar: nesneler yerinde değişir (geri al kancasıyla geri alınır)
  const mut = (obj, k, v) => { if (obj[k] === v) return; mutations.push({ obj, k, had: Object.prototype.hasOwnProperty.call(obj, k), before: obj[k], after: v }); };
  const mutEnt = (e) => {
    const o = remap(e);
    if (!o) return;
    if (o.layer != null) mut(e, 'layer', o.layer);
    if (o.lineType) mut(e, 'lineType', o.lineType);
    if (o.style) mut(textObj(e), 'styleName', o.style);
    if (o.dim) mut(e, 'styleName', o.dim);
  };
  const paperDocs = new Set();
  for (const b of doc.blocks.values()) { if (skipBlock(b.name)) continue; for (const e of b.entities || []) { mutEnt(e); for (const a of e.attribs || []) mutEnt(a); } }
  for (const l of doc.layouts || []) {
    const list = l._doc ? [...l._doc.items.values()].map((x) => x.e) : l.entities || [];
    const n0 = mutations.length;
    for (const e of list) { mutEnt(e); for (const a of e.attribs || []) mutEnt(a); }
    if (l._doc && mutations.length > n0) paperDocs.add(l._doc);
  }
  if (mutations.length) rebuild = true;
  const after = { layers: snap(W.layers), textStyles: snap(W.textStyles), ltypes: snap(W.ltypes) };
  if (dimEdited) { before.dim = doc._dimStyles ? clone(doc._dimStyles) : null; after.dim = dim; }
  const n = fixed.length;
  const label = n === 1 ? t('Standart düzeltmesi: {kind} {what}', { kind: KIND_LABEL[fixed[0].kind], what: fixed[0].kind === 'dimension' ? `(${fixed[0].count})` : `"${fixed[0].name}"` }) : tn('Standart düzeltmesi ({n} sorun)', n);
  return { label, changes, tables: { before, after }, mutations, paperDocs: [...paperDocs], renames: { layer: ren.layer }, fixed, skipped, rebuild };
}

/**
 * Planı belgeye uygular: tablolar + blok/pafta nesneleri + model nesneleri tek geri alma adımında.
 * opts.onRestore(yön): geri al / yinele sonrasında (arayüz yenileme: katman paneli, geçerli katman) — 'undo' | 'redo'
 */
export function commitFix(doc, plan, opts = {}) {
  if (!plan.fixed.length) return false;
  const { before, after } = plan.tables, was = namesUsed(doc);
  const setTables = (from, to, first = false) => { // yalnız düzeltmenin değiştirdikleri: öteki sekmede sonradan açılan tanım kalır
    const use = () => (first ? null : namesUsed(doc, to === before ? was : null));
    for (const k of ['layers', 'textStyles', 'ltypes']) putTable(doc[k], from[k], to[k], { records: true, used: use()?.[k], auto: k === 'layers' });
    if (to.dim !== undefined) putDimState(doc, from.dim, to.dim, use()?.dimStyles);
  };
  const fwd = () => { for (const m of plan.mutations) m.obj[m.k] = m.after; };
  const back = () => { for (let i = plan.mutations.length - 1; i >= 0; i--) { const m = plan.mutations[i]; if (m.had) m.obj[m.k] = m.before; else delete m.obj[m.k]; } };
  const refresh = () => {
    if (!plan.rebuild) return;
    for (const it of doc.items.values()) doc._build(it);
    for (const pd of plan.paperDocs) for (const it of pd.items.values()) pd._build(it);
  };
  fwd(); setTables(before, after, true);
  doc.commit(plan.label, plan.changes, {
    undo: () => { back(); setTables(after, before); refresh(); opts.onRestore?.('undo'); },
    redo: () => { fwd(); setTables(before, after); refresh(); opts.onRestore?.('redo'); },
  });
  refresh();
  doc.dirty = true;
  return true;
}

/** Sorunu yaşayan model nesneleri (Seç düğmesi): kimlik listesi */
export function problemIds(doc, p) {
  if (p.kind === 'dimension') return (p.ids || []).filter((id) => doc.items.has(id));
  const u = key(p.name), out = [];
  for (const [id, it] of doc.items) {
    const e = it.e;
    const hit = (x) => (p.kind === 'layer' ? key(x.layer || '0') === u
      : p.kind === 'linetype' ? key(x.lineType) === u || key(doc.layers.get(x.layer)?.lt) === u
        : p.kind === 'textstyle' ? TEXTY.has(x.type) && key(textObj(x).styleName) === u
          : x.type === 'DIMENSION' && !x._native && key(x.styleName) === u);
    if (hit(e) || (e.attribs || []).some(hit)) out.push(id);
  }
  return out;
}

// ---------------------------------------------------------------- rapor
/** Denetlenemeyen kısım: '' ya da "KONTROL EDİLEMEDİ — …" (out: belge dili). Boş değilken sonuç "ihlal yok" sayılmaz */
export function uncheckedNote(result, { out = false } = {}) {
  const S = Object.values(result.stats), n = S.reduce((a, s) => a + (s.unchecked || 0), 0), T = out ? tOut : t;
  if (n) return `${T('KONTROL EDİLEMEDİ')} — ${(out ? tnOut : tn)(N_('{n} ölçü kontrol edilemedi: standartta ölçü stili tanımı yok'), n)}`;
  return result.problems.length || S.some((s) => s.checked > 0) ? '' : `${T('KONTROL EDİLEMEDİ')} — ${T(N_('denetlenen öğe yok'))}`;
}
/** Excel uyumlu CSV (UTF-8 BOM, ";" ayraç) */
export function reportCsv(result, { drawing = '', date = new Date() } = {}) {
  const head = [tOut('Tür'), tOut('Sorun'), tOut('Ad'), tOut('Kullanım'), tcOut('rapor sütunu', 'Özellik'), tOut('Çizimde'), tOut('Standartta'), tOut('Öneri'), tOut('Durum')];
  const rows = [];
  for (const p of result.problems) {
    const base = [kindOut(p.kind), p.code === 'name' ? tOut('Standart dışı ad') : tOut('Özellik uyumsuz'), p.kind === 'dimension' ? tnOut('{n} ölçü', p.count) : p.name, p.count];
    const st = p.ignored ? tOut('Yok sayıldı') : tcOut('bulgu', 'Açık');
    if (!p.diffs.length) rows.push([...base, '', '', '', p.recommended || '', st]);
    for (const d of p.diffs) rows.push([...base, d.label, d.actualText, d.expectedText, p.recommended || '', st]);
  }
  const note = uncheckedNote(result, { out: true });
  const meta = [[tOut('Çizim'), drawing], [tOut('Standart'), result.standard], [tOut('Tarih'), date.toLocaleString(numLocale(getOutLang()))], [tOut('Sorun'), result.problems.filter((p) => !p.ignored).length], ...(note ? [[tOut('Durum'), note]] : []), []];
  return '\ufeff' + [...meta, head, ...rows].map((r) => csvRow(r, csvCellQ)).join('\r\n') + '\r\n';
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Bağımsız HTML rapor (yazdırılabilir) */
export function reportHtml(result, { drawing = '', date = new Date() } = {}) {
  const open = result.problems.filter((p) => !p.ignored), ign = result.problems.length - open.length, note = uncheckedNote(result, { out: true });
  const stat = Object.entries(result.stats).map(([k, s]) => `<tr><td>${esc(kindOut(k))}</td><td>${s.checked}</td><td>${s.ok}</td><td>${s.checked - s.ok}</td><td>${s.skipped || 0}</td></tr>`).join('');
  const rows = result.problems.map((p) => `<tr class="${p.ignored ? 'ign' : ''}"><td>${esc(kindOut(p.kind))}</td><td>${esc(p.kind === 'dimension' ? tnOut('{n} ölçü', p.count) : p.name)}</td><td>${p.code === 'name' ? esc(tOut('Standart dışı ad')) : esc(tOut('Özellik uyumsuz'))}</td><td>${p.diffs.length ? p.diffs.map((d) => `${esc(d.label)}: <b>${esc(d.actualText)}</b> → ${esc(d.expectedText)}`).join('<br>') : ''}</td><td>${p.count}</td><td>${esc(p.recommended || '—')}${p.reason ? `<br><small>${esc(p.reason)}</small>` : ''}</td><td>${p.ignored ? esc(tOut('Yok sayıldı')) : esc(tcOut('bulgu', 'Açık'))}</td></tr>`).join('');
  const th = (...cols) => cols.map((c) => `<th>${esc(tOut(c))}</th>`).join('');
  return `<!doctype html><html lang="${esc(getOutLang())}"><head><meta charset="utf-8"><title>${esc(tOut('Standart denetimi — {drawing}', { drawing }))}</title>
<style>body{font:13px/1.45 system-ui,Segoe UI,Arial,sans-serif;margin:24px;color:#222}h1{font-size:20px}table{border-collapse:collapse;width:100%;margin:12px 0}th,td{border:1px solid #ccc;padding:4px 8px;text-align:left;vertical-align:top}th{background:#f0f0f0}tr.ign{color:#888}.ok{color:#1a7f37}.bad{color:#b42318}.unk{color:#9a6700}small{color:#666}</style></head><body>
<h1>${esc(tOut('CAD standartları denetimi (CHECKSTANDARDS)'))}</h1>
<p>${esc(tOut('Çizim:'))} <b>${esc(drawing)}</b><br>${esc(tOut('Standart:'))} <b>${esc(result.standard)}</b><br>${esc(tOut('Tarih:'))} ${esc(date.toLocaleString(numLocale(getOutLang())))}</p>
<p class="${open.length ? 'bad' : note ? 'unk' : 'ok'}"><b>${esc(open.length ? tnOut('{n} sorun', open.length) : note || tOut('Standart ihlali yok'))}</b>${open.length && note ? ' · ' + esc(note) : ''}${ign ? ' · ' + esc(tnOut('{n} yok sayılan', ign)) : ''}</p>
<table><thead><tr>${th(N_('Tür'), N_('Denetlenen'), N_('Uygun'), N_('Sorunlu'), N_('Atlanan (XREF)'))}</tr></thead><tbody>${stat}</tbody></table>
${result.problems.length ? `<table><thead><tr>${th(N_('Tür'), N_('Ad'), N_('Sorun'), N_('Özellik: çizimde → standartta'), N_('Kullanım'), N_('Öneri'), N_('Durum'))}</tr></thead><tbody>${rows}</tbody></table>` : ''}
<p><small>${esc(tOut('VoltCAD — {format} sürüm 1', { format: FORMAT }))}</small></p></body></html>`;
}

/** Canlı bildirim için: önceki sonuçla karşılaştırıp yeni (yok sayılmamış) sorunları döndürür */
export function newViolations(prevKeys, result) {
  return result.problems.filter((p) => !p.ignored && !prevKeys.has(p.key));
}
