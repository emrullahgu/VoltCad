// Tehlikeli bölge geometrisi ve çizim denetimi (Dalga 3B, atex) — saf mantık, DOM yok.
//   sourceLoops     salım kaynağı (nokta / çizgi / alan) + yayılım mesafesi → bölge halkaları (yaylı; src/region.js gösterimi)
//                   nokta: daire · çizgi: parça kapsüllerinin birleşimi (region.js unionAll) · alan: offset2d ile dışa öteleme
//   zoneEntities    EX-BOLGE-n katmanlarında kapalı LWPOLYLINE sınır + kendi desenlerimizle HATCH (data/atex/patterns.json)
//   zonesFromEntities  çizimden bölgeler: EX-BOLGE-(0|1|2|20|21|22) katmanındaki kapalı sınırlar (DXF'ten de okunur)
//   auditDrawing    bölge içindeki ekipman (INSERT) → gerekli EPL / grup / sıcaklık denetimi + Ex ekipman listesi satırları
// Çekirdek kurallar: src/atex.js · Belge: docs/features/atex.md
import { worldVerts } from './geometry.js';
import { ocsMatrix, ocsApply, insXY } from './ocs.js';
import { offsetPline } from './offset2d.js';
import { unionAll, regionWinding, loopArea } from './region.js';
import { parsePat, hatchFields } from './hatchpat.js';
import { bulgePts } from './geometry.js';
import { getAttr } from './electrical.js';
import { t, tOut, numLocale, getOutLang } from './i18n.js';
import PATTERN_DATA from '../data/atex/patterns.json' with { type: 'json' };
import {
  ZONES, ZONE_KEYS, zoneLabelOut, zoneKey, combineRequirement, checkEquipment, normalizeEx, parseExMarking, normalizeSubstance, sortedZones,
  requirementText, exSummary, partText,
} from './atex.js';

export const ZONE_LAYER_PREFIX = 'EX-BOLGE-';
export const ZONE_LAYER_RE = /^EX-BOLGE-(0|1|2|20|21|22)$/i;
export const SOURCE_LAYER = PATTERN_DATA.source?.layer || 'EX-KAYNAK';
export const SOURCE_COLOR = PATTERN_DATA.source?.color || '#ff00ff';
export const zoneLayer = (z) => `${ZONE_LAYER_PREFIX}${zoneKey(z)}`;
export const zoneColor = (z) => PATTERN_DATA.zones?.[zoneKey(z)]?.color || '#ffffff';
/** Öznitelikte Ex işareti aranan etiketler (ilk dolu olan) */
export const EX_ATTR_TAGS = ['EX', 'EX_ISARET', 'EXISARET', 'EX-ISARET', 'EXMARK', 'ATEX'];
/** Ekipman etiketi aranan öznitelikler */
export const TAG_ATTRS = ['DT', 'ETIKET', 'TAG', 'REFDES', 'KOD', 'AD', 'NO'];

// ---------------------------------------------------------------- desenler

const PARSED = parsePat(PATTERN_DATA.pat || '');
export const PATTERN_ERRORS = PARSED.errors;
/** Desen adı → desen (src/hatchpat.js parsePat biçimi) */
export const ZONE_PATTERNS = new Map(PARSED.patterns.map((p) => [p.name, p]));
export const PATTERN_BASE = +PATTERN_DATA.base > 0 ? +PATTERN_DATA.base : 6;
export const zonePattern = (z) => ZONE_PATTERNS.get(PATTERN_DATA.zones?.[zoneKey(z)]?.pattern) || null;
export const PATTERN_INFO = PATTERN_DATA;

// ---------------------------------------------------------------- halka yardımcıları

