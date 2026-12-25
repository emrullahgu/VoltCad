// Görüntüleyici çıktısı tarayıcının yazdırma penceresine gider. Paftalar için etkin görünümü değiştirmeden çiz.
import { renderImage, printInPage } from '../exporters.js';
import { t, tn } from '../i18n.js';
import { rasterBudget } from './pdfraster.js';

/** Çözülmesi süren resimleri bekler (en çok ms); ağ yok, yalnız çözme süresi. */
function settled(imgs, ms = 15000) {
  const one = (img) => new Promise((res) => { img.addEventListener('load', res, { once: true }); img.addEventListener('error', res, { once: true }); });
  let timer;
  return Promise.race([Promise.all(imgs.map(one)), new Promise((res) => { timer = setTimeout(res, ms); })]).finally(() => clearTimeout(timer));
}

/** true / false; paftada henüz çözülmemiş resim varsa söz (resimler hazır olunca basılır). */
export function printViewer(host, all = false, budget = rasterBudget(), waited = false) {
  const { renderer, modelDoc: doc, app } = host;
  const layouts = all ? doc.layouts : [renderer.layout];
  if (!layouts.length || (!all && !renderer.layout && !doc.items.size)) {
    host.toast(all && doc.items.size ? t('Çizimde pafta (layout) yok — model için Ctrl+P kullanın') : t('Yazdırılacak çizim yok'), true);
    return false;
  }
  // Yazdırma sırasında bütün sayfaların çözülmüş görüntüleri bellekte tutulabilir.
  const maxPx = Math.floor(Math.sqrt(Math.min(budget.pagePx, budget.totalPx / layouts.length)) / 1.04);
  if (maxPx < 1000) {
    host.toast(t('Bellek sınırı nedeniyle paftaları tek tek yazdırın.'), true);
    return false;
  }
  try {
    const pages = [], missing = new Set(), waiting = new Set();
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
        // Her paftanın resmi ilk çizimde istenir: ilk geçiş bütün paftaları dolaşır, sonra hepsi birlikte beklenir.
        const imgs = [...renderer.imgCache.values()];
        if (!waited) for (const img of imgs) if (!img.complete) waiting.add(img);
        if (waiting.size) continue;
        for (const img of imgs) if (!img.complete || !img.naturalWidth) missing.add(img); // bozuk resim yazdırmayı engellemez
        const src = canvas.toDataURL('image/png');
        if (!src.startsWith('data:image/png')) throw new Error('canvas');
        if (!pages.length) landscape = canvas.width >= canvas.height;
        pages.push(src);
      } finally {
        canvas.width = canvas.height = 0;
      }
    }
    if (waiting.size) {
      const sheetNow = renderer.layout, loaded = doc.layouts; // doc.load yeni bir pafta dizisi kurar: başka dosya açıldıysa anlaşılır
      return settled([...waiting]).then(() => (host.modelDoc === doc && doc.layouts === loaded && renderer.layout === sheetNow ? printViewer(host, all, budget, true) : false));
    }
    if (printInPage(pages, landscape)) {
      if (missing.size) host.toast(tn('Çizimdeki {n} resim gösterilemedi; çıktıda yeri boş olabilir.', missing.size), true);
      return true;
    }
  } catch (err) {
    console.warn('Yazdırma', err);
  }
  host.toast(t('Yazdırma başlatılamadı.'), true);
  return false;
}
