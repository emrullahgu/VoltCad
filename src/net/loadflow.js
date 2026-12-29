// Yük akışı (Dalga 2c-5): faz bazında, karmaşık, dengesiz; radyal ve zayıf gözlü AG ağları — saf mantık, DOM yok.
// Model: src/net/model.js (Katman 1) · işletme modu topolojisi: src/net/opmodes.js · karmaşık yardımcılar: src/net/cmatrix.js
// Arayüz: src/ext/loadflow.js (YUKAKISI) · Belge: docs/features/loadflow.md · Testler: tests/loadflow*.test.js
//
// Yöntem: geri / ileri süpürme (backward / forward sweep) — her iletken (L1, L2, L3, N) ayrı karmaşık akım ve gerilim taşır.
//   Geri süpürme:  dal akımı = alt ağaçtaki yük akımlarının (fazör) toplamı; bara eşzamanlılık katsayısı ks, baranın
//                  GİRİŞ dalına uygulanır (panel.js ile aynı tasarım kabulü: devreler tam yükte, pano girişi Pk·ks).
//   İleri süpürme: V_çocuk = V_üst − Z·I (faz iletkenleri), Vn_çocuk = Vn_üst − Zn·In (nötr). Kaynakta V = E − Zs·I, Vn = 0
//                  (yıldız noktası topraklı). Yük gerilimi = V_faz − V_nötr (1F) ya da V_faz − V_faz (3F, üçgen eşdeğeri).
//   Gözler / paralel kaynaklar: ağaç dışındaki kapalı dallar kırılma noktası olarak açılır; dal akımı J iki uca eşit ve ters
//                  enjeksiyon olarak verilir ve J ← J + Zbp⁻¹·(Va − Vb − Zdal·J) ile güncellenir (kırılma noktası empedans
//                  matrisi Zbp: iki ucun ortak olmayan yol empedanslarının toplamı; ideal kaynak EMK'ları ortak referans).
//                  Yöntem literatürde "compensation-based" süpürme olarak bilinir (Shirmohammadi vd., 1988); kod sıfırdan yazıldı.
//
// Bağıntılar (madde numaraları; standart metni kopyalanmadı):
//   R(θ) = R20·[1 + α20·(θ − 20)]       R20: IEC 60228 Tablo 1/2 en büyük DC direnç (sınıf 1/2, Cu/Al) ya da katalog R20_ohm_km;
//                                       α20: IEC 60028 (Cu 0,00393 1/K) / IEC 60889 (Al 0,00403 1/K)
//   X = x′·L                            x′ katalog X_ohm_km ya da pano x alanı (Ω/km; varsayılan 0,08)
//   Trafo:  ZT = uk·Ur²/Sr, RT = Pk·Ur²/Sr², XT = √(ZT² − RT²)          (IEC 60076-1 3.7.1 / 3.6: kısa devre empedansı, yük kaybı)
//   Şebeke: ZQ = Un²/S"kQ (c = 1; yük akışında gerilim çarpanı uygulanmaz), XQ = ZQ/√(1 + (R/X)²)
//   Yük:    sabit güç  I = conj(S/U);  sabit akım  |I| = |S|/Un, ∠I = ∠U − φ;  sabit empedans  I = U·conj(S)/Un²   (ZIP modeli)
//   ΔU (fazör): ΔU% = 100·(|U_ref| − |U|) / U0  (U0: anma faz-nötr gerilimi) — her faz ayrı
//   ΔU (yaklaşık, calc.js ile aynı biçim): 3F √3·I·(R cosφ + X sinφ), 1F 2·I·(R cosφ + X sinφ) — karşılaştırma için
//   Kompanzasyon: Qc = P·(tanφ1 − tanφ2) (src/compensation.js requiredQc); kondansatör sabit empedans (Q ∝ U²), üçgen bağlı
//   Gerilim dengesizliği: VUF = |V2|/|V1| (simetrili bileşenler)
import { affectedNodes, buswayXUnknown, cableUnknown, connectedNodes } from './eksikboy.js';
import * as X from './cmatrix.js';
import { topology, followsGrid, branchClosed, NORMAL_MODE, modesOf, couplingGaps } from './opmodes.js';
import { resolveBus, buildNetModel } from './model.js';
import { powerMismatchText } from '../netgraph.js';
import { electricalP, isSpare, kindOf, rowLimits } from '../panel.js';
import { rowKey, findRow } from '../loadwords.js';
import { phaseDemand, worstPhase } from '../rules/panel-level.js';
import { cosGiven } from '../verdict.js';
import { requiredQc, stepPlan, resonance, tanOf } from '../compensation.js';
import { RHO20, ALPHA20 } from '../losses.js';
import { neutralS } from '../cabletext.js';
import { buswayImpedance } from './busway.js'; // d3b/busbar

const { C } = X;
import { t, tOut, numLocale, localeNum, getOutLang, decimalSep, tcOut } from '../i18n.js';
import { csvRow, csvValue } from '../csvout.js';
import { toOut } from '../i18nout.js';
const SQ3 = Math.sqrt(3);
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v) => { const x = num(v); return x != null && x > 0 ? x : null; };
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));

export const LF_VERSION = 1;
export const PHASES = ['L1', 'L2', 'L3'];
export const LOAD_MODELS = { P: t('Sabit güç (P, Q)'), I: t('Sabit akım'), Z: t('Sabit empedans') };
export const VD_REFS = {
  lv: t('Kaynak AG uçları (trafo sekonderi / şebeke bağlantı noktası)'),
  mv: t('Kaynak boşta gerilimi (OG tarafına göre; trafo iç düşümü dahil)'),
  nominal: t('Anma gerilimi (Un)'),
};
/** Standart / kaynak başvuruları (yalnız numara ve ad) */
export const REFS = {
  r20: t('IEC 60228:2004 Tablo 1–2 (sınıf 1/2 iletkenler, 20 °C en büyük DC direnç)'),
  alpha: t('IEC 60028 (tavlı Cu) / IEC 60889 (Al): ρ20 ve α20'),
  trafo: t('IEC 60076-1:2011 3.6 (yük kaybı) ve 3.7.1 (kısa devre empedansı)'),
  vuf: t('Gerilim dengesizliği |V2|/|V1|: IEC 61000-4-30 tanımı; EN 50160 AG sınırı (10 dk ortalama, %2) bilgi amaçlı'),
  comp: 'Qc = P·(tanφ1 − tanφ2) — src/compensation.js; rezonans h ≈ √(Sk/Qc)',
  method: t('Geri/ileri süpürme + kırılma noktası (compensation-based) yöntemi; Shirmohammadi vd. 1988 (yöntem, kod değil)'),
};
/** IEC 60228 sınıf 1/2 iletkenler, 20 °C en büyük DC direnç [Ω/km] (Cu düz / Al). Jenerik katalogla (data/catalog/generic/kablo.json) aynı değerler. */
export const IEC60228_R20 = {
  Cu: { 1.5: 12.1, 2.5: 7.41, 4: 4.61, 6: 3.08, 10: 1.83, 16: 1.15, 25: 0.727, 35: 0.524, 50: 0.387, 70: 0.268, 95: 0.193, 120: 0.153, 150: 0.124, 185: 0.0991, 240: 0.0754, 300: 0.0601, 400: 0.047, 500: 0.0366, 630: 0.0283 },
  Al: { 16: 1.91, 25: 1.2, 35: 0.868, 50: 0.641, 70: 0.443, 95: 0.32, 120: 0.253, 150: 0.206, 185: 0.164, 240: 0.125, 300: 0.1, 400: 0.0778, 500: 0.0605, 630: 0.0469 },
};
export const X_DEFAULT = 0.08; // Ω/km — pano x alanı yoksa (panel.js newPanel ile aynı)
const Z_FLOOR = 1e-9; // Ω — sıfır empedanslı göz dalı (kuplaj) için sayısal taban

/** Varsayılan ayarlar (değiştirilebilir; standart değeri değildir) */
export const LF_DEFAULTS = Object.freeze({
  version: LF_VERSION,
  mode: null, // işletme modu kimliği (null: ağ modelinin etkin modu)
  thetaVd: 55, // °C — ΔU / yük akışı için iletken sıcaklığı (araştırma belgesi S4 varsayılanı)
  thetaCut: 80, // °C — kesme koşulu için (2c-8 boyutlandırmaya bilgi: dal R değerleri bu sıcaklıkta da verilir)
  rMode: 'iec60228', // 'iec60228' | 'rho' (ρ20/S)
  vdRef: 'lv',
  model: 'P', // varsayılan yük modeli
  models: {}, // devre türüne göre: {aydinlatma: 'Z', motor: 'P', …}
  diversity: true, // pano ks katsayılarını bara girişine uygula
  Uop: 100, // % — kaynak işletme gerilimi (şebeke / OG tarafı)
  tap: 0, // % — trafo kademe (+: AG boşta gerilimi yükselir)
  sources: {}, // {kaynakId: {Uop, tap}}
  Umin: 90, Umax: 110, // % — bara gerilim bandı uyarısı
  maxIt: 60, tol: 1e-7,
  comp: [], // [{bus, mode: 'auto'|'fixed', cos2, Qc, Qinst, steps, pattern, round, on}]
  losses: true, // KAYIPRAPOR akımları yük akışından
  report: true, // elektrik hesap raporuna bölüm
});

/** Ayarları doğrular / tamamlar (girdi değişmez) */
export function normalizeLfSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const D = LF_DEFAULTS;
  const r = {
    version: LF_VERSION,
    mode: o.mode == null || o.mode === '' ? null : String(o.mode),
    thetaVd: num(o.thetaVd, D.thetaVd), thetaCut: num(o.thetaCut, D.thetaCut),
    rMode: o.rMode === 'rho' ? 'rho' : 'iec60228',
    vdRef: VD_REFS[o.vdRef] ? o.vdRef : D.vdRef,
    model: LOAD_MODELS[o.model] ? o.model : D.model,
    models: {},
    diversity: o.diversity !== false,
    Uop: pos(o.Uop) ?? D.Uop, tap: num(o.tap, D.tap),
    sources: {},
    Umin: pos(o.Umin) ?? D.Umin, Umax: pos(o.Umax) ?? D.Umax,
    maxIt: Math.max(1, Math.min(500, Math.round(num(o.maxIt, D.maxIt)))), tol: pos(o.tol) ?? D.tol,
    comp: [],
    losses: o.losses !== false, report: o.report !== false,
  };
  if (o.models && typeof o.models === 'object') for (const [k, v] of Object.entries(o.models)) if (LOAD_MODELS[v]) r.models[k] = v;
  if (o.solver === 'ybus' || (o.solver && o.solver !== 'sweep' && LF_SOLVERS[o.solver])) r.solver = o.solver; // 2e-3 (src/net/lfybus.js); kayıtlı değilse süpürme; varsayılan yazılmaz
  if (o.sources && typeof o.sources === 'object') {
    for (const [k, v] of Object.entries(o.sources)) {
      if (!v || typeof v !== 'object') continue;
      const e = {};
      if (pos(v.Uop) != null) e.Uop = pos(v.Uop);
      if (num(v.tap) != null) e.tap = num(v.tap);
      if (Object.keys(e).length) r.sources[k] = e;
    }
  }
  for (const c of Array.isArray(o.comp) ? o.comp : []) {
    if (!c || typeof c !== 'object' || !String(c.bus || '').trim()) continue;
    r.comp.push({
      bus: String(c.bus).trim(), on: c.on !== false, mode: c.mode === 'fixed' ? 'fixed' : 'auto',
      cos2: Math.min(1, Math.max(0.5, num(c.cos2, 0.95))), Qc: pos(c.Qc), Qinst: pos(c.Qinst),
      steps: Math.max(1, Math.min(24, Math.round(num(c.steps, 5)))), pattern: ['1:1', '1:2:2', '1:2:4'].includes(c.pattern) ? c.pattern : '1:2:2', round: num(c.round, 2.5) >= 0 ? num(c.round, 2.5) : 2.5,
    });
  }
  return r;
}

