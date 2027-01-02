// Vaziyet paftasının yerleşimi: plan ile yan bilgileri (kuzey oku, ölçek çubuğu, köşe tablosu, sonuçlar) sığdıran en küçük yatay kâğıt.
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
