// Sahte renk (false colour): hesap ızgarası değerlerinin renge eşlenmesi — doğrusal / logaritmik ölçek, sürekli ya da
// kademeli (bant) gösterim, lejant ve değer ölçeği; 2B çizim nesneleri (gerçek renkli SOLID hücreleri + lejant),
// raster görüntü (PNG, IMAGE nesnesi için), 3B yüzey ağları (köşe renkleri). DOM ve three.js kullanmaz.
//
// Eşleme:  t = (v − vmin) / (vmax − vmin)                    (doğrusal)
//          t = (ln v − ln vmin) / (ln vmax − ln vmin)         (logaritmik; vmin > 0)
//          t ∈ [0, 1] kırpılır; kademeli gösterimde bant b = ⌊t·n⌋ (0…n−1), renk bandın ortasından: (b + ½)/n.
//          Düzey listesiyle (ör. eş aydınlık düzeyleri L1 < L2 < …) bant = v'den küçük ya da eşit düzey sayısı.
// Paletler algısal olarak düzgün açık paletlerin (viridis, cividis, inferno — matplotlib, CC0) kontrol noktalarından
// sRGB'de doğrusal enterpolasyonla elde edilir; "gri" ve "gökkuşağı" genel amaçlıdır. Gökkuşağı algısal olarak düzgün
// değildir; renk körlüğüne duyarlı sunumda viridis / cividis önerilir.
import { zlibSync, deflateSync } from 'three/examples/jsm/libs/fflate.module.js';
import { inflateLimited, INFLATE_LIMITS, InflateLimitError } from '../inflatesafe.js';
import { decimalSep, getOutLang, t, tOut } from '../i18n.js';

// ------------------------------------------------------------------ paletler

const hex3 = (s) => [parseInt(s.slice(1, 3), 16), parseInt(s.slice(3, 5), 16), parseInt(s.slice(5, 7), 16)];
/** Palet kontrol noktaları (eşit aralıklı, 0 → 1) */
export const PALETTES = {
  viridis: ['#440154', '#482878', '#3e4989', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#fde725'].map(hex3),
  cividis: ['#00224e', '#123570', '#3b496c', '#575d6d', '#707173', '#8a8779', '#a69d75', '#c4b56c', '#fee838'].map(hex3),
  inferno: ['#000004', '#1b0c41', '#4a0c6b', '#781c6d', '#a52c60', '#cf4446', '#ed6925', '#fb9b06', '#fcffa4'].map(hex3),
  gri: ['#101010', '#f0f0f0'].map(hex3),
  gokkusagi: ['#2c00c8', '#0050ff', '#00b4ff', '#00d28c', '#64e600', '#e6e600', '#ffa000', '#ff3c00', '#d20000'].map(hex3),
};
export const PALETTE_LABELS = { viridis: t('Viridis (algısal düzgün)'), cividis: t('Cividis (renk körlüğüne uygun)'), inferno: 'Inferno', gri: t('Gri tonlama'), gokkusagi: t('Gökkuşağı (klasik)') };

/** Palette t ∈ [0,1] → [r, g, b] (0…255 tam sayı) */
export function colorAt(palette, t) {
  const P = Array.isArray(palette) ? palette : PALETTES[palette] || PALETTES.viridis;
  if (!Number.isFinite(t)) t = 0;
  t = Math.min(1, Math.max(0, t));
  const f = t * (P.length - 1), i = Math.min(P.length - 2, Math.floor(f)), u = f - i;
  const a = P[i], b = P[i + 1];
  return [Math.round(a[0] + (b[0] - a[0]) * u), Math.round(a[1] + (b[1] - a[1]) * u), Math.round(a[2] + (b[2] - a[2]) * u)];
}
export const rgbInt = (c) => ((c[0] & 255) << 16) | ((c[1] & 255) << 8) | (c[2] & 255);
export const rgbHex = (c) => '#' + rgbInt(c).toString(16).padStart(6, '0');

// ------------------------------------------------------------------ ölçek

/** 1–2–5 × 10ⁿ "yuvarlak" adım */
export function niceStep(raw) {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw * 0.999) || 10 * p;
}

