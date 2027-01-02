// EN 13201-3 yol yüzeyi parıltısı (M sınıfları): hesap alanı, hesap noktaları, gözlemci konumları, L̄ / Uo / Ul.
// Saf modül, DOM yok; doğrudan `node --test` ile sınanır (tests/road-luminance.test.js). Ayrıntı: docs/features/road-luminance.md
//
// Kaynak kavramlar (metin ve tablolar KOPYALANMAMIŞTIR; bağıntılar ilk ilkelerden kurulmuştur):
//   EN 13201-3:2015 §6 (hesap alanı ve noktaları), §7 (parıltı, gözlemci), §8 (L̄, Uo, Ul);
//   prEN 13201-3:2026 §7.1.2–7.1.6 (alan, noktalar, gözlemci), §8.2–8.4 (L̄, Uo, Ul) — plan eşlemesi, madde numaraları
//   ve taslaktaki olası değişiklikler DOĞRULANMALI; CIE 140:2019 (yol aydınlatması hesap yöntemi).
//
// Bağıntı (tek armatür terimi, src/road/rtable.js luminanceTerm ile aynı):
//   L(P) = Σ_k r(β_k, tanγ_k) · I_k(C, γ) · MF / H_k²        [cd/m²]
//   I_k(C, γ): armatürün P'ye yönelik ışık şiddeti (fotometrik C/γ, armatür duruşu dahil; illum.js localAngles/intensityC)
//   γ_k: P'de ışığın geliş açısı (düşeyle);  tanγ_k = |P − F_k| / H_k   (F_k: armatürün yol yüzeyindeki izdüşümü)
//   β_k: geliş düşey düzlemi ile gözlem düşey düzlemi arasındaki açı; gözlemci → P yatay doğrultusu ile P → F_k yatay
//        doğrultusu arasındaki açı (0…180°). β = 0: armatür, gözlemcinin bakış çizgisinde noktanın ötesindedir.
//   H_k: armatürün fotometrik merkezinin yol yüzeyinden yüksekliği (z_k − z_P).
// r-tablosu gözlem açısı α ≈ 1° için tanımlıdır; gözlemci yüksekliği/uzaklığı yalnız β'yı belirler (α sabit varsayılır).
//
// Hesap alanı (EN 13201-3 tanımı; road-model `layout.fields`): boyuna aynı sıradaki iki ardışık armatür arası
//   (x0 … x0 + S), enine her taşıt yolu ayrı alan.
// Hesap noktaları:
//   boyuna  D = S / N;  S ≤ 30 m → N = 10;  S > 30 m → D ≤ 3 m veren en küçük tam sayı N; ilk nokta alan başından D/2.
//   enine   şerit başına 3 nokta, d = Wl / 3, dış noktalar şerit kenarından d/2.
// Gözlemci: göz yüksekliği 1,5 m, alanın başından 60 m önce, her trafik şeridinin ortasında (her şerit için bir konum).
// Değerlendirme:
//   L̄ ve Uo = Lmin / L̄ her gözlemci konumu için bütün alan noktalarında hesaplanır; karşılaştırılan değerler en düşükleridir.
//   Ul = Lmin / Lmax her şeridin orta çizgisi boyunca, gözlemci o şeridin ortasındayken; karşılaştırılan en düşüğüdür.
// Bu kuralların prEN 13201-3:2026'daki karşılıkları (gözlemci uzaklığı, nokta sayısı) DOĞRULANMALI.
// r enterpolasyonu rtable.js rAt ile ikili doğrusaldır (r üzerinde). CIE tanγ ızgarasında Lambert yüzeyi için düğümler
// arasında r = (ρ/π)cos³γ'nın doğrusal ara değeri en çok ≈ %5 sapar (tanγ 2–2,5 aralığında, adım 0,5'e çıktığı yerde;
// 0–2 arasında, adım 0,25, en çok ≈ %2; 2,5–3 ≈ %4, daha ötede azalır); standardın öngördüğü enterpolasyon
// biçimi (doğrusal / ikinci derece) DOĞRULANMALI. Lambert değişmezi sınaması bu yüzden ince ızgaralı tabloyla yapılır.
// Hesaba katılan armatürler road-model çoğaltmasından gelir (alanın her noktasından 5·H; DOĞRULANMALI).
// Çift yönlü taşıt yolunda gözlemci her şeritte o şeridin trafik yönüne bakar: `direction` şerit başına dizi olabilir.

