// Ü3.1 — Seçim modelinin arayüzü: seçim döngüsü liste kutusu (SELECTIONCYCLING 2), durum çubuğu düğmesi, Ctrl+W ve
// Shift+Boşluk. Mantık: src/selection.js. Ayrıntı: docs/features/secim.md.
import { registerInit } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { t } from '../i18n.js';
import { TYPE_TR } from '../qprops.js';
import { showMenu } from './ctxmenu.js';
import { cycleHover, cycleLasso, toggleCycling, cyclingOn } from '../selection.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';

/** Liste kutusunun öğeleri: nesne türü ve katmanı; üzerine gelince çizimde vurgulanır */
export function cycleItems(ed, ids, pick) {
  const mark = (id) => { ed.r.hover = id; ed.r.requestOverlay?.(); };
  return [
    ...ids.slice(0, 30).map((id) => {
      const e = ed.doc.items.get(id).e;
      return { id: 'cyc:' + id, label: `${TYPE_TR[e.type] || e.type} — ${e.layer ?? '0'}`, hover: () => mark(id), run: () => { pick(id); ed.canvas?.focus?.(); } };
    }),
    '-',
    { id: 'cyc:none', label: t('Hiçbiri'), hover: () => mark(null), run: () => mark(null) },
  ];
}

registerInit((H) => {
  if (!HAS_DOM || !H?.editor?.canvas) return;
  const ed = H.editor;
  H.app.selectionCycleList = (ids, [sx, sy], pick) => {
    const r = ed.canvas.getBoundingClientRect();
    return showMenu(r.left + sx + 12, r.top + sy + 12, cycleItems(ed, ids, pick), { title: t('Seçim') });
  };
  // Ü3.2: "n bulundu" komut geçmişine yazılır (AutoCAD); bildirim balonu her tıkta araya girmez
  H.app.selectionMessage = (m) => { if (H.app.cmdline?.answer) H.app.cmdline.answer(m); else H.app.message?.(m); };
  const btn = H.h('button', { class: 'tbtn toggle', type: 'button', 'data-xtoggle': 'cycle', title: t('Seçim döngüsü (Ctrl+W): üst üste nesnelerde seçim listesi; Shift+Boşluk ile de gezilir'), onclick: () => { toggleCycling(); ed.canvas.focus(); } }, t('DÖNGÜ'));
  const sync = () => btn.classList.toggle('on', cyclingOn());
  sync();
  document.getElementById('toggleGroup')?.append(btn);
  SYSVARS.on((ev) => { if (ev.type === 'change' && ev.name === 'SELECTIONCYCLING') { sync(); ed.r.requestOverlay?.(); } });
  window.addEventListener('keydown', (e) => {
    if (document.getElementById('dlg')?.open) return;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !(a.id === 'cmdInput' && !a.value)) return;
    if (a?.isContentEditable) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
    if (e.key === ' ' && cycleLasso(ed)) { stop(); return; } // kement: Pencere → Kesişen → Çit
    if (e.key === ' ' && e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) { if (cycleHover(ed)) stop(); return; }
    if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'w') {
      stop(); // tarayıcı sekmesinde tuş tarayıcıya aittir ve buraya gelmez; masaüstü ve kurulu uygulamada çalışır
      H.toast?.(toggleCycling() ? t('Seçim döngüsü açık') : t('Seçim döngüsü kapalı'));
    }
  }, true);
});
