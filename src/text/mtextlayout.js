// Ü3.7 Yazı — biçimli MTEXT yerleşimi: satır kaydırma, karışık yükseklik, renk, alt/üst/üstü çizgi, yığın, paragraf
// hizalama ve basit (statik) sütunlar. Saf modül: ölçüm işlevi dışarıdan verilir (geometry.js textWidth).
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Çıktı MTEXT'in yerel çerçevesindedir (orijin ekleme noktası, x yazı yönü, y yukarı); ekleme noktası hizası
// (attachmentPoint 1–9) uygulanmıştır. Ayrıntı: docs/features/text-editor.md
import { parseMText, inlineColorRgb, explicitAlign } from './mtext.js';
import { ACI, rgbIntToHex } from '../colors.js';
import { paraProps, NO_PARA, DEFAULT_TAB } from './paraprops.js';

export const LINE_FACTOR = 1.667; // geometry.js MTEXT satır aralığı ile aynı (5/3 yaklaşık)
const STACK_SCALE = 0.7;

function heightOf(H, baseH) {
  if (H == null || H === '') return baseH;
  const s = String(H).trim();
  const v = parseFloat(s);
  if (!(v > 0)) return baseH;
  return /x$/i.test(s) ? baseH * v : v;
}
function colorOf(f) {
  const rgb = inlineColorRgb(f.c);
  if (rgb != null) return rgbIntToHex(rgb);
  const n = f.C != null ? +f.C : NaN;
  return Number.isFinite(n) && n >= 1 && n <= 255 ? ACI[n] : null; // 0 BYBLOCK / 256 BYLAYER: nesne rengi
}
function fontOf(f) {
  if (!f.f) return { ff: null, fi: null, fb: null };
  const parts = String(f.f).split('|');
  return { ff: parts[0] || null, fi: parts.includes('i1') ? true : null, fb: parts.includes('b1') ? true : null };
}
const isTol = (tok) => tok.stack?.top.startsWith('\uE000');
const keyOf = (f) => JSON.stringify([f.f, f.H, f.C, f.c, f.W, f.Q, f.L, f.O, f.K, f.A]);
const unesc = (s) => String(s).replace(/\\(.)/g, '$1');

/**
 * @param e        MTEXT ({ text, attachmentPoint, rectWidth, lineSpacing, columnCount, columnGutter })
 * @param opts     { measure(str, h) → genişlik, baseH, wf (stil genişlik çarpanı), width (sarma genişliği; 0: sarma yok) }
 *                 tol: ölçü sapma yığını (\uE000 imli): { f: yazı çarpanı (DIMTFAC), j: 0 alt, 1 orta, 2 üst (DIMTOLJ) }
 * @returns { glyphs: [{x, y, h, str, wf, color, ff, fi, fb, obl}], lines: [{pts:[x1,y1,x2,y2], color}], width, height }
 */
