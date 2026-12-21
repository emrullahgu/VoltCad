// Kavşak, meydan (dönel kavşak) ve viraj: çatışma alanının çizimdeki direklerle C / P aydınlık düzeyi değerlendirmesi.
// Saf mantık, DOM yok; node --test ile sınanır (tests/road-junction.test.js). Arayüz: src/ext/road-junction.js (KAVSAKHESAP).
// Ayrıntı: docs/features/road-junction.md
//
// Yöntem:
//   1. Alan: kullanıcının çizdiği kapalı polyline(lar) (çift-tek kuralı; yay parçaları düz parçalara bölünür).
//   2. Sınıf: elle seçilen C / P sınıfı ya da gelen yolların sınıflarından kavşak kuralı (TEDAŞ Yol Aydınlatması Usul ve
//      Esaslar 2022 md. 7(3) / Çizelge 2: gelen yolların en yüksek M sınıfının eşdeğer C sınıfı — src/road/classes.js
//      junctionClass; madde ve eşdeğerlik DOĞRULANMALI).
//   3. Hesap: src/road/en13201-3-illum.js evaluateIllum, düzensiz alan ızgarası (areaGrid). Bütün sahne (alan dışındaki
//      direkler dahil) her noktaya katkı verir; ızgara noktaları yalnız alan içindedir.
//   4. Parıltı hesaplanmaz: EN 13201-3 düzensiz geometride (kavşak, meydan, viraj) parıltı yöntemi tanımlamaz; bu alanlar
//      C / P aydınlık düzeyi sınıflarıyla değerlendirilir (prEN 13201-3:2026 §7.2.9; madde eşlemesi DOĞRULANMALI).
//      Eşik artışı fTI (prEN 13201-3:2026 §8.5.3) bu birimde hesaplanmaz (road-ti-rei birimi).
// Standart ve şartname metni kopyalanmamıştır; sınır değerleri kullanıcının girdiği kural tablosundan gelir.

import { t, N_ } from '../i18n.js';
import { flattenLoop, flatArea, pointInLoops } from '../light/calcsurf.js';
import { evaluateIllum } from './en13201-3-illum.js';
import { EDITIONS } from './model.js';
import { parseClass, junctionClass, DEFAULT_CLASS_RULES, DEFAULT_TEDAS_PROFILE } from './classes.js';

/** Sonuç biçim kimliği */
export const JUNCTION_SCHEMA = 'vcroad-junction/1';
/** Alan türleri */
export const AREA_KINDS = Object.freeze(['kavsak', 'meydan', 'viraj']);
export const KIND_LABELS = Object.freeze({
  kavsak: N_('Kavşak'),
  meydan: N_('Meydan / dönel kavşak'),
  viraj: N_('Viraj'),
});
/** Bu birimde kabul edilen sınıf aileleri (çatışma alanı ve yaya / düşük hız) */
export const JUNCTION_FAMILIES = Object.freeze(['C', 'P']);
/** Arayüzde ve raporda gösterilen not (çeviri çağıran tarafta t() / tOut()) */
export const LUMINANCE_NOTE = N_('Kavşak, meydan ve virajda parıltı hesaplanmaz (L̄, Uo, Ul yok): EN 13201-3 düzensiz geometride parıltı yöntemi tanımlamaz. Alan C / P aydınlık düzeyi sınıflarıyla değerlendirilir (prEN 13201-3:2026 §7.2.9; madde eşlemesi doğrulanmalı). Eşik artışı fTI (§8.5.3) bu değerlendirmede hesaplanmaz.');
/** Kabuller (rapor) */
export const ASSUME = N_('Kavşak / meydan / viraj: yalnız doğrudan bileşen (yansıma, engel, gölge yok). Hesap alanı kullanıcının çizdiği kapalı polyline; ızgara sınır kutusunda aralığı en çok seçilen değer (varsayılan 1,5 m, doğrulanmalı) olan hücre merkezleri, alan dışındaki noktalar atılır. Çizimdeki bütün direkler (alan dışındakiler dahil) hesaba girer. Kavşak sınıfı kuralı TEDAŞ 2022 md. 7(3) / Çizelge 2 yapısındadır ve doğrulanmalıdır. Sınıf sınırları kullanıcının girdiği EN 13201-2 tablosundandır.');
/** Bir alanda en fazla halka ve köşe (güvenilmeyen girdiye karşı) */
export const MAX_LOOPS = 64;
export const MAX_VERTS = 20000;

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const tErr = (msg, params = {}) => Object.assign(new Error(t(msg, params)), { msgId: msg, params });

