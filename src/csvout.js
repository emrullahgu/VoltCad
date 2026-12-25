// CSV çıktısının ortak kuralları (bütün raporlar) — saf mantık, DOM yok. Belge: docs/features/reports.md § XLSX ve CSV
//
// 1. Ayırıcı ve ondalık belgenin ÇIKTI DİLİNE göredir: ondalığı virgül olan dillerde (tr, de, fr, ru …) ';' ve ',',
//    ondalığı nokta olanlarda (en, zh, ja, ko, ar) ',' ve '.' — o dildeki Excel dosyayı doğrudan sütunlara açar.
// 2. Formül koruması: = + - @ (ve tam genişlikli biçimleri), sekme ya da satır başı ile başlayan METİN Excel'de formül
//    olarak çalışır ("-F2" F2 hücresinin eksisi, "=A1+K1-F2" bir toplam olur). Bu metinlerin başına ' konur; sayılar
//    ("-12,5", "+3 %") ve birimli ölçüler ("-5,2 kW") olduğu gibi kalır. İçe aktarma ' işaretini geri alır (csvUnguard).
import { decimalSep, getOutLang } from './i18n.js';

export const csvDec = (lang = getOutLang()) => (decimalSep(lang) === ',' ? ',' : '.');
export const csvSep = (lang = getOutLang()) => (csvDec(lang) === ',' ? ';' : ',');

