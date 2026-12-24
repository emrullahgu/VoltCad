// Yazı dönüştürme: büyük / küçük harf (TCASE), TEXT → MTEXT (TXT2MTXT), yaslama değiştirme (JUSTIFYTEXT), ölçekleme (SCALETEXT),
// maske kutusu (TEXTMASK). Saf modül; ölçüm işlevi dışarıdan verilir. Belge: docs/features/text-editor.md
// SPDX-License-Identifier: GPL-3.0-or-later
import { parseMText, serializeMText } from './mtext.js';
import { parseText, serializeText, textPlain } from './textcodes.js';
import { layoutMText } from './mtextlayout.js';
import { justifyCodes, fitAligned } from './dtext.js';

const LETTER = /\p{L}/u, WORD = /[\p{L}\p{N}'’]/u;
/** mode: 'upper' | 'lower' | 'title' | 'sentence' | 'toggle'. Harf başına dönüştürür: uzunluk ve biçim değişmez */
export function caseMapper(mode, locale = 'tr-TR') {
  let word = false, sent = true;
  const up = (c) => { const x = c.toLocaleUpperCase(locale); return x.length === c.length ? x : c; }, lo = (c) => { const x = c.toLocaleLowerCase(locale); return x.length === c.length ? x : c; };
  return (c) => {
    let r = c;
    if (LETTER.test(c)) {
      if (mode === 'upper') r = up(c); else if (mode === 'lower') r = lo(c);
      else if (mode === 'toggle') r = c === up(c) ? lo(c) : up(c);
      else if (mode === 'title') r = word ? lo(c) : up(c);
      else { r = sent ? up(c) : lo(c); }
      sent = false;
    } else if (/[.!?\n]/.test(c)) sent = true;
    else if (/\p{N}/u.test(c)) sent = false;
    word = WORD.test(c);
    return r;
  };
}
/** Ham kodlar (%%c, alan kodu, \U+…) ve yığınlar değişmez */
export function caseText(src, mode, { mtext = false, locale } = {}) {
  const f = caseMapper(mode, locale);
  const map = (cells) => cells.map((c) => { if (c.raw != null || c.stack || c.ch.length !== 1) { for (const x of c.ch) f(x); return c; } const n = f(c.ch); return n === c.ch ? c : { ...c, ch: n }; });
  if (!mtext) { const cells = parseText(src), out = map(cells); return out.every((c, i) => c === cells[i]) ? src : serializeText(out); }
  const { cells, pp0 } = parseMText(src), out = map(cells);
  return out.every((c, i) => c === cells[i]) ? src : serializeMText(out, pp0);
}

const rotOf = (e) => (e.type === 'MTEXT' && e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : e.rotation || 0);
/** Yazının yerel kutusu: { rot, o: ekleme noktası, box: [x0, y0, x1, y1] (büyük harf kutusu), base: taban çizgisi y'si, h: çizilen yükseklik, wf: çizilen genişlik çarpanı (hizalı / sığdırılmış), sx / sy: ters / baş aşağı yazıda −1 } */
export function textFrame(e, measure, styles = null) {
  const rot = rotOf(e), h = e.textHeight || 2.5;
  if (e.type === 'MTEXT') {
    const st = styles?.get(String(e.styleName || 'STANDARD').toUpperCase());
    const L = layoutMText(e, { measure, baseH: h, wf: st?.widthFactor || 1, width: e.columnType > 0 && e.columnWidth > 0 ? e.columnWidth : e.rectWidth || 0 });
    return { rot, h, o: e.insertionPoint, box: L.box, base: L.box[1] };
  }
  const ha = e.halign || 0, va = e.valign || 0, wf = e.xScale > 0 ? e.xScale : 1, w0 = measure(textPlain(e.text), h), w = w0 * wf, sy = e.generationFlag & 4 ? -1 : 1;
  const ft = fitAligned(e, { h, wf, w: w0 }); // hizalı / sığdırılmış: çizimle aynı uç, açı ve boy
  if (ft) { // ters yazı öteki uçtan başlar
    const d = Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y), back = e.generationFlag & 2 ? d : 0;
    return { rot: ft.rot, h: ft.h, wf: ft.wf, o: { x: ft.x + back * Math.cos(ft.rot), y: ft.y + back * Math.sin(ft.rot) }, box: [0, 0, d, ft.h], base: 0, sx: back ? -1 : 1, sy };
  }
  const end = (ha || va) && e.endPoint && (e.endPoint.x || e.endPoint.y);
  const x0 = ha === 1 || ha === 4 ? -w / 2 : ha === 2 ? -w : 0, y0 = ha === 4 || va === 2 ? -h / 2 : va === 3 ? -h : va === 1 ? DESC * h : 0;
  return { rot, h, o: end ? e.endPoint : e.startPoint, box: [x0, y0, x0 + w, y0 + h], base: y0, sx: e.generationFlag & 2 ? -1 : 1, sy };
}
const DESC = 0.3; // 'alt' yaslamada taban çizgisi ile iniş çizgisi arası
const world = (F, X, Y) => { const x = X * (F.sx || 1), y = Y * (F.sy || 1); return { x: F.o.x + x * Math.cos(F.rot) - y * Math.sin(F.rot), y: F.o.y + x * Math.sin(F.rot) + y * Math.cos(F.rot), z: 0 }; };
/** Kutunun dünya köşeleri (sol alt, sağ alt, sağ üst, sol üst), m kadar büyütülmüş */
export function frameCorners(F, m = 0) {
  const [x0, y0, x1, y1] = F.box;
  return [[x0 - m, y0 - m], [x1 + m, y0 - m], [x1 + m, y1 + m], [x0 - m, y1 + m]].map(([x, y]) => { const p = world(F, x, y); return [p.x, p.y]; });
}
/** Yaslama noktası (TEXT kuralları: L / C / R taban çizgisinde, B* iniş çizgisinde) */
export function anchorPoint(e, just, measure, styles) {
  const F = textFrame(e, measure, styles), [x0, y0, x1, y1] = F.box, mt = e.type === 'MTEXT';
  const [ha, va] = justifyCodes(just), x = ha === 0 || ha === 3 || ha === 5 ? x0 : ha === 2 ? x1 : (x0 + x1) / 2;
  const y = ha === 4 || va === 2 ? (y0 + y1) / 2 : va === 3 ? y1 : va === 1 ? (mt ? y0 : F.base - DESC * F.h) : F.base;
  return world(F, x, y);
}
const AP = { TL: 1, TC: 2, TR: 3, ML: 4, MC: 5, MR: 6, BL: 7, BC: 8, BR: 9, L: 1, C: 2, R: 3, M: 5 };
/** Yaslamayı yazıyı yerinden oynatmadan değiştirir (e yerinde); uygun değilse false */
export function justifyText(e, just, measure, styles) {
  if (e.type === 'MTEXT') {
    const ap = AP[just];
    if (!ap || ap === (e.attachmentPoint || 1)) return !!ap;
    const F = textFrame(e, measure, styles), [x0, y0, x1, y1] = F.box, c = (ap - 1) % 3, r = Math.floor((ap - 1) / 3);
    e.insertionPoint = { ...e.insertionPoint, ...world(F, [x0, (x0 + x1) / 2, x1][c], [y1, (y0 + y1) / 2, y0][r]) };
    e.attachmentPoint = ap;
    return true;
  }
  const F = textFrame(e, measure, styles), [ha, va] = justifyCodes(just), z = e.startPoint?.z || 0;
  const start = { ...world(F, F.box[0], F.base), z };
  if (ha === 3 || ha === 5) { e.startPoint = start; e.endPoint = { ...world(F, F.box[2], F.base), z }; } else { const p = { ...anchorPoint(e, just, measure, styles), z }; e.startPoint = ha || va ? start : p; e.endPoint = ha || va ? (p.x || p.y ? p : { ...p, x: 1e-9 }) : { x: 0, y: 0, z: 0 }; }
  if (F.wf) { e.rotation = F.rot; e.textHeight = F.h; e.xScale = F.wf; } // eski yaslamanın çizdiği açı ve boy
  e.halign = ha; e.valign = va;
  return true;
}