/**
 * Değer → renk ölçeği.
 * @param {{min:number, max:number, mode?:'linear'|'log', steps?:number, levels?:number[], palette?:string|number[][], quant?:number}} o
 *   steps > 0: kademeli (n bant); levels: açık bant sınırları (artan); quant: sürekli gösterimde 2B SOLID hücreleri için renk kademesi (varsayılan 64)
 */
export function makeScale(o = {}) {
  const mode = o.mode === 'log' ? 'log' : 'linear';
  let min = +o.min, max = +o.max;
  if (!Number.isFinite(min)) min = 0;
  if (!Number.isFinite(max)) max = min + 1;
  if (mode === 'log') {
    if (!(max > 0)) max = 1;
    if (!(min > 0)) min = max / 1000;
  }
  // Ters girilmiş sınırlar (alt ≥ üst) sessizce [min, min+1]'e daraltılmaz: alt < üst ise yer değiştirilir, eşitse
  // aralık genişletilir; her iki durumda S.note kullanıcıya gösterilecek uyarıyı taşır.
  let note = '';
  if (max < min && (mode !== 'log' || max > 0)) { [min, max] = [max, min]; note = t('Ölçek alt sınırı üst sınırdan büyük girildi — sınırlar yer değiştirildi'); }
  if (!(max > min)) { max = min + (mode === 'log' ? min : 1); note = note || t('Ölçek alt ve üst sınırı eşit — aralık genişletildi'); }
  const levels = Array.isArray(o.levels) ? [...new Set(o.levels.map(Number).filter(Number.isFinite))].sort((a, b) => a - b) : null;
  const steps = levels?.length ? levels.length + 1 : Math.max(0, Math.round(+o.steps || 0));
  const palette = o.palette || 'viridis';
  const lmin = mode === 'log' ? Math.log(min) : 0, lspan = mode === 'log' ? Math.log(max) - lmin : 0;
  const toT = (v) => {
    if (!Number.isFinite(v)) return NaN;
    const r = mode === 'log' ? (v > 0 ? (Math.log(v) - lmin) / lspan : 0) : (v - min) / (max - min);
    return Math.min(1, Math.max(0, r));
  };
  /** bant indeksi (kademeli) ya da −1 (sürekli) */
  const band = (v) => {
    if (!Number.isFinite(v)) return -1;
    if (levels?.length) { let b = 0; while (b < levels.length && v >= levels[b]) b++; return b; }
    if (!steps) return -1;
    return Math.min(steps - 1, Math.floor(toT(v) * steps));
  };
  const bandT = (b) => (steps > 1 ? (b + 0.5) / steps : 0.5);
  const quant = Math.max(2, Math.round(+o.quant || 64));
  const S = {
    min, max, mode, steps, levels, palette, quant, note,
    t: toT, band, bandT,
    /** gösterilecek renk [r,g,b] */
    color(v) { const b = band(v); return colorAt(palette, b >= 0 ? bandT(b) : toT(v)); },
    /** 2B hücre anahtarı: kademeli gösterimde bant, süreklide quant kademesi (aynı anahtar = aynı renk) */
    key(v) { const b = band(v); return b >= 0 ? b : Math.min(quant - 1, Math.floor(toT(v) * quant)); },
    keyColor(k) { return colorAt(palette, steps ? bandT(k) : (k + 0.5) / quant); },
    /** t (0…1) → değer (ters eşleme) */
    value(tt) { return mode === 'log' ? Math.exp(lmin + tt * lspan) : min + tt * (max - min); },
  };
  return S;
}

