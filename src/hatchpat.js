// Tarama desenleri (.PAT), desen çizgisi üretimi, ada (çift-tek) kırpma ve gradyan dolgu — saf mantık, DOM yok.
// Arayüz/komutlar: src/ext/hatch2.js · ilişkili tarama: src/hatchassoc.js · belge: docs/features/hatch2.md
//
// Kaynaklar (kod KOPYALANMADI; yöntemler JavaScript'te yeniden yazıldı):
//  - ezdxf, src/ezdxf/render/hatching.py (Manfred Moitzi, MIT): desen çizgisi ailesini sınır kenarlarıyla kesiştirme —
//    her kenar yalnız kestiği çizgi sıralarına (k) dağıtılır, sıra başına kesişimler sıralanıp çift-tek eşlenir;
//    aşırı yoğun desende (çok fazla çizgi) üretim durdurulur.
//  - ezdxf, src/ezdxf/entities/gradient.py (MIT): gradyan adları ve DXF grup kodları 450–470.
//  - QCAD, src/core/RPattern.cpp / RPatternLine.cpp (RibbonSoft, GPL-3.0-or-later): .PAT satır biçimi
//    (açı, x, y, dx, dy, çizgi/boşluk uzunlukları) ve desen çizgisinin ölçek/açı/orijinle dönüştürülmesi.
//  - Autodesk acad.pat / acadiso.pat içeriği KULLANILMADI. Yerleşik desenler (VOLTCAD_PAT) VoltCAD için özgün olarak
//    tasarlandı; ANSI31/ANSI32/ANSI37/NET/LINE VoltCAD'in önceki sürümündeki tek çizgili tanımların aynısıdır
//    (geometrik olarak "45° çizgi, 3,175 aralık" gibi yalın tanımlar).
//
// DXF/DWG gösterimi (HATCH, DXF 53/43/44/45/46/49): tanım çizgileri ölçek ve açı uygulanmış olarak saklanır —
//   angle (rad), base {x,y} (çizgi ailesinin geçtiği nokta), offset {x,y} (bir sonraki çizgiye kayma, DÜNYA eksenlerinde),
//   dashLengths (+ çizgi, − boşluk, 0 nokta). k. çizgi base + k·offset noktasından geçer; kesik desenin evresi bu noktadan başlar.
import { ACI } from './colors.js';
import { t, tc } from './i18n.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI, TAU = Math.PI * 2;
const normAng = (a) => { a %= TAU; return a < 0 ? a + TAU : a; };
const clamp01 = (v) => (Number.isFinite(+v) ? Math.min(1, Math.max(0, +v)) : 0);

// ============================================================ .PAT ayrıştırma / yazma
/**
 * AutoCAD .PAT metnini ayrıştırır.
 *   *AD[, açıklama]        desen başlığı (ad büyük harfe çevrilir)
 *   açı, x, y, dx, dy[, d1, d2, …]   desen çizgisi — dx: çizgi boyunca kayma, dy: çizgiler arası dik uzaklık;
 *                          d: + çizgi, − boşluk, 0 nokta (AutoCAD en çok 6 öğe ister; burada sınır yok)
 *   ; yorum                satır sonu yorumu da olur; ";%TYPE=MODEL" yönergesi desene işlenir
 * @param {string} text
 * @param {{unitFactor?:number}} [o] tüm uzunlukların çarpanı (ör. inç desen → mm: 25,4)
 * @returns {{patterns: {name:string, desc:string, lines:{angle:number,x:number,y:number,dx:number,dy:number,dashes:number[]}[], type?:string}[], errors:{line:number,msg:string}[]}}
 */
