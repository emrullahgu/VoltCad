// Ü3.7 Yazı — tek satırlı TEXT / ATTRIB denetim kodları (%%u %%o %%k %%c %%d %%p %%% %%nnn).
// SPDX-License-Identifier: GPL-3.0-or-later
//
// mtext.js ile aynı hücre modeli: { ch, f, raw? }. TEXT'te ters eğik çizgi düz karakterdir; tek biçim alt çizgi (L)
// üst çizgi (O) ve üstü çizilidir (K). Özel karakterler (Ø ° ±) ham kodlarıyla korunur: SHX yazı tiplerinde Unicode karşılığı olmayabilir.
import { plainDiff, cellsPlain, spliceCells } from './mtext.js';
import { fieldEnd } from './fieldcode.js';

const LINES = { u: 'L', o: 'O', k: 'K' }; // alt, üst, üstü çizili
const SPECIAL = { c: 'Ø', d: '°', p: '±', '%': '%' };

export function parseText(src) {
  const s = String(src ?? '');
  const cells = [];
  let f = {};
  for (let i = 0; i < s.length;) {
    if (s[i] === '%' && s[i + 1] === '<') {
      const end = fieldEnd(s, i);
      if (end > 0) { const raw = s.slice(i, end); cells.push({ ch: raw, raw, f }); i = end; continue; }
    }
    if (s[i] === '%' && s[i + 1] === '%' && i + 2 < s.length) {
      const k = s[i + 2].toLowerCase();
      if (LINES[k]) { const key = LINES[k]; f = { ...f }; if (f[key]) delete f[key]; else f[key] = true; i += 3; continue; }
      if (SPECIAL[k]) { cells.push({ ch: SPECIAL[k], raw: s.slice(i, i + 3), f }); i += 3; continue; }
      if (/^\d{3}$/.test(s.slice(i + 2, i + 5))) { cells.push({ ch: String.fromCharCode(+s.slice(i + 2, i + 5)), raw: s.slice(i, i + 5), f }); i += 5; continue; }
    }
    cells.push({ ch: s[i], f }); i++;
  }
  return cells;
}

export function serializeText(cells) {
  let out = '', L = false, O = false, K = false;
  for (const c of cells) {
    const f = c.f || {};
    if (!!f.L !== L) { out += '%%u'; L = !L; }
    if (!!f.O !== O) { out += '%%o'; O = !O; }
    if (!!f.K !== K) { out += '%%k'; K = !K; }
    out += c.raw != null ? c.raw : c.ch;
  }
  // AutoCAD'de satır sonunda açık kalan %%u sorun değildir; yine de kapatmayız (kaynak biçimi korunur)
  return out;
}

export const textPlain = (src) => cellsPlain(parseText(src));

/** Düz metin aralığını değiştir (biçim: 'prev' önceki karakterden, 'first' değişen ilk karakterden) */
export function spliceTextCells(cells, a, b, str, { inherit = 'prev' } = {}) {
  return spliceCells(cells, a, b, String(str).replace(/[\r\n]+/g, ' '), { inherit });
}

/** TEXT dizgesini yeni düz metinle günceller; değişmeyen kodlar korunur, aynıysa kaynak aynen döner */
export function editTextPlain(src, newPlain) {
  const cells = parseText(src);
  const np = String(newPlain ?? '').replace(/[\r\n]+/g, ' ');
  const old = cellsPlain(cells);
  if (old === np) return String(src ?? '');
  const d = plainDiff(old, np);
  return serializeText(spliceTextCells(cells, d.start, d.endOld, d.text));
}
