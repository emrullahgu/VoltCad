// Ü4.3 (u4-plot): kâğıt kataloğu — saf mantık, DOM yok. Ayrıntı: docs/features/plot.md
// Ölçüler mm, DİKEY yönde [genişlik, yükseklik] (genişlik ≤ yükseklik). Yön (yatay/dikey) sayfa ayarındadır.
// DXF/DWG PLOTSETTINGS'teki "kanonik ortam adı" (grup 4, ör. ISO_full_bleed_A3_(420.00_x_297.00_MM)) için
// canonicalMediaName / paperFromMediaName eşlemesi de buradadır (dosya uyumluluğu birimi bağlar).

const IN = 25.4;
const P = (id, group, w, h, label, unit = 'mm') => Object.freeze({ id, group, w, h, label: label || id, unit });

/** Katalog: ISO A / B, ANSI, ARCH, ABD ofis boyutları */
export const PAPER_CATALOG = Object.freeze([
  P('A0', 'ISO', 841, 1189, 'ISO A0'), P('A1', 'ISO', 594, 841, 'ISO A1'), P('A2', 'ISO', 420, 594, 'ISO A2'),
  P('A3', 'ISO', 297, 420, 'ISO A3'), P('A4', 'ISO', 210, 297, 'ISO A4'), P('A5', 'ISO', 148, 210, 'ISO A5'),
  P('B0', 'ISO', 1000, 1414, 'ISO B0'), P('B1', 'ISO', 707, 1000, 'ISO B1'), P('B2', 'ISO', 500, 707, 'ISO B2'),
  P('B3', 'ISO', 353, 500, 'ISO B3'), P('B4', 'ISO', 250, 353, 'ISO B4'), P('B5', 'ISO', 176, 250, 'ISO B5'),
  P('ANSI_A', 'ANSI', 8.5 * IN, 11 * IN, 'ANSI A (8.5 × 11 in)', 'in'), P('ANSI_B', 'ANSI', 11 * IN, 17 * IN, 'ANSI B (11 × 17 in)', 'in'),
  P('ANSI_C', 'ANSI', 17 * IN, 22 * IN, 'ANSI C (17 × 22 in)', 'in'), P('ANSI_D', 'ANSI', 22 * IN, 34 * IN, 'ANSI D (22 × 34 in)', 'in'),
  P('ANSI_E', 'ANSI', 34 * IN, 44 * IN, 'ANSI E (34 × 44 in)', 'in'),
  P('ARCH_A', 'ARCH', 9 * IN, 12 * IN, 'ARCH A (9 × 12 in)', 'in'), P('ARCH_B', 'ARCH', 12 * IN, 18 * IN, 'ARCH B (12 × 18 in)', 'in'),
  P('ARCH_C', 'ARCH', 18 * IN, 24 * IN, 'ARCH C (18 × 24 in)', 'in'), P('ARCH_D', 'ARCH', 24 * IN, 36 * IN, 'ARCH D (24 × 36 in)', 'in'),
  P('ARCH_E1', 'ARCH', 30 * IN, 42 * IN, 'ARCH E1 (30 × 42 in)', 'in'), P('ARCH_E', 'ARCH', 36 * IN, 48 * IN, 'ARCH E (36 × 48 in)', 'in'),
  P('LETTER', 'US', 8.5 * IN, 11 * IN, 'Letter (8.5 × 11 in)', 'in'), P('LEGAL', 'US', 8.5 * IN, 14 * IN, 'Legal (8.5 × 14 in)', 'in'),
  P('TABLOID', 'US', 11 * IN, 17 * IN, 'Tabloid (11 × 17 in)', 'in'),
]);
const BY_ID = new Map(PAPER_CATALOG.map((p) => [p.id, p]));

/** Özel kâğıt sınırları (mm) */
export const CUSTOM_MIN = 10, CUSTOM_MAX = 50000;

/**
 * Kâğıt boyutu: id ('A3', 'ANSI_B', 'CUSTOM'); CUSTOM için custom = [w, h] mm. Dönüş {id, w, h, label} (dikey) ya da null.
 */
export function paperById(id, custom = null) {
  if (id === 'CUSTOM') {
    const [a, b] = Array.isArray(custom) ? custom.map(Number) : [];
    if (!(a >= CUSTOM_MIN && b >= CUSTOM_MIN && a <= CUSTOM_MAX && b <= CUSTOM_MAX)) return null;
    return { id: 'CUSTOM', group: 'CUSTOM', w: Math.min(a, b), h: Math.max(a, b), label: `${fmt(a)} × ${fmt(b)} mm`, unit: 'mm' };
  }
  return BY_ID.get(String(id || '').toUpperCase()) || null;
}

/** Yönlü kâğıt ölçüsü [W, H] mm (landscape: W ≥ H) */
export function orientedSize(paper, landscape) {
  const a = Math.min(paper.w, paper.h), b = Math.max(paper.w, paper.h);
  return landscape ? [b, a] : [a, b];
}