// ------------------------------------------------------------------ alan

/**
 * Çizim halkaları ({x, y, b|bulge}[] , çizim birimi) → düz metre halkaları [x0, y0, x1, y1, …].
 * @param {{x:number,y:number,b?:number,bulge?:number}[][]} rings  @param {number} [toM]
 */
export function loopsFromRings(rings, toM = 1) {
  if (!fin(toM) || toM <= 0) throw tErr(N_('Çizim birimi tanımsız'));
  if (!Array.isArray(rings) || !rings.length) throw tErr(N_('Hesap alanı en az üç köşeli kapalı bir çokgen olmalı'));
  if (rings.length > MAX_LOOPS) throw tErr(N_('Bir alanda en fazla {max} halka'), { max: MAX_LOOPS });
  let nv = 0;
  const out = rings.map((r) => {
    // iki köşeli kapalı polyline yay parçasıyla geçerli bir alan olabilir; düzleştirilmiş halka en az üç köşe olmalı
    if (!Array.isArray(r) || r.length < 2 || !r.every((p) => fin(p?.x) && fin(p?.y))) throw tErr(N_('Hesap alanı en az üç köşeli kapalı bir çokgen olmalı'));
    const flat = flattenLoop(r).map((v) => v * toM);
    if (flat.length < 6) throw tErr(N_('Hesap alanı en az üç köşeli kapalı bir çokgen olmalı'));
    nv += flat.length / 2;
    return flat;
  });
  if (nv > MAX_VERTS) throw tErr(N_('Alanda köşe sayısı çok büyük ({n}); en fazla {max}'), { n: nv, max: MAX_VERTS });
  return out;
}

/** Alan büyüklüğü (çift-tek: dış halka eksi delikler; halkaların yönünden bağımsız) ve sınır kutusu, metre */
export function areaInfo(loops) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of loops) for (let i = 0; i < r.length; i += 2) {
    x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]);
  }
  // en büyük halka dış sınır; içinde kalan halkalar delik sayılır (yalnız bir kat iç içelik)
  const abs = loops.map((r) => Math.abs(flatArea(r)));
  const outer = abs.indexOf(Math.max(...abs));
  let A = 0;
  loops.forEach((r, i) => {
    if (i === outer) { A += abs[i]; return; }
    const inside = pointInLoops(r[0], r[1], [loops[outer]]);
    A += inside ? -abs[i] : abs[i];
  });
  return { area: Math.max(0, A), bbox: { x0, y0, x1, y1 } };
}

/** Armatürleri alan içi / dışı olarak sayar (planda konum) */
export function splitLuminaires(scene, loops) {
  let inside = 0, outside = 0;
  for (const L of scene || []) {
    if (fin(L?.x) && fin(L?.y) && pointInLoops(L.x, L.y, loops)) inside++;
    else outside++;
  }
  return { total: inside + outside, inside, outside };
}

// ------------------------------------------------------------------ sınıf

/**
 * Alanın değerlendirme sınıfı.
 * @param {{cls?:string, incoming?:string[], profile?:object}} o
 *   cls verilirse o kullanılır (C ya da P ailesi); verilmezse gelen yolların sınıflarından kavşak kuralı uygulanır.
 * @returns {{cls:string|null, source:'elle'|'kavsak'|null, from:string|null, ruleCls:string|null, warnings:string[]}}
 */
