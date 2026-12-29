// Katalog içe/dışa aktarma — saf mantık, DOM yok (Node testlerinde ve tarayıcıda aynı kod).
//   CSV / sekme ayraçlı metin (Excel "CSV UTF-8" ya da "CSV (noktalı virgülle ayrılmış)" ile kaydedilmiş sayfa)
//   XLSX (Office Open XML elektronik tablo: zip + XML; ilk ya da seçilen sayfa, paylaşılan ve satır içi dizgiler)
//   ETIM xChange (JSON) ve BMEcat (XML, 1.2 ARTICLE / 2005 PRODUCT) — kamuya açık yapı tanımlarına göre hoşgörülü okuyucu
//   VoltCAD katalog paketi (JSON, voltcad.catalog/1)
// Eşleme: sütun → kayıt alanı (TARGET_FIELDS); başlıklar Türkçe/İngilizce/Almanca eş anlamlılarla kestirilir, kullanıcı değiştirir.
// ETIM özellik kodları (EF…) → kayıt alanı eşlemesi kullanıcı verisidir (DEFAULT_FEATURE_MAP bilinçli olarak boştur:
// ETIM modelindeki kodlar sürüme göre değişir; doğrulanmamış kod dağıtılmaz). Tüm özellikler classification.features'ta saklanır.
import { strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { unzipLimited, ZipLimitError } from './zipsafe.js';
import { fold, parseCsv, parseNumber, detectDecimal, decimalHint, detectDelimiter, decodeBytes, toCsv } from './prices.js';
import { normalizeRecord, validateRecord, toNumList, toNum, polesOf, packageItems, KINDS, CATALOG_SCHEMA } from './catalog.js';
import { t, tc } from './i18n.js';
import { csvDec } from './csvout.js';
import { parseCableText } from './cabletext.js';

const headKey = (s) => fold(s).replace(/[^a-z0-9]/g, '');

/**
 * Eşlenebilir alanlar. path: kayıttaki yer; type: str | num | int | list | kind | etim | tags.
 * head: CSV başlığı ve içe aktarma eşleme anahtarı — SABİT Türkçe (dilden bağımsız gidiş-dönüş); label: arayüz etiketi (t).
 * alias: katlanmış, yalnız harf/rakam başlık anahtarları; "anahtar*1000" biçimi değeri çarpar (ör. "pkkw*1000" → W).
 */
export const TARGET_FIELDS = [
  { key: 'id', head: 'Kimlik', label: t('Kimlik'), path: 'id', type: 'str', alias: ['id', 'kimlik', 'katalogkimligi', 'catalogid', 'katalogid'] },
  { key: 'kind', head: 'Tür', label: t('Tür'), path: 'kind', type: 'kind', alias: ['tur', 'kind', 'cihazturu', 'urunturu', 'kategori', 'category', 'producttype'] },
  { key: 'manufacturer', head: 'Üretici', label: t('Üretici'), path: 'manufacturer', type: 'str', alias: ['uretici', 'marka', 'manufacturer', 'manufacturername', 'brand', 'maker', 'hersteller', 'firma'] },
  { key: 'partNo', head: 'Parça no', label: t('Parça no'), path: 'partNo', type: 'str', alias: ['parcano', 'urunkodu', 'partno', 'partnumber', 'articleno', 'articlenumber', 'artikelnummer', 'referans', 'model', 'tipkodu', 'malzemekodu', 'stokkodu', 'mpn', 'manufacturerproductnumber', 'manufacturerpid'] },
  { key: 'description', head: 'Açıklama', label: t('Açıklama'), path: 'description', type: 'str', alias: ['aciklama', 'tanim', 'urunadi', 'description', 'name', 'ad', 'adi', 'bezeichnung', 'urun', 'kisaaciklama'] },
  { key: 'series', head: 'Seri / tip', label: t('Seri / tip'), path: 'series', type: 'str', alias: ['seri', 'series', 'kablotipi', 'cabletype', 'tipadi', 'serie'] },
  { key: 'etim', head: 'ETIM sınıfı', label: t('ETIM sınıfı'), path: 'classification.etim', type: 'etim', alias: ['etim', 'etimsinifi', 'etimsinif', 'etimclass', 'etimclasscode', 'etimkodu'] },
  { key: 'etimVersion', head: 'ETIM sürümü', label: t('ETIM sürümü'), path: 'classification.etimVersion', type: 'str', alias: ['etimsurumu', 'etimsurum', 'etimversion', 'etimrelease'] },
  { key: 'eclass', head: 'ECLASS', path: 'classification.eclass', type: 'str', alias: ['eclass', 'eclasskodu', 'eclasscode'] },
  { key: 'In', head: 'In [A]', path: 'electrical.In', type: 'list', alias: ['in', 'ina', 'anmaakimi', 'anmaakimia', 'ratedcurrent', 'akim', 'current', 'nennstrom'] },
  { key: 'poles', head: 'Kutup', label: t('Kutup'), path: 'electrical.poles', type: 'int', alias: ['kutup', 'kutupsayisi', 'poles', 'pole', 'polzahl', 'p'] },
  { key: 'curve', head: 'Eğri', label: tc('açma', 'Eğri'), path: 'trip.params.curve', type: 'str', alias: ['egri', 'karakteristik', 'curve', 'characteristic', 'kurve', 'acmaegrisi'] },
  { key: 'Ue', head: 'Ue [V]', path: 'electrical.Ue', type: 'num', alias: ['ue', 'uev', 'gerilim', 'anmagerilimi', 'ratedvoltage', 'voltage', 'calismagerilimi'] },
  { key: 'f', head: 'f [Hz]', path: 'electrical.f', type: 'num', alias: ['f', 'fhz', 'frekans', 'frequency'] },
  { key: 'Icn_kA', head: 'Icn [kA]', path: 'electrical.Icn_kA', type: 'num', alias: ['icn', 'icnka', 'kesmekapasitesi', 'breakingcapacity', 'kesmekapasitesika'] },
  { key: 'Icu_kA', head: 'Icu [kA]', path: 'electrical.Icu_kA', type: 'num', alias: ['icu', 'icuka'] },
  { key: 'Ics_kA', head: 'Ics [kA]', path: 'electrical.Ics_kA', type: 'num', alias: ['ics', 'icska'] },
  { key: 'IdN_mA', head: 'IΔn [mA]', path: 'electrical.IdN_mA', type: 'list', alias: ['inma', 'idn', 'idnma', 'kacakakim', 'kacakakimma', 'residualcurrent', 'ratedresidualcurrent'] },
  { key: 'rcdType', head: 'KAK tipi', label: t('KAK tipi'), path: 'electrical.rcdType', type: 'str', alias: ['kaktipi', 'rcdtipi', 'rcdtype', 'kacakakimtipi', 'residualcurrenttype'] },
  { key: 'std', head: 'Standart', label: t('Standart'), path: 'electrical.std', type: 'str', alias: ['standart', 'standard', 'norm'] },
  { key: 'S_mm2', head: 'Kesit [mm²]', label: t('Kesit [mm²]'), path: 'electrical.S_mm2', type: 'num', alias: ['kesit', 'kesitmm2', 'smm2', 'crosssection', 'section', 'querschnitt', 's'] },
  { key: 'cores', head: 'Damar', label: tc('sayı', 'Damar'), path: 'electrical.cores', type: 'list', alias: ['damar', 'damarsayisi', 'cores', 'adern', 'adersayisi', 'numberofcores'] },
  { key: 'mat', head: 'İletken', label: t('İletken'), path: 'electrical.mat', type: 'str', alias: ['iletken', 'malzeme', 'iletkenmalzemesi', 'material', 'conductor', 'leiter'] },
  { key: 'U0U', head: 'U0/U', path: 'electrical.U0U', type: 'str', alias: ['u0u', 'kablogerilimi', 'anmagerilimiu0u', 'ratedvoltageu0u'] },
  { key: 'conductorClass', head: 'İletken sınıfı', label: t('İletken sınıfı'), path: 'electrical.conductorClass', type: 'int', alias: ['iletkensinifi', 'conductorclass', 'sinif'] },
  { key: 'Tmax_C', head: 'θmax [°C]', path: 'electrical.Tmax_C', type: 'num', alias: ['tmax', 'tmaxc', 'maxsicaklik', 'iletkensicakligi', 'maxconductortemperature'] },
  { key: 'insulation', head: 'Yalıtım', label: t('Yalıtım'), path: 'electrical.insulation', type: 'str', alias: ['yalitim', 'izolasyon', 'insulation', 'isolierung'] },
  { key: 'R20', head: 'R20 [Ω/km]', path: 'electrical.R20_ohm_km', type: 'num', alias: ['r20', 'r20ohmkm', 'direnc', 'direncohmkm', 'resistance', 'rdc', 'dcresistance'] },
  { key: 'X', head: 'X [Ω/km]', path: 'electrical.X_ohm_km', type: 'num', alias: ['x', 'xohmkm', 'reaktans', 'reactance'] },
  { key: 'Sr_kVA', head: 'Sr [kVA]', path: 'electrical.Sr_kVA', type: 'num', alias: ['sr', 'srkva', 'sn', 'snkva', 'kva', 'anmagucu', 'anmagucukva', 'ratedpower'] },
  { key: 'uk_pct', head: 'uk [%]', path: 'electrical.uk_pct', type: 'num', alias: ['uk', 'ukr', 'ukpct', 'kisadevregerilimi'] },
  { key: 'Pk_W', head: 'Pk [W]', path: 'electrical.Pk_W', type: 'num', alias: ['pk', 'pkw', 'yukkaybi', 'yukkaybiw', 'bakirkaybi', 'loadloss', 'pkkw*1000', 'yukkaybikw*1000'] },
  { key: 'P0_W', head: 'P0 [W]', path: 'electrical.P0_W', type: 'num', alias: ['p0', 'p0w', 'bostakaybi', 'bostakayip', 'demirkaybi', 'noloadloss', 'p0kw*1000'] },
  { key: 'P_W', head: 'P [W]', path: 'electrical.P_W', type: 'num', alias: ['pw', 'guc', 'gucw', 'elektrikselguc', 'power', 'leistung', 'guckw*1000'] },
  { key: 'Ur_lv_V', head: 'AG gerilimi [V]', label: t('AG gerilimi [V]'), path: 'electrical.Ur_lv_V', type: 'num', alias: ['aggerilimi', 'aggerilimiv', 'sekondergerilim', 'lvvoltage', 'urag'] },
  { key: 'Ur_hv_kV', head: 'OG gerilimi [kV]', label: t('OG gerilimi [kV]'), path: 'electrical.Ur_hv_kV', type: 'num', alias: ['oggerilimi', 'oggerilimikv', 'primergerilim', 'hvvoltage', 'urog'] },
  { key: 'cooling', head: 'Soğutma', label: t('Soğutma'), path: 'electrical.cooling', type: 'str', alias: ['sogutma', 'cooling'] },
  { key: 'vector', head: 'Bağlantı grubu', label: t('Bağlantı grubu'), path: 'electrical.vector', type: 'str', alias: ['baglantigrubu', 'vectorgroup', 'vector'] },
  { key: 'Pv', head: 'Pv [W/kutup]', label: t('Pv [W/kutup]'), path: 'losses.Pv_W_per_pole_at_In', type: 'num', alias: ['pv', 'pvw', 'pvwkutup', 'kayip', 'kayipw', 'gucKaybi', 'powerloss', 'verlustleistung'].map(headKey) },
  { key: 'W', head: 'Genişlik [mm]', label: t('Genişlik [mm]'), path: 'mech.W', type: 'num', alias: ['genislik', 'genislikmm', 'width', 'breite', 'w'] },
  { key: 'H', head: 'Yükseklik [mm]', label: t('Yükseklik [mm]'), path: 'mech.H', type: 'num', alias: ['yukseklik', 'yukseklikmm', 'height', 'hohe', 'h'] },
  { key: 'D', head: 'Derinlik [mm]', label: t('Derinlik [mm]'), path: 'mech.D', type: 'num', alias: ['derinlik', 'derinlikmm', 'depth', 'tiefe', 'd'] },
  { key: 'modules', head: 'Modül', label: tc('pano', 'Modül'), path: 'mech.module.count', type: 'num', alias: ['modul', 'modulsayisi', 'modules', 'te', 'teilungseinheit'] },
  { key: 'weight', head: 'Ağırlık [kg]', label: t('Ağırlık [kg]'), path: 'mech.weight_kg', type: 'num', alias: ['agirlik', 'agirlikkg', 'weight', 'gewicht'] },
  { key: 'orderNo', head: 'Sipariş no', label: t('Sipariş no'), path: 'commercial.orderNo', type: 'str', alias: ['siparisno', 'sipariskodu', 'orderno', 'ordernumber', 'bestellnummer', 'supplieritemnumber', 'supplierpid'] },
  { key: 'gtin', head: 'GTIN', path: 'commercial.gtin', type: 'str', alias: ['gtin', 'ean', 'barkod', 'barcode'] },
  { key: 'price', head: 'Fiyat', label: t('Fiyat'), path: 'commercial.price', type: 'num', alias: ['fiyat', 'birimfiyat', 'listefiyati', 'price', 'listprice', 'netprice', 'preis'] },
  { key: 'currency', head: 'Para birimi', label: t('Para birimi'), path: 'commercial.currency', type: 'str', alias: ['parabirimi', 'doviz', 'currency', 'wahrung'] },
  { key: 'poz_no', head: 'Poz no', label: t('Poz no'), path: 'commercial.poz_no', type: 'str', alias: ['poz', 'pozno'] },
  { key: 'tags', head: 'Etiketler', label: t('Etiketler'), path: 'tags', type: 'tags', alias: ['etiket', 'etiketler', 'tags', 'anahtarkelime'] },
  { key: 'sourceRef', head: 'Kaynak', label: t('Kaynak'), path: 'source.ref', type: 'str', alias: ['kaynak', 'dayanak', 'source', 'veri kaynagi'].map(headKey) },
  { key: 'sourceLicense', head: 'Lisans', label: t('Lisans'), path: 'source.license', type: 'str', alias: ['lisans', 'license'] },
  { key: 'sourceDate', head: 'Tarih', label: t('Tarih'), path: 'source.date', type: 'str', alias: ['tarih', 'date', 'veritarihi'] },
];
for (const f of TARGET_FIELDS) f.label ??= f.head;
export const FIELD = Object.fromEntries(TARGET_FIELDS.map((f) => [f.key, f]));

const ALIAS = (() => {
  const m = new Map();
  for (const f of TARGET_FIELDS) for (const a of f.alias) { const [k, sc] = a.split('*'); if (!m.has(k)) m.set(k, { key: f.key, scale: sc ? +sc : 1 }); }
  for (const f of TARGET_FIELDS) { const k = headKey(f.head); if (!m.has(k)) m.set(k, { key: f.key, scale: 1 }); }
  return m;
})();

/** Birimi belirleyici olan tek harfli başlıklar: "S [kVA]" trafo gücü (S [mm²] kesit), "P [kW]" güç (Pk değil) */
function unitOverride(bare, unit) {
  if (bare === 's' || bare === 'sn' || bare === 'guc') {
    if (unit === 'kva') return { key: 'Sr_kVA', scale: 1 };
    if (unit === 'mva') return { key: 'Sr_kVA', scale: 1000 };
  }
  if (bare === 'p') {
    if (unit === 'w') return { key: 'P_W', scale: 1 };
    if (unit === 'kw') return { key: 'P_W', scale: 1000 };
  }
  return null;
}

/** Alanın kabul ettiği birimler → kayıttaki birime çarpan. Tabloda olmayan ölçü birimi reddedilir (sütun eşlenmez), 1 sayılmaz */
const MM = { mm: 1, cm: 10, m: 1000, in: 25.4, inch: 25.4 }, KA = { ka: 1, a: 0.001 }, WATT = { w: 1, kw: 1000 }, OHM_KM = { 'ohm/km': 1, 'mohm/m': 1, 'ohm/m': 1000 };
const FIELD_UNITS = {
  In: { a: 1, ka: 1000, ma: 0.001 }, Ue: { v: 1, kv: 1000 }, f: { hz: 1 }, Icn_kA: KA, Icu_kA: KA, Ics_kA: KA, IdN_mA: { ma: 1, a: 1000 }, S_mm2: { mm2: 1 },
  R20: OHM_KM, X: OHM_KM, Tmax_C: { c: 1 }, Sr_kVA: { kva: 1, mva: 1000, va: 0.001 }, uk_pct: { '%': 1 }, Pk_W: WATT, P0_W: WATT, P_W: WATT,
  Ur_lv_V: { v: 1, kv: 1000 }, Ur_hv_kV: { kv: 1, v: 0.001 }, Pv: { 'w/kutup': 1, 'w/pole': 1, 'w/pol': 1, w: 1, kw: 1000 }, W: MM, H: MM, D: MM, weight: { kg: 1, g: 0.001, gr: 0.001, gram: 0.001, t: 1000 },
};
/** Ölçü birimi sayılan yazımlar; bunların dışındaki ayraç içi metin ("Ağırlık [net]", "Fiyat (TL)") açıklamadır */
const UNITS = new Set([...Object.values(FIELD_UNITS).flatMap((u) => Object.keys(u)), 'ua', 'mv', 'mw', 'gva', 'hp', 'ft', 'lb', 'lbs', 'oz', 'awg', 'mcm', 'kcmil', 'cm2', 'm2', 'khz', 'mhz', 'ohm', 'mohm', 'kohm', 'ohm/kft', 'ohm/1000ft', 'pu', 'var', 'kvar', 'kwh', 'kj']);
const unitKey = (s) => fold(s).replace(/[\s.°]/g, '').replace(/[µμ]/g, 'u').replace(/[ωΩ]/g, 'ohm').replace(/²|\^2/g, '2').replace(/^(k?v|k?a|ma)(ac|dc|~|=|rms|eff)$/, '$1');
/** Ayraç içindeki ölçü birimi: "Icn [A]" → 'a'; alanın kendi simgesi ("Anma akımı (In)", "Genişlik (W)") birim değildir; birim yoksa null */
function unitOf(cell, key) {
  const l = [...String(cell ?? '').matchAll(/[[(](.*?)[\])]/g)].map((m) => m[1]).filter((x) => ALIAS.get(headKey(x))?.key !== key).map(unitKey);
  return l.find((u) => FIELD_UNITS[key]?.[u]) ?? l.find((u) => UNITS.has(u)) ?? null;
}
/** Başlıktaki birimin alana çarpanı: birim yazılmamışsa 1, alanın birimine çevrilemiyorsa null */
export function headerScale(cell, key) {
  const u = unitOf(cell, key), tab = FIELD_UNITS[key];
  return u == null || !tab ? 1 : tab[u] ?? null;
}

/** Liste hücresinin çarpanı: birim, sayının hemen ardındaki yazımdır ("30 mA Tip A" → mA; "16 C" eğri, "5G" damardır). Yazılmamışsa sütununki; çevrilemeyen ya da karışık birimde null */
function cellScale(raw, m) {
  const tab = FIELD_UNITS[m.key];
  const l = tab && typeof raw === 'string' ? [...raw.replace(/\(.*?\)/g, ' ').matchAll(/\d\s*([^\d\s.,;/|()-]+)/g)].map((x) => unitKey(x[1])).filter((u) => UNITS.has(u) && (tab[u] || !/^[cgmt]$/.test(u))) : [];
  return !l.length ? m.scale || 1 : l.every((u) => u === l[0]) ? tab[l[0]] ?? null : null;
}

/** Başlık hücresi → {key, scale} | null. Birim ekleri ("In [A]", "Pk (kW)") anahtar sonunda kalır, eşanlamlı yoksa birimsiz denenir */
export function matchHeader(cell) {
  const m = headerField(cell);
  return m && m.scale == null ? null : m;
}
/** matchHeader gibi; birimi alana çevrilemeyen başlıkta scale: null */
function headerField(cell) {
  cell = String(cell ?? '').replace(/[ΔδΔ∆]/g, 'd'); // "IΔn [A]" anma akımı "In [A]" değildir
  const k = headKey(cell);
  if (!k) return null;
  const unitM = String(cell).match(/[[(](.*?)[\])]/);
  const unit = fold(unitM?.[1] || '').replace(/\s+/g, '');
  const bare = headKey(String(cell).replace(/[[(].*?[\])]/g, ''));
  const ov = unitM && bare ? unitOverride(bare, unit) : null;
  if (ov) return ov;
  if (ALIAS.has(k)) return ALIAS.get(k);
  const a = bare ? ALIAS.get(bare) : null;
  return a ? { key: a.key, scale: unitOf(cell, a.key) ? headerScale(cell, a.key) : a.scale } : null;
}

/**
 * Başlık satırından eşleme önerisi: [{key, scale} | null] (sütun başına). Aynı alan iki sütuna eşlenmez (ilki kazanır).
 */
export function guessMapping(headers) {
  const used = new Set();
  return headers.map((h) => { const m = matchHeader(h); if (!m || used.has(m.key)) return null; used.add(m.key); return { ...m }; });
}

function setPath(obj, path, val) {
  const ks = path.split('.');
  let o = obj;
  for (let i = 0; i < ks.length - 1; i++) { if (!o[ks[i]] || typeof o[ks[i]] !== 'object') o[ks[i]] = {}; o = o[ks[i]]; }
  o[ks[ks.length - 1]] = val;
}

/** Açıklama/sınıftan tür kestirimi (katlanmış metin, sıra önemli: RCBO > RCD > MCCB > MCB > sigorta) */
const KIND_RULES = [
  ['RCBO', /\brcbo\b|kacak akim korumali (otomatik|mcb)|ka korumali otomatik/],
  ['RCD', /\brccb\b|\brcd\b|kacak akim (koruma )?rolesi|\bkar\b|fi-schutz|residual current/],
  ['MCCB', /\bmccb\b|kompakt (tip )?salter|kompakt sal|molded case|moulded case/],
  ['ACB', /\bacb\b|acik tip salter|hava devre kesici|air circuit/],
  ['MCB', /\bmcb\b|otomatik sigorta|anahtarli otomatik|minyatur devre kesici|w-otomat|leitungsschutz|miniature circuit/],
  ['SPD', /parafudr|\bspd\b|surge protect|uberspannung/],
  ['FUSE', /\bnh\b|bicak sigorta|buson|eriyen|sigorta|\bfuse\b|sicherung/],
  ['CONTACTOR', /kontaktor|contactor|schutz\b/],
  ['TERMINAL', /klemens|terminal block|reihenklemme/],
  ['CABLE', /kablo|\bcable\b|\bny[ym]\b|nyy|nym|n2xh|nhxmh|h07|\bkabel\b/],
  ['TRAFO', /trafo|transformator|transformer/],
  ['UPS', /\bups\b|kesintisiz guc|\bkgk\b/],
  ['GEN', /jenerator|generator/],
  ['LUMINAIRE', /armatur|luminaire|downlight|led panel|aydinlatma/],
  ['ENCLOSURE', /pano govdesi|muhafaza|enclosure|dagitim kutusu|kabin/],
];
/** ETIM sınıfı → tür (kamuya açık tek doğrulanmış eşleme araştırma belgesindedir; kullanıcı classMap ile genişletir) */
export const DEFAULT_CLASS_MAP = { EC000042: 'MCB' };
/** ETIM özellik kodu → kayıt alanı. Bilinçli olarak boş: kodlar ETIM modelinden kullanıcı tarafından eklenir (docs/formats/catalog.md) */
export const DEFAULT_FEATURE_MAP = {};

export function guessKind(text, etim = null, classMap = DEFAULT_CLASS_MAP) {
  if (etim && classMap?.[etim]) return classMap[etim];
  const t = fold(text);
  for (const [k, rx] of KIND_RULES) if (rx.test(t)) return k;
  return null;
}

/** "C16", "B 16A", "C-25" → {curve, In}; açıklamadan */
export function curveFromText(text) {
  const m = /(?:^|[^a-z0-9])([bcdkz])\s*-?\s*(\d{1,3})\s*a?(?![0-9])/i.exec(String(text || ''));
  return m ? { curve: m[1].toUpperCase(), In: +m[2] } : null;
}
/** "30mA" → 30 ; "tip A" / "Typ AC" → 'A'/'AC' */
export function rcdFromText(text) {
  const t = String(text || '');
  const idn = /(\d{1,4})\s*m\s*a\b/i.exec(t);
  const ty = /(?:tip|type|typ)\s*(AC|A|F|B)\b/i.exec(t);
  return { IdN: idn ? +idn[1] : null, type: ty ? ty[1].toUpperCase() : null };
}

/**
 * Tablo satırları → kayıtlar.
 * @param {(string|number)[][]} rows  ilk satır başlıksa header: true
 * @param {object} o {mapping?: ({key, scale}|string|null)[], header=true, kind?: varsayılan tür, sourceRef, sourceDate,
 *                    sourceType='import', idPrefix='user', delimiter?: (ondalık ipucu), classMap}
 * @returns {{records, errors: {row, msg}[], warnings: {row, msg}[], mapping}}
 */
export function mapRows(rows, o = {}) {
  const header = o.header !== false;
  const head = header ? rows[0] || [] : [];
  const body = header ? rows.slice(1) : rows;
  const mapping = (o.mapping || guessMapping(head)).map((m) => (m == null ? null : typeof m === 'string' ? { key: m, scale: 1 } : m));
  const hint = o.delimiter ? decimalHint(o.delimiter) : null;
  // sayısal sütunların ondalık ayracı sütun bazında kestirilir
  const decs = mapping.map((m, i) => (m && ['num', 'int', 'list'].includes(FIELD[m.key]?.type) ? detectDecimal(body.map((r) => (typeof r[i] === 'string' ? r[i] : '')), hint) : null));
  const records = [], errors = [], warnings = [], ids = new Set();
  head.forEach((c, i) => {
    const m = mapping[i] ? null : headerField(c);
    if (m && m.scale == null) warnings.push({ row: 1, msg: t('{field}: "{head}" sütununun birimi çevrilemiyor, sütun alınmadı', { field: FIELD[m.key].label, head: c }) });
  });
  const date = o.sourceDate || new Date().toISOString().slice(0, 10);
  body.forEach((row, j) => {
    const rowNo = j + 1 + (header ? 1 : 0);
    if (!row || row.every((c) => String(c ?? '').trim() === '')) return;
    const rec = { source: { type: o.sourceType || 'import', ref: o.sourceRef || null, date } };
    mapping.forEach((m, i) => {
      if (!m) return;
      const f = FIELD[m.key];
      const raw = row[i];
      if (raw == null || String(raw).trim() === '') return;
      let v;
      if (f.type === 'num' || f.type === 'int') {
        v = (m.key === 'poles' && /[a-z]/i.test(raw) ? polesOf(raw) : null) ?? parseNumber(raw, decs[i]);
        if (v == null) { warnings.push({ row: rowNo, msg: t('{field}: sayı değil ("{raw}")', { field: f.label, raw }) }); return; }
        if (m.scale && m.scale !== 1) v = +(v * m.scale).toPrecision(12);
        if (f.type === 'int') {
          if (Math.abs(v - Math.round(v)) > 1e-6) { warnings.push({ row: rowNo, msg: t('{alan}: tam sayı olmalı (girilen "{v}")', { alan: f.label, v: String(raw) }) }); return; }
          v = Math.round(v);
        }
      } else if (f.type === 'list') {
        const own = cellScale(raw, m); // hücrede yazan birim ("0,03 A") başlığınkinden önce gelir
        v = own == null ? [] : typeof raw === 'number' ? [raw] : decs[i] === '.' ? toNumList(String(raw).replace(/(?<![\d.,])[1-9],\d{3}(?![\d,])/g, (x) => x.replace(',', '')).replace(/,/g, '/')) : toNumList(decs[i] === ',' ? ungroup(raw) : raw);
        if (!v.length) { warnings.push({ row: rowNo, msg: t('{field}: sayı listesi değil ("{raw}")', { field: f.label, raw }) }); return; }
        if (own !== 1) v = v.map((x) => +(x * own).toPrecision(12));
      } else if (f.type === 'tags') v = String(raw).split(/[,;]/).map((s) => s.trim()).filter(Boolean);
      else if (f.type === 'kind') {
        const s = String(raw).trim().toUpperCase();
        v = KINDS[s] ? s : guessKind(raw) || s;
      } else v = String(raw).trim();
      setPath(rec, f.path, v);
    });
    // tür ve açıklamadan tamamlama
    if (!rec.kind || !KINDS[rec.kind]) {
      const g = guessKind([rec.description, rec.series].filter(Boolean).join(' '), rec.classification?.etim, o.classMap || DEFAULT_CLASS_MAP) || o.kind || null;
      if (rec.kind && !KINDS[rec.kind]) warnings.push({ row: rowNo, msg: t('bilinmeyen tür "{kind}"', { kind: rec.kind }) + (g ? ` → ${g}` : '') });
      rec.kind = g || 'OTHER';
    }
    completeFromText(rec);
    let r;
    try { r = normalizeRecord(rec, { idPrefix: o.idPrefix || 'user', sourceType: o.sourceType || 'import' }); } catch (err) { errors.push({ row: rowNo, msg: err.message }); return; }
    if (ids.has(r.id)) { let i = 2; while (ids.has(`${r.id}-${i}`)) i++; warnings.push({ row: rowNo, msg: t('yinelenen kimlik {id} → {yeni}', { id: r.id, yeni: `${r.id}-${i}` }) }); r.id = `${r.id}-${i}`; }
    const v = validateRecord(r);
    if (!v.ok) { errors.push({ row: rowNo, id: r.id, msg: v.errors.map((x) => `${x.path} ${x.msg}`).join('; ') }); return; }
    ids.add(r.id);
    records.push(r);
  });
  return { records, errors, warnings, mapping };
}

/** Ondalığı virgül olan liste sütununda "1.600" binliktir (1600 A; 1,6 değil); "0.030" ondalık kalır */
const ungroup = (s) => String(s).replace(/(?<![\d.,])[1-9]\d{0,2}(?:\.\d{3})+(?![\d.])/g, (x) => x.replace(/\./g, ''));

/** Açıklamadaki "C16", "30 mA tip A" gibi bilgiyle eksik alanları tamamlar (yalnız boş alanlar) */
export function completeFromText(rec) {
  const text = [rec.description, rec.partNo].filter(Boolean).join(' ');
  if (rec.kind === 'MCB' || rec.kind === 'RCBO') {
    const c = curveFromText(text);
    if (c) {
      rec.trip = rec.trip || {};
      rec.trip.params = rec.trip.params || {};
      if (!rec.trip.params.curve) rec.trip.params.curve = c.curve;
      if (!rec.trip.kind) rec.trip.kind = 'MCB';
      rec.electrical = rec.electrical || {};
      if (rec.electrical.In == null) rec.electrical.In = [c.In];
    }
  }
  if (rec.kind === 'RCD' || rec.kind === 'RCBO') {
    const r = rcdFromText(text);
    rec.electrical = rec.electrical || {};
    if (rec.electrical.IdN_mA == null && r.IdN) rec.electrical.IdN_mA = [r.IdN];
    if (!rec.electrical.rcdType && r.type) rec.electrical.rcdType = r.type;
  }
  if (rec.kind === 'CABLE') {
    const p = parseCableText(text);
    rec.electrical = rec.electrical || {};
    if (p && rec.electrical.S_mm2 == null) rec.electrical.S_mm2 = p.S;
    if (p && rec.electrical.cores == null) rec.electrical.cores = [p.single ? 1 : p.cores];
    if (!rec.series) { const t = /\b(N2XH|NYY|NYM|NHXMH|N2XY|NYAF|H07RN-F|H05VV-F|NAYY|NA2XY)\b/i.exec(text); if (t) rec.series = t[1].toUpperCase(); }
  }
  return rec;
}

// ---------------------------------------------------------------- CSV dışa aktarma (gidiş-dönüş)

const getPath = (o, p) => p.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
const cellNum = (n) => String(+(+n).toPrecision(10)).replace('.', csvDec());
/** CSV sütunu olmayan kayıt bölümleri ({ad: adet}): bu bilgiler CSV dosyasına yazılamaz, JSON paketi hepsini taşır */
export function csvLoss(records) {
  const has = new Set(TARGET_FIELDS.map((f) => f.path)), out = {};
  const skip = /^(schema|source|commercial\.priceDate|classification\.features)(\.|$)/;
  const walk = (v, p, hit) => {
    if (v == null || v === '' || v === false || has.has(p) || skip.test(p) || p === 'trip.kind') return;
    if (typeof v !== 'object') { hit.add(p); return; }
    if (Array.isArray(v)) { if (v.length) hit.add(p); return; }
    for (const k of Object.keys(v)) walk(v[k], p ? `${p}.${k}` : k, hit);
  };
  for (const r of records) {
    const hit = new Set(); walk(r, '', hit);
    for (const k of new Set([...hit].map((p) => (/^(electrical|trip|losses|mech|classification|commercial)\./.test(p) ? p : p.split('.')[0])))) out[k] = (out[k] || 0) + 1;
  }
  return out;
}
/** Kayıtlar → ';' ayraçlı CSV (UTF-8 BOM); başlıklar TARGET_FIELDS.head (geri okumada aynı eşleme bulunur) */
export function catalogCsv(records, fields = TARGET_FIELDS) {
  const used = fields.filter((f) => records.some((r) => { const v = getPath(r, f.path); return v != null && v !== '' && !(Array.isArray(v) && !v.length); }));
  const rows = [used.map((f) => f.head)];
  for (const r of records) {
    rows.push(used.map((f) => {
      const v = getPath(r, f.path);
      if (v == null) return '';
      if (Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? cellNum(x) : String(x))).join(f.type === 'tags' ? ', ' : '/');
      if (typeof v === 'number') return cellNum(v);
      return String(v);
    }));
  }
  return toCsv(rows);
}

