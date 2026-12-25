// Dışa aktarılan CSV / panoya kopyalanan TSV hücrelerinde formül (CSV injection) koruması. Saf, DOM yok.
// Ayrıntı: docs/features/guvenlik-sertlestirme.md
//
// Sorun: çizimden gelen bir metin (katman, blok, öznitelik, tip adı) =HYPERLINK(…), =WEBSERVICE(…) ya da =cmd|'/C …'!A0
//   biçimindeyse, tırnaklı da olsa Excel / LibreOffice CSV'yi açınca onu FORMÜL sayar: veri dışarı sızar ya da komut sorulur.
// Kural: yalnız tehlikeli olabilen biçim etkisizleştirilir (başına ' konur): = + - @ ile başlayan VE işlev çağrısı "AD(",
//   DDE "|" ya da dış sayfa başvurusu ("!", LibreOffice "'dosya'#", "://") içeren metin. "-5,2", "+24V", "-Q1", "=A1+B2-K1", "-X1:3" gibi sayı ve cihaz
//   etiketleri OLDUĞU GİBİ kalır. Uygulamanın CSV okuyucuları csvUnguard ile öneki geri alır (gidiş dönüş kayıpsız).

const LEAD = /^[\s\u0000-\u001f\u00a0]*[=+\-@\uff0b\uff0d\uff1d\uff20]/;
// harf / _ ile başlayan, rakam içermeyen ad + "(" (HYPERLINK( , WEBSERVICE (); "Q1(", "24V (" işlev değildir
const CALL = /(?:^|[^\p{L}\p{N}_.])[\p{L}_][\p{L}_.]*\s*[(\uff08]/u;
// csvSafeData: ada bitişik "AD(" ya da tırnaklı bağımsız değişkenli "AD (…"" (iç içe parantez dışlanır: doğrusal süre)
const TIGHT = /(?:^|[^\p{L}\p{N}_.])[\p{L}_][\p{L}_.]*(?:[(（]|\s+[(（][^()（）"]*")/u;
// csvSafeData: ad ile ayraç arasında boşluk olsa da (Excel kabul eder) dışarı istek yapan işlevler, Excel'in yerel adlarıyla.
// RTD bilerek yok: "-B1 RTD (Pt100)" gerçek bir cihaz açıklamasıdır; bitişik "RTD(" zaten TIGHT ile korunur.
const NETFN = /(?:^|[^\p{L}\p{N}_])(?:WEBSERVICE|HYPERLINK|IMAGE|IMPORT(?:XML|DATA|HTML|FEED|RANGE)|WEBH[İIı]ZMET[İIı]|KÖPRÜ|WEBDIENST|SERVICEWEB|LIEN_HYPERTEXTE|SERVICIOWEB|HIPERV[IÍ]NCULO|SERVIZIO\.WEB|COLLEG\.IPERTESTUALE|SERVIÇOWEB|HIPERLIGAÇÃO|HIPERŁĄCZE|ВЕБСЛУЖБА|ГИПЕРССЫЛКА)\s*[(（]/iu;
const REF = /\||!\s*[$A-Za-z#'"\p{L}]|'\s*#|:\/\//u;

/** Tablo programı bu metni zararlı olabilecek formül sayar mı? */
export function isFormulaRisk(s) {
  return LEAD.test(s) && (CALL.test(s) || REF.test(s));
}
// özgün metin zaten "'=AD(…" ise ona da ' eklenir; yoksa okuyucu özgün kesme işaretini önek sanıp silerdi (veri kaybı)
const guarded = (s) => isFormulaRisk(s[0] === "'" ? s.replace(/^'+/, '') : s);

/** Hücre değeri → metin; riskli formül metninin başına ' konur. null / undefined → '' */
export function csvSafe(v) {
  if (v == null) return '';
  const s = String(v);
  return typeof v !== 'number' && guarded(s) ? `'${s}` : s;
}

/**
 * Başka programın okuyacağı değişim dosyaları (ATTOUT metni, SCADA etiket CSV'si) için dar koruma: o programlar ' önekini
 * silmez, çizime / etikete yazar. "=A1-M1 Pompa (yedek)" gibi açıklama aynen kalır; ada bitişik çağrı "AD(", tırnaklı
 * bağımsız değişken, boşluklu ağ işlevi ("WEBSERVICE (A1)"), DDE ve dış başvuru yine korunur. csvUnguard bunun da tersidir (' ile başlayan metin geniş kuralla).
 */
export function csvSafeData(v) {
  if (v == null || typeof v === 'number') return csvSafe(v);
  const s = String(v);
  return s[0] === "'" || REF.test(s) || TIGHT.test(s) || NETFN.test(s) ? csvSafe(s) : s;
}

/** csvSafe'in tersi: yalnız kendi koyduğu ' önekini kaldırır */
export function csvUnguard(s) {
  return typeof s === 'string' && s[0] === "'" && guarded(s) ? s.slice(1) : s;
}
