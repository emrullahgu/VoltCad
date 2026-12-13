// Kalıcı nesne kimliği (UID) — saf mantık, DOM yok (kayıt: src/ext/vcad2.js, biçim: src/vcad-migrate.js).
//
// UID: 128 bit kriptografik rastgele sayının 25 haneli küçük harf base36 gösterimi (ör. "0k3v9x…").
// Beş adet 5 haneli base36 parçadan oluşur; her parça [0, 36⁵) aralığında reddetmeli örneklemeyle (modülo yanlılığı yok)
// üretilir → 5·log2(36⁵) ≈ 129,2 bit. Çakışma olasılığı n nesnede ≈ n² / 2¹³⁰ (10⁹ nesnede ~10⁻²¹).
//
// Kurallar (belge düzeyinde):
//  - Her model/pafta nesnesi (e.uid), blok tanımındaki nesne, katman (L.uid), blok (b.uid) ve belgenin kendisi (doc.uid) bir UID taşır.
//  - UID kayıt/yüklemede (.vcad, DXF 2004 XDATA/XRECORD) korunur; geri al / yinele UID'yi değiştirmez.
//  - Yeni eklenen nesne (COPY, ARRAY, OFFSET, yapıştırma…) her zaman YENİ UID alır. Tek istisna "yer değiştirme":
//    aynı geri alma adımında silinen bir nesnenin UID'sini taşıyan ilk ekleme o UID'yi devralır (ör. TRIM'in daireyi yaya
//    çevirmesi, PEDIT'in çizgiyi polyline yapması). Böylece nesneye bağlı ilişkiler (devre, yorum, fark) kopmaz.
//  - Değişiklikte (before ve after dolu) UID değişmez: after'daki farklı/eksik UID canlı nesnenin UID'siyle düzeltilir.
//  - Model + paftalar birlikte tek kapsamdır (benzersiz); blok tanımındaki nesneler blok içinde benzersizdir.

const B36 = 36 ** 5; // 60 466 176
const LIMIT = Math.floor(0x100000000 / B36) * B36; // reddetme sınırı (yanlılıksız)
const POOL = new Uint32Array(320);
let pi = POOL.length;

function fill(a) {
  const c = globalThis.crypto;
  if (c?.getRandomValues) { c.getRandomValues(a); return; }
  // kriptografik kaynak yoksa (çok eski ortam): Math.random — UID yine benzersiz olur ama tahmin edilebilir
  for (let i = 0; i < a.length; i++) a[i] = (Math.random() * 0x100000000) >>> 0;
}
function chunk() {
  for (;;) {
    if (pi >= POOL.length) { fill(POOL); pi = 0; }
    const v = POOL[pi++];
    if (v < LIMIT) return (v % B36).toString(36).padStart(5, '0');
  }
}

/** Yeni UID (25 haneli base36, ~129 bit) */
export function newUid() { return chunk() + chunk() + chunk() + chunk() + chunk(); }

/** Geçerli UID mi? VoltCAD UID'si ya da dışarıdan gelen makul bir kimlik (harf, rakam, _ -; 1–64 karakter) */
export const validUid = (s) => typeof s === 'string' && /^[0-9A-Za-z_-]{1,64}$/.test(s);

/** Nesnenin UID'si yoksa / geçersizse yenisini atar; UID'yi döner */
export function ensureUid(o) {
  if (!o || typeof o !== 'object') return null;
  if (!validUid(o.uid)) o.uid = newUid();
  return o.uid;
}

/**
 * commit() başında çağrılır: değişiklik listesindeki eklemelere/değişikliklere UID damgası (yukarıdaki kurallar).
 * changes: [{id, before, after}] — UID'siz after yerinde damgalanır; UID'si değişecek after kopyalanıp c.after'a konur
 * (geri al / yinele aynı UID'yi kullanır; çağıranın / önceki kayıtların nesnesi bozulmaz).
 */
