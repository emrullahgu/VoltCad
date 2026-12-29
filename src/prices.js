// Birim fiyat listeleri (poz / tanım / birim / birim fiyat / para birimi / fire % / işçilik %) — saf mantık, DOM yok.
// Kullanıcı kendi listesini CSV olarak yükler (Excel'de "CSV (virgülle/noktalı virgülle ayrılmış)" ya da
// "Unicode metin" ile kaydedilmiş sayfa; sekme ayraçlı yapıştırma da olur). VoltCAD resmî/gerçek birim fiyat
// DAĞITMAZ: yalnız boş şablon (TEMPLATE_CSV) ve açıkça kurgusal bir örnek (EXAMPLE_CSV) vardır.
// Arayüz: src/ext/boqcost.js · Maliyet hesabı: src/boqcost.js · Belge: docs/features/boqcost.md
//
// Veri modeli fikri IfcOpenShell ifc5d (LGPL-3.0-or-later) maliyet çizelgelerinden alınmıştır (yalnız fikir, kod yok):
// IfcCostSchedule (fiyat listesi) → IfcCostItem (poz) → IfcCostValue (birim fiyat, alt bileşen: işçilik payı).
import { t, tn, tOut, N_, brokenDigits } from './i18n.js';
import { csvCell, csvSep, csvDec, csvUnguard } from './csvout.js';
import { todayIso } from './i18nout.js';
import { round } from './report-round.js';

/** Şablon sütunları (sıra = başlıksız dosyada konumsal okuma sırası) */
export const COLUMNS = [
  { key: 'poz', head: N_('Poz No'), alias: ['pozno', 'poz', 'poznumarasi', 'pozsirano', 'kod', 'code', 'itemcode', 'malzemekodu', 'stokkodu', 'id'] },
  { key: 'desc', head: N_('Tanım'), alias: ['tanim', 'tanimi', 'aciklama', 'description', 'desc', 'kalem', 'malzeme', 'malzemeadi', 'isinadi', 'isintanimi', 'adi', 'ad', 'name'] },
  { key: 'unit', head: N_('Birim'), alias: ['birim', 'unit', 'olcubirimi', 'uom'] },
  { key: 'price', head: N_('Birim Fiyat'), alias: ['birimfiyat', 'birimfiyati', 'fiyat', 'fiyati', 'price', 'unitprice', 'bf', 'rate'] },
  { key: 'currency', head: N_('Para Birimi'), alias: ['parabirimi', 'doviz', 'dovizcinsi', 'currency', 'pb', 'cur'] },
  { key: 'waste', head: N_('Fire %'), alias: ['fire', 'firepayi', 'fireorani', 'waste', 'wastepct', 'wastage'] },
  { key: 'labor', head: N_('İşçilik %'), alias: ['iscilik', 'iscilikpayi', 'iscilikorani', 'labor', 'labour', 'laborshare', 'labourshare'] },
  { key: 'cat', head: N_('Kategori'), alias: ['kategori', 'grup', 'category', 'group', 'sinif'] },
  { key: 'match', head: N_('Eşleşme'), alias: ['eslesme', 'eslestirme', 'match', 'anahtar', 'keywords'] },
  { key: 'note', head: N_('Not'), alias: ['not', 'notlar', 'note', 'notes', 'kaynak', 'source'] },
];

const FOLD = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c', â: 'a', î: 'i', û: 'u' };
/** Türkçe karakterleri katlayıp küçük harfe çevirir (karşılaştırma anahtarı) */
export const fold = (s) => String(s ?? '').replace(/[ıİşŞğĞüÜöÖçÇâîû]/g, (c) => FOLD[c]).toLowerCase();
/** Başlık anahtarı: katlanmış, yalnız harf/rakam */
const headKey = (s) => fold(s).replace(/[^a-z0-9]/g, '');

// ---------------------------------------------------------------- birim ve para birimi

const UNIT_ALIASES = {
  m: ['m', 'mt', 'mtul', 'metre', 'meter', 'metres', 'meters', 'lm', 'mtl'],
  km: ['km', 'kilometre'],
  '100m': ['100m', '100mt', '100metre'],
  adet: ['adet', 'ad', 'pcs', 'pc', 'ea', 'each', 'nr', 'no', 'stk', 'tane'],
  takim: ['takim', 'tk', 'set', 'tkm'],
  kg: ['kg', 'kilogram'],
  m2: ['m2', 'm²', 'metrekare'],
  m3: ['m3', 'm³', 'metrekup'],
  goturu: ['goturu', 'gt', 'ls', 'lumpsum'],
  cm: ['cm', 'santimetre'], mm: ['mm', 'milimetre'], g: ['g', 'gr', 'gram'], t: ['t', 'ton'], cm2: ['cm2'], lt: ['lt', 'l', 'litre'],
};
const UNIT_LABEL = { m: 'm', km: 'km', '100m': '100 m', adet: N_('adet'), takim: N_('takım'), kg: 'kg', m2: 'm²', m3: 'm³', goturu: N_('götürü'), cm: 'cm', mm: 'mm', g: 'g', t: 't', cm2: 'cm²', lt: 'lt' };
const UNIT_MAP = new Map(Object.entries(UNIT_ALIASES).flatMap(([k, a]) => a.map((x) => [x, k])));
/** Birim kanonik anahtarı ('m', 'adet', …); tanınmazsa katlanmış metin */
export function unitKey(u) {
  const k = fold(u).replace(/[\s.]/g, '').replace(/²/g, '2').replace(/³/g, '3');
  return UNIT_MAP.get(k) || k;
}
/** Kanonik birimin görünen adı */
export const unitLabel = (u) => UNIT_LABEL[unitKey(u)] || String(u ?? '').trim();
/** Belgeye yazılan birim adı (çıktı dili); tanınmayan birim olduğu gibi */
export const unitLabelOut = (u) => { const k = UNIT_LABEL[unitKey(u)]; return k ? tOut(k) : String(u ?? '').trim(); };
/** Birim → [ölçünün taban birimi, taban birimdeki değeri]: yalnız aynı ölçünün birimleri birbirine çevrilir */
const SIZE = { m: ['m', 1], km: ['m', 1000], '100m': ['m', 100], cm: ['m', 0.01], mm: ['m', 0.001], kg: ['kg', 1], t: ['kg', 1000], g: ['kg', 0.001], m2: ['m2', 1], cm2: ['m2', 1e-4], m3: ['m3', 1], lt: ['m3', 0.001], adet: ['adet', 1], takim: ['takim', 1] };
/** Birimin ölçüsü ('m', 'kg', 'm2', 'm3', 'adet', 'takim'); tanınmayan birim (nokta, götürü) null */
export const unitDim = (u) => SIZE[unitKey(u)]?.[0] ?? null;
/**
 * Miktar biriminden fiyat birimine çarpan: miktar(qtyUnit) × çarpan = miktar(priceUnit).
 * Aynı ölçünün birimleri dönüştürülür (m / km / 100 m / cm / mm, kg / t / g, m² / cm², m³ / lt); aynı birimde 1; uyumsuzsa {factor: 1, ok: false}.
 */
