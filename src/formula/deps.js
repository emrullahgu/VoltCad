// Formül motoru — bağımlılık grafiği, topolojik yeniden hesap ve döngü tespiti. Saf mantık.
//
// FormulaEngine hücreleri (sayfa, satır, sütun) sayısal anahtarla tutar. Formül olmayan hücrelerin değeri ev sahibinden
// (getValue) okunur; motor yalnız formül hücrelerini saklar ve hesaplar.
//   - Tek hücre başvuruları doğrudan bağımlı kümesine (dependents) yazılır.
//   - Aralık başvuruları sayfa + sütun kovalarına (rangeIndex) yazılır; değişen hücreyi kapsayan aralıklar kovadan bulunur.
//   - Değişiklikte kirli küme = değişen hücrelerin geçişli bağımlıları (BFS). Kirli alt grafikte Tarjan güçlü bağlı
//     bileşenleri (yinelemeli, özyinelemesiz) öncüller önce gelecek sırayla verir; tek düğümlü ve kendine başvurmayan
//     bileşen değerlendirilir, döngü bileşenindeki her hücre #DÖNGÜ! olur (döngüye bağlı hücrelere hata yayılır).
//   - Özellik başvuruları ([Devre.Ib]) formül kurulurken resolveProp ile hücreye çözülür ve bağımlılık olarak yazılır.
// Ölçüt: 10 000 hücrelik zincirde (A2=A1+1 …) tek girdi değişikliği < 50 ms (tests/formula.test.js).
//   - Büyüyen aralık deseni (C2=TOPLA($B$2:B2) aşağı doldurulmuş): kirli öncüller sütun kovalarında ikili aramayla,
//     uzun tek sütun aralıkları hesap içi sütun önbelleğinden (kopyasız) okunur (tests/formula-fix.test.js).
import { parse, walk } from './parser.js';
import { evaluate } from './eval.js';
import { ERR, isErr } from './values.js';
import { FormulaSyntaxError, MAX_ROWS, MAX_COLS } from './lexer.js';

const ROWS = MAX_ROWS, COLS = MAX_COLS;
/** (sayfa, satır, sütun) → sayısal anahtar */
export const cellKey = (s, r, c) => ((s || 0) * ROWS + r) * COLS + c;
/** anahtar → {sheet, r, c} */
export function keyCell(k) {
  const c = k % COLS;
  const t = (k - c) / COLS;
  const r = t % ROWS;
  return { sheet: (t - r) / ROWS, r, c };
}

export class FormulaEngine {
  /**
   * @param {{locale?: 'tr'|'en', getValue?: (sheet, r, c) => any, bounds?: (sheet) => {rows, cols},
   *          sheetIndex?: (name) => number, resolveProp?: (path, pos) => ({sheet?, r, c}|{value}|FErr|null),
   *          functions?: Map, host?: any, onValue?: (key, value, cell) => void}} opt
   *   onValue: her yeniden hesapta değeri DEĞİŞEN formül hücresi için çağrılır (ızgara bekleyen düzenlemeyi yazar)
   */
  constructor(opt = {}) {
    this.locale = opt.locale || 'tr';
    this.getValue = opt.getValue || (() => null);
    this.bounds = opt.bounds || null;
    this.sheetIndex = opt.sheetIndex || ((name) => (name == null ? 0 : -1));
    this.resolveProp = opt.resolveProp || null;
    this.functions = opt.functions || null;
    this.host = opt.host || null;
    this.onValue = opt.onValue || null;
    /** anahtar → {key, cell, text, ast, error, value, refs: number[], ranges: [{s, r0, c0, r1, c1}]} */
    this.formulas = new Map();
    /** öncül hücre anahtarı → Set(formül anahtarı) */
    this.dependents = new Map();
    /** sayfa → sütun → [{r0, r1, key}] */
    this.rangeIndex = new Map();
    this._batch = 0;
    this._colCache = null;
    this._pending = new Set();
    this.stats = { lastRecalc: 0, lastCount: 0 };
  }

  // ---------------------------------------------------------------- okuma
  has(cell) { return this.formulas.has(cellKey(cell.sheet, cell.r, cell.c)); }
  get(cell) { return this.formulas.get(cellKey(cell.sheet, cell.r, cell.c)) || null; }
  text(cell) { return this.get(cell)?.text ?? null; }
  /** Hücre değeri: formülse hesaplanan, değilse ev sahibinin değeri */
  value(cell) {
    const f = this.get(cell);
    return f ? f.value : this.getValue(cell.sheet || 0, cell.r, cell.c);
  }
  get size() { return this.formulas.size; }
  /** Tüm formül hücreleri */
  *entries() { for (const f of this.formulas.values()) yield f; }

