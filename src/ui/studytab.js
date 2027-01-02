// Ağ etüdü sekmelerinin (yük akışı, dengesiz akış, harmonik ağ) büyük projede ortak işleri: uzun tabloyu parça parça kurma,
// başka çizim açılınca eski sonucu bırakma. Belge: docs/features/perf.md "Büyük proje"
import { registerInit, onActiveDoc, getHost } from '../ext-api.js';
import { resultWatch } from '../resultwatch.js';
import { t, tn, getLang, getOutLang } from '../i18n.js';
import { symbolInfo, ATTR_TAGS } from '../electrical.js';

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

/** Blok elektrik sembolü mü: bilinen sembol, PANO / DEVRE / GUC özniteliği ya da içinde böyle bir blok. Tanımı bulunmayan blok bilinmediği için sayılır */
function isElectrical(e, blocks, seen = new Set()) {
  if (e?.type !== 'INSERT') return false;
  if (symbolInfo(e.name) || (e.attribs || []).some((a) => ATTR_TAGS.includes(a.tag))) return true;
  if (seen.has(e.name)) return false;
  seen.add(e.name);
  const b = blocks?.get?.(e.name);
  return !b || (b.entities || []).some((x) => (x.type === 'ATTDEF' ? ATTR_TAGS.includes(x.tag) : isElectrical(x, blocks, seen)));
}
/** Çizim adımı elektrik sembolüne dokunuyor mu (kapı, mobilya gibi mimari blok etüdü eskitmez) */
const hasSymbol = (op, blocks) => (op?.changes || []).some((c) => isElectrical(c.before, blocks) || isElectrical(c.after, blocks)) || (op?.ops || []).some((o) => hasSymbol(o, blocks));
/**
 * Açık sekmedeki sonucun hesaplandığı ağ, cetvel ya da ayar değişince (geri al / yinele dahil) sekmenin başına "eski" uyarısı koyar. Etüt
 * kendiliğinden yinelenmez: büyük projede uzun sürer. Çizim adımı yalnız yük sembolüne dokunursa sayılır.
 * @param {() => object[]} settings etüdün okuduğu, varsayılanla tamamlanmış ayarlar: ilk kez açılan başka bir sekmenin yazdığı varsayılanlar ve
 *   "rapora ekle" seçimi (report) sonucu değiştirmez
 * @param {{button?: string}} [o] button: sekmeyi yeniden hesaplayan düğmenin adı
 * @returns {(el: HTMLElement) => void} sekme çizildikten sonra çağrılır
 */
export function staleMark(settings, { button = t('Yeniden hesapla') } = {}) {
  let el = null;
  const doc = () => getHost()?.modelDoc || getHost()?.doc || null;
  const sig = () => { const P = getHost()?.project?.(); try { return JSON.stringify([P?.list, P?.source, doc()?.net ?? null, settings(), P?.ext?.demand ?? null, P?.ext?.catalog?.items ?? null], (k, v) => (k === 'report' ? undefined : v)); } catch { return ''; } };
  const watch = resultWatch(() => {
    if (el?.firstChild) el.prepend(getHost().h('div', { class: 'bad', style: 'font-weight:700;margin-bottom:6px', 'data-stale': '1' }, t('Bu sonuç eski: ağ modeli, pano cetveli ya da ayarlar hesaptan sonra değişti. "{button}" düğmesine basın.', { button })));
  }, () => null, { uses: (op) => hasSymbol(op, doc()?.blocks), sig });
  return (x) => { el = x; watch.arm(doc()); };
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