export function unitFactor(qtyUnit, priceUnit) {
  const a = unitKey(qtyUnit), b = unitKey(priceUnit);
  if (!b || a === b) return { factor: 1, ok: true };
  if (SIZE[a] && SIZE[a][0] === SIZE[b]?.[0]) return { factor: +(SIZE[a][1] / SIZE[b][1]).toPrecision(12), ok: true };
  if ((a === 'adet' && b === 'takim') || (a === 'takim' && b === 'adet')) return { factor: 1, ok: true, warn: true };
  return { factor: 1, ok: false };
}

const CUR_ALIASES = { TRY: ['try', 'tl', 'ytl', '₺', 'turklirasi'], EUR: ['eur', 'euro', '€', 'avro'], USD: ['usd', '$', 'dolar', 'dollar', 'us$'], GBP: ['gbp', '£', 'sterlin', 'pound'], CHF: ['chf', 'frank'] };
const CUR_MAP = new Map(Object.entries(CUR_ALIASES).flatMap(([k, a]) => a.map((x) => [x, k])));
/** ISO 4217 benzeri para birimi kodu ('TL' → 'TRY', '€' → 'EUR'); tanınmayan 3 harfli kod büyük harfle korunur */
export function currencyCode(s, def = '') {
  const t = String(s ?? '').trim();
  if (!t) return def;
  const k = fold(t).replace(/\s/g, '');
  if (CUR_MAP.has(k)) return CUR_MAP.get(k);
  return /^[a-z]{3}$/i.test(t) ? t.toUpperCase() : def;
}
const CUR_SYM = /(₺|€|\$|£|\b(?:try|tl|ytl|eur|euro|usd|gbp|chf)\b)/i;

// ---------------------------------------------------------------- sayı

/**
 * Sayı ayrıştırma ('1.234,56' · '1,234.56' · '12,5' · '12.5' · '%5' · '₺ 1 234,00' · '(12)' → -12).
 * @param {string|number} s
 * @param {','|'.'|null} dec ondalık ayracı (null: hücreden kestir; yalnız tek nokta + 3 hane → binlik değil ondalık)
 * @returns {number|null}
 */
