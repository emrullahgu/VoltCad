// Çizim sekmeleri (Ü5.9) — sekmeye ait arayüz durumu: app / editor / renderer alanları, pano projesi, çizim kapsamlı sistem
// değişkenleri ve modüllerin kendi durumu (ext-api registerDocState). DOM kullanmaz.
//
// Belgede tutulan her şey (varlıklar, katmanlar, geri alma yığını, özgün DWG baytları, _… alanları ve belgeye göre WeakMap'ler)
// zaten kendi CadDocument'ındadır; burada yalnız belgenin DIŞINDA kalanlar taşınır. Yeni bir app.* / editor.* alanı belgeye
// aitse aşağıdaki listeye eklenmelidir (docs/features/dosya-sekmeleri.md §Yeni durum eklemek).

import { storeTile } from '../layout/tiles.js';
import { leaveMax } from '../layout/spaceview.js';

/** app alanları ve yeni sekmedeki değerleri (undefined → alan silinir) */
export const APP_FIELDS = {
  fileName: null, filePath: null, savePath: null, dwgSaved: undefined, version: '', textHeight: null, symbolSize: null, dxfFormat: undefined,
  inLayout: false, layoutIndex: -1, blockScale: undefined, activeSymbol: null, hatchScale: undefined,
  ordOrigin: undefined, lastSeg: undefined, lastDisp: undefined, lastArea: undefined, lastDistance: undefined, lastPerimeter: undefined,
  offsetDist: undefined, _arrPath: undefined, _arrRect: undefined, panelPlaceMode: undefined, pendingTable: undefined, pendingImage: undefined,
};
export const EDITOR_FIELDS = {
  currentLayer: '0', currentColor: 256, measure: null, prevSel: null, pickWindow: null, viewStacks: undefined, ucsPrev: null,
  snapStyl: 0, isoPair: 0, snapAng: 0, snapBase: [0, 0], // r6: izometrik kip ve ızgara çerçevesi çizime aittir
};
/** Sekme değişirken yarım kalmaması gereken geçici alanlar: her zaman temizlenir */
const EDITOR_CLEAR = { snap: null, snapCycle: null, snapCands: [], alignHit: null, hoverCands: null, hoverCycle: null, selWin: null, drag: null, trackHit: null, polarHit: null,
  hotGrips: undefined, _gh: null }; // sıcak tutamaçlar 'kimlik:anahtar'dır: öbür çizimde aynı kimlikli nesneyi seçili gösterirdi
const PLOT_FIELDS = { area: 'extents', window: null, project: '', drawing: '' };

const pick = (o, spec) => Object.fromEntries(Object.keys(spec).map((k) => [k, o[k]]));
function put(o, spec, st) {
  for (const k of Object.keys(spec)) { const v = st ? st[k] : spec[k]; if (v === undefined) delete o[k]; else o[k] = v; }
}
/** Değeri değişken tablosunda duran (erişimcisiz) çizim kapsamlı değişkenler: tek tablo olduğundan sekmeyle taşınır */
const ownVars = (table) => Object.values(table?.entries || {}).filter((e) => e.scope === 'drawing' && !e.get && !e.readOnly);

/** Etkin sekmenin durumu. H: getHost() */
export function captureState(H, sysvars) {
  const { app, editor: ed, renderer: r } = H;
  app.leaveMspace?.(); // r6-pafta: sekme kâğıt alanında saklanır
  leaveMax(app, r);
  if (!r.layout) storeTile(r); // etkin bölmenin görünümü (VPORTS)
  return {
    app: pick(app, APP_FIELDS), editor: pick(ed, EDITOR_FIELDS), ucs: ed.ucs || null, modelUcs: ed.modelUcs ? ed.modelUcs() : ed.ucs || null,
    view: { ...r.view }, selection: new Set(r.selection), layout: r.layout || null,
    project: H.project?.() ?? null, plot: pick(H.tabCore?.plotState?.() || {}, PLOT_FIELDS),
    vars: Object.fromEntries(ownVars(sysvars).map((e) => [e.name, e.value])),
  };
}

/** Durumu uygular; st yoksa yeni sekme varsayılanları. Belge başvuruları (tabCore.swap) önceden değişmiş olmalıdır. */
export function applyState(H, sysvars, st) {
  const { app, editor: ed, renderer: r } = H;
  put(app, APP_FIELDS, st?.app);
  put(ed, EDITOR_FIELDS, st?.editor);
  Object.assign(ed, EDITOR_CLEAR, { snapCands: [], tracks: [] });
  r.layout = st?.layout || null;
  r.view = st?.view ? { ...st.view } : { cx: 0, cy: 0, s: 1 };
  r.selection = new Set(st?.selection || []);
  r.hover = null; r.cacheView = null;
  ed.setUcs(st?.ucs || null);
  const plot = H.tabCore?.plotState?.();
  if (plot) Object.assign(plot, PLOT_FIELDS, st?.plot);
  H.setProject?.(st?.project || H.tabCore.newProject());
  for (const e of ownVars(sysvars)) e.value = st && e.name in st.vars ? st.vars[e.name] : e.default;
}

/** Modül durumları (registerDocState): hatalı modül diğerlerini engellemez */
export function saveModules(list, doc) {
  const out = new Map();
  for (const m of list) { try { out.set(m.key, m.save?.(doc)); } catch (err) { console.warn('Sekme durumu saklanamadı', m.key, err); } }
  return out;
}
export function restoreModules(list, doc, saved) {
  for (const m of list) { try { m.restore(doc, saved?.get(m.key)); } catch (err) { console.warn('Sekme durumu geri yüklenemedi', m.key, err); } }
}
export function forgetModules(list, doc, saved) {
  for (const m of list) { try { m.forget?.(saved?.get(m.key), doc); } catch (err) { console.warn('Sekme durumu bırakılamadı', m.key, err); } }
}
