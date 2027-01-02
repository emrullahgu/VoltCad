// Gerçek dış referans (XREF) yönetimi — arayüz ve komutlar. Saf mantık: src/xref.js (yol, yükleme, BIND, DETACH, DXF),
// src/xrefsym.js (yeniden adlandırma, XBIND), src/xclip.js (XCLIP kırpma geometrisi). XBIND / XOPEN / REFEDIT / ad ve
// eksik arama pencereleri: src/ext/xrefdlg.js. Belge: docs/features/xref.md.
//
// Komutlar (AutoCAD adları + Türkçe takma adlar):
//   XREF / XR / EXTERNALREFERENCES / ER / DISREF     Dış referanslar paleti (sağ panel → "Dış ref.")
//   XATTACH / XA / DISBAGLA                           DWG/DXF dış referans ekle (ekleme noktası, ölçek, açı, Ekli/Bindirme)
//   -XREF / -XR                                       komut satırı: [?/Bind/Detach/Path/Unload/Reload/Overlay/Attach]
//   XRELOAD / XYENILE, XUNLOAD / XBOSALT, XDETACH / XAYIR, XKAT / XBAGLA (tümünü bağla iletişim kutusu)
//   XCLIP / XC / XKIRP                                kırpma sınırı [ON/OFF/Delete/generate Polyline/New boundary]
// Sistem değişkenleri: VISRETAIN (0/1), XCLIPFRAME (0/1/2), XREFTYPE (0 Ekli / 1 Bindirme).
import { fileLoss, showOpenGuard } from './openguard.js';
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerLoadHook, registerNativeHook,
  registerDxfWriter, registerDxfFinalizer, registerDxfPrepare, registerXdataField, registerSysvar, getSysvar, registerInit, registerSavePathHook,
  registerBlockWriteHook, registerPrimFilter, registerExtraBlocks, getHost, registry, onActiveDoc,
} from '../ext-api.js';
import {
  XREF_STATUS, STATUS_LABEL, CONFLICT, CONFLICT_LABEL, PATH_LABEL, buildXrefContent, loadXref, attachXref, unloadXref, detachXref, paperDeleteChanges, bindXref,
  setXrefMeta, listXrefs, listUnderlays, xrefTransaction, applySilently, rebuildRefs, candidatePaths, makeStoredPath, pathTypeOf, baseName,
  joinPath, dirName, isAbsPath, samePath, fnv1a, unitFactor, uniqueBlockName, xrefNameFromFile, sanitizeName, markXrefsFromDb, xrefBlockWriteInfo, markDependentLayers,
  referencesOf, dependentsOf, isBindable, parentsFirst, xrefBlocks, isXrefBlock, isNestedOnly, xrefHostPath, xrefCandidates, breakXrefCycles, dropStaleNested,
} from '../xref.js';
import { insertMatrix, applyXclip, makeClip, rectPts, worldClipPolygon, encodeClip, decodeClip, chunkString, spatialFilterPairs, bboxOf, CLIP_MAX_CHUNKS, applyFileClips } from '../xclip.js';
import { rebuildBlockRefs } from '../arrays.js';
import { tess, newTessPass, fullTessPass, primsBBox, I, apply } from '../geometry.js';
import { srcUnits as insSource, dstUnits } from '../options/sysvars.js';
import { newId } from '../editor.js';
import { adoptXrefUnderlays } from '../raster/pdfxref.js';
import { completeXrefDb } from '../xrefpass.js';
import { IMAGE_STATUS, onImages, browseImage, pathDialogImage, reloadImages, searchFolder, detachImage, selectImages } from './images.js'; // Ü2.4
import { UNIT_NAMES, spaceUnits } from '../units.js';
import { imageList } from '../raster/store.js';
import { pathKind } from '../raster/paths.js';
import { t, tn, N_, numLocale, fmtNum, numIn } from '../i18n.js';
import { currentPath } from '../checkout.js';

const INSUNITS_NAME = { ...UNIT_NAMES, 0: t('birimsiz'), 1: t('inç'), 2: t('fit'), 3: t('mil'), 4: 'mm', 5: 'cm', 6: 'm', 7: 'km', 10: t('yarda'), 14: 'dm' };
const S = { panelEl: null, cache: new Map(), perDoc: new WeakMap(), dirs: null, opened: new Set(), pendingAttach: null, sel: null, checking: false };
const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc;
const desk = () => (typeof window !== 'undefined' && window.desktop) || null;
/** Geri al adımının yazılacağı belge: paftada pafta belgesi (Ctrl+Z orada çalışır) */
const leadOf = (doc) => { const d = H()?.doc; return d && d !== doc && (doc.layouts || []).some((L) => L._doc === d) ? d : doc; };
/** Geçerli katman adı değişen bağımlı katmansa yeni adı izler */
const followCurrent = (rows, fwd) => { const ed = H()?.editor, r = (rows || []).find((q) => q[fwd ? 0 : 1] === ed?.currentLayer); if (r) ed.currentLayer = r[fwd ? 1 : 0]; };
/** Katman adını izleyen öteki durumlar (pencere katman ayarları, süzgeçler, malzemeler) yeni ada geçer / döner */
const layerHooks = (doc) => {
  let lts = []; // [pencere, KATMAN, eski, yeni]: pencereye özgü çizgi tipi de yeni ada geçer
  const setLt = ([vp, u, a, b], fwd) => { const o = vp.layerOvr?.[u]; if (o?.lt === (fwd ? a : b)) vp.layerOvr = { ...vp.layerOvr, [u]: { ...o, lt: fwd ? b : a } }; };
  return (fwd, res) => {
    if (!fwd) lts.forEach((r) => setLt(r, false));
    renameLayers(doc, fwd, res);
    if (!fwd || !res?.ltypeMap?.size) return;
    lts = [];
    for (const L of doc.layouts || []) for (const vp of L.viewports || []) for (const [u, o] of Object.entries(vp.layerOvr || {})) { const to = o?.lt && res.ltypeMap.get(o.lt.toUpperCase()); if (to) lts.push([vp, u, o.lt, to.toUpperCase()]); }
    lts.forEach((r) => setLt(r, true));
  };
};
const renameLayers = (doc, fwd, res) => { followCurrent(res?.newLayers, fwd); for (const [a, b] of res?.newLayers || []) for (const fn of registry.layerRename || []) { try { fn(doc, fwd ? a : b, fwd ? b : a); } catch (e) { console.warn('Katman adı kancası', e); } } };
const xtx = (doc, label, mutate, extra = {}) => xrefTransaction(doc, label, mutate, { onRefresh, lead: leadOf(doc), ...extra });
const hostPath = () => currentPath(H()?.app);
const msg = (tt, err = false) => { const h = H(); if (h?.app?.message) h.app.message(tt, err); else h?.toast?.(tt, err); };

// ---------------------------------------------------------------- sistem değişkenleri

registerSysvar('VISRETAIN', { init: 1, scope: 'registry', type: 'int', desc: t('Dış referans katman durumları ana çizimde korunur (1) / yeniden yüklemede dosyadan alınır (0)'), normalize: (v) => (Number(v) ? 1 : 0) });
registerSysvar('XCLIPFRAME', {
  init: 2, type: 'int', desc: t('XCLIP sınır çerçevesi: 0 gizli, 1 ekranda ve çıktıda görünür, 2 yalnız ekranda görünür'),
  normalize: (v) => { const n = Math.round(Number(v)); if (!(n >= 0 && n <= 2)) throw new Error(t('XCLIPFRAME 0, 1 ya da 2 olmalı')); return n; },
  onChange: () => refreshClipped(),
});
registerSysvar('XREFTYPE', { init: 0, scope: 'registry', type: 'int', desc: t('XATTACH varsayılan referans türü: 0 Ekli (Attachment), 1 Bindirme (Overlay)'), normalize: (v) => (Number(v) ? 1 : 0) });

// ---------------------------------------------------------------- DXF / çizim kancaları

registerBlockWriteHook((b, name, doc) => xrefBlockWriteInfo(b, name, doc));
// eklemeleri silinmiş referans (AutoCAD'de bağlı kalır) ve XBIND ile eklenen blok kayıtta kaybolmaz
registerExtraBlocks((doc) => [...doc.blocks].filter(([n, b]) => (isXrefBlock(b) ? !isNestedOnly(doc, n) : b?._keep)).map(([n]) => n));
registerPrimFilter((e, prims, doc) => (e?.type === 'INSERT' && e._xclip ? applyXclip(e, prims, doc.blocks, { frame: getSysvar('XCLIPFRAME', 2) }) : undefined));

// XCLIP: VoltCAD XDATA'sında (parçalı) + AutoCAD SPATIAL_FILTER (ACAD_FILTER/SPATIAL sözlüğü)
const CLIP_CHUNKS = CLIP_MAX_CHUNKS; // chunkString üst sınırıyla aynı (daha azı uzun sınırı yarım yazar, geri okumada kaybolurdu)
const clipParts = new WeakMap();
for (let i = 0; i < CLIP_CHUNKS; i++) {
  registerXdataField({
    key: `xclip${i}`, label: i ? undefined : t('XCLIP sınırı'),
    get: (e) => { if (e?.type !== 'INSERT' || !e._xclip) return ''; const c = chunkString(encodeClip(e._xclip)); return c?.[i] || ''; },
    set: (e, v, doc) => {
      if (typeof v !== 'string') return;
      const xc = clipParts.get(e) || clipParts.set(e, []).get(e); // parçalar saklanır: son sayının ortasından bölünen metin eksikken de çözülür, kalan parça gelince düzelir
      xc[i] = v;
      const c = decodeClip(xc.join(''));
      if (c) { e._xclip = c; queueClipRebuild(doc); }
    },
  });
}
// boşaltılmış (UNLOAD) dış referans durumu eklemelerde taşınır: DXF'te AutoCAD karşılığı yok
registerXdataField({
  key: 'xrefst', label: t('Dış referans durumu'),
  get: (e, doc) => (e?.type === 'INSERT' && doc?.blocks?.get(e.name)?._xref?.status === XREF_STATUS.UNLOADED ? 'U' : ''),
  set: (e, v, doc) => { if (v === 'U' && e?.name && doc) { e._xrefU = 1; (doc._xrefUnl = doc._xrefUnl || new Set()).add(e.name); } },
});

