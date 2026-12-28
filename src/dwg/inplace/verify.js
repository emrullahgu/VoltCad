// DWG yerinde kayıt (Ü2.6) — yazım doğrulaması. Her yerinde kayıt İKİ bağımsız denetimden geçer; biri bile tutmazsa yazım
// İPTAL edilir ve çağıran yedek yazıcıya düşer (hasarlı DWG hiçbir zaman yazılmaz):
//   1) Kendi okuyucumuzla (kap düzeyi): CRC'ler / sayfa sağlamaları, değişmemesi gereken her nesne kaydı bayt bayt aynı,
//      eklenenler var, silinenler yok, $HANDSEED beklenen değerde.
//   2) LibreDWG ile (bağımsız okuyucu): ölümcül hata yok, hata kodu kaynakla aynı, nesne sayısı ve tür envanteri yalnız beklenen
//      kadar farklı, kaynak varlık tutamaçları (silinenler hariç) duruyor, düzenlenmeyen varlıkların dökümü aynı, değiştirilen
//      LINE'ın uç noktaları doğru ve diğer alanları kaynakla aynı, eklenen LINE'ın uç noktaları, katmanı ve rengi beklenen değerde.
//      Dönüştürücü (lib.convert) kaynakta ya da çıktıda hata verirse içerik karşılaştırılamaz: doğrulama BAŞARISIZ sayılır.
// Saf modül: LibreDWG örneği (lib, @mlightcad/libredwg-web) dışarıdan verilir. Testler: tests/dwg-inplace-prod.test.js
import { BitReader } from '../bits.js';
import { rereadDwg } from '../pipeline.js';
import { parseR2000, dwgVersionOf } from './r2000file.js';
import { comparePreservation, InplaceR2000 } from './edit.js';
import { InplaceR2010, R2010_VERSIONS } from './r2010edit.js';
import { readLine2010 } from './r2010obj.js';
import { N_, interpolate } from '../../i18n.js';

const hx = (h) => Number(h).toString(16).toUpperCase();
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
const nearPt = (p, q) => !!p && !!q && near(+p.x || 0, +q.x || 0) && near(+p.y || 0, +q.y || 0) && near(+p.z || 0, +q.z || 0);
/** LibreDWG convert çıktısında ACIS varlıklarının 'data' alanı WASM bellek adresidir (içerik değil): karşılaştırmada atlanır */
const entKey = (e) => (e && /^(3DSOLID|REGION|BODY)$/.test(e.type) ? JSON.stringify({ ...e, data: undefined }) : JSON.stringify(e));

/**
 * R2000'de LibreDWG XDATA uygulama adını sonlandırmadan UTF-16 sanıp taşarak okur: adın sonu her okumada değişen bellek kalıntısıdır.
 * Ad karşılaştırma dışında bırakılır; XDATA değerleri kalır. Yalnız kaydı kendi okuyucumuzla da doğrulanan varlıkta kullanılır.
 */
const noAppName = (e) => (Array.isArray(e?.xdata) ? { ...e, xdata: e.xdata.map((x) => ({ ...x, appName: undefined })) } : e);
/**
 * Resim ve WIPEOUT'un kırpma köşeleri iki sayılıktır (x, y); LibreDWG sarmalayıcısı üçer sayı okur ve dizinin sonundan taşar: 2n sayıdan sonrası her
 * okumada değişen bellek kalıntısıdır. Yalnız ilk 2n sayı karşılaştırılır; köşelerin tamamını kendi okuyucumuz (compare) doğrular.
 */
const noClipTail = (e) => (Array.isArray(e?.clippingBoundaryPath) ? { ...e, clippingBoundaryPath: e.clippingBoundaryPath.flatMap((p) => [p?.x, p?.y, p?.z]).slice(0, 2 * e.clippingBoundaryPath.length) } : e);
const stable = (e) => noClipTail(noAppName(e));

/** Tanımı olmayan R2000 varlığı: veri bitleri (nolinks biti hariç), zincir dışı başvurular ve türe özgü tutamaç bitleri aynı mı */
function sameButLinks(i, j) {
  if (i.bitsize !== j.bitsize) return false;
  const bits = (x, from, n) => { const r = new BitReader(x.rec, x.base + from); const out = []; for (let k = 0; k < n; k++) out.push(r.B()); return out; };
  const a = bits(i, 0, i.bitsize), b = bits(j, 0, j.bitsize);
  if (!a.every((x, k) => x === b[k] || k === i.nolinksBit)) return false;
  const refs = (x) => JSON.stringify(x.refs.filter((r) => r.key !== 'prev' && r.key !== 'next').map((r) => [r.key, r.abs]));
  if (refs(i) !== refs(j)) return false;
  const n = i.size * 8 - i.handleEnd, m = j.size * 8 - j.handleEnd; // çıktı en çok bir bayt dolgu kadar uzundur
  if (m < n || m >= n + 8) return false;
  return same(bits(i, i.handleEnd, n), bits(j, j.handleEnd, n));
}

