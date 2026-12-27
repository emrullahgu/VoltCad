// Pafta pencereleri: MVIEW, VPCLIP, MSPACE / PSPACE, VPMAX / VPMIN, VPORTS, MVSETUP, CHSPACE, pencere döndürme, tutamaç ve özellikler.
// Saf mantık: src/layout/*.js · pafta listesi (LAYOUT, sekme menüsü): src/ext/layouts.js · belge: docs/features/pafta.md
import { registerCommand, registerTool, registerAction, registerMenuItem, registerInit, registerGripProvider, registerCommitHook, registerLoadHook, getHost, registerNativeHook } from '../ext-api.js';
import { prompt, promptTool } from '../prompt.js';
import { registerEntityProps } from '../props/registry.js';
import { transformEntity, newItemId } from '../document.js';
import { translate } from '../geometry.js';
import { dimKind, dimSlots } from '../dimassoc.js';
import { commitAcross } from '../multicommit.js';
import { scaleListOf, scaleN, formatN, parseScale } from '../scalelist.js';
import { initVpLayers, setEditingViewport } from '../vplayers.js';
import { ensureUid, newUid } from '../uid.js';
import { linePath } from '../editor.js';
import { askObjects } from '../commands/util.js';
import { vpBox, setVpBox, vpMap, vpLocked, vpOff, vpScaleN, setVpScaleN, setVpTwist, vpModelCenter, setVpModelCenter, fitVp, splitBox, normalizeVp, suspectOff, VP_OFF, clipCandidate, clipItem, itemRing, ringEncloses, transformVp, norm360 } from '../layout/vp.js';
import { isVp, vpIdOf, editVps } from '../layout/vpitems.js';
import { msModelView, msPaperView, msSeen } from '../layout/vpdraw.js';
import { enterMspace, leaveMspace, clickOutside, vpMax, vpMin, commitMspaceView, adoptMspace, lastVpOf } from '../layout/mspace.js';
import { leaveMax } from '../layout/spaceview.js';
import { syncTransDims, rebindTransDims } from '../layout/transdim.js';
import { scalePicker, showName } from './scalelist.js';
import { modelVports } from './tiles.js';
import { isReviewActive } from './review.js';
import { layoutPageUnitMm } from '../plot/layoutpage.js';
import { t, tn, tc, decimalSep } from '../i18n.js';

/** Yeni pencerelerin katmanı: çizdirilmez (VoltCAD çerçeveyi hiç çizdirmez; bayrak dosyayı başka programda açanlar içindir) */
export const VP_LAYER = 'PENCERE';
const H = () => getHost(), md = () => H().modelDoc;
/** 1 model birimi kaç kâğıt birimi: kâğıt mm ya da inçtir (sayfa ayarı) */
const unit = () => H().unitMm() / layoutPageUnitMm(md(), curL()?.name);
const say = (m, bad = false) => H().app.message?.(m, bad);
/** Akış araç ed.tool olduktan sonra başlar (autoRun): hiç istem göstermeden biten komut (pencere yok, kilitli…) açık kalmaz */
const paperTool = (name, start) => registerTool(name, (ed) => { const z = promptTool(ed, { start() {}, autoRun: () => start(ed, z) }); return z; });
const curL = () => { const h = H(); return h.renderer?.layout?.L || (h.app?.inLayout ? h.modelDoc.layouts?.[h.app.layoutIndex] : null) || null; };
const pdoc = () => H().renderer?.layout?.paperDoc || null;
const std = () => scaleListOf(md()).map(scaleN);
const scaleName = (vp) => formatN(+vpScaleN(vp, unit()).toPrecision(9));
const box2 = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
const rect = (ctx, r, a, c) => { ctx.setLineDash([6, 4]); linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]); ctx.setLineDash([]); };

export const KEYS = {
  on: { key: 'ON', tr: 'AÇ', id: 'on' }, off: { key: 'OFF', tr: 'KApat', id: 'off' }, fit: { key: 'Fit', tr: 'Sığdır', id: 'fit' }, lock: { key: 'Lock', tr: 'Kilitle', id: 'lock' },
  object: { key: 'Object', tr: 'Nesne', id: 'object' }, poly: { key: 'Polygonal', tr: 'Çokgen', id: 'poly' }, n2: { key: '2', tr: '2', id: 'n2' }, n3: { key: '3', tr: '3', id: 'n3' }, n4: { key: '4', tr: '4', id: 'n4' },
};
export const ARR = {
  h: { key: 'Horizontal', tr: 'Yatay', id: 'h' }, v: { key: 'Vertical', tr: 'Dikey', id: 'v' }, t: { key: 'Above', tr: 'Üst', id: 't' }, b: { key: 'Below', tr: 'Alt', id: 'b' }, l: { key: 'Left', tr: 'soL', id: 'l' }, r: { key: 'Right', tr: 'Sağ', id: 'r' },
};
export const SETUP = {
  align: { key: 'Align', tr: 'Hizala', id: 'align' }, create: { key: 'Create', tr: 'Oluştur', id: 'create' }, scale: { key: 'Scale viewports', tr: 'Ölçekle', id: 'scale' }, title: { key: 'Title block', tr: 'anTet', id: 'title' },
};
export const ALIGN = {
  angled: { key: 'Angled', tr: 'Açılı', id: 'angled' }, h: { key: 'Horizontal', tr: 'Yatay', id: 'h' }, v: { key: 'Vertical alignment', tr: 'Düşey', id: 'v' }, rot: { key: 'Rotate view', tr: 'döNdür', id: 'rot' },
};
const ONOFF = [{ key: 'ON', tr: 'AÇIK', id: 'on' }, { key: 'OFF', tr: 'KApalı', id: 'off' }];
const PLINE_KEYS = { close: { key: 'Close', tr: 'Kapat', id: 'close' }, undo: { key: 'Undo', tr: 'Geri al', id: 'undo' } };
const CLIP_KEYS = [{ key: 'Polygonal', tr: 'Çokgen', id: 'poly' }, { key: 'Delete', tr: 'Sil', id: 'delete' }];

