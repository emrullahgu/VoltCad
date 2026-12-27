// DXF'te nesne kimliği (tutamaç / handle) kalıcılığı ve normalleştirilmiş içerik özeti — saf mantık, DOM yok.
// (kayıt / arayüz: src/ext/dxfpass.js, yazıcı: src/dxf2004.js, düzenleme: src/document.js, src/editor.js)
//
// Tutamaç (DXF grup kodu 5, DWG "handle"): AutoCAD'in nesne başına verdiği 1–16 haneli onaltılık kimlik. Kurallar:
//  - Dosyadan okunan nesnenin tutamacı (e.handle) korunur; düzenleme (MOVE, PROPERTIES…) tutamacı değiştirmez.
//  - Kopya (COPY, ARRAY, dairesel dizi, BLOCK oluşturma) YENİ tutamaç + YENİ UID alır (freshIdentity).
//  - Aynı geri alma adımında eklenen nesne, canlı bir nesnenin tutamacını taşıyorsa yeni tutamaç alır
//    (ensureUniqueHandles); o adımda silinen nesnenin tutamacı "yer değiştirmede" devralınabilir (UID kuralıyla aynı).
//  - DXF 2004 yazımında (planHandles): şablonun sabit tutamaçlarıyla (tablolar, sözlükler) ya da başka bir nesneyle
//    çakışmayan özgün tutamaç aynen yazılır; çakışan / tutamaçsız nesne, $HANDSEED tohumundan yeni tutamaç alır.
//    Tohum, belgedeki en büyük tutamacın üstünden başlatılır: yeni tutamaçlar korunan tutamaçlarla hiçbir zaman çakışmaz.
// Bu modül document.js tarafından içe aktarılır: ağır modül içe aktarmayın.

import { newUid } from './uid.js';
import { underlayIdentity } from './raster/image.js';

const HEX_RE = /^[0-9A-Fa-f]{1,16}$/;
// Yeni tutamaçların alt sınırı: DXF 2004 şablonunun sabit tutamaçları (tablolar, kök sözlükler; $HANDSEED 32h) bunun altında kalır
export const HANDLE_FLOOR = 0x100;
/** Tutamaçsız yeni nesneye commit sırasında tutamaç verilsin mi (kapatılırsa tutamaç ilk DXF kaydında verilir) */
export const ASSIGN_NEW = { enabled: true };
const MAX_SAFE = 2 ** 52; // Number ile güvenli aritmetik (daha büyük tutamaçlar korunmaz, yenisi verilir)

/** Tutamacı normalleştir: büyük harf, baştaki sıfırlar atılır; geçersiz / "0" (boş tutamaç) → null */
export function normHandle(h) {
  if (h == null) return null;
  if (typeof h === 'bigint') h = h.toString(16);
  else if (typeof h === 'number') { if (!Number.isInteger(h) || h <= 0) return null; h = h.toString(16); }
  const s = String(h).trim();
  if (!HEX_RE.test(s)) return null;
  const n = s.replace(/^0+/, '').toUpperCase();
  return n || null;
}

/** Tutamacın sayısal değeri (geçersizse ya da 2⁵² üstündeyse NaN) */
export function handleValue(h) {
  const n = normHandle(h);
  if (!n) return NaN;
  const v = parseInt(n, 16);
  return v > 0 && v < MAX_SAFE ? v : NaN;
}

/** Köşeleri ayrı DXF kaydı (VERTEX) olan türler: köşenin kendi tutamacı (v.handle) ve verisi (v._pass) vardır; SEQEND: e._seq */
const POLY_V = new Set(['POLYLINE3D', 'POLYLINE2D']);

