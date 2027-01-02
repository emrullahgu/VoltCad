// Güç kayıpları ve yıllık enerji kaybı — DOM içermez.
// Arayüz: src/ext/losses.js (KAYIPRAPOR) · kaynak seçimi / TOC / PEI: src/net/sources.js
// Testler: tests/losses.test.js · Belge: docs/features/losses.md
//
// Bu modül iletken (kablo, bara), anahtarlama cihazı ve trafo kayıplarının TEK yeridir. Pano ısıl hesabı
// (src/thermal.js) cihaz/iletken kayıp işlevlerini buradan alır (geriye uyum için yeniden dışa açar).
//
// Bağıntılar (standart metni gömülmez; yalnız bağıntı ve madde başvurusu):
//   R(θ)   = R20·[1 + α20·(θ − 20)]                  iletken direnci (ρ20, α20: IEC 60028 Cu, IEC 60889 Al)
//   θ(I)   = θa + (θmax − θa)·(I/Iz′)²                işletme sıcaklığı tahmini (kayıp ∝ I², ısıl direnç sabit kabulü)
//   Pkablo = Σ I²·R(θ)·L                              yüklü iletkenler (3F dengeli: 3; 1F: faz + nötr = 2)
//   Pcihaz = Σ Ppol·(I/In)²                           kutup başına anma kaybı Ppol (IEC 60898-1 üst sınır / üretici)
//   Ptrafo = P0 + Pk·(S/Sr)²                          boşta + yük kayıpları (IEC 60076-1 tanımları)
//   LLF    = k·LF + (1 − k)·LF²                       kayıp yük faktörü; k kullanıcı parametresi (yaygın aralık 0,15…0,3)
//   Eyük   = Ptepe·LLF·T ;  E0 = P0·Tenerji           yıllık enerji kaybı [kWh]
// LLF'nin yük profili ile doğrudan hesabı: LF = Σ(h·f)/T, LLF = Σ(h·f²)/T (f: tepe yüke oranla yük).

import { t, tOut, numLocale, getOutLang, tcOut } from './i18n.js';
import { rowDeviceText } from './selectivity.js';
import { csvRow, csvCellQ } from './csvout.js';
import { feederBuswayZ } from './sc60909.js';
import { rowKey } from './loadwords.js';
import { neutralS, parseCableText, lineLabel } from './cabletext.js';
import { insulationOf } from './ampacity.js';
import { alanDenetimi } from './karar.js';
import { matLacks } from './readmark.js';

// ---------------- İletken sabitleri ----------------
export const RHO20 = { Cu: 0.017241, Al: 0.028264 }; // Ω·mm²/m (IEC 60028 / IEC 60889 tavlı değerler)
export const ALPHA20 = { Cu: 0.00393, Al: 0.00403 }; // 1/K
/** Yalıtıma göre sürekli işletmede en yüksek iletken sıcaklığı [°C]: PVC / XLPE-EPR IEC 60364-5-52 Tablo 52.1;
 *  R60 (60 °C kauçuk kordon, H05RN/H07RN…) bu tabloda yoktur — IEC 60245 serisi / EN 50525-2-21 kablo standardı (kabul) */
export const THETA_MAX = { PVC: 70, XLPE: 90, R60: 60 };
export const HOURS_YEAR = 8760;

/** Standart ve madde başvuruları (metin değil, yalnız numara) */
export const REFS = {
  resistance: t('IEC 60028 (Cu) / IEC 60889 (Al): ρ20 ve α20; R(θ) = R20·[1 + α20(θ − 20)]'),
  insulation: t('IEC 60364-5-52:2009 Tablo 52.1 (PVC, XLPE/EPR: en yüksek iletken sıcaklığı); 60 °C kauçuk: IEC 60245 serisi / EN 50525-2-21 (Tablo 52.1 kapsamı dışında)'),
  mcbLoss: t('IEC 60898-1:2015 kutup başına en büyük güç kaybı tablosu (Tablo 15)'),
  trafo: t('IEC 60076-1:2011 md. 3.6 (boşta kayıp / yük kaybı tanımları)'),
  llf: t('Kayıp yük faktörü LLF = k·LF + (1 − k)·LF² (yaygın mühendislik yaklaşımı; k kullanıcı parametresi)'),
};

// ---------------- Yardımcılar ----------------
const num = (v, d = NaN) => (v === '' || v == null || isNaN(+v) ? d : +v);
const pos = (v) => { const x = num(v); return isFinite(x) && x > 0 ? x : null; };
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

