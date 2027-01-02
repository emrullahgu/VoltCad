// Pano 2B görünüşleri (P9) ve 3B kutu modeli (P10) — Dalga 3D "cabviews". Saf mantık, DOM yok.
// Arayüz: src/ext/cabviews.js (PANOGORUNUSLER, PANO3B) · Testler: tests/cabviews.test.js · Belge: docs/features/cabviews.md
// Kaynak plan: docs/arastirma/2026-12-02-dalga-3-plani.md §2.3 "cabviews"; SIMARIS/EPLAN araştırması §5.3 P9, P10.
//
// Girdi: src/cabinet.js analyzeCabinet sonucu (A) — yalnız OKUNUR; 2,5B derinlik modeli src/cabinet/checks.js
// modelFromAnalysis ile kurulur (aynı plateOffset / railH / kapı kabulü: cabcheck ile tutarlı).
//
// Koordinatlar (mm):
//   ön görünüş  : x sağa, y yukarı; muhafaza sol alt köşesi (0, 0) — src/cabinet.js frontViewEntities ile aynı
//   derinlik u  : kapı iç yüzünden (u = 0) arka duvara (u = D). Plaka yüzeyi u_p = D − plateOffset; plakadan z yüksekliğindeki
//                 nokta u = u_p − z (checks.js: z_kapı = D − plateOffset ⇒ kapı iç yüzü u = 0)
//   3B (WCS)    : X = x, Y = u (kapı önde, −Y yönünden bakış = ön görünüş), Z = y
// İzdüşüm yerleşimi ISO 5456-2 (TS EN ISO 5456-2): 1. açı (yöntem E; Avrupa/Türkiye) — sağdan görünüş ön görünüşün SOLUNA,
// üstten görünüş ALTINA; 3. açı (yöntem A) — sağdan görünüş SAĞA, üstten görünüş ÜSTE. Görünüş içerikleri her iki yöntemde
// aynıdır: sağdan görünüşte kapı solda (u yatay), üstten görünüşte kapı altta (u düşey).
// Ölçülendirme: ISO 129-1 ilkesiyle ölçüler görünüş dışına, zincir ölçü + toplam ölçü; ölçüler yerel DIMENSION
// (src/smartdim.js linearDim) — ölçü değeri geometriden okunur, böylece "ölçüler model ile aynı" doğrudan denetlenir.
// Gizli kenarlar kaldırılmaz (yan/üst görünüşler kontur görünüşüdür; çakışan kutular üst üste çizilir).
// Katalogdan: mech.footprint {W, H, dx?, dy?} (ön yüz konturu; yerleşim kutusuna göre öteleme, verilmezse ortalanır) ve
// mech.depth (toplam derinlik; yoksa mech.D / yerleşimdeki d). Ölçüler kullanıcının katalog verisidir; jenerik değerler TİPİKTİR.
import { LAYERS, fmtN } from '../cabinet.js';
import { modelFromAnalysis } from './checks.js';
import { linearDim } from '../smartdim.js';
import { box as meshBox } from '../kernel3d/mesh.js';
import { t, tOut, tcOut } from '../i18n.js';

export const CABVIEWS_SCHEMA = 'voltcad.cabviews/1';
/** Görünüş katmanları: cabinet.js katmanları + kapı / gizli / 3B */
export const VIEW_LAYERS = {
  ...LAYERS,
  door: 'E-PANO-KAPI', hidden: 'E-PANO-GIZLI', title: 'E-PANO-LEJANT', solid: 'E-PANO-3B',
};
export const VIEW_LAYER_COLORS = { door: '#ff7f00', hidden: '#808080', solid: '#c0c0c0' };

