// Ek açıklama ölçeği (AutoCAD CANNOSCALE / annotative benzeri) — saf mantık, DOM yok.
// Arayüz ve komutlar: src/ext/annoscale.js · belge: docs/features/annoscale.md · testler: tests/annoscale*.test.js
//
// Mimari (az müdahaleli):
//   - Ek açıklamalı nesnenin olağan geometri alanları (TEXT/MTEXT textHeight, yerel ölçünün _dimTxt/_dimAsz…, yerel MLEADER'ın
//     textHeight/arrowheadSize…) her zaman GEÇERLİ ek açıklama ölçeğindeki (CANNOSCALE) model boyutundadır. Böylece seçim,
//     yakalama, tutamaç, sınırlar, DXF/DWG/IFC dışa aktarma ve ölçümler değişmeden çalışır.
//   - Ek veri nesnede: e._anno = { paper: {kâğıt boyutları, mm}, scales: ['1:50', '1:100'], k }
//       paper  kâğıt boyutları (yazı için {h}, MTEXT {h, w}, ölçü {txt, asz, exo?, exe?}, MLEADER {h, asz, dl, gap, bs?})
//       scales desteklenen ölçek ADLARI (çizimin ölçek listesinden, src/scalelist.js; listede yoksa "1:N" olarak çözülür)
//       k      geometrinin kurulduğu model/kâğıt katsayısı (model = kâğıt × k); k = N / birimMm
//       off    ölçek başına ayrı konum (src/anno/reps.js) · att: 1 → INSERT'in yalnız öznitelikleri (src/anno/kinds.js)
//   - Çizim ayarı: doc.annoscale = { cur, n, nFor, auto, allVis, newAnno, textH, dimTxt } (.vcad 'annoscale' belge verisi)
//       cur     CANNOSCALE (ölçek adı)          auto   ANNOAUTOSCALE (1: ölçek değişince nesnelere eklenir)
//       n       CANNOSCALE'in 1:N değeri (nFor = n'nin kurulduğu ad). Ölçek listesinden ad silinse / yeniden adlandırılsa /
//               değeri değiştirilse bile geçerli ölçek n'de kalır (nesne boyutları ile CANNOSCALE ayrışmaz); görünen ad n'den çözülür.
//       allVis  ANNOALLVISIBLE (1: hepsi görünür, 0: yalnız geçerli ölçeği destekleyenler)
//       newAnno yeni yazı/ölçü/MLEADER ek açıklamalı · textH, dimTxt yeni nesnelerin kâğıt yüksekliği (mm)
import { scaleListOf, resolveScale, scaleN, findByN, sanitizeList } from './scalelist.js';
import { isNativeML, layoutMLeader } from './mleader.js';
import { unitToMeter } from './calc.js';
import { tess, primsBBox, I } from './geometry.js';
import { t } from './i18n.js';
import { kindX, readX, writeX, isAttPaper } from './anno/kinds.js'; // ATTDEF, blok, tarama
import { shiftToRep, addRep, sanitizeOff } from './anno/reps.js'; // ölçek başına konum
import { scaleDv } from './dim/vars.js';
import { asciiJson } from './dxf/asciijson.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const okN = (v) => Number.isFinite(v) && v > 0;
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

export const DEFAULT_CFG = Object.freeze({ cur: null, auto: 1, allVis: 1, newAnno: 0, textH: 2.5, dimTxt: 2.5 });

// ============================================================ nesne türleri ve boyutlar
/** Ek açıklamalı olabilen tür: 'text' | 'mtext' | 'dim' | 'mleader' | 'att' | 'insert' | 'atts' | 'hatch' | null (blok tabanlı ölçü / ham nesneler hariç) */
export function annoKind(e) {
  if (!e || e._xf || e._pass?.raw) return null;
  if (e.type === 'TEXT') return 'text';
  if (e.type === 'MTEXT') return 'mtext';
  if (e.type === 'DIMENSION' && e._native) return 'dim';
  if (isNativeML(e)) return 'mleader';
  return kindX(e);
}
/**
 * Kullanıcı bu nesneyi ek açıklamalı yapabilir mi: blok başvurusu yalnız tanımı açıklayıcıysa ya da öznitelikleri varsa (öznitelikler
 * ek açıklamalı olur). Ek açıklamalı nesnede her zaman true.
 */
export function annoCapable(doc, e) {
  const k = annoKind(e);
  if (!k || e.type !== 'INSERT' || e._anno) return !!k;
  return !!doc?.blocks?.get(e.name)?.annotative || !!e.attribs?.length;
}
/** Nesne ek açıklamalı mı (geçerli _anno ve uygun tür) */
export const isAnno = (e) => !!(e && e._anno && typeof e._anno === 'object' && annoKind(e));

/** Model boyutları (geometri alanlarından) */
export function readSizes(e) {
  switch (annoKind(e)) {
    case 'text': return { h: +e.textHeight || 2.5 };
    case 'mtext': return { h: +e.textHeight || 2.5, w: +e.rectWidth || 0 };
    case 'dim': {
      const txt = +e._dimTxt || 2.5;
      const s = { txt, asz: +e._dimAsz || txt };
      if (e._dimExo != null) s.exo = +e._dimExo;
      if (e._dimExe != null) s.exe = +e._dimExe;
      return s;
    }
    case 'mleader': {
      const h = +e.textHeight || 2.5;
      const s = { h, asz: e.arrowheadSize != null ? +e.arrowheadSize : h, dl: +(e.leaderSections?.[0]?.doglegLength ?? e.doglegLength) || 0, gap: e.landingGap != null ? +e.landingGap : h / 2 };
      if (e._ml?.kind === 'block' && +e._ml.bs > 0) s.bs = +e._ml.bs;
      return s;
    }
    default: return readX(e, annoKind(e));
  }
}

