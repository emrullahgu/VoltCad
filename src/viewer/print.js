// Görüntüleyici çıktısı tarayıcının yazdırma penceresine gider. Paftalar için etkin görünümü değiştirmeden çiz.
import { renderImage, printInPage } from '../exporters.js';
import { t } from '../i18n.js';
import { rasterBudget } from './pdfraster.js';

export function printViewer(host, all = false, budget = rasterBudget()) {
  const { renderer, modelDoc: doc, app } = host;
  const layouts = all ? doc.layouts : [renderer.layout];
  if (!layouts.length || (!all && !renderer.layout && !doc.items.size)) {
    host.toast(t('Yazdırılacak çizim yok'), true);
    return false;
  }
  // Yazdırma sırasında bütün sayfaların çözülmüş görüntüleri bellekte tutulabilir.
  const maxPx = Math.floor(Math.sqrt(Math.min(budget.pagePx, budget.totalPx / layouts.length)) / 1.04);
  if (maxPx < 1000) {
    host.toast(t('Bellek sınırı nedeniyle paftaları tek tek yazdırın.'), true);
    return false;
  }
  try {
    const pages = [];
    let landscape = true;
    const r = all ? Object.create(renderer) : renderer;
    renderer.imgCache ??= new Map();
    for (const sheet of layouts) {
      if (all) {
        const paperDoc = doc.paperDoc(sheet);
        r.layout = { paperDoc, viewports: sheet.viewports, limits: app.layoutLimits(sheet, paperDoc) };
      }
      const canvas = renderImage(r, { maxPx, view: r.layout ? null : renderer.view, printLayout: true });
      try {
        if ([...r.imgCache.values()].some((img) => !img.complete || !img.naturalWidth)) {
          host.toast(t('Resimler yükleniyor. Yazdırmayı tekrar deneyin.'), true);
          return false;
        }
        const src = canvas.toDataURL('image/png');
        if (!src.startsWith('data:image/png')) throw new Error('canvas');
        if (!pages.length) landscape = canvas.width >= canvas.height;
        pages.push(src);
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
    if (printInPage(pages, landscape)) return true;
  } catch (err) {
    console.warn('Yazdırma', err);
  }
  host.toast(t('Yazdırma başlatılamadı.'), true);
  return false;
}
