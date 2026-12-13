// Işık dağılım eğrisi (LVK) çizimleri: polar diyagram (C0–C180 / C90–C270, cd/klm ya da cd), kartezyen eğri, koni
// diyagramı ve fotometrik katı (3B ağ). SVG (diyalog / rapor) ve çizim nesneleri (DXF: LWPOLYLINE, CIRCLE, LINE, TEXT)
// üretir. DOM ve three.js kullanmaz; fotometri yapısı src/light/illum.js / src/photometry.js ile aynıdır (tip C).
//
// Polar diyagram kuralı (bu modülün kabulü — EN 13032-2 sunum biçimine benzer, birebir kopya değildir):
//   γ = 0° aşağı (nadir), γ = 180° yukarı; bir düzlem çiftinin ilk C açısı (C0, C90) SAĞ yarıda, ikincisi (C180, C270)
//   SOL yarıda çizilir. Nokta: x = ±r·sin γ, y = −r·cos γ, r = I(C, γ)·f / R_maks.
// Birim: cd/klm = I · 1000 / Φ_lamba (göreli fotometride ayrıştırıcı I'yı 1. lamba setinin akısına göre verir);
//   mutlak fotometride (IES lamba akısı −1) Φ yerine dağılımdan integrallenen armatür akısı kullanılır.
//   "cd" seçilirse armatür tipinin akı ölçeği ve lamba seti çarpanı uygulanır (MF uygulanmaz).
// Koni diyagramı: γ½ = I(C, γ) ≤ I(0)/2 olduğu ilk açı (her iki yarı düzlemin ortalaması), h yüksekliğinde
//   ışık lekesi çapı D = 2·h·tan γ½, merkezde aydınlık düzeyi E(0) = I(0)/h² (nokta kaynak, ters kare kanunu).
// Fotometrik katı: yerel çerçevede (+X = C0, +Y = C90, +Z yukarı) yön birim vektörü ŵ(C, γ) =
//   (sin γ·cos C, sin γ·sin C, −cos γ), yüzey noktası r·ŵ, r = I(C, γ)/I_maks (5° × 5° varsayılan ağ).
import { intensityC, lampSetScale } from './illum.js';
import { niceStep, xml, fmtVal, colorAt } from './falsecolor.js';
import { decimalSep, getOutLang, t, tOut } from '../i18n.js';

const D2R = Math.PI / 180;

/** Düzlem çifti etiketi: [0, 180] → "C0 – C180" */
export const pairLabel = (p) => `C${p[0]} – C${p[1]}`;
export const DEFAULT_PAIRS = [[0, 180], [90, 270]];

/**
 * Kullanıcı girdisi "0-180; 90-270; 45" ya da "C45-C225" → [[0,180],[90,270],[45,225]] (en çok 4 çift; boş/okunamaz:
 * varsayılan). Tamamen ya da kısmen okunamayan parçalar dönen dizinin numaralanmayan `ignored` alanında, varsayılana
 * düşüldüyse `fallback` true — arayüz bunları uyarı olarak gösterir.
 */
export function parsePairs(s) {
  const out = [], ignored = [];
  for (const tok of String(s || '').split(/[;\n]+/)) {
    const t = tok.trim(); if (!t) continue;
    const raw = t.replace(/c\s*(?=\d)/gi, '').split(/\s*[-/–]\s*|\s+/).filter(Boolean).map((x) => +x.replace(',', '.'));
    const m = raw.filter((x) => Number.isFinite(x));
    if (m.length !== raw.length) ignored.push(t);
    if (!m.length) continue;
    const a = ((m[0] % 360) + 360) % 360, b = m.length > 1 ? ((m[1] % 360) + 360) % 360 : (a + 180) % 360;
    out.push([a, b]);
  }
  const fallback = !out.length;
  const res = fallback ? DEFAULT_PAIRS.map((p) => [...p]) : out.slice(0, 4);
  Object.defineProperty(res, 'ignored', { value: ignored, enumerable: false });
  Object.defineProperty(res, 'fallback', { value: fallback, enumerable: false });
  return res;
}

