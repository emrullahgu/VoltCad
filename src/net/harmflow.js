// Ağ çapında harmonik yük akışı ve frekans taraması (Dalga 2e-4) — saf mantık, DOM yok.
// Model: src/net/model.js (Katman 1) + src/net/opmodes.js (işletme modu) + src/net/loadflow.js buildLfNetwork (dal / kaynak
// empedansları). Çözüm: src/net/sparse.js (seyrek karmaşık LU; işçi: src/net/harmops.js → solver.worker.js).
// Filtreler: src/net/filters.js · Sınırlar ve emisyon tahsisi: src/net/harmlimits.js · Arayüz: src/ext/harmflow.js (HARMONIKAG)
// Belge: docs/features/harmflow.md · Testler: tests/harmflow*.test.js
//
// Yöntem — akım enjeksiyonu (her h için ayrı doğrusal çözüm, dengeli tek faz eşdeğeri):
//   Y(h)·V(h) = I(h)        I(h): doğrusal olmayan yüklerin harmonik akımları (Norton akım kaynağı), V(h): bara gerilimleri
//   Yük harmonik akımı      |Ih| = I1·(Ih/I1)·[%]/100,  I1 = |S|/(√3·Un) (dengeli eşdeğer; 1F yük üç faza eşit dağıtılmış kabul)
//                           açı (yalnız 'phasor' toplamada): θh = h·θ1 + θh,spektrum (θ1 = −φ1, spektrum açısı yoksa 0)
//   Kaynaklar (temel frekans EMK'sı harmonikte kısa devre): şebeke / trafo  Z(h) = R·kR(h) + j·h·X  (c = 1, K düzeltmesiz;
//                           loadflow.js sourceModel ile aynı R, X) · jeneratör  X"d·h, R = (RGf/X"d)·X"d · evirici: açık devre
//   Kablolar                Z(h) = R·kR(h) + j·h·X;  kR deri etkisi seçeneği:
//                             'iec60287' 1 + ys(h·f1):  xs² = 8π·f·10⁻⁷·ks / R′,  ys = xs⁴/(192 + 0,8·xs⁴) (xs ≤ 2,8),
//                                        −0,136 − 0,0177·xs + 0,0563·xs² (2,8 < xs ≤ 3,8), 0,354·xs − 0,733 (xs > 3,8)
//                                        (IEC 60287-1-1 2.1.2; ks = 1 yuvarlak iletken; yakınlık etkisi ihmal)
//                             'sqrt'     √h (yaygın yaklaşım) · 'none' sabit R (sönüm en az: en kötü durum)
//   Kondansatör             Z(h) = −j·Xc/h, Xc = U²/Qc · filtre kolu Z(h) = R + j(h·XL − Xc/h) (src/net/filters.js)
//   Doğrusal yük (isteğe bağlı sönüm) paralel R = U²/P ∥ j·h·X, X = U²/Q · motor (isteğe bağlı) Z = X″/10 + j·h·X″, X″ = x″·U²/S
//   3'ün katı harmonikler ('zero' seçeneği): sıfır bileşen yolu — kablo Z0,eş = Zfaz + 3·Znötr, trafo yalnız ZT (Dyn: üçgen
//                           sargı OG tarafını ayırır), üçgen bağlı kondansatör / filtre / 3F yük devre dışı.
//   Toplama (birden çok kaynak): 'arith' Σ|·| (aynı faz açısı: en kötü durum) · 'iec' (Σ|·|^α)^(1/α), α = IEC TR 61000-3-6
//                           toplama üssü (h < 5: 1; 5–10: 1,4; > 10: 2) · 'phasor' karmaşık süperpozisyon (açı verisiyle)
//   Çıktılar  THDv = √ΣVh² / U1 (U1 = Un/√3 anma) · THDi = √ΣIh² / I1 · Irms = √(I1² + ΣIh²) · K = Σ(Ih/I1)²h² / Σ(Ih/I1)² (h ≥ 1;
//             UL 1561 K-faktörü = IEEE C57.110 FHL) · IN = 3·√Σ I3k² (dengeli 3F4T; 1F devre dalında IN = Ifaz)
//   Frekans taraması: birim akım enjeksiyonu ile sürüş noktası empedansı |Zkk(h)| (Zbus köşegeni, ters alınmadan); yerel tepe =
//             paralel rezonans, yerel çukur = seri rezonans (parabolik ara değer).
import { SparseBuilder, luFactor, luSolve, refactor, zbusView, SingularError } from './sparse.js';
import { CVec } from './cplx.js';
import { judge } from '../verdict.js';
import { buildLfNetwork, normalizeLfSettings, sourceModel, runLoadFlow, pickMode } from './loadflow.js';
import { sourceZUnknown } from './eksikboy.js';
import { topology } from './opmodes.js';
import { resolveBus } from './model.js';
import { idealSpectrum, H_MAX } from '../harmonics.js';
import { designFilter, capacitorDuty } from './filters.js';
import {
  getLimits, voltageLimit, currentClass, currentLimit, currentApplies, alphaOf, levelOf, planningLevel, planningThd, emissionAllocation,
} from './harmlimits.js';
import { t, numLocale, localeNum } from '../i18n.js';
import * as i18n from '../i18n.js';

const SQ3 = Math.sqrt(3);
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v) => { const x = num(v); return x != null && x > 0 ? x : null; };
const str = (v) => (v == null ? '' : String(v).trim());
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));

export const HF_VERSION = 1;
export const LAWS = { arith: t('Aritmetik (aynı faz açısı — en kötü durum)'), iec: t('IEC TR 61000-3-6 toplama yasası (α)'), phasor: t('Fazör (spektrum açılarıyla)') };
export const SKIN = { iec60287: t('Deri etkisi IEC 60287-1-1 (ys)'), sqrt: t('R·√h (yaklaşık)'), none: t('Sabit R (sönüm yok sayılır)') };
export const TRIPLEN = { zero: t('3k: sıfır bileşen yolu (Z0 = Zf + 3Zn, Dyn trafo)'), pos: t('3k: pozitif bileşen empedansı') };
/** Yerleşik spektrumlar (TEORİ — gerçek spektrum üretici / ölçüm verisidir) */
export const BUILTIN_SPECTRA = {
  '6p': { name: t('İdeal 6 darbeli konvertör (teori: h = 6k ± 1, 1/h)'), pct: idealSpectrum(6) },
  '12p': { name: t('İdeal 12 darbeli konvertör (teori: h = 12k ± 1, 1/h)'), pct: idealSpectrum(12) },
};
/** Standart başvurular (yalnız numara / ad; metin kopyalanmadı) */
export const HF_REFS = {
  method: t('Akım enjeksiyonu yöntemi; seyrek karmaşık LU'),
  skin: t('IEC 60287-1-1:2006+A1:2014 2.1.2 (deri etkisi katsayısı ys)'),
  ieee519: t('IEEE 519-2022 5.1 Tablo 1 (gerilim), 5.2 Tablo 2 (akım, TDD)'),
  iec: t('IEC TR 61000-3-6:2008 (planlama seviyeleri, toplama yasası, aşama 2 emisyon tahsisi)'),
  ieee18: t('IEEE 18-2012 (kondansatör sürekli sınırları), IEEE 1531-2020 (filtre uygulama kılavuzu)'),
  k: t('UL 1561 K-faktörü / IEEE C57.110-2018 FHL'),
};

/** Varsayılan ayarlar (değiştirilebilir; standart değeri değildir) */
export const HF_DEFAULTS = Object.freeze({
  version: HF_VERSION,
  mode: null, f1: 50, hmax: 50,
  law: 'arith', skin: 'iec60287', srcR: 'const', triplen: 'zero', capConn: 'delta',
  loadDamping: false, motorX2: 0,
  useLf: true, useLfComp: true, lfCompP: 0,
  byKind: {}, loads: {}, spectra: [], inj: [], filters: [],
  pcc: null, IL: null, profile: 'ieee519-2022', iecProfile: 'iec61000-3-6-planlama', userLimits: [],
  emission: { on: false, Si: null, St: null, T: 1, level: '', usLevel: '' },
  scan: { from: 1, to: 50, step: 0.05, auto: true },
  report: true,
});

const normSpec = (o, hmax = H_MAX) => {
  const pct = {}, ang = {};
  if (o?.pct && typeof o.pct === 'object') for (const [k, v] of Object.entries(o.pct)) { const h = Math.round(+k), x = num(v); if (h >= 2 && h <= hmax && x > 0) pct[h] = x; }
  if (o?.ang && typeof o.ang === 'object') for (const [k, v] of Object.entries(o.ang)) { const h = Math.round(+k), x = num(v); if (h >= 2 && h <= hmax && x != null) ang[h] = x; }
  return { pct, ang };
};

