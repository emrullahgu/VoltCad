// Statik motor kalkışı (Dalga 2e-5): kalkan motor kilitli rotor empedansıyla, ağ yük akışıyla yeniden çözülür — saf mantık, DOM yok.
// Ağ modeli: src/net/model.js · işletme modu: src/net/opmodes.js · çözücü: src/net/loadflow.js (solveLoadFlow / LF_SOLVERS)
// Arayüz: src/ext/motorstart.js (MOTORKALKIS) · Belge: docs/features/motorstart.md · Testler: tests/motorstart*.test.js
//
// Model (araştırma belgesi "diğer araçlar" §2.2.5; IEEE 3002.7-2018 yöntem kılavuzu — metin kopyalanmadı):
//   Giriş görünür gücü      S_giriş = Pn / (η·cos φn)                     (Pn mil gücüdür; çıkış gücü DEĞİL)
//   Kilitli rotor gücü      S_LR = kst·S_giriş  ya da  S_LR = sLR·Pn       (kst = I_LR/In; sLR = S_LR/Pn [kVA/kW])
//   Kilitli rotor empedansı Z_LR = Un² / S_LR,  ∠Z_LR = arccos(cos φst)    (cos φst ≈ 0,2–0,4; kullanıcı verisi esastır)
//   Kod harfi: harf → kVA/hp aralığı (motor etiketi); üst sınır alınır ve 1 hp = 0,746 kW ile kVA/kW'a çevrilir.
//     IEC 60034-12 tasarım N/H motorlar için kilitli rotor görünür gücünün ÜST SINIRINI sLR = S_LR/Pn olarak verir;
//     harf aralıkları motor etiketinde yaygın kullanılan kVA/hp tablosudur (sayısal aralıklar; standart metni değildir).
//   Yol verme yöntemi (hat tarafı eşdeğeri):
//     DOL  doğrudan:        Z = Z_LR                                       (sabit empedans)
//     YD   yıldız-üçgen:    Z = 3·Z_LR  (hat akımı ve güç 1/3)             (sabit empedans; geçiş anı darbesi modellenmez)
//     AT   oto-trafo (a):   Z = Z_LR/a² (motor gerilimi a·U, hat akımı a²·I_LR; oto-trafo kaçak empedansı ihmal)
//     SS   yumuşak yol verici: hat akımı = k·In (akım sınırı), sabit akım  (k·In > I_LR ise I_LR'ye kırpılır)
//     VFD  frekans çevirici: hat akımı ≈ k·In (≈ anma akımı), cos φ ≈ 0,95, sabit akım
//          (d3c/vfdload) Ağ etüdünde yöntem model yük tipinden okunur: model.js loadClass 'vfd' olan yük (start 'VFD' ya da
//          loadType 'vfd') her zaman VFD ile kalkar (DOL akımı kullanılmaz); cos φ satırdaki pfIn, yoksa ayar vfdCos.
//          Devre türü "motor" değilse P elektriksel giriş gücü sayılır (η = 1; yük akışıyla aynı güç tabanı).
//   Diğer yükler yük akışı ayarındaki modelle (varsayılan sabit güç) kalır; kalkan motor "fixed" (bara ks uygulanmaz).
//   Jeneratör: geçici reaktans x′d arkasında sabit EMK (sabit akı bağı): E′ = U_önce + Z′·I_önce, Z′ = R + j·x′d·Ur²/Sr.
//     Yalnız jeneratör beslemeli, yüksüz ve R = 0, cos φst → 0 sınırında d = x′d·s/(1 + x′d·s), s = S_LR/Sr (sources.js voltageDip).
//   Çökme:   d% = 100·(U_önce − U_kalkış)/U_önce    · Kalkış gerilimi: U% = 100·U_kalkış/Un
//   Kalkış momenti (bilgi): Tst/Tn = tLR·kT·(U/Un)²; kT: DOL 1, YD 1/3, AT a²; SS Tst/Tn = tLR·(I_ss/I_LR)² (sabit akım — (U/Un)²
//     çarpanı uygulanmaz, akım sınırı motor gerilim oranını zaten belirler); VFD hesaplanmaz.
//   Yaklaşık denetim (elle hesap biçimi): d ≈ S_kalkış/(S_kalkış + S_k), S_k = U²/|Z_th| (busSk).
//   Eşikler kullanıcı parametresidir: motor ucunda çökme ≤ %15 ve U ≥ %80 Un, diğer bara / yüklerde çökme ≤ %10 ve U ≥ %85 Un
//   başlangıç değerleri YAYGIN UYGULAMADIR (standart değeri değildir).
import { overall } from '../verdict.js';
import * as X from './cmatrix.js';
import { topology } from './opmodes.js';
import {
  solveLoadFlow, summarize, buildLfNetwork, normalizeLfSettings, pickMode, busSk, LF_SOLVERS, PHASES, addCapLoad,
} from './loadflow.js';
import { ETA_DEFAULT, KST_DEFAULT } from '../panel.js';
import { t, tOut, numLocale, localeNum, getOutLang, decimalSep, tcOut } from '../i18n.js';
import { csvRow, csvValue } from '../csvout.js';
import { resolveBus } from './model.js';
import { idealSourceNodes } from './eksikboy.js';
import { toOut } from '../i18nout.js';

const { C } = X;
const SQ3 = Math.sqrt(3);
const HP_KW = 0.746; // 1 hp (mekanik) ≈ 0,7457 kW
const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+v) ? d : +v);
const pos = (v) => { const x = num(v); return x != null && x > 0 ? x : null; };
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));

