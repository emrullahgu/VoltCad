// EN 12464-2 dış çalışma alanları + kamaşma değerlendirmesi GR (CIE 112). Saf mantık, DOM yok; UI: src/ext/outdoor.js (DISALAN).
// Aydınlık düzeyi src/light/illum.js (3B doğrudan bileşen), ızgara ve yüzeyler src/light/calcsurf.js ile hesaplanır.
//
// Dış alan: planda kapalı halka(lar), z kotunda yatay (ya da eğimli: slope/az) hesap yüzeyi. Izgara EN 12464-1 ile aynı
// bağıntıdır (p = 0,2·5^log10(d), p ≤ 10 m); dış alanda kenar bandı varsayılan 0'dır. İstatistik: Em, Emin, Uo = Emin/Em.
//
// GR (CIE 112:1994 yöntemi; EN 12464-2 kamaşma sınırı GR_L ile karşılaştırılır — madde numaraları doğrulanmalı):
//   GR  = 27 + 24 · log10( Lvl / Lve^a )          a = 0,9 (araştırma belgesi; 0,8 da bildirilir → "doğrulanmalı", DR §9)
//   Lvl = 10 · Σ_i E_göz,i / θi²                   [cd/m²] armatürlerin oluşturduğu örtü (veiling) parıltısı
//         E_göz,i: i. armatürün gözde, bakış doğrultusuna dik düzlemde oluşturduğu aydınlık düzeyi [lx]
//         θi: bakış doğrultusu ile armatür doğrultusu arası açı [derece]; θ < θmin (1,5°) ise θmin alınır, θ > θmax (60°) alınmaz
//   Lve = k · ρ · E_hav / π                         [cd/m²] çevrenin eşdeğer örtü parıltısı, k = 0,035
//         ρ: alanın ortalama yansıtması, E_hav: alanın ortalama yatay aydınlık düzeyi [lx]
//   Gözlemci: göz yüksekliği 1,5 m, bakış yatayın 2° altında; gözlemci noktaları hesap ızgarası, bakış yönleri açı adımıyla
//   taranır (varsayılan 45°); alanın GR değeri tüm nokta ve yönlerin en büyüğüdür.
// Bağıntılar ve sabitler src/rules/en12464-2.json'dadır (kullanıcı doğrulamalı). Standart metni kopyalanmamıştır.
import { illuminanceAt, measureSpec, contribution } from './illum.js';
import { horizontalSurface, inclinedSurface, surfaceGrid, evalSurface, surfaceStats, loopsArea, normalizeRules as normalizeGridRules } from './calcsurf.js';
import { decimalSep, fmtNum, t } from '../i18n.js';
import RULES_JSON from '../rules/en12464-2.json' with { type: 'json' };

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
const num = (v, d) => (v !== '' && v != null && Number.isFinite(+v) ? +v : d);
const numOrNull = (v) => (v !== '' && v != null && Number.isFinite(+v) ? +v : null);

// ------------------------------------------------------------------ kurallar

/** Programla gelen kural şablonu (doğrulanmamış, sınırlar boş) */
export const DEFAULT_OUTDOOR_RULES_JSON = RULES_JSON;

/**
 * Kural JSON'unu doğrular (dış alan bölümü: izgara, gr, profiller). Işık kirliliği bölümü obtrusive.js'de doğrulanır.
 * @returns {{rules: object, errors: string[]}}
 */
