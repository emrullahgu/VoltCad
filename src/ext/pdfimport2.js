// PDFIMPORT (Dalga 2) — seçenek diyaloğu ve sistem değişkenleri.
//   PDFIMPORT / PDFICEAKTAR / PDFIÇEAKTAR / PDFAL   PDF dosyası seç → seçenekler → içe aktar (dosya bırakma / "İçe aktar ▾" menüsü aynı)
//   PDFIMPORTLAYERS   AutoCAD ile aynı: 0 PDF katmanları (OCG → "PDF_<ad>"), 1 nesne türü katmanları (PDF, PDF-DOLGU,
//                     PDF-YAZI), 2 geçerli katman; VoltCAD ek değerleri: 3 renge göre, 4 adı verilen tek katman
//   PDFIMPORTFILTER   bit kodu, AutoCAD ile aynı DIŞLAMA anlamı (bit 1 = alınmaz): 1 vektörel geometri, 2 yazı, 4 düz
//                     dolgu, 8 raster (ilk değer 8). VoltCAD ek bitleri (1 = kapalı): 16 çizgi kalınlığı, 32 birleştirme,
//                     64 dolgu → tarama, 128 Bezier yay tanıma, 256 çizgi tipi, 512 çokgen daire/yay tanıma
// Saf içe aktarma motoru: src/pdfimport2.js (testler: tests/pdfimport2.test.js). Değişken değerleri tarayıcıda saklanır.
import { registerCommand, registerAction, registerSysvar, getSysvar, setSysvar, registerFileImporter, getHost } from '../ext-api.js';
import { loadPdfjs } from '../pdfimport.js';
import { openPdf, closePdf, inspectPdf, importPdfDoc, applyPdfImport, parsePageRange, missingPages, filterToOptions, optionsToFilter, DEFAULT_FILTER, FILTER_MAX, LAYER_MODES } from '../pdfimport2.js';
import { readField } from './fieldnum.js';
import { t, tn } from '../i18n.js';

const PREF = 'voltcad.pdfimport';
const loadPref = (k, def) => { try { const v = globalThis.localStorage?.getItem(`${PREF}.${k}`); return v == null ? def : JSON.parse(v); } catch { return def; } };
const savePref = (k, v) => { try { globalThis.localStorage?.setItem(`${PREF}.${k}`, JSON.stringify(v)); } catch { /* yok say */ } };
const intIn = (lo, hi) => (v) => { const n = Math.round(Number(String(v).replace(',', '.'))); if (!Number.isFinite(n) || n < lo || n > hi) throw new Error(t('Geçersiz değer: {v} ({lo}–{hi})', { v, lo, hi })); return n; };

// Saklama anahtarları "2" sonekli: önceki sürümün değerleri (içerme anlamlı bitler, 2 = adlı tek katman) farklı anlamdaydı
registerSysvar('PDFIMPORTLAYERS', {
  init: loadPref('layers2', 0), type: 'int',
  desc: t('PDF içe aktarma katmanları: 0 PDF katmanları (OCG, PDF_ önekli), 1 nesne türü, 2 geçerli katman, 3 renge göre, 4 adlı tek katman'),
  normalize: intIn(0, 4), onChange: (v) => savePref('layers2', v),
});
registerSysvar('PDFIMPORTFILTER', {
  init: loadPref('filter2', DEFAULT_FILTER), type: 'int',
  desc: t('PDF içe aktarma süzgeci (bit = alınmaz/kapalı): 1 geometri, 2 yazı, 4 düz dolgu, 8 raster; 16 kalınlık, 32 birleştirme, 64 dolgu→tarama, 128 yay tanıma, 256 çizgi tipi, 512 çokgen daire'),
  normalize: intIn(0, FILTER_MAX), onChange: (v) => savePref('filter2', v),
});

// sayısal değişken sırası (PDFIMPORTLAYERS) ↔ motor kipi
const MODE_OF = LAYER_MODES;

