// MSPACE / PSPACE ve VPMAX / VPMIN: pencere içinden model düzenleme. DOM yok. Belge: docs/features/pafta.md
//
// Etkin pencerede app.inLayout = false olur: editor.doc modeldir, bütün araçlar, yakalama ve seçim değişmeden modelde çalışır.
// Ekran yine paftayı gösterir (renderer.layout.active); görünüm bağıntısı src/layout/vpdraw.js'tedir. Pencerede yapılan kaydırma ve
// yakınlaştırma çıkışta TEK geri alma adımı olur. Dönük pencerede model ekranda dönük durur (active.rot, src/layout/region.js).
import { vpValid, vpOff, vpMap, inVp, vpModelBox } from './vp.js';
import { msModelView, msPaperView } from './vpdraw.js';
import { vpIdOf } from './vpitems.js';
import { rotOf, regionOf, centerView } from './region.js';
import { peekModelView, setModelView } from './spaceview.js';
import { t } from '../i18n.js';

const say = (H, m, bad = false) => H.app.message?.(m, bad);
const VIEW = ['displayCenter', 'viewHeight'];
const viewOf = (vp) => structuredClone(Object.fromEntries(VIEW.map((k) => [k, vp[k]])));
const rotated = (vp) => !!rotOf(vp);

/** Pencereye girer; giremezse nedenini yazar ve false döner */
export function enterMspace(H, vp) {
  const { app, renderer: r, editor: ed } = H;
  if (app.mspace === vp) return true;
  if (app.mspace) leaveMspace(H);
  if (!app.inLayout || !r.layout || !vpValid(vp)) return false;
  if (vpOff(vp)) { say(H, t('Pencere kapalı — önce açın (MVIEW › Aç)'), true); return false; }
  ed.cancel(true);
  ed.sel.clear();
  const P = { ...r.view }, model = H.modelDoc;
  r.layout.active = { vp, P, rot: rotOf(vp), before: viewOf(vp), onTouch: () => { model.dirty = true; } };
  app.mspace = vp; app.inLayout = false;
  r.view = msModelView(P, vp);
  if (ed.viewStacks) delete ed.viewStacks.V; // ZOOM Önceki başka pencerenin görünümünü getirmesin
  after(H);
  return true;
}

/** Kâğıt alanına döner (etkin pencere yoksa etkisiz) */
export function leaveMspace(H) {
  const { app, renderer: r, editor: ed } = H, a = r.layout?.active;
  if (!app.mspace && !a) return false;
  if (a) msPaperView(r);
  ed.cancel(true);
  ed.sel.clear();
  app.mspace = null;
  if (a) {
    const { vp, P, before } = a, pd = r.layout.paperDoc, now = viewOf(vp), id = vpIdOf(pd, vp);
    delete r.layout.active;
    app.inLayout = true;
    r.view = { ...P };
    if (id != null && JSON.stringify(before) !== JSON.stringify(now)) {
      const cur = structuredClone(vp);
      Object.assign(vp, structuredClone(before));
      pd.commit(t('Pencere görünümü'), [{ id, before: { ...structuredClone(cur), ...before }, after: cur }]);
    }
  }
  after(H);
  return true;
}
function after(H) {
  const { app, editor: ed } = H;
  ed.r.cacheView = null;
  app.renderLayoutTabs?.();
  ed.selectionChanged?.();
  app.prompt?.(t('Komut:'));
  ed.r.request?.();
}

/** Ekran noktası → kâğıt noktası (etkin pencerede de) */
export function paperPoint(r, sx, sy) {
  const P = r.paperView();
  return [P.cx + (sx - r.W / 2) / P.s, P.cy - (sy - r.H / 2) / P.s];
}
/**
 * Etkin pencerenin dışına basıldı: başka pencereye basıldıysa o etkinleşir. Dönen true: tıklama tüketildi.
 * leave: boş kâğıt alanında PSPACE'e dönülür (çift tık)
 */
export function clickOutside(H, sx, sy, leave = false) {
  const { app, renderer: r, editor: ed } = H, a = r.layout?.active;
  if (!app.mspace || !a) return false;
  const [x, y] = paperPoint(r, sx, sy), pd = r.layout.paperDoc;
  if (inVp(pd, a.vp, x, y)) return false;
  const other = ed.viewportAt(x, y);
  if (other && other !== a.vp && !vpOff(other)) enterMspace(H, other);
  else if (leave) leaveMspace(H);
  return true;
}

/** Pencereyi modelde ekranı kaplayacak biçimde açar; VPMIN paftaya aynı görünümle döner (pencere değişmez) */
export function vpMax(H, vp) {
  const { app, renderer: r } = H, L = r.layout?.L;
  if (!L || !vpValid(vp)) return false;
  leaveMspace(H);
  const view = { ...r.view }, model = peekModelView(r), twisted = rotated(vp), b = vpModelBox(vp), k = vpMap(vp).k;
  app.setLayout(-1);
  const w = twisted ? b[2] - b[0] : vp.width / k, h = twisted ? b[3] - b[1] : vp.height / k;
  const g = regionOf(r);
  r.view = centerView(r, [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2], Math.min(g[2] / w, g[3] / h) * 0.96, g);
  app.vpMaxed = { L, view, model };
  r.request?.();
  say(H, twisted ? t('Pencere modelde açıldı (dönük görünüm düz gösterilir) — VPMIN: paftaya dön') : t('Pencere modelde açıldı — VPMIN: paftaya dön'));
  return true;
}
export function vpMin(H) {
  const { app, renderer: r } = H, m = app.vpMaxed, i = m ? (H.modelDoc.layouts || []).indexOf(m.L) : -1;
  app.vpMaxed = null;
  if (i < 0) { say(H, t('Büyütülmüş pencere yok'), true); return false; }
  app.setLayout(i);
  setModelView(r, m.model); // modelin VPMAX'tan önceki görünümü kalır
  r.view = { ...m.view };
  r.request?.();
  return true;
}