export function stampChanges(doc, changes) {
  if (!Array.isArray(changes) || !changes.length) return;
  let freed = null; // bu adımda silinen nesnelerin UID'leri (yer değiştirmede devralınabilir)
  for (const c of changes) {
    if (!c || c.after != null) continue;
    const u = doc.items.get(c.id)?.e?.uid ?? c.before?.uid;
    if (validUid(u)) (freed ||= new Set()).add(u);
  }
  const seen = new Set();
  for (const c of changes) {
    if (!c || c.after == null || typeof c.after !== 'object') continue;
    // aynı nesne iki değişiklikte kullanılmışsa ikincisi kopyalanır (iki nesne aynı UID'yi almasın)
    if (seen.has(c.after)) c.after = structuredClone(c.after);
    seen.add(c.after);
    const live = doc.items.get(c.id);
    // UID'si başka değere çevrilecek after önce kopyalanır: aynı nesne önceki bir commit'in geri alma kaydında da
    // duruyor olabilir; yerinde değiştirmek o kaydın UID'sini bozar (geri al / yinele sonrası çift UID)
    const put = (u) => { if (c.after.uid === u) return; if (validUid(c.after.uid)) c.after = structuredClone(c.after); c.after.uid = u; };
    if (live) {
      const a = c.after;
      const u = validUid(live.e?.uid) ? live.e.uid : validUid(a.uid) ? a.uid : newUid();
      if (live.e && live.e.uid !== u) live.e.uid = u;
      put(u);
      if (c.before && typeof c.before === 'object') c.before.uid = u;
      continue;
    }
    if (validUid(c.after.uid) && freed?.has(c.after.uid)) { freed.delete(c.after.uid); continue; } // yer değiştirme: UID devralınır
    if (c.keepUid && validUid(c.after.uid)) continue; // İşlem API'si (ops.js): benzersizliği çağıran doğruladı (geri yükleme / ters işlem)
    put(newUid());
  }
}

/** Liste içinde UID ata + yinelenenleri yenile (ilk geçen korunur). taken: kapsam kümesi (paylaşılabilir) */
export function uniqueUids(list, taken = new Set(), rep = null) {
  for (const o of list || []) {
    if (!o || typeof o !== 'object') continue;
    if (!validUid(o.uid)) { o.uid = newUid(); if (rep) rep.assigned++; }
    else if (taken.has(o.uid)) { o.uid = newUid(); if (rep) rep.duplicates++; }
    taken.add(o.uid);
  }
  return taken;
}

/** Belgenin tüm model/pafta nesneleri (çizim sırasıyla; açılmış paftalarda pafta belgesinden) */
export function spaceEntities(doc) {
  const out = [];
  for (const id of doc.order || []) { const e = doc.items.get(id)?.e; if (e) out.push(e); }
  for (const L of doc.layouts || []) {
    if (L._doc) { for (const id of L._doc.order) { const e = L._doc.items.get(id)?.e; if (e) out.push(e); } }
    else for (const e of L.entities || []) if (e) out.push(e);
  }
  return out;
}

/**
 * Belgedeki eksik UID'leri atar, yinelenenleri yeniler: belge, katmanlar, bloklar, blok içi nesneler, model + paftalar.
 * Yüklemeden sonra ve kayıttan önce çağrılır (idempotent). @returns {{assigned, duplicates}}
 */
export function ensureDocUids(doc) {
  const rep = { assigned: 0, duplicates: 0 };
  if (!validUid(doc.uid)) { doc.uid = newUid(); rep.assigned++; }
  uniqueUids(doc.layers?.values?.() || [], new Set(), rep);
  const blocks = [...(doc.blocks?.values?.() || [])];
  uniqueUids(blocks, new Set(), rep);
  for (const b of blocks) uniqueUids(b?.entities, new Set(), rep);
  uniqueUids(spaceEntities(doc), new Set(), rep);
  return rep;
}

/** UID → model/pafta nesnesi: {e, id?, layout?} ya da null */
export function findByUid(doc, uid) {
  if (!validUid(uid)) return null;
  for (const [id, it] of doc.items) if (it.e?.uid === uid) return { e: it.e, id, layout: null };
  for (const L of doc.layouts || []) {
    if (L._doc) { for (const [id, it] of L._doc.items) if (it.e?.uid === uid) return { e: it.e, id, layout: L }; }
    else for (const e of L.entities || []) if (e?.uid === uid) return { e, id: null, layout: L };
  }
  return null;
}

/** Katman / blok UID'si (yoksa atanır) */
export const layerUid = (doc, name) => ensureUid(doc.layers.get(name));
export const blockUid = (doc, name) => ensureUid(doc.blocks.get(name));
