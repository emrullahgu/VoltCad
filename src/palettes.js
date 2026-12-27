// Araç paletleri ve klavye kısayolları — saf mantık (DOM yok; tarayıcı ve node:test ortak).
//
// Palet deposu (localStorage 'voltcad.palettes'):
//   { format: 'voltcad-palettes', version: 1, active: <paletId>, palettes: [{ id, name, items: [Öğe] }] }
// Öğe türleri:
//   macro  { macro }                                   komut dizisi (komut / LISP / betik satırları, CUI makrosu)
//   symbol { symbol }                                  VoltCAD sembolü (symbol:AD)
//   block  { block: BlokYükü, scale, rotation, layer } çizimden alınmış blok tanımı (JSON) — başka çizimlere eklenebilir
//   preset { layer, color, layerColor }                geçerli katman / renk ön ayarı
// Kısayollar (localStorage 'voltcad.shortcuts'): [{ combo: 'Ctrl+Shift+X', label, macro | itemId }]
import { expandMacro, plainParen, VALUE_PAREN } from './diesel.js';
import { commentEnd } from './lisp.js';
import { UNIT_METERS } from './units.js';
import { SYMBOLS, DYNAMIC_SYMBOLS } from './symbols.js';
import { mul, translate, rotate, scale, apply, tess, newTessPass, primsBBox, flatInsert } from './geometry.js';
import { LINYE_LAYER } from './electrical.js';
import { CAD_SANS } from './fontstack.js';
import { t, N_ } from './i18n.js';
import { SHORTCUTS as DOCK_SHORTCUTS } from './ui/dock/model.js';

export const PALETTE_FORMAT = 'voltcad-palettes';
export const PALETTE_VERSION = 1;
export const STORAGE_KEYS = { palettes: 'voltcad.palettes', shortcuts: 'voltcad.shortcuts' };
export const LIMITS = { palettes: 50, items: 300, label: 60, name: 60, macro: 20000, blockJson: 1_000_000, deps: 200, shortcuts: 200 };
export const ITEM_KINDS = { macro: t('Komut / makro'), symbol: t('Sembol'), block: t('Blok'), preset: t('Katman / renk'), hatch: t('Tarama') };

/** Sembol kategorisi katmanlarının renkleri (editor.js sembol aracıyla aynı uygulama kabulü) + linye katmanı (main.js) */
export const LAYER_COLORS = { 'E-PRIZ': '#ff7f00', 'E-AYDINLATMA': '#ffff00', 'E-PANO': '#ff00ff', 'E-ZAYIF-AKIM': '#00ffff', 'E-TEK-HAT': '#ffffff', 'E-TOPRAKLAMA': '#00ff00', [LINYE_LAYER]: '#ff5050' };

// ---------------------------------------------------------------- yardımcılar
let seq = 0;
/** Benzersiz kimlik (palet / öğe) */
export function newId(prefix = 'i') {
  seq = (seq + 1) % 1679616;
  return `${prefix}${Date.now().toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}
const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const str = (v, max) => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'number' ? String(v) : '').replace(CTRL_RE, '').slice(0, max);
const oneLine = (v, max) => str(v, max * 2).replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const num = (v, def) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v.replace(',', '.')) ? +v.replace(',', '.') : def);
/** AutoCAD katman adında kullanılamayan karakterler (uygulamanın ad diyaloğuyla aynı küme) */
export const BAD_NAME_RE = /[<>\\/":;?*|=,`]/;
export function layerNameOk(n) { return typeof n === 'string' && n.trim() === n && n.length > 0 && n.length <= 255 && !BAD_NAME_RE.test(n) && !CTRL_RE.test(n); }
const hexColor = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null);
/** ACI renk numarası: 0 = ByBlock, 1–255, 256 = ByLayer */
const aci = (v, def = 256) => { const n = num(v, def); return Number.isInteger(n) && n >= 0 && n <= 256 ? n : def; };

/** "Ad", "Ad (2)", "Ad (3)" … ilk boş olanı */
export function uniqueName(name, taken) {
  const set = taken instanceof Set ? taken : new Set(taken);
  if (!set.has(name)) return name;
  const base = name.replace(/ \(\d+\)$/, '');
  for (let k = 2; ; k++) { const n = `${base} (${k})`; if (!set.has(n)) return n; }
}
/** Dizide öğeyi delta kadar kaydırır (yeni dizi döner; sınırda değişmez) */
export function moveInArray(arr, i, delta) {
  const j = i + delta;
  if (i < 0 || i >= arr.length || j < 0 || j >= arr.length) return arr.slice();
  const out = arr.slice(); const [x] = out.splice(i, 1); out.splice(j, 0, x); return out;
}

/** JSON'a güvenle yazılabilir derin kopya: tipli diziler → dizi, işlev/undefined atılır, döngü hatadır */
export function jsonSafe(v, depth = 0, seen = new WeakSet()) {
  if (depth > 64) throw new Error(t('nesne çok derin (64 düzeyden fazla)'));
  if (v == null || typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v !== 'object') return undefined;
  if (ArrayBuffer.isView(v)) return Array.from(v, (x) => (typeof x === 'bigint' ? Number(x) : x));
  if (v instanceof ArrayBuffer) return undefined;
  if (seen.has(v)) throw new Error(t('döngüsel başvuru'));
  seen.add(v);
  let out;
  if (Array.isArray(v)) out = v.map((x) => { const y = jsonSafe(x, depth + 1, seen); return y === undefined ? null : y; });
  else if (v instanceof Map || v instanceof Set) out = undefined;
  else { out = {}; for (const [k, x] of Object.entries(v)) { const y = jsonSafe(x, depth + 1, seen); if (y !== undefined) out[k] = y; } }
  seen.delete(v);
  return out;
}

// ---------------------------------------------------------------- semboller
export const isKnownSymbol = (n) => SYMBOLS.some((s) => s.name === n) || DYNAMIC_SYMBOLS.some((s) => s.name === n);
export const symbolLabel = (n) => (SYMBOLS.find((s) => s.name === n) || DYNAMIC_SYMBOLS.find((s) => s.name === n))?.label || n;

