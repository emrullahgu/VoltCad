// Dinamik motor hızlanması (Dalga 3B motordyn) — tek makine hareket denklemi, ağ gerilimi her adımda; saf mantık, DOM yok.
// Statik kalkış: src/net/motorstart.js (msPrepare, transientSources, motorsOf) · yük akışı: src/net/loadflow.js (LF_SOLVERS:
// 'sweep' ya da Dalga 2e-3 Y-bus çözücüsü src/net/lfybus.js) · Arayüz: src/ext/motordyn.js (DINAMIKKALKIS) ·
// Belge: docs/features/motordyn.md · Testler: tests/motordyn.test.js
//
// Model (araştırma "diğer araçlar" §8.2 "Dinamik motor hızlanması"; Dalga 3 planı motordyn birimi — standart metni kopyalanmadı):
//   Hareket denklemi:  J·dω/dt = Tm(s, U) − TL(ω),  s = 1 − ω/ωs,  ωs = 2π·f/p  (p: kutup çifti)  — RK4, sabit adım dt
//   Motor momenti Tm:
//     'ckt'   kullanıcı eşdeğer devresi (Ω, faz başına Y eşdeğeri): Z1 = R1 + jX1, mıknatıslanma jXm, rotor dış kafes Ro/s + jXo,
//             iç kafes Ri/s + jXi (paralel; iç kafes yoksa tek kafes). Hava aralığı gücü Pag = m·Σ|Ik|²·Rk/s, Tm = Pag/ωs.
//     'dcage' çift kafes devresi etiket verisinden uydurulur (fitDoubleCage): s = 1'de Z(1) = Z_LR (kst, cos φst — statik kalkışla
//             AYNI kilitli rotor empedansı; R1, X1 bu koşuldan doğrusal çözülür), T(1) = tLR·Tn, Tmax = tk·Tn, T(sN) = Tn,
//             Q(sN) = sin φn (Levenberg–Marquardt, logaritmik parametreler).
//     'curve' üretici eğrisi: noktalar {n = n/ns, T = T/Tn, I = I/In, cos?}; T ∝ (U/Un)², I ∝ U/Un (sabit empedans kabulü).
//   Yük momenti TL(ω) = Tn·[t0 + (tn − t0)·(ω/ωn)^k]  (k: sabit 0, doğrusal 1, karesel/fan-pompa 2) ya da nokta eğrisi.
//   Atalet: J [kg·m²] (motor + yük, mile indirgenmiş); girilmemişse J = 2·H·S_giriş/ωs² (H [s] kabulü, bulguda belirtilir).
//   Ağ gerilimi U(t): her adımda motorun hat eşdeğeri (sabit empedans Z(s) ya da VFD'de sabit güç) yük akışına konur ve ağ
//   çözülür (empedans netTol'den az değiştiyse önceki çözüm kullanılır). Adım içinde (RK4 ara noktaları) gerilim, son çözümden
//   türetilen Thevenin eşdeğeriyle (|E| = |U_uç|·|1 + Z_th/Z_hat|, Z_th: kaynaktan uca ağaç yolu) güncellenir; çözüm noktalarında
//   yük akışıyla birebir aynıdır. Diğer yükler yük akışı modelinde, jeneratör x′d arkasında sabit E′ (statik kalkışla aynı, AVR yok).
//   Yol verme: DOL; YD (yıldızda Z_hat = 3·Z, sargı gerilimi U/√3 → moment 1/3; geçiş hızı ydSwitch·ns, açık geçiş ölü zamanı yok);
//   AT (motor gerilimi a·U, Z_hat = Z/a²; geçiş atSwitch·ns); SS (gerilim rampası u0 → 1, tr saniye; hat akımı ≤ k·In için u
//   kısılır, Z_hat = Z/u; u = 1 olunca köprüleme); VFD (moment sınırı vfdT·Tn içinde sabit ivme ωn/tr; hat gücü
//   P = Tm·ω/(η·η_sürücü), cos φ = vfdCos; ağ gerilimi momenti etkilemez).
//   Elektromanyetik geçici olaylar (DC bileşen, ilk tepe akım, geçiş anı darbesi) modellenmez — yarı kararlı (fazör) benzetim.
import * as X from './cmatrix.js';
import { msPrepare, motorsOf, transientSources, theveninZ } from './motorstart.js';
import { busSk } from './loadflow.js';
import { judge } from '../verdict.js';
import { t, tOut, numLocale, localeNum, getOutLang, decimalSep, tcOut } from '../i18n.js';
import * as i18n from '../i18n.js';
import { csvRow, csvValue } from '../csvout.js';
import { toOut } from '../i18nout.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v) => { const x = num(v); return x != null && x > 0 ? x : null; };
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));
const S_MIN = 1e-6;
const ETA_DRIVE = 0.97; // frekans çevirici verimi (kabul)

