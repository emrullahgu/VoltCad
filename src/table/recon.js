// Tablo — çizgi ve yazılardan tablo modeli kurma (saf mantık). Kullanım: modeli olmayan tablo ekleri (DWG tabloları, VoltCAD'in
// eski TABLO_n blokları, ızgara biçimli bloklar) ilk düzenlemede ya da TABLOCEVIR ile gerçek tabloya döner.
// Yalnız yatay / düşey ızgara tanınır; hücrelere bölünemeyen çizim (eğik çizgi, ızgara dışı yazı) null döner — tahmin yapılmaz.
import { rgbIntToHex } from '../colors.js';
import { LW_TABLE, textWidth, cleanText } from '../geometry.js';
import { sanitizeTable, setFormat, cellFormat, edgeStyle, defaultTableStyle, MAX_ROWS, MAX_COLS, MAX_CELLS } from './model.js';
import { textPlain } from '../text/textcodes.js';
import { plainToMText, mtextPlain } from '../text/mtext.js';

const lwOf = (i) => (i == null || i === 31 || i < 0 ? -3 : i === 29 ? -1 : i === 30 ? -2 : LW_TABLE[i] ?? -3);
const colOf = (e) => (e.colorIndex === 257 && e.color != null ? rgbIntToHex(e.color) : e.colorIndex ?? 256);