/** Dağılımdan armatür akısı [lm] (∫∫ I sin γ dγ dC, bölgesel katı açılar; illum/photometry ile aynı yöntem) */
export function distributionFlux(ph, { dC = 5, dG = 1 } = {}) {
  let sum = 0;
  const nC = Math.round(360 / dC), nG = Math.round(180 / dG), dCr = (360 / nC) * D2R;
  for (let j = 0; j < nG; j++) {
    const g0 = (j * 180) / nG, g1 = ((j + 1) * 180) / nG, gm = (g0 + g1) / 2;
    const zone = Math.cos(g0 * D2R) - Math.cos(g1 * D2R);
    let s = 0;
    for (let i = 0; i < nC; i++) s += intensityC(ph, (i + 0.5) * (360 / nC), gm);
    sum += s * zone * dCr;
  }
  return sum;
}

/**
 * Gösterim çarpanı ve birim etiketi.
 * @param {object} ph fotometri @param {{unit?:'cdklm'|'cd', type?:{fluxScale?:number, lampSet?:number|'sum'}}} o
 * @returns {{f:number, unit:string, basis:string, flux:number|null}}
 */
export function unitFactor(ph, { unit = 'cdklm', type = null } = {}) {
  if (unit === 'cd') {
    const f = (type?.fluxScale ?? 1) * lampSetScale(ph, type?.lampSet ?? 0);
    return { f, unit: 'cd', basis: f !== 1 ? tOut('armatür tipi akısına ölçekli') : tOut('dosyadaki gibi'), flux: null };
  }
  if (!ph.absolute && ph.phiLamp > 0) return { f: 1000 / ph.phiLamp, unit: 'cd/klm', basis: tOut('lamba akısına göre'), flux: ph.phiLamp };
  const fl = distributionFlux(ph);
  if (!(fl > 0)) throw new Error(t('Dağılımdan akı hesaplanamadı (tüm şiddetler 0)'));
  return { f: 1000 / fl, unit: 'cd/klm', basis: tOut('armatür akısına göre (mutlak fotometri)'), flux: fl };
}

/** Düzlem çiftinin değerleri: γ = 0…gMax (adım step) için [γ, I(a, γ)·f, I(b, γ)·f] */
export function pairValues(ph, pair, { step = 1, gMax = 180, f = 1 } = {}) {
  const out = [];
  const n = Math.max(1, Math.round(gMax / step));
  for (let i = 0; i <= n; i++) { const g = (i * gMax) / n; out.push([g, intensityC(ph, pair[0], g) * f, intensityC(ph, pair[1], g) * f]); }
  return out;
}

/** Eksen üst sınırı ve halka adımı: Imax'ı kapsayan 1–2–5 adımlı yuvarlak değer (3–6 halka) */
export function niceAxis(Imax, rings = 5) {
  if (!(Imax > 0)) return { max: 1, step: 0.25, rings: [0.25, 0.5, 0.75, 1] };
  const step = niceStep(Imax / rings);
  const max = Math.ceil(Imax / step - 1e-9) * step;
  const list = []; for (let v = step; v <= max + step * 1e-9; v += step) list.push(+v.toPrecision(12));
  return { max, step, rings: list };
}

/**
 * Polar diyagram verisi. Eğri noktaları birim daireye ölçeklidir (r = değer / eksen üst sınırı).
 * @returns {{curves:{pair:number[], label:string, pts:number[][], values:number[][]}[], axis:object, Imax:number, unit:string, basis:string, f:number}}
 */