registerCommand(['PDFICEAKTAR', 'PDFIÇEAKTAR', 'PDFİÇEAKTAR', 'PDFAL'], 'pdfimport2');
registerAction('pdfimport2', () => { getHost()?.app?.lispCommand?.('PDFIMPORT'); });

/** Sayfa alanı denetimi: hata iletisi | null */
export function pageError(value, total) {
  const bad = missingPages(value, total);
  if (bad[0] === '') return t('Sayfa numarası girin (ör. 1-3 ya da *)');
  if (!parsePageRange(value, total, true).length) return t('Bu aralıkta sayfa yok: {pages}', { pages: value });
  return bad.length ? t('PDF\'te olmayan ya da anlaşılmayan sayfa: {pages} (PDF {n} sayfa)', { pages: bad.join(', '), n: total }) : null;
}

/** Diyalog: info = inspectPdf sonucu → seçenekler | null */
function optionsDialog(H, name, info, pre = null) {
  const { h } = H;
  const last = loadPref('last', {});
  const filter = filterToOptions(getSysvar('PDFIMPORTFILTER', DEFAULT_FILTER));
  const modeIdx = getSysvar('PDFIMPORTLAYERS', 0) | 0;
  return H.openDlg((f, resolve, close) => {
    const pages = h('input', { value: pre?.pages || '1', title: t('Örn. 1, 1-3, 2,5, * (tümü). Birden çok sayfa yan yana yerleştirilir.') });
    const sc = h('input', { type: 'number', min: '0', step: 'any', value: String(pre?.scale ?? (last.scale || 1)), title: t('PDF 1:N ölçekli çizilmişse N; kâğıt ölçüsünde almak için 1') });
    const ox = h('input', { type: 'number', step: 'any', value: String(pre?.origin?.x ?? 0) }), oy = h('input', { type: 'number', step: 'any', value: String(pre?.origin?.y ?? 0) });
    const rot = h('input', { type: 'number', step: 'any', value: String(pre?.rotation ?? (last.rotation || 0)) });
    const ly = h('input', { value: last.layer || 'PDF', title: t('Nesne türü / renk kipinde katman öneki, adlı tek katman kipinde katman adı') });
    const ocgPre = h('input', { value: last.ocgPrefix ?? 'PDF_', title: t('PDF katmanı (OCG) adlarının öneki; AutoCAD "PDF_" kullanır, boş bırakılabilir') });
    const cur = H.editor?.currentLayer || '0';
    const mode = h('select', {},
      h('option', { value: '0' }, info.ocgs.length ? tn('PDF katmanları (OCG) — {n} katman', info.ocgs.length) : t('PDF katmanları (OCG) — bu PDF\'te yok')),
      h('option', { value: '1' }, t('Nesne türüne göre (PDF, PDF-DOLGU, PDF-YAZI)')),
      h('option', { value: '2' }, t('Geçerli katman ({cur})', { cur })),
      h('option', { value: '3' }, t('Renge göre (PDF-RRGGBB)')),
      h('option', { value: '4' }, t('Adı verilen tek katman')));
    mode.value = String(modeIdx);
    const chk = (on, label, title) => { const c = h('input', { type: 'checkbox' }); c.checked = !!on; return [c, h('label', { class: 'chk', title }, c, label)]; };
    const [cVec, lVec] = chk(filter.vectors, t('Vektörel geometri (çizgi, yay, eğri)'));
    const [cTxt, lTxt] = chk(filter.text, t('Yazılar (TEXT: boyut, açı, renk)'));
    const [cSolid, lSolid] = chk(filter.solidFills, t('Düz dolgular'));
    const [cFill, lFill] = chk(filter.fills, t('Düz dolguları SOLID taramaya çevir (kapalıysa kapalı çizgi)'));
    const [cLw, lLw] = chk(filter.lineweights, t('Çizgi kalınlıklarını uygula (lineweight)'));
    const [cJoin, lJoin] = chk(filter.join, t('Uç uca değen doğru/yayları polyline olarak birleştir'));
    const [cArc, lArc] = chk(filter.arcs, t('Yay / daire / elips tanı (Bezier eğrileri)'));
    const [cTess, lTess] = chk(filter.tessArcs, t('Kısa doğrularla çizilmiş daire / yayı tanı (çokgen yaklaşımı)'));
    const [cLt, lLt] = chk(filter.linetypes, t('Kesik çizgi desenlerini çizgi tipine çevir'));
    const tol = h('input', { type: 'number', min: '0.001', step: 'any', value: String(last.arcTol || 0.05), title: t('Yay/daire uydurma toleransı, kâğıt üzerinde mm') });
    const ocgBoxes = info.ocgs.map((g) => { const c = h('input', { type: 'checkbox' }); c.checked = !pre?.layHide?.includes('-' + g.name); c.dataset.id = g.id; return [c, h('label', { class: 'chk' }, c, g.name + (g.visible ? '' : t(' (gizli → katman kapalı)')))]; });
    const ocgBox = info.ocgs.length
      ? h('fieldset', { style: 'max-height:140px;overflow:auto' }, h('legend', {}, t('Alınacak PDF katmanları')), ...ocgBoxes.map((x) => x[1]))
      : null;
    const ok = () => {
      const say = (s, err) => H.toast(s, err), bad = pageError(pages.value, info.pages);
      if (bad) { say(bad, true); return; }
      const scale = readField(sc, t('Ölçek (PDF 1:N ise N)'), say, { gt: 0 }); if (scale == null) return;
      const x = readField(ox, t('Ekleme noktası X'), say); if (x == null) return;
      const y = readField(oy, 'Y', say); if (y == null) return;
      const rotation = readField(rot, t('Dönme (°)'), say); if (rotation == null) return;
      const arcTol = readField(tol, t('Yay toleransı (kâğıtta mm)'), say, { gt: 0 }); if (arcTol == null) return;
      const opts = {
        pages: pages.value.trim(), scale,
        origin: { x, y }, rotation,
        layers: MODE_OF[+mode.value] || 'ocg', layer: ly.value.trim() || 'PDF', currentLayer: cur, ocgPrefix: ocgPre.value.trim(),
        vectors: cVec.checked, text: cTxt.checked, solidFills: cSolid.checked, fills: cFill.checked, lineweights: cLw.checked, join: cJoin.checked, arcs: cArc.checked, tessArcs: cTess.checked, linetypes: cLt.checked,
        arcTol: num(tol.value, 0.05) > 0 ? num(tol.value, 0.05) : 0.05,
        ocgSkip: ocgBoxes.filter((x) => !x[0].checked).map((x) => x[0].dataset.id),
      };
      try { setSysvar('PDFIMPORTLAYERS', +mode.value); setSysvar('PDFIMPORTFILTER', optionsToFilter(opts)); } catch { /* yok say */ }
      if (!pre) savePref('last', { scale: opts.scale, rotation: opts.rotation, layer: opts.layer, ocgPrefix: opts.ocgPrefix, arcTol: opts.arcTol });
      resolve(opts); close();
    };
    f.append(...[h('h2', {}, t('PDF içe aktar — {name}', { name })),
      h('p', { class: 'muted' }, t('{pages} sayfa · ilk sayfa {width} × {height} mm{v}', { pages: info.pages, width: info.width.toFixed(0), height: info.height.toFixed(0), v: info.ocgs.length ? tn(' · {n} PDF katmanı', info.ocgs.length) : '' })),
      h('div', { class: 'row' }, h('label', {}, t('Sayfa(lar) (1–{pages})', { pages: info.pages }), pages), h('label', {}, t('Ölçek (PDF 1:N ise N)'), sc)),
      h('div', { class: 'row' }, h('label', {}, t('Ekleme noktası X'), ox), h('label', {}, 'Y', oy), h('label', {}, t('Dönme (°)'), rot)),
      h('div', { class: 'row' }, h('label', {}, t('Katmanlar'), mode), h('label', {}, t('Katman adı / öneki'), ly)),
      info.ocgs.length ? h('div', { class: 'row' }, h('label', {}, t('PDF katmanı öneki'), ocgPre), h('span')) : null,
      ocgBox,
      lVec, lTxt, lSolid, lFill, lLw, lJoin, lArc, lTess, lLt,
      h('div', { class: 'row' }, h('label', {}, t('Yay toleransı (kâğıtta mm)'), tol), h('span')),
      h('p', { class: 'muted' }, t('Yalnız vektörel içerik alınır; taranmış (resim) PDF çizgiye dönüşmez (resim altlık için IMAGE). Uzunluk: PDF punto → mm × ölçek; çizim birimi mm değilse çevrilir. Gizli PDF katmanları kapalı katman olarak gelir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, t('İçe aktar')))].filter(Boolean)); // null öğe "null" yazısı olmasın
  });
}

registerFileImporter('pdf', (name, buffer, ctx) => runPdfImport(name, buffer, ctx));
/** pre: PDF altlığından içe aktarmada ön değerler {pages, scale, origin, rotation, clipBox, layHide, target} (src/ext/pdfattach.js) */
export async function runPdfImport(name, buffer, ctx = {}, pre = null) {
  const H = getHost();
  if (!H) return;
  let pdf = null, lib;
  try {
    lib = await loadPdfjs();
    pdf = await openPdf(buffer, lib);
    const info = await inspectPdf(pdf);
    const opts = await optionsDialog(H, name, info, pre);
    if (!opts) return;
    ctx.ensureDrawing?.();
    const doc = pre?.model || H.modelDoc || H.doc;
    ctx.busy?.(true, t('PDF çözümleniyor…'));
    const r = await importPdfDoc(pdf, { ...opts, clipBox: pre?.clipBox, ocgShow: pre?.layHide?.filter((n) => n[0] === '+').map((n) => n.slice(1)), units: pre?.units ?? doc.units, ltscale: doc.ltscale }, lib);
    const left = [r.stats.truncated ? t('nesne sınırı aşıldı, PDF eksik alındı') : '', r.stats.images ? tn('{n} görüntü alınmadı', r.stats.images) : ''].filter(Boolean).join('; ');
    if (!r.entities.length) { H.toast(t('PDF sayfasında vektörel çizim bulunamadı (taranmış PDF olabilir)'), true); return; }
    applyPdfImport(doc, r);
    (pre?.target || doc).addEntities(t('PDF içe aktar: {name}', { name }), r.entities);
    H.renderLayers?.(); if (!pre) H.renderer?.zoomExtents?.();
    const s = r.stats, parts = [];
    if (s.lines) parts.push(tn('{n} çizgi', s.lines)); if (s.polylines) parts.push(tn('{n} polyline', s.polylines)); if (s.arcs) parts.push(tn('{n} yay', s.arcs));
    if (s.circles) parts.push(tn('{n} daire', s.circles)); if (s.ellipses) parts.push(tn('{n} elips', s.ellipses)); if (s.hatches) parts.push(tn('{n} dolgu', s.hatches)); if (s.texts) parts.push(tn('{n} yazı', s.texts));
    const pg = r.pageList.length > 1 ? `s.${r.pageList.join(',')}` : `s.${r.page}/${r.pages}`;
    H.toast(tn('{name} {pg}: {n} nesne ({parts}), {n2} katman', r.entities.length, { name, pg, parts: parts.join(', '), n2: r.layers.length }) + (left ? ' — ' + left : ''), !!r.stats.truncated);
  } catch (err) {
    console.error(err);
    H.toast(t('PDF içe aktarılamadı: {message}', { message: err.message }), true);
  } finally {
    ctx.busy?.(false);
    if (pdf) await closePdf(pdf);
  }
}