/** Ayarları doğrular / tamamlar (girdi değişmez) */
export function normalizeHfSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const D = HF_DEFAULTS;
  const hmax = Math.max(2, Math.min(H_MAX, Math.round(num(o.hmax, D.hmax))));
  const r = {
    version: HF_VERSION,
    mode: o.mode == null || o.mode === '' ? null : String(o.mode),
    f1: pos(o.f1) ?? D.f1, hmax,
    law: LAWS[o.law] ? o.law : D.law, skin: SKIN[o.skin] ? o.skin : D.skin, srcR: o.srcR === 'sqrt' ? 'sqrt' : 'const',
    triplen: TRIPLEN[o.triplen] ? o.triplen : D.triplen, capConn: o.capConn === 'star' ? 'star' : 'delta',
    loadDamping: !!o.loadDamping, motorX2: Math.max(0, Math.min(60, num(o.motorX2, 0))),
    useLf: o.useLf !== false, useLfComp: o.useLfComp !== false, lfCompP: Math.max(0, Math.min(30, num(o.lfCompP, 0))),
    byKind: {}, loads: {}, spectra: [], inj: [], filters: [],
    pcc: str(o.pcc) || null, IL: pos(o.IL),
    profile: str(o.profile) || D.profile, iecProfile: str(o.iecProfile) || D.iecProfile,
    userLimits: Array.isArray(o.userLimits) ? o.userLimits.filter((p) => p && typeof p === 'object' && p.id) : [],
    emission: {
      on: !!o.emission?.on, Si: pos(o.emission?.Si), St: pos(o.emission?.St), T: num(o.emission?.T, 1) >= 0 ? num(o.emission?.T, 1) : 1,
      level: ['MV', 'HV'].includes(o.emission?.level) ? o.emission.level : '', usLevel: ['MV', 'HV', 'none'].includes(o.emission?.usLevel) ? o.emission.usLevel : '',
    },
    scan: {
      from: Math.max(0.5, num(o.scan?.from, 1)), to: Math.min(100, Math.max(1.5, num(o.scan?.to, hmax))),
      step: Math.min(1, Math.max(0.005, num(o.scan?.step, 0.05))), auto: o.scan?.auto !== false,
    },
    report: o.report !== false,
  };
  const ids = new Set(Object.keys(BUILTIN_SPECTRA));
  for (const s of Array.isArray(o.spectra) ? o.spectra : []) {
    const id = str(s?.id);
    if (!/^[\w.-]{1,40}$/.test(id) || ids.has(id) || id === 'none') continue;
    ids.add(id);
    r.spectra.push({ id, name: str(s.name) || id, ...normSpec(s), // tam saklanır; hmax yalnız hesapta (resolveSpectrum) uygulanır
      note: str(s.note) });
  }
  const specOk = (v) => v === 'none' || v === 'ext' || ids.has(v);
  if (o.byKind && typeof o.byKind === 'object') for (const [k, v] of Object.entries(o.byKind)) if (specOk(v) && v !== 'ext') r.byKind[k] = v;
  if (o.loads && typeof o.loads === 'object') for (const [k, v] of Object.entries(o.loads)) if (v && specOk(v.spec)) r.loads[k] = { spec: v.spec };
  // tanımı silinmiş spektrum: yük sessizce doğrusal sayılmasın (hesapta bildirilir)
  const lost = Object.entries({ ...(o.lostLoads || {}), ...Object.fromEntries(Object.entries(o.loads || {}).map(([k, v]) => [k, str(v?.spec)])) }).filter(([k, s]) => str(s) && !r.loads[k] && !specOk(s));
  if (lost.length) r.lostLoads = Object.fromEntries(lost);
  const lostK = Object.entries(o.lostKind || {}).filter(([k, s]) => str(s) && !Object.hasOwn(o.byKind || {}, k)); // dropSpectrum yazar; türe yeni seçim yapılınca düşer
  if (lostK.length) r.lostKind = Object.fromEntries(lostK);
  for (const j of Array.isArray(o.inj) ? o.inj : []) {
    if (!j || !str(j.bus)) continue;
    const gone = !!j.lost && !specOk(j.spec); // dropSpectrum yazar; yeni seçim yapılınca ya da spektrum geri gelince düşer
    r.inj.push({ bus: str(j.bus), name: str(j.name) || 'Enjeksiyon', I1: pos(j.I1), P: pos(j.P), cos: Math.min(1, Math.max(0.05, num(j.cos, 1))), spec: gone || (specOk(j.spec) && j.spec !== 'ext') ? j.spec : '6p', on: j.on !== false, ...(gone ? { lost: true } : {}) });
  }
  for (const f of Array.isArray(o.filters) ? o.filters : []) {
    if (!f || !str(f.bus)) continue;
    const type = ['cap', 'detuned', 'tuned'].includes(f.type) ? f.type : 'detuned';
    r.filters.push({ bus: str(f.bus), name: str(f.name) || '', type, Qeff: pos(f.Qeff), p: pos(f.p), hn: pos(f.hn), q: pos(f.q), Ur: pos(f.Ur), on: f.on !== false });
  }
  return r;
}

/** Kullanıcı spektrumunu siler; onu kullanan yük türleri "bulunamadı" olarak işaretlenir (yükler sessizce doğrusal sayılmasın) */
export function dropSpectrum(st, id) {
  st.spectra = (st.spectra || []).filter((s) => s.id !== id);
  for (const [k, v] of Object.entries(st.byKind || {})) if (v === id) { delete st.byKind[k]; (st.lostKind ||= {})[k] = id; }
  for (const j of st.inj || []) if (j.spec === id) j.lost = true;
}

/** Spektrum çözümleme: yerleşik / kullanıcı / dış kaynak (getHarmonics profili) → {pct, ang, name} | null */
export function resolveSpectrum(id, st, ext = null) {
  if (!id || id === 'none') return null;
  if (id === 'ext') return ext?.spectrum ? { name: ext.label || t('HARMONIK profili'), ...normSpec({ pct: ext.spectrum }, st.hmax) } : null;
  const b = BUILTIN_SPECTRA[id];
  if (b) return { name: b.name, pct: Object.fromEntries(Object.entries(b.pct).filter(([h]) => +h <= st.hmax)), ang: {} };
  const u = (st.spectra || []).find((s) => s.id === id);
  return u ? { name: u.name, ...normSpec(u, st.hmax) } : null;
}

// ---- d3c/vfdload ----
/** VFD varsayılan spektrumu (src/net/model.js VFD_DEFAULTS.spec ile aynı anahtar) */
export const VFD_SPEC_DEFAULT = '6p';
/** Tek fazlı (1F) VFD varsayılan spektrumunun anahtarı (yalnız VFD varsayılanı; BUILTIN_SPECTRA'ya eklenmez — kullanıcı spektrum kimlikleriyle çakışmasın) */
export const VFD_SPEC_1F = '1p';
/**
 * İdeal tek fazlı diyot köprüsü (TEORİ): sonsuz endüktanslı DC tarafı ve anlık komütasyonla şebeke akımı kare dalgadır;
 * Fourier açılımında yalnız tek harmonikler bulunur, Ih/I1 = 1/h (h = 3, 5, 7, 9 …; 3'ün katları DAHİL). 6 darbeli
 * köprüden farkı 3. / 9. … harmoniklerdir (tek fazlı köprüde dengeleyici faz kayması yok). Kapasitif DC ara devreli gerçek
 * sürücüde 3. harmonik genellikle daha büyüktür — üretici / ölçüm verisi esastır.
 */
export function singlePhaseBridgeSpectrum(hmax = H_MAX) {
  const out = {};
  for (let h = 3; h <= hmax; h += 2) out[h] = 100 / h;
  return out;
}
const SPEC_1F_NAME = t('İdeal tek fazlı köprü (teori: tek h, 1/h)');
/**
 * Spektrumu atanmamış sürücülü (VFD) yükün spektrumu: yük satırı vfdSpec (model vfd.spec) → çözülemezse yerleşik varsayılan:
 * 3F yükte ideal 6 darbeli, tek fazlı (single) yükte ideal tek fazlı köprü (3. harmonik dahil).
 * vfd.spec === 'none' → kaynak değil (null). Yerleşik spektrum "teori" olarak işaretlenir.
 * @param {{spec, specSet}} vfd · @param {{single?: boolean}} [o] · @returns {{spec, sp: {name, pct, ang}, theory: boolean}|null}
 */
export function vfdSpectrum(vfd, st, name = '', id = null, issue = null, { single = false } = {}) {
  if (!vfd || vfd.spec === 'none') return null;
  const def = () => (single ? { name: SPEC_1F_NAME, pct: singlePhaseBridgeSpectrum(st?.hmax ?? H_MAX), ang: {} } : resolveSpectrum(VFD_SPEC_DEFAULT, st));
  const defId = single ? VFD_SPEC_1F : VFD_SPEC_DEFAULT;
  let spec, sp, fromRow = false;
  if (vfd.spec && vfd.specSet !== false) { // specSet açıkça false → satırda spektrum yok (model VFD_DEFAULTS.spec yer tutucusu)
    spec = vfd.spec;
    sp = resolveSpectrum(spec, st);
    fromRow = true;
    if (!sp || !Object.keys(sp.pct).length) {
      fromRow = false;
      if (issue) issue('vfdSpecMissing', 'warn', t('{v1}: VFD spektrumu "{spec}" tanımlı değil — yerleşik {v2} (teori) spektrum kullanıldı', { v1: name || id, spec, v2: single ? t('tek fazlı köprü') : t('6 darbeli') }), id ? [id] : []);
      spec = defId; sp = def();
    }
  } else { spec = defId; sp = def(); }
  if (!sp) return null;
  const theory = fromRow ? !!BUILTIN_SPECTRA[spec] : true; // varsayılanlar her zaman yerleşik (teori)
  return { spec, sp: { ...sp, name: `${sp.name} — VFD ${fromRow ? t('yük satırı') : t('varsayılanı')}${theory ? ' (teori)' : ''}` }, theory };
}

