// Çizim birimleri (UNITS): LUNITS, LUPREC, AUNITS, AUPREC, ANGBASE, ANGDIR — biçimleme ve girdi çözümü. DOM yok.
// Belge: docs/features/birimler.md · Arayüz: src/ext/units.js · Değişken tanımları: src/cmdvars.js
//
// İç hesap her zaman çizim birimi ve derece/radyandır (0° = +X, saat yönünün tersi). Bu dosya yalnız gösterimi ve
// yazılan girdiyi çevirir. Ondalık birim + ondalık derece + standart yön (varsayılan) için girdi hiç değiştirilmez.
import { parseNum, numLocale, brokenDigits } from './i18n.js';

const D2R = Math.PI / 180;
export const LUNITS = Object.freeze({ SCI: 1, DEC: 2, ENG: 3, ARCH: 4, FRAC: 5 });
export const AUNITS = Object.freeze({ DEG: 0, DMS: 1, GRAD: 2, RAD: 3, SURV: 4 });
/** Yeni çizim varsayılanları (yazılan DXF başlığındaki değerlerle aynı) */
export const UNIT_DEFAULTS = Object.freeze({ LUNITS: 2, LUPREC: 4, AUNITS: 0, AUPREC: 2, ANGBASE: 0, ANGDIR: 0 });
export const UNIT_VARS = Object.freeze(Object.keys(UNIT_DEFAULTS));

const pick = (h, k, lo, hi) => { const v = Number(h?.[k] ?? UNIT_DEFAULTS[k]); return Number.isInteger(v) && v >= lo && v <= hi ? v : UNIT_DEFAULTS[k]; };
/** Belgenin birim ayarları. angbase radyan. */
export function unitsOf(doc) {
  const h = doc?.header, b = Number(h?.ANGBASE ?? 0);
  return {
    lunits: pick(h, 'LUNITS', 1, 5), luprec: pick(h, 'LUPREC', 0, 8), aunits: pick(h, 'AUNITS', 0, 4), auprec: pick(h, 'AUPREC', 0, 8),
    angbase: Number.isFinite(b) ? b : 0, angdir: pick(h, 'ANGDIR', 0, 1), insunits: doc?.units ?? 0,
  };
}
export const isDecimal = (u) => u.lunits === 2;
export const isPlainAngle = (u) => u.aunits === 0 && !u.angbase && !u.angdir;
/** Uzunluk girişinde fit/inç işareti geçerli mi */
export const isFeet = (u) => u.lunits === 3 || u.lunits === 4;

// ------------------------------------------------------------------ uzunluk
const decimalText = (v, d) => (Math.abs(v) >= 1e15 ? v.toExponential(4) : (+(+v).toFixed(d) || 0).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };

/** Pozitif değer → {n: tam, a, b} (en küçük payda 2^prec) */
function toFraction(v, prec) {
  const d = 2 ** prec, r = Math.round(v * d), n = Math.floor(r / d), a = r - n * d;
  if (!a) return { n, a: 0, b: 1 };
  const g = gcd(a, d);
  return { n, a: a / g, b: d / g };
}
/** hideZero: 1/2 (yoksa 0 1/2) */
const fracText = ({ n, a, b }, hideZero = true) => (a ? `${n || !hideZero ? `${n} ` : ''}${a}/${b}` : String(n));

/**
 * Uzunluk metni. o.dsep: ondalık ayırıcı (yalnız bilimsel/mühendislik/ondalık sabit biçimde);
 * o.fixed: ondalıkta sondaki sıfırlar kalır; o.zin: DIMZIN bitleri 0–3 (0 fit ve inçin sıfırlarını atar, 1 ikisini yazar,
 * 2 yalnız sıfır fiti, 3 yalnız sıfır inçi yazar). Verilmezse ekran biçimi: 3 1/2", 1'-0".
 */