/** Blok içeriğinin blok koordinatındaki sınırları [x0,y0,x1,y1] (ters kırpmanın dış çerçevesi) */
function blockBounds(doc, name) {
  const out = [], b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const q of doc.blocks.get(name)?.entities || []) { try { tess(q, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 1, styles: doc.textStyles, pass: fullTessPass() }, out); } catch { /* çizilemeyen nesne */ } }
  const add = (l) => { const q = bboxOf(l); b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]); };
  for (const p of out) {
    if (p.pts && !p.infinite) add(p.pts); else if (p.rings) p.rings.forEach(add);
    else if (p.t === 'text') { const r = (p.h || 0) * Math.max(4, String(p.str || '').length); add([p.x - r, p.y - r, p.x + r, p.y + r]); }
    else if (p.t === 'img') add([[0, 0], [p.W, 0], [p.W, p.H], [0, p.H]].flatMap(([i, j]) => [p.o[0] + i * p.u[0] + j * p.v[0], p.o[1] + i * p.u[1] + j * p.v[1]]));
  }
  return b;
}
const clipState = new WeakMap();
const clipSt = (w) => { let s = clipState.get(w); if (!s) { s = { busy: new Set(), objs: [], into: [] }; clipState.set(w, s); } return s; };
registerDxfWriter((e, owner, w) => {
  if (e?.type !== 'INSERT' || !e._xclip || e._xf || !w.doc.blocks.has(e.name)) return false;
  const st = clipSt(w);
  if (st.busy.has(e)) return false;
  const arr = w.out.a, start = arr.length;
  st.busy.add(e);
  try { w.writeEnt(e, owner); } finally { st.busy.delete(e); }
  if (w.out.a !== arr || arr.length <= start + 1 || arr[start][1] !== 'INSERT' || arr[start + 1][0] !== 5) return true;
  // korunan (yabancı) uzantı sözlüğü varsa ona eklenir: bir nesnede iki sözlük olamaz
  let have = null;
  for (let i = start + 2; i < arr.length && !(i > start + 2 && arr[i][0] === 0) && !have; i++) if (arr[i][0] === 102 && arr[i][1] === '{ACAD_XDICTIONARY') have = arr[i + 1]?.[1];
  const ih = arr[start + 1][1], d1 = have || w.H(), d2 = w.H(), fh = w.H();
  if (have) st.into.push([have, d2]);
  else {
    arr.splice(start + 2, 0, [102, '{ACAD_XDICTIONARY'], [360, d1], [102, '}']);
    st.objs.push([0, 'DICTIONARY'], [5, d1], [330, ih], [100, 'AcDbDictionary'], [280, '1'], [281, '1'], [3, 'ACAD_FILTER'], [360, d2]);
  }
  st.objs.push(
    [0, 'DICTIONARY'], [5, d2], [330, d1], [100, 'AcDbDictionary'], [280, '1'], [281, '1'], [3, 'SPATIAL'], [360, fh],
    ...spatialFilterPairs(e._xclip, { handle: fh, owner: d2, num: w.num, bounds: e._xclip.invert ? blockBounds(w.doc, e.name) : null }),
  );
  return true;
});
/** Boşaltılmış referansın saklanan katman durumları LAYER tablosuna yazılır (VISRETAIN; yazım bitince geri alınır) */
registerDxfPrepare((doc) => {
  const added = [];
  for (const b of xrefBlocks(doc).values()) for (const [n, p] of Object.entries(b._xref.saved || {})) if (!doc.layers.has(n)) { doc.layers.set(n, { off: false, frozen: false, locked: false, color: '#ffffff', ...p, name: n }); added.push(n); }
  // _xrefU: eklemenin XDATA'sına yazılan "boşaltıldı" durumu. Durum değişince ekleme de değişmiş sayılır; yoksa kaynak yaması
  // eski XDATA'yı aynen bırakır ve boşaltılan referans yeniden açılışta yüklenirdi (ya da tersi)
  const marks = [], mark = (e) => {
    if (e?.type !== 'INSERT') return;
    const u = doc.blocks.get(e.name)?._xref?.status === XREF_STATUS.UNLOADED;
    if (u === !!e._xrefU) return;
    marks.push(e); if (u) e._xrefU = 1; else delete e._xrefU;
  };
  for (const it of doc.items.values()) mark(it.e);
  for (const L of doc.layouts || []) if (L._doc) for (const it of L._doc.items.values()) mark(it.e); else (L.entities || []).forEach(mark);
  for (const b of doc.blocks.values()) if (!isXrefBlock(b) && !b?._xdep) (b?.entities || []).forEach(mark);
  return () => { for (const n of added) doc.layers.delete(n); for (const e of marks) if (e._xrefU) delete e._xrefU; else e._xrefU = 1; };
});
registerDxfFinalizer((w) => {
  const doc = w.doc, P = w.P;
  if (xrefBlocks(doc).size) for (const tb of ['LAYER', 'LTYPE', 'STYLE']) markDependentLayers(P, w.tableRange(tb), doc, tb);
  const vi = w.find((p) => p[0] === 9 && p[1] === '$VISRETAIN');
  if (vi >= 0 && P[vi + 1]?.[0] === 70) P[vi + 1][1] = String(getSysvar('VISRETAIN', 1));
  const st = clipState.get(w);
  if (st?.objs.length) {
    const os = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
    const oe = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
    P.splice(oe, 0, ...st.objs);
    for (const [root, d2] of st.into) {
      const di = w.find((p, i) => p[0] === 5 && p[1] === root && P[i - 1]?.[0] === 0 && P[i - 1][1] === 'DICTIONARY', os);
      const de = di < 0 ? -1 : w.find((p) => p[0] === 0, di);
      if (de > 0) P.splice(de, 0, [3, 'ACAD_FILTER'], [360, d2]);
    }
    const cs = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'CLASSES');
    if (cs >= 0) {
      const ce = w.find((p) => p[0] === 0 && p[1] === 'ENDSEC', cs);
      let have = false;
      for (let i = cs; i < ce; i++) if (P[i][0] === 1 && P[i][1] === 'SPATIAL_FILTER') have = true;
      if (!have) P.splice(ce, 0, [0, 'CLASS'], [1, 'SPATIAL_FILTER'], [2, 'AcDbSpatialFilter'], [3, 'ObjectDBX Classes'], [90, '1153'], [91, '0'], [280, '0'], [281, '0']);
    }
  }
});

// ---------------------------------------------------------------- yükleme / açılış

registerLoadHook((db, doc) => {
  // AutoCAD'in kırpma sınırları (SPATIAL_FILTER); VoltCAD XDATA'sı önce okunmuştur (dxfcompat.js)
  const cl = applyFileClips(db, [[...doc.items.values()].map((i) => i.e), ...(doc.layouts || []).map((L) => L.entities), ...[...doc.blocks.values()].map((b) => b?.entities)]);
  for (const e of cl) dropPassFilter(e);
  if (cl.length) queueClipRebuild(doc);
  const names = markXrefsFromDb(doc, db);
  if (!names.length) return;
  applyUnloadMarks(doc);
  scheduleResolve(doc);
});
registerNativeHook({
  key: 'xref', save: () => undefined,
  load: (doc) => { if (xrefBlocks(doc).size) scheduleResolve(doc, { check: true }); },
});
function applyUnloadMarks(doc) {
  // dosyadaki bağımlı katmanlar (VISRETAIN durumu) unloadXref ile saklanır: yeniden yüklemede geri gelir
  for (const n of doc._xrefUnl || []) { const b = doc.blocks.get(n); if (isXrefBlock(b) && !(b.entities || []).length) unloadXref(doc, n); }
  delete doc._xrefUnl;
}
/** Sınır artık _xclip'tedir: korunan uzantı sözlüğündeki özgün ACAD_FILTER ağacı bir daha yazılmaz (yoksa silinen kırpma geri gelirdi) */
function dropPassFilter(e) {
  const p = e._pass, rk = p?.objs && Object.keys(p.objs).find((k) => k.replace(/^0+/, '').toUpperCase() === String(p.xdict || '').replace(/^0+/, '').toUpperCase()), root = rk && p.objs[rk];
  const i = Array.isArray(root) ? root.findIndex((q) => q[0] === 3 && String(q[1]).toUpperCase() === 'ACAD_FILTER') : -1;
  if (i < 0) return;
  const rest = root.filter((_, k) => k !== i && k !== i + 1);
  if (rest.some((q) => q[0] === 3)) p.objs = { ...p.objs, [rk]: rest };
  else { delete p.objs; delete p.xdict; if (!Object.keys(p).some((k) => k !== 'cls')) delete e._pass; }
}
function queueClipRebuild(doc) {
  if (!doc || doc._xclipQ) return;
  doc._xclipQ = true;
  queueMicrotask(() => {
    delete doc._xclipQ;
    let n = 0;
    for (const it of doc.items?.values?.() || []) if (it.e?._xclip) { doc._build(it); n++; }
    const nest = [...doc.blocks].filter(([, b]) => (b?.entities || []).some((q) => q?._xclip)).map(([k]) => k); // iç içe kırpma
    if (nest.length) { rebuildBlockRefs(doc, nest); n++; }
    if (n) doc.emit?.('change');
  });
}
function refreshClipped() {
  const doc = model();
  if (!doc) return;
  const run = (d) => { let n = 0; for (const it of d.items.values()) if (it.e?._xclip) { d._build(it); n++; } if (n) d.emit('change'); };
  run(doc);
  for (const L of doc.layouts || []) if (L._doc) run(L._doc);
  H()?.renderer?.request?.();
}

/** Açılışta: içeriği olmayan referansları bul ve yükle (masaüstü), .vcad'de dosya değişti mi denetle */
function scheduleResolve(doc, { check = false } = {}) {
  if (typeof setTimeout === 'undefined') return;
  setTimeout(async () => {
    const h = H();
    if (!h || model() !== doc) return;
    applyUnloadMarks(doc);
    try {
      const quiet = registry.dwgSameRest?.(doc); // yerinde DWG kaydı: referansın kendiliğinden yüklenmesi çizimde değişiklik değildir
      const r = await resolveAll(doc, { silent: true });
      quiet?.();
      if (check) await checkStatus(doc, { quiet: true });
      const nf = listXrefs(doc).filter((x) => x.status === XREF_STATUS.NOTFOUND || (x.status === XREF_STATUS.UNRESOLVED && !waitsParent(doc, x.name)));
      const rl = listXrefs(doc).filter((x) => x.status === XREF_STATUS.RELOAD);
      if (r.loaded) { msg(t('Dış referans: {loaded} dosya yüklendi', { loaded: r.loaded })); if (!check && !h.app?.inLayout && model() === doc) h.renderer?.zoomExtents?.(); } // açılıştaki "tümünü göster" içeriksiz yapılmıştı
      if (nf.length) msg(tn('{n} dış referans bulunamadı ({v}) — XREF paletinden dosyayı seçin{v1}', nf.length, { v: nf.map((x) => x.name).join(', '), v1: desk() ? '' : t(' (web sürümü diske erişemez)') }), true);
      if (rl.length) msg(tn('{n} dış referans diskte değişmiş — yeniden yükleyin ({v})', rl.length, { v: rl.map((x) => x.name).join(', ') }), true);
    } catch (err) { console.warn('XREF çözümleme', err); }
    renderPanel();
    h.renderLayers?.();
    h.renderer?.request?.();
  }, 0);
}

// ---------------------------------------------------------------- dosya okuma

