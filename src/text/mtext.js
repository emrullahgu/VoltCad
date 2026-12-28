// Ü3.7 Yazı — MTEXT biçim kodları: ayrıştırma, düz metin eşlemesi, biçimi koruyan düzenleme ve yazma.
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Saf modül (DOM yok). Ayrıntı: docs/features/text-editor.md
//
// Model: "hücre" dizisi. Her hücre düz metinde bir ya da birkaç karakter gösterir:
//   { ch, f }                         normal karakter; f = biçim durumu (aşağıda)
//   { ch: '\n', para: true, pp }      paragraf sonu (\P); pp = sonraki paragrafın paragraf kodları (\p…; ham)
//   { ch: '\n', col: true, pp }       sütun sonu (\N)
//   { ch: 'üst/alt', stack, f }       yığın (\S…;) — stack = { top, bot, kind: '/', '#' ya da '^' }; tek hücre, bölünmez
//   { ch: '', raw, f }                bilinmeyen / korunacak ham kod (ör. \M+…, alan %<…>%): olduğu gibi geri yazılır
// Biçim durumu f (yalnız varsayılandan farklı anahtarlar bulunur; değerler kaynaktaki ham dizgidir):
//   f   yazı tipi (\f…;  ör. 'Arial|b1|i0|c162|p34')     F  SHX yazı tipi (\F…;)
//   H   yükseklik (\H…;  '2.5' mutlak ya da '0.7x' göreli) C  ACI rengi (\C…;)   c  gerçek renk (\c…; 24 bit tamsayı)
//   W   genişlik çarpanı (\W…;)  Q  eğiklik (\Q…;)  T  harf aralığı (\T…;)  A  satır içi hizalama (\A0/1/2;)
//   L   alt çizgi  O  üst çizgi  K  üstü çizili (true)
//
// Biçim kaybı düzeltmesi (plan §3.4, eski main.js editEntity): düzenleme düz metin üzerinde yapılır, ama hücrelere
// "en uzun ortak önek / sonek" farkıyla uygulanır: değişmeyen karakterler biçimlerini korur, eklenen karakterler
// yazıldıkları yerdeki biçimi alır. Hiç değişiklik yoksa kaynak dizge AYNEN korunur (yeniden yazılmaz).

import { fieldEnd } from './fieldcode.js';

/** Satır içi gerçek renk (\c…;) → 0xRRGGBB. AutoCAD bu kodda COLORREF (BGR) yazar: \c255; kırmızıdır (DXF 420 ise RGB). */
export function inlineColorRgb(v) {
  const n = v == null || v === '' ? NaN : Number(v);
  return Number.isFinite(n) ? ((n & 0xff) << 16) | (n & 0xff00) | ((n >> 16) & 0xff) : null;
}

export const FMT_KEYS = Object.freeze(['f', 'F', 'H', 'C', 'c', 'W', 'Q', 'T', 'A', 'L', 'O', 'K']);
const VALUE_CODES = new Set(['f', 'F', 'H', 'C', 'c', 'W', 'Q', 'T', 'A']);
const TOGGLES = { L: ['L', true], l: ['L', false], O: ['O', true], o: ['O', false], K: ['K', true], k: ['K', false] };
const SPECIAL = { c: 'Ø', d: '°', p: '±', '%': '%' };

/** İki biçim durumu eşit mi (yalnız FMT_KEYS; yok = varsayılan) */
export function fmtEqual(a, b) {
  for (const k of FMT_KEYS) if ((a?.[k] ?? null) !== (b?.[k] ?? null)) return false;
  return true;
}
/** Varsayılan değerleri atılmış kopya */
export function cleanFmt(f) {
  const o = {};
  for (const k of FMT_KEYS) { const v = f?.[k]; if (v !== undefined && v !== null && v !== false && v !== '') o[k] = v; }
  return o;
}