import { N_, t } from '../i18n.js';
import { intensityC, localAngles } from '../light/illum.js';
import { validateTable, rAt, q0Of, OUT_OF_RANGE } from './rtable.js';
import { layoutRoad, prepareRoadScene, autoReplicate, LUMINANCE_REACH_H, EDITIONS } from './model.js';

const R2D = 180 / Math.PI;

/** Sonuç biçim kimliği */
export const LUMINANCE_SCHEMA = 'vcroad-lum/1';

/**
 * Gözlemci varsayılanları (EN 13201-3:2015 §7; prEN 13201-3:2026 §7.1.5–7.1.6 karşılığı DOĞRULANMALI):
 * göz yüksekliği [m], hesap alanının başından uzaklık [m].
 */
export const OBSERVER = Object.freeze({ height: 1.5, distance: 60 });

/** Boyuna nokta kuralı: S ≤ sMax iken N = nFixed; aksi hâlde D ≤ dMax (EN 13201-3:2015 §6; 2026 karşılığı DOĞRULANMALI) */
export const GRID_RULE = Object.freeze({ nFixed: 10, sMax: 30, dMax: 3, perLane: 3 });

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const msg = (msgId, params = {}) => ({ msgId, params, message: t(msgId, params) });
const fail = (msgId, params = {}) => { throw Object.assign(new Error(t(msgId, params)), { msgId, params }); };

// ------------------------------------------------------------------ hesap noktaları

/**
 * Boyuna nokta sayısı N: S ≤ 30 m → 10; S > 30 m → D = S/N ≤ 3 m veren en küçük tam sayı.
 * Örnek: S = 25 → 10, S = 36 → 12, S = 40 → 14.
 */
export function longitudinalCount(S, rule = GRID_RULE) {
  if (!fin(S) || S <= 0) fail(N_('Direk aralığı S pozitif olmalı'));
  if (S <= rule.sMax + 1e-9) return rule.nFixed;
  return Math.max(rule.nFixed, Math.ceil(S / rule.dMax - 1e-9));
}

/** Boyuna nokta konumları: x0 + (i + ½)·D, i = 0…N−1 */
export function longitudinalPoints(x0, x1, rule = GRID_RULE) {
  const S = x1 - x0;
  const N = longitudinalCount(S, rule);
  const D = S / N;
  return { N, D, xs: Array.from({ length: N }, (_, i) => x0 + (i + 0.5) * D) };
}

/**
 * Enine nokta konumları: her şeritte `perLane` nokta, d = Wl / perLane, dış noktalar kenardan d/2.
 * @param {{y0:number, y1:number}[]} lanes  şerit aralıkları (road-model crossSection `strips[k].lanes`)
 * @returns {{ys:number[], lane:number[], centre:number[], lanes:{index:number, y0:number, y1:number, yc:number, d:number, first:number}[]}}
 *   lane[j]: j. enine noktanın şeridi; centre[k]: k. şeridin orta çizgisine en yakın nokta indeksi (Ul çizgisi)
 */
export function transversePoints(lanes, rule = GRID_RULE) {
  const ys = [], lane = [], centre = [], out = [];
  const n = rule.perLane;
  lanes.forEach((L, k) => {
    const w = L.y1 - L.y0;
    if (!(w > 0)) fail(N_('Şerit genişliği pozitif olmalı'));
    const d = w / n, first = ys.length;
    for (let j = 0; j < n; j++) { ys.push(L.y0 + (j + 0.5) * d); lane.push(k); }
    // tek sayıda noktada orta nokta tam orta çizgidedir; çift sayıda en yakın (alttaki) alınır
    centre.push(first + Math.floor((n - 1) / 2));
    out.push({ index: k, y0: L.y0, y1: L.y1, yc: (L.y0 + L.y1) / 2, d, first });
  });
  return { ys, lane, centre, lanes: out };
}

/**
 * Bir taşıt yolu hesap alanının ızgarası.
 * @param {{x0:number, x1:number, y0:number, y1:number}} field  @param {{y0:number, y1:number}[]} [lanes]  verilmezse tek şerit
 */
export function fieldGrid(field, lanes, rule = GRID_RULE) {
  const lg = longitudinalPoints(field.x0, field.x1, rule);
  const tg = transversePoints(lanes && lanes.length ? lanes : [{ y0: field.y0, y1: field.y1 }], rule);
  return { ...lg, ...tg };
}

// ------------------------------------------------------------------ gözlemci

/**
 * Gözlemci konumları: her şeridin ortasında, alanın başından `distance` önce, `height` yükseklikte.
 * direction = +1: gözlemci x0 − distance'ta, +x yönüne bakar; −1: x1 + distance'ta, −x yönüne bakar.
 * direction dizi ise şerit başına yön (çift yönlü yol); eksik öğe +1.
 */
