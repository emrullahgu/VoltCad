// Uzun süren açılışta "Vazgeç" (r6 bozuk-dosya): bozuk bir dosya okuyucuyu takarsa kullanıcı bekçi süresini (dakikalar) beklemesin.
// Okuma ayrı bir işçide sürer; vazgeçince işçi sonlandırılır, açık çizimler etkilenmez.
import { t } from '../i18n.js';

/**
 * #busy perdesine gecikmeli düğme. @param {() => void} onCancel @returns {() => void} kaldır (okuma bitti)
 * Esc de vazgeçer (yalnız düğme görünürken).
 */
export function offerCancel(onCancel, { after = 3000, slow = 30000, box = globalThis.document?.getElementById('busy') } = {}) {
  if (!box) return () => {};
  let el = null, note = null;
  const stop = () => { clearTimeout(t1); clearTimeout(t2); el?.remove(); note?.remove(); el = note = null; globalThis.removeEventListener?.('keydown', key, true); };
  const cancel = () => { stop(); onCancel(); };
  const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel(); } };
  const t1 = setTimeout(() => {
    el = document.createElement('button');
    el.type = 'button'; el.className = 'btn'; el.textContent = t('Vazgeç'); el.onclick = cancel;
    box.append(el); globalThis.addEventListener?.('keydown', key, true);
  }, after);
  const t2 = setTimeout(() => {
    note = document.createElement('p');
    note.className = 'muted'; note.textContent = t('Okuma uzun sürüyor. Dosya çok büyük ya da bozuk olabilir; beklemeyi sürdürebilir ya da vazgeçebilirsiniz.');
    box.insertBefore(note, el);
  }, slow);
  return stop;
}
