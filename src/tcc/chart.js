// TCC (zaman–akım) grafiği: model, SVG (sürüklenebilir ayar tutamaklarıyla), PDF ve çizim nesneleri (DOM'suz).
// Eksen eşlemesi, PDF çizimi ve CAD nesneleri src/mvprot.js ile ortaktır (aynı görünüm).
import { inkOn } from '../chartink.js';
import { chartAxes, chartEntities, drawChartPdf, PALETTE, tickA, tickT } from '../mvprot.js';
import { PdfDoc } from '../pdfdoc.js';
import { tripModel, deviceBand, deviceLabel } from './devices.js';
import { cableOverlay, trafoOverlay, motorOverlay, ikLines } from './overlays.js';
import { tOut } from '../i18n.js';
import { dateOut, todayIso } from '../i18nout.js';

export const OVERLAY_COLORS = { cable: { hex: '#bf8700', aci: 42 }, trafo: { hex: '#a371f7', aci: 200 }, motor: { hex: '#2da44e', aci: 94 } };
const IK_COLORS = { max: { hex: '#d29922', aci: 30 }, min: { hex: '#db6d28', aci: 20 }, x: { hex: '#8b949e', aci: 8 } };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const colorOf = (dev, i) => PALETTE[(Number.isInteger(dev?.color) ? dev.color : i) % PALETTE.length];

/** Kaplama tanımı → hesaplanmış kaplama. opt.out: etiket grafiğe yazılır (belgenin çıktı dili) */
export function overlayOf(o, opt) {
  if (o.type === 'cable') return cableOverlay(o, opt);
  if (o.type === 'trafo') return trafoOverlay(o, opt);
  if (o.type === 'motor') return motorOverlay(o, opt);
  return { error: 'bilinmeyen kaplama', pts: [] };
}

/**
 * Grafik modeli (mvprot chartAxes / chartEntities / drawChartPdf ile uyumlu) + tutamaklar.
 * state: {title, Un (V), devices[], overlays[], Ik:{max, min}}; models: önceden hesaplanmış tripModel listesi (isteğe bağlı)
 */
