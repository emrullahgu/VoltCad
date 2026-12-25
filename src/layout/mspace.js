// MSPACE / PSPACE ve VPMAX / VPMIN: pencere içinden model düzenleme. DOM yok. Belge: docs/features/pafta.md
//
// Etkin pencerede app.inLayout = false olur: editor.doc modeldir, bütün araçlar, yakalama ve seçim değişmeden modelde çalışır.
// Ekran yine paftayı gösterir (renderer.layout.active); görünüm bağıntısı src/layout/vpdraw.js'tedir. Pencerede yapılan kaydırma ve
// yakınlaştırma çıkışta TEK geri alma adımı olur. Dönük pencerede model ekranda dönük durur (active.rot, src/layout/region.js).
import { vpValid, vpOff, vpLocked, vpMap, inVp, vpModelCenter } from './vp.js';
import { msModelView, msPaperView, msSeen, vpOfView } from './vpdraw.js';
import { vpIdOf } from './vpitems.js';
import { rotOf } from './region.js';
import { peekModelView, leaveMax } from './spaceview.js';
import { t } from '../i18n.js';
import { setEditingViewport } from '../vplayers.js';

const say = (H, m, bad = false) => H.app.message?.(m, bad);
const VIEW = ['displayCenter', 'viewHeight'];
const viewOf = (vp) => structuredClone(Object.fromEntries(VIEW.map((k) => [k, vp[k]])));

const STACKS = new WeakMap(); // kâğıt belgesi → pencere kimliği → ZOOM Önceki görünümleri (pencere alanlarıyla: kâğıt görünümü değişse de geçerli)
const stacksOf = (pd) => STACKS.get(pd) || STACKS.set(pd, new Map()).get(pd);
const lastVp = new WeakMap(); // pafta kaydı → son girilen pencere
export const lastVpOf = (L) => (L && lastVp.get(L)) || null;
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
  r.layout.active = { vp, P, rot: rotOf(vp), before: viewOf(vp), seen: msSeen(vp), onTouch: () => { model.dirty = true; } };
  app.mspace = vp; app.inLayout = false;
  ed.restoreUcs?.(); // yazılan koordinat ve kaydedilen UCS modelinkidir
  setEditingViewport(model, vp);
  if (r.layout.L) lastVp.set(r.layout.L, vp);
  r.view = msModelView(P, vp);
  (ed.viewStacks ||= {}).V = vpLocked(vp) ? [] : (stacksOf(r.layout.paperDoc).get(vpIdOf(r.layout.paperDoc, vp)) || []).map((s) => msModelView(P, { ...vp, ...s }));
  after(H);
  return true;
}

/** Kilit değişiminden ya da çıkıştan önce bekleyen görünümü ayrı bir adım olarak kaydet. */
export function commitMspaceView(r) {
  const a = r.layout?.active;
  if (!a) return;
  msPaperView(r);
  const { vp, before } = a, pd = r.layout.paperDoc, now = viewOf(vp), id = vpIdOf(pd, vp);
  if (id == null || JSON.stringify(before) === JSON.stringify(now)) return;
  const after = structuredClone(vp);
  Object.assign(vp, structuredClone(before));
  pd.commit(t('Pencere görünümü'), [{ id, before: { ...structuredClone(after), ...before }, after }]);
  a.before = viewOf(vp);
}

/** Kâğıt alanına döner (etkin pencere yoksa etkisiz) */
export function leaveMspace(H) {
  const { app, renderer: r, editor: ed } = H, a = r.layout?.active;
  if (!app.mspace && !a) return false;
  if (a && (H.modelDoc.layouts || []).includes(r.layout.L)) commitMspaceView(r); // pafta (geri almayla) kalktıysa adım yazılmaz
  ed.cancel(true);
  ed.sel.clear();
  app.mspace = null;
  setEditingViewport(H.modelDoc, null);
  if (a) {
    const pd = r.layout.paperDoc, id = vpIdOf(pd, a.vp);
    if (id != null && !vpLocked(a.vp)) stacksOf(pd).set(id, (ed.viewStacks?.V || []).map((v) => viewOf(vpOfView(a.P, a.vp, v))));
    delete r.layout.active;
    app.inLayout = true;
    ed.restoreUcs?.();
    r.view = { ...a.P };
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

/**
 * Geri al / yinele / ortak çalışma etkin pencereyi değiştirdiyse model görünümü pencereye uyar; pencere kalktıysa kâğıda dönülür.
 * Kendi yazdığımız görünüm (active.seen) değişiklik sayılmaz.
 */
export function adoptMspace(H) {
  const r = H.renderer, a = r?.layout?.active;
  if (!a || H.app.mspace !== a.vp) return;
  const { vp, P } = a;
  if (!r.layout.viewports.includes(vp) || !vpValid(vp) || vpOff(vp)) { leaveMspace(H); return; }
  const now = msSeen(vp);
  if (now === a.seen) return;
  a.seen = now; a.before = viewOf(vp); a.rot = rotOf(vp);
  r.view = msModelView(P, vp);
  r.cacheView = null; r.request?.();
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
  if (vpOff(vp)) { say(H, t('Pencere kapalı — önce açın (MVIEW › Aç)'), true); return false; }
  leaveMspace(H);
  const view = { ...r.view }, k = vpMap(vp).k;
  app.setLayout(-1);
  const model = peekModelView(r), [cx, cy] = vpModelCenter(vp);
  app.vpMaxed = r.maxView = { L, view, model, vp, rot: rotOf(vp) };
  setEditingViewport(H.modelDoc, vp);
  r.view = { cx, cy, s: Math.min(r.W / vp.width, r.H / vp.height) * k * 0.96 };
  r.cacheView = null;
  r.request?.();
  say(H, t('Pencere modelde açıldı — VPMIN: paftaya dön'));
  return true;
}
export function vpMin(H) {
  const { app, renderer: r } = H, m = app.vpMaxed, i = m ? (H.modelDoc.layouts || []).indexOf(m.L) : -1;
  leaveMax(app, r);
  if (i < 0) { say(H, t('Büyütülmüş pencere yok'), true); return false; }
  app.setLayout(i);
  r.view = { ...m.view };
  r.request?.();
  return true;
}
