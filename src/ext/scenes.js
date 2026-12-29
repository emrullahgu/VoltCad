// Işık sahneleri ve kontrol grupları (SAHNE), sonuç bayatlama, DALI denetimi. Saf mantık: src/light/scenes.js
// Belge: docs/features/scenes.md
//   SAHNE, SAHNELER, ISIKSAHNE, IŞIKSAHNE, LIGHTSCENE, LIGHTSCENES   seçili armatürler (+ kapalı polyline alan) için sahne
//                                                                  çalışması kurar; seçim yoksa "Sahneler" sekmesini açar
//   SAHNEGRUP, KONTROLGRUBU, LIGHTGROUP                              seçili armatürlere kontrol grubu / DALI hattı / kısa adres
//   SAHNEHESAP, SAHNEYENILE, SCENERECALC                             bayat çalışmaları toplu yeniden hesaplar
//   DALIDENETIM, DALİDENETİM, DALICHECK                              DALI adres / grup / akım / gerilim düşümü denetimi
// Kalıcılık: çalışmalar + DALI hatları → .vcad docExt.scenes (registerNativeHook); armatür grubu / DALI verisi (e._lgrp)
// nesneyle (.vcad) ve DXF 2004 VOLTCAD XDATA'sında ("_lgrp"). Bayatlama: registerCommitHook + UID / parmak izi.
import { flatToWorld } from '../geometry.js';
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerInit, registerCommitHook, registerNativeHook,
  registerXdataField, registerReportSection, opUidSummary, getHost, extData, onActiveDoc,
} from '../ext-api.js';
import {
  DALI_LIMITS, GROUP_SRC_TR, sanitizeLgrp, controlGroupOf, collectGroups, computeGroupFields, sceneResult, sceneArcTable, levelOf,
  fieldWithValues, fieldPoints, newScene, defaultScenes, reconcileScenes, lumFingerprint, hashStr, typesFingerprint, checkStale, staleText, touches,
  emptyState, normalizeState, serializeState, normalizeLine, daliFindings, daliSummary, shortId, clampLevel, fractionToArc, LIMITS,
} from '../light/scenes.js';
import { prepareScene, resolveInstances, measureSpec, MEASURE_LABELS } from '../light/illum.js';
import { typesFromLibrary } from '../light/phfile.js';
import { axisWarning } from '../light/axischeck.js';
import { gridField, ringArea, insideRing, luminairesFromInserts, photometryEntities, isolines, niceLevels, fmtLux } from '../photometry.js';
import { registerPack } from '../rules.js';
import { buildNetGraph } from '../netgraph.js';
import { symbolInfo, getAttr } from '../electrical.js';
import { bulgePts } from '../geometry.js';
import { linePath } from '../editor.js';
import { ARRAY_BLOCK_RE } from '../arrays.js';
import { ensureUid, validUid } from '../uid.js';
import { isLegend } from '../diagsym.js';
import { replacedNote, resultKey, writeResults } from '../written.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { t, tn, tOut, N_, numLocale, parseNum, getOutLang, fmtNumOut } from '../i18n.js';
import { girilen, sayi } from '../karar.js';
import { isEmergencyOnly, dropEmergency } from '../light/emergonly.js';
import { autoNameOut, pctOut, dateTimeUi } from '../i18nout.js';

const KEY = 'scenes';
const TAB = 'sahne';
const LAYER = 'E-AYD-SAHNE';
const MEASURES = ['Eh', 'Ev', 'Ez', 'Esz', 'Ehs'];
/** Hesap değerlerinin başlangıcı FOTOMETRİ parametreleridir (proje kabulü; standart değeri değildir) */
const PARAM_DEFAULTS = { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 0.5, c0: 0, measure: 'Eh', az: 0, useElev: true, defType: '', textH: 0.1 };
const ASSUME = N_('Grup sonuçları yalnız doğrudan bileşenle (FOTOMETRİ çekirdeği) hesaplanır; sahne aydınlık düzeyi grup sonuçlarının karartma düzeyiyle doğrusal toplamıdır: E = Σ k_g · E_g. Karartma düzeyi ışık akısı oranıdır (sürücü verimi / renk sıcaklığı kayması yok sayılır). UGR doğrusal değildir ve burada hesaplanmaz. Izgara dünya X/Y eksenlerine hizalıdır. Varsayılan kontrol grubu armatürün elektrik devresidir.');

// ---------------- durum (belge kapsamlı) ----------------
const states = new WeakMap();
/** Belgenin sahne durumu: {studies, dali: {lines, groupLine, reservePct}, active} */
export function stateOf(doc) {
  if (!doc || typeof doc !== 'object') return emptyState();
  let s = states.get(doc);
  if (!s) { s = { ...emptyState(), fresh: false }; states.set(doc, s); }
  return s;
}
registerNativeHook({
  key: KEY,
  save: (doc) => serializeState(states.get(doc)),
  load: (doc, data) => { const s = normalizeState(data); s.fresh = true; states.set(doc, s); },
});
const H_ = () => getHost();
const mdoc = (H = H_()) => H?.modelDoc || H?.doc || null;
const touchDoc = (doc) => { if (doc) doc.dirty = true; };

registerInit((H) => {
  const m = H?.modelDoc;
  if (!m || typeof m.on !== 'function') return;
  onActiveDoc((k, info, m) => {
    if (k !== 'load') return;
    if (info?.switch) { refreshUi(); return; }
    const s = states.get(m);
    // .vcad yerel kancası bu yüklemede durumu kurmadıysa (DXF / DWG) önceki çizimin çalışmaları temizlenir
    if (!s?.fresh) states.set(m, { ...emptyState(), fresh: false });
    else s.fresh = false;
    try { recheckAll(m); } catch (err) { console.warn('Sahne bayatlık denetimi', err); }
    refreshUi();
  }, H);
});