// ---------------------------------------------------------------- iletken empedansı
/** 20 °C direnci [Ω/km]: katalog > IEC 60228 tablosu (rMode 'iec60228') > ρ20/S */
export function cableR20(S, mat = 'Cu', { rMode = 'iec60228', R20 = null } = {}) {
  if (pos(R20)) return { R20: +R20, src: 'katalog' };
  const m = RHO20[mat] ? mat : 'Cu';
  const s = pos(S);
  if (!s) return { R20: null, src: '' };
  if (rMode !== 'rho') {
    const t = IEC60228_R20[m];
    const k = Object.keys(t).find((x) => Math.abs(+x - s) < 1e-6);
    if (k) return { R20: t[k], src: 'IEC 60228' };
  }
  return { R20: (RHO20[m] * 1000) / s, src: 'ρ20/S' };
}
/** R(θ) [Ω/km] */
export const rAtTheta = (R20, theta, mat = 'Cu') => R20 * (1 + (ALPHA20[mat] ?? ALPHA20.Cu) * (theta - 20));

/**
 * Kablo dalının faz ve nötr empedansı [Ω] (paralel kablolar birleşik).
 * @param {{L, S, mat, n, SN, x, R20, X, cableCatalogId}} c
 * @param {{theta, rMode, lookup?: (id) => {R20, X} | null, x}} o
 * @returns {{Z, Zn, R20, Xkm, src, L, ok, Rcut?}}
 */
export function cableImpedance(c = {}, { theta = 55, thetaCut = null, rMode = 'iec60228', lookup = null, x = X_DEFAULT } = {}) {
  const L = num(c.L, 0), S = pos(c.S), n = Math.max(1, Math.round(num(c.n, 1)));
  const mat = c.mat === 'Al' ? 'Al' : 'Cu';
  let cat = null;
  if (c.cableCatalogId && typeof lookup === 'function') { try { cat = lookup(c.cableCatalogId) || null; } catch { cat = null; } }
  const xkm = pos(cat?.X) ?? (num(c.x) != null && +c.x >= 0 ? +c.x : num(x) != null && +x >= 0 ? +x : X_DEFAULT);
  if (!(L > 0) || !S) return { Z: C(), Zn: C(), R20: null, Xkm: xkm, src: '', L, n, mat, ok: false };
  const r = cableR20(S, mat, { rMode, R20: cat?.R20 });
  const Rk = rAtTheta(r.R20, theta, mat);
  const SN = neutralS(c) ?? S;
  const rN = cableR20(SN, mat, { rMode, R20: SN === S ? cat?.R20 : null });
  const RNk = rAtTheta(rN.R20, theta, mat);
  const km = L / 1000;
  const out = { Z: C((Rk * km) / n, (xkm * km) / n), Zn: C((RNk * km) / n, (xkm * km) / n), R20: r.R20, Xkm: xkm, src: cat ? 'katalog' : r.src, L, n, mat, S, SN, ok: true };
  if (thetaCut != null) out.Rcut = (rAtTheta(r.R20, thetaCut, mat) * km) / n;
  return out;
}

/**
 * Kaynak iç empedansı (faz başına, AG tarafı) ve boşta EMK (faz-nötr) — yük akışı için (c = 1, K düzeltmesi yok).
 * @returns {{E: number (V faz-nötr), Z: complex, U: number (V hat), note, issues: string[]}}
 */
export function sourceModel(src, { Uop = 100, tap = 0 } = {}) {
  const p = src?.params || {};
  const kind = src?.srcKind || src?.kind;
  const issues = [];
  const gridZ = (U, S, rx) => {
    if (!pos(S)) return C();
    const Z = (U * U) / (S * 1e6), k = num(rx) != null && +rx >= 0 ? +rx : 0.1;
    const Xq = Z / Math.sqrt(1 + k * k);
    return C(k * Xq, Xq);
  };
  if (kind === 'grid') {
    const U = pos(p.Un) ?? pos(p.Ur) ?? 400;
    const S = pos(p.SkQmax) ?? pos(p.SkQmin);
    return { E: (U / SQ3) * (Uop / 100), Z: gridZ(U, S, p.RX), U, note: S ? t('şebeke S"kQ = {S} MVA', { S: nf(S) }) : t('S"kQ yok: ideal (sonsuz güçlü) şebeke'), issues };
  }
  if (kind === 'mvtrafo' || kind === 'trafo') {
    const U = pos(p.Ur) ?? 400;
    const Sr = pos(p.Sr), uk = pos(p.uk);
    let Z = C();
    let note = '';
    if (Sr && uk) {
      const S = Sr * 1e3;
      const ZT = (uk / 100) * (U * U) / S;
      let RT = pos(p.Pk) ? (p.Pk * 1e3 * U * U) / (S * S) : 0;
      if (!pos(p.Pk)) issues.push(t('Pk girilmemiş: trafo direnci RT = 0 kabul edildi (kayıp ve ΔU iyimser)'));
      if (RT > ZT) { issues.push(t('Pk = {Pk} kW bu Sr / uk ile tutarsız (RT > ZT) — RT = ZT alındı', { Pk: nf(p.Pk) })); RT = ZT; }
      Z = C(RT, Math.sqrt(Math.max(0, ZT * ZT - RT * RT)));
      note = t('trafo {Sr} kVA, uk %{uk}', { Sr: nf(Sr, 0), uk: nf(uk) });
    } else issues.push(t('Trafo Sr / uk eksik: trafo empedansı yok sayıldı'));
    if (kind === 'mvtrafo') { Z = X.add(Z, gridZ(U, pos(p.SkQmax) ?? pos(p.SkQmin), p.RX)); if (pos(p.SkQmax) || pos(p.SkQmin)) note = t('{note} + OG şebeke', { note }); }
    return { E: (U / SQ3) * (Uop / 100) * (1 + (num(tap, 0) / 100)), Z, U, note: note || t('trafo'), issues };
  }
  // jeneratör / KGK / FV / depolama: gerilim ayarlı kaynak (AVR / evirici uç gerilimini tutar) — uçlarda ideal
  const U = pos(p.Ur) ?? pos(p.Un) ?? 400;
  return { E: (U / SQ3) * (Uop / 100), Z: C(), U, note: kind === 'gen' ? t('jeneratör: AVR uç gerilimini tutar (kararlı hal, ideal kaynak)') : t('evirici: uç gerilimi ayarlı (ideal kaynak, akım sınırı denetlenir)'), issues };
}

// ---------------------------------------------------------------- çekirdek çözücü (genel ağ)
const V4 = () => [C(), C(), C(), C()];
const add4 = (a, b) => [X.add(a[0], b[0]), X.add(a[1], b[1]), X.add(a[2], b[2]), X.add(a[3], b[3])];
const sub4 = (a, b) => [X.sub(a[0], b[0]), X.sub(a[1], b[1]), X.sub(a[2], b[2]), X.sub(a[3], b[3])];
const scale4 = (a, k) => a.map((z) => X.scale(z, k));
/** a += b (yerinde; a yalnız çözücünün kendi toplamıdır) */
const acc4 = (a, b) => { for (let c = 0; c < 4; c++) { a[c].re += b[c].re; a[c].im += b[c].im; } };
/** a − z·i: karmaşık çarpım ara nesnesi olmadan */
const drop = (a, z, i) => C(a.re - (z.re * i.re - z.im * i.im), a.im - (z.re * i.im + z.im * i.re));
const ROT = [0, -120, 120];

/** Tek yükün çektiği iletken akımları [Ia, Ib, Ic, In] (kaynaktan yüke yön) — gerilim V = [Va, Vb, Vc, Vn] */
export function loadCurrents(ld, V) {
  const out = V4();
  const S = C((ld.P || 0) * 1e3, (ld.Q || 0) * 1e3);
  if (S.re === 0 && S.im === 0) return out;
  const model = ld.model || 'P';
  const one = (U, Sx, Un) => {
    const m = X.abs(U);
    if (!(m > 1e-6)) return C();
    if (model === 'Z') return X.scale(X.mul(U, X.conj(Sx)), 1 / (Un * Un));
    if (model === 'I') return X.scale(X.mul(X.conj(Sx), X.scale(U, 1 / m)), 1 / Un);
    return X.conj(X.div(Sx, U));
  };
  if (ld.conn === '3F') {
    const Un = ld.Unom || 400;
    const Sp = X.scale(S, 1 / 3);
    const Iab = one(X.sub(V[0], V[1]), Sp, Un), Ibc = one(X.sub(V[1], V[2]), Sp, Un), Ica = one(X.sub(V[2], V[0]), Sp, Un);
    out[0] = X.sub(Iab, Ica); out[1] = X.sub(Ibc, Iab); out[2] = X.sub(Ica, Ibc);
    return out;
  }
  const p = Math.max(0, PHASES.indexOf(ld.conn));
  const I = one(X.sub(V[p], V[3]), S, ld.Unom || 230);
  out[p] = I; out[3] = X.neg(I);
  return out;
}

/**
 * Genel ağ üzerinde yük akışı.
 * @param {object} net
 *   nodes:    [{id, name?, Un (V hat), ks?: number}]
 *   sources:  [{id (düğüm), E: number (V faz-nötr) | complex[3], Z: complex, name?}]
 *   branches: [{id, a, b, Z: complex, Zn?: complex, name?, kind?}]   (yalnız kapalı dallar)
 *   loads:    [{id, node, conn: 'L1'|'L2'|'L3'|'3F', P kW, Q kvar, model: 'P'|'I'|'Z', Unom V, fixed?: bool}]
 * @param {{maxIt, tol, diversity}} opts
 * @returns {object} sonuç (V, Ibr, links, iterasyon, yakınsama…)
 */
