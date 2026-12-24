// Yerinde düzenleyicinin ortak seçenekleri ve ekran konumu (MTEXT, MLEADER)
// SPDX-License-Identifier: GPL-3.0-or-later
export function screenOf(H, wx, wy) {
  const r = H.renderer;
  const [sx, sy] = r.toScreen(wx, wy);
  const rect = r.canvas?.getBoundingClientRect?.() || { left: 0, top: 0 };
  return [rect.left + sx, rect.top + sy];
}
function styleFont(doc, name) {
  const s = doc.textStyles?.get(String(name || 'STANDARD').toUpperCase());
  const f = s?.font || '';
  return /\.shx$/i.test(f) || !f ? 'Arial' : f.replace(/\.(ttf|otf)$/i, '');
}
const fontNames = (doc) => [...new Set([...(doc.textStyles?.values?.() || [])].map((s) => s.font).filter((f) => f && !/\.shx$/i.test(f)).map((f) => f.replace(/\.(ttf|otf)$/i, '')))];
const styleNames = (doc) => { const a = [...(doc.textStyles?.values?.() || [])].filter((s) => !s.shape && s.name).map((s) => s.name); return a.some((n) => n.toUpperCase() === 'STANDARD') ? a : ['Standard', ...a]; };
/** Yerinde düzenleyicinin ortak seçenekleri (MTEXT, MLEADER) */
export const editorOptions = (doc, style) => ({ baseFont: styleFont(doc, style), fonts: fontNames(doc), style: style || 'Standard', styles: styleNames(doc) });
