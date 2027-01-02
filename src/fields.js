// FIELD (canlı alanlar) — saf değerlendirici ve DXF taşıma (DOM yok). Kayıt / arayüz: src/ext/fields.js
//
// Sözdizimi (bir yazının içinde düz metinle karışık, istenildiği kadar alan):
//   AutoCAD:  %<\AcVar Date \f "dd.MM.yyyy">%   %<\AcVar Filename \f "%fn6">%   %<\AcVar CTab>%   %<\AcVar CustomDP.Revizyon>%
//             %<\AcSm Sheet.Number>%   %<\AcObjProp Object(%<\_ObjId F1K2>%).Area \f "%lu2%pr2%ct8[1e-006]">%   %<\AcExpr (2*3)>%
//   VoltCAD:  %<TARIH>%   %<TARIH|d MMMM yyyy>%   %<PAFTANO|00>%   %<OZEL:Revizyon>%   %<NESNE:F1K2.ALAN|m2;2;+>%   %<HESAP:%<…>%/2|2>%
// Değerlendirilemeyen alan "####" (AutoCAD gibi) yazılır; değeri boş olan alan boş yazılır.
// Varlık üzerinde: _fld (alan şablonu = alan kodlu özgün metin), _fldv (son değerlendirilen metin), _fldc (alan başına önbellek:
// kayıt/çizdirme tarihi), _flds (alan başına kaynak yazı: dosyadan gelen metin; proje bilgisi değer vermediği sürece yazı budur), _fldp (alan başına
// son yazı; yalnız yazı tek türlü bölünemiyorsa, ör. yan yana alanlar), hedef nesnede _fid (kalıcı alan kimliği). Yazının kendisi (text) her zaman değerlendirilmiş metindir:
// ekran, PDF ve DXF/DWG okuyucuları değeri görür; şablon DXF'te VOLTCAD_FIELD XDATA'sı ile taşınır.
import { formatLength, formatAngle, formatDirection, unitsOf } from './units.js';
import { ocsMatrix, ocsApply } from './ocs.js';
import { tameAngle } from './angle.js'; // Ü7
import { fieldEnd } from './text/fieldcode.js';
import { entityAreaInfo, bulgePolyInfo, ellipseArcLength } from './measuregeom.js';
import { unitToMeter } from './calc.js';
import { layoutPageUnitMm } from './plot/layoutpage.js';
import { decodeAppName, splitOwnXdata } from './dxfcompat.js';
import { t, numLocale, getOutLang, brokenDigits } from './i18n.js';
import { formatN } from './scalelist.js';
import { sheetMeta } from './projstruct.js';
import { dateOut, todayIso } from './i18nout.js';
import { newUid } from './uid.js';

export const FIELD_APPID = 'VOLTCAD_FIELD';
/** Değerlendirilemeyen alan (AutoCAD gösterimi) */
export const BAD = '####';
/** FIELDEVAL bitleri (AutoCAD ile aynı): 1 açılış, 2 kayıt, 4 çizdirme (PDF/PUBLISH), 8 eTransmit, 16 yeniden oluşturma (REGEN / değişiklik) */
export const EVAL_BITS = { open: 1, save: 2, plot: 4, etransmit: 8, regen: 16 };
export const DEFAULT_FIELDEVAL = 31;

const TAU = Math.PI * 2;
const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O', '²': '2', '³': '3' };
/** Anahtar biçimi: büyük harf, Türkçe harfler ASCII karşılığına (tarih → TARIH, Ölçek → OLCEK) */
export const foldKey = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ²³]/g, (c) => FOLD[c]);

// ------------------------------------------------------------------ alan türleri

/**
 * Kanonik alan anahtarları. kind: date | file | text | int | scale | number | custom | object | expr
 * vc: VoltCAD adları (ilki üretimde kullanılır), acad: AutoCAD karşılıkları (AcVar / AcSm adları, küçük-büyük harf duyarsız)
 */
const KEYS = {
  DATE: { kind: 'date', vc: ['TARIH', 'DATE', 'BUGUN'], acad: ['AcVar Date'] },
  SAVEDATE: { kind: 'date', vc: ['KAYITTARIHI', 'SAVEDATE'], acad: ['AcVar SaveDate'] },
  PLOTDATE: { kind: 'date', vc: ['CIZIMTARIHI', 'YAZDIRMATARIHI', 'PLOTDATE'], acad: ['AcVar PlotDate'] },
  CREATEDATE: { kind: 'date', vc: ['OLUSTURMATARIHI', 'CREATEDATE'], acad: ['AcVar CreateDate'] },
  FILENAME: { kind: 'file', vc: ['DOSYA', 'FILENAME'], acad: ['AcVar Filename'] },
  FILEBASE: { kind: 'file', vc: ['DOSYAADI'], fmt: '%fn6' },
  FILEPATH: { kind: 'file', vc: ['DOSYAYOLU'], fmt: '%fn3' },
  FILEDIR: { kind: 'file', vc: ['KLASOR'], fmt: '%fn1' },
  SHEETNAME: { kind: 'text', vc: ['PAFTA', 'PAFTAADI', 'SHEET'], acad: ['AcVar CTab', 'AcSm Sheet.Title', 'AcSm Sheet.Name'] },
  SHEETNUM: { kind: 'int', vc: ['PAFTANO', 'SHEETNO'], acad: ['AcSm Sheet.Number'] },
  PAGENO: { kind: 'int', vc: ['SAYFANO'] },
  SHEETCOUNT: { kind: 'int', vc: ['PAFTASAYISI', 'SHEETCOUNT'], acad: ['AcSm SheetSet.SheetCount', 'AcSm SheetSet.Sheets.Count'] },
  SCALE: { kind: 'scale', vc: ['OLCEK', 'SCALE'], acad: ['AcVar ViewportScale'] },
  PROJECT: { kind: 'text', vc: ['PROJE', 'PROJECT'], acad: ['AcVar Title', 'AcSm SheetSet.ProjectName', 'AcSm SheetSet.Name'] },
  LOCATION: { kind: 'text', vc: ['YER', 'ADAPARSEL'] },
  OWNER: { kind: 'text', vc: ['YAPISAHIBI', 'ISVEREN', 'OWNER'] },
  AUTHOR: { kind: 'text', vc: ['MUELLIF', 'YAZAR', 'HAZIRLAYAN', 'AUTHOR'], acad: ['AcVar Author', 'AcVar LastSavedBy', 'AcVar Login'] },
  PROJDATE: { kind: 'text', vc: ['PROJETARIHI'] },
  CUSTOM: { kind: 'custom', vc: ['OZEL', 'CUSTOM'], acad: ['AcVar CustomDP'] },
  OBJECT: { kind: 'object', vc: ['NESNE', 'OBJECT'], acad: ['AcObjProp'] },
  EXPR: { kind: 'expr', vc: ['HESAP', 'FORMUL', 'EXPR'], acad: ['AcExpr'] },
};
/** AutoCAD çizim özellikleri (DWGPROPS) → özel özellik adı */
const ACVAR_CUSTOM = { SUBJECT: 'Subject', KEYWORDS: 'Keywords', COMMENTS: 'Comments', HYPERLINKBASE: 'HyperlinkBase' };
const VC_INDEX = new Map(), ACAD_INDEX = new Map();
for (const [k, d] of Object.entries(KEYS)) {
  for (const n of d.vc || []) VC_INDEX.set(n, k);
  for (const n of d.acad || []) ACAD_INDEX.set(n.toUpperCase(), k);
}

/** Nesne özellikleri: kanonik ad → {vc: [...], acad: AutoCAD adı, num: sayısal mı} */
export const OBJECT_PROPS = {
  AREA: { vc: ['ALAN', 'AREA'], acad: 'Area', num: 'area', label: t('Alan') },
  LENGTH: { vc: ['UZUNLUK', 'LENGTH', 'ARCLENGTH'], acad: 'Length', num: 'length', label: t('Uzunluk') },
  PERIMETER: { vc: ['CEVRE', 'PERIMETER', 'CIRCUMFERENCE'], acad: 'Circumference', num: 'length', label: t('Çevre') },
  RADIUS: { vc: ['YARICAP', 'RADIUS'], acad: 'Radius', num: 'length', label: t('Yarıçap') },
  DIAMETER: { vc: ['CAP', 'DIAMETER'], acad: 'Diameter', num: 'length', label: t('Çap') },
  ANGLE: { vc: ['ACI', 'ANGLE'], acad: 'Angle', num: 'angle', label: t('Açı (°)') },
  X: { vc: ['X'], acad: 'X', num: 'length', label: t('X (konum)') },
  Y: { vc: ['Y'], acad: 'Y', num: 'length', label: t('Y (konum)') },
  LAYER: { vc: ['KATMAN', 'LAYER'], acad: 'Layer', label: t('Katman') },
  NAME: { vc: ['AD', 'BLOK', 'NAME', 'BLOCKNAME', 'EFFECTIVENAME'], acad: 'EffectiveName', label: t('Blok adı') },
  TEXT: { vc: ['YAZI', 'METIN', 'TEXTSTRING', 'CONTENTS'], acad: 'TextString', label: t('Yazı içeriği') },
  ATTRIBUTE: { vc: ['OZNITELIK', 'ATTRIBUTE', 'ATTR'], acad: 'Attribute', label: t('Öznitelik') },
};
const PROP_INDEX = new Map();
for (const [k, d] of Object.entries(OBJECT_PROPS)) { for (const n of d.vc) PROP_INDEX.set(n, k); PROP_INDEX.set(foldKey(d.acad), k); }

// ------------------------------------------------------------------ ayrıştırma

/** Üst düzeyde (iç içe alanların dışında) ilk ch konumu */
function topIndex(s, ch, from = 0) {
  let depth = 0;
  for (let j = from; j < s.length; j++) {
    if (s[j] === '%' && s[j + 1] === '<') { depth++; j++; continue; }
    if (s[j] === '>' && s[j + 1] === '%' && depth > 0) { depth--; j++; continue; }
    if (depth === 0 && s[j] === ch) return j;
  }
  return -1;
}

/** Metni düz parçalara ve alanlara böler: [{lit} | {code, node}] */
export function splitFields(s) {
  s = String(s ?? '');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const k = s.indexOf('%<', i);
    const end = k < 0 ? -1 : fieldEnd(s, k);
    if (k < 0 || end < 0) { out.push({ lit: s.slice(i) }); break; }
    if (k > i) out.push({ lit: s.slice(i, k) });
    const code = s.slice(k, end);
    out.push({ code, node: parseFieldCode(code) });
    i = end;
  }
  return out;
}