// ---------------- Cihaz kayıpları (src/thermal.js'ten taşındı) ----------------
// Kutup başına anma kaybı [W] (In'de). ≤ 125 A: IEC 60898-1 kutup başına en büyük kayıp üst sınırları (güvenli taraf);
// > 125 A: tipik kompakt/açık tip şalter üretici değerleri (kabul — kendi cihaz verinizi girin).
export const POLE_LOSS = [
  [10, 3], [16, 3.5], [25, 4.5], [32, 6], [40, 7.5], [50, 9], [63, 13], [100, 15], [125, 20],
  [160, 22], [200, 25], [250, 30], [315, 35], [400, 42], [500, 52], [630, 62], [800, 75], [1000, 95], [1250, 115], [1600, 145],
  [2000, 180], [2500, 220], [3200, 270], [4000, 330],
];
export function poleLoss(In) {
  const r = POLE_LOSS.find(([lim]) => In <= lim + 1e-9);
  return r ? r[1] : POLE_LOSS[POLE_LOSS.length - 1][1];
}
export const poleLossSource = (In) => (In <= 125 ? t('IEC 60898-1 üst sınır') : t('tipik değer (kabul)'));

/** Anahtarlama cihazı kaybı: P = Σ Ppol·(Ik/In)² (her yüklü kutup için) */
export function breakerLoss({ In, currents, Ppole }) {
  if (!(In > 0)) return 0;
  const pp = Ppole ?? poleLoss(In);
  return currents.reduce((s, I) => s + pp * Math.pow((I || 0) / In, 2), 0);
}

/** İletken direnci [Ω/m]: R' = ρ20·(1 + α·(θ − 20))/S · kac */
export function conductorR(S, theta = 70, mat = 'Cu', kac = 1) {
  const m = RHO20[mat] ? mat : 'Cu';
  return (RHO20[m] * (1 + ALPHA20[m] * (theta - 20)) / S) * kac;
}
/** İletken kaybı [W]: Σ I²·R'·L */
export function conductorLoss({ currents, S, L, theta = 70, mat = 'Cu', kac = 1 }) {
  if (!(S > 0) || !(L > 0)) return 0;
  const R = conductorR(S, theta, mat, kac);
  return currents.reduce((s, I) => s + (I || 0) * (I || 0) * R * L, 0);
}

/** Dengesiz yükte nötr akımı (fazlar aynı güç katsayısında kabulü): |I1 + a·I2 + a²·I3| */
export function neutralCurrent(I1, I2, I3) {
  return Math.sqrt(Math.max(0, I1 * I1 + I2 * I2 + I3 * I3 - I1 * I2 - I2 * I3 - I3 * I1));
}

// ---------------- Sıcaklığa bağlı direnç ve işletme sıcaklığı ----------------
/** R(θ) = R20·[1 + α20·(θ − 20)] (herhangi bir R20 değeri için; mat: 'Cu' | 'Al') */
export function resistanceAt(R20, theta = 20, mat = 'Cu') {
  const m = ALPHA20[mat] ? mat : 'Cu';
  return R20 * (1 + ALPHA20[m] * (theta - 20));
}

/**
 * İletkenin işletme sıcaklığı tahmini: θ = θa + (θmax − θa)·(I/Iz′)².
 * Iz′ düzeltilmiş (gerçek ortam ve gruplama koşullarındaki) akım taşıma kapasitesidir: I = Iz′ iken θ = θmax.
 * Iz′ bilinmiyorsa θmax döner (güvenli taraf). Aşırı yükte θmax üzeri değer döner (en çok 250 °C).
 */
export function conductorTemp({ I, Iz, thetaAmb = 30, thetaMax = 70 }) {
  const ta = num(thetaAmb, 30), tm = num(thetaMax, 70);
  const iz = pos(Iz);
  if (!iz) return { theta: tm, assumed: true };
  const r = Math.max(0, num(I, 0)) / iz;
  return { theta: clamp(ta + (tm - ta) * r * r, Math.min(ta, tm), 250), assumed: false, ratio: r };
}

/**
 * Kablo kaybı (tepe yükte) [W].
 * @param {object} p {I: A (yüklü iletken akımı) | currents: A[], S: mm² (bir iletken), L: m, mat, theta: °C, nLoaded: yüklü iletken sayısı, nPar: paralel kablo}
 */
export function cableLoss(p) {
  const S = pos(p.S), L = pos(p.L);
  const nPar = Math.max(1, Math.round(num(p.nPar, 1)));
  const theta = num(p.theta, 70);
  if (!S || !L) return { P: 0, Rph: 0, theta };
  const currents = Array.isArray(p.currents) ? p.currents : Array(Math.max(1, Math.round(num(p.nLoaded, 3)))).fill(num(p.I, 0));
  const Rph = conductorR(S * nPar, theta, p.mat || 'Cu', pos(p.kac) ?? 1) * L; // Ω (paralel iletkenler birleşik)
  return { P: currents.reduce((s, I) => s + (I || 0) * (I || 0) * Rph, 0), Rph, theta, currents };
}

/**
 * Devre / besleme hattı kaybı [W]: kabloda cableLoss; bara kanalında (busway) tipin R′20'si — satırdaki eski kablo kesiti kullanılmaz.
 * Eşit dağılmış yükte akım hat boyunca doğrusal azalır: ∫I² = I²·L/3.
 */