/** Izgara değerlerinden ölçek aralığı: doğrusal [0 | Emin, Emax], logaritmik [en küçük pozitif, Emax] */
export function rangeOf(values, { mode = 'linear', fromZero = true } = {}) {
  let mn = Infinity, mx = -Infinity, mnPos = Infinity;
  for (const v of values) { if (!Number.isFinite(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; if (v > 0 && v < mnPos) mnPos = v; }
  if (!Number.isFinite(mx)) return { min: 0, max: 1 };
  if (mode === 'log') return { min: Number.isFinite(mnPos) ? mnPos : mx / 1000 || 0.001, max: mx > 0 ? mx : 1 };
  return { min: fromZero ? Math.min(0, mn) : mn, max: mx > mn ? mx : mn + 1 };
}

/**
 * Lejant işaretleri [{v, t}] (t: ölçek konumu 0…1). Doğrusal: yuvarlak adımlar; logaritmik: 1–2–5 × 10ⁿ;
 * kademeli: bant sınırları (uçlar dahil).
 */
export function legendTicks(S, count = 6) {
  const out = [];
  const push = (v) => { const tt = S.t(v); if (Number.isFinite(tt) && !out.some((o) => Math.abs(o.t - tt) < 1e-9)) out.push({ v, t: tt }); };
  if (S.levels?.length) { push(S.min); for (const L of S.levels) if (L > S.min && L < S.max) push(L); push(S.max); }
  else if (S.steps) { for (let b = 0; b <= S.steps; b++) push(S.value(b / S.steps)); }
  else if (S.mode === 'log') {
    const d0 = Math.floor(Math.log10(S.min)), d1 = Math.ceil(Math.log10(S.max));
    const mults = d1 - d0 > 3 ? [1] : [1, 2, 5];
    for (let d = d0; d <= d1; d++) for (const m of mults) { const v = m * 10 ** d; if (v >= S.min * (1 - 1e-9) && v <= S.max * (1 + 1e-9)) push(+v.toPrecision(12)); }
    if (out.length < 2) { push(S.min); push(S.max); }
  } else {
    const st = niceStep((S.max - S.min) / Math.max(1, count - 1));
    for (let v = Math.ceil(S.min / st - 1e-9) * st; v <= S.max + st * 1e-9; v += st) push(+v.toPrecision(12));
    if (out.length < 2) { push(S.min); push(S.max); }
  }
  return out.sort((a, b) => a.t - b.t);
}

/**
 * Lejant renk bantları [{t0, t1, c}] (t: ölçek konumu 0…1, c: [r,g,b]). Kademeli gösterimde bant sınırları ölçek
 * üzerindeki gerçek konumlarına (S.t) yerleştirilir — açık düzey listesi düzgün aralıklı değilse bantlar eşit
 * yükseklikte çizilmez, böylece işaretler (legendTicks) renk geçişleriyle çakışır. Sürekli gösterimde n eşit dilim.
 */
export function legendBands(S, n = 48) {
  const out = [];
  if (S.steps) {
    const lv = S.levels?.length ? S.levels : null;
    for (let b = 0; b < S.steps; b++) {
      const t0 = lv ? (b === 0 ? 0 : S.t(lv[b - 1])) : b / S.steps, t1 = lv ? (b === S.steps - 1 ? 1 : S.t(lv[b])) : (b + 1) / S.steps;
      if (t1 - t0 > 1e-12) out.push({ t0, t1, c: colorAt(S.palette, S.bandT(b)) });
    }
  } else for (let b = 0; b < n; b++) out.push({ t0: b / n, t1: (b + 1) / n, c: colorAt(S.palette, (b + 0.5) / n) });
  return out;
}

/**
 * Lejant/etiket sayı biçimi: ≥ 100 tam sayı, ≥ 10 bir ondalık atılır, küçüklerde 2 anlamlı basamak.
 * Ondalık ayırıcı: varsayılan belgenin çıktı dili (lejant, izolüks etiketi, rapor); arayüz metni için { ui: true }.
 */
export function fmtVal(v, { ui = false } = {}) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  const s = a >= 9.95 ? String(Math.round(v)) : a >= 0.995 ? v.toFixed(1) : a === 0 ? '0' : v.toPrecision(2);
  return s.replace('.', ui ? decimalSep() : decimalSep(getOutLang()));
}

// ------------------------------------------------------------------ 2B: SOLID hücreleri + lejant

/**
 * Izgara hücrelerini aynı renkli dikdörtgenlere birleştirir: önce satır boyunca ardışık hücreler, sonra aynı sütun
 * aralığı ve rengi taşıyan alt satır dikdörtgeniyle düşey birleştirme. Hücre: düğüm merkezli sx × sy dikdörtgen.
 * @returns {{i0:number, i1:number, j0:number, j1:number, key:number}[]} (i1, j1 dahil)
 */
export function cellRects(field, S) {
  const { nx, ny, mask, values } = field;
  const rects = [];
  let open = new Map(); // `${i0},${i1},${key}` → rect (önceki satırda açık)
  for (let j = 0; j < ny; j++) {
    const next = new Map();
    let i = 0;
    while (i < nx) {
      const k = j * nx + i;
      if (!mask[k] || !Number.isFinite(values[k])) { i++; continue; }
      const key = S.key(values[k]);
      let i1 = i;
      while (i1 + 1 < nx) { const k2 = j * nx + i1 + 1; if (!mask[k2] || !Number.isFinite(values[k2]) || S.key(values[k2]) !== key) break; i1++; }
      const id = `${i},${i1},${key}`;
      const prev = open.get(id);
      if (prev) { prev.j1 = j; next.set(id, prev); }
      else { const r = { i0: i, i1, j0: j, j1: j, key }; rects.push(r); next.set(id, r); }
      i = i1 + 1;
    }
    open = next;
  }
  return rects;
}

/**
 * 2B sahte renk nesneleri: gerçek renkli SOLID dikdörtgenleri (DXF'e yazılır, 420 grubu) — çizim birimi, hesap çerçevesinde.
 * @param {object} field gridField/evalGrid alanı @param {object} S makeScale
 */
export function falseColorSolids(field, S, { layer = 'E-AYD-RENK' } = {}) {
  const { sx, sy, ox, oy } = field;
  const ents = [];
  for (const r of cellRects(field, S)) {
    const x0 = ox + sx * (r.i0 - 0.5), x1 = ox + sx * (r.i1 + 0.5), y0 = oy + sy * (r.j0 - 0.5), y1 = oy + sy * (r.j1 + 0.5);
    ents.push(solidRect(x0, y0, x1, y1, S.keyColor(r.key), layer));
  }
  return ents;
}
const solidRect = (x0, y0, x1, y1, rgb, layer) => ({
  type: 'SOLID', layer, colorIndex: 257, color: rgbInt(rgb),
  corner1: { x: x0, y: y0, z: 0 }, corner2: { x: x1, y: y0, z: 0 }, corner3: { x: x0, y: y1, z: 0 }, corner4: { x: x1, y: y1, z: 0 },
});
const textEnt = (s, x, y, hgt, layer, { halign = 0, valign = 2, rotation = 0 } = {}) => ({
  type: 'TEXT', layer, colorIndex: 256, text: s, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: hgt, rotation, xScale: 1, halign, valign, styleName: 'Standard',
});

/**
 * Lejant (değer ölçeği) nesneleri: düşey renk çubuğu (kademeli: bant başına bir SOLID; sürekli: 48 dilim), işaret
 * çizgileri ve değerleri, başlık. at: sol alt köşe; width × height çubuk boyutu (çizim birimi).
 */
export function legendEntities(S, { at = [0, 0], width = 1, height = 5, textHeight = 0.25, title = 'lx', layer = 'E-AYD-RENK', ticks = null } = {}) {
  const [x, y] = at;
  const ents = [];
  for (const bd of legendBands(S, 48)) ents.push(solidRect(x, y + height * bd.t0, x + width, y + height * bd.t1, bd.c, layer));
  ents.push({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, constantWidth: 0, vertices: [[x, y], [x + width, y], [x + width, y + height], [x, y + height]].map(([px, py]) => ({ x: px, y: py, bulge: 0 })) });
  for (const tk of ticks || legendTicks(S)) {
    const yy = y + tk.t * height;
    ents.push({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x + width, y: yy, z: 0 }, endPoint: { x: x + width + textHeight * 0.6, y: yy, z: 0 } });
    ents.push(textEnt(fmtVal(tk.v), x + width + textHeight, yy, textHeight, layer, { halign: 0, valign: 2 }));
  }
  if (title) ents.push(textEnt(String(title), x, y + height + textHeight * 0.8, textHeight * 1.1, layer, { halign: 0, valign: 1 }));
  return ents;
}