export function validateOutdoorRules(json, base = RULES_JSON) {
  const errors = [];
  if (!json || typeof json !== 'object' || Array.isArray(json)) return { rules: normalizeOutdoorRules(base), errors: [t('Kural verisi bir JSON nesnesi olmalı')] };
  const g = json.gr || {};
  const pos = (v, k) => { if (v != null && v !== '' && !(Number.isFinite(+v) && +v > 0)) errors.push(t('{key} > 0 olmalı', { key: k })); };
  pos(g.us, 'gr.us'); pos(g.lve_katsayi, 'gr.lve_katsayi'); pos(g.theta_min_derece, 'gr.theta_min_derece'); pos(g.theta_max_derece, 'gr.theta_max_derece'); pos(g.aci_adimi_derece, 'gr.aci_adimi_derece');
  if (g.us != null && +g.us > 2) errors.push(t('gr.us 0…2 aralığında olmalı'));
  if (g.theta_max_derece != null && +g.theta_max_derece > 90) errors.push(t('gr.theta_max_derece ≤ 90 olmalı'));
  if (g.theta_min_derece != null && g.theta_max_derece != null && +g.theta_min_derece >= +g.theta_max_derece) errors.push(t('gr.theta_min_derece < gr.theta_max_derece olmalı'));
  if (g.goz_yuksekligi_m != null && !(Number.isFinite(+g.goz_yuksekligi_m) && +g.goz_yuksekligi_m >= 0)) errors.push(t('gr.goz_yuksekligi_m ≥ 0 olmalı'));
  if (g.bakis_asagi_derece != null && !(Number.isFinite(+g.bakis_asagi_derece) && Math.abs(+g.bakis_asagi_derece) < 90)) errors.push(t('gr.bakis_asagi_derece |·| < 90 olmalı'));
  const iz = json.izgara || {};
  pos(iz.katsayi, 'izgara.katsayi'); pos(iz.taban, 'izgara.taban'); pos(iz.p_ust_sinir_m, 'izgara.p_ust_sinir_m');
  if (iz.kenar_bandi_m != null && !(+iz.kenar_bandi_m >= 0)) errors.push(t('izgara.kenar_bandi_m ≥ 0 olmalı'));
  if (json.profiller != null) {
    if (!Array.isArray(json.profiller)) errors.push(t('profiller bir dizi olmalı'));
    else json.profiller.forEach((p, i) => {
      if (!p || typeof p.ref !== 'string' || !p.ref.trim()) errors.push(t('profiller[{i}].ref gerekli', { i }));
      if (!(Number.isFinite(+p?.Em) && +p.Em > 0)) errors.push(t('profiller[{i}].Em > 0 olmalı', { i }));
      if (p?.Uo != null && !(+p.Uo >= 0 && +p.Uo <= 1)) errors.push(t('profiller[{i}].Uo 0…1 aralığında olmalı', { i }));
      if (p?.GRL != null && !(+p.GRL > 0 && +p.GRL < 100)) errors.push(t('profiller[{i}].GRL 0…100 aralığında olmalı', { i }));
      if (p?.Ra != null && !(+p.Ra >= 0 && +p.Ra <= 100)) errors.push(t('profiller[{i}].Ra 0…100 aralığında olmalı', { i }));
    });
  }
  return { rules: normalizeOutdoorRules(json, base), errors };
}

/** Kural nesnesini hesapta kullanılan düz biçime çevirir (eksik alanlar base'den) */
export function normalizeOutdoorRules(json, base = RULES_JSON) {
  const j = json && typeof json === 'object' ? json : {};
  const B = base || {};
  const g = { ...(B.gr || {}), ...(j.gr || {}) };
  const iz = { ...(B.izgara || {}), ...(j.izgara || {}) };
  const grid = normalizeGridRules({ izgara: iz }).grid;
  grid.edgeBand = Math.max(0, num(iz.kenar_bandi_m, 0));
  const profiles = (Array.isArray(j.profiller) ? j.profiller : B.profiller || [])
    .filter((p) => p && typeof p.ref === 'string' && Number.isFinite(+p.Em))
    .map((p) => ({ ref: p.ref.trim(), name: String(p.ad ?? p.name ?? p.ref), Em: +p.Em, Uo: numOrNull(p.Uo), GRL: numOrNull(p.GRL), Ra: numOrNull(p.Ra), sample: !!p.ornek }));
  const tmin = Math.max(0.01, num(g.theta_min_derece, 1.5)), tmax = Math.min(90, num(g.theta_max_derece, 60));
  return {
    label: String(j.etiket ?? B.etiket ?? ''),
    verified: j.dogrulandi === true,
    clause: String(j.kaynak_madde ?? B.kaynak_madde ?? ''),
    grid,
    gr: {
      exp: num(g.us, 0.9), expVerified: g.us_dogrulandi === true, eyeH: num(g.goz_yuksekligi_m, 1.5), down: num(g.bakis_asagi_derece, 2),
      thetaMin: tmin, thetaMax: tmax > tmin ? tmax : 60, step: Math.max(1, num(g.aci_adimi_derece, 45)), kLve: num(g.lve_katsayi, 0.035), clause: String(g.madde ?? ''),
    },
    profiles,
  };
}
export const DEFAULT_OUTDOOR_RULES = normalizeOutdoorRules(RULES_JSON);