export function parsePat(text, { unitFactor = 1 } = {}) {
  const patterns = [], errors = [];
  const f = Number.isFinite(+unitFactor) && +unitFactor > 0 ? +unitFactor : 1;
  let cur = null, type = null;
  const lines = String(text ?? '').replace(/^﻿/, '').split(/\r\n|\r|\n/);
  lines.forEach((raw, i) => {
    const ln = i + 1;
    let s = raw.trim();
    if (!s) return;
    if (s.startsWith(';')) {
      const m = /^;\s*%\s*TYPE\s*=\s*(\w+)/i.exec(s);
      if (m) type = m[1].toUpperCase();
      return;
    }
    const sc = s.indexOf(';');
    if (sc >= 0) s = s.slice(0, sc).trim();
    if (!s) return;
    if (s.startsWith('*')) {
      const body = s.slice(1);
      const c = body.indexOf(',');
      const name = (c >= 0 ? body.slice(0, c) : body).trim().toUpperCase();
      const desc = c >= 0 ? body.slice(c + 1).trim() : '';
      if (!name || /[<>/\\":;?*|=`]/.test(name)) { errors.push({ line: ln, msg: name ? t('Geçersiz desen adı: {name}', { name }) : t('Geçersiz desen adı: (boş)') }); cur = null; return; }
      cur = { name, desc, lines: [] };
      if (type) cur.type = type;
      type = null;
      patterns.push(cur);
      return;
    }
    if (!cur) { errors.push({ line: ln, msg: t('Desen başlığından (*AD) önce satır') }); return; }
    const parts = s.split(/[,\s]+/).filter((x) => x !== '');
    const nums = parts.map(Number);
    if (nums.length < 5 || nums.some((v) => !Number.isFinite(v))) { errors.push({ line: ln, msg: t('Geçersiz desen satırı ({name}): {line}', { name: cur.name, line: s }) }); return; }
    const [angle, x, y, dx, dy, ...dashes] = nums;
    cur.lines.push({ angle, x: x * f, y: y * f, dx: dx * f, dy: dy * f, dashes: dashes.map((d) => d * f) });
  });
  // çizgisiz desen yalnız SOLID olabilir
  for (let i = patterns.length - 1; i >= 0; i--) {
    const p = patterns[i];
    if (!p.lines.length && p.name !== 'SOLID') { errors.push({ line: 0, msg: t('Desen çizgisi yok: {name}', { name: p.name }) }); patterns.splice(i, 1); }
    else if (p.lines.some((L) => Math.abs(L.dy) < 1e-12)) { errors.push({ line: 0, msg: t('Çizgiler arası uzaklık (dy) 0: {name}', { name: p.name }) }); patterns.splice(i, 1); }
  }
  return { patterns, errors };
}

const fmtN = (v) => { const r = +(+v).toPrecision(10); return Object.is(r, -0) ? '0' : String(r); };
/** Desen(ler)i .PAT metnine çevirir (parsePat ile geri okunur) */
export function formatPat(patterns) {
  const out = [];
  for (const p of [].concat(patterns || [])) {
    if (p.type) out.push(`;%TYPE=${p.type}`);
    out.push(`*${p.name}${p.desc ? ', ' + String(p.desc).replace(/[\r\n]+/g, ' ') : ''}`);
    for (const L of p.lines || []) out.push([L.angle, L.x, L.y, L.dx, L.dy, ...(L.dashes || [])].map(fmtN).join(','));
  }
  return out.join('\r\n') + '\r\n';
}

// ============================================================ yerleşik desenler (VoltCAD özgün)
// Birim: mm, ölçek 1. Uzunluklar mm çiziminde gerçek boydadır (inç çizimde ölçek 1/25,4 verilir).
export const VOLTCAD_PAT = `;; VoltCAD yerleşik tarama desenleri — VoltCAD için özgün tasarım (GPL-3.0-or-later).
;; acad.pat / acadiso.pat içeriği kullanılmamıştır. Birim: mm.
*SOLID, Dolu
*ANSI31, 45° çizgi (3,175 aralık)
45, 0,0, 0,3.175
*ANSI32, Çift 45° çizgi (6,35 aralıklı çiftler)
45, 0,0, 0,6.35
45, -2.2450640303,2.2450640303, 0,6.35
*ANSI37, 45°/135° çapraz kafes
45, 0,0, 0,3.175
135, 0,0, 0,3.175
*NET, Kare kafes (3,175)
0, 0,0, 0,3.175
90, 0,0, 0,3.175
*LINE, Yatay çizgi (3,175)
0, 0,0, 0,3.175
*VC_YATAY, Yatay çizgi (2,5)
0, 0,0, 0,2.5
*VC_DIKEY, Düşey çizgi (2,5)
90, 0,0, 0,2.5
*VC_ISO_45, ISO 128 tarzı 45° ince çizgi (2,5)
45, 0,0, 0,2.5
*VC_ISO_CAPRAZ, ISO 128 tarzı 45°/135° çapraz (2,5)
45, 0,0, 0,2.5
135, 0,0, 0,2.5
*VC_ISO_KESIK, Kesikli 45° (5 çizgi, 2 boşluk)
45, 0,0, 3.5,2.5, 5,-2
*VC_ISO_NOKTALI, Çizgi-nokta 45° (eksen benzeri)
45, 0,0, 4.5,3, 8,-2,0,-2
*VC_KARE10, Kare karo 10 × 10
0, 0,0, 0,10
90, 0,0, 0,10
*VC_KARO45, 45° döşeme karosu 10 × 10
45, 0,0, 0,10
135, 0,0, 0,10
*VC_NOKTA, Seyrek nokta ızgarası (kaydırmalı)
0, 0,0, 1.5875,3.175, 0,-3.175
*VC_KUM, Kum / sıva (düzensiz nokta)
0, 0,0, 1.9,2.3, 0,-2.9
0, 0.95,1.1, 2.7,3.1, 0,-3.7
15, 0.4,0.7, 3.3,4.1, 0,-4.6
*VC_BETON, Beton (kırma taş + nokta)
50, 0,0, 5.1,7.3, 1.6,-9.4
130, 2.3,1.1, 6.2,8.9, 1.2,-10.1
0, 1.3,3.7, 3.1,4.4, 0,-6.2
0, 3.9,0.6, 2.2,5.3, 0,-5.1
*VC_TUGLA, Tuğla duvar (25,4 × 6,35, yarım şaşırtmalı)
0, 0,0, 0,6.35
90, 0,0, 6.35,-12.7, 6.35,-6.35
*VC_ZIKZAK, Zikzak (ısı/ses yalıtımı)
45, 0,0, 2.8284271247,-2.8284271247, 2.8284271247,-2.8284271247
315, 2,2, 2.8284271247,2.8284271247, 2.8284271247,-2.8284271247
*VC_TOPRAK, Toprak / dolgu (kesik yatay + çentik)
0, 0,0, 0,4.5, 7,-5
0, 2,1.5, 0,4.5, 3,-9
90, 9,0, 0,12, 1.5,-7.5
*VC_KABLO, Kablo kanalı / tava (çift çizgi + kesik)
0, 0,0, 0,8
0, 0,1, 0,8
0, 0,4, 0,8, 4,-2
*VC_TOPRAKLAMA, Topraklama alanı (çapraz kesik)
45, 0,0, 5,5, 5,-2.0710678
135, 0,0, 5,5, 5,-2.0710678
*VC_PANO, Pano / dolap kesiti (sık çapraz)
45, 0,0, 0,1.5
135, 0,0, 0,6
`;

const BUILTIN = parsePat(VOLTCAD_PAT).patterns;
/** Yerleşik desenler (ad → desen) */
export const BUILTIN_PATTERNS = new Map(BUILTIN.map((p) => [p.name, p]));
export const builtinPatternNames = () => [...BUILTIN_PATTERNS.keys()];

/** Adı verilen deseni bulur: önce ek kütüphane(ler), sonra yerleşik */
export function findPattern(name, ...libs) {
  const k = String(name || '').toUpperCase();
  for (const L of libs) { const p = L?.get?.(k); if (p) return p; }
  return BUILTIN_PATTERNS.get(k) || null;
}

// ============================================================ desen → DXF tanım çizgileri
/**
 * .PAT deseni → HATCH tanım çizgileri (DXF 53/43/44/45/46/49 gösterimi).
 * Dönüşüm (QCAD RPatternLine fikri): çizgi açısı a = a_pat + α; base = O + R(α)·s·(x, y);
 * offset = s·(dx·d + dy·n), d = (cos a, sin a), n = (−sin a, cos a); kesik uzunlukları × s.
 * @param {{lines:object[]}} pat
 * @param {{scale?:number, angle?:number, origin?:{x:number,y:number}}} o angle radyan
 */
export function patternToDefLines(pat, { scale = 1, angle = 0, origin = null } = {}) {
  const s = +scale > 0 ? +scale : 1, ca = Math.cos(angle), sa = Math.sin(angle);
  const ox = origin?.x || 0, oy = origin?.y || 0;
  return (pat?.lines || []).map((L) => {
    const a = L.angle * D2R + angle, c = Math.cos(a), si = Math.sin(a);
    const d = (L.dashes || []).map((v) => v * s);
    return {
      angle: normAng(a),
      base: { x: ox + (L.x * ca - L.y * sa) * s, y: oy + (L.x * sa + L.y * ca) * s },
      offset: { x: (L.dx * c - L.dy * si) * s, y: (L.dx * si + L.dy * c) * s },
      numberOfDashLengths: d.length, dashLengths: d,
    };
  });
}

/** Kullanıcı tanımlı desen (AutoCAD "User defined"): tek aile, aralık; çift (double) → +90° ikinci aile */
export function userDefLines({ spacing = 1, angle = 0, origin = null, double = false } = {}) {
  const sp = +spacing > 0 ? +spacing : 1;
  const lines = [{ angle: 0, x: 0, y: 0, dx: 0, dy: sp, dashes: [] }];
  if (double) lines.push({ angle: 90, x: 0, y: 0, dx: 0, dy: sp, dashes: [] });
  return patternToDefLines({ lines }, { scale: 1, angle, origin });
}

/**
 * Tanım çizgilerinden birim deseni geri kurar (HATCHEDIT'te kütüphanede olmayan — ör. DWG'den gelen — desenin
 * ölçek/açısını değiştirmek için). Ters dönüşüm: a_pat = a − α; (x, y) = R(−α)·(base − O)/s; dx = offset·d / s, dy = offset·n / s.
 */
export function patternFromDefLines(lines, { name = 'DESEN', scale = 1, angle = 0, origin = null } = {}) {
  const s = +scale > 0 ? +scale : 1, ca = Math.cos(-angle), sa = Math.sin(-angle);
  const ox = origin?.x || 0, oy = origin?.y || 0;
  return {
    name: String(name).toUpperCase(), desc: '',
    lines: (lines || []).map((L) => {
      const a = L.angle || 0, d = [Math.cos(a), Math.sin(a)], n = [-d[1], d[0]];
      const bx = (L.base?.x || 0) - ox, by = (L.base?.y || 0) - oy;
      const off = L.offset || { x: 0, y: 0 };
      let pa = (a - angle) * R2D; pa = ((pa % 360) + 360) % 360;
      return {
        angle: +pa.toFixed(10), x: (bx * ca - by * sa) / s, y: (bx * sa + by * ca) / s,
        dx: (off.x * d[0] + off.y * d[1]) / s, dy: (off.x * n[0] + off.y * n[1]) / s,
        dashes: (L.dashLengths || L.dashes || []).map((v) => v / s),
      };
    }),
  };
}

/**
 * Varlığın tanım çizgileri; DXF'te tanım çizgisi olmayan desenli taramada (elle kurulmuş varlık) yerleşik desen
 * adı, ölçeği (DXF 41) ve açısıyla (DXF 52) üretilir.
 */
export function defLinesOf(e) {
  if (e?.definitionLines?.length) return e.definitionLines;
  const p = BUILTIN_PATTERNS.get(String(e?.patternName || '').toUpperCase());
  if (!p?.lines?.length) return [];
  return patternToDefLines(p, { scale: +e.patternScale > 0 ? +e.patternScale : 1, angle: +e.patternAngle || 0, origin: e._hatchOrigin });
}

/** Tanım çizgilerini 2B afin matrisle dünya koordinatına taşır (blok içi tarama, OCS aynası): m = [a,b,c,d,e,f] */
export function transformDefLines(lines, m) {
  if (!lines?.length) return [];
  const [m0, m1, m2, m3, m4, m5] = m || [1, 0, 0, 1, 0, 0];
  return lines.map((L) => {
    const a = L.angle || 0, dx = Math.cos(a), dy = Math.sin(a);
    const Dx = m0 * dx + m2 * dy, Dy = m1 * dx + m3 * dy, f = Math.hypot(Dx, Dy) || 1;
    const b = L.base || { x: 0, y: 0 }, o = L.offset || { x: 0, y: 0 };
    return {
      angle: Math.atan2(Dy, Dx),
      base: { x: m0 * b.x + m2 * b.y + m4, y: m1 * b.x + m3 * b.y + m5 },
      offset: { x: m0 * o.x + m2 * o.y, y: m1 * o.x + m3 * o.y },
      dashes: (L.dashLengths || L.dashes || []).map((v) => v * f),
    };
  });
}

// ============================================================ halka işlemleri (adalar)
/** Nokta halkanın içinde mi (çift-tek) */
export function pointInRing(x, y, r) {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Halkanın işaretli alanı (CCW > 0) */
export function ringArea(r) {
  let a = 0; const x0 = r[0], y0 = r[1];
  for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; a += (r[i] - x0) * (r[j + 1] - y0) - (r[j] - x0) * (r[i + 1] - y0); }
  return a / 2;
}
function ringBox(r) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < r.length; i += 2) { const x = r[i], y = r[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
}
/** Halka i, halka j'nin içinde mi: i'nin j sınırında olmayan bir noktasıyla (en çok 3 köşe + kenar ortası denenir) */
function ringInside(ri, rj, bi, bj) {
  if (bi[0] < bj[0] || bi[1] < bj[1] || bi[2] > bj[2] || bi[3] > bj[3]) return false;
  const cand = [];
  for (let k = 0; k < Math.min(ri.length, 6); k += 2) cand.push([ri[k], ri[k + 1]]);
  if (ri.length >= 4) cand.push([(ri[0] + ri[2]) / 2, (ri[1] + ri[3]) / 2]);
  let yes = 0, no = 0;
  for (const [x, y] of cand) (pointInRing(x, y, rj) ? yes++ : no++);
  return yes > no;
}

/** X boyunca süpürme: yalnız kutuları çakışan halka çiftlerini incele. */
export function visitRingPairs(boxes, visit) {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a][0] - boxes[b][0]);
  const active = [];
  for (const i of order) {
    const b = boxes[i];
    let n = 0;
    for (const j of active) {
      const a = boxes[j];
      if (a[2] < b[0]) continue;
      active[n++] = j;
      if (a[1] <= b[3] && a[3] >= b[1]) visit(i, j);
    }
    active.length = n;
    active.push(i);
  }
}