/**
 * Kaynak ve çıktı kayıtlarını kendi okuyucumuzla karşılaştıran işlev: h → 'raw' (bayt bayt aynı) | 'links' (R2000: yalnız varlık
 * zinciri bağları ve izin verilen alanlar farklı) | null. LibreDWG dökümü iki okumada farklı çıkan varlıkta gerçek değişiklikle
 * okuyucu kararsızlığını ayırmak için kullanılır.
 */
export function recordComparer(srcBytes, outBytes) {
  const v = dwgVersionOf(srcBytes);
  if (v === 'AC1015') {
    const a = new InplaceR2000(srcBytes), b = new InplaceR2000(outBytes);
    return (h, ignore = []) => {
      const x = a.rec(h), y = b.rec(h); if (!x || !y) return null;
      if (same(x, y)) return 'raw';
      const i = a.open(h), j = b.open(h);
      if (!i.o || !j.o || i.type !== j.type) return null;
      if (i.partial && j.partial) return sameButLinks(i, j) ? 'links' : null; // tanımı olmayan tür: ham bitler
      if (!i.complete || !j.complete) return null;
      const skip = new Set(['prev', 'next', 'nolinks', ...ignore]);
      const flat = (o) => JSON.stringify(o, (k, val) => (skip.has(k) ? undefined : val));
      return flat(i.o) === flat(j.o) ? 'links' : null;
    };
  }
  if (R2010_VERSIONS.includes(v)) {
    const a = new InplaceR2010(srcBytes), b = new InplaceR2010(outBytes);
    const rec = (s, h) => { const c = s.cur(h); return c ? c.b.subarray(c.at, c.at + s.record(h).len) : null; };
    return (h) => { const x = rec(a, h), y = rec(b, h); return x && y && same(x, y) ? 'raw' : null; };
  }
  return () => null;
}

/** LibreDWG ile oku → {inv, ents: Map(tutamaç → varlık; model/kâğıt uzayı + blok içi), layers: Map(tutamaç → katman adı), error: dönüştürme hatası | null} */
export function libredwgSnapshot(lib, bytes) {
  const inv = rereadDwg(lib, bytes, 0);
  const ents = new Map(); const layers = new Map(); let error = null, textSize = null;
  if (!inv.fatal) {
    try {
      const ptr = lib.dwg_read_data(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), 0);
      if (!ptr) error = 'dwg_read_data';
      else {
        try {
          const db = lib.convert(ptr); textSize = db.header?.TEXTSIZE ?? null;
          for (const l of db.tables?.LAYER?.entries || []) layers.set(String(l.handle).toUpperCase(), l.name);
          for (const e of db.entities || []) ents.set(String(e.handle).toUpperCase(), e);
          for (const b of db.tables?.BLOCK_RECORD?.entries || []) for (const e of b.entities || []) if (!ents.has(String(e.handle).toUpperCase())) ents.set(String(e.handle).toUpperCase(), e);
        } finally { lib.dwg_free(ptr); }
      }
    } catch (err) { error = String(err?.message || err); }
  }
  return { inv, ents, layers, error, textSize };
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
 * compare: recordComparer işlevi. Verilirse dökümü farklı ama kaydı bayt bayt aynı olan (ya da R2000'de yalnız zincir bağı değişen ve
 * fark yalnız XDATA uygulama adındaki ya da kırpma köşelerinin sonundaki okuma kalıntısı olan) varlık hata değil 'unstable' (okuyucu kararsızlığı) sayılır.
 * @returns {{ok, problems: string[], delta, objects, unstable: string[]}}
 */
