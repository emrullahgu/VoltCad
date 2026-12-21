// EN 13201-3 eşik artışı fTI (yeti kaybettiren kamaşma): M sınıfları (yol yüzeyi parıltısı L̄ ile) ve C / P sınıfları
// (uyum parıltısı La ile). Saf modül, DOM yok; doğrudan `node --test` ile sınanır (tests/road-ti-rei.test.js).
// Ayrıntı: docs/features/road-ti-rei.md. Arayüz road-ext (4D) biriminde gelir.
//
// Kaynak kavramlar (metin ve tablolar KOPYALANMAMIŞTIR; bağıntılar ilk ilkelerden kurulmuştur):
//   prEN 13201-3:2026 §8.5.1 (örtü parıltısı Lv), §8.5.2 (M sınıfları fTI), §8.5.3 (C / P sınıfları) — plan eşlemesi;
//   EN 13201-3:2015 eşdeğer bölümleri (madde numaraları DOĞRULANMALI); CIE 140:2019 (hesap yöntemi);
//   CIE 146:2002 (yaş çarpanı; Vos bağıntısı).
//
// Bağıntılar:
//   Lv   = K · Σ_k E_göz,k / θk²                [cd/m²]  θ derece
//          E_göz,k: k. armatürün gözde, bakış doğrultusuna dik düzlemde oluşturduğu aydınlık düzeyi [lx]
//          θk: bakış doğrultusu ile göz → armatür doğrultusu arası açı. θ < 1,5° ise 1,5° alınır (kırpma),
//          θ > 60° olan armatür hesaba girmez (dışlama).
//          K = 9,86 · (1 + (A / 66,4)^4), A gözlemci yaşı (varsayılan 23 → K ≈ 10,0). Baskıya göre K = 10 sabiti de
//          kullanılır (EN 13201-3:2003 / CIE 140); hangisinin geçerli olduğu DOĞRULANMALI.
//   fTI  = 65 · Lv / L̄^0,8      L̄ ≤ 5 cd/m²     [%]
//   fTI  = 95 · Lv / L̄^1,05     L̄ > 5 cd/m²
//          İki bağıntı L̄ = 5'te sürekli değildir (65/5^0,8 ≈ 17,94; 95/5^1,05 ≈ 17,54; fark ≈ %2,3). Sınıra yakın
//          L̄'de (varsayılan ±0,25 cd/m²) uyarı çıkar ve iki değer de verilir.
// Gözlemci (M sınıfları; DOĞRULANMALI):
//   göz yüksekliği 1,5 m, enine her trafik şeridinin ortası, bakış yol eksenine paralel ve yatayın 1° altında.
//   Perdeleme: göz yüksekliğinden geçen yatay düzlemin 20° üstünde kalan armatürler (taşıt tavanı) hesaba girmez.
//   Boyuna başlangıç: alanın başındaki armatür tam perdeleme sınırında olacak biçimde
//   x_başla = x0 − (H − 1,5) / tan 20°; gözlemci D adımıyla (parıltı ızgarası boyuna aralığı) N konum ilerler (bir S
//   boyunca). Taşıt yolunun fTI değeri gözlemci konumlarının en büyüğüdür.
//   Hesaba giren armatürler: bakış yönünde gözlemcinin en çok 500 m ilerisine kadar (`reach`).
// Akı kuralı (DOĞRULANMALI): varsayılan 'initial' — Lv ve L̄ ilk (yeni tesis) akıyla, yani MF = 1 ile hesaplanır.
//   'maintained' seçilirse ikisi de MF ile hesaplanır. fTI ∝ Lv / L̄^0,8 olduğundan seçim sonucu MF^0,2 kadar değiştirir.
// C / P sınıfları (DOĞRULANMALI): yol yüzeyi parıltısı yerine uyum parıltısı La kullanılır. La verilmezse
//   La = q0 · Ē (q0: yüzeyin ortalama parıltı katsayısı, Ē: ortalama yatay aydınlık düzeyi) alınır.
// Göz aydınlık düzeyi yardımcısı (eyeIlluminance) bu dosyadadır; src/light/outdoor.js (GR) değişmez.