// ---------------------------------------------------------------- oluşturma
/** Modeli gösteren, standart ölçekli pencere (kâğıt kutusu) */
export function makeViewport(box, doc = md(), unitMm = unit(), scales = std()) {
  if (!doc.layers.has(VP_LAYER)) doc.addLayer(VP_LAYER, '#808080', { plot: false });
  const vp = { type: 'VIEWPORT', layer: VP_LAYER, viewportCenter: { x: (box[0] + box[2]) / 2, y: (box[1] + box[3]) / 2, z: 0 }, width: box[2] - box[0], height: box[3] - box[1],
    status: 2, viewportId: 0, targetPoint: { x: 0, y: 0, z: 0 }, displayCenter: { x: 0, y: 0 }, twistAngle: 0 };
  initVpLayers(doc, vp);
  fitVp(vp, doc.extents() || [0, 0, 1000, 1000], unitMm, scales);
  return vp;
}
function addVps(pd, boxes) {
  const list = boxes.filter((b) => b[2] - b[0] > 1e-6 && b[3] - b[1] > 1e-6).map((b) => makeViewport(b));
  if (!list.length) { say(t('Pencere boyutu sıfırdan büyük olmalı'), true); return []; }
  const ids = pd.addEntities(t('Görünüm penceresi'), list);
  say(tn('{n} pencere eklendi — ölçek {s}', ids.length, { s: scaleName(list[0]) }));
  return ids;
}
/** Sınırın kutusu (kâğıt); alan kaplamıyorsa ileti verir, null. Nesne belgede yoksa yeni çizilen çokgendir */
function clipBox(pd, clip) {
  const it = [...pd.items.values()].find((q) => q.e === clip), b = it ? it.bbox : polyBox(clip), ring = it ? itemRing(it) : clip.vertices.flatMap((v) => [v.x, v.y]);
  if (b && b[2] - b[0] > 1e-6 && b[3] - b[1] > 1e-6 && (!ring || ringEncloses(ring))) return b;
  say(t('Pencere boyutu sıfırdan büyük olmalı'), true);
  return null;
}
/** Kapalı nesneyi pencere sınırı yapar */
function addClipped(pd, clip, ents = []) {
  const b = clipBox(pd, clip);
  if (!b) return;
  const uid = ensureUid(clip), vp = makeViewport(b);
  vp.clipUid = uid;
  pd.commit(t('Görünüm penceresi'), [...ents, vp].map((e) => ({ id: newItemId(), before: null, after: e, keepUid: true })));
  say(tn('{n} pencere eklendi — ölçek {s}', 1, { s: scaleName(vp) }));
}
const polyBox = (e) => { const X = e.vertices.map((v) => v.x), Y = e.vertices.map((v) => v.y); return [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; };
const polyEnt = (pts) => ({ type: 'LWPOLYLINE', uid: newUid(), _vpBoundary: true, layer: VP_LAYER, colorIndex: 256, flag: 1, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
/** Paftanın kullanılabilir alanı (sınırlardan 10 birim içeride) */
function fitBox() { const [a, b, c, d] = H().renderer.layout.limits, g = Math.min(10, (c - a) / 20, (d - b) / 20); return [a + g, b + g, c - g, d - g]; }

// ---------------------------------------------------------------- ortak istemler
const vpsOf = (pd, ids) => {
  const out = new Set();
  for (const id of ids) { const e = pd.items.get(id)?.e; if (isVp(e)) out.add(e); else if (e?.uid) for (const v of pd._vps?.L.viewports || []) if (v.clipUid === e.uid) out.add(v); }
  return [...out];
};
function pickVps(ed, z, title, next, { sel = true } = {}) {
  const pd = ed.doc, pre = sel ? vpsOf(pd, ed.sel) : [], all = pd._vps?.L.viewports || [];
  if (pre.length) { next(pre); return; }
  if (!all.length) { say(t('Bu paftada pencere yok.'), true); ed.finishTool(); return; }
  prompt(ed, z, t('Pencereleri seçin (kenarına tıklayın)'), { title, inputKind: 'selection', onSelection: (ids) => { const v = vpsOf(pd, ids); if (v.length) next(v); else { say(t('Pencere bulunamadı'), true); ed.finishTool(); } } });
}
/** Tek pencere: içine tıklanır; paftada tek pencere varsa sorulmaz */
function pickOne(ed, z, title, next, text = t('Pencereye tıklayın')) {
  const pd = ed.doc, all = pd._vps?.L.viewports || [], pre = vpsOf(pd, ed.sel);
  if (pre.length === 1 || all.length === 1) { next(pre[0] || all[0]); return; }
  if (!all.length) { say(t('Bu paftada pencere yok.'), true); ed.finishTool(); return; }
  prompt(ed, z, text, { title, onPoint: (p) => { const vp = ed.viewportAt(p[0], p[1]); if (vp) next(vp); else say(t('Pencere bulunamadı'), true); } });
}
function askPoly(ed, z, title, done, first = null) {
  const pts = first ? [first] : [];
  z.base = () => pts.at(-1);
  z.preview = (ctx, r, c) => { if (pts.length) { ctx.setLineDash([6, 4]); linePath(ctx, r, [...pts, c, pts[0]]); ctx.setLineDash([]); } };
  const finish = () => { if (pts.length < 3) { say(t('En az 3 nokta gerekli'), true); return; } z.base = z.preview = undefined; done(pts); };
  const next = () => prompt(ed, z, pts.length ? t('Sonraki noktayı belirtin') : t('Başlangıç noktasını belirtin'), { title, keywords: pts.length > 1 ? [PLINE_KEYS.close, PLINE_KEYS.undo] : [],
    onPoint: (p) => { pts.push([p[0], p[1]]); next(); }, onEnter: () => { if (pts.length) finish(); else ed.finishTool(); return true; },
    onKeyword: (id) => { if (id === 'close') finish(); else { pts.pop(); ed.lastPoint = pts.at(-1); next(); } return true; } });
  next();
}
/** n pencere: düzen, sonra alan (Sığdır ya da iki köşe) */
function askMany(ed, z, title, n) {
  const pd = ed.doc;
  const area = (mode) => prompt(ed, z, t('İlk köşeyi belirtin'), { title, keywords: [KEYS.fit], default: 'fit', onKeyword: () => { place(fitBox(), mode); return true; },
    onPoint: (a) => { z.base = () => a; z.preview = (ctx, r, c) => rect(ctx, r, a, c); prompt(ed, z, t('Karşı köşeyi belirtin'), { title, onPoint: (b) => place(box2(a, b), mode) }); } });
  const place = (b, mode) => { addVps(pd, splitBox(b, n, mode, n > 1 ? 5 : 0)); ed.finishTool(); };
  if (n === 2) prompt(ed, z, t('Pencere düzenini girin'), { title, or: false, inputKind: 'keyword', keywords: [ARR.h, ARR.v], default: 'v', onKeyword: (id) => { area(id); return true; } });
  else if (n === 3) prompt(ed, z, t('Pencere düzenini girin'), { title, or: false, inputKind: 'keyword', keywords: Object.values(ARR), default: 'r', onKeyword: (id) => { area(id); return true; } });
  else area('v');
}

// ---------------------------------------------------------------- eski sürümün kapalı saydığı pencereler
/** Pencereleri tek geri alma adımıyla açar. Pencere nesnesi arada kopyasıyla değişmiş olabilir: kimliğiyle bulunur */
export function openVps(doc, list) {
  const uids = new Set(list.flatMap((x) => x.vps).map((v) => ensureUid(v)));
  const put = (o) => { for (const L of doc.layouts || []) { let n = 0; for (const v of L.viewports || []) if (uids.has(v.uid)) { Object.assign(v, o); n++; } if (n) L._doc?.rebuildAll(); } };
  put({ off: false, status: 1 });
  doc.commit(t('Pencereyi aç'), [], { undo: () => put({ off: true, status: 0 }), redo: () => put({ off: false, status: 1 }) });
  return uids.size;
}
/** .vcad açıldı: şüpheli kapalı pencere varsa sorar. Hayır: pencereler gerçekten kapalı sayılır, kaydedilince bir daha sorulmaz */
export async function askSuspectOff(doc) {
  const h0 = H(), list = doc === h0?.modelDoc && !isReviewActive() ? suspectOff(doc.layouts) : [];
  if (!list.length) return null;
  const n = list.reduce((s, x) => s + x.vps.length, 0), yes = await h0.confirm(t('Kapalı pafta pencereleri'), tn('Bu projede {n} pafta penceresi kapalı ({list}): içindeki çizim görünmez ve basılmaz. Proje eski bir sürümle DWG dosyasından kaydedilmiş; o sürüm açık pencereleri de kapalı saklayabiliyordu. Pencereler açılsın mı? Bilerek kapattıysanız vazgeçin.', n, { list: list.map((x) => x.L.name).join(', ') }), t('Pencereleri aç'));
  if (doc !== H()?.modelDoc) return null;
  if (yes) { openVps(doc, list); say(tn('{n} pafta penceresi açıldı. Geri almak için U.', n)); } else for (const x of list) for (const v of x.vps) v.statusBitFlags |= VP_OFF;
  return !!yes;
}
registerNativeHook({ key: 'vpoff', save: () => undefined, load: (doc) => {
  if (!suspectOff((doc.layouts || []).map((L) => ({ ...L, viewports: (L.viewports || []).map((v) => normalizeVp({ ...v })) }))).length) return; // alanlar kancalardan sonra tamamlanır (linkVps)
  const ask = () => { if (doc !== H()?.modelDoc) return; if (globalThis.document?.querySelector?.('#dlg')?.open) setTimeout(ask, 400); else askSuspectOff(doc).catch((err) => console.warn('Kapalı pencereler', err)); };
  setTimeout(ask, 0);
} });

// ---------------------------------------------------------------- MVIEW
paperTool('mview', (ed, z) => {
  const title = t('GÖRÜNÜM PENCERESİ'), pd = ed.doc;
  const state = (label, fn) => pickVps(ed, z, title, (vps) => { const n = editVps(pd, label, vps, fn); say(n ? tn('{n} pencere değişti', n) : t('Değişiklik yok')); ed.finishTool(); });
  prompt(ed, z, t('Pencerenin ilk köşesini belirtin'), { title, keywords: Object.values(KEYS), default: 'fit',
    onPoint: (a) => { z.base = () => a; z.preview = (ctx, r, c) => rect(ctx, r, a, c); prompt(ed, z, t('Karşı köşeyi belirtin'), { title, onPoint: (b) => { if (addVps(pd, [box2(a, b)]).length) ed.finishTool(); } }); },
    onKeyword: (id) => {
      if (id === 'fit') { addVps(pd, [fitBox()]); ed.finishTool(); }
      else if (id === 'on') state(t('Pencereyi aç'), (v) => { if (!vpOff(v)) return false; v.off = false; });
      else if (id === 'off') state(tc('görünüm penceresi', 'Pencereyi kapat'), (v) => { if (vpOff(v)) return false; v.off = true; });
      else if (id === 'lock') prompt(ed, z, t('Pencere görünümü kilitlensin mi?'), { title, or: false, inputKind: 'keyword', keywords: ONOFF, default: 'on', onKeyword: (k) => { state(k === 'on' ? t('Pencereyi kilitle') : t('Pencere kilidini aç'), (v) => { if (vpLocked(v) === (k === 'on')) return false; v.locked = k === 'on'; }); return true; } });
      else if (id === 'object') askObjects(ed, z, { title, text: t('Pencereye dönüşecek kapalı nesneyi seçin'), filter: (it) => clipCandidate(it?.e), onDone: (ids) => {
        const e = pd.items.get(ids[0])?.e;
        if (!e) { say(t('Kapalı çoklu çizgi, daire, elips, spline ya da bölge seçin'), true); ed.finishTool(); return; }
        if ((pd._vps?.L.viewports || []).some((v) => v.clipUid && v.clipUid === e.uid)) say(t('Bu nesne zaten bir pencerenin sınırı'), true); else addClipped(pd, e);
        ed.finishTool();
      } });
      else if (id === 'poly') askPoly(ed, z, title, (pts) => { const pl = polyEnt(pts); addClipped(pd, pl, [pl]); ed.finishTool(); });
      else askMany(ed, z, title, +id.slice(1));
      return true;
    } });
});
registerCommand(['PENCEREEKLE'], 'mview'); // MV, MVIEW, PENCERE: çekirdek (src/editor.js)

paperTool('vports', (ed, z) => {
  if (ed.r.layout?.active) { say(t('Pencere düzeni kâğıt alanında oluşturulur (PSPACE)'), true); ed.finishTool(); return; }
  if (!ed.app.inLayout) { leaveMax(ed.app, ed.r); modelVports(ed, z); return; }
  prompt(ed, z, t('Pencere sayısı (1–4)'), { title: 'VPORTS', inputKind: 'int', default: 1, onValue: (n) => { if (n >= 1 && n <= 4) askMany(ed, z, 'VPORTS', n); else say(t('1–4 arasında bir sayı girin'), true); return true; } });
});
registerCommand(['VPORTS', '-VPORTS', 'PENCERELER'], 'vports');

// ---------------------------------------------------------------- VPCLIP
paperTool('vpclip', (ed, z) => {
  const title = 'VPCLIP', pd = ed.doc;
  pickOne(ed, z, title, (vp) => {
    const own = clipItem(pd, vp);
    /** eski çokgen sınır yalnız başka pencere kullanmıyorsa silinir */
    const change = (label, uid, add = []) => {
      const id = vpIdOf(pd, vp), before = structuredClone(vp), after = { ...structuredClone(vp), clipUid: uid }, ch = add.map((e) => ({ id: newItemId(), before: null, after: e, keepUid: true }));
      ch.push({ id, before, after });
      if (own?.e._vpBoundary && own.e.uid !== uid && !pd._vps.L.viewports.some((v) => v !== vp && v.clipUid === own.e.uid)) ch.push({ id: own.id, before: structuredClone(own.e), after: null });
      pd.commit(label, ch);
      ed.finishTool();
    };
    const poly = () => askPoly(ed, z, title, (pts) => { const pl = polyEnt(pts); if (!clipBox(pd, pl)) { ed.finishTool(); return; } change(t('Pencereyi kırp'), pl.uid, [pl]); });
    prompt(ed, z, t('Kırpma nesnesini seçin'), { title, keywords: own ? CLIP_KEYS : [CLIP_KEYS[0]], default: 'poly',
      onKeyword: (id) => { if (id === 'poly') poly(); else change(t('Pencere kırpmasını sil'), null); return true; },
      onPoint: (p) => {
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => !isVp(it.e)), e = pd.items.get(id)?.e;
        if (!e || !clipCandidate(e)) { say(t('Kapalı çoklu çizgi, daire, elips, spline ya da bölge seçin'), true); return; }
        if (pd._vps.L.viewports.some((v) => v !== vp && v.clipUid && v.clipUid === e.uid)) { say(t('Bu nesne zaten bir pencerenin sınırı'), true); return; }
        if (clipBox(pd, e)) change(t('Pencereyi kırp'), ensureUid(e));
      } });
  });
});
registerCommand(['VPCLIP', 'PENCEREKIRP'], 'vpclip');

// ---------------------------------------------------------------- döndürme
function askTwist(ed, z, title, vp) {
  if (vpLocked(vp)) { say(t('Pencere kilitli — görünüm döndürülemez'), true); ed.finishTool(); return; }
  prompt(ed, z, t('Görünümün dönüş açısı (derece)'), { title, inputKind: 'real', default: +norm360(vp.twistAngle || 0).toFixed(6), onValue: (d) => { editVps(ed.doc, t('Pencere görünümünü döndür'), [vp], (v) => setVpTwist(v, d)); ed.finishTool(); return true; } });
}
paperTool('vprotate', (ed, z) => { pickOne(ed, z, t('PENCERE DÖNDÜR'), (vp) => askTwist(ed, z, t('PENCERE DÖNDÜR'), vp)); });
registerCommand(['VPROTATE', 'PENCEREDONDUR', 'PENCEREDÖNDÜR'], 'vprotate');

// ---------------------------------------------------------------- MSPACE / PSPACE / MODEL / VPMAX
const goMs = () => {
  const h = H(), a = h.app;
  if (a.mspace) return;
  if (!a.inLayout) { say(t('MSPACE pafta sekmesinde çalışır'), true); return; }
  const pd = pdoc(), pre = vpsOf(pd, h.editor.sel), all = curL()?.viewports || [], last = lastVpOf(curL()), vp = pre[0] || (all.includes(last) && !vpOff(last) ? last : all.filter((v) => !vpOff(v)).at(-1));
  if (!vp) { say(t('Bu paftada açık pencere yok.'), true); return; }
  if (enterMspace(h, vp)) say(t('Pencerede model alanı — PSPACE: kâğıt alanına dön'));
};
registerAction('mspace', goMs);
registerAction('pspace', () => { if (!leaveMspace(H()) && !H().app.inLayout) say(t('PSPACE pafta sekmesinde çalışır'), true); });
registerAction('gomodel', () => H().app.setLayout?.(-1));
registerAction('vpmax', () => {
  const h = H(), pd = pdoc(), all = curL()?.viewports || [];
  const vp = h.app.mspace || vpsOf(pd || { items: new Map() }, h.editor.sel)[0] || (all.length === 1 ? all[0] : null);
  if (!curL()) say(t('VPMAX pafta sekmesinde çalışır'), true);
  else if (vp) vpMax(h, vp);
  else h.editor.run('vpmaxpick');
});
paperTool('vpmaxpick', (ed, z) => { pickOne(ed, z, 'VPMAX', (vp) => { ed.finishTool(); vpMax(H(), vp); }); });
registerAction('vpmin', () => vpMin(H()));
registerCommand(['MSPACE', 'MS', 'MODELALANI'], 'mspace');
registerCommand(['PSPACE', 'PS', 'KAGITALANI'], 'pspace');
registerCommand(['MODEL', 'MODELEGIT', 'MODELSEKMESI'], 'gomodel');
registerCommand(['VPMAX', 'PENCEREBUYUT'], 'vpmax');
registerCommand(['VPMIN', 'PENCEREKUCULT'], 'vpmin');

// ---------------------------------------------------------------- ölçek
/** Pencere ölçeği (etkin pencerede ekran görünümü de) */
export function applyScale(vp, N) {
  const h = H(), r = h.renderer;
  if (!Number.isFinite(N) || !(N > 0) || vpLocked(vp)) {
    if (vpLocked(vp)) say(t('Pencere kilitli — ölçek değişmez'), true);
    return false;
  }
  if (h.app.mspace === vp) {
    const P = msPaperView(r);
    setVpScaleN(vp, N, unit()); r.layout.active.seen = msSeen(vp); r.layout.active.onTouch?.();
    r.view = msModelView(P, vp); r.request?.(); status();
    return true;
  }
  return !!editVps(pdoc(), t('Pencere ölçeği'), [vp], (v) => setVpScaleN(v, N, unit()));
}

// ---------------------------------------------------------------- MVSETUP
paperTool('mvsetup', (ed, z) => {
  const title = 'MVSETUP', pd = ed.doc;
  /** b noktası (pencerede) kâğıtta istenen yere gelecek biçimde görünüm kaydırılır */
  const shift = (vp, dx, dy) => { const k = vpMap(vp).k; editVps(pd, t('Pencereleri hizala'), [vp], (v) => { v.displayCenter = { ...v.displayCenter, x: (v.displayCenter?.x || 0) - dx / k, y: (v.displayCenter?.y || 0) - dy / k }; }); };
  const target = (next) => prompt(ed, z, t('Kaydırılacak penceredeki noktayı belirtin'), { title, onPoint: (q) => { const vp = ed.viewportAt(q[0], q[1]); if (!vp) say(t('Pencere bulunamadı'), true); else if (vpLocked(vp)) say(t('Pencere kilitli — görünüm kaydırılamaz'), true); else next(vp, q); } });
  const align = () => prompt(ed, z, tc('pencere', 'Hizalama seçeneğini girin'), { title, or: false, inputKind: 'keyword', keywords: Object.values(ALIGN), onEnter: () => { main(); return true; }, onKeyword: (id) => {
    if (id === 'rot') { pickOne(ed, z, title, (vp) => askTwist(ed, z, title, vp)); return true; }
    prompt(ed, z, t('Baz noktasını belirtin'), { title, onPoint: (a) => {
      z.base = () => a; z.preview = (ctx, r, c) => { ctx.setLineDash([6, 4]); linePath(ctx, r, [a, c]); ctx.setLineDash([]); };
      target((vp, q) => {
        z.base = z.preview = undefined;
        if (id === 'h') { shift(vp, 0, a[1] - q[1]); main(); } else if (id === 'v') { shift(vp, a[0] - q[0], 0); main(); }
        else prompt(ed, z, t('Baz noktasından uzaklık'), { title, inputKind: 'real', onValue: (d) => { prompt(ed, z, t('Baz noktasından açı (derece)'), { title, inputKind: 'real', default: 0, onValue: (g) => { const w = (g * Math.PI) / 180; shift(vp, a[0] + d * Math.cos(w) - q[0], a[1] + d * Math.sin(w) - q[1]); main(); return true; } }); return true; } });
      });
    } });
    return true;
  } });
  const scale = () => pickVps(ed, z, title, (all) => { const vps = all.filter((v) => !vpLocked(v)); if (vps.length < all.length) say(t('Pencere kilitli — ölçek değişmez'), true); if (!vps.length) { ed.finishTool(); return; } prompt(ed, z, t('Ölçek (ör. 1:50)'), { title, inputKind: 'string', default: scaleName(vps[0]), onEnter: () => { main(); return true; }, onValue: (s) => {
    const p = parseScale(s), N = p ? scaleN(p) : NaN;
    if (!(N > 0)) { say(t('Geçerli bir ölçek yazın (ör. 1:75 ya da 2:1)'), true); return true; }
    const n = editVps(pd, t('Pencere ölçeği'), vps, (v) => setVpScaleN(v, N, unit()));
    say(n ? tn('{n} pencere değişti', n) : t('Değişiklik yok')); main(); return true;
  } }); });
  const main = () => prompt(ed, z, t('Seçenek girin'), { title, or: false, inputKind: 'keyword', keywords: Object.values(SETUP), onEnter: () => { ed.finishTool(); return true; }, onKeyword: (id) => {
    if (id === 'align') align();
    else if (id === 'scale') scale();
    else if (id === 'title') { ed.finishTool(); H().app.insertTitleBlock?.(); }
    else prompt(ed, z, t('Pencere sayısı (1–4)'), { title, inputKind: 'int', default: 1, onValue: (n) => { if (n >= 1 && n <= 4) askMany(ed, z, title, n); else say(t('1–4 arasında bir sayı girin'), true); return true; } });
    return true;
  } });
  main();
});
registerCommand(['MVSETUP', 'PENCEREDUZENLE'], 'mvsetup');

// ---------------------------------------------------------------- CHSPACE
/** Ölçünün gösterdiği değer alan değişince aynı kalır (DIMLFAC 1/s olur); bağı da öteki alana çevrilir. s: hedef / kaynak boy */
function dimSpace(e, s, paper, vp) {
  if (e.type !== 'DIMENSION' || !e._native || e._xf || !(s > 0)) return;
  const tracked = e._dassoc?.r?.some((x) => x?.f != null);
  if (dimKind(e) !== 'ang') e._lfac = +((e._lfac || 1) / s).toPrecision(12);
  const r = e._dassoc?.r, n = dimSlots(e).length;
  if (paper) { // z: katsayıya uygulanmış oran — bağ kurulurken ikinci kez çarpılmasın (transdim.js TRANS.scale)
    if (vp?.uid && ['lin', 'ang'].includes(dimKind(e)) && r?.some((x) => x && !x.v)) e._dassoc = { ...e._dassoc, r: r.map((x) => (x ? { ...x, v: vp.uid, z: s, ...(dimKind(e) === 'lin' ? { f: e._lfac } : {}) } : null)) }; // bağsız uç bağsız kalır
    else if (vp?.uid && dimKind(e) === 'lin') e._dassoc = { v: 1, r: Array.from({ length: n }, (_, i) => ({ v: vp.uid, z: s, f: e._lfac })) };
  } else if (r) {
    if (vp && r.some(Boolean) && r.every((x) => !x || x.v === vp.uid)) e._dassoc = { v: 1, r: r.map((x) => { if (!x) return null; const { v, z, f, ...q } = x; void v; void z; void f; return q; }) };
    else delete e._dassoc;
  }
  // pencere oranı izlenmeyen ölçüde (yarıçap, bağsız) katsayı ölçünün kendi değeridir: stil yeniden uygulanınca eski değere dönmesin
  if (dimKind(e) !== 'ang' && !tracked && !e._dassoc?.r?.some((x) => x?.f != null)) e._dovr = { ...(e._dovr || {}), DIMLFAC: e._lfac };
}
/** Nesneleri kâğıt ↔ model alanı arasında, ekrandaki yerleri ve boyları değişmeden taşır; iki belgede bağlı tek adım */
export function changeSpace(from, to, ids, m, label = t('Alan değiştir'), vp = null) {
  const src = ids.map((id) => ({ id, e: from.items.get(id)?.e })).filter(({ e }) => e && !isVp(e));
  if (!src.length) return 0;
  const out = src.map(({ e }) => { const c = structuredClone(e); delete c.handle; delete c.ownerBlockRecordSoftId; delete c.isInPaperSpace; transformEntity(c, m); dimSpace(c, Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])), !!to.isPaper, vp); return c; });
  commitAcross(from, new Map([[from, src.map(({ id, e }) => ({ id, before: structuredClone(e), after: null }))], [to, out.map((e) => ({ id: newItemId(), before: null, after: e, keepUid: true }))]]), label);
  return src.length;
}
paperTool('chspace', (ed, z) => {
  const title = 'CHSPACE', h = H(), pd = pdoc(), ms = h.app.mspace;
  if (!pd) { say(t('CHSPACE pafta sekmesinde çalışır'), true); ed.finishTool(); return; }
  const clips = new Set((curL()?.viewports || []).map((v) => v.clipUid).filter(Boolean));
  const go = (ids, vp) => {
    const mat = vpMap(vp).matrix(), inv = (([a, b, c, d, e, f]) => { const D = a * d - b * c; return [d / D, -b / D, -c / D, a / D, (c * f - d * e) / D, (b * e - a * f) / D]; })(mat);
    const n = ms ? changeSpace(md(), pd, ids, mat, undefined, vp) : changeSpace(pd, md(), ids, inv, undefined, vp);
    ed.sel.clear(); ed.finishTool(); ed.selectionChanged?.();
    say(ms ? tn('{n} nesne kâğıt alanına taşındı', n) : tn('{n} nesne model alanına taşındı', n));
  };
  const chosen = (ids) => {
    const ok = ids.filter((id) => { const e = ed.doc.items.get(id)?.e; return e && !isVp(e) && !(e.uid && clips.has(e.uid)) && !md().layers.get(e.layer)?.locked; });
    if (ok.length < ids.length) say(t('{n} nesne uygun türde değil, atlandı', { n: ids.length - ok.length }));
    if (!ok.length) { ed.finishTool(); return; }
    if (ms) { go(ok, ms); return; }
    ed.sel.clear();
    pickOne(ed, z, title, (vp) => go(ok, vp), t('Nesnelerin taşınacağı pencereye tıklayın'));
  };
  if (ed.sel.size) chosen([...ed.sel]); else askObjects(ed, z, { title, onDone: chosen });
});
registerCommand(['CHSPACE', 'ALANDEGISTIR'], 'chspace');

