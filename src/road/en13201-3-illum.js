// EN 13201-3 aydınlık düzeyi hesabı: C (çatışma alanı), P (yaya / düşük hız), HS (yarı küresel), SC (yarı silindirik)
// ve EV (düşey düzlem) sınıfları. Saf mantık, DOM yok; node --test ile sınanır (tests/road-illum.test.js).
// Ayrıntı: docs/features/road-illum.md. Arayüz road-ext biriminde (src/ext/road.js, 4D) gelir.
//
// Girdi: src/road/model.js yerleşimi (layoutRoad) ve src/light/illum.js hazırlanmış sahnesi (prepareScene). Aydınlık
// düzeyi bağıntıları illum.js'tedir (nokta kaynak, ters kare + kosinüs):
//   Eh  = I·cos ε / d²                      yatay, yol yüzeyinde (z = 0)
//   Ehs = I·(1 + cos ε) / (4 d²)            yarı küresel, yol yüzeyinde
//   Esc = I·sin ε·(1 + cos α) / (π d²)      yarı silindirik, 1,5 m yükseklikte, yol ekseni boyunca iki yön
//   Ev  = I·cos(ŵ, n̂) / d²                  düşey düzlem, 1,5 m yükseklikte
// (ε: geliş doğrultusunun düşeyle açısı, α: gelişin yataydaki izdüşümü ile yarım silindirin baktığı yön arası.)
//
// Hesap ızgarası (EN 13201-3:2015 §7.2; prEN 13201-3:2026 §7.2.2–7.2.9 — madde eşlemesi DOĞRULANMALI):
//   boyuna  D = S/N;  S ≤ 30 m ⇒ N = 10, S > 30 m ⇒ D ≤ 3 m veren en küçük tam sayı N; ilk sıra alan başından D/2'de.
//   enine   d = W/n;  n ≥ 3 ve d ≤ 1,5 m veren en küçük tam sayı; ilk nokta kenardan d/2'de.
//   Örnek: W = 3,5 m ⇒ 3 nokta, W = 7 m ⇒ 5 nokta.
// Düzensiz alanlarda (kavşak, meydan) ızgara aralığı en çok `maxSpacing` (varsayılan 1,5 m; enine kuraldan türetilmiş
// varsayım, DOĞRULANMALI) olan hücre merkezleridir; çokgen dışında kalan noktalar atılır.
//
// Değerlendirme (EN 13201-2:2015 sınıf ölçütleri; sınır değerleri src/rules/en13201-2.json'da kullanıcı girer, telifli
// tablolar dağıtılmaz; TEDAŞ Yol Aydınlatması Usul ve Esaslar 2022 md. 8, Çizelge 5–6 aynı ölçüt adlarını kullanır —
// DOĞRULANMALI):
//   C   E_ort (Ē), Uo = Emin/Ē                P   E_ort, E_min (+ yüz tanımada Ev_min, Esc_min)
//   HS  Ehs_ort, Uo = Ehs,min/Ehs,ort         SC  Esc_min            EV  Ev_min
// Aşırı aydınlatma: Ē > 1,5 × sınıf değeri ise bayrak kalkar (EN 13201-2:2015 P sınıfı çizelge notu; C ve HS için aynı
// çarpanın uygulanması proje kabulüdür — DOĞRULANMALI). Çarpan `overFactor` ile değiştirilebilir.
// Standart ve şartname metni kopyalanmamıştır; bağıntılar ilk ilkelerden kurulmuştur.

import { t, N_, fmtNum } from '../i18n.js';
import { illuminanceAt, measureSpec } from '../light/illum.js';
import { pointInLoops } from '../light/calcsurf.js';
import { layoutRoad, prepareRoadScene, EDITIONS } from './model.js';
import { checkClass, classLimits, parseClass, DEFAULT_CLASS_RULES } from './classes.js';

