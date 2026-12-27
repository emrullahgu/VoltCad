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
// Sözcüğe bitişik MTEXT kodu ("\PYılmaz", "{\LYılmaz}") sözcüğün harfi değildir.
const CODE_END = String.raw`(?<=\\[PNLlOoKk])`;
const WB = String.raw`(?:(?<![\p{L}\p{N}\p{M}])|${CODE_END})`;
const WA = String.raw`(?![\p{L}\p{N}\p{M}])`;
// Sözcükler arası: boşluk, satır sonu ve MTEXT kodları
const WORD_GAP = String.raw`(?:[\s{}]|\\[ACFHQTWacfhpqtw][^;\\{}\r\n]{0,80};|\\[PNLlOoKk~])+`;
/** Terimin bütün büyük / küçük harf biçimleri ('iu' bayrağıyla kullanılır) */
function termSrc(term) {
  return term.normalize('NFC').replace(/\s+|[iıIİ]\u0307?|ss|[ßẞ]|['’]|./giu, (c) => (/^\s/.test(c) ? WORD_GAP : /^[iıIİ]/.test(c) ? I_ANY : /^(?:ss|ß)$/iu.test(c) ? '(?:ss|ß)' : /['’]/.test(c) ? "['’]" : withNfd(c)));
}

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
const HONORIFIC = String.raw`(?:(?:Elk|Mak|İnş|Ins|Elektrik|Makine|İnşaat|Jeoloji|Harita|Çevre)\.?[ \t]*(?:Yük\.?[ \t]*)?Müh\.|Yük\.[ \t]*Müh\.|Müh\.|Mühendis|Mim\.|Yük\.[ \t]*Mim\.|Mimar|Tekn\.|Tekniker|Dr\.|Doç\.|Prof\.|Av\.|Sn\.|Sayın|Bay|Bayan|Mr\.|Mrs\.|Ms\.|Eng\.)`;
const RE_HONORIFIC = new RegExp(String.raw`${WB}(${mapLetters(HONORIFIC, withNfd)}|${capsSrc(HONORIFIC)})([ \t]+)(${NAME_SEQ})`, 'gu');
// etiketli alan: "ÇİZEN: Ahmet Yılmaz", "Tel = 0312 …", "Sicil No: 12345". Değer satır sonu, ';', '|', MTEXT \P'ye dek.
const LABEL_WORD = String.raw`[\p{L}][\p{L}\p{M}.\-]*`;
// Etiketle değer arasındaki ve değerden sonraki MTEXT biçim kodları ("{\fArial|b1;Ahmet Yılmaz}") değerin parçası sayılmaz.
const MT_CODE = String.raw`[ \t{}]|\\[ACFHQTWacfhpqtw][^;\\{}\r\n]{0,80};|\\[LlOoKk]`;
const LABEL_HEAD = String.raw`(?:(?<![\p{L}\p{N}\p{M}]|\\(?=[PNLlOoKk]))|${CODE_END})(${LABEL_WORD}(?:[ \t]+${LABEL_WORD}){0,3})`;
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
  if (inStr) s += '"';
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
  let customRe = buildCustomRe(cfg.custom);
  let knownRe = null;         // daha önce gizlenmiş değerler (byPh) → yer tutucu; boyut değişince yeniden kurulur
  let knownNameRe = null;     // birden çok sözcüklü adların bütün harf biçimleri ("Ahmet Yılmaz" → "AHMET YILMAZ")
  let knownSize = 0;
  const on = (id) => cfg.rules[id] !== false;

  /**
   * Bu oturumda daha önce gizlenmiş değerleri bağlamdan bağımsız aynı yer tutucuyla değiştir. Çok turlu sohbette model
   * yanıtı yerelde geri açılır ve geçmişe öyle girer; ikinci turda "ÇİZEN:" etiketi olmadan geçen ad da gizlenmelidir.
   * En uzun değer önce, yalnız sözcük / sayı sınırında. Harf duyarlıdır; yalnız birden çok sözcüklü adlar her harf biçiminde
   * aranır (tek sözcük gündelik bir söz olabilir: "Kaya" / "kaya"). Başka biçim, geri açılınca aynen dönsün diye ayrı yer tutucu alır.
   */
  function replaceKnown(s) {
    if (byPh.size !== knownSize) {
      knownSize = byPh.size;
      const names = [...byPh.values()].filter((r) => r.kind === 'name' && /\S\s+\S/.test(r.original)).map((r) => r.original);
      knownNameRe = buildCustomRe(names);
      const terms = [...new Set([...byPh.values()].map((r) => r.original).filter((o) => o && o.length >= 2))]
        .sort((a, b) => b.length - a.length)
        .map((o) => escapeRe(o).replace(/\s+/g, '\\s+'));
      knownRe = terms.length ? new RegExp(`(?<!_)${WB}(?:${terms.join('|')})(?![\\p{L}\\p{N}\\p{M}_]|[.,][\\p{N}])`, 'gu') : null;
    }
    if (!knownRe) return s;
    const x = s.replace(knownRe, (m) => {
      for (const [p, r] of byPh) if (r.original === m || r.original.replace(/\s+/g, ' ') === m.replace(/\s+/g, ' ')) { r.count++; return p; }
      return m;
    });
    return knownNameRe ? x.replace(knownNameRe, (m) => ph('name', m)) : x;
  }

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
    }
    byPh.get(p).count++;
    return p;
  }

  /** Etiketli değer: ad dizisini, numarayı ya da iletişim bilgisini gizle. Boş / zaten gizli değer olduğu gibi kalır. */
  function maskLabeled(kind, value) {
    const v = String(value);
    const trimmed = v.trim();
    if (!trimmed || isPlaceholder(trimmed) || /^[-–—_.\s]*$/.test(trimmed)) return v;
    if (/^\[[A-Z]+_\d+\]/.test(trimmed)) return v;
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

  function redactText(input) {
    let s = String(input ?? '');
    if (!s) return s;
    s = replaceKnown(s);
    if (on('custom') && customRe) s = s.replace(customRe, (m) => ph('custom', m));
    if (on('email')) s = s.replace(RE_EMAIL, (m) => ph('email', m));
    if (on('iban')) s = s.replace(RE_IBAN, (m) => (isIban(m) ? ph('iban', m) : m)).replace(RE_IBAN_ANY, (m) => (isIban(m) ? ph('iban', m) : m));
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
          const mm = new RegExp(String.raw`^([ \t]*)(${NAME_SEQ})(?![\p{L}])(.*)$`, 'u').exec(value);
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
          const mm = new RegExp(String.raw`^([ \t]*)(${NAME_SEQ})(?![\p{L}])(.*)$`, 'u').exec(value);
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
   * Yapısal değer: dize yaprakları redactText'ten geçer; SAYILAR, mantıksal değerler ve anahtarlar DEĞİŞMEZ.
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
        if (tagKind && typeof x === 'string' && ['value', 'Value', 'VALUE', 'text', 'textString', 'val', 'default'].includes(k)) {
          if (tagKind === 'weakname') {
            const mm = new RegExp(String.raw`^([ \t]*)(${NAME_SEQ})(?![\p{L}])(.*)$`, 'u').exec(x);
            out[k] = mm && looksLikeName(mm[2], mm[3]) ? mm[1] + maskLabeled('name', mm[2]) + redactText(mm[3]) : redactText(x);
          } else out[k] = tagKind !== 'name' || /\p{L}/u.test(x) ? maskLabeled(tagKind, x) : x;
        } else out[k] = redactValue(x, k, depth + 1);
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
    if (v && typeof v === 'object') { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = restoreValue(x, depth + 1); return o; }
    return v;
  }

  return {
    redactText, redactValue, redactToolText, redactRequest, restoreText, restoreValue,
    get settings() { return normSettings(cfg); },
    /** Ayarı değiştir (eşleme tablosu korunur: aynı değer aynı yer tutucuda kalır) */
    configure(s) { cfg = normSettings(s); customRe = buildCustomRe(cfg.custom); },
    /** Gizlenen değerler (yalnız bu cihazda gösterilir) */
    report() { return [...byPh.entries()].map(([placeholder, r]) => ({ kind: r.kind, placeholder, original: r.original, count: r.count })); },
    size: () => byPh.size,
    reset() { byOrig.clear(); byPh.clear(); knownRe = knownNameRe = null; knownSize = 0; for (const k of Object.keys(counters)) delete counters[k]; },
  };
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function buildCustomRe(list) {
  const terms = (list || []).filter((x) => x && x.length >= 2).sort((a, b) => b.length - a.length).map(termSrc);
  if (!terms.length) return null;
  return new RegExp(`${WB}(?:${terms.join('|')})${WA}`, 'giu');
}

/**
 * Kalan şüpheli desenleri bul (gönderilecek gövdede, gizlemeden SONRA): önizlemede uyarı olarak gösterilir.
 * Dönüş [{kind, text}] (en çok max). Kurallar kapalı olsa da tarar: kullanıcı neyin gideceğini görsün.
 */
export function scan(text, { max = 50 } = {}) {
  const s = String(text ?? '');
  const out = [];
  const push = (kind, m) => { if (out.length < max && !isPlaceholder(m)) out.push({ kind, text: m }); };
  for (const m of s.matchAll(RE_EMAIL)) push('email', m[0]);
  for (const re of [RE_IBAN, RE_IBAN_ANY]) for (const m of s.matchAll(re)) if (isIban(m[0]) && !out.some((x) => x.text === m[0])) push('iban', m[0]);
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