/** Blok varlıkları → {T, x, y} (x, y: sol üst köşe, blok koordinatı) ya da null */
export function tableFromEntities(ents, { style = 'Standard', st = defaultTableStyle() } = {}) {
  const seg = [], texts = [], fills = [], subs = [];
  const line = (a, b, e) => { seg.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, w: lwOf(e.lineweight), c: colOf(e) }); };
  for (const e of ents || []) {
    if (!e || e.isVisible === false || e.type === 'ATTDEF') continue;
    if (e.type === 'LINE') line(e.startPoint, e.endPoint, e);
    else if (e.type === 'LWPOLYLINE') {
      const v = e.vertices || [];
      if (v.some((p) => p.bulge)) return null;
      for (let i = 1; i < v.length; i++) line(v[i - 1], v[i], e);
      if ((e.flag & 1) && v.length > 2) line(v.at(-1), v[0], e);
    } else if (e.type === 'TEXT' || e.type === 'MTEXT') { const q = textBox(e); if (q) texts.push(q); } else if (e.type === 'SOLID') fills.push(e);
    else if (e.type === 'INSERT' && e.insertionPoint) subs.push(e);
    else return null;
  }
  if (seg.length < 4) return null;
  let bx = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of seg) bx = [Math.min(bx[0], s.x1, s.x2), Math.min(bx[1], s.y1, s.y2), Math.max(bx[2], s.x1, s.x2), Math.max(bx[3], s.y1, s.y2)];
  const eps = 1e-6 * Math.max(bx[2] - bx[0], bx[3] - bx[1], 1e-9), xs = [], ys = [], H = [], V = [];
  const add = (L, v) => { if (!L.some((q) => Math.abs(q - v) <= eps)) L.push(v); };
  for (const s of seg) {
    const dx = Math.abs(s.x1 - s.x2), dy = Math.abs(s.y1 - s.y2);
    if (dx <= eps && dy <= eps) continue;
    if (dy <= eps) { H.push({ y: s.y1, a: Math.min(s.x1, s.x2), b: Math.max(s.x1, s.x2), w: s.w, c: s.c }); add(ys, s.y1); } else if (dx <= eps) { V.push({ x: s.x1, a: Math.min(s.y1, s.y2), b: Math.max(s.y1, s.y2), w: s.w, c: s.c }); add(xs, s.x1); } else return null;
    if (xs.length > MAX_COLS + 1 || ys.length > MAX_ROWS + 1) return null;
  }
  xs.sort((a, b) => a - b); ys.sort((a, b) => b - a);
  // çift çizgi (ör. başlığın altındaki ikinci çizgi) ince satır üretmesin: yazı boyunun yarısından dar aralık birleşir
  const minH = Math.min(...texts.map((q) => q.h), Infinity);
  if (Number.isFinite(minH)) { squeeze(ys, minH * 0.5); squeeze(xs, minH * 0.3); }
  const nr = ys.length - 1, nc = xs.length - 1;
  if (nr < 1 || nc < 1 || nr * nc > MAX_CELLS || nr * nc < 2) return null;
  const near = (L, v) => { let k = 0; for (let i = 1; i < L.length; i++) if (Math.abs(L[i] - v) < Math.abs(L[k] - v)) k = i; return k; };
  // kenar tabloları: h[i][c] i. yatay çizginin c. sütundaki parçası; v[j][r]
  const h = ys.map(() => new Array(nc).fill(null)), v = xs.map(() => new Array(nr).fill(null));
  for (const s of H) { const i = near(ys, s.y); for (let c = 0; c < nc; c++) if (s.a <= xs[c] + 2 * eps && s.b >= xs[c + 1] - 2 * eps) h[i][c] ||= s; }
  for (const s of V) { const j = near(xs, s.x); for (let r = 0; r < nr; r++) if (s.b >= ys[r] - 2 * eps - minGap(ys, r) && s.a <= ys[r + 1] + 2 * eps + minGap(ys, r)) v[j][r] ||= s; }
  const cellOf = (x, y) => { let r = -1, c = -1; for (let i = 0; i < nr; i++) if (y <= ys[i] + eps && y >= ys[i + 1] - eps) { r = i; break; } for (let j = 0; j < nc; j++) if (x >= xs[j] - eps && x <= xs[j + 1] + eps) { c = j; break; } return r < 0 || c < 0 ? null : [r, c]; };
  // çizgisiz komşular: aynı bölgede tek yazı varsa birleşik hücre, birden çoksa gizli kenarlık
  const own = Array.from({ length: nr }, () => new Array(nc).fill(null)), regs = [];
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    if (own[r][c]) continue;
    let c2 = c, r2 = r;
    while (c2 + 1 < nc && !v[c2 + 1][r] && !own[r][c2 + 1]) c2++;
    for (;;) { if (r2 + 1 >= nr) break; let ok = true; for (let k = c; k <= c2 && ok; k++) if (h[r2 + 1][k] || own[r2 + 1][k] || (k > c && v[k][r2 + 1])) ok = false; if (!ok) break; r2++; }
    const g = { r, c, r2, c2, tx: new Set() };
    regs.push(g);
    for (let i = r; i <= r2; i++) for (let k = c; k <= c2; k++) own[i][k] = g;
  }
  for (const q of texts) { q.cell = cellOf(q.x, q.y); if (!q.cell) return null; own[q.cell[0]][q.cell[1]].tx.add(q.cell[0] * MAX_COLS + q.cell[1]); }
  const T = { v: 1, style, nt: 1, nh: 1, rows: ys.slice(1).map((y, i) => ys[i] - y), cols: xs.slice(1).map((x, i) => x - xs[i]), cells: Array.from({ length: nr }, () => new Array(nc).fill(null)) };
  for (const g of regs) if (g.tx.size <= 1 && (g.r2 > g.r || g.c2 > g.c)) T.cells[g.r][g.c] = { ms: [g.r2 - g.r + 1, g.c2 - g.c + 1] }; else g.split = true;
  const root = (r, c) => { const g = own[r][c], k = g.split ? [r, c] : [g.r, g.c]; return (T.cells[k[0]][k[1]] ||= {}); };
  for (const s of fills) { const P = [s.corner1, s.corner2, s.corner3, s.corner4].filter(Boolean), k = cellOf(P.reduce((a, p) => a + p.x, 0) / P.length, P.reduce((a, p) => a + p.y, 0) / P.length); if (k) root(...k).bg = colOf(s); }
  texts.sort((a, b) => b.y - a.y || a.x - b.x);
  for (const q of texts) {
    const x = root(...q.cell), g = own[q.cell[0]][q.cell[1]], X1 = xs[g.split ? q.cell[1] : g.c], X2 = xs[(g.split ? q.cell[1] : g.c2) + 1];
    x.t = x.t ? x.t + '\\P' + q.t : q.t;
    if (x.h) continue;
    Object.assign(x, { h: q.h, c: q.c, st: q.st });
    if (q.rot) x.rot = q.rot;
    // yatay hizalama yazının hücredeki yerinden (tek satırlı yazılar), yoksa kendi bağlama noktasından
    const L = q.x1 - X1, Rr = X2 - q.x2, tol = 0.6 * q.h, hz = q.al ? (q.al - 1) % 3 : Math.abs(L - Rr) < tol && L > tol ? 1 : L <= Rr ? 0 : 2;
    x.al = (q.al ? Math.floor((q.al - 1) / 3) * 3 : 3) + hz + 1;
  }
  for (const s of subs) { const k = cellOf(s.insertionPoint.x, s.insertionPoint.y); if (!k) return null; const x = root(...k); if (x.t || x.blk || s.rotation) return null; const att = (s.attribs || []).filter((a) => a?.type === 'ATTRIB').map((a) => [String(a.tag || ''), String((a.text && typeof a.text === 'object' ? a.text.text : a.text) ?? '')]); x.blk = { name: s.name, k: s.xScale || 1, auto: 0, ...(att.length ? { att } : {}) }; }
  const out = sanitizeTable(T);
  if (!out) return null;
  // stilden farklı kenarlıklar hücreye yazılır
  const S = st, setB = (r, c, s, e) => { const b = edgeStyle(out, S, r, c, s), z = e ? { v: 1, w: e.w, c: e.c } : { v: 0 }; if (e ? b.v && b.w === e.w && b.c === e.c : !b.v) return; const x = (out.cells[r][c] ||= {}); x.b = { ...x.b, [s]: z }; };
  const inside = (r, c, r1, c1) => own[r][c] === own[r1][c1] && !own[r][c].split;
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) {
    setB(r, c, 't', h[r][c] || (r > 0 && inside(r, c, r - 1, c) ? STYLED : null)); if (r === nr - 1) setB(r, c, 'b', h[nr][c]);
    setB(r, c, 'l', v[c][r] || (c > 0 && inside(r, c, r, c - 1) ? STYLED : null)); if (c === nc - 1) setB(r, c, 'r', v[nc][r]);
  }
  // stille aynı olan yazı biçimleri kaldırılır (stil değişikliği tabloyu izlesin)
  const all = { r1: 0, c1: 0, r2: nr - 1, c2: nc - 1 }, plain = structuredClone(out);
  setFormat(plain, all, { h: null, al: null, c: null, st: null });
  for (let r = 0; r < nr; r++) for (let c = 0; c < nc; c++) { const x = out.cells[r][c]; if (!x) continue; const f = cellFormat(plain, S, r, c); for (const k of ['h', 'al', 'c', 'st']) if (x[k] !== undefined && (k === 'h' ? Math.abs(x.h - f.h) < 1e-9 : x[k] === f[k])) delete x[k]; if (!Object.keys(x).length) out.cells[r][c] = null; }
  return { T: out, x: xs[0], y: ys[0] };
}
const STYLED = { w: -2, c: 0 };
const minGap = (ys, r) => Math.abs(ys[r] - ys[r + 1]) * 0.1; // birleştirilen çift çizgide kısa kalan düşey parça
function squeeze(L, d) { for (let i = L.length - 1; i > 0; i--) if (Math.abs(L[i] - L[i - 1]) < d) L.splice(i === L.length - 1 && i > 1 ? i - 1 : i, 1); }

