// EN 13201-3 kenar aydınlık düzeyi oranı REI (yol kenarının hemen dışındaki şeridin, hemen içindeki şeride göre
// aydınlatılması). Saf modül, DOM yok; doğrudan `node --test` ile sınanır (tests/road-ti-rei.test.js).
// Ayrıntı: docs/features/road-ti-rei.md. Arayüz road-ext (4D) biriminde gelir.
//
// Kaynak kavramlar (metin ve tablolar KOPYALANMAMIŞTIR; bağıntılar ilk ilkelerden kurulmuştur):
//   prEN 13201-3:2026 §8.6 (plan eşlemesi); EN 13201-3:2015 eşdeğer bölümü (madde numarası DOĞRULANMALI);
//   CIE 140:2019.
//
// Tanım:
//   REI = Ē_dış / Ē_iç
//     Ē_iç  : taşıt yolu kenarının hemen içindeki şeritte ortalama yatay aydınlık düzeyi [lx]
//     Ē_dış : aynı kenarın hemen dışındaki, aynı genişlikteki şeritte ortalama yatay aydınlık düzeyi [lx]
//   Şerit genişliği w = en küçüğü( 5 m, taşıt yolu genişliğinin yarısı, kenarın dışındaki engelsiz şeridin genişliği ).
//   Engelsiz dış genişlik varsayılan olarak en kesitte kenara bitişik, taşıt yolu olmayan şeritlerin toplamıdır
//   (kaldırım, banket, yeşil alan, bisiklet yolu, refüj). En kesitin dış ucunda şerit tanımlı değilse dış genişlik
//   sınırsız kabul edilir ve uyarı çıkar; `outside` seçeneğiyle açıkça verilebilir.
//   Her taşıt yolunun iki kenarı ayrı değerlendirilir; yolun REI değeri kenarların en küçüğüdür. İki taşıt yolu arasında
//   ayırıcı şerit yoksa (bitişik taşıt yolları) o kenar değerlendirilmez. Refüje bakan kenarın değerlendirilip
//   değerlendirilmeyeceği baskıya göre değişebilir (DOĞRULANMALI; `medianEdges: false` ile dışarıda bırakılır).
// Hesap noktaları (DOĞRULANMALI):
//   boyuna parıltı ızgarasıyla aynı (src/road/en13201-3.js longitudinalPoints: S ≤ 30 m → N = 10, aksi D ≤ 3 m);
//   enine her şeritte n = en büyüğü(2, ⌈w / 1,5⌉) nokta, d = w / n, ilk nokta kenardan d/2.
// Aydınlık düzeyi src/light/illum.js (nokta kaynak, ters kare + kosinüs) ile hesaplanır; REI bakım katsayısından
// bağımsızdır (pay ve payda aynı çarpanla ölçeklenir).

import { N_, t } from '../i18n.js';
import { illuminanceAt } from '../light/illum.js';
import { layoutRoad, prepareRoadScene, EDITIONS } from './model.js';
import { longitudinalPoints } from './en13201-3.js';

/** Sonuç biçim kimliği */
export const REI_SCHEMA = 'vcroad-rei/1';

/** Şerit kuralı (DOĞRULANMALI): en büyük genişlik [m], taşıt yolu yarısı sınırı, enine aralık [m], en az nokta */
export const REI_RULE = Object.freeze({ maxWidth: 5, halfCarriageway: true, transverseD: 1.5, transverseMin: 2 });

/** Dış genişlik ölçüsünde sayılan (engelsiz kabul edilen) şerit türleri */
export const OUTSIDE_KINDS = Object.freeze(['footway', 'cycleway', 'verge', 'shoulder', 'median']);

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const msg = (msgId, params = {}) => ({ msgId, params, message: t(msgId, params) });
const fail = (msgId, params = {}) => { throw Object.assign(new Error(t(msgId, params)), { msgId, params }); };

/**
 * Şerit genişliği w = min(5 m, W/2, dış genişlik). outside null/undefined/Infinity → yalnız ilk iki sınır.
 * @param {number} W  taşıt yolu genişliği  @param {number|null} [outside]  engelsiz dış şerit genişliği
 */
export function reiStripWidth(W, outside = null, rule = REI_RULE) {
  if (!fin(W) || W <= 0) fail(N_('Taşıt yolu genişliği pozitif olmalı'));
  if (outside != null && !(outside >= 0)) fail(N_('Dış şerit genişliği negatif olamaz'));
  let w = rule.maxWidth;
  if (rule.halfCarriageway) w = Math.min(w, W / 2);
  if (outside != null && Number.isFinite(outside)) w = Math.min(w, outside);
  return w;
}

