// IFC içe aktarma (Dalga 3, ifcin): STEP fiziksel dosya (ISO 10303-21) okuyucu. Saf mantık (DOM yok); işçide çalışır.
// Belge: docs/features/ifcin.md
//
// Yaklaşım: dosya tek geçişte DİZİNLENİR (her örnek için kimlik, tür ve bağımsız değişken metninin başlangıç / bitiş
// konumu); bağımsız değişkenler yalnız erişildiğinde çözümlenir ve önbelleğe alınır. 50 MB'lık bir dosyada milyonlarca
// örneğin tümünü nesneye çevirmek yerine geometri ve ilişki için gereken alt küme çözümlenir.
//
// Değer gösterimi (ISO 10303-21 §6.4 / §12.2 değer sözdizimi, yeniden yazıldı):
//   tamsayı / gerçek → number; dizgi → string (\X\, \X2\…\X0\, \X4\…\X0\, \S\, '' kaçışları çözülür);
//   #n → {ref: n}; .ENUM. → {enum: 'ENUM'} (.T. / .F. / .U. dahil); $ → null; * → {derived: true};
//   liste → Array; türlenmiş değer IFCLABEL('x') → {type: 'IFCLABEL', value}; ikili "0A3" → {binary: '0A3'}.
import { N_ } from '../i18n.js';

const isDigit = (c) => c >= 48 && c <= 57;
const isUpper = (c) => (c >= 65 && c <= 90) || c === 95 || isDigit(c) || (c >= 97 && c <= 122);
const isWs = (c) => c === 32 || c === 10 || c === 13 || c === 9;
/** Bozuk satırdan kurtulma: sonraki ';' ya da satır başındaki '#' (hangisi önce gelirse) */
function recover(text, pos) {
  if (text.charCodeAt(pos) === 35) return pos; // sonraki örnek zaten başlıyor
  // Ü7 fuzz: iki ayrı indexOf (';' ve '\n#') bozuk her satırda dosyanın sonuna dek tarıyordu (karesel); tek ileri tarama
  for (let i = pos; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 59) return i + 1;
    if (c === 10 && text.charCodeAt(i + 1) === 35) return i + 1;
  }
  return text.length;
}

/** Bayt dizisini metne çevirir: geçerli UTF-8 ise UTF-8, değilse Latin-1 (IFC standart olarak 7 bit ASCII'dir) */
export function decodeBytes(buf) {
  if (typeof buf === 'string') return buf;
  const u8 = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); } catch { return new TextDecoder('latin1').decode(u8); }
}

/** STEP dizgi kaçışlarını çözer (içerik, tırnaklar olmadan; '' zaten tek tırnağa çevrilmiş olmalı değil — burada çevrilir) */
export function decodeStepString(s) {
  if (s.indexOf('\\') < 0 && s.indexOf("''") < 0) return s;
  let out = '';
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "'" && s[i + 1] === "'") { out += "'"; i += 2; continue; }
    if (c !== '\\') { out += c; i++; continue; }
    const d = s[i + 1];
    if (d === '\\') { out += '\\'; i += 2; continue; }
    if (d === 'S' && s[i + 2] === '\\') { out += String.fromCharCode(s.charCodeAt(i + 3) + 128); i += 4; continue; }
    if (d === 'P' && s[i + 3] === '\\') { i += 4; continue; } // kod sayfası seçimi (ISO 8859 bölümü); yok sayılır
    if (d === 'X' && s[i + 2] === '\\') { out += String.fromCharCode(parseInt(s.substr(i + 3, 2), 16) || 32); i += 5; continue; }
    if (d === 'X' && (s[i + 2] === '2' || s[i + 2] === '4') && s[i + 3] === '\\') {
      const w = s[i + 2] === '2' ? 4 : 8;
      const end = s.indexOf('\\X0\\', i + 4);
      const hex = s.slice(i + 4, end < 0 ? s.length : end);
      for (let k = 0; k + w <= hex.length; k += w) { const cp = parseInt(hex.substr(k, w), 16); if (Number.isFinite(cp)) out += cp >= 0 && cp <= 0x10FFFF ? String.fromCodePoint(cp) : '\uFFFD'; } // Ü7 fuzz: > U+10FFFF RangeError atıyordu (örneğin tüm bağımsız değişkenleri düşüyordu)
      i = end < 0 ? s.length : end + 4;
      continue;
    }
    out += c; i++;
  }
  return out;
}