// ---------------------------------------------------------------- XML yardımcıları

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const xmlUnescape = (s) => String(s ?? '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
  if (e[0] === '#') { const c = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); try { return String.fromCodePoint(c); } catch { return m; } }
  return ENT[e.toLowerCase()] ?? m;
});
const localName = (n) => n.slice(n.indexOf(':') + 1);

/**
 * Küçük, hoşgörülü XML ayrıştırıcı (DOMParser yok: Node testleri). Ad alanı önekleri atılır (yerel ad).
 * @returns {{name, attrs, children, text}} kök düğüm (#doc)
 */
export function parseXml(src) {
  const root = { name: '#doc', attrs: {}, children: [], text: '' };
  const stack = [root];
  src = String(src ?? '');
  // Ü7 fuzz: yorum / CDATA / PI / DOCTYPE indexOf ile atlanır. Eskiden hepsi tek düzenli ifadedeydi: kapanmamış "<!--" (ya da
  // CDATA, PI, DOCTYPE) yinelenirse her biri belgenin sonuna dek taranıyordu (karesel süre: 400 KB dosya dakikalar).
  const rx = /<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/y;
  const closes = new Map(); // kapanış dizgisi bir kez bulunamadıysa sonrasında da yoktur
  const until = (s, from) => { if (closes.has(s)) return -1; const i = src.indexOf(s, from); if (i < 0) closes.set(s, true); return i; };
  let m, pos = 0;
  while (pos < src.length) {
    const top = stack[stack.length - 1];
    if (src.charCodeAt(pos) !== 60) { // metin: sonraki '<' işaretine kadar
      let e = src.indexOf('<', pos); if (e < 0) e = src.length;
      top.text += xmlUnescape(src.slice(pos, e)); pos = e; continue;
    }
    const c = src[pos + 1];
    if (c === '!' || c === '?') {
      let e = -1, len = 0;
      if (src.startsWith('<!--', pos)) { e = until('-->', pos + 4); len = 3; }
      else if (src.startsWith('<![CDATA[', pos)) { e = until(']]>', pos + 9); len = 3; if (e >= 0) top.text += src.slice(pos + 9, e); }
      else if (c === '?') { e = until('?>', pos + 2); len = 2; }
      else if (src.startsWith('<!DOCTYPE', pos)) { // iç alt küme [ … ] olabilir
        const g = until('>', pos + 9), b = g < 0 ? -1 : src.slice(pos + 9, g).indexOf('[');
        if (b < 0) e = g; else { const k = until(']', pos + 10 + b); e = k < 0 ? -1 : until('>', k + 1); }
        len = 1;
      }
      pos = e < 0 ? pos + 1 : e + len; continue; // kapanmamış: yalnız '<' atlanır (hoşgörü)
    }
    rx.lastIndex = pos;
    m = rx.exec(src);
    if (!m) { pos++; continue; }
    pos = rx.lastIndex;
    const name = localName(m[2]);
    if (m[1]) { // kapanış: eşleşen açılışa kadar çık (bozuk iç içelikte hoşgörü)
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].name === name) { stack.length = i; break; }
      continue;
    }
    const attrs = {};
    for (const a of (m[3] || '').matchAll(/([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[localName(a[1])] = xmlUnescape(a[2] ?? a[3]);
    const node = { name, attrs, children: [], text: '' };
    top.children.push(node);
    if (!m[4]) stack.push(node);
  }
  return root;
}
const kids = (n, name) => (n?.children || []).filter((c) => c.name === name);
const kid = (n, name) => (n?.children || []).find((c) => c.name === name) || null;
// Ü7 fuzz: txt / findAll yinelemeli (özyineleme yok): derin iç içe XML işçi yığınını taşırıyordu
function txt(n) { // her düğüm: (kendi metni + çocukların txt'si).trim() — eski özyinelemeli tanımla aynı, sonradan-sıra yığınla
  if (!n) return '';
  const st = [[n, 0, n.text]];
  let last = '';
  while (st.length) {
    const f = st[st.length - 1];
    if (f[1] > 0) f[2] += last;
    if (f[1] < f[0].children.length) { const c = f[0].children[f[1]++]; st.push([c, 0, c.text]); continue; }
    last = f[2].trim(); st.pop();
  }
  return last;
}
function findAll(n, name, out = []) {
  const st = [];
  for (let i = (n?.children || []).length - 1; i >= 0; i--) st.push(n.children[i]);
  while (st.length) { const c = st.pop(); if (c.name === name) out.push(c); else for (let i = c.children.length - 1; i >= 0; i--) st.push(c.children[i]); }
  return out;
}

// ---------------------------------------------------------------- XLSX

/** Excel sayfa sınırları (dosyadaki satır/sütun başvurusu bunların dışındaysa hücre yok sayılır) */
const XLSX_MAX = Object.freeze({ rows: 1048576, cols: 16384 });
const colIndex = (ref) => { let n = 0; for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + (c - 64); } return n - 1; };

/**
 * Ü7 fuzz: seyrek sayfa bütçesi. Her satırda yalnız XFD sütununda hücre olan 400 KB'lık dosya, sütun dolgusuyla gigabaytlarca
 * boş hücre ayırıyordu. pad: çalışma kitabı başına en çok boş dolgu hücresi; xml: okunan sayfa XML'i toplamı (aynı büyük
 * sayfaya binlerce <sheet> başvurusu).
 */
export const XLSX_BUDGET = { pad: 20e6, xml: 1024 * 1024 * 1024 };
const bookState = new WeakMap(); // açılmış arşiv → {pad, xml, shared}

/** XLSX sınırları (zip bombasına karşı): girdi başına 256 MB, toplam 512 MB açılmış XML */
export const XLSX_LIMITS = Object.freeze({ maxEntries: 20000, maxEntryBytes: 256 * 1024 * 1024, maxTotalBytes: 512 * 1024 * 1024 });
/** XLSX arşivini sınırlı açar: yalnız XML / .rels girdileri (resim, gömülü nesne vb. açılmaz) */
export function unzipXlsx(bytes) {
  try { return unzipLimited(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), { what: 'XLSX', keep: (n) => /\.(xml|rels)$/i.test(n), ...XLSX_LIMITS }); } catch (err) { throw err instanceof ZipLimitError ? err : new Error(t('XLSX okunamadı (zip değil ya da bozuk): {msg}', { msg: err?.message || err })); }
}