// ---------------------------------------------------------------- deri etkisi
/** IEC 60287-1-1 2.1.2 deri etkisi katsayısı ys (f [Hz], R′ [Ω/m] işletme sıcaklığında DC, ks) */
export function skinYs(f, Rp, ks = 1) {
  if (!(f > 0) || !(Rp > 0)) return 0;
  const xs2 = (8 * Math.PI * f * 1e-7 * ks) / Rp;
  const xs = Math.sqrt(xs2);
  if (xs <= 2.8) { const x4 = xs2 * xs2; return x4 / (192 + 0.8 * x4); }
  if (xs <= 3.8) return -0.136 - 0.0177 * xs + 0.0563 * xs2;
  return 0.354 * xs - 0.733;
}

// ---------------------------------------------------------------- ağ kurulumu
/**
 * Ağ modeli + mod topolojisinden harmonik ağı (düz veri; işçiye gönderilebilir).
 * @param {object} M buildNetModel · @param {object} T topology(M, mode) · @param {object} st normalizeHfSettings
 * @param {{lfSettings?, lookup?, panelRes?, lf?: object (runLoadFlow sonucu), profiles?: Map(loadId → {spectrum, label})}} o
 * @returns {object} hnet {f1, hmax, opts, nodes, series, shunts, injections, fund, ILsrc, pcc, issues}
 */
export function buildHarmNetwork(M, T, st = normalizeHfSettings(), { lfSettings = {}, lookup = null, panelRes = null, lf = null, profiles = null } = {}) {
  const issues = [];
  const issue = (code, severity, text, ids = []) => issues.push({ code, severity, text, ids, source: 'harmflow' });
  const lst = normalizeLfSettings(lfSettings);
  const B = buildLfNetwork(M, T, lst, { lookup, panelRes });
  issues.push(...B.issues.filter((i) => i.severity === 'unchecked'));
  const net = B.net;
  const Un = new Map(net.nodes.map((n) => [n.id, pos(n.Un) ?? 400]));
  const nodes = net.nodes.map((n) => ({ id: n.id, name: n.name || n.id, Un: Un.get(n.id), kind: M.nodes.get(n.id)?.kind || 'bus', on: T.energized.has(n.id), missing: B.missing.get(n.id) || [] }));
  const series = net.branches.map((b) => {
    const m = b.meta || {};
    const L = pos(m.L), n = Math.max(1, num(m.n, 1));
    const s = { id: b.id, a: b.a, b: b.b, name: b.name || b.id, kind: b.kind, R: b.Z.re, X: b.Z.im, Rn: (b.Zn || b.Z).re, Xn: (b.Zn || b.Z).im, three: m.three !== false, panel: m.panel || null };
    if (L && s.R > 0) { s.rp = (s.R * n) / L; s.rpn = s.Rn > 0 ? (s.Rn * n) / L : s.rp; }
    return s;
  });
  const shunts = [], atlanan = []; // atlanan: etkin olduğu hâlde verisi eksik diye ağa giremeyen elemanlar (sonuç onlarsız "uygun" sayılmaz)
  // kaynaklar
  for (const s of net.sources) {
    const n = M.nodes.get(s.id);
    const kind = n?.srcKind || s.meta?.kind;
    const p = n?.params || {};
    const sh = { id: `S:${s.id}`, node: s.id, name: s.name || s.id, kind: 'source', srcKind: kind, conn: 'star' };
    if (kind === 'grid' || kind === 'mvtrafo' || kind === 'trafo') {
      sh.R = s.Z.re; sh.X = s.Z.im;
      const t = kind === 'mvtrafo' ? sourceModel({ ...n, srcKind: 'trafo' }).Z : s.Z;
      sh.R0 = kind === 'grid' ? sh.R : t.re; sh.X0 = kind === 'grid' ? sh.X : t.im;
      if (!(Math.hypot(sh.R, sh.X) > 0)) { sh.ground = true; issue('idealSource', 'info', i18n.t('{name}: kaynak empedansı yok (S"kQ / trafo verisi eksik) — harmonik gerilimi kaynak barasında ≈ 0 kabul edildi (iyimser; PCC denetimi yapılamaz)', { name: sh.name }), [s.id]); }
      else if (sourceZUnknown(n, s.Z)) { sh.partial = true; issue('idealSource', 'info', i18n.t('{name}: trafo Sr / uk girilmemiş, yalnız OG şebekesinin empedansı hesaba girdi; harmonik gerilimi olduğundan küçük', { name: sh.name }), [s.id]); }
      if (kind === 'grid') sh.note = i18n.t('şebeke (Z0 bilinmiyor: 3k için Z1 kullanıldı)');
    } else if (kind === 'gen') {
      const Ur = pos(p.Ur) ?? 400, Sr = pos(p.Sr), xd = pos(p.xd2);
      if (Sr && xd) { sh.X = (xd / 100) * (Ur * Ur) / (Sr * 1e3); sh.R = (num(p.RGX) >= 0 ? +p.RGX : 0.15) * sh.X; sh.R0 = sh.R; sh.X0 = sh.X; sh.note = t('jeneratör X"d·h (negatif bileşen ≈ X"d kabulü)'); }
      else { issue('genData', 'warn', t('{name}: jeneratör Sr / x"d eksik — harmonik empedansı yok sayıldı (açık devre)', { name: sh.name }), [s.id]); if (series.some((b) => b.a === s.id || b.b === s.id)) atlanan.push(t('{name}: kaynak verisi yok', { name: sh.name })); continue; }
    } else {
      issue('inverterOpen', 'info', t('{name}: evirici kaynak harmonik için açık devre (yüksek empedans) kabul edildi', { name: sh.name }), [s.id]);
      continue;
    }
    shunts.push(sh);
  }
  // kompanzasyon / filtreler
  const addFilter = (busRef, spec, label, origin) => {
    const k = resolveBus(M, busRef);
    if (!k) { issue('filterBus', 'warn', t('{label}: bara "{busRef}" modelde yok — yok sayıldı', { label, busRef })); atlanan.push(t('kondansatör / filtre girdisi eksik: {list}', { list: label })); return; }
    if (!T.energized.has(k)) { issue('filterBus', 'info', t('{label}: {v1} bu modda enerjisiz — yok sayıldı', { label, v1: M.nodes.get(k)?.name }), [k]); return; }
    const F = designFilter({ ...spec, U: Un.get(k) ?? 400, f1: st.f1 });
    if (!F.ok) { issue('filterData', 'warn', `${label}: ${F.errors.join('; ')}`, [k]); atlanan.push(t('kondansatör / filtre girdisi eksik: {list}', { list: label })); return; }
    shunts.push({ id: `F:${shunts.length}:${k}`, node: k, name: label, kind: 'filter', type: F.type, conn: st.capConn, Xc: F.Xc, XL: F.XL, R: F.R, F, origin });
  };
  st.filters.forEach((f, i) => { if (f.on) addFilter(f.bus, f, f.name || `${{ cap: t('Kondansatör'), detuned: t('Filtreli kademe'), tuned: t('Filtre') }[f.type]} ${i + 1} (${f.bus})`, 'user'); });
  if (st.useLfComp && Array.isArray(lf?.comp)) {
    for (const c of lf.comp) if (c.Qsw > 0) addFilter(c.bus, { type: st.lfCompP > 0 ? 'detuned' : 'cap', Qeff: c.Qsw, p: st.lfCompP || null }, `${c.name} kompanzasyonu (YUKAKISI, ${nf(c.Qsw, 1)} kvar)`, 'lf');
  }
  // yükler: harmonik kaynağı ya da (isteğe bağlı) doğrusal sönüm
  const injections = [], fund = [], vfdAuto = [], lost = [];
  let undef = 0; // spektrumu hiç atanmamış yük
  for (const l of net.loads) {
    if (!T.energized.has(l.node)) continue;
    const U = Un.get(l.node) ?? 400;
    const P = l.P || 0, Q = l.Q || 0, S = Math.hypot(P, Q);
    if (!(S > 0)) continue;
    const I1 = (S * 1e3) / (SQ3 * U), phi1 = Math.atan2(Q, P);
    fund.push({ node: l.node, I1, ang: -phi1 });
    const kind = l.meta?.kind || '';
    let a = st.loads[l.id]?.spec ?? st.lostLoads?.[l.id] ?? (profiles?.get?.(l.id) ? 'ext' : null) ?? st.byKind[kind] ?? st.lostKind?.[kind] ?? null;
    let sp = resolveSpectrum(a, st, profiles?.get?.(l.id));
    const name = `${l.meta?.name || l.id}${l.meta?.desc ? ' ' + l.meta.desc : ''}`;
    if (a != null && a !== 'none' && !sp) lost.push(`${name} (${a === 'ext' ? 'HARMONIK' : a})`);
    if (a == null) undef++;
    let vx = null; // d3c/vfdload: spektrum atanmamış VFD yükü → yük satırı / varsayılan (6 darbeli, teori) spektrumla kaynak
    if (a == null && l.meta?.vfd) { vx = vfdSpectrum(l.meta.vfd, st, name, l.id, issue, { single: l.conn !== '3F' }); if (vx) { a = vx.spec; sp = vx.sp; } }
    if (sp && Object.keys(sp.pct).length) { injections.push({ id: l.id, node: l.node, name, I1, phi1, pct: sp.pct, ang: sp.ang, spec: a, specName: sp.name, kind, ...(vx ? { vfd: true, theory: vx.theory } : {}) }); if (vx) vfdAuto.push(name); continue; }
    if (st.motorX2 > 0 && kind === 'motor') { const Xm = (st.motorX2 / 100) * (U * U) / (S * 1e3); shunts.push({ id: `D:${l.id}`, node: l.node, name, kind: 'motor', conn: 'delta', R: Xm / 10, X: Xm }); }
    else if (st.loadDamping && P > 0) shunts.push({ id: `D:${l.id}`, node: l.node, name, kind: 'load', conn: l.conn === '3F' ? 'delta' : 'star', Rp: (U * U) / (P * 1e3), Xp: Q > 0 ? (U * U) / (Q * 1e3) : null });
  }
  const injEksik = (j) => atlanan.push(t('harmonik enjeksiyonu girdisi eksik: {list}', { list: j.name }));
  st.inj.forEach((j, i) => {
    if (!j.on) return;
    const k = resolveBus(M, j.bus);
    if (!k) injEksik(j); // bilinen ama bu modda enerjisiz bara eksik girdi değildir
    if (!k || !T.energized.has(k)) { issue('injBus', 'warn', t('{name}: bara "{bus}" {v1} — enjeksiyon yok sayıldı', { name: j.name, bus: j.bus, v1: k ? t('enerjisiz') : t('modelde yok') }), k ? [k] : []); return; }
    const U = Un.get(k) ?? 400;
    const I1 = j.I1 ?? (j.P ? (j.P * 1e3) / (SQ3 * U * j.cos) : null);
    const sp = resolveSpectrum(j.spec, st);
    if (I1 && j.lost) { lost.push(`${j.name} (${j.spec})`); fund.push({ node: k, I1, ang: -Math.acos(j.cos) }); return; }
    if (!I1 || !sp) { issue('injData', 'warn', t('{name}: I1 (ya da P) ve spektrum gerekli', { name: j.name }), [k]); injEksik(j); return; }
    const phi1 = Math.acos(j.cos);
    injections.push({ id: `J:${i}`, node: k, name: j.name, I1, phi1, pct: sp.pct, ang: sp.ang, spec: j.spec, specName: sp.name, kind: 'inj' });
    fund.push({ node: k, I1, ang: -phi1 });
  });
  for (const sh of shunts) if (sh.kind === 'filter') fund.push({ node: sh.node, I1: sh.F.I1, ang: Math.PI / 2 });
  if (vfdAuto.length) issue('vfdSpectrum', 'info', t('{length} sürücülü (VFD) yük, spektrum atanmadığı için yük satırındaki / varsayılan spektrumla harmonik kaynağı alındı (yerleşik spektrumlar TEORİDİR; üretici / ölçüm verisi esastır): {v1}{v2}', { length: vfdAuto.length, v1: vfdAuto.slice(0, 8).join(', '), v2: vfdAuto.length > 8 ? ' …' : '' }));
  if (lost.length) issue('spectrumLost', 'unchecked', t('Atanmış spektrumu bulunamayan yük doğrusal hesaplandı, sınırlar kontrol edilemez: {list}. Spektrumu yeniden atayın', { list: lost.join(', ') }));
  const gaps = lost.length ? [t('yük spektrumu bulunamadı: {list}', { list: lost.join(', ') })] : [];
  gaps.push(...atlanan);
  if (!injections.length && undef) gaps.push(t('harmonik kaynağı atanmamış'));
  if (!injections.length) issue('noInjection', 'info', t('Harmonik kaynağı atanmış yük yok — yük spektrumlarını (tür ya da devre bazında) ya da bara enjeksiyonu tanımlayın'));
  // yük akışından yalnız kaynak akımı (IEEE 519 IL varsayılanı: eşzamanlılık katsayılı en büyük talep yaklaşığı)
  let ILsrc = null;
  if (st.useLf && lf?.converged && lf?.S?.sources) { // useLfComp tek başına yük akışını çalıştırır ama IL'yi değiştirmez
    ILsrc = {};
    for (const s of lf.S.sources.values()) if (s.mag) ILsrc[s.id] = (s.mag[0] + s.mag[1] + s.mag[2]) / 3;
  }
  // PCC: seçilen kaynak; yoksa proje kaynağı; yoksa ilk empedanslı kaynak
  const pccWant = st.pcc ? (M.nodes.has(st.pcc) ? st.pcc : M.nodes.has(`SRC:${st.pcc}`) ? `SRC:${st.pcc}` : null) : M.defaultSource;
  const pccSh = shunts.find((s) => s.kind === 'source' && s.node === pccWant) || shunts.find((s) => s.kind === 'source' && !s.ground);
  return {
    f1: st.f1, hmax: st.hmax,
    opts: { law: st.law, skin: st.skin, srcR: st.srcR, triplen: st.triplen },
    nodes, series, shunts, injections, fund, ILsrc, gaps, pcc: pccSh ? pccSh.id : null, issues,
  };
}