/** Enine nokta konumları: n = max(transverseMin, ⌈w / transverseD⌉), ilk nokta kenardan d/2 */
export function stripTransverse(y0, y1, rule = REI_RULE) {
  const w = y1 - y0;
  if (!(w > 0)) fail(N_('Şerit genişliği pozitif olmalı'));
  const n = Math.max(rule.transverseMin, Math.ceil(w / rule.transverseD - 1e-9));
  const d = w / n;
  return { n, d, ys: Array.from({ length: n }, (_, j) => y0 + (j + 0.5) * d) };
}

/**
 * Taşıt yolunun bir yanındaki bitişik, taşıt yolu olmayan şeritlerin toplam genişliği.
 * @returns {{width:number|null, open:boolean, median:boolean, adjacent:boolean}}
 *   open: en kesitin ucuna ulaşıldı (dış genişlik bilinmiyor); adjacent: hemen yanında başka taşıt yolu var
 */
export function outsideWidth(cs, stripIndex, side) {
  const step = side === 'lo' ? -1 : 1;
  let w = 0, median = false;
  for (let k = stripIndex + step; k >= 0 && k < cs.strips.length; k += step) {
    const s = cs.strips[k];
    if (s.kind === 'carriageway') return { width: w, open: false, median, adjacent: w === 0 };
    if (!OUTSIDE_KINDS.includes(s.kind)) break;
    if (s.kind === 'median') median = true;
    w += s.width;
  }
  const atEnd = side === 'lo' ? !cs.strips.slice(0, stripIndex).some((s) => s.kind === 'carriageway') : !cs.strips.slice(stripIndex + 1).some((s) => s.kind === 'carriageway');
  return { width: w, open: atEnd, median, adjacent: false };
}

/**
 * Yolun kenar şeritleri (iç ve dış). Her öğe: {carriageway, side:'lo'|'hi', kerb, w, inner:{y0,y1}, outer:{y0,y1},
 * outside, assumed, median}.
 * @param {object} layout  layoutRoad çıktısı
 * @param {{outside?:number|{lo?:number,hi?:number,A?:number,B?:number}|object[], medianEdges?:boolean}} [o]
 *   outside: engelsiz dış genişlik. Sayı: bütün kenarlar; {A, B}: yolun dış kenarları (A: ilk taşıt yolunun alt,
 *   B: son taşıt yolunun üst kenarı); dizi: taşıt yolu sırasına göre {lo, hi}.
 */
export function edgeStrips(layout, { outside, medianEdges = true, rule = REI_RULE } = {}) {
  const cs = layout.cs;
  const out = [];
  const nCw = cs.carriageways.length;
  cs.carriageways.forEach((si, ci) => {
    const s = cs.strips[si];
    for (const side of ['lo', 'hi']) {
      const ow = outsideWidth(cs, si, side);
      if (ow.adjacent) continue; // bitişik taşıt yolları: kenar yok
      if (ow.median && !medianEdges) continue;
      const roadSide = side === 'lo' && ci === 0 ? 'A' : side === 'hi' && ci === nCw - 1 ? 'B' : null;
      let given;
      if (fin(outside)) given = outside;
      else if (Array.isArray(outside)) given = outside[ci]?.[side];
      else if (outside && typeof outside === 'object') given = roadSide ? outside[roadSide] : outside[side];
      if (given != null && !(fin(given) && given >= 0)) fail(N_('Dış şerit genişliği negatif olamaz'));
      // en kesitin ucunda dış şeritler tanımlıysa bile ötesi bilinmez; yalnız hiç şerit yoksa sınırsız kabul edilir
      const assumed = given == null && ow.open && ow.width === 0;
      const oWidth = given != null ? given : assumed ? null : ow.width;
      if (oWidth === 0) continue; // dışarıda engelsiz şerit yok: REI tanımsız
      const w = reiStripWidth(s.width, oWidth, rule);
      const kerb = side === 'lo' ? s.y0 : s.y1;
      const inner = side === 'lo' ? { y0: kerb, y1: kerb + w } : { y0: kerb - w, y1: kerb };
      const outer = side === 'lo' ? { y0: kerb - w, y1: kerb } : { y0: kerb, y1: kerb + w };
      out.push({ carriageway: ci, strip: si, side, roadSide, kerb, w, inner, outer, outside: oWidth, assumed, median: ow.median });
    }
  });
  return out;
}

/** Değerler dizisinin ortalaması */
const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;

/**
 * Kenar şeritleri için REI. evalPoint(p) → yatay aydınlık düzeyi [lx]; p = {x, y, z: 0}.
 * @returns {{edges:object[], REI:number|null}}
 */
