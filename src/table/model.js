// Tablo (TABLE) modeli — saf mantık, DOM yok. Çizim: src/table/geom.js · DXF: src/table/dxf.js · Arayüz: src/ext/table.js
// Belge: docs/features/tablo.md
//
// Tablo, çizimde INSERT + anonim blok olarak durur (seçme, taşıma, yazdırma, DWG hepsi hazır çalışır); veri e._tbl alanındadır:
//   {v:1, style:'Standard', rows:[yükseklik…], cols:[genişlik…], cells:[[hücre|null …] …], nt?:1 (başlık satırı yok), nh?:1 (sütun
//    başlığı yok), up?:1 (satırlar yukarı doğru), ds?:',' (ondalık ayırıcı),
//    hm?, vm? (tabloya özgü yatay / dikey hücre boşluğu; yoksa stilden), k?: stil ölçeği (yazı yüksekliği ve boşluklar × k)}
// Hücre (bütün alanlar isteğe bağlı; olmayan alan stilden gelir):
//   t metin (MTEXT kodlu) · f formül ('=SUM(A1:A5)'; t son hesaplanan değerdir) · al hizalama 1–9 · h yazı yüksekliği · st yazı stili ·
//   c yazı rengi · bg zemin rengi (0: zemin yok) · rot açı (derece, 0/90/180/270) · b kenarlıklar {t,r,b,l: {v,w,c}} ·
//   ms [satır, sütun] birleşik hücre boyu (sol üst hücrede) · dec ondalık hane · nf AutoCAD alanından sayı biçimi {p ön ek, s son ek, k çarpan, th binlik, ds ondalık ayırıcı, z sondaki sıfırlar yok} · blk blok {name, k ölçek, auto, att? öznitelik değerleri [[etiket, değer] …]} · lk kilit · fd kaynak FIELD tutamacı
// Renk: ACI sayısı (0 ByBlock, 256 ByLayer) ya da '#rrggbb'. Çizgi kalınlığı w: DXF 370 değeri (mm × 100; −1 ByLayer, −2 ByBlock, −3 varsayılan).
import { evaluateFormula } from '../formula/deps.js';
import { isErr } from '../formula/values.js';
import { round } from '../report-round.js';
import { UNIT_MM } from '../units.js';
import { csvGuard, csvUnguard, csvGuardData, csvUnguardData } from '../csvout.js';
import { mtextPlain, plainToMText } from '../text/mtext.js';

export const MAX_ROWS = 5000, MAX_COLS = 256, MAX_CELLS = 50000;
export const SIDES = Object.freeze(['t', 'r', 'b', 'l']);
const OPP = { t: 'b', b: 't', l: 'r', r: 'l' };
const clone = (v) => (v == null ? v : structuredClone(v));
const pos = (v, d) => (Number.isFinite(+v) && +v > 0 ? +v : d);

// ---------------------------------------------------------------- tablo stilleri

