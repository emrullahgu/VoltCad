// r5-plot: üretilen PDF'i bağımsız okuma — dosya yapısı ve metin pdf.js (pdfjs-dist) ile, çizim yolları küçük bir işleç yorumlayıcısıyla (mm, sayfa sol-altı).
import { inflateSync } from 'node:zlib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const MM = 25.4 / 72;
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const at = (m, x, y) => [(m[0] * x + m[2] * y + m[4]) * MM, (m[1] * x + m[3] * y + m[5]) * MM];

/** pdf.js ile açar (geçersiz dosyada hata verir): {pages: [{w, h (mm), text, items: [{str, x, y, a (derece), h}]}], layers: [ad], outline} */
export async function readPdf(bytes) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0, isEvalSupported: false, stopAtErrors: true, useSystemFonts: false }), doc = await task.promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i), v = p.view, tc = await p.getTextContent(), u = p.userUnit || 1;
    await p.getOperatorList();
    pages.push({ w: (v[2] - v[0]) * MM * u, h: (v[3] - v[1]) * MM * u, u, text: tc.items.map((x) => x.str).join(''),
      items: tc.items.filter((x) => x.str.trim()).map((x) => ({ str: x.str, x: x.transform[4] * MM * u, y: x.transform[5] * MM * u, a: (Math.atan2(x.transform[1], x.transform[0]) * 180) / Math.PI, w: x.width * MM * u, h: x.height * MM * u })) });
  }
  const oc = await doc.getOptionalContentConfig().catch(() => null), layers = [];
  if (oc) for (const [, g] of oc) if (g?.name) layers.push(g.name);
  const outline = await doc.getOutline();
  await task.destroy();
  return { pages, layers, outline };
}

/** xref tablosunun gösterdiği her nesne yerinde mi; startxref doğru mu */
export function checkXref(bytes) {
  const s = Buffer.from(bytes).toString('latin1'), x = +/startxref\s+(\d+)\s+%%EOF\s*$/.exec(s)[1];
  if (s.slice(x, x + 4) !== 'xref') return 'startxref';
  const rows = s.slice(x).match(/^\d{10} \d{5} [nf]/gm);
  for (let i = 1; i < rows.length; i++) if (rows[i].endsWith('n') && !s.startsWith(`${i} 0 obj`, +rows[i].slice(0, 10))) return `nesne ${i}`;
  return null;
}

/** Sayfa içerik akışları (çözülmüş) */
export function streams(bytes) {
  const s = Buffer.from(bytes).toString('latin1'), out = [];
  for (const m of s.matchAll(/\/Type \/Page\b[^]*?\/Contents (\d+) 0 R/g)) {
    const o = s.indexOf(`\n${m[1]} 0 obj`), st = s.indexOf('stream\n', o) + 7, en = s.indexOf('endstream', st), raw = Buffer.from(s.slice(st, en), 'latin1');
    out.push(/FlateDecode/.test(s.slice(o, st)) ? inflateSync(raw).toString('latin1') : raw.toString('latin1'));
  }
  return out;
}

/** İçerik → çizilen yollar: [{op, pts: [[x, y] mm …] alt yollar, w (mm), stroke, fill, dash (mm), cap, join, oc, clip: [kutu]}] */
export function drawn(content) {
  const out = [], stack = [], re = /\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f]*>|\[[^\]]*\]|\/[^\s/[\]()<>]+|[^\s/[\]()<>]+/g;
  let g = { m: [1, 0, 0, 1, 0, 0], w: 1, stroke: '0 0 0', fill: '0 0 0', dash: [], cap: 0, join: 0, gs: '', clip: null }, args = [], path = [], oc = null, wait = false;
  for (const [tk] of content.matchAll(re)) {
    if (/^[-+.\d]/.test(tk)) { args.push(+tk); continue; }
    if (/^[/(<[]/.test(tk)) { args.push(tk); continue; }
    const a = args; args = [];
    switch (tk) {
      case 'q': stack.push({ ...g }); break;
      case 'Q': g = stack.pop(); break;
      case 'cm': g.m = mul(g.m, a); break;
      case 'w': g.w = a[0]; break;
      case 'd': g.dash = a[0].slice(1, -1).trim().split(/\s+/).filter(Boolean).map((v) => +v * MM); break;
      case 'J': g.cap = a[0]; break;
      case 'j': g.join = a[0]; break;
      case 'RG': g.stroke = a.join(' '); break;
      case 'rg': g.fill = a.join(' '); break;
      case 'gs': g.gs = a[0]; break;
      case 'BDC': oc = a[1]; break;
      case 'EMC': oc = null; break;
      case 'm': path.push([at(g.m, a[0], a[1])]); break;
      case 'l': path.at(-1).push(at(g.m, a[0], a[1])); break;
      case 'h': path.at(-1).closed = true; break;
      case 're': { const [x, y, w, h] = a; const r = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([p, q]) => at(g.m, p, q)); r.closed = true; path.push(r); break; }
      case 'W': case 'W*': wait = true; break;
      case 'n': if (wait) { g.clip = [...(g.clip || []), path]; wait = false; } path = []; break;
      case 'S': case 'f': case 'f*': out.push({ op: tk, pts: path, w: g.w * MM, stroke: g.stroke, fill: g.fill, dash: g.dash, cap: g.cap, join: g.join, gs: g.gs, oc, clip: g.clip }); path = []; break;
      default: break;
    }
  }
  if (stack.length) throw new Error('q/Q dengesiz');
  return out;
}
export const len = (p) => Math.hypot(p[1][0] - p[0][0], p[1][1] - p[0][1]);
