// Yıldırım risk analizi — IEC 62305-2:2010 (Ed. 2), insan hayatı kaybı riski R1 ve gerekli YKS (LPS) sınıfı.
// Saf mantık, DOM yok. Arayüz: src/ext/earthlp.js (YILDIRIMRISK), sınıf aktarımı: src/ext/lightning.js (ext.lightning.cls) ve
// src/pv/spd.js (lpsSituation → FV SPD tipi). Belge: docs/features/earthlp.md · Testler: tests/lprisk.test.js
//
// Tüm girdiler kullanıcıya aittir (proje verisi); aşağıdaki katsayı seçenekleri IEC 62305-2:2010 Ek A, B, C tablolarının sayısal
// değerleridir (madde/tablo numaraları kendi ifademizle; standart metni kopyalanmamıştır — lisanslı kopyadan doğrulanmalı).
//
// Toplama alanları (Ek A, dikdörtgen yapı L × W × H, m):
//   AD  = L·W + 2·(3H)·(L + W) + π·(3H)²       (çıkıntı Hp varsa AD' = π·(3Hp)², büyük olan)            A.2.1.1–A.2.1.2
//   AM  = 2·500·(L + W) + π·500²                                                                        A.3
//   AL  = 40·LL,  AI = 4000·LL (LL: hat bölüm uzunluğu, bilinmiyorsa 1000 m)                            A.4, A.5
//   ADJ = karşı uçtaki bitişik yapının AD bağıntısı
// Tehlikeli olay sayıları [1/yıl]:
//   ND = NG·AD·CD·10⁻⁶   NM = NG·AM·10⁻⁶   NL = NG·AL·CI·CE·CT·10⁻⁶   NI = NG·AI·CI·CE·CT·10⁻⁶   NDJ = NG·ADJ·CDJ·CT·10⁻⁶
// Olasılıklar (Ek B):
//   PA = PTA·PB   PC = 1 − Π(1 − PSPD·CLD), iç kablo ekransızsa en az PSPD   PM = PSPD·PMS, PMS = (KS1·KS2·KS3·KS4)², KS1 = 0,12·wm1, KS2 = 0,12·wm2, KS4 = 1/UW
//   PU = PTU·PEB·PLD·CLD   PV = PEB·PLD·CLD   PW = PSPD·PLD·CLD   PZ = PSPD·PLI·CLI
// Kayıplar (Ek C, bölge z; kayıp türü L1):
//   LA = LU = rt·LT·(nz/nt)·(tz/8760)   LB = LV = rp·rf·hz·LF·(nz/nt)·(tz/8760)   LC = LM = LW = LZ = LO·(nz/nt)·(tz/8760)
// Risk bileşenleri (Madde 6):
//   RA = ND·PA·LA  RB = ND·PB·LB  RC = ND·PC·LC  RM = NM·PM·LM
//   RU = (NL + NDJ)·PU·LU  RV = (NL + NDJ)·PV·LV  RW = (NL + NDJ)·PW·LW  RZ = NI·PZ·LZ   (her hat için ayrı, toplanır)
//   R1 = RA + RB + RC¹ + RM¹ + RU + RV + RW¹ + RZ¹   (¹ yalnız patlama riski olan yapılar ve iç sistem arızasının hayatı doğrudan
//        tehlikeye attığı hastaneler vb. — "special" bayrağı; bayrak boşsa da bölgede patlama riski ya da LO > 0 seçiliyse katılır)
//   Kabul edilebilir risk RT(L1) = 10⁻⁵ 1/yıl (Tablo 4; proje girdisiyle değiştirilebilir). R1 ≤ RT değilse önlem seçimi (Şekil 2 akışı):
//   LPS sınıfı IV → I sırayla denenir (PB, eşleşen PEB; "special" ise koordineli SPD PSPD de aynı LPL); ilk sağlayan sınıf önerilir.
import { N_, fmtNum, getOutLang, numLocale, t, tOut } from '../i18n.js';

export const RT_DEFAULT = { L1: 1e-5, L2: 1e-3, L3: 1e-4 };
export const HOURS = 8760;
export const AM_DIST = 500; // m — AM bağıntısındaki uzaklık
export const LL_DEFAULT = 1000; // m — hat bölüm uzunluğu bilinmiyorsa