const B = (v = 1, w = -2, c = 0) => ({ v, w, c });
/** Kenarlık sırası DXF TABLESTYLE ile aynı: üst, yatay iç, alt, sol, dikey iç, sağ */
export const STYLE_BORDERS = Object.freeze(['top', 'inH', 'bottom', 'left', 'inV', 'right']);
const borders = () => Object.fromEntries(STYLE_BORDERS.map((k) => [k, B()]));
export function defaultTableStyle(name = 'Standard', k = 1) {
  return { name, desc: '', up: 0, hm: 1.5 * k, vm: 1.5 * k, nt: 0, nh: 0,
    title: { st: 'Standard', h: 6 * k, al: 5, c: 0, bg: 0, b: borders() },
    header: { st: 'Standard', h: 4.5 * k, al: 5, c: 0, bg: 0, b: borders() },
    data: { st: 'Standard', h: 4.5 * k, al: 2, c: 0, bg: 0, b: borders() } };
}
const colorOk = (c) => (typeof c === 'string' ? /^#[0-9a-f]{6}$/i.test(c) : Number.isInteger(c) && c >= 0 && c <= 256);
export function normalizeTableStyle(s, name = s?.name) {
  const d = defaultTableStyle(name || 'Standard'), o = s && typeof s === 'object' ? s : {};
  const cls = (k) => {
    const a = o[k] || {}, z = d[k], bo = {};
    for (const n of STYLE_BORDERS) { const q = a.b?.[n] || {}; bo[n] = { v: q.v === 0 || q.v === false ? 0 : 1, w: Number.isInteger(q.w) ? q.w : -2, c: colorOk(q.c) ? q.c : 0 }; }
    return { st: String(a.st || z.st), h: pos(a.h, z.h), al: a.al >= 1 && a.al <= 9 ? Math.round(a.al) : z.al, c: colorOk(a.c) ? a.c : 0, bg: colorOk(a.bg) ? a.bg : 0, b: bo };
  };
  const m = (v, q) => (Number.isFinite(+v) && +v >= 0 && v !== '' && v != null ? +v : q);
  return { name: d.name, desc: String(o.desc || ''), up: o.up ? 1 : 0, hm: m(o.hm, d.hm), vm: m(o.vm, d.vm), nt: o.nt ? 1 : 0, nh: o.nh ? 1 : 0, title: cls('title'), header: cls('header'), data: cls('data') };
}
const up = (s) => String(s ?? '').trim().toUpperCase();
/** Belgenin tablo stilleri: doc.tableStyles = {cur, tbl: {ad → stil}} (yoksa kurulur) */
export function styleTable(doc) {
  doc = doc._model || doc; // pafta belgesi modelin stillerini kullanır
  const s = doc.tableStyles;
  if (s && s.tbl && Object.keys(s.tbl).length) { if (!findStyle(s, s.cur)) s.cur = Object.keys(s.tbl)[0]; return s; }
  // Birim metre / inç ise varsayılan ölçüler çizim birimine çevrilir (mm değerleri)
  return (doc.tableStyles = { cur: 'Standard', tbl: { Standard: defaultTableStyle('Standard', 1 / (UNIT_MM[doc.units] ?? 1)) } });
}
const findStyle = (s, name) => { const u = up(name); for (const [k, v] of Object.entries(s.tbl)) if (up(k) === u) return v; return null; };
export function tableStyleOf(doc, name) { const s = styleTable(doc); return findStyle(s, name) || findStyle(s, 'Standard') || findStyle(s, s.cur); }

// ---------------------------------------------------------------- kurma ve okuma

export const isTable = (e) => e?.type === 'INSERT' && !!e._tbl && Array.isArray(e._tbl.rows) && Array.isArray(e._tbl.cols);
export const nRows = (T) => T.rows.length;
export const nCols = (T) => T.cols.length;
export const cellAt = (T, r, c) => T.cells[r]?.[c] || null;
const put = (T, r, c) => { T.cells[r] ||= []; return (T.cells[r][c] ||= {}); };
/** Boş alanları olmayan hücre null'a iner (dosya küçük, karşılaştırma kararlı kalır) */
function tidy(T, r, c) { const x = T.cells[r]?.[c]; if (x && !Object.keys(x).length) T.cells[r][c] = null; }

export function newTable({ rows = 2, cols = 3, style = 'Standard', st, grid = null, colW, rowLines = 1, nt, nh } = {}) {
  const S = st || defaultTableStyle(), T = { v: 1, style, rows: [], cols: [], cells: [] };
  if (nt ?? S.nt) T.nt = 1;
  if (nh ?? S.nh) T.nh = 1;
  if (S.up) T.up = 1;
  const nr = Math.min(MAX_ROWS, Math.max(1, Math.round(rows))), nc = Math.min(MAX_COLS, Math.max(1, Math.round(cols)));
  for (let c = 0; c < nc; c++) T.cols.push(pos(colW, 63.5));
  for (let r = 0; r < nr; r++) { T.rows.push(minRow(classStyle(S, T, r), S, rowLines)); T.cells.push(new Array(nc).fill(null)); }
  if (!T.nt && nc > 1) put(T, 0, 0).ms = [1, nc];
  if (grid) holdMerges(T, () => { for (let r = 0; r < Math.min(nr, grid.length); r++) for (let c = 0; c < Math.min(nc, grid[r].length); c++) if (grid[r][c] !== '' && grid[r][c] != null && !covered(T, r, c)) setText(T, r, c, grid[r][c]); });
  return T;
}
/** Bir satırın en az yüksekliği (AutoCAD: h × 4/3 + 2 × dikey boşluk; her ek satır 5/3 h) */
export const minRow = (cs, S, lines = 1) => cs.h * (4 / 3 + (Math.max(1, lines) - 1) * (5 / 3)) + 2 * S.vm;
/** Satırın sınıfı: 'title' | 'header' | 'data' */
export function rowClass(T, r) { if (!T.nt) { if (r === 0) return 'title'; if (!T.nh && r === 1) return 'header'; } else if (!T.nh && r === 0) return 'header'; return 'data'; }
/** Baştaki başlık satırı sayısı (başlık + sütun başlığı) */
export const headRows = (T) => Math.min(nRows(T), (T.nt ? 0 : 1) + (T.nh ? 0 : 1));
const classStyle = (S, T, r) => S[rowClass(T, r)];

/** Hücrenin geçerli biçimi (stil + hücre geçersiz kılmaları) */
export function cellFormat(T, S, r, c) {
  const k = classStyle(S, T, r), x = cellAt(T, r, c) || {};
  return { al: x.al ?? k.al, h: x.h ?? k.h, st: x.st ?? k.st, c: x.c ?? k.c, bg: x.bg ?? k.bg, rot: x.rot || 0 };
}
/** Birleşik hücre kökü: hücreyi kapsayan birleşimin sol üstü ve boyu (birleşik değilse kendisi, 1 × 1) */
export function mergeRoot(T, r, c) {
  const own = cellAt(T, r, c)?.ms;
  if (own) return { r, c, rs: own[0], cs: own[1] };
  const m = mergeMap(T).get(r * MAX_COLS * 4 + c);
  return m || { r, c, rs: 1, cs: 1 };
}
const maps = new WeakMap(), held = new WeakSet();
/** fn süresince birleşim haritası yeniden denetlenmez: birleşimleri DEĞİŞTİRMEYEN toplu geçişler için (büyük tabloda her sorguda bütün hücreleri taramamak) */
export function holdMerges(T, fn) {
  if (held.has(T)) return fn();
  mergeMap(T); held.add(T);
  try { return fn(); } finally { held.delete(T); }
}
function mergeMap(T) {
  if (held.has(T)) return maps.get(T).map;
  // hücre içeriği yerinde değişebildiğinden anahtar birleşim listesinin özetidir
  const L = [];
  for (let r = 0; r < T.cells.length; r++) for (let c = 0; c < (T.cells[r]?.length || 0); c++) { const m = T.cells[r][c]?.ms; if (m && (m[0] > 1 || m[1] > 1)) L.push([r, c, m[0], m[1]]); }
  const key = L.join(';'), hit = maps.get(T);
  if (hit?.key === key) return hit.map;
  const map = new Map();
  for (const [r, c, rs, cs] of L) { const o = { r, c, rs, cs }; for (let i = r; i < r + rs; i++) for (let j = c; j < c + cs; j++) map.set(i * MAX_COLS * 4 + j, o); }
  maps.set(T, { key, map });
  return map;
}
/** Hücre başka bir birleşik hücrenin altında mı (metni çizilmez) */
export function covered(T, r, c) { const m = mergeRoot(T, r, c); return m.r !== r || m.c !== c; }
export const merges = (T) => [...new Set(mergeMap(T).values())];

/** Aralığı birleşik hücreleri bölmeyecek biçimde genişletir. R: {r1,c1,r2,c2} */
export function expandRange(T, R) {
  const o = { r1: Math.min(R.r1, R.r2), c1: Math.min(R.c1, R.c2), r2: Math.max(R.r1, R.r2), c2: Math.max(R.c1, R.c2) };
  o.r1 = Math.max(0, o.r1); o.c1 = Math.max(0, o.c1); o.r2 = Math.min(nRows(T) - 1, o.r2); o.c2 = Math.min(nCols(T) - 1, o.c2);
  const L = merges(T);
  for (let again = true; again;) {
    again = false;
    for (const m of L) {
      const r2 = m.r + m.rs - 1, c2 = m.c + m.cs - 1;
      if (m.r > o.r2 || r2 < o.r1 || m.c > o.c2 || c2 < o.c1) continue;
      if (m.r < o.r1 || r2 > o.r2 || m.c < o.c1 || c2 > o.c2) { o.r1 = Math.min(o.r1, m.r); o.r2 = Math.max(o.r2, r2); o.c1 = Math.min(o.c1, m.c); o.c2 = Math.max(o.c2, c2); again = true; }
    }
  }
  return o;
}
/** Satır ('r') / sütun ('c') başlığından seçilen R: onu aşan birleşimlerin (ör. bütün sütunları kaplayan başlık) satırları / sütunları çıkarılmış parçalar */
export function lineParts(T, R, axis) {
  const row = axis === 'r', skip = new Set(), out = [];
  for (const m of merges(T)) {
    const r2 = m.r + m.rs - 1, c2 = m.c + m.cs - 1;
    if (m.r > R.r2 || r2 < R.r1 || m.c > R.c2 || c2 < R.c1) continue;
    if (row ? m.r < R.r1 || r2 > R.r2 : m.c < R.c1 || c2 > R.c2) for (let i = row ? m.c : m.r; i <= (row ? c2 : r2); i++) skip.add(i);
  }
  let s = -1;
  const a = row ? R.c1 : R.r1, b = row ? R.c2 : R.r2;
  for (let i = a; i <= b + 1; i++) {
    if (i <= b && !skip.has(i)) { if (s < 0) s = i; continue; }
    if (s >= 0) out.push(row ? { ...R, c1: s, c2: i - 1 } : { ...R, r1: s, r2: i - 1 });
    s = -1;
  }
  return out;
}
/** Aralıktaki görünen hücreler (birleşimin yalnız kökü) */
export function eachCell(T, R, fn) { holdMerges(T, () => { for (let r = R.r1; r <= R.r2; r++) for (let c = R.c1; c <= R.c2; c++) if (!covered(T, r, c)) fn(r, c); }); }

// ---------------------------------------------------------------- metin

export const cellPlain = (x) => (x?.t ? mtextPlain(x.t) : '');
/** Düzenleme satırında görünen metin: formül ya da düz metin */
export const editText = (x) => { if (x?.f) return x.f; const s = cellPlain(x); return /^'?=/.test(s) ? "'" + s : s; }; // düz metin '=…' formül sanılmasın
/** Kullanıcının yazdığı düz metin: '=' ile başlıyorsa formül, "'=" ise düz metin */
export function setText(T, r, c, s) {
  s = String(s ?? '');
  const old = cellAt(T, r, c);
  if (old?.lk) return false;
  if (!s && !old) return false;
  if (editText(old) === s && !old?.fd) return false;
  const x = put(T, r, c);
  delete x.f; delete x.t; delete x.fd; delete x.blk;
  if (/^=\s*\S/.test(s)) { x.f = s.trim(); x.t = ''; } else if (s) x.t = plainToMText(/^''?=/.test(s) ? s.slice(1) : s);
  tidy(T, r, c);
  return true;
}

// ---------------------------------------------------------------- formüller

export const colName = (c) => { let s = ''; for (c++; c > 0; c = Math.floor((c - 1) / 26)) s = String.fromCharCode(65 + ((c - 1) % 26)) + s; return s; };
export const cellRef = (r, c) => colName(c) + (r + 1);
const NUM = /^[-+]?(\d+([.,]\d+)?|\d{1,3}(\.\d{3})+(,\d+)?|\d{1,3}(,\d{3})+(\.\d+)?|[.,]\d+)$/;
/** 1.250 / 12,500: tek ayırıcı ve ardından tam üç hane — ondalık da binlik de olabilir */
const AMBIG = /^[-+]?[1-9]\d{0,2}([.,])\d{3}$/;
/** Sayı metninin boşluksuz hali: boşluk yalnız uçlarda, işaretten sonra ve binlik ayırıcı olarak (1 250,5) olabilir; "3 4" sayı değildir */
const squash = (v) => { const s = String(v ?? '').trim().replace(/\u00a0|\u202f/g, ' ').replace(/^([-+]) +/, '$1'); return !s.includes(' ') ? s : /^[-+]?\d{1,3}( \d{3})+([.,]\d+)?$/.test(s) ? s.replace(/ /g, '') : ''; };
/** Hücre metni → sayı (ondalık nokta ya da virgül, binlik ayırıcılı); sayı değilse null. sep: tablonun ondalık ayırıcısı (1.250 → ',' ise 1250, değilse 1,25) */
export function parseNumber(s, sep = null) {
  s = squash(s);
  if (!NUM.test(s)) return null;
  const d = s.lastIndexOf('.'), v = s.lastIndexOf(',');
  if (d >= 0 && v >= 0) s = d > v ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  else if ((s.match(/[.,]/g) || []).length > 1 || (sep && AMBIG.test(s) && !s.includes(sep))) s = s.replace(/[.,]/g, '');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
export const FORMULA_ERROR = '####';
/** Formüllü tablonun ayırıcısını sabitler (T.ds): sonradan başka hücreye yazılan 0,5, eski 1.250'yi 1250 yapıp sonuçları bin katına çıkarmasın */
export function pinSep(T) {
  if (T.ds || !T.cells.some((row) => row?.some((x) => x?.f))) return;
  const s = findSep(T);
  if (s) T.ds = s;
}
/** Tablonun ondalık ayırıcısı: T.ds, yoksa hücrelerdeki sayılardan. Kesin yazımlar (2,5 · 1.250,00) belirler; yalnız 1,250 gibi iki anlamlılar varsa ayırıcı ondalık sayılır */
export const decimalSep = (T) => T.ds || findSep(T) || '.';
/** Hücrelerdeki sayılardan ayırıcı; ayırıcılı sayı yoksa null */
function findSep(T) {
  let comma = 0, dot = 0, weak = null;
  for (const row of T.cells) for (const x of row || []) {
    if (!x?.t || x.f) continue;
    const s = squash(cellPlain(x));
    if (!/[.,]/.test(s) || !NUM.test(s)) continue;
    if (AMBIG.test(s)) { if (weak !== ',') weak = s.includes(',') ? ',' : '.'; continue; }
    const d = s.lastIndexOf('.'), v = s.lastIndexOf(','), many = (s.match(/[.,]/g) || []).length > 1;
    if (d >= 0 && v >= 0 ? v > d : many ? d >= 0 : v >= 0) comma++; else dot++;
  }
  return comma || dot ? (comma >= dot ? ',' : '.') : weak;
}
export function formatNumber(v, dec, sep = '.') {
  const d = dec != null ? Math.min(8, Math.max(0, dec)) : 4;
  if (Math.abs(v) * 10 ** d < 1e15) v = round(v, d); // 2,675 ikilikte 2,67499…: raporlar ve Excel gibi 2,68
  let s = dec != null ? v.toFixed(d) : String(+v.toFixed(4));
  if (/e/i.test(s)) s = String(v);
  if (/^-0(\.0*)?$/.test(s)) s = s.slice(1);
  return sep === ',' ? s.replace('.', ',') : s;
}
/** Formül sonucunun görünüşü: hane sayısı ve AutoCAD alan biçimi (nf). Başvuran formüller biçimsiz değeri okur. */
function showNumber(v, x, sep) {
  const F = x.nf;
  if (!F) return formatNumber(v, x.dec, sep);
  const ds = F.ds || sep;
  let s = formatNumber(v * (F.k ?? 1), x.dec, '.');
  if (F.z && s.includes('.') && !/e/i.test(s)) s = s.replace(/\.?0+$/, '');
  let [a, b] = s.split('.');
  if (F.th && F.th !== ds) a = a.replace(/\B(?=(\d{3})+$)/g, () => F.th);
  return (F.p || '') + a + (b ? ds + b : '') + (F.s || '');
}
/** Formülleri yeniden hesaplar; hücre metinleri (t) yenilenir. Değişen hücre sayısı döner. */
export function recalc(T) { return holdMerges(T, () => recalcNow(T)); }
function recalcNow(T) {
  pinSep(T);
  const memo = new Map(), nc = nCols(T), nr = nRows(T), sep = decimalSep(T);
  let n = 0, depth = 0;
  const read = (r, c) => {
    if (r < 0 || c < 0 || r >= nr || c >= nc) return null;
    const x = cellAt(T, r, c);
    if (!x || (covered(T, r, c))) return null;
    const k = r * MAX_COLS * 4 + c;
    if (memo.has(k)) return memo.get(k);
    if (!x.f) { const s = cellPlain(x).trim(), v = s ? parseNumber(s, sep) ?? s : null; memo.set(k, v); return v; }
    if (depth >= 100) throw new TooDeep(r, c); // uzun zincir: önce bu hücre hesaplanır (yığın taşmaz)
    memo.set(k, FAIL); // döngü: kendine dönen başvuru hata verir
    depth++;
    try {
      const v = evalOne(x.f, (q) => read(q.r, q.c), { r, c }, { rows: nr, cols: nc });
      memo.set(k, v);
      return v;
    } catch (err) { memo.delete(k); throw err; } finally { depth--; }
  };
  const value = (r, c) => {
    const work = [[r, c]], open = new Set([r * MAX_COLS * 4 + c]);
    for (;;) {
      const [a, b] = work.at(-1);
      let v;
      try { v = read(a, b); } catch (err) {
        if (!(err instanceof TooDeep)) throw err;
        const k = err.r * MAX_COLS * 4 + err.c;
        if (open.has(k)) memo.set(k, FAIL); else { open.add(k); work.push([err.r, err.c]); } // yeniden aynı hücre: döngü
        continue;
      }
      if (work.length === 1) return v;
      work.pop();
    }
  };
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const x = cellAt(T, r, c);
    if (!x?.f) continue;
    const v = value(r, c);
    const s = v == null ? showNumber(0, x, sep) : typeof v === 'number' && Number.isFinite(v) ? showNumber(v, x, sep) : v === FAIL || typeof v === 'number' || isErr(v) ? FORMULA_ERROR : String(v === true ? 1 : v === false ? 0 : v);
    const m = plainToMText(s);
    if (x.t !== m) { x.t = m; n++; }
  }
  return n;
}
const FAIL = Object.freeze({ fail: true });
class CellError extends Error {}
class TooDeep extends Error { constructor(r, c) { super('derin'); this.r = r; this.c = c; } }
function evalOne(f, get, at, bounds) {
  const getCell = (...a) => { // değerlendirici (s, r, c) ile sorar
    const [, r, c] = a, v = get({ r, c });
    if (v === FAIL || isErr(v)) throw new CellError('hücre');
    return v;
  };
  for (const locale of localesOf(f)) {
    try {
      const v = evaluateFormula(f, { locale, getCell, pos: { sheet: 0, r: at.r, c: at.c }, bounds: () => bounds });
      if (isErr(v)) return FAIL;
      if (v && typeof v === 'object') return FAIL;
      return v;
    } catch (err) { if (err instanceof TooDeep) throw err; if (err instanceof CellError) return FAIL; }
  }
  return FAIL;
}
/** ';' ya da Türkçe harf / ondalık virgül varsa önce Türkçe yazım, yoksa AutoCAD (İngilizce) yazımı */
const localesOf = (f) => (/;|[ÇĞİÖŞÜçğıöşü]/.test(f) ? ['tr', 'en'] : ['en', 'tr']);

/** Tüm sütun aralığı: A:A, $B:C */
const WHOLE = /(^|[^\w.$:!])(\$?)([A-Za-z]{1,3})(\s*:\s*)(\$?)([A-Za-z]{1,3})(?![\w(:$!])/g;
/** Tek hücre ya da aralık: A1, $A$1:B3, A1 : B3 */
const REF = /(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})(?:(\s*:\s*)(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5}))?(?![\w(])/g;
const colIx = (s) => { let v = 0; for (const ch of s.toUpperCase()) v = v * 26 + ch.charCodeAt(0) - 64; return v - 1; };
/** Satır / sütun ekleme-silmede formül başvurularını kaydırır. axis 'r' | 'c'; at: ilk etkilenen dizin; n > 0 ekleme, n < 0 silme */
export function shiftRefs(f, axis, at, n) {
  const mv = (i, end) => { // end: 0 tek, 1 aralık başı, 2 aralık sonu
    if (n >= 0) return i >= at ? i + n : i;
    if (i < at) return i;
    if (i >= at - n) return i + n;
    return end === 1 ? at : end === 2 ? at - 1 : null;
  };
  return f.split(/("(?:[^"]|"")*")/).map((part, k) => (k % 2 ? part : part.replace(REF, (all, a1, c1, a2, r1, sep, b1, c2, b2, r2, off, src) => {
    if (off > 0 && /[\w.]/.test(src[off - 1])) return all;
    const conv = (c, r, end) => {
      let ci = colIx(c), ri = +r - 1;
      if (axis === 'r') ri = mv(ri, end); else ci = mv(ci, end);
      return ri == null || ci == null ? null : [ci, ri];
    };
    // ters yazılmış aralık (A5:A1): kaydırılan eksende küçük uç aralığın başıdır
    const back = !!c2 && (axis === 'r' ? +r1 > +r2 : colIx(c1) > colIx(c2)), ax = axis === 'r' ? 1 : 0;
    const p = conv(c1, r1, c2 ? (back ? 2 : 1) : 0), q = c2 ? conv(c2, r2, back ? 1 : 2) : null;
    if (!p || (c2 && (!q || (back ? p[ax] < q[ax] : q[ax] < p[ax])))) return '#REF!';
    return `${a1}${colName(p[0])}${a2}${p[1] + 1}${c2 ? `${sep}${b1}${colName(q[0])}${b2}${q[1] + 1}` : ''}`;
  }).replace(WHOLE, (all, pre, a, c1, sep, b, c2) => { // tüm sütun (B:C)
    if (axis === 'r') return all;
    const back = colIx(c1) > colIx(c2), p = mv(colIx(c1), back ? 2 : 1), q = mv(colIx(c2), back ? 1 : 2);
    return (back ? p < q : q < p) ? `${pre}#REF!` : `${pre}${a}${colName(p)}${sep}${b}${colName(q)}`;
  }))).join('');
}
const shiftAll = (T, axis, at, n) => { for (const row of T.cells) for (const x of row || []) if (x?.f) x.f = shiftRefs(x.f, axis, at, n); };