// ---------------------------------------------------------------- çözücü hazırlığı
/** Sıfır empedanslı dal / ideal kaynak için sayısal empedans tabanı [Ω] (akımları hesaplanabilsin diye birleştirilmez) */
export const Z_FLOOR = 1e-7;
/** Dönüş yolu (şönt eleman) olmayan adaları ayırır; matris dizinleri (-2: yüzen, hesap dışı) */
export function prepareHarm(hnet) {
  const nodes = hnet.nodes, n = nodes.length;
  const at = new Map(nodes.map((x, i) => [x.id, i]));
  const adj = Array.from({ length: n }, () => []);
  for (const s of hnet.series) {
    const a = at.get(s.a), b = at.get(s.b);
    if (a == null || b == null || a === b) continue;
    adj[a].push(b); adj[b].push(a);
  }
  const hasShunt = new Uint8Array(n);
  for (const sh of hnet.shunts) { const i = at.get(sh.node); if (i != null) hasShunt[i] = 1; }
  const seen = new Uint8Array(n), ok = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (seen[i]) continue;
    const stack = [i], members = [];
    seen[i] = 1;
    let ret = false;
    while (stack.length) {
      const x = stack.pop();
      members.push(x);
      if (hasShunt[x]) ret = true;
      for (const y of adj[x]) if (!seen[y]) { seen[y] = 1; stack.push(y); }
    }
    if (ret) for (const x of members) ok[x] = 1;
  }
  const idx = new Int32Array(n);
  let m = 0;
  const floating = [];
  for (let i = 0; i < n; i++) {
    if (!ok[i]) { idx[i] = -2; floating.push(nodes[i].id); continue; }
    idx[i] = m++;
  }
  return { at, idx, m, floating };
}

// ---------------------------------------------------------------- eleman empedansları
const kSkin = (rp, h, f1, mode) => (mode === 'none' ? 1 : mode === 'sqrt' ? Math.sqrt(h) : rp > 0 ? 1 + skinYs(h * f1, rp) : 1);
/** Seri dal Z(h) {re, im}; seq0: sıfır bileşen eşdeğeri (Zf + 3·Zn) */
export function seriesZ(s, h, { f1 = 50, skin = 'iec60287' } = {}, seq0 = false) {
  let re = (s.R || 0) * kSkin(s.rp, h, f1, skin), im = h * (s.X || 0);
  if (seq0) { re += 3 * (s.Rn || 0) * kSkin(s.rpn, h, f1, skin); im += 3 * h * (s.Xn || 0); }
  if (!(Math.hypot(re, im) > 0)) re = Z_FLOOR; // sıfır empedanslı dal (kuplaj, kablosuz giriş)
  return { re, im };
}
/** Şönt eleman admitansı y(h) [S] {re, im} ya da null (bu mertebede yol yok) */
export function shuntY(sh, h, { srcR = 'const' } = {}, seq0 = false) {
  if (seq0 && sh.conn === 'delta') return null;
  const inv = (re, im) => { const d = re * re + im * im; return d > 0 ? { re: re / d, im: -im / d } : null; };
  if (sh.kind === 'source') {
    if (sh.ground) return inv(Z_FLOOR, 0); // ideal kaynak: bara harmonik gerilimi ≈ 0, akım hesaplanır
    const z0 = seq0 && Math.hypot(sh.R0 || 0, sh.X0 || 0) > 0; // sıfır bileşen verisi yoksa pozitif bileşen
    const R = z0 ? sh.R0 : sh.R, X = z0 ? sh.X0 : sh.X;
    return inv((R || 0) * (srcR === 'sqrt' ? Math.sqrt(h) : 1), h * (X || 0));
  }
  if (sh.kind === 'filter') {
    let im = h * (sh.XL || 0) - sh.Xc / h;
    const re = sh.R || 0;
    if (!(Math.hypot(re, im) > 1e-12 * sh.Xc)) im = 1e-12 * sh.Xc; // tam ayar, R = 0: sayısal taban
    return inv(re, im);
  }
  if (sh.kind === 'motor') return inv(sh.R || 0, h * sh.X);
  if (sh.kind === 'load') return { re: 1 / sh.Rp, im: sh.Xp ? -1 / (h * sh.Xp) : 0 };
  return null;
}
/** Şönt eleman Z(h) (rapor / PCC) */
export function shuntZ(sh, h, o = {}, seq0 = false) {
  const y = shuntY(sh, h, o, seq0);
  if (!y) return null;
  const d = y.re * y.re + y.im * y.im;
  return d > 0 ? { re: y.re / d, im: -y.im / d } : null;
}