export function solveLoadFlow(net, { maxIt = 60, tol = 1e-7, diversity = true } = {}) {
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const adj = new Map([...nodes.keys()].map((k) => [k, []]));
  const branches = new Map();
  for (const b of net.branches) {
    if (!nodes.has(b.a) || !nodes.has(b.b) || b.a === b.b) continue;
    const br = { ...b, Z: b.Z || C(), Zn: b.Zn || b.Z || C() };
    branches.set(b.id, br);
    adj.get(b.a).push(b.id); adj.get(b.b).push(b.id);
  }
  const srcOf = new Map();
  for (const s of net.sources) if (nodes.has(s.id)) {
    const E = Array.isArray(s.E) ? s.E.map((z) => (typeof z === 'number' ? C(z) : z)) : ROT.map((d) => X.polarDeg(+s.E || 0, d));
    srcOf.set(s.id, { ...s, Ev: E, Z: s.Z || C() });
  }
  // çok kaynaklı genişlik öncelikli ağaç
  const parent = new Map(), rootOf = new Map(), order = [];
  const q = [...srcOf.keys()];
  for (const r of q) rootOf.set(r, r);
  const tree = new Set();
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    order.push(k);
    for (const bid of adj.get(k)) {
      const b = branches.get(bid), o = b.a === k ? b.b : b.a;
      if (rootOf.has(o)) continue;
      rootOf.set(o, rootOf.get(k)); parent.set(o, { from: k, branch: bid, dir: b.a === k ? 1 : -1 }); tree.add(bid); q.push(o);
    }
  }
  const energized = new Set(order);
  // göz dalları (ağaç dışı kapalı dallar, iki ucu enerjili)
  const links = [];
  for (const b of branches.values()) if (!tree.has(b.id) && energized.has(b.a) && energized.has(b.b)) links.push(b);
  // yol: düğüm → kök kenarları (düğüm anahtarı = o düğümün ağaç dalı; 'S:'+kök = kaynak iç empedansı)
  const pathEdges = (k) => { const out = []; let g = 0; while (k != null && g++ < 1e6) { const p = parent.get(k); if (!p) { out.push('S:' + k); break; } out.push(k); k = p.from; } return out; };
  const edgeZ = (e, cond) => {
    if (e.startsWith('S:')) return cond === 3 ? C() : srcOf.get(e.slice(2)).Z;
    const b = branches.get(parent.get(e).branch);
    return cond === 3 ? b.Zn : b.Z;
  };
  const loopSign = links.map((L) => {
    const pa = pathEdges(L.a), pb = pathEdges(L.b);
    const m = new Map();
    for (const e of pa) m.set(e, (m.get(e) || 0) + 1);
    for (const e of pb) m.set(e, (m.get(e) || 0) - 1);
    for (const [e, v] of [...m]) if (v === 0) m.delete(e);
    return m;
  });
  const zbpFor = (cond) => {
    const n = links.length;
    const Z = X.zeros(n);
    for (let i = 0; i < n; i++) {
      for (let j = i; j < n; j++) {
        let s = C();
        for (const [e, si] of loopSign[i]) { const sj = loopSign[j].get(e); if (sj) s = X.add(s, X.scale(edgeZ(e, cond), si * sj)); }
        Z[i][j] = s; Z[j][i] = s;
      }
      const zl = cond === 3 ? links[i].Zn : links[i].Z;
      Z[i][i] = X.add(Z[i][i], X.add(zl, C(Z_FLOOR, Z_FLOOR)));
    }
    return Z;
  };
  let ZbpInvP = null, ZbpInvN = null;
  const issues = [];
  if (links.length) {
    try { ZbpInvP = X.invert(zbpFor(0)); ZbpInvN = X.invert(zbpFor(3)); } catch { issues.push({ code: 'lfSingular', severity: 'error', text: t('Göz (kırılma noktası) empedans matrisi tekil — gözlü kısım çözülemedi'), ids: links.map((l) => l.id) }); }
  }
  // yükler
  const loadsAt = new Map();
  for (const ld of net.loads || []) if (nodes.has(ld.node)) { if (!loadsAt.has(ld.node)) loadsAt.set(ld.node, []); loadsAt.get(ld.node).push(ld); }
  const J = links.map(() => V4());
  const ks = (k) => (diversity ? (num(nodes.get(k)?.ks) != null && +nodes.get(k).ks >= 0 ? +nodes.get(k).ks : 1) : 1); // ks = 0: talep profili etkin katsayısı 0 (ör. yalnız yedek devreler)
  const Uref = Math.max(1, ...[...srcOf.values()].map((s) => X.abs(s.Ev[0])));
  // Süpürme düğümün `order` sırasıyla çalışır; üst düğüm, dal ve katsayı bir kez çözülür (büyük projede pano cetveli her değişiklikte yük akışını yeniden ister)
  const at = new Map(order.map((k, i) => [k, i])), N = order.length;
  const steps = order.map((k) => { const p = parent.get(k), b = p ? branches.get(p.branch) : null; return { up: p ? at.get(p.from) : -1, b, s: b ? null : srcOf.get(k), ks: ks(k), coupling: b?.kind === 'coupling' }; });
  const lds = [...loadsAt].filter(([k]) => energized.has(k)).flatMap(([k, arr]) => arr.map((ld) => ({ ld, i: at.get(k) })));
  const ends = links.map((L) => [at.get(L.a), at.get(L.b)]);
  // başlangıç gerilimi: kaynak EMK'sı
  let v = order.map((k) => { const E = srcOf.get(rootOf.get(k)).Ev; return [E[0], E[1], E[2], C()]; });
  let it = 0, converged = false, dVmax = Infinity, mMax = 0;
  const ibr = new Array(N), iout = new Array(N); // düğümün üst dal akımı; kökte kaynak akımı
  for (it = 1; it <= maxIt; it++) {
    // yük akımları
    const D = Array.from({ length: N }, V4), F = Array.from({ length: N }, V4);
    for (const { ld, i } of lds) acc4((ld.fixed ? F : D)[i], loadCurrents(ld, v[i]));
    ends.forEach(([p, q], i) => { acc4(F[p], J[i]); F[q] = sub4(F[q], J[i]); });
    // geri süpürme
    for (let i = N - 1; i >= 0; i--) {
      const { up, b, ks: kk, coupling } = steps[i];
      if (!b) continue;
      const Dk = scale4(D[i], kk), I = ibr[i] = add4(Dk, F[i]);
      // kuplajdan karşı baraya geçen akım o panonun devresi değildir: kendi ks'si uygulanmıştır, besleyen panonun ks'siyle ikinci kez küçültülmez
      if (coupling) { acc4(F[up], I); continue; }
      acc4(D[up], Dk); acc4(F[up], F[i]);
    }
    for (let i = 0; i < N; i++) if (steps[i].s) iout[i] = add4(D[i], F[i]);
    // ileri süpürme
    dVmax = 0;
    const vn = new Array(N);
    for (let i = 0; i < N; i++) {
      const { up, b, s } = steps[i], U = b ? vn[up] : s.Ev, I = b ? ibr[i] : iout[i], Z = b ? b.Z : s.Z, o = v[i];
      const w = vn[i] = [drop(U[0], Z, I[0]), drop(U[1], Z, I[1]), drop(U[2], Z, I[2]), b ? drop(U[3], b.Zn, I[3]) : C()];
      for (let c = 0; c < 4; c++) dVmax = Math.max(dVmax, Math.hypot(w[c].re - o[c].re, w[c].im - o[c].im));
    }
    v = vn;
    // göz dalı akımları
    mMax = 0;
    if (links.length && ZbpInvP) {
      const m = links.map((L, i) => sub4(sub4(v[ends[i][0]], v[ends[i][1]]), [X.mul(L.Z, J[i][0]), X.mul(L.Z, J[i][1]), X.mul(L.Z, J[i][2]), X.mul(L.Zn, J[i][3])]));
      for (const q of m) for (const z of q) mMax = Math.max(mMax, X.abs(z));
      for (let c = 0; c < 4; c++) {
        const inv = c === 3 ? ZbpInvN : ZbpInvP;
        const dJ = X.matVec(inv, m.map((q) => q[c]));
        links.forEach((_, i) => { J[i][c] = X.add(J[i][c], dJ[i]); });
      }
    }
    if (!Number.isFinite(dVmax)) { dVmax = Infinity; break; } // sonlu olmayan gerilimin farkı da sonlu değildir
    if (dVmax <= tol * Uref && mMax <= Math.max(tol * Uref, 1e-9)) { converged = true; break; }
  }
  const V = new Map(), Ibr = new Map(), Iout = new Map(), Iload = new Map();
  order.forEach((k, i) => V.set(k, v[i]));
  for (let i = N - 1; i >= 0; i--) if (steps[i].b && ibr[i]) Ibr.set(order[i], ibr[i]);
  for (const r of srcOf.keys()) if (iout[at.get(r)]) Iout.set(r, iout[at.get(r)]);
  if (it > maxIt) it = maxIt;
  // en son gerilimle yük akımları (raporlanan yük güçleri gerilimle tutarlı olsun)
  for (const { ld, i } of lds) Iload.set(ld.id, loadCurrents(ld, v[i]));
  const dead = deadSource(srcOf.values());
  if (dead) { converged = false; issues.push(dead); } else if (!converged) issues.push({ code: 'lfNotConverged', severity: 'error', text: t('Yük akışı {maxIt} iterasyonda yakınsamadı (en büyük gerilim değişimi {dVmax} V) — yük çok büyük ya da empedans hatalı olabilir', { maxIt, dVmax: nf(dVmax, 4) }), ids: [] });
  return { nodes, branches, sources: srcOf, parent, rootOf, order, energized, tree, links, J, V, Ibr, Iout, Iload, loads: net.loads || [], iterations: it, converged, dVmax, mismatch: mMax, issues, diversity };
}

/**
 * Gerilimi 0, ters ya da sonlu olmayan kaynak (ör. kademe ≤ −%100): çözüm yinelemede dursa da gerilimleri sonuç değildir → yakınsamadı sayılır.
 * @returns {object|null} bulgu
 */
export function deadSource(sources) {
  const bad = [...sources].filter((s) => (Array.isArray(s.E) ? s.Ev.some((z) => !(X.abs(z) > 0)) : !(+s.E > 0 && Number.isFinite(+s.E))));
  return bad.length ? { code: 'lfSourceVolt', severity: 'error', text: t('{list}: kaynak gerilimi 0 ya da negatif çıkıyor — Uop ve kademe değerini düzeltin; gerilim sonuçları kontrol edilemedi', { list: bad.map((s) => s.name || s.id).join(', ') }), ids: bad.map((s) => s.id) } : null;
}