// ---------------------------------------------------------------- yapı değişiklikleri (T yerinde değişir)

const FMT = ['al', 'h', 'st', 'c', 'bg', 'rot', 'dec', 'nf', 'b'];
const fmtOf = (x) => { const o = {}; for (const k of FMT) if (x?.[k] !== undefined) o[k] = clone(x[k]); return Object.keys(o).length ? o : null; };
/** Satır ekler: at dizininin önüne n satır; from: biçimi ve yüksekliği örnek alınacak satır */
export function insertRows(T, at, n = 1, from = at > 0 ? at - 1 : 0) {
  at = Math.min(nRows(T), Math.max(at, headRows(T))); // başlık satırlarının önüne eklenmez: satır sınıfları kaymasın
  n = Math.min(Math.max(1, n | 0), MAX_ROWS - nRows(T));
  if (rowClass(T, from) !== 'data' && nRows(T) > headRows(T)) from = headRows(T);
  if (n <= 0 || (nRows(T) + n) * nCols(T) > MAX_CELLS) return false;
  const L = merges(T), src = T.cells[from] || [], h = T.rows[from] ?? T.rows[0];
  for (const m of L) if (m.r < at && m.r + m.rs > at) T.cells[m.r][m.c].ms = [m.rs + n, m.cs];
  const fresh = Array.from({ length: n }, () => T.cols.map((_, c) => fmtOf(src[c])));
  T.rows.splice(at, 0, ...new Array(n).fill(h));
  T.cells.splice(at, 0, ...fresh);
  shiftAll(T, 'r', at, n);
  return true;
}
export function insertCols(T, at, n = 1, from = at > 0 ? at - 1 : 0) {
  at = Math.max(0, Math.min(nCols(T), at)); n = Math.min(Math.max(1, n | 0), MAX_COLS - nCols(T));
  if (n <= 0 || (nCols(T) + n) * nRows(T) > MAX_CELLS) return false;
  const full = !T.nt && (cellAt(T, 0, 0)?.ms?.[1] || 1) >= nCols(T); // tüm genişliği kaplayan başlık yeni sütunu da kaplar
  for (const m of merges(T)) if (m.c < at && m.c + m.cs > at) T.cells[m.r][m.c].ms = [m.rs, m.cs + n];
  const w = T.cols[from] ?? T.cols[0];
  T.cols.splice(at, 0, ...new Array(n).fill(w));
  T.cells.forEach((row, r) => {
    const f = Array.from({ length: n }, () => fmtOf(row[from]));
    while (row.length < nCols(T) - n) row.push(null);
    if (full && r === 0 && at === 0) { row.splice(1, 0, ...f); } else row.splice(at, 0, ...f);
  });
  if (full) { const x = put(T, 0, 0); x.ms = [x.ms?.[0] || 1, nCols(T)]; }
  shiftAll(T, 'c', at, n);
  return true;
}
/** Satır siler (r1..r2); en az bir satır kalır. Birleşik hücre küçülür, kökü silinirse içeriği kalan ilk hücreye geçer. */
export function deleteRows(T, r1, r2 = r1) {
  r1 = Math.max(0, r1); r2 = Math.min(nRows(T) - 1, r2);
  const n = r2 - r1 + 1;
  if (n <= 0 || n >= nRows(T)) return false;
  const title = !T.nt && r1 === 0, headerGone = !T.nh && r1 <= (T.nt ? 0 : 1) && r2 >= (T.nt ? 0 : 1);
  for (const m of merges(T)) {
    const a = Math.max(m.r, r1), b = Math.min(m.r + m.rs - 1, r2), cut = b - a + 1;
    if (cut <= 0) continue;
    const root = T.cells[m.r][m.c], left = m.rs - cut;
    if (left <= 0) continue;
    if (m.r < r1) { root.ms = [left, m.cs]; if (left * m.cs === 1) delete root.ms; } else { const nr = r2 + 1; T.cells[nr][m.c] = { ...root, ms: [left, m.cs] }; if (left * m.cs === 1) delete T.cells[nr][m.c].ms; }
  }
  T.rows.splice(r1, n); T.cells.splice(r1, n);
  if (title) T.nt = 1; // başlık satırı silindi: sınıflar kaymasın
  if (headerGone) T.nh = 1;
  shiftAll(T, 'r', r1, -n);
  return true;
}
export function deleteCols(T, c1, c2 = c1) {
  c1 = Math.max(0, c1); c2 = Math.min(nCols(T) - 1, c2);
  const n = c2 - c1 + 1;
  if (n <= 0 || n >= nCols(T)) return false;
  for (const m of merges(T)) {
    const cut = Math.min(m.c + m.cs - 1, c2) - Math.max(m.c, c1) + 1;
    if (cut <= 0) continue;
    const root = T.cells[m.r][m.c], left = m.cs - cut;
    if (left <= 0) continue;
    if (m.c < c1) { root.ms = [m.rs, left]; if (left * m.rs === 1) delete root.ms; } else { T.cells[m.r][c2 + 1] = { ...root, ms: [m.rs, left] }; if (left * m.rs === 1) delete T.cells[m.r][c2 + 1].ms; }
  }
  T.cols.splice(c1, n);
  for (const row of T.cells) row.splice(c1, n);
  shiftAll(T, 'c', c1, -n);
  return true;
}
/** Birleştirir: mode 'all' | 'row' (her satır ayrı) | 'col'. İçerik AutoCAD gibi ilk dolu hücrenindir; diğerleri boşalır. */
export function mergeCells(T, R, mode = 'all') {
  const X = expandRange(T, R);
  if (mode !== 'row' && mode !== 'col') return mergeOne(T, X);
  // birleşim değmeyen satır / sütunda genişletme aranmaz (5000 satırda her satır için bütün tabloyu taramamak)
  const row = mode === 'row', busy = new Set();
  for (const m of merges(T)) for (let i = row ? m.r : m.c, n = i + (row ? m.rs : m.cs); i < n; i++) busy.add(i);
  let ok = false;
  for (let i = row ? X.r1 : X.c1; i <= (row ? X.r2 : X.c2); i++) ok = mergeOne(T, row ? { ...X, r1: i, r2: i } : { ...X, c1: i, c2: i }, !busy.has(i)) || ok;
  return ok;
}
/** free: aralığa hiçbir birleşim değmiyor */
function mergeOne(T, X0, free = false) {
  const X = free ? X0 : expandRange(T, X0), rs = X.r2 - X.r1 + 1, cs = X.c2 - X.c1 + 1;
  if (rs * cs < 2) return false;
  for (let r = X.r1; r <= X.r2; r++) for (let c = X.c1; c <= X.c2; c++) if (cellAt(T, r, c)?.lk) return false; // kilitli içerik silinmez
  let keep = null;
  for (let r = X.r1; r <= X.r2 && !keep; r++) for (let c = X.c1; c <= X.c2 && !keep; c++) { const x = cellAt(T, r, c); if (x && (x.t || x.f || x.blk) && (free || !covered(T, r, c))) keep = x; }
  const root = { ...fmtOf(cellAt(T, X.r1, X.c1)) };
  for (const k of ['t', 'f', 'blk', 'fd', 'dec', 'nf']) if (keep?.[k] !== undefined) root[k] = keep[k];
  for (let r = X.r1; r <= X.r2; r++) for (let c = X.c1; c <= X.c2; c++) { const b = cellAt(T, r, c)?.b; T.cells[r][c] = b ? { b } : null; }
  T.cells[X.r1][X.c1] = { ...root, ms: [rs, cs] };
  return true;
}
/** Seçilen aralığa değen birleşimleri çözer */
export function unmergeCells(T, R) {
  let n = 0;
  const X = expandRange(T, R);
  for (const m of merges(T)) if (m.r >= X.r1 && m.r <= X.r2 && m.c >= X.c1 && m.c <= X.c2) { delete T.cells[m.r][m.c].ms; tidy(T, m.r, m.c); n++; }
  return n;
}
/** Hücre biçimi: patch'te null / undefined değer geçersiz kılmayı kaldırır (stile döner) */
export function setFormat(T, R, patch) {
  let n = 0;
  eachCell(T, expandRange(T, R), (r, c) => {
    if (cellAt(T, r, c)?.lk && !('lk' in patch)) return;
    const x = put(T, r, c);
    for (const [k, v] of Object.entries(patch)) if (v == null || (k === 'rot' && !v) || (k === 'lk' && !v)) delete x[k]; else x[k] = clone(v);
    tidy(T, r, c); n++;
  });
  return n;
}
/** Bütün geçersiz kılmaları kaldırır (metin, formül ve birleşim kalır) */
export function clearFormat(T, R) {
  eachCell(T, expandRange(T, R), (r, c) => { const x = cellAt(T, r, c); if (!x || x.lk) return; for (const k of FMT) delete x[k]; tidy(T, r, c); });
}
export function clearCells(T, R) {
  let n = 0;
  eachCell(T, expandRange(T, R), (r, c) => { const x = cellAt(T, r, c); if (!x || x.lk || !(x.t || x.f || x.blk)) return; for (const k of ['t', 'f', 'blk', 'fd']) delete x[k]; tidy(T, r, c); n++; });
  return n;
}
/**
 * Kenarlık: which 'all' | 'outside' | 'inside' | 'none' | 'top' | 'bottom' | 'left' | 'right' | 'inH' | 'inV'; prop {v, w, c}.
 * Ortak kenar iki komşu hücreye de yazılır (hangisinden okunursa okunsun aynı sonuç).
 */
