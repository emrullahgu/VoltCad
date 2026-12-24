// DWG yerinde düzenleme PoC (Ü2.6) — R2004+ (AC1018, AC1024, AC1027, AC1032) sayfalı dosya kabı.
// R2007 (AC1021) farklı bir kap (Reed-Solomon + başka sıkıştırma) kullanır; burada desteklenmez.
// Yapı (ODA Open Design Specification v5.4.1 §4; samples/example_2018.dwg ile doğrulandı):
//   0x00–0x7F düz dosya başlığı, 0x80 şifreli (XOR, LCG) 0x6C baytlık başlık verisi → sayfa haritası (sistem sayfası)
//   → bölüm haritası (sistem sayfası) → veri sayfaları (32 baytlık başlık XOR ile şifreli; veri R2004 LZ77 ile sıkıştırılmış).
// Bu modül: sayfaları çözer, sıkıştırmayı açar, bölümleri (AcDb:Header, AcDb:Classes, AcDb:Handles, AcDb:AcDbObjects …) verir;
// yeniden yazarken bölümleri yeniden sayfalar, sıkıştırır (önce yalnız-hazır-bayt "literal" akışı, isteğe bağlı açgözlü LZ77),
// sağlama toplamlarını ve şifreli başlığı yeniden hesaplar. Saf modül (DOM yok).
import { N_ } from '../../i18n.js';

export const R2004_VERSIONS = ['AC1018', 'AC1024', 'AC1027', 'AC1032'];
const PAGE_MAP_TYPE = 0x41630E3B;
const SECTION_MAP_TYPE = 0x4163003B;
const DATA_PAGE_TYPE = 0x4163043B;

const rl = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const rll = (b, o) => rl(b, o) + rl(b, o + 4) * 2 ** 32;
const wl = (b, o, v) => { v >>>= 0; b[o] = v & 0xFF; b[o + 1] = (v >>> 8) & 0xFF; b[o + 2] = (v >>> 16) & 0xFF; b[o + 3] = v >>> 24; };
const wll = (b, o, v) => { wl(b, o, v % 2 ** 32); wl(b, o + 4, Math.floor(v / 2 ** 32)); };

/** 0x80'deki başlık verisinin XOR maskesi (MS C rand() LCG, tohum 1) */
export function headerMask(n = 0x6C) {
  const m = new Uint8Array(n); let seed = 1;
  for (let i = 0; i < n; i++) { seed = (Math.imul(seed, 0x343FD) + 0x269EC3) >>> 0; m[i] = (seed >>> 16) & 0xFF; }
  return m;
}

/** Bölüm sayfası sağlama toplamı (Adler-32 benzeri, 0x15B0'luk dilimler, mod 0xFFF1) */
export function pageChecksum(seed, data, from = 0, to = data.length) {
  let s1 = seed & 0xFFFF, s2 = (seed >>> 16) & 0xFFFF;
  let i = from;
  if (to > data.length) to = data.length; // Ü7 fuzz: bozuk csize (4 GB) dosyanın ötesinde milyarlarca tur dönüyordu
  while (i < to) {
    const n = Math.min(0x15B0, to - i);
    for (let k = 0; k < n; k++) { s1 += data[i++]; s2 += s1; }
    s1 %= 0xFFF1; s2 %= 0xFFF1;
  }
  return ((s2 << 16) | (s1 & 0xFFFF)) >>> 0;
}