/** Model boyutlarını geometri alanlarına yazar (bağlantı noktaları değişmez); blocks: MLEADER blok içeriği için */
export function writeSizes(e, s, blocks = null) {
  if (!s) return e;
  switch (annoKind(e)) {
    case 'text': e.textHeight = s.h; break;
    case 'mtext': e.textHeight = s.h; if (s.w != null) e.rectWidth = s.w; break;
    case 'dim': {
      const f = +(s.txt / (+e._dimTxt || 2.5)).toPrecision(12); // yazı boşluğu ve ek uzunluklar yazıyla birlikte ölçeklenir
      if (f > 0 && f !== 1) { if (e._dimGap) e._dimGap *= f; if (e._dv) e._dv = scaleDv(e._dv, f); }
      e._dimTxt = s.txt; e._dimAsz = s.asz;
      if (s.exo != null) e._dimExo = s.exo;
      if (s.exe != null) e._dimExe = s.exe;
      break;
    }
    case 'mleader':
      // ok ucu ve iniş noktası sabit; yazı / blok içeriği, ok boyu, kırılma ve boşluk ölçeklenir
      e.textHeight = s.h; e.arrowheadSize = s.asz; e.landingGap = s.gap;
      if (e.doglegLength != null || s.dl) e.doglegLength = s.dl;
      for (const sec of e.leaderSections || []) if (sec.doglegLength != null || s.dl) sec.doglegLength = s.dl;
      if (s.bs != null && e._ml) e._ml.bs = s.bs;
      layoutMLeader(e, blocks);
      break;
    default: writeX(e, s, annoKind(e));
  }
  return e;
}
/** Boyut nesnesinin tüm değerlerini f ile çarpar */
export function scaleSizes(s, f) {
  if (!s) return s;
  const o = {};
  for (const [k, v] of Object.entries(s)) o[k] = Number.isFinite(+v) ? +v * f : v;
  return o;
}

// ============================================================ çizim ayarı ve ölçek çözümü
/** Model biriminin mm karşılığı (ör. mm → 1, m → 1000) */
export const unitMmOf = (doc) => unitToMeter(doc?.units ?? 4) * 1000;

/** Ölçek listesinden varsayılan CANNOSCALE: listede "1:100" varsa o, yoksa ilk kayıt */
export function defaultScaleName(doc) {
  const list = scaleListOf(doc);
  return (list.find((s) => s.name === '1:100') || findByN(list, 100) || list[0])?.name || '1:100';
}
/** Ham ayar (görünen ad düzeltmesi yok) */
function rawCfg(doc) {
  const c = { ...DEFAULT_CFG, ...(doc?.annoscale && typeof doc.annoscale === 'object' ? doc.annoscale : {}) };
  if (!c.cur) c.cur = defaultScaleName(doc);
  return c;
}
/** Ham ayardan geçerli 1:N: önce adla birlikte kaydedilmiş n, sonra ad çözümü, sonra kayıtlı n, sonra nesnelerin k'si */
function effN(doc, c) {
  if (okN(+c.n) && c.nFor === c.cur) return +c.n;
  const r = nOfName(doc, c.cur);
  if (okN(r)) return r;
  if (okN(+c.n)) return +c.n;
  return inferN(doc) || 1;
}
/** Ad çözülemiyor ve n kaydı yoksa (eski dosya): ek açıklamalı nesnelerin en sık k değerinden N */
function inferN(doc) {
  if (!doc?.items?.values) return 0;
  const votes = new Map();
  for (const it of doc.items.values()) { const k = it?.e?._anno?.k; if (okN(k) && annoKind(it.e)) { const key = +k.toPrecision(10); votes.set(key, (votes.get(key) || 0) + 1); } }
  let best = 0, kb = 0;
  for (const [k, v] of votes) if (v > best) { best = v; kb = k; }
  return kb ? kb * unitMmOf(doc) : 0;
}
/** Okuma: çizim ayarı (belgeye yazmaz); eksik alanlar varsayılandan. cur, geçerli N'nin görünen adıdır. */
export function cfgOf(doc) {
  const c = rawCfg(doc);
  const N = effN(doc, c);
  const r = nOfName(doc, c.cur);
  if (!(okN(r) && near(r, N))) c.cur = nameOfN(doc, N); // ad listeden silinmiş / değeri değişmiş: N'nin adı
  c.n = N;
  return c;
}
/** Geçerli ölçeği ham olarak yazar (ad + N birlikte) */
export function setCurRaw(doc, name, N) {
  const c = cfgRef(doc);
  c.cur = name;
  if (okN(N)) { c.n = N; c.nFor = name; } else { delete c.n; delete c.nFor; }
}
/** Yazma: belgedeki ayar nesnesi (yoksa oluşturulur) */
export function cfgRef(doc) {
  if (!doc.annoscale || typeof doc.annoscale !== 'object') doc.annoscale = { ...DEFAULT_CFG };
  if (!doc.annoscale.cur) doc.annoscale.cur = defaultScaleName(doc);
  return doc.annoscale;
}
/** .vcad için temizlenmiş ayar */
export function sanitizeCfg(o, doc = null) {
  const c = { ...DEFAULT_CFG };
  if (o && typeof o === 'object') {
    if (typeof o.cur === 'string' && o.cur.trim()) c.cur = o.cur.trim().slice(0, 64);
    if (c.cur && okN(+o.n) && +o.n < 1e9 && typeof o.nFor === 'string') { c.n = +o.n; c.nFor = o.nFor.trim().slice(0, 64); }
    for (const k of ['auto', 'allVis', 'newAnno']) if (o[k] != null) c[k] = o[k] ? 1 : 0;
    for (const k of ['textH', 'dimTxt']) if (okN(+o[k]) && +o[k] < 1e6) c[k] = +o[k];
  }
  if (!c.cur && doc) c.cur = defaultScaleName(doc);
  return c;
}

