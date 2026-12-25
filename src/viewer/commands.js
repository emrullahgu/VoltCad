// Web görüntüleyici komut satırı: AutoCAD alışkanlığıyla yazılan görüntüleme komutları. Belge: docs/features/web-goruntuleyici.md
// Tam düzenleyicideki karşılıkları çizime yazabildiği için inceleme modunda yasaktır (PLOT sayfa ayarı, FIND değiştirme,
// LAYOUT yeni pafta, REGEN alan güncelleme); burada yalnız görüntüleyen karşılığı çalışır.
import { resolveCommand } from '../editor.js';
import { resolveForReview } from '../review/mode.js';
import { prompt, promptTool, activeSpec } from '../prompt.js';
import { t } from '../i18n.js';
import { withVpLayers } from '../vplayers.js';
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
  const ed = H.editor, app = H.app, ls = H.modelDoc.layouts, key = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
  const last = (app.inLayout && ls[app.layoutIndex] || ls[0]).name;
  const go = (name) => {
    const i = ls.findIndex((L) => key(L.name) === key(name)), model = i < 0 && key(name) === 'MODEL';
    if (i < 0 && !model) { app.message?.(t('Pafta bulunamadı: {name}. Paftalar: {list}', { name, list: ls.map((L) => L.name).join(', ') }), true); return true; }
    ed.finishTool();
    app.setLayout?.(model ? -1 : i);
    return true;
  };
  return promptTool(ed, {
    start(tl) {
      prompt(ed, tl, t('Geçerli yapılacak paftanın adını girin'), { title: t('PAFTA'), inputKind: 'string', or: false, spaces: true, default: last, onValue: go, onEnter: () => go(last) });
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

/**
 * Paftada ölçüm: imleç bir pencerenin içindeyken modeldeki nesnelere de yakalar (AutoCAD gibi); nokta kâğıt koordinatında döner.
 * Önce kâğıt alanı nesneleri denenir. Tabana bağlı türler (dik, teğet, uzantı) pencere içinde yoktur.
 */
export function installViewportSnap(H) {
  const ed = H?.editor, app = H?.app;
  if (!ed || typeof ed.findSnap !== 'function' || ed.__viewportSnap) return;
  const prev = ed.findSnap;
  ed.__viewportSnap = true;
  ed.findSnap = function viewerFindSnap(x, y, tol) {
    const own = prev.call(this, x, y, tol);
    const vp = !own && app.inLayout ? this.viewportAt(x, y) : null, d = vp?.viewDirection;
    if (!vp || !(vp.viewHeight > 0) || (d && Math.hypot(d.x, d.y) > 1e-9 * Math.abs(d.z))) return own;
    const k = vp.viewHeight / vp.height, c = vp.viewportCenter, m = vp.displayCenter, { snapExtra, tool } = this;
    Object.defineProperty(this, 'doc', { configurable: true, get: () => app.doc });
    this.snapExtra = null; this.tool = null;
    try {
      return withVpLayers(app.doc, vp, () => {
        const s = prev.call(this, m.x + (x - c.x) * k, m.y + (y - c.y) * k, tol * k);
        const paper = (q) => ({ ...q, x: c.x + (q.x - m.x) / k, y: c.y + (q.y - m.y) / k });
        this.snapCands = (this.snapCands || []).map(paper);
        const r = s && paper(s);
        return r && this.viewportAt(r.x, r.y) === vp ? r : null; // pencerenin dışında kalan nokta görünmez
      });
    } finally { delete this.doc; this.snapExtra = snapExtra; this.tool = tool; }
  };
}