export function setBorders(T, R, which, prop) {
  const X = expandRange(T, R), nr = nRows(T), nc = nCols(T);
  const p = which === 'none' ? { v: 0 } : { v: 1, w: -2, c: 0, ...prop };
  if (which === 'none') which = 'all';
  const edge = (r, c, s) => {
    const q = { t: [r - 1, c], b: [r + 1, c], l: [r, c - 1], r: [r, c + 1] }[s];
    const a = put(T, r, c); a.b = { ...a.b, [s]: { ...p } };
    if (q[0] >= 0 && q[1] >= 0 && q[0] < nr && q[1] < nc) { const b = put(T, q[0], q[1]); b.b = { ...b.b, [OPP[s]]: { ...p } }; }
  };
  const on = (...k) => k.includes(which);
  for (let r = X.r1; r <= X.r2; r++) for (let c = X.c1; c <= X.c2; c++) {
    if (r === X.r1 ? on('all', 'outside', 'top') : false) edge(r, c, 't');
    if (r === X.r2 ? on('all', 'outside', 'bottom') : on('all', 'inside', 'inH')) edge(r, c, 'b');
    if (c === X.c1 ? on('all', 'outside', 'left') : false) edge(r, c, 'l');
    if (c === X.c2 ? on('all', 'outside', 'right') : on('all', 'inside', 'inV')) edge(r, c, 'r');
  }
}
/** Çizilecek kenar: (r, c) hücresinin s kenarı. Komşu hücrenin geçersiz kılması da geçerlidir; yoksa satır sınıfının stili. */
export function edgeStyle(T, S, r, c, s) {
  const nr = nRows(T), nc = nCols(T);
  const q = { t: [r - 1, c], b: [r + 1, c], l: [r, c - 1], r: [r, c + 1] }[s], has = q[0] >= 0 && q[1] >= 0 && q[0] < nr && q[1] < nc;
  const o = cellAt(T, r, c)?.b?.[s] || (has ? cellAt(T, q[0], q[1])?.b?.[OPP[s]] : null);
  const cls = rowClass(T, r), k = S[cls].b;
  let base;
  if (s === 'l') base = c === 0 ? k.left : k.inV;
  else if (s === 'r') base = c === nc - 1 ? k.right : k.inV;
  else if (!has) base = s === 't' ? k.top : k.bottom;
  else if (rowClass(T, q[0]) === cls) base = k.inH;
  else base = s === 't' ? k.top : k.bottom;
  return o ? { v: o.v === 0 ? 0 : 1, w: o.w ?? base.w, c: o.c ?? base.c } : base;
}