/** Tek alan kodu ('%<…>%') → düğüm {kind, key, arg, fmt, syntax, prop?, ref?, parts?} (tanınmayan: kind 'unknown') */
export function parseFieldCode(code) {
  const inner = String(code).slice(2, -2).trim();
  const unknown = { kind: 'unknown', key: null, code };
  if (!inner) return unknown;
  if (inner[0] === '\\') return parseAcad(inner, code) || unknown;
  return parseVc(inner, code) || unknown;
}

function parseAcad(inner, code) {
  // biçim: sondaki \f "…" (tırnaklı); diğer bayraklar (\href vb.) yok sayılır
  let fmt = '';
  let body = inner.replace(/\s*\\f\s*"([^"]*)"\s*$/, (_, f) => { fmt = f; return ''; }).trim();
  const m = /^\\([A-Za-z_]+)(?:\.[\d.]+)?\s*([\s\S]*)$/.exec(body);
  if (!m) return null;
  const evaluator = m[1].toUpperCase(), rest = m[2].trim();
  const base = { syntax: 'acad', fmt, code };
  if (evaluator === '_OBJID') return { ...base, kind: 'objid', key: 'OBJID', arg: rest };
  if (evaluator === 'ACEXPR') return { ...base, kind: 'expr', key: 'EXPR', arg: rest, parts: splitFields(rest) };
  if (evaluator === 'ACOBJPROP') {
    const o = /^Object\(([\s\S]*)\)\.([A-Za-z_][\w]*(?:\.[^\s.]+)*)$/.exec(rest);
    if (!o) return null;
    const ref = o[1].trim();
    let id = ref;
    if (ref.startsWith('%<')) { const n = parseFieldCode(ref); if (n.kind !== 'objid') return null; id = n.arg; }
    const prop = parseProp(o[2]);
    return prop ? { ...base, kind: 'object', key: 'OBJECT', arg: id.trim(), ...prop } : null;
  }
  if (evaluator === 'ACVAR' || evaluator === 'ACSM') {
    const name = rest.replace(/\s+/g, ' ');
    const up = name.toUpperCase();
    if (evaluator === 'ACVAR' && up.startsWith('CUSTOMDP.')) return { ...base, kind: 'custom', key: 'CUSTOM', arg: name.slice(9) };
    if (evaluator === 'ACVAR' && ACVAR_CUSTOM[up]) return { ...base, kind: 'custom', key: 'CUSTOM', arg: ACVAR_CUSTOM[up] };
    const key = ACAD_INDEX.get(`${evaluator === 'ACVAR' ? 'ACVAR' : 'ACSM'} ${up}`);
    return key ? { ...base, kind: KEYS[key].kind, key, arg: '' } : null;
  }
  return null;
}

function parseProp(s) {
  const segs = String(s).split('.');
  const key = PROP_INDEX.get(foldKey(segs[0]));
  if (!key) return null;
  if (key === 'ATTRIBUTE') { const tag = segs.slice(1).join('.'); return tag ? { prop: key, tag } : null; }
  return segs.length === 1 ? { prop: key } : null;
}

function parseVc(inner, code) {
  const bar = topIndex(inner, '|');
  const head = bar < 0 ? inner : inner.slice(0, bar);
  const fmt = bar < 0 ? '' : inner.slice(bar + 1).trim();
  const colon = topIndex(head, ':');
  const name = foldKey(colon < 0 ? head : head.slice(0, colon));
  const arg = colon < 0 ? '' : head.slice(colon + 1).trim();
  if (!/^[A-Z_]+$/.test(name)) return null;
  const key = VC_INDEX.get(name);
  if (!key) return null;
  const def = KEYS[key].fmt || ''; // DOSYAADI vb.: varsayılan %fn kodu, kullanıcı biçimi (harf durumu) eklenir
  const base = { syntax: 'vc', kind: KEYS[key].kind, key, fmt: def && !/%fn/.test(fmt) ? [def, fmt].filter(Boolean).join(';') : fmt, arg, code };
  if (key === 'CUSTOM') return arg ? base : null;
  if (key === 'EXPR') return arg ? { ...base, parts: splitFields(arg) } : null;
  if (key === 'OBJECT') {
    const dot = arg.indexOf('.');
    if (dot <= 0) return null;
    const prop = parseProp(arg.slice(dot + 1));
    return prop ? { ...base, arg: arg.slice(0, dot).trim(), ...prop } : null;
  }
  return arg ? null : base;
}

/** Düğüm (iç içe ifadeler dahil) tanınıyor mu */
const known = (n) => n && n.kind !== 'unknown' && n.kind !== 'objid' && (!n.parts || n.parts.every((p) => p.lit != null || known(p.node)));

/** Metin en az bir alan içeriyor ve tüm alanları tanınıyor mu (alana dönüştürme koşulu) */
export function isFieldTemplate(s) {
  if (typeof s !== 'string' || s.indexOf('%<') < 0) return false;
  const parts = splitFields(s);
  return parts.some((p) => p.node) && parts.every((p) => p.lit != null || known(p.node));
}

/** Şablondaki üst düzey alanlar */
export const fieldNodes = (s) => splitFields(s).filter((p) => p.node).map((p) => p.node);

/** Değeri çizimin kendisinde değil proje verisinde duran alanlar (DXF ile gelen başka çizimde bilinmez) */
const PROJECT_KEYS = new Set(['PROJECT', 'LOCATION', 'OWNER', 'AUTHOR', 'PROJDATE', 'CUSTOM']);
const usesProject = (parts) => parts.some((p) => p.node && (PROJECT_KEYS.has(p.node.key) || (p.node.parts && usesProject(p.node.parts))));

/** Şablonun başvurduğu nesne kimlikleri (iç içe ifadeler dahil) */
export function referencedIds(s) {
  const out = new Set();
  const walk = (parts) => { for (const p of parts) { if (!p.node) continue; if (p.node.kind === 'object') out.add(p.node.arg); if (p.node.parts) walk(p.node.parts); } };
  walk(splitFields(s));
  return out;
}

// ------------------------------------------------------------------ biçimlendirme

const MONTHS = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const MONTHS3 = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
const DAYS = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
const DAYS3 = ['Paz', 'Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt'];
/** .NET standart tarih biçimleri (tek harf) — tr-TR karşılıkları */
const STD_DATE = { d: 'dd.MM.yyyy', D: 'd MMMM yyyy dddd', t: 'HH:mm', T: 'HH:mm:ss', f: 'd MMMM yyyy dddd HH:mm', F: 'd MMMM yyyy dddd HH:mm:ss', g: 'dd.MM.yyyy HH:mm', G: 'dd.MM.yyyy HH:mm:ss', M: 'd MMMM', m: 'd MMMM', Y: 'MMMM yyyy', y: 'MMMM yyyy' };
export const DEFAULT_DATE_FORMAT = 'dd.MM.yyyy';

/**
 * Tarih biçimi (.NET/AutoCAD özel biçim belirteçleri, Türkçe ay/gün adları):
 * d dd ddd dddd · M MM MMM MMMM · yy yyyy · H HH h hh · m mm · s ss · tt (ÖÖ/ÖS) · "metin" 'metin' \x
 */
/** Ay / gün adı: çıktı dili Türkçe ise sabit tablo (eski çıktı birebir), değilse Intl (FIELD değeri çizime yazılır) */
function dateName(d, part, width, tr) {
  const lang = getOutLang();
  if (lang === 'tr') return tr;
  try { return new Intl.DateTimeFormat(numLocale(lang), { [part]: width }).format(d); } catch { return tr; }
}
export function formatDate(date, fmt = DEFAULT_DATE_FORMAT) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return BAD;
  let f = fmt || DEFAULT_DATE_FORMAT;
  if (f.length === 1 && STD_DATE[f]) f = STD_DATE[f];
  const p2 = (n) => String(n).padStart(2, '0');
  const H = d.getHours(), h12 = H % 12 || 12;
  const T = {
    dddd: dateName(d, 'weekday', 'long', DAYS[d.getDay()]), ddd: dateName(d, 'weekday', 'short', DAYS3[d.getDay()]), dd: p2(d.getDate()), d: String(d.getDate()),
    MMMM: dateName(d, 'month', 'long', MONTHS[d.getMonth()]), MMM: dateName(d, 'month', 'short', MONTHS3[d.getMonth()]), MM: p2(d.getMonth() + 1), M: String(d.getMonth() + 1),
    yyyy: String(d.getFullYear()).padStart(4, '0'), yyy: String(d.getFullYear()).padStart(3, '0'), yy: p2(d.getFullYear() % 100), y: String(d.getFullYear() % 100),
    HH: p2(H), H: String(H), hh: p2(h12), h: String(h12), mm: p2(d.getMinutes()), m: String(d.getMinutes()), ss: p2(d.getSeconds()), s: String(d.getSeconds()),
    tt: H < 12 ? 'ÖÖ' : 'ÖS', t: H < 12 ? 'Ö' : 'S',
  };
  return f.replace(/dddd|ddd|dd|d|MMMM|MMM|MM|M|yyyy|yyy|yy|y|HH|H|hh|h|mm|m|ss|s|tt|t|"[^"]*"|'[^']*'|\\./g, (tok) => {
    if (tok[0] === '"' || tok[0] === "'") return tok.slice(1, -1);
    if (tok[0] === '\\') return tok[1];
    return T[tok] ?? tok;
  });
}