export const MS_VERSION = 1;
/** Yol verme yöntemleri (hat tarafı eşdeğeri; açıklama başlıkta) */
export const MS_METHODS = {
  DOL: { label: t('Doğrudan (DOL)'), model: 'Z' },
  YD: { label: t('Yıldız-üçgen (1/3)'), model: 'Z' },
  AT: { label: t('Oto-trafo (a²)'), model: 'Z' },
  SS: { label: t('Yumuşak yol verici (akım sınırı)'), model: 'I' },
  VFD: { label: t('Frekans çevirici (≈ anma akımı)'), model: 'I' },
};
/** Kod harfi → kilitli rotor kVA/hp aralığı [alt, üst) (V: ≥ 22,4; üst sınır olarak 22,4 alınır) */
export const CODE_LETTERS = {
  A: [0, 3.15], B: [3.15, 3.55], C: [3.55, 4.0], D: [4.0, 4.5], E: [4.5, 5.0], F: [5.0, 5.6], G: [5.6, 6.3], H: [6.3, 7.1], J: [7.1, 8.0],
  K: [8.0, 9.0], L: [9.0, 10.0], M: [10.0, 11.2], N: [11.2, 12.5], P: [12.5, 14.0], R: [14.0, 16.0], S: [16.0, 18.0], T: [18.0, 20.0], U: [20.0, 22.4], V: [22.4, 22.4],
};
/** Kod harfinden kilitli rotor gücü oranı sLR [kVA/kW] (aralığın üst sınırı — güvenli taraf) */
export function codeLetterSlr(letter) {
  const r = CODE_LETTERS[String(letter ?? '').trim().toUpperCase()];
  return r ? r[1] / HP_KW : null;
}
/** Standart / kaynak başvuruları (yalnız numara ve ad) */
export const REFS = {
  guide: t('IEEE 3002.7-2018 (motor kalkışı etüdü önerilen uygulaması) — yöntem'),
  slr: t('IEC 60034-12 (tasarım N/H: kilitli rotor görünür gücü sLR = S_LR/Pn üst sınırı, kVA/kW)'),
  gen: t('Senkron makine geçici reaktansı x′d: IEC 60034-4-1 (tanım); sabit akı bağı kabulü'),
  lf: t('Yük akışı: geri/ileri süpürme, faz bazında'),
};
/** Başlangıç değerleri — PROJE KABULÜDÜR / YAYGIN UYGULAMADIR (standart değeri değildir) */
export const MS_DEFAULTS = Object.freeze({
  version: MS_VERSION,
  mode: null, // işletme modu (null: yük akışının modu)
  dipMotor: 15, uMinMotor: 80, // % — motor ucunda
  dipOther: 10, uMinOther: 85, // % — diğer bara ve yüklerde
  cosst: 0.3, // kalkış güç katsayısı (girilmemişse)
  xdp: 25, // % — jeneratör x′d (girilmemişse)
  genRX: 0, // R/x′d (jeneratör geçici modeli)
  atTap: 0.65, ssLim: 3, vfdK: 1, vfdCos: 0.95, // yöntem varsayılanları (motor satırında değiştirilebilir)
  tst: 5, // s — kalkış süresi (sıralı kalkışta)
  individual: true, // her motor tek tek (diğerleri çalışıyor)
  sources: {}, // {kaynakId: {xdp, rx}}
  sequence: { on: false, unlistedOff: false, steps: [] }, // steps: [{t: s, motors: [anahtar]}]
  report: true,
});

/** Ayarları doğrular / tamamlar (girdi değişmez) */
export function normalizeMsSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const D = MS_DEFAULTS;
  const pc = (v, d) => { const x = num(v); return x != null && x > 0 && x < 100 ? x : d; };
  const r = {
    version: MS_VERSION,
    mode: o.mode == null || o.mode === '' ? null : String(o.mode),
    dipMotor: pc(o.dipMotor, D.dipMotor), uMinMotor: pc(o.uMinMotor, D.uMinMotor),
    dipOther: pc(o.dipOther, D.dipOther), uMinOther: pc(o.uMinOther, D.uMinOther),
    cosst: num(o.cosst) != null && +o.cosst >= 0 && +o.cosst <= 1 ? +o.cosst : D.cosst,
    xdp: pc(o.xdp, D.xdp), genRX: num(o.genRX) != null && +o.genRX >= 0 && +o.genRX <= 2 ? +o.genRX : D.genRX,
    atTap: num(o.atTap) != null && +o.atTap > 0 && +o.atTap <= 1 ? +o.atTap : D.atTap,
    ssLim: pos(o.ssLim) ?? D.ssLim, vfdK: pos(o.vfdK) ?? D.vfdK,
    vfdCos: num(o.vfdCos) != null && +o.vfdCos > 0 && +o.vfdCos <= 1 ? +o.vfdCos : D.vfdCos,
    tst: pos(o.tst) ?? D.tst,
    individual: o.individual !== false,
    sources: {},
    sequence: { on: !!o.sequence?.on, unlistedOff: !!o.sequence?.unlistedOff, steps: [] },
    report: o.report !== false,
  };
  if (o.sources && typeof o.sources === 'object') {
    for (const [k, v] of Object.entries(o.sources)) {
      if (!v || typeof v !== 'object') continue;
      const e = {};
      if (pc(v.xdp, null) != null) e.xdp = pc(v.xdp, null);
      if (num(v.rx) != null && +v.rx >= 0 && +v.rx <= 2) e.rx = +v.rx;
      if (Object.keys(e).length) r.sources[k] = e;
    }
  }
  for (const s of Array.isArray(o.sequence?.steps) ? o.sequence.steps : []) {
    if (!s || typeof s !== 'object') continue;
    const t = num(s.t);
    if (t == null || t < 0) continue;
    const motors = [...new Set((Array.isArray(s.motors) ? s.motors : []).map((m) => String(m ?? '').trim()).filter(Boolean))];
    r.sequence.steps.push({ t, motors });
  }
  r.sequence.steps.sort((a, b) => a.t - b.t);
  return r;
}

