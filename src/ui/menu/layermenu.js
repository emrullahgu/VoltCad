// Ü5.4 — Katmanlar paletinde satıra sağ tık menüsü. İşler -LAYER komutuyla yapılır: geçmişe girer, makroya kaydedilir.
import { t } from '../../i18n.js';
import * as SO from '../../selectobj.js';

/** Komut satırı dizisi: süren komut kesilmez (-LAYER şeffaftır) */
function layerCommand(ed, ...answers) {
  if (ed.tool || ed.pendingCommand) ed.input("'-LAYER"); else ed.run('-LAYER');
  for (const a of answers) ed.input(a);
  ed.enter();
}
/** Joker (* ?) ya da virgül içeren ad -LAYER'da kalıp sayılır: yanlış katmana dokunulmasın */
const isPattern = (n) => /[*?,]/.test(n);

/**
 * @param {object} ed  düzenleyici
 * @param {string} name  katman adı
 * @returns {Array} showMenu öğeleri
 */
export function layerMenu(ed, name, { review = false } = {}) {
  const L = ed.doc.layers.get(name);
  if (!L) return [];
  const bad = isPattern(name) || review, cur = ed.currentLayer === name;
  const cmd = (label, ...a) => ({ label, disabled: bad, run: () => layerCommand(ed, ...a) });
  const ids = () => [...ed.doc.items].filter(([, it]) => it.e.layer === name && ed.doc.isVisible(it) && !ed.doc.isLocked(it)).map(([id]) => id);
  return [
    { ...cmd(t('Geçerli yap'), 'Set', name), disabled: bad || cur || !!L.frozen },
    '-',
    L.off ? cmd(t('Aç'), 'ON', name) : cmd(t('Kapat'), 'OFF', name),
    { ...(L.frozen ? cmd(t('Çöz'), 'Thaw', name) : cmd(t('Dondur'), 'Freeze', name)), ...(cur && !L.frozen ? { disabled: true } : {}) },
    L.locked ? cmd(t('Kilidi aç'), 'Unlock', name) : cmd(t('Kilitle'), 'LOck', name),
    '-',
    { label: t('Katmandaki nesneleri seç'), run: () => { const a = ids(); if (a.length) SO.applyIds(ed, a); else ed.app.message(t('Bu katmanda seçilebilir nesne yok')); } },
    cmd(t('Yalnız bu katmanı göster'), 'OFF', '*', 'ON', name),
    { label: t('Bütün katmanları aç'), disabled: review, run: () => layerCommand(ed, 'ON', '*') },
  ];
}
