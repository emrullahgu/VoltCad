// Adlandırılmış ölçü stilleri (DIMSTYLE yöneticisi) — saf mantık, DOM yok.
// Arayüz / komutlar: src/ext/dimstyle.js (DIMSTYLE iletişim kutusu, -DIMSTYLE, DIMOVERRIDE) · belge: docs/features/dimstyle.md
// Testler: tests/dimstyle.test.js
//
// Model
//   doc._dimStyles = { tbl: {ad: stil}, cur: 'Standard', ovr: {DIMTXT: 5, …} }   (belge başına; .vcad docExt.dimstyle)
//   stil = { name, desc, DIMSCALE, DIMTXT, DIMASZ, DIMEXO, DIMEXE, DIMGAP, DIMDEC, DIMADEC, DIMDSEP, DIMLFAC, DIMPOST } + src/dim/vars.js EXT_VARS
//     Değişken adları AutoCAD sistem değişkenleriyle (ve libredwg DIMSTYLE kayıt alanlarıyla) aynıdır.
//     0 = otomatik: DIMTXT (geçerli ölçü yazı yüksekliği), DIMASZ (yazı kadar), DIMEXO (0,25 × yazı), DIMEXE (0,5 × yazı),
//     DIMGAP (0,25 × yazı); DIMDEC = -1 otomatik (mm çizimde 0, diğerlerinde 2 hane).
//   Yerel ölçü (DIMENSION _native) çizim özelliklerini kendinde taşır (_dimTxt, _dimAsz, _prec …; src/geometry.js çizer).
//   styleName = stil adı; _dovr = o ölçüye özgü geçersiz kılmalar ({DIMTXT: 5}). Stil değişince "güncelle" ile
//   styleName'i o stil olan ölçüler yeniden hesaplanır; _dovr'daki değişkenler korunur (AutoCAD ölçü geçersiz kılması gibi).
//   Geçerli stilin geçersiz kılmaları (ovr, AutoCAD "<stil geçersiz kılmaları>") yeni ölçülere _dovr olarak geçer.
//
// Dosya uyumluluğu kancası (DXF/DWG gidiş-dönüş; dosya uyumluluğu çalışması için belgelenmiş arayüz):
//   dimStyleRecords(doc)            → [{name, DIMSCALE, DIMTXT, …}] çözülmüş (0/otomatik değil) değerlerle DIMSTYLE tablo kayıtları
//   dimStylePairs(rec, tpl, H, num, enc)  → DXF grup çiftleri (şablon DIMSTYLE kaydını kopyalayıp kodları değiştirir)
//   importDimStyles(doc, entries)   ← libredwg / parsecore db.dimstyles (DXF ve DWG okuması) → belge tablosu
//   dimXdata(e) / setDimXdata(e, s) VOLTCAD XDATA alanı "_dimstyle": ölçünün stil adı + geçersiz kılmaları (ASCII JSON)
//   Yazıcı (src/dxf2004.js) ölçünün 3 grubuna bugün içerik anahtarlı VOLTCAD_n adını yazar; stil adını korumak için
//   dimStyleFor(e) içinde e.styleName tabloda varsa o ad yazılabilir (bkz. docs/features/dimstyle.md "Bütünleştirme").
import { t } from './i18n.js';
import { forEachEntity } from './entitywalk.js';
import { EXT_VARS, LEN_VARS, REF_TABLE, LATE_VARS, dvFromStyle, styleFromDv, inUse, tickSize, arrowKey } from './dim/vars.js'; // r5: 12 temel değişkenin dışındakiler

const clone = (o) => (o == null ? o : structuredClone(o));
const num = (v) => { const x = typeof v === 'number' ? v : +String(v ?? '').trim().replace(',', '.'); return Number.isFinite(x) ? x : NaN; };

/** Değişken tanımları: tür, varsayılan, sınırlar, etiket */
export const DS_VARS = Object.freeze({
  DIMSCALE: { kind: 'num', def: 1, min: 1e-9, label: t('Genel ölçek (DIMSCALE)') },
  DIMTXT: { kind: 'num', def: 0, min: 0, auto: true, label: t('Yazı yüksekliği (DIMTXT, 0 = otomatik)') },
  DIMASZ: { kind: 'num', def: 0, min: 0, auto: true, label: t('Ok boyu (DIMASZ, 0 = yazı kadar)') },
  DIMEXO: { kind: 'num', def: 0, min: 0, auto: true, label: t('Uzatma çizgisi kaçıklığı (DIMEXO, 0 = otomatik)') },
  DIMEXE: { kind: 'num', def: 0, min: 0, auto: true, label: t('Uzatma çizgisi taşması (DIMEXE, 0 = otomatik)') },
  DIMGAP: { kind: 'num', def: 0, auto: true, label: t('Yazı boşluğu (DIMGAP, 0 = otomatik)') },
  DIMDEC: { kind: 'int', def: -1, min: -1, max: 8, label: t('Ondalık hane (DIMDEC, -1 = otomatik)') },
  DIMADEC: { kind: 'int', def: 0, min: -1, max: 8, label: t('Açısal ondalık hane (DIMADEC)') },
  DIMDSEP: { kind: 'sep', def: ',', label: t('Ondalık ayırıcı (DIMDSEP)') },
  DIMLFAC: { kind: 'num', def: 1, min: 1e-12, label: t('Ölçek katsayısı (DIMLFAC)') },
  DIMPOST: { kind: 'str', def: '', label: t('Önek / sonek (DIMPOST, <> = değer)') },
  ...EXT_VARS,
});
export const VAR_NAMES = Object.keys(DS_VARS);
export const STANDARD = 'Standard';
/** Yazıcının içerik anahtarlı adları (VOLTCAD, VOLTCAD_2 …): okumada stil sayılmaz, kullanıcı adı olarak ayrılmış */
export const RESERVED_RE = /^VOLTCAD(_\d+)?$/i;
/** AutoCAD varsayılan şablonunun Standard kaydı (bu değerlerle okunan Standard = VoltCAD otomatik Standard) */
const ACAD_STANDARD = { DIMSCALE: 1, DIMTXT: 2.5, DIMASZ: 2.5, DIMEXO: 0.625, DIMEXE: 1.25, DIMDEC: 2, DIMLFAC: 1, DIMPOST: '', DIMTSZ: 0,
  // kayıtta varsa şunlar da şablondaki gibi olmalı (kullanıcının özelleştirdiği Standard kendi değerleriyle alınır)
  DIMTAD: 1, DIMJUST: 0, DIMTIH: 0, DIMTOH: 0, DIMTOL: 0, DIMLIM: 0, DIMALT: 0, DIMSD1: 0, DIMSD2: 0, DIMSE1: 0, DIMSE2: 0, DIMCLRD: 0, DIMCLRE: 0, DIMCLRT: 0,
  DIMATFIT: 3, DIMTIX: 0, DIMTOFL: 1, DIMSAH: 0, DIMLUNIT: 2, DIMRND: 0, DIMZIN: 8, DIMAUNIT: 0, DIMDLE: 0,
  DIMTFILL: 0, DIMFXLON: 0, DIMARCSYM: 0, DIMJOGANG: 45 };

