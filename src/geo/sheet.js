// Vaziyet paftasının yerleşimi: plan ile yan bilgileri (kuzey oku, ölçek çubuğu, köşe tablosu, sonuçlar) sığdıran en küçük yatay kâğıt.
// Yazıların yaklaşık genişliği, satırlara bölünmesi ve üst üste binmeden yerleşmesi de buradadır.
// Saf modül, birim kâğıt mm. Çerçeve ve antet ölçüleri src/titleblock.js'ten. Belge: docs/features/harita-vaziyet.md
import { TB_H, TB_W } from '../titleblock.js';

const IN = 3, GAP = 5; // çerçeveden iç boşluk, kutular arası boşluk
/** a, b: [en, boy];  papers: {ad: [en, boy]} küçükten büyüğe → {paper, size, boxes: [a kutusu, b kutusu]} ya da null; kutu [minX, minY, maxX, maxY] */
export function fitSheet([aw, ah], [bw, bh], papers) {
  for (const [paper, [W, H]] of Object.entries(papers)) {
    const left = 20 + IN, right = W - 10 - IN, low = 10 + IN, top = H - 10 - IN;
    const box = (x, y, w, h) => [x, y - h, x + w, y], a = box(left, top, aw, ah);
    const free = ([x0, y0, x1, y1]) => x0 >= left - 1e-6 && y0 >= low - 1e-6 && x1 <= right + 1e-6 && y1 <= top + 1e-6 && (x1 <= W - 10 - TB_W - IN + 1e-6 || y0 >= 10 + TB_H + IN - 1e-6);
    if (!free(a)) continue;
    for (const b of [box(right - bw, top, bw, bh), box(left + aw + GAP, top, bw, bh), box(left, top - ah - GAP, bw, bh)]) {
      const apart = b[0] >= a[2] + GAP - 1e-6 || b[3] <= a[1] - GAP + 1e-6;
      if (apart && free(b)) return { paper, size: [W, H], boxes: [a, b] };
    }
  }
  return null;
}

/** Yazı genişliği / yüksekliği (Arial, biraz bol). Yazı tipinden ölçülmez: plan her bilgisayarda aynı çizilsin */
export const textUnits = (s) => [...String(s)].reduce((w, c) => w + (c >= '\u2e80' ? 1.4 : /[.,:;|'’ ilıjtfI()/\-·r!²]/.test(c) ? 0.47 : /[mwMW%—]/.test(c) ? 1.33 : /\p{Lu}/u.test(c) ? 1 : c === '−' ? 0.82 : 0.78), 0);

/** Satırlara bölünmüş yazı; max: satır genişliği (yazı yüksekliğinin katı). Devam satırı iki boşlukla başlar */
export function wrapText(text, max) {
  const out = [];
  let line = '';
  for (const w of String(text).match(/[\u2e80-\uffff]|[^\s\u2e80-\uffff]+|\s+/g) || []) {
    if (line.trim() && textUnits(line + w) > max) { out.push(line.trimEnd()); line = '  '; if (!w.trim()) continue; }
    line += w;
  }
  return [...out, line];
}

/** Ortası at, açısı angle olan yazının kutusu */
export function textBox(at, width, height, angle = 0) {
  const c = Math.cos(angle), s = Math.sin(angle), axes = [[c, s], [-s, c]], half = [width / 2, height / 2];
  return { at, axes, half, reach: Math.hypot(...half), corners: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [at[0] + i * half[0] * c - j * half[1] * s, at[1] + i * half[0] * s + j * half[1] * c]) };
}
function overlap(a, b) {
  const d = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
  if (Math.hypot(...d) >= a.reach + b.reach) return false;
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1];
  return [...a.axes, ...b.axes].every((n) => Math.abs(dot(d, n)) < [a, b].reduce((r, q) => r + q.half[0] * Math.abs(dot(q.axes[0], n)) + q.half[1] * Math.abs(dot(q.axes[1], n)), 0));
}
/** Yazıların yerleri: first(adaylar) ilk boş kutuyu alır, yoksa null; cell: yaklaşık yazı boyu (arama karesi) */
export function textPlacer(cell) {
  const cells = new Map(), all = [];
  const keys = ({ at: [x, y], reach: r }) => {
    const list = [];
    for (let i = Math.floor((x - r) / cell); i <= (x + r) / cell; i++) for (let j = Math.floor((y - r) / cell); j <= (y + r) / cell; j++) list.push(i + '|' + j);
    return list;
  };
  const add = (b) => { all.push(b); for (const k of keys(b)) cells.has(k) ? cells.get(k).push(b) : cells.set(k, [b]); return b; };
  const free = (b) => !keys(b).some((k) => cells.get(k)?.some((q) => overlap(b, q)));
  return { all, add, first: (boxes) => { const b = boxes.find(free); return b ? add(b) : null; } };
}
