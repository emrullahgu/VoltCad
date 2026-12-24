// Büyük resmin küçültülmüş kopyaları (r6): uzaktan bakarken milyonlarca piksel her karede yeniden örneklenmesin, çözülmüş bellek boşalabilsin.
// Kopya her zaman ekrandakinden büyüktür (1/2, 1/4, 1/8 …); kaynak bırakılınca kopyalar da bırakılır. Bağ: src/renderer.js drawImage
export const MIN_PX = 6e6, MAX_LEVEL = 6;
/** k: ekran pikseli / resim pikseli → küçültme düzeyi (0: özgün) */
export function mipLevel(iw, ih, k) {
  if (!(iw * ih >= MIN_PX) || !(k > 0) || k > 0.5) return 0;
  let n = Math.min(MAX_LEVEL, Math.floor(-Math.log2(k) + 1e-9));
  while (n > 0 && Math.min(iw, ih) / 2 ** n < 1) n--;
  return n;
}
const store = new WeakMap(); // resim / tuval → [düzey]
/** @param make (w, h) → tuval. Uygun kopya ya da resmin kendisi */
export function mipFor(img, iw, ih, k, make) {
  const n = mipLevel(iw, ih, k);
  if (!n || !make) return img;
  let a = store.get(img);
  if (!a) store.set(img, (a = []));
  if (a[n]) return a[n];
  let from = img, i = n - 1; // en yakın hazır düzeyden küçült
  for (; i > 0; i--) if (a[i]) { from = a[i]; break; }
  for (let j = i + 1; j <= n; j++) { // her adımda yarıya: ince çizgiler kaybolmasın
    const c = make(Math.max(1, Math.ceil(iw / 2 ** j)), Math.max(1, Math.ceil(ih / 2 ** j))), g = c?.getContext?.('2d');
    if (!g) return img;
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(from, 0, 0, c.width, c.height);
    from = c;
  }
  return (a[n] = from);
}
