// DWG yerinde kayıt (Ü2.6) — yazım doğrulaması. Her yerinde kayıt İKİ bağımsız denetimden geçer; biri bile tutmazsa yazım
// İPTAL edilir ve çağıran yedek yazıcıya düşer (hasarlı DWG hiçbir zaman yazılmaz):
//   1) Kendi okuyucumuzla (kap düzeyi): CRC'ler / sayfa sağlamaları, değişmemesi gereken her nesne kaydı bayt bayt aynı,
//      eklenenler var, silinenler yok, $HANDSEED beklenen değerde.
//   2) LibreDWG ile (bağımsız okuyucu): ölümcül hata yok, hata kodu kaynakla aynı, nesne sayısı ve tür envanteri yalnız beklenen
//      kadar farklı, kaynak varlık tutamaçları (silinenler hariç) duruyor, düzenlenmeyen varlıkların dökümü aynı, değiştirilen
//      LINE'ın uç noktaları doğru ve diğer alanları kaynakla aynı, eklenen LINE'ın uç noktaları, katmanı ve rengi beklenen değerde.
//      Dönüştürücü (lib.convert) kaynakta ya da çıktıda hata verirse içerik karşılaştırılamaz: doğrulama BAŞARISIZ sayılır.
// Saf modül: LibreDWG örneği (lib, @mlightcad/libredwg-web) dışarıdan verilir. Testler: tests/dwg-inplace-prod.test.js
import { rereadDwg } from '../pipeline.js';
import { parseR2000, dwgVersionOf } from './r2000file.js';
import { comparePreservation } from './edit.js';
import { InplaceR2010, R2010_VERSIONS } from './r2010edit.js';
import { readLine2010 } from './r2010obj.js';
import { N_, interpolate } from '../../i18n.js';

const hx = (h) => Number(h).toString(16).toUpperCase();
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const nearPt = (p, q) => !!p && !!q && near(+p.x || 0, +q.x || 0) && near(+p.y || 0, +q.y || 0) && near(+p.z || 0, +q.z || 0);
/** LibreDWG convert çıktısında ACIS varlıklarının 'data' alanı WASM bellek adresidir (içerik değil): karşılaştırmada atlanır */
const entKey = (e) => (e && /^(3DSOLID|REGION|BODY)$/.test(e.type) ? JSON.stringify({ ...e, data: undefined }) : JSON.stringify(e));

/** LibreDWG ile oku → {inv, ents: Map(tutamaç → varlık; model/kâğıt uzayı + blok içi), layers: Map(tutamaç → katman adı), error: dönüştürme hatası | null} */
export function libredwgSnapshot(lib, bytes) {
  const inv = rereadDwg(lib, bytes, 0);
  const ents = new Map(); const layers = new Map(); let error = null;
  if (!inv.fatal) {
    try {
      const ptr = lib.dwg_read_data(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 0);
      if (!ptr) error = 'dwg_read_data';
      else {
        try {
          const db = lib.convert(ptr);
          for (const l of db.tables?.LAYER?.entries || []) layers.set(String(l.handle).toUpperCase(), l.name);
          for (const e of db.entities || []) ents.set(String(e.handle).toUpperCase(), e);
          for (const b of db.tables?.BLOCK_RECORD?.entries || []) for (const e of b.entities || []) if (!ents.has(String(e.handle).toUpperCase())) ents.set(String(e.handle).toUpperCase(), e);
        } finally { lib.dwg_free(ptr); }
      }
    } catch (err) { error = String(err?.message || err); }
  }
  return { inv, ents, layers, error };
}

/** İki envanter arasındaki tür sayısı farkları: {TÜR: fark} */
export function inventoryDelta(a, b) {
  const d = {};
  for (const src of ['types', 'objTypes']) {
    const keys = new Set([...Object.keys(a[src] || {}), ...Object.keys(b[src] || {})]);
    for (const k of keys) { const x = (b[src]?.[k] || 0) - (a[src]?.[k] || 0); if (x) d[k] = x; }
  }
  return d;
}

/**
 * Beklenen değişiklikler: {modified: [{h, type:'LINE', p1, p2}], added: [{h, type:'LINE', p1, p2, layer: katman tutamacı, color}], removed: [h]}
 * @returns {{ok, problems: string[], delta, objects}}
 */