export const defaultStyle = (name = STANDARD) => ({ name, desc: '', ...Object.fromEntries(VAR_NAMES.map((k) => [k, DS_VARS[k].def])) });

/** AutoCAD sembol adında yasak karakterler ('|' dış başvuru ayırıcısıdır) ve denetim karakterleri; ad en çok 255 karakter */
const BAD_CHARS = /[<>/\\":;?*|,=`\u0000-\u001f\u007f]/g;
export const NAME_MAX = 255;
/**
 * Yasak karakterleri atar ve uzunluğu sınırlar. Yalnız güvenilmeyen dosya verisi içindir (.vcad, XDATA): kullanıcının yazdığı
 * ad sessizce değiştirilmez, nameError ile reddedilir. Geçerli ad ('ISO-2.5', 'Mimari (1-50)') aynen kalır.
 */
export function cleanName(s) { return String(s ?? '').replace(BAD_CHARS, '').trim().slice(0, NAME_MAX).trim(); }
/** Ad denetimi: null (geçerli) ya da hata kodu 'empty' | 'invalid' | 'long' | 'reserved' | 'exists' */
export function nameError(tbl, name, { except = null } = {}) {
  const n = String(name ?? '').trim();
  if (!n) return 'empty';
  if (n.length > NAME_MAX) return 'long';
  if (cleanName(n) !== n) return 'invalid';
  if (RESERVED_RE.test(n)) return 'reserved';
  const k = findName(tbl, n);
  if (k && k !== except) return 'exists';
  return null;
}
/** Büyük/küçük harf duyarsız ad araması (AutoCAD gibi) → tablodaki gerçek ad */
export function findName(tbl, name) {
  const u = String(name ?? '').toUpperCase();
  return Object.keys(tbl || {}).find((k) => k.toUpperCase() === u) || null;
}

/** Tek değişkeni normalize eder (geçersiz → undefined) */
export function normVar(k, v) {
  const d = DS_VARS[k];
  if (!d || v === undefined || v === null || v === '') return undefined;
  if (d.kind === 'str') return String(v).slice(0, 255);
  if (d.kind === 'blk') { const s = arrowKey(v); return s ? s.slice(0, 255) : undefined; }
  if (d.kind === 'sty') return /^standard$/i.test(String(v)) ? undefined : String(v).slice(0, 255);
  if (d.kind === 'bool') return v === true || Number(v) ? 1 : v === false || Number(v) === 0 ? 0 : undefined;
  if (d.kind === 'color') { const s = String(v).trim().toUpperCase(), x = s === 'BYBLOCK' ? 0 : s === 'BYLAYER' ? 256 : num(v); return Number.isInteger(x) && x >= 0 && x <= 256 ? x : undefined; }
  if (d.kind === 'lw') { const x = num(v); return Number.isInteger(x) && x >= -3 && x <= 211 ? x : undefined; }
  if (d.kind === 'sep') { const s = String(v); return s === '.' || s === '46' ? '.' : s === ',' || s === '44' ? ',' : undefined; }
  let x = num(v);
  if (!Number.isFinite(x)) return undefined;
  if (d.kind === 'int') x = Math.round(x);
  if (d.min != null && x < d.min) return undefined;
  if (d.max != null && x > d.max) x = d.max;
  return x;
}
/** Stil kaydı: eksik / geçersiz değişken varsayılana döner */
export function normalizeStyle(s, name = s?.name) {
  const o = defaultStyle(cleanName(name) || STANDARD);
  o.desc = String(s?.desc ?? '').slice(0, 120);
  for (const k of VAR_NAMES) { const v = normVar(k, s?.[k]); if (v !== undefined) o[k] = v; }
  return o;
}
/** Geçersiz kılma nesnesi: yalnız tanımlı ve geçerli değişkenler */
export function normalizeOverrides(o) {
  const out = {};
  for (const k of VAR_NAMES) {
    const v = normVar(k, o?.[k]);
    if (v !== undefined) out[k] = v;
    else if (typeof o?.[k] === 'string' && ['blk', 'sty', 'str'].includes(DS_VARS[k].kind)) out[k] = ''; // stildeki oku / yazı stilini varsayılana çevirir
  }
  return out;
}

// ================================================================ belge durumu
/** Belgenin stil durumu (yoksa kurulur; Standard her zaman vardır) */
export function dsState(doc) {
  const s = (doc._dimStyles ||= { tbl: {}, cur: STANDARD, ovr: {} });
  if (!s.tbl || typeof s.tbl !== 'object') s.tbl = {};
  if (!findName(s.tbl, STANDARD)) s.tbl[STANDARD] = defaultStyle();
  if (!s.tbl[s.cur]) s.cur = findName(s.tbl, s.cur) || findName(s.tbl, STANDARD);
  s.ovr ||= {};
  return s;
}
export const styleTable = (doc) => dsState(doc).tbl;
export const currentName = (doc) => dsState(doc).cur;
export function getStyle(doc, name) { const tbl = styleTable(doc); return tbl[findName(tbl, name) || findName(tbl, STANDARD)]; }
/** Geçerli stil + geçersiz kılmaları (yeni ölçülere uygulanan) */
export function effectiveStyle(doc) { const s = dsState(doc); return { ...s.tbl[s.cur], ...s.ovr }; }
export const hasOverrides = (doc) => Object.keys(dsState(doc).ovr).length > 0;

export function setCurrent(doc, name) {
  const s = dsState(doc), k = findName(s.tbl, name);
  if (!k) return false;
  if (k !== s.cur) s.ovr = {}; // AutoCAD: başka stil geçerli yapılınca geçersiz kılmalar atılır
  s.cur = k;
  return true;
}
export function setOverride(doc, k, v) {
  const s = dsState(doc);
  if (!DS_VARS[k]) return false;
  if (v === undefined || v === null) { delete s.ovr[k]; return true; }
  const x = normalizeOverrides({ [k]: v })[k];
  if (x === undefined) return false;
  if (x === s.tbl[s.cur][k]) delete s.ovr[k]; else s.ovr[k] = x;
  return true;
}
export function clearOverrides(doc) { dsState(doc).ovr = {}; }
/** Geçersiz kılmaları geçerli stile yazar (AutoCAD "Stile kaydet") */
export function saveOverridesToStyle(doc) {
  const s = dsState(doc);
  const n = Object.keys(s.ovr).length;
  if (!n) return 0;
  s.tbl[s.cur] = normalizeStyle({ ...s.tbl[s.cur], ...s.ovr }, s.cur);
  s.ovr = {};
  return n;
}

// ================================================================ tablo işlemleri (iletişim kutusu çalışma kopyasında)
/** Yeni stil (base'ten kopya) → {ok, name} | {error} */
export function createStyle(tbl, name, base = STANDARD) {
  const err = nameError(tbl, name);
  if (err) return { error: err };
  const n = String(name).trim();
  const src = tbl[findName(tbl, base) || findName(tbl, STANDARD)] || defaultStyle();
  tbl[n] = normalizeStyle({ ...src, desc: '' }, n);
  return { ok: true, name: n };
}
export function renameStyle(tbl, from, to) {
  const k = findName(tbl, from);
  if (!k) return { error: 'missing' };
  if (k === STANDARD) return { error: 'builtin' };
  const err = nameError(tbl, to, { except: k });
  if (err) return { error: err };
  const n = String(to).trim();
  const rec = { ...tbl[k], name: n };
  delete tbl[k];
  tbl[n] = rec;
  return { ok: true, name: n, from: k };
}
/** Silme: Standard, geçerli stil ve kullanılan stil silinmez */
export function deleteStyle(tbl, name, { current = null, used = 0 } = {}) {
  const k = findName(tbl, name);
  if (!k) return { error: 'missing' };
  if (k === STANDARD) return { error: 'builtin' };
  if (k === current) return { error: 'current' };
  if (used > 0) return { error: 'used' };
  delete tbl[k];
  return { ok: true };
}
/** Hata kodunun kullanıcı iletisi */
export function errorText(code) {
  return {
    empty: t('Stil adı boş olamaz'), invalid: t('Stil adında şu karakterler kullanılamaz: < > / \\ " : ; ? * | , = `'), long: t('Stil adı en çok 255 karakter olabilir'),
    reserved: t('Bu adı VoltCAD kendi kayıtları için kullanıyor (VOLTCAD, VOLTCAD_n). Başka bir ad yazın.'), exists: t('Bu adda stil var'),
    missing: t('Stil bulunamadı'), builtin: t('Standard stili silinemez ve yeniden adlandırılamaz'), current: t('Geçerli stil silinemez'),
    used: t('Stil çizimde kullanılıyor'),
  }[code] || String(code);
}

/** İki stilin farklı değişkenleri: [{k, label, a, b}] */
export function compareStyles(a, b) {
  const out = [];
  for (const k of VAR_NAMES) {
    const x = a?.[k] ?? DS_VARS[k].def, y = b?.[k] ?? DS_VARS[k].def;
    const same = typeof x === 'number' && typeof y === 'number' ? Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y)) : x === y;
    if (!same) out.push({ k, label: DS_VARS[k].label, a: x, b: y });
  }
  return out;
}