  _cellValue(s, r, c) {
    const f = this.formulas.get(cellKey(s, r, c));
    if (f) return f.value;
    return this.getValue(s, r, c);
  }

  /** Değerlendirme bağlamı (tek nesne yeniden kullanılır; değerlendirme iç içe girmez) */
  _ctx(cell) {
    const x = this._ctxObj || (this._ctxObj = {
      getCell: (s, r, c) => this._cellValue(s, r, c),
      resolveProp: (path, pos) => (this.resolveProp ? this.resolveProp(path, pos) : ERR.NAME),
      getColumn: (s, c, rMax) => this._column(s, c, rMax),
    });
    x.locale = this.locale; x.pos = cell; x.host = this.host; x.functions = this.functions;
    x.bounds = this.bounds; x.sheetIndex = this.sheetIndex;
    return x;
  }

  /**
   * Hesap içi sütun önbelleği: (sayfa, sütun) → satır değerleri dizisi (0…rMax). Yalnız _recalc sırasında etkindir;
   * hesaplanan formül değeri değiştikçe _colSet ile güncel tutulur. Böylece birikimli toplam ($B$2:B2, $B$2:B3, …)
   * gibi büyüyen aralıklar her formülde ev sahibinden yeniden okunmaz.
   */
  _column(s, c, rMax) {
    const cache = this._colCache;
    if (!cache) return null;
    const ck = s * COLS + c;
    let a = cache.get(ck);
    if (!a) cache.set(ck, (a = []));
    for (let r = a.length; r <= rMax; r++) a.push(this._cellValue(s, r, c));
    return a;
  }
  _colSet(cell, v) {
    const a = this._colCache?.get((cell.sheet || 0) * COLS + cell.c);
    if (!a || cell.r >= a.length) return;
    a[cell.r] = v;
    // bu satırı kapsayan sürdürülebilir toplamlar (functions.js columnSum) geçersiz
    if (a.sumMemo) for (const [off, m] of a.sumMemo) if (cell.r >= off && cell.r < m.end) a.sumMemo.delete(off);
  }

  // ---------------------------------------------------------------- grafik
  _link(f) {
    const deps = new Set(), ranges = [];
    const addRef = (sheet, r, c) => deps.add(cellKey(sheet, r, c));
    const sheetOf = (name) => (name == null ? f.cell.sheet || 0 : this.sheetIndex(name));
    walk(f.ast, (n) => {
      if (n.t === 'ref') { const s = sheetOf(n.sheet); if (s >= 0) addRef(s, n.r, n.c); }
      else if (n.t === 'range') {
        const s = sheetOf(n.sheet); if (s < 0) return;
        const r0 = Math.min(n.a.r, n.b.r), r1 = Math.max(n.a.r, n.b.r), c0 = Math.min(n.a.c, n.b.c), c1 = Math.max(n.a.c, n.b.c);
        if (r0 === r1 && c0 === c1) addRef(s, r0, c0); else ranges.push({ s, r0, c0, r1, c1 });
      } else if (n.t === 'prop' && this.resolveProp) {
        const p = this.resolveProp(n.path, f.cell);
        if (p && !isErr(p) && !('value' in p)) addRef(p.sheet ?? f.cell.sheet ?? 0, p.r, p.c);
      }
    });
    f.refs = [...deps];
    f.ranges = ranges;
    for (const k of f.refs) { let s = this.dependents.get(k); if (!s) this.dependents.set(k, (s = new Set())); s.add(f.key); }
    for (const rg of ranges) {
      let sh = this.rangeIndex.get(rg.s); if (!sh) this.rangeIndex.set(rg.s, (sh = new Map()));
      const cMax = Math.min(rg.c1, rg.c0 + COLS);
      for (let c = rg.c0; c <= cMax; c++) { let b = sh.get(c); if (!b) sh.set(c, (b = [])); b.push({ r0: rg.r0, r1: rg.r1, key: f.key }); }
    }
  }
  _unlink(f) {
    for (const k of f.refs || []) { const s = this.dependents.get(k); if (s) { s.delete(f.key); if (!s.size) this.dependents.delete(k); } }
    for (const rg of f.ranges || []) {
      const sh = this.rangeIndex.get(rg.s); if (!sh) continue;
      for (let c = rg.c0; c <= rg.c1; c++) { const b = sh.get(c); if (!b) continue; const i = b.findIndex((x) => x.key === f.key && x.r0 === rg.r0 && x.r1 === rg.r1); if (i >= 0) b.splice(i, 1); if (!b.length) sh.delete(c); }
    }
    f.refs = []; f.ranges = [];
  }