/** Ek çözücüler (2e-3): ad → solveLoadFlow ile aynı imzalı işlev. 'ybus' src/net/lfybus.js içe aktarılınca kaydolur. */
export const LF_SOLVERS = {};

// ---------------------------------------------------------------- sonuç türetme
/** Ağaç / göz dalı akımı a → b yönünde [Ia, Ib, Ic, In] */
export function branchCurrent(R, bid) {
  const li = R.links.findIndex((l) => l.id === bid);
  if (li >= 0) return R.J[li];
  for (const [k, p] of R.parent) if (p.branch === bid) { const I = R.Ibr.get(k); return p.dir === 1 ? I : scale4(I, -1); }
  return null;
}
const lnOf = (v) => [X.sub(v[0], v[3]), X.sub(v[1], v[3]), X.sub(v[2], v[3])];
const sPow = (V, I) => [0, 1, 2, 3].reduce((s, c) => X.add(s, X.mul(V[c], X.conj(I[c]))), C());

/**
 * Ham çözümden okunur sonuç: bara gerilimleri, dal akımları / güçleri / kayıpları, kaynaklar, yükler.
 * @param {object} R solveLoadFlow çıktısı
 * @param {{vdRef, nominal?: (nodeId) => U0 faz-nötr}} o
 */
export function summarize(R, { vdRef = 'lv', U0 = null } = {}) {
  const u0 = (k) => (typeof U0 === 'function' ? U0(k) : null) ?? (pos(R.nodes.get(k)?.Un) ?? 400) / SQ3;
  const refV = (k) => {
    const r = R.rootOf.get(k);
    if (vdRef === 'nominal' || r == null) return [u0(k), u0(k), u0(k)];
    if (vdRef === 'mv') return R.sources.get(r).Ev.map((z) => X.abs(z));
    return lnOf(R.V.get(r)).map((z) => X.abs(z));
  };
  const refLL = (k) => {
    const r = R.rootOf.get(k);
    if (vdRef === 'nominal' || r == null) return [0, 1, 2].map(() => u0(k) * SQ3);
    if (vdRef === 'mv') { const E = R.sources.get(r).Ev; return [X.sub(E[0], E[1]), X.sub(E[1], E[2]), X.sub(E[2], E[0])].map((z) => X.abs(z)); }
    const v = R.V.get(r);
    return [X.sub(v[0], v[1]), X.sub(v[1], v[2]), X.sub(v[2], v[0])].map((z) => X.abs(z));
  };
  const nodes = new Map();
  for (const [k, n] of R.nodes) {
    if (!R.energized.has(k)) { nodes.set(k, { id: k, name: n.name || k, energized: false }); continue; }
    const v = R.V.get(k), ln = lnOf(v);
    const mag = ln.map((z) => X.abs(z)), ref = refV(k), U = u0(k);
    const ll = [X.abs(X.sub(v[0], v[1])), X.abs(X.sub(v[1], v[2])), X.abs(X.sub(v[2], v[0]))];
    nodes.set(k, {
      id: k, name: n.name || k, energized: true, V: ln, Vn: v[3], mag, ang: ln.map((z) => X.argDeg(z)), ll, U0: U,
      Uop: mag.map((m) => (100 * m) / U), dU: mag.map((m, i) => (100 * (ref[i] - m)) / U), vuf: X.unbalancePct(ln), root: R.rootOf.get(k),
    });
  }
  const branches = new Map();
  const bOut = (b, from, to, I) => {
    const Vf = R.V.get(from), Vt = R.V.get(to);
    const Sf = sPow(Vf, I), St = sPow(Vt, I);
    const loss = [0, 1, 2, 3].reduce((s, c) => X.add(s, X.scale(c === 3 ? b.Zn : b.Z, X.abs2(I[c]))), C());
    const lf = lnOf(Vf), lt = lnOf(Vt), U = u0(to);
    return {
      id: b.id, name: b.name || b.id, kind: b.kind || '', from, to, I, mag: I.map((z) => X.abs(z)), In: X.abs(I[3]), S: Sf, Sto: St, P: Sf.re / 1e3, Q: Sf.im / 1e3,
      loss: { P: loss.re, Q: loss.im }, dU: [0, 1, 2].map((c) => (100 * (X.abs(lf[c]) - X.abs(lt[c]))) / U), dUgeo: [0, 1, 2].map((c) => X.abs(X.sub(lf[c], lt[c]))),
      Z: b.Z, Zn: b.Zn, meta: b.meta || null,
    };
  };
  for (const [k, p] of R.parent) {
    const b = R.branches.get(p.branch);
    branches.set(b.id, bOut(b, p.from, k, R.Ibr.get(k)));
  }
  R.links.forEach((L, i) => branches.set(L.id, { ...bOut(L, L.a, L.b, R.J[i]), link: true }));
  for (const b of R.branches.values()) if (!branches.has(b.id)) branches.set(b.id, { id: b.id, name: b.name || b.id, kind: b.kind || '', from: b.a, to: b.b, I: V4(), mag: [0, 0, 0, 0], In: 0, P: 0, Q: 0, loss: { P: 0, Q: 0 }, dU: [0, 0, 0], dUgeo: [0, 0, 0], deenergized: true, Z: b.Z, Zn: b.Zn, meta: b.meta || null });
  const sources = new Map();
  for (const [k, s] of R.sources) {
    const I = R.Iout.get(k) || V4();
    const Se = [0, 1, 2].reduce((acc, c) => X.add(acc, X.mul(s.Ev[c], X.conj(I[c]))), C());
    const Vt = R.V.get(k);
    const St = sPow(Vt, I);
    const S = X.abs(St), mag = I.slice(0, 3).map((z) => X.abs(z)), hi = Math.max(...mag);
    // sargı / çıkış akımı fazın kendi akımıdır: dengesiz yükte en yüklü fazın I / Ir oranı üç fazın toplam S / Sr oranından büyüktür.
    // loading üç faz toplamı (S / Sr); loadingMax ikisinin büyüğüdür, yargı onunla verilir (loadPhase: belirleyen faz). Dengeli yükte ikisi aynıdır
    const Ir = pos(s.Sr) ? (s.Sr * 1e3) / (SQ3 * (pos(s.meta?.U) ?? pos(R.nodes.get(k)?.Un) ?? 400)) : null, loading = pos(s.Sr) ? (S / 1e3 / s.Sr) * 100 : null;
    const lp = Ir && hi - Math.min(...mag) > 0.01 * hi ? (100 * hi) / Ir : 0, byPhase = loading != null && lp > loading;
    sources.set(k, { id: k, name: s.name || k, I, mag, In: X.abs(I[3]), S: St, P: St.re / 1e3, Q: St.im / 1e3, kVA: S / 1e3, cos: S > 0 ? Math.abs(St.re) / S : null, Semf: Se, loss: { P: Se.re - St.re, Q: Se.im - St.im }, Sr: s.Sr ?? null, loading, loadingMax: byPhase ? lp : loading, loadPhase: byPhase ? PHASES[mag.indexOf(hi)] : null, Ir, meta: s.meta || null });
  }
  const loads = new Map();
  for (const ld of R.loads) {
    const k = ld.node;
    const nd = nodes.get(k);
    if (!nd?.energized) { loads.set(ld.id, { id: ld.id, node: k, conn: ld.conn, energized: false, P: 0, Q: 0, meta: ld.meta || null }); continue; }
    const I = R.Iload.get(ld.id) || V4();
    const v = R.V.get(k);
    const S = sPow(v, I);
    let U, dU, Ux;
    if (ld.conn === '3F') {
      U = nd.ll; Ux = Math.min(...U);
      const ref = refLL(k);
      dU = Math.max(...U.map((m, i) => (100 * (ref[i] - m)) / (nd.U0 * SQ3)));
    } else {
      const p = Math.max(0, PHASES.indexOf(ld.conn));
      Ux = nd.mag[p]; U = [Ux]; dU = nd.dU[p];
    }
    const Sm = X.abs(S);
    loads.set(ld.id, { id: ld.id, node: k, conn: ld.conn, energized: true, I, mag: I.slice(0, 3).map((z) => X.abs(z)), In: X.abs(I[3]), U, Umin: Ux, dU, P: S.re / 1e3, Q: S.im / 1e3, cos: Sm > 0 ? Math.abs(S.re) / Sm : null, Pnom: ld.P, Qnom: ld.Q, model: ld.model, meta: ld.meta || null });
  }
  let Ploss = 0, Qloss = 0;
  for (const b of branches.values()) { Ploss += b.loss.P; Qloss += b.loss.Q; }
  let PlossSrc = 0;
  for (const s of sources.values()) PlossSrc += s.loss.P;
  const Pload = [...loads.values()].reduce((s, l) => s + (l.P || 0), 0), Qload = [...loads.values()].reduce((s, l) => s + (l.Q || 0), 0);
  const Psrc = [...sources.values()].reduce((s, x) => s + x.P, 0), Qsrc = [...sources.values()].reduce((s, x) => s + x.Q, 0);
  return { nodes, branches, sources, loads, totals: { Pload, Qload, Ploss: Ploss / 1e3, Qloss: Qloss / 1e3, PlossSrc: PlossSrc / 1e3, Psrc, Qsrc, cos: Math.hypot(Psrc, Qsrc) > 0 ? Math.abs(Psrc) / Math.hypot(Psrc, Qsrc) : null }, iterations: R.iterations, converged: R.converged, issues: R.issues.slice() };
}

/** Yaklaşık ΔU [%] (calc.js biçimi) — aynı R, X ve akımla: 3F √3·I·(R cosφ + X sinφ)/U, 1F 2·I·(…)/U0 */
export function approxDrop({ I, R, Xr, cos, three, U }) {
  const c = Math.min(1, Math.max(0, cos ?? 1)), s = Math.sqrt(1 - c * c);
  const f = three ? SQ3 : 2;
  return (100 * f * I * (R * c + Xr * s)) / U;
}

// ---------------------------------------------------------------- ağ modelinden kurulum
/** Panonun besleme şekli (kök panodan devralınır; panel.js computeProject supplyOf ile aynı) */
function supplyOf(byName, pn, depth = 0) {
  const par = pn?.parent && byName.get(pn.parent);
  return par && depth < 50 ? supplyOf(byName, par, depth + 1) : pn?.supply || '';
}

/**
 * Ağ modeli + mod topolojisinden çözücü girdisi.
 * @param {object} M buildNetModel · @param {object} T topology(M, mode)
 * @param {object} st normalizeLfSettings · @param {{lookup?, extraLoads?: object[]}} o
 * @returns {{net, info: Map, issues: object[], unknown: object[], missing: Map<string, string[]>}}
 *   missing: düğüm → besleme yolunda boyu / kesiti girilmemiş dalların ve aynı adada gücü / cos φ'si girilmemiş yüklerin adları
 *   (gerilim düşümü yalnız alt sınır)
 */