/** Daire halkası (iki yarım daire, CCW) */
export function circleLoop(cx, cy, r) { return [{ x: cx + r, y: cy, b: 1 }, { x: cx - r, y: cy, b: 1 }]; }
/** Doğru parçası etrafında r yarıçaplı kapsül (CCW; uçlar yarım daire) */
export function capsuleLoop(p, q, r) {
  const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy);
  if (!(L > 0)) return circleLoop(p[0], p[1], r);
  const nx = -dy / L * r, ny = dx / L * r;
  return [{ x: p[0] - nx, y: p[1] - ny, b: 0 }, { x: q[0] - nx, y: q[1] - ny, b: 1 }, { x: q[0] + nx, y: q[1] + ny, b: 0 }, { x: p[0] + nx, y: p[1] + ny, b: 1 }];
}
const ptsToVerts = (pts) => pts.map((p) => ({ x: +p[0], y: +p[1], b: Number.isFinite(+p[2]) ? +p[2] : 0 }));
/** Yaylı köşe dizisini düz noktalara açar ([[x,y]]) */
function flatten(pts, closed) {
  const v = ptsToVerts(pts).map((p) => ({ x: p.x, y: p.y, bulge: p.b }));
  const f = bulgePts(v, closed);
  const out = [];
  for (let i = 0; i < f.length; i += 2) out.push([f[i], f[i + 1]]);
  return out;
}
const reverseLoop = (lp) => {
  const n = lp.length;
  return lp.map((_, i) => { const a = lp[(n - 1 - i) % n], prev = lp[(2 * n - 2 - i) % n]; return { x: a.x, y: a.y, b: -(prev.b || 0) }; });
};
const ccw = (lp) => (loopArea(lp) < 0 ? reverseLoop(lp) : lp);

/**
 * Salım kaynağının r [çizim birimi] yayılımlı bölge halkaları.
 * @param {{kind: 'point'|'line'|'area', pts: [x, y, bulge?][]}} src
 * @returns {{loops: {x, y, b}[][], warnings: string[]}} dış halkalar CCW, delikler CW
 */
export function sourceLoops(src, r) {
  const warnings = [];
  const pts = Array.isArray(src?.pts) ? src.pts.filter((p) => Array.isArray(p) && Number.isFinite(+p[0]) && Number.isFinite(+p[1])) : [];
  r = +r;
  if (!Number.isFinite(r) || r < 0) return { loops: [], warnings: [t('yayılım mesafesi geçersiz')] };
  const kind = src?.kind || 'point';
  if (kind === 'point') {
    if (!pts.length) return { loops: [], warnings: [t('kaynak noktası yok')] };
    if (!(r > 0)) return { loops: [], warnings: [t('nokta kaynakta yayılım mesafesi 0')] };
    return { loops: [circleLoop(+pts[0][0], +pts[0][1], r)], warnings };
  }
  if (kind === 'line') {
    if (pts.length < 2) return { loops: [], warnings: [t('çizgi kaynakta en az iki nokta gerekli')] };
    if (!(r > 0)) return { loops: [], warnings: [t('çizgi kaynakta yayılım mesafesi 0')] };
    const f = flatten(pts, false);
    const caps = [];
    for (let i = 0; i + 1 < f.length; i++) caps.push([capsuleLoop(f[i], f[i + 1], r)]);
    let loops = [];
    try { loops = caps.length === 1 ? [ccw(caps[0][0])] : unionAll(caps); } catch (err) { warnings.push(t('birleşim hatası: {msg}', { msg: err.message })); loops = caps.map((c) => c[0]); }
    return { loops, warnings };
  }
  // alan
  if (pts.length < 3 && !(pts.length === 2 && pts.some((p) => +p[2]))) return { loops: [], warnings: [t('alan kaynakta en az üç köşe gerekli')] }; // iki yaydan daire: iki köşe
  const ring = ccw(ptsToVerts(pts));
  if (!(r > 0)) return { loops: [ring], warnings };
  let loops = [];
  try {
    // CCW kapalı polyline'da d > 0 içe; dışa öteleme için d = −r; köşeler yay (gapType 1): gerçek uzaklık bölgesi
    const res = offsetPline({ v: ring, closed: true }, -r, { gapType: 1 }).filter((x) => x.closed);
    if (res.length) {
      const best = res.map((x) => ccw(x.v.map((p) => ({ x: p.x, y: p.y, b: p.b || 0 })))).sort((a, b) => Math.abs(loopArea(b)) - Math.abs(loopArea(a)))[0];
      if (Math.abs(loopArea(best)) >= Math.abs(loopArea(ring))) loops = [best];
    }
  } catch (err) { warnings.push(t('öteleme hatası: {msg}', { msg: err.message })); }
  if (!loops.length) {
    // yedek: alan ∪ kenar kapsülleri (Minkowski toplamı ile aynı bölge)
    const f = flatten(pts, true);
    const caps = f.map((p, i) => [capsuleLoop(p, f[(i + 1) % f.length], r)]);
    try { loops = unionAll([[ring], ...caps]); } catch (err) { warnings.push(t('birleşim hatası: {msg}', { msg: err.message })); loops = [ring]; }
  }
  return { loops, warnings };
}

