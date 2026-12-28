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

/**
 * Alan kapanınca (değişiklik) pencere büyüyüp basılan düğme farenin altından kayarsa tarayıcı "click" göndermez, ilk tıklama kaybolurdu.
 * Fare yerinden oynamadan bırakıldıysa ve düğme bastıktan sonra yer değiştirdiyse düğmeye basılmış sayılır. Fareyi düğmenin dışına
 * çekip bırakmak yine vazgeçmektir; yeniden çizilip kaldırılan düğmeye basılmaz.
 */
export function installSteadyClick(root) {
  let p = null;
  const top = (b) => { const r = b.getBoundingClientRect(); return [r.left, r.top]; };
  root.addEventListener('pointerdown', (e) => { const b = e.button === 0 && e.isPrimary !== false ? e.target?.closest?.('button') : null; p = b ? { b, at: top(b), x: e.clientX, y: e.clientY } : null; }, true);
  root.addEventListener('pointercancel', () => { p = null; }, true);
  root.addEventListener('pointerup', (e) => {
    const q = p; p = null;
    if (!q || q.b.contains(e.target) || !q.b.isConnected || q.b.disabled || Math.hypot(e.clientX - q.x, e.clientY - q.y) > 4) return;
    const [x, y] = top(q.b);
    if (Math.abs(x - q.at[0]) > 1 || Math.abs(y - q.at[1]) > 1) q.b.click();
  }, true);
}
