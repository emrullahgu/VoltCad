// Formül motoru — AST değerlendirici. eval / Function kullanılmaz; yalnız AST üzerinde yürünür.
//
// Bağlam (ctx):
//   locale         'tr' | 'en' (metin dönüşümü: ondalık ayırıcı, DOĞRU/YANLIŞ)
//   pos            {sheet, r, c} formülün bulunduğu hücre (örtük kesişim, SATIR(), SÜTUN())
//   getCell(sheet, r, c)                  hücre değeri (formül hücresinde hesaplanmış değer)
//   getColumn(sheet, c, rMax) → dizi|null isteğe bağlı: sütunun 0…rMax satır değerleri (motorun hesap içi önbelleği)
//   bounds(sheet)  {rows, cols}           tüm sütun aralığı (A:A) için kullanılan alan
//   sheetIndex(name) → dizin | -1         sayfa adı çözümü (yoksa yalnız 0. sayfa, adsız)
//   resolveProp(path, pos) → {sheet, r, c} | {value} | FErr    nesne / satır özelliği başvurusu
//   functions      ek işlev tablosu (Map; registerFunction(def, map) ile)
// Excel uyumu: dizi formülü / dinamik dizi taşması yoktur; işleç işlenenindeki çok hücreli aralık örtük kesişimle tek
// hücreye iner (Excel 2019 öncesi ve LibreOffice ile aynı). TOPLA.ÇARPIM bağımsız değişkenlerinde işleçler öğe öğe
// uygulanır (dizi bağlamı).
import { ERR, isErr, isArr, Arr, toNum, toStr, compareValues, addSnap } from './values.js';
import { lookupFunction, power } from './functions.js';

/** Bu yükseklikten uzun tek sütun aralıkları ctx.getColumn ile okunur */
const COLUMN_MIN = 16;

/** Hücre aralığını okur (sınırlar tablo boyutuna kırpılır) */
function readRange(ctx, sheet, r0, c0, r1, c1) {
  const b = ctx.bounds ? ctx.bounds(sheet) : null;
  if (b) { r1 = Math.min(r1, Math.max(r0, b.rows - 1)); c1 = Math.min(c1, Math.max(c0, b.cols - 1)); }
  if ((r1 - r0 + 1) * (c1 - c0 + 1) > 4e6) return ERR.NUM; // korunma: aşırı büyük aralık
  if (ctx.getRange) return new Arr(ctx.getRange(sheet, r0, c0, r1, c1), { sheet, r0, c0 });
  // uzun tek sütun aralığı: motorun sütun önbelleğinden kopyasız okunur (birikimli toplam gibi O(n²) okumaları önler)
  if (ctx.getColumn && c0 === c1 && r1 - r0 >= COLUMN_MIN) {
    const col = ctx.getColumn(sheet, c0, r1);
    if (col) return Arr.column(col, r0, r1 - r0 + 1, { sheet, r0, c0 });
  }
  const data = [];
  for (let r = r0; r <= r1; r++) { const row = []; for (let c = c0; c <= c1; c++) row.push(ctx.getCell(sheet, r, c)); data.push(row); }
  return new Arr(data, { sheet, r0, c0 });
}

function sheetOf(ctx, name) {
  if (name == null) return ctx.pos?.sheet ?? 0;
  const i = ctx.sheetIndex ? ctx.sheetIndex(name) : -1;
  return i;
}

/** Örtük kesişim: çok hücreli başvuru formül satırı / sütunuyla kesişen hücreye iner */
export function implicitScalar(a, pos) {
  if (!isArr(a)) return a;
  if (a.h === 1 && a.w === 1) return a.at(0, 0);
  if (!a.h || !a.w) return ERR.VALUE;
  if (!a.ref) return a.at(0, 0);
  if (pos && (pos.sheet ?? 0) === a.ref.sheet) {
    if (a.w === 1 && pos.r >= a.ref.r0 && pos.r < a.ref.r0 + a.h) return a.at(pos.r - a.ref.r0, 0);
    if (a.h === 1 && pos.c >= a.ref.c0 && pos.c < a.ref.c0 + a.w) return a.at(0, pos.c - a.ref.c0);
  }
  return ERR.VALUE;
}

/** İki skalere ikili işleç */
function binScalar(op, x, y, locale) {
  if (op === '&') {
    const a = toStr(x, locale); if (isErr(a)) return a;
    const b = toStr(y, locale); if (isErr(b)) return b;
    const s = a + b;
    return s.length > 32767 ? ERR.VALUE : s;
  }
  if (op === '=' || op === '<>' || op === '<' || op === '>' || op === '<=' || op === '>=') {
    if (isErr(x)) return x;
    if (isErr(y)) return y;
    const c = compareValues(x, y);
    switch (op) {
      case '=': return c === 0;
      case '<>': return c !== 0;
      case '<': return c < 0;
      case '>': return c > 0;
      case '<=': return c <= 0;
      default: return c >= 0;
    }
  }
  const a = toNum(x); if (isErr(a)) return a;
  const b = toNum(y); if (isErr(b)) return b;
  let r;
  switch (op) {
    case '+': r = addSnap(a, b); break;
    case '-': r = addSnap(a, -b); break;
    case '*': r = a * b; break;
    case '/': if (b === 0) return ERR.DIV0; r = a / b; break;
    case '^': return power(a, b);
    default: return ERR.VALUE;
  }
  return Number.isFinite(r) ? r : ERR.NUM;
}