/** Halka(lar) sarım sayısı ≠ 0 → içeride */
export function insideLoops(loops, x, y) {
  try { return regionWinding(loops, x, y) !== 0; } catch { return false; }
}
function loopsBox(loops) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const lp of loops) {
    const f = bulgePts(lp.map((p) => ({ x: p.x, y: p.y, bulge: p.b || 0 })), true);
    for (let i = 0; i < f.length; i += 2) { if (f[i] < x0) x0 = f[i]; if (f[i] > x1) x1 = f[i]; if (f[i + 1] < y0) y0 = f[i + 1]; if (f[i + 1] > y1) y1 = f[i + 1]; }
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

// ---------------------------------------------------------------- çizim nesneleri

/** Bölge etiketi verisi (e._exz) — DXF'te VOLTCAD XDATA "exzone" (JSON) */
export function zoneTag(src, zone, role, extra = {}) {
  const sub = normalizeSubstance(src?.substance) || {};
  const t = { s: src?.id || null, z: zoneKey(zone), role };
  if (sub.group) t.g = sub.group;
  if (sub.ait_C != null) t.a = sub.ait_C;
  if (sub.tclass) t.tc = sub.tclass;
  if (sub.tcl_C != null) t.c = sub.tcl_C;
  if (sub.t5_C != null) t.t5 = sub.t5_C;
  if (sub.layer_mm != null) t.l = sub.layer_mm;
  if (sub.h2) t.h2 = 1;
  return { ...t, ...extra };
}
/** e._exz dizgi/nesne → nesne (bozuksa null) */
export function readZoneTag(v) {
  let o = v;
  if (typeof v === 'string') { try { o = JSON.parse(v); } catch { return null; } }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  const z = zoneKey(o.z);
  const role = ['b', 'h', 't', 'm'].includes(o.role) ? o.role : 'b';
  if (!z && role !== 'm' && role !== 't') return null;
  const out = { s: o.s != null ? String(o.s).slice(0, 40) : null, z, role };
  for (const k of ['g', 'tc']) if (o[k] != null) out[k] = String(o[k]).slice(0, 8);
  for (const k of ['a', 'c', 't5', 'l']) if (Number.isFinite(+o[k])) out[k] = +o[k];
  if (o.h2) out.h2 = 1;
  if (o.hole) out.hole = 1;
  return out;
}
export const tagSubstance = (t) => normalizeSubstance({ group: t?.g, ait_C: t?.a, tclass: t?.tc, tcl_C: t?.c, t5_C: t?.t5, layer_mm: t?.l, h2: !!t?.h2 }) || {};

const lw = (layer, loop, tag, extra = {}) => ({
  type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, constantWidth: 0, elevation: 0,
  vertices: loop.map((p) => ({ x: p.x, y: p.y, bulge: Math.abs(p.b || 0) < 1e-14 ? 0 : p.b })), _exz: tag, ...extra,
});
const pathOf = (loop) => ({ boundaryPathTypeFlag: 3, hasBulge: loop.some((p) => p.b), isClosed: true, numberOfVertices: loop.length, vertices: loop.map((p) => ({ x: p.x, y: p.y, bulge: p.b || 0 })) });

/** Kaynağın çapa noktası (etiket konumu) */
export function sourceAnchor(src) {
  const pts = src?.pts || [];
  if (!pts.length) return null;
  if (src.kind === 'point') return [+pts[0][0], +pts[0][1]];
  const n = pts.length;
  return [pts.reduce((a, p) => a + +p[0], 0) / n, pts.reduce((a, p) => a + +p[1], 0) / n];
}

const fmtTr = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+(+v).toFixed(d)).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));