export function verifyWithLibredwg(lib, srcBytes, outBytes, expect, { srcSnap = null } = {}) {
  const problems = [];
  const P = (tpl, p) => problems.push(p ? interpolate(tpl, p) : tpl);
  const ref = srcSnap || libredwgSnapshot(lib, srcBytes);
  const got = libredwgSnapshot(lib, outBytes);
  if (ref.inv.fatal) { P(N_('Kaynak DWG LibreDWG ile okunamıyor; doğrulama yapılamaz')); return { ok: false, problems }; }
  if (got.inv.fatal) { P(N_('Yazılan DWG LibreDWG ile okunamadı (kod {code})'), { code: got.inv.error | 0 }); return { ok: false, problems }; }
  if (ref.error || got.error) { P(N_('LibreDWG varlık dökümü alınamadı; doğrulama yapılamaz: {msg}'), { msg: ref.error || got.error }); return { ok: false, problems }; }
  if ((got.inv.error | 0) !== (ref.inv.error | 0)) P(N_('LibreDWG hata kodu değişti: {a} → {b}'), { a: ref.inv.error | 0, b: got.inv.error | 0 });
  const added = expect.added || [], removed = expect.removed || [], modified = expect.modified || [];
  const objects = got.inv.numObjects;
  if (objects !== ref.inv.numObjects + added.length - removed.length) P(N_('Nesne sayısı beklenmedik: {got} (beklenen {exp})'), { got: objects, exp: ref.inv.numObjects + added.length - removed.length });
  // tür envanteri
  const exp = {};
  for (const a of added) exp[a.type] = (exp[a.type] || 0) + 1;
  for (const h of removed) { const t = ref.inv.handles?.get(hx(h)); if (!t) { P(N_('Silinen {h} kaynakta varlık olarak görünmüyor'), { h: hx(h) }); continue; } exp[t] = (exp[t] || 0) - 1; }
  for (const k of Object.keys(exp)) if (!exp[k]) delete exp[k];
  const delta = inventoryDelta(ref.inv, got.inv);
  const keys = new Set([...Object.keys(delta), ...Object.keys(exp)]);
  for (const k of keys) if ((delta[k] || 0) !== (exp[k] || 0)) P(N_('Tür envanteri farkı: {type} {got} (beklenen {exp})'), { type: k, got: delta[k] || 0, exp: exp[k] || 0 });
  // tutamaçlar
  const rm = new Set(removed.map(hx));
  for (const h of ref.inv.handles?.keys() || []) {
    if (rm.has(h)) { if (got.inv.handles?.has(h)) P(N_('Silinen {h} hâlâ okunuyor'), { h }); continue; }
    if (!got.inv.handles?.has(h)) P(N_('Varlık kayboldu: {h}'), { h });
  }
  for (const a of added) if (got.inv.handles?.get(hx(a.h)) !== a.type) P(N_('Eklenen {h} okunamadı'), { h: hx(a.h) });
  // varlık içerikleri
  const touched = new Map([...modified, ...added].map((m) => [hx(m.h), m]));
  for (const [h, m] of touched) {
    const e = got.ents.get(h);
    if (m.type === 'LINE' && !(e && nearPt(e.startPoint, m.p1) && nearPt(e.endPoint, m.p2))) P(N_('LINE {h} uç noktaları beklenen değerde değil'), { h });
  }
  for (const a of added) {
    const e = got.ents.get(hx(a.h)); if (!e) continue; // okunamadı: yukarıda bildirildi
    const name = ref.layers.get(hx(a.layer || 0));
    if (name == null || e.layer !== name) P(N_('Eklenen {h} beklenen katmanda değil: {got} (beklenen {exp})'), { h: hx(a.h), got: e.layer ?? '?', exp: name ?? '?' });
    if (e.colorIndex !== (a.color ?? 256)) P(N_('Eklenen {h} beklenen renkte değil: {got} (beklenen {exp})'), { h: hx(a.h), got: e.colorIndex ?? '?', exp: a.color ?? 256 });
    if (e.color != null || (e.colorName && String(e.colorName).trim())) P(N_('Eklenen {h} beklenen renkte değil: {got} (beklenen {exp})'), { h: hx(a.h), got: e.color != null ? '#' + (e.color >>> 0).toString(16).padStart(6, '0') : e.colorName, exp: a.color ?? 256 });
  }
  const rest = (e) => entKey({ ...e, startPoint: undefined, endPoint: undefined });
  for (const m of modified) { const a = ref.ents.get(hx(m.h)), b = got.ents.get(hx(m.h)); if (a && b && rest(a) !== rest(b)) P(N_('Değiştirilen {h} varlığının uç noktaları dışındaki verisi de değişti'), { h: hx(m.h) }); }
  let diff = 0;
  for (const [h, e] of ref.ents) {
    if (touched.has(h) || rm.has(h)) continue;
    const o = got.ents.get(h);
    if (!o || entKey(o) !== entKey(e)) { if (diff++ < 5) P(N_('Düzenlenmeyen varlık değişti: {h}'), { h }); }
  }
  if (diff > 5) P(N_('… toplam {n} varlık değişti'), { n: diff });
  return { ok: !problems.length, problems, delta, objects };
}