export const MD_VERSION = 1;
/** Yük momenti türleri (üs k) */
export const LOAD_TYPES = {
  const: { label: t('Sabit moment (konveyör, kırıcı)'), k: 0 },
  lin: { label: t('Doğrusal (ω ile)'), k: 1 },
  quad: { label: t('Karesel (fan, santrifüj pompa)'), k: 2 },
  curve: { label: t('Nokta eğrisi'), k: null },
};
export const MOTOR_MODELS = {
  auto: t('Otomatik (devre > eğri > uydurulmuş çift kafes)'),
  dcage: t('Çift kafes (etiket verisinden uydurulur)'),
  curve: t('Üretici moment / akım eğrisi'),
  ckt: t('Eşdeğer devre (Ω, kullanıcı)'),
};
/** Modelin kısa adı (parantez içi açıklama olmadan): 'dcage' → "Çift kafes" */
export const motorModelName = (k, out = (s) => s) => out(MOTOR_MODELS[k] || k).split(/ ?[（(]/)[0];
/** Başlangıç değerleri — PROJE KABULÜDÜR / YAYGIN UYGULAMADIR (standart değeri değildir); üretici verisi esastır */
export const MD_DEFAULTS = Object.freeze({
  version: MD_VERSION,
  mode: null,
  dt: 0.005, tMax: 60, tAfter: 1, endFrac: 0.95, netTol: 0.005,
  f: 50, H: 0.5, tlr: 2.0, tk: 2.5, sN: 0.03, poles: 4,
  load: Object.freeze({ type: 'quad', t0: 0.1, tn: 1, points: Object.freeze([]) }),
  ydSwitch: 0.8, atSwitch: 0.85, ssU0: 0.35, ssRamp: 10, vfdRamp: 10, vfdT: 1.5,
  keys: Object.freeze([]), // etüde alınan motorlar (boş: ilk 20 motor)
  motors: Object.freeze({}), // {anahtar: motor dinamik verisi}
  report: true,
});
export const MD_MAX_AUTO = 20;

const cleanPoints = (arr, keys) => (Array.isArray(arr) ? arr : [])
  .map((p) => { if (!p || typeof p !== 'object') return null; const o = {}; for (const k of keys) { const v = num(p[k]); if (v != null) o[k] = v; } return o; })
  .filter((p) => p && p.n != null && p.n >= 0 && p.n <= 1.2 && keys.slice(1, 2).every((k) => p[k] != null))
  .sort((a, b) => a.n - b.n);

/** Yük momenti tanımı normalize */
export function normalizeLoad(raw, D = MD_DEFAULTS.load) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const type = LOAD_TYPES[o.type] ? o.type : D.type;
  const r = { type, t0: num(o.t0) != null && +o.t0 >= 0 ? +o.t0 : D.t0, tn: num(o.tn) != null && +o.tn >= 0 ? +o.tn : D.tn, points: cleanPoints(o.points, ['n', 'T']) };
  if (num(o.k) != null && +o.k >= 0 && +o.k <= 4) r.k = +o.k;
  return r;
}
/** Motor dinamik verisi normalize (yalnız girilen alanlar) */
export function normalizeMotorDyn(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const r = {};
  for (const k of ['J', 'H', 'tk', 'tlr', 'nN', 'sN', 'tlrMax', 'perHour', 'endFrac', 'ydSwitch', 'atSwitch', 'ydTime', 'atTime', 'ssU0', 'ssRamp', 'vfdRamp', 'vfdT', 'F']) {
    const v = pos(o[k]);
    if (v != null) r[k] = v;
  }
  if (r.sN != null && r.sN >= 0.5) delete r.sN;
  if (r.endFrac != null && r.endFrac >= 1) delete r.endFrac;
  if ([2, 4, 6, 8, 10, 12, 16].includes(+o.poles)) r.poles = +o.poles;
  if (MOTOR_MODELS[o.model] && o.model !== 'auto') r.model = o.model;
  if (o.load && typeof o.load === 'object') {
    // kısmi: girilmeyen alanlar etüt varsayılanından (settings.load) gelir
    const L = {};
    if (LOAD_TYPES[o.load.type]) L.type = o.load.type;
    for (const k of ['t0', 'tn']) if (num(o.load[k]) != null && +o.load[k] >= 0) L[k] = +o.load[k];
    if (num(o.load.k) != null && +o.load.k >= 0 && +o.load.k <= 4) L.k = +o.load.k;
    const pts = cleanPoints(o.load.points, ['n', 'T']);
    if (pts.length >= 2) L.points = pts;
    if (Object.keys(L).length) r.load = L;
  }
  const curve = cleanPoints(o.curve, ['n', 'T', 'I', 'cos']);
  if (curve.length >= 2) r.curve = curve;
  if (o.ckt && typeof o.ckt === 'object') {
    const c = {};
    for (const k of ['R1', 'X1', 'Xm', 'Ro', 'Xo', 'Ri', 'Xi']) { const v = num(o.ckt[k]); if (v != null && v >= 0) c[k] = v; }
    if (c.Ro > 0 && c.Xo != null) r.ckt = c;
  }
  if (o.on === false) r.on = false;
  return r;
}
/** Etüt ayarları normalize (girdi değişmez) */
export function normalizeMdSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const D = MD_DEFAULTS;
  const fr = (v, d) => { const x = num(v); return x != null && x > 0 && x < 1 ? x : d; };
  const r = {
    version: MD_VERSION,
    mode: o.mode == null || o.mode === '' ? null : String(o.mode),
    dt: num(o.dt) != null && +o.dt >= 1e-4 && +o.dt <= 0.1 ? +o.dt : D.dt,
    tMax: num(o.tMax) != null && +o.tMax >= 1 && +o.tMax <= 600 ? +o.tMax : D.tMax,
    tAfter: num(o.tAfter) != null && +o.tAfter >= 0 && +o.tAfter <= 60 ? +o.tAfter : D.tAfter,
    endFrac: fr(o.endFrac, D.endFrac),
    netTol: num(o.netTol) != null && +o.netTol >= 0 && +o.netTol <= 0.2 ? +o.netTol : D.netTol,
    f: [50, 60].includes(+o.f) ? +o.f : D.f,
    H: pos(o.H) ?? D.H, tlr: pos(o.tlr) ?? D.tlr, tk: pos(o.tk) ?? D.tk, sN: fr(o.sN, D.sN) < 0.5 ? fr(o.sN, D.sN) : D.sN,
    poles: [2, 4, 6, 8, 10, 12, 16].includes(+o.poles) ? +o.poles : D.poles,
    load: normalizeLoad(o.load),
    ydSwitch: fr(o.ydSwitch, D.ydSwitch), atSwitch: fr(o.atSwitch, D.atSwitch), ssU0: fr(o.ssU0, D.ssU0),
    ssRamp: pos(o.ssRamp) ?? D.ssRamp, vfdRamp: pos(o.vfdRamp) ?? D.vfdRamp, vfdT: pos(o.vfdT) ?? D.vfdT,
    keys: [...new Set((Array.isArray(o.keys) ? o.keys : []).map((k) => String(k ?? '').trim()).filter(Boolean))],
    motors: {},
    report: o.report !== false,
  };
  if (o.motors && typeof o.motors === 'object') for (const [k, v] of Object.entries(o.motors)) { const n = normalizeMotorDyn(v); if (Object.keys(n).length) r.motors[k] = n; }
  return r;
}

// ---------------------------------------------------------------- yardımcılar
/** Doğrusal ara değer (x artan; uçlarda sabit) */
export function interp(xs, ys, x) {
  const n = xs.length;
  if (!n) return null;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 1;
  while (i < n - 1 && xs[i] < x) i++;
  const t = (x - xs[i - 1]) / ((xs[i] - xs[i - 1]) || 1);
  return ys[i - 1] + t * (ys[i] - ys[i - 1]);
}
/** Etiket hızından kabul edilen en büyük anma kayması (yüksek kaymalı kafesli motorlar dahil) */
const SN_MAX = 0.2;
/**
 * Hızlanmanın bitti sayıldığı hız [p.u. ns]: endFrac; anma kayması büyük (küçük) motorda 1 − 1,5·sN ile sınırlanır —
 * motor anma yükünde 0,95·ns'ye hiç çıkamayabilir (ör. 1390 d/dk = 0,927·ns). VFD'de rampa sonu 1 − sN.
 */
export const endSpeed = (endFrac, sN, method = 'DOL') => Math.min(endFrac, method === 'VFD' ? 1 - sN : 1 - 1.5 * sN);
const par = (a, b) => X.div(X.mul(a, b), X.add(a, b));
/** Senkron hız [rad/s] (mekanik) — f [Hz], kutup sayısı 2p */
export const syncSpeed = (f, poles) => (2 * Math.PI * f) / (poles / 2);
/** Anma hızından kutup sayısı (nN'nin hemen üstündeki senkron hız; %0,5 pay: senkron hızın kendisi yazılmışsa aynı kutup sayısı) */
export function polesFromSpeed(nN, f = 50) {
  const n = pos(nN);
  if (!n) return null;
  const p = Math.max(1, Math.floor(((60 * f) / n) * 1.005));
  return 2 * p;
}

// ---------------------------------------------------------------- eşdeğer devre
/** Devre empedansları (s > 0). par: {R1, X1, Xm, Ro, Xo, Ri?, Xi?} Ω — Xm boş/0/∞: mıknatıslanma kolu yok */
export function cageZ(p, s) {
  const sl = Math.max(S_MIN, s);
  const Zo = C(p.Ro / sl, p.Xo || 0);
  const Zi = p.Ri > 0 ? C(p.Ri / sl, p.Xi || 0) : null;
  const Zr = Zi ? par(Zo, Zi) : Zo;
  const Zp = p.Xm > 0 && Number.isFinite(p.Xm) ? par(C(0, p.Xm), Zr) : Zr;
  return { Z: X.add(C(p.R1 || 0, p.X1 || 0), Zp), Zp, Zo, Zi };
}
/** Devre durumu: faz gerilimi Uph [V] → {Z, I [A], T [N·m], cos}; m: faz sayısı */
export function cageState(p, s, Uph, ws, m = 3) {
  const sl = Math.max(S_MIN, s);
  const { Z, Zp, Zo, Zi } = cageZ(p, sl);
  const I1 = X.div(C(Uph), Z);
  const E = X.mul(I1, Zp);
  let Pag = (X.abs2(X.div(E, Zo)) * p.Ro) / sl;
  if (Zi) Pag += (X.abs2(X.div(E, Zi)) * p.Ri) / sl;
  Pag *= m;
  const zm = X.abs(Z);
  return { Z, I: X.abs(I1), T: Pag / ws, cos: zm > 0 ? Z.re / zm : 0 };
}

