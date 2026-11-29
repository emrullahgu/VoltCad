// PDFIMPORT (Dalga 2) — seçenek diyaloğu ve sistem değişkenleri.
//   PDFIMPORT / PDFICEAKTAR / PDFIÇEAKTAR / PDFAL   PDF dosyası seç → seçenekler → içe aktar (dosya bırakma / "İçe aktar ▾" menüsü aynı)
//   PDFIMPORTLAYERS   0 PDF katmanları (OCG), 1 nesne türü katmanları (PDF, PDF-DOLGU, PDF-YAZI), 2 tek katman, 3 renge göre
//   PDFIMPORTFILTER   bit kodu (AutoCAD ile aynı bitler): 1 vektör, 2 yazı, 8 çizgi kalınlığı, 16 birleştirme, 32 düz dolgu
//                     → SOLID tarama; VoltCAD ek bitleri: 64 yay/daire/elips tanıma, 128 kesik çizgi → çizgi tipi
// Saf içe aktarma motoru: src/pdfimport2.js (testler: tests/pdfimport2.test.js). Değişken değerleri tarayıcıda saklanır.
import { registerCommand, registerAction, registerSysvar, getSysvar, setSysvar, registerFileImporter, getHost } from '../ext-api.js';
import { loadPdfjs } from '../pdfimport.js';
import { openPdf, closePdf, inspectPdf, importPdfDoc, applyPdfImport, filterToOptions, optionsToFilter, DEFAULT_FILTER } from '../pdfimport2.js';

const PREF = 'voltcad.pdfimport';
const loadPref = (k, def) => { try { const v = globalThis.localStorage?.getItem(`${PREF}.${k}`); return v == null ? def : JSON.parse(v); } catch { return def; } };
const savePref = (k, v) => { try { globalThis.localStorage?.setItem(`${PREF}.${k}`, JSON.stringify(v)); } catch { /* yok say */ } };
const intIn = (lo, hi) => (v) => { const n = Math.round(Number(String(v).replace(',', '.'))); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(`Geçersiz değer: ${v} (${lo}–${hi})`); return n; };

registerSysvar('PDFIMPORTLAYERS', {
  init: loadPref('layers', 0), type: 'int',
  desc: 'PDF içe aktarma katmanları: 0 PDF katmanları (OCG), 1 nesne türü, 2 tek katman, 3 renge göre',
  normalize: intIn(0, 3), onChange: (v) => savePref('layers', v),
});
registerSysvar('PDFIMPORTFILTER', {
  init: loadPref('filter', DEFAULT_FILTER), type: 'int',
  desc: 'PDF içe aktarma süzgeci (bit): 1 vektör, 2 yazı, 8 kalınlık, 16 birleştirme, 32 dolgu, 64 yay tanıma, 128 çizgi tipi',
  normalize: intIn(0, 255), onChange: (v) => savePref('filter', v),
});

// sayısal değişken sırası (PDFIMPORTLAYERS) ↔ motor kipi
const MODE_OF = ['ocg', 'type', 'single', 'color'];

registerCommand(['PDFICEAKTAR', 'PDFIÇEAKTAR', 'PDFİÇEAKTAR', 'PDFAL'], 'pdfimport2');
registerAction('pdfimport2', () => { getHost()?.app?.lispCommand?.('PDFIMPORT'); });

const num = (s, def) => { const v = Number(String(s ?? '').trim().replace(',', '.')); return Number.isFinite(v) ? v : def; };

