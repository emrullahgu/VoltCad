// SVG / PNG / yazdırma dışa aktarımı
import { displayModes, displayPrims } from './dispmode.js';
import { displayColor } from './colors.js';
import { CAD_SANS } from './fontstack.js';
import { isPlotLayer } from './pdf.js'; // yazdırılmayan katman kuralı (PLOT ile aynı)
import { gradientPaint, rgbArrToHex } from './hatchpat.js';
import { plotHatchSegments } from './hatchplot.js';
import { tilesOf, regionOf, regionCenter } from './layout/region.js';
import { outputNote } from './drawlimit.js'; // Ü7 O-2: sınırda kesilmiş çizimin çıktısına not basılır
import { clipInfs, infPrim } from './infline.js'; // XLINE / RAY

// XML 1.0'da geçersiz denetim karakterleri boşluk olur (yoksa SVG hiç açılmaz)
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ' ').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Çıktı kapsamı. Yalnız sonsuz doğru varsa ilk doğrunun baz noktası çevresi (sabit [0, 100] kutusu, uzaktaki doğruda boş dosya verirdi) */
export function outputExtents(doc) {
  const b = doc.extents();
  if (b) return b;
  for (const it of doc.items.values()) for (const p of it.inf && doc.isVisible(it) ? it.prims : []) { const g = p.infinite && infPrim(p); if (g) return [g.x - 50, g.y - 50, g.x + 50, g.y + 50]; }
  return [0, 0, 100, 100];
}