export function polarData(ph, { pairs = DEFAULT_PAIRS, unit = 'cdklm', type = null, step = 1, gMax = 180 } = {}) {
  if (!ph?.planes?.length) throw new Error(t('Fotometri verisi yok'));
  const U = unitFactor(ph, { unit, type });
  const raw = pairs.map((p) => ({ pair: p, values: pairValues(ph, p, { step, gMax, f: U.f }) }));
  let Imax = 0;
  for (const c of raw) for (const [, a, b] of c.values) Imax = Math.max(Imax, a, b);
  const axis = niceAxis(Imax);
  const curves = raw.map(({ pair, values }) => {
    const pts = [];
    for (let i = values.length - 1; i >= 0; i--) { const [g, , b] = values[i]; const r = b / axis.max; pts.push([-r * Math.sin(g * D2R), -r * Math.cos(g * D2R)]); }
    for (let i = 0; i < values.length; i++) { const [g, a] = values[i]; const r = a / axis.max; pts.push([r * Math.sin(g * D2R), -r * Math.cos(g * D2R)]); }
    return { pair, label: pairLabel(pair), pts, values };
  });
  return { curves, axis, Imax, unit: U.unit, basis: U.basis, f: U.f, gMax };
}

/** Kartezyen eğri verisi: x = γ (ilk C sağda +γ, ikinci C solda −γ), y = değer */
export function cartesianData(ph, { pairs = DEFAULT_PAIRS, unit = 'cdklm', type = null, step = 1, gMax = 90 } = {}) {
  const P = polarData(ph, { pairs, unit, type, step, gMax });
  const curves = P.curves.map((c) => {
    const pts = [];
    for (let i = c.values.length - 1; i >= 0; i--) pts.push([-c.values[i][0], c.values[i][2]]);
    for (let i = 1; i < c.values.length; i++) pts.push([c.values[i][0], c.values[i][1]]);
    return { pair: c.pair, label: c.label, pts, values: c.values };
  });
  return { ...P, curves };
}

export const CURVE_STYLES = [
  { stroke: '#d62728', dash: '', aci: 1 },          // kırmızı, sürekli
  { stroke: '#1f77b4', dash: '6 4', aci: 5 },       // mavi, kesikli
  { stroke: '#2ca02c', dash: '2 3', aci: 3 },
  { stroke: '#9467bd', dash: '8 3 2 3', aci: 6 },
];

const f2 = (v) => (Math.round(v * 100) / 100).toString();

/**
 * Polar diyagram SVG'si.
 * @param {object} P polarData @param {{size?:number, title?:string, subtitle?:string, font?:number, bg?:string}} o
 */