  /** Bir hücreye doğrudan bağımlı formül anahtarları (tek başvuru + kapsayan aralıklar) */
  _directDependents(k, out) {
    const s = this.dependents.get(k);
    if (s) for (const x of s) out.push(x);
    if (this.rangeIndex.size) {
      const { sheet, r, c } = keyCell(k);
      const b = this.rangeIndex.get(sheet)?.get(c);
      if (b) for (const e of b) if (r >= e.r0 && r <= e.r1) out.push(e.key);
    }
  }

  // ---------------------------------------------------------------- yazma
  /**
   * Formül kurar ya da değiştirir. Sözdizimi hatasında formül YAZILMAZ ({ok: false, error}).
   * @param {{sheet?, r, c}} cell
   * @param {string} text '=' ile başlar (başlamıyorsa eklenir)
   * @returns {{ok: boolean, error?: string, pos?: number, value?: any}}
   */
  setFormula(cell, text, { ast = null } = {}) {
    const at = { sheet: cell.sheet || 0, r: cell.r, c: cell.c };
    const key = cellKey(at.sheet, at.r, at.c);
    const t = String(text ?? '').trim();
    let tree = ast;
    if (!tree) {
      try { tree = parse(t, { locale: this.locale, functions: this.functions }); } catch (err) {
        if (err instanceof FormulaSyntaxError) return { ok: false, error: err.message, pos: err.pos };
        throw err;
      }
    }
    const old = this.formulas.get(key);
    if (old) this._unlink(old);
    const f = { key, cell: at, text: t.startsWith('=') ? t : '=' + t, ast: tree, value: null, refs: [], ranges: [] };
    this.formulas.set(key, f);
    this._link(f);
    this.touch([key], true);
    return { ok: true, value: f.value };
  }
  /** Formülü kaldırır (hücre ev sahibinin değerine döner); bağımlılar yeniden hesaplanır */
  removeFormula(cell) {
    const key = cellKey(cell.sheet || 0, cell.r, cell.c);
    const f = this.formulas.get(key);
    if (!f) return false;
    this._unlink(f);
    this.formulas.delete(key);
    this.touch([key]);
    return true;
  }
  /** Tüm formülleri siler */
  clear() { this.formulas.clear(); this.dependents.clear(); this.rangeIndex.clear(); this._pending.clear(); }

  /** Toplu işlem: içerideki kurma / değiştirmeler sonunda tek yeniden hesapla sonuçlanır */
  batch(fn) {
    this._batch++;
    try { return fn(); } finally {
      if (--this._batch === 0 && this._pending.size) { const ks = [...this._pending]; this._pending.clear(); this._recalc(ks, true); }
    }
  }

  /**
   * Girdi hücreleri değişti: bağımlı formülleri yeniden hesaplar.
   * @param {(number|{sheet?, r, c})[]} cells anahtar ya da hücre
   * @param {boolean} self anahtarlardaki formüller de yeniden hesaplanır
   * @returns {Set<number>} değeri değişen formül anahtarları
   */
  touch(cells, self = false) {
    const keys = cells.map((x) => (typeof x === 'number' ? x : cellKey(x.sheet || 0, x.r, x.c)));
    if (this._batch) { for (const k of keys) this._pending.add(k); return new Set(); }
    return this._recalc(keys, self);
  }
  /** Tüm formülleri yeniden hesaplar */
  recalcAll() { return this._recalc([...this.formulas.keys()], true); }