export function parseNumber(s, dec = null) {
  if (typeof s === 'number') return Number.isFinite(s) ? s : null;
  const v = parseNum(s, dec);
  return v == null && dec ? parseNum(s, null) : v; // sütun ayracına uymayan hücre: hücreden kestir
}
/** Binlik ayracından önce gelemeyecek ilk grup: sıfırla başlayan ya da 3 haneden uzun */
const NOT_GROUP = /^(?:0\d*|\d{4,})$/;
function parseNum(s, dec) {
  let t = String(s ?? '').trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (brokenDigits(t.replace(CUR_SYM, '').replace('%', ''))) return null; // "1 2" 12 değildir
  t = t.replace(CUR_SYM, '').replace(/[%\s  ']/g, '');
  if (t.startsWith('-')) { neg = !neg; t = t.slice(1); } else if (t.startsWith('+')) t = t.slice(1);
  if (!t || !/^[\d.,]+$/.test(t) || !/\d/.test(t)) return null;
  const hasC = t.includes(','), hasD = t.includes('.');
  let d = dec;
  if (hasC && hasD) d = t.lastIndexOf(',') > t.lastIndexOf('.') ? ',' : '.';
  else if (!d) {
    if (hasC) d = (t.match(/,/g).length > 1) ? '.' : ',';
    else if (hasD) d = (t.match(/\./g).length > 1) ? ',' : '.';
    else d = ',';
  }
  const th = d === ',' ? '.' : ',';
  const parts = t.split(th);
  // binlik grupları 3 haneli olmalı (aksi hâlde ayraç yanlış kestirilmiştir)
  if (parts.length > 1 && parts.slice(1).some((p) => !/^\d{3}(?!\d)/.test(p))) return null;
  if (parts.length === 2 && !(hasC && hasD) && NOT_GROUP.test(parts[0])) return null; // '0.125', '1234.567': ayraç ondalıktır
  t = parts.join('');
  if (t.split(d).length > 2) return null;
  const v = Number(t.replace(d, '.'));
  return Number.isFinite(v) ? (neg ? -v : v) : null;
}

/**
 * Bir sütundaki değerlerden ondalık ayracını kestirir, gerekçesiyle.
 * Kesin kanıt: iki ayraç birlikte ('1.234,56'), tek ayraç + 3'ten farklı hane ('12,5'), aynı ayraçtan birden çok ('1.234.567').
 * Belirsiz: tek ayraç + tam 3 hane ('12.500', '1,250') — binlik de ondalık da olabilir.
 *  1) Kesin kanıtta çoğunluk varsa o kazanır (basis 'strong'); belirsiz hücreler buna göre okunur ('12.500' → 12500).
 *  2) Kesin kanıt yok/berabere ise CSV ayracından gelen yerel ipucu (hint) kullanılır (basis 'hint'): ';' Türkçe Excel → ','.
 *  3) İpucu yoksa belirsiz hücreler kendi ayraçlarının ondalık olduğuna zayıf kanıt sayılır (basis 'weak'); berabere → null.
 * @param {string[]} values
 * @param {','|'.'|null} hint yerel ayar ipucu
 * @returns {{dec: ','|'.'|null, basis: 'strong'|'hint'|'weak'|null, ambiguous: number}}
 */
export function detectDecimalInfo(values, hint = null) {
  let comma = 0, dot = 0, wComma = 0, wDot = 0, ambiguous = 0;
  for (const raw of values) {
    const t = String(raw ?? '').replace(CUR_SYM, '').replace(/[%\s  ']/g, '');
    if (!t) continue;
    const nc = (t.match(/,/g) || []).length, nd = (t.match(/\./g) || []).length;
    if (nc && nd) { if (t.lastIndexOf(',') > t.lastIndexOf('.')) comma++; else dot++; continue; }
    if (nc > 1) { dot++; continue; }
    if (nd > 1) { comma++; continue; }
    const sure = NOT_GROUP.test(t.split(/[.,]/)[0].replace(/^[(+-]+/, '')); // '0.125' binlik olamaz
    if (nc === 1) { if (!sure && /,\d{3}$/.test(t)) { ambiguous++; wComma++; } else comma++; }
    if (nd === 1) { if (!sure && /\.\d{3}$/.test(t)) { ambiguous++; wDot++; } else dot++; }
  }
  if (comma !== dot) return { dec: comma > dot ? ',' : '.', basis: 'strong', ambiguous, ...(comma && dot ? { mixed: true } : {}) }; // mixed: sütunda iki yazım birlikte
  if (hint === ',' || hint === '.') return { dec: hint, basis: 'hint', ambiguous };
  if (comma || wComma === wDot) return { dec: null, basis: null, ambiguous };
  return { dec: wComma > wDot ? ',' : '.', basis: 'weak', ambiguous };
}
/** Bir sütundaki değerlerden ondalık ayracını kestirir (',' veya '.'); belirsizse null. hint: yerel ayar ipucu (CSV ayracından) */
export function detectDecimal(values, hint = null) { return detectDecimalInfo(values, hint).dec; }
/** CSV ayracından ondalık ipucu: ';' (Türkçe/Avrupa Excel) → ',', ',' → '.', diğerleri → null */
export const decimalHint = (delim) => (delim === ';' ? ',' : delim === ',' ? '.' : null);

// ---------------------------------------------------------------- CSV

/** Bayt dizisini metne çevirir: UTF-8 (BOM'lu/BOM'suz, UTF-16 BOM'lu); UTF-8 geçersizse Windows-1254 (Türkçe Excel) */
export function decodeBytes(u8) {
  const b = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^\ufeff/, ''); } catch { /* UTF-8 değil */ }
  try { return new TextDecoder('windows-1254').decode(b); } catch { return new TextDecoder('latin1').decode(b); }
}

/** İlk n kaydın tırnak dışı metni (tırnaklı hücredeki satır sonu kaydı bölmez); tırnak kapanmıyorsa null */
function bareRecords(text, n) {
  const out = [], notes = []; // '#' ile başlayan satır açıklamadır; başka kayıt yoksa ("#1,Lamba") veri sayılır
  let cur = '', q = false, start = true;
  const push = () => { if (cur.trim()) (cur.trim().startsWith('#') ? notes : out).push(cur); cur = ''; start = true; };
  for (let i = 0; i < text.length && out.length < n; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') i++; else q = false; } continue; }
    if (ch === '"' && start) { q = true; start = false; continue; }
    if (ch === '\n' || ch === '\r') { push(); continue; }
    cur += ch; start = /[;\t,|]/.test(ch) || (start && ch === ' ');
  }
  if (q) return null;
  if (out.length < n) push();
  return out.length ? out : notes.slice(0, n);
}
/** Ayraç kestirimi: ilk anlamlı kayıtlarda tırnak dışı ; \t , sayısı (Excel "sep=;" satırı önceliklidir) */
export function detectDelimiter(text, delims = [';', '\t', ',', '|']) {
  const m = /^\ufeff?sep=(.)\s*$/im.exec(text.split(/\r\n|\r|\n/, 1)[0] || '');
  if (m) return m[1];
  const recs = bareRecords(text, 20);
  const lines = recs || text.split(/\r\n|\r|\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).slice(0, 20);
  let best = ';', bestScore = -1, bestSame = 0;
  for (const d of delims) {
    const counts = lines.map((l) => { let n = 0, q = false; for (const ch of l) { if (ch === '"' && !recs) q = !q; else if (ch === d && !q) n++; } return n; });
    const nz = counts.filter((c) => c > 0);
    if (!nz.length) continue;
    // tek sütunlu liste ("Boy" / "1,5" / "2,5"): başlıkta hiç yok, satırlarda yalnız rakamlar arasında bir virgül → ondalık
    if (d === ',' && !counts[0] && lines.every((l, i) => !counts[i] || (counts[i] === 1 && /\d,\d/.test(l)))) continue;
    // tutarlılık: satırların çoğunda aynı sayıda ayraç
    const mode = nz.sort((a, b) => nz.filter((x) => x === b).length - nz.filter((x) => x === a).length)[0];
    const same = counts.filter((c) => c === mode).length, score = same * 10 + mode;
    // birden çok kayıtta eşit tutarlılıkta ; ve sekme virgüle yeğlenir: "Ad, tip;1,25" satırlarında virgül ondalık ya da metindir
    if (d === ',' && best !== ',' && (bestSame > 1 || best === ';') && bestSame >= same) continue;
    if (score > bestScore) { bestScore = score; bestSame = same; best = d; }
  }
  return best;
}

/**
 * RFC 4180 CSV ayrıştırıcı (tırnak içinde ayraç, "" kaçışı ve satır sonu). '#' ile başlayan satırlar ve Excel "sep=" satırı atlanır.
 * @returns {string[][]}
 */
export function parseCsv(text, delim = null) {
  const s0 = String(text ?? '').replace(/^\ufeff/, '');
  const d = delim || detectDelimiter(s0);
  const s = s0.replace(/^sep=.[ \t]*(?:\r\n?|\n)/i, ''); // Excel ayraç satırı
  const rows = [];
  let row = [], cell = '', q = false, i = 0, atStart = true;
  let blank = true; // hücrede boşluk dışı karakter yok (Ü7: her tırnakta cell.trim() uzun hücrede karesel süre alıyordu)
  const add = (ch) => { cell += ch; if (blank && ch.trim()) blank = false; };
  const pushRow = () => {
    row.push(csvUnguard(cell)); cell = ''; blank = true;
    const first = row[0]?.trim() || '';
    const empty = row.every((c) => !c.trim());
    if (!empty && !(row.length === 1 && /^sep=.$/i.test(first)) && !(atStart && first.startsWith('#'))) rows.push(row);
    row = []; atStart = true;
  };
  while (i < s.length) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { add('"'); i += 2; continue; } q = false; i++; continue; }
      add(ch); i++; continue;
    }
    if (ch === '"' && blank) { q = true; cell = ''; i++; continue; }
    if (ch === d) { row.push(csvUnguard(cell)); cell = ''; blank = true; atStart = false; i++; continue; }
    if (ch === '\r') { if (s[i + 1] === '\n') i++; pushRow(); i++; continue; } // \r\n ya da tek \r (eski Mac)
    if (ch === '\n') { pushRow(); i++; continue; }
    add(ch); i++;
  }
  if (cell || row.length) pushRow();
  return rows;
}