/** Belgedeki tüm tutamaçlar: model + paftalar, blok tanımları (öznitelikler dahil), geçiş verisi nesneleri */
export function* docHandles(doc) {
  const ent = function* (e) {
    if (!e || typeof e !== 'object') return;
    if (e.handle != null) yield e.handle;
    if (e._seq?.handle) { yield e._seq.handle; if (e._seq._pass?.objs) yield* Object.keys(e._seq._pass.objs); }
    if (POLY_V.has(e.type)) for (const v of e.vertices || []) { if (v?.handle != null) yield v.handle; if (v?._pass?.objs) yield* Object.keys(v._pass.objs); }
    for (const a of Array.isArray(e.attribs) ? e.attribs : []) { if (a?.handle != null) yield a.handle; if (a?._pass?.objs) for (const h of Object.keys(a._pass.objs)) yield h; }
    const p = e._pass;
    if (p && typeof p === 'object') {
      if (p.objs) for (const h of Object.keys(p.objs)) yield h;
      if (p.own?.objs) for (const h of Object.keys(p.own.objs)) yield h; // u2-1-ole: ham varlığın sahip olduğu nesneler
      for (const s of Array.isArray(p.sub) ? p.sub : []) for (const t of s || []) if (t?.[0] === 5) yield t[1];
    }
  };
  for (const it of doc?.items?.values?.() || []) yield* ent(it?.e);
  for (const L of doc?.layouts || []) {
    if (L?._doc) { for (const it of L._doc.items.values()) yield* ent(it?.e); }
    else for (const e of L?.entities || []) yield* ent(e);
  }
  for (const b of doc?.blocks?.values?.() || []) {
    if (b?.handle != null) yield b.handle;
    for (const e of b?.entities || []) yield* ent(e);
  }
  if (doc?._passNod?.objs && typeof doc._passNod.objs === 'object') yield* Object.keys(doc._passNod.objs); // u2-1-ole: kök sözlük girdileri
}

/**
 * En büyük tutamaç değeri (belgedeki nesneler). Başlıktaki $HANDSEED kullanılmaz: libredwg-web 0.9.x onu
 * güvenilir okumuyor (ör. CEC yerine 9945304) ve ayrıştırıcı işçisi başlıkta zaten aktarmıyor.
 */
export function maxHandle(doc) {
  let max = 0;
  for (const h of docHandles(doc)) { const v = handleValue(h); if (v > max) max = v; }
  return max;
}

// Oturumdaki tutamaç tohumu: model ve pafta belgeleri aynı blok tablosunu (doc.blocks) paylaştığından onunla anahtarlanır
const seeds = new WeakMap();
const seedKey = (doc) => (doc?.blocks && typeof doc.blocks === 'object' ? doc.blocks : doc);

/** Yükleme sonrası (yeni çizim / .vcad / DXF) tohum yeniden hesaplanır */
export function resetHandleSeed(doc) { const k = seedKey(doc); if (k) seeds.delete(k); }

/** Çizimde kullanılmayan yeni tutamaç (en büyük tutamacın üstünden artarak; en az HANDLE_FLOOR) */
export function nextHandle(doc) {
  const k = seedKey(doc);
  let s = k ? seeds.get(k) : undefined;
  if (!(s > 0)) s = Math.max(maxHandle(doc) + 1, HANDLE_FLOOR);
  if (s >= MAX_SAFE) s = HANDLE_FLOOR; // pratikte görülmez; ensureUniqueHandles yine çakışmayı önler
  if (k) seeds.set(k, s + 1);
  return s.toString(16).toUpperCase();
}

/** Dışarıdan gelen (yapıştırma, ekleme) tutamaç tohumun üstündeyse tohum ilerletilir: sonraki yeni tutamaç onunla çakışmaz */
export function noteHandle(doc, h) {
  const v = handleValue(h), k = seedKey(doc);
  if (!(v > 0) || !k) return;
  const s = seeds.get(k);
  if (s > 0 && v >= s) seeds.set(k, v + 1);
}

/**
 * Kopya nesneye yeni kimlik: yeni tutamaç; UID silinir (commit/stampChanges yeni UID verir) ya da opts.uid ile hemen
 * yenisi atanır (commit'ten geçmeyen blok tanımı içerikleri). Geçiş verisinin yükleme özeti silinir: kopya 'değişmiş' sayılır
 * (uzantı sözlüğü yalnız özgünle yazılır, yabancı XDATA kopyada da korunur — AutoCAD COPY'deki gibi).
 */