/** Varsayılanlar (proje kabulü) */
export const VIEW_DEFAULTS = Object.freeze({
  angle: 1, // 1: ISO 5456-2 1. açı (yöntem E), 3: 3. açı (yöntem A)
  side: true, top: true, door: true, // hangi görünüşler (ön görünüş her zaman)
  gap: 120, // görünüşler arası boşluk (mm, ölçü bandı hariç)
  th: 5, // yazı yüksekliği (mm, kağıt değil model ölçüsü)
  plateT: 3, // montaj plakası kalınlığı (mm, tipik)
  shellT: 1.5, // 3B gövde sac kalınlığı (mm, tipik)
  doorDims: 12, // kapı cihazı konum ölçüsü en çok bu kadar cihaz için
  shell: true, // 3B: gövde duvarları
  door3d: false, // 3B: kapı levhası (kapalı kapı iç görünüşü gizler)
});
export function normalizeViewSettings(o = {}) {
  const s = { ...VIEW_DEFAULTS };
  const src = o && typeof o === 'object' ? o : {};
  if (+src.angle === 3) s.angle = 3;
  for (const k of ['side', 'top', 'door', 'shell', 'door3d']) if (typeof src[k] === 'boolean') s[k] = src[k];
  for (const k of ['gap', 'th', 'plateT', 'shellT', 'doorDims']) { const v = +src[k]; if (src[k] !== '' && src[k] != null && isFinite(v) && v >= 0) s[k] = v; }
  s.th = Math.max(0.5, s.th);
  return s;
}

const num = (v, d = NaN) => (v === '' || v == null || isNaN(+v) ? d : +v);
const pos = (v) => { const x = num(v); return isFinite(x) && x > 0 ? x : null; };
const r3 = (v) => Math.round(v * 1000) / 1000;

// ---------------------------------------------------------------- görünüş modeli

/** Katalog kaydından ön yüz konturu ve derinlik: {w, h, dx, dy, d} (verilmeyen alan null) */
export function mechShape(rec) {
  const m = rec?.mech;
  if (!m) return { w: null, h: null, dx: null, dy: null, d: null };
  const f = m.footprint && typeof m.footprint === 'object' ? m.footprint : null;
  return { w: pos(f?.W), h: pos(f?.H), dx: f && isFinite(+f.dx) ? +f.dx : null, dy: f && isFinite(+f.dy) ? +f.dy : null, d: pos(m.depth) ?? null };
}

/**
 * Analizden görünüş modeli (salt sayısal; çizim varlığı içermez).
 * @param {object} A analyzeCabinet sonucu
 * @param {{lookup?: (id) => kayıt|null, door?: object[], plateT?: number}} o
 * @returns {{enc, plate, plateOffset, zDoor, railH, uPlate, plateT, devices, door, ducts, rails, maxFront, doorClear, gov}}
 *   devices: [{key, tag, label, kind:'device', mount, x, y, w, h, z0, z1, u0, u1, src}] (ön görünüş koordinatı)
 *   door:    [{key, tag, label, kind:'door', x, y, w, h, d, u0, u1, catalogId, cutout}]
 */