import { N_, t } from '../i18n.js';
import { contribution, measureSpec } from '../light/illum.js';
import { layoutRoad, prepareRoadScene, EDITIONS } from './model.js';
import { computeLuminance, longitudinalPoints } from './en13201-3.js';
import { q0Of, validateTable } from './rtable.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;

/** Sonuç biçim kimliği */
export const TI_SCHEMA = 'vcroad-ti/1';

/** Varsayılanlar (her biri DOĞRULANMALI; bkz. dosya başı) */
export const TI_DEFAULTS = Object.freeze({
  eyeHeight: 1.5,   // m
  sightDown: 1,     // bakışın yatayla açısı [°], aşağı
  thetaMin: 1.5,    // [°] daha küçük θ bu değere kırpılır
  thetaMax: 60,     // [°] daha büyük θ dışlanır
  screen: 20,       // perdeleme açısı [°], göz yüksekliğindeki yataydan
  reach: 500,       // bakış yönünde hesaba katılan en büyük ileri uzaklık [m]
  age: 23,          // gözlemci yaşı [yıl]
  splitBand: 0.25,  // L̄ = 5 sınırında uyarı bandı [cd/m²]
});

/** fTI bağıntısının değiştiği ortalama parıltı [cd/m²] */
export const L_SPLIT = 5;
/** fTI bağıntı katsayıları: [katsayı, üs] */
export const FTI_LOW = Object.freeze([65, 0.8]);
export const FTI_HIGH = Object.freeze([95, 1.05]);
/** Akı kuralları */
export const FLUX_RULES = Object.freeze(['initial', 'maintained']);
/** fTI hesabı yapılabilen sınıf aileleri */
export const TI_FAMILIES = Object.freeze(['M', 'C', 'P']);
/** Bir hesapta en fazla gözlemci × armatür işi (güvenilmeyen girdiye karşı) */
export const MAX_WORK = 5e6;

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const msg = (msgId, params = {}) => ({ msgId, params, message: t(msgId, params) });
const fail = (msgId, params = {}) => { throw Object.assign(new Error(t(msgId, params)), { msgId, params }); };

// ------------------------------------------------------------------ temel bağıntılar

/** Yaş çarpanı K = 9,86·(1 + (A/66,4)^4) (CIE 146:2002; EN 13201-3'teki karşılığı DOĞRULANMALI) */
export function ageFactor(age = TI_DEFAULTS.age) {
  if (!fin(age) || age < 0 || age > 120) fail(N_('Gözlemci yaşı 0–120 arasında olmalı'));
  return 9.86 * (1 + (age / 66.4) ** 4);
}

/**
 * Bakış doğrultusu (birim vektör): planda az [°] (+x'ten saat yönü tersine), yatayın `down` derece altında.
 * Yol hesabında az = 0 (+x yönüne giden trafik) ya da 180 (−x).
 */
export function sightDirection(az = 0, down = TI_DEFAULTS.sightDown) {
  const a = az * D2R, d = down * D2R;
  return [Math.cos(d) * Math.cos(a), Math.cos(d) * Math.sin(a), -Math.sin(d)];
}

/**
 * Göz aydınlık düzeyi yardımcısı: tek armatürün gözde, bakış doğrultusuna dik düzlemdeki aydınlık düzeyi ve açılar.
 * @param {object} prep  hazırlanmış armatür (illum.js prepareInstance)
 * @param {{x:number, y:number, z:number}} eye  @param {number[]} dir  birim bakış doğrultusu
 * @param {{visible?:Function}} [o]
 * @returns {{E:number, I:number, theta:number, elev:number, ahead:number, d:number}}
 *   theta: bakış ile göz → armatür arası açı [°]; elev: göz → armatürün yataydan yükselimi [°];
 *   ahead: armatürün bakış yönündeki yatay ilerilik uzaklığı [m] (negatif: arkada)
 */