/** Ölçek adının 1:N değeri (önce çizimin listesinde ad, sonra "1:N" ayrıştırma); çözülemezse NaN */
const nCache = new WeakMap(); // doc → {list: doc._scaleList başvurusu, map: Map(ad → N)} — çizimde nesne başına çağrılır
export function nOfName(doc, name) {
  const key = String(name ?? '');
  let c = doc && typeof doc === 'object' ? nCache.get(doc) : null;
  if (c && c.list !== doc._scaleList) c = null;
  if (c?.map.has(key)) return c.map.get(key);
  const r = resolveScale(scaleListOf(doc), key);
  const n = r ? scaleN(r) : NaN;
  if (doc && typeof doc === 'object') {
    if (!c) { c = { list: doc._scaleList, map: new Map() }; nCache.set(doc, c); }
    if (c.map.size < 500) c.map.set(key, n);
  }
  return n;
}
/** Geçerli ek açıklama ölçeğinin N değeri (ayardaki n; yoksa ad çözümü; çözülemezse nesnelerden ya da 1) */
export function curN(doc) { return effN(doc, rawCfg(doc)); }
/** model = kâğıt × k; k = N / birimMm */
export const kOfN = (doc, N) => N / unitMmOf(doc);
export const curK = (doc) => kOfN(doc, curN(doc));
/** N değerinin adı (listede eşit N'li kayıt varsa onun adı, yoksa "1:N") */
export function nameOfN(doc, N) {
  const s = findByN(scaleListOf(doc), N);
  if (s) return s.name;
  // 6 basamak yetmiyorsa (3:5 → 1:1,66667) 9 basamak: ad yeniden çözülünce aynı N çıkmalı, yoksa nesne kendi ölçeğini desteklemez görünürdü
  const f = (v) => { const a = +v.toPrecision(6); return String(Math.abs(a / v - 1) <= 5e-7 ? a : +v.toPrecision(9)).replace('.', ','); };
  const nm = N >= 1 ? `1:${f(N)}` : `${f(1 / N)}:1`;
  return resolveScale([], nm) ? nm : String(N);
}

// ============================================================ nesne işlemleri
/** Nesne N ölçeğini destekliyor mu (ölçek adları çözülerek N karşılaştırılır) */
export function supportsN(doc, e, N) {
  if (!isAnno(e)) return true;
  return (e._anno.scales || []).some((nm) => near(nOfName(doc, nm), N));
}
/** Nesneyi geçerli boyutu kâğıt boyutu sayılarak ek açıklamalı yapar (model boyutu değişmez); yapıldıysa true */
export function makeAnno(doc, e, { k = curK(doc), scales = [cfgOf(doc).cur], att = false } = {}) {
  if (!annoKind(e)) return false;
  if (att) { e._anno = { att: 1 }; if (!annoKind(e)) { delete e._anno; return false; } }
  const s = readSizes(e);
  e._anno = { ...(att ? { att: 1 } : {}), paper: scaleSizes(s, 1 / k), scales: [...new Set(scales)], k };
  return true;
}
/** Kâğıt boyutu verilerek ek açıklamalı yapar: model = kâğıt × k (yeni nesneler) */
export function makeAnnoFromPaper(doc, e, paper, { k = curK(doc), scales = [cfgOf(doc).cur], blocks = doc?.blocks } = {}) {
  if (!annoKind(e)) return false;
  e._anno = { paper: { ...paper }, scales: [...new Set(scales)], k };
  writeSizes(e, scaleSizes(paper, k), blocks);
  return true;
}
/** Boyut nesneleri eşit mi (göreli 1e-9; kayan nokta gürültüsü kâğıt boyutunu değiştirmesin) */
export function sameSizes(a, b) {
  if (!a || !b) return a === b;
  const ka = Object.keys(a), kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Number.isFinite(+a[k]) && Number.isFinite(+b[k]) && Math.abs(a[k] - b[k]) <= 1e-9 * Math.max(1, Math.abs(a[k]), Math.abs(b[k])));
}
/**
 * Yeni nesneyi ek açıklamalı yapar (yeni nesneler ek açıklamalı ayarı açıkken oluşturma araçlarından).
 *   paperGiven: nesnenin boyutları kullanıcının girdiği KÂĞIT boyutlarıdır (YAZI / MLEADER yazı isteminde "kâğıt yüksekliği")
 *   aksi hâlde boyutlar orantılı ölçeklenir: kâğıt yazı yüksekliği = ayardaki textH (ölçüde dimTxt).
 */