/**
 * XLSX (OOXML) okuyucu: sayfa adları ve seçilen sayfanın satırları. Sayısal hücreler sayı (number) döner.
 * Biçimlendirme, formül (yalnız önbellek değeri okunur) ve tarih biçimi yorumlanmaz; percentScale: true iken yüzde
 * biçimli sayısal hücreler 100 ile çarpılır (gösterilen değer: 0,05 → 5).
 * @param {Uint8Array|ArrayBuffer} bytes
 * @param {{sheet?: number|string, percentScale?: boolean, errorText?: boolean, files?: object}} o  errorText: hata hücresi boş yerine metniyle (#DIV/0!) okunur; files: unzipXlsx() sonucu (birden çok sayfa
 *   okunurken arşiv bir kez açılır; bytes yok sayılır)
 * @returns {{sheets: string[], sheet: string, rows: (string|number)[][]}}
 */
export function readXlsx(bytes, o = {}) {
  const files = o.files || unzipXlsx(bytes);
  const get = (p) => { const k = Object.keys(files).find((x) => x.toLowerCase() === p.toLowerCase()); return k ? strFromU8(files[k]) : null; };
  const wb = get('xl/workbook.xml');
  if (!wb) throw new Error(t('XLSX çalışma kitabı (xl/workbook.xml) yok'));
  const wbx = parseXml(wb);
  const sheets = findAll(wbx, 'sheet').map((s) => ({ name: s.attrs.name || '', rid: s.attrs.id || '' }));
  const rels = new Map(findAll(parseXml(get('xl/_rels/workbook.xml.rels') || ''), 'Relationship').map((r) => [r.attrs.Id, r.attrs.Target]));
  let si = typeof o.sheet === 'number' ? o.sheet : typeof o.sheet === 'string' ? sheets.findIndex((s) => s.name === o.sheet) : 0;
  if (si < 0 || si >= sheets.length) si = 0;
  let target = sheets[si] && rels.get(sheets[si].rid);
  if (!target) target = `worksheets/sheet${si + 1}.xml`;
  const path = target.startsWith('/') ? target.slice(1) : `xl/${target}`.replace(/\/\.\//g, '/');
  const sheetXml = get(path);
  if (sheetXml == null) throw new Error(t('XLSX sayfası bulunamadı: {path}', { path }));
  let st = bookState.get(files);
  if (!st) bookState.set(files, st = { pad: 0, xml: 0, shared: null });
  const tooBig = () => new Error(t('XLSX çok büyük ya da bozuk: sayfa hücre sınırı aşıldı'));
  if ((st.xml += sheetXml.length) > XLSX_BUDGET.xml) throw tooBig();
  if (!st.shared) { // çalışma kitabı başına bir kez ayrıştırılır
    st.shared = [];
    const sst = get('xl/sharedStrings.xml');
    if (sst) for (const s of kids(kid(parseXml(sst), 'sst'), 'si')) st.shared.push(siText(s));
  }
  const shared = st.shared;
  // isteğe bağlı: yüzde biçimli sayısal hücre (Excel 0,05 saklar, "%5" gösterir) gösterilen değere (5) çevrilir
  const pctXf = o.percentScale ? percentStyles(get('xl/styles.xml')) : null;
  const byRow = new Map(); // Ü7 fuzz: satır numarası dosyadan gelir; r="1e9" boş satır doldururken belleği tüketiyordu (OOM)
  const sx = parseXml(sheetXml);
  let rAuto = 0;
  for (const row of findAll(sx, 'row')) {
    const ri = row.attrs.r ? +row.attrs.r - 1 : rAuto;
    rAuto = ri + 1;
    if (!Number.isInteger(ri) || ri < 0 || ri >= XLSX_MAX.rows) continue; // Excel sınırı dışında satır yok sayılır
    const cells = [];
    let cAuto = 0;
    for (const c of kids(row, 'c')) {
      const ref = c.attrs.r ? String(c.attrs.r).toUpperCase() : '';
      const ci = ref ? colIndex(ref) : cAuto;
      cAuto = ci + 1;
      if (!(ci >= 0 && ci < XLSX_MAX.cols)) continue; // Ü7 fuzz: "XFDXFDXFD1" gibi başvuru milyarlarca boş hücre ekliyordu
      const t = c.attrs.t || 'n', v = kid(c, 'v');
      let val = '';
      if (t === 's') val = shared[+txt(v)] ?? '';
      else if (t === 'inlineStr') val = siText(kid(c, 'is'));
      else if (t === 'str') val = decodeXlsxText(txt(v));
      else if (t === 'b') val = txt(v) === '1' ? 'TRUE' : txt(v) ? 'FALSE' : '';
      else if (t === 'e') val = o.errorText ? txt(v).trim() : '';
      else { const s = txt(v); val = s === '' ? '' : Number.isFinite(+s) ? +s : s; }
      if (o.errorText && !v && kid(c, 'f')) val = XLSX_UNCACHED; // hesaplanmamış formül boş hücre değildir
      if (pctXf && typeof val === 'number' && pctXf.has(+(c.attrs.s || 0))) val = Math.round(val * 100 * 1e9) / 1e9;
      if (ci > cells.length && (st.pad += ci - cells.length) > XLSX_BUDGET.pad) throw tooBig();
      while (cells.length < ci) cells.push('');
      cells[ci] = val;
    }
    byRow.set(ri, cells);
  }
  const rows = [...byRow.keys()].sort((a, b) => a - b).map((k) => byRow.get(k)); // boş satırlar zaten süzülüyordu: konum dolgusu gereksiz
  return { sheets: sheets.map((s) => s.name), sheet: sheets[si]?.name || '', rows: rows.filter((r) => r.some((c) => c !== '' && c != null)) };
}
/** Sonucu dosyada saklanmamış formül hücresinin errorText ile okunan değeri */
export const XLSX_UNCACHED = '#CALC?';
/** styles.xml → yüzde sayı biçimli hücre stili (cellXfs) indeksleri: yerleşik 9/10 ya da tırnak/kaçış dışında % içeren biçim kodu */
function percentStyles(xml) {
  const out = new Set();
  if (!xml) return out;
  const sx = parseXml(xml);
  const custom = new Map(findAll(sx, 'numFmt').map((f) => [+f.attrs.numFmtId, String(f.attrs.formatCode || '')]));
  const isPct = (id) => id === 9 || id === 10 || (custom.has(id) && /%/.test(custom.get(id).replace(/"[^"]*"|\\./g, '')));
  const xfs = findAll(sx, 'cellXfs')[0] || null;
  kids(xfs, 'xf').forEach((xf, i) => { if (isPct(+(xf.attrs.numFmtId || 0))) out.add(i); });
  return out;
}
// Tek geçiş: _x005F_x0041_ metindeki gerçek "_x0041_" dizisidir.
const decodeXlsxText = (s) => s.replace(/_x([\da-fA-F]{4})_/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
function siText(si) {
  if (!si) return '';
  // fonetik okuma (rPh) hariç tüm <t> metinleri
  const parts = [];
  const st = [];
  for (let i = si.children.length - 1; i >= 0; i--) st.push(si.children[i]);
  while (st.length) { const c = st.pop(); if (c.name === 'rPh') continue; if (c.name === 't') parts.push(c.text); else for (let i = c.children.length - 1; i >= 0; i--) st.push(c.children[i]); } // Ü7: yığınla (özyineleme yok)
  return decodeXlsxText(parts.join(''));
}

// ---------------------------------------------------------------- ETIM özellikleri

/**
 * Özellik listesini (classification.features) eşleme tablosuyla kayıt alanlarına uygular.
 * map: {EF000000: {path: 'electrical.In', type: 'num'|'list'|'str'|'int', scale?: number}}
 * @returns {number} uygulanan alan sayısı
 */
export function applyFeatureMap(rec, map = DEFAULT_FEATURE_MAP) {
  let n = 0;
  for (const f of rec.classification?.features || []) {
    const m = map?.[f.code];
    if (!m?.path) continue;
    let v = f.value;
    if (m.type === 'list') v = toNumList(Array.isArray(v) ? v : [v]);
    else if (m.type === 'num' || m.type === 'int') { v = Array.isArray(v) ? toNum(v[0]) : toNum(v); if (v != null && m.type === 'int') v = Math.round(v); }
    else v = Array.isArray(v) ? v.join(' / ') : v == null ? null : String(v);
    if (v == null || (Array.isArray(v) && !v.length)) continue;
    if (m.scale && typeof v === 'number') v *= m.scale;
    else if (m.scale && Array.isArray(v)) v = v.map((x) => x * m.scale);
    setPath(rec, m.path, v);
    n++;
  }
  return n;
}

/** Ham ürün → normalleştirilmiş, doğrulanmış kayıt (ya da hata) — ETIM/BMEcat okuyucularının ortak sonu */
function finish(raw, o, out, where) {
  if (o.featureMap) applyFeatureMap(raw, o.featureMap);
  if (!raw.kind) raw.kind = guessKind(`${raw.description || ''} ${raw.partNo || ''}`, raw.classification?.etim, o.classMap || DEFAULT_CLASS_MAP) || o.kind || 'OTHER';
  completeFromText(raw);
  let r;
  try { r = normalizeRecord(raw, { idPrefix: o.idPrefix || 'user', sourceType: 'import' }); } catch (err) { out.errors.push({ where, msg: err.message }); return; }
  if (out._ids.has(r.id)) { let i = 2; while (out._ids.has(`${r.id}-${i}`)) i++; r.id = `${r.id}-${i}`; }
  const v = validateRecord(r);
  if (!v.ok) { out.errors.push({ where, id: r.id, msg: v.errors.map((x) => `${x.path} ${x.msg}`).join('; ') }); return; }
  if (v.warnings.length) out.warnings.push({ where, id: r.id, msg: v.warnings.map((x) => `${x.path} ${x.msg}`).join('; ') });
  out._ids.add(r.id);
  out.records.push(r);
}
const newOut = (format) => ({ format, records: [], errors: [], warnings: [], meta: {}, _ids: new Set() });
const done = (out) => { delete out._ids; return out; };

// ---------------------------------------------------------------- ETIM xChange (JSON)

/** Büyük/küçük harf duyarsız alan okuma; ilk dolu ad kazanır */
function pick(o, ...names) {
  if (!o || typeof o !== 'object') return undefined;
  for (const n of names) {
    if (o[n] !== undefined) return o[n];
    const k = Object.keys(o).find((x) => x.toLowerCase() === n.toLowerCase());
    if (k) return o[k];
  }
  return undefined;
}
const arr = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);
function deepPick(o, names, depth = 4) {
  if (!o || typeof o !== 'object' || depth < 0) return undefined;
  const v = pick(o, ...names);
  if (v !== undefined && (typeof v !== 'object' || v === null)) return v;
  for (const x of Object.values(o)) { if (x && typeof x === 'object') { const r = deepPick(x, names, depth - 1); if (r !== undefined) return r; } }
  return undefined;
}
const LANG_PREF = ['tr', 'tr-tr', 'en', 'en-gb', 'en-us', 'de', 'de-de'];
function pickLang(list, textKeys) {
  const items = arr(list).filter((d) => d && typeof d === 'object');
  const lang = (d) => String(pick(d, 'DescriptionLanguage', 'Language', 'lang') || '').toLowerCase();
  items.sort((a, b) => { const ia = LANG_PREF.indexOf(lang(a)), ib = LANG_PREF.indexOf(lang(b)); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); });
  for (const d of items) { const t = pick(d, ...textKeys); if (typeof t === 'string' && t.trim()) return t.trim(); }
  return null;
}

/** ETIM xChange belgesi mi? (JSON nesnesi: Supplier/Product dizileri ya da CatalogueId) */
export function isEtimXChange(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
  if (obj.schema === CATALOG_SCHEMA) return false;
  return pick(obj, 'Supplier', 'Suppliers') !== undefined || (pick(obj, 'CatalogueId', 'CatalogId') !== undefined && pick(obj, 'Product', 'Products') !== undefined);
}

/**
 * ETIM xChange (JSON) okuyucu. Yapı (kamuya açık tanım, sürüm 1.x): kök → Supplier[] → Product[] →
 * ProductIdentification {ManufacturerName, ManufacturerProductNumber, ProductGtin[]}, ProductDetails {ProductDescriptions[]},
 * EtimClassification[] {EtimReleaseVersion, EtimClassCode, EtimFeatures[] {EtimFeatureCode, EtimValueCode | EtimValueNumeric |
 * EtimValueLogical | EtimValueRangeLower/Upper, EtimValueDetails, EtimUnitCode}}, TradeItem[] {ItemIdentification {SupplierItemNumber}}.
 * Alan adları büyük/küçük harf duyarsız okunur; bilinmeyen alanlar yok sayılır.
 * @param {object|string} input
 * @param {{featureMap?, classMap?, kind?, idPrefix?, sourceRef?}} o
 */
export function readEtimXChange(input, o = {}) {
  const obj = typeof input === 'string' ? JSON.parse(input.replace(/^﻿/, '')) : input;
  const out = newOut('etim-xchange');
  out.meta = { catalogueId: pick(obj, 'CatalogueId', 'CatalogId') ?? null, version: pick(obj, 'CatalogueVersion', 'XChangeVersion', 'FormatVersion') ?? null, language: pick(obj, 'Language') ?? null };
  const suppliers = arr(pick(obj, 'Supplier', 'Suppliers'));
  if (!suppliers.length && pick(obj, 'Product', 'Products')) suppliers.push(obj);
  const date = String(pick(obj, 'CatalogueValidityStart', 'GenerationDate') || new Date().toISOString().slice(0, 10)).slice(0, 10);
  let n = 0;
  for (const s of suppliers) {
    const supName = pick(s, 'SupplierName', 'Name') ?? null;
    for (const p of arr(pick(s, 'Product', 'Products'))) {
      n++;
      const where = t('ürün {n}', { n });
      const ident = pick(p, 'ProductIdentification') || p;
      const details = pick(p, 'ProductDetails') || {};
      const desc = pickLang(pick(details, 'ProductDescriptions', 'ProductDescription'), ['MinimalProductDescription', 'UniqueMainProductDescription', 'FullProductDescription', 'ProductDescription', 'Description']);
      const cls = arr(pick(p, 'EtimClassification', 'EtimClassifications'));
      const c0 = cls.slice().sort((a, b) => String(pick(b, 'EtimReleaseVersion') || '').localeCompare(String(pick(a, 'EtimReleaseVersion') || ''), 'en', { numeric: true }))[0];
      const features = arr(pick(c0, 'EtimFeatures', 'EtimFeature')).map((f) => {
        const lo = pick(f, 'EtimValueRangeLower'), hi = pick(f, 'EtimValueRangeUpper');
        const value = pick(f, 'EtimValueCode') ?? pick(f, 'EtimValueNumeric') ?? pick(f, 'EtimValueLogical') ?? (lo != null || hi != null ? [lo, hi].filter((x) => x != null) : undefined) ?? pick(f, 'EtimValueDetails') ?? null;
        return { code: String(pick(f, 'EtimFeatureCode') || ''), value, unit: pick(f, 'EtimUnitCode') ?? null };
      }).filter((f) => f.code);
      const trade = arr(pick(p, 'TradeItem', 'TradeItems'))[0] || {};
      const price = deepPick(trade, ['NetPrice', 'GrossListPrice', 'ListPrice']);
      const raw = {
        manufacturer: pick(ident, 'ManufacturerName') ?? supName,
        partNo: pick(ident, 'ManufacturerProductNumber', 'ManufacturerPid') ?? pick(pick(trade, 'ItemIdentification'), 'SupplierItemNumber') ?? null,
        description: desc || '',
        series: pick(details, 'ProductSeries', 'BrandSeries') ?? null,
        classification: { etim: pick(c0, 'EtimClassCode') ?? null, etimVersion: pick(c0, 'EtimReleaseVersion') != null ? String(pick(c0, 'EtimReleaseVersion')) : null, features },
        commercial: {
          orderNo: pick(pick(trade, 'ItemIdentification'), 'SupplierItemNumber') ?? null,
          gtin: arr(pick(ident, 'ProductGtin', 'Gtin'))[0] ?? null,
          price: price != null ? toNum(price) : null,
          currency: deepPick(trade, ['CurrencyCode', 'Currency']) ?? deepPick(obj, ['CurrencyCode'], 1) ?? null,
        },
        source: { type: 'import', ref: o.sourceRef || `ETIM xChange${out.meta.catalogueId ? ' ' + out.meta.catalogueId : ''}`, date },
      };
      for (const c of arr(pick(p, 'OtherClassifications', 'OtherClassification'))) {
        if (/eclass/i.test(String(pick(c, 'ClassificationName', 'Name') || ''))) raw.classification.eclass = String(pick(c, 'ClassificationClassCode', 'ClassCode') ?? '') || null;
      }
      finish(raw, o, out, where);
    }
  }
  if (!n) out.errors.push({ where: 'belge', msg: t('ETIM xChange belgesinde ürün (Supplier[].Product[]) bulunamadı') });
  return done(out);
}

// ---------------------------------------------------------------- BMEcat (XML)

/**
 * BMEcat okuyucu (1.2: ARTICLE / SUPPLIER_AID / ARTICLE_DETAILS / ARTICLE_FEATURES; 2005: PRODUCT / SUPPLIER_PID /
 * PRODUCT_DETAILS / PRODUCT_FEATURES). ETIM sınıfı REFERENCE_FEATURE_SYSTEM_NAME "ETIM-x.y" olan özellik grubundan,
 * ECLASS sınıfı "ECLASS-…" grubundan alınır. FEATURE → {FNAME, FVALUE*, FUNIT}.
 */
export function readBmecat(text, o = {}) {
  const x = parseXml(typeof text === 'string' ? text.replace(/^﻿/, '') : decodeBytes(text));
  const out = newOut('bmecat');
  const root = kid(x, 'BMECAT');
  if (!root) { out.errors.push({ where: 'belge', msg: t('BMECAT kök öğesi yok') }); return done(out); }
  out.meta.version = root.attrs.version || null;
  const header = kid(root, 'HEADER');
  const supName = txt(kid(kid(header, 'SUPPLIER'), 'SUPPLIER_NAME')) || null;
  const curDefault = txt(kid(kid(header, 'CATALOG'), 'CURRENCY')) || null;
  const date = (txt(kid(kid(kid(header, 'CATALOG'), 'DATETIME'), 'DATE')) || new Date().toISOString().slice(0, 10)).slice(0, 10);
  out.meta.catalog = txt(kid(kid(header, 'CATALOG'), 'CATALOG_NAME')) || null;
  const items = [...findAll(root, 'PRODUCT'), ...findAll(root, 'ARTICLE')];
  items.forEach((p, i) => {
    const v12 = p.name === 'ARTICLE';
    const det = kid(p, v12 ? 'ARTICLE_DETAILS' : 'PRODUCT_DETAILS');
    const feats = kids(p, v12 ? 'ARTICLE_FEATURES' : 'PRODUCT_FEATURES');
    const raw = {
      manufacturer: txt(kid(det, 'MANUFACTURER_NAME')) || supName,
      partNo: txt(kid(det, v12 ? 'MANUFACTURER_AID' : 'MANUFACTURER_PID')) || txt(kid(p, v12 ? 'SUPPLIER_AID' : 'SUPPLIER_PID')) || null,
      description: txt(kid(det, 'DESCRIPTION_SHORT')) || txt(kid(det, 'DESCRIPTION_LONG')).slice(0, 500),
      series: txt(kid(det, 'MANUFACTURER_TYPE_DESCR')) || null,
      classification: { etim: null, etimVersion: null, eclass: null, features: [] },
      commercial: { orderNo: txt(kid(p, v12 ? 'SUPPLIER_AID' : 'SUPPLIER_PID')) || null, gtin: null, price: null, currency: curDefault },
      source: { type: 'import', ref: o.sourceRef || `BMEcat${out.meta.catalog ? ' ' + out.meta.catalog : ''}`, date },
    };
    const ipid = kids(det, v12 ? 'EAN' : 'INTERNATIONAL_PID').find((n) => !n.attrs.type || /gtin|ean/i.test(n.attrs.type));
    if (ipid) raw.commercial.gtin = txt(ipid) || null;
    for (const fg of feats) {
      const sys = txt(kid(fg, 'REFERENCE_FEATURE_SYSTEM_NAME'));
      const grp = txt(kid(fg, 'REFERENCE_FEATURE_GROUP_ID'));
      if (/^etim/i.test(sys)) {
        raw.classification.etim = grp || null;
        raw.classification.etimVersion = (/(\d+(?:\.\d+)*)/.exec(sys) || [])[1] || null;
        for (const f of kids(fg, 'FEATURE')) {
          const vals = kids(f, 'FVALUE').map(txt).filter((s) => s !== '');
          raw.classification.features.push({ code: txt(kid(f, 'FNAME')), value: vals.length > 1 ? vals : vals[0] ?? null, unit: txt(kid(f, 'FUNIT')) || null });
        }
      } else if (/^ecl@?ass/i.test(sys)) raw.classification.eclass = grp || null;
    }
    const priceNode = findAll(kid(p, v12 ? 'ARTICLE_PRICE_DETAILS' : 'PRODUCT_PRICE_DETAILS') || { children: [] }, v12 ? 'ARTICLE_PRICE' : 'PRODUCT_PRICE')[0];
    if (priceNode) {
      raw.commercial.price = toNum(txt(kid(priceNode, 'PRICE_AMOUNT')));
      raw.commercial.currency = txt(kid(priceNode, 'PRICE_CURRENCY')) || curDefault;
    }
    if (!raw.classification.features.length) delete raw.classification.features;
    finish(raw, o, out, `${v12 ? 'ARTICLE' : 'PRODUCT'} ${i + 1}`);
  });
  if (!items.length) out.errors.push({ where: 'belge', msg: t('BMEcat belgesinde PRODUCT / ARTICLE yok') });
  return done(out);
}

// ---------------------------------------------------------------- dosya türü yönlendirme

/**
 * Dosyayı türüne göre okur.
 * @returns {{type: 'records', format, records, errors, warnings, meta} | {type: 'table', format: 'csv'|'xlsx', rows, sheets?, sheet?, delimiter?}}
 */
export function readCatalogFile(name, data, o = {}) {
  const ext = String(name || '').toLowerCase().split('.').pop();
  const bytes = typeof data === 'string' ? null : data instanceof Uint8Array ? data : new Uint8Array(data);
  if (ext === 'xlsx' || ext === 'xlsm') { const x = readXlsx(bytes, o); return { type: 'table', format: 'xlsx', ...x }; }
  const text = typeof data === 'string' ? data.replace(/^﻿/, '') : decodeBytes(bytes);
  const head = text.trimStart().slice(0, 1);
  if (ext === 'xml' || (head === '<' && /<BMECAT/i.test(text.slice(0, 2000)))) return { type: 'records', ...readBmecat(text, o) };
  if (ext === 'json' || ext === 'vcat' || head === '{' || head === '[') {
    let obj;
    try { obj = JSON.parse(text); } catch (err) { throw new Error(t('JSON okunamadı: {msg}', { msg: err.message })); }
    if (isEtimXChange(obj)) return { type: 'records', ...readEtimXChange(obj, o) };
    const out = newOut('voltcad');
    out.meta = { name: obj?.name || null };
    packageItems(obj).forEach((x, i) => finish(structuredClone(x), { ...o, idPrefix: o.idPrefix || 'user' }, out, t('kayıt {n}', { n: i + 1 })));
    for (const r of out.records) if (r.source.type === 'import') { const orig = packageItems(obj).find((x) => x?.id === r.id); if (orig?.source?.type) r.source.type = orig.source.type; }
    return { type: 'records', ...done(out) };
  }
  const delimiter = detectDelimiter(text);
  return { type: 'table', format: 'csv', delimiter, rows: parseCsv(text, delimiter) };
}