/** Lejant SVG'si (diyalog önizlemesi ve rapor için) */
export function legendSvg(S, { width = 70, height = 220, title = 'lx', font = 11 } = {}) {
  const bw = 18, top = font + 8, bh = height - top - font;
  let rects = '';
  for (const bd of legendBands(S, 64)) {
    const y1 = top + bh - bh * bd.t0, y0 = top + bh - bh * bd.t1;
    rects += `<rect x="2" y="${y0.toFixed(2)}" width="${bw}" height="${(y1 - y0 + 0.4).toFixed(2)}" fill="${rgbHex(bd.c)}"/>`;
  }
  let tk = '';
  for (const t of legendTicks(S)) {
    const yy = top + bh - t.t * bh;
    tk += `<line x1="${bw + 2}" y1="${yy.toFixed(2)}" x2="${bw + 6}" y2="${yy.toFixed(2)}" stroke="#333"/><text x="${bw + 8}" y="${(yy + font * 0.35).toFixed(2)}" font-size="${font}">${xml(fmtVal(t.v))}</text>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif" fill="#222">`
    + `<text x="2" y="${font}" font-size="${font}" font-weight="bold">${xml(title)}</text>${rects}<rect x="2" y="${top}" width="${bw}" height="${bh}" fill="none" stroke="#333"/>${tk}</svg>`;
}
export const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ------------------------------------------------------------------ raster (PNG)

/**
 * Alanın raster görüntüsü: hücre başına k × k piksel, değerler düğümler arasında çift doğrusal enterpolasyonla
 * (komşu düğüm alan dışıysa en yakın geçerli düğüm), alan dışı pikseller saydam. Satırlar yukarıdan aşağıya
 * (ilk satır en büyük y). Piksel sayısı maxPx'i aşarsa k küçültülür.
 * @returns {{w:number, h:number, k:number, data:Uint8Array}} RGBA
 */
export function rasterRGBA(field, S, { k = 4, maxPx = 4e6, smooth = true, alpha = 255 } = {}) {
  const { nx, ny, mask, values } = field;
  k = Math.max(1, Math.round(k));
  while (k > 1 && nx * ny * k * k > maxPx) k--;
  const w = nx * k, h = ny * k;
  const data = new Uint8Array(w * h * 4);
  const ok = (i, j) => i >= 0 && j >= 0 && i < nx && j < ny && mask[j * nx + i] && Number.isFinite(values[j * nx + i]);
  for (let py = 0; py < h; py++) {
    const fj = (h - 1 - py + 0.5) / k - 0.5; // düğüm indeks koordinatı (alt satır j = 0)
    for (let px = 0; px < w; px++) {
      const fi = (px + 0.5) / k - 0.5;
      const ci = Math.min(nx - 1, Math.max(0, Math.round(fi))), cj = Math.min(ny - 1, Math.max(0, Math.round(fj)));
      if (!ok(ci, cj)) continue;
      let v = values[cj * nx + ci];
      if (smooth) {
        const i0 = Math.floor(fi), j0 = Math.floor(fj), u = fi - i0, t = fj - j0;
        let s = 0, ws = 0;
        for (const [di, dj, wt] of [[0, 0, (1 - u) * (1 - t)], [1, 0, u * (1 - t)], [0, 1, (1 - u) * t], [1, 1, u * t]]) {
          if (wt > 0 && ok(i0 + di, j0 + dj)) { s += values[(j0 + dj) * nx + i0 + di] * wt; ws += wt; }
        }
        if (ws > 1e-12) v = s / ws;
      }
      const c = S.color(v), o = (py * w + px) * 4;
      data[o] = c[0]; data[o + 1] = c[1]; data[o + 2] = c[2]; data[o + 3] = alpha;
    }
  }
  return { w, h, k, data };
}

let CRC = null;
function crc32(buf, crc = 0xffffffff) {
  if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } }
  for (let i = 0; i < buf.length; i++) crc = CRC[(crc ^ buf[i]) & 255] ^ (crc >>> 8);
  return crc;
}
/** RGBA → PNG (renk türü 6, 8 bit, filtre 0, zlib) */
export function encodePng(w, h, rgba) {
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) raw.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const idat = zlibSync(raw, { level: 6 });
  const chunk = (type, body) => {
    const out = new Uint8Array(12 + body.length), dv = new DataView(out.buffer);
    dv.setUint32(0, body.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(body, 8);
    dv.setUint32(8 + body.length, (crc32(out.subarray(4, 8 + body.length)) ^ 0xffffffff) >>> 0);
    return out;
  };
  const ihdr = new Uint8Array(13), dv = new DataView(ihdr.buffer);
  dv.setUint32(0, w); dv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 6;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export function toBase64(u8) {
  if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
  let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(s);
}
export function fromBase64(s) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(s, 'base64'));
  const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u;
}