function busy(on, text = t('Yükleniyor…')) {
  if (typeof document === 'undefined') return;
  document.querySelector('#busy')?.classList.toggle('on', on);
  const tt = document.querySelector('#busyText'); if (tt && on) tt.textContent = text;
}
async function pickFile(title = 'DWG / DXF') {
  const dk = desk();
  if (dk?.openFile) { const r = await dk.openFile([{ name: title, extensions: ['dwg', 'dxf'] }]); return r ? { name: r.name, path: r.path || null, data: r.data } : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = '.dwg,.dxf';
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, path: null, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
const WHY = { net: N_('ağ klasörüne izin verilmedi; "Eksik dosyaları klasörde ara…" ile klasörü seçin'), big: N_('dosya çok büyük (en çok 512 MB)'), bad: N_('dosya okunamadı ya da DWG / DXF değil') };
/**
 * Aday yolları SIRAYLA dener: her aday önce güvenilir listeden ('open-path', electron/main.cjs), sonra yalnız okuma köprüsünden
 * (electron/ipc/xrefs.cjs) okunur; böylece ana çizim klasöründeki aynı adlı başka dosya kayıtlı yolun önüne geçmez. En sonda arama
 * klasörleri. why: verilirse dosya var ama okunamadıysa nedeni eklenir.
 */
async function readCandidates(cands, host = hostPath(), stored = null, why = []) {
  const dk = desk();
  if (!dk?.openPath) return null;
  if (dk.call && !S.dirs) { try { S.dirs = await dk.call('xrefs', 'folders', null); } catch { S.dirs = []; } }
  const base = baseName(stored || cands[0] || '');
  for (const p of [...cands, ...(base ? (S.dirs || []).map((d) => joinPath(d, base)) : [])]) {
    try { const r = await dk.openPath(p); if (r?.data) return { name: r.name || baseName(p), path: r.path || p, data: r.data }; } catch { /* köprüyü dene */ }
    if (!dk.call) continue;
    try {
      const r = await dk.call('xrefs', 'read', { paths: [p], host });
      if (r?.bytes) { const u = r.bytes; return { name: baseName(r.path), path: r.path, data: u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) }; }
      const k = r?.why === 'blocked' ? (/^[\\/]{2}/.test(p) ? 'net' : null) : r?.why;
      if (WHY[k]) why.push(t(WHY[k]));
    } catch { /* köprü yok / reddedildi: sonraki aday */ }
  }
  return null;
}
/**
 * Web: bu oturumda seçilen dosyalar. Aynı adlı iki farklı dosya ayrı sekmelerdeki çizimlere ait olabilir: önce bu çizimin
 * seçtiği dosya, sonra içeriği (özet) tutan dosya, sonra aynı adlı ana çizimin (yeniden açılmış) tek dosyası. Belirsizse null → sorulur.
 */
function cachePut(doc, f, hash) {
  const k = f.name.toUpperCase(), e = { name: f.name, path: f.path || null, data: f.data.slice(0), hash, host: doc?.name || '' };
  if (doc) { if (!S.perDoc.has(doc)) S.perDoc.set(doc, new Map()); S.perDoc.get(doc).set(k, e); }
  S.cache.set(k, [...(S.cache.get(k) || []).filter((q) => q.hash !== hash || q.host !== e.host), e].slice(-8));
}
function cacheGet(doc, name, hash = null) {
  const k = baseName(name).toUpperCase(), own = S.perDoc.get(doc)?.get(k);
  if (own) return own;
  const all = S.cache.get(k) || [], same = hash && all.find((q) => q.hash === hash);
  if (same) return same;
  const h = doc?.name ? all.filter((q) => q.host === doc.name) : [];
  return h.length && h.every((q) => q.hash === h[0].hash) ? h[0] : null;
}
async function parseFile(f, doc = model()) {
  const app = H()?.app;
  if (!app?.parseCad) throw new Error(t('DWG / DXF okuyucu hazır değil; programı yeniden başlatın'));
  const bytes = new Uint8Array(f.data);
  const hash = fnv1a(bytes);
  if (!desk()) cachePut(doc, f, hash); // web: oturum içi önbellek
  const res = await app.parseCad(f.name, f.data.slice(0)); // tampon işçiye aktarılır (asıl kopya korunur)
  return { db: res.db, hash, size: bytes.length, loss: fileLoss(f.name, res.db) };
}

/**
 * Referansı ve iç içe referanslarını okuyup uygulanmaya hazır içerik listesi üretir (belgeyi değiştirmez).
 * chain: döngüsel başvuru denetimi için okunan dosya yolları.
 */
async function prepare(doc, name, f, parsed = null, { chain = [], depth = 0, taken = new Set(), shared = [], done = new Set(), host = hostPath(), fresh = false } = {}) {
  const { db: read, hash, size, loss } = parsed || (await parseFile(f, doc));
  if (!depth) { taken.add(name.toUpperCase()); if (host && desk()) chain = [host]; } // ana çizimin kendisi de zincirdedir
  done.add(name);
  const db = await completeXrefDb(read, f.name); // REGION, ağ, yay uzunluğu ölçüsü: dosya normal açılınca ham kayıttan kurulanlar
  applyFileClips(db, [db.entities, ...(db.blocks || []).map((b) => b.entities)]); // dosyanın kendi içindeki kırpılmış eklemeler
  adoptXrefUnderlays(db); // r6: referanstaki PDF altlıkları
  if (!parsed && loss.length) showOpenGuard(loss, H()); // eksik okunan referans sessiz kalmasın
  const content = buildXrefContent(db, name, { doc, takenNames: taken, parentPath: f.path || null, shared });
  if (f.path) ownImages(content, dirName(f.path));
  const items = [{ name, content, meta: { found: f.path || null, file: f.name, hash, size, loadedAt: new Date().toISOString() } }];
  const missing = [];
  for (const n of [...content.nested]) {
    const ex = doc.blocks.get(n.name);
    if (done.has(n.name)) continue; // bu işlemde okundu (iki referansın ortak iç içe dosyası)
    const have = ex?._xref?.status === XREF_STATUS.LOADED && (ex.entities || []).length > 0;
    if (have && !fresh) continue; // ana çizimde zaten yüklü (paylaşılır); fresh: yeniden yüklemede iç içe dosya da okunur
    if (depth >= 8) { missing.push({ name: n.name, reason: t('iç içe derinlik sınırı (8)') }); continue; }
    // üst dosyada yol değişmiş: eski yer (found) yedek aday olamaz, yoksa bulunamayan yeni yol yerine eski dosya sessizce yüklenirdi
    const moved = !!ex?._xref?.parents?.includes(name) && (ex._xref.via?.[name] ?? ex._xref.path) !== n.path;
    const cands = candidatePaths(n.path, f.path || null, (!moved && ex?._xref?.found) || null);
    const me = [...chain, f.path || f.name];
    // döngü: asıl dosya zincirdeyse; yalnız yedek aday (aynı adlı, başka klasördeki dosyanın kendisi) zincirdeyse önce asıl yol denenir
    const inChain = (p) => me.some((c) => samePath(c, p));
    const cyclic = () => { dropNested(content, n.name); missing.push({ name: n.src || n.name, reason: t('döngüsel başvuru'), cyclic: true }); };
    if ((cands.length && inChain(cands[0])) || (!f.path && me.some((c) => baseName(c).toUpperCase() === baseName(n.path).toUpperCase()))) { cyclic(); continue; }
    const why = [];
    let nf = await readCandidates(cands.filter((p) => !inChain(p)), f.path || null, n.path, why);
    if (!nf && !desk()) nf = cacheGet(doc, n.path, ex?._xref?.hash);
    if (nf ? nf.path && inChain(nf.path) : cands.some(inChain)) { cyclic(); continue; }
    if (!nf && have && !moved) continue; // okunamadı: bellekteki içerik kalır
    if (!nf) { missing.push({ name: n.name, reason: why[0] || t('bulunamadı') }); continue; }
    const sub = await prepare(doc, n.name, nf, null, { chain: me, depth: depth + 1, taken, shared, done, fresh });
    items.push(...sub.items); missing.push(...sub.missing);
  }
  return { items, missing };
}
/** Referanstaki göreli resim / PDF yolları o dosyanın klasörüne göredir (_idef.own): iki referansın ./plan.png resimleri ayrı dosyalardır */
function ownImages(content, dir) {
  for (const e of [...content.entities, ...content.blocks.flatMap((b) => b.entities)]) if (e._idef?.path && pathKind(e._idef.path) === 'rel') e._idef.own = dir;
}
/** Aynı dosya başka klasörde bulundu (proje klasörü taşınmış / kopyalanmış .vcad): resimleri de oradan okunur, eski klasörden değil */
function movedXref(doc, name, path) {
  setXrefMeta(doc, name, { found: path });
  const own = dirName(path);
  for (const n of [name, ...dependentsOf(doc, name).blocks]) { const b = doc.blocks.get(n); if ((b.entities || []).some((e) => e._idef?.own)) doc.blocks.set(n, { ...b, entities: b.entities.map((e) => (e._idef?.own ? { ...e, _idef: { ...e._idef, own } } : e)) }); }
}
/** Döngüyü kuran iç içe başvuru içerikten çıkarılır (AutoCAD: döngüsel başvuru kırılır) */
function dropNested(content, name) {
  const keep = (e) => !(e?.type === 'INSERT' && e.name === name);
  content.nested = content.nested.filter((q) => q.name !== name);
  content.entities = content.entities.filter(keep);
  for (const b of content.blocks) b.entities = b.entities.filter(keep);
}
/** Hazırlanan içerik(ler)i belgeye uygular (preps: tek ya da dizi) */
function applyPrepared(doc, preps, { attach = false } = {}) {
  const visretain = getSysvar('VISRETAIN', 1) !== 0, list = [].concat(preps), was = [];
  for (const prep of list) prep.items.forEach((it, i) => {
    was.push(...(doc.blocks.get(it.name)?._xref?.nested || []).map((n) => [it.name, n]));
    if (attach && i === 0) attachXref(doc, it.name, it.content, it.meta, { visretain });
    else loadXref(doc, it.name, it.content, it.meta, { visretain });
  });
  for (const prep of list) for (const n of breakXrefCycles(doc, prep.items.map((it) => it.name))) prep.missing.push({ name: n, reason: t('döngüsel başvuru'), cyclic: true });
  dropStaleNested(doc, was);
  for (const m of list.flatMap((p) => p.missing)) if (!m.cyclic && isXrefBlock(doc.blocks.get(m.name))) setXrefMeta(doc, m.name, { status: XREF_STATUS.NOTFOUND, note: m.reason });
}

/** Hiçbir yerden gösterilmiyor ve çizimde boşaltılmış referans var: onun iç içe referansı olabilir, yolu ana çizime göre aranmaz */
const waitsParent = (doc, name) => { const x = doc.blocks.get(name)?._xref, q = referencesOf(doc, name); return x?.status === XREF_STATUS.UNRESOLVED && !q.count && !q.blocks.size && [...xrefBlocks(doc)].some(([n, b]) => n !== name && b._xref.status === XREF_STATUS.UNLOADED); };

/** Çözülmemiş (içeriksiz) üst düzey referansları bulup yükler */
async function resolveAll(doc, { silent = true, host = hostPath() } = {}) {
  let loaded = 0;
  // hiçbir yerden gösterilmeyenler en sona: AutoCAD dosyasında iç içe referans da blok tablosundadır, üstü yüklenince doğru klasörden gelir
  const rows = listXrefs(doc), idle = (r) => !r.count && !referencesOf(doc, r.name).blocks.size;
  for (const r of [...rows.filter((q) => !idle(q)), ...rows.filter(idle)]) {
    if (r.status !== XREF_STATUS.UNRESOLVED && r.status !== XREF_STATUS.NOTFOUND) continue;
    const b = doc.blocks.get(r.name);
    if (!isXrefBlock(b) || (b.entities || []).length) continue;
    if ((r.nestedIn.length && !r.count) || isNestedOnly(doc, r.name) || waitsParent(doc, r.name)) continue; // iç içe: üstüyle birlikte yüklenir
    const why = [];
    const f = (await readCandidates(candidatePaths(b._xref.path, host, b._xref.found), host, b._xref.path, why)) || (!desk() ? cacheGet(doc, b._xref.path || b._xref.file, b._xref.hash) : null);
    if (!f) { if (b._xref.status !== XREF_STATUS.NOTFOUND || b._xref.note !== why[0]) applySilently(doc, () => setXrefMeta(doc, r.name, { status: XREF_STATUS.NOTFOUND, note: why[0] })); continue; }
    try {
      const prep = await prepare(doc, r.name, f, null, { host });
      if (silent) applySilently(doc, () => applyPrepared(doc, prep)); else xtx(doc, t('XREF yükle: {name}', { name: r.name }), () => applyPrepared(doc, prep));
      loaded += prep.items.length;
    } catch (err) { console.warn('XREF', r.name, err); applySilently(doc, () => setXrefMeta(doc, r.name, { status: XREF_STATUS.NOTFOUND, note: err.message })); }
  }
  return { loaded };
}

/**
 * Geçerli çizim OLMAYAN bir belgenin (ör. PUBLISH'e eklenen çizim) dış referanslarını işaretler ve yükler. path: o çizimin
 * kendi yolu (göreli yollar buna göre çözülür). Palete, görünüme ve iletilere dokunmaz.
 * @returns {Promise<string[]>} bulunamayan dış referans adları
 */
export async function resolveXrefsOf(doc, db, path = null) {
  if (!markXrefsFromDb(doc, db).length) return [];
  applyUnloadMarks(doc);
  await resolveAll(doc, { silent: true, host: path });
  return listXrefs(doc).filter((x) => x.status === XREF_STATUS.NOTFOUND || x.status === XREF_STATUS.UNRESOLVED).map((x) => x.name);
}
// PUBLISH buradan çağırır. import('./xref.js') OLMAZ: paketleyici bu dosyayı (ve images.js'i) ana parçadan ayırır, kancaları dxfcompat / dxfpass'tan önce
// kaydolur; boşaltılmış referans ve kırpma sınırı açılışta kaybolur, PDF altlığı yüklenmezdi
registry.resolveXrefsOf = resolveXrefsOf;

/** Diskteki dosyalar değişti mi (FNV-1a özeti) — masaüstü */
async function checkStatus(doc, { quiet = false, only = null } = {}) {
  if (!desk()?.openPath) { if (!quiet) msg(t('Durum denetimi masaüstü sürümünde diskteki dosyayı okur; web sürümünde dosyayı yeniden seçin (Yeniden yükle)')); return 0; }
  let changed = 0;
  const lost = [];
  const host = hostPath(); // Ü5.9: okuma sürerken sekme değişse de bu çizimin klasörü
  for (const name of parentsFirst(doc, [...xrefBlocks(doc).keys()])) { // iç içe olan üstünün yeni yerine göre aranır
    const b = doc.blocks.get(name), x = b?._xref;
    if (!x) continue; // okuma sürerken ayrılmış
    if (x.status !== XREF_STATUS.LOADED && x.status !== XREF_STATUS.RELOAD && !(x.status === XREF_STATUS.NOTFOUND && (b.entities || []).length)) continue;
    if (only && ![...only].some((p) => samePath(p, x.found))) continue;
    const why = [], f = await readCandidates(xrefCandidates(doc, name, host), host, x.path, why);
    if (!f) { // kaynak yok: eldeki içerik kalır, ama "güncel" denmez
      lost.push(name);
      if (x.status !== XREF_STATUS.NOTFOUND || x.note !== why[0]) applySilently(doc, () => setXrefMeta(doc, name, { status: XREF_STATUS.NOTFOUND, note: why[0] }));
      continue;
    }
    const hh = fnv1a(new Uint8Array(f.data));
    const st = x.hash && hh !== x.hash ? XREF_STATUS.RELOAD : XREF_STATUS.LOADED;
    if (st !== x.status) { applySilently(doc, () => setXrefMeta(doc, name, { status: st, note: undefined })); }
    if (st === XREF_STATUS.RELOAD) changed++;
    else if (f.path && !samePath(f.path, x.found)) applySilently(doc, () => movedXref(doc, name, f.path));
  }
  if (!quiet) msg([lost.length && tn('{n} dış referansın dosyası bulunamadı: {v}. Ekranda son yüklenen içerik duruyor.', lost.length, { v: lost.join(', ') }), changed && t('{changed} dış referans diskte değişmiş — yeniden yükleyin', { changed })].filter(Boolean).join(' ') || t('Tüm dış referanslar güncel'), lost.length > 0);
  renderPanel();
  return changed;
}

function onRefresh() {
  const h = H(), cur = h?.editor?.currentLayer;
  if (cur && cur.includes('|') && !model()?.layers.has(cur)) h.editor.currentLayer = '0'; // boşaltılan / ayrılan referansın katmanı geçerli kalmasın
  h?.renderLayers?.();
  h?.renderer?.request?.();
  renderPanel();
}

// ---------------------------------------------------------------- XATTACH

/** app.xattach: main.js'teki eski (önekli blok kopyası) sürüm app.xattachLegacy olarak saklanır */
registerInit((host) => {
  const app = host?.app;
  if (!app) return;
  let legacy = app.xattach || null;
  try {
    Object.defineProperty(app, 'xattach', {
      configurable: true, enumerable: true,
      get: () => () => attachFlow(),
      set: (fn) => { legacy = fn; },
    });
    Object.defineProperty(app, 'xattachLegacy', { configurable: true, get: () => legacy });
  } catch { /* yok say: eski davranış kalır */ }
});

async function attachFlow(prefile = null, { overlay = null } = {}) {
  const h = H();
  if (!h) return;
  const ed = h.editor;
  if (!h.app.parseCad) { h.app.xattachLegacy?.(); return; }
  if (!h.app.fileName && typeof document !== 'undefined') document.querySelector('#emptyNew')?.click();
  const doc = model();
  const f = prefile || (await pickFile());
  if (!f) return;
  if (f.path && hostPath() && samePath(f.path, hostPath())) { msg(t('Çizim kendisine dış referans olarak eklenemez (döngüsel başvuru)'), true); return; }
  busy(true, t('{name} dış referans olarak okunuyor…', { name: f.name }));
  let parsed;
  try { parsed = await parseFile(f, doc); } catch (err) { busy(false); msg(t('Dış referans okunamadı: {message}', { message: err.message }), true); return; }
  busy(false);
  if (parsed.loss.length) await showOpenGuard(parsed.loss, h);
  // aynı dosya zaten bağlı mı
  let existing = null;
  for (const [n, b] of xrefBlocks(doc)) {
    const x = b._xref;
    if ((f.path && x.found && samePath(f.path, x.found)) || (!f.path && x.file && x.file.toUpperCase() === f.name.toUpperCase() && x.hash === parsed.hash)) { existing = n; break; }
  }
  const srcUnits = parsed.db.header?.INSUNITS ?? 0;
  const to = spaceUnits(leadOf(doc)), k = unitFactor(insSource(srcUnits), dstUnits(to)); // Ü5.5: INSUNITSDEF*; paftada hedef kâğıt birimidir
  const opts = await attachDialog(doc, f, { existing, srcUnits, to, k, overlay });
  if (!opts) return;
  if (model() !== doc) { msg(t('Başka çizime geçildi; dış referans eklenmedi'), true); return; }
  let prep = null;
  if (!opts.reuse) {
    try { prep = await prepare(doc, opts.name, f, parsed); } catch (err) { msg(t('Dış referans hazırlanamadı: {message}', { message: err.message }), true); return; }
    prep.items[0].meta = { ...prep.items[0].meta, path: opts.path, pathType: opts.pathType, overlay: opts.overlay };
  }
  const blockForBox = () => {
    if (opts.reuse) return doc.blocks.get(opts.name);
    const tmp = new Map(doc.blocks);
    for (const it of prep.items) { tmp.set(it.name, { name: it.name, basePoint: it.content.basePoint || { x: 0, y: 0, z: 0 }, entities: it.content.entities }); for (const b of it.content.blocks) tmp.set(b.name, b); }
    return { blocks: tmp, block: tmp.get(opts.name) };
  };
  const bb = (() => {
    try {
      const r = blockForBox();
      const blocks = r.blocks || doc.blocks, blk = r.block || r;
      const prims = [], pass = newTessPass();
      for (const e of blk?.entities || []) tess(e, { m: I, layer: null, color: null, blocks, depth: 1, styles: doc.textStyles, pass }, prims);
      return primsBBox(prims);
    } catch { return null; }
  })();
  const commit = (p) => {
    const at = leadOf(doc); // paftada: eklemenin yeri etkin paftadır, tanım çizimde ortaktır
    const ins = { type: 'INSERT', ...ed.newEntityProps(), name: opts.name, insertionPoint: { x: p[0], y: p[1], z: 0 }, xScale: opts.sx, yScale: opts.sy, zScale: opts.sx, rotation: (opts.rot * Math.PI) / 180, columnCount: 1, rowCount: 1 };
    try {
      xtx(doc, `XATTACH: ${opts.name}`, () => {
        if (opts.reuse && isNestedOnly(doc, opts.name)) setXrefMeta(doc, opts.name, { path: opts.path, pathType: opts.pathType }); // artık doğrudan bağlı: yol ana çizime göre
        if (prep) applyPrepared(doc, prep, { attach: true });
        return { linked: [[at, [{ id: newId(), before: null, after: ins }]]] };
      });
    } catch (err) { msg(t('Dış referans eklenemedi: {message}', { message: err.message }), true); return false; }
    const miss = prep?.missing || [];
    msg((opts.overlay ? t('"{name}" bindirme dış referans olarak eklendi{v1}', { name: opts.name, v1: miss.length ? tn(' — {n} iç içe referans yüklenemedi ({v})', miss.length, { v: miss.map((m) => `${m.name}: ${m.reason}`).join('; ') }) : '' }) : t('"{name}" ekli dış referans olarak eklendi{v1}', { name: opts.name, v1: miss.length ? tn(' — {n} iç içe referans yüklenemedi ({v})', miss.length, { v: miss.map((m) => `${m.name}: ${m.reason}`).join('; ') }) : '' })), miss.length > 0);
    return true;
  };
  if (!opts.onScreen) { commit([opts.x, opts.y]); return; }
  S.pendingAttach = { opts, bb, base: (opts.reuse ? doc.blocks.get(opts.name)?.basePoint : prep.items[0].content.basePoint) || null, commit };
  ed.run('xrefplace');
}

registerTool('xrefplace', (ed) => {
  const P = S.pendingAttach;
  const tt = {
    prompt: t('XATTACH — "{name}" ekleme noktasını belirtin (X,Y yazabilirsiniz):', { name: P?.opts.name || '' }),
    onPoint(p) { const pa = S.pendingAttach; S.pendingAttach = null; ed.finishTool(); pa?.commit(p); },
    cancel() { S.pendingAttach = null; },
    finish() { S.pendingAttach = null; ed.finishTool(t('XATTACH iptal edildi')); },
    preview(ctx, r, c) {
      const pa = S.pendingAttach;
      if (!pa?.bb || !c) return;
      const { opts, bb } = pa;
      const m = insertMatrix({ insertionPoint: { x: c[0], y: c[1] }, xScale: opts.sx, yScale: opts.sy, rotation: (opts.rot * Math.PI) / 180 }, { basePoint: pa.base || { x: 0, y: 0 } });
      const pts = [[bb[0], bb[1]], [bb[2], bb[1]], [bb[2], bb[3]], [bb[0], bb[3]]].map(([x, y]) => apply(m, x, y)).map(([x, y]) => r.toScreen(x, y));
      ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = '#00c8ff'; ctx.beginPath();
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.closePath(); ctx.stroke(); ctx.restore();
    },
  };
  if (!P) tt.prompt = t('XATTACH — bekleyen dış referans yok');
  return tt;
});

function attachDialog(doc, f, { existing, srcUnits, to, k, overlay = null }) {
  const h = H(), { h: el } = h;
  const hp = hostPath();
  const defName = existing || uniqueBlockName(doc, xrefNameFromFile(f.name));
  const xt = overlay == null ? getSysvar('XREFTYPE', 0) : overlay ? 1 : 0;
  return h.openDlg((form, resolve, close) => {
    const name = el('input', { value: defName, disabled: !!existing });
    const pt = el('select', {}, ...['full', 'relative', 'none'].map((v) => el('option', { value: v, disabled: (v === 'relative' && (!hp || !f.path)) || (v !== 'none' && !f.path) }, t(PATH_LABEL[v]))));
    pt.value = f.path ? (hp ? 'relative' : 'full') : 'none';
    if (pt.value === 'relative' && !makeStoredPath(f.path, hp, 'relative').match(/^\.{1,2}[\\/]/)) pt.value = 'full'; // farklı sürücü
    const ov = el('select', {}, el('option', { value: '0' }, t('Ekli (Attachment)')), el('option', { value: '1' }, t('Bindirme (Overlay)')));
    ov.value = String(existing ? (doc.blocks.get(existing)._xref.overlay ? 1 : 0) : xt);
    ov.disabled = !!existing;
    const onS = el('input', { type: 'checkbox', checked: true });
    const x = el('input', { type: 'number', step: 'any', value: '0' }), y = el('input', { type: 'number', step: 'any', value: '0' });
    const sx = el('input', { type: 'number', step: 'any', value: '1' }), sy = el('input', { type: 'number', step: 'any', value: '1' });
    const uni = el('input', { type: 'checkbox', checked: true });
    const rot = el('input', { type: 'number', step: 'any', value: '0' });
    const units = el('input', { type: 'checkbox', checked: k !== 1 });
    const syncXY = () => { x.disabled = y.disabled = onS.checked; };
    onS.onchange = syncXY; syncXY();
    uni.onchange = () => { sy.disabled = uni.checked; }; sy.disabled = true;
    const pathText = () => (f.path ? makeStoredPath(f.path, hp, pt.value) : f.name);
    const shown = el('div', { class: 'ro' }, pathText());
    pt.onchange = () => { shown.textContent = pathText(); };
    const ok = () => {
      const nm = sanitizeName(name.value);
      if (!existing && doc.blocks.has(nm)) { h.toast(t('"{nm}" adında blok var — başka ad girin', { nm }), true); return; }
      const s1 = +sx.value || 1, s2 = uni.checked ? s1 : +sy.value || 1, kk = units.checked ? k : 1;
      resolve({ name: existing || nm, reuse: !!existing, pathType: pt.value, path: pathText(), overlay: ov.value === '1', onScreen: onS.checked, x: +x.value || 0, y: +y.value || 0, sx: s1 * kk, sy: s2 * kk, rot: +rot.value || 0 });
      close();
    };
    form.append(el('h2', {}, t('Dış referans ekle — {name}', { name: f.name })),
      existing ? el('p', { class: 'muted' }, t('Bu dosya zaten "{existing}" olarak bağlı: yeni ekleme aynı referansı kullanır (yeniden yüklemek için XREF paleti).', { existing })) : '',
      el('div', { class: 'prop-grid' },
        el('label', {}, t('Ad')), name,
        el('label', {}, t('Yol türü')), pt,
        el('label', {}, t('Kaydedilecek yol')), shown,
        el('label', {}, t('Bulunduğu yol')), el('div', { class: 'ro' }, f.path || t('(web: tarayıcı dosya yolunu vermez)')),
        el('label', {}, t('Referans türü')), ov,
        el('label', {}, t('Döndürme (°)')), rot),
      el('div', { class: 'row' }, el('label', {}, t('Ölçek X'), sx), el('label', {}, t('Ölçek Y'), sy)),
      el('label', { class: 'chk' }, uni, t('Tekdüze ölçek (X = Y = Z)')),
      el('label', { class: 'chk' }, onS, t('Ekleme noktasını ekranda belirt')),
      el('div', { class: 'row' }, el('label', {}, 'X', x), el('label', {}, 'Y', y)),
      el('label', { class: 'chk', title: t('AutoCAD INSUNITS kuralı: kaynak ve hedef birim tanımlıysa ölçek çarpanı uygulanır') }, units,
        t('Birim dönüşümü: referans {v} → çizim {v1} (×{v2})', { v: INSUNITS_NAME[srcUnits] ?? srcUnits, v1: INSUNITS_NAME[to] ?? to, v2: +k.toPrecision(6) })),
      el('p', { class: 'muted' }, t('Ekli: bu çizim başka bir çizime referans verildiğinde birlikte görünür. Bindirme: iç içe taşınmaz. Masaüstünde dosya, yalnız pencereden seçildiği ya da daha önce açıldığı yoldan yeniden okunabilir (güvenlik).')),
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, t('Tamam'))));
  });
}

