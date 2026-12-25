// r6 — SELECT (SEÇ): nesneleri seçip "Önceki" küme yapar (AutoCAD). PICKADD 2 iken seçim komuttan sonra da seçili kalır
// (tutamaçlar görünür), 0/1 iken bırakılır; sonraki komutun seçim isteminde P (Önceki) ile kullanılır.
// Seçim istemi ve seçenekleri: src/selectobj.js.
import { registerCommand, registerAction } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { t } from '../i18n.js';

registerCommand(['SELECT', 'SEC', 'SEÇ'], 'selectcmd');
registerAction('selectcmd', (ed) => {
  const ids = [...ed.sel]; // Editor.run seçimi "Önceki" olarak saklamıştır (beginCommand)
  ed.app.selectionMessage?.(t('{n} bulundu', { n: ids.length }));
  if ((SYSVARS.get('PICKADD') ?? 2) === 2) ed._selCmd = false; // seçim ekranda kalır
  else { ed._selCmd = false; ed.sel.clear(); ed.selectionChanged(); }
}, { needsSel: true });