export function viewModel(A, { lookup = null, door = null, plateT = VIEW_DEFAULTS.plateT } = {}) {
  const M = modelFromAnalysis(A, door ? { door } : {});
  const look = (id) => { if (!id || typeof lookup !== 'function') return null; try { return lookup(id) || null; } catch { return null; } };
  const px = M.plate.x0, py = M.plate.y0;
  const D = M.enc.D, uPlate = D - M.plateOffset;
  const byKey = new Map((A?.pack?.placed || []).map((p) => [p.key, p]));
  const devices = M.devices.map((p) => {
    const src = byKey.get(p.key) || {};
    const sh = mechShape(look(src.catalogId));
    const w = sh.w ?? p.w, h = sh.h ?? p.h;
    const x = px + p.x + (sh.dx ?? (p.w - w) / 2), y = py + p.y + (sh.dy ?? (p.h - h) / 2);
    const z0 = p.mount === 'plate' ? 0 : M.railH;
    const d = sh.d ?? num(p.d, 70);
    const z1 = z0 + d;
    return { key: p.key, tag: p.tag, label: p.label, kind: 'device', mount: p.mount, x, y, w, h, d, z0, z1, u0: uPlate - z1, u1: uPlate - z0, catalogId: src.catalogId || null, src: sh.w || sh.d ? 'katalog' : 'yerleşim' };
  });
  const doorSrc = Array.isArray(door) ? door : Array.isArray(A?.cab?.door) ? A.cab.door : [];
  const doorDevs = M.door.map((k, i) => {
    const raw = doorSrc[i] || {};
    const rec = look(raw.catalogId);
    const sh = mechShape(rec);
    const w = sh.w ?? k.w, h = sh.h ?? k.h, d = sh.d ?? k.d;
    return { key: k.key, tag: k.tag, label: k.label, kind: 'door', x: k.fx, y: k.fy, w, h, d, u0: 0, u1: d, catalogId: raw.catalogId || null, cutout: raw.cutout || rec?.mech?.cutout || null, rec };
  });
  const ducts = M.ducts.map((d) => ({ id: d.id, orient: d.orient, x: px + d.x, y: py + d.y, w: d.w, h: d.h, depth: d.depth, u0: uPlate - d.depth, u1: uPlate }));
  const rails = (A?.layout?.rails || []).filter((r) => r.kind === 'rail').map((r) => ({ id: r.id, role: r.role || '', x0: px + r.x0, x1: px + r.x1, yc: py + r.y, h: 35, u0: uPlate - M.railH, u1: uPlate }));
  let maxFront = 0, gov = null;
  for (const d of devices) if (d.z1 > maxFront) { maxFront = d.z1; gov = d.tag; }
  for (const d of ducts) if (d.depth > maxFront) { maxFront = d.depth; gov = `kanal ${d.id}`; }
  const t = Math.max(0, Math.min(num(plateT, VIEW_DEFAULTS.plateT), M.plateOffset));
  return {
    enc: { ...M.enc }, plate: { x: px, y: py, W: M.plate.W, H: M.plate.H, u0: uPlate, u1: uPlate + t },
    plateOffset: M.plateOffset, zDoor: M.zDoor, railH: M.railH, uPlate, plateT: t,
    devices, door: doorDevs, ducts, rails, maxFront, doorClear: M.zDoor - maxFront, gov,
  };
}

// ---------------------------------------------------------------- çizim yardımcıları

/** Varlık kurucu: yerel mm koordinatı → çizim birimi (k) + öteleme (ox, oy mm) */
function builder({ k = 1, ox = 0, oy = 0, th = 5 }) {
  const E = [], dims = [];
  const P = (x, y) => ({ x: (ox + x) * k, y: (oy + y) * k, z: 0 });
  const line = (x1, y1, x2, y2, layer, extra = {}) => E.push({ type: 'LINE', layer, colorIndex: 256, startPoint: P(x1, y1), endPoint: P(x2, y2), ...extra });
  const rect = (x, y, w, h, layer, extra = {}) => {
    if (!(w > 0 && h > 0)) return;
    E.push({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([a, b]) => ({ x: (ox + a) * k, y: (oy + b) * k, bulge: 0 })), ...extra });
  };
  const text = (s, x, y, h, layer, ha = 0, va = 0, rot = 0) => E.push({ type: 'TEXT', layer, colorIndex: 256, text: String(s), startPoint: P(x, y), endPoint: P(x, y), textHeight: h * k, rotation: rot, xScale: 1, halign: ha, valign: va });
  const dimProps = { layer: LAYERS.dim, colorIndex: 256, styleName: 'VOLTCAD', _dimTxt: th * 0.7 * k, _dimAsz: th * 0.5 * k, _prec: 0, _dsep: ',', ...(k !== 1 ? { _lfac: 1 / k } : {}) };
  /** Doğrusal ölçü: p1, p2 yerel mm; loc ölçü çizgisi üzerindeki nokta; rot 0 yatay, π/2 düşey. value: model değeri (mm) */
  const dim = (view, id, label, p1, p2, loc, rot, value) => {
    const e = linearDim([(ox + p1[0]) * k, (oy + p1[1]) * k], [(ox + p2[0]) * k, (oy + p2[1]) * k], [(ox + loc[0]) * k, (oy + loc[1]) * k], { rot, props: dimProps });
    if (!e) return null;
    E.push(e);
    const u = [Math.cos(rot), Math.sin(rot)];
    const measured = Math.abs((p2[0] - p1[0]) * u[0] + (p2[1] - p1[1]) * u[1]);
    dims.push({ view, id, label, value: r3(value ?? measured), measured: r3(measured) });
    return e;
  };
  return { E, dims, line, rect, text, dim };
}