/** Birbirini geçersiz kılan kodlar: son yazılan geçerlidir (ACI ↔ gerçek renk, TrueType ↔ SHX) */
const RIVAL = { C: 'c', c: 'C', f: 'F', F: 'f' };
const REL = /^\d*\.?\d+x$/i;
/** Biçim durumuna değer kodu uygular (yeni nesne döner); boş değer anahtarı kaldırır */
function setCode(st, k, arg) {
  const o = { ...st };
  if (RIVAL[k]) delete o[RIVAL[k]];
  if (arg === '') { delete o[k]; return o; }
  // göreli yükseklik / genişlik / aralık O ANKİ değerle çarpılır: parçalar bağımsız gruplara yazıldığından çarpım
  // burada çözülür (\H5;…\H0.5x; → 2.5; \H0.7x;…\H0.5x; → 0.35x, nesne yüksekliğine göre)
  if ((k === 'H' || k === 'W' || k === 'T') && REL.test(arg) && o[k] != null) {
    const cur = String(o[k]).trim(), v = parseFloat(cur);
    if (v > 0) { o[k] = `${+(v * parseFloat(arg)).toPrecision(10)}${/x$/i.test(cur) ? 'x' : ''}`; return o; }
  }
  o[k] = arg;
  return o;
}
/** Biçim durumuna yama (araç çubuğu): null / false / '' anahtarı kaldırır; çakışan kod silinir */
export function mergeFmt(f, patch) {
  let o = { ...(f || {}) };
  for (const [k, v] of Object.entries(patch || {})) {
    if (v === null || v === false || v === undefined || v === '') delete o[k];
    else { if (RIVAL[k]) delete o[RIVAL[k]]; o[k] = v; }
  }
  return o;
}

/**
 * Paragraf kodlarındaki açık hizalama: 'l' | 'c' | 'r' | 'j' | 'd'; '*' (varsayılana dön) → null; hizalama kodu yoksa
 * undefined. MTEXT'te paragraf ayarları değiştirilene kadar SONRAKİ paragraflarda da geçerlidir: undefined = öncekini sürdür.
 */
export function explicitAlign(pp) {
  let r;
  for (const m of String(pp || '').matchAll(/\\p([^;]*);/g)) for (const p of m[1].split(',')) { const q = /^x?q([lcrjd*])$/.exec(p.trim()); if (q) r = q[1] === '*' ? null : q[1]; }
  return r;
}

function readArg(s, i) {
  // \X…; biçimli argüman: ';' ya da dizge sonuna kadar (kaçışlı ';' yok)
  const j = s.indexOf(';', i);
  return j < 0 ? [s.slice(i), s.length] : [s.slice(i, j), j + 1];
}

