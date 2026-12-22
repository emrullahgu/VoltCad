// Ü3.7 Yazı — yerinde MTEXT düzenleyicisinin saf metin arabelleği (DOM yok; src/text/editorui.js kullanır).
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Kullanıcı düz metni bir <textarea>'da düzenler; biçim hücrelerde tutulur. Her girişte setPlain(yeni) çağrılır:
// fark (ortak önek/sonek) hücrelere uygulanır, biçim korunur. Araç çubuğu seçim aralığına (textarea selectionStart/End,
// düz metin konumları) format / stack / paraAlign uygular. toMText() değişiklik yoksa kaynak dizgeyi aynen döndürür.
import { parseMText, cellsPlain, serializeMText, applyPlainEdit, applyFormat, stackRange, unstackAt, formatAt, spliceCells } from './mtext.js';

/** Yazı tipi belirtimi 'Ad|b1|i0|c162|p34' → { name, b, i, rest[] } */
export function parseFontSpec(spec) {
  const parts = String(spec ?? '').split('|');
  const o = { name: parts[0] || '', b: false, i: false, rest: [] };
  for (const p of parts.slice(1)) {
    if (/^b[01]$/.test(p)) o.b = p === 'b1';
    else if (/^i[01]$/.test(p)) o.i = p === 'i1';
    else if (p) o.rest.push(p);
  }
  return o;
}
export function fontSpec({ name, b, i, rest = [] }) {
  return [name || 'Arial', `b${b ? 1 : 0}`, `i${i ? 1 : 0}`, ...rest].join('|');
}

/** Paragraf kodlarında hizalamayı ayarla: a = 'l' | 'c' | 'r' | 'j' | null (kaldır). Diğer \p alt kodları korunur. */
export function setParaAlign(pp, a) {
  let s = String(pp || '').replace(/\\p([^;]*);/g, (_, body) => {
    const keep = body.replace(/^x/, '').split(',').filter((t) => t && !/^q[lcrjd]$/.test(t));
    return keep.length ? `\\p${body.startsWith('x') ? 'x' : ''}${keep.join(',')};` : '';
  });
  if (a) s += `\\pxq${a};`;
  return s;
}
export function paraAlignOf(pp) {
  const m = /\\p[^;]*\bq([lcrjd])/.exec(String(pp || '').replace(/\\px/g, '\\p,'));
  return m ? m[1] : null;
}

export class MTextBuffer {
  constructor(src = '') {
    this.src = String(src ?? '');
    const p = parseMText(this.src);
    this.cells = p.cells;
    this.pp0 = p.pp0;
    this.dirty = false;
  }
  plain() { return cellsPlain(this.cells); }
  /** Textarea girişi: yeni düz metin */
  setPlain(s) {
    const n = String(s ?? '').replace(/\r\n?/g, '\n');
    if (n === this.plain()) return false;
    this.cells = applyPlainEdit(this.cells, n);
    this.dirty = true;
    return true;
  }
  format(a, b, patch) { if (a === b) return false; this.cells = applyFormat(this.cells, a, b, patch); this.dirty = true; return true; }
  formatAt(pos) { return formatAt(this.cells, pos); }
  /** Kalın / italik aç-kapa: yazı tipi belirtimindeki b/i bayrağı (yazı tipi yoksa baseFont) */
  toggleFontFlag(a, b, flag, baseFont = 'Arial') {
    if (a === b) return false;
    const cur = parseFontSpec(this.formatAt(Math.min(a, b)).f || baseFont);
    const on = !cur[flag];
    let pos = 0;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    this.cells = this.cells.map((c) => {
      const s = pos, e = pos + c.ch.length; pos = e;
      if (c.para || c.col || !(s < hi && e > lo)) return c;
      const fs = parseFontSpec(c.f?.f || baseFont);
      fs[flag] = on;
      return { ...c, f: { ...(c.f || {}), f: fontSpec(fs) } };
    });
    this.dirty = true;
    return true;
  }
  /** Seçime yazı tipi adı (kalın/italik bayrakları korunur); boş ad: yazı tipi kodunu kaldır */
  setFontName(a, b, name, baseFont = 'Arial') {
    if (a === b) return false;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    let pos = 0;
    this.cells = this.cells.map((c) => {
      const s = pos, e = pos + c.ch.length; pos = e;
      if (c.para || c.col || !(s < hi && e > lo)) return c;
      const f = { ...(c.f || {}) };
      if (!name) { delete f.f; return { ...c, f }; }
      const fs = parseFontSpec(f.f || baseFont);
      f.f = fontSpec({ ...fs, name });
      return { ...c, f };
    });
    this.dirty = true;
    return true;
  }
  stack(a, b, kind = null) { const r = stackRange(this.cells, a, b, kind); if (!r) return false; this.cells = r; this.dirty = true; return true; }
  unstack(pos) {
    const r = unstackAt(this.cells, pos);
    if (r.length === this.cells.length && r.every((c, i) => c === this.cells[i])) return false;
    this.cells = r; this.dirty = true; return true;
  }
  /** Konumun bulunduğu paragrafın paragraf kodları üzerinde işlem */
  _paraOwner(pos) {
    let p = 0, owner = null;
    for (const c of this.cells) { if (p + c.ch.length > pos) break; if (c.para) owner = c; p += c.ch.length; }
    return owner; // null: ilk paragraf (pp0)
  }
  paraAlign(pos, a) {
    const owner = this._paraOwner(pos);
    if (owner) {
      const i = this.cells.indexOf(owner);
      this.cells = this.cells.slice();
      this.cells[i] = { ...owner, pp: setParaAlign(owner.pp, a) };
    } else this.pp0 = setParaAlign(this.pp0, a);
    this.dirty = true;
    return true;
  }
  paraAlignAt(pos) { const o = this._paraOwner(pos); return paraAlignOf(o ? o.pp : this.pp0); }
  /** İmleçte sütun sonu (\N) */
  insertColumnBreak(pos) {
    const at = spliceCells(this.cells, pos, pos, '\u0000');
    this.cells = at.map((c) => (c.ch === '\u0000' ? { ch: '\n', col: true } : c));
    this.dirty = true;
    return true;
  }
  /** Özel simge ekle (Ø ° ± …) — düz metin olarak */
  insertText(pos, s) { this.cells = spliceCells(this.cells, pos, pos, s); this.dirty = true; return true; }
  toMText() { return this.dirty ? serializeMText(this.cells, this.pp0) : this.src; }
}