/**
 * Raster IMAGE nesnesi (altlık resim biçiminde: _src veri URL'si). Yalnız .vcad'de saklanır (DXF'e resim gömülmez).
 * Konum: alanın sol alt hücre köşesi; uPixel / vPixel piksel boyutu (çizim birimi).
 */
export function falseColorImage(field, S, { layer = 'E-AYD-RENK', k = 4, opacity = 0.75, name = tOut('sahte renk') } = {}) {
  const r = rasterRGBA(field, S, { k });
  const src = 'data:image/png;base64,' + toBase64(encodePng(r.w, r.h, r.data));
  const px = field.sx / r.k, py = field.sy / r.k;
  return {
    type: 'IMAGE', layer, colorIndex: 256, _src: src, _opacity: opacity, _frame: false, _name: name,
    position: { x: field.ox - field.sx / 2, y: field.oy - field.sy / 2, z: 0 }, uPixel: { x: px, y: 0, z: 0 }, vPixel: { x: 0, y: py, z: 0 }, imageSize: { x: r.w, y: r.h },
  };
}

// ------------------------------------------------------------------ 3B yüzeyler

/**
 * Hesap ızgarasının 3B ağı: düğüm başına bir köşe (x, y, z), dört köşesi geçerli hücreler iki üçgen; üç köşesi geçerli
 * hücrelerde tek üçgen. Renkler köşe başına (0…1). xf(x, y) → [X, Y] isteğe bağlı koordinat dönüşümü.
 */
