// Dosya uyumu: kaynağın kök sözlüğündeki stil sözlükleri (çoklu kılavuz stili, tablo stili, malzeme, görsel stil, renk kitabı) tam yeniden
// yazımda da korunur; taşınamayan OBJECTS kayıtları tür tür sayılır (kayıp raporu). Belge verisi: doc._nat.sty / doc._nat.lostObj
//  - scanStyleDicts: okuma (src/dxfpass.js scanDxfPass) · stylePtr: işaretçi çözümü (nativerec.js symbolHandle) · writeStyleDicts: yazım
// Kaynak yamasında bu nesneler dosyada zaten durur: yalnız işaretçileri kaynaktaki tutamaca bağlanır (w.srcPtr).
import { serializeStyles, droppedStyles } from '../mleader.js';

import { decodeU } from './sourcedoc.js';
import { viewFromPairs, viewKey } from '../views.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
const hx = (h) => up(h).replace(/^0+/, '');
const DICTS = { ACAD_MLEADERSTYLE: 'MLEADERSTYLE', ACAD_TABLESTYLE: 'TABLESTYLE', ACAD_MATERIAL: 'MATERIAL', ACAD_VISUALSTYLE: 'VISUALSTYLE', ACAD_COLOR: 'DBCOLOR' };
/** Gövdesi sürümle değişmeyen türler: her kaynaktan taşınır. Diğerleri yalnız R2000–R2004 kaynağından (yeni gövde AC1018'de geçersiz olurdu) */
const ANY_VERSION = new Set(['MLEADERSTYLE', 'DBCOLOR']);
const MLS_NEW = new Set([271, 272, 273, 298]); // MLEADERSTYLE'ın R2010+ alanları
/** Yazıcının kendisinin yeniden kurduğu nesneler: kayıp sayılmaz */
const REBUILT = new Set(['DICTIONARY', 'ACDBDICTIONARYWDFLT', 'DICTIONARYVAR', 'LAYOUT', 'PLOTSETTINGS', 'SCALE', 'MLINESTYLE', 'GROUP', 'WIPEOUTVARIABLES', 'RASTERVARIABLES',
  'IMAGEDEF', 'IMAGEDEF_REACTOR', 'SORTENTSTABLE']);
/** DWG kaynağı: tutamaç → tür listesinden taşınmayanların sayımı (raw: readDwgNative objTypes); own: VoltCAD'in kendi XRECORD'ları okundu */
export function dwgLostObjects(raw, { kept = null, own = false } = {}) {
  const o = {};
  for (const [h, t0] of raw || []) {
    const t = up(t0);
    if (REBUILT.has(t) || t === 'ACDBPLACEHOLDER' || /_CONTROL$/.test(t) || DWG_TABLES.has(t) || kept?.has(h) || (own && t === 'XRECORD')) continue;
    o[t] = (o[t] || 0) + 1;
  }
  return Object.keys(o).length ? o : null;
}
const DWG_TABLES = new Set(['LAYER', 'STYLE', 'APPID', 'LTYPE', 'BLOCK_HEADER', 'BLOCK_RECORD', 'DIMSTYLE', 'VPORT', 'VX_TABLE_RECORD', 'DUMMY', 'LONG_TRANSACTION']);
/** Şablonda hazır duran kayıtlar */
const BUILTIN = { ACAD_MATERIAL: new Set(['BYBLOCK', 'BYLAYER', 'GLOBAL']), ACAD_PLOTSTYLENAME: new Set(['NORMAL']) };
/** Adlı görünüm ve UCS kayıtları özgün gövdesiyle taşınır (canlı kesit, fon, UCS…); VIEW'da geçerli tanım doc.views'dur (keepView) */
const TABS = new Set(['VIEW', 'UCS']);
const VIEW_NEW = new Set([73, 332, 333, 334, 335, 348, 361]); // VIEW'ın R2007+ alanları
const MAX = 2000;

function entries(rec) {
  const m = [];
  let key = null;
  for (let i = 1; rec && i < rec.length; i++) {
    const [c, v] = rec[i];
    if (c === 3) key = String(v); else if ((c === 350 || c === 360) && key != null) { m.push([key, hx(v)]); key = null; }
  }
  return m;
}

/**
 * objs: Map(tutamaç → çiftler) kaynağın bütün nesneleri · nodH: kök sözlük · ver: $ACADVER · subtree: objectSubtree · kept: başka yolla
 * taşınan nesnelerin tutamaçları (Set) · dec: ad çözücü. Dönüş: {sty: {d: {SÖZLÜK: {ad: tutamaç}}, objs, cls} | null, lost: {TÜR: adet} | null}
 */