export function polarSvg(P, { size = 420, title = '', subtitle = '', font = 11, bg = '#ffffff' } = {}) {
  const m = 40, R = size / 2 - m, cx = size / 2, cy = m + R + (title ? 16 : 0);
  const legendH = 18 * Math.ceil(P.curves.length / 2) + 10;
  const H = cy + R + m / 2 + legendH + (subtitle ? 14 : 0);
  const X = (x) => f2(cx + x * R), Y = (y) => f2(cy - y * R);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${f2(H)}" viewBox="0 0 ${size} ${f2(H)}" font-family="sans-serif" font-size="${font}">`;
  s += `<rect width="100%" height="100%" fill="${bg}"/>`;
  if (title) s += `<text x="${size / 2}" y="${font + 6}" text-anchor="middle" font-weight="bold" fill="#222">${xml(title)}</text>`;
  // açı ızgarası: 15° ince, 30° kalın
  for (let g = 0; g <= 180; g += 15) {
    const major = g % 30 === 0;
    for (const sd of g === 0 || g === 180 ? [1] : [1, -1]) {
      const x = sd * Math.sin(g * D2R), y = -Math.cos(g * D2R);
      s += `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(x)}" y2="${Y(y)}" stroke="${major ? '#bbb' : '#e2e2e2'}" stroke-width="${major ? 0.8 : 0.6}"/>`;
      if (major) s += `<text x="${X(x * 1.08)}" y="${f2(cy - y * R * 1.08 + font * 0.35)}" text-anchor="middle" fill="#555">${g}°</text>`;
    }
  }
  for (const v of P.axis.rings) {
    const r = v / P.axis.max;
    s += `<circle cx="${X(0)}" cy="${Y(0)}" r="${f2(r * R)}" fill="none" stroke="${v === P.axis.max ? '#999' : '#ccc'}" stroke-width="0.7"/>`;
    s += `<text x="${f2(cx + 3)}" y="${f2(cy - r * R - 2)}" fill="#666" font-size="${font - 1}">${xml(fmtVal(v))}</text>`;
  }
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    const d = c.pts.map((p, k) => `${k ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('');
    s += `<path d="${d}" fill="none" stroke="${st.stroke}" stroke-width="1.6"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''} stroke-linejoin="round"/>`;
  });
  // birim ve yarı düzlem işaretleri
  s += `<text x="${f2(cx + 3)}" y="${f2(cy - R - 14)}" fill="#444" font-weight="bold">${xml(P.unit)}</text>`;
  const ly = cy + R + m / 2 + 4;
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    const col = i % 2, row = Math.floor(i / 2), x0 = 20 + col * (size / 2), y0 = ly + row * 18;
    s += `<line x1="${x0}" y1="${y0}" x2="${x0 + 28}" y2="${y0}" stroke="${st.stroke}" stroke-width="2"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}/>`;
    s += `<text x="${x0 + 34}" y="${f2(y0 + font * 0.35)}" fill="#222">${xml(tOut('{label} (sağ: C{right}, sol: C{left})', { label: c.label, right: c.pair[0], left: c.pair[1] }))}</text>`;
  });
  if (subtitle) s += `<text x="${size / 2}" y="${f2(H - 6)}" text-anchor="middle" fill="#555" font-size="${font - 1}">${xml(subtitle)}</text>`;
  return s + '</svg>';
}

/** Kartezyen eğri SVG'si (x: γ, y: değer) */
export function cartesianSvg(P, { width = 480, height = 300, title = '', subtitle = '', font = 11, bg = '#ffffff' } = {}) {
  const ml = 54, mr = 16, mt = title ? 30 : 14, mb = 40 + 18 * Math.ceil(P.curves.length / 2) + (subtitle ? 14 : 0);
  const W = width - ml - mr, H = height - mt - mb;
  const g = P.gMax;
  const X = (x) => f2(ml + ((x + g) / (2 * g)) * W), Y = (y) => f2(mt + H - (y / P.axis.max) * H);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="sans-serif" font-size="${font}">`;
  s += `<rect width="100%" height="100%" fill="${bg}"/>`;
  if (title) s += `<text x="${width / 2}" y="${font + 6}" text-anchor="middle" font-weight="bold" fill="#222">${xml(title)}</text>`;
  const gs = g > 90 ? 30 : 15;
  for (let a = -g; a <= g + 1e-9; a += gs) {
    s += `<line x1="${X(a)}" y1="${Y(0)}" x2="${X(a)}" y2="${Y(P.axis.max)}" stroke="${a === 0 ? '#999' : '#e0e0e0'}" stroke-width="0.7"/>`;
    s += `<text x="${X(a)}" y="${f2(mt + H + font + 4)}" text-anchor="middle" fill="#555">${Math.abs(a)}°</text>`;
  }
  for (const v of [0, ...P.axis.rings]) {
    s += `<line x1="${X(-g)}" y1="${Y(v)}" x2="${X(g)}" y2="${Y(v)}" stroke="${v === 0 ? '#999' : '#e0e0e0'}" stroke-width="0.7"/>`;
    s += `<text x="${ml - 4}" y="${f2(+Y(v) + font * 0.35)}" text-anchor="end" fill="#555">${xml(fmtVal(v))}</text>`;
  }
  s += `<text x="${ml - 4}" y="${f2(mt - 4)}" text-anchor="end" fill="#444" font-weight="bold">${xml(P.unit)}</text>`;
  s += `<text x="${X(-g / 2)}" y="${f2(mt + H + 2 * font + 6)}" text-anchor="middle" fill="#777">← γ (C${P.curves.map((c) => c.pair[1]).join(', C')})</text>`;
  s += `<text x="${X(g / 2)}" y="${f2(mt + H + 2 * font + 6)}" text-anchor="middle" fill="#777">γ (C${P.curves.map((c) => c.pair[0]).join(', C')}) →</text>`;
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    const d = c.pts.map((p, k) => `${k ? 'L' : 'M'}${X(p[0])} ${Y(p[1])}`).join('');
    s += `<path d="${d}" fill="none" stroke="${st.stroke}" stroke-width="1.6"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}/>`;
  });
  const ly = mt + H + 2 * font + 22;
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    const x0 = ml + (i % 2) * (W / 2), y0 = ly + Math.floor(i / 2) * 18;
    s += `<line x1="${x0}" y1="${y0}" x2="${x0 + 28}" y2="${y0}" stroke="${st.stroke}" stroke-width="2"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}/><text x="${x0 + 34}" y="${f2(y0 + font * 0.35)}" fill="#222">${xml(c.label)}</text>`;
  });
  if (subtitle) s += `<text x="${width / 2}" y="${height - 6}" text-anchor="middle" fill="#555" font-size="${font - 1}">${xml(subtitle)}</text>`;
  return s + '</svg>';
}