export function formatLength(v, u, o = {}) {
  v = +v;
  if (!Number.isFinite(v)) return String(v);
  const p = u.luprec, sep = (s) => (o.dsep && o.dsep !== '.' ? s.replace('.', o.dsep) : s);
  if (u.lunits === LUNITS.DEC) return o.fixed ? sep(v.toFixed(p)) : decimalText(v, p);
  if (u.lunits === LUNITS.SCI) { const [m, e] = v.toExponential(p).split('e'); return `${sep(m)}E${e[0]}${e.slice(1).padStart(2, '0')}`; }
  let s = v < 0 ? '-' : '';
  const a = Math.abs(v);
  if (u.lunits === LUNITS.FRAC) { const f = toFraction(a, p); return (f.n || f.a ? s : '') + fracText(f); }
  // fit-inç: yuvarlama inçte yapılır (11,99999" → 1'-0")
  let ft, inch, zeroIn;
  if (u.lunits === LUNITS.ENG) {
    const r = +a.toFixed(p); ft = Math.floor(r / 12); const i = +(r - ft * 12).toFixed(p);
    inch = sep(i.toFixed(p)); zeroIn = i === 0;
  } else {
    const f = toFraction(a, p); ft = Math.floor(f.n / 12); f.n -= ft * 12;
    inch = fracText(f, !ft); zeroIn = !f.n && !f.a;
  }
  if (!ft && zeroIn) s = '';
  if (o.zin == null) return ft ? `${s}${ft}'-${inch}"` : `${s}${inch}"`;
  const zin = o.zin & 3, showFt = ft || zin === 1 || zin === 2, showIn = !zeroIn || zin === 1 || zin === 3 || !showFt;
  return s + [showFt ? `${ft}'` : '', showIn ? `${inch}"` : ''].filter(Boolean).join('-');
}

const UNUM = String.raw`(?:\d+\.?\d*|\.\d+)`;
const FT_IN = new RegExp(String.raw`^([+-])?(?:(${UNUM})'-?)?(?:(?:(\d+)(?:-|\s+))?(\d+)\/(\d+)|(${UNUM}))?("|'')?$`);
/**
 * Uzunluk girdisi: 1'6", 1'-6 1/2", 1'6-1/2", 6-1/2, 1/2, 1.5E+01. Geçersizse NaN.
 * Fit/inç işareti yalnız LUNITS 3 ve 4'te; kesir ondalık dışındaki birimlerde. İşaretsiz sayı çizim birimidir (inç).
 */