export function eyeIlluminance(prep, eye, dir, { visible = null } = {}) {
  const vx = prep.x - eye.x, vy = prep.y - eye.y, vz = prep.z - eye.z;
  const d = Math.hypot(vx, vy, vz);
  if (!(d > 1e-9)) return { E: 0, I: 0, theta: 0, elev: 0, ahead: 0, d: 0 };
  const c = Math.max(-1, Math.min(1, (vx * dir[0] + vy * dir[1] + vz * dir[2]) / d));
  const theta = Math.acos(c) * R2D;
  const hz = Math.hypot(vx, vy);
  const elev = Math.atan2(vz, hz) * R2D;
  const dh = Math.hypot(dir[0], dir[1]);
  const ahead = dh > 1e-12 ? (vx * dir[0] + vy * dir[1]) / dh : 0;
  const r = contribution(prep, eye.x, eye.y, eye.z, measureSpec('Eeye', { dir, half: 90 }), visible);
  return { E: r.E, I: r.I, theta, elev, ahead, d };
}

/**
 * Bir gözlemci konumu ve bakış doğrultusu için örtü parıltısı Lv.
 * @param {object[]} scene  hazırlanmış armatürler
 * @param {{x:number, y:number, z:number}} eye  @param {number[]} dir  birim bakış doğrultusu
 * @param {{thetaMin?:number, thetaMax?:number, screen?:number, reach?:number, age?:number, K?:number,
 *   visible?:Function, detail?:boolean}} [o]
 * @returns {{Lv:number, n:number, clamped:number, excluded:number, screened:number, K:number, parts?:object[]}}
 *   n: hesaba giren armatür; clamped: θ < θmin kırpılan; excluded: θ > θmax ya da arkada / erim dışında kalan;
 *   screened: perdeleme açısının üstünde kalan
 */
export function veilingLuminance(scene, eye, dir, o = {}) {
  const thetaMin = o.thetaMin ?? TI_DEFAULTS.thetaMin, thetaMax = o.thetaMax ?? TI_DEFAULTS.thetaMax;
  const screen = o.screen === undefined ? TI_DEFAULTS.screen : o.screen; // null: perdeleme yok
  const reach = o.reach ?? TI_DEFAULTS.reach;
  if (!fin(thetaMin) || !fin(thetaMax) || thetaMin <= 0 || thetaMax > 90 || thetaMin >= thetaMax) fail(N_('Açı sınırları geçersiz: 0 < θmin < θmax ≤ 90° olmalı'));
  if (screen != null && (!fin(screen) || screen <= 0 || screen > 90)) fail(N_('Perdeleme açısı 0–90° arasında olmalı'));
  if (!fin(reach) || reach <= 0) fail(N_('Hesap erimi pozitif olmalı'));
  const K = o.K ?? ageFactor(o.age ?? TI_DEFAULTS.age);
  if (!fin(K) || K <= 0) fail(N_('Örtü parıltısı katsayısı pozitif olmalı'));
  let sum = 0, n = 0, clamped = 0, excluded = 0, screened = 0;
  const parts = o.detail ? [] : null;
  for (const prep of scene) {
    const g = eyeIlluminance(prep, eye, dir, { visible: o.visible ?? null });
    let state = 'in';
    if (!(g.d > 0) || g.ahead <= 0 || g.ahead > reach + 1e-9 || g.theta > thetaMax + 1e-9) state = 'excluded';
    else if (screen != null && g.elev > screen + 1e-9) state = 'screened';
    if (state === 'in' && g.E > 0) {
      const th = Math.max(g.theta, thetaMin);
      if (g.theta < thetaMin) clamped++;
      const lv = (K * g.E) / (th * th);
      sum += lv; n++;
      if (parts) parts.push({ ...g, thetaUsed: th, Lv: lv, state, lum: prep });
    } else {
      if (state === 'excluded') excluded++;
      else if (state === 'screened') screened++;
      if (parts) parts.push({ ...g, thetaUsed: null, Lv: 0, state, lum: prep });
    }
  }
  const out = { Lv: sum, n, clamped, excluded, screened, K };
  if (parts) out.parts = parts;
  return out;
}

/**
 * fTI [%] örtü parıltısı ve ortalama (ya da uyum) parıltısından.
 * @returns {{fTI:number, formula:'low'|'high', nearSplit:boolean, fTIlow:number, fTIhigh:number}}
 *   fTIlow / fTIhigh: iki bağıntının ayrı ayrı verdiği değerler (sınırda karşılaştırma için)
 */
