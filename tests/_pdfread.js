// Bağımsız PDF okuyucu (pdf.js) — üretilen dosyaların geçerliliğini ve metnini sınar
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LIBERATION = path.join(root, 'node_modules', 'pdfjs-dist', 'standard_fonts', 'LiberationSans-Regular.ttf'); // src/plot/fonts/ altındakiyle aynı dosya

/** → {pages: [{w, h, text, items: [{s, x, y, w, size}]}], outline, title} */
export async function readPdf(bytes) {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = lib.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, disableFontFace: true, useSystemFonts: false, verbosity: 0, stopAtErrors: true });
  const pdf = await task.promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const pg = await pdf.getPage(i), v = pg.view, tc = await pg.getTextContent();
    const ops = await pg.getOperatorList();
    const items = tc.items.filter((x) => x.str).map((x) => ({ s: x.str, x: x.transform[4], y: x.transform[5], w: x.width, size: Math.abs(x.transform[3]) }));
    pages.push({ w: v[2], h: v[3], items, text: tc.items.map((x) => x.str + (x.hasEOL ? '\n' : '')).join(' '), images: ops.fnArray.filter((f) => f === lib.OPS.paintImageXObject).length });
    pg.cleanup();
  }
  const out = { pages, outline: await pdf.getOutline(), title: (await pdf.getMetadata()).info.Title };
  await task.destroy();
  return out;
}
/** Boşluklar sadeleştirilmiş tüm metin */
export const allText = (r) => r.pages.map((p) => p.text).join('\n').replace(/\s+/g, ' ');
