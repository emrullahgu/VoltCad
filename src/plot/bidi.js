// r5-plot: sağdan sola yazıların PDF'e yazılacak görsel sırası ve Arap harflerinin bağlamsal biçimleri (saf mantık).
// Ekran ve SVG'de bunu tarayıcı yapar; PDF glifleri olduğu gibi basar. Ayrıntı: docs/features/plot.md "Yazılar".
//   visualText(str)  → [{ch: basılacak karakter, u: kaynak metin (ToUnicode; aranabilirlik), b: biçim yazı tipinde yoksa taban harf}]
// Sıra: Unicode çift yönlü algoritmanın (UAX #9) açık yerleştirme (LRE/RLO…) dışındaki kuralları, taban yönü soldan sağa (tuvaldeki gibi).
// Biçimler: Arapça sunum biçimleri (FB50–FEFC); eşleme NFKC ayrıştırmasından kurulur. OpenType GSUB/GPOS uygulanmaz.

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u200f]/;
export const hasRtl = (s) => RTL.test(String(s ?? ''));

let FORMS = null, LAM = null;
function build() {
  FORMS = new Map(); LAM = new Map();
  const scan = (a, z) => {
    for (let c = a; c <= z;) {
      const base = String.fromCharCode(c).normalize('NFKC');
      let k = 1;
      while (k < 4 && c + k <= z && String.fromCharCode(c + k).normalize('NFKC') === base) k++;
      if (base.length === 1 && (k === 1 || k === 2 || k === 4)) FORMS.set(base, Array.from({ length: k }, (_, i) => String.fromCharCode(c + i)));
      c += k;
    }
  };
  scan(0xfb50, 0xfbb1); scan(0xfbd3, 0xfbe7); scan(0xfbfc, 0xfbff); scan(0xfe80, 0xfef4);
  for (let c = 0xfef5; c <= 0xfefc; c += 2) LAM.set(String.fromCharCode(c).normalize('NFKC'), [String.fromCharCode(c), String.fromCharCode(c + 1)]);
}
const MARK = /\p{Mn}/u;

/** Arap harflerini bağlamsal biçimlere çevirir (mantıksal sırada): [{ch, u, b}] */
export function shapeArabic(str) {
  if (!FORMS) build();
  const c = [...String(str).normalize('NFC')], out = [];
  const dual = (x) => x === '\u0640' || x === '\u200d' || FORMS.get(x)?.length === 4; // sonrakine bağlanabilir
  const right = (x) => dual(x) || FORMS.get(x)?.length === 2; // öncekine bağlanabilir
  const step = (i, d) => { let j = i + d; while (j >= 0 && j < c.length && MARK.test(c[j])) j += d; return c[j]; };
  for (let i = 0; i < c.length; i++) {
    const ch = c[i], f = FORMS.get(ch);
    if (ch === '\u200d' || ch === '\u200c' || ch === '\u200e' || ch === '\u200f') continue;
    if (!f) { out.push({ ch, u: ch }); continue; }
    const prev = f.length > 1 && dual(step(i, -1));
    if (ch === '\u0644') {
      const l = LAM.get(ch + (c[i + 1] || ''));
      if (l) { out.push({ ch: l[prev ? 1 : 0], u: ch + c[i + 1], b: ch, b2: c[i + 1] }); i++; continue; }
    }
    const next = f.length === 4 && right(step(i, 1));
    out.push({ ch: f[prev && next ? 3 : next ? 2 : prev ? 1 : 0] ?? ch, u: ch, b: ch });
  }
  return out;
}