function lineLoss(f, p) {
  const z = feederBuswayZ(f);
  if (!z && f.busway) return { P: 0, Rph: 0, theta: p.theta, currents: p.currents }; // tipi ya da boyu eksik kanal: eski kablonun kaybı yazılmaz
  if (!z) { const r = cableLoss(p), N = neutralS(f), I = p.currents.length > 3 && N < p.S ? p.currents[3] || 0 : 0; return I ? { ...r, P: r.P + I * I * r.Rph * (p.S / N - 1) } : r; } // küçük nötrün kaybı kendi kesitiyle
  const Rph = z.R * (1 + (ALPHA20[f.busway.mat] ?? ALPHA20.Al) * (num(p.theta, 70) - 20)) * (f.busway.dist === 'uniform' ? 1 / 3 : 1);
  return { P: p.currents.reduce((s, I) => s + (I || 0) * (I || 0) * Rph, 0), Rph, theta: p.theta, currents: p.currents };
}
const lineText = (f, nPar) => (f.busway ? lineLabel(f) : `${nPar > 1 && !(parseCableText(f.cable)?.n > 1) ? nPar + '×' : ''}${f.cable || ''}`);

/**
 * Bara kaybı [W]: Σ I²·R'(θ)·L, bara kesiti S = genişlik × kalınlık × faz başına bara sayısı.
 * @param {object} p {size: '40x10' | S: mm², n, L: m, IL: [I1,I2,I3], IN, theta, kac, mat}
 */
export function busbarLoss(p) {
  let S = pos(p.S);
  if (!S && p.size) { const [w, t] = String(p.size).split('x').map(Number); if (w > 0 && t > 0) S = w * t * Math.max(1, Math.round(num(p.n, 1))); }
  const L = pos(p.L);
  if (!S || !L) return { P: 0, S: S || 0 };
  const IL = Array.isArray(p.IL) ? p.IL : [num(p.I, 0), num(p.I, 0), num(p.I, 0)];
  const IN = p.IN != null ? num(p.IN, 0) : neutralCurrent(IL[0] || 0, IL[1] || 0, IL[2] || 0);
  const theta = num(p.theta, 65);
  return { P: conductorLoss({ currents: [...IL, IN], S, L, theta, mat: p.mat || 'Cu', kac: pos(p.kac) ?? 1 }), S, theta };
}

// ---------------- Trafo kayıpları ----------------
/**
 * Trafo kayıpları: P = P0 + Pk·(S/Sr)² (kW). Sr [kVA], P0/Pk [kW], S [kVA].
 * @returns {{beta, P0, Pload, P}}
 */
export function transformerLoss({ Sr, P0 = 0, Pk = 0, S = 0 }) {
  const sr = pos(Sr);
  const p0 = Math.max(0, num(P0, 0)), pk = Math.max(0, num(Pk, 0));
  const beta = sr ? Math.max(0, num(S, 0)) / sr : 0;
  const Pload = pk * beta * beta;
  return { beta, P0: p0, Pload, P: p0 + Pload };
}
/** Trafo verimi η(β) = β·Sr·cosφ / (β·Sr·cosφ + P0 + β²·Pk) */
export function transformerEfficiency({ Sr, P0 = 0, Pk = 0, beta = 1, cos = 1 }) {
  const out = beta * num(Sr, 0) * num(cos, 1);
  const loss = num(P0, 0) + beta * beta * num(Pk, 0);
  return out > 0 ? out / (out + loss) : 0;
}
/** En yüksek verim yük oranı: dη/dβ = 0 → β_opt = √(P0/Pk) */
export function optimalLoading({ P0, Pk }) {
  const p0 = num(P0, 0), pk = num(Pk, 0);
  return pk > 0 && p0 >= 0 ? Math.sqrt(p0 / pk) : null;
}

// ---------------- Yük ve kayıp yük faktörleri ----------------
/** LLF = k·LF + (1 − k)·LF² (k ∈ [0, 1], LF ∈ [0, 1]) */
export function lossLoadFactor(LF, k = 0.3) {
  const lf = clamp(num(LF, 1), 0, 1), kk = clamp(num(k, 0.3), 0, 1);
  return kk * lf + (1 - kk) * lf * lf;
}
/**
 * Yük profili → LF, LLF. profile: [{h: saat, f: tepe yüke oran (0…1)}]; toplam saat T'den azsa kalan saatlerde yük 0.
 * Normalize yalnız en büyük f > 1 iken yapılır (oranlar mutlak değer — ör. kW — girilmiş sayılır ve en büyüğe bölünür);
 * f ≤ 1 iken oranlar olduğu gibi kullanılır (tepe yüke hiç ulaşılmayan profil LF/LLF'yi şişirmez).
 */
