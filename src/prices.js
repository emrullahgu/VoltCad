// Birim fiyat listeleri (poz / tanım / birim / birim fiyat / para birimi / fire % / işçilik %) — saf mantık, DOM yok.
// Kullanıcı kendi listesini CSV olarak yükler (Excel'de "CSV (virgülle/noktalı virgülle ayrılmış)" ya da
// "Unicode metin" ile kaydedilmiş sayfa; sekme ayraçlı yapıştırma da olur). VoltCAD resmî/gerçek birim fiyat
// DAĞITMAZ: yalnız boş şablon (TEMPLATE_CSV) ve açıkça kurgusal bir örnek (EXAMPLE_CSV) vardır.
// Arayüz: src/ext/boqcost.js · Maliyet hesabı: src/boqcost.js · Belge: docs/features/boqcost.md
//
// Veri modeli fikri IfcOpenShell ifc5d (LGPL-3.0-or-later) maliyet çizelgelerinden alınmıştır (yalnız fikir, kod yok):
// IfcCostSchedule (fiyat listesi) → IfcCostItem (poz) → IfcCostValue (birim fiyat, alt bileşen: işçilik payı).

/** Şablon sütunları (sıra = başlıksız dosyada konumsal okuma sırası) */
export const COLUMNS = [
  { key: 'poz', head: 'Poz No', alias: ['pozno', 'poz', 'poznumarasi', 'pozsirano', 'kod', 'code', 'itemcode', 'malzemekodu', 'stokkodu', 'id'] },
  { key: 'desc', head: 'Tanım', alias: ['tanim', 'tanimi', 'aciklama', 'description', 'desc', 'kalem', 'malzeme', 'malzemeadi', 'isinadi', 'isintanimi', 'adi', 'ad', 'name'] },
  { key: 'unit', head: 'Birim', alias: ['birim', 'unit', 'olcubirimi', 'uom'] },
  { key: 'price', head: 'Birim Fiyat', alias: ['birimfiyat', 'birimfiyati', 'fiyat', 'fiyati', 'price', 'unitprice', 'bf', 'rate'] },
  { key: 'currency', head: 'Para Birimi', alias: ['parabirimi', 'doviz', 'dovizcinsi', 'currency', 'pb', 'cur'] },
  { key: 'waste', head: 'Fire %', alias: ['fire', 'firepayi', 'fireorani', 'waste', 'wastepct', 'wastage'] },
  { key: 'labor', head: 'İşçilik %', alias: ['iscilik', 'iscilikpayi', 'iscilikorani', 'labor', 'labour', 'laborshare', 'labourshare'] },
  { key: 'cat', head: 'Kategori', alias: ['kategori', 'grup', 'category', 'group', 'sinif'] },
  { key: 'match', head: 'Eşleşme', alias: ['eslesme', 'eslestirme', 'match', 'anahtar', 'keywords'] },
  { key: 'note', head: 'Not', alias: ['not', 'notlar', 'note', 'notes', 'kaynak', 'source'] },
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
};
const UNIT_LABEL = { m: 'm', km: 'km', '100m': '100 m', adet: 'adet', takim: 'takım', kg: 'kg', m2: 'm²', m3: 'm³', goturu: 'götürü' };
const UNIT_MAP = new Map(Object.entries(UNIT_ALIASES).flatMap(([k, a]) => a.map((x) => [x, k])));
/** Birim kanonik anahtarı ('m', 'adet', …); tanınmazsa katlanmış metin */
export function unitKey(u) {
  const k = fold(u).replace(/[\s.]/g, '').replace(/²/g, '2').replace(/³/g, '3');
  return UNIT_MAP.get(k) || k;
}
/** Kanonik birimin görünen adı */
export const unitLabel = (u) => UNIT_LABEL[unitKey(u)] || String(u ?? '').trim();
const PER_M = { m: 1, km: 1000, '100m': 100 };
/**
 * Miktar biriminden fiyat birimine çarpan: miktar(qtyUnit) × çarpan = miktar(priceUnit).
 * Uzunlukta m / km / 100 m dönüştürülür; aynı birimde 1; uyumsuzsa {factor: 1, ok: false}.
 */