// ================================================================ ölçü özellikleri
/** DIMPOST'tan sonek ('<> mm' → ' mm'; önekli biçimde '<>' sonrası) */
export function suffixOf(post) { const s = String(post ?? ''); const i = s.indexOf('<>'); return i >= 0 ? s.slice(i + 2) : s; }
/** Sonekten DIMPOST */
export const postOf = (suffix) => (suffix ? `<>${suffix}` : '');
/** Ölçü özellik anahtarları (stil uygulanırken önce silinir) */
export const PROP_KEYS = ['_dimTxt', '_dimAsz', '_dimExo', '_dimExe', '_dimGap', '_prec', '_aprec', '_dsep', '_tick', '_lfac', '_suffix', '_dv'];
/** Aynı ölçü özellikleri mi (_dv nesnesi içerikle karşılaştırılır) */
const sameProps = (a, b) => PROP_KEYS.every((p) => a[p] === b[p] || (p === '_dv' && a._dv && b._dv && JSON.stringify(a._dv) === JSON.stringify(b._dv)));
/**
 * Stilden yerel ölçü özellikleri.
 * @param {object} st stil (geçersiz kılmalar katılmış)
 * @param {{h0?:number, units?:number}} o h0: otomatik yazı yüksekliği (DIMTXT = 0), units: çizim birimi (4 = mm)
 */