/** Halkaların iç içelik derinliği (0 = en dış; 1 = ada; 2 = adanın içindeki ada …) */
export function ringDepths(rings) {
  const n = rings.length, boxes = rings.map(ringBox), d = new Array(n).fill(0);
  visitRingPairs(boxes, (i, j) => {
    if (ringInside(rings[i], rings[j], boxes[i], boxes[j])) d[i]++;
    if (ringInside(rings[j], rings[i], boxes[j], boxes[i])) d[j]++;
  });
  return d;
}

/**
 * Ada algılama biçimi (HATCH DXF 75 / HPISLANDDETECTION): 0 Normal (çift-tek, tüm halkalar),
 * 1 Dış (yalnız en dış alan: derinlik ≤ 1), 2 Yok say (yalnız en dış halkalar).
 */
export function selectRingsByStyle(rings, style) {
  if (!style || !rings || rings.length < 2) return rings;
  const d = ringDepths(rings);
  return rings.filter((_, i) => (style === 2 ? d[i] === 0 : d[i] <= 1));
}

/**
 * "Ayrı taramalar" (HATCHEDIT): her çift derinlikli halka, kendi içindeki doğrudan (bir derin) adalarıyla bir grup.
 * @returns {number[][]} halka sıra numarası grupları
 */
export function separateRingGroups(rings, style = 0) {
  const n = rings.length;
  if (n < 2) return n ? [[0]] : [];
  const boxes = rings.map(ringBox), d = ringDepths(rings);
  const groups = [];
  const owner = new Map();
  // Dış/Yok say kipinde gizlenen yollar da kendi dış sınırında kalır (sonraki HATCHEDIT için).
  const root = (i) => d[i] === 0 || (!style && d[i] % 2 === 0);
  rings.forEach((_, i) => { if (root(i)) { owner.set(i, groups.length); groups.push([i]); } });
  rings.forEach((_, i) => {
    if (root(i)) return;
    let best = -1;
    const parentDepth = style ? 0 : d[i] - 1;
    for (let j = 0; j < n; j++) if (d[j] === parentDepth && ringInside(rings[i], rings[j], boxes[i], boxes[j])) { best = j; break; }
    if (best >= 0) groups[owner.get(best)].push(i); else groups.push([i]);
  });
  return groups;
}

