// Bir pencerede alan değişince yenileme hata verirse eski sonuç geçerliymiş gibi ekranda kalmaz: sonuç kutuları gizlenir,
// pencerenin başına hata yazılır. Sonraki değişiklik hatasız yenilenince sonuçlar geri gelir.
import { t } from '../i18n.js';

export const STALE = 'vc-stale';
/** @param {(tag, attrs, ...kids) => Element} h */
export function createStaleGuard(h) {
  let root = null, timer = null;
  const rootOf = (el) => el?.closest?.('form') || el?.closest?.('[id^="tab-"]') || null;
  return {
    /** alan olayı başlarken (yakalama evresi) */
    begin(e) {
      root = rootOf(e.target); clearTimeout(timer); timer = setTimeout(() => { root = null; }, 0);
      if (root?.classList.contains(STALE)) { root.classList.remove(STALE); root.querySelector('.vc-stale-msg')?.remove(); }
    },
    /** o olayın dinleyicisi hata attı */
    fail(err) {
      if (!root || !err || root.classList.contains(STALE)) return;
      root.classList.add(STALE);
      root.prepend(h('div', { class: 'bad vc-stale-msg', role: 'alert' }, t('Hesap yenilenemedi, önceki sonuçlar gizlendi: {msg}', { msg: err.message || String(err) })));
    },
  };
}
export function installStaleGuard(h) {
  const g = createStaleGuard(h);
  for (const k of ['input', 'change', 'click']) document.addEventListener(k, g.begin, true);
  window.addEventListener('error', (e) => g.fail(e.error));
}