export function fieldMesh(field, S, { z = 0, xf = null } = {}) {
  const { nx, ny, sx, sy, ox, oy, mask, values } = field;
  const idx = new Int32Array(nx * ny).fill(-1);
  const pos = [], col = [], tri = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i;
    if (!mask[k] || !Number.isFinite(values[k])) continue;
    idx[k] = pos.length / 3;
    const x = ox + sx * i, y = oy + sy * j;
    const [X, Y] = xf ? xf(x, y) : [x, y];
    pos.push(X, Y, z);
    const c = S.color(values[k]); col.push(c[0] / 255, c[1] / 255, c[2] / 255);
  }
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = idx[j * nx + i], b = idx[j * nx + i + 1], c = idx[(j + 1) * nx + i + 1], d = idx[(j + 1) * nx + i];
    const n = (a >= 0) + (b >= 0) + (c >= 0) + (d >= 0);
    if (n === 4) tri.push(a, b, c, a, c, d);
    else if (n === 3) { const q = [a, b, c, d].filter((v) => v >= 0); tri.push(q[0], q[1], q[2]); }
  }
  return { positions: new Float32Array(pos), colors: new Float32Array(col), indices: new Uint32Array(tri) };
}

/**
 * Düzlemsel dikdörtgen yüzey: o + u·s + v·t (s, t ∈ [0,1]), nu × nv bölüm; normal = (u × v)/|u × v| (ya da verilen).
 * Birimler çağırana aittir (ör. metre).
 */
export function surfaceGrid(o, u, v, { nu = 10, nv = 10, normal = null } = {}) {
  nu = Math.max(1, Math.round(nu)); nv = Math.max(1, Math.round(nv));
  let n = normal;
  if (!n) { n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]; }
  const L = Math.hypot(n[0], n[1], n[2]) || 1;
  return { o, u, v, nu, nv, n: [n[0] / L, n[1] / L, n[2] / L] };
}
/** Yüzey düğümleri (nu+1)·(nv+1), satır öncelikli (t dış döngü) */
export function surfacePoints(s) {
  const pts = [];
  for (let b = 0; b <= s.nv; b++) for (let a = 0; a <= s.nu; a++) {
    const p = a / s.nu, q = b / s.nv;
    pts.push([s.o[0] + s.u[0] * p + s.v[0] * q, s.o[1] + s.u[1] * p + s.v[1] * q, s.o[2] + s.u[2] * p + s.v[2] * q]);
  }
  return pts;
}
/** Yüzey düğümlerinde değer: fn(p, n) → sayı */
export function evalSurface(s, fn) { return Float64Array.from(surfacePoints(s), (p) => fn(p, s.n)); }
/** Yüzey ağı (köşe renkli). xf(p) → [X,Y,Z] isteğe bağlı dönüşüm. */
export function surfaceMesh(s, values, S, { xf = null } = {}) {
  const pts = surfacePoints(s);
  const pos = new Float32Array(pts.length * 3), col = new Float32Array(pts.length * 3);
  pts.forEach((p, i) => { const q = xf ? xf(p) : p; pos.set(q, i * 3); const c = S.color(values[i]); col[i * 3] = c[0] / 255; col[i * 3 + 1] = c[1] / 255; col[i * 3 + 2] = c[2] / 255; });
  const tri = [], W = s.nu + 1;
  for (let b = 0; b < s.nv; b++) for (let a = 0; a < s.nu; a++) { const i = b * W + a; tri.push(i, i + 1, i + W + 1, i, i + W + 1, i + W); }
  return { positions: pos, colors: col, indices: new Uint32Array(tri) };
}

