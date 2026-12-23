// Ü2.4: çizdirme sayfasının (pdf.js plotPage) raster görüntülerini SVG'ye taşır: önizleme, SVG çıktısı ve sistem yazıcısı. DOM yok.
// Görüntü yalnız data:image/png ya da data:image/jpeg olarak ve tek sabit biçimde gömülür; güvenlik denetimi (isSafePlotSvg,
// electron/ipc/plot.cjs) bu biçimi tanır, dış adresli <image> reddedilmeye devam eder.
import { unzlibSync, zlibSync } from 'three/examples/jsm/libs/fflate.module.js';

const HEAD = '<image width="1" height="1" preserveAspectRatio="none" transform="matrix(1 0 0 -1 0 1)" href="data:image/', TAIL = '"/>';
/** Bir sayfanın gömülü görüntü metni üst sınırı (yazdırma iletisi 128 MB ile sınırlı) */
export const MAX_SVG_IMAGES = 96 << 20;

const CRC = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
/** 8 bit gri / RGB / RGBA → PNG */
export function encodePng(w, h, px, ch) {
  const stride = w * ch, raw = new Uint8Array((stride + 1) * h);
  for (let y = 0; y < h; y++) raw.set(px.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const ih = new Uint8Array(13), v = new DataView(ih.buffer);
  v.setUint32(0, w); v.setUint32(4, h); ih[8] = 8; ih[9] = { 1: 0, 3: 2, 4: 6 }[ch];
  const parts = [['IHDR', ih], ['IDAT', zlibSync(raw, { level: 4 })], ['IEND', new Uint8Array(0)]];
  const out = new Uint8Array(8 + parts.reduce((n, p) => n + 12 + p[1].length, 0)), o = new DataView(out.buffer);
  out.set([0x89, 80, 78, 71, 13, 10, 26, 10]);
  let p = 8;
  for (const [t, d] of parts) {
    o.setUint32(p, d.length); for (let i = 0; i < 4; i++) out[p + 4 + i] = t.charCodeAt(i);
    out.set(d, p + 8); o.setUint32(p + 8 + d.length, crc32(out.subarray(p + 4, p + 8 + d.length))); p += 12 + d.length;
  }
  return out;
}
export function base64(b) {
  const N = 0x6000, o = []; // 3'ün katı: parçalar doldurma olmadan birleşir
  for (let i = 0; i < b.length; i += N) o.push(String.fromCharCode.apply(null, b.subarray(i, i + N)));
  return o.map((s) => btoa(s)).join('');
}
/** pdf.js görüntü kaydı → {mime, bytes} | null */
function toFile(im) {
  if (im.filter === 'DCT') return { mime: 'jpeg', bytes: im.data };
  const inf = (r) => (r.filter ? unzlibSync(r.data) : r.data), n = im.w * im.h, c = im.gray ? 1 : 3, px = inf(im);
  if (px.length < n * c) return null;
  if (!im.alpha) return { mime: 'png', bytes: encodePng(im.w, im.h, px, c) };
  const a = inf(im.alpha), q = new Uint8Array(n * 4);
  if (a.length < n) return null;
  for (let i = 0; i < n; i++) { for (let k = 0; k < 3; k++) q[i * 4 + k] = px[i * c + (c === 3 ? k : 0)]; q[i * 4 + 3] = a[i]; }
  return { mime: 'png', bytes: encodePng(im.w, im.h, q, 4) };
}
/** @returns {{images: Map<string, string>, skipped: number}} ad → <image …/> */
export function svgImages(page, max = MAX_SVG_IMAGES) {
  const images = new Map(); let skipped = 0, total = 0;
  for (const im of page?.images || []) {
    let f = null;
    try { f = toFile(im); } catch { /* bozuk kayıt */ }
    const size = f ? Math.ceil(f.bytes.length / 3) * 4 : 0;
    if (!f || total + size > max) { skipped++; continue; }
    total += size;
    images.set(im.name, `${HEAD}${f.mime};base64,${base64(f.bytes)}${TAIL}`);
  }
  return { images, skipped };
}
/** Bizim biçimimizdeki gömülü görüntüleri çıkarır (güvenlik denetiminden önce); biçime uymayan <image> kalır ve reddedilir */
export function stripPlotImages(s) {
  let out = '', at = 0;
  for (;;) {
    const i = s.indexOf(HEAD, at);
    if (i < 0) return out + s.slice(at);
    const m = /^(png|jpeg);base64,/.exec(s.slice(i + HEAD.length, i + HEAD.length + 16)), b = m ? i + HEAD.length + m[0].length : -1, e = m ? s.indexOf('"', b) : -1;
    let ok = e > 0 && s.startsWith(TAIL, e);
    for (let k = b; ok && k < e; k += 65536) ok = /^[A-Za-z0-9+/=]*$/.test(s.slice(k, Math.min(e, k + 65536)));
    if (ok) { out += s.slice(at, i); at = e + TAIL.length; } else { out += s.slice(at, i + HEAD.length); at = i + HEAD.length; }
  }
}