// ------------------------------------------------------------------ çizim (DXF) nesneleri

const T = (s, x, y, h, layer, halign = 1, valign = 2, rotation = 0) => ({
  type: 'TEXT', layer, colorIndex: 256, text: String(s), startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: h, rotation, xScale: 1, halign, valign, styleName: 'Standard',
});
const LN = (x1, y1, x2, y2, layer, colorIndex = 256) => ({ type: 'LINE', layer, colorIndex, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
const PL = (pts, layer, colorIndex = 256, closed = false) => ({ type: 'LWPOLYLINE', layer, colorIndex, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });

/**
 * Polar diyagram çizim nesneleri (çizim birimi): halkalar (CIRCLE, gri 8), açı ışınları (LINE), değer ve açı yazıları,
 * eğriler (LWPOLYLINE; 1. çift kırmızı 1, 2. çift mavi 5 …), açıklama ve başlık. Eğrinin rengi ACI'dir (DXF'te taşınır).
 * @param {object} P polarData @param {{center?:number[], radius?:number, layer?:string, textHeight?:number, title?:string, lines?:string[]}} o
 */
export function polarEntities(P, { center = [0, 0], radius = 1, layer = 'E-AYD-LVK', textHeight = null, title = '', lines = [] } = {}) {
  const [cx, cy] = center, R = radius, th = textHeight > 0 ? textHeight : R / 18;
  const ents = [];
  for (let g = 0; g <= 180; g += 30) {
    for (const sd of g === 0 || g === 180 ? [1] : [1, -1]) {
      const x = sd * Math.sin(g * D2R), y = -Math.cos(g * D2R);
      ents.push(LN(cx, cy, cx + x * R, cy + y * R, layer, 8));
      ents.push(T(`${g}°`, cx + x * R * 1.1, cy + y * R * 1.1, th, layer));
    }
  }
  for (const v of P.axis.rings) {
    const r = (v / P.axis.max) * R;
    ents.push({ type: 'CIRCLE', layer, colorIndex: 8, center: { x: cx, y: cy, z: 0 }, radius: r });
    ents.push(T(fmtVal(v), cx + th * 0.3, cy + r + th * 0.2, th * 0.85, layer, 0, 1));
  }
  ents.push(T(P.unit, cx + th * 0.3, cy + R + th * 1.6, th, layer, 0, 1));
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    ents.push(PL(c.pts.map(([x, y]) => [cx + x * R, cy + y * R]), layer, st.aci));
  });
  let y = cy - R * 1.1 - th * 2;
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    ents.push(LN(cx - R, y, cx - R + th * 3, y, layer, st.aci));
    ents.push(T(tOut('{label} (sağ C{right}, sol C{left})', { label: c.label, right: c.pair[0], left: c.pair[1] }), cx - R + th * 3.6, y, th, layer, 0, 2));
    y -= th * 1.8;
  });
  for (const s of lines) { ents.push(T(s, cx - R, y, th * 0.9, layer, 0, 2)); y -= th * 1.6; }
  if (title) ents.push(T(title, cx, cy + R * 1.1 + th * 2.6, th * 1.3, layer, 1, 1));
  return ents;
}