/** Satırları UTF-8 BOM'lu CSV'ye çevirir (ayırıcı çıktı diline göre, formül korumalı: csvout.js) */
export function toCsv(rows, { sep = csvSep() } = {}) {
  const cell = (v) => { const s = csvCell(v, sep); return s[0] !== '"' && s.includes(',') ? `"${s}"` : s; }; // virgül her ayırıcıda tırnaklı
  return '\ufeff' + rows.map((r) => r.map(cell).join(sep)).join('\r\n') + '\r\n';
}
/** Sayıyı çıktı dilindeki Excel'in okuyacağı biçimde yazar (binlik ayraçsız) */
export const csvNum = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '' : (round(+v, d) + 0).toString().replace('.', csvDec()));

/** Sayıyı saklandığı duyarlıkta yazar (yuvarlanmaz; üstel yazım kullanılmaz) */
export const csvFull = (v) => (v == null || !Number.isFinite(+v) ? '' : Math.abs(+v) < 1e-6 ? csvNum(v, 12) : String(+v).replace('.', csvDec()));

// ---------------------------------------------------------------- fiyat listesi

/** Pozu olmayan satıra verilen numara ("#12"): malzemeyi değil satırı gösterir, dosyanın sırası değişince kayar */
export const isRowPoz = (p) => /^#/.test(String(p ?? '').trim());