/**
 * Kap düzeyi doğrulama (kendi okuyucumuz). session: yazımı üreten oturum (InplaceR2000 / InplaceR2010).
 * @returns {{ok, problems: string[], preserved, total}}
 */
export function verifyContainer(srcBytes, outBytes, session) {
  const problems = [];
  const P = (tpl, p) => problems.push(p ? interpolate(tpl, p) : tpl);
  const v = dwgVersionOf(srcBytes);
  if (dwgVersionOf(outBytes) !== v) { P(N_('Sürüm dizgisi değişti')); return { ok: false, problems }; }
  const added = session.add.map((a) => a.h); const removed = session.remove;
  if (v === 'AC1015') {
    let pres;
    try { pres = comparePreservation(srcBytes, outBytes, { expectChanged: new Set(session.replace.keys()), expectRemoved: removed }); } catch (err) { P(N_('Yazılan DWG yeniden çözülemedi: {msg}'), { msg: err.message }); return { ok: false, problems }; }
    if (!pres.ok) P(N_('Kap denetimi başarısız (CRC ya da beklenmeyen nesne değişikliği)'));
    const b = parseR2000(outBytes);
    for (const h of added) if (!b.objects.has(h)) P(N_('Eklenen {h} kapta yok'), { h: hx(h) });
    for (const h of removed) if (b.objects.has(h)) P(N_('Silinen {h} kapta duruyor'), { h: hx(h) });
    if (session.handseed !== session.doc.handseed.value && b.handseed?.value !== session.handseed) P(N_('$HANDSEED güncellenmedi'));
    return { ok: !problems.length, problems, preserved: pres.identical, total: pres.total };
  }
  if (R2010_VERSIONS.includes(v)) {
    let s2;
    try { s2 = new InplaceR2010(outBytes); } catch (err) { P(N_('Yazılan DWG yeniden çözülemedi: {msg}'), { msg: err.message }); return { ok: false, problems }; }
    const d = s2.doc;
    if (!(d.header.crcOk && d.pageMap.sumOk && d.sectionMap.sumOk && !d.pageSumBad && s2.mapCrcOk)) P(N_('Kap denetimi başarısız (sağlama ya da CRC)'));
    let preserved = 0;
    const s = session; const ob = s.objSec.data;
    for (const [h, at] of s.loc) {
      if (removed.has(h)) { if (s2.loc.has(h)) P(N_('Silinen {h} kapta duruyor'), { h: hx(h) }); continue; }
      const at2 = s2.loc.get(h);
      if (at2 == null) { P(N_('Nesne kayboldu: {h}'), { h: hx(h) }); continue; }
      const a = s.record(h); const exp = s.replace.get(h) || ob.subarray(at, at + a.len);
      const got = s2.objSec.data.subarray(at2, at2 + exp.length);
      if (!same(exp, got)) P(N_('Nesne kaydı beklenenden farklı: {h}'), { h: hx(h) }); else if (!s.replace.has(h)) preserved++;
    }
    for (const a of s.add) {
      const at2 = s2.loc.get(a.h);
      if (at2 == null || !same(a.rec, s2.objSec.data.subarray(at2, at2 + a.rec.length))) P(N_('Eklenen {h} kapta yok'), { h: hx(a.h) });
      else if (!readLine2010(s2.objSec.data, at2, s2.version)) P(N_('Eklenen {h} LINE olarak okunamadı'), { h: hx(a.h) });
    }
    if (s._hs && s.handseed !== s._hs.value && s2.handseedInfo?.value !== s.handseed) P(N_('$HANDSEED güncellenmedi'));
    // diğer bölümler bayt bayt aynı (değiştirilenler hariç)
    const changed = new Set(['AcDb:AcDbObjects', 'AcDb:Handles', ...(s._hs && s.handseed !== s._hs.value ? ['AcDb:Header', 'AcDb:AuxHeader'] : [])]);
    for (const x of s.doc.sections) { if (changed.has(x.name)) continue; const y = d.section(x.name); if (!y || !same(x.data, y.data)) P(N_('Bölüm değişti: {name}'), { name: x.name }); }
    return { ok: !problems.length, problems, preserved, total: s.loc.size };
  }
  P(N_('Desteklenmeyen DWG sürümü: {version}'), { version: v });
  return { ok: false, problems };
}