// ---------------------------------------------------------------- tutamaç ve özellikler
const CORNER = { c0: [0, 1], c1: [2, 1], c2: [2, 3], c3: [0, 3] };
registerGripProvider('VIEWPORT', {
  grips(e, { doc }) {
    if (e.clipUid && doc && clipItem(doc, e)) return []; // tutamaçlar sınır nesnesindedir
    const b = vpBox(e);
    return [...Object.entries(CORNER).map(([k, [i, j]]) => ({ k, x: b[i], y: b[j] })), { k: 'move', x: e.viewportCenter.x, y: e.viewportCenter.y }];
  },
  stretch(e, grips, dx, dy) {
    if (grips.some((g) => !CORNER[g.k])) { transformVp(e, translate(dx, dy)); return true; }
    const b = vpBox(e), X = new Set(), Y = new Set();
    for (const g of grips) { X.add(CORNER[g.k][0]); Y.add(CORNER[g.k][1]); }
    for (const i of X) b[i] += dx;
    for (const i of Y) b[i] += dy;
    return setVpBox(e, box2([b[0], b[1]], [b[2], b[3]]));
  },
});
const pos = (v) => Number.isFinite(v) && v > 0;
const edge = (k, label, i) => ({ key: k, cat: 'geometry', label, kind: 'num', unit: 'L', get: (e) => e[i ? 'height' : 'width'], valid: (v, e) => pos(v) && !e.clipUid,
  set: (e, v) => { const b = vpBox(e), d = (v - (b[2 + i] - b[i])) / 2; b[i] -= d; b[2 + i] += d; setVpBox(e, b); } });