/** Bölgenin (çift-tek) içinde bir nokta: birkaç yatay tarama çizgisinde en geniş iç aralığın ortası */
export function interiorPoint(rings) {
  const rs = (rings || []).filter((r) => r && r.length >= 6);
  if (!rs.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rs) { const b = ringBox(r); x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
  let best = null, bw = 0;
  for (const f of [0.5, 0.37, 0.63, 0.25, 0.75, 0.13, 0.87, 0.05, 0.95]) {
    const y = y0 + (y1 - y0) * f;
    const xs = [];
    for (const r of rs) for (let i = 0, n = r.length; i < n; i += 2) {
      const j = (i + 2) % n, ya = r[i + 1], yb = r[j + 1];
      if ((ya > y) !== (yb > y)) xs.push(r[i] + ((y - ya) * (r[j] - r[i])) / (yb - ya));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) { const w = xs[k + 1] - xs[k]; if (w > bw) { bw = w; best = [(xs[k] + xs[k + 1]) / 2, y]; } }
    if (best && bw > (x1 - x0) * 0.2) break;
  }
  return best;
}

// ============================================================ desen çizgisi üretimi (kırpma + kesik)
/**
 * Tek bir desen çizgisi ailesini halkalarla (çift-tek) kırpar ve kesik desenini uygular.
 * Yöntem (ezdxf hatching.py fikri): çizgi normali n boyunca uzaklık d(p) = (p − base)·n; k. çizgi d = k·adım'dadır.
 * Her kenar yalnız [min(dA,dB), max(dA,dB)) aralığına düşen k değerlerini keser (yarı açık kural: tepe noktasından
 * geçen çizgide yerel uçta 0 ya da 2, geçişte 1 kesişim — çift-tek sayımı bozulmaz). Kesişim t değerleri sıra başına
 * sıralanıp (t0,t1), (t2,t3) … iç parçalar olarak eşlenir.
 * @param {number[][]} rings düz halkalar [x0,y0,x1,y1,…]
 * @param {{angle:number, base:{x,y}, offset:{x,y}, dashes?:number[], dashLengths?:number[]}} L
 * @param {{dashed?:boolean, maxLines?:number, maxSegs?:number, out?:number[][], clip?:number[]|null}} o
 *   clip: [x0,y0,x1,y1] — yalnız bu pencereye düşen çizgiler üretilir (sınırlar pencere içindeki çizgi sayısına uygulanır)
 * @returns {{segs:number[][], lines:number, step:number, period:number, skipped?:string, truncated?:boolean}}
 *   segs: [ax, ay, bx, by] (nokta için a = b)
 */
export function familySegments(rings, L, { dashed = true, maxLines = 20000, maxSegs = 500000, out = [], view = null, clip = view } = {}) {
  const a = L.angle || 0, dx = Math.cos(a), dy = Math.sin(a);
  let nx = -dy, ny = dx;
  const ox = L.offset?.x || 0, oy = L.offset?.y || 0;
  let step = ox * nx + oy * ny;
  const dashes = L.dashes || L.dashLengths || [];
  const period = dashes.reduce((s, v) => s + Math.abs(v), 0);
  const res = { segs: out, lines: 0, step: Math.abs(step), period };
  if (!(Math.abs(step) > 0) || !Number.isFinite(step) || !rings?.length) { res.skipped = 'spacing'; return res; }
  if (step < 0) { nx = -nx; ny = -ny; step = -step; }
  const along = ox * dx + oy * dy; // komşu çizginin evre kayması (dx)
  const bx = L.base?.x || 0, by = L.base?.y || 0;
  // köşe uzaklıkları (her köşe için bir kez: ortak köşeyi paylaşan iki kenar aynı değeri görür)
  let dmin = Infinity, dmax = -Infinity;
  const D = rings.map((r) => {
    const d = new Float64Array(r.length / 2);
    for (let i = 0, k = 0; i < r.length; i += 2, k++) { const v = (r[i] - bx) * nx + (r[i + 1] - by) * ny; d[k] = v; if (v < dmin) dmin = v; if (v > dmax) dmax = v; }
    return d;
  });
  if (clip) { // pencerenin çizgi normali boyunca aralığı
    const q = [0, 2].flatMap((i) => [1, 3].map((j) => (clip[i] - bx) * nx + (clip[j] - by) * ny));
    dmin = Math.max(dmin, Math.min(...q)); dmax = Math.min(dmax, Math.max(...q));
  }
  const k0 = Math.ceil(dmin / step), k1 = Math.ceil(dmax / step) - 1;
  if (dmin > dmax) return res;
  if (!Number.isFinite(k0) || !Number.isFinite(k1)) { res.skipped = 'precision'; return res; }
  if (!(k1 >= k0)) return res;
  res.lines = k1 - k0 + 1;
  if (res.lines > maxLines) { res.skipped = 'dense'; return res; }
  // k++ güvenli tamsayı aralığının dışında ilerlemeyebilir (uzak orijin, çok küçük adım).
  if (!Number.isSafeInteger(k0) || !Number.isSafeInteger(k1)) { res.skipped = 'precision'; return res; }
  const buckets = new Array(res.lines);
  let crossings = 0;
  for (const [ri, r] of rings.entries()) {
    const d = D[ri], m = d.length;
    for (let i = 0; i < m; i++) {
      const j = i + 1 === m ? 0 : i + 1;
      const da = d[i], db = d[j];
      if (da === db) continue;
      const lo = da < db ? da : db, hi = da < db ? db : da;
      const ka = Math.max(k0, Math.ceil(lo / step)), kb = Math.min(k1, Math.ceil(hi / step) - 1);
      if (kb < ka) continue;
      // Çok adalı bir taramada parça bütçesi aşılmadan önce kesişim listeleri belleği tüketebilir.
      crossings += kb - ka + 1;
      if (crossings > 2 * maxSegs + 2 * maxLines) { res.truncated = true; return res; }
      const ax = r[2 * i], ay = r[2 * i + 1], ex = r[2 * j] - ax, ey = r[2 * j + 1] - ay, dd = db - da;
      for (let k = ka; k <= kb; k++) {
        const lam = (k * step - da) / dd;
        const px = ax + ex * lam, py = ay + ey * lam;
        const t = (px - bx) * dx + (py - by) * dy - k * along;
        (buckets[k - k0] ||= []).push(t);
      }
    }
  }
  const dashRequested = dashed && period > 0 && dashes.some((v) => v < 0);
  const coord = Math.max(Math.abs(rings[0][0]), Math.abs(rings[0][1]));
  const useDash = dashRequested && period > Number.EPSILON * coord;
  if (dashRequested && !useDash) res.simplified = true;
  let budget = maxSegs - out.length;
  for (let q = 0; q < buckets.length; q++) {
    const ts = buckets[q];
    if (!ts || ts.length < 2) continue;
    ts.sort((u, v) => u - v);
    const k = q + k0;
    // çizginin kendi orijini: base + k·offset (normal çevrilse de adım = offset·n > 0 olduğundan k. çizgi budur)
    const lx = bx + k * ox, ly = by + k * oy;
    for (let i = 0; i + 1 < ts.length; i += 2) {
      let t0 = ts[i], t1 = ts[i + 1];
      if (clip) { // çizginin pencere içindeki aralığı
        if (Math.abs(dx) > 1e-12) { const u = (clip[0] - lx) / dx, v = (clip[2] - lx) / dx; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); }
        if (Math.abs(dy) > 1e-12) { const u = (clip[1] - ly) / dy, v = (clip[3] - ly) / dy; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); }
      }
      if (!(t1 > t0)) continue;
      if (!useDash) {
        if (budget-- <= 0) { res.truncated = true; return res; }
        out.push([lx + dx * t0, ly + dy * t0, lx + dx * t1, ly + dy * t1]);
        continue;
      }
      // kesik desen: evre çizgi orijininden (t = 0) başlar
      if (((t1 - t0) / period) * dashes.length > budget) { res.truncated = true; return res; }
      let c = Math.floor(t0 / period) * period;
      if (!Number.isFinite(c)) { res.truncated = true; return res; }
      while (c < t1) {
        for (let e = 0; e < dashes.length; e++) {
          const v = dashes[e], len = Math.abs(v);
          // Büyük boyuna kayma (k·offset) yüzünden kesik boyu bu noktada temsil edilemeyebilir.
          if (len && c + len === c) { res.truncated = true; return res; }
          if (v > 0) {
            const u0 = c > t0 ? c : t0, u1 = c + len < t1 ? c + len : t1;
            if (u1 > u0) {
              if (budget-- <= 0) { res.truncated = true; return res; }
              out.push([lx + dx * u0, ly + dy * u0, lx + dx * u1, ly + dy * u1]);
            }
          } else if (v === 0 && c >= t0 && c <= t1) {
            if (budget-- <= 0) { res.truncated = true; return res; }
            const x = lx + dx * c, y = ly + dy * c;
            out.push([x, y, x, y]);
          }
          c += len;
          if (c >= t1) break;
        }
      }
    }
  }
  return res;
}

