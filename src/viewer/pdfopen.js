// Ü6.6 ücretsiz web görüntüleyici: PDF AÇMA (düzenleyicideki PDFIMPORT diyaloğunun yerine).
//
// - Seçenek sorulmaz: ölçek 1:1 (kâğıt mm), varsayılan süzgeç, PDF katmanları. Yalnız çok sayfalı PDF'te sayfa sorulur.
// - PDF önce tümüyle çözümlenir, sonra belge değiştirilir. Taranmış sayfa resim olarak açılır (pdfraster.js). Bozuk, boş ya
//   da parolalı PDF'te açık çizim olduğu gibi kalır.
// - İçerik doc.load ile tek adımda yüklenir (commit yok): belge koruması delinmez, geri alma adımı / "kaydedilmemiş"
//   durumu oluşmaz ve işlem günlüğü (src/ext/journal.js, IndexedDB) çizim verisini görmez.
import { registry, getHost } from '../ext-api.js';
import { loadPdfjs } from '../pdfimport.js';
import { openPdf, closePdf, inspectPdf, importPdfDoc, applyPdfImport, filterToOptions, DEFAULT_FILTER, parsePageRange } from '../pdfimport2.js';
import { rasterPages, rasterBudget, RASTER_LAYER } from './pdfraster.js';
import { setPdfScale } from './pdfscale.js';
import { t, tn } from '../i18n.js';

/** JPEG 2000 / JBIG2 taramaları çözen pdf.js WASM dosyaları: derleme kendi kökenimize koyar (vite.config.viewer.js pdfWasm). */
const at = (dir) => new URL(dir, document.baseURI).href;
/** cMapUrl: gömülü olmayan Çince / Japonca / Korece yazıların karakter tabloları (GBK-EUC-H…); yoksa o yazılar sessizce eksik kalır. */
const wasmUrl = () => (typeof document === 'undefined' ? {} : { wasmUrl: at('./pdfwasm/'), cMapUrl: at('./pdfcmaps/'), cMapPacked: true });
const ENGINE = { loadPdfjs, openPdf: (data, lib, extra) => openPdf(data, lib, { ...wasmUrl(), stopAtErrors: true, ...extra }, { transfer: true, onPassword: extra?.onPassword }), closePdf, inspectPdf, importPdfDoc, rasterPages };
const HEADER = Object.freeze({ INSUNITS: 4 });

/** Motor seçenekleri: görüntüleyicide hep aynı (kullanıcının düzenleyici tercihleri okunmaz). */
export function viewerPdfOptions(pages) {
  return { ...filterToOptions(DEFAULT_FILTER), pages: pages || '1', scale: 1, rotation: 0, origin: { x: 0, y: 0 }, layers: 'ocg', layer: 'PDF', currentLayer: '0', ocgPrefix: '', units: HEADER.INSUNITS, ltscale: 1 };
}

/** importPdfDoc sonucunu yeni çizim olarak yükler (tek adım). */
export function loadPdfResult(doc, r, name) {
  // Beyaz (ACI 7) açık zeminde ve baskıda siyaha çevrilir: PDF'te yazının altını örten beyaz kutu siyah basılır, yazıyı gizlerdi.
  // PDF'in beyazı kâğıttır: zemin renginde çizilir (src/renderer.js).
  for (const e of r.entities) if (e.colorIndex === 7) e._paper = true;
  // çizgi tipleri: ayrı tabloya eklenir (load ltypeDefs ile alır; önceki dosyanınki kalmaz) ve nesne başvuruları düzeltilir
  const ltypes = new Map();
  applyPdfImport({ layers: new Map(), addLayer() {}, ltypes }, r);
  doc.load({
    header: { ...HEADER }, blocks: [], entities: r.entities, ltypeDefs: ltypes,
    layers: [{ name: '0', colorIndex: 7 }, ...(r.layers || []).filter((L) => L.name !== '0').map((L) => ({ name: L.name, color: parseInt(String(L.color || '#ffffff').slice(1), 16), off: !!L.off }))],
  }, name);
  setPdfScale(doc, 1); // kâğıt ölçüsü; gerçek ölçek: pdfscale.js
}

/** Yazılan sayfaların hepsi dosyada var mı (boş: 1. sayfa). parsePageRange geçersizi atlar, hiç kalmazsa 1. sayfayı verirdi. */
export function validPages(s, n) {
  const v = String(s ?? '').trim().toLowerCase();
  if (!v || ['*', 'all', 'tümü', 'tumu', 'hepsi'].includes(v)) return true;
  const parts = v.replace(/\s*-\s*/g, '-').split(/[,;\s]+/).filter(Boolean);
  return parts.length > 0 && parts.every((p) => /^(\d+(-\d*)?|-\d+)$/.test(p) && p.split('-').every((x) => x === '' || (+x >= 1 && +x <= n)));
}
const badPages = (v, n) => t('Geçersiz sayfa: {v} (1–{pages})', { v, pages: n });

