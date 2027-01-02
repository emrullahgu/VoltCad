// Çapraz kontrol — yazıdan değer: güç, koruma, KAK, faz, kablo, uzunluk, pano adı, devre numarası, adet. Saf mantık, DOM yok.
// Kural: bir yazı iki türlü okunabiliyorsa değer 'probable' (olası), hiç okunamıyorsa 'unreadable' (okunamadı) olur; sessizce tahmin yapılmaz.
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { parseCableText, materialOf } from '../cabletext.js';
import { kindFromText } from '../loadwords.js';
import { SYMBOLS } from '../symbols.js';
import { tOut, getOutLang } from '../i18n.js';

export const CERTAIN = 'certain', PROBABLE = 'probable', UNREADABLE = 'unreadable';
const RANK = { [CERTAIN]: 0, [PROBABLE]: 1, [UNREADABLE]: 2 };
/** İki güven sınıfından zayıf olanı */
export const weaker = (a, b) => (RANK[a] >= RANK[b] ? a : b);

const SPECIAL = { İ: 'I', ı: 'I', ß: 'S', Ø: 'O', ø: 'O', ł: 'L', Ł: 'L', '×': 'X', '²': '2', '–': '-', '—': '-', '−': '-', '\u00a0': ' ', '\t': ' ', '\n': ' ' };
const foldCache = new Map();
/** Büyük harf, aksansız; UZUNLUK KORUNUR (katlanmış metindeki yer özgün metindeki yerdir) */
export function fold(s) {
  s = String(s ?? '');
  let r = foldCache.get(s);
  if (r !== undefined) return r;
  r = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c >= ' ' && c <= '`') { r += c; continue; }
    if (c === 'А' && /[\d\s]/.test(s[i - 1] || '') && !/\p{L}/u.test(s[i + 1] || '')) { r += 'A'; continue; } // "3x50 А": Kiril A, amper
    const m = SPECIAL[c];
    if (m) { r += m; continue; }
    const u = (c > '~' && c < ' ' ? c.normalize('NFD')[0] : c).toUpperCase();
    r += u.length === 1 ? u : c;
  }
  if (foldCache.size > 60000) foldCache.clear();
  foldCache.set(s, r);
  return r;
}

// ------------------------------------------------------------------ sayı

export const NUM = '\\d+(?:[.,]\\d+)*';
/**
 * "1.250,50" / "1,250.50" / "2,5" → {v, dec (yazılan ondalık basamak), amb}. amb: "1.250" gibi iki türlü okunabilen yazım (ondalık sayılır).
 */
export function parseNum(s) {
  s = String(s ?? '').trim();
  if (!new RegExp(`^${NUM}$`).test(s)) return null;
  const seps = s.match(/[.,]/g) || [];
  if (!seps.length) return { v: +s, dec: 0, amb: false };
  const last = seps[seps.length - 1], i = s.lastIndexOf(last), tail = s.length - i - 1;
  const same = seps.every((x) => x === last);
  if (seps.length > 1 && same) return /^\d{1,3}([.,]\d{3})+$/.test(s) ? { v: +s.replace(/[.,]/g, ''), dec: 0, amb: false } : null;
  const v = +(s.slice(0, i).replace(/[.,]/g, '') + '.' + s.slice(i + 1));
  return { v, dec: tail, amb: seps.length === 1 && tail === 3 && !/^0/.test(s) && i <= 3 };
}

const bad = (text) => ({ v: null, text: String(text ?? '').trim(), conf: UNREADABLE });
const val = (v, text, conf = CERTAIN, extra) => ({ v, text: String(text ?? '').trim(), conf, ...extra });
/** Kısaltılmış yazı (çizimde "…" ile biten): değer eksik olabilir */
const cut = (s) => /…|\.\.\.$/.test(String(s));

// ------------------------------------------------------------------ güç, uzunluk

const POWER = new RegExp(`(?:(\\d{1,3})\\s*X\\s*)?(${NUM})\\s*(KW|MW|W|WATT|KVA|VA)(?![A-Z0-9])`);
/**
 * Güç (kW). unit: sütun başlığındaki birim ('kW' | 'W' | null); bare: birimsiz sayı kabul edilir mi (cetvel sütunu).
 * v kW, tol: yazılan basamağa göre yuvarlama payı (kW)
 */