export function profileFactors(profile, T = HOURS_YEAR) {
  const rows = (profile || []).map((r) => ({ h: Math.max(0, num(r.h, 0)), f: Math.max(0, num(r.f, 0)) })).filter((r) => r.h > 0);
  const H = rows.reduce((s, r) => s + r.h, 0);
  if (!rows.length || !(H > 0)) return { LF: 0, LLF: 0, hours: 0, T, ok: false };
  const fmaxRaw = Math.max(...rows.map((r) => r.f));
  const fmax = fmaxRaw > 1 ? fmaxRaw : 1;
  const TT = Math.max(T, H);
  const LF = rows.reduce((s, r) => s + r.h * (r.f / fmax), 0) / TT;
  const LLF = rows.reduce((s, r) => s + r.h * (r.f / fmax) ** 2, 0) / TT;
  return { LF, LLF, hours: H, T: TT, ok: true, fmax, normalized: fmaxRaw > 1 };
}
/** Durumdan yük faktörleri: mode 'k' (LF + k) ya da 'profile' */
export function loadFactors(st = {}) {
  const T = pos(st.hours) ?? HOURS_YEAR;
  if (st.mode === 'profile') {
    const r = profileFactors(st.profile, T);
    if (r.ok) return { mode: 'profile', LF: r.LF, LLF: r.LLF, T: r.T, k: null, normalized: r.normalized };
  }
  const LF = clamp(num(st.LF, 0.5), 0, 1), k = clamp(num(st.k, 0.3), 0, 1);
  return { mode: 'k', LF, LLF: lossLoadFactor(LF, k), T, k };
}
/** Yıllık enerji kaybı [kWh]: yüke bağlı kayıp Ptepe [W]·LLF·T + sabit kayıp P0 [W]·Tenerji */
export function annualEnergy({ Ppeak = 0, P0 = 0, LLF = 1, T = HOURS_YEAR, Tenergized = T }) {
  return (Math.max(0, num(Ppeak, 0)) * num(LLF, 1) * num(T, HOURS_YEAR) + Math.max(0, num(P0, 0)) * num(Tenergized, T)) / 1000;
}