export function freshIdentity(doc, e, opts = {}) {
  if (!e || typeof e !== 'object') return e;
  // kaynak UID'si commit içinde geçici _srcUid olarak kalır (ör. ilişkili tarama kopyayı kaynağına göre eşler); commit sonunda silinir
  const id = (o, top) => { o.handle = nextHandle(doc); if (opts.uid) o.uid = newUid(); else { if (top && o.uid) o._srcUid = o.uid; delete o.uid; } };
  id(e, true);
  if (e._pass && typeof e._pass === 'object') { e._pass = { ...e._pass }; delete e._pass.sig; }
  delete e._seq; delete e._bh; // SEQEND ve tarama sınırı bağı özgününündür
  delete e._sonuc; // hesap sonucu sahipliği özgün yüzeyindir (src/written.js)
  if (POLY_V.has(e.type)) for (const v of e.vertices || []) if (v?.handle || v?._pass) { delete v.handle; if (v._pass) { v._pass = { ...v._pass }; delete v._pass.sig; } }
  for (const a of Array.isArray(e.attribs) ? e.attribs : []) if (a && typeof a === 'object') { id(a); if (a._pass && typeof a._pass === 'object') { a._pass = { ...a._pass }; delete a._pass.sig; } }
  return e;
}

/**
 * commit() başında (stampChanges'ten sonra): eklenen nesnelerin tutamaçları çakışmasın ve tutamaçsız eklemeler tutamaç alsın.
 * Canlı bir nesnenin (bu adımda silinmeyen) ya da aynı adımda eklenen başka nesnenin tutamacını taşıyan eklemeye yeni tutamaç verilir;
 * bu adımda silinen nesnenin tutamacı ilk eklemede devralınabilir (yer değiştirme). Değişikliklerde (canlı nesne) tutamaç
 * olduğu gibi kalır. Tutamaçsız ekleme yerinde damgalanır; tutamacı değişecek ekleme kopyalanıp c.after'a konur (geri al kaydı korunur).
 * @returns {number} tutamacı verilen / değiştirilen ekleme sayısı
 */
export function ensureUniqueHandles(doc, changes) {
  if (!Array.isArray(changes) || !changes.length || !doc?.items) return 0;
  let freed = null, live = null, fixed = 0;
  const seen = new Set();
  const liveSet = () => {
    if (live) return live;
    live = new Set();
    const gone = new Set(changes.filter((x) => x && x.after == null).map((x) => x.id));
    for (const [id, it] of doc.items) { if (gone.has(id)) continue; const lh = normHandle(it?.e?.handle); if (lh) live.add(lh); }
    return live;
  };
  // tohum belgedeki en büyük tutamacın üstünde (noteHandle ile ilerletilir): yeni tutamaç canlı nesneyle çakışmaz — her commit'te O(n) tarama yok
  const fresh = () => { let n; do n = nextHandle(doc); while (seen.has(n) || (live && live.has(n))); return n; };
  for (const c of changes) {
    if (!c || c.after != null) continue;
    const h = normHandle(doc.items.get(c.id)?.e?.handle ?? c.before?.handle);
    if (h) (freed ||= new Set()).add(h);
  }
  for (const c of changes) {
    const a = c?.after;
    if (!a || typeof a !== 'object') continue;
    const h = normHandle(a.handle);
    if (doc.items.has(c.id)) { // değişiklik: tutamaç aynen kalır
      const e0 = doc.items.get(c.id).e, h0 = normHandle(e0?.handle);
      if (h) seen.add(h);
      // yeniden kurulan nesne tutamacını düşürmüşse geri alır; türü değiştiyse (BİRLEŞTİR: yay → daire) yenisi verilir — yoksa her kayıtta başka tutamaç yazılırdı
      else if (h0 && ASSIGN_NEW.enabled) { a.handle = a.type === e0.type ? e0.handle : fresh(); seen.add(normHandle(a.handle)); }
      continue;
    }
    if (!h) {
      // tutamaçsız yeni nesne (çizim, kırp/ötele parçası…): AutoCAD gibi oluşturulurken kalıcı tutamaç alır
      if (!ASSIGN_NEW.enabled) continue;
      // tutamaçsız nesne yerinde damgalanır (stampChanges'in UID kuralıyla aynı): çağıranın elindeki nesne canlı kalır
      const n = fresh();
      a.handle = n;
      seen.add(n); fixed++;
      continue;
    }
    if (!seen.has(h) && freed?.has(h)) { seen.add(h); freed.delete(h); continue; } // yer değiştirme: devralınır
    const sd = seeds.get(seedKey(doc));
    const above = sd > 0 && handleValue(h) >= sd; // tohumun üstü: hiçbir canlı nesnede yok (tarama gerekmez)
    if (seen.has(h) || (!above && liveSet().has(h))) {
      const n = fresh();
      c.after = { ...a, handle: n };
      seen.add(n); fixed++;
    } else { seen.add(h); noteHandle(doc, h); }
  }
  return fixed;
}