export function parsePower(text, { unit = null, bare = false } = {}) {
  const F = fold(text), m = POWER.exec(F);
  const make = (n, u, k, conf) => {
    if (!n || !/^(?:KW|MW|W|WATT)$/.test(u)) return bad(text); // VA / kVA görünür güçtür, "A" güç değildir
    const f = u === 'W' || u === 'WATT' ? 0.001 : u === 'MW' ? 1000 : 1;
    let v = n.v;
    if (n.amb) { conf = PROBABLE; if (f === 0.001) return val(+(v * 1000 * k * f).toFixed(6), text, conf, { tol: 0.0005 }); }
    return val(+(v * k * f).toFixed(6), text, conf, { tol: 0.5 * 10 ** -n.dec * f * k });
  };
  if (m) {
    if (m[3] === 'KVA' || m[3] === 'VA') return bad(text);
    return make(parseNum(m[2]), m[3], m[1] ? +m[1] : 1, m[1] ? PROBABLE : CERTAIN);
  }
  if (!bare) return null;
  const b = new RegExp(`^\\s*(${NUM})\\s*$`).exec(F);
  if (!b) return bad(text);
  const n = parseNum(b[1]);
  if (unit) return make(n, fold(unit), 1, CERTAIN);
  return n && n.v >= 50 ? make(n, 'W', 1, PROBABLE) : make(n, 'KW', 1, PROBABLE); // birim yazılmamış
}

const LEN = new RegExp(`(?:^|[^A-Z0-9])(?:L|BOY|UZUNLUK|LENGTH)?\\s*[=:]?\\s*(${NUM})\\s*(?:M|MT|MTR|METRE)(?![A-Z0-9²/])`);
/** Uzunluk (m) */
export function parseLength(text, { bare = false } = {}) {
  const F = fold(text), m = LEN.exec(F) || (bare ? new RegExp(`^\\s*(${NUM})\\s*$`).exec(F) : null);
  if (!m) return bare ? bad(text) : null;
  const n = parseNum(m[1]);
  return n ? val(n.v, text, n.amb ? PROBABLE : CERTAIN, { tol: 0.5 * 10 ** -n.dec }) : bad(text);
}

// ------------------------------------------------------------------ KAK

/** KAK: {idn (mA; 0 = yok, null = var ama değeri yazmıyor), type}. column: KAK sütunu hücresi */
export function parseRcd(text, { column = false } = {}) {
  const s = String(text ?? '').trim(), F = fold(s);
  if (column && /^(-+|YOK|NO|NONE|X|0)$/.test(F)) return val({ idn: 0, type: null }, s);
  let m = new RegExp(`(${NUM})\\s*MA(?![A-Z])[\\s,/-]*(?:TIP|TYPE|TIPI)?\\s*[-:]?\\s*(AC|A|F|B)?(?![A-Z0-9])`).exec(F), idn = null;
  if (m) idn = parseNum(m[1])?.v ?? null;
  else if ((m = /(?:^|[^\d.,])(0[.,]\d{1,3})\s*A(?![A-Z])/.exec(F))) idn = Math.round(parseNum(m[1]).v * 1000);
  if (idn != null) {
    const ty = m[2] || /(?:TIP|TYPE)\s*[-:]?\s*(AC|A|F|B)(?![A-Z0-9])/.exec(F)?.[1] || /(?:^|\s)(AC|A|F|B)\s*(?:TIP|TYPE)/.exec(F)?.[1] || null;
    return val({ idn, type: ty }, s, [6, 10, 30, 100, 300, 500, 1000].includes(idn) ? CERTAIN : PROBABLE);
  }
  if (!column) return null;
  if (/^(VAR|YES|EVET|✓|\+|KAK|RCD)$/.test(F)) return val({ idn: null, type: null }, s, PROBABLE);
  const n = /^\d+$/.test(F) ? +F : null;
  return n && [10, 30, 100, 300, 500].includes(n) ? val({ idn: n, type: null }, s) : bad(s);
}

