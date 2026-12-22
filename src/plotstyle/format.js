// Ü4.4 Çizim stili tablosu (plot style table) dosya biçimi: AutoCAD .ctb (renge bağlı) ve .stb (adlandırılmış).
// SAF MANTIK (DOM yok). Belge: docs/features/plotstyles.md
//
// Kapsayıcı (PIA, kamuya açık biçim notlarından; gerçek AutoCAD dosyasıyla sınanmadı):
//   48 bayt ASCII başlık  "PIAFILEVERSION_2.0,CTBVER1,compress\r\npmzlibcodec"  (STB için STBVER1)
//   3 × uint32 LE        adler32(sıkıştırılmış gövde), açılmış uzunluk, sıkıştırılmış uzunluk
//   zlib akışı           metin gövdesi (Windows kod sayfası; burada cp1254), sonunda bir NUL baytı
// Metin gövdesi satır tabanlıdır:  anahtar=değer  |  anahtar{  …  }   — dizgi değerleri " ile başlar ve satır sonuna dek sürer
// (kapanış tırnağı yoktur). Sayılar ondalık noktalıdır, mantıksal değerler TRUE / FALSE.
//
// Dışa açık API:
//   parsePlotStyleText(text) → ağaç (iç içe nesne; bloklar nesne, değerler string|number|boolean)
//   serializePlotStyleText(tree) → metin (ağacın anahtar sırası korunur)
//   tableFromTree(tree, kind?) / treeFromTable(table)   ↔ model (src/plotstyle/model.js biçimi)
//   unwrapPia(bytes) → {kind:'ctb'|'stb'|null, body:Uint8Array (zlib), checksum, rawLength, zLength}
//   wrapPia(kind, zbody, rawLength) → Uint8Array
//   readPlotStyleFile(bytes, {name?, inflate?}) → Promise<table>   (inflate verilmezse DecompressionStream('deflate'))
//   writePlotStyleFile(table, {deflate?}) → Promise<Uint8Array>   (deflate verilmezse CompressionStream('deflate'))
//   readPlotStyleFileSync / writePlotStyleFileSync: inflate/deflate eşzamanlı işlev olarak verilir (Node zlib, testler)
import { makeTable, makeStyle, LINEWEIGHTS_MM, OBJ } from './model.js';

const MAGIC_PREFIX = 'PIAFILEVERSION_2.0,';
const MAGIC_SUFFIX = 'VER1,compress\r\npmzlibcodec';
export const HEADER_LEN = 60;
export const MAX_FILE = 4 * 1024 * 1024; // gerçek tablolar ≈ 5–40 KB; açılmış gövde de bu sınırla kesilir
const MAX_STYLES = 4096;

export const magicFor = (kind) => MAGIC_PREFIX + (kind === 'stb' ? 'STB' : 'CTB') + MAGIC_SUFFIX;

// ------------------------------------------------------------------ adler32
export function adler32(bytes) {
  let a = 1, b = 0;
  const n = bytes.length;
  for (let i = 0; i < n;) {
    const end = Math.min(n, i + 3800);
    for (; i < end; i++) { a += bytes[i]; b += a; }
    a %= 65521; b %= 65521;
  }
  return ((b << 16) | a) >>> 0;
}

// ------------------------------------------------------------------ metin ↔ ağaç
const latin1Decode = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, i + 8192)); return s; };
const latin1Encode = (s) => { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); u[i] = c < 256 ? c : 0x3f; } return u; };
// Gövde metni: Windows kod sayfası (Türkçe Windows'ta cp1254). Latin-1'den farkı yalnız 6 Türkçe harf (+ 0x80–0x9f bölgesi).
const TR_DEC = { 0xd0: 'Ğ', 0xdd: 'İ', 0xde: 'Ş', 0xf0: 'ğ', 0xfd: 'ı', 0xfe: 'ş' };
const TR_ENC = Object.fromEntries(Object.entries(TR_DEC).map(([k, v]) => [v, +k]));
export const cp1254Decode = (u8) => latin1Decode(u8).replace(/[\xd0\xdd\xde\xf0\xfd\xfe]/g, (c) => TR_DEC[c.charCodeAt(0)]);
export function cp1254Encode(s) {
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const ch = s[i], c = s.charCodeAt(i);
    u[i] = TR_ENC[ch] ?? (c < 256 && !(c >= 0x80 && c < 0xa0) && !TR_DEC[c] ? c : 0x3f);
  }
  return u;
}