  _recalc(keys, self) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // 1) kirli küme (BFS)
    const dirty = new Set();
    const queue = [];
    for (const k of keys) {
      if (self && this.formulas.has(k) && !dirty.has(k)) { dirty.add(k); queue.push(k); }
      const out = [];
      this._directDependents(k, out);
      for (const d of out) if (!dirty.has(d)) { dirty.add(d); queue.push(d); }
    }
    for (let qi = 0; qi < queue.length; qi++) {
      const out = [];
      this._directDependents(queue[qi], out);
      for (const d of out) if (!dirty.has(d)) { dirty.add(d); queue.push(d); }
    }
    if (!dirty.size) return new Set();
    // 2) kirli alt grafikte öncüller (formül → kirli öncül formüller). Aralıklar için kirli hücreler (sayfa, sütun)
    //    kovalarında sıralı satır listesine dizilir; aralık içi kirli hücreler ikili aramayla bulunur — maliyet
    //    aralık alanıyla değil, içindeki kirli hücre sayısıyla orantılı (büyüyen aralıklarda O(n²) taramayı önler).
    let dcols = null;
    const dirtyCols = () => {
      if (dcols) return dcols;
      dcols = new Map();
      for (const d of dirty) { const p = keyCell(d); const ck = p.sheet * COLS + p.c; let a = dcols.get(ck); if (!a) dcols.set(ck, (a = [])); a.push(p.r); }
      for (const a of dcols.values()) a.sort((x, y) => x - y);
      return dcols;
    };
    const rangeDirty = (rg, out) => {
      const idx = dirtyCols();
      const scan = (c, rows) => {
        let lo = 0, hi = rows.length;
        while (lo < hi) { const m = (lo + hi) >> 1; if (rows[m] < rg.r0) lo = m + 1; else hi = m; }
        for (let i = lo; i < rows.length && rows[i] <= rg.r1; i++) out.push(cellKey(rg.s, rows[i], c));
      };
      if (rg.c1 - rg.c0 + 1 <= idx.size) {
        for (let c = rg.c0; c <= rg.c1; c++) { const rows = idx.get(rg.s * COLS + c); if (rows) scan(c, rows); }
      } else {
        for (const [ck, rows] of idx) { const c = ck % COLS; if ((ck - c) / COLS === rg.s && c >= rg.c0 && c <= rg.c1) scan(c, rows); }
      }
    };
    const preds = (k) => {
      const f = this.formulas.get(k);
      const out = [];
      for (const r of f.refs) if (dirty.has(r)) out.push(r);
      for (const rg of f.ranges) rangeDirty(rg, out);
      return out;
    };
    // 3) Tarjan (yinelemeli): bileşenler öncüller önce çıkar
    const index = new Map(), low = new Map(), onStack = new Set(), stack = [];
    let idx = 0;
    const changed = new Set();
    const evalOne = (k) => {
      const f = this.formulas.get(k);
      let v;
      try { v = evaluate(f.ast, this._ctx(f.cell)); } catch (err) { console.warn('Formül hesaplanamadı', f.text, err); v = ERR.VALUE; }
      if (!same(v, f.value)) { f.value = v; changed.add(k); this._colSet(f.cell, v); }
    };
    this._colCache = new Map();
    try {
    for (const start of dirty) {
      if (index.has(start)) continue;
      const work = [{ k: start, ps: null, i: 0 }];
      while (work.length) {
        const fr = work[work.length - 1];
        if (fr.ps == null) {
          index.set(fr.k, idx); low.set(fr.k, idx); idx++;
          stack.push(fr.k); onStack.add(fr.k);
          fr.ps = preds(fr.k);
        }
        if (fr.i < fr.ps.length) {
          const w = fr.ps[fr.i++];
          if (!index.has(w)) work.push({ k: w, ps: null, i: 0 });
          else if (onStack.has(w)) low.set(fr.k, Math.min(low.get(fr.k), index.get(w)));
          continue;
        }
        // düğüm bitti
        if (low.get(fr.k) === index.get(fr.k)) {
          const comp = [];
          let w;
          do { w = stack.pop(); onStack.delete(w); comp.push(w); } while (w !== fr.k);
          if (comp.length === 1 && !fr.ps.includes(fr.k)) evalOne(comp[0]);
          else for (const c of comp) { const f = this.formulas.get(c); if (f.value !== ERR.CYCLE) { f.value = ERR.CYCLE; changed.add(c); this._colSet(f.cell, f.value); } }
        }
        work.pop();
        if (work.length) { const p = work[work.length - 1]; low.set(p.k, Math.min(low.get(p.k), low.get(fr.k))); }
      }
    }
    } finally { this._colCache = null; }
    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.stats = { lastRecalc: t1 - t0, lastCount: dirty.size };
    if (this.onValue) for (const k of changed) { const f = this.formulas.get(k); try { this.onValue(k, f.value, f.cell); } catch (err) { console.warn('Formül dinleyicisi', err); } }
    return changed;
  }

  /** Döngüdeki hücreler (anahtar listesi) */
  cycles() { const out = []; for (const f of this.formulas.values()) if (f.value === ERR.CYCLE) out.push(f.cell); return out; }
}

function same(a, b) {
  if (a === b) return true;
  if (typeof a === 'number' && typeof b === 'number') return Number.isNaN(a) && Number.isNaN(b);
  if (isErr(a) && isErr(b)) return a.code === b.code;
  return false;
}

/**
 * Tek formülü bağlamsız hesaplar (komut satırı / öznitelik alanı gibi tek seferlik kullanım).
 * @param {string} text
 * @param {{locale?, getCell?, resolveProp?, functions?}} opt
 */
export function evaluateFormula(text, opt = {}) {
  const ast = parse(text, { locale: opt.locale || 'tr', functions: opt.functions });
  return evaluate(ast, {
    locale: opt.locale || 'tr', pos: opt.pos || { sheet: 0, r: 0, c: 0 }, functions: opt.functions || null,
    getCell: opt.getCell || (() => null), bounds: opt.bounds || null, sheetIndex: opt.sheetIndex || ((n) => (n == null ? 0 : -1)),
    resolveProp: opt.resolveProp || null, host: opt.host || null, blankError: !!opt.blankError,
  });
}