/**
 * DXF 2004 yazımı için tutamaç planı (dxf2004.js: tohum hesaplandıktan hemen sonra, ilk H() çağrısından önce).
 * P: şablon grup çiftleri ([kod, değer]); seed: şablonun $HANDSEED değeri.
 * Dönen: {seed, handleFor(e, H, inBlock), keep(h), written(h), used, stats}
 *  - handleFor: ön plandaki tutamacı (sahibi model/pafta ya da blok olarak eşleşirse), değilse H() döner.
 *  - written: ön plan sayesinde henüz yazılmamış ya da yeniden numaralanacak nesne için de yazılacak tutamacı verir.
 *  - keep: geçiş verisi nesneleri için (ör. uzantı sözlüğü); boşta ise aynı tutamaç, değilse null.
 */
export function planHandles(doc, P, seed) {
  const tpl = new Set();
  for (const p of P || []) if ((p[0] === 5 || p[0] === 105) && p[1] != null) { const h = normHandle(p[1]); if (h) tpl.add(h); }
  let max = 0;
  try { max = maxHandle(doc); } catch { max = 0; }
  for (const L of doc?.layouts || []) for (const vp of L?.viewports || []) { const v = handleValue(normHandle(vp?.handle)); if (v > max) max = v; } // u2-10a: pencereler de tutamacını korur
  for (const h of Object.keys(doc?._x2?.objs || {})) { const v = handleValue(normHandle(h)); if (v > max) max = v; } // u2-10a: tabloların uzantı sözlüğü nesneleri
  let s = Math.max(Number(seed) || 1, max + 1);
  const used = new Set(), map = new Map();
  const stats = { kept: 0, fresh: 0 };
  // Ön plan (yazımdan önce): her özgün tutamacın yazılacağı tutamaç ve sahibi ('s': model/pafta, 'b': blok tanımı) bilinir.
  //  - Model ve pafta nesneleri önceliklidir: blok tanımları ENTITIES'ten önce yazılsa da (ör. XREF ile eklenen başka dosyanın
  //    aynı tutamaçlı varlıkları) tutamacı model nesnesi korur, blok varlığı yeni tutamaç alır.
  //  - Şablonla çakışan / çok büyük tutamaç yeni tutamaca şimdiden eşlenir: daha önce yazılan bir nesnenin 1005 / 330 / 340…
  //    işaretçisi (written) sonradan yazılacak ya da yeniden numaralanacak nesneye de çözülür.
  const plan = new Map(); // özgün → {n: yazılacak tutamaç, k: 's' | 'b', done}
  const claim = (h0, k) => {
    const h = normHandle(h0);
    if (!h || plan.has(h)) return; // yinelenen: ilk sahip (öncelik sırasıyla) alır, diğeri yazımda yeni tutamaç
    const n = tpl.has(h) || !(handleValue(h) > 0) ? (s++).toString(16).toUpperCase() : h;
    plan.set(h, { n, k, done: false });
    map.set(h, n);
    used.add(n);
  };
  const walk = (e, k) => {
    if (!e || typeof e !== 'object') return;
    claim(e.handle, k);
    for (const a of Array.isArray(e.attribs) ? e.attribs : []) if (a && typeof a === 'object') claim(a.handle, k);
    if (POLY_V.has(e.type)) for (const v of e.vertices || []) claim(v?.handle, k);
    claim(e._seq?.handle, k);
  };
  try {
    for (const it of doc?.items?.values?.() || []) walk(it?.e, 's');
    for (const L of doc?.layouts || []) {
      if (L?._doc) { for (const it of L._doc.items.values()) walk(it?.e, 's'); }
      else for (const e of L?.entities || []) walk(e, 's');
    }
    // *Model_Space / *Paper_Space listeleri yükleme anınındır (silinen nesneyi de içerir); güncel içerik ve pencereler yukarıda gezildi
    for (const [n, b] of doc?.blocks || []) if (!/^\*(model|paper)_space/i.test(n)) for (const e of b?.entities || []) walk(e, 'b');
  } catch { /* plan eksik kalırsa yazımda yeni tutamaç verilir */ }
  let top = 0;
  const free = (h) => h && !tpl.has(h) && !used.has(h) && handleValue(h) > 0;
  return {
    seed: s,
    used,
    stats,
    /** inBlock: blok tanımı içinde mi yazılıyor (planlanan sahibiyle eşleşmezse yeni tutamaç) */
    handleFor(e, H, inBlock = false) {
      const h = normHandle(e?.handle);
      const pl = h ? plan.get(h) : null;
      if (pl && !pl.done && pl.k === (inBlock ? 'b' : 's')) {
        pl.done = true;
        if (pl.n === h) stats.kept++; else stats.fresh++;
        return pl.n;
      }
      if (!pl && free(h)) { used.add(h); map.set(h, h); stats.kept++; return h; } // planda olmayan (geçici kopya vb.)
      const n = H();
      used.add(n);
      if (h && !map.has(h)) map.set(h, n);
      stats.fresh++;
      return n;
    },
    keep(h) {
      const n = normHandle(h);
      if (!free(n)) return null;
      used.add(n); top = Math.max(top, handleValue(n));
      return n;
    },
    /** keep ile korunan en büyük tutamaç: $HANDSEED bunun üstünde olmalı (Ü2.4) */
    top: () => top,
    /** Özgün tutamaç → bu yazımda kullanılan tutamaç (yazılmadıysa null) */
    written(h) { const n = normHandle(h); return n ? map.get(n) ?? null : null; },
    /** Özgün → yazılan eşlemesine kayıt (geçiş verisi alt varlıkları) */
    note(src, n) {
      const h = normHandle(src), pl = h && plan.get(h);
      if (pl && !pl.done && n && n !== pl.n) { pl.done = true; map.set(h, n); return; } // u2-10a: planlanan tutamaç kullanılmadı (nesne başka türle / yeni tutamaçla yazıldı): işaretçiler yenisine gider
      if (h && !map.has(h)) map.set(h, n);
    },
    /** u2-10a: planlandı ama yazılmadı mı (yazım bittikten sonra sorulur): ona işaretçi yazılmaz */
    unwritten(h) { const pl = plan.get(normHandle(h)); return !!pl && !pl.done; },
    /** Şablonun sabit tutamaçlarından mı (tablolar, kök sözlükler…) */
    isTemplate(h) { const n = normHandle(h); return !!n && tpl.has(n); },
  };
}

