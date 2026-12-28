// Rahatsız edici ışık / ışık kirliliği denetimi (CIE 150:2017 yöntemi; EN 12464-2 rahatsız edici ışık maddesi — madde
// numaraları doğrulanmalı). Saf mantık, DOM yok; UI: src/ext/outdoor.js (ISIKKIRLILIGI).
//
// Denetlenen büyüklükler (çevre bölgesi E0–E4 kullanıcı seçer; sınırlar src/rules/en12464-2.json "isik_kirliligi"
// bölümünde, programla BOŞ gelir, kullanıcı girer / içe aktarır):
//   Ev  — mülk penceresinde, pencere düzlemine dik (dışa bakan) aydınlık düzeyi [lx]: Ev = Σ I·cos ψ / d²  (illum.js 'En')
//   I   — her armatürün rahatsızlık doğabilecek konuma (pencere noktaları) doğru ışık şiddeti [cd]; en büyüğü denetlenir
//   ULR — tesisin yukarı ışık oranı: kurulu duruşta (eğim/yönelme dahil) yatay düzlemin ÜSTÜNE çıkan akının armatür
//         akısına oranı. ULR = Σ Φ_üst,i / Σ Φ_i,  Φ = ∮ I(ω) dω
//   Akı tümlevi dünya çerçevesinde küresel ızgarayla (orta nokta kuralı) alınır: Θ ∈ [0°, 180°] nadirden açı,
//   φ ∈ [0°, 360°); dΩ = sin Θ dΘ dφ. Θ = 90° her zaman bir hücre sınırıdır; böylece yatay altında kalan dağılım
//   (tam kesimli armatür, eğimsiz) tam olarak ULR = 0 verir.
// Kabuller: engel / gölge yok (görüş açık kabul edilir); I ve Ev yeni durum değerleriyle (MF = 1) verilir (en elverişsiz
// durum); yansıyan ışık (UFR) ve tabela/cephe parıltısı bu birimde hesaplanmaz.
import { intensityC, localAngles, illuminanceAt, measureSpec, contribution } from './illum.js';
import { verticalSurface, surfaceGrid } from './calcsurf.js';
import { birlesik } from '../karar.js';
import { t } from '../i18n.js';
import RULES_JSON from '../rules/en12464-2.json' with { type: 'json' };

const D2R = Math.PI / 180;
const numOrNull = (v) => (v !== '' && v != null && Number.isFinite(+v) ? +v : null);

// ------------------------------------------------------------------ kurallar (çevre bölgeleri)

export const ZONES = ['E0', 'E1', 'E2', 'E3', 'E4'];
export const PERIODS = { once: t('Kısıtlama saatinden önce'), sonra: t('Kısıtlama saatinden sonra') };
const LIMIT_KEYS = ['Ev_once', 'Ev_sonra', 'I_once', 'I_sonra', 'ULR'];

/** isik_kirliligi bölümünü doğrular. @returns {string[]} hatalar */
export function validateObtrusiveRules(json) {
  const errors = [];
  const ik = json?.isik_kirliligi;
  if (ik == null) return errors;
  if (typeof ik !== 'object' || Array.isArray(ik)) return [t('isik_kirliligi bir nesne olmalı')];
  if (ik.bolgeler != null && !Array.isArray(ik.bolgeler)) return [t('isik_kirliligi.bolgeler bir dizi olmalı')];
  (ik.bolgeler || []).forEach((z, i) => {
    if (!z || !ZONES.includes(String(z.kod))) { errors.push(t('isik_kirliligi.bolgeler[{i}].kod E0…E4 olmalı', { i })); return; }
    for (const k of LIMIT_KEYS) {
      const v = z[k];
      if (v == null || v === '') continue;
      if (!(Number.isFinite(+v) && +v >= 0)) errors.push(t('{zone}.{key} ≥ 0 sayı ya da null olmalı', { zone: z.kod, key: k }));
      else if (k === 'ULR' && +v > 1) errors.push(t('{zone}.ULR 0…1 aralığında olmalı', { zone: z.kod }));
    }
  });
  return errors;
}

