// Ü5.4 — Katmanlar paletinde satıra sağ tık menüsü. İşler -LAYER komutuyla yapılır: geçmişe girer, makroya kaydedilir.
import { t } from '../../i18n.js';
import * as SO from '../../selectobj.js';
import { runTransparent } from '../../cmdline/transparent.js';

/** Komut satırı dizisi: süren komut kesilmez (-LAYER şeffaftır) */
function layerCommand(ed, ...answers) {
  const depth = ed.transStack?.length || 0;
  if (ed.tool || ed.pendingCommand || ed.lispSelect) runTransparent(ed, "'-LAYER", (w) => ed.resolveTyped(w)); else ed.run('-LAYER');
  // başlamadıysa (en çok iç içe düzey, UNDEFINE, inceleme modu) yanıtlar süren komuta gitmesin
  if (ed.tool?.name !== 'layercl' || ((ed.transStack?.length || 0) === depth && depth)) return;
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
    L.off ? cmd(t('Aç'), 'ON', name) : cmd(t('Kapat'), 'OFF', name, ...(cur ? ['Yes'] : [])), // geçerli katmanda -LAYER onay ister
    { ...(L.frozen ? cmd(t('Çöz'), 'Thaw', name) : cmd(t('Dondur'), 'Freeze', name)), ...(cur && !L.frozen ? { disabled: true } : {}) },
    L.locked ? cmd(t('Kilidi aç'), 'Unlock', name) : cmd(t('Kilitle'), 'LOck', name),
    '-',
    { label: t('Katmandaki nesneleri seç'), disabled: !!ed.ptTool || !!SO.methodOf(ed), run: () => { const a = ids(); if (a.length) SO.applyIds(ed, a); else ed.app.message(t('Bu katmanda seçilebilir nesne yok')); } },
    // geçerli katman kapalı kalırsa yeni çizilen nesne görünmez: gösterilen katman geçerli yapılır
    cmd(t('Yalnız bu katmanı göster'), 'Thaw', name, 'ON', name, 'Set', name, 'OFF', '*', 'No'), // No: geçerli katman açık kalır
    { label: t('Bütün katmanları aç'), disabled: review, run: () => layerCommand(ed, 'ON', '*') },
  ];
}