/** Kartezyen eğri çizim nesneleri: origin sol alt köşe, width × height çizim alanı */
export function cartesianEntities(P, { origin = [0, 0], width = 2, height = 1.2, layer = 'E-AYD-LVK', textHeight = null, title = '', lines = [] } = {}) {
  const [x0, y0] = origin, th = textHeight > 0 ? textHeight : height / 18, g = P.gMax;
  const X = (x) => x0 + ((x + g) / (2 * g)) * width, Y = (v) => y0 + (v / P.axis.max) * height;
  const ents = [PL([[x0, y0], [x0 + width, y0], [x0 + width, y0 + height], [x0, y0 + height]], layer, 256, true)];
  const gs = g > 90 ? 30 : 15;
  for (let a = -g; a <= g + 1e-9; a += gs) {
    if (a > -g && a < g) ents.push(LN(X(a), y0, X(a), y0 + height, layer, a === 0 ? 256 : 8));
    ents.push(T(`${Math.abs(a)}°`, X(a), y0 - th * 1.1, th, layer, 1, 3));
  }
  for (const v of P.axis.rings) {
    if (v < P.axis.max) ents.push(LN(x0, Y(v), x0 + width, Y(v), layer, 8));
    ents.push(T(fmtVal(v), x0 - th * 0.4, Y(v), th * 0.9, layer, 2, 2));
  }
  ents.push(T(P.unit, x0 - th * 0.4, y0 + height + th * 1.2, th, layer, 2, 1));
  P.curves.forEach((c, i) => ents.push(PL(c.pts.map(([x, v]) => [X(x), Y(v)]), layer, CURVE_STYLES[i % CURVE_STYLES.length].aci)));
  let y = y0 - th * 3.2;
  P.curves.forEach((c, i) => {
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    ents.push(LN(x0, y, x0 + th * 3, y, layer, st.aci));
    ents.push(T(`${c.label} (+γ: C${c.pair[0]}, −γ: C${c.pair[1]})`, x0 + th * 3.6, y, th, layer, 0, 2));
    y -= th * 1.8;
  });
  for (const s of lines) { ents.push(T(s, x0, y, th * 0.9, layer, 0, 2)); y -= th * 1.6; }
  if (title) ents.push(T(title, x0 + width / 2, y0 + height + th * 2.4, th * 1.3, layer, 1, 1));
  return ents;
}

// ------------------------------------------------------------------ yarı değer açısı ve koni diyagramı

/**
 * C düzleminde I'nın oran·I_ref'e düştüğü ilk γ (0…90°, doğrusal enterpolasyon); düşmezse null.
 * I_ref varsayılanı I(0) (nadir). Düşük I(0)'lı (kanatlı) dağılımlarda anlamlı değildir.
 */
export function dropAngle(ph, C, { ratio = 0.5, Iref = null, step = 0.25, gMax = 90 } = {}) {
  const I0 = Iref ?? intensityC(ph, C, 0);
  if (!(I0 > 0)) return null;
  const lim = I0 * ratio;
  let gPrev = 0, iPrev = intensityC(ph, C, 0);
  for (let g = step; g <= gMax + 1e-9; g += step) {
    const I = intensityC(ph, C, g);
    if (I < lim) return gPrev + ((iPrev - lim) / (iPrev - I)) * (g - gPrev);
    gPrev = g; iPrev = I;
  }
  return null;
}

