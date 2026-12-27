// Ü3.7 Yazı — yerinde MTEXT düzenleyicisinin saf metin arabelleği (DOM yok; src/text/editorui.js kullanır).
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Kullanıcı düz metni bir <textarea>'da düzenler; biçim hücrelerde tutulur. Her girişte setPlain(yeni) çağrılır:
// fark (ortak önek/sonek) hücrelere uygulanır, biçim korunur. Araç çubuğu seçim aralığına (textarea selectionStart/End,
// düz metin konumları) format / stack / paraAlign uygular. toMText() değişiklik yoksa kaynak dizgeyi aynen döndürür.
import { parseMText, cellsPlain, serializeMText, applyPlainEdit, plainDiff, cleanFmt, applyFormat, stackRange, unstackAt, formatAt, spliceCells, mergeFmt, explicitAlign } from './mtext.js';
import { caseMapper } from './convert.js';
import { setIndent, LIST_INDENT, listMark, nextMark } from './paraprops.js';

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
    const keep = body.replace(/^x/, '').split(',').filter((t) => t && !/^q[lcrjd*]$/.test(t));
    return keep.length ? `\\p${body.startsWith('x') ? 'x' : ''}${keep.join(',')};` : '';
  });
  if (a) s += `\\pxq${a};`;
  return s;
}
export function paraAlignOf(pp) {
  return explicitAlign(pp) ?? null;
}
/** Hücreye yazı tipi belirtimi (SHX kodu \F çakışır, kaldırılır) */
const withFont = (f, spec) => mergeFmt(f, spec ? { f: spec } : { f: null, F: null });