/**
 * Dosyayı dizinler. Dönüş: STEP modeli
 *   { schema: 'IFC2X3'|'IFC4'|…, header: {name, description, schemas[]}, count, get(id) → {id, type, args}|null,
 *     typeOf(id), byType(TYPE) → id[], types() → Map(tür → sayı), text }
 * @param {string|ArrayBuffer|Uint8Array} input
 * @param {{onProgress?: (frac:number) => void}} o
 */
export function parseStep(input, o = {}) {
  const it = parseStepSteps(input, o);
  for (;;) { const r = it.next(); if (r.done) return r.value; }
}

/** Adım adım dizinleme (zaman dilimli sürücüler için): yield {phase:'parse', frac}, dönüş parseStep ile aynı */
export function* parseStepSteps(input, { chunk = 1e6 } = {}) {
  const text = decodeBytes(input);
  const N = text.length;
  if (!/ISO-10303-21/.test(text.slice(0, 2048))) throw new Error(N_('IFC/STEP dosyası değil (ISO-10303-21 başlığı yok)'));
  const header = parseHeader(text);
  let cap = 1024, n = 0, damaged = 0;
  let ids = new Int32Array(cap), tix = new Uint32Array(cap), // Ü7 fuzz: Uint16 → 65536'dan çok tür adında tür kimliği taşıyordu (yanlış tür)
     st = new Int32Array(cap), en = new Int32Array(cap);
  const typeNames = [], typeIndex = new Map();
  const grow = () => {
    cap *= 2;
    const a = new Int32Array(cap); a.set(ids); ids = a;
    const b = new Uint32Array(cap); b.set(tix); tix = b;
    const c = new Int32Array(cap); c.set(st); st = c;
    const d = new Int32Array(cap); d.set(en); en = d;
  };
  let pos = 0;
  let nextYield = chunk;
  // DATA bölümleri (2. basımda birden çok olabilir)
  for (;;) {
    const ds = findKeyword(text, 'DATA', pos);
    if (ds < 0) break;
    pos = ds;
    while (pos < N) {
      // boşluk ve yorum atla
      let c = text.charCodeAt(pos);
      while (pos < N && (isWs(c) || (c === 47 && text.charCodeAt(pos + 1) === 42))) {
        if (c === 47) { const e = text.indexOf('*/', pos + 2); pos = e < 0 ? N : e + 2; } else pos++;
        c = text.charCodeAt(pos);
      }
      if (pos >= N) break;
      if (c !== 35) { // '#' değil → ENDSEC ya da bozuk satır
        if (text.startsWith('ENDSEC', pos)) { pos += 6; break; }
        damaged++; pos = recover(text, pos + 1); continue;
      }
      pos++;
      let id = 0;
      while (isDigit(c = text.charCodeAt(pos))) { id = id * 10 + (c - 48); pos++; }
      while (isWs(text.charCodeAt(pos))) pos++;
      if (text.charCodeAt(pos) !== 61) { damaged++; pos = recover(text, pos); continue; } // '='
      pos++;
      while (isWs(text.charCodeAt(pos))) pos++;
      let tname;
      if (text.charCodeAt(pos) === 40) tname = '(COMPLEX)'; // karmaşık örnek: #n=(A() B());
      else {
        const t0 = pos;
        while (isUpper(text.charCodeAt(pos))) pos++;
        tname = text.slice(t0, pos).toUpperCase();
        while (isWs(text.charCodeAt(pos))) pos++;
      }
      if (text.charCodeAt(pos) !== 40) { damaged++; pos = recover(text, pos); continue; }
      const a0 = pos + 1;
      const a1 = matchParen(text, pos);
      if (a1 < 0) { damaged++; break; }
      pos = a1 + 1;
      // Noktalı virgül eksikse sonraki sağlam kayıt da yutulmasın.
      const separator = { text, p: pos, end: N };
      skip(separator);
      pos = separator.p;
      if (text.charCodeAt(pos) === 59) pos++;
      else damaged++;
      let ti = typeIndex.get(tname);
      if (ti === undefined) { ti = typeNames.length; typeNames.push(tname); typeIndex.set(tname, ti); }
      if (n >= cap) grow();
      ids[n] = id; tix[n] = ti; st[n] = a0; en[n] = a1; n++;
      if (pos >= nextYield) { nextYield = pos + chunk; yield { phase: 'parse', frac: pos / N }; }
    }
  }
  // kimlik → sıra
  const index = new Map();
  for (let i = 0; i < n; i++) {
    if (index.has(ids[i]) || ids[i] <= 0) damaged++;
    index.set(ids[i], i);
  }
  const cache = new Map();
  let byTypeMap = null;
  const buildByType = () => {
    byTypeMap = new Map();
    for (let i = 0; i < n; i++) { const t = typeNames[tix[i]]; let a = byTypeMap.get(t); if (!a) byTypeMap.set(t, (a = [])); a.push(ids[i]); }
  };
  const model = {
    text, header, schema: (header.schemas[0] || '').toUpperCase(), count: n, damaged,
    has: (id) => index.has(id),
    typeOf(id) { const i = index.get(id); return i === undefined ? null : typeNames[tix[i]]; },
    get(id) {
      if (id && typeof id === 'object') id = id.ref;
      let r = cache.get(id);
      if (r) return r;
      const i = index.get(id);
      if (i === undefined) return null;
      const t = typeNames[tix[i]];
      let args;
      const status = {};
      try { args = parseArgs(text, st[i], en[i], status); } catch { args = []; status.bad = true; }
      if (status.bad && t !== '(COMPLEX)') model.damaged++;
      r = { id, type: t, args };
      cache.set(id, r);
      return r;
    },
    /** Önbelleği boşaltır (büyük dosyada geometri sonrası bellek) */
    clearCache() { cache.clear(); },
    byType(t) { if (!byTypeMap) buildByType(); return byTypeMap.get(String(t).toUpperCase()) || []; },
    types() { if (!byTypeMap) buildByType(); return new Map([...byTypeMap].map(([k, v]) => [k, v.length])); },
    /** Kimlik listesi (sıralı) */
    ids() { return ids.subarray(0, n); },
  };
  yield { phase: 'parse', frac: 1 };
  return model;
}