const ctr = (k, label, i) => ({ key: k, cat: 'geometry', label, kind: 'num', unit: 'L', get: (e) => e.viewportCenter[i ? 'y' : 'x'], valid: (v, e) => Number.isFinite(v) && !e.clipUid,
  set: (e, v) => { const d = v - e.viewportCenter[i ? 'y' : 'x']; transformVp(e, translate(i ? 0 : d, i ? d : 0)); } });
registerEntityProps('VIEWPORT', [
  ctr('vpcx', t('Merkez X'), 0), ctr('vpcy', t('Merkez Y'), 1), edge('width', t('Genişlik'), 0), edge('height', t('Yükseklik'), 1),
  { key: 'vpon', cat: 'misc', label: t('Pencere açık'), kind: 'bool', get: (e) => !vpOff(e), set: (e, v) => { e.off = !v; } },
  { key: 'vplock', cat: 'misc', label: t('Görünüm kilitli'), kind: 'bool', get: vpLocked, set: (e, v) => { e.locked = !!v; } },
  { key: 'vpscale', cat: 'misc', label: t('Pencere ölçeği'), kind: 'text', get: (e) => (H() ? scaleName(e) : ''), valid: (v) => !!parseScale(v), set: (e, v) => { if (!vpLocked(e)) setVpScaleN(e, scaleN(parseScale(v)), unit()); } },
  { key: 'vptwist', cat: 'misc', label: t('Görünüm dönüşü'), kind: 'num', unit: 'deg', get: (e) => norm360(e.twistAngle || 0), valid: Number.isFinite, set: (e, v) => { if (!vpLocked(e)) setVpTwist(e, v); } },
  { key: 'vpclipped', cat: 'misc', label: t('Kırpılmış'), kind: 'bool', get: (e) => !!e.clipUid },
]);