/** Profil + kullanıcı değerlerinden gereksinim: {Em, Uo, GRL, Ra} (null: denetim yok). o: {ref, Em, Uo, GRL, Ra} */
export function outdoorRequirement(o = {}, rules = DEFAULT_OUTDOOR_RULES) {
  const p = o.ref ? rules.profiles.find((x) => x.ref === o.ref) || null : null;
  const pick = (k) => { const v = numOrNull(o[k]); return v != null ? v : p ? p[k] ?? null : null; };
  return { ref: p?.ref || null, name: p?.name || null, sample: !!p?.sample, Em: pick('Em'), Uo: pick('Uo'), GRL: pick('GRL'), Ra: pick('Ra') };
}

// ------------------------------------------------------------------ alan

/**
 * Dış hesap alanı (yatay ya da eğimli). loops: planda halkalar [m] (düz [x,y,…] ya da {x,y,b});
 * z: kot [m]; slope: eğim [°] (0: yatay), az: yükselen yön [°].
 */
export function outdoorSurface({ loops, z = 0, slope = 0, az = 0, rules = DEFAULT_OUTDOOR_RULES, ...meta }) {
  const m = { role: 'free', edgeBand: rules.grid.edgeBand, ...meta };
  if (Math.abs(+slope || 0) > 1e-9) return inclinedSurface({ ...m, loops, z0: z, slope: +slope, az: +az || 0 });
  return horizontalSurface({ ...m, loops, z });
}

/**
 * Alanı hesaplar: ızgara (calcsurf) + noktalarda E (illum.js) + istatistik.
 * @param {object} s outdoorSurface çıktısı @param {object[]} scene prepareScene çıktısı
 * @param {{spacing?:number, rules?:object, measure?:string, visible?:Function, maxNodes?:number}} [o]
 */
export function evalOutdoorArea(s, scene, o = {}) {
  const rules = o.rules || DEFAULT_OUTDOOR_RULES;
  const r = evalSurface(s, scene, { ...o, rules: { grid: rules.grid }, spacing: o.spacing ?? s.spacing ?? 0, edgeBand: o.edgeBand ?? s.edgeBand ?? rules.grid.edgeBand });
  // eğik yüzeyde Lve için yatay ortalama ayrıca hesaplanır (yatay yüzeyde Em ile aynıdır)
  let Ehav = r.stats.Em;
  if (s.orient !== 'h' || s.N[2] < 0.999999) {
    const m = measureSpec('Eh');
    let sum = 0;
    for (const p of r.grid.pts) sum += illuminanceAt(scene, [p.x, p.y, p.z], m, { visible: o.visible || null });
    Ehav = sum / r.grid.pts.length;
  }
  return { ...r, Ehav };
}