export function fTIFromLv(Lv, Lavg, { splitBand = TI_DEFAULTS.splitBand } = {}) {
  if (!fin(Lv) || Lv < 0) fail(N_('Örtü parıltısı negatif olamaz'));
  if (!fin(Lavg) || Lavg <= 0) fail(N_('Ortalama parıltı pozitif olmalı (fTI hesaplanamaz)'));
  const fTIlow = (FTI_LOW[0] * Lv) / Lavg ** FTI_LOW[1];
  const fTIhigh = (FTI_HIGH[0] * Lv) / Lavg ** FTI_HIGH[1];
  const formula = Lavg <= L_SPLIT ? 'low' : 'high';
  return { fTI: formula === 'low' ? fTIlow : fTIhigh, formula, nearSplit: Math.abs(Lavg - L_SPLIT) <= splitBand, fTIlow, fTIhigh };
}

/**
 * C / P sınıfları için uyum parıltısı: La verilmişse o; aksi hâlde La = q0 · Ē (DOĞRULANMALI).
 * @param {{La?:number, Eavg?:number, q0?:number}} o
 */
export function adaptationLuminance({ La, Eavg, q0 } = {}) {
  if (La != null) {
    if (!fin(La) || La <= 0) fail(N_('Uyum parıltısı pozitif olmalı'));
    return { La, source: 'given' };
  }
  if (!fin(Eavg) || Eavg <= 0) fail(N_('C / P sınıfı fTI için uyum parıltısı La ya da ortalama aydınlık düzeyi Ē ile q0 gerekli'));
  if (!fin(q0) || q0 <= 0 || q0 > 1) fail(N_('q0 0 ile 1 arasında olmalı'));
  return { La: q0 * Eavg, source: 'q0' };
}

// ------------------------------------------------------------------ gözlemci konumları

/**
 * M sınıfı fTI gözlemci konumları (taşıt yolu alanı için).
 * @param {{x0:number, x1:number}} field  @param {{y0:number, y1:number}[]} lanes
 * @param {{H:number, direction?:number|number[], eyeHeight?:number, screen?:number}} o
 * @returns {{lane:number, x:number, y:number, z:number, direction:number, az:number, step:number}[]}
 */
export function tiObserverPositions(field, lanes, { H, direction = 1, eyeHeight = TI_DEFAULTS.eyeHeight, screen = TI_DEFAULTS.screen } = {}) {
  if (!fin(H) || H <= eyeHeight) fail(N_('Montaj yüksekliği göz yüksekliğinden büyük olmalı'));
  const { N, D } = longitudinalPoints(field.x0, field.x1);
  const back = (H - eyeHeight) / Math.tan(screen * D2R);
  const out = [];
  lanes.forEach((L, k) => {
    const d = Array.isArray(direction) ? (direction[k] ?? 1) : direction;
    if (d !== 1 && d !== -1) fail(N_('Gözlemci yönü +1 ya da −1 olmalı'));
    const y = (L.y0 + L.y1) / 2;
    for (let i = 0; i < N; i++) {
      const x = d > 0 ? field.x0 - back + i * D : field.x1 + back - i * D;
      out.push({ lane: k, x, y, z: eyeHeight, direction: d, az: d > 0 ? 0 : 180, step: i });
    }
  });
  return out;
}

// ------------------------------------------------------------------ yol hesabı

/**
 * fTI için armatür çoğaltma sayıları: gözlemci aralığı ve bakış yönündeki `reach` erimini kapsar.
 * @returns {{before:number, after:number}}
 */
export function tiReplicate(rows, S, { back, reach = TI_DEFAULTS.reach, directions = [1] }) {
  const ph = rows.map((r) => r.phase || 0);
  const maxPh = Math.max(0, ...ph), minPh = Math.min(0, ...ph);
  const clamp = (v) => Math.min(1000, Math.max(0, v));
  let before = 0, after = 0;
  if (directions.includes(1)) {
    // gözlemciler x0 − back … x0 − back + S; ileri x0 − back + S + reach'e kadar
    before = Math.max(before, Math.ceil(back / S + maxPh - 1e-9) + 1);
    after = Math.max(after, Math.ceil((S + reach - back) / S - minPh - 1e-9) + 1);
  }
  if (directions.includes(-1)) {
    // gözlemciler x1 + back … x1 + back − S; ileri (−x) x1 + back − S − reach'e kadar
    after = Math.max(after, Math.ceil(1 + back / S - minPh - 1e-9) + 1);
    before = Math.max(before, Math.ceil((reach - back) / S + maxPh - 1e-9) + 1);
  }
  return { before: clamp(before), after: clamp(after) };
}

