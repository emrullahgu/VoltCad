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
//   PA = PTA·PB   PC = 1 − Π(1 − PSPD·CLD)   PM = PSPD·PMS, PMS = (KS1·KS2·KS3·KS4)², KS1 = 0,12·wm1, KS2 = 0,12·wm2, KS4 = 1/UW
//   PU = PTU·PEB·PLD·CLD   PV = PEB·PLD·CLD   PW = PSPD·PLD·CLD   PZ = PSPD·PLI·CLI
// Kayıplar (Ek C, bölge z; kayıp türü L1):
//   LA = LU = rt·LT·(nz/nt)·(tz/8760)   LB = LV = rp·rf·hz·LF·(nz/nt)·(tz/8760)   LC = LM = LW = LZ = LO·(nz/nt)·(tz/8760)
// Risk bileşenleri (Madde 6):
//   RA = ND·PA·LA  RB = ND·PB·LB  RC = ND·PC·LC  RM = NM·PM·LM
//   RU = (NL + NDJ)·PU·LU  RV = (NL + NDJ)·PV·LV  RW = (NL + NDJ)·PW·LW  RZ = NI·PZ·LZ   (her hat için ayrı, toplanır)
//   R1 = RA + RB + RC¹ + RM¹ + RU + RV + RW¹ + RZ¹   (¹ yalnız patlama riski olan yapılar ve iç sistem arızasının hayatı doğrudan
//        tehlikeye attığı hastaneler vb. — "special" bayrağı)
//   Kabul edilebilir risk RT(L1) = 10⁻⁵ 1/yıl (Tablo 4; proje girdisiyle değiştirilebilir). R1 ≤ RT değilse önlem seçimi (Şekil 2 akışı):
//   LPS sınıfı IV → I sırayla denenir (PB, eşleşen PEB; "special" ise koordineli SPD PSPD de aynı LPL); ilk sağlayan sınıf önerilir.

export const RT_DEFAULT = { L1: 1e-5, L2: 1e-3, L3: 1e-4 };
export const HOURS = 8760;
export const AM_DIST = 500; // m — AM bağıntısındaki uzaklık
export const LL_DEFAULT = 1000; // m — hat bölüm uzunluğu bilinmiyorsa

const opt = (key, label, v) => Object.freeze({ key, label, v });
/** Tablo A.1 — konum katsayısı CD / CDJ */
export const CD_OPTS = [opt('higher', 'Daha yüksek nesnelerle çevrili', 0.25), opt('same', 'Aynı ya da daha alçak nesnelerle çevrili', 0.5), opt('isolated', 'Yalnız (yakınında nesne yok)', 1), opt('hilltop', 'Tepe / yükselti üzerinde yalnız', 2)];
/** Tablo A.2 — tesis katsayısı CI */
export const CI_OPTS = [opt('aerial', 'Havai', 1), opt('buried', 'Yeraltı', 0.5), opt('meshed', 'Tamamı gözlü topraklama içinde yeraltı', 0.01)];
/** Tablo A.3 — hat tipi katsayısı CT */
export const CT_OPTS = [opt('lv', 'AG enerji, haberleşme ya da veri hattı', 1), opt('hv', 'OG/YG enerji hattı (OG/AG trafolu)', 0.2)];
/** Tablo A.4 — çevre katsayısı CE */
export const CE_OPTS = [opt('rural', 'Kırsal', 1), opt('suburban', 'Banliyö', 0.5), opt('urban', 'Kentsel', 0.1), opt('urban_tall', 'Kentsel, yüksek yapılar (> 20 m)', 0.01)];
/** Tablo B.1 — PTA (dokunma/adım koruma önlemi) */
export const PTA_OPTS = [opt('none', 'Önlem yok', 1), opt('notice', 'Uyarı levhaları', 0.1), opt('insul', 'Açıktaki kısmın elektriksel yalıtımı', 0.01), opt('equip', 'Etkin zemin eş potansiyellemesi', 0.01), opt('restrict', 'Fiziksel engel / yapı iskeleti iniş iletkeni', 0)];
/** Tablo B.2 — PB (YKS sınıfına göre fiziksel hasar olasılığı) */
export const PB_OPTS = [opt('none', 'YKS yok', 1), opt('IV', 'YKS sınıf IV', 0.2), opt('III', 'YKS sınıf III', 0.1), opt('II', 'YKS sınıf II', 0.05), opt('I', 'YKS sınıf I', 0.02),
  opt('I+', 'Sınıf I yakalama + sürekli metal iskelet iniş', 0.01), opt('metal', 'Metal çatı + tam metal iskelet (doğal bileşen)', 0.001)];