/** Bölge tablosu: Map(kod → {code, name, Ev:{once, sonra}, I:{once, sonra}, ULR}) — eksik bölgeler base'den */
export function normalizeObtrusiveRules(json, base = RULES_JSON) {
  const own = Array.isArray(json?.isik_kirliligi?.bolgeler) ? json.isik_kirliligi.bolgeler : [];
  const def = Array.isArray(base?.isik_kirliligi?.bolgeler) ? base.isik_kirliligi.bolgeler : [];
  const zones = new Map();
  for (const code of ZONES) {
    const z = own.find((x) => x?.kod === code) || def.find((x) => x?.kod === code) || { kod: code };
    zones.set(code, {
      code, name: String(z.ad ?? code),
      Ev: { once: numOrNull(z.Ev_once), sonra: numOrNull(z.Ev_sonra) },
      I: { once: numOrNull(z.I_once), sonra: numOrNull(z.I_sonra) },
      ULR: numOrNull(z.ULR),
    });
  }
  const ik = json?.isik_kirliligi || base?.isik_kirliligi || {};
  return { zones, verified: ik.dogrulandi === true, clause: String(ik.madde ?? '') };
}
export const DEFAULT_OBTRUSIVE = normalizeObtrusiveRules(RULES_JSON);

/** Seçilen bölge ve dönemin sınırları: {Ev, I, ULR} (null: denetim yok) */
export function zoneLimits(rules, code, period = 'once') {
  const z = rules.zones.get(code);
  if (!z) throw new Error(t('Bilinmeyen çevre bölgesi: {code}', { code }));
  const p = period === 'sonra' ? 'sonra' : 'once';
  return { code, name: z.name, period: p, Ev: z.Ev[p], I: z.I[p], ULR: z.ULR };
}

// ------------------------------------------------------------------ akı tümlevi

/**
 * Hazırlanmış armatürün (illum.prepareInstance) dünya çerçevesinde akısı: toplam ve yatay üstü [lm] (k dahil).
 * @param {{dTheta?:number, dPhi?:number}} [o] adımlar [°] (90 / dTheta tam sayı olacak şekilde yuvarlanır)
 */
export function fluxSplitWorld(prep, { dTheta = 1, dPhi = 5 } = {}) {
  const nHalf = Math.max(1, Math.round(90 / Math.max(0.1, dTheta)));
  const dT = (90 / nHalf) * D2R;
  const nP = Math.max(4, Math.round(360 / Math.max(0.5, dPhi)));
  const dP = (2 * Math.PI) / nP;
  let down = 0, upF = 0;
  const cphi = new Float64Array(nP), sphi = new Float64Array(nP);
  for (let j = 0; j < nP; j++) { const p = (j + 0.5) * dP; cphi[j] = Math.cos(p); sphi[j] = Math.sin(p); }
  for (let i = 0; i < 2 * nHalf; i++) {
    const T = (i + 0.5) * dT, sT = Math.sin(T), cT = Math.cos(T);
    const w = sT * dT * dP;
    let row = 0;
    for (let j = 0; j < nP; j++) {
      const { C, gamma } = localAngles(prep, sT * cphi[j], sT * sphi[j], -cT);
      row += intensityC(prep.ph, C, gamma);
    }
    if (i < nHalf) down += row * w; else upF += row * w;
  }
  const k = prep.k;
  return { total: (down + upF) * k, up: upF * k, down: down * k, ULR: down + upF > 0 ? upF / (down + upF) : 0 };
}

/**
 * Fotometrinin yerel çerçevede γ1…γ2 kuşağındaki akısı [lm] (şiddetler dosya ölçeğinde; ör. ULOR = partialFlux(90,180)/toplam).
 * @param {object} ph tip C fotometri
 */
export function partialFlux(ph, g1 = 0, g2 = 180, { dG = 1, dC = 5 } = {}) {
  const a = Math.max(0, Math.min(180, Math.min(g1, g2))), b = Math.max(0, Math.min(180, Math.max(g1, g2)));
  if (!(b > a)) return 0;
  const nG = Math.max(1, Math.round((b - a) / Math.max(0.05, dG)));
  const dg = ((b - a) / nG) * D2R;
  const nC = ph.sym === 'rot' || ph.planes?.length === 1 ? 1 : Math.max(4, Math.round(360 / Math.max(0.5, dC)));
  const dc = (2 * Math.PI) / nC;
  let F = 0;
  for (let i = 0; i < nG; i++) {
    const g = a * D2R + (i + 0.5) * dg;
    let row = 0;
    for (let j = 0; j < nC; j++) row += intensityC(ph, ((j + 0.5) * dc) / D2R, g / D2R);
    F += row * Math.sin(g) * dg * dc;
  }
  return F;
}

