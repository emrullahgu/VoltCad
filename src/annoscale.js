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
//   - Çizim ayarı: doc.annoscale = { cur, auto, allVis, newAnno, textH, dimTxt } (.vcad 'annoscale' belge verisi)
//       cur     CANNOSCALE (ölçek adı)          auto   ANNOAUTOSCALE (1: ölçek değişince nesnelere eklenir)
//       allVis  ANNOALLVISIBLE (1: hepsi görünür, 0: yalnız geçerli ölçeği destekleyenler)
//       newAnno yeni yazı/ölçü/MLEADER ek açıklamalı · textH, dimTxt yeni nesnelerin kâğıt yüksekliği (mm)
import { scaleListOf, resolveScale, scaleN, findByN } from './scalelist.js';
import { isNativeML, layoutMLeader } from './mleader.js';
import { unitToMeter } from './calc.js';
import { tess, primsBBox, I } from './geometry.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const okN = (v) => Number.isFinite(v) && v > 0;
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));

export const DEFAULT_CFG = Object.freeze({ cur: null, auto: 1, allVis: 1, newAnno: 0, textH: 2.5, dimTxt: 2.5 });

// ============================================================ nesne türleri ve boyutlar
/** Ek açıklamalı olabilen tür: 'text' | 'mtext' | 'dim' | 'mleader' | null (blok tabanlı / ham nesneler hariç) */
export function annoKind(e) {
  if (!e || e._xf || e._pass?.raw) return null;
  if (e.type === 'TEXT') return 'text';
  if (e.type === 'MTEXT') return 'mtext';
  if (e.type === 'DIMENSION' && e._native) return 'dim';
  if (isNativeML(e)) return 'mleader';
  return null;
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
    default: return null;
  }
}