export function unitFactor(qtyUnit, priceUnit) {
  const a = unitKey(qtyUnit), b = unitKey(priceUnit);
  if (!b || a === b) return { factor: 1, ok: true };
  if (PER_M[a] && PER_M[b]) return { factor: PER_M[a] / PER_M[b], ok: true };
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
function parseNum(s, dec) {
  let t = String(s ?? '').trim();
  if (!t) return null;
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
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
  if (parts.length > 1 && parts.slice(1).some((p) => !/^\d{3}/.test(p))) return null;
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
    if (nc === 1) { if (/,\d{3}$/.test(t)) { ambiguous++; wComma++; } else comma++; }
    if (nd === 1) { if (/\.\d{3}$/.test(t)) { ambiguous++; wDot++; } else dot++; }
  }
  if (comma !== dot) return { dec: comma > dot ? ',' : '.', basis: 'strong', ambiguous };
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

/** Ayraç kestirimi: ilk anlamlı satırlarda tırnak dışı ; \t , sayısı (Excel "sep=;" satırı önceliklidir) */
export function detectDelimiter(text) {
  const m = /^\ufeff?sep=(.)\s*$/im.exec(text.split(/\r?\n/, 1)[0] || '');
  if (m) return m[1];
  const lines = text.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#')).slice(0, 20);
  let best = ';', bestScore = -1;
  for (const d of [';', '\t', ',', '|']) {
    const counts = lines.map((l) => { let n = 0, q = false; for (const ch of l) { if (ch === '"') q = !q; else if (ch === d && !q) n++; } return n; });
    const nz = counts.filter((c) => c > 0);
    if (!nz.length) continue;
    // tutarlılık: satırların çoğunda aynı sayıda ayraç
    const mode = nz.sort((a, b) => nz.filter((x) => x === b).length - nz.filter((x) => x === a).length)[0];
    const score = counts.filter((c) => c === mode).length * 10 + mode;
    if (score > bestScore) { bestScore = score; best = d; }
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
  const s = s0.replace(/^sep=.[ \t]*\r?\n/i, ''); // Excel ayraç satırı
  const rows = [];
  let row = [], cell = '', q = false, i = 0, atStart = true;
  const pushRow = () => {
    row.push(cell); cell = '';
    const first = row[0]?.trim() || '';
    const blank = row.every((c) => !c.trim());
    if (!blank && !(row.length === 1 && /^sep=.$/i.test(first)) && !(atStart && first.startsWith('#'))) rows.push(row);
    row = []; atStart = true;
  };
  while (i < s.length) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { cell += '"'; i += 2; continue; } q = false; i++; continue; }
      cell += ch; i++; continue;
    }
    if (ch === '"' && !cell.trim()) { q = true; cell = ''; i++; continue; }
    if (ch === d) { row.push(cell); cell = ''; atStart = false; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { pushRow(); i++; continue; }
    cell += ch; i++;
  }
  if (cell || row.length) pushRow();
  return rows;
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[";\r\n]|^\s|\s$/.test(s) || s.includes(',') ? `"${s.replace(/"/g, '""')}"` : s;
};
/** Satırları ';' ayraçlı, UTF-8 BOM'lu CSV'ye çevirir (Türkçe Excel doğrudan açar) */
export function toCsv(rows) { return '\ufeff' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n') + '\r\n'; }
/** Sayıyı Türkçe Excel'in okuyacağı biçimde yazar (ondalık virgül, binlik ayraçsız) */
export const csvNum = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '' : (+(+v).toFixed(d)).toString().replace('.', ','));

// ---------------------------------------------------------------- fiyat listesi

let seq = 0;
/** Kısa, çakışmasız liste kimliği */
export const newListId = () => `L${Date.now().toString(36)}${(seq++).toString(36)}`;

/**
 * Başlık satırını sütun anahtarlarına eşler.
 * @returns {{map: (string|null)[], known: number}}
 */
export function mapHeader(cells) {
  const map = cells.map((c) => {
    const k = headKey(c);
    if (!k) return null;
    const exact = COLUMNS.find((x) => x.alias.includes(k));
    if (exact) return exact.key;
    // önek eşleşmesi ('Birim Fiyatı (TL)' → birimfiyati…): en uzun eşanlamlı kazanır ('birim' değil 'birimfiyati')
    let best = null, len = 3;
    for (const x of COLUMNS) for (const a of x.alias) if (a.length > len && k.startsWith(a)) { best = x; len = a.length; }
    return best ? best.key : null;
  });
  // aynı anahtar iki kez: ilki kullanılır
  const seen = new Set();
  for (let i = 0; i < map.length; i++) { if (map[i] && seen.has(map[i])) map[i] = null; else if (map[i]) seen.add(map[i]); }
  return { map, known: seen.size };
}

/**
 * CSV metninden fiyat listesi.
 * @param {string} text
 * @param {{name?: string, currency?: string, source?: string, decimal?: ','|'.'|null}} o
 * @returns {{list: {id, name, currency, source, date, items: object[]}, warnings: string[], errors: string[]}}
 */
export function parsePriceList(text, o = {}) {
  const warnings = [], errors = [];
  const src = String(text ?? '').replace(/^\ufeff/, '');
  const delim = detectDelimiter(src);
  const rows = parseCsv(src, delim);
  const list = { id: o.id || newListId(), name: String(o.name || 'Fiyat listesi').trim() || 'Fiyat listesi', currency: currencyCode(o.currency, 'TRY'), source: o.source || '', date: o.date || new Date().toISOString().slice(0, 10), items: [] };
  if (!rows.length) { errors.push('Dosyada satır yok'); return { list, warnings, errors }; }
  let { map, known } = mapHeader(rows[0]);
  let body = rows.slice(1);
  if (!map.includes('price') || !(map.includes('poz') || map.includes('desc'))) {
    if (known >= 2) errors.push('Başlık satırında "Birim Fiyat" ve "Poz No" ya da "Tanım" sütunu bulunamadı');
    else { map = COLUMNS.map((c) => c.key); body = rows; warnings.push('Başlık satırı tanınmadı: sütunlar şablon sırasıyla okundu (Poz No; Tanım; Birim; Birim Fiyat; …)'); }
    if (errors.length) return { list, warnings, errors };
  }
  const col = (k) => map.indexOf(k);
  const get = (r, k) => (col(k) >= 0 ? String(r[col(k)] ?? '').trim() : '');
  let dec = o.decimal || null;
  if (!dec) {
    const di = detectDecimalInfo(body.map((r) => get(r, 'price')), decimalHint(delim));
    dec = di.dec;
    if (di.ambiguous && di.basis !== 'strong') {
      const how = dec === ',' ? '"." binlik, "," ondalık' : dec === '.' ? '"." ondalık, "," binlik' : 'her hücre kendi içinden';
      warnings.push(`${di.ambiguous} fiyat hücresi "1.250" gibi belirsiz (binlik mi ondalık mı?): ${how} kabul edildi${di.basis === 'hint' ? ` (CSV ayracı "${delim === '\t' ? 'sekme' : delim}")` : ''} — tutarları denetleyin`);
    }
  }
  const seen = new Map();
  body.forEach((r, i) => {
    const line = i + (body === rows ? 1 : 2);
    const poz = get(r, 'poz'), desc = get(r, 'desc');
    if (!poz && !desc) return;
    const rawP = get(r, 'price');
    const price = parseNumber(rawP, dec);
    if (rawP && price == null) warnings.push(`Satır ${line}: birim fiyat okunamadı ("${rawP}")`);
    if (price != null && price < 0) warnings.push(`Satır ${line}: negatif birim fiyat`);
    const pct = (k, label) => {
      const raw = get(r, k);
      if (!raw) return null;
      const v = parseNumber(raw, dec);
      if (v == null || v < 0 || v > 100) { warnings.push(`Satır ${line}: ${label} 0–100 aralığında olmalı ("${raw}")`); return null; }
      return v;
    };
    const curCell = get(r, 'currency');
    const cur = currencyCode(curCell, '') || currencyCode((CUR_SYM.exec(rawP) || [])[0], '') || list.currency;
    if (curCell && !currencyCode(curCell, '')) warnings.push(`Satır ${line}: para birimi tanınmadı ("${curCell}") — ${list.currency} kabul edildi`);
    const item = {
      poz: poz || `#${line}`, desc: desc || poz, unit: unitLabel(get(r, 'unit')) || '', price, currency: cur,
      waste: pct('waste', 'fire %'), labor: pct('labor', 'işçilik %'), cat: get(r, 'cat'), match: get(r, 'match'), note: get(r, 'note'),
    };
    if (!poz) warnings.push(`Satır ${line}: poz no yok — "${item.poz}" atandı`);
    const k = fold(item.poz);
    if (seen.has(k)) { warnings.push(`Satır ${line}: "${item.poz}" pozu yineleniyor (satır ${seen.get(k)}) — sonraki kayıt yok sayıldı`); return; }
    seen.set(k, line);
    list.items.push(item);
  });
  if (!list.items.length) errors.push('Listede geçerli kalem yok');
  const noPrice = list.items.filter((x) => x.price == null).length;
  if (noPrice) warnings.push(`${noPrice} kalemde birim fiyat boş (eşlenirse maliyete girmez)`);
  return { list, warnings, errors };
}