export function observerPositions(field, lanes, { direction = 1, height = OBSERVER.height, distance = OBSERVER.distance } = {}) {
  return lanes.map((L, k) => {
    const d = Array.isArray(direction) ? (direction[k] ?? 1) : direction;
    const dir = d < 0 ? -1 : 1;
    const x = dir > 0 ? field.x0 - distance : field.x1 + distance;
    return { lane: k, x, y: (L.y0 + L.y1) / 2, z: height, direction: dir };
  });
}

// ------------------------------------------------------------------ açı ve parıltı

/**
 * Noktada r-tablosu açıları. lum: {x, y, z} (fotometrik merkez), p: {x, y, z?}, obs: {x, y}.
 * @returns {{beta:number, tanG:number, H:number, dh:number}}  beta [°] 0…180, dh: yatay uzaklık P–F
 */
export function rAngles(lum, p, obs) {
  const pz = p.z ?? 0;
  const H = lum.z - pz;
  const lx = lum.x - p.x, ly = lum.y - p.y;       // P → F (armatürün izdüşümü)
  const ox = p.x - obs.x, oy = p.y - obs.y;       // gözlemci → P
  const dh = Math.hypot(lx, ly), od = Math.hypot(ox, oy);
  let beta = 0;
  if (dh > 1e-12 && od > 1e-12) {
    const c = (lx * ox + ly * oy) / (dh * od);
    beta = Math.acos(Math.max(-1, Math.min(1, c))) * R2D;
  }
  return { beta, tanG: H > 0 ? dh / H : Infinity, H, dh };
}

/**
 * Noktada yol yüzeyi parıltısı [cd/m²].
 * @param {object[]} scene  hazırlanmış armatürler (illum.js prepareScene / road-model prepareRoadScene; k içinde MF var)
 * @param {object} table  r-tablosu (rtable.js validateTable çıktısı)
 * @param {{x:number, y:number, z?:number}} p  @param {{x:number, y:number}} obs
 * @param {{outOfRange?:'zero'|'clamp'|'error', detail?:boolean}} [o]
 */
export function luminanceAt(scene, table, p, obs, { outOfRange = 'zero', detail = false } = {}) {
  const pz = p.z ?? 0;
  let L = 0;
  const parts = detail ? [] : null;
  for (const prep of scene) {
    const a = rAngles(prep, p, obs);
    if (!(a.H > 0)) { if (parts) parts.push({ L: 0, I: 0, ...a }); continue; } // yüzeyin altındaki/üstündeki armatür katkı vermez
    const { C, gamma } = localAngles(prep, p.x - prep.x, p.y - prep.y, pz - prep.z);
    const I = intensityC(prep.ph, C, gamma) * prep.k;
    const r = I > 0 ? rAt(table, a.beta, a.tanG, { outOfRange }) : 0;
    const l = (r * I) / (a.H * a.H);
    L += l;
    if (parts) parts.push({ L: l, I, r, C, gamma, ...a });
  }
  return detail ? { L, parts } : L;
}

// ------------------------------------------------------------------ düzgünlük

/**
 * Düzgünlük göstergeleri. grid: L[j][i] (j enine, i boyuna). centreRow verilirse Ul o enine satır boyunca hesaplanır.
 * L̄ aritmetik ortalama; Uo = Lmin / L̄; Ul = Lmin / Lmax (orta çizgi). L̄ = 0 ise Uo = 0; Lmax = 0 ise Ul = 0.
 */
export function uniformities(grid, centreRow = null) {
  let sum = 0, n = 0, min = Infinity, max = -Infinity;
  for (const row of grid) for (const v of row) { sum += v; n++; if (v < min) min = v; if (v > max) max = v; }
  if (!n) fail(N_('Hesap ızgarası boş'));
  const Lavg = sum / n;
  const out = { Lavg, Lmin: min, Lmax: max, Uo: Lavg > 0 ? min / Lavg : 0 };
  if (centreRow != null) out.Ul = longitudinalUniformity(grid[centreRow]);
  return out;
}

/** Ul = Lmin / Lmax bir çizgi boyunca */
export function longitudinalUniformity(line) {
  if (!line || !line.length) fail(N_('Hesap ızgarası boş'));
  let min = Infinity, max = -Infinity;
  for (const v of line) { if (v < min) min = v; if (v > max) max = v; }
  return max > 0 ? min / max : 0;
}

// ------------------------------------------------------------------ yol hesabı