/** Tablo B.3 / B.7 — koordineli SPD (PSPD) ve eş potansiyel bağlama SPD'si (PEB), LPL'ye göre */
export const SPD_OPTS = [opt('none', 'SPD yok', 1), opt('III-IV', 'LPL III–IV', 0.05), opt('II', 'LPL II', 0.02), opt('I', 'LPL I', 0.01), opt('better5', 'LPL I\'den iyi (0,005)', 0.005), opt('better1', 'LPL I\'den iyi (0,001)', 0.001)];
/** Tablo B.5 — KS3 (iç kablolama) */
export const KS3_OPTS = [opt('loop50', 'Ekransız, döngü önlemi yok (≈ 50 m²)', 1), opt('loop10', 'Ekransız, büyük döngüden kaçınılmış (≈ 10 m²)', 0.2), opt('loop05', 'Ekransız, döngüden kaçınılmış (≈ 0,5 m²)', 0.01), opt('shield', 'Ekranlı / metal boru içinde', 0.0001)];
/** Tablo B.6 — PTU (hat girişinde dokunma koruma önlemi) */
export const PTU_OPTS = [opt('none', 'Önlem yok', 1), opt('notice', 'Uyarı levhaları', 0.1), opt('insul', 'Elektriksel yalıtım', 0.01), opt('restrict', 'Fiziksel engel', 0)];
/** Tablo B.4 — CLD / CLI (hat ekranı, topraklama, yalıtma) */
export const CLD_OPTS = [
  Object.freeze({ key: 'aerial_unsh', label: 'Havai, ekransız', cld: 1, cli: 1 }),
  Object.freeze({ key: 'buried_unsh', label: 'Yeraltı, ekransız', cld: 1, cli: 1 }),
  Object.freeze({ key: 'mgn', label: 'Çok noktadan topraklı nötrlü enerji hattı', cld: 1, cli: 0.2 }),
  Object.freeze({ key: 'buried_sh_nb', label: 'Yeraltı ekranlı, ekran donanım barasına bağlı değil', cld: 1, cli: 0.3 }),
  Object.freeze({ key: 'aerial_sh_nb', label: 'Havai ekranlı, ekran donanım barasına bağlı değil', cld: 1, cli: 0.1 }),
  Object.freeze({ key: 'buried_sh_b', label: 'Yeraltı ekranlı, ekran donanımla aynı baraya bağlı', cld: 1, cli: 0 }),
  Object.freeze({ key: 'aerial_sh_b', label: 'Havai ekranlı, ekran donanımla aynı baraya bağlı', cld: 1, cli: 0 }),
  Object.freeze({ key: 'lpc', label: 'Yıldırım koruyucu kablo / metal kanal / metal boru', cld: 0, cli: 0 }),
  Object.freeze({ key: 'isol', label: 'Yalıtma arabirimi (ayırıcı trafo, optik vb.)', cld: 0, cli: 0 }),
];
/** Tablo B.8 — PLD satırları (ekran direnci RS) ve UW sütunları [kV] */
export const UW_COLS = [1, 1.5, 2.5, 4, 6];
export const PLD_ROWS = [
  Object.freeze({ key: 'unsh', label: 'Ekransız ya da ekranı donanım barasına bağlı değil', p: [1, 1, 1, 1, 1] }),
  Object.freeze({ key: 'rs20', label: 'Ekranlı, bağlı, 5 < RS ≤ 20 Ω/km', p: [1, 1, 0.95, 0.9, 0.8] }),
  Object.freeze({ key: 'rs5', label: 'Ekranlı, bağlı, 1 < RS ≤ 5 Ω/km', p: [0.9, 0.8, 0.6, 0.3, 0.1] }),
  Object.freeze({ key: 'rs1', label: 'Ekranlı, bağlı, RS ≤ 1 Ω/km', p: [0.6, 0.4, 0.2, 0.04, 0.02] }),
];
/** Tablo B.9 (PLI) — hat türü × UW */
export const PLI_ROWS = { power: [1, 0.6, 0.3, 0.16, 0.1], telecom: [1, 0.5, 0.2, 0.08, 0.04] };
/** Tablo C.3 — rt (zemin / döşeme türü) */
export const RT_OPTS = [opt('agri', 'Toprak, beton (≤ 1 kΩ)', 1e-2), opt('marble', 'Mermer, seramik (1–10 kΩ)', 1e-3), opt('gravel', 'Çakıl, halı, moket (10–100 kΩ)', 1e-4), opt('asphalt', 'Asfalt, linolyum, ahşap (≥ 100 kΩ)', 1e-5)];
/** Tablo C.4 — rp (yangın önlemleri) */
export const RP_OPTS = [opt('none', 'Önlem yok', 1), opt('manual', 'Söndürücü, el ile söndürme, el ile alarm, hidrant, yangın bölmesi, kaçış yolu (biri)', 0.5), opt('auto', 'Otomatik söndürme ya da otomatik alarm (biri)', 0.2)];
/** Tablo C.5 — rf (yangın / patlama riski) */
export const RF_OPTS = [opt('ex0', 'Patlama: bölge 0, 20 ve katı patlayıcı', 1), opt('ex1', 'Patlama: bölge 1, 21', 0.1), opt('ex2', 'Patlama: bölge 2, 22', 0.001),
  opt('high', 'Yangın riski yüksek', 0.1), opt('ord', 'Yangın riski olağan', 0.01), opt('low', 'Yangın riski düşük', 0.001), opt('nil', 'Yangın riski yok', 0)];
