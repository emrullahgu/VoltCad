// Ü5.3 — Sanal liste / ızgara ve tembel önizleme: yalnız görünen satırlar DOM'da durur (5.000 katman, 2.000 blok).
// range() saftır; VirtList ve lazyQueue yalnız DOM üretir, veri bilmez.

/** Görünen öğe aralığı [from, to). cols: satırdaki öğe sayısı (liste: 1) */
export function range({ scrollTop, height, rowH, count, cols = 1, overscan = 6 }) {
  const rows = Math.ceil(count / cols);
  const a = Math.max(0, Math.min(rows, Math.floor(Math.max(0, scrollTop) / rowH) - overscan));
  const b = Math.max(a, Math.min(rows, Math.ceil((Math.max(0, scrollTop) + Math.max(0, height)) / rowH) + overscan));
  return [a * cols, Math.min(count, b * cols)];
}
/** i. öğenin görünmesi için gereken kaydırma (zaten görünüyorsa aynı değer) */
export function scrollFor({ i, scrollTop, height, rowH, cols = 1 }) {
  const y = Math.floor(i / cols) * rowH;
  if (y < scrollTop) return y;
  if (y + rowH > scrollTop + height) return Math.max(0, y + rowH - height);
  return scrollTop;
}

/**
 * @param {HTMLElement} scroller  kaydırılan kap (yükseklik CSS'ten)
 * @param {{rowH: number, tileW?: number, render: (i: number) => HTMLElement, overscan?: number, head?: number}} o
 *   tileW: verilirse ızgara (sütun sayısı genişlikten); head: kaydırıcının içindeki yapışkan başlığın yüksekliği
 */
export function createVirtList(scroller, o) {
  const doc = scroller.ownerDocument || document;
  const pane = doc.createElement('div');
  pane.className = 'vl-pane';
  pane.style.position = 'relative';
  scroller.append(pane);
  const live = new Map(); // dizin → öğe
  let count = 0, cols = 1, raf = 0, dead = false;
  const viewH = () => Math.max(0, (scroller.clientHeight || 0) - (o.head || 0));
  const place = (el, i) => {
    const s = el.style;
    s.position = 'absolute'; s.top = `${Math.floor(i / cols) * o.rowH}px`; s.height = `${o.rowH}px`;
    if (o.tileW) { s.left = `${((i % cols) * 100) / cols}%`; s.width = `${100 / cols}%`; } else { s.left = '0'; s.right = '0'; }
  };
  function draw() {
    raf = 0;
    if (dead) return;
    const c = o.tileW ? Math.max(1, Math.floor((pane.clientWidth || scroller.clientWidth || o.tileW) / o.tileW)) : 1;
    if (c !== cols) { cols = c; clear(); }
    pane.style.height = `${Math.ceil(count / cols) * o.rowH}px`;
    const [a, b] = range({ scrollTop: scroller.scrollTop || 0, height: viewH(), rowH: o.rowH, count, cols, overscan: o.overscan });
    // odaktaki satır (yazılan ad, açık hücre denetimi) kaydırılınca da kalır: yazılan yitmesin
    const act = doc.activeElement, busy = act && act !== scroller ? act : null;
    for (const [i, el] of [...live]) if ((i < a || i >= b) && !(busy && i < count && el.contains(busy))) { el.remove(); live.delete(i); }
    for (let i = a; i < b; i++) if (!live.has(i)) { const el = o.render(i); place(el, i); live.set(i, el); pane.append(el); }
  }
  function clear() { for (const el of live.values()) el.remove(); live.clear(); }
  const later = () => { if (!raf) raf = (globalThis.requestAnimationFrame || ((f) => setTimeout(f, 0)))(draw); };
  scroller.addEventListener('scroll', later, { passive: true });
  // palet gizliyken yükseklik 0'dır; görünür olunca / boyutlanınca yeniden çizilir
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(later) : null;
  ro?.observe(scroller);
  return {
    pane, draw,
    get count() { return count; }, get cols() { return cols; },
    /** Veriler değişti: görünen satırlar yeniden kurulur, kaydırma korunur */
    refresh(n = count) { count = n; clear(); draw(); },
    /** Tek satırı yeniler (görünmüyorsa bir şey yapmaz) */
    refreshRow(i) { const old = live.get(i); if (!old) return; const el = o.render(i); place(el, i); old.replaceWith(el); live.set(i, el); },
    each(fn) { for (const [i, el] of live) fn(el, i); },
    row: (i) => live.get(i) || null,
    page: () => Math.max(1, Math.floor(viewH() / o.rowH)),
    scrollTo(i) {
      const y = scrollFor({ i, scrollTop: scroller.scrollTop || 0, height: viewH(), rowH: o.rowH, cols });
      if (y !== scroller.scrollTop) scroller.scrollTop = y;
      draw();
    },
    destroy() { dead = true; scroller.removeEventListener('scroll', later); ro?.disconnect(); clear(); pane.remove(); },
  };
}

/**
 * Tembel iş kuyruğu (önizlemeler): işler boş karelerde, kare başına budget ms ile yapılır. Belgeden çıkmış öğenin işi
 * atlanır (hızlı kaydırmada görünmeyen önizleme hesaplanmaz).
 */
export function createLazyQueue({ budget = 8, now = () => performance.now(), next = (f) => (globalThis.requestAnimationFrame || ((g) => setTimeout(g, 0)))(f) } = {}) {
  let q = [], on = false;
  const run = () => {
    const t0 = now();
    while (q.length && now() - t0 < budget) { const { el, job } = q.shift(); if (el.isConnected !== false) { try { job(el); } catch { /* çizilemeyen önizleme boş kalır */ } } }
    if (q.length) next(run); else on = false;
  };
  return { push(el, job) { q.push({ el, job }); if (!on) { on = true; next(run); } }, clear() { q = []; }, get size() { return q.length; } };
}

/** Klavye ile seçim taşıma: tuş → yeni dizin | null */
export function moveIndex(key, i, { count, cols = 1, page = 10 }) {
  if (!count) return null;
  const to = { ArrowDown: i + cols, ArrowUp: i - cols, ArrowRight: cols > 1 ? i + 1 : null, ArrowLeft: cols > 1 ? i - 1 : null, Home: 0, End: count - 1, PageDown: i + page * cols, PageUp: i - page * cols }[key];
  return to == null ? null : Math.max(0, Math.min(count - 1, i < 0 && key !== 'End' ? 0 : to));
}

/** Fare / klavye seçimi (Windows listesi): Ctrl/⌘ ekle-çıkar, Shift aralık. list: sıralı anahtarlar. sel: Set (değişmez) → {sel, anchor} */
export function pickKeys(list, sel, anchor, key, { ctrl = false, shift = false } = {}) {
  if (shift && anchor != null && list.includes(anchor)) {
    const a = list.indexOf(anchor), b = list.indexOf(key), run = list.slice(Math.min(a, b), Math.max(a, b) + 1);
    return { sel: new Set(ctrl ? [...sel, ...run] : run), anchor };
  }
  if (ctrl) { const s = new Set(sel); if (s.has(key)) s.delete(key); else s.add(key); return { sel: s, anchor: key }; }
  return { sel: new Set([key]), anchor: key };
}