const opt = (key, label, v) => Object.freeze({ key, label, v });
/** Tablo A.1 — konum katsayısı CD / CDJ */
export const CD_OPTS = [opt('higher', t('Daha yüksek nesnelerle çevrili'), 0.25), opt('same', t('Aynı ya da daha alçak nesnelerle çevrili'), 0.5), opt('isolated', t('Yalnız (yakınında nesne yok)'), 1), opt('hilltop', t('Tepe / yükselti üzerinde yalnız'), 2)];
/** Tablo A.2 — tesis katsayısı CI */
export const CI_OPTS = [opt('aerial', t('Havai'), 1), opt('buried', t('Yeraltı'), 0.5), opt('meshed', t('Tamamı gözlü topraklama içinde yeraltı'), 0.01)];
/** Tablo A.3 — hat tipi katsayısı CT */
export const CT_OPTS = [opt('lv', t('AG enerji, haberleşme ya da veri hattı'), 1), opt('hv', t('OG/YG enerji hattı (OG/AG trafolu)'), 0.2)];
/** Tablo A.4 — çevre katsayısı CE */
export const CE_OPTS = [opt('rural', t('Kırsal'), 1), opt('suburban', t('Banliyö'), 0.5), opt('urban', t('Kentsel'), 0.1), opt('urban_tall', t('Kentsel, yüksek yapılar (> 20 m)'), 0.01)];
/** Tablo B.1 — PTA (dokunma/adım koruma önlemi) */
export const PTA_OPTS = [opt('none', t('Önlem yok'), 1), opt('notice', t('Uyarı levhaları'), 0.1), opt('insul', t('Açıktaki kısmın elektriksel yalıtımı'), 0.01), opt('equip', t('Etkin zemin eşpotansiyellemesi'), 0.01), opt('restrict', t('Fiziksel engel / yapı iskeleti iniş iletkeni'), 0)];
/** Tablo B.2 — PB (YKS sınıfına göre fiziksel hasar olasılığı) */
export const PB_OPTS = [opt('none', t('YKS yok'), 1), opt('IV', t('YKS sınıf IV'), 0.2), opt('III', t('YKS sınıf III'), 0.1), opt('II', t('YKS sınıf II'), 0.05), opt('I', t('YKS sınıf I'), 0.02),
  opt('I+', t('Sınıf I yakalama + sürekli metal iskelet iniş'), 0.01), opt('metal', t('Metal çatı + tam metal iskelet (doğal bileşen)'), 0.001)];
/** Tablo B.3 / B.7 — koordineli SPD (PSPD) ve eş potansiyel bağlama SPD'si (PEB), LPL'ye göre */
export const SPD_OPTS = [opt('none', t('SPD yok'), 1), opt('III-IV', 'LPL III–IV', 0.05), opt('II', 'LPL II', 0.02), opt('I', 'LPL I', 0.01), opt('better5', t('LPL I\'den iyi (0,005)'), 0.005), opt('better1', t('LPL I\'den iyi (0,001)'), 0.001)];
/** Tablo B.5 — KS3 (iç kablolama) */
export const KS3_OPTS = [opt('loop50', t('Ekransız, döngü önlemi yok (≈ 50 m²)'), 1), opt('loop10', t('Ekransız, büyük döngüden kaçınılmış (≈ 10 m²)'), 0.2), opt('loop05', t('Ekransız, döngüden kaçınılmış (≈ 0,5 m²)'), 0.01), opt('shield', t('Ekranlı / metal boru içinde'), 0.0001)];
/** Tablo B.6 — PTU (hat girişinde dokunma koruma önlemi) */
export const PTU_OPTS = [opt('none', t('Önlem yok'), 1), opt('notice', t('Uyarı levhaları'), 0.1), opt('insul', t('Elektriksel yalıtım'), 0.01), opt('restrict', t('Fiziksel engel'), 0)];
/** Tablo B.4 — CLD / CLI (hat ekranı, topraklama, yalıtma) */
export const CLD_OPTS = [
  Object.freeze({ key: 'aerial_unsh', label: t('Havai, ekransız'), cld: 1, cli: 1 }),
  Object.freeze({ key: 'buried_unsh', label: t('Yeraltı, ekransız'), cld: 1, cli: 1 }),
  Object.freeze({ key: 'mgn', label: t('Çok noktadan topraklı nötrlü enerji hattı'), cld: 1, cli: 0.2 }),
  Object.freeze({ key: 'buried_sh_nb', label: t('Yeraltı ekranlı, ekran donanım barasına bağlı değil'), cld: 1, cli: 0.3 }),
  Object.freeze({ key: 'aerial_sh_nb', label: t('Havai ekranlı, ekran donanım barasına bağlı değil'), cld: 1, cli: 0.1 }),
  Object.freeze({ key: 'buried_sh_b', label: t('Yeraltı ekranlı, ekran donanımla aynı baraya bağlı'), cld: 1, cli: 0 }),
  Object.freeze({ key: 'aerial_sh_b', label: t('Havai ekranlı, ekran donanımla aynı baraya bağlı'), cld: 1, cli: 0 }),
  Object.freeze({ key: 'lpc', label: t('Yıldırım koruyucu kablo / metal kanal / metal boru'), cld: 0, cli: 0 }),
  Object.freeze({ key: 'isol', label: t('Yalıtma arabirimi (ayırıcı trafo, optik vb.)'), cld: 0, cli: 0 }),
];
/** Tablo B.8 — PLD satırları (ekran direnci RS) ve UW sütunları [kV] */
export const UW_COLS = [1, 1.5, 2.5, 4, 6];
export const PLD_ROWS = [
  Object.freeze({ key: 'unsh', label: t('Ekransız ya da ekranı donanım barasına bağlı değil'), p: [1, 1, 1, 1, 1] }),
  Object.freeze({ key: 'rs20', label: t('Ekranlı, bağlı, 5 < RS ≤ 20 Ω/km'), p: [1, 1, 0.95, 0.9, 0.8] }),
  Object.freeze({ key: 'rs5', label: t('Ekranlı, bağlı, 1 < RS ≤ 5 Ω/km'), p: [0.9, 0.8, 0.6, 0.3, 0.1] }),
  Object.freeze({ key: 'rs1', label: t('Ekranlı, bağlı, RS ≤ 1 Ω/km'), p: [0.6, 0.4, 0.2, 0.04, 0.02] }),
];
/** Tablo B.9 (PLI) — hat türü × UW */
export const PLI_ROWS = { power: [1, 0.6, 0.3, 0.16, 0.1], telecom: [1, 0.5, 0.2, 0.08, 0.04] };
/** Tablo C.3 — rt (zemin / döşeme türü) */
export const RT_OPTS = [opt('agri', t('Toprak, beton (≤ 1 kΩ)'), 1e-2), opt('marble', t('Mermer, seramik (1–10 kΩ)'), 1e-3), opt('gravel', t('Çakıl, halı, moket (10–100 kΩ)'), 1e-4), opt('asphalt', t('Asfalt, linolyum, ahşap (≥ 100 kΩ)'), 1e-5)];
/** Tablo C.4 — rp (yangın önlemleri) */
export const RP_OPTS = [opt('none', t('Önlem yok'), 1), opt('manual', t('Söndürücü, el ile söndürme, el ile alarm, hidrant, yangın bölmesi, kaçış yolu (biri)'), 0.5), opt('auto', t('Otomatik söndürme ya da otomatik alarm (biri)'), 0.2)];
/** Tablo C.5 — rf (yangın / patlama riski) */
export const RF_OPTS = [opt('ex0', t('Patlama: bölge 0, 20 ve katı patlayıcı'), 1), opt('ex1', t('Patlama: bölge 1, 21'), 0.1), opt('ex2', t('Patlama: bölge 2, 22'), 0.001),
  opt('high', t('Yangın riski yüksek'), 0.1), opt('ord', t('Yangın riski olağan'), 0.01), opt('low', t('Yangın riski düşük'), 0.001), opt('nil', t('Yangın riski yok'), 0)];