/**
 * Yolun parıltı hesabı (her taşıt yolu ayrı alan).
 * @param {object} road  road-model modeli (ham/normalleştirilmiş) ya da layoutRoad çıktısı
 * @param {Map|object[]|object} types  armatür tipleri (typeId → {id, ph, …}; illum.js LuminaireType)
 * @param {object} table  r-tablosu (rtable.js biçimi; burada yeniden doğrulanır)
 * @param {{MF?:number, edition?:string, typeId?:string, outOfRange?:string, direction?:number|number[],
 *   observer?:{height?:number, distance?:number}, carriageways?:number[]}} [opts]
 *   direction: gözlemci bakış yönü (+1 / −1); dizi verilirse taşıt yolu sırasına göre, öğe de dizi ise o taşıt
 *   yolunun şerit sırasına göre (çift yönlü yol, ör. [[1, -1]]). Dizi uzunluğu taşıt yolu (iç dizide şerit) sayısına
 *   eşit olmalı; tek taşıt yolunda düz sayı dizisi şerit başına okunur ([1, -1] ≡ [[1, -1]]).
 *   carriageways: hesaplanacak taşıt yolu sıraları (en kesitteki taşıt yolu sırası, 0'dan); verilmezse hepsi.
 * @returns {object}  {schema, edition, MF, table:{ad, dogrulandi, q0}, fields:[…], Lavg, Uo, Ul, warnings:[…]}
 */