/**
 * Tüm aileler: desen çizgi parçaları (PDF, R12 DXF, PATLAT).
 * @param {{minStep?:number, k?:number, dashed?:boolean, maxLines?:number, maxSegs?:number}} o
 *   k·adım < minStep olan (kâğıtta/ekranda ayırt edilemeyecek kadar sık) aileler atlanır
 */
export function patternSegments(rings, lines, { k = 1, minStep = 0, dashed = true, maxLines = 20000, maxSegs = 500000, view = null } = {}) {
  const out = [];
  for (const L of lines || []) {
    const ox = L.offset?.x || 0, oy = L.offset?.y || 0, a = L.angle || 0;
    const step = Math.abs(-Math.sin(a) * ox + Math.cos(a) * oy);
    if (!(step > 0) || step * k < minStep) continue;
    const r = familySegments(rings, L, { dashed, maxLines, maxSegs, out, view });
    if (r.truncated) break;
  }
  return out;
}

// ============================================================ gradyan
/** AutoCAD gradyan adları (GFNAME 1…9 sırası) */
export const GRADIENT_NAMES = ['LINEAR', 'CYLINDER', 'INVCYLINDER', 'SPHERICAL', 'INVSPHERICAL', 'HEMISPHERICAL', 'INVHEMISPHERICAL', 'CURVED', 'INVCURVED'];
export const GRADIENT_LABELS = { LINEAR: t('Doğrusal'), CYLINDER: t('Silindir'), INVCYLINDER: t('Ters silindir'), SPHERICAL: t('Küresel'), INVSPHERICAL: t('Ters küresel'), HEMISPHERICAL: t('Yarım küre'), INVHEMISPHERICAL: t('Ters yarım küre'), CURVED: tc('degrade', 'Eğri'), INVCURVED: t('Ters eğri') };
export function normalizeGradientName(s) {
  const k = String(s || '').toUpperCase().replace(/[^A-Z]/g, '');
  return GRADIENT_NAMES.includes(k) ? k : 'LINEAR';
}