export function buildLfNetwork(M, T, st = normalizeLfSettings(), { lookup = null, extraLoads = [], panelRes = null } = {}) {
  const issues = [], unknown = []; // unknown: boyu / kesiti girilmemiş dallar (empedansı 0 alınır, sonuç yalnız sınırdır)
  const issue = (code, severity, text, ids = []) => issues.push({ code, severity, text, ids, source: 'net', mode: T.mode?.id });
  const byName = M.G?.topo?.byName || new Map();
  const panelOf = (id) => { const n = M.nodes.get(id); return n?.kind === 'bus' && n.panel ? byName.get(n.panel) : n?.kind === 'load' ? byName.get(n.pano) : null; };
  const nodes = [], sources = [], branches = [], loads = [];
  const info = new Map();
  const zc = { theta: st.thetaVd, thetaCut: st.thetaCut, rMode: st.rMode, lookup };
  for (const n of M.nodes.values()) {
    if (!T.energized.has(n.id)) { nodes.push({ id: n.id, name: n.name, Un: 400 }); continue; }
    let Un = 400, ks = 1;
    if (n.kind === 'bus') { Un = pos(n.Un) ?? 400; const pn = panelOf(n.id); if (pn && st.diversity) { const dk = panelRes?.get?.(pn.name)?.demand?.k; ks = Number.isFinite(dk) && dk >= 0 ? dk : pos(pn.ks) != null && +pn.ks <= 1.5 ? +pn.ks : 1; } } // dk: talep profili (src/demand.js) etkin katsayısı
    else if (n.kind === 'load') Un = pos(M.nodes.get(`P:${n.pano}`)?.Un) ?? 400;
    else if (n.kind === 'source') Un = pos(n.params?.Ur) ?? pos(n.params?.Un) ?? 400;
    nodes.push({ id: n.id, name: n.name, Un, ks });
    if (n.kind === 'source') {
      const o = st.sources[n.id.replace(/^SRC:/, '')] || st.sources[n.id] || {};
      const sm = sourceModel(n, { Uop: o.Uop ?? st.Uop, tap: o.tap ?? st.tap });
      for (const t of sm.issues) issue('sourceData', 'info', `${n.name}: ${t}`, [n.id]);
      const Ir = pos(n.params?.Sr) ? (n.params.Sr * 1e3) / (SQ3 * sm.U) : null;
      sources.push({ id: n.id, name: n.name, E: sm.E, Z: sm.Z, Sr: pos(n.params?.Sr), meta: { kind: n.srcKind, note: sm.note, U: sm.U, Ir, Ilim: (n.srcKind === 'ups' || n.srcKind === 'pv' || n.srcKind === 'storage') && Ir ? (pos(n.params?.Ilimit) ?? 1.5) * Ir : null, project: !!n.project } });
    }
  }
  // FV ve batarya eviricisi şebekeyi izler: aynı adada şebeke / trafo / jeneratör / KGK varsa gerilim kaynağı değildir. Kaynak sayılsaydı
  // bütün yükü o besler, besleme hatlarının akımı 0 çıkardı; üretimsiz durum (gece) esas alınır. Tek başınaysa adayı o besler.
  const idle = sources.filter((s) => followsGrid(M, T, s.id));
  if (idle.length) { for (const s of idle) sources.splice(sources.indexOf(s), 1); issue('genIdle', 'info', t('{list}: üretim 0 alındı (en olumsuz yük durumu); üretimli ve şarjlı durumlar GESBAGLANTI ile hesaplanır', { list: idle.map((s) => s.name).join(', ') }), idle.map((s) => s.id)); }
  // dallar
  for (const bid of T.closed) {
    const b = M.branches.get(bid);
    if (!T.energized.has(b.a) || !T.energized.has(b.b)) continue;
    let cab = null, x = X_DEFAULT, label = b.name || bid, row = null, pn = null;
    if (b.kind === 'incomer') {
      const bus = M.nodes.get(b.b);
      pn = bus?.panel ? byName.get(bus.panel) : null;
      if (b.source === M.defaultSource && pn && !pn.parent) { cab = pn.feeder || {}; x = pn.x; label = t('{v1} → {name} besleme', { v1: M.nodes.get(b.a)?.name, name: pn.name }); }
      else label = t('{v1} → {name} giriş', { v1: M.nodes.get(b.a)?.name, name: bus?.name });
    } else if (b.kind === 'feeder') {
      pn = byName.get(M.nodes.get(b.b)?.panel);
      cab = pn?.feeder || {}; x = pn?.x; label = t('{v1} → {name} besleme', { v1: M.nodes.get(b.a)?.name, name: pn?.name });
    } else if (b.kind === 'circuit') {
      const ld = M.nodes.get(b.b);
      pn = byName.get(ld?.pano);
      row = findRow(pn?.circuits, ld?.devre) || null;
      cab = row ? { ...row, x: pn?.x } : b.cable;
      x = pn?.x; label = `${ld?.name}${ld?.desc ? ' ' + ld.desc : ''}`;
    }
    let z = { Z: C(), Zn: C(), ok: false };
    if (b.busway) z = buswayImpedance(b.busway, { theta: st.thetaVd, thetaCut: st.thetaCut }); // d3b/busbar: bara kanalı dalı
    else if (cab) z = cableImpedance(cab, { ...zc, x: num(x) != null ? +x : X_DEFAULT });
    const unk = !!cab && !z.ok && b.kind !== 'coupling' && cableUnknown({ L: b.busway?.L ?? cab.L, S: cab.S, busway: b.busway || null });
    if (unk) unknown.push({ id: bid, a: b.a, b: b.b, label });
    if (z.ok && buswayXUnknown(b)) {
      unknown.push({ id: bid, a: b.a, b: b.b, label: `${label} X′` });
      issue('buswayX', 'unchecked', t('{label}: bara kanalı tipinde X′ yok — reaktans sıfır alındı, sonuçlar yalnız sınır değerdir', { label }), [bid]);
    }
    if (cab && !z.ok && b.kind !== 'coupling') issue('noImpedance', unk ? 'unchecked' : 'info', t('{label}: kablo uzunluğu / kesiti yok — dal empedansı sıfır alındı', { label }), [bid]);
    const three = b.kind !== 'circuit' || M.nodes.get(b.b)?.phase === '3F';
    branches.push({ id: bid, a: b.a, b: b.b, Z: z.Z, Zn: z.Zn, name: label, kind: b.kind, meta: { cable: b.busway ? t('{name} (bara kanalı)', { name: b.busway.name }) : cab?.cable || '', L: z.L ?? null, S: z.S ?? null, SN: z.SN ?? null, n: z.n ?? 1, mat: z.mat || '', R20: z.R20 ?? null, Xkm: z.Xkm ?? null, src: z.src || '', Rcut: z.Rcut ?? null, three, panel: pn?.name || null } });
  }
  // yükler (gücü / cos φ'si girilmemiş yük 0 kW ya da varsayılan cos φ ile girer: akımlar kesin değildir)
  const gaps = [], differ = [];
  for (const n of M.nodes.values()) {
    if (n.kind !== 'load') continue;
    const pn = byName.get(n.pano);
    const row = findRow(pn?.circuits, n.devre) || { desc: n.desc, kind: n.loadKind, P: n.P, cos: n.cos, phase: n.phase };
    const kind = kindOf(row);
    if (T.energized.has(n.id) && !n.missingRow && !isSpare(row)) {
      const g = [!(num(n.P) > 0) && 'P', !cosGiven(row.cos) && !n.vfd && 'cos φ'].filter(Boolean);
      if (g.length) gaps.push({ id: n.id, label: `${n.name} ${g.join(', ')}` });
    }
    const Pel = electricalP({ ...row, P: n.P }, kind).Pel;
    if (n.powerMismatch && T.energized.has(n.id)) differ.push({ id: n.id, ck: n.name, ...n.powerMismatch });
    const cos = Math.min(1, Math.max(0.05, num(row.cos, n.cos) ?? 0.9));
    let conn = n.phase === '3F' ? '3F' : PHASES.includes(n.phase) ? n.phase : null;
    if (!conn) { conn = 'L1'; if (T.energized.has(n.id) && Pel > 0) issue('phaseAssumed', 'info', t('{name}: faz atanmamış — L1 kabul edildi', { name: n.name }), [n.id]); }
    const model = LOAD_MODELS[row.lfModel] ? row.lfModel : st.models[kind] || st.model;
    const UnLL = pos(M.nodes.get(`P:${n.pano}`)?.Un) ?? pos(pn?.U) ?? 400;
    const Unom = conn === '3F' ? UnLL : pos(pn?.U1) ?? UnLL / SQ3;
    const lim = pn ? rowLimits({ ...pn, supply: supplyOf(byName, pn) }, row) : null;
    // d3c/vfdload: sürücülü (VFD) yükte şebeke tarafı Q = P·tan(acos PF_giriş) (motor cos φ'si değil); meta.vfd yalnız VFD yükünde
    const qcos = n.vfd ? Math.min(1, Math.max(0.05, n.vfd.pfIn)) : cos;
    loads.push({ id: n.id, node: n.id, conn, P: Pel, Q: Pel * tanOf(qcos), model, Unom, meta: { name: n.name, desc: n.desc, pano: n.pano, devre: n.devre, kind, cos, ...(n.Plow != null ? { low: n.P > 0 ? n.Plow / n.P : 1 } : {}), limT: lim?.limT ?? null, lim: lim?.lim ?? null, ...(n.vfd ? { vfd: { ...n.vfd } } : {}) } });
  }
  for (const e of extraLoads) loads.push(e);
  for (const n of nodes) info.set(n.id, n);
  const missing = affectedNodes(unknown, branches, sources.map((s) => s.id));
  if (differ.length) issue('powerMismatch', 'warn', powerMismatchText(differ), differ.map((d) => d.id));
  if (gaps.length) {
    const list = gaps.slice(0, 5).map((g) => g.label);
    if (gaps.length > 5) list.push(`+${gaps.length - 5}`);
    issue('loadData', 'unchecked', t('Yük verisi girilmedi: {list} — yük akımları olduğundan küçük, sonuçlar yalnız sınır değerdir', { list: list.join('; ') }), gaps.map((g) => g.id));
    for (const id of connectedNodes(gaps.map((g) => g.id), branches)) if (T.energized.has(id)) missing.set(id, [...(missing.get(id) || []), ...list]);
  }
  return { net: { nodes, sources, branches, loads }, info, issues, unknown, missing };
}

// ---------------------------------------------------------------- tam çalıştırma (mod + kompanzasyon)
/** Modu seç: kimlik → kayıtlı mod; yoksa etkin mod; yoksa örtük normal */
export function pickMode(M, id = null) {
  const all = modesOf(M, { all: true });
  return all.find((m) => m.id === id) || all.find((m) => m.id === M.net?.activeMode) || all[0] || NORMAL_MODE;
}

