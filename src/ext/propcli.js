// SELECT komut satırından: seçilen nesneler sonraki komutta "Önceki" olur. Özellik komutları (COLOR, CHPROP, CHANGE, SETBYLAYER …): propcmds.js
import { registerCommand, registerTool } from '../ext-api.js';
import { promptTool } from '../prompt.js';
import { askObjects } from '../commands/util.js';
import { savePrevious } from '../selectobj.js';
import { tn } from '../i18n.js';

registerCommand(['SELECT', 'SEC', 'SEÇ'], 'selectcl');
registerTool('selectcl', (ed) => promptTool(ed, { start: (tl) => {
  const next = (ids) => { savePrevious(ed, ids); ed.sel.clear(); ed.selectionChanged(); ed.finishTool(tn('{n} nesne seçildi (sonraki komutta Önceki)', ids.length)); };
  const pre = [...ed.sel];
  if (pre.length) next(pre); else askObjects(ed, tl, { title: 'SELECT', onDone: (ids) => (ids.length ? next(ids) : ed.finishTool()) });
} }));