const cls = (ch) => {
  const u = ch.codePointAt(0);
  if ((u >= 0x660 && u <= 0x669) || u === 0x66b || u === 0x66c || (u >= 0x600 && u <= 0x605)) return 'AN';
  if (u >= 0x6f0 && u <= 0x6f9) return 'EN';
  if (MARK.test(ch)) return 'NSM';
  if ((u >= 0x600 && u <= 0x7bf) || (u >= 0x860 && u <= 0x8ff) || (u >= 0xfb50 && u <= 0xfdff) || (u >= 0xfe70 && u <= 0xfefc)) return u === 0x60c ? 'CS' : 'AL';
  if ((u >= 0x590 && u <= 0x5ff) || (u >= 0x7c0 && u <= 0x85f) || (u >= 0xfb1d && u <= 0xfb4f)) return 'R';
  if (u >= 48 && u <= 57) return 'EN';
  if (ch === '+' || ch === '-') return 'ES';
  if (/[#$%°‰±€£¤¢₺]/.test(ch)) return 'ET';
  if (/[,.:/\u00a0]/.test(ch)) return 'CS';
  if (/\s/.test(ch)) return 'WS';
  return /\p{L}/u.test(ch) ? 'L' : 'ON';
};
const MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '«': '»', '»': '«', '‹': '›', '›': '‹' };

/** Biçimlenmiş ve görsel sıraya dizilmiş karakterler */
export function visualText(str) {
  if (!hasRtl(str)) return [...String(str)].map((ch) => ({ ch, u: ch }));
  const a = shapeArabic(str), n = a.length, t = a.map((x) => cls([...x.u][0]));
  let last = 'L', strong = 'L';
  for (let i = 0; i < n; i++) { if (t[i] === 'NSM') t[i] = i ? t[i - 1] : 'L'; } // W1
  for (let i = 0; i < n; i++) { if (t[i] === 'EN' && strong === 'AL') t[i] = 'AN'; else if (t[i] === 'L' || t[i] === 'R' || t[i] === 'AL') strong = t[i]; } // W2
  for (let i = 0; i < n; i++) if (t[i] === 'AL') t[i] = 'R'; // W3
  for (let i = 1; i < n - 1; i++) if ((t[i] === 'ES' && t[i - 1] === 'EN' && t[i + 1] === 'EN') || (t[i] === 'CS' && (t[i - 1] === 'EN' || t[i - 1] === 'AN') && t[i + 1] === t[i - 1])) t[i] = t[i - 1]; // W4
  for (let i = 0; i < n; i++) if (t[i] === 'ET') { let j = i; while (j < n && t[j] === 'ET') j++; if (t[i - 1] === 'EN' || t[j] === 'EN') t.fill('EN', i, j); i = j - 1; } // W5
  for (let i = 0; i < n; i++) if (t[i] === 'ES' || t[i] === 'ET' || t[i] === 'CS') t[i] = 'ON'; // W6
  for (let i = 0; i < n; i++) { if (t[i] === 'EN' && last === 'L') t[i] = 'L'; else if (t[i] === 'L' || t[i] === 'R') last = t[i]; } // W7
  const open = []; // N0: ayraç çiftleri
  for (let i = 0; i < n; i++) {
    if (t[i] !== 'ON' || !MIRROR[a[i].ch]) continue;
    if ('([{'.includes(a[i].ch)) { open.push(i); continue; }
    const k = open.findLastIndex((j) => MIRROR[a[j].ch] === a[i].ch);
    if (k < 0) continue;
    const j = open[k]; open.length = k;
    const inn = t.slice(j + 1, i), r = inn.some((x) => x === 'R' || x === 'EN' || x === 'AN');
    if (inn.includes('L') || !r) { if (inn.includes('L')) t[j] = t[i] = 'L'; continue; }
    let p = j - 1; while (p >= 0 && !['L', 'R', 'EN', 'AN'].includes(t[p])) p--;
    t[j] = t[i] = p >= 0 && t[p] !== 'L' ? 'R' : 'L';
  }
  const dir = (x) => (x === 'L' ? 'L' : x === 'R' || x === 'EN' || x === 'AN' ? 'R' : null);
  for (let i = 0; i < n; i++) if (!dir(t[i])) { let j = i; while (j < n && !dir(t[j])) j++; t.fill((i ? dir(t[i - 1]) : 'L') === 'R' && (j < n ? dir(t[j]) : 'L') === 'R' ? 'R' : 'L', i, j); i = j - 1; } // N1–N2
  const lv = t.map((x) => (x === 'R' ? 1 : x === 'L' ? 0 : 2)); // I1
  const idx = a.map((_, i) => i);
  for (let l = 2; l > 0; l--) for (let i = 0; i < n; i++) if (lv[i] >= l) { let j = i; while (j < n && lv[j] >= l) j++; idx.splice(i, j - i, ...idx.slice(i, j).reverse()); i = j; } // L2
  return idx.map((i) => (lv[i] & 1 && MIRROR[a[i].ch] ? { ch: MIRROR[a[i].ch], u: MIRROR[a[i].ch] } : a[i])); // L4; u da aynalı: ToUnicode glif başına tektir, aynı glif soldan sağa yazıda da kullanılır (okuyucu sağdan sola parçayı kendisi aynalar)
}
