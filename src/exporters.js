// SVG / PNG / yazdırma dışa aktarımı
import { displayColor } from './colors.js';
import { CAD_SANS } from './fontstack.js';
import { gradientPaint, rgbArrToHex } from './hatchpat.js';
import { plotHatchSegments } from './hatchplot.js';
import { outputNote } from './drawlimit.js'; // Ü7 O-2: sınırda kesilmiş çizimin çıktısına not basılır

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function exportSvg(doc, { darkBg = false } = {}) {
  const ext = doc.extents() || [0, 0, 100, 100];
  const [x0, y0, x1, y1] = ext;
  const w = x1 - x0 || 1, h = y1 - y0 || 1;
  const sw = Math.max(w, h) / 1500;
  const layerCol = (n) => doc.layers.get(n)?.color || '#ffffff';
  const col = (p) => p.tc || displayColor(p.color || layerCol(p.layer), darkBg); // u2-2-ole-onizleme: OLE önizlemesi gerçek renk
  const out = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x0} ${-y1} ${w} ${h}" width="${Math.round(Math.min(4000, 1600 * (w / Math.max(w, h))))}" height="${Math.round(Math.min(4000, 1600 * (h / Math.max(w, h))))}">`);
  out.push(`<rect x="${x0}" y="${-y1}" width="${w}" height="${h}" fill="${darkBg ? '#1b1f24' : '#ffffff'}"/>`);
  const byLayer = new Map();
  for (const id of doc.order) {
    const it = doc.items.get(id);
    if (!it?.bbox) continue;
    for (const p of it.prims) {
      if (!doc.primVisible(p) || p.infinite) continue;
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
        out.push(`<text x="0" y="0" transform="translate(${f(p.x)} ${f(-p.y)}) rotate(${f((-p.rot * 180) / Math.PI)})${p.obl ? ` skewX(${f((-p.obl * 180) / Math.PI)})` : ''}${p.wf && p.wf !== 1 ? ` scale(${p.wf} 1)` : ''}" font-family="${esc(p.ff || CAD_SANS)}"${p.fi ? ' font-style="italic"' : ''}${p.fb ? ' font-weight="bold"' : ''} font-size="${f(p.h / 0.716)}" text-anchor="${anchor}" dominant-baseline="${base}" fill="${c}" stroke="none">${esc(p.str)}</text>`);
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
export function renderImage(renderer, { maxPx = 4000, view = null, darkBg = false } = {}) {
  const doc = renderer.doc;
  let W, H, v;
  if (view) {
    const k = Math.min(3, maxPx / Math.max(renderer.W, renderer.H));
    W = Math.round(renderer.W * k); H = Math.round(renderer.H * k);
    v = { cx: view.cx, cy: view.cy, s: view.s * k };
  } else {
    const ext = doc.extents() || [0, 0, 100, 100];
    const w = ext[2] - ext[0] || 1, h = ext[3] - ext[1] || 1;
    const k = maxPx / Math.max(w, h);
    W = Math.max(1, Math.round(w * k * 1.04)); H = Math.max(1, Math.round(h * k * 1.04));
    v = { cx: (ext[0] + ext[2]) / 2, cy: (ext[1] + ext[3]) / 2, s: k };
  }
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d');
  renderer.drawTo(ctx, W, H, v, { darkBg, noSelection: true, noGrid: true, lineWidth: Math.max(1, Math.round(maxPx / 2500)) });
  const note = outputNote([doc, renderer.layout?.paperDoc]);
  if (note) {
    const px = Math.max(12, Math.round(Math.max(W, H) / 70));
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = `bold ${px}px ${CAD_SANS}`; ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillStyle = '#d1242f';
    ctx.fillText(note, px, px);
  }
  return c;
}

export function printCanvas(canvas, title) {
  const url = canvas.toDataURL('image/png');
  const landscape = canvas.width >= canvas.height;
  const w = window.open('', '_blank');
  if (!w) return false;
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