/** Büyük/küçük harf: AutoCAD %tc1 büyük, %tc2 küçük, %tc3 ilk harf büyük, %tc4 başlık; VoltCAD BUYUK / KUCUK / ILKBUYUK / BASLIK */
export function formatCase(s, fmt) {
  s = String(s ?? '');
  const f = String(fmt || '');
  let mode = /%tc(\d)/.exec(f)?.[1];
  if (!mode) for (const t of f.split(/[;\s]+/)) { const k = foldKey(t); mode = { BUYUK: '1', KUCUK: '2', ILKBUYUK: '3', BASLIK: '4' }[k] || mode; }
  const U = (x) => x.toLocaleUpperCase('tr-TR'), L = (x) => x.toLocaleLowerCase('tr-TR');
  if (mode === '1') return U(s);
  if (mode === '2') return L(s);
  if (mode === '3') return s ? U(s[0]) + L(s.slice(1)) : s;
  if (mode === '4') return L(s).replace(/(^|[\s\-_/(])(\S)/g, (_, a, b) => a + U(b));
  return s;
}

/** Dosya adı biçimi (AutoCAD %fnN bitleri): 1 klasör, 2 ad, 4 uzantı gizli. %fn2 = ad.uzantı, %fn6 = ad, %fn3 = tam yol, %fn1 = klasör */
export function formatFile(file, fmt) {
  const name = String(file?.name || ''), path = String(file?.path || '');
  const m = /%fn(\d+)/.exec(fmt || '');
  let bits = m ? +m[1] : 2;
  if (!(bits & 3)) bits |= 2;
  const sep = path.includes('\\') ? '\\' : '/';
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  const dir = path && cut >= 0 ? path.slice(0, cut + 1) : '';
  const base = path && cut >= 0 && path.slice(cut + 1) ? path.slice(cut + 1) : name;
  let out = '';
  if (bits & 1) out += dir;
  if (bits & 2) out += bits & 4 ? base.replace(/\.[^.\\/]*$/, '') : base;
  if (!(bits & 2) && out && !/[\\/]$/.test(out)) out += sep;
  return formatCase(out, fmt);
}

// sayılar
const LEN_UNITS = { MM: 0.001, CM: 0.01, DM: 0.1, M: 1, KM: 1000 };
const AREA_UNITS = { MM2: 1e-6, CM2: 1e-4, DM2: 0.01, M2: 1, HA: 1e4, KM2: 1e6 };
const UNIT_LABEL = { MM: 'mm', CM: 'cm', DM: 'dm', M: 'm', KM: 'km', MM2: 'mm²', CM2: 'cm²', DM2: 'dm²', M2: 'm²', HA: 'ha', KM2: 'km²' };

/**
 * Sayı biçimi → {prec, dsep, th, pre, suf, factor, sci, pad, zs}.
 * AutoCAD kodları: %luN (1 bilimsel, 2 ondalık), %prN (hane), %ct8[k] (çarpan), %dsNN (ondalık ayırıcı ASCII: 44 ',', 46 '.'),
 *   %lu3 mühendislik, %lu4 mimari, %lu5 kesirli, %lu6 çizim birimi; %au0–4 açı birimi, %au5 çizim birimi,
 *   %thNN (binlik ayırıcı ASCII), %ps[ön,son] (önek/sonek), %zs8 (sondaki sıfırları at).
 * VoltCAD belirteçleri (; veya boşlukla): hane sayısı (2), dolgu (00 → en az 2 basamak), birim dönüşümü (mm cm m km / mm2 cm2 m2 ha km2),
 *   '+' (birim adını ekle), ',' veya '.' (ondalık ayırıcı), BINLIK (binlik ayırıcı), KISA (sondaki sıfırları at).
 * ctx.units: çizim birimi (INSUNITS) — birim dönüşümünde kullanılır.
 */
export function parseNumberFormat(fmt, ctx = {}, { syntax = 'vc', prec = 2 } = {}) {
  const o = { prec, dsep: syntax === 'acad' ? '.' : ',', th: '', pre: '', suf: '', factor: 1, sci: false, pad: 0, zs: false };
  const f = String(fmt || '');
  if (f.includes('%')) {
    let m;
    if ((m = /%lu(\d)/.exec(f))) { const k = m[1] === '6' ? ctx.unitCfg?.lunits ?? 2 : +m[1]; o.sci = k === 1; if (k >= 3 && k <= 5) o.lu = k; }
    if ((m = /%au(\d)/.exec(f))) o.au = m[1] === '5' ? ctx.unitCfg?.aunits ?? 0 : +m[1];
    if ((m = /%pr(\d+)/.exec(f))) o.prec = Math.min(15, +m[1]);
    if ((m = /%ct\d*\[([^\]]*)\]/.exec(f)) && Number.isFinite(+m[1])) o.factor = +m[1];
    if ((m = /%ds(\d+)/.exec(f))) o.dsep = String.fromCharCode(+m[1]);
    if ((m = /%th(\d+)/.exec(f))) o.th = String.fromCharCode(+m[1]);
    if ((m = /%ps\[([^,\]]*),?([^\]]*)\]/.exec(f))) { o.pre = m[1]; o.suf = m[2]; }
    if ((m = /%zs(\d+)/.exec(f))) o.zs = !!(+m[1] & 8);
    return o;
  }
  let unit = null, label = false;
  for (const raw of f.split(/[;\s]+/)) {
    if (!raw) continue;
    if (raw === ',' || raw === '.') { o.dsep = raw; continue; }
    if (raw === '+') { label = true; continue; }
    if (/^0{2,}$/.test(raw)) { o.pad = raw.length; continue; }
    if (/^\d+$/.test(raw)) { o.prec = Math.min(15, +raw); continue; }
    const k = foldKey(raw);
    if (k === 'BINLIK') { o.th = 'auto'; continue; }
    if (k === 'KISA') { o.zs = true; continue; }
    if (k === 'BIRIM' || k === 'BIRIMLI') { label = true; continue; }
    if (LEN_UNITS[k] || AREA_UNITS[k]) unit = k;
  }
  if (o.th === 'auto') o.th = o.dsep === ',' ? '.' : ',';
  if (unit) {
    const um = unitToMeter(ctx.units ?? 4);
    o.factor = LEN_UNITS[unit] ? um / LEN_UNITS[unit] : (um * um) / AREA_UNITS[unit];
    if (label) o.suf = ' ' + UNIT_LABEL[unit];
  }
  return o;
}

/** Sayıyı biçimlendirir (parseNumberFormat seçenekleri) */
export function formatNumber(v, o) {
  const x = Number(v) * (o.factor ?? 1);
  if (!Number.isFinite(x)) return BAD;
  let s;
  if (o.lu) s = formatLength(x, { lunits: o.lu, luprec: Math.min(8, o.prec) }, { dsep: o.dsep }); // %lu3 mühendislik, %lu4 mimari, %lu5 kesirli
  else if (o.au >= 1 && o.au <= 4) { const u = { aunits: o.au, auprec: Math.min(8, o.prec), angbase: 0, angdir: 0 }; s = (o.au === 4 ? formatDirection : formatAngle)(x, u, { dsep: o.dsep, fixed: !o.zs }); }
  else if (o.sci) s = x.toExponential(o.prec).replace('.', o.dsep);
  else {
    s = Math.abs(x) < 1e21 ? x.toFixed(o.prec) : String(x);
    if (/^-0(\.0*)?$/.test(s)) s = s.slice(1);
    let [int, frac] = s.split('.');
    const neg = int.startsWith('-'); if (neg) int = int.slice(1);
    if (o.pad) int = int.padStart(o.pad, '0');
    if (o.th) int = int.replace(/\B(?=(\d{3})+(?!\d))/g, o.th);
    if (frac && o.zs) frac = frac.replace(/0+$/, '');
    s = (neg ? '-' : '') + int + (frac ? o.dsep + frac : '');
  }
  return o.pre + s + o.suf;
}

/** Pafta pencere ölçekleri: 1:N değerleri (titleblock.js scaleText ile aynı yuvarlama), tekrarsız */
export function viewportScales(vps, unitMm) {
  return [...new Set((vps || []).filter((v) => v?.height > 0 && v?.viewHeight > 0).map((v) => Math.round((v.viewHeight * unitMm) / v.height * 100) / 100))];
}
/** Ölçek biçimi: 'N' sayının yerini tutar (varsayılan '1/N'; örn. '1:N', 'Ö 1/N'); birden çok pencere ', ' ile */
export function formatScale(list, fmt) {
  const f = fmt && fmt.includes('N') ? fmt : '1/N';
  return (list || []).map((n) => {
    if (n > 0 && n < 1 && (f === '1/N' || f === '1:N')) return formatN(n, f[1]);
    return f.replace(/N/g, String(n));
  }).join(', ');
}

// ------------------------------------------------------------------ nesne özellikleri

/** Nesnenin özelliği (çizim biriminde ham değer; açı derece) — yoksa null */
export function objectProperty(e, prop, { blocks = new Map(), tag = '' } = {}) {
  if (!e) return null;
  const ins = e.insertionPoint || e.center || e.startPoint || e.position || (e.vertices?.[0]);
  switch (prop) {
    case 'AREA': { const r = entityAreaInfo(e, blocks); return r ? r.area : null; }
    case 'LENGTH': case 'PERIMETER': {
      if (e.type === 'LINE') return Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y, (e.endPoint.z || 0) - (e.startPoint.z || 0));
      if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') return bulgePolyInfo(e.vertices, (e.flag & 1) === 1).perimeter;
      if (e.type === 'POLYLINE3D') { let s = 0; const v = e.vertices || []; for (let i = 1; i < v.length + ((e.flag & 1) && v.length > 2 ? 1 : 0); i++) { const a = v[i - 1], b = v[i % v.length]; s += Math.hypot(b.x - a.x, b.y - a.y, (b.z || 0) - (a.z || 0)); } return s; }
      if (e.type === 'ELLIPSE') { const a = Math.hypot(e.majorAxisEndPoint.x, e.majorAxisEndPoint.y, e.majorAxisEndPoint.z || 0); let t0 = e.startAngle || 0, sw = ((e.endAngle ?? TAU) - t0) % TAU; if (sw <= 1e-12) sw += TAU; return ellipseArcLength(a, a * e.axisRatio, t0, t0 + sw); }
      const r = entityAreaInfo(e, blocks); return r ? r.perimeter : null;
    }
    case 'RADIUS': return e.type === 'CIRCLE' || e.type === 'ARC' ? e.radius : null;
    case 'DIAMETER': return e.type === 'CIRCLE' || e.type === 'ARC' ? 2 * e.radius : null;
    case 'ANGLE': {
      if (e.type === 'LINE') { let a = Math.atan2(e.endPoint.y - e.startPoint.y, e.endPoint.x - e.startPoint.x) * 180 / Math.PI; if (a < 0) a += 360; return a; }
      if (e.type === 'ARC') { let a = tameAngle(e.endAngle - e.startAngle) * 180 / Math.PI; while (a <= 0) a += 360; return a; }
      const r = e.rotation ?? (typeof e.text === 'object' ? e.text?.rotation : null);
      return r != null ? ((r * 180 / Math.PI) % 360 + 360) % 360 : null;
    }
    case 'X': return ins ? ocsApply(ocsMatrix(e), [ins.x, ins.y])[0] : null; // çizildiği yer
    case 'Y': return ins ? ocsApply(ocsMatrix(e), [ins.x, ins.y])[1] : null;
    case 'LAYER': return e.layer ?? null;
    case 'NAME': return e.type === 'INSERT' ? e.name ?? null : null;
    case 'TEXT': { if (!['TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF'].includes(e.type)) return null; const t = typeof e.text === 'object' ? e.text?.text : e.text; return typeof t === 'string' ? plainText(t) : null; }
    case 'ATTRIBUTE': { const a = (e.attribs || []).find((x) => foldKey(x.tag) === foldKey(tag)); if (!a) return null; return holderText(a); }
    default: return null;
  }
}
/** MTEXT biçim kodları olmadan (yalnız yaygın kodlar) */
const plainText = (s) => String(s).replace(/\\P/g, ' ').replace(/\\[ACFHQTWfhqtwacp][^;\\]*;/g, '').replace(/\\[LlOoKk]/g, '').replace(/[{}]/g, '');