let seq = 0;
/** Kısa, çakışmasız liste kimliği */
export const newListId = () => `L${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * Başlık satırını sütun anahtarlarına eşler.
 * @returns {{map: (string|null)[], known: number}}
 */
export function mapHeader(cells) {
  const keys = cells.map(headKey);
  const map = keys.map((k) => (k && COLUMNS.find((x) => x.alias.includes(k))?.key) || null);
  // önek eşleşmesi ('Birim Fiyatı (TL)' → birimfiyati…): en uzun eşanlamlı kazanır ('birim' değil 'birimfiyati'). Tam adı yazılmış
  // sütun önceliklidir: 'Fiyat Birimi', sağındaki 'Birim Fiyat'ın yerini almasın
  const exact = new Set(map);
  keys.forEach((k, i) => {
    if (!k || map[i]) return;
    let best = null, len = 3;
    for (const x of COLUMNS) for (const a of x.alias) if (a.length > len && k.startsWith(a)) { best = x; len = a.length; }
    if (best && !exact.has(best.key)) map[i] = best.key;
  });
  // aynı anahtar iki kez: ilki kullanılır
  const seen = new Set();
  for (let i = 0; i < map.length; i++) { if (map[i] && seen.has(map[i])) map[i] = null; else if (map[i]) seen.add(map[i]); }
  return { map, known: seen.size };
}

/**
 * Fiyat listesi: CSV metninden ya da satır dizisinden (XLSX sayfası, PDF tablosu — src/prices-pdf.js).
 * @param {string|(string|number|null)[][]} input CSV metni ya da satırlar (hücre: metin ya da sayı; XLSX sayısal hücresi olduğu gibi alınır)
 * @param {{name?: string, currency?: string, source?: string, decimal?: ','|'.'|null, decimalHint?: ','|'.'|null,
 *          map?: (string|null)[]|Object<string, number>, headerRow?: number, firstRow?: number, lastRow?: number,
 *          lineLabels?: (string|number)[], skipRepeatedHeaders?: boolean}} o
 *   Satır dizisi seçenekleri (sütun eşleme sihirbazı — suggestMapping):
 *     map: sütun indeksi → alan anahtarı dizisi (['poz', 'desc', null, 'price', …]) ya da {alan: sütun indeksi}; verilirse
 *          başlık satırı yalnız atlanır (eşleme ondan okunmaz)
 *     headerRow: başlık satırı indeksi (−1: başlık yok); verilmezse satır dizisinde en iyi eşleşen başlık aranır
 *          (findHeaderRow), CSV metninde ilk satırdır (önceki davranış)
 *     firstRow / lastRow: veri satırı aralığı (indeks, dahil); lineLabels: uyarılarda satır numarası yerine etiketler
 *     skipRepeatedHeaders: başlıkla aynı satırları atla (PDF'te her sayfada yinelenen başlık; satır dizisinde varsayılan açık)
 *     decimalHint: metin hücreleri için ondalık ipucu (CSV'de ayraçtan gelir)
 * @returns {{list: {id, name, currency, source, date, items: object[]}, warnings: string[], errors: string[]}}
 */
export function parsePriceList(input, o = {}) {
  const warnings = [], errors = [];
  const isRows = Array.isArray(input);
  let rows, delim = null;
  if (isRows) rows = input.map((r) => (Array.isArray(r) ? r : []));
  else {
    const src = String(input ?? '').replace(/^﻿/, '');
    delim = detectDelimiter(src);
    rows = parseCsv(src, delim);
  }
  const list = { id: o.id || newListId(), name: String(o.name || t('Fiyat listesi')).trim() || t('Fiyat listesi'), currency: currencyCode(o.currency, 'TRY'), source: o.source || '', date: o.date || todayIso(), items: [] };
  if (!rows.length || rows.every((r) => r.every((c) => cellText(c).trim() === ''))) { errors.push(t('Dosyada satır yok')); return { list, warnings, errors }; }
  let hRow = Number.isInteger(o.headerRow) ? o.headerRow : isRows ? findHeaderRow(rows).index : 0;
  if (hRow >= rows.length) hRow = rows.length - 1;
  let map, start;
  if (o.map != null) {
    map = normalizeMap(o.map, rows.reduce((m, r) => Math.max(m, r.length), 0));
    start = Number.isInteger(o.firstRow) ? o.firstRow : hRow + 1;
    const miss = mappingMissing(map);
    if (miss.length) { errors.push(t('Sütun eşlemesinde zorunlu alan yok: {fields}', { fields: miss.join(', ') })); return { list, warnings, errors }; }
  } else if (hRow < 0) {
    map = COLUMNS.map((c) => c.key);
    start = Number.isInteger(o.firstRow) ? o.firstRow : 0;
    warnings.push(t('Başlık satırı yok: sütunlar şablon sırasıyla okundu (Poz No; Tanım; Birim; Birim Fiyat; …)'));
  } else {
    let known;
    ({ map, known } = mapHeader(rows[hRow].map(cellText)));
    start = Number.isInteger(o.firstRow) ? o.firstRow : hRow + 1;
    if (!map.includes('price') || !(map.includes('poz') || map.includes('desc'))) {
      if (known >= 2) errors.push(t('Başlık satırında "Birim Fiyat" ve "Poz No" ya da "Tanım" sütunu bulunamadı'));
      else { map = COLUMNS.map((c) => c.key); start = hRow; warnings.push(t('Başlık satırı tanınmadı: sütunlar şablon sırasıyla okundu (Poz No; Tanım; Birim; Birim Fiyat; …)')); }
      if (errors.length) return { list, warnings, errors };
    }
  }
  const last = Number.isInteger(o.lastRow) ? Math.min(o.lastRow, rows.length - 1) : rows.length - 1;
  // PDF sayfalarında yinelenen başlık satırı (eşlenen sütunların hücreleri başlıkla aynı) atlanır
  const sig = (r) => map.map((k, c) => (k ? fold(cellText(r[c])).trim() : '')).join('\u0001');
  const headSig = isRows && hRow >= 0 && o.skipRepeatedHeaders !== false ? sig(rows[hRow]) : null;
  const body = [];
  for (let i = Math.max(0, start); i <= last; i++) if (!(headSig != null && i !== hRow && sig(rows[i]) === headSig)) body.push(i);
  const col = (k) => map.indexOf(k);
  const raw = (r, k) => (col(k) >= 0 ? r[col(k)] : null);
  const get = (r, k) => cellText(raw(r, k)).trim();
  let dec = o.decimal || null;
  if (!dec) {
    // XLSX sayısal hücreleri ayraç taşımaz: kestirime yalnız metin hücreleri girer
    const texts = body.map((i) => raw(rows[i], 'price')).filter((v) => typeof v !== 'number').map((v) => cellText(v).trim());
    const di = detectDecimalInfo(texts, isRows ? (o.decimalHint ?? null) : decimalHint(delim));
    dec = di.dec;
    if (di.ambiguous && (di.basis !== 'strong' || di.mixed)) {
      const how = dec === ',' ? t('"." binlik, "," ondalık') : dec === '.' ? t('"." ondalık, "," binlik') : t('her hücre kendi içinden');
      const p = { n: di.ambiguous, how, delim: delim === '\t' ? t('sekme') : delim };
      warnings.push(di.basis === 'hint' && delim
        ? tn('{n} fiyat hücresi "1.250" gibi belirsiz (binlik mi ondalık mı?): {how} kabul edildi (CSV ayracı "{delim}") — tutarları denetleyin', di.ambiguous, p)
        : tn('{n} fiyat hücresi "1.250" gibi belirsiz (binlik mi ondalık mı?): {how} kabul edildi — tutarları denetleyin', di.ambiguous, p));
    }
  }
  const numOf = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? v : null) : parseNumber(cellText(v).trim(), dec));
  const seen = new Map();
  for (const ri of body) {
    const r = rows[ri];
    const line = o.lineLabels?.[ri] ?? ri + 1;
    const poz = get(r, 'poz'), desc = get(r, 'desc');
    if (!poz && !desc) continue;
    const rawP = get(r, 'price');
    const price = rawP ? numOf(raw(r, 'price')) : null;
    if (rawP && price == null) warnings.push(t('Satır {line}: birim fiyat okunamadı ("{value}")', { line, value: rawP }));
    if (price != null && price < 0) warnings.push(t('Satır {line}: negatif birim fiyat', { line }));
    const pct = (k, label) => {
      const txt = get(r, k);
      if (!txt) return null;
      const v = numOf(raw(r, k));
      if (v == null || v < 0 || v > 100) { warnings.push(t('Satır {line}: {label} 0–100 aralığında olmalı ("{value}")', { line, label, value: txt })); return null; }
      // XLSX sayısal hücresi 0 < v < 1: yüzde biçimi okunamamış olabilir (Excel %5'i 0,05 saklar)
      if (typeof raw(r, k) === 'number' && v > 0 && v < 1) warnings.push(t('Satır {line}: {label} = {v} — yüzde olarak okundu (%{v}); hücre Excel yüzde biçimindeyse değer %{pct} olmalıydı, denetleyin', { line, label, v, pct: Math.round(v * 1e4) / 100 }));
      return v;
    };
    const curCell = get(r, 'currency');
    const cur = currencyCode(curCell, '') || currencyCode((CUR_SYM.exec(rawP) || [])[0], '') || list.currency;
    if (curCell && !currencyCode(curCell, '')) warnings.push(t('Satır {line}: para birimi tanınmadı ("{value}") — {currency} kabul edildi', { line, value: curCell, currency: list.currency }));
    const item = {
      poz: poz || `#${line}`, desc: desc || poz, unit: unitLabel(get(r, 'unit')) || '', price, currency: cur,
      waste: pct('waste', t('fire %')), labor: pct('labor', t('işçilik %')), cat: get(r, 'cat'), match: get(r, 'match'), note: get(r, 'note'),
    };
    if (!poz) warnings.push(t('Satır {line}: poz no yok — "{poz}" atandı', { line, poz: item.poz }));
    const k = fold(item.poz);
    if (seen.has(k)) { warnings.push(t('Satır {line}: "{poz}" pozu yineleniyor (satır {first}) — sonraki kayıt yok sayıldı', { line, poz: item.poz, first: seen.get(k) })); continue; }
    seen.set(k, line);
    list.items.push(item);
  }
  if (!list.items.length) errors.push(t('Listede geçerli kalem yok'));
  const noPrice = list.items.filter((x) => x.price == null).length;
  if (noPrice) warnings.push(tn('{n} kalemde birim fiyat boş (eşlenirse maliyete girmez)', noPrice));
  return { list, warnings, errors };
}