/** Fiyat listesini şablon biçiminde CSV'ye yazar (düzenleyip yeniden yüklemek için) */
export function priceListCsv(list) {
  return toCsv([COLUMNS.map((c) => c.head), ...list.items.map((x) => [x.poz, x.desc, x.unit, csvNum(x.price, 4), x.currency, csvNum(x.waste, 2), csvNum(x.labor, 2), x.cat || '', x.match || '', x.note || ''])]);
}

/** Boş şablon: başlık + açıklama satırları ('#' ile başlayanlar yüklemede yok sayılır) */
export const TEMPLATE_CSV = toCsv([
  ['# VoltCAD birim fiyat listesi şablonu. "#" ile başlayan satırlar okunmaz. Ayraç ; (Excel) — , ve sekme de kabul edilir.'],
  ['# Zorunlu: Birim Fiyat ve (Poz No veya Tanım). Para Birimi boşsa liste para birimi (TRY). Fire % ve İşçilik % 0–100.'],
  ['# Eşleşme: otomatik eşleştirme kuralı — + VE, | VEYA (ör. MCB+B16 A 1P|C16 A 1P) ya da /düzenli ifade/. Boşsa tanım sözcükleri benzerliği.'],
  COLUMNS.map((c) => c.head),
]);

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
]);