export function scanStyleDicts(objs, { nodH, ver = '', subtree, kept = new Set(), classes = {}, dec = String, syms = {}, tabs = [] }) {
  const sty = { d: {}, objs: {}, cls: {} }, have = new Set(kept);
  let n = 0;
  const old = ver >= 'AC1015' && ver <= 'AC1018';
  for (const [name, h] of nodH ? entries(objs.get(nodH)) : []) {
    const K = up(name), type = DICTS[K];
    if (BUILTIN[K]) for (const [k, x] of entries(objs.get(h))) if (BUILTIN[K].has(up(k))) have.add(x);
    if (!type) continue;
    for (const [k, x] of entries(objs.get(h))) {
      if (n >= MAX || up(objs.get(x)?.[0]?.[1]) !== type || !(old || ANY_VERSION.has(type))) continue;
      const sub = subtree(objs, x);
      if (!sub) continue;
      (sty.d[K] ||= {})[dec(k)] = x; n++;
      syms[x] = ['*' + K, dec(k)];
      for (const [o, r] of Object.entries(sub)) { sty.objs[o] = r; have.add(o); const t = up(r[0][1]); if (classes[t]) sty.cls[t] = classes[t]; }
    }
  }
  for (const r of tabs.slice(0, MAX)) {
    const t = up(r[0][1]), h = TABS.has(t) ? hx(r.find((p) => p[0] === 5)?.[1]) : '';
    if (!h) continue;
    sty.objs[h] = old ? r : r.filter((p) => !(t === 'VIEW' && VIEW_NEW.has(p[0]))); n++;
    ((sty.tabs ||= {})[t] ||= []).push(h);
    syms[h] = ['*' + t, dec(String(r.find((p) => p[0] === 2)?.[1] ?? ''))];
    const xi = r.findIndex((p) => p[0] === 102 && String(p[1]).trim() === '{ACAD_XDICTIONARY'), sub = xi >= 0 && r[xi + 1] ? subtree(objs, r[xi + 1][1]) : null;
    for (const [o, q] of Object.entries(sub || {})) { sty.objs[o] = q; have.add(o); }
  }
  const lost = {};
  let any = false;
  for (const [h, r] of objs) { const t = up(r[0][1]); if (have.has(h) || REBUILT.has(t)) continue; lost[t] = (lost[t] || 0) + 1; any = true; }
  return { sty: n ? sty : null, lost: any ? lost : null };
}

const states = new WeakMap();
/** Kök sözlükteki DICT'in P'deki yeri ve girdileri */
function outDict(w, key) {
  const { P } = w, os = w.find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  const ri = os < 0 ? -1 : w.find((p) => p[0] === 0 && p[1] === 'DICTIONARY', os);
  if (ri < 0) return null;
  let h = null;
  for (let i = ri + 1; i < P.length && P[i][0] !== 0; i++) if (P[i][0] === 3 && up(P[i][1]) === key) { h = P[i + 1]?.[1]; break; }
  for (let i = os; h && i < P.length; i++) {
    if (P[i][0] !== 0 || P[i][1] !== 'DICTIONARY' || P[i + 1]?.[1] !== h) continue;
    let e = i + 1; while (e < P.length && P[e][0] !== 0) e++;
    const m = new Map();
    for (let k = i + 1; k + 1 < e; k++) if (P[k][0] === 3) m.set(up(P[k][1]), P[k + 1][1]);
    return { s: i, e, h, m };
  }
  return null;
}
/** Yazılacak tutamaç planı (bir kez): şablonda aynı adlı kayıt varsa onun tutamacı, yoksa özgün tutamaç (çakışırsa yeni) */
function planOf(w) {
  let st = states.get(w);
  if (st) return st;
  states.set(w, (st = { map: new Map(), same: new Map() }));
  const sty = w.doc?._nat?.sty;
  if (!sty || w.srcPtr || w.opts?.dwg) return st;
  for (const [K, names] of Object.entries(sty.d)) {
    const d = outDict(w, K);
    if (!d) continue;
    for (const [nm, h] of Object.entries(names)) { const x = d.m.get(up(w.enc ? w.enc(nm) : nm)); if (x) { st.map.set(h, x); st.same.set(h, x); } }
  }
  for (const h of Object.keys(sty.objs)) if (!st.map.has(h)) { const x = w.handles?.keep?.(h) || w.H(); st.map.set(h, x); w.handles?.note?.(h, x); }
  return st;
}
/** Kaynağın stil nesnesini gösteren işaretçi: yazılan tutamaç ya da null */
export function stylePtr(h, w) {
  if (!w.srcPtr) return planOf(w).map.get(h) || null;
  const m = (w._styPtr ||= new Map());
  if (!m.has(h)) { const x = w.H(); m.set(h, x); w.srcPtr.set(x, h); } // yama: kayıt kaynakta durur
  return m.get(h);
}