// ---------------------------------------------------------------- çift kafes uydurma
function solveLin(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let pv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[pv][c])) pv = r;
    if (Math.abs(M[pv][c]) < 1e-300) return null;
    [M[c], M[pv]] = [M[pv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      if (k) for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}
/** Birim değerli (pu) çift kafes: V = 1, Z1 = Z_LR − Zp(1) */
function puModel(x, ZLR) {
  const p = { Xm: x[0], Ro: x[1], Xo: x[2], Ri: x[3], Xi: x[4] };
  const Z1 = X.sub(ZLR, cageZ({ ...p, R1: 0, X1: 0 }, 1).Zp);
  p.R1 = Z1.re; p.X1 = Z1.im;
  return p;
}
function puPag(p, s) {
  const sl = Math.max(S_MIN, s);
  const { Z, Zp, Zo, Zi } = cageZ(p, sl);
  const I1 = X.div(C(1), Z), E = X.mul(I1, Zp);
  let Pag = (X.abs2(X.div(E, Zo)) * p.Ro) / sl;
  if (Zi) Pag += (X.abs2(X.div(E, Zi)) * p.Ri) / sl;
  const S = X.conj(I1); // V·I* (V = 1)
  return { Pag, P: S.re, Q: S.im, I: X.abs(I1) };
}
/** En büyük moment (pu Pag) ve kayması — log ızgara + altın oran */
export function peakOf(fn, sLo = 1e-3, sHi = 1) {
  const N = 90;
  let best = -Infinity, bi = 0;
  const xs = [];
  for (let i = 0; i <= N; i++) { const s = sLo * (sHi / sLo) ** (i / N); xs.push(s); const v = fn(s); if (v > best) { best = v; bi = i; } }
  let a = Math.log(xs[Math.max(0, bi - 1)]), b = Math.log(xs[Math.min(N, bi + 1)]);
  const g = (Math.sqrt(5) - 1) / 2;
  let c = b - g * (b - a), d = a + g * (b - a), fc = fn(Math.exp(c)), fd = fn(Math.exp(d));
  for (let k = 0; k < 40; k++) {
    if (fc > fd) { b = d; d = c; fd = fc; c = b - g * (b - a); fc = fn(Math.exp(c)); } else { a = c; c = d; fc = fd; d = a + g * (b - a); fd = fn(Math.exp(d)); }
  }
  const sm = Math.exp((a + b) / 2), vm = fn(sm);
  return vm >= best ? { s: sm, v: vm } : { s: xs[bi], v: best };
}

/**
 * Etiket verisinden çift kafes eşdeğer devresi (pu → Ω).
 * @param {{Un, Sin (kVA), cosN, eta, sN, kst, cosst, tlr, tk, three?: bool}} d
 * @returns {{par (Ω), pu, err, ok, Zb, res}}
 */
export function fitDoubleCage(d) {
  const kst = pos(d.kst) ?? 7, cosst = Math.min(0.95, Math.max(0.05, num(d.cosst, 0.3)));
  const cosN = Math.min(0.99, Math.max(0.3, num(d.cosN, 0.85))), eta = Math.min(0.99, Math.max(0.3, num(d.eta, 0.9)));
  const sN = Math.min(0.2, Math.max(0.002, num(d.sN, 0.03)));
  const tlr = pos(d.tlr) ?? 2, tk = Math.max(pos(d.tk) ?? 2.5, 1.05);
  const sinN = Math.sqrt(1 - cosN * cosN), sinst = Math.sqrt(1 - cosst * cosst);
  const ZLR = C(cosst / kst, sinst / kst);
  const kT = (1 - sN) / (eta * cosN); // Pag[pu] → T/Tn
  const Tpu = (p, s) => puPag(p, s).Pag * kT;
  const X1ref = 0.5 * ZLR.im;
  const resid = (lx, x0) => {
    const x = lx.map(Math.exp);
    const p = puModel(x, ZLR);
    const rN = puPag(p, sN);
    const pk = peakOf((s) => Tpu(p, s), Math.max(1e-4, sN / 4), 1);
    const r = [
      rN.Pag * kT - 1,
      (Tpu(p, 1) - tlr) / tlr,
      0.3 * (pk.v - tk) / tk,
      rN.Q - sinN,
      p.R1 < 0 ? (10 * p.R1) / ZLR.re : 0,
      p.X1 < 0.1 * ZLR.im ? (10 * (p.X1 - 0.1 * ZLR.im)) / ZLR.im : 0,
      0.01 * (p.X1 - X1ref) / ZLR.im,
    ];
    for (let i = 0; i < lx.length; i++) r.push(0.01 * (lx[i] - x0[i]));
    return r;
  };
  const cost = (r) => r.reduce((a, v) => a + v * v, 0);
  const R1g = Math.min(0.35 * (1 - eta) * cosN, 0.5 * ZLR.re);
  const base = [1 / Math.max(0.2, 0.8 * sinN), 1.3 * (ZLR.re - R1g), 0.35 * ZLR.im, 0.9 * sN * cosN, 0.9 * ZLR.im];
  const starts = [[1, 1, 1, 1, 1], [1, 1, 0.5, 0.6, 1.5], [1, 0.7, 1.5, 1.5, 0.7], [0.7, 2, 0.5, 1, 2]];
  let best = null;
  for (const sc of starts) {
    const x0 = base.map((v, i) => Math.log(Math.max(1e-6, v * sc[i])));
    let lx = x0.slice(), r = resid(lx, x0), c = cost(r), lam = 1e-3;
    for (let it = 0; it < 150 && c > 1e-16; it++) {
      const n = lx.length, h = 1e-6;
      const Jm = r.map(() => new Array(n).fill(0));
      for (let j = 0; j < n; j++) {
        const lp = lx.slice(); lp[j] += h;
        const rp = resid(lp, x0);
        for (let i = 0; i < r.length; i++) Jm[i][j] = (rp[i] - r[i]) / h;
      }
      const JtJ = Array.from({ length: n }, (_, a) => Array.from({ length: n }, (_, b) => Jm.reduce((s, row) => s + row[a] * row[b], 0)));
      const g = Array.from({ length: n }, (_, a) => Jm.reduce((s, row, i) => s + row[a] * r[i], 0));
      let improved = false;
      for (let tries = 0; tries < 12; tries++) {
        const A = JtJ.map((row, a) => row.map((v, b) => (a === b ? v * (1 + lam) + 1e-12 : v)));
        const dlt = solveLin(A, g.map((v) => -v));
        if (!dlt) { lam *= 10; continue; }
        const step = Math.max(...dlt.map(Math.abs));
        const sc2 = step > 1 ? 1 / step : 1; // logaritmik adım ≤ 1 (×e)
        const ln = lx.map((v, i) => v + dlt[i] * sc2);
        const rn = resid(ln, x0), cn = cost(rn);
        if (Number.isFinite(cn) && cn < c) { lx = ln; r = rn; c = cn; lam = Math.max(1e-9, lam / 3); improved = true; break; }
        lam *= 4;
      }
      if (!improved) break;
    }
    // uyum ölçüsü: anma momenti, kilitli rotor momenti ve anma reaktif gücü (devrilme momenti k(s) ile düzeltilir)
    const err = Math.max(Math.abs(r[0]), Math.abs(r[1]), Math.abs(r[3]) / sinN, r[4] ? Math.abs(r[4]) / 10 : 0, r[5] ? Math.abs(r[5]) / 10 : 0);
    if (!best || err < best.err) best = { lx, err };
    if (best.err < 1e-3) break;
  }
  const pu = puModel(best.lx.map(Math.exp), ZLR);
  const three = d.three !== false;
  const Un = pos(d.Un) ?? 400, Sin = pos(d.Sin) ?? 1;
  const Zb = (Un * Un) / (Sin * 1e3); // 3F: faz başına Y eşdeğeri (Un hat) · 1F: Un faz-nötr
  const P = {};
  for (const k of ['R1', 'X1', 'Xm', 'Ro', 'Xo', 'Ri', 'Xi']) P[k] = pu[k] * Zb;
  const rN = puPag(pu, sN);
  const pk = peakOf((s) => Tpu(pu, s), Math.max(1e-4, sN / 4), 1);
  const TLRc = Tpu(pu, 1), TNc = rN.Pag * kT;
  // moment düzeltme çarpanı k(s): devre momenti etiket noktalarına (sN → 1, sk → tk, 1 → tLR) tam oturtulur; ln s'de doğrusal,
  // sN altında sabit. Empedans / akım devreden gelir (Z(1) = Z_LR tam). T ∝ U² korunur (k gerilimden bağımsız).
  const cp = [[sN, 1 / TNc], [pk.s, tk / pk.v], [1, tlr / TLRc]].filter((x) => Number.isFinite(x[1]) && x[1] > 0).sort((a, b) => a[0] - b[0]);
  const uniq = cp.filter((x, i) => i === 0 || x[0] > cp[i - 1][0] * (1 + 1e-6));
  const corr = { ls: uniq.map((x) => Math.log(x[0])), k: uniq.map((x) => x[1]) };
  return {
    par: P, pu, Zb, err: best.err, ok: best.err < 0.12, three, corr,
    res: { TN: TNc, TLR: TLRc, Tmax: pk.v, sk: pk.s, QN: rN.Q, IN: rN.I, ILR: puPag(pu, 1).I, cosLR: puPag(pu, 1).P / puPag(pu, 1).I },
  };
}
/** Düzeltme çarpanı k(s) (fitDoubleCage corr) */
export function corrAt(corr, s) {
  if (!corr || !corr.k.length) return 1;
  return interp(corr.ls, corr.k, Math.log(Math.max(S_MIN, s)));
}

// ---------------------------------------------------------------- motor modeli
/**
 * Motor dinamik modeli.
 * @param {object} md motorstart.js motorData çıktısı (Pn, eta, cos, Sin, In, kst, cosst, ZLR, tlr, method, Unom, conn …)
 * @param {object} dyn normalizeMotorDyn (motor başına) · @param {object} st normalizeMdSettings
 * @returns {{kind, ws, wn, Tn, sN, poles, f, m, Unom, UphN, In, J, state(s, Uph), info, assumed, fit}}
 */
export function buildMotorModel(md, dyn = {}, st = normalizeMdSettings()) {
  const assumed = [];
  const f = st.f;
  const three = md.conn === '3F';
  const m = three ? 3 : 1;
  const Unom = md.Unom || 400;
  const UphN = three ? Unom / SQ3 : Unom;
  let poles = dyn.poles ?? null, sN = dyn.sN ?? null;
  if (pos(dyn.nN)) {
    poles = poles ?? polesFromSpeed(dyn.nN, f);
    const ns = (60 * f) / (poles / 2);
    const s = 1 - dyn.nN / ns;
    if (s > 1e-6 && s <= SN_MAX) sN = s;
    else assumed.push(t('nN = {n} d/dk, {poles} kutuplu motorun senkron hızı {ns} d/dk ile bağdaşmıyor (kayma %{s}) — nN kullanılmadı', { n: nf(dyn.nN, 0), poles, ns: nf(ns, 0), s: nf(s * 100, 1) }));
  }
  if (!poles) { poles = st.poles; assumed.push(t('kutup sayısı {poles}', { poles })); }
  if (sN == null) { sN = st.sN; assumed.push(`sN = %${nf(sN * 100, 1)}`); }
  const ws = syncSpeed(f, poles), wn = ws * (1 - sN);
  const Pn = md.Pn || 0;
  const Tn = Pn > 0 ? (Pn * 1e3) / wn : 0;
  let tlr = dyn.tlr ?? md.tlr ?? null;
  if (!pos(tlr)) { tlr = st.tlr; assumed.push(`T_LR/Tn = ${nf(tlr, 2)}`); }
  let tk = dyn.tk ?? null;
  if (!pos(tk)) { tk = st.tk; assumed.push(`Tmax/Tn = ${nf(tk, 2)}`); }
  let J = pos(dyn.J);
  if (J == null) {
    const H = dyn.H ?? st.H;
    J = md.Sin > 0 ? (2 * H * md.Sin * 1e3) / (ws * ws) : 0;
    assumed.push(`J = ${nf(J, 3)} kg·m² (H = ${nf(H, 2)} s)`);
  }
  let kind = dyn.model || (dyn.ckt ? 'ckt' : dyn.curve ? 'curve' : 'dcage');
  if (kind === 'ckt' && !dyn.ckt) kind = 'dcage';
  if (kind === 'curve' && !dyn.curve) kind = 'dcage';
  let state, fit = null;
  if (kind === 'ckt') {
    const p = { ...dyn.ckt };
    state = (s, Uph) => cageState(p, s, Uph, ws, m);
  } else if (kind === 'curve') {
    const pts = dyn.curve;
    const ns = pts.map((p) => p.n), Ts = pts.map((p) => p.T);
    const hasI = pts.every((p) => p.I != null && p.I > 0), hasCos = pts.every((p) => p.cos != null && p.cos > 0 && p.cos <= 1);
    const nN = 1 - sN;
    const Idef = { x: [0, nN, 1], y: [md.kst || 7, 1, 0.3] }, Cdef = { x: [0, nN, 1], y: [md.cosst ?? 0.3, md.cos || 0.85, 0.15] };
    if (!hasI) assumed.push(t('akım eğrisi: kst → 1 (nN) → 0,3 (ns) doğrusal'));
    if (!hasCos) assumed.push(t('cos φ eğrisi: cos φst → cos φn → 0,15 doğrusal'));
    state = (s, Uph) => {
      const n = 1 - Math.max(S_MIN, s);
      const Tp = interp(ns, Ts, n);
      const Ip = Math.max(1e-3, hasI ? interp(ns, pts.map((p) => p.I), n) : interp(Idef.x, Idef.y, n));
      const cs = Math.min(1, Math.max(0.01, hasCos ? interp(ns, pts.map((p) => p.cos), n) : interp(Cdef.x, Cdef.y, n)));
      const Zm = (UphN / (Ip * md.In));
      const Z = X.polar(Zm, Math.acos(cs));
      const r = Uph / UphN;
      return { Z, I: Ip * md.In * r, T: Tp * Tn * r * r, cos: cs };
    };
  } else {
    fit = fitDoubleCage({ Un: Unom, Sin: md.Sin, cosN: md.cos, eta: md.eta, sN, kst: md.kst, cosst: md.cosst, tlr, tk, three });
    const p = fit.par, corr = fit.corr;
    state = (s, Uph) => { const r = cageState(p, s, Uph, ws, m); r.T *= corrAt(corr, s); return r; };
  }
  return {
    kind, ws, wn, Tn, sN, poles, f, m, three, Unom, UphN, In: md.In, J, tlr, tk, Pn, eta: md.eta, cos: md.cos, state, fit, assumed,
    info: { ns: (60 * f) / (poles / 2), nN: ((60 * f) / (poles / 2)) * (1 - sN) },
  };
}

/** Yük momenti işlevi TL(ω) [N·m] */
export function loadTorqueFn(spec, { Tn, wn, ws }) {
  const L = normalizeLoad(spec);
  if (L.type === 'curve' && L.points.length >= 2) {
    const xs = L.points.map((p) => p.n), ys = L.points.map((p) => p.T);
    return (w) => Tn * interp(xs, ys, Math.max(0, w) / ws);
  }
  const k = L.k ?? LOAD_TYPES[L.type === 'curve' ? 'quad' : L.type].k;
  return (w) => Tn * (L.t0 + (L.tn - L.t0) * Math.pow(Math.max(0, w) / wn, k));
}

// ---------------------------------------------------------------- yol verme (hat eşdeğeri)
/**
 * Bir andaki motor + yol verici durumu (adım içi Thevenin ile).
 * @param {object} mdl buildMotorModel · @param {object} ctl {method, phase, a, Ilim, u0, tr, vfdT, vfdRamp, eta, vfdCos, TL, J}
 * @param {number} w ω [rad/s] · @param {number} t [s] · @param {{E, Zth, Ut}} th Thevenin (faz V; Ut: son çözüm uç gerilimi)
 * @returns {{T, I, Ut, Um, u, spec: {type: 'Z', Zl}|{type: 'P', S}}}
 */
export function lineState(mdl, ctl, w, t, th) {
  const s = Math.max(S_MIN, 1 - w / mdl.ws);
  const term = (Zl) => { const d = X.abs(X.add(Zl, th.Zth)); const I = d > 0 ? th.E / d : 0; return { I, Ut: I * X.abs(Zl) }; };
  const ph = ctl.phase;
  if (ctl.method === 'VFD') {
    const TL = ctl.TL(w);
    let T;
    if (ph === 'vfd') T = Math.min(ctl.vfdT * mdl.Tn, TL + (ctl.J * mdl.wn) / ctl.vfdRamp);
    else T = TL; // hedef hızda: moment = yük
    const P = (Math.max(0, T) * Math.max(0, w)) / ((mdl.eta || 0.9) * ETA_DRIVE);
    const cs = ctl.vfdCos || 0.95;
    const S = X.polar(P / cs, Math.acos(cs));
    const Sm = X.abs(S);
    if (!(Sm > 1e-9)) return { T, I: 0, Ut: th.E, Um: th.E, u: 1, s, spec: { type: 'P', S: C() } };
    const U0 = th.Ut > 0 ? th.Ut : th.E;
    const Zl = X.div(C(mdl.m * U0 * U0), X.conj(S));
    const { Ut } = term(Zl);
    return { T, I: Sm / (mdl.m * Math.max(1e-9, Ut)), Ut, Um: Ut, u: 1, s, spec: { type: 'P', S } };
  }
  const st1 = mdl.state(s, 1); // Z(s) (gerilimden bağımsız)
  const Zm = st1.Z;
  if (ph === 'start' && ctl.method === 'YD' && mdl.three) {
    const Zl = X.scale(Zm, 3);
    const { I, Ut } = term(Zl);
    return { T: mdl.state(s, Ut / SQ3).T, I, Ut, Um: Ut / SQ3, u: 1 / SQ3, s, spec: { type: 'Z', Zl } };
  }
  if (ph === 'start' && ctl.method === 'AT') {
    const a = ctl.a;
    const Zl = X.scale(Zm, 1 / (a * a));
    const { I, Ut } = term(Zl); // hat akımı = a²·motor akımı (oto-trafo kaçak empedansı ihmal)
    return { T: mdl.state(s, a * Ut).T, I, Ut, Um: a * Ut, u: a, s, spec: { type: 'Z', Zl } };
  }
  if (ph === 'start' && ctl.method === 'SS') {
    const uR = Math.min(1, ctl.u0 + ((1 - ctl.u0) * t) / ctl.tr);
    const Iof = (u) => term(X.scale(Zm, 1 / u)).I;
    let u = uR;
    if (ctl.Ilim > 0 && Iof(uR) > ctl.Ilim) {
      let lo = 1e-3, hi = uR;
      for (let k = 0; k < 50; k++) { const mid = (lo + hi) / 2; if (Iof(mid) > ctl.Ilim) hi = mid; else lo = mid; }
      u = lo;
    }
    const Zl = X.scale(Zm, 1 / u);
    const { I, Ut } = term(Zl);
    return { T: mdl.state(s, u * Ut).T, I, Ut, Um: u * Ut, u, s, spec: { type: 'Z', Zl } };
  }
  const { I, Ut } = term(Zm);
  return { T: mdl.state(s, Ut).T, I, Ut, Um: Ut, u: 1, s, spec: { type: 'Z', Zl: Zm } };
}

/** Sabit Thevenin kaynağı (sert şebeke: Zth = 0) — ağ çözücüsü yerine */
export function theveninProvider({ E, Zth = C() }) {
  return { solve: () => ({ E, Zth, Ut: null, converged: true }) };
}

const specDiff = (a, b) => {
  if (!a || !b || a.type !== b.type) return Infinity;
  const x = a.type === 'Z' ? a.Zl : a.S, y = b.type === 'Z' ? b.Zl : b.S;
  const m = Math.max(X.abs(x), X.abs(y));
  return m > 0 ? X.abs(X.sub(x, y)) / m : 0;
};

/**
 * Hızlanma benzetimi (RK4).
 * @param {{mdl, TL: (w) => N·m, method?, opts?, provider: {solve(spec, t) → {E, Zth, Ut, converged, snap?}}, st?}} o
 *   opts: {a, Ilim, ssU0, ssRamp, vfdT, vfdRamp, vfdCos, ydSwitch, atSwitch, ydTime?, atTime? (s; zaman rölesi), endFrac, dt, tMax,
 *          tAfter, netTol}
 * @returns {{status, ok, tAcc, wEnd, samples, solves, events, peak: {I, t}, Umin, first, reduced}}  reduced: benzetim yıldızda / oto-trafoda bitti
 */
export function simulateStart({ mdl, TL, method = 'DOL', opts = {}, provider }) {
  const st = { ...normalizeMdSettings({}), ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v != null)) };
  const dt = st.dt, J = mdl.J;
  const ctl = {
    method, phase: method === 'DOL' ? 'run' : method === 'VFD' ? 'vfd' : (method === 'YD' && !mdl.three) ? 'run' : 'start',
    a: opts.a ?? 0.65, Ilim: opts.Ilim ?? 0, u0: st.ssU0, tr: st.ssRamp, vfdT: st.vfdT, vfdRamp: st.vfdRamp, vfdCos: opts.vfdCos ?? 0.95, TL, J,
  };
  const nEnd = endSpeed(st.endFrac, mdl.sN, method), wEnd = nEnd * mdl.ws;
  const samples = { t: [], n: [], s: [], T: [], TL: [], I: [], U: [], Um: [], k: [] };
  const solves = [], events = [];
  const toPct = (Uph) => (100 * Uph * (mdl.three ? SQ3 : 1)) / mdl.Unom;
  let th = { E: mdl.UphN, Zth: C(), Ut: mdl.UphN };
  let last = null, status = null, tAcc = null, tStop = null;
  const solveAt = (spec, t) => {
    const r = provider.solve(spec, t);
    if (!r || r.converged === false) return false;
    th = { E: r.E, Zth: r.Zth || C(), Ut: r.Ut ?? th.Ut };
    last = spec;
    solves.push({ t, U: r.Ut != null ? toPct(r.Ut) : null, snap: r.snap || null });
    return true;
  };
  const f = (w, t) => {
    const ls = lineState(mdl, ctl, w, t, th);
    let a = (ls.T - TL(w)) / (J || 1e-9);
    if (w <= 0 && a < 0) a = 0;
    return { a, ls };
  };
  let w = 0, t = 0;
  // ilk çözüm (gerilime bağlı yol vericide birkaç kez)
  for (let k = 0; k < 6; k++) {
    const ls = lineState(mdl, ctl, w, t, th);
    if (last && specDiff(ls.spec, last) <= 1e-9) break;
    if (!solveAt(ls.spec, t)) { status = 'notConverged'; break; }
  }
  let wRef = 0, tRef = 0, stepCount = 0;
  const maxSteps = Math.ceil(st.tMax / dt) + 2;
  while (!status && stepCount++ < maxSteps) {
    let ls = lineState(mdl, ctl, w, t, th);
    if (specDiff(ls.spec, last) > st.netTol) {
      if (!solveAt(ls.spec, t)) { status = 'notConverged'; break; }
      ls = lineState(mdl, ctl, w, t, th);
    }
    const tl = TL(w);
    samples.t.push(t); samples.n.push((w * 60) / (2 * Math.PI)); samples.s.push(ls.s); samples.T.push(ls.T); samples.TL.push(tl);
    samples.I.push(ls.I); samples.U.push(toPct(ls.Ut)); samples.Um.push(toPct(ls.Um)); samples.k.push(solves.length - 1);
    if (tStop != null && t >= tStop - 1e-12) { status = 'ok'; break; }
    // son hıza ulaşıldıysa (tAcc var) tMax'ta kesilse de kalkış tamamlanmıştır
    if (t >= st.tMax - 1e-12) { status = tAcc != null ? 'ok' : 'timeout'; break; }
    // RK4 (Thevenin adım boyunca sabit)
    const k1 = f(w, t).a;
    const k2 = f(w + (dt / 2) * k1, t + dt / 2).a;
    const k3 = f(w + (dt / 2) * k2, t + dt / 2).a;
    const k4 = f(w + dt * k3, t + dt).a;
    let wn = w + (dt / 6) * (k1 + 2 * k2 + 2 * k3 + k4);
    wn = Math.min(Math.max(0, wn), mdl.ws * (1 - S_MIN));
    if (tAcc == null && wn >= wEnd && w < wEnd) {
      tAcc = t + (dt * (wEnd - w)) / ((wn - w) || 1e-12);
      events.push({ t: tAcc, kind: 'end', text: i18n.t('%{v1} ns hızına ulaşıldı', { v1: nf(nEnd * 100, 0) }) });
      tStop = tAcc + st.tAfter;
    }
    w = wn; t += dt;
    // yol verici geçişleri
    const swTime = method === 'YD' ? st.ydTime : st.atTime;
    if (ctl.phase === 'start' && (method === 'YD' || method === 'AT') && (w >= (method === 'YD' ? st.ydSwitch : st.atSwitch) * mdl.ws || (swTime > 0 && t >= swTime - 1e-12))) {
      ctl.phase = 'run'; events.push({ t, kind: 'switch', text: method === 'YD' ? i18n.t('yıldız → üçgen geçişi') : i18n.t('oto-trafo köprülendi') });
    }
    if (ctl.phase === 'start' && method === 'SS') {
      const lsN = lineState(mdl, ctl, w, t, th);
      if (lsN.u >= 0.9999) { ctl.phase = 'run'; events.push({ t, kind: 'bypass', text: i18n.t('yumuşak yol verici köprülendi') }); }
    }
    if (ctl.phase === 'vfd' && tAcc != null) ctl.phase = 'run';
    // durma denetimi
    if (w > wRef + 0.002 * mdl.ws) { wRef = w; tRef = t; }
    // yumuşak yol verici rampası sürerken (t < tr) durma penceresi başlamaz: motor rampanın sonlarında kopabilir;
    // 2 s'lik pencere rampa bitiminden (ya da akım sınırında kalınan noktadan) itibaren sayılır
    if (tAcc == null && ctl.phase === 'start' && method === 'SS' && t < ctl.tr - 1e-12) { tRef = t; wRef = Math.max(wRef, w); }
    // yıldız / oto-trafo: geçiş hıza bağlıdır; hız o değere ulaşmazsa geçiş olmaz (motor kalkmaz). Yalnız kullanıcının girdiği
    // zaman rölesi (ydTime / atTime) tam gerilime geçirir: o ana kadar durma penceresi başlamaz
    if (tAcc == null && ctl.phase === 'start' && (method === 'YD' || method === 'AT') && swTime > 0) { tRef = t; wRef = Math.max(wRef, w); }
    if (tAcc == null && t - tRef > 2) { status = w < 1e-6 ? 'noStart' : 'stall'; break; }
  }
  if (!status) status = tAcc != null ? 'ok' : 'timeout';
  const n = samples.t.length;
  let pk = { I: 0, t: 0 }, Umin = Infinity, Umt = 0;
  for (let i = 0; i < n; i++) { if (samples.I[i] > pk.I) pk = { I: samples.I[i], t: samples.t[i] }; if (samples.U[i] < Umin) { Umin = samples.U[i]; Umt = samples.t[i]; } }
  const first = n ? { I: samples.I[0], U: samples.U[0], Um: samples.Um[0], T: samples.T[0], TL: samples.TL[0] } : null;
  const lastS = n ? { I: samples.I[n - 1], U: samples.U[n - 1], n: samples.n[n - 1], s: samples.s[n - 1], T: samples.T[n - 1], TL: samples.TL[n - 1] } : null;
  return { status, ok: status === 'ok', tAcc, wEnd, nEnd: (wEnd * 60) / (2 * Math.PI), samples, solves, events, peak: pk, Umin: n ? Umin : null, tUmin: Umt, first, last: lastS, dt, reduced: ctl.phase === 'start' && (method === 'YD' || method === 'AT') };
}