// ---------------------------------------------------------------- motor verisi
/**
 * Motor satırından kalkış verisi. Satır alanları (pano cetveli; yoksa varsayılan):
 *   P (kW, mil) · eta · cos · kst (I_LR/In) · slr (S_LR/Pn kVA/kW) · kstCode (kod harfi) · cosst · start (DOL|YD|AT|SS|VFD)
 *   startTap (AT a) · startLim (SS k×In) · vfdK (VFD k×In) · tst (s) · tlr (T_LR/Tn)
 * @param {object} row · @param {{Unom: number (V; 3F hat, 1F faz-nötr), conn, three?: bool}} o · @param {object} st normalizeMsSettings
 */
export function motorData(row = {}, { Unom = 400, conn = '3F' } = {}, st = normalizeMsSettings()) {
  const assumed = [];
  const Pn = Math.max(0, num(row.P, 0));
  let eta = num(row.eta);
  if (!(eta > 0 && eta <= 1)) { eta = ETA_DEFAULT; assumed.push(`η = ${nf(eta, 2)}`); }
  let cos = num(row.cos);
  if (!(cos > 0 && cos <= 1)) { cos = 0.85; assumed.push('cos φ = 0,85'); }
  const Sin = Pn / (eta * cos); // kVA
  const three = conn === '3F';
  const In = Sin > 0 ? (Sin * 1e3) / (three ? SQ3 * Unom : Unom) : 0;
  // kilitli rotor gücü: kst > sLR > kod harfi > varsayılan kst
  let kst = null, SLR = null, kstSrc = '';
  if (pos(row.kst)) { kst = +row.kst; SLR = kst * Sin; kstSrc = 'I_LR/In'; }
  else if (pos(row.slr)) { SLR = +row.slr * Pn; kst = Sin > 0 ? SLR / Sin : null; kstSrc = 'sLR kVA/kW'; }
  else if (codeLetterSlr(row.kstCode) != null) { SLR = codeLetterSlr(row.kstCode) * Pn; kst = Sin > 0 ? SLR / Sin : null; kstSrc = t('kod harfi {code}', { code: String(row.kstCode).trim().toUpperCase() }); }
  else { kst = KST_DEFAULT; SLR = kst * Sin; kstSrc = t('varsayılan'); assumed.push(`kst = ${KST_DEFAULT}`); }
  let cosst = num(row.cosst);
  if (cosst == null || !(cosst >= 0 && cosst <= 1)) { cosst = st.cosst; assumed.push(`cos φst = ${nf(cosst, 2)}`); }
  const method = MS_METHODS[row.start] ? row.start : 'DOL';
  const tap = num(row.startTap) > 0 && +row.startTap <= 1 ? +row.startTap : st.atTap;
  const ssLim = pos(row.startLim) ?? st.ssLim;
  const vfdK = pos(row.vfdK) ?? st.vfdK;
  const tst = pos(row.tst) ?? st.tst;
  const tlr = pos(row.tlr);
  const ILR = In * (kst ?? 0);
  const ZLR = SLR > 0 ? (Unom * Unom) / (SLR * 1e3) : null; // Ω — 3F: faz başına Y eşdeğeri (Unom hat), 1F: faz-nötr (Unom faz)
  // hat tarafı kalkış: görünür güç (Un'de) ve cos φ
  let Sline = 0, cosLine = cosst, model = 'Z', kT = null, note = '';
  if (method === 'DOL') { Sline = SLR; kT = 1; }
  else if (method === 'YD') {
    if (three) { Sline = SLR / 3; kT = 1 / 3; note = t('yıldızda hat akımı 1/3'); } else { Sline = SLR; kT = 1; note = t('yıldız-üçgen yalnız 3F motorda — DOL gibi alındı'); }
  }
  else if (method === 'AT') { Sline = SLR * tap * tap; kT = tap * tap; note = `a = ${nf(tap, 2)}`; }
  else if (method === 'SS') {
    model = 'I';
    const k = ILR > 0 ? Math.min(ssLim * In, ILR) / In : ssLim;
    Sline = k * Sin; kT = ILR > 0 ? ((k * In) / ILR) ** 2 : null; note = t('akım sınırı {k}×In', { k: nf(k, 2) });
  } else if (method === 'VFD') {
    // d3c/vfdload: satırda sürücü giriş güç katsayısı (pfIn) varsa o, yoksa etüt ayarı vfdCos
    const vc = num(row.pfIn) > 0 && +row.pfIn <= 1 ? +row.pfIn : st.vfdCos;
    model = 'I'; Sline = vfdK * Sin; cosLine = vc; kT = null; note = `${nf(vfdK, 2)}×In, cos φ ${nf(vc, 2)}`;
  }
  return {
    Pn, eta, cos, Sin, In, kst, kstSrc, SLR, ILR, ZLR, cosst, method, methodLabel: MS_METHODS[method].label, tap, ssLim, vfdK, tst, tlr,
    Sline, Iline: Sline > 0 ? (Sline * 1e3) / (three ? SQ3 * Unom : Unom) : 0, cosLine, model, kT, note, assumed, Unom, conn,
  };
}

/** Kilitli rotor empedansı [Ω] (3F: faz başına Y eşdeğeri) — Z_LR = U²/(kst·S_giriş) */
export const lockedRotorZ = (U, kst, Sin_kVA) => (U > 0 && kst > 0 && Sin_kVA > 0 ? (U * U) / (kst * Sin_kVA * 1e3) : null);

/** Kalkış yükü (yük akışı girdisi): tabandaki yükle aynı kimlik / düğüm / bağlantı; fixed (bara ks uygulanmaz) */
export function startingLoad(base, md) {
  const s = Math.max(0, md.cosLine ?? md.cosst ?? 0.3);
  const sin = Math.sqrt(Math.max(0, 1 - s * s));
  return { id: base.id, node: base.node, conn: base.conn, P: md.Sline * s, Q: md.Sline * sin, model: md.model, Unom: base.Unom, fixed: true, meta: { ...(base.meta || {}), starting: true, method: md.method } };
}

