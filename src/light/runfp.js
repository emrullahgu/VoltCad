// Kayıtlı FOTOMETRİ / UGRNOKTA sonucunun güncelliği (saf mantık; DOM yok).
//
// Koşu, hesaba giren armatürlerin UID'leri, hesap alanı ve çözüm değerleriyle (genel yükseklik, varsayılan tip, C0 ofseti)
// saklanır: run.src; parmak izi run.fp = "seçilen armatürler.alandaki armatürler.alan.odalar". Rapor aynı izi güncel çizimden
// yeniden çıkarır. Koşuya özgü girdiler (wp, MF, ızgara, göz yüksekliği) sonuçla birlikte yazıldığından ize girmez.
import { luminairesFromInserts } from '../photometry.js';
import { prepareScene, resolveInstances } from './illum.js';
import { sceneSignature, roomFingerprint } from './radiosity.js';
import { hashStr } from './scenes.js';
import { isEmergencyOnly } from './emergonly.js';
import { sayi } from '../karar.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { tOut } from '../i18n.js';
import { autoNameOut } from '../i18nout.js';

const r6 = (v) => (Number.isFinite(+v) ? Math.round(+v * 1e6) / 1e6 : null);

/** Koşunun kaynağı. ents: hesaba giren eklemeler; ring: dünya koordinatlı düz halka (çizim birimi) ya da null; ringUid: halka çizim nesnesiyse */
export function runSource({ ents, ring = null, ringUid = null, params = {}, toM, rooms = false }) {
  return {
    u: ents.map((e) => e.uid), ...(ring ? (ringUid ? { r: ringUid } : { g: ring.map((v) => r6(v * toM)) }) : {}),
    Hm: sayi(params.Hm), el: params.useElev !== false, dt: String(params.defType || ''), c0: +params.c0 || 0, ...(rooms ? { rm: 1 } : {}),
  };
}

/** Eklemelerin tip, yükseklik ve duruşuyla çözülmüş armatürleri */
const instancesOf = (ents, src, ctx) => resolveInstances(luminairesFromInserts(ents, src.c0, { blocks: ctx.doc.blocks, classify: ctx.classify }),
  { types: ctx.types, blockMap: ctx.blockMap, defaultType: src.dt, Hm: src.Hm ?? NaN, toM: ctx.toM, useElev: src.el }).instances;
/** Koşuya giren armatürlerin şimdiki örnekleri (LPD gücü için) */
export function runInstances(src, ctx) {
  const want = new Set(src.u), by = new Map();
  for (const it of ctx.doc.items.values()) if (it?.e?.uid && want.has(it.e.uid)) by.set(it.e.uid, it.e);
  return instancesOf(src.u.map((u) => by.get(u)).filter((e) => e && ctx.classify(e)), src, ctx);
}

/**
 * Kaynağın güncel parmak izi; seçilen armatür ya da alan nesnesi çizimde yoksa ilgili parça boştur.
 * ctx: {doc, types, blockMap, toM, classify(e): armatür mü, isLum(e): kesin armatür mü, ringOf(e): kapalı polyline halkası | null, rooms(): odalar}
 */
export function runFingerprint(src, ctx) {
  const { doc, toM } = ctx;
  const byUid = new Map(), all = [];
  for (const it of doc.items.values()) { const e = it?.e; if (!e) continue; if (e.uid) byUid.set(e.uid, e); if (e.type === 'INSERT' && ctx.classify(e)) all.push(e); }
  const sig = (ents, ring = null) => {
    const s = sceneSignature(prepareScene(instancesOf(ents, src, ctx), ctx.types, { MF: 1 }), ring);
    return hashStr(JSON.stringify([s.hash, s.k.map((k) => +k.toPrecision(9))]));
  };
  const sel = src.u.map((u) => byUid.get(u)), full = sel.every((e) => e && ctx.classify(e));
  let ring = src.g || null;
  if (src.r) { const e = byUid.get(src.r); ring = (e && ctx.ringOf(e))?.map((v) => r6(v * toM)) || null; }
  // alana sonradan konan armatür: seçilenlerle aynı bloktan ya da kesin armatür (mobilya vb. bloklar bayatlatmaz)
  // normalde sönük acil armatür genel hesaba girmez; yalnız acil armatürle yapılan koşuda sayılır
  const names = new Set(sel.map((e) => e?.name)), acil = sel.some((e) => isEmergencyOnly(e));
  const near = ring ? all.filter((e) => (names.has(e.name) || ctx.isLum(e)) && (acil || !isEmergencyOnly(e))) : null;
  return [full ? sig(sel) : '', near ? sig(near, ring) : '', ring ? hashStr(ring.join()) : '', src.rm ? hashStr(ctx.rooms().map((r) => `${r.id}:${roomFingerprint(r)}`).sort().join(';')) : ''].join('.');
}

/** Koşu + stale (bayatlık nedeni) ya da unverified (parmak izi taşımayan eski kayıt). tr: tOut (rapor) ya da t (pencere). run.areaOnly: yalnız alan denetlenir */
export function checkRun(run, ctx, tr = tOut) {
  if (!run?.fp || !Array.isArray(run.src?.u)) return { ...run, unverified: true };
  let now;
  try { now = runFingerprint(run.src, ctx()).split('.'); } catch { now = []; }
  const old = String(run.fp).split('.'), S = run.src;
  const why = [
    !run.areaOnly && (!now[0] || now[0] !== old[0] || now[1] !== old[1]) && (now[2] === old[2] || now[0] !== old[0]) && tr('armatürler değişti'),
    (S.r || S.g) && now[2] !== old[2] && tr('hesap alanı değişti'),
    S.rm && now[3] !== old[3] && tr('oda değişti'),
  ].filter(Boolean);
  return why.length ? { ...run, stale: why.join(', ') } : { ...run };
}

/** Hesaba katılamayan armatürü olan koşu: sonuç eksik ışıkla bulunmuştur, sağlanan sınır kanıt sayılmaz (pencere uyarısının rapordaki karşılığı) */
export const skippedNote = (list) => tOut('Hesaba katılmayan blok var (armatür tipi ya da montaj yüksekliği belirsiz), "uygun" kararı verilmez: {list}', { list: list.join('; ') });
/** Elektrik raporu notları: bayat, eksik armatürlü ve denetlenemeyen koşular; ctx, title verilirse raporun sonucuna da eklenir */
export function runNotes(D, runs, ctx = null, title = '') {
  const list = (l) => l.map((r) => `${autoNameOut(r.name) || '—'}${r.stale ? ` (${r.stale})` : ''}`).join('; ');
  const bayat = runs.filter((r) => r.stale), eski = runs.filter((r) => r.unverified);
  if (bayat.length) D.para(tOut('BAYAT sonuç: çizim hesaptan sonra değişti, değerler eski duruma aittir — yeniden hesaplayın: {list}', { list: list(bayat) }), 9, { bold: true });
  const eksik = runs.filter((r) => r.skipped > 0);
  if (eksik.length) D.para(skippedNote(eksik.map((r) => `${autoNameOut(r.name) || '—'}: ${r.skipped}`)), 9, { bold: true });
  if (eski.length) D.para(tOut('Eski sürümle kaydedilmiş sonuç; çizimle güncelliği kontrol edilemedi — yeniden hesaplayın: {list}', { list: list(eski) }), 9, { bold: true });
  if (ctx) sectionVerdict(ctx, title, { unk: [...eksik, ...eski].filter((r) => !r.stale).map((r) => autoNameOut(r.name) || '—'), stale: bayat.map((r) => list([r])) });
}
