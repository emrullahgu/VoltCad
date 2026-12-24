// Web görüntüleyici: taranmış (raster) PDF sayfalarını resim olarak gösterme. Belge: docs/features/web-goruntuleyici.md
//
// PDF içe aktarıcısı (src/pdfimport2.js) yalnız vektör ve yazıyı okur; taranmış pafta boş görünürdü. Burada sayfa pdf.js ile
// tuvale çizilir ve kâğıt ölçüsünde (mm) IMAGE nesnesi olur: ölçüm, yakınlaştırma, PDF / yazdırma aynen çalışır.
// Vektör içerikli sayfada da resimler sayfanın çoğunu kaplıyorsa (tarama + vektörel damga) sayfa resmi altlık olarak eklenir.
// Bellek: çözünürlük sayfa ve toplam piksel bütçesiyle sınırlıdır; tuval her sayfadan sonra boşaltılır.
import { platform } from '../platform.js';

const PT_MM = 25.4 / 72;
const GAP_MM = 10; // sayfalar arası; src/pdfimport2.js ile aynı (vektör ve resim aynı yere gelir)
export const RASTER_LAYER = 'PDF_RESIM';

/** Cihaza göre piksel bütçesi. iOS tuvali 16 777 216 pikselle sınırlıdır; telefonda toplam da küçük tutulur. */
export function rasterBudget(mobile = ['ios', 'android'].includes(platform()) || globalThis.navigator?.deviceMemory <= 2) {
  return mobile ? { maxSide: 4096, pagePx: 8e6, totalPx: 24e6, minPx: 2e6 } : { maxSide: 8192, pagePx: 24e6, totalPx: 96e6, minPx: 3e6 };
}

/**
 * Sayfa başına çizim ölçeği (piksel / punto), en çok 300 dpi. Toplam bütçe sayfalara bölünür; sayfa başına düşen pay
 * okunur çözünürlüğün altına inecekse sondaki sayfalar çizilmez (dropped).
 * @param {{w:number, h:number}[]} pages punto
 */
export function rasterPlan(pages, b = rasterBudget()) {
  const n = Math.min(pages.length, Math.max(1, Math.floor(b.totalPx / b.minPx)));
  const share = Math.min(b.pagePx, b.totalPx / n);
  return {
    dropped: pages.length - n,
    scales: pages.slice(0, n).map(({ w, h }) => Math.min(300 / 72, b.maxSide / Math.max(w, h), Math.sqrt(share / (w * h)))),
  };
}

const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

/** Resimlerin sayfaya oranı (0…1; örtüşenler toplanır, 1'de kesilir). area: sayfanın kullanıcı uzayı alanı. */
export function imageCoverage(ops, OPS, area) {
  let m = [1, 0, 0, 1, 0, 0], sum = 0;
  const stack = [];
  const one = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].filter((x) => x != null));
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], a = ops.argsArray[i];
    if (fn === OPS.save) stack.push(m);
    else if (fn === OPS.restore) m = stack.pop() || m;
    else if (fn === OPS.transform) m = mul(m, a);
    else if (fn === OPS.paintFormXObjectBegin) { stack.push(m); if (a?.[0]) m = mul(m, a[0]); }
    else if (fn === OPS.paintFormXObjectEnd) m = stack.pop() || m;
    else if (one.has(fn)) sum += Math.abs(m[0] * m[3] - m[1] * m[2]);
  }
  return area > 0 ? Math.min(1, sum / area) : 0;
}

/** Tek renk mi (satır örnekleriyle): boş sayfa ya da çözülemeyen resim. */
function blank(cx, w, h) {
  let first = null;
  for (let y = 0; y < h; y += Math.max(1, Math.floor(h / 400))) {
    const px = new Uint32Array(cx.getImageData(0, y, w, 1).data.buffer);
    first ??= px[0];
    for (const v of px) if (v !== first) return false;
  }
  return true;
}

/**
 * Sayfaları resme çevirir.
 * @param {object} pdf pdf.js belgesi
 * @param {number[]} pages sayfa numaraları (importPdfDoc pageList: yerleşim sırası)
 * @param {object} lib pdf.js modülü
 * @param {{all?: boolean, budget?: object, canvas?: () => HTMLCanvasElement}} o all: resim oranına bakmadan bütün sayfalar
 * @returns {Promise<{entities: object[], dropped: number, blank: number, hidden: number}>} hidden: küçük resmi gösterilmeyen vektörel sayfa
 */
export async function rasterPages(pdf, pages, lib, { all = false, budget = rasterBudget(), canvas = () => document.createElement('canvas') } = {}) {
  const want = [];
  let x = 0, hidden = 0;
  for (const no of pages) {
    const page = await pdf.getPage(no), vp = page.getViewport({ scale: 1 }), T = vp.transform;
    const det = Math.abs(T[0] * T[3] - T[1] * T[2]) || 1;
    if (!(vp.width > 0 && vp.height > 0 && Number.isFinite(vp.width * vp.height))) throw new Error('PDF');
    const cover = all ? 1 : imageCoverage(await page.getOperatorList(), lib.OPS, (vp.width * vp.height) / det);
    if (cover >= 0.5) want.push({ no, page, x, w: vp.width, h: vp.height });
    else { if (cover > 0.01) hidden++; page.cleanup?.(); }
    x += vp.width * PT_MM + GAP_MM;
  }
  const plan = rasterPlan(want, budget), entities = [];
  for (const { page } of want.slice(plan.scales.length)) page.cleanup?.();
  let empty = 0;
  for (let i = 0; i < plan.scales.length; i++) {
    const { no, page, x: x0, w, h } = want[i], vp = page.getViewport({ scale: plan.scales[i] });
    const c = canvas();
    c.width = Math.max(1, Math.floor(vp.width)); c.height = Math.max(1, Math.floor(vp.height));
    try {
      const cx = c.getContext('2d');
      if (!cx) throw new Error('canvas');
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: cx, viewport: vp, canvas: c }).promise;
      if (blank(cx, c.width, c.height)) { empty++; continue; }
      const src = c.toDataURL('image/jpeg', 0.88);
      if (!/^data:image\/jpeg/.test(src)) throw new Error('canvas'); // bellek yetmeyince tarayıcı "data:," döndürür
      entities.push({
        type: 'IMAGE', layer: RASTER_LAYER, colorIndex: 256, _src: src, _opacity: 1, _frame: false, _name: `PDF ${no}`,
        position: { x: x0, y: 0, z: 0 }, uPixel: { x: (w * PT_MM) / c.width, y: 0, z: 0 }, vPixel: { x: 0, y: (h * PT_MM) / c.height, z: 0 }, imageSize: { x: c.width, y: c.height },
      });
    } finally { c.width = c.height = 0; page.cleanup?.(); }
  }
  return { entities, dropped: plan.dropped, blank: empty, hidden };
}