/** Yaklaşık çökme (elle hesap biçimi, açılar aynı kabulü) d ≈ S/(S + Sk) [%]; S [kVA], Sk [MVA] */
export function approxDip(S_kVA, Sk_MVA) {
  const s = num(S_kVA, 0), k = num(Sk_MVA, null);
  if (!(s > 0) || !(k > 0)) return 0;
  return (100 * s) / (s + k * 1e3);
}
/**
 * Yaklaşık çökme (doğrusal ΔU biçimi, empedans açıları hesaba katılır) [%]:
 *   k = (R_th·cos φst + X_th·sin φst)/|Z_kalkış|,  |Z_kalkış| = U²/S_kalkış,  d ≈ k/(1 + k)
 *   (açılar aynıysa approxDip ile özdeş; R = 0 ve cos φst = 0 jeneratörde kapalı biçimle özdeş)
 */
export function approxDipZ(Zth, S_kVA, U, cosst) {
  const s = num(S_kVA, 0);
  if (!(s > 0) || !Zth || !(U > 0)) return 0;
  const c = Math.min(1, Math.max(0, num(cosst, 0.3))), sn = Math.sqrt(1 - c * c);
  const k = (Zth.re * c + Zth.im * sn) / ((U * U) / (s * 1e3));
  return k > 0 ? (100 * k) / (1 + k) : 0;
}
/** Kaynaktan düğüme Thevenin empedansı (faz; kaynak iç + ağaç yolu dalları) — busSk ile aynı yol */
export function theveninZ(R, k) {
  let Z = C(), g = 0, cur = k;
  while (cur != null && g++ < 1e6) {
    const p = R.parent.get(cur);
    if (!p) { Z = X.add(Z, R.sources.get(cur)?.Z || C()); break; }
    Z = X.add(Z, R.branches.get(p.branch).Z);
    cur = p.from;
  }
  return Z;
}

/** Jeneratör geçici modeli: Z′ = R + j·x′d·Ur²/Sr */
export function genTransientZ({ Sr, Ur = 400, xdp = 25, rx = 0 } = {}) {
  if (!pos(Sr) || !pos(xdp)) return null;
  const Xd = (xdp / 100) * (Ur * Ur) / (Sr * 1e3);
  return C((rx || 0) * Xd, Xd);
}

// ---------------------------------------------------------------- tek adım (önce / kalkış)
/**
 * Bir kalkış adımını çözer.
 * @param {object} net buildLfNetwork(...).net biçimi {nodes, sources, branches, loads}
 * @param {{startNew: object[], startPrev?: object[], off?: Set|string[], gen?: Map<string, complex>}} spec
 *   startNew: bu adımda kalkan motorların kalkış yükleri (startingLoad) · startPrev: önceki adımlardan hâlâ kalkan motorlar
 *   off: devre dışı yük kimlikleri · gen: kaynak kimliği → geçici empedans Z′ (E′ önceki durumdan türetilir)
 * @param {{solver?, maxIt?, tol?, diversity?, vdRef?, U0?}} o
 * @returns {{pre: {R, S}, start: {R, S}, converged: boolean}}
 */
export function solveStartStep(net, { startNew = [], startPrev = [], off = [], gen = new Map() } = {}, o = {}) {
  const solver = o.solver || solveLoadFlow;
  const opt = { maxIt: o.maxIt ?? 60, tol: o.tol ?? 1e-7, diversity: o.diversity !== false };
  const offS = new Set(off);
  const newIds = new Set(startNew.map((l) => l.id)), prevIds = new Set(startPrev.map((l) => l.id));
  const keep = net.loads.filter((l) => !offS.has(l.id) && !newIds.has(l.id) && !prevIds.has(l.id));
  const sum = (R) => summarize(R, { vdRef: o.vdRef || 'lv', U0: o.U0 || null });
  const preNet = { ...net, loads: [...keep, ...startPrev] };
  const Rp = solver(preNet, opt);
  const Sp = sum(Rp);
  const sources = transientSources(net, Rp, gen);
  const stNet = { ...net, sources, loads: [...keep, ...startPrev, ...startNew] };
  const Rs = solver(stNet, opt);
  const Ss = sum(Rs);
  return { pre: { R: Rp, S: Sp }, start: { R: Rs, S: Ss }, converged: !!(Rp.converged && Rs.converged) };
}

/**
 * Jeneratör geçici modeli: E′ = U_önce + Z′·I_önce (faz başına), Z′ geçici — kaynak listesini döndürür (girdi değişmez).
 * Dinamik kalkış (src/net/motordyn.js) aynı E′'yi tüm benzetim boyunca sabit tutar (AVR yok).
 */
export function transientSources(net, Rp, gen = new Map()) {
  return net.sources.map((s) => {
    const Zp = gen.get(s.id);
    if (!Zp || !Rp.V.has(s.id)) return s;
    const V = Rp.V.get(s.id), I = Rp.Iout.get(s.id) || [C(), C(), C(), C()];
    const E = [0, 1, 2].map((c) => X.add(X.sub(V[c], V[3]), X.mul(Zp, I[c])));
    return { ...s, E, Z: Zp, meta: { ...(s.meta || {}), transient: true } };
  });
}

/** Düğüm gerilimi [V] (3F: en düşük fazlar arası, 1F: faz-nötr) ve anma değerine oranı */
export function nodeVolt(Snode, conn, Unom) {
  if (!Snode?.energized) return null;
  if (conn === '3F') { const U = Math.min(...Snode.ll); return { U, pct: (100 * U) / Unom }; }
  const p = Math.max(0, PHASES.indexOf(conn));
  const U = Snode.mag[p];
  return { U, pct: (100 * U) / Unom };
}
export const busVolt = (Snode) => (Snode?.energized ? { U: Math.min(...Snode.mag), pct: Math.min(...Snode.Uop) } : null);
export const dipOf = (a, b) => (a && b && a.U > 0 ? (100 * (a.U - b.U)) / a.U : null);