// ---------------------------------------------------------------- pencere penceresi (çift tık / VPSCALE)
export function viewportDialog(vp) {
  if (isReviewActive()) return null;
  const { h, openDlg, fmt } = H(), pd = pdoc();
  return openDlg((f, resolve, close) => {
    const sc = scalePicker(H(), { N: +vpScaleN(vp, unit()).toPrecision(9) }), [mx, my] = vpModelCenter(vp);
    const num = (v) => h('input', { type: 'number', step: 'any', value: String(+v.toFixed(3)) });
    const cx = num(mx), cy = num(my), tw = num(norm360(vp.twistAngle || 0)), x0 = cx.value, y0 = cy.value, tw0 = tw.value;
    const lock = h('input', { type: 'checkbox', checked: vpLocked(vp) }), on = h('input', { type: 'checkbox', checked: !vpOff(vp) });
    const done = () => { resolve(true); close(); };
    const apply = () => {
      const canEdit = !vpLocked(vp) || !lock.checked;
      const s = canEdit ? sc.read() : null;
      if (canEdit && !s) { say(t('Geçerli bir ölçek yazın (ör. 1:75 ya da 2:1)'), true); return; }
      const invalid = canEdit && [cx, cy, tw].find((el) => !el.value || !Number.isFinite(+el.value));
      if (invalid) { say(t('Geçersiz sayı: {text}', { text: invalid.value }), true); invalid.focus(); return; }
      editVps(pd, t('Görünüm penceresi'), [vp], (v) => {
        if (canEdit) {
          if (Math.abs(s.N / vpScaleN(v, unit()) - 1) > 1e-8) setVpScaleN(v, s.N, unit());
          if (tw.value !== tw0) setVpTwist(v, +tw.value);
          if (cx.value !== x0 || cy.value !== y0) setVpModelCenter(v, cx.value === x0 ? mx : +cx.value, cy.value === y0 ? my : +cy.value);
        }
        if (lock.checked !== vpLocked(v)) v.locked = lock.checked;
        if (on.checked === vpOff(v)) v.off = !on.checked;
      });
      done();
    };
    const del = () => {
      const c = clipItem(pd, vp), own = c?.e._vpBoundary && !(pd._vps.L.viewports.some((v) => v !== vp && v.clipUid === vp.clipUid));
      pd.deleteIds(t('Pencere sil'), [vpIdOf(pd, vp), ...(own ? [c.id] : [])].filter((x) => x != null)); done(); say(t('Pencere silindi'));
    };
    const fit = () => { const b = md().extents(); if (!b) return; cx.value = String(+((b[0] + b[2]) / 2).toFixed(3)); cy.value = String(+((b[1] + b[3]) / 2).toFixed(3)); };
    const btn = (l, fn, cls = 'btn') => h('button', { class: cls, type: 'button', onclick: fn }, l);
    const controls = h('fieldset', { style: 'border:0;padding:0;margin:0;min-width:0' },
      h('label', {}, t('Ölçek'), sc.el), h('p', { class: 'muted' }, t('Listede olmayan ölçek için "Özel…" seçip 1:75 ya da 2:1 yazın; listeyi SCALELISTEDIT ile düzenleyin.')),
      h('div', { class: 'row' }, h('label', {}, t('Model merkezi X'), cx), h('label', {}, t('Model merkezi Y'), cy), h('label', {}, t('Görünüm dönüşü (°)'), tw)),
      btn(t('Merkezi model sınırlarına al'), fit, 'btn small'));
    const syncLock = () => { controls.disabled = vpLocked(vp) && lock.checked; };
    lock.addEventListener('change', syncLock);
    syncLock();
    f.append(h('h2', {}, t('Görünüm penceresi')), h('p', { class: 'muted' }, t('Boyut: {width} × {height} (kâğıt birimi, mm)', { width: fmt(vp.width, 1), height: fmt(vp.height, 1) })),
      controls,
      h('div', { class: 'row' }, h('label', { class: 'chk' }, lock, t('Görünümü kilitle')), h('label', { class: 'chk' }, on, t('Pencere açık'))),
      h('div', { class: 'actions' }, btn(t('Pencereyi sil'), del, 'btn danger'), btn(t('İptal'), () => { resolve(null); close(); }), btn(t('Uygula'), apply, 'btn primary')));
  });
}