/** Sonuç biçim kimliği */
export const ILLUM_SCHEMA = 'vcroad-illum/1';
/** Aydınlık düzeyi sınıf aileleri (M parıltı ailesi road-luminance birimindedir) */
export const ILLUM_FAMILIES = Object.freeze(['C', 'P', 'HS', 'SC', 'EV']);
/** Düşey ve yarı silindirik aydınlık düzeyi hesap yüksekliği [m] (EN 13201-3:2015 §7.2 — DOĞRULANMALI) */
export const OBSERVER_HEIGHT = 1.5;
/** Ev / Esc için varsayılan yönler [°, planda]: yol ekseni boyunca iki yön (DOĞRULANMALI) */
export const DEFAULT_DIRECTIONS = Object.freeze([0, 180]);
/** Aşırı aydınlatma çarpanı (EN 13201-2:2015 P sınıfı çizelge notu) */
export const OVERLIGHT_FACTOR = 1.5;
/** Boyuna ızgara: S ≤ bu değer ise N sabit */
export const LONG_S_LIMIT = 30;
export const LONG_N_FIXED = 10;
/** Boyuna en büyük aralık [m] (S > 30 m) */
export const LONG_D_MAX = 3;
/** Enine en büyük aralık [m] ve en az nokta sayısı */
export const TRANS_D_MAX = 1.5;
export const TRANS_N_MIN = 3;
/** Bir hesapta en fazla nokta (güvenilmeyen girdiye karşı) */
export const MAX_POINTS = 200000;
/** Ev / Esc için en fazla yön sayısı (iş = nokta × yön × armatür; güvenilmeyen girdiye karşı) */
export const MAX_DIRECTIONS = 360;
/** Düzensiz alanda eksen başına en az hücre (enine kuraldaki n ≥ 3 ile aynı; tek noktalı ızgarada Uo = 1 olur) */
export const AREA_N_MIN = TRANS_N_MIN;

/** Road modeli baskısı → kural tablosu baskısı (src/rules/en13201-2.json anahtarları) */
export const RULES_EDITION = Object.freeze({ 2015: '2015', prEN2026: '2026' });

/** Ölçü adları (arayüz / rapor; çeviri çağıran tarafta t() / tOut()) */
export const MEASURE_LABELS = Object.freeze({
  Eh: N_('Yatay aydınlık düzeyi'),
  Ehs: N_('Yarı küresel aydınlık düzeyi'),
  Esc: N_('Yarı silindirik aydınlık düzeyi'),
  Ev: N_('Düşey düzlem aydınlık düzeyi'),
});

/** Ailenin ölçüleri: hangi ölçü hangi yükseklikte, hangi yönlerle hesaplanır */
export function familyMeasures(family, { yuzTanima = false } = {}) {
  switch (family) {
    case 'C': return ['Eh'];
    case 'P': return yuzTanima ? ['Eh', 'Ev', 'Esc'] : ['Eh'];
    case 'HS': return ['Ehs'];
    case 'SC': return ['Esc'];
    case 'EV': return ['Ev'];
    default: return null;
  }
}

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const tErr = (msg, params = {}) => Object.assign(new Error(t(msg, params)), { msgId: msg, params });

// ------------------------------------------------------------------ hesap ızgarası

/** Boyuna nokta sayısı N (alan uzunluğu S) */
export function longitudinalCount(S) {
  if (!fin(S) || S <= 0) throw tErr(N_('Hesap alanı uzunluğu pozitif olmalı'));
  if (S <= LONG_S_LIMIT + 1e-9) return LONG_N_FIXED;
  return Math.ceil(S / LONG_D_MAX - 1e-9);
}

/** Enine nokta sayısı n (alan genişliği W) */
export function transverseCount(W) {
  if (!fin(W) || W <= 0) throw tErr(N_('Hesap alanı genişliği pozitif olmalı'));
  return Math.max(TRANS_N_MIN, Math.ceil(W / TRANS_D_MAX - 1e-9));
}

/**
 * Dikdörtgen (yol şeridi) alanın hesap noktaları: x boyuna, y enine.
 * @param {{x0:number, x1:number, y0:number, y1:number}} field
 * @returns {{points:{x:number,y:number}[], N:number, n:number, D:number, d:number}}
 */
export function stripGrid(field) {
  const S = field.x1 - field.x0, W = field.y1 - field.y0;
  const N = longitudinalCount(S), n = transverseCount(W);
  if (N * n > MAX_POINTS) throw tErr(N_('Hesap noktası sayısı çok büyük ({n}); en fazla {max}'), { n: N * n, max: MAX_POINTS });
  const D = S / N, d = W / n;
  const points = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < n; j++) points.push({ x: field.x0 + D / 2 + i * D, y: field.y0 + d / 2 + j * d });
  return { points, N, n, D, d };
}