export function layoutMText(e, { measure, baseH = 2.5, wf = 1, width = 0, tol = null } = {}) {
  const { cells, pp0 } = parseMText(e.text || '');
  const spacing = e.lineSpacing || 1;
  // ---- sütun → paragraf → belirteç (sözcük + ardındaki boşluk; yığın tek belirteç)
  // paragraf hizası, başka bir \p kodu değiştirene kadar sonraki paragraflarda da sürer
  let al = explicitAlign(pp0) ?? null, pr = paraProps(NO_PARA, pp0);
  const next = (c) => { const x = explicitAlign(c.pp); if (x !== undefined) al = x; pr = paraProps(pr, c.pp); return { al, pr, toks: [] }; };
  const columns = [[{ al, pr, toks: [] }]];
  let cur = null;
  const para = () => columns[columns.length - 1][columns[columns.length - 1].length - 1];
  for (const c of cells) {
    if (c.para) { columns[columns.length - 1].push(next(c)); cur = null; continue; }
    if (c.col) { columns.push([next(c)]); cur = null; continue; }
    const f = c.f || {};
    if (c.stack) { para().toks.push({ stack: c.stack, f }); cur = null; continue; }
    if (c.raw != null && !c.ch) continue;
    if (c.ch === '\t') { para().toks.push({ tab: true, str: '', f }); cur = null; continue; }
    const k = keyOf(f);
    if (!cur || cur.k !== k || (cur.space && c.ch !== ' ')) { cur = { str: '', f, k, space: false }; para().toks.push(cur); }
    cur.str += c.ch;
    if (c.ch === ' ' || c.ch === '\u00a0') cur.space = c.ch === ' ';
  }
  // ---- belirteç ölçüleri
  const meas = (tok) => {
    const f = tok.f, h = heightOf(f.H, baseH), w1 = (parseFloat(f.W) > 0 ? parseFloat(f.W) : 1) * wf;
    if (isTol(tok)) { const sh = h * (tol?.f || 1); return { h, w: Math.max(measure(unesc(tok.stack.top.slice(1)), sh), measure(unesc(tok.stack.bot), sh)) * w1 + h * 0.1, wTrim: null, w1 }; }
    if (tok.stack) {
      const sh = h * STACK_SCALE, top = unesc(tok.stack.top), bot = unesc(tok.stack.bot);
      return { h, w: Math.max(measure(top, sh), measure(bot, sh)) * w1 + h * 0.1, wTrim: null, w1 };
    }
    const trimmed = tok.str.replace(/ +$/, '');
    return { h, w: measure(tok.str, h) * w1, wTrim: trimmed === tok.str ? null : measure(trimmed, h) * w1, w1 };
  };
  const colLines = columns.map((paras) => {
    const lines = [];
    for (const p of paras) {
      const ind = (first) => Math.max(0, (p.pr.l + (first ? p.pr.i : 0)) * baseH), right = Math.max(0, p.pr.r * baseH);
      const fresh = (first) => ({ toks: [], w: ind(first), h: 0, pa: p.al, x0: ind(first), right, pr: p.pr, first });
      let line = fresh(true);
      const push = (last) => { line.last = !!last; lines.push(line); line = fresh(false); };
      const limit = width > 0 ? Math.max(baseH, width - right) : Infinity;
      // sekme: sonraki durak (satır başından); c / r / d durakları sonraki sekmeye kadarki metni ortalar / sağa dayar
      const tabTo = (k) => {
        const x = line.w / baseH, l = p.pr.l, st = p.pr.t.find((q) => q.at > x + 1e-6) || (l > x + 1e-6 ? { at: l, k: 'l' } : { at: (Math.floor(x / DEFAULT_TAB + 1e-6) + 1) * DEFAULT_TAB, k: 'l' });
        let w = 0;
        if (st.k !== 'l') for (let j = k + 1; j < p.toks.length && !p.toks[j].tab; j++) { const m = meas(p.toks[j]); if (st.k === 'd' && /[.,]/.test(p.toks[j].str || '')) { const s = p.toks[j].str; w += meas({ ...p.toks[j], str: s.slice(0, s.search(/[.,]/)) }).w; break; } w += m.w; }
        return Math.max(0, st.at * baseH - (st.k === 'c' ? w / 2 : w) - line.w);
      };
      for (let k = 0; k < p.toks.length; k++) {
        const tok = p.toks[k];
        if (tok.tab) { let w = tabTo(k); if (line.toks.length && line.w + w > limit * 1.02) { push(); w = tabTo(k); } const h = heightOf(tok.f.H, baseH); line.toks.push({ tok, h, w, wTrim: null, w1: wf }); line.w += w; line.h = Math.max(line.h, h); continue; }
        const m = meas(tok);
        const wNoSpace = m.wTrim ?? m.w;
        if (line.toks.length && line.w + wNoSpace > limit * 1.02) push();
        line.toks.push({ tok, ...m });
        line.w += m.w; line.h = Math.max(line.h, m.h);
      }
      push(true);
    }
    for (const ln of lines) { if (!ln.h) ln.h = baseH; const last = ln.toks[ln.toks.length - 1]; ln.wVis = last && last.wTrim != null ? ln.w - last.w + last.wTrim : ln.w; }
    return lines;
  });
  const maxW = Math.max(0, ...colLines.flat().map((l) => l.wVis + l.right));
  const boxW = width > 0 ? width : maxW;
  const ap = e.attachmentPoint || 1;
  const col = (ap - 1) % 3, row = Math.floor((ap - 1) / 3);
  const step = (ln, prev) => { // satır taban çizgileri arası: en az / tam (73 = 2) ve paragraf aralığı
    const sp = ln.pr.s;
    const d = sp?.k === 'e' ? sp.v * baseH : (e.lineSpacingStyle === 2 ? baseH : ln.h) * LINE_FACTOR * (sp?.k === 'm' ? sp.v : spacing);
    return Math.max(d, sp?.k === 'a' ? sp.v * baseH : 0) + (ln.first ? (ln.pr.b + (prev?.pr.a || 0)) * baseH : 0);
  };
  flowColumns(colLines, e, step);
  const gutter = e.columnCount > 1 || e.columnType > 0 ? Math.max(0, e.columnGutter ?? baseH * 1.25) : 0;
  const nCols = colLines.length;
  const totalW = nCols * boxW + (nCols - 1) * gutter;
  const x0 = -totalW * [0, 0.5, 1][col];
  // ---- satır taban çizgileri (üstten aşağı) ve toplam yükseklik
  let height = 0;
  for (const lines of colLines) {
    let y = 0;
    lines.forEach((ln, i) => { y = i === 0 ? -ln.h : y - step(ln, lines[i - 1]); ln.base = y; });
    height = Math.max(height, -y);
  }
  const yOff = row === 0 ? 0 : row === 1 ? height / 2 : height;
  const glyphs = [], lines = [];
  colLines.forEach((cl, ci) => {
    const cx = x0 + ci * (boxW + gutter);
    for (const ln of cl) {
      const a = ln.pa === 'c' ? 0.5 : ln.pa === 'r' ? 1 : ln.pa ? 0 : [0, 0.5, 1][col];
      let x = cx + ln.x0 + (boxW - ln.right - ln.wVis) * a;
      const by0 = ln.base + yOff;
      // iki yana yasla (j): paragrafın son satırı dışında sözcük boşlukları açılır; dağıt (d): son satır da
      const gaps = (ln.pa === 'j' && !ln.last) || ln.pa === 'd' ? ln.toks.filter((q, i) => i < ln.toks.length - 1 && q.tok.space).length : 0;
      const extra = gaps && width > 0 ? Math.max(0, boxW - ln.right - ln.wVis) / gaps : 0;
      let g = null;
      for (const it of ln.toks) {
        if (it.tok.tab) { g = null; x += it.w; continue; }
        const by = by0 + (it.h < ln.h && it.tok.f.A != null ? (+it.tok.f.A === 1 ? (ln.h - it.h) / 2 : +it.tok.f.A === 2 ? ln.h - it.h : 0) : 0); // \A satır içi hiza
        const f = it.tok.f, color = colorOf(f), font = fontOf(f), obl = parseFloat(f.Q) ? (parseFloat(f.Q) * Math.PI) / 180 : null;
        const deco = (w) => {
          if (f.L) lines.push({ pts: [x, by - it.h * 0.25, x + w, by - it.h * 0.25], color });
          if (f.O) lines.push({ pts: [x, by + it.h * 1.25, x + w, by + it.h * 1.25], color });
          if (f.K) lines.push({ pts: [x, by + it.h * 0.5, x + w, by + it.h * 0.5], color });
        };
        if (isTol(it.tok)) {
          g = null;
          const sh = it.h * (tol?.f || 1), y0 = by + (tol?.j === 2 ? it.h - sh * 2.4 : tol?.j === 1 ? it.h / 2 - sh * 1.2 : 0);
          const base = { h: sh, wf: it.w1, color, ...font, obl };
          glyphs.push({ ...base, x: x + it.h * 0.1, y: y0 + sh * 1.4, str: unesc(it.tok.stack.top.slice(1)) }, { ...base, x: x + it.h * 0.1, y: y0, str: unesc(it.tok.stack.bot) });
          deco(it.w); x += it.w;
          continue;
        }
        if (it.tok.stack) {
          g = null;
          const st = it.tok.stack, sh = it.h * STACK_SCALE, top = unesc(st.top), bot = unesc(st.bot);
          const wt = measure(top, sh) * it.w1, wb = measure(bot, sh) * it.w1, ws = it.w - it.h * 0.1;
          const base = { h: sh, wf: it.w1, color, ...font, obl };
          if (st.kind === '#') {
            glyphs.push({ ...base, x, y: by + it.h * 0.45, str: top });
            glyphs.push({ ...base, x: x + ws - wb, y: by - it.h * 0.25, str: bot });
            lines.push({ pts: [x + ws * 0.2, by - it.h * 0.3, x + ws * 0.8, by + it.h * 1.1], color });
          } else {
            const cxs = st.kind === '/' ? (ws - wt) / 2 : 0, cxb = st.kind === '/' ? (ws - wb) / 2 : 0;
            if (top) glyphs.push({ ...base, x: x + cxs, y: by + it.h * 0.55, str: top });
            if (bot) glyphs.push({ ...base, x: x + cxb, y: by - it.h * 0.35, str: bot });
            if (st.kind === '/') lines.push({ pts: [x, by + it.h * 0.45, x + ws, by + it.h * 0.45], color });
          }
          deco(it.w);
          x += it.w;
          continue;
        }
        if (g && g.k === it.tok.k && g.h === it.h) { g.str += it.tok.str; } else {
          g = { k: it.tok.k, x, y: by, h: it.h, str: it.tok.str, wf: it.w1, color, ...font, obl };
          glyphs.push(g);
        }
        deco(it.wTrim != null && it === ln.toks[ln.toks.length - 1] ? it.wTrim : it.w);
        x += it.w;
        if (extra && it.tok.space) { x += extra; g = null; }
      }
    }
  });
  for (const g of glyphs) { delete g.k; g.str = g.str.replace(/ +$/, ''); }
  return { glyphs: glyphs.filter((g) => g.str), lines, width: totalW, height, box: [x0, yOff - height, x0 + totalW, yOff] };
}

/**
 * Yüksekliğe göre sütun akışı (columnType 1 durağan, 2 devingen): satırlar sütun yüksekliğini aşınca sonraki sütuna geçer.
 * Yükseklikler columnHeights (elle) ya da rectHeight; sütun sayısı doluysa son sütun taşar (AutoCAD gibi). \N kesmeleri korunur.
 */
function flowColumns(cols, e, step) {
  const hs = Array.isArray(e.columnHeights) ? e.columnHeights.filter((h) => h > 0) : [];
  const lim = (k) => hs[k] ?? hs[hs.length - 1] ?? (e.rectHeight > 0 ? e.rectHeight : 0);
  if (!(e.columnType > 0) || !(lim(0) > 0)) return;
  const max = e.columnType === 1 ? e.columnCount || e.columnHeightCount || Infinity : Infinity;
  for (let k = 0; k < cols.length; k++) {
    if (cols.length >= max) return;
    let y = 0;
    for (let i = 0; i < cols[k].length; i++) {
      y += i === 0 ? cols[k][0].h : step(cols[k][i], cols[k][i - 1]);
      if (i > 0 && y > lim(k) * 1.001) { cols.splice(k + 1, 0, cols[k].splice(i)); break; }
    }
  }
}