/** \S…; argümanı: kaçışlı ayırıcılar (\^ \/ \# \;) korunarak ilk ayırıcıda bölünür */
function readStack(s, i) {
  let k = i, top = null, kind = null, cur = '';
  while (k < s.length) {
    const ch = s[k];
    if (ch === '\\' && k + 1 < s.length && '^/#;\\'.includes(s[k + 1])) { cur += ch + s[k + 1]; k += 2; continue; }
    if (ch === ';') { k++; break; }
    if (top === null && (ch === '^' || ch === '/' || ch === '#')) { top = cur; kind = ch; cur = ''; k++; continue; }
    cur += ch; k++;
  }
  if (top === null) return { top: cur, bot: '', kind: '^', end: k };
  return { top, bot: cur, kind, end: k };
}
const unescStack = (x) => x.replace(/\\([\^/#;\\])/g, '$1');
const stackDisplay = (st) => `${unescStack(st.top)}${st.kind === '^' && !st.bot ? '' : st.kind === '#' ? '/' : st.kind === '^' ? '^' : '/'}${unescStack(st.bot)}`;

/**
 * MTEXT dizgesini hücrelere ayırır.
 * @returns {{ cells: object[], pp0: string }} pp0: ilk paragrafın paragraf kodları (ham, ör. '\\pxqc;')
 */
export function parseMText(src) {
  const s = String(src ?? '');
  const cells = [];
  let pp0 = '';
  let st = {};
  const stack = [];
  let lastPara = null; // paragraf kodları buraya (son \P ya da \N) bağlanır (null: ilk paragraf)
  const push = (c) => { cells.push(c); };
  const ch = (x) => push({ ch: x, f: { ...st } });
  const paraCodes = (raw) => { if (lastPara) lastPara.pp = (lastPara.pp || '') + raw; else pp0 += raw; };
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length) {
      const k = s[i + 1];
      if (k === '\\' || k === '{' || k === '}') { ch(k); i += 2; continue; }
      if (k === 'P') { lastPara = { ch: '\n', para: true }; push(lastPara); i += 2; continue; }
      if (k === 'N') { lastPara = { ch: '\n', col: true }; push(lastPara); i += 2; continue; }
      if (k === 'X') { push({ ch: '\n', raw: '\\X', f: { ...st } }); i += 2; continue; }
      if (k === '~') { ch('\u00a0'); i += 2; continue; }
      if (TOGGLES[k]) { const [key, on] = TOGGLES[k]; st = { ...st }; if (on) st[key] = true; else delete st[key]; i += 2; continue; }
      if (k === 'U' && s[i + 2] === '+' && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 3, i + 7))) { ch(String.fromCharCode(parseInt(s.slice(i + 3, i + 7), 16))); i += 7; continue; }
      if (k === 'M' && s[i + 2] === '+' && /^[0-9a-fA-F]{5}$/.test(s.slice(i + 3, i + 8))) { push({ ch: '', raw: s.slice(i, i + 8), f: { ...st } }); i += 8; continue; }
      if (VALUE_CODES.has(k)) { const [arg, end] = readArg(s, i + 2); st = setCode(st, k, arg); i = end; continue; }
      if (k === 'p') { const [arg, end] = readArg(s, i + 2); paraCodes(`\\p${arg};`); i = end; continue; }
      if (k === 'S') { const r = readStack(s, i + 2); const stk = { top: r.top, bot: r.bot, kind: r.kind }; push({ ch: stackDisplay(stk), stack: stk, f: { ...st } }); i = r.end; continue; }
      // bilinmeyen kod: iki karakter ham korunur
      push({ ch: '', raw: s.slice(i, i + 2), f: { ...st } }); i += 2; continue;
    }
    if (c === '{') { stack.push(st); i++; continue; }
    if (c === '}') { st = stack.length ? stack.pop() : {}; i++; continue; }
    if (c === '%' && s[i + 1] === '%' && i + 2 < s.length) {
      const k = s[i + 2].toLowerCase();
      if (SPECIAL[k]) { push({ ch: SPECIAL[k], raw: s.slice(i, i + 3), f: { ...st } }); i += 3; continue; } // %%c… ham korunur (SHX)
      if (k === 'u' || k === 'o') { const key = k === 'u' ? 'L' : 'O'; st = { ...st }; if (st[key]) delete st[key]; else st[key] = true; i += 3; continue; }
      if (/^\d{3}$/.test(s.slice(i + 2, i + 5))) { push({ ch: String.fromCharCode(+s.slice(i + 2, i + 5)), raw: s.slice(i, i + 5), f: { ...st } }); i += 5; continue; }
    }
    if (c === '%' && s[i + 1] === '<') { // alan kodu: %<…>% bölünmez ham hücre
      const end = fieldEnd(s, i);
      if (end > 0) { const raw = s.slice(i, end); push({ ch: raw, raw, f: { ...st } }); i = end; continue; }
    }
    if (c === '^' && (s[i + 1] === 'I' || s[i + 1] === ' ')) { push({ ch: s[i + 1] === 'I' ? '\t' : '^', raw: s.slice(i, i + 2), f: { ...st } }); i += 2; continue; } // DXF denetim karakteri: sekme, şapka
    if (c === '^' && s[i + 1] === 'M') { i += 2; continue; } // ^M^J: satır sonu
    if (c === '^' && s[i + 1] === 'J') { lastPara = { ch: '\n', para: true }; push(lastPara); i += 2; continue; }
    if (c === '\r') { i++; continue; }
    if (c === '\n') { lastPara = { ch: '\n', para: true }; push(lastPara); i++; continue; }
    ch(c); i++;
  }
  return { cells, pp0 };
}

/** Hücrelerin düz metni (kullanıcıya gösterilen / düzenlenen biçim) */
export function cellsPlain(cells) { let s = ''; for (const c of cells) s += c.ch; return s; }