// ---------------- armatür tanıma (FOTOMETRİ ile aynı kurallar) ----------------
const isLumSymbol = (name) => symbolInfo(name)?.cat === 'aydinlatma';
function hasLumSymbol(blocks, name, depth = 0, seen = new Set()) {
  if (depth > 8 || seen.has(name)) return false;
  seen.add(name);
  return !!blocks?.get(name)?.entities?.some((e) => e?.type === 'INSERT' && e.name && (isLumSymbol(e.name) || hasLumSymbol(blocks, e.name, depth + 1, seen)));
}
/** 'leaf' armatür, 'container' içi açılacak blok / dizi, null armatür değil */
export function lumKind(e, blocks) {
  if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*')) return null;
  const cat = symbolInfo(e.name)?.cat;
  if (cat) return cat === 'aydinlatma' ? 'leaf' : null;
  if (ARRAY_BLOCK_RE.test(e.name)) return 'container';
  if (/^VC_/i.test(e.name)) return null;
  if (isLegend(e, blocks)) return null;
  return hasLumSymbol(blocks, e.name) ? 'container' : 'leaf';
}
const leavesOf = (e, blocks, c0 = 0) => luminairesFromInserts([e], c0, { blocks, classify: (x) => lumKind(x, blocks) });
/** Parmak izi; kapsayıcıda (dizi, içinde armatür bulunan blok) blok içindeki armatürlerin parmak izleri de eklenir */
function fpOf(e, blocks) {
  const own = lumFingerprint(e);
  if (lumKind(e, blocks) !== 'container') return own;
  const seen = new Set(), out = [];
  const walk = (name) => {
    if (seen.has(name)) return;
    seen.add(name);
    const b = blocks.get(name);
    out.push(`${name}@${+b?.basePoint?.x || 0},${+b?.basePoint?.y || 0}`);
    for (const x of b?.entities || []) {
      const k = lumKind(x, blocks);
      if (k) out.push(lumFingerprint(x));
      if (k === 'container') walk(x.name);
    }
  };
  walk(e.name);
  return `${own}|${hashStr(out.join(';'))}`;
}
/** Model çizimindeki üst düzey armatür eklemeleri: [{id, e, uid}] */
function topLums(doc) {
  const out = [];
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e;
    if (e && lumKind(e, doc.blocks)) out.push({ id, e, uid: validUid(e.uid) ? e.uid : null });
  }
  return out;
}
/** Zincirdeki en yakın (yapraktan üste) grup / DALI değerleri */
function chainLgrp(path) {
  const r = {};
  for (let i = (path?.length || 0) - 1; i >= 0; i--) {
    const o = sanitizeLgrp(path[i]?._lgrp);
    if (o) for (const [k, v] of Object.entries(o)) if (!(k in r)) r[k] = v;
  }
  return r;
}
/** Üst düzey armatür UID'si → {pano, devre}: bağlantı grafiğinden (güzergâhtan çıkarılan devreler dahil), yoksa öznitelik */
function circuitResolver(doc, G = undefined) {
  let graph = G;
  if (graph === undefined) { try { graph = buildNetGraph(doc, H_()?.project?.() || null); } catch { graph = null; } }
  const byUid = new Map();
  for (const n of graph?.nodes?.values?.() || []) if (n.kind === 'load' && n.uid && n.pano && n.devre) byUid.set(n.uid, { pano: n.pano, devre: n.devre });
  return (top) => byUid.get(top?.uid) || { pano: getAttr(top?.e || {}, 'PANO') || '', devre: getAttr(top?.e || {}, 'DEVRE') || '' };
}
/** Armatür (yaprak) → kontrol grubu */
function groupOfLeaf(leaf, top, circ) {
  const lg = chainLgrp(leaf.path);
  const c = circ(top);
  return { group: controlGroupOf({ group: lg.g, pano: c.pano, devre: c.devre }), lg };
}
/** Alan içinde (en az bir yaprağı) bulunan üst düzey armatürlerin UID'leri */
function insideUids(doc, ring, tops = topLums(doc), give = false) { // give: kimliği olmayan armatüre kimlik verilir (yoksa seçilmeyen armatür sonradan "yeni" sanılır, alana eklenen de sessizce sayılmaz)
  const out = [];
  for (const tt of tops) {
    if ((!tt.uid && !give) || isEmergencyOnly(tt.e)) continue;
    if (leavesOf(tt.e, doc.blocks).some((l) => insideRing(l.x, l.y, ring))) out.push(tt.uid ||= ensureUid(tt.e));
  }
  return out;
}

// ---------------- FOTOMETRİ tip kütüphanesi ----------------
function phStore() {
  const S = extData('photometry', { params: {}, runs: [], calc: {} });
  S.files = S.files || {}; S.types = S.types || []; S.blockMap = S.blockMap || {}; S.params = S.params || {};
  return S;
}

// ---------------- çalışma: kurma, hesap, bayatlık ----------------
/** Seçimden yeni çalışma (hesaplanmış; hesap hatası study.issues'a yazılır) */
export function createStudy(doc, ids, ring, { name = '' } = {}) {
  const H = H_();
  const st = stateOf(doc);
  if (st.studies.length >= LIMITS.studies) throw new Error(t('En çok {studies} sahne çalışması', { studies: LIMITS.studies }));
  const tops = dropEmergency(ids, doc).ids.map((id) => ({ id, e: doc.items.get(id)?.e })).filter((tt) => tt.e && lumKind(tt.e, doc.blocks));
  if (!tops.length) throw new Error(t('Seçimde armatür yok'));
  if (!Array.isArray(ring) || ring.length < 6) throw new Error(t('Hesap alanı yok'));
  for (const tt of tops) tt.uid = ensureUid(tt.e);
  const P = { ...PARAM_DEFAULTS };
  const pp = phStore().params;
  for (const k of Object.keys(PARAM_DEFAULTS)) if (pp[k] !== undefined && pp[k] !== '') P[k] = pp[k];
  const sel = new Set(tops.map((tt) => tt.uid));
  const study = {
    id: shortId('st'), name: String(name || '').trim() || tOut('Çalışma {n}', { n: st.studies.length + 1 }), ring: ring.slice(), params: P,
    toM: (H?.unitMm?.() || 1) / 1000,
    lums: tops.map((tt) => ({ uid: tt.uid, fp: fpOf(tt.e, doc.blocks), n: leavesOf(tt.e, doc.blocks).length })),
    excluded: insideUids(doc, ring, undefined, true).filter((u) => !sel.has(u)),
    typesFp: null, groups: [], scenes: defaultScenes(), activeScene: null, computedAt: null, issues: [], stale: null, field: null, perGroup: null, paramsDirty: false,
  };
  study.activeScene = study.scenes[0].id;
  st.studies.push(study);
  st.active = study.id;
  try { computeStudy(doc, study); } catch (err) { study.issues = [err.message]; study.stale = checkStale(study, staleCtx(doc, study)); }
  touchDoc(doc);
  return study;
}

/**
 * Çalışmayı yeniden hesaplar: alandaki güncel armatürler (silinenler çıkarılır, alana yeni girenler eklenir — başta
 * dışarıda bırakılanlar hariç), grup başına %100 sonuç alanları, parmak izleri ve tip özeti güncellenir.
 */