export const hexToRgbArr = (hex) => { const n = parseInt(String(hex || '#000000').replace('#', '').padEnd(6, '0').slice(0, 6), 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
export const rgbArrToHex = (c) => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
export const rgbArrToInt = (c) => ((Math.round(c[0]) & 255) << 16) | ((Math.round(c[1]) & 255) << 8) | (Math.round(c[2]) & 255);
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/**
 * Tek renkli gradyanın ikinci rengi (GFCLRLUM / DXF 462): 0 = siyah (koyu ton), 0,5 = rengin kendisi, 1 = beyaz (açık ton).
 * Varsayım: AutoCAD "Shade ↔ Tint" kaydırıcısının doğrusal karışım olduğu kabul edilmiştir.
 */
export function tintColor(c, tint) {
  const t = clamp01(tint);
  return t < 0.5 ? mix([0, 0, 0], c, t * 2) : mix(c, [255, 255, 255], (t - 0.5) * 2);
}

/** Gradyan renk kaydı (DXF 63/421 · DWG) → [r,g,b] */
function gradColor(g) {
  if (!g) return null;
  if (typeof g === 'string') return hexToRgbArr(g);
  const rgb = g.rgb ?? g.color;
  if (Number.isFinite(rgb)) {
    const method = rgb >>> 24;
    if (method === 0xc3) return hexToRgbArr(ACI[rgb & 255] || '#ffffff');
    return [(rgb >> 16) & 255, (rgb >> 8) & 255, rgb & 255];
  }
  if (g.colorIndex >= 1 && g.colorIndex <= 255) return hexToRgbArr(ACI[g.colorIndex]);
  return null;
}

/**
 * HATCH varlığının gradyan tanımı (libredwg alan adları: gradientFlag, gradientName, gradientRotation (rad),
 * gradientDefinition (kayma 0…1), colorTint, gradientColorFlag (1 = tek renk), gradientColors [{rgb, colorIndex}]).
 * @returns {{name:string, angle:number, shift:number, one:boolean, tint:number, c1:number[], c2:number[]}|null}
 */
export function gradientSpec(e, fallbackHex = '#2f6fbf') {
  if (!e || !(e.gradientFlag > 0)) return null;
  const cols = (e.gradientColors || []).map(gradColor).filter(Boolean);
  const c1 = cols[0] || hexToRgbArr(fallbackHex);
  const one = e.gradientColorFlag === 1 || cols.length < 2;
  const tint = e.colorTint == null ? 1 : clamp01(e.colorTint);
  return { name: normalizeGradientName(e.gradientName), angle: +e.gradientRotation || 0, shift: clamp01(e.gradientDefinition), one, tint, c1, c2: one ? tintColor(c1, tint) : cols[1] };
}

/**
 * Gradyan boyası (dünya koordinatı): ekran (canvas), PDF (ShadingType 2/3) ve dışa aktarımlar için ortak tanım.
 * Gradyan çerçevesi: u = (cos θ, sin θ), v = (−sin θ, cos θ); sınırın u/v kutusu [u0,u1]×[v0,v1].
 * Kayma (DXF 461, "Ortalanmış" kapalı = 1): odak u yönünde −¼, v yönünde +¼ genişlik kayar (sola-yukarı, AutoCAD görünümüne yakın).
 *  LINEAR  u0→u1: c1 → c2 (orta ton kaymayla m = ½ − ¼·kayma noktasında)
 *  CYLINDER u0→u1: c1 → c2 (m) → c1 · SPHERICAL: odaktan R'ye c2 → c1 · HEMISPHERICAL: odak alt kenarda (v0)
 *  CURVED  v0→v1: c1 → c2, f(x) = 1 − (1 − x)² eğrisiyle · INV*: renkler yer değiştirir.
 * @returns {{type:'linear', x0,y0,x1,y1, stops:[number, number[]][]}|{type:'radial', cx,cy,r, stops}|null}
 */
export function gradientPaint(rings, g) {
  if (!g || !rings?.length) return null;
  const th = g.angle || 0, ux = Math.cos(th), uy = Math.sin(th), vx = -uy, vy = ux;
  let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i += 2) {
    const u = r[i] * ux + r[i + 1] * uy, v = r[i] * vx + r[i + 1] * vy;
    if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v;
  }
  if (!Number.isFinite(u0)) return null;
  const inv = g.name.startsWith('INV');
  const A = inv ? g.c2 : g.c1, B = inv ? g.c1 : g.c2;
  const s = clamp01(g.shift);
  const m = 0.5 - 0.25 * s;
  const xy = (u, v) => [u * ux + v * vx, u * uy + v * vy];
  const um = u0 + (u1 - u0) * m, vm = (v0 + v1) / 2, vmS = v0 + (v1 - v0) * (0.5 + 0.25 * s);
  const farR = (cu, cv) => Math.max(Math.hypot(u0 - cu, v0 - cv), Math.hypot(u1 - cu, v0 - cv), Math.hypot(u0 - cu, v1 - cv), Math.hypot(u1 - cu, v1 - cv)) || 1;
  const base = g.name.replace(/^INV/, '');
  if (base === 'LINEAR' || base === 'CYLINDER') {
    const [x0, y0] = xy(u0, vm), [x1, y1] = xy(u1 === u0 ? u0 + 1 : u1, vm);
    const stops = base === 'LINEAR' ? [[0, A], [m, mix(A, B, 0.5)], [1, B]] : [[0, A], [m, B], [1, A]];
    return { type: 'linear', x0, y0, x1, y1, stops };
  }
  if (base === 'SPHERICAL' || base === 'HEMISPHERICAL') {
    const cv = base === 'SPHERICAL' ? vmS : v0;
    const [cx, cy] = xy(um, cv);
    return { type: 'radial', cx, cy, r: farR(um, cv), stops: [[0, B], [1, A]] };
  }
  // CURVED
  const [x0, y0] = xy(um, v0), [x1, y1] = xy(um, v1 === v0 ? v0 + 1 : v1);
  const stops = [];
  for (let i = 0; i <= 8; i++) { const x = i / 8; stops.push([x, mix(A, B, 1 - (1 - x) ** 2)]); }
  return { type: 'linear', x0, y0, x1, y1, stops };
}

/** Durak listesinde t (0…1) konumundaki renk */
export function gradientColorAt(stops, t) {
  if (!stops?.length) return [0, 0, 0];
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [p, c] = stops[i], [q, d] = stops[i - 1];
    if (t <= p) return p > q ? mix(d, c, (t - q) / (p - q)) : c;
  }
  return stops[stops.length - 1][1];
}