export function propsFromStyle(st, { h0 = 2.5, units = 4 } = {}) {
  const s = normalizeStyle(st, st?.name);
  const sc = s.DIMSCALE || 1;
  const txt = s.DIMTXT > 0 ? s.DIMTXT * sc : h0 > 0 ? h0 : 2.5;
  const p = {
    _dimTxt: txt, _dimAsz: s.DIMASZ > 0 ? s.DIMASZ * sc : txt,
    _prec: s.DIMDEC >= 0 ? s.DIMDEC : autoPrec(units), _aprec: s.DIMADEC, _dsep: s.DIMDSEP, _tick: s.DIMTSZ > 0,
    _lfac: s.DIMLFAC, _suffix: suffixOf(s.DIMPOST), styleName: s.name,
  };
  if (s.DIMEXO > 0) p._dimExo = s.DIMEXO * sc;
  if (s.DIMEXE > 0) p._dimExe = s.DIMEXE * sc;
  if (s.DIMGAP) p._dimGap = s.DIMGAP * sc; // eksi: çerçeveli yazı
  const x = dvFromStyle(s);
  if (x) p._dv = x;
  return p;
}
/** Eski tek ölçü stili (app.dimStyle: txt, asz, prec, aprec, dsep, tick, lfac, suffix) → stil değişkenleri */
export function fromLegacy(o = {}) {
  return normalizeOverrides({
    DIMTXT: o.txt > 0 ? o.txt : 0, DIMASZ: o.asz > 0 ? o.asz : 0, DIMDEC: o.prec ?? -1, DIMADEC: o.aprec ?? 0, DIMDSEP: o.dsep || ',',
    DIMTSZ: o.tick ? (o.asz > 0 ? o.asz : o.txt > 0 ? o.txt : 2.5) / 2 : 0, DIMLFAC: o.lfac || 1, DIMPOST: postOf(o.suffix || ''),
  });
}
/** Stil → eski app.dimStyle biçimi (editor.dimProps ve tercihler bununla çalışmaya devam eder) */
export function toLegacy(st, units = 4) {
  const s = normalizeStyle(st, st?.name), sc = s.DIMSCALE || 1;
  return {
    txt: s.DIMTXT > 0 ? s.DIMTXT * sc : 0, asz: s.DIMASZ > 0 ? s.DIMASZ * sc : 0, prec: s.DIMDEC >= 0 ? s.DIMDEC : units === 4 ? 0 : 2,
    aprec: s.DIMADEC, dsep: s.DIMDSEP, tick: s.DIMTSZ > 0, lfac: s.DIMLFAC, suffix: suffixOf(s.DIMPOST),
  };
}
/** Ölçüden stil değişkenleri (ölçeksiz; "ölçüden stil kaydet") */
export function styleFromDim(e, name = 'Yeni') {
  const x = styleFromDv(e);
  return normalizeStyle({
    ...x, DIMTXT: e._dimTxt || 0, DIMASZ: e._dimAsz && e._dimAsz !== e._dimTxt ? e._dimAsz : 0, DIMEXO: e._dimExo || 0, DIMEXE: e._dimExe || 0,
    DIMGAP: e._dimGap || 0, DIMDEC: e._prec ?? -1, DIMADEC: e._aprec ?? 0, DIMDSEP: e._dsep || ',', DIMLFAC: e._lfac || 1,
    DIMPOST: x.DIMPOST || postOf(e._suffix || ''), DIMTSZ: tickSize(e),
  }, name);
}

const NAMED_DIM = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'LEADER', 'TOLERANCE']);
export const isStyledDim = (e) => e?.type === 'DIMENSION' && !!e._native && !e._xf;
/** Dosyadan gelen ölçüyü VoltCAD ölçüsüne çeviren işlev (src/dim/nativize.js; döngüsel içe aktarma olmasın diye bağlanır) */
let toNative = null;
export const nativeDim = (doc, e) => styled(doc, e);
export function setNativizer(fn) { toNative = fn; }
/** Stil uygulanabilir ölçü (gerekirse çevrilmiş kopya) ya da null */
const styled = (doc, e) => (isStyledDim(e) ? e : e?.type === 'DIMENSION' && !e._native ? toNative?.(doc, e) || null : null);
export const isAnyDim = (e) => isStyledDim(e) || (/DIMENSION$/.test(e?.type || '') && !e._native);
const SIZE_PROPS = { DIMTXT: '_dimTxt', DIMASZ: '_dimAsz', DIMEXO: '_dimExo', DIMEXE: '_dimExe', DIMGAP: '_dimGap' };
/**
 * Ek açıklamalı ölçünün (_anno) boyları: stildeki boy kâğıt boyudur, modele k ile geçer; DIMSCALE uygulanmaz (AutoCAD gibi). Yoksa hane
 * sayısı gibi ilgisiz bir değişiklik 1:100'deki yazıyı 100 kat küçültürdü. Açıkça verilen boy (vars) yazılır; stilde değişen boy aynı
 * oranda değişir; gerisi kalır. Eski stil (old) bilinmiyorsa yazı boyu korunur, öteki boylar yeni stilin oranlarını alır.
 */
function annoSizes(e, src, st, old, vars) {
  const k = src._anno.k, txt = +src._dimTxt || 2.5;
  const get = (x, v) => (SIZE_PROPS[v] ? x[SIZE_PROPS[v]] : x._dv?.[v]);
  const size = (v) => {
    const n = st[v] || 0, a = old ? old[v] || 0 : null, cur = get(src, v);
    if (n && vars?.[v] !== undefined) return n * k;
    if (a === null) return n ? (st.DIMTXT > 0 ? (n * txt) / st.DIMTXT : n * k) : undefined;
    if (n === a) return cur;
    return n ? (a && cur !== undefined ? (cur * n) / a : n * k) : undefined;
  };
  e._dimTxt = size('DIMTXT') ?? txt;
  e._dimAsz = st.DIMASZ > 0 ? size('DIMASZ') ?? e._dimTxt : old && !old.DIMASZ ? ((+src._dimAsz || txt) * e._dimTxt) / txt : e._dimTxt;
  for (const v of ['DIMEXO', 'DIMEXE', 'DIMGAP']) { const x = size(v); if (x === undefined) delete e[SIZE_PROPS[v]]; else e[SIZE_PROPS[v]] = x; }
  if (e._dv) { e._dv = { ...e._dv }; for (const v of LEN_VARS) if (e._dv[v] !== undefined) e._dv[v] = size(v) ?? st[v] * k; if (e._dv.DIMFXLON && e._dv.DIMFXL === undefined) e._dv.DIMFXL = size('DIMFXL') ?? st.DIMFXL * k; }
}
/** Ölçüye stil (ve geçersiz kılmaları) uygular; e değiştirilir. o.old: önceki stil (geçersiz kılmalar katılmış), o.vars: açıkça verilen değişkenler */
export function applyStyleToDim(e, st, ovr = e._dovr, { old = null, vars = null, ...o } = {}) {
  const o2 = normalizeOverrides(ovr), src = e._anno?.k > 0 ? { ...e } : null;
  for (const k of PROP_KEYS) delete e[k];
  Object.assign(e, propsFromStyle({ ...st, ...o2 }, o));
  if (src) annoSizes(e, src, normalizeStyle({ ...st, ...o2 }), old && normalizeStyle(old), vars);
  if (Object.keys(o2).length) e._dovr = o2; else delete e._dovr;
  return e;
}
/** Stili kullanan yerel ölçüler: [[id, e]] */
export function dimsUsing(doc, name) {
  const u = String(name).toUpperCase(), out = [];
  for (const [id, it] of doc.items) if (isStyledDim(it.e) && String(it.e.styleName || '').toUpperCase() === u) out.push([id, it.e]);
  return out;
}
/** Stil adı (büyük harf) → kullanan yerel ölçü sayısı: model, blok tanımları ve bütün paftalar (hiç açılmamış olanlar dahil) */
export function styleUsage(doc) {
  const m = new Map();
  forEachEntity(doc, (e) => { if (isAnyDim(e) && e.styleName) { const k = String(e.styleName).toUpperCase(); m.set(k, (m.get(k) || 0) + 1); } });
  return m;
}
export const usageCount = (doc, name) => styleUsage(doc).get(String(name).toUpperCase()) || 0;
/** Sıralı yeniden adlandırmalardan ([[eski, yeni], …]) sonra adın son hâli */
export function renamedTo(name, renames = []) {
  let n = name;
  for (const [from, to] of renames) if (String(n || '').toUpperCase() === from.toUpperCase()) n = to;
  return n;
}
/**
 * Stil tablosu değişince bütün belgedeki ölçülerin alacağı hâl: yeniden adlandırılan stilin ölçüleri yeni adı, değişen (touched)
 * stilin ölçüleri yeni değerleri alır; ölçüye özgü geçersiz kılmalar (_dovr) korunur.
 * Hiç açılmamış pafta, yalnız değişecek ölçüsü varsa belgeye çevrilir (doc.paperDoc).
 * @param {object} tbl yeni tablo
 * @returns {{per: Map<object, object[]>, blocks: {b, before, after}[], n: number}} per: belge → commit değişiklikleri (commitAcross)
 */