export function computeStudy(doc, study) {
  const H = H_();
  const S = phStore();
  const { types, errors } = typesFromLibrary(S);
  if (!types.length) throw new Error(errors[0] || t('Armatür tipi yok — önce FOTOMETRİ ile fotometri dosyası (.ldt / .ies) yükleyin'));
  const toM = (H?.unitMm?.() || study.toM * 1000 || 1) / 1000;
  if (!(toM > 0)) throw new Error(t('Çizim birimi tanımsız'));
  const P = { ...PARAM_DEFAULTS, ...study.params };
  const wp = sayi(P.wp), MF = +P.MF, sp = +P.spacing; // boş alan 0 m (döşeme) sayılmaz
  if (wp == null) throw new Error(t('Çalışma düzlemi yüksekliği geçersiz'));
  if (!(MF > 0 && MF <= 1)) throw new Error(t('Bakım faktörü 0 < MF ≤ 1 olmalı'));
  if (!(sp > 0)) throw new Error(t('Izgara aralığı > 0 olmalı'));
  if (!MEASURES.includes(P.measure)) P.measure = 'Eh';
  const tops = topLums(doc);
  const inside = insideUids(doc, study.ring, tops, true);
  const byUid = new Map(tops.filter((tt) => tt.uid).map((tt) => [tt.uid, tt]));
  // armatür kümesi: hâlâ var olanlar + alana yeni girenler (dışarıda bırakılanlar hariç)
  const excl = new Set(study.excluded || []);
  const keep = study.lums.map((l) => byUid.get(l.uid)).filter(Boolean);
  const have = new Set(keep.map((tt) => tt.uid));
  for (const u of inside) if (!have.has(u) && !excl.has(u)) { keep.push(byUid.get(u)); have.add(u); }
  if (!keep.length) throw new Error(t('Çalışmanın armatürleri çizimde yok'));
  study.excluded = (study.excluded || []).filter((u) => byUid.has(u));
  const circ = circuitResolver(doc);
  const parts = new Map(); // gid → {group, lums: []}
  const issues = [], leaves = [], insts = [];
  const leafGroups = [];
  for (const tt of keep) {
    for (const leaf of leavesOf(tt.e, doc.blocks, +P.c0 || 0)) {
      const { group } = groupOfLeaf(leaf, tt, circ);
      const p = parts.get(group.id) || { group, lums: [] };
      p.lums.push(leaf); parts.set(group.id, p);
      leafGroups.push({ group, n: 1 });
    }
  }
  const field = gridField(study.ring, sp / toM, { maxNodes: 100000 });
  const groupScenes = [];
  let nInst = 0;
  for (const [gid, p] of parts) {
    const R = resolveInstances(p.lums, { types, blockMap: S.blockMap, defaultType: P.defType, Hm: sayi(P.Hm) ?? NaN, toM, useElev: !!P.useElev });
    issues.push(...R.issues);
    leaves.push(...p.lums); insts.push(...R.instances);
    nInst += R.instances.length;
    groupScenes.push({ id: gid, scene: R.instances.length ? prepareScene(R.instances, types, { MF }) : [] });
  }
  if (!nInst) throw new Error(issues[0] || t('Armatür tipleri çözülemedi'));
  const axis = axisWarning(leaves, insts, doc.blocks, +P.c0 || 0);
  if (axis) issues.unshift(axis);
  const m = measureSpec(P.measure, { az: +P.az || 0 });
  study.perGroup = computeGroupFields(field, groupScenes, { toM, z: wp, measure: m });
  study.field = { nx: field.nx, ny: field.ny, sx: field.sx, sy: field.sy, ox: field.ox, oy: field.oy, mask: field.mask };
  study.groups = collectGroups(leafGroups);
  reconcileScenes(study.scenes, study.groups);
  if (!study.scenes.length) study.scenes = defaultScenes();
  if (!study.scenes.some((s) => s.id === study.activeScene)) study.activeScene = study.scenes[0].id;
  study.lums = keep.map((tt) => ({ uid: tt.uid, fp: fpOf(tt.e, doc.blocks), n: leavesOf(tt.e, doc.blocks).length }));
  study.params = P;
  study.toM = toM;
  study.typesFp = typesFingerprint(S);
  study.paramsDirty = false;
  study.issues = [...new Set(issues)].slice(0, 20);
  study.computedAt = new Date().toISOString();
  study.nInst = nInst;
  study.stale = checkStale(study, staleCtx(doc, study, tops));
  touchDoc(doc);
  return study;
}

function staleCtx(doc, study, tops = topLums(doc)) {
  const byUid = new Map(tops.filter((tt) => tt.uid).map((tt) => [tt.uid, tt.e]));
  return { lookup: (u) => byUid.get(u) || null, fingerprint: (e) => fpOf(e, doc.blocks), inside: insideUids(doc, study.ring, tops), typesFp: typesFingerprint(phStore()) };
}

/** Tüm çalışmaların bayatlığını yeniden denetler; yeni bayatlayanları döndürür */
export function recheckAll(doc = mdoc()) {
  const st = states.get(doc);
  if (!st?.studies?.length) { updateBadge(); return []; }
  const tops = topLums(doc);
  const newly = [];
  for (const s of st.studies) {
    const was = !!s.stale?.stale;
    s.stale = checkStale(s, staleCtx(doc, s, tops));
    if (s.stale.stale && !was) newly.push(s);
  }
  updateBadge();
  return newly;
}
/** Bayat (ya da önbelleği olmayan) çalışmaları toplu yeniden hesaplar → {ok, failed: [{study, error}]} */
export function recalcStale(doc = mdoc(), { all = false } = {}) {
  const st = stateOf(doc);
  recheckAll(doc);
  const ok = [], failed = [];
  for (const s of st.studies) {
    if (!all && !s.stale?.stale) continue;
    try { computeStudy(doc, s); ok.push(s); } catch (err) { s.issues = [err.message]; failed.push({ study: s, error: err.message }); }
  }
  updateBadge();
  return { ok, failed };
}
export const staleCount = (doc = mdoc()) => (states.get(doc)?.studies || []).filter((s) => s.stale?.stale).length;

// ---- değişiklik kancası: UID / parmak izi ile bayatlama ----
let recheckTimer = 0;
function scheduleRecheck(doc, ms = 150) {
  clearTimeout(recheckTimer);
  recheckTimer = setTimeout(() => {
    recheckTimer = 0;
    try {
      const newly = recheckAll(doc);
      if (newly.length) H_()?.app?.message?.(t('Işık sahnesi sonucu bayatladı: {v} — SAHNEHESAP ile yeniden hesaplayın', { v: newly.map((s) => `"${s.name}" (${staleText(s.stale)})`).join(', ') }), true);
      refreshUi();
    } catch (err) { console.warn('Sahne bayatlık denetimi', err); }
  }, ms);
  recheckTimer?.unref?.();
}
registerCommitHook(({ doc, kind, op }) => {
  const H = H_();
  if (!H || doc !== mdoc(H)) return;
  const st = states.get(doc);
  if (!st?.studies?.length) return;
  const sum = opUidSummary(op, kind);
  // blok tanımı değişikliği (blok düzenleyici, dizi düzenle) nesne listesinde görünmez, işlem kancasıyla gelir
  if (!op?.hooks && !st.studies.some((s) => touches(s, sum))) return;
  scheduleRecheck(doc);
});

// ---------------- armatür grup / DALI verisi: DXF XDATA ----------------
registerXdataField({
  key: '_lgrp', label: t('Kontrol grubu / DALI'),
  get: (e) => (e?.type === 'INSERT' && sanitizeLgrp(e._lgrp) ? JSON.stringify(sanitizeLgrp(e._lgrp)) : undefined),
  set: (e, v) => { try { const o = sanitizeLgrp(JSON.parse(v)); if (o) e._lgrp = o; } catch { /* yok say */ } },
});