/**
 * Kaynağın çizim nesneleri: her bölge için EX-BOLGE-n katmanında kapalı sınır (LWPOLYLINE) + tarama (HATCH, kendi deseni,
 * içteki daha ağır bölgeler ada olarak boş kalır) ve EX-KAYNAK katmanında kaynak işareti + MTEXT etiketi.
 * @param {object} src normalize edilmiş kaynak (src/atex.js newSource)
 * @param {{toM: number, spacing_m?: number, textH_m?: number, label?: boolean}} o toM: çizim birimi → metre
 * @returns {{ents: object[], zones: {zone, loops}[], warnings: string[]}}
 */
export function zoneEntities(src, o = {}) {
  const toM = +o.toM > 0 ? +o.toM : 1;
  const spacing = (+o.spacing_m > 0 ? +o.spacing_m : 0.25) / toM;
  const ents = [], warnings = [], built = [];
  for (const z of sortedZones(src)) {
    const { loops, warnings: w } = sourceLoops(src, (+z.r_m || 0) / toM);
    warnings.push(...w.map((x) => `${ZONES[z.zone].label}: ${x}`));
    if (!loops.length) continue;
    built.push({ zone: z.zone, loops, r_m: z.r_m, est: z.est || null });
  }
  for (const b of built) {
    const layer = zoneLayer(b.zone);
    for (const lp of b.loops) ents.push(lw(layer, lp, zoneTag(src, b.zone, 'b', loopArea(lp) < 0 ? { hole: 1 } : {})));
    // ada: aynı atmosferde bir sonraki daha ağır (içteki) bölgenin halkaları (dış + delik). Tarama tek-çift kuralıyla dolar;
    // tüm ağır bölgeler eklenirse 3 iç içe bölgede en içteki (ör. Bölge 0) yeniden taranırdı.
    const heavier = built.filter((x) => x !== b && ZONES[x.zone].atm === ZONES[b.zone].atm && ZONE_KEYS.indexOf(x.zone) < ZONE_KEYS.indexOf(b.zone));
    const next = heavier.sort((x, y) => ZONE_KEYS.indexOf(y.zone) - ZONE_KEYS.indexOf(x.zone))[0];
    const inner = next ? next.loops : [];
    const pat = zonePattern(b.zone);
    if (pat) {
      const f = hatchFields({ paths: [...b.loops, ...inner].map(pathOf), kind: 'pattern', pattern: pat, scale: spacing / PATTERN_BASE, angle: 0, custom: true, style: 0 });
      ents.push({ ...f, layer, colorIndex: 256, _exz: zoneTag(src, b.zone, 'h') });
    }
  }
  const a = sourceAnchor(src);
  if (a) {
    const mk = 0.08 / toM;
    if (src.kind === 'point') ents.push({ type: 'CIRCLE', layer: SOURCE_LAYER, colorIndex: 256, center: { x: a[0], y: a[1], z: 0 }, radius: mk, _exz: { s: src.id, z: null, role: 'm' } });
    else ents.push({ ...lw(SOURCE_LAYER, ptsToVerts(src.pts), { s: src.id, z: null, role: 'm' }), flag: src.kind === 'area' ? 1 : 0 });
    if (o.label !== false && built.length) {
      const sub = normalizeSubstance(src.substance) || {};
      const th = (+o.textH_m > 0 ? +o.textH_m : 0.15) / toM;
      const lines = [`${src.id}${src.name ? ' ' + src.name : ''}`,
        built.map((b) => `${zoneLabelOut(b.zone)} r=${fmtTr(b.r_m)} m${b.est && !b.est.verified ? ' ' + tOut('(tahmin, doğrulanmalı)') : ''}`).join(', '),
        [sub.name, sub.group, sub.ait_C != null ? `${fmtTr(sub.ait_C, 0)} °C` : sub.tclass, sub.tcl_C != null ? `TCL ${fmtTr(sub.tcl_C, 0)} °C` : null].filter(Boolean).join(' · ')].filter(Boolean);
      ents.push({ type: 'MTEXT', layer: SOURCE_LAYER, colorIndex: 256, insertionPoint: { x: a[0] + mk * 1.5, y: a[1] + mk * 1.5, z: 0 }, textHeight: th, rectWidth: 0, attachmentPoint: 7, rotation: 0, lineSpacing: 1, text: lines.join('\\P'), _exz: { s: src.id, z: null, role: 't' } });
    }
  }
  return { ents, zones: built, warnings };
}

