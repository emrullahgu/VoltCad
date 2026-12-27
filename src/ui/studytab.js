// Ağ etüdü sekmelerinin (yük akışı, dengesiz akış, harmonik ağ) büyük projede ortak işleri: uzun tabloyu parça parça kurma,
// başka çizim açılınca eski sonucu bırakma. Belge: docs/features/perf.md "Büyük proje"
import { registerInit, onActiveDoc, getHost } from '../ext-api.js';
import { t, tn, getLang, getOutLang } from '../i18n.js';

const docIds = new WeakMap();
let docSeq = 0;
/** Etüt önbelleği anahtarının cetvel ve ayar dışındaki bölümü: çizim nesnesi, metinlerin dili, katalog (proje kayıtları ve deponun sürümü) */
export function studyStamp(doc, project, catalogVersion = 0) {
  if (doc && typeof doc === 'object' && !docIds.has(doc)) docIds.set(doc, ++docSeq);
  return [docIds.get(doc) ?? 0, getLang(), getOutLang(), catalogVersion, project?.ext?.catalog?.items ?? null];
}

/** Bir kerede kurulan satır: 3000 devrede dengesiz akış sekmesi 200 bin öğe kuruyordu */
export const ROW_STEP = 200;
/**
 * Uzun tablonun gövdesi: ilk `step` öğe kurulur, kalanı kaydırınca ya da son satırdaki "… n satır daha" düğmesiyle eklenir (satır gizlenmez).
 * @param {Function} h DOM oluşturucu  @param {object[]} items  @param {(o: object, i: number) => object|object[]} row satır ya da satırlar
 * @returns {{body: HTMLElement, scroll: (e: Event) => void}} scroll: kaydırılan kabın onscroll işleyicisi
 */
export function lazyRows(h, items, row, { step = ROW_STEP } = {}) {
  let n = 0, tail = null;
  const next = () => {
    const end = Math.min(items.length, n + step), out = [];
    for (; n < end; n++) out.push(...[row(items[n], n)].flat());
    tail = n < items.length ? h('tr', { 'data-more': String(items.length - n) }, h('td', { colspan: 99 }, h('button', { class: 'btn small', type: 'button', onclick: () => more() }, tn('… {n} satır daha', items.length - n)))) : null;
    return tail ? [...out, tail] : out;
  };
  const body = h('tbody', {}, ...next());
  const more = () => { tail?.remove(); body.append(...next()); };
  return { body, scroll: (e) => { const s = e.currentTarget; if (tail && s.scrollTop + s.clientHeight > s.scrollHeight - 300) more(); } };
}

/**
 * Çizim yüklenince (ya da sekmesi değişince) önceki çizimin sonucunu bırakır: önbellek ve gizli sekmenin tablosu bellekte kalmaz.
 * Görünen sekme yalnız yeni projede bu etüt varsa yeniden çizilir (çizmek etüdü projeye eklerdi); yoksa düğmesi kalır.
 */
export function releaseOnLoad({ key, panel, clear, render }) {
  registerInit((H) => {
    if (!H?.modelDoc?.on) return;
    onActiveDoc((k) => {
      if (k !== 'load') return;
      clear();
      setTimeout(() => {
        const el = panel(); if (!el?.firstChild) return;
        el.replaceChildren();
        if (!el.isConnected || el.classList.contains('hidden')) return;
        if (getHost()?.project?.()?.ext?.[key]) render(el);
        else el.append(getHost().h('button', { class: 'btn small primary', type: 'button', onclick: () => render(el) }, t('Yeniden hesapla')));
      }, 50); // pano projesi çizimden sonra gelir
    }, H);
  });
}