/** Bara kısa devre gücü yaklaşığı [MVA]: Sk = U²/|Zth|, Zth = kaynak iç empedansı + besleme yolu dal empedansları */
export function busSk(R, k) {
  let Z = C(), g = 0, cur = k;
  while (cur != null && g++ < 1e6) {
    const p = R.parent.get(cur);
    if (!p) { Z = X.add(Z, R.sources.get(cur)?.Z || C()); break; }
    Z = X.add(Z, R.branches.get(p.branch).Z);
    cur = p.from;
  }
  const U = pos(R.nodes.get(k)?.Un) ?? 400;
  const m = X.abs(Z);
  return m > 0 ? (U * U) / m / 1e6 : null;
}
/** Kondansatör yükünü listeye ekler; aynı baradaki her grup ayrı kimlik alır (sonuçlar kimlikle saklanır) */
export function addCapLoad(list, M, k, Qsw, Unom) {
  const id = `CAP:${k}`;
  list.push({ id: list.some((l) => l.id === id) ? `${id}:${list.length}` : id, node: k, conn: '3F', P: 0, Q: -Qsw, model: 'Z', Unom, fixed: true, meta: { cap: true, name: t('{name} kompanzasyon', { name: M.nodes.get(k)?.name || k }) } });
}
/** Baraya giren güç (giriş dalı alıcı ucu) [kW, kvar] */
function busIncoming(R, S, k) {
  const p = R.parent.get(k);
  if (!p) { const s = S.sources.get(k); return s ? { P: s.P, Q: s.Q, I: s.mag } : null; }
  const b = S.branches.get(p.branch);
  if (!b) return null;
  const St = b.Sto; // ağaç dalı üst → bara yönünde özetlenir: alıcı uç gücü baraya girendir
  return { P: St.re / 1e3, Q: St.im / 1e3, I: b.mag.slice(0, 3), In: b.In, branch: b.id };
}

/**
 * Yük akışı: ağ modeli (M) + işletme modu + ayarlar → sonuç. Kompanzasyon kayıtları varsa önce kompanzasyonsuz çözüm,
 * sonra (otomatik kademe seçimiyle) kompanzasyonlu çözüm yapılır; ikisi de döner.
 * @param {{M, mode?, settings?, lookup?, panelRes?: Map}} o
 */
export function runLoadFlow({ M, mode = null, settings = {}, lookup = null, panelRes = null }) {
  const st = normalizeLfSettings(settings);
  const md = mode && typeof mode === 'object' ? mode : pickMode(M, mode ?? st.mode);
  const T = topology(M, md);
  const solve = (extra = []) => {
    const B = buildLfNetwork(M, T, st, { lookup, extraLoads: extra, panelRes });
    const R = (LF_SOLVERS[st.solver] || solveLoadFlow)(B.net, { maxIt: st.maxIt, tol: st.tol, diversity: st.diversity });
    const u1 = new Map(B.net.loads.filter((l) => l.conn !== '3F').map((l) => [l.node, l.Unom]));
    const S = summarize(R, { vdRef: st.vdRef, U0: (k) => u1.get(k) ?? null });
    return { B, R, S };
  };
  const base = solve();
  const issues = [...T.issues.filter((i) => i.severity === 'error' && /parallel|lockedChanged/.test(i.code)), ...base.B.issues];
  // kompanzasyon
  const comps = [];
  const extra = [];
  // önce sabit gruplar, sonra (alttaki bara önce) otomatik gruplar: her otomatik grup, barada ve altında devrede olan kondansatörden kalan açığı kapatır
  const path = (k) => { const p = []; for (let g = 0; k != null && g < 1e4; g++) { p.push(k); k = base.R.parent.get(k)?.from; } return p; };
  const order = (c) => (c.mode === 'fixed' ? 1e5 : path(resolveBus(M, c.bus)).length);
  if (base.S.converged) for (const c of [...st.comp].sort((a, b) => order(b) - order(a))) {
    if (!c.on) continue;
    const k = resolveBus(M, c.bus);
    if (!k || !base.R.energized.has(k)) { issues.push({ code: 'compBus', severity: 'warn', text: t('Kompanzasyon barası "{bus}" {v1} — kompanzasyon uygulanmadı', { bus: c.bus, v1: k ? t('bu modda enerjisiz') : t('modelde yok') }), ids: k ? [k] : [], source: 'net' }); continue; }
    const inc = busIncoming(base.R, base.S, k);
    const P = Math.max(0, inc?.P || 0), Q1 = inc?.Q || 0;
    const S1 = Math.hypot(P, Q1), cos1 = S1 > 0 ? P / S1 : 1;
    const Un = pos(base.R.nodes.get(k)?.Un) ?? 400;
    const Qother = comps.reduce((s, x) => s + (path(x.bus).includes(k) ? x.Qsw : 0), 0);
    let Qneed = 0, Qsw = 0, plan = null, installed = null;
    if (c.mode === 'fixed') {
      if (c.Qc == null) issues.push({ code: 'compData', severity: 'unchecked', text: t('{name}: sabit kompanzasyon grubunun gücü (Qc) girilmedi — hesaba katılmadı', { name: M.nodes.get(k)?.name || k }), ids: [k], source: 'net' });
      Qsw = c.Qc ?? 0; installed = Qsw; Qneed = Q1 > 0 && cos1 < c.cos2 ? requiredQc(P, cos1, c.cos2) : 0;
    } else {
      Qneed = Q1 > 0 && cos1 < c.cos2 ? Math.max(0, Q1 - P * tanOf(c.cos2) - Qother) : 0;
      // kurulu güç verilmemişse: gereken güç yuvarlama adımına yukarı yuvarlanır, kademeler buna göre bölünür
      const tot = c.Qinst ?? (Qneed > 0 ? (c.round > 0 ? Math.ceil(Qneed / c.round - 1e-9) * c.round : Qneed) : 0);
      if (tot > 0) {
        plan = stepPlan(tot, c.pattern, c.steps, 0);
        installed = plan.total;
        Qsw = Math.min(plan.total, Math.floor(Qneed / plan.unit + 1e-9) * plan.unit);
      }
    }
    const Sk = busSk(base.R, k);
    comps.push({ at: st.comp.indexOf(c), bus: k, name: M.nodes.get(k)?.name || k, mode: c.mode, cos2: c.cos2, P, Q1, cos1, Qneed, Qsw, Qother, installed, plan, Sk, rez: null, Un, before: inc });
    if (Qsw > 0) addCapLoad(extra, M, k, Qsw, Un);
  }
  comps.sort((a, b) => a.at - b.at); // kullanıcının yazdığı sıra
  // rezonans baradaki toplam güçledir (gruplar paraleldir)
  for (const [k, Sk] of new Map(comps.map((c) => [c.bus, c.Sk]))) {
    const on = comps.filter((c) => c.bus === k && c.Qsw > 0), Qsw = on.reduce((s, c) => s + c.Qsw, 0);
    const rez = Qsw > 0 && Sk ? resonance(Sk, Qsw) : null;
    for (const c of on) c.rez = rez;
    if (rez?.near?.length) issues.push({ code: 'compResonance', severity: 'warn', text: t('{v1}: {Qsw} kvar ile paralel rezonans h ≈ {hr} ({near}. harmoniğe yakın; Sk ≈ {Sk} MVA) — filtreli (şoklu) kademe düşünün', { v1: M.nodes.get(k)?.name, Qsw: nf(Qsw, 1), hr: nf(rez.hr, 2), near: rez.near.join(', '), Sk: nf(Sk, 2) }), ids: [k], source: 'net' });
  }
  const fin = extra.length ? solve(extra) : base;
  for (const c of comps) {
    const after = busIncoming(fin.R, fin.S, c.bus);
    c.after = after;
    const S2 = Math.hypot(after?.P || 0, after?.Q || 0);
    c.cos2got = S2 > 0 ? (after.P || 0) / S2 : null;
    c.leading = (after?.Q || 0) < -1e-6;
  }
  for (const c of new Map(comps.map((x) => [x.bus, x])).values()) if (c.leading) issues.push({ code: 'compLeading', severity: 'warn', text: t('{name}: devredeki kondansatör gereğinden büyük, bara kapasitif çalışıyor (aşırı kompanzasyon, Q = {Q} kvar)', { name: c.name, Q: nf(c.after.Q, 1) }), ids: [c.bus], source: 'net' });
  const S = fin.S;
  issues.push(...fin.R.issues);
  // bulgular: gerilim bandı, ΔU sınırı, kaynak aşırı yükü. Yakınsamayan çözümün değerleri son yinelemenin artığıdır: yargı verilmez (bulgu: lfNotConverged / lfSourceVolt)
  const solved = S.converged;
  if (solved) for (const nd of S.nodes.values()) {
    if (!nd.energized || M.nodes.get(nd.id)?.kind !== 'bus') continue;
    const lo = Math.min(...nd.Uop), hi = Math.max(...nd.Uop);
    if (lo < st.Umin) issues.push({ code: 'underVoltage', severity: 'warn', text: t('{name}: bara gerilimi %{lo} < %{Umin} (anma faz-nötr gerilimine göre)', { name: nd.name, lo: nf(lo, 1), Umin: nf(st.Umin, 0) }), ids: [nd.id], source: 'net' });
    if (hi > st.Umax) issues.push({ code: 'overVoltage', severity: 'warn', text: t('{name}: bara gerilimi %{hi} > %{Umax}', { name: nd.name, hi: nf(hi, 1), Umax: nf(st.Umax, 0) }), ids: [nd.id], source: 'net' });
  }
  const missing = fin.B.missing;
  for (const nd of S.nodes.values()) nd.missing = missing.get(nd.id) || [];
  for (const l of S.loads.values()) {
    if (!l.energized || l.meta?.cap) continue;
    l.missing = missing.get(l.node) || [];
    // üç sonuç: aşım eksik kabloyla da kesindir; sınırın altında kalmak ancak yol tam biliniyorsa "uygun"dur
    l.okVd = !solved || !(l.Umin > 0) || l.meta?.limT == null || !Number.isFinite(l.dU) ? null : l.dU > l.meta.limT + 1e-9 ? false : l.missing.length ? null : true;
    if (l.okVd === false) issues.push({ code: 'vdLimit', severity: 'warn', text: t('{name}{v1}: fazörsel ΔU %{dU} > Σ%e sınırı %{limT}', { name: l.meta.name, v1: l.meta.desc ? ' ' + l.meta.desc : '', dU: nf(l.dU, 2), limT: nf(l.meta.limT, 2) }), ids: [l.id], source: 'net' });
  }
  if (solved) for (const s of S.sources.values()) {
    if (s.loadingMax > 100 + 1e-9 && s.loadPhase) issues.push({ code: 'sourceOverload', severity: 'warn', text: t('{name}: {phase} fazında yüklenme %{loading} (I = {I} A > Ir = {Ir} A); üç faz toplamı %{total}', { name: s.name, phase: s.loadPhase, loading: nf(s.loadingMax, 0), I: nf(Math.max(...s.mag), 1), Ir: nf(s.Ir, 1), total: nf(s.loading, 0) }), ids: [s.id], source: 'net' });
    else if (s.loading != null && s.loading > 100 + 1e-9) issues.push({ code: 'sourceOverload', severity: 'warn', text: t('{name}: yüklenme %{loading} (S = {kVA} kVA > Sr = {Sr} kVA)', { name: s.name, loading: nf(s.loading, 0), kVA: nf(s.kVA, 1), Sr: nf(s.Sr, 0) }), ids: [s.id], source: 'net' });
    const Ilim = s.meta?.Ilim;
    if (Ilim && Math.max(...s.mag) > Ilim) issues.push({ code: 'inverterLimit', severity: 'error', text: t('{name}: faz akımı {v1} A evirici akım sınırını ({Ilim} A) aşıyor', { name: s.name, v1: nf(Math.max(...s.mag), 0), Ilim: nf(Ilim, 0) }), ids: [s.id], source: 'net' });
  }
  if (!S.sources.size) issues.push({ code: 'noSource', severity: 'error', text: t('Enerjili kaynak yok — yük akışı yapılamadı'), ids: [], source: 'net' });
  // yaklaşık karşılaştırma: dal başına aynı akım, R ve X ile yaklaşık formül; yükte yol boyunca toplam
  const approxBr = new Map();
  for (const b of S.branches.values()) {
    if (b.deenergized) continue;
    const meta = b.meta || {};
    const three = meta.three !== false;
    const Sm = X.abs(b.S || C());
    const cos = Sm > 0 ? Math.abs(b.S.re) / Sm : 1;
    const I = three ? Math.max(...b.mag.slice(0, 3)) : Math.max(...b.mag.slice(0, 3));
    const U = three ? (pos(fin.R.nodes.get(b.to)?.Un) ?? 400) : (S.nodes.get(b.to)?.U0 ?? 230);
    // 1F: gidiş + dönüş = 2·R (faz ve nötr aynı kesit kabulü, calc.js ile aynı)
    approxBr.set(b.id, approxDrop({ I, R: b.Z.re, Xr: b.Z.im, cos, three, U }));
  }
  for (const l of S.loads.values()) {
    if (!l.energized) continue;
    let sum = 0, g = 0, k = l.node;
    while (k != null && g++ < 1e6) { const p = fin.R.parent.get(k); if (!p) break; sum += approxBr.get(p.branch) || 0; k = p.from; }
    l.dUapprox = sum;
    const m = l.meta || {};
    const pr = panelRes?.get?.(m.pano);
    const row = findRow(pr?.rows, m.devre);
    l.dUpanel = row?.cum ?? row?.cumLow ?? null;
  }
  for (const nd of S.nodes.values()) {
    const n = M.nodes.get(nd.id);
    if (n?.kind === 'bus' && n.panel) nd.dUpanel = panelRes?.get?.(n.panel)?.cumFeed ?? null;
  }
  for (const [id, v] of approxBr) S.branches.get(id).dUapprox = v;
  return { settings: st, mode: md, T, net: fin.B.net, R: fin.R, S, base: extra.length ? base.S : null, comp: comps, issues, totals: S.totals, converged: S.converged, iterations: S.iterations };
}