function findKeyword(text, kw, from) {
  // satır başında (boşluktan sonra) "DATA" ve ardından ';' ya da '(' (2. basım: DATA('ad', (şema));)
  let p = from, open = 0; // open: eşleşmeyen '(' sayısı (Ü7: 'DATA(' yinelenen bozuk dosyada karesel tarama sınırı)
  for (;;) {
    p = text.indexOf(kw, p);
    if (p < 0) return -1;
    const prev = p > 0 ? text.charCodeAt(p - 1) : 10;
    let q = p + kw.length;
    while (isWs(text.charCodeAt(q))) q++;
    const nc = text.charCodeAt(q);
    if ((isWs(prev) || prev === 59) && (nc === 59 || nc === 40)) {
      if (nc === 40) { const e = matchParen(text, q); if (e < 0 && ++open > 32) return -1; q = e < 0 ? q : e + 1; while (isWs(text.charCodeAt(q))) q++; }
      return text.charCodeAt(q) === 59 ? q + 1 : q;
    }
    p += kw.length;
  }
}

/** '(' konumundan eşleşen ')' konumu (dizgi ve yorum farkında); bulunamazsa −1 */
function matchParen(text, p) {
  const N = text.length;
  let depth = 0;
  for (let i = p; i < N; i++) {
    const c = text.charCodeAt(i);
    if (c === 39) { // dizgi
      for (i++; i < N; i++) { if (text.charCodeAt(i) === 39) { if (text.charCodeAt(i + 1) === 39) i++; else break; } }
      continue;
    }
    if (c === 34) { const e = text.indexOf('"', i + 1); if (e < 0) return -1; i = e; continue; } // ikili
    if (c === 47 && text.charCodeAt(i + 1) === 42) { const e = text.indexOf('*/', i + 2); if (e < 0) return -1; i = e + 1; continue; }
    if (c === 40) depth++;
    else if (c === 41) { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/** Bağımsız değişken listesi metnini (parantezler hariç) çözümler */
export function parseArgs(text, a, b, status = null) {
  const st = { text, p: a, end: b };
  const out = [];
  skip(st);
  if (st.p >= b) return out;
  for (;;) {
    out.push(parseValue(st));
    skip(st);
    if (st.p >= b) break;
    if (text.charCodeAt(st.p) === 44) { st.p++; skip(st); continue; }
    break;
  }
  if (status && (st.bad || st.p < b)) status.bad = true;
  return out;
}

function skip(st) {
  const { text } = st;
  for (;;) {
    const c = text.charCodeAt(st.p);
    if (isWs(c)) { st.p++; continue; }
    if (c === 47 && text.charCodeAt(st.p + 1) === 42) { const e = text.indexOf('*/', st.p + 2); st.p = e < 0 ? st.end : e + 2; continue; }
    return;
  }
}

function parseValue(st) {
  const { text } = st;
  const c = text.charCodeAt(st.p);
  if (c === 35) { // #ref
    let p = st.p + 1, v = 0, d;
    while (isDigit(d = text.charCodeAt(p))) { v = v * 10 + (d - 48); p++; }
    st.p = p;
    if (v <= 0 || !Number.isSafeInteger(v)) st.bad = true;
    return { ref: v };
  }
  if (c === 39) { // 'dizgi'
    let p = st.p + 1;
    const s0 = p;
    for (;;) {
      const e = text.indexOf("'", p);
      if (e < 0 || e >= st.end) { p = st.end; break; }
      if (text.charCodeAt(e + 1) === 39) { p = e + 2; continue; }
      p = e; break;
    }
    const raw = text.slice(s0, p);
    st.p = Math.min(st.end, p + 1);
    return decodeStepString(raw);
  }
  if (c === 40) { // liste
    st.p++;
    const arr = [];
    skip(st);
    if (text.charCodeAt(st.p) === 41) { st.p++; return arr; }
    for (;;) {
      arr.push(parseValue(st));
      skip(st);
      const d = text.charCodeAt(st.p);
      if (d === 44) { st.p++; skip(st); continue; }
      if (d === 41) { st.p++; break; }
      if (st.p >= st.end) break;
      st.bad = true; st.p++; // bozuk ayraç: atla
    }
    return arr;
  }
  if (c === 36) { st.p++; return null; } // $
  if (c === 42) { st.p++; return { derived: true }; } // *
  if (c === 46) { // .ENUM.
    const e = text.indexOf('.', st.p + 1);
    const v = text.slice(st.p + 1, e < 0 ? st.end : e);
    st.p = e < 0 ? st.end : e + 1;
    return { enum: v.toUpperCase() };
  }
  if (c === 34) { // "ikili"
    const e = text.indexOf('"', st.p + 1);
    const v = text.slice(st.p + 1, e < 0 ? st.end : e);
    st.p = e < 0 ? st.end : e + 1;
    return { binary: v };
  }
  if (isDigit(c) || c === 45 || c === 43 || c === 46) { // sayı
    let p = st.p + 1, d;
    while ((d = text.charCodeAt(p)) && (isDigit(d) || d === 46 || d === 69 || d === 101 || d === 45 || d === 43)) p++;
    const v = +text.slice(st.p, p);
    st.p = p;
    if (!Number.isFinite(v)) st.bad = true;
    return Number.isFinite(v) ? v : 0;
  }
  if (isUpper(c)) { // türlenmiş değer: IFCLABEL('x')
    let p = st.p;
    while (isUpper(text.charCodeAt(p))) p++;
    const type = text.slice(st.p, p).toUpperCase();
    st.p = p;
    skip(st);
    if (text.charCodeAt(st.p) === 40) {
      st.p++;
      skip(st);
      const inner = text.charCodeAt(st.p) === 41 ? null : parseValue(st);
      skip(st);
      if (text.charCodeAt(st.p) === 41) st.p++;
      return { type, value: inner };
    }
    return { enum: type };
  }
  st.p++;
  return null;
}

function parseHeader(text) {
  const hs = text.indexOf('HEADER');
  const he = text.indexOf('ENDSEC', hs < 0 ? 0 : hs);
  const H = hs >= 0 && he > hs ? text.slice(hs, he) : '';
  const field = (name) => {
    const p = H.indexOf(name);
    if (p < 0) return [];
    const q = H.indexOf('(', p);
    const e = matchParen(H, q);
    if (q < 0 || e < 0) return [];
    try { return parseArgs(H, q + 1, e); } catch { return []; }
  };
  const fs = field('FILE_SCHEMA');
  const fn = field('FILE_NAME');
  const fd = field('FILE_DESCRIPTION');
  const schemas = Array.isArray(fs[0]) ? fs[0].filter((s) => typeof s === 'string') : [];
  return { schemas, name: typeof fn[0] === 'string' ? fn[0] : '', timeStamp: typeof fn[1] === 'string' ? fn[1] : '', description: Array.isArray(fd[0]) ? fd[0].filter((s) => typeof s === 'string') : [], app: typeof fn[5] === 'string' ? fn[5] : '' };
}

// ------------------------------------------------------------------ değer yardımcıları

export const isRef = (v) => !!v && typeof v === 'object' && typeof v.ref === 'number';
/** Türlenmiş değerin (ya da düz sayının) sayısı */
export function num(v, def = null) {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'value' in v) return num(v.value, def);
  return def;
}
/** Dizgi değeri (türlenmiş değer dahil) */
export function str(v, def = '') {
  if (typeof v === 'string') return v;
  if (v && typeof v === 'object' && 'value' in v) return str(v.value, def);
  return def;
}
export const enumOf = (v) => (v && typeof v === 'object' && typeof v.enum === 'string' ? v.enum : null);
