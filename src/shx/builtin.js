// Yerleşik tek çizgili (stroke) yazı tipi — VoltCAD'e özgü, bu depoda elle tasarlandı (GPL-3.0-or-later, VoltCAD ile
// aynı lisans). Autodesk SHX dosyaları (txt, simplex, romans …) tescillidir ve dağıtılmaz; kullanıcının SHX dosyası
// yoksa SHX stilleri bu yazı tipiyle çizilir. Saf mantık, DOM yok.
//
// Izgara: büyük harf yüksekliği 12 birim (above), küçük harf x-yüksekliği 8, alt uzantı 4 (below).
// Glif biçimi: '|' ile ayrılmış çizgiler; her çizgi boşlukla ayrılmış "x,y" noktaları ya da yay belirteci
// "@cx,cy,rx,ry,a0,a1" (derece; a1 < a0 ise saat yönünde). İlerleme: verilmezse en sağ x + 3.
// Kapsam: ASCII 32–126, Türkçe harfler, °, ±, ⌀/Ø ve birleşik işaretli Latin harfleri (NFD ayrıştırması:
// taban harf + aksan çizgileri — é, â, ñ, å, č …). Tanımsız karakter '?' ile çizilir.

export const BUILTIN_NAME = 'voltcad-stroke';
const ABOVE = 12, BELOW = 4;

