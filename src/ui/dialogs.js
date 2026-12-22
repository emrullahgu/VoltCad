// Ortak pencere (#dlg): tek <dialog> öğesi sırayla yeniden kullanılır.
import { t } from '../i18n.js';

/** @param {Function} h DOM oluşturucu  @param {() => HTMLDialogElement} getDlg */
export function createDialogs(h, getDlg) {
  /** build(form, resolve, close); pencere yanıtsız kapanırsa (Esc) null */
  function openDlg(build) {
    const dlg = getDlg();
    dlg.replaceChildren();
    return new Promise((resolve) => {
      const form = h('form', { method: 'dialog' });
      build(form, resolve, () => dlg.close());
      dlg.append(form);
      // 'close' olayı görev olarak kuyruklanır: art arda açılan iki pencerede ilkinin olayı ikinci açıkken gelir;
      // pencere açıksa olay öncekine aittir ve bu pencereyi yanıtlamaz
      dlg.onclose = () => { if (!dlg.open) resolve(null); };
      dlg.showModal();
      form.querySelector('[autofocus]')?.focus();
    });
  }
  function confirmDialog(title, text, ok = t('Tamam')) {
    return openDlg((f, resolve, close) => {
      f.append(h('h2', {}, title), h('p', { class: 'muted' }, text), h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(true); close(); } }, ok)));
    }).then((v) => !!v);
  }
  return { openDlg, confirmDialog };
}