/** Tablo C.6 — hz (özel tehlike) */
export const HZ_OPTS = [opt('none', t('Özel tehlike yok'), 1), opt('lowpanic', t('Düşük panik (≤ 2 kat, ≤ 100 kişi)'), 2), opt('avgpanic', t('Orta panik (100–1000 kişi)'), 5), opt('evac', t('Tahliye güçlüğü (hareket edemeyen kişiler)'), 5), opt('highpanic', t('Yüksek panik (> 1000 kişi)'), 10)];
/** Tablo C.2 — tipik kayıp değerleri (L1) */
export const LT_DEFAULT = 1e-2;
export const LF_OPTS = [opt('ex', t('Patlama riski'), 0.1), opt('hosp', t('Hastane, otel, okul, kamu binası'), 0.1), opt('public', t('Eğlence yeri, ibadethane, müze'), 0.05), opt('ind', t('Sanayi, ticari'), 0.02), opt('other', t('Diğer'), 0.01)];
export const LO_OPTS = [opt('none', t('İç sistem arızası hayatı tehlikeye atmaz'), 0), opt('ex', t('Patlama riski'), 0.1), opt('icu', t('Hastane yoğun bakım / ameliyathane'), 0.01), opt('hosp', t('Hastanenin diğer bölümleri'), 0.001)];

/** Sınıf → eşleşen eş potansiyel bağlama SPD LPL'si (PEB) */
export const PEB_FOR_CLASS = { IV: 'III-IV', III: 'III-IV', II: 'II', I: 'I' };
export const CLASS_ORDER = ['IV', 'III', 'II', 'I'];