// ---------------------------------------------------------------- normalleştirilmiş içerik özeti

// Kimlik/dosya düzenine ait, içerik sayılmayan alanlar (her düzeyde)
export const VOLATILE = new Set(['handle', 'uid', 'xdata', '_pass', '_seq', '_bh', '_vcx', '_dwgRaw', 'ownerBlockRecordSoftId', 'ownerBlockRecordHardId', 'ownerDictionaryHardId',
  'ownerDictionarySoftId', 'ownerHandle', 'ownerSoftId', 'ownerHardId', 'reactors', 'softPointers', 'hardPointers', 'isInPaperSpace', 'acisSat']);
// yalnız üst düzeyde atlanan alanlar (libredwg-web'in WASM işaretçisi 'data', VoltCAD öğe kimliği 'id')
export const VOLATILE_TOP = new Set(['data', 'id']);

/**
 * Sayının en kısa ondalık yazımından 12 anlamlı haneye yuvarlama (String(Number(v.toPrecision(12))) ile aynı dizgi).
 * Üslü yazım, 12 ve üstü tam hane, yuvarlama sınırına yakınlık (13-14. hane 49 / 50) ve 9'dan elde: null → kesin yol.
 */
function round12(s) {
  const n = s.length;
  let i = s.charCodeAt(0) === 45 ? 1 : 0, dot = false, digits = 0;
  for (; i < n; i++) { const c = s.charCodeAt(i); if (c === 46) dot = true; else if (c !== 48) break; } // baştaki 0.00
  for (; i < n && digits < 12; i++) { const c = s.charCodeAt(i); if (c === 46) dot = true; else if (c === 101) return null; else digits++; }
  if (!dot) return null;
  if (i >= n) return s; // zaten en çok 12 hane
  if (s.charCodeAt(n - 3) === 101 || s.charCodeAt(n - 4) === 101 || s.charCodeAt(n - 5) === 101) return null; // e-7, e-12, e-300
  const d = (s.charCodeAt(i) - 48) * 10 + (i + 1 < n ? s.charCodeAt(i + 1) - 48 : 0);
  if (d === 49 || d === 50) return null;
  const last = s.charCodeAt(i - 1);
  if (d > 50) return last >= 48 && last < 57 ? s.slice(0, i - 1) + String.fromCharCode(last + 1) : null;
  let e = i;
  while (s.charCodeAt(e - 1) === 48) e--;
  if (s.charCodeAt(e - 1) === 46) e--;
  return s.slice(0, e);
}
function canonNum(v) {
  if (!Number.isFinite(v)) return String(v);
  if (Math.abs(v) < 1e-12) return '0';
  const s = String(v);
  if (s.length <= 12) return s; // en çok 12 anlamlı hane: yuvarlama sayıyı değiştirmez
  return round12(s) ?? String(Number(v.toPrecision(12))); // 12 anlamlı hane: yazım/okuma yuvarlamasından bağımsız
}