/** Tablo C.6 — hz (özel tehlike) */
export const HZ_OPTS = [opt('none', 'Özel tehlike yok', 1), opt('lowpanic', 'Düşük panik (≤ 2 kat, ≤ 100 kişi)', 2), opt('avgpanic', 'Orta panik (100–1000 kişi)', 5), opt('evac', 'Tahliye güçlüğü (hareket edemeyen kişiler)', 5), opt('highpanic', 'Yüksek panik (> 1000 kişi)', 10)];
/** Tablo C.2 — tipik kayıp değerleri (L1) */
export const LT_DEFAULT = 1e-2;
export const LF_OPTS = [opt('ex', 'Patlama riski', 0.1), opt('hosp', 'Hastane, otel, okul, kamu binası', 0.1), opt('public', 'Eğlence yeri, ibadethane, müze', 0.05), opt('ind', 'Sanayi, ticari', 0.02), opt('other', 'Diğer', 0.01)];
export const LO_OPTS = [opt('none', 'İç sistem arızası hayatı tehlikeye atmaz', 0), opt('ex', 'Patlama riski', 0.1), opt('icu', 'Hastane yoğun bakım / ameliyathane', 0.01), opt('hosp', 'Hastanenin diğer bölümleri', 0.001)];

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
    zones: [{ name: 'Z1 iç mekân', nz: 4, tz: 8760, rt: 'agri', pta: 'none', ptu: 'none', rp: 'manual', rf: 'ord', hz: 'none', LT: LT_DEFAULT, LF: 'other', LO: 'none', spd: 'none', ks3: 'loop50', UW: 2.5, wm1: '', wm2: '' }],
    lines: [
      { name: 'Enerji hattı (AG)', type: 'power', LL: 1000, ci: 'aerial', ce: 'rural', ct: 'lv', cld: 'aerial_unsh', shield: 'unsh', UW: 2.5, peb: '', adj: null },
      { name: 'Haberleşme hattı', type: 'telecom', LL: 1000, ci: 'buried', ce: 'rural', ct: 'lv', cld: 'buried_unsh', shield: 'unsh', UW: 1.5, peb: '', adj: null },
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
  if (!(NG > 0)) errors.push('Yer yıldırım yoğunluğu NG > 0 olmalı [1/km²/yıl]');
  const s = (inp.structure && typeof inp.structure === 'object') ? inp.structure : {};
  const L = numv(s.L), W = numv(s.W), H = numv(s.H), Hp = numv(s.Hp);
  if (!(L > 0) || !(W > 0) || !(H > 0)) errors.push('Yapı boyutları L, W, H > 0 olmalı [m]');
  const CD = pick(CD_OPTS, s.cd, 'isolated');
  const isObj = (x) => x != null && typeof x === 'object'; // elle düzenlenmiş / bozuk .vcad: null öğeler atlanır
  const zones = Array.isArray(inp.zones) ? inp.zones.filter(isObj) : [];
  if (!zones.length) errors.push('En az bir bölge (zon) tanımlanmalı');
  const lines = Array.isArray(inp.lines) ? inp.lines.filter(isObj) : [];
  const nzSum = zones.reduce((a, z) => a + (numv(z.nz) || 0), 0);
  const nt = numv(inp.nt) > 0 ? numv(inp.nt) : nzSum;
  if (!(nt > 0)) errors.push('Yapıdaki toplam kişi sayısı nt > 0 olmalı');
  const RT = numv(inp.RT) > 0 ? numv(inp.RT) : RT_DEFAULT.L1;
  if (errors.length) return { ok: false, errors, warnings };

  const meas = isObj(inp.measures) ? inp.measures : {};
  const better = (a, b) => (Number.isFinite(b) ? Math.min(a, b) : a);
  const PB = better(pick(PB_OPTS, meas.lps, 'none'), over?.lps ? pick(PB_OPTS, over.lps) : NaN);
  const PEBs = better(pick(SPD_OPTS, meas.peb, 'none'), over?.peb ? pick(SPD_OPTS, over.peb) : NaN);

  const AD = collectionAreaD(L, W, H, Hp > 0 ? Hp : 0);
  const AM = collectionAreaM(L, W);
  const ND = NG * AD * CD * 1e-6, NM = NG * AM * 1e-6;
  const special = !!inp.special;

  // hatlar
  const L2 = lines.map((l, i) => {
    const LL = numv(l.LL) > 0 ? numv(l.LL) : LL_DEFAULT;
    if (!(numv(l.LL) > 0)) warnings.push(`${l.name || `Hat ${i + 1}`}: hat uzunluğu girilmedi, LL = ${LL_DEFAULT} m alındı`);
    const CI = pick(CI_OPTS, l.ci, 'aerial'), CE = pick(CE_OPTS, l.ce, 'rural'), CT = pick(CT_OPTS, l.ct, 'lv');
    const cl = cldOf(l.cld);
    const UW = numv(l.UW) > 0 ? numv(l.UW) : 1;
    if (!(numv(l.UW) > 0)) warnings.push(`${l.name || `Hat ${i + 1}`}: donanım dayanım gerilimi UW girilmedi, 1 kV alındı`);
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
    return { name: l.name || `Hat ${i + 1}`, type, LL, CI, CE, CT, CLD: cl.cld, CLI: cl.cli, UW, PLD, PLI, AL, AI, NL, NI, ADJ, NDJ, PEB };
  });

  const Z = zones.map((z, i) => {
    const nz = numv(z.nz) >= 0 ? numv(z.nz) : 0, tz = numv(z.tz) >= 0 ? Math.min(HOURS, numv(z.tz)) : HOURS;
    const share = (nz / nt) * (tz / HOURS);
    const rt = pick(RT_OPTS, z.rt, 'agri'), PTA = pick(PTA_OPTS, z.pta, 'none'), PTU = pick(PTU_OPTS, z.ptu, 'none');
    const rp = pick(RP_OPTS, z.rp, 'none'), rf = pick(RF_OPTS, z.rf, 'ord'), hz = pick(HZ_OPTS, z.hz, 'none');
    const LT = numv(z.LT) >= 0 ? numv(z.LT) : LT_DEFAULT, LF = pick(LF_OPTS, z.LF, 'other'), LO = pick(LO_OPTS, z.LO, 'none');
    const PSPD = better(pick(SPD_OPTS, z.spd, 'none'), over?.spd ? pick(SPD_OPTS, over.spd) : NaN);
    const KS3 = pick(KS3_OPTS, z.ks3, 'loop50');
    const UWi = numv(z.UW) > 0 ? numv(z.UW) : 1;
    const wm1 = numv(z.wm1), wm2 = numv(z.wm2);
    const KS1 = wm1 > 0 ? Math.min(1, 0.12 * wm1) : 1, KS2 = wm2 > 0 ? Math.min(1, 0.12 * wm2) : 1, KS4 = Math.min(1, 1 / UWi);
    const PMS = Math.min(1, (KS1 * KS2 * KS3 * KS4) ** 2);
    const LA = rt * LT * share, LU = LA, LB = rp * rf * hz * LF * share, LV = LB, LC = LO * share;
    const PA = PTA * PB;
    const PC = 1 - L2.reduce((p, l) => p * (1 - PSPD * l.CLD), 1);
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
  if (Math.abs(nzSum - nt) > 1e-9 && numv(inp.nt) > 0) warnings.push(`Bölgelerdeki kişi toplamı (${nzSum}) nt = ${nt} ile eşit değil`);
  if (!special && Z.some((z) => z.LO > 0)) warnings.push('LO > 0 girildi ama "patlama riski / hastane" seçilmedi: RC, RM, RW, RZ R1\'e katılmadı');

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
  if (!inp || typeof inp !== 'object') inp = {};
  const base = riskR1(inp);
  if (!base.ok) return { ok: false, errors: base.errors, base };
  const curCls = ['IV', 'III', 'II', 'I', 'I+', 'metal'].includes(inp.measures?.lps) ? inp.measures.lps : null;
  if (base.tolerable) {
    return { ok: true, base, required: !!curCls, cls: curCls, achieved: true, R1: base.R1, trials: [],
      text: curCls ? `Mevcut önlemlerle R1 ≤ RT (YKS ${curCls})` : 'Mevcut önlemlerle R1 ≤ RT — YKS gerekmez (risk açısından)' };
  }
  const trials = [];
  for (const cls of CLASS_ORDER) {
    const lvl = PEB_FOR_CLASS[cls];
    const r = riskR1(inp, { lps: cls, peb: lvl, spd: base.special ? lvl : null });
    trials.push({ cls, R1: r.R1, tolerable: r.tolerable, comp: r.comp });
    if (r.tolerable) {
      return { ok: true, base, required: true, cls, achieved: true, R1: r.R1, trials,
        text: `YKS sınıf ${cls} + LPL ${lvl} eş potansiyel bağlama SPD'si${base.special ? ' ve koordineli SPD' : ''} ile R1 = ${E(r.R1)} ≤ RT = ${E(base.RT)}` };
    }
  }
  const last = trials[trials.length - 1];
  return { ok: true, base, required: true, cls: 'I', achieved: false, R1: last.R1, trials,
    text: `YKS sınıf I + LPL I SPD ile bile R1 = ${E(last.R1)} > RT — ek önlemler gerekir (PTA/PTU, yangın önlemleri rp, ekranlama KS1–KS3, hat ekranı)` };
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
  if (plain) return `${(+m.toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d })}·10^${e}`;
  const sup = String(e).replace(/-/g, '⁻').replace(/\d/g, (c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[+c]);
  return `${(+m.toFixed(d)).toLocaleString('tr-TR', { maximumFractionDigits: d })}·10${sup}`;
}