// ---------------------------------------------------------------- ağ modelinde etüt
/** Ağdaki motor yükleri (yük akışı girdisindeki kind = motor) ve kalkış verileri */
export function motorsOf(M, net, st = normalizeMsSettings()) {
  const byName = M.G?.topo?.byName || new Map();
  const out = [];
  for (const ld of net.loads) {
    if (ld.meta?.cap) continue;
    const n = M.nodes.get(ld.node);
    // d3c/vfdload: kalkış yöntemi model yük tipinden — sürücülü (VFD) yük devre türü "motor" olmasa da motordur ve VFD ile kalkar
    const vfd = n?.kind === 'load' && n.loadClass === 'vfd' ? n.vfd : null;
    if (ld.meta?.kind !== 'motor' && !vfd) continue;
    const pn = byName.get(ld.meta.pano);
    const row = pn?.circuits?.find((c) => String(c.no) === String(ld.meta.devre)) || null;
    const key = ld.meta.pano != null && ld.meta.devre != null ? `${ld.meta.pano}/${ld.meta.devre}` : ld.id;
    // cos φ: pano satırındaki değer; yük akışının 0,9 varsayılanı (meta.cos) motor verisine taşınmaz — motorData 0,85 kabul eder ve işaretler
    const src = { ...(row || {}), P: n?.P ?? row?.P, cos: row ? row.cos : ld.meta.cos };
    if (vfd) { src.start = 'VFD'; if (vfd.pfInSet) src.pfIn = vfd.pfIn; }
    // d3c/vfdload: devre türü "motor" olmayan VFD yükünde P elektriksel giriş gücüdür (panel.js electricalP η'ya bölmez;
    // yük akışı da P'yi öyle alır) → kalkış tabanı aynı güç olsun: η = 1 (S_giriş = P / cos φ)
    if (vfd && ld.meta?.kind !== 'motor') src.eta = 1;
    const md = motorData(src, { Unom: ld.Unom, conn: ld.conn }, st);
    out.push({ key, id: ld.id, node: ld.node, name: `${ld.meta.name || key}${ld.meta.desc ? ' ' + ld.meta.desc : ''}`, pano: ld.meta.pano, devre: ld.meta.devre, row, base: ld, md });
  }
  return out;
}

/**
 * Etüt hazırlığı (statik ve dinamik kalkış ortak): ayarlar, işletme modu, yük akışı ağı, çözücü seçenekleri, jeneratör geçici
 * empedansları ve kaynak bulguları. src/net/motordyn.js de kullanır.
 * @returns {{lst, st, md0, T, B, issues, issue, solver, so, gen: Map<string, complex>}}
 */
export function msPrepare({ M, mode = null, lfSettings = {}, settings = {}, lookup = null, panelRes = null, source = 'motorstart' }) {
  const lst = normalizeLfSettings(lfSettings);
  const st = normalizeMsSettings(settings);
  const md0 = mode && typeof mode === 'object' ? mode : pickMode(M, mode ?? st.mode ?? lst.mode);
  const T = topology(M, md0);
  const issues = [];
  const issue = (code, severity, text, ids = [], extra = {}) => issues.push({ code, severity, text, ids, source, mode: md0.id, ...extra });
  // YUKAKISI kompanzasyonu: sabit gruplar kalkıştan önce de sonra da devrededir; otomatik kademe kalkış süresinde değişmez, devredeki gücü bilinmez
  const caps = [], auto = [];
  for (const c of lst.comp) {
    const k = c.on ? resolveBus(M, c.bus) : null;
    if (!k || !T.energized.has(k)) continue;
    if (c.mode !== 'fixed') auto.push(M.nodes.get(k)?.name || k);
    else if (c.Qc > 0) addCapLoad(caps, M, k, c.Qc, pos(M.nodes.get(k)?.Un) ?? 400);
  }
  if (auto.length) issue('msAutoComp', 'info', t('Otomatik kademeli kompanzasyon kalkış hesabına katılmadı: {list}', { list: [...new Set(auto)].join(', ') }));
  const B = buildLfNetwork(M, T, lst, { lookup, panelRes, extraLoads: caps });
  const solver = LF_SOLVERS[lst.solver] || solveLoadFlow;
  const u1 = new Map(B.net.loads.filter((l) => l.conn !== '3F').map((l) => [l.node, l.Unom]));
  const so = { solver, maxIt: lst.maxIt, tol: lst.tol, diversity: lst.diversity, vdRef: lst.vdRef, U0: (k) => u1.get(k) ?? null };
  // jeneratörler: geçici model
  const gen = new Map();
  for (const s of B.net.sources) {
    const kind = s.meta?.kind;
    const sid = s.id.replace(/^SRC:/, '');
    if (kind === 'gen') {
      const n = M.nodes.get(s.id);
      const p = n?.params || {};
      const o = st.sources[sid] || st.sources[s.id] || {};
      const xdp = o.xdp ?? pos(p.xdp) ?? st.xdp;
      if (o.xdp == null && !pos(p.xdp)) issue('msGenXd', 'info', t('{name}: x′d girilmemiş — %{xdp} kabul edildi (üretici verisi esastır)', { name: s.name, xdp: nf(xdp, 1) }), [s.id]);
      const Z = genTransientZ({ Sr: pos(p.Sr), Ur: s.meta?.U ?? pos(p.Ur) ?? 400, xdp, rx: o.rx ?? st.genRX });
      if (Z) gen.set(s.id, Z); else issue('msGenData', 'warn', t('{name}: Sr yok — jeneratör ideal kaynak alındı (çökme iyimser)', { name: s.name }), [s.id]);
    } else if (kind === 'ups' || kind === 'pv' || kind === 'storage') {
      issue('msInverter', 'info', t('{name}: evirici beslemeli kalkışta akım sınırı modellenmez (ideal kaynak) — üretici kalkış verisi esastır', { name: s.name }), [s.id]);
    }
  }
  const ideal = idealSourceNodes(M, B.net, gen);
  if (ideal.names.length) {
    const list = ideal.names.map((name) => t('{name}: kaynak verisi yok', { name }));
    issue('msNoSourceZ', 'unchecked', t('Kaynak iç empedansı bilinmiyor ({list}): gerilim çökmesi olduğundan küçük hesaplanır, sınırlar kontrol edilemez. Trafo Sr ve uk ya da şebeke S"kQ girin', { list: ideal.names.join(', ') }));
    for (const id of ideal.nodes) B.missing.set(id, [...(B.missing.get(id) || []), ...list]);
  }
  return { lst, st, md0, T, B, issues, issue, solver, so, gen };
}