// Alan adları → sıralı [ad, "ad":] listesi: varlıkların çoğu aynı birkaç biçimdedir (açılış ve kayıt her varlığı özetler)
const shapes = new Map();
function shapeOf(names) {
  const id = names.length + ':' + names.join('\u0000'); // sayı: {} ile {"": …} ayrılır
  let sh = shapes.get(id);
  if (!sh) {
    sh = names.filter((k) => !VOLATILE.has(k)).sort().map((k) => ({ k, q: JSON.stringify(k) + ':', top: !VOLATILE_TOP.has(k) }));
    if (shapes.size > 5000) shapes.clear();
    shapes.set(id, sh);
  }
  return sh;
}

function canon(v, top, depth) {
  if (depth > 64) return '"…"';
  if (v === null || v === undefined) return 'n';
  switch (typeof v) {
    case 'number': return canonNum(v);
    case 'string': return JSON.stringify(v);
    case 'boolean': return v ? 't' : 'f';
    case 'bigint': return 'b' + v.toString();
    case 'object': break;
    default: return 'n';
  }
  if (ArrayBuffer.isView(v)) v = Array.from(v);
  if (Array.isArray(v)) {
    let s = '[';
    for (let i = 0; i < v.length; i++) { if (i) s += ','; if (i in v) s += canon(v[i], false, depth + 1); }
    return s + ']';
  }
  if (v instanceof Map) v = Object.fromEntries(v);
  let s = '{', first = true;
  for (const f of shapeOf(Object.keys(v))) {
    if (top && !f.top) continue;
    const x = v[f.k];
    if (x === undefined || typeof x === 'function') continue;
    s += (first ? '' : ',') + f.q + canon(x, false, depth + 1); first = false;
  }
  return s + '}';
}

/** Nesnenin normalleştirilmiş içerik dizgisi: kimlik alanları atılır, anahtarlar sıralanır, sayılar 12 anlamlı haneye yuvarlanır */
export function canonicalContent(e) { return canon(e?.type === 'PDFUNDERLAY' ? underlayIdentity(e) : e, true, 0); }

/** Normalleştirilmiş içerik özeti (16 onaltılık hane). Aynı içerik → aynı özet; tutamaç/UID/XDATA/sahiplik farkı yok sayılır */
export function contentHash(e) {
  const s = canonicalContent(e);
  // FNV-1a (32 bit) — iki farklı başlangıçla 64 bitlik özet, tek geçişte
  let a = 0x811c9dc5, b = 0x6b43a9b5 ^ s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x01000193); }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** İki nesnenin içeriği (kimlikten bağımsız) aynı mı */
export const sameContent = (a, b) => canonicalContent(a) === canonicalContent(b);