export function annotateNew(doc, e, { paperGiven = false } = {}) {
  const kind = annoKind(e);
  if (!kind) return false;
  const s = readSizes(e);
  let paper = s;
  if (!paperGiven) {
    const c = cfgOf(doc);
    const target = kind === 'dim' ? c.dimTxt : c.textH;
    const cur = kind === 'dim' ? s.txt : s.h;
    paper = scaleSizes(s, okN(cur) && okN(target) ? target / cur : 1);
  }
  return makeAnnoFromPaper(doc, e, paper);
}
/** Yeni yazılar ek açıklamalıysa (VCANNONEW, model alanı) {k, h: kâğıt yazı yüksekliği}; değilse null (DTEXT / MTEXT istemleri) */
export function newTextPaper(doc) { const c = doc && !doc.isPaper ? cfgOf(doc) : null; return c?.newAnno ? { k: curK(doc), h: c.textH } : null; }
/** Son kullanılan kâğıt yazı yüksekliğini saklar */
export function keepTextPaper(doc, h) { if (okN(h)) cfgRef(doc).textH = +h.toPrecision(10); }
/** Ek açıklamayı kaldırır (model boyutu korunur) */
export function clearAnno(e) { if (e && '_anno' in e) { delete e._anno; return true; } return false; }
/** Kâğıt boyutlarını k katsayısıyla model boyutuna uygular */
export function applyK(e, k, blocks = null) {
  if (!isAnno(e) || !okN(k)) return e;
  const want = scaleSizes(e._anno.paper, k);
  if (Math.abs(e._anno.k / k - 1) < 1e-12 && annoKind(e) !== 'mleader' && sameSizes(readSizes(e), want)) return e; // zaten bu ölçekte: kayan nokta gürültüsü geri alma adımı doğurmasın
  if (e._anno.off) shiftToRep(e, k);
  writeSizes(e, want, blocks);
  e._anno.k = k;
  return e;
}
/** Kâğıt yüksekliğini (yazı / ölçü yazısı / MLEADER yazısı) değiştirir; diğer kâğıt boyutları orantılı. Model güncellenir. */
export function setPaperHeight(e, h, k, blocks = null) {
  if (!isAnno(e) || !okN(h)) return false;
  const p = e._anno.paper, f = h / (Math.abs(+p[mainKey(p)]) || h);
  e._anno.paper = annoKind(e) === 'mtext' ? { ...p, h } : scaleSizes(p, f);
  applyK(e, k, blocks);
  return true;
}
/** Kâğıt yüksekliği (gösterim için) */
export function paperHeight(e) { if (!isAnno(e)) return NaN; const p = e._anno.paper; return Math.abs(+p[mainKey(p)]); }
/** Boyut nesnesinin ana değeri: ölçü yazısı, yazı yüksekliği, blok / desen ölçeği, ilk öznitelik */
function mainKey(p) { return 'txt' in p ? 'txt' : 'h' in p ? 'h' : 's' in p ? 's' : Object.keys(p)[0]; }

/** Nesnenin ölçek listesine ekler / çıkarır (en az bir ölçek kalır); değiştiyse true */
export function addScaleTo(e, name) {
  if (!isAnno(e)) return false;
  const l = e._anno.scales || (e._anno.scales = []);
  if (l.some((s) => s.toLocaleUpperCase('tr') === String(name).toLocaleUpperCase('tr'))) return false;
  l.push(String(name)); return true;
}
export function removeScaleFrom(e, name) {
  if (!isAnno(e)) return false;
  const l = e._anno.scales || [];
  const i = l.findIndex((s) => s.toLocaleUpperCase('tr') === String(name).toLocaleUpperCase('tr'));
  if (i < 0 || l.length <= 1) return false;
  l.splice(i, 1); return true;
}

// ============================================================ CANNOSCALE değişimi (tek geri alma adımı)
/**
 * Yeni ölçeğe geçiş planı: model alanındaki tüm ek açıklamalı nesneler yeni ölçekte yeniden boyutlanır (bağlantı noktaları sabit);
 * auto (ANNOAUTOSCALE) açıksa yeni ölçek nesnelerin listesine eklenir. Uygulamaz: {changes, N, k}.
 */
export function planCannoscale(doc, name, { auto = cfgOf(doc).auto } = {}) {
  const N = nOfName(doc, name);
  if (!okN(N)) return null;
  const k = kOfN(doc, N);
  const changes = [];
  for (const id of doc.order || doc.items.keys()) {
    const it = doc.items.get(id);
    if (!it || !isAnno(it.e) || it.e._bedit) continue; // _bedit: açık blok düzenleme oturumunun üyesi, tanımdaki ölçeğinde kalır
    const after = clone(it.e);
    if (auto && !supportsN(doc, after, N) && addScaleTo(after, name)) addRep(after._anno, k);
    applyK(after, k, doc.blocks);
    if (JSON.stringify(after) !== JSON.stringify(it.e)) changes.push({ id, before: clone(it.e), after });
  }
  return { changes, N, k };
}

/**
 * CANNOSCALE'i değiştirir: her değişim tek geri alınabilir adımdır (değişen ek açıklamalı nesne olmasa bile). Böylece geri al /
 * yinele sırası her zaman nesne boyutlarıyla CANNOSCALE'in birlikte kaydedildiği bir duruma döner (ör. silinmiş ek açıklamalı
 * nesneyi geri getiren adımdan önce ölçek de geri alınır) ve yinele yığını temizlenir. Aynı ölçek yeniden seçilirse adım yok.
 * Dönüş: {name, N, count} ya da null (geçersiz ölçek).
 */