// [ilerleme (null = otomatik), çizgiler]
const G = {
  ' ': [8, ''],
  '!': [4, '1,12 1,3.5|1,0 1,0.8'],
  '"': [6.5, '1,12 1,9|3.5,12 3.5,9'],
  '#': [null, '2,0 3.5,12|5.5,0 7,12|0.5,4 8,4|1,8 8.5,8'],
  '$': [null, '@4,9,4,3,20,270 @4,3,4,3,90,-160|4,13.5 4,-1.5'],
  '%': [null, '0,0 9,12|@2,10,2,2,0,360|@7,2,2,2,0,360'],
  '&': [null, '8.5,0 1.5,8 @3.5,10,2,2,210,-30 1,3 @3.5,2.5,3,2.5,170,360 8,5'],
  "'": [3.5, '1,12 1,9'],
  '(': [6, '@5,6,4,8,120,240'],
  ')': [6, '@-1,6,4,8,60,-60'],
  '*': [null, '3,12 3,6|0.5,10.5 5.5,7.5|5.5,10.5 0.5,7.5'],
  '+': [null, '4,1 4,9|0,5 8,5'],
  ',': [4, '1,0.8 1,0 0,-2'],
  '-': [10, '0.5,5 7,5'],
  '.': [4, '1,0 1,0.8'],
  '/': [null, '0,-1 7,13'],
  '0': [null, '@3.5,6,3.5,6,0,360|1,2 6,10'],
  '1': [null, '1.5,9.5 4,12 4,0'],
  '2': [null, '@3.5,8.5,3.5,3.5,160,-30 0,0 7,0'],
  '3': [null, '@3.5,9,3,3,150,-90 @3.5,3,3.5,3,90,-150'],
  '4': [null, '5,0 5,12 0,3.5 7.5,3.5'],
  '5': [null, '6.5,12 1,12 0.5,7 @3.5,4,3.5,4,120,-150'],
  '6': [null, '@3.5,6,3.5,6,60,270 @3.5,3.75,3.5,3.75,270,630'],
  '7': [null, '0,12 7,12 2.5,0'],
  '8': [null, '@3.5,9,3,3,0,360|@3.5,3,3.5,3,0,360'],
  '9': [null, '@3.5,8.25,3.5,3.75,0,360 7,6 @3.5,6,3.5,6,0,-120'],
  ':': [4, '1,8 1,7.2|1,0.8 1,0'],
  ';': [4, '1,8 1,7.2|1,0.8 1,0 0,-2'],
  '<': [null, '8,9 0,5 8,1'],
  '=': [null, '0,7 8,7|0,3 8,3'],
  '>': [null, '0,9 8,5 0,1'],
  '?': [null, '@3.5,8.5,3.5,3.5,165,-60 3.5,3.5|3.5,0 3.5,0.8'],
  '@': [null, '@5,6,2.5,3,0,360|7.5,9 7.5,4 8.5,3 10,3.5 11,6 @6,6,5,6,0,320'],
  A: [null, '0,0 4,12 8,0|1.5,4.5 6.5,4.5'],
  B: [null, '0,0 0,12 5,12 @5,9,3,3,90,-90 0,6|5,6 @5,3,3,3,90,-90 0,0'],
  C: [null, '@4.5,6,4.5,6,40,320'],
  D: [null, '0,0 0,12 3,12 @3,6,5,6,90,-90 0,0'],
  E: [null, '8,12 0,12 0,0 8,0|0,6 5,6'],
  F: [null, '8,12 0,12 0,0|0,6 5,6'],
  G: [null, '@4.5,6,4.5,6,45,350 5.5,5'],
  H: [null, '0,0 0,12|8,0 8,12|0,6 8,6'],
  I: [4, '1,0 1,12'],
  J: [null, '6,12 6,3 @3,3,3,3,0,-180'],
  K: [null, '0,0 0,12|8,12 0,4|2.8,6.5 8,0'],
  L: [null, '0,12 0,0 7,0'],
  M: [null, '0,0 0,12 5,0 10,12 10,0'],
  N: [null, '0,0 0,12 8,0 8,12'],
  O: [null, '@4.5,6,4.5,6,0,360'],
  P: [null, '0,0 0,12 5,12 @5,9,3,3,90,-90 0,6'],
  Q: [null, '@4.5,6,4.5,6,0,360|5,3 9,-1'],
  R: [null, '0,0 0,12 5,12 @5,9,3,3,90,-90 0,6|5,6 8,0'],
  S: [null, '@4,9,4,3,20,270 @4,3,4,3,90,-160'],
  T: [null, '0,12 8,12|4,12 4,0'],
  U: [null, '0,12 0,4 @4,4,4,4,180,360 8,12'],
  V: [null, '0,12 4,0 8,12'],
  W: [null, '0,12 2.5,0 5,9 7.5,0 10,12'],
  X: [null, '0,12 8,0|0,0 8,12'],
  Y: [null, '0,12 4,6 8,12|4,6 4,0'],
  Z: [null, '0,12 8,12 0,0 8,0'],
  '[': [6, '4,13 1,13 1,-1 4,-1'],
  '\\': [null, '0,13 7,-1'],
  ']': [6, '0,13 3,13 3,-1 0,-1'],
  '^': [null, '0,8 4,12 8,8'],
  _: [null, '0,-2 9,-2'],
  '`': [5, '0,12 2,10'],
  a: [null, '@3.5,4,3.5,4,0,360|7,8 7,0'],
  b: [null, '0,12 0,0|@3.5,4,3.5,4,0,360'],
  c: [null, '@3.5,4,3.5,4,40,320'],
  d: [null, '7,12 7,0|@3.5,4,3.5,4,0,360'],
  e: [null, '0,4 7,4 @3.5,4,3.5,4,0,320'],
  f: [7, '5.5,12 @4,10.5,1.5,1.5,90,180 2.5,0|0.5,8 5,8'],
  g: [null, '@3.5,4,3.5,4,0,360|7,8 7,-1 @3.5,-1,3.5,3,0,-160'],
  h: [null, '0,12 0,0|0,5 @3.5,5,3.5,3,180,0 7,0'],
  i: [4, '1,0 1,8|1,11 1,11.8'],
  j: [5, '2.5,8 2.5,-2 @1,-2,1.5,2,0,-150|2.5,11 2.5,11.8'],
  k: [null, '0,12 0,0|6.5,8 0,2.8|2.2,4.6 7,0'],
  l: [4, '1,12 1,0'],
  m: [null, '0,8 0,0|0,5 @2.75,5.5,2.75,2.5,180,0 5.5,0|5.5,5.5 @8.25,5.5,2.75,2.5,180,0 11,0'],
  n: [null, '0,8 0,0|0,5 @3.5,5,3.5,3,180,0 7,0'],
  o: [null, '@3.5,4,3.5,4,0,360'],
  p: [null, '0,8 0,-4|@3.5,4,3.5,4,0,360'],
  q: [null, '7,8 7,-4|@3.5,4,3.5,4,0,360'],
  r: [null, '0,8 0,0|0,4.5 @4,4.5,4,3.5,180,70'],
  s: [null, '@3.2,6,3,2,20,270 @3.2,2,3.2,2,90,-160'],
  t: [null, '2,11 2,1.5 @3.5,1.5,1.5,1.5,180,270 5,0|0,8 5,8'],
  u: [null, '0,8 0,3 @3.5,3,3.5,3,180,360|7,8 7,0'],
  v: [null, '0,8 3.5,0 7,8'],
  w: [null, '0,8 2.5,0 5,6.5 7.5,0 10,8'],
  x: [null, '0,8 7,0|0,0 7,8'],
  y: [null, '0,8 3.5,0|7,8 3.5,0 2,-3.5 0.5,-4'],
  z: [null, '0,8 7,8 0,0 7,0'],
  '{': [7.5, '4.5,13 3.5,13 2.5,12 2.5,7.5 1,6 2.5,4.5 2.5,0 3.5,-1 4.5,-1'],
  '|': [4, '1,13 1,-1'],
  '}': [7.5, '0,13 1,13 2,12 2,7.5 3.5,6 2,4.5 2,0 1,-1 0,-1'],
  '~': [null, '0,5 1,6.5 2.5,7 5,5.5 6.5,5 8,6.5'],
  '\u00b0': [6, '@2,10,2,2,0,360'], // °
  '\u00b1': [null, '4,3 4,11|0,7 8,7|0,1 8,1'], // ±
  '\u00d8': [null, '@4.5,6,4.5,6,0,360|-0.5,-1 9.5,13'], // Ø
  '\u00f8': [null, '@3.5,4,3.5,4,0,360|-0.5,-1 7.5,9'], // ø
  '\u2300': [null, '@4.5,6,4.5,6,0,360|-0.5,-1 9.5,13'], // ⌀ çap işareti
  '\u0131': [4, '1,0 1,8'], // ı
  '\u00b5': [null, '0,8 0,-4|0,3 @3.5,3,3.5,3,180,360|7,8 7,0'], // µ
  '\u00b2': [5, '@2,10.5,1.5,1.5,160,-30 0.5,8 3.5,8'], // ²
  '\u00b3': [5, '@2,11,1.25,1,150,-90 @2,9,1.5,1,90,-150'], // ³
  '\u00d7': [null, '1,2 7,8|1,8 7,2'], // ×
  '\u20ac': [null, '@5,6,4.5,6,40,320|0,7 6,7|0,5 6,5'], // €
  '\u2264': [null, '8,10 0,6.5 8,3|0,1 8,1'], // ≤
  '\u2265': [null, '0,10 8,6.5 0,3|0,1 8,1'], // ≥
  '\u2126': [null, '0,0 3,0 @4.5,6.5,4.5,5.5,-110,290 6,0 9,0'], // Ω
  '\u03a9': [null, '0,0 3,0 @4.5,6.5,4.5,5.5,-110,290 6,0 9,0'], // Ω (Yunanca)
  '\u0394': [null, '0,0 4.5,12 9,0 0,0'], // Δ
  '\u03c6': [null, '@3.5,4,3.5,4,0,360|3.5,10 3.5,-4'], // φ
};