// ---------------------------------------------------------------- bloklar (JSON yükü)
const REF_TYPES = new Set(['INSERT', 'DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'ACAD_TABLE']);
const OWNER_KEYS = /^(handle|ownerHandle|ownerDictionaryHardId|ownerDictionarySoftId|ownerBlockRecordSoftId|ownerBlockRecordHardId|ownerSoftId|ownerHardId)$/;
/** Varlığı JSON'a hazırlar: sahiplik tutamaçları (başka çizimde anlamsız) atılır */
function cleanEntity(e) {
  const c = jsonSafe(e);
  if (!c || typeof c !== 'object') return null;
  for (const k of Object.keys(c)) if (OWNER_KEYS.test(k)) delete c[k];
  if (Array.isArray(c.attribs)) for (const a of c.attribs) if (a && typeof a === 'object') for (const k of Object.keys(a)) if (OWNER_KEYS.test(k)) delete a[k];
  return c;
}
const refsOf = (ents) => (ents || []).filter((e) => e && REF_TYPES.has(e.type) && typeof e.name === 'string' && e.name).map((e) => e.name);
const pt3 = (p) => ({ x: num(p?.x, 0), y: num(p?.y, 0), z: num(p?.z, 0) });
function cleanBlock(b) {
  const out = { name: b.name, basePoint: pt3(b.basePoint), entities: (b.entities || []).map(cleanEntity).filter(Boolean) };
  if (b._vis) out._vis = jsonSafe(b._vis);
  if (b.annotative) out.annotative = true; // açıklayıcı blok: tanım kâğıt mm'sinde
  return out;
}

/**
 * Çizimdeki bloğu palete taşınabilir JSON yüküne çevirir.
 * doc: { blocks: Map, layers: Map, units }. İç içe bloklar (INSERT/ölçü/tablo başvuruları) deps'e, kullanılan katmanlar layers'a eklenir.
 * → { name, basePoint, entities, deps: [{name, basePoint, entities}], layers: [{name, color, lt?}], units }
 */
export function serializeBlock(doc, name) {
  const root = doc.blocks.get(name);
  if (!root) throw new Error(t('blok bulunamadı: {name}', { name }));
  if (/^\*/.test(name)) throw new Error('anonim bloklar (*…) palete eklenemez');
  if ((root.flags & 12) || root._xref) throw new Error(t('dış referans (XREF) blokları palete eklenemez'));
  const payload = cleanBlock(root);
  const deps = [], seen = new Set([name]), missing = [];
  const queue = refsOf(root.entities);
  while (queue.length) {
    const n = queue.shift();
    if (seen.has(n)) continue;
    seen.add(n);
    const b = doc.blocks.get(n);
    if (!b) { missing.push(n); continue; }
    if (deps.length >= LIMITS.deps) throw new Error(t('çok fazla iç içe blok (>{n})', { n: LIMITS.deps }));
    deps.push(cleanBlock(b));
    queue.push(...refsOf(b.entities));
  }
  const used = new Set();
  const visit = (ents) => { for (const e of ents) { if (e?.layer && e.layer !== '0') used.add(e.layer); for (const a of e?.attribs || []) if (a?.layer && a.layer !== '0') used.add(a.layer); } };
  visit(payload.entities); for (const d of deps) visit(d.entities);
  payload.deps = deps;
  payload.layers = [...used].sort().map((n) => { const L = doc.layers?.get(n); const o = { name: n, color: hexColor(L?.color) || '#ffffff' }; if (L?.lt) o.lt = String(L.lt); return o; });
  payload.units = Number.isInteger(doc.units) ? (root.annotative && doc.units ? 4 : doc.units) : 0;
  if (missing.length) payload.missing = missing;
  const size = JSON.stringify(payload).length;
  if (size > LIMITS.blockJson) throw new Error(t('blok çok büyük ({size} KB > {max} KB)', { size: Math.round(size / 1024), max: Math.round(LIMITS.blockJson / 1024) }));
  return payload;
}

/** İçe aktarılan / depodan okunan blok yükünü denetler (geçersizse null) */
export function sanitizeBlockPayload(b, warn = () => {}) {
  if (!b || typeof b !== 'object' || typeof b.name !== 'string' || !b.name || /^\*/.test(b.name) || !Array.isArray(b.entities)) { warn(t('geçersiz blok yükü atlandı')); return null; }
  let size;
  try { size = JSON.stringify(b).length; } catch { warn(t('blok "{name}" JSON\'a dönüştürülemedi', { name: b.name })); return null; }
  if (size > LIMITS.blockJson) { warn(t('blok "{name}" çok büyük ({size} KB)', { name: b.name, size: Math.round(size / 1024) })); return null; }
  const blk = (x) => (x && typeof x.name === 'string' && x.name && Array.isArray(x.entities) ? cleanBlock(x) : null);
  const out = blk(b);
  out.deps = (Array.isArray(b.deps) ? b.deps : []).slice(0, LIMITS.deps).map(blk).filter(Boolean);
  out.layers = (Array.isArray(b.layers) ? b.layers : []).filter((L) => L && layerNameOk(L.name)).map((L) => { const o = { name: L.name, color: hexColor(L.color) || '#ffffff' }; if (typeof L.lt === 'string' && L.lt) o.lt = L.lt.slice(0, 64); return o; });
  out.units = Number.isInteger(b.units) && b.units >= 0 && b.units <= 24 ? b.units : 0;
  return out;
}

const sameJson = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; } };
/** Karşılaştırma için: anonim blok başvuru adları (*D7 → *) yok sayılır (eklemede yeniden adlandırılmış olabilir) */
const anonless = (ents) => ents.map((e) => (e && REF_TYPES.has(e.type) && /^\*/.test(e.name || '') ? { ...e, name: '*' } : e));
const blockSame = (existing, p) => sameJson(anonless(cleanBlock(existing).entities), anonless(p.entities)) && sameJson(pt3(existing.basePoint), pt3(p.basePoint));

/**
 * Blok yükünü çizime tanımlar. Aynı adlı (anonim olmayan) blok çizimde varsa çizimdeki tanım korunur
 * (AutoCAD davranışı); redefine: true ise yalnız kök blok yeniden tanımlanır. Anonim bağımlılıklar (*D…, *U…)
 * çakışırsa yeni adla eklenir ve başvurular güncellenir. Eksik katmanlar kaynak renkleriyle oluşturulur.
 * → { name, added: [], kept: [], renamed: {eski: yeni}, layersAdded: [], conflict: bool }
 */
export function installBlock(doc, payload, { redefine = false } = {}) {
  const all = [payload, ...(payload.deps || [])];
  const res = { name: payload.name, added: [], kept: [], renamed: {}, layersAdded: [], conflict: false };
  if (doc.blocks.has(payload.name) && !redefine) {
    // kök tanım çizimde var: çizimdeki tanım (ve onun iç blokları) kullanılır, hiçbir şey eklenmez
    res.kept.push(payload.name);
    res.conflict = !blockSame(doc.blocks.get(payload.name), payload);
    return res;
  }
  const anonMax = {};
  for (const n of doc.blocks.keys()) { const m = /^\*([A-Za-z]+)(\d+)$/.exec(n); if (m) { const k = m[1].toUpperCase(); anonMax[k] = Math.max(anonMax[k] || 0, +m[2]); } }
  for (const b of all) {
    if (!/^\*/.test(b.name) || !doc.blocks.has(b.name)) continue;
    const m = /^\*([A-Za-z]+)/.exec(b.name); const k = (m?.[1] || 'U').toUpperCase();
    let nn;
    do { anonMax[k] = (anonMax[k] || 0) + 1; nn = `*${k}${anonMax[k]}`; } while (doc.blocks.has(nn) || all.some((x) => x.name === nn));
    res.renamed[b.name] = nn;
  }
  const remap = (ents) => {
    const out = structuredClone(ents);
    for (const e of out) if (e && REF_TYPES.has(e.type) && res.renamed[e.name]) e.name = res.renamed[e.name];
    return out;
  };
  for (const b of all) {
    const name = res.renamed[b.name] || b.name;
    const isRoot = b === payload;
    if (doc.blocks.has(name) && !isRoot) { res.kept.push(name); continue; } // adlı iç blok çizimde var: korunur
    const def = { name, basePoint: pt3(b.basePoint), entities: remap(b.entities) };
    if (b._vis) def._vis = structuredClone(b._vis);
    if (b.annotative) def.annotative = true;
    doc.blocks.set(name, def);
    res.added.push(name);
  }
  for (const L of payload.layers || []) {
    if (!layerNameOk(L.name) || doc.layers.has(L.name)) continue;
    doc.addLayer(L.name, hexColor(L.color) || '#ffffff', L.lt ? { lt: String(L.lt).toUpperCase() } : {});
    res.layersAdded.push(L.name);
  }
  return res;
}

/**
 * INSUNITS kodu → mm. Yalnız tanım gereği kesin çarpanlar: SI önekleri; 1 in = 25,4 mm; 1 ft = 12 in = 304,8 mm;
 * 1 yd = 3 ft = 914,4 mm; 1 mi = 5280 ft = 1 609 344 mm; 1 mil (thou) = 0,001 in; 1 µin = 10⁻⁶ in.
 * 0 (birimsiz) çevrilmez.
 */
export const UNIT_MM = Object.fromEntries(Object.entries(UNIT_METERS).map(([k, m]) => [k, +(m * 1000).toPrecision(15)]));
export const UNIT_NAMES = { 0: t('birimsiz'), 1: t('inç'), 2: 'ft', 3: 'mi', 4: 'mm', 5: 'cm', 6: 'm', 7: 'km', 8: 'µin', 9: t('mil (0,001 in)'), 10: 'yd', 11: 'Å', 12: 'nm', 13: 'µm', 14: 'dm', 15: 'dam', 16: 'hm', 17: 'Gm', 18: 'AU', 19: t('ışık yılı'), 20: 'pc', 21: 'ft (US)', 22: 'in (US)', 23: 'yd (US)', 24: 'mi (US)' };
/** Kaynak çizim biriminden hedef birime ölçek (biri bilinmiyor / birimsiz ise 1) */
export function unitFactor(from, to) {
  const a = UNIT_MM[from], b = UNIT_MM[to];
  return a && b ? a / b : 1;
}
/** Birimler farklı, ikisi de birimsiz değil ama çarpan tanımsız (AU / ışık yılı / parsek) → ölçek 1 uygulandı uyarısı gerekir */
export const unitUnconverted = (from, to) => from !== to && !!from && !!to && !(UNIT_MM[from] && UNIT_MM[to]);