/** MTEXT dizgesinin düzenlenebilir düz metni */
export function mtextPlain(src) { return cellsPlain(parseMText(src).cells); }

const escText = (x) => x.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}');
function fmtCodes(f) {
  let o = '';
  for (const k of ['f', 'F', 'H', 'W', 'Q', 'T', 'A', 'C', 'c']) if (f[k] != null && f[k] !== '') o += `\\${k}${f[k]};`;
  if (f.L) o += '\\L';
  if (f.O) o += '\\O';
  if (f.K) o += '\\K';
  return o;
}
const CARET = /\^(?=[ @-_\t]|$)/g; // yazılan şapka DXF denetim karakteri (^I sekme, ^J satır) sanılmasın: '^ '
function cellText(c, next) {
  if (c.raw != null) return c.raw;
  if (c.stack) return `\\S${c.stack.top}${c.stack.kind}${c.stack.bot};`;
  if (c.ch === '\u00a0') return '\\~';
  if (c.ch === '\t') return '^I';
  if (c.ch === '^' && next) { // dizgide ardından gelecek karakter: biçim / paragraf kodları ve kaçışlar '\' ile başlar
    const same = !next.para && !next.col && !next.stack && fmtEqual(cleanFmt(next.f), cleanFmt(c.f));
    return !same || /^[ @-_\t {}]/.test(next.raw ?? next.ch) ? '^ ' : '^';
  }
  return escText(c.ch);
}

/**
 * Hücreleri MTEXT dizgesine yazar. Aynı biçimli ardışık hücreler tek gruba ({…}) toplanır; varsayılan biçim grupsuz.
 * Paragraf ve sütun sonları grupların dışında kalır (AutoCAD'in de okuduğu en sade biçim).
 */
export function serializeMText(cells, pp0 = '') {
  let out = pp0 || '';
  let run = null, runF = null;
  const flush = () => {
    if (run == null) return;
    const codes = fmtCodes(runF);
    out += codes ? `{${codes}${run}}` : run;
    run = null; runF = null;
  };
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i], next = cells[i + 1];
    if (c.para) { flush(); out += '\\P' + (c.pp || ''); continue; }
    if (c.col) { flush(); out += '\\N' + (c.pp || ''); continue; }
    const f = cleanFmt(c.f);
    if (run != null && fmtEqual(f, runF)) { run += cellText(c, next); continue; }
    flush(); run = cellText(c, next); runF = f;
  }
  flush();
  return out;
}

/** Düz metin aralığını [a,b) kapsayan hücre aralığı ve sınırların düz metin konumları (yığın / alan bölünmez) */
function cellRange(cells, a, b) {
  let pos = 0, i0 = -1, i1 = -1, pa = a, pb = b;
  if (a === b) {
    let k = cells.length;
    for (let i = 0; i < cells.length; i++) {
      const L = cells[i].ch.length, s = pos, e = pos + L; pos = e;
      if (L > 1 && s < a && a < e) return { i0: i, i1: i + 1, pa: s, pb: e }; // bölünmez hücrenin içi
      if ((s === a && L > 0) || s > a) { k = i; break; }
    }
    return { i0: k, i1: k, pa: a, pb: a };
  }
  for (let i = 0; i < cells.length; i++) {
    const L = cells[i].ch.length, s = pos, e = pos + L; pos = e;
    const inside = L > 0 ? s < b && e > a : s > a && s < b;
    if (inside) { if (i0 < 0) { i0 = i; pa = s; } i1 = i + 1; pb = e; }
    else if (i0 >= 0 && s >= b) break;
  }
  if (i0 < 0) { const r = cellRange(cells, a, a); return r; }
  return { i0, i1, pa, pb };
}

function cellsFromText(str, f) {
  const out = [];
  for (const ch of str) out.push(ch === '\n' ? { ch: '\n', para: true } : { ch, f: { ...(f || {}) } });
  return out;
}

function fmtAt(cells, i) {
  for (let k = i; k >= 0 && k < cells.length; k--) { const c = cells[k]; if (c.para || c.col) return null; if (c.f) return c.f; }
  return null;
}