/**
 * Düzensiz alanın (çokgen; delikler çift-tek kuralıyla) hesap noktaları: sınır kutusunda aralığı ≤ maxSpacing hücre
 * merkezleri, çokgen içinde kalanlar.
 * @param {number[][]} loops  düz köşe dizileri [x0, y0, x1, y1, …] (metre)
 * @param {{maxSpacing?:number}} [o]
 */
export function areaGrid(loops, { maxSpacing = TRANS_D_MAX } = {}) {
  if (!Array.isArray(loops) || !loops.length || loops.some((r) => !Array.isArray(r) || r.length < 6 || r.length % 2 || !r.every(fin))) {
    throw tErr(N_('Hesap alanı en az üç köşeli kapalı bir çokgen olmalı'));
  }
  if (!fin(maxSpacing) || maxSpacing <= 0) throw tErr(N_('Izgara aralığı > 0 olmalı'));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of loops) for (let i = 0; i < r.length; i += 2) {
    x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]);
  }
  const Lx = x1 - x0, Ly = y1 - y0;
  if (!(Lx > 0 && Ly > 0)) throw tErr(N_('Hesap alanı en az üç köşeli kapalı bir çokgen olmalı'));
  const nx = Math.max(AREA_N_MIN, Math.ceil(Lx / maxSpacing - 1e-9)), ny = Math.max(AREA_N_MIN, Math.ceil(Ly / maxSpacing - 1e-9));
  if (nx * ny > MAX_POINTS) throw tErr(N_('Hesap noktası sayısı çok büyük ({n}); en fazla {max}'), { n: nx * ny, max: MAX_POINTS });
  const sx = Lx / nx, sy = Ly / ny;
  const points = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) {
    const x = x0 + (i + 0.5) * sx, y = y0 + (j + 0.5) * sy;
    if (pointInLoops(x, y, loops)) points.push({ x, y });
  }
  if (!points.length) throw tErr(N_('Alan içinde ızgara noktası yok (aralığı küçültün)'));
  return { points, nx, ny, sx, sy };
}

// ------------------------------------------------------------------ ölçü hesabı

/** Değer dizisinin istatistikleri: min, ortalama (aritmetik), max, Uo = min/ort */
export function valueStats(values) {
  if (!values.length) return { n: 0, min: null, avg: null, max: null, Uo: null };
  let mn = Infinity, mx = -Infinity, s = 0;
  for (const v of values) { if (v < mn) mn = v; if (v > mx) mx = v; s += v; }
  const avg = s / values.length;
  return { n: values.length, min: mn, avg, max: mx, Uo: avg > 0 ? mn / avg : 0 };
}

/**
 * Noktalarda bir ölçünün değerleri. Eh ve Ehs yol yüzeyinde (z = surfaceZ), Ev ve Esc `height` yüksekliğinde ve her yön
 * için ayrı hesaplanır.
 * @param {object[]} scene  prepareScene çıktısı
 * @param {{x:number,y:number}[]} points
 * @param {'Eh'|'Ehs'|'Esc'|'Ev'} measure
 * @returns {{measure:string, z:number, byDir: {az:number|null, values:number[], stats:object}[]}}
 */