/** Model boyutlarını geometri alanlarına yazar (bağlantı noktaları değişmez); blocks: MLEADER blok içeriği için */
export function writeSizes(e, s, blocks = null) {
  if (!s) return e;
  switch (annoKind(e)) {
    case 'text': e.textHeight = s.h; break;
    case 'mtext': e.textHeight = s.h; if (s.w != null) e.rectWidth = s.w; break;
    case 'dim':
      e._dimTxt = s.txt; e._dimAsz = s.asz;
      if (s.exo != null) e._dimExo = s.exo;
      if (s.exe != null) e._dimExe = s.exe;
      break;
    case 'mleader':
      // ok ucu ve iniş noktası sabit; yazı / blok içeriği, ok boyu, kırılma ve boşluk ölçeklenir
      e.textHeight = s.h; e.arrowheadSize = s.asz; e.landingGap = s.gap;
      if (e.doglegLength != null || s.dl) e.doglegLength = s.dl;
      for (const sec of e.leaderSections || []) if (sec.doglegLength != null || s.dl) sec.doglegLength = s.dl;
      if (s.bs != null && e._ml) e._ml.bs = s.bs;
      layoutMLeader(e, blocks);
      break;
    default: break;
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
/** Okuma: çizim ayarı (belgeye yazmaz); eksik alanlar varsayılandan */
export function cfgOf(doc) {
  const c = { ...DEFAULT_CFG, ...(doc?.annoscale && typeof doc.annoscale === 'object' ? doc.annoscale : {}) };
  if (!c.cur) c.cur = defaultScaleName(doc);
  return c;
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
/** Geçerli ek açıklama ölçeğinin N değeri (çözülemezse 1) */
export function curN(doc) { const n = nOfName(doc, cfgOf(doc).cur); return okN(n) ? n : 1; }
/** model = kâğıt × k; k = N / birimMm */
export const kOfN = (doc, N) => N / unitMmOf(doc);
export const curK = (doc) => kOfN(doc, curN(doc));
/** N değerinin adı (listede eşit N'li kayıt varsa onun adı, yoksa "1:N") */
export function nameOfN(doc, N) {
  const s = findByN(scaleListOf(doc), N);
  if (s) return s.name;
  const r = resolveScale([], N >= 1 ? `1:${+N.toPrecision(6)}` : `${+(1 / N).toPrecision(6)}:1`);
  return r ? r.name : String(N);
}

// ============================================================ nesne işlemleri
/** Nesne N ölçeğini destekliyor mu (ölçek adları çözülerek N karşılaştırılır) */
export function supportsN(doc, e, N) {
  if (!isAnno(e)) return true;
  return (e._anno.scales || []).some((nm) => near(nOfName(doc, nm), N));
}
/** Nesneyi geçerli boyutu kâğıt boyutu sayılarak ek açıklamalı yapar (model boyutu değişmez); yapıldıysa true */
export function makeAnno(doc, e, { k = curK(doc), scales = [cfgOf(doc).cur] } = {}) {
  if (!annoKind(e)) return false;
  const s = readSizes(e);
  e._anno = { paper: scaleSizes(s, 1 / k), scales: [...new Set(scales)], k };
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
/** Ek açıklamayı kaldırır (model boyutu korunur) */
export function clearAnno(e) { if (e && '_anno' in e) { delete e._anno; return true; } return false; }
/** Kâğıt boyutlarını k katsayısıyla model boyutuna uygular */
export function applyK(e, k, blocks = null) {
  if (!isAnno(e) || !okN(k)) return e;
  writeSizes(e, scaleSizes(e._anno.paper, k), blocks);
  e._anno.k = k;
  return e;
}
/** Kâğıt yüksekliğini (yazı / ölçü yazısı / MLEADER yazısı) değiştirir; diğer kâğıt boyutları orantılı. Model güncellenir. */
export function setPaperHeight(e, h, k, blocks = null) {
  if (!isAnno(e) || !okN(h)) return false;
  const p = e._anno.paper, key = 'txt' in p ? 'txt' : 'h';
  const f = h / (+p[key] || h);
  e._anno.paper = annoKind(e) === 'mtext' ? { ...p, h } : scaleSizes(p, f);
  applyK(e, k, blocks);
  return true;
}
/** Kâğıt yüksekliği (gösterim için) */
export function paperHeight(e) { if (!isAnno(e)) return NaN; const p = e._anno.paper; return +(p.txt ?? p.h); }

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
    if (!it || !isAnno(it.e)) continue;
    const after = clone(it.e);
    if (auto && !supportsN(doc, after, N)) addScaleTo(after, name);
    applyK(after, k, doc.blocks);
    if (JSON.stringify(after) !== JSON.stringify(it.e)) changes.push({ id, before: clone(it.e), after });
  }
  return { changes, N, k };
}

/**
 * CANNOSCALE'i değiştirir. Ek açıklamalı nesne değişiyorsa tek geri alınabilir adım (geri alma ölçeği de geri alır: nesne
 * boyutu ile CANNOSCALE hiçbir zaman ayrışmaz); değişen nesne yoksa yalnız ayar değişir (geri alma adımı oluşmaz).
 * Dönüş: {name, N, count} ya da null (geçersiz ölçek).
 */
export function setCannoscale(doc, name, { auto, label } = {}) {
  const c = cfgRef(doc);
  const r = resolveScale(scaleListOf(doc), name);
  if (!r) return null;
  const nm = scaleListOf(doc).find((s) => s.name.toLocaleUpperCase('tr') === r.name.toLocaleUpperCase('tr'))?.name || nameOfN(doc, scaleN(r));
  const old = c.cur;
  const plan = planCannoscale(doc, nm, { auto: auto ?? c.auto });
  if (!plan) return null;
  c.cur = nm;
  if (plan.changes.length) {
    const setCur = (v) => () => { cfgRef(doc).cur = v; };
    doc.commit(label || `Ek açıklama ölçeği: ${nm}`, plan.changes, { undo: setCur(old), redo: setCur(nm), anno: true });
  } else { doc.dirty = true; doc.emit?.('change'); }
  return { name: nm, N: plan.N, count: plan.changes.length };
}

/**
 * Commit öncesi uyum (registerTxHook before): eklenen / değişen ek açıklamalı nesnelerde
 *   - k geçerli ölçekten farklıysa (başka çizimden yapıştırma, birim değişimi) model kâğıt boyutundan yeniden kurulur;
 *   - aynıysa model boyutu doğrudur (ör. SCALE, özellik paneli, MATCHPROP) ve kâğıt boyutu modelden türetilir.
 * Uygun olmayan türe dönüşmüş nesneden _anno kaldırılır. Dönüş: düzeltilen nesne sayısı.
 */
export function reconcileChanges(doc, changes) {
  let n = 0;
  const k = curK(doc);
  for (const c of changes || []) {
    const e = c?.after;
    if (!e || !e._anno) continue;
    if (!annoKind(e) || typeof e._anno !== 'object') { delete e._anno; n++; continue; }
    const a = e._anno;
    if (!Array.isArray(a.scales) || !a.scales.length) a.scales = [cfgOf(doc).cur];
    if (!a.paper || typeof a.paper !== 'object') { a.paper = scaleSizes(readSizes(e), 1 / k); a.k = k; n++; continue; }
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
    if (!it || !isAnno(it.e)) continue;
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
  const e2 = displayEntity(doc, it.e, N);
  const prims = [];
  try { tess(e2, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles }, prims); } catch { return { prims: it.prims, bbox: it.bbox }; }
  const r = { prims, bbox: primsBBox(prims) };
  if (m.size > 8) m.clear();
  m.set(key, { src: it.prims, e: it.e, r });
  return r;
}

/**
 * Çizim için nesne görünümü seçici (renderer.drawTo / pdf.js). Gereksizse null (hızlı yol).
 *   vpN verilmezse model alanı: ANNOALLVISIBLE = 0 iken geçerli ölçeği desteklemeyenler gizlenir.
 *   vpN verilirse pafta penceresi: pencere ölçeğini destekleyen nesne o ölçekte (görüntü dönüşümü) çizilir; desteklemeyen
 *   ANNOALLVISIBLE = 1 ise geçerli boyutunda görünür, 0 ise gizlenir.
 * Dönüş işlevi (it) → it (değişmeden) | {prims, bbox} | null (gizli).
 */
export function annoViewOf(doc, { vpN = null } = {}) {
  if (!doc?.annoscale) {
    // ayar yoksa: model alanında her şey görünür; pencerede yine de pencere ölçeği uygulanır (nesne varsa)
    if (vpN == null) return null;
  }
  const c = cfgOf(doc), N0 = curN(doc);
  if (vpN == null) {
    if (c.allVis) return null;
    return (it) => (!isAnno(it.e) || supportsN(doc, it.e, N0) ? it : null);
  }
  if (!okN(vpN)) return null;
  const same = near(vpN, N0);
  return (it) => {
    if (!isAnno(it.e)) return it;
    if (!supportsN(doc, it.e, vpN)) return c.allVis ? it : null;
    return same ? it : scaledPrims(doc, it, vpN);
  };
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
    const names = appNamesOf(e) || [];
    if (!names.some((s) => String(s).toUpperCase() === 'ACADANNOTATIVE')) continue;
    makeAnno(doc, e, { k, scales: [cur] });
    n++;
  }
  return n;
}

// ============================================================ XDATA (VoltCAD verisi, DXF gidiş-dönüş)
// {"p":{…},"s":[…],"c":"1:100"} — c: yazım anındaki CANNOSCALE (DXF'te başlık değişkeni yazılmadığından yüklemede çıkarılır).
// 240 karakteri aşan kayıt "n|parça" biçiminde en çok 3 alana bölünür (ANNO_XKEYS). JSON yalnız ASCII'dir.
export const ANNO_XKEYS = ['_anno', '_anno1', '_anno2'];
const CH = 240;
const asciiJson = (o) => JSON.stringify(o).replace(/[\u007f-￿]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
const round = (v) => +(+v).toPrecision(10);
function xdataString(e, doc) {
  if (!isAnno(e)) return null;
  const p = {}; for (const [k, v] of Object.entries(e._anno.paper || {})) p[k] = round(v);
  return asciiJson({ p, s: e._anno.scales || [], c: cfgOf(doc).cur });
}
export function annoXdataPart(e, k, doc) {
  const s = xdataString(e, doc);
  if (!s) return undefined;
  const n = Math.ceil(s.length / CH);
  if (n <= 1) return k === 0 ? s : undefined;
  if (n > ANNO_XKEYS.length) return k === 0 ? asciiJson({ p: JSON.parse(s).p, s: (e._anno.scales || []).slice(0, 1), c: cfgOf(doc).cur }) : undefined;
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
  if (!e._anno.scales.length) delete e._anno.scales;
  return true;
}
/**
 * DXF yüklemesi sonrası: XDATA'dan gelen nesnelerin yazım anındaki ölçeğinden CANNOSCALE çıkarılır (çoğunluk), k atanır
 * (geometri DXF'te zaten o ölçekte yazılmıştır). Dönüş: {cur, count}.
 */
export function finishDxfLoad(doc) {
  const votes = new Map();
  let count = 0;
  for (const it of doc.items.values()) {
    const a = it.e._anno;
    if (!a) continue;
    if (!annoKind(it.e)) { delete it.e._anno; continue; }
    if (a._c) votes.set(a._c, (votes.get(a._c) || 0) + 1);
  }
  let cur = null, best = 0;
  for (const [nm, v] of votes) if (v > best && okN(nOfName(doc, nm))) { cur = nm; best = v; }
  if (cur) cfgRef(doc).cur = cur;
  const k = curK(doc), cn = cfgOf(doc).cur;
  for (const it of doc.items.values()) {
    const e = it.e, a = e._anno;
    if (!a) continue;
    const nW = a._c ? nOfName(doc, a._c) : NaN; // yazım anındaki ölçek
    delete a._c;
    if (!a.scales?.length) a.scales = [cn];
    if (!a.paper || !Object.keys(a.paper).length) a.paper = scaleSizes(readSizes(e), 1 / k);
    // geometri yazıldığı ölçekte; çoğunluktan farklı ölçekte yazılmışsa geçerli ölçeğe göre yeniden kurulur
    if (okN(nW) && !near(nW, curN(doc))) { applyK(e, k, doc.blocks); it.__annoRebuild = 1; } else a.k = k;
    count++;
  }
  return { cur: cfgOf(doc).cur, count };
}