// ---------------------------------------------------------------- çizimden bölgeler

const isClosedPoly = (e) => (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') && (e.flag & 1) && (e.vertices || []).length >= 2 && ((e.vertices.length >= 3) || e.vertices.some((v) => v.bulge));
function entityLoop(e) {
  if (e.type === 'CIRCLE' && e.radius > 0 && e.center) {
    return circleLoop(...ocsApply(ocsMatrix(e), [e.center.x, e.center.y]), e.radius); // eğik düzlemde de tam daire (güvenli taraf)
  }
  if (isClosedPoly(e)) {
    return worldVerts(e, e.vertices.filter((v) => !(v.flag & 16)));
  }
  return null;
}

/**
 * Çizimden bölgeler. entities: [{e, id, sheet}] (src/netgraph.js sheetEntities biçimi).
 * EX-BOLGE-n katmanındaki kapalı polyline / daire bir bölgedir (bölge türü katman adından; katman yoksa e._exz.z).
 * Aynı kaynağın aynı bölgesine ait halkalar (delikler dahil) tek bölgede toplanır. Madde verisi: projedeki kaynak (e._exz.s) >
 * nesnedeki etiket (e._exz) > proje varsayılanı (state.defaults.substance).
 * @returns {{zone, loops, box, sid, substance, sheet, refs: {sheet, id, uid}[], layer, fromSource: boolean}[]}
 */
export function zonesFromEntities(entities, state = null) {
  const groups = new Map(), out = [];
  const srcById = new Map((state?.sources || []).map((s) => [s.id, s]));
  const defSub = normalizeSubstance(state?.defaults?.substance) || {};
  for (const it of entities || []) {
    const e = it?.e;
    if (!e || (e.type !== 'LWPOLYLINE' && e.type !== 'POLYLINE2D' && e.type !== 'CIRCLE')) continue;
    const tag = readZoneTag(e._exz);
    if (tag && tag.role !== 'b') continue;
    const m = ZONE_LAYER_RE.exec(String(e.layer || ''));
    const zone = m ? m[1] : tag?.z;
    if (!zoneKey(zone) || (!m && !tag)) continue;
    const loop = entityLoop(e);
    if (!loop) continue;
    const sheet = it.sheet ?? 'Model';
    const ref = { sheet, id: it.id ?? null, uid: e.uid ?? null };
    const src = tag?.s ? srcById.get(tag.s) : null;
    const substance = (src && normalizeSubstance(src.substance)) || (tag && (tag.g || tag.a != null || tag.c != null || tag.tc) ? tagSubstance(tag) : null) || defSub;
    if (tag?.s) {
      const k = `${sheet}|${tag.s}|${zoneKey(zone)}`;
      let g = groups.get(k);
      if (!g) { g = { zone: zoneKey(zone), loops: [], sid: tag.s, substance, sheet, refs: [], layer: e.layer, fromSource: !!src }; groups.set(k, g); out.push(g); }
      g.loops.push(loop); g.refs.push(ref);
    } else out.push({ zone: zoneKey(zone), loops: [loop], sid: null, substance, sheet, refs: [ref], layer: e.layer, fromSource: false, _area: loopArea(loop) });
  }
  // etiketsiz halkalar: ters yönlü ve başka bir etiketsiz halkanın içindeki halka (aynı pafta / bölge) o bölgenin deliği (ya da
  // delikteki adası) sayılır — yoksa tek başına CW delik halkası sarım −1 ile "bölge içi" görünürdü
  const loose = out.filter((z) => z._area != null);
  const merged = new Set();
  const byAbs = [...loose].sort((a, b) => Math.abs(a._area) - Math.abs(b._area));
  const parent = new Map();
  for (const z of byAbs) {
    const a = Math.abs(z._area), p0 = z.loops[0][0];
    const host = byAbs.find((h) => h !== z && h.sheet === z.sheet && h.zone === z.zone && Math.abs(h._area) > a && Math.sign(h._area) === -Math.sign(z._area) && insideLoops([h.loops[0]], p0.x, p0.y));
    if (host) parent.set(z, host);
  }
  const root = (z) => { while (parent.has(z)) z = parent.get(z); return z; };
  for (const z of loose) {
    const r = root(z);
    if (r !== z) { r.loops.push(...z.loops); r.refs.push(...z.refs); merged.add(z); }
  }
  const res = out.filter((z) => !merged.has(z));
  for (const z of res) { delete z._area; z.box = loopsBox(z.loops); }
  return res;
}

/** Noktayı içeren bölgeler (aynı pafta) */
export function pointZones(zones, x, y, sheet = 'Model') {
  return (zones || []).filter((z) => (z.sheet ?? 'Model') === sheet && z.box && x >= z.box[0] && x <= z.box[2] && y >= z.box[1] && y <= z.box[3] && insideLoops(z.loops, x, y));
}

// ---------------------------------------------------------------- ekipman

/** Bölge denetimine giren ekipman mı: katalog bağlantısı, Ex işareti / özniteliği ya da VoltCAD sembolü (VC_*) / cihaz işlevi */
export function isEquipment(e) {
  if (e?.type !== 'INSERT') return false;
  if (/^EX-/i.test(String(e.layer || ''))) return false;
  if (e.catalogId || e.exMark || e._fnKind || e._dtClass) return true;
  if (/^VC_/i.test(String(e.name || ''))) return true;
  return EX_ATTR_TAGS.some((t) => getAttr(e, t));
}

/**
 * Ekipmanın Ex verisi. Öncelik: nesneye atanmış işaret (e.exMark, EXISARET) > blok özniteliği (EX, EX_ISARET…) > katalog (rec.ex).
 * @returns {{ex: object|null, from: 'nesne'|'öznitelik'|'katalog'|null, rec: object|null, parse: object|null}}
 */
export function exOf(e, lookup = null) {
  let rec = null;
  if (e?.catalogId && typeof lookup === 'function') { try { rec = lookup(e.catalogId) || null; } catch { rec = null; } }
  if (typeof e?.exMark === 'string' && e.exMark.trim()) {
    const parse = parseExMarking(e.exMark);
    return { ex: normalizeEx({ marking: e.exMark, gas: parse.gas, dust: parse.dust, ta: parse.ta, cert: parse.cert }), from: 'nesne', rec, parse };
  }
  for (const t of EX_ATTR_TAGS) {
    const v = getAttr(e, t);
    if (v && String(v).trim()) {
      const parse = parseExMarking(v);
      return { ex: normalizeEx({ marking: v, gas: parse.gas, dust: parse.dust, ta: parse.ta, cert: parse.cert }), from: 'öznitelik', rec, parse };
    }
  }
  if (rec?.ex) return { ex: normalizeEx(rec.ex), from: 'katalog', rec, parse: null };
  return { ex: null, from: null, rec, parse: null };
}

export function equipmentTag(e) {
  for (const t of TAG_ATTRS) { const v = getAttr(e, t); if (v && String(v).trim()) return String(v).trim(); }
  return e?._dt || '';
}

/**
 * Çizim denetimi: bölgeler + bölge içindeki ekipman satırları.
 * @param {{entities: {e, id, sheet}[], state?: object, lookup?: (id) => object, ambient?: {min, max}}} i
 * @returns {{zones: object[], rows: object[], zoneNotes: object[]}}
 */
export function auditDrawing({ entities = [], state = null, lookup = null, ambient = null } = {}) {
  const zones = zonesFromEntities(entities, state);
  const rows = [];
  if (!zones.length) return { zones, rows, zoneNotes: [] };
  const amb = ambient || state?.ambient || null;
  for (const it of entities) {
    const e = it?.e;
    if (!isEquipment(e)) continue;
    const p = e.insertionPoint;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const sheet = it.sheet ?? 'Model';
    const zs = pointZones(zones, ...insXY(e), sheet);
    if (!zs.length) continue;
    const req = combineRequirement(zs.map((z) => ({ zone: z.zone, substance: z.substance })));
    const x = exOf(e, lookup);
    const res = checkEquipment(x.ex, req, { ambient: amb });
    const codes = [...new Set(res.issues.map((q) => q.code))];
    const hasErr = res.issues.some((q) => q.severity === 'error');
    rows.push({
      tag: equipmentTag(e) || e.name, block: e.name || '', desc: x.rec?.description || getAttr(e, 'TANIM') || getAttr(e, 'ACIKLAMA') || '',
      zones: [...new Set(zs.map((z) => zoneLabelOut(z.zone)))].join(', '), zoneKeys: [...new Set(zs.map((z) => z.zone))],
      sources: [...new Set(zs.map((z) => z.sid).filter(Boolean))],
      req: requirementText(req), marking: x.ex?.marking || exSummary(x.ex) || '', cert: x.ex?.cert || '',
      source: x.from ? `${x.from}${x.from === 'katalog' && e.catalogId ? ` (${e.catalogId})` : ''}` : '—',
      result: !x.ex ? tOut('Ex verisi yok') : hasErr ? tOut('UYGUN DEĞİL') : res.issues.some((q) => q.code === 'EX.MADDE') ? tOut('Kontrol edilemedi: madde verisi eksik') : res.issues.some((q) => q.key === 'celiski') ? tOut('Kontrol edilemedi: Ex işareti çelişkili') : res.issues.some((q) => q.key === 'grup') ? tOut('Kontrol edilemedi: ekipmanın gaz alt grubu belirsiz') : res.issues.some((q) => q.key === 'thick') ? tOut('Kontrol edilemedi: toz tabakası 5 mm üstünde') : res.issues.some((q) => q.key === 'ta') ? tOut('Kontrol edilemedi: proje ortam sıcaklığı girilmedi') : res.issues.length ? tOut('Uygun (uyarılı)') : res.taAssumed ? tOut('Uygun (girilmeyen ortam sıcaklığı için −20 … +40 °C kabulüyle)') : tOut('Uygun'),
      // status: 'ok' tam denetlendi ve uygun; 'partial' bir koşul denetlenemedi (madde verisi eksik, kalın toz tabakası, çelişkili işaret);
      // 'fail' uygun değil ya da Ex verisi yok. Liste toplamı "uygun değil / denetlenemedi" ok dışındakileri sayar.
      status: !res.ok ? 'fail' : res.issues.some((q) => q.severity === 'unchecked') ? 'partial' : 'ok',
      ok: res.ok, taAssumed: !!res.taAssumed, codes: codes.join(' '), issues: res.issues, checks: res.checks, reqObj: req, ex: x.ex,
      gasText: partText(x.ex?.gas), dustText: partText(x.ex?.dust, true),
      ref: { sheet, id: it.id ?? null, uid: e.uid ?? null },
    });
  }
  // madde verisi olmayan bölgeler (içinde ekipman olmasa da bildirilir)
  const zoneNotes = [];
  for (const z of zones) {
    const req = combineRequirement([{ zone: z.zone, substance: z.substance }]);
    const r = req.gas || req.dust;
    if (r?.missing?.length) zoneNotes.push({ zone: z.zone, sid: z.sid, refs: z.refs, missing: r.missing, sheet: z.sheet });
  }
  // sıra: uygun değil → kısmen denetlendi → uygun; aynı durumda etikete göre
  const RANK = { fail: 0, partial: 1, ok: 2 };
  rows.sort((a, b) => (RANK[a.status] - RANK[b.status]) || String(a.tag).localeCompare(String(b.tag), 'tr'));
  return { zones, rows, zoneNotes };
}