/**
 * Düz metin aralığını [a,b) str ile değiştirir; yeni hücre dizisi döner (giriş değişmez).
 * fmt: eklenen metnin biçimi (verilirse); yoksa inherit 'prev': eklenen metin önceki karakterin biçimini alır (yazma); 'first': değiştirilen ilk karakterin (BUL/DEĞİŞTİR).
 */
export function spliceCells(cells, a, b, str, { inherit = 'prev', fmt = null } = {}) {
  const r = cellRange(cells, Math.min(a, b), Math.max(a, b));
  const { i0, i1 } = r;
  // yığın/alan kısmen değiştiyse kalan parçaları düz metin olarak koru
  const left = cells[i0] && r.pa < Math.min(a, b) ? cells[i0].ch.slice(0, Math.min(a, b) - r.pa) : '';
  const right = i1 > i0 && r.pb > Math.max(a, b) ? cells[i1 - 1].ch.slice(cells[i1 - 1].ch.length - (r.pb - Math.max(a, b))) : '';
  const first = cells[i0] && !cells[i0].para && !cells[i0].col ? cells[i0].f : null;
  const prev = fmtAt(cells, i0 - 1);
  const f = fmt ? fmt : inherit === 'first' ? (first || prev || fmtAt(cells, i0) || {}) : (i0 > 0 ? (prev ?? first ?? {}) : (first || {}));
  const mid = cellsFromText(left + str + right, f);
  // değiştirilen paragraf sonunun paragraf kodları, yerine gelen ilk paragraf sonuna taşınır
  const lost = cells.slice(i0, i1).filter((c) => (c.para || c.col) && c.pp);
  const tail = cells.slice(i1);
  if (lost.length) {
    const np = mid.find((c) => c.para);
    if (np) np.pp = lost.shift().pp;
    // silinen paragraf sonunun kodları sonraki paragraflarda da geçerliydi: ilk kalan paragraf sonuna aktarılır
    const codes = lost.map((c) => c.pp).join('');
    const k = codes ? tail.findIndex((c) => c.para || c.col) : -1;
    if (k >= 0 && !(explicitAlign(tail[k].pp) !== undefined && /^(\\px?q[lcrjd*];)+$/.test(codes))) tail[k] = { ...tail[k], pp: codes + (tail[k].pp || '') };
  }
  return [...cells.slice(0, i0), ...mid, ...tail];
}

/** En uzun ortak önek / sonek farkı: eski → yeni düz metinde değişen aralık. caret: girişten sonraki imleç; yinelenen harflerden hangisinin değiştiğini belirler */
export function plainDiff(oldS, newS, caret = null) {
  let p = 0;
  const n = Math.min(oldS.length, newS.length);
  while (p < n && oldS.charCodeAt(p) === newS.charCodeAt(p)) p++;
  let s = 0;
  while (s < n - p && oldS.charCodeAt(oldS.length - 1 - s) === newS.charCodeAt(newS.length - 1 - s)) s++;
  // aynı uzunlukta fark birden çok yere oturuyorsa ("AA" → "A") imlecin gösterdiği yer
  const pure = p === oldS.length - s || p === newS.length - s; // yalnız ekleme ya da yalnız silme
  for (let after = caret == null || !pure ? 0 : newS.length - caret; s < after && p > 0 && oldS[p - 1] === (oldS.length > newS.length ? oldS : newS)[Math.max(oldS.length, newS.length) - s - 1]; s++) p--;
  return { start: p, endOld: oldS.length - s, endNew: newS.length - s, text: newS.slice(p, newS.length - s) };
}

/** Hücrelere yeni düz metni uygular (biçimi korur) */
export function applyPlainEdit(cells, newPlain, caret = null) {
  const oldPlain = cellsPlain(cells);
  if (oldPlain === newPlain) return cells;
  const d = plainDiff(oldPlain, newPlain, caret);
  return spliceCells(cells, d.start, d.endOld, d.text, { inherit: 'prev' });
}