// ---------------------------------------------------------------- durum çubuğu: MODEL / KÂĞIT, pencere ölçeği, kilit
let st = null;
const activeVp = () => { const h = H(); if (h.app.mspace) return h.app.mspace; if (!h.app.inLayout || h.editor.sel.size > 2 || !h.editor.sel.size) return null; const v = vpsOf(pdoc(), h.editor.sel); return v.length === 1 ? v[0] : null; };
function status() {
  if (!st) return;
  const h = H(), L = h.renderer.layout, show = !!L && !isReviewActive(), vp = show ? activeVp() : null;
  st.wrap.style.display = show ? '' : 'none';
  if (!show) return;
  st.space.textContent = h.app.mspace ? t('MODEL') : t('KÂĞIT');
  st.sel.style.display = st.lock.style.display = vp ? '' : 'none';
  if (!vp) return;
  const cur = vpScaleN(vp, unit()), key = `${cur}|${vpLocked(vp)}`;
  if (st.key === key && st.vp === vp && st.list === md()._scaleList) return;
  st.key = key; st.vp = vp; st.list = md()._scaleList;
  const list = scaleListOf(md()), selected = list.find((s) => Math.abs(scaleN(s) / cur - 1) < 1e-9);
  const options = list.map((s) => h.h('option', { value: String(scaleN(s)) }, showName(s)));
  if (!selected) options.push(h.h('option', { value: String(cur) }, scaleName(vp).replace(',', decimalSep())));
  st.sel.replaceChildren(...options, h.h('option', { value: '' }, t('Özel…')));
  st.sel.value = String(selected ? scaleN(selected) : cur); st.sel.disabled = vpLocked(vp);
  st.lock.textContent = vpLocked(vp) ? t('Kilitli') : t('Kilitsiz');
}
function buildStatus(host) {
  if (typeof document === 'undefined') return;
  const anchor = document.getElementById?.('stSel');
  if (!anchor || document.getElementById('stVp')) return;
  const { h } = host;
  const space = h('button', { type: 'button', title: t('Kâğıt / pencere içi model alanı (PSPACE / MSPACE)'), onclick: () => { if (H().app.mspace) leaveMspace(H()); else goMs(); } });
  const sel = h('select', { title: t('Pencere ölçeği'), onchange: () => { const vp = activeVp(), v = sel.value; if (!vp) return; st.key = null; if (v) applyScale(vp, +v); else { leaveMspace(H()); viewportDialog(vp); } status(); } });
  const lock = h('button', { type: 'button', title: t('Pencere görünümünü kilitle / kilidini aç'), onclick: () => {
    const vp = activeVp(); if (!vp) return;
    commitMspaceView(H().renderer);
    editVps(pdoc(), vpLocked(vp) ? t('Pencere kilidini aç') : t('Pencereyi kilitle'), [vp], (v) => { v.locked = !vpLocked(vp); }); H().renderer.request?.(); status();
  } });
  const wrap = h('span', { id: 'stVp', class: 'st-anno', style: 'display:none' }, space, sel, lock);
  anchor.after(wrap);
  st = { wrap, space, sel, lock };
}