function buildY(hnet, P, h, seq0, { onlySources = false } = {}) {
  const o = { f1: hnet.f1, ...hnet.opts };
  const B = new SparseBuilder(P.m);
  const ys = new Array(hnet.series.length);
  hnet.series.forEach((s, k) => {
    const i = P.idx[P.at.get(s.a)], j = P.idx[P.at.get(s.b)];
    if (i == null || j == null || i < 0 || j < 0 || i === j) { ys[k] = null; return; }
    const z = seriesZ(s, h, o, seq0);
    const d = z.re * z.re + z.im * z.im;
    if (!(d > 0)) { ys[k] = null; return; }
    const y = { re: z.re / d, im: -z.im / d };
    ys[k] = { i, j, y };
    if (i >= 0 && j >= 0) B.addAdmittance(i, j, y.re, y.im);
    else B.addAdmittance(i >= 0 ? i : j, -1, y.re, y.im);
  });
  const yh = new Array(hnet.shunts.length);
  hnet.shunts.forEach((sh, k) => {
    yh[k] = null;
    if (onlySources && sh.kind !== 'source') return;
    const i = P.idx[P.at.get(sh.node)];
    if (i == null || i < 0) return;
    const y = shuntY(sh, h, o, seq0);
    if (!y) return;
    yh[k] = { i, y };
    B.addAdmittance(i, -1, y.re, y.im);
  });
  // yalnız kaynaklı çözümde kaynaksız kalan düğümlere çok küçük iletkenlik (tekilliği önler; akımlar etkilenmez)
  if (onlySources) for (let i = 0; i < P.m; i++) B.add(i, i, 1e-12, 0);
  return { A: B.toCSC(), ys, yh };
}

const vAt = (x, i) => (i >= 0 ? [x.re[i], x.im[i]] : [0, 0]);

/** h mertebesinde harmonik akımlarını toplayan mertebeler (en az bir kaynakta Ih > 0) */
export function harmonicOrders(hnet) {
  const s = new Set();
  for (const j of hnet.injections) for (const h of Object.keys(j.pct)) { const k = +h; if (k >= 2 && k <= hnet.hmax) s.add(k); }
  return [...s].sort((a, b) => a - b);
}

/**
 * Harmonik yük akışı.
 * @param {object} hnet buildHarmNetwork çıktısı (düz veri)
 * @returns {{orders, V: {[node]: number[]}, I: {[series]: number[]}, Ish: {[shunt]: number[]}, I1: {[series]: number},
 *            I1sh: {[shunt]: number}, Zsrc: {[shunt]: number[]}, Zpcc1, floating, issues, solves}}
 *   Diziler h dizinlidir (0…hmax); büyüklükler: V faz-nötr [V], I faz [A] (dengeli eşdeğer)
 */
export function solveHarmonicFlow(hnet) {
  const P = prepareHarm(hnet);
  const issues = [];
  const H = hnet.hmax, law = hnet.opts.law;
  const orders = harmonicOrders(hnet);
  const V = {}, I = {}, Ish = {}, Zsrc = {};
  for (const nd of hnet.nodes) V[nd.id] = new Array(H + 1).fill(0);
  for (const s of hnet.series) I[s.id] = new Array(H + 1).fill(0);
  for (const sh of hnet.shunts) Ish[sh.id] = new Array(H + 1).fill(0);
  if (P.floating.length) issues.push({ code: 'floating', severity: 'info', text: t('{length} düğümün harmonik dönüş yolu yok (kaynaksız / empedanssız ada) — hesap dışı', { length: P.floating.length }), ids: P.floating.slice(0, 50), source: 'harmflow' });
  let solves = 0;
  for (const h of orders) {
    const seq0 = hnet.opts.triplen === 'zero' && h % 3 === 0;
    for (const sh of hnet.shunts) if (sh.kind === 'source') { const z = shuntZ(sh, h, hnet.opts, seq0); (Zsrc[sh.id] ||= new Array(H + 1).fill(null))[h] = z ? Math.hypot(z.re, z.im) : null; }
    const inj = hnet.injections.map((j) => {
      const mag = (j.I1 * (j.pct[h] || 0)) / 100;
      const i = P.idx[P.at.get(j.node)];
      if (!(mag > 0) || i == null || i < 0) return null;
      const th = law === 'phasor' ? h * -j.phi1 + ((j.ang?.[h] || 0) * Math.PI) / 180 : 0;
      return { i, re: -mag * Math.cos(th), im: -mag * Math.sin(th) }; // yükün çektiği akım → ağa enjeksiyon (−)
    }).filter(Boolean);
    if (!inj.length || !P.m) continue;
    const { A, ys, yh } = buildY(hnet, P, h, seq0);
    let F;
    try { F = luFactor(A); } catch (err) {
      if (err instanceof SingularError) { issues.push({ code: 'singular', severity: 'warn', text: t('h = {h}: ağ matrisi tekil (dönüş yolu yok ya da tam rezonans) — bu mertebe atlandı', { h }), ids: [], source: 'harmflow' }); continue; }
      throw err;
    }
    const a = law === 'iec' ? alphaOf(h) : 1;
    const nodeAcc = new Float64Array(hnet.nodes.length), brAcc = new Float64Array(hnet.series.length), shAcc = new Float64Array(hnet.shunts.length);
    const acc = (arr, k, re, im) => { const m = Math.hypot(re, im); arr[k] += a === 1 ? m : m ** a; };
    const accumulate = (x) => {
      hnet.nodes.forEach((nd, k) => { const i = P.idx[k]; if (i >= 0) acc(nodeAcc, k, x.re[i], x.im[i]); });
      ys.forEach((e, k) => { if (!e) return; const [ar, ai] = vAt(x, e.i), [br, bi] = vAt(x, e.j); const dr = ar - br, di = ai - bi; acc(brAcc, k, dr * e.y.re - di * e.y.im, dr * e.y.im + di * e.y.re); });
      yh.forEach((e, k) => { if (!e) return; const vr = x.re[e.i], vi = x.im[e.i]; acc(shAcc, k, vr * e.y.re - vi * e.y.im, vr * e.y.im + vi * e.y.re); });
    };
    if (law === 'phasor') {
      const b = new CVec(P.m);
      for (const q of inj) b.addAt(q.i, q.re, q.im);
      accumulate(luSolve(F, b)); solves++;
    } else {
      // aynı düğümdeki kaynaklar eş fazlı (θ = 0): katkılar |Z_ki|·mag ile orantılı → düğüm başına tek çözüm,
      // birleşik genlik (Σ mag^α)^(1/α) (α = 1: aritmetik toplam) — sonuç kaynak başına çözümle özdeştir
      const grp = new Map();
      for (const q of inj) grp.set(q.i, (grp.get(q.i) || 0) + (a === 1 ? -q.re : (-q.re) ** a));
      for (const [i, m] of grp) { const b = new CVec(P.m); b.set(i, -(a === 1 ? m : m ** (1 / a)), 0); accumulate(luSolve(F, b)); solves++; }
    }
    const fin = (v) => (a === 1 ? v : v ** (1 / a));
    hnet.nodes.forEach((nd, k) => { V[nd.id][h] = fin(nodeAcc[k]); });
    hnet.series.forEach((s, k) => { I[s.id][h] = fin(brAcc[k]); });
    hnet.shunts.forEach((sh, k) => { Ish[sh.id][h] = fin(shAcc[k]); });
  }
  // temel bileşen: yük ve kondansatör akımları fazör olarak, yalnız kaynak şöntleriyle (dal akımı = aşağı akış toplamı)
  const I1 = {}, I1sh = {};
  let Zpcc1 = null;
  if (P.m) {
    const { A, ys, yh } = buildY(hnet, P, 1, false, { onlySources: true });
    try {
      const F = luFactor(A);
      const b = new CVec(P.m);
      for (const f of hnet.fund) { const i = P.idx[P.at.get(f.node)]; if (i >= 0) b.addAt(i, -f.I1 * Math.cos(f.ang), -f.I1 * Math.sin(f.ang)); }
      const x = luSolve(F, b); solves++;
      ys.forEach((e, k) => { if (!e) return; const [ar, ai] = vAt(x, e.i), [br, bi] = vAt(x, e.j); const dr = ar - br, di = ai - bi; I1[hnet.series[k].id] = Math.hypot(dr * e.y.re - di * e.y.im, dr * e.y.im + di * e.y.re); });
      yh.forEach((e, k) => { if (!e) return; I1sh[hnet.shunts[k].id] = Math.hypot(x.re[e.i] * e.y.re - x.im[e.i] * e.y.im, x.re[e.i] * e.y.im + x.im[e.i] * e.y.re); });
    } catch (err) { if (!(err instanceof SingularError)) throw err; }
  }
  const pcc = hnet.shunts.find((s) => s.id === hnet.pcc);
  if (pcc) { const z = shuntZ(pcc, 1, hnet.opts, false); Zpcc1 = z ? Math.hypot(z.re, z.im) : null; }
  return { orders, V, I, Ish, I1, I1sh, Zsrc, Zpcc1, floating: P.floating, issues, solves };
}