/** CRC-32 (yansıtılmış 0xEDB88320) — şifreli başlığın CRC alanı için */
const CRC32_TABLE = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[i] = c >>> 0; } return t; })();
export function crc32(data, seed = 0) {
  let c = (~seed) >>> 0;
  for (let i = 0; i < data.length; i++) c = CRC32_TABLE[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
  return (~c) >>> 0;
}

// ---------------------------------------------------------------- R2004 LZ77 sıkıştırma

/** R2004 sıkıştırılmış akışı aç (ODA §4.7) */
/** Ü7 fuzz: açılmış sayfa / bölüm boyu üst sınırı (bozuk boy alanı 4 GB ayırmaya çalışıyordu); gerçek dosyada sayfa ≈ 29 KB */
export const R2004_MAX_BYTES = 256 * 1024 * 1024;

/** partial: bozuk akışta hata vermez, bozulmadan önce açılabilen baş kısmı döner (src/dwg/repair.js; nesneler sonra CRC ile denetlenir) */
export function decompress2004(src, outSize, from = 0, to = src.length, { partial = false } = {}) {
  if (!(outSize >= 0 && outSize <= R2004_MAX_BYTES)) throw new Error(N_('R2004 sıkıştırılmış veri bozuk (boy sınırı aşıldı)'));
  const dst = new Uint8Array(outSize); let d = 0; let s = from;
  const litLen = () => {
    const b = src[s++];
    if (b >= 0x01 && b <= 0x0F) return [b + 3, 0];
    if (b === 0) { let t = 0x0F; let x; while ((x = src[s++]) === 0) t += 0xFF; return [t + x + 3, 0]; }
    return [0, b];
  };
  const longOff = () => { let t = 0; let x = src[s++]; if (x === 0) { t = 0xFF; while ((x = src[s++]) === 0) t += 0xFF; } return t + x; };
  const twoByte = () => { const a = src[s++], b2 = src[s++]; return [(a >> 2) | (b2 << 6), a & 3]; };
  const lit = (n) => { if (d + n > outSize || s + n > to) throw new Error(N_('R2004 sıkıştırılmış veri bozuk (taşma)')); dst.set(src.subarray(s, s + n), d); d += n; s += n; };
  try {
  let [n, op] = litLen();
  lit(n);
  while (s < to) {
    if (op === 0) op = src[s++];
    let cb, off, ll;
    if (op === 0x11) break;
    if (op >= 0x40) { cb = (op >> 4) - 1; const op2 = src[s++]; off = (op2 << 2) | ((op & 0x0C) >> 2); ll = op & 3; }
    else if (op >= 0x21) { cb = op - 0x1E; [off, ll] = twoByte(); }
    else if (op === 0x20) { cb = longOff() + 0x21; [off, ll] = twoByte(); }
    else if (op >= 0x12) { cb = (op & 0x0F) + 2; [off, ll] = twoByte(); off += 0x3FFF; }
    else if (op === 0x10) { cb = longOff() + 9; [off, ll] = twoByte(); off += 0x3FFF; }
    else throw new Error(N_('R2004 sıkıştırılmış veri bozuk (geçersiz işlem kodu)'));
    if (ll) op = 0; else [ll, op] = litLen();
    const from2 = d - off - 1;
    if (from2 < 0 || d + cb > outSize) throw new Error(N_('R2004 sıkıştırılmış veri bozuk (geri başvuru)'));
    for (let k = 0; k < cb; k++) dst[d++] = dst[from2 + k];
    lit(ll);
  }
  } catch (e) { if (!partial) throw e; }
  return d === outSize ? dst : dst.subarray(0, d);
}

/** Uzunluk kodlaması (ilk ve sonraki "literal" uzunlukları; ≥ 4) */
function pushLitLen(out, n) {
  if (n <= 0x12) { out.push(n - 3); return; }
  let rem = n - 0x12; out.push(0);
  while (rem > 0xFF) { out.push(0); rem -= 0xFF; }
  out.push(rem);
}
function pushLongOff(out, v) { if (v <= 0xFF && v > 0) { out.push(v); return; } out.push(0); let r = v - 0xFF; while (r > 0xFF) { out.push(0); r -= 0xFF; } out.push(r); }

/**
 * R2004 sıkıştırma. level 0: tek "literal" akışı (her zaman geçerli, sıkıştırmaz); level 1: açgözlü LZ77 (karma zinciri, yakın ofsetler).
 * Akış sonu 0x11 0x00 0x00. 4 bayttan kısa veri literal olarak kodlanamaz: sıfırla doldurulmaz, hata verilir (sayfalar ≥ 4 bayt).
 */
// Not: uzak eşleşmeler (0x10–0x1F, ofset > 0x3FFF) varsayılan KAPALI: kendi açıcımız okusa da LibreDWG bu tür akışı farklı
// yorumladı (example_2018 yeniden yazımında 474 → 453 nesne, hata 119). Yakın eşleşmelerle sıkıştırma kaybı ≈ %1.
export function compress2004(data, level = 1, { maxLen = 0x4000, overlap = true, far = false } = {}) {
  const n = data.length; const out = [];
  if (n < 4) throw new Error(N_('R2004 sıkıştırma: 4 bayttan kısa sayfa'));
  if (level === 0) { pushLitLen(out, n); for (let i = 0; i < n; i++) out.push(data[i]); out.push(0x11, 0, 0); return Uint8Array.from(out); }
  // Açgözlü: eşleşme (uzunluk ≥ 3, ofset ≤ 0x3FFF + 0x7FFF sınırı içinde yakın ofset ≤ 0x3FFF) ya da literal biriktir.
  const head = new Int32Array(1 << 15).fill(-1); const prevArr = new Int32Array(n).fill(-1);
  const hash = (i) => ((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2]) & 0x7FFF;
  let i = 0; let litStart = 0; let first = true; let pendingOpIdx = -1; // önceki eşleşme kodunun "literal uzunluğu" bitlerinin konumu
  const emitLiterals = (from, to) => {
    const len = to - from;
    if (len === 0) return;
    if (first) { // ilk literal: uzunluk ≥ 4 olmalı (değilse ilk eşleşmeyi literal sayarak çağıran sağlar)
      pushLitLen(out, len);
    } else if (len <= 3 && pendingOpIdx >= 0) {
      out[pendingOpIdx] |= len; // önceki eşleşme kodunun 2 bitlik literal alanı
    } else pushLitLen(out, len);
    for (let k = from; k < to; k++) out.push(data[k]);
  };
  while (i < n) {
    let best = 0, bestOff = 0;
    if (i + 3 <= n && !(first && i < 4)) {
      const h = hash(i); let c = head[h]; let tries = 32;
      while (c >= 0 && tries-- > 0) {
        const off = i - c - 1;
        if (off > (far ? 0x7FFE : 0x3FFF)) break; // uzak biçimde ofset = 14 bit + 0x3FFF
        let l = 0; while (i + l < n && data[c + l] === data[i + l] && l < maxLen && (overlap || l <= off)) l++;
        if (l > best && !(off > 0x3FFF && l < 4)) { best = l; bestOff = off; }
        c = prevArr[c];
      }
    }
    if (best >= 3) {
      if (first) { if (i - litStart < 4) { /* ilk literal kısa: eşleşmeyi atla */ best = 0; } }
    }
    if (best >= 3) {
      emitLiterals(litStart, i); first = false;
      // eşleşme kodu
      if (bestOff <= 0x3FFF) {
        if (best <= 14 && bestOff <= 0x3FF) { out.push(((best + 1) << 4) | ((bestOff & 3) << 2)); pendingOpIdx = out.length - 1; out.push(bestOff >> 2); }
        else {
          if (best <= 0x21) out.push(best + 0x1E); else { out.push(0x20); pushLongOff(out, best - 0x21); }
          out.push((bestOff & 0x3F) << 2); pendingOpIdx = out.length - 1; out.push(bestOff >> 6);
        }
      } else {
        const o2 = bestOff - 0x3FFF; const l2 = Math.min(best, 0x4000);
        // 0x12–0x1F: 4–17 bayt; 0x10 + uzun: ≥ 18 bayt (0x11 akış sonu olduğundan 3 baytlık uzak eşleşme yok)
        if (l2 <= 17) out.push(0x10 | (l2 - 2));
        else { out.push(0x10); pushLongOff(out, l2 - 9); }
        out.push((o2 & 0x3F) << 2); pendingOpIdx = out.length - 1; out.push(o2 >> 6);
        best = l2;
      }
      for (let k = 0; k < best; k++) { if (i + k + 2 < n) { const h2 = hash(i + k); prevArr[i + k] = head[h2]; head[h2] = i + k; } }
      i += best; litStart = i;
    } else {
      if (i + 2 < n) { const h2 = hash(i); prevArr[i] = head[h2]; head[h2] = i; }
      i++;
    }
  }
  emitLiterals(litStart, n);
  out.push(0x11, 0, 0);
  return Uint8Array.from(out);
}

// ---------------------------------------------------------------- kap okuma

/** Şifreli başlık verisini çöz */
export function readEncryptedHeader(b) {
  const m = headerMask(); const h = new Uint8Array(0x6C);
  for (let i = 0; i < 0x6C; i++) h[i] = b[0x80 + i] ^ m[i];
  const id = String.fromCharCode(...h.subarray(0, 11));
  const f = {
    id, raw: h,
    rootGap: rl(h, 0x18), leftGap: rl(h, 0x1C), rightGap: rl(h, 0x20), unk24: rl(h, 0x24),
    lastPageId: rl(h, 0x28), lastPageEnd: rll(h, 0x2C), secondHeaderAddr: rll(h, 0x34), gapAmount: rl(h, 0x3C), pageAmount: rl(h, 0x40),
    pageMapId: rl(h, 0x50), pageMapAddr: rll(h, 0x54), sectionMapId: rl(h, 0x5C), pageArraySize: rl(h, 0x60), gapArraySize: rl(h, 0x64), crc: rl(h, 0x68),
  };
  const z = h.slice(); wl(z, 0x68, 0);
  f.crcOk = crc32(z) === f.crc;
  return f;
}

/** Sistem sayfası (sayfa haritası / bölüm haritası) oku */
function readSystemPage(b, at, type) {
  const t = rl(b, at), dsize = rl(b, at + 4), csize = rl(b, at + 8), ctype = rl(b, at + 12), sum = rl(b, at + 16);
  if (t !== type) throw new Error(N_('R2004 sistem sayfası türü beklenmedik'));
  const data = ctype === 2 ? decompress2004(b, dsize, at + 20, at + 20 + csize) : b.slice(at + 20, at + 20 + dsize);
  // sağlama: önce başlık (sağlama alanı 0), sonra sıkıştırılmış veri (örnek dosyayla doğrulandı)
  const hdr = b.slice(at, at + 20); wl(hdr, 16, 0);
  const calc = pageChecksum(pageChecksum(0, hdr), b, at + 20, at + 20 + csize);
  return { data, dsize, csize, ctype, sum, sumOk: calc === sum };
}

/** Veri sayfası başlığı maskesi: her RL, 0x4164536B ^ sayfa adresi ile XOR */
function dataPageHeader(b, at) {
  const mask = (0x4164536B ^ at) >>> 0; const h = new Uint8Array(32);
  for (let i = 0; i < 32; i += 4) wl(h, i, rl(b, at + i) ^ mask);
  return { type: rl(h, 0), sectionId: rl(h, 4), csize: rl(h, 8), psize: rl(h, 12), offset: rll(h, 16), headerSum: rl(h, 24), dataSum: rl(h, 28), raw: h };
}

/**
 * tolerant (src/dwg/repair.js): bozuk / eksik veri sayfası bütün dosyayı reddettirmez; sayfanın okunabilen başı alınır, kalanı sıfırdır
 * (pg.sumOk = false). Bu kip yazma yolunda KULLANILMAZ.
 * R2004+ dosyasını ayrıştır → {version, header, pages, sections: [{name, id, data (açılmış), pages, compressed, encrypted, maxSize}]}
 */
export function parseR2004(input, { tolerant = false } = {}) {
  const b = input instanceof Uint8Array ? input : new Uint8Array(input);
  const version = String.fromCharCode(...b.subarray(0, 6));
  if (!R2004_VERSIONS.includes(version)) throw new Error(N_('Bu kap okuyucusu yalnız R2004 / R2010 / R2013 / R2018 DWG dosyalarını açar (R2007 desteklenmez)'));
  const eh = readEncryptedHeader(b);
  if (eh.id !== 'AcFssFcAJMB') throw new Error(N_('R2004 şifreli başlık çözülemedi'));
  const pm = readSystemPage(b, 0x100 + eh.pageMapAddr, PAGE_MAP_TYPE);
  // sayfa haritası: (RL numara, RL boy) çiftleri; numara < 0 → boşluk (+4 RL)
  const pages = new Map(); const pageList = []; let addr = 0x100;
  for (let p = 0; p + 8 <= pm.data.length;) {
    const num = rl(pm.data, p) | 0, size = rl(pm.data, p + 4); p += 8;
    const e = { num, size, addr };
    if (num < 0) { e.gap = true; p += 16; } else pages.set(num, e);
    pageList.push(e); addr += size;
  }
  const smPage = pages.get(eh.sectionMapId);
  if (!smPage) throw new Error(N_('R2004 bölüm haritası sayfası bulunamadı'));
  const sm = readSystemPage(b, smPage.addr, SECTION_MAP_TYPE);
  const d = sm.data;
  const numDesc = rl(d, 0); const smHead = d.slice(0, 20);
  let p = 20; const sections = [];
  let pageSumBad = 0, work = 0;
  if (numDesc > (d.length - 20) / 96) throw new Error(N_('R2004 bölüm haritası bozuk')); // Ü7 fuzz: 4 milyar turluk döngü
  for (let i = 0; i < numDesc; i++) {
    const s = { size: rll(d, p), pageCount: rl(d, p + 8), maxSize: rl(d, p + 12), unk: rl(d, p + 16), compressed: rl(d, p + 20), id: rl(d, p + 24), encrypted: rl(d, p + 28) };
    let name = ''; for (let k = 0; k < 64 && d[p + 32 + k]; k++) name += String.fromCharCode(d[p + 32 + k]);
    s.name = name; p += 96;
    s.pages = [];
    if (s.pageCount > (d.length - p) / 16 || !(s.size >= 0 && s.size <= R2004_MAX_BYTES)) throw new Error(N_('R2004 bölüm haritası bozuk')); // Ü7 fuzz
    for (let k = 0; k < s.pageCount; k++) { s.pages.push({ num: rl(d, p), dataSize: rl(d, p + 4), offset: rll(d, p + 8) }); p += 16; }
    // veri. Ü7 fuzz: bölüm boyları ve sayfa açma tamponları toplamı da sınırlı (her biri sınırın altında binlerce kayıt)
    if ((work += s.size + (s.compressed === 2 ? s.pageCount * s.maxSize : 0)) > 4 * R2004_MAX_BYTES) throw new Error(N_('R2004 bölüm haritası bozuk'));
    const out = new Uint8Array(s.size);
    for (const pg of s.pages) {
      const loc = pages.get(pg.num);
      if (!loc || (tolerant && loc.addr + 32 > b.length)) { if (tolerant) { pg.sumOk = false; pageSumBad++; continue; } throw new Error(N_('R2004 sayfası bulunamadı')); }
      const ph = dataPageHeader(b, loc.addr);
      const dataAt = loc.addr + 32;
      const dsum = pageChecksum(0, b, dataAt, dataAt + ph.csize);
      // başlık sağlaması: veri sağlaması tohum, başlıkta veri sağlaması dolu + başlık sağlaması 0
      const hh = ph.raw.slice(); wl(hh, 24, 0);
      const hsum = pageChecksum(dsum, hh);
      pg.sumOk = dsum === ph.dataSum && hsum === ph.headerSum; if (!pg.sumOk) pageSumBad++;
      pg.header = ph; pg.addr = loc.addr; pg.pageSize = loc.size;
      const chunk = s.compressed === 2 ? decompress2004(b, s.maxSize, dataAt, dataAt + ph.csize, { partial: tolerant && !pg.sumOk }) : b.subarray(dataAt, dataAt + ph.csize);
      if (s.encrypted === 1) throw new Error(N_('Şifreli (parola korumalı) R2004 bölümü desteklenmiyor'));
      if (tolerant && !(pg.offset >= 0 && pg.offset < s.size)) continue;
      out.set(chunk.subarray(0, Math.min(chunk.length, s.size - pg.offset)), pg.offset);
    }
    s.data = out;
    sections.push(s);
  }
  return { version, bytes: b, header: eh, pageMap: { ...pm, data: undefined, raw: pm.data }, pageList, sectionMap: { ...sm, head: smHead, raw: sm.data }, sections, pageSumBad,
    section: (name) => sections.find((x) => x.name === name) };
}

// ---------------------------------------------------------------- kap yazma

/** Veri sayfası (32 bayt başlık + sıkıştırılmış veri + dolgu) */
function buildDataPage(addr, sectionId, payload, compressedFlag, offset, level, copts) {
  const comp = compressedFlag === 2 ? compress2004(payload, level, copts) : payload;
  const size = (32 + comp.length + 0x1F) & ~0x1F; // 32 bayt hizası
  const page = new Uint8Array(size);
  const h = new Uint8Array(32);
  wl(h, 0, DATA_PAGE_TYPE); wl(h, 4, sectionId); wl(h, 8, comp.length); wl(h, 12, payload.length); wll(h, 16, offset);
  const dsum = pageChecksum(0, comp);
  wl(h, 28, dsum); wl(h, 24, 0);
  const hsum = pageChecksum(dsum, h);
  wl(h, 24, hsum); wl(h, 28, dsum);
  const mask = (0x4164536B ^ addr) >>> 0;
  for (let i = 0; i < 32; i += 4) wl(page, i, rl(h, i) ^ mask);
  page.set(comp, 32);
  return { page, csize: comp.length };
}

function buildSystemPage(type, data, level, copts) {
  const comp = compress2004(data, level, copts);
  const size = (20 + comp.length + 0x1F) & ~0x1F;
  const page = new Uint8Array(size);
  wl(page, 0, type); wl(page, 4, data.length); wl(page, 8, comp.length); wl(page, 12, 2); wl(page, 16, 0);
  page.set(comp, 20);
  const hdr = page.slice(0, 20);
  wl(page, 16, pageChecksum(pageChecksum(0, hdr), comp));
  return page;
}

/**
 * Kabı yeniden yaz. replaceSections: {ad → yeni açılmış veri}. Bölüm haritasındaki sıra, kimlikler, sayfa büyüklüğü (maxSize),
 * sıkıştırma ve şifreleme bayrakları korunur. Sayfalar AutoCAD gibi bölüm kimliği artan sırayla dizilir ve 1'den yeniden
 * numaralanır; her sayfa maxSize'a sıfırla tamamlanır (örnek dosyada sıkıştırmasız sayfalar da böyle). Dosya sonu AutoCAD
 * düzenini izler: [sayfa haritası] [20 baytlık boş sistem başlığı] [0x6C baytlık şifreli başlık kopyası].
 * Düz başlıktaki önizleme/özet/uygulama bilgisi adresleri (0x0D, 0x20, 0x24, 0x2C) ilgili bölümün yeni ilk sayfasına göre yazılır.
 * @param {{level?: 0|1}} opt  sıkıştırma düzeyi (0 literal, 1 açgözlü LZ77)
 */
export function writeR2004(doc, replaceSections = {}, { level = 1, compress: copts } = {}) {
  const b = doc.bytes;
  const chunks = []; let addr = 0x100; let pageNum = 1;
  const pageEntries = []; // [numara, boy]
  const sectionAddr = {};
  const pagesOf = new Map();
  for (const s of [...doc.sections].sort((x, y) => x.id - y.id)) {
    const data = replaceSections[s.name] || s.data;
    const max = s.maxSize || 0x7400;
    const pages = [];
    for (let off = 0; off < data.length; off += max) {
      const full = new Uint8Array(max); full.set(data.subarray(off, Math.min(data.length, off + max)));
      const { page, csize } = buildDataPage(addr, s.id, full, s.compressed, off, level, copts);
      if (!(s.name in sectionAddr)) sectionAddr[s.name] = addr;
      pages.push({ num: pageNum, dataSize: csize, offset: off });
      pageEntries.push([pageNum, page.length]); chunks.push(page); addr += page.length; pageNum++;
    }
    pagesOf.set(s, { data, pages });
  }
  // bölüm haritası (özgün sırayla)
  const smSize = 20 + doc.sections.reduce((t, s) => t + 96 + 16 * pagesOf.get(s).pages.length, 0);
  const sm = new Uint8Array(smSize); sm.set(doc.sectionMap.head.subarray(0, 20)); wl(sm, 0, doc.sections.length); wl(sm, 16, doc.sections.length);
  let p = 20;
  for (const s of doc.sections) {
    const { data, pages } = pagesOf.get(s);
    wll(sm, p, data.length); wl(sm, p + 8, pages.length); wl(sm, p + 12, pages.length ? (s.maxSize || 0x7400) : s.maxSize); wl(sm, p + 16, s.unk); wl(sm, p + 20, s.compressed); wl(sm, p + 24, s.id); wl(sm, p + 28, s.encrypted);
    for (let k = 0; k < s.name.length; k++) sm[p + 32 + k] = s.name.charCodeAt(k);
    p += 96;
    for (const pg of pages) { wl(sm, p, pg.num); wl(sm, p + 4, pg.dataSize); wll(sm, p + 8, pg.offset); p += 16; }
  }
  const smNum = pageNum++; const smPage = buildSystemPage(SECTION_MAP_TYPE, sm, level, copts);
  pageEntries.push([smNum, smPage.length]); chunks.push(smPage); addr += smPage.length;
  // sayfa haritası: kendi girdisini de içerir (boyu sıkıştırmadan sonra bilinir → boy sabitlenene dek yinele)
  const pmNum = pageNum;
  let pmPage = null;
  for (let pass = 0; pass < 4; pass++) {
    const entries = [...pageEntries, [pmNum, pmPage ? pmPage.length : 0x20]];
    const pmData = new Uint8Array(entries.length * 8); entries.forEach(([n, sz], i) => { wl(pmData, i * 8, n); wl(pmData, i * 8 + 4, sz); });
    const next = buildSystemPage(PAGE_MAP_TYPE, pmData, level, copts);
    const stable = pmPage && next.length === pmPage.length;
    pmPage = next; if (stable) break;
  }
  const pmAddr = addr; chunks.push(pmPage); addr += pmPage.length;
  const endHdr = new Uint8Array(20); wl(endHdr, 0, PAGE_MAP_TYPE); wl(endHdr, 12, 2);
  chunks.push(endHdr); addr += 20;
  const secondAt = addr;
  // şifreli başlık
  const h = doc.header.raw.slice();
  wl(h, 0x28, pmNum); wll(h, 0x2C, pmAddr + pmPage.length - 0x100);
  wll(h, 0x34, secondAt); wl(h, 0x3C, 0); wl(h, 0x40, pmNum);
  wl(h, 0x50, pmNum); wll(h, 0x54, pmAddr - 0x100); wl(h, 0x5C, smNum); wl(h, 0x60, pmNum); wl(h, 0x64, 0);
  wl(h, 0x68, 0); wl(h, 0x68, crc32(h));
  const m = headerMask();
  const enc = new Uint8Array(0x6C); for (let i = 0; i < 0x6C; i++) enc[i] = h[i] ^ m[i];
  const out = new Uint8Array(secondAt + 0x6C);
  out.set(b.subarray(0, 0x100), 0); out.set(enc, 0x80);
  let at = 0x100; for (const c of chunks) { out.set(c, at); at += c.length; }
  out.set(enc, secondAt);
  // bölümün sayfası yoksa (boy 0 ya da bölüm yok) özgün adres yeniden sayfalanmış ilgisiz veriyi gösterirdi → 0 yazılır
  const fix = (off, name) => { if (rl(b, off)) wl(out, off, sectionAddr[name] != null ? sectionAddr[name] + 32 : 0); };
  fix(0x0D, 'AcDb:Preview'); fix(0x20, 'AcDb:SummaryInfo'); fix(0x24, 'AcDb:VBAProject'); fix(0x2C, 'AcDb:AppInfo');
  return { bytes: out, pages: pmNum };
}
