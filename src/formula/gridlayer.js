// Formül katmanı: GridModel (src/ui/grid.js) üzerine formüllü hücreler ve hesap sütunları. Saf mantık, DOM yok.
//
// Koordinatlar XLSX dışa aktarmasıyla aynıdır: 1. satır başlık, veri satırı i (kaynak sırası, sıralama / süzgeçten
// bağımsız) → satır i+2; sütun harfi ızgara sütun sırası (A = ilk sütun; hesap sütunları sonda).
// Başvurular:
//   A2, $B$3, A2:A20, B:B                 hücre / aralık (kaynak satır sırası)
//   [alan]  [Devre.alan]  [Satır.alan]    aynı satırın alanı (sütun anahtarı, etiketi ya da "etiket [birim]")
//   [P1/3.Ib]  [#5.Ib]                    adı (satır adları: rowNames) ya da A1 satır numarası verilen satırın alanı
// Düzenlenebilir hücreye '=' ile başlayan girdi formüldür; sonucu sütun türüne göre doğrulanır ve BEKLEYEN DÜZENLEME
// olarak yazılır (Uygula → belge; tek geri alma adımı). Formül metni ızgara geri al / yinele adımına bağlıdır.
// "'=" ile başlayan girdi düz metindir (Excel gibi). Hesap sütunu: salt okunur, her satırda aynı (göreli) formül.
import { FormulaEngine, cellKey, keyCell } from './deps.js';
import { parse, toText, shiftAst, walk } from './parser.js';
import { FormulaSyntaxError, colLetters, foldName } from './lexer.js';
import { ERR, isErr, errText, toStr } from './values.js';
import { parseCell, sameValue } from '../ui/grid.js';
import { t, tn } from '../i18n.js';
import { convertFormula, shownFormula } from './notation.js';