/**
 * Koni diyagramı satırları: her yükseklik için E(0) = I(0)·f/h² ve her düzlem çiftinde ışık lekesi çapı D = 2·h·tan γ½.
 * f: cd ölçeği (armatür tipi akı ölçeği; MF dahil edilmez). γ½: çiftin iki yarısının ortalaması.
 * @returns {{I0:number, half:{pair:number[], label:string, gHalf:number|null}[], rows:{h:number, E0:number, D:(number|null)[]}[]}}
 */
export function coneDiagram(ph, { heights = [1, 2, 3, 4, 5], pairs = DEFAULT_PAIRS, f = 1, ratio = 0.5 } = {}) {
  const I0 = intensityC(ph, 0, 0) * f;
  const half = pairs.map((p) => {
    const a = dropAngle(ph, p[0], { ratio }), b = dropAngle(ph, p[1], { ratio });
    const g = a != null && b != null ? (a + b) / 2 : a ?? b;
    return { pair: p, label: pairLabel(p), gHalf: g };
  });
  const rows = heights.filter((h) => h > 0).map((h) => ({ h, E0: I0 / (h * h), D: half.map((x) => (x.gHalf != null && x.gHalf < 89.9 ? 2 * h * Math.tan(x.gHalf * D2R) : null)) }));
  return { I0, half, rows };
}

/** Koni diyagramı SVG'si: yükseklik satırları, ışık lekesi çapı ve merkez aydınlık düzeyi */
export function coneSvg(cd, { width = 420, font = 11, title = '', bg = '#ffffff' } = {}) {
  const rowH = 30, top = title ? 34 : 14, hMax = Math.max(...cd.rows.map((r) => r.h), 1);
  const H = top + rowH * cd.rows.length + 40;
  const apexX = width * 0.32, scaleY = (rowH * cd.rows.length) / hMax;
  const Dmax = Math.max(1e-9, ...cd.rows.flatMap((r) => r.D.filter((d) => d != null)));
  const scaleX = (width * 0.28) / (Dmax / 2);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" font-family="sans-serif" font-size="${font}">`;
  s += `<rect width="100%" height="100%" fill="${bg}"/>`;
  if (title) s += `<text x="${width / 2}" y="${font + 6}" text-anchor="middle" font-weight="bold" fill="#222">${xml(title)}</text>`;
  const d0 = cd.rows.length ? cd.rows[cd.rows.length - 1] : null;
  cd.half.forEach((hf, i) => {
    if (hf.gHalf == null || !d0 || d0.D[i] == null) return;
    const st = CURVE_STYLES[i % CURVE_STYLES.length];
    const yb = top + d0.h * scaleY, r = (d0.D[i] / 2) * scaleX;
    s += `<path d="M${f2(apexX - r)} ${f2(yb)}L${f2(apexX)} ${top}L${f2(apexX + r)} ${f2(yb)}" fill="none" stroke="${st.stroke}"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''}/>`;
  });
  s += `<text x="${width * 0.62}" y="${top - 2}" fill="#444" font-weight="bold">h [m]   E(0) [lx]   ${cd.half.map((x) => `D ${x.label} [m]`).join('   ')}</text>`;
  for (const r of cd.rows) {
    const y = top + r.h * scaleY;
    s += `<line x1="${f2(apexX - width * 0.3)}" y1="${f2(y)}" x2="${f2(width * 0.6)}" y2="${f2(y)}" stroke="#ddd"/>`;
    s += `<text x="${width * 0.62}" y="${f2(y + font * 0.35)}" fill="#222">${xml(fmtVal(r.h))}   ${xml(fmtVal(r.E0))}   ${r.D.map((d) => xml(d == null ? '—' : d.toFixed(2).replace('.', decimalSep(getOutLang())))).join('   ')}</text>`;
  }
  s += `<text x="8" y="${H - 22}" fill="#555" font-size="${font - 1}">γ½: ${xml(cd.half.map((x) => `${x.label} ${x.gHalf == null ? '—' : x.gHalf.toFixed(1).replace('.', decimalSep(getOutLang())) + '°'}`).join(', '))} · I(0) = ${xml(fmtVal(cd.I0))} cd</text>`;
  s += `<text x="8" y="${H - 8}" fill="#555" font-size="${font - 1}">${xml(tOut('D = 2·h·tan γ½, E(0) = I(0)/h² (MF ve yansıma yok)'))}</text>`;
  return s + '</svg>';
}