/** Hücre metni (XLSX sayısal hücresi: JavaScript sayı yazımı, ayraç yok) */
function cellText(c) { return c == null ? '' : typeof c === 'number' ? (Number.isFinite(c) ? String(c) : '') : String(c); }

// ---------------------------------------------------------------- sütun eşleme sihirbazı (saf mantık; arayüz: src/ext/budget.js FIYATAL)

/** Eşlenebilen alanlar (sihirbazın açılır listesi) */
export const MAP_FIELDS = COLUMNS.map((c) => ({ key: c.key, label: t(c.head) }));

/** Eşlemede eksik zorunlu alanlar: Birim Fiyat ve (Poz No ya da Tanım) */
export function mappingMissing(map) {
  const m = Array.isArray(map) ? map : [];
  const out = [];
  if (!m.includes('price')) out.push(t('Birim Fiyat'));
  if (!m.includes('poz') && !m.includes('desc')) out.push(t('Poz No ya da Tanım'));
  return out;
}

/**
 * Eşlemeyi sütun dizisine çevirir: ['poz', null, …] ya da {poz: 0, price: 3} → width uzunluğunda dizi.
 * Bilinmeyen alan adı ve aynı alanın ikinci kullanımı atılır (ilk sütun kazanır).
 */
export function normalizeMap(map, width = 0) {
  const keys = new Set(COLUMNS.map((c) => c.key));
  const arr = [];
  if (Array.isArray(map)) map.forEach((k, i) => { arr[i] = keys.has(k) ? k : null; });
  else if (map && typeof map === 'object') for (const [k, i] of Object.entries(map)) if (keys.has(k) && Number.isInteger(i) && i >= 0 && i < 16384) arr[i] = k;
  const n = Math.max(width, arr.length);
  const out = [], used = new Set();
  for (let i = 0; i < n; i++) { const k = arr[i] || null; if (k && !used.has(k)) { used.add(k); out.push(k); } else out.push(null); }
  return out;
}