// ---------------------------------------------------------------- yönetim işlemleri

async function reloadXrefs(names, { browse = false, cached = false } = {}) { // cached: web, dosya sorulmadan oturum belleğinden
  const doc = model(), host = hostPath();
  const preps = [];
  const fails = [], notes = new Map();
  // aynı işlemde iki referansın getirdiği yeni iç içe dosyalar: aynı dosya tek ad, aynı adlı farklı dosya ayrı ad
  const taken = new Set(), shared = [];
  for (const name of names) {
    const b = doc.blocks.get(name);
    if (!isXrefBlock(b)) continue;
    let f = null;
    const why = [], base = xrefHostPath(doc, name, host);
    if (!browse) f = await readCandidates(xrefCandidates(doc, name, host), host, b._xref.path, why);
    if (!f && !desk() && !browse && (cached || b._xref.status === XREF_STATUS.UNLOADED)) f = cacheGet(doc, b._xref.file || b._xref.path, b._xref.hash);
    if (!f) {
      if (desk() && !browse) { fails.push(name); notes.set(name, why[0]); continue; }
      msg(t('"{name}" için {file} dosyasını seçin', { name, file: b._xref.file || 'DWG/DXF' }));
      f = await pickFile();
      if (!f) continue;
    }
    busy(true, t('{name} yeniden yükleniyor…', { name: f.name }));
    try {
      const prep = await prepare(doc, name, f, null, { host, taken, shared, fresh: true, done: new Set(preps.flatMap((p) => p.prep.items.map((q) => q.name))) });
      taken.delete(name.toUpperCase());
      if (browse || !b._xref.path) { const pt = f.path ? (b._xref.pathType === 'none' ? 'none' : b._xref.pathType || 'full') : 'none'; prep.items[0].meta = { ...prep.items[0].meta, path: f.path ? makeStoredPath(f.path, base, pt) : f.name, pathType: f.path ? pt : 'none' }; }
      preps.push({ name, prep, was: b._xref.units });
    } catch (err) { fails.push(name); msg(t('"{name}" okunamadı: {message}', { name, message: err.message }), true); } finally { busy(false); }
  }
  if (preps.length) {
    try {
      xtx(doc, t('XREF yeniden yükle: {v}', { v: preps.map((p) => p.name).join(', ') }), () => { applyPrepared(doc, preps.map((p) => p.prep)); });
    } catch (err) { msg(t('Yeniden yükleme başarısız: {message}', { message: err.message }), true); }
  }
  if (fails.length) {
    applySilently(doc, () => { for (const n of fails) if (isXrefBlock(doc.blocks.get(n))) setXrefMeta(doc, n, { status: XREF_STATUS.NOTFOUND, note: notes.get(n) }); });
    msg(t('Bulunamadı: {fails} — "Gözat…" ile dosyayı seçin', { fails: fails.join(', ') }), true);
  }
  if (preps.length) msg(t('Yeniden yüklendi: {v}', { v: preps.map((p) => p.name).join(', ') }));
  // ekleme ölçeği eski birime göre verilmişti: mm yerine m gelen yeni sürüm 1000 kat küçük durur, sessiz kalmasın
  for (const { name, prep, was } of preps) {
    const now = prep.items[0].content.units, k = unitFactor(now, was);
    if (was > 0 && now > 0 && k !== 1) msg(t('"{name}" dosyasının birimi değişti ({v} → {v1}); ekleme ölçeği aynı kaldı. Plan yanlış boyda görünüyorsa eklemeyi SCALE ile {k} kat ölçekleyin.', { name, v: INSUNITS_NAME[was] ?? was, v1: INSUNITS_NAME[now] ?? now, k: fmtNum(k, 6) }), true);
  }
  onRefresh();
}
function unloadXrefs(names) {
  const doc = model();
  const ok = names.filter((n) => isXrefBlock(doc.blocks.get(n)) && doc.blocks.get(n)._xref.status !== XREF_STATUS.UNLOADED);
  if (!ok.length) { msg(t('Boşaltılacak yüklü dış referans yok')); return; }
  try { xtx(doc, t('XREF boşalt: {ok}', { ok: ok.join(', ') }), () => { for (const n of ok) if (isXrefBlock(doc.blocks.get(n))) unloadXref(doc, n); }); msg(t('Boşaltıldı: {ok} (yol ve eklemeler korunur; Yeniden yükle ile geri gelir)', { ok: ok.join(', ') })); } catch (err) { msg(err.message, true); }
}
async function detachXrefs(names) {
  const h = H(), doc = model();
  if (!names.length) return;
  const cnt = names.reduce((s, n) => s + referencesOf(doc, n).count, 0);
  if (!(await h.confirm(t('Dış referansı ayır (DETACH)'), t('{names} çizimden kaldırılacak: {cnt} ekleme, bağımlı katman ve bloklar silinir. Geri al ile döndürülebilir.', { names: names.join(', '), cnt }), t('Ayır')))) return;
  const papers = [];
  try {
    xrefTransaction(doc, t('XREF ayır: {names}', { names: names.join(', ') }), () => {
      const per = new Map(), newLayers = [], ltypeMap = new Map();
      for (const n of parentsFirst(doc, names)) { if (!isXrefBlock(doc.blocks.get(n))) continue; const r = detachXref(doc, n); addChanges(per, doc, r.changes); for (const [d, ch] of r.linked) addChanges(per, d, ch); papers.push(...r.paperDeletes); newLayers.push(...r.newLayers); r.ltypeMap.forEach((v, q) => ltypeMap.set(q, v)); }
      for (const [d, ch] of paperDeleteChanges(papers)) addChanges(per, d, ch);
      return { linked: linkedOf(per), newLayers, ltypeMap }; // açık paftalardaki eklemeler aynı geri al adımına bağlanır
    }, { onRefresh, lead: h.doc || doc, onSide: layerHooks(doc) }); // adım etkin belgeye yazılır: paftadan Ctrl+Z de tüm ayırmayı geri alır
  } catch (err) { msg(err.message, true); return; }
  const ed = h.editor; for (const id of [...ed.sel]) if (!ed.doc.items.has(id)) ed.sel.delete(id); ed.selectionChanged?.();
  msg(t('Ayrıldı: {names}', { names: names.join(', ') }));
}
async function bindDialog(names) {
  const h = H(), { h: el } = h, doc = model();
  const bad = names.filter((n) => !isBindable(doc.blocks.get(n)));
  if (bad.length) { msg(t('Yüklü olmayan referans bağlanamaz: {bad}', { bad: bad.join(', ') }), true); return; }
  const r = await h.openDlg((form, resolve, close) => {
    const tBind = el('input', { type: 'radio', name: 'bt', checked: true }), tIns = el('input', { type: 'radio', name: 'bt' });
    const pol = el('select', {}, ...Object.values(CONFLICT).map((v) => el('option', { value: v }, t(CONFLICT_LABEL[v]))));
    pol.value = CONFLICT.XREF_PREFIX;
    tBind.onchange = tIns.onchange = () => { pol.value = tIns.checked ? CONFLICT.KEEP : CONFLICT.XREF_PREFIX; };
    form.append(el('h2', {}, t('Dış referansı bağla (BIND) — {names}', { names: names.join(', ') })),
      el('label', { class: 'chk' }, tBind, t('Bağla (Bind): bağımlı katman/bloklar AD$0$KATMAN olarak kalıcılaşır')),
      el('label', { class: 'chk' }, tIns, t('Ekle (Insert): sıradan blok gibi — AD| öneki kalkar, aynı adlı katman/blok birleşir')),
      el('div', { class: 'prop-grid', style: 'margin-top:8px' }, el('label', {}, t('Ad çakışması')), pol),
      el('p', { class: 'muted' }, t('Bağlanan referans dosyadan kopar ve çizimin parçası olur (blok adı aynı kalır). İç içe referanslar da bağlanır. Geri al ile döndürülebilir.')),
      el('div', { class: 'actions' }, el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve({ type: tIns.checked ? 'insert' : 'bind', policy: pol.value }); close(); } }, t('Bağla'))));
  });
  if (r) bindXrefs(names, r);
}
/** İki referansın sembolünü birlikte kullanan nesnenin iki değişikliği (ikisi de özgün nesneden hesaplanır) tek değişiklik olur */
function mergeChange(a, b) {
  const merge = (to, was, now) => {
    for (const k of ['layer', 'name', 'lineType', 'styleName']) if (now[k] !== was[k]) to[k] = now[k];
    if (now.text && typeof now.text === 'object' && now.text.styleName !== was.text?.styleName) to.text = { ...to.text, styleName: now.text.styleName };
    (now.attribs || []).forEach((q, i) => merge(to.attribs[i], was.attribs[i], q));
    return to;
  };
  if (!a.after || !b.after) return { ...a, after: null }; // silinen nesne silinmiş kalır
  return { ...a, after: merge(structuredClone(a.after), b.before, b.after) };
}
const addChanges = (per, d, ch) => { const m = per.get(d) || per.set(d, new Map()).get(d); for (const c of ch) { const p = m.get(c.id); m.set(c.id, p ? mergeChange(p, c) : c); } };
const linkedOf = (per) => [...per].map(([d, m]) => [d, [...m.values()]]);
function bindXrefs(names, { type = 'bind', policy = null } = {}) {
  const doc = model();
  let res = [];
  try {
    xtx(doc, t('XREF bağla ({v}): {names}', { v: type === 'insert' ? t('Ekle') : t('Bağla'), names: names.join(', ') }), () => {
      const per = new Map(), newLayers = [], ltypeMap = new Map();
      for (const n of parentsFirst(doc, names)) { if (!isXrefBlock(doc.blocks.get(n))) continue; const r = bindXref(doc, n, { type, policy }); r.ltypeMap.forEach((v, q) => ltypeMap.set(q, v)); addChanges(per, doc, r.changes); for (const [d, ch] of r.linked) addChanges(per, d, ch); newLayers.push(...r.newLayers); res.push(...r.bound); }
      return { linked: linkedOf(per), newLayers, ltypeMap };
    }, { onSide: layerHooks(doc) });
  } catch (err) { msg(err.message, true); return; }
  msg(t('Bağlandı: {res} — artık sıradan blok', { res: res.join(', ') }));
}
function setType(name, overlay) {
  const doc = model();
  try { xtx(doc, (overlay ? t('XREF türü: {name} → Bindirme', { name }) : t('XREF türü: {name} → Ekli', { name })), () => { setXrefMeta(doc, name, { overlay }); }); } catch (err) { msg(err.message, true); }
}
/** Kayıtlı yolu değiştirir. Yeni yol başka dosyayı gösteriyorsa eski yer (found) unutulur: yoksa bulunamayan yeni yol yerine eski dosya sessizce yüklenirdi → aynı dosya mı */
function setPath(doc, name, path) {
  const x = doc.blocks.get(name)._xref, pathType = pathTypeOf(path), at = candidatePaths(path, xrefHostPath(doc, name, hostPath()))[0];
  const same = !!x.found && ((at && samePath(at, x.found)) || (pathType === 'none' && baseName(path).toUpperCase() === baseName(x.found).toUpperCase()));
  xtx(doc, t('XREF yolu: {name}', { name }), () => { setXrefMeta(doc, name, { path, pathType, file: baseName(path) || x.file, ...(same ? {} : { found: null }) }); });
  return same;
}
async function pathDialog(name) {
  const h = H(), { h: el } = h, doc = model();
  const x = isXrefBlock(doc.blocks.get(name)) ? doc.blocks.get(name)._xref : null;
  if (!x) return;
  const hp = xrefHostPath(doc, name, hostPath());
  const r = await h.openDlg((form, resolve, close) => {
    const pt = el('select', {}, ...['full', 'relative', 'none'].map((v) => el('option', { value: v, disabled: v !== 'none' && !x.found || (v === 'relative' && !hp) }, t(PATH_LABEL[v]))));
    pt.value = x.pathType || pathTypeOf(x.path);
    const txt = el('input', { value: x.path || '' });
    pt.onchange = () => { if (x.found) txt.value = makeStoredPath(x.found, hp, pt.value); };
    form.append(el('h2', {}, t('Dış referans yolu — {name}', { name })),
      el('div', { class: 'prop-grid' }, el('label', {}, t('Bulunduğu yol')), el('div', { class: 'ro' }, x.found || '—'), el('label', {}, t('Yol türü')), pt, el('label', {}, t('Kayıtlı yol')), txt),
      el('p', { class: 'muted' }, t('Kayıtlı yol DXF\'te BLOCK grup kodu 1 olarak yazılır. Göreli yol ana çizimin klasörüne göredir (çizim kaydedilmeden göreli yol kurulamaz). "Gözat…" yeni dosyayı seçip yeniden yükler.')),
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve({ browse: true }); close(); } }, t('Gözat…')),
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve({ path: txt.value.trim(), pathType: pathTypeOf(txt.value.trim()) === 'full' ? 'full' : pathTypeOf(txt.value.trim()) }); close(); } }, t('Tamam'))));
  });
  if (!r) return;
  if (r.browse) { await reloadXrefs([name], { browse: true }); return; }
  if (!r.path || r.path === x.path) return;
  try { if (!setPath(doc, name, r.path) && desk()) await reloadXrefs([name]); } catch (err) { msg(err.message, true); }
}
function selectRefs(name) {
  const h = H(), ed = h.editor, doc = model();
  const refs = referencesOf(doc, name);
  const ids = ed.doc === doc ? refs.model : refs.layouts.find((q) => q.L._doc === ed.doc)?.ids || [];
  if (!ids.length) { msg(refs.model.length && ed.doc !== doc ? t('Eklemeler Model sekmesinde seçilir') : t('Bu alanda "{name}" eklemesi yok', { name }), true); return; }
  ed.sel.clear(); for (const id of ids) ed.sel.add(id);
  ed.selectionChanged?.();
  let bb = null;
  for (const id of ids) { const b = ed.doc.items.get(id)?.bbox; if (b) bb = bb ? [Math.min(bb[0], b[0]), Math.min(bb[1], b[1]), Math.max(bb[2], b[2]), Math.max(bb[3], b[3])] : [...b]; }
  if (bb) h.renderer?.zoomBox?.(bb, 0.08);
  msg(tn('{n} ekleme seçildi{v}', ids.length, { v: refs.blocks.size ? t(' (+{size} blok içinde)', { size: refs.blocks.size }) : '' }));
}