export function restyleChanges(doc, tbl, { renames = [], touched = [], update = true, ...o } = {}) {
  const hot = new Set(update ? touched.map((x) => x.toUpperCase()) : []);
  const next = (e) => {
    if (!isAnyDim(e)) { // dosyadan gelen ölçü / gösterge: görünüşü değişmez ama stil başvurusu yeni ada geçer (yoksa Standard yazılırdı)
      if (!NAMED_DIM.has(e?.type) || !e.styleName) return null;
      const nn = renamedTo(e.styleName, renames);
      return nn === e.styleName ? null : { ...clone(e), styleName: nn };
    }
    const name = renamedTo(e.styleName, renames), k = findName(tbl, name);
    if (!e._native) { // dosyadan gelen ölçü: ad değişikliği yerinde; stil değiştiyse çevrilip yeniden çizilir
      const y = k && hot.has(k.toUpperCase()) ? styled(doc, e) : null;
      if (y) return applyStyleToDim({ ...y, styleName: name }, tbl[k], y._dovr, o);
      return name !== e.styleName ? { ...clone(e), styleName: name } : null;
    }
    const x = { ...clone(e), styleName: name };
    if (k && hot.has(k.toUpperCase())) { const was = doc._dimStyles?.tbl, w = was && was[findName(was, e.styleName)]; applyStyleToDim(x, tbl[k], e._dovr, { ...o, old: w ? { ...w, ...normalizeOverrides(e._dovr) } : null }); }
    return x.styleName !== e.styleName || !sameProps(x, e) ? x : null;
  };
  return everywhere(doc, next);
}
const autoPrec = (units) => (units === 4 ? 0 : 2);
/**
 * Çizim birimi değişince hane sayısı otomatik (DIMDEC −1) olan ölçülerin alacağı hâl: mm çizimde 0, ötekilerde 2 hane (yoksa metreye
 * çevrilen planda 4,50 m "5", 0,10 m duvar "0" yazılı kalır). Hanesi stilde ya da ölçüde verilmiş olanlar değişmez.
 * @param {number} dec stil tablosu kurulmamış çizimde tek stilin hane sayısı (−1 otomatik)
 */
export function autoPrecChanges(doc, from, to, dec = -1) {
  const a = autoPrec(from), b = autoPrec(to), tbl = doc._dimStyles?.tbl;
  return everywhere(doc, (e) => {
    if (a === b || !isStyledDim(e) || e._prec !== a || e._dovr?.DIMDEC !== undefined) return null;
    const k = tbl && e.styleName ? findName(tbl, e.styleName) : null, d = k ? tbl[k].DIMDEC : !e.styleName || e.styleName === 'VOLTCAD' ? dec : 0; // VOLTCAD: stil tablosu kurulmadan çizilen ölçü (editor.js dimProps)
    return d < 0 ? { ...clone(e), _prec: b } : null;
  });
}
/** next(e) → yeni hâl ya da null; model, bütün paftalar ve blok tanımları */
function everywhere(doc, next) {
  const per = new Map(), blocks = [];
  let n = 0;
  const scan = (d) => {
    const ch = [];
    for (const [id, it] of d.items) { const x = next(it.e); if (x) ch.push({ id, before: clone(it.e), after: x }); }
    if (ch.length) { per.set(d, ch); n += ch.length; }
  };
  scan(doc);
  for (const L of doc.layouts || []) {
    if (!L._doc && !(L.entities || []).some(next)) continue;
    scan(L._doc || doc.paperDoc(L));
  }
  for (const b of doc.blocks?.values() || []) {
    if (/^\*(model|paper)_space/i.test(b.name || '')) continue;
    let m = 0;
    const after = (b.entities || []).map((e) => { const x = next(e); if (x) m++; return x || e; });
    if (m) { blocks.push({ b, before: b.entities, after }); n += m; }
  }
  return { per, blocks, n };
}
/**
 * Stilleri değişen ölçüleri günceller → commit değişiklikleri [{id, before, after}] (tek geri alma adımı için)
 * @param {string[]} names stil adları (yoksa hepsi)
 */