export function setCannoscale(doc, name, { auto, label } = {}) {
  const c = cfgRef(doc);
  const r = resolveScale(scaleListOf(doc), name);
  if (!r) return null;
  const nm = scaleListOf(doc).find((s) => s.name.toLocaleUpperCase('tr') === r.name.toLocaleUpperCase('tr'))?.name || nameOfN(doc, scaleN(r));
  const old = { cur: c.cur, n: c.n, nFor: c.nFor };
  const plan = planCannoscale(doc, nm, { auto: auto ?? c.auto });
  if (!plan) return null;
  if (!plan.changes.length && old.cur === nm && near(curN(doc), plan.N)) { setCurRaw(doc, nm, plan.N); return { name: nm, N: plan.N, count: 0 }; }
  const restore = (v) => () => { const R = cfgRef(doc); R.cur = v.cur; for (const key of ['n', 'nFor']) { if (v[key] === undefined) delete R[key]; else R[key] = v[key]; } };
  setCurRaw(doc, nm, plan.N);
  const now = { cur: nm, n: plan.N, nFor: nm };
  if (typeof doc.commit === 'function') doc.commit(label || t('Ek açıklama ölçeği: {nm}', { nm }), plan.changes, { undo: restore(old), redo: restore(now), anno: true });
  else { doc.dirty = true; doc.emit?.('change'); }
  return { name: nm, N: plan.N, count: plan.changes.length };
}

/** Geometrisi doğru olan nesnede kâğıt boyutunu nesnenin KENDİ ölçeğinden (k) türetir; değiştiyse true */
export function syncPaper(e) {
  const a = isAnno(e) ? e._anno : null;
  if (!a || !(a.k > 0)) return false;
  const w = scaleSizes(readSizes(e), 1 / a.k);
  if (sameSizes(w, a.paper)) return false;
  a.paper = w; return true;
}
/** Bu çizimdeki, aynı ölçekte kurulu bir nesnenin kopyası mı (dxfident freshIdentity → _srcUid) */
function copyOf(doc, e, seen) {
  if (!e._srcUid || !doc.items?.values) return false;
  if (!seen.map) { seen.map = new Map(); for (const it of doc.items.values()) if (it.e?._anno && it.e.uid) seen.map.set(it.e.uid, it.e._anno.k); }
  return seen.map.get(e._srcUid) === e._anno.k;
}

/**
 * Commit öncesi uyum (registerTxHook before): eklenen / değişen ek açıklamalı nesnelerde
 *   - k geçerli ölçekten farklıysa (başka çizimden yapıştırma, birim değişimi) model kâğıt boyutundan yeniden kurulur;
 *   - aynıysa model boyutu doğrudur (ör. SCALE, özellik paneli, MATCHPROP) ve kâğıt boyutu modelden türetilir.
 * Uygun olmayan türe dönüşmüş nesneden _anno kaldırılır. Dönüş: düzeltilen nesne sayısı.
 */
export function reconcileChanges(doc, changes) {
  let n = 0;
  const k = curK(doc), seen = {};
  for (const c of changes || []) {
    const e = c?.after;
    if (!e || !e._anno) continue;
    if (!annoKind(e) || typeof e._anno !== 'object') { delete e._anno; n++; continue; }
    const a = e._anno;
    if (a.att && !Object.keys(readSizes(e) || {}).length) { delete e._anno; n++; continue; } // ek açıklamalı özniteliklerin hepsi kaldırıldı
    if (!Array.isArray(a.scales) || !a.scales.length) a.scales = [cfgOf(doc).cur];
    if (!a.paper || typeof a.paper !== 'object') { a.paper = scaleSizes(readSizes(e), 1 / k); a.k = k; n++; continue; }
    // geçerli ölçeği desteklemeyen nesne kendi ölçeğinde kalır (Ü2.10b: AutoCAD'den gelen, başka ölçekte kurulu yazı taşınınca / kopyalanınca
    // boyu değişmesin); blok düzenleme oturumunun üyeleri tanımdaki ölçeğindedir (düzenlenmeden kaydedilen tanım değişmesin)
    if (a.k > 0 && !near(a.k, k) && (e._bedit || (!supportsN(doc, e, curN(doc)) && (c.before ? c.before._anno?.k === a.k : copyOf(doc, e, seen))))) { if (syncPaper(e)) n++; continue; }
    if (!(a.k > 0) || !near(a.k, k)) { applyK(e, k, doc.blocks); n++; continue; }
    const want = scaleSizes(readSizes(e), 1 / k);
    if (!sameSizes(want, a.paper)) { a.paper = want; n++; }
  }
  return n;
}

/** ANNOUPDATE: kâğıt boyutlarını geçerli ölçekte yeniden uygular (ids yoksa tümü). Değişiklik listesi döner (uygulamaz). */
export function planAnnoUpdate(doc, ids = null) {
  const k = curK(doc);
  const out = [];
  for (const id of ids || doc.order || doc.items.keys()) {
    const it = doc.items.get(id);
    if (!it || !isAnno(it.e) || it.e._bedit) continue;
    const after = applyK(clone(it.e), k, doc.blocks);
    if (JSON.stringify(after) !== JSON.stringify(it.e)) out.push({ id, before: clone(it.e), after });
  }
  return out;
}

// ============================================================ görünürlük ve görüntü dönüşümü
/** Model alanında gizli mi (ANNOALLVISIBLE = 0 ve geçerli ölçeği desteklemiyor) */
export function annoHidden(doc, e) {
  if (!e?._anno || !doc?.annoscale) return false;
  const c = cfgOf(doc);
  if (c.allVis) return false;
  return !supportsN(doc, e, curN(doc));
}

/**
 * Görüntü dönüşümü (saf): nesnenin N ölçeğindeki görüntü kopyası (bağlantı noktaları sabit, belge değişmez).
 * Desteklenmeyen ölçekte bile N boyutunda kurar; görünürlük kararı annoViewOf'tadır.
 */
export function displayEntity(doc, e, N) {
  if (!isAnno(e)) return e;
  return applyK(clone(e), kOfN(doc, N), doc?.blocks);
}

