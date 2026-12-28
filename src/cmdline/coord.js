// Yazılan koordinat ve sayı ayrıştırma (AutoCAD söz dizimi). Saf işlevler; belge: docs/features/koordinat-girisi.md
//   x,y[,z]   @dx,dy[,dz]   d<a[,z]   @d<a[,z]   d<a<b (küresel)   @ (son nokta)   önekler: * dünya, # mutlak
//   Sayılar: 10  +10  -.5  1e3  1/2  1-1/2. Ayırıcı "," ya da ";" ("1,5;2,5" ondalık virgüllü iki koordinattır).
const DEC = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;
const FRAC = /^([+-]?)(?:(\d+)-)?(\d+)\/(\d+)$/;

/** Birim yön; 90° ve katlarında tam 0 / ±1 (src/tracking.js dir ile aynı kural) */
function unitDir(a) {
  const c = Math.cos(a), s = Math.sin(a);
  return Math.abs(c) < 1e-12 ? [0, Math.sign(s)] : Math.abs(s) < 1e-12 ? [Math.sign(c), 0] : [c, s];
}

/**
 * Yer sorulurken yazılan "32000,0" ve "33000,4000" noktadır, genişlik değil: sıfırla ya da dört ve daha çok haneyle biten kısım ondalık olarak yazılmaz.
 * "12,5" sayı kalır (Türkçe ondalık); kesin nokta her zaman #12,5 ile yazılır.
 */
export const typedPoint = (s) => /^\s*[-+]?[\d.]+\s*,\s*(?:[-+]\d|0+\s*$|\d{4,}|\d+\.\d)/.test(String(s ?? ''));

/** Ondalık ayırıcısı nokta olan sayı ya da kesir ("1/2", "1-3/4"); sayı değilse NaN ("1.5.2" gibi bozuk girdi nokta üretmez) */
export function coordNum(s) {
  if (DEC.test(s)) return +s;
  const m = FRAC.exec(s);
  if (!m || !+m[4]) return NaN;
  return (m[1] === '-' ? -1 : 1) * ((+m[2] || 0) + +m[3] / +m[4]);
}

/**
 * Koordinat metnindeki boşlukları kaldırır ("10, 20", "5 < 45", "6 1/2" → 6-1/2). Ayırıcısız iki sayı ("1 2") tek sayıya
 * dönüşmez: null.
 */
export function packSpaces(str) {
  const s = String(str ?? '').trim().replace(/(\d)\s+(?=\d+\/\d)/g, '$1-');
  return /[\d.]\s+[-+.\d]/.test(s) ? null : s.replace(/\s+/g, '');
}

/** Kesir girdisi ("1/2") → sayı; kesir değilse null */
export function fractionNum(s) {
  const v = String(s ?? '').trim();
  if (!FRAC.test(v)) return null;
  const n = coordNum(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Koordinat metnini çözer. Dönüş:
 *   { kind:'last' }                          yalnız "@": son nokta
 *   { kind:'xyz', rel, wcs, x, y, z|null }   z verilmediyse null
 *   { kind:'polar', rel, wcs, d, a, z|null } a derece
 *   null                                     koordinat değil
 */
export function parseCoord(str) {
  let s = packSpaces(str);
  if (s == null) return null;
  if (s === '@') return { kind: 'last' };
  let rel = false, wcs = false;
  if (/^#(?=.*[,;<])/.test(s)) s = s.slice(1);
  if (s[0] === '*') { wcs = true; s = s.slice(1); }
  if (s[0] === '@') { rel = true; s = s.slice(1); if (s[0] === '*') { wcs = true; s = s.slice(1); } }
  if (s.includes(';')) s = s.replace(/,/g, '.').replace(/;/g, ',');
  if (s.includes('<')) {
    const [d, a, b, ...more] = s.split('<');
    if (more.length) return null;
    const D = coordNum(d);
    if (b !== undefined) { // küresel: uzaklık < XY düzlemindeki açı < XY düzleminden açı
      const A = coordNum(a), B = coordNum(b);
      if (![D, A, B].every(Number.isFinite)) return null;
      const r = (B * Math.PI) / 180;
      return { kind: 'polar', rel, wcs, d: D * Math.cos(r), a: A, z: D * Math.sin(r) };
    }
    const [aa, z, ...rest] = a.split(',');
    const A = coordNum(aa), Z = z === undefined ? null : coordNum(z);
    if (rest.length || !Number.isFinite(D) || !Number.isFinite(A) || Number.isNaN(Z)) return null;
    return { kind: 'polar', rel, wcs, d: D, a: A, z: Z };
  }
  const v = s.split(',');
  if (v.length !== 2 && v.length !== 3) return null;
  const n = v.map(coordNum);
  if (!n.every(Number.isFinite)) return null;
  return { kind: 'xyz', rel, wcs, x: n[0], y: n[1], z: n.length > 2 ? n[2] : null };
}

/**
 * Çözülmüş koordinat → dünya noktası [x, y(, z)].
 * o: { base: göreli girişin tabanı, rot(v): UCS yönü → dünya, toW(p): UCS noktası → dünya }
 * Göreli 2B girişte tabanın Z'si korunur.
 */
export function coordPoint(c, { base = null, rot = (v) => v, toW = (p) => p } = {}) {
  const b = base || [0, 0], bz = b.length > 2 && Number.isFinite(b[2]) ? b[2] : null;
  if (c.kind === 'last') return bz == null ? [b[0], b[1]] : [b[0], b[1], bz];
  const u = c.kind === 'polar' ? unitDir((c.a * Math.PI) / 180).map((v) => c.d * v) : [c.x, c.y];
  if (!c.rel) { const q = c.wcs ? u : toW(u); return c.z == null ? [q[0], q[1]] : [q[0], q[1], c.z]; }
  const v = c.wcs ? u : rot(u), p = [b[0] + v[0], b[1] + v[1]];
  if (c.z != null) p.push((bz || 0) + c.z); else if (bz != null) p.push(bz);
  return p;
}
