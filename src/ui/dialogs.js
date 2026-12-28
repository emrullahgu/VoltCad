// Ortak pencere (#dlg): tek <dialog> öğesi sırayla yeniden kullanılır.
import { t } from '../i18n.js';

/**
 * #dlg tek öğedir: yanıtlanmadan başka pencere yerini alırsa (ör. Gezgin'den dosya açılınca) openDlg'in sözü hiç çözülmez; "kayıt sürüyor"
 * kilidi tutan akış bütün oturumda takılı kalırdı. Bu sarmalayıcı, form belgeden ayrılınca Esc gibi null verir (src/ext/checkout.js ask()).
 */
export const abortable = (openDlg) => function openAbortable(build) {
  let form = null, settle = null;
  const p = openDlg((f, resolve, close) => { form = f; settle = resolve; build(f, resolve, close); });
  const tv = setInterval(() => { if (form?.isConnected === false && !form._held) settle(null); }, 100);
  return Promise.resolve(p).finally(() => clearInterval(tv));
};

/** Pencere içindeki yan kutularda (stil adı, süzgeç adı…) Enter pencerenin birincil düğmesine değil kutunun kendi işine (run) basar */
export function enterRuns(run, ...els) {
  for (const el of els) el.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || e.isComposing) return; e.preventDefault(); if (!e.repeat) run(); });
}

/**
 * Pencere kapanınca odak yazı kutusuna (komut satırı) döner, ama tarayıcı imleci ancak bir sonraki ekran çiziminde koyar; ekran geç çizilirse
 * o arada basılan harfler kaybolurdu. İmleç hemen konur.
 */
function caretBack(a = globalThis.document?.activeElement) {
  try { a?.setSelectionRange?.(a.value.length, a.value.length); } catch { /* sayı kutusu: imleç konumu yok */ }
}
/** @param {Function} h DOM oluşturucu  @param {() => HTMLDialogElement} getDlg */
/** onFail(err): pencere kurulamadı (sessizce hiçbir şey açılmamasın) */
export function createDialogs(h, getDlg, onFail = null) {
  /** build(form, resolve, close); pencere yanıtsız kapanırsa (Esc) null */
  function openDlg(build) {
    const dlg = getDlg();
    dlg.replaceChildren();
    dlg.oncancel = null; // önceki LISP (DCL) penceresinin Esc işleyicisi bu pencereyi engellemesin
    return new Promise((resolve) => {
      const form = h('form', { method: 'dialog' });
      try { build(form, resolve, () => { dlg.close(); caretBack(); }); } catch (err) { console.error(err); onFail?.(err); throw err; }
      dlg.append(form);
      // 'close' olayı görev olarak kuyruklanır: art arda açılan iki pencerede ilkinin olayı ikinci açıkken gelir;
      // pencere açıksa olay öncekine aittir ve bu pencereyi yanıtlamaz
      dlg.onclose = () => { if (!dlg.open) resolve(null); };
      dlg.showModal();
      form.querySelector('[autofocus]')?.focus();
    });
  }
  /** alt: üçüncü seçeneğin düğmesi; seçilirse yanıt 'alt'. Açık bir pencerenin içinden sorulursa (istasyonu sil, LISP alert…) o pencere, yazılanlarla birlikte yanıttan sonra geri gelir */
  function confirmDialog(title, text, ok = t('Tamam'), alt = '') {
    const dlg = getDlg(), kids = dlg.open ? [...(dlg.childNodes || [])] : [], { onclose, oncancel } = dlg, act = kids.length ? document.activeElement : null;
    for (const k of kids) k._held = true;
    const back = () => {
      for (const k of kids) k._held = false;
      if (!kids.length || dlg.open) return; // soru sürerken başka pencere açıldı
      dlg.replaceChildren(...kids);
      dlg.onclose = onclose; dlg.oncancel = oncancel;
      dlg.showModal();
      if (dlg.contains(act)) act.focus?.();
    };
    return openDlg((f, resolve, close) => {
      f.append(h('h2', {}, title), h('p', { class: 'muted' }, text), h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        alt ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('alt'); close(); } }, alt) : '',
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(true); close(); } }, ok)));
    }).then((v) => { back(); return v === 'alt' ? v : !!v; });
  }
  return { openDlg, confirmDialog };
}