// ---------------- DALI ----------------
/** Çizimdeki tüm armatürler (yaprak) için DALI üyeleri */
export function daliMembers(doc, G = undefined) {
  const st = stateOf(doc);
  const circ = circuitResolver(doc, G);
  const out = [];
  for (const tt of topLums(doc)) {
    for (const leaf of leavesOf(tt.e, doc.blocks)) {
      const { group, lg } = groupOfLeaf(leaf, tt, circ);
      out.push({ uid: tt.uid, gid: group.id, gname: group.name, line: lg.l || st.dali.groupLine[group.id] || null, addr: lg.a ?? null, gears: lg.n ?? 1, label: leaf.name });
    }
  }
  return out;
}
/** Belgenin DALI bulguları (kural motoru ham bulguları) */
export function daliCheck(doc = mdoc(), G = undefined) {
  const st = stateOf(doc);
  if (!st.dali.lines.length) return [];
  const scenes = st.studies.map((s) => ({ id: s.id, study: s.name, n: s.scenes.length }));
  return daliFindings(st.dali.lines, daliMembers(doc, G), { reservePct: st.dali.reservePct, scenes });
}
try {
  registerPack({
    id: 'dali', name: t('DALI aydınlatma kontrolü'), version: '1', source: 'dali',
    desc: t('DALI hatlarında kısa adres (64), grup (16), sahne (16), bus akımı ve bus kablosu gerilim düşümü denetimi (SAHNE sekmesindeki hat tanımlarıyla)'),
    rules: [{
      code: 'DALI', scope: 'project', severity: 'warning', title: t('DALI hat denetimi'),
      check: (tt, ctx) => (ctx?.doc ? daliCheck(ctx.doc, typeof ctx.net === 'function' ? ctx.net() : undefined) : []),
    }],
  });
} catch (err) { console.warn('DALI kural paketi', err); }

// ---------------- komutlar ----------------
registerCommand(['SAHNE', 'SAHNELER', 'ISIKSAHNE', 'IŞIKSAHNE', 'ISIKSAHNESI', 'LIGHTSCENE', 'LIGHTSCENES'], 'lscene');
registerCommand(['SAHNEGRUP', 'SAHNEGRUBU', 'KONTROLGRUBU', 'LIGHTGROUP'], 'lscenegroup');
registerCommand(['SAHNEHESAP', 'SAHNEYENILE', 'SAHNEYENİLE', 'SCENERECALC'], 'lscenerecalc');
registerCommand(['DALIDENETIM', 'DALİDENETİM', 'DALICHECK'], 'dalicheck');

let pending = null; // {ids} alan seçimi bekleyen çalışma
const isClosedPoly = (e) => (e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D') && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
function ringOf(e) {
  const r = bulgePts(e.vertices, true);
  return flatToWorld(e, r);
}
function startStudy(ids, ring) {
  const H = H_();
  const doc = mdoc(H);
  try {
    const s = createStudy(doc, ids, ring);
    const msg = s.perGroup
      ? t('Sahne çalışması "{name}": {n} armatür, {n2} kontrol grubu — Sahneler sekmesinde sahne düzeylerini ayarlayın', { name: s.name, n: s.lums.length, n2: s.groups.length })
      : t('Sahne çalışması "{name}" kuruldu ama hesaplanamadı: {v}', { name: s.name, v: s.issues[0] || '' });
    H.app.message(msg, !s.perGroup);
  } catch (err) { H.app.message(`SAHNE: ${err.message}`, true); }
  showTab();
}
registerAction('lscene', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const items = [...(ed.sel || [])].map((id) => [id, ed.doc.items.get(id)?.e]).filter(([, e]) => e);
  const ids = items.filter(([, e]) => lumKind(e, ed.doc.blocks)).map(([id]) => id);
  if (!ids.length) {
    recheckAll(mdoc());
    showTab();
    app.message(t('Sahneler sekmesi — yeni çalışma için armatürleri (ve alanı veren kapalı polyline’ı) seçip SAHNE yazın'));
    return;
  }
  const ring = items.filter(([, e]) => isClosedPoly(e)).map(([, e]) => ringOf(e)).sort((a, b) => ringArea(b) - ringArea(a))[0] || null;
  if (ring) { startStudy(ids, ring); return; }
  pending = { ids };
  ed.run('lscene_area');
});
registerTool('lscene_area', (ed) => {
  const tt = {
    prompt: t('SAHNE — Hesap alanı: kapalı polyline’a tıklayın veya dikdörtgenin ilk köşesini seçin (Enter: iptal)'),
    pts: [],
    base: () => tt.pts[0],
    onPoint(p) {
      if (!pending) { ed.finishTool(t('Önce armatürleri seçip SAHNE komutunu çalıştırın')); return; }
      if (!tt.pts.length) {
        const id = ed.hitTest(p[0], p[1], ed.tol(4), (it) => isClosedPoly(it.e));
        if (id != null) { const ids = pending.ids; pending = null; ed.finishTool(); startStudy(ids, ringOf(ed.doc.items.get(id).e)); return; }
        tt.pts.push(p); ed.setPrompt(t('SAHNE — Dikdörtgen alanın karşı köşesi'));
        return;
      }
      const [a] = tt.pts;
      if (Math.abs(p[0] - a[0]) < 1e-9 || Math.abs(p[1] - a[1]) < 1e-9) { ed.app.message(t('Alan sıfır — karşı köşeyi farklı seçin'), true); return; }
      const ids = pending.ids; pending = null;
      ed.finishTool();
      startStudy(ids, [a[0], a[1], p[0], a[1], p[0], p[1], a[0], p[1]]);
    },
    finish() { pending = null; ed.finishTool(t('Sahne çalışması iptal edildi')); },
    preview(ctx, r, c) { if (tt.pts.length) { const a = tt.pts[0]; linePath(ctx, r, [a, [c[0], a[1]], c, [a[0], c[1]], a]); } },
  };
  return tt;
});
registerAction('lscenerecalc', (ed, app) => {
  const doc = mdoc();
  const r = recalcStale(doc);
  if (!r.ok.length && !r.failed.length) app.message(t('Bayat sahne çalışması yok — tüm sonuçlar güncel'));
  else app.message(t('Sahne çalışmaları yeniden hesaplandı: {n}{v}', { n: r.ok.length, v: r.failed.length ? t(' · {n} hesaplanamadı ({v}: {v1})', { n: r.failed.length, v: r.failed[0].study.name, v1: r.failed[0].error }) : '' }), r.failed.length > 0);
  refreshUi();
});
registerAction('dalicheck', (ed, app) => {
  const doc = mdoc();
  const st = stateOf(doc);
  if (!st.dali.lines.length) { app.message(t('DALI hattı tanımlı değil — Sahneler sekmesinin DALI bölümünde hat ekleyin'), true); showTab(); return; }
  const list = daliCheck(doc);
  const nErr = list.filter((f) => f.severity === 'error').length;
  app.message(list.length ? t('DALI denetimi: {n} bulgu ({nErr} hata) — {v}', { n: list.length, nErr, v: list[0].message }) : t('DALI denetimi: bulgu yok'), nErr > 0);
  ui.daliOut = list;
  showTab();
});
registerAction('lscenegroup', (ed, app) => {
  const ids = [...(ed.sel || [])].filter((id) => lumKind(ed.doc.items.get(id)?.e, ed.doc.blocks));
  if (!ids.length) { app.message(t('Seçimde armatür yok'), true); return; }
  groupDialog(ed, ids);
}, { needsSel: true });
registerMenuItem({ label: t('Işık sahneleri ve kontrol grupları — SAHNE'), kbd: 'SAHNE', run: () => getHost().editor.run('lscene') });
registerMenuItem({ label: t('Armatüre kontrol grubu / DALI hattı ata — SAHNEGRUP'), kbd: 'SAHNEGRUP', run: () => getHost().editor.run('lscenegroup') });
registerMenuItem({ label: t('DALI hat denetimi — DALIDENETIM'), kbd: 'DALIDENETIM', run: () => getHost().editor.run('dalicheck') });