export function updateDimsChanges(doc, names = null, o = {}) {
  const tbl = styleTable(doc), want = names ? new Set(names.map((n) => String(n).toUpperCase())) : null;
  const out = [];
  for (const [id, it] of doc.items) {
    const e = isAnyDim(it.e) && (it.e._native || want?.has(String(it.e.styleName || '').toUpperCase())) ? styled(doc, it.e) : null;
    if (!e) continue;
    const k = findName(tbl, e.styleName);
    if (!k || (want && !want.has(k.toUpperCase()))) continue;
    const x = applyStyleToDim(clone(e), tbl[k], e._dovr, o);
    if (e !== it.e || !sameProps(x, e)) out.push({ id, before: clone(it.e), after: x });
  }
  return out;
}
/** Seçili ölçülere geçerli stil (+ geçersiz kılmalar) → değişiklikler */
export function applyCurrentChanges(doc, ids, o = {}) {
  const s = dsState(doc), out = [];
  for (const id of ids) {
    const e0 = doc.items.get(id)?.e, e = styled(doc, e0);
    if (!e) continue;
    out.push({ id, before: clone(e0), after: applyStyleToDim(clone(e), s.tbl[s.cur], s.ovr, o) });
  }
  return out;
}
/** Gösterilen metni belirleyen özellikler → stil değişkeni */
const VALUE_PROPS = { _lfac: 'DIMLFAC', _prec: 'DIMDEC', _aprec: 'DIMADEC', _dsep: 'DIMDSEP', _suffix: 'DIMPOST' };
const VALUE_DV = Object.keys(EXT_VARS).filter((k) => /^DIM(LUNIT|FRAC|RND|ZIN|AUNIT|AZIN|ALT.*|APOST|TOL|LIM|TP|TM|TDEC|TZIN|TFAC)$/.test(k));
const sameVal = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)) : a === b);
/**
 * Ölçünün üstünde duran ama stilinden de _dovr'undan da gelmeyen değerler (eski dosya, stil güncellenmeden değişmiş) → geçersiz
 * kılmalar. Yoksa yazı yüksekliği gibi ilgisiz bir değişiklik ölçülen değeri sessizce değiştirirdi.
 */
function strayValues(e, st, o) {
  const p = propsFromStyle({ ...st, ...normalizeOverrides(e._dovr) }, o), out = {};
  for (const [k, v] of Object.entries(VALUE_PROPS)) {
    if (e[k] === undefined || sameVal(e[k], p[k])) continue;
    if (k === '_lfac' && e._dassoc?.r?.some((r) => r?.f != null)) continue; // pencere oranı: src/layout/transdim.js kendisi uygular
    out[v] = k === '_suffix' ? postOf(e[k]) : e[k];
  }
  // sınır, tolerans, ikinci birim, birim biçimi (varsayılan değer ölçüde yazılı değildir)
  for (const k of VALUE_DV) { const a = e._dv?.[k] ?? EXT_VARS[k].def; if (!sameVal(a, p._dv?.[k] ?? EXT_VARS[k].def)) out[k] = a; }
  if (e._dv?.DIMPOST && e._dv.DIMPOST !== p._dv?.DIMPOST) out.DIMPOST = e._dv.DIMPOST;
  return out;
}
/** Seçili ölçülerde geçersiz kılma (DIMOVERRIDE): vars = {DIMTXT: 5} ya da clear → değişiklikler */
export function overrideDimsChanges(doc, ids, vars, { clear = false, ...o } = {}) {
  const tbl = styleTable(doc), out = [];
  for (const id of ids) {
    const e0 = doc.items.get(id)?.e, e = styled(doc, e0);
    if (!e) continue;
    const base = tbl[findName(tbl, e.styleName)] || styleFromDim(e, e.styleName || STANDARD);
    const ovr = clear ? {} : { ...(e._dovr || {}), ...strayValues(e, base, o), ...normalizeOverrides(vars) };
    const x = applyStyleToDim(clone(e), base, ovr, { ...o, old: clear ? null : { ...base, ...normalizeOverrides(e._dovr) }, vars: clear ? null : normalizeOverrides(vars) });
    if (!tbl[findName(tbl, e.styleName)]) x.styleName = e.styleName; // tabloda olmayan (eski) stil adı korunur
    out.push({ id, before: clone(e0), after: x });
  }
  return out;
}
/** Stil yeniden adlandırılınca ölçülerin styleName'i → değişiklikler */
export function renameDimsChanges(doc, from, to) {
  return dimsUsing(doc, from).map(([id, e]) => ({ id, before: clone(e), after: { ...clone(e), styleName: to } }));
}

// ================================================================ .vcad
export function serialize(doc) {
  const s = doc._dimStyles;
  if (!s) return undefined;
  const st = dsState(doc);
  const tbl = {};
  for (const [k, v] of Object.entries(st.tbl)) tbl[k] = normalizeStyle(v, k);
  const pristine = Object.keys(tbl).length === 1 && JSON.stringify(tbl[STANDARD]) === JSON.stringify(defaultStyle()) && !Object.keys(st.ovr).length;
  if (pristine) return undefined;
  return { v: 1, tbl, cur: st.cur, ovr: normalizeOverrides(st.ovr) };
}
export function load(doc, data) {
  const tbl = {};
  if (data?.tbl && typeof data.tbl === 'object') {
    for (const [k, v] of Object.entries(data.tbl).slice(0, 500)) {
      const n = cleanName(k);
      if (n && !RESERVED_RE.test(n)) tbl[n] = normalizeStyle(v, n);
    }
  }
  doc._dimStyles = { tbl, cur: String(data?.cur || STANDARD), ovr: normalizeOverrides(data?.ovr) };
  return dsState(doc);
}

// ================================================================ DXF / DWG (dosya uyumluluğu kancası)
/** libredwg DIMSTYLE kaydı → stil (DIMPOST/DIMDSEP/sayılar) */
export function styleFromRecord(r) {
  const o = { name: r?.name };
  for (const k of VAR_NAMES) if (r?.[k] !== undefined) o[k] = r[k];
  // libredwg: tek harfli alanlar ve metin adları ("STANDARD"); eksik değişken AutoCAD şablonundaki değil VoltCAD varsayılanındadır
  if (typeof r?.DIMDSEP === 'number') o.DIMDSEP = String.fromCharCode(r.DIMDSEP);
  if (typeof o.DIMJOGANG === 'number' && Math.abs(o.DIMJOGANG) <= 2) o.DIMJOGANG = (o.DIMJOGANG * 180) / Math.PI; // DWG'de radyan
  return normalizeStyle(o, r?.name);
}
/** Okunan Standard AutoCAD şablon değerlerinde mi (o zaman VoltCAD otomatik Standard'ı kalır) */
export function isAcadDefaultStandard(r) {
  return Object.entries(ACAD_STANDARD).every(([k, v]) => {
    const x = k === 'DIMPOST' ? String(r?.[k] ?? '') : num(typeof r?.[k] === 'boolean' ? +r[k] : r?.[k] ?? v) * (k === 'DIMJOGANG' && Math.abs(r?.[k]) <= 2 ? 180 / Math.PI : 1); // DWG'de radyandır
    return typeof v === 'number' ? Math.abs(x - v) < 1e-9 || (k === 'DIMJOGANG' && x === 0) : x === v; // 0: sürümünde bu değişken yok
  });
}
/**
 * DXF / DWG okumasında DIMSTYLE tablosu → belge stilleri. VOLTCAD_n (yazıcı ürünü) ve dış başvuru (|) kayıtları atlanır.
 * @param {object[]} entries db.dimstyles
 * @param {{current?:string, skipped?:string[]}} o current: başlıktaki $DIMSTYLE (varsa); skipped: adı geçersiz ya da yinelenen
 *   olduğu için alınamayan kayıtların adları buraya eklenir (çağıran kullanıcıya bildirir)
 */
