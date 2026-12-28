// ESRI Shapefile okuyucu (rc.9): SHP + DBF + PRJ + CPG. Saf modül.
// Kaynaklar: "ESRI Shapefile Technical Description", ESRI White Paper, Temmuz 1998 (başlık, kayıtlar, şekil türleri; dış halka
//   saat yönünde, delik ters yönde); dBASE III+ / IV tablo başlığı; LDID kod sayfası baytı (bellekten, aşağıdaki kısa liste).
// Kayıt sırası DBF satırıyla eşleşir. Bozuk kayıtta okuma durur: önceki nesneler verilir, complete false ve yeri bildirilir.
import { t } from '../i18n.js';
import { dict } from '../safeobj.js';
import { crsOf } from './crs.js';
import { crsFromPrj } from './wkt.js';
import { GEO_LIMITS, makeResult, tooBig, tooMany, recordPlace, nameOf, closeRing, checkRings, checkRange, signedArea, ringInfo, ringInside, uniqueNamer } from './common.js';

const bytesOf = (b) => (b == null ? null : b instanceof Uint8Array ? b : new Uint8Array(b));
const viewOf = (u8) => new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
const asciiOf = (b) => (b == null || typeof b === 'string' ? b : new TextDecoder().decode(b));

// ------------------------------------------------------------------ kod sayfaları

/** CP857 (MS-DOS Türkçe) 0x80-0xFF; tanımsız üç yer U+FFFD (Unicode CP857 eşlemesi; Python cp857 ile karşılaştırıldı) */
const CP857 = 'ÇüéâäàåçêëèïîıÄÅÉæÆôöòûùİÖÜø£ØŞşáíóúñÑĞğ¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ºªÊËÈ�ÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµ�×ÚÛÙìÿ¯´­±�¾¶§÷¸°¨·¹³²■ ';
/** DBF başlığının 29. baytı → kod sayfası. Yalnız burada çözülebilenler; öteki değerler "bilinmiyor" sayılır.
 *  0x57 ("sistemin ANSI sayfası") bilerek yok: yazan bilgisayara bağlıdır, Türkiye'de çoğunlukla 1254'tür. */
const LDID = { 0x03: '1252', 0x26: '866', 0x58: '1252', 0x59: '1252', 0x65: '866', 0x6B: '857', 0x88: '857', 0xC8: '1250', 0xC9: '1251', 0xCA: '1254', 0xCB: '1253', 0xCC: '1257' };
const LABEL = { 65001: 'utf-8', 88599: 'windows-1254', 28599: 'windows-1254', 88591: 'windows-1252', 28591: 'windows-1252', 866: 'ibm866' };
/** CPG metni / kod sayfası adı → { name, decode(bytes) }; tanınmazsa null */
export function codepage(text) {
  const s = String(text ?? '').trim().toLowerCase();
  if (!s) return null;
  const digits = s.replace(/\D/g, '');
  if (/^utf-?8$/.test(s)) return decoder('utf-8');
  if (digits === '857') return { name: 'CP857', decode: (b) => { let r = ''; for (const c of b) r += c < 128 ? String.fromCharCode(c) : CP857[c - 128]; return r; } };
  if (LABEL[digits]) return decoder(LABEL[digits]);
  return /^125[0-8]$/.test(digits) ? decoder(`windows-${digits}`) : null;
}
function decoder(label) { const d = new TextDecoder(label); return { name: label, decode: (b) => d.decode(b) }; }
const isAscii = (b) => { for (let i = 0; i < b.length; i++) if (b[i] > 127) return false; return true; };
const isUtf8 = (b) => { try { new TextDecoder('utf-8', { fatal: true }).decode(b); return true; } catch { return false; } };

// ------------------------------------------------------------------ DBF

/**
 * @param {Uint8Array | ArrayBuffer} input
 * @param {{cpg?: string, encoding?: string}} o encoding: kullanıcının seçtiği kod sayfası (CPG ve LDID'den önce gelir)
 * @returns {{fields: {name, type, length, decimals}[], rows: object[], deleted: boolean[], encoding, problems: {level, code, message}[], ok: boolean}}
 */
