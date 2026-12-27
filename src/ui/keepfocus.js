// Değişince yeniden çizilen pencerelerde klavye odağı: çizimden önce odaktaki alan, çizimden sonra aynı sıradaki alandır.
// Tab ya da fareyle başka alana geçerken gelen değişiklikte odak hedef alana gider.
const FOCUS = 'input,select,textarea,button';
/**
 * box: odağın gezdiği bütün alanları içermeli (dışındaki alana tıklanınca odak geri alınırdı). sel: sayılacak öğeler; sayısı çizimle
 * değişen düğmeler varsa yalnız alanlar verilir.
 * @returns {(draw: () => void) => void}
 */
export function keepFocus(box, sel = FOCUS) {
  const list = () => [...box.querySelectorAll(sel)];
  let next = -1;
  if (!box.addEventListener) return (draw) => draw(); // DOM'suz çizim
  box.addEventListener('focusin', () => { next = -1; });
  box.addEventListener('keydown', (e) => {
    next = -1; if (e.key !== 'Tab' || e.defaultPrevented) return;
    const a = list(); let i = a.indexOf(e.target); const step = e.shiftKey ? -1 : 1;
    do i += step; while (a[i]?.disabled);
    next = i;
  });
  box.addEventListener('pointerdown', (e) => { next = list().indexOf(e.target.closest?.(sel)); });
  return (draw) => {
    const act = document.activeElement, inside = act && act !== box && box.contains(act);
    const i = inside && next < 0 ? list().indexOf(act) : next >= 0 ? next : -1;
    const kind = i >= 0 ? list()[i]?.tagName : '';
    const top = [...box.querySelectorAll('div')].map((d) => d.scrollTop);
    draw();
    [...box.querySelectorAll('div')].forEach((d, k) => { if (top[k]) d.scrollTop = top[k]; });
    next = -1;
    const el = i >= 0 ? list()[i] : null;
    if (el && el.tagName === kind && !el.disabled) el.focus({ preventScroll: true });
  };
}