export function importDimStyles(doc, entries, { current = null, skipped = [] } = {}) {
  const tbl = {};
  for (const r of entries || []) {
    const n = String(r?.name ?? '').trim();
    if (!n || RESERVED_RE.test(n) || n.includes('|')) continue;
    if (nameError(tbl, n)) { skipped.push(n); continue; }
    if (n.toUpperCase() === STANDARD.toUpperCase()) { tbl[STANDARD] = isAcadDefaultStandard(r) ? defaultStyle() : styleFromRecord({ ...r, name: STANDARD }); continue; }
    tbl[n] = styleFromRecord(r);
  }
  doc._dimStyles = { tbl, cur: current || STANDARD, ovr: {} };
  return dsState(doc);
}
/**
 * Yazım için DIMSTYLE kayıtları: çözülmüş değerlerle (otomatik 0 → somut). Standard otomatikse (varsayılan) atlanır.
 * @param {{h0?:number}} o h0: otomatik yazı yüksekliği
 */
export function dimStyleRecords(doc, { h0 = 2.5 } = {}) {
  if (!doc._dimStyles) return [];
  const st = dsState(doc), out = [];
  for (const [k, v] of Object.entries(st.tbl)) {
    const s = normalizeStyle(v, k);
    if (k === STANDARD && JSON.stringify(s) === JSON.stringify(defaultStyle())) continue;
    const p = propsFromStyle({ ...s, DIMSCALE: 1 }, { h0: h0 / (s.DIMSCALE || 1), units: doc.units });
    out.push({
      ...Object.fromEntries(Object.keys(EXT_VARS).map((x) => [x, s[x]])),
      name: k, DIMSCALE: s.DIMSCALE, DIMTXT: p._dimTxt, DIMASZ: p._dimAsz, DIMEXO: s.DIMEXO > 0 ? s.DIMEXO : p._dimTxt * 0.25,
      DIMEXE: s.DIMEXE > 0 ? s.DIMEXE : p._dimTxt * 0.5, DIMGAP: s.DIMGAP || p._dimTxt * 0.25, DIMDEC: p._prec, DIMADEC: s.DIMADEC,
      DIMDSEP: s.DIMDSEP, DIMLFAC: s.DIMLFAC, DIMPOST: s.DIMPOST, DIMTSZ: s.DIMTSZ,
    });
  }
  return out;
}
/** DXF grup kodları (AutoCAD DXF başvurusu, DIMSTYLE) */
export const DXF_CODES = { DIMPOST: 3, DIMSCALE: 40, DIMASZ: 41, DIMEXO: 42, DIMEXE: 44, DIMTXT: 140, DIMLFAC: 144, DIMGAP: 147, DIMADEC: 179, DIMDEC: 271, DIMDSEP: 278, ...Object.fromEntries(Object.entries(EXT_VARS).filter(([, d]) => !d.late).map(([k, d]) => [k, d.code])) };
/** R2007+ değişkenleri: AC1018 tablosuna yazılmaz, VOLTCAD XDATA'sında saklanır */
export const LATE_CODES = Object.fromEntries(LATE_VARS.map((k) => [k, EXT_VARS[k].code]));
/**
 * Kaydı DXF çiftlerine çevirir: tpl şablon DIMSTYLE kaydı (çift dizisi) kopyalanır, ad / tutamaç / değişkenler değiştirilir.
 * @param {{handle?:string, ref?:(k:string, ad:string)=>string|null}} o handle: yeni kayıt tutamacı (105); verilmezse şablonunki kalır
 *   (yerinde düzeltme) · ref: ok bloğu / yazı stili adının tutamacı (verilmezse bu başvurular yazılmaz)
 */
export function dimStylePairs(rec, tpl, { handle = null, num: fmt = (v) => String(v), enc = (s) => s, ref = null } = {}) {
  const r = tpl.map((x) => [...x]);
  const set = (code, v) => { const i = r.findIndex((x) => x[0] === code); if (i >= 0) r[i][1] = v; else r.push([code, v]); };
  if (handle) set(105, handle);
  set(2, enc(rec.name));
  for (const [k, code] of Object.entries(DXF_CODES)) {
    if (rec[k] === undefined) continue;
    if (k === 'DIMPOST' || k === 'DIMAPOST') set(code, enc(String(rec[k] || '')));
    else if (k === 'DIMDSEP') set(code, String(String(rec[k] || ',').charCodeAt(0)));
    else if (REF_TABLE[k]) {
      const i = r.findIndex((x) => x[0] === code), h = rec[k] ? ref?.(k, rec[k]) : null;
      if (h) set(code, h); else if (i >= 0 && ref && k !== 'DIMTXSTY') r.splice(i, 1);
    } else if (k === 'DIMDEC' || k === 'DIMADEC' || (EXT_VARS[k] && EXT_VARS[k].kind !== 'num' && EXT_VARS[k].kind !== 'str')) set(code, String(Math.round(rec[k])));
    else set(code, fmt(rec[k]));
  }
  return r;
}

/**
 * Ölçünün, dosyaya yazılan DIMSTYLE kaydından farkları → ACAD "DSTYLE" XDATA çiftleri (AutoCAD ölçü geçersiz kılması); fark yoksa [].
 * rec: dimStyleRecords kaydı (boylar kaydın DIMSCALE'ine bölünerek yazılır).
 */