function dirsFor(direction, nFields, ci) {
  if (!Array.isArray(direction)) return direction;
  const dirs = nFields === 1 && direction.length > 1 && direction.every((d) => !Array.isArray(d)) ? [direction] : direction;
  if (dirs.length !== nFields) fail(N_('Gözlemci yönü dizisinin öğe sayısı ({n}) taşıt yolu sayısına ({m}) eşit olmalı'), { n: dirs.length, m: nFields });
  return dirs[ci];
}

/**
 * Yolun fTI hesabı.
 * @param {object} road  road-model modeli ya da layoutRoad çıktısı
 * @param {Map|object[]|object} types  armatür tipleri
 * @param {object} [opts]
 *   family: 'M' (varsayılan) | 'C' | 'P'
 *   M için L̄ kaynağı (öncelik sırasıyla): Lavg (sayı ya da taşıt yolu başına dizi), luminance (computeLuminance
 *     sonucu), table (r-tablosu; parıltı burada hesaplanır).
 *   C / P için: La, ya da Eavg + q0 (q0 verilmezse `table`dan).
 *   MF (0…1], fluxRule: 'initial' | 'maintained', typeId, direction (+1 / −1 / dizi; road-luminance ile aynı biçim),
 *   carriageways, eyeHeight, sightDown, thetaMin, thetaMax, screen, reach, age, K, splitBand, edition, visible
 * @returns {object} {schema, edition, standard, family, fluxRule, MF, K, fields:[…], fTI, warnings:[…]}
 */