export function readDbf(input, { cpg = null, encoding = null, maxBytes = GEO_LIMITS.maxBytes, maxCells = GEO_LIMITS.maxCells } = {}) {
  const u8 = bytesOf(input), out = makeResult(), T = { fields: [], rows: [], deleted: [], encoding: null, ok: false, problems: out.res.problems };
  const fail = (code, message) => { T.fields = []; T.rows = []; T.deleted = []; out.error(code, message, 'DBF'); return T; };
  const damaged = (pos) => fail('dbf', t('dosya bozuk ya da eksik (bayt {pos})', { pos }));
  if (u8.length > maxBytes) return fail('size', tooBig(u8.length, maxBytes));
  if (u8.length < 33) return damaged(u8.length);
  const dv = viewOf(u8), count = dv.getUint32(4, true), headLen = dv.getUint16(8, true), recLen = dv.getUint16(10, true), ldid = u8[29];
  if (headLen < 33 || headLen > u8.length || recLen < 1) return damaged(8);
  const raw = [];
  let p = 32;
  for (; p + 32 <= headLen && u8[p] !== 0x0D; p += 32) {
    let e = p; while (e < p + 11 && u8[e] !== 0) e++;
    raw.push({ bytes: u8.subarray(p, e), type: String.fromCharCode(u8[p + 11]).toUpperCase(), length: u8[p + 16], decimals: u8[p + 17] });
  }
  if (u8[p] !== 0x0D || !raw.length) return damaged(p);
  const width = () => raw.reduce((s, f) => s + f.length, 1);
  // Uzun metin alanı: bazı yazıcılar uzunluğun üst baytını ondalık alanına koyar
  if (width() !== recLen) for (const f of raw) if (f.type === 'C') { f.length += f.decimals * 256; f.decimals = 0; }
  if (width() !== recLen || raw.some((f) => f.length === 0)) return damaged(10);
  if (headLen + count * recLen > u8.length) return damaged(u8.length);
  if (count * raw.length > maxCells) return fail('size', tooMany(maxCells));

  const body = u8.subarray(headLen, headLen + count * recLen);
  let cp = codepage(encoding) || codepage(cpg) || codepage(LDID[ldid]);
  if (!cp) {
    const plain = isAscii(body) && raw.every((f) => isAscii(f.bytes));
    cp = codepage(plain || isUtf8(body) ? 'utf-8' : '1254');
    if (!plain) out.warn('codepage', t('kod sayfası bildirilmemiş ya da tanınmıyor; {name} varsayıldı, Türkçe harfleri denetleyin', { name: cp.name }), 'DBF');
  }
  T.encoding = cp.name;
  const text = (b) => { let e = b.length; while (e > 0 && (b[e - 1] === 32 || b[e - 1] === 0)) e--; const c = b.subarray(0, e); return isAscii(c) ? String.fromCharCode(...c) : cp.decode(c); };
  const unique = uniqueNamer(), skipped = [], badNumbers = new Set();
  let broken = 0, icelandic = 0;
  T.fields = raw.map((f, i) => {
    const name = unique(text(f.bytes).trim() || `F${i + 1}`);
    if (!'CNFDLI'.includes(f.type)) skipped.push(`${name} (${f.type})`);
    return { name, type: f.type, length: f.length, decimals: f.decimals };
  });
  const west = cp.name === 'windows-1252'; // 1254 ile yalnız altı harfte ayrılır: Ğ İ Ş ğ ı ş yerine Ð Ý Þ ð ý þ çıkar
  const value = (f, b, q) => {
    if (f.type === 'I') return f.length === 4 ? viewOf(body).getInt32(q, true) : null;
    if (!'CNFDL'.includes(f.type)) return null;
    const s = text(b);
    if (f.type === 'C') { if (s.includes('�')) broken++; else if (west && /[ÐÝÞðýþ]/.test(s)) icelandic++; return s.trimEnd(); }
    const v = s.trim();
    if (!v || v[0] === '*') return null;
    if (f.type === 'L') return /^[TtYy]$/.test(v) ? true : /^[FfNn]$/.test(v) ? false : null;
    if (f.type === 'D') return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6)}` : null;
    const n = Number(v.replace(',', '.'));
    if (!Number.isFinite(n)) { badNumbers.add(f.name); return v; }
    return Number.isInteger(n) && !Number.isSafeInteger(n) ? v : n; // çok basamaklı kimlik yuvarlanmaz, metin kalır
  };
  for (let r = 0; r < count; r++) {
    let q = r * recLen;
    T.deleted.push(body[q] === 0x2A);
    q++;
    const row = Object.create(null);
    for (const f of T.fields) { row[f.name] = value(f, body.subarray(q, q + f.length), q); q += f.length; }
    T.rows.push(row);
  }
  if (skipped.length) out.warn('field-type', t('desteklenmeyen alan türü, değerler boş bırakıldı: {list}', { list: skipped.join(', ') }), 'DBF');
  if (badNumbers.size) out.warn('number', t('sayı alanında sayı olmayan değer var: {list}', { list: [...badNumbers].join(', ') }), 'DBF');
  if (broken) out.warn('characters', t('{n} metin değerinde çözülemeyen karakter var ({name})', { n: broken, name: cp.name }), 'DBF');
  if (icelandic) out.warn('codepage', t('{n} metin değerinde Ð Ý Þ ð ý þ harfleri var: kod sayfası {name} yazıyor ama veri Türkçeyse doğrusu windows-1254 olabilir', { n: icelandic, name: cp.name }), 'DBF');
  T.ok = true;
  return T;
}

// ------------------------------------------------------------------ SHP

const KIND = { 1: 'point', 3: 'line', 5: 'polygon', 8: 'multipoint' };

/**
 * Halkaları dış sınır ve delik olarak ayırır (yön: ESRI kuralı; delik, içinde kaldığı en küçük dış halkaya bağlanır). Kurala
 * göre açıkta delik kalıyor, bütün yönler ters sayılınca kalmıyorsa dosyanın yönleri terstir. Dönüş: halkalar; çok iş varsa null.
 */
function groupRings(list, out, place, feature) {
  const all = list.map((points) => ({ ...ringInfo(points), sign: Math.sign(signedArea(points)), holes: [] }));
  let work = 0;
  // sg: dış halkanın alan işareti. Soldan sağa süpürme: yalnız x aralığı örtüşen dış halkalar denenir
  const nest = (sg) => {
    const outer = [], owner = new Map(), stray = [];
    let active = [];
    for (const r of all) if (r.sign !== -sg) outer.push(r);
    const holes = all.filter((r) => r.sign === -sg).sort((a, b) => a.box[2] - b.box[2]), left = [...outer].sort((a, b) => b.box[2] - a.box[2]);
    // sağdan sola: sağ kenarı deliğin sağından geride kalmayan dış halkalar etkindir; sol kenarı deliğin sağını geçen elenir
    for (let k = holes.length - 1, q = 0; k >= 0; k--) {
      const h = holes[k], tol = 1e-6 * Math.max(1, Math.abs(h.box[2]) * 1e-6);
      while (q < left.length && left[q].box[2] >= h.box[2] - tol) active.push(left[q++]);
      active = active.filter((o) => o.box[0] <= h.box[2]);
      let best = null;
      work += active.length;
      for (const o of active) {
        if (best && o.area >= best.area) continue;
        if (o.box[1] > h.box[3] || o.box[3] < h.box[1]) continue;
        work += o.points.length;
        if (ringInside(h, o)) best = o;
      }
      if (work > MAX_NEST) return null;
      if (best) owner.set(h, best); else stray.push(h);
    }
    return { outer, owner, stray };
  };
  let g = nest(-1);
  if (g?.stray.length) {
    const flipped = nest(1);
    if (flipped && !flipped.stray.length) { g = flipped; out.warn('ring-direction', t('halka yönleri SHP kuralının tersi; dış sınır ve delikler iç içeliğe göre ayrıldı'), place, feature); }
    else out.warn('ring-direction', t('halka yönü SHP kuralına uymuyor; dış sınır sayıldı'), place, feature);
  }
  if (!g) return null;
  for (const r of all) g.owner.get(r)?.holes.push(r); // dosyadaki sıra
  return all.filter((r) => !g.owner.has(r)).flatMap((o, part) => [{ points: o.points, hole: false, part }, ...o.holes.map((h) => ({ points: h.points, hole: true, part }))]);
}
/**
 * Öznitelikler dosyadaki sıraya göre bağlanır. Kayıt numaraları aynı kayıtların BAŞKA bir sırasını veriyorsa hangisinin doğru olduğu
 * bilinemez: hata. Atlayan ya da yinelenen numara bir sıra bildirmez, yalnız uyarılır; sabit fark (0'dan sayan yazıcı) olağandır.
 */
function checkOrder(numbers, out) {
  const n = numbers.length, i = numbers.findIndex((v, k) => v - k !== numbers[0]), low = numbers.reduce((a, b) => Math.min(a, b), Infinity);
  // [2, 3, 1]: ilk numaradan sayınca bozulan yer değil, olması gereken numaradan ilk ayrılan yer
  const other = i >= 0 && new Set(numbers).size === n && numbers.every((v) => v - low < n), at = other ? numbers.findIndex((v, k) => v - k !== low) : i;
  if (i >= 0) out[other ? 'error' : 'warn']('record-order', t('kayıt numaraları sıralı değil (burada {no} yazıyor): öznitelikler yanlış nesneye bağlanmış olabilir', { no: numbers[at] }), recordPlace(at + 1));
}
/** Bir kaydın halkalarını iç içe yerleştirmede en çok karşılaştırma */
const MAX_NEST = 2e8;

/**
 * @param {{shp: Uint8Array | ArrayBuffer, dbf?: Uint8Array | ArrayBuffer | null, prj?: string | Uint8Array | null, cpg?: string | Uint8Array | null}} files
 * @param {{encoding?: string, maxBytes?: number, check?: boolean}} o
 */
export function readShapefile({ shp, dbf = null, prj = null, cpg = null } = {}, { encoding = null, maxBytes = GEO_LIMITS.maxBytes, check = true } = {}) {
  const out = makeResult(), u8 = bytesOf(shp), { features } = out.res;
  if (!u8) return out.fail('format', t('Bu bir {name} dosyası değil', { name: 'SHP' }));
  if (u8.length > maxBytes) return out.fail('size', tooBig(u8.length, maxBytes));
  const dv = viewOf(u8);
  if (u8.length < 100 || dv.getInt32(0, false) !== 9994 || dv.getInt32(28, true) !== 1000) return out.fail('format', t('Bu bir {name} dosyası değil', { name: 'SHP' }));
  const type = dv.getInt32(32, true), base = type % 10, kind = KIND[base], hasZ = type > 10 && type < 20;
  if (!kind || type > 28) return out.fail('shape-type', t('desteklenmeyen şekil türü: {type}', { type }), 'SHP');

  if (prj == null) { out.res.crsReason = t('PRJ dosyası yok: koordinat sistemi bilinmiyor'); out.warn('crs', out.res.crsReason); }
  else {
    const c = crsFromPrj(asciiOf(prj));
    out.res.crs = c.crs; out.res.crsReason = c.reason;
    if (!c.crs) out.warn('crs', c.reason);
  }
  let table = null;
  if (dbf == null) out.warn('dbf', t('DBF dosyası yok: öznitelikler okunmadı'));
  else {
    table = readDbf(dbf, { cpg: asciiOf(cpg), encoding, maxBytes });
    for (const p of table.problems) (p.level === 'error' ? out.error : out.warn)(p.code, p.message);
    if (!table.ok) table = null;
  }

  const stated = dv.getInt32(24, false) * 2;
  if (stated < 100) return out.fail('truncated', t('dosya bozuk ya da eksik (bayt {pos})', { pos: 24 }), 'SHP');
  const end = Math.min(stated, u8.length);
  const numbers = [];
  let pos = 100, rec = 0, stop = null;
  while (pos < end) {
    rec++;
    if (pos + 12 > end) { stop = pos; break; }
    const len = dv.getInt32(pos + 4, false) * 2, at = pos + 8, place = recordPlace(rec);
    if (len < 4 || at + len > end) { stop = pos; break; }
    numbers.push(dv.getInt32(pos, false));
    pos = at + len;
    const st = dv.getInt32(at, true), row = table?.rows[rec - 1], props = row || dict(null);
    const mark = out.res.problems.length; // nesne düşerse bu kaydın sorunları nesnesiz kalır
    if (st === 0) { out.info('empty', t('geometrisi yok'), place); continue; }
    const bad = () => { out.unlink(mark); out.error('geometry', t('geometri okunamadı ({type}); atlandı', { type: st }), place); };
    if (st !== type) { bad(); continue; }
    if (table?.deleted[rec - 1]) out.warn('deleted', t('DBF satırı silinmiş olarak işaretli'), place, features.length);
    const add = (kindOf, data) => features.push({ type: kindOf, ...data, props, name: nameOf(props), place });
    if (kind === 'point') {
      if (len < (hasZ ? 28 : 20)) { bad(); continue; }
      const p = [dv.getFloat64(at + 4, true), dv.getFloat64(at + 12, true)];
      if (hasZ) p.push(dv.getFloat64(at + 20, true));
      if (!p.every(Number.isFinite)) { bad(); continue; }
      add('point', { points: [p] });
      continue;
    }
    const multi = kind === 'multipoint';
    if (len < (multi ? 40 : 44)) { bad(); continue; }
    const np = multi ? 0 : dv.getInt32(at + 36, true), n = dv.getInt32(at + (multi ? 36 : 40), true), p0 = at + (multi ? 40 : 44) + 4 * np;
    if (np < (multi ? 0 : 1) || n < 1 || p0 - at + 16 * n + (hasZ ? 16 + 8 * n : 0) > len) { bad(); continue; }
    const pts = new Array(n), z0 = p0 + 16 * n + 16;
    let fine = true;
    for (let i = 0; i < n; i++) {
      const p = [dv.getFloat64(p0 + 16 * i, true), dv.getFloat64(p0 + 16 * i + 8, true)];
      if (hasZ) p.push(dv.getFloat64(z0 + 8 * i, true));
      if (!p.every(Number.isFinite)) { fine = false; break; }
      pts[i] = p;
    }
    if (!fine) { bad(); continue; }
    if (multi) { add('point', { points: pts }); continue; }
    const parts = [];
    for (let i = 0; i < np && fine; i++) {
      const a = dv.getInt32(at + 44 + 4 * i, true), b = i + 1 < np ? dv.getInt32(at + 48 + 4 * i, true) : n;
      if (a < 0 || b <= a || b > n || (i === 0 && a !== 0)) fine = false; else parts.push(pts.slice(a, b));
    }
    if (!fine || (kind === 'line' && parts.some((q) => q.length < 2))) { bad(); continue; }
    if (kind === 'line') { add('line', { lines: parts }); continue; }
    const rings = parts.map((q) => closeRing(q, out, place, features.length)).filter(Boolean);
    const grouped = rings.length ? groupRings(rings, out, place, features.length) : [];
    if (!grouped) out.error('size', tooMany(MAX_NEST), place);
    if (grouped?.length) add('polygon', { rings: grouped }); else out.unlink(mark);
  }
  if (stop !== null || stated > u8.length) out.error('truncated', t('dosya bozuk ya da eksik (bayt {pos}); buraya kadar {n} nesne okundu', { pos: stop ?? u8.length, n: features.length }), `SHP, ${recordPlace(rec)}`);
  else {
    // 12 bayt en küçük kayıttır: o kadar artık, okunmayan nesne olabilir
    if (stated < u8.length) out[u8.length - stated < 12 ? 'warn' : 'error']('extra', t('dosya sonunda başlıkta sayılmayan {n} bayt var; okunmadı', { n: u8.length - stated }), 'SHP');
    if (table && table.rows.length !== rec) out.error('count', t('DBF satır sayısı ({rows}) SHP kayıt sayısıyla ({records}) aynı değil: öznitelikler yanlış nesneye bağlanmış olabilir', { rows: table.rows.length, records: rec }));
  }
  if (table) checkOrder(numbers, out);
  if (check) features.forEach((f, i) => { if (f.rings) checkRings(f.rings, out, f.place, i); });
  checkRange(out, crsOf(out.res.crs));
  return out.done();
}