// ---------------- Ağ (proje) kayıpları ----------------
export const DEFAULTS = {
  mode: 'k', LF: 0.5, k: 0.3, hours: HOURS_YEAR, profile: [{ h: 3000, f: 1 }, { h: 3000, f: 0.5 }, { h: 2760, f: 0.2 }],
  price: '', currency: 'TL', thetaMode: 'auto', theta: 70, rdf: 1, mainPoles: 3,
  includeTrafo: true, P0: '', trafoKs: 1, Tenergized: '',
  report: false, topN: 15,
  alternatives: [], toc: { years: 20, rate: 8, beta: '', price: '' },
  sel: { load: 'auto', loadKVA: '', diversity: 1, reserve: 20, maxLoading: 100, n: 1, redundant: false, criterion: 'technical' },
  gen: { loads: [], diversity: 1, maxLoading: 80, xd: 0.25, dip: 15, startCap: 2.5 },
  tiers: '',
};
/** Varsayılanlarla tamamlanmış durum (eksik anahtarlar eklenir; nesne yerinde güncellenir) */
export function fillDefaults(st) {
  for (const [k, v] of Object.entries(DEFAULTS)) {
    if (!(k in st) || st[k] == null) st[k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  for (const sub of ['toc', 'sel', 'gen']) {
    if (typeof st[sub] !== 'object' || Array.isArray(st[sub])) st[sub] = {};
    for (const [k, v] of Object.entries(DEFAULTS[sub])) if (!(k in st[sub])) st[sub][k] = v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v;
  }
  if (!Array.isArray(st.alternatives)) st.alternatives = [];
  if (!Array.isArray(st.profile)) st.profile = JSON.parse(JSON.stringify(DEFAULTS.profile));
  if (!Array.isArray(st.gen.loads)) st.gen.loads = [];
  return st;
}

/** Devre satırının yalıtımı (kablo adından; ampacity.js ile aynı kural) */
export function insulationOfRow(row) {
  return row.ins || insulationOf(row.cable);
}

/** Panonun ortam sıcaklığı (gömülü döşemede toprak sıcaklığı) */
function ambientOf(pn, row = null) {
  const m = String(row?.method || pn.method || 'C');
  return /^D/i.test(m) ? num(pn.groundTemp, 20) : num(pn.ambient, 30);
}

/**
 * Proje kayıpları (tepe yükte) ve yıllık enerji kaybı.
 * Yük akımı: varsayılan olarak panel.js devre Ib'si (satır I) × RDF; pano beslemesinde faz yükleri × ks.
 * Tali pano besleme (sanal) satırlarına RDF uygulanmaz: bu satırlar zaten alt panonun talep gücünü (Pt = Pk·ks)
 * taşır; kök besleme ile aynı tabanda kalırlar (çift indirgeme olmaz).
 * Yük akışı (Dalga 2c-5) yazıldığında opts.currentOf ile akımlar değiştirilir (bkz. src/ext/losses.js
 * registerLossLoadSource kancası).
 *
 * @param {object[]} list proje panoları (panel.js)
 * @param {Map} resMap computeProject sonucu (pano adı → sonuç)
 * @param {object} st kayıp durumu (fillDefaults)
 * @param {object} opts {source: {Sr, Pk, P0, Ur}, currentOf(kind, pn, row) → number | number[] | null,
 *   busbars: {[pano]: {S|size, n, L, kac, theta}}, transformerKVA: number (yük akışından trafo yükü; 0 yüksüz trafo, null / verilmemiş: Ib toplamı),
 *   transformers: [{name, S: kVA, Sr, Pk, P0, backup}] (yük akışından, proje trafosu dışındakiler)}
 */
export function networkLosses(list, resMap, st = {}, opts = {}) {
  fillDefaults(st);
  const lf = loadFactors(st);
  const rdf = num(st.rdf, 1) > 0 ? num(st.rdf, 1) : 1;
  const thetaFixed = num(st.theta, 70);
  const auto = st.thetaMode !== 'fixed';
  const price = num(st.price, NaN);
  const byName = new Map(list.map((p) => [p.name, p]));
  const items = [], circuits = [], panels = [], warnings = [];
  let lfSrc = 'Ib';
  // aralık dışı yük faktörü sessizce kırpılmaz (ör. %60 yerine 60 yazılmış)
  if (lf.mode === 'k') for (const [k, v] of [['LF', lf.LF], ['k', lf.k]]) {
    if (st[k] !== '' && st[k] != null && num(st[k]) !== v) warnings.push(t('Yük faktörü {k} = {girilen} 0…1 aralığında değil — {v} ile hesaplandı', { k, girilen: String(st[k]), v: fmtU(v, 2) }));
  }
  const varsay = (alan, v) => { for (const m of alanDenetimi([alan])) warnings.push(t('{ileti} — {v} ile hesaplandı', { ileti: m, v })); };
  if (lf.mode === 'k') for (const [k, v] of [['LF', lf.LF], ['k', lf.k]]) if (st[k] === '') varsay(['', k, 0, 1], fmtU(v, 2));
  varsay([st.hours, t('Yıllık işletme süresi T [h]'), 0, 8784, { acik: true }], fmtU(lf.T, 0));
  varsay([st.rdf, t('Devre yükleme katsayısı (RDF)'), 0, 1, { acik: true }], fmtU(rdf, 2));
  if (!auto) varsay([st.theta, 'θ [°C]', -60, 250], fmtU(thetaFixed, 0));
  varsay([st.price, t('Enerji birim fiyatı [/kWh]'), 0, 1e6, { bos: true }], fmtU(price, 3));
  if (st.mode === 'profile' && lf.mode !== 'profile') warnings.push(t('Yük profilinde geçerli satır yok — LF = {LF}, k = {k} ile hesaplandı', { LF: fmtU(lf.LF, 2), k: fmtU(lf.k, 2) }));
  const cur = (kind, pn, row) => {
    if (typeof opts.currentOf !== 'function') return null;
    try { const v = opts.currentOf(kind, pn, row); if (v != null) lfSrc = 'loadflow'; return v; } catch { return null; }
  };
  const energy = (P) => annualEnergy({ Ppeak: P, LLF: lf.LLF, T: lf.T });
  const push = (it) => { it.E = energy(it.P); it.cost = isFinite(price) ? it.E * price : null; items.push(it); return it; };
  const tempFor = (pn, row, I, Iz) => {
    if (!auto) return { theta: thetaFixed, assumed: false };
    const ins = insulationOfRow(row);
    return conductorTemp({ I, Iz, thetaAmb: ambientOf(pn, row), thetaMax: THETA_MAX[ins] ?? 70 });
  };
  let assumedTheta = 0;
  const noMat = []; // iletken cinsi çizimden okunamayan hatlar (CIZIMDENPANO)

  for (const pn of list) {
    const res = resMap?.get?.(pn.name);
    if (!res) continue;
    const pTot = { name: pn.name, cable: 0, device: 0, feeder: 0, main: 0, bus: 0, total: 0, Pload: 0 };
    for (const row of res.rows || []) {
      const three = row.phase === '3F';
      const ov = cur('circuit', pn, row);
      const rf = row.virtual ? 1 : rdf; // tali pano beslemesi: alt panonun talep akımı (ks dahil), RDF yok
      const Ib = Array.isArray(ov) ? Math.max(...ov) : ov != null ? +ov : (+row.I || 0) * rf;
      // tali pano beslemesi: tek fazlı yüklerin gerçek faz dağılımı ve nötr akımı (panel.js row.phS)
      const IL3 = ov == null && row.phS ? ['L1', 'L2', 'L3'].map((k) => 3 * Ib * (row.phS[k] || 0)) : null;
      const currents = Array.isArray(ov) ? ov : IL3 ? [...IL3, neutralCurrent(...IL3)] : three ? [Ib, Ib, Ib] : [Ib, Ib];
      const child = row.virtual ? byName.get(String(row.no).slice(1)) : null;
      const nPar = child ? Math.max(1, Math.round(+child.feeder?.n || 1)) : Math.max(1, Math.round(+row.n || 1));
      const Iz = +row.IzC > 0 ? +row.IzC : null;
      const t = tempFor(pn, row, IL3 ? Math.max(...IL3) : Ib, Iz);
      if (t.assumed) assumedTheta++;
      const cab = lineLoss(row, { currents, S: +row.S || 0, L: +row.L || 0, mat: row.mat || 'Cu', theta: t.theta, nPar });
      const no = rowKey(row);
      const label = row.virtual ? tOut('{panel} → {child} besleme', { panel: pn.name, child: no.slice(1) }) : `${pn.name} / ${no} ${row.desc || ''}`.trim();
      const key = `c:${pn.name}:${no}`;
      let Pc = 0, Pd = 0;
      if (cab.P > 0) {
        if (matLacks(child ? child.feeder : row)) noMat.push(`${pn.name}/${no}`);
        push({ key: key + ':k', panel: pn.name, kind: 'cable', label: tOut('{label} — kablo {cable} {L} m', { label, cable: lineText(row, nPar), L: row.L }), I: Ib, S: feederBuswayZ(row) ? '' : +row.S, L: +row.L, nPar, theta: t.theta, thetaAssumed: t.assumed, R: cab.Rph, P: cab.P });
        Pc = cab.P;
      }
      const In = +row.InUsed || 0;
      if (In > 0) {
        const poles = three ? 3 : row.rcd ? 2 : 1;
        const devCur = Array.isArray(ov) ? ov.slice(0, poles) : IL3 ? IL3.slice(0, poles) : Array(poles).fill(Ib);
        Pd = breakerLoss({ In, currents: devCur });
        push({ key: key + ':d', panel: pn.name, kind: 'device', label: `${label} — ${rowDeviceText(row)} ${poles}K`, I: Ib, In, poles, Ppole: poleLoss(In), P: Pd });
      }
      const Pel = (+row.Pel || +row.P || 0) * 1000 * (ov != null ? 1 : rf);
      const P = Pc + Pd;
      circuits.push({ key, panel: pn.name, no, desc: row.desc || '', virtual: !!row.virtual, I: Ib, Pload: Pel, Pcable: Pc, Pdev: Pd, P, pct: Pel > 0 ? (P / Pel) * 100 : null, theta: t.theta, E: energy(P), cost: isFinite(price) ? energy(P) * price : null });
      pTot.cable += Pc; pTot.device += Pd;
    }
    // pano girişi: faz akımları (kurulu faz yükleri × ks, faz gerilimi); yük akışı varsa onunla
    const ks = res?.demand ? res.demand.k : num(pn.ks, 1) > 0 ? num(pn.ks, 1) : 1; // talep profili (src/demand.js) varsa etkin katsayı
    const cosP = num(res.cos, 1) > 0 ? num(res.cos, 1) : 1;
    const U1 = num(pn.U1, 230) || 230;
    const ovF = cur('feeder', pn, null);
    let IL = Array.isArray(ovF) ? ovF.slice(0, 3) : ['L1', 'L2', 'L3'].map((k) => (res.phS && res.Sk > 0 ? ((+res.phS[k] || 0) * ((+res.Pt || 0) / cosP / res.Sk) * 1000) / U1 : ((+res.phases?.[k] || 0) * ks * 1000) / (U1 * cosP))); // panel.js Imax ile aynı: fazın kendi kVA'sı
    if (!Array.isArray(ovF) && ovF != null) IL = [+ovF, +ovF, +ovF];
    const IN = Array.isArray(ovF) && ovF.length > 3 ? +ovF[3] : neutralCurrent(IL[0], IL[1], IL[2]);
    const Imax = Math.max(...IL);
    pTot.Pload = (+res.Pt || 0) * 1000;
    const isRoot = !pn.parent || !byName.has(pn.parent);
    if (isRoot) {
      const f = pn.feeder || {};
      const nPar = Math.max(1, Math.round(+f.n || 1));
      const Iz = +res.feedAmp?.IzC > 0 ? +res.feedAmp.IzC : null;
      const t = tempFor(pn, { cable: f.cable, method: f.method || pn.method }, Imax, Iz);
      if (t.assumed) assumedTheta++;
      const cab = lineLoss(f, { currents: [...IL, IN], S: +f.S || 0, L: +f.L || 0, mat: f.mat || 'Cu', theta: t.theta, nPar });
      if (cab.P > 0) {
        if (matLacks(f)) noMat.push(pn.name);
        push({ key: `f:${pn.name}`, panel: pn.name, kind: 'feeder', label: tOut('{panel} besleme kablosu {cable} {L} m (kaynaktan)', { panel: pn.name, cable: lineText(f, nPar), L: f.L }), I: Imax, S: feederBuswayZ(f) ? '' : +f.S, L: +f.L, nPar, theta: t.theta, thetaAssumed: t.assumed, R: cab.Rph, P: cab.P });
        pTot.feeder = cab.P;
      }
    }
    const main = +res.main || 0;
    if (main > 0) {
      const mp = num(st.mainPoles, 3) === 4 ? 4 : 3;
      const P = breakerLoss({ In: main, currents: mp === 4 ? [...IL, IN] : IL });
      push({ key: `m:${pn.name}`, panel: pn.name, kind: 'main', label: tOut('{panel} ana şalter {In} A {poles}K', { panel: pn.name, In: main, poles: mp }), I: Imax, In: main, poles: mp, Ppole: poleLoss(main), P });
      pTot.main = P;
    }
    const bus = opts.busbars?.[pn.name];
    if (bus) {
      const b = busbarLoss({ ...bus, IL, IN });
      if (b.P > 0) { push({ key: `b:${pn.name}`, panel: pn.name, kind: 'bus', label: tOut('{panel} ana bara {size} {L} m', { panel: pn.name, size: bus.size || fmt(b.S, 0) + ' mm²', L: fmt(bus.L, 2) }), I: Imax, S: b.S, L: +bus.L, theta: b.theta, P: b.P }); pTot.bus = b.P; }
    }
    pTot.total = pTot.cable + pTot.device + pTot.feeder + pTot.main + pTot.bus;
    pTot.pct = pTot.Pload > 0 ? (pTot.total / pTot.Pload) * 100 : null;
    panels.push(pTot);
  }
  if (noMat.length) warnings.push(t('İletken cinsi (Cu / Al) çizimden okunamayan ve girilmeyen hatlar bakır sayıldı, alüminyumsa kayıp daha büyüktür: {list}', { list: noMat.join(', ') }));
  if (assumedTheta) warnings.push(t('{n} iletkende Iz′ bilinmediği için işletme sıcaklığı θmax alındı (güvenli taraf)', { n: assumedTheta }));

  // ---- trafo ----
  let trafo = null;
  const src = opts.source || {};
  const roots = list.filter((p) => !p.parent || !byName.has(p.parent));
  const Sload = roots.reduce((s, p) => { const r = resMap?.get?.(p.name); return s + (r ? (+r.Pt || 0) / Math.max(0.05, +r.cos || 1) : 0); }, 0);
  const kT = num(st.trafoKs, 1) > 0 ? num(st.trafoKs, 1) : 1;
  if (st.includeTrafo !== false && pos(src.Sr)) {
    const lfS = opts.transformerKVA != null && num(opts.transformerKVA, NaN) >= 0 ? +opts.transformerKVA : null; // 0: yük akışında trafo yüksüz (ör. jeneratör modu), "yok" değil
    const S = lfS ?? Sload * kT;
    const P0 = pos(st.P0) ?? pos(src.P0) ?? 0;
    varsay([st.P0, t('Boşta kayıp P0 [kW]'), 0, 1e4, { bos: true }], fmtU(P0, 3));
    varsay([st.trafoKs, t('Trafo yükü eşzamanlılık katsayısı'), 0, 1, { acik: true }], fmtU(kT, 2));
    const Pk = pos(src.Pk) ?? 0;
    const tl = transformerLoss({ Sr: +src.Sr, P0, Pk, S });
    const Ten = pos(st.Tenergized) ?? lf.T;
    varsay([st.Tenergized, t('Enerjili süre [h/yıl]'), 0, 8784, { acik: true, bos: true }], fmtU(Ten, 0));
    const E0 = (tl.P0 * 1000 * Ten) / 1000, Ek = energy(tl.Pload * 1000);
    trafo = { Sr: +src.Sr, P0: tl.P0, Pk, S, beta: tl.beta, Pload: tl.Pload, P: tl.P, E0, Ek, E: E0 + Ek, Ten,
      eta: transformerEfficiency({ Sr: +src.Sr, P0: tl.P0, Pk, beta: tl.beta, cos: Sload > 0 ? roots.reduce((s, p) => s + (+resMap.get(p.name)?.Pt || 0), 0) / Sload : 1 }),
      betaOpt: optimalLoading({ P0: tl.P0, Pk }), cost: isFinite(price) ? (E0 + Ek) * price : null, src: lfS != null ? 'loadflow' : 'Ib' };
    if (!(P0 > 0)) warnings.push(t('Trafo boşta kaybı P0 girilmedi — yalnız yük kayıpları hesaplandı'));
    if (!(Pk > 0)) warnings.push(t('Trafo yük kaybı Pk (kaynak tanımı) girilmedi'));
    // ağ modelindeki öbür trafolar: her biri kendi yüküyle P0 + Pk·(S/Sr)²
    const full = (x) => !!(pos(x.Sr) && pos(x.P0) && pos(x.Pk) && num(x.S, NaN) >= 0); // eksik etiketle kayıp 0 sayılmaz: aşağıdaki "ek kaynak" uyarısında kalır
    for (const x of opts.transformers || []) if (!full(x)) warnings.push(t('{name}: trafo kaybı hesaplanamadı, AGMODELI kaynağında {list} girilmedi', { name: x.name, list: ['Sr', 'P0', 'Pk'].filter((k) => !pos(x[k])).join(', ') }));
    trafo.others = (opts.transformers || []).filter(full).map((x) => {
      const l = transformerLoss({ Sr: +x.Sr, P0: +x.P0, Pk: +x.Pk, S: +x.S }), e0 = l.P0 * Ten, ek = energy(l.Pload * 1000);
      if (l.beta > 1 + 1e-9) warnings.push(t('{name}: trafo yüklenmesi β = %{pct} > %100', { name: x.name, pct: fmtU(l.beta * 100, 0) }));
      return { name: x.name, Sr: +x.Sr, S: +x.S, beta: l.beta, P0: l.P0, Pload: l.Pload, P: l.P, E: e0 + ek, cost: isFinite(price) ? (e0 + ek) * price : null };
    });
    opts = { ...opts, extraSources: (opts.extraSources || 0) - (opts.transformers || []).filter((x) => full(x) && !x.backup).length };
    if (opts.extraSources > 0) warnings.push(t('Ağ modelinde {n} ek kaynak var: trafo kaybı yalnız proje trafosunu içerir, öbür kaynakların payı ve kayıpları toplamda yoktur', { n: opts.extraSources }));
    if (tl.beta > 1 + 1e-9) warnings.push(t('Trafo yüklenmesi β = %{pct} > %100', { pct: fmtU(tl.beta * 100, 0) }));
  }

  const lineW = items.reduce((s, i) => s + i.P, 0);
  const trafoP = trafo ? trafo.P + trafo.others.reduce((s, x) => s + x.P, 0) : 0, trafoE = trafo ? trafo.E + trafo.others.reduce((s, x) => s + x.E, 0) : 0; // kW, kWh
  const totalW = lineW + trafoP * 1000;
  const Pdemand = roots.reduce((s, p) => s + (+resMap?.get?.(p.name)?.Pt || 0), 0) * 1000;
  const Eline = items.reduce((s, i) => s + i.E, 0);
  const E = Eline + trafoE;
  circuits.sort((a, b) => b.P - a.P);
  const byKind = {};
  for (const i of items) byKind[i.kind] = (byKind[i.kind] || 0) + i.P;
  if (trafo) byKind.trafo = trafoP * 1000;
  return {
    items, circuits, panels, trafo, byKind, lf, rdf, price: isFinite(price) ? price : null, currency: st.currency || 'TL',
    lineW, totalW, Pdemand, pct: Pdemand > 0 ? (totalW / Pdemand) * 100 : null, Eline, E, cost: isFinite(price) ? E * price : null,
    Sload, currentSrc: lfSrc, warnings, thetaMode: auto ? 'auto' : 'fixed',
  };
}

function fmt(v, d = 2) { return v == null || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }); }
function fmtU(v, d = 2) { return v == null || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }); }