// ------------------------------------------------------------------ değerlendirme

/**
 * Dosyadan açılan çizimde kaynağı bulunmayan değerler: DWG / DXF proje bilgisini, özel özellikleri taşımaz. Bu oturumda bir kez bile değeri
 * görülmemiş kaynak "bilinmiyor" sayılır ve yazı dosyadaki değeriyle kalır (sonuçta miss). Proje bilgisi, özel özellik ve sayfa numarasında dosyadaki
 * metin ayrıca taşıyıcıda _flds olarak tutulur (sonuçta gone: proje şu an değer vermiyor): girilen değer geri alınınca ya da silinince o metin döner.
 * Dosyadan gelmeyen yazıda (_flds yok) silinen kaynak boş / #### olur.
 */
const openedMemo = new WeakMap(), DXF = 'dxf'; // model belgesi → değeri görülmüş kaynaklar (Set)
/** Çizim açıldı (yükleme kancaları). dxf: DXF / DWG, proje bilgisini hiç taşımaz */
export const noteOpened = (modelDoc, dxf = false) => { drawings.delete(modelDoc); openedMemo.set(modelDoc, Object.assign(new Set(dxf ? [DXF] : []), { sheets: new WeakSet(modelDoc.layouts || []) })); }; // sheets: dosyayla gelen paftalar (SAYFANO; sonradan eklenen / kopyalanan pafta sırasını yazar)
const have = (ctx, key) => { ctx.opened?.add(key); };
const lacks = (ctx, key) => !!ctx.opened && !ctx.opened.has(key);
const meta = (ctx, n, v) => { if (v) have(ctx, n.key); return { text: formatCase(v || '', n.fmt), miss: !v && lacks(ctx, n.key), gone: !v }; };
/** Formülde, projenin şu an değer vermediği bir alan var mı */
const goneIn = (n, ctx) => !!n.parts?.some((p) => p.node && (p.node.parts ? goneIn(p.node, ctx) : p.node.kind !== 'object' && evalNode(p.node, ctx, undefined).gone));
/** Nesne / formül alanının (iç içe alanlar dahil) kaynağı bilinmiyor mu */
const absent = (n, ctx) => (n.kind === 'object' ? !ctx.resolve?.(n.arg)?.e && lacks(ctx, `OBJECT:${n.arg}`)
  : n.parts ? n.parts.some((p) => p.node && absent(p.node, ctx)) : !!evalNode(n, ctx, undefined).miss);

/**
 * Bağlam (ctx):
 *   now: Date · event: 'open'|'save'|'plot'|'regen'|'manual'|'create' · file: {name, path}
 *   sheet: {name, number, count} (model alanında number boş) · scales: [N…] (paftanın pencere ölçekleri)
 *   project: {project, location, owner, author, date} · custom: {ad: değer} · units (INSUNITS)
 *   resolve(fid) → {e, blocks} | null (nesne alanları)
 */
function evalNode(n, ctx, cached) {
  const now = ctx.now instanceof Date ? ctx.now : new Date();
  switch (n.key) {
    case 'DATE': return { text: ctx.reportDates && !n.fmt ? dateOut(todayIso(now)) : formatDate(now, n.fmt), cache: undefined };
    case 'SAVEDATE': case 'PLOTDATE': case 'CREATEDATE': {
      const own = (n.key === 'SAVEDATE' && ctx.event === 'save') || (n.key === 'PLOTDATE' && ctx.event === 'plot');
      let t = own ? now.getTime() : Number.isFinite(cached) ? cached : null;
      if (t == null) {
        if (n.key === 'PLOTDATE') return { text: '----', cache: undefined }; // henüz çizdirilmedi (AutoCAD gösterimi)
        t = now.getTime(); // ilk değerlendirme: oluşturma anı
      }
      const date = new Date(t);
      return { text: ctx.reportDates && !n.fmt ? dateOut(todayIso(date)) : formatDate(date, n.fmt), cache: t };
    }
    case 'FILENAME': case 'FILEBASE': case 'FILEPATH': case 'FILEDIR': return { text: formatFile(ctx.file, n.fmt) };
    case 'SHEETNAME': return { text: formatCase(ctx.sheet?.name ?? 'Model', n.fmt) };
    case 'PAGENO': {
      const value = String(ctx.sheet?.pageNo ?? ctx.sheet?.number ?? ''), own = ctx.sheet?.ownNo;
      const text = /^\d+$/.test(value) && /^0+$/.test(n.fmt) ? value.padStart(n.fmt.length, '0') : value;
      if (own) { have(ctx, `PAGENO:${ctx.sheet.name}`); return { text }; }
      return { text, cache: 0, miss: own === false && cached !== 0 && lacks(ctx, `PAGENO:${ctx.sheet.name}`), gone: own === false && cached !== 0 }; // önbellek 0: numara paftanın sırasıdır
    }
    case 'SHEETNUM': case 'SHEETCOUNT': {
      const v = n.key === 'SHEETNUM' ? ctx.sheet?.number : ctx.sheet?.count ?? 0;
      if (v == null || v === '') return { text: '' };
      return { text: formatNumber(v, parseNumberFormat(n.fmt, ctx, { syntax: n.syntax, prec: 0 })) };
    }
    case 'SCALE': return { text: formatScale(ctx.scales, n.fmt) };
    case 'PROJECT': {
      if (ctx.project?.project) { have(ctx, 'PROJECT'); return { text: formatCase(ctx.project.project, n.fmt) }; }
      // önbellek 0: yazı dosya adıdır, dosya adını izler
      return { text: formatCase(String(ctx.file?.name || '').replace(/\.(dwg|dxf|vcad)$/i, ''), n.fmt), cache: 0, miss: cached !== 0 && lacks(ctx, 'PROJECT'), gone: cached !== 0 };
    }
    case 'LOCATION': return meta(ctx, n, ctx.project?.location);
    case 'OWNER': return meta(ctx, n, ctx.project?.owner);
    case 'AUTHOR': return meta(ctx, n, ctx.project?.author || ctx.login);
    case 'PROJDATE': return ctx.reportDates && !n.fmt ? { text: dateOut(ctx.project?.date) } : meta(ctx, n, ctx.project?.date);
    case 'CUSTOM': {
      const c = ctx.custom || {}, id = `CUSTOM:${foldKey(n.arg)}`;
      const k = Object.keys(c).find((x) => foldKey(x) === foldKey(n.arg));
      if (k == null) return { text: BAD, miss: lacks(ctx, id), gone: true };
      have(ctx, id);
      return { text: formatCase(String(c[k] ?? ''), n.fmt) };
    }
    case 'OBJECT': {
      const v = objectValue(n, ctx);
      if (v == null) return { text: BAD, miss: absent(n, ctx) };
      if (typeof v === 'number') return { text: formatNumber(v, parseNumberFormat(n.fmt, ctx, { syntax: n.syntax, prec: OBJECT_PROPS[n.prop]?.num === 'angle' ? 0 : 2 })) };
      return { text: formatCase(v, n.fmt) };
    }
    case 'EXPR': {
      const v = exprValue(n, ctx, 0);
      if (v == null) return { text: BAD, miss: absent(n, ctx), gone: goneIn(n, ctx) };
      return { text: formatNumber(v, parseNumberFormat(n.fmt, ctx, { syntax: n.syntax, prec: 2 })) };
    }
    default: return { text: BAD };
  }
}

function objectValue(n, ctx) {
  const t = ctx.resolve?.(n.arg);
  if (!t?.e) return null;
  have(ctx, `OBJECT:${n.arg}`);
  return objectProperty(t.e, n.prop, { blocks: t.blocks, tag: n.tag });
}

/** Alanın sayısal ham değeri (ifade içinde): nesne sayısal özellikleri, pafta no/sayısı, iç içe ifade, sayı biçimli özel özellik */
function rawNumber(n, ctx, depth) {
  if (n.kind === 'object') { const v = objectValue(n, ctx); return typeof v === 'number' ? v : num(v); }
  if (n.kind === 'expr') return exprValue(n, ctx, depth + 1);
  if (n.key === 'SHEETNUM') return num(ctx.sheet?.number);
  if (n.key === 'SHEETCOUNT') return num(ctx.sheet?.count);
  return num(evalNode(n, ctx, undefined).text);
}
const num = (v) => { if (typeof v === 'number') return Number.isFinite(v) ? v : null; if (brokenDigits(String(v ?? ''))) return null; const s = String(v ?? '').trim().replace(/\s/g, ''); if (!s) return null; const x = Number(/,\d*$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s); return Number.isFinite(x) ? x : null; };

function exprValue(n, ctx, depth) {
  if (depth > 8) return null;
  let src = '';
  for (const p of n.parts || []) {
    if (p.lit != null) { src += p.lit; continue; }
    const v = rawNumber(p.node, ctx, depth);
    if (v == null) return null;
    src += `(${v})`;
  }
  return evalArithmetic(src);
}