/** Blok eklemesi için öznitelikler: sabit olmayan ATTDEF'lerden varsayılan değerli ATTRIB (ekleme dönüşümüyle) */
export function attribsFor(block, ins) {
  const defs = (block?.entities || []).filter((x) => x?.type === 'ATTDEF' && !(x.flags & 2));
  if (!defs.length) return [];
  ins = flatInsert(ins);
  const bp = block.basePoint || { x: 0, y: 0 };
  const sx = ins.xScale ?? 1, sy = ins.yScale ?? 1;
  const m = mul(translate(ins.insertionPoint.x, ins.insertionPoint.y), mul(rotate(ins.rotation || 0), mul(scale(sx, sy), translate(-bp.x, -bp.y))));
  return defs.map((d) => {
    const t = d.text && typeof d.text === 'object' ? d.text : d;
    const sp = t.startPoint || { x: 0, y: 0 }, ep = t.endPoint || sp;
    const [x, y] = apply(m, sp.x, sp.y), [ex, ey] = apply(m, ep.x, ep.y);
    // yazı yönü ve boyu ekleme dönüşümünden: eşit olmayan ölçek genişlik çarpanına, iki eksende ayna 180° dönmeye çevrilir
    const r = t.rotation || 0, ax = Math.abs(sx), ay = Math.abs(sy), w = Math.hypot(ax * Math.cos(r), ay * Math.sin(r)) || 1;
    const h = Math.abs(ax - ay) < 1e-12 ? ay : (ax * ay) / w;
    let rot = Math.abs(ax - ay) < 1e-12 ? r : Math.atan2(ay * Math.sin(r), ax * Math.cos(r));
    if (sx < 0 && sy < 0) rot += Math.PI;
    else if (sx < 0 || sy < 0) rot = Math.cos(2 * rot) >= -1e-9 ? -rot : Math.PI - rot; // ayna: yazı okunur kalır
    const ci = d.colorIndex ?? 256;
    return {
      type: 'ATTRIB', layer: d.layer && d.layer !== '0' ? d.layer : ins.layer, colorIndex: ci, ...(d.color != null && (ci < 0 || ci > 256) ? { color: d.color } : {}),
      ...(d.lineType ? { lineType: d.lineType } : {}), ...(d.lineweight != null ? { lineweight: d.lineweight } : {}),
      tag: d.tag || '', text: typeof t.text === 'string' ? t.text : '', startPoint: { x, y, z: 0 }, endPoint: { x: ex, y: ey, z: 0 },
      textHeight: (t.textHeight || 1) * h, rotation: rot + (ins.rotation || 0), xScale: h === ay && ax === ay ? t.xScale || 1 : ((t.xScale || 1) * w) / h,
      halign: t.halign || 0, valign: t.valign || 0, flags: d.flags || 0, styleName: t.styleName || 'Standard', ...(t.obliqueAngle ? { obliqueAngle: t.obliqueAngle } : {}),
    };
  });
}

const escXml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Blok yükü için küçük önizleme SVG'si (metinler kaçışlı; innerHTML'e güvenle konabilir) */
export function blockPreviewSvg(payload, size = 40) {
  const blocks = new Map();
  for (const b of [payload, ...(payload.deps || [])]) blocks.set(b.name, b);
  const prims = [];
  const ctx = { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks, depth: 1, pass: newTessPass() };
  for (const e of payload.entities || []) { try { tess(e, ctx, prims); } catch { /* çizilemeyen nesne atlanır */ } }
  const bb = primsBBox(prims);
  if (!bb) return `<svg viewBox="0 0 1 1" width="${size}" height="${size}"></svg>`;
  const w = Math.max(bb[2] - bb[0], 1e-9), hgt = Math.max(bb[3] - bb[1], 1e-9), d = Math.max(w, hgt), pad = d * 0.08;
  const sw = (d / size) * 1.2;
  const P = (x, y) => `${(+x).toFixed(4)} ${(-y).toFixed(4)}`;
  const parts = [];
  let n = 0;
  for (const p of prims) {
    if (++n > 4000) break;
    if (p.t === 'pl' && p.pts.length >= 4) { const a = []; for (let i = 0; i < p.pts.length; i += 2) a.push((i ? 'L' : 'M') + P(p.pts[i], p.pts[i + 1])); parts.push(`<path d="${a.join('')}${p.closed ? 'Z' : ''}" fill="none" stroke="currentColor" stroke-width="${sw.toPrecision(3)}"/>`); }
    else if (p.t === 'fill') for (const r of p.rings) { const a = []; for (let i = 0; i < r.length; i += 2) a.push((i ? 'L' : 'M') + P(r[i], r[i + 1])); parts.push(`<path d="${a.join('')}Z" fill="currentColor" stroke="none"/>`); }
    else if (p.t === 'text' && p.str) parts.push(`<text x="${(+p.x).toFixed(4)}" y="${(-p.y).toFixed(4)}" font-size="${(+p.h).toFixed(4)}" fill="currentColor" font-family="${CAD_SANS}">${escXml(p.str)}</text>`);
  }
  const cx = (bb[0] + bb[2]) / 2, cy = (bb[1] + bb[3]) / 2, side = d + 2 * pad;
  return `<svg viewBox="${(cx - side / 2).toFixed(4)} ${(-cy - side / 2).toFixed(4)} ${side.toFixed(4)} ${side.toFixed(4)}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet">${parts.join('')}</svg>`;
}

// ---------------------------------------------------------------- öğe / palet doğrulama
/** Araç özellikleri (AutoCAD "tool properties"): yalnız verilmişse yazılır, yoksa komut geçerli katman / renkle çizer */
function ownProps(it) {
  const o = {};
  if (typeof it.layer === 'string' && layerNameOk(it.layer)) o.layer = it.layer;
  if (it.color != null && it.color !== '') { const c = aci(it.color, -1); if (c >= 0) o.color = c; }
  return o;
}
/** Seçili nesneden araç (AutoCAD: nesneyi palete sürüklemek): INSERT → blok, HATCH → tarama, ötekiler → çizim komutu + katman + renk */
const DRAW_CMD = { LINE: 'LINE', LWPOLYLINE: 'PLINE', POLYLINE: 'PLINE', CIRCLE: 'CIRCLE', ARC: 'ARC', ELLIPSE: 'ELLIPSE', SPLINE: 'SPLINE', POINT: 'POINT', XLINE: 'XLINE', RAY: 'RAY', TEXT: 'TEXT', MTEXT: 'MTEXT', DIMENSION: 'DIMLINEAR', LEADER: 'QLEADER', MULTILEADER: 'MLEADER', MLEADER: 'MLEADER' };
export const DRAW_LABEL = { LINE: N_('Çizgi'), PLINE: N_('Polyline'), CIRCLE: N_('Daire'), ARC: N_('Yay'), ELLIPSE: N_('Elips'), SPLINE: N_('Spline'), POINT: N_('Nokta'), XLINE: N_('Sonsuz çizgi'), RAY: N_('Işın'), TEXT: N_('Yazı'), MTEXT: N_('Paragraf yazı'), DIMLINEAR: N_('Doğrusal ölçü'), QLEADER: N_('Kılavuz'), MLEADER: N_('Çoklu kılavuz') };
export function toolFromEntity(doc, e, { ucsAngle = 0 } = {}) {
  if (!e) return null;
  const color = Number.isInteger(e.colorIndex) ? e.colorIndex : 256;
  if (e.type === 'INSERT') {
    if (!doc.blocks.has(e.name) || e.name.startsWith('*')) return null;
    return sanitizeItem({ kind: 'block', label: e.name, block: serializeBlock(doc, e.name), scale: Math.abs(e.xScale ?? 1) || 1, rotation: +((((e.rotation || 0) - ucsAngle) * 180 / Math.PI) % 360).toFixed(4), layer: e.layer });
  }
  if (e.type === 'HATCH') return sanitizeItem({ kind: 'hatch', pattern: e.solidFill || e.patternName === 'SOLID' ? 'SOLID' : e.patternName, scale: +e.patternScale > 0 ? +e.patternScale : 1, angle: +(((+e.patternAngle || 0) * 180) / Math.PI).toFixed(4), layer: e.layer, color });
  const cmd = DRAW_CMD[e.type];
  return cmd ? sanitizeItem({ kind: 'macro', label: `${t(DRAW_LABEL[cmd])} · ${e.layer}`, macro: cmd, layer: e.layer, color }) : null;
}
/** Öğeyi listede başka öğenin önüne taşır (sürükleyerek sıralama); before null: sona */
export function reorderItem(items, id, before) {
  const it = items.find((x) => x.id === id);
  if (!it || id === before) return items.slice();
  const out = items.filter((x) => x !== it), i = before == null ? -1 : out.findIndex((x) => x.id === before);
  out.splice(i < 0 ? out.length : i, 0, it);
  return out;
}
/** Palet grupları (AutoCAD "palette groups"): [{group: '' | ad, palettes}]; gruplanmamışlar önce */
export function groupPalettes(palettes) {
  const m = new Map([['', []]]);
  for (const p of palettes) { const g = p.group || ''; if (!m.has(g)) m.set(g, []); m.get(g).push(p); }
  return [...m].map(([group, l]) => ({ group, palettes: l })).filter((g) => g.palettes.length);
}