/** Aynı kutuları bir kez çizmek için anahtar */
const rkey = (...a) => a.map((v) => Math.round(v * 100)).join('|');

// ---------------------------------------------------------------- görünüşler (yerel mm, ölçülü)

/** Ön görünüş (kapı açık, montaj plakası): gövde, plaka, kanal, ray, cihaz; ölçüler: G, Y, plaka konumu, ray aralıkları */
export function frontView(VM, B, { th = 5, title = tOut('ÖN GÖRÜNÜŞ (kapı açık)') } = {}) {
  const { enc, plate } = VM;
  B.rect(0, 0, enc.W, enc.H, LAYERS.frame);
  B.rect(plate.x, plate.y, plate.W, plate.H, LAYERS.frame);
  for (const d of VM.ducts) B.rect(d.x, d.y, d.w, d.h, LAYERS.duct);
  for (const r of VM.rails) { B.rect(r.x0, r.yc - r.h / 2, r.x1 - r.x0, r.h, LAYERS.rail); B.line(r.x0, r.yc, r.x1, r.yc, LAYERS.rail); }
  const dth = Math.min(th * 0.6, 3.5);
  for (const p of VM.devices) {
    B.rect(p.x, p.y, p.w, p.h, LAYERS.device);
    if (p.w >= dth * 1.6) B.text(p.tag, p.x + p.w / 2, p.y + p.h / 2, Math.min(dth, p.w * 0.55), LAYERS.device, 1, 2, p.w < p.h ? Math.PI / 2 : 0);
  }
  const o1 = 8 + th * 2, o2 = 8 + th * 4.5;
  // alt: plaka konumu zinciri + toplam genişlik
  const xs = [0, plate.x, plate.x + plate.W, enc.W];
  B.dim('front', 'plateL', t('Plaka sol payı'), [xs[0], 0], [xs[1], 0], [0, -o1], 0, plate.x);
  B.dim('front', 'plateW', t('Plaka genişliği'), [xs[1], 0], [xs[2], 0], [0, -o1], 0, plate.W);
  B.dim('front', 'plateR', t('Plaka sağ payı'), [xs[2], 0], [xs[3], 0], [0, -o1], 0, enc.W - plate.x - plate.W);
  B.dim('front', 'W', t('Muhafaza genişliği'), [0, 0], [enc.W, 0], [0, -o2], 0, enc.W);
  // sol: plaka konumu zinciri + toplam yükseklik
  B.dim('front', 'plateB', t('Plaka alt payı'), [0, 0], [0, plate.y], [-o1, 0], Math.PI / 2, plate.y);
  B.dim('front', 'plateH', t('Plaka yüksekliği'), [0, plate.y], [0, plate.y + plate.H], [-o1, 0], Math.PI / 2, plate.H);
  B.dim('front', 'plateT', t('Plaka üst payı'), [0, plate.y + plate.H], [0, enc.H], [-o1, 0], Math.PI / 2, enc.H - plate.y - plate.H);
  B.dim('front', 'H', t('Muhafaza yüksekliği'), [0, 0], [0, enc.H], [-o2, 0], Math.PI / 2, enc.H);
  // sağ: ray eksenleri (plaka altından zincir)
  const ys = [plate.y, ...VM.rails.map((r) => r.yc).sort((a, b) => a - b), plate.y + plate.H];
  for (let i = 0; i < ys.length - 1; i++) {
    if (ys[i + 1] - ys[i] < 1e-6) continue;
    B.dim('front', `rail${i}`, i === 0 ? t('Plaka altı → 1. ray ekseni') : i === ys.length - 2 ? t('Son ray ekseni → plaka üstü') : t('{i}. → {j}. ray ekseni', { i, j: i + 1 }), [enc.W, ys[i]], [enc.W, ys[i + 1]], [enc.W + o1, 0], Math.PI / 2, ys[i + 1] - ys[i]);
  }
  B.text(title, 0, enc.H + th * 1.5, th, LAYERS.legend);
  return { bbox: [-o2 - th, -o2 - th, enc.W + o1 + th * 2, enc.H + th * 3] };
}