/** SAHNEGRUP diyaloğu: grup adı, DALI hattı, kısa adres, cihaz sayısı (tek geri alma adımı) */
function groupDialog(ed, ids) {
  const H = H_(), { h } = H;
  const st = stateOf(mdoc(H));
  const KEEP = '\u0000';
  const cur = ids.length === 1 ? sanitizeLgrp(ed.doc.items.get(ids[0]).e._lgrp) || {} : {};
  return H.openDlg((f, resolve, close) => {
    const fld = (k, ph, a = {}) => h('input', { value: cur[k] ?? '', placeholder: ids.length > 1 ? t('değiştirme') : ph, ...a });
    const g = fld('g', t('(devre: varsayılan)'));
    const lineSel = h('select', {},
      h('option', { value: KEEP, selected: ids.length > 1 }, t('— değiştirme —')),
      h('option', { value: '', selected: ids.length === 1 && !cur.l }, t('(gruba göre)')),
      ...st.dali.lines.map((L) => h('option', { value: L.id, selected: cur.l === L.id }, `${L.id} — ${L.name}`)));
    const a = fld('a', t('(otomatik)'), { type: 'text', inputmode: 'numeric' });
    const n = fld('n', '1', { type: 'text', inputmode: 'numeric' });
    const clear = h('input', { type: 'checkbox' });
    const grid = h('div', { class: 'prop-grid', style: 'grid-template-columns: 240px 1fr' });
    const add = (l, el) => grid.append(h('label', {}, l), el);
    add(t('Kontrol grubu adı'), g);
    add(t('DALI hattı'), lineSel);
    add(t('DALI kısa adresi (0–63)'), a);
    add(t('Kontrol cihazı (sürücü) sayısı'), n);
    add(t('Grup / DALI değerlerini kaldır'), clear);
    const apply = () => {
      try {
        const txt = (el) => String(el.value ?? '').trim();
        const int = (el, lo, hi, what) => {
          const s = txt(el);
          if (s === '') return ids.length > 1 ? KEEP : null;
          const v = +s;
          if (!Number.isInteger(v) || v < lo || v > hi) throw new Error(t('{what} {lo}–{hi} arasında tam sayı olmalı', { what, lo, hi }));
          return v;
        };
        const patch = {
          g: txt(g) === '' ? (ids.length > 1 ? KEEP : null) : txt(g),
          l: lineSel.value === KEEP ? KEEP : lineSel.value || null,
          a: int(a, 0, 63, t('Kısa adres')), n: int(n, 1, 64, t('Cihaz sayısı')),
        };
        ed.doc.modifyIds(t('Kontrol grubu ({n})', { n: ids.length }), ids, (e) => {
          if (clear.checked) { delete e._lgrp; return; }
          const o = { ...(sanitizeLgrp(e._lgrp) || {}) };
          for (const [k, v] of Object.entries(patch)) { if (v === KEEP) continue; if (v == null) delete o[k]; else o[k] = v; }
          const s = sanitizeLgrp(o);
          if (s) e._lgrp = s; else delete e._lgrp;
        });
        ed.app.message(tn('{n} armatürün kontrol grubu / DALI değeri {v}', ids.length, { v: clear.checked ? t('kaldırıldı') : t('güncellendi') }));
        resolve(true); close();
      } catch (err) { H.toast(err.message, true); }
    };
    f.append(h('h2', {}, tn('Kontrol grubu ve DALI — {n} armatür', ids.length)), grid,
      h('p', { class: 'note' }, t('Grup adı boşsa armatürün grubu elektrik devresidir (PANO / DEVRE). Değerler dizi / blok eklemesine verilirse içindeki tüm armatürlere uygulanır (kısa adres yalnız tek armatürde anlamlıdır). Geri alınabilir; .vcad ve DXF (VOLTCAD XDATA) ile saklanır. Grup değişince ilgili sahne çalışmaları bayatlar.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: apply }, t('Uygula'))));
  });
}

// ---------------- çizime yazma ----------------
/** Etkin sahnenin ızgara değerlerini (ve isteğe bağlı eş aydınlık eğrilerini) çizime yazar → eklenen nesne sayısı */
export function writeScene(doc, study, scene, { contours = false, onRemoved = null } = {}) {
  const r = sceneResult(study, scene);
  if (!r) throw new Error(t('Sonuç yok — önce hesaplayın'));
  const toM = study.toM || 1;
  const th = (+study.params?.textH > 0 ? +study.params.textH : 0.1) / toM;
  const pts = fieldPoints(study.field, r.values);
  let cl = [];
  if (contours) {
    try { cl = isolines(fieldWithValues(study.field, r.values), niceLevels(r.stats.Emin, r.stats.Emax, 5)); } catch { cl = []; }
  }
  let y1 = -Infinity, x0 = Infinity;
  for (let i = 0; i < study.ring.length; i += 2) { x0 = Math.min(x0, study.ring[i]); y1 = Math.max(y1, study.ring[i + 1]); }
  const clean = (s) => String(s || '').replace(/[\\{}]/g, '');
  const levels = sceneArcTable(study, scene).map((x) => `${clean(x.name)} ${pctOut(Math.round(x.k * 100))}`).join(', ');
  const s = r.stats;
  const summary = [
    tOut('{name} — sahne "{name2}" ({measure}, yalnız doğrudan bileşen): Emin {Emin} lx, Eort {Eavg} lx, Emax {Emax} lx, Uo {v}', { name: clean(study.name), name2: clean(scene.name), measure: study.params?.measure || 'Eh', Emin: fmtLux(s.Emin), Eavg: fmtLux(s.Eavg), Emax: fmtLux(s.Emax), v: fmtNumOut(s.U0, 2) }),
    tOut('Gruplar: {levels}', { levels }),
  ];
  const ents = photometryEntities({ points: pts }, { layer: LAYER, textHeight: th, values: true, contours: cl, summary, summaryAt: [x0, y1 + th * 0.8] });
  if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ffcc33');
  const { removed } = writeResults(doc, t('Işık sahnesi: {name} / {name2}', { name: clean(study.name), name2: clean(scene.name) }), [{ keys: [resultKey('sahne', study.id || study.name, scene.id || scene.name)], ents }]);
  onRemoved?.(removed);
  return ents.length;
}

// ---------------- Sahneler sekmesi ----------------
const ui = { el: null, daliOut: null };
function showTab() {
  const b = typeof document !== 'undefined' && document.querySelector?.(`.tab[data-tab="x-${TAB}"]`);
  if (b) b.click(); else refreshUi();
}
function refreshUi() {
  updateBadge();
  if (ui.el && (typeof ui.el.isConnected !== 'boolean' || ui.el.isConnected)) { try { renderTab(ui.el); } catch (err) { console.warn('Sahneler sekmesi', err); } }
}
function updateBadge() {
  if (typeof document === 'undefined' || !document.querySelector) return;
  const b = document.querySelector(`.tab[data-tab="x-${TAB}"]`);
  if (!b) return;
  const n = staleCount();
  b.textContent = n ? t('Sahneler ⚠{n}', { n }) : t('Sahneler');
  b.title = n ? tn('{n} sahne çalışmasının sonucu bayat — SAHNEHESAP', n) : t('Işık sahneleri ve kontrol grupları');
}
registerTab({ key: TAB, label: t('Sahneler'), render: (el) => { try { ui.el = el; recheckAll(mdoc()); renderTab(el); } catch (err) { console.warn('Sahneler sekmesi', err); } } });

const pct = (k) => Math.round(clampLevel(k) * 100);
function badge(h, s) {
  if (!s.perGroup) return h('span', { class: 'bad', title: s.issues?.[0] || '' }, t(' [hesaplanmadı]'));
  if (s.stale?.stale) return h('span', { class: 'bad', title: staleText(s.stale) }, t(' [BAYAT]'));
  return h('span', { class: 'muted' }, t(' [güncel]'));
}

/** Sekme içeriği */
export function renderTab(el) {
  const H = H_();
  if (!H || !el) return;
  const { h } = H;
  const doc = mdoc(H);
  const st = stateOf(doc);
  const nStale = st.studies.filter((s) => s.stale?.stale).length;
  const study = st.studies.find((s) => s.id === st.active) || st.studies[0] || null;
  if (study) st.active = study.id;
  const rerender = () => { touchDoc(doc); refreshUi(); };
  const head = h('div', {},
    h('h3', {}, t('Işık sahneleri ve kontrol grupları')),
    h('div', { class: 'muted' }, t('{n} çalışma{v}. Yeni çalışma: armatürleri (ve alanı veren kapalı polyline’ı) seçip SAHNE yazın.', { n: st.studies.length, v: nStale ? t(' · {n} bayat', { n: nStale }) : '' })),
    h('div', { class: 'row', style: 'flex-wrap:wrap' },
      h('button', { class: 'btn small', type: 'button', onclick: () => H.editor?.run?.('lscene') }, t('Seçimden yeni çalışma')),
      h('button', { class: `btn small${nStale ? ' primary' : ''}`, type: 'button', disabled: !nStale, onclick: () => {
        const r = recalcStale(doc);
        H.toast(tn('{n} çalışma yeniden hesaplandı{v}', r.ok.length, { v: r.failed.length ? tn(', {n} hata: {v}', r.failed.length, { v: r.failed[0].error }) : '' }), r.failed.length > 0);
        rerender();
      } }, t('Bayatları yeniden hesapla ({nStale})', { nStale }))));
  const list = h('div', {}, ...st.studies.map((s) => h('div', { class: 'row' },
    h('button', { class: `btn small${s === study ? ' primary' : ''}`, type: 'button', style: 'flex:1 1 auto;text-align:left', onclick: () => { st.active = s.id; rerender(); } },
      t('{name} — {n} armatür, {n2} grup, {n3} sahne', { name: s.name, n: s.lums.length, n2: s.groups.length, n3: s.scenes.length }), badge(h, s)))));
  el.replaceChildren(head, list, study ? studyPanel(H, doc, st, study, rerender) : h('div', { class: 'muted' }, t('Henüz sahne çalışması yok.')), daliPanel(H, doc, st, rerender),
    h('p', { class: 'note' }, t(ASSUME)));
}

function studyPanel(H, doc, st, study, rerender) {
  const { h, fmt } = H;
  const scene = study.scenes.find((s) => s.id === study.activeScene) || study.scenes[0];
  if (scene) study.activeScene = scene.id;
  const out = h('div', { class: 'result' });
  const showResult = () => {
    const r = scene ? sceneResult(study, scene) : null;
    if (!r) { out.replaceChildren(h('div', { class: 'bad' }, study.issues?.[0] || t('Sonuç yok — “Yeniden hesapla”ya basın'))); return; }
    const s = r.stats;
    out.replaceChildren(
      h('div', {}, tn('Sahne "{name}" · {v} · {n} nokta', s.n, { name: scene.name, v: MEASURE_LABELS[study.params?.measure] || study.params?.measure || 'Eh' })),
      h('div', {}, 'Emin = ', h('b', {}, `${fmt(s.Emin, 1)} lx`), t('   Eort = '), h('b', {}, `${fmt(s.Eavg, 1)} lx`), '   Emax = ', h('b', {}, `${fmt(s.Emax, 1)} lx`)),
      h('div', {}, 'U0 = ', h('b', {}, fmt(s.U0, 3)), '   g2 = ', h('b', {}, fmt(s.g2, 3))),
      study.stale?.stale ? h('div', { class: 'bad' }, t('⚠ BAYAT: {stale} — gösterilen değerler eski çizime aittir', { stale: staleText(study.stale) })) : '',
      study.issues?.length ? h('div', { class: 'bad' }, `⚠ ${study.issues.slice(0, 3).join('; ')}`) : '');
  };
  // sahne seçimi
  const chips = h('div', { class: 'row', style: 'flex-wrap:wrap' },
    ...study.scenes.map((s) => h('button', { class: `btn small${s === scene ? ' primary' : ''}`, type: 'button', onclick: () => { study.activeScene = s.id; rerender(); } }, s.name)),
    h('button', { class: 'btn small', type: 'button', disabled: study.scenes.length >= LIMITS.scenes, onclick: () => {
      const s = newScene(tOut('Sahne {n}', { n: study.scenes.length + 1 }), 1, { ...(scene?.levels || {}) });
      s.def = scene ? clampLevel(scene.def) : 1;
      study.scenes.push(s); study.activeScene = s.id; rerender();
    } }, t('+ Sahne')),
    h('button', { class: 'btn small', type: 'button', disabled: study.scenes.length <= 1, onclick: () => {
      study.scenes = study.scenes.filter((s) => s !== scene); study.activeScene = study.scenes[0]?.id || null; rerender();
    } }, t('Sahneyi sil')));
  const nameIn = h('input', { value: scene?.name || '', oninput: (e) => { if (scene) { scene.name = String(e.target.value).slice(0, LIMITS.name) || tOut('Sahne'); touchDoc(doc); } }, onchange: () => rerender() });
  const studyName = h('input', { value: study.name, oninput: (e) => { study.name = String(e.target.value).slice(0, LIMITS.name) || tOut('Çalışma'); touchDoc(doc); }, onchange: () => rerender() });
  // grup tablosu
  const rows = study.groups.map((g) => {
    const k = scene ? levelOf(scene, g.id) : 1;
    let num = null, range = null;
    const arc = h('span', { class: 'muted' }, String(fractionToArc(k)));
    const set = (v) => {
      if (!scene) return;
      const kk = clampLevel(+v / 100, 1);
      scene.levels[g.id] = kk;
      num.value = String(pct(kk)); range.value = String(pct(kk)); arc.textContent = String(fractionToArc(kk));
      touchDoc(doc); showResult();
    };
    num = h('input', { type: 'number', min: '0', max: '100', step: '1', style: 'width:56px', value: String(pct(k)), oninput: (e) => { if (sayi(e.target.value) != null) set(e.target.value); }, onchange: (e) => girilen(e.target, scene ? pct(levelOf(scene, g.id)) : 100, getHost().toast) });
    range = h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(pct(k)), oninput: (e) => set(e.target.value) });
    const lineSel = h('select', { onchange: (e) => { if (e.target.value) st.dali.groupLine[g.id] = e.target.value; else delete st.dali.groupLine[g.id]; rerender(); } },
      h('option', { value: '', selected: !st.dali.groupLine[g.id] }, '—'),
      ...st.dali.lines.map((L) => h('option', { value: L.id, selected: st.dali.groupLine[g.id] === L.id }, L.id)));
    return h('tr', {}, h('td', {}, g.name), h('td', {}, GROUP_SRC_TR[g.src] || g.src), h('td', {}, String(g.n)), h('td', {}, range, ' ', num, ' %'), h('td', {}, arc), h('td', {}, lineSel));
  });
  const P = study.params || {};
  const pin = (k, a = {}) => h('input', { type: 'number', step: 'any', style: 'width:64px', value: String(P[k] ?? ''), ...a, onchange: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; study.paramsDirty = true; study.stale = checkStale(study, staleCtx(doc, study)); rerender(); } });
  const msel = h('select', { onchange: (e) => { P.measure = e.target.value; study.paramsDirty = true; study.stale = checkStale(study, staleCtx(doc, study)); rerender(); } },
    ...MEASURES.map((k) => h('option', { value: k, selected: P.measure === k }, MEASURE_LABELS[k] || k)));
  const contours = h('input', { type: 'checkbox' });
  showResult();
  return h('div', {},
    h('h4', {}, t('Çalışma')),
    h('div', { class: 'row' }, h('label', {}, t('Ad') + ' '), studyName),
    h('div', { class: 'muted' }, t('Alan {v} m² · {n} armatür eklemesi · hesap {v1}', { v: fmt(ringArea(study.ring) * (study.toM || 1) ** 2, 2), n: study.lums.length, v1: study.computedAt ? dateTimeUi(study.computedAt) : '—' })),
    h('div', { class: 'row', style: 'flex-wrap:wrap' },
      h('label', {}, t('Çalışma düzlemi m ')), pin('wp'), h('label', {}, ' MF '), pin('MF', { min: '0', max: '1', step: '0.01' }),
      h('label', {}, t(' Izgara m ')), pin('spacing', { min: '0', step: '0.05' }), h('label', {}, t(' Genel Hm m ')), pin('Hm'), h('label', {}, t(' Ölçü ')), msel),
    h('h4', {}, t('Sahneler')), chips, h('div', { class: 'row' }, h('label', {}, t('Sahne adı ')), nameIn),
    study.groups.length ? h('table', { class: 'tbl', style: 'font-size:12px' },
      h('tr', {}, ...[t('Kontrol grubu'), t('Kaynak'), t('Armatür'), t('Düzey'), t('DALI ark'), t('DALI hattı')].map((tt) => h('th', {}, tt))), ...rows)
      : h('div', { class: 'muted' }, t('Grup yok — çalışmayı hesaplayın.')),
    out,
    h('div', { class: 'row', style: 'flex-wrap:wrap' },
      h('button', { class: `btn small${study.stale?.stale ? ' primary' : ''}`, type: 'button', onclick: () => {
        try { computeStudy(doc, study); H.toast(t('"{name}" yeniden hesaplandı', { name: study.name })); } catch (err) { study.issues = [err.message]; H.toast(err.message, true); }
        rerender();
      } }, t('Yeniden hesapla')),
      h('button', { class: 'btn small', type: 'button', onclick: () => {
        try { let old = 0; const n = writeScene(doc, study, scene, { contours: !!contours.checked, onRemoved: (k) => { old = k; } }); H.toast(tn('{n} nesne {LAYER} katmanına yazıldı', n, { LAYER }) + replacedNote(old)); H.renderLayers?.(); } catch (err) { H.toast(err.message, true); }
      } }, t('Çizime yaz')), h('label', {}, t(' eş aydınlık eğrileri ')), contours,
      h('button', { class: 'btn small', type: 'button', onclick: () => {
        st.studies = st.studies.filter((s) => s !== study); st.active = st.studies[0]?.id || null; rerender();
      } }, t('Çalışmayı sil'))),
    h('div', { class: 'muted' }, t('Düzey: ışık akısı oranı. DALI ark: IEC 62386-102 logaritmik eğrisinde en yakın doğrudan ark güç düzeyi (0 kapalı, 1–254).')));
}