export function resolveJunctionClass({ cls = null, incoming = [], profile = DEFAULT_TEDAS_PROFILE } = {}) {
  const warnings = [];
  const inc = (Array.isArray(incoming) ? incoming : []).map((s) => String(s ?? '').trim()).filter(Boolean);
  const rule = inc.length ? junctionClass(profile, inc) : null;
  if (rule) warnings.push(...rule.warnings);
  const manual = cls != null && String(cls).trim() !== '' ? parseClass(cls) : null;
  if (cls != null && String(cls).trim() !== '' && !manual) throw tErr(N_('Geçersiz sınıf: {cls}'), { cls: String(cls) });
  if (manual) {
    if (!JUNCTION_FAMILIES.includes(manual.family)) throw tErr(N_('Kavşak / meydan / viraj için C ya da P sınıfı seçin ({cls})'), { cls: manual.family + manual.n });
    const name = manual.family + manual.n;
    if (rule?.cls && rule.cls !== name) warnings.push(t('Elle seçilen sınıf {cls}, kavşak kuralının verdiği {rule} sınıfından farklı', { cls: name, rule: rule.cls }));
    return { cls: name, source: 'elle', from: null, ruleCls: rule?.cls ?? null, warnings };
  }
  if (!rule?.cls) {
    warnings.push(inc.length ? t('Gelen yolların sınıflarından kavşak sınıfı belirlenemedi') : t('Sınıf seçilmedi: elle C / P sınıfı ya da gelen yolların sınıflarını girin'));
    return { cls: null, source: null, from: null, ruleCls: null, warnings };
  }
  return { cls: rule.cls, source: 'kavsak', from: rule.from, ruleCls: rule.cls, warnings };
}

/** "M2, M3 ; C1" → ['M2', 'M3', 'C1'] (boşluk, virgül, noktalı virgül, artı ayırıcı) */
export function parseIncoming(text) {
  return String(text ?? '').split(/[\s,;+/]+/).map((s) => s.trim().toUpperCase()).filter(Boolean).slice(0, 32);
}

// ------------------------------------------------------------------ değerlendirme

/**
 * Kavşak / meydan / viraj değerlendirmesi.
 * @param {object[]} scene  prepareScene çıktısı (çizimdeki bütün direkler, MF dahil)
 * @param {{loops:number[][], kind?:string, cls?:string, incoming?:string[], profile?:object, rules?:object,
 *   edition?:string, maxSpacing?:number, yuzTanima?:boolean, overFactor?:number, keepValues?:boolean}} o
 *   loops: düz metre halkaları (loopsFromRings); edition: '2015' | 'prEN2026'
 */
export function evaluateJunction(scene, o = {}) {
  const { loops, kind = 'kavsak', cls = null, incoming = [], profile = DEFAULT_TEDAS_PROFILE, rules = DEFAULT_CLASS_RULES,
    edition = '2015', maxSpacing, yuzTanima = false, overFactor, keepValues = false } = o;
  if (!AREA_KINDS.includes(kind)) throw tErr(N_('Bilinmeyen alan türü: {kind}'), { kind: String(kind) });
  if (!EDITIONS.includes(edition)) throw tErr(N_('Bilinmeyen standart baskısı: {v}'), { v: String(edition) });
  if (!Array.isArray(loops) || !loops.length) throw tErr(N_('Hesap alanı en az üç köşeli kapalı bir çokgen olmalı'));
  const C = resolveJunctionClass({ cls, incoming, profile });
  if (!C.cls) throw Object.assign(tErr(N_('Değerlendirme sınıfı belirlenemedi')), { warnings: C.warnings });
  const area = { loops, ...(maxSpacing != null ? { maxSpacing } : {}) };
  const r = evaluateIllum(scene || [], area, { cls: C.cls, edition, rules, yuzTanima, keepValues, ...(overFactor != null ? { overFactor } : {}) });
  const info = areaInfo(loops);
  const lums = splitLuminaires(scene, loops);
  const warnings = [];
  const seen = new Set();
  for (const w of [...C.warnings, ...r.warnings]) if (w && !seen.has(w)) { seen.add(w); warnings.push(w); }
  if (lums.total && !lums.inside) warnings.push(t('Alan içinde direk yok; yalnız alan dışındaki direklerin katkısı hesaplandı'));
  return {
    schema: JUNCTION_SCHEMA,
    kind,
    cls: C.cls, family: r.family, classSource: C.source, from: C.from, ruleCls: C.ruleCls,
    incoming: (Array.isArray(incoming) ? incoming : []).map(String),
    edition, rulesEdition: r.rulesEdition,
    area: info.area, bbox: info.bbox,
    luminaires: lums,
    grid: r.grid,
    measures: r.measures,
    values: r.values,
    check: r.check,
    overLighting: r.overLighting,
    ok: r.ok,
    luminance: null, // parıltı hesaplanmaz (LUMINANCE_NOTE)
    notes: [t(LUMINANCE_NOTE)],
    warnings,
  };
}