// ---------------------------------------------------------------- frekans taraması
/** Yerel tepe / çukur bulma (parabolik ara değer; ölçek log|Z|). prom: komşu çukura / tepeye göre en küçük oran */
export function findResonances(hs, Z, { prom = 1.2 } = {}) {
  const out = [];
  const n = Z.length;
  const lz = Array.from(Z, (z) => Math.log(Math.max(z, 1e-300)));
  const refine = (i) => {
    const y0 = lz[i - 1], y1 = lz[i], y2 = lz[i + 1], d = y0 - 2 * y1 + y2;
    const dx = d !== 0 ? 0.5 * (y0 - y2) / d : 0;
    const step = hs[i + 1] - hs[i];
    return { h: hs[i] + Math.max(-1, Math.min(1, dx)) * step, Z: Math.exp(y1 - 0.25 * (y0 - y2) * Math.max(-1, Math.min(1, dx))) };
  };
  for (let i = 1; i < n - 1; i++) {
    const isMax = Z[i] > Z[i - 1] && Z[i] >= Z[i + 1];
    const isMin = Z[i] < Z[i - 1] && Z[i] <= Z[i + 1];
    if (!isMax && !isMin) continue;
    // belirginlik: iki yönde ilk karşı uç değere kadar
    let l = i, r = i;
    if (isMax) { while (l > 0 && Z[l - 1] <= Z[l]) l--; while (r < n - 1 && Z[r + 1] <= Z[r]) r++; }
    else { while (l > 0 && Z[l - 1] >= Z[l]) l--; while (r < n - 1 && Z[r + 1] >= Z[r]) r++; }
    const ratio = isMax ? Z[i] / Math.max(Z[l], Z[r]) : Math.min(Z[l], Z[r]) / Z[i];
    if (!(ratio >= prom)) continue;
    const p = refine(i);
    out.push({ type: isMax ? 'parallel' : 'series', h: p.h, Z: p.Z, ratio });
  }
  return out;
}

/**
 * Frekans taraması: düğüm(ler)in sürüş noktası empedansı |Zkk(h)| (pozitif bileşen).
 * @param {object} hnet @param {{from?, to?, step?, nodes?: string[], seq?: 'pos'|'zero', prom?}} o
 * @returns {{h: number[], series: [{id, name, Z: number[], R: number[], X: number[]}], resonances: object[], solves}}
 */
export function frequencyScan(hnet, { from = 1, to = null, step = 0.05, nodes = null, seq = 'pos', prom = 1.2 } = {}) {
  const P = prepareHarm(hnet);
  const t = to ?? hnet.hmax;
  const hs = [];
  for (let k = 0, h = from; h <= t + 1e-9 && k < 20000; k++, h = from + k * step) hs.push(+h.toFixed(6));
  const want = (nodes && nodes.length ? nodes : hnet.nodes.filter((n) => n.kind === 'bus' && n.on).map((n) => n.id))
    .map((id) => ({ id, k: P.at.get(id) })).filter((x) => x.k != null && P.idx[x.k] >= 0);
  const series = want.map(({ id, k }) => ({ id, name: hnet.nodes[k].name, Z: new Array(hs.length).fill(null), R: new Array(hs.length).fill(null), X: new Array(hs.length).fill(null) }));
  let F = null, solves = 0;
  if (P.m && want.length) {
    for (let q = 0; q < hs.length; q++) {
      const h = hs[q];
      const { A } = buildY(hnet, P, h, seq === 'zero');
      let ok = false;
      if (F) { try { ok = refactor(F, A); } catch { ok = false; } }
      if (!ok) { try { F = luFactor(A); } catch (err) { if (err instanceof SingularError) { F = null; continue; } throw err; } }
      const Zb = zbusView(F);
      want.forEach(({ k }, s) => { const z = Zb.diag(P.idx[k]); series[s].R[q] = z.R; series[s].X[q] = z.X; series[s].Z[q] = Math.hypot(z.R, z.X); solves++; });
    }
  }
  const resonances = [];
  for (const s of series) {
    const ok = s.Z.every((z) => z != null);
    if (!ok) continue;
    for (const r of findResonances(hs, s.Z, { prom })) resonances.push({ node: s.id, name: s.name, ...r, f: r.h * hnet.f1 });
  }
  return { h: hs, series, resonances, solves, f1: hnet.f1 };
}

// ---------------------------------------------------------------- değerlendirme
/**
 * Sonuç özetleri ve sınır denetimleri.
 * @returns {{buses, branches, caps, sources, pcc, emission, issues}}
 */