const SAME_ROW = new Set(['DEVRE', 'SATIR', 'ROW', 'BU', 'THIS', 'NESNE', 'BLOK', 'KAYIT', 'OGE']);
const isFormulaText = (t) => typeof t === 'string' && t.length > 1 && t[0] === '=';
const plainOut = (v) => (v == null || typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean' || isErr(v) ? v : String(v));

/**
 * Hesap sütunu tanımı → ızgara sütunu.
 * @param {{key, label, formula, unit?, digits?}} def
 */
export function calcColumn(def, layerRef) {
  return {
    key: def.key, label: def.label || def.key, unit: def.unit || undefined, digits: def.digits ?? 4, xh: def.label || def.key,
    type: 'num', readOnly: true, calc: true, nullable: true, width: def.width || 90, title: t('Hesap sütunu: {formula}', { formula: layerRef.shown ? layerRef.shown(def.formula) : def.formula }),
    get: (row) => layerRef.layer?.calcDisplay(row, def.key) ?? null,
  };
}

export class FormulaLayer {
  /**
   * @param {import('../ui/grid.js').GridModel} model  hesap sütunları model.columns içinde (calcColumn) olmalı
   * @param {{locale?: 'tr'|'en', formulas?: Record<string, Record<string, string>>, calc?: {key, label, formula}[],
   *          rowNames?: (row) => string[], aliases?: string[], functions?: Map, host?: any}} opt
   */
  constructor(model, opt = {}) {
    this.model = model;
    // rows: ızgara kaynağın bir bölümünü gösterirken bütün satırlar; A1 satır numaraları görünen satırlara göre kaymaz
    this.full = opt.rows || null;
    this.fullIndex = this.full && new Map(this.full.map((r, i) => [r, i]));
    this.recalc = opt.recalc || null; // (değişiklikler) → değişti mi: bekleyen değerlere bağlı sütunları (col.derived) yeniler
    this.loop = false;
    this.locale = opt.locale || (model.decimalComma === false ? 'en' : 'tr');
    this.notation = opt.notation || this.locale; // girilen ve gösterilen yazım; motor ve kayıt this.locale yazımıyla çalışır (notation.js)
    this.calcDefs = (opt.calc || []).filter((d) => d && d.key && d.formula);
    this.rowNames = opt.rowNames || null;
    this.aliases = new Set([...SAME_ROW, ...(opt.aliases || []).map(foldName)]);
    this.errors = new Map(); // formül anahtarı → hata metni (sonuç sütun türüne uymuyor)
    this.dirty = false;
    this._internal = 0;
    this._nameIndex = null;
    this.engine = new FormulaEngine({
      locale: this.locale, functions: opt.functions || null, host: opt.host || null,
      getValue: (s, r, c) => this._value(r, c),
      bounds: () => ({ rows: this.rows.length + 1, cols: this.model.columns.length }),
      resolveProp: (path, pos) => this.resolveProp(path, pos),
      onValue: (key, value, cell) => this._write(key, value, cell),
    });
    // model kancaları: girdi değişikliği → bağımlılar; toplu düzenleme → formül girdisi; aşağı doldur → formül kopyası
    const prev = model.onChange;
    model.onChange = (w, info) => { this._onModel(w, info); prev?.(w, info); };
    this._origApply = model.applyBatch.bind(model);
    model.applyBatch = (items, label) => this.applyBatch(items, label);
    this._origFill = model.fillDown.bind(model);
    model.fillDown = () => this.fillDown();
    this.load(opt.formulas || {});
  }

  // ---------------------------------------------------------------- koordinatlar
  get rows() { return this.full || this.model.rows; }
  /** Izgara satır dizini → kaynak satır dizini */
  _src(i) { return this.full ? this.fullIndex.get(this.model.rows[i]) : i; }
  /** Kaynak satır dizini → ızgara satır dizini (gösterilmiyorsa -1) */
  _shown(i) { return this.full ? this.model.rowIndex.get(this.full[i]) ?? -1 : i; }
  rowIndexOfKey(key) {
    if (!this.full) { const i = this.model.byKey.get(key); return i == null ? -1 : i; }
    this._fullKeys ||= new Map(this.full.map((r, i) => [this.model.keyOf(r, i), i]));
    return this._fullKeys.get(key) ?? -1;
  }
  /** Görünüm satırı → A1 satır dizini (0 tabanlı; başlık 0) */
  rOfView(vr) { const i = this.model.view[vr]; return i == null ? -1 : this._src(i) + 1; }
  cellOf(vr, c) { const r = this.rOfView(vr); return r < 0 ? null : { sheet: 0, r, c }; }
  /** A1 adı (ör. "C5") */
  a1(vr, c) { const r = this.rOfView(vr); return r < 0 ? '' : `${colLetters(c)}${r + 1}`; }
  colLabel(c) { return colLetters(c); }
  rowLabel(vr) { const r = this.rOfView(vr); return r < 0 ? '' : String(r + 1); }

  _value(r, c) {
    const col = this.model.columns[c];
    if (!col) return null;
    if (r === 0) return col.label || col.key;
    const i = r - 1;
    if (i >= this.rows.length) return null;
    if (col.calc) return null; // hesap sütunu motordan okunur
    if (this.loop && col.derived) return ERR.CYCLE;
    const k = this._shown(i), v = k < 0 ? this.model.baseOf(this.rows[i], col) : this.model._valueByIndex(k, col);
    if (v === '' && col.type !== 'text') return null;
    return plainOut(v);
  }

  /** Sütun: anahtar, etiket ya da "etiket [birim]" (Türkçe büyük harfe katlanarak) */
  findColumn(name) {
    const F = foldName(String(name).trim());
    const cols = this.model.columns;
    const tries = [(c) => c.key, (c) => c.label, (c) => c.xh, (c) => (c.unit ? `${c.label} [${c.unit}]` : null)];
    for (const t of tries) { const i = cols.findIndex((c) => t(c) != null && foldName(t(c)) === F); if (i >= 0) return i; }
    return -1;
  }
  _rowByName(name) {
    if (!this._nameIndex) {
      this._nameIndex = new Map();
      if (this.rowNames) this.rows.forEach((row, i) => { for (const n of this.rowNames(row) || []) { const k = foldName(String(n)); if (k && !this._nameIndex.has(k)) this._nameIndex.set(k, i); } });
    }
    const t = String(name).trim();
    if (/^#\d+$/.test(t)) { const i = Number(t.slice(1)) - 2; return i >= 0 && i < this.rows.length ? i : -1; }
    const i = this._nameIndex.get(foldName(t));
    return i == null ? -1 : i;
  }
  /** Özellik başvurusu → hücre ({sheet, r, c}) ya da hata */
  resolveProp(path, pos) {
    const p = String(path);
    const whole = this.findColumn(p);
    if (whole >= 0) return pos.r >= 1 ? { sheet: 0, r: pos.r, c: whole } : ERR.REF;
    for (let k = p.lastIndexOf('.'); k > 0; k = p.lastIndexOf('.', k - 1)) {
      const pre = p.slice(0, k).trim(), field = p.slice(k + 1).trim();
      const c = this.findColumn(field);
      if (c < 0) continue;
      if (this.aliases.has(foldName(pre))) return pos.r >= 1 ? { sheet: 0, r: pos.r, c } : ERR.REF;
      const i = this._rowByName(pre);
      if (i >= 0) return { sheet: 0, r: i + 1, c };
      return ERR.REF;
    }
    return ERR.NAME;
  }

  // ---------------------------------------------------------------- yükleme
  /** Kayıtlı formüller + hesap sütunları motorla kurulur; sonuçlar bekleyen düzenleme olarak yazılır */
  load(formulas = {}) {
    this.engine.clear();
    this.errors.clear();
    this.loadErrors = [];
    this._internal++;
    try {
      this.engine.batch(() => {
        for (const [rowKey, m] of Object.entries(formulas || {})) {
          const i = this._rowKey(rowKey);
          if (i < 0 || !m) continue;
          for (const [colKey, text] of Object.entries(m)) {
            const c = this.model.colIndex(colKey);
            if (c < 0 || !isFormulaText(text) || this.model.columns[c].calc) continue;
            const r = this.engine.setFormula({ sheet: 0, r: i + 1, c }, text);
            if (!r.ok) this.loadErrors.push({ rowKey, colKey, error: r.error });
          }
        }
        this._setupCalc();
      });
    } finally { this._internal--; }
    this._settle();
    this.dirty = false;
  }
  _rowKey(rowKey) {
    const i = this.rowIndexOfKey(rowKey);
    return i < 0 && /^\d+$/.test(rowKey) ? this.rowIndexOfKey(Number(rowKey)) : i;
  }
  /**
   * Bekleyen değerlere bağlı sütunlar (Ib, %e, Iz denetimi) yenilenir; onları okuyan formüller değişirse yeniden denenir.
   * Yakınsamazsa (P = Ib·3 gibi) sütunlar döngü hatası verir, denetim "kontrol edilemedi" olur.
   */
  _settle() {
    if (!this.recalc) return;
    this.loop = false;
    const keys = () => { const c = []; this.model.columns.forEach((x, i) => { if (x.derived) c.push(i); }); return this.rows.flatMap((_, i) => c.map((x) => cellKey(0, i + 1, x))); };
    const touch = () => { this._internal++; try { return this.engine.touch(keys()).size; } finally { this._internal--; } };
    for (let k = 0; k < 20; k++) if (!this.recalc(this.model.changes()) || !touch()) return;
    this.recalc(null); this.loop = true; touch();
  }
  _setupCalc() {
    for (const def of this.calcDefs) {
      const c = this.model.colIndex(def.key);
      if (c < 0) continue;
      let ast;
      try { ast = parse(def.formula, { locale: this.locale, functions: this.engine.functions }); } catch (err) { def.error = err.message; continue; }
      def.error = null;
      for (let i = 0; i < this.rows.length; i++) {
        const a = i === 0 ? ast : shiftAst(ast, i, 0);
        this.engine.setFormula({ sheet: 0, r: i + 1, c }, '=' + toText(a, { locale: this.locale }), { ast: a });
      }
    }
  }

  // ---------------------------------------------------------------- değerler
  /** Formül sonucunu bekleyen düzenleme olarak yazar (hesap sütunlarında yalnız motor değeri) */
  _write(key, value, cell) {
    const col = this.model.columns[cell.c];
    if (!col || col.calc || cell.r < 1) return;
    const i = this._shown(cell.r - 1), row = this.model.rows[i];
    if (!row) return; // gösterilmeyen satır: değeri yalnız formüllerde kullanılır, bekleyen düzenleme olmaz
    const rk = this.model.keyOf(row, i);
    if (!this._canFormula(i, cell.c)) { this.errors.set(key, t('Salt okunur hücre')); this.model._rawSet(rk, col.key, false); return; } // ör. katman sonradan kilitlendi
    if (isErr(value)) { this.errors.set(key, errText(value, this.notation)); this.model._rawSet(rk, col.key, false); return; }
    // tür uyarlaması: sayı sütununda mantıksal 1/0; metin sütununda sayı ve mantıksal yerel yazımla (1,5 / DOĞRU)
    let out = value;
    if (typeof value === 'boolean' && (col.type === 'num' || col.type === 'int')) out = value ? 1 : 0;
    else if ((col.type || 'text') === 'text' && typeof value !== 'string') out = toStr(value, this.locale);
    const p = parseCell(col, out, row);
    if (!p.ok) { this.errors.set(key, p.error); this.model._rawSet(rk, col.key, false); return; }
    this.errors.delete(key);
    const base = this.model.baseOf(row, col);
    if (sameValue(base, p.value)) this.model._rawSet(rk, col.key, false);
    else this.model._rawSet(rk, col.key, true, p.value);
  }
  /** Hesap sütunu gösterim değeri */
  calcDisplay(row, colKey) {
    const i = this.model.rowIndex.get(row);
    const c = this.model.colIndex(colKey);
    if (i == null || c < 0) return null;
    const r = this._src(i) + 1;
    const def = this.calcDefs.find((d) => d.key === colKey);
    if (def?.error) return errText(ERR.NAME, this.notation);
    const f = this.engine.get({ sheet: 0, r, c });
    if (!f) return null;
    const v = f.value;
    if (isErr(v)) return errText(v, this.notation);
    if (typeof v === 'boolean') return this.notation === 'tr' ? (v ? 'DOĞRU' : 'YANLIŞ') : v ? 'TRUE' : 'FALSE';
    return v;
  }
  /** Görünüm hücresinin formül metni (yoksa null) */
  formulaAt(vr, c) { const cell = this.cellOf(vr, c); const s = cell ? this.engine.text(cell) : null; return s == null ? s : this.shown(s); }
  /** Saklanan formül metni → arayüz yazımı */
  shown(text) { return this.notation === this.locale ? text : shownFormula(text, this.notation, this.engine.functions); }
  /** Formül hücresi bilgisi (görünüm): {text?, cls, title} */
  cellInfo(vr, c) {
    const cell = this.cellOf(vr, c);
    if (!cell) return null;
    const f = this.engine.get(cell);
    if (!f) return null;
    const key = cellKey(0, cell.r, c);
    const col = this.model.columns[c];
    if (col.calc) return isErr(f.value) ? { cls: 'fe', title: `${this.shown(f.text)} → ${errText(f.value, this.notation)}` } : null;
    const err = this.errors.get(key);
    if (err) return { text: isErr(f.value) ? errText(f.value, this.notation) : errText(ERR.VALUE, this.notation), cls: 'fx fe', title: `${this.shown(f.text)} → ${err}` };
    return { cls: 'fx', title: this.shown(f.text) };
  }
  get formulaCount() { let n = 0; for (const f of this.engine.entries()) if (!this.model.columns[f.cell.c]?.calc) n++; return n; }

  // ---------------------------------------------------------------- düzenleme
  _onModel(w, info) {
    if (this._internal) return;
    if (w !== 'edit') return;
    this._internal++;
    try {
      if (Array.isArray(info)) {
        const keys = [];
        for (const x of info) {
          const i = this.model.byKey.get(x.key), c = this.model.colIndex(x.colKey);
          if (i == null || c < 0) continue;
          keys.push(cellKey(0, this._src(i) + 1, c));
          if (this.model.columns[c].live) this.model.columns.forEach((o, j) => { if (o.live && j !== c) keys.push(cellKey(0, this._src(i) + 1, j)); }); // bağlı alanlar (yarıçap → çap)
        }
        if (keys.length) this.engine.touch(keys);
      } else {
        // ayrıntısız değişiklik (ör. discard): hepsi yeniden
        this.errors.clear();
        const changed = this.engine.recalcAll();
        void changed;
        for (const f of this.engine.entries()) this._write(f.key, f.value, f.cell);
      }
    } finally { this._internal--; }
    this._settle();
  }

  /** Hücre formül alabilir mi (salt okunur ve hesap sütunu hayır) */
  _canFormula(i, c) {
    const col = this.model.columns[c];
    if (!col || col.calc) return false;
    const ro = col.readOnly;
    if (typeof ro === 'function') { try { return !ro(this.model.rows[i]); } catch { return false; } }
    return !ro;
  }

  /**
   * GridModel.applyBatch yerine: '=' ile başlayan metin formül olur; formüllü hücreye düz değer formülü kaldırır.
   * Formül metni değişiklikleri ızgara geri alma adımına kanca olarak eklenir (tek adım).
   */
  applyBatch(items, label = t('Düzenleme')) {
    const m = this.model;
    const plain = [], fch = [], errors = [];
    let skipped = 0;
    for (const it0 of items || []) {
      let it = it0;
      let c = it.c;
      if (c == null && it.colKey != null) c = m.colIndex(it.colKey);
      const i = it.vr != null ? m.view[it.vr] : m.byKey.get(it.key);
      if (i == null || c == null || c < 0) { plain.push(it); continue; }
      const cell = { sheet: 0, r: this._src(i) + 1, c };
      const text = 'text' in it ? it.text : undefined;
      const had = this.engine.text(cell);
      const unlink = () => { for (const k of m.columns[c].links || []) { const j = m.colIndex(k); if (j < 0 || j === c) continue; const at = { ...cell, c: j }, f = this.engine.text(at); if (f != null || m._snap(m.keyOf(m.rows[i], i), k).has) fch.push({ cell: at, i, c: j, before: f, after: null, drop: true }); } }; // son yazılan bağlı alan geçerlidir
      if (isFormulaText(typeof text === 'string' ? text.trim() : text)) {
        if (!this._canFormula(i, c)) { skipped++; continue; }
        let ftext = text.trim(), ast;
        try { if (!it.stored) ftext = convertFormula(ftext, this.notation, this.locale, this.engine.functions); ast = parse(ftext, { locale: this.locale, functions: this.engine.functions }); } catch (err) {
          if (!(err instanceof FormulaSyntaxError)) throw err;
          errors.push({ vr: it.vr ?? m.viewIndexOfKey(m.keyOf(m.rows[i], i)), c, key: m.keyOf(m.rows[i], i), colKey: m.columns[c].key, error: t('Formül: {msg}', { msg: err.message }) });
          continue;
        }
        if (had !== ftext) { unlink(); fch.push({ cell, i, c, before: had, after: ftext, ast }); }
        continue;
      }
      if (typeof text === 'string' && text.startsWith("'=")) it = { ...it, text: text.slice(1) };
      const ok = this._canFormula(i, c) && parseCell(m.columns[c], 'value' in it ? it.value : it.text, m.rows[i]).ok; // geçersiz değer formülü silmez
      if (ok && had != null) fch.push({ cell, i, c, before: had, after: null });
      if (ok && m.columns[c].links && this.formulaCount) unlink();
      plain.push(it);
    }
    if (!fch.length) {
      const r = this._origApply(plain, label);
      return { ...r, skipped: r.skipped + skipped, errors: [...r.errors, ...errors] };
    }
    // 1) formül değişikliklerinin hücre anlık görüntüsü (önce)
    const snaps = fch.map((f) => { const row = m.rows[f.i]; const key = m.keyOf(row, f.i); const colKey = m.columns[f.c].key; return { key, colKey, before: m._snap(key, colKey) }; });
    // 2) formüller motora (toplu, tek yeniden hesap); sonuçlar _write ile bekleyen düzenleme olur
    this._internal++;
    for (const [k, f] of fch.entries()) if (f.drop) m._rawSet(snaps[k].key, snaps[k].colKey, false);
    try { this.engine.batch(() => { for (const f of fch) { if (f.after) this.engine.setFormula(f.cell, f.after, { ast: f.ast }); else this.engine.removeFormula(f.cell); } }); } finally { this._internal--; }
    // 3) düz değerler (olay → bağımlılar yeniden hesaplanır)
    const depth = m.undoStack.length;
    const top = m.undoStack[depth - 1];
    const res = this._origApply(plain, label);
    let step = m.undoStack.length > depth || m.undoStack[m.undoStack.length - 1] !== top ? m.undoStack[m.undoStack.length - 1] : null;
    // 4) formül hücrelerinin (sonra) görüntüsü adıma eklenir
    const extra = [];
    for (const s of snaps) {
      if (step?.cells.some((x) => x.key === s.key && x.colKey === s.colKey)) continue;
      extra.push({ key: s.key, colKey: s.colKey, before: s.before, after: m._snap(s.key, s.colKey) });
    }
    if (!step) {
      step = { label, cells: [] };
      m.undoStack.push(step);
      if (m.undoStack.length > m.maxHistory) m.undoStack.shift();
      m.redoStack = [];
    }
    step.cells.push(...extra);
    const fset = fch.map((f) => ({ cell: f.cell, before: f.before, after: f.after }));
    const apply = (side) => {
      this._internal++;
      try { this.engine.batch(() => { for (const f of side === 'after' ? fset : [...fset].reverse()) { const t = f[side]; if (t) this.engine.setFormula(f.cell, t); else this.engine.removeFormula(f.cell); } }); } finally { this._internal--; }
      this.dirty = true;
    };
    const pu = step.undo, pr = step.redo;
    step.undo = () => { pu?.(); apply('before'); };
    step.redo = () => { pr?.(); apply('after'); };
    this.dirty = true;
    this._settle();
    this._internal++;
    try { m._emit('edit', extra); } finally { this._internal--; }
    return { applied: res.applied + fch.length, skipped: res.skipped + skipped, errors: [...res.errors, ...errors] };
  }

  /** Aşağı doldur: formüllü kaynak hücre göreli başvurular kaydırılarak kopyalanır (Excel gibi) */
  fillDown() {
    const m = this.model;
    const items = [];
    for (const r of m.rects()) {
      const src = r.r0 === r.r1 ? r.r0 - 1 : r.r0;
      if (src < 0) continue;
      const from = r.r0 === r.r1 ? r.r0 : r.r0 + 1;
      const srcR = this.rOfView(src);
      for (let c = r.c0; c <= r.c1; c++) {
        const f = this.engine.get({ sheet: 0, r: srcR, c });
        const v = m.value(src, c);
        for (let vr = from; vr <= r.r1; vr++) {
          if (m.isReadOnly(vr, c)) continue;
          if (f && !m.columns[c].calc) items.push({ vr, c, text: '=' + toText(shiftAst(f.ast, this.rOfView(vr) - srcR, 0), { locale: this.locale }), stored: true });
          else items.push({ vr, c, value: v ?? (m.columns[c].type === 'text' ? '' : null) });
        }
      }
    }
    return m.applyBatch(items, t('Aşağı doldur'));
  }

  // ---------------------------------------------------------------- kalıcılık ve dışa aktarma
  /** {satır anahtarı: {sütun anahtarı: formül}} (hesap sütunları hariç) */
  serialize() {
    const out = {};
    for (const f of this.engine.entries()) {
      const col = this.model.columns[f.cell.c];
      if (!col || col.calc) continue;
      const i = f.cell.r - 1;
      const row = this.rows[i];
      if (!row) continue;
      const rk = String(this.model.keyOf(row, i));
      (out[rk] = out[rk] || {})[col.key] = f.text;
    }
    return out;
  }

  /**
   * XLSX formülü (dosya biçimi: İngilizce adlar, ',' ayırıcı, '.' ondalık, _xlfn. önekleri). Özellik başvuruları A1'e
   * çevrilir; sütunlar dışa aktarılan sütun sırasına yeniden eşlenir. Eşlenemeyen başvuru varsa null (yalnız değer yazılır).
   * @param {object} row  kaynak satırı
   * @param {object} col  sütun
   * @param {object[]} cols dışa aktarılan sütunlar (sırasıyla)
   * @returns {{f: string, v: any} | null}
   */
  xlsxFormula(row, col, cols) {
    const i = this.model.rowIndex.get(row);
    const c = this.model.columns.indexOf(col) >= 0 ? this.model.columns.indexOf(col) : this.model.colIndex(col.key);
    if (i == null || c < 0) return null;
    const f = this.engine.get({ sheet: 0, r: this._src(i) + 1, c });
    if (!f) return null;
    const pos = new Map(cols.map((x, j) => [x.key, j]));
    let bad = false;
    const mapRef = (n) => {
      if (n.sheet) { bad = true; return null; }
      const k = this.model.columns[n.c]?.key;
      const j = k != null ? pos.get(k) : undefined;
      const r = n.r < 1 ? n.r : this._shown(n.r - 1) + 1; // dosyada yalnız gösterilen satırlar var
      if (j == null || (n.r >= 1 && r < 1)) { bad = true; return null; }
      return { ...n, c: j, r };
    };
    let hasCol = false, foreign = false;
    const extra = this.engine.functions;
    walk(f.ast, (n) => {
      if (n.t === 'range' && n.col) hasCol = true;
      else if (n.t === 'range' && this.full) { const a = Math.min(n.a.r, n.b.r), b = Math.max(n.a.r, n.b.r); if (a < 1 || this._shown(b - 1) - this._shown(a - 1) !== b - a) hasCol = true; } // aralıkta gösterilmeyen satır var
      else if (n.t === 'fn' && (!n.known || (extra && extra.has(foldName(n.name))))) foreign = true; // Excel'in tanımadığı işlev (VC.* / eklenti)
      else if (n.t === 'name') foreign = true;
    });
    if (hasCol || foreign) return null; // tüm sütun başvurusu başlığı da kapsar; yabancı işlev #AD? olur → dosyada yalnız değer
    const text = toText(f.ast, {
      xlsx: true,
      ref: mapRef,
      prop: (n) => {
        const p = this.resolveProp(n.path, f.cell);
        if (!p || isErr(p) || 'value' in p) { bad = true; return '#REF!'; }
        const m = mapRef({ t: 'ref', sheet: null, r: p.r, c: p.c, ar: false, ac: false });
        return m ? `${colLetters(m.c)}${m.r + 1}` : '#REF!';
      },
    });
    if (bad) return null;
    const v = f.value;
    return { f: text, v: isErr(v) ? { error: v.code === '#CYCLE!' ? '#REF!' : v.code } : v };
  }

  /** Katman ızgara görünümü seçenekleri (createGrid opt'una eklenir) */
  gridOptions() {
    return {
      colLabel: (c) => this.colLabel(c),
      rowLabel: (vr) => this.rowLabel(vr),
      cellInfo: (vr, c) => this.cellInfo(vr, c),
      editText: (vr, c) => this.formulaAt(vr, c),
      statusExtra: (model) => {
        const a = model.sel.active;
        const f = this.formulaAt(a.r, a.c);
        const n = this.formulaCount;
        const st = this.engine.stats;
        return `${this.a1(a.r, a.c)}${f ? `: ${f}` : ''}${n ? ' · ' + tn('{n} formül', n) : ''}${st.lastCount ? ' · ' + t('son hesap {n} hücre {ms} ms', { n: st.lastCount, ms: st.lastRecalc.toFixed(1) }) : ''}`;
      },
    };
  }

  /** Model kancalarını söker */
  detach() {
    this.model.applyBatch = this._origApply;
    this.model.fillDown = this._origFill;
  }
}

/** Hücre anahtarı yardımcıları (testler) */
export { cellKey, keyCell };
