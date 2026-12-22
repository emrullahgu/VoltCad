// Ü4.7 Tarama desen paleti (küçük resimli ızgara): kategori düğmeleri, arama, tıkla = seç, çift tıkla = seç ve uygula.
// Hem HATCH iletişim kutusunun içinde (src/ext/hatch2.js) hem HPPALETTE penceresinde (src/ext/hatch3.js) kullanılır.
// Hyperscript `h` ana uygulamadan gelir (getHost().h); küçük resim parçaları saf mantıkta (src/hatchlib.js thumbSegments).
import { paletteEntries, thumbSegments, CATEGORY_LABELS } from './hatchlib.js';
import { t } from './i18n.js';

const TW = 64, TH = 44;

/** Küçük resmi tuvale çizer (koyu çizgi, açık zemin) */
export function drawThumb(cv, pattern) {
  const ctx = cv?.getContext?.('2d');
  if (!ctx) return;
  const w = cv.width, hh = cv.height;
  ctx.clearRect(0, 0, w, hh);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, hh);
  const r = thumbSegments(pattern, w, hh);
  if (r.solid) { ctx.fillStyle = '#4a5568'; ctx.fillRect(0, 0, w, hh); return; }
  ctx.strokeStyle = '#1a202c'; ctx.lineWidth = 1; ctx.beginPath();
  for (const [x0, y0, x1, y1] of r.segs) { ctx.moveTo(x0, y0); if (x0 === x1 && y0 === y1) ctx.lineTo(x0 + 1, y0); else ctx.lineTo(x1, y1); }
  ctx.stroke();
}

/**
 * Palet öğesi kurar.
 * @param {Function} h hyperscript
 * @param {{user?:Map, current?:()=>string|null, onPick?:(name:string)=>void, onActivate?:(name:string)=>void, category?:string, solid?:boolean}} o
 * @returns {HTMLElement & {refresh:Function, select:Function}}
 */
export function buildPalette(h, o = {}) {
  let cat = o.category || 'ALL', query = '', sel = o.current?.() || null;
  const grid = h('div', { class: 'hatch-palette-grid', role: 'listbox', style: `display:grid;grid-template-columns:repeat(auto-fill,minmax(${TW + 14}px,1fr));gap:6px;max-height:260px;overflow:auto;padding:2px` });
  const search = h('input', { type: 'search', placeholder: t('Desen ara (ad / açıklama)'), style: 'flex:1;min-width:120px' });
  const cats = ['ALL', 'ANSI', 'ISO', 'GENEL', 'VOLTCAD', 'USER'];
  const catBtns = cats.map((k) => h('button', { class: 'btn small', type: 'button', 'data-cat': k, onclick: () => { cat = k; render(); } }, CATEGORY_LABELS[k]));
  let shown = []; // süzgeçten geçen desenler (Enter ilkini seçer)
  const render = () => {
    for (const b of catBtns) b.classList?.toggle?.('primary', b.getAttribute?.('data-cat') === cat);
    const list = paletteEntries({ user: o.user, category: cat, query }).filter((x) => o.solid || x.cat !== 'SOLID');
    shown = list;
    if (!list.length) { grid.replaceChildren(h('p', { class: 'muted' }, t('Desen bulunamadı'))); return; }
    grid.replaceChildren(...list.map((x) => {
      const cv = h('canvas', { width: TW, height: TH, style: 'display:block;margin:0 auto;border:1px solid #888;border-radius:3px' });
      const cell = h('div', {
        class: 'hatch-palette-cell', role: 'option', title: x.desc ? `${x.name} — ${x.desc}` : x.name, tabindex: '0', 'data-name': x.name,
        style: 'cursor:pointer;text-align:center;font-size:10px;padding:3px;border-radius:4px;' + (x.name === sel ? 'outline:2px solid #3182ce;' : ''),
        onclick: () => { sel = x.name; render(); o.onPick?.(x.name); },
        ondblclick: () => { sel = x.name; o.onPick?.(x.name); o.onActivate?.(x.name); },
        onkeydown: (ev) => { if (ev.key === 'Enter') { sel = x.name; o.onPick?.(x.name); o.onActivate?.(x.name); } },
      }, cv, h('div', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, x.name));
      try { drawThumb(cv, x.pattern); } catch { /* tuval yok */ }
      return cell;
    }));
  };
  search.addEventListener?.('input', () => { query = search.value; render(); });
  // Enter: formu (method=dialog) göndermeden adı tam eşleşen ya da ilk deseni seçer
  search.addEventListener?.('keydown', (ev) => {
    if (ev.key !== 'Enter') return;
    ev.preventDefault(); ev.stopPropagation?.();
    if (query !== search.value) { query = search.value; render(); }
    const q = String(query).trim().toUpperCase();
    const x = q && (shown.find((p) => p.name === q) || shown[0]);
    if (x) { sel = x.name; render(); o.onPick?.(x.name); }
  });
  const el = h('div', { class: 'hatch-palette' }, h('div', { style: 'display:flex;gap:4px;flex-wrap:wrap;align-items:center;margin-bottom:4px' }, ...catBtns, search), grid);
  el.refresh = () => { sel = o.current?.() ?? sel; render(); };
  el.select = (name) => { sel = name; render(); };
  render();
  return el;
}