export class MTextBuffer {
  /** attachmentPoint: hiza kodu olmayan paragrafın varsayılan hizası ekleme noktasından gelir (1/4/7 sol, 2/5/8 orta, 3/6/9 sağ) */
  constructor(src = '', { attachmentPoint = 1 } = {}) {
    this.defAlign = ['l', 'c', 'r'][((attachmentPoint || 1) - 1) % 3] || 'l';
    /** Seçim yokken seçilen biçim: { pos, f } — bu konuma yazılacak sonraki metin bu biçimi alır (AutoCAD) */
    this.pending = null;
    this.src = String(src ?? '');
    const p = parseMText(this.src);
    this.cells = p.cells;
    this.pp0 = p.pp0;
    this.dirty = false;
  }
  plain() { return cellsPlain(this.cells); }
  /** Textarea girişi: yeni düz metin; caret: girişten sonraki imleç (biliniyorsa) */
  setPlain(s, caret = null) {
    const n = String(s ?? '').replace(/\r\n?/g, '\n');
    const old = this.plain();
    if (n === old) return false;
    const ins = this._insertion(old, n);
    if (ins && this.pending) {
      this.cells = spliceCells(this.cells, ins.pos, ins.pos, ins.text, { fmt: this.pending.f });
      this.pending = ins.text.endsWith('\n') ? { pos: ins.pos + ins.text.length, f: this.pending.f } : null;
    } else {
      this.cells = applyPlainEdit(this.cells, n, caret);
      this.pending = null;
      // Enter: yeni satır, basılan yerdeki biçimle sürer
      const d = plainDiff(old, n, caret);
      if (d.text === '\n' && d.endOld === d.start && d.start > 0 && old[d.start - 1] !== '\n') {
        const f = cleanFmt(formatAt(this.cells, d.start - 1));
        if (Object.keys(f).length) this.pending = { pos: d.start + 1, f };
      }
      if (d.text.includes('\n') || old.slice(d.start, d.endOld).includes('\n')) this._renumber(old, d);
    }
    this.dirty = true;
    return true;
  }
  /** Bekleyen biçimin konumunda salt ekleme mi: { pos, text } (yinelenen harflerde fark konumu kayar; konum açıkça denetlenir) */
  _insertion(old, n) {
    const pos = this.pending?.pos, len = n.length - old.length;
    if (pos == null || len <= 0 || pos > old.length) return null;
    return n.slice(0, pos) === old.slice(0, pos) && n.slice(pos + len) === old.slice(pos) ? { pos, text: n.slice(pos, pos + len) } : null;
  }
  /** İmleç taşındı / seçim yapıldı: bekleyen biçim başka yerde geçersizdir */
  caretMoved(a, b = a) { if (this.pending && (a !== b || a !== this.pending.pos)) this.pending = null; }
  /** İmlece yazılacak metnin biçimi (araç çubuğu durumu) */
  caretFormat(pos) {
    if (this.pending?.pos === pos) return { ...this.pending.f };
    const c = spliceCells(this.cells, pos, pos, '\u0001').find((x) => x.ch === '\u0001');
    return { ...(c?.f || {}) };
  }
  _setPending(pos, f) { this.pending = { pos, f: cleanFmt(f) }; return true; }
  format(a, b, patch) { if (a === b) return this._setPending(a, mergeFmt(this.caretFormat(a), patch)); this.cells = applyFormat(this.cells, a, b, patch); this.dirty = true; return true; }
  formatAt(pos) { return formatAt(this.cells, pos); }
  /** Kalın / italik aç-kapa: yazı tipi belirtimindeki b/i bayrağı (yazı tipi yoksa baseFont) */
  toggleFontFlag(a, b, flag, baseFont = 'Arial') {
    if (a === b) {
      const f = this.caretFormat(a), fs = parseFontSpec(f.f || baseFont);
      return this._setPending(a, withFont(f, fontSpec({ ...fs, [flag]: !fs[flag] })));
    }
    const cur = parseFontSpec(this.formatAt(Math.min(a, b)).f || baseFont);
    const on = !cur[flag];
    let pos = 0;
    const lo = Math.min(a, b), hi = Math.max(a, b);
    this.cells = this.cells.map((c) => {
      const s = pos, e = pos + c.ch.length; pos = e;
      if (c.para || c.col || !(s < hi && e > lo)) return c;
      const fs = parseFontSpec(c.f?.f || baseFont);
      fs[flag] = on;
      return { ...c, f: withFont(c.f, fontSpec(fs)) };
    });
    this.dirty = true;
    return true;
  }
  /** Seçime yazı tipi adı (kalın/italik bayrakları korunur); boş ad: yazı tipi kodunu kaldır */
  setFontName(a, b, name, baseFont = 'Arial') {
    const put = (f) => withFont(f, name ? fontSpec({ ...parseFontSpec(f?.f || baseFont), name }) : null);
    if (a === b) return this._setPending(a, put(this.caretFormat(a)));
    const lo = Math.min(a, b), hi = Math.max(a, b);
    let pos = 0;
    this.cells = this.cells.map((c) => {
      const s = pos, e = pos + c.ch.length; pos = e;
      if (c.para || c.col || !(s < hi && e > lo)) return c;
      return { ...c, f: put(c.f) };
    });
    this.dirty = true;
    return true;
  }
  /** Seçimin (seçim yoksa bütün metnin) harf düzeni; uzunluk ve biçim değişmez */
  changeCase(a, b, mode, locale) {
    const lo = a === b ? 0 : Math.min(a, b), hi = a === b ? Infinity : Math.max(a, b), f = caseMapper(mode, locale);
    let pos = 0;
    this.cells = this.cells.map((c) => {
      const s = pos; pos += c.ch.length;
      if (!(s < hi && pos > lo)) return c;
      if (c.raw != null || c.stack || c.ch.length !== 1) { for (const x of c.ch) f(x); return c; }
      const n = f(c.ch); return n === c.ch ? c : { ...c, ch: n };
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
    for (const c of this.cells) { if (p + c.ch.length > pos) break; if (c.para || c.col) owner = c; p += c.ch.length; }
    return owner; // null: ilk paragraf (pp0)
  }
  /** Paragrafta geçerli hiza (hiza kodu sonraki paragraflarda sürer); yoksa null: varsayılan */
  _effAlign(owner) {
    let al = explicitAlign(this.pp0) ?? null;
    if (owner) for (const c of this.cells) { if (c.para || c.col) { const x = explicitAlign(c.pp); if (x !== undefined) al = x; } if (c === owner) break; }
    return al;
  }
  /** Yalnız bu paragrafı hizalar (a: 'l' | 'c' | 'r' | 'j' | null = varsayılan); sonraki paragraf eski hizasında sabitlenir */
  paraAlign(pos, a) {
    const owner = this._paraOwner(pos), i = owner ? this.cells.indexOf(owner) : -1;
    const was = this._effAlign(owner);
    const pi = this.cells.slice(0, Math.max(0, i)).findLastIndex((c) => c.para || c.col);
    const prev = owner ? this._effAlign(pi >= 0 ? this.cells[pi] : null) : null;
    const now = a ?? (prev ? this.defAlign : null); // varsayılana dönüş: önceki paragrafın hizası sürmesin
    this.cells = this.cells.slice();
    const ni = this.cells.findIndex((c, k) => k > i && (c.para || c.col));
    if (ni >= 0 && explicitAlign(this.cells[ni].pp) === undefined && was !== now) this.cells[ni] = { ...this.cells[ni], pp: setParaAlign(this.cells[ni].pp, was ?? this.defAlign) };
    if (owner) this.cells[i] = { ...owner, pp: setParaAlign(owner.pp, now) };
    else this.pp0 = setParaAlign(this.pp0, now);
    this.dirty = true;
    return true;
  }
  /** Seçimin değdiği paragrafların hücre aralıkları: [{ owner: sahip hücrenin dizini (-1: ilk paragraf), a, b }] */
  _paras(a, b) {
    const out = [{ owner: -1, a: 0, b: 0, s: 0, e: 0 }];
    let pos = 0;
    this.cells.forEach((c, i) => {
      if (c.para || c.col) { const q = out.at(-1); q.b = i; q.e = pos; pos += c.ch.length; out.push({ owner: i, a: i + 1, b: i + 1, s: pos, e: pos }); return; }
      pos += c.ch.length; const q = out.at(-1); q.b = i + 1; q.e = pos;
    });
    return out.filter((q) => q.s <= Math.max(a, b) && q.e >= Math.min(a, b));
  }
  /**
   * Madde imi / numara listesini açar ya da kapatır (kind: '•' | '1.'). Seçimdeki bütün dolu paragraflar; imleç kayması döner.
   * Girintiler \p koduyla yazılır; listeden sonraki paragraf girintisiz başlatılır.
   */
  toggleList(a, b, kind) {
    const P = this._paras(a, b), txt = (q) => cellsPlain(this.cells.slice(q.a, q.b));
    const same = (m) => m && (kind === '•' ? m[0] === '•' : /^\d/.test(m));
    const off = P.every((q) => same(listMark(txt(q))));
    const after = P.at(-1).b; // listeyi izleyen paragrafın sahibi
    const cells = this.cells.slice();
    if (cells[after] && !/\\p[^;]*[il]-?[\d.]/.test(cells[after].pp || '')) cells[after] = { ...cells[after], pp: setIndent(cells[after].pp, null) };
    let shift = 0, n = P.length;
    for (const q of P.slice().reverse()) {
      const old = listMark(txt(q)), mark = off ? '' : kind === '•' ? '•\t' : `${n}.\t`; n--;
      const f = cells[q.a]?.f || {};
      cells.splice(q.a, q.b > q.a ? old.length : 0, ...[...mark].map((ch) => ({ ch, f })));
      const pp = setIndent(q.owner < 0 ? this.pp0 : cells[q.owner].pp, off ? null : LIST_INDENT);
      if (q.owner < 0) this.pp0 = pp; else cells[q.owner] = { ...cells[q.owner], pp };
      if (q === P[0]) shift = mark.length - old.length;
    }
    this.cells = cells; this.dirty = true;
    return shift;
  }
  /**
   * Listeye madde girince / çıkınca izleyen maddelerin numarası kaydırılır. d: old'dan şimdiki metne fark. Yalnız değişiklikten önce
   * ardışık olan maddeler (3. → 4. → …); elle verilmiş başka bir numara korunur.
   */
  _renumber(old, d) {
    const now = this.plain(), start = (s, p) => p === 0 || s[p - 1] === '\n';
    let s = d.endNew;
    if (!start(now, s) || !start(old, d.endOld)) { s = now.indexOf('\n', s) + 1; if (!s) return; }
    const so = s - d.endNew + d.endOld, before = (x, p) => (p > 0 ? listMark(x.slice(x.lastIndexOf('\n', p - 2) + 1, p - 1)) : '');
    let cur = listMark(now.slice(s)), want = before(now, s);
    if (!cur || nextMark(before(old, so)) !== cur) return;
    if (want) want = nextMark(want);
    else for (let p = start(old, d.start) ? d.start : old.indexOf('\n', d.start) + 1; p > 0 || p === d.start; p = old.indexOf('\n', p) + 1) { if (p >= so) break; want = listMark(old.slice(p)); if (want) break; } // baştaki madde silindi: liste onun numarasıyla sürer
    if (!want || want === cur) return;
    const jobs = [];
    for (let p = s; ;) {
      jobs.push({ p, n: cur.length - 1, t: want.slice(0, -1) });
      const q = now.indexOf('\n', p) + 1, m = q ? listMark(now.slice(q)) : '';
      if (!m || m !== nextMark(cur)) break;
      p = q; cur = m; want = nextMark(want);
    }
    for (const j of jobs.reverse()) this.cells = spliceCells(this.cells, j.p, j.p + j.n, j.t, { inherit: 'first' });
  }
  /** Listede Enter: sıradaki madde eklenir; boş maddede liste biter. Yeni imleç konumu ya da null (liste değil) */
  listEnter(pos) {
    const q = this._paras(pos, pos).at(-1), body = cellsPlain(this.cells.slice(q.a, q.b)), m = listMark(body);
    if (!m || pos < q.s + m.length) return null;
    const old = this.plain();
    if (body === m) { this.cells = [...this.cells.slice(0, q.a), ...this.cells.slice(q.b)]; const pp = setIndent(q.owner < 0 ? this.pp0 : this.cells[q.owner].pp, null); if (q.owner < 0) this.pp0 = pp; else this.cells[q.owner] = { ...this.cells[q.owner], pp }; this.dirty = true; this._renumber(old, { start: q.s, endOld: q.s + m.length, endNew: q.s }); return q.s; }
    const mk = nextMark(m);
    this.cells = spliceCells(this.cells, pos, pos, `\n${mk}`); this.dirty = true; this._renumber(old, { start: pos, endOld: pos, endNew: pos + 1 + mk.length });
    return pos + 1 + mk.length;
  }
  paraAlignAt(pos) { return this._effAlign(this._paraOwner(pos)); }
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