// ------------------------------------------------------------------ koruma

const RATINGS = new Set([0.5, 1, 1.6, 2, 3, 4, 5, 6, 8, 10, 13, 15, 16, 20, 25, 30, 32, 35, 40, 45, 50, 60, 63, 70, 80, 90, 100, 110, 125, 150, 160, 175, 200, 225, 250, 300, 315, 350, 400, 450, 500, 600, 630, 700, 800, 1000, 1250, 1600, 2000, 2500, 3200, 4000, 5000, 6300]);
const MOLDED = /(?:^|[^A-Z])(MCCB|ACB|TMS|KTS|TERMIK\s*MANYETIK|KOMPAKT|ACIK\s*TIP)(?![A-Z])/;
/**
 * Koruma cihazı: {In, curve ('B'…'Z' | null), mccb, poles}. bare: başlığı koruma olan sütunda birimsiz sayı kabul edilir.
 * "20/1", "20A/3P": eğik çizgiden sonraki 1–4 kutup sayısıdır. "3x40/25 A": gövde 40, ayar 25 A (olası; frame: gövde); "63/63A": ikisi eşit.
 * "16-25 A" gibi ayar aralığı okunamadı sayılır.
 */
export function parseBreaker(text, { bare = false } = {}) {
  const s = String(text ?? '').trim();
  let F = fold(s);
  const none = () => (bare ? bad(s) : null);
  if (!/\d/.test(F)) return none();
  F = F.replace(new RegExp(`${NUM}\\s*KA(?![A-Z])`, 'g'), ' ').replace(new RegExp(`(?:/\\s*)?${NUM}\\s*MA(?![A-Z])(?:\\s*(?:TIP|TYPE)?\\s*(?:AC|A|F|B)(?![A-Z0-9]))?`, 'g'), ' ')
    .replace(new RegExp(`${NUM}(?:/${NUM})?\\s*V(?:AC)?(?![A-Z])`, 'g'), ' ').replace(/\d+\s*HZ/g, ' ').replace(/(?:\/\s*)?(?<![\d.,])0[.,]\d{1,3}\s*A(?![A-Z])/g, ' '); // "40/0,03 A": kaçak akım
  let poles = null;
  if (bare || /A(?![A-Z])/.test(F)) F = F.replace(/(\d\s*A?)\s*\/\s*([1-4])\s*(?:P(?:\s*\+\s*N)?|N)?(?![\dA-Z.,])/, (_, a, p) => { poles = +p; return a; });
  F = F.replace(/(?:^|[^A-Z0-9])([1-4])\s*P(?:\s*\+\s*N)?(?![A-Z0-9])/, (_, p) => { poles = +p; return ' '; });
  F = F.replace(/(?:^|[^A-Z0-9])([1-4])\s*X\s*(?=[A-Z]?\s*\d)/, (_, p) => { poles ??= +p; return ' '; });
  const mccb = MOLDED.test(F), two = new RegExp(`(${NUM})\\s*A?\\s*([-/])\\s*(\\d{2,}(?:[.,]\\d+)?)\\s*A?(?![\\d])`).exec(F) || new RegExp(`(?:^|[^A-Z0-9.,])(${NUM})\\s*A?\\s*(-|\\.{2,3})\\s*(${NUM})\\s*A(?![A-Z0-9])`).exec(F); // "5-7 A": termik ayar aralığı
  if (two) {
    if (!bare && !mccb && !/A(?![A-Z])/.test(F)) return null;
    const f = parseNum(two[1])?.v, set = parseNum(two[3])?.v;
    return two[2] === '/' && f >= set && RATINGS.has(f) && RATINGS.has(set) ? val({ In: set, curve: null, mccb, poles }, s, PROBABLE, { frame: f }) : bad(s);
  }
  const c1 = new RegExp(`(?:^|[^A-Z0-9])([BCDKZLG])\\s*-?\\s*(${NUM})(?:\\s*A)?(?:\\s*/\\s*[1-4]N?)?(?![A-Z0-9])`).exec(F);
  const c2 = new RegExp(`(?:^|[^A-Z0-9.,])(${NUM})\\s*A?\\s*[-/]?\\s*\\(?([BCDKZLG])\\)?(?![A-Z0-9])`).exec(F);
  const c3 = /(?:^|[^A-Z0-9])([BCDKZ])\s*(?:TIPI?|TYPE|EGRISI|CURVE)/.exec(F) || /(?:TIP|TYPE|EGRI|CURVE)\s*[-:]?\s*([BCDKZ])(?![A-Z0-9])/.exec(F);
  const a = new RegExp(`(?:^|[^A-Z0-9.,])(${NUM})\\s*A(?![A-Z0-9])`).exec(F);
  let In = null, curve = null;
  if (c1 && !/^L[123]$/.test(c1[1] + c1[2])) { curve = c1[1]; In = c1[2]; } else if (c2) { curve = c2[2]; In = c2[1]; } else if (a) In = a[1];
  else if (mccb) In = new RegExp(`(${NUM})`).exec(F.slice(MOLDED.exec(F).index))?.[1];
  else if (bare) In = new RegExp(`^\\s*(${NUM})\\s*$`).exec(F)?.[1];
  if (!curve && c3) curve = c3[1];
  const n = In != null ? parseNum(In) : null;
  if (!n || !(n.v > 0) || n.v > 6300) return none();
  // "K-105", "C107": harf ve tire ya da bitişik sayı, birim yok, sayı da standart akım değil: şalter değil, kablo ya da linye kodudur
  if (!RATINGS.has(n.v) && c1 && !/\d\s*A(?![A-Z])/.test(F)) return bad(s);
  return val({ In: n.v, curve, mccb, poles }, s, RATINGS.has(n.v) ? CERTAIN : PROBABLE);
}