export function verifyWithLibredwg(lib, srcBytes, outBytes, expect, { srcSnap = null, compare = null } = {}) {
  const unstable = [];
  const flaky = (h, a, b, key, ignore) => {
    const r = compare?.(parseInt(h, 16), ignore);
    const ok = r === 'raw' || (r === 'links' && key(stable(a)) === key(stable(b)));
    if (ok) unstable.push(h);
    return ok;
  };
  const problems = [];
  const P = (tpl, p) => problems.push(p ? interpolate(tpl, p) : tpl);
  const ref = srcSnap || libredwgSnapshot(lib, srcBytes);
  const got = libredwgSnapshot(lib, outBytes);
  if (ref.inv.fatal) { P(N_('Kaynak DWG LibreDWG ile okunamıyor; doğrulama yapılamaz')); return { ok: false, problems }; }
  if (got.inv.fatal) { P(N_('Yazılan DWG LibreDWG ile okunamadı (kod {code})'), { code: got.inv.error | 0 }); return { ok: false, problems }; }
  if (ref.error || got.error) { P(N_('LibreDWG nesne dökümü alınamadı; doğrulama yapılamaz: {msg}'), { msg: ref.error || got.error }); return { ok: false, problems }; }
  if ((got.inv.error | 0) !== (ref.inv.error | 0)) P(N_('LibreDWG hata kodu değişti: {a} → {b}'), { a: ref.inv.error | 0, b: got.inv.error | 0 });
  { const w = expect.textSize ?? ref.textSize; if (got.textSize !== w) P(N_('$TEXTSIZE beklenen değerde değil: {got} (beklenen {exp})'), { got: got.textSize, exp: w }); }
  const added = expect.added || [], removed = expect.removed || [], modified = expect.modified || [];
  const objects = got.inv.numObjects;
  if (objects !== ref.inv.numObjects + added.length - removed.length) P(N_('Nesne sayısı beklenmedik: {got} (beklenen {exp})'), { got: objects, exp: ref.inv.numObjects + added.length - removed.length });
  // tür envanteri
  const exp = {};
  for (const a of added) exp[a.type] = (exp[a.type] || 0) + 1;
  for (const h of removed) { const t = ref.inv.handles?.get(hx(h)); if (!t) { P(N_('Silinen {h} kaynakta nesne olarak görünmüyor'), { h: hx(h) }); continue; } exp[t] = (exp[t] || 0) - 1; }
  for (const k of Object.keys(exp)) if (!exp[k]) delete exp[k];
  const delta = inventoryDelta(ref.inv, got.inv);
  const keys = new Set([...Object.keys(delta), ...Object.keys(exp)]);
  for (const k of keys) if ((delta[k] || 0) !== (exp[k] || 0)) P(N_('Tür envanteri farkı: {type} {got} (beklenen {exp})'), { type: k, got: delta[k] || 0, exp: exp[k] || 0 });
  // tutamaçlar
  const rm = new Set(removed.map(hx));
  for (const h of ref.inv.handles?.keys() || []) {
    if (rm.has(h)) { if (got.inv.handles?.has(h)) P(N_('Silinen {h} hâlâ okunuyor'), { h }); continue; }
    if (!got.inv.handles?.has(h)) P(N_('Nesne kayboldu: {h}'), { h });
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
  for (const m of modified) { const a = ref.ents.get(hx(m.h)), b = got.ents.get(hx(m.h)); if (a && b && rest(a) !== rest(b) && !flaky(hx(m.h), a, b, rest, ['p1', 'p2'])) P(N_('Değiştirilen {h} nesnesinin uç noktaları dışındaki verisi de değişti'), { h: hx(m.h) }); }
  let diff = 0;
  for (const [h, e] of ref.ents) {
    if (touched.has(h) || rm.has(h)) continue;
    const o = got.ents.get(h);
    if (!o || (entKey(o) !== entKey(e) && !flaky(h, e, o, entKey))) { if (diff++ < 5) P(N_('Düzenlenmeyen nesne değişti: {h}'), { h }); }
  }
  if (diff > 5) P(N_('… toplam {n} nesne değişti'), { n: diff });
  return { ok: !problems.length, problems, delta, objects, unstable };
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
    if (!pres.ok) P(N_('Dosya yapısı denetimi başarısız (CRC ya da beklenmeyen nesne değişikliği)'));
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
    if (!(d.header.crcOk && d.pageMap.sumOk && d.sectionMap.sumOk && !d.pageSumBad && s2.mapCrcOk)) P(N_('Dosya yapısı denetimi başarısız (sağlama toplamı ya da CRC tutmuyor)'));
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
    const changed = new Set(['AcDb:AcDbObjects', 'AcDb:Handles', ...(s._hs && s.handseed !== s._hs.value ? ['AcDb:Header', 'AcDb:AuxHeader'] : []), ...(s.textSize != null ? ['AcDb:Header'] : [])]);
    for (const x of s.doc.sections) { if (changed.has(x.name)) continue; const y = d.section(x.name); if (!y || !same(x.data, y.data)) P(N_('Bölüm değişti: {name}'), { name: x.name }); }
    return { ok: !problems.length, problems, preserved, total: s.loc.size };
  }
  P(N_('Desteklenmeyen DWG sürümü: {version}'), { version: v });
  return { ok: false, problems };
}
