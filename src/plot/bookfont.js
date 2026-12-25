// Rapor kitabı ve proje paketine giren PAFTALARDA Latin dışı yazılar: gereken karakterleri kapsayan sistem yazı tipi
// (src/pdftext.js sağlayıcısı) sayfa seçeneklerine bağlanır. Sayfada tek yazı tipi kullanılır; hiçbirinde bulunmayan
// karakter "?" basılır ve bildirilir. — saf mantık, DOM yok. Belge: docs/features/reports.md § Yazı tipleri
import { jobChars, missingChars } from './publish.js';
import { EmbeddedFont } from '../ttf.js';
import { pdfFontsFor, notifyMissing } from '../pdftext.js';
import { getOutLang } from '../i18n.js';
import { plotPages } from '../pdf.js';
import { registry as EXT } from '../ext-api.js';

/** Sayfalara (plotPages girdisi) gerekiyorsa yazı tipi bağlar → {font, missing} */
export async function bindDrawingFont(pages) {
  if (EXT.autoPlotFont) { // r5-plot: çizdirme kendi yazı tiplerini (gerekirse birkaçını) seçer; burada yalnız eksik karakter bildirilir
    for (const p of pages) p.opts.onMissing ??= (miss) => notifyMissing([...miss]);
    return { font: null, missing: [] };
  }
  const needed = jobChars(pages);
  if (!needed.size) return { font: null, missing: [] };
  let best = null, missing = [...needed];
  for (const f of await pdfFontsFor(needed, { lang: getOutLang() })) { const m = missingChars(f, needed); if (m.length < missing.length) { best = f; missing = m; } }
  if (missing.length) notifyMissing(missing);
  if (best) { const ef = new EmbeddedFont(best, 'FU'); for (const p of pages) { p.opts.font = ef; p.opts.fontMode = 'auto'; } }
  return { font: best, missing };
}
/** plotPages + yazı tipi: başka sayfalarla (rapor) tek PDF'te birleşebilen sayfa nesneleri */
export async function plotBookPages(pages) {
  await bindDrawingFont(pages);
  const out = await plotPages(pages), parts = out.fonts;
  if (parts.length) for (const pg of out) pg.fontParts = [...(pg.fontParts || []), ...parts];
  out.fonts = []; // yazı tipleri sayfalara bağlandı; kitabın ortak listesinde ikinci kez gömülmesin
  return out;
}