// ------------------------------------------------------------------ kayıt (.vcad)

const VALUE_KEYS = ['E_ort', 'E_min', 'E_max', 'Uo', 'Ehs_ort', 'Ehs_min', 'Esc_min', 'Ev_min'];
const numOrNull = (v) => (fin(v) ? v : null);
const str = (v, n = 80) => String(v ?? '').slice(0, n);

/** Değerlendirme sonucundan saklanacak kısa kayıt */
export function junctionRecord(res, { name = '', date = '', MF = null, centroid = null } = {}) {
  return sanitizeRecord({
    name, date, kind: res.kind, cls: res.cls, classSource: res.classSource, from: res.from, incoming: res.incoming,
    edition: res.edition, area: res.area, n: res.grid?.count, spacing: res.grid?.D, MF,
    nLum: res.luminaires?.total, nIn: res.luminaires?.inside, nOut: res.luminaires?.outside,
    values: res.values,
    checks: (res.check?.rows || []).map((c) => ({ key: c.key, dir: c.dir, limit: c.limit, value: c.value, ok: c.ok })),
    over: res.overLighting?.flag ?? null,
    ok: res.ok, centroid, warnings: res.warnings,
  });
}

/** Saklanan kaydı doğrular (proje dosyasından gelen güvenilmeyen veri); geçersizse null */
export function sanitizeRecord(r) {
  if (!r || typeof r !== 'object' || typeof r.name !== 'string' && typeof r.cls !== 'string') return null;
  const p = parseClass(r.cls);
  if (!p || !JUNCTION_FAMILIES.includes(p.family)) return null;
  const values = {};
  for (const k of VALUE_KEYS) { const v = numOrNull(r.values?.[k]); if (v != null) values[k] = v; }
  return {
    name: str(r.name), date: str(r.date, 10),
    kind: AREA_KINDS.includes(r.kind) ? r.kind : 'kavsak',
    cls: p.family + p.n,
    classSource: r.classSource === 'elle' || r.classSource === 'kavsak' ? r.classSource : null,
    from: typeof r.from === 'string' && parseClass(r.from) ? r.from : null,
    incoming: (Array.isArray(r.incoming) ? r.incoming : []).filter((s) => typeof s === 'string' && parseClass(s)).slice(0, 32),
    edition: EDITIONS.includes(r.edition) ? r.edition : '2015',
    area: numOrNull(r.area), n: Number.isInteger(r.n) ? r.n : null, spacing: numOrNull(r.spacing), MF: numOrNull(r.MF),
    nLum: Number.isInteger(r.nLum) ? r.nLum : null, nIn: Number.isInteger(r.nIn) ? r.nIn : null, nOut: Number.isInteger(r.nOut) ? r.nOut : null,
    values,
    checks: (Array.isArray(r.checks) ? r.checks : []).slice(0, 16).filter((c) => c && typeof c.key === 'string').map((c) => ({
      key: str(c.key, 16), dir: c.dir === 'max' ? 'max' : 'min', limit: numOrNull(c.limit), value: numOrNull(c.value), ok: c.ok === true ? true : c.ok === false ? false : null,
    })),
    over: r.over === true ? true : r.over === false ? false : null,
    ok: r.ok === true ? true : r.ok === false ? false : null,
    centroid: Array.isArray(r.centroid) && r.centroid.length === 2 && r.centroid.every(fin) ? [r.centroid[0], r.centroid[1]] : null,
    warnings: (Array.isArray(r.warnings) ? r.warnings : []).filter((w) => typeof w === 'string').slice(0, 8).map((w) => str(w, 300)),
  };
}