function parseValue(raw) {
  if (raw.startsWith('"')) { let s = raw.slice(1); if (s.endsWith('"')) s = s.slice(0, -1); return { str: s }; }
  if (raw === 'TRUE') return true;
  if (raw === 'FALSE') return false;
  if (/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(raw)) return Number(raw);
  return { str: raw };
}

/**
 * Metin gövdesini ağaca çevirir. Dizgiler {str} değil düz string olarak döner; ağaçtaki anahtar sırası korunur.
 * Bozuk girdi: tanınmayan satırlar atlanır, kapanmamış bloklar dosya sonunda kapanır. Derinlik 8 ile sınırlı.
 */
export function parsePlotStyleText(text) {
  const root = {};
  const stack = [root];
  const lines = String(text ?? '').replace(/\0+$/, '').split(/\r?\n/);
  for (const line0 of lines) {
    const line = line0.replace(/^\s+/, '');
    if (!line) continue;
    const cur = stack[stack.length - 1];
    if (line === '}') { if (stack.length > 1) stack.pop(); continue; }
    const mb = /^([^={}"\s]+)\s*\{\s*$/.exec(line);
    if (mb) {
      if (stack.length >= 8) continue;
      const o = {};
      if (!isSafeKey(mb[1])) continue;
      cur[mb[1]] = o; stack.push(o); continue;
    }
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    if (!isSafeKey(key)) continue;
    const raw = line.slice(eq + 1).replace(/\s+$/, '');
    const v = parseValue(raw);
    cur[key] = v && typeof v === 'object' ? v.str : v;
  }
  return root;
}
const isSafeKey = (k) => !!k && k !== '__proto__' && k !== 'constructor' && k !== 'prototype' && k.length < 128;

const fmtNum = (v) => {
  if (!Number.isFinite(v)) return '0';
  if (Number.isInteger(v)) return String(v);
  return String(+v.toFixed(6));
};
/** Ağacı metne çevirir. Dizgi değerleri (" ile, kapanışsız) — değer içindeki satır sonu boşluğa çevrilir. */
export function serializePlotStyleText(tree, { floatKeys = FLOAT_KEYS } = {}) {
  const out = [];
  const walk = (o, ind) => {
    for (const [k, v] of Object.entries(o)) {
      if (v && typeof v === 'object') { out.push(`${ind}${k}{`); walk(v, ind + ' '); out.push(`${ind}}`); }
      else if (typeof v === 'boolean') out.push(`${ind}${k}=${v ? 'TRUE' : 'FALSE'}`);
      else if (typeof v === 'number') out.push(`${ind}${k}=${floatKeys.has(k) && Number.isInteger(v) ? v.toFixed(1) : fmtNum(v)}`);
      else out.push(`${ind}${k}="${String(v ?? '').replace(/[\r\n]+/g, ' ')}`);
    }
  };
  walk(tree, '');
  return out.join('\n') + '\n';
}
const FLOAT_KEYS = new Set(['scale_factor', 'linepattern_size']);

// ------------------------------------------------------------------ ağaç ↔ model
const num = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const int = (v, d) => (typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : d);
const str = (v, d = '') => (typeof v === 'string' ? v : v == null ? d : String(v));
const sortedEntries = (o) => Object.entries(o && typeof o === 'object' ? o : {}).filter(([k]) => /^\d+$/.test(k)).sort((a, b) => +a[0] - +b[0]);

function styleFromNode(nd) {
  return makeStyle({
    name: str(nd.name), localizedName: str(nd.localized_name, str(nd.name)), description: str(nd.description),
    color: int(nd.color, OBJ.COLOR) | 0, modeColor: nd.mode_color === undefined ? undefined : int(nd.mode_color, OBJ.COLOR) | 0,
    colorPolicy: int(nd.color_policy, 1), physicalPen: int(nd.physical_pen_number, 0), virtualPen: int(nd.virtual_pen_number, 0),
    screen: num(nd.screen, 100), patternSize: num(nd.linepattern_size, 0.5), linetype: int(nd.linetype, OBJ.LINETYPE),
    adaptive: nd.adaptive_linetype !== false, lineweight: int(nd.lineweight, OBJ.LINEWEIGHT), fill: int(nd.fill_style, OBJ.FILL),
    endStyle: int(nd.end_style, OBJ.END), joinStyle: int(nd.join_style, OBJ.JOIN),
  });
}

/**
 * Ağaçtan model. kind verilmezse aci_table_available'dan çıkarılır (TRUE → ctb).
 * CTB'de 255 stil (ACI 1..255) garanti edilir: eksikler "nesne" varsayılanıyla tamamlanır, fazlası atılır.
 */
export function tableFromTree(tree, kind = null, { name = '' } = {}) {
  const k = kind || (tree.aci_table_available === true ? 'ctb' : tree.aci_table_available === false ? 'stb' : 'ctb');
  const styles = sortedEntries(tree.plot_style).slice(0, MAX_STYLES).map(([, nd]) => styleFromNode(nd && typeof nd === 'object' ? nd : {}));
  const lws = sortedEntries(tree.custom_lineweight_table).map(([, v]) => num(v, NaN)).filter((v) => Number.isFinite(v) && v >= 0 && v < 100);
  return makeTable({
    kind: k, name, description: str(tree.description), scaleFactor: num(tree.scale_factor, 1), applyFactor: tree.apply_factor === true,
    lwUnits: int(tree.custom_lineweight_display_units, 0), lineweights: lws.length ? lws : LINEWEIGHTS_MM.slice(), styles,
  });
}

/** Modelden ağaç (AutoCAD'in yazdığı anahtar sırasıyla) */
export function treeFromTable(table) {
  const T = makeTable(table);
  const tree = { description: T.description, aci_table_available: T.kind === 'ctb', scale_factor: T.scaleFactor, apply_factor: !!T.applyFactor, custom_lineweight_display_units: T.lwUnits | 0 };
  if (T.kind === 'ctb') { const a = {}; T.styles.forEach((s, i) => { a[i] = s.name; }); tree.aci_table = a; }
  const ps = {};
  T.styles.forEach((s, i) => {
    ps[i] = {
      name: s.name, localized_name: s.localizedName || s.name, description: s.description, color: s.color | 0, mode_color: (s.modeColor ?? s.color) | 0,
      color_policy: s.colorPolicy | 0, physical_pen_number: s.physicalPen | 0, virtual_pen_number: s.virtualPen | 0, screen: Math.round(s.screen),
      linepattern_size: s.patternSize, linetype: s.linetype | 0, adaptive_linetype: !!s.adaptive, lineweight: s.lineweight | 0,
      fill_style: s.fill | 0, end_style: s.endStyle | 0, join_style: s.joinStyle | 0,
    };
  });
  tree.plot_style = ps;
  const lw = {};
  T.lineweights.forEach((v, i) => { lw[i] = v; });
  tree.custom_lineweight_table = lw;
  return tree;
}

// ------------------------------------------------------------------ PIA kapsayıcı
export function unwrapPia(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length < HEADER_LEN + 2) throw new Error('plotstyle: dosya çok kısa');
  if (u8.length > MAX_FILE) throw new Error('plotstyle: dosya çok büyük');
  const head = latin1Decode(u8.subarray(0, 48));
  if (!head.startsWith(MAGIC_PREFIX) || !head.endsWith('pmzlibcodec')) throw new Error('plotstyle: PIA başlığı yok');
  const m = /^PIAFILEVERSION_2\.0,(CTB|STB|PMP|PC3)VER1,compress\r\npmzlibcodec$/.exec(head);
  const kind = m?.[1] === 'CTB' ? 'ctb' : m?.[1] === 'STB' ? 'stb' : null;
  if (m && !kind) throw new Error('plotstyle: çizim stili tablosu değil (' + m[1] + ')');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const checksum = dv.getUint32(48, true), rawLength = dv.getUint32(52, true), zLength = dv.getUint32(56, true);
  const avail = u8.length - HEADER_LEN;
  const body = u8.subarray(HEADER_LEN, HEADER_LEN + (zLength > 0 && zLength <= avail ? zLength : avail));
  return { kind, body, checksum, rawLength, zLength, checksumOk: adler32(body) === checksum };
}

export function wrapPia(kind, zbody, rawLength) {
  const out = new Uint8Array(HEADER_LEN + zbody.length);
  out.set(latin1Encode(magicFor(kind)), 0);
  const dv = new DataView(out.buffer);
  dv.setUint32(48, adler32(zbody), true);
  dv.setUint32(52, rawLength >>> 0, true);
  dv.setUint32(56, zbody.length >>> 0, true);
  out.set(zbody, HEADER_LEN);
  return out;
}

// ------------------------------------------------------------------ zlib (akış API'si; tarayıcı, Electron, Node ≥ 18)
async function streamCodec(bytes, ctor, mode, limit = MAX_FILE) {
  const C = globalThis[ctor];
  if (typeof C !== 'function') throw new Error('plotstyle: ' + ctor + ' yok');
  const rs = new Blob([bytes]).stream().pipeThrough(new C(mode));
  const reader = rs.getReader();
  const parts = []; let len = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    len += value.length;
    if (len > limit) { try { await reader.cancel(); } catch { /* yok say */ } throw new Error('plotstyle: açılmış gövde çok büyük'); }
    parts.push(value);
  }
  const out = new Uint8Array(len); let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
export const inflateAsync = (b) => streamCodec(b, 'DecompressionStream', 'deflate');
export const deflateAsync = (b) => streamCodec(b, 'CompressionStream', 'deflate', Infinity);

const baseName = (n) => String(n || '').replace(/^.*[\\/]/, '');
function finishRead(info, raw, name) {
  if (raw.length > MAX_FILE) throw new Error('plotstyle: açılmış gövde çok büyük');
  const tree = parsePlotStyleText(cp1254Decode(raw));
  const extKind = /\.stb$/i.test(name) ? 'stb' : /\.ctb$/i.test(name) ? 'ctb' : null;
  const t = tableFromTree(tree, info.kind || extKind, { name: baseName(name) || (info.kind === 'stb' ? 'adsiz.stb' : 'adsiz.ctb') });
  t.checksumOk = info.checksumOk;
  return t;
}
function bodyBytes(table) {
  const T = makeTable(table);
  const raw = cp1254Encode(serializePlotStyleText(treeFromTable(T)) + '\0');
  return { T, raw };
}

/** .ctb/.stb baytlarını modele çevirir. Sağlama toplamı uyuşmazlığı hata değildir (table.checksumOk=false). */
export async function readPlotStyleFile(bytes, { name = '', inflate = inflateAsync } = {}) {
  const info = unwrapPia(bytes);
  return finishRead(info, await inflate(info.body), name);
}
export function readPlotStyleFileSync(bytes, { name = '', inflate }) {
  const info = unwrapPia(bytes);
  return finishRead(info, inflate(info.body), name);
}
export async function writePlotStyleFile(table, { deflate = deflateAsync } = {}) {
  const { T, raw } = bodyBytes(table);
  return wrapPia(T.kind, await deflate(raw), raw.length);
}
export function writePlotStyleFileSync(table, { deflate }) {
  const { T, raw } = bodyBytes(table);
  return wrapPia(T.kind, deflate(raw), raw.length);
}