// ---------------------------------------------------------------- alanlar arası ölçü: pencere ya da model değişince yeniden kurulur
registerCommitHook(({ doc, kind, op }) => { syncTransDims(doc._model || doc, doc._model ? {} : { kind, op }); if (H()?.app?.mspace) adoptMspace(H()); });
registerLoadHook((db, doc) => { setEditingViewport(doc, null); rebindTransDims(doc); });

// ---------------------------------------------------------------- uygulama bağlantıları
registerInit((host) => {
  const app = host.app;
  if (!app) return;
  app.leaveMspace = () => leaveMspace(H());
  app.enterMspace = (vp) => (isReviewActive() ? false : enterMspace(H(), vp));
  app.mspaceDblClick = (sx, sy) => clickOutside(H(), sx, sy, true);
  app.mspaceDown = (sx, sy) => clickOutside(H(), sx, sy);
  app.viewportDialog = viewportDialog;
  app.makeViewport = (box) => makeViewport(box, md(), H().unitMm()); // yeni pafta (mm kâğıt)
  app.addViewport = (vp) => { const b = vpBox(vp), pd = pdoc(); if (pd) addVps(pd, [b]); };
  app.onStatus = status;
  if (typeof document !== 'undefined') setTimeout(() => { buildStatus(H()); status(); }, 0);
});

const run = (n) => () => H().editor.run(n);
for (const [label, kbd, name] of [
  [t('Görünüm penceresi (çokgen, nesne, kilit, aç / kapat) — MVIEW'), 'MVIEW', 'mview'], [t('Pencereyi kırp — VPCLIP'), 'VPCLIP', 'vpclip'], [t('Pencere içinde modeli düzenle — MSPACE'), 'MSPACE', 'mspace'], [t('Kâğıt alanına dön — PSPACE'), 'PSPACE', 'pspace'],
  [t('Pencereyi modelde büyüt — VPMAX'), 'VPMAX', 'vpmax'], [t('Büyütülmüş pencereden dön — VPMIN'), 'VPMIN', 'vpmin'], [t('Pencere görünümünü döndür — VPROTATE'), 'VPROTATE', 'vprotate'], [t('Pencere düzeni (1–4) — VPORTS'), 'VPORTS', 'vports'],
  [t('Pencereleri hizala, ölçekle — MVSETUP'), 'MVSETUP', 'mvsetup'], [t('Nesneyi kâğıt / model alanına taşı — CHSPACE'), 'CHSPACE', 'chspace'],
]) registerMenuItem({ label, kbd, run: run(name) });