const numv = (v) => { if (v === '' || v == null) return NaN; const n = typeof v === 'number' ? v : +String(v).trim().replace(',', '.'); return Number.isFinite(n) ? n : NaN; };
/** Seçenek anahtarı ya da doğrudan sayı → değer */
function pick(list, v, def) {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  const o = list.find((x) => x.key === v);
  if (o) return o.v;
  const n = numv(v);
  if (Number.isFinite(n)) return n;
  const d = list.find((x) => x.key === def);
  return d ? d.v : NaN;
}
const cldOf = (k) => CLD_OPTS.find((x) => x.key === k) || CLD_OPTS[0];
/** UW için tablo sütunu: UW'den küçük ya da eşit en büyük sütun (güvenli taraf); UW < 1 kV → ilk sütun */
export function uwIndex(UW) {
  const u = numv(UW);
  let i = 0;
  for (let k = 0; k < UW_COLS.length; k++) if (u >= UW_COLS[k] - 1e-12) i = k;
  return i;
}
export function pldOf(row, UW) { const r = PLD_ROWS.find((x) => x.key === row) || PLD_ROWS[0]; return r.p[uwIndex(UW)]; }
export function pliOf(type, UW) { return (PLI_ROWS[type] || PLI_ROWS.power)[uwIndex(UW)]; }

/** Dikdörtgen yapının toplama alanı AD (çıkıntı Hp isteğe bağlı) [m²] */
export function collectionAreaD(L, W, H, Hp = 0) {
  const a = L * W + 6 * H * (L + W) + 9 * Math.PI * H * H;
  const b = Hp > 0 ? 9 * Math.PI * Hp * Hp : 0;
  return Math.max(a, b);
}
/** Yapı yakınına düşen yıldırım toplama alanı AM [m²] */
export const collectionAreaM = (L, W) => 2 * AM_DIST * (L + W) + Math.PI * AM_DIST * AM_DIST;
/** Hatta düşen (AL) ve hat yakınına düşen (AI) toplama alanları [m²] */
export const collectionAreaL = (LL) => 40 * LL;
export const collectionAreaI = (LL) => 4000 * LL;

/**
 * Örnek (KURGUSAL) başlangıç verisi — proje verisi değildir; kullanıcı kendi değerlerini girer.
 * sample: true işaretlidir: riskOutcome (FV SPD / YK) ve kural paketi işaretli örneği yok sayar; arayüz ilk düzenlemede işareti kaldırır.
 */
export function sampleInput() {
  return {
    sample: true,
    NG: 4, RT: 1e-5, special: false,
    structure: { L: 15, W: 20, H: 6, Hp: '', cd: 'isolated' },
    measures: { lps: 'none', peb: 'none' },
    nt: 4,
    zones: [{ name: t('Z1 iç mekân'), nz: 4, tz: 8760, rt: 'agri', pta: 'none', ptu: 'none', rp: 'manual', rf: 'ord', hz: 'none', LT: LT_DEFAULT, LF: 'other', LO: 'none', spd: 'none', ks3: 'loop50', UW: 2.5, wm1: '', wm2: '' }],
    lines: [
      { name: t('Enerji hattı (AG)'), type: 'power', LL: 1000, ci: 'aerial', ce: 'rural', ct: 'lv', cld: 'aerial_unsh', shield: 'unsh', UW: 2.5, peb: '', adj: null },
      { name: t('Haberleşme hattı'), type: 'telecom', LL: 1000, ci: 'buried', ce: 'rural', ct: 'lv', cld: 'buried_unsh', shield: 'unsh', UW: 1.5, peb: '', adj: null },
    ],
  };
}

/**
 * IEC 62305-2 risk hesabı (L1, insan hayatı kaybı).
 * @param {object} inp {NG, RT?, special?, structure: {L, W, H, Hp?, cd}, measures: {lps, peb}, nt, zones: [...], lines: [...]}
 * @param {object} [over] önlem denemesi: {lps?, peb?, spd?} (zon/hat değerlerini daha iyi olasılıkla geçersiz kılar)
 */