export function computeTI(road, types, opts = {}) {
  const family = opts.family ?? 'M';
  if (!TI_FAMILIES.includes(family)) fail(N_('fTI bu sınıf ailesi için hesaplanmaz: {v}'), { v: String(family) });
  const fluxRule = opts.fluxRule ?? 'initial';
  if (!FLUX_RULES.includes(fluxRule)) fail(N_('Geçersiz akı kuralı: {v}'), { v: String(fluxRule) });
  const MF = opts.MF ?? 1;
  if (!fin(MF) || MF <= 0 || MF > 1) fail(N_('Bakım katsayısı 0 ile 1 arasında olmalı'));
  const eyeHeight = opts.eyeHeight ?? TI_DEFAULTS.eyeHeight, screen = opts.screen ?? TI_DEFAULTS.screen;
  const reach = opts.reach ?? TI_DEFAULTS.reach, down = opts.sightDown ?? TI_DEFAULTS.sightDown;
  if (!fin(eyeHeight) || eyeHeight <= 0) fail(N_('Göz yüksekliği pozitif olmalı'));
  if (!fin(down) || Math.abs(down) >= 90) fail(N_('Bakış açısı |·| < 90° olmalı'));
  if (!fin(screen) || screen <= 0 || screen > 90) fail(N_('Perdeleme açısı 0–90° arasında olmalı'));
  if (!fin(reach) || reach <= 0) fail(N_('Hesap erimi pozitif olmalı'));
  const K = opts.K ?? ageFactor(opts.age ?? TI_DEFAULTS.age);

  const base = road?.luminaires ? road : layoutRoad(road);
  const edition = opts.edition ?? base.road.edition ?? '2015';
  if (!EDITIONS.includes(edition)) fail(N_('Bilinmeyen standart baskısı: {v}'), { v: String(edition) });
  const S = base.road.geometry.spacing;
  const H = Math.max(...base.rows.map((r) => r.H));
  if (!(H > eyeHeight)) fail(N_('Montaj yüksekliği göz yüksekliğinden büyük olmalı'));
  const back = (H - eyeHeight) / Math.tan(screen * D2R);
  const warnings = [...(base.warnings || [])];

  // yön listesi (çoğaltma için)
  const allDirs = new Set();
  base.fields.forEach((f, ci) => {
    const d = dirsFor(opts.direction ?? 1, base.fields.length, ci);
    (Array.isArray(d) ? d : [d]).forEach((v) => allDirs.add(v));
  });
  const rep = tiReplicate(base.rows, S, { back, reach, directions: [...allDirs] });
  const layout = layoutRoad({ ...base.road, replicate: rep });
  const sceneMF = fluxRule === 'initial' ? 1 : MF;
  const scene = prepareRoadScene(layout, types, { MF: sceneMF, typeId: opts.typeId });

  // uyum / ortalama parıltı (taşıt yolu başına)
  const adapt = adaptationFor(family, base, types, opts, { fluxRule, MF, edition, warnings });

  const fields = [];
  let work = 0;
  base.fields.forEach((f, ci) => {
    if (Array.isArray(opts.carriageways) && !opts.carriageways.includes(ci)) return;
    const strip = base.cs.strips[f.index];
    const lanes = strip.lanes && strip.lanes.length ? strip.lanes : [{ y0: f.y0, y1: f.y1 }];
    const dir = dirsFor(opts.direction ?? 1, base.fields.length, ci);
    if (Array.isArray(dir) && dir.length !== lanes.length) {
      fail(N_('{c}. taşıt yolunun yön dizisi {n} öğeli, şerit sayısı {m}'), { c: ci + 1, n: dir.length, m: lanes.length });
    }
    const obs = tiObserverPositions(f, lanes, { H, direction: dir, eyeHeight, screen });
    work += obs.length * scene.length;
    if (work > MAX_WORK) fail(N_('fTI hesabı çok büyük ({n} işlem); en fazla {max}'), { n: work, max: MAX_WORK });
    const Lad = adapt(ci);
    const observers = obs.map((o) => {
      const v = veilingLuminance(scene, o, sightDirection(o.az, down), {
        thetaMin: opts.thetaMin, thetaMax: opts.thetaMax, screen, reach, K, visible: opts.visible ?? null,
      });
      const r = fTIFromLv(v.Lv, Lad, { splitBand: opts.splitBand });
      return { lane: o.lane, step: o.step, x: o.x, y: o.y, z: o.z, direction: o.direction, Lv: v.Lv, n: v.n, clamped: v.clamped, screened: v.screened, fTI: r.fTI, formula: r.formula };
    });
    let worst = observers[0];
    for (const o of observers) if (o.fTI > worst.fTI) worst = o;
    const split = fTIFromLv(worst.Lv, Lad, { splitBand: opts.splitBand });
    fields.push({
      carriageway: ci, strip: f.index, x0: f.x0, x1: f.x1, y0: f.y0, y1: f.y1,
      Lavg: Lad, Lv: worst.Lv, fTI: worst.fTI, formula: split.formula, nearSplit: split.nearSplit,
      fTIlow: split.fTIlow, fTIhigh: split.fTIhigh, worst: { lane: worst.lane, step: worst.step, x: worst.x, y: worst.y },
      observers,
    });
  });
  if (!fields.length) fail(N_('Hesaplanacak taşıt yolu yok'));

  if (fields.some((f) => f.nearSplit)) {
    const f = fields.find((x) => x.nearSplit);
    warnings.push(msg(N_('L̄ = {L} cd/m² fTI bağıntısının değiştiği 5 cd/m² sınırına yakın: iki bağıntı {a} % ve {b} % veriyor (süreksizlik)'),
      { L: round(f.Lavg, 3), a: round(f.fTIlow, 2), b: round(f.fTIhigh, 2) }));
  }
  if (fields.some((f) => f.observers.some((o) => o.clamped > 0))) warnings.push(msg(N_('Bazı armatürler bakış doğrultusuna 1,5° açıdan yakın: θ = 1,5° alındı')));
  warnings.push(msg(fluxRule === 'initial'
    ? N_('fTI ilk akıyla (MF = 1) hesaplandı; akı kuralı doğrulanmalı')
    : N_('fTI bakımlı akıyla (MF) hesaplandı; akı kuralı doğrulanmalı')));
  warnings.push(msg(N_('fTI gözlemci kuralları (20° perdeleme, başlangıç konumu, 500 m erim, yaş çarpanı) doğrulanmalı')));
  if (family !== 'M') warnings.push(msg(N_('C / P sınıfı fTI uyum parıltısıyla hesaplandı (La = q0·Ē varsayımı doğrulanmalı)')));
  if (edition === 'prEN2026') warnings.push(msg(N_('prEN 13201-3:2026 henüz taslaktır: fTI bağıntıları 2015 baskısıyla aynı alındı (doğrulanmalı)')));
  warnings.push(msg(N_('Kuru yol, yalnız doğrudan bileşen. Sonuç tasarım yardımıdır; TEDAŞ onayı ya da kabul ölçümü yerine geçmez')));

  return {
    schema: TI_SCHEMA,
    edition,
    standard: edition === '2015' ? 'EN 13201-3:2015' : 'prEN 13201-3:2026',
    family, fluxRule, MF, K,
    observer: { eyeHeight, sightDown: down, screen, reach, back },
    luminaires: scene.length,
    fields,
    fTI: Math.max(...fields.map((f) => f.fTI)),
    warnings,
  };
}