// ---------------------------------------------------------------- analitik (doğrulama) yardımcıları
/** Sayısal ∫ J/(Tm − TL) dω, 0 → wEnd (Simpson; sabit gerilim) — doğrulama ve elle hesap */
export function accelIntegral({ J, Tm, TL, wEnd, n = 20000 }) {
  const N = n % 2 ? n + 1 : n, h = wEnd / N;
  let s = 0;
  for (let i = 0; i <= N; i++) {
    const w = i * h, d = Tm(w) - TL(w);
    if (!(d > 0)) return Infinity;
    s += (i === 0 || i === N ? 1 : i % 2 ? 4 : 2) / d;
  }
  return (J * h * s) / 3;
}
/** Kloss biçimi (tek kafes, R1 = 0, Xm yok, TL = 0) kapalı biçim hızlanma süresi: s: 1 → sEnd */
export function klossAccelTime({ J, ws, Tk, sk, sEnd }) {
  return ((J * ws) / (2 * Tk)) * ((1 - sEnd * sEnd) / (2 * sk) + sk * Math.log(1 / sEnd));
}

// ---------------------------------------------------------------- ağ modelinde etüt
const lnMag = (V, c) => X.abs(X.sub(V[c], V[3]));
/** Uç gerilimi [V faz eşdeğeri, ortalama] ve en düşük (statik nodeVolt ile aynı tanım) */
function termVolt(R, node, conn, Unom) {
  const V = R.V.get(node);
  if (!V || !R.energized.has(node)) return null;
  if (conn === '3F') {
    const ll = [X.abs(X.sub(V[0], V[1])), X.abs(X.sub(V[1], V[2])), X.abs(X.sub(V[2], V[0]))];
    return { Uph: (ll[0] + ll[1] + ll[2]) / 3 / SQ3, pct: (100 * Math.min(...ll)) / Unom };
  }
  const p = Math.max(0, ['L1', 'L2', 'L3'].indexOf(conn));
  const U = lnMag(V, p);
  return { Uph: U, pct: (100 * U) / Unom };
}