/** Güvenli dört işlem: sayılar, + − * / ^ ( ), tekli eksi; sqrt/abs/round/min/max/pi. Hatalıysa null */
export function evalArithmetic(src) {
  if (String(src).split(/[^\d.\s]+/).some(brokenDigits)) return null; // "10 20" 1020 değildir
  const s = String(src).replace(/\s+/g, '');
  let i = 0;
  const peek = () => s[i];
  const fail = () => { throw new Error('ifade'); };
  const FN = { SQRT: Math.sqrt, ABS: Math.abs, ROUND: Math.round, FLOOR: Math.floor, CEIL: Math.ceil, MIN: Math.min, MAX: Math.max, KAREKOK: Math.sqrt, MUTLAK: Math.abs, YUVARLA: Math.round };
  function primary() {
    if (peek() === '(') { i++; const v = sum(); if (peek() !== ')') fail(); i++; return v; }
    if (peek() === '-') { i++; return -factor(); }
    if (peek() === '+') { i++; return factor(); }
    const m = /^(\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?/.exec(s.slice(i));
    if (m) { i += m[0].length; return +m[0]; }
    const w = /^[A-Za-z]+/.exec(s.slice(i));
    if (w) {
      const k = w[0].toUpperCase(); i += w[0].length;
      if (k === 'PI') return Math.PI;
      const f = FN[k]; if (!f || peek() !== '(') fail(); i++;
      const args = [sum()]; while (peek() === ',') { i++; args.push(sum()); }
      if (peek() !== ')') fail(); i++;
      return f(...args);
    }
    return fail();
  }
  function factor() { const b = primary(); if (peek() === '^') { i++; return b ** factor(); } return b; }
  function prod() { let v = factor(); while (peek() === '*' || peek() === '/') { const op = s[i++]; const r = factor(); v = op === '*' ? v * r : v / r; } return v; }
  function sum() { let v = prod(); while (peek() === '+' || peek() === '-') { const op = s[i++]; const r = prod(); v = op === '+' ? v + r : v - r; } return v; }
  try { const v = sum(); if (i !== s.length || !Number.isFinite(v)) return null; return v; } catch { return null; }
}

/** Son değerin alanlara düşen parçaları; tek türlü bölünemiyorsa null (yazı bütünüyle kalır) */
function storedValues(parts, stored) {
  const n = parts.filter((p) => p.node).length;
  if (n > 4) return null;
  const cut = (any) => new RegExp('^' + parts.map((p) => (p.lit != null ? p.lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : any)).join('') + '$').exec(stored)?.slice(1);
  const a = cut('([^]*?)'), b = cut('([^]*)');
  return a && b && a.every((x, i) => x === b[i]) ? a : null;
}
const joinValues = (parts, vals) => { let i = 0; return parts.map((p) => (p.lit != null ? p.lit : vals[i++])).join(''); };
/** … bölünemiyorsa yazıyla birlikte tutulan parçalar (_fldp; yazıyla tutmuyorsa sayılmaz) */
const valuesOf = (parts, stored, pieces) => storedValues(parts, stored) || (Array.isArray(pieces) && pieces.length === parts.filter((p) => p.node).length && pieces.every((x) => typeof x === 'string') && joinValues(parts, pieces) === stored ? pieces : null);

/** Kaynak yazısı tutulan alan: değeri proje bilgisinden, özel özellikten ya da sayfa numarasından gelir */
const keepsSource = (n) => n.key === 'PAGENO' || usesProject([{ node: n }]);
/** Dosya adını / pafta sırasını izleyen alan (önbellek 0) */
const follows = (n, cached) => cached === 0 && (n.key === 'PROJECT' || n.key === 'PAGENO');
/** Kaynak yazısı tutulan yazıda, dosyadan metin gelmemiş öteki alanlar da yazılır ('' ya da 0): yazı sonradan bölünemese de hangi metnin dosyadan geldiği bellidir */
const fillSource = (nodes, src, texts, none) => { if (src.some((x) => x != null)) nodes.forEach((n, i) => { if (src[i] == null && keepsSource(n) && none(n, i)) src[i] = texts[i] ? 0 : ''; }); };
/**
 * Dosyadan okunan yazının kaynak metinleri: alan başına metin, 0 (dosyadan metin gelmedi: boş / dosya adı / sıra) ya da null (bilinmiyor); tek türlü
 * bölünemeyen yazıda bütün metin. saved: dosyadaki _flds (yazıya proje değeri yazılmışsa ondan önceki metin). Tutulacak metin yoksa null
 */
function sourceOf(template, stored, cache, saved, pieces = null) {
  if (typeof saved === 'string') return saved;
  const parts = splitFields(template), nodes = parts.filter((p) => p.node).map((p) => p.node), old = valuesOf(parts, stored, pieces);
  if (!nodes.some(keepsSource)) return null;
  if (!old) return Array.isArray(saved) && nodes.every((n, i) => !keepsSource(n) || typeof saved[i] === 'string' || saved[i] === 0) ? nodes.map((n, i) => saved[i] ?? null) : nodes.every((n, i) => !keepsSource(n) || follows(n, cache?.[i])) ? null : stored || null;
  const src = nodes.map((n, i) => {
    const s = Array.isArray(saved) ? saved[i] : null;
    if (typeof s === 'string' || s === 0) return s;
    return keepsSource(n) && !follows(n, cache?.[i]) && old[i] && old[i] !== BAD ? old[i] : null;
  });
  fillSource(nodes, src, old, (n, i) => !old[i] || old[i] === BAD || follows(n, cache?.[i]));
  return src.some((x) => x != null) ? src : null;
}

/** MTEXT içinde değer: ters bölü, süslü parantez ve satır sonu kaçışlanır */
const mtextEscape = (s) => String(s).replace(/\\/g, '\\\\').replace(/[{}]/g, (c) => '\\' + c).replace(/\r?\n/g, '\\P');

/**
 * Şablonu değerlendirir. cache: önceki değerlendirmenin alan başına önbelleği (dizi) — kayıt/çizdirme tarihleri.
 * stored: şablonun yazıdaki son değeri — kaynağı bilinmeyen alan (miss) bu değerdeki metniyle kalır.
 * source: dosyadan gelen metin (_flds) — projenin değer vermediği alan (gone) bu metni yazar.
 * pieces: stored bölünemiyorsa alanlara düşen parçaları (_fldp); dönen pieces yeni yazınınki (bölünebiliyorsa null).
 * @returns {{text:string, cache:any[]|null, source:(string|any[]|null), pieces:(string[]|null), bad:number, count:number}}
 */
export function evaluateTemplate(template, ctx = {}, { mtext = false, cache = null, stored = null, source = null, pieces = null } = {}) {
  const parts = splitFields(template), nodes = parts.filter((p) => p.node).map((p) => p.node);
  const outCache = [], vals = [], miss = [], gone = [];
  const join = (v) => joinValues(parts, v);
  for (const [i, n] of nodes.entries()) {
    let r;
    try { r = evalNode(n, ctx, Array.isArray(cache) ? cache[i] : undefined); } catch { r = { text: BAD }; }
    outCache[i] = r.cache ?? null;
    vals.push(mtext ? mtextEscape(r.text) : String(r.text).replace(/\r?\n/g, ' ')); miss.push(!!r.miss); gone.push(!!r.gone);
  }
  const text = join(vals), done = (tx, src, c = outCache) => ({ text: tx, cache: c?.some((x) => x != null) ? c : null, source: typeof src === 'string' || src?.some((x) => x != null) ? src : null, pieces: tx === join(vals) && !storedValues(parts, tx) ? [...vals] : null, bad: vals.filter((v) => v === BAD).length, count: nodes.length });
  // DXF / DWG'de dosya adıyla aynı olan, önbelleksiz PROJE yazısı proje adının kendisi olabilir: dosya adını izlemez
  if (stored && ctx.opened?.has(DXF)) nodes.forEach((n, i) => { if (miss[i] && n.key === 'PROJECT') outCache[i] = null; });
  if (typeof source === 'string') { // bölünemeyen yazı: eksik değer varken bütünüyle dosyadaki hâli
    if (miss.some(Boolean) && stored) return { ...done(stored, stored, cache), bad: 0 };
    return gone.some(Boolean) ? { ...done(source, source, cache), bad: 0 } : done(text, source);
  }
  const old = stored != null && nodes.some((n, i) => miss[i] || keepsSource(n)) ? valuesOf(parts, stored, pieces) : null;
  const src = nodes.map((_, i) => source?.[i] ?? null);
  // boş kalmış yazı da değerdir: "####" onun yerine geçmez (ör. revizyon satırının boş KONTROL hücresi)
  const hold = stored != null && (stored || text.includes(BAD)) && miss.some(Boolean);
  // bölünemeyen yazı bütünüyle kalır; eksik alanların hepsinin dosyadaki metni biliniyorsa bölmek gerekmez (girilen öteki değerler görünür)
  if (hold && !old && miss.some((m, i) => m && src[i] == null)) return { ...done(stored, gone.some(Boolean) ? stored : src, cache), bad: 0 };
  nodes.forEach((n, i) => {
    if (hold && old && miss[i]) {
      vals[i] = old[i]; if (text !== stored || typeof src[i] === 'string') outCache[i] = null; // dosyadaki metin dosya adıyla aynı olsa da onu izlemez
      if (gone[i] && old[i] && old[i] !== BAD && !follows(n, outCache[i])) src[i] = old[i]; // dosyadaki metin: sonradan girilen değer geri alınınca döner
    } else if (gone[i]) { if (typeof src[i] === 'string') { vals[i] = src[i]; outCache[i] = null; } } // proje değer vermiyor: dosyadaki metin
    else if (src[i] == null && old && keepsSource(n) && ((follows(n, cache?.[i]) && !follows(n, outCache[i])) || old[i] === BAD)) src[i] = 0; // ilk kez değer geliyor; önceki yazı dosyadan gelen metin değildi
    else if (src[i] == null && old && old[i] === '' && keepsSource(n) && vals[i]) src[i] = '';
  });
  fillSource(nodes, src, vals, (n, i) => gone[i] || follows(n, outCache[i]));
  return done(join(vals), src);
}

// ------------------------------------------------------------------ alan taşıyıcıları (TEXT, MTEXT, INSERT öznitelikleri)

export const holderText = (h) => { const t = h?.text && typeof h.text === 'object' ? h.text.text : h?.text; return typeof t === 'string' ? t : ''; };
export function setHolderText(h, s) { if (h.text && typeof h.text === 'object') h.text.text = s; else h.text = s; }
const norm = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Varlığın alan taşıyabilen metinleri: [{h, mtext, tag?}] */
export function holdersOf(e) {
  if (!e) return [];
  if (e.type === 'TEXT') return [{ h: e, mtext: false }];
  if (e.type === 'MTEXT') return [{ h: e, mtext: true }];
  if (e.type === 'INSERT' && Array.isArray(e.attribs)) return e.attribs.filter((a) => a && a.type === 'ATTRIB').map((a) => ({ h: a, mtext: false, tag: a.tag }));
  return [];
}
/** Varlıkta alan var mı */
export const hasFields = (e) => holdersOf(e).some(({ h }) => typeof h._fld === 'string');

const clearField = (h) => { delete h._fld; delete h._fldv; delete h._fldc; delete h._flds; delete h._fldp; };
/** Değerlendirme sonucunun yazı dışındaki bölümü */
const putResult = (h, r, keep = false) => {
  // keep: açılan DXF / DWG'de yazı aynı kaldıysa kayda parça eklenmez (açılış alan kaydını değiştirmez, "özgün sürüm" kaydı reddedilmez)
  if (!r.pieces) delete h._fldp; else if (h._fldp || !keep || r.text !== h._fldv) h._fldp = r.pieces;
  if (r.cache) h._fldc = r.cache; else delete h._fldc; if (r.source != null) h._flds = r.source; else delete h._flds; h._fldv = r.text; };

/**
 * Taşıyıcıyı şablonla eşitler:
 *  - yazıda alan kodu varsa (ör. TEXT komutuyla "%<TARIH>%" yazıldı) alana dönüştürülür;
 *  - yazı elle değiştirildiyse (son değerden farklı): yeni metin alan kodu içeriyorsa yeni şablon olur, şablonun
 *    şimdiki değerine eşitse alan korunur, değilse alan düz metne çevrilir (AutoCAD'de alanın üzerine yazmak gibi);
 *  - evaluate=true ise değer yeniden hesaplanır (FIELDEVAL olayı).
 * @returns {'none'|'same'|'updated'|'converted'|'dropped'} — 'updated'/'converted'/'dropped' yazının değiştiği (yeniden çizim) durumlar
 */
export function syncHolder(h, ctx, { mtext = false, evaluate = true } = {}) {
  const raw = holderText(h);
  let converted = false, stored = h._fldv;
  if (typeof h._fld === 'string') {
    if (h._fldv == null || norm(raw) !== norm(h._fldv)) {
      if (isFieldTemplate(raw)) { if (raw !== h._fld) { delete h._fldc; delete h._flds; delete h._fldp; stored = null; } h._fld = raw; converted = true; }
      else {
        const r = evaluateTemplate(h._fld, ctx, { mtext, cache: h._fldc, stored: h._fldv, source: h._flds, pieces: h._fldp });
        if (norm(r.text) !== norm(raw)) { clearField(h); return 'dropped'; }
        h._fldv = raw;
      }
    }
  } else if (isFieldTemplate(raw)) { h._fld = raw; delete h._fldc; delete h._flds; delete h._fldp; converted = true; }
  else return 'none';
  if (!evaluate && !converted) {
    if (ctx.event === 'open' && h._flds == null) { const { source } = evaluateTemplate(h._fld, ctx, { mtext, cache: h._fldc, stored, pieces: h._fldp }); if (source != null) h._flds = source; } // açılışta güncelleme kapalı: dosyadaki metin yine tutulur
    return 'same';
  }
  const r = evaluateTemplate(h._fld, ctx, { mtext, cache: h._fldc, stored, source: h._flds, pieces: h._fldp });
  putResult(h, r, !!ctx.opened?.has(DXF));
  if (r.text !== raw) { setHolderText(h, r.text); return converted ? 'converted' : 'updated'; }
  return converted ? 'converted' : 'same';
}

/** Taşıyıcıya şablon atar ve değerlendirir (FIELD komutu); boş/alan içermeyen şablon alanı kaldırır */
export function applyTemplate(h, template, ctx, { mtext = false } = {}) {
  if (!isFieldTemplate(template)) { clearField(h); setHolderText(h, String(template ?? '')); return false; }
  const same = h._fld === template, cache = same ? h._fldc : null, stored = same ? h._fldv : null, source = same ? h._flds : null, pieces = same ? h._fldp : null;
  h._fld = template;
  const r = evaluateTemplate(template, ctx, { mtext, cache, stored, source, pieces });
  putResult(h, r);
  setHolderText(h, r.text);
  return true;
}

// ------------------------------------------------------------------ çizim geneli güncelleme

/** Model + paftalar: [{doc|null, ents?, layout|null, index}] (paftanın kâğıt dokümanı henüz kurulmadıysa ham varlık listesi) */
export function spacesOf(modelDoc) {
  const out = [{ doc: modelDoc, layout: null, index: -1 }];
  (modelDoc.layouts || []).forEach((L, i) => out.push(L._doc ? { doc: L._doc, layout: L, index: i } : { doc: null, ents: L.entities || [], layout: L, index: i }));
  return out;
}
/** Alandaki her varlık için fn(e, it|null) — ara dizi ayırmadan (büyük çizimlerde her değişiklikten sonra çalışır) */
function eachEntity(sp, fn) {
  if (sp.doc) { for (const it of sp.doc.items.values()) if (it?.e) fn(it.e, it); } else for (const e of sp.ents) if (e) fn(e, null);
}
/** Alan taşıyabilecek tür mü (hızlı eleme) */
const mayHold = (e) => e.type === 'TEXT' || e.type === 'MTEXT' || (e.type === 'INSERT' && e.attribs?.length > 0);

/** Ortam: eklenti bağlam sağlayıcısını ve FIELDEVAL'i buraya koyar (testlerde varsayılanlar) */
export const fieldEnv = {
  /** () => {file:{name,path}, project:{…}, custom:{…}, login} */
  base: null,
  mask: DEFAULT_FIELDEVAL,
  /** güncelleme sonrası (plugin: yeniden çizim, alan listesi) */
  after: null,
};

/** Paftanın bağlamı: pafta adı/no/sayısı ve pencere ölçekleri */
export function contextFor(modelDoc, sp, base = {}, extra = {}) {
  const n = (modelDoc.layouts || []).length;
  const unitMm = unitToMeter(modelDoc.units) * 1000;
  return {
    now: new Date(), file: { name: modelDoc.name || '', path: null }, project: {}, custom: {}, login: '',
    ...base, ...extra, opened: openedMemo.get(modelDoc), units: modelDoc.units ?? 4, unitCfg: unitsOf(modelDoc),
    sheet: sp.layout ? { name: sp.layout.name, number: sp.index + 1, pageNo: sheetMeta(modelDoc.vcRefdes, sp.layout.name, sp.index).pageNo, ownNo: modelDoc.vcRefdes?.sheets?.[sp.layout.name]?.pageNo ? true : openedMemo.get(modelDoc)?.sheets.has(sp.layout) ? false : undefined, count: n } : { name: 'Model', number: '', count: n },
    scales: sp.layout ? viewportScales(sp.layout.viewports, unitMm / layoutPageUnitMm(modelDoc, sp.layout.name)) : [],
  };
}

/** Dokümanın alanı (model ya da pafta) — contextFor için */
export function spaceOfDoc(modelDoc, doc) {
  if (!doc || doc === modelDoc) return { doc: modelDoc, layout: null, index: -1 };
  const i = (modelDoc.layouts || []).findIndex((L) => L._doc === doc);
  return i < 0 ? { doc, layout: null, index: -1 } : { doc, layout: modelDoc.layouts[i], index: i };
}

/**
 * Nesne kimliği (_fid) çözücüsü: model + paftalar. Kopyalanmış hedeflerdeki yinelenen kimlikler temizlenir
 * (kimlik modelde / ilk alanda ve aynı alanda küçük nesne kimliğinde kalır).
 * @returns {(fid) => {e, it, sp, blocks} | null}
 */
export function fieldResolver(modelDoc, spaces = spacesOf(modelDoc)) {
  const index = new Map();
  for (const sp of spaces) eachEntity(sp, (e, it) => {
    if (typeof e._fid !== 'string') return;
    const prev = index.get(e._fid);
    if (prev) {
      if (it && prev.it && prev.sp === sp && it.id < prev.it.id) { delete prev.e._fid; index.set(e._fid, { e, it, sp, blocks: modelDoc.blocks }); } else delete e._fid;
      return;
    }
    index.set(e._fid, { e, it, sp, blocks: modelDoc.blocks });
  });
  return (id) => index.get(String(id ?? '').trim()) || null;
}

/** Tüm alan kimlikleri (yeni kimlik üretirken çakışmasın) */
export function takenFids(modelDoc) {
  const s = new Set();
  for (const sp of spacesOf(modelDoc)) eachEntity(sp, (e) => { if (typeof e._fid === 'string') s.add(e._fid); });
  return s;
}

/** Kalıcı alan kimliği (nesne alanlarının hedefi) */
export function makeFid(taken = new Set()) {
  let id;
  do id = 'F' + Date.now().toString(36).toUpperCase().slice(-5) + Math.floor(Math.random() * 36 ** 3).toString(36).toUpperCase().padStart(3, '0'); while (taken.has(id));
  return id;
}

/**
 * commit() başında: nesne ile onu gösteren alan birlikte kopyalandıysa kopyadaki alan kopya nesneyi izler (yoksa kopya odanın etiketi özgün odanın
 * alanını yazmayı sürdürür). Yalnız biri kopyalandıysa bir şey değişmez: alan özgün nesneyi izler. changes yerinde güncellenir.
 */
export function followCopiedTargets(modelDoc, changes) {
  const adds = (changes || []).filter((c) => c && c.before == null && c.after?._srcUid), seen = new Map();
  const nth = (c) => { const n = seen.get(c.after._srcUid) || 0; seen.set(c.after._srcUid, n + 1); return n; }; // DİZİ: kaynağın kaçıncı kopyası
  const text = [], target = new Map(); // kimlik → [kopya sırasıyla kopya nesneler]
  for (const c of adds) {
    const n = nth(c);
    if (typeof c.after._fid === 'string') { if (!target.has(c.after._fid)) target.set(c.after._fid, []); target.get(c.after._fid)[n] = c; }
    if (hasFields(c.after)) text.push([c, n]);
  }
  if (!target.size || !text.length) return;
  let taken = null;
  const fresh = new Map(); // kopya nesne → yeni kimlik
  for (const [c, n] of text) for (const { h } of holdersOf(c.after)) {
    if (typeof h._fld !== 'string') continue;
    for (const id of referencedIds(h._fld)) {
      const to = target.get(id)?.[n];
      if (!to) continue;
      if (!fresh.has(to)) { taken ||= takenFids(modelDoc); const f = makeFid(taken); taken.add(f); fresh.set(to, f); }
      h._fld = h._fld.replace(/[A-Za-z0-9_-]+/g, (w) => (w === id ? fresh.get(to) : w));
    }
  }
  for (const [c, f] of fresh) c.after._fid = f;
}

/**
 * commit() başında: başka çizimden yapıştırılan (ya da kopyalanan) yazıda, bu projenin değer vermediği alanın metni kaynak yazı olarak tutulur; bu
 * çizimde o bilgi daha önce girilip silinmiş olsa da yapıştırılan antet boşalmaz. Pafta numarası yeni yerinin sırasıdır, tutulmaz. base: bağlamı veren
 * işlev; yalnız alanlı kopyada çağrılır (projede boş kayıt oluşturur).
 */
export function keepPastedText(modelDoc, doc, changes, base = () => ({})) {
  let ctx = null;
  for (const c of changes || []) if (c?.before == null && c?.after?._srcUid) for (const { h, mtext } of holdersOf(c.after)) {
    if (typeof h._fld !== 'string' || h._flds != null || !usesProject(splitFields(h._fld))) continue;
    if (!ctx) { ctx = contextFor(modelDoc, spaceOfDoc(modelDoc, doc), base(), { event: 'regen' }); ctx.sheet = { ...ctx.sheet, ownNo: undefined }; }
    const { source } = evaluateTemplate(h._fld, { ...ctx, opened: new Set() }, { mtext, cache: h._fldc, stored: h._fldv, pieces: h._fldp });
    if (source != null) h._flds = source;
  }
}

const drawings = new WeakMap(); // model belgesi → bu oturumdaki çizim kimliği (çizim açılınca yenilenir)
/** Panoya yazılan çizim kimliği: yapıştırılan alan aynı çizimden mi geliyor (belge UID'si şablondan türeyen dosyalarda ortaktır) */
export const drawingKey = (doc) => { const m = doc?._model || doc; if (!drawings.has(m)) drawings.set(m, newUid()); return drawings.get(m); };
/**
 * Başka çizimden gelen varlık: o çizimin dosyasındaki eski metin değil, kopyalanırken görünen yazı kaynak yazıdır (bu çizim değer vermediği sürece
 * görünür). Pafta numarası yeni yerinin sırasıdır, tutulmaz.
 */
export function adoptShownText(e) {
  for (const { h } of holdersOf(e)) {
    if (typeof h._fld !== 'string' || (h._flds == null && !usesProject(splitFields(h._fld)))) continue;
    let src = sourceOf(h._fld, h._fldv ?? holderText(h), h._fldc, null, h._fldp);
    if (Array.isArray(src)) { const nodes = splitFields(h._fld).filter((p) => p.node); src = src.map((x, i) => (nodes[i].node.key === 'PAGENO' ? null : x)); if (!src.some((x) => x != null)) src = null; }
    if (src != null) h._flds = src; else delete h._flds;
  }
}

/**
 * Tüm çizimde alanları günceller (model + paftalar). event FIELDEVAL maskesinde değilse yalnız dönüştürme/elle değişiklik
 * denetimi yapılır. 'manual' ve 'create' her zaman değerlendirir. Kopyalanmış hedeflerdeki yinelenen _fid'ler (küçük kimlik kalır) temizlenir.
 * keepProject: proje verisi bilinmiyor (PUBLISH'e eklenen çizim): proje alanı içeren yazılar dosyadaki değerleriyle kalır.
 * track: yazısı aynı kalıp yalnız kaydı (bağ, kaynak yazı) değişen alanlar da sayılır (rebound).
 * @returns {{fields:number, changed:number, rebound:number, dropped:number, bad:number, items:Map<doc, Set<id>>}}
 */
export function updateAllFields(modelDoc, { event = 'regen', base = null, mask = null, only = null, now = null, keepProject = false, track = false } = {}) {
  const m = mask ?? fieldEnv.mask;
  const evaluate = event === 'manual' || event === 'create' || !!((EVAL_BITS[event] || 0) & m);
  const spaces = spacesOf(modelDoc);
  const b = base || fieldEnv.base?.() || {};
  const resolve = fieldResolver(modelDoc, spaces);
  const rep = { fields: 0, changed: 0, objects: 0, rebound: 0, dropped: 0, bad: 0, items: new Map() };
  const t = now || new Date();
  for (const sp of spaces) {
    const ctx = contextFor(modelDoc, sp, b, { now: t, event, resolve });
    const ids = new Set();
    eachEntity(sp, (e, it) => {
      if (!mayHold(e) || (only && it && !only.has(it.id))) return;
      let touched = false, has = false;
      for (const { h, mtext } of holdersOf(e)) {
        const was = track && typeof h._fld === 'string' ? JSON.stringify(holderPayload(h)) : null;
        const st = syncHolder(h, ctx, { mtext, evaluate: evaluate && !(keepProject && typeof h._fld === 'string' && usesProject(splitFields(h._fld))) });
        if (st === 'none') continue;
        if (st === 'dropped') { rep.dropped++; touched = true; continue; }
        has = true; rep.fields++;
        if (st === 'updated' || st === 'converted') { rep.changed++; touched = true; } else if (was != null && was !== JSON.stringify(holderPayload(h))) rep.rebound++;
        if (String(h._fldv).includes(BAD)) rep.bad++;
      }
      if (has && it) ids.add(it.id);
      if (touched) rep.objects++;
      if (touched && it && sp.doc) sp.doc._build(it);
    });
    if (sp.doc) rep.items.set(sp.doc, ids);
  }
  fieldEnv.after?.(rep, event);
  return rep;
}

// ------------------------------------------------------------------ DXF: XDATA ile şablon taşıma

const CHUNK = 240;
/**
 * JSON → yalnız ASCII (DXF 8 bit dizgisi): ASCII dışı karakterler \uXXXX, boşluklar   (parça başı/sonu boşlukları
 * okuyucularda kırpılabilir), dizgideki '\U+' de U olur (DXF \U+XXXX kaçışıyla karışmaz). JSON dışında boşluk yoktur.
 */
const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  .replace(/\\\\U\+/g, '\\\\\\u0055+').replace(/ /g, '\\u0020')
  // '^' de ^ olur: DXF dizgisinde ^ + denetim harfi (ör. ^J) okuyucularda denetim karakterine çözülür, JSON bozulurdu
  .replace(/\^/g, '\\u005e');

const holderPayload = (h) => { const o = { f: h._fld }; if (h._fldv != null) o.v = h._fldv; if (Array.isArray(h._fldc)) o.c = h._fldc; if (h._flds != null) o.s = h._flds; if (Array.isArray(h._fldp)) o.p = h._fldp; return o; };

/** Varlığın taşınacak alan verisi (yoksa null): {f,v,c,s,p} (TEXT/MTEXT), {a:{ETİKET:{f,v,c,s,p}}} (INSERT), id (hedef kimliği) */
export function fieldPayload(e) {
  if (!e) return null;
  const o = {};
  if ((e.type === 'TEXT' || e.type === 'MTEXT') && typeof e._fld === 'string') Object.assign(o, holderPayload(e));
  if (e.type === 'INSERT') {
    const a = {};
    for (const x of e.attribs || []) if (x?.type === 'ATTRIB' && typeof x._fld === 'string' && x.tag) a[x.tag] = holderPayload(x);
    if (Object.keys(a).length) o.a = a;
  }
  if (typeof e._fid === 'string' && e._fid) o.id = e._fid;
  return Object.keys(o).length ? o : null;
}

/** Alan verisi → DXF XDATA grup çiftleri [[1001, APPID], [1000, 'VCF1'], [1000, parça]…] */
export function fieldXdataPairs(payload) {
  const s = asciiJson(payload);
  const out = [[1001, FIELD_APPID], [1000, 'VCF1']];
  for (let i = 0; i < s.length; i += CHUNK) out.push([1000, s.slice(i, i + CHUNK)]);
  return out;
}

/** LibreDWG'den okunan varlığın VOLTCAD_FIELD XDATA'sı → alan verisi (take: kayıt e.xdata'dan çıkarılır) */
export function readFieldXdata(e, take = false) {
  if (!Array.isArray(e?.xdata)) return null;
  splitOwnXdata(e);
  const i = e.xdata.findIndex((x) => decodeAppName(x?.appName).toUpperCase() === FIELD_APPID);
  if (i < 0) return null;
  const vals = (e.xdata[i].value || []).filter((v) => v?.code === 1000).map((v) => String(v.value ?? ''));
  if (take) e.xdata.splice(i, 1);
  if (vals[0] !== 'VCF1') return null;
  try { const o = JSON.parse(vals.slice(1).join('')); return o && typeof o === 'object' ? o : null; } catch { return null; }
}

const putHolder = (h, d) => {
  if (!d || typeof d.f !== 'string' || !isFieldTemplate(d.f)) return false;
  h._fld = d.f;
  if (typeof d.v === 'string') h._fldv = d.v; else h._fldv = holderText(h);
  if (Array.isArray(d.c)) h._fldc = d.c.map((x) => (Number.isFinite(x) ? x : null));
  const parts = Array.isArray(d.p) ? splitFields(d.f) : null;
  if (parts && !storedValues(parts, h._fldv) && valuesOf(parts, h._fldv, d.p)) h._fldp = [...d.p]; else delete h._fldp;
  const src = sourceOf(d.f, h._fldv, h._fldc, d.s, h._fldp);
  if (src != null) h._flds = src;
  return true;
};
/** Alan verisini varlığa uygular; uygulanan alan sayısı */
export function applyFieldPayload(e, p) {
  if (!p || typeof p !== 'object') return 0;
  let n = 0;
  if ((e.type === 'TEXT' || e.type === 'MTEXT') && putHolder(e, p)) n++;
  if (e.type === 'INSERT' && p.a && typeof p.a === 'object') for (const x of e.attribs || []) if (x?.type === 'ATTRIB' && p.a[x.tag] && putHolder(x, p.a[x.tag])) n++;
  if (typeof p.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(p.id)) { e._fid = p.id; n++; }
  return n;
}

/** Geçiş verisindeki (e._pass, src/dxfpass.js) alan kaydı bırakılır: güncelini fieldDxfWriter yazar, yoksa her kayıtta nesneye bir eski kopya daha eklenirdi */
function dropCarried(e) {
  if (!e?._pass?.xd) return;
  let on = true; const xd = e._pass.xd.filter(([c, v]) => { if (c === 1001) on = String(v).toUpperCase() !== FIELD_APPID; return on; });
  if (xd.length) e._pass.xd = xd; else delete e._pass.xd;
}
/** Yükleme kancası: model ve pafta varlıklarındaki alan verisini geri yükler */
export function restoreFieldsFromDxf(doc) {
  let n = 0;
  noteOpened(doc, true);
  const each = (e) => { const p = readFieldXdata(e, true); if (p) { n += applyFieldPayload(e, p); dropCarried(e); } };
  for (const it of doc.items.values()) each(it.e);
  for (const L of doc.layouts || []) for (const e of L.entities || []) each(e);
  return n;
}

/** Şablon dosya adına bağlı mı: DOSYA/DOSYAADI/DOSYAYOLU/KLASOR, proje adı boşsa dosya adını alan PROJE (iç içe ifadeler dahil) */
const usesFile = (nodes) => nodes.some((n) => n && (n.kind === 'file' || n.key === 'PROJECT' || (n.parts && usesFile(n.parts.map((p) => p.node)))));
/**
 * Çizimde (model + paftalar) dosya adına bağlı alan var mı. Masaüstünde kayıt hedefi DXF yazıldıktan sonra (diyalogla)
 * belli olur; böyle bir alan varsa DXF kaydedilen dosyanın adıyla yeniden yazılır (eklenti: registerSavePathHook).
 */
export function usesFileFields(modelDoc) {
  for (const sp of spacesOf(modelDoc)) {
    let hit = false;
    eachEntity(sp, (e) => { if (!hit && mayHold(e)) for (const { h } of holdersOf(e)) if (typeof h._fld === 'string' && usesFile(fieldNodes(h._fld))) hit = true; });
    if (hit) return true;
  }
  return false;
}

/** Kayıttan önce: alanlar 'save' olayıyla güncellenir (DXF 2000+ yazıcısı ilk varlıkta, .vcad ve DXF R12'de src/savedrawing.js çağırır) */
export function fieldsBeforeSave(doc) {
  if (!openedMemo.has(doc)) { // WBLOCK / pafta şablonu: açık çizimden kurulan geçici belge de yazıyı korur
    const key = drawings.get(doc);
    noteOpened(doc); if (key) drawings.set(doc, key); // yeni çizimi kaydetmek onu başka çizim yapmaz: önce kopyalanan yine kendi nesnesidir
  }
  try { updateAllFields(doc, { event: 'save' }); } catch (err) { console.warn('Alan güncellemesi (kayıt) başarısız', err); }
}

const writeState = new WeakMap();
/** Yazımın durumu; ilk çağrıda alanlar güncellenir */
function beginWrite(w) {
  let st = writeState.get(w);
  if (!st) {
    st = { busy: new Set(), n: 0 };
    writeState.set(w, st);
    fieldsBeforeSave(w.doc);
  }
  return st;
}
/**
 * DXF 2004 yazıcısı: (1) her yazımın ilk çağrısında çizimdeki alanlar 'save' olayıyla güncellenir (KAYITTARIHI vb.);
 * (2) alanlı varlık yazıldıktan sonra kendi grup kodlarının sonuna VOLTCAD_FIELD XDATA'sı eklenir (ATTRIB/SEQEND'den önce).
 */
export function fieldDxfWriter(e, owner, w) {
  const st = beginWrite(w);
  if (w.inBlockDef || st.busy.has(e)) return false;
  const payload = fieldPayload(e);
  if (!payload) return false;
  const arr = w.out.a, start = arr.length;
  st.busy.add(e);
  try { w.writeEnt(e, owner); } finally { st.busy.delete(e); }
  if (w.out.a !== arr || arr.length === start || arr[start][0] !== 0) return true;
  let j = start + 1;
  while (j < arr.length && arr[j][0] !== 0) j++;
  arr.splice(j, 0, ...fieldXdataPairs(payload).map(([c, v]) => [c, String(v)]));
  st.n++;
  return true;
}

fieldDxfWriter.prepare = beginWrite; // değişmeyen varlıklar belirlenmeden önce çağrılır (dxf2004.js): alan güncellemesi varlığı değiştirebilir

/** Yazım sonu: APPID kaydı (yalnız alan yazıldıysa) */
export function fieldDxfFinalizer(w) {
  const st = writeState.get(w);
  if (!st?.n) return;
  const t = w.tableRange('APPID');
  for (let i = t.s; i < t.e; i++) if (w.P[i][0] === 2 && String(w.P[i][1]).toUpperCase() === FIELD_APPID) return;
  w.addRecords('APPID', [[[0, 'APPID'], [5, w.H()], [330, t.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, FIELD_APPID], [70, '0']]]);
}

// ------------------------------------------------------------------ arayüz için katalog / kod üretimi

/** FIELD iletişim kutusu kataloğu: {cat, key, label, kind} — key VoltCAD adıdır */
export const FIELD_CATALOG = [
  { cat: t('Tarih ve saat'), key: 'TARIH', label: t('Tarih (bugün)'), canon: 'DATE' },
  { cat: t('Tarih ve saat'), key: 'KAYITTARIHI', label: t('Kayıt tarihi (DXF kaydında güncellenir)'), canon: 'SAVEDATE' },
  { cat: t('Tarih ve saat'), key: 'CIZIMTARIHI', label: t('Yazdırma tarihi (PDF / PUBLISH)'), canon: 'PLOTDATE' },
  { cat: t('Belge'), key: 'DOSYA', label: t('Dosya adı'), canon: 'FILENAME' },
  { cat: t('Pafta'), key: 'PAFTA', label: t('Pafta adı'), canon: 'SHEETNAME' },
  { cat: t('Pafta'), key: 'PAFTANO', label: t('Pafta no'), canon: 'SHEETNUM' },
  { cat: t('Pafta'), key: 'SAYFANO', label: t('Sayfa no'), canon: 'PAGENO' },
  { cat: t('Pafta'), key: 'PAFTASAYISI', label: t('Toplam pafta sayısı'), canon: 'SHEETCOUNT' },
  { cat: t('Pafta'), key: 'OLCEK', label: t('Pencere ölçeği (1/N)'), canon: 'SCALE' },
  { cat: t('Proje'), key: 'PROJE', label: t('Proje adı'), canon: 'PROJECT' },
  { cat: t('Proje'), key: 'YER', label: t('Yer / ada-parsel'), canon: 'LOCATION' },
  { cat: t('Proje'), key: 'YAPISAHIBI', label: t('Yapı sahibi'), canon: 'OWNER' },
  { cat: t('Proje'), key: 'MUELLIF', label: t('Müellif / hazırlayan'), canon: 'AUTHOR' },
  { cat: t('Proje'), key: 'PROJETARIHI', label: t('Proje tarihi (rapor bilgisi)'), canon: 'PROJDATE' },
  { cat: t('Özel özellik'), key: 'OZEL', label: t('Özel çizim özelliği (DWGPROPS)'), canon: 'CUSTOM' },
  { cat: t('Nesne'), key: 'NESNE', label: t('Nesne özelliği (alan, uzunluk…)'), canon: 'OBJECT' },
  { cat: t('Formül'), key: 'HESAP', label: t('Formül (dört işlem, iç içe alanlar)'), canon: 'EXPR' },
];
export const fieldKind = (canon) => KEYS[canon]?.kind || null;

export const DATE_FORMATS = ['dd.MM.yyyy', 'd MMMM yyyy', 'd MMMM yyyy dddd', 'dd.MM.yy', 'yyyy-MM-dd', 'MMMM yyyy', 'dd.MM.yyyy HH:mm', 'HH:mm'];
export const FILE_FORMATS = [['%fn2', t('Ad ve uzantı')], ['%fn6', t('Yalnız ad (uzantısız)')], ['%fn3', t('Klasör ve ad (tam yol)')], ['%fn7', t('Tam yol, uzantısız')], ['%fn1', t('Yalnız klasör')]];
export const CASE_FORMATS = [['', t('Olduğu gibi')], ['%tc1', t('BÜYÜK HARF')], ['%tc2', t('küçük harf')], ['%tc3', t('İlk harf büyük')], ['%tc4', t('Başlık Biçimi')]];

/** AutoCAD karşılığı olan alanın AcVar/AcSm başlığı */
const ACAD_HEAD = { DATE: '\\AcVar Date', SAVEDATE: '\\AcVar SaveDate', PLOTDATE: '\\AcVar PlotDate', FILENAME: '\\AcVar Filename', SHEETNAME: '\\AcVar CTab', SHEETNUM: '\\AcSm Sheet.Number', SHEETCOUNT: '\\AcSm SheetSet.SheetCount', PROJECT: '\\AcVar Title', AUTHOR: '\\AcVar Author' };
export const hasAcadForm = (canon) => !!ACAD_HEAD[canon] || ['CUSTOM', 'OBJECT', 'EXPR'].includes(canon);

/**
 * Sayı biçim seçeneklerinden biçim dizgisi: {prec, unit ('m2'…), label, dsep}
 * VoltCAD: 'm2;2;+' · AutoCAD: '%lu2%pr2%ct8[1e-06]%ds44%ps[, m²]'
 */
export function numberFormatString({ prec = 2, unit = '', label = false, dsep = ',' } = {}, syntax = 'vc', units = 4) {
  if (syntax === 'acad') {
    let f = `%lu2%pr${prec}`;
    const k = foldKey(unit);
    if (k && (LEN_UNITS[k] || AREA_UNITS[k])) {
      const um = unitToMeter(units);
      const factor = LEN_UNITS[k] ? um / LEN_UNITS[k] : (um * um) / AREA_UNITS[k];
      if (factor !== 1) f += `%ct8[${+factor.toPrecision(12)}]`;
      if (label) f += `%ps[,${' ' + UNIT_LABEL[k]}]`;
    }
    if (dsep === ',') f += '%ds44';
    return f;
  }
  return [unit, String(prec), label && unit ? '+' : '', dsep === '.' ? '.' : ''].filter(Boolean).join(';');
}

/**
 * Alan kodu üretir. entry: FIELD_CATALOG öğesi; o: {fmt, arg (özel ad / nesne kimliği / ifade), prop, tag, syntax}
 */
export function buildFieldCode(entry, { fmt = '', arg = '', prop = 'AREA', tag = '', syntax = 'vc' } = {}) {
  const c = entry.canon;
  if (syntax === 'acad' && hasAcadForm(c)) {
    const f = fmt ? ` \\f "${fmt}"` : '';
    if (c === 'CUSTOM') return `%<\\AcVar CustomDP.${arg}${f}>%`;
    if (c === 'OBJECT') return `%<\\AcObjProp Object(%<\\_ObjId ${arg}>%).${OBJECT_PROPS[prop].acad}${prop === 'ATTRIBUTE' ? '.' + tag : ''}${f}>%`;
    if (c === 'EXPR') return `%<\\AcExpr ${arg}${f}>%`;
    return `%<${ACAD_HEAD[c]}${f}>%`;
  }
  const f = fmt ? `|${fmt}` : '';
  if (c === 'CUSTOM' || c === 'EXPR') return `%<${entry.key}:${arg}${f}>%`;
  if (c === 'OBJECT') return `%<${entry.key}:${arg}.${OBJECT_PROPS[prop].vc[0]}${prop === 'ATTRIBUTE' ? '.' + tag : ''}${f}>%`;
  return `%<${entry.key}${f}>%`;
}

/** Nesne türüne uygun özellikler */
export function propsForEntity(e) {
  if (!e) return [];
  const t = e.type;
  const out = [];
  if (entityAreaInfo(e)) out.push('AREA');
  if (['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'ARC', 'SPLINE', 'ELLIPSE'].includes(t)) out.push('LENGTH');
  if (['CIRCLE', 'ELLIPSE', 'HATCH'].includes(t) || (['LWPOLYLINE', 'POLYLINE2D'].includes(t) && (e.flag & 1))) out.push('PERIMETER');
  if (t === 'CIRCLE' || t === 'ARC') out.push('RADIUS', 'DIAMETER');
  if (t === 'LINE' || t === 'ARC' || t === 'TEXT' || t === 'MTEXT' || t === 'INSERT') out.push('ANGLE');
  if (['TEXT', 'MTEXT'].includes(t)) out.push('TEXT');
  if (t === 'INSERT') { out.push('NAME'); if ((e.attribs || []).length) out.push('ATTRIBUTE'); }
  out.push('X', 'Y', 'LAYER');
  return out;
}