/** Sağdan görünüş (u yatay: kapı solda, arka duvar sağda); ölçüler: D zinciri (kapı boşluğu, en derin cihaz, plaka ofseti), Y */
export function sideView(VM, B, { th = 5, title = tOut('YAN GÖRÜNÜŞ (sağdan)') } = {}) {
  const { enc, plate } = VM;
  B.rect(0, 0, enc.D, enc.H, LAYERS.frame);
  B.rect(plate.u0, plate.y, plate.u1 - plate.u0, plate.H, LAYERS.frame);
  const seen = new Set();
  const once = (k) => (seen.has(k) ? false : (seen.add(k), true));
  for (const d of VM.ducts) if (once(rkey(1, d.u0, d.y, d.h, d.u1))) B.rect(d.u0, d.y, d.u1 - d.u0, d.h, LAYERS.duct);
  for (const r of VM.rails) if (once(rkey(2, r.u0, r.yc))) B.rect(r.u0, r.yc - r.h / 2, r.u1 - r.u0, r.h, LAYERS.rail);
  for (const p of VM.devices) if (once(rkey(3, p.u0, p.u1, p.y, p.h))) B.rect(p.u0, p.y, p.u1 - p.u0, p.h, LAYERS.device);
  for (const k of VM.door) if (once(rkey(4, k.u1, k.y, k.h))) B.rect(0, k.y, k.u1, k.h, VIEW_LAYERS.door);
  const o1 = 8 + th * 2, o2 = 8 + th * 4.5;
  const uf = VM.uPlate - VM.maxFront;
  if (VM.maxFront > 0 && uf > 1e-6) B.dim('side', 'doorClear', t('Kapı iç yüzü ↔ en önde cihaz/kanal'), [0, 0], [uf, 0], [0, -o1], 0, VM.doorClear);
  if (VM.maxFront > 0) B.dim('side', 'front', t('En derin cihaz önü (plakadan)'), [uf, 0], [VM.uPlate, 0], [0, -o1], 0, VM.maxFront);
  if (VM.plateOffset > 0) B.dim('side', 'plateOffset', t('Plaka ofseti (arka duvardan)'), [VM.uPlate, 0], [enc.D, 0], [0, -o1], 0, VM.plateOffset);
  B.dim('side', 'D', t('Muhafaza derinliği'), [0, 0], [enc.D, 0], [0, -o2], 0, enc.D);
  B.dim('side', 'H', t('Muhafaza yüksekliği'), [enc.D, 0], [enc.D, enc.H], [enc.D + o1, 0], Math.PI / 2, enc.H);
  B.text(title, 0, enc.H + th * 1.5, th, LAYERS.legend);
  B.text(tOut('kapı'), 0, -th * 0.2, th * 0.6, VIEW_LAYERS.door, 0, 3);
  return { bbox: [-th, -o2 - th, enc.D + o1 + th * 2, enc.H + th * 3] };
}