/** Diyalog: info = inspectPdf sonucu → seçenekler | null */
function optionsDialog(H, name, info) {
  const { h } = H;
  const last = loadPref('last', {});
  const filter = filterToOptions(getSysvar('PDFIMPORTFILTER', DEFAULT_FILTER));
  const modeIdx = getSysvar('PDFIMPORTLAYERS', 0) | 0;
  return H.openDlg((f, resolve, close) => {
    const pages = h('input', { value: '1', title: 'Örn. 1, 1-3, 2,5, * (tümü). Birden çok sayfa yan yana yerleştirilir.' });
    const sc = h('input', { type: 'number', min: '0', step: 'any', value: String(last.scale || 1), title: 'PDF 1:N ölçekli çizilmişse N; kâğıt ölçüsünde almak için 1' });
    const ox = h('input', { type: 'number', step: 'any', value: '0' }), oy = h('input', { type: 'number', step: 'any', value: '0' });
    const rot = h('input', { type: 'number', step: 'any', value: String(last.rotation || 0) });
    const ly = h('input', { value: last.layer || 'PDF', title: 'Nesne türü / renk kipinde katman öneki, tek katman kipinde katman adı' });
    const mode = h('select', {},
      h('option', { value: '0' }, info.ocgs.length ? `PDF katmanları (OCG) — ${info.ocgs.length} katman` : 'PDF katmanları (OCG) — bu PDF\'te yok'),
      h('option', { value: '1' }, 'Nesne türüne göre (PDF, PDF-DOLGU, PDF-YAZI)'),
      h('option', { value: '2' }, 'Tek katman'),
      h('option', { value: '3' }, 'Renge göre (PDF-RRGGBB)'));
    mode.value = String(modeIdx);
    const chk = (on, label, title) => { const c = h('input', { type: 'checkbox' }); c.checked = !!on; return [c, h('label', { class: 'chk', title }, c, label)]; };
    const [cVec, lVec] = chk(filter.vectors, 'Vektörel geometri (çizgi, yay, eğri)');
    const [cTxt, lTxt] = chk(filter.text, 'Yazılar (TEXT: boyut, açı, renk)');
    const [cFill, lFill] = chk(filter.fills, 'Düz dolgular → SOLID tarama (kapalıysa kapalı çizgi)');
    const [cLw, lLw] = chk(filter.lineweights, 'Çizgi kalınlıklarını uygula (lineweight)');
    const [cJoin, lJoin] = chk(filter.join, 'Uç uca değen doğru/yayları polyline olarak birleştir');
    const [cArc, lArc] = chk(filter.arcs, 'Yay / daire / elips tanı (Bezier ve çokgen yaklaşımları)');
    const [cLt, lLt] = chk(filter.linetypes, 'Kesik çizgi desenlerini çizgi tipine çevir');
    const tol = h('input', { type: 'number', min: '0.001', step: 'any', value: String(last.arcTol || 0.05), title: 'Yay/daire uydurma toleransı, kâğıt üzerinde mm' });
    const ocgBoxes = info.ocgs.map((g) => { const c = h('input', { type: 'checkbox' }); c.checked = true; c.dataset.id = g.id; return [c, h('label', { class: 'chk' }, c, g.name + (g.visible ? '' : ' (gizli → katman kapalı)'))]; });
    const ocgBox = info.ocgs.length
      ? h('fieldset', { style: 'max-height:140px;overflow:auto' }, h('legend', {}, 'Alınacak PDF katmanları'), ...ocgBoxes.map((x) => x[1]))
      : null;
    const ok = () => {
      const opts = {
        pages: pages.value.trim() || '1', scale: num(sc.value, 1) > 0 ? num(sc.value, 1) : 1,
        origin: { x: num(ox.value, 0), y: num(oy.value, 0) }, rotation: num(rot.value, 0),
        layers: MODE_OF[+mode.value] || 'ocg', layer: ly.value.trim() || 'PDF',
        vectors: cVec.checked, text: cTxt.checked, fills: cFill.checked, lineweights: cLw.checked, join: cJoin.checked, arcs: cArc.checked, linetypes: cLt.checked,
        arcTol: num(tol.value, 0.05) > 0 ? num(tol.value, 0.05) : 0.05,
        ocgSkip: ocgBoxes.filter((x) => !x[0].checked).map((x) => x[0].dataset.id),
      };
      try { setSysvar('PDFIMPORTLAYERS', +mode.value); setSysvar('PDFIMPORTFILTER', optionsToFilter(opts)); } catch { /* yok say */ }
      savePref('last', { scale: opts.scale, rotation: opts.rotation, layer: opts.layer, arcTol: opts.arcTol });
      resolve(opts); close();
    };
    f.append(h('h2', {}, 'PDF içe aktar — ' + name),
      h('p', { class: 'muted' }, `${info.pages} sayfa · ilk sayfa ${info.width.toFixed(0)} × ${info.height.toFixed(0)} mm${info.ocgs.length ? ` · ${info.ocgs.length} PDF katmanı` : ''}`),
      h('div', { class: 'row' }, h('label', {}, `Sayfa(lar) (1–${info.pages})`, pages), h('label', {}, 'Ölçek (PDF 1:N ise N)', sc)),
      h('div', { class: 'row' }, h('label', {}, 'Ekleme noktası X', ox), h('label', {}, 'Y', oy), h('label', {}, 'Dönme (°)', rot)),
      h('div', { class: 'row' }, h('label', {}, 'Katmanlar', mode), h('label', {}, 'Katman adı / öneki', ly)),
      ocgBox,
      lVec, lTxt, lFill, lLw, lJoin, lArc, lLt,
      h('div', { class: 'row' }, h('label', {}, 'Yay toleransı (kâğıtta mm)', tol), h('span')),
      h('p', { class: 'muted' }, 'Yalnız vektörel içerik alınır; taranmış (resim) PDF çizgiye dönüşmez (resim altlık için IMAGE). Uzunluk: PDF punto → mm × ölçek; çizim birimi mm değilse çevrilir. Gizli PDF katmanları kapalı katman olarak gelir.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, 'İptal'),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, 'İçe aktar')));
  });
}

registerFileImporter('pdf', async (name, buffer, ctx = {}) => {
  const H = getHost();
  if (!H) return;
  let pdf = null, lib;
  try {
    lib = await loadPdfjs();
    pdf = await openPdf(buffer, lib);
    const info = await inspectPdf(pdf);
    const opts = await optionsDialog(H, name, info);
    if (!opts) return;
    ctx.ensureDrawing?.();
    const doc = H.modelDoc || H.doc;
    ctx.busy?.(true, 'PDF çözümleniyor…');
    const r = await importPdfDoc(pdf, { ...opts, units: doc.units, ltscale: doc.ltscale }, lib);
    if (!r.entities.length) { H.toast('PDF sayfasında vektörel çizim bulunamadı (taranmış PDF olabilir)', true); return; }
    applyPdfImport(doc, r);
    doc.addEntities(`PDF içe aktar: ${name}`, r.entities);
    H.renderLayers?.(); H.renderer?.zoomExtents?.();
    const s = r.stats, parts = [];
    if (s.lines) parts.push(`${s.lines} çizgi`); if (s.polylines) parts.push(`${s.polylines} polyline`); if (s.arcs) parts.push(`${s.arcs} yay`);
    if (s.circles) parts.push(`${s.circles} daire`); if (s.ellipses) parts.push(`${s.ellipses} elips`); if (s.hatches) parts.push(`${s.hatches} dolgu`); if (s.texts) parts.push(`${s.texts} yazı`);
    const pg = r.pageList.length > 1 ? `s.${r.pageList.join(',')}` : `s.${r.page}/${r.pages}`;
    H.toast(`${name} ${pg}: ${r.entities.length} nesne (${parts.join(', ')}), ${r.layers.length} katman`);
  } catch (err) {
    console.error(err);
    H.toast('PDF içe aktarılamadı: ' + err.message, true);
  } finally {
    ctx.busy?.(false);
    if (pdf) await closePdf(pdf);
  }
});