/** Halka işaretli alanı (+: saat yönü tersine) */
export function signedArea(ring) {
  let s = 0;
  for (let i = 0, n = ring.length / 2; i < n; i++) { const j = (i + 1) % n; s += ring[2 * i] * ring[2 * j + 1] - ring[2 * j] * ring[2 * i + 1]; }
  return s / 2;
}
/**
 * Hesap alanı halkasının kenarlarından düşey duvar yüzeyleri (normal içe bakar). ring: [x,y,…] (aynı birim),
 * z0…z1 duvar yüksekliği, spacing: yaklaşık düğüm aralığı. Halka birimi ile z birimi aynı olmalıdır.
 */
export function wallSurfaces(ring, { z0 = 0, z1 = 3, spacing = 0.5 } = {}) {
  const n = ring.length / 2, ccw = signedArea(ring) > 0;
  const out = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const ax = ring[2 * i], ay = ring[2 * i + 1], bx = ring[2 * j], by = ring[2 * j + 1];
    const len = Math.hypot(bx - ax, by - ay);
    if (!(len > 1e-9)) continue;
    // içe dönük normal: saat yönü tersine halkada kenarın soluna
    const nx = (ccw ? -(by - ay) : by - ay) / len, ny = (ccw ? bx - ax : -(bx - ax)) / len;
    out.push(surfaceGrid([ax, ay, z0], [bx - ax, by - ay, 0], [0, 0, z1 - z0], { nu: Math.max(1, Math.ceil(len / spacing)), nv: Math.max(1, Math.ceil((z1 - z0) / spacing)), normal: [nx, ny, 0] }));
  }
  return out;
}

// ------------------------------------------------------------------ alan saklama (.vcad)

/** Hesap alanını sıkıştırılmış düz veriye çevirir (değerler Float32, maske bit dizisi; fflate deflate + base64) */
export function packField(field) {
  const { nx, ny, sx, sy, ox, oy, mask, values } = field;
  const v = new Float32Array(nx * ny);
  for (let i = 0; i < v.length; i++) v[i] = mask[i] ? values[i] : NaN;
  return { nx, ny, sx, sy, ox, oy, v: toBase64(deflateSync(new Uint8Array(v.buffer), { level: 6 })) };
}
/** packField tersi */
export function unpackField(o) {
  if (!o || !(o.nx > 0 && o.ny > 0) || typeof o.v !== 'string') throw new Error(t('Saklanan hesap alanı geçersiz'));
  const n = o.nx * o.ny;
  let raw;
  try { raw = inflateLimited(fromBase64(o.v), Math.min(n * 4, INFLATE_LIMITS.field)); } catch (err) { // bildirilen ızgaradan fazlası açılmaz
    if (err instanceof InflateLimitError && n * 4 <= INFLATE_LIMITS.field) throw new Error(t('Saklanan hesap alanı boyutu tutarsız'), { cause: err });
    throw err;
  }
  if (raw.length !== n * 4) throw new Error(t('Saklanan hesap alanı boyutu tutarsız'));
  const f32 = new Float32Array(raw.slice().buffer, 0, n); // kopya: hizalama güvencesi
  const values = new Float64Array(n), mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) { values[i] = f32[i]; mask[i] = Number.isFinite(f32[i]) ? 1 : 0; }
  return { nx: o.nx, ny: o.ny, sx: o.sx, sy: o.sy, ox: o.ox, oy: o.oy, mask, values };
}