/**
 * Dinamik kalkış etüdü (ağ modelinde, motor başına).
 * @param {{M, mode?, lfSettings?, msSettings?, settings?, lookup?, panelRes?, keys?: string[]}} o
 * @returns {{settings, msSettings, mode, results: object[], issues, motors}}
 */
export function runDynamicStart({ M, mode = null, lfSettings = {}, msSettings = {}, settings = {}, lookup = null, panelRes = null, keys = null }) {
  const st = normalizeMdSettings(settings);
  const P = msPrepare({ M, mode: mode ?? st.mode ?? null, lfSettings, settings: msSettings, lookup, panelRes, source: 'motordyn' });
  const { st: mst, md0, T, B, issues, issue, so, gen } = P;
  const motors = motorsOf(M, B.net, mst);
  const live = motors.filter((m) => m.md.Pn > 0 && T.energized.has(m.node));
  let pick = keys || (st.keys.length ? st.keys : null);
  let sel;
  if (pick) {
    sel = [];
    for (const k of pick) { const m = live.find((x) => x.key === k); if (m) sel.push(m); else issue('mdUnknown', 'info', t('"{k}" motoru modelde yok ya da enerjisiz — etüt dışı', { k }), [], { key: k }); }
  } else {
    sel = live.filter((m) => st.motors[m.key]?.on !== false).slice(0, MD_MAX_AUTO);
    if (live.length > MD_MAX_AUTO) issue('mdLimit', 'info', t('{length} motordan ilk {MD_MAX_AUTO} tanesi etüde alındı — etüt listesini seçin', { length: live.length, MD_MAX_AUTO }), []);
  }
  const busIds = [...M.nodes.values()].filter((n) => n.kind === 'bus' && T.energized.has(n.id)).map((n) => n.id);
  const u0 = (k) => so.U0?.(k) ?? (pos(B.net.nodes.find((n) => n.id === k)?.Un) ?? 400) / SQ3;
  const busPct = (R, k) => { const V = R.V.get(k); if (!V || !R.energized.has(k)) return null; return Math.min(lnMag(V, 0), lnMag(V, 1), lnMag(V, 2)) * 100 / u0(k); };
  const opt = { maxIt: so.maxIt ?? 60, tol: so.tol ?? 1e-7, diversity: so.diversity !== false };
  const results = [];
  for (const m of sel) {
    const dyn = st.motors[m.key] || {};
    const mdl = buildMotorModel(m.md, dyn, st);
    const load = normalizeLoad({ ...st.load, ...(dyn.load || {}) });
    const TLf = loadTorqueFn(load, mdl);
    if (mdl.assumed.length) issue('mdAssumed', 'info', t('{name}: dinamik veri kabulü — {assumed}', { name: m.name, assumed: mdl.assumed.join(', ') }), [m.id], { key: m.key });
    if (mdl.fit && !mdl.fit.ok) issue('mdFit', 'warn', t('{name}: çift kafes devresi etiket verisine uymadı (en büyük bağıl sapma %{v1}; moment etiket noktalarına düzeltildi) — veriler tutarsız olabilir (kst, cos φst, T_LR/Tn), üretici moment eğrisi girin', { name: m.name, v1: nf(mdl.fit.err * 100, 1) }), [m.id], { key: m.key });
    // önce: kalkan motor devre dışı (statik kalkışla aynı)
    const keep = B.net.loads.filter((l) => l.id !== m.id);
    const Rp = so.solver({ ...B.net, loads: keep }, opt);
    const pre = { converged: !!Rp.converged, U: termVolt(Rp, m.node, m.base.conn, m.base.Unom), buses: Object.fromEntries(busIds.map((k) => [k, busPct(Rp, k)])) };
    const sources = transientSources(B.net, Rp, gen);
    const net2 = { ...B.net, sources };
    const provider = {
      solve(spec) {
        let P2, Q2, model;
        const Un = m.base.Unom;
        if (spec.type === 'Z') { const z2 = X.abs2(spec.Zl); P2 = (Un * Un * spec.Zl.re) / z2 / 1e3; Q2 = (Un * Un * spec.Zl.im) / z2 / 1e3; model = 'Z'; }
        else { P2 = spec.S.re / 1e3; Q2 = spec.S.im / 1e3; model = 'P'; }
        const ld = { id: m.id, node: m.node, conn: m.base.conn, P: P2, Q: Q2, model, Unom: Un, fixed: true, meta: { ...(m.base.meta || {}), starting: true, dynamic: true } };
        const R = so.solver({ ...net2, loads: [...keep, ld] }, opt);
        if (!R.converged) return { converged: false };
        const tv = termVolt(R, m.node, m.base.conn, Un);
        if (!tv) return { converged: false };
        const Zth = theveninZ(R, m.node);
        let E;
        if (spec.type === 'Z') E = tv.Uph * X.abs(X.add(C(1), X.div(Zth, spec.Zl)));
        else {
          const Sph = X.scale(spec.S, 1 / mdl.m);
          E = X.abs(X.add(C(tv.Uph), X.mul(Zth, X.scale(X.conj(Sph), 1 / Math.max(1e-9, tv.Uph)))));
        }
        return { converged: true, E, Zth, Ut: tv.Uph, snap: { Umin: tv.pct, buses: busIds.map((k) => busPct(R, k)) } };
      },
    };
    const md = m.md;
    const sim = pre.converged ? simulateStart({
      mdl, TL: TLf, method: md.method, provider,
      opts: {
        dt: st.dt, tMax: st.tMax, tAfter: st.tAfter, endFrac: dyn.endFrac ?? st.endFrac, netTol: st.netTol,
        ydSwitch: dyn.ydSwitch ?? st.ydSwitch, atSwitch: dyn.atSwitch ?? st.atSwitch, ydTime: dyn.ydTime, atTime: dyn.atTime, ssU0: dyn.ssU0 ?? st.ssU0, ssRamp: dyn.ssRamp ?? st.ssRamp,
        vfdRamp: dyn.vfdRamp ?? st.vfdRamp, vfdT: dyn.vfdT ?? st.vfdT, a: md.tap, Ilim: md.ssLim * md.In, vfdCos: md.cosLine, // VFD: satırdaki giriş cos φ, yoksa MOTORKALKIS ayarı (motorData)
      },
    }) : { status: 'notConverged', ok: false, samples: { t: [] }, solves: [], events: [] };
    // bara gerilim zaman serisi (çözüm anlarında)
    const busSeries = busIds.map((id, i) => ({ id, name: M.nodes.get(id)?.name || id, missing: B.missing.get(id) || [], Sk: busSk(Rp, id), pre: pre.buses[id], t: sim.solves.map((x) => x.t), U: sim.solves.map((x) => x.snap?.buses?.[i] ?? null) }));
    for (const b of busSeries) {
      const vals = b.U.filter((v) => v != null);
      b.min = vals.length ? Math.min(...vals) : null;
      b.dip0 = b.pre != null && b.U[0] != null ? (100 * (b.pre - b.U[0])) / b.pre : null;
      b.dipMax = b.pre != null && b.min != null ? (100 * (b.pre - b.min)) / b.pre : null;
      b.end = b.U.length ? b.U[b.U.length - 1] : null;
    }
    // besleme yolunda empedansı bilinmeyen dal: uç gerilimi yalnız üst sınır, hızlanma süresi alt sınırdır; durma kesin, "tamamlandı" denemez
    const missing = B.missing.get(m.node) || [];
    const term0 = sim.solves[0]?.snap?.Umin ?? null;
    const dip0 = pre.U && term0 != null ? (100 * (pre.U.pct - term0)) / pre.U.pct : null;
    const r = {
      key: m.key, id: m.id, name: m.name, node: m.node, method: md.method, methodLabel: md.methodLabel, md, mdl: { kind: mdl.kind, ws: mdl.ws, wn: mdl.wn, Tn: mdl.Tn, sN: mdl.sN, poles: mdl.poles, J: mdl.J, tlr: mdl.tlr, tk: mdl.tk, fit: mdl.fit ? { err: mdl.fit.err, ok: mdl.fit.ok, par: mdl.fit.par, res: mdl.fit.res } : null, ns: mdl.info.ns, nN: mdl.info.nN },
      load, pre, sim, missing, ok: judge(sim.ok, missing.length > 0), buses: busSeries, dip0, term0, tlrMax: dyn.tlrMax ?? null, perHour: dyn.perHour ?? null, tst: md.tst,
    };
    results.push(r);
    // bulgular
    const nm = m.name;
    const at = md.method === 'YD' ? t('yıldızda') : t('oto-trafoda'); // geçiş hızına ulaşılamadı: tam gerilime geçilmez
    if (sim.status === 'notConverged') issue('mdNotConverged', 'error', t('{nm}: dinamik kalkışta yük akışı yakınsamadı — gerilim çökmesi ya da veri hatası', { nm }), [m.id], { key: m.key });
    else if (sim.status === 'noStart' && sim.reduced) issue('mdNoStart', 'error', t('{nm}: {v1} kalkış momenti yük momentinden küçük — motor kalkmıyor, geçiş hızına ulaşılmıyor (zaman rölesi varsa geçiş süresini girin)', { nm, v1: at }), [m.id], { key: m.key });
    else if (sim.status === 'stall' && sim.reduced) issue('mdStall', 'error', t('{nm}: {v1} hızlanma {n} d/dk hızında durdu — geçiş hızına ulaşılmıyor, motor kalkışı tamamlayamıyor (zaman rölesi varsa geçiş süresini girin)', { nm, v1: at, n: nf(sim.last?.n, 0) }), [m.id], { key: m.key });
    else if (sim.status === 'noStart') issue('mdNoStart', 'error', t('{nm}: kalkış momenti yük momentinden küçük — motor dönmeye başlamıyor', { nm }), [m.id], { key: m.key });
    else if (sim.status === 'stall') issue('mdStall', 'error', t('{nm}: hızlanma {n} d/dk\'da durdu (motor momenti ≤ yük momenti) — %{v1} ns\'ye ulaşılamadı', { nm, n: nf(sim.last?.n, 0), v1: nf(endSpeed(dyn.endFrac ?? st.endFrac, mdl.sN, md.method) * 100, 0) }), [m.id], { key: m.key });
    else if (sim.status === 'timeout') issue('mdTimeout', 'warn', t('{nm}: {tMax} s içinde kalkış tamamlanmadı', { nm, tMax: nf(st.tMax, 0) }), [m.id], { key: m.key });
    if (r.ok === null) issue('cableMissing', 'unchecked', t('{nm}: kalkışın tamamlanması ve hızlanma süresi kontrol edilemedi — eksik veri: {list}', { nm, list: missing.join(', ') }), [m.id], { key: m.key });
    if (sim.tAcc != null && r.tlrMax != null && sim.tAcc >= r.tlrMax) issue('mdThermal', 'warn', t('{nm}: hızlanma süresi {tAcc} s ≥ izin verilen kilitli rotor süresi {tlrMax} s (üretici verisi)', { nm, tAcc: nf(sim.tAcc, 2), tlrMax: nf(r.tlrMax, 1) }), [m.id], { key: m.key });
    if (sim.tAcc != null && md.tst > 0 && sim.tAcc > md.tst * 1.2) issue('mdLongStart', 'info', t('{nm}: dinamik hızlanma süresi {tAcc} s, statik etütteki tst = {tst} s\'den uzun — sıralı kalkış adımlarını gözden geçirin', { nm, tAcc: nf(sim.tAcc, 2), tst: nf(md.tst, 1) }), [m.id], { key: m.key });
  }
  if (!B.net.sources.length) issue('mdNoSource', 'error', t('Enerjili kaynak yok — dinamik kalkış hesaplanamadı'), []);
  return { settings: st, msSettings: mst, mode: md0, results, motors: live.map((m) => ({ key: m.key, name: m.name, id: m.id, method: m.md.method })), issues: [...B.issues.filter((i) => i.severity !== 'info'), ...issues], gen: [...gen.keys()] };
}