const pn = (v) => (Math.abs(v) < 1e-9 ? '0' : String(+(+v).toFixed(4)));
/**
 * PDF gölgeleme sözlüğü (PDF 1.4 başv. 4.6.3): doğrusal → ShadingType 2 (eksenel), dairesel → ShadingType 3,
 * renk durakları FunctionType 3 (birleştirme) içinde FunctionType 2 (doğrusal ara değer, N = 1) parçalarıyla.
 * X, Y: dünya → sayfa (pt) dönüşümü. mono: renkler gri tona (ITU-R BT.601 parlaklık katsayıları) çevrilir.
 */
export function pdfShading(gp, X, Y, mono = false) {
  if (!gp?.stops?.length) return null;
  const col = (c) => {
    const g = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const v = mono ? [g, g, g] : c;
    return `[${v.map((x) => pn(Math.min(255, Math.max(0, x)) / 255)).join(' ')}]`;
  };
  const st = [];
  for (const [t, c] of gp.stops) { const tt = Math.min(1, Math.max(0, t)); if (st.length && tt <= st[st.length - 1][0] + 1e-9) { st[st.length - 1] = [st[st.length - 1][0], c]; continue; } st.push([tt, c]); }
  if (st[0][0] > 0) st.unshift([0, st[0][1]]);
  if (st[st.length - 1][0] < 1) st.push([1, st[st.length - 1][1]]);
  if (st.length < 2) st.push([1, st[0][1]]);
  const fns = [], bounds = [], enc = [];
  for (let i = 0; i + 1 < st.length; i++) {
    fns.push(`<< /FunctionType 2 /Domain [0 1] /C0 ${col(st[i][1])} /C1 ${col(st[i + 1][1])} /N 1 >>`);
    if (i) bounds.push(pn(st[i][0]));
    enc.push('0 1');
  }
  const fn = fns.length === 1 ? fns[0] : `<< /FunctionType 3 /Domain [0 1] /Functions [${fns.join(' ')}] /Bounds [${bounds.join(' ')}] /Encode [${enc.join(' ')}] >>`;
  if (gp.type === 'linear') return `<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [${[X(gp.x0), Y(gp.y0), X(gp.x1), Y(gp.y1)].map(pn).join(' ')}] /Function ${fn} /Extend [true true] >>`;
  const cx = X(gp.cx), cy = Y(gp.cy), r = Math.hypot(X(gp.cx + gp.r) - cx, Y(gp.cy) - Y(gp.cy)) || Math.abs(Y(gp.cy + gp.r) - cy);
  return `<< /ShadingType 3 /ColorSpace /DeviceRGB /Coords [${[cx, cy, 0, cx, cy, r].map(pn).join(' ')}] /Function ${fn} /Extend [true true] >>`;
}

/**
 * DXF 2004 gradyan grup kodları (HATCH tohum noktalarından sonra), ezdxf gradient.py sırası:
 * 450 (1 gradyan) · 451 (0, ayrılmış) · 460 açı (rad) · 461 kayma · 452 tek renk · 462 ton · 453 renk sayısı (2) ·
 * her renk için 463 (değer) + 421 (gerçek renk 0x00RRGGBB) · 470 ad.
 * @returns {[number, number|string, 'i'|'f'|'s'][]}
 */
export function gradientDxfPairs(e) {
  const g = gradientSpec(e);
  if (!g) return [];
  return [
    [450, 1, 'i'], [451, 0, 'i'], [460, g.angle, 'f'], [461, g.shift, 'f'], [452, g.one ? 1 : 0, 'i'], [462, g.tint, 'f'], [453, 2, 'i'],
    [463, 0, 'f'], [421, rgbArrToInt(g.c1), 'i'], [463, 1, 'f'], [421, rgbArrToInt(g.c2), 'i'], [470, g.name, 's'],
  ];
}

// ============================================================ HATCH varlığı kurulumu
/**
 * Tarama varlığı alanları (DXF/libredwg adlarıyla). Desen türleri:
 *   kind 'solid' · 'gradient' · 'user' (kullanıcı tanımlı: aralık + çift) · 'pattern' (kütüphane/.PAT deseni)
 * @param {object} o
 * @param {object[]} o.paths sınır yolları (boundaryPaths)
 * @param {string} [o.kind]
 * @param {{name:string, lines:object[]}} [o.pattern] kind 'pattern' için desen
 * @param {boolean} [o.custom] desen yerleşik değil (DXF 76 = 2 özel)
 * @param {number} [o.scale] desen ölçeği (user: aralık)
 * @param {number} [o.angle] derece
 * @param {{x:number,y:number}} [o.origin] desen orijini
 * @param {boolean} [o.double] kullanıcı tanımlı çift tarama (DXF 77)
 * @param {number} [o.style] ada algılama 0/1/2 (DXF 75)
 * @param {object} [o.gradient] {name, angle (derece), centered, one, tint, color1 '#hex', color2 '#hex'}
 */