export function measureValues(scene, points, measure, { height = OBSERVER_HEIGHT, directions = DEFAULT_DIRECTIONS, surfaceZ = 0, visible = null } = {}) {
  const dirMeasure = measure === 'Esc' || measure === 'Ev';
  if (!['Eh', 'Ehs', 'Esc', 'Ev'].includes(measure)) throw tErr(N_('Bilinmeyen ölçü türü: {kind}'), { kind: String(measure) });
  if (dirMeasure && (!Array.isArray(directions) || !directions.length || !directions.every(fin))) throw tErr(N_('Ev ve Esc için en az bir yön gerekli'));
  if (dirMeasure && directions.length > MAX_DIRECTIONS) throw tErr(N_('En fazla {max} yön'), { max: MAX_DIRECTIONS });
  if (dirMeasure && (!fin(height) || height < 0)) throw tErr(N_('Hesap yüksekliği ≥ 0 olmalı'));
  const evals = points.length * (dirMeasure ? directions.length : 1);
  if (evals > MAX_POINTS * 4) throw tErr(N_('Hesap noktası sayısı çok büyük ({n}); en fazla {max}'), { n: evals, max: MAX_POINTS * 4 });
  const z = dirMeasure ? surfaceZ + height : surfaceZ;
  const specs = dirMeasure
    ? directions.map((az) => ({ az, m: measureSpec(measure === 'Esc' ? 'Esz' : 'Ev', { az }) }))
    : [{ az: null, m: measureSpec(measure) }];
  const byDir = specs.map(({ az, m }) => {
    const values = points.map((p) => illuminanceAt(scene, [p.x, p.y, z], m, { visible }));
    return { az, values, stats: valueStats(values) };
  });
  return { measure, z, byDir };
}

/** Yönler arasında en kötü (en küçük) minimum ve en küçük ortalama */
function worstOver(byDir) {
  let min = Infinity, avg = Infinity;
  for (const d of byDir) { if (d.stats.min < min) min = d.stats.min; if (d.stats.avg < avg) avg = d.stats.avg; }
  return { min: fin(min) ? min : null, avg: fin(avg) ? avg : null };
}

/**
 * Ölçülerden sınıf ölçütü değerleri (checkClass anahtarları; src/rules/en13201-2.json "olcutler").
 * @param {string} family  @param {Record<string, ReturnType<typeof measureValues>>} m
 */
export function classValues(family, m) {
  const st = (k) => m[k]?.byDir?.[0]?.stats;
  const out = {};
  if (m.Eh) { const s = st('Eh'); out.E_ort = s.avg; out.E_min = s.min; out.E_max = s.max; }
  if (m.Ehs) { const s = st('Ehs'); out.Ehs_ort = s.avg; out.Ehs_min = s.min; }
  if (m.Esc) out.Esc_min = worstOver(m.Esc.byDir).min;
  if (m.Ev) out.Ev_min = worstOver(m.Ev.byDir).min;
  if (family === 'C' || family === 'P') out.Uo = m.Eh ? st('Eh').Uo : null;
  else if (family === 'HS') out.Uo = m.Ehs ? st('Ehs').Uo : null;
  return out;
}

/**
 * Aşırı aydınlatma denetimi: ortalama > factor × sınıfın ortalama sınırı.
 * @returns {{flag:boolean|null, key:string|null, value:number|null, limit:number|null, max:number|null, factor:number}}
 *   flag null: sınır girilmemiş ya da ailede ortalama ölçütü yok
 */
export function overLighting(rules, cls, values, { edition, factor = OVERLIGHT_FACTOR } = {}) {
  const p = parseClass(cls);
  const key = p?.family === 'HS' ? 'Ehs_ort' : (p?.family === 'C' || p?.family === 'P') ? 'E_ort' : null;
  const none = { flag: null, key, value: null, limit: null, max: null, factor };
  if (!key) return none;
  const L = classLimits(rules, cls, edition);
  const limit = L?.criteria?.find((c) => c.key === key)?.limit ?? null;
  const value = fin(values?.[key]) ? values[key] : null;
  if (limit == null || value == null) return { ...none, value };
  const max = factor * limit;
  return { flag: value > max + 1e-12, key, value, limit, max, factor };
}

// ------------------------------------------------------------------ değerlendirme

/**
 * Bir alanda sınıf değerlendirmesi.
 * @param {object[]} scene  prepareScene çıktısı (MF dahil)
 * @param {{x0,x1,y0,y1}|{loops:number[][], maxSpacing?:number}|{points:{x,y}[]}} area
 * @param {{cls:string, edition?:string, rules?:object, yuzTanima?:boolean, height?:number, directions?:number[],
 *   overFactor?:number, visible?:Function, keepValues?:boolean}} opts
 *   edition: model baskısı ('2015' | 'prEN2026'); kural tablosu baskısı RULES_EDITION ile eşlenir.
 */