export function dimOverridePairs(e, rec, ref = null) {
  const sc = rec.DIMSCALE || 1, h = e._dimTxt || 2.5, a = e._dimAsz || h;
  const eq = (x, y) => Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));
  const out = [];
  const real = (k, v) => out.push([1070, String(DXF_CODES[k])], [1040, String(v)]);
  const int = (k, v) => out.push([1070, String(DXF_CODES[k])], [1070, String(v)]);
  for (const [k, v] of [['DIMTXT', h], ['DIMASZ', a], ['DIMEXO', e._dimExo ?? h * 0.25], ['DIMEXE', e._dimExe ?? h * 0.5], ['DIMGAP', e._dimGap ?? h * 0.25]]) if (!eq(v, rec[k] * sc)) real(k, v / sc);
  const st = { ...styleFromDv(e), DIMTSZ: tickSize(e) };
  for (const [k, d] of Object.entries(EXT_VARS)) {
    if (d.late || k === 'DIMDLI' || k === 'DIMLDRBLK' || k === 'DIMUPT') continue;
    const v = (st[k] ?? d.def) / (LEN_VARS.includes(k) ? sc : 1), w = rec[k] ?? d.def;
    if (d.kind === 'str' || d.kind === 'blk' || d.kind === 'sty') {
      const s = st[k] ?? '';
      if (s === (w || '') || !inUse(k, st)) continue;
      if (d.kind === 'str') out.push([1070, String(d.code)], [1000, s]);
      else { const id = ref?.(k, s); if (id || !s) out.push([1070, String(d.code)], [1005, id || '0']); }
      continue;
    }
    if (eq(v, w) || !inUse(k, st)) continue;
    if (d.kind === 'num') real(k, v); else int(k, v);
  }
  if (!eq(e._lfac || 1, rec.DIMLFAC || 1)) real('DIMLFAC', e._lfac || 1);
  if ((e._prec ?? 2) !== rec.DIMDEC) int('DIMDEC', e._prec ?? 2);
  if ((e._aprec ?? 0) !== rec.DIMADEC) int('DIMADEC', e._aprec ?? 0);
  if ((e._dsep || ',') !== (rec.DIMDSEP || ',')) int('DIMDSEP', (e._dsep || ',').charCodeAt(0));
  const post = e._dv?.DIMPOST || postOf(e._suffix || '');
  if (post !== (rec.DIMPOST || '') && !(!e._dv?.DIMPOST && (e._suffix || '') === suffixOf(rec.DIMPOST) && String(rec.DIMPOST || '').indexOf('<>') <= 0)) out.push([1070, String(DXF_CODES.DIMPOST)], [1000, post]);
  return out.length ? [[1001, 'ACAD'], [1000, 'DSTYLE'], [1002, '{'], ...out, [1002, '}']] : [];
}

// ================================================================ XDATA (VOLTCAD "_dimstyle" alanı)
const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
const lateOnly = (o) => Object.fromEntries(LATE_VARS.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
/** Ölçünün çizildiği R2007+ değerlerinden stil kaydındakinden farklı olanlar (DSTYLE'da yerleri yoktur) */
function lateDiff(e, rec) {
  const st = styleFromDv(e), o = {};
  for (const k of LATE_VARS) {
    if (!inUse(k, st)) continue;
    const v = (st[k] ?? EXT_VARS[k].def) / (LEN_VARS.includes(k) ? rec.DIMSCALE || 1 : 1), w = rec[k] ?? EXT_VARS[k].def;
    if (Math.abs(v - w) > 1e-9 * Math.max(1, Math.abs(v), Math.abs(w))) o[k] = v;
  }
  return o;
}
/**
 * Ölçünün stil adı + geçersiz kılmaları (ASCII JSON, ≤ 240 karakter; sığmazsa ötekiler DSTYLE'da da bulunduğundan yalnız R2007+ olanlar).
 * rec: ölçünün başvurduğu dimStyleRecords kaydı; verilirse yalnız _dv'de duran R2007+ farkları da yazılır.
 */
export function dimXdata(e, rec = null) {
  // dosyadan açılıp düzenlenmemiş kendi ölçümüz (_dsrec) de yazılır: yoksa ikinci kayıtta R2007+ geçersiz kılmaları düşer
  const kept = e?.type === 'DIMENSION' && !e._native && !!e._dsrec; // _xf: taşınmış / döndürülmüş / ölçeklenmiş (ölçek DSTYLE'a DIMSCALE olarak yazılır)
  if (!(isStyledDim(e) || kept) || !e.styleName || RESERVED_RE.test(e.styleName)) return '';
  const o = { ...normalizeOverrides(e._dovr), ...(rec && !kept ? normalizeOverrides(lateDiff(e, rec)) : {}) };
  // sabit uzatma boyu ölçünün kendi DIMSCALE'ine, yoksa stil kaydınınkine göre yazılır (_dovr'daki öteki değerlerle aynı ölçek)
  if (rec && !kept && o.DIMFXL !== undefined && e._dv?.DIMFXLON) o.DIMFXL = (e._dv.DIMFXL ?? EXT_VARS.DIMFXL.def) / (o.DIMSCALE || rec.DIMSCALE || 1);
  let s = asciiJson(Object.keys(o).length ? { s: e.styleName, o } : { s: e.styleName });
  if (s.length > 240) s = asciiJson({ s: e.styleName, o: { ...lateOnly(o), ...(o.DIMSCALE && o.DIMFXL !== undefined ? { DIMSCALE: o.DIMSCALE } : {}) } });
  if (s.length > 240) s = asciiJson({ s: e.styleName });
  return s.length > 240 ? '' : s;
}
export function setDimXdata(e, v) {
  let o;
  try { o = JSON.parse(String(v)); } catch { return false; }
  const n = cleanName(o?.s);
  if (!n) return false;
  // ölçünün dosyadaki kayıt adı (VoltCAD ölçüsünün işareti). VOLTCAD_n: adı tabloda bulunmayan ölçünün gerçek değerleri oradadır (src/dim/nativize.js dimVarsOf)
  if (e.styleName && !e._native) e._dsrec = e.styleName;
  e.styleName = n;
  const ov = normalizeOverrides(o.o);
  if (Object.keys(ov).length) e._dovr = ov; else delete e._dovr;
  return true;
}