// ---------------------------------------------------------------- pano cetveli bağlantısı
/**
 * Pano cetveli için giriş akımı zarfı (panel.js setPanelLoad): panonun ana şalterinden (kök panoda kaynak girişi, tali panoda besleme hattı) işletme
 * modlarında geçen en büyük faz akımı. Ağda ek kaynak ya da kuplaj yoksa null: panonun kendi talep akımı yeterlidir.
 * unk: akım yalnız alt sınır — 'load' (bu girişten beslenen eksik yükler), 'share' (paralel çalışmada pay, girilmemiş empedansa bağlı), 'calc' (çözülemedi),
 * 'mode' (kuplajın kapalı olduğu mod yok), 'off' (o mod var, hesaba katılmıyor), 'lock' (mod kilitli şalterin durumunu değiştiriyor: olamaz, akımı alınmaz).
 * Map'in trafo özelliği: işletme modlarında aynı baraya bağlı trafo kümelerinin beslediği talep (panel.js sourceLoad): [{mode, Sr, S, P, names, unk}] (kVA / kW).
 * @returns {Map<string, {I: number, mode: string, modeId?: string, unk: {k: string, list?: string[]}[]}>|null}
 */
export function panelNetLoad(list, source, net, { settings = {}, lookup = null, panelRes = null } = {}) {
  if (!net?.sources?.length && !net?.couplings?.length) return null;
  const M = buildNetModel({ project: { list, source }, net }), modes = modesOf(M), out = new Map(), locked = new Map(); // locked: kilitli şalteri çeviren mod → bulguları
  const add = (r, k, names) => { let u = r.unk.find((x) => x.k === k); if (!u) r.unk.push(u = { k, list: [] }); for (const n of names) if (!u.list.includes(n)) u.list.push(n); };
  const up = (id) => { const s = []; for (let p = list.find((x) => `P:${x.name}` === id); p && !s.includes(p.name); p = list.find((x) => x.name === p.parent)) s.push(p.name); return s; };
  const load = [...M.nodes.values()].filter((n) => n.kind === 'load').map((n) => ({ id: n.id, up: up(`P:${n.pano}`) }));
  const gaps = [...M.nodes.values()].filter((n) => n.kind === 'load' && panelRes?.get(n.pano)?.incomplete.includes(String(n.devre)));
  for (const p of list) if (M.switches.has(`M:${p.name}`)) out.set(p.name, { I: 0, mode: '', unk: [] });
  out.trafo = []; out.ib = new Map();
  for (const mode of modes) {
    const L = runLoadFlow({ M, mode, settings, lookup, panelRes }), isl = (k) => L.T.islandOf.get(k), lock = L.T.issues.filter((i) => i.code === 'lockedChanged');
    branchMax(out.ib, L, M);
    if (lock.length) locked.set(mode, lock); else if (panelRes) out.trafo.push(...modeTrafoLoad(M, L.T, mode, list, panelRes));
    for (const [name, r] of out) {
      const bus = `P:${name}`, bid = M.switches.get(`M:${name}`).branch;
      if (!L.T.closed.has(bid) || !L.T.energized.has(bus)) continue;
      const fed = (k) => { for (let p; (p = L.R.parent.get(k)); k = p.from) if (p.branch === bid) return true; return false; };
      // döngü bu panonun barasından ya da altından geçiyorsa payı yalnız yük akışı bulur; döngünün altında ışınsal beslenen panodan yalnız kendi yükü geçer
      const mesh = L.R.links.some((x) => isl(x.a) === isl(bus) && [x.a, x.b].some((k) => k === bus || fed(k)));
      // yalnız kendi (ve tali panolarının) yükü geçiyorsa talep akımı geçerlidir: hat düşümünün büyüttüğü yük akışı akımı sınırdaki ana şaltere hata vermez
      if (!mesh && !load.some((n) => !n.up.includes(name) && fed(n.id))) continue;
      if (lock.length) { add(r, 'lock', lock.map((i) => i.text)); continue; }
      const I = Math.max(...(L.S.branches.get(bid)?.mag.slice(0, 3) || [NaN]));
      if (!L.converged || !Number.isFinite(I)) { add(r, 'calc', [mode.name]); continue; }
      if (I > r.I) { r.I = I; r.mode = mode.name; r.modeId = mode.id; }
      const g = gaps.filter((n) => (mesh ? isl(n.id) === isl(bus) : fed(n.id)));
      if (g.length) add(r, 'load', g.map((n) => n.name));
      if (!mesh) continue;
      const z = [...L.issues.filter((i) => i.code === 'sourceData' && isl(i.ids[0]) === isl(bus)).map((i) => M.nodes.get(i.ids[0]).name), ...(L.S.nodes.get(bus).missing || [])];
      if (z.length) add(r, 'share', z);
    }
  }
  // hiçbir modda kapanmayan kuplaj: aktarma akımı hesaplanmamıştır (açık konumda kilitli kuplaj hiç kapanmaz)
  for (const { b, k, list: names } of couplingGaps(M, modes, locked)) {
    const A = up(b.a), B = up(b.b), ends = [...A.filter((x) => !B.includes(x)), ...B.filter((x) => !A.includes(x))].filter((n) => out.has(n));
    for (const n of ends) add(out.get(n), k, names);
  }
  return out;
}

/** Dal ve pano ana şalteri ("M:pano") başına en büyük faz akımı; kilitli şalteri çeviren (olamaz) mod katılmaz, çözülemeyen mod map.fail'e yazılır: [{k: 'conv' | 'src', mode}] */
function branchMax(map, L, M) {
  const lock = L.T.issues.some((i) => i.code === 'lockedChanged'), k = lock ? '' : !L.S.sources.size ? 'src' : L.converged ? '' : 'conv';
  if (k) (map.fail ||= []).push({ k, mode: L.mode?.name || '' });
  if (L.converged && !lock) for (const b of L.S.branches.values()) if (!b.deenergized) { const I = Math.max(...b.mag.slice(0, 3)); if (I > (map.get(b.id) || 0)) map.set(b.id, I); }
  for (const [id, s] of M.switches) if (id.startsWith('M:') && map.has(s.branch)) map.set(id, map.get(s.branch)); // pano ana şalteri
  return map;
}
/**
 * Ek kaynağı ve kuplajı olmayan ağda panelNetLoad'un karşılığı: mod akımı yoktur (boş Map), yalnız ib = dal → yük akışı akımı [A]. Cetvel düşen
 * gerilimdeki akımı 1,05·In ile karşılaştırır (panel.js), BOYUTLANDIR ölçüt 1 ile aynı kural.
 */
export function panelLineLoad(list, source, net, { settings = {}, lookup = null, panelRes = null } = {}) {
  const M = buildNetModel({ project: { list, source }, net: net ?? null }), modes = modesOf(M), out = new Map();
  out.ib = new Map();
  for (const mode of modes.length ? modes : [null]) branchMax(out.ib, runLoadFlow({ M, mode, settings, lookup, panelRes }), M);
  if (modes.length < 2) for (const x of out.ib.fail || []) x.mode = ''; // tek modun adı nota yazılmaz
  return out;
}

/**
 * Bir işletme modunda trafoların beslediği talep, bağlı bara kümesi (ada) başına. Talep pano cetvelinin ΣPt / ΣQt değeridir (panelRes), yük akışının değil: aşırı
 * yüklü modda yük akışı çözülemese de bulunur. Beslemesi o modda açık tali panonun payı üst panodan düşülür. Adada jeneratör, KGK, depolama ya da gücü
 * girilmemiş trafo / AG şebeke bağlantısı varsa pay bilinmez (unk); FV üretimi düşülmez.
 */