export function computeLuminance(road, types, table, opts = {}) {
  const { MF = 1, typeId, outOfRange = 'zero', direction = 1, observer = {}, carriageways } = opts;
  if (!fin(MF) || MF <= 0 || MF > 1) fail(N_('Bakım faktörü 0 ile 1 arasında olmalı'));
  if (!OUT_OF_RANGE.includes(outOfRange)) fail(N_('Geçersiz tablo dışı kuralı: {v}'), { v: String(outOfRange) });
  const tb = validateTable(table, { allowSubsetAxes: true });
  const layout = road?.luminaires ? road : layoutRoad(road);
  const edition = opts.edition ?? layout.road.edition ?? '2015';
  if (!EDITIONS.includes(edition)) fail(N_('Bilinmeyen standart baskısı: {v}'), { v: String(edition) });
  const obsH = observer.height ?? OBSERVER.height, obsD = observer.distance ?? OBSERVER.distance;
  if (!fin(obsH) || obsH <= 0 || !fin(obsD) || obsD <= 0) fail(N_('Gözlemci yüksekliği ve uzaklığı pozitif olmalı'));
  // Bakış yönünde tanγ ≤ 12 içindeki armatürler de katılır (r-tablosu orada sıfır değildir); hazır yerleşimde ve adedi verilmiş çoğaltmada verilen kullanılır
  const given = layout.road.replicate || {}, fixed = !!road?.luminaires || Number.isInteger(given.count), scenes = new Map();
  const sceneFor = (dir) => {
    if (!scenes.has(dir)) {
      let L = layout;
      if (!fixed) {
        const far = autoReplicate(layout.rows, layout.road.geometry.spacing, LUMINANCE_REACH_H), side = dir > 0 ? 'after' : 'before';
        L = layoutRoad({ ...layout.road, replicate: { ...layout.replicate, [side]: given[side] ?? far[side] } });
      }
      scenes.set(dir, prepareRoadScene(L, types, { MF, typeId }));
    }
    return scenes.get(dir);
  };
  const warnings = [...(layout.warnings || [])];
  // Yön dizisi taşıt yolu sırasına göredir; tek taşıt yolunda düz sayı dizisi (öğe sayısı > 1) observerPositions ile
  // aynı biçimde şerit başına okunur. Uzunluk tutmazsa sessizce kırpmak yerine hata verilir.
  let dirs = direction;
  if (Array.isArray(dirs)) {
    if (layout.fields.length === 1 && dirs.length > 1 && dirs.every((d) => !Array.isArray(d))) dirs = [dirs];
    if (dirs.length !== layout.fields.length) {
      fail(N_('Gözlemci yönü dizisinin öğe sayısı ({n}) taşıt yolu sayısına ({m}) eşit olmalı'), { n: dirs.length, m: layout.fields.length });
    }
  }

  const fields = [];
  layout.fields.forEach((f, ci) => {
    if (Array.isArray(carriageways) && !carriageways.includes(ci)) return;
    const strip = layout.cs.strips[f.index];
    const lanes = strip.lanes && strip.lanes.length ? strip.lanes : [{ y0: f.y0, y1: f.y1 }];
    const g = fieldGrid(f, lanes);
    const dir = Array.isArray(dirs) ? dirs[ci] : dirs;
    if (!(Array.isArray(dir) ? dir : [dir]).every((d) => d === 1 || d === -1)) fail(N_('Gözlemci yönü +1 ya da −1 olmalı'));
    if (Array.isArray(dir) && dir.length !== lanes.length) {
      fail(N_('{c}. taşıt yolunun yön dizisi {n} öğeli, şerit sayısı {m}'), { c: ci + 1, n: dir.length, m: lanes.length });
    }
    const obs = observerPositions(f, lanes, { direction: dir, height: obsH, distance: obsD });
    const observers = obs.map((o) => {
      const scene = sceneFor(o.direction);
      const L = g.ys.map((y) => g.xs.map((x) => luminanceAt(scene, tb, { x, y, z: 0 }, o, { outOfRange })));
      const u = uniformities(L, g.centre[o.lane]);
      return { ...o, L, Lavg: u.Lavg, Lmin: u.Lmin, Lmax: u.Lmax, Uo: u.Uo, Ul: u.Ul };
    });
    const worst = (k) => Math.min(...observers.map((o) => o[k]));
    fields.push({
      carriageway: ci, strip: f.index, x0: f.x0, x1: f.x1, y0: f.y0, y1: f.y1,
      N: g.N, D: g.D, xs: g.xs, ys: g.ys, lane: g.lane, lanes: g.lanes, direction: obs.map((o) => o.direction),
      observers,
      Lavg: worst('Lavg'), Uo: worst('Uo'), Ul: worst('Ul'),
    });
  });
  if (!fields.length) fail(N_('Hesaplanacak taşıt yolu yok'));

  if (!tb.dogrulandi) warnings.push(msg(N_('r-tablosu değerleri kullanıcı tarafından doğrulanmadı')));
  if (edition === 'prEN2026') warnings.push(msg(N_('prEN 13201-3:2026 henüz taslaktır: ızgara ve gözlemci kuralları 2015 baskısıyla aynı alındı (doğrulanmalı)')));
  if (MF === 1 && opts.MF == null) warnings.push(msg(N_('Bakım faktörü verilmedi, MF = 1 alındı')));
  warnings.push(msg(N_('Kuru yol, yalnız doğrudan bileşen. Sonuç tasarım yardımıdır; TEDAŞ onayı ya da kabul ölçümü yerine geçmez')));

  return {
    schema: LUMINANCE_SCHEMA,
    edition,
    standard: edition === '2015' ? 'EN 13201-3:2015' : 'prEN 13201-3:2026',
    MF,
    outOfRange,
    observer: { height: obsH, distance: obsD },
    table: { ad: tb.ad, dogrulandi: tb.dogrulandi, q0: q0Of(tb) },
    luminaires: Math.max(...[...scenes.values()].map((s) => s.length)),
    fields,
    // birden çok taşıt yolunda en elverişsiz değerler (her taşıt yolu ayrıca kendi sınıfıyla denetlenebilir)
    Lavg: Math.min(...fields.map((f) => f.Lavg)),
    Uo: Math.min(...fields.map((f) => f.Uo)),
    Ul: Math.min(...fields.map((f) => f.Ul)),
    warnings,
  };
}

/** Sonucun düz özeti (rapor/arayüz; metinler çağıran tarafta çevrilir) */
export function luminanceSummary(res) {
  return {
    edition: res.edition, standard: res.standard, MF: res.MF,
    Lavg: res.Lavg, Uo: res.Uo, Ul: res.Ul,
    fields: res.fields.map((f) => ({ carriageway: f.carriageway, N: f.N, D: f.D, points: f.xs.length * f.ys.length, observers: f.observers.length, Lavg: f.Lavg, Uo: f.Uo, Ul: f.Ul })),
    tableVerified: res.table.dogrulandi,
  };
}

/**
 * road-rules (src/road/classes.js checkClass) ölçüt anahtarlarına çevirir: {L_ort, Uo, Ul}.
 * fTI ve REI road-ti-rei biriminde hesaplanır (burada yok → denetimde '–').
 * carriageway verilirse yalnız o taşıt yolunun değerleri.
 */
export function classValues(res, carriageway = null) {
  const f = carriageway == null ? res : res.fields.find((x) => x.carriageway === carriageway);
  if (!f) fail(N_('Hesaplanacak taşıt yolu yok'));
  return { L_ort: f.Lavg, Uo: f.Uo, Ul: f.Ul };
}