function daliPanel(H, doc, st, rerender) {
  const { h, fmt } = H;
  const D = st.dali;
  const fields = [['id', t('Kimlik'), 60], ['name', t('Ad'), 110], ['psuMA', t('Kaynak mA'), 60], ['lenM', t('Uzunluk m'), 60], ['mm2', t('Kesit mm²'), 50], ['otherMA', t('Diğer mA'), 50], ['gearMA', t('Cihaz mA'), 50]];
  const members = (() => { try { return daliMembers(doc); } catch { return []; } })();
  const sum = daliSummary(D.lines, members);
  const rows = D.lines.map((L, i) => {
    const r = sum.rows[i];
    return h('tr', {}, ...fields.map(([k, , w]) => h('td', {}, h('input', { value: String(L[k] ?? ''), style: `width:${w}px`, onchange: (e) => {
      const v = String(e.target.value).trim();
      if (k === 'id') {
        if (!v || D.lines.some((x, j) => j !== i && x.id.toUpperCase() === v.toUpperCase())) { H.toast(t('Hat kimliği boş ya da kullanılıyor'), true); rerender(); return; }
        for (const [g, l] of Object.entries(D.groupLine)) if (l === L.id) D.groupLine[g] = v;
      }
      D.lines[i] = normalizeLine({ ...L, [k]: k === 'id' || k === 'name' ? v : parseNum(v) }, i);
      rerender();
    } }))),
    h('td', {}, r ? t('{gears} adr · {groups} grup · {load} mA · ΔU {drop} V', { gears: r.gears, groups: r.groups.size, load: fmt(r.loadMA, 0), drop: Number.isFinite(r.drop) ? fmt(r.drop, 2) : '∞' }) : ''),
    h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: () => {
      for (const [g, l] of Object.entries(D.groupLine)) if (l === L.id) delete D.groupLine[g];
      D.lines.splice(i, 1); rerender();
    } }, t('Sil'))));
  });
  const outBox = h('div', {});
  const showFindings = (list) => {
    outBox.replaceChildren(...(list.length ? list.map((f) => h('div', { class: f.severity === 'error' ? 'bad' : f.severity === 'warning' ? '' : 'muted' }, `${f.severity === 'error' ? '✗' : f.severity === 'warning' ? '⚠' : 'ℹ'} ${f.code}: ${f.message}${f.fix ? ` — ${f.fix}` : ''}`))
      : [h('div', { class: 'muted' }, t('DALI bulgusu yok.'))]));
  };
  if (ui.daliOut) showFindings(ui.daliOut);
  return h('div', {},
    h('h4', {}, t('DALI hatları')),
    h('div', { class: 'muted' }, t('Sınırlar (IEC 62386, doğrulanmalı): hat başına {addresses} kısa adres, {groups} grup, {scenes} sahne; bus kaynağı ≤ {psuMaxMA} mA; cihaz başına ≤ {gearMA} mA; bus kablosunda ΔU ≤ {dropMaxV} V. Kontrol grubu → hat eşlemesi grup tablosunda; armatür başına SAHNEGRUP.', { addresses: DALI_LIMITS.addresses, groups: DALI_LIMITS.groups, scenes: DALI_LIMITS.scenes, psuMaxMA: DALI_LIMITS.psuMaxMA, gearMA: DALI_LIMITS.gearMA, dropMaxV: DALI_LIMITS.dropMaxV })),
    D.lines.length ? h('table', { class: 'tbl', style: 'font-size:12px' }, h('tr', {}, ...fields.map(([, tt]) => h('th', {}, tt)), h('th', {}, t('Durum')), h('th', {}, '')), ...rows) : null,
    h('div', { class: 'row', style: 'flex-wrap:wrap' },
      h('button', { class: 'btn small', type: 'button', disabled: D.lines.length >= LIMITS.lines, onclick: () => {
        let n = D.lines.length + 1;
        while (D.lines.some((x) => x.id.toUpperCase() === `D${n}`)) n++;
        D.lines.push(normalizeLine({ id: `D${n}`, name: tOut('DALI hattı {n}', { n }), psuMA: 250, lenM: 0, mm2: 1.5 }, D.lines.length)); rerender();
      } }, t('+ DALI hattı')),
      h('label', {}, t(' Akım rezervi % ')),
      h('input', { type: 'number', min: '0', max: '90', style: 'width:50px', value: String(D.reservePct), onchange: (e) => { const v = girilen(e.target, D.reservePct, getHost().toast); if (v != null) { D.reservePct = Math.max(0, Math.min(90, v)); rerender(); } } }),
      h('button', { class: 'btn small', type: 'button', onclick: () => { ui.daliOut = daliCheck(doc); showFindings(ui.daliOut); } }, t('DALI denetle'))),
    outBox,
    h('div', { class: 'muted' }, t('Bulgular kural motorunda da ("dali" paketi) çalışır: KURALDENETIM / MESAJLAR.')));
}