/** Dizi bağlamında öğe öğe işlem (1×1, tek satır / tek sütun yayılır; uyuşmayan konum #YOK) */
function elementwise(a, b, f) {
  const A = isArr(a) ? a : Arr.scalar(a), B = isArr(b) ? b : Arr.scalar(b);
  const h = Math.max(A.h, B.h), w = Math.max(A.w, B.w);
  const get = (X, i, j) => {
    const ii = X.h === 1 ? 0 : i, jj = X.w === 1 ? 0 : j;
    return ii < X.h && jj < X.w ? X.at(ii, jj) : ERR.NA;
  };
  const data = [];
  for (let i = 0; i < h; i++) { const row = []; for (let j = 0; j < w; j++) row.push(f(get(A, i, j), get(B, i, j))); data.push(row); }
  return new Arr(data);
}
const mapArr = (a, f) => new Arr(a.data.map((row) => row.map(f)));

/**
 * AST'yi değerlendirir.
 * @returns {number|string|boolean|null|FErr|Arr} (Arr yalnız başvuru / dizi döndüren düğümlerde)
 */
export function evaluateNode(node, ctx, arrayCtx = false) {
  const locale = ctx.locale || 'tr';
  const scalar = (v) => implicitScalar(v, ctx.pos);
  const sv = (v) => (arrayCtx ? v : scalar(v));
  switch (node.t) {
    case 'num': case 'str': case 'bool': return node.v;
    case 'err': return isErr(node.v) ? node.v : ({ '#DIV/0!': ERR.DIV0, '#N/A': ERR.NA, '#NAME?': ERR.NAME, '#NULL!': ERR.NULL, '#NUM!': ERR.NUM, '#REF!': ERR.REF, '#VALUE!': ERR.VALUE, '#CYCLE!': ERR.CYCLE })[node.v] || ERR.VALUE;
    case 'missing': return undefined;
    case 'paren': return evaluateNode(node.a, ctx, arrayCtx);
    case 'name': return ERR.NAME;
    case 'ref': {
      const s = sheetOf(ctx, node.sheet);
      if (s < 0) return ERR.REF;
      return new Arr([[ctx.getCell(s, node.r, node.c)]], { sheet: s, r0: node.r, c0: node.c });
    }
    case 'range': {
      const s = sheetOf(ctx, node.sheet);
      if (s < 0) return ERR.REF;
      const r0 = Math.min(node.a.r, node.b.r), r1 = Math.max(node.a.r, node.b.r);
      const c0 = Math.min(node.a.c, node.b.c), c1 = Math.max(node.a.c, node.b.c);
      return readRange(ctx, s, r0, c0, r1, c1);
    }
    case 'prop': {
      const p = ctx.resolveProp ? ctx.resolveProp(node.path, ctx.pos) : ERR.NAME;
      if (isErr(p) || p == null) return p || ERR.NAME;
      if ('value' in p) return p.value;
      return new Arr([[ctx.getCell(p.sheet ?? 0, p.r, p.c)]], { sheet: p.sheet ?? 0, r0: p.r, c0: p.c });
    }
    case 'un': {
      const v = sv(evaluateNode(node.a, ctx, arrayCtx));
      if (v == null && ctx.blankError) return ERR.VALUE;
      if (node.op === '+') return v; // tekli artı işlem yapmaz (Excel: =+"5" metin kalır)
      const f = (x) => { if (isErr(x)) return x; const n = toNum(x); return isErr(n) ? n : -n; };
      return isArr(v) ? mapArr(v, f) : f(v);
    }
    case 'pct': {
      const v = sv(evaluateNode(node.a, ctx, arrayCtx));
      if (v == null && ctx.blankError) return ERR.VALUE;
      const f = (x) => { if (isErr(x)) return x; const n = toNum(x); return isErr(n) ? n : n / 100; };
      return isArr(v) ? mapArr(v, f) : f(v);
    }
    case 'bin': {
      const a = sv(evaluateNode(node.a, ctx, arrayCtx));
      const b = sv(evaluateNode(node.b, ctx, arrayCtx));
      if (isArr(a) || isArr(b)) return elementwise(a, b, (x, y) => binScalar(node.op, x, y, locale));
      if (ctx.blankError && (a == null || b == null) && '+-*/^'.includes(node.op)) return ERR.VALUE;
      return binScalar(node.op, a, b, locale);
    }
    case 'fn': {
      const def = lookupFunction(node.name, ctx.functions);
      if (!def) return ERR.NAME;
      const fctx = {
        locale, pos: ctx.pos, scalar, host: ctx.host,
        ev: (n) => (n.t === 'missing' ? undefined : evaluateNode(n, ctx, arrayCtx)),
        cellAt: (ref, i, j) => ctx.getCell(ref.sheet, ref.r0 + i, ref.c0 + j),
      };
      let res;
      try {
        if (def.lazy) res = def.fn(node.args, fctx);
        else {
          const args = node.args.map((n) => (n.t === 'missing' ? undefined : evaluateNode(n, ctx, arrayCtx || !!def.array)));
          res = def.fn(args, fctx);
        }
      } catch (err) {
        if (err instanceof RangeError) return ERR.NUM; // ör. çok büyük yineleme
        throw err;
      }
      if (typeof res === 'number' && !Number.isFinite(res)) return ERR.NUM;
      return res === undefined ? ERR.VALUE : res;
    }
    default: return ERR.VALUE;
  }
}

/**
 * Formülün hücre değeri: dizi / başvuru örtük kesişimle tek değere iner, boş 0 olur (Excel: =A1, A1 boşsa 0).
 */
export function evaluate(ast, ctx) {
  let v = evaluateNode(ast, ctx);
  if (isArr(v)) v = implicitScalar(v, ctx.pos);
  if (v == null) return ctx.blankError ? ERR.VALUE : 0; // blankError: çizim tablosunda boş hücre 0 sayılmaz (src/table/model.js)
  if (typeof v === 'number' && Object.is(v, -0)) return 0;
  return v;
}