// ---------------------------------------------------------------- metin tablosu (Excel, CSV)

/** Sekme / ayırıcı ayrılmış metin (Excel panosu, CSV): tırnaklı hücrede satır sonu ve ayırıcı korunur. keepBlank: sondaki boş satırlar da kopyalanan aralıktandır, kalır */
export function parseGrid(text, delim = null, keepBlank = false) {
  const s = String(text ?? '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  if (!s) return [];
  const d = delim || guessDelim(s), out = [];
  let row = [], cur = '', q = false, start = true;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; continue; }
    if (ch === '"' && start && closes(s, i, d)) { q = true; start = false; continue; }
    if (ch === d) { row.push(cur); cur = ''; start = true; continue; }
    if (ch === '\n') { row.push(cur); out.push(row); row = []; cur = ''; start = true; continue; }
    cur += ch; start = false;
  }
  if (cur || row.length) { row.push(cur); out.push(row); }
  while (!keepBlank && out.length && out.at(-1).every((x) => !x.trim())) out.pop();
  const n = Math.max(0, ...out.map((r) => r.length));
  const un = d === '\t' ? csvUnguardData : csvUnguard; // koruma öneki (') tabloya yazılmaz
  return out.map((r) => [...r.map(un), ...new Array(n - r.length).fill('')]);
}
/** Açılan tırnağın kapanıp ardından ayırıcı / satır sonu geliyor mu (6" boru gibi metin tırnaklı sayılmaz) */
function closes(s, i, d) {
  for (let k = i + 1; k < s.length; k++) if (s[k] === '"') { if (s[k + 1] === '"') { k++; continue; } const n = s[k + 1]; return n === undefined || n === '\n' || n === d; }
  return false;
}
function guessDelim(s) {
  if (s.includes('\t')) return '\t';
  const L = s.split('\n', 1)[0], a = L.split(';').length, b = L.split(',').length;
  return a > 1 ? ';' : b > 1 ? ',' : '\t';
}
/** Tablo → satırlar (görünen değerler; birleşik hücrenin örtülen alanı boş) */
export function toGrid(T) { return holdMerges(T, () => T.rows.map((_, r) => T.cols.map((__, c) => (covered(T, r, c) ? '' : cellPlain(cellAt(T, r, c)))))); }
/** Panoya kopyalanan hücre metni (TSV): tırnak ve dar formül koruması (parseGrid geri alır) */
export const clipCell = (v) => { const s = csvGuardData(v); return /[\t\n"]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** CSV (TABLEEXPORT): hücrelerin görünen değerleri */
export function toCsv(T, delim = ';') {
  const q = (v) => { const s = csvGuard(v); return s.includes(delim) || /["\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return toGrid(T).map((r) => r.map(q).join(delim)).join('\r\n') + '\r\n';
}
/** Izgarayı (yapıştırma) hücrelere yazar; gerekirse satır / sütun ekler. Yazılan aralık döner. */
export function pasteGrid(T, r0, c0, grid, { grow = true } = {}) {
  if (!grid.length) return null;
  const nr = r0 + grid.length, nc = c0 + grid[0].length;
  if (grow && nr > nRows(T)) insertRows(T, nRows(T), nr - nRows(T));
  if (grow && nc > nCols(T)) insertCols(T, nCols(T), nc - nCols(T));
  let skipped = 0;
  const r2 = Math.min(nr, nRows(T)) - 1, c2 = Math.min(nc, nCols(T)) - 1;
  holdMerges(T, () => { for (let r = r0; r <= r2; r++) for (let c = c0; c <= c2; c++) {
    const s = grid[r - r0][c - c0];
    if (covered(T, r, c) || cellAt(T, r, c)?.lk) { if (s) skipped++; continue; }
    setText(T, r, c, s);
  } });
  return { r1: r0, c1: c0, r2, c2, skipped: skipped + (grid.length * grid[0].length - (r2 - r0 + 1) * (c2 - c0 + 1)) };
}
/** Kopyalanan aralık (pencere içi pano): metin + hücreler; formül ve biçim de taşınır. cut: başvurular kaymaz */
export function copyCells(T, R, cut = false) { return holdMerges(T, () => copyNow(T, R, cut)); }
function copyNow(T, R, cut) {
  const cells = [];
  for (let r = R.r1; r <= R.r2; r++) cells.push(Array.from({ length: R.c2 - R.c1 + 1 }, (_, k) => { const x = covered(T, r, R.c1 + k) ? null : cellAt(T, r, R.c1 + k); return x && clone({ ...(x.t != null ? { t: x.t } : {}), ...(x.f ? { f: x.f } : {}), ...(x.blk ? { blk: x.blk } : {}), ...fmtOf(x) }); }));
  return { r: R.r1, c: R.c1, cells, cut, size: `${nRows(T)}x${nCols(T)}` };
}
/** copyCells sonucunu X aralığına yazar (küçükse yinelenir). Birleşimin altı ve kilitli hücre atlanır; kenarlık taşınmaz. */
export function pasteCells(T, X, clip) {
  const h = clip.cells.length, w = clip.cells[0]?.length || 0;
  if (!h || !w) return;
  holdMerges(T, () => { for (let r = X.r1; r <= X.r2; r++) for (let c = X.c1; c <= X.c2; c++) {
    const old = cellAt(T, r, c), i = (r - X.r1) % h, j = (c - X.c1) % w, src = clip.cells[i][j];
    if (covered(T, r, c) || old?.lk) continue;
    const x = clone(src) || {};
    delete x.b; if (old?.b) x.b = old.b; if (old?.ms) x.ms = old.ms;
    if (x.f && !clip.cut) x.f = moveRefs(x.f, r - (clip.r + i), c - (clip.c + j));
    T.cells[r][c] = x;
    tidy(T, r, c);
  } });
}
/** Aşağı / sağa doldur: ilk satır (sütun) seçimin kalanına; formül başvuruları kayar */
export function fillRange(T, R, dir = 'down') {
  const X = expandRange(T, R);
  eachCell(T, X, (r, c) => {
    const dr = dir === 'down' ? r - X.r1 : 0, dc = dir === 'down' ? 0 : c - X.c1;
    if (!dr && !dc) return;
    const src = cellAt(T, r - dr, c - dc);
    if (cellAt(T, r, c)?.lk) return;
    if (src?.f) { setText(T, r, c, moveRefs(src.f, dr, dc)); return; }
    if (!src?.t) { setText(T, r, c, ''); return; }
    const x = put(T, r, c); // metin içi biçim (MTEXT kodları) da taşınır
    for (const k of ['f', 'fd', 'blk']) delete x[k];
    x.t = src.t;
  });
}
/** Kopyalanan formülün göreli başvuruları (dolar işaretli olanlar sabit) */
export function moveRefs(f, dr, dc) {
  return f.split(/("(?:[^"]|"")*")/).map((p, k) => (k % 2 ? p : p.replace(/(^|[^\w.$])(\$?)([A-Za-z]{1,3})(\$?)(\d{1,5})(?![\w(])/g, (all, pre, a, c, b, r) => {
    let ci = 0; for (const ch of c.toUpperCase()) ci = ci * 26 + ch.charCodeAt(0) - 64;
    ci = a ? ci - 1 : ci - 1 + dc; const ri = b ? +r - 1 : +r - 1 + dr;
    return ci < 0 || ri < 0 ? `${pre}#REF!` : `${pre}${a}${colName(ci)}${b}${ri + 1}`;
  }).replace(WHOLE, (all, pre, a, c1, sep, b, c2) => {
    const mv = (c, fix) => { let i = 0; for (const ch of c.toUpperCase()) i = i * 26 + ch.charCodeAt(0) - 64; return fix ? i - 1 : i - 1 + dc; }, p = mv(c1, a), q = mv(c2, b);
    return p < 0 || q < 0 ? `${pre}#REF!` : `${pre}${a}${colName(p)}${sep}${b}${colName(q)}`;
  }))).join('');
}
/** Kesilen hücrelerin yeri boş ve tablo aynı boyda mı: başvurular yalnız o zaman yeni yere taşınır (kesme geri alınmışsa kopyadır) */
export const cutLive = (T, clip) => clip.cut && clip.size === `${nRows(T)}x${nCols(T)}` && clip.cells.every((q, i) => q.every((x, j) => { const y = cellAt(T, clip.r + i, clip.c + j); return !x || !(y?.t || y?.f || y?.blk); }));
/** Kes-yapıştır sonrası: kesilen hücrelere başvuran formüller X'e yazılan yeni yeri izler; bir ucu dışarıda kalan aralık değişmez */
export function followCut(T, clip, X) {
  const h = clip.cells.length, w = clip.cells[0].length, dr = X.r1 - clip.r, dc = X.c1 - clip.c;
  const to = (c, r) => { const i = r - clip.r, j = c - clip.c, y = r + dr, x = c + dc; return i >= 0 && j >= 0 && i < h && j < w && clip.cells[i][j] !== undefined && y <= X.r2 && x <= X.c2 && !covered(T, y, x) && !cellAt(T, y, x)?.lk ? [x, y] : null; };
  const all = dr === 0 && clip.r === 0 && h === nRows(T), col = (c) => (all && c >= clip.c && c < clip.c + w && c + dc <= X.c2 ? c + dc : null);
  const fix = (f) => f.split(/("(?:[^"]|"")*")/).map((p, k) => (k % 2 ? p : p.replace(REF, (s, a1, c1, a2, r1, sep, b1, c2, b2, r2, off, src) => {
    if (off > 0 && /[\w.]/.test(src[off - 1])) return s;
    const p1 = to(colIx(c1), +r1 - 1), p2 = c2 ? to(colIx(c2), +r2 - 1) : null;
    if (!p1 || (c2 && !p2)) return s;
    return `${a1}${colName(p1[0])}${a2}${p1[1] + 1}${c2 ? `${sep}${b1}${colName(p2[0])}${b2}${p2[1] + 1}` : ''}`;
  }).replace(WHOLE, (s, pre, a, c1, sep, b, c2) => {
    const p1 = col(colIx(c1)), p2 = col(colIx(c2));
    return p1 == null || p2 == null ? s : `${pre}${a}${colName(p1)}${sep}${b}${colName(p2)}`;
  }))).join('');
  holdMerges(T, () => { for (const row of T.cells) for (const x of row || []) if (x?.f) x.f = fix(x.f); });
}