export function exportSvg(doc, { darkBg = false } = {}) {
  const ext = outputExtents(doc);
  const [x0, y0, x1, y1] = ext;
  const w = x1 - x0 || 1, h = y1 - y0 || 1;
  const sw = Math.max(w, h) / 1500;
  const layerCol = (n) => doc.layers.get(n)?.color || '#ffffff';
  const col = (p) => esc(p.tc || displayColor(p.color || layerCol(p.cl ?? p.layer), darkBg)); // .vcad rengi serbest metindir
  // u2-2-ole-onizleme: OLE önizlemesi gerçek renk
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${-y1} ${w} ${h}" width="${Math.round(Math.min(4000, 1600 * (w / Math.max(w, h))))}" height="${Math.round(Math.min(4000, 1600 * (h / Math.max(w, h))))}">`);
  out.push(`<rect x="${x0}" y="${-y1}" width="${w}" height="${h}" fill="${darkBg ? '#1b1f24' : '#ffffff'}"/>`);
  const byLayer = new Map(), dMode = displayModes(doc); // FILL / QTEXT
  for (const id of doc.order) {
    const it = doc.items.get(id);
    if (!(it?.bbox || it?.inf) || doc._isoHidden?.has(id)) continue; // HIDEOBJECTS
    for (const p of clipInfs(dMode ? displayPrims(it.prims, dMode, it.e?.type) : it.prims, ext)) {
      if (!doc.primVisible(p)) continue;
      if (!byLayer.has(p.layer)) byLayer.set(p.layer, []);
      byLayer.get(p.layer).push(p);
    }
  }
  const f = (v) => +v.toFixed(4);
  let gradN = 0;
  for (const [layer, prims] of byLayer) {
    out.push(`<g id="${esc(layer)}" fill="none" stroke-width="${f(sw)}" stroke-linecap="round" stroke-linejoin="round">`);
    for (const p of prims) {
      const c = col(p);
      if (p.t === 'pl') {
        const d = [];
        for (let i = 0; i < p.pts.length; i += 2) d.push(`${i ? 'L' : 'M'}${f(p.pts[i])} ${f(-p.pts[i + 1])}`);
        out.push(`<path d="${d.join('')}${p.closed ? 'Z' : ''}" stroke="${c}"/>`);
      } else if (p.t === 'fill') {
        const d = p.rings.map((r) => { const s = []; for (let i = 0; i < r.length; i += 2) s.push(`${i ? 'L' : 'M'}${f(r[i])} ${f(-r[i + 1])}`); return s.join('') + 'Z'; }).join('');
        const gp = p.gradient && gradientPaint(p.rings, p.gradient);
        if (gp) { // gradyan (kullanıcı birimi, y aşağı)
          const id = `vcg${gradN++}`, st = gp.stops.map(([t, q]) => `<stop offset="${f(Math.min(1, Math.max(0, t)))}" stop-color="${rgbArrToHex(q)}"/>`).join('');
          out.push(gp.type === 'linear' ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${f(gp.x0)}" y1="${f(-gp.y0)}" x2="${f(gp.x1)}" y2="${f(-gp.y1)}">${st}</linearGradient>` : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f(gp.cx)}" cy="${f(-gp.cy)}" r="${f(gp.r)}">${st}</radialGradient>`);
          out.push(`<path d="${d}" fill="url(#${id})" fill-rule="evenodd" stroke="none"/>`);
          continue;
        }
        if (p.hatch && p.lines?.length) { // desen: sınıra kırpılmış çizgiler (çizim genişliği 1500 mm'lik kâğıda basılıyormuş gibi seyreltilir)
          const L = plotHatchSegments(p, { k: 1 / sw, minStep: 0.25, thin: 1, minPeriod: 0.5, maxSegs: 100000 }).segs;
          if (L.length) { out.push(`<path d="${L.map(([ax, ay, bx, by]) => `M${f(ax)} ${f(-ay)}L${f(bx)} ${f(-by)}`).join('')}" stroke="${c}" stroke-width="${f(sw * 0.5)}"/>`); continue; }
        }
        out.push(`<path d="${d}" fill="${c}" fill-opacity="${p.hatch ? 0.15 : 1}" fill-rule="evenodd" stroke="none"/>`);
      } else if (p.t === 'text') {
        const anchor = p.ha === 'center' ? 'middle' : p.ha === 'right' ? 'end' : 'start';
        const base = { alphabetic: 'auto', middle: 'middle', top: 'hanging', bottom: 'text-after-edge' }[p.va] || 'auto';
        out.push(`<text x="0" y="0" transform="translate(${f(p.x)} ${f(-p.y)}) rotate(${f((-p.rot * 180) / Math.PI)})${p.obl ? ` skewX(${f((-p.obl * 180) / Math.PI)})` : ''}${p.wf && p.wf !== 1 ? ` scale(${+p.wf || 1} 1)` : ''}" font-family="${esc(p.ff || CAD_SANS)}"${p.fi ? ' font-style="italic"' : ''}${p.fb ? ' font-weight="bold"' : ''} font-size="${f(p.h / 0.716)}" text-anchor="${anchor}" dominant-baseline="${base}" fill="${c}" stroke="none">${esc(p.str)}</text>`);
      }
    }
    out.push('</g>');
  }
  const note = outputNote([doc]);
  if (note) out.push(`<text id="vc-eksik-cikti" x="${f(x0 + sw * 10)}" y="${f(-y1 + sw * 30)}" font-size="${f(sw * 24)}" font-family="sans-serif" fill="#d1242f">${esc(note)}</text>`);
  out.push('</svg>');
  return out.join('\n');
}

/** Çizimi (veya mevcut görünümü) yüksek çözünürlüklü PNG'ye çizer */
export function renderImage(renderer, { maxPx = 4000, view = null, darkBg = false, printLayout = false } = {}) {
  const doc = renderer.doc;
  let W, H, v;
  if (view) {
    const T = view === renderer.view ? tilesOf(renderer) : null, g = T ? regionOf(renderer) : [0, 0, renderer.W, renderer.H], c = T ? regionCenter(renderer) : [view.cx, view.cy]; // VPORTS: etkin bölme
    const k = Math.min(3, maxPx / Math.max(g[2], g[3]));
    W = Math.round(g[2] * k); H = Math.round(g[3] * k);
    v = { cx: c[0], cy: c[1], s: view.s * k };
  } else {
    const ext = (printLayout && renderer.layout?.limits) || outputExtents(doc);
    const w = ext[2] - ext[0] || 1, h = ext[3] - ext[1] || 1;
    const k = maxPx / Math.max(w, h);
    W = Math.max(1, Math.round(w * k * 1.04)); H = Math.max(1, Math.round(h * k * 1.04));
    v = { cx: (ext[0] + ext[2]) / 2, cy: (ext[1] + ext[3]) / 2, s: k };
  }
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  const opts = { darkBg, noSelection: true, noGrid: true, lineWidth: Math.max(1, Math.round(maxPx / 2500)) };
  if (printLayout) opts.noPlot = new Set([...doc.layers || []].filter(([n, L]) => !isPlotLayer(n, L)).map(([n]) => n)); // baskı: NoPlot / Defpoints çizilmez
  if (printLayout && renderer.layout) renderer.drawLayout(ctx, W, H, v, { ...opts, printLayout });
  else renderer.drawTo(ctx, W, H, v, opts);
  const note = outputNote([doc, renderer.layout?.paperDoc]);
  if (note) {
    const px = Math.max(12, Math.round(Math.max(W, H) / 70));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `bold ${px}px ${CAD_SANS}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = '#d1242f';
    ctx.fillText(note, px, px);
  }
  return c;
}

/** Yeni pencere açılamayınca (açılır pencere engeli, ana ekrana eklenmiş uygulama) aynı sayfadan yazdırır: yalnız .print-area basılır (style.css). */
export function printInPage(url, landscape) {
  if (typeof window.print !== 'function') return false;
  const pages = Array.isArray(url) ? url : [url];
  if (!pages.length) return false;
  document.getElementById('vcPrintArea')?.remove();
  const box = document.createElement('div');
  box.id = 'vcPrintArea';
  box.className = 'print-area';
  const st = document.createElement('style');
  st.textContent = `.print-area{display:none}
    @media print { @page { size: A3 ${landscape ? 'landscape' : 'portrait'}; margin: 8mm; }
      html,body{display:block!important;height:auto!important;overflow:visible!important;background:#fff!important}
      .print-area{display:block!important} .print-area img{display:block;margin:auto;max-width:100%;max-height:98vh;object-fit:contain}
      .print-area img + img{break-before:page} }`;
  let pending = pages.length;
  const cleanup = () => setTimeout(() => box.remove(), 1000);
  window.addEventListener('afterprint', cleanup, { once: true });
  box.append(st);
  document.body.append(box);
  for (const src of pages) {
    const img = document.createElement('img');
    img.alt = '';
    img.onload = () => {
      if (--pending === 0) setTimeout(() => window.print(), 50);
    };
    img.onerror = () => { pending = -1; box.remove(); };
    box.append(img);
    img.src = src;
  }
  return true;
}

export function printCanvas(canvas, title) {
  const url = canvas.toDataURL('image/png');
  if (!url.startsWith('data:image/png')) return false;
  const landscape = canvas.width >= canvas.height;
  const w = window.open('', '_blank');
  if (!w) return printInPage(url, landscape);
  const d = w.document;
  d.title = title;
  const st = d.createElement('style');
  st.textContent = `@page { size: A3 ${landscape ? 'landscape' : 'portrait'}; margin: 8mm; }
    html,body{margin:0;height:100%} body{display:grid;place-items:center}
    img{max-width:100%;max-height:100vh;object-fit:contain}`;
  d.head.appendChild(st);
  const img = d.createElement('img');
  img.onload = () => setTimeout(() => w.print(), 150);
  img.src = url;
  d.body.appendChild(img);
  return true;
}