export function tccChartModel(state, models = null, axes = null) {
  const devs = state.devices || [];
  const M = models || devs.map((d) => tripModel(d));
  const ovs = (state.overlays || []).filter((o) => o.on !== false).map((o) => ({ def: o, ov: overlayOf(o, { out: true }) })).filter((x) => !x.ov.error);
  const ik = ikLines({ Ikmax: state.Ik?.max, Ikmin: state.Ik?.min });
  // aralık
  const lo = [], hi = [];
  M.forEach((m) => { if (!m.ok) return; lo.push(m.pickLo); hi.push(m.pickHi * 20); for (const b of m.breaks || []) hi.push(b * 2); if (isFinite(m.instI)) hi.push(m.instI * 3); if (m.dataMaxI) hi.push(m.dataMaxI); if (m.ground) lo.push(m.ground.pickLo); });
  for (const { ov } of ovs) { if (ov.pts.length) { lo.push(ov.pts[0][0]); hi.push(ov.pts[ov.pts.length - 1][0]); } if (ov.inrush) hi.push(ov.inrush.I); if (ov.Ith) hi.push(ov.Ith); if (ov.Ir) lo.push(ov.Ir); }
  for (const v of ik) hi.push(v.I * 1.5);
  const fin = (a) => a.filter((v) => v > 0 && isFinite(v));
  const lmin = fin(lo).length ? Math.min(...fin(lo)) : 1, lmax = fin(hi).length ? Math.max(...fin(hi)) : 1e4;
  let I0 = 10 ** Math.floor(Math.log10(lmin * 0.7)), I1 = 10 ** Math.ceil(Math.log10(Math.max(lmax, I0 * 100)));
  if (I1 / I0 > 1e6) I1 = I0 * 1e6;
  if (axes?.I0 > 0 && axes?.I1 > axes.I0) { I0 = axes.I0; I1 = axes.I1; } // sürükleme sırasında eksenler sabit
  const T0 = 1e-3, T1 = 1e4;
  const curves = [], bands = [], marks = [], vlines = [], legend = [], handles = [];
  M.forEach((m, i) => {
    const d = devs[i], c = colorOf(d, i);
    if (!m.ok) { legend.push({ label: `${d.name}: ${m.errors[0]}`, color: c.hex, aci: c.aci }); return; }
    const b = deviceBand(m, { I0, I1, n: 200, T0, T1 });
    if (b.lo.length && b.hi.length) bands.push({ lo: b.lo, hi: b.hi, color: c.hex, id: d.id });
    for (const s of b.segsHi) curves.push({ pts: s, color: c.hex, aci: c.aci, width: 1.8, id: d.id });
    for (const s of b.segsLo) curves.push({ pts: s, color: c.hex, aci: c.aci, width: 1.1, dash: '4 3', id: d.id });
    if (b.ground) {
      if (b.ground.hi.length) curves.push({ pts: b.ground.hi, color: c.hex, aci: c.aci, width: 1.3, dash: '8 3 2 3', id: d.id, ground: true });
      if (b.ground.lo.length) curves.push({ pts: b.ground.lo, color: c.hex, aci: c.aci, width: 0.9, dash: '2 3', id: d.id, ground: true });
    }
    legend.push({ label: `${d.name}${d.locked ? ' 🔒' : ''} — ${deviceLabel(m.dev || d, { out: true })}${b.ground ? tOut(' (kesik-noktalı: G)') : ''}`, color: c.hex, aci: c.aci });
    if (!d.locked) {
      for (const hd of m.handles || []) handles.push({ ...hd, devId: d.id, color: c.hex });
      if (m.ground?.handle) handles.push({ ...m.ground.handle, devId: d.id, color: c.hex });
    }
  });
  for (const { def, ov } of ovs) {
    const c = OVERLAY_COLORS[ov.kind];
    if (ov.kind === 'cable') {
      curves.push({ pts: ov.pts, color: c.hex, aci: c.aci, width: 1.6, dash: '10 3', overlay: def.id });
      if (ov.Iz > 0) marks.push({ I: ov.Iz, t: 1000, shape: 'bar', color: c.hex, aci: c.aci, label: `Iz ${ov.Iz} A` });
      legend.push({ label: `${ov.label} — (kS/I)², t ≤ 5 s`, color: c.hex, aci: c.aci });
    } else if (ov.kind === 'trafo') {
      curves.push({ pts: ov.pts, color: c.hex, aci: c.aci, width: 1.2, dash: '3 3', overlay: def.id });
      marks.push({ I: ov.Ith, t: ov.tk, shape: 'd', color: c.hex, aci: c.aci, label: tOut('dayanım (IEC 60076-5)') });
      if (ov.inrush) marks.push({ I: ov.inrush.I, t: ov.inrush.t, shape: 'x', color: c.hex, aci: c.aci, label: tOut('ani akım {k}·Ir', { k: ov.inrush.k }) });
      marks.push({ I: ov.Ir, t: 3000, shape: 'bar', color: c.hex, aci: c.aci, label: 'Ir' });
      legend.push({ label: ov.label, color: c.hex, aci: c.aci, mark: true });
    } else if (ov.kind === 'motor') {
      curves.push({ pts: ov.pts, color: c.hex, aci: c.aci, width: 1.6, overlay: def.id });
      legend.push({ label: ov.label, color: c.hex, aci: c.aci });
    }
  }
  for (const v of ik) { const c = IK_COLORS[v.key] || IK_COLORS.x; vlines.push({ I: v.I, label: v.label, color: c.hex, aci: c.aci }); }
  return { Ub: (+state.Un > 0 ? +state.Un : 400) / 1000, I0, I1, T0, T1, curves, bands, marks, vlines, legend, handles, title: state.title || '' };
}

/** Ekran ↔ değer eşlemesi (SVG görünüm kutusu koordinatlarında) */
export function chartMapping(m, w = 760, h = 520) {
  const A = chartAxes(m, w, h);
  const lx0 = Math.log10(m.I0), lx1 = Math.log10(m.I1), lt0 = Math.log10(m.T0), lt1 = Math.log10(m.T1);
  return {
    ...A,
    invX: (px) => 10 ** (lx0 + ((px - A.ml) / (w - A.ml - A.mr)) * (lx1 - lx0)),
    invY: (py) => 10 ** (lt0 + (1 - (py - A.mt) / (h - A.mt - A.mb)) * (lt1 - lt0)),
  };
}

