// Yazı çiziminin yardımcıları: MTEXT zemin maskesi, tek satırlı yazıda alt / üst / orta çizgi (%%u %%o %%k), düşey yazı. Saf modül.
// SPDX-License-Identifier: GPL-3.0-or-later
import { ACI, rgbIntToHex } from '../colors.js';
import { parseText } from './textcodes.js';

/** Zemin rengi: ACI 1–255 ya da 24 bit RGB */
const maskColor = (c) => (c >= 1 && c <= 255 ? ACI[c] : c > 255 ? rgbIntToHex(c & 0xffffff) : null);
/** MTEXT zemini (90: 1 renk, 2 çizim zemini, 16 çerçeve); kutu fillBoxScale kadar (1–5) büyütülür. fill(halka, ek), frame(halka) */
export function mtextMask(e, h, box, fill, frame) {
  const f = e.backgroundFill | 0;
  if (!(f & 19) || !box) return;
  const m = (Math.max(1, e.fillBoxScale || 1.5) - 1) * h, [x0, y0, x1, y1] = box;
  const r = [x0 - m, y0 - m, x1 + m, y0 - m, x1 + m, y1 + m, x0 - m, y1 + m];
  const c = f & 1 && !(f & 2) ? maskColor(e.backgroundFillColor) : null;
  if (f & 3) fill(r, c ? { color: c } : { t: 'wipe' });
  if (f & 16) frame(r);
}
/** DXF 90 / 63 / 421 / 45 (AC1018) */
export function mtextMaskCodes(e, out) {
  const f = (e.backgroundFill | 0) & 19;
  if (!f) return;
  const c = e.backgroundFillColor;
  out.i(90, f); out.i(63, c >= 1 && c <= 255 ? c : 256);
  if (c > 255) out.i(421, c & 0xffffff);
  out.f(45, Math.max(1, e.fillBoxScale || 1.5)); out.i(441, 0);
}
/** TEXT alt / üst çizgileri: yazı yerel çerçevesinde [x0, x1, y] */
export function textDecor(str, h, wf, ha, va, measure) {
  if (!/%%[uok]/i.test(str)) return [];
  const cells = parseText(str), out = [], W = (n) => measure(cells.slice(0, n).map((c) => c.ch).join(''), h) * (wf || 1);
  const total = W(cells.length), dx = ha === 1 || ha === 4 ? -total / 2 : ha === 2 ? -total : 0, dy = ha === 4 || va === 2 ? -h / 2 : va === 3 ? -h : 0;
  for (const [k, y] of [['L', -0.2 * h], ['O', 1.2 * h], ['K', 0.5 * h]]) {
    for (let i = 0; i < cells.length; i++) {
      if (!cells[i].f?.[k]) continue;
      let j = i; while (j < cells.length && cells[j].f?.[k]) j++;
      out.push([dx + W(i), dx + W(j), dy + y]); i = j;
    }
  }
  return out;
}
/** Yazı üretim bayrakları (DXF 71: 2 ters, 4 baş aşağı) → çizim: dönme eki ve genişlik çarpanının işareti (eksi: aynalı) */
export function genProps(t) {
  const back = !!(t.generationFlag & 2), up = !!(t.generationFlag & 4);
  return { back, turn: up ? Math.PI : 0, sign: back !== up ? -1 : 1 };
}
/** Düşey yazı: harfler üst üste, ekleme noktası ilk harfin üst ortası. put(harf, dy) */
export function verticalText(s, h, put) { [...s].forEach((c, i) => { if (c.trim()) put(c, -i * h * 1.5); }); }