// ---------------------------------------------------------------- seyreltme ve CSV
/** Zaman serisini en çok n noktaya seyreltir (uç ve tepe noktaları korunur) */
export function decimate(samples, n = 400) {
  const L = samples.t.length;
  if (L <= n) return samples;
  const idx = new Set([0, L - 1]);
  const step = (L - 1) / (n - 1);
  for (let i = 0; i < n; i++) idx.add(Math.round(i * step));
  let iI = 0, iU = 0;
  for (let i = 0; i < L; i++) { if (samples.I[i] > samples.I[iI]) iI = i; if (samples.U[i] < samples.U[iU]) iU = i; }
  idx.add(iI); idx.add(iU);
  const ids = [...idx].sort((a, b) => a - b);
  const out = {};
  for (const k of Object.keys(samples)) out[k] = ids.map((i) => samples[k][i]);
  return out;
}
const fx = (v, d = 3) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(d).replace('.', decimalSep(getOutLang())));
export const MD_STATUS = { ok: t('tamamlandı'), stall: t('DURDU'), noStart: t('DÖNMÜYOR'), timeout: t('ZAMAN AŞIMI'), notConverged: t('YAKINSAMADI') };
/** MD_STATUS — CSV / PDF'e yazılan biçim (çıktı dili) */
export function mdStatusOut(k) {
  switch (k) {
    case 'ok': return tOut('tamamlandı');
    case 'stall': return tOut('DURDU');
    case 'noStart': return tOut('DÖNMÜYOR');
    case 'timeout': return tOut('ZAMAN AŞIMI');
    case 'notConverged': return tOut('YAKINSAMADI');
    default: return k;
  }
}
/** Sonuç durumu (çıktı dili): eksik dal verisinde "tamamlandı" yazılmaz */
export const mdResultOut = (r) => (r.ok === null ? tOut('kontrol edilemedi') : mdStatusOut(r.sim.status));
/** Hızlanma süresinin ait olduğu hız [% ns]: anma kayması büyük motorda ayardaki son hızdan düşüktür (endSpeed) */
export const endPct = (r) => (r.sim.nEnd != null ? (100 * r.sim.nEnd) / r.mdl.ns : null);
/** Etüttekilerin son hız aralığı [% ns] ("89" ya da "89–95") */
export function endPctRange(D, f) {
  const a = D.results.map(endPct).filter((x) => x != null);
  if (!a.length) a.push(D.settings.endFrac * 100);
  return [...new Set([f(Math.min(...a)), f(Math.max(...a))])].join('–');
}
/** Sonuç CSV (noktalı virgül, ondalık virgül); her motor için özet + zaman serisi (seyreltilmiş) */
export function motorDynCsv(D, { points = 500 } = {}) {
  const rows = [[tOut('VoltCAD dinamik motor kalkışı'), D.mode?.name || '', `dt = ${csvValue(D.settings.dt)} s`, tOut('son hız = %{v1} ns', { v1: endPctRange(D, (x) => fx(x, 1).replace(/[.,]0$/, '')) })], []];
  rows.push([tOut('Motor'), tcOut('kayıt', 'Anahtar'), tOut('Yöntem'), tOut('Model'), 'J kg·m²', 'Tn N·m', tOut('ns d/dk'), tOut('Hızlanma s'), tOut('Durum'), tOut('Uç çökme t=0 %'), tOut('Uç U min %'), 'I tepe A', 'n/ns %']);
  for (const r of D.results) rows.push([r.name, r.key, toOut(r.methodLabel), motorModelName(r.mdl.kind, toOut), fx(r.mdl.J, 4), fx(r.mdl.Tn, 2), fx(r.mdl.ns, 0), fx(r.sim.tAcc, 3), mdResultOut(r), fx(r.dip0, 2), fx(r.sim.Umin, 2), fx(r.sim.peak?.I, 1), fx(endPct(r), 1)]);
  for (const r of D.results) {
    if (!r.sim.samples?.t?.length) continue;
    rows.push([]);
    rows.push([tOut('Zaman serisi: {name}', { name: r.name })]);
    rows.push(['t s', tOut('n d/dk'), 's', 'Tm N·m', 'TL N·m', 'I A', tOut('U uç %Un'), tOut('U motor %Un')]);
    const S = decimate(r.sim.samples, points);
    for (let i = 0; i < S.t.length; i++) rows.push([fx(S.t[i], 4), fx(S.n[i], 1), fx(S.s[i], 4), fx(S.T[i], 2), fx(S.TL[i], 2), fx(S.I[i], 2), fx(S.U[i], 3), fx(S.Um[i], 3)]);
  }
  rows.push([]);
  for (const i of D.issues) rows.push([tOut('Bulgu'), i.severity, toOut(i.text)]);
  return '﻿' + rows.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}

export const MD_RULES = {
  'MD.KALKIS': ['mdStall', 'mdNoStart', 'mdTimeout', 'mdNotConverged', 'mdNoSource'],
  'MD.SURE': ['mdThermal', 'mdLongStart'],
  'MD.EKSIK': ['cableMissing'],
  'MD.VERI': ['mdAssumed', 'mdFit', 'mdUnknown', 'mdLimit', 'msGenXd', 'msGenData', 'msInverter', 'msAutoComp'],
};
export const REFS = {
  eq: tOut('Hareket denklemi J·dω/dt = Tm − TL; asenkron makine eşdeğer devresi (IEC 60034-28 eşdeğer devre parametreleri — tanım)'),
  slr: tOut('IEC 60034-12 (tasarım N/H: kilitli rotor ve devrilme momenti tanımları)'),
  guide: tOut('IEEE 3002.7-2018 (motor kalkışı etüdü — dinamik yöntem)'),
  rk4: tOut('Sabit adımlı 4. mertebe Runge–Kutta'),
};