export function evaluateHarm(hnet, R, st = normalizeHfSettings(), { limits = null } = {}) {
  const issues = [...(hnet.issues || []), ...(R.issues || [])];
  const issue = (code, severity, text, ids = [], data = null) => issues.push({ code, severity, text, ids, source: 'harmflow', ...(data ? { data } : {}) });
  const user = limits || st.userLimits || [];
  const ieee = getLimits(st.profile, { user, kind: 'ieee519' });
  const iec = getLimits(st.iecProfile, { user, kind: 'iec61000-3-6' });
  const duty = getLimits('ieee18-2012-kondansator', { user, kind: 'capacitor-duty' });
  const H = hnet.hmax, orders = R.orders;
  // Empedansı bilinmeyen dal (0 Ω alınır): tek kaynaklı, şöntsüz ağda yalnız aşağısındaki baralar etkilenir; kondansatör,
  // sönüm ya da ikinci kaynak varsa akım paylaşımı ve rezonans bütün ağda değişir. Etkilenen yerde "uygun" denemez (null).
  // Kaynak empedansı da böyledir: 0 Ω kaynakta gerilim bozulması ≈ 0 çıkar, bu yüzden aşım yoksa hiçbir bara uygun sayılmaz.
  const srcMiss = [...(hnet.gaps || []), ...hnet.shunts.filter((s) => s.kind === 'source' && (s.ground || s.partial)).map((s) => t('{name}: kaynak verisi yok', { name: s.name }))];
  const allMiss = [...new Set([...srcMiss, ...hnet.nodes.flatMap((n) => (n.on && n.missing) || [])])];
  const coupled = hnet.shunts.some((s) => s.kind !== 'source') || hnet.shunts.length > 1;
  const missOf = (nd) => (coupled ? allMiss : [...srcMiss, ...(nd?.missing || [])]);
  const lower = (pass, unk) => (pass == null ? null : judge(pass, unk));
  const P = prepareHarm(hnet);
  const pccNode = hnet.shunts.find((s) => s.id === hnet.pcc)?.node ?? null;
  // baralar (kaynak düğümlerinden yalnız PCC)
  const buses = [];
  const noVlim = [], noPlan = []; // sınırı olmayan baralar: uygun denmez, aşağıda nedeniyle yazılır
  hnet.nodes.forEach((nd, k) => {
    if (nd.kind === 'load' || !nd.on || (nd.kind === 'source' && nd.id !== pccNode)) return;
    if (P.idx[k] === -2) return;
    const U1 = nd.Un / SQ3;
    const Vh = R.V[nd.id];
    let s = 0, worst = null;
    const pct = new Array(H + 1).fill(0);
    for (const h of orders) { const v = (Vh[h] / U1) * 100; pct[h] = v; s += v * v; if (!worst || v > worst.pct) worst = { h, pct: v }; }
    const THDv = Math.sqrt(s);
    const vl = ieee ? voltageLimit(ieee, nd.Un) : null;
    const lvl = iec ? levelOf(iec, nd.Un) : null;
    const badV = vl ? orders.filter((h) => pct[h] > vl.ind + 1e-9) : [];
    const planBad = lvl ? orders.filter((h) => { const L = planningLevel(iec, lvl, h); return L != null && pct[h] > L + 1e-9; }) : [];
    const pThd = lvl ? planningThd(iec, lvl) : null;
    const missing = missOf(nd), unk = missing.length > 0;
    // Planlama yargısı IEEE 519'dan ayrıdır: AG'de aranmaz (planned: false); seviyesi tanımsız mertebe ya da THD varsa null
    const planned = nd.Un > 1000, planGap = planned && (pThd == null || orders.some((h) => pct[h] > 1e-9 && planningLevel(iec, lvl, h) == null));
    if (orders.length && !vl) noVlim.push(nd);
    if (orders.length && planGap) noPlan.push(nd);
    const b = { id: nd.id, name: nd.name, missing, kind: nd.kind, Un: nd.Un, U1, V: Vh, pct, THDv, worst, lim: vl, okThd: vl ? judge(THDv <= vl.thd + 1e-9, unk) : null, badV, level: lvl, planThd: pThd, planBad, okPlanThd: pThd != null ? judge(THDv <= pThd + 1e-9, unk) : null, planned };
    b.okPlan = planned ? judge(!planBad.length && !(pThd != null && THDv > pThd + 1e-9), unk || planGap) : null;
    buses.push(b);
    if (b.okThd === false) issue('thdv', 'error', `${nd.name}: THDv %${nf(THDv, 2)} > %${nf(vl.thd, 1)} (IEEE 519, ${vl.label})`, [nd.id], { THDv, lim: vl.thd });
    if (vl && badV.length) issue('vh', 'error', t('{name}: {badV}. gerilim harmonikleri bireysel sınırı (%{ind}) aşıyor', { name: nd.name, badV: badV.join(', '), ind: nf(vl.ind, 1) }), [nd.id], { h: badV });
    if (lvl && (planBad.length || b.okPlanThd === false)) issue('plan', 'warn', t('{name}: IEC TR 61000-3-6 {lvl} planlama seviyesi aşılıyor{v1}{v2}', { name: nd.name, lvl, v1: planBad.length ? ` (h = ${planBad.join(', ')})` : '', v2: b.okPlanThd === false ? `; THDv %${nf(THDv, 2)} > %${nf(pThd, 1)}` : '' }), [nd.id], { h: planBad });
  });
  // dallar
  const branches = [];
  for (const s of hnet.series) {
    const Ih = R.I[s.id];
    if (!Ih) continue;
    const mult = s.kind === 'circuit' && !s.three ? 3 : 1;
    const I1 = R.I1[s.id] != null ? R.I1[s.id] * mult : null;
    let sh = 0, s3 = 0, kn = I1 > 0 ? 1 : 0, kd = I1 > 0 ? 1 : 0;
    const Ia = new Array(H + 1).fill(0);
    for (const h of orders) {
      const v = Ih[h] * mult; Ia[h] = v; sh += v * v; if (h % 3 === 0) s3 += v * v;
      if (I1 > 0) { const r = v / I1; kn += r * r * h * h; kd += r * r; }
    }
    if (!(sh > 0) && !(I1 > 0)) continue;
    const Irms = Math.sqrt((I1 || 0) ** 2 + sh);
    const IN = mult === 3 ? Irms : 3 * Math.sqrt(s3);
    branches.push({ id: s.id, name: s.name, kind: s.kind, panel: s.panel, three: s.three, I1, Ih: Ia, Ihrms: Math.sqrt(sh), Irms, THDi: I1 > 0 ? (Math.sqrt(sh) / I1) * 100 : null, K: kd > 0 ? kn / kd : null, IN, mult });
  }
  // kondansatör / filtre görevi
  const caps = [];
  for (const sh of hnet.shunts) {
    if (sh.kind !== 'filter') continue;
    const Ih = {};
    for (const h of orders) Ih[h] = R.Ish[sh.id][h];
    const d = capacitorDuty(sh.F, Ih, { limits: duty });
    d.ok = lower(d.ok, allMiss.length > 0);
    caps.push({ id: sh.id, name: sh.name, node: sh.node, F: sh.F, Ih, duty: d });
    if (d.ok === false) issue('capDuty', 'error', t('{name}: kondansatör görev sınırı aşılıyor ({v1})', { name: sh.name, v1: d.fails.map((k) => `${k} %${nf(d.pct[k], 0)} > %${d.limits[k]}`).join(', ') }), [sh.node], { fails: d.fails, pct: d.pct });
  }
  // kaynaklar ve PCC
  const sources = [];
  let pcc = null;
  for (const sh of hnet.shunts) {
    if (sh.kind !== 'source') continue;
    const Ih = R.Ish[sh.id];
    let s2 = 0;
    for (const h of orders) s2 += Ih[h] ** 2;
    const I1 = R.I1sh[sh.id] ?? null;
    const row = { id: sh.id, node: sh.node, name: sh.name, srcKind: sh.srcKind, I1, Ih, Ihrms: Math.sqrt(s2), THDi: I1 > 0 ? (Math.sqrt(s2) / I1) * 100 : null, ground: !!sh.ground };
    sources.push(row);
    if (sh.id !== hnet.pcc) continue;
    const nd = hnet.nodes.find((n) => n.id === sh.node);
    const Un = nd?.Un ?? 400;
    const Z1 = sh.ground ? null : R.Zpcc1; // sayısal empedans tabanından Sk / Isc türetilmez
    const Isc = Z1 > 0 ? Un / (SQ3 * Z1) : null;
    const ILlf = hnet.ILsrc?.[sh.node] ?? null;
    const IL = st.IL ?? ILlf ?? I1;
    const ILsrc = st.IL != null ? 'user' : ILlf != null ? 'lf' : 'sum';
    // Yükleme temeli uyumu: IL yük akışından (eşzamanlılık katsayılı) gelirken harmonik akımları bağlı yükün tamamından
    // (eşzamanlılıksız) enjekte edilir. TDD ve bireysel % IL aynı temele indirgenir: Ih,d = kd·Ih, kd = min(1, IL / I1bağlı)
    // (harmonik akımları temel akımla orantılı kabul). Kullanıcı IL'inde ölçekleme yapılmaz.
    const kd = ILsrc === 'lf' && I1 > 0 && IL > 0 ? Math.min(1, IL / I1) : 1;
    const ratio = Isc && IL > 0 ? Isc / IL : null;
    const applies = ieee ? currentApplies(ieee, Un) : false;
    const cls = applies ? currentClass(ieee, ratio) : null;
    const pccMiss = missOf(nd), pccUnk = pccMiss.length > 0;
    const rows = orders.map((h) => { const lim = cls ? currentLimit(ieee, cls, h) : null; const p = IL > 0 ? ((kd * Ih[h]) / IL) * 100 : null; return { h, I: Ih[h], Id: kd * Ih[h], pctIL: p, lim, ok: sh.ground || lim == null || p == null ? null : judge(p <= lim + 1e-9, pccUnk) }; });
    const TDD = IL > 0 ? ((kd * Math.sqrt(s2)) / IL) * 100 : null;
    pcc = { ...row, missing: pccMiss, Un, Z1, Isc, Sk: Isc ? (SQ3 * Un * Isc) / 1e6 : null, IL, ILsrc, kd, ratio, cls, TDD, tddOk: cls && TDD != null ? judge(TDD <= cls.tdd + 1e-9, pccUnk) : null, rows, badI: rows.filter((r) => r.ok === false).map((r) => r.h), Zh: R.Zsrc[sh.id] || [] };
    if (pcc.tddOk === false) issue('tdd', 'error', `PCC (${sh.name}): TDD %${nf(TDD, 2)} > %${nf(cls.tdd, 1)} (IEEE 519, Isc/IL = ${nf(ratio, 0)})`, [sh.node], { TDD, lim: cls.tdd });
    if (pcc.badI.length) issue('ih', 'error', t('PCC ({name}): {badI}. akım harmonikleri IEEE 519 sınırını aşıyor', { name: sh.name, badI: pcc.badI.join(', ') }), [sh.node], { h: pcc.badI });
  }
  const noLimit = (std, id, reason) => issue('noLimit', 'unchecked', t('Harmonik sınırı kontrol edilemedi — {reason}', { reason }), id ? [id] : [], { std });
  const namesOf = (L) => L.map((n) => n.name).join(', ');
  if (noVlim.length) noLimit('ieeeV', noVlim[0].id, t('IEEE 519 profilinde bu gerilim için gerilim sınırı yok: {names}', { names: namesOf(noVlim) }));
  if (noPlan.length) noLimit('plan', noPlan[0].id, t('"{profile}" profilinde planlama seviyesi eksik: {names}', { profile: iec?.name || '—', names: namesOf(noPlan) }));
  if (pcc && !pcc.ground && orders.length && pcc.rows.some((r) => r.lim == null || r.pctIL == null)) {
    noLimit('ieeeI', pcc.node, !(pcc.IL > 0) ? t('PCC ({name}): IL (en büyük talep akımı) yok', { name: pcc.name }) : t('PCC ({name}): bu gerilim ya da Isc/IL oranı için IEEE 519 akım sınırı yok', { name: pcc.name }));
  }
  if (!hnet.pcc) issue('noPcc', 'info', t('PCC için empedanslı kaynak yok — IEEE 519 akım (TDD) ve emisyon denetimi yapılmadı'));
  // emisyon tahsisi (IEC TR 61000-3-6 aşama 2)
  let emission = null;
  if (st.emission.on && pcc) {
    const em = emissionAllocation({
      orders, Un: pcc.Un, Si: st.emission.Si, St: st.emission.St, T: st.emission.T, profile: iec || undefined,
      level: st.emission.level || undefined, usLevel: st.emission.usLevel === 'none' ? null : st.emission.usLevel || undefined,
      Zh: (h) => pcc.Zh[h] ?? null,
    });
    for (const r of em.rows) {
      const vpct = ((R.V[pcc.node]?.[r.h] || 0) / (pcc.Un / SQ3)) * 100;
      r.V = vpct; r.I = pcc.Ih[r.h];
      r.okV = r.EU == null ? null : judge(vpct <= r.EU + 1e-9, pcc.missing.length > 0);
      r.okI = r.EI == null ? null : judge(r.I <= r.EI + 1e-9, pcc.missing.length > 0);
    }
    emission = em;
    if (em.lv) issue('emisLv', 'warn', t('Emisyon tahsisi yapılmadı: {v1} (OG şebeke / trafo OG barasını PCC olarak modelleyin ya da AG için işletmeci sınırlarını kullanın)', { v1: em.errors[0] }), [pcc.node]);
    else for (const e of em.errors) issue('emisInput', 'warn', i18n.t('Emisyon tahsisi: {e}', { e }));
    const badV = em.rows.filter((r) => r.okV === false).map((r) => r.h), badI = em.rows.filter((r) => r.okI === false).map((r) => r.h);
    if (badV.length || badI.length) issue('emission', 'error', t('PCC emisyonu IEC TR 61000-3-6 aşama 2 tahsisini aşıyor{v1}{v2}', { v1: badV.length ? ` — gerilim h = ${badV.join(', ')}` : '', v2: badI.length ? t(' — akım h = {badI}', { badI: badI.join(', ') }) : '' }), [pcc.node], { badV, badI });
    const ex = em.rows.filter((r) => r.exhausted).map((r) => r.h);
    if (ex.length) issue('emisExhausted', 'warn', t('Emisyon tahsisi: h = {ex} için üst şebekeden aktarılan pay planlama seviyesini dolduruyor (G_h = 0)', { ex: ex.join(', ') }), [pcc.node], { h: ex });
  }
  const unkBus = buses.filter((b) => b.missing.length);
  if (allMiss.length && (unkBus.length || caps.length || pcc?.missing.length)) {
    issue('cableMissing', 'unchecked', t('Harmonik sınırları kontrol edilemedi — eksik veri: {list}; etkilenen: {names}', { list: allMiss.join(', '), names: [...new Set([...unkBus.map((b) => b.name), ...caps.map((c) => c.name)])].join(', ') || pcc.name }), unkBus.length ? [unkBus[0].id] : [], { missing: allMiss });
  }
  return { buses, branches, caps, sources, pcc, emission, issues, profiles: { ieee, iec, duty } };
}