/** Sonuç denetimi: {Em, Uo, GR, Ra} değerleri, req gereksinimi → [{key, label, value, limit, op, ok}] */
export function checkOutdoor(v = {}, req = {}) {
  const out = [];
  const add = (key, label, value, limit, op) => {
    if (limit == null) return;
    // sınır 0 / eksi ya da değer olanaksız (Ra > 100, Uo > 1): denetim yapılmış sayılmaz
    const absurd = !(limit > 0) || (key === 'Ra' && !(value > 0 && value <= 100)) || (key === 'Uo' && value > 1 + 1e-9);
    const ok = Number.isFinite(value) && !absurd ? (op === '≥' ? value >= limit - 1e-9 : value <= limit + 1e-9) : null;
    out.push({ key, label, value: Number.isFinite(value) ? value : null, limit, op, ok });
  };
  add('Em', t('Em (ortalama)'), v.Em, req.Em, '≥');
  add('Uo', t('Uo = Emin / Em'), v.Uo, req.Uo, '≥');
  add('GR', t('GR (en büyük)'), v.GR, req.GRL, '≤');
  add('Ra', t('Ra (renksel geriverim)'), v.Ra, req.Ra, '≥');
  return out;
}
/** Değeri bilinmediği için denetlenemeyen gereksinimler (kısa ad: Em, Uo, GR, Ra) */
export const uncheckedOf = (checks) => (checks || []).filter((c) => c.ok == null && c.limit != null).map((c) => c.key);
/** Denetim listesinin özeti: true (hepsi uygun), false (biri uygun değil), null (denetim yok / değer eksik) */
export function verdictOf(checks) {
  if (!checks.length) return null;
  if (checks.some((c) => c.ok === false)) return false;
  return checks.every((c) => c.ok === true) ? true : null;
}

// ------------------------------------------------------------------ GR

/** GR = 27 + 24·log10(Lvl / Lve^a). Lvl ≤ 0 → −∞ (kamaşma yok) */
export function grFromL(Lvl, Lve, exp = 0.9) {
  if (!(Lve > 0)) throw new Error(t('Lve > 0 olmalı (ρ ve ortalama yatay aydınlık düzeyini denetleyin)'));
  if (!(Lvl > 0)) return -Infinity;
  return 27 + 24 * Math.log10(Lvl / Lve ** exp);
}
/** Lve = k · ρ · E_hav / π */
export function lveOf(rho, Ehav, k = 0.035) {
  return (k * +rho * +Ehav) / Math.PI;
}
/** Bakış doğrultusu (birim): planda az [°] (dünya +X'ten saat yönü tersine), yatayın down [°] altında */
export function sightDir(azDeg, downDeg = 2) {
  const a = azDeg * D2R, d = downDeg * D2R;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), -Math.sin(d)];
}

/**
 * Tek gözlemci, tek bakış yönünde GR.
 * @param {object[]} scene @param {{x,y,z}} eye metre (z: göz kotu) @param {number} azDeg
 * @param {{Lve:number, exp?:number, down?:number, thetaMin?:number, thetaMax?:number, visible?:Function, detail?:boolean}} o
 * @returns {{GR:number, Lvl:number, Lve:number, az:number, n:number, parts?:object[]}} n: hesaba giren armatür sayısı
 */
export function grAt(scene, eye, azDeg, { Lve, exp = 0.9, down = 2, thetaMin = 1.5, thetaMax = 60, visible = null, detail = false } = {}) {
  const dir = sightDir(azDeg, down);
  const m = measureSpec('Eeye', { dir, half: thetaMax });
  let Lvl = 0, n = 0;
  const parts = detail ? [] : null;
  for (const L of scene) {
    const vx = L.x - eye.x, vy = L.y - eye.y, vz = L.z - eye.z;
    const d = Math.hypot(vx, vy, vz);
    if (!(d > 1e-9)) continue;
    const c = Math.max(-1, Math.min(1, (vx * dir[0] + vy * dir[1] + vz * dir[2]) / d));
    const th = Math.acos(c) * R2D;
    if (th > thetaMax + 1e-9) continue;
    const r = contribution(L, eye.x, eye.y, eye.z, m, visible);
    if (!(r.E > 0)) continue;
    const t = Math.max(th, thetaMin);
    const lv = (10 * r.E) / (t * t);
    Lvl += lv; n++;
    if (parts) parts.push({ E: r.E, theta: th, Lv: lv, I: r.I, lum: L });
  }
  const out = { GR: grFromL(Lvl, Lve, exp), Lvl, Lve, az: azDeg, n };
  if (parts) out.parts = parts;
  return out;
}