export function riskR1(inp = {}, over = null) {
  if (!inp || typeof inp !== 'object') inp = {};
  const errors = [], warnings = [];
  const NG = numv(inp.NG);
  if (!(NG > 0)) errors.push(t('Yer yıldırım yoğunluğu NG > 0 olmalı [1/km²/yıl]'));
  const s = (inp.structure && typeof inp.structure === 'object') ? inp.structure : {};
  const L = numv(s.L), W = numv(s.W), H = numv(s.H), Hp = numv(s.Hp);
  if (!(L > 0) || !(W > 0) || !(H > 0)) errors.push(t('Yapı boyutları L, W, H > 0 olmalı [m]'));
  const CD = pick(CD_OPTS, s.cd, 'isolated');
  const isObj = (x) => x != null && typeof x === 'object'; // elle düzenlenmiş / bozuk .vcad: null öğeler atlanır
  const zones = Array.isArray(inp.zones) ? inp.zones.filter(isObj) : [];
  if (!zones.length) errors.push(t('En az bir bölge (zon) tanımlanmalı'));
  const lines = Array.isArray(inp.lines) ? inp.lines.filter(isObj) : [];
  // Kişi sayısı girilmemiş bölge 0 kişi sayılmaz (bölgenin bütün riski silinirdi): tek bölgede nz = nt, birden çok bölgede hata
  const nzOf = (z) => (numv(z.nz) >= 0 ? numv(z.nz) : zones.length === 1 && numv(inp.nt) > 0 ? numv(inp.nt) : NaN);
  zones.forEach((z, i) => {
    if (numv(z.nz) >= 0) return;
    if (nzOf(z) > 0) warnings.push(t('{zone}: kişi sayısı nz girilmedi, tek bölge olduğundan nz = nt = {nt} alındı', { zone: z.name || `Z${i + 1}`, nt: numv(inp.nt) }));
    else errors.push(t('{zone}: kişi sayısı nz girilmedi ya da geçersiz (boş bölge için 0 yazın)', { zone: z.name || `Z${i + 1}` }));
  });
  const nzSum = zones.reduce((a, z) => a + (nzOf(z) || 0), 0);
  const nt = numv(inp.nt) > 0 ? numv(inp.nt) : nzSum;
  if (!errors.length && numv(inp.nt) > 0 && nzSum < nt - 1e-9) errors.push(t('Bölgelerdeki kişi toplamı ({sum}) nt = {nt} değerinden küçük: risk eksik hesaplanır, kabul edilebilirlik kontrol edilemez', { sum: nzSum, nt }));
  if (!(nt > 0) && !(numv(inp.nt) <= 0)) errors.push(t('Yapıdaki toplam kişi sayısı nt > 0 olmalı'));
  // Verilmiş ama olanaksız değer varsayılana dönüp "kabul edilebilir" vermez (boş alan: çizelge varsayılanı, sonuçta yazılır)
  const typed = (v) => v != null && String(v).trim() !== '';
  if (typed(inp.RT) && !(numv(inp.RT) > 0 && numv(inp.RT) < 1)) errors.push(t('Kabul edilebilir risk RT 0 ile 1 arasında olmalı (ör. 0,00001)'));
  if (typed(inp.nt) && !(numv(inp.nt) > 0)) errors.push(t('Yapıdaki toplam kişi sayısı nt > 0 olmalı'));
  if (typed(s.Hp) && !(Hp >= 0)) errors.push(t('Yapı çıkıntısının yüksekliği Hp eksi olamaz'));
  zones.forEach((z, i) => {
    const zone = z.name || `Z${i + 1}`;
    if (nzOf(z) > 0 && typed(z.tz) && !(numv(z.tz) > 0)) errors.push(t('{zone}: bulunma süresi tz > 0 olmalı [h/yıl] (boş bölge için nz = 0 yazın)', { zone }));
    if (typed(z.LT) && !(numv(z.LT) > 0 && numv(z.LT) <= 1)) errors.push(t('{zone}: kayıp oranı LT 0 ile 1 arasında olmalı', { zone }));
  });
  const RT = numv(inp.RT) > 0 ? numv(inp.RT) : RT_DEFAULT.L1;
  const lineName = (l, i) => l.name || t('Hat {n}', { n: i + 1 });
  const UW_MAX = 1000; // kV: üstü birim hatasıdır (V yazılmış); büyük UW hat ve manyetik alan olasılıklarını sıfırlardı
  lines.forEach((l, i) => {
    if (numv(l.UW) >= UW_MAX) errors.push(t('{line}: UW kV olarak girilmeli (ör. 2,5)', { line: lineName(l, i) }));
    if (!isObj(l.adj)) return;
    const n = ['L', 'W', 'H'].filter((k) => numv(l.adj[k]) > 0).length, typed = ['L', 'W', 'H'].some((k) => l.adj[k] != null && l.adj[k] !== '');
    // on: pencerede "bitişik yapı var" işaretlendi; boş boyut yapının yokluğu sayılmaz. İşaretsiz eski kayıt uyarı verir
    if (!typed) (l.adj.on ? errors : warnings).push(t('{line}: karşı uçtaki bitişik yapının boyutları girilmedi, NDJ hesaba katılmadı (yapı yoksa işareti kaldırın)', { line: lineName(l, i) }));
    if (typed && n < 3) errors.push(t('{line}: komşu yapı boyutları L, W, H > 0 olmalı (komşu yapı yoksa üçünü de boş bırakın)', { line: lineName(l, i) }));
  });
  zones.forEach((z, i) => { if (numv(z.UW) >= UW_MAX) errors.push(t('{line}: UW kV olarak girilmeli (ör. 2,5)', { line: z.name || `Z${i + 1}` })); });
  if (errors.length) return { ok: false, errors, warnings };
  if (!lines.length) warnings.push(t('Yapıya giren hat tanımlanmadı: hatlardan gelen risk (RU, RV) hesaba katılmadı'));

  const meas = isObj(inp.measures) ? inp.measures : {};
  const better = (a, b) => (Number.isFinite(b) ? Math.min(a, b) : a);
  const PB = better(pick(PB_OPTS, meas.lps, 'none'), over?.lps ? pick(PB_OPTS, over.lps) : NaN);
  const PEBs = better(pick(SPD_OPTS, meas.peb, 'none'), over?.peb ? pick(SPD_OPTS, over.peb) : NaN);

  const AD = collectionAreaD(L, W, H, Hp > 0 ? Hp : 0);
  const AM = collectionAreaM(L, W);
  const ND = NG * AD * CD * 1e-6, NM = NG * AM * 1e-6;
  // Çelişkili girdide güvenli okuma: patlama riski rf, LF ya da LO alanlarından birinde seçiliyse ya da LO > 0 ise RC, RM, RW, RZ her
  // durumda R1'e katılır; patlama riskli bölgede LF = LO = 0,1 (Tablo C.2) ve rp = 1 alınır. Değişiklik uyarıyla söylenir.
  const isEx = (z) => [z.rf, z.LF, z.LO].some((k) => /^ex/.test(k || ''));
  const loOf = (z) => pick(LO_OPTS, z.LO, 'none'), EX_LOSS = 0.1;
  const special = !!inp.special || zones.some((z) => isEx(z) || loOf(z) > 0);
  const noLO = special && !zones.some((z) => isEx(z) || loOf(z) > 0); // işaret konmuş, hiçbir bölgede LO seçilmemiş

  // hatlar
  const L2 = lines.map((l, i) => {
    const LL = numv(l.LL) > 0 ? numv(l.LL) : LL_DEFAULT;
    if (!(numv(l.LL) > 0)) warnings.push(t('{line}: hat uzunluğu girilmedi, LL = {LL} m alındı', { line: l.name || t('Hat {n}', { n: i + 1 }), LL: LL_DEFAULT }));
    const CI = pick(CI_OPTS, l.ci, 'aerial'), CE = pick(CE_OPTS, l.ce, 'rural'), CT = pick(CT_OPTS, l.ct, 'lv');
    const cl = cldOf(l.cld);
    const UW = numv(l.UW) > 0 ? numv(l.UW) : 1;
    if (!(numv(l.UW) > 0)) warnings.push(t('{line}: donanım dayanım gerilimi UW girilmedi, 1 kV alındı', { line: l.name || t('Hat {n}', { n: i + 1 }) }));
    const type = l.type === 'telecom' ? 'telecom' : 'power';
    const PLD = pldOf(l.shield, UW), PLI = pliOf(type, UW);
    const AL = collectionAreaL(LL), AI = collectionAreaI(LL);
    const NL = NG * AL * CI * CE * CT * 1e-6, NI = NG * AI * CI * CE * CT * 1e-6;
    let ADJ = 0, NDJ = 0;
    const a = isObj(l.adj) ? l.adj : null;
    if (a && numv(a.L) > 0 && numv(a.W) > 0 && numv(a.H) > 0) {
      ADJ = collectionAreaD(numv(a.L), numv(a.W), numv(a.H));
      NDJ = NG * ADJ * pick(CD_OPTS, a.cd, 'isolated') * CT * 1e-6;
    }
    const PEB = l.peb !== '' && l.peb != null ? better(pick(SPD_OPTS, l.peb, 'none'), over?.peb ? pick(SPD_OPTS, over.peb) : NaN) : PEBs;
    return { name: l.name || t('Hat {n}', { n: i + 1 }), type, LL, CI, CE, CT, CLD: cl.cld, CLI: cl.cli, UW, PLD, PLI, AL, AI, NL, NI, ADJ, NDJ, PEB };
  });

  const Z = zones.map((z, i) => {
    const nz = nzOf(z), tz = numv(z.tz) >= 0 ? Math.min(HOURS, numv(z.tz)) : HOURS;
    const share = (nz / nt) * (tz / HOURS);
    const rt = pick(RT_OPTS, z.rt, 'agri'), PTA = pick(PTA_OPTS, z.pta, 'none'), PTU = pick(PTU_OPTS, z.ptu, 'none');
    let rp = pick(RP_OPTS, z.rp, 'none');
    const rf = pick(RF_OPTS, z.rf, 'ord'), hz = pick(HZ_OPTS, z.hz, 'none');
    // Tablo C.4 notu: patlama riski olan yapıda yangın önlemi azaltma sağlamaz, rp = 1
    const zone = z.name || `Z${i + 1}`, ex = isEx(z);
    if (ex && rp !== 1) {
      warnings.push(t('{zone}: patlama riski olduğundan rp = 1 alındı (yangın önlemi azaltması uygulanmaz)', { zone }));
      rp = 1;
    }
    const LT = numv(z.LT) >= 0 ? numv(z.LT) : LT_DEFAULT;
    let LF = pick(LF_OPTS, z.LF, 'other'), LO = loOf(z);
    if (ex && (LF < EX_LOSS || LO < EX_LOSS)) {
      warnings.push(t('{zone}: patlama riski seçili olduğundan LF ve LO en az 0,1 alındı (girilen LF = {LF}, LO = {LO})', { zone, LF: fmtNum(LF, 5), LO: fmtNum(LO, 5) }));
      LF = Math.max(LF, EX_LOSS); LO = Math.max(LO, EX_LOSS);
    }
    if (ex && !/^ex/.test(z.rf || '')) warnings.push(t('{zone}: kayıp alanında patlama riski seçili ama rf patlama bölgesi değil; rf değerini patlama bölgesine göre seçin', { zone }));
    if (noLO) LO = EX_LOSS;
    const PSPD = better(pick(SPD_OPTS, z.spd, 'none'), over?.spd ? pick(SPD_OPTS, over.spd) : NaN);
    const KS3 = pick(KS3_OPTS, z.ks3, 'loop50');
    const UWi = numv(z.UW) > 0 ? numv(z.UW) : 1;
    const wm1 = numv(z.wm1), wm2 = numv(z.wm2);
    const KS1 = wm1 > 0 ? Math.min(1, 0.12 * wm1) : 1, KS2 = wm2 > 0 ? Math.min(1, 0.12 * wm2) : 1, KS4 = Math.min(1, 1 / UWi);
    const PMS = Math.min(1, (KS1 * KS2 * KS3 * KS4) ** 2);
    const LA = rt * LT * share, LU = LA, LB = rp * rf * hz * LF * share, LV = LB, LC = LO * share;
    const PA = PTA * PB;
    // Tablo B.4 notu: PC için CLD = 0 (hatsız, yalıtma arabirimli, koruyucu kablolu sistem) yalnız ekranlı iç kabloda geçerlidir; ekransızda CLD = 1
    const PC = Math.max(1 - L2.reduce((p, l) => p * (1 - PSPD * l.CLD), 1), z.ks3 === 'shield' ? 0 : PSPD);
    const PM = PSPD * PMS;
    const RA = ND * PA * LA, RB = ND * PB * LB, RC = ND * PC * LC, RM = NM * PM * LC;
    let RU = 0, RV = 0, RW = 0, RZ = 0;
    const perLine = L2.map((l) => {
      const PU = PTU * l.PEB * l.PLD * l.CLD, PV = l.PEB * l.PLD * l.CLD, PW = PSPD * l.PLD * l.CLD, PZ = PSPD * l.PLI * l.CLI;
      const N = l.NL + l.NDJ;
      const c = { name: l.name, PU, PV, PW, PZ, RU: N * PU * LU, RV: N * PV * LV, RW: N * PW * LC, RZ: l.NI * PZ * LC };
      RU += c.RU; RV += c.RV; RW += c.RW; RZ += c.RZ;
      return c;
    });
    const R1 = RA + RB + RU + RV + (special ? RC + RM + RW + RZ : 0);
    return { name: z.name || `Z${i + 1}`, nz, tz, share, rt, PTA, PTU, rp, rf, hz, LT, LF, LO, PSPD, KS1, KS2, KS3, KS4, PMS, LA, LU, LB, LV, LC, PA, PB, PC, PM,
      RA, RB, RC, RM, RU, RV, RW, RZ, R1, perLine };
  });
  if (Math.abs(nzSum - nt) > 1e-9 && numv(inp.nt) > 0) warnings.push(t('Bölgelerdeki kişi toplamı ({sum}) nt = {nt} ile eşit değil', { sum: nzSum, nt }));
  if (special && !inp.special) warnings.push(t('"Patlama riski / hastane" işaretli değil ama bölgede patlama riski ya da LO > 0 seçili: RC, RM, RW, RZ güvenli tarafta kalmak için R1\'e katıldı'));
  if (noLO) warnings.push(t('"Patlama riski / hastane" işaretli ama hiçbir bölgede LO seçilmedi: güvenli tarafta kalmak için LO = 0,1 alındı'));

  const sum = (k) => Z.reduce((a, z) => a + z[k], 0);
  const comp = { RA: sum('RA'), RB: sum('RB'), RC: sum('RC'), RM: sum('RM'), RU: sum('RU'), RV: sum('RV'), RW: sum('RW'), RZ: sum('RZ') };
  const R1 = sum('R1');
  return {
    ok: true, errors, warnings, NG, CD, AD, AM, ND, NM, special, RT, PB, PEB: PEBs, nt,
    lines: L2, zones: Z, comp, R1, tolerable: R1 <= RT,
    // kaynağa göre (Madde 6 gruplaması): RD = yapıya düşen (S1), RI = yakına/hatta düşen (S2–S4)
    RD: comp.RA + comp.RB + (special ? comp.RC : 0), RI: comp.RU + comp.RV + (special ? comp.RM + comp.RW + comp.RZ : 0),
  };
}