/** Üstten görünüş (x yatay, u düşey: kapı altta); ölçüler: G, D */
export function topView(VM, B, { th = 5, title = tOut('ÜST GÖRÜNÜŞ') } = {}) {
  const { enc, plate } = VM;
  B.rect(0, 0, enc.W, enc.D, LAYERS.frame);
  B.rect(plate.x, plate.u0, plate.W, plate.u1 - plate.u0, LAYERS.frame);
  const seen = new Set();
  const once = (k) => (seen.has(k) ? false : (seen.add(k), true));
  for (const d of VM.ducts) if (once(rkey(1, d.x, d.w, d.u0))) B.rect(d.x, d.u0, d.w, d.u1 - d.u0, LAYERS.duct);
  for (const r of VM.rails) if (once(rkey(2, r.x0, r.x1, r.u0))) B.rect(r.x0, r.u0, r.x1 - r.x0, r.u1 - r.u0, LAYERS.rail);
  for (const p of VM.devices) if (once(rkey(3, p.x, p.w, p.u0, p.u1))) B.rect(p.x, p.u0, p.w, p.u1 - p.u0, LAYERS.device);
  for (const k of VM.door) if (once(rkey(4, k.x, k.w, k.u1))) B.rect(k.x, 0, k.w, k.u1, VIEW_LAYERS.door);
  const o1 = 8 + th * 2;
  B.dim('top', 'W', t('Muhafaza genişliği'), [0, 0], [enc.W, 0], [0, -o1], 0, enc.W);
  B.dim('top', 'D', t('Muhafaza derinliği'), [0, 0], [0, enc.D], [-o1, 0], Math.PI / 2, enc.D);
  B.text(title, 0, enc.D + th * 1.5, th, LAYERS.legend);
  return { bbox: [-o1 - th, -o1 - th, enc.W + th, enc.D + th * 3] };
}

/** Kapı görünüşü (dıştan): kapı konturu ve kapı cihazları; ölçüler: G, Y, cihaz konumları (sol alt köşe) */
export function doorView(VM, B, { th = 5, title = tOut('KAPI GÖRÜNÜŞÜ (dıştan)'), maxDims = VIEW_DEFAULTS.doorDims } = {}) {
  const { enc } = VM;
  B.rect(0, 0, enc.W, enc.H, VIEW_LAYERS.door);
  const dth = Math.min(th * 0.6, 3.5);
  for (const k of VM.door) {
    B.rect(k.x, k.y, k.w, k.h, VIEW_LAYERS.door);
    if (k.w >= dth * 1.6) B.text(k.tag, k.x + k.w / 2, k.y + k.h / 2, Math.min(dth, k.w * 0.4), VIEW_LAYERS.door, 1, 2);
  }
  const o1 = 8 + th * 2, o2 = 8 + th * 4.5;
  B.dim('door', 'W', t('Kapı genişliği'), [0, 0], [enc.W, 0], [0, -o2], 0, enc.W);
  B.dim('door', 'H', t('Kapı yüksekliği'), [enc.W, 0], [enc.W, enc.H], [enc.W + o2, 0], Math.PI / 2, enc.H);
  if (VM.door.length <= maxDims) {
    VM.door.forEach((k, i) => {
      if (k.x > 1e-6) B.dim('door', `x:${k.key}`, t('{tag} sol kenar', { tag: k.tag }), [0, enc.H], [k.x, k.y + k.h], [0, enc.H + o1 + i * th * 1.2], 0, k.x);
      if (k.y > 1e-6) B.dim('door', `y:${k.key}`, t('{tag} alt kenar', { tag: k.tag }), [enc.W, 0], [k.x + k.w, k.y], [enc.W + o1 + i * th * 1.2, 0], Math.PI / 2, k.y);
    });
  }
  const n = Math.min(VM.door.length, maxDims);
  B.text(title, 0, enc.H + o1 + n * th * 1.2 + th * 1.5, th, LAYERS.legend);
  return { bbox: [-th, -o2 - th, enc.W + o2 + n * th * 1.2 + th, enc.H + o1 + n * th * 1.2 + th * 3] };
}

/**
 * Tüm görünüşler (ISO 5456-2 yerleşimiyle). Ön görünüşün muhafaza sol alt köşesi yerel (0, 0); at: çizim noktası (çizim birimi).
 * @param {object} A analyzeCabinet sonucu
 * @param {{k?, at?, lookup?, settings?, door?, panel?}} o  k: mm → çizim birimi
 * @returns {{entities, dims, views: {front, side?, top?, door?: {origin:[x,y] mm, bbox}}, bbox (çizim birimi), VM}}
 */
