// Testler için kendi ürettiğimiz küçük TrueType yazı tipi (dış dosya yok). Glifler basit kareler; 'Ä' bileşik (A + nokta).
import { writeSfnt } from '../src/ttf.js';

const be = (n, ...vals) => { // [bit, değer] çiftleri → bayt dizisi
  const out = [];
  for (let i = 0; i < vals.length; i += 2) {
    const bits = vals[i], v = vals[i + 1];
    for (let k = bits / 8 - 1; k >= 0; k--) out.push((v >>> (k * 8)) & 0xff);
  }
  return out;
};
const B = (...a) => new Uint8Array(be(0, ...a));

/** Basit glif: tek dikdörtgen kontur */
function boxGlyph(x0, y0, x1, y1) {
  const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const out = be(0, 16, 1, 16, x0, 16, y0, 16, x1, 16, y1, 16, 3, 16, 0); // nContours=1, bbox, endPts[0]=3, instrLen=0
  for (let i = 0; i < 4; i++) out.push(1); // on-curve, x/y kısa değil (16 bit)
  let px = 0, py = 0;
  for (const [x] of pts) { out.push(...be(0, 16, (x - px) & 0xffff)); px = x; }
  for (const [, y] of pts) { out.push(...be(0, 16, (y - py) & 0xffff)); py = y; }
  return out;
}
/** Bileşik glif: parçalar [gid, dx, dy] */
function compositeGlyph(parts, bbox) {
  const out = be(0, 16, 0xffff, 16, bbox[0], 16, bbox[1], 16, bbox[2], 16, bbox[3]);
  parts.forEach(([g, dx, dy], i) => {
    const flags = 0x0001 | 0x0002 | (i < parts.length - 1 ? 0x0020 : 0); // ARG_1_AND_2_ARE_WORDS | ARGS_ARE_XY_VALUES | MORE
    out.push(...be(0, 16, flags, 16, g, 16, dx & 0xffff, 16, dy & 0xffff));
  });
  return out;
}

/**
 * @param {object} o
 * @param {number} [o.fsType] OS/2 fsType (0 = gömülebilir)
 * @param {string} [o.name] PostScript adı
 */
export function makeTestFont({ fsType = 0, name = 'VoltTest-Regular' } = {}) {
  // gid: 0 .notdef, 1 boşluk, 2 A, 3 Ж, 4 ş, 5 İ, 6 中, 7 nokta (cmap'te yok; yalnız bileşik parça), 8 Ä (bileşik), 9 α
  const chars = [[0x20, 1], [0x41, 2], [0x416, 3], [0x15f, 4], [0x130, 5], [0x4e2d, 6], [0xc4, 8], [0x3b1, 9]];
  const glyphs = [boxGlyph(50, 0, 450, 700), [], boxGlyph(20, 0, 580, 700), boxGlyph(10, 0, 790, 700), boxGlyph(40, -200, 460, 500), boxGlyph(100, 0, 200, 900),
    boxGlyph(50, -80, 950, 820), boxGlyph(0, 0, 100, 100), compositeGlyph([[2, 0, 0], [7, 250, 800]], [20, 0, 580, 900]), boxGlyph(40, 0, 520, 500)];
  const adv = [500, 278, 600, 800, 500, 300, 1000, 100, 600, 560];
  const numGlyphs = glyphs.length;
  // glyf + loca (kısa biçim: uzunluklar 2'nin katı)
  const glyf = [], loca = [];
  for (const g of glyphs) { loca.push(glyf.length / 2); glyf.push(...g); if (glyf.length % 2) glyf.push(0); }
  loca.push(glyf.length / 2);
  const head = B(32, 0x00010000, 32, 0x00010000, 32, 0, 32, 0x5f0f3cf5, 16, 0x000b, 16, 1000, 32, 0, 32, 0, 32, 0, 32, 0,
    16, (-100) & 0xffff, 16, (-200) & 0xffff, 16, 1000, 16, 950, 16, 0, 16, 8, 16, 2, 16, 0, 16, 0); // indexToLocFormat=0
  const hhea = B(32, 0x00010000, 16, 800, 16, (-200) & 0xffff, 16, 0, 16, 1000, 16, 0, 16, 0, 16, 1000, 16, 1, 16, 0, 16, 0,
    16, 0, 16, 0, 16, 0, 16, 0, 16, 0, 16, numGlyphs);
  const maxp = B(32, 0x00010000, 16, numGlyphs, 16, 64, 16, 4, 16, 64, 16, 4, 16, 2, 16, 0, 16, 0, 16, 0, 16, 0, 16, 0, 16, 0, 16, 2, 16, 1);
  const hmtx = B(...adv.flatMap((a) => [16, a, 16, 0]));
  // cmap format 4 (her karakter ayrı bölüt, idDelta ile)
  const sorted = chars.slice().sort((a, b) => a[0] - b[0]);
  const segs = [...sorted.map(([c, g]) => ({ s: c, e: c, d: (g - c) & 0xffff })), { s: 0xffff, e: 0xffff, d: 1 }];
  const segX2 = segs.length * 2;
  const sub = be(0, 16, 4, 16, 16 + segs.length * 8, 16, 0, 16, segX2, 16, 2, 16, 0, 16, 0,
    ...segs.flatMap((x) => [16, x.e]), 16, 0, ...segs.flatMap((x) => [16, x.s]), ...segs.flatMap((x) => [16, x.d]), ...segs.flatMap(() => [16, 0]));
  const cmap = new Uint8Array([...be(0, 16, 0, 16, 1, 16, 3, 16, 1, 32, 12), ...sub]);
  // OS/2 v4 (96 bayt): fsType (8), sTypoAscender (68), sTypoDescender (70), sCapHeight (88)
  const os2 = new Uint8Array(96); const ov = new DataView(os2.buffer);
  ov.setUint16(0, 4); ov.setUint16(4, 400); ov.setUint16(8, fsType); ov.setInt16(68, 800); ov.setInt16(70, -200); ov.setInt16(88, 700);
  const post = B(32, 0x00030000, 32, 0, 16, 0, 16, 0, 32, 0, 32, 0, 32, 0, 32, 0, 32, 0);
  // name: platform 3 / UTF-16BE, nameID 1 ve 6
  const str = (s) => [...s].flatMap((c) => [c.charCodeAt(0) >> 8, c.charCodeAt(0) & 0xff]);
  const fam = str('VoltTest'), ps = str(name);
  const name_ = new Uint8Array([...be(0, 16, 0, 16, 2, 16, 6 + 24, 16, 3, 16, 1, 16, 0x409, 16, 1, 16, fam.length, 16, 0, 16, 3, 16, 1, 16, 0x409, 16, 6, 16, ps.length, 16, fam.length), ...fam, ...ps]);
  const cvt = B(16, 0, 16, 0);
  return writeSfnt({ head, hhea, maxp, hmtx, cmap, loca: B(...loca.flatMap((x) => [16, x])), glyf: new Uint8Array(glyf), 'OS/2': os2, post, name: name_, 'cvt ': cvt });
}