/** Durum başına saklanan diğer yük satırı (en büyük çökmeler). Çözümün kendisi saklanmaz: yüzlerce motorda bellek taşardı. */
const OTHERS_MAX = 50;
/**
 * Motor kalkışı etüdü.
 * @param {{M, mode?, lfSettings?, settings?, lookup?, panelRes?}} o
 * @returns {{settings, lfSettings, mode, motors, cases, sequence, issues, net}}
 */
export function runMotorStart({ M, mode = null, lfSettings = {}, settings = {}, lookup = null, panelRes = null }) {
  const { lst, st, md0, T, B, issues, issue, so, gen } = msPrepare({ M, mode, lfSettings, settings, lookup, panelRes });
  const motors = motorsOf(M, B.net, st);
  const byKey = new Map(motors.map((m) => [m.key, m]));
  for (const m of motors) {
    if (m.md.assumed.length) issue('msAssumed', 'info', t('{name}: kabul edilen veri — {list}', { name: m.name, list: m.md.assumed.join(', ') }), [m.id], { key: m.key });
    if (!(m.md.Pn > 0)) issue('msNoPower', 'info', t('{name}: motor gücü yok — etüt dışı', { name: m.name }), [m.id], { key: m.key });
  }
  const live = motors.filter((m) => m.md.Pn > 0 && T.energized.has(m.node));
  for (const m of motors) if (m.md.Pn > 0 && !T.energized.has(m.node)) issue('msDeenergized', 'info', t('{name}: "{name2}" modunda enerjisiz — etüt dışı', { name: m.name, name2: md0.name }), [m.id], { key: m.key });
  const unomOf = new Map(B.net.loads.map((l) => [l.id, l.Unom]));
  const busIds = [...M.nodes.values()].filter((n) => n.kind === 'bus' && T.energized.has(n.id)).map((n) => n.id);

  /** Bir adımın değerlendirmesi */
  const evaluate = (label, extra, newMs, prevMs, offIds) => {
    const r = solveStartStep(B.net, { startNew: newMs.map((m) => startingLoad(m.base, m.md)), startPrev: prevMs.map((m) => startingLoad(m.base, m.md)), off: offIds, gen }, so);
    const Sp = r.pre.S, Ss = r.start.S;
    // yakınsamayan çözümün gerilimleri anlamsızdır (son yinelemenin artığı) — gerilim / çökme / akım değerleri null bırakılır
    const preOk = !!r.pre.R.converged, stOk = !!r.start.R.converged;
    const vPre = (fn) => (preOk ? fn() : null), vSt = (fn) => (stOk ? fn() : null);
    // besleme yolunda boyu girilmemiş kablo varsa çökme yalnız alt sınırdır: aşım kesin, "uygun" denemez
    const tri = (ok, node) => (ok && B.missing.get(node)?.length ? null : ok);
    const startingIds = new Set([...newMs, ...prevMs].map((m) => m.id));
    const buses = busIds.map((id) => {
      const a = vPre(() => busVolt(Sp.nodes.get(id))), b = vSt(() => busVolt(Ss.nodes.get(id)));
      const dip = dipOf(a, b);
      const ok = dip == null || (dip <= st.dipOther + 1e-9 && b.pct >= st.uMinOther - 1e-9);
      return { id, name: M.nodes.get(id)?.name || id, Upre: a?.pct ?? null, Ust: b?.pct ?? null, dip, ok: tri(ok && stOk && preOk, id), Sk: busSk(r.start.R, id) };
    });
    const motorsAt = [...newMs, ...prevMs].map((m) => {
      const a = vPre(() => nodeVolt(Sp.nodes.get(m.node), m.base.conn, m.base.Unom)), b = vSt(() => nodeVolt(Ss.nodes.get(m.node), m.base.conn, m.base.Unom));
      const dip = dipOf(a, b);
      const ok = dip == null || (dip <= st.dipMotor + 1e-9 && b.pct >= st.uMinMotor - 1e-9);
      const ld = stOk ? Ss.loads.get(m.id) : null;
      const Sk = busSk(r.start.R, m.node);
      // sabit empedans (DOL/YD/AT): Tst ∝ (U/Un)²; sabit akım (SS): hat akımı k·In'de tutulur, kT = (k·In/I_LR)² motor gerilim oranını zaten içerir
      const torque = m.md.tlr && m.md.kT != null && b ? m.md.tlr * m.md.kT * (m.md.model === 'I' ? 1 : (b.pct / 100) ** 2) : null;
      return { key: m.key, id: m.id, name: m.name, method: m.md.method, isNew: newMs.includes(m), Upre: a?.pct ?? null, Ust: b?.pct ?? null, dip, ok: tri(ok && stOk && preOk, m.node), I: ld?.energized ? Math.max(...ld.mag) : null, S: ld?.energized ? Math.hypot(ld.P, ld.Q) : null, Sk, approx: approxDipZ(theveninZ(r.start.R, m.node), m.md.Sline, m.base.Unom, m.md.cosLine), torque, uRatio2: b ? (b.pct / 100) ** 2 : null };
    });
    const others = [];
    if (preOk && stOk) for (const l of Ss.loads.values()) {
      if (!l.energized || l.meta?.cap || startingIds.has(l.id)) continue;
      const lp = Sp.loads.get(l.id);
      if (!lp?.energized) continue;
      const a = nodeVolt(Sp.nodes.get(l.node), l.conn, unomOf.get(l.id) ?? 400);
      const b = nodeVolt(Ss.nodes.get(l.node), l.conn, unomOf.get(l.id) ?? 400);
      const dip = dipOf(a, b);
      if (dip == null) continue;
      others.push({ id: l.id, name: `${l.meta?.name || l.id}${l.meta?.desc ? ' ' + l.meta.desc : ''}`, motor: l.meta?.kind === 'motor', Upre: a.pct, Ust: b.pct, dip, ok: tri(dip <= st.dipOther + 1e-9 && b.pct >= st.uMinOther - 1e-9, l.node) });
    }
    others.sort((x, y) => y.dip - x.dip);
    const bad = others.filter((x) => x.ok === false);
    const sources = [...Ss.sources.values()].map((s) => ({ id: s.id, name: s.name, kVApre: Sp.sources.get(s.id)?.kVA ?? null, kVA: s.kVA, Imax: Math.max(...s.mag), Sr: s.Sr, loading: s.loading, transient: gen.has(s.id) }));
    const worstBus = buses.reduce((w, b) => (b.dip != null && (w == null || b.dip > w.dip) ? b : w), null);
    return { label, ...extra, starting: newMs.map((m) => m.key), still: prevMs.map((m) => m.key), off: [...offIds], converged: r.converged, buses, motorsAt, others: others.slice(0, OTHERS_MAX), othersBad: { n: bad.length, worst: bad[0] || null, ids: bad.slice(0, 50).map((x) => x.id) }, sources, worstBus, ok: !r.converged ? false : overall([...buses, ...motorsAt, ...others].map((x) => x.ok)) };
  };

  const cases = [];
  if (st.individual) for (const m of live) cases.push(evaluate(`${m.name} — ${m.md.methodLabel}`, { kind: 'single', key: m.key }, [m], [], []));
  // sıralı kalkış
  let sequence = null;
  if (st.sequence.on && st.sequence.steps.length) {
    const startAt = new Map(); // anahtar → t0
    for (const s of st.sequence.steps) for (const k of s.motors) {
      if (!byKey.has(k)) { issue('msSeqUnknown', 'warn', t('Sıralı kalkış: "{k}" motoru modelde yok — adımdan çıkarıldı', { k }), [], { key: k }); continue; }
      if (startAt.has(k)) { issue('msSeqDup', 'warn', t('Sıralı kalkış: "{k}" birden çok adımda — ilk adım (t = {v1} s) kullanıldı', { k, v1: nf(startAt.get(k), 1) }), [byKey.get(k).id], { key: k }); continue; }
      startAt.set(k, s.t);
    }
    const listed = live.filter((m) => startAt.has(m.key));
    const unlisted = live.filter((m) => !startAt.has(m.key));
    const steps = [];
    const times = [...new Set([...startAt.values()])].sort((a, b) => a - b);
    for (const t of times) {
      const newMs = listed.filter((m) => startAt.get(m.key) === t);
      if (!newMs.length) continue;
      const prevMs = listed.filter((m) => startAt.get(m.key) < t && startAt.get(m.key) + m.md.tst > t + 1e-9);
      const offIds = [...listed.filter((m) => startAt.get(m.key) > t).map((m) => m.id), ...(st.sequence.unlistedOff ? unlisted.map((m) => m.id) : [])];
      const running = listed.filter((m) => startAt.get(m.key) + m.md.tst <= t + 1e-9).map((m) => m.key);
      // bu adımda kalkanlar önceki durumda kapalıdır (solveStartStep önce durumundan çıkarır, kalkışta ekler)
      const c = evaluate(`t = ${nf(t, 1)} s`, { kind: 'step', t, running: [...running, ...(st.sequence.unlistedOff ? [] : unlisted.map((m) => m.key))] }, newMs, prevMs, offIds);
      steps.push(c);
    }
    sequence = { steps, unlisted: unlisted.map((m) => m.key), unlistedOff: st.sequence.unlistedOff, ok: overall(steps.map((s) => s.ok)), // hesaplanan adım yoksa null: denetim yapılmadı
      worst: steps.reduce((w, s) => (s.worstBus && (w == null || s.worstBus.dip > w.worstBus.dip) ? s : w), null) };
  }
  // bulgular
  for (const c of [...cases, ...(sequence?.steps || [])]) {
    const where = c.kind === 'step' ? t('Sıralı kalkış {label}', { label: c.label }) : c.label;
    if (!c.converged) { issue('msNotConverged', 'error', t('{where}: yük akışı yakınsamadı — gerilim çökmesi (kalkış başarısız olabilir) ya da veri hatası', { where }), c.motorsAt.map((m) => m.id), { key: c.key ?? `t${c.t}` }); continue; }
    for (const m of c.motorsAt) {
      if (m.ok !== false) continue;
      issue('msMotorDip', 'warn', t('{where}: {name} ucunda çökme %{dip} (sınır %{dipMotor}), U = %{Ust} Un (alt sınır %{uMinMotor})', { where, name: m.name, dip: nf(m.dip, 1), dipMotor: nf(st.dipMotor, 0), Ust: nf(m.Ust, 1), uMinMotor: nf(st.uMinMotor, 0) }), [m.id], { key: `${c.key ?? 't' + c.t}|${m.key}` });
    }
    for (const b of c.buses) if (b.ok === false) issue('msBusDip', 'warn', t('{where}: {name} barasında çökme %{dip} (sınır %{dipOther}), U = %{Ust} Un (alt sınır %{uMinOther})', { where, name: b.name, dip: nf(b.dip, 1), dipOther: nf(st.dipOther, 0), Ust: nf(b.Ust, 1), uMinOther: nf(st.uMinOther, 0) }), [b.id], { key: `${c.key ?? 't' + c.t}|${b.id}` });
    const badLoads = c.othersBad;
    if (badLoads.n) issue('msLoadDip', 'warn', t('{where}: {length} yükte çökme sınırı aşıldı (en büyük: {v1} %{v2})', { where, length: badLoads.n, v1: badLoads.worst.name, v2: nf(badLoads.worst.dip, 1) }), badLoads.ids, { key: `${c.key ?? 't' + c.t}|yuk` });
    for (const m of c.motorsAt) if (m.torque != null && m.torque < 1 && m.isNew) issue('msTorque', 'warn', t('{where}: {name} kalkış momenti ≈ {torque}·Tn (< 1·Tn) — yük momentini karşılamayabilir', { where, name: m.name, torque: nf(m.torque, 2) }), [m.id], { key: `${c.key ?? 't' + c.t}|${m.key}|T` });
  }
  if (!B.net.sources.length) issue('msNoSource', 'error', t('Enerjili kaynak yok — motor kalkışı hesaplanamadı'), []);
  return { settings: st, lfSettings: lst, mode: md0, T, net: B.net, motors, cases, sequence, issues: [...B.issues.filter((i) => i.severity !== 'info'), ...issues], gen: [...gen.entries()].map(([id, Z]) => ({ id, Z })) };
}

