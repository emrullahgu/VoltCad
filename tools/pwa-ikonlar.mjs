// PWA ikonlarını public/favicon.svg tasarımından üretir (bağımlılıksız: küçük yazılım tarayıcı + PNG kodlayıcı).
// Çıktı: public/icons/{icon-192,icon-512,maskable-512,apple-touch-icon-180}.png
//   node tools/pwa-ikonlar.mjs          → üretir
//   node tools/pwa-ikonlar.mjs --check  → dosyalar güncel mi (bayt bayt) denetler; değilse çıkış kodu 1
// Maskelenebilir ikon (W3C Web App Manifest "maskable"): tam taşan arka plan, simge %80 güvenli bölgede (r = 0,4·boy).
// Apple dokunmatik ikonu saydamlık içermez (iOS köşeleri kendisi yuvarlar).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'public', 'icons');

// favicon.svg (viewBox 0 0 64) ile aynı geometri
const BG = [0x1f, 0x6f, 0xeb];
const BOLT = { color: [0xff, 0xd2, 0x3f], pts: [[14, 46], [30, 14], [38, 14], [24, 40], [36, 40], [26, 54]] };
const LINES = { color: [0xff, 0xff, 0xff], w: 4, segs: [[[40, 22], [52, 22]], [[40, 30], [48, 30]], [[44, 38], [52, 38]]] };

function inRoundRect(x, y, w, h, r) {
  if (x < 0 || y < 0 || x > w || y > h) return false;
  const cx = Math.min(Math.max(x, r), w - r), cy = Math.min(Math.max(y, r), h - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}
function inPoly(x, y, pts) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
function nearSeg(x, y, [[ax, ay], [bx, by]], r) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return (x - ax - t * dx) ** 2 + (y - ay - t * dy) ** 2 <= r * r;
}

/** Bir örnek noktasının rengi (tasarım koordinatı) → [r,g,b,a] ya da null */
function sample(u, v, { rounded, glyphScale }) {
  const bg = rounded ? inRoundRect(u, v, 64, 64, 14) : (u >= 0 && v >= 0 && u <= 64 && v <= 64);
  if (!bg) return null;
  // simge 32,32 çevresinde ölçeklenir
  const gx = 32 + (u - 32) / glyphScale, gy = 32 + (v - 32) / glyphScale;
  for (const s of LINES.segs) if (nearSeg(gx, gy, s, LINES.w / 2)) return LINES.color;
  if (inPoly(gx, gy, BOLT.pts)) return BOLT.color;
  return BG;
}

export function render(size, opts) {
  const SS = 4;
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
      const c = sample(((x + (i + 0.5) / SS) / size) * 64, ((y + (j + 0.5) / SS) / size) * 64, opts);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const o = (y * size + x) * 4;
    if (a) { px[o] = Math.round(r / a); px[o + 1] = Math.round(g / a); px[o + 2] = Math.round(b / a); }
    px[o + 3] = Math.round((a / (SS * SS)) * 255);
  }
  return px;
}

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** RGBA → PNG (renk türü 6, süzgeç 0) */
export function encodePng(size, rgba, opaque = false) {
  const ch = opaque ? 3 : 4;
  const raw = Buffer.alloc((size * ch + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * ch + 1)] = 0;
    for (let x = 0; x < size; x++) for (let k = 0; k < ch; k++) raw[y * (size * ch + 1) + 1 + x * ch + k] = rgba[(y * size + x) * 4 + k];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = opaque ? 2 : 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

export const ICONS = [
  { file: 'icon-192.png', size: 192, rounded: true, glyphScale: 1 },
  { file: 'icon-512.png', size: 512, rounded: true, glyphScale: 1 },
  { file: 'maskable-512.png', size: 512, rounded: false, glyphScale: 0.8, opaque: true },
  { file: 'apple-touch-icon-180.png', size: 180, rounded: false, glyphScale: 0.9, opaque: true },
];

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let bad = 0;
  fs.mkdirSync(OUT, { recursive: true });
  for (const ic of ICONS) {
    const png = encodePng(ic.size, render(ic.size, ic), !!ic.opaque);
    const p = path.join(OUT, ic.file);
    if (check) {
      const same = fs.existsSync(p) && fs.readFileSync(p).equals(png);
      if (!same) { bad++; console.error('güncel değil: public/icons/' + ic.file); }
    } else { fs.writeFileSync(p, png); console.log(`public/icons/${ic.file} ${ic.size}×${ic.size} ${png.length} B`); }
  }
  process.exit(bad ? 1 : 0);
}