// ------------------------------------------------------------------ faz

const PH = { L1: 'L1', L2: 'L2', L3: 'L3', R: 'L1', S: 'L2', T: 'L3', A: 'L1', B: 'L2', C: 'L3' };
/** Faz: {n: 1 | 3, ph: 'L1' | 'L2' | 'L3' | null}. R/S/T = L1/L2/L3; A/B/C yalnız faz sütununda */
export function parsePhase(text, { column = false } = {}) {
  const s = String(text ?? '').trim(), F = fold(s).replace(/\s+/g, ' ');
  if (/(?:^|[^A-Z0-9])(?:3\s*F(?:AZ(?:LI)?)?|3\s*PH?(?:ASE)?|3\s*~|TRIFAZE|THREE[- ]PHASE|L1\s*[-/,+ ]?\s*L2\s*[-/,+ ]?\s*L3|R\s*[-/,+ ]?\s*S\s*[-/,+ ]?\s*T)(?![A-Z0-9])/.test(F) || (column && /^(?:3|ABC|A[-/, ]B[-/, ]C)$/.test(F))) return val({ n: 3, ph: null }, s);
  const m = column ? /^(?:FAZ\s*)?(L[123]|[RST]|[ABC])(?:\s*[-/+]?\s*N)?$/.exec(F) : /(?:^|[^A-Z0-9])(L[123])(?![A-Z0-9]|\s*=)/.exec(F) || /^([RST])$/.exec(F);
  if (m) return val({ n: 1, ph: PH[m[1]] }, s);
  if (/(?:^|[^A-Z0-9])(?:1\s*F(?:AZ(?:LI)?)?|1\s*PH(?:ASE)?|1\s*~|MONOFAZE|SINGLE[- ]PHASE)(?![A-Z0-9])/.test(F) || (column && F === '1')) return val({ n: 1, ph: null }, s);
  return column ? bad(s) : null;
}

// ------------------------------------------------------------------ kablo