/** Kayıp listesi CSV (Excel, ';' ayraçlı, UTF-8 BOM) */
export function lossCsv(r) {
  const fmt = (v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d, useGrouping: false })); // CSV: binliksiz
  const head = [tcOut('kayıt', 'Anahtar'), tOut('Pano'), tOut('Tür'), tOut('Kalem'), 'I (A)', 'In (A)', 'S (mm²)', 'L (m)', 'θ (°C)', tOut('P tepe (W)'), tOut('E (kWh/yıl)'), tOut('Maliyet ({currency}/yıl)', { currency: r.currency })];
  const KIND = { cable: tOut('kablo'), device: tOut('cihaz'), feeder: tOut('besleme'), main: tOut('ana şalter'), bus: tOut('bara') };
  const rows = r.items.map((i) => [i.key, i.panel, KIND[i.kind] || i.kind, i.label, fmt(i.I, 2), i.In ?? '', i.S ?? '', i.L ?? '', i.theta != null ? fmt(i.theta, 1) : '', fmt(i.P, 2), fmt(i.E, 1), i.cost == null ? '' : fmt(i.cost, 2)]);
  if (r.trafo) rows.push(['trafo', '', tOut('trafo'), tOut('Trafo {sr} kVA, β = %{pct}', { sr: fmt(r.trafo.Sr, 0), pct: fmt(r.trafo.beta * 100, 1) }), '', '', '', '', '', fmt(r.trafo.P * 1000, 1), fmt(r.trafo.E, 1), r.trafo.cost == null ? '' : fmt(r.trafo.cost, 2)]);
  for (const x of r.trafo?.others || []) rows.push(['trafo', '', tOut('trafo'), `${x.name}: ${tOut('Trafo {sr} kVA, β = %{pct}', { sr: fmt(x.Sr, 0), pct: fmt(x.beta * 100, 1) })}`, '', '', '', '', '', fmt(x.P * 1000, 1), fmt(x.E, 1), x.cost == null ? '' : fmt(x.cost, 2)]);
  rows.push([], ['', '', '', tOut('Toplam'), '', '', '', '', '', fmt(r.totalW, 1), fmt(r.E, 1), r.cost == null ? '' : fmt(r.cost, 2)]);
  rows.push(['', '', '', tOut('LF = {lf}, LLF = {llf}{k}, T = {T} h; akım kaynağı: {src}', { lf: fmt(r.lf.LF, 3), llf: fmt(r.lf.LLF, 3), k: r.lf.k != null ? ` (k = ${fmt(r.lf.k, 2)})` : ' ' + tOut('(yük profili)'), T: fmt(r.lf.T, 0), src: r.currentSrc === 'loadflow' ? tOut('yük akışı') : tOut('devre Ib') })]);
  return '﻿' + [head, ...rows].map((x) => csvRow(x, csvCellQ)).join('\r\n');
}