/** Tarama rezonanslarının akım bulunan harmoniklere yakınlığı (±tol, varsayılan %10 — proje kabulü) */
export function resonanceRisks(scan, orders, { tol = 0.1 } = {}) {
  const out = [];
  for (const r of scan?.resonances || []) {
    if (r.type !== 'parallel') continue;
    const near = orders.filter((h) => Math.abs(r.h - h) <= tol * h);
    out.push({ ...r, near });
  }
  return out;
}

// ---------------------------------------------------------------- tam çalışma
/**
 * HARMONIKAG çalışması: ağ modeli + işletme modu + ayarlar → sonuç.
 * @param {{M, mode?, settings?, lfSettings?, lookup?, panelRes?, lf?: object|null|false, profiles?: Map, scan?: boolean}} o
 *   lf: verilmezse (undefined) ve settings.useLf ise yük akışı burada çalıştırılır; false → hiç kullanılmaz. Yük akışından
 *   yalnız kompanzasyon kademeleri (useLfComp) ve PCC IL (kaynak akımı, ks dahil) alınır; dal I1'leri harmonik ağının temel
 *   bileşen çözümündendir (aynı kabuller: eşzamanlılıksız, filtreler dahil) — THDi tutarlı kalır.
 */
export function runHarmonicStudy({ M, mode = null, settings = {}, lfSettings = {}, lookup = null, panelRes = null, lf, profiles = null, scan = null }) {
  const st = normalizeHfSettings(settings);
  const md = mode && typeof mode === 'object' ? mode : pickMode(M, mode ?? st.mode);
  const T = topology(M, md);
  let L = lf || null;
  const issues = [];
  if (lf === undefined && st.useLf) {
    try { L = runLoadFlow({ M, mode: md, settings: lfSettings, lookup, panelRes }); if (!L?.converged) issues.push({ code: 'lfNoConv', severity: 'info', text: t('Yük akışı yakınsamadı — IL ve YUKAKISI kompanzasyonu kullanılmadı'), ids: [], source: 'harmflow' }); }
    catch (err) { L = null; issues.push({ code: 'lfError', severity: 'info', text: t('Yük akışı çalıştırılamadı ({v1}) — IL ve YUKAKISI kompanzasyonu kullanılmadı', { v1: err?.message || err }), ids: [], source: 'harmflow' }); }
  }
  const useL = L?.converged ? L : null;
  const hnet = buildHarmNetwork(M, T, st, { lfSettings, lookup, panelRes, lf: L, profiles });
  const R = solveHarmonicFlow(hnet);
  const E = evaluateHarm(hnet, R, st);
  let sc = null, risks = [];
  const doScan = scan ?? st.scan.auto;
  if (doScan) {
    const capNodes = [...new Set(hnet.shunts.filter((s) => s.kind === 'filter').map((s) => s.node))];
    const pccNode = hnet.shunts.find((s) => s.id === hnet.pcc)?.node;
    const nodes = capNodes.length ? capNodes : pccNode ? [pccNode] : [];
    if (nodes.length) {
      sc = frequencyScan(hnet, { from: st.scan.from, to: Math.min(st.scan.to, hnet.hmax + 0.5), step: st.scan.step, nodes });
      risks = resonanceRisks(sc, R.orders);
      for (const r of risks) if (r.near.length) E.issues.push({ code: 'res', severity: 'warn', text: t('{name}: paralel rezonans h ≈ {h} ({f} Hz, |Z| ≈ {Z} Ω) — akım bulunan {near}. harmoniğe ±%10 yakın', { name: r.name, h: nf(r.h, 2), f: nf(r.f, 0), Z: nf(r.Z, 4), near: r.near.join(', ') }), ids: [r.node], source: 'harmflow', data: { h: r.h, near: r.near } });
    }
  }
  return { settings: st, mode: md, T, hnet, R, ...E, issues: [...issues, ...E.issues], orders: R.orders, scan: sc, risks, lf: useL };
}

/** Harmonik ağ profilleri (ext-api registerHarmonicSource biçimi): dal başına THDi, K, IN */
export function flowProfiles(S) {
  if (!S?.branches) return [];
  return S.branches.filter((b) => b.THDi != null).map((b) => {
    const spectrum = {};
    for (const h of S.orders) if (b.Ih[h] > 0 && b.I1 > 0) spectrum[h] = (b.Ih[h] / b.I1) * 100;
    const s3 = S.orders.filter((h) => h % 3 === 0).reduce((s, h) => s + (spectrum[h] || 0) ** 2, 0);
    return { key: `hf:${b.id}`, label: t('{name} (harmonik ağ)', { name: b.name }), I1: b.I1, Irms: b.Irms, THDi: b.THDi, THDi3n: Math.sqrt(s3), IN: b.IN, K: b.K, lossFactor: (b.Irms / b.I1) ** 2, spectrum };
  });
}

/**
 * Filtre ızgara araması: bara üzerinde aday filtre (hn × Qeff) eklenir, harmonik akışı çözülür; görev sınırını (IEEE 18)
 * sağlayan ve en küçük THDv'yi veren aday seçilir. İşçide de çalışır (src/net/harmops.js 'harmfilter').
 * @param {object} hnet @param {{node: string, base?: object, hnList?: number[], Qlist: number[], type?: string, target?: number}} o
 * @returns {{best, rows: [{hn, Qeff, THDv, duty, ok, score}]}}
 */
export function filterSearch(hnet, { node, base = {}, hnList = [4.3, 4.7, 6.7], Qlist = [], type = 'tuned', target = null } = {}) {
  const nd = hnet.nodes.find((n) => n.id === node);
  const rows = [];
  if (!nd) return { best: null, rows, error: t('Bara yok: {node}', { node }) };
  const U1 = nd.Un / SQ3;
  for (const hn of hnList) for (const Qeff of Qlist) {
    const F = designFilter({ ...base, type, hn, p: null, Qeff, U: nd.Un, f1: hnet.f1 });
    if (!F.ok) continue;
    const sh = { id: `F:ara:${node}`, node, name: 'aday', kind: 'filter', type: F.type, conn: base.conn || 'delta', Xc: F.Xc, XL: F.XL, R: F.R, F };
    const R = solveHarmonicFlow({ ...hnet, shunts: [...hnet.shunts, sh] });
    let s = 0;
    for (const h of R.orders) s += ((R.V[node][h] / U1) * 100) ** 2;
    const THDv = Math.sqrt(s);
    const Ih = {};
    for (const h of R.orders) Ih[h] = R.Ish[sh.id][h];
    const duty = capacitorDuty(F, Ih);
    const ok = duty.ok && (target == null || THDv <= target + 1e-9);
    rows.push({ hn, Qeff, F, THDv, duty: { pct: duty.pct, ok: duty.ok, fails: duty.fails }, ok, score: THDv });
  }
  const okRows = rows.filter((r) => r.ok).sort((a, b) => a.score - b.score || a.Qeff - b.Qeff);
  return { best: okRows[0] || null, rows, missing: [...new Set([...(hnet.gaps || []), ...hnet.nodes.flatMap((n) => (n.on && n.missing) || [])])] };
}
