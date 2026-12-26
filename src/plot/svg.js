// Ü4.3 / Ü4.5 (u4-plot): pdf.js içerik akışı → SVG (vektörel). Saf mantık, DOM yok. Ayrıntı: docs/features/plot.md
// Önizleme (PREVIEW, PLOT "Önizleme…") ve işletim sistemi yazdırması (Electron webContents.print / tarayıcı
// yazdırması) aynı SVG'yi kullanır; böylece kâğıda giden, PDF dosyasıyla aynı vektörel çizimdir.
// Yalnız pdf.js'nin ürettiği işleçler tanınır: q Q cm re W W* n m l h S f f* RG rg g w d J j BT ET Tf Tm Td Tj sh.
import { svgImages, stripPlotImages } from '../raster/svgimage.js'; // Ü2.4
import { PDF_ENC } from '../pdf.js';

const REV = (() => {
  const latin = new Map(), sym = new Map(), ding = new Map();
  for (const [ch, c] of Object.entries(PDF_ENC.TR)) latin.set(c, ch);
  for (const [ch, c] of Object.entries(PDF_ENC.W1252)) if (!latin.has(c)) latin.set(c, ch);
  for (const [ch, c] of Object.entries(PDF_ENC.SYM)) if (!sym.has(c)) sym.set(c, ch);
  for (const [ch, c] of Object.entries(PDF_ENC.DING)) if (!ding.has(c)) ding.set(c, ch);
  return { latin, sym, ding };
})();

/** PDF içerik akışını belirteçlere ayırır: {t:'num'|'name'|'str'|'arr'|'op', v} */
export function tokenizeContent(src) {
  const out = [];
  const s = String(src || '');
  let i = 0;
  const n = s.length;
  const ws = (c) => c === ' ' || c === '\n' || c === '\r' || c === '\t' || c === '\f';
  const readNum = () => { const m = /^[+-]?(\d+\.?\d*|\.\d+)/.exec(s.slice(i, i + 40)); i += m[0].length; return +m[0]; };
  while (i < n) {
    const c = s[i];
    if (ws(c)) { i++; continue; }
    if (c === '%') { while (i < n && s[i] !== '\n') i++; continue; }
    if (c === '(') { // dizgi: kaçışlar ve iç içe parantez
      let depth = 1, bytes = [];
      i++;
      while (i < n && depth) {
        const ch = s[i];
        if (ch === '\\') {
          const nx = s[i + 1];
          if (/[0-7]/.test(nx)) { const m = /^[0-7]{1,3}/.exec(s.slice(i + 1, i + 4)); bytes.push(parseInt(m[0], 8) & 255); i += 1 + m[0].length; continue; }
          const esc = { n: 10, r: 13, t: 9, b: 8, f: 12 }[nx];
          bytes.push(esc ?? nx.charCodeAt(0)); i += 2; continue;
        }
        if (ch === '(') depth++;
        if (ch === ')') { depth--; if (!depth) { i++; break; } }
        bytes.push(ch.charCodeAt(0) & 255); i++;
      }
      out.push({ t: 'str', v: bytes });
      continue;
    }
    if (c === '[') { // dizi (yalnız sayılar: çizgi deseni)
      const j = s.indexOf(']', i);
      const body = s.slice(i + 1, j < 0 ? n : j).trim();
      out.push({ t: 'arr', v: body ? body.split(/\s+/).map(Number).filter(Number.isFinite) : [] });
      i = j < 0 ? n : j + 1; continue;
    }
    if (c === '/') { const m = /^\/[^\s/[\]()<>]+/.exec(s.slice(i, i + 64)); out.push({ t: 'name', v: m[0].slice(1) }); i += m[0].length; continue; }
    if (/[0-9.+-]/.test(c)) { out.push({ t: 'num', v: readNum() }); continue; }
    if (c === '<' && s[i + 1] !== '<') { // onaltılık dizgi: SvgFont (src/plot/svgfont.js) UTF-16BE metin yazar
      const j = s.indexOf('>', i), hx = s.slice(i + 1, j < 0 ? n : j).replace(/[^0-9A-Fa-f]/g, '');
      let u = ''; for (let k = 0; k + 4 <= hx.length; k += 4) u += String.fromCharCode(parseInt(hx.slice(k, k + 4), 16));
      out.push({ t: 'hex', v: { u } }); i = j < 0 ? n : j + 1; continue;
    }
    if (c === '<' || c === '>') { i++; continue; } // sözlük: pdf.js içerik akışında yok
    const m = /^[A-Za-z*'"]+/.exec(s.slice(i, i + 8));
    if (!m) { i++; continue; }
    out.push({ t: 'op', v: m[0] }); i += m[0].length;
  }
  return out;
}

// XML 1.0'da geçersiz denetim karakterleri boşluk olur (yoksa SVG hiç açılmaz)
const esc = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ').replace(/[&<>"'=()]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '=': '&#61;', '(': '&#40;', ')': '&#41;' }[c]));
const fx = (v) => (Math.abs(v) < 1e-9 ? '0' : (+v.toFixed(3)).toString());
const rgbHex = (r, g, b) => '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v * 255))).toString(16).padStart(2, '0')).join('');