// ------------------------------------------------------------------ fotometrik katı

/**
 * Fotometrik katı ağı (yerel çerçeve, birim yarıçap = I_maks). Köşeler (nC+1)·(nG+1): C = 0…360 (dikiş yinelenir),
 * γ = 0…180. Üçgenler sıfır alanlı olanlar dahil düzenli ızgaradır.
 * @returns {{positions:Float32Array, values:Float32Array, indices:Uint32Array, nC:number, nG:number, Imax:number}}
 */
export function photometricSolid(ph, { dC = 5, dG = 5 } = {}) {
  const nC = Math.max(4, Math.round(360 / dC)), nG = Math.max(2, Math.round(180 / dG));
  const vals = new Float32Array((nC + 1) * (nG + 1));
  let Imax = 0;
  for (let j = 0; j <= nG; j++) for (let i = 0; i <= nC; i++) {
    const I = intensityC(ph, (i * 360) / nC, (j * 180) / nG);
    vals[j * (nC + 1) + i] = I; if (I > Imax) Imax = I;
  }
  const pos = new Float32Array(vals.length * 3);
  const sc = Imax > 0 ? 1 / Imax : 0;
  for (let j = 0; j <= nG; j++) {
    const g = ((j * 180) / nG) * D2R, sg = Math.sin(g), cg = Math.cos(g);
    for (let i = 0; i <= nC; i++) {
      const c = ((i * 360) / nC) * D2R, k = j * (nC + 1) + i, r = vals[k] * sc;
      pos[k * 3] = r * sg * Math.cos(c); pos[k * 3 + 1] = r * sg * Math.sin(c); pos[k * 3 + 2] = -r * cg;
    }
  }
  const idx = [];
  for (let j = 0; j < nG; j++) for (let i = 0; i < nC; i++) {
    const a = j * (nC + 1) + i, b = a + 1, c = a + nC + 2, d = a + nC + 1;
    idx.push(a, d, c, a, c, b);
  }
  return { positions: pos, values: vals, indices: new Uint32Array(idx), nC, nG, Imax };
}

/** Katı köşe renkleri (I/I_maks → palet), 0…1 */
export function solidColors(solid, palette = 'inferno') {
  const out = new Float32Array(solid.values.length * 3);
  const sc = solid.Imax > 0 ? 1 / solid.Imax : 0;
  for (let k = 0; k < solid.values.length; k++) { const c = colorAt(palette, 0.15 + 0.85 * solid.values[k] * sc); out[k * 3] = c[0] / 255; out[k * 3 + 1] = c[1] / 255; out[k * 3 + 2] = c[2] / 255; }
  return out;
}

/**
 * Katı köşelerini dünyaya taşır: p_dünya = merkez + ölçek · R · p_yerel (R satır öncelikli 9 eleman, illum.js poseMatrix;
 * aynalı armatürde (s = −1) yerel y işareti önce çevrilir).
 */
export function placeSolid(positions, { R = [1, 0, 0, 0, 1, 0, 0, 0, 1], at = [0, 0, 0], scale = 1, s = 1 } = {}) {
  const out = new Float32Array(positions.length);
  for (let k = 0; k < positions.length; k += 3) {
    const x = positions[k], y = positions[k + 1] * (s < 0 ? -1 : 1), z = positions[k + 2];
    out[k] = at[0] + scale * (R[0] * x + R[1] * y + R[2] * z);
    out[k + 1] = at[1] + scale * (R[3] * x + R[4] * y + R[5] * z);
    out[k + 2] = at[2] + scale * (R[6] * x + R[7] * y + R[8] * z);
  }
  return out;
}