const viewCache = new WeakMap(); // it → Map(anahtar → {src: it.prims, r})
function scaledPrims(doc, it, N) {
  const key = (+N).toPrecision(12) + '|' + unitMmOf(doc);
  let m = viewCache.get(it);
  if (!m) { m = new Map(); viewCache.set(it, m); }
  const hit = m.get(key);
  if (hit && hit.src === it.prims && hit.e === it.e) return hit.r;
  if (doc.truncated?.has(it)) return { prims: it.prims, bbox: it.bbox }; // Ü7: sınırda kesilen başvuru her ölçekte yeniden açılmaz
  const e2 = displayEntity(doc, it.e, N);
  const prims = [];
  try { tess(e2, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, attmode: doc.header?.ATTMODE }, prims); } catch { return { prims: it.prims, bbox: it.bbox }; }
  const r = { prims, bbox: primsBBox(prims) };
  if (m.size > 8) m.clear();
  m.set(key, { src: it.prims, e: it.e, r });
  return r;
}

/** Nesnenin N ölçeğindeki temsilinin ilkelleri {prims, bbox} (önbellekli) */
export const repPrims = scaledPrims;

/**
 * Çizim için nesne görünümü seçici (renderer.drawTo / pdf.js). Gereksizse null (hızlı yol).
 *   vpN verilmezse model alanı: ANNOALLVISIBLE = 0 iken geçerli ölçeği desteklemeyenler gizlenir.
 *   vpN verilirse pafta penceresi: pencere ölçeğini destekleyen nesne o ölçekte (görüntü dönüşümü) çizilir; desteklemeyen
 *   ANNOALLVISIBLE = 1 ise geçerli boyutunda görünür, 0 ise gizlenir. vp verilirse penceresi olduğu paftanın ANNOALLVISIBLE'ı geçerlidir.
 * Dönüş işlevi (it) → it (değişmeden) | {prims, bbox} | null (gizli).
 */
export function annoViewOf(doc, { vpN = null, vp = null } = {}) {
  if (!doc?.annoscale) {
    // ayar yoksa: model alanında her şey görünür; pencerede yine de pencere ölçeği uygulanır (nesne varsa)
    if (vpN == null) return null;
  }
  const c = cfgOf(doc), N0 = curN(doc), all = vp ? allVisOf(doc, layoutOfVp(doc, vp)) : c.allVis;
  if (vpN == null) {
    if (c.allVis) return null;
    return (it) => (!isAnno(it.e) || supportsN(doc, it.e, N0) ? it : null);
  }
  if (!okN(vpN)) return null;
  const kv = kOfN(doc, vpN);
  // geometri nesnenin k'sinde kuruludur: pencere k'sine eşitse olduğu gibi, değilse pencere ölçeğinde yeniden kurulur
  // (CANNOSCALE ile karşılaştırmak yerine nesnenin k'si — eski / uyumsuz k'li nesne de doğru kâğıt boyutunda çizilir)
  const fn = (it) => {
    if (!isAnno(it.e)) return it;
    if (!supportsN(doc, it.e, vpN)) return all ? it : null;
    return near(+it.e._anno.k, kv) ? it : scaledPrims(doc, it, vpN);
  };
  // uzamsal ızgara sorgusu için pay (model birimi): pencerede büyüyen nesnenin kayıtlı sınırı görünümün dışında kalsa da
  // büyütülmüş görüntüsü içeri girebilir. Bağlantı noktası sınır içinde olduğundan büyüme ≤ (g − 1) × (en + boy).
  let pad = null;
  fn.pad = () => {
    if (pad != null) return pad;
    pad = 0;
    for (const it of doc.items?.values?.() || []) {
      if (!it?.bbox || !isAnno(it.e) || !supportsN(doc, it.e, vpN)) continue;
      const g = kv / (+it.e._anno.k > 0 ? +it.e._anno.k : kOfN(doc, N0));
      const sh = (it.e._anno.off || []).reduce((m, o) => Math.max(m, Math.hypot(o[1], o[2])), 0) * 2; // ölçek başına ayrı konum
      if (g > 1 + 1e-9 || sh) { const b = it.bbox; pad = Math.max(pad, sh + Math.max(0, g - 1) * ((b[2] - b[0]) + (b[3] - b[1]))); }
    }
    return pad;
  };
  return fn;
}
/** Pencerenin bulunduğu pafta kaydı (doc.layouts) */
const layoutOfVp = (doc, vp) => (doc?.layouts || []).find((L) => L?.viewports?.includes(vp)) || null;
/** Alanın ANNOALLVISIBLE'ı: paftanın kendi değeri (L.annoAllVis) yoksa çizimin (model) değeri */
export const allVisOf = (doc, L = null) => (L?.annoAllVis != null ? (L.annoAllVis ? 1 : 0) : cfgOf(doc).allVis);
/** ANNOALLVISIBLE'ı yalnız verilen alanda değiştirir (L yoksa model); henüz kendi değeri olmayan paftalar görünümünü korur */
export function setAllVis(doc, L, v) {
  const x = v ? 1 : 0;
  if (L) L.annoAllVis = x;
  else { const old = cfgOf(doc).allVis; for (const l of doc.layouts || []) if (l.annoAllVis == null) l.annoAllVis = old; cfgRef(doc).allVis = x; }
  doc.dirty = true;
}
/** Pafta penceresinin 1:N değeri (vp.viewHeight model birimi, vp.height kâğıt mm) */
export const viewportN = (vp, unitMm) => (vp && vp.height > 0 && vp.viewHeight > 0 ? (vp.viewHeight * unitMm) / vp.height : NaN);