/** Aynı tip + duruş + çarpandaki armatürler tek kez tümlenir (önbellek anahtarı) */
const poseKey = (L) => `${L.type?.id ?? ''}|${L.s}|${L.R.map((v) => v.toFixed(6)).join(',')}`;

/**
 * Tesisin yukarı ışık oranı. @param {object[]} scene prepareScene çıktısı
 * @returns {{ULR, up, total, per: {i, name, typeId, ULR, up, total}[]}}
 */
export function installationULR(scene, o = {}) {
  const cache = new Map();
  let up = 0, total = 0;
  const per = scene.map((L, i) => {
    const key = poseKey(L);
    let base = cache.get(key);
    if (!base) {
      base = fluxSplitWorld({ ...L, k: 1 }, o);
      cache.set(key, base);
    }
    const r = { i, name: L.inst?.name || '', typeId: L.type?.id || '', ULR: base.ULR, up: base.up * L.k, total: base.total * L.k };
    up += r.up; total += r.total;
    return r;
  });
  return { ULR: total > 0 ? up / total : 0, up, total, per };
}

// ------------------------------------------------------------------ pencere: Ev ve I

/**
 * Pencere (düşey dikdörtgen) tanımı → hesap yüzeyi. p0, p1: planda pencere doğrusu [m]; z0, z1: alt/üst kot [m].
 * face: 'auto' (normal armatürlerin ağırlık merkezine doğru), 'right' | 'left' (p0→p1 doğrusunun sağı/solu).
 */
export function windowSurface({ p0, p1, z0 = 0, z1 = 1.5, face = 'auto', name = '' }, scene = []) {
  let flip = face === 'left';
  if (face === 'auto' && scene.length) {
    let cx = 0, cy = 0;
    for (const L of scene) { cx += L.x; cy += L.y; }
    cx /= scene.length; cy /= scene.length;
    const dx = p1[0] - p0[0], dy = p1[1] - p0[1];
    const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
    // sağ normal (dy, −dx); ağırlık merkezi sol taraftaysa çevir
    flip = (cx - mx) * dy + (cy - my) * -dx < 0;
  }
  return verticalSurface({ p0, p1, z0, z1, flip, name, role: 'free', edgeBand: 0 });
}

/**
 * Pencerede düşey aydınlık düzeyi ve pencereye doğru ışık şiddeti.
 * @param {object[]} scene @param {object} win windowSurface çıktısı ya da tanımı
 * @param {{spacing?:number, maxNodes?:number, visible?:Function}} [o] spacing: pencere ızgara aralığı [m] (varsayılan 0,5)
 * @returns {{EvMax, EvAvg, at:{x,y,z}, Imax, Iat:{x,y,z}, Ilum:{name,typeId,i}, n, normal}}
 */
export function windowCheck(scene, win, o = {}) {
  const s = win.U ? win : windowSurface(win, scene);
  const g = surfaceGrid(s, { spacing: o.spacing > 0 ? o.spacing : 0.5, edgeBand: 0, avoidLum: false, maxNodes: o.maxNodes || 4000 });
  const m = measureSpec('En', { n: s.N });
  const meas = measureSpec('Eh');
  let EvMax = -Infinity, sum = 0, at = null, Imax = 0, Iat = null, Ilum = null;
  for (const p of g.pts) {
    const E = illuminanceAt(scene, [p.x, p.y, p.z], m, { visible: o.visible || null });
    sum += E;
    if (E > EvMax) { EvMax = E; at = { x: p.x, y: p.y, z: p.z }; }
    scene.forEach((L, i) => {
      const c = contribution(L, p.x, p.y, p.z, meas, null);
      // yalnız pencerenin baktığı yarı uzaydaki armatürler pencereyi görebilir
      const facing = (L.x - p.x) * s.N[0] + (L.y - p.y) * s.N[1] + (L.z - p.z) * s.N[2] > 0;
      if (facing && c.I > Imax) { Imax = c.I; Iat = { x: p.x, y: p.y, z: p.z }; Ilum = { i, name: L.inst?.name || '', typeId: L.type?.id || '' }; }
    });
  }
  return { EvMax: Math.max(0, EvMax), EvAvg: sum / g.pts.length, at, Imax, Iat, Ilum, n: g.pts.length, normal: s.N, surface: s };
}

