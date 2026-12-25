// Belge tablosu sütun genişlikleri (PDF ve Word) — saf mantık, DOM yok. Belge: docs/features/reports.md § Tablo sütunları
//
// Yazılan ağırlıklar (cols[].w) Türkçe başlıklara göre seçilmiştir; başka dilde başlık ("Protection", "Verschnitt") ya da
// büyük tutar ("1.234.567.890,00", "50,0 %") sütuna sığmayınca sözcük ve sayı ortadan bölünürdü. fitColumns, yalnız böyle bir
// taşma varsa dar sütunu genişletir ve farkı bol yeri olan sütunlardan alır; taşma yoksa ağırlıklar olduğu gibi kalır.
const CJK = /[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const num = (v) => (Number.isFinite(v) && v > 0 ? v : 0);

/**
 * @param {{t?: string, w: number, align?: string}[]} cols
 * @param {(any[]|{cells: any[], bold?: boolean})[]} rows
 * @param {{width: number, pad: number, measure: (s: string, bold: boolean) => number, head?: boolean}} o width: tablo genişliği,
 *   pad: hücre iç boşluğu (iki yan toplamı), measure: metin genişliği (aynı birimde)
 * @returns {number[]} sütun genişlikleri (toplamı width)
 */
export function fitColumns(cols, rows, { width, pad, measure, head = true }) {
  const tot = cols.reduce((s, c) => s + num(c.w), 0) || 1, base = cols.map((c) => (num(c.w) * width) / tot);
  const cap = width * 0.3; // bundan uzun tek sözcük (dosya yolu, seri no) sütunu büyütmez, bölünür
  const word = cols.map(() => 0), whole = cols.map(() => 0);
  const memo = new Map();
  const m = (s, b) => { const k = (b ? '1' : '0') + s; let v = memo.get(k); if (v === undefined) { v = measure(s, b); if (memo.size < 50000) memo.set(k, v); } return v; };
  const look = (i, v, bold, isHead) => {
    const s = String(v ?? ''); if (!s) return;
    for (const w of s.split(/[\s\u00a0\u202f]+/)) {
      if (!w || (CJK.test(w) && !/\d/.test(w))) continue; // CJK her karakterden bölünebilir
      // "/ - _" sonrası bölünebilir uzun sözcük (yol, etiket): en uzun parça
      const x = m(w, bold), y = x + pad <= base[i] ? x : w.split(/(?<=[/\\\-_,;|+.])(?=\p{L})/u).reduce((max, p) => Math.max(max, m(p, bold)), 0);
      if (y + pad <= cap) word[i] = Math.max(word[i], y + pad);
    }
    // sağa yaslı hücre (tutar, miktar + birim) tek satırda kalsın
    if (!isHead && cols[i].align === 'right' && s.length <= 24 && !s.includes('\n')) { const x = m(s, bold) + pad; if (x <= cap) whole[i] = Math.max(whole[i], x); }
  };
  if (head) cols.forEach((c, i) => look(i, c.t, true, true));
  for (const r of rows) { const o = Array.isArray(r) ? { cells: r } : r; cols.forEach((_, i) => look(i, o?.cells?.[i], !!o?.bold, false)); }
  const soft = word.map((w, i) => Math.max(w, whole[i]));
  const EPS = 1e-6;
  const over = (need) => need.some((w, i) => w > base[i] + EPS);
  if (!over(soft)) return base;
  /** Açık (need) kapatılır; veren sütun floor altına inmez. Yetmezse null */
  const solve = (need, floor) => {
    const lack = base.reduce((s, b, i) => s + Math.max(0, need[i] - b), 0), give = base.map((b, i) => (need[i] > b ? 0 : Math.max(0, b - floor[i])));
    const spare = give.reduce((a, x) => a + x, 0);
    if (spare + EPS < lack) return null;
    return base.map((b, i) => (need[i] > b ? need[i] : b - (give[i] * lack) / (spare || 1)));
  };
  const keep = (need) => base.map((b, i) => Math.max(need[i], b * 0.6)); // veren sütun en çok %40 daralır
  const done = solve(soft, keep(soft)) || solve(word, keep(word)) || solve(soft, soft) || solve(word, word);
  if (done) return done;
  // sözcükler hiçbir dağılımda sığmıyor: gereksinimle orantılı
  const need = word.map((w) => w || pad), s = need.reduce((a, x) => a + x, 0);
  return need.map((w) => (w * width) / s);
}
