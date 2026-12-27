// Ajan isteklerinde kişisel veri gizleme (saf mantık, DOM yok; node --test ile sınanır). Ayrıntı: docs/features/agent-keys-privacy.md
//
// Amaç (KVKK 6698 md. 4(2)(ç) "ölçülülük / veri en aza indirme", GDPR md. 5(1)(c)): bulut yapay zekâ sağlayıcısına giden
// istem, sohbet geçmişi ve araç sonuçlarındaki kişisel verileri GÖNDERMEDEN ÖNCE yer tutucuyla değiştirmek.
//
//   const r = createRedactor({ rules, custom });
//   r.redactText('ÇİZEN: Ahmet Yılmaz')            → 'ÇİZEN: [AD_1]'
//   r.redactRequest({system, messages, tools})       → gizlenmiş kopya (agent-core provider.complete girdisi)
//   r.restoreText('[AD_1] onayladı')                 → 'Ahmet Yılmaz onayladı'   (yanıt yalnız YEREL olarak geri açılır)
//   r.report()                                       → [{kind, placeholder, original, count}] (önizleme için)
//
// Kurallar ve sınırlar:
//   - Gizleme DESEN TABANLIDIR, kaçırma olur (plan §4). Önizleme bu yüzden zorunludur; scan() kalan şüpheli desenleri gösterir.
//   - Aynı değer aynı oturumda hep aynı yer tutucuyu alır (model "[AD_1]"e tutarlı biçimde başvurabilir).
//   - GEOMETRİ BOZULMAZ: JSON araç sonuçlarında yalnız dize değerleri taranır; sayılar (koordinat, uzunluk, açı) hiç
//     değişmez. Düz metinde sayı desenleri ondalık / basamak sınırı korumalıdır (12345678901.5 bir TCKN değildir).
//   - Yer tutucular ASCII ve sabittir ([AD_1], [TCKN_1] …); çevrilmezler (arayüz metni değil, istek verisidir).
//   - Varsayılan liste plan §6 K-A8 kararına bağlıdır; K-A8'de kalın (önerilen) seçenek YOKTUR. Aşağıdaki varsayılanlar
//     geliştirici önerisidir, kullanıcı / hukukçu onayı beklemektedir (docs/features/agent-keys-privacy.md → "K-A8").
import { t } from '../i18n.js';

/** Kural kimlikleri ve varsayılanları (sıra = uygulama sırası değil, arayüz sırası) */
export const RULES = Object.freeze([
  { id: 'tckn', def: true },        // T.C. kimlik numarası (11 hane + NVİ sağlama algoritması)
  { id: 'phone', def: true },       // telefon / faks (TR biçimleri ve +ülke kodlu)
  { id: 'email', def: true },       // e-posta adresi
  { id: 'iban', def: true },        // IBAN (ISO 13616 mod-97 doğrulamalı)
  { id: 'titleblock', def: true },  // antet etiketli alanlar: ÇİZEN / KONTROL / ONAY … ad, sicil, iletişim
  { id: 'honorific', def: true },   // unvanlı adlar: Müh., Mimar, Dr., Sn. …
  { id: 'path', def: true },        // dosya yolundaki işletim sistemi kullanıcı adı
  { id: 'custom', def: true },      // kullanıcının kendi listesi (firma, kişi, adres …)
]);

/** Kural adları (arayüz) */
export function ruleLabel(id) {
  switch (id) {
    case 'tckn': return t('T.C. kimlik numarası');
    case 'phone': return t('Telefon ve faks numaraları');
    case 'email': return t('E-posta adresleri');
    case 'iban': return t('IBAN');
    case 'titleblock': return t('Antet alanları (çizen, kontrol, onay, sicil, iletişim)');
    case 'honorific': return t('Unvanlı adlar (Müh., Mimar, Dr., Sn. …)');
    case 'path': return t('Dosya yolundaki kullanıcı adı');
    case 'custom': return t('Kendi listem (firma, kişi, adres …)');
    default: return id;
  }
}

/** Varsayılan ayar: {rules: {id: bool}, custom: [], local: false (yerel sunucuda da gizle)} */
export function defaultSettings() {
  return { rules: Object.fromEntries(RULES.map((r) => [r.id, r.def])), custom: [], local: false };
}

/** Ayarı normalleştir (bilinmeyen kurallar düşer, eksikler varsayılanı alır; özel terimler 2–200 karakter, en çok 500) */
export function normSettings(s = {}) {
  const d = defaultSettings();
  const rules = {};
  for (const r of RULES) rules[r.id] = typeof s?.rules?.[r.id] === 'boolean' ? s.rules[r.id] : d.rules[r.id];
  const custom = [];
  for (const x of Array.isArray(s?.custom) ? s.custom : []) {
    const v = String(x ?? '').trim().slice(0, 200);
    if (v.length >= 2 && !custom.includes(v)) custom.push(v);
    if (custom.length >= 500) break;
  }
  return { rules, custom, local: s?.local === true };
}

// ---------------------------------------------------------------- doğrulayıcılar
/**
 * T.C. kimlik numarası sağlaması (Nüfus ve Vatandaşlık İşleri algoritması; kamuya açık):
 *   11 hane, ilk hane 0 değil; d10 = ((d1+d3+d5+d7+d9)·7 − (d2+d4+d6+d8)) mod 10; d11 = (d1+…+d10) mod 10
 */
export function isTckn(s) {
  const x = String(s ?? '');
  if (!/^[1-9]\d{10}$/.test(x)) return false;
  const d = [...x].map(Number);
  const odd = d[0] + d[2] + d[4] + d[6] + d[8];
  const even = d[1] + d[3] + d[5] + d[7];
  const d10 = (((odd * 7 - even) % 10) + 10) % 10;
  if (d10 !== d[9]) return false;
  return d.slice(0, 10).reduce((a, b) => a + b, 0) % 10 === d[10];
}

/** IBAN mod-97 doğrulaması (ISO 13616-1; boşluklar yok sayılır). TR IBAN 26 karakterdir. */
export function isIban(s) {
  const x = String(s ?? '').replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(x)) return false;
  if (x.startsWith('TR') && x.length !== 26) return false;
  const r = x.slice(4) + x.slice(0, 4);
  let m = 0;
  for (const ch of r) {
    const v = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const c of v) m = (m * 10 + (c.charCodeAt(0) - 48)) % 97;
  }
  return m === 1;
}

/** Küçük harfli bitişik IBAN: nesne UID'leri de harf-rakam karışımıdır ve sağlamayı rastlantıyla geçebilir; çoğu harf olan değer sayılmaz */
const isIbanAny = (s) => isIban(s) && (/\s/.test(s) || s.slice(4).replace(/\d/g, '').length <= 6);