// Birleşik işaretler (NFD): taban glifin yatay ortasına ve üst kenarına (büyük harf 12, küçük harf 8) göre
const MARKS = {
  '\u0300': '-1,3.5 1,1.5', // grave
  '\u0301': '-1,1.5 1,3.5', // acute
  '\u0302': '-2,1.5 0,3.5 2,1.5', // circumflex
  '\u0303': '-2.5,2 -1.5,3 0,2.5 1.5,2 2.5,3', // tilde
  '\u0304': '-2,2.5 2,2.5', // macron
  '\u0306': '@0,3.2,2,1.5,180,360', // breve
  '\u0307': '0,2 0,2.8', // dot above
  '\u0308': '-1.8,2 -1.8,2.8|1.8,2 1.8,2.8', // diaeresis
  '\u030a': '@0,2.75,1.25,1.25,0,360', // ring
  '\u030b': '-2,1.5 -0.5,3.5|0.5,1.5 2,3.5', // double acute
  '\u030c': '-2,3.5 0,1.5 2,3.5', // caron
};
const BELOW_MARKS = {
  '\u0327': '0,0 1,-1.5 -1,-3', // cedilla
  '\u0328': '0,0 @1,-1.5,1,1.5,180,300', // ogonek
};

const D2R = Math.PI / 180;
function parseStrokes(src, ox = 0, oy = 0) {
  const paths = [];
  if (!src) return paths;
  for (const stroke of src.split('|')) {
    const pts = [];
    // ardışık yinelenen nokta atılır (çizgi sonu = yay başı)
    const push = (x, y) => { const n = pts.length; if (n >= 2 && Math.abs(pts[n - 2] - x) < 1e-9 && Math.abs(pts[n - 1] - y) < 1e-9) return; pts.push(x, y); };
    for (const tok of stroke.trim().split(/\s+/)) {
      if (!tok) continue;
      if (tok[0] === '@') {
        const [cx, cy, rx, ry, a0, a1] = tok.slice(1).split(',').map(Number);
        const sweep = a1 - a0;
        const n = Math.max(2, Math.ceil(Math.abs(sweep) / 15));
        for (let k = 0; k <= n; k++) {
          const a = (a0 + (sweep * k) / n) * D2R;
          push(ox + cx + rx * Math.cos(a), oy + cy + ry * Math.sin(a));
        }
      } else {
        const [x, y] = tok.split(',').map(Number);
        push(ox + x, oy + y);
      }
    }
    if (pts.length >= 4) paths.push(pts);
  }
  return paths;
}

