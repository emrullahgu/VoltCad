// Ü6.6: salt okunur görünümü PDF'e / yazıcıya gönderme. İnceleme modunda (ve ücretsiz web görüntüleyicide) çalışır:
// belgeyi değiştirmez (commit yok, çizim ayarı yazılmaz), çıktı yalnız bu cihazda üretilir; ağa veri gönderilmez.
// Ayrıntı: docs/features/web-goruntuleyici.md. Saf karar mantığı: viewPdfJob / paperFor (tests/web-viewer.test.js).
//
// Komutlar: REVIEWPDF / INCELEPDF (görünüm → PDF), REVIEWPRINT / INCELEYAZDIR (görünüm → yazıcı),
//           REVIEWPUBLISH / INCELEPAFTALAR (bütün paftalar → çok sayfalı PDF).
// Tam düzenleyicideki "Ölçekli PDF / yazdır" (PLOT) çizim ayarı yazdığı için inceleme modunda yasaktır; buradaki
// komutlar ayarsızdır: kâğıt ve yön çizim alanına göre seçilir, ölçek "sığdır"dır.
import { registerCommand, registerAction, getHost } from '../ext-api.js';
import { plotPdf, PAPERS } from '../pdf.js';
import { renderImage, printCanvas } from '../exporters.js';
import { unitToMeter } from '../calc.js';
import { t } from '../i18n.js';
import { safeFileName } from '../filename.js';

/**
 * Alana uyan en küçük ISO kâğıdı (A4…A0) ve yön. w, h: mm.
 * @returns {{paper: string, landscape: boolean}}
 */
export function paperFor(w, h) {
  const land = !(h > w);
  const big = Math.max(w, h), small = Math.min(w, h);
  for (const k of ['A4', 'A3', 'A2', 'A1', 'A0']) {
    const [a, b] = PAPERS[k];
    if (a >= big - 0.5 && b >= small - 0.5) return { paper: k, landscape: land };
  }
  return { paper: 'A0', landscape: land };
}

/**
 * Görünümün PDF işi (DOM'suz karar). Paftadaysa pafta sınırları (1:1 sığıyorsa 1:1), modeldeyse ekrandaki görünüm
 * dikdörtgeni A3'e sığdırılır. Dönen nesne pdf.js plotPdf seçenekleridir; null: çizilecek alan yok.
 * @param {{inLayout?: boolean, layout?: {limits?: number[], viewports?: any[]}|null, viewRect?: number[]|null,
 *          extents?: number[]|null, unitMm?: number, modelDoc?: any}} o
 */
export function viewPdfJob({ inLayout = false, layout = null, viewRect = null, extents = null, unitMm = 1, modelDoc = null } = {}) {
  const ok = (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite) && r[2] > r[0] && r[3] > r[1];
  if (inLayout && layout && ok(layout.limits)) {
    const win = layout.limits;
    const w = (win[2] - win[0]) * unitMm, h = (win[3] - win[1]) * unitMm;
    const pf = paperFor(w, h);
    const [PW, PH] = PAPERS[pf.paper];
    const fits = Math.max(w, h) <= PW + 0.5 && Math.min(w, h) <= PH + 0.5;
    return { ...pf, window: win, scaleN: fits ? 1 : null, margin: 0, noFrame: true, title: null,
      layout: { viewports: layout.viewports || [], modelDoc } };
  }
  const win = ok(viewRect) ? viewRect : ok(extents) ? extents : null;
  if (!win) return null;
  const land = (win[2] - win[0]) >= (win[3] - win[1]);
  return { paper: 'A3', landscape: land, window: win, scaleN: null, layout: null, title: null };
}

function host() { return getHost(); }
function baseName(H) {
  const n = String(H?.app?.fileName || 'VoltCAD').replace(/\.[^.]+$/, '');
  try { return safeFileName(n) || 'VoltCAD'; } catch { return 'VoltCAD'; }
}

async function viewPdf() {
  const H = host();
  const r = H?.renderer, doc = H?.modelDoc || H?.doc;
  if (!r || !doc) return;
  const inLayout = !!(H.app?.inLayout && r.layout);
  const job = viewPdfJob({
    inLayout, layout: inLayout ? r.layout : null,
    viewRect: typeof r.viewRect === 'function' ? r.viewRect() : null,
    extents: typeof doc.extents === 'function' ? doc.extents() : null,
    unitMm: unitToMeter(doc.units) * 1000, modelDoc: doc,
  });
  if (!job) { H.toast?.(t('PDF\'e aktarılacak çizim yok'), true); return; }
  try {
    const src = inLayout ? r.layout.paperDoc : doc;
    const { bytes, scaleText } = await plotPdf(src, job);
    const name = `${baseName(H)}_${job.paper}.pdf`;
    await H.saveBlob?.(name, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
    H.toast?.(t('PDF hazır: {paper} {scaleText}', { paper: job.paper, scaleText }));
  } catch (err) {
    console.error(err);
    H.toast?.(t('PDF oluşturulamadı: {msg}', { msg: err.message }), true);
  }
}

function viewPrint() {
  const H = host();
  const r = H?.renderer, doc = r?.doc;
  if (!r || !doc?.items?.size) { H?.toast?.(t('Yazdırılacak çizim yok'), true); return; }
  const c = renderImage(r, { maxPx: 5000, view: r.view, darkBg: false });
  if (!printCanvas(c, baseName(H))) H.toast?.(t('Açılır pencere engellendi — tarayıcı izin vermeli'), true);
}

function publish() {
  const H = host();
  const doc = H?.modelDoc || H?.doc;
  if (!doc?.layouts?.length) { H?.toast?.(t('Çizimde pafta (layout) yok — görünümü PDF\'e aktarmak için REVIEWPDF'), true); return; }
  return H.app?.publish?.();
}

registerCommand(['REVIEWPDF', 'INCELEPDF', 'İNCELEPDF'], 'reviewpdf');
registerCommand(['REVIEWPRINT', 'INCELEYAZDIR', 'İNCELEYAZDIR'], 'reviewprint');
registerCommand(['REVIEWPUBLISH', 'INCELEPAFTALAR', 'İNCELEPAFTALAR'], 'reviewpublish');
registerAction('reviewpdf', () => viewPdf());
registerAction('reviewprint', () => viewPrint());
registerAction('reviewpublish', () => publish());