const fmt = (v) => String(+(+v).toFixed(2));
const f2 = (v) => (+v).toFixed(2);

/**
 * AutoCAD kanonik ortam adı (PLOTSETTINGS grup 4). fullBleed: "ISO_full_bleed_A3_(420.00_x_297.00_MM)".
 * landscape: ortamın kendi yönü (AutoCAD ISO A3 → 420 × 297 yatay ortam yazar). Dönüş dizgi.
 */
export function canonicalMediaName(paper, { fullBleed = true, landscape = true } = {}) {
  const [W, H] = orientedSize(paper, landscape);
  if (paper.group === 'ISO') return `ISO_${fullBleed ? 'full_bleed_' : ''}${paper.id}_(${f2(W)}_x_${f2(H)}_MM)`;
  if (paper.unit === 'in') {
    const dims = `(${f2(W / IN)}_x_${f2(H / IN)}_Inches)`;
    if (paper.group === 'US') return `${paper.id.charAt(0)}${paper.id.slice(1).toLowerCase()}_${dims}`; // Letter_(8.50_x_11.00_Inches)
    const [grp, sz] = paper.id.split('_'); // ANSI_full_bleed_B_(11.00_x_17.00_Inches)
    return `${grp}_${fullBleed ? 'full_bleed_' : ''}${sz}_${dims}`;
  }
  return `UserDefinedMetric_(${f2(W)}_x_${f2(H)}_MM)`;
}

/**
 * Kanonik ortam adından katalog kâğıdı (ya da CUSTOM). Ölçü parantezden okunur; adındaki A3 / ANSI_B önce denenir.
 * Dönüş {id, custom?: [w, h], landscape} ya da null.
 */
export function paperFromMediaName(name) {
  const s = String(name || '');
  const m = /\((\d+(?:\.\d+)?)_x_(\d+(?:\.\d+)?)_(MM|Inches|Pixels)\)/i.exec(s);
  let w = m ? +m[1] : NaN, h = m ? +m[2] : NaN;
  if (m && /^inches$/i.test(m[3])) { w *= IN; h *= IN; }
  if (m && /^pixels$/i.test(m[3])) return null;
  const landscape = Number.isFinite(w) ? w >= h : true;
  const ua = /(ANSI|ARCH)_(?:full_bleed_|expand_)?(E1|[A-E])(?:_|$)/i.exec(s);
  const named = ua ? [ua[0], `${ua[1]}_${ua[2]}`] : /(?:^|_)(A[0-5]|B[0-5])(?:_|$)/i.exec(s) || /^(Letter|Legal|Tabloid)/i.exec(s);
  if (named) {
    const p = BY_ID.get(named[1].toUpperCase());
    if (p && (!Number.isFinite(w) || near(p, w, h))) return { id: p.id, landscape };
  }
  if (Number.isFinite(w) && w > 0 && h > 0) {
    const hit = PAPER_CATALOG.find((p) => near(p, w, h));
    if (hit) return { id: hit.id, landscape };
    return { id: 'CUSTOM', custom: [Math.min(w, h), Math.max(w, h)], landscape };
  }
  return null;
}
const near = (p, w, h) => Math.abs(Math.min(w, h) - p.w) < 1 && Math.abs(Math.max(w, h) - p.h) < 1;

/** En küçük sığan ISO A kâğıdı (PUBLISH benzeri): [w, h] mm içerik → {id, landscape} */
export function smallestIsoFor(w, h) {
  const land = w >= h;
  const big = Math.max(w, h), small = Math.min(w, h);
  for (const id of ['A4', 'A3', 'A2', 'A1', 'A0']) { const p = BY_ID.get(id); if (p.h >= big - 0.5 && p.w >= small - 0.5) return { id, landscape: land }; }
  return { id: 'A0', landscape: land };
}

/**
 * Pafta boyutuna (mm) uyan sayfa: ölçüsü tutan katalog kâğıdı (≤ 0,5 mm; 1:1 basılabilsin), yoksa sığan en küçük A; A0'a sığmıyorsa
 * pafta boyutunda özel kâğıt (küçültülmez). Dönüş {paper, custom: [a, b] mm | null, landscape}. PUBLISH ve kayıtlı ayarı olmayan
 * paftanın PLOT varsayılanı ortak kullanır.
 */
export function sheetForSize(w, h) {
  const landscape = w >= h, big = Math.max(w, h), small = Math.min(w, h);
  const hit = PAPER_CATALOG.find((p) => Math.abs(small - p.w) <= 0.5 && Math.abs(big - p.h) <= 0.5);
  if (hit) return { paper: hit.id, custom: null, landscape };
  const p = smallestIsoFor(w, h), a = BY_ID.get(p.id);
  if (a.h >= big - 0.5 && a.w >= small - 0.5) return { paper: p.id, custom: null, landscape };
  return { paper: 'CUSTOM', custom: [Math.max(CUSTOM_MIN, small), big], landscape };
}