/** Tek öğeyi doğrular ve temizler; geçersizse null (uyarı warn ile bildirilir) */
export function sanitizeItem(it, warn = () => {}) {
  if (!it || typeof it !== 'object') { warn(t('geçersiz öğe atlandı')); return null; }
  const base = { id: typeof it.id === 'string' && ID_RE.test(it.id) ? it.id : newId('i'), kind: it.kind, label: oneLine(it.label, LIMITS.label) };
  switch (it.kind) {
    case 'macro': {
      const macro = str(it.macro, LIMITS.macro).replace(/\r\n?/g, '\n');
      if (!macro.trim()) { warn(t('boş makro atlandı ({label})', { label: base.label || t('adsız') })); return null; }
      return { ...base, label: base.label || oneLine(macro.split('\n').find((l) => l.trim()) || 'Makro', LIMITS.label), macro, ...ownProps(it) };
    }
    case 'symbol': {
      const symbol = oneLine(it.symbol, 80).toUpperCase();
      if (!isKnownSymbol(symbol)) { warn(t('bilinmeyen sembol atlandı: {symbol}', { symbol: symbol || '?' })); return null; }
      return { ...base, label: base.label || symbolLabel(symbol), symbol };
    }
    case 'block': {
      const block = sanitizeBlockPayload(it.block, warn);
      if (!block) return null;
      const sc = num(it.scale, 1);
      const layer = typeof it.layer === 'string' && layerNameOk(it.layer) ? it.layer : '';
      return { ...base, label: base.label || block.name, block, scale: sc > 0 ? sc : 1, rotation: num(it.rotation, 0), layer };
    }
    case 'hatch': { // Ü5.3: desen, ölçek, açı (°); katman / renk boşsa geçerli ayarlar
      const pattern = oneLine(it.pattern, 80).toUpperCase();
      if (!pattern) { warn(t('desensiz tarama öğesi atlandı')); return null; }
      const sc = num(it.scale, 1);
      return { ...base, label: base.label || pattern, pattern, scale: sc > 0 ? sc : 1, angle: num(it.angle, 0), ...ownProps(it) };
    }
    case 'preset': {
      const layer = typeof it.layer === 'string' ? it.layer.trim() : '';
      if (!layerNameOk(layer)) { warn(t('geçersiz katman adı atlandı: {layer}', { layer: layer || '?' })); return null; }
      return { ...base, label: base.label || layer, layer, color: aci(it.color), layerColor: hexColor(it.layerColor) || LAYER_COLORS[layer] || '#ffffff' };
    }
    default: warn(t('bilinmeyen öğe türü atlandı: {kind}', { kind: String(it.kind) })); return null;
  }
}

export function sanitizePalette(p, warn = () => {}) {
  if (!p || typeof p !== 'object') { warn(t('geçersiz palet atlandı')); return null; }
  const items = (Array.isArray(p.items) ? p.items : []);
  if (items.length > LIMITS.items) warn(t('"{name}": {n} öğe sınır nedeniyle atlandı', { name: p.name, n: items.length - LIMITS.items }));
  return { id: typeof p.id === 'string' && ID_RE.test(p.id) ? p.id : newId('p'), name: oneLine(p.name, LIMITS.name) || 'Palet', ...(oneLine(p.group, LIMITS.name) ? { group: oneLine(p.group, LIMITS.name) } : {}), items: items.slice(0, LIMITS.items).map((x) => sanitizeItem(x, warn)).filter(Boolean) };
}

/** Kimlik çakışmalarını giderir (palet ve öğe kimlikleri tüm depoda benzersiz); idMap: değişen öğe kimlikleri {eski: yeni} */
function dedupeIds(palettes, taken = new Set(), idMap = {}) {
  for (const p of palettes) {
    if (taken.has(p.id)) p.id = newId('p');
    taken.add(p.id);
    for (const it of p.items) { if (taken.has(it.id)) { const n = newId('i'); if (!(it.id in idMap)) idMap[it.id] = n; it.id = n; } taken.add(it.id); }
  }
  return taken;
}

/** Depo nesnesini doğrular → { palettes, active } (geçersizse null) */
export function sanitizeStore(o, warn = () => {}) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.palettes)) return null;
  if (o.palettes.length > LIMITS.palettes) warn(t('{n} palet sınır nedeniyle atlandı', { n: o.palettes.length - LIMITS.palettes }));
  const palettes = o.palettes.slice(0, LIMITS.palettes).map((p) => sanitizePalette(p, warn)).filter(Boolean);
  dedupeIds(palettes);
  const active = palettes.some((p) => p.id === o.active) ? o.active : palettes[0]?.id ?? null;
  return { palettes, active };
}

// ---------------------------------------------------------------- varsayılan paletler
const sym = (s) => ({ id: 'd_' + s.toLowerCase(), kind: 'symbol', label: symbolLabel(s), symbol: s });
const mac = (id, label, macro) => ({ id: 'd_' + id, kind: 'macro', label, macro });
const pre = (id, label, layer) => ({ id: 'd_' + id, kind: 'preset', label, layer, color: 256, layerColor: LAYER_COLORS[layer] || '#ffffff' });

/** Varsayılan "Elektrik" ve "Sık komutlar" paletleri (her çağrıda yeni kopya) */
export function defaultPalettes() {
  const el = [
    pre('k_priz', t('Priz katmanı'), 'E-PRIZ'),
    ...['VC_PRIZ_TOPRAKLI', 'VC_PRIZ_CIFT', 'VC_PRIZ_ETANJ', 'VC_PRIZ_TRIFAZE'].map(sym),
    pre('k_ayd', t('Aydınlatma katmanı'), 'E-AYDINLATMA'),
    ...['VC_ANAHTAR', 'VC_ANAHTAR_KOMUTATOR', 'VC_ANAHTAR_VAVIEN', 'VC_BUTON', 'VC_ARMATUR_PANEL', 'VC_ARMATUR_LINEER', 'VC_SPOT', 'VC_APLIK', 'VC_ACIL_AYD'].map(sym),
    ...['VC_TALI_PANO', 'VC_ANA_PANO', 'VC_BUAT', 'VC_DATA', 'VC_TV', 'VC_DUMAN', 'VC_TOPRAKLAMA'].map(sym),
    mac('linye', t('Linye çiz'), `; ${LINYE_LAYER} katmanı yoksa oluştur (ACI 1), geçerli yap, polyline çiz\n(if (not (tblsearch "LAYER" "${LINYE_LAYER}")) (command "-LAYER" "M" "${LINYE_LAYER}" "C" "1" "${LINYE_LAYER}" ""))\n-LAYER S ${LINYE_LAYER}\nPL`),
    mac('devre', t('Devre ata'), 'DEVRE'), mac('pano', t('Pano cetveli'), 'PANO'), mac('metraj', t('Metraj'), 'METRAJ'),
    mac('ayd', t('Aydınlatma hesabı'), 'AYD'), mac('rapor', t('Hesap raporu'), 'RAPOR'), mac('antet', t('Antet'), 'ANTET'),
  ];
  const cmds = [['L', t('Çizgi')], ['PL', t('Polyline')], ['REC', t('Dikdörtgen')], ['C', t('Daire')], ['A', t('Yay')], ['T', t('Yazı')], ['DLI', t('Doğrusal ölçü')], ['DAL', t('Hizalı ölçü')],
    ['M', t('Taşı')], ['CO', t('Kopyala')], ['RO', t('Döndür')], ['SC', t('Ölçekle')], ['MI', t('Aynala')], ['O', t('Ötele')], ['TR', t('Kırp')], ['EX', t('Uzat')], ['F', t('Yuvarla')],
    ['H', t('Tarama')], ['AA', t('Alan')], ['DI', t('Mesafe')], ['Z', t('Tümünü göster')]];
  const sik = [
    ...cmds.map(([c, l]) => mac('c_' + c.toLowerCase(), `${l} (${c})`, c)),
    mac('a3', t('A3 çerçeve 420×297 mm'), '; ISO 216 A3 kâğıt boyutu 420 × 297 mm (1:1), sol alt köşe 0,0 — mm, çizim birimine (INSUNITS) çevrilir\n'
      + `(setq vc_mm (cdr (assoc (getvar "INSUNITS") '(${Object.entries(UNIT_MM).map(([k, v]) => `(${k} . ${Number.isInteger(v) ? v + '.0' : v})`).join(' ')}))))\n`
      + '(if (not vc_mm) (progn (setq vc_mm 1.0) (princ "\\nA3: çizim birimi birimsiz/çevrilemez, 1 birim = 1 mm alındı")))\n'
      + '(command "RECTANG" "0,0" (list (/ 420.0 vc_mm) (/ 297.0 vc_mm)))\nZOOM E'),
    mac('sayi', t('Nesne sayısı (LISP)'), '(setq ss (ssget "X"))\n(princ (strcat "\\nÇizimdeki nesne sayısı: " (itoa (if ss (sslength ss) 0))))'),
  ];
  return [{ id: 'pal_elektrik', name: t('Elektrik'), items: el }, { id: 'pal_sik', name: t('Sık komutlar'), items: sik }];
}
export function defaultStore() { const palettes = defaultPalettes(); return { palettes, active: palettes[0].id }; }