function modeTrafoLoad(M, T, mode, list, panelRes) {
  const isl = (k) => T.islandOf.get(k), out = [], closed = (p) => T.closed.has(M.switches.get(`M:${p.name}`)?.branch), full = (p) => { const r = panelRes.get(p.name), c = Math.max(0.05, r?.cos || 1), P = r?.Pt || 0; return [P, P * Math.sqrt(Math.max(0, 1 / (c * c) - 1)), ...phaseDemand(r)]; };
  const demand = (p) => {
    const r = panelRes.get(p.name), k = r?.Pk > 0 ? r.Pt / r.Pk : 0, d = full(p);
    for (const c of list) if (c.parent === p.name) { const a = full(c), b = closed(c) ? demand(c) : a.map(() => 0); d.forEach((v, i) => { d[i] = v - k * (a[i] - b[i]); }); }
    return d;
  };
  const tops = list.filter((p) => T.energized.has(`P:${p.name}`) && (!list.some((x) => x.name === p.parent) || !closed(p)));
  for (const k of new Set(tops.map((p) => isl(`P:${p.name}`)))) {
    const own = tops.filter((p) => isl(`P:${p.name}`) === k), src = (T.supply.get(`P:${own[0].name}`) || []).map((id) => M.nodes.get(id)).filter((n) => n.srcKind !== 'pv');
    const Srs = src.map((n) => (/^(mv)?trafo$/.test(n.srcKind) ? pos(n.params?.Sr) : null)), known = Srs.filter((x) => x != null);
    if (!known.length) continue;
    const [P, Q, ...ph] = own.map(demand).reduce((a, d) => a.map((v, i) => v + d[i]));
    out.push({ mode: mode.name, Sr: known.reduce((a, x) => a + x, 0), P, S: Math.hypot(P, Q), names: own.map((p) => p.name), unk: known.length < Srs.length, ...worstPhase(ph, Math.hypot(P, Q)) });
  }
  return out;
}

// ---------------------------------------------------------------- kayıp raporu bağlantısı
/**
 * KAYIPRAPOR (src/losses.js networkLosses) için akım kaynağı: currentOf(kind, pn, row) ve trafo yükü.
 * Devre: 3F → [I1, I2, I3] (nötr akımı varsa 4. öğe), 1F → [Ifaz, In]; tali pano besleme satırı ve pano girişi → [I1, I2, I3, In].
 * Modelde olmayan satır için null (Ib yedeği); enerjisiz devre için sıfır akım.
 */
export function lossAdapter(L, M) {
  if (!L?.S) return null;
  const S = L.S;
  const mags = (b) => (b ? b.mag.map((v) => v) : null);
  const circuit = (pn, row) => {
    if (!row || !pn) return null;
    const no = rowKey(row);
    if (row.virtual || no.startsWith('→')) {
      const b = S.branches.get(`B:${pn.name}/${no.startsWith('→') ? no : '→' + no}`);
      return b ? (b.deenergized ? [0, 0, 0, 0] : mags(b)) : null;
    }
    const bid = `B:${pn.name}/${no}`;
    const b = S.branches.get(bid);
    if (!b) return M?.branches?.has(bid) ? (row.phase === '3F' ? [0, 0, 0] : [0, 0]) : null;
    if (b.deenergized) return row.phase === '3F' ? [0, 0, 0] : [0, 0];
    if (row.phase === '3F') return b.In > 1e-6 ? b.mag.slice(0, 4) : b.mag.slice(0, 3);
    const p = Math.max(0, PHASES.indexOf(row.phase));
    return [b.mag[p], b.In];
  };
  const feeder = (pn) => {
    const k = `P:${pn?.name}`;
    const p = L.R.parent.get(k);
    if (!p) return L.R.energized.has(k) ? null : (M?.nodes?.has(k) ? [0, 0, 0, 0] : null);
    const b = S.branches.get(p.branch);
    return b ? b.mag.slice(0, 4) : null;
  };
  const dsrc = M?.defaultSource ? S.sources.get(M.defaultSource) : null;
  return {
    label: t('yük akışı ({v1}, θ = {thetaVd} °C, {v2})', { v1: L.mode?.name || 'normal', thetaVd: nf(L.settings.thetaVd, 0), v2: L.settings.diversity ? t('ks bara girişinde') : t('ks yok') }),
    currentOf: (kind, pn, row) => (kind === 'feeder' ? feeder(pn) : kind === 'circuit' ? circuit(pn, row) : null),
    transformerKVA: dsrc ? dsrc.kVA : null,
    // proje trafosu dışındaki trafolar (AGMODELI): yük akışındaki payı ve etiket kayıpları (src/losses.js)
    transformers: [...S.sources.values()].filter((s) => s !== dsrc && /^(mv)?trafo$/.test(M?.nodes?.get(s.id)?.srcKind || '')).map((s) => { const n = M.nodes.get(s.id), q = n.params || {}; return { name: s.name, S: s.kVA, Sr: q.Sr, Pk: q.Pk, P0: q.P0, backup: n.role === 'backup' }; }),
  };
}

// ---------------------------------------------------------------- CSV
const fx = (v, d = 3) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(d).replace('.', decimalSep(getOutLang())));
/** Sonuç CSV (noktalı virgül, ondalık virgül; Excel TR) */
export function loadFlowCsv(L) {
  const S = L.S;
  const rows = [];
  rows.push([tOut('VoltCAD yük akışı'), L.mode?.name || '', `θΔU = ${csvValue(L.settings.thetaVd)} °C`, `ref: ${L.settings.vdRef}`, L.converged ? tOut('yakınsadı ({iterations} it.)', { iterations: L.iterations }) : tOut('YAKINSAMADI')]);
  rows.push([]);
  rows.push([tOut('Baralar'), 'U1 V', '∠1 °', 'U2 V', '∠2 °', 'U3 V', '∠3 °', 'Uop1 %', 'Uop2 %', 'Uop3 %', 'ΔU max %', 'Σ%e PANO', 'VUF %']);
  for (const n of S.nodes.values()) {
    if (!n.energized) { rows.push([n.name, tOut('enerjisiz')]); continue; }
    rows.push([n.name, fx(n.mag[0], 1), fx(n.ang[0], 2), fx(n.mag[1], 1), fx(n.ang[1], 2), fx(n.mag[2], 1), fx(n.ang[2], 2), fx(n.Uop[0], 2), fx(n.Uop[1], 2), fx(n.Uop[2], 2), fx(Math.max(...n.dU), 3), fx(n.dUpanel, 3), fx(n.vuf, 3)]);
  }
  rows.push([]);
  rows.push([tOut('Dallar'), 'I1 A', 'I2 A', 'I3 A', 'IN A', 'P kW', 'Q kvar', tOut('Pkayıp W'), tOut('ΔU fazör max %'), tOut('ΔU yaklaşık %'), 'R Ω', 'X Ω']);
  for (const b of S.branches.values()) rows.push([b.name, fx(b.mag[0], 2), fx(b.mag[1], 2), fx(b.mag[2], 2), fx(b.In, 2), fx(b.P, 3), fx(b.Q, 3), fx(b.loss.P, 1), fx(Math.max(...b.dU), 3), fx(b.dUapprox, 3), fx(b.Z?.re, 5), fx(b.Z?.im, 5)]);
  rows.push([]);
  rows.push([tOut('Yükler'), tcOut('sargı', 'Bağlantı'), tOut('Model'), tOut('U V (en düşük)'), 'P kW', 'Q kvar', 'cos φ', 'I max A', tOut('ΔU fazör %'), tOut('ΔU yaklaşık (aynı akım) %'), 'Σ%e PANO', tOut('Σ%e sınırı'), tOut('Sonuç')]);
  for (const l of S.loads.values()) {
    const m = l.meta || {};
    if (!l.energized) { rows.push([m.name || l.id, l.conn, '', tOut('enerjisiz')]); continue; }
    rows.push([`${m.name || l.id}${m.desc ? ' ' + m.desc : ''}`, l.conn, l.model, fx(l.Umin, 1), fx(l.P, 3), fx(l.Q, 3), fx(l.cos, 3), fx(Math.max(...l.mag), 2), fx(l.dU, 3), fx(l.dUapprox, 3), fx(l.dUpanel, 3), fx(m.limT, 2), l.okVd ? tOut('uygun') : l.okVd === false ? tOut('aşıldı') : tOut('Kontrol edilemedi')]);
  }
  rows.push([]);
  rows.push([tOut('Kaynaklar'), 'S kVA', 'P kW', 'Q kvar', 'cos φ', 'I1 A', 'I2 A', 'I3 A', 'IN A', tOut('yüklenme %'), tOut('iç kayıp kW')]);
  for (const s of S.sources.values()) rows.push([s.name, fx(s.kVA, 2), fx(s.P, 3), fx(s.Q, 3), fx(s.cos, 3), fx(s.mag[0], 1), fx(s.mag[1], 1), fx(s.mag[2], 1), fx(s.In, 1), `${fx(s.loadingMax, 1)}${s.loadPhase ? ` (${s.loadPhase})` : ''}`, fx(s.loss.P / 1e3, 3)]);
  if (L.comp.length) {
    rows.push([]);
    rows.push([tOut('Kompanzasyon'), 'P kW', 'cos φ1', tOut('Qgerek kvar'), tOut('Qdevrede kvar'), tOut('kurulu kvar'), tOut('cos φ (sonra)'), tOut('Imax önce A'), tOut('Imax sonra A'), 'Sk MVA', 'h_r']);
    for (const c of L.comp) rows.push([c.name, fx(c.P, 2), fx(c.cos1, 3), fx(c.Qneed, 2), fx(c.Qsw, 2), fx(c.installed, 2), fx(c.cos2got, 3), fx(c.before?.I ? Math.max(...c.before.I) : null, 1), fx(c.after?.I ? Math.max(...c.after.I) : null, 1), fx(c.Sk, 2), fx(c.rez?.hr, 2)]);
  }
  rows.push([]);
  const t = L.totals;
  rows.push([tOut('Toplam'), tOut('Pyük {Pload} kW', { Pload: fx(t.Pload, 3) }), tOut('Qyük {Qload} kvar', { Qload: fx(t.Qload, 3) }), tOut('Pkayıp (dallar) {Ploss} kW', { Ploss: fx(t.Ploss, 3) }), tOut('Pkayıp (kaynak içi) {PlossSrc} kW', { PlossSrc: fx(t.PlossSrc, 3) }), tOut('Pkaynak {Psrc} kW', { Psrc: fx(t.Psrc, 3) })]);
  for (const i of L.issues) rows.push([tOut('Bulgu'), i.severity, toOut(i.text)]);
  return '﻿' + rows.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}