export function cabinetViews(A, { k = 1, at = [0, 0], lookup = null, settings = {}, door = null, panel = null } = {}) {
  const s = normalizeViewSettings(settings);
  const VM = viewModel(A, { lookup, door, plateT: s.plateT });
  const th = s.th;
  const band = 8 + th * 6; // ölçü bandı + başlık payı
  const G = s.gap + band;
  const { W, H, D } = VM.enc;
  const first = s.angle !== 3;
  const ax = at[0] / k, ay = at[1] / k; // mm
  const origins = { front: [0, 0] };
  if (s.side) origins.side = first ? [-(G + D), 0] : [W + G, 0];
  if (s.top) origins.top = first ? [0, -(G + D)] : [0, H + G];
  // kapı görünüşü sağdan görünüşün karşı yanına (1. açı: sağa, 3. açı: sola)
  if (s.door && VM.door.length) origins.door = first ? [W + G, 0] : [-(G + W), 0];
  const entities = [], dims = [], views = {};
  const fn = { front: frontView, side: sideView, top: topView, door: doorView };
  for (const [name, [vx, vy]] of Object.entries(origins)) {
    const B = builder({ k, ox: ax + vx, oy: ay + vy, th });
    const r = fn[name](VM, B, { th, maxDims: s.doorDims });
    for (const e of B.E) { if (panel != null) e.cabview = String(panel); e._cabview = name; entities.push(e); }
    dims.push(...B.dims);
    views[name] = { origin: [vx, vy], bbox: r.bbox };
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const v of Object.values(views)) {
    x0 = Math.min(x0, v.origin[0] + v.bbox[0]); y0 = Math.min(y0, v.origin[1] + v.bbox[1]);
    x1 = Math.max(x1, v.origin[0] + v.bbox[2]); y1 = Math.max(y1, v.origin[1] + v.bbox[3]);
  }
  for (const e of entities) delete e._cabview;
  return { entities, dims, views, bbox: [(ax + x0) * k, (ay + y0) * k, (ax + x1) * k, (ay + y1) * k], VM, settings: s };
}

/** Ölçü özeti: görünüş + kimlik → değer (mm) */
export function dimTable(dims) {
  const out = {};
  for (const d of dims) out[`${d.view}.${d.id}`] = d.measured;
  return out;
}

// ---------------------------------------------------------------- 3B kutu modeli (P10)

/**
 * 3B kutular (WCS; X = x, Y = u, Z = y). kind: 'shell' (gövde duvarları), 'plate', 'rail', 'duct', 'device', 'door' (kapı cihazı),
 * 'doorleaf' (isteğe bağlı kapı levhası). Kutu: {kind, key, tag, label, layer, min:[x,y,z], max:[x,y,z]} (çizim birimi).
 * @param {object} VM viewModel çıktısı
 * @param {{k?, origin?: [x,y,z] (çizim birimi), shell?, shellT?, door3d?}} o
 */