// ============================================================ DXF içe aktarma
/** AutoCAD "AcadAnnotative" XDATA'lı nesneleri ek açıklamalı yapar (kâğıt = model / k, ölçek CANNOSCALE). Sayı döner. */
export function markImportedAnnotative(doc, appNamesOf) {
  let n = 0;
  const k = curK(doc), cur = cfgOf(doc).cur;
  for (const it of doc.items.values()) {
    const e = it.e;
    if (e._anno || !annoKind(e)) continue;
    if (e.type === 'INSERT' || (e.type === 'HATCH' && e._pass?.objs)) continue; // blok: yalnız bağlam verisiyle; bağlamı okunmayan tarama ölçeklenirse veri kaybolurdu
    const names = appNamesOf(e) || [];
    if (!names.some((s) => String(s).toUpperCase() === 'ACADANNOTATIVE')) continue;
    makeAnno(doc, e, { k, scales: [cur] });
    n++;
  }
  return n;
}

// ============================================================ XDATA (VoltCAD verisi, DXF gidiş-dönüş)
// {"p":{…},"s":[…],"c":"1:100","n":100,"m":{"Detay":75}}
//   c: yazım anındaki CANNOSCALE adı (DXF'te başlık değişkeni yazılmadığından yüklemede çıkarılır)
//   n: geometrinin yazıldığı 1:N (nesnenin k × birimMm) — ad çözülemese de kâğıt ↔ model oranı korunur
//   m: "1:N" biçiminde olmayan (ölçek listesine özgü) adların N değerleri — ölçek listesi DXF'e yazılmadığından yüklemede listeye eklenir
// 240 karakteri aşan kayıt "n|parça" biçiminde en çok 12 alana bölünür (ANNO_XKEYS). JSON yalnız ASCII'dir.
export const ANNO_XKEYS = ['_anno', '_anno1', '_anno2', '_anno3', '_anno4', '_anno5', '_anno6', '_anno7', '_anno8', '_anno9', '_anno10', '_anno11'];
const CH = 240;
const round = (v) => +(+v).toPrecision(10);
/** Ad "1:N" / "K:1" gibi ayrıştırılabiliyorsa ve listede başka anlama gelmiyorsa false (eşleme gerekmez) */
const customName = (doc, nm) => { const r = resolveScale([], nm); return !(r && near(scaleN(r), nOfName(doc, nm))); };
function xdataBase(e, doc) {
  const p = {}; for (const [k, v] of Object.entries(e._anno.paper || {})) p[k] = round(v);
  const o = { p, s: e._anno.scales || [], c: cfgOf(doc).cur };
  const nW = okN(+e._anno.k) ? +e._anno.k * unitMmOf(doc) : curN(doc);
  o.n = round(nW);
  if (e._anno.off?.length) o.o = e._anno.off.map(([k, x, y]) => [round(k * unitMmOf(doc)), round(x), round(y)]);
  return o;
}
function withMap(o, doc, names) {
  const m = {};
  for (const nm of names) if (!(nm in m) && customName(doc, nm)) { const N = nOfName(doc, nm); if (okN(N)) m[nm] = round(N); }
  if (Object.keys(m).length) o.m = m;
  return o;
}
/** Kayıt sığmazsa önce ölçek başına konumlar, sonra yazıldığı ölçek dışındaki ölçekler düşer; yine sığmazsa null */
function xdataString(e, doc) {
  if (!isAnno(e)) return null;
  const o = xdataBase(e, doc), MAX = CH * ANNO_XKEYS.length, str = () => asciiJson(withMap({ ...o }, doc, [...o.s, o.c]));
  let s = str();
  if (s.length > MAX && o.o) { delete o.o; s = str(); }
  if (s.length > MAX) { o.s = [o.s.find((nm) => near(nOfName(doc, nm), o.n)) ?? o.s[0]]; s = str(); }
  return s.length > MAX ? null : s;
}
let lastX = null; // alanlar sırayla (k = 0, 1, …) istenir: dizge nesne başına bir kez kurulur
export function annoXdataPart(e, k, doc) {
  if (!k || lastX?.e !== e || lastX.doc !== doc) lastX = { e, doc, s: xdataString(e, doc) };
  const s = lastX.s;
  if (k === ANNO_XKEYS.length - 1) lastX = null;
  if (!s) return undefined;
  const n = Math.ceil(s.length / CH);
  if (n <= 1) return k === 0 ? s : undefined;
  return k < n ? `${n}|${s.slice(k * CH, (k + 1) * CH)}` : undefined;
}
/** XDATA'dan geri okuma; tüm parçalar gelince uygulanır. Uygulandıysa true (k yükleme sonunda belirlenir). */
export function annoXdataSet(e, v, k = 0) {
  const pm = /^(\d+)\|([\s\S]*)$/.exec(String(v ?? ''));
  if (pm) {
    const n = +pm[1];
    const parts = (e.__annoParts ||= []);
    parts[k] = pm[2];
    for (let i = 0; i < n; i++) if (parts[i] == null) return false;
    delete e.__annoParts;
    v = parts.slice(0, n).join('');
  }
  let o;
  try { o = JSON.parse(String(v || '')); } catch { return false; }
  if (!o || typeof o !== 'object' || !o.p || typeof o.p !== 'object') return false;
  const paper = {};
  for (const [key, val] of Object.entries(o.p)) if (Number.isFinite(+val)) paper[key] = +val;
  e._anno = { paper, scales: (Array.isArray(o.s) ? o.s : []).map(String).filter(Boolean).slice(0, 200), k: 0, ...(typeof o.c === 'string' ? { _c: o.c } : {}) };
  if (isAttPaper(paper)) e._anno.att = 1;
  if (o.o) { const off = sanitizeOff(o.o); if (off) e._anno._o = off; }
  if (okN(+o.n)) e._anno._n = +o.n;
  if (o.m && typeof o.m === 'object') {
    const m = {};
    for (const [nm, N] of Object.entries(o.m).slice(0, 200)) if (okN(+N) && String(nm).trim()) m[String(nm).trim().slice(0, 64)] = +N;
    if (Object.keys(m).length) e._anno._m = m;
  }
  if (!e._anno.scales.length) delete e._anno.scales;
  return true;
}
/**
 * DXF yüklemesi sonrası: XDATA'dan gelen nesnelerin yazım anındaki ölçeğinden CANNOSCALE çıkarılır (çoğunluk), k atanır
 * (geometri DXF'te zaten o ölçekte yazılmıştır). Dönüş: {cur, count}.
 */