export function reiFromEdges(edges, field, evalPoint, rule = REI_RULE) {
  const { xs, N, D } = longitudinalPoints(field.x0, field.x1);
  const res = edges.map((e) => {
    const ti = stripTransverse(e.inner.y0, e.inner.y1, rule), to = stripTransverse(e.outer.y0, e.outer.y1, rule);
    const Ein = [], Eout = [];
    for (const x of xs) {
      for (const y of ti.ys) Ein.push(evalPoint({ x, y, z: 0 }));
      for (const y of to.ys) Eout.push(evalPoint({ x, y, z: 0 }));
    }
    const Ei = mean(Ein), Eo = mean(Eout);
    const REI = Ei > 0 ? Eo / Ei : null;
    return { ...e, N, D, n: ti.n, Ein: Ei, Eout: Eo, REI };
  });
  const vals = res.map((e) => e.REI).filter((v) => v != null);
  return { edges: res, REI: vals.length ? Math.min(...vals) : null };
}

/**
 * Yolun REI hesabı.
 * @param {object} road  road-model modeli ya da layoutRoad çıktısı
 * @param {Map|object[]|object} types  armatür tipleri
 * @param {{MF?:number, typeId?:string, outside?:any, medianEdges?:boolean, edition?:string, visible?:Function,
 *   evalPoint?:Function}} [opts]  evalPoint verilirse aydınlık düzeyi onunla hesaplanır (test / dış motor)
 * @returns {object}  {schema, edition, standard, MF, edges:[…], carriageways:[{carriageway, REI}], REI, warnings}
 */
export function computeREI(road, types, opts = {}) {
  const MF = opts.MF ?? 1;
  if (!fin(MF) || MF <= 0 || MF > 1) fail(N_('Bakım katsayısı 0 ile 1 arasında olmalı'));
  const layout = road?.luminaires ? road : layoutRoad(road);
  const edition = opts.edition ?? layout.road.edition ?? '2015';
  if (!EDITIONS.includes(edition)) fail(N_('Bilinmeyen standart baskısı: {v}'), { v: String(edition) });
  const warnings = [...(layout.warnings || [])];
  const edges = edgeStrips(layout, { outside: opts.outside, medianEdges: opts.medianEdges ?? true });
  if (!edges.length) fail(N_('REI hesaplanacak kenar yok (taşıt yolunun dışında engelsiz şerit tanımlı değil)'));
  let evalPoint = opts.evalPoint;
  if (!evalPoint) {
    // REI için armatürler dış şeridin ötesini de kapsamalı: çoğaltma road-model'in 5·H kuralıyla yeterli
    const scene = prepareRoadScene(layout, types, { MF, typeId: opts.typeId });
    const visible = opts.visible ?? null;
    evalPoint = (p) => illuminanceAt(scene, p, 'Eh', { visible });
  }
  const r = reiFromEdges(edges, layout.field, evalPoint);
  const cws = [...new Set(r.edges.map((e) => e.carriageway))].map((ci) => {
    const v = r.edges.filter((e) => e.carriageway === ci && e.REI != null).map((e) => e.REI);
    return { carriageway: ci, REI: v.length ? Math.min(...v) : null };
  });
  if (r.edges.some((e) => e.assumed)) warnings.push(msg(N_('Kenarın dışında en kesitte şerit tanımlı değil: dış alan engelsiz kabul edildi (doğrulanmalı)')));
  if (r.edges.some((e) => e.REI == null)) warnings.push(msg(N_('İç şeritte aydınlık düzeyi sıfır: REI hesaplanamadı')));
  if (r.edges.some((e) => e.median)) warnings.push(msg(N_('Refüje bakan kenarlar da değerlendirildi; baskının kuralı doğrulanmalı')));
  warnings.push(msg(N_('REI şerit genişliği ve nokta kuralı (5 m, W/2, engelsiz dış genişlik) doğrulanmalı')));
  if (edition === 'prEN2026') warnings.push(msg(N_('prEN 13201-3:2026 henüz taslaktır: REI kuralları 2015 baskısıyla aynı alındı (doğrulanmalı)')));
  return {
    schema: REI_SCHEMA,
    edition,
    standard: edition === '2015' ? 'EN 13201-3:2015' : 'prEN 13201-3:2026',
    MF,
    edges: r.edges,
    carriageways: cws,
    REI: r.REI,
    warnings,
  };
}

/** road-rules (classes.js checkClass) ölçüt anahtarı: {REI}. carriageway verilirse yalnız o taşıt yolu. */
export function reiClassValues(res, carriageway = null) {
  if (carriageway == null) return { REI: res.REI };
  const c = res.carriageways.find((x) => x.carriageway === carriageway);
  if (!c) fail(N_('Hesaplanacak taşıt yolu yok'));
  return { REI: c.REI };
}