// altlıklar (resim / taranmış PDF)
function underlayVisible(ids, visible) {
  const doc = model();
  doc.modifyIds(visible ? t('Altlık yeniden yükle') : t('Altlık boşalt'), ids, (e) => { e.isVisible = visible; });
  onRefresh();
}

// ---------------------------------------------------------------- palet

onImages(() => renderPanel());
registerTab({ key: 'xref', label: t('Dış ref.'), render: (el) => renderPalette(el) });
function showPalette() {
  const b = typeof document !== 'undefined' && document.querySelector('.tab[data-tab="x-xref"]');
  if (b) b.click(); else if (S.panelEl) renderPalette(S.panelEl);
}
function renderPanel() { if (S.panelEl && S.panelEl.isConnected && !S.panelEl.classList.contains('hidden')) renderPalette(S.panelEl); }
registerInit((host) => { if (model()?.on) onActiveDoc((k) => { if (k === 'load') { S.sel = null; setTimeout(renderPanel, 0); } }, host?.modelDoc ? host : { modelDoc: model() }); });

const fmtSize = (n) => (!n ? '—' : n > 1048576 ? `${numIn(t, n / 1048576, 1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fmtDate = (s) => { if (!s) return '—'; try { return new Date(s).toLocaleString(numLocale(), { dateStyle: 'short', timeStyle: 'short' }); } catch { return s; } };
const STATUS_COLOR = { loaded: 'var(--ok, #3fb950)', unloaded: 'var(--muted)', notfound: 'var(--danger, #f85149)', reload: 'var(--warn)', unresolved: 'var(--danger, #f85149)' };

/** Başka eklentilerin referans türleri (registerXrefSource); hatalı kaynak listeyi kırmaz */
function otherRows(doc) {
  return (registry.xrefSources || []).flatMap((s) => { try { return (s.rows(doc) || []).map((r) => ({ ...r, key: `${s.key}:${r.id}` })); } catch (err) { console.warn('XREF kaynağı', s.key, err); return []; } });
}
/** Satır: tık / Enter / Boşluk seçer, çift tık eklemeleri seçer, ok tuşlarıyla gezilir */
function rowAttrs(el, key, dbl = null) {
  const pick = () => { if (S.sel === key) return; S.sel = key; renderPalette(el); [...(el.querySelectorAll?.('tr[data-key]') || [])].find((r) => r.dataset.key === key)?.focus(); }; // çift tıkın ikinci tıkı satırı yenilemez
  return { 'data-key': key, tabindex: '0', 'aria-selected': String(S.sel === key), style: `cursor:pointer;${S.sel === key ? 'background:var(--sel)' : ''}`, onclick: pick, ondblclick: dbl,
    onkeydown: (e) => {
      if (e.key === 'Enter' && S.sel === key && dbl) { e.preventDefault(); dbl(); return; }
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); return; }
      const n = e.key === 'ArrowDown' ? e.currentTarget.nextElementSibling : e.key === 'ArrowUp' ? e.currentTarget.previousElementSibling : null;
      if (n?.dataset?.key) { e.preventDefault(); n.focus(); }
    } };
}
function renderPalette(el) {
  S.panelEl = el;
  const h = H();
  if (!h) return;
  const { h: E } = h, doc = model();
  const rows = listXrefs(doc), unders = listUnderlays(doc), others = otherRows(doc);
  const keep = el.querySelector?.('.xr-list')?.scrollTop || 0;
  const btn = (label, title, onclick, cls = 'btn small') => E('button', { class: cls, type: 'button', title, onclick }, label);
  const top = E('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' },
    btn(t('DWG/DXF ekle…'), t('Dış referans ekle (XATTACH / XA)'), () => attachFlow(), 'btn small primary'),
    btn(t('Resim / PDF…'), t('Resim ya da PDF altlığı ekle (IMAGE / PDFATTACH)'), () => h.editor.run('IMAGE')),
    btn(t('Tümünü yeniden yükle'), t('Tüm (üst düzey) dış referansları diskten yeniden oku'), () => reloadXrefs(rows.filter((r) => !r.nestedIn.length || r.count).map((r) => r.name))),
    btn(t('Durumu denetle'), t('Diskteki dosya değişti mi (masaüstü)'), () => checkStatus(doc)));
  if (rows.some((q) => q.status === XREF_STATUS.NOTFOUND || q.status === XREF_STATUS.UNRESOLVED)) top.append(btn(t('Eksik dosyaları klasörde ara…'), t('Seçilen klasör ve alt klasörleri taranır; klasör sonraki açılışlarda da kullanılır'), () => registry.xrefTools?.search()));
  if (rows.some((q) => q.layers || q.blocks)) top.append(btn('XBIND…', t('Seçilen bağımlı katman, blok, çizgi tipi ve yazı stillerini çizime ekle'), () => h.editor.run('XBIND')));
  const table = E('table', { class: 'count-table' });
  table.append(E('tr', {}, E('th', {}, t('Referans')), E('th', {}, t('Durum')), E('th', {}, t('Tür')), E('th', { style: 'text-align:right' }, t('Adet'))));
  for (const r of rows) {
    const tr = E('tr', { ...rowAttrs(el, r.name, () => selectRefs(r.name)), title: `${r.path || r.file || ''}${r.found ? t('\nBulunduğu: {found}', { found: r.found }) : ''}` },
      E('td', {}, `${'  '.repeat(r.depth)}${r.depth ? '↳ ' : ''}${r.name}`),
      E('td', { style: `color:${STATUS_COLOR[r.status] || ''}` }, t(r.statusLabel)),
      E('td', {}, r.overlay ? t('Bindirme') : t('Ekli')),
      E('td', { class: 'n' }, String(r.count)));
    table.append(tr);
  }
  for (const u of unders) {
    const key = 'img:' + u.ids[0];
    table.append(E('tr', rowAttrs(el, key),
      E('td', {}, `🖼 ${u.name}`), E('td', { style: `color:${u.status === 'unloaded' ? 'var(--muted)' : ''}` }, t(u.statusLabel, u.statusParams)), E('td', {}, u.type === 'PDF' ? 'PDF' : t('Resim')), E('td', { class: 'n' }, String(u.count))));
  }
  for (const o of others) {
    table.append(E('tr', { ...rowAttrs(el, o.key, o.select), title: o.title || o.name }, E('td', {}, o.name), E('td', { style: o.bad ? 'color:var(--danger)' : '' }, o.status || ''), E('td', {}, o.type || ''), E('td', { class: 'n' }, o.count == null ? '' : String(o.count))));
  }
  const imgs = imageList(doc); // Ü2.4: dosya başvurulu resimler (eksikler önde)
  for (const q of imgs) {
    const key = 'ref:' + q.id;
    table.append(E('tr', { ...rowAttrs(el, key, () => selectImages(q)), title: `${q.path}${q.found ? t('\nBulunduğu: {found}', { found: q.found }) : ''}` },
      E('td', {}, q.key || baseName(q.path)), E('td', { style: `color:${q.st === 'ok' && !q.cut ? '' : q.st === 'want' ? 'var(--muted)' : 'var(--danger)'}` }, q.st === 'ok' && q.cut ? t('Dosyanın sonu eksik') : t(IMAGE_STATUS[q.idle ? 'idle' : q.st])), E('td', {}, q.pdf ? 'PDF' : t('Resim')), E('td', { class: 'n' }, String(q.count))));
  }
  if (imgs.some((q) => q.st !== 'ok' && q.st !== 'want')) top.append(btn(t('Eksik resimleri klasörde ara…'), t('Seçilen klasör bundan sonra resim ararken de kullanılır'), () => searchFolder()));
  const parts = [E('h3', {}, t('Dış referanslar (XREF)')), top, E('div', { class: 'xr-list', style: 'max-height:45vh;overflow:auto' }, table)];
  if (!rows.length && !unders.length && !imgs.length && !others.length) parts.push(E('p', { class: 'muted' }, t('Çizimde dış referans ya da altlık yok. "DWG/DXF ekle…" (XATTACH) ile bağlayın.')));
  // ayrıntılar
  const r = rows.find((q) => q.name === S.sel);
  const u = unders.find((q) => 'img:' + q.ids[0] === S.sel), o = others.find((q) => q.key === S.sel);
  const im = imgs.find((q) => 'ref:' + q.id === S.sel);
  if (r) {
    const grid = E('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const add = (k, v) => grid.append(E('label', {}, k), E('div', { class: 'ro' }, v));
    add(t('Ad'), r.name); add(t('Durum'), t(r.statusLabel)); add(t('Tür'), r.overlay ? t('Bindirme (Overlay)') : t('Ekli (Attachment)'));
    add(t('Dosya'), r.file || '—'); add(t('Kayıtlı yol'), r.path || '—'); add(t('Yol türü'), PATH_LABEL[r.pathType] ? t(PATH_LABEL[r.pathType]) : r.pathType);
    add(t('Bulunduğu yol'), r.found || '—'); add(t('Boyut'), fmtSize(r.size)); add(t('Yüklenme'), fmtDate(r.loadedAt));
    add(t('Birim'), r.units != null ? (INSUNITS_NAME[r.units] ?? String(r.units)) : '—'); add(t('Bağımlı'), t('{layers} katman, {blocks} blok, {ltypes} çizgi tipi, {styles} yazı stili', { layers: r.layers, blocks: r.blocks, ltypes: r.ltypes, styles: r.styles }));
    if (r.nestedIn.length) add(t('İç içe'), r.nestedIn.join(', '));
    const note = doc.blocks.get(r.name)?._xref?.note;
    if (note) add(t('Not'), note);
    const nested = r.nestedIn.length > 0 && !r.count;
    const acts = E('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:6px' },
      btn(t('Yeniden yükle'), t('XRELOAD — dosyayı yeniden oku'), () => reloadXrefs([r.name])),
      btn(t('Boşalt'), t('XUNLOAD — içerik gizlenir, yol korunur'), () => unloadXrefs([r.name])),
      nested ? null : btn(t('Ayır'), t('XDETACH — referansı ve eklemelerini kaldır'), () => detachXrefs([r.name]), 'btn small danger'),
      nested ? null : btn(t('Bağla…'), t('BIND — çizime kalıcı kat (Bağla / Ekle)'), () => bindDialog([r.name])),
      nested ? null : btn(t('Ad…'), t('XRENAME — referansın adını değiştir (bağımlı katman ve bloklarla birlikte)'), () => h.editor.run('XRENAME')),
      btn(t('Aç'), t('XOPEN — referans dosyasını yeni sekmede aç'), () => registry.xrefTools?.open([r.name])),
      btn(t('Yol…'), t('Kayıtlı yol / yol türü / Gözat'), () => pathDialog(r.name)),
      btn(t('Gözat…'), t('Başka dosya seçip yeniden yükle'), () => reloadXrefs([r.name], { browse: true })),
      btn(r.overlay ? t('Ekli yap') : t('Bindirme yap'), t('Referans türünü değiştir'), () => setType(r.name, !r.overlay)),
      nested ? null : btn(t('Seç'), t('Eklemeleri seç ve yakınlaş'), () => selectRefs(r.name)),
      nested ? null : btn(t('Yeni ekleme'), t('Aynı referanstan bir ekleme daha'), () => attachExisting(r.name)));
    parts.push(E('h3', { style: 'margin-top:10px' }, t('Ayrıntılar')), grid, acts);
  } else if (im) {
    const grid = E('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const add = (k, v) => grid.append(E('label', {}, k), E('div', { class: 'ro' }, v));
    add(t('Ad'), im.key || '—'); add(t('Durum'), t(IMAGE_STATUS[im.idle ? 'idle' : im.st])); add(t('Kayıtlı yol'), im.path || '—'); add(t('Bulunduğu yol'), im.found || '—');
    if (im.pdf) {
      add(t('Sayfa'), im.pages ? `${im.page} / ${im.pages}` : String(im.page)); if (im.sized) add(t('Kâğıt (mm)'), `${(im.w * 25.4 / 72).toFixed(0)} × ${(im.h * 25.4 / 72).toFixed(0)}`);
      if (im.why === 'password') add(t('Not'), t('PDF parola korumalı')); else if (im.why === 'page') add(t('Not'), t('PDF bu sayfayı içermiyor'));
    } else add(t('Piksel'), `${im.w} × ${im.h}${im.fw && (im.fw !== im.w || im.fh !== im.h) ? t(' (dosyada {w} × {h})', { w: im.fw, h: im.fh }) : ''}`);
    if (im.size) add(t('Boyut'), fmtSize(im.size));
    if (im.xref) add(t('Not'), t('Bu resim bir dış referansın içinde; yolu o çizimde değiştirilir'));
    parts.push(E('h3', { style: 'margin-top:10px' }, t('Ayrıntılar')), grid, E('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:6px' },
      im.xref ? null : btn(t('Gözat…'), t('Resim dosyasını göster; kayıtlı yol buna göre değişir'), () => browseImage(im)),
      im.xref ? null : btn(t('Yol…'), t('Kayıtlı yol / yol türü / Gözat'), () => pathDialogImage(im)),
      btn(t('Yeniden yükle'), t('Dosyayı yeniden ara ve oku'), () => reloadImages([im.path])),
      btn(t('Seç'), t('Örnekleri seç'), () => selectImages(im)),
      im.xref ? null : btn(t('Ayır'), t('Resmin bütün örneklerini ve tanımını çizimden kaldır'), () => detachImage(im), 'btn small danger')));
  } else if (u) {
    const grid = E('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const add = (k, v) => grid.append(E('label', {}, k), E('div', { class: 'ro' }, v));
    add(t('Ad'), u.name); add(t('Tür'), u.type === 'PDF' ? t('Taranmış PDF (resim)') : t('Resim')); add(t('Durum'), t(u.statusLabel, u.statusParams));
    add(t('Piksel'), `${u.w} × ${u.h}`); add(t('Boyut'), fmtSize(u.size)); add(t('Saklama'), t('Çizime gömülü (.vcad); DXF\'e yazılmaz'));
    const acts = E('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:6px' },
      btn(t('Göster'), t('Yeniden yükle (görünür yap)'), () => underlayVisible(u.ids, true)),
      btn(t('Boşalt'), t('Gizle (yer ve ayarlar korunur)'), () => underlayVisible(u.ids, false)),
      btn(t('Ayır'), t('Altlığı çizimden sil'), async () => { if (await h.confirm(t('Altlığı ayır'), t('{name}: {count} örnek silinecek.', { name: u.name, count: u.count }), t('Ayır'))) { model().deleteIds(t('Altlık ayır'), u.ids); onRefresh(); } }, 'btn small danger'),
      btn(t('Seç'), t('Örnekleri seç'), () => { const ed = h.editor; ed.sel.clear(); u.ids.forEach((id) => ed.sel.add(id)); ed.selectionChanged?.(); }));
    parts.push(E('h3', { style: 'margin-top:10px' }, t('Ayrıntılar')), grid, acts);
  }
  else if (o) {
    const grid = E('div', { class: 'prop-grid', style: 'margin-top:8px' });
    for (const [k, v] of [[t('Ad'), o.name], [t('Tür'), o.type || '—'], [t('Durum'), o.status || '—'], ...(o.details || [])]) grid.append(E('label', {}, k), E('div', { class: 'ro' }, String(v ?? '—')));
    parts.push(E('h3', { style: 'margin-top:10px' }, t('Ayrıntılar')), grid, E('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:6px' }, ...(o.actions || []).map((a) => btn(a.label, a.title || a.label, a.run, a.danger ? 'btn small danger' : 'btn small'))));
  }
  parts.push(E('p', { class: 'muted', style: 'margin-top:8px' }, t('VISRETAIN={v} · XCLIPFRAME={v1} · Çift tık: eklemeleri seç. Komutlar: XATTACH, -XREF, XCLIP.', { v: getSysvar('VISRETAIN', 1), v1: getSysvar('XCLIPFRAME', 2) })));
  el.replaceChildren(...parts);
  if (keep) { const l = el.querySelector?.('.xr-list'); if (l) l.scrollTop = keep; }
}
registry.xrefPalette = () => renderPanel(); // registerXrefSource: liste değişince yenilenir

/** Aynı dış referanstan yeni ekleme (yükleme yok) */
function attachExisting(name) {
  const h = H(), ed = h.editor, doc = model();
  const b = doc.blocks.get(name);
  if (!isXrefBlock(b)) return;
  const prims = [], pass = newTessPass();
  try { for (const e of b.entities || []) tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 1, styles: doc.textStyles, pass }, prims); } catch { /* yok say */ }
  const k = unitFactor(insSource(b._xref.units ?? 0), dstUnits(spaceUnits(leadOf(doc)))); // XATTACH'ın önerdiği birim ölçeği
  const opts = { name, sx: k, sy: k, rot: 0 };
  S.pendingAttach = {
    opts, bb: primsBBox(prims), base: b.basePoint,
    commit: (p) => {
      const ins = { type: 'INSERT', ...ed.newEntityProps(), name, insertionPoint: { x: p[0], y: p[1], z: 0 }, xScale: k, yScale: k, zScale: k, rotation: 0, columnCount: 1, rowCount: 1 };
      leadOf(doc).addEntities(`XATTACH: ${name}`, [ins]);
      msg(t('"{name}" için yeni ekleme', { name }));
      renderPanel();
    },
  };
  ed.run('xrefplace');
}

// ---------------------------------------------------------------- komutlar

registerCommand(['XREF', 'XR', 'EXTERNALREFERENCES', 'ER', 'DISREF', 'DREF'], 'xrefpalette');
registerAction('xrefpalette', () => showPalette());
registerCommand(['DISBAGLA'], 'xattach');
registerCommand(['XRELOAD', 'XYENILE'], 'xrefreload');
registerCommand(['XUNLOAD', 'XBOSALT'], 'xrefunload');
registerCommand(['XDETACH', 'XAYIR'], 'xrefdetach');
registerCommand(['XKAT', 'XBAGLA'], 'xrefbind');
registerCommand(['-XREF', '-XR'], 'xrefcmd');
registerCommand(['XCLIP', 'XC', 'XKIRP'], 'xclip');

/** Ad listesi isteği: "*" tümü, virgülle birden çok, joker (* ?) */
async function askNames(ed, prompt) {
  const doc = model();
  const all = [...xrefBlocks(doc).keys()];
  if (!all.length) { msg(t('Çizimde dış referans yok'), true); return null; }
  let s;
  try { s = await ed.ask('string', t('{prompt} ({v}{v1}; * = tümü) <*>:', { prompt, v: all.slice(0, 6).join(', '), v1: all.length > 6 ? '…' : '' }), null, { spaces: true }); } catch { return null; }
  s = String(s || '').trim() || '*';
  const pats = s.split(',').map((q) => q.trim()).filter(Boolean).map((q) => new RegExp('^' + q.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i'));
  const out = all.filter((n) => pats.some((re) => re.test(n)));
  if (!out.length) { msg(t('Eşleşen dış referans yok: {s}', { s }), true); return null; }
  return out;
}
registerAction('xrefreload', async (ed) => { const n = await askNames(ed, t('Yeniden yüklenecek dış referans')); if (n) await reloadXrefs(n); });
registerAction('xrefunload', async (ed) => { const n = await askNames(ed, t('Boşaltılacak dış referans')); if (n) unloadXrefs(n); });
registerAction('xrefdetach', async (ed) => { const n = await askNames(ed, t('Ayrılacak dış referans')); if (n) await detachXrefs(n); });
registerAction('xrefbind', async (ed) => { const n = await askNames(ed, t('Bağlanacak dış referans')); if (n) await bindDialog(n); });
registerAction('xrefcmd', async (ed) => {
  let o;
  try { o = await ed.ask('string', t('-XREF Seçenek [?/Bağla(B)/Ayır(D)/Yol(P)/Boşalt(U)/Yeniden yükle(R)/Bindirme(O)/Ekle(A)] <Ekle>:')); } catch { return; }
  const k = String(o || '').trim().toUpperCase();
  if (!k || k === 'A' || k === 'ATTACH' || k === 'EKLE' || k === 'O' || k === 'OVERLAY' || k === 'BINDIRME') {
    await attachFlow(null, { overlay: k.startsWith('O') || k === 'BINDIRME' ? true : null });
    return;
  }
  if (k === '?') {
    const rows = listXrefs(model());
    msg(rows.length ? rows.map((r) => t('{name} [{status}, {type}, {count} ekleme] {path}', { name: r.name, status: t(r.statusLabel), type: r.overlay ? t('Bindirme') : t('Ekli'), count: r.count, path: r.path })).join(' · ') : t('Çizimde dış referans yok'));
    return;
  }
  if (k === 'B' || k === 'BIND' || k === 'BAGLA') { const n = await askNames(ed, t('Bağlanacak dış referans')); if (!n) return; let tt; try { tt = await ed.ask('string', t('Bağlama türü [Bağla(B)/Ekle(I)] <Bağla>:')); } catch { return; } bindXrefs(n, { type: /^(I|E|INSERT|EKLE)$/i.test(String(tt || '').trim()) ? 'insert' : 'bind' }); return; }
  if (k === 'D' || k === 'DETACH' || k === 'AYIR') { const n = await askNames(ed, t('Ayrılacak dış referans')); if (n) await detachXrefs(n); return; }
  if (k === 'U' || k === 'UNLOAD' || k === 'BOSALT') { const n = await askNames(ed, t('Boşaltılacak dış referans')); if (n) unloadXrefs(n); return; }
  if (k === 'R' || k === 'RELOAD' || k === 'YENIDEN') { const n = await askNames(ed, t('Yeniden yüklenecek dış referans')); if (n) await reloadXrefs(n); return; }
  if (k === 'P' || k === 'PATH' || k === 'YOL') {
    const n = await askNames(ed, t('Yolu değiştirilecek dış referans')); if (!n) return;
    for (const name of n) {
      const x = model().blocks.get(name)._xref;
      let p; try { p = await ed.ask('string', t('"{name}" eski yol: {path} — Yeni yol:', { name, path: x.path || '—' }), null, { spaces: true }); } catch { return; }
      p = String(p || '').trim(); if (!p) continue;
      setPath(model(), name, p);
    }
    await reloadXrefs(n);
    return;
  }
  msg(t('Geçersiz seçenek: {o}', { o }), true);
});

registerMenuItem({ label: t('Dış referanslar — XREF paleti'), kbd: 'XR', run: () => showPalette() });
registerMenuItem({ label: t('Dış referans kırp — XCLIP'), kbd: 'XC', run: () => getHost().editor.run('XCLIP') });

// ---------------------------------------------------------------- XCLIP

registerTool('xclip', (ed) => {
  const doc = ed.doc;
  let ids = [...ed.sel].filter((id) => doc.items.get(id)?.e?.type === 'INSERT');
  let stage = ids.length ? 'opt' : 'pick';
  let mode = null, invert = false, a = null;
  const poly = [];
  const OPT = t('XCLIP [AÇ(ON)/KAPAT(OFF)/Sil(D)/Polyline üret(P)/Yeni sınır(N)] <Yeni sınır>:');
  const NEWP = () => t('XCLIP {v}[Polyline seç(S)/Çokgen(P)/Dikdörtgen(R)/Ters kırp(I)] <Dikdörtgen>:', { v: invert ? t('(Ters: içi gizlenir) ') : '' });
  const has = () => ids.some((id) => doc.items.get(id)?.e?._xclip);
  const apply1 = (label, fn) => { doc.modifyIds(label, ids, fn); ed.r.request(); };
  const tt = {
    picking: () => stage === 'pick' || (stage === 'new' && mode === 'sel'),
    prompt: stage === 'pick' ? t('XCLIP — Kırpılacak blok / dış referans eklemesine tıklayın (birden çok seçim için önce seçip XCLIP yazın):') : OPT,
    pts: [],
    base: () => (mode === 'rect' && a ? a : mode === 'poly' && poly.length ? poly[poly.length - 1] : null),
    onPoint(p) {
      if (stage === 'pick') {
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it?.e?.type === 'INSERT');
        if (id == null) { ed.app.message(t('Blok eklemesi bulunamadı'), true); return; }
        ids = [id]; ed.sel.clear(); ed.sel.add(id); ed.selectionChanged?.();
        stage = 'opt'; ed.setPrompt(OPT); return;
      }
      if (stage === 'new' && mode === 'rect') {
        if (!a) { a = p; ed.setPrompt(t('XCLIP — Karşı köşe:')); return; }
        finishClip(rectPts(a, p)); return;
      }
      if (stage === 'new' && mode === 'poly') { poly.push(p); ed.setPrompt(tn('XCLIP — Sonraki nokta ({n} nokta; Enter: bitir, U: geri):', poly.length)); return; }
      if (stage === 'new' && mode === 'sel') {
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it?.e?.type !== 'INSERT' && !!closedRing(it));
        const ring = id != null && closedRing(doc.items.get(id));
        if (!ring) { ed.app.message(t('Polyline ya da daire bulunamadı'), true); return; }
        finishClip(ring); return;
      }
      if (stage === 'opt' || stage === 'newq') return;
    },
    onValue(s) {
      const k = s.trim().toUpperCase();
      if (stage === 'opt') {
        if (k === 'ON' || k === 'AÇ' || k === 'AC') { apply1(t('XCLIP açık'), (e) => { if (e._xclip) e._xclip = { ...e._xclip, on: true }; }); ed.finishTool(t('Kırpma açık')); return true; }
        if (k === 'OFF' || k === 'KAPAT') { apply1(t('XCLIP kapalı'), (e) => { if (e._xclip) e._xclip = { ...e._xclip, on: false }; }); ed.finishTool(t('Kırpma kapalı (sınır saklanır)')); return true; }
        if (k === 'D' || k === 'DELETE' || k === 'SIL' || k === 'SİL') { if (!has()) { ed.finishTool(t('Kırpma sınırı yok')); return true; } apply1(t('XCLIP sil'), (e) => { delete e._xclip; }); ed.finishTool(t('Kırpma sınırı silindi')); return true; }
        if (k === 'P' || k === 'PL' || k === 'POLYLINE' || k === 'U' || k === 'URET' || k === 'ÜRET') { genPolyline(); return true; }
        if (k === 'C' || k === 'CLIPDEPTH') { ed.app.message(t('Clipdepth (ön/arka kırpma) 2B çizimde uygulanmaz'), true); return true; }
        if (k === 'N' || k === 'NEW' || k === 'YENI' || k === 'YENİ') { startNew(); return true; }
        return false;
      }
      if (stage === 'newq') {
        if (k === 'H' || k === 'N' || k === 'NO' || k === 'HAYIR') { ed.finishTool(t('XCLIP iptal edildi')); return true; }
        if (k === 'E' || k === 'Y' || k === 'YES' || k === 'EVET') { stage = 'new'; ed.setPrompt(NEWP()); return true; }
        return false;
      }
      if (stage === 'new' && !mode) {
        if (k === 'R' || k === 'RECTANGULAR' || k === 'D' || k === 'DIKDORTGEN' || k === 'DİKDÖRTGEN') { mode = 'rect'; ed.setPrompt(t('XCLIP — İlk köşe:')); return true; }
        if (k === 'P' || k === 'POLYGONAL' || k === 'COKGEN' || k === 'ÇOKGEN') { mode = 'poly'; ed.setPrompt(t('XCLIP — İlk nokta:')); return true; }
        if (k === 'S' || k === 'SELECT' || k === 'SEC' || k === 'SEÇ') { mode = 'sel'; ed.setPrompt(t('XCLIP — Polyline ya da daireyi seçin:')); return true; }
        if (k === 'I' || k === 'INVERT' || k === 'TERS') { invert = !invert; ed.app.message(invert ? t('Ters mod: sınırın içindeki nesneler gizlenir') : t('Normal mod: sınırın dışındakiler gizlenir')); ed.setPrompt(NEWP()); return true; }
        return false;
      }
      if (stage === 'new' && mode === 'poly' && (k === 'U' || k === 'GERI' || k === 'GERİ')) { poly.pop(); ed.setPrompt(tn('XCLIP — Sonraki nokta ({n} nokta):', poly.length)); return true; }
      return false;
    },
    undoStep() { return mode === 'poly' && poly.length ? this.onValue('U') : false; },
    finish() {
      if (stage === 'opt') { startNew(); return; }
      if (stage === 'newq') { stage = 'new'; ed.setPrompt(NEWP()); return; }
      if (stage === 'new' && !mode) { mode = 'rect'; ed.setPrompt(t('XCLIP — İlk köşe:')); return; }
      if (stage === 'new' && mode === 'poly') { if (poly.length < 3) { ed.app.message(t('Çokgen sınır en az 3 nokta ister'), true); return; } finishClip(poly.flat()); return; }
      ed.finishTool();
    },
    preview(ctx, r, c) {
      if (!c) return;
      let pts = null;
      if (mode === 'rect' && a) { const q = rectPts(a, c); pts = []; for (let i = 0; i < q.length; i += 2) pts.push([q[i], q[i + 1]]); }
      else if (mode === 'poly' && poly.length) pts = [...poly, c];
      if (!pts) return;
      ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = invert ? '#ff7b72' : '#00c8ff'; ctx.beginPath();
      pts.map(([x, y]) => r.toScreen(x, y)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath(); ctx.stroke(); ctx.restore();
    },
  };
  function startNew() {
    if (has()) { stage = 'newq'; ed.setPrompt(t('XCLIP — Eski sınır silinsin mi? [Evet(E)/Hayır(H)] <Evet>:')); return; }
    stage = 'new'; ed.setPrompt(NEWP());
  }
  function finishClip(world) {
    let n = 0, err = null;
    const changes = [];
    for (const id of ids) {
      const it = doc.items.get(id);
      if (!it) continue;
      try { const c = makeClip(it.e, doc.blocks.get(it.e.name), world, { invert }); changes.push([id, c]); n++; } catch (e) { err = e; }
    }
    if (!n) { ed.app.message(err?.message || t('Kırpma sınırı uygulanamadı'), true); return; }
    const cs = changes.map(([id, c]) => { const e = doc.items.get(id).e; const after = structuredClone(e); after._xclip = c; return { id, before: structuredClone(e), after }; });
    doc.commit('XCLIP', cs);
    const cp = { n, v1: err ? t(' ({n} atlandı: {message})', { n: ids.length - n, message: err.message }) : '', v2: '' };
    ed.finishTool(invert ? tn('{n} eklemeye ters kırpma sınırı uygulandı{v1}{v2}', n, cp) : tn('{n} eklemeye kırpma sınırı uygulandı{v1}{v2}', n, cp));
  }
  function genPolyline() {
    const ents = [];
    for (const id of ids) {
      const e = doc.items.get(id)?.e;
      const w = e && worldClipPolygon({ ...e, _xclip: e._xclip && { ...e._xclip, on: true } }, doc.blocks.get(e.name));
      if (!w) continue;
      const verts = []; for (let i = 0; i < w.length; i += 2) verts.push({ x: w[i], y: w[i + 1], bulge: 0 });
      ents.push({ type: 'LWPOLYLINE', ...ed.newEntityProps(), flag: 1, vertices: verts, constantWidth: 0 });
    }
    if (!ents.length) { ed.finishTool(t('Kırpma sınırı yok')); return; }
    doc.addEntities(t('XCLIP sınır polyline'), ents);
    ed.finishTool(tn('{n} sınır polyline\'ı üretildi', ents.length));
  }
  return tt;
});

/** Kapalı nesnenin halkası (çizim ilkellerinden); açık polyline'ın uçları birleştirilir (AutoCAD) */
function closedRing(it) {
  for (const p of it?.prims || []) {
    if (p.t === 'pl' && p.pts.length >= 6) {
      const n = p.pts.length;
      if (p.closed || /POLYLINE/.test(it.e?.type) || (Math.abs(p.pts[0] - p.pts[n - 2]) < 1e-9 && Math.abs(p.pts[1] - p.pts[n - 1]) < 1e-9)) return p.pts.slice();
    }
  }
  return null;
}

// ---------------------------------------------------------------- kayıt yolu değişince göreli yollar

registerSavePathHook((path) => {
  const doc = model(), run = () => relocate(doc, path);
  if (!doc || !path) return false;
  return registry.sideState ? registry.sideState.quietly(doc, run) : run(); // geri al dosyanın yeni yerine göre yazılan yolu eskiye döndürmez
});
function relocate(doc, path) {
  let changed = false;
  for (const [name, b] of xrefBlocks(doc)) {
    const x = b._xref;
    if (x.pathType !== 'relative' || isNestedOnly(doc, name)) continue; // iç içe yol üst dosyaya göredir
    // boşaltılmış açılan referans hiç aranmamıştır: yeri önceki kayıt klasörüne göre bilinir (app.filePath kancadan sonra yenilenir)
    const from = H()?.app?.filePath, at = x.found || (x.status === XREF_STATUS.UNLOADED && isAbsPath(from) ? joinPath(dirName(from), x.path) : null);
    if (!at) continue;
    const np = makeStoredPath(at, path, 'relative');
    if (np && np !== x.path) { doc.blocks.set(name, { ...b, _xref: { ...x, path: np, pathType: pathTypeOf(np) === 'full' ? 'full' : 'relative' } }); changed = true; }
  }
  return changed;
}

// LISP / test erişimi
export const _xrefInternals = { prepare, applyPrepared, attachFlow, attachExisting, reloadXrefs, unloadXrefs, detachXrefs, bindXrefs, renderPalette, checkStatus, resolveAll, readCandidates, cacheGet, cachePut, S };
/** src/ext/xrefdlg.js için ortak yardımcılar */
export const xrefUi = { S, H, model, desk, hostPath, msg, xtx, layerHooks, askNames, readCandidates, cachePut, cacheGet, resolveAll, reloadXrefs, checkStatus, onRefresh };