// ---------------------------------------------------------------- depolama (localStorage benzeri arayüz)
/** storage: { getItem, setItem } → { store, shortcuts, warnings } (bozuk veri varsayılana döner) */
export function loadAll(storage) {
  const warnings = [];
  let store = null, shortcuts = [];
  try {
    const raw = storage?.getItem(STORAGE_KEYS.palettes);
    if (raw) { store = sanitizeStore(JSON.parse(raw), (w) => warnings.push(w)); if (!store) warnings.push(t('palet verisi okunamadı; varsayılan paletler yüklendi')); }
  } catch { warnings.push(t('palet verisi bozuk; varsayılan paletler yüklendi')); store = null; }
  if (!store) store = defaultStore();
  try {
    const raw = storage?.getItem(STORAGE_KEYS.shortcuts);
    if (raw) shortcuts = sanitizeShortcuts(JSON.parse(raw), (w) => warnings.push(w));
  } catch { warnings.push(t('kısayol verisi bozuk; kısayollar sıfırlandı')); shortcuts = []; }
  return { store, shortcuts, warnings };
}
/** → { ok, error? } (ör. tarayıcı depolama kotası doldu) */
export function saveAll(storage, store, shortcuts) {
  try {
    storage.setItem(STORAGE_KEYS.palettes, JSON.stringify({ format: PALETTE_FORMAT, version: PALETTE_VERSION, active: store.active, palettes: store.palettes }));
    storage.setItem(STORAGE_KEYS.shortcuts, JSON.stringify(shortcuts));
    return { ok: true };
  } catch (err) { return { ok: false, error: /quota/i.test(String(err?.name) + String(err?.message)) ? t('tarayıcı depolama alanı doldu (büyük blok öğelerini silin)') : String(err?.message || err) }; }
}

// ---------------------------------------------------------------- dışa / içe aktarma
/** JSON metni; onlyId verilirse yalnız o palet (kısayollar dahil edilmez) */
export function exportPalettes(store, shortcuts = [], { onlyId = null } = {}) {
  const palettes = onlyId ? store.palettes.filter((p) => p.id === onlyId) : store.palettes;
  const o = { format: PALETTE_FORMAT, version: PALETTE_VERSION, exported: new Date().toISOString(), palettes };
  if (!onlyId) o.shortcuts = shortcuts;
  return JSON.stringify(o, null, 1);
}
/** Dosya metnini çözümler → { palettes, shortcuts, warnings } ; tanınmayan biçimde hata fırlatır */
export function parsePaletteFile(text) {
  let o;
  try { o = JSON.parse(String(text).replace(/^﻿/, '')); } catch (err) { throw new Error(t('JSON okunamadı: {msg}', { msg: err.message })); }
  const warnings = [];
  const warn = (w) => warnings.push(w);
  let list;
  if (o && o.format === PALETTE_FORMAT && Array.isArray(o.palettes)) {
    if (o.version > PALETTE_VERSION) warn(t('dosya daha yeni bir sürümle (v{version}) yazılmış; tanınmayan alanlar yok sayıldı', { version: o.version }));
    list = o.palettes;
  } else if (o && typeof o.name === 'string' && Array.isArray(o.items)) list = [o]; // tek palet nesnesi
  else throw new Error(t('VoltCAD palet dosyası değil (format: "voltcad-palettes" bekleniyordu)'));
  if (list.length > LIMITS.palettes) warn(t('{n} palet sınır nedeniyle atlandı', { n: list.length - LIMITS.palettes }));
  const palettes = list.slice(0, LIMITS.palettes).map((p) => sanitizePalette(p, warn)).filter(Boolean);
  const shortcuts = Array.isArray(o.shortcuts) ? sanitizeShortcuts(o.shortcuts, warn) : [];
  return { palettes, shortcuts, warnings };
}
/**
 * Gelen paletleri depoya ekler (merge: ad çakışırsa "Ad (2)", kimlik çakışırsa yeni kimlik) ya da depoyu değiştirir (replace)
 * → { palettes, active, idMap } (idMap: yeniden kimliklenen öğeler; öğeye bağlı kısayolları taşımak için)
 */
export function mergePalettes(store, incoming, mode = 'merge') {
  const inc = structuredClone(incoming).slice(0, LIMITS.palettes);
  const idMap = {};
  if (mode === 'replace') { dedupeIds(inc, new Set(), idMap); return { palettes: inc, active: inc[0]?.id ?? null, idMap }; }
  const palettes = structuredClone(store.palettes);
  const taken = new Set(); for (const p of palettes) { taken.add(p.id); for (const it of p.items) taken.add(it.id); }
  dedupeIds(inc, taken, idMap);
  const names = new Set(palettes.map((p) => p.name));
  for (const p of inc) { if (palettes.length >= LIMITS.palettes) break; p.name = uniqueName(p.name, names); names.add(p.name); palettes.push(p); }
  return { palettes, active: store.active && palettes.some((p) => p.id === store.active) ? store.active : palettes[0]?.id ?? null, idMap };
}

// ---------------------------------------------------------------- makro ayrıştırma
/**
 * Makro metnini adımlara ayırır (yukarıdan aşağı):
 *   (lisp ifadesi)         → {t:'lisp', src}  (birden çok satıra yayılabilir)
 *   ^C^C_KOMUT;arg;;  \    → {t:'cancel'} + CUI makrosu (";" ve boşluk = Enter, "\" = kullanıcı girdisi)
 *   TEK_SÖZCÜK             → {t:'word', text}  (komut başlat ya da etkin komuta değer gönder)
 *   KOMUT arg arg …        → {t:'script', tokens}  (.scr: boşluk = Enter, "\" = kullanıcı girdisi, "çift tırnak" boşluklu metin)
 *   ; açıklama, boş satır  → yok sayılır
 *   *^C^C_KOMUT            → repeat: true (yalnız ilk satırda; makro Esc'e kadar yinelenir)
 *   … $M=$(diesel)         → {t:'diesel', src} (çalışırken değerlendirilir, sonuç CUI makro satırıdır: expandDieselStep)
 * Belirteçler: dize | {lisp} | {pause: true}. → { steps, errors: [{line, msg}], repeat }
 */