/** Açı listesi: from → to (to ≤ from: 360° sarar), adım step; en çok 360 yön */
export function sweepAngles(from = 0, to = 360, step = 45) {
  const st = Math.max(0.5, +step || 45);
  let span = (+to || 0) - (+from || 0);
  if (!(span > 0)) span += 360;
  span = Math.min(360, span);
  const full = span >= 360 - 1e-9;
  const n = Math.min(360, Math.floor(span / st + 1e-9) + (full ? 0 : 1));
  return Array.from({ length: Math.max(1, n) }, (_, i) => (((+from || 0) + i * st) % 360 + 360) % 360);
}

/**
 * Gözlemci noktası için bakış taraması. @returns {{rows: {az, GR, Lvl, n}[], max: {az, GR, Lvl}}}
 */
export function grSweep(scene, eye, o = {}) {
  const rows = sweepAngles(o.from ?? 0, o.to ?? 360, o.step ?? 45).map((az) => {
    const r = grAt(scene, eye, az, o);
    return { az, GR: r.GR, Lvl: r.Lvl, n: r.n };
  });
  let max = rows[0];
  for (const r of rows) if (r.GR > max.GR) max = r;
  return { rows, max };
}

/**
 * Gözlemci noktaları: hesap ızgarası noktaları; çok noktada eşit adımlı seyreltme (en çok maxObs).
 * @param {{pts:{x,y,z}[]}} grid @returns {{x,y,z}[]} göz kotu = nokta z + eyeH
 */
export function observerPoints(grid, { eyeH = 1.5, maxObs = 400 } = {}) {
  const P = grid.pts || [];
  const k = Math.max(1, Math.ceil(P.length / Math.max(1, maxObs)));
  const out = [];
  for (let i = 0; i < P.length; i += k) out.push({ x: P[i].x, y: P[i].y, z: P[i].z + eyeH });
  return out;
}

/**
 * Alanın GR değerlendirmesi: gözlemci noktaları × bakış yönleri, en büyük GR.
 * @param {object[]} scene @param {{x,y,z}[]} observers göz konumları (m)
 * @param {{rho:number, Ehav:number, exp?, down?, thetaMin?, thetaMax?, from?, to?, step?, kLve?, visible?}} o
 * @returns {{max: {GR, az, obs, Lvl}, Lve, per: {obs, GR, az}[], exp, n}}
 */
export function grArea(scene, observers, o = {}) {
  const rho = +o.rho, Ehav = +o.Ehav;
  if (!(rho > 0 && rho <= 1)) throw new Error(t('Alan yansıtması ρ 0 < ρ ≤ 1 olmalı'));
  if (!(Ehav > 0)) throw new Error(t('Ortalama yatay aydınlık düzeyi sıfır — GR hesaplanamaz'));
  if (!observers?.length) throw new Error(t('GR için gözlemci noktası yok'));
  const Lve = lveOf(rho, Ehav, o.kLve ?? 0.035);
  const per = [];
  let max = null;
  for (const eye of observers) {
    const sw = grSweep(scene, eye, { ...o, Lve });
    per.push({ obs: eye, GR: sw.max.GR, az: sw.max.az, Lvl: sw.max.Lvl });
    if (!max || sw.max.GR > max.GR) max = { GR: sw.max.GR, az: sw.max.az, obs: eye, Lvl: sw.max.Lvl };
  }
  return { max, Lve, per, exp: o.exp ?? 0.9, n: observers.length };
}

/** GR gösterimi: < 10 ya da −∞ → '<10'; 1 ondalık, virgül */
export function fmtGr(v) {
  if (v == null || !Number.isFinite(v) || v < 10) return '<10';
  return (Math.round(v * 10) / 10).toFixed(1).replace('.', decimalSep());
}