/** Seçili TEXT / MTEXT nesnelerini tek MTEXT'te birleştirir. wrap: satırlar tek paragrafta sarılır; yoksa her satır ayrı paragraf */
export function textsToMText(list, { measure, wrap = false, styles = null } = {}) {
  const src = list.filter((e) => (e.type === 'TEXT' || e.type === 'MTEXT') && (e._fld || e.text)?.trim());
  if (!src.length) return null;
  const f0 = src.map((e) => ({ e, F: textFrame(e, measure, styles) })), rot = f0[0].F.rot, c = Math.cos(rot), s = Math.sin(rot);
  let X0 = Infinity, X1 = -Infinity, Y1 = -Infinity;
  for (const it of f0) {
    const P = frameCorners(it.F).map(([x, y]) => [x * c + y * s, -x * s + y * c]);
    it.x = Math.min(...P.map((p) => p[0])); it.y = Math.max(...P.map((p) => p[1]));
    X0 = Math.min(X0, it.x); X1 = Math.max(X1, ...P.map((p) => p[0])); Y1 = Math.max(Y1, it.y);
  }
  const h = f0[0].F.h;
  f0.sort((a, b) => (Math.abs(a.y - b.y) > Math.min(a.F.h, b.F.h) / 2 ? b.y - a.y : a.x - b.x));
  const first = f0[0].e, H = f0[0].F.h, cells = [];
  let pp0 = '';
  f0.forEach((it, i) => {
    const e = it.e, raw = e._fld || e.text, m = e.type === 'MTEXT' ? parseMText(raw) : { cells: parseText(raw), pp0: '' };
    const prev = f0[i - 1], same = prev && Math.abs(prev.y - it.y) <= Math.min(prev.F.h, it.F.h) / 2;
    if (!i) pp0 = m.pp0; else if (same || (wrap && !m.pp0)) cells.push({ ch: ' ', f: {} }); else cells.push({ ch: '\n', para: true, ...(m.pp0 ? { pp: m.pp0 } : {}) });
    const k = {}; // ilk yazıdan farklı yükseklik / genişlik satır içi kodla korunur
    const xs = it.F.wf || e.xScale;
    if (Math.abs(it.F.h - H) > 1e-9 * H) k.H = String(+it.F.h.toPrecision(10));
    if (e.type === 'TEXT' && xs > 0 && Math.abs(xs - (styles?.get(String(first.styleName || 'STANDARD').toUpperCase())?.widthFactor || 1)) > 1e-9) k.W = String(+xs.toPrecision(10));
    if (e.type === 'TEXT' && e.obliqueAngle) k.Q = String(+(e.obliqueAngle * 180 / Math.PI).toPrecision(10));
    for (const q of m.cells) cells.push(q.para || q.col ? q : { ...q, f: { ...k, ...q.f } });
  });
  const o = { type: 'MTEXT' };
  for (const k of ['layer', 'colorIndex', 'color', 'colorName', 'lineType', 'lineweight', 'lineTypeScale', 'transparency', 'transparencyType', 'isVisible']) if (first[k] !== undefined) o[k] = first[k];
  return { ...o, insertionPoint: { x: X0 * c - Y1 * s, y: X0 * s + Y1 * c, z: 0 }, textHeight: H, rectWidth: +((X1 - X0) * 1.02).toPrecision(12), attachmentPoint: 1, rotation: rot, styleName: first.styleName || 'Standard', lineSpacing: 1, text: serializeMText(cells, pp0) };
}