export function parseMacro(text) {
  const src = String(text ?? '').replace(/\r\n?/g, '\n');
  const lines = src.split('\n').map((t, i) => ({ t, no: i + 1 }));
  const steps = [], errors = [];
  let li = 0, repeat = false, first = true;
  while (li < lines.length) {
    const lineNo = lines[li].no;
    let line = lines[li].t.trim();
    li++;
    if (!line || line.startsWith(';')) continue;
    if (/^\*\^[Cc]/.test(line)) { if (!first) { errors.push({ line: lineNo, msg: t('yinelenen makro (*^C^C) yalnız ilk satırda kullanılabilir') }); continue; } repeat = true; line = line.slice(1); }
    first = false;
    let cui = false;
    const pre = /^(?:\^[CcPp])+/.exec(line);
    if (pre) {
      cui = true;
      if (/\^[Cc]/.test(pre[0])) steps.push({ t: 'cancel', line: lineNo });
      line = line.slice(pre[0].length).trim();
      if (!line) continue;
    } else if (/^['_.-]*[A-Za-z0-9]+;/.test(line)) cui = true; // "'_zoom;_e;": ^C^C'siz menü makrosu
    const mid = cui ? midCancel(line) : -1; // "…;^C^C_LINE;": kalanı ayrı makro satırıdır
    if (mid > 0) { lines.splice(li, 0, { t: line.slice(mid), no: lineNo }); line = line.slice(0, mid).trimEnd(); }
    if (/^\$(?!M=)[A-Za-z]+\d*=/i.test(line)) { errors.push({ line: lineNo, msg: t('menü ifadeleri ($P=, $S= …) desteklenmez; yalnız $M= (DIESEL)') }); continue; }
    if (/\$M=/i.test(line) && (cui || /^\$M=/i.test(line))) {
      if (expandMacro(line, null).error) errors.push({ line: lineNo, msg: t('kapanmamış parantez') }); else steps.push({ t: 'diesel', src: line, line: lineNo });
      continue;
    }
    if (line.startsWith('(') && !cui) {
      // LISP: parantezler dengelenene kadar sonraki satırları da al
      let buf = line, r = lispSpan(buf, 0);
      while ((r.depth > 0 || r.inStr) && li < lines.length) { buf += '\n' + lines[li].t; li++; r = lispSpan(buf, 0); }
      if (r.depth !== 0 || r.inStr) { errors.push({ line: lineNo, msg: r.inStr ? t('kapanmamış tırnak (")') : r.depth > 0 ? t('kapanmamış parantez') : t('fazladan ")"') }); continue; }
      steps.push({ t: 'lisp', src: buf.slice(0, r.end), line: lineNo });
      const rest = buf.slice(r.end).trim();
      if (rest && !rest.startsWith(';')) lines.splice(li, 0, { t: rest, no: lines[li - 1].no }); // aynı satırda kalan metin ayrı satır gibi işlenir
      continue;
    }
    const tk = tokenize(line, cui);
    if (tk.error) { errors.push({ line: lineNo, msg: tk.error }); continue; }
    let toks = tk.tokens;
    if (cui && toks.length > 1 && toks.slice(1).every((x) => x === '')) toks = toks.slice(0, 1); // "_LINE;" → tek (etkileşimli) komut
    if (!toks.length) continue;
    const t0 = toks[0];
    if (typeof t0 !== 'string' && !t0.lisp) { errors.push({ line: lineNo, msg: t('satır komut adıyla başlamalı ("\\" yalnız komut bağımsız değişkeni olarak kullanılabilir)') }); continue; }
    if (toks.length === 1 && typeof t0 === 'string' && t0 !== '') steps.push({ t: 'word', text: cui ? t0.replace(/^[_.']+/, '') : t0, line: lineNo });
    else if (toks.length === 1 && t0.lisp) steps.push({ t: 'lisp', src: t0.lisp, line: lineNo });
    else steps.push({ t: 'script', tokens: toks, line: lineNo });
  }
  if (repeat && !steps.some((s) => s.t !== 'cancel')) errors.push({ line: 1, msg: t('komut boş') });
  return { steps, errors, repeat };
}
/** Belirteç dizisinin satır bilgisini (tokenize) dönüştürülmüş kopyaya taşır */
export function withLines(from, to) { if (from.lines) Object.defineProperty(to, 'lines', { value: { ...from.lines, src: plainParen(from.lines.src) } }); return to; }
/** DIESEL adımı → çalıştırılacak adımlar. İfadenin ürettiği LISP çalıştırılmaz (kaynakta yazılmış olmalı) */
export function expandDieselStep(step, env) {
  const r = expandMacro(step.src, env); if (!r.text.trim()) return [];
  const p = parseMacro('^P' + (r.lispOk ? r.marked : r.text).trim());
  if (p.errors.length) throw new Error(p.errors[0].msg);
  const lisp = p.steps.flatMap((s) => (s.t === 'lisp' || s.t === 'diesel' ? [s.src] : (s.tokens || []).filter((x) => x?.lisp).map((x) => x.lisp)));
  if (lisp.length && (!r.lispOk || lisp.some((x) => x.includes(VALUE_PAREN)))) throw new Error(t('DIESEL sonucu LISP ifadesi olarak çalıştırılmaz'));
  const txt = (x) => (typeof x === 'string' ? plainParen(x) : x);
  return p.steps.filter((s) => s.t !== 'cancel').map((s) => ({ ...s, ...(s.t === 'word' ? { text: txt(s.text) } : s.tokens ? { tokens: withLines(s.tokens, s.tokens.map(txt)) } : {}), line: step.line }));
}

/** LISP ifadesi dışında, satır ortasındaki ilk "^C" (yoksa -1) */
function midCancel(s) {
  for (let i = 0; i < s.length; i++) { if (s[i] === '(') { const r = lispSpan(s, i); if (r.end > i) i = r.end - 1; } else if (i && s[i] === '^' && /c/i.test(s[i + 1] || '')) return i; }
  return -1;
}
/** s[i]'den başlayan LISP ifade(ler)inin sonu: {end, depth, inStr} (yorum ve dizeler atlanır) */
function lispSpan(s, i) {
  let depth = 0, inStr = false, end = i, started = false;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (inStr) { if (c === '\\') j++; else if (c === '"') inStr = false; continue; }
    if (c === '"') { inStr = true; continue; }
    if (c === ';') { j = commentEnd(s, j); continue; }
    if (c === '(') { depth++; started = true; }
    else if (c === ')') { depth--; if (depth < 0) return { end: j + 1, depth, inStr }; if (depth === 0 && started) { end = j + 1; return { end, depth, inStr }; } }
  }
  return { end: s.length, depth, inStr };
}

/** Tek satırı belirteçlere ayırır. cui: ";" de ayırıcıdır ve her "\" bir duraklamadır */
function tokenize(line, cui) {
  const toks = [];
  let cur = '', i = 0;
  const isSep = (c) => c === ' ' || c === '\t' || (cui && c === ';'), at = []; // at: belirtecin satırdaki yeri (yazı isteminde satırın / ";" bölümünün kalanı: src/cmdengine.js line)
  const put = () => { const p = !cui && cur === '\\'; toks.push(p ? { pause: true } : cur); at.push(p ? ~(i - 1) : i - cur.length); };
  while (i < line.length) {
    const c = line[i];
    if (cur === '' && c === '(') {
      const r = lispSpan(line, i);
      if (r.depth !== 0 || r.inStr) return { error: r.inStr ? t('kapanmamış tırnak (")') : r.depth > 0 ? t('kapanmamış parantez') : t('fazladan ")"') };
      toks.push({ lisp: line.slice(i, r.end) }); at.push(~i);
      i = r.end;
      if (i < line.length && isSep(line[i])) i++;
      continue;
    }
    if (!cui && cur === '' && c === '"') {
      let j = i + 1, s = '';
      for (; j < line.length; j++) { if (line[j] === '"') { if (line[j + 1] === '"') { s += '"'; j++; continue; } break; } s += line[j]; }
      if (j >= line.length) return { error: t('kapanmamış tırnak (")') };
      toks.push(s); at.push(~i);
      i = j + 1;
      if (i < line.length && isSep(line[i])) i++;
      else if (i < line.length) return { error: t('tırnaktan sonra boşluk bekleniyordu') };
      continue;
    }
    if (cui && c === '\\') { if (cur !== '') { toks.push(cur); at.push(i - cur.length); cur = ''; } toks.push({ pause: true }); at.push(~i); i++; continue; }
    if (isSep(c)) { put(); cur = ''; i++; continue; }
    cur += c; i++;
  }
  if (cur !== '') put();
  Object.defineProperty(toks, 'lines', { value: { src: cui ? line.replace(/;/g, '\n') : line, at } });
  return { tokens: toks };
}

/** Değer girişi mi (etkin komuta gönderilecek): sayı, x,y, @dx,dy, @L<açı, *x,y */
export const isValueWord = (w) => /^[@*]?[-+]?(\d|\.\d)/.test(w) || /^@\*?[-+]?(\d|\.\d)/.test(w);

/** Adımların kısa açıklaması (öğe düzenleyici önizlemesi) */
export function describeMacro(text) {
  const { steps, errors, repeat } = parseMacro(text);
  const d = steps.map((s) => {
    if (s.t === 'diesel') return 'DIESEL ' + s.src.slice(0, 60);
    if (s.t === 'cancel') return t('iptal (^C)');
    if (s.t === 'lisp') return 'LISP ' + s.src.replace(/\s+/g, ' ').slice(0, 40);
    if (s.t === 'word') return (isValueWord(s.text) ? t('değer {text}', { text: s.text }) : t('komut {text}', { text: s.text }));
    return t('betik {steps}', { steps: s.tokens.map((t) => (typeof t === 'string' ? (t === '' ? '↵' : t) : t.pause ? '\\' : '(…)')).join(' ') });
  });
  if (repeat && d.length) d.push(t('Esc\'e kadar yinele'));
  return { steps: d, errors: errors.map((e) => t('satır {line}: {msg}', { line: e.line, msg: e.msg })) };
}

// ---------------------------------------------------------------- klavye kısayolları
/**
 * Uygulamanın mevcut kısayolları (src/main.js, src/ext/gripsqp.js) — üzerine yazılamaz. main.js harfi büyük/küçük ayırmadan
 * (e.key.toLowerCase()) denetlediğinden Ctrl+Shift+O/P/Y/F da aynı işi yapar; bunlar da ayrılmıştır.
 * Palet kısayolları src/ui/dock/model.js SHORTCUTS'tan gelir; Alt+rakam yalnız tarayıcıda ayrılmıştır (masaüstünde serbest).
 */
const DOCK_KEYS = { clean: t('Temiz ekran'), props: t('Özellikler'), 'x-dc': t('Tasarım Merkezi'), 'x-palettes': t('Araç paletleri'), 'x-quickcalc': t('Hızlı hesap'), cmd: t('Komut satırı') };
export function dockShortcuts(web) {
  const e = Object.entries(DOCK_SHORTCUTS);
  return Object.fromEntries([['Ctrl+Shift+H', t('Tüm paletleri gizle')], ...e.map(([d, a]) => ['Ctrl+' + d, DOCK_KEYS[a]]), ...(web ? e.map(([d, a]) => ['Alt+' + d, DOCK_KEYS[a]]) : [])]);
}
export const RESERVED_SHORTCUTS = {
  'Ctrl+O': t('Dosya aç'), 'Ctrl+Shift+O': t('Dosya aç'), 'Ctrl+S': t('Kaydet'), 'Ctrl+Shift+S': t('Farklı kaydet'), 'Ctrl+P': t('Ölçekli PDF / yazdır'), 'Ctrl+Shift+P': t('Ölçekli PDF / yazdır'),
  'Ctrl+Z': t('Geri al'), 'Ctrl+Shift+Z': t('Yinele'), 'Ctrl+Y': t('Yinele'), 'Ctrl+Shift+Y': t('Yinele'), 'Ctrl+A': t('Tümünü seç'), 'Ctrl+Shift+A': t('Grup seçimi aç/kapat (PICKSTYLE)'), 'Ctrl+F': t('Yazı bul'), 'Ctrl+Shift+F': t('Yazı bul'),
  'Ctrl+Shift+C': t('Baz noktasıyla kopyala'), 'Ctrl+Shift+V': t('Blok olarak yapıştır'),
  Esc: t('İptal'), Del: t('Seçimi sil'), Backspace: t('Seçimi sil'), Enter: t('Komutu bitir / yinele'), Space: t('Enter · Boşluk+sürükle: kaydır'), Tab: t('Otomatik tamamlama'),
  Up: t('Komut geçmişi'), Down: t('Komut geçmişi'),
  F1: t('Yardım'), F3: t('Nesne yakalama (OSNAP)'), F5: t('Sıradaki izometrik düzlem (ISOPLANE)'), F7: t('Izgara'), F8: 'ORTHO', F9: 'SNAP', F10: 'POLAR', F11: 'OTRACK', F12: t('Dinamik giriş (DYN)'),
  ...dockShortcuts(typeof window !== 'undefined' && !window.desktop),
};
/** Tarayıcı / işletim sistemi ve metin düzenleme kısayolları — sayfa tarafından güvenle ele geçirilemez veya beklenen davranışı bozar */
export const SYSTEM_SHORTCUTS = {
  'Ctrl+C': t('Kopyala'), 'Ctrl+V': t('Yapıştır'), 'Ctrl+X': t('Kes'), 'Ctrl+Ins': t('Kopyala'), 'Shift+Ins': t('Yapıştır'), 'Shift+Del': t('Kes'),
  'Ctrl+Backspace': t('Sözcük sil'), 'Ctrl+Del': t('Sözcük sil'), 'Ctrl+Left': t('Sözcük atla'), 'Ctrl+Right': t('Sözcük atla'), 'Ctrl+Shift+Left': t('Sözcük seç'), 'Ctrl+Shift+Right': t('Sözcük seç'),
  'Ctrl+W': t('Sekmeyi kapat'), 'Ctrl+Shift+W': t('Pencereyi kapat'), 'Ctrl+F4': t('Sekmeyi kapat'), 'Alt+F4': t('Pencereyi kapat'), 'Ctrl+T': t('Yeni sekme'), 'Ctrl+Shift+T': t('Kapatılan sekmeyi aç'),
  'Ctrl+N': t('Yeni pencere'), 'Ctrl+Shift+N': t('Gizli pencere'), 'Ctrl+Tab': t('Sonraki sekme'), 'Ctrl+Shift+Tab': t('Önceki sekme'), 'Ctrl+PgUp': t('Önceki sekme'), 'Ctrl+PgDn': t('Sonraki sekme'),
  'Ctrl+R': t('Sayfayı yenile'), 'Ctrl+Shift+R': t('Sayfayı yenile'), 'Ctrl+F5': t('Sayfayı yenile'), 'Shift+F5': t('Sayfayı yenile'),
  'Ctrl+L': t('Adres çubuğu'), 'Alt+D': t('Adres çubuğu'), F6: t('Adres çubuğu'), 'Alt+Left': t('Geri (uygulamadan çıkar)'), 'Alt+Right': t('İleri'), 'Alt+Home': t('Ana sayfa'),
  'Alt+F': t('Tarayıcı menüsü'), 'Alt+E': t('Tarayıcı menüsü'), 'Alt+Space': t('Pencere menüsü'), 'Alt+Tab': t('Pencere geçişi'), 'Alt+Shift+Tab': t('Pencere geçişi'), 'Ctrl+Esc': t('Başlat menüsü'),
  'Ctrl+Shift+I': t('Geliştirici araçları'), 'Ctrl+Shift+J': t('Geliştirici konsolu'), 'Ctrl+Shift+C': t('Öğe denetimi'), 'Ctrl+Shift+Del': t('Tarama verilerini temizle'), 'Ctrl+Q': t('Çıkış'), 'Ctrl+Shift+Q': t('Çıkış'),
  'Ctrl+Plus': t('Sayfa yakınlaştır'), 'Ctrl+Shift+Plus': t('Sayfa yakınlaştır'), 'Ctrl+=': t('Sayfa yakınlaştır'), 'Ctrl+-': t('Sayfa uzaklaştır'), 'Ctrl+0': t('Sayfa yakınlığını sıfırla'), 'Ctrl+Num+': t('Sayfa yakınlaştır'), 'Ctrl+Num-': t('Sayfa uzaklaştır'), 'Ctrl+Num0': t('Sayfa yakınlığını sıfırla'),
  ...Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [`Ctrl+${n}`, t('{n}. sekmeye geç', { n })])),
};

const NAMED_KEYS = { ' ': 'Space', Spacebar: 'Space', Escape: 'Esc', Esc: 'Esc', Delete: 'Del', Del: 'Del', Backspace: 'Backspace', Enter: 'Enter', Tab: 'Tab', Insert: 'Ins', Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Up: 'Up', Down: 'Down', Left: 'Left', Right: 'Right' };
const NUMPAD = { NumpadAdd: 'Num+', NumpadSubtract: 'Num-', NumpadMultiply: 'Num*', NumpadDivide: 'Num/', NumpadDecimal: 'Num.', NumpadEnter: 'Enter' };
const MOD_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'NumLock', 'ScrollLock', 'OS', 'Fn', 'Dead', 'Unidentified', 'Process', 'Hyper', 'Super']);

/** Klavye olayından tuş adı (harf/rakamlarda fiziksel tuş: Shift/Alt yazılan karakteri değiştirse de aynı ad) */
export function keyName(ev) {
  const k = ev.key, c = ev.code || '';
  if (k == null || MOD_KEYS.has(k)) return null;
  if (/^F([1-9]|1\d|2[0-4])$/.test(k)) return k;
  if (NAMED_KEYS[k]) return NAMED_KEYS[k];
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit\d$/.test(c)) return c.slice(5);
  if (/^Numpad\d$/.test(c)) return 'Num' + c.slice(6);
  if (NUMPAD[c]) return NUMPAD[c];
  if (typeof k === 'string' && [...k].length === 1) return k === '+' ? 'Plus' : k.toLocaleUpperCase('tr');
  return null;
}
/** Olay → "Ctrl+Alt+Shift+X" (Meta/Cmd = Ctrl, uygulamadaki gibi); yalnız değiştirici tuşsa null */
export function comboFromEvent(ev) {
  const key = keyName(ev);
  if (!key) return null;
  const mods = [];
  if (ev.ctrlKey || ev.metaKey) mods.push('Ctrl');
  if (ev.altKey) mods.push('Alt');
  if (ev.shiftKey) mods.push('Shift');
  return [...mods, key].join('+');
}
/**
 * Olayın yazılan karaktere (klavye yerleşimine) göre adı. main.js ve gripsqp kısayolları e.key ile çalışır; Türkçe F gibi
 * QWERTY dışı yerleşimlerde fiziksel ad (comboFromEvent) farklıdır (ör. F klavyede "S" tuşu fiziksel olarak KeyM → "Ctrl+M").
 */