export function evaluateIllum(scene, area, opts = {}) {
  const { cls, edition = '2015', rules = DEFAULT_CLASS_RULES, yuzTanima = false, height = OBSERVER_HEIGHT,
    directions = DEFAULT_DIRECTIONS, overFactor = OVERLIGHT_FACTOR, visible = null, keepValues = false } = opts;
  const p = parseClass(cls);
  if (!p) throw tErr(N_('Geçersiz sınıf: {cls}'), { cls: String(cls ?? '') });
  if (!ILLUM_FAMILIES.includes(p.family)) throw tErr(N_('{cls} aydınlık düzeyi sınıfı değil (C, P, HS, SC, EV)'), { cls: p.family + p.n });
  if (!EDITIONS.includes(edition)) throw tErr(N_('Bilinmeyen standart baskısı: {v}'), { v: String(edition) });
  if (!fin(overFactor) || overFactor <= 0) throw tErr(N_('Aşırı aydınlatma çarpanı pozitif olmalı'));
  const warnings = [];
  let grid;
  if (Array.isArray(area?.points)) grid = { kind: 'points', points: area.points.filter((q) => fin(q?.x) && fin(q?.y)) };
  else if (Array.isArray(area?.loops)) grid = { kind: 'area', ...areaGrid(area.loops, { maxSpacing: area.maxSpacing }) };
  else if (area && fin(area.x0) && fin(area.x1) && fin(area.y0) && fin(area.y1)) grid = { kind: 'strip', ...stripGrid(area) };
  else throw tErr(N_('Hesap alanı tanımsız'));
  if (!grid.points.length) throw tErr(N_('Alan içinde ızgara noktası yok (aralığı küçültün)'));
  if (grid.points.length > MAX_POINTS) throw tErr(N_('Hesap noktası sayısı çok büyük ({n}); en fazla {max}'), { n: grid.points.length, max: MAX_POINTS });
  if (grid.points.length < AREA_N_MIN * AREA_N_MIN) warnings.push(t('Hesap noktası az ({n}); Uo ve Emin güvenilir değil, alanı ya da aralığı gözden geçirin', { n: grid.points.length }));
  if (grid.kind === 'area') warnings.push(t('Düzensiz alanda ızgara aralığı varsayımdır (en çok {s} m); doğrulanmalı', { s: area.maxSpacing ?? TRANS_D_MAX }));
  if (edition === 'prEN2026') warnings.push(t('prEN 13201-3:2026 taslaktır; ızgara kuralı 2015 baskısıyla aynı varsayıldı (doğrulanmalı)'));
  if (!scene?.length) warnings.push(t('Sahnede armatür yok'));

  const kinds = familyMeasures(p.family, { yuzTanima });
  const measures = {};
  for (const k of kinds) measures[k] = measureValues(scene, grid.points, k, { height, directions, visible });
  const values = classValues(p.family, measures);
  const rulesEdition = RULES_EDITION[edition];
  const check = checkClass(rules, p.family + p.n, values, { edition: rulesEdition, yuzTanima });
  const over = overLighting(rules, p.family + p.n, values, { edition: rulesEdition, factor: overFactor });
  if (over.flag) warnings.push(t('Aşırı aydınlatma: ortalama {v} lx, sınıf değerinin {f} katını ({max} lx) aşıyor', { v: fmtNum(over.value, 2), f: fmtNum(over.factor, 2), max: fmtNum(over.max, 2) }));

  const strip = (m) => ({
    measure: m.measure, z: m.z,
    byDir: m.byDir.map((d) => (keepValues ? { az: d.az, stats: d.stats, values: d.values } : { az: d.az, stats: d.stats })),
  });
  return {
    schema: ILLUM_SCHEMA,
    edition, rulesEdition,
    cls: p.family + p.n, family: p.family,
    grid: { kind: grid.kind, count: grid.points.length, N: grid.N ?? null, n: grid.n ?? null, D: grid.D ?? grid.sx ?? null, d: grid.d ?? grid.sy ?? null, points: keepValues ? grid.points : undefined },
    measures: Object.fromEntries(Object.entries(measures).map(([k, m]) => [k, strip(m)])),
    values,
    check,
    overLighting: over,
    ok: check.ok, // aşırı aydınlatma ayrı bayraktır (overLighting.flag); sınıf uygunluğunu değiştirmez
    warnings: [...warnings, ...check.warnings],
  };
}

