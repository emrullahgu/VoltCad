// Web görüntüleyici: PDF ölçeği. PDF kâğıt ölçüsünde (mm) açılır; ölçüm gerçek uzunluk versin diye çizim 1:N ile büyütülür.
// N ya doğrudan yazılır ya da ölçülmüş bir uzunluğun gerçek değerinden bulunur. Belge: docs/features/web-goruntuleyici.md
// Commit yok: bütün nesneler kopyada ölçeklenir, sonra doc.load ile tek adımda yüklenir (hata olursa açık çizim değişmez).
import { transformEntity } from '../document.js';
import { t, numLocale } from '../i18n.js';

const scales = new WeakMap(); // belge → N
export const pdfScale = (doc) => scales.get(doc) ?? 1;
export const setPdfScale = (doc, n) => { scales.set(doc, n); };
export const isPdfDoc = (doc) => /\.pdf$/i.test(doc?.name || '');

/** "12,5" / "12.5" → sayı; başka biçim (binlik ayırıcı, işaret) → NaN: yanlış okunan ölçek sessizce kullanılmasın. */
export function parseLength(s) {
  const v = String(s ?? '').trim();
  return /^\d+(?:[.,]\d+)?$/.test(v) ? Number(v.replace(',', '.')) : NaN;
}

/** "1.250" / "1,250": ondalık mı binlik mi belli değil (1,25 ya da 1250) → sorulmadan kullanılmaz. */
const ambiguous = (s) => /^[1-9]\d{0,2}[.,]\d{3}$/.test(String(s ?? '').trim());
/** Ölçek alanı: "50", "1:50" ya da "1/50" → N; belirsiz ya da geçersizse NaN. */
export function parseScale(s) {
  const v = String(s ?? '').trim().replace(/^1\s*[:/]\s*/, '');
  return ambiguous(v) ? NaN : parseLength(v);
}
/** Gerçek uzunluk: metrede üç ondalık olağandır (1,250 m); mm ve cm'de belirsiz sayılır. */
export const parseReal = (s, unitMm = 1) => (unitMm < 1000 && ambiguous(s) ? NaN : parseLength(s));

/** Ölçülen uzunluğun (çizim birimi, mm) gerçek değerinden yeni N; hesaplanamazsa NaN. */
export function scaleFromLength(n, measured, real, unitMm = 1) {
  const v = (n * real * unitMm) / measured;
  return measured > 0 && real > 0 && v >= 0.001 && v <= 1e6 ? v : NaN;
}

/** Belgenin f kat büyütülmüş yükleme verisi (belgeye dokunmaz). */
export function scaledDb(doc, f) {
  const m = [f, 0, 0, f, 0, 0];
  return {
    header: { ...doc.header, INSUNITS: 4, LTSCALE: doc.ltscale * f },
    blocks: [], ltypeDefs: new Map(doc.ltypes),
    layers: [...doc.layers.values()].map((L) => ({ name: L.name, color: parseInt(String(L.color).slice(1), 16), off: L.off, frozen: L.frozen })),
    entities: doc.order.map((id) => {
      const { _src, ...rest } = doc.items.get(id).e; // resim verisi (büyük dizge) kopyalanmaz
      const e = structuredClone(rest);
      transformEntity(e, m);
      if (_src != null) e._src = _src;
      return e;
    }),
  };
}

/** Çizimi 1:n ölçeğine getirir; bakılan yer ve katman görünürlüğü korunur. */
export function applyPdfScale(H, n) {
  const doc = H.modelDoc, f = n / pdfScale(doc);
  if (!(f > 0) || !Number.isFinite(f)) return false;
  if (Math.abs(f - 1) > 1e-12) {
    const db = scaledDb(doc, f), r = H.renderer, v = r?.view;
    H.editor?.cancel?.(true);
    H.editor?.sel?.clear?.();
    if (H.editor) H.editor.measure = null; // eski ölçekteki sonuç ekranda kalmasın
    doc.load(db, doc.name);
    if (v) r.view = { ...v, cx: v.cx * f, cy: v.cy * f, s: v.s / f };
    setPdfScale(doc, n);
    H.renderLayers?.();
    doc.emit('change');
    r?.request?.();
  }
  H.toast?.(t('PDF ölçeği 1:{n}. Ölçümler gerçek boyuttadır (mm).', { n: n.toLocaleString(numLocale(), { maximumFractionDigits: 3 }) }));
  return true;
}

export function openPdfScale(H) {
  const doc = H.modelDoc;
  if (!isPdfDoc(doc)) return;
  const { h } = H, cur = pdfScale(doc), last = H.app?.lastDistance > 0 ? H.app.lastDistance : 0;
  const show = (v) => String(+v.toFixed(3)); // alan değeri: dilden bağımsız rakam
  return H.openDlg((f, resolve, close) => {
    const n = h('input', { type: 'text', inputmode: 'decimal', value: show(cur), autofocus: true });
    const real = h('input', { type: 'text', inputmode: 'decimal' });
    const unit = h('select', { 'aria-label': t('Birim') }, ...[['mm', 1], ['cm', 10], ['m', 1000]].map(([l, v]) => h('option', { value: String(v) }, l)));
    const err = h('p', { class: 'muted', role: 'alert' });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = real.value.trim() ? scaleFromLength(cur, last, parseReal(real.value, Number(unit.value)), Number(unit.value)) : n.value.trim() === show(cur) ? cur : parseScale(n.value);
      if (!(v >= 0.001 && v <= 1e6)) { err.textContent = t('Geçerli bir sayı yazın (örn. 50 ya da 12,5).'); return; }
      resolve(true); close();
      try { applyPdfScale(H, v); } catch (ex) { console.error(ex); H.toast?.(t('Ölçek uygulanamadı: {message}', { message: ex.message }), true); }
    });
    f.append(h('h2', {}, t('PDF ölçeği')),
      h('p', {}, t('PDF kâğıt boyutunda açılır. Gerçek uzunluk ölçmek için paftada yazan ölçeği girin.')),
      h('label', {}, t('Ölçek 1:N'), n),
      last
        ? h('div', { class: 'row' }, h('label', {}, t('Ölçek yazmıyorsa: son ölçtüğünüz {d} mm gerçekte ne kadar?', { d: last.toLocaleString(numLocale(), { maximumFractionDigits: 3 }) }), real), unit)
        : h('p', { class: 'muted' }, t('Ölçek yazmıyorsa: önce boyunu bildiğiniz bir çizgiyi Ölç ile ölçün, sonra bu pencereyi yeniden açın.')),
      err,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'submit' }, t('Uygula'))));
  });
}