/**
 * Önlem seçimi: mevcut önlemlerle R1 > RT ise YKS sınıfı IV → I denenir (eşleşen PEB; special ise PSPD de).
 * @returns {{ok, base, required: boolean, cls: string|null, achieved: boolean, R1: number|null, trials: [{cls, R1, tolerable}], text}}
 */
export function protectionSelection(inp = {}, { plain = false } = {}) {
  const E = (v) => fmtE(v, 2, plain);
  // plain: PDF raporu (çıktı dili), değilse arayüz
  const tx = (m, p) => (plain ? tOut(m, p) : t(m, p));
  if (!inp || typeof inp !== 'object') inp = {};
  const base = riskR1(inp);
  if (!base.ok) return { ok: false, errors: base.errors, base };
  const curCls = ['IV', 'III', 'II', 'I', 'I+', 'metal'].includes(inp.measures?.lps) ? inp.measures.lps : null;
  if (base.tolerable) {
    return { ok: true, base, required: !!curCls, cls: curCls, achieved: true, R1: base.R1, trials: [],
      text: curCls ? tx(N_('Mevcut önlemlerle R1 ≤ RT (YKS {cls})'), { cls: curCls }) : tx(N_('Mevcut önlemlerle R1 ≤ RT — YKS gerekmez (risk açısından)')) };
  }
  const trials = [];
  // mevcut YKS'den zayıf sınıf önerilmez: deneme mevcut sınıftan başlar
  const order = curCls === 'I+' || curCls === 'metal' ? [curCls] : CLASS_ORDER.slice(Math.max(0, CLASS_ORDER.indexOf(curCls)));
  for (const cls of order) {
    const lvl = PEB_FOR_CLASS[cls] || 'I';
    const r = riskR1(inp, { lps: cls, peb: lvl, spd: base.special ? lvl : null });
    trials.push({ cls, R1: r.R1, tolerable: r.tolerable, comp: r.comp });
    if (r.tolerable) {
      return { ok: true, base, required: true, cls, achieved: true, R1: r.R1, trials,
        text: base.special
          ? tx(N_('YKS sınıf {cls} + LPL {lpl} eşpotansiyel bağlama SPD\'si ve koordineli SPD ile R1 = {R1} ≤ RT = {RT}'), { cls, lpl: lvl, R1: E(r.R1), RT: E(base.RT) })
          : tx(N_('YKS sınıf {cls} + LPL {lpl} eşpotansiyel bağlama SPD\'si ile R1 = {R1} ≤ RT = {RT}'), { cls, lpl: lvl, R1: E(r.R1), RT: E(base.RT) }) };
    }
  }
  const last = trials[trials.length - 1];
  return { ok: true, base, required: true, cls: last.cls, achieved: false, R1: last.R1, trials,
    text: tx(N_('YKS sınıf {cls} + LPL I SPD ile bile R1 = {R1} > RT — ek önlemler gerekir (PTA/PTU, yangın önlemleri rp, ekranlama KS1–KS3, hat ekranı)'), { cls: last.cls, R1: E(last.R1) }) };
}