/** Çok sayfalı PDF'te sayfa sorusu → sayfa aralığı | null (vazgeçildi). */
function askPages(H, name, info) {
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const pages = h('input', { value: '1', autofocus: true, title: t('Örn. 1, 1-3, 2,5, * (tümü). Birden çok sayfa yan yana yerleştirilir.') });
    const err = h('p', { class: 'muted', role: 'alert' });
    const ok = () => { if (!validPages(pages.value, info.pages)) { err.textContent = badPages(pages.value.trim(), info.pages); return; } resolve(pages.value.trim() || '1'); close(); };
    f.addEventListener('submit', (e) => { e.preventDefault(); ok(); });
    f.append(h('h2', {}, t('PDF aç — {name}', { name })),
      h('label', {}, t('Sayfa(lar) (1–{pages})', { pages: info.pages }), pages), err,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'submit' }, t('Aç'))));
  });
}

/** Parola sorusu → parola | null (vazgeçildi). Parola saklanmaz. */
function askPassword(H, name, wrong) {
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const pw = h('input', { type: 'password', autocomplete: 'off', autofocus: true });
    f.addEventListener('submit', (e) => { e.preventDefault(); resolve(pw.value); close(); });
    f.append(h('h2', {}, t('PDF parola korumalı')), h('p', { role: wrong ? 'alert' : 'note' }, wrong ? t('Parola yanlış. Tekrar deneyin.') : name),
      h('label', {}, t('Parola'), pw),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'submit' }, t('Aç'))));
  });
}