export function finishDxfLoad(doc) {
  const votes = new Map(); // ad → {v: oy, n: yazılmış N}
  const custom = new Map(); // listede olmayan özel ad → N
  let count = 0;
  const dwg = /\.dwg$/i.test(doc.name || '');
  for (const it of doc.items.values()) {
    const a = it.e._anno;
    if (!a) continue;
    // tür değişmişse (DWG R2000: ölçü blok eklemesi olarak okunur) kâğıt boyutları bu nesneye ait değildir: ölçek NaN olurdu
    if (!annoKind(it.e) || (Object.keys(a.paper || {}).length && !(mainKey(readSizes(it.e) || {}) in a.paper))) { delete it.e._anno; continue; }
    // DWG R2000 yazıcısı blok kaydına XDATA koyamaz: açıklayıcı işareti eklemeden geri kurulur (yoksa yeni ekleme kâğıt boyunda gelirdi)
    if (dwg && it.e.type === 'INSERT' && !a.att && a.paper && 's' in a.paper) { const b = doc.blocks.get(it.e.name); if (b) b.annotative = true; }
    if (a._c) { const r = votes.get(a._c) || { v: 0, n: a._n }; r.v++; votes.set(a._c, r); }
    for (const [nm, N] of Object.entries(a._m || {})) if (!custom.has(nm)) custom.set(nm, N);
  }
  // ölçek listesi DXF'te yok: nesnelerin kullandığı özel adlar listeye geri eklenir (aynı ad varsa dokunulmaz)
  const add = [...custom].filter(([nm]) => !okN(nOfName(doc, nm)));
  if (add.length) doc._scaleList = sanitizeList([...scaleListOf(doc), ...add.map(([name, N]) => (N >= 1 ? { name, paper: 1, drawing: N } : { name, paper: 1 / N, drawing: 1 }))]);
  let cur = null, best = 0;
  for (const [nm, r] of votes) { const N = okN(nOfName(doc, nm)) ? nOfName(doc, nm) : r.n; if (r.v > best && okN(N)) { cur = { nm, N }; best = r.v; } }
  if (cur) setCurRaw(doc, cur.nm, cur.N);
  const k = curK(doc), cn = cfgOf(doc).cur, N0 = curN(doc), uMm = unitMmOf(doc);
  // blok tanımı içindekiler yazıldıkları ölçekte durur (ek açıklamalı ATTDEF eklemede kâğıt boyutunu buradan alır)
  for (const [bn, b] of doc.blocks || []) if (!/^\*(model|paper)_space/i.test(bn)) for (const e of b?.entities || []) {
    const a = e?._anno;
    if (!a || !('_c' in a || '_n' in a || a.k === 0)) continue;
    const nW = okN(a._n) ? a._n : nOfName(doc, a._c);
    if (!annoKind(e) || !okN(nW)) { delete e._anno; continue; }
    if (!a.scales?.length) a.scales = [cn];
    a.k = nW / uMm;
    for (const x of ['_c', '_n', '_m', '_o']) delete a[x];
  }
  for (const it of doc.items.values()) {
    const e = it.e, a = e._anno;
    if (!a) continue;
    if (!a.scales?.length) a.scales = [cn];
    // geometrinin yazıldığı ölçek: kayıtlı n, yoksa adı, yoksa model / kâğıt oranı
    let nW = okN(a._n) ? a._n : a._c ? nOfName(doc, a._c) : NaN;
    const hasPaper = a.paper && Object.keys(a.paper).length;
    if (!okN(nW) && hasPaper) {
      const s = readSizes(e), key = mainKey(a.paper);
      if (okN(s?.[key] / a.paper[key])) nW = (s[key] / a.paper[key]) * uMm;
    }
    if (a._o) a.off = a._o.map(([N, x, y]) => [N / uMm, x, y]);
    delete a._c; delete a._n; delete a._m; delete a._o;
    if (!hasPaper) { a.paper = scaleSizes(readSizes(e), 1 / k); a.k = k; count++; continue; }
    // geçerli ölçeği desteklemeyen nesne yazıldığı ölçekte kalır (reconcileChanges ile aynı kural): kaydet-aç boyunu değiştirmez
    if (okN(nW) && !near(nW, N0) && !supportsN(doc, e, N0) && supportsN(doc, e, nW)) { a.k = nW / uMm; count++; continue; }
    // geometri yazıldığı ölçekte; geçerli ölçekten farklıysa (ya da bilinmiyorsa) kâğıt boyutundan yeniden kurulur
    if (okN(nW) && near(nW, N0)) a.k = k; else { applyK(e, k, doc.blocks); it.__annoRebuild = 1; }
    count++;
  }
  return { cur: cfgOf(doc).cur, count };
}