/**
 * Proje verisinden (ext.lightning.risk) YKS sonucu — lightning.js ve FV SPD (pv/spd.js) için. İşaretli örnek (input.sample) → null.
 * @returns {{cls: string|null, required: boolean, achieved: boolean, R1: number, RT: number}|null}
 */
export function riskOutcome(riskState) {
  if (!riskState || typeof riskState !== 'object' || !riskState.input || typeof riskState.input !== 'object') return null;
  if (riskState.input.sample) return null; // kurgusal örnek veri proje sonucu değildir
  let sel;
  try { sel = protectionSelection(riskState.input); } catch { return null; }
  if (!sel?.ok) return null;
  return { cls: sel.cls, required: sel.required, achieved: sel.achieved, R1: sel.base.R1, R1prot: sel.R1, RT: sel.base.RT, text: sel.text };
}

/** Bilimsel gösterim (tr-TR): 1,23·10⁻⁵ (plain: 1,23·10^-5 — PDF yazı tipinde üst simge yok) */
export function fmtE(v, d = 2, plain = false) {
  if (v == null || !Number.isFinite(+v)) return '—';
  if (v === 0) return '0';
  const e = Math.floor(Math.log10(Math.abs(v)));
  const m = v / 10 ** e;
  if (plain) return `${(+m.toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })}·10^${e}`;
  const sup = String(e).replace(/-/g, '⁻').replace(/\d/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c]);
  return `${(+m.toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d })}·10${sup}`;
}