export function typedComboFromEvent(ev) {
  const k = ev.key;
  if (typeof k !== 'string' || [...k].length !== 1 || k === ' ' || MOD_KEYS.has(k)) return null;
  const mods = [];
  if (ev.ctrlKey || ev.metaKey) mods.push('Ctrl');
  if (ev.altKey) mods.push('Alt');
  if (ev.shiftKey) mods.push('Shift');
  return [...mods, k === '+' ? 'Plus' : k.toLocaleUpperCase('tr')].join('+');
}
/** Olay ayrılmış bir kısayola denk mi (fiziksel tuş ya da yazılan karakter adıyla)? → { combo, reason } | null */
export function reservedFor(ev) {
  for (const c of [comboFromEvent(ev), typedComboFromEvent(ev)]) {
    if (!c) continue;
    if (RESERVED_SHORTCUTS[c]) return { combo: c, reason: t('VoltCAD kısayolu: {name}', { name: RESERVED_SHORTCUTS[c] }) };
    if (SYSTEM_SHORTCUTS[c]) return { combo: c, reason: t('Tarayıcı / sistem kısayolu: {name}', { name: SYSTEM_SHORTCUTS[c] }) };
  }
  return null;
}

const MOD_ALIAS = { CTRL: 'Ctrl', CONTROL: 'Ctrl', CTL: 'Ctrl', STRG: 'Ctrl', CMD: 'Ctrl', COMMAND: 'Ctrl', META: 'Ctrl', '⌘': 'Ctrl', ALT: 'Alt', OPTION: 'Alt', OPT: 'Alt', SHIFT: 'Shift', 'ÜST': 'Shift' };
const KEY_ALIAS = { ESC: 'Esc', ESCAPE: 'Esc', DEL: 'Del', DELETE: 'Del', SIL: 'Del', SPACE: 'Space', 'BOŞLUK': 'Space', BOSLUK: 'Space', RETURN: 'Enter', ENTER: 'Enter', TAB: 'Tab', BACKSPACE: 'Backspace',
  INS: 'Ins', INSERT: 'Ins', HOME: 'Home', END: 'End', PGUP: 'PgUp', PAGEUP: 'PgUp', PGDN: 'PgDn', PAGEDOWN: 'PgDn', UP: 'Up', DOWN: 'Down', LEFT: 'Left', RIGHT: 'Right',
  ARROWUP: 'Up', ARROWDOWN: 'Down', ARROWLEFT: 'Left', ARROWRIGHT: 'Right', PLUS: 'Plus' };