/** Kaynak VIEW kaydı yalnız görünüm silinmemiş ve değişmemişse yazılır; diğerlerini src/ext/views.js yazar */
function keepView(doc, rec, dec) {
  if (!(doc?.views instanceof Map)) return true;
  const v = viewFromPairs(rec, dec); if (!v) return true; // VoltCAD'in okuyamadığı kayıt
  return JSON.stringify(doc.views.get(viewKey(v.name))) === JSON.stringify(v);
}
/** Tam yazımda özgün gövdesiyle yazılacak görünümlerin anahtarları (src/ext/views.js bunları yazmaz; sonlandırıcı sırasından bağımsız) */
export function keptViews(w) {
  const sty = w.doc?._nat?.sty, out = new Set();
  if (!sty || w.srcPtr || w.opts?.dwg) return out;
  for (const h of sty.tabs?.VIEW || []) { const r = sty.objs[h], v = r && viewFromPairs(r, decodeU); if (v && keepView(w.doc, r, decodeU)) out.add(viewKey(v.name)); }
  return out;
}
function writeTabs(w, sty, st, { emit, append }) {
  let n = 0;
  for (const [T, list] of Object.entries(sty.tabs || {})) {
    const r = w.tableRange(T);
    if (!(r.s >= 0) || !r.h) continue;
    const have = new Set(), recs = [], out = [];
    for (let i = r.s; i < r.e; i++) if (w.P[i][0] === 0 && w.P[i][1] === T) for (let k = i + 1; k < r.e && w.P[k][0] !== 0; k++) if (w.P[k][0] === 2) { have.add(up(w.P[k][1])); break; }
    for (const h of list) {
      const src = sty.objs[h];
      if (!src || (T === 'VIEW' && !keepView(w.doc, src, decodeU))) continue;
      const pairs = emit(sty.objs, [h], st.map, r.h, sty.cls);
      let k = 1; while (k < pairs.length && pairs[k][0] !== 0) k++;
      const rec = pairs.slice(0, k).filter((p) => !(p[0] >= 331 && p[0] <= 369 && p[1] === '0')), nm = up(rec.find((p) => p[0] === 2)?.[1]);
      if (!nm || have.has(nm)) continue;
      have.add(nm); recs.push(rec); out.push(...pairs.slice(k)); n++;
    }
    if (recs.length) w.addRecords(T, recs);
    if (out.length) append(out);
  }
  return n;
}

/** Tam yazım: taşınan stil nesneleri. emit(nesneler, kökler, tutamaç planı, sahip, sınıflar) → çiftler; append(çiftler) OBJECTS sonuna ekler */
export function writeStyleDicts(w, { emit, append }) {
  const sty = w.doc?._nat?.sty;
  if (!sty || w.srcPtr || w.opts?.dwg) return 0;
  const st = planOf(w), { P } = w, gone = new Set(droppedStyles(w.doc)); // VoltCAD'de silinen çoklu kılavuz stilleri
  let n = writeTabs(w, sty, st, { emit, append });
  for (const [K, names] of Object.entries(sty.d)) {
    const d = outDict(w, K);
    if (!d) continue;
    const add = [], out = [];
    for (const [nm, h] of Object.entries(names)) {
      const src = sty.objs[h];
      if (!src || (gone.has(nm) && K === 'ACAD_MLEADERSTYLE')) continue;
      const same = st.same.get(h);
      const objs = K === 'ACAD_MLEADERSTYLE' ? { ...sty.objs, [h]: src.filter((p) => !MLS_NEW.has(p[0])) } : sty.objs;
      const pairs = emit(objs, [h], st.map, d.h, sty.cls);
      if (same) { // şablonun hazır kaydı (Standard) kaynağın tanımını alır; VoltCAD'de düzenlenmişse kendi tanımı kalır
        if (K !== 'ACAD_MLEADERSTYLE' || serializeStyles(w.doc)?.[nm]) continue; // (stil tablosunun açılması ya da .vcad kaydı yerleşik stili kurar: düzenleme sayılmaz)
        const at = w.find((p, i) => p[0] === 0 && p[1] === 'MLEADERSTYLE' && P[i + 1]?.[1] === same);
        if (at < 0) continue;
        let e = at + 1; while (e < P.length && P[e][0] !== 0) e++;
        let k = 1; while (k < pairs.length && pairs[k][0] !== 0) k++;
        P.splice(at, e - at, ...pairs.slice(0, k));
        out.push(...pairs.slice(k)); n++;
        continue;
      }
      let name = w.enc ? w.enc(nm) : nm;
      if (K !== 'ACAD_MLEADERSTYLE' && d.m.has(up(name))) continue; // başka bir yazıcı aynı stili yazdı
      for (let i = 2; d.m.has(up(name)); i++) name = `${w.enc ? w.enc(nm) : nm}_${i}`; // VoltCAD aynı adlı stili kendisi yazdı
      d.m.set(up(name), st.map.get(h));
      add.push([3, name], [350, st.map.get(h)]);
      out.push(...pairs); n++;
    }
    if (add.length) { const x = outDict(w, K); P.splice(x.e, 0, ...add); }
    if (out.length) append(out);
  }
  return n;
}
