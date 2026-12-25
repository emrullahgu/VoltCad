// Web görüntüleyici komut satırı: AutoCAD alışkanlığıyla yazılan görüntüleme komutları. Belge: docs/features/web-goruntuleyici.md
// Tam düzenleyicideki karşılıkları çizime yazabildiği için inceleme modunda yasaktır (PLOT sayfa ayarı, FIND değiştirme,
// LAYOUT yeni pafta, REGEN alan güncelleme); burada yalnız görüntüleyen karşılığı çalışır.
import { resolveCommand } from '../editor.js';
import { resolveForReview } from '../review/mode.js';
import { prompt, promptTool, activeSpec } from '../prompt.js';
import { t } from '../i18n.js';
import { findLayout } from '../layout/names.js';
import { openHelp } from './dialogs.js';

const MAP = { PLOT: 'print', QPRINT: 'print', HIZLIYAZDIR: 'print', PUBLISH: 'printall', YAYINLA: 'printall',
  FIND: 'find', FINDREPLACE: 'find', BUL: 'find', BULDEGISTIR: 'find', HELP: 'help', '?': 'help', YARDIM: 'help', MODEL: 'model', LAYOUT: 'layout', '-LAYOUT': 'layout', REGEN: 'regen', REGENALL: 'regen' };

/** Yazılan komutun (takma adlar, _ ve - önekleri dahil) görüntüleyicideki karşılığı ya da null. */
export function viewerCommand(raw, aliases = {}) {
  const typed = String(raw ?? '').trim().replace(/^[_'.]+/, '').toUpperCase();
  const name = String(resolveForReview(raw, { aliases, resolve: resolveCommand })).toUpperCase();
  return MAP[name] || (Object.hasOwn(MAP, typed) ? MAP[typed] : null);
}

/** LAYOUT: geçerli yapılacak paftanın adı (AutoCAD "Set" seçeneği; Enter: açık pafta, modeldeyken ilk pafta). Yeni pafta / silme / ad değiştirme yoktur. */
function layoutTool(H) {
  const ed = H.editor, app = H.app, ls = H.modelDoc.layouts;
  const last = (app.inLayout && ls[app.layoutIndex] || ls[0]).name;
  const go = (name) => {
    const i = findLayout(ls, name), model = i < 0 && /^model$/i.test(String(name).trim());
    if (i < 0 && !model) { app.message?.(t('Pafta bulunamadı: {name}', { name }), true); return true; }
    ed.finishTool();
    app.setLayout?.(model ? -1 : i);
    return true;
  };
  return promptTool(ed, {
    start(tl) {
      prompt(ed, tl, t('Geçilecek pafta'), { title: 'LAYOUT', inputKind: 'string', or: false, spaces: true, default: last, onValue: go, onEnter: () => go(last) });
    },
  });
}

export function runViewerCommand(H, id) {
  const { app, editor: ed } = H;
  if (id === 'print' || id === 'printall') { ed.run(id === 'print' ? 'reviewprint' : 'reviewpublish'); return; }
  ed.cancel?.(true);
  if (id === 'find') app.showTab?.('find');
  else if (id === 'help') openHelp();
  else if (id === 'model') { if (app.inLayout) app.setLayout?.(-1); }
  else if (id === 'layout') {
    if (!H.modelDoc?.layouts?.length) { app.message?.(t('Çizimde pafta yok'), true); return; }
    ed.tool = layoutTool(H);
    ed.tool.name = 'viewerlayout';
    app.prompt?.(ed.tool.prompt, activeSpec(ed.tool));
    app.onTool?.(ed.tool.name);
  } else if (id === 'regen') { if (H.renderer) H.renderer.cacheView = null; H.renderer?.request?.(); }
}

/** editor.run'ı sarar; inceleme modunun komut süzgecinden (src/ext/review.js) önce çalışır. */
export function installViewerCommands(H) {
  const ed = H?.editor;
  if (!ed || typeof ed.run !== 'function' || ed.__viewerCommands) return;
  const prev = ed.run;
  ed.__viewerCommands = true;
  ed.run = function viewerRun(raw, ...rest) {
    const id = viewerCommand(raw, H.app?.aliases);
    return id ? runViewerCommand(H, id) : prev.call(this, raw, ...rest);
  };
}