/** Yazı tipi baytlarını Unicode'a çevirir (F1/F3: cp1254 + farklar, F2: Symbol, F4: ZapfDingbats) */
export function decodeText(bytes, font) {
  let out = '';
  for (const b of bytes) {
    if (font === 'F2') out += REV.sym.get(b) ?? String.fromCharCode(b);
    else if (font === 'F4') out += REV.ding.get(b) ?? String.fromCharCode(b);
    else out += REV.latin.get(b) ?? String.fromCharCode(b);
  }
  return out;
}
const FONT = { F1: 'font-family="Helvetica,Arial,sans-serif"', F3: 'font-family="Helvetica,Arial,sans-serif" font-weight="bold"', F2: 'font-family="Symbol,serif"', F4: 'font-family="ZapfDingbats,sans-serif"' };

/**
 * İçerik akışını SVG'ye çevirir. W, H: sayfa (pt). opts: {widthMm?, heightMm?, background?: '#fff' | null}
 * Dönüş SVG dizgisi (kök <svg> viewBox pt, width/height mm).
 */
export function contentToSvg(content, W, H, opts = {}) {
  const toks = tokenizeContent(content);
  const parts = [];
  const defs = [];
  let clipN = 0;
  const st = { stroke: '#000000', fill: '#000000', lw: 1, dash: '', phase: 0, cap: 'round', join: 'round' };
  const stack = []; // {st, open} open: bu q içinde açılan <g> sayısı
  let open = 0;
  let path = '', lastClip = '';
  let text = null; // {font, size, a,b,c,d,e,f, spans: []}
  const args = [];
  const uniFont = `font-family="${esc([...(opts.fontFamily || []), 'Arial', 'sans-serif'].map((x) => (/^[a-z-]+$/i.test(x) ? x : `'${x.replace(/['"\\]/g, '')}'`)).join(','))}"`;
  let gsA = null; // /GA<n>: saydamlık (n: 0–100)
  let gsM = false; // /GSmono: siyah-beyazda JPEG'i griye indiren Saturation karışımlı örtü
  const op = () => (gsA == null ? '' : ` opacity="${fx(gsA)}"`) + (gsM ? ' style="mix-blend-mode:saturation"' : '');
  const strokeAttrs = () => `fill="none" stroke="${st.stroke}" stroke-width="${fx(Math.max(st.lw, 0.01))}"${st.dash ? ` stroke-dasharray="${st.dash}"${st.phase ? ` stroke-dashoffset="${fx(st.phase)}"` : ''}` : ''} stroke-linecap="${st.cap}" stroke-linejoin="${st.join}"`;
  const flushText = () => {
    if (!text || !text.spans.length) { text = null; return; }
    const { a, b, c, d, e, f } = text.m;
    parts.push(`<text transform="matrix(${fx(a)} ${fx(b)} ${fx(c)} ${fx(d)} ${fx(e)} ${fx(f)}) scale(1,-1)" fill="${text.fill}"${op()} xml:space="preserve">${text.spans.join('')}</text>`);
    text = null;
  };
  for (const tk of toks) {
    if (tk.t !== 'op') { args.push(tk); continue; }
    const a = args.splice(0).map((x) => x.v);
    switch (tk.v) {
      case 'q': stack.push({ st: { ...st }, open, gsA, gsM }); open = 0; break;
      case 'Q': { for (let i = 0; i < open; i++) parts.push('</g>'); const fr = stack.pop(); if (fr) { Object.assign(st, fr.st); open = fr.open; gsA = fr.gsA; gsM = fr.gsM; } else open = 0; break; }
      case 'cm': parts.push(`<g transform="matrix(${a.slice(0, 6).map((v) => +(+v).toFixed(8)).join(' ')})">`); open++; break;
      case 're': { const [x, y, w, h] = a; path += `M${fx(x)} ${fx(y)}h${fx(w)}v${fx(h)}h${fx(-w)}Z`; break; }
      case 'm': path += `M${fx(a[0])} ${fx(a[1])}`; break;
      case 'l': path += `L${fx(a[0])} ${fx(a[1])}`; break;
      case 'h': path += 'Z'; break;
      case 'W': case 'W*': { const id = `c${clipN++}`; defs.push(`<clipPath id="${id}"><path d="${path}"${tk.v === 'W*' ? ' clip-rule="evenodd"' : ''}/></clipPath>`); lastClip = path; parts.push(`<g clip-path="url(#${id})">`); open++; break; }
      case 'n': path = ''; break;
      case 'S': if (path) parts.push(`<path d="${path}" ${strokeAttrs()}${op()}/>`); path = ''; break;
      case 'f': case 'F': if (path) parts.push(`<path d="${path}" fill="${st.fill}"${op()}/>`); path = ''; break;
      case 'f*': if (path) parts.push(`<path d="${path}" fill="${st.fill}" fill-rule="evenodd"${op()}/>`); path = ''; break;
      case 'RG': st.stroke = rgbHex(a[0], a[1], a[2]); break;
      case 'rg': st.fill = rgbHex(a[0], a[1], a[2]); break;
      case 'g': st.fill = rgbHex(a[0], a[0], a[0]); break;
      case 'w': st.lw = +a[0] || 0; break;
      case 'd': st.dash = Array.isArray(a[0]) && a[0].length && a[0].some((v) => v > 0) ? a[0].map(fx).join(' ') : ''; st.phase = +a[1] || 0; break;
      case 'J': st.cap = ['butt', 'round', 'square'][a[0]] || 'butt'; break;
      case 'j': st.join = ['miter', 'round', 'bevel'][a[0]] || 'miter'; break;
      case 'sh': if (lastClip) parts.push(`<path d="${lastClip}" fill="#c8c8c8" fill-rule="evenodd"${op()}/>`); break; // gradyan: düz ton yaklaşımı
      case 'gs': { const m = /^GA(\d+)$/.exec(String(a[0])); if (m) gsA = +m[1] >= 100 ? null : +m[1] / 100; else if (a[0] === 'GSmono') gsM = true; break; }
      case 'Tr': if (text) text.hidden = a[0] === 3; break; // görünmez (aranabilir) yazı yalnız PDF içindir
      case 'BT': text = { font: 'F1', size: 10, m: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, fill: st.fill, spans: [] }; break;
      case 'ET': flushText(); break;
      case 'Tf': if (text) { text.font = String(a[0] || 'F1'); text.size = +a[1] || 10; } break;
      case 'Tm': if (text) text.m = { a: a[0], b: a[1], c: a[2], d: a[3], e: a[4], f: a[5] }; break;
      case 'Td': if (text) { const m = text.m; text.m = { ...m, e: m.e + a[0] * m.a + a[1] * m.c, f: m.f + a[0] * m.b + a[1] * m.d }; } break;
      case 'Tj': if (text?.hidden) break; if (text && a[0]?.u != null) { text.fill = st.fill; text.spans.push(`<tspan ${uniFont} font-size="${fx(text.size)}" fill="${st.fill}">${esc(a[0].u)}</tspan>`); } else if (text && Array.isArray(a[0])) { text.fill = st.fill; text.spans.push(`<tspan ${FONT[text.font] || FONT.F1} font-size="${fx(text.size)}" fill="${st.fill}">${esc(decodeText(a[0], text.font))}</tspan>`); } break;
      case 'Do': if (opts.images?.has(a[0])) parts.push(gsA == null ? opts.images.get(a[0]) : `<g${op()}>${opts.images.get(a[0])}</g>`); break; // Ü2.4: birim kare (src/raster/svgimage.js)
      default: break; // bilinmeyen işleç: yok sayılır
    }
  }
  flushText();
  while (stack.length) { for (let i = 0; i < open; i++) parts.push('</g>'); open = stack.pop().open; }
  for (let i = 0; i < open; i++) parts.push('</g>');
  const wmm = opts.widthMm || (W * 25.4) / 72, hmm = opts.heightMm || (H * 25.4) / 72;
  const bg = opts.background === null ? '' : `<rect width="${fx(W)}" height="${fx(H)}" fill="${opts.background || '#ffffff'}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${fx(wmm)}mm" height="${fx(hmm)}mm" viewBox="0 0 ${fx(W)} ${fx(H)}">${defs.length ? `<defs>${defs.join('')}</defs>` : ''}${bg}<g transform="matrix(1 0 0 -1 0 ${fx(H)})">${parts.join('')}</g></svg>`;
}

/** plotPage çıktısından (pdf.js) SVG */
export function pageToSvg(page, opts = {}) {
  if (page.fontFamily && !opts.fontFamily) opts = { ...opts, fontFamily: page.fontFamily };
  if (page.images?.length && !opts.images) { const r = svgImages(page); opts = { ...opts, images: r.images }; if (r.skipped) opts.onSkipped?.(r.skipped); }
  return contentToSvg(page.content || '', page.W, page.H, opts);
}

/** Yazdırma belgesi (HTML): @page kâğıt ölçüsü, kenar boşluğu yok, betik yok (CSP) */
export function printHtml(svg, widthMm, heightMm, title = 'VoltCAD') {
  const w = fx(widthMm), h = fx(heightMm);
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:"><title>${esc(String(title).slice(0, 200))}</title>` +
    `<style>@page{size:${w}mm ${h}mm;margin:0}html,body{margin:0;padding:0;background:#fff}svg{display:block;width:${w}mm;height:${h}mm}</style></head><body>${svg}</body></html>`;
}

/** Ana süreçte / tarayıcıda yazdırılacak SVG'nin temel güvenlik denetimi (yalnız bu modülün ürettiği biçim) */
export function isSafePlotSvg(svg) {
  const s = stripPlotImages(String(svg || ''));
  return s.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && !/<script|<foreignObject|\bon[a-z]+\s*=|href\s*=|<image|<iframe|url\((?!#c\d+\))/i.test(s);
}