/** Dosyadan / ortak çalışmadan gelen veriyi doğrular; bozuksa null (tablo blok olarak kalır) */
export function sanitizeTable(o) {
  if (!o || typeof o !== 'object' || !Array.isArray(o.rows) || !Array.isArray(o.cols) || !Array.isArray(o.cells)) return null;
  const nr = o.rows.length, nc = o.cols.length;
  if (!nr || !nc || nr > MAX_ROWS || nc > MAX_COLS || nr * nc > MAX_CELLS) return null;
  if (![...o.rows, ...o.cols].every((v) => Number.isFinite(v) && v > 0 && v < 1e12)) return null;
  const T = { v: 1, style: String(o.style || 'Standard'), rows: o.rows.slice(), cols: o.cols.slice(), cells: [] };
  for (const k of ['nt', 'nh', 'up']) if (o[k]) T[k] = 1;
  if (o.ds === ',' || o.ds === '.') T.ds = o.ds;
  if (o.k > 0 && Number.isFinite(o.k)) T.k = o.k;
  for (const k of ['hm', 'vm']) if (Number.isFinite(o[k]) && o[k] >= 0) T[k] = o[k];
  for (let r = 0; r < nr; r++) {
    const row = [];
    for (let c = 0; c < nc; c++) row.push(cleanCell(o.cells[r]?.[c]));
    T.cells.push(row);
  }
  // çakışan / taşan birleşim atılır
  const taken = new Set();
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    const x = T.cells[r][c], m = x?.ms;
    if (!m) continue;
    let ok = m[0] * m[1] > 1 && r + m[0] <= nr && c + m[1] <= nc;
    for (let i = r; ok && i < r + m[0]; i++) for (let j = c; ok && j < c + m[1]; j++) if (taken.has(i * MAX_COLS + j)) ok = false;
    if (!ok) { delete x.ms; tidy(T, r, c); continue; }
    for (let i = r; i < r + m[0]; i++) for (let j = c; j < c + m[1]; j++) taken.add(i * MAX_COLS + j);
  }
  return T;
}
function cleanCell(x) {
  if (!x || typeof x !== 'object') return null;
  const o = {};
  if (typeof x.t === 'string' && x.t) o.t = x.t;
  if (typeof x.f === 'string' && x.f.startsWith('=')) { o.f = x.f; o.t ??= ''; }
  if (Number.isInteger(x.al) && x.al >= 1 && x.al <= 9) o.al = x.al;
  if (Number.isFinite(x.h) && x.h > 0) o.h = x.h;
  if (typeof x.st === 'string' && x.st) o.st = x.st;
  if (colorOk(x.c)) o.c = x.c;
  if (colorOk(x.bg)) o.bg = x.bg;
  if ([90, 180, 270].includes(x.rot)) o.rot = x.rot;
  if (Number.isInteger(x.dec) && x.dec >= 0 && x.dec <= 8) o.dec = x.dec;
  if (x.nf && typeof x.nf === 'object') { const n = {}; for (const k of ['p', 's', 'th', 'ds']) if (typeof x.nf[k] === 'string' && x.nf[k]) n[k] = x.nf[k]; if (Number.isFinite(x.nf.k)) n.k = x.nf.k; if (x.nf.z) n.z = 1; if (Object.keys(n).length) o.nf = n; }
  if (Array.isArray(x.ms) && x.ms.length === 2 && x.ms.every((v) => Number.isInteger(v) && v >= 1)) o.ms = [...x.ms];
  if (x.lk) o.lk = 1;
  if (typeof x.fd === 'string' && /^[0-9A-Fa-f]{1,16}$/.test(x.fd)) o.fd = x.fd;
  if (x.blk && typeof x.blk.name === 'string') { const att = (Array.isArray(x.blk.att) ? x.blk.att : []).filter((a) => Array.isArray(a) && typeof a[0] === 'string' && typeof a[1] === 'string').map((a) => [a[0], a[1]]); o.blk = { name: x.blk.name, k: pos(x.blk.k, 1), auto: x.blk.auto ? 1 : 0, ...(x.blk.rec ? { rec: String(x.blk.rec) } : {}), ...(att.length ? { att } : {}) }; }
  if (x.b && typeof x.b === 'object') { const b = {}; for (const s of SIDES) { const q = x.b[s]; if (q && typeof q === 'object') b[s] = { v: q.v === 0 || q.v === false ? 0 : 1, ...(Number.isInteger(q.w) ? { w: q.w } : {}), ...(colorOk(q.c) ? { c: q.c } : {}) }; } if (Object.keys(b).length) o.b = b; }
  return Object.keys(o).length ? o : null;
}
