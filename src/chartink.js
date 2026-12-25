// Grafik yazılarının rengi: seri rengi zeminde okunmuyorsa siyaha / beyaza doğru kaydırılır (WCAG AA, 4,5:1). Çizgi renkleri değişmez.
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (c) => { const [r, g, b] = c.map((v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** İki "#rrggbb" rengin kontrast oranı */
export const contrast = (a, b) => { const x = lum(rgb(a)), y = lum(rgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/** @param {string} hex seri rengi (#rgb / #rrggbb; başka biçim olduğu gibi döner)  @param {string} bg zemin (#rrggbb) */
export function inkOn(hex, bg) {
  const h = /^#[0-9a-f]{3}$/i.test(hex) ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
  if (!/^#[0-9a-f]{6}$/i.test(h) || contrast(h, bg) >= 4.5) return hex;
  const c = rgb(h), to = contrast('#000000', bg) > contrast('#ffffff', bg) ? 0 : 255;
  for (let k = 0.05; k < 1; k += 0.05) {
    const x = '#' + c.map((v) => Math.round(v + (to - v) * k).toString(16).padStart(2, '0')).join('');
    if (contrast(x, bg) >= 4.5) return x;
  }
  return to ? '#ffffff' : '#000000';
}