// ---------------- rapor ----------------
registerReportSection((D, ctx) => {
  const doc = mdoc();
  const st = states.get(doc);
  const studies = (st?.studies || []).filter((s) => s.perGroup);
  if (!studies.length) return;
  try { recheckAll(doc); } catch (err) { console.warn('Sahne bayatlık denetimi', err); } // rapor güncel bayatlık durumunu yazsın
  const f = ctx?.f || ((v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  D.heading(tOut('Işık sahneleri ve kontrol grupları (doğrudan bileşen)'), 2);
  D.para(tOut('Sahne aydınlık düzeyi, her kontrol grubunun %100 düzeydeki ızgara sonucunun karartma düzeyiyle doğrusal toplamıdır: E = Σ k_g · E_g (doğrudan bileşen ışık akısına göre doğrusaldır). Varsayılan kontrol grubu armatürün elektrik devresidir. Eort: ızgara noktalarının aritmetik ortalaması, Uo = Emin / Eort. "Bayat": hesaptan sonra armatür taşınmış / silinmiş / eklenmiş ya da tipler değişmiştir.'), 9);
  const rows = [];
  for (const s of studies) {
    for (const sc of s.scenes) {
      const r = sceneResult(s, sc);
      if (!r) continue;
      const lv = sceneArcTable(s, sc).map((x) => `${x.name} %${Math.round(x.k * 100)}`).join(', ');
      rows.push([autoNameOut(s.name), sc.name, lv, f(r.stats.Emin, 1), f(r.stats.Eavg, 1), f(r.stats.Emax, 1), f(r.stats.U0, 2), s.stale?.stale ? tOut('BAYAT') : tOut('güncel')]);
    }
  }
  D.table([{ t: tOut('Çalışma'), w: 14 }, { t: tOut('Sahne'), w: 12 }, { t: tOut('Grup düzeyleri'), w: 34 }, { t: 'Emin lx', w: 8, align: 'right' }, { t: 'Eort lx', w: 8, align: 'right' }, { t: 'Emax lx', w: 8, align: 'right' }, { t: 'U0', w: 6, align: 'right' }, { t: tOut('Durum'), w: 8 }], rows, { pt: 7.5 });
  const bayat = studies.filter((x) => x.stale?.stale);
  sectionVerdict(ctx, tOut('Işık sahneleri ve kontrol grupları (doğrudan bileşen)'), { stale: bayat.map((x) => autoNameOut(x.name)) });
  if (bayat.length) D.para(tOut('BAYAT sonuç: çizim hesaptan sonra değişti, değerler eski duruma aittir — yeniden hesaplayın: {list}', { list: bayat.map((x) => autoNameOut(x.name)).join('; ') }), 9, { bold: true });
  D.para(tOut('Kabuller: {text}', { text: tOut(ASSUME) }), 8.5, { color: '0.3 0.3 0.35' });
});