const CODE_SRC = '(?:NA(?:Y|2X)[A-Z0-9]*|NY[A-Z]*|N2X[A-Z0-9]*|NHX[A-Z0-9]*|NVV|H0[1357][A-Z0-9]*(?:-[A-Z][A-Z0-9]*)?|Y(?:VV|XV|AVV|AXV|E3SV|XC\\dV|VMV|VSV|VCV|XZ|VZ)[A-Z0-9]*|TTR|FG\\d+[A-Z0-9]*|LI[YH][A-Z]*|[EU]1VV|XLPE|PVC|HFFR|LSOH)(?:-(?:J|O|U|R|K)(?![A-Z0-9]))?';
const CODE = new RegExp(`(?<![A-Z0-9])${CODE_SRC}(?![A-Z0-9])`, 'g');
const GENERIC = new Set(['XLPE', 'PVC', 'HFFR', 'LSOH']);
export const SECTIONS = new Set([0.5, 0.75, 1, 1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240, 300, 400, 500, 630]);
/**
 * Kablo: {n (paralel), cores, S, red (azaltılmış damarlar), codes (tip kodları)} ya da {raw} (kesiti yazmayan ad: bara kanalı).
 * column: kablo sütunu (kesitsiz ad da değerdir)
 */
export function parseCable(text, { column = false } = {}) {
  const s = String(text ?? '').trim(), F = fold(s);
  if (!s || /^-+$/.test(s)) return column ? bad(s) : null;
  if (cut(s)) return bad(s);
  const p = parseCableText(s.replace(/(\d)\s*(?:CORES?|C)\s*(?=[x×X]\s*\d)/i, (m, d) => d + ' '.repeat(m.length - 1))); // "3C x 2.5mm²"
  const tail = p ? F.slice(p.at[1]) : '';
  if (!p || /^\s*A(?![A-Z])/.test(tail) || /^\s*(?:K?W|CM|HZ)(?![A-Z])/.test(tail)) return column ? (/\p{L}{2}/u.test(s) ? val({ raw: F.replace(/\s+/g, '') }, s, PROBABLE) : bad(s)) : null;
  const codes = [...F.matchAll(CODE)].map((m) => m[0].replace(/-[JOURK]$/, '')).filter((c) => !GENERIC.has(c));
  // aynı kesitli ek damar ana gruba katılır: 2x2,5+2,5 = 3x2,5
  const red = p.extras.filter((x) => x !== p.S), cores = p.cores + p.extras.length - red.length;
  const pe = !p.extras.length && /^\s*(?:MM2)?\s*\+\s*(?:TT|T|PE|E|G|SL)(?![A-Z0-9])/.test(tail) ? 1 : 0; // "2x2,5+TT": aynı kesitli koruma iletkeni ayrı söyleniyor
  const set = p.cores === 1 && /(?:^|[^\d.,])([2-5])\s*\(\s*$/.exec(F.slice(0, p.at[0])); // "3(1x2,5)": üç tek damar
  const std = SECTIONS.has(p.S) && (p.cores <= 5 || p.S <= 4 || p.single);
  if (!std && !codes.length && !column) return null; // "60x60" armatür ölçüsüdür
  return val({ n: p.n, cores: set ? +set[1] : cores + pe, S: p.S, red, codes, mat: materialOf(s), at: p.at }, s, std ? CERTAIN : PROBABLE);
}
/** Kesit sütunundaki "2,5" / "2,5 mm²" → damar sayısı bilinmeyen kablo */
export function parseSection(text) {
  const c = parseCable(text);
  if (c?.v?.S) return c;
  const m = new RegExp(`^\\s*(${NUM})(?:\\s*/\\s*(${NUM}))?\\s*(?:MM2?)?\\s*$`).exec(fold(text)), n = m && parseNum(m[1]), pe = m?.[2] && parseNum(m[2]); // "2.5/1.5": faz / koruma iletkeni
  if (pe && !(SECTIONS.has(pe.v) && pe.v <= n?.v)) return bad(text);
  return n && SECTIONS.has(n.v) ? val({ n: null, cores: null, S: n.v, red: [], codes: [], mat: null }, text) : bad(text);
}

// ------------------------------------------------------------------ pano adı, devre numarası

/** Pano adının parçası olmayan görev sözcükleri: "AP-1 AYDINLATMA PANOSU" = "AP-1". "A BLOK DP-1", "KAT 2 DP-1" bütün kalır */
export const ROLE = new Set('AYDINLATMA KUVVET DAGITIM ANA TALI PANO PANOSU PANEL PANELBOARD BOARD ELEKTRIK MEKANIK PRIZ GUC DISTRIBUTION MAIN SUB LIGHTING POWER VERTEILER UNTERVERTEILUNG UNTERVERTEILER HAUPTVERTEILER HAUPTVERTEILUNG STROMKREISVERTEILER TABLEAU DIVISIONNAIRE GENERAL ELECTRIQUE QUADRO ELETTRICO CUADRO ELECTRICO ROZDZIELNICA TABLICA ЩИТ LA LE DE DU OF THE FOR'.split(' '));
/** Kod + görev sözcükleri → kod; başka sözcük varsa null */
export function pureCode(n) {
  const c = boardCode(n);
  return c && c.rest && fold(c.rest).split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((w) => ROLE.has(w)) ? c.code : null;
}
const NAME_TAIL = /[\s-]*(?:PANOSU|PANO|PANEL|PNL)$/;
/** Pano adının karşılaştırma anahtarı: DP-1 = DP1 = dp 01; TP-1.2 ≠ TP-12 */
export function boardKey(name) {
  let F = fold(pureCode(name) || name).trim();
  const cutF = F.replace(NAME_TAIL, '');
  if (/[A-Z0-9]/.test(cutF)) F = cutF;
  return F.replace(/(\d)[\s\-_.]+(?=\d)/g, '$1~').replace(/[\s\-_.:"'()]+/g, '').replace(/(^|\D)0+(?=\d)/g, '$1').replace(/~0+(?=\d)/g, '~');
}
/** Pano koduna benziyor mu: "DP-1", "TP2", "ADP", "K-3.1" */
const NOT_BOARD = /^(?:[KMCD]?M[23]|[BCDKZ]\s?(?:2|4|6|10|13|16|20|25|32|40|50|63|80|100|125)A?|L[123])$/; // "C16" pano değil şalter, "L1" fazdır
export const looksLikeBoard = (s) => !NOT_BOARD.test(fold(s).trim()) && /^(?=.{2,16}$)(?:[A-Z]{1,6}(?:[-_. ]?[A-Z]{1,4})?[-_. ]?\d{1,3}(?:[-_.]\d{1,3})?[A-Z]?|ADP|AP|DP|TP|ADB|MDB|SDB|DB|LP|MCC|UPS)$/.test(fold(s).trim());
const CODE_IN = /(?<![A-Z0-9])(?:[A-Z]{1,6}(?:[-_.][A-Z]{1,4})?[-_.]?\d{1,3}(?:[-_.]\d{1,3})?[A-Z]?|ADP|AP|DP|TP|ADB|MDB|SDB|LP|MCC|UPS)(?![A-Z0-9])/g;
/** Yazının içindeki tek pano kodu: "AP-1 AYDINLATMA" → {code: 'AP-1', rest: 'AYDINLATMA'}; yoksa ya da birden çoksa null */
export function boardCode(text) {
  const s = String(text ?? ''), m = [...fold(s).matchAll(CODE_IN)].filter((x) => looksLikeBoard(x[0]));
  if (m.length !== 1) return null;
  const i = m[0].index, j = i + m[0][0].length;
  return { code: s.slice(i, j), rest: `${s.slice(0, i)} ${s.slice(j)}`.replace(/\s+/g, ' ').trim() };
}
/**
 * Devre numarası anahtarı: "01" = "1" = "No:1", "-F1" = "F1", "1L1", "2F3"; null: numara değil.
 * column: numara sütunu hücresi; "1.2", "1/L2", "Q1.3" gibi bölümlü numaralar da okunur
 */
export function circuitNo(s, { column = false } = {}) {
  const F = fold(s).trim(), m = /^(?:[-=+](?=[A-Z]))?(?:NO|NR|DEVRE|LINYE|CCT|CKT)?\s*[:.]?\s*([A-Z]{0,3})\s*[-.]?\s*(\d{1,3})\s*([A-Z]?)\s*[.)]?$/.exec(F);
  if (m) return `${m[1]}${+m[2]}${m[3]}`;
  const q = /^[-=+]?(\d{1,2})\s*([-./]?)\s*([A-Z]{1,2})\s*[-.]?\s*(\d{1,2})$/.exec(F);
  if (q && !/[XPGM]/.test(q[3]) && (column || !q[2])) return `${+q[1]}${q[3]}${+q[4]}`;
  if (!column) return null;
  const c = /^[-=+]?([A-Z]{0,3})\s*-?\s*(\d{1,2})\s*[-./]\s*(\d{1,2})$/.exec(F);
  return c ? `${c[1]}${+c[2]}.${+c[3]}` : null;
}
/** "DP-1/3" → {board, no}; "→TP-1" → {feed}. Ölçek ("1/50"), tarih ve kesir değildir */
export function circuitRef(s) {
  const f = /^\s*(?:→|->)\s*(.{1,30}?)\s*$/.exec(String(s ?? ''));
  if (f) return { feed: f[1] };
  const m = /^\s*([^/:]{1,24}?)\s*[/:]\s*([^\s/:]{1,6})(?=\s|$)/.exec(String(s ?? ''));
  if (!m || !/\p{L}/u.test(m[1]) || /^\d+\s*X\s*\d+$/.test(fold(m[1]))) return null; // "3x40/25 A" anma akımıdır
  const no = circuitNo(m[2]);
  return no ? { board: m[1].trim(), no, rest: String(s).slice(m[0].length).trim() } : null;
}

// ------------------------------------------------------------------ adet

const WEAK = /(?:^|[^A-Z])(?:DATA|TV|TEL|TELEFON|RJ45|TELEPHONE|USB|HDMI|NETWORK)(?![A-Z])/;
let labelLang = '', labels = null;
/** Programın kendi sembol adları (çizimin çıktı dilinde): "lineer / floresan" → aydinlatma */
function ownKind(text) {
  if (labelLang !== getOutLang() || !labels) { labelLang = getOutLang(); labels = new Map(SYMBOLS.filter((x) => x.label).flatMap((x) => [[fold(x.label), x.cat], [fold(tOut(x.label)), x.cat]])); }
  return labels.get(fold(text).trim()) || null;
}
/** Açıklamadaki adetler: "5 topraklı priz, 3 spot" → {priz: {v, text, conf}, aydinlatma: …}. "3 faz priz", "1. kat prizleri" adet değildir */
export function parseCounts(desc) {
  const out = {};
  const s = String(desc ?? '');
  let alien = false; // sayılmış ama türü tanınmayan alet: "2 spot, 3 X" yazısında armatür sayısı 2 mi 5 mi belli değil
  if (!/\d/.test(s) || cut(s)) return out;
  for (const part of s.split(/[,;+&]|\s(?:VE|ve|and)\s/)) {
    const F = fold(part), m = /^(.*?)(^|\s|\()(\d{1,3})\s*(ADET|AD\.?|PCS\.?|X|\*)?\s*(?=[A-Z(]|[^\x00-\x7f])(.*)$/.exec(F);
    if (!m || /^(?:FAZ|F(?![A-Z])|PHASE|KW|W(?![A-Z])|A(?![A-Z])|MM|M(?![A-Z])|'|L[IUÜ](?![A-Z])|KAT|NOLU|NO)/.test(m[5])) continue;
    if (/\d\s*X\s*\d/.test(F)) continue; // 60x60
    const weak = WEAK.test(F), kind = weak ? null : ownKind(part.slice(part.length - m[5].length)) || kindFromText(part.slice(part.length - m[5].length));
    if (kind !== 'priz' && kind !== 'aydinlatma') { if (!weak && !kind) alien = true; continue; }
    const plural = /(?:LERI|LARI|LER|LAR)\s*\)?\s*$/.test(m[5]); // "Daire 3 prizleri": 3 daire numarasıdır
    if (plural && !m[4]) continue;
    const c = m[1].trim() && !m[4] && m[2] !== '(' ? PROBABLE : CERTAIN, had = out[kind];
    out[kind] = had ? { ...had, v: had.v + +m[3], conf: weaker(had.conf, c) } : { v: +m[3], text: s.trim(), conf: c };
  }
  if (alien) for (const k of Object.keys(out)) out[k] = { ...out[k], v: null, conf: UNREADABLE };
  return out;
}

// ------------------------------------------------------------------ yazıyı parçalama (şema ve plan)

const dissectCache = new Map();
/** Bir yazıdaki bütün değerler: {cable, rcd, P, L, breaker, phase, rest, dev (kaç cihaz değeri)} */
export function dissect(text) {
  const s = String(text ?? '');
  let r = dissectCache.get(s);
  if (r) return r;
  r = { rest: '', dev: 0 };
  let F = fold(s);
  if (/\d/.test(F)) {
    const blank = (re) => { F = F.replace(re, (m) => ' '.repeat(m.length)); };
    const cable = parseCable(s);
    if (cable?.v) {
      r.cable = cable;
      const [a, b] = cable.v.at;
      const left = F.slice(0, a).replace(/(?:(?:^|(?<=[^A-Z0-9]))\d+\s*(?:[X*]\s*|(?=\()))?\(?\s*$/, (m) => ' '.repeat(m.length)), right = F.slice(b).replace(/^[\s)]*(?:MM2?)?(?:\s*\(\s*\d+\s*PARAL[^)]*\))?/, (m) => ' '.repeat(m.length));
      F = left + ' '.repeat(b - a) + right;
      blank(CODE); blank(/0[.,]6\s*\/\s*1\s*KV/);
    }
    const take = (k, fn, re) => { const v = fn(F); if (v?.v != null || v?.conf === UNREADABLE) { r[k] = { ...v, text: s.trim() }; if (re) blank(re); } };
    take('L', parseLength, LEN);
    blank(new RegExp(`(?:%\\s*E|DU|E%)\\s*=\\s*%?${NUM}(?:\\s*\\(?L[123](?![A-Z0-9]))?`)); // "%e=1,2 L3": düşümü en büyük faz, devrenin fazı değil
    take('P', parsePower, POWER);
    take('rcd', parseRcd);
    take('breaker', parseBreaker);
    if (r.breaker && r.rcd?.v?.idn > 0 && !r.breaker.v?.curve && !r.breaker.v?.mccb) { r.rcdDevice = r.breaker; delete r.breaker; } // "4x40A 30mA": KAK'ın kendi akımı
    // yazının kalanı cihaz sözcüğü değilse ("B12 ODASI") koruma sayılmaz
    if (r.breaker) {
      const left = F.replace(new RegExp(NUM, 'g'), ' ').replace(/(?:^|[^A-Z])(?:[BCDKZLG]|A|X|N|P|KA|MA|MCB|MCCB|ACB|TMS|KTS|W?-?OTOMAT(?:IK)?|SIGORTA|SIG|ANA|SALTER|KAK|RCD|RCCB|RCBO|KACAK|AKIM|ROLESI|TIPI?|TYPE|CURVE|EGRI|MAIN|SWITCH|BREAKER|KESICI|IN|L[123]|HZ|V|ANAHTARLI|AC|F|GIRIS|INCOMER|CB|KOMPAKT|TERMIK|MANYETIK)(?![A-Z])/g, ' ').replace(/(?:^|[^A-Z])(?:[BCDKZLG]|A|X|N|P|TIPI?|SALTER|SWITCH|OTOMAT(?:IK)?|SIGORTA)(?![A-Z])/g, ' ').replace(/[^A-Z]/g, '');
      if (left.length > 3 && !r.breaker.v?.mccb && !(r.breaker.v?.curve && (r.cable || r.P))) { r.breakerText = r.breaker; delete r.breaker; }
    }
    take('phase', parsePhase);
    for (const k of ['cable', 'rcd', 'P', 'breaker']) if (r[k]) r.dev++;
  } else { const p = parsePhase(s); if (p) r.phase = p; }
  r.rest = r.dev || r.L || r.phase ? '' : s.trim();
  if (dissectCache.size > 60000) dissectCache.clear();
  dissectCache.set(s, r);
  return r;
}
