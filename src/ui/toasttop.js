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
const MAX_LINES = 8;
/**
 * Bildirimi yazar. Aynı işlemde art arda gelen iletilerde ekrandaki uyarı (err) silinmez, yenisi altına eklenir; kullanıcı bir şey yaptıktan sonra ya da
 * süresi dolunca silinir. Her ileti ayrı satır öğesidir: komut geçmişi (src/ext/cmdline.js) yalnız eklenen satırı yazar.
 * @returns {number} ekranda kalacağı süre (ms); uzun ileti (kayıt yolu + kayıplar) okunabilsin
 */
export function putToast(el, msg, err = false, now = Date.now()) {
  const text = String(msg), all = el._lines || [];
  let keep = all.filter((l) => l.err && now < el._until && l.at >= (el._touch || 0) && !text.includes(l.text));
  keep = keep.slice(Math.max(0, keep.length - MAX_LINES + 1));
  for (const l of all) if (!keep.includes(l)) l.node.remove();
  const node = el.ownerDocument.createElement('div');
  node.textContent = text; node.className = err ? 'err' : '';
  el.append(node);
  el._lines = [...keep, { text, err: !!err, at: now, node }];
  const bad = el._lines.some((l) => l.err), ms = Math.max(bad ? 6000 : 3500, Math.min(bad ? 20000 : 12000, el._lines.reduce((n, l) => n + l.text.length, 0) * 60));
  el.classList.toggle('err', bad); el._until = now + ms;
  return ms;
}
/** Kullanıcı tıkladı ya da tuşa bastı: ekrandaki uyarılar önceki işlemindir, sonraki ileti yerlerine geçer */
export const touchToast = (el, now = Date.now()) => { el._touch = now; };
/** Bildirim ekrandayken açılan pencere onu örtmesin; kullanıcı girişi izlenir */
export function watchToast(el, doc = document) {
  doc.addEventListener('toggle', (e) => { if (e.newState === 'open' && e.target?.tagName === 'DIALOG' && el.classList.contains('on')) raiseToast(el, doc); }, true);
  for (const k of ['pointerdown', 'keydown']) doc.defaultView?.addEventListener(k, () => touchToast(el), true);
}