// ---------------------------------------------------------------- etiketler
/** Büyük harfe çevir, Türkçe aksanları sadeleştir, harf / rakam dışını at: 'Çizen Adı' → 'CIZENADI' */
export function normLabel(s) {
  return String(s ?? '').toLocaleUpperCase('tr-TR')
    .replace(/[ÇĞİÖŞÜÂÎÛ]/g, (c) => ({ Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U', Â: 'A', Î: 'I', Û: 'U' }[c]))
    .replace(/[^A-Z0-9]/g, '');
}

// antet / öznitelik etiketleri (normLabel biçiminde). Genel 'NAME' / 'AD' yalnız öznitelik bağlamında (tag+value) geçerlidir:
// katman ve blok adları da 'name' anahtarını kullanır, onlar gizlenmez.
const NAME_LABELS = new Set([
  'CIZEN', 'CIZENADI', 'TASARLAYAN', 'TASARIMCI', 'KONTROLEDEN', 'ONAYLAYAN',
  'PROJEMUELLIFI', 'MUELLIF', 'MUHENDIS', 'MIMAR', 'HAZIRLAYAN', 'DUZENLEYEN', 'SORUMLUMUHENDIS', 'FENNISORUMLU',
  'YAPIDENETIM', 'ISVEREN', 'MALSAHIBI', 'ADISOYADI', 'ADSOYAD', 'ADSOYADI', 'YAPIMCI', 'MUSTERI', 'YUKLENICI',
  'DRAWN', 'DRAWNBY', 'DESIGNEDBY', 'DESIGNER', 'CHECKEDBY', 'APPROVEDBY', 'ENGINEER',
  'AUTHOR', 'CLIENT', 'CUSTOMER', 'PREPAREDBY', 'REVIEWEDBY', 'OWNERNAME', 'FULLNAME',
]);
// "zayıf" ad etiketleri: aynı sözcük teknik anlamda da kullanılır ("Tasarım: 4x16 mm² NYY", "KONTROL: uygun", "Sorumlu: Hat 3").
// Değer yalnız kişi adına benziyorsa (looksLikeName) gizlenir; JSON anahtarı olarak ({kontrol: 'uygun'}) hiç sayılmaz,
// yalnız düz metin etiketi ya da öznitelik çifti ({tag: 'KONTROL', value}) bağlamında geçerlidir.
const WEAK_NAME_LABELS = new Set(['CIZIM', 'TASARIM', 'KONTROL', 'ONAY', 'SORUMLU', 'DESIGNED', 'CHECKED', 'APPROVED']);
const NAME_TAG_ONLY = new Set(['NAME', 'AD', 'ADI', 'ISIM', 'SOYAD', 'SOYADI', 'OWNER', 'SAHIBI']);
const ID_LABELS = new Set([
  'SICIL', 'SICILNO', 'ODASICIL', 'ODASICILNO', 'SICILNUMARASI', 'TC', 'TCNO', 'TCKN', 'TCKIMLIKNO', 'KIMLIKNO', 'KIMLIK',
  'VKN', 'VERGINO', 'VERGINUMARASI', 'VERGIKIMLIKNO', 'REGISTRATIONNO', 'LICENSENO', 'IDNO',
]);
const CONTACT_LABELS = new Set([
  'TEL', 'TELEFON', 'TELNO', 'GSM', 'CEP', 'CEPTEL', 'FAKS', 'FAX', 'ADRES', 'ADDRESS', 'EPOSTA', 'EMAIL', 'MAIL', 'PHONE', 'MOBILE',
]);

/**
 * Etiket hangi sınıfta: 'name' | 'weakname' | 'id' | 'contact' | null.
 *   tagContext: öznitelik etiketi mi (genel ad etiketleri de geçerli)
 *   weak: zayıf ad etiketleri ('weakname') döndürülsün mü (JSON anahtarı bağlamında false)
 */
export function labelKind(label, { tagContext = false, weak = true } = {}) {
  const n = normLabel(label);
  if (!n) return null;
  if (NAME_LABELS.has(n) || (tagContext && NAME_TAG_ONLY.has(n))) return 'name';
  if (weak && WEAK_NAME_LABELS.has(n)) return 'weakname';
  if (ID_LABELS.has(n)) return 'id';
  if (CONTACT_LABELS.has(n)) return 'contact';
  return null;
}

// kişi adı olmayan, antet alanlarında sık geçen sözcükler (normLabel biçiminde)
const NOT_NAME_WORDS = new Set([
  'UYGUN', 'UYGUNDUR', 'UYGUNDEGIL', 'EVET', 'HAYIR', 'VAR', 'YOK', 'TAMAM', 'ONAYLANDI', 'ONAYLI', 'RED', 'BEKLIYOR', 'YAPILDI',
  'HAT', 'PANO', 'KABLO', 'TABLO', 'BOLUM', 'KAT', 'BLOK', 'TIP', 'NOT', 'YOKTUR', 'GECERLI', 'IPTAL', 'REVIZYON',
  'YES', 'NO', 'OK', 'NA', 'NONE', 'PASS', 'FAIL', 'APPROVED', 'CHECKED', 'PENDING', 'REV', 'TYPE', 'LINE', 'PANEL',
]);

// tümü büyük harfli unvandan sonra gelen, ad olmayan sözcükler ("MİMAR VE MÜHENDİSLER ODASI", "MÜHENDİS İMZASI", "BAY BAYAN WC")
const NOT_NAME_CAPS = new Set(['VE', 'VEYA', 'ODASI', 'PROJE', 'PROJESI', 'PROJELERI', 'ONAYI', 'IMZA', 'IMZASI', 'KASE', 'KASESI', 'ADI', 'UNVANI', 'BAYAN', 'WC', 'TUVALET', 'TUVALETI']);

/**
 * Etiketli alandaki baştaki büyük harfli sözcük dizisi bir kişi adına benziyor mu (zayıf etiketler için):
 *   - ilk sözcük sıradan bir sözcük değil (NOT_NAME_WORDS: 'Uygun', 'Hat', 'OK' …)
 *   - tek sözcükse ardından rakam gelmiyor ('Hat 3', 'NYY 4x16') ve 4 harften kısa büyük harfli kısaltma değil ('NYY')
 *   seq: NAME_SEQ eşleşmesi, rest: dizinin ardından kalan metin
 */
export function looksLikeName(seq, rest = '') {
  const words = String(seq ?? '').trim().split(/[ \t]+/).filter(Boolean);
  if (!words.length || words.length > 4) return false;
  if (NOT_NAME_WORDS.has(normLabel(words[0]))) return false;
  if (words.length === 1) {
    if (/^[ \t]*[\p{N}]/u.test(rest)) return false;
    const w = words[0].replace(/[.'’\-]/g, '');
    if (w.length < 4 && w === w.toLocaleUpperCase('tr-TR')) return false;
  }
  return true;
}

const KIND_TAG = { name: 'AD', id: 'NO', contact: 'ILETISIM', tckn: 'TCKN', phone: 'TEL', email: 'EPOSTA', iban: 'IBAN', path: 'KULLANICI', custom: 'GIZLI' };
const PLACEHOLDER_RE = /\[(AD|NO|ILETISIM|TCKN|TEL|EPOSTA|IBAN|KULLANICI|GIZLI)_(\d{1,5})\]/g;
export const isPlaceholder = (s) => /^\[(AD|NO|ILETISIM|TCKN|TEL|EPOSTA|IBAN|KULLANICI|GIZLI)_\d{1,5}\]$/.test(String(s));

// ---------------------------------------------------------------- harf biçimleri ve sınırlar
// JS'in /i bayrağı i–İ ve ı–I çiftlerini eşlemez ("Işık" ≠ "IŞIK", "İzmir" ≠ "izmir"). Bir metin başka dilin kuralıyla büyütülüp
// küçültülünce dördü birbirine karışır (YILMAZ → yilmaz); bu yüzden dördü ve birleşen noktalı yazımlar tek harf sayılır.
const I_ANY = '[iıIİ]\u0307?';
const withNfd = (c) => { const d = c.normalize('NFD'); return d === c ? escapeRe(c) : `(?:${c}|${d})`; };
/** Desen kaynağındaki harfleri çevirir; kaçış dizilerine (\. \t) dokunmaz */
const mapLetters = (src, fn) => src.replace(/\\.|\p{L}/gu, (c) => (c[0] === '\\' ? c : fn(c)));
const anyCaseSrc = (src) => mapLetters(src, (c) => (/[iıIİ]/.test(c) ? I_ANY : `(?:${withNfd(c.toLowerCase())}|${withNfd(c.toUpperCase())})`));
const capsSrc = (src) => mapLetters(src, (c) => (/[iıIİ]/.test(c) ? '[Iİ]\u0307?' : withNfd(c.toUpperCase())));
// Sözcüğe bitişik MTEXT / TEXT kodu ("\PYılmaz", "{\LYılmaz}", "%%uYılmaz") sözcüğün harfi değildir.
const CODE_END = String.raw`(?<=\\[PNLlOoKk]|%%[uUoOkKcCdDpP])`;
const WB = String.raw`(?:(?<![\p{L}\p{N}\p{M}])|${CODE_END})`;
// ---------------------------------------------------------------- liste terimi → desen
// Terim yazıldığı gibi değil, çizimde ve dosya adında geçebileceği her yazımla aranır (hepsi 'giu' bayrağıyla):
//   - harfler arasında biçim kodu ya da görünmez karakter olabilir ("Y{\H0.8x;ILMAZ}", yumuşak tire)
//   - sözcükler arasında boşluk, satır sonu, MTEXT kodu, "_", "-", "." olabilir; 5+ harfli terimde bitişik de yazılabilir
//   - 5+ harfli terim aksansız da yazılmış olabilir (YILMAZ_INSAAT.dwg, LEFEVRE); 6+ harflide listedeki aksansız harf de aksanlıyı
//     bulur. Kısa terimde yalnız kendi harfleri geçer: "Şen" terimi "sen" sözcüğünü gizlemez.
// İki ters bölü: istem metnine gömülü JSON'da (çizim özeti) kaçışlanmış kod
const CODES = String.raw`\u00AD\u200B-\u200F\u2060\uFEFF{}]|\\{1,2}[ACFHQTWacfhpqtw][^;\\{}\r\n]{0,80};|\\{1,2}[LlOoKk]|%%[uUoOkK]`;
const INTRA = `(?:[${CODES})*`;
const GAP = String.raw`(?:[\s_.\-‐-–${CODES}|\\{1,2}[PNnrt~])`;
const NUM_GAP = String.raw`(?:[\s_\-${CODES}|\\{1,2}[PNnrt~])`; // rakama bitişik ayırıcı nokta sayılmaz: "12-34" terimi 12.34 sayısını bulmaz
/** Aksansız küçük harf → aynı harfin aksanlı ve tam genişlikli yazımları */
const VARIANTS = {};
for (const [a, b] of [[0xc0, 0x24f], [0x386, 0x3ce], [0x400, 0x4ff], [0x622, 0x6d3], [0x1e00, 0x1eff], [0xff10, 0xff5a]]) {
  for (let i = a; i <= b; i++) { const c = String.fromCharCode(i), d = baseOf(c); if (/^[\p{L}\p{N}]$/u.test(c) && d !== c.toLowerCase()) VARIANTS[d] = (VARIANTS[d] || '') + c; }
}
function baseOf(c) { return { ı: 'i', ł: 'l', Ł: 'l', ø: 'o', Ø: 'o', đ: 'd', Đ: 'd', ة: 'ه', ٱ: 'ا' }[c] || c.normalize('NFKD')[0].toLowerCase(); }
const EAST = /[\p{sc=Han}\p{sc=Hangul}\p{sc=Katakana}\p{sc=Hiragana}]/u;
const ARABIC = /\p{sc=Arabic}/u;
function letterSrc(c, n) {
  if (EAST.test(c)) return withNfd(c);
  const b = baseOf(c);
  if (ARABIC.test(c)) return `[${b}${VARIANTS[b] || ''}${n >= 5 && /[يى]/.test(c) ? 'يى' : ''}]\\p{M}*ـ*`; // kısa sözcükte ayrı: "علي" (ad) ≠ "على" (üzerinde)
  if (n >= 6) return /[iıIİ]/.test(c) ? `[iıIİ${VARIANTS.i}]\\p{M}*` : `[${b}${VARIANTS[b] || ''}]\\p{M}*`;
  if (/[iıIİ]/.test(c)) return I_ANY;
  return b !== c.toLowerCase() && (n === 5 || b === 'е') ? `(?:${withNfd(c)}|${b})` : withNfd(c);
}
/** Terim → {parts: [{src, ch}], start, end} (start / end: sözcük sınırı) */
function termParts(term) {
  const x = term.normalize('NFC').replace(/^[\s_\-]+|[\s_\-]+$/gu, '');
  if (!/[\p{L}\p{N}]/u.test(x)) return { parts: [{ src: escapeRe(term) }], start: '', end: '' };
  const n = (x.match(/\p{L}/gu) || []).reduce((k, c) => k + (EAST.test(c) ? 2 : 1), 0), parts = []; // hece ve im iki harf sayılır
  for (const m of x.matchAll(/[\s_\-‐-–]+|[iıIİ]\u0307?|ss|[ßẞ]|[aou]e|['’‘ʼ`´]|./giu)) {
    const c = m[0];
    if (/^[\s_\-‐-–]/.test(c)) {
      const digits = (x[m.index - 1] + x[m.index + c.length]).replace(/\P{N}/gu, '').length;
      parts.push({ src: (digits ? NUM_GAP : GAP) + (n >= 5 && digits < 2 ? '*' : '+') });
    }
    else if (/^(?:ss|ß)$/iu.test(c)) parts.push({ src: `(?:s${INTRA}s|ß)`, ch: true });
    else if (/^[aou]e$/i.test(c)) parts.push({ src: `(?:${letterSrc(c[0], n)}${INTRA}${letterSrc(c[1], n)}${n >= 6 ? '|' + withNfd({ a: 'ä', o: 'ö', u: 'ü' }[c[0].toLowerCase()]) : ''})`, ch: true });
    else if (/^[äöü]$/i.test(c) && n >= 5) parts.push({ src: `(?:${letterSrc(c, n)}|${baseOf(c)}e)`, ch: true });
    else if (/^['’‘ʼ`´]$/.test(c)) parts.push({ src: `['’‘ʼ\`´]${n >= 5 ? '?' : ''}`, ch: true });
    else if (/^\p{L}/u.test(c)) parts.push({ src: letterSrc(c[0] === c ? c : /^[iıIİ]/.test(c) ? 'i' : c, n), ch: true });
    else parts.push({ src: c === '.' && n >= 5 ? '\\.?' : escapeRe(c), ch: /\p{N}/u.test(c) });
  }
  // "الخطيب" terimi "للخطيب" yazımında elifini yitirir
  if (/^ال/.test(x)) parts[0].src += '?';
  for (let i = 1; i < parts.length; i++) if (parts[i].ch && parts[i - 1].ch) parts[i].src = INTRA + parts[i].src;
  const first = x.match(/[\p{L}\p{N}]/u)[0], last = x.match(/[\p{L}\p{N}](?=[^\p{L}\p{N}]*$)/u)[0];
  return { parts, start: x.startsWith(first) ? edge(first, true) : '', end: edge(last, false, n) };
}
const JOSA = '(?=(?:은|는|이|가|을|를|의|에|에서|에게|께|께서|과|와|로|으로|도|만|님|씨|이나|랑|이랑|부터|까지)(?![\\p{L}\\p{M}]))';
/** Sözcük sınırı. Rakam harfli sözcüğün parçası değildir ("YILMAZ2026.dwg"); Çince ve Japoncada sözcükler bitişik yazılır. */
function edge(c, start, n) {
  const not = (cls) => (start ? `(?<![${cls}])` : `(?![${cls}])`);
  if (/\p{N}/u.test(c)) return start ? String.raw`(?:(?<![\p{L}\p{N}\p{M}]|\p{N}[.,])|${CODE_END})` : String.raw`(?![\p{L}\p{N}\p{M}]|[.,]\p{N})`;
  if (/\p{sc=Katakana}/u.test(c)) return not('\\p{sc=Katakana}ー');
  if (/[\p{sc=Han}\p{sc=Hiragana}]/u.test(c)) return '';
  if (!start) return /\p{sc=Hangul}/u.test(c) ? (n >= 6 ? '' : `(?:(?![\\p{L}\\p{M}])|${JOSA})`) : not('\\p{L}\\p{M}');
  if (ARABIC.test(c)) return '(?<=(?:(?<![\\p{L}\\p{M}])|\\\\[PNLlOoKknrt]|%%[uUoOkK])[وف]?(?:[بلك]?(?:ال)?|لل))';
  return String.raw`(?:(?<![\p{L}\p{M}])|(?<=\\[PNLlOoKknrt]|%%[uUoOkKcCdDpP]))`;
}
/** Terimin deseni. cut: en az 3 harflik (Çince, Japonca, Korecede 2) başlangıcı, kırpılmış metnin sonunda ("Yılmaz Ele…") */
function termSrc(term, cut = false) {
  const { parts, start, end } = termParts(term);
  if (!cut) return start + parts.map((p) => p.src).join('') + end;
  let min = 0, need = headLen(term);
  while (min < parts.length && need > 0) if (parts[min++].ch) need--;
  return start + parts.slice(0, min).map((p) => p.src).join('') + parts.slice(min).map((p) => '(?:' + p.src).join('') + ')?'.repeat(parts.length - min) + '(?=\\s*…)';
}
const headLen = (term) => (EAST.test(term) ? 2 : 3);
/** Hızlı ön eleme biçimi: aksansız küçük harf ve rakam. "e" ve elif atılır (Mueller = Müller, للخطيب = الخطيب); desenden çok eşleşir, az eşleşmez */
const fold = (s) => s.normalize('NFKD').toLowerCase().replace(/[ıłøđßةىٱ]/g, (c) => ({ ß: 'ss', ى: 'ي' }[c] || baseOf(c))).replace(/[^\p{L}\p{N}]|[eاـ]/gu, '');
/** Metnin katlanmış okunuşları; biçim kodlu metin kodlu ve kodsuz okunur ("\Novak" yolda ad, MTEXT'te satır sonudur) */
function foldedTexts(s) {
  const all = [fold(s)];
  if (/\\|%%/.test(s)) {
    const x = s.replace(/\\[ACFHQTWacfhpqtw][^;\\{}\r\n]{0,80};/g, '');
    all.push(fold(x), fold(x.replace(/\\[PNLlOoKknrt]|%%[uUoOkK]/g, '')));
  }
  return all;
}
/** "…" önündeki metin terimin (en az head uzunluğunda) başıyla mı bitiyor */
const endsCut = (texts, { all, head }) => texts.some((y) => { for (let k = head.length; k <= all.length; k++) if (y.endsWith(all.slice(0, k))) return true; return false; });
/** Terim + ön eleme sözcükleri; desenler ilk gerektiğinde kurulur (500 terimlik liste her metinde denenmesin) */
const matcher = (term) => ({ term, all: fold(term), words: term.split(/[\s_\-‐-–]+/).map(fold), head: fold((term.match(/[\p{L}\p{N}]/gu) || []).slice(0, headLen(term)).join('')), re: null, cut: null });

// ---------------------------------------------------------------- desenler
// sayı sınırı: önünde rakam / ondalık ayırıcı + rakam / harf yok; ardında rakam / ondalık + rakam / harf yok
const NB = String.raw`(?:(?<![\p{L}\p{N}_]|[\p{N}][.,]|[.,/])|${CODE_END})`;
const NA = String.raw`(?![\p{L}\p{N}_]|[.,][\p{N}])`;
const RE_EMAIL = /(?<![\p{L}\p{N}._%+-])[\p{L}\p{N}._%+-]{1,64}@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.[\p{L}]{2,24}(?![\p{L}\p{N}])/gu;
const RE_IBAN = new RegExp(NB + String.raw`[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?` + NA, 'gu');
// küçük harfli yazım ("tr33 0006 …"): RE_IBAN'dan sonra ayrı aranır, yoksa bitişikteki sözcük numaraya katılırdı
const RE_IBAN_ANY = new RegExp(NB + String.raw`[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]{4}){2,7}(?: ?[A-Za-z0-9]{1,4})?` + NA, 'gu');
const RE_TCKN = new RegExp(NB + String.raw`[1-9]\d{10}` + NA, 'gu');
// telefon: +90 / 0090 / 0 önekli TR numaraları; +ülke kodlu uluslararası (E.164: toplam 9–15 hane, isPhoneLike ile süzülür).
// Öneksiz cep biçimi (5xx xxx xx xx) düz metinde ARANMAZ: boşlukla ayrılmış ölçü listeleri ("550 120 25 35 m") ile karışır;
// yalnız iletişim etiketli alanda (Tel / GSM / Cep: …) RE_PHONE_CONTACT ile gizlenir.
const SEP = String.raw`[ .\-]?`;
const PHONE_ALTS = [
  String.raw`(?:\+|00)90${SEP}\(?[2-5]\d{2}\)?${SEP}\d{3}${SEP}\d{2}${SEP}\d{2}`,
  String.raw`0${SEP}\(?[2-5]\d{2}\)?${SEP}\d{3}${SEP}\d{2}${SEP}\d{2}`,
  String.raw`\(0[2-5]\d{2}\)${SEP}\d{3}${SEP}\d{2}${SEP}\d{2}`,
  String.raw`\+(?!90)[1-9]\d{0,2}[ \-]?\(?\d{1,4}\)?(?:[ \-]?\d{2,4}){2,4}`,
];
const MOBILE_BARE = String.raw`\(?5\d{2}\)?[ \-]?\d{3}[ \-]?\d{2}[ \-]?\d{2}`;
const RE_PHONE = new RegExp(NB + '(?:' + PHONE_ALTS.join('|') + ')' + NA, 'gu');
const RE_PHONE_CONTACT = new RegExp(NB + '(?:' + [...PHONE_ALTS, MOBILE_BARE].join('|') + ')' + NA, 'gu');
/** +ülke kodlu eşleşme E.164 uzunluğunda mı (9–15 hane; "+12 345 678" gibi kot / ölçü değerleri elenir) */
function isPhoneLike(m) {
  if (!m.startsWith('+') || /^\+90/.test(m)) return true;
  const n = m.replace(/\D/g, '').length;
  return n >= 9 && n <= 15;
}
// Windows yolunda harf büyüklüğü fark etmez (c:\\users, C:\\KULLANICILAR)
const RE_PATH = new RegExp(String.raw`(?<=(?:^|[^\p{L}\p{N}])(?:[A-Za-z]:[\\/]{1,2}(?:${anyCaseSrc('Users|Documents and Settings|Kullanıcılar')})[\\/]{1,2}|\/(?:home|Users)\/))([^\\/:*?"<>|\r\n\s]{1,64})(?=[\\/]|$|\s)`, 'gu');
const NAME_WORD = String.raw`\p{Lu}[\p{L}\p{M}'’\-]*\.?`;
const NAME_SEQ = String.raw`${NAME_WORD}(?:[ \t]+${NAME_WORD}){0,3}`;
// Adın bir parçası daha önce listeden gizlenmiş olabilir: "ÇİZEN: [GIZLI_1] Yılmaz"
const MASKED_SEQ = String.raw`(?:${NAME_WORD}|\[GIZLI_\d+\])(?:[ \t]+(?:${NAME_WORD}|\[GIZLI_\d+\])){0,3}`;
const RE_FIELD_NAME = new RegExp(String.raw`^([ \t]*)(${MASKED_SEQ})(?![\p{L}])(.*)$`, 'u');
const HONORIFIC = String.raw`(?:(?:Elk|Mak|İnş|Ins|Elektrik|Makine|İnşaat|Jeoloji|Harita|Çevre)\.?[ \t]*(?:Yük\.?[ \t]*)?Müh\.|Yük\.[ \t]*Müh\.|Müh\.|Mühendis|Mim\.|Yük\.[ \t]*Mim\.|Mimar|Tekn\.|Tekniker|Dr\.|Doç\.|Prof\.|Av\.|Sn\.|Sayın|Bay|Bayan|Mr\.|Mrs\.|Ms\.|Eng\.)`;
const RE_HONORIFIC = new RegExp(String.raw`${WB}(${mapLetters(HONORIFIC, withNfd)}|${capsSrc(HONORIFIC)})([ \t]+)(${MASKED_SEQ})`, 'gu');
// etiketli alan: "ÇİZEN: Ahmet Yılmaz", "Tel = 0312 …", "Sicil No: 12345". Değer satır sonu, ';', '|', MTEXT \P'ye dek.
const LABEL_WORD = String.raw`[\p{L}][\p{L}\p{M}.\-]*`;
// Etiketle değer arasındaki ve değerden sonraki MTEXT biçim kodları ("{\fArial|b1;Ahmet Yılmaz}") değerin parçası sayılmaz.
const MT_CODE = String.raw`[ \t{}]|\\{1,2}[ACFHQTWacfhpqtw][^;\\{}\r\n]{0,80};|\\{1,2}[LlOoKk]|%%[uUoOkK]`;
const LABEL_HEAD = String.raw`(?:(?<![\p{L}\p{N}\p{M}]|\\(?=[PNLlOoKk])|%%(?=[uUoOkK]))|${CODE_END})(${LABEL_WORD}(?:[ \t]+${LABEL_WORD}){0,3})`;
const RE_LABELED = new RegExp(LABEL_HEAD + String.raw`([ \t{}]*[:：=](?:${MT_CODE})*)([^\r\n;|\\]{1,500}?)(?=[ \t]*(?:$|[\r\n;|}]|\{?\\[A-Za-z~]|[ \t]{2,}))`, 'gmu');
const RE_INNER_LABEL = new RegExp(LABEL_HEAD + String.raw`[ \t]*[:：=]`, 'gu');
/** Etiket sözcük dizisinin son 1–4 sözcüğü bilinen etiket mi ("Projeyi çizen" → 'çizen'). Dönüş {kind, at: başladığı karakter} ya da null */
function labelTail(label) {
  const words = label.split(/([ \t]+)/);
  for (let i = 0; i < words.length; i += 2) { const kind = labelKind(words.slice(i).join('')); if (kind) return { kind, at: words.slice(0, i).join('').length }; }
  return null;
}
/** Değerin içinde başlayan sonraki bilinen etiketin yeri ("Ahmet Yılmaz KONTROL: …" → 'KONTROL'); yoksa -1 */
function innerLabelAt(value) {
  for (const m of value.matchAll(RE_INNER_LABEL)) { const k = labelTail(m[1]); if (k && m.index + k.at > 0) return m.index + k.at; }
  return -1;
}

/**
 * Kırpılmış JSON (limitResult: "…\n…[sonuç kırpıldı]") → {value, tail} ya da null. Yarım kalan dize / nesne / dizi kapatılır,
 * yarım sayı null olur. Kırpık sonuç düz metin sanılırsa {tag, value} çiftlerindeki adlar gizlenmeden giderdi.
 */
function parseCutJson(str) {
  const cut = str.lastIndexOf('\n…');
  let s = cut >= 0 ? str.slice(0, cut) : str;
  const tail = cut >= 0 ? str.slice(cut) : '';
  const stack = [];
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (c === '\\') { const n = s[i + 1] === 'u' ? 6 : 2; if (i + n > s.length) { s = s.slice(0, i); break; } i += n - 1; } else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') stack.push('}');
    else if (c === '[') stack.push(']');
    else if (c === '}' || c === ']') { if (stack.pop() !== c) return null; }
  }
  if (inStr) s += '…"'; // yarım kalan değer kırpık sayılır (cutSrc)
  else s = s.replace(/[\w.+-]+$/, '').replace(/[,\s]+$/, '').replace(/:$/, ':null');
  const close = stack.reverse().join('');
  for (const mid of ['', ':null']) { try { return { value: JSON.parse(s + mid + close), tail }; } catch { /* sonraki */ } }
  return null;
}

// ---------------------------------------------------------------- gizleyici
/**
 * Gizleyici. settings: normSettings biçimi ({rules, custom}). Aynı örnek aynı değere hep aynı yer tutucuyu verir.
 */
export function createRedactor(settings = {}) {
  let cfg = normSettings(settings);
  const byOrig = new Map();   // kind\u0000original → placeholder
  const byPh = new Map();     // placeholder → {kind, original, count}
  const counters = {};
  let ownTerms = cfg.custom.map(matcher);
  let nameTerms = [];         // gizlenmiş birden çok sözcüklü adların bütün harf biçimleri ("Ahmet Yılmaz" → "AHMET YILMAZ")
  let knownRe = null;         // daha önce gizlenmiş değerler (byPh) → yer tutucu; boyut değişince yeniden kurulur
  let knownSize = 0;
  const on = (id) => cfg.rules[id] !== false;

  /**
   * Bu oturumda daha önce gizlenmiş değerleri bağlamdan bağımsız aynı yer tutucuyla değiştir. Çok turlu sohbette model
   * yanıtı yerelde geri açılır ve geçmişe öyle girer; ikinci turda "ÇİZEN:" etiketi olmadan geçen ad da gizlenmelidir.
   * En uzun değer önce, yalnız sözcük / sayı sınırında. Harf duyarlıdır; yalnız birden çok sözcüklü adlar her harf biçiminde
   * aranır (tek sözcük gündelik bir söz olabilir: "Kaya" / "kaya"). Başka biçim, geri açılınca aynen dönsün diye ayrı yer tutucu alır.
   * Kendi listem ve e-posta aynı adımda aranır; çakışan eşleşmeler birleşik gizlenir. Sırayla gizlenseydi önce bulunan parça
   * ötekini böler, artanı açık kalırdı ("Ahmet Yılmaz" + "Yılmaz Elektrik", ahmet.kaya@yilmaz.com).
   */
  function replaceKnown(s) {
    if (byPh.size !== knownSize) {
      knownSize = byPh.size;
      const terms = [...new Set([...byPh.values()].map((r) => r.original).filter((o) => o && o.length >= 2))]
        .sort((a, b) => b.length - a.length)
        .map((o) => escapeRe(o).replace(/\s+/g, '\\s+'));
      knownRe = terms.length ? new RegExp(`${WB}(?:${terms.join('|')})(?![\\p{L}\\p{N}\\p{M}_]|[.,][\\p{N}])`, 'gu') : null;
    }
    const held = s.includes('[') ? [...s.matchAll(PLACEHOLDER_RE)].map((m) => [m.index, m.index + m[0].length]) : [];
    const spans = [];
    const add = (re, kind) => {
      for (const m of s.matchAll(re)) {
        const at = m.index, end = at + m[0].length;
        if (end > at && !held.some(([a, b]) => at < b && end > a)) spans.push({ at, end, kind, len: end - at });
      }
    };
    if (knownRe) add(knownRe, null);
    const own = on('custom') ? ownTerms : [];
    if (own.length || nameTerms.length) {
      const texts = foldedTexts(s), has = (w) => texts.some((y) => y.includes(w));
      const cuts = [...s.matchAll(/…/g)].flatMap((m) => foldedTexts(s.slice(Math.max(0, m.index - 400), m.index)));
      for (const [list, kind] of [[nameTerms, 'name'], [own, 'custom']]) {
        for (const x of list) {
          if (x.words.every(has)) add(x.re ??= new RegExp(termSrc(x.term), 'giu'), kind);
          if (cuts.length && endsCut(cuts, x)) add(x.cut ??= new RegExp(termSrc(x.term, true), 'giu'), kind);
        }
      }
    }
    if (on('email') && s.includes('@')) add(RE_EMAIL, 'email');
    if (!spans.length) return s;
    spans.sort((a, b) => a.at - b.at || b.len - a.len);
    const merged = [];
    for (const x of spans) {
      const last = merged[merged.length - 1];
      if (!last || x.at >= last.end) { merged.push({ ...x }); continue; }
      if (x.len > last.len) { last.len = x.len; last.kind = x.kind; }
      last.end = Math.max(last.end, x.end);
    }
    let out = '', pos = 0;
    for (const { at, end, kind } of merged) {
      const m = s.slice(at, end);
      let p = null;
      for (const [k, r] of byPh) if (r.original === m) { r.count++; p = k; break; }
      out += s.slice(pos, at) + (p || ph(kind || kindOf(m), m));
      pos = end;
    }
    return out + s.slice(pos);
  }
  /** Boşluğu farklı yazılmış bilinen değerin türü */
  const kindOf = (m) => { const w = m.replace(/\s+/g, ' '); for (const r of byPh.values()) if (r.original.replace(/\s+/g, ' ') === w) return r.kind; return 'custom'; };

  function ph(kind, original) {
    const o = restoreText(original); // içinde daha önce gizlenmiş parça olabilir (adresteki firma adı): tek adımda geri açılsın
    const k = kind + '\u0000' + o;
    let p = byOrig.get(k);
    if (!p) {
      const tag = KIND_TAG[kind] || 'GIZLI';
      counters[tag] = (counters[tag] || 0) + 1;
      p = `[${tag}_${counters[tag]}]`;
      byOrig.set(k, p);
      byPh.set(p, { kind, original: o, count: 0 });
      if (kind === 'name' && /\S\s+\S/.test(o)) nameTerms.push(matcher(o));
    }
    byPh.get(p).count++;
    return p;
  }

  /** Etiketli değer: ad dizisini, numarayı ya da iletişim bilgisini gizle. Boş / zaten gizli değer olduğu gibi kalır. */
  function maskLabeled(kind, value) {
    const v = String(value);
    const trimmed = v.trim();
    if (!trimmed || isPlaceholder(trimmed) || /^[-–—_.\s]*$/.test(trimmed)) return v;
    // listeden gizlenen parça alanın yalnız başıysa ("[GIZLI_1] Yılmaz") artan da gizlenir; öteki yer tutucularda alan zaten işlenmiştir
    if (/^\[[A-Z]+_\d+\]/.test(trimmed) && !/\[GIZLI_\d+\].*\p{L}/su.test(trimmed)) return v;
    if (kind === 'id' || kind === 'contact') {
      // aynı değer bağlamdan bağımsız aynı yer tutucuyu alsın: etiketli telefon / e-posta / TCKN kendi türüne düşer
      if (isTckn(trimmed)) kind = 'tckn';
      else if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/u.test(trimmed)) kind = 'email';
      else if (/^[+(]?[\d][\d ()+.\-]{5,}$/.test(trimmed) && trimmed.replace(/\D/g, '').length >= 7 && kind === 'contact') kind = 'phone';
    }
    const lead = v.slice(0, v.indexOf(trimmed));
    const tail = v.slice(v.indexOf(trimmed) + trimmed.length);
    return lead + ph(kind, trimmed) + tail;
  }

  /** Gizlenecek bir şey bulunmayan metinler (anahtar, katman, tip çok yinelenir); tablo büyüyünce boşalır */
  const clean = new Set();
  let cleanSize = 0;
  function redactText(input) {
    const x = String(input ?? '');
    if (!x) return x;
    if (cleanSize !== byPh.size || clean.size > 5000) { clean.clear(); cleanSize = byPh.size; }
    if (clean.has(x)) return x;
    const out = maskText(x);
    if (out === x && x.length < 200) clean.add(x);
    return out;
  }
  function maskText(input) {
    let s = input;
    s = replaceKnown(s);
    if (on('iban')) s = s.replace(RE_IBAN, (m) => (isIban(m) ? ph('iban', m) : m)).replace(RE_IBAN_ANY, (m) => (isIbanAny(m) ? ph('iban', m) : m));
    if (on('path')) s = s.replace(RE_PATH, (m) => ph('path', m));
    if (on('titleblock')) {
      const maskField = (m, label, sep, whole) => {
        // aynı satırda sonraki etiket: "ÇİZEN: Ahmet Yılmaz KONTROL: Mehmet Öz" iki ayrı alandır
        const at = innerLabelAt(whole);
        if (at > 0) return maskField(label + sep + whole.slice(0, at), label, sep, whole.slice(0, at)) + whole.slice(at).replace(RE_LABELED, maskField);
        const value = whole;
        // etiketin son 1–4 sözcüğü denenir: "Projeyi çizen: Ahmet" → 'çizen'
        const kind = labelTail(label)?.kind;
        if (!kind) return m;
        if ((kind === 'name' || kind === 'weakname') && !/\p{L}/u.test(value)) return m;
        // iletişim alanındaki e-posta kendi kuralına bırakılır; telefon yalnız numara olarak gizlenir
        // ("Tel: 0532 … yazan yeri bul" → "Tel: [TEL_1] yazan yeri bul"; öneksiz cep biçimi yalnız burada aranır)
        if (kind === 'contact') {
          if (new RegExp(RE_EMAIL.source, 'u').test(value)) return m;
          let hit = false;
          const v2 = value.replace(RE_PHONE_CONTACT, (x) => { if (!isPhoneLike(x)) return x; hit = true; return on('phone') ? ph('phone', x) : x; });
          if (hit) return label + sep + v2;
        }
        // zayıf ad etiketi: değer kişi adına benzemiyorsa olduğu gibi kalır ("KONTROL: uygun", "Tasarım: 4x16 mm² NYY")
        if (kind === 'weakname') {
          const mm = RE_FIELD_NAME.exec(value);
          if (!mm || !looksLikeName(mm[2], mm[3])) return m;
          return label + sep + mm[1] + maskLabeled('name', mm[2]) + mm[3];
        }
        // numara alanında yalnız baştaki numara gizlenir ("Sicil No: 12345 olan" → "[NO_1] olan")
        if (kind === 'id') {
          const mm = /^([ \t]*)([\p{L}\p{N}][\p{L}\p{N}\-\/.]*[\p{L}\p{N}]|[\p{L}\p{N}])(.*)$/u.exec(value);
          if (mm && /\p{N}/u.test(mm[2])) return label + sep + mm[1] + maskLabeled(kind, mm[2]) + mm[3];
        }
        // ad alanında baştaki büyük harfli ad dizisi gizlenir ("ÇİZEN: Ahmet Yılmaz kim?" → "[AD_1] kim?"); yoksa değerin tamamı
        if (kind === 'name') {
          const mm = RE_FIELD_NAME.exec(value);
          if (mm && mm[3].trim()) return label + sep + mm[1] + maskLabeled(kind, mm[2]) + mm[3];
        }
        return label + sep + maskLabeled(kind, value);
      };
      s = s.replace(RE_LABELED, maskField);
    }
    if (on('honorific')) s = s.replace(RE_HONORIFIC, (m, title, gap, name, at, str) => {
      const caps = title.length > 1 && !/\p{Ll}/u.test(title), first = normLabel(name.split(/[ \t]/)[0]);
      if (/^(?:SN|MS)\.$/.test(title) && /\p{N}[ \t]*$/u.test(str.slice(Math.max(0, at - 4), at))) return m; // "10 SN. SONRA": saniye
      return isPlaceholder(name) || (caps && (NOT_NAME_CAPS.has(first) || NOT_NAME_WORDS.has(first))) ? m : title + gap + ph('name', name);
    });
    if (on('phone')) s = s.replace(RE_PHONE, (m) => (isPhoneLike(m) ? ph('phone', m) : m));
    if (on('tckn')) s = s.replace(RE_TCKN, (m) => (isTckn(m) ? ph('tckn', m) : m));
    return s;
  }

  /**
   * Yapısal değer: dize yaprakları redactText'ten geçer; SAYILAR ve mantıksal değerler DEĞİŞMEZ; anahtar da taranır (katman adıyla sayım).
   * Antet bağlamı: {CIZEN: 'Ahmet'} anahtarı ya da {tag: 'CIZEN', value: 'Ahmet'} öznitelik çifti değeri bütünüyle gizler.
   */
  function redactValue(v, key = null, depth = 0) {
    if (depth > 64) return v;
    if (typeof v === 'string') {
      // JSON anahtarı bağlamında zayıf ad etiketleri ({kontrol: 'uygun', tasarim: 'NYY 4x16'}) sayılmaz
      const kind = key != null && on('titleblock') ? labelKind(key, { weak: false }) : null;
      if (kind && (kind !== 'name' || /\p{L}/u.test(v))) return maskLabeled(kind, v);
      return redactText(v);
    }
    if (Array.isArray(v)) return v.map((x) => redactValue(x, null, depth + 1));
    if (v && typeof v === 'object') {
      const out = {};
      const tagKey = ['tag', 'Tag', 'TAG', 'attr', 'name', 'label', 'prompt'].find((k) => typeof v[k] === 'string');
      const tagKind = tagKey && on('titleblock') ? labelKind(v[tagKey], { tagContext: true }) : null;
      for (const [k, x] of Object.entries(v)) {
        const outKey = redactText(k); // anahtar katman ya da blok adı olabilir
        if (tagKind && typeof x === 'string' && ['value', 'Value', 'VALUE', 'text', 'textString', 'val', 'default'].includes(k)) {
          if (tagKind === 'weakname') {
            const mm = RE_FIELD_NAME.exec(x);
            out[outKey] = mm && looksLikeName(mm[2], mm[3]) ? mm[1] + maskLabeled('name', mm[2]) + redactText(mm[3]) : redactText(x);
          } else out[outKey] = tagKind !== 'name' || /\p{L}/u.test(x) ? maskLabeled(tagKind, x) : redactText(x);
        } else out[outKey] = redactValue(x, k, depth + 1);
      }
      return out;
    }
    return v;
  }

  /** Araç sonucu metni: JSON ise yapısal (sayılar korunur), değilse düz metin olarak gizlenir */
  function redactToolText(s) {
    const str = String(s ?? '');
    const tr = str.trimStart();
    if (tr.startsWith('{') || tr.startsWith('[')) {
      try { return JSON.stringify(redactValue(JSON.parse(str))); } catch { /* kırpılmış ya da düz metin */ }
      const cut = parseCutJson(tr);
      if (cut) return JSON.stringify(redactValue(cut.value)) + redactText(cut.tail);
    }
    return redactText(str);
  }

  function redactBlock(b) {
    if (!b || typeof b !== 'object') return b;
    if (b.type === 'text') return { ...b, text: redactText(b.text) };
    if (b.type === 'tool_result') {
      const c = b.content;
      if (typeof c === 'string') return { ...b, content: redactToolText(c) };
      if (Array.isArray(c)) return { ...b, content: c.map((x) => (x?.type === 'text' ? { ...x, text: redactToolText(x.text) } : x)) };
      return b;
    }
    if (b.type === 'tool_use') {
      const out = { ...b, input: redactValue(b.input) };
      if (typeof b.raw === 'string') out.raw = redactToolText(b.raw);
      return out;
    }
    return b; // görüntü vb. bloklar dokunulmadan (render_view ayrı rızayla, agent-tools-cad)
  }

  /** agent-core provider.complete girdisi → gizlenmiş kopya (araç tanımları kod metnidir, değişmez) */
  function redactRequest(req = {}) {
    const out = { ...req };
    if (typeof req.system === 'string') out.system = redactText(req.system);
    if (Array.isArray(req.messages)) {
      out.messages = req.messages.map((m) => {
        if (!m || typeof m !== 'object') return m;
        if (typeof m.content === 'string') return { ...m, content: redactText(m.content) };
        if (Array.isArray(m.content)) return { ...m, content: m.content.map(redactBlock) };
        return m;
      });
    }
    return out;
  }

  /** Yer tutucuları yerel olarak geri aç (model yanıtı ve araç girdileri; ağa gitmez) */
  function restoreText(s) {
    // model yer tutucuyu Türkçe kuralla yazabilir ([GİZLİ_1], [gizli_1]); tabloda olmayan aynen kalır
    return String(s ?? '').replace(/\[([\p{L}\u0307]{2,12})_(\d{1,5})\]/gu, (m, tag, n) => byPh.get(`[${normLabel(tag)}_${n}]`)?.original ?? m);
  }
  function restoreValue(v, depth = 0) {
    if (depth > 64) return v;
    if (typeof v === 'string') return restoreText(v);
    if (Array.isArray(v)) return v.map((x) => restoreValue(x, depth + 1));
    if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[restoreText(k)] = restoreValue(x, depth + 1); return o; }
    return v;
  }

  return {
    redactText, redactValue, redactToolText, redactRequest, restoreText, restoreValue,
    get settings() { return normSettings(cfg); },
    /** Ayarı değiştir (eşleme tablosu korunur: aynı değer aynı yer tutucuda kalır) */
    configure(s) { cfg = normSettings(s); ownTerms = cfg.custom.map(matcher); clean.clear(); },
    /** Gizlenen değerler (yalnız bu cihazda gösterilir) */
    report() { return [...byPh.entries()].map(([placeholder, r]) => ({ kind: r.kind, placeholder, original: r.original, count: r.count })); },
    size: () => byPh.size,
    reset() { byOrig.clear(); byPh.clear(); nameTerms = []; knownRe = null; clean.clear(); knownSize = 0; for (const k of Object.keys(counters)) delete counters[k]; },
  };
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
/**
 * Kalan şüpheli desenleri bul (gönderilecek gövdede, gizlemeden SONRA): önizlemede uyarı olarak gösterilir.
 * Dönüş [{kind, text}] (en çok max). Kurallar kapalı olsa da tarar: kullanıcı neyin gideceğini görsün.
 */
export function scan(text, { max = 50 } = {}) {
  const s = String(text ?? '');
  const out = [];
  const push = (kind, m) => { if (out.length < max && !isPlaceholder(m)) out.push({ kind, text: m }); };
  for (const m of s.matchAll(RE_EMAIL)) push('email', m[0]);
  for (const [re, ok] of [[RE_IBAN, isIban], [RE_IBAN_ANY, isIbanAny]]) for (const m of s.matchAll(re)) if (ok(m[0]) && !out.some((x) => x.text === m[0])) push('iban', m[0]);
  for (const m of s.matchAll(RE_PHONE)) if (isPhoneLike(m[0])) push('phone', m[0]);
  for (const m of s.matchAll(RE_TCKN)) if (isTckn(m[0])) push('tckn', m[0]);
  for (const m of s.matchAll(RE_PATH)) push('path', m[0]);
  return out;
}

/** Metinde geçen yer tutucular ve sayıları: {'[AD_1]': 2, …} */
export function placeholdersIn(text) {
  const out = {};
  for (const m of String(text ?? '').matchAll(PLACEHOLDER_RE)) out[m[0]] = (out[m[0]] || 0) + 1;
  return out;
}

/**
 * Akış hâlindeki model metnini parça parça geri açan yardımcı: yer tutucu iki parçaya bölünmüş gelebilir.
 *   const s = createStreamRestorer(redactor); s.push('[AD') → ''; s.push('_1] tamam') → 'Ahmet Yılmaz tamam'; s.flush()
 */
export function createStreamRestorer(redactor) {
  let carry = '';
  return {
    push(chunk) {
      const x = carry + String(chunk ?? '');
      const i = x.lastIndexOf('[');
      if (i >= 0 && x.indexOf(']', i) < 0 && x.length - i <= 20 && /^\[[\p{L}\u0307_\d]*$/u.test(x.slice(i))) { carry = x.slice(i); return redactor.restoreText(x.slice(0, i)); }
      carry = '';
      return redactor.restoreText(x);
    },
    flush() { const x = carry; carry = ''; return redactor.restoreText(x); },
  };
}