/** Yazılmış kısayolu ölçünlü biçime getirir ('ctrl + shift + x' → 'Ctrl+Shift+X'); geçersizse null */
export function normalizeCombo(s) {
  if (typeof s !== 'string') return null;
  let t = s.replace(/\s+/g, '');
  if (!t) return null;
  let fixedKey = null;
  if (/(^|\+)Num\+$/i.test(t)) { fixedKey = 'Num+'; t = t.slice(0, -4).replace(/\+$/, ''); }
  else if (/\+\+$/.test(t)) { fixedKey = 'Plus'; t = t.slice(0, -2); } else if (t === '+') return null;
  const parts = t ? t.split('+') : [];
  if (parts.some((p) => p === '')) return null;
  let key = fixedKey || parts.pop();
  if (key == null) return null;
  const mods = new Set();
  for (const p of parts) { const m = MOD_ALIAS[p.toLocaleUpperCase('tr')] || MOD_ALIAS[p.toUpperCase()]; if (!m) return null; mods.add(m); }
  const up = key.toLocaleUpperCase('tr'), upEn = key.toUpperCase();
  if (MOD_ALIAS[up] || MOD_ALIAS[upEn]) return null; // yalnız değiştirici
  if (fixedKey) { /* Plus / Num+ olduğu gibi */ }
  else if (/^F([1-9]|1\d|2[0-4])$/i.test(key)) key = 'F' + key.slice(1);
  else if (KEY_ALIAS[upEn] || KEY_ALIAS[up]) key = KEY_ALIAS[upEn] || KEY_ALIAS[up];
  else if (/^NUM(\d|[+\-*/.])$/i.test(key)) key = 'Num' + key.slice(3);
  else if ([...key].length === 1) key = up;
  else return null;
  return [...['Ctrl', 'Alt', 'Shift'].filter((m) => mods.has(m)), key].join('+');
}

/** Kısayol atanabilir mi? existing: [{combo, label}], selfIndex: düzenlenen kaydın sırası → {ok, combo?, reason?} */
export function validateCombo(combo, existing = [], selfIndex = -1) {
  const c = normalizeCombo(combo);
  if (!c) return { ok: false, reason: t('Geçersiz tuş birleşimi') };
  const parts = c.split('+'), key = parts.pop(), mods = new Set(parts);
  if (RESERVED_SHORTCUTS[c]) return { ok: false, combo: c, reason: t('VoltCAD kısayolu: {name}', { name: RESERVED_SHORTCUTS[c] }) };
  if (SYSTEM_SHORTCUTS[c]) return { ok: false, combo: c, reason: t('Tarayıcı / sistem kısayolu: {name}', { name: SYSTEM_SHORTCUTS[c] }) };
  if (mods.has('Ctrl') && mods.has('Alt')) return { ok: false, combo: c, reason: t('Ctrl+Alt kullanılamaz: AltGr ile aynıdır (Türkçe klavyede @ € { [ ] } \\ | yazar)') };
  const fkey = /^F\d+$/.test(key);
  if (!fkey && !mods.has('Ctrl') && !mods.has('Alt')) return { ok: false, combo: c, reason: t('Ctrl veya Alt gerekir (harf/rakamlar komut satırına yazılır); işlev tuşları (F2, F4, F9…) tek başına kullanılabilir') };
  const dup = existing.findIndex((b, i) => i !== selfIndex && normalizeCombo(b.combo) === c);
  if (dup >= 0) return { ok: false, combo: c, reason: t('Bu kısayol zaten atanmış: {name}', { name: existing[dup].label || existing[dup].macro || t('öğe') }) };
  return { ok: true, combo: c };
}

/** Kısayol listesini doğrular (geçersiz / ayrılmış / yinelenenler atılır) */
export function sanitizeShortcuts(list, warn = () => {}) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const b of list.slice(0, LIMITS.shortcuts)) {
    if (!b || typeof b !== 'object') continue;
    const v = validateCombo(b.combo, out);
    if (!v.ok) { warn(t('kısayol {combo} atlandı: {reason}', { combo: b.combo ?? '?', reason: v.reason })); continue; }
    const macro = str(b.macro, LIMITS.macro).replace(/\r\n?/g, '\n');
    const itemId = typeof b.itemId === 'string' && ID_RE.test(b.itemId) ? b.itemId : null;
    if (!itemId && !macro.trim()) { warn(t('kısayol {combo} atlandı: komut boş', { combo: v.combo })); continue; }
    const rec = { combo: v.combo, label: oneLine(b.label, LIMITS.label) };
    if (itemId) rec.itemId = itemId; else rec.macro = macro;
    out.push(rec);
  }
  return out;
}
/** Kısayolları birleştirir: aynı tuşta mevcut kayıt korunur (atlananlar warn ile) */
export function mergeShortcuts(existing, incoming, mode = 'merge', warn = () => {}) {
  if (mode === 'replace') return sanitizeShortcuts(incoming, warn);
  const out = existing.slice();
  for (const b of incoming) { const v = validateCombo(b.combo, out); if (v.ok) out.push(b); else warn(t('kısayol {combo} atlandı: {reason}', { combo: b.combo, reason: v.reason })); }
  return out.slice(0, LIMITS.shortcuts);
}

/** Klavye olayı kısayol olarak ele alınmalı mı? (odak: 'cmd' komut satırı, 'text' diğer metin alanı, null tuval/gövde) */
export function shortcutApplies(ev, focus) {
  if (ev.isComposing || ev.repeat) return false;
  if (typeof ev.getModifierState === 'function' && ev.getModifierState('AltGraph')) return false;
  if (focus === 'text') return false;
  const key = keyName(ev);
  if (!key) return false;
  if (focus === 'cmd') return ev.ctrlKey || ev.metaKey || ev.altKey || /^F\d+$/.test(key);
  return true;
}
/** Kısayolu bulur (yalnız doğrulanmış kayıtlar); ayrılmış tuşlar asla eşleşmez */
export function findShortcut(shortcuts, combo) {
  if (!combo || RESERVED_SHORTCUTS[combo] || SYSTEM_SHORTCUTS[combo]) return null;
  return shortcuts.find((b) => b.combo === combo) || null;
}