/**
 * Başlık satırını arar: ilk maxScan satırda mapHeader ile en çok sütunu tanınan satır (zorunlu alanları tanınan satır önceliklidir).
 * Sayısal hücre başlık sayılmaz. Hiçbir satırda 2 sütun tanınmazsa index 0, ok false.
 * @returns {{index: number, map: (string|null)[], known: number, ok: boolean}}
 */
export function findHeaderRow(rows, maxScan = 40) {
  let best = { index: 0, map: [], known: 0, ok: false }, bestScore = -1;
  const n = Math.min(rows?.length || 0, maxScan);
  for (let i = 0; i < n; i++) {
    const r = rows[i];
    if (!Array.isArray(r)) continue;
    const { map, known } = mapHeader(r.map((c) => (typeof c === 'string' ? c : '')));
    const ok = !mappingMissing(map).length;
    const score = known + (ok ? 100 : 0);
    if (known >= 2 && score > bestScore) { best = { index: i, map, known, ok }; bestScore = score; }
  }
  return best;
}

const isNumCell = (v) => typeof v === 'number' || (typeof v === 'string' && /\d/.test(v) && parseNumber(v) != null);
/**
 * Sütun içeriğinden alan tahmini (başlık tanınmayan sütunlar için): para birimi, birim, yüzde, fiyat, poz kodu, tanım.
 * @param {(string|number)[]} values
 * @returns {{key: string|null, score: number}}
 */
export function guessColumnKind(values) {
  const v = (values || []).filter((x) => x != null && String(x).trim() !== '');
  if (!v.length) return { key: null, score: 0 };
  const s = (x) => String(x).trim();
  const share = (fn) => v.filter(fn).length / v.length;
  const cur = share((x) => typeof x === 'string' && s(x).length <= 4 && !!currencyCode(x, '') && !/\d/.test(x));
  if (cur >= 0.8) return { key: 'currency', score: cur };
  const unit = share((x) => typeof x === 'string' && UNIT_MAP.has(unitKey(x)));
  if (unit >= 0.7) return { key: 'unit', score: unit };
  const nums = v.filter(isNumCell);
  const numShare = nums.length / v.length;
  if (numShare >= 0.8) {
    if (v.some((x) => /%/.test(String(x))) && nums.every((x) => { const y = parseNumber(x); return y != null && y >= 0 && y <= 100; })) return { key: 'waste', score: numShare * 0.6 };
    return { key: 'price', score: numShare };
  }
  const code = share((x) => /^[\p{L}\d][\p{L}\d.\-/_]{1,24}$/u.test(s(x)) && /\d/.test(s(x)));
  const uniq = new Set(v.map((x) => fold(s(x)))).size / v.length;
  if (code >= 0.8 && uniq >= 0.9) return { key: 'poz', score: code };
  const avgLen = v.reduce((a, x) => a + s(x).length, 0) / v.length;
  if (avgLen >= 6 && share((x) => /\p{L}/u.test(s(x))) >= 0.7) return { key: 'desc', score: Math.min(1, avgLen / 20) };
  return { key: null, score: 0 };
}

/**
 * Sütun eşleme önerisi (FIYATAL sihirbazının başlangıç durumu): başlık satırı ve başlıktan tanınan alanlar; tanınmayan
 * sütunlar içerikten tahmin edilir (başlık eşleşmesi önceliklidir; bir alan yalnız bir sütuna atanır).
 * @param {(string|number)[][]} rows
 * @param {{headerRow?: number, sample?: number}} o headerRow −1: başlık yok
 * @returns {{headerRow: number, firstRow: number, width: number, map: (string|null)[], from: ('header'|'content'|null)[], missing: string[], ok: boolean}}
 */
export function suggestMapping(rows, o = {}) {
  const list = (rows || []).map((r) => (Array.isArray(r) ? r : []));
  const width = list.reduce((m, r) => Math.max(m, r.length), 0);
  const headerRow = Number.isInteger(o.headerRow) ? o.headerRow : findHeaderRow(list).index;
  const hdr = headerRow >= 0 && list[headerRow] ? list[headerRow].map((c) => (typeof c === 'string' ? c : '')) : [];
  const map = normalizeMap(hdr.length ? mapHeader(hdr).map : [], width);
  const from = map.map((k) => (k ? 'header' : null));
  const firstRow = headerRow + 1;
  const sample = list.slice(firstRow, firstRow + (o.sample || 200));
  const used = new Set(map.filter(Boolean));
  const guesses = [];
  for (let c = 0; c < width; c++) {
    if (map[c]) continue;
    const g = guessColumnKind(sample.map((r) => r[c]));
    if (g.key && !used.has(g.key)) guesses.push({ c, ...g });
  }
  guesses.sort((a, b) => b.score - a.score || a.c - b.c);
  for (const g of guesses) if (!used.has(g.key)) { map[g.c] = g.key; from[g.c] = 'content'; used.add(g.key); }
  const missing = mappingMissing(map);
  return { headerRow, firstRow, width, map, from, missing, ok: !missing.length };
}

/** Başlık imzası (aynı düzendeki dosyalar için hatırlanan eşleme): başlık hücreleri katlanmış, '|' ile */
export function mappingSignature(rows, headerRow) {
  const r = Array.isArray(rows?.[headerRow]) ? rows[headerRow] : [];
  return r.map((c) => headKey(typeof c === 'string' ? c : '')).join('|');
}