/**
 * DISALAN çekirdeği: alan + istatistik + GR + denetim.
 * @param {{loops, z?, slope?, az?, name?}} area @param {object[]} scene
 * @param {{rules?, spacing?, req?, rho?, gr?: boolean, observers?: {x,y}[] (plan, m; boş: ızgara), from?, to?, step?, exp?, maxObs?, Ra? (kurulu / armatür Ra — gereksinim değil; gereksinim req.Ra), visible?}} o
 */
export function computeOutdoor(area, scene, o = {}) {
  const rules = o.rules || DEFAULT_OUTDOOR_RULES;
  const G = rules.gr;
  const s = outdoorSurface({ ...area, rules, spacing: o.spacing || 0 });
  const res = evalOutdoorArea(s, scene, { rules, spacing: o.spacing || 0, visible: o.visible || null, maxNodes: o.maxNodes });
  const st = res.stats;
  const req = o.req || {};
  const warnings = [];
  let gr = null;
  if (o.gr !== false) {
    const eyeH = num(o.eyeH, G.eyeH);
    let obs;
    if (o.observers?.length) {
      // kullanıcı noktaları: kot, alan yüzeyinin o noktadaki kotu (yüzey düzlemine düşey izdüşüm) + göz yüksekliği
      obs = o.observers.map((p) => ({ x: p.x, y: p.y, z: surfaceZ(s, p.x, p.y) + eyeH }));
    } else obs = observerPoints(res.grid, { eyeH, maxObs: o.maxObs ?? 400 });
    if (!(num(o.rho, NaN) > 0)) warnings.push(t('GR için alan yansıtması ρ girilmedi — GR hesaplanmadı'));
    else if (!(res.Ehav > 0)) warnings.push(t('Ortalama yatay aydınlık düzeyi sıfır — GR hesaplanmadı'));
    else {
      gr = grArea(scene, obs, {
        rho: +o.rho, Ehav: res.Ehav, exp: num(o.exp, G.exp), down: num(o.down, G.down), thetaMin: G.thetaMin, thetaMax: G.thetaMax,
        from: o.from ?? 0, to: o.to ?? 360, step: num(o.step, G.step), kLve: G.kLve, visible: o.visible || null,
      });
      if (!G.expVerified) warnings.push(t('GR üssü {exp} doğrulanmamıştır (CIE 112 metninden doğrulanmalı)', { exp: fmtNum(num(o.exp, G.exp), 3) }));
    }
  }
  const values = { Em: st.Em, Uo: st.Uo, GR: gr ? gr.max.GR : NaN, Ra: numOrNull(o.Ra) ?? NaN };
  const checks = checkOutdoor(values, req);
  // Ra gereksinimi var ama kurulu (armatür) Ra verilmedi: gereksinimlerden biri denetlenmemiştir, alan kararı “kontrol edilemedi” olur
  const raOpen = checks.find((c) => c.key === 'Ra' && c.value == null);
  if (raOpen) warnings.push(t('Ra gereksinimi {limit}: kurulu (armatür) Ra girilmedi — Ra denetlenmedi', { limit: raOpen.limit }));
  const ok = verdictOf(checks);
  if (!rules.verified) warnings.push(t('Kural tablosu doğrulanmamış (src/rules/en12464-2.json “dogrulandi”: false)'));
  if (req.sample) warnings.push(t('Profil {ref} KURGUSAL örnektir — gerçek değerleri TS EN 12464-2\'den girin', { ref: req.ref }));
  return { surface: s, grid: res.grid, values: res.values, stats: st, Ehav: res.Ehav, area: res.area ?? loopsArea(s.loops), gr, req, checks, ok, warnings, measure: res.measure };
}

/** Yüzey düzleminin plan noktasındaki kotu (düşey izdüşüm; yatay/eğik yüzeyler) */
export function surfaceZ(s, x, y) {
  const N = s.N, O = s.O;
  if (Math.abs(N[2]) < 1e-9) return O[2];
  return O[2] - (N[0] * (x - O[0]) + N[1] * (y - O[1])) / N[2];
}

export { surfaceGrid, surfaceStats };