export function parseLength(str, u) {
  const s = String(str ?? '').trim().replace(/[′’]/g, "'").replace(/[″”]|''/g, '"').replace(/\s*(['"-])\s*/g, '$1');
  if (!s) return NaN;
  if (u.lunits === LUNITS.DEC) return parseNum(s);
  const m = FT_IN.exec(s);
  if (m) {
    const [, sg, ft, n, a, b, dec, q] = m;
    const marks = ft != null || q != null;
    if (marks && !isFeet(u)) return NaN;
    if (ft == null && a == null && dec == null) return NaN;
    if (q && a == null && dec == null) return NaN;
    if (b != null && !+b) return NaN;
    if (marks || a != null) return (sg === '-' ? -1 : 1) * ((+ft || 0) * 12 + (a != null ? (+n || 0) + +a / +b : +dec || 0));
  }
  return /['"/]/.test(s) ? NaN : parseNum(s); // parseNum ' işaretini binlik sayıp atar: 1'1' → 11 olmasın
}

// ------------------------------------------------------------------ açı
const norm360 = (d) => { const r = ((d % 360) + 360) % 360; return r; };
const trimZeros = (s) => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);
/** DMS parçaları; AUPREC 0: derece, 1–2: dakika, 3–4: saniye, 5–8: saniyenin ondalıkları */
function dms(v, p, sym) {
  const D = sym || 'd', a = Math.abs(v), sg = v < 0 ? '-' : '';
  if (p <= 0) { const r = Math.round(a); return (r ? sg : '') + r + D; }
  if (p <= 2) { const r = Math.round(a * 60); return `${r ? sg : ''}${Math.floor(r / 60)}${D}${r % 60}'`; }
  const k = 10 ** Math.max(0, p - 4), r = Math.round(a * 3600 * k), sec = r % (60 * k), min = Math.floor(r / (60 * k));
  return `${r ? sg : ''}${Math.floor(min / 60)}${D}${min % 60}'${(sec / k).toFixed(Math.max(0, p - 4))}"`;
}
/** Birim yazımı (yön dönüşümü yok): derece → "45°", 45d30'0", 50g, 0.7854r */
function angleUnitText(d, u, o = {}) {
  const p = u.auprec, sep = (s) => (o.dsep && o.dsep !== '.' ? s.replace('.', o.dsep) : s);
  const num = (x) => { const s = x.toFixed(p); return sep(o.fixed ? s : trimZeros(s)).replace(/^-(0(?:[.,]0*)?)$/, '$1'); };
  switch (u.aunits) {
    case AUNITS.DMS: return dms(d, p, o.sym);
    case AUNITS.GRAD: return `${num(d / 0.9)}g`;
    case AUNITS.RAD: return `${num(d * D2R)}r`;
    default: return (o.fixed ? num(d) : (+d.toFixed(p) || 0).toLocaleString(numLocale(), { maximumFractionDigits: p, useGrouping: false })) + (o.bare ? '' : '°');
  }
}
/** Yön (kerteriz): dünya/UCS açısı (derece) → N 45d0'0" E; tam yönlerde N/S/E/W */
function surveyor(a, p, sym) {
  a = norm360(a);
  const ns = a <= 180 ? 'N' : 'S', ew = a < 90 || a > 270 ? 'E' : 'W';
  const off = Math.abs(90 - (a <= 180 ? a : 360 - a)); // kuzey/güneyden sapma
  const res = p <= 0 ? 0.5 : p <= 2 ? 0.5 / 60 : 0.5 / 3600 / 10 ** Math.max(0, p - 4);
  if (off < res) return ns;
  if (90 - off < res) return ew;
  return `${ns} ${dms(off, p, sym)} ${ew}`;
}
/** İç açı (derece, CCW, 0 = doğu) → kullanıcının ölçtüğü derece (ANGBASE, ANGDIR), 0–360 */
export const toUserAngle = (d, u) => norm360((u.angdir ? -1 : 1) * (d - u.angbase / D2R));
/** Kullanıcının ölçtüğü derece → iç derece */
export const fromUserAngle = (d, u) => (u.angdir || u.angbase ? norm360((u.angdir ? -d : d) + u.angbase / D2R) : d);

/** Yön açısı metni (derece girer). ANGBASE/ANGDIR uygulanır; 360'a yuvarlanan 0 yazılır. */
export function formatDirection(d, u, o = {}) {
  if (!Number.isFinite(d)) return String(d);
  if (u.aunits === AUNITS.SURV) return surveyor(d, u.auprec, o.sym);
  let v = toUserAngle(d, u);
  if (angleUnitText(v, u, o) === angleUnitText(360, u, o)) v = 0;
  return angleUnitText(v, u, o);
}
/** Açı büyüklüğü (dönüş miktarı, merkez açı…): yalnız birim; işaret korunur. Yön birimi DMS yazılır. */
export function formatAngle(d, u, o = {}) {
  if (!Number.isFinite(d)) return String(d);
  return angleUnitText(d, u.aunits === AUNITS.SURV ? { ...u, aunits: AUNITS.DMS } : u, o);
}

const SURV_RE = /^([NS])(?:(.+)([EW]))?$/i;
/**
 * Açı birim girdisi → {deg, dir}: dir true ise değer kerterizdir (ANGBASE/ANGDIR uygulanmaz, iç açıdır).
 * 45 (AUNITS birimi) · 45d30'15" · 45°30' · 50g · 0.78r · N45d30'E · N · E. Geçersizse null.
 */
function angleToken(str, u) {
  if (brokenDigits(String(str ?? ''))) return null; // "45 30" 4530 değildir
  const s = String(str ?? '').trim().replace(/\s+/g, '').replace(/[′’]/g, "'").replace(/[″”]|''/g, '"');
  if (!s) return null;
  let m;
  if (/^[EW]$/i.test(s)) return { deg: /E/i.test(s) ? 0 : 180, dir: true };
  if ((m = SURV_RE.exec(s))) {
    const north = /N/i.test(m[1]);
    if (!m[2]) return { deg: north ? 90 : 270, dir: true };
    const off = dmsValue(m[2]) ?? parseNum(m[2]);
    if (!(off >= 0 && off <= 90)) return null;
    const east = /E/i.test(m[3]);
    return { deg: norm360(north ? 90 + (east ? -off : off) : 270 + (east ? off : -off)), dir: true };
  }
  if ((m = /^(.+)g$/i.exec(s))) { const v = parseNum(m[1]); return Number.isFinite(v) ? { deg: v * 0.9 } : null; }
  if ((m = /^(.+)r$/i.exec(s))) { const v = parseNum(m[1]); return Number.isFinite(v) ? { deg: v / D2R } : null; }
  const d = dmsValue(s);
  if (d != null) return { deg: d };
  const v = parseNum(s);
  if (!Number.isFinite(v)) return null;
  return { deg: u.aunits === AUNITS.GRAD ? v * 0.9 : u.aunits === AUNITS.RAD ? v / D2R : v };
}
function dmsValue(s) {
  const m = /^([+-])?(\d+(?:[.,]\d*)?)[d°](?:(\d+(?:[.,]\d*)?)'(?:(\d+(?:[.,]\d*)?)")?)?$/i.exec(s);
  if (!m) return null;
  const n = (x) => +(x || '0').replace(',', '.');
  if (n(m[3]) >= 60 || n(m[4]) >= 60) return null;
  return (m[1] ? (m[1] === '-' ? -1 : 1) : 1) * (n(m[2]) + n(m[3]) / 60 + n(m[4]) / 3600);
}
/**
 * Açı girdisi → iç derece ya da NaN. mode: 'dir' yön (ANGBASE + ANGDIR), 'rot' dönüş (yalnız ANGDIR), 'size' büyüklük (yalnız birim).
 */
export function parseAngle(str, u, mode = 'dir') {
  const a = angleToken(str, u);
  if (!a) return NaN;
  if (a.dir) return mode === 'dir' ? a.deg : NaN;
  if (mode === 'dir') return fromUserAngle(a.deg, u);
  return mode === 'rot' && u.angdir ? -a.deg : a.deg;
}

// ------------------------------------------------------------------ komut satırı girdisi
const PLAIN = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
/** Üstelsiz, tam duyarlıkta sayı metni */
export function plainNumber(v) {
  const s = String(v);
  return /e/i.test(s) ? trimZeros(v.toFixed(15)) : s;
}
const HAS_ANG_MARK = /\d.*[d°'"grEW]$|\d[d°]|^[NSEW]$/i;

/**
 * Komut satırı girdisini iç birime çevirir. Dönüş: çevrilmiş metin (değişiklik yoksa girdinin kendisi) ya da
 * null (birim yazımı içeriyor ama çözülemiyor).
 * o.kind: istem türü ('point' | 'distance' | 'real' | 'int' | 'angle'); o.angle: açı isteminde 'dir' | 'rot' | 'size'
 */
export function convertInput(str, u, { kind = 'point', angle = 'dir' } = {}) {
  const src = String(str ?? '').trim();
  if (!src || kind === 'int') return str;
  const plainA = isPlainAngle(u), dec = isDecimal(u);
  const single = !/[,;<]/.test(src.replace(/^</, '')) || (kind === 'angle' && /^[^,;.<]*,[^,;.<]*$/.test(src)); // açı isteminde tek virgül ondalık ayırıcıdır (45,5)
  if (kind === 'angle' && single && !/^[@#*<]/.test(src)) {
    if (plainA && !(HAS_ANG_MARK.test(src) && /\d/.test(src))) return str;
    const v = parseAngle(src, u, angle);
    return Number.isFinite(v) ? plainNumber(v) : str;
  }
  if (dec && plainA && !(src.includes('<') && HAS_ANG_MARK.test(src.slice(src.indexOf('<') + 1)))) return str;
  const pre = /^[@#*]*/.exec(src)[0], body = src.slice(pre.length);
  const lt = body.indexOf('<'), left = lt < 0 ? body : body.slice(0, lt);
  const len = (x) => { if (PLAIN.test(x)) return x; if (dec) return null; const v = parseLength(x, u); return Number.isFinite(v) ? plainNumber(v) : null; };
  let out = '';
  if (left) {
    // ondalık birimde uzunluk kısmına dokunulmaz; tek sayı (mesafe) ondalık virgül taşıyabilir
    const parts = dec ? [left] : left.split(/[;,]/).map((x) => x.trim());
    if (!dec) {
      if (parts.some((x) => !x)) return str;
      if (parts.every((x) => PLAIN.test(x))) { if (lt < 0) return str; } else {
        const conv = parts.map(len);
        if (conv.some((x) => x == null)) return /['"/]/.test(left) && /\d/.test(left) && !/[a-zçğıöşü]{2,}/i.test(left) ? null : str;
        parts.splice(0, parts.length, ...conv);
      }
    }
    out = parts.join(parts.length > 1 ? ';' : '');
  }
  if (lt < 0) return pre + out;
  const [, a, sep, more] = /^([^,;<]*)(?:([,;<])([^]*))?$/.exec(body.slice(lt + 1).trim());
  let tail = '';
  if (sep) { // silindirik (d<a,z) ve küresel (d<a<b) koordinat
    if (/[,;<]/.test(more)) return str;
    const z = sep === '<' ? (plainA && !HAS_ANG_MARK.test(more) ? more.trim() : parseAngle(more, u, 'size')) : len(more.trim()) ?? (dec ? more.trim() : null);
    if (z == null || Number.isNaN(z)) return null;
    tail = (sep === '<' ? '<' : ',') + (typeof z === 'number' ? plainNumber(z) : z);
  }
  if (plainA && !HAS_ANG_MARK.test(a)) return `${pre}${out}<${a.trim()}${tail}`;
  const v = parseAngle(a, u, 'dir');
  return Number.isFinite(v) ? `${pre}${out}<${plainNumber(v)}${tail}` : null;
}

// ------------------------------------------------------------------ görüntü yardımcıları (düzenleyici)
/** INSUNITS kodu → metre (AutoCAD birim listesi; 0 birimsiz: yok). 21–24 ABD ölçme (survey) birimleridir: 1 fit = 1200/3937 m */
export const UNIT_METERS = Object.freeze({ 1: 0.0254, 2: 0.3048, 3: 1609.344, 4: 0.001, 5: 0.01, 6: 1, 7: 1000, 8: 2.54e-8, 9: 2.54e-5, 10: 0.9144, 11: 1e-10, 12: 1e-9, 13: 1e-6, 14: 0.1, 15: 10, 16: 100, 17: 1e9, 18: 149597870700, 19: 9460730472580800, 20: 3.0856775814913673e16, 21: 1200 / 3937, 22: 100 / 3937, 23: 3600 / 3937, 24: (1200 / 3937) * 5280 });
/** INSUNITS kodu → mm (UNIT_METERS'ten; 0 birimsiz: yok). Bütün birim çevirileri bu iki tabloyu kullanır */
export const UNIT_MM = Object.freeze(Object.fromEntries(Object.entries(UNIT_METERS).map(([k, m]) => [k, +(m * 1000).toPrecision(15)])));
/** İnç / fit ailesinden INSUNITS kodları (ABD ölçme birimleri dahil) */
export const isImperial = (units) => [1, 2, 3, 8, 9, 10, 21, 22, 23, 24].includes(+units);
export const UNIT_NAMES = Object.freeze({ 0: '', 1: 'in', 2: 'ft', 3: 'mi', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km', 8: 'µin', 9: 'mil', 10: 'yd', 11: 'Å', 12: 'nm', 13: 'µm', 14: 'dm', 15: 'dam', 16: 'hm', 17: 'Gm', 18: 'AU', 19: 'ly', 20: 'pc', 21: 'ft (US)', 22: 'in (US)', 23: 'yd (US)', 24: 'mi (US)' });
/** Etkin alanın birimi (INSUNITS kodu): modelde çizim birimi; paftada kâğıt birimi (mm / inç), INSUNITS yalnız modeli ilgilendirir */
export const spaceUnits = (doc) => (doc?.isPaper && doc.paperUnits != null ? doc.paperUnits : doc?.units);
/** Gösterim ayarları: mm paftada fit-inç yazımı kullanılmaz (40 mm, 3'-4" sanılmasın); girdi çözümü unitsOf() ile kalır */
export const showUnitsOf = (doc) => { const u = unitsOf(doc); return isFeet(u) && doc?.isPaper && spaceUnits(doc) !== 1 ? { ...u, lunits: LUNITS.DEC } : u; };
/** Uzunluk (birim adı yok) */
export const lenText = (doc, v) => formatLength(v, showUnitsOf(doc));
/** Uzunluk + birim adı; fit-inç yazımı birimi zaten taşır */
export function lenUnitText(doc, v) {
  const u = showUnitsOf(doc), n = isFeet(u) ? '' : UNIT_NAMES[spaceUnits(doc)] || '';
  return formatLength(v, u) + (n ? ` ${n}` : '');
}
/** Alan + birim. Fit-inçte AutoCAD gibi inç kare ve fit kare. */
export function areaText(doc, v) {
  const u = showUnitsOf(doc);
  if (isFeet(u)) { const d = { ...u, lunits: 2 }; return `${formatLength(v, d)} in² (${formatLength(v / 144, d)} ft²)`; }
  const n = UNIT_NAMES[spaceUnits(doc)] || '';
  return formatLength(v, u.lunits === LUNITS.FRAC ? { ...u, lunits: 2 } : u) + (n ? ` ${n}²` : '');
}
export const dirText = (doc, d) => formatDirection(d, unitsOf(doc));
export const angText = (doc, d) => formatAngle(d, unitsOf(doc));
/** X, Y(, Z) */
export const pointText = (doc, p, sep = ', ') => { const u = showUnitsOf(doc); return p.map((v) => formatLength(v, u)).join(sep); };

// Düzenleyici mesajları. Çeviri şablonları "{deg}°" biçimindedir: dereceden başka açı biriminde değer kendi işaretini taşır,
// unDeg() şablondaki fazla ° işaretini siler (çeviri anahtarları değişmesin diye).
const NODEG = '\u2060';
const bareDeg = (u, s) => (u.aunits === 0 ? s : s + NODEG);
export const unDeg = (s) => String(s).replace(/\u2060°?/g, '');
/** Araçların kendi çözdüğü açı metni (Z45d30', A=50g) → derece; mode: parseAngle kipi. Varsayılan ayarda düz sayı olduğu gibi okunur */
export const uAngleIn = (ed, s, mode = 'dir') => { const x = convertInput(String(s).trim(), unitsOf(ed?.doc), { kind: 'angle', angle: mode }); return /[.,;][^]*[.,;]|\s/.test(x) ? NaN : parseNum(x); };
/** Uzunluk */
export const uL = (ed, v) => lenText(ed?.doc, v);
/** Uzunluğun yanına yazılacak birim adı (fit-inç yazımında boş) */
export const uU = (ed) => (isFeet(showUnitsOf(ed?.doc)) ? '' : ed?.unitName?.() ?? '');
/** Uzunluk + birim adı */
export const uLU = (ed, v) => { const n = uU(ed); return uL(ed, v) + (n ? ` ${n}` : ''); };
/** Yön (derece girer) — şablonda "°" izler; sonuç unDeg() ile yazılır */
export const uD = (ed, d) => { const u = unitsOf(ed?.doc); return bareDeg(u, formatDirection(d, u, { bare: true })); };
/** Açı büyüklüğü (derece girer) — şablonda "°" izler; sonuç unDeg() ile yazılır */
export const uA = (ed, d) => { const u = unitsOf(ed?.doc); return bareDeg(u, formatAngle(d, u, { bare: true })); };

/** Dönüş miktarı (derece girer): ANGDIR 1 ise saat yönünde ölçülür (0–360) — şablonda "°" izler */
export const uR = (ed, d) => uA(ed, unitsOf(ed?.doc).angdir ? norm360(-d) : d);

// ------------------------------------------------------------------ ölçü yazısı (DIMLUNIT / DIMAUNIT)
/** Ölçü değeri ondalık dışında mı yazılır (6: Windows masaüstü → ondalık) */
export const dimIsUnit = (lunit) => lunit === 1 || lunit === 3 || lunit === 4 || lunit === 5;
/** Doğrusal ölçü değeri: hane DIMDEC (mimari ve kesirlide payda 2 üzeri hane), zin: DIMZIN (0: 0 fit ve 0 inç yazılmaz) */
export const dimLengthText = (v, lunit, dec, dsep = '.', zin = 0) => formatLength(v, { lunits: lunit, luprec: dec }, { dsep, zin });
/** Açısal ölçü değeri (derece girer): DIMAUNIT 1 derece/dakika/saniye, 2 grad, 3 radyan */
export const dimAngleText = (d, aunit, dec, dsep = '.') => formatAngle(d, { aunits: aunit, auprec: dec }, { dsep, sym: '°' });