/**
 * Biçimli MTEXT'i yeni düz metinle günceller: değişmeyen kısımların biçimi korunur.
 * Düz metin aynıysa kaynak dizge aynen döner (bayt bayt).
 */
export function editMTextPlain(src, newPlain) {
  const { cells, pp0 } = parseMText(src);
  const np = String(newPlain ?? '').replace(/\r\n?/g, '\n');
  if (cellsPlain(cells) === np) return String(src ?? '');
  return serializeMText(applyPlainEdit(cells, np), pp0);
}

/**
 * Düz metin aralığına biçim uygular. patch: { H: '0.7x', C: '1', L: true, ... }; değer null/false = anahtarı kaldır.
 * Paragraf/sütun sonları etkilenmez.
 */
export function applyFormat(cells, a, b, patch) {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  let pos = 0;
  return cells.map((c) => {
    const s = pos, e = pos + c.ch.length; pos = e;
    if (c.para || c.col) return c;
    const inside = c.ch.length ? s < hi && e > lo : s >= lo && s < hi;
    if (!inside) return c;
    return { ...c, f: mergeFmt(c.f, patch) };
  });
}

/** Aralıktaki ilk karakterin biçimi (araç çubuğu durumunu göstermek için) */
export function formatAt(cells, pos) {
  let p = 0;
  for (const c of cells) { if (!c.para && !c.col && p + c.ch.length > pos) return { ...(c.f || {}) }; p += c.ch.length; }
  for (let k = cells.length - 1; k >= 0; k--) if (cells[k].f) return { ...cells[k].f };
  return {};
}

/**
 * Seçili "üst/alt" (ya da üst^alt, üst#alt) metnini yığına çevirir. Ayırıcı yoksa null.
 * kind verilirse onu kullanır ('/' yatay çizgili kesir, '#' eğik, '^' tolerans/üs).
 */
export function stackRange(cells, a, b, kind = null) {
  const plain = cellsPlain(cells);
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const sel = plain.slice(lo, hi);
  const m = /^([^\n/#^]*)([/#^])([^\n/#^]*)$/.exec(sel);
  if (!m) return null;
  const esc = (x) => x.replace(/[\^/#;\\]/g, (q) => '\\' + q);
  const stk = { top: esc(m[1]), bot: esc(m[3]), kind: kind || m[2] };
  const f = formatAt(cells, lo);
  const out = spliceCells(cells, lo, hi, '\u0000', { inherit: 'first' });
  return out.map((c) => (c.ch === '\u0000' && !c.stack ? { ch: stackDisplay(stk), stack: stk, f } : c));
}

/** Konumdaki yığını düz metne açar (ör. "1/2"); yığın yoksa giriş döner */
export function unstackAt(cells, pos) {
  let p = 0;
  return cells.map((c) => {
    const s = p; p += c.ch.length;
    if (!c.stack || !(pos >= s && pos <= p)) return c;
    return { ch: c.ch, f: c.f, _split: true };
  }).flatMap((c) => (c._split ? cellsFromText(c.ch, c.f) : [c]));
}

/** Paragraf sayısı ve sütun sonu sayısı (bilgi / sınama) */
export function mtextStats(src) {
  const { cells } = parseMText(src);
  let paras = 1, cols = 1, stacks = 0, formatted = 0;
  for (const c of cells) { if (c.para) paras++; else if (c.col) cols++; else { if (c.stack) stacks++; if (c.f && Object.keys(cleanFmt(c.f)).length) formatted++; } }
  return { paras, cols, stacks, formatted };
}

/** Dizgede biçim kodu (yalnız \P dışında) var mı — düz yol / zengin yol seçimi için */
export function hasFormatting(src) {
  const s = String(src ?? '');
  return /\\[fFHCcWQTALlOoKkSpN]|[{}\t]|\^[IJM ]|%%[uUoOkK]/.test(s.replace(/\\\\/g, ''));
}

/** Düz metni MTEXT'e çevirir (yeni yazı): kaçışlar ve \P */
export function plainToMText(plain) { return String(plain ?? '').replace(/\r\n?/g, '\n').split('\n').map((x) => escText(x).replace(CARET, '^ ').replace(/\t/g, '^I')).join('\\P'); }
