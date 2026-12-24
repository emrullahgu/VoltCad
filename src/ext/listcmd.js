// R6 — LIST (nesne bilgisi) ve DBLIST (bütün çizim). Metin: src/props/list.js · belge: docs/features/ozellikler.md
import { registerCommand, registerAction, getHost } from '../ext-api.js';
import { t, fmtNum } from '../i18n.js';
import { editorCtx } from '../props/registry.js';
import { listText } from '../props/list.js';

/** LIST metnini gösterir (editor.js 'list' ve DBLIST) */
export function showList(ed, ids) {
  const app = ed.app, ents = ids.map((id) => ed.doc.items.get(id)?.e).filter(Boolean);
  if (!ents.length) { app.message?.(t('Nesne bulunamadı.'), true); return ''; }
  const md = getHost()?.modelDoc || app.doc;
  const text = listText(ents, { ctx: editorCtx(ed), space: app.inLayout ? md?.layouts?.[app.layoutIndex]?.name || t('Pafta') : 'Model', unit: ed.unitName?.() || '', f: (v) => fmtNum(+(+v).toFixed(3), 12) });
  if (app.showText) app.showText(t('LIST — nesne bilgisi'), text); else app.message?.(text);
  return text;
}
registerAction('listinfo', (ed, app, ids = [...ed.sel]) => showList(ed, ids));
registerCommand(['DBLIST', 'TUMLISTE'], 'dblist');
registerAction('dblist', (ed) => { showList(ed, [...ed.doc.order]); });