function bounds(paths) {
  let x0 = Infinity, x1 = -Infinity;
  for (const p of paths) for (let i = 0; i < p.length; i += 2) { if (p[i] < x0) x0 = p[i]; if (p[i] > x1) x1 = p[i]; }
  return x0 === Infinity ? [0, 0] : [x0, x1];
}

const cache = new Map();
function baseGlyph(ch) {
  const d = G[ch];
  if (!d) return null;
  const paths = parseStrokes(d[1]);
  const adv = d[0] != null ? d[0] : Math.round((bounds(paths)[1] + 3) * 2) / 2;
  return { paths, adv: [adv, 0] };
}

/** Karakter (kod noktası) → {paths, adv} yazı tipi birimlerinde; tanımsızsa null */
export function builtinGlyph(code) {
  if (cache.has(code)) return cache.get(code);
  const ch = String.fromCodePoint(code);
  let g = baseGlyph(ch);
  if (!g) {
    // birleşik işaretli harf: taban + işaretler (İ → I + nokta, é → e + acute …)
    const nfd = ch.normalize('NFD');
    if (nfd.length > 1) {
      let base = nfd[0];
      const marks = [...nfd.slice(1)];
      if (marks.some((m) => MARKS[m]) && (base === 'i' || base === 'j')) base = base === 'i' ? '\u0131' : base; // noktasız gövde
      const b = baseGlyph(base);
      if (b && marks.every((m) => MARKS[m] || BELOW_MARKS[m])) {
        const [x0, x1] = bounds(b.paths);
        const cx = (x0 + x1) / 2;
        const lower = base !== base.toUpperCase() && !'bdfhklt'.includes(base);
        let top = lower ? 8 : 12;
        if ('bdfhklt'.includes(base)) top = 12;
        const paths = [...b.paths];
        for (const m of marks) {
          if (MARKS[m]) { paths.push(...parseStrokes(MARKS[m], cx, top)); top += 2.5; } else paths.push(...parseStrokes(BELOW_MARKS[m], cx, 0));
        }
        g = { paths, adv: b.adv };
      }
    }
  }
  if (cache.size < 4096) cache.set(code, g);
  return g;
}

/** Ayrıştırıcıyla aynı arayüzde yazı tipi nesnesi (decodeShape, glyphFn üzerinden çağırır) */
export const BUILTIN_FONT = Object.freeze({
  kind: 'builtin', version: '1', name: BUILTIN_NAME, above: ABOVE, below: BELOW, modes: 0, encoding: 0, width: 0,
  ranges: [], defs: new Map(), names: new Map(), isFont: true, cache: new Map(),
  glyphFn: (code) => builtinGlyph(code),
});

/** Tanımlı temel karakterler (testler ve kapsam raporu için) */
export const builtinChars = () => Object.keys(G);