/** Dosya içe aktarıcısı imzasıyla PDF açıcı (registry.fileImporters.pdf). engine / ask test için değiştirilebilir. */
export function createPdfOpener({ hostFn = getHost, engine = ENGINE, ask = askPages, askPw = askPassword } = {}) {
  const opener = async function viewerPdfOpen(name, buffer, ctx = {}) {
    const H = hostFn();
    const doc = H?.modelDoc || H?.doc;
    if (!doc) return false;
    let pdf = null, password, cancelled = false;
    const onPassword = async (wrong) => {
      ctx.busy?.(false);
      const p = await askPw(H, name, wrong);
      if (p == null) cancelled = true; else ctx.busy?.(true, t('PDF çözümleniyor…'));
      password = p;
      return p;
    };
    try {
      ctx.busy?.(true, t('PDF çözümleniyor…'));
      const lib = await engine.loadPdfjs();
      pdf = await engine.openPdf(buffer, lib, { onPassword });
      const info = await engine.inspectPdf(pdf);
      let pages = '1';
      if (info.pages > 1) {
        ctx.busy?.(false);
        pages = await ask(H, name, info);
        if (!pages) return false;
        if (!validPages(pages, info.pages)) { H.toast?.(badPages(pages, info.pages), true); return false; }
        ctx.busy?.(true, t('PDF çözümleniyor…'));
      }
      const budget = rasterBudget();
      const limit = budget.totalPx === 24e6 ? 32 : 128;
      const opts = viewerPdfOptions(pages);
      if (info.pages > limit && parsePageRange(pages, info.pages, limit).length > limit) {
        H.toast?.(t('Bellek sınırı nedeniyle en fazla {n} sayfa seçin.', { n: limit }), true);
        return false;
      }
      const o = { ...opts, cleanupPages: true, strictLimit: true, maxEntities: limit === 32 ? 150000 : 300000 };
      let r, damaged = false, dense = false;
      try { r = await engine.importPdfDoc(pdf, o, lib); } catch (err) {
        // Hasarlı içerik: okunabilen bölüm gösterilir, eksik olabileceği söylenir. Baytlar işçidedir; oradan geri alınır.
        if (typeof pdf.getData !== 'function') throw err;
        console.warn('PDF sayfası hasarlı; kurtarma kipi', err);
        const data = await pdf.getData();
        await engine.closePdf(pdf);
        pdf = null;
        pdf = await engine.openPdf(data, lib, { stopAtErrors: false, ...(password != null ? { password } : {}) });
        r = await engine.importPdfDoc(pdf, o, lib);
        damaged = true;
      }
      if (r.stats?.truncated && (info.pages === 1 || r.pageList?.length === 1) && engine.rasterPages) {
        // Tek sayfa (ya da çok sayfalı dosyadan seçilen tek sayfa) sınırı aşıyor: daha az sayfa seçilemez. Eksik çizim yerine sayfanın tamamı resim olarak açılır.
        dense = true;
        const page = r.pageList?.[0] ?? 1;
        r = { page, pages: info.pages, pageList: [page], entities: [], layers: [] };
      }
      if (r.stats?.truncated) {
        H.toast?.(t('PDF nesne sınırı aşıldı. Daha az sayfa seçin.'), true);
        return false;
      }
      const scan = !r.entities.length;
      let ras = null;
      if (engine.rasterPages) {
        if (scan) ctx.busy?.(true, t('PDF sayfası resme dönüştürülüyor…'));
        try { ras = await engine.rasterPages(pdf, r.pageList || [r.page ?? 1], lib, { all: scan, budget }); } catch (err) {
          if (scan) throw err;
          console.warn('PDF sayfa resmi', err);
          ras = { entities: [], failed: true };
        }
      }
      // Sayfa resmi sayfanın tamamını (vektörler dahil) içerir ve en üste konur: altta kalsaydı koyu zeminde beyaza çevrilen siyah
      // yazı ve çizgiler beyaz sayfa resminin üstüne basılıp okunmaz olurdu. Vektörler ölçüm ve yakalama için kalır.
      if (ras?.entities.length) { r.entities = [...r.entities, ...ras.entities.map((e) => ({ ...e, _onTop: true }))]; r.layers = [...(r.layers || []), { name: RASTER_LAYER, color: '#ffffff' }]; }
      if (!r.entities.length && ras?.blank) { H.toast?.(t('PDF sayfası boş ya da içindeki resim çözülemedi'), true); return false; }
      if (!r.entities.length) { H.toast?.(t('PDF sayfasında vektörel çizim bulunamadı (taranmış PDF olabilir)'), true); return false; }
      H.editor?.cancel?.(true);
      H.editor?.sel?.clear?.();
      // 'load' dinleyicileri (başlık, pafta sekmeleri) yeni adı görsün
      if (H.app) { H.app.fileName = name; H.app.filePath = null; H.app.savePath = null; H.app.version = ''; }
      loadPdfResult(doc, r, name);
      if (H.editor) H.editor.currentLayer = '0';
      if (typeof document !== 'undefined') document.getElementById('empty')?.classList.add('hidden');
      H.renderer?.zoomExtents?.();
      H.renderLayers?.();
      doc.emit('change'); // başlık, durum çubuğu ve özellikler paneli
      const page = r.pageList?.length > 1 ? r.pageList.join(',') : `${r.page ?? 1}/${r.pages ?? info.pages}`;
      if (damaged) H.toast?.(t('{name} açıldı — dosya hasarlı, bazı öğeler eksik olabilir.', { name }), true);
      else if (ras?.failed) H.toast?.(t('{name} açıldı — sayfa resimleri gösterilemedi.', { name }), true);
      else if (ras?.dropped) H.toast?.(tn('{name} açıldı — bellek sınırı nedeniyle {n} taranmış sayfa gösterilmedi; sayfaları azar azar açın', ras.dropped, { name }), true);
      else if (ras?.blank) H.toast?.(t('PDF sayfası boş ya da içindeki resim çözülemedi'), true);
      else if (dense) H.toast?.(t('{name} açıldı — nesne sayısı sınırı aştığı için resim olarak gösteriliyor (nesne yakalama ve katman yok)', { name }), true);
      else if (scan) H.toast?.(t('{name} açıldı — sayfa {page}, taranmış PDF resim olarak gösteriliyor (nesne yakalama ve katman yok)', { name, page }));
      else if (ras?.hidden) H.toast?.(tn('{name} açıldı — sayfa {page}, {n} nesne. Sayfadaki resimler gösterilmiyor.', r.entities.length, { name, page }));
      else H.toast?.(tn('{name} açıldı — sayfa {page}, {n} nesne', r.entities.length, { name, page }));
      return true;
    } catch (err) {
      if (cancelled) return false;
      console.error(err);
      H.toast?.(err?.name === 'PasswordException' ? t('PDF parola korumalı: {name}. Parolasız bir kopyasını açın.', { name }) : t('PDF açılamadı: {message}', { message: err.message }), true);
      return false;
    } finally {
      ctx.busy?.(false);
      if (pdf) await engine.closePdf(pdf);
    }
  };
  opener.__viewerOpen = true;
  return opener;
}

/** Düzenleyicinin PDF içe aktarıcısını PDF açıcıyla değiştirir. Dönen işlev eskisini geri koyar (test için). */
export function installPdfOpen(reg = registry, opts = {}) {
  const orig = reg.fileImporters?.pdf;
  if (!reg.fileImporters || orig?.__viewerOpen) return () => {};
  const opener = createPdfOpener(opts);
  reg.fileImporters.pdf = opener;
  return () => { if (reg.fileImporters.pdf === opener) reg.fileImporters.pdf = orig; };
}