/** SVG; handles: true → sürüklenebilir tutamaklar (data-dev, data-param) */
export function tccChartSvg(m, { w = 760, h = 520, dark = false, handles = false } = {}) {
  const A = chartMapping(m, w, h);
  const { X, Y } = A;
  const fg = dark ? '#c9d1d9' : '#24292f', grid = dark ? '#30363d' : '#d0d7de', bg = dark ? '#0d1117' : '#ffffff';
  const P = (pts) => pts.map(([I, t]) => `${X(I).toFixed(1)},${Y(t).toFixed(1)}`).join(' ');
  const o = [`<rect x="0" y="0" width="${w}" height="${h}" fill="${bg}"/>`];
  for (const t of A.xt) o.push(`<line x1="${X(t.v).toFixed(1)}" y1="${A.mt}" x2="${X(t.v).toFixed(1)}" y2="${h - A.mb}" stroke="${grid}" stroke-width="${t.major ? 1 : 0.4}"/>`);
  for (const t of A.yt) o.push(`<line x1="${A.ml}" y1="${Y(t.v).toFixed(1)}" x2="${w - A.mr}" y2="${Y(t.v).toFixed(1)}" stroke="${grid}" stroke-width="${t.major ? 1 : 0.4}"/>`);
  for (const t of A.xt) if (t.major) o.push(`<text x="${X(t.v).toFixed(1)}" y="${h - A.mb + 14}" font-size="10" text-anchor="middle" fill="${fg}">${tickA(t.v)}</text>`);
  for (const t of A.yt) if (t.major) o.push(`<text x="${A.ml - 5}" y="${(Y(t.v) + 3).toFixed(1)}" font-size="10" text-anchor="end" fill="${fg}">${tickT(t.v)}</text>`);
  o.push(`<text x="${(A.ml + w - A.mr) / 2}" y="${h - 8}" font-size="11" text-anchor="middle" fill="${fg}">${esc(tOut('Akım [A] ({U} V)', { U: Math.round(m.Ub * 1000) }))}</text>`);
  o.push(`<text x="13" y="${(A.mt + h - A.mb) / 2}" font-size="11" text-anchor="middle" fill="${fg}" transform="rotate(-90 13 ${(A.mt + h - A.mb) / 2})">${esc(tOut('Süre [s]'))}</text>`);
  o.push(`<clipPath id="tccpa"><rect x="${A.ml}" y="${A.mt}" width="${w - A.ml - A.mr}" height="${h - A.mt - A.mb}"/></clipPath><g clip-path="url(#tccpa)">`);
  for (const b of m.bands) o.push(`<polygon points="${P([...b.lo, ...b.hi.slice().reverse()])}" fill="${b.color}" fill-opacity="0.14" stroke="none"/>`);
  for (const v of m.vlines) o.push(`<line x1="${X(v.I).toFixed(1)}" y1="${A.mt}" x2="${X(v.I).toFixed(1)}" y2="${h - A.mb}" stroke="${v.color}" stroke-width="1.4" stroke-dasharray="6 3"/>`);
  for (const c of m.curves) o.push(`<polyline points="${P(c.pts)}" fill="none" stroke="${c.color}" stroke-width="${c.width || 1.6}"${c.dash ? ` stroke-dasharray="${c.dash}"` : ''} stroke-linejoin="round"/>`);
  for (const k of m.marks) {
    const x = X(k.I), y = Y(k.t), s = 5;
    if (k.shape === 'x') o.push(`<path d="M${x - s} ${y - s}L${x + s} ${y + s}M${x - s} ${y + s}L${x + s} ${y - s}" stroke="${k.color}" stroke-width="2"/>`);
    else if (k.shape === 'd') o.push(`<path d="M${x} ${y - s - 1}L${x + s + 1} ${y}L${x} ${y + s + 1}L${x - s - 1} ${y}Z" fill="${k.color}"/>`);
    else if (k.shape === 'bar') o.push(`<line x1="${x}" y1="${y - 10}" x2="${x}" y2="${y + 10}" stroke="${k.color}" stroke-width="2"/>`);
    if (k.label) o.push(`<text x="${(x + 7).toFixed(1)}" y="${(y - 6).toFixed(1)}" font-size="10" fill="${inkOn(k.color, bg)}">${esc(k.label)}</text>`);
  }
  o.push('</g>');
  m.vlines.forEach((v, i) => o.push(`<text x="${(X(v.I) + 3).toFixed(1)}" y="${h - A.mb - 6 - i * 12}" font-size="10" fill="${inkOn(v.color, bg)}">${esc(v.label)}</text>`));
  if (handles) for (const hd of m.handles) {
    const x = X(hd.I), y = Y(hd.t);
    const cur = hd.axis === 'I' ? 'ew-resize' : 'move';
    o.push(`<g class="tcc-h" data-dev="${esc(hd.devId)}" data-param="${hd.param}" style="cursor:${cur}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="transparent"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" fill="${bg}" stroke="${hd.color}" stroke-width="2"/>`
      + `<text x="${(x + 7).toFixed(1)}" y="${(y + 14).toFixed(1)}" font-size="9" fill="${inkOn(hd.color, bg)}">${esc(hd.ground ? 'G' : hd.param === 'Isd' ? 'S' : hd.param === 'Ii' ? 'I' : 'L')}</text></g>`);
  }
  const lw = Math.min(380, w * 0.5), lx = w - A.mr - lw - 4, ly = A.mt + 4;
  if (m.legend.length) {
    o.push(`<rect x="${lx}" y="${ly}" width="${lw}" height="${m.legend.length * 14 + 8}" fill="${bg}" fill-opacity="0.85" stroke="${grid}"/>`);
    m.legend.forEach((l, i) => {
      const yy = ly + 14 + i * 14;
      o.push(l.mark ? `<path d="M${lx + 12} ${yy - 7}L${lx + 17} ${yy - 3}L${lx + 12} ${yy + 1}L${lx + 7} ${yy - 3}Z" fill="${l.color}"/>` : `<line x1="${lx + 4}" y1="${yy - 3}" x2="${lx + 20}" y2="${yy - 3}" stroke="${l.color}" stroke-width="2.2"/>`);
      o.push(`<text x="${lx + 25}" y="${yy}" font-size="10" fill="${fg}">${esc(l.label.length > 66 ? l.label.slice(0, 65) + '…' : l.label)}</text>`);
    });
  }
  if (m.title) o.push(`<text x="${A.ml + 4}" y="${A.mt + 13}" font-size="12" font-weight="600" fill="${fg}">${esc(m.title)}</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" font-family="system-ui, sans-serif">${o.join('')}</svg>`;
}

/** Tutamak sürüklemesi: ekran noktası → yeni ayar(lar) {key: value} (sınırlar: değer > 0) */
export function dragValues(hd, I, t) {
  const out = {};
  if (hd.axis === 'I' || hd.axis === 'both') out[hd.param] = I * hd.scale;
  if (hd.axis === 'both' && hd.param2) out[hd.param2] = t;
  return out;
}

/** PDF (A4 yatay): grafik + sonuç tablosu satırları ({cols, rows}) + notlar; Uint8Array döner */
export async function tccPdf(m, { title = tOut('Zaman–akım (TCC) çalışması'), header = 'VoltCAD — TCC', table = null, notes = [] } = {}) {
  const D = new PdfDoc({ W: 297, H: 210, margin: [14, 12, 14, 14], header, footer: dateOut(todayIso()), title });
  D.heading(title, 1);
  drawChartPdf(D, { ...m, legend: m.legend.map((l) => ({ ...l, label: l.label.replace(/🔒/g, tOut('(kilitli)')) })) }, { h: 128 });
  if (table && table.rows.length) D.table(table.cols, table.rows, { pt: 7.5 });
  for (const n of notes) D.para(n, 7.6, { color: '0.3 0.3 0.35', gap: 0.6 });
  return D.build();
}

/** Çizim nesneleri (LINE / LWPOLYLINE / TEXT), sol alt köşe {x, y}, boyut W×H */
export function tccEntities(m, o = {}) { return chartEntities(m, { layer: 'E-TCC', ...o }); }