const RISKY = /^[\s\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2069\u061c]*[=+\-@\uff1d\uff0b\uff0d\uff20]|^[\t\r\n]/;
// Sondaki boşluk önce atılır; art arda gelen \s* parçaları "-5" + binlerce boşluk + "x" metninde küp süreye çıkıyordu
const NUMERIC = /^\s*[+-]?\s?\d[\d.,\s\u00a0\u202f']*(?:e[+-]?\d+\s*)?[%‰°]?$|^\s*[+-]?[.,]\d+$|^\s*[-+]+$/i;
const risky = (s) => RISKY.test(s) && !NUMERIC.test(s.trimEnd());
// Özgün metin zaten "'=AD(…" ise ona da ' eklenir; yoksa okuyucu özgün kesme işaretini koruma öneki sanıp silerdi
const bare = (s) => (s[0] === "'" ? s.replace(/^'+/, '') : s);
// Birimli ölçü ve aralık ("-5,2 kW", "+24 V DC", "-20…+55 °C") formül olamaz: Excel metin gösterir, önündeki ' ise kullanıcıya görünürdü
const MEASURE = /^[+-]\s?\d+(?:[.,]\d+)?(?:\s?…\s?[+-]?\d+(?:[.,]\d+)?)?(?:\s?(?:[%‰°]|°?[\p{L}Ω]\p{L}*[²³]?(?:\/\p{L}+)?(?: \p{L}+)*))?$/u;
/** Formül olarak çalışabilecek metnin başına ' koyar */
export const csvGuard = (s) => (risky(bare(s)) && !MEASURE.test(s) ? "'" + s : s);
/** csvGuard'ın tersi (içe aktarma): yalnız kendi koyduğu ' önekini kaldırır */
export const csvUnguard = (s) => (typeof s === 'string' && s[0] === "'" && risky(bare(s)) ? s.slice(1) : s);

// ---- dar koruma: pano (TSV), ATTOUT metni ve SCADA etiket CSV'si. Bunları okuyan program (AutoCAD, SCADA, Word) ' işaretini
// silmez, çizime / etikete yazar; bu yüzden "=A1+K1-F2", "-M1 Pompa (yedek)" aynen kalır. Yalnız dışarı istek yapabilen ya da
// komut çalıştırabilen biçim etkisizleşir: ada bitişik işlev "AD(", tırnaklı bağımsız değişken, ağ işlevi, DDE, dış başvuru.
const TIGHT = /(?:^|[^\p{L}\p{N}_.])[\p{L}_][\p{L}_.]*(?:[(\uff08]|\s+[(\uff08][^()\uff08\uff09"]*")/u;
const NETFN = /(?:^|[^\p{L}\p{N}_])(?:WEBSERVICE|HYPERLINK|IMAGE|IMPORT(?:XML|DATA|HTML|FEED|RANGE)|WEBH[İIı]ZMET[İIı]|KÖPRÜ|WEBDIENST|SERVICEWEB|LIEN_HYPERTEXTE|SERVICIOWEB|HIPERV[IÍ]NCULO|SERVIZIO\.WEB|COLLEG\.IPERTESTUALE|SERVIÇOWEB|HIPERLIGAÇÃO|HIPERŁĄCZE|ВЕБСЛУЖБА|ГИПЕРССЫЛКА)\s*[(\uff08]/iu;
const REF = /!\s*[$#'"\p{L}]|'\s*#|:\/\//u;
const dde = (s) => { const i = s.indexOf('|'); return i >= 0 && s.indexOf('!', i) > 0; };
// "-" ve "+" ile başlayan metin çoğunlukla cihaz / yer etiketidir ("-MCB(C16)", "+PANO(ADP)", "- DİKKAT! …", "-KÖPRÜ (diyot)"):
// ada bitişik ayraç, "! " ya da yalın adres yetmez; dışarı çıkan işlev, adresli işlev, DDE ve gerçek dış başvuru aranır.
const SIGNED = /^[\s\u0000-\u001f\u200b-\u200f\u202a-\u202e\u2060-\u2069\u061c]*[+\-\uff0b\uff0d]/;
const BRIDGE = /(?<![\p{L}\p{N}_])KÖPRÜ\s*[(\uff08](?!\s*\$?[A-Z]{1,3}\$?\d+\s*&)/giu; // Türkçe HYPERLINK, ama "köprü" bir devre elemanı adı da
const noBridge = (s) => { const q = s.lastIndexOf('"'); return s.replace(BRIDGE, (m, at) => (q > at ? m : ' ')); };
const HOSTFN = /(?:^|[^\p{L}\p{N}_])(?:(?:CALL|DDE|EXEC|REGISTER(?:\.ID)?|RTD)\s*[(\uff08]\s*["']|(?:CALL|DDE|REGISTER(?:\.ID)?)\s*[(\uff08]\s*\$?[A-Z]{1,3}\$?\d+\s*[;,])/iu;
const EXTREF = /!(?:[$#'"]|[A-Z]{1,3}\$?\d+(?![\p{L}\p{N}])|R\d+C\d)|'\s*!\s*\S|\][^!\s\]]*!\S|'#[$'"\p{L}]/iu;
const urlFn = (s) => /:\/\/|\\\\/.test(s) && s.includes('"') && TIGHT.test(s);
const signedRisky = (s) => dde(s) || EXTREF.test(s) || HOSTFN.test(s) || urlFn(s) || NETFN.test(noBridge(s));
const dataRisky = (s) => risky(s) && (SIGNED.test(s) ? signedRisky(s) : dde(s) || REF.test(s) || TIGHT.test(s) || NETFN.test(s));
/** csvGuard'ın dar hali (değişim dosyaları ve pano) */
export const csvGuardData = (s) => (dataRisky(bare(s)) ? "'" + s : s);
/** csvGuardData'nın tersi */
export const csvUnguardData = (s) => (typeof s === 'string' && s[0] === "'" && dataRisky(bare(s)) ? s.slice(1) : s);

/** Hücre metni: number tipi çıktı dilinin ondalığıyla (gruplamasız), metin formül korumalı */
export function csvValue(v, dec = csvDec(), guard = csvGuard) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v).replace('.', dec) : '';
  return guard(String(v));
}
/** Hücre: yalnız gerektiğinde tırnaklı */
export function csvCell(v, sep = csvSep(), dec = csvDec(), guard = csvGuard) {
  const s = csvValue(v, dec, guard);
  return s.includes(sep) || /["\r\n;]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
/** Hücre: her zaman tırnaklı */
export const csvCellQ = (v) => `"${csvValue(v).replace(/"/g, '""')}"`;
/** Satır */
export const csvRow = (cells, cell = csvCell) => cells.map((v) => cell(v)).join(csvSep());