export function hatchFields(o) {
  const paths = o.paths || [];
  const angDeg = +o.angle || 0, a = angDeg * D2R;
  const origin = o.origin && Number.isFinite(o.origin.x) && Number.isFinite(o.origin.y) ? { x: +o.origin.x, y: +o.origin.y } : null;
  const f = {
    type: 'HATCH', associativity: o.assoc ? 1 : 0, numberOfBoundaryPaths: paths.length, boundaryPaths: paths,
    hatchStyle: [0, 1, 2].includes(+o.style) ? +o.style : 0, extrusionDirection: { x: 0, y: 0, z: 1 },
  };
  const kind = o.kind || 'pattern';
  if (kind === 'solid' || kind === 'gradient' || (kind === 'pattern' && o.pattern?.name === 'SOLID')) {
    Object.assign(f, { patternName: 'SOLID', solidFill: 1, patternType: 1, patternAngle: 0, patternScale: 1, numberOfDefinitionLines: 0, definitionLines: [] });
    if (kind === 'gradient') {
      const g = o.gradient || {};
      const c1 = hexToRgbArr(g.color1 || '#2f6fbf');
      const one = !!g.one;
      const tint = g.tint == null ? 1 : clamp01(g.tint);
      const c2 = one ? tintColor(c1, tint) : hexToRgbArr(g.color2 || '#ffffff');
      Object.assign(f, {
        gradientFlag: 1, gradientName: normalizeGradientName(g.name), gradientRotation: ((+g.angle || 0) * D2R), gradientDefinition: g.centered === false ? 1 : 0,
        colorTint: tint, gradientColorFlag: one ? 1 : 0, numberOfColors: 2, gradientColors: [{ reservedData: 0, rgb: rgbArrToInt(c1) }, { reservedData: 1, rgb: rgbArrToInt(c2) }],
      });
    }
  } else if (kind === 'user') {
    const sp = +o.scale > 0 ? +o.scale : 1;
    const lines = userDefLines({ spacing: sp, angle: a, origin, double: !!o.double });
    Object.assign(f, { patternName: '_USER', solidFill: 0, patternType: 0, patternAngle: a, patternScale: sp, patternDouble: !!o.double, numberOfDefinitionLines: lines.length, definitionLines: lines });
  } else {
    const pat = o.pattern || BUILTIN_PATTERNS.get('ANSI31');
    const sc = +o.scale > 0 ? +o.scale : 1;
    const lines = patternToDefLines(pat, { scale: sc, angle: a, origin });
    Object.assign(f, { patternName: pat.name, solidFill: 0, patternType: o.custom ? 2 : 1, patternAngle: a, patternScale: sc, numberOfDefinitionLines: lines.length, definitionLines: lines });
  }
  if (origin) f._hatchOrigin = origin;
  return f;
}

/**
 * Desen orijini. Başka programdan gelen taramada orijin yalnız çizgi tabanlarına işlenmiştir: desen (kullanıcı tanımlı ya da
 * kütüphanedeki tanımın aynısı) bütün çizgilerde aynı kadar kaymışsa o kayma orijindir; bilinemiyorsa null.
 */
export function hatchOriginOf(e, libs = []) {
  if (e?._hatchOrigin) return e._hatchOrigin;
  const D = e?.definitionLines;
  if (!D?.length || e.solidFill === 1) return null;
  const user = e.patternType === 0 || /^_USER$/i.test(e.patternName || ''), scale = +e.patternScale > 0 ? +e.patternScale : 1, angle = +e.patternAngle || 0;
  const R = user ? userDefLines({ spacing: scale, angle, double: D.length === 2 }) : patternToDefLines(findPattern(e.patternName, ...libs), { scale, angle });
  if (R.length !== D.length) return null;
  const o = { x: (D[0].base?.x || 0) - R[0].base.x, y: (D[0].base?.y || 0) - R[0].base.y };
  const tol = 1e-5 * Math.max(...R.map((L) => Math.hypot(L.offset.x, L.offset.y))) + 1e-12 * (Math.abs(o.x) + Math.abs(o.y));
  const far = (p, q, x = 0, y = 0) => !(Math.hypot((p?.x || 0) - q.x - x, (p?.y || 0) - q.y - y) <= tol);
  // eşit aralıklı kullanıcı çizgilerinde adımın yönü fark etmez (aynalanmış tarama)
  const farStep = (p, q) => far(p, q) && !(user && !far({ x: -(p?.x || 0), y: -(p?.y || 0) }, q));
  if (D.some((L, i) => farStep(L.offset, R[i].offset) || far(L.base, R[i].base, o.x, o.y))) return null;
  return Math.hypot(o.x, o.y) <= tol ? null : o;
}

/** Varlıktan tarama ayarları (HATCHEDIT diyaloğunun başlangıç değerleri) */
export function hatchSettingsOf(e, libs = []) {
  const g = gradientSpec(e), origin = g ? e._hatchOrigin || null : hatchOriginOf(e, libs);
  const base = { style: +e.hatchStyle || 0, assoc: !!(e._hassoc || e._hsrc), origin };
  if (g) return { ...base, kind: 'gradient', gradient: { name: g.name, angle: +(g.angle * R2D).toFixed(6), centered: g.shift < 0.5, one: g.one, tint: g.tint, color1: rgbArrToHex(g.c1), color2: rgbArrToHex(g.c2) } };
  if (e.solidFill === 1 || /^SOLID$/i.test(e.patternName || '')) return { ...base, kind: 'solid' };
  const angle = +((+e.patternAngle || 0) * R2D).toFixed(6), scale = +e.patternScale > 0 ? +e.patternScale : 1;
  if (e.patternType === 0 || /^_USER$/i.test(e.patternName || '')) {
    return { ...base, kind: 'user', scale, angle, double: !!e.patternDouble || (e.definitionLines?.length === 2) };
  }
  // çizimdeki tanım çizgileri esas alınır (ör. inç tabanlı acad.pat deseni aynı adlı mm deseniyle karıştırılmaz)
  const lib = findPattern(e.patternName, ...libs);
  const drawn = e.definitionLines?.length ? patternFromDefLines(e.definitionLines, { name: e.patternName || 'DESEN', scale, angle: (+e.patternAngle || 0), origin }) : null;
  return { ...base, kind: 'pattern', patternName: String(e.patternName || 'ANSI31').toUpperCase(), pattern: drawn || lib, drawn, known: !!lib, scale, angle };
}