export function cabinet3dBoxes(VM, { k = 1, origin = [0, 0, 0], shell = VIEW_DEFAULTS.shell, shellT = VIEW_DEFAULTS.shellT, door3d = VIEW_DEFAULTS.door3d } = {}) {
  const out = [];
  const [ox, oy, oz] = [num(origin[0], 0), num(origin[1], 0), num(origin[2], 0)];
  const add = (kind, key, tag, label, layer, x0, x1, u0, u1, y0, y1) => {
    if (!(x1 - x0 > 1e-9 && u1 - u0 > 1e-9 && y1 - y0 > 1e-9)) return;
    out.push({ kind, key, tag, label, layer, min: [ox + x0 * k, oy + u0 * k, oz + y0 * k], max: [ox + x1 * k, oy + u1 * k, oz + y1 * k] });
  };
  const { W, H, D } = VM.enc;
  const t = Math.max(0.1, num(shellT, 1.5));
  if (shell) {
    add('shell', 'arka', 'arka', tOut('Arka duvar'), LAYERS.frame, 0, W, D, D + t, 0, H);
    add('shell', 'sol', 'sol', tOut('Sol yan duvar'), LAYERS.frame, -t, 0, 0, D + t, 0, H);
    add('shell', 'sag', 'sağ', tOut('Sağ yan duvar'), LAYERS.frame, W, W + t, 0, D + t, 0, H);
    add('shell', 'alt', 'alt', tcOut('pano', 'Taban'), LAYERS.frame, -t, W + t, 0, D + t, -t, 0);
    add('shell', 'ust', 'üst', tcOut('pano', 'Tavan'), LAYERS.frame, -t, W + t, 0, D + t, H, H + t);
  }
  if (door3d) add('doorleaf', 'kapi', 'kapı', tOut('Kapı levhası'), VIEW_LAYERS.door, 0, W, -t, 0, 0, H);
  const P = VM.plate;
  add('plate', 'plaka', 'plaka', tOut('Montaj plakası'), LAYERS.frame, P.x, P.x + P.W, P.u0, Math.max(P.u1, P.u0 + 0.5), P.y, P.y + P.H);
  for (const r of VM.rails) add('rail', `ray:${r.id}`, `ray ${r.id + 1}`, tOut('TH35 ray'), LAYERS.rail, r.x0, r.x1, r.u0, r.u1, r.yc - r.h / 2, r.yc + r.h / 2);
  for (const d of VM.ducts) add('duct', `kanal:${d.id}`, `kanal ${d.id}`, tOut('Kablo kanalı'), LAYERS.duct, d.x, d.x + d.w, d.u0, d.u1, d.y, d.y + d.h);
  for (const p of VM.devices) add('device', p.key, p.tag, p.label, LAYERS.device, p.x, p.x + p.w, p.u0, p.u1, p.y, p.y + p.h);
  for (const p of VM.door) add('door', p.key, p.tag, p.label, VIEW_LAYERS.door, p.x, p.x + p.w, p.u0, p.u1, p.y, p.y + p.h);
  return out;
}

/** Kutu → kernel3d üçgen ağı {pos, tri} */
export function boxMesh(b) { return meshBox(b.min[0], b.min[1], b.min[2], b.max[0], b.max[1], b.max[2]); }

/** Kutular → collect3D için düz üçgen dizisi [x,y,z × 3 …] (tek renk grubu) */
export function boxTriangles(list) {
  const arr = [];
  for (const b of list) {
    const m = boxMesh(b);
    for (let i = 0; i < m.tri.length; i++) { const v = m.tri[i] * 3; arr.push(m.pos[v], m.pos[v + 1], m.pos[v + 2]); }
  }
  return arr;
}

/** 3B özet: tür → adet */
export function boxSummary(list) {
  const out = {};
  for (const b of list) out[b.kind] = (out[b.kind] || 0) + 1;
  return out;
}

/** Görünüş özet metni (arayüz) */
export function viewSummary(VM) {
  return [
    t('Muhafaza {W} × {H} × {D} mm; plaka {pW} × {pH} mm, ofset {offset} mm', { W: fmtN(VM.enc.W, 0), H: fmtN(VM.enc.H, 0), D: fmtN(VM.enc.D, 0), pW: fmtN(VM.plate.W, 0), pH: fmtN(VM.plate.H, 0), offset: fmtN(VM.plateOffset, 0) }),
    t('{devices} plaka cihazı, {door} kapı cihazı, {rails} ray, {ducts} kanal', { devices: VM.devices.length, door: VM.door.length, rails: VM.rails.length, ducts: VM.ducts.length }),
    VM.maxFront > 0 ? t('En önde: {gov} (plakadan {maxFront} mm); kapı boşluğu {doorClear} mm', { gov: VM.gov, maxFront: fmtN(VM.maxFront, 1), doorClear: fmtN(VM.doorClear, 1) }) : t('Plakada cihaz yok'),
  ];
}