/** Yazının hücresini bulmak için ortası, yatay uçları ve biçimi */
function textBox(e) {
  if (e.type === 'TEXT') {
    const plain = textPlain(e.text || ''), h = e.textHeight, a = e.rotation || 0;
    if (!plain.trim()) return null;
    const w = textWidth(cleanText(e.text), h) * (e.xScale > 0 ? e.xScale : 1), ha = e.halign || 0, va = e.valign || 0, p = (ha || va) && e.endPoint ? e.endPoint : e.startPoint;
    const u = ha === 1 || ha === 4 ? -w / 2 : ha === 2 ? -w : 0, mid = va === 2 || ha === 4 ? 0 : va === 3 ? -h / 2 : h / 2;
    const at = (x, y) => [p.x + x * Math.cos(a) - y * Math.sin(a), p.y + x * Math.sin(a) + y * Math.cos(a)], [x, y] = at(u + w / 2, mid);
    return { x, y, x1: x - w / 2, x2: x + w / 2, h, c: colOf(e), st: e.styleName || 'Standard', t: plainToMText(plain), rot: quarter(a), al: 0 };
  }
  const plain = mtextPlain(e.text || ''), h = e.textHeight, p = e.insertionPoint;
  if (!plain.trim() || !p) return null;
  const a = e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : e.rotation || 0, al = e.attachmentPoint || 1, L = plain.split('\n');
  const w = Math.max(...L.map((s) => textWidth(s, h))), W = e.rectWidth > 0 ? Math.min(w, e.rectWidth) : w, hh = h * (1 + (Math.max(1, L.length) - 1) * 5 / 3);
  const u = [W / 2, 0, -W / 2][(al - 1) % 3], q = [-hh / 2, 0, hh / 2][Math.floor((al - 1) / 3)], x = p.x + u * Math.cos(a) - q * Math.sin(a), y = p.y + u * Math.sin(a) + q * Math.cos(a);
  return { x, y, x1: x - W / 2, x2: x + W / 2, h, c: colOf(e), st: e.styleName || 'Standard', t: e.text, rot: quarter(a), al: quarter(a) ? 5 : al };
}
const quarter = (a) => { const d = ((Math.round((a * 180) / Math.PI) % 360) + 360) % 360; return [90, 180, 270].includes(d) ? d : 0; };