const round = (v, n) => Math.round(v * 10 ** n) / 10 ** n;

function adaptationFor(family, base, types, opts, { fluxRule, MF, edition, warnings }) {
  const nF = base.fields.length;
  const perCw = (v) => (ci) => (Array.isArray(v) ? v[ci] : v);
  if (family === 'M') {
    if (opts.Lavg != null) {
      const get = perCw(opts.Lavg);
      if (Array.isArray(opts.Lavg) && opts.Lavg.length !== nF) fail(N_('L̄ dizisinin öğe sayısı ({n}) taşıt yolu sayısına ({m}) eşit olmalı'), { n: opts.Lavg.length, m: nF });
      // verilen L̄'nin hangi akıyla hesaplandığı: LavgMF (varsayılan MF); kural 'initial' ise L̄ / LavgMF
      const lmf = opts.LavgMF ?? MF;
      if (!fin(lmf) || lmf <= 0 || lmf > 1) fail(N_('Bakım katsayısı 0 ile 1 arasında olmalı'));
      return (ci) => { const v = get(ci); if (!fin(v) || v <= 0) fail(N_('Ortalama parıltı pozitif olmalı (fTI hesaplanamaz)')); return fluxRule === 'initial' ? v / lmf : (v / lmf) * MF; };
    }
    let lum = opts.luminance;
    if (!lum) {
      if (!opts.table) fail(N_('M sınıfı fTI için L̄, parıltı sonucu ya da r-tablosu gerekli'));
      lum = computeLuminance(base, types, opts.table, { MF: fluxRule === 'initial' ? 1 : MF, typeId: opts.typeId, direction: opts.direction, edition });
      return (ci) => { const f = lum.fields.find((x) => x.carriageway === ci); if (!f) fail(N_('Hesaplanacak taşıt yolu yok')); return f.Lavg; };
    }
    const lmf = lum.MF ?? 1;
    return (ci) => {
      const f = lum.fields?.find((x) => x.carriageway === ci);
      if (!f) fail(N_('Parıltı sonucunda {c}. taşıt yolu yok'), { c: ci + 1 });
      return fluxRule === 'initial' ? f.Lavg / lmf : (f.Lavg / lmf) * MF;
    };
  }
  // C / P
  let q0 = opts.q0;
  if (q0 == null && opts.table) q0 = q0Of(validateTable(opts.table, { allowSubsetAxes: true }));
  if (opts.La == null && opts.Eavg != null && opts.q0 == null && opts.table) warnings.push(msg(N_('q0 r-tablosundan alındı: {q0}'), { q0: round(q0, 4) }));
  const getE = perCw(opts.Eavg), getLa = perCw(opts.La);
  return (ci) => adaptationLuminance({ La: getLa(ci), Eavg: getE(ci), q0 }).La;
}

/** road-rules (classes.js checkClass) ölçüt anahtarı: {fTI}. carriageway verilirse yalnız o taşıt yolu. */
export function tiClassValues(res, carriageway = null) {
  const f = carriageway == null ? res : res.fields.find((x) => x.carriageway === carriageway);
  if (!f) fail(N_('Hesaplanacak taşıt yolu yok'));
  return { fTI: f.fTI };
}