/** Fiyat listesi → satırlar (başlık + kalemler; şablon CSV ile aynı sütun sırası — XLSX/PDF yazımı için) */
export function priceListRows(list) {
  const n = (v) => (v == null ? '' : v);
  return [COLUMNS.map((c) => c.head), ...(list?.items || []).map((x) => [x.poz, x.desc, x.unit, n(x.price), x.currency, n(x.waste), n(x.labor), x.cat || '', x.match || '', x.note || ''])];
}

/** Fiyat listesini şablon biçiminde CSV'ye yazar (düzenleyip yeniden yüklemek için; sayılar saklandığı duyarlıkta) */
export function priceListCsv(list) {
  return toCsv([COLUMNS.map((c) => c.head), ...list.items.map((x) => [x.poz, x.desc, x.unit, csvFull(x.price), x.currency, csvFull(x.waste), csvFull(x.labor), x.cat || '', x.match || '', x.note || ''])]);
}

/** Boş şablon: başlık + açıklama satırları ('#' ile başlayanlar yüklemede yok sayılır) */
export const TEMPLATE_CSV = toCsv([
  ['# VoltCAD birim fiyat listesi şablonu. "#" ile başlayan satırlar okunmaz. Ayraç ; (Excel) — , ve sekme de kabul edilir.'],
  ['# Zorunlu: Birim Fiyat ve (Poz No veya Tanım). Para Birimi boşsa liste para birimi (TRY). Fire % ve İşçilik % 0–100.'],
  ['# Eşleşme: otomatik eşleştirme kuralı — + VE, | VEYA (ör. MCB+B16 A 1P|C16 A 1P) ya da /düzenli ifade/. Boşsa tanım sözcükleri benzerliği.'],
  COLUMNS.map((c) => c.head),
], { sep: ';' });

/**
 * KURGUSAL örnek liste — gerçek/resmî birim fiyat DEĞİLDİR. Poz numaraları ve tutarlar uydurmadır; yalnız biçimi ve
 * eşleştirmeyi denemek içindir. Para birimi bilerek ISO 4217 deneme kodu XTS'dir (gerçek bir para birimi değildir).
 */
export const EXAMPLE_CSV = toCsv([
  ['# KURGUSAL ÖRNEK — GERÇEK FİYAT DEĞİLDİR. Tutarlar uydurmadır; para birimi XTS (ISO 4217 deneme kodu).'],
  COLUMNS.map((c) => c.head),
  ['ORN-K.01', 'Örnek kablo NYM 3x1,5', 'm', '10', 'XTS', '5', '30', 'Kablolar', 'NYM 3x1,5', 'Kurgusal'],
  ['ORN-K.02', 'Örnek kablo NYM 3x2,5', 'm', '14', 'XTS', '5', '30', 'Kablolar', 'NYM 3x2,5', 'Kurgusal'],
  ['ORN-K.03', 'Örnek kablo NYM 5x2,5', 'm', '22', 'XTS', '5', '30', 'Kablolar', 'NYM 5x2,5', 'Kurgusal'],
  ['ORN-K.04', 'Örnek kablo NYY 5x10', 'm', '80', 'XTS', '3', '25', 'Kablolar', 'NYY 5x10', 'Kurgusal'],
  ['ORN-K.05', 'Örnek kablo NYY 5x16', 'm', '120', 'XTS', '3', '25', 'Kablolar', 'NYY 5x16', 'Kurgusal'],
  ['ORN-S.01', 'Örnek otomatik sigorta 1P B16', 'adet', '50', 'XTS', '', '20', 'Şalt', 'MCB+B16 A 1P', 'Kurgusal'],
  ['ORN-S.02', 'Örnek otomatik sigorta 1P C16', 'adet', '55', 'XTS', '', '20', 'Şalt', 'MCB+C16 A 1P', 'Kurgusal'],
  ['ORN-S.03', 'Örnek kaçak akım rölesi 2P 30 mA A tipi', 'adet', '300', 'XTS', '', '15', 'Şalt', 'KAK+30 mA A tipi 2P', 'Kurgusal'],
  ['ORN-S.04', 'Örnek kaçak akım rölesi 4P 30 mA A tipi', 'adet', '450', 'XTS', '', '15', 'Şalt', 'KAK+30 mA A tipi 4P', 'Kurgusal'],
  ['ORN-P.01', 'Örnek dağıtım panosu (boş gövde)', 'adet', '2000', 'XTS', '', '35', 'Pano', 'Dağıtım panosu', 'Kurgusal'],
  ['ORN-T.01', 'Örnek topraklı priz', 'adet', '40', 'XTS', '', '40', 'Semboller / bloklar', 'Topraklı priz', 'Kurgusal'],
  ['ORN-T.02', 'Örnek LED panel armatür', 'adet', '400', 'XTS', '', '25', 'Semboller / bloklar', 'LED panel', 'Kurgusal'],
  ['ORN-T.03', 'Örnek spot armatür', 'adet', '120', 'XTS', '', '30', 'Semboller / bloklar', 'Spot', 'Kurgusal'],
  ['ORN-B.01', 'Örnek kablo kanalı 100x60', 'm', '60', 'XTS', '5', '35', 'Kanal / boru', '/kanal|tava/', 'Kurgusal'],
  ['ORN-B.02', 'Örnek spiral boru Ø20', 'm', '6', 'XTS', '10', '40', 'Kanal / boru', '/boru|spiral/', 'Kurgusal'],
], { sep: ';' });