/** Gözlemci noktasına doğru her armatürün şiddeti [cd], büyükten küçüğe */
export function intensitiesToward(scene, p) {
  const m = measureSpec('Eh');
  return scene.map((L, i) => ({ i, name: L.inst?.name || '', typeId: L.type?.id || '', I: contribution(L, p.x, p.y, p.z, m, null).I }))
    .sort((a, b) => b.I - a.I);
}

// ------------------------------------------------------------------ denetim

/**
 * Değerleri bölge sınırlarıyla karşılaştırır. v: {Ev (en büyük pencere Ev), I (en büyük), ULR}
 * @returns {{key, label, value, limit, ok}[]} (sınır null ise satır var, ok null)
 */
export function checkObtrusive(v, lim) {
  const row = (key, label, value, limit) => ({ key, label, value: Number.isFinite(value) ? value : null, limit, ok: limit == null || !Number.isFinite(value) ? null : value <= limit + 1e-9 });
  return [
    row('Ev', t('Pencerede Ev (en büyük) [lx]'), v.Ev, lim.Ev),
    row('I', t('Kaynak şiddeti I (en büyük) [cd]'), v.I, lim.I),
    row('ULR', t('Yukarı ışık oranı ULR'), v.ULR, lim.ULR),
  ];
}

/**
 * ISIKKIRLILIGI çekirdeği.
 * @param {object[]} scene MF = 1 ile hazırlanmış sahne
 * @param {{windows?: object[], zone: string, period?: 'once'|'sonra', rules?: object, spacing?: number, dTheta?, dPhi?}} o
 */
export function computeObtrusive(scene, o = {}) {
  if (!scene.length) throw new Error(t('Armatür yok'));
  const rules = o.rules || DEFAULT_OBTRUSIVE;
  const lim = zoneLimits(rules, o.zone || 'E2', o.period);
  const wins = (o.windows || []).map((w, i) => {
    const r = windowCheck(scene, w, { spacing: o.spacing });
    const own = { Ev: r.EvMax, I: r.Imax };
    return { i, name: w.name || t('Pencere {n}', { n: i + 1 }), def: w, ...r, checks: checkObtrusive({ ...own, ULR: NaN }, { ...lim, ULR: null }).filter((c) => c.key !== 'ULR') };
  });
  const ulr = installationULR(scene, { dTheta: o.dTheta, dPhi: o.dPhi });
  const Ev = wins.length ? Math.max(...wins.map((w) => w.EvMax)) : NaN;
  const I = wins.length ? Math.max(...wins.map((w) => w.Imax)) : NaN;
  const checks = checkObtrusive({ Ev, I, ULR: ulr.ULR }, lim);
  const warnings = [];
  if (!rules.verified) warnings.push(t('Işık kirliliği sınır tablosu doğrulanmamış (isik_kirliligi.dogrulandi: false)'));
  if ([lim.Ev, lim.I, lim.ULR].every((x) => x == null)) warnings.push(t('{zone} bölgesi için sınır girilmemiş — yalnız değerler raporlanır (sınırları TS EN 12464-2 / CIE 150\'den girin)', { zone: lim.code }));
  if (!wins.length) warnings.push(t('Pencere tanımlanmadı — yalnız ULR hesaplandı'));
  const lims = checks.filter((c) => c.limit != null);
  // sınırı tabloya girilmemiş ölçüt denetlenmemiştir: ötekiler sağlansa da genel karar "uygun" olmaz
  const noLim = checks.filter((c) => c.limit == null);
  if (lims.length && noLim.length) warnings.push(t('Sınırı girilmemiş ölçüt kontrol edilemedi: {list}', { list: noLim.map((c) => c.key).join(', ') }));
  const ok = birlesik(checks.map((c) => c.ok));
  return { zone: lim, windows: wins, ulr, Ev, I, checks, ok, warnings };
}
