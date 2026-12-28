// Bildirim (#toast) açık pencerenin (modal <dialog>) arkasında kalmasın. Modal pencere tarayıcının üst katmanındadır, z-index onu geçemez:
// pencere açıkken bildirim de popover olarak üst katmana alınır (tıklamayı engellemez), pencere yokken çizim alanındaki yerindedir.

/** Bildirim yazıldığında ve o görünürken pencere açıldığında çağrılır */
export function raiseToast(el, doc = document) {
  if (typeof el?.showPopover !== 'function') return;
  if (el.hasAttribute('popover')) el.removeAttribute('popover'); // açık popover da böyle kapanır; yeniden açılınca en üste gelir
  if (!doc.querySelector('dialog:modal')) return;
  el.setAttribute('popover', 'manual');
  el.showPopover();
}
/** Bildirim ekrandayken açılan pencere onu örtmesin */
export function watchToast(el, doc = document) {
  doc.addEventListener('toggle', (e) => { if (e.newState === 'open' && e.target?.tagName === 'DIALOG' && el.classList.contains('on')) raiseToast(el, doc); }, true);
}