// ---------------------------------------------------------------- CSV
const fx = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '' : (+v).toFixed(d).replace('.', decimalSep(getOutLang())));
/** Sonuç CSV (noktalı virgül, ondalık virgül; Excel TR) */
export function motorStartCsv(R) {
  const st = R.settings;
  const rows = [[tOut('VoltCAD motor kalkışı'), R.mode?.name || '', tOut('motor: çökme ≤ %{dipMotor}, U ≥ %{uMinMotor}', { dipMotor: csvValue(st.dipMotor), uMinMotor: csvValue(st.uMinMotor) }), tOut('diğer: çökme ≤ %{dipOther}, U ≥ %{uMinOther}', { dipOther: csvValue(st.dipOther), uMinOther: csvValue(st.uMinOther) })], []];
  rows.push([tOut('Motorlar'), tcOut('kayıt', 'Anahtar'), 'Pn kW', 'η', 'cos φ', tOut('S giriş kVA'), 'In A', 'kst', tOut('kst kaynağı'), 'S_LR kVA', 'Z_LR Ω', 'cos φst', tOut('Yöntem'), tOut('S kalkış kVA'), tOut('I kalkış A'), 'tst s', tOut('Kabuller')]);
  for (const m of R.motors) rows.push([m.name, m.key, fx(m.md.Pn, 2), fx(m.md.eta, 3), fx(m.md.cos, 3), fx(m.md.Sin, 2), fx(m.md.In, 1), fx(m.md.kst, 2), toOut(m.md.kstSrc), fx(m.md.SLR, 1), fx(m.md.ZLR, 4), fx(m.md.cosst, 2), toOut(m.md.methodLabel), fx(m.md.Sline, 1), fx(m.md.Iline, 1), fx(m.md.tst, 1), m.md.assumed.map((x) => toOut(x)).join(', ')]);
  const caseRows = (c) => {
    rows.push([]);
    rows.push([`${c.kind === 'step' ? tOut('Adım') : tOut('Kalkış')}: ${c.label}`, c.converged ? (c.ok ? tOut('uygun') : c.ok === null ? tOut('Kontrol edilemedi') : tOut('SINIR AŞILDI')) : tOut('YAKINSAMADI')]);
    rows.push([tOut('Motor'), tOut('U önce %'), tOut('U kalkış %'), tOut('Çökme %'), tOut('Yaklaşık %'), 'I A', tOut('Moment ×Tn'), tOut('Durum')]);
    for (const m of c.motorsAt) rows.push([m.name, fx(m.Upre, 2), fx(m.Ust, 2), fx(m.dip, 2), fx(m.approx, 2), fx(m.I, 1), fx(m.torque, 2), m.ok ? tOut('uygun') : m.ok === null ? tOut('Kontrol edilemedi') : tOut('aşıldı')]);
    rows.push([tOut('Bara'), tOut('U önce %'), tOut('U kalkış %'), tOut('Çökme %'), 'Sk MVA', tOut('Durum')]);
    for (const b of c.buses) rows.push([b.name, fx(b.Upre, 2), fx(b.Ust, 2), fx(b.dip, 2), fx(b.Sk, 2), b.ok ? tOut('uygun') : b.ok === null ? tOut('Kontrol edilemedi') : tOut('aşıldı')]);
  };
  for (const c of R.cases) caseRows(c);
  if (R.sequence) for (const c of R.sequence.steps) caseRows(c);
  rows.push([]);
  for (const i of R.issues) rows.push([tOut('Bulgu'), i.severity, toOut(i.text)]);
  return '﻿' + rows.map((r) => csvRow(r)).join('\r\n') + '\r\n';
}

/** Kural motoru için bulgu listesi (ham; ext katmanı kurallara dağıtır) */
export const MS_RULES = {
  'MS.MOTOR': ['msMotorDip'], 'MS.DIGER': ['msBusDip', 'msLoadDip'], 'MS.YAKINSAMA': ['msNotConverged', 'msNoSource'], 'MS.MOMENT': ['msTorque'],
  'MS.VERI': ['msAssumed', 'msGenXd', 'msGenData', 'msInverter', 'msAutoComp', 'msSeqUnknown', 'msSeqDup'],
};