/** Hazır yerleşim tam mı (luminaires + road + cs.strips + field); değilse model olarak yerleştirilir ya da reddedilir */
function resolveLayout(road) {
  if (!road?.luminaires) return layoutRoad(road);
  const complete = Array.isArray(road.luminaires) && road.road && typeof road.road === 'object'
    && Array.isArray(road.cs?.strips) && fin(road.field?.x0) && fin(road.field?.x1);
  if (!complete) throw tErr(N_('Yol yerleşimi eksik'));
  return road;
}

/** Yol modelinde seçilecek şeritler: 'carriageway' (varsayılan), 'all', tür dizisi ya da şerit indeksleri */
function selectStrips(cs, sel) {
  if (sel == null || sel === 'carriageway') return cs.strips.filter((s) => s.kind === 'carriageway');
  if (sel === 'all') return cs.strips.slice();
  if (Array.isArray(sel)) {
    if (sel.every((v) => Number.isInteger(v))) return sel.map((i) => cs.strips[i]).filter(Boolean);
    if (sel.every((v) => typeof v === 'string')) return cs.strips.filter((s) => sel.includes(s.kind));
  }
  if (typeof sel === 'string') return cs.strips.filter((s) => s.kind === sel);
  return [];
}

/**
 * Yol modelinde aydınlık düzeyi değerlendirmesi: her seçili şerit ayrı hesap alanıdır (x0 … x0 + S).
 * @param {object} road  road-model modeli ya da layoutRoad çıktısı
 * @param {Map|object[]|object} types  armatür tipleri (illum.js LuminaireType)
 * @param {{cls:string, strips?:any, MF?:number, typeId?:string, rules?:object, yuzTanima?:boolean, height?:number,
 *   directions?:number[], overFactor?:number, keepValues?:boolean}} opts
 * @returns {{schema, edition, cls, fields: object[], ok: boolean|null, warnings: string[]}}
 *   mfDefaulted: MF verilmedi, 1 varsayıldı (yeni tesis değeri; EN 13201-2 sınırları bakımlı değerdir)
 *   ok: bütün alanlar sağlıyorsa true; biri sağlamıyorsa false; aksi hâlde null (karar verilemedi)
 */
export function evaluateRoadIllum(road, types, opts = {}) {
  const L = resolveLayout(road);
  // EN 13201-2 sınırları bakımlı değerlerdir; MF verilmezse 1 varsayılır ama sonuç işaretlenir ve uyarı çıkar
  const mfDefaulted = opts.MF === undefined;
  const { MF = 1, typeId, strips, ...rest } = opts;
  if (!fin(MF) || MF <= 0 || MF > 1) throw tErr(N_('Bakım faktörü 0 ile 1 arasında olmalı'));
  const scene = prepareRoadScene(L, types, { MF, typeId });
  const edition = L.road.edition;
  const sel = selectStrips(L.cs, strips);
  if (!sel.length) throw tErr(N_('Değerlendirilecek şerit seçilmedi'));
  const x0 = L.field.x0, x1 = L.field.x1;
  const warnings = (Array.isArray(L.warnings) ? L.warnings : []).map((w) => (typeof w === 'string' ? w : String(w?.message ?? '')))
    .filter(Boolean);
  if (mfDefaulted) warnings.push(t('Bakım faktörü verilmedi; MF = 1 varsayıldı (bakımlı değer değildir)'));
  const fields = sel.map((s) => {
    const r = evaluateIllum(scene, { x0, x1, y0: s.y0, y1: s.y1 }, { ...rest, edition });
    return { strip: s.index, kind: s.kind, width: s.width, ...r };
  });
  const oks = fields.map((f) => f.ok);
  const ok = oks.includes(false) ? false : oks.includes(null) ? null : true;
  const seen = new Set(warnings);
  for (const f of fields) for (const w of f.warnings) if (!seen.has(w)) { seen.add(w); warnings.push(w); }
  return { schema: ILLUM_SCHEMA, edition, cls: fields[0].cls, MF, mfDefaulted, luminaires: scene.length, fields, ok, warnings };
}
